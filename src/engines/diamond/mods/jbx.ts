// JB-X (2026-11-07, the site owner's request): fusecv's JB-X patch for Fuse (aos_jb-x.ips; Julius Belmont - X, after
// Metroid Fusion's SA-X: Julius hunts the player in every room) as our own module, nothing of the patch copied. Module
// jbx (src-asm/diamond/jbx/jbx.asm; slot 0x087BC600, RAM 0x0203F770, an 8-byte stub at the end of LoadRoomEntities
// 0x0800F71C, hook bit 12 without a frame hook). Research: docs/re/diamond/jbx.md. Contract: docs/DIAMONDSOUL.md.
//
// Patch time (here): the final ROM's room list (the 12 sector room lists, one array of 343 room pointers) and each
// room's tags (boss: the core's boss rule; save, warp and event objects; the game's transition-room list), the 13
// areas (the sectors, with the Underground Cemetery out of sector 7), the rooms Julius may come into (every room but
// the boss and warp rooms; one rolled room per area; or the eligible rooms of one rolled area; the rolled modes leave
// out boss, event, warp and transition rooms), the option block (room list, allowed bitmap, the saved kill bits'
// offsets), the stub, the spoiler. Refuses a ROM in which Julius or the vanilla code the module enters was changed.
// Run time (jbx.asm): the spawner on each room load, Julius on the noted spot, the kill path, the saved kill bits.
//
// His own stats (2026-11-10, the site owner's request): when Fuse rolled the enemy stats, the Julius who comes into the
// rooms would show the roll of the Garden fight (enemy record 0x6E and its name popup) long before that fight. So he
// then gets a roll of his own (jbxStatsRoll: Fuse's kind of boss roll on the game's own Julius, from our own stream) in
// a private enemy record, a name popup of his own ("JB-X" and his tags), and a kill of him no longer fills Julius's
// Enemy Data entry. Three more sites, written only then.

import type { Bytes } from '../../types';
import { DS_BOSSES } from '../../../core/diamond/bosses';
import { crc32 } from '../../../core/rom';
import type { DsModImpl } from '../api';
import { DiamondError, hex32 } from '../errors';
import type { DsRng } from '../rng';
import { FUSE_ELEMENT_GLYPHS, readableText, stringRecord } from './enemySpeed';
import { readRooms } from './gym';
import { ENEMY_RECORD, ENEMY_TABLE, JULIUS } from './juliusTwin';

const MOD = 'jbx';
const GBA = 0x08000000;

/** The site (layout.json jbxRoomLoad): the end of LoadRoomEntities, after the room's entities were created. */
export const JBX_SITE = 0x0800f71c;
/** Option block jbx_opts (jbx.asm JBO_*). */
export const JBX_OPT = Object.freeze({ mode: 0x00, flags: 0x01, count: 0x02, rooms: 0x04, allowed: 0x08, killOffsets: 0x34, record: 0x8c, size: 0xb0 });
/** JBF_* (JBX_OPT.flags). */
export const JBX_FLAG = Object.freeze({ area: 0x01, ownStats: 0x02 });
/** The fields of an enemy record (0x24 bytes) the game reads from his private one (JBX_OPT.record; jbx.asm REC_*). */
export const JBX_REC = Object.freeze({ hp: 0x0c, atk: 0x13, def: 0x14, weak: 0x1a, resist: 0x1c });
/**
 * His own stats' sites (layout.json jbxCalcRecord, jbxGrandCross, jbxNameStr): the enemy-record lookups of
 * CalcDamageToEnemy (weaknesses and resistances) and of his Grand Cross line (a third of the record's HP), and the
 * pointer of string 0x68F, which no text of the game uses: his own name popup.
 */
