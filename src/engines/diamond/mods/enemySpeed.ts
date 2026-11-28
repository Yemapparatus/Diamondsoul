// Plus or minus speed (DiamondSoul list item 3) and the shared speed module that Graham always faster (list item 12)
// and Kaizo Graham's final-form speed also use. Design: docs/DIAMONDSOUL-DESIGN.md 3.8 / 3.9 with the user's
// decisions (2026-10-20 play test: regular enemies only, bosses never rolled; slower = 50-75 % of normal speed, faster =
// 115-125 %, in 5 % steps; the tag is always "+Sp" / "-Sp"; Kaizo Graham's final form +25 %; Graham +Speed stays its
// own switch; third play test: the common enemies of Creaking Skull, Manticore, Great Armor and Big Golem are rolled
// too; then: one roll per type for those four, applied to their common enemies and to their boss's fight, with the
// same tag on both; every other boss is never rolled; 2026-10-22, after the fourth play test: faster = 125 / 130 / 135 /
// 140 / 145 / 150 % at the user's request ("+speed 25 % to 50 % faster"), slower unchanged, the allplus test profile at
// 150 %; the speed module needed no change: it takes k up to 20). Evidence: docs/re/diamond/stats-and-weapons.md part A,
// docs/re/diamond/bosses.md 7. Module enemySpeed (src-asm/diamond/enemySpeed/speed.asm; slot 0x087B4000, strings
// 0x087B9100, RAM 0x0203F300; site 0x08000B96 + trampoline 0x081075B8; the EN enemy-name pointers). The third play
// test's per-copy name call (0x0806BAA6, trampoline 0x08107558, French string-table entries 0x781-0x784) is retired:
// no build writes it. Contract: docs/DIAMONDSOUL.md.
//
// Patch time (here):
//   * applyModule (whenever enemySpeed, grahamSpeed or Kaizo Graham's final-form speed is applied): the BL at
//     0x08000B96, the trampoline, and the option block spd_config: one class byte per enemy type (the roll of this
//     mod, Graham's forced class; the four shared boss types' bytes carry SPC_CLASS_FLAG.sharedBoss: their boss changes
//     only after the boss gate has been open for SPC.warmup frames in a row), the boss rules (companion parts,
//     exclusions, room-wide bits, state gates; Graham's gate is the final-form whitelist when Kaizo Graham's speed is
//     on), the warm-up, the 20-frame phase masks and the budget;
//   * enemySpeed.apply: the name tags (a copy of each rolled type's current name, Fuse's or vanilla, with ",+Sp" /
//     " +Sp" appended, the name shortened where the popup is too narrow; its EN pointer re-pointed, so the four shared
//     boss types show the tag on their common enemies and their boss alike) and the spoiler lines with every roll;
//   * grahamSpeed.apply / kaizoGraham.apply: their spoiler lines.
// Run time (speed.asm): a classified room entity's update runs twice (plus) or not at all (minus) on k of 20 frames.
//
// Rolls: per enemy type from its own sub-stream of this mod's RNG ("DiamondSoul/enemySpeed/type/<id>/<seed>"), so a
// type's roll depends only on the seed and the profile, and Fuse's java.util.Random is never touched.

import type { Bytes } from '../../types';
import type { DsModApi, DsModImpl } from '../api';
import { DiamondError } from '../errors';
import { dsRng } from '../rng';

const GBA = 0x08000000;

// ------------------------------------------------------------------------------------------------ game facts
export const SPEED_ENEMY_COUNT = 113;
/** EN string table; enemy id -> string 605 + id (SetEnemyMessage's table 0x080EA628 holds 605 + id for all 113). */
export const EN_STRING_TABLE = 0x08506b38;
export const ENEMY_NAME_STRING0 = 605;
export const enemyNamePointer = (id: number): number => EN_STRING_TABLE + (ENEMY_NAME_STRING0 + id) * 4;
/** Fuse EnemyStatRando writes its rebuilt names from here (docs/re/diamond/stats-and-weapons.md A.3). */
export const FUSE_NAME_AREA = [0x08704000, 0x08708000] as const;
/** Enemy table (113 x 0x24); +4 = update pointer (Thumb). */
export const ENEMY_TABLE = 0x080e9644;

/**
 * The four boss types that are also common enemies: Creaking Skull, Manticore, Great Armor, Big Golem. Their create
 * functions pick the boss from var A (the room record's +8, entity +0x30): var A != 0 is the boss (1, Great Armor 0x0F),
 * var A 0 a common enemy (vanilla rooms 3:11, 5:9, 6:18, 7:44 and every Fuse enemy-rando placement). One roll per type
 * (the user's request after the third play test): the class applies to the common enemies everywhere and to the boss
 * in its fight (speed.asm: the boss gate, i.e. the fight bit, no event or intro freeze, no forced input, plus
 * SPC.warmup open frames in a row; never while it dies, HP <= 0), and the type's one name (605 + id) carries the tag on
 * both. The boss is the room's boss wherever its record sits, so Fuse's boss shuffle needs nothing more. Their bosses'
 * parts copy position and animation from the boss's own entity every frame (bosses.md), so only the typed entity has
 * the class (SPC_CLASS_FLAG.sharedBoss also keeps the class away from the companion and room-wide rules).
 */
