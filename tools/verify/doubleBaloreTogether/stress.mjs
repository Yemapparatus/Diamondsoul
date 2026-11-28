#!/usr/bin/env node
// tools/verify/doubleBaloreTogether/stress.mjs - VERIFIER (emulator stress skeptic) for "Double Balore (both at once)".
// Tries to crash, softlock or corrupt the simultaneous Double Balore in the window-free emulator (tools/emu), on ROMs
// from roms.mjs. Every scenario records problems (watchdog, wrong colours, wrong palette entries, stacked hands,
// orphans, hidden-but-alive bodies, rewards != 1/1, no control after the fight) and peaks (room / particle slots,
// affine, OAM, VRAM, palette entries, frames at 46/46), plus eye beams per body and flames per beam.
//
//   node tools/verify/doubleBaloreTogether/stress.mjs --rom <scratch>/<name>.gba --out <dir> [--plans a,b] [--seed 1]
//        [--soak 12000]
// plans: soak, killsP1, killsRMixed, killsMixed, gap4, gap5, gap6, gapNear, same, entryKill, pauseFade, p2long,
//        softcore, reset, hooks
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { bootToTitle, inControl, newGameToControl, waitForControl } from '../../emu/scripts/aos-flow.mjs';
import { GAME, enterBossRoom, gymTo, mailbox, montage, must, readMeta, roomEntities, safeOutDir, toughen, GYM_TARGETS } from '../../emu/scripts/juliusTwin-lib.mjs';
import { mulberry32, randomKeys } from '../diamond/emu-lib.mjs';
import { BODY, HAND, dbtRam, dsCore, hex, inspect, newAttacks, newPeaks, newRewards, scanRewards, trackAttacks } from './lib.mjs';

const A = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) A[process.argv[i].slice(2)] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--') ? true : process.argv[++i];
const ROM = path.resolve(A.rom);
const NAME = path.basename(ROM, '.gba');
const OUT = safeOutDir(A.out || path.join(path.dirname(ROM), `${NAME}-stress`));
const META = readMeta(ROM);
const ROMBUF = fs.readFileSync(ROM);
const SEED = Number(A.seed ?? 1);
const SOAK = Number(A.soak ?? 12000);
const PLANS = String(A.plans ?? 'soak,killsP1,killsRMixed,killsMixed,gap4,gap5,gap6,gapNear,pauseFade,p2long,reset').split(',');
const JSONL = path.join(OUT, `${NAME}-stress.jsonl`);
const BOSSFLAG = 6;

function log(o) {
  fs.appendFileSync(JSONL, JSON.stringify(o) + '\n');
}

// ------------------------------------------------------------------------------------------------ context
function newCtx(plan) {
  return { plan, peaks: newPeaks(), counts: {}, orphanSince: {}, problems: [], notes: [], shots: [], atk: newAttacks(), rewards: newRewards(), samples: [], frame: 0, playerUpdate: null };
}
function problem(ctx, p) {
  if (ctx.problems.length < 80) ctx.problems.push(`${ctx.frame}: ${p}`);
}
async function shot(emu, ctx, tag) {
  const f = path.join(OUT, `${NAME}-${ctx.plan}-${String(ctx.shots.length).padStart(2, '0')}-${tag}.png`);
  await emu.screenshot(f);
  ctx.shots.push(f);
}
async function look(emu, ctx, opts = {}) {
  const st = emu.lastStatus?.aos;
  const skip = opts.skipColours || !st || st.menuState !== 1 || st.gameState !== 4;
  const r = await inspect(emu, ctx, { romBuf: ROMBUF, frame: ctx.frame, skipColours: skip, label: opts.label ?? '' });
  for (const p of r.problems) problem(ctx, p);
  const ram = await dbtRam(emu);
  trackAttacks(ctx.atk, r.census, ram.orig, ram.copy);
  if (ctx.frame % 300 < 3 || opts.keep) ctx.samples.push(r.sample);
  return r;
}
async function step(emu, ctx, n = 1) {
  const r = await emu.run(n);
  ctx.frame += r.ran ?? n;
  if (r.fail) {
    problem(ctx, `WATCHDOG ${r.fail.kind}: ${r.fail.detail}`);
    try {
      await shot(emu, ctx, 'watchdog');
    } catch {
      /* gone */
    }
    throw new Error(`watchdog ${r.fail.kind}: ${r.fail.detail}`);
  }
  return r;
}

const fightOn = async (emu) => ((await emu.read(0x0200042c, 32)) & 2) !== 0;
const flagSet = async (emu) => (((await emu.read(0x0200037e, 16)) >> BOSSFLAG) & 1) === 1;

/** The two bodies (room slots only: cheap). */
async function bodies(emu) {
  const es = await roomEntities(emu);
  const bs = es.filter((e) => e.update === BODY);
  return { es, bs, orig: bs.find((b) => b.uid !== 0x3c) ?? null, copy: bs.find((b) => b.uid === 0x3c) ?? null };
}

// ------------------------------------------------------------------------------------------------ the player
/**
 * Plays `frames` frames: the bot chases a body (switching between the two every `switchEvery` frames: both are hit
 * constantly), mixed with random input (policy 'mixed': about a third of the steps), random pause / map openings
 * (pauses: true), HP holds hp(role, body) -> [floor, max]. Inspects every `every` frames. `until(b)` ends early.
 */
async function play(emu, ctx, frames, { rnd, hp = () => [300, null], policy = 'mixed', every = 6, pauses = true, switchEvery = 240, until = null, target = null, shotEvery = 1500 }) {
  const end = ctx.frame + frames;
  let lastTough = -999;
  let lastShot = ctx.frame;
  let lastLook = -999;
  let lastTicks = null;
  let stall = 0;
  let mode = 'bot';
  let modeUntil = 0;
  while (ctx.frame < end) {
    const st = emu.lastStatus?.aos ?? (await emu.status()).aos;
    const b = await bodies(emu);
    if (until && (await until(b, st))) return { ended: true };
    for (const x of b.bs) {
      if (x.state === 4 || x.state === 0 || x.state === 1) continue;
      const [floor, max] = hp(x.uid === 0x3c ? 'copy' : 'orig', x);
      if (x.hp > 0 && x.hp < floor) await emu.write(x.addr + 0x34, 16, floor + 150);
      else if (max != null && x.hp > max) await emu.write(x.addr + 0x34, 16, max);
    }
    if (ctx.frame - lastTough >= 60) {
      await toughen(emu);
      lastTough = ctx.frame;
    }
    // message boxes (soul get, level up): the DS core's tick counter stalls while the game is frozen
    const ticks = (await dsCore(emu)).ticks;
    stall = ticks === lastTicks && st.menuState === 1 ? stall + 1 : 0;
    lastTicks = ticks;
    let keys = 'none';
    if (st.menuState === 6 || st.menuState === 0x0a || st.menuState === 0x0b) keys = ctx.frame % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st) || stall > 20) keys = ctx.frame % 12 < 2 ? 'A' : 'none';
    else {
      if (ctx.frame >= modeUntil) {
        mode = policy === 'bot' ? 'bot' : policy === 'random' ? 'random' : rnd() < 0.33 ? 'random' : 'bot';
        modeUntil = ctx.frame + 30 + Math.floor(rnd() * 120);
      }
      if (pauses && rnd() < 0.004) {
        // pause menu or map for a random time, inspected while open (colours skipped), then closed
        const which = rnd() < 0.75 ? 'START' : 'SELECT';
        must(await emu.press(which, 3, 3), 'open menu');
        ctx.frame += 6;
        ctx.counts[`open${which}`] = (ctx.counts[`open${which}`] ?? 0) + 1;
        const hold = 10 + Math.floor(rnd() * 140);
        for (let k = 0; k < hold; k += 10) await step(emu, ctx, 10);
        await look(emu, ctx, { skipColours: true });
        for (let t = 0; t < 12; t++) {
          const s2 = (await emu.status()).aos;
          if (s2.menuState === 1 && s2.gameState === 4) break;
          must(await emu.press(t % 3 === 2 ? which : 'B', 3, 12), 'close menu');
          ctx.frame += 15;
        }
        await step(emu, ctx, 2);
        await look(emu, ctx, { label: `after ${which}` });
        continue;
      }
      if (mode === 'random') keys = randomKeys(rnd, { allowStart: false }).keys;
      else {
        const alive = b.bs.filter((x) => x.state !== 4);
        let t = null;
        if (target) t = alive.find((x) => x.addr === target) ?? null;
        if (!t && alive.length) t = alive[Math.floor(ctx.frame / switchEvery) % alive.length];
        if (t) {
          const dx = t.x - st.player.x;
          const k = [];
          if (Math.abs(dx) > 24) k.push(dx > 0 ? 'RIGHT' : 'LEFT');
          else if (ctx.frame % 28 < 2) k.push(dx >= 0 ? 'RIGHT' : 'LEFT');
          if (Math.abs(dx) <= 60 && ctx.frame % 12 < 3) k.push('B');
          if (ctx.frame % 64 >= 40 && ctx.frame % 64 < 50) k.push('A');
          keys = k.length ? k.join('+') : 'none';
        }
      }
    }
    await emu.keys(keys);
    await step(emu, ctx, 2);
    if (ctx.frame - lastLook >= every) {
      lastLook = ctx.frame;
      await look(emu, ctx);
      if (ctx.frame % 8 < 2) await scanRewards(emu, ctx.rewards);
    }
    if (shotEvery && ctx.frame - lastShot >= shotEvery) {
      lastShot = ctx.frame;
      await shot(emu, ctx, `play-${ctx.frame}`);
    }
  }
  await emu.keys('none');
  return { ended: false };
}

