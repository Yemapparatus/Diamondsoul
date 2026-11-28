// GBA BIOS LZ77 (type 0x10), for the one compressed sprite sheet a palette mod edits (docs/PALETTES.md "Sprite
// sheets"). The mod's file carries only the pixels it changes; the sheet itself is the player's own ROM data, so the
// engine decompresses it, applies the edit and compresses it again in place.
//
// Stream: 0x10, the decompressed size (24 bits, little endian), then groups of a flag byte (most significant bit
// first) and eight tokens: a 0 bit is one literal byte, a 1 bit a back reference of two bytes, length 3-18 (high
// nibble + 3) and displacement 1-4096 (low 12 bits + 1). Our compressor never uses displacement 1, so the result
// also decompresses correctly into VRAM (16-bit writes), and pads the stream to a multiple of 4 bytes.

export class Lz77Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Lz77Error';
  }
}

export interface Lz77Stream {
  /** The decompressed data. */
  readonly data: Uint8Array;
  /** Offset just past the last token read (before any padding). */
  readonly end: number;
}

/** Decompresses the stream at `off`. Throws Lz77Error on a malformed stream (no 0x10 header, data past the end of `buf`, a reference before the start). */
export function lz77Decompress(buf: Uint8Array, off: number): Lz77Stream {
  if (off < 0 || off + 4 > buf.length || buf[off] !== 0x10) throw new Lz77Error(`No LZ77 stream at offset 0x${off.toString(16)}.`);
  const size = buf[off + 1]! | (buf[off + 2]! << 8) | (buf[off + 3]! << 16);
  const data = new Uint8Array(size);
  let p = off + 4;
  let o = 0;
  const byte = () => {
    if (p >= buf.length) throw new Lz77Error('The LZ77 stream runs past the end of the data.');
    return buf[p++]!;
  };
  while (o < size) {
    const flags = byte();
    for (let bit = 7; bit >= 0 && o < size; bit--) {
      if (!(flags & (1 << bit))) {
        data[o++] = byte();
        continue;
      }
      const hi = byte();
      const lo = byte();
      const len = (hi >> 4) + 3;
      const disp = (((hi & 0x0f) << 8) | lo) + 1;
      if (disp > o) throw new Lz77Error(`An LZ77 back reference points before the start of the data (at 0x${o.toString(16)}).`);
      for (let k = 0; k < len && o < size; k++, o++) data[o] = data[o - disp]!;
    }
  }
  return { data, end: p };
}

/**
 * For each decompressed byte of the stream at `off`, the offset in `buf` of the literal that holds it, or -1 when a
 * back reference writes it. (Changing such a literal changes that byte, and every later byte copied from it.)
 */
export function lz77Literals(buf: Uint8Array, off: number): Int32Array {
  const size = lz77Decompress(buf, off).data.length;
  const at = new Int32Array(size).fill(-1);
  let p = off + 4;
  let o = 0;
  while (o < size) {
    const flags = buf[p++]!;
    for (let bit = 7; bit >= 0 && o < size; bit--) {
      if (!(flags & (1 << bit))) {
        at[o++] = p++;
        continue;
      }
      o += (buf[p]! >> 4) + 3;
      p += 2;
    }
  }
  return at;
}

const MIN_LEN = 3;
const MAX_LEN = 18;
const MIN_DISP = 2;
const MAX_DISP = 4096;
const LITERAL_BITS = 9;
const MATCH_BITS = 17;

/**
 * Compresses `data` into the smallest stream this format allows for it (an optimal parse: every choice between a
 * literal and a back reference is decided by the total size of the rest). Deterministic: the same input always gives
 * the same bytes. Displacement 1 is never used (see above).
 */
export function lz77Compress(data: Uint8Array): Uint8Array {
  const n = data.length;
  if (n > 0xffffff) throw new Lz77Error('Too much data for one LZ77 stream.');
  // For each position, the nearest displacement that gives each match length (0 = none).
  const best = new Uint16Array(n * (MAX_LEN + 1));
  // Hash chains over the next 3 bytes, so only candidates that can reach the minimum length are compared.
  const head = new Int32Array(1 << 16).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const key = (i: number) => ((data[i]! << 8) ^ (data[i + 1]! << 4) ^ data[i + 2]!) & 0xffff;
  for (let i = 0; i < n; i++) {
    if (i + MIN_LEN <= n) {
      const h = key(i);
      for (let j = head[h]!; j >= 0; j = prev[j]!) {
        const d = i - j;
        if (d > MAX_DISP) break;
        if (d < MIN_DISP) continue;
        let l = 0;
        while (l < MAX_LEN && i + l < n && data[i + l] === data[j + l]) l++;
        for (let L = MIN_LEN; L <= l; L++) if (!best[i * (MAX_LEN + 1) + L]) best[i * (MAX_LEN + 1) + L] = d;
        // Candidates come nearest first, so a full-length match leaves nothing for farther ones to improve.
        if (l === MAX_LEN) break;
      }
      prev[i] = head[h]!;
      head[h] = i;
    }
  }
  // cost[i]: the fewest bits that encode data[i..]; take[i]: the length chosen there (1 = a literal).
  const cost = new Float64Array(n + 1);
  const take = new Uint8Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let c = LITERAL_BITS + cost[i + 1]!;
    let t = 1;
    for (let L = MIN_LEN; L <= MAX_LEN && i + L <= n; L++) {
      if (!best[i * (MAX_LEN + 1) + L]) continue;
      const m = MATCH_BITS + cost[i + L]!;
      if (m < c) {
        c = m;
        t = L;
      }
    }
    cost[i] = c;
    take[i] = t;
  }
  const out: number[] = [0x10, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
  for (let i = 0; i < n; ) {
    const flagAt = out.length;
    out.push(0);
    let flags = 0;
    for (let bit = 7; bit >= 0 && i < n; bit--) {
      const L = take[i]!;
      if (L === 1) {
        out.push(data[i]!);
        i++;
        continue;
      }
      const v = ((L - MIN_LEN) << 12) | (best[i * (MAX_LEN + 1) + L]! - 1);
      out.push(v >> 8, v & 0xff);
      flags |= 1 << bit;
      i += L;
    }
    out[flagAt] = flags;
  }
  while (out.length % 4) out.push(0);
  return Uint8Array.from(out);
}