export const SHARED_BOSS_IDS: readonly number[] = [0x21, 0x36, 0x3c, 0x45];
/** The boss-only enemy types (Headhunter .. Chaos): never rolled (2026-10-20: their speed changes only through their own
 * switches). */
export const BOSS_ONLY_IDS: readonly number[] = [0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70];
/** Every boss's enemy type (the shared four, then 0x6A-0x70). */
export const BOSS_TYPE_IDS: readonly number[] = [...SHARED_BOSS_IDS, ...BOSS_ONLY_IDS];
export const GRAHAM_ID = 0x6f;

/** Types never rolled (softlock / desync / scripted, docs/re/diamond/stats-and-weapons.md A.6), besides the bosses. */
export const NEVER_ROLLED: Readonly<Record<number, string>> = {
  0x15: 'Minotaur (Fuse MinotaurFakeOut replaces its create function; var A 1 is a scripted quasi-boss)',
  0x1a: 'Quetzalcoatl (its body segments fall out of step when updated twice: Xanthus special-cases it)',
  0x3f: 'Needles (the double update in Aria of Sorrow Reprise leaves it out)',
  0x40: 'Man-Eater (its tentacles are separate entities and fall out of step)',
  0x5f: 'Succubus (var A 0 is the scripted fake Mina)',
};

/**
 * Boss parts that follow their boss's class (update pointer -> owner id). `noHp`: the part has no HP (the HP test is
 * skipped). Pointers checked as code literals in the clean ROM. Of the boss-only types only those with a dedicated speed
 * tweak (Graham) ever have a class now; the others' rules stay for completeness. The four shared boss types need none:
 * their bosses' parts copy the boss entity's position and animation every frame (Creaking Skull 0x0809808D, Manticore
 * 0x08073215 / 0x080733D5, Great Armor 0x0808E165, Big Golem 0x080AC6E9; traced 2026-10-20).
 */
export const SPEED_COMPANIONS: readonly { update: number; owner: number; noHp: boolean; what: string }[] = [
  // Graham's first form (0x080D42A9) follows him through the room-wide rule; his final form's body is created by
  // FUN_080D31D0 (the core's state 3 sub-state 0 -> 1, 2000 HP in the emulator), its head 0x080D34FD and its
  // attack director 0x080D3B8D follow through the room-wide rule
  { update: 0x080d32f9, owner: 0x6f, noHp: false, what: "Graham's final form body (FUN_080D31D0, literal 0x080D3200)" },
  { update: 0x080d374d, owner: 0x6f, noHp: true, what: "Graham's hands (literal 0x080D366C)" },
  { update: 0x080b4c7d, owner: 0x6d, noHp: true, what: "Balore's hands (literal 0x080B4FD0)" },
];
/** Never changed through a boss rule (they are not enemy types). */
export const SPEED_EXCLUSIONS: readonly { update: number; what: string }[] = [
  { update: 0x080d5455, what: "Graham's spinning fireballs (Xanthus leaves them out: lag)" },
  { update: 0x080ba37d, what: "Man-Eater's tentacles" },
];

/**
 * Owner state gates. `blocked`: the owner's states +0x0A that are never changed. `allowed` (instead): the only
 * (state, sub-state) pairs in which the owner and its parts change (sub-state 0xFF = any). `partGuard`: a part in its
 * own state 0 (appearing) or >= 0xE0 (killing hit, defeat) is never changed. Parts follow the owner's last record;
 * `whenAbsent` = what they do when the owner was not seen for 3 frames.
 */
export interface SpeedGate {
  owner: number;
  blocked?: readonly number[];
  allowed?: readonly (readonly [number, number])[];
  partGuard?: boolean;
  whenAbsent: boolean;
  what: string;
}
export const SPEED_GATES: readonly SpeedGate[] = [
  { owner: 0x6f, blocked: [0x01, 0xe0, 0xf0], whenAbsent: false, what: 'Graham: intro (1), killing hit (0xE0), defeat sequence (0xF0)' },
  { owner: 0x6e, blocked: [0x01, 0x08, 0x09, 0x0b, 0x0c, 0x0d, 0xf0], whenAbsent: false, what: "Julius: his scripted states (1, 8, 9, 11, 12, 13, 0xF0; docs/re/diamond/bosses.md 8)" },
];
/**
 * Graham's gate while Kaizo Graham's final-form speed is on (docs/re/diamond/bosses.md 7, traced in the emulator
 * 2026-10-20): his core 0x080D5DF5 stays in its fight state 3 for the whole fight; sub-state 0 = his first form (phase 1
 * and its fireball phase, "phase 2", and the transformation that follows), sub-state 1 = the final form (set when
 * FUN_080D31D0 creates it), state 0xF0 = his defeat. Only (3, 1) is allowed, and the final form's parts never change
 * while they appear (their state 0) or are beaten (0xE0, 0xF0). The core itself keeps its speed (SPC.fixed): in
 * sub-state 1 it only watches the body's dead flag (0x080D2818), so the final form's speed is its parts' alone.
 */