export const JBX_STAT_SITES = Object.freeze({ calcRecord: 0x0806b7f4, grandCross: 0x080d00b4, nameStr: 0x08508574 });
export const JBX_NAME_STRING = 0x68f;
/** Room of the name string in the slot (jbx.asm JB_NAME_BYTES). */
export const JBX_NAME_BYTES = 32;
/** RAM block DS_RAM_JBX (jbx.asm JBR_*). */
export const JBX_RAM = Object.freeze({
  live: 0x00,
  gcSnap: 0x01,
  status: 0x02,
  room: 0x04,
  loads: 0x06,
  spawners: 0x08,
  julius: 0x0a,
  failed: 0x0c,
  kills: 0x0e,
  removed: 0x10,
  holds: 0x12,
  frame: 0x14,
  entity: 0x18,
  killRoom: 0x1c,
  size: 0x20,
});
/** JBS_* (JBX_RAM.status). */
export const JBX_STATUS = ['none', 'off', 'not listed', 'not allowed', 'killed before', 'no slot', 'spawner', 'Julius', 'create failed', 'lethal hit', 'removing', 'removed'] as const;
/** Spawner and removal timing (jbx.asm JB_SAMPLE_UPDATES, JB_SPAWN_UPDATES, JB_DIE_FRAMES, JB_DIE_SOUND, JB_UNSAFE). */
export const JBX_TIMING = Object.freeze({ sampleUpdates: 30, spawnUpdates: 120, dieFrames: 0x40, dieSound: JULIUS.fallSound, unsafeStates: [1, 8, 9, 12, 13] as readonly number[] });
/** His palette (JuliusBelmontCreate's FUN_0806E0D0 argument, the literal at 0x080CFB08): the spawner waits for its slot. */
export const JBX_PALETTE = 0x0820c028;
export const JBX_PALETTE_LITERAL = 0x080cfb08;
/**
 * The vanilla code jbx_on_damaged enters for a hit Julius survives: his on-damaged callback from 0x080D1A7C to its
 * return (0x60 bytes). CRC32 of the clean ROM's bytes (a checksum, not ROM bytes).
 */
export const JBX_HURT_TAIL = Object.freeze({ start: 0x080d1a7c, len: 0x60, crc32: 0xb6ad9bc3 });

/** The registry's modes, in their frozen order (the option block's mode byte is the index). */
export const JBX_MODES = ['everyRoom', 'roomPerArea', 'oneArea'] as const;
export type JbxMode = (typeof JBX_MODES)[number];

/** The game's room lists: the word at 0x08001990 points to the 12 sector list pointers; the lists lie one after the other. */
export const JBX_SECTOR_LIST_PTR = 0x08001990;
export const JBX_ROOM_COUNTS: readonly number[] = [45, 17, 22, 29, 22, 15, 35, 56, 23, 26, 12, 41];
/** The transition rooms (they join two areas): the word at 0x080017DC points to a null-terminated room-pointer list. */
export const JBX_TRANSITION_LIST_PTR = 0x080017dc;
/** Special objects (entity type 2) that tag a room. */
export const JBX_SPECIAL = Object.freeze({ save: 0x1c, warp: 0x1f, event: 0x20 });

/** The 13 areas: the 12 sectors and the Underground Cemetery (the game's area-name popup 12), in the rolls' order. */
export const JBX_AREAS: readonly { key: string; name: string }[] = [
  { key: 'castleCorridor', name: 'Castle Corridor' },
  { key: 'chapel', name: 'Chapel' },
  { key: 'study', name: 'Study' },
  { key: 'danceHall', name: 'Dance Hall' },
  { key: 'innerQuarters', name: 'Inner Quarters' },
  { key: 'floatingGarden', name: 'Floating Garden' },
  { key: 'clockTower', name: 'Clock Tower' },
  { key: 'reservoir', name: 'Underground Reservoir' },
  { key: 'arena', name: 'The Arena' },
  { key: 'topFloor', name: 'Top Floor' },
  { key: 'forbiddenArea', name: 'Forbidden Area' },
  { key: 'chaoticRealm', name: 'Chaotic Realm' },
  { key: 'cemetery', name: 'Underground Cemetery' },
];
/**
 * The Underground Cemetery: its rooms are filed in sector 7 (the Reservoir). A fixed list of ours (from the vanilla door
 * graph behind 7:10 - 7:13), not searched in the final ROM: Fuse's area randomizer may rewire that door.
 */
