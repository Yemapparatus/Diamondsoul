// QolSettings helpers: defaults, stat rules, normalisation and the original's bitfield layouts
// (docs/re/qol-engine.md §3.1, §3.4; docs/re/qol-options.md §4.2, §6).

import type { QolSettings, QolStartingStats } from '../../engines/types';
import { QOL_ENUMS, type QolEnumKind } from '../../engines/qol/enums';

export type QolStatKey = keyof QolStartingStats;
export const QOL_STAT_KEYS: readonly QolStatKey[] = ['hp', 'mp', 'str', 'con', 'int', 'lck'];

/** Soma's vanilla starting stats; the original skips its stat hook when all six match (`isVanilla`). */
export const SOMA_STATS: Readonly<QolStartingStats> = Object.freeze({ hp: 320, mp: 80, str: 10, con: 12, int: 11, lck: 9 });
/** What the original UI sets when "Shanoa" is chosen (`setCharacter`). */
export const SHANOA_STATS: Readonly<QolStartingStats> = Object.freeze({ hp: 280, mp: 50, str: 10, con: 0, int: 11, lck: 9 });

/** Limits of the original reducer `updateStat` (the HTML inputs themselves have no min/max). */
export const QOL_STAT_LIMITS: Readonly<Record<QolStatKey, { readonly min: number; readonly max: number }>> = Object.freeze({
  hp: { min: 1, max: 30000 },
  mp: { min: 1, max: 30000 },
  str: { min: 0, max: 9999 },
  con: { min: 0, max: 30000 },
  int: { min: 0, max: 9999 },
  lck: { min: 0, max: 30000 },
});

/**
 * The value the original stores when a stat is typed: reducer clamp (the limits above), then the stats class setter
 * (HP/MP again max(1, n)) and `& 0xFFFF`, so always an integer 0..30000. Quirk kept: non-numeric input becomes NaN
 * and is stored as 0, even for HP (docs/re/qol-engine.md §3.1). One implementation, shared with the QoL engine
 * (src/engines/qol/settings.ts); tests/qol.test.ts checks it against the original reducer, tests/core.test.ts the limits.
 */
export { clampQolStat } from '../../engines/qol/settings';

/** Original order of the 14 booleans in the `flags` bitfield (`u2`, qol 13398). */
export const QOL_FLAG_ORDER = [
  'enableSuspendsWithoutSaving',
  'enableAutoEquipItems',
  'enableBossKillGearReset',
  'enableSaveHealOncePerArea',
  'enableAutoConsumeDuplicates',
  'enableIngameTracker',
  'enableWeaponBox',
  'enableRevealBestiary',
  'enableAllBosses',
  'enableDisableEquipping',
  'enableDownToSave',
  'enableSoftcore',
  'enableDoppelganger',
  'enableHODQuicksave',
] as const satisfies readonly (keyof QolSettings)[];
export type QolFlagKey = (typeof QOL_FLAG_ORDER)[number];

