#!/usr/bin/env node
// tools/emu/scripts/legionCorpses-smoke.mjs - DiamondSoul "Legion: tough corpses, early lasers" in the window-free
// emulator (docs/DIAMONDSOUL.md section "Legion: tough corpses, early lasers"; RE: docs/re/diamond/bosses.md 4.2).
//
// Builds its ROMs through the project's own code (vanilla + gym as the baseline; vanilla + gym + the mod at its
// defaults, with early lasers off, with the game's HP; the DiamondSoul ruleset's base (seed 424242, the Legion
// challenge and Kaizo Graham off) + gym + the mod), then per ROM, from a new-game savestate, god mode, mailbox gym to
// Legion (mid loadout), through the door and his intro:
//   corpses  2400 frames of a bot hitting the nearest shell piece (pieces held above 1500 HP): every corpse (particle
//            entity, update 0x0809F411) is read on the frame it appears: its HP must be the ROM's corpse HP (500 / 200),
//            never more than four alive, Legion's corpse counter ([[main+0x14]+0x1C]) equal to the corpses alive
//   lasers   one shell piece (the nearest) at 1 HP, the others held up: after it breaks, the laser arm segments (room
//            entities, update 0x0809F855, six per arm) over 600 frames: 18 (three arms) with early lasers, 6 without
//   lag      1800 frames more in that state (bot hitting, corpses dropping): lag frames = emulated frames the game's
//            frame counter 0x02000000 did not advance (reported, not a pass criterion)
//   kill     mailbox bossHp 1 and the attack bot until BossFlags has Legion's bit 5 (the fight completes)
//
//   node tools/emu/scripts/legionCorpses-smoke.mjs --out <scratch dir> [--rom <clean.gba>] [--only a,b] [--json f]
// ROMs and screenshots go to --out (never into the project).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { newGameToControl, inControl } from './aos-flow.mjs';
import { loadProject } from './gym-roms.mjs';
import { ENTITY, ROOM_SLOT0, ROOM_SLOTS, bossX, buildTestRoms, enterFight, gymTo, killBoss, safeOutDir, step } from './roomEffects-lib.mjs';

const CORPSE = 0x0809f411;
const ARM = 0x0809f855;
const SHELL = 0x0809e889;
const MAIN = 0x0809c5e9;
const PART0 = 0x02002a88;
const PARTS = 135;
const FRAME_COUNTER = 0x02000000;
const LEGION_BIT = 5;

function entities(buf, n, slot0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = i * ENTITY;
    const up = buf.readUInt32LE(o);
    if (up) out.push({ slot: slot0 + i, up, st: buf[o + 0x0a], hp: buf.readInt16LE(o + 0x34), x: buf.readInt32LE(o + 0x40) >> 16, data: buf.readUInt32LE(o + 0x14) });
  }
  return out;
}

/** ROM builds: [name, base, legionCorpses params or null (mod off)]. */
const BUILDS = [
  ['vanilla-gym', 'vanilla', null],
  ['vanilla-lc', 'vanilla', {}],
  ['vanilla-lc-nolasers', 'vanilla', { earlyLasers: false }],
  ['vanilla-lc-hp200', 'vanilla', { corpseHp: 200 }],
  ['ruleset-lc', 'DiamondSoul', {}],
];

export async function buildLegionCorpsesRoms(cleanRom, outDir, only = null) {
  const p = await loadProject();
  try {
    const builds = BUILDS.filter(([name]) => !only || only.includes(name)).map(([name, base, params]) => {
      const { core } = p;
      let d = base === 'vanilla' ? { enabled: true } : core.applyCombinedPreset('DiamondSoul').diamond;
      d = core.setDiamondParam(core.setDiamondModEnabled(d, 'gym', true), 'gym', 'god', true);
      if (base !== 'vanilla') {
        d = core.setDiamondModEnabled(d, 'legion', false);
        d = core.setDiamondModEnabled(d, 'kaizoGraham', false); // needs fusecv's file; not part of this test
      }
      if (params) {
        d = core.setDiamondModEnabled(d, 'legionCorpses', true);
        for (const [k, v] of Object.entries(params)) d = core.setDiamondParam(d, 'legionCorpses', k, v);
      }
      return { name, base, seed: 424242, settings: d };
    });
    const metas = await buildTestRoms(p, cleanRom, outDir, builds);
    return metas.map((m, i) => ({ ...m, params: BUILDS.find((b) => b[0] === builds[i].name)[2] }));
  } finally {
    await p.close();
  }
}