export const JBX_CEMETERY = Object.freeze({ sector: 7, rooms: [13, 16, 22, 34, 35, 36, 37, 41, 51, 52, 53, 54, 55] as readonly number[] });

/**
 * Where the 344 kill bits live: byte j of the bit array at 0x02000000 + JBX_KILL_OFFSETS[j]. The explored-map
 * "visited" bits of map cells no room covers, which the game saves with the file and clears on a new game (layout.json
 * savedRam.jbxKills): byte 3 of the A-word of x 32..63 of rows 0..38 (cells x 56..63), then cells x 40..55 of rows 36
 * and 37. Row 39 is the QoL Doppelganger's.
 */
export const JBX_KILL_OFFSETS: readonly number[] = [...Array.from({ length: 39 }, (_, j) => 0x1f7 + 8 * j), 0x315, 0x316, 0x31d, 0x31e];

export interface JbxRoom {
  /** Flat index: the room's position in the room list (sector prefix + room). */
  k: number;
  sector: number;
  room: number;
  ptr: number;
  /** JBX_AREAS index. */
  area: number;
  boss: boolean;
  warp: boolean;
  event: boolean;
  save: boolean;
  transition: boolean;
}

export interface JbxRooms {
  /** Address of the room list (the first sector's list). */
  list: number;
  rooms: JbxRoom[];
}

const rdOk = (rom: Bytes, a: number, n: number) => a >= GBA && a + n <= GBA + rom.length;
const rd32 = (rom: Bytes, a: number) => (rdOk(rom, a, 4) ? (rom[a - GBA]! | (rom[a - GBA + 1]! << 8) | (rom[a - GBA + 2]! << 16) | (rom[a - GBA + 3]! << 24)) >>> 0 : 0);
const refuse = (msg: string, addr: number | null = null): never => {
  throw new DiamondError('MOD_PRECHECK', `JB-X: ${msg}`, MOD, addr);
};
const BOSS_IDS = new Set(DS_BOSSES.map((b) => b.enemyId));
export const jbxRoomName = (r: Pick<JbxRoom, 'sector' | 'room'>): string => `${r.sector}:${r.room}`;

/**
 * The room list and every room's tags in a ROM (the final one: after Fuse, the QoL and the palette). Refuses a ROM whose
 * sector lists are not the game's one array of 343 distinct room pointers (the run-time index is a position in it).
 */
export function readJbxRooms(rom: Bytes): JbxRooms {
  const sectors = rd32(rom, JBX_SECTOR_LIST_PTR);
  if (!rdOk(rom, sectors, 4 * JBX_ROOM_COUNTS.length)) refuse(`the sector list (${hex32(sectors)}, from ${hex32(JBX_SECTOR_LIST_PTR)}) is not in the ROM.`, JBX_SECTOR_LIST_PTR);
  const list = rd32(rom, sectors);
  let prefix = 0;
  for (let s = 0; s < JBX_ROOM_COUNTS.length; s++) {
    if (rd32(rom, sectors + 4 * s) !== list + 4 * prefix) refuse(`the room list of sector ${s} does not follow the one before (another patch moved the room lists).`, sectors + 4 * s);
    prefix += JBX_ROOM_COUNTS[s]!;
  }
  if (!rdOk(rom, list, 4 * prefix)) refuse(`the room list ${hex32(list)} is not in the ROM.`, list);
  const byPtr = new Map<number, number>();
  const rooms: JbxRoom[] = [];
  const detail = new Map(readRooms(rom).map((r) => [r.ptr, r]));
  let k = 0;
  for (let s = 0; s < JBX_ROOM_COUNTS.length; s++) {
    for (let i = 0; i < JBX_ROOM_COUNTS[s]!; i++, k++) {
      const ptr = rd32(rom, list + 4 * k);
      if (!rdOk(rom, ptr, 0x24)) refuse(`room ${s}:${i} points outside the ROM (${hex32(ptr)}).`, list + 4 * k);
      if (byPtr.has(ptr)) refuse(`rooms ${jbxRoomName(rooms[byPtr.get(ptr)!]!)} and ${s}:${i} share the room header ${hex32(ptr)}.`, list + 4 * k);
      byPtr.set(ptr, k);
      const ents = detail.get(ptr)?.entities ?? [];
      const special = (sub: number) => ents.some((e) => e.type === 2 && e.sub === sub);
      rooms.push({
        k,
        sector: s,
        room: i,
        ptr,
        area: s === JBX_CEMETERY.sector && JBX_CEMETERY.rooms.includes(i) ? 12 : s,
        // the core's boss rule (ds_scan_room): an enemy of the boss table with var A != 0
        boss: ents.some((e) => e.type === 1 && e.varA !== 0 && BOSS_IDS.has(e.sub)),
        warp: special(JBX_SPECIAL.warp),
        event: special(JBX_SPECIAL.event),
        save: special(JBX_SPECIAL.save),
        transition: false,
      });
    }
  }
  const tl = rd32(rom, JBX_TRANSITION_LIST_PTR);
  for (let i = 0; i < 64 && rdOk(rom, tl + 4 * i, 4); i++) {
    const p = rd32(rom, tl + 4 * i);
    if (p === 0) break;
    const t = byPtr.get(p);
    if (t !== undefined) rooms[t]!.transition = true;
  }
  // the room the real Julius fights in must be found (and so left out), or the rule cannot be trusted
  const juliusRoom = rooms.find((r) => detail.get(r.ptr)?.entities.some((e) => e.type === 1 && e.sub === JULIUS.id && e.varA !== 0));
  if (!juliusRoom?.boss) refuse("no room of this ROM holds Julius's own fight (enemy 0x6E with var A != 0), so the boss rooms cannot be told apart.");
  return { list, rooms };
}

