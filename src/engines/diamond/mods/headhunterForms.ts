// Headhunter: all forms at once (mod headhunterForms, link code 31). EXPERIMENTAL. Design: docs/DIAMONDSOUL-DESIGN.md
// 3.17, research docs/re/diamond/bosses.md 5.4. Module headhunterForms (src-asm/diamond/headhunterForms/headhunter_forms.asm;
// slot 0x087BF000, RAM 0x0203F2F0 and 0x0203F6E0 (the unit multiplexer), no frame hook; sites hhfIntro 0x08081FD8, hhfBar 0x08083AE2 and hhfPage
// 0x0803EFE2 with trampolines 0x08107538 / 0x08107540 / 0x08107530, and Double Headhunter's gate sites Create_BossOrb 0x080D6EFA and SpawnSoulForBoss
// 0x080D730A with their trampolines 0x081075A0 / 0x081075A8; the two mods are never on together). Our own code.
// Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
//   * the forms: Headhunter fights in three forms (the lady, the flying hag, the lizard; entity +0x18 = 1, 2, 3); at
//     the end of a form's HP her damage handler refills it and starts the next form, and only the last form dies.
//     Right after her intro two copies (enemy 0x6A, var A 1, uids 0x3D and 0x3E) appear at the first spots clear of
//     Soma and start the change into forms 3 and 2 at once, as her damage handler starts it (seen in the emulator), so
//     the three forms fight together. The head helpers of the forms a copy skips are deleted at once (each helper bumps
//     its Headhunter's substate when her form comes; a skipped form's helper froze the hag in the first play-test).
//     Each Headhunter has the same share of her HP (100 % by default; the original is cut to it too) and a single bar:
//     at its end she dies instead of changing form. Graphics and palettes are shared: her paged graphics keep one swap
//     page in VRAM (4 units of 2 KiB), the hag's sprites need page 1 and the lizard's page 2, so a unit multiplexer
//     gives each unit the page its sprites need and lets two pages that want one unit take turns frame by frame (a
//     30 Hz flicker of those sprites; the site owner's choice of 2026-11-07) instead of drawing from the other page's
//     tiles; the game's own whole-page loads of her slot wait while it runs (site hhfPage);
//   * one orb, one soul, EXP once: the last one up dies the vanilla way (her EXP); one that dies while another is still
//     up gives no EXP, and Create_BossOrb / SpawnSoulForBoss hold her reward back (with the shelf of heads and her
//     event bit restored), so the fight bit, BossFlags, the doors, the QoL gear reset and Fuse's BossLevels all wait for
//     the last death. Without a copy (Julius mode, or both refused) her fight is vanilla.
// Patch time (here): reads her enemy-table entry (functions checked, HP as Fuse left it), writes the option block, the
// five BLs and five trampolines (their EXPECT is checked by the engine) and the spoiler line. Nothing is rolled.

import type { Bytes } from '../../types';
import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';
import { ENEMY_RECORD, ENEMY_TABLE, HEADHUNTER } from './doubleHeadhunter';

const GBA = 0x08000000;

/** Byte offsets of hhf_opts (keep equal to HFO_* of headhunter_forms.asm). */
export const HF_OPT = { flags: 0x00, pct: 0x01, formHp: 0x02, maxHp: 0x04, y: 0x06, update: 0x08, spots: 0x0c, clear: 0x14, nSpots: 0x15, hold: 0x16, size: 0x18 } as const;
/** HFF_*. */
export const HF_FLAG = { on: 0x01 } as const;
/** The module's RAM block (HFR_* of headhunter_forms.asm), for the emulator scripts and tests. */
export const HF_RAM = {
  base: 0x0203f2f0,
  status: 0x00,
  snap: 0x01,
  fights: 0x02,
  placed: 0x03,
  copy2: 0x04,
  copy3: 0x08,
  bars: 0x0c,
  noExp: 0x0d,
  held: 0x0e,
  passed: 0x0f,
  size: 0x10,
} as const;
/**
 * The unit multiplexer's RAM block (HFM_* of headhunter_forms.asm, DS_RAM_HEADHUNTERFORMS_1). A unit mask has bit
 * 4p+u for unit u (0-3) of swap page p (1-3).
 */
export const HF_MUX = {
  base: 0x0203f6e0,
  frame: 0x00,
  on: 0x04,
  vslot: 0x05,
  turn: 0x06,
  off: 0x07,
  conflicts: 0x08,
  hidden: 0x0a,
  loads: 0x0c,
  wraps: 0x0e,
  acc: 0x10,
  holds: 0x12,
  unit: 0x14,
  rec: 0x18,
  held: 0x1c,
  game: 0x1e,
  size: 0x20,
} as const;
/** Her paged graphics and the vanilla functions the multiplexer uses (headhunter_forms.asm header "GRAPHICS"). */
export const HH_GFX = { entry: 0x08118f00, spriteDraw: 0x0803b9d1, queuePage: 0x0803aa21, unitTile: 0x0803d8b5, queueCopy: 0x080016d1 } as const;
/** Her head helpers (one per form; built by her create): update, the parent and type fields. */
export const HH_HELPER = { update: 0x08083fd1, parent: 0x14, type: 0x20 } as const;
/** HFST_* (HF_RAM.status). */
export const HF_STATUS = ['none', 'all forms up', 'one copy refused', 'vanilla forms'] as const;
/** The copies' spawn uids (records DS_RAM_CORE_2 + 0x18 and + 0x0C). */
export const HF_UIDS = { form2: 0x3e, form3: 0x3d } as const;
/** Her form byte (entity +0x18) and the substates her damage handler starts at the end of forms 1 and 2. */
export const HH_FORMS = { lady: 1, hag: 2, last: 3 } as const;
export const HH_FORM_SUBSTATES = { toHag: 6, toLast: 20 } as const;
/** The vanilla sites and trampolines the module writes. */
export const HF_SITES = {
  intro: 0x08081fd8,
  bar: 0x08083ae2,
  page: 0x0803efe2,
  introTramp: 0x08107538,
  barTramp: 0x08107540,
  pageTramp: 0x08107530,
  orb: 0x080d6efa,
  soul: 0x080d730a,
  orbTramp: 0x081075a0,
  soulTramp: 0x081075a8,
} as const;
/** Where the damage handler goes on with her death after EnemyCheckDrops (a death without EXP). */
export const HH_DEATH_NO_EXP = 0x08083ba6;

