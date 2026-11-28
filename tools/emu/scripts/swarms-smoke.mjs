#!/usr/bin/env node
// tools/emu/scripts/swarms-smoke.mjs - DiamondSoul boss swarms (Boss swarms + the Great Armor / Big Golem / Legion
// challenges) in the window-free emulator.
//
// For each swarm boss of a swarm test ROM (swarms-roms.mjs): from a new-game savestate, god mode, mailbox gym to the
// boss's antechamber, walk through the boss door into the fight, then
//   fight   `--fight-frames` (default 1800) frames of the fight with Soma walking and jumping (no attacks), every
//           frame sampled: the module's RAM, an independent census of the room slots (spawner = the kind's enemy id
//           with uid 0x3F, children = the same id otherwise), the boss entities; every 60 frames the room palettes.
//   kill    mailbox bossHp 1 and a simple attack bot until BossFlags has the boss's bit, sampled the same way.
// Harness aids (not the module's doing): Soma's max HP and HP are held at 9999 (a single hit above the loadout's max HP
// gets past the gym's god mode, e.g. with Fuse's random enemy stats at level 1), and a frame in which the core's tick
// counter does not advance (a soul-get or level-up message box freezes the entities) gets an A press.
// Checks (each one named in the report):
//   spawned         the spawner appeared, after the fight started and the warm-up (READY > warm-up), with the kind of
//                   the option block (or of the row's mask, test switch perEntry)
//   childrenSeen    children appeared
//   underCap        never more children than the row's max alive (census, every frame)
//   reserveKept     no child appeared in a frame after one with free room slots <= the reserve
//   palette         every child's palette index (+0x2C) is a room palette entry holding the kind's (palette, sub)
//   vram            the kind's graphics sit in a slot >= 12, or a free aligned 4-slot run remains
//   bossUp          a live boss entity during the whole fight phase (the swarm did not stop the fight)
//   oneSpawner      never more than one spawner of ours (uid 0x3F) in the room
//   pauseKept       the pause menu held open for 200 frames during the swarm (at --pause-at, at least 300 frames after
//                   the spawn; the core's epoch bumps
//                   after 120) keeps the same spawner: same slot, no new spawn, the swarm goes on
//   stopAtKill      the module stopped (status "stopped at the kill" or "boss defeated") at most downFrames + 4 frames
//                   after the last live boss entity was gone
//   cleared         (clearOnDefeat) no spawner and no child from the stop to the end; (off) no new child
//   noneAfter       no child appeared after the stop
//   paletteFreed    (clearOnDefeat, palette not loaded before the swarm) the room palette entry was freed
//   defeated        BossFlags got the boss's bit (orb / soul path ran) and the fight bit dropped
//   watchdog        no crash, hang or reset (any watchdog failure aborts the target with an error)
// Screenshots (to --shots, default <scratchpad>/ds-shots/swarms/<rom>/): arrival, the first children, mid fight, end
// of the fight phase, after the stop, after the defeat; plus one montage per ROM.
//
//   node tools/emu/scripts/swarms-smoke.mjs --rom <sw-*.gba> [--rom ...] [--targets greatArmor,legion]
//        [--fight-frames 1800] [--pause-at 900 | --no-pause] [--shots <dir>] [--json <file>] [--no-kill]
//   node tools/emu/scripts/swarms-smoke.mjs --rom <sw-*-perEntry.gba> --per-entry 8 [--targets greatArmor]
//        test switch rollPerEntry: before each of N visits the core's private PRNG (0x0203F018) is set to a known
//        value; the kind the ROM picks must be the one a model of ds_prng + sw_pick predicts, the spawner and its
//        children must be of that kind, and the N visits must show at least three different kinds.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { enterFight, gymTo } from './roomEffects-lib.mjs';
import { montage } from './chaosDvd-lib.mjs';
import { ENEMY_IDS, FLAG_BITS, KIND_INFO, SWARM_BOSSES, SW_STATUS, freeRuns, freezeTracker, gfxSlots, hex, killBossSampled, pauseFor, roomPalettes, swarmStep, toughen } from './swarms-lib.mjs';

