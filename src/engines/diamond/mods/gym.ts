// DEBUG boss gym (test builds only). Design: docs/DIAMONDSOUL-DESIGN.md section 4; user guide and RAM / mailbox
// contract: docs/DIAMONDSOUL.md "Testing with the boss gym". Module: gym (src-asm/diamond/gym/gym.asm; slot
// 0x087B8000, RAM 0x0203F080 with the mailbox at 0x0203F0F0, frame hook 0).
//
// Patch time (here): find every boss target in the FINAL ROM (Fuse's boss shuffle and area randomizer rewrite door
// records, so nothing is assumed from the vanilla map), choose where Soma stands, and write the option block the ROM
// code reads: targets, stage boss-flag masks, the four loadout tiers, chord / mailbox / god / auto-teleport options.
// Run time (gym.asm): the L+R chord, the mailbox, god mode and the auto teleport.
//
// Target placement, per boss (findGymTargets; every rule below was checked in the headless emulator on the vanilla
// map, two CopperSoul2026 seeds and a Fuse door-randomizer seed, docs/DIAMONDSOUL.md "Testing with the boss gym"):
//   1. the boss room = the room whose entity list holds the boss enemy with var A != 0 (the same rule as the core's
//      boss context; Fuse's common-enemy copies have var A 0). Chaos: var B 0 = phase 1, var B != 0 = the core;
//   2. antechambers = rooms with a door record whose destination is the boss room and a boss door (special object 2,
//      var A 0) that guards that record. A door whose var B is the boss's BossFlags bit ('door'; Fuse's boss shuffle
//      rewrites it together with the door records) beats another boss's door ('door-any');
//   3. Soma stands GYM_DOOR_DISTANCE px from that door on the side away from the record's cell, at the door's y;
//   4. fallbacks: inside the boss room beside its own boss door (var A 1; Julius, Fuse's door randomizer), then the
//      door record's cell;
//   5. Chaos has no doors: the vanilla warp positions in 11:20 / 11:22 (TeleportPlayer calls at 0x08052E7C and
//      0x080A2406).
// Among several candidates the best method wins, then the lowest sector:room. The camera of the teleport is one the
// game itself uses for that room (gymPlacement).

import type { Bytes, DsBoss } from '../../types';
import { DS_BOSSES, type DsStage } from '../../../core/diamond/bosses';
import type { DsModApi, DsModImpl } from '../api';
import { DiamondError, hex32 } from '../errors';

const GBA = 0x08000000;

// ------------------------------------------------------------------------------------------------ layout (gym.asm)
/** Byte offsets of the option block `gym_opts` (keep equal to the GO_* / GT_* / GL_* constants of gym.asm). */
export const GYM_OPT = {
  flags: 0x00,
  auto: 0x01,
  loadout: 0x02,
  count: 0x03,
  chord: 0x04,
  autoMax: 0x06,
  soundArm: 0x08,
  soundStep: 0x0a,
  soundGo: 0x0c,
  soundNo: 0x0e,
  soundOn: 0x10,
  soundOff: 0x12,
  nameBase: 0x14,
  defaultHp: 0x16,
  masks: 0x18,
  allBoss: 0x1e,
  targets: 0x20,
  loadouts: 0x140,
  size: 0x180,
} as const;
export const GYM_FLAG = { mailbox: 0x01, god: 0x02, chord: 0x04 } as const;
export const GYM_MAX_TARGETS = 12;
/** Target entry: u32 room, u16 camera x / y, s16 screen x / y, u8 enemy id, u8 flag bit, u8 stage, u8 flags,
 *  u16 test HP, u16 extra BossFlags, 4 bytes reserved (GT_* of gym.asm). */
export const GYM_TARGET_SIZE = 24;
export const GYM_LOADOUT_SIZE = 16;

/** RAM of the gym (DS_RAM_GYM = 0x0203F080) as the harness reads it (keep equal to the GR_* / MB_* of gym.asm). */
export const GYM_RAM = {
  base: 0x0203f080,
  target: 0x0203f083,
  god: 0x0203f084,
  auto: 0x0203f085,
  lastResult: 0x0203f086,
  lastAction: 0x0203f087,
  goCount: 0x0203f08c,
  lastTarget: 0x0203f08e,
  lastTier: 0x0203f08f,
  levelUps: 0x0203f094,
  hpSet: 0x0203f095,
  hookOff: 0x0203f096,
  dvdSpeed: 0x0203f0a0,
  fakeKill: 0x0203f0a4,
  status: 0x0203f0e0,
  mailbox: 0x0203f0f0,
  result: 0x0203f0f8,
} as const;

