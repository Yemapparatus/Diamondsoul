// QolSettings (src/engines/types.ts) -> the values the original click handler `yh` derives from its state.

import type { QolSettings, QolStartingStats } from '../types';
import { QOL_ARMOR, QOL_BLUE_SOULS, QOL_RED_SOULS, QOL_WEAPONS, QOL_YELLOW_SOULS, type QolEnumEntry } from './enums';

/** Soma's starting stats; the original skips the stat hook when all six equal these (`isVanilla`). */
export const SOMA_STATS: Readonly<QolStartingStats> = { hp: 320, mp: 80, str: 10, con: 12, int: 11, lck: 9 };
/** What the original UI sets when Shanoa is chosen (the engine itself never changes stats). */
export const SHANOA_STATS: Readonly<QolStartingStats> = { hp: 280, mp: 50, str: 10, con: 0, int: 11, lck: 9 };

const STAT_ORDER = ['hp', 'mp', 'str', 'con', 'int', 'lck'] as const;
export type QolStatKey = (typeof STAT_ORDER)[number];

/** The six stats as the original stores them: u16 (`value & 0xFFFF`), in the order hp, mp, str, con, int, luck. */
export function statWords(s: QolStartingStats): number[] {
  return STAT_ORDER.map((k) => s[k] & 0xffff);
}

export function isVanillaStats(s: QolStartingStats): boolean {
  const w = statWords(s);
  const v = statWords(SOMA_STATS);
  return w.every((x, i) => x === v[i]);
}

/**
 * The value the original stores when a stat is typed: reducer `updateStat` (`Number(value)`, HP/MP >= 1, all >= 0,
 * STR/INT <= 9999, the rest <= 30000), then the stats class setter (HP/MP again `max(1, n)`, then `n & 0xFFFF`).
 * So the result is always an integer 0..30000: fractions are truncated, and non-numeric input (NaN) is stored as 0,
 * even for HP/MP. src/core re-exports this function (one implementation; tests/qol.test.ts checks it against the
 * original). The engine itself does not clamp (a share link can carry any u16), so callers that take user input
 * should clamp with this first.
 */
export function clampQolStat(stat: QolStatKey, value: number | string): number {
  let v = Number(value);
  if (stat === 'hp' || stat === 'mp') v = Math.max(1, v);
  v = Math.max(0, v);
  v = stat === 'str' || stat === 'int' ? Math.min(v, 9999) : Math.min(v, 30000);
  if (stat === 'hp' || stat === 'mp') v = Math.max(1, v);
  return v & 0xffff;
}

/** Ids of `banned` in the bundle's alphabetical enum order (the order the ban tables are written in, §3.4). */
function inEnumOrder(table: readonly QolEnumEntry[], banned: readonly number[]): number[] {
  const set = new Set(banned);
  return table.filter((e) => set.has(e.id)).map((e) => e.id);
}

export interface QolBanLists {
  weapons: number[];
  armor: number[];
  red: number[];
  blue: number[];
  yellow: number[];
}

export function banLists(s: QolSettings): QolBanLists {
  return {
    weapons: inEnumOrder(QOL_WEAPONS, s.equipmentBans.weapons),
    armor: inEnumOrder(QOL_ARMOR, s.equipmentBans.armor),
    red: inEnumOrder(QOL_RED_SOULS, s.soulBans.red),
    blue: inEnumOrder(QOL_BLUE_SOULS, s.soulBans.blue),
    yellow: inEnumOrder(QOL_YELLOW_SOULS, s.soulBans.yellow),
  };
}

/**
 * The same settings in the ORIGINAL patcher's state shape (docs/re/qol-engine.md §3.1): character 0/1, stats named
 * hp/mp/strength/constitution/intelligence/luck, ban ids per category. This is also the option shape of the oracle
 * tools/re/qol-headless.js (direct mode).
 */
