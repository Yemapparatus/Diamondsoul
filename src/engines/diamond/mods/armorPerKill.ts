// New armor at every boss kill (not a DiamondSoul list item; the site owner's request of 2026-10-24, beside list item
// 14's weapon). Design: docs/DIAMONDSOUL-DESIGN.md 3.5 + the site owner's decisions (body armor only, no accessory;
// fixed per seed by boss by default; pool = Fuse's starting-armor tier, Vanilla or unknown -> Low, without the ROM's
// starting armor, the QoL armor bans and the five Top armors, always; alternatives "better tiers for later kills"
// (never Top) and "any non-Top armor"). Research: the read-only armor study of 2026-10-24 (armor table 0x085063B0,
// 20-byte records, ids 0x00-0x18 body armor; Fuse's startarm tiers; the starter immediate 0x0801457E; owned counts
// 0x020132EF + id). Module weaponPerKill (src-asm/diamond/weaponPerKill/weapon_kill.asm): this mod is its second
// consumer (option block ak_opts, RAM block 0x0203F740; the kill detection, resync / adopt and kill numbers are
// shared with the weapon), so it adds no hook and no slot. Contract: docs/DIAMONDSOUL.md.
//
// Patch time (here): the pool (from the starting armor, the QoL armor bans and the Top list), the kill table (or
// per-boss table / roll pool) from this mod's own RNG streams (armorPerKill/kills, armorPerKill/bosses: switching the
// armor on never changes the weapon's tables; only the roll test mode draws at the kill, from the core's one PRNG that
// both consumers share), the option block ak_opts, the mirror (the QoL gear-reset literal has one
// owner: the weapon mod when it is applied with its mirror on, else this one; the module's copy fills +8 with the
// armor) and the spoiler lines. No vanilla restore: Fuse never changes armor stats or names (it only writes prices at
// record +4). Run time (weapon_kill.asm): the frame hook equips the table's armor (EquipInitialItems slot 0) at the
// first safe frame after the weapon, and shows its name after the weapon's.

import type { Bytes, FuseSettings, QolSettings } from '../../types';
import type { DsModImpl } from '../api';
import { DiamondError, hex32 } from '../errors';
import {
  ITEM_STRING_TABLE,
  WK_KILL_SLOTS,
  WK_BOSS_SLOTS,
  WK_POOL_SLOTS,
  WK_PICKUP_SOUND,
  WK_RAM,
  countedBosses,
  gameString,
  gearResetMirror,
  killMask,
  rollItems,
  wkOptionBlock,
  type WkOptions,
  type WkOrder,
  type WkPool,
} from './weaponPerKill';

const GBA = 0x08000000;

// ------------------------------------------------------------------------------------------------ game data
/** Armor / accessory records (DSVEdit ARMOR_FORMAT): 45 x 20 bytes; ids 0x00-0x18 body armor, 0x19-0x2C accessories. */
export const ARMOR_TABLE = 0x085063b0;
export const ARMOR_RECORD_SIZE = 20;
/** Body armor only (EquipInitialItems slot 0; record +8 = 0). */
export const ARMOR_COUNT = 25;
/** u8 defense in an armor record (+0x0A attack is always 0). */
export const ARMOR_DEF_OFFSET = 0x0b;
/** Init_Player's `movs r1,#<starting armor>`; Fuse startarm writes the immediate (0x0801457F holds 0x21 = movs r1). */
export const START_ARMOR_IMM = 0x0801457e;
/** Owned armor and accessory counts (one byte per id; Init_Player gives the starting armor through 0x08014614). */
export const OWNED_ARMOR = 0x020132ef;
/** Equipped body armor (PlayerStruct 0x0201325C + 0x10; 0x0201326D is the accessory). */
export const EQUIPPED_ARMOR = 0x0201326c;

/**
 * Fuse startarm tiers (docs/re/fuse-logic.md 11; resolved again from the 20260913 beta bundle on 2026-10-24: the same
 * members), sorted by id (only membership matters: our own stream draws from them).
 */
export const FUSE_ARMOR_TIERS = {
  RandLow: [0x01, 0x02, 0x03, 0x09, 0x0a, 0x11],
  RandMid: [0x04, 0x05, 0x0b, 0x0c, 0x10, 0x18],
  RandHigh: [0x07, 0x0d, 0x0e, 0x12, 0x15, 0x16],
  RandTop: [0x08, 0x0f, 0x13, 0x14, 0x17],
  RandAny: Array.from({ length: ARMOR_COUNT }, (_, i) => i),
} as const;
export type FuseArmorTier = keyof typeof FUSE_ARMOR_TIERS;
/**
 * The five Top armors (Dracula's Tunic, Eversing, Death's Robe, Demon's Mail, Blocking Mail): never handed out at a boss
 * kill, whatever the pool (the site owner's decision of 2026-10-24).
 */
