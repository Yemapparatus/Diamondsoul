#!/usr/bin/env node
// tools/emu/scripts/curseDamage-smoke.mjs - DiamondSoul "Curse damage" in the window-free emulator (docs/DIAMONDSOUL.md
// section "Curse damage"; RE: docs/re/diamond/stats-and-weapons.md E).
//
// Builds its ROMs through the project's own code (vanilla + gym with the mod off, the game's 25 %; vanilla + gym + the
// mod at each percentage of PERCENTS), then gives EVERY weapon record (0x08505D3C + w * 28, +0x10) the Curse element
// alone in the written test ROMs (harness only, never in a product ROM): whatever weapon the gym hands Soma then hits
// as a Curse attack, and with Curse alone the other weakness and resistance factors of CalcDamageToEnemy stay out.
// Per ROM, from a new-game savestate: god mode, mailbox gym to Manticore (weak to Curse in the game, defence 24),
// through the door into the fight, then a bot walks to him and attacks (B) until his HP first drops. Checked:
//   same     the first hit lands on the same frame with the same HP before it on every ROM (the ROMs differ only in
//            DiamondSoul's ranges, which nothing runs before that hit)
//   exact    one raw hit value explains every ROM's HP drop: drop = max(1, ((256 - def) * (raw + bonus - def / 2)) >> 8)
//            (the end of CalcDamageToEnemy, 0x0806BA1E-0x0806BA36) with bonus = HP * percent / 100 (the game: HP >> 2)
//   order    a larger percentage takes more HP
//
//   node tools/emu/scripts/curseDamage-smoke.mjs --out <scratch dir> [--rom <clean.gba>] [--json f]
// ROMs and screenshots go to --out (never into the project).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { newGameToControl, inControl } from './aos-flow.mjs';
import { loadProject } from './gym-roms.mjs';
import { ENEMY_IDS, ENTITY, ROOM_SLOT0, buildTestRoms, enterFight, entitiesOf, gymTo, safeOutDir, step } from './roomEffects-lib.mjs';

const WEAPONS = 0x08505d3c;
const WEAPON_SIZE = 28;
const WEAPON_COUNT = 0x3b;
const WEAPON_ELEMENTS = 0x10;
const CURSE = 0x80;
const GBA = 0x08000000;
/** The mod's percentages; 25 without the mod is the game's code. */
export const PERCENTS = [1, 10, 40, 50];
const VANILLA = 25;

/** What one Curse hit adds against `hp` current HP (curse.asm cd_bonus; the game at 25). */
export const curseBonus = (hp, percent) => (hp < 0 ? hp >> 2 : Math.trunc((hp * percent) / 100));
/** The end of CalcDamageToEnemy: the defence step and the minimum of 1. */
export const finalDamage = (raw, def) => Math.max(1, ((256 - def) * (raw - (def >> 1))) >> 8);

/** Every weapon record gets the Curse element alone (the written test ROM only). */
function curseWeapons(file) {
  const rom = fs.readFileSync(file);
  for (let w = 0; w < WEAPON_COUNT; w++) rom.writeUInt16LE(CURSE, WEAPONS - GBA + w * WEAPON_SIZE + WEAPON_ELEMENTS);
  fs.writeFileSync(file, rom);
}

export async function buildCurseDamageRoms(cleanRom, outDir) {
  const p = await loadProject();
  try {
    const { core } = p;
    const builds = [null, ...PERCENTS].map((percent) => {
      let d = core.setDiamondParam(core.setDiamondModEnabled({ enabled: true }, 'gym', true), 'gym', 'god', true);
      if (percent !== null) d = core.setDiamondParam(core.setDiamondModEnabled(d, 'curseDamage', true), 'curseDamage', 'percent', percent);
      return { name: percent === null ? 'curse-game25' : `curse-${percent}`, base: 'vanilla', seed: 424242, settings: d };
    });
    const metas = await buildTestRoms(p, cleanRom, outDir, builds);
    return metas.map((m, i) => {
      curseWeapons(m.file);
      return { ...m, percent: [null, ...PERCENTS][i] ?? VANILLA, mod: i > 0 };
    });
  } finally {
    await p.close();
  }
}

