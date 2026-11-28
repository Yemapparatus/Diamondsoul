#!/usr/bin/env node
// tools/emu/scripts/chaosDesperation-smoke.mjs - emulator smoke test of the "Desperation snake" (DiamondSoul mod
// chaosDesperation) in the window-free emulator (tools/emu). For a test-build ROM made by chaosDvd-roms.mjs
// (gym + chaosDesperation, usually with chaosDvd too):
//   1. new game, god mode, gym route to the Chaos core (11:22, late loadout); every core has its one vanilla snake;
//   2. mailbox bossHp 0 = the gym's test HP (threshold + 50): above the threshold nothing spawns for 120 frames;
//   3. RAM write: every core's HP to threshold - 50. Within 60 frames (+ the spawn gap per further snake) each core
//      has 1 + the expected extra snakes (single Chaos: 1 extra; Double Chaos: none, or one from the reserved block
//      with the staticBuffer test option), exactly once: for 600 more frames the count never grows and the module's
//      spawn counter stays put. Screenshots when the new snake is on screen;
//   4. the core is set to 1 HP and Soma hits it: the core dies, every snake head (the new one too) enters its dying
//      state within 120 game frames (watched frame by frame: a head in its attack finishes it first, as the game's
//      own snake does) and disappears before the ending, the reserved block (if used) is handed back, and the ending
//      (room 0x0852362C) starts;
//   5. no watchdog event (crash, hang, reset), slot high-water marks under the limits.
//
//   node tools/emu/scripts/chaosDesperation-smoke.mjs --rom <chaos-*.gba> [--out <dir>] [--json <file>]
//   node tools/emu/scripts/chaosDesperation-smoke.mjs --dir <dir of chaos-*.gba> [--out <dir>]
// Expectations come from the ROM: the option block (src/engines/diamond/mods/chaosDesperation.ts) and the number of
// cores in 11:22.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { CHAOS, chaosState, chaseAndHit, despRam, gymToCore, montage, must } from './chaosDvd-lib.mjs';

const GBA = 0x08000000;
const DS = 0x087b0000;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HEAP_NEED = 182;
/** Game frames from the kill (as seen) within which every head of the killed core is dying; frames watched one by one. */
const DIE_WITHIN = 120;
const DEATH_WATCH = 240;
const hex2 = (v) => '0x' + v.toString(16).toUpperCase().padStart(2, '0');

export function readDespOptions(romFile) {
  const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/templates/chaosDesperation.json'), 'utf8'));
  const at = DS + parseInt(tpl.symbols.desp_opts, 16) - GBA;
  const fd = fs.openSync(romFile, 'r');
  const b = Buffer.alloc(0x10);
  fs.readSync(fd, b, 0, b.length, at);
  fs.closeSync(fd);
  return { flags: b[0], heads: b[1], threshold: b.readUInt16LE(2), sound: b.readUInt16LE(4), gap: b.readUInt16LE(6), staticBuffer: (b[0] & 2) !== 0 };
}

const onScreen = (h) => h.x >= 8 && h.x <= 232 && h.y >= 8 && h.y <= 152;

export async function runDesperationSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runDesperationSmoke', args: opts }, () => runDesperationSmokeLive(opts));
}