/** Hits `addr` (HP set to 1 when `ready()`; the others held) until he enters his death state; inspects every 2 frames. */
async function kill(emu, ctx, addr, rnd, { holdOthers = 600, ready = async () => true, max = 4000 } = {}) {
  const t0 = ctx.frame;
  let armed = false;
  const r = await play(emu, ctx, max, {
    rnd,
    policy: 'bot',
    pauses: false,
    every: 2,
    target: addr,
    shotEvery: 0,
    hp: (role, x) => (x.addr === addr ? [armed ? 0 : 300, null] : [holdOthers, null]),
    until: async (b) => {
      const x = b.bs.find((y) => y.addr === addr);
      if (!x) return true;
      if (x.state === 4) return true;
      if (!armed && (await ready(b))) armed = true;
      if (armed && x.hp > 1) await emu.write(addr + 0x34, 16, 1);
      return false;
    },
  });
  return { killed: r.ended, frames: ctx.frame - t0, at: ctx.frame };
}

/** Follows deaths until no Balore body is left (or `max`), inspecting every 2 frames, counting rewards. */
async function followDeaths(emu, ctx, rnd, { max = 1500, label = 'death' } = {}) {
  const states = [];
  let gone = null;
  for (let f = 0; f < max; f += 2) {
    const b = await bodies(emu);
    const key = b.bs.map((x) => `${x.uid === 0x3c ? 'C' : 'O'}${x.state}/${x.sub}${x.state === 4 ? '' : ''}`).join(',') || 'none';
    if (states[states.length - 1]?.k !== key) states.push({ f: ctx.frame, k: key });
    const st = emu.lastStatus?.aos;
    const flashing = b.bs.some((x) => x.state === 4 && x.sub <= 2);
    await look(emu, ctx, { skipColours: flashing });
    await scanRewards(emu, ctx.rewards);
    if (!b.bs.length && gone === null) gone = ctx.frame;
    if (gone !== null && ctx.frame - gone > 60) break;
    if ([60, 160, 240].includes(f)) await shot(emu, ctx, `${label}-${f}`);
    // keep Soma alive; fight on against a survivor (bot) but do not let him die
    const alive = b.bs.filter((x) => x.state !== 4);
    for (const x of alive) if (x.hp < 300) await emu.write(x.addr + 0x34, 16, 600);
    let keys = 'none';
    if (st && (st.menuState === 6 || !inControl(st))) keys = ctx.frame % 12 < 2 ? 'A' : 'none';
    else if (alive.length && rnd() < 0.7) {
      const t = alive[0];
      const dx = t.x - (st?.player?.x ?? 120);
      keys = [Math.abs(dx) > 24 ? (dx > 0 ? 'RIGHT' : 'LEFT') : null, ctx.frame % 12 < 3 ? 'B' : null].filter(Boolean).join('+') || 'none';
    }
    await emu.keys(keys);
    await step(emu, ctx, 2);
  }
  await emu.keys('none');
  return { states, gone };
}

/** After the last death: rewards, flags, control. */
async function finish(emu, ctx) {
  for (let i = 0; i < 40; i++) {
    await scanRewards(emu, ctx.rewards);
    const st = (await emu.status()).aos;
    if (inControl(st) && !(await fightOn(emu))) break;
    if (st.menuState === 1 && !inControl(st)) must(await emu.press('A', 2, 18), 'box A');
    else await step(emu, ctx, 20);
    ctx.frame += 0;
  }
  let control = null;
  for (let f = 0; f < 1200; f += 10) {
    const st = (await emu.status()).aos;
    if (inControl(st)) {
      control = f;
      break;
    }
    if (!inControl(st)) must(await emu.press('A', 2, 8), 'control A');
    else await step(emu, ctx, 10);
  }
  await scanRewards(emu, ctx.rewards);
  const out = { orbs: ctx.rewards.orb, souls: ctx.rewards.soul, flag: await flagSet(emu), fight: await fightOn(emu), ram: await dbtRam(emu), control };
  if (out.orbs !== 1 || out.souls !== 1) problem(ctx, `rewards: ${out.orbs} orbs, ${out.souls} souls`);
  if (!out.flag) problem(ctx, 'BossFlags bit 6 not set after both died');
  if (out.fight) problem(ctx, 'fight bit still on after both died');
  if (control === null) problem(ctx, 'no control after the fight (softlock?)');
  if (out.ram.state !== 3) problem(ctx, `module state ${out.ram.state} (want 3 done)`);
  await shot(emu, ctx, 'after');
  return out;
}

// ------------------------------------------------------------------------------------------------ setup
async function approach(emu, dir, maxFrames = 900) {
  const forced = async () => ((await emu.read(0x0203f046, 8)) & 0x08) !== 0;
  let spent = 0;
  while (spent < maxFrames && (await forced())) {
    must(await emu.run(10), 'door walk-in');
    spent += 10;
  }
  while (spent < maxFrames) {
    await emu.keys(dir);
    must(await emu.run(10), 'approach');
    spent += 10;
    if (await forced()) break;
  }
  await emu.keys('none');
  return spent;
}

/** gym -> Balore -> his entry followed frame by frame; saves <name>-entry.state (copy + 20 frames) and -s0.state. */
async function setup(emu, ctx, { fromNewGame = true } = {}) {
  if (fromNewGame) await newGameToControl(emu);
  const a = await gymTo(emu, { target: 'balore', tier: 'stage', meta: META });
  const dir = await enterBossRoom(emu, a.target);
  await approach(emu, dir);
  let first = null;
  let copyAt = null;
  let entrySaved = false;
  for (let f = 0; f < 6000; f++) {
    const b = await bodies(emu);
    if (first === null && b.bs.length) first = ctx.frame;
    if (b.copy && copyAt === null) copyAt = ctx.frame;
    if (copyAt !== null && !entrySaved && ctx.frame - copyAt >= 20) {
      await emu.saveState(path.join(OUT, `${NAME}-entry.state`));
      entrySaved = true;
    }
    if (first !== null && ctx.frame - first > 2) {
      if (f % 2 === 0) await look(emu, ctx, { skipColours: true });
      if (b.orig && b.copy && b.orig.state === 2 && (b.copy.state === 2 || b.copy.state === 3) && ctx.frame - first > 60) break;
    }
    const st = emu.lastStatus?.aos;
    if (first === null && st && st.menuState === 6) must(await emu.press('B', 4, 20), 'B');
    await step(emu, ctx, 1);
  }
  await toughen(emu);
  await step(emu, ctx, 30);
  await look(emu, ctx, { keep: true });
  await shot(emu, ctx, 'both-idle');
  const ram = await dbtRam(emu);
  const b = await bodies(emu);
  if (!b.copy || !b.orig) problem(ctx, `setup: bodies orig=${!!b.orig} copy=${!!b.copy}`);
  if (ram.fallbacks) problem(ctx, `setup: guard A fell back ${ram.fallbacks}x`);
  await emu.saveState(path.join(OUT, `${NAME}-s0.state`));
  return { first, copyAt, ram, orig: b.orig && { addr: hex(b.orig.addr), hp: b.orig.hp, x: b.orig.x, state: b.orig.state }, copy: b.copy && { addr: hex(b.copy.addr), hp: b.copy.hp, x: b.copy.x, state: b.copy.state } };
}

