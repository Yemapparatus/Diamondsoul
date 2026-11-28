#!/usr/bin/env node
// tools/verify/diamond/emu-skeptic.mjs - VERIFIER: tries to break DiamondSoul test ROMs in the window-free emulator.
//
//   node tools/verify/diamond/emu-skeptic.mjs --rom <gba> --out <dir> [--scenarios soak-random,soak-idle,kill,pause,
//        death,softreset,transit,roam] [--targets a,b] [--frames 3600] [--seed 1] [--jsonl <file>]
//
// Every scenario starts from one new-game savestate, uses the gym mailbox (test builds), and records problems:
// watchdog failures (crash / hang / reset), DS magic or canary damage, effects outside the boss room or after the
// kill (wind delta, active room effect, DS-spawned entities), stuck states (no control for > 20 s while the bot
// presses A/B/START), duplicate DS spawns, slot pressure. Screenshots every 600 frames go to --out.
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { bootToTitle, newGameToControl, roomPointer, waitForControl, inControl } from '../../emu/scripts/aos-flow.mjs';
import { gymTo, enterFight, towardsBoss, killBoss } from '../../emu/scripts/roomEffects-lib.mjs';
import { mailbox } from '../../emu/scripts/gym-matrix.mjs';
import { montage } from '../../emu/scripts/chaosDvd-lib.mjs';
import { dsSnap, roomEntities, dsSpawned, mulberry32, randomKeys, hex, ENEMY_IDS, FLAG_BITS, status } from './emu-lib.mjs';

const a = { scenarios: 'soak-random', frames: '3600', seed: '1' };
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--') ? true : process.argv[++i];
const rom = path.resolve(a.rom);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const name = path.basename(rom, '.gba');
const out = path.resolve(a.out);
fs.mkdirSync(out, { recursive: true });
const FRAMES = Number(a.frames);
const SEED = Number(a.seed);
const jsonl = path.resolve(a.jsonl || path.join(out, 'skeptic.jsonl'));
const ALL_TARGETS = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'headhunter', 'julius', 'death', 'legion', 'balore', 'graham', 'chaos', 'chaosCore'];
const targets = a.targets ? String(a.targets).split(',') : ALL_TARGETS;
const scenarios = String(a.scenarios).split(',');
const hasSoftcore = !!meta.softcore;

function emit(rec) {
  fs.appendFileSync(jsonl, JSON.stringify(rec) + '\n');
  const p = rec.problems?.length ? ` PROBLEMS: ${rec.problems.slice(0, 6).join(' | ')}` : '';
  console.log(`${rec.rom} ${rec.scenario} ${rec.target}: ${rec.ok ? 'ok' : 'FAIL'}${p}`);
}

async function shot(emu, ctx, tag) {
  const f = `${name}-${ctx.scenario}-${ctx.target}-${tag}.png`;
  await emu.screenshot(f);
  ctx.shots.push(emu.out(f));
  return emu.out(f);
}

/** Periodic invariant checks. `where`: 'fight' | 'post' | 'outside'. */
async function check(emu, ctx, { where, frameNo }) {
  const s = await status(emu);
  const ds = await dsSnap(emu);
  if (ds.magic !== 'DSOL' && s.gameState === 4) ctx.problem(`${frameNo}: DS magic ${JSON.stringify(ds.magic)}`);
  if (!ds.canaryOk && s.gameState === 4) ctx.problem(`${frameNo}: canary damaged`);
  if (s.langWord !== 1) ctx.problem(`${frameNo}: language word ${s.langWord}`);
  const room = parseInt(s.room, 16);
  ctx.maxSlots = Math.max(ctx.maxSlots, s.slots.room);
  ctx.maxParticles = Math.max(ctx.maxParticles, s.slots.particles);
  if (s.slots.room >= 46) ctx.problem(`${frameNo}: room slots full (${s.slots.room})`);
  if (s.slots.particles >= 135) ctx.problem(`${frameNo}: particle slots full`);
  if (s.gameState === 4) {
    const ents = await roomEntities(emu);
    const spawned = dsSpawned(ents);
    const inBossRoom = room === ctx.bossRoom || (ctx.altBossRooms ?? []).includes(room);
    const fightFlag = !!s.bossFight;
    const defeated = (parseInt(s.bossFlags, 16) >> FLAG_BITS[ctx.target]) & 1;
    // leak: effects outside the boss room
    if (!inBossRoom && s.menuState === 1) {
      if (ds.rm.active) ctx.problem(`${frameNo}: room effect active outside the boss room (room ${hex(room)})`);
      if (ds.rm.delta) ctx.leak(`${frameNo}: wind delta ${ds.rm.delta} outside the boss room`);
      if (spawned.length) ctx.problem(`${frameNo}: DS-spawned entities outside the boss room: ${spawned.map((e) => `uid ${hex(e.uid, 2)} ${hex(e.update)}`).join(', ')}`);
    }
    // leak: after the kill
    if (inBossRoom && defeated && !fightFlag && s.menuState === 1) {
      ctx.postKillSamples++;
      if (ds.rm.active) ctx.problem(`${frameNo}: room effect active after the boss was defeated`);
      const sw = spawned.filter((e) => e.uid === 0x3f);
      if (sw.length) ctx.problem(`${frameNo}: swarm spawner alive after the boss was defeated`);
    }
    // duplicates
    const byUid = {};
    for (const e of spawned) byUid[e.uid] = (byUid[e.uid] ?? 0) + 1;
    for (const [u, n] of Object.entries(byUid)) if (n > 1) ctx.problem(`${frameNo}: ${n} entities with DS uid ${hex(Number(u), 2)}`);
    const bossCount = ents.filter((e) => e.id === ENEMY_IDS[ctx.target] && e.hp > 0).length;
    ctx.maxBossEnts = Math.max(ctx.maxBossEnts, bossCount);
    if (inBossRoom && fightFlag) {
      ctx.fightSamples++;
      if (ds.rm.active) ctx.rmActiveSamples++;
      if (ds.swarm.alive) ctx.swarmSamples++;
    }
    ctx.last = { frameNo, room: hex(room), gs: s.gameState, ms: s.menuState, hp: s.hp, fight: fightFlag, bossFlags: s.bossFlags, ds: { epoch: ds.epoch, hookMask: hex(ds.hookMask, 4), rm: { active: ds.rm.active, mode: ds.rm.mode, frames: ds.rm.frames, bounces: ds.rm.bounces }, swarm: { state: ds.swarm.state, status: ds.swarm.status, alive: ds.swarm.alive, peak: ds.swarm.peak, born: ds.swarm.born }, dh: ds.dh, jt: { phase: ds.jt.phase, status: ds.jt.status, holds: ds.jt.holds }, dvd: { moved: ds.dvd.moved, bounces: ds.dvd.bounces }, snake: { spawns: ds.snake.spawns, last: ds.snake.last }, speed: ds.speed, wk: { grants: ds.wk.grants, lastId: ds.wk.lastId } }, bossEnts: ents.filter((e) => e.id === ENEMY_IDS[ctx.target]).map((e) => `${hex(e.update)}/${e.state}/${e.hp}`) };
  }
  return { s, ds };
}

