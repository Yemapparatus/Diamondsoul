// Which bytes the user's IPS patches write, for the palette merge (docs/PALETTES.md "Merge rule"). Fuse applies the
// IPS patches inside its own stage, so a record that writes a byte with its clean value (IPS tools often merge nearby
// changes into one record) leaves no trace in the output. The merge therefore asks the files themselves and leaves
// every byte a record covers to the patch, whatever value it writes.
//
// The files are read the way Fuse's own reader does (aosrando.IPSFile `mt` and IPSFile.applyTo `$t`,
// research/pretty/fuse.js 1313-1358; docs/re/fuse-pipeline.md section 10), so exactly the files Fuse applies count:
//   * the file must start with "PATCH", else Fuse rejects it (and the page skips it: it writes nothing);
//   * records follow while at least 3 bytes remain: a 24-bit offset, a 16-bit size and the data, or size 0 and an
//     RLE run (16-bit count, one value byte); a record that runs past the end of the file makes Fuse reject the file;
//   * offset 0x454F46 ("EOF") ends the file only when nothing or exactly 3 bytes (a 24-bit size) follow it; with a
//     size, the output is resized to it (cut or zero-filled). Anywhere else it is an ordinary record offset;
//   * 1 or 2 trailing bytes are ignored, and a missing "EOF" is accepted.
// tests/palette.test.ts checks this reader against Fuse's own mt/$t on synthetic and randomly damaged files.

/** Half-open byte ranges [start, end), sorted by start and disjoint. */
export type ByteRanges = ReadonlyArray<readonly [number, number]>;

const EOF_MARK = 0x454f46;
/** End of an open range: past any offset a ROM or an IPS record can have. */
const OPEN_END = 0x7fffffff;

export interface IpsWrites {
  /**
   * The records' ranges, in file order. An RLE run of length 0 writes nothing; it is kept as an empty range because
   * Fuse still grows the output to its offset (zero-filled, past the end of the ROM it gets).
   */
  readonly records: ReadonlyArray<readonly [number, number]>;
  /** The size the "EOF" trailer resizes the output to, or null without one. */
  readonly resize: number | null;
}

/** What one IPS file writes, or null when Fuse's IPS reader rejects the file (the page then skips it). */
export function readIpsWrites(file: Uint8Array): IpsWrites | null {
  const n = file.length;
  // "PATCH"
  if (n < 5 || file[0] !== 0x50 || file[1] !== 0x41 || file[2] !== 0x54 || file[3] !== 0x43 || file[4] !== 0x48) return null;
  const u16 = (i: number) => (file[i]! << 8) | file[i + 1]!;
  const u24 = (i: number) => (file[i]! << 16) | (file[i + 1]! << 8) | file[i + 2]!;
  const records: [number, number][] = [];
  let resize: number | null = null;
  let t = 5;
  while (t + 3 <= n) {
    const off = u24(t);
    t += 3;
    if (off === EOF_MARK) {
      if (t === n) break;
      if (t + 3 === n) {
        resize = u24(t);
        break;
      }
    }
    if (t + 2 > n) return null;
    const size = u16(t);
    t += 2;
    if (size !== 0) {
      if (t + size > n) return null;
      records.push([off, off + size]);
      t += size;
    } else {
      if (t + 3 > n) return null;
      const count = u16(t);
      t += 3;
      records.push([off, off + count]);
    }
  }
  return { records, resize };
}

/** Sorts and joins ranges that overlap or touch. */
export function normalizeRanges(ranges: Iterable<readonly [number, number]>): [number, number][] {
  const sorted = [...ranges].filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * Every byte the IPS files that Fuse accepts may write, as sorted disjoint ranges. A resize trailer covers everything
 * from its size on: a cut removes those bytes, and a later file that grows the output again fills them with zeros.
 * A record past the end also grows the output with zeros, but only past the end of the ROM the file is applied to,
 * where no palette color lies (Fuse always starts from the 8 MiB ROM; only a cut, covered above, makes it shorter).
 */
export function ipsFootprint(files: Iterable<Uint8Array>): ByteRanges {
  const all: (readonly [number, number])[] = [];
  for (const f of files) {
    const w = readIpsWrites(f);
    if (!w) continue;
    all.push(...w.records);
    if (w.resize !== null) all.push([w.resize, OPEN_END]);
  }
  return normalizeRanges(all);
}

/** Whether any byte of [start, end) lies in `ranges` (binary search). */
export function rangesOverlap(ranges: ByteRanges, start: number, end: number): boolean {
  let lo = 0;
  let hi = ranges.length;
  // first range that ends after `start`
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ranges[mid]![1] <= start) lo = mid + 1;
    else hi = mid;
  }
  return lo < ranges.length && ranges[lo]![0] < end;
}

/**
 * Applies an IPS file to `target` in place (a palette mod shipped as an IPS, docs/PALETTES.md). Strict, unlike the
 * reader above: "PATCH", then records (RLE runs too) that stay inside `target`, then "EOF" and nothing after it (no
 * resize). Throws an Error saying what is wrong; `target` may be partly written by then, so pass a copy.
 */
export function applyIps(target: Uint8Array, file: Uint8Array): void {
  const n = file.length;
  if (n < 8 || file[0] !== 0x50 || file[1] !== 0x41 || file[2] !== 0x54 || file[3] !== 0x43 || file[4] !== 0x48) throw new Error('Not an IPS file.');
  const u16 = (i: number) => (file[i]! << 8) | file[i + 1]!;
  const u24 = (i: number) => (file[i]! << 16) | (file[i + 1]! << 8) | file[i + 2]!;
  let t = 5;
  for (;;) {
    if (t + 3 > n) throw new Error('The IPS file ends without "EOF".');
    const off = u24(t);
    t += 3;
    if (off === EOF_MARK) {
      if (t !== n) throw new Error('The IPS file has bytes after "EOF".');
      return;
    }
    if (t + 2 > n) throw new Error('An IPS record runs past the end of the file.');
    let size = u16(t);
    t += 2;
    if (size !== 0) {
      if (t + size > n) throw new Error('An IPS record runs past the end of the file.');
      if (off + size > target.length) throw new Error(`An IPS record writes past the end of the ROM (at 0x${off.toString(16)}).`);
      target.set(file.subarray(t, t + size), off);
      t += size;
    } else {
      if (t + 3 > n) throw new Error('An IPS record runs past the end of the file.');
      size = u16(t);
      if (off + size > target.length) throw new Error(`An IPS record writes past the end of the ROM (at 0x${off.toString(16)}).`);
      target.fill(file[t + 2]!, off, off + size);
      t += 3;
    }
  }
}
