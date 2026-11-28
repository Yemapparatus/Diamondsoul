#!/usr/bin/env node
// tools/emu/scripts/deathSickles-smoke.mjs - DiamondSoul Hard-mode Death in the window-free emulator.
//
// For each ROM (roomEffects-roms.mjs: vanilla:gym as the baseline, vanilla:death-hard / -harder / -hardest): from a
// new-game savestate, god mode, mailbox gym to Death (mid loadout), walk through the boss door, follow the intro into
// the fight and let it run (Soma idle) while every frame is sampled: Death's main entity (update 0x080BF5FD: state,
// the sickle counter +0x0D) and the homing sickles (room entities with update 0x080BDAF1). It counts the sickles that
// appear and the frames Death spends in his first-form state 1, and compares with the rate the ROM's mask gives
// (a sickle when (counter & mask) == 0 after the increment). With --hard-mode the run is repeated with the game's
// hard-mode nibble set (GameMode 0x020000A1 |= 0x10), which uses the second site.
//
//   node tools/emu/scripts/deathSickles-smoke.mjs --rom <re-*-death-*.gba> [--rom ...] [--out <dir>]
//        [--frames 3000] [--hard-mode] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { ENTITY, ROOM_SLOTS, enterFight, entitiesWithUpdate, gymTo, step } from './roomEffects-lib.mjs';

export const DEATH_UPDATE = 0x080bf5fd;
export const SICKLE_UPDATE = 0x080bdaf1;
const SITES = { normal: 0x080be92e, hard: 0x080be93c };
const GAME_MODE = 0x020000a1;

/** The masks the ROM holds (imm8 of the two `movs r0,#imm` instructions). */
async function romMasks(emu) {
  return { normal: await emu.read(SITES.normal, 8), hard: await emu.read(SITES.hard, 8) };
}

async function runOne(emu, meta, state, { frames, hardMode, shotPrefix }) {
  const g = await gymTo(emu, state, 'death', meta);
  const rec = { arrived: g.target.room, tier: g.tier, hardMode: !!hardMode, screenshots: [] };
  const shot = async (label) => {
    const f = `${shotPrefix}-${label}.png`;
    await emu.screenshot(f);
    rec.screenshots.push(emu.out(f));
  };
  if (hardMode) {
    const gm = await emu.read(GAME_MODE, 8);
    await emu.write(GAME_MODE, 8, gm | 0x10);
  }
  rec.masks = await romMasks(emu);
  rec.mask = hardMode ? rec.masks.hard : rec.masks.normal;
  const f = await enterFight(emu, g, 'death');
  rec.fightStart = f.frames;
  if (!f.fight) {
    rec.error = 'the fight did not start';
    await shot('x-nofight');
    return rec;
  }
  await shot('1-fight');
  let prevSickles = new Set();
  let prevFrame = null;
  let iterations = 0;
  let state1 = 0;
  let expected = 0;
  let spawned = 0;
  let maxLive = 0;
  let firstSpawn = null;
  const spawnFrames = [];
  let shotMany = false;
  let maxRoom = 0;
  for (let i = 0; i < frames; i++) {
    const s = await step(emu, 'none', { slots: true });
    maxRoom = Math.max(maxRoom, s.slotsUsed?.room ?? 0);
    const newIter = s.f !== prevFrame;
    prevFrame = s.f;
    // Death's main entity
    let death = null;
    for (let k = 0; k < ROOM_SLOTS; k++) {
      if (s.slots.readUInt32LE(k * ENTITY) === DEATH_UPDATE) {
        death = { state: s.slots[k * ENTITY + 0x0a], counter: s.slots[k * ENTITY + 0x0d] };
        break;
      }
    }
    const sickles = entitiesWithUpdate(s.slots, SICKLE_UPDATE);
    const now = new Set(sickles.map((x) => x.slot));
    for (const sl of now) {
      if (!prevSickles.has(sl)) {
        spawned++;
        spawnFrames.push(i);
        if (firstSpawn === null) firstSpawn = i;
      }
    }
    prevSickles = now;
    maxLive = Math.max(maxLive, now.size);
    if (newIter) {
      iterations++;
      if (death && death.state === 1) {
        state1++;
        if ((death.counter & rec.mask) === 0) expected++;
      }
    }
    if (!shotMany && now.size >= 3) {
      shotMany = true;
      await shot('2-sickles');
    }
  }
  await shot('3-end');
  const gaps = spawnFrames.slice(1).map((v, k) => v - spawnFrames[k]);
  const hist = {};
  for (const gp of gaps) hist[gp] = (hist[gp] ?? 0) + 1;
  Object.assign(rec, {
    frames,
    iterations,
    state1Frames: state1,
    expectedSpawns: expected,
    sicklesSeen: spawned,
    perSecondState1: state1 ? +(spawned / (state1 / 60)).toFixed(3) : null,
    per600Fight: +((spawned * 600) / iterations).toFixed(2),
    commonGap: Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}x${v}`),
    maxLive,
    maxRoomSlots: maxRoom,
    firstSpawn,
  });
  // a sickle may fail to appear (no free room slot or affine matrix: it deletes itself at once), never the other way
  rec.pass = state1 > 0 && spawned > 0 && spawned <= expected && spawned >= Math.floor(expected * 0.9);
  return rec;
}

export async function runDeathSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runDeathSmoke', args: opts }, () => runDeathSmokeLive(opts));
}

async function runDeathSmokeLive(opts) {
  const roms = [].concat(opts.rom);
  const frames = Number(opts.frames ?? 3000);
  const report = { runs: [] };
  for (const romArg of roms) {
    const rom = path.resolve(romArg);
    const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/i, '.json'), 'utf8'));
    const name = path.basename(rom, '.gba');
    const outDir = path.resolve(opts.out || path.join(path.dirname(rom), `${name}-death`));
    fs.mkdirSync(outDir, { recursive: true });
    const emu = await AosEmu.start({ rom, outDir });
    try {
      await newGameToControl(emu, { reuse: true });
      const state = `${name}-control.state`;
      await emu.saveState(state);
      for (const hardMode of opts['hard-mode'] ? [false, true] : [false]) {
        const r = await runOne(emu, meta, state, { frames, hardMode, shotPrefix: `${name}${hardMode ? '-hardmode' : ''}` }).catch((e) => ({ error: e.message, pass: false }));
        report.runs.push({ rom: name, crc32: emu.ready.crc32, spoiler: meta.spoiler.filter((l) => /Death:/.test(l)), ...r });
      }
    } finally {
      const rep = await emu.close();
      for (const r of report.runs.filter((x) => x.rom === name)) r.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames, slots: rep.slots };
    }
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass && r.emulator?.result === 'ok');
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = { rom: [] };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) args[k] = true;
    else {
      if (k === 'rom') args.rom.push(v);
      else args[k] = v;
      i++;
    }
  }
  runDeathSmoke(args).then(
    (r) => {
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      for (const x of r.runs) console.log(JSON.stringify({ ...x, screenshots: undefined }));
      console.log(JSON.stringify({ pass: r.pass }));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
