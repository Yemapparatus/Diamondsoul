// A strict BPS1 patch applier of our own (the format of byuu's beat / Flips; docs/PALETTES.md "BPS").
//
// File layout: "BPS1", varint source size, varint target size, varint metadata size + metadata, then commands
// until the 12-byte footer: source CRC32, target CRC32, patch CRC32 (all u32 LE; the patch CRC covers every byte
// before it). A command is a varint: action = low 2 bits, length = (value >> 2) + 1.
//   0 SourceRead   target[out..] = source[out..]           (same offset in both files)
//   1 TargetRead   target[out..] = the next `length` bytes of the patch
//   2 SourceCopy   target[out..] = source[srel..]          (srel moves by a signed varint first)
//   3 TargetCopy   target[out..] = target[trel..]          (trel moves first; byte by byte, so it may overlap)
// Everything is checked: magic, patch CRC, source size and CRC, every command against both buffers, the final
// size and the target CRC. Any failure throws BpsError, never a partly patched ROM.

import { crc32 } from '../../core/rom';

export type BpsErrorCode =
  | 'NOT_BPS' // no "BPS1" magic, or too short to be a BPS file
  | 'PATCH_CRC' // the file is damaged (its own CRC32 does not match)
  | 'MALFORMED' // a command or number runs past the file or the buffers
  | 'SOURCE_SIZE' // the input has a different size than the patch expects
  | 'SOURCE_CRC' // the input is not the file the patch was made for
  | 'TARGET_CRC'; // the result does not match the CRC32 the patch records

export class BpsError extends Error {
  readonly code: BpsErrorCode;
  constructor(code: BpsErrorCode, message: string) {
    super(message);
    this.name = 'BpsError';
    this.code = code;
  }
}

export interface BpsHeader {
  sourceSize: number;
  targetSize: number;
  /** The metadata field (UTF-8, usually empty or XML). */
  metadata: string;
  sourceCrc32: number;
  targetCrc32: number;
  patchCrc32: number;
  /** Offset of the first command in the patch. */
  commandsOffset: number;
}

const MAGIC = [0x42, 0x50, 0x53, 0x31]; // "BPS1"
const FOOTER = 12;
/** Varints above this would lose precision in a double; no real patch comes near it. */
const MAX_VARINT = 2 ** 48;

const hex = (v: number) => (v >>> 0).toString(16).padStart(8, '0');
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

/** Varint reader over `patch`, refusing to read into the footer. */
function reader(patch: Uint8Array, start: number) {
  const end = patch.length - FOOTER;
  let p = start;
  return {
    get pos() {
      return p;
    },
    set pos(v: number) {
      p = v;
    },
    num(): number {
      let data = 0;
      let shift = 1;
      for (;;) {
        if (p >= end) throw new BpsError('MALFORMED', 'The BPS patch ends in the middle of a number.');
        const x = patch[p++]!;
        data += (x & 0x7f) * shift;
        if (x & 0x80) break;
        shift *= 128;
        data += shift;
        if (data > MAX_VARINT || shift > MAX_VARINT) throw new BpsError('MALFORMED', 'The BPS patch holds a number that is too large.');
      }
      return data;
    },
  };
}

/** True when `bytes` starts with the "BPS1" magic (says nothing about the rest). */
export function hasBpsMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && MAGIC.every((m, i) => bytes[i] === m);
}

/**
 * Reads and checks the header and footer: magic and the patch's own CRC32. Throws BpsError ('NOT_BPS',
 * 'PATCH_CRC', 'MALFORMED'). Needs no source file.
 */
export function readBpsHeader(patch: Uint8Array): BpsHeader {
  if (!hasBpsMagic(patch)) throw new BpsError('NOT_BPS', 'This file is not a BPS patch (it does not start with "BPS1").');
  if (patch.length < MAGIC.length + 3 + FOOTER) throw new BpsError('NOT_BPS', 'This file is too short to be a BPS patch.');
  const f = patch.length - FOOTER;
  const sourceCrc32 = u32(patch, f);
  const targetCrc32 = u32(patch, f + 4);
  const patchCrc32 = u32(patch, f + 8);
  const actual = crc32(patch.subarray(0, patch.length - 4));
  if (actual !== patchCrc32) {
    throw new BpsError('PATCH_CRC', `The BPS patch is damaged: its CRC32 is ${hex(actual)}, but the file records ${hex(patchCrc32)}.`);
  }
  const r = reader(patch, MAGIC.length);
  const sourceSize = r.num();
  const targetSize = r.num();
  const metaSize = r.num();
  if (r.pos + metaSize > f) throw new BpsError('MALFORMED', 'The BPS metadata runs past the end of the patch.');
  const metadata = new TextDecoder().decode(patch.subarray(r.pos, r.pos + metaSize));
  return { sourceSize, targetSize, metadata, sourceCrc32, targetCrc32, patchCrc32, commandsOffset: r.pos + metaSize };
}