/** Mailbox commands (u8 at 0x0203F0F0; tools/emu/run.mjs DS_MAILBOX_COMMANDS uses the same numbers). */
export const GYM_MAILBOX = { gym: 1, bossHp: 2, toggle: 3, dvdSpeed: 4, fakeKill: 5, god: 6, refill: 7, bossFlags: 8, warp: 9 } as const;
/** Mailbox / action results (u8 at 0x0203F0F9 and 0x0203F086). */
export const GYM_RESULT = ['ok', 'boss fight running', 'busy (input forced, event, door or weapon swing)', 'player dead', 'Julius mode', 'no such target', 'no fight', 'no boss entity', 'bad argument', 'unknown command'] as const;

/** Target order = mailbox arg0 = the order of the DsBoss type (tools/emu DS_BOSSES), then the Chaos core. */
export const GYM_TARGET_IDS = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'headhunter', 'julius', 'death', 'legion', 'balore', 'graham', 'chaos', 'chaosCore'] as const;
export type GymTargetId = (typeof GYM_TARGET_IDS)[number];

export const GYM_TIERS = ['early', 'mid', 'late', 'weak'] as const;
export type GymTier = (typeof GYM_TIERS)[number];

/** Distance from the boss door (px), on the room side. */
export const GYM_DOOR_DISTANCE = 40;
/** Frames L+R must be held before the chord arms. */
export const GYM_CHORD_FRAMES = 30;
/** GameTime below which the game counts as a new game (auto teleport): one minute. */
export const GYM_AUTO_MAX_TIME = 3600;
/** Test HP for "Up" / mailbox bossHp 0 when no mod asks for a threshold. */
export const GYM_DEFAULT_TEST_HP = 50;
/** String id of enemy 0's name in the USA text table (DSVEdit "Enemy Names" 0x25D). */
export const GYM_ENEMY_NAME_BASE = 605;
/** Menu sounds of the file-select / name-entry code (0x080074F4, 0x08007590, 0x08008456, 0x0800840A). */
export const GYM_SOUNDS = { arm: 0xf1, step: 0xf0, go: 0xf1, refuse: 0xf3, on: 0xf1, off: 0xf2 } as const;

// Vanilla room-list facts (docs/re/diamond/aos-kb.md 5, rom-facts.json; VERIFIED on the clean ROM).
const SECTOR_LIST_PTR = 0x08001990;
const ROOM_COUNTS = [45, 17, 22, 29, 22, 15, 35, 56, 23, 26, 12, 41] as const;
const CHAOS_ROOMS = { phase1: 0x08522abc, core: 0x08522bdc } as const;
/**
 * The vanilla teleports into the Chaos rooms, as TeleportPlayer(room, camera x, camera y, screen x, screen y): the warp
 * into 11:20 (0x08052E7C) and the phase-1 hand-over into 11:22 (0x080A2406).
 */
const CHAOS_PLACEMENT = { chaos: [0, 0, 120, 111], chaosCore: [0, 0, 80, 160] } as const;
/** A room cell (DSVEdit GBA "screen": 8 x 8 tiles of 32 px) and the GBA display. */
const CELL_W = 256;
const CELL_H = 256;
const VIEW_W = 240;
const VIEW_H = 160;
/**
 * Soma appears this far above the door's y and drops to the floor, like the game's door records (offset -48). Seen in
 * the emulator: a screen y at the bottom edge (160) starts a room transition that never ends, and a camera y that is
 * not a cell top leaves the room's entities (the boss door) 48 px off their collision.
 */
const DROP = 48;
/** Soma's screen x the camera aims for (the camera then stays inside the room's range). */
const AIM_X = 120;
const DOOR_Y_IN_CELL = 160;

// ------------------------------------------------------------------------------------------------ ROM reading
interface Room {
  sector: number;
  room: number;
  ptr: number;
  /** Size in cells, from the first layer's header (room +8 -> list +8 -> bytes 0 / 1, as FUN_0800ECA0 reads it). */
  width: number;
  height: number;
  entities: { x: number; y: number; type: number; sub: number; varA: number; varB: number }[];
  doors: { dest: number; x: number; y: number; camX: number; camY: number }[];
}

