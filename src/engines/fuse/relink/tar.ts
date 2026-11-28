// ustar reader, a port of armthumb.elf32.TarArchive (constructor `nc`, pretty/fuse.js 10267-10385).
// docs/re/fuse-patches.md section 6.2.
import { bytesToString, parseJavaInt, slice } from './bytes';
import { RelinkError, TarError } from './errors';

export interface TarMember {
  /** Basename (ustar prefix + "/" + name, then everything after the last "/"). */
  name: string;
  data: Uint8Array;
}

function field(block: Uint8Array, from: number, to: number): Uint8Array {
  const f = block.subarray(from, to);
  const z = f.indexOf(0);
  return z < 0 ? f : f.subarray(0, z);
}

/** Size field: leading octal digits of bytes 124..135 (`rc`); no digits or overflow -> "Invalid entry size". */
function entrySize(block: Uint8Array): number {
  let s = '';
  for (let k = 124; k < 136; k++) {
    const c = block[k];
    if (!(c >= 48 && c <= 55)) break;
    s += String.fromCharCode(c);
  }
  try {
    return parseJavaInt(s, 8);
  } catch (e) {
    if (e instanceof RelinkError && e.javaClass === 'java.lang.NumberFormatException') throw new TarError('Invalid entry size');
    throw e;
  }
}

export function parseTar(n: Uint8Array): TarMember[] {
  if ((n.length & 511) !== 0) throw new TarError('Invalid size');
  const out: TarMember[] = [];
  let t = 0;
  let zeros = 0;
  while (t < n.length && zeros < 2) {
    // VA(KA(), n, t, 512 + t | 0): once t has wrapped negative (a size field near 2^31) this is an EMPTY slice.
    const block = slice(n, t, (t + 512) | 0);
    t = (t + 512) | 0;
    // Jh(cA(), o, r) = java.util.Arrays.equals against a 512-byte zero block: an empty slice is not equal, so it
    // goes to the header path, whose empty size field throws "Invalid entry size" (rc).
    if (block.length === 512 && block.every((b) => b === 0)) {
      zeros++;
      continue;
    }
    zeros = 0;
    const prefix = field(block, 345, 500);
    let name = bytesToString(prefix.length > 0 ? Uint8Array.of(...prefix, 47, ...field(block, 0, 100)) : field(block, 0, 100));
    const slash = name.lastIndexOf('/');
    if (slash >= 0) name = name.substring(slash + 1);
    const size = entrySize(block);
    const flag = block[156];
    // Regular files only (type NUL or '0'), non-empty, with a name.
    if ((flag === 0 || flag === 48) && size > 0 && name.length > 0) {
      if (((t + size) | 0) > n.length) throw new TarError('Unexpected end');
      // VA(KA(), n, t, t + s | 0): the end wraps like the check above (empty data when it wrapped negative).
      out.push({ name, data: slice(n, t, (t + size) | 0) });
    }
    t = -512 & ((511 + ((t + size) | 0)) | 0);
  }
  if (zeros < 2) throw new TarError('Unexpected end');
  return out;
}