/** The original's default settings (`aa()`): every feature off, Soma, vanilla stats, no bans, BGM on. */
export function defaultQolSettings(): QolSettings {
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

export function cloneQolSettings(s: QolSettings): QolSettings {
  return {
    ...s,
    startingStats: { ...s.startingStats },
    equipmentBans: { weapons: [...s.equipmentBans.weapons], armor: [...s.equipmentBans.armor] },
    soulBans: { red: [...s.soulBans.red], blue: [...s.soulBans.blue], yellow: [...s.soulBans.yellow] },
  };
}

/** The six stats as the original stores them (u16). */
export function qolStatWords(s: QolStartingStats): number[] {
  return QOL_STAT_KEYS.map((k) => s[k] & 0xffff);
}

/** `isVanilla()`: true when the stored stats equal Soma's. */
export function isSomaStats(s: QolStartingStats): boolean {
  const v = qolStatWords(SOMA_STATS);
  return qolStatWords(s).every((w, i) => w === v[i]);
}

/** "Play as" in the original UI: also replaces the stats with that character's defaults. */
export function setQolCharacter(s: QolSettings, character: QolSettings['character']): QolSettings {
  return { ...cloneQolSettings(s), character, startingStats: { ...(character === 'shanoa' ? SHANOA_STATS : SOMA_STATS) } };
}

/** "Reset stats" in the original UI: the current character's defaults. */
export function resetQolStats(s: QolSettings): QolSettings {
  return { ...cloneQolSettings(s), startingStats: { ...(s.character === 'shanoa' ? SHANOA_STATS : SOMA_STATS) } };
}

const BAN_KINDS: readonly QolEnumKind[] = ['weapons', 'armor', 'red', 'blue', 'yellow'];
const VALID_IDS: Record<QolEnumKind, Set<number>> = Object.fromEntries(
  BAN_KINDS.map((k) => [k, new Set(QOL_ENUMS[k].map((e) => e.id))]),
) as Record<QolEnumKind, Set<number>>;

function cleanIds(kind: QolEnumKind, ids: readonly number[]): number[] {
  return [...new Set(ids.filter((id) => VALID_IDS[kind].has(id)))].sort((a, b) => a - b);
}

/**
 * Canonical form: ban ids deduplicated, sorted and limited to the original's enums (the patcher ignores
 * anything else and writes its tables in alphabetical order anyway), stats as stored u16 values,
 * minaHeal/hammerShop limited to 0..2.
 */
export function normalizeQolSettings(s: QolSettings): QolSettings {
  const st = qolStatWords(s.startingStats);
  const tri = (v: number): 0 | 1 | 2 => (v === 1 || v === 2 ? v : 0);
  return {
    ...cloneQolSettings(s),
    muteBGM: !!s.muteBGM,
    character: s.character === 'shanoa' ? 'shanoa' : 'soma',
    startingStats: { hp: st[0]!, mp: st[1]!, str: st[2]!, con: st[3]!, int: st[4]!, lck: st[5]! },
    equipmentBans: { weapons: cleanIds('weapons', s.equipmentBans.weapons), armor: cleanIds('armor', s.equipmentBans.armor) },
    soulBans: { red: cleanIds('red', s.soulBans.red), blue: cleanIds('blue', s.soulBans.blue), yellow: cleanIds('yellow', s.soulBans.yellow) },
    minaHeal: tri(s.minaHeal),
    hammerShop: tri(s.hammerShop),
    ...Object.fromEntries(QOL_FLAG_ORDER.map((k) => [k, !!s[k]])),
  };
}

/** Equal after normalisation (i.e. the original would patch identically). */
export function qolSettingsEqual(a: QolSettings | null, b: QolSettings | null): boolean {
  if (a === null || b === null) return a === b;
  return JSON.stringify(normalizeQolSettings(a)) === JSON.stringify(normalizeQolSettings(b));
}

// ---- bitfields (class AA = equipment, 13 bytes; class x1 = souls, 15 bytes; bit i = byte i>>3, mask 1<<(i&7)) ----

export const QOL_EQUIPMENT_BAN_BYTES = 13;
export const QOL_SOUL_BAN_BYTES = 15;
const ARMOR_BASE = QOL_ENUMS.weapons.length; // 59
const BLUE_BASE = QOL_ENUMS.red.length + 1; // 56 (`keys(RED).length + 1`)
const YELLOW_BASE = BLUE_BASE + QOL_ENUMS.blue.length + 1; // 81

const setBit = (b: Uint8Array, bit: number) => {
  b[bit >> 3] = b[bit >> 3]! | (1 << (bit & 7));
};
const getBit = (b: ArrayLike<number>, bit: number) => ((b[bit >> 3] ?? 0) & (1 << (bit & 7))) !== 0;

export function qolFlagsWord(s: QolSettings): number {
  let w = 0;
  QOL_FLAG_ORDER.forEach((k, i) => {
    if (s[k]) w |= 1 << i;
  });
  return w >>> 0;
}

export function equipmentBanBytes(s: QolSettings): Uint8Array {
  const out = new Uint8Array(QOL_EQUIPMENT_BAN_BYTES);
  for (const id of cleanIds('weapons', s.equipmentBans.weapons)) setBit(out, id);
  for (const id of cleanIds('armor', s.equipmentBans.armor)) setBit(out, id + ARMOR_BASE);
  return out;
}

export function soulBanBytes(s: QolSettings): Uint8Array {
  const out = new Uint8Array(QOL_SOUL_BAN_BYTES);
  for (const id of cleanIds('red', s.soulBans.red)) setBit(out, id);
  for (const id of cleanIds('blue', s.soulBans.blue)) setBit(out, id + BLUE_BASE);
  for (const id of cleanIds('yellow', s.soulBans.yellow)) setBit(out, id + YELLOW_BASE);
  return out;
}

/** Ids whose bit is set; bits that belong to no enum entry are ignored, as the patcher ignores them. */
export function equipmentBansFromBytes(b: ArrayLike<number>): QolSettings['equipmentBans'] {
  return {
    weapons: QOL_ENUMS.weapons.map((e) => e.id).filter((id) => getBit(b, id)).sort((x, y) => x - y),
    armor: QOL_ENUMS.armor.map((e) => e.id).filter((id) => getBit(b, id + ARMOR_BASE)).sort((x, y) => x - y),
  };
}

export function soulBansFromBytes(b: ArrayLike<number>): QolSettings['soulBans'] {
  const ids = (kind: 'red' | 'blue' | 'yellow', base: number) =>
    QOL_ENUMS[kind].map((e) => e.id).filter((id) => getBit(b, id + base)).sort((x, y) => x - y);
  return { red: ids('red', 0), blue: ids('blue', BLUE_BASE), yellow: ids('yellow', YELLOW_BASE) };
}

/** 12 bytes: u16 LE hp, mp, str, con, int, lck (the stats class's `data`). */
export function qolStatBytes(s: QolStartingStats): Uint8Array {
  const out = new Uint8Array(12);
  qolStatWords(s).forEach((w, i) => {
    out[2 * i] = w & 255;
    out[2 * i + 1] = w >> 8;
  });
  return out;
}

export function qolStatsFromBytes(b: ArrayLike<number>): QolStartingStats {
  const w = (i: number) => (b[2 * i]! & 255) | ((b[2 * i + 1]! & 255) << 8);
  return { hp: w(0), mp: w(1), str: w(2), con: w(3), int: w(4), lck: w(5) };
}