function newCtx(scenario, target) {
  const ctx = { rom: name, scenario, target, problems: [], leaks: [], shots: [], maxSlots: 0, maxParticles: 0, maxBossEnts: 0, fightSamples: 0, rmActiveSamples: 0, swarmSamples: 0, postKillSamples: 0, notes: [] };
  ctx.problem = (p) => { if (ctx.problems.length < 40 && !ctx.problems.includes(p)) ctx.problems.push(p); };
  ctx.leak = (p) => { if (ctx.leaks.length < 20) ctx.leaks.push(p); };
  return ctx;
}

/** Runs n frames in chunks with a key policy; handles pause/menus; checks every 60 frames. */
async function play(emu, ctx, n, { policy = 'random', rnd, god = true, shotEvery = 600, where = 'fight', stopWhen = null, noStuck = false }) {
  let done = 0;
  let notCtl = 0;
  let pauseLeft = 0;
  let lastCheck = -60;
  let lastShot = 0;
  let lastTicks = -1;
  let tickStall = 0;
  while (done < n) {
    let st = emu.lastStatus?.aos ?? (await status(emu));
    let keys = 'none';
    let len = 10;
    if (st.gameState === 4 && st.menuState === 6) {
      // paused: stay a while, then close
      if (pauseLeft > 0) {
        keys = policy === 'pause' && rnd() < 0.15 ? ['DOWN', 'UP', 'A', 'B', 'RIGHT'][Math.floor(rnd() * 5)] : 'none';
        len = Math.min(pauseLeft, 8);
        pauseLeft -= len;
      } else {
        keys = 'B';
        len = 4;
      }
    } else if (tickStall >= 2 && st.gameState === 4 && inControl(st)) {
      keys = (done / 10) % 4 < 1 ? 'A' : 'none'; // soul-get / level-up box: entities frozen, A closes it
    } else if (st.gameState !== 4 || !inControl(st)) {
      notCtl += len;
      keys = (done / 10) % 6 < 1 ? 'A' : 'none';
      if (notCtl > 600 && (done / 10) % 12 === 3) keys = 'B';
    } else {
      notCtl = 0;
      if (policy === 'random' || policy === 'pause') {
        const r = randomKeys(rnd, { allowStart: true });
        keys = r.keys;
        len = 6 + Math.floor(rnd() * 14);
        if (r.pause) {
          pauseLeft = policy === 'pause' ? 10 + Math.floor(rnd() * 240) : 10 + Math.floor(rnd() * 120);
          len = 3;
        }
        if (policy === 'pause' && rnd() < 0.06) {
          keys = 'START';
          pauseLeft = 3 + Math.floor(rnd() * 200);
          len = 3;
        }
      } else if (policy === 'idle') {
        keys = 'none';
        len = 30;
      }
    }
    await emu.keys(keys);
    const r = await emu.run(len);
    if (keys === 'START') { await emu.keys('none'); await emu.run(2); done += 2; }
    done += len;
    if (r.fail) {
      ctx.problem(`watchdog ${r.fail.kind}: ${r.fail.detail} at fight frame ${done}`);
      try { await shot(emu, ctx, `fail-${done}`); } catch { /* */ }
      return { failed: true, done };
    }
    if (god && st.gameState === 4) {
      const hp = r.status?.aos?.hp;
      const max = r.status?.aos?.maxHp;
      if (hp !== undefined && hp < max && hp > 0) await emu.write(0x0201327a, 16, max);
    }
    if (notCtl > 1500 && !noStuck) {
      ctx.problem(`stuck: no control for ${notCtl} frames (gs ${st.gameState} ms ${st.menuState} sub ${st.menuSub} lock ${st.inputLock})`);
      await shot(emu, ctx, `stuck-${done}`);
      notCtl = -100000; // report once
    }
    if (done - lastCheck >= 60) {
      lastCheck = done;
      const chk = await check(emu, ctx, { where, frameNo: done });
      if (chk?.ds) { tickStall = chk.ds.ticks === lastTicks && chk.s.menuState === 1 ? tickStall + 1 : 0; lastTicks = chk.ds.ticks; }
    }
    if (shotEvery && done - lastShot >= shotEvery) {
      lastShot = done;
      await shot(emu, ctx, `f${String(done).padStart(5, '0')}`);
    }
    if (stopWhen && (await stopWhen(emu, done))) break;
  }
  return { failed: false, done };
}

async function approachBalore(emu, dir, maxFrames = 600) {
  const forced = async () => ((await emu.read(0x0203f046, 8)) & 0x08) !== 0;
  let spent = 0;
  while (spent < maxFrames && (await forced())) { await emu.run(10); spent += 10; }
  while (spent < maxFrames) {
    await emu.keys(dir);
    await emu.run(10);
    spent += 10;
    if (await forced()) break;
  }
  await emu.keys('none');
  return spent;
}

async function setupFight(emu, ctx, stateFile, { god }) {
  const g = await gymTo(emu, stateFile, ctx.target, meta, { god });
  ctx.bossRoom = g.bossRoom;
  if (ctx.target === 'chaos') ctx.altBossRooms = [await roomPointer(emu, 11, 22), await roomPointer(emu, 11, 21)];
  ctx.antechamber = g.antechamber;
  ctx.gym = g;
  await shot(emu, ctx, '0-arrived');
  const f = await enterFight(emu, g, ctx.target, { maxFrames: 6000 });
  ctx.fight = { started: f.fight, frames: f.frames };
  if (!f.fight) {
    ctx.problem(`the fight did not start (${f.frames} frames)`);
    await shot(emu, ctx, '1-nofight');
    return null;
  }
  if (ctx.target === 'balore') ctx.notes.push(`approach ${await approachBalore(emu, towardsBoss(g.target))}`);
  await shot(emu, ctx, '1-fight');
  return g;
}

