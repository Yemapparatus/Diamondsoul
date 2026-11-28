#!/usr/bin/env node
// tools/emu/scripts/chaosDvd-smoke.mjs - emulator smoke test of "Spiral DVD Chaos" (DiamondSoul mod chaosDvd) in the
// window-free emulator (tools/emu). For a test-build ROM made by chaosDvd-roms.mjs (gym + chaosDvd):
//   1. new game, god mode, gym route to the Chaos core (mailbox gym, target 11 = 11:22, late loadout);
//   2. the core is still at its vanilla spot when the fight starts, then every frame for --frames frames (600):
//      it moves by exactly the speed on both axes (or less at a bounce), never leaves the bounce box, and reverses
//      on both axes (DVD bounce); with --spikes-only it moves only in the spike substates 1-2; Double Chaos: the
//      second core follows the first (stacked) or mirrors it (test option);
//   3. mailbox dvdSpeed 0.75 px/frame: the step changes accordingly (test builds), then back to the ROM's speed;
//   4. Soma walks under the moving core and hits it: its HP drops (the hurtbox moved with it);
//   5. screenshots every 60 frames and a montage with the box and the core's track drawn; no watchdog event.
//
//   node tools/emu/scripts/chaosDvd-smoke.mjs --rom <chaos-*.gba> [--out <dir>] [--frames 600] [--json <file>]
//   node tools/emu/scripts/chaosDvd-smoke.mjs --dir <dir of chaos-*.gba> [--out <dir>]     (every ROM there)
// The bounce box, speed and flags are read from the ROM's option block (src/engines/diamond/mods/chaosDvd.ts).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { chaosState, chaseAndHit, drawRect, dvdRam, gymToCore, montage, must, setPixel } from './chaosDvd-lib.mjs';

const GBA = 0x08000000;
const DS = 0x087b0000;
const DVD_FLAGS = 0x0203f201; // u8 DR_FLAGS of dvd.asm: bit 0 a core moved, bit 1 a core bounced this frame
const CORE_TICKS = 0x0203f01c; // u32 in-game frames the core dispatcher ran (src-asm/diamond/inc/ds_core.inc CORE_TICKS)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** dvd_opts from the ROM file (symbol from the checked-in template). */
export function readDvdOptions(romFile) {
  const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/templates/chaosDvd.json'), 'utf8'));
  const at = DS + parseInt(tpl.symbols.dvd_opts, 16) - GBA;
  const fd = fs.openSync(romFile, 'r');
  const b = Buffer.alloc(0x14);
  fs.readSync(fd, b, 0, b.length, at);
  fs.closeSync(fd);
  return {
    flags: b[0], dir: b[1], speed: b.readUInt32LE(4) / 65536,
    box: { left: b.readUInt16LE(8), top: b.readUInt16LE(10), right: b.readUInt16LE(12), bottom: b.readUInt16LE(14) },
    room: b.readUInt32LE(16), spikesOnly: (b[0] & 2) !== 0, flash: (b[0] & 4) !== 0, mirror: (b[0] & 8) !== 0, test: (b[0] & 0x10) !== 0,
  };
}

/** Reads the cores at known addresses (fast path for the per-frame track). */
async function readCores(emu, addrs) {
  const out = [];
  for (const a of addrs) {
    const b = await emu.readBytes(a, 0x48);
    out.push({ addr: a, update: b.readUInt32LE(0), state: b[0x0a], sub: b[0x0b], flash: b[0x2d], x: b.readInt32LE(0x40) / 65536, y: b.readInt32LE(0x44) / 65536, hp: b.readInt16LE(0x34) });
  }
  return out;
}

export async function runDvdSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runDvdSmoke', args: opts }, () => runDvdSmokeLive(opts));
}

