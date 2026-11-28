// New weapon at every boss kill (DiamondSoul list item 14, "Different starting weapon at every boss kill").
// Design: docs/DIAMONDSOUL-DESIGN.md 3.5 + the user's decisions (fixed per seed by kill number; pool = Fuse's
// starting-weapon tier; mirrored into the QoL gear reset; Julius and Graham count; since the play-test of 2026-10-20:
// the OP weapons always left out, and every pool weapon keeps its vanilla stats, name and icon although Fuse's weapon
// stat shuffle ran; since 2026-10-24 fixed per seed by boss by default, the site owner's decision). Research:
// docs/re/diamond/stats-and-weapons.md part B. Module weaponPerKill (src-asm/diamond/weaponPerKill/weapon_kill.asm;
// slot 0x087B5000, RAM 0x0203F340, frame hook 6; owned ranges qolCodePool for the mirror literal and weaponTable /
// weaponNames / weaponIcons for the vanilla restore). Since 2026-10-24 the module has a second consumer, the body armor
// of "New armor at every boss kill" (mods/armorPerKill.ts: its own option block ak_opts and RAM block 0x0203F740, the
// kill detection shared); with the armor off the weapon runs as before. Contract: docs/DIAMONDSOUL.md.
//
// Patch time (here): the pool (from the starting weapon, the QoL weapon bans and the OP list), the kill table (or
// per-boss table / roll pool) from this mod's own RNG stream, the vanilla restore of every pool weapon and the ROM's
// starter (attack, element / heavy bits, name pointer and icon tiles as in the clean ROM), the option block wk_opts, the
// mirror (the QoL gear-reset routine's single literal 0x08014576, found by pattern, re-pointed to the module's RAM copy)
// and the spoiler lines with the whole sequence. Run time (weapon_kill.asm): the frame hook diffs BossFlags and equips
// the table's weapon at the first safe frame.

import type { Bytes, FuseSettings, QolSettings } from '../../types';
import { DS_BOSSES } from '../../../core/diamond/bosses';
import { qolOption } from '../../../core/qol/schema';
import type { DsModApi, DsModImpl } from '../api';
import { DiamondError, hex32 } from '../errors';

const GBA = 0x08000000;

// ------------------------------------------------------------------------------------------------ game data
export const WEAPON_TABLE = 0x08505d3c;
export const WEAPON_RECORD_SIZE = 28;
export const WEAPON_COUNT = 59;
/** u8 attack in a weapon record (+0x0B is the u8 defense: only Burtgang has a non-zero one in the clean ROM). */
export const WEAPON_ATK_OFFSET = 0x0a;
/** u16 string id per global item id (weapon w -> 123 + w in vanilla). */
export const ITEM_STRING_TABLE = 0x08506734;
/** English string pointer table (strings: 01 00, text, 06 0A). */
export const EN_STRING_TABLE = 0x08506b38;
/** Init_Player's `movs r1,#<starting weapon>`; Fuse startweap writes the immediate (+8 armor, +0x10 accessory). */
export const START_WEAPON_IMM = 0x08014576;
/** The game's item-pickup sound (the equipment pickup path plays it after DisplayPickup, 0x08044486). */
export const WK_PICKUP_SOUND = 0xb7;

/** Fuse startweap tiers in Fuse's draw order (docs/re/fuse-logic.md 11; weapon index = item code - 0x300). */
export const FUSE_WEAPON_TIERS = {
  RandLowMid: [0x01, 0x02, 0x05, 0x06, 0x09, 0x12, 0x13, 0x14, 0x1e, 0x22, 0x29, 0x2a, 0x2b, 0x2c, 0x2d, 0x32, 0x33],
  RandMid: [0x07, 0x08, 0x0a, 0x0e, 0x16, 0x1d, 0x1f, 0x23, 0x26, 0x2e, 0x2f, 0x35, 0x38],
  RandHighTop: [0x0b, 0x0c, 0x0d, 0x0f, 0x10, 0x11, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x20, 0x21, 0x24, 0x25, 0x27, 0x30, 0x31, 0x35, 0x36, 0x39],
  RandTop: [0x0d, 0x0f, 0x11, 0x18, 0x19, 0x1a, 0x21, 0x24, 0x27, 0x31, 0x39],
  RandAny: Array.from({ length: WEAPON_COUNT }, (_, i) => i),
} as const;
export type FuseWeaponTier = keyof typeof FUSE_WEAPON_TIERS;
/**
 * The IronSoul "OP" list (Claimh Solais, Final Sword, Excalibur, Ascalon, Balmung, Death's Sickle, Positron Rifle):
 * never handed out at a boss kill (the user's decision of 2026-10-20, whatever the QoL bans; the old `excludeOp`
 * parameter is retired).
 */