export interface OriginalQolState {
  muteBGM: boolean;
  character: 0 | 1;
  startingStats: { hp: number; mp: number; strength: number; constitution: number; intelligence: number; luck: number };
  enableSuspendsWithoutSaving: boolean;
  enableAutoEquipItems: boolean;
  enableBossKillGearReset: boolean;
  enableSaveHealOncePerArea: boolean;
  enableAutoConsumeDuplicates: boolean;
  enableIngameTracker: boolean;
  enableWeaponBox: boolean;
  enableRevealBestiary: boolean;
  enableAllBosses: boolean;
  enableDisableEquipping: boolean;
  enableDownToSave: boolean;
  enableSoftcore: boolean;
  enableHODQuicksave: boolean;
  enableDoppelganger: boolean;
  minaHeal: number;
  hammerShop: number;
  equipmentBans: { weapons: number[]; armor: number[] };
  soulBans: { red: number[]; blue: number[]; yellow: number[] };
}

export function toOriginalQolState(s: QolSettings): OriginalQolState {
  const st = s.startingStats;
  return {
    muteBGM: s.muteBGM,
    character: s.character === 'shanoa' ? 1 : 0,
    startingStats: { hp: st.hp, mp: st.mp, strength: st.str, constitution: st.con, intelligence: st.int, luck: st.lck },
    enableSuspendsWithoutSaving: s.enableSuspendsWithoutSaving,
    enableAutoEquipItems: s.enableAutoEquipItems,
    enableBossKillGearReset: s.enableBossKillGearReset,
    enableSaveHealOncePerArea: s.enableSaveHealOncePerArea,
    enableAutoConsumeDuplicates: s.enableAutoConsumeDuplicates,
    enableIngameTracker: s.enableIngameTracker,
    enableWeaponBox: s.enableWeaponBox,
    enableRevealBestiary: s.enableRevealBestiary,
    enableAllBosses: s.enableAllBosses,
    enableDisableEquipping: s.enableDisableEquipping,
    enableDownToSave: s.enableDownToSave,
    enableSoftcore: s.enableSoftcore,
    enableHODQuicksave: s.enableHODQuicksave,
    enableDoppelganger: s.enableDoppelganger,
    minaHeal: s.minaHeal,
    hammerShop: s.hammerShop,
    equipmentBans: { weapons: [...s.equipmentBans.weapons], armor: [...s.equipmentBans.armor] },
    soulBans: { red: [...s.soulBans.red], blue: [...s.soulBans.blue], yellow: [...s.soulBans.yellow] },
  };
}

/**
 * Ban bitfields as the original stores them (and as its share links carry them, `ebans` / `sbans`, §3.4):
 * equipment 13 bytes (weapon id w -> bit w, armor id a -> bit a + 59), souls 15 bytes (red r -> bit r,
 * blue b -> bit b + 56, yellow y -> bit y + 81). Only ids of the enums are set.
 */
export function equipmentBanBits(s: QolSettings): Uint8Array {
  const out = new Uint8Array(13);
  const set = (bit: number) => (out[bit >> 3]! |= 1 << (bit & 7));
  const bans = banLists(s);
  for (const id of bans.weapons) set(id);
  for (const id of bans.armor) set(id + QOL_WEAPONS.length);
  return out;
}

export function soulBanBits(s: QolSettings): Uint8Array {
  const out = new Uint8Array(15);
  const set = (bit: number) => (out[bit >> 3]! |= 1 << (bit & 7));
  const bans = banLists(s);
  const blueBase = QOL_RED_SOULS.length + 1;
  const yellowBase = blueBase + QOL_BLUE_SOULS.length + 1;
  for (const id of bans.red) set(id);
  for (const id of bans.blue) set(id + blueBase);
  for (const id of bans.yellow) set(id + yellowBase);
  return out;
}

/** The original's default settings (`aa()`): every feature off, Soma, vanilla stats, no bans. */
export function defaultQolEngineSettings(): QolSettings {
  return {
    muteBGM: false,
    character: 'soma',
    startingStats: { ...SOMA_STATS },
    enableSuspendsWithoutSaving: false,
    enableSaveHealOncePerArea: false,
    enableBossKillGearReset: false,
    enableAutoConsumeDuplicates: false,
    enableDisableEquipping: false,
    enableAllBosses: false,
    enableAutoEquipItems: false,
    equipmentBans: { weapons: [], armor: [] },
    soulBans: { red: [], blue: [], yellow: [] },
    minaHeal: 0,
    hammerShop: 0,
    enableIngameTracker: false,
    enableWeaponBox: false,
    enableRevealBestiary: false,
    enableDownToSave: false,
    enableSoftcore: false,
    enableHODQuicksave: false,
    enableDoppelganger: false,
  };
}