export const KAIZO_GRAHAM_GATE: SpeedGate = {
  owner: GRAHAM_ID,
  allowed: [[0x03, 0x01]],
  partGuard: true,
  whenAbsent: false,
  what: "Graham (Kaizo Graham): his final form only (core state 3 sub-state 1; never while a part appears or is beaten)",
};

// ------------------------------------------------------------------------------------------------ speed.asm layout
/** Byte offsets of spd_config (keep equal to SPC_* of speed.asm). */
export const SPC = {
  enabled: 0x00,
  flags: 0x01,
  budget: 0x02,
  ncomp: 0x03,
  ngate: 0x04,
  nexcl: 0x05,
  hookBit: 0x06,
  /** u8: open-gate frames in a row before a shared boss type's boss changes (speed.asm SPC_WARMUP) */
  warmup: 0x07,
  /** u8[16] per owner id: the owner entity itself keeps its speed (only its parts change; Kaizo Graham's core) */
  fixed: 0x08,
  class: 0x18,
  roomWide: 0x8c,
  excl: 0x9c,
  gate: 0xbc,
  comp: 0xec,
  pattern: 0x14c,
  size: 0x1a0,
  gateSize: 12,
  compSize: 8,
  maxExcl: 8,
  maxGate: 4,
  maxComp: 12,
  /** Bytes of a gate entry's list: 10 blocked states or 5 (state, sub-state) pairs. */
  maxGateList: 10,
} as const;
export const SPC_FLAG = { spread: 0x01, bossGate: 0x02, hookOff: 0x04 } as const;
/**
 * Flag bits of a class byte (above the class itself: k = class & 0x1F, 0x80 = slower). sharedBoss (speed.asm
 * SPD_CLS_SHAREDBOSS): a type that is a common enemy and a boss at once; as the room's boss it changes only after the
 * boss gate has been open for SPC.warmup frames in a row, and its class never reaches anything through the companion or
 * room-wide rules (its bosses' parts follow the boss's entity). Set by speedOptionBlock for SHARED_BOSS_IDS.
 */
export const SPC_CLASS_FLAG = { sharedBoss: 0x40 } as const;
/**
 * Open-gate frames in a row before a shared boss type's boss changes. Seen in the emulator (all four bosses): after
 * the door's intro freeze (GlobalFlags 0x80) one frame runs with the gate open before the walk-in's forced input
 * starts; with 3 neither that frame nor the next (the walk-in's first frame, when the door's update sets the input
 * stamp after the frame's gate was read) counts.
 */
export const SHARED_BOSS_WARMUP = 3;
/** Flag bits of a gate entry's second byte (its low 4 bits = the list length). */
export const SPC_GATE_FLAG = { whenAbsent: 0x80, whitelist: 0x40, partGuard: 0x20 } as const;
/** Frames per speed cycle: a class is k of 20 frames (5 % steps). */
export const SPEED_CYCLE = 20;
/** The phase mask of each k = 0..20: phase p is active when floor((p + 1) k / 20) > floor(p k / 20) (evenly spread). */
export function speedPatterns(): number[] {
  const out: number[] = [];
  for (let k = 0; k <= SPEED_CYCLE; k++) {
    let m = 0;
    for (let p = 0; p < SPEED_CYCLE; p++) if (Math.floor(((p + 1) * k) / SPEED_CYCLE) > Math.floor((p * k) / SPEED_CYCLE)) m |= 1 << p;
    out.push(m >>> 0);
  }
  return out;
}
export const SPEED_PATTERNS: readonly number[] = speedPatterns();
/** RAM (DS_RAM_ENEMYSPEED = 0x0203F300) as the emulator scripts read it (keep equal to SPDR_* of speed.asm). */
export const SPEED_RAM = {
  base: 0x0203f300,
  lastFrame: 0x00,
  budget: 0x04,
  gateOk: 0x05,
  roomBoss: 0x06,
  /** bit 0 boss gate open, bit 1 module off, bit 2 untyped room entities may change in this room (the wrapper's fast path), bits 3..7 the frame phase 0..19 */
  frameFlags: 0x07,
  list: 0x08,
  gateFrames: 0x0c,
  extra: 0x14,
  skip: 0x18,
  bossExtra: 0x1c,
  bossSkip: 0x1e,
  lastBoss: 0x20,
  /** u32 frames in a row the boss gate was open (0 after a closed frame or a room change) */
  openRun: 0x24,
  /**
   * u32[5] the wrapper's full path keeps UpdateEntities' r4, r5, r6, r7 and its return address here while it runs an
   * update (never on the stack: every update is entered at UpdateEntities' own sp, as vanilla enters it; 2026-11-07)
   */
  save: 0x28,
  size: 0x3c,
} as const;
export const SPEED_HOOK_INDEX = 7;

// ------------------------------------------------------------------------------------------------ classes
/**
 * Class byte: 0 = unchanged; 0x01..0x14 = plus k/20 (an extra update on k of 20 frames: +5 % .. +100 %);
 * 0x81..0x8A = minus k/20 (k of 20 updates skipped: -5 % .. -50 %).
 */