export const OP_WEAPONS: readonly number[] = [0x19, 0x1a, 0x24, 0x18, 0x11, 0x27, 0x39];
/** u16 attribute bits at weapon record +0x10 that Fuse's weapon stat shuffle sets: elements 0x1FE, heavy 0x2000. */
export const WEAPON_ATTR_OFFSET = 0x10;
export const WEAPON_STAT_ATTR_BITS = 0x21fe;
/**
 * Item icon sheet pointer table (u32 per 64 icons). A weapon's icon id is record +2 and counts from 1: its tile is
 * number id - 1 (Fuse's IconUtil `Fs` computes it so, and its recolour of a weapon shows on that weapon: e.g. Milican's
 * Sword, icon id 0x49, recoloured at tile 0x48).
 */
export const ICON_SHEET_TABLE = 0x084f1060;
/** Fuse's rebuilt weapon-name strings (weaponstat): the string pointers #123+i point here after the shuffle. */
export const FUSE_WEAPON_NAMES = { start: 0x0870e000, endExclusive: 0x0870f000 } as const;
/** Escalating schedule: kills 1-4 LowMid, 5-7 Mid, 8+ HighTop (stats-and-weapons.md B.5). */
export const ESCALATE: readonly FuseWeaponTier[] = ['RandLowMid', 'RandLowMid', 'RandLowMid', 'RandLowMid', 'RandMid', 'RandMid', 'RandMid', 'RandHighTop', 'RandHighTop', 'RandHighTop'];

// ------------------------------------------------------------------------------------------------ layout (weapon_kill.asm)
/** Byte offsets of wk_opts (keep equal to WO_* of weapon_kill.asm). */
export const WK_OPT = { flags: 0x00, mode: 0x01, npool: 0x02, mask: 0x04, sound: 0x06, kill: 0x08, boss: 0x14, pool: 0x24, size: 0x60 } as const;
export const WK_KILL_SLOTS = 12;
export const WK_BOSS_SLOTS = 16;
export const WK_POOL_SLOTS = 60;
export const WK_FLAG = { on: 0x01, own: 0x02, text: 0x04, sound: 0x08, mirror: 0x10, test: 0x20 } as const;
export const WK_MODE = { byKill: 0, byBoss: 1, roll: 2 } as const;
export type WkOrder = keyof typeof WK_MODE;
/**
 * RAM (DS_RAM_WEAPONPERKILL = 0x0203F340) as the emulator harness reads it (keep equal to WR_* of weapon_kill.asm). It
 * holds the weapon consumer's fields and the state both consumers share (magic, done, stamps, epoch, fakeSeen, the
 * starting-gear copy, resyncs, adopts, popGap); the armor consumer's fields sit at the same offsets in its own block
 * (armorPerKill.ts AK_RAM).
 */
export const WK_RAM = {
  base: 0x0203f340,
  magic: 0x0203f340,
  done: 0x0203f344,
  pending: 0x0203f346,
  lastFc: 0x0203f348,
  lastTime: 0x0203f34c,
  /**
   * The last item granted since the last resync (0xFF = none). By boss a resync keeps the item Soma has on when it is
   * the one the consumer gives for a counted boss already down (roll: a pool member), so its byte of the mirror copy
   * keeps it (by kill number a resync clears it): the armor's (AK_RAM.lastId) since the review of 2026-10-24, the
   * weapon's since the site owner's decision of the same day (before, a resync always cleared the weapon's).
   */
  lastId: 0x0203f350,
  grants: 0x0203f351,
  epoch: 0x0203f352,
  fakeSeen: 0x0203f353,
  /** Starting-gear copy the re-pointed QoL reset reads: +0 weapon, +8 armor, +0x10 accessory. */
  mirror: 0x0203f354,
  fakePending: 0x0203f355,
  fakes: 0x0203f356,
  lastIndex: 0x0203f357,
  resyncs: 0x0203f358,
  adopts: 0x0203f359,
  wait: 0x0203f35a,
  /**
   * Mode 0: the next kill number (a resync sets it to the counted bosses down, a grant to its own + 1); the kill table
   * entry is nextK mod 12, so the gym's "go" (BossFlags set to a stage mask) neither repeats nor skips entries.
   */
  nextK: 0x0203f35d,
  /** Weapon whose name popup (and pickup sound) waits until the game accepts messages again (0xFF = none). */
  popup: 0x0203f35e,
  /** u8 popups that had to wait at least one frame; u16 frames the waiting one has waited; u16 popups shown. */
  popDefer: 0x0203f35f,
  popWait: 0x0203f360,
  popShown: 0x0203f362,
  /** u8 frames since the last name popup or pickup sound of the module (the armor's name or sound waits WK_POPUP_GAP of them). */
  popGap: 0x0203f365,
  size: 0x28,
} as const;
/** Frames the armor's name waits after the last name shown (weapon_kill.asm WK_POPUP_GAP; the game shows one 240). */
export const WK_POPUP_GAP = 120;
export const WK_MAGIC = 0x5344574b;

/** Whether a boss counts as a kill: every boss but Chaos; Julius and Graham as their switches say (both on by default). */
const counts = (id: string, countJulius: boolean, countGraham: boolean) =>
  id !== 'chaos' && (countJulius || id !== 'julius') && (countGraham || id !== 'graham');