/** Every room mode: every room but the boss rooms and the warp rooms (cutscene, save and transition rooms included). */
export const jbxEveryRoom = (rooms: readonly JbxRoom[]): number[] => rooms.filter((r) => !r.boss && !r.warp).map((r) => r.k);

/** The rolled modes' rooms per area (JBX_AREAS order, ascending): no boss, cutscene (event), warp or transition room. */
export function jbxEligible(rooms: readonly JbxRoom[]): number[][] {
  const out: number[][] = JBX_AREAS.map(() => []);
  for (const r of rooms) if (!r.boss && !r.event && !r.warp && !r.transition) out[r.area]!.push(r.k);
  return out;
}

export interface JbxPlan {
  mode: JbxMode;
  /** The rooms Julius may come into (flat indices, ascending). */
  allowed: number[];
  /** The rolled room of each area (JBX_AREAS order; drawn in every mode). */
  perArea: number[];
  /** The rolled area (drawn in every mode). */
  area: number;
  eligible: number[][];
}

/**
 * The allowed rooms of a mode. Both rolls are drawn in every mode, each from its own stream (`room/<area key>` per
 * area, `area`), so the rolls of one mode never depend on the mode chosen.
 */
export function jbxPlan(rooms: readonly JbxRoom[], mode: JbxMode, rng: (sub: string) => DsRng): JbxPlan {
  const eligible = jbxEligible(rooms);
  JBX_AREAS.forEach((a, i) => {
    if (!eligible[i]!.length) refuse(`the area ${a.name} has no room that is not a boss, cutscene, warp or transition room.`);
  });
  const perArea = JBX_AREAS.map((a, i) => rng(`room/${a.key}`).pick(eligible[i]!));
  const area = rng('area').pick(JBX_AREAS.map((_, i) => i));
  const allowed = mode === 'everyRoom' ? jbxEveryRoom(rooms) : mode === 'roomPerArea' ? [...perArea].sort((x, y) => x - y) : [...eligible[area]!];
  return { mode, allowed, perArea, area, eligible };
}

export interface JbxStats {
  hp: number;
  atk: number;
  def: number;
  /** Element bits (JBX_ELEMENTS) and the game's other bits above them. */
  weak: number;
  resist: number;
}

