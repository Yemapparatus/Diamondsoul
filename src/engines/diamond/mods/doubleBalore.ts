// Double Balore (second round) - the "double" half of DiamondSoul list item 11, "Double Balore (or windy/bouncy)".
// EXPERIMENTAL. Research and plan: docs/re/diamond/double-balore.md (feasibility spike, variant (c)); design
// docs/DIAMONDSOUL-DESIGN.md 3.12. Module doubleBalore (src-asm/diamond/doubleBalore/double_balore.asm; slot
// 0x087B6800, RAM 0x0203F270, frame hook 9, spawn record uid 0x3C at 0x0203F2A0). Our own code. Contract:
// docs/DIAMONDSOUL.md "Mod-author contract".
//
// Why a second round and not two at once (double-balore.md 4.2-4.6, all seen in the emulator): a plain second Balore
// crashes the game when its first hand appears (the four room palettes are full, LoadPalette's -1 is never checked
// and the hand's fade writes into the player entity); two at once run only with five workarounds, fill all 46 room
// slots in phase 2 and blacken each other through their shared palette fades. So:
//   * when the first Balore has faded out in his death (state 4, substate 5) the frame hook resets the palette rows a
//     fresh Balore asks for, retires the hands he left hidden (killed in phase 2), and spawns a second Balore (var A
//     0, uid 0x3C) on the room's Balore spot with a share of his HP (100 % by default: a full rematch). The second
//     plays his own entry (hands fly in, the body descends) and fights the whole pattern; every resource of the first
//     is reused (vanilla use, no gate);
//   * the first is deleted when he reaches his reward point (substate 6), as BaloreUpdate does right after his
//     SpawnSoulForBoss / Create_BossOrb calls, so only the second death gives the orb and the soul, sets BossFlags
//     bit 6, clears the fight bit (doors), runs the QoL gear reset and Fuse's BossLevels. Each Balore gives his EXP;
//   * fallback: when the second cannot be placed while the first is at substate 5, the first keeps his vanilla
//     rewards (the fight ends as in the game).
// No vanilla byte is changed. Patch time (here): reads Balore's enemy-table entry (functions checked, HP as Fuse left
// it), checks the code literals the module relies on, finds his spot in the room data of this ROM, writes the option
// block and the spoiler line. Nothing is rolled.

import type { Bytes } from '../../types';
import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';
import { readRooms } from './gym';

const GBA = 0x08000000;

/** Byte offsets of db_opts (keep equal to DBO_* of double_balore.asm). */
export const DB_OPT = {
  flags: 0x00,
  pct: 0x01,
  x: 0x02,
  y: 0x04,
  hp: 0x06,
  maxHp: 0x08,
  trigger: 0x0a,
  reward: 0x0b,
  tries: 0x0c,
  bodyRow: 0x0d,
  handRow: 0x0e,
  minFree: 0x0f,
  update: 0x10,
  size: 0x14,
} as const;
/** DBF_*. */
export const DB_FLAG = { on: 0x01 } as const;
/** The module's RAM block (DBR_* of double_balore.asm), for the emulator scripts and tests. */
export const DB_RAM = {
  base: 0x0203f270,
  state: 0x00,
  status: 0x01,
  tries: 0x02,
  fights: 0x03,
  round1: 0x04,
  round2: 0x08,
  palBody: 0x0c,
  palHand0: 0x0d,
  palHand1: 0x0e,
  events: 0x0f,
  size: 0x10,
} as const;
/** DBS_* (DB_RAM.state). */
export const DB_STATES = ['idle', 'round1', 'round2', 'done', 'failed'] as const;
/** DBST_* (DB_RAM.status). */
export const DB_STATUS = [
  'none',
  'new visit',
  'fight started',
  'second Balore spawned',
  'spawn refused, retrying',
  'gave up (vanilla rewards for the first)',
  'first Balore removed before his rewards',
  'second Balore gone',
  'first Balore lost',
] as const;
/** DBE_* (DB_RAM.events, sticky per fight). */
export const DB_EVENTS = { rows: 0x01, spawned: 0x02, deleted: 0x04, fallback: 0x08, done: 0x10, rearmed: 0x20 } as const;
/** The second Balore's spawn record (core RAM, uid 0x3C). */
export const DB_SPAWN_RECORD = 0x0203f2a0;
export const DB_SPAWN_UID = 0x3c;

