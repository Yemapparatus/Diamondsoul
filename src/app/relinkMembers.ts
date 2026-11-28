// Relink archives in the Patches view: what Fuse's page lists for each file, and its per-member removal.
//
// On Fuse's page a .tar entry expands with +/- and lists its object members; a member whose object carries the
// `removable` command gets an X that drops that object from the entry (Update 88; research/pretty/fuse.js
// 5693-5716). On Randomize the page flattens the entries into objects (6427-6431), so a removed member is simply
// not linked. Here the file handed to the engine is the user's archive with the removed member's tar header
// marked as a non-file entry (type '5'). The tar reader skips such entries without a message, exactly like any
// other non-file entry, and every other member is read from the same bytes, in the same order and under the same
// name, so the relinker sees the page's list. Sizes and offsets do not change, so nothing else moves.
// tests/ui-relink-members.test.ts compares the result with Fuse's own page (member X clicked) on the real ROM.

import type { NamedFile } from '../engines/types';
import { bytesToString } from '../engines/fuse/relink/bytes';
import { parseElf32 } from '../engines/fuse/relink/elf32';
import { ElfError } from '../engines/fuse/relink/errors';
import { loadRelinkFiles } from '../engines/fuse/relink/load';
import { parseTar } from '../engines/fuse/relink/tar';

/** A relink file as the user added it, plus the archive members they removed (indexes into `members`). */
export interface RelinkFile extends NamedFile {
  readonly removedMembers?: readonly number[];
}

export interface ArchiveMember {
  /** Position in the page's member list (object members only, in archive order). */
  index: number;
  name: string;
  /** The object carries the `removable` command: Fuse's page offers an X for it. */
  removable: boolean;
  /** Byte offset of the member's tar header, or -1 when it could not be located (removal then unavailable). */
  header: number;
}

export type RelinkFileInfo =
  | { kind: 'object'; removable: boolean }
  | { kind: 'archive'; members: ArchiveMember[] }
  /** Fuse's page skips the file and prints this line. */
  | { kind: 'rejected'; message: string }
  /** Reading the file throws inside Fuse's page, which then drops the whole upload. */
  | { kind: 'lost'; message: string };

interface RegularMember {
  name: string;
  header: number;
  data: Uint8Array;
}

/**
 * Header offsets of the entries the tar reader returns, found by walking the archive the same way (tar.ts, a port
 * of Fuse's TarArchive). Returns null when the walk does not reproduce the reader's member list exactly; member
 * removal is then not offered for that file.
 */
function locateMembers(n: Uint8Array): RegularMember[] | null {
  let expected: ReturnType<typeof parseTar>;
  try {
    expected = parseTar(n);
  } catch {
    return null;
  }
  const out: RegularMember[] = [];
  let t = 0;
  let zeros = 0;
  while (t >= 0 && t + 512 <= n.length && zeros < 2) {
    const block = n.subarray(t, t + 512);
    const header = t;
    t += 512;
    if (block.every((b) => b === 0)) {
      zeros++;
      continue;
    }
    zeros = 0;
    const field = (from: number, to: number): Uint8Array => {
      const f = block.subarray(from, to);
      const z = f.indexOf(0);
      return z < 0 ? f : f.subarray(0, z);
    };
    const prefix = field(345, 500);
    let name = bytesToString(prefix.length > 0 ? Uint8Array.of(...prefix, 47, ...field(0, 100)) : field(0, 100));
    const slash = name.lastIndexOf('/');
    if (slash >= 0) name = name.substring(slash + 1);
    let digits = '';
    for (let k = 124; k < 136 && block[k]! >= 48 && block[k]! <= 55; k++) digits += String.fromCharCode(block[k]!);
    const size = digits ? parseInt(digits, 8) : NaN;
    if (!Number.isSafeInteger(size) || size > 0x7fffffff) return null;
    const flag = block[156];
    if ((flag === 0 || flag === 48) && size > 0 && name.length > 0) {
      if (t + size > n.length) return null;
      out.push({ name, header, data: n.subarray(t, t + size) });
    }
    t = Math.ceil((t + size) / 512) * 512;
  }
  const same =
    out.length === expected.length &&
    out.every((m, i) => {
      const e = expected[i]!;
      return m.name === e.name && m.data.length === e.data.length && m.data.every((b, k) => b === e.data[k]);
    });
  return same ? out : null;
}

