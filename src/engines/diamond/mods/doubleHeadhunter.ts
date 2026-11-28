// Double Headhunter (DiamondSoul list item 8, "Double Headhunter?"). EXPERIMENTAL. Design:
// docs/DIAMONDSOUL-DESIGN.md 3.11, research docs/re/diamond/bosses.md 5.1/5.2. Module doubleHeadhunter
// (src-asm/diamond/doubleHeadhunter/double_headhunter.asm; slot 0x087B6000, RAM 0x0203F260, frame hook 3, spawn
// record uid 0x3E at 0x0203F2B8; sites Create_BossOrb 0x080D6EFA and SpawnSoulForBoss 0x080D730A with trampolines
// 0x081075A0 / 0x081075A8). Our own code. Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
//   * the copy: right after Headhunter's intro (or, option, once she is below half her HP) a second Headhunter
//     (enemy 0x6A, var A 1, uid 0x3E) materialises at x 208 (or on the other side when Soma stands there) with a share
//     of her HP (100 % by default: the same HP as the first). Her own intro is skipped (no second walk-in or input
//     lock); graphics and palettes are shared.
//     Headhunter fights in forms: when a form's HP runs out her damage handler refills it from the enemy table and
//     she changes form (seen in the emulator; FUN_08083AC4). The frame hook cuts every such refill of the copy back to
//     her share, so the share holds in every form (at 100 % the refill already is her share: nothing to cut);
//   * one orb and one soul (singleReward, on by default; off is a test option): Create_BossOrb and SpawnSoulForBoss
//     return at once for Headhunter's flag bit while another Headhunter is alive or still dying, so the fight bit,
//     BossFlags, the doors, the QoL gear reset and Fuse's BossLevels all wait for the last kill. Such a held-back
//     death also puts back what her death code changed in the room just before: BG2 (the shelf of heads behind
//     her) and her "defeated" event bit (seen in the emulator: without that the shelves vanished at the first death).
// Patch time (here): reads her enemy-table entry (functions checked, HP as Fuse left it), writes the option block,
// the two BLs and trampolines (only with singleReward; their EXPECT is checked by the engine) and the spoiler line.
// Nothing is rolled.

import type { Bytes } from '../../types';
import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';

const GBA = 0x08000000;

/** Byte offsets of dh_opts (keep equal to DHO_* of double_headhunter.asm). */
export const DH_OPT = {
  flags: 0x00,
  pct: 0x01,
  x: 0x02,
  xLeft: 0x04,
  xRight: 0x06,
  y: 0x08,
  clear: 0x0a,
  warmup: 0x0b,
  update: 0x0c,
  maxHp: 0x10,
  copyHp: 0x12,
  half: 0x14,
  tries: 0x16,
  retry: 0x17,
  size: 0x18,
} as const;
/** DHF_*. */
export const DH_FLAG = { on: 0x01, gate: 0x02, below50: 0x04 } as const;
/** The module's RAM block (DHR_* of double_headhunter.asm), for the emulator scripts and tests. */
export const DH_RAM = {
  base: 0x0203f260,
  state: 0x00,
  status: 0x01,
  tries: 0x02,
  delay: 0x03,
  copy: 0x04,
  lastHp: 0x08,
  scaled: 0x0a,
  snap: 0x0b,
  held: 0x0c,
  passed: 0x0d,
  fights: 0x0e,
  size: 0x10,
} as const;
/** DHS_* (DH_RAM.state). */
export const DH_STATES = ['idle', 'wait', 'out', 'done', 'failed'] as const;
/** DHST_* (DH_RAM.status). */
export const DH_STATUS = ['none', 'fight started', 'copy spawned', 'spawn refused, retrying', 'gave up', 'copy gone'] as const;
export const DH_SPAWN_RECORD = 0x0203f2b8;
export const DH_SPAWN_UID = 0x3e;

/** Headhunter in the vanilla ROM (docs/re/diamond/bosses.md 5.2; checked against the clean ROM). */
export const HEADHUNTER = { id: 0x6a, flagBit: 4, create: 0x08081c11, update: 0x08081b11, roomRecord: { x: 304, y: 192 } } as const;
export const ENEMY_TABLE = 0x080e9644;
export const ENEMY_RECORD = 0x24;
/** Create_BossOrb / SpawnSoulForBoss gate sites and the entities they create (for the emulator scripts). */
export const DH_SITES = { orb: 0x080d6efa, soul: 0x080d730a, orbTramp: 0x081075a0, soulTramp: 0x081075a8 } as const;
export const REWARD_UPDATES = { orb: 0x080d6b0d, soul: 0x080446d5 } as const;

/** Fixed tuning (not registry parameters): the copy's spots, clearance from Soma, warm-up and retries. */
export const DH_TUNING = { x: 208, xLeft: 144, xRight: 368, y: 192, clear: 64, warmup: 30, tries: 3, retryFrames: 30 } as const;