/** Walk in a direction until the room changes (or max frames); jumps when stuck. */
async function walkOut(emu, dir, maxFrames = 1200) {
  const r0 = (await status(emu)).room;
  let lastX = null;
  let still = 0;
  for (let n = 0; n < maxFrames; n += 8) {
    const st = emu.lastStatus.aos;
    let keys = dir;
    if (st.menuState === 6) keys = 'B';
    else if (!inControl(st)) keys = n % 48 < 8 ? 'A' : 'none';
    else if (still >= 3) { keys = `${dir}+A`; if (still > 5) still = 0; }
    await emu.keys(keys);
    const r = await emu.run(8);
    if (r.fail) return { changed: false, fail: r.fail };
    const a2 = r.status.aos;
    if (a2.room !== r0 && a2.menuState === 1) { await emu.keys('none'); return { changed: true, frames: n, room: a2.room }; }
    still = a2.player.roomX === lastX ? still + 1 : 0;
    lastX = a2.player.roomX;
  }
  await emu.keys('none');
  return { changed: false };
}

const opposite = (d) => (d === 'LEFT' ? 'RIGHT' : 'LEFT');

// ------------------------------------------------------------------ scenarios
async function scSoak(emu, ctx, stateFile, policy) {
  const g = await setupFight(emu, ctx, stateFile, { god: true });
  if (!g) return;
  const rnd = mulberry32(SEED * 1000 + ALL_TARGETS.indexOf(ctx.target));
  const s0 = await dsSnap(emu);
  const res = await play(emu, ctx, FRAMES, { policy, rnd, god: true });
  const s1 = await dsSnap(emu);
  ctx.delta = { rmFrames: s1.rm.frames - s0.rm.frames, rmBounces: s1.rm.bounces - s0.rm.bounces, swarmBorn: s1.swarm.born - s0.swarm.born, swarmPeak: s1.swarm.peak, dvdMoved: s1.dvd.moved - s0.dvd.moved, dvdBounces: s1.dvd.bounces - s0.dvd.bounces, speedExtra: s1.speed.extra - s0.speed.extra, speedSkip: s1.speed.skip - s0.speed.skip, bossExtra: (s1.speed.bossExtra - s0.speed.bossExtra) & 0xffff, wkGrants: (s1.wk.grants - s0.wk.grants) & 255, dh: s1.dh, jt: { phase: s1.jt.phase, status: s1.jt.status } };
  ctx.ended = res;
}

async function scKill(emu, ctx, stateFile) {
  const g = await setupFight(emu, ctx, stateFile, { god: true });
  if (!g) return;
  await play(emu, ctx, 240, { policy: 'idle', rnd: mulberry32(1), god: true, shotEvery: 0 });
  const w0 = await dsSnap(emu);
  if (ctx.target === 'chaos') {
    // phase 1: kill until the game moves Soma to 11:22 (phase 2)
    const core = await roomPointer(emu, 11, 22);
    const ev = await killBoss(emu, 'chaos', { flagBit: 7, maxFrames: 4000, after: 1 });
    const st = await status(emu);
    ctx.kill = { ev: { killFrame: ev.killFrame, framesRun: ev.framesRun }, room: st.room, phase2: parseInt(st.room, 16) === core };
    if (!ctx.kill.phase2 && ev.killFrame === null) ctx.problem('chaos phase 1 was not killed by the bot');
    await play(emu, ctx, 600, { policy: 'idle', rnd: mulberry32(1), god: true, shotEvery: 300 });
    return;
  }
  const ev = await killBoss(emu, ctx.target, { flagBit: FLAG_BITS[ctx.target], maxFrames: 7000, after: 240 });
  ctx.kill = ev;
  await shot(emu, ctx, '2-killed');
  const st = await status(emu);
  const w1 = await dsSnap(emu);
  ctx.killInfo = { flag: (parseInt(st.bossFlags, 16) >> FLAG_BITS[ctx.target]) & 1, fight: st.bossFight, grants: (w1.wk.grants - w0.wk.grants) & 255, weapon: st.weapon, swarm: w1.swarm, rmActive: w1.rm.active, dh: w1.dh, jt: { phase: w1.jt.phase, status: w1.jt.status }, gs: st.gameState };
  if (ev.flagFrame === null && ctx.target !== 'chaosCore') ctx.problem(`BossFlags bit ${FLAG_BITS[ctx.target]} never set (killFrame ${ev.killFrame}, frames ${ev.framesRun})`);
  if (ctx.target === 'chaosCore') {
    // the ending: let it run and make sure nothing crashes
    const r = await play(emu, ctx, 3000, { policy: 'idle', rnd: mulberry32(1), god: false, shotEvery: 500, noStuck: true });
    ctx.ending = { gs: (await status(emu)).gameState, failed: r.failed };
    return;
  }
  // post-kill idle in the room
  await play(emu, ctx, 600, { policy: 'idle', rnd: mulberry32(2), god: true, shotEvery: 300 });
  const ents = await roomEntities(emu);
  ctx.postKill = { spawned: dsSpawned(ents).map((e) => `${hex(e.uid, 2)}:${hex(e.update)}`), boss: ents.filter((e) => e.id === ENEMY_IDS[ctx.target]).map((e) => `${hex(e.update)}/${e.state}/${e.hp}`) };
  // walk out, idle in the next room, walk back in
  if (g.target.method !== 'inside' && g.target.method !== 'direct') {
    const dirOut = opposite(towardsBoss(g.target));
    const w = await walkOut(emu, dirOut);
    ctx.walkOut = w;
    if (w.changed) {
      await waitForControl(emu, { maxFrames: 3000, stableFrames: 30 });
      const st2 = await status(emu);
      // wind check: idle grounded Soma must not drift
      const x0 = st2.player.roomX;
      if (a.outtrace) {
        ctx.outTrace = [];
        for (let i = 0; i < 300; i += 5) { const r5 = await emu.run(5); const q = r5.status.aos; const d5 = await dsSnap(emu); ctx.outTrace.push(`${i}:${q.room.slice(-4)}:ms${q.menuState}:x${q.player.roomX},y${q.player.roomY}:vx${q.player.vx}:st${q.player.state}:rm${d5.rm.active}/${d5.rm.delta}:g${d5.bc.gates.toString(16)}:keys${q.keysHeld}`); }
      } else
      await play(emu, ctx, 300, { policy: 'idle', rnd: mulberry32(3), god: true, shotEvery: 0, where: 'outside' });
      const st3 = await status(emu);
      ctx.outside = { room: st3.room, drift: st3.player.roomX - x0, grounded: st3.player.grounded };
      if (st3.player.roomX !== x0 && st3.player.grounded) ctx.problem(`Soma drifted ${st3.player.roomX - x0} px while idle in the next room ${st3.room}`);
      await shot(emu, ctx, '3-outside');
      if (ctx.target === 'graham' || a.wktrace) {
        // weapon per kill after Graham: trace the module and the gates while Soma idles / walks in 11:23
        ctx.wkTrace = [];
        let prevK = '';
        for (let n = 0; n < 4000; n += 10) {
          const s = await status(emu);
          const d = await dsSnap(emu);
          const k = JSON.stringify([s.room, s.menuState, s.inputLock, s.weapon, d.wk.grants, d.wk.pending, d.bc.gates, s.globalFlags, d.wk.done]);
          if (k !== prevK) {
            ctx.wkTrace.push({ n, room: s.room, ms: s.menuState, lock: s.inputLock, gf: s.globalFlags, weapon: s.weapon, gates: hex(d.bc.gates, 2), wk: { done: hex(d.wk.done, 4), pending: hex(d.wk.pending, 4), grants: d.wk.grants, wait: d.wk.wait, lastId: d.wk.lastId, resyncs: d.wk.resyncs, adopts: d.wk.adopts }, lastOvr: await emu.read(0x0203f014, 32), fc: s.fc });
            prevK = k;
            if (ctx.wkTrace.length > 80) ctx.wkTrace.splice(40, 1);
          }
          await emu.keys(!inControl(s) ? (n % 60 < 10 ? 'A' : 'none') : n > 1500 ? (n % 600 < 300 ? 'LEFT' : 'RIGHT') : 'none');
          await emu.run(10);
        }
        await emu.keys('none');
        await shot(emu, ctx, '3b-wktrace');
      }
      const back = await walkOut(emu, opposite(dirOut));
      ctx.walkBack = back;
      if (back.changed) {
        await waitForControl(emu, { maxFrames: 3000, stableFrames: 30 });
        const st4 = await status(emu);
        const x1 = st4.player.roomX;
        await play(emu, ctx, 900, { policy: 'idle', rnd: mulberry32(4), god: true, shotEvery: 450, where: 'post' });
        const st5 = await status(emu);
        const ds5 = await dsSnap(emu);
        const ents5 = await roomEntities(emu);
        ctx.reenter = { room: st5.room, fight: st5.bossFight, drift: st5.player.roomX - x1, grounded: st5.player.grounded, rm: ds5.rm.active, swarm: ds5.swarm.state, spawned: dsSpawned(ents5).length, boss: ents5.filter((e) => e.id === ENEMY_IDS[ctx.target]).map((e) => `${hex(e.update)}/${e.state}/${e.hp}`) };
        if (st5.player.grounded && st5.player.roomX !== x1 && !st5.bossFight) ctx.problem(`Soma drifted ${st5.player.roomX - x1} px idle in the defeated boss room`);
        if (st5.bossFight) ctx.problem('the boss fight re-armed after re-entering the defeated boss room');
      }
    }
  }
}

