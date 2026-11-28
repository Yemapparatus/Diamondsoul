// Merging a palette mod into a randomized ROM (docs/PALETTES.md "Merge rule").
//
// The mod is a BPS patch for the clean ROM, so it cannot be applied to Fuse's output directly. Instead the pipeline
// takes the mod's changes (patched clean ROM vs clean ROM) and copies them into the output wherever the randomizer
// (and, with QoL first, the QoL patch) left the clean bytes alone. The unit is one GBA color: an aligned 16-bit
// word (BGR555, little endian). A word is taken from the mod only when BOTH of its bytes are still the clean ones,
// so a color is always entirely the randomizer's or entirely the mod's, never half of each (Fuse's palette shuffle
// often changes only one byte of a color). Bytes the user's IPS patches write (`skip`, from ./ips.ts) are left to
// the patches even where they hold the clean value.

import type { Bytes } from '../types';
import { rangesOverlap, type ByteRanges } from './ips';

/**
 * Offsets (even) of the aligned 16-bit words in which `patched` differs from `clean`. Both must have the same
 * length; a lone last byte of an odd length counts as a word of its own.
 */
export function changedColorWords(clean: Bytes, patched: Bytes): Uint32Array {
  if (clean.length !== patched.length) throw new Error('changedColorWords: the two ROMs differ in size');
  const n = clean.length;
  const out: number[] = [];
  // Compare 32 bits at a time where both views allow it (the 8 MiB ROM normally does), then look closer.
  const aligned = clean.byteOffset % 4 === 0 && patched.byteOffset % 4 === 0;
  let i = 0;
  if (aligned) {
    const words = n >>> 2;
    const a = new Uint32Array(clean.buffer, clean.byteOffset, words);
    const b = new Uint32Array(patched.buffer, patched.byteOffset, words);
    for (let w = 0; w < words; w++) {
      if (a[w] === b[w]) continue;
      const o = w << 2;
      if (clean[o] !== patched[o] || clean[o + 1] !== patched[o + 1]) out.push(o);
      if (clean[o + 2] !== patched[o + 2] || clean[o + 3] !== patched[o + 3]) out.push(o + 2);
    }
    i = words << 2;
  }
  for (; i < n; i += 2) if (clean[i] !== patched[i] || (i + 1 < n && clean[i + 1] !== patched[i + 1])) out.push(i);
  return Uint32Array.from(out);
}

/**
 * In place: for every word in `words`, when `out` still holds `base`'s bytes there (both of them), copy `source`'s
 * bytes. `base` is what the stage before the merge started from (the clean ROM, or the QoL-patched clean ROM when
 * the QoL patch goes first) and `source` the same thing with the palette mod (patched clean ROM, or the QoL patch of
 * it). A word with a byte in `skip` (what the IPS patches write) is never taken. Returns how many words were taken.
 */
export function mergeColorWords(out: Bytes, base: Bytes, source: Bytes, words: Uint32Array, skip: ByteRanges = []): number {
  const n = Math.min(out.length, base.length, source.length);
  let taken = 0;
  for (let k = 0; k < words.length; k++) {
    const h = words[k]!;
    if (h >= n) continue;
    const two = h + 1 < n;
    if (out[h] !== base[h] || (two && out[h + 1] !== base[h + 1])) continue;
    if (skip.length && rangesOverlap(skip, h, h + 2)) continue;
    out[h] = source[h]!;
    if (two) out[h + 1] = source[h + 1]!;
    taken++;
  }
  return taken;
}

export interface PaletteMergeStats {
  /** Bytes the palette mod changes in the clean ROM. */
  changed: number;
  /** Of those, the bytes the merge gave the mod's value (they hold it in the final ROM). */
  applied: number;
  /** The rest: bytes the randomizer, the IPS patches, the QoL patch or the DiamondSoul layer decide. */
  kept: number;
}

/**
 * Counts, over the bytes the mod changes, how many hold its value in `final`. Bytes in `skip` (the IPS patches'
 * footprint) count as kept even when a patch happens to write the mod's own value: the merge did not apply them.
 */
export function paletteMergeStats(final: Bytes, clean: Bytes, patched: Bytes, words: Uint32Array, skip: ByteRanges = []): PaletteMergeStats {
  let changed = 0;
  let applied = 0;
  const n = Math.min(final.length, clean.length, patched.length);
  for (let k = 0; k < words.length; k++) {
    const h = words[k]!;
    const skipped = skip.length > 0 && rangesOverlap(skip, h, h + 2);
    for (let j = h; j < h + 2 && j < n; j++) {
      if (clean[j] === patched[j]) continue;
      changed++;
      if (!skipped && final[j] === patched[j]) applied++;
    }
  }
  return { changed, applied, kept: changed - applied };
}

/**
 * The ranges the merge must take whole (the compressed sprite sheets a mod rewrites, PaletteProvider.wholeRanges)
 * that it cannot take whole: a byte in them that the stages before the merge changed (`out` differs from `base`),
 * that the QoL patch wrote before them (`base` differs from `clean`) or that an IPS patch writes (`skip`). Such a
 * sheet stays entirely as those stages left it; the pipeline adds these ranges to `skip`.
 */
export function blockedWholeRanges(out: Bytes, base: Bytes, clean: Bytes, whole: ByteRanges, skip: ByteRanges = []): [number, number][] {
  const blocked: [number, number][] = [];
  for (const [a, b] of whole) {
    let hit = skip.length > 0 && rangesOverlap(skip, a, b);
    for (let i = a; !hit && i < b && i < out.length; i++) hit = out[i] !== base[i] || base[i] !== clean[i];
    if (hit) blocked.push([a, b]);
  }
  return blocked;
}