function reader(rom: Bytes) {
  const ok = (a: number, n: number) => a >= GBA && a + n <= GBA + rom.length;
  const u8 = (a: number) => (ok(a, 1) ? rom[a - GBA]! : 0);
  const u16 = (a: number) => u8(a) | (u8(a + 1) << 8);
  const s16 = (a: number) => (u16(a) << 16) >> 16;
  const u32 = (a: number) => (u16(a) | (u16(a + 2) << 16)) >>> 0;
  const s8 = (a: number) => (u8(a) << 24) >> 24;
  return { ok, u8, u16, s16, u32, s8 };
}

/** Every room of the 12 sectors with its entities and door records (room data as in docs/re/diamond/aos-kb.md 5). */
export function readRooms(rom: Bytes): Room[] {
  const r = reader(rom);
  const list = r.u32(SECTOR_LIST_PTR);
  if (!r.ok(list, 4 * ROOM_COUNTS.length)) return [];
  const rooms: Room[] = [];
  for (let s = 0; s < ROOM_COUNTS.length; s++) {
    const sp = r.u32(list + 4 * s);
    if (!r.ok(sp, 4)) continue;
    for (let i = 0; i < ROOM_COUNTS[s]!; i++) {
      const p = r.u32(sp + 4 * i);
      if (!r.ok(p, 0x24)) continue;
      const layers = r.u32(p + 0x08);
      const hdr = r.ok(layers, 12) ? r.u32(layers + 8) : 0;
      const room: Room = { sector: s, room: i, ptr: p, width: r.ok(hdr, 2) ? r.u8(hdr) : 0, height: r.ok(hdr, 2) ? r.u8(hdr + 1) : 0, entities: [], doors: [] };
      const el = r.u32(p + 0x14);
      if (r.ok(el, 12)) {
        for (let e = 0; e < 256; e++) {
          const a = el + 12 * e;
          if (!r.ok(a, 12) || r.u16(a) === 0x7fff) break;
          room.entities.push({ x: r.s16(a), y: r.s16(a + 2), type: r.u8(a + 5), sub: r.u8(a + 6), varA: r.u16(a + 8), varB: r.u16(a + 10) });
        }
      }
      const dl = r.u32(p + 0x18);
      const dc = Math.min(r.u16(p + 0x1c), 64);
      if (r.ok(dl, 16)) for (let d = 0; d < dc; d++) room.doors.push({ dest: r.u32(dl + 16 * d), x: r.s8(dl + 16 * d + 4), y: r.s8(dl + 16 * d + 5), camX: r.u16(dl + 16 * d + 10), camY: r.u16(dl + 16 * d + 12) });
      rooms.push(room);
    }
  }
  return rooms;
}

// ------------------------------------------------------------------------------------------------ targets
export type GymMethod = 'door' | 'door-any' | 'inside' | 'record' | 'direct' | 'missing';

export interface GymTarget {
  id: GymTargetId;
  name: string;
  enemyId: number;
  flagBit: number;
  stage: DsStage;
  /** Where the boss is ("sector:room"), or null when no room of this ROM holds it. */
  bossRoom: string | null;
  /** Room Soma is put in (null = not available). */
  roomPtr: number | null;
  room: string | null;
  /** Soma's position in that room (pixels) = camera + screen. */
  x: number;
  y: number;
  /** TeleportPlayer's camera position (inside the room's camera range) and Soma's screen position. */
  camX: number;
  camY: number;
  screenX: number;
  screenY: number;
  /** The boss door Soma faces (room pixels), or null (Chaos; a door record without a door object). */
  doorX: number | null;
  doorY: number | null;
  method: GymMethod;
}

const STAGE_INDEX: Readonly<Record<DsStage, number>> = { early: 0, mid: 1, late: 2 };