async function scPause(emu, ctx, stateFile) {
  const g = await setupFight(emu, ctx, stateFile, { god: true });
  if (!g) return;
  const rnd = mulberry32(SEED * 77 + ALL_TARGETS.indexOf(ctx.target));
  const s0 = await dsSnap(emu);
  const res = await play(emu, ctx, FRAMES, { policy: 'pause', rnd, god: true });
  const s1 = await dsSnap(emu);
  ctx.delta = { epochs: (s1.epoch - s0.epoch) & 255, rmFrames: s1.rm.frames - s0.rm.frames, swarmBorn: s1.swarm.born - s0.swarm.born, dvdMoved: s1.dvd.moved - s0.dvd.moved, dh: s1.dh, jt: { phase: s1.jt.phase, status: s1.jt.status } };
  // the map (SELECT) once, then back
  await emu.press('SELECT', 4, 60);
  const sm = await status(emu);
  ctx.select = { gs: sm.gameState, ms: sm.menuState, sub: sm.menuSub };
  await shot(emu, ctx, 'select');
  for (let i = 0; i < 20 && !inControl(await status(emu)); i++) await emu.press(i % 2 ? 'B' : 'SELECT', 4, 30);
  const back = await status(emu);
  if (!inControl(back)) ctx.problem(`no control after SELECT (gs ${back.gameState} ms ${back.menuState})`);
  await play(emu, ctx, 600, { policy: 'random', rnd, god: true });
  ctx.ended = res;
}