/** Balore in the vanilla ROM (docs/re/diamond/double-balore.md 3; checked against the clean ROM). */
export const BALORE = {
  id: 0x6d,
  flagBit: 6,
  create: 0x080b5c39,
  update: 0x080b5dc1,
  /** BaloreCutscene (his var A != 0 entity waits in it), the hand and its arm (FUN_080B4FB0). */
  cutscene: 0x080b6881,
  hand: 0x080b4c7d,
  arm: 0x080b4a29,
  /** Code literals holding those pointers: BaloreInitRelated, FUN_080B4FB0 (hand, arm), BaloreCutscene (body). */
  literals: { cutscene: 0x080b67c4, hand: 0x080b4fd0, arm: 0x080b5054, body: 0x080b6a8c },
  /** His death state (FUN_080B594C, substates 0-6; the rewards at the end of substate 6). */
  dying: 4,
  /** His second phase (eye beams, flares, floor flames) starts at this HP or less (FUN_080B577C, literal 0x7CF). */
  phase2Hp: 1999,
  /** The room record of the vanilla map (8:1 The Arena). */
  spot: { x: 256, y: 128 },
} as const;
export const ENEMY_TABLE = 0x080e9644;
export const ENEMY_RECORD = 0x24;
/** Reward entities (particle slots) and the hand / arm retire states, for the emulator scripts. */
export const REWARD_UPDATES = { orb: 0x080d6b0d, soul: 0x080446d5 } as const;
export const DB_RETIRE = { hand: 10, arm: 3 } as const;

/**
 * Fixed tuning (not registry parameters; double-balore.md 6): round 1's death substate that brings round 2 (5: his
 * fades done, his rewards not yet called), the substate whose end calls his rewards (6: he is deleted on entering it),
 * spawn attempts at substate 5 (one per frame; it lasts 32 frames), the rows a fresh Balore and his hands ask for,
 * and the free room slots a spawn needs (body, three parts, two hands, two arms: a body without its parts would show
 * half a face).
 */
export const DB_TUNING = { trigger: 5, reward: 6, tries: 30, bodyRow: 7, handRow: 15, minFree: 8 } as const;

export interface DoubleBaloreOptions {
  hpPercent: number;
  maxHp: number;
  update: number;
  x: number;
  y: number;
}

const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
const rd32 = (rom: Bytes, a: number) => (rd16(rom, a) | (rd16(rom, a + 2) << 16)) >>> 0;

/**
 * Balore's enemy-table entry in a ROM (Fuse's stat randomizer may change his HP) and the code literals the module
 * relies on (his cutscene, hand, arm and body update pointers); anything else changed means another patch rewrote him:
 * refused.
 */
export function readBalore(rom: Bytes): { hp: number; update: number } {
  const e = ENEMY_TABLE + BALORE.id * ENEMY_RECORD;
  if (e + ENEMY_RECORD - GBA > rom.length || rd32(rom, e) !== BALORE.create || rd32(rom, e + 4) !== BALORE.update) {
    throw new DiamondError('MOD_PRECHECK', 'Double Balore: Balore (enemy 0x6D) no longer has his original create / update functions in this ROM; an IPS patch or another tool changed him.', 'doubleBalore', e);
  }
  const L = BALORE.literals;
  for (const [what, at, want] of [
    ['cutscene', L.cutscene, BALORE.cutscene],
    ['hand', L.hand, BALORE.hand],
    ['arm', L.arm, BALORE.arm],
    ['body', L.body, BALORE.update],
  ] as const) {
    if (rd32(rom, at) !== want) {
      throw new DiamondError('MOD_PRECHECK', `Double Balore: the ${what} pointer of Balore's code (literal 0x${at.toString(16).toUpperCase().padStart(8, '0')}) is not the original one in this ROM; an IPS patch or another tool changed his code.`, 'doubleBalore', at);
    }
  }
  return { hp: rd16(rom, e + 0x0c), update: BALORE.update };
}