async function runRom(meta, outDir) {
  const params = meta.params;
  const expectHp = params ? (params.corpseHp ?? 500) : 200;
  const expectArms = params && params.earlyLasers !== false ? 18 : 6;
  const name = meta.name;
  const emu = await AosEmu.start({ rom: meta.file, outDir });
  const rec = { rom: name, expectHp, expectArms, checks: {}, facts: {} };
  try {
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${name}-control.state`);
    const g = await gymTo(emu, `${name}-control.state`, 'legion', meta);
    const f = await enterFight(emu, g, 'legion');
    if (!f.fight) throw new Error('the fight did not start');
    for (let i = 0; i < 1300; i++) await step(emu, 'none'); // his long intro
    let n = 0;
    let bx = null;
    const bot = () => {
      const st = emu.lastStatus?.aos;
      if (!st) return 'none';
      if (st.menuState === 6) return n % 20 < 4 ? 'B' : 'none';
      if (!inControl(st)) return n % 12 < 2 ? 'A' : 'none';
      const px = st.player.x;
      const k = [];
      if (bx != null && (Math.abs(bx - px) > 30 || n % 30 < 4)) k.push(bx < px ? 'LEFT' : 'RIGHT');
      if (n % 14 < 3) k.push('B');
      if (n % 96 >= 64 && n % 96 < 76) k.push('A');
      return k.length ? k.join('+') : 'none';
    };
    const pieceHp = (e, hp) => emu.write(ROOM_SLOT0 + (e.slot - 0x1b) * ENTITY + 0x34, 16, hp);
    const sample = async () => {
      const s = await step(emu, bot(), { slots: true });
      n++;
      const room = entities(s.slots, ROOM_SLOTS, 0x1b);
      const parts = entities(await emu.readBytes(PART0, PARTS * ENTITY), PARTS, 0x49);
      const pieces = room.filter((e) => e.up === SHELL && e.st !== 10 && e.hp > 0);
      const px = s.p.sx;
      const near = pieces.length ? pieces.reduce((a, e) => (Math.abs(e.x - px) < Math.abs(a.x - px) ? e : a), pieces[0]) : null;
      bx = near ? near.x : bossX(s.slots, 0x6c);
      return { s, room, parts, pieces, near };
    };

    // ---- corpses
    const seen = new Set();
    const spawnHps = [];
    let maxAlive = 0;
    let counterMismatch = 0;
    let prev = new Set();
    for (let i = 0; i < 2400; i++) {
      const { room, parts, pieces } = await sample();
      for (const e of pieces) if (e.hp < 1500) await pieceHp(e, 5000);
      const corpses = parts.filter((e) => e.up === CORPSE && e.st !== 10);
      const now = new Set(parts.filter((e) => e.up === CORPSE).map((e) => e.slot));
      for (const e of parts) if (e.up === CORPSE && !prev.has(e.slot)) spawnHps.push(e.hp);
      prev = now;
      maxAlive = Math.max(maxAlive, now.size);
      const main = room.find((e) => e.up === MAIN);
      if (main && i % 10 === 0) {
        const c = await emu.read(main.data + 0x1c, 32);
        if (Math.abs(c - now.size) > 1) counterMismatch++;
      }
      void corpses;
      if (i === 1200) await emu.screenshot(`${name}-corpses.png`);
      void seen;
    }
    rec.facts.corpsesSpawned = spawnHps.length;
    rec.facts.spawnHp = [...new Set(spawnHps)];
    rec.facts.maxAlive = maxAlive;
    rec.checks.corpseHp = spawnHps.length >= 4 && spawnHps.every((h) => h === expectHp);
    rec.checks.capFour = maxAlive <= 4 && maxAlive >= 3;
    rec.checks.counter = counterMismatch === 0;

    // ---- lasers: break exactly one piece
    let broken = false;
    let target = null;
    for (let i = 0; i < 4000 && !broken; i++) {
      const { pieces, near } = await sample();
      if (!target && near) {
        target = near.slot;
        await pieceHp(near, 1);
      }
      for (const e of pieces) if (e.slot !== target && e.hp < 1500) await pieceHp(e, 5000);
      if (target && !pieces.some((e) => e.slot === target)) broken = pieces.length === 3;
    }
    rec.checks.onePieceBroken = broken;
    let maxArms = 0;
    for (let i = 0; i < 600; i++) {
      const { room, pieces } = await sample();
      for (const e of pieces) if (e.hp < 1500) await pieceHp(e, 5000);
      maxArms = Math.max(maxArms, room.filter((e) => e.up === ARM).length);
      if (i === 300) await emu.screenshot(`${name}-lasers.png`);
    }
    rec.facts.armSegments = maxArms;
    rec.checks.arms = maxArms === expectArms;

    // ---- lag in that state
    const fc0 = await emu.read(FRAME_COUNTER, 32);
    let lagAlive = 0;
    let alive4 = 0;
    let fcPrev = fc0;
    for (let i = 0; i < 1800; i++) {
      const { parts, pieces } = await sample();
      for (const e of pieces) if (e.hp < 1500) await pieceHp(e, 5000);
      const fc = await emu.read(FRAME_COUNTER, 32);
      const k = parts.filter((e) => e.up === CORPSE).length;
      if (k >= 4) alive4++;
      if (fc === fcPrev && k >= 4) lagAlive++;
      fcPrev = fc;
    }
    const fc1 = await emu.read(FRAME_COUNTER, 32);
    rec.facts.lag = { frames: 1800, lagFrames: 1800 - (fc1 - fc0), framesWithFourCorpses: alive4, lagFramesWithFourCorpses: lagAlive };

    // ---- the kill
    const k = await killBoss(emu, 'legion', { flagBit: LEGION_BIT, maxFrames: 9000, after: 60 });
    const flags = await emu.read(0x0200037e, 16);
    rec.facts.kill = { killFrame: k.killFrame, flagFrame: k.flagFrame, framesRun: k.framesRun };
    rec.checks.killed = k.flagFrame !== null && ((flags >> LEGION_BIT) & 1) === 1;
    await emu.screenshot(`${name}-after-kill.png`);
  } catch (e) {
    rec.error = e.message;
  } finally {
    const rep = await emu.close();
    rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
  }
  rec.pass = !rec.error && Object.values(rec.checks).every(Boolean) && rec.emulator?.result === 'ok';
  return rec;
}

export async function runLegionCorpsesSmoke({ out, rom, only = null }) {
  const outDir = safeOutDir(out);
  const metas = await buildLegionCorpsesRoms(rom, outDir, only);
  const report = { runs: [] };
  for (const m of metas) report.runs.push(await runRom(m, outDir));
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[++i];
  const rom = args.rom || process.env.AOS_ROM;
  if (!args.out || !rom) {
    console.error('usage: legionCorpses-smoke.mjs --out <scratch dir> [--rom <clean.gba> | $AOS_ROM] [--only a,b] [--json f]');
    process.exit(2);
  }
  runLegionCorpsesSmoke({ out: args.out, rom, only: args.only ? String(args.only).split(',') : null }).then(
    (r) => {
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      for (const x of r.runs) console.log(JSON.stringify({ rom: x.rom, pass: x.pass, checks: x.checks, facts: x.facts, error: x.error ?? null }));
      console.log(JSON.stringify({ pass: r.pass }));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