export interface DoubleHeadhunterOptions {
  copyHpPercent: number;
  appear: 'start' | 'below50';
  singleReward: boolean;
  maxHp: number;
  update: number;
}

const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
const rd32 = (rom: Bytes, a: number) => (rd16(rom, a) | (rd16(rom, a + 2) << 16)) >>> 0;

/** Her enemy-table entry in a ROM (Fuse's stat randomizer may change her HP; changed functions are refused). */
export function readHeadhunter(rom: Bytes): { hp: number; update: number } {
  const e = ENEMY_TABLE + HEADHUNTER.id * ENEMY_RECORD;
  if (e + ENEMY_RECORD - GBA > rom.length || rd32(rom, e) !== HEADHUNTER.create || rd32(rom, e + 4) !== HEADHUNTER.update) {
    throw new DiamondError('MOD_PRECHECK', 'Double Headhunter: Headhunter (enemy 0x6A) no longer has her original create / update functions in this ROM; an IPS patch or another tool changed her.', 'doubleHeadhunter', e);
  }
  return { hp: rd16(rom, e + 0x0c), update: HEADHUNTER.update };
}

/** The copy's HP: her share of Headhunter's HP in this ROM, at least 1. */
export const dhCopyHp = (maxHp: number, pct: number): number => Math.max(1, Math.floor((maxHp * Math.max(1, Math.min(100, Math.round(pct)))) / 100));

/** The 0x18-byte option block dh_opts. */
export function dhOptionBlock(o: DoubleHeadhunterOptions, t: typeof DH_TUNING = DH_TUNING): Uint8Array {
  const b = new Uint8Array(DH_OPT.size);
  const dv = new DataView(b.buffer);
  b[DH_OPT.flags] = DH_FLAG.on | (o.singleReward ? DH_FLAG.gate : 0) | (o.appear === 'below50' ? DH_FLAG.below50 : 0);
  b[DH_OPT.pct] = Math.max(1, Math.min(100, Math.round(o.copyHpPercent)));
  dv.setInt16(DH_OPT.x, t.x, true);
  dv.setInt16(DH_OPT.xLeft, t.xLeft, true);
  dv.setInt16(DH_OPT.xRight, t.xRight, true);
  dv.setInt16(DH_OPT.y, t.y, true);
  b[DH_OPT.clear] = t.clear;
  b[DH_OPT.warmup] = t.warmup;
  dv.setUint32(DH_OPT.update, o.update >>> 0, true);
  dv.setUint16(DH_OPT.maxHp, Math.min(0xffff, o.maxHp), true);
  dv.setUint16(DH_OPT.copyHp, dhCopyHp(o.maxHp, o.copyHpPercent), true);
  dv.setUint16(DH_OPT.half, Math.max(1, Math.floor(o.maxHp / 2)), true);
  b[DH_OPT.tries] = t.tries;
  b[DH_OPT.retry] = t.retryFrames;
  return b;
}

/** The spoiler line (nothing is rolled: the mod has no random part). */
export function dhSpoiler(o: DoubleHeadhunterOptions): string {
  const when = o.appear === 'below50' ? `once the first drops below half her HP (${Math.max(1, Math.floor(o.maxHp / 2))})` : 'right after her intro';
  const reward = o.singleReward ? 'one orb and one soul, after both are dead' : 'every kill gives the vanilla orb and soul and the first kill opens the doors (test)';
  return `Double Headhunter (experimental): a second Headhunter with ${Math.round(o.copyHpPercent)}% of her HP (${dhCopyHp(o.maxHp, o.copyHpPercent)} of ${o.maxHp} in each form) materialises ${when}; ${reward}; nothing is rolled`;
}

export const doubleHeadhunter: DsModImpl = {
  id: 'doubleHeadhunter',
  implemented: true,
  apply(api) {
    const p = api.params;
    const h = readHeadhunter(api.rom);
    const o: DoubleHeadhunterOptions = {
      copyHpPercent: Math.max(1, Math.min(100, Math.round(Number(p.copyHpPercent ?? 100)))),
      appear: p.appear === 'below50' ? 'below50' : 'start',
      singleReward: p.singleReward !== false,
      maxHp: h.hp,
      update: h.update,
    };
    api.writeAt('doubleHeadhunter', 'dh_opts', 0, dhOptionBlock(o));
    if (o.singleReward) {
      // the last-one-standing gate: a BL at each reward function to its trampoline (EXPECT checked by the engine)
      api.writeTemplate('doubleHeadhunter', 'dh_orbcall');
      api.writeTemplate('doubleHeadhunter', 'dh_orbtramp');
      api.writeTemplate('doubleHeadhunter', 'dh_soulcall');
      api.writeTemplate('doubleHeadhunter', 'dh_soultramp');
    } else {
      api.warn('Double Headhunter: test option "one orb and one soul" is off: each Headhunter gives her own orb and soul, and the first kill already ends the fight (doors open).');
    }
    api.spoiler(dhSpoiler(o));
  },
};