async function runDvdSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = path.resolve(opts.out || path.join(path.dirname(rom), `${name}-dvd`));
  fs.mkdirSync(outDir, { recursive: true });
  const frames = Number(opts.frames ?? 600);
  const o = readDvdOptions(rom);
  const checks = {};
  const report = { rom, outDir, options: o, checks, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (file) => {
    await emu.screenshot(file);
    report.screenshots.push(path.join(outDir, file));
  };
  try {
    report.ready = emu.ready;
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${name}-control.state`);
    const st0 = await gymToCore(emu, { state: `${name}-control.state` });
    const addrs = st0.cores.map((c) => c.addr);
    report.cores = st0.cores.length;
    report.start = st0.cores.map((c) => ({ x: c.x, y: c.y }));
    // the first fight frame: at most one step away from the vanilla spot (120,80)
    checks.startsAtVanillaSpot = st0.cores.every((c) => Math.abs(c.x - 120) <= o.speed + 1e-9 && Math.abs(c.y - 80) <= o.speed + 1e-9);
    await shot(`${name}-dvd-00-start.png`);

    // ---- per-frame track. The hook runs at the start of a frame, before the core's own update, so whether the core
    // should move in frame f depends on its state / substate at the end of frame f-1, and on the dispatcher having
    // run at all (the core tick counter: the game freezes every entity for hit stops and the like).
    const track = st0.cores.map(() => []);
    let prev = await readCores(emu, addrs);
    let prevTicks = await emu.read(CORE_TICKS, 32);
    let maxStep = 0;
    let fullSteps = 0;
    let movedFrames = 0;
    let shouldFrames = 0;
    let stillWhileMoving = 0;
    let movedWhenNot = 0;
    let frozenFrames = 0;
    let outside = 0;
    let stackedOk = true;
    let mirrorOk = true;
    let spikeAttackDone = false;
    let bounceFrames = 0;
    let flashedBounces = 0;
    const reversals = { x: 0, y: 0 };
    let lastDir = null;
    const maxFrames = o.spikesOnly ? frames * 5 : frames;
    let f = 0;
    while (f < maxFrames && (f < frames || (o.spikesOnly && !spikeAttackDone))) {
      f++;
      must(await emu.run(1), 'dvd track');
      const cur = await readCores(emu, addrs);
      const ticks = await emu.read(CORE_TICKS, 32);
      const ran = ticks !== prevTicks;
      prevTicks = ticks;
      if (!ran) frozenFrames++;
      // a bounce this frame (DR_FLAGS bit 1): with the flash option the core's damage-flash counter (+0x2D) was set to 8
      // by the hook and counted down once by the core's own update
      const bounced = ran && ((await emu.read(DVD_FLAGS, 8)) & 2) !== 0;
      if (bounced) {
        bounceFrames++;
        if (cur[0] && cur[0].flash >= 6) flashedBounces++;
      }
      cur.forEach((c, i) => {
        if (c.update !== 0x080a6ed5) return;
        track[i].push([c.x, c.y]);
        if (c.x < o.box.left || c.x > o.box.right || c.y < o.box.top || c.y > o.box.bottom) outside++;
        const dx = c.x - prev[i].x;
        const dy = c.y - prev[i].y;
        const step = Math.max(Math.abs(dx), Math.abs(dy));
        maxStep = Math.max(maxStep, step);
        if (i !== 0) return;
        const should = ran && prev[i].state === 1 && (!o.spikesOnly || prev[i].sub === 1 || prev[i].sub === 2);
        if (should) shouldFrames++;
        if (step > 0) movedFrames++;
        if (should && step === 0) stillWhileMoving++;
        if (!should && step > 0) movedWhenNot++;
        if (Math.abs(Math.abs(dx) - o.speed) < 1e-6 && Math.abs(Math.abs(dy) - o.speed) < 1e-6) fullSteps++;
        if (o.spikesOnly && movedFrames > 0 && c.sub !== 1 && c.sub !== 2) spikeAttackDone = true;
        const dir = [Math.sign(dx), Math.sign(dy)];
        if (lastDir && step > 0) {
          if (dir[0] && lastDir[0] && dir[0] !== lastDir[0]) reversals.x++;
          if (dir[1] && lastDir[1] && dir[1] !== lastDir[1]) reversals.y++;
        }
        if (step > 0) lastDir = [dir[0] || lastDir?.[0] || 0, dir[1] || lastDir?.[1] || 0];
      });
      if (cur.length === 2) {
        if (cur[0].x !== cur[1].x || cur[0].y !== cur[1].y) stackedOk = false;
        if (Math.abs(cur[0].x + cur[1].x - 240) > 1e-6 || cur[0].y !== cur[1].y) mirrorOk = false;
      }
      prev = cur;
      if (f % 60 === 0 && f / 60 <= 11) await shot(`${name}-dvd-${String(f / 60).padStart(2, '0')}.png`);
    }
    const ram = await dvdRam(emu);
    report.track = { frames: f, bounceFrames, flashedBounces, shouldFrames, movedFrames, fullSteps, maxStep, stillWhileMoving, movedWhenNot, frozenFrames, outside, reversals, spikeAttackDone, ram };
    checks.moved = o.spikesOnly ? spikeAttackDone && movedFrames >= 30 : movedFrames >= (f - frozenFrames) * 0.95;
    checks.stepIsSpeed = maxStep <= o.speed + 1e-6 && fullSteps >= movedFrames * 0.9;
    checks.staysInBox = outside === 0;
    checks.bouncesOnBothAxes = o.spikesOnly ? true : reversals.x >= 1 && reversals.y >= 1;
    checks.ramCountsBounces = ram.bounces >= reversals.x + reversals.y - 1 && ram.moved >= movedFrames;
    checks.movesExactlyWhenItShould = stillWhileMoving === 0 && movedWhenNot === 0;
    if (o.flash) checks.flashOnEveryBounce = bounceFrames > 0 && flashedBounces === bounceFrames;
    if (addrs.length === 2) {
      if (o.mirror) checks.doubleMirrored = mirrorOk;
      else checks.doubleStacked = stackedOk;
    }

    // ---- mailbox speed override (test builds)
    if (o.test && !o.spikesOnly) {
      const mb = await emu.mailbox({ cmd: 'dvdSpeed', arg2: 0xc000, waitFrames: 60 });
      must(await emu.run(2), 'dvdSpeed settle');
      let p = await readCores(emu, addrs.slice(0, 1));
      let t = await emu.read(CORE_TICKS, 32);
      let full = 0;
      let max = 0;
      let frozen = 0;
      for (let k = 0; k < 60; k++) {
        must(await emu.run(1), 'dvdSpeed track');
        const c = await readCores(emu, addrs.slice(0, 1));
        const t2 = await emu.read(CORE_TICKS, 32);
        if (t2 === t) frozen++;
        t = t2;
        const s = Math.max(Math.abs(c[0].x - p[0].x), Math.abs(c[0].y - p[0].y));
        max = Math.max(max, s);
        if (Math.abs(Math.abs(c[0].x - p[0].x) - 0.75) < 1e-6 && Math.abs(Math.abs(c[0].y - p[0].y) - 0.75) < 1e-6) full++;
        p = c;
      }
      await emu.mailbox({ cmd: 'dvdSpeed', arg2: 0, waitFrames: 60 });
      report.speedOverride = { consumed: mb.consumed, fullSteps: full, frozen, maxStep: max, ramSpeed: (await dvdRam(emu)).speed };
      checks.mailboxSpeed = mb.consumed && full >= 56 - frozen && max <= 0.75 + 1e-6;
    }

    // ---- the moving core can be hit where it is
    const hp0 = (await chaosState(emu)).cores[0]?.hp ?? 0;
    const hit = await chaseAndHit(emu, { maxFrames: 3600, done: (s) => s.cores.some((c) => c.hp < hp0) });
    const after = await chaosState(emu);
    report.hit = { ...hit, hpBefore: hp0, core: after.cores[0] && { x: after.cores[0].x, y: after.cores[0].y, hp: after.cores[0].hp } };
    checks.hittableWhereItIs = hit.hit;
    await shot(`${name}-dvd-hit.png`);
    const st = await emu.status();
    report.slots = st.aos.slots;

    // ---- montage: the box and the first core's track on every frame
    const files = report.screenshots.filter((f) => /-dvd-\d\d(-start)?\.png$/.test(f) || /-dvd-\d\d\.png$/.test(f)).slice(0, 12);
    const tr = track[0];
    report.montage = montage(path.join(outDir, `${name}-dvd-montage.png`), files, 4, (img, i, ox, oy) => {
      drawRect(img, ox + o.box.left, oy + o.box.top, ox + o.box.right, oy + o.box.bottom, [255, 255, 0]);
      const upto = i === 0 ? 0 : Math.min(tr.length, i * 60);
      for (let k = 0; k < upto; k++) setPixel(img, ox + tr[k][0], oy + tr[k][1], [0, 255, 255]);
    });
  } catch (e) {
    report.error = e.stack || e.message;
  } finally {
    report.emulator = await emu.close();
  }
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
      const r = await runDvdSmoke({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
      reports.push(r);
      console.log(JSON.stringify({ rom: path.basename(rom), pass: r.pass, checks: r.checks, cores: r.cores, track: r.track && { ...r.track, ram: undefined }, hit: r.hit, error: r.error, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, slots: r.emulator.slots } }));
    }
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(reports, null, 1));
    process.exitCode = reports.every((r) => r.pass) ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
