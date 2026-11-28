#!/usr/bin/env node
// tools/emu/scripts/deathPhase2Sickles-smoke.mjs - DiamondSoul "Death phase 2: sickles" in the window-free emulator
// (docs/DIAMONDSOUL.md section "Death's second form"; RE: docs/re/diamond/bosses.md 6.2).
//
// Builds its ROMs through the project's own code (vanilla + gym + Hard-mode Death as the baseline; the same with the
// mod at 128 / 64 / 32 frames; (with Death phase 2: double until 2026-10-22, when it was retired); the DiamondSoul ruleset's base, seed 424242, Kaizo Graham
// off, with the mod) and per ROM, from a new-game savestate, god mode, mailbox gym to Death (mid loadout):
//   phase 1   600 frames of his first form: its sickles are the game's (animation mode 2, his graphics' slot)
//   phase 2   his first-form body at 1 HP and a bot hitting it; then 3600 frames of the second form with the bot (his HP
//             held above 800): every sickle born there is read on the frame it appears and every 4 frames after:
//             animation mode 0 and its sprite record on the module's sickle-tile slot; how many came against the rate;
//             how long they lived and how many flew (state 2); every flying sickle's OAM tile inside that slot's 16x4
//             tiles; every 16 frames, when his frame needs a swap page, the first tile row of his swap sub-slot in VRAM
//             against that page in the ROM (also on the baseline, where nothing changes); lag frames (reported)
//   kill      mailbox bossHp 1 and the attack bot until BossFlags bit 1: no sickle flies 90 frames into his death
//   novram    (one extra run on the 64 build) OBJ slots 12 and 13 marked used before the second form: no sickle there,
//             status "no free OBJ slot", no crash
//   node tools/emu/scripts/deathPhase2Sickles-smoke.mjs --out <scratch dir> [--rom <clean.gba>] [--only a,b] [--json f]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { newGameToControl, inControl } from './aos-flow.mjs';
import { loadProject } from './gym-roms.mjs';
import { ENTITY, ROOM_SLOT0, ROOM_SLOTS, buildTestRoms, enterFight, gymTo, killBoss, safeOutDir, step } from './roomEffects-lib.mjs';

export const SK = Object.freeze({
  ram: 0x0203f73c, // DP_SK_RAM: count, slot, status, made
  status: ['none', 'tiles loaded, sickles coming', 'no free OBJ slot for the tiles', 'a sickle was refused'],
  sickle: 0x080bdaf1,
  body: 0x080bf5fd,
  robe: 0x080bd359,
  gfx: 0x08119498,
  sprite: 0x08249c48,
  slotTable: 0x02012ff0,
  spriteRecords: 0x02010170,
});
const EW = 0x020004e4;
const FC = 0x02000000;
const DEATH_BIT = 1;

/** ROM builds: [name, base, rate or null (mod off), extra mods]. */
const BUILDS = [
  ['vanilla-hard', 'vanilla', null, []],
  ['vanilla-s128', 'vanilla', '128', []],
  ['vanilla-s64', 'vanilla', '64', []],
  ['vanilla-s32', 'vanilla', '32', []],
  ['ruleset-s64', 'DiamondSoul', '64', []],
  ['ruleset-s128', 'DiamondSoul', '128', []], // the ruleset's own rate since 2026-11-06
];

export async function buildSickleRoms(cleanRom, outDir, only = null) {
  const p = await loadProject();
  try {
    const { core } = p;
    const picked = BUILDS.filter(([n]) => !only || only.includes(n) || only.includes(`${n}:novram`));
    const builds = picked.map(([name, base, rate, extra]) => {
      let d = base === 'vanilla' ? { enabled: true } : core.applyCombinedPreset('DiamondSoul').diamond;
      d = core.setDiamondParam(core.setDiamondModEnabled(d, 'gym', true), 'gym', 'god', true);
      if (base !== 'vanilla') d = core.setDiamondModEnabled(d, 'kaizoGraham', false);
      d = core.setDiamondModEnabled(d, 'deathSickles', true);
      if (rate) d = core.setDiamondParam(core.setDiamondModEnabled(d, 'deathPhase2Sickles', true), 'deathPhase2Sickles', 'rate', rate);
      for (const m of extra) d = core.setDiamondModEnabled(d, m, true);
      return { name, base, seed: 424242, settings: d };
    });
    const metas = await buildTestRoms(p, cleanRom, outDir, builds);
    return metas.map((m, i) => ({ ...m, rate: picked[i][2] ? Number(picked[i][2]) : null, double: picked[i][3].includes('deathPhase2Double') }));
  } finally {
    await p.close();
  }
}

