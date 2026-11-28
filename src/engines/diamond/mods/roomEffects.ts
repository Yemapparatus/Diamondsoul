// Windy / bouncy arenas (DiamondSoul list item 4; RETIRED as a switch 2026-10-22) and the shared room-effect module
// behind the Creaking Skull, Manticore, Great Armor and Big Golem challenges (and the retired Legion and Balore ones).
// Design: docs/DIAMONDSOUL-DESIGN.md 3.2, 3.7, 3.12; docs/re/diamond/room-modifiers.md. Contract: docs/DIAMONDSOUL.md.
//
// Code: src-asm/diamond/roomEffects (frame hook 1, slot 0x087B1000, RAM 0x0203F100), a port of Xanthus's windy and
// bouncy room modifiers (Castlevania: Aria of Sorrow Reprise). Its templates are third-party-derived and live in
// vendor/diamond/roomEffects.json (vendor-stub in a public build without his permission, where the engine refuses
// the module with NOT_INCLUDED). This file holds only our own configuration: which boss gets which effect, the
// patch-time rolls and the shared switches. The wind and bounce constants stay in the assembled option block. The
// "Windy" / "Bouncy" text label is a separate module of ours (roomEffectsLabel.ts, src-asm/diamond/roomEffectsLabel),
// written beside this one while the shared setting `label` is on.
//
// applyModule runs whenever any applied mod uses the module (a challenge mod with an arena effect), even though this
// mod is off (retired: its shared parameters are always their defaults, its per-boss grid is never read): it writes one mode byte per BossFlags bit for every boss of api.arena() (all owners) and the
// shared switches of this mod's parameters, and writes the one "Room effects:" spoiler line. "Windy or bouncy" is
// rolled per boss from this mod's stream "roomEffects/boss/<boss>", so it is fixed per seed and independent of
// every other mod; with the test switch rollPerEntry the ROM picks one on every entry instead (core ds_prng).

import type { DsBoss, DsModId } from '../../types';
import type { DsArenaBoss, DsRoomEffect } from '../../../core/diamond/settings';
import { dsBoss } from '../../../core/diamond/bosses';
import type { DsModApi, DsModImpl } from '../api';
import type { DsRng } from '../rng';
import { roomEffectsLabelOn, roomEffectsLabelSpoiler, writeRoomEffectsLabel } from './roomEffectsLabel';

/** Option block rm_opts (src-asm/diamond/roomEffects/room_effects.asm RMC_*); the engine writes flags, warm-up, modes. */
export const RM_OPT = { flags: 0x00, warmup: 0x02, modes: 0x08, modeCount: 16, windStart: 0x20, intro: 0x40, introCount: 4, size: 0x50 } as const;
/** RMF_*; bossCheck: the effect needs a live entity of the boss that is not in its intro (so it stops at the kill). */
export const RM_FLAG = { dust: 0x01, holdJump: 0x04, doubleJumpCancel: 0x10, bossCheck: 0x20 } as const;

/**
 * Boss entities that are still in their intro while the fight bit is already set and Soma's input is free, so the
 * core's gate is open (found in the emulator: tools/emu/scripts/roomEffects-timeline.mjs). With the boss check on,
 * no effect runs while an entity of the room's boss has one of these update functions. Each entry is verified
 * against the final ROM: the literal-pool word at `literal` (in the code that installs the update, here
 * BaloreInitRelated 0x080B67A8) must hold `update`, else the entry is left out with a warning.
 */
export const RM_INTRO_ENTITIES: readonly { boss: DsBoss; update: number; literal: number; what: string }[] = [
  {
    boss: 'balore',
    update: 0x080b6881,
    literal: 0x080b67c4,
    what: "BaloreCutscene: Balore arms the fight at room load, then waits (input free) until Soma comes within about 192 px before his intro starts",
  },
];
/** RM_M_* (mode byte per BossFlags bit). */
export const RM_MODE = { windy: 0x01, bouncy: 0x02, pick: 0x80 } as const;
/** The module's RAM block (RM_*), for the emulator scripts and tests. */
export const RM_RAM = {
  base: 0x0203f100,
  boss: 0x00,
  mode: 0x01,
  active: 0x02,
  phase: 0x03,
  prevAir: 0x04,
  bTimer: 0x05,
  bFrames: 0x06,
  down: 0x07,
  list: 0x08,
  scan: 0x0c,
  timer: 0x10,
  prevVy: 0x14,
  delta: 0x18,
  lastFrame: 0x1c,
  magic: 0x20,
  frames: 0x24,
  bounces: 0x28,
  dust: 0x2a,
  visits: 0x2c,
  landVy: 0x30,
  size: 0x40,
} as const;
export const RM_MAGIC = 0x444f4d52; // "RMOD"
/** RM_PHASE values. */
export const RM_PHASES = ['off', 'calm', 'left', 'right', 'paused'] as const;