/** BossFlags bits of the counted bosses: every boss but Chaos (Julius / Graham only when they count). */
export function killMask(countJulius: boolean, countGraham = true): number {
  let m = 0;
  for (const b of DS_BOSSES) if (counts(b.id, countJulius, countGraham)) m |= 1 << b.flagBit;
  return m;
}

// ------------------------------------------------------------------------------------------------ ROM readers
const rd8 = (rom: Bytes, a: number) => rom[a - GBA]!;
const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
const rd32 = (rom: Bytes, a: number) => (rd16(rom, a) | (rd16(rom, a + 2) << 16)) >>> 0;

/**
 * The element glyphs Fuse's weapon stat shuffle appends to a weapon name (its custom font codes; matched with the
 * element bit each renamed weapon gained, weapon record +0x10).
 */
export const ELEMENT_GLYPHS: Readonly<Record<number, string>> = { 0x89: 'flame', 0x8a: 'water', 0x8b: 'thunder', 0x8c: 'dark', 0x8d: 'holy', 0x8e: 'poison', 0x8f: 'curse', 0x92: 'stone' };

/** The English text of string `id` (printable ASCII, Fuse's element glyphs as " (water)", anything else as '?'). */
export function gameString(rom: Bytes, id: number): string {
  const p = rd32(rom, EN_STRING_TABLE + id * 4);
  if (p < GBA || p - GBA + 4 > rom.length) return `#${id}`;
  let s = '';
  for (let k = 2; k < 64 && p - GBA + k + 1 < rom.length; k++) {
    const c = rd8(rom, p + k);
    if (c === 0x06 && rd8(rom, p + k + 1) === 0x0a) break;
    s += c >= 32 && c < 127 ? String.fromCharCode(c) : ELEMENT_GLYPHS[c] ? ` (${ELEMENT_GLYPHS[c]})` : '?';
  }
  return s;
}

export interface WeaponInfo {
  id: number;
  name: string;
  atk: number;
}

/** Name and attack of every weapon as this ROM has them (after Fuse's weapon stat shuffle and renames). */
export function readWeapons(rom: Bytes): WeaponInfo[] {
  const out: WeaponInfo[] = [];
  for (let w = 0; w < WEAPON_COUNT; w++) {
    const rec = WEAPON_TABLE + w * WEAPON_RECORD_SIZE;
    const item = rd16(rom, rec);
    // ATK is one byte at +0x0A, DEF the next byte (DSVEdit WEAPON_FORMAT); Burtgang's DEF +1 must not count as ATK
    out.push({ id: w, name: gameString(rom, rd16(rom, ITEM_STRING_TABLE + item * 2)), atk: rd8(rom, rec + WEAPON_ATK_OFFSET) });
  }
  return out;
}

/** The ROM's starting weapon (the Init_Player immediate). */
export const startingWeapon = (rom: Bytes): number => rd8(rom, START_WEAPON_IMM);

/**
 * The QoL gear-reset routine's literal 0x08014576 (the starting-gear immediates it reads with ldrb r1,[r4,#0/#8/#16]),
 * found by pattern inside `range`: a word 0x08014576 loaded by `ldr r4,[pc,#n]` that is preceded by `push {r2,lr}`
 * (one halfword between them) and followed by `ldrb r1,[r4,#0]`. Returns every match (the mirror needs exactly one).
 */
export function findGearResetLiteral(rom: Bytes, range: { start: number; endExclusive: number }): number[] {
  const hits: number[] = [];
  const end = Math.min(range.endExclusive, GBA + rom.length);
  for (let a = (range.start + 3) & ~3; a + 4 <= end; a += 4) {
    if (rd32(rom, a) !== START_WEAPON_IMM) continue;
    for (let p = Math.max(range.start + 4, a - 0x40); p < a; p += 2) {
      const hw = rd16(rom, p);
      if ((hw & 0xff00) !== 0x4c00) continue; // ldr r4,[pc,#imm8*4]
      if (((p + 4) & ~3) + (hw & 0xff) * 4 !== a) continue;
      if (rd16(rom, p - 4) === 0xb504 && rd16(rom, p + 2) === 0x7821) {
        hits.push(a);
        break;
      }
    }
  }
  return hits;
}

// ------------------------------------------------------------------------------------------------ the pool
export type WkPool = 'starter' | 'escalate' | 'any';

/** Fuse's starting-weapon tier: the startweap option; 'Vanilla' (the Knife, below every tier) or unknown -> RandLowMid. */
export function starterTier(fuse: FuseSettings | undefined): FuseWeaponTier {
  const v = fuse?.options?.startweap;
  return v && v in FUSE_WEAPON_TIERS ? (v as FuseWeaponTier) : 'RandLowMid';
}

/** The tier for kill index k (0-based). */
export function scheduleTier(pool: WkPool, k: number, starter: FuseWeaponTier): FuseWeaponTier {
  if (pool === 'any') return 'RandAny';
  if (pool === 'escalate') return ESCALATE[Math.min(k, ESCALATE.length - 1)]!;
  return starter;
}