export const TOP_ARMORS: readonly number[] = FUSE_ARMOR_TIERS.RandTop;
/**
 * Escalating schedule (never Top): 1-3 Low, 4-6 Mid, 7+ High, counted in kills by kill number and, by boss, in the
 * boss's place among the counted bosses of a vanilla game (countedBosses: Creaking Skull first, Graham last).
 */
export const ARMOR_ESCALATE: readonly FuseArmorTier[] = ['RandLow', 'RandLow', 'RandLow', 'RandMid', 'RandMid', 'RandMid', 'RandHigh'];

// ------------------------------------------------------------------------------------------------ layout (weapon_kill.asm)
/**
 * The armor consumer's RAM block (DS_RAM_WEAPONPERKILL_1 = 0x0203F740): its fields at the weapon's offsets (WK_RAM);
 * the shared state (magic, done, stamps, epoch, fakeSeen, the starting-gear copy, resyncs, adopts, popGap) is only in
 * the weapon's block.
 */
export const AK_RAM = {
  base: 0x0203f740,
  pending: 0x0203f746,
  lastId: 0x0203f750,
  grants: 0x0203f751,
  fakePending: 0x0203f755,
  fakes: 0x0203f756,
  lastIndex: 0x0203f757,
  wait: 0x0203f75a,
  nextK: 0x0203f75d,
  popup: 0x0203f75e,
  popDefer: 0x0203f75f,
  popWait: 0x0203f760,
  popShown: 0x0203f762,
  size: 0x28,
} as const;
/** The armor's byte of the starting-gear copy the re-pointed QoL reset reads (+8). */
export const AK_MIRROR = WK_RAM.mirror + 8;

// ------------------------------------------------------------------------------------------------ ROM readers
const rd8 = (rom: Bytes, a: number) => rom[a - GBA]!;
const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);

export interface ArmorInfo {
  id: number;
  name: string;
  def: number;
}

/** Name and defense of every body armor as this ROM has them. */
export function readArmors(rom: Bytes): ArmorInfo[] {
  const out: ArmorInfo[] = [];
  for (let a = 0; a < ARMOR_COUNT; a++) {
    const rec = ARMOR_TABLE + a * ARMOR_RECORD_SIZE;
    out.push({ id: a, name: gameString(rom, rd16(rom, ITEM_STRING_TABLE + rd16(rom, rec) * 2)), def: rd8(rom, rec + ARMOR_DEF_OFFSET) });
  }
  return out;
}

/** The ROM's starting armor (the Init_Player immediate), or null when the instruction is not `movs r1,#imm`. */
export function startingArmor(rom: Bytes): number | null {
  return rd8(rom, START_ARMOR_IMM + 1) === 0x21 ? rd8(rom, START_ARMOR_IMM) : null;
}

// ------------------------------------------------------------------------------------------------ the pool
/**
 * Fuse's starting-armor tier: the startarm option; 'Vanilla' (Casual Clothes, below every tier) or unknown -> Low;
 * 'RandTop' -> High (the Top armors are never handed out).
 */
export function starterArmorTier(fuse: FuseSettings | undefined): FuseArmorTier {
  const v = fuse?.options?.startarm;
  if (v === 'RandTop') return 'RandHigh';
  return v && v in FUSE_ARMOR_TIERS ? (v as FuseArmorTier) : 'RandLow';
}

/** The tier for kill index k (0-based). */
export function armorScheduleTier(pool: WkPool, k: number, starter: FuseArmorTier): FuseArmorTier {
  if (pool === 'any') return 'RandAny';
  if (pool === 'escalate') return ARMOR_ESCALATE[Math.min(k, ARMOR_ESCALATE.length - 1)]!;
  return starter;
}

/** The pool rules: an armor may be given unless it is the ROM's starter, banned by the QoL patch or a Top armor. */
export function armorFilter(o: { starter: number | null; bans: readonly number[] }): { ok(a: number): boolean; reason(a: number): 'starter' | 'banned' | 'top' | null } {
  const bans = new Set(o.bans);
  const reason = (a: number) => (a === o.starter ? 'starter' : bans.has(a) ? 'banned' : TOP_ARMORS.includes(a) ? 'top' : null);
  return { ok: (a) => a >= 0 && a < ARMOR_COUNT && reason(a) === null, reason };
}