function parseArgs(argv) {
  const a = { rom: [], fightFrames: 1800, kill: true, pauseAt: 900 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--rom') a.rom.push(argv[++i]);
    else if (k === '--targets') a.targets = argv[++i].split(',');
    else if (k === '--fight-frames') a.fightFrames = Number(argv[++i]);
    else if (k === '--shots') a.shots = argv[++i];
    else if (k === '--json') a.json = argv[++i];
    else if (k === '--no-kill') a.kill = false;
    else if (k === '--no-pause') a.pauseAt = null;
    else if (k === '--pause-at') a.pauseAt = Number(argv[++i]);
    else if (k === '--per-entry') a.perEntry = Number(argv[++i]);
  }
  return a;
}

/** Walk / jump pattern for the fight phase (no attacks): left 50, idle 20, right 50, idle 20, jump now and then. */
function fightKeys(n) {
  const m = n % 140;
  const k = [];
  if (m < 50) k.push('LEFT');
  else if (m >= 70 && m < 120) k.push('RIGHT');
  if (n % 210 < 8) k.push('A');
  return k.length ? k.join('+') : 'none';
}

async function runTarget(emu, meta, target, opts) {
  const bit = FLAG_BITS[target];
  const bossId = ENEMY_IDS[target];
  const row = meta.swOpts.rows[bit];
  const o = meta.swOpts;
  const shot = (name) => path.join(opts.shotDir, `${target}-${name}.png`);
  const shots = [];
  const rec = { target, row, checks: {}, events: {}, shots };
  const g = await gymTo(emu, opts.state, target, meta);
  rec.arrived = { room: g.target.room, method: g.target.method, tier: g.tier };
  await emu.screenshot(shot('0-arrival'));
  shots.push(shot('0-arrival'));
  const f = await enterFight(emu, g, target, {});
  rec.enter = { fight: f.fight, frames: f.frames };
  if (!f.fight) throw new Error(`${target}: the fight did not start`);

  // ---------------------------------------------------------------- fight phase
  const ev = { spawnFrame: null, readyAtSpawn: null, kind: null, firstChild: null, maxChildren: 0, overCap: 0, births: 0, reserveViolations: [], minFree: 99, bossDownFrames: 0, palChecks: 0, palBad: [], gfx: null, freeRunsAfterSpawn: null, statusSeen: {}, maxSpawners: 0, pause: null };
  let prev = null;
  let midShot = false;
  let frozen = false;
  const isFrozen = freezeTracker();
  ev.messageFrames = 0;
  for (let n = 0; n < opts.fightFrames; n++) {
    if (n % 60 === 0) await toughen(emu);
    if (frozen) ev.messageFrames++;
    const s = await swarmStep(emu, frozen ? (n % 12 < 2 ? 'A' : 'none') : fightKeys(n), 0, bossId);
    frozen = isFrozen(s);
    ev.statusSeen[SW_STATUS[s.sw.status] ?? s.sw.status] = (ev.statusSeen[SW_STATUS[s.sw.status] ?? s.sw.status] ?? 0) + 1;
    const kids = s.c.children.length;
    if (s.c.spawners > ev.maxSpawners) ev.maxSpawners = s.c.spawners;
    if (opts.pauseAt !== null && !ev.pause && ev.spawnFrame !== null && n >= Math.max(opts.pauseAt, ev.spawnFrame + 300)) {
      // the pause menu for 200 frames: the core's epoch bumps; the director must keep its spawner
      const before = { spawner: s.sw.spawner, spawns: s.sw.spawns, state: s.sw.state, epoch: s.epoch };
      const spent = await pauseFor(emu, 200);
      const a = await swarmStep(emu, 'none', 0, bossId);
      ev.pause = { at: n, spent, before: { ...before, spawner: hex(before.spawner) }, after: { spawner: hex(a.sw.spawner), spawns: a.sw.spawns, state: a.sw.state, epoch: a.epoch, spawners: a.c.spawners } };
      ev.pause.ok = before.state === 2 && a.epoch !== before.epoch && a.sw.state === 2 && a.sw.spawner === before.spawner && a.sw.spawns === before.spawns && a.c.spawners === 1;
      prev = a;
      continue;
    }
    if (ev.spawnFrame === null && s.sw.state === 2) {
      ev.spawnFrame = n;
      ev.readyAtSpawn = s.sw.ready;
      ev.kind = s.sw.kind;
      ev.gfx = s.sw.gfx;
      ev.spawner = s.c.spawner ? { slot: s.c.spawner.slot, varB: s.c.spawner.varB, update: hex(s.c.spawner.update) } : null;
    }
    if (ev.spawnFrame !== null && n === ev.spawnFrame + 60) ev.freeRunsAfterSpawn = freeRuns(await gfxSlots(emu));
    if (kids > 0 && ev.firstChild === null) ev.firstChild = n;
    if (kids > ev.maxChildren) ev.maxChildren = kids;
    if (row && kids > row.maxAlive) ev.overCap++;
    if (prev && kids > prev.c.children.length) {
      ev.births += kids - prev.c.children.length;
      if (row && prev.c.free <= row.reserve) ev.reserveViolations.push({ n, freeBefore: prev.c.free });
    }
    if (s.c.free < ev.minFree) ev.minFree = s.c.free;
    if (s.c.bossLive === 0) ev.bossDownFrames++;
    if (kids && (n % 60 === 0 || (ev.firstChild === n))) {
      const pals = await roomPalettes(emu);
      const want = o.kinds[s.sw.kind];
      ev.palChecks++;
      for (const c of s.c.children) {
        const e = pals[c.pal - 10];
        if (!want || !e || e.ptr !== want.pal || e.sub !== want.palSub) ev.palBad.push({ n, slot: c.slot, pal: c.pal, entry: e ?? null });
      }
    }
    if (ev.firstChild !== null && n === ev.firstChild + 20) {
      await emu.screenshot(shot('1-first'));
      shots.push(shot('1-first'));
    }
    if (!midShot && n >= opts.fightFrames / 2 && kids >= Math.min(2, row?.maxAlive ?? 1)) {
      midShot = true;
      await emu.screenshot(shot('2-mid'));
      shots.push(shot('2-mid'));
    }
    prev = s;
  }
  if (!midShot) {
    await emu.screenshot(shot('2-mid'));
    shots.push(shot('2-mid'));
  }
  await emu.screenshot(shot('3-end'));
  shots.push(shot('3-end'));
  ev.endState = { state: prev.sw.state, status: SW_STATUS[prev.sw.status], alive: prev.sw.alive, peak: prev.sw.peak, born: prev.sw.born, spawns: prev.sw.spawns, active: prev.sw.active, pal: prev.sw.pal, gfx: prev.sw.gfx, preres: prev.sw.preres };
  rec.fight = ev;

  // ---------------------------------------------------------------- kill
  if (opts.kill) {
    const k = { childrenAfterStop: 0, spawnerAfterStop: 0, birthsAfterStop: 0, statusAtStop: null, clearedAtStop: null, palAtStop: null };
    let pk = null;
    let stopN = null;
    let flagN = null;
    const kev = await killBossSampled(emu, target, 0, {
      onSample: async (s) => {
        if (s.sw.state === 3 && stopN === null) {
          stopN = s.n;
          k.statusAtStop = SW_STATUS[s.sw.status] ?? s.sw.status;
          k.clearedAtStop = s.sw.cleared;
          k.palAtStop = s.sw.pal;
        }
        if (stopN !== null && s.n > stopN) {
          if (s.c.children.length) k.childrenAfterStop++;
          if (s.c.spawner) k.spawnerAfterStop++;
          if (pk && s.c.children.length > pk.c.children.length) k.birthsAfterStop += s.c.children.length - pk.c.children.length;
        }
        if (flagN === null && (s.bossFlags >> bit) & 1) flagN = s.n;
        if (stopN !== null && s.n === stopN + 20) {
          await emu.screenshot(shot('4-stopped'));
          shots.push(shot('4-stopped'));
        }
        if (flagN !== null && s.n === flagN + 60) {
          await emu.screenshot(shot('5-defeated'));
          shots.push(shot('5-defeated'));
        }
        pk = s;
      },
    });
    k.events = kev;
    rec.kill = k;
  }

  // ---------------------------------------------------------------- checks
  const c = rec.checks;
  const kindOk = row && (row.mask ? (row.mask >> (ev.kind - 1)) & 1 : ev.kind === row.kind);
  c.spawned = ev.spawnFrame !== null && ev.readyAtSpawn > o.warmup && !!kindOk;
  c.childrenSeen = ev.maxChildren > 0;
  c.underCap = ev.overCap === 0;
  c.reserveKept = ev.reserveViolations.length === 0;
  c.palette = ev.palChecks > 0 && ev.palBad.length === 0;
  c.vram = ev.gfx !== null && (ev.gfx >= o.minHigh || (ev.freeRunsAfterSpawn ?? 0) >= o.keepRuns);
  c.bossUp = ev.bossDownFrames === 0;
  c.oneSpawner = ev.maxSpawners <= 1;
  if (opts.pauseAt !== null) c.pauseKept = !!ev.pause?.ok;
  if (rec.kill) {
    const k = rec.kill;
    const e = k.events;
    const clear = (o.flags & 0x02) !== 0;
    c.stopAtKill = e.killFrame !== null && e.stopFrame !== null && e.stopFrame - e.killFrame <= o.downFrames + 4 && ['stopped at the kill', 'stopped: boss defeated'].includes(k.statusAtStop);
    c.cleared = clear ? k.childrenAfterStop === 0 && k.spawnerAfterStop === 0 : k.spawnerAfterStop === 0;
    c.noneAfter = k.birthsAfterStop === 0;
    if (clear && ev.endState.preres === 0) c.paletteFreed = (k.palAtStop & 0x80) !== 0;
    c.defeated = e.flagFrame !== null && e.fightOffFrame !== null;
  }
  rec.pass = Object.values(c).every(Boolean);
  return rec;
}