/**
 * Fixed tuning (not registry parameters): the copies' spots (room x; form 3 takes the first one clear of Soma, form 2
 * the next), y and clearance. The spots lie 64 px or more apart, so wherever Soma stands two of them are clear of him and
 * of each other. After her intro Soma stands at x 213 (in from the left: 368 and 144) or 298 (from the right: 368 and
 * 208); she stands at 304.
 */
export const HF_TUNING = { y: 192, spots: [368, 208, 144, 272], clear: 64 } as const;

/** The `flicker` parameter: frames a page keeps its turn (HFO_HOLD). */
export const HF_FLICKER = { everyFrame: 1, everyOtherFrame: 2 } as const;
export type HfFlicker = keyof typeof HF_FLICKER;

export interface HeadhunterFormsOptions {
  hpPercent: number;
  maxHp: number;
  update: number;
  /** Default 'everyFrame'. */
  flicker?: HfFlicker;
}

const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
const rd32 = (rom: Bytes, a: number) => (rd16(rom, a) | (rd16(rom, a + 2) << 16)) >>> 0;

/** Her enemy-table entry in a ROM (Fuse's stat randomizer may change her HP; changed functions are refused). */
export function readHeadhunterForms(rom: Bytes): { hp: number; update: number } {
  const e = ENEMY_TABLE + HEADHUNTER.id * ENEMY_RECORD;
  if (e + ENEMY_RECORD - GBA > rom.length || rd32(rom, e) !== HEADHUNTER.create || rd32(rom, e + 4) !== HEADHUNTER.update) {
    throw new DiamondError(
      'MOD_PRECHECK',
      'Headhunter: all forms at once: Headhunter (enemy 0x6A) no longer has her original create / update functions in this ROM; an IPS patch or another tool changed her.',
      'headhunterForms',
      e,
    );
  }
  return { hp: rd16(rom, e + 0x0c), update: HEADHUNTER.update };
}

const pctOf = (pct: number) => Math.max(1, Math.min(100, Math.round(pct)));
/** Each Headhunter's HP: her share of Headhunter's HP in this ROM, at least 1. */
export const hfFormHp = (maxHp: number, pct: number): number => Math.max(1, Math.floor((maxHp * pctOf(pct)) / 100));

/** The 0x18-byte option block hhf_opts. */
export function hfOptionBlock(o: HeadhunterFormsOptions, t: typeof HF_TUNING = HF_TUNING): Uint8Array {
  const b = new Uint8Array(HF_OPT.size);
  const dv = new DataView(b.buffer);
  b[HF_OPT.flags] = HF_FLAG.on;
  b[HF_OPT.pct] = pctOf(o.hpPercent);
  dv.setUint16(HF_OPT.formHp, hfFormHp(o.maxHp, o.hpPercent), true);
  dv.setUint16(HF_OPT.maxHp, Math.min(0xffff, o.maxHp), true);
  dv.setInt16(HF_OPT.y, t.y, true);
  dv.setUint32(HF_OPT.update, o.update >>> 0, true);
  t.spots.forEach((x, i) => dv.setInt16(HF_OPT.spots + 2 * i, x, true));
  b[HF_OPT.clear] = t.clear;
  b[HF_OPT.nSpots] = t.spots.length;
  b[HF_OPT.hold] = HF_FLICKER[o.flicker ?? 'everyFrame'];
  return b;
}

/** The spoiler line (nothing is rolled: the mod has no random part). */
export function hfSpoiler(o: HeadhunterFormsOptions): string {
  return (
    `Headhunter: all forms at once (experimental): right after her intro two more Headhunters appear and turn into her second and third form; ` +
    `all three fight at once with ${pctOf(o.hpPercent)}% of her HP (${hfFormHp(o.maxHp, o.hpPercent)} of ${o.maxHp}) and one bar each (no form change); ` +
    `where the hag's and the lizard's graphics cannot be shown together they take turns ${(o.flicker ?? 'everyFrame') === 'everyFrame' ? 'every frame' : 'every second frame'}; ` +
    'EXP from the last one only; one orb and one soul, after all three are dead; nothing is rolled'
  );
}

export const headhunterForms: DsModImpl = {
  id: 'headhunterForms',
  implemented: true,
  apply(api) {
    const h = readHeadhunterForms(api.rom);
    const flicker: HfFlicker = String(api.params.flicker) in HF_FLICKER ? (api.params.flicker as HfFlicker) : 'everyFrame';
    const o: HeadhunterFormsOptions = { hpPercent: pctOf(Number(api.params.hpPercent ?? 100)), maxHp: h.hp, update: h.update, flicker };
    api.writeAt('headhunterForms', 'hhf_opts', 0, hfOptionBlock(o));
    // a BL at each of the five vanilla sites to its trampoline (EXPECT checked by the engine)
    for (const k of ['introcall', 'introtramp', 'barcall', 'bartramp', 'pagecall', 'pagetramp', 'orbcall', 'orbtramp', 'soulcall', 'soultramp']) api.writeTemplate('headhunterForms', `hhf_${k}`);
    api.spoiler(hfSpoiler(o));
  },
};
