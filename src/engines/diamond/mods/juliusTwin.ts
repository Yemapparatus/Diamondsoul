// Second Julius (DiamondSoul list item 13, "Second Julius at 500HP?"). Design: docs/DIAMONDSOUL-DESIGN.md 3.10,
// research docs/re/diamond/bosses.md 8. Module juliusTwin (src-asm/diamond/juliusTwin/julius_twin.asm; slot
// 0x087B7000, RAM 0x0203F280, frame hook 4, spawn record uid 0x3D at 0x0203F2AC). Our own code. Contract:
// docs/DIAMONDSOUL.md "Mod-author contract".
//
// No vanilla byte is changed: everything goes through entity fields at run time.
//   * twin modes: once Julius is at or below the threshold (absolute HP, also when Fuse scales his HP), a second
//     Julius (enemy 0x6E with var A 0 = straight into the fight, no intro) joins on the far side of the screen with the
//     twin HP: by default (mode twin, the user's 2026-10-20 decision) a fixed HP, 500; mode twinShare = a share of
//     Julius's HP in the final ROM, 100% = a full copy (the default of 2026-10-19; links keep the mode they carry).
//     Both are one twin HP for the module. An on-damaged wrapper keeps the twin out of the kill path (no defeat script, BossFlags, music change,
//     EXP, drops or CopperSoul gear reset) and removes it with the common enemy death effect when its HP runs out;
//     the real Julius is held at 1 HP until then, so his own defeat scene plays once, after both;
//   * refill mode (fallback): Julius regains the amount once at the threshold, no twin;
//   * graphics (JTF_MUX): the two Juliuses share one paged VRAM slot for their body; while the twin stands they and
//     their afterimages draw through the module's page multiplexer (julius_twin.asm, header "Graphics"): frames of
//     different pages take turns instead of being drawn from the wrong tiles;
//   * Grand Cross (2026-10-22, the user's request: the second Julius cast Grand Cross while Julius attacked normally;
//     built in, no switch): the twin gets Julius's "Grand Cross cast" bit (+0x14 bit 3) at its spawn, so it never
//     casts one and fights as a phase-2 Julius; and it does not join while Julius's own Grand Cross runs or is still
//     due (option gcLine = floor(his HP in the final ROM / 3), his vanilla trigger line). Julius keeps his one cast.
// Patch time (here): reads Julius's enemy-table entry and his on-damaged callback from the final ROM (refusing a ROM
// where another patch changed them), works out the twin HP (the share of his HP there, or the fixed HP) and his Grand
// Cross line, writes the option block and the spoiler line. Nothing is rolled.

import type { Bytes } from '../../types';
import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';

const GBA = 0x08000000;

/** Byte offsets of jt_opts (keep equal to JTO_* of julius_twin.asm). */
export const JT_OPT = {
  flags: 0x00,
  tries: 0x01,
  threshold: 0x02,
  amount: 0x04,
  y: 0x06,
  update: 0x08,
  vanilla: 0x0c,
  screenXLeft: 0x10,
  screenXRight: 0x12,
  dieFrames: 0x14,
  retry: 0x15,
  unsafe: 0x16,
  dieSound: 0x18,
  arriveSound: 0x1a,
  /** Julius's Grand Cross line (floor(his HP / 3)); 0 = unknown: the twin waits only while his cross runs. */
  gcLine: 0x1c,
  /** 0x1E: padding. */
  size: 0x20,
} as const;
/** JTF_*. */
export const JT_FLAG = { on: 0x01, refill: 0x02, flash: 0x04, mux: 0x08 } as const;
/** The module's RAM block (JTR_* of julius_twin.asm), for the emulator scripts and tests. */
export const JT_RAM = {
  base: 0x0203f280,
  phase: 0x00,
  status: 0x01,
  tries: 0x02,
  delay: 0x03,
  real: 0x04,
  twin: 0x08,
  twinHits: 0x0c,
  holds: 0x0e,
  frame: 0x10,
  realHp: 0x14,
  twinHp: 0x16,
  dying: 0x18,
  fights: 0x19,
  killState: 0x1a,
  realHits: 0x1b,
  waited: 0x1c,
  lastDamage: 0x1e,
  size: 0x20,
} as const;
/** The page multiplexer's RAM block (JTD_* of julius_twin.asm; layout.json's second juliusTwin block). */
export const JT_MUX_RAM = {
  base: 0x0203f2d0,
  frame: 0x00,
  page: 0x04,
  vslot: 0x05,
  turn: 0x06,
  /** Harness switch (emulator before/after runs only): non-zero = no filtering. */
  off: 0x07,
  conflicts: 0x08,
  hidden: 0x0a,
  loads: 0x0c,
  wraps: 0x0e,
  size: 0x10,
} as const;
/** JTP_* (JT_RAM.phase). */
export const JT_PHASES = ['idle', 'wait', 'twin', 'done', 'refilled', 'failed'] as const;
/** JTS_* (JT_RAM.status). */
export const JT_STATUS = ['none', 'fight started', 'twin spawned', 'spawn refused, retrying', 'gave up (vanilla fight)', 'twin HP ran out', 'twin removal running', 'twin removed', 'twin vanished', 'refilled'] as const;
/** The twin's spawn record (core RAM, uid 0x3D). */
export const JT_SPAWN_RECORD = 0x0203f2ac;
export const JT_SPAWN_UID = 0x3d;