// ------------------------------------------------------------------------------------------------ per entry
const CORE_PRNG = 0x0203f018;
/** The core's ds_prng (xorshift32: << 13, >> 17, << 5). */
export function xorshift32(x) {
  x = (x ^ (x << 13)) >>> 0;
  x = (x ^ (x >>> 17)) >>> 0;
  return (x ^ (x << 5)) >>> 0;
}
/** sw_pick: the (prng >> 8) % n-th set bit of the mask (kinds 1-5). */
export function predictPick(mask, prngState) {
  const kinds = [1, 2, 3, 4, 5].filter((k) => (mask >> (k - 1)) & 1);
  return kinds[(xorshift32(prngState) >>> 8) % kinds.length];
}

async function perEntry(emu, meta, target, visits, opts) {
  const bossId = ENEMY_IDS[target];
  const row = meta.swOpts.rows[FLAG_BITS[target]];
  if (!row?.mask) throw new Error(`${target}: this ROM has no per-entry row (build it with +perEntry)`);
  const rec = { target, mode: 'perEntry', visits: [], checks: {}, shots: [] };
  for (let i = 0; i < visits; i++) {
    const seed = Math.imul(0x9e3779b9, i + 1) >>> 0 || 1;
    const g = await gymTo(emu, opts.state, target, meta);
    await emu.write(CORE_PRNG, 32, seed);
    const f = await enterFight(emu, g, target, {});
    const v = { seed: hex(seed), expected: predictPick(row.mask, seed), kind: null, spawnerId: null, childId: null, fight: f.fight };
    for (let n = 0; n < 1500 && (v.spawnerId === null || v.childId === null); n++) {
      if (n % 60 === 0) await toughen(emu);
      const s = await swarmStep(emu, fightKeys(n), 0, bossId);
      if (v.kind === null && s.sw.kind) v.kind = s.sw.kind;
      if (s.c.spawner) v.spawnerId = s.slotsBuf[s.c.spawner.addr - 0x020012d0 + 0x36];
      if (s.c.children.length) v.childId = s.slotsBuf[s.c.children[0].addr - 0x020012d0 + 0x36];
    }
    const shot = path.join(opts.shotDir, `${target}-perEntry-${i}.png`);
    await emu.screenshot(shot);
    rec.shots.push(shot);
    await emu.keys('none');
    v.ok = v.kind === v.expected && v.spawnerId === KIND_INFO[v.expected].id && v.childId === KIND_INFO[v.expected].id;
    rec.visits.push(v);
  }
  rec.checks.matchesModel = rec.visits.every((v) => v.ok);
  rec.checks.variety = new Set(rec.visits.map((v) => v.kind)).size >= Math.min(3, rec.visits.length);
  rec.pass = Object.values(rec.checks).every(Boolean);
  return rec;
}