export interface PoolFilter {
  /** Weapons that may be given (false: why not). */
  ok(w: number): boolean;
  reason(w: number): 'starter' | 'banned' | 'op' | 'weak' | null;
  /** Weapons left out because Fuse cut their attack below the floor: [id, final ATK, vanilla ATK]. */
  weak: [number, number, number][];
  /** Whether the ATK filter could run (needs the clean ROM unless Fuse left weapon stats vanilla). */
  atkChecked: boolean;
}

/**
 * The pool rules. The mod calls it with `excludeOp: true` and `atkFloorPercent: 0` since 2026-10-21 (the OP weapons
 * always out; no attack floor, because the pool gets its vanilla stats back); the attack floor stays for the tests and
 * the verify tools that still measure what Fuse's shuffle did.
 */
export function poolFilter(o: {
  rom: Bytes;
  cleanRom?: Bytes;
  starter: number;
  bans: readonly number[];
  excludeOp: boolean;
  atkFloorPercent: number;
  /** Fuse left the weapon stats vanilla (weaponstat=Vanilla): nothing can be below the floor, no clean ROM needed. */
  statsVanilla?: boolean;
}): PoolFilter {
  const bans = new Set(o.bans);
  const op = new Set(o.excludeOp ? OP_WEAPONS : []);
  const fin = readWeapons(o.rom);
  const van = o.cleanRom ? readWeapons(o.cleanRom) : null;
  const weak: [number, number, number][] = [];
  const isWeak = (w: number) => !!van && o.atkFloorPercent > 0 && fin[w]!.atk * 100 < o.atkFloorPercent * van[w]!.atk;
  for (let w = 0; w < WEAPON_COUNT; w++) if (isWeak(w)) weak.push([w, fin[w]!.atk, van![w]!.atk]);
  const reason = (w: number) => (w === o.starter ? 'starter' : bans.has(w) ? 'banned' : op.has(w) ? 'op' : isWeak(w) ? 'weak' : null);
  return { ok: (w) => reason(w) === null, reason, weak, atkChecked: !!van || o.atkFloorPercent === 0 || o.statsVanilla === true };
}

/**
 * Rolls `n` weapons: for each index the schedule's tier, minus excluded weapons and weapons already given; when the
 * tier runs out, repeats are allowed but never twice in a row; when nothing in the tier is allowed, any allowed weapon
 * (the same one twice in a row only when it is the only one left); when nothing at all is allowed, 0xFF (keep).
 */
export function rollSequence(n: number, tierAt: (k: number) => FuseWeaponTier, ok: (w: number) => boolean, rng: { int(n: number): number }): number[] {
  return rollItems(n, (k) => FUSE_WEAPON_TIERS[tierAt(k)], FUSE_WEAPON_TIERS.RandAny, ok, rng);
}

/**
 * rollSequence for any item kind (the armor uses it with its own tiers): `tierAt(k)` is the list for index k, `any`
 * every item of the kind (the fallback when nothing in the tier is allowed). The same draws as rollSequence for the
 * weapon tiers.
 */
export function rollItems(n: number, tierAt: (k: number) => readonly number[], any: readonly number[], ok: (w: number) => boolean, rng: { int(n: number): number }): number[] {
  const seq: number[] = [];
  const used = new Set<number>();
  for (let k = 0; k < n; k++) {
    const prev = seq[k - 1];
    const tier = tierAt(k);
    const tries = [
      tier.filter((w) => ok(w) && !used.has(w)),
      tier.filter((w) => ok(w) && w !== prev),
      any.filter((w) => ok(w) && !used.has(w)),
      any.filter((w) => ok(w) && w !== prev),
      any.filter(ok),
    ];
    const pool = tries.find((p) => p.length > 0);
    const w = pool ? pool[rng.int(pool.length)]! : 0xff;
    seq.push(w);
    used.add(w);
  }
  return seq;
}

/** The counted bosses in the order of a vanilla game (by-boss tables and their escalating tiers follow it). */
export function countedBosses(countJulius: boolean, countGraham = true): typeof DS_BOSSES {
  return DS_BOSSES.filter((b) => counts(b.id, countJulius, countGraham));
}

// ------------------------------------------------------------------------------------------------ vanilla restore
/** Where one weapon's data lives (from the clean ROM: Fuse never moves the records, the icon ids or the sheets). */
export interface WeaponDataSites {
  /** Weapon record (28 bytes). */
  record: number;
  /** String pointer of its name (English pointer table entry; string id from the item string table). */
  namePtr: number;
  /** Icon id (record +2) and the two 64-byte halves of its 16x16 4bpp tile (Fuse recolours them in place). */
  icon: number;
  iconTiles: [number, number];
}

export function weaponDataSites(clean: Bytes, w: number): WeaponDataSites {
  const record = WEAPON_TABLE + w * WEAPON_RECORD_SIZE;
  const sid = rd16(clean, ITEM_STRING_TABLE + rd16(clean, record) * 2);
  const icon = rd8(clean, record + 2);
  const i = (icon - 1) & 0xff;
  const sheet = rd32(clean, ICON_SHEET_TABLE + (i >> 6) * 4);
  const tile = sheet + 4 + ((i & 63) >> 3) * 1024 + (i & 7) * 64;
  return { record, namePtr: EN_STRING_TABLE + sid * 4, icon, iconTiles: [tile, tile + 512] };
}