async function scDeath(emu, ctx, stateFile) {
  const g = await setupFight(emu, ctx, stateFile, { god: false });
  if (!g) return;
  const rnd = mulberry32(SEED * 31 + ALL_TARGETS.indexOf(ctx.target));
  await play(emu, ctx, 400, { policy: 'random', rnd, god: true, shotEvery: 0 });
  await emu.write(0x0201327a, 16, 1);
  // random input until death (god off)
  let dead = false;
  for (let n = 0; n < 5000 && !dead; n += 10) {
    const st = emu.lastStatus.aos;
    if (st.hp === 0 || st.gameState !== 4) { dead = true; break; }
    await emu.keys(inControl(st) ? randomKeys(rnd, { allowStart: false }).keys : n % 60 < 10 ? 'A' : 'none');
    const r = await emu.run(10);
    if (r.fail) { ctx.problem(`watchdog ${r.fail.kind} before death`); return; }
    if (n % 600 === 0 && r.status.aos.hp > 1) await emu.write(0x0201327a, 16, 1);
  }
  if (!dead) {
    // the boss never hit: force it
    await emu.write(0x0201327a, 16, 0);
    await emu.run(30);
    ctx.notes.push('HP forced to 0');
  }
  await shot(emu, ctx, '2-dead');
  // game over flow: A until back in game (softcore) or name entry (new game)
  const path0 = [];
  let prev = '';
  let back = false;
  for (let n = 0; n < 9000; n += 10) {
    const st = await status(emu);
    const key = `${st.gameState}/${st.menuState}`;
    if (key !== prev) { path0.push(`${n}:${key}`); prev = key; }
    if (st.gameState === 4 && inControl(st) && st.hp > 0 && n > 200) { back = true; break; }
    let k = n % 60 < 8 ? 'A' : 'none';
    if (st.gameState === 2 && n % 120 >= 60 && n % 120 < 68) k = 'START'; // name entry accepts START
    await emu.keys(k);
    const r = await emu.run(10);
    if (r.fail) { ctx.problem(`watchdog ${r.fail.kind} in the game-over flow: ${r.fail.detail}`); await shot(emu, ctx, 'gameover-fail'); return; }
  }
  ctx.gameOver = path0;
  if (!back) { ctx.problem(`never back in game after the death: ${path0.join(' ')}`); await shot(emu, ctx, 'gameover-stuck'); return; }
  await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  const st = await status(emu);
  const ds = await dsSnap(emu);
  ctx.afterDeath = { room: st.room, inBossRoom: parseInt(st.room, 16) === ctx.bossRoom, fight: st.bossFight, epoch: ds.epoch, wk: ds.wk, swarm: ds.swarm.state, dh: ds.dh.state, jt: ds.jt.phase, rm: ds.rm.active };
  await shot(emu, ctx, '3-back');
  if (parseInt(st.room, 16) === ctx.bossRoom || (ctx.altBossRooms ?? []).includes(parseInt(st.room, 16))) {
    // softcore: the fight again
    const g2 = { ...g, target: { ...g.target, method: 'direct' } };
    const f = await enterFight(emu, g2, ctx.target, { maxFrames: 4000 });
    ctx.refight = { started: f.fight, frames: f.frames };
    if (!f.fight) ctx.problem('after the reload the fight did not start again');
    await mailbox(emu, 'god', { arg0: 1 });
    const s0 = await dsSnap(emu);
    await play(emu, ctx, 1800, { policy: 'random', rnd, god: true });
    const s1 = await dsSnap(emu);
    ctx.refightDelta = { rmFrames: s1.rm.frames - s0.rm.frames, swarmBorn: s1.swarm.born - s0.swarm.born, dvdMoved: s1.dvd.moved - s0.dvd.moved, dh: s1.dh, jt: { phase: s1.jt.phase, status: s1.jt.status }, grants: (s1.wk.grants - s0.wk.grants) & 255 };
  } else {
    // a new game after game over (no power cycle): gym to the same boss again, effects must re-arm
    await emu.saveState(`${name}-after-gameover.state`);
    const g2 = await gymTo(emu, `${name}-after-gameover.state`, ctx.target, meta, { god: true });
    const f = await enterFight(emu, g2, ctx.target, { maxFrames: 6000 });
    ctx.refight = { started: f.fight, frames: f.frames, newGame: true };
    if (!f.fight) ctx.problem('after game over + new game the fight did not start');
    if (ctx.target === 'balore') await approachBalore(emu, towardsBoss(g2.target));
    const s0 = await dsSnap(emu);
    await play(emu, ctx, 1800, { policy: 'random', rnd, god: true });
    const s1 = await dsSnap(emu);
    ctx.refightDelta = { rmFrames: s1.rm.frames - s0.rm.frames, swarmBorn: s1.swarm.born - s0.swarm.born, dvdMoved: s1.dvd.moved - s0.dvd.moved, dh: s1.dh, jt: { phase: s1.jt.phase, status: s1.jt.status }, grants: (s1.wk.grants - s0.wk.grants) & 255 };
  }
}

async function scSoftReset(emu, ctx, stateFile) {
  const g = await setupFight(emu, ctx, stateFile, { god: true });
  if (!g) return;
  const rnd = mulberry32(SEED * 13 + ALL_TARGETS.indexOf(ctx.target));
  await play(emu, ctx, 900, { policy: 'random', rnd, god: true, shotEvery: 0 });
  await emu.config('allow-reset', 1);
  await emu.keys('SELECT+START');
  await emu.run(4);
  await emu.keys('SELECT+START+A+B');
  await emu.run(6);
  await emu.keys('none');
  const r = await emu.run(60);
  ctx.reset = { fail: r.fail, gs: r.status.aos.gameState, fc: r.status.aos.fc };
  await emu.config('allow-reset', 0);
  await bootToTitle(emu);
  // continue from file 1 if a save exists (softcore), else new game
  const ds0 = await dsSnap(emu);
  ctx.atTitle = { magic: ds0.magic, epoch: ds0.epoch };
  for (let i = 0; i < 40 && (await emu.read(0x02000010, 8)) !== 2; i++) await emu.press('A', 4, 30);
  await emu.press('A', 4, 40);
  await emu.press('A', 4, 40);
  for (let i = 0; i < 8 && (await emu.read(0x02000010, 8)) !== 4; i++) {
    await emu.press('START', 4, 40);
    await emu.until(0x02000010, 8, '==', 4, 200);
    if ((await emu.read(0x02000010, 8)) !== 4) await emu.press('A', 4, 40);
  }
  await waitForControl(emu, { maxFrames: 12000, stableFrames: 60 });
  const st = await status(emu);
  ctx.afterReset = { room: st.room, hp: st.hp };
  await emu.saveState(`${name}-after-reset.state`);
  const g2 = await gymTo(emu, `${name}-after-reset.state`, ctx.target, meta, { god: true });
  const f = await enterFight(emu, g2, ctx.target, { maxFrames: 6000 });
  ctx.refight = { started: f.fight, frames: f.frames };
  if (!f.fight) ctx.problem('after the soft reset the fight did not start');
  if (ctx.target === 'balore') await approachBalore(emu, towardsBoss(g2.target));
  const s0 = await dsSnap(emu);
  await play(emu, ctx, 1500, { policy: 'random', rnd, god: true });
  const s1 = await dsSnap(emu);
  ctx.refightDelta = { rmFrames: s1.rm.frames - s0.rm.frames, swarmBorn: s1.swarm.born - s0.swarm.born, dvdMoved: s1.dvd.moved - s0.dvd.moved, dh: s1.dh, jt: { phase: s1.jt.phase, status: s1.jt.status }, grants: (s1.wk.grants - s0.wk.grants) & 255 };
}

async function scTransit(emu, ctx, stateFile) {
  const g = await gymTo(emu, stateFile, ctx.target, meta, { god: true });
  ctx.bossRoom = g.bossRoom;
  if (g.target.method === 'inside' || g.target.method === 'direct') { ctx.notes.push('no antechamber: skipped'); return; }
  const dir = towardsBoss(g.target);
  const hops = [];
  for (let i = 0; i < 3; i++) {
    const inn = await walkOut(emu, dir, 900);
    if (!inn.changed) { hops.push('could not enter'); break; }
    await emu.run(20 + i * 40);
    const st = await status(emu);
    const out1 = await walkOut(emu, opposite(dir), 600);
    hops.push(`in ${inn.room} fight=${st.bossFight} -> out ${out1.changed ? out1.room : 'blocked'}`);
    await check(emu, ctx, { where: 'outside', frameNo: i });
    if (!out1.changed) break;
  }
  ctx.hops = hops;
  await shot(emu, ctx, '1-hops');
  const st = await status(emu);
  if (parseInt(st.room, 16) !== g.bossRoom) {
    const f = await enterFight(emu, g, ctx.target, { maxFrames: 6000 });
    ctx.fight = { started: f.fight, frames: f.frames };
  } else {
    const f = await enterFight(emu, { ...g, target: { ...g.target, method: 'direct' } }, ctx.target, { maxFrames: 6000 });
    ctx.fight = { started: f.fight, frames: f.frames };
  }
  if (ctx.target === 'balore') await approachBalore(emu, dir);
  const s0 = await dsSnap(emu);
  await play(emu, ctx, 1500, { policy: 'random', rnd: mulberry32(SEED + 5), god: true });
  const s1 = await dsSnap(emu);
  ctx.delta = { rmFrames: s1.rm.frames - s0.rm.frames, swarmBorn: s1.swarm.born - s0.swarm.born, dh: s1.dh, jt: { phase: s1.jt.phase } };
}