/** Julius in the vanilla ROM (docs/re/diamond/bosses.md 8; checked against the clean ROM). */
export const JULIUS = {
  id: 0x6e,
  flagBit: 2,
  create: 0x080cfab1,
  update: 0x080cfed1,
  /** On-damaged callback, installed by JuliusBelmontCreate's var A 0 path (literal at 0x080CFC00). */
  onDamaged: 0x080d1a45,
  onDamagedLiteral: 0x080cfc00,
  /** Kill sound of his vanilla on-damaged callback (0x080D1A52), used as the twin's fall cue. */
  fallSound: 0x1e1,
} as const;
export const ENEMY_TABLE = 0x080e9644;
export const ENEMY_RECORD = 0x24;

/**
 * Fixed tuning (not registry parameters). States in which the twin is not removed yet: 1 intro, 8 Grand Cross (it
 * drives its cross entity; unreachable for the twin since 2026-10-22, kept), 9, 12, 13 (scripted moves); 0xF0
 * (defeat) and any state >= 16 never.
 */
export const JT_TUNING = {
  spawnY: 175,
  screenXLeft: 200,
  screenXRight: 40,
  tries: 3,
  retryFrames: 30,
  dieFrames: 0x40,
  unsafeStates: [1, 8, 9, 12, 13] as readonly number[],
  dieSound: JULIUS.fallSound,
  arriveSound: 0,
  flash: true,
  /** The page multiplexer for the shared body graphics (JTF_MUX). */
  multiplex: true,
} as const;

/** The registry's modes: a twin with a fixed HP (default, 500), a twin with a share of Julius's HP, the refill. */
export type JuliusTwinMode = 'twinShare' | 'twin' | 'refill';

/**
 * Highest twin HP: below the module's JT_HP_SHIELD (0x7000), the HP a vanilla hit sees (so a hit never reaches the
 * kill branch). Fuse scales Julius's 6000 HP by at most x2, so a full copy always fits.
 */
export const JT_TWIN_HP_MAX = 0x6fff;
/** Highest refill amount (the module caps the refilled HP at JT_HP_MAX 9999 too). */
export const JT_REFILL_MAX = 9999;

export interface JuliusTwinOptions {
  /** The module's two modes (a share and a fixed twin HP are both one twin HP for it). */
  mode: 'twin' | 'refill';
  threshold: number;
  /** The twin HP (twin mode, already worked out) or the refill amount. */
  amount: number;
  update: number;
  onDamaged: number;
  /** The twin HP is this share (%) of Julius's HP in the ROM (mode twinShare); null / absent = a fixed HP. */
  sharePercent?: number | null;
  /**
   * Julius's Grand Cross line in the ROM (jtGrandCrossLine): the twin does not join while his HP is below it and he
   * has not cast yet. Absent / 0 = unknown: the twin waits only while his cross runs.
   */
  gcLine?: number;
}

const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
const rd32 = (rom: Bytes, a: number) => (rd16(rom, a) | (rd16(rom, a + 2) << 16)) >>> 0;

export interface JuliusEntry {
  hp: number;
  update: number;
  onDamaged: number;
}

/**
 * Julius's enemy-table entry and on-damaged callback in a ROM (after Fuse, the QoL and the palette). Fuse's stat
 * randomizer may change his HP; any change to his functions means another patch rewrote him: refused.
 */
export function readJulius(rom: Bytes): JuliusEntry {
  const e = ENEMY_TABLE + JULIUS.id * ENEMY_RECORD;
  if (e + ENEMY_RECORD - GBA > rom.length || rd32(rom, e) !== JULIUS.create || rd32(rom, e + 4) !== JULIUS.update) {
    throw new DiamondError('MOD_PRECHECK', 'Second Julius: Julius (enemy 0x6E) no longer has his original create / update functions in this ROM; an IPS patch or another tool changed him.', 'juliusTwin', e);
  }
  if (rd32(rom, JULIUS.onDamagedLiteral) !== JULIUS.onDamaged) {
    throw new DiamondError('MOD_PRECHECK', "Second Julius: Julius's on-damaged callback (literal 0x080CFC00) is not the original one in this ROM; an IPS patch or another tool changed it.", 'juliusTwin', JULIUS.onDamagedLiteral);
  }
  return { hp: rd16(rom, e + 0x0c), update: JULIUS.update, onDamaged: JULIUS.onDamaged };
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};

/** A share of Julius's HP in this ROM: at least 1, at most JT_TWIN_HP_MAX. */
export const jtShareHp = (maxHp: number, pct: number): number =>
  Math.max(1, Math.min(JT_TWIN_HP_MAX, Math.floor((maxHp * Math.max(1, Math.min(100, Math.round(pct)))) / 100)));

/**
 * Julius's Grand Cross line: his decide state casts it once when his HP is below Divide2(table HP, 3) (0x080D00AE-
 * 0x080D00CE; 2000 in the game, Fuse's stat scaling moves it with his HP).
 */