/** The game's own Julius (enemy record 0x6E of the clean ROM): what his own roll starts from. */
export const JBX_BASE_STATS: Readonly<JbxStats> = Object.freeze({ hp: 6000, atk: 95, def: 80, weak: 0, resist: 0x0fe0 });
/** The elements Fuse rolls (bit i of the weak / resist words), with the glyph of each in Fuse's font. */
export const JBX_ELEMENTS: readonly { name: string; bit: number; glyph: number }[] = Object.entries(FUSE_ELEMENT_GLYPHS).map(([glyph, name], i) => ({ name, bit: 1 << i, glyph: Number(glyph) }));
const ELEMENT_BITS = 0x1ff;
/** Fuse's ranges: a raised stat is 140-200 % of the game's, a lowered one 50-80 %; its caps and floors. */
export const JBX_STAT_ROLL = Object.freeze({ rounds: 3, upMin: 140, upSpan: 61, downMin: 50, downSpan: 31, hpMax: 9999, byteMax: 255 });

export interface JbxStatsRoll extends JbxStats {
  /** Fuse's tags, in its order ("+Hp", "-At", ...; the element lists as glyph codes). */
  tags: number[];
  /** His name popup: "JB-X" and the tags. */
  name: number[];
}

/**
 * His own roll, of Fuse's kind for a boss (EnemyStatRandomizer; nothing of Fuse's stream): three rounds, each takes
 * a change with 3 in 4 (HP up / down weight 8, attack and defence up / down weight 4, each element not yet weak /
 * resistant weight 1; a change takes its opposite out), and the last round must take one that makes him harder when
 * none did. `elementOnly` (Fuse's RandomElementOnly) leaves HP, attack and defence alone.
 */
export function jbxStatsRoll(base: Readonly<JbxStats>, elementOnly: boolean, rng: DsRng): JbxStatsRoll {
  type Mod = { key: string; pair: string; harder: boolean; weight: number };
  let list: Mod[] = [];
  const pair = (up: string, down: string, weight: number) => list.push({ key: up, pair: down, harder: true, weight }, { key: down, pair: up, harder: false, weight });
  if (!elementOnly) {
    pair('+Hp', '-Hp', 8);
    pair('+At', '-At', 4);
    if (base.def !== 0) pair('+Df', '-Df', 4);
  }
  JBX_ELEMENTS.forEach((e, i) => {
    if (!(base.weak & e.bit)) list.push({ key: `W${i}`, pair: `R${i}`, harder: false, weight: 1 });
    if (!(base.resist & e.bit)) list.push({ key: `R${i}`, pair: `W${i}`, harder: true, weight: 1 });
  });
  const chosen = new Set<string>();
  let harder = false;
  for (let round = 0; round < JBX_STAT_ROLL.rounds; round++) {
    const forced = round === JBX_STAT_ROLL.rounds - 1 && !harder;
    const pool: Mod[] = forced ? list.filter((m) => m.harder) : list;
    if (!pool.length || !(rng.int(4) < 3 || forced)) continue;
    let at = rng.int(pool.reduce((n, m) => n + m.weight, 0));
    const mod: Mod = pool.find((m) => (at -= m.weight) < 0)!;
    chosen.add(mod.key);
    harder ||= mod.harder;
    list = list.filter((m) => m.key !== mod.key && m.key !== mod.pair);
  }
  const R = JBX_STAT_ROLL;
  const scale = (v: number, up: string, down: string, max: number, min: number) =>
    chosen.has(up) ? Math.min(max, Math.floor((v * (R.upMin + rng.int(R.upSpan))) / 100)) : chosen.has(down) ? Math.max(min, Math.floor((v * (R.downMin + rng.int(R.downSpan))) / 100)) : v;
  const hp = scale(base.hp, '+Hp', '-Hp', R.hpMax, 1);
  const atk = scale(base.atk, '+At', '-At', R.byteMax, 1);
  const def = scale(base.def, '+Df', '-Df', R.byteMax, 0);
  let weak = base.weak & ELEMENT_BITS;
  let resist = base.resist & ELEMENT_BITS;
  const glyphs = { W: [] as number[], R: [] as number[] };
  JBX_ELEMENTS.forEach((e, i) => {
    if (chosen.has(`W${i}`)) {
      weak |= e.bit;
      resist &= ~e.bit;
      glyphs.W.push(e.glyph);
    }
    if (chosen.has(`R${i}`)) {
      resist |= e.bit;
      weak &= ~e.bit;
      glyphs.R.push(e.glyph);
    }
  });
  const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0));
  const parts: number[][] = [];
  for (const k of ['+Hp', '-Hp', '+At', '-At', '+Df', '-Df']) if (chosen.has(k)) parts.push(ascii(k));
  if (glyphs.W.length) parts.push([...ascii('W-'), ...glyphs.W]);
  if (glyphs.R.length) parts.push([...ascii('R-'), ...glyphs.R]);
  const tags = parts.flatMap((p, i) => (i ? [0x2c, ...p] : p));
  return {
    hp,
    atk,
    def,
    weak: (base.weak & ~ELEMENT_BITS) | weak,
    resist: (base.resist & ~ELEMENT_BITS) | resist,
    tags,
    name: [...ascii('JB-X'), ...(tags.length ? [0x20, ...tags] : [])],
  };
}