async function load(emu, ctx, which) {
  await emu.loadState(path.join(OUT, `${NAME}-${which}.state`));
  await emu.clearFail();
  await toughen(emu);
  must(await emu.run(2), 'settle');
  ctx.playerUpdate = await emu.read(0x020004e4, 32);
}

// ------------------------------------------------------------------------------------------------ plans
const P = {};

/** Long random / adversarial session: phase 1, mixed, both phase 2, with pauses and maps; no kill. */
P.soak = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  const per = Math.floor(SOAK / 4);
  ctx.notes.push('segment A: both phase 1');
  await play(emu, ctx, per, { rnd, hp: () => [2100, null] });
  ctx.notes.push('segment B: original phase 2, copy phase 1');
  let b = await bodies(emu);
  if (b.orig) await emu.write(b.orig.addr + 0x34, 16, 1900);
  await play(emu, ctx, per, { rnd, hp: (role) => (role === 'orig' ? [300, null] : [2100, null]) });
  ctx.notes.push('segment C: both phase 2');
  b = await bodies(emu);
  if (b.copy) await emu.write(b.copy.addr + 0x34, 16, 1900);
  await play(emu, ctx, 2 * per, { rnd, hp: () => [300, null] });
  await emu.saveState(path.join(OUT, `${NAME}-s2.state`));
  b = await bodies(emu);
  ctx.result = { end: b.bs.map((x) => `${x.uid === 0x3c ? 'C' : 'O'} s${x.state}`).join(' '), ram: await dbtRam(emu) };
  if (b.bs.length !== 2 || b.bs.some((x) => x.state !== 3)) problem(ctx, `soak end: ${ctx.result.end}`);
};

async function twoKills(emu, ctx, rnd, firstRole, { setupHp, gapReady = null, label = '' }) {
  let b = await bodies(emu);
  if (setupHp) await setupHp(b);
  b = await bodies(emu);
  const first = firstRole === 'orig' ? b.orig : b.copy;
  const second = firstRole === 'orig' ? b.copy : b.orig;
  ctx.result = { first: firstRole, before: b.bs.map((x) => `${x.uid === 0x3c ? 'C' : 'O'} s${x.state} hp${x.hp}`).join(' ') };
  const k1 = await kill(emu, ctx, first.addr, rnd, { holdOthers: 600 });
  await shot(emu, ctx, `${label}first-hit`);
  ctx.result.k1 = k1;
  // the second: the bot goes to him; his HP drops to 1 only when gapReady() says so (default: right away)
  const k2 = await kill(emu, ctx, second.addr, rnd, {
    holdOthers: 600,
    ready: async () => {
      if (!gapReady) return true;
      const r = await gapReady(first.addr);
      return r;
    },
  });
  await shot(emu, ctx, `${label}second-hit`);
  ctx.result.k2 = k2;
  ctx.result.gap = k2.at - k1.at;
  const d = await followDeaths(emu, ctx, rnd, { label: `${label}deaths` });
  ctx.result.deaths = d.states;
  ctx.result.ramAfterDeaths = await dbtRam(emu);
  ctx.result.end = await finish(emu, ctx);
}

/** A dying body's substate (or 'gone'). */
async function subOf(emu, addr) {
  const b = await bodies(emu);
  const x = b.bs.find((y) => y.addr === addr);
  return x ? { state: x.state, sub: x.sub } : null;
}

P.killsP1 = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  await play(emu, ctx, 400, { rnd, hp: () => [2100, null], pauses: false });
  await twoKills(emu, ctx, rnd, 'orig', { label: 'p1-' });
};
P.killsP1copy = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  await play(emu, ctx, 400, { rnd, hp: () => [2100, null], pauses: false });
  await twoKills(emu, ctx, rnd, 'copy', { label: 'p1c-' });
};
/** The copy in phase 2, the original (hands out, phase 1) killed first. */
P.killsRMixed = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  let b = await bodies(emu);
  if (b.copy) await emu.write(b.copy.addr + 0x34, 16, 1900);
  await play(emu, ctx, 700, { rnd, hp: (role) => (role === 'copy' ? [300, null] : [2100, null]), pauses: false });
  await twoKills(emu, ctx, rnd, 'orig', { label: 'rm-' });
};
/** The original in phase 2 killed first while the copy punches (phase 1); killed when no attack of his is out. */
P.killsMixed = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  let b = await bodies(emu);
  if (b.orig) await emu.write(b.orig.addr + 0x34, 16, 1900);
  await play(emu, ctx, 700, { rnd, hp: (role) => (role === 'orig' ? [300, null] : [2100, null]), pauses: false });
  b = await bodies(emu);
  // wait (fighting) until no eye beam / flame / flare is out, then kill him
  const t0 = ctx.frame;
  await play(emu, ctx, 1500, {
    rnd,
    pauses: false,
    hp: (role) => (role === 'orig' ? [300, null] : [2100, null]),
    until: async (bb) => !bb.es.some((e) => [0x080b53f9, 0x080b5225, 0x080b5095].includes(e.update)),
  });
  ctx.notes.push(`no attack out after ${ctx.frame - t0} frames`);
  const k1 = await kill(emu, ctx, b.orig.addr, rnd, { holdOthers: 2100 });
  ctx.result = { k1 };
  // follow the first death with the copy kept in phase 1, then bring him to phase 2 and fight 900 frames
  for (let f = 0; f < 400; f += 2) {
    const bb = await bodies(emu);
    for (const x of bb.bs) if (x.state !== 4 && x.hp < 2100) await emu.write(x.addr + 0x34, 16, 2300);
    await look(emu, ctx, { skipColours: bb.bs.some((x) => x.state === 4 && x.sub <= 2) });
    await scanRewards(emu, ctx.rewards);
    if (!bb.orig) break;
    await step(emu, ctx, 2);
  }
  ctx.result.ramAfterFirst = await dbtRam(emu);
  b = await bodies(emu);
  if (b.copy) await emu.write(b.copy.addr + 0x34, 16, 1900);
  await play(emu, ctx, 1200, { rnd, hp: () => [300, null], pauses: false });
  // the survivor's phase-2 attacks: which entries
  const bb = await bodies(emu);
  ctx.result.survivor = bb.bs.map((x) => `${x.uid === 0x3c ? 'C' : 'O'} s${x.state}`).join(' ');
  ctx.result.attacksAfter = { beams: ctx.atk.beams, flames: ctx.atk.flames };
  if (bb.copy) {
    await kill(emu, ctx, bb.copy.addr, rnd);
    await followDeaths(emu, ctx, rnd, { label: 'mixed-last' });
  }
  ctx.result.end = await finish(emu, ctx);
};

/**
 * The original in phase 2 killed at once while the copy punches (phase 1): which entities hold entry 0x0D through his
 * death (could he be moved to the attack entry 0x0D?), then the copy in phase 2: his attacks' entry and row.
 */