/** Free roam in normal rooms (no boss): random input; no DS effect may run. */
async function scRoam(emu, ctx, stateFile) {
  await emu.loadState(stateFile);
  await emu.clearFail();
  await mailbox(emu, 'god', { arg0: 1 });
  ctx.bossRoom = -1;
  const rnd = mulberry32(SEED * 3 + 7);
  await play(emu, ctx, FRAMES, { policy: 'random', rnd, god: true, where: 'outside' });
}

/**
 * Real-damage kill (no gym bossHp): Soma's ATK raised through RAM (base STR + calculated ATK), a chase-and-hit bot,
 * god mode. Exercises the bosses' own form changes / death paths with every mod on. Logs DS module transitions.
 */
async function scRealKill(emu, ctx, stateFile) {
  const g = await setupFight(emu, ctx, stateFile, { god: true });
  if (!g) return;
  const atk = Number(a.atk ?? 300);
  const pump = async () => {
    await emu.write(0x02013282, 16, Math.min(999, atk));
    await emu.write(0x020131ee, 16, atk);
  };
  await pump();
  const id = ENEMY_IDS[ctx.target];
  const bit = FLAG_BITS[ctx.target];
  const phase2 = ctx.target === 'chaos' ? await roomPointer(emu, 11, 22) : null;
  const prefer = { graham: [0x080d32f9, 0x080d42a9] }[ctx.target] ?? null;
  const tl = [];
  let prevKey = '';
  let flagAt = null;
  let doneAt = null;
  let n = 0;
  let w0 = (await dsSnap(emu)).wk.grants;
  const maxN = Number(a.maxkill ?? 15000);
  let lastSnap = null;
  for (; n < maxN; n += 4) {
    const st = emu.lastStatus.aos;
    let keys = 'none';
    if (st.gameState === 4 && st.menuState === 6) keys = 'B';
    else if (st.gameState !== 4 || !inControl(st)) keys = n % 24 < 4 ? 'A' : 'none';
    else if (doneAt === null) {
      const ents = (await roomEntities(emu)).filter((e) => e.id === id && e.hp > 0);
      let t = ents;
      if (prefer) { const p = ents.filter((e) => prefer.includes(e.update)); if (p.length) t = p; }
      const px = st.player.x;
      t.sort((x, y) => Math.abs(x.x - px) - Math.abs(y.x - px));
      const bx = t.length ? t[0].x : null;
      const k = [];
      if (bx != null) {
        const dir = bx < px ? 'LEFT' : 'RIGHT';
        if (Math.abs(bx - px) > 30 || n % 32 < 4) k.push(dir);
      }
      if (n % 12 < 4) k.push('B');
      if (n % 80 >= 56 && n % 80 < 68) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    }
    await emu.keys(keys);
    const r = await emu.run(4);
    if (r.fail) { ctx.problem(`watchdog ${r.fail.kind}: ${r.fail.detail} at kill frame ${n}`); await shot(emu, ctx, `fail-${n}`); return; }
    const a2 = r.status.aos;
    if (a2.gameState === 4 && a2.hp < a2.maxHp) await emu.write(0x0201327a, 16, a2.maxHp);
    if (n % 60 === 0) {
      await pump();
      await check(emu, ctx, { where: 'fight', frameNo: n });
    }
    if (n % 20 === 0) {
      const ds = await dsSnap(emu);
      lastSnap = ds;
      const ents = (await roomEntities(emu)).filter((e) => e.id === id);
      const key = JSON.stringify([a2.gameState, a2.room, a2.bossFight, a2.bossFlags, ds.rm.active, ds.swarm.state, ds.swarm.status, ds.dh.state, ds.dh.status, ds.jt.phase, ds.jt.status, ds.snake.spawns, ds.wk.grants, ents.length, ents.map((e) => `${e.update.toString(16)}:${e.state}`).join(',')]);
      if (key !== prevKey) {
        tl.push({ n, gs: a2.gameState, room: a2.room, fight: a2.bossFight, flags: a2.bossFlags, weapon: a2.weapon, rm: ds.rm.active, sw: `${ds.swarm.state}/${ds.swarm.status}/${ds.swarm.alive}`, dh: `${ds.dh.state}/${ds.dh.status}/h${ds.dh.held}/p${ds.dh.passed}`, jt: `${ds.jt.phase}/${ds.jt.status}`, snake: ds.snake.spawns, grants: ds.wk.grants, boss: ents.map((e) => `${e.update.toString(16)}/${e.state}/${e.hp}`).join(' ') });
        prevKey = key;
        if (tl.length > 120) tl.splice(60, 1);
      }
    }
    if (flagAt === null && ((parseInt(a2.bossFlags, 16) >> bit) & 1)) { flagAt = n; await shot(emu, ctx, '2-flag'); }
    if (phase2 && doneAt === null && parseInt(a2.room, 16) === phase2) doneAt = n;
    if (flagAt !== null && doneAt === null) doneAt = n;
    if (doneAt !== null && n - doneAt >= (ctx.target === 'chaosCore' ? 2400 : ctx.target === 'graham' ? 1500 : 400)) break;
    if (n % 1500 === 0 && n > 0) await shot(emu, ctx, `k${String(n).padStart(5, '0')}`);
  }
  await emu.keys('none');
  const ds = await dsSnap(emu);
  const st = await status(emu);
  ctx.realKill = { frames: n, flagAt, doneAt, grants: (ds.wk.grants - w0) & 255, weapon: st.weapon, gs: st.gameState, room: st.room, fight: st.bossFight, rm: ds.rm.active, swarm: ds.swarm, dh: ds.dh, jt: ds.jt, snake: ds.snake };
  ctx.timeline = tl;
  await shot(emu, ctx, '3-end');
  if (doneAt === null) ctx.problem(`real kill not completed in ${n} frames (flag bit ${bit} never set)`);
}