export const jtGrandCrossLine = (maxHp: number): number => Math.max(0, Math.min(0xffff, Math.floor(maxHp / 3)));

/** The module's options from the registry parameters and Julius's HP in this ROM. */
export function juliusTwinOptions(p: Record<string, unknown>, j: JuliusEntry): JuliusTwinOptions {
  const mode: JuliusTwinMode = p.mode === 'refill' ? 'refill' : p.mode === 'twinShare' ? 'twinShare' : 'twin';
  const threshold = clampInt(p.threshold, 1, 9999, 500);
  const gcLine = jtGrandCrossLine(j.hp);
  if (mode === 'twinShare') {
    const pct = clampInt(p.twinHpPercent, 1, 100, 100);
    return { mode: 'twin', threshold, amount: jtShareHp(j.hp, pct), update: j.update, onDamaged: j.onDamaged, sharePercent: pct, gcLine };
  }
  return { mode, threshold, amount: clampInt(p.twinHp, 1, mode === 'refill' ? JT_REFILL_MAX : JT_TWIN_HP_MAX, 500), update: j.update, onDamaged: j.onDamaged, sharePercent: null, gcLine };
}

export function jtUnsafeMask(states: readonly number[]): number {
  let m = 0;
  for (const s of states) if (s >= 0 && s < 16) m |= 1 << s;
  return m;
}

/** The 0x20-byte option block jt_opts. */
export function juliusTwinOptionBlock(o: JuliusTwinOptions, t: typeof JT_TUNING = JT_TUNING): Uint8Array {
  const b = new Uint8Array(JT_OPT.size);
  const dv = new DataView(b.buffer);
  b[JT_OPT.flags] = JT_FLAG.on | (o.mode === 'refill' ? JT_FLAG.refill : 0) | (t.flash ? JT_FLAG.flash : 0) | (t.multiplex ? JT_FLAG.mux : 0);
  b[JT_OPT.tries] = t.tries;
  dv.setUint16(JT_OPT.threshold, clampInt(o.threshold, 1, 9999, 500), true);
  dv.setUint16(JT_OPT.amount, clampInt(o.amount, 1, o.mode === 'refill' ? JT_REFILL_MAX : JT_TWIN_HP_MAX, 500), true);
  dv.setInt16(JT_OPT.y, t.spawnY, true);
  dv.setUint32(JT_OPT.update, o.update >>> 0, true);
  dv.setUint32(JT_OPT.vanilla, o.onDamaged >>> 0, true);
  dv.setInt16(JT_OPT.screenXLeft, t.screenXLeft, true);
  dv.setInt16(JT_OPT.screenXRight, t.screenXRight, true);
  b[JT_OPT.dieFrames] = t.dieFrames;
  b[JT_OPT.retry] = t.retryFrames;
  dv.setUint16(JT_OPT.unsafe, jtUnsafeMask(t.unsafeStates), true);
  dv.setUint16(JT_OPT.dieSound, t.dieSound, true);
  dv.setUint16(JT_OPT.arriveSound, t.arriveSound, true);
  dv.setUint16(JT_OPT.gcLine, clampInt(o.gcLine ?? 0, 0, 0xffff, 0), true);
  return b;
}

/** The spoiler line (nothing is rolled: the mod has no random part). */
export function juliusTwinSpoiler(o: Pick<JuliusTwinOptions, 'mode' | 'threshold' | 'amount' | 'sharePercent'>, juliusHp: number): string {
  const at = `at ${o.threshold} HP or less (absolute; Julius has ${juliusHp} HP in this ROM)`;
  if (o.mode === 'refill') return `Second Julius (fallback mode): ${at} Julius regains ${o.amount} HP, once; nothing is rolled`;
  const hp = o.sharePercent != null ? `${o.sharePercent}% of Julius's HP (${o.amount} of ${juliusHp})` : `${o.amount} HP`;
  return (
    `Second Julius: ${at} a second Julius with ${hp} joins on the far side of the screen, straight into the fight (no intro); ` +
    `it never casts Grand Cross and does not join while Julius's own Grand Cross (once, below ${jtGrandCrossLine(juliusHp)} HP) runs or is still due; ` +
    'Julius cannot fall below 1 HP while the second one is to come or stands, so the defeat scene plays once, after both; nothing is rolled'
  );
}

export const juliusTwin: DsModImpl = {
  id: 'juliusTwin',
  implemented: true,
  apply(api) {
    const j = readJulius(api.rom);
    const o = juliusTwinOptions(api.params, j);
    api.writeAt('juliusTwin', 'jt_opts', 0, juliusTwinOptionBlock(o));
    api.spoiler(juliusTwinSpoiler(o, j.hp));
    if (o.threshold >= j.hp) {
      api.warn(
        `Second Julius: the threshold (${o.threshold} HP) is at or above Julius's HP in this ROM (${j.hp}), so ${o.mode === 'refill' ? 'the refill comes' : 'the second Julius joins'} as soon as the fight starts.`,
      );
    }
  },
};