export async function runSwarmSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runSwarmSmoke', args: opts }, () => runSwarmSmokeLive(opts));
}

async function runSwarmSmokeLive(args) {
  const results = [];
  for (const rom of args.rom) {
    const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/i, '.json'), 'utf8'));
    const shotDir = path.resolve(args.shots || path.join(path.dirname(rom), '..', 'ds-shots', 'swarms'), meta.name);
    fs.mkdirSync(shotDir, { recursive: true });
    const outDir = path.join(path.dirname(rom), `${meta.name}-run`);
    const emu = await AosEmu.start({ rom, outDir });
    const run = { rom: meta.name, crc32: meta.crc32, base: meta.base, seed: meta.seed, spoiler: meta.spoiler.filter((l) => /Swarms|Room effects/.test(l)), targets: [] };
    try {
      await newGameToControl(emu, { reuse: true });
      await emu.saveState('newgame.state');
      const targets = (args.targets ?? (args.perEntry ? ['greatArmor'] : SWARM_BOSSES)).filter((t) => meta.swOpts.rows[FLAG_BITS[t]]);
      for (const t of targets) {
        const t0 = Date.now();
        let rec;
        try {
          await emu.clearFail();
          rec = args.perEntry
            ? await perEntry(emu, meta, t, args.perEntry, { state: 'newgame.state', shotDir })
            : await runTarget(emu, meta, t, { state: 'newgame.state', fightFrames: args.fightFrames, kill: args.kill, pauseAt: args.pauseAt, shotDir });
        } catch (e) {
          rec = { target: t, pass: false, error: e.message };
        }
        rec.seconds = Math.round((Date.now() - t0) / 100) / 10;
        run.targets.push(rec);
        const k = rec.kill?.events;
        console.log(
          `${meta.name} ${t}: ${rec.pass ? 'PASS' : 'FAIL'}${rec.error ? ` (${rec.error})` : ''}` +
            (rec.fight ? ` kind=${KIND_INFO[rec.fight.kind]?.name} spawn@${rec.fight.spawnFrame} max=${rec.fight.maxChildren}/${rec.row?.maxAlive} births=${rec.fight.births} minFree=${rec.fight.minFree} gfx=${rec.fight.gfx}` : '') +
            (k ? ` kill@${k.killFrame} stop@${k.stopFrame} (${rec.kill.statusAtStop}, cleared ${rec.kill.clearedAtStop}) flag@${k.flagFrame}` : '') +
            (rec.visits ? ` kinds ${rec.visits.map((v) => `${KIND_INFO[v.kind]?.name ?? v.kind}${v.ok ? '' : `(expected ${KIND_INFO[v.expected]?.name})`}`).join(',')}` : '') +
            (rec.checks ? ` ${Object.entries(rec.checks).filter(([, v]) => !v).map(([n]) => `!${n}`).join(' ')}` : ''),
        );
      }
    } finally {
      const rep = await emu.close();
      run.emulator = rep && { result: rep.result, fail: rep.fail ?? null, frames: rep.frames, slots: rep.slots };
    }
    const files = run.targets.flatMap((r) => r.shots ?? []).filter((f) => fs.existsSync(f));
    if (files.length) run.montage = montage(path.join(shotDir, `${meta.name}-montage.png`), files, 6);
    run.pass = run.targets.length > 0 && run.targets.every((r) => r.pass) && run.emulator?.result === 'ok';
    results.push(run);
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.rom.length) {
    console.error('usage: swarms-smoke.mjs --rom <sw-*.gba> [--rom ...] [--targets a,b] [--fight-frames N] [--shots dir] [--json file] [--no-kill]');
    process.exitCode = 1;
  } else {
    runSwarmSmoke(args).then(
      (r) => {
        if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
        const all = r.flatMap((x) => x.targets);
        console.log(`swarms smoke: ${all.filter((t) => t.pass).length}/${all.length} targets passed on ${r.length} ROM(s)`);
        if (!r.every((x) => x.pass)) process.exitCode = 1;
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