P.mixed0D = async (emu, ctx, rnd) => mixedFirst(emu, ctx, rnd, 2);
/** As mixed0D, but the original dies in phase 1 (HP 1 in state 2: a harness-only kill, no phase-2 flares out). */
P.p1then2 = async (emu, ctx, rnd) => mixedFirst(emu, ctx, rnd, 1);
async function mixedFirst(emu, ctx, rnd, origPhase) {
  await load(emu, ctx, 's0');
  let b = await bodies(emu);
  if (origPhase === 2) await emu.write(b.orig.addr + 0x34, 16, 1900);
  await play(emu, ctx, Number(A.mixedLead ?? 500), { rnd, hp: (role) => (role === "orig" && origPhase === 2 ? [300, null] : [2100, null]), pauses: false });
  b = await bodies(emu);
  const k1 = await kill(emu, ctx, b.orig.addr, rnd, { holdOthers: 2100 });
  const trace = [];
  let prevKey = '';
  for (let f = 0; f < 400; f += 2) {
    const c = await (await import('../../emu/scripts/doubleBalore-spike-lib.mjs')).baloreCensus(emu);
    const o = c.bodies.find((x) => x.addr === b.orig.addr);
    const on0D = c.entities.filter((e) => e.pal2c === 0x0d).map((e) => `${e.role}${e.w18 === b.orig.addr ? 'O' : 'C'}`);
    const counts = {};
    for (const r of on0D) counts[r] = (counts[r] ?? 0) + 1;
    const ram = await dbtRam(emu);
    // particle-slot entities drawn with OBJ palette 13 (the death explosion's), and the four row bytes
    const pb = await emu.readBytes(0x02002a88, 135 * 0x84);
    let p13 = 0;
    for (let i = 0; i < 135; i++) if (pb.readUInt32LE(i * 0x84) && ((pb[i * 0x84 + 0x5a] >> 3) & 15) === 13) p13++;
    const rws = [...(await emu.readBytes(0x020003f0, 4))].join(',');
    const key = `${o ? `${o.state}/${o.sub} e${o.pal2c.toString(16)}` : 'gone'} ${JSON.stringify(counts)} part13:${p13} rows ${rws} rep${ram.repEntry}`;
    if (key !== prevKey) trace.push(`${ctx.frame}: ${key}`);
    prevKey = key;
    const bb = await bodies(emu);
    for (const x of bb.bs) if (x.state !== 4 && x.hp < 2100) await emu.write(x.addr + 0x34, 16, 2300);
    await look(emu, ctx);
    await scanRewards(emu, ctx.rewards);
    if (!o) break;
    await step(emu, ctx, 2);
  }
  ctx.result = { k1, trace: trace.slice(0, 60), ramAfterFirst: await dbtRam(emu) };
  await shot(emu, ctx, 'first-gone');
  b = await bodies(emu);
  if (b.copy) await emu.write(b.copy.addr + 0x34, 16, 1900);
  await play(emu, ctx, 1500, { rnd, hp: () => [300, null], pauses: false, every: 2 });
  const rows = await emu.readBytes(0x020003f0, 4);
  ctx.result.rowsAfter = [...rows];
  ctx.result.atkRowSeen = ctx.atkRowSeen ?? null;
  ctx.result.fallbacks = (await dbtRam(emu)).fallbacks;
  await shot(emu, ctx, 'survivor-p2');
  b = await bodies(emu);
  if (b.copy) await kill(emu, ctx, b.copy.addr, rnd);
  await followDeaths(emu, ctx, rnd, { label: 'm0d-last' });
  ctx.result.end = await finish(emu, ctx);
}

/** Both pinned at 300-900 HP (beam every 80 frames) in phase 2: eye beams per body and the longest wait of each. */
P.p2low = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  const b = await bodies(emu);
  for (const x of b.bs) await emu.write(x.addr + 0x34, 16, 900);
  const gaps = { O: { last: ctx.frame, max: 0 }, C: { last: ctx.frame, max: 0 } };
  let prevO = 0;
  let prevC = 0;
  const r0 = await dbtRam(emu);
  await play(emu, ctx, Number(A.p2frames ?? 5000), {
    rnd,
    hp: () => [300, 900],
    pauses: false,
    every: 2,
    policy: A.p2policy ?? 'bot',
    shotEvery: 2500,
    until: async () => {
      for (const [k, prev] of [['O', prevO], ['C', prevC]]) {
        if (ctx.atk.beams[k] !== prev) {
          gaps[k].max = Math.max(gaps[k].max, ctx.frame - gaps[k].last);
          gaps[k].last = ctx.frame;
        }
      }
      prevO = ctx.atk.beams.O;
      prevC = ctx.atk.beams.C;
      return false;
    },
  });
  for (const k of ['O', 'C']) gaps[k].max = Math.max(gaps[k].max, ctx.frame - gaps[k].last);
  const r1 = await dbtRam(emu);
  ctx.result = { beams: ctx.atk.beams, longestWithoutBeam: { O: gaps.O.max, C: gaps.C.max }, flamesPerBeam: ctx.atk.flamesPerBeam.map((s) => s.replace(/\.\d+/, '')).join(' '), holds: r1.holds - r0.holds, events: hex(r1.events, 4) };
  if (gaps.C.max > 600 || gaps.O.max > 600) problem(ctx, `a Balore fired no eye beam for ${Math.max(gaps.C.max, gaps.O.max)} frames (original ${gaps.O.max}, copy ${gaps.C.max}; beams ${JSON.stringify(ctx.atk.beams)})`);
};

/** Both in phase 2 (from soak's s2 or set here); the second killed while the first is in substate `sub`. */
function gapPlan(sub) {
  return async (emu, ctx, rnd) => {
    await load(emu, ctx, fs.existsSync(path.join(OUT, `${NAME}-s2.state`)) ? 's2' : 's0');
    let b = await bodies(emu);
    for (const x of b.bs) if (x.hp > 1900) await emu.write(x.addr + 0x34, 16, 1900);
    await play(emu, ctx, 300, { rnd, hp: () => [300, null], pauses: false });
    await twoKills(emu, ctx, rnd, rnd() < 0.5 ? 'orig' : 'copy', {
      label: `g${sub}-`,
      gapReady:
        sub === null
          ? null
          : async (firstAddr) => {
              const s = await subOf(emu, firstAddr);
              return !s || (s.state === 4 && s.sub >= sub);
            },
    });
  };
}
P.gap4 = gapPlan(4);
P.gap5 = gapPlan(5);
P.gap6 = gapPlan(6);
P.gapNear = gapPlan(null);

/** Offset ROM: both at 1 HP, Soma between the faces: one swing may kill both in the same frame. */
P.same = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  let b = await bodies(emu);
  for (const x of b.bs) await emu.write(x.addr + 0x34, 16, 1900);
  await play(emu, ctx, 300, { rnd, hp: () => [300, null], pauses: false });
  // walk to the middle between the faces (screen x, recomputed as the camera moves), then both to 1 HP: jump and swing
  let dyingAt = {};
  let armedAt = null;
  for (let f = 0; f < 4000; f += 2) {
    const st = emu.lastStatus.aos;
    const bb = await bodies(emu);
    for (const x of bb.bs) if (x.state === 4 && dyingAt[x.uid === 0x3c ? 'C' : 'O'] == null) dyingAt[x.uid === 0x3c ? 'C' : 'O'] = ctx.frame;
    if (bb.bs.every((x) => x.state === 4)) break;
    const up = bb.bs.filter((x) => x.state !== 4);
    const mid = up.length === 2 ? Math.round((up[0].x + up[1].x) / 2) + Number(A.midShift ?? 0) : up[0]?.x ?? 120;
    const dx = mid - st.player.x;
    const near = Math.abs(dx) <= 10;
    if (near && armedAt === null) armedAt = ctx.frame;
    for (const x of up) if (armedAt !== null) await emu.write(x.addr + 0x34, 16, 1);
    else if (x.hp < 300) await emu.write(x.addr + 0x34, 16, 600);
    const k = [];
    if (!near) k.push(dx > 0 ? 'RIGHT' : 'LEFT');
    const ph = ctx.frame % 48;
    if (ph < 14) k.push('A');
    if (ph >= 10 && ph < 16) k.push('B');
    await emu.keys(k.join('+') || 'none');
    await step(emu, ctx, 2);
    if (f % 6 === 0) await look(emu, ctx);
  }
  ctx.result = { dyingAt, gap: dyingAt.C != null && dyingAt.O != null ? Math.abs(dyingAt.C - dyingAt.O) : null };
  // finish whoever is left
  b = await bodies(emu);
  for (const x of b.bs.filter((y) => y.state !== 4)) await kill(emu, ctx, x.addr, rnd);
  const d = await followDeaths(emu, ctx, rnd, { label: 'same' });
  ctx.result.deaths = d.states;
  ctx.result.end = await finish(emu, ctx);
};