/** From the gym to Manticore's first HP drop. Returns the frame (from the fight's start), his HP before and after, his defence. */
async function firstHit(meta, outDir) {
  const emu = await AosEmu.start({ rom: meta.file, outDir });
  const rec = { rom: meta.name, percent: meta.percent };
  try {
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${meta.name}-control.state`);
    const g = await gymTo(emu, `${meta.name}-control.state`, 'manticore', meta);
    const f = await enterFight(emu, g, 'manticore');
    if (!f.fight) throw new Error('the fight did not start');
    let prev = null;
    let bx = null;
    for (let n = 0; n < 3600; n++) {
      const st = emu.lastStatus.aos;
      let keys = 'none';
      if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
      else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
      else {
        const px = st.player.x;
        const dir = bx == null ? null : bx < px ? 'LEFT' : 'RIGHT';
        const k = [];
        if (dir && (Math.abs(bx - px) > 36 || n % 30 < 4)) k.push(dir);
        if (n % 14 < 3) k.push('B');
        keys = k.length ? k.join('+') : 'none';
      }
      const s = await step(emu, keys, { slots: true });
      const him = entitiesOf(s.slots, ENEMY_IDS.manticore).filter((e) => e.hp > 0 || prev?.slot === e.slot);
      const cur = him[0] ?? null;
      if (cur) bx = cur.x;
      if (prev && cur && cur.slot === prev.slot && cur.hp < prev.hp) {
        const o = cur.addr - ROOM_SLOT0;
        rec.frame = n;
        rec.hpBefore = prev.hp;
        rec.hpAfter = cur.hp;
        rec.drop = prev.hp - cur.hp;
        rec.def = s.slots[o + 0x3d];
        rec.weakness = s.slots.readUInt16LE(o + 0x38); // the weakness hit flags the game records (+0x38)
        await emu.screenshot(`${meta.name}-first-hit.png`);
        break;
      }
      prev = cur;
    }
    if (rec.drop === undefined) throw new Error('no hit on Manticore within 3600 frames');
  } catch (e) {
    rec.error = e.message;
  } finally {
    const rep = await emu.close();
    rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
  }
  return rec;
}

export async function runCurseDamageSmoke({ out, rom }) {
  const outDir = safeOutDir(out);
  const metas = await buildCurseDamageRoms(rom, outDir);
  const runs = [];
  for (const m of metas) runs.push(await firstHit(m, outDir));
  const ok = runs.filter((r) => !r.error && r.emulator?.result === 'ok');
  const base = runs[0];
  const checks = {};
  checks.allRan = ok.length === runs.length;
  checks.same = checks.allRan && runs.every((r) => r.frame === base.frame && r.hpBefore === base.hpBefore && r.def === base.def);
  // the raw hit values that explain the game's drop, then the one that explains every ROM's
  const raws = [];
  if (checks.same) {
    for (let raw = 0; raw < 8192; raw++) {
      if (runs.every((r) => finalDamage(raw + curseBonus(base.hpBefore, r.percent), r.def) === r.drop)) raws.push(raw);
    }
  }
  checks.exact = raws.length > 0;
  const byPercent = [...runs].sort((a, b) => a.percent - b.percent);
  checks.order = checks.allRan && byPercent.every((r, i) => i === 0 || r.drop > byPercent[i - 1].drop);
  const facts = {
    hpBefore: base?.hpBefore,
    def: base?.def,
    frame: base?.frame,
    raw: raws.length ? (raws.length === 1 ? raws[0] : `${raws[0]}..${raws[raws.length - 1]}`) : null,
    drops: Object.fromEntries(runs.map((r) => [`${r.percent}%${r.rom === 'curse-game25' ? ' (game)' : ''}`, r.drop])),
    bonuses: Object.fromEntries(runs.map((r) => [`${r.percent}%`, base?.hpBefore === undefined ? null : curseBonus(base.hpBefore, r.percent)])),
  };
  return { pass: Object.values(checks).every(Boolean), checks, facts, runs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[++i];
  const rom = args.rom || process.env.AOS_ROM;
  if (!args.out || !rom) {
    console.error('usage: curseDamage-smoke.mjs --out <scratch dir> [--rom <clean.gba> | $AOS_ROM] [--json f]');
    process.exit(2);
  }
  runCurseDamageSmoke({ out: args.out, rom }).then(
    (r) => {
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      for (const x of r.runs) console.log(JSON.stringify({ rom: x.rom, percent: x.percent, frame: x.frame, hpBefore: x.hpBefore, drop: x.drop, def: x.def, weakness: x.weakness, error: x.error ?? null }));
      console.log(JSON.stringify({ pass: r.pass, checks: r.checks, facts: r.facts }));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e);
      process.exitCode = 1;
    },
  );
}