export const MINUS = 0x80;
export const CLASS_STEP_PERCENT = 100 / SPEED_CYCLE;
export const MAX_PLUS_CLASS = SPEED_CYCLE;
export const MAX_MINUS_K = SPEED_CYCLE / 2;
/** Signed percent change of a class: +20 for 0x04, -30 for 0x86. */
export const classPercent = (c: number): number => (c === 0 ? 0 : (c & MINUS ? -1 : 1) * (c & 0x1f) * CLASS_STEP_PERCENT);
/** "+20%" / "-30%" / "0%". */
export function classLabel(c: number): string {
  const p = classPercent(c);
  return p === 0 ? '0%' : `${p > 0 ? '+' : ''}${p}%`;
}
/** The speed of a class in percent of normal: 120 for 0x04, 70 for 0x86. */
export const classSpeedPercent = (c: number): number => 100 + classPercent(c);
/** The class of a signed percent change (5 % steps; plus capped at +100 %, minus at -50 %). */
export function classForPercent(percent: number): number {
  const k = Math.round(Math.abs(percent) / CLASS_STEP_PERCENT);
  if (percent > 0) return Math.max(1, Math.min(MAX_PLUS_CLASS, k));
  if (percent < 0) return MINUS | Math.max(1, Math.min(MAX_MINUS_K, k));
  return 0;
}
/** Graham's class from the grahamSpeed percent choice. */
export const grahamClass = (percent: number): number => classForPercent(Math.max(5, percent));
/** Kaizo Graham's final form: +25 % (5 of 20 frames: exactly 25 updates per 20 frames). */
export const KAIZO_FINAL_FORM_PERCENT = 25;
export const KAIZO_FINAL_FORM_CLASS = classForPercent(KAIZO_FINAL_FORM_PERCENT);

/**
 * The rolled tiers: faster = 125 / 130 / 135 / 140 / 145 / 150 % speed (k = 5..10; 115 / 120 / 125 % until 2026-10-22),
 * slower = 75 / 70 / 65 / 60 / 55 / 50 %. A type's stream draws the share first and the tier second, so for the same
 * seed and profile the same types are faster / slower as before the change, and the slower tiers are the same.
 */
export const PLUS_TIERS: readonly number[] = [25, 30, 35, 40, 45, 50].map(classForPercent);
export const MINUS_TIERS: readonly number[] = [-25, -30, -35, -40, -45, -50].map(classForPercent);

export type SpeedProfile = 'mild' | 'wild' | 'plus' | 'minus' | 'allplus' | 'allminus';
export interface ProfileDef {
  /** Probability (in 1/1000) of a plus roll, then of a minus roll. */
  readonly plus: number;
  readonly minus: number;
  readonly plusTiers: readonly number[];
  readonly minusTiers: readonly number[];
  /** Every eligible type gets this class (stress tests). */
  readonly all?: number;
  readonly text: string;
}
const RANGES = 'faster = 125-150 % speed, slower = 50-75 %, in 5 % steps';
export const SPEED_PROFILES: Readonly<Record<SpeedProfile, ProfileDef>> = {
  mild: { plus: 150, minus: 150, plusTiers: PLUS_TIERS, minusTiers: MINUS_TIERS, text: `mild: 15 % of the types faster, 15 % slower; ${RANGES}` },
  wild: { plus: 250, minus: 250, plusTiers: PLUS_TIERS, minusTiers: MINUS_TIERS, text: `wild: 25 % of the types faster, 25 % slower; ${RANGES}` },
  plus: { plus: 300, minus: 0, plusTiers: PLUS_TIERS, minusTiers: [], text: 'plus (test): 30 % of the types faster (125-150 % speed)' },
  minus: { plus: 0, minus: 300, plusTiers: [], minusTiers: MINUS_TIERS, text: 'minus (test): 30 % of the types slower (50-75 % speed)' },
  // the top of the faster range (the lag stress test of the human test plan; 125 % until 2026-10-22)
  allplus: { plus: 0, minus: 0, plusTiers: [], minusTiers: [], all: classForPercent(50), text: 'allplus (test): every type at 150 % speed' },
  allminus: { plus: 0, minus: 0, plusTiers: [], minusTiers: [], all: classForPercent(-50), text: 'allminus (test): every type at 50 % speed' },
};
export const speedProfile = (v: unknown): SpeedProfile => (typeof v === 'string' && v in SPEED_PROFILES ? (v as SpeedProfile) : 'mild');

/**
 * The enemy types the roll may change: every type but the never-rolled ones and the boss-only types. The four shared
 * boss types are in (one roll for their common enemies and their boss: SHARED_BOSS_IDS).
 */
