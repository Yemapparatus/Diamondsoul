// Fuse's naming-screen markers (ChecksumDisplay, Fuse Update 47), re-implemented so they can be recomputed over
// the FINAL ROM when DiamondSoul changed it (docs/DIAMONDSOUL.md "Naming-screen markers", docs/re/combo-order.md
// section 3). Port of the verified re-implementation in tools/re/combo-oracle.js (cdHash, JRandom, cdPairsFromHash):
//
//   hash = 0x12345678 + sum over every byte i of int8(rom[i]) * (i + 1)   (32-bit wrap), computed with Fuse's own
//          table, code and hook ranges still holding Fuse's INPUT bytes (ChecksumDisplay runs last, before it writes);
//   r    = java.util.Random(hash); 12 pairs (x, y): pairs 0-3 use x ranges [6,40] / [198,232] and y [7,33],
//          pairs 4-11 x [-2,40] / [192,232] and y [-8,24] (even pair = left range, odd = right);
//   table at 0x08701400: 12 x (s16 x, s16 y).
//
// The cosmetic palette mod must not change the markers (docs/PALETTES.md): the recompute hashes the ROM with every
// color the palette merge applied put back to the value it had before the merge (see `paletteNeutral`).

import type { Bytes } from '../../engines/types';

const GBA = 0x08000000;
export const MARKER_TABLE = 0x08701400 - GBA;
export const MARKER_TABLE_LEN = 48;
const CD_CODE_END = 0x08701484 - GBA;
const CD_HOOK = 0x080064e8 - GBA;
const CD_HOOK_LEN = 8;
const KG: readonly (readonly (readonly [number, number])[])[] = [
  [
    [6, 40],
    [198, 232],
  ],
  [
    [-2, 40],
    [192, 232],
  ],
];
const LG: readonly (readonly [number, number])[] = [
  [7, 33],
  [-8, 24],
];

/** java.util.Random, exact (48-bit LCG). */
export class JavaRandom {
  private s: bigint;
  constructor(seed: number) {
    this.s = (BigInt.asUintN(64, BigInt(seed | 0)) ^ 0x5deece66dn) & ((1n << 48n) - 1n);
  }
  next(bits: number): number {
    this.s = (this.s * 0x5deece66dn + 0xbn) & ((1n << 48n) - 1n);
    return Number(BigInt.asIntN(32, this.s >> BigInt(48 - bits)));
  }
  nextInt(bound: number): number {
    if ((bound & -bound) === bound) return this.next(31) >> Math.clz32(bound);
    for (;;) {
      const bits = this.next(31);
      const val = bits % bound;
      if (((bits - val + (bound - 1)) | 0) >= 0) return val;
    }
  }
}

export type MarkerPairs = [number, number][];

/** The 12 marker positions for a hash. */
export function markerPairsFromHash(hash: number): MarkerPairs {
  const r = new JavaRandom(hash);
  const out: MarkerPairs = [];
  for (let k = 0; k < 12; k++) {
    const g = k < 4 ? 0 : 1;
    const xr = KG[g]![k & 1]!;
    const yr = LG[g]!;
    const x = r.nextInt(1 + (xr[1] - xr[0])) + xr[0];
    const y = r.nextInt(1 + (yr[1] - yr[0])) + yr[0];
    out.push([x, y]);
  }
  return out;
}

/** The marker table as it is in a ROM. */
export function readMarkerPairs(rom: Bytes): MarkerPairs {
  const out: MarkerPairs = [];
  for (let k = 0; k < 12; k++) {
    const o = MARKER_TABLE + 4 * k;
    out.push([(((rom[o]! | (rom[o + 1]! << 8)) << 16) >> 16), (((rom[o + 2]! | (rom[o + 3]! << 8)) << 16) >> 16)]);
  }
  return out;
}

/** The 48 table bytes for a set of pairs. */
export function markerTableBytes(pairs: MarkerPairs): Uint8Array {
  const out = new Uint8Array(MARKER_TABLE_LEN);
  pairs.forEach(([x, y], k) => {
    out[4 * k] = x & 255;
    out[4 * k + 1] = (x >> 8) & 255;
    out[4 * k + 2] = y & 255;
    out[4 * k + 3] = (y >> 8) & 255;
  });
  return out;
}

