#!/usr/bin/env node
// tools/emu/scripts/scimitarCurse-smoke.mjs - DiamondSoul "Curse of Scimitar" in the window-free emulator
// (docs/DIAMONDSOUL.md section "Curse of Scimitar"; RE: docs/re/diamond/stats-and-weapons.md F).
//
// Builds its ROMs through the project's own code (vanilla + the mod; vanilla without it), then per ROM from a new
// game in control, the Scimitar equipped through RAM (EquippedWeapon 0x02013268 := 0x13; the module reads the byte,
// however it was set):
//   curse     within 2 frames: PlayerStatus (0x02013270) has the curse bit, the curse timer (0x02013274) is the status
//             table's 600 (counting down), the module counted one curse
//   rhythm    MP set high, the timer set to 70: through the top-up below 64 the curse's MP drain stays on every fourth
//             frame (gaps of exactly 4), and the timer is topped up by 512
//   lasts     1500 frames: the curse bit never clears, the timer never reaches 0, at least two top-ups
//   uncurse   the bit and the timer cleared as an Uncurse Potion does: cursed again on the next frame (a second curse)
//   replace   the starting weapon equipped again: the curse ends within 2 frames (the module counted one end), stays
//             gone for 300 frames, and MP regenerates again
//   control   without the mod: the Scimitar held for 300 frames, never cursed
//
//   node tools/emu/scripts/scimitarCurse-smoke.mjs --out <scratch dir> [--rom <clean.gba>] [--json f]
// ROMs and screenshots go to --out (never into the project).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { loadProject } from './gym-roms.mjs';
import { buildTestRoms, safeOutDir } from './roomEffects-lib.mjs';

const EQUIPPED_WEAPON = 0x02013268;
const STATUS = 0x02013270;
const CURSE_TIMER = 0x02013274;
const MP = 0x0201327c;
const RAM = 0x0203f2e0; // DS_RAM_SCIMITARCURSE
const SCIMITAR = 0x13;
const CURSE_BIT = 0x02;

export async function buildScimitarCurseRoms(cleanRom, outDir) {
  const p = await loadProject();
  try {
    const { core } = p;
    const builds = [
      { name: 'scimitar-curse', base: 'vanilla', seed: 424242, settings: core.setDiamondModEnabled({ enabled: true }, 'scimitarCurse', true) },
      { name: 'scimitar-control', base: 'vanilla', seed: 424242, settings: core.setDiamondModEnabled({ enabled: true }, 'curseDamage', true) },
    ];
    const metas = await buildTestRoms(p, cleanRom, outDir, builds);
    return metas.map((m, i) => ({ ...m, mod: i === 0 }));
  } finally {
    await p.close();
  }
}

async function sample(emu) {
  const s = await emu.readBytes(STATUS, 0x10);
  const r = await emu.readBytes(RAM, 0x08);
  return { status: s.readUInt16LE(0), timer: s.readInt16LE(CURSE_TIMER - STATUS), mp: s.readUInt16LE(MP - STATUS), curses: r.readUInt16LE(2), topups: r.readUInt16LE(4), ends: r.readUInt16LE(6), mine: r[1] };
}
const cursed = (x) => (x.status & CURSE_BIT) !== 0;
const frame = async (emu) => {
  const r = await emu.run(1);
  if (r.ok === false) throw new Error(`run: ${JSON.stringify(r).slice(0, 200)}`);
  return sample(emu);
};