/** From the entry state (copy + 20 frames): the copy is hit hard during his entry (HP 1), then the original. */
P.entryKill = async (emu, ctx, rnd) => {
  await load(emu, ctx, 'entry');
  const t0 = ctx.frame;
  let died = null;
  for (let f = 0; f < 1200; f += 2) {
    const st = emu.lastStatus.aos;
    const b = await bodies(emu);
    if (b.copy && b.copy.state === 4 && died === null) {
      died = { f: ctx.frame - t0, origState: b.orig?.state };
      await shot(emu, ctx, 'copy-died-in-entry');
    }
    if (died && ctx.frame - t0 > died.f + 400) break;
    if (b.copy && b.copy.state !== 4) await emu.write(b.copy.addr + 0x34, 16, 1);
    if (b.orig && b.orig.state !== 4 && b.orig.hp < 600) await emu.write(b.orig.addr + 0x34, 16, 900);
    const t = b.copy ?? b.orig;
    let keys = 'none';
    if (t && inControl(st)) {
      const dx = t.x - st.player.x;
      keys = [Math.abs(dx) > 20 ? (dx > 0 ? 'RIGHT' : 'LEFT') : null, ctx.frame % 10 < 3 ? 'B' : null, ctx.frame % 64 >= 40 && ctx.frame % 64 < 50 ? 'A' : null].filter(Boolean).join('+') || 'none';
    } else if (!inControl(st)) keys = ctx.frame % 12 < 2 ? 'A' : 'none';
    await emu.keys(keys);
    await step(emu, ctx, 2);
    await look(emu, ctx, { skipColours: true });
    await scanRewards(emu, ctx.rewards);
  }
  ctx.result = { copyDied: died, ram: await dbtRam(emu) };
  await shot(emu, ctx, 'after-entry-kill');
  // fight the original on for 600 frames, then kill
  await play(emu, ctx, 600, { rnd, hp: () => [300, null], pauses: false });
  const b = await bodies(emu);
  ctx.result.left = b.bs.map((x) => `${x.uid === 0x3c ? 'C' : 'O'} s${x.state}/${x.sub}`).join(' ');
  for (const x of b.bs.filter((y) => y.state !== 4)) await kill(emu, ctx, x.addr, rnd);
  await followDeaths(emu, ctx, rnd, { label: 'entry-last' });
  ctx.result.end = await finish(emu, ctx);
};

/** Menus at the worst moments: during the entry fades, a phase-2 hand retract next to punching fists, a death fade. */
P.pauseFade = async (emu, ctx, rnd) => {
  const pauseAt = async (tag, frames = 90, key = 'START') => {
    must(await emu.press(key, 3, 3), `open ${key}`);
    ctx.frame += 6;
    const ms = (await emu.status()).aos.menuState;
    await step(emu, ctx, frames);
    await look(emu, ctx, { skipColours: true });
    await shot(emu, ctx, `${tag}-menu`);
    for (let t = 0; t < 12; t++) {
      const s2 = (await emu.status()).aos;
      if (s2.menuState === 1 && s2.gameState === 4) break;
      must(await emu.press(t % 3 === 2 ? key : 'B', 3, 12), 'close');
      ctx.frame += 15;
    }
    for (let k = 0; k < 6; k++) {
      await step(emu, ctx, 2);
      await look(emu, ctx, { label: `${tag} after` });
    }
    await shot(emu, ctx, `${tag}-after`);
    return ms;
  };
  ctx.result = {};
  // 1. during the entry (bodies descending, hands fading in)
  if (fs.existsSync(path.join(OUT, `${NAME}-entry.state`))) {
    await load(emu, ctx, 'entry');
    await step(emu, ctx, 10);
    ctx.result.entryMenu = await pauseAt('entry', 120);
    for (let f = 0; f < 300; f += 2) {
      await step(emu, ctx, 2);
      await look(emu, ctx, { skipColours: true });
      const b = await bodies(emu);
      if (b.bs.length === 2 && b.bs.every((x) => x.state >= 2)) break;
    }
    await step(emu, ctx, 40);
    await look(emu, ctx, { label: 'entry done', keep: true });
    ctx.result.entryMapMenu = await pauseAt('entry-map', 60, 'SELECT');
  }
  // 2. the original's phase-2 retract while the copy punches: menu while his hands are in states 7/8
  await load(emu, ctx, 's0');
  let b = await bodies(emu);
  await play(emu, ctx, 120, { rnd, hp: () => [2100, null], pauses: false });
  b = await bodies(emu);
  await emu.write(b.orig.addr + 0x34, 16, 1900);
  let caught = false;
  for (let f = 0; f < 600 && !caught; f += 1) {
    await step(emu, ctx, 1);
    const es = await roomEntities(emu);
    const hs = es.filter((e) => e.update === HAND && e.state >= 7 && e.state <= 8);
    if (hs.length) {
      caught = true;
      ctx.result.retractMenu = await pauseAt('retract', 90);
    }
  }
  ctx.result.retractCaught = caught;
  await play(emu, ctx, 600, { rnd, hp: (role) => (role === 'orig' ? [300, null] : [2100, null]), pauses: false });
  // 3. a death fade: both phase 2, the original killed, menu mid-fade (substate 4), map at substate 5
  b = await bodies(emu);
  if (b.copy) await emu.write(b.copy.addr + 0x34, 16, 1900);
  await play(emu, ctx, 300, { rnd, hp: () => [300, null], pauses: false });
  b = await bodies(emu);
  await kill(emu, ctx, b.orig.addr, rnd);
  let did4 = false;
  let did5 = false;
  for (let f = 0; f < 600; f += 2) {
    const s = await subOf(emu, b.orig.addr);
    if (!s) break;
    if (s.state === 4 && s.sub === 4 && !did4) {
      await step(emu, ctx, 30);
      did4 = true;
      ctx.result.fadeMenu = await pauseAt('death-fade', 100);
    }
    if (s.state === 4 && s.sub === 5 && !did5) {
      did5 = true;
      ctx.result.hiddenMap = await pauseAt('death-hidden', 60, 'SELECT');
    }
    const bb = await bodies(emu);
    for (const x of bb.bs) if (x.state !== 4 && x.hp < 600) await emu.write(x.addr + 0x34, 16, 900);
    await look(emu, ctx, { skipColours: s.state === 4 && s.sub <= 2 });
    await scanRewards(emu, ctx.rewards);
    await step(emu, ctx, 2);
  }
  ctx.result.ramAfterFirst = await dbtRam(emu);
  await play(emu, ctx, 400, { rnd, hp: () => [300, null], pauses: true });
  b = await bodies(emu);
  for (const x of b.bs) await kill(emu, ctx, x.addr, rnd);
  // menu during the last one's fade too
  const last = b.bs[0];
  for (let f = 0; f < 600 && last; f += 2) {
    const s = await subOf(emu, last.addr);
    if (!s) break;
    if (s.state === 4 && s.sub === 4) {
      ctx.result.lastFadeMenu = await pauseAt('last-fade', 60);
      break;
    }
    await step(emu, ctx, 2);
  }
  await followDeaths(emu, ctx, rnd, { label: 'pf-last' });
  ctx.result.end = await finish(emu, ctx);
};

/** Both in phase 2 for a long time: per-body eye beams, flames per beam, frames at 46/46 (throttle evaluation). */
P.p2long = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  const b = await bodies(emu);
  for (const x of b.bs) await emu.write(x.addr + 0x34, 16, 1900);
  const r0 = await dbtRam(emu);
  await play(emu, ctx, Number(A.p2frames ?? 6000), { rnd, hp: () => [300, null], pauses: false, every: 2, policy: 'bot', shotEvery: 2000 });
  const r1 = await dbtRam(emu);
  ctx.result = { beams: ctx.atk.beams, flares: ctx.atk.flares, flames: ctx.atk.flames, beamsAtOnce: ctx.atk.beamsAtOnce, flamesPerBeam: ctx.atk.flamesPerBeam.map((s) => s.replace(/\.\d+/, '')).join(' '), holds: r1.holds - r0.holds, events: hex(r1.events, 4), peakRam: r1.peak };
};