/** What Fuse's weapon stat shuffle left on one weapon, compared with the clean ROM. */
export interface WeaponStatChange {
  id: number;
  /** Name / attack as the shuffled ROM has them. */
  fuseName: string;
  fuseAtk: number;
  vanillaAtk: number;
  atk: boolean;
  attr: boolean;
  name: boolean;
  icon: boolean;
}

export interface VanillaRestorePlan {
  /** One entry per weapon of the set that Fuse changed. */
  changes: WeaponStatChange[];
  /** Byte writes that put the vanilla values back: [address, bytes]. */
  writes: [number, number[]][];
  /** Weapons whose shared icon also belongs to a weapon outside the set: the icon is left as Fuse made it. */
  sharedIconKept: number[];
  /** Weapons whose name pointer was not restored because the vanilla string itself was edited in place. */
  nameKept: number[];
}

/**
 * The writes that give every weapon of `ids` the clean ROM's attack (record +0x0A), element / heavy bits (record
 * +0x10, mask 0x21FE), name (its string pointer back to the vanilla string, when that string is still the clean ROM's;
 * Fuse's rebuilt string at 0x0870E000+ stays unused) and icon tiles (both halves, only when every weapon sharing the
 * icon is in the set: Handgun and Silver Gun share one). Nothing else is touched: the price at +4 (Fuse shopprice),
 * the other weapons, the rebuilt-name block. Only bytes that differ from the clean ROM are written.
 */
export function vanillaRestorePlan(rom: Bytes, clean: Bytes, ids: Iterable<number>): VanillaRestorePlan {
  const set = new Set([...ids].filter((w) => Number.isInteger(w) && w >= 0 && w < WEAPON_COUNT));
  const fin = readWeapons(rom);
  const van = readWeapons(clean);
  const plan: VanillaRestorePlan = { changes: [], writes: [], sharedIconKept: [], nameKept: [] };
  const iconOwners = new Map<number, number[]>();
  for (let w = 0; w < WEAPON_COUNT; w++) {
    const icon = rd8(clean, WEAPON_TABLE + w * WEAPON_RECORD_SIZE + 2);
    iconOwners.set(icon, [...(iconOwners.get(icon) ?? []), w]);
  }
  const differs = (a: number, n: number) => {
    for (let i = 0; i < n; i++) if (rd8(rom, a + i) !== rd8(clean, a + i)) return true;
    return false;
  };
  const bytes = (b: Bytes, a: number, n: number) => Array.from({ length: n }, (_, i) => rd8(b, a + i));
  const doneIcons = new Set<number>();
  for (const w of [...set].sort((a, b) => a - b)) {
    const s = weaponDataSites(clean, w);
    const c: WeaponStatChange = { id: w, fuseName: fin[w]!.name, fuseAtk: fin[w]!.atk, vanillaAtk: van[w]!.atk, atk: false, attr: false, name: false, icon: false };
    const atkAt = s.record + WEAPON_ATK_OFFSET;
    if (rd8(rom, atkAt) !== rd8(clean, atkAt)) {
      plan.writes.push([atkAt, [rd8(clean, atkAt)]]);
      c.atk = true;
    }
    const attrAt = s.record + WEAPON_ATTR_OFFSET;
    const attr = rd16(rom, attrAt);
    const want = (attr & ~WEAPON_STAT_ATTR_BITS) | (rd16(clean, attrAt) & WEAPON_STAT_ATTR_BITS);
    if (want !== attr) {
      plan.writes.push([attrAt, [want & 255, want >>> 8]]);
      c.attr = true;
    }
    const ptr = rd32(rom, s.namePtr);
    const vptr = rd32(clean, s.namePtr);
    if (ptr !== vptr) {
      // the vanilla string must still be the clean ROM's (a QoL ban rename edits it in place; banned weapons are never
      // in the pool, so this only guards against another patch)
      const len = (() => {
        let k = 2;
        while (k < 64 && !(rd8(clean, vptr + k) === 0x06 && rd8(clean, vptr + k + 1) === 0x0a)) k++;
        return k + 2;
      })();
      if (vptr >= GBA && !differs(vptr, len)) {
        plan.writes.push([s.namePtr, [vptr & 255, (vptr >>> 8) & 255, (vptr >>> 16) & 255, vptr >>> 24]]);
        c.name = true;
      } else plan.nameKept.push(w);
    }
    if (differs(s.iconTiles[0], 64) || differs(s.iconTiles[1], 64)) {
      const owners = iconOwners.get(s.icon) ?? [w];
      if (owners.every((o) => set.has(o))) {
        if (!doneIcons.has(s.icon)) for (const t of s.iconTiles) plan.writes.push([t, bytes(clean, t, 64)]);
        doneIcons.add(s.icon);
        c.icon = true;
      } else plan.sharedIconKept.push(w);
    }
    if (c.atk || c.attr || c.name || c.icon) plan.changes.push(c);
  }
  return plan;
}