async function runRom(meta, outDir) {
  const emu = await AosEmu.start({ rom: meta.file, outDir });
  const rec = { rom: meta.name, mod: meta.mod, checks: {}, facts: {} };
  try {
    await newGameToControl(emu, { reuse: true });
    const start = await emu.read(EQUIPPED_WEAPON, 8);
    rec.facts.startWeapon = start;
    await emu.write(EQUIPPED_WEAPON, 8, SCIMITAR);
    if (!meta.mod) {
      let ever = false;
      for (let i = 0; i < 300; i++) ever ||= cursed(await frame(emu));
      rec.checks.control = !ever;
      return rec;
    }
    // curse
    let s = null;
    let at = null;
    for (let i = 0; i < 2 && at === null; i++) {
      s = await frame(emu);
      if (cursed(s)) at = i + 1;
    }
    rec.facts.cursedAfter = at;
    rec.facts.firstTimer = s.timer;
    rec.checks.curse = at !== null && s.timer > 590 && s.timer <= 600 && s.curses === 1;
    await emu.screenshot(`${meta.name}-cursed.png`);
    // rhythm across a top-up: MP high, timer just above the top-up threshold
    await emu.write(MP, 16, 400);
    await emu.write(CURSE_TIMER, 16, 70);
    let prev = await sample(emu);
    const drops = [];
    let topupTimer = null;
    for (let i = 0; i < 120; i++) {
      s = await frame(emu);
      if (s.mp < prev.mp) drops.push(i);
      if (s.topups > prev.topups) topupTimer = s.timer;
      prev = s;
    }
    const gaps = drops.slice(1).map((d, k) => d - drops[k]);
    rec.facts.drainGaps = [...new Set(gaps)];
    rec.facts.drops = drops.length;
    rec.facts.timerAfterTopup = topupTimer;
    rec.checks.rhythm = drops.length >= 25 && gaps.every((g) => g === 4) && topupTimer !== null && topupTimer > 512;
    // lasts
    let cleared = false;
    let zero = false;
    const topupsBefore = s.topups;
    for (let i = 0; i < 1500; i++) {
      s = await frame(emu);
      cleared ||= !cursed(s);
      zero ||= s.timer <= 0;
    }
    rec.facts.topupsIn1500 = s.topups - topupsBefore;
    rec.checks.lasts = !cleared && !zero && s.topups - topupsBefore >= 2;
    // uncurse (as the potion: the bit and the timer cleared)
    await emu.write(STATUS, 16, s.status & ~CURSE_BIT);
    await emu.write(CURSE_TIMER, 16, 0);
    s = await frame(emu);
    rec.checks.uncurse = cursed(s) && s.curses === 2 && s.timer > 590;
    // replace the Scimitar
    await emu.write(MP, 16, 0);
    await emu.write(EQUIPPED_WEAPON, 8, start);
    let endedAt = null;
    for (let i = 0; i < 2 && endedAt === null; i++) {
      s = await frame(emu);
      if (!cursed(s)) endedAt = i + 1;
    }
    rec.facts.endedAfter = endedAt;
    let back = false;
    const mp0 = s.mp;
    for (let i = 0; i < 300; i++) {
      s = await frame(emu);
      back ||= cursed(s);
    }
    rec.facts.mpRegenIn300 = s.mp - mp0;
    rec.checks.replace = endedAt !== null && s.ends === 1 && s.mine === 0 && !back && s.mp > mp0;
    await emu.screenshot(`${meta.name}-replaced.png`);
  } catch (e) {
    rec.error = e.message;
  } finally {
    const rep = await emu.close();
    rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
  }
  return rec;
}

export async function runScimitarCurseSmoke({ out, rom }) {
  const outDir = safeOutDir(out);
  const metas = await buildScimitarCurseRoms(rom, outDir);
  const runs = [];
  for (const m of metas) runs.push(await runRom(m, outDir));
  for (const r of runs) r.pass = !r.error && Object.keys(r.checks).length > 0 && Object.values(r.checks).every(Boolean) && r.emulator?.result === 'ok';
  return { pass: runs.every((r) => r.pass), runs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[++i];
  const rom = args.rom || process.env.AOS_ROM;
  if (!args.out || !rom) {
    console.error('usage: scimitarCurse-smoke.mjs --out <scratch dir> [--rom <clean.gba> | $AOS_ROM] [--json f]');
    process.exit(2);
  }
  runScimitarCurseSmoke({ out: args.out, rom }).then(
    (r) => {
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      for (const x of r.runs) console.log(JSON.stringify({ rom: x.rom, pass: x.pass, checks: x.checks, facts: x.facts, error: x.error ?? null }));
      console.log(JSON.stringify({ pass: r.pass }));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e);
      process.exitCode = 1;
    },
  );
}