/** QoL softcore ROM: Soma dies in the fight (god off), game over, continue: the fight again with two, then won. */
P.softcore = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  await play(emu, ctx, 300, { rnd, hp: () => [2100, null], pauses: false });
  await mailbox(emu, 'god', { arg0: 0 });
  await emu.write(GAME.playerHp, 16, 1);
  await emu.write(GAME.playerMaxHp, 16, 320);
  let dead = false;
  for (let n = 0; n < 6000 && !dead; n += 10) {
    const st = (await emu.status()).aos;
    if (st.hp === 0 || st.gameState !== 4) dead = true;
    else {
      if (st.hp > 1) await emu.write(GAME.playerHp, 16, 1);
      await emu.keys(inControl(st) ? randomKeys(rnd, { allowStart: false }).keys : n % 60 < 10 ? 'A' : 'none');
      await step(emu, ctx, 10);
    }
  }
  if (!dead) {
    await emu.write(GAME.playerHp, 16, 0);
    ctx.notes.push('HP forced to 0');
    await step(emu, ctx, 30);
  }
  await shot(emu, ctx, 'dead');
  const pathLog = [];
  let prev = '';
  let back = false;
  for (let n = 0; n < 12000; n += 10) {
    const st = (await emu.status()).aos;
    const key = `${st.gameState}/${st.menuState}`;
    if (key !== prev) {
      pathLog.push(`${n}:${key}:${st.room}`);
      prev = key;
    }
    if (st.gameState === 4 && inControl(st) && st.hp > 0 && n > 300) {
      back = true;
      break;
    }
    let k = n % 60 < 8 ? 'A' : 'none';
    if (st.gameState === 2 && n % 120 >= 60 && n % 120 < 68) k = 'START';
    await emu.keys(k);
    await step(emu, ctx, 10);
  }
  await emu.keys('none');
  ctx.result = { gameOver: pathLog, back, ramAfter: await dbtRam(emu) };
  if (!back) {
    problem(ctx, `never back in game after the death: ${pathLog.join(' ')}`);
    return;
  }
  await shot(emu, ctx, 'continued');
  const st = (await emu.status()).aos;
  ctx.result.room = st.room;
  await mailbox(emu, 'god', { arg0: 1 });
  await toughen(emu);
  ctx.playerUpdate = await emu.read(0x020004e4, 32);
  // back in the boss room (softcore auto-save at the boss entry) or elsewhere: walk / gym to him again
  const bossRoomPtr = st.room;
  const b0 = await bodies(emu);
  ctx.result.bodiesAtContinue = b0.bs.length;
  let seenTwo = false;
  for (let f = 0; f < 4000 && !seenTwo; f += 10) {
    const s2 = (await emu.status()).aos;
    const b = await bodies(emu);
    if (b.orig && b.copy && b.orig.state >= 2 && b.copy.state >= 2) seenTwo = true;
    else {
      const k = !inControl(s2) ? (f % 60 < 8 ? 'A' : 'none') : META.targets.find((t) => t.id === 'balore')?.x < 256 ? 'RIGHT' : 'LEFT';
      await emu.keys(k);
      await step(emu, ctx, 10);
      if (f % 30 === 0) await look(emu, ctx, { skipColours: true });
    }
  }
  await emu.keys('none');
  ctx.result.seenTwoAgain = seenTwo;
  ctx.result.ramRefight = await dbtRam(emu);
  ctx.result.roomRefight = bossRoomPtr;
  if (!seenTwo) {
    problem(ctx, 'after continue: not two Balores in the fight again');
    await shot(emu, ctx, 'refight-missing');
  }
  ctx.rewards = newRewards();
  await play(emu, ctx, 1500, { rnd, hp: () => [300, null] });
  const b = await bodies(emu);
  for (const x of b.bs) await kill(emu, ctx, x.addr, rnd);
  await followDeaths(emu, ctx, rnd, { label: 'soft-deaths' });
  ctx.result.end = await finish(emu, ctx);
};

/** Soft reset in the middle of the fight, then a new game / continue and the gym to Balore again: two again. */
P.reset = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  const b = await bodies(emu);
  await emu.write(b.orig.addr + 0x34, 16, 1900);
  await play(emu, ctx, 900, { rnd, hp: (role) => (role === 'orig' ? [300, null] : [2100, null]), pauses: false });
  const before = await dbtRam(emu);
  await emu.config('allow-reset', 1);
  await emu.keys('SELECT+START');
  await step(emu, ctx, 4);
  await emu.keys('SELECT+START+A+B');
  await step(emu, ctx, 6);
  await emu.keys('none');
  await step(emu, ctx, 60);
  await emu.config('allow-reset', 0);
  const afterReset = await dbtRam(emu);
  await bootToTitle(emu);
  const atTitle = await dbtRam(emu);
  ctx.result = { before: { state: before.state, fights: before.fights }, afterReset: { state: afterReset.state, fights: afterReset.fights, orig: hex(afterReset.orig) }, atTitle: { state: atTitle.state, fights: atTitle.fights } };
  // new game (vanilla save memory is empty unless softcore saved): file select -> new game
  for (let i = 0; i < 40 && (await emu.read(0x02000010, 8)) !== 2; i++) must(await emu.press('A', 4, 30), 'title');
  for (let i = 0; i < 10 && (await emu.read(0x02000010, 8)) !== 4; i++) {
    must(await emu.press(i % 2 ? 'START' : 'A', 4, 60), 'file');
  }
  await waitForControl(emu, { maxFrames: 12000, stableFrames: 60 });
  ctx.playerUpdate = await emu.read(0x020004e4, 32);
  const r = await setup(emu, ctx, { fromNewGame: false });
  ctx.result.refight = r;
  if (r.ram.state !== 1 || !r.copy) problem(ctx, `after the soft reset: module state ${r.ram.state}, copy ${!!r.copy}`);
  await play(emu, ctx, 900, { rnd, hp: () => [300, null] });
  const bb = await bodies(emu);
  for (const x of bb.bs) await kill(emu, ctx, x.addr, rnd);
  await followDeaths(emu, ctx, rnd, { label: 'reset-deaths' });
  ctx.result.end = await finish(emu, ctx);
};

/** Gym B / mailbox toggle: every hook but the gym's off for 400 frames mid-fight, then on again; then won. */
P.hooks = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  await play(emu, ctx, 300, { rnd, hp: () => [2100, null], pauses: false });
  const off = await mailbox(emu, 'toggle', { arg0: 0 });
  ctx.result = { off: { consumed: off.consumed, result: off.resultText }, mask: hex((await dsCore(emu)).hookOff, 4) };
  await play(emu, ctx, 400, { rnd, hp: () => [2100, null], pauses: false });
  const on = await mailbox(emu, 'toggle', { arg0: 0 });
  ctx.result.on = { consumed: on.consumed, result: on.resultText, mask: hex((await dsCore(emu)).hookOff, 4) };
  const b = await bodies(emu);
  for (const x of b.bs) await emu.write(x.addr + 0x34, 16, 1900);
  await play(emu, ctx, 900, { rnd, hp: () => [300, null] });
  const bb = await bodies(emu);
  for (const x of bb.bs) await kill(emu, ctx, x.addr, rnd);
  await followDeaths(emu, ctx, rnd, { label: 'hooks-deaths' });
  ctx.result.end = await finish(emu, ctx);
};