export interface ApplyBpsOptions {
  /** CRC32 of `source` when the caller already knows it (saves hashing it again). Must be the CRC32 of `source`. */
  sourceCrc32?: number;
}

export interface ApplyBpsResult {
  target: Uint8Array;
  header: BpsHeader;
  /**
   * The target ranges [start, end) written by TargetRead, SourceCopy and TargetCopy, merged and in order. Every byte
   * outside them is a SourceRead byte and equals the source; bytes inside may still equal it.
   */
  written: Array<[number, number]>;
}

/** Applies a BPS1 patch to `source`. Never changes `source`; throws BpsError on any mismatch. */
export function applyBps(source: Uint8Array, patch: Uint8Array, opts: ApplyBpsOptions = {}): ApplyBpsResult {
  const header = readBpsHeader(patch);
  if (source.length !== header.sourceSize) {
    throw new BpsError('SOURCE_SIZE', `The BPS patch expects a ${header.sourceSize}-byte input file, but this one has ${source.length} bytes.`);
  }
  const srcCrc = opts.sourceCrc32 ?? crc32(source);
  if (srcCrc >>> 0 !== header.sourceCrc32) {
    throw new BpsError('SOURCE_CRC', `The BPS patch was made for a file with CRC32 ${hex(header.sourceCrc32)}, but this input has CRC32 ${hex(srcCrc)}.`);
  }

  const target = new Uint8Array(header.targetSize);
  const end = patch.length - FOOTER;
  const r = reader(patch, header.commandsOffset);
  const written: Array<[number, number]> = [];
  const mark = (a: number, b: number) => {
    const last = written[written.length - 1];
    if (last && last[1] === a) last[1] = b;
    else written.push([a, b]);
  };
  let out = 0;
  let srel = 0;
  let trel = 0;
  const bad = (what: string) => new BpsError('MALFORMED', `The BPS patch is malformed: ${what} at target offset 0x${out.toString(16)}.`);

  while (r.pos < end) {
    const d = r.num();
    const action = d % 4;
    const len = Math.floor(d / 4) + 1;
    if (out + len > target.length) throw bad('a command writes past the end of the target');
    switch (action) {
      case 0: // SourceRead
        if (out + len > source.length) throw bad('SourceRead reads past the end of the source');
        target.set(source.subarray(out, out + len), out);
        break;
      case 1: // TargetRead
        if (r.pos + len > end) throw bad('TargetRead reads past the end of the patch');
        target.set(patch.subarray(r.pos, r.pos + len), out);
        r.pos += len;
        mark(out, out + len);
        break;
      case 2: {
        // SourceCopy
        const o = r.num();
        srel += (o % 2 ? -1 : 1) * Math.floor(o / 2);
        if (srel < 0 || srel + len > source.length) throw bad('SourceCopy reads outside the source');
        target.set(source.subarray(srel, srel + len), out);
        srel += len;
        mark(out, out + len);
        break;
      }
      default: {
        // TargetCopy: byte by byte, the regions may overlap (run-length patterns)
        const o = r.num();
        trel += (o % 2 ? -1 : 1) * Math.floor(o / 2);
        if (trel < 0 || trel >= out) throw bad('TargetCopy reads from a part of the target that is not written yet');
        for (let i = 0; i < len; i++) target[out + i] = target[trel + i]!;
        trel += len;
        mark(out, out + len);
        break;
      }
    }
    out += len;
  }
  if (out !== target.length) throw new BpsError('MALFORMED', `The BPS patch is malformed: it writes ${out} of ${target.length} target bytes.`);
  const tCrc = crc32(target);
  if (tCrc !== header.targetCrc32) {
    throw new BpsError('TARGET_CRC', `The patched file has CRC32 ${hex(tCrc)}, but the BPS patch records ${hex(header.targetCrc32)}.`);
  }
  return { target, header, written };
}