/** A byte the hash must see with another value than the ROM holds. */
export interface ByteOverride {
  offset: number;
  value: number;
}

/**
 * Fuse's ChecksumDisplay hash of `rom` as Fuse would compute it if `rom` were its working ROM: the table, code and
 * hook ranges hashed with `restoreFrom`'s bytes (Fuse's input; bytes past its end count as 0, like Fuse's zero
 * padding), and every override applied.
 */
export function markerHash(rom: Bytes, restoreFrom: Bytes, overrides: Iterable<ByteOverride> = []): number {
  let h = 0x12345678 | 0;
  const n = rom.length;
  for (let i = 0; i < n; i++) h = (h + Math.imul((rom[i]! << 24) >> 24, i + 1)) | 0;
  const fix = (i: number, value: number) => {
    if (i >= n) return;
    h = (h + Math.imul(((value << 24) >> 24) - ((rom[i]! << 24) >> 24), i + 1)) | 0;
  };
  const orig = (i: number) => (i < restoreFrom.length ? restoreFrom[i]! : 0);
  const restored = new Set<number>();
  for (const [a, b] of [
    [MARKER_TABLE, CD_CODE_END],
    [CD_HOOK, CD_HOOK + CD_HOOK_LEN],
  ] as const) {
    for (let i = a; i < b; i++) {
      fix(i, orig(i));
      restored.add(i);
    }
  }
  for (const o of overrides) {
    if (restored.has(o.offset)) continue;
    fix(o.offset, o.value);
  }
  return h;
}

/** Whether Fuse's ChecksumDisplay is installed in `rom` (its hook differs from the input's bytes). */
export function hasChecksumDisplay(rom: Bytes, restoreFrom: Bytes): boolean {
  if (rom.length < CD_CODE_END) return false;
  for (let i = CD_HOOK; i < CD_HOOK + CD_HOOK_LEN; i++) if (rom[i] !== (i < restoreFrom.length ? restoreFrom[i] : 0)) return true;
  return false;
}

export interface PaletteMergeRecord {
  /** Offsets (even) of the color words the merge took from the palette mod. */
  words: readonly number[];
  /** The bytes the merge compared with (they were in the output before the merge). */
  base: Bytes;
  /** The bytes the merge wrote. */
  source: Bytes;
}

/**
 * Overrides that make the hash ignore the palette mod: every byte of a merged color that still holds the merged
 * value goes back to its value before the merge. A later stage (the QoL patch with Fuse first) that wrote another
 * value keeps its value, as it would without the palette. (A later stage writing exactly the mod's value over a
 * merged color is indistinguishable and treated as the merge's; no such write is known: docs/DIAMONDSOUL.md.)
 */
export function* paletteNeutral(final: Bytes, merge: PaletteMergeRecord | null): Generator<ByteOverride> {
  if (!merge) return;
  for (const w of merge.words) {
    for (let i = w; i < w + 2 && i < final.length; i++) {
      if (merge.source[i] === merge.base[i]) continue;
      if (final[i] === merge.source[i]) yield { offset: i, value: merge.base[i]! };
    }
  }
}

export interface RestampResult {
  /** The table was written (ChecksumDisplay present). */
  written: boolean;
  /** The table differs from the one before. */
  changed: boolean;
  hash: number;
  before: MarkerPairs;
  pairs: MarkerPairs;
}

/**
 * Recomputes the marker table of `rom` in place. `restoreFrom` = the pipeline's input ROM (Fuse's input in both
 * orders: the QoL patch never writes these ranges). `merge` = the palette merge, so cosmetic colors do not count.
 */
export function restampMarkers(rom: Bytes, restoreFrom: Bytes, merge: PaletteMergeRecord | null = null): RestampResult {
  const before = readMarkerPairs(rom);
  if (!hasChecksumDisplay(rom, restoreFrom)) return { written: false, changed: false, hash: 0, before, pairs: before };
  const hash = markerHash(rom, restoreFrom, paletteNeutral(rom, merge));
  const pairs = markerPairsFromHash(hash);
  rom.set(markerTableBytes(pairs), MARKER_TABLE);
  return { written: true, changed: JSON.stringify(pairs) !== JSON.stringify(before), hash, before, pairs };
}