/** Reads the weapon module's kill table / mask from the ROM option block (wk_opts = 0x087B5000). */
async function wkTable(emu) {
  const b = await emu.readBytes(0x087b5000, 0x60);
  return { flags: b[0], mode: b[1], mask: b.readUInt16LE(4), kill: [...b.subarray(8, 20)], boss: [...b.subarray(0x14, 0x24)] };
}
const popcount = (v) => { let n = 0; for (let x = v >>> 0; x; x &= x - 1) n++; return n; };

/** Waits (idle, A when not in control) until the weapon module's grant counter moves; returns frames waited or null. */
async function waitGrant(emu, g0, max = 4000) {
  let lastTicks = -1;
  let stalled = 0;
  for (let n = 0; n < max; n += 10) {
    const d = await dsSnap(emu);
    if (d.wk.grants !== g0) return n;
    const st = emu.lastStatus.aos;
    // a soul-get / level-up box keeps menu state 1 and input free but freezes entities (the core stops ticking)
    stalled = d.ticks === lastTicks ? stalled + 10 : 0;
    lastTicks = d.ticks;
    const box = stalled >= 30 && inControl(st);
    await emu.keys(st.gameState === 4 && st.menuState === 6 ? 'B' : !inControl(st) || box ? (n % 60 < 10 ? 'A' : 'none') : 'none');
    await emu.run(10);
  }
  await emu.keys('none');
  return null;
}

/**
 * A playthrough-like chain in ONE session (no state reloads): warp (flags kept) to each boss in turn, kill it (gym
 * bossHp 1 + bot), wait for the weapon grant; checks one grant per kill with the table weapon for kill k, no stale
 * module state from the previous fight (swarm / room effect / copy / twin re-arm in the next fight).
 */
async function scChain(emu, ctx, stateFile) {
  await emu.loadState(stateFile);
  await emu.clearFail();
  await mailbox(emu, 'god', { arg0: 1 });
  const tbl = await wkTable(emu);
  ctx.table = tbl;
  const order = (a.chain ? String(a.chain) : 'creakingSkull,manticore,greatArmor,bigGolem,headhunter,death,legion,balore,julius').split(',');
  ctx.steps = [];
  for (const target of order) {
    const step = { target };
    ctx.steps.push(step);
    ctx.target = target;
    try {
      const idx = ALL_TARGETS.indexOf(target);
      const mb = await mailbox(emu, 'warp', { arg0: idx });
      if (!mb.consumed || mb.result !== 0) { step.error = `warp ${mb.resultText}`; ctx.problem(`${target}: warp ${mb.resultText}`); continue; }
      const t = meta.targets[idx];
      const [s1, r1] = t.room.split(':').map(Number);
      await emu.until(0x02000088, 32, '==', await roomPointer(emu, s1, r1), 600);
      await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
      const [bs, br] = t.bossRoom.split(':').map(Number);
      const g = { target: t, antechamber: await roomPointer(emu, s1, r1), bossRoom: await roomPointer(emu, bs, br) };
      ctx.bossRoom = g.bossRoom;
      const f = await enterFight(emu, g, target, { maxFrames: 6000 });
      step.fight = f.fight;
      if (!f.fight) { ctx.problem(`${target}: fight did not start in the chain`); continue; }
      if (target === 'balore') await approachBalore(emu, towardsBoss(t));
      const d0 = await dsSnap(emu);
      const flagsBefore = parseInt((await status(emu)).bossFlags, 16);
      // a short fight first: the per-fight modules must arm again (no stale state from the last boss)
      await play(emu, ctx, 900, { policy: 'random', rnd: mulberry32(idx + 1), god: true, shotEvery: 0 });
      const d1 = await dsSnap(emu);
      step.armed = { rmFrames: d1.rm.frames - d0.rm.frames, swarmBorn: (d1.swarm.born - d0.swarm.born) & 0xffff, swarmState: d1.swarm.state, dh: d1.dh.state, jt: d1.jt.phase };
      const ev = await killBoss(emu, target, { flagBit: FLAG_BITS[target], maxFrames: 7000, after: 30 });
      step.flagFrame = ev.flagFrame;
      if (ev.flagFrame === null) { ctx.problem(`${target}: not killed in the chain`); continue; }
      // the module's kill number WR_NEXTK (0x0203F35D; since the round-2 fixes the gym's stage masks do not move it),
      // its table entry k mod 12; in a chain without gym jumps it equals the counted bosses down before the kill
      const k = await emu.read(0x0203f35d, 8);
      step.downBefore = popcount(flagsBefore & tbl.mask & ~(1 << FLAG_BITS[target]));
      const want = tbl.mode === 1 ? tbl.boss[FLAG_BITS[target]] : tbl.mode === 2 ? null : tbl.kill[k % 12];
      const waited = await waitGrant(emu, d0.wk.grants);
      const d2 = await dsSnap(emu);
      const st = await status(emu);
      Object.assign(step, { k, want, weapon: st.weapon, grants: (d2.wk.grants - d0.wk.grants) & 255, waited, lastId: d2.wk.lastId });
      if (waited === null && a.stuckdump) {
        const st2 = await status(emu); const d9 = await dsSnap(emu);
        step.stuck = { weaponEnt: hex(await emu.read(0x0201311c, 32)), gf: st2.globalFlags, lock: st2.inputLock, ms: st2.menuState, gates: hex(d9.bc.gates, 2), lastOvr: await emu.read(0x0203f014, 32), fc: st2.fc, wk: d9.wk, wkRaw: (await emu.readBytes(0x0203f340, 0x28)).toString('hex'), player: st2.player, ents: (await roomEntities(emu)).map((e) => `${e.update.toString(16)}/${e.id.toString(16)}/u${e.uid.toString(16)}/s${e.state}/${e.hp}@${e.x},${e.y}`) };
        await shot(emu, ctx, `stuck-${target}`);
      }
      if ((tbl.mask >> FLAG_BITS[target]) & 1) {
        if (waited === null) ctx.problem(`${target}: no weapon grant after the kill`);
        else if (want !== null && st.weapon !== want) ctx.problem(`${target}: kill ${k + 1} gave weapon ${st.weapon}, table says ${want}`);
      }
      await play(emu, ctx, 300, { policy: 'idle', rnd: mulberry32(9), god: true, shotEvery: 0, where: 'post' });
      const d3 = await dsSnap(emu);
      step.after = { grants: (d3.wk.grants - d0.wk.grants) & 255, rm: d3.rm.active, swarm: d3.swarm.state };
      if (step.after.grants > 1) ctx.problem(`${target}: ${step.after.grants} grants for one kill`);
      await shot(emu, ctx, `chain-${idx}-${target}`);
    } catch (e) {
      step.error = e.message;
      ctx.problem(`${target}: ${e.message}`);
      break;
    }
  }
  ctx.target = 'chain';
}