/** Fuse ran its weapon stat shuffle (weaponstat Random / RandomExcludeStarter). */
export const fuseShuffledWeapons = (fuse: FuseSettings | undefined): boolean => {
  const v = fuse?.options?.weaponstat;
  return v !== undefined && v !== 'Vanilla';
};

// ------------------------------------------------------------------------------------------------ the mirror
/** The mods whose consumer can follow its grants in the starting-gear copy, in registry order (the literal's owner is the first applied one with its mirror on). */
export const MIRROR_MODS = ['weaponPerKill', 'armorPerKill'] as const;

export interface GearResetMirror {
  /** This mod's byte of the copy follows its grants (WOF_MIRROR): its mirror is on and the QoL gear reset is in the ROM. */
  on: boolean;
  /** The QoL routine's literal (null: not re-pointed for this mod). */
  at: number | null;
  /** This mod wrote the literal (exactly one applied mod does, whatever the switches: owned writes are not conflict-checked). */
  owner: boolean;
}

/**
 * The QoL gear reset's single starting-gear literal 0x08014576 (found by pattern inside qolCodePool), re-pointed to
 * the module's RAM copy (+0 weapon, +8 armor, +0x10 accessory) when `wants` (the mod's mirror parameter) and the QoL
 * gear reset is on (unknown QoL settings: the routine is in the ROM). Only the first applied mod of MIRROR_MODS with its
 * mirror on writes it; the other one only sets its own WOF_MIRROR, so the literal has one owner in every combination.
 * `what` names the item in the note ("weapon", "armor").
 */
export function gearResetMirror(api: DsModApi, wants: boolean, what: string): GearResetMirror {
  if (!wants) return { on: false, at: null, owner: false };
  const qol: QolSettings | null | undefined = api.ctx.qol;
  const range = api.layout.owned.qolCodePool!;
  const hits = findGearResetLiteral(api.input, range);
  const reset = qol === undefined ? hits.length > 0 : qol?.enableBossKillGearReset === true;
  if (!reset) {
    api.note(`${api.def.title}: "the QoL gear reset returns to the newest ${what}" needs the QoL gear reset ("${qolOption('enableBossKillGearReset')?.label ?? 'Reset gear after boss kills'}"); without it each kill only swaps the ${what}.`);
    return { on: false, at: null, owner: false };
  }
  if (hits.length !== 1) {
    throw new DiamondError(
      'MOD_PRECHECK',
      `${api.def.title}: the QoL gear reset is on, but its starting-gear literal (${hex32(START_WEAPON_IMM)}) was found ${hits.length} times in the QoL code (${hex32(range.start)}-${hex32(range.endExclusive - 1)}) instead of once; another patch may have changed the QoL code. Turn "${String(api.def.params.find((x) => x.id === 'mirror')?.label)}" off or remove that patch.`,
      api.id,
      hits[0] ?? range.start,
    );
  }
  const at = hits[0]!;
  const owner = MIRROR_MODS.find((id) => api.applied.includes(id) && api.settings.mods[id].params.mirror !== false) === api.id;
  if (owner) api.writeU32(at, api.layout.modules.weaponPerKill!.ram[0]!.start + (WK_RAM.mirror - WK_RAM.base));
  return { on: true, at, owner };
}

// ------------------------------------------------------------------------------------------------ option block
export interface WkOptions {
  order: WkOrder;
  own: boolean;
  showName: boolean;
  sound: boolean;
  mirror: boolean;
  test: boolean;
  mask: number;
  soundId: number;
  /** Weapon per kill index (up to 12, the engine fills all 12 in mode byKill; missing = 0xFF). */
  kill: readonly number[];
  /** Weapon per BossFlags bit (up to 16; missing = 0xFF). */
  boss: readonly number[];
  /** Roll pool (up to 60). */
  pool: readonly number[];
}

export function wkOptionBlock(o: WkOptions): Uint8Array {
  const b = new Uint8Array(WK_OPT.size).fill(0xff, WK_OPT.kill);
  b[WK_OPT.flags] =
    WK_FLAG.on | (o.own ? WK_FLAG.own : 0) | (o.showName ? WK_FLAG.text : 0) | (o.sound ? WK_FLAG.sound : 0) | (o.mirror ? WK_FLAG.mirror : 0) | (o.test ? WK_FLAG.test : 0);
  b[WK_OPT.mode] = WK_MODE[o.order];
  const pool = o.pool.slice(0, WK_POOL_SLOTS);
  b[WK_OPT.npool] = o.order === 'roll' ? pool.length : 0;
  b[3] = 0;
  b[WK_OPT.mask] = o.mask & 255;
  b[WK_OPT.mask + 1] = (o.mask >>> 8) & 255;
  b[WK_OPT.sound] = o.soundId & 255;
  b[WK_OPT.sound + 1] = (o.soundId >>> 8) & 255;
  o.kill.slice(0, WK_KILL_SLOTS).forEach((w, i) => (b[WK_OPT.kill + i] = w & 255));
  o.boss.slice(0, WK_BOSS_SLOTS).forEach((w, i) => (b[WK_OPT.boss + i] = w & 255));
  pool.forEach((w, i) => (b[WK_OPT.pool + i] = w & 255));
  return b;
}