export function eligibleTypes(): number[] {
  const out: number[] = [];
  for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
    if (NEVER_ROLLED[id] !== undefined || BOSS_ONLY_IDS.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/** Rolls the class of every enemy type (`rngFor(id)` = that type's own stream). Pure and deterministic. */
export function rollSpeedClasses(profile: SpeedProfile, rngFor: (id: number) => { int(n: number): number }): Uint8Array {
  const p = SPEED_PROFILES[profile];
  const cls = new Uint8Array(SPEED_ENEMY_COUNT);
  for (const id of eligibleTypes()) {
    if (p.all !== undefined) {
      cls[id] = p.all;
      continue;
    }
    const r = rngFor(id);
    const draw = r.int(1000);
    if (draw < p.plus) cls[id] = p.plusTiers[r.int(p.plusTiers.length)]!;
    else if (draw < p.plus + p.minus) cls[id] = p.minusTiers[r.int(p.minusTiers.length)]!;
  }
  return cls;
}

export interface SpeedConfig {
  classes: Uint8Array;
  budget: number;
  /** Owner ids whose room gets the room-wide rule (default: every boss-only type; a shared type's class never reaches parts). */
  roomWide?: readonly number[];
  /** The owner gates (default SPEED_GATES). */
  gates?: readonly SpeedGate[];
  /** Owner ids whose own entity keeps its speed (only their parts change). */
  ownerFixed?: readonly number[];
  flags?: number;
  hookBit?: number;
  /** Open-gate frames in a row before a shared boss type's boss changes (default SHARED_BOSS_WARMUP). */
  warmup?: number;
}

/** The second byte and the list of one gate entry. */
export function gateBytes(g: SpeedGate): number[] {
  const list = g.allowed ? g.allowed.flatMap(([s, sub]) => [s, sub]) : [...(g.blocked ?? [])];
  const n = g.allowed ? g.allowed.length : list.length;
  if (list.length > SPC.maxGateList || n > 15) throw new Error(`gate of 0x${g.owner.toString(16)}: list too long`);
  return [g.owner, n | (g.whenAbsent ? SPC_GATE_FLAG.whenAbsent : 0) | (g.allowed ? SPC_GATE_FLAG.whitelist : 0) | (g.partGuard ? SPC_GATE_FLAG.partGuard : 0), ...list];
}

/** The option block spd_config (SPC.size bytes). */
export function speedOptionBlock(c: SpeedConfig): Uint8Array {
  const b = new Uint8Array(SPC.size);
  const dv = new DataView(b.buffer);
  const gates = c.gates ?? SPEED_GATES;
  b[SPC.enabled] = c.classes.some((x) => x !== 0) ? 1 : 0;
  b[SPC.flags] = c.flags ?? SPC_FLAG.spread | SPC_FLAG.bossGate | SPC_FLAG.hookOff;
  b[SPC.budget] = Math.max(0, Math.min(255, Math.round(c.budget)));
  b[SPC.hookBit] = c.hookBit ?? SPEED_HOOK_INDEX;
  b[SPC.warmup] = Math.max(0, Math.min(255, Math.round(c.warmup ?? SHARED_BOSS_WARMUP)));
  for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
    const cls = (c.classes[id] ?? 0) & ~SPC_CLASS_FLAG.sharedBoss;
    // the shared boss types: their common enemies and (after the warm-up) their boss
    b[SPC.class + id] = cls && SHARED_BOSS_IDS.includes(id) ? cls | SPC_CLASS_FLAG.sharedBoss : cls;
  }
  for (const id of c.roomWide ?? BOSS_ONLY_IDS) b[SPC.roomWide + (id >> 3)]! |= 1 << (id & 7);
  for (const id of c.ownerFixed ?? []) b[SPC.fixed + (id >> 3)]! |= 1 << (id & 7);
  if (SPEED_EXCLUSIONS.length > SPC.maxExcl || gates.length > SPC.maxGate || SPEED_COMPANIONS.length > SPC.maxComp) throw new Error('speed rule tables too long');
  b[SPC.nexcl] = SPEED_EXCLUSIONS.length;
  SPEED_EXCLUSIONS.forEach((e, i) => dv.setUint32(SPC.excl + 4 * i, e.update >>> 0, true));
  b[SPC.ngate] = gates.length;
  gates.forEach((g, i) => b.set(gateBytes(g), SPC.gate + SPC.gateSize * i));
  b[SPC.ncomp] = SPEED_COMPANIONS.length;
  SPEED_COMPANIONS.forEach((x, i) => {
    const o = SPC.comp + SPC.compSize * i;
    dv.setUint32(o, x.update >>> 0, true);
    b[o + 4] = x.owner;
    b[o + 5] = x.noHp ? 1 : 0;
  });
  SPEED_PATTERNS.forEach((m, k) => dv.setUint32(SPC.pattern + 4 * k, m, true));
  return b;
}

// ------------------------------------------------------------------------------------------------ names and tags
/** 'glyph' (arrow glyphs) is retired since 2026-10-20: the settings turn it into 'text'. */
export type SpeedTagStyle = 'text' | 'none';
/**
 * The arrow glyphs of the retired 'glyph' style (font codes 147 / 148). No build writes them any more; the spoiler
 * still reads them (readableText) in case an older output is inspected.
 */
export const GLYPH_FAST = 147;
export const GLYPH_SLOW = 148;

/** The tag in Fuse's suffix style: +Sp (faster) or -Sp (slower), one tier. */
export function speedTag(c: number, style: SpeedTagStyle = 'text'): number[] {
  if (!c || style === 'none') return [];
  return [...`${c & MINUS ? '-' : '+'}Sp`].map((ch) => ch.charCodeAt(0));
}

/** The bytes of a game string (between the 01 00 header and the 06 0A terminator), or null when it is not one. */
export function readGameString(rom: Bytes, ptr: number, max = 64): number[] | null {
  const o = ptr - GBA;
  if (ptr < GBA || o + 4 > rom.length || rom[o] !== 0x01 || rom[o + 1] !== 0x00) return null;
  const out: number[] = [];
  for (let k = 2; k < max && o + k + 1 < rom.length; k++) {
    if (rom[o + k] === 0x06 && rom[o + k + 1] === 0x0a) return out;
    out.push(rom[o + k]!);
  }
  return null;
}
const rd32 = (rom: Bytes, a: number) => (rom[a - GBA]! | (rom[a - GBA + 1]! << 8) | (rom[a - GBA + 2]! << 16) | (rom[a - GBA + 3]! << 24)) >>> 0;

/** Fuse's rebuilt name "<Reduced> +Hp,-At,W-<g>": its last word is a list of Fuse stat tags. */
export function looksFuseBuilt(text: readonly number[]): boolean {
  const sp = text.lastIndexOf(0x20);
  if (sp <= 0 || sp === text.length - 1) return false;
  const items: number[][] = [[]];
  for (const c of text.slice(sp + 1)) {
    if (c === 0x2c) items.push([]);
    else items[items.length - 1]!.push(c);
  }
  const s = (a: number[]) => String.fromCharCode(...a);
  // +Hp -At +Df ..., or W-<glyphs> / R-<glyphs> (weaknesses / resistances: one custom font glyph per element)
  return items.every(
    (it) => /^[+-](Hp|At|Df)$/.test(s(it)) || (it.length >= 3 && (it[0] === 0x57 || it[0] === 0x52) && it[1] === 0x2d && it.slice(2).every((c) => c >= 0x80)),
  );
}

/**
 * Widest name the enemy-name popup shows cleanly, in pixels of the game's variable-width font. Measured in the emulator
 * (tools/emu/scripts/enemySpeed-smoke.mjs names): up to 104 px the box is clean; 105-109 px draw a stray column at its
 * left edge; 113 px and more break the box (only the last letters show). Vanilla names are at most 70 px, Fuse's
 * rebuilt ones up to about 106 px.
 */
export const SPEED_NAME_MAX_PX = 104;
/** Font width table: the advance of code c (>= 32) is the byte at 0x080E2EC1 + 4 * (c - 32). */
export const FONT_WIDTHS = 0x080e2ec1;
/** The fewest letters a shortened name keeps. */
export const SPEED_NAME_MIN_LETTERS = 2;

/** Pixel width of a text in the game font. */
export function textWidth(rom: Bytes, text: readonly number[]): number {
  let px = 0;
  for (const c of text) if (c >= 32) px += rom[FONT_WIDTHS + 4 * (c - 32) - GBA] ?? 0;
  return px;
}

/** How a tag was fitted into the popup: as is, without the separator, or with the name shortened. */
export type TagFit = 'text' | 'tight' | 'shortened';

export interface TaggedName {
  id: number;
  cls: number;
  /** The current name text (Fuse's rebuilt one or the vanilla one). */
  before: number[];
  after: number[];
  fuseBuilt: boolean;
  fit: TagFit;
  px: number;
}

/**
 * The tagged name of one type: "<Fuse name>,+Sp" after a Fuse-built name, "<name> +Sp" after a vanilla one. When that
 * is wider than the popup (SPEED_NAME_MAX_PX), the separator goes first (Fuse names: "...,W-<g>+Sp"), then the name's
 * first word (the enemy's name; Fuse's stat tags after it stay) is shortened, never below SPEED_NAME_MIN_LETTERS
 * letters. Null when nothing fits or the name is not a game string.
 */
export function tagName(rom: Bytes, id: number, cls: number, style: SpeedTagStyle = 'text', maxPx = SPEED_NAME_MAX_PX): TaggedName | null {
  if (!cls || style === 'none') return null;
  const ptr = rd32(rom, enemyNamePointer(id));
  const before = readGameString(rom, ptr);
  if (!before) return null;
  const fuseBuilt = (ptr >= FUSE_NAME_AREA[0] && ptr < FUSE_NAME_AREA[1]) || looksFuseBuilt(before);
  const sep = fuseBuilt ? 0x2c : 0x20;
  const tag = speedTag(cls, 'text');
  const tries: [TagFit, number[]][] = [
    ['text', [...before, sep, ...tag]],
    ['tight', [...before, ...(fuseBuilt ? [] : [sep]), ...tag]],
  ];
  const word = before.indexOf(0x20) > 0 ? before.indexOf(0x20) : before.length;
  for (let n = word - 1; n >= SPEED_NAME_MIN_LETTERS; n--) tries.push(['shortened', [...before.slice(0, n), ...before.slice(word), ...(fuseBuilt ? [] : [sep]), ...tag]]);
  for (const [fit, after] of tries) {
    const px = textWidth(rom, after);
    if (px <= maxPx) return { id, cls, before, after, fuseBuilt, fit, px };
  }
  return null;
}

function tagSummary(tagged: readonly TaggedName[], untagged: number, rawCodes = false): string {
  const n = (f: TagFit) => tagged.filter((t) => t.fit === f).length;
  const names = (k: number) => `${k} name${k === 1 ? '' : 's'}`;
  const parts = [`+Sp (faster) / -Sp (slower) on ${names(tagged.length)}`];
  if (n('tight')) parts.push(`${names(n('tight'))} without the comma before the tag (too wide for the popup otherwise): ${tagged.filter((t) => t.fit === 'tight').map((t) => readableText(t.after, rawCodes)).join(', ')}`);
  if (n('shortened')) parts.push(`${names(n('shortened'))} shortened to fit: ${tagged.filter((t) => t.fit === 'shortened').map((t) => readableText(t.after, rawCodes)).join(', ')}`);
  if (untagged) parts.push(`${names(untagged)} left untagged (no room in the popup)`);
  return parts.join('; ');
}

/** A string record: 01 00 <text> 06 0A 00 00, padded to 4 bytes. */
export function stringRecord(text: readonly number[]): number[] {
  const out = [0x01, 0x00, ...text, 0x06, 0x0a, 0x00, 0x00];
  while (out.length & 3) out.push(0);
  return out;
}

/** Readable text of a game string (non-ASCII bytes as <n>). */
export const showText = (t: readonly number[]): string => t.map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : `<${c}>`)).join('');