async function runDesperationSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = path.resolve(opts.out || path.join(path.dirname(rom), `${name}-desp`));
  fs.mkdirSync(outDir, { recursive: true });
  const o = readDespOptions(rom);
  const checks = {};
  const report = { rom, outDir, options: o, checks, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (file) => {
    await emu.screenshot(file);
    report.screenshots.push(path.join(outDir, file));
    return path.join(outDir, file);
  };
  const headsOf = (st, core) => st.heads.filter((h) => h.parent === core && h.state !== 10).length;
  try {
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${name}-control.state`);
    let st = await gymToCore(emu, { state: `${name}-control.state` });
    const cores = st.cores.map((c) => c.addr);
    report.cores = cores.length;
    checks.oneVanillaSnakePerCore = cores.every((c) => headsOf(st, c) === 1);
    await shot(`${name}-desp-0-fight.png`);

    // above the threshold: the gym's test HP (threshold + 50) changes nothing
    const hp = await emu.mailbox({ cmd: 'bossHp', arg1: 0, waitFrames: 60 });
    must(await emu.run(120), 'above threshold');
    st = await chaosState(emu);
    let d = await despRam(emu);
    report.aboveThreshold = { consumed: hp.consumed, hp: st.cores.map((c) => c.hp), heads: cores.map((c) => headsOf(st, c)), spawns: d.spawns };
    checks.testHpIsThresholdPlus50 = hp.consumed && st.cores.every((c) => c.hp === o.threshold + 50);
    checks.nothingAboveThreshold = cores.every((c) => headsOf(st, c) === 1) && d.spawns === 0;

    // below the threshold (RAM write, as a hit would do)
    const below = o.threshold - 50;
    for (const c of cores) await emu.write(c + 0x34, 16, below);
    const extraWanted = o.heads - 1;
    // how many extra snakes can exist: each core's own needs; the real heap after the vanilla snakes, plus the reserved block
    // the game's work heap: 511 free words; each core takes 11, each snake 181 and a new one needs a 182-word block
    const heapFree = 511 - cores.length * (11 + 181);
    const realFits = heapFree < HEAP_NEED ? 0 : Math.floor((heapFree - (HEAP_NEED - 181)) / 181);
    const fits = realFits + (o.staticBuffer ? 1 : 0);
    const expectedExtra = Math.min(extraWanted * cores.length, fits);
    const staticExpected = expectedExtra > realFits;
    report.expected = { extraWanted, heapFree, realFits, fits, expectedExtra, staticExpected };
    const waitFrames = 60 + o.gap * Math.max(0, extraWanted - 1) + 30;
    let extra = 0;
    let firstSpawnFrame = null;
    const t0 = (await emu.status()).aos.fc;
    for (let f = 0; f < waitFrames; f += 5) {
      must(await emu.run(5), 'below threshold');
      st = await chaosState(emu);
      extra = cores.reduce((n, c) => n + headsOf(st, c) - 1, 0);
      if (extra > 0 && firstSpawnFrame === null) firstSpawnFrame = (await emu.status()).aos.fc - t0;
    }
    d = await despRam(emu);
    report.belowThreshold = { hpWritten: below, extra, firstSpawnAfter: firstSpawnFrame, desp: d, heads: st.heads };
    checks.extraSnakesAsExpected = extra === expectedExtra && d.spawns === expectedExtra;
    if (expectedExtra === 0) checks.refusedForMemory = d.last === 4 && d.heapMax < HEAP_NEED;
    checks.reservedBlockOnlyWhenNeeded = staticExpected ? d.staticUses === 1 && d.staticUsed !== 0 : d.staticUses === 0 && d.staticUsed === 0;

    // exactly once: 600 frames, the count never grows; screenshots with the new snake on screen
    const liveHeads = () => st.heads.filter((h) => h.state !== 10);
    let maxExtra = extra;
    const shots = [];
    for (let f = 0; f < 600; f += 10) {
      must(await emu.run(10), 'snakes run');
      st = await chaosState(emu);
      const e = cores.reduce((n, c) => n + headsOf(st, c) - 1, 0);
      maxExtra = Math.max(maxExtra, e);
      const visible = liveHeads().filter(onScreen).length;
      if (expectedExtra > 0 && visible >= Math.min(2, liveHeads().length) && shots.length < 6 && (shots.length === 0 || f % 60 === 0)) {
        shots.push(await shot(`${name}-desp-1-snakes-${String(shots.length).padStart(2, '0')}.png`));
      }
    }
    if (shots.length < 3) for (let i = shots.length; i < 3; i++) shots.push(await shot(`${name}-desp-1-snakes-${String(i).padStart(2, '0')}.png`));
    d = await despRam(emu);
    report.exactlyOnce = { maxExtra, spawns: d.spawns, last: d.lastText };
    checks.exactlyOnce = maxExtra === expectedExtra && d.spawns === expectedExtra;

    // kill the core: every snake dies with it, the reserved block is handed back, the ending starts
    for (const c of cores) await emu.write(c + 0x34, 16, 1);
    const kill = await chaseAndHit(emu, { maxFrames: 6000, done: (s) => s.cores.some((c) => c.state === 3) });
    st = await chaosState(emu);
    const dyingHeads = st.heads.length;
    // reported: every head already dying when the kill was seen (before 2026-10-24 the check itself)
    const allDyingAtKill = st.heads.every((h) => h.state === 10) || st.cores.some((c) => c.state !== 3);
    shots.push(await shot(`${name}-desp-2-killed.png`));
    // A head runs the game's "parent in state 3" check (0x080A6104) only in its sub-state 2: in its attack (sub-state 3,
    // then sub-state 1 for a frame: 106 frames until sub-state 2 again, measured on the ruleset ROM of seed 2026) it
    // finishes the attack first, the game's own snake as well. The kill is seen up to ~29 frames late (chaseAndHit's
    // swing). So from there every head of a killed core is watched frame by frame: it must enter its dying state within
    // DIE_WITHIN game frames (a head that was attacking when its core died: at most ~107), and every head must be gone
    // by the time the ending starts (Double Chaos: the dying frames of a core still fighting are only reported).
    const dead = new Set(st.cores.filter((c) => c.state === 3).map((c) => c.addr));
    const watch = new Map();
    const note = (s, frame, game) => {
      for (const h of s.heads) {
        let w = watch.get(h.slot);
        if (!w) watch.set(h.slot, (w = { slot: hex2(h.slot), ofKilledCore: dead.has(h.parent), atKill: frame === 0 ? `${h.state}.${h.sub}` : null, dyingAfter: null, dyingAfterGame: null }));
        if (h.state === 10 && w.dyingAfter === null) {
          w.dyingAfter = frame;
          w.dyingAfterGame = game;
        }
      }
    };
    note(st, 0, 0);
    const fc0 = (await emu.status()).aos.fc;
    let ending = false;
    let headsGone = st.heads.length === 0;
    let watched = 0;
    for (; watched < DEATH_WATCH && !headsGone && !ending; watched++) {
      const r = must(await emu.run(1), 'snakes die');
      const s = await chaosState(emu);
      note(s, watched + 1, (r.status.aos.fc - fc0) >>> 0);
      headsGone = s.heads.length === 0;
      ending = parseInt(r.status.aos.room, 16) === CHAOS.endingRoom;
    }
    for (let f = 0; f < 2400 && !ending; f += 20) {
      const r = must(await emu.run(20), 'ending');
      if (!headsGone) headsGone = (await chaosState(emu)).heads.length === 0;
      ending = parseInt(r.status.aos.room, 16) === CHAOS.endingRoom;
    }
    d = await despRam(emu);
    const heads = [...watch.values()];
    const allDieInTime = heads.filter((w) => w.ofKilledCore).every((w) => w.dyingAfterGame !== null && w.dyingAfterGame <= DIE_WITHIN);
    report.kill = { ...kill, dyingHeads, allDyingAtKill, heads, dieWithin: DIE_WITHIN, watchedFrames: watched, headsGone, ending, staticUsedAfter: d.staticUsed };
    checks.killedByHit = kill.hit;
    checks.snakesDieWithCore = allDieInTime && headsGone;
    checks.endingStarts = ending;
    if (o.staticBuffer) checks.staticBlockHandedBack = d.staticUsed === 0;
    shots.push(await shot(`${name}-desp-3-ending.png`));
    report.montage = montage(path.join(outDir, `${name}-desp-montage.png`), [report.screenshots[0], ...shots], 4);
    report.slots = (await emu.status()).aos.slots;
  } catch (e) {
    report.error = e.stack || e.message;
  } finally {
    report.emulator = await emu.close();
  }
  const sl = report.emulator?.slots;
  checks.slotsUnderLimits = !!sl && sl.roomMax < sl.roomLimit && sl.particlesMax < sl.particleLimit;
  checks.noWatchdogEvent = report.emulator?.result === 'ok';
  report.pass = !report.error && Object.values(checks).every(Boolean);
  return report;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) out[k] = true;
    else {
      out[k] = v;
      i++;
    }
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const roms = args.dir
    ? fs.readdirSync(args.dir).filter((f) => /^chaos-.*\.gba$/.test(f)).map((f) => path.join(args.dir, f))
    : [args.rom];
  (async () => {
    const reports = [];
    for (const rom of roms) {
      const r = await runDesperationSmoke({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
      reports.push(r);
      console.log(JSON.stringify({ rom: path.basename(rom), pass: r.pass, checks: r.checks, cores: r.cores, expected: r.expected, below: r.belowThreshold && { extra: r.belowThreshold.extra, firstSpawnAfter: r.belowThreshold.firstSpawnAfter, desp: r.belowThreshold.desp }, once: r.exactlyOnce, kill: r.kill, error: r.error, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, slots: r.emulator.slots } }));
    }
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(reports, null, 1));
    process.exitCode = reports.every((r) => r.pass) ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