export type RoomEffectKind = 'windy' | 'bouncy' | 'both' | 'perEntry';

export interface RoomEffectRow {
  boss: DsBoss;
  /** The mod whose setting this is (roomEffects for its own grid, else the boss's challenge mod). */
  owner: DsModId;
  setting: Exclude<DsRoomEffect, 'off'>;
  /** What the ROM does: a fixed effect, or the ROM's own pick on every entry (test switch). */
  effect: RoomEffectKind;
  /** The mode byte written at rm_opts + modes + BossFlags bit. */
  mode: number;
  /** Rolled per seed ("windy or bouncy"). */
  rolled: boolean;
}

/**
 * Resolves the arena view into one row per boss with an effect. "random" is rolled from `rngFor(boss)` (two equally
 * likely outcomes: windy, bouncy) unless `rollPerEntry`, then the ROM picks on every entry.
 */
export function resolveRoomEffects(arena: readonly DsArenaBoss[], rngFor: (boss: DsBoss) => DsRng, rollPerEntry: boolean): RoomEffectRow[] {
  const rows: RoomEffectRow[] = [];
  for (const a of arena) {
    if (!a.effectOwner || a.roomEffect === 'off') continue;
    const setting = a.roomEffect;
    let effect: RoomEffectKind;
    let mode: number;
    let rolled = false;
    if (setting === 'windy') [effect, mode] = ['windy', RM_MODE.windy];
    else if (setting === 'bouncy') [effect, mode] = ['bouncy', RM_MODE.bouncy];
    else if (setting === 'both') [effect, mode] = ['both', RM_MODE.windy | RM_MODE.bouncy];
    else if (rollPerEntry) [effect, mode] = ['perEntry', RM_MODE.pick | RM_MODE.windy | RM_MODE.bouncy];
    else {
      rolled = true;
      [effect, mode] = rngFor(a.boss).int(2) === 0 ? ['windy', RM_MODE.windy] : ['bouncy', RM_MODE.bouncy];
    }
    rows.push({ boss: a.boss, owner: a.effectOwner, setting, effect, mode, rolled });
  }
  return rows;
}

/** The 16 mode bytes (index = BossFlags bit). */
export function roomEffectModes(rows: readonly RoomEffectRow[]): Uint8Array {
  const out = new Uint8Array(RM_OPT.modeCount);
  for (const r of rows) out[dsBoss(r.boss)!.flagBit] = r.mode;
  return out;
}

export interface RoomEffectShared {
  warmupFrames: number;
  dust: boolean;
  holdJumpBounce: boolean;
  doubleJumpCancel: boolean;
  /**
   * Boss check: run only while a live entity of the boss is in the room and not in its intro, so the effect stops at
   * the killing blow (not when BossFlags is set after the death animation) and never blows while the boss sleeps or
   * waits for its intro (Great Armor, Balore). Default on.
   */
  stopAtKill: boolean;
  /**
   * The "Windy" / "Bouncy" text label when the effect starts (our own companion module roomEffectsLabel, written while
   * this is on; src/engines/diamond/mods/roomEffectsLabel.ts). Default on.
   */
  label: boolean;
}

export function roomEffectShared(params: Readonly<Record<string, unknown>>): RoomEffectShared {
  return {
    warmupFrames: Math.max(0, Math.min(0xffff, Math.round(Number(params.warmupFrames ?? 90)))),
    dust: params.dust !== false,
    holdJumpBounce: params.holdJumpBounce !== false,
    doubleJumpCancel: params.doubleJumpCancel !== false,
    // not a registry parameter yet (docs: contract change); read it if it is ever appended
    stopAtKill: params.stopAtKill !== false,
    label: roomEffectsLabelOn(params),
  };
}