/**
 * Fuse's element glyphs (FontCustom codes 136-143 and 146, assigned in the order of its NewFontCharacters; the element
 * of each from EnemyView.WeakResist*): "W-" / "R-" lists in Fuse's rebuilt enemy names use them.
 */
export const FUSE_ELEMENT_GLYPHS: Readonly<Record<number, string>> = {
  0x88: 'Slash',
  0x89: 'Flame',
  0x8a: 'Water',
  0x8b: 'Thunder',
  0x8c: 'Dark',
  0x8d: 'Holy',
  0x8e: 'Poison',
  0x8f: 'Curse',
  0x92: 'Stone',
};

/**
 * Spoiler text of a game string: Fuse's element glyphs by name ("R-[Thunder]"), the retired speed arrows as ↑ / ↓, any
 * other non-ASCII byte as <n>. `rawCodes` (test builds) adds each glyph's code: "[Thunder]{139}".
 */
export function readableText(t: readonly number[], rawCodes = false): string {
  return t
    .map((c) => {
      if (c >= 32 && c < 127) return String.fromCharCode(c);
      const raw = rawCodes ? `{${c}}` : '';
      if (c === GLYPH_FAST) return '↑' + raw;
      if (c === GLYPH_SLOW) return '↓' + raw;
      if (FUSE_ELEMENT_GLYPHS[c]) return `[${FUSE_ELEMENT_GLYPHS[c]}]${raw}`;
      return `<${c}>`;
    })
    .join('');
}
const hex2 = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(2, '0');