function entities(buf) {
  const out = [];
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    const up = buf.readUInt32LE(o);
    if (up) out.push({ slot: 0x1b + i, up, id: buf[o + 0x36], st: buf[o + 0x0a], hp: buf.readInt16LE(o + 0x34), x: buf.readInt16LE(o + 0x42), y: buf.readInt16LE(o + 0x46), mode: buf[o + 0x5b], spr: buf[o + 0x64], fr: buf[o + 0x65], p14: buf.readUInt16LE(o + 0x14) });
  }
  return out;
}

async function runRom(meta, rom, outDir, { novram = false } = {}) {
  const R = fs.readFileSync(meta.file);
  const at = (a) => a - 0x08000000;
  const table = R.readUInt32LE(at(SK.sprite + 4));
  const pageOf = (f) => { const fr = table + f * 16; const n = R[at(fr + 5)], pp = R.readUInt32LE(at(fr + 12)); for (let k = 0; k < n; k++) { const pg = R[at(pp + k * 12 + 9)]; if (pg) return pg; } return 0; };
  const pageData = (p) => R.subarray(at(R.readUInt32LE(at(SK.gfx + 4 + p * 4)) + 4), at(R.readUInt32LE(at(SK.gfx + 4 + p * 4)) + 4) + 512);
  const name = meta.name + (novram ? ':novram' : '');
  const emu = await AosEmu.start({ rom: meta.file, outDir });
  const rec = { rom: name, rate: meta.rate, double: meta.double, checks: {}, facts: {} };
  try {
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${meta.name}-control.state`);
    const g = await gymTo(emu, `${meta.name}-control.state`, 'death', meta);
    const f = await enterFight(emu, g, 'death');
    if (!f.fight) throw new Error('the fight did not start');
    let n = 0, bx = null;
    const bot = () => {
      const st = emu.lastStatus?.aos;
      if (!st) return 'none';
      if (st.menuState === 6) return n % 20 < 4 ? 'B' : 'none';
      if (!inControl(st)) return n % 12 < 2 ? 'A' : 'none';
      const px = st.player.x, k = [];
      if (bx != null && (Math.abs(bx - px) > 36 || n % 30 < 4)) k.push(bx < px ? 'LEFT' : 'RIGHT');
      if (n % 14 < 3) k.push('B');
      if (n % 96 >= 64 && n % 96 < 76) k.push('A');
      return k.length ? k.join('+') : 'none';
    };
    const sample = async (keys) => { const s = await step(emu, keys, { slots: true }); n++; return { s, es: entities(s.slots) }; };
    // ---- phase 1: the game's sickles
    const p1 = { seen: 0, mode2: 0 };
    const seen1 = new Set();
    for (let i = 0; i < 600; i++) {
      const { es } = await sample('none');
      for (const e of es.filter((x) => x.up === SK.sickle)) if (!seen1.has(e.slot) && e.st >= 1) { seen1.add(e.slot); p1.seen++; if (e.mode === 2) p1.mode2++; }
      for (const s of [...seen1]) if (!es.some((e) => e.slot === s && e.up === SK.sickle)) seen1.delete(s);
    }
    rec.facts.phase1 = p1;
    rec.checks.phase1Game = p1.seen > 0 && p1.mode2 === p1.seen;
    // ---- to the second form
    let reached = null;
    for (let i = 0; i < 6000 && reached === null; i++) {
      const { es } = await sample(bot());
      const robe = es.find((e) => e.up === SK.robe);
      const body = es.find((e) => e.up === SK.body && e.id === 0x6b);
      if (robe && robe.hp > 1) await emu.write(EW + robe.slot * ENTITY + 0x34, 16, 1);
      bx = (robe ?? body)?.x ?? null;
      if (novram && body && body.st === 2) { await emu.write(SK.slotTable + 12 * 8, 8, 1); await emu.write(SK.slotTable + 13 * 8, 8, 1); }
      if (body && body.st >= 3 && body.st <= 6) reached = i;
    }
    if (reached === null) throw new Error('no second form');
    // ---- second form
    const born = new Map(); // slot -> { at, flew, modeOk, recOk }
    const lives = [];
    let spawned = 0, modeBad = 0, recBad = 0, flyFrames = 0, oamChecked = 0, oamBad = 0, pageChecked = 0, pageBad = 0, maxAlive = 0, maxRoom = 0, lag = 0;
    let fcPrev = await emu.read(FC, 32);
    const frames = 3600;
    let skSlot = null;
    for (let i = 0; i < frames; i++) {
      const { es } = await sample(bot());
      const bodies = es.filter((e) => e.up === SK.body && e.id === 0x6b);
      for (const b of bodies) if (b.hp > 0 && b.hp < 800) await emu.write(EW + b.slot * ENTITY + 0x34, 16, 2444);
      bx = bodies[0]?.x ?? null;
      const fc = await emu.read(FC, 32);
      if (fc === fcPrev) lag++;
      fcPrev = fc;
      const sk = es.filter((e) => e.up === SK.sickle);
      maxAlive = Math.max(maxAlive, sk.length);
      maxRoom = Math.max(maxRoom, es.length);
      if (skSlot === null) { const r = await emu.readBytes(SK.ram, 4); if (r[1] !== 0xff && r[2] === 1) skSlot = r[1]; }
      for (const e of sk) {
        let b = born.get(e.slot);
        if (!b) {
          born.set(e.slot, (b = { at: i, flew: false }));
          spawned++;
          if (e.mode !== 0) modeBad++;
          const vs = e.spr <= 0xef ? await emu.read(SK.spriteRecords + e.spr * 16 + 8, 32) : -1;
          if (skSlot !== null && vs !== skSlot) recBad++;
        }
        if (e.st === 2) { b.flew = true; flyFrames++; }
      }
      for (const [sl, b] of born) if (!sk.some((e) => e.slot === sl)) { lives.push({ life: i - b.at, flew: b.flew }); born.delete(sl); }
      if (i % 4 === 0 && skSlot !== null) {
        const fly = sk.filter((e) => e.st === 2 && e.x > 8 && e.x < 232 && e.y > 8 && e.y < 152);
        if (fly.length) {
          const base = (await emu.read(SK.slotTable + skSlot * 8 + 4, 16)) >>> 0;
          const oam = await emu.readBytes(0x07000000, 1024);
          for (const e of fly) {
            let best = null;
            for (let k = 0; k < 128; k++) {
              const a0 = oam.readUInt16LE(k * 8), a1 = oam.readUInt16LE(k * 8 + 2), a2 = oam.readUInt16LE(k * 8 + 4);
              if (!(a0 & 0x100)) continue; // affine sprites only
              if ((a0 & 0xc200) !== 0 || (a1 & 0xc000) !== 0x4000) continue; // 16x16 square, not double size: a sickle's shape
              const oy = a0 & 0xff, ox = a1 & 0x1ff;
              if (Math.abs(ox + 8 - e.x) <= 2 && Math.abs(oy + 8 - e.y) <= 2) { best = a2 & 0x3ff; break; }
            }
            if (best === null) continue;
            oamChecked++;
            const rel = best - base;
            const row = Math.floor(rel / 32), col = rel - row * 32;
            if (rel < 0 || row > 3 || col > 15) {
              oamBad++;
              (rec.facts.oamBadSamples ??= []).length < 5 && rec.facts.oamBadSamples.push({ frame: i, x: e.x, y: e.y, st: e.st, fr: e.fr, tile: best, base });
            }
          }
        }
      }
      if (i % 16 === 0 && bodies.length === 1) {
        const p = pageOf(bodies[0].fr);
        if (p) {
          pageChecked++;
          const vram = await emu.readBytes(0x06014000, 512); // slot 8 (his swap sub-slot), tile row 0
          if (!vram.equals(pageData(p))) pageBad++;
        }
      }
    }
    const lifeSorted = lives.map((l) => l.life).sort((a, b) => a - b);
    const ram = await emu.readBytes(SK.ram, 4);
    rec.facts.phase2 = {
      spawned, expected: meta.rate ? Math.floor(frames / meta.rate) * (meta.double ? 2 : 1) : 0, status: SK.status[ram[2]] ?? ram[2], tileSlot: ram[1], made: ram[3],
      lifeMedian: lifeSorted.length ? lifeSorted[Math.floor(lifeSorted.length / 2)] : null, flew: lives.filter((l) => l.flew).length, died: lives.length,
      flyFrames, maxAlive, maxRoom, oamChecked, oamBad, pageChecked, pageBad, lag,
    };
    const ph = rec.facts.phase2;
    if (!meta.rate) {
      rec.checks.noSicklesInForm2 = spawned === 0;
    } else if (novram) {
      rec.checks.novramNoSickles = spawned === 0 && ram[2] === 2;
    } else {
      // the count: within one spawn of the rate per Death (a few frames in hit-stop or with the gate shut do not count)
      rec.checks.rate = spawned >= ph.expected * 0.9 && spawned <= ph.expected + (meta.double ? 2 : 1);
      rec.checks.switched = modeBad === 0 && recBad === 0 && skSlot !== null;
      // the bot's swings break some while they still fade in (state 1), as in his first form: at least half fly
      rec.checks.fly = ph.died > 0 && ph.flew >= ph.died * 0.5 && ph.lifeMedian >= 40;
      rec.checks.ownTiles = oamChecked >= 20 && oamBad === 0;
    }
    rec.facts.pageCheckNote = 'his swap sub-slot against his frame page, every 16 frames (also off on the baseline)';
    // ---- the kill
    const k = await killBoss(emu, 'death', { flagBit: DEATH_BIT, maxFrames: 9000, after: 90 });
    const { es } = await sample('none');
    rec.facts.kill = { flagFrame: k.flagFrame, sicklesAfter: es.filter((e) => e.up === SK.sickle && (e.st === 1 || e.st === 2)).length };
    rec.checks.killed = k.flagFrame !== null && ((await emu.read(0x0200037e, 16)) >> DEATH_BIT) & 1;
    rec.checks.killed = !!rec.checks.killed;
    rec.checks.sicklesBreak = rec.facts.kill.sicklesAfter === 0;
    await emu.screenshot(`${name.replace(':', '-')}-end.png`);
  } catch (e) {
    rec.error = e.message;
  } finally {
    const rep = await emu.close();
    rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
  }
  rec.pass = !rec.error && Object.values(rec.checks).every(Boolean) && rec.emulator?.result === 'ok';
  return rec;
}

export async function runSickleSmoke({ out, rom, only = null }) {
  const outDir = safeOutDir(out);
  const metas = await buildSickleRoms(rom, outDir, only);
  const report = { runs: [] };
  for (const m of metas) {
    if (!only || only.includes(m.name)) report.runs.push(await runRom(m, rom, outDir));
    if (m.name === 'vanilla-s64' && (!only || only.includes('vanilla-s64:novram'))) report.runs.push(await runRom(m, rom, outDir, { novram: true }));
  }
  // his page: the sickle builds may not be worse than the baseline
  const base = report.runs.find((r) => r.rom === 'vanilla-hard')?.facts?.phase2;
  for (const r of report.runs) {
    const p = r.facts?.phase2;
    if (!base || !p || r.rom === 'vanilla-hard' || r.double) continue;
    const rate = (x) => (x.pageChecked ? x.pageBad / x.pageChecked : 0);
    r.checks.hisPage = rate(p) <= rate(base) + 0.05;
    r.pass = r.pass && r.checks.hisPage;
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[++i];
  const rom = args.rom || process.env.AOS_ROM;
  if (!args.out || !rom) {
    console.error('usage: deathPhase2Sickles-smoke.mjs --out <scratch dir> [--rom <clean.gba> | $AOS_ROM] [--only a,b] [--json f]');
    process.exit(2);
  }
  runSickleSmoke({ out: args.out, rom, only: args.only ? String(args.only).split(',') : null }).then(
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