/** The option block jbx_opts; `stats` (his own roll) sets JBF_OWNSTATS and fills his private enemy record. */
export function jbxOptionBlock(o: { mode: JbxMode; list: number; count: number; allowed: readonly number[]; stats?: Readonly<JbxStats> }): Uint8Array {
  const b = new Uint8Array(JBX_OPT.size);
  const v = new DataView(b.buffer);
  b[JBX_OPT.mode] = JBX_MODES.indexOf(o.mode);
  b[JBX_OPT.flags] = (o.mode === 'oneArea' ? JBX_FLAG.area : 0) | (o.stats ? JBX_FLAG.ownStats : 0);
  if (o.stats) {
    v.setUint16(JBX_OPT.record + JBX_REC.hp, o.stats.hp, true);
    b[JBX_OPT.record + JBX_REC.atk] = o.stats.atk;
    b[JBX_OPT.record + JBX_REC.def] = o.stats.def;
    v.setUint16(JBX_OPT.record + JBX_REC.weak, o.stats.weak, true);
    v.setUint16(JBX_OPT.record + JBX_REC.resist, o.stats.resist, true);
  }
  v.setUint16(JBX_OPT.count, o.count, true);
  v.setUint32(JBX_OPT.rooms, o.list >>> 0, true);
  for (const k of o.allowed) b[JBX_OPT.allowed + (k >> 3)]! |= 1 << (k & 7);
  JBX_KILL_OFFSETS.forEach((off, j) => v.setUint16(JBX_OPT.killOffsets + 2 * j, off, true));
  return b;
}

/**
 * Julius and the vanilla code the module enters must be the game's: his enemy-table create / update functions, the
 * on-damaged callback his create installs (whose not-killed part jbx_on_damaged enters: compared with the clean ROM
 * when the caller has it, else with its CRC32), the palette his create loads (the spawner waits for its slot).
 */
export function jbxPrecheck(rom: Bytes, cleanRom?: Bytes): void {
  const e = ENEMY_TABLE + JULIUS.id * ENEMY_RECORD;
  if (rd32(rom, e) !== JULIUS.create || rd32(rom, e + 4) !== JULIUS.update) refuse('Julius (enemy 0x6E) no longer has his original create / update functions in this ROM; an IPS patch or another tool changed him.', e);
  if (rd32(rom, JULIUS.onDamagedLiteral) !== JULIUS.onDamaged) refuse("Julius's on-damaged callback (literal 0x080CFC00) is not the original one in this ROM; an IPS patch or another tool changed it.", JULIUS.onDamagedLiteral);
  const t = JBX_HURT_TAIL;
  const tail = (b: Bytes) => b.subarray(t.start - GBA, t.start - GBA + t.len);
  const same = cleanRom && rdOk(cleanRom, t.start, t.len) ? tail(rom).every((x, i) => x === cleanRom[t.start - GBA + i]) : crc32(tail(rom)) >>> 0 === t.crc32;
  if (!rdOk(rom, t.start, t.len) || !same) {
    refuse(`Julius's on-damaged code (${hex32(t.start)}-${hex32(t.start + t.len - 1)}) is not the original one in this ROM; an IPS patch or another tool changed it.`, t.start);
  }
  if (rd32(rom, JBX_PALETTE_LITERAL) !== JBX_PALETTE) refuse(`Julius's palette (literal ${hex32(JBX_PALETTE_LITERAL)}) is not the original one in this ROM.`, JBX_PALETTE_LITERAL);
}