/** The plain (vanilla) name of an enemy type, from the clean ROM when known, else the current text without Fuse's tags. */
export function plainEnemyName(rom: Bytes, id: number, cleanRom?: Bytes): string {
  const from = (r: Bytes) => readGameString(r, rd32(r, enemyNamePointer(id)));
  const clean = cleanRom ? from(cleanRom) : null;
  if (clean) return showText(clean).trim();
  const cur = from(rom);
  if (!cur) return `enemy ${hex2(id)}`;
  const t = looksFuseBuilt(cur) ? cur.slice(0, cur.lastIndexOf(0x20)) : cur;
  return showText(t).trim();
}

// ------------------------------------------------------------------------------------------------ the plan
export interface SpeedPlan {
  /** Final class per type (the roll, Graham's forced class on top). */
  classes: Uint8Array;
  /** The roll alone (null when enemySpeed is not applied). */
  rolled: Uint8Array | null;
  profile: SpeedProfile;
  budget: number;
  tag: SpeedTagStyle;
  /** Graham's forced class (grahamSpeed applied), else null. */
  graham: number | null;
  /** Kaizo Graham's final-form class (Kaizo Graham applied with its final-form speed on), else null. */
  kaizo: number | null;
  /** The owner gates written (Graham's is the final-form whitelist with Kaizo Graham's speed). */
  gates: readonly SpeedGate[];
  /** Owners whose own entity keeps its speed (Kaizo Graham: his core, which only watches the final form). */
  ownerFixed: readonly number[];
}

/** The roll's stream of one enemy type (the same as the enemySpeed api's rng('type/<id>'), whichever mod asks). */
export const speedTypeRng = (seed: number, id: number) => dsRng(`enemySpeed/type/${id}`, seed);

/** Kaizo Graham's final-form speed is on in these settings (Kaizo Graham applied, its finalSpeed not 'off'). */
export function kaizoFinalSpeedOn(api: Pick<DsModApi, 'applied' | 'settings'>): boolean {
  return api.applied.includes('kaizoGraham') && api.settings.mods.kaizoGraham.params.finalSpeed !== 'off';
}