/** Balore's spot (room pixels): the record of his var A != 0 entity in the room data of this ROM, or null. */
export function findBaloreSpot(rom: Bytes): { x: number; y: number; room: string } | null {
  for (const r of readRooms(rom)) {
    const e = r.entities.find((x) => x.type === 1 && x.sub === BALORE.id && x.varA !== 0);
    if (e) return { x: e.x, y: e.y, room: `${r.sector}:${r.room}` };
  }
  return null;
}

/** Round 2's HP: his share of Balore's HP in this ROM, at least 1. */
export const dbRound2Hp = (maxHp: number, pct: number): number => Math.max(1, Math.floor((maxHp * Math.max(1, Math.min(100, Math.round(pct)))) / 100));

/** The 0x14-byte option block db_opts. */
export function dbOptionBlock(o: DoubleBaloreOptions, t: typeof DB_TUNING = DB_TUNING): Uint8Array {
  const b = new Uint8Array(DB_OPT.size);
  const dv = new DataView(b.buffer);
  b[DB_OPT.flags] = DB_FLAG.on;
  b[DB_OPT.pct] = Math.max(1, Math.min(100, Math.round(o.hpPercent)));
  dv.setInt16(DB_OPT.x, o.x, true);
  dv.setInt16(DB_OPT.y, o.y, true);
  dv.setUint16(DB_OPT.hp, Math.min(0x7fff, dbRound2Hp(o.maxHp, o.hpPercent)), true);
  dv.setUint16(DB_OPT.maxHp, Math.min(0xffff, o.maxHp), true);
  b[DB_OPT.trigger] = t.trigger;
  b[DB_OPT.reward] = t.reward;
  b[DB_OPT.tries] = t.tries;
  b[DB_OPT.bodyRow] = t.bodyRow;
  b[DB_OPT.handRow] = t.handRow;
  b[DB_OPT.minFree] = t.minFree;
  dv.setUint32(DB_OPT.update, o.update >>> 0, true);
  return b;
}

/** The spoiler line (nothing is rolled: the mod has no random part). */
export function dbSpoiler(o: Pick<DoubleBaloreOptions, 'hpPercent' | 'maxHp'>): string {
  const hp = dbRound2Hp(o.maxHp, o.hpPercent);
  const phase = hp <= BALORE.phase2Hp ? 'he starts in his second phase (eye beams, flares, floor flames: 1999 HP or less)' : 'his second phase (eye beams, flares, floor flames) starts at 1999 HP or less, as in the first round';
  return (
    `Double Balore (second round, experimental): when Balore falls, a second Balore takes his place after the first has faded out (no cutscene: his hands fly in, he descends) with ${Math.round(o.hpPercent)}% of his HP (${hp} of ${o.maxHp}); ` +
    `${phase}; one orb and one soul, after the second; nothing is rolled`
  );
}

export const doubleBalore: DsModImpl = {
  id: 'doubleBalore',
  implemented: true,
  apply(api) {
    const p = api.params;
    const b = readBalore(api.rom);
    let spot = findBaloreSpot(api.rom);
    if (!spot) {
      spot = { ...BALORE.spot, room: '?' };
      api.note(`Double Balore: no room of this ROM holds Balore's fight record; the second Balore would appear at (${spot.x},${spot.y}) of the room he is met in`);
    }
    const o: DoubleBaloreOptions = {
      hpPercent: Math.max(1, Math.min(100, Math.round(Number(p.hpPercent ?? 100)))),
      maxHp: b.hp,
      update: b.update,
      x: spot.x,
      y: spot.y,
    };
    api.writeAt('doubleBalore', 'db_opts', 0, dbOptionBlock(o));
    api.spoiler(dbSpoiler(o));
  },
};