/** The spoiler line: what Julius may come into, every roll spelled out. */
export function jbxSpoiler(rooms: readonly JbxRoom[], plan: JbxPlan): string {
  const name = (k: number) => jbxRoomName(rooms[k]!);
  if (plan.mode === 'everyRoom') {
    return `JB-X (every room): Julius comes into ${plan.allowed.length} of the ${rooms.length} rooms (boss and warp rooms left out); nothing is rolled; a kill keeps him out of that room for the rest of the seed`;
  }
  if (plan.mode === 'roomPerArea') {
    return `JB-X (one room per area, rolled per seed): ${plan.perArea.map((k, i) => `${JBX_AREAS[i]!.name} ${name(k)}`).join(', ')}; a kill keeps him out of that room for the rest of the seed`;
  }
  return `JB-X (one area, rolled per seed): ${JBX_AREAS[plan.area]!.name}, ${plan.allowed.length} rooms (${plan.allowed.map(name).join(', ')}); a kill keeps him out of the area for the rest of the seed`;
}

/** The spoiler line of his own stats. */
export function jbxStatsSpoiler(s: JbxStatsRoll, rawCodes = false): string {
  const list = (bits: number) => JBX_ELEMENTS.filter((e) => bits & e.bit).map((e) => e.name).join(', ') || 'nothing';
  return `JB-X Julius has his own stats (rolled per seed, apart from the roll of his fight in the Floating Garden): HP ${s.hp}, ATK ${s.atk}, DEF ${s.def}, weak to ${list(s.weak)}, resists ${list(s.resist)}; his name popup reads "${readableText(s.name, rawCodes)}"; a kill of him does not fill Julius's Enemy Data entry`;
}

export const jbx: DsModImpl = {
  id: MOD,
  implemented: true,
  apply(api) {
    // the ROM as Fuse, the QoL and the palette left it (DiamondSoul writes none of what is read here)
    jbxPrecheck(api.input, api.ctx.cleanRom);
    const r = readJbxRooms(api.input);
    const mode: JbxMode = (JBX_MODES as readonly string[]).includes(String(api.params.mode)) ? (api.params.mode as JbxMode) : 'everyRoom';
    const plan = jbxPlan(r.rooms, mode, (sub) => api.rng(sub));
    // his own stats: only when Fuse rolled the enemy stats (else record 0x6E is the game's own and spoils nothing)
    const statMode = api.ctx.fuse?.options?.enemystat;
    const stats = statMode === 'Random' || statMode === 'RandomElementOnly' ? jbxStatsRoll(JBX_BASE_STATS, statMode === 'RandomElementOnly', api.rng('stats')) : undefined;
    api.writeAt(MOD, 'jbx_opts', 0, jbxOptionBlock({ mode, list: r.list, count: r.rooms.length, allowed: plan.allowed, stats }));
    api.writeTemplate(MOD, 'jbx_stub');
    api.spoiler(jbxSpoiler(r.rooms, plan));
    if (stats) {
      const name = stringRecord(stats.name);
      if (name.length > JBX_NAME_BYTES) refuse(`his name "${readableText(stats.name)}" does not fit its ${JBX_NAME_BYTES} bytes.`);
      api.writeAt(MOD, 'jbx_name', 0, name);
      api.writeTemplate(MOD, 'jbx_calc_stub');
      api.writeTemplate(MOD, 'jbx_gc_stub');
      api.writeTemplate(MOD, 'jbx_name_ptr');
      api.spoiler(jbxStatsSpoiler(stats, api.testBuild));
    }
  },
};