/**
 * Softcore re-kill (QoL softcore ROMs): enter a boss fight (auto-save at the entry), kill it, note the weapon; soft
 * reset, continue file 1 (back at the boss entry, before the kill), kill again: the same weapon, one grant each time.
 */
async function scRekill(emu, ctx, stateFile) {
  await emu.loadState(stateFile);
  await emu.clearFail();
  const tbl = await wkTable(emu);
  const runs = [];
  ctx.runs = runs;
  for (let attempt = 0; attempt < 2; attempt++) {
    const run = { attempt };
    runs.push(run);
    if (attempt === 0) {
      await mailbox(emu, 'god', { arg0: 1 });
      const idx = ALL_TARGETS.indexOf(ctx.target);
      const mb = await mailbox(emu, 'warp', { arg0: idx });
      if (!mb.consumed || mb.result !== 0) { ctx.problem(`warp ${mb.resultText}`); return; }
      const t = meta.targets[idx];
      const [s1, r1] = t.room.split(':').map(Number);
      await emu.until(0x02000088, 32, '==', await roomPointer(emu, s1, r1), 600);
      await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
      const [bs, br] = t.bossRoom.split(':').map(Number);
      ctx.bossRoom = await roomPointer(emu, bs, br);
      const f = await enterFight(emu, { target: t, antechamber: await roomPointer(emu, s1, r1), bossRoom: ctx.bossRoom }, ctx.target, { maxFrames: 6000 });
      run.fight = f.fight;
    } else {
      // soft reset, continue file 1 (the softcore auto-save at the boss entry)
      await emu.config('allow-reset', 1);
      await emu.keys('SELECT+START');
      await emu.run(4);
      await emu.keys('SELECT+START+A+B');
      await emu.run(6);
      await emu.keys('none');
      await emu.run(30);
      await emu.config('allow-reset', 0);
      await bootToTitle(emu);
      for (let i = 0; i < 40 && (await emu.read(0x02000010, 8)) !== 2; i++) await emu.press('A', 4, 30);
      for (let i = 0; i < 6 && (await emu.read(0x02000010, 8)) !== 4; i++) await emu.press('A', 4, 60);
      await waitForControl(emu, { maxFrames: 6000, stableFrames: 30 });
      const st = await status(emu);
      run.loaded = { room: st.room, fight: st.bossFight, flags: st.bossFlags, weapon: st.weapon };
      await mailbox(emu, 'god', { arg0: 1 });
      if (parseInt(st.room, 16) !== ctx.bossRoom) { ctx.problem(`continue did not load into the boss room (${st.room})`); return; }
      const f = await enterFight(emu, { target: { method: 'direct' }, bossRoom: ctx.bossRoom }, ctx.target, { maxFrames: 4000 });
      run.fight = f.fight;
    }
    const d0 = await dsSnap(emu);
    const st0 = await status(emu);
    run.before = { weapon: st0.weapon, flags: st0.bossFlags, wk: { grants: d0.wk.grants, done: hex(d0.wk.done, 4), resyncs: d0.wk.resyncs, adopts: d0.wk.adopts } };
    const ev = await killBoss(emu, ctx.target, { flagBit: FLAG_BITS[ctx.target], maxFrames: 7000, after: 30 });
    run.flagFrame = ev.flagFrame;
    const waited = await waitGrant(emu, d0.wk.grants);
    const d1 = await dsSnap(emu);
    const st1 = await status(emu);
    run.after = { weapon: st1.weapon, grants: (d1.wk.grants - d0.wk.grants) & 255, waited, owned: await emu.read(0x020132b4 + st1.weapon, 8) };
    await shot(emu, ctx, `rekill-${attempt}`);
  }
  run0: {
    const [r0, r1] = runs;
    if (!r1?.after) break run0;
    if (r0.after.weapon !== r1.after.weapon) ctx.problem(`re-kill gave weapon ${r1.after.weapon}, first kill ${r0.after.weapon}`);
    if (r0.after.grants !== 1 || r1.after.grants !== 1) ctx.problem(`grants ${r0.after.grants} / ${r1.after.grants}`);
    ctx.expected = tbl.kill[0];
  }
}

const SC = {
  rekill: scRekill,
  chain: scChain,
  realkill: scRealKill,
  'soak-random': (e, c, s) => scSoak(e, c, s, 'random'),
  'soak-idle': (e, c, s) => scSoak(e, c, s, 'idle'),
  kill: scKill,
  pause: scPause,
  death: scDeath,
  softreset: scSoftReset,
  transit: scTransit,
  roam: scRoam,
};

const emuOpts = { rom, outDir: out };
let emu = await AosEmu.start(emuOpts);
const stateFile = `${name}-ng.state`;
await newGameToControl(emu);
await emu.saveState(stateFile);
for (const sc of scenarios) {
  const tlist = sc === 'roam' || sc === 'chain' ? [sc] : targets;
  for (const t of tlist) {
    const ctx = newCtx(sc, t);
    const t0 = Date.now();
    try {
      if (emu.exited) { emu = await AosEmu.start(emuOpts); }
      await emu.keys('none');
      await emu.clearFail();
      await emu.config('stop-on-fail', 1);
      await SC[sc](emu, ctx, stateFile);
    } catch (e) {
      ctx.problem(`exception: ${e.message}`);
      try { await shot(emu, ctx, 'exception'); } catch { /* */ }
    }
    try {
      const rep = await emu.report();
      ctx.report = { result: rep.result, fail: rep.fail, slots: rep.slots, events: (rep.events ?? []).slice(-5) };
      if (rep.fail && !ctx.problems.some((p) => p.startsWith('watchdog'))) ctx.problem(`watchdog ${rep.fail.kind}: ${rep.fail.detail}`);
    } catch { /* runner gone */ }
    ctx.ms = Date.now() - t0;
    ctx.ok = ctx.problems.length === 0;
    const { problem, leak, ...rec } = ctx;
    if (ctx.shots.length > 2) {
      try { rec.montage = montage(path.join(out, `${name}-${sc}-${t}-montage.png`), ctx.shots.slice(0, 16), 4); } catch (e) { rec.montageError = e.message; }
    }
    emit(rec);
    // a failed runner: restart it for the next case
    if (ctx.report?.fail) {
      try { await emu.close(); } catch { /* */ }
      emu = await AosEmu.start(emuOpts);
      await emu.loadState(stateFile);
    }
  }
}
await emu.close();