const infoCache = new WeakMap<Uint8Array, RelinkFileInfo>();

/** What Fuse's Patches view lists for this file (read on its own, as one upload). Cached per byte array. */
export function relinkFileInfo(file: NamedFile): RelinkFileInfo {
  const hit = infoCache.get(file.bytes);
  if (hit) return hit;
  const info = computeInfo(file);
  infoCache.set(file.bytes, info);
  return info;
}

function computeInfo(file: NamedFile): RelinkFileInfo {
  let loaded: ReturnType<typeof loadRelinkFiles>;
  try {
    loaded = loadRelinkFiles([file]);
  } catch (e) {
    return { kind: 'lost', message: (e as Error).message };
  }
  if (loaded.lost.length > 0) return { kind: 'lost', message: loaded.lost[0]!.error.message };
  if (loaded.rejected.length > 0) return { kind: 'rejected', message: loaded.rejected[0]!.message };
  const entry = loaded.entries[0];
  if (!entry) return { kind: 'rejected', message: 'not listed' };
  if (entry.kind === 'object') return { kind: 'object', removable: entry.elf.removable };
  // Pair the listed members with their headers: the object members are the `*.o` entries that parse.
  const located = locateMembers(file.bytes);
  const headers: number[] = [];
  if (located) {
    for (const m of located) {
      if (!(m.name.length > 2 && m.name.endsWith('.o'))) continue;
      try {
        parseElf32(m.name, m.data);
      } catch (e) {
        if (e instanceof ElfError) continue;
        throw e;
      }
      headers.push(m.header);
    }
  }
  const paired = located !== null && headers.length === entry.members.length;
  return {
    kind: 'archive',
    members: entry.members.map((m, index) => ({ index, name: m.name, removable: m.elf.removable, header: paired ? headers[index]! : -1 })),
  };
}

/** Members that can actually be removed from this file (removable, and located in the archive). */
export function removableMembers(file: NamedFile): ArchiveMember[] {
  const info = relinkFileInfo(file);
  return info.kind === 'archive' ? info.members.filter((m) => m.removable && m.header >= 0) : [];
}

/** The member indexes of `file.removedMembers` that take effect (sorted, removable ones only). */
export function effectiveRemovals(file: RelinkFile): number[] {
  const wanted = new Set(file.removedMembers ?? []);
  return removableMembers(file)
    .filter((m) => wanted.has(m.index))
    .map((m) => m.index);
}

/** Copy of a tar with the given members' headers turned into non-file entries (type '5'), checksum updated. */
export function archiveWithoutMembers(bytes: Uint8Array, headers: readonly number[]): Uint8Array {
  const out = bytes.slice();
  for (const h of headers) {
    out[h + 156] = 0x35;
    out.fill(0x20, h + 148, h + 156);
    let sum = 0;
    for (let k = h; k < h + 512; k++) sum += out[k]!;
    const field = sum.toString(8).padStart(6, '0') + '\0 ';
    for (let k = 0; k < 8; k++) out[h + 148 + k] = field.charCodeAt(k);
  }
  return out;
}

const effectiveCache = new WeakMap<RelinkFile, NamedFile>();

/**
 * The file the engine gets: the user's file itself when nothing was removed, else the archive without the removed
 * members (same name). Cached per RelinkFile object, so the result is stable across renders.
 */
export function effectiveRelinkFile(file: RelinkFile): NamedFile {
  const hit = effectiveCache.get(file);
  if (hit) return hit;
  const removed = new Set(effectiveRemovals(file));
  let out: NamedFile = file;
  if (removed.size > 0) {
    const headers = removableMembers(file)
      .filter((m) => removed.has(m.index))
      .map((m) => m.header);
    out = { name: file.name, bytes: archiveWithoutMembers(file.bytes, headers) };
  }
  effectiveCache.set(file, out);
  return out;
}

/** Total number of removed archive members across the files (for the share hint and the summary). */
export function countRemovedMembers(files: readonly RelinkFile[]): number {
  return files.reduce((n, f) => n + effectiveRemovals(f).length, 0);
}