// ------------------------------------------------------------------------------------------------ the mod
const TIER_LABEL: Record<FuseWeaponTier, string> = {
  RandLowMid: 'LowMid',
  RandMid: 'Mid',
  RandHighTop: 'HighTop',
  RandTop: 'Top',
  RandAny: 'Any',
};

export const weaponPerKill: DsModImpl = {
  id: 'weaponPerKill',
  implemented: true,
  apply(api) {
    const p = api.params;
    const order: WkOrder = p.order === 'byKill' ? 'byKill' : p.order === 'roll' ? 'roll' : 'byBoss';
    const pool: WkPool = p.pool === 'escalate' ? 'escalate' : p.pool === 'any' ? 'any' : 'starter';
    const countJulius = p.countJulius !== false;
    // countGraham / own: registry params appended later; a link from before they existed reads their defaults (on).
    // excludeOp and atkFloorPercent are retired: the OP weapons are always left out, and the pool keeps vanilla stats
    // (below), so no weapon can come with a cut attack.
    const countGraham = p.countGraham !== false;
    const own = p.own !== false;
    const qol: QolSettings | null | undefined = api.ctx.qol;
    const bans = (qol?.equipmentBans?.weapons ?? []).filter((w) => Number.isInteger(w) && w >= 0 && w < WEAPON_COUNT);
    const starter = startingWeapon(api.input);
    const startTier = starterTier(api.ctx.fuse);
    const filter = poolFilter({ rom: api.input, starter, bans, excludeOp: true, atkFloorPercent: 0 });
    const mask = killMask(countJulius, countGraham);
    const bosses = countedBosses(countJulius, countGraham);
    const n = bosses.length;

    let kill: number[] = [];
    let boss: number[] = [];
    let rollPool: number[] = [];
    const tierAt = (k: number) => scheduleTier(pool, k, startTier);
    const tiersUsed: FuseWeaponTier[] =
      pool === 'escalate' ? ['RandLowMid', 'RandMid', 'RandHighTop'] : [scheduleTier(pool, 0, startTier)];
    if (order === 'byKill') {
      // all 12 entries, although a game counts at most n kills: the DEBUG gym can kill bosses again, and the module
      // starts the table again after the 12th (the first n entries are the same as when only n were rolled)
      kill = rollSequence(WK_KILL_SLOTS, tierAt, filter.ok, api.rng('kills'));
    } else if (order === 'byBoss') {
      const seq = rollSequence(n, tierAt, filter.ok, api.rng('bosses'));
      boss = Array<number>(WK_BOSS_SLOTS).fill(0xff);
      bosses.forEach((b, i) => (boss[b.flagBit] = seq[i]!));
    } else {
      rollPool = [...new Set(tiersUsed.flatMap((t) => [...FUSE_WEAPON_TIERS[t]]))].filter(filter.ok).slice(0, WK_POOL_SLOTS);
    }

    // the starting pool keeps vanilla stats: every weapon the schedule can hand out (its tiers minus the exclusions,
    // plus any fallback the table drew) and the ROM's starting weapon get the clean ROM's attack, element / heavy bits,
    // name and icon back after Fuse's weapon stat shuffle (the user's decision of 2026-10-20)
    const poolIds = new Set<number>(tiersUsed.flatMap((t) => FUSE_WEAPON_TIERS[t].filter(filter.ok)));
    for (const x of [...kill, ...boss, ...rollPool]) if (x < WEAPON_COUNT) poolIds.add(x);
    const restoreIds = new Set<number>([...poolIds, starter]);
    let restore: VanillaRestorePlan | null = null;
    const shuffled = fuseShuffledWeapons(api.ctx.fuse);
    if (shuffled && api.ctx.cleanRom) {
      restore = vanillaRestorePlan(api.input, api.ctx.cleanRom, restoreIds);
      for (const [a, b] of restore.writes) api.write(a, b);
    } else if (shuffled) {
      api.warn(
        `${api.def.title}: Fuse's weapon stat shuffle ran, but without the clean ROM the weapons this mod hands out cannot get their vanilla stats back; they keep the shuffled ones.`,
      );
    }

    // mirror: re-point the QoL gear reset's starting-gear literal to the module's RAM copy (this mod owns the literal
    // whenever its mirror is on: it is the first of the two mods that can follow their grants there)
    const gm = gearResetMirror(api, p.mirror !== false, 'weapon');
    const mirror = gm.on;
    const mirrorAt = gm.at;

    const o: WkOptions = {
      order,
      own,
      showName: p.showName !== false,
      sound: p.sound !== false,
      mirror,
      test: api.testBuild,
      mask,
      soundId: WK_PICKUP_SOUND,
      kill,
      boss,
      pool: rollPool,
    };
    api.writeAt('weaponPerKill', 'wk_opts', 0, wkOptionBlock(o));

    // spoiler: every patch-time roll, with the names and attack of the finished ROM (after the restore)
    const weapons = readWeapons(api.rom);
    const name = (w: number) => (w < WEAPON_COUNT ? weapons[w]!.name : 'no change');
    const poolText =
      pool === 'starter' ? `Fuse starting-weapon tier ${TIER_LABEL[startTier]}` : pool === 'escalate' ? 'escalating tiers (kills 1-4 LowMid, 5-7 Mid, 8+ HighTop)' : 'any weapon';
    const counted = [countJulius ? 'Julius' : null, countGraham ? 'Graham' : null].filter(Boolean);
    const notCounted = [countJulius ? null : 'Julius', countGraham ? null : 'Graham'].filter(Boolean);
    const countText = `${counted.length ? `, ${counted.join(' and ')} count${counted.length === 1 ? 's' : ''}` : ''}${notCounted.length ? `, ${notCounted.join(' and ')} ${notCounted.length === 1 ? 'does' : 'do'} not count` : ''}`;
    const head = `Weapons per boss kill (${order === 'byKill' ? 'by kill number' : order === 'byBoss' ? 'by boss' : 'rolled at each kill (test)'}, ${poolText}${countText})`;
    const w = (x: number) => (x < WEAPON_COUNT ? `${name(x)} (ATK ${weapons[x]!.atk})` : 'no change');
    if (order === 'byKill') api.spoiler(`${head}: ${kill.slice(0, n).map((x, i) => `${i + 1} ${w(x)}`).join(', ')}`);
    else if (order === 'byBoss') api.spoiler(`${head}: ${bosses.map((b) => `${b.name} ${w(boss[b.flagBit]!)}`).join(', ')}`);
    else api.spoiler(`${head}: pool of ${rollPool.length}: ${rollPool.map((x) => name(x)).join(', ')}`);
    const details: string[] = [`starting weapon ${name(starter)} excluded`];
    if (bans.length) details.push(`QoL weapon bans excluded: ${bans.map(name).join(', ')}`);
    details.push(`OP weapons never given: ${OP_WEAPONS.map(name).join(', ')}`);
    details.push(mirror ? `the QoL gear reset returns to the newest weapon (literal ${hex32(mirrorAt!)} -> RAM ${hex32(WK_RAM.mirror)})` : 'the QoL gear reset (if any) keeps the ROM starter');
    const extras = [own ? 'owned' : 'not added to the inventory', o.showName ? 'name shown' : 'no name', o.sound ? 'pickup sound' : 'silent'];
    if (o.test) extras.push('test build: the gym mailbox fakeKill grants the next weapon');
    api.spoiler(`Weapons per boss kill: ${details.join('; ')}; ${extras.join(', ')}`);
    if (o.test && order === 'byKill' && n < WK_KILL_SLOTS) {
      // only the gym can kill more bosses than the game has (its "go" clears their flags): the n-th kill since the
      // last load is the n-th entry, past the 12th the table starts again
      api.spoiler(`Weapons per boss kill (test build): kills past the ${n}th through the gym continue with ${kill.slice(n).map((x, i) => `${n + i + 1} ${w(x)}`).join(', ')}, then from 1 again`);
    }
    const poolList = [...poolIds].sort((a, b) => a - b);
    if (restore) {
      const what = (c: WeaponStatChange) => {
        const parts = [`was ${c.fuseName}`];
        if (c.atk) parts.push(`ATK ${c.fuseAtk} -> ${c.vanillaAtk}`);
        if (c.icon) parts.push('icon');
        return `${name(c.id)} (${parts.join(', ')})`;
      };
      const kept: string[] = [];
      if (restore.sharedIconKept.length) kept.push(`shared icon left as Fuse made it: ${restore.sharedIconKept.map(name).join(', ')}`);
      if (restore.nameKept.length) kept.push(`name left (its vanilla text was edited by another patch): ${restore.nameKept.map(name).join(', ')}`);
      api.spoiler(
        `Weapons per boss kill: vanilla stats, names and icons for the ${poolList.length} weapons of the pool and the starting weapon (Fuse's weapon stat shuffle undone for ${restore.changes.length}${restore.changes.length ? `: ${restore.changes.map(what).join(', ')}` : ''})${kept.length ? `; ${kept.join('; ')}` : ''}; pool: ${poolList.map(w).join(', ')}`,
      );
    } else {
      api.spoiler(`Weapons per boss kill: pool of ${poolList.length}${shuffled ? ' (shuffled stats kept: no clean ROM)' : ' (vanilla stats: no weapon stat shuffle)'}: ${poolList.map(w).join(', ')}`);
    }
    if ((order === 'byKill' && kill.slice(0, n).some((x) => x === 0xff)) || (order === 'byBoss' && bosses.some((b) => boss[b.flagBit] === 0xff)) || (order === 'roll' && rollPool.length === 0)) {
      api.warn(`${api.def.title}: the exclusions leave no weapon for some kills; those kills keep the current weapon.`);
    }
  },
};