/** Rolls `n` armors with rollSequence's rules (the tier, no repeat while it lasts, never twice in a row; fallback: any allowed). */
export function rollArmor(n: number, tierAt: (k: number) => FuseArmorTier, ok: (a: number) => boolean, rng: { int(n: number): number }): number[] {
  return rollItems(n, (k) => FUSE_ARMOR_TIERS[tierAt(k)], FUSE_ARMOR_TIERS.RandAny, ok, rng);
}

// ------------------------------------------------------------------------------------------------ the mod
const TIER_LABEL: Record<FuseArmorTier, string> = { RandLow: 'Low', RandMid: 'Mid', RandHigh: 'High', RandTop: 'Top', RandAny: 'Any' };

export const armorPerKill: DsModImpl = {
  id: 'armorPerKill',
  implemented: true,
  apply(api) {
    const p = api.params;
    const order: WkOrder = p.order === 'byKill' ? 'byKill' : p.order === 'roll' ? 'roll' : 'byBoss';
    const pool: WkPool = p.pool === 'escalate' ? 'escalate' : p.pool === 'any' ? 'any' : 'starter';
    const countJulius = p.countJulius !== false;
    const countGraham = p.countGraham !== false;
    const own = p.own !== false;
    const qol: QolSettings | null | undefined = api.ctx.qol;
    const bans = (qol?.equipmentBans?.armor ?? []).filter((a) => Number.isInteger(a) && a >= 0 && a < ARMOR_COUNT);
    const starter = startingArmor(api.input);
    if (starter === null) {
      throw new DiamondError(
        'MOD_PRECHECK',
        `${api.def.title}: the starting armor at ${hex32(START_ARMOR_IMM)} is not the game's "movs r1,#armor" any more; another patch changed Init_Player. Turn this mod off or remove that patch.`,
        api.id,
        START_ARMOR_IMM,
      );
    }
    const fuseTier = api.ctx.fuse?.options?.startarm;
    const startTier = starterArmorTier(api.ctx.fuse);
    const filter = armorFilter({ starter, bans });
    const mask = killMask(countJulius, countGraham);
    const bosses = countedBosses(countJulius, countGraham);
    const n = bosses.length;

    let kill: number[] = [];
    let boss: number[] = [];
    let rollPool: number[] = [];
    const tierAt = (k: number) => armorScheduleTier(pool, k, startTier);
    const tiersUsed: FuseArmorTier[] = pool === 'escalate' ? ['RandLow', 'RandMid', 'RandHigh'] : [armorScheduleTier(pool, 0, startTier)];
    if (order === 'byKill') {
      // all 12 entries, as for the weapon: the DEBUG gym can kill bosses again, and past the 12th the table starts again
      kill = rollArmor(WK_KILL_SLOTS, tierAt, filter.ok, api.rng('kills'));
    } else if (order === 'byBoss') {
      const seq = rollArmor(n, tierAt, filter.ok, api.rng('bosses'));
      boss = Array<number>(WK_BOSS_SLOTS).fill(0xff);
      bosses.forEach((b, i) => (boss[b.flagBit] = seq[i]!));
    } else {
      rollPool = [...new Set(tiersUsed.flatMap((t) => [...FUSE_ARMOR_TIERS[t]]))].filter(filter.ok).slice(0, WK_POOL_SLOTS);
    }

    // mirror: the weapon mod owns the QoL literal when it is applied with its mirror on; the copy's +8 follows the armor
    const gm = gearResetMirror(api, p.mirror !== false, 'armor');

    const o: WkOptions = {
      order,
      own,
      showName: p.showName !== false,
      sound: p.sound !== false,
      mirror: gm.on,
      test: api.testBuild,
      mask,
      soundId: WK_PICKUP_SOUND,
      kill,
      boss,
      pool: rollPool,
    };
    api.writeAt('weaponPerKill', 'ak_opts', 0, wkOptionBlock(o));

    // spoiler: every patch-time roll, with the names and defense of the finished ROM
    const armors = readArmors(api.rom);
    const name = (a: number) => (a < ARMOR_COUNT ? armors[a]!.name : 'no change');
    const a = (x: number) => (x < ARMOR_COUNT ? `${name(x)} (DEF ${armors[x]!.def})` : 'no change');
    const tierText = fuseTier === 'RandTop' ? 'Fuse starting-armor tier Top -> High (Top armors are never given)' : `Fuse starting-armor tier ${TIER_LABEL[startTier]}`;
    // escalate by boss: the tier index is the boss's place among the counted bosses of a vanilla game, not the kill
    // number (the review of 2026-10-24)
    const byPlace = (['RandLow', 'RandMid', 'RandHigh'] as const)
      .map((t) => {
        const names = bosses.filter((_, i) => tierAt(i) === t).map((b) => b.name);
        return names.length === 0 ? null : `${TIER_LABEL[t]} for ${names.length === 1 ? names[0] : `${names[0]} to ${names[names.length - 1]}`}`;
      })
      .filter(Boolean)
      .join(', ');
    const escalateText = order === 'byBoss' ? `escalating tiers by the boss's place in a vanilla game (${byPlace})` : 'escalating tiers (kills 1-3 Low, 4-6 Mid, 7+ High)';
    const poolText = pool === 'starter' ? tierText : pool === 'escalate' ? escalateText : 'any body armor but the Top tier';
    const counted = [countJulius ? 'Julius' : null, countGraham ? 'Graham' : null].filter(Boolean);
    const notCounted = [countJulius ? null : 'Julius', countGraham ? null : 'Graham'].filter(Boolean);
    const countText = `${counted.length ? `, ${counted.join(' and ')} count${counted.length === 1 ? 's' : ''}` : ''}${notCounted.length ? `, ${notCounted.join(' and ')} ${notCounted.length === 1 ? 'does' : 'do'} not count` : ''}`;
    const head = `Armor per boss kill (${order === 'byKill' ? 'by kill number' : order === 'byBoss' ? 'by boss' : 'rolled at each kill (test)'}, ${poolText}${countText})`;
    if (order === 'byKill') api.spoiler(`${head}: ${kill.slice(0, n).map((x, i) => `${i + 1} ${a(x)}`).join(', ')}`);
    else if (order === 'byBoss') api.spoiler(`${head}: ${bosses.map((b) => `${b.name} ${a(boss[b.flagBit]!)}`).join(', ')}`);
    else api.spoiler(`${head}: pool of ${rollPool.length}: ${rollPool.map((x) => name(x)).join(', ')}`);
    const details: string[] = [`starting armor ${name(starter)} excluded`];
    if (bans.length) details.push(`QoL armor bans excluded: ${bans.map(name).join(', ')}`);
    details.push(`Top armors never given: ${TOP_ARMORS.map(name).join(', ')}`);
    details.push(
      gm.on
        ? `the QoL gear reset returns to the newest armor (literal ${hex32(gm.at!)} -> RAM ${hex32(WK_RAM.mirror)}, armor at ${hex32(AK_MIRROR)}${gm.owner ? '' : '; the literal re-pointed by the weapon mod'})`
        : 'the QoL gear reset (if any) keeps the ROM starting armor',
    );
    const extras = [own ? 'owned' : 'not added to the inventory', o.showName ? 'name shown (after the weapon\'s)' : 'no name', o.sound ? 'pickup sound' : 'silent'];
    if (o.test) extras.push('test build: the gym mailbox fakeKill grants the next armor');
    api.spoiler(`Armor per boss kill: ${details.join('; ')}; ${extras.join(', ')}`);
    if (o.test && order === 'byKill' && n < WK_KILL_SLOTS) {
      api.spoiler(`Armor per boss kill (test build): kills past the ${n}th through the gym continue with ${kill.slice(n).map((x, i) => `${n + i + 1} ${a(x)}`).join(', ')}, then from 1 again`);
    }
    const poolIds = new Set<number>(tiersUsed.flatMap((t) => FUSE_ARMOR_TIERS[t].filter(filter.ok)));
    for (const x of [...kill, ...boss, ...rollPool]) if (x < ARMOR_COUNT) poolIds.add(x);
    const poolList = [...poolIds].sort((x, y) => x - y);
    api.spoiler(`Armor per boss kill: pool of ${poolList.length}: ${poolList.map(a).join(', ')}`);
    if ((order === 'byKill' && kill.slice(0, n).some((x) => x === 0xff)) || (order === 'byBoss' && bosses.some((b) => boss[b.flagBit] === 0xff)) || (order === 'roll' && rollPool.length === 0)) {
      api.warn(`${api.def.title}: the exclusions leave no armor for some kills; those kills keep the current armor.`);
    }
  },
};