/** Everything the speed mods write, from the settings; the same result in applyModule and in each apply. */
export function speedPlan(api: DsModApi): SpeedPlan {
  const es = api.settings.mods.enemySpeed;
  const p = es.params;
  const rolledOn = api.applied.includes('enemySpeed');
  const profile = speedProfile(p.profile);
  const rolled = rolledOn ? rollSpeedClasses(profile, (id) => speedTypeRng(api.ctx.seed, id)) : null;
  const classes = rolled ? rolled.slice() : new Uint8Array(SPEED_ENEMY_COUNT);
  let graham: number | null = null;
  let kaizo: number | null = null;
  let gates: readonly SpeedGate[] = SPEED_GATES;
  let ownerFixed: readonly number[] = [];
  // Kaizo Graham (fusecv's code patch for his attacks) and Graham +Speed are never combined (settings): with Kaizo
  // Graham, Graham's only speed change is his final form at +25 %
  if (kaizoFinalSpeedOn(api)) {
    kaizo = KAIZO_FINAL_FORM_CLASS;
    classes[GRAHAM_ID] = kaizo;
    gates = SPEED_GATES.map((g) => (g.owner === GRAHAM_ID ? KAIZO_GRAHAM_GATE : g));
    ownerFixed = [GRAHAM_ID];
  } else if (api.applied.includes('grahamSpeed') && !api.applied.includes('kaizoGraham')) {
    graham = grahamClass(Number(api.settings.mods.grahamSpeed.params.percent ?? 50));
    classes[GRAHAM_ID] = graham;
  }
  const tag: SpeedTagStyle = p.tag === 'none' ? 'none' : 'text';
  return { classes, rolled, profile, budget: Number(p.budget ?? 12), tag, graham, kaizo, gates, ownerFixed };
}

/** Writes the module-wide part (BL, trampoline, option block). */
export function writeSpeedModule(api: DsModApi, plan: SpeedPlan): void {
  // the per-call hook wraps every entity update: a third-party double-update patch (Xanthus's hyper mode) would stack
  // with it; the site check (EXPECT) refuses a changed call site
  api.writeTemplate('enemySpeed', 'speed_call');
  api.writeTemplate('enemySpeed', 'speed_tramp');
  api.writeAt('enemySpeed', 'spd_config', 0, speedOptionBlock({ classes: plan.classes, budget: plan.budget, gates: plan.gates, ownerFixed: plan.ownerFixed }));
}

/** "120% speed (+Sp)" for the spoiler. */
export const classSpoiler = (c: number): string => `${classSpeedPercent(c)}% speed (${String.fromCharCode(...speedTag(c))})`;

// ------------------------------------------------------------------------------------------------ the mod
export const enemySpeed: DsModImpl = {
  id: 'enemySpeed',
  implemented: true,
  applyModule(api) {
    writeSpeedModule(api, speedPlan(api));
  },
  apply(api) {
    const plan = speedPlan(api);
    const rolled = plan.rolled!;
    // name tags: a tagged copy of the current name (Fuse's or vanilla) of every rolled type, its pointer re-pointed
    // (Graham's forced class is never tagged: it is his own switch, not a roll). The four shared boss types' one name
    // is shown by their common enemies and their boss alike, both rolled together
    const strings = api.layout.modules.enemySpeed!.rom[1]!;
    let at = strings.start;
    const tagged: TaggedName[] = [];
    let untagged = 0;
    if (plan.tag !== 'none') {
      for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
        const cls = rolled[id]!;
        if (!cls) continue;
        const t = tagName(api.input, id, cls, plan.tag);
        if (!t) {
          untagged++;
          continue;
        }
        const rec = stringRecord(t.after);
        if (at + rec.length > strings.endExclusive) throw new DiamondError('MOD_PRECHECK', 'Plus or minus speed: the tagged names do not fit their string block.', 'enemySpeed');
        api.write(at, rec);
        api.writeU32(enemyNamePointer(id), at);
        at += rec.length;
        tagged.push(t);
      }
    }

    // spoiler: every roll (counts over the eligible types), each with its speed and tag
    const changed: string[] = [];
    let plus = 0;
    let minus = 0;
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
      const r = rolled[id]!;
      if (!r) continue;
      if (r & MINUS) minus++;
      else plus++;
      // a shared boss type: one roll for its common enemies and its boss (in the fight), the same tag on both
      const which = SHARED_BOSS_IDS.includes(id) ? ' (mobs and boss)' : '';
      changed.push(`${hex2(id)} ${plainEnemyName(api.input, id, api.ctx.cleanRom)}${which} ${classSpoiler(r)}`);
    }
    const eligible = eligibleTypes().length;
    api.spoiler(
      `Enemy speed (${SPEED_PROFILES[plan.profile].text}; regular enemy types, Creaking Skull, Manticore, Great Armor and Big Golem with their boss; other bosses never rolled): ${plus} faster, ${minus} slower of ${eligible} types` +
        (changed.length ? `: ${changed.join(', ')}` : ''),
    );
    const rules =
      `Enemy speed rules: an extra update (faster) or a skipped one (slower) on k of every 20 frames; up to ${plan.budget} extra updates per frame` +
      `; ${SHARED_BOSS_IDS.map(hex2).join(' ')}: one roll for the common enemies and the boss, the boss only in its fight (the fight bit set, no event, intro freeze or forced input, after ${SHARED_BOSS_WARMUP} such frames in a row; never while it dies)` +
      `; never rolled: the other bosses (${BOSS_ONLY_IDS.map(hex2).join(' ')}) and ${Object.keys(NEVER_ROLLED).map((k) => hex2(Number(k))).join(' ')}` +
      `; name tags: ${plan.tag === 'none' ? 'none' : tagSummary(tagged, untagged, api.testBuild)}`;
    api.spoiler(rules);
  },
};