export function roomEffectFlags(s: RoomEffectShared): number {
  return (s.dust ? RM_FLAG.dust : 0) | (s.holdJumpBounce ? RM_FLAG.holdJump : 0) | (s.doubleJumpCancel ? RM_FLAG.doubleJumpCancel : 0) | (s.stopAtKill ? RM_FLAG.bossCheck : 0);
}

const EFFECT_TEXT: Record<RoomEffectKind, string> = { windy: 'windy', bouncy: 'bouncy', both: 'windy and bouncy (test)', perEntry: 'windy or bouncy, picked again on every entry (test)' };

/** The spoiler line (every patch-time roll spelled out). */
export function roomEffectsSpoiler(rows: readonly RoomEffectRow[], s: RoomEffectShared): string {
  const bosses = rows.map((r) => `${dsBoss(r.boss)!.name} ${EFFECT_TEXT[r.effect]}${r.rolled ? ' (rolled per seed)' : ''}`).join(', ');
  const opts = [
    `starts ${s.warmupFrames} frames after the fight starts`,
    `dust ${s.dust ? 'on' : 'off'}`,
    `hold jump to keep bouncing ${s.holdJumpBounce ? 'on' : 'off'}`,
    `a double jump ends a bounce ${s.doubleJumpCancel ? 'on' : 'off'}`,
    s.stopAtKill ? 'runs only while the boss is up (not before it wakes or during its intro; stops at the killing blow)' : 'stops when the boss counts as defeated',
    roomEffectsLabelSpoiler(s.label),
  ];
  return `Room effects: ${bosses}; ${opts.join('; ')}`;
}

/** The intro update functions present in this ROM (each entry's installing literal checked), at most introCount. */
export function roomEffectIntroList(readU32: (addr: number) => number): { updates: number[]; missing: string[] } {
  const updates: number[] = [];
  const missing: string[] = [];
  for (const e of RM_INTRO_ENTITIES) {
    if (readU32(e.literal) === e.update && updates.length < RM_OPT.introCount) updates.push(e.update);
    else missing.push(dsBoss(e.boss)!.name);
  }
  return { updates, missing };
}

function writeModule(api: DsModApi): void {
  const shared = roomEffectShared(api.params);
  const rows = resolveRoomEffects(api.arena(), (boss) => api.rng(`boss/${boss}`), api.params.rollPerEntry === true);
  const w = shared.warmupFrames;
  api.writeAt('roomEffects', 'rm_opts', RM_OPT.flags, [roomEffectFlags(shared), 0, w & 0xff, (w >>> 8) & 0xff]);
  api.writeAt('roomEffects', 'rm_opts', RM_OPT.modes, roomEffectModes(rows));
  const intro = roomEffectIntroList((a) => api.readU32(a));
  const introBytes = new Uint8Array(RM_OPT.introCount * 4);
  intro.updates.forEach((u, i) => new DataView(introBytes.buffer).setUint32(i * 4, u >>> 0, true));
  api.writeAt('roomEffects', 'rm_opts', RM_OPT.intro, introBytes);
  const affected = intro.missing.filter((name) => rows.some((r) => dsBoss(r.boss)!.name === name));
  if (affected.length) api.warn(`Windy / bouncy arenas: the intro of ${affected.join(', ')} is not where it is in the original game, so the effect may already run while that boss waits for its intro.`);
  // the label module is written exactly while `label` is on (registry companionModules), whichever mod brought this one
  if (shared.label) writeRoomEffectsLabel(api);
  if (rows.length) api.spoiler(roomEffectsSpoiler(rows, shared));
  else api.note('Windy / bouncy arenas: no boss has an arena effect (every boss is set to off), so no fight changes.');
}

export const roomEffects: DsModImpl = {
  id: 'roomEffects',
  implemented: true,
  applyModule(api) {
    writeModule(api);
  },
  apply() {
    // everything (this mod's grid and the challenge mods' bosses) is written by applyModule, which the engine runs
    // before every apply whenever the module is in use
  },
};