/** Gym B / mailbox toggle (hooks off) while the first Balore dies (both in phase 2), on again later: what happens. */
P.hooksKill = async (emu, ctx, rnd) => {
  await load(emu, ctx, fs.existsSync(path.join(OUT, `${NAME}-s2.state`)) ? 's2' : 's0');
  let b = await bodies(emu);
  for (const x of b.bs) if (x.hp > 1900) await emu.write(x.addr + 0x34, 16, 1900);
  await play(emu, ctx, 200, { rnd, hp: () => [300, null], pauses: false });
  const off = await mailbox(emu, 'toggle', { arg0: 0 });
  ctx.result = { off: off.resultText, maskOff: hex((await dsCore(emu)).hookOff, 4) };
  b = await bodies(emu);
  await kill(emu, ctx, b.orig.addr, rnd);
  const d = [];
  let prev = '';
  for (let f = 0; f < 700; f += 2) {
    const bb = await bodies(emu);
    const es = bb.es.filter((e) => [0x080b4c7d, 0x080b4a29].includes(e.update) && !bb.bs.some((x) => x.addr === e.addr));
    const key = `${bb.bs.map((x) => `${x.uid === 0x3c ? 'C' : 'O'}${x.state}/${x.sub}`).join(',')} handsArms ${es.length} fight ${await fightOn(emu)} flag ${await flagSet(emu)}`;
    if (key !== prev) d.push(`${ctx.frame}: ${key}`);
    prev = key;
    for (const x of bb.bs) if (x.state !== 4 && x.hp < 600) await emu.write(x.addr + 0x34, 16, 900);
    await look(emu, ctx);
    await scanRewards(emu, ctx.rewards);
    const st = emu.lastStatus.aos;
    await emu.keys(!inControl(st) && f % 12 < 2 ? 'A' : 'none');
    await step(emu, ctx, 2);
  }
  ctx.result.whileOff = d.slice(0, 40);
  ctx.result.rewardsWhileOff = { orb: ctx.rewards.orb, soul: ctx.rewards.soul };
  await shot(emu, ctx, 'first-dead-hooks-off');
  const on = await mailbox(emu, 'toggle', { arg0: 0 });
  ctx.result.on = on.resultText;
  await play(emu, ctx, 600, { rnd, hp: () => [300, null], pauses: false });
  ctx.result.ramAfterOn = await dbtRam(emu);
  b = await bodies(emu);
  for (const x of b.bs.filter((y) => y.state !== 4)) await kill(emu, ctx, x.addr, rnd);
  await followDeaths(emu, ctx, rnd, { label: 'hk-last' });
  ctx.result.end = await finish(emu, ctx);
};

/**
 * The user guide's step 3/4 with the gym's Up key: both in phase 1, Up (every Balore to the test HP 50), the bot kills
 * the nearer one at once (he stays in phase 1 for 3-6 s after his HP drops): a phase-1 death with the other's fists
 * out. Then the survivor in phase 2: his attacks' palette entry / row (lib: "draws with entry .. at row ..").
 */
P.gymUpKill = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  await play(emu, ctx, Number(A.upLead ?? 60), { rnd, hp: () => [2100, null], pauses: false });
  const up = await mailbox(emu, 'bossHp', { arg1: 0 });
  let b = await bodies(emu);
  ctx.result = { up: up.resultText, afterUp: b.bs.map((x) => `${x.uid === 0x3c ? 'C' : 'O'} s${x.state} hp${x.hp}`) };
  const near = b.bs.slice().sort((p, q) => Math.abs(p.x - emu.lastStatus.aos.player.x) - Math.abs(q.x - emu.lastStatus.aos.player.x))[0];
  let stateAtDeath = null;
  let lastState = null;
  await play(emu, ctx, 600, {
    rnd,
    policy: 'bot',
    pauses: false,
    every: 2,
    target: near.addr,
    shotEvery: 0,
    hp: (role, x) => (x.addr === near.addr ? [0, null] : [300, 1999]),
    until: async (bb) => {
      const x = bb.bs.find((y) => y.addr === near.addr);
      if (!x) return true;
      if (x.state === 4) {
        stateAtDeath = lastState;
        return true;
      }
      lastState = x.state;
      return false;
    },
  });
  ctx.result.first = near.uid === 0x3c ? 'copy' : 'orig';
  ctx.result.firstStateBeforeDeath = stateAtDeath;
  await shot(emu, ctx, 'first-hit');
  for (let f = 0; f < 500; f += 2) {
    const bb = await bodies(emu);
    for (const x of bb.bs) if (x.state !== 4 && x.hp < 300) await emu.write(x.addr + 0x34, 16, 600);
    await look(emu, ctx);
    await scanRewards(emu, ctx.rewards);
    if (!bb.bs.some((x) => x.addr === near.addr)) break;
    const st = emu.lastStatus.aos;
    await emu.keys(!inControl(st) && f % 12 < 2 ? 'A' : 'none');
    await step(emu, ctx, 2);
  }
  ctx.result.ramAfterFirst = await dbtRam(emu);
  ctx.result.rowsAfterFirst = [...(await emu.readBytes(0x020003f0, 4))];
  await play(emu, ctx, 1200, { rnd, hp: () => [300, 1999], pauses: false, every: 2 });
  ctx.result.rowsInPhase2 = [...(await emu.readBytes(0x020003f0, 4))];
  ctx.result.atkRowSeen = ctx.atkRowSeen ?? null;
  ctx.result.fallbacks = (await dbtRam(emu)).fallbacks;
  await shot(emu, ctx, 'survivor-p2');
  b = await bodies(emu);
  for (const x of b.bs.filter((y) => y.state !== 4)) await kill(emu, ctx, x.addr, rnd);
  await followDeaths(emu, ctx, rnd, { label: 'up-last' });
  ctx.result.end = await finish(emu, ctx);
};

/**
 * Gym Up (both to 50 HP, both still in phase 1); the first one to turn to phase 2 is killed right after his turn (his
 * phase-2 flares just made) while the other still punches; trace of entry 0x0D's users and the row bytes through his
 * death; then the survivor turns and fights 1200 frames in phase 2: his attacks' entry / row (lib check), fallbacks.
 */
P.upTurnKill = async (emu, ctx, rnd) => turnKill(emu, ctx, rnd, 'up');
/** As upTurnKill, but only the original drops to 50 HP (the copy stays in phase 1) and Soma waits under him swinging. */
P.turnKill = async (emu, ctx, rnd) => turnKill(emu, ctx, rnd, 'orig');
async function turnKill(emu, ctx, rnd, how) {
  await load(emu, ctx, 's0');
  await play(emu, ctx, Number(A.upLead ?? 60), { rnd, hp: () => [2100, null], pauses: false });
  if (how === 'up') await mailbox(emu, 'bossHp', { arg1: 0 });
  else {
    const b0 = await bodies(emu);
    await emu.write(b0.orig.addr + 0x34, 16, 50);
  }
  let first = null;
  for (let f = 0; f < 800 && !first; f += 1) {
    const bb = await bodies(emu);
    first = bb.bs.find((x) => x.state === 3) ?? null;
    const other = bb.bs.find((x) => x !== first);
    if (first && other?.state !== 2) {
      ctx.notes.push(`both turned in the same frame (${ctx.frame})`);
    }
    if (!first) {
      for (const x of bb.bs) if (x.hp < 50) await emu.write(x.addr + 0x34, 16, 50);
      if (how === 'orig') {
        // wait under the original (jumping swings that do not kill him: HP kept >= 50 above)
        const st = emu.lastStatus.aos;
        const dx = bb.orig.x - st.player.x;
        const k = [];
        if (Math.abs(dx) > 16) k.push(dx > 0 ? 'RIGHT' : 'LEFT');
        if (ctx.frame % 24 < 3) k.push('B');
        await emu.keys(k.join('+') || 'none');
        if (bb.orig.hp < 300 && bb.orig.state === 2) await emu.write(bb.orig.addr + 0x34, 16, 300);
        if (bb.copy && bb.copy.hp < 2100) await emu.write(bb.copy.addr + 0x34, 16, 2300);
      }
      await step(emu, ctx, 1);
    }
  }
  await emu.keys('none');
  if (!first) {
    problem(ctx, 'no Balore turned to phase 2 after Up');
    return;
  }
  ctx.result = { first: first.uid === 0x3c ? 'copy' : 'orig', turnedAt: ctx.frame, afterTurn: Number(A.afterTurn ?? 4) };
  await step(emu, ctx, Number(A.afterTurn ?? 4));
  const k = await kill(emu, ctx, first.addr, rnd, { holdOthers: 40 });
  ctx.result.killedAfterTurn = ctx.frame - ctx.result.turnedAt;
  const { baloreCensus } = await import('../../emu/scripts/doubleBalore-spike-lib.mjs');
  const trace = [];
  let prevKey = '';
  for (let f = 0; f < 500; f += 2) {
    const c = await baloreCensus(emu);
    const o = c.bodies.find((x) => x.addr === first.addr);
    const counts = {};
    for (const e of c.entities.filter((y) => y.pal2c === 0x0d || ((y.f5a >> 3) & 15) === 13)) counts[`${e.role}${e.w18 === first.addr ? '1' : '2'}`] = (counts[`${e.role}${e.w18 === first.addr ? '1' : '2'}`] ?? 0) + 1;
    const ram = await dbtRam(emu);
    const rws = [...(await emu.readBytes(0x020003f0, 4))].join(',');
    const other = c.bodies.find((x) => x.addr !== first.addr);
    const key = `${o ? `${o.state}/${o.sub} e${o.pal2c.toString(16)}` : 'gone'} other ${other ? `${other.state}/${other.sub}` : '-'} ${JSON.stringify(counts)} rows ${rws} rep${ram.repEntry}`;
    if (key !== prevKey) trace.push(`${ctx.frame}: ${key}`);
    prevKey = key;
    for (const x of c.bodies) if (x.state !== 4 && x.hp < 40) await emu.write(x.addr + 0x34, 16, 50);
    await look(emu, ctx);
    await scanRewards(emu, ctx.rewards);
    if (!o) break;
    const st = emu.lastStatus.aos;
    await emu.keys(!inControl(st) && f % 12 < 2 ? 'A' : 'none');
    await step(emu, ctx, 2);
  }
  ctx.result.k = k;
  ctx.result.trace = trace.slice(0, 50);
  ctx.result.ramAfterFirst = await dbtRam(emu);
  await play(emu, ctx, 1200, { rnd, hp: () => [300, 1999], pauses: false, every: 2 });
  ctx.result.rowsInPhase2 = [...(await emu.readBytes(0x020003f0, 4))];
  ctx.result.atkRowSeen = ctx.atkRowSeen ?? null;
  ctx.result.fallbacks = (await dbtRam(emu)).fallbacks;
  await shot(emu, ctx, 'survivor-p2');
  const b = await bodies(emu);
  for (const x of b.bs.filter((y) => y.state !== 4)) await kill(emu, ctx, x.addr, rnd);
  await followDeaths(emu, ctx, rnd, { label: 'ut-last' });
  ctx.result.end = await finish(emu, ctx);
}