function bossDef(id: GymTargetId) {
  const b = DS_BOSSES.find((x) => x.id === (id === 'chaosCore' ? 'chaos' : id))!;
  return b;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A camera position the game itself uses for a room: the destination camera of a door record that leads there. */
interface EntryCamera {
  camX: number;
  camY: number;
}

/**
 * Camera and screen position that put Soma at (x, y) of `room` (he appears DROP px higher and lands on the floor).
 * Seen in the emulator: a camera the game would not use itself (past the room's edge, or between its scroll stops)
 * leaves the room's entities - the boss door among them - off their collision boxes, or makes Soma leave the screen
 * and start a room transition that never ends. So the camera is, when possible, one the game uses itself: the
 * destination camera of a door record into this room that shows the spot (`entries`); otherwise the room's top-left
 * cell column and the top of Soma's cell.
 */
export function gymPlacement(
  room: { width: number; height: number },
  x: number,
  y: number,
  entries: readonly EntryCamera[] = [],
): { camX: number; camY: number; screenX: number; screenY: number } {
  const top = y - DROP;
  const fits = (c: EntryCamera) => x - c.camX >= 16 && x - c.camX <= VIEW_W - 16 && top - c.camY >= 16 && top - c.camY <= VIEW_H - 48;
  let best: EntryCamera | null = null;
  let bestD = Infinity;
  for (const c of entries) {
    if (!fits(c)) continue;
    const d = Math.abs(x - c.camX - AIM_X) + Math.abs(top - c.camY - 80);
    if (d < bestD) {
      best = c;
      bestD = d;
    }
  }
  const camX = best ? best.camX : clamp(Math.floor((x - AIM_X) / CELL_W) * CELL_W, 0, Math.max(0, (room.width - 1) * CELL_W));
  const camY = best ? best.camY : clamp(Math.floor(y / CELL_H) * CELL_H, 0, Math.max(0, (room.height - 1) * CELL_H));
  return { camX, camY, screenX: x - camX, screenY: clamp(top - camY, 16, VIEW_H - 48) };
}

/** The gym's targets in GYM_TARGET_IDS order, computed from the ROM's own room and door data. */
export function findGymTargets(rom: Bytes): GymTarget[] {
  const rooms = readRooms(rom);
  const label = (r: Room) => `${r.sector}:${r.room}`;
  const byPtr = new Map(rooms.map((r) => [r.ptr, r]));
  const entries = new Map<number, EntryCamera[]>();
  for (const r of rooms) for (const d of r.doors) entries.set(d.dest, [...(entries.get(d.dest) ?? []), { camX: d.camX, camY: d.camY }]);
  const rank: Record<GymMethod, number> = { door: 0, 'door-any': 1, inside: 2, record: 3, direct: 4, missing: 5 };
  /**
   * Soma stands GYM_DOOR_DISTANCE px from a boss door, on the side away from the door record's cell (the cell whose
   * crossing leads into the boss room: -1 = left of the room, the width = right of it, or a cell inside the room
   * such as the throne-room door 9:1). Closer than 28 px, the door would take him for someone who came in through it
   * and lock (BossDoorCreate 0x0804E03C).
   */
  const besideDoor = (door: { x: number; y: number }, rec: { x: number } | null) => {
    const towards = rec ? rec.x * CELL_W + CELL_W / 2 : door.x - Math.floor(door.x / CELL_W) * CELL_W < CELL_W / 2 ? -Infinity : Infinity;
    return { x: door.x > towards ? door.x + GYM_DOOR_DISTANCE : door.x - GYM_DOOR_DISTANCE, y: door.y };
  };
  /** The boss room's door record whose cell is nearest to one of its own doors (the exit that door guards). */
  const nearestRecord = (room: Room, door: { x: number }) =>
    [...room.doors].sort((p, q) => Math.abs(door.x - (p.x * CELL_W + CELL_W / 2)) - Math.abs(door.x - (q.x * CELL_W + CELL_W / 2)))[0] ?? null;
  /**
   * Whether a boss door object guards this door record: same cell row, and at the record's edge (-1 = the room's
   * left edge, the width = its right edge) or inside the record's cell (a door inside the room). Fuse's door
   * randomizer rewrites records but leaves the door objects where they are, so a boss door can guard another exit.
   */
  const guards = (r: Room, door: { x: number; y: number }, rec: { x: number; y: number }) => {
    if (Math.floor(door.y / CELL_H) !== clamp(rec.y, 0, Math.max(0, r.height - 1))) return false;
    if (rec.x < 0) return door.x <= 48;
    if (rec.x >= r.width) return door.x >= r.width * CELL_W - 48;
    return door.x >= rec.x * CELL_W - 16 && door.x <= (rec.x + 1) * CELL_W + 16;
  };
  return GYM_TARGET_IDS.map((id): GymTarget => {
    const b = bossDef(id);
    const base = { id, name: id === 'chaosCore' ? 'Chaos core' : b.name, enemyId: b.enemyId, flagBit: b.flagBit, stage: b.stage };
    const isBoss = (e: Room['entities'][number]) =>
      e.type === 1 && e.sub === b.enemyId && e.varA !== 0 && (id === 'chaos' ? e.varB === 0 : id === 'chaosCore' ? e.varB !== 0 : true);
    const bossRoom = rooms.find((r) => r.entities.some(isBoss)) ?? null;
    const at = (r: Room, x: number, y: number, method: GymMethod, door: { x: number; y: number } | null): GymTarget => ({
      ...base,
      bossRoom: bossRoom ? label(bossRoom) : null,
      roomPtr: r.ptr,
      room: label(r),
      x,
      y,
      ...gymPlacement(r, x, y, entries.get(r.ptr)),
      doorX: door ? door.x : null,
      doorY: door ? door.y : null,
      method,
    });
    const missing = (): GymTarget => ({
      ...base,
      bossRoom: bossRoom ? label(bossRoom) : null,
      roomPtr: null,
      room: null,
      x: 0,
      y: 0,
      camX: 0,
      camY: 0,
      screenX: 0,
      screenY: 0,
      doorX: null,
      doorY: null,
      method: 'missing',
    });
    if (id === 'chaos' || id === 'chaosCore') {
      const room = bossRoom ?? byPtr.get(id === 'chaos' ? CHAOS_ROOMS.phase1 : CHAOS_ROOMS.core) ?? null;
      if (!room) return missing();
      const [camX, camY, screenX, screenY] = CHAOS_PLACEMENT[id];
      return {
        ...base,
        bossRoom: label(room),
        roomPtr: room.ptr,
        room: label(room),
        x: camX + screenX,
        y: camY + screenY,
        camX,
        camY,
        screenX,
        screenY,
        doorX: null,
        doorY: null,
        method: 'direct',
      };
    }
    if (!bossRoom) return missing();
    let best: GymTarget | null = null;
    const offer = (t: GymTarget) => {
      if (!best || rank[t.method] < rank[best.method]) best = t;
    };
    for (const r of rooms) {
      if (r === bossRoom) continue;
      for (const d of r.doors) {
        if (d.dest !== bossRoom.ptr) continue;
        const doorsHere = r.entities.filter((e) => e.type === 2 && e.sub === 2 && e.varA === 0 && guards(r, e, d));
        const door = doorsHere.find((e) => e.varB === b.flagBit) ?? doorsHere[0] ?? null;
        if (door) {
          const p = besideDoor(door, d);
          offer(at(r, p.x, p.y, door.varB === b.flagBit ? 'door' : 'door-any', door));
        } else {
          const x = d.x < 0 ? GYM_DOOR_DISTANCE + 8 : Math.min(d.x, Math.max(1, r.width)) * CELL_W - GYM_DOOR_DISTANCE - 8;
          offer(at(r, x, clamp(d.y, 0, Math.max(0, r.height - 1)) * CELL_H + DOOR_Y_IN_CELL, 'record', null));
        }
      }
    }
    // No boss door outside (Julius; Fuse's door randomizer): inside the boss room, beside its own boss door (var A 1)
    // on the room side - the one on the boss's floor (Manticore has four), then the leftmost.
    const boss = bossRoom.entities.find(isBoss)!;
    const inside = bossRoom.entities
      .filter((e) => e.type === 2 && e.sub === 2 && e.varA === 1 && e.varB === b.flagBit)
      .sort((p, q) => Math.abs(p.y - boss.y) - Math.abs(q.y - boss.y) || p.x - q.x)[0];
    if (inside) {
      const p = besideDoor(inside, nearestRecord(bossRoom, inside));
      offer(at(bossRoom, p.x, p.y, 'inside', inside));
    }
    return best ?? missing();
  });
}

// ------------------------------------------------------------------------------------------------ loadouts
/** Weapon / armor names (vanilla USA text, for the spoiler and the docs only). */
const WEAPON_NAMES: Readonly<Record<number, string>> = { 0: 'Knife', 17: 'Balmung', 20: 'Claymore', 29: 'Osafune' };
const ARMOR_NAMES: Readonly<Record<number, string>> = { 0: 'Casual Clothes', 9: 'Leather Plate', 11: 'Iron Plate', 13: 'Silver Plate' };
/** Soul names by id (id = index in the soul tables 0x080E1598 / 0x080E192C / 0x080E1B08; 0 = none). */
const RED_NAMES: Readonly<Record<number, string>> = { 5: 'Axe Armor', 46: 'Valkyrie' };
const BLUE_NAMES: Readonly<Record<number, string>> = { 3: 'Black Panther' };
/** Ability souls by bit (0x02013392 nibbles, 0x02013396 bits). */
export const GYM_ABILITY_NAMES = ['Grave Keeper', 'Skeleton Blaze', 'Malphas', 'Kicker Skeleton', 'Hippogryph', 'Galamoth'] as const;

export interface GymLoadout {
  /** Level 1-99; 0 keeps the level and stats. */
  level: number;
  /** Item ids; 'keep' leaves the slot as it is. */
  weapon: number | 'keep';
  armor: number | 'keep';
  accessory: number | 'none' | 'keep';
  /** Soul ids (0 = none). */
  red: number | 'keep';
  blue: number | 'keep';
  yellow: number | 'keep';
  /** Ability-soul bits owned and active (every other one inactive), or 'keep'. */
  abilities: number | 'keep';
}

/**
 * The reference loadouts (docs/re/diamond/test-strategy.md 1.4): early = starting tier, no guardian; mid = RandMid
 * weapon, a bullet and a guardian, double jump and slide; late = RandHighTop weapon, full movement. Levels follow the
 * CopperSoul cap (BossLevels6: Fuse's level routine derives the level from the boss flags the gym sets anyway).
 */
export const GYM_LOADOUTS: Readonly<Record<GymTier, GymLoadout>> = {
  early: { level: 3, weapon: 20, armor: 9, accessory: 'none', red: 'keep', blue: 0, yellow: 'keep', abilities: 'keep' },
  mid: { level: 6, weapon: 29, armor: 11, accessory: 'none', red: 5, blue: 3, yellow: 'keep', abilities: 0b000110 },
  late: { level: 7, weapon: 17, armor: 13, accessory: 'none', red: 46, blue: 3, yellow: 'keep', abilities: 0b011111 },
  weak: { level: 1, weapon: 0, armor: 0, accessory: 'none', red: 0, blue: 0, yellow: 0, abilities: 0 },
};

/** Vanilla experience for a level (Player_Level_Up 0x08033CAC: level L -> L+1 at (3L+11)(L+1)(L+2)). */
export function gymXpForLevel(level: number): number {
  if (level <= 1) return 0;
  const l = level - 1;
  return (3 * l + 11) * (l + 1) * (l + 2);
}

function describeLoadout(t: GymTier, l: GymLoadout): string {
  const parts: string[] = [l.level ? `Lv ${l.level}` : 'level kept'];
  const named = (v: number | string, names: Readonly<Record<number, string>>, what: string) =>
    v === 'keep' ? `${what} kept` : v === 'none' ? `no ${what}` : `${names[v as number] ?? `${what} ${v}`}`;
  parts.push(named(l.weapon, WEAPON_NAMES, 'weapon'), named(l.armor, ARMOR_NAMES, 'armor'), named(l.accessory, {}, 'accessory'));
  const soul = (v: number | 'keep', names: Readonly<Record<number, string>>, what: string) =>
    v === 'keep' ? null : v === 0 ? `no ${what} soul` : `${what} ${names[v] ?? `soul ${v}`}`;
  for (const s of [soul(l.red, RED_NAMES, 'red'), soul(l.blue, BLUE_NAMES, 'blue'), soul(l.yellow, {}, 'yellow')]) if (s) parts.push(s);
  if (l.abilities !== 'keep') parts.push(l.abilities ? GYM_ABILITY_NAMES.filter((_, i) => (l.abilities as number) & (1 << i)).join('+') : 'no ability souls');
  return `${t} ${parts.join(', ')}`;
}

// ------------------------------------------------------------------------------------------------ option block
export interface GymOptions {
  mailbox: boolean;
  god: boolean;
  /** Target index or null. */
  autoTarget: number | null;
  /** 0 = the target's stage, 1 early, 2 mid, 3 late, 4 weak. */
  loadoutMode: number;
  /** Test HP per target (GYM_TARGET_IDS order). */
  testHp: readonly number[];
}

/** BossFlags bits a target of each stage starts with: every boss of the earlier stages (early 0, mid 0x9C00, late 0x9C72). */
export function gymStageMasks(): [number, number, number] {
  const m: [number, number, number] = [0, 0, 0];
  for (const b of DS_BOSSES) for (let s = STAGE_INDEX[b.stage] + 1; s < 3; s++) m[s] |= 1 << b.flagBit;
  return m;
}
/** Every boss bit the gym manages (0x9CF7). */
export const gymAllBossBits = (): number => DS_BOSSES.reduce((a, b) => a | (1 << b.flagBit), 0);
/** Extra BossFlags per target: Chaos starts with Graham and Julius beaten. */
const EXTRA_FLAGS: Partial<Record<GymTargetId, number>> = { chaos: 0x0005, chaosCore: 0x0005 };

const byte = (v: number | 'keep' | 'none', keep: number, none = keep) => (v === 'keep' ? keep : v === 'none' ? none : v & 0xff);

/** The bytes of `gym_opts` (GYM_OPT.size). */
export function gymOptionBlock(targets: readonly GymTarget[], o: GymOptions, loadouts: Readonly<Record<GymTier, GymLoadout>> = GYM_LOADOUTS): Uint8Array {
  if (targets.length > GYM_MAX_TARGETS) throw new DiamondError('MOD_PRECHECK', `DEBUG boss gym: ${targets.length} targets, the ROM table holds ${GYM_MAX_TARGETS}.`, 'gym');
  const b = new Uint8Array(GYM_OPT.size);
  const dv = new DataView(b.buffer);
  b[GYM_OPT.flags] = GYM_FLAG.chord | (o.mailbox ? GYM_FLAG.mailbox : 0) | (o.god ? GYM_FLAG.god : 0);
  b[GYM_OPT.auto] = o.autoTarget === null ? 0xff : o.autoTarget;
  b[GYM_OPT.loadout] = o.loadoutMode;
  b[GYM_OPT.count] = targets.length;
  b[GYM_OPT.chord] = GYM_CHORD_FRAMES;
  dv.setUint16(GYM_OPT.autoMax, GYM_AUTO_MAX_TIME, true);
  dv.setUint16(GYM_OPT.soundArm, GYM_SOUNDS.arm, true);
  dv.setUint16(GYM_OPT.soundStep, GYM_SOUNDS.step, true);
  dv.setUint16(GYM_OPT.soundGo, GYM_SOUNDS.go, true);
  dv.setUint16(GYM_OPT.soundNo, GYM_SOUNDS.refuse, true);
  dv.setUint16(GYM_OPT.soundOn, GYM_SOUNDS.on, true);
  dv.setUint16(GYM_OPT.soundOff, GYM_SOUNDS.off, true);
  dv.setUint16(GYM_OPT.nameBase, GYM_ENEMY_NAME_BASE, true);
  dv.setUint16(GYM_OPT.defaultHp, GYM_DEFAULT_TEST_HP, true);
  gymStageMasks().forEach((m, i) => dv.setUint16(GYM_OPT.masks + 2 * i, m, true));
  dv.setUint16(GYM_OPT.allBoss, gymAllBossBits(), true);
  targets.forEach((t, i) => {
    const o2 = GYM_OPT.targets + GYM_TARGET_SIZE * i;
    if (t.roomPtr !== null) {
      dv.setUint32(o2, t.roomPtr, true);
      dv.setUint16(o2 + 4, t.camX, true);
      dv.setUint16(o2 + 6, t.camY, true);
      dv.setInt16(o2 + 8, t.screenX, true);
      dv.setInt16(o2 + 10, t.screenY, true);
    }
    b[o2 + 12] = t.enemyId;
    b[o2 + 13] = t.flagBit;
    b[o2 + 14] = STAGE_INDEX[t.stage];
    dv.setUint16(o2 + 16, o.testHp[i] ?? GYM_DEFAULT_TEST_HP, true);
    dv.setUint16(o2 + 18, EXTRA_FLAGS[t.id] ?? 0, true);
  });
  GYM_TIERS.forEach((tier, i) => {
    const l = loadouts[tier];
    const o2 = GYM_OPT.loadouts + GYM_LOADOUT_SIZE * i;
    b[o2] = byte(l.weapon, 0xff);
    b[o2 + 1] = byte(l.armor, 0xff);
    b[o2 + 2] = byte(l.accessory, 0xfe, 0xff);
    b[o2 + 3] = Math.max(0, Math.min(99, l.level));
    b[o2 + 4] = byte(l.red, 0xff);
    b[o2 + 5] = byte(l.blue, 0xff);
    b[o2 + 6] = byte(l.yellow, 0xff);
    b[o2 + 7] = l.abilities === 'keep' ? 0xff : l.abilities & 0x3f;
    dv.setUint32(o2 + 8, l.level ? gymXpForLevel(l.level) : 0, true);
  });
  return b;
}

const LOADOUT_MODES = ['stage', 'early', 'mid', 'late', 'weak'] as const;

/** The gym's options from its normalized parameters and the other applied mods (test HP thresholds). */
export function gymOptions(api: Pick<DsModApi, 'params' | 'settings' | 'applied'> & { ctx?: { test?: boolean } }): GymOptions {
  const p = api.params;
  const auto = String(p.autoTarget ?? 'none');
  const autoIndex = auto === 'none' ? -1 : GYM_TARGET_IDS.indexOf(auto as GymTargetId);
  const mode = LOADOUT_MODES.indexOf(String(p.loadout ?? 'stage') as (typeof LOADOUT_MODES)[number]);
  const on = (id: 'juliusTwin' | 'chaosDesperation') => api.applied.includes(id);
  const testHp = GYM_TARGET_IDS.map((id) => {
    if (id === 'julius' && on('juliusTwin')) return Number(api.settings.mods.juliusTwin.params.threshold) + 50;
    if (id === 'chaosCore' && on('chaosDesperation')) return Number(api.settings.mods.chaosDesperation.params.threshold) + 50;
    return GYM_DEFAULT_TEST_HP;
  });
  // the emulator scripts' mailbox is a dev-build option: a production (practice) build never has it
  return { mailbox: p.mailbox !== false && api.ctx?.test !== false, god: p.god === true, autoTarget: autoIndex >= 0 ? autoIndex : null, loadoutMode: mode >= 0 ? mode : 0, testHp };
}

// ------------------------------------------------------------------------------------------------ the mod
export const gym: DsModImpl = {
  id: 'gym',
  implemented: true,
  apply(api) {
    const targets = findGymTargets(api.input);
    const o = gymOptions(api);
    api.writeAt('gym', 'gym_opts', 0, gymOptionBlock(targets, o));
    const missing = targets.filter((t) => t.method === 'missing');
    if (missing.length === targets.length) {
      throw new DiamondError('MOD_PRECHECK', 'DEBUG boss gym: no boss room was found in this ROM (is it Aria of Sorrow USA?).', 'gym');
    }
    for (const t of missing) api.warn(`DEBUG boss gym: ${t.name} was not found in this ROM; the gym skips it.`);
    const auto = o.autoTarget === null ? 'none' : targets[o.autoTarget]!.name;
    api.spoiler(
      `DEBUG boss gym: hold L+R ${GYM_CHORD_FRAMES} frames, Left/Right pick, Down go, Up boss to test HP, A refill, B DiamondSoul off/on; ` +
        `mailbox ${o.mailbox ? `on at ${hex32(GYM_RAM.mailbox)}` : 'off'}, god mode ${o.god ? 'on' : 'off'}, teleport on a new game: ${auto}, ` +
        `loadout: ${LOADOUT_MODES[o.loadoutMode]}`,
    );
    api.spoiler(
      'Gym targets: ' +
        targets
          .map((t) => (t.roomPtr === null ? `${t.name} missing` : `${t.name} ${t.room} (${t.x},${t.y})${t.method === 'door' || t.method === 'direct' ? '' : ` [${t.method}]`}`))
          .join('; '),
    );
    api.spoiler(`Gym loadouts: ${GYM_TIERS.map((t) => describeLoadout(t, GYM_LOADOUTS[t])).join('; ')}`);
    const hp = targets.map((t, i) => [t, o.testHp[i]!] as const).filter(([, h]) => h !== GYM_DEFAULT_TEST_HP);
    api.spoiler(`Gym test HP (Up): ${GYM_DEFAULT_TEST_HP}${hp.length ? `; ${hp.map(([t, h]) => `${t.name} ${h}`).join(', ')}` : ''}`);
  },
};

/** For tests and tools: the boss each target fights (DsBoss), the Chaos core included. */
export function gymTargetBoss(id: GymTargetId): DsBoss {
  return id === 'chaosCore' ? 'chaos' : id;
}