/**
 * The first one dies in phase 2 while the other punches (phase 1): he stays lit and is hidden from substate 5. God mode
 * off, Soma stands inside the hidden body: his collision bytes per substate and any HP loss while he is hidden.
 */
P.hitbox = async (emu, ctx, rnd) => {
  await load(emu, ctx, 's0');
  let b = await bodies(emu);
  await emu.write(b.orig.addr + 0x34, 16, 1900);
  await play(emu, ctx, 500, { rnd, hp: (role) => (role === 'orig' ? [300, null] : [2100, null]), pauses: false });
  b = await bodies(emu);
  const addr = b.orig.addr;
  await kill(emu, ctx, addr, rnd, { holdOthers: 2100 });
  await mailbox(emu, 'god', { arg0: 0 });
  const rows = [];
  let prev = '';
  let hidHpLoss = 0;
  let hidFrames = 0;
  for (let f = 0; f < 500; f++) {
    const buf = await emu.readBytes(addr, 0x84);
    if (buf.readUInt32LE(0) !== BODY) {
      rows.push(`${ctx.frame}: gone`);
      break;
    }
    const st = buf[0x0a];
    const sub = buf[0x0b];
    const key = `s${st}/${sub} f58=${buf[0x58].toString(16)} b72=${buf[0x72].toString(16)} b10=${buf[0x10].toString(16)} b13=${buf[0x13].toString(16)}`;
    if (key !== prev) rows.push(`${ctx.frame}: ${key}`);
    prev = key;
    const hp0 = await emu.read(GAME.playerHp, 16);
    const stt = emu.lastStatus.aos;
    const dx = buf.readInt16LE(0x42) - stt.player.x;
    await emu.keys([Math.abs(dx) > 6 ? (dx > 0 ? 'RIGHT' : 'LEFT') : null, f % 40 < 14 ? 'A' : null, !inControl(stt) && f % 12 < 2 ? 'A' : null].filter(Boolean).join('+') || 'none');
    const bb = await bodies(emu);
    for (const x of bb.bs) if (x.state !== 4 && x.hp < 2100) await emu.write(x.addr + 0x34, 16, 2300);
    await step(emu, ctx, 1);
    const hp1 = await emu.read(GAME.playerHp, 16);
    if (st === 4 && sub >= 5) {
      hidFrames++;
      if (hp1 < hp0) hidHpLoss += hp0 - hp1;
    }
    if (hp1 < 500) await emu.write(GAME.playerHp, 16, 9999);
    if (f === 260) await shot(emu, ctx, 'inside-hidden');
  }
  await mailbox(emu, 'god', { arg0: 1 });
  ctx.result = { rows, hidFrames, hidHpLoss, ram: await dbtRam(emu) };
};

// ------------------------------------------------------------------------------------------------ main
async function main() {
  const summary = { rom: NAME, plans: {}, started: new Date().toISOString() };
  const emu = await AosEmu.start({ rom: ROM, outDir: OUT });
  const rnd0 = mulberry32(SEED);
  try {
    const ctx = newCtx('setup');
    if (!fs.existsSync(path.join(OUT, `${NAME}-s0.state`)) || A.fresh) {
      try {
        ctx.result = await setup(emu, ctx);
      } catch (e) {
        problem(ctx, `setup error: ${e.message}`);
      }
    } else ctx.notes.push('s0 reused');
    summary.plans.setup = report(ctx);
    log(summary.plans.setup);
    for (const plan of PLANS) {
      const c = newCtx(plan);
      const t0 = Date.now();
      try {
        if (!P[plan]) throw new Error(`unknown plan ${plan}`);
        await P[plan](emu, c, mulberry32(SEED * 1000 + PLANS.indexOf(plan) + Math.floor(rnd0() * 100)));
      } catch (e) {
        problem(c, `error: ${e.message}`);
        try {
          await shot(emu, c, 'error');
        } catch {
          /* */
        }
      }
      const st = await emu.report().catch(() => null);
      if (st?.fail) problem(c, `watchdog in report: ${JSON.stringify(st.fail)}`);
      c.seconds = Math.round((Date.now() - t0) / 1000);
      summary.plans[plan] = report(c);
      log(summary.plans[plan]);
      console.log(`${NAME} ${plan}: ${c.problems.length ? 'PROBLEMS ' + c.problems.slice(0, 5).join(' | ') : 'ok'} (${c.frame} frames, ${c.seconds}s) peaks ${JSON.stringify(c.peaks)}`);
      await emu.clearFail().catch(() => null);
    }
  } finally {
    summary.emulator = await emu.close();
    const shots = Object.values(summary.plans).flatMap((p) => p.shots ?? []);
    try {
      summary.montage = montage(path.join(OUT, `${NAME}-stress-montage.png`), shots.slice(0, 48), 6);
    } catch (e) {
      summary.montageError = e.message;
    }
    fs.writeFileSync(path.join(OUT, `${NAME}-stress.json`), JSON.stringify(summary, null, 1));
    console.log(JSON.stringify({ rom: NAME, emulator: summary.emulator && { result: summary.emulator.result, frames: summary.emulator.frames, slots: summary.emulator.slots, fail: summary.emulator.fail } }));
  }
}

function report(c) {
  return { plan: c.plan, frames: c.frame, seconds: c.seconds, problems: c.problems, notes: c.notes, counts: c.counts, peaks: c.peaks, attacks: { beams: c.atk.beams, flares: c.atk.flares, flames: c.atk.flames, beamsAtOnce: c.atk.beamsAtOnce }, rewards: { orb: c.rewards.orb, soul: c.rewards.soul }, result: c.result, samples: c.samples.slice(0, 60), shots: c.shots };
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
