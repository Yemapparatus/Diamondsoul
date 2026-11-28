// The palette mod (docs/PALETTES.md): JonataGuitar's "Symphony of the Colors" v1.0, a BPS patch for the clean ROM.
//   * our BPS applier (src/engines/palette/bps.ts) on synthetic patches: every command, every check, every error;
//   * the vendored file (byte-identical to the author's) and the provider (bundled / public-build stub / user file);
//   * the merge rule on synthetic data and through generateCombined with stand-in engines;
//   * with AOS_ROM: the patched clean ROM has the patch's target CRC32, and the merge into real randomized ROMs leaves
//     every byte Fuse and the QoL patch wrote alone (presets x seeds x both orders, Fuse's own palette shuffle,
//     Shanoa / Doppelganger), keeps the naming-screen markers, and the outputs without the palette stay golden.
// Nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Bytes, CombinedResult, CombinedSettings, FuseEngine, FuseGenerateRequest, PaletteProvider, QolEngine } from '../src/engines/types';
import {
  CombinedPipelineError,
  FUSE_VERSION,
  PALETTES,
  crc32,
  encodeShareUrl,
  fuseChecksum,
  generateCombined,
  identifyRom,
  type RomIdentity,
} from '../src/core';
import {
  BpsError,
  PaletteError,
  applyBps,
  changedColorWords,
  checkPalettePatch,
  createPaletteProvider,
  ipsFootprint,
  isPaletteStub,
  mergeColorWords,
  normalizeRanges,
  paletteMergeStats,
  rangesOverlap,
  readBpsHeader,
  readIpsWrites,
  validatePalettePatch,
} from '../src/engines/palette/index';
import { instantiateFuse, prepareFuseBundle } from '../src/engines/fuse/bundle';
import { bindFuseScope, type FuseScope } from '../src/engines/fuse/scope';
import { PHASE_TEXT, runGeneration, type GenerationPhase } from '../src/app/engines';
import { describeError } from '../src/app/helpers';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { FULL, SIZES, itIn } from './tier';
import { createQolEngine } from '../src/engines/qol/index';
import { handleQolWorkerRequest, resetQolWorkerEngine } from '../src/engines/qol/qol.worker';
import { createQolWorkerEngine, type QolWorkerRequest } from '../src/engines/qol/worker-client';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const MOD = PALETTES.find((p) => p.id === 'symphony')!;
const VENDOR_FILE = path.join(ROOT, 'vendor', MOD.vendorPath);
const STUB_FILE = path.join(ROOT, 'vendor-stub', MOD.vendorPath);
const vendorPatch = () => new Uint8Array(fs.readFileSync(VENDOR_FILE));
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

// ---------------------------------------------------------------------------------------------------------
// a tiny BPS writer of our own, for synthetic patches
// ---------------------------------------------------------------------------------------------------------
function varint(n: number): number[] {
  const out: number[] = [];
  for (;;) {
    const x = n % 128;
    n = Math.floor(n / 128);
    if (n === 0) {
      out.push(0x80 | x);
      return out;
    }
    out.push(x);
    n--;
  }
}
type Cmd = { op: 'sr'; len: number } | { op: 'tr'; bytes: number[] } | { op: 'sc'; rel: number; len: number } | { op: 'tc'; rel: number; len: number };
const signed = (rel: number) => (Math.abs(rel) * 2) | (rel < 0 ? 1 : 0);
function u32le(v: number): number[] {
  return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
}
function bps(sourceSize: number, targetSize: number, cmds: Cmd[], crcs: { source: number; target: number }, metadata = ''): Uint8Array {
  const out: number[] = [...Buffer.from('BPS1'), ...varint(sourceSize), ...varint(targetSize)];
  const meta = Buffer.from(metadata, 'utf8');
  out.push(...varint(meta.length), ...meta);
  for (const c of cmds) {
    if (c.op === 'sr') out.push(...varint((c.len - 1) * 4 + 0));
    else if (c.op === 'tr') out.push(...varint((c.bytes.length - 1) * 4 + 1), ...c.bytes);
    else if (c.op === 'sc') out.push(...varint((c.len - 1) * 4 + 2), ...varint(signed(c.rel)));
    else out.push(...varint((c.len - 1) * 4 + 3), ...varint(signed(c.rel)));
  }
  out.push(...u32le(crcs.source), ...u32le(crcs.target));
  const body = Uint8Array.from(out);
  return Uint8Array.from([...body, ...u32le(crc32(body))]);
}
/** Recomputes the trailing patch CRC32 after a test edited the file on purpose. */
function refooter(p: Uint8Array): Uint8Array {
  const q = p.slice();
  const c = crc32(q.subarray(0, q.length - 4));
  q.set(u32le(c), q.length - 4);
  return q;
}

const SRC = Uint8Array.from({ length: 64 }, (_, i) => (i * 7 + 3) & 255);
/** The target the commands below must produce, computed by hand. */
function expectedTarget(): Uint8Array {
  const t = new Uint8Array(70);
  t.set(SRC.subarray(0, 8), 0); // SourceRead 8
  t.set([0xaa, 0xbb, 0xcc], 8); // TargetRead 3
  t.set(SRC.subarray(40, 50), 11); // SourceCopy from 40, 10 bytes
  t.set(SRC.subarray(10, 14), 21); // SourceCopy back to 10 (srel was 50 -> -40), 4 bytes
  for (let i = 0; i < 9; i++) t[25 + i] = t[8 + i]!; // TargetCopy from 8, 9 bytes
  t.set(SRC.subarray(34, 64), 34); // SourceRead 30 (same offsets)
  for (let i = 0; i < 6; i++) t[64 + i] = t[61 + i]!; // TargetCopy from 61 (trel 17 -> 61), overlapping: a run of period 3
  return t;
}
const CMDS: Cmd[] = [
  { op: 'sr', len: 8 },
  { op: 'tr', bytes: [0xaa, 0xbb, 0xcc] },
  { op: 'sc', rel: 40, len: 10 },
  { op: 'sc', rel: -40, len: 4 },
  { op: 'tc', rel: 8, len: 9 },
  { op: 'sr', len: 30 },
  { op: 'tc', rel: 61 - 17, len: 6 },
];
const synthetic = (crcs?: Partial<{ source: number; target: number }>) =>
  bps(64, 70, CMDS, { source: crcs?.source ?? crc32(SRC), target: crcs?.target ?? crc32(expectedTarget()) }, '<meta/>');

describe('our BPS applier (synthetic patches)', () => {
  it('applies SourceRead, TargetRead, SourceCopy (both directions) and overlapping TargetCopy', () => {
    const p = synthetic();
    const r = applyBps(SRC, p);
    expect(Array.from(r.target)).toEqual(Array.from(expectedTarget()));
    expect(r.header).toMatchObject({ sourceSize: 64, targetSize: 70, metadata: '<meta/>', sourceCrc32: crc32(SRC), targetCrc32: crc32(expectedTarget()) });
    // Every byte outside the written ranges is a SourceRead byte.
    expect(r.written).toEqual([
      [8, 34],
      [64, 70],
    ]);
    expect(Array.from(SRC)).toEqual(Array.from({ length: 64 }, (_, i) => (i * 7 + 3) & 255)); // input untouched
    // A known source CRC32 is used instead of hashing again (and must be right).
    expect(Array.from(applyBps(SRC, p, { sourceCrc32: crc32(SRC) }).target)).toEqual(Array.from(expectedTarget()));
    expect(() => applyBps(SRC, p, { sourceCrc32: 1 })).toThrow(BpsError);
  });

  const code = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      if (e instanceof BpsError) return e.code;
      throw e;
    }
    return 'no error';
  };

  it('rejects damaged files, wrong inputs and malformed commands with clear errors', () => {
    const p = synthetic();
    expect(code(() => applyBps(SRC, Uint8Array.from([...Buffer.from('UPS1'), ...p.subarray(4)])))).toBe('NOT_BPS');
    expect(code(() => applyBps(SRC, Buffer.from('PATCH')))).toBe('NOT_BPS');
    expect(code(() => applyBps(SRC, p.subarray(0, 12)))).toBe('NOT_BPS');
    // any flipped bit is caught by the patch's own CRC32
    for (const at of [5, 12, 20, p.length - 9, p.length - 1]) {
      const bad = p.slice();
      bad[at] = bad[at]! ^ 0x10;
      expect(code(() => applyBps(SRC, bad)), `byte ${at}`).toBe('PATCH_CRC');
    }
    expect(code(() => applyBps(SRC.subarray(0, 63), p))).toBe('SOURCE_SIZE');
    const other = SRC.slice();
    other[3] = other[3]! ^ 1;
    expect(code(() => applyBps(other, p))).toBe('SOURCE_CRC');
    // a sound file whose recorded target CRC32 is wrong
    expect(code(() => applyBps(SRC, synthetic({ target: 0x12345678 })))).toBe('TARGET_CRC');
    // commands that leave the buffers
    const mk = (cmds: Cmd[], target = 70) => bps(64, target, cmds, { source: crc32(SRC), target: 0 });
    expect(code(() => applyBps(SRC, mk([{ op: 'sr', len: 71 }])))).toBe('MALFORMED');
    expect(code(() => applyBps(SRC, mk([{ op: 'sr', len: 64 }, { op: 'tr', bytes: [1, 2, 3, 4, 5, 6] }])))).not.toBe('MALFORMED'); // fits: target CRC fails
    expect(code(() => applyBps(SRC, mk([{ op: 'sr', len: 65 }], 80)))).toBe('MALFORMED'); // reads past the source
    expect(code(() => applyBps(SRC, mk([{ op: 'sc', rel: -1, len: 4 }])))).toBe('MALFORMED');
    expect(code(() => applyBps(SRC, mk([{ op: 'sc', rel: 62, len: 4 }])))).toBe('MALFORMED');
    expect(code(() => applyBps(SRC, mk([{ op: 'tc', rel: 0, len: 4 }])))).toBe('MALFORMED'); // nothing written yet
    expect(code(() => applyBps(SRC, mk([{ op: 'sr', len: 10 }])))).toBe('MALFORMED'); // writes 10 of 70 bytes
    // a TargetRead that runs into the footer
    const short = refooter(Uint8Array.from([...Buffer.from('BPS1'), ...varint(64), ...varint(70), ...varint(0), ...varint(20 * 4 + 1), 1, 2, 3, ...u32le(crc32(SRC)), ...u32le(0), 0, 0, 0, 0]));
    expect(code(() => applyBps(SRC, short))).toBe('MALFORMED');
  });

  it('reads the header without a source file', () => {
    expect(readBpsHeader(synthetic())).toMatchObject({ sourceSize: 64, targetSize: 70, metadata: '<meta/>' });
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('the vendored patch and the provider (no ROM)', () => {
  it('vendor/ holds the author\'s file unchanged; vendor-stub/ holds a marker that is not a BPS file', () => {
    const p = vendorPatch();
    expect(p.length).toBe(MOD.patchSize);
    expect(sha256(p)).toBe(MOD.patchSha256);
    expect(sha256(p)).toBe('03de3b167f9b79a6688d6e5aca1f8562080e191a6a35bab24108c1238df59a2c');
    const h = readBpsHeader(p);
    expect(h).toMatchObject({ sourceSize: 0x800000, targetSize: 0x800000, metadata: '', sourceCrc32: 0x35536183, targetCrc32: 0x00d0fddf });
    expect(checkPalettePatch('symphony', p).targetCrc32).toBe(MOD.targetCrc32);
    const stub = new Uint8Array(fs.readFileSync(STUB_FILE));
    expect(isPaletteStub(stub)).toBe(true);
    expect(stub.length).toBeLessThan(1024);
    expect(() => readBpsHeader(stub)).toThrow(/not a BPS patch/);
  });

  it('credits JonataGuitar in the registry', () => {
    expect(MOD).toMatchObject({ name: 'Symphony of the Colors', version: 'v1.0', author: 'JonataGuitar', shareCode: 'soc' });
  });

  const err = async (p: Promise<unknown>): Promise<PaletteError> => {
    const e = await p.then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(PaletteError);
    return e as PaletteError;
  };

  it('validates a file the user picks: the stub, other files and other patches are refused', () => {
    expect(validatePalettePatch('symphony', vendorPatch()).ok).toBe(true);
    const stub = validatePalettePatch('symphony', new Uint8Array(fs.readFileSync(STUB_FILE)));
    expect(stub.ok || stub.error.code).toBe('NOT_INCLUDED');
    const ips = validatePalettePatch('symphony', Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 1, 0, 1, 7, ...Buffer.from('EOF')]));
    expect(ips.ok || ips.error.code).toBe('BAD_PATCH');
    // the mod's IPS release is recognised as an IPS file, with a pointer to the .bps release
    expect(ips.ok || ips.error.message).toBe(
      `This is an IPS patch, not a BPS patch. If it is the IPS release of Symphony of the Colors, choose the .bps release instead: "${MOD.originalFileName}".`,
    );
    const other4 = validatePalettePatch('symphony', Buffer.from('UPS1xxxxxxxxxxxxxxxx'));
    expect(other4.ok || other4.error.message).toMatch(/not a BPS patch.*Choose the Symphony of the Colors v1\.0 \.bps file/);
    const damaged = vendorPatch();
    damaged[1000] = damaged[1000]! ^ 0xff;
    const d = validatePalettePatch('symphony', damaged);
    expect(d.ok || d.error.code).toBe('BAD_PATCH');
    expect(d.ok || d.error.message).toMatch(/damaged/);
    // a sound BPS patch for something else (another mod or version): named as such, with the CRC32s
    const other = validatePalettePatch('symphony', synthetic());
    expect(other.ok || other.error.code).toBe('WRONG_PATCH');
    expect(other.ok || other.error.message).toMatch(/not Symphony of the Colors v1\.0 by JonataGuitar.*00d0fddf/);
  });

  it('public builds: the stub (or no bundled file) gives NOT_INCLUDED, and a user file is used instead', async () => {
    const rom = new Uint8Array(0x800000);
    const stubbed = createPaletteProvider({ loadBundled: async () => new Uint8Array(fs.readFileSync(STUB_FILE)) });
    const e1 = await err(stubbed.patchedClean('symphony', rom));
    expect(e1.code).toBe('NOT_INCLUDED');
    expect(e1.message).toContain('JonataGuitar');
    expect(e1.message).toContain(MOD.originalFileName);
    // the title and the message do not say the same thing twice
    const d1 = describeError(e1);
    expect(d1.title).toBe('The palette mod needs its patch file');
    expect(d1.message).toMatch(/not included in this build/);
    expect(d1.message.toLowerCase()).not.toContain(d1.title.toLowerCase());
    expect((await err(createPaletteProvider().patchedClean('symphony', rom))).code).toBe('NOT_INCLUDED');
    // a failing loader is reported (and retried next time)
    let calls = 0;
    const flaky = createPaletteProvider({
      loadBundled: async () => {
        calls++;
        throw new Error('HTTP 404');
      },
    });
    expect((await err(flaky.patchedClean('symphony', rom))).code).toBe('LOAD_FAILED');
    expect((await err(flaky.patchedClean('symphony', rom))).code).toBe('LOAD_FAILED');
    expect(calls).toBe(2);
    // the user's file takes over; it reaches the ROM check (this synthetic ROM is not the clean one)
    const user = createPaletteProvider({ loadBundled: async () => new Uint8Array(fs.readFileSync(STUB_FILE)), userPatches: { symphony: vendorPatch() } });
    expect(user.sourceOf('symphony')).toBe('user');
    expect(stubbed.sourceOf('symphony')).toBe('bundled');
    const e2 = await err(user.patchedClean('symphony', rom));
    expect(e2.code).toBe('WRONG_ROM');
    expect(e2.message).toMatch(/clean USA ROM \(CRC32 35536183\)/);
    expect((await err(user.patchedClean('symphony', new Uint8Array(100)))).code).toBe('WRONG_ROM');
    expect((await err(user.patchedClean('nope' as Any, rom))).code).toBe('UNKNOWN_PALETTE');
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('the merge rule (synthetic data)', () => {
  it('finds the changed 16-bit colors, aligned or not', () => {
    const clean = new Uint8Array(40);
    const patched = clean.slice();
    patched[3] = 1; // word 2
    patched[4] = 1; // word 4
    patched[5] = 1; // word 4
    patched[38] = 9; // word 38
    expect(Array.from(changedColorWords(clean, patched))).toEqual([2, 4, 38]);
    // the same through unaligned views (byteOffset 1): the slow path gives the same words
    const a = new Uint8Array(41);
    const b = new Uint8Array(41);
    a.set(clean, 1);
    b.set(patched, 1);
    expect(Array.from(changedColorWords(a.subarray(1), b.subarray(1)))).toEqual([2, 4, 38]);
    // odd length: the last byte is a word of its own
    const c = new Uint8Array(7);
    const d = c.slice();
    d[6] = 5;
    expect(Array.from(changedColorWords(c, d))).toEqual([6]);
    expect(() => changedColorWords(c, new Uint8Array(8))).toThrow(/size/);
  });

  it('takes a whole color from the mod only where both of its bytes are untouched', () => {
    const clean = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const patched = Uint8Array.from([11, 12, 13, 4, 15, 16, 17, 18]); // every word changes (word 2 only in byte 2)
    const words = changedColorWords(clean, patched);
    const out = clean.slice();
    out[1] = 99; // the randomizer changed one byte of word 0
    out[6] = 98; // ... and one byte of word 6
    expect(mergeColorWords(out, clean, patched, words)).toBe(2);
    expect(Array.from(out)).toEqual([1, 99, 13, 4, 15, 16, 98, 8]);
    expect(paletteMergeStats(out, clean, patched, words)).toEqual({ changed: 7, applied: 3, kept: 4 });
  });

  it('leaves every color with a byte in the IPS footprint alone, even one that still holds the clean value', () => {
    const clean = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const patched = Uint8Array.from([11, 12, 13, 14, 15, 16, 17, 18]);
    const words = changedColorWords(clean, patched);
    const out = clean.slice(); // nothing changed by the stages, but an IPS record covers byte 3 (half of word 2)
    expect(mergeColorWords(out, clean, patched, words, [[3, 4]])).toBe(3);
    expect(Array.from(out)).toEqual([11, 12, 3, 4, 15, 16, 17, 18]);
    // not counted as applied, also where the patch wrote the mod's own value
    const final = out.slice();
    final[2] = 13;
    final[3] = 14;
    expect(paletteMergeStats(final, clean, patched, words, [[3, 4]])).toEqual({ changed: 8, applied: 6, kept: 2 });
    expect(paletteMergeStats(final, clean, patched, words)).toEqual({ changed: 8, applied: 8, kept: 0 });
    // ranges that touch the word from either side, and an open range
    const o2 = clean.slice();
    expect(mergeColorWords(o2, clean, patched, words, [[0, 1], [6, 0x7fffffff]])).toBe(2);
    expect(Array.from(o2)).toEqual([1, 2, 13, 14, 15, 16, 7, 8]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The IPS footprint: our reader against Fuse's own IPSFile reader (mt) and applier ($t), no ROM needed
// ---------------------------------------------------------------------------------------------------------
/** A tiny IPS writer for test patches (records, RLE runs, optional EOF and resize, raw tail). */
function ipsFile(records: Array<{ off: number; data?: number[]; rle?: [count: number, value: number] }>, o: { eof?: boolean; resize?: number; tail?: number[] } = {}): Uint8Array {
  const out: number[] = [...Buffer.from('PATCH')];
  for (const r of records) {
    out.push((r.off >>> 16) & 255, (r.off >>> 8) & 255, r.off & 255);
    if (r.rle) out.push(0, 0, (r.rle[0] >>> 8) & 255, r.rle[0] & 255, r.rle[1]);
    else out.push((r.data!.length >>> 8) & 255, r.data!.length & 255, ...r.data!);
  }
  if (o.eof !== false) out.push(0x45, 0x4f, 0x46);
  if (o.resize !== undefined) out.push((o.resize >>> 16) & 255, (o.resize >>> 8) & 255, o.resize & 255);
  out.push(...(o.tail ?? []));
  return Uint8Array.from(out);
}

describe('IPS footprint: our reader equals Fuse\'s own IPS reader and applier', () => {
  let S: FuseScope;
  beforeAll(() => {
    S = bindFuseScope(instantiateFuse(prepareFuseBundle(fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8'))));
  });

  /** Runs Fuse's mt/$t on two complementary backgrounds and compares with readIpsWrites. */
  function check(file: Uint8Array, label: string, bgSize = 0x400): void {
    let fuseIps: ReturnType<FuseScope['parseIps']> | null = null;
    try {
      fuseIps = S.parseIps(file);
    } catch {
      fuseIps = null;
    }
    const ours = readIpsWrites(file);
    expect(ours === null, `${label}: rejected by Fuse = rejected by ours`).toBe(fuseIps === null);
    if (!fuseIps || !ours) return;
    const bgA = Uint8Array.from({ length: bgSize }, (_, i) => (i * 37 + 11) & 255);
    const bgB = bgA.map((b) => b ^ 0xff);
    const apply = (bg: Uint8Array) => {
      const r = S.applyIps(fuseIps!, S.byteArray(bg)).b;
      return new Uint8Array(r.buffer, r.byteOffset, r.length).slice();
    };
    const outA = apply(bgA);
    const outB = apply(bgB);
    const recordEnd = ours.records.reduce((m, [, e]) => Math.max(m, e), 0);
    expect(outA.length, `${label}: output size`).toBe(ours.resize ?? Math.max(bgSize, recordEnd));
    const fp = ipsFootprint([file]);
    const limit = Math.min(bgSize, outA.length);
    for (let j = 0; j < limit; j++) {
      const written = outA[j] !== bgA[j] || outB[j] !== bgB[j];
      const inRecord = ours.records.some(([a, b]) => j >= a && j < b);
      if (written !== inRecord) throw new Error(`${label}: byte ${j} written by Fuse = ${written}, in our records = ${inRecord}`);
      if (written && !rangesOverlap(fp, j, j + 1)) throw new Error(`${label}: byte ${j} written but outside the footprint`);
    }
    // a resize covers everything from its size on
    if (ours.resize !== null) expect(rangesOverlap(fp, ours.resize, ours.resize + 1)).toBe(true);
  }

  it('reads plain records, RLE runs, EOF with and without a size, a missing EOF and the corner cases like Fuse', () => {
    check(ipsFile([{ off: 0x10, data: [1, 2, 3] }, { off: 0x20, rle: [8, 0x5a] }]), 'plain + RLE');
    check(ipsFile([{ off: 0x10, rle: [0, 9] }, { off: 0x30, data: [7] }]), 'RLE of length 0');
    check(ipsFile([{ off: 0x10, data: [1, 2] }], { resize: 0x200 }), 'EOF + cut');
    check(ipsFile([{ off: 0x10, data: [1, 2] }], { resize: 0x480 }), 'EOF + grow');
    check(ipsFile([{ off: 0x3f0, data: Array(0x30).fill(4) }]), 'record past the end grows the output');
    check(ipsFile([{ off: 0x10, data: [1, 2] }], { eof: false }), 'missing EOF');
    check(ipsFile([{ off: 0x10, data: [1, 2] }], { eof: false, tail: [0x00, 0x01] }), 'two trailing bytes are ignored');
    check(ipsFile([{ off: 0x10, data: [1, 2] }], { tail: [0x00] }), 'EOF + one byte: a record at "EOF" that runs out (rejected)');
    check(ipsFile([{ off: 0x10, data: [1, 2] }, { off: 0x454f46, data: [9] }, { off: 0x40, data: [3] }]), '"EOF" as a record offset', 0x400);
    check(Uint8Array.from([...Buffer.from('PATCX'), 0, 0, 1, 0, 1, 7]), 'wrong header');
    check(Buffer.from('PAT'), 'too short');
    check(Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 0x10, 0]), 'size cut off');
    check(Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 0x10, 0, 5, 1, 2]), 'data cut off');
    check(Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 0x10, 0, 0, 0, 4]), 'RLE value cut off');
    expect(readIpsWrites(ipsFile([{ off: 0x10, data: [1, 2] }], { resize: 0x200 }))).toEqual({ records: [[0x10, 0x12]], resize: 0x200 });
  });

  it('agrees with Fuse on 400 random and damaged files', () => {
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    for (let k = 0; k < 400; k++) {
      const recs = Array.from({ length: 1 + rnd(6) }, () =>
        rnd(4) === 0 ? { off: rnd(0x500), rle: [rnd(40), rnd(256)] as [number, number] } : { off: rnd(0x500), data: Array.from({ length: 1 + rnd(24) }, () => rnd(256)) },
      );
      let f = ipsFile(recs, { eof: rnd(5) !== 0, ...(rnd(4) === 0 ? { resize: 0x300 + rnd(0x300) } : {}) });
      const damage = rnd(3);
      if (damage === 1) f = f.subarray(0, 5 + rnd(f.length - 4)); // cut anywhere
      if (damage === 2) {
        f = f.slice();
        f[5 + rnd(f.length - 5)] = rnd(256); // one byte changed
      }
      check(f, `random file ${k}`);
    }
  });

  it('the footprint joins all accepted files and skips the rejected ones', () => {
    const a = ipsFile([{ off: 0x10, data: [1, 2] }, { off: 0x12, rle: [4, 0] }]);
    const b = ipsFile([{ off: 0x40, data: [1] }], { resize: 0x7ffff0 });
    const bad = Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 0x80, 0, 9, 1]);
    expect(ipsFootprint([a, bad, b])).toEqual([
      [0x10, 0x16],
      [0x40, 0x41],
      [0x7ffff0, 0x7fffffff],
    ]);
    expect(normalizeRanges([[5, 9], [1, 3], [3, 4], [8, 12], [20, 20]])).toEqual([
      [1, 4],
      [5, 12],
    ]);
    const r = normalizeRanges([[10, 12], [20, 30]]);
    expect([9, 10, 11, 12, 19, 29, 30].map((x) => rangesOverlap(r, x, x + 1))).toEqual([false, true, true, false, false, true, false]);
    expect(rangesOverlap(r, 8, 10)).toBe(false);
    expect(rangesOverlap(r, 8, 11)).toBe(true);
    expect(rangesOverlap([], 0, 10)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// generateCombined with stand-in engines (no ROM). The "clean ROM" is synthetic; its identity is passed in.
// ---------------------------------------------------------------------------------------------------------
const SIZE = 0x800000;
function fakeWorld() {
  const rom = new Uint8Array(SIZE);
  for (let i = 0; i < 64; i++) rom[i] = i;
  const identity: RomIdentity = { ...identifyRom(new Uint8Array(16)), size: SIZE, crc32: MOD.sourceCrc32, crc32Hex: '35536183', crc32Ok: true, isCleanUsa: true, warnings: [] };
  // The "mod" recolors bytes 16..31; Fuse writes 16..17 (a whole color) and byte 21 (half of color 20..21);
  // the QoL patch writes 24..27, with 24..25 set to the clean value (a write that looks like no write).
  const patched = rom.slice();
  for (let i = 16; i < 32; i++) patched[i] = 200 + i;
  const calls: string[] = [];
  const fuse: FuseEngine = {
    version: FUSE_VERSION,
    bundleSha256: 'f'.repeat(64),
    checksum: (r) => fuseChecksum(r),
    async generate(req: FuseGenerateRequest) {
      calls.push('fuse');
      const out = req.rom.slice();
      // IPS records (plain data records only, which is all these tests use), before and after, like Fuse's stage
      const ips = (f: Uint8Array) => {
        for (let t = 5; t + 3 <= f.length && !(f[t] === 0x45 && f[t + 1] === 0x4f && f[t + 2] === 0x46); ) {
          const off = (f[t]! << 16) | (f[t + 1]! << 8) | f[t + 2]!;
          const size = (f[t + 3]! << 8) | f[t + 4]!;
          out.set(f.subarray(t + 5, t + 5 + size), off);
          t += 5 + size;
        }
      };
      if (req.patches?.mode === 'ips') req.patches.before.forEach((f) => ips(f.bytes));
      out[16] = 1;
      out[17] = 2;
      out[21] = 77;
      out[0x701400] = 0x5a; // a naming-screen marker
      if (req.patches?.mode === 'ips') req.patches.after.forEach((f) => ips(f.bytes));
      return { rom: out, filename: `aosrand_${req.settings.seed}.gba`, spoiler: ['fuse log'], warnings: [] };
    },
  };
  const qol: QolEngine = {
    patch(r: Bytes) {
      calls.push(`qol(${r[16] === 1 ? 'fuse output' : r[18] === 218 ? 'patched clean' : 'clean'})`);
      const out = r.slice();
      out[24] = 24; // the clean value
      out[25] = 25;
      out[26] = 126;
      out[27] = 127;
      return out;
    },
  };
  let patchedCalls = 0;
  const palette: PaletteProvider = {
    async patchedClean(id, clean, o) {
      patchedCalls++;
      expect(id).toBe('symphony');
      expect(clean).toBe(rom);
      expect(o?.sourceCrc32).toBe(MOD.sourceCrc32);
      return patched;
    },
  };
  return { rom, identity, patched, calls, fuse, qol, palette, patchedCalls: () => patchedCalls };
}

describe('generateCombined with the palette mod (stand-in engines)', () => {
  const withPal = (id: string, order: CombinedSettings['order']): CombinedSettings => ({ ...plainPreset(id), order, palette: 'symphony' });

  it('Fuse, then the merge, then QoL: QoL writes over the mod, Fuse keeps whole colors, the markers stay', async () => {
    const w = fakeWorld();
    const r = await generateCombined(w.rom, withPal('CopperSoul2026', 'fuse-then-qol'), { fuse: w.fuse, qol: w.qol, palette: w.palette }, { identity: w.identity });
    expect(w.calls).toEqual(['fuse', 'qol(fuse output)']);
    const o = Array.from(r.rom.subarray(16, 32));
    // 16-17 Fuse; 18-19 mod; 20-21 Fuse's half-changed color stays whole (20 clean, 21 Fuse); 22-23 mod; 24-27 QoL; 28-31 mod
    expect(o).toEqual([1, 2, 218, 219, 20, 77, 222, 223, 24, 25, 126, 127, 228, 229, 230, 231]);
    expect(r.rom[0x701400]).toBe(0x5a);
    expect(Array.from(w.rom.subarray(16, 32))).toEqual(Array.from({ length: 16 }, (_, i) => 16 + i)); // input untouched
    const lines = r.spoiler.split('\n');
    expect(lines.find((l) => l.startsWith('Palette: '))).toBe(
      'Palette: Symphony of the Colors v1.0 by JonataGuitar (BPS for the clean USA ROM, CRC32 35536183 -> 00d0fddf); 8 of the 16 bytes it changes applied, 8 left to the randomizer and the QoL patch',
    );
    const credits = lines.slice(lines.indexOf('Credits:'));
    expect(credits.slice(0, 5)).toEqual([
      'Credits:',
      '  - fusecv: the randomizer (Aria of Sorrow Randomizer 2 beta, https://aosrando.surge.sh/beta/)',
      '  - dacoyaqi: the CopperSoul QoL patch (https://coppersoulqol.surge.sh/)',
      '  - JonataGuitar: the palette mod Symphony of the Colors v1.0',
      "  - abyssonym: the original Aria of Sorrow randomizer that Fuse's builds on",
    ]);
    expect(lines).toContain(`Share link: ${encodeShareUrl(withPal('CopperSoul2026', 'fuse-then-qol'))}`);
    expect(r.spoiler).toContain('&pal=soc&');
    expect(r.filename).toBe('aosrand_0_(csqol).gba'); // file name unchanged
  });

  it('QoL first: the merge follows Fuse, from QoL(patched clean) where Fuse left QoL(clean) alone', async () => {
    const w = fakeWorld();
    const r = await generateCombined(w.rom, withPal('CopperSoul2026', 'qol-then-fuse'), { fuse: w.fuse, qol: w.qol, palette: w.palette }, { identity: w.identity });
    expect(w.calls).toEqual(['qol(clean)', 'fuse', 'qol(patched clean)']);
    // Same result: QoL's write of the clean value at 24..25 is kept although it looks like no write at all.
    expect(Array.from(r.rom.subarray(16, 32))).toEqual([1, 2, 218, 219, 20, 77, 222, 223, 24, 25, 126, 127, 228, 229, 230, 231]);
  });

  it('Fuse alone: Fuse, then the merge; without a palette nothing changes and the spoiler says vanilla', async () => {
    const w = fakeWorld();
    const s = { ...plainPreset('fuse:SGLive2022'), palette: 'symphony' as const };
    const r = await generateCombined(w.rom, s, { fuse: w.fuse, qol: w.qol, palette: w.palette }, { identity: w.identity });
    expect(w.calls).toEqual(['fuse']);
    expect(Array.from(r.rom.subarray(16, 32))).toEqual([1, 2, 218, 219, 20, 77, 222, 223, 224, 225, 226, 227, 228, 229, 230, 231]);
    expect(r.filename).toBe('aosrand_0.gba');
    // QoL is off: the bytes left over are the randomizer's (its Palette Random is on in this preset), not the QoL patch's
    expect(r.spoiler.split('\n').find((l) => l.startsWith('Palette: '))).toBe(
      'Palette: Symphony of the Colors v1.0 by JonataGuitar (BPS for the clean USA ROM, CRC32 35536183 -> 00d0fddf); 12 of the 16 bytes it changes applied, 4 left to the randomizer (Palette Random Mode1.5)',
    );
    const plain = await generateCombined(w.rom, plainPreset('fuse:SGLive2022'), { fuse: w.fuse, qol: w.qol }, { identity: w.identity });
    expect(Array.from(plain.rom.subarray(16, 32))).toEqual([1, 2, 18, 19, 20, 77, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31]);
    // without a mod the line does not call the colors "vanilla" when Fuse's own shuffle is on
    expect(plain.spoiler.split('\n')).toContain("Palette: no palette mod (the randomizer's Palette Random, Mode1.5, recolors room palettes)");
    expect(plain.spoiler).not.toContain('JonataGuitar');
    const noShuffle = await generateCombined(w.rom, plainPreset('fuse:Normal'), { fuse: w.fuse, qol: w.qol }, { identity: w.identity });
    expect(noShuffle.spoiler.split('\n')).toContain('Palette: no palette mod');
    expect(w.patchedCalls()).toBe(1);
  });

  it('IPS patches keep every byte they write, also clean values, in all three orders; the spoiler names them', async () => {
    // after: bytes 28..31 rewritten with their clean values (an IPS record spanning unchanged bytes);
    // before: bytes 18..19 rewritten with their clean values
    const ipsAfter = { name: 'after.ips', bytes: Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 28, 0, 4, 28, 29, 30, 31, ...Buffer.from('EOF')]) };
    const ipsBefore = { name: 'before.ips', bytes: Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 18, 0, 2, 18, 19, ...Buffer.from('EOF')]) };
    const cases: [string, CombinedSettings, number[], string][] = [
      [
        'Fuse, then QoL',
        { ...withPal('CopperSoul2026', 'fuse-then-qol'), patches: { mode: 'ips', before: [ipsBefore], after: [ipsAfter] } },
        [1, 2, 18, 19, 20, 77, 222, 223, 24, 25, 126, 127, 28, 29, 30, 31],
        '2 of the 16 bytes it changes applied, 14 left to the randomizer, the IPS patches and the QoL patch',
      ],
      [
        'QoL, then Fuse',
        { ...withPal('CopperSoul2026', 'qol-then-fuse'), patches: { mode: 'ips', before: [ipsBefore], after: [ipsAfter] } },
        [1, 2, 18, 19, 20, 77, 222, 223, 24, 25, 126, 127, 28, 29, 30, 31],
        '2 of the 16 bytes it changes applied, 14 left to the randomizer, the IPS patches and the QoL patch',
      ],
      [
        'Fuse alone',
        { ...withPal('fuse:Normal', 'fuse-then-qol'), patches: { mode: 'ips', before: [], after: [ipsAfter] } },
        [1, 2, 218, 219, 20, 77, 222, 223, 224, 225, 226, 227, 28, 29, 30, 31],
        '8 of the 16 bytes it changes applied, 8 left to the randomizer and the IPS patches',
      ],
    ];
    for (const [label, s, bytes, left] of cases) {
      const w = fakeWorld();
      const r = await generateCombined(w.rom, s, { fuse: w.fuse, qol: w.qol, palette: w.palette }, { identity: w.identity });
      expect(Array.from(r.rom.subarray(16, 32)), label).toEqual(bytes);
      // the same settings without the palette give the same bytes wherever an IPS record writes
      const plain = await generateCombined(w.rom, { ...s, palette: undefined }, { fuse: w.fuse, qol: w.qol }, { identity: w.identity });
      for (const i of [18, 19, 28, 29, 30, 31]) if (s.patches.mode === 'ips' && (i >= 28 || s.patches.before.length)) expect(r.rom[i], `${label} byte ${i}`).toBe(plain.rom[i]);
      expect(r.spoiler.split('\n').find((l) => l.startsWith('Palette: ')), label).toContain(left);
    }
  });

  it('refuses relink objects, a missing provider and a ROM that is not the clean USA ROM, before any work', async () => {
    const w = fakeWorld();
    const s = withPal('fuse:Normal', 'fuse-then-qol');
    const relink = { ...s, patches: { mode: 'relink' as const, objects: [{ name: 'a.o', bytes: new Uint8Array(4) }] } };
    await expect(generateCombined(w.rom, relink, { fuse: w.fuse, qol: w.qol, palette: w.palette }, { identity: w.identity })).rejects.toMatchObject({ code: 'PALETTE_WITH_RELINK' });
    await expect(generateCombined(w.rom, s, { fuse: w.fuse, qol: w.qol }, { identity: w.identity })).rejects.toMatchObject({ code: 'PALETTE_UNAVAILABLE' });
    await expect(generateCombined(w.rom, { ...s, palette: 'bogus' as Any }, { fuse: w.fuse, qol: w.qol, palette: w.palette }, { identity: w.identity })).rejects.toMatchObject({
      code: 'PALETTE_UNAVAILABLE',
    });
    const dirty = await generateCombined(w.rom, s, { fuse: w.fuse, qol: w.qol, palette: w.palette }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(dirty).toBeInstanceOf(CombinedPipelineError);
    expect((dirty as CombinedPipelineError).code).toBe('PALETTE_NEEDS_CLEAN_ROM');
    expect((dirty as Error).message).toMatch(/clean Castlevania: Aria of Sorrow \(USA\) ROM \(CRC32 35536183\)/);
    expect(describeError(dirty).title).toBe('The palette mod needs the clean USA ROM');
    expect(w.calls).toEqual([]);
    expect(w.patchedCalls()).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The page's runGeneration: the QoL worker gets the ROMs only the pipeline makes (stand-in worker, no ROM)
// ---------------------------------------------------------------------------------------------------------
class StandInWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: Any) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: QolWorkerRequest[] = [];
  constructor(private readonly make?: () => QolEngine) {}
  postMessage(msg: QolWorkerRequest, transfer: Transferable[] = []): void {
    const req = structuredClone(msg, { transfer: transfer as Any });
    this.posted.push(req);
    setTimeout(() => {
      const res = handleQolWorkerRequest(req, this.make);
      const back = structuredClone(res, { transfer: res.type === 'result' ? [res.rom.buffer as ArrayBuffer] : [] });
      this.onmessage?.({ data: back });
    }, 0);
  }
  terminate(): void {}
}

describe('runGeneration with the palette mod (stand-in workers)', () => {
  for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
    it(`${order}: stages in order, the same bytes as the synchronous pipeline`, async () => {
      resetQolWorkerEngine();
      const w = fakeWorld();
      const worker = new StandInWorker(() => w.qol);
      const phases: GenerationPhase[] = [];
      const s: CombinedSettings = { ...plainPreset('CopperSoul2026'), order, palette: 'symphony' };
      const r = await runGeneration(w.rom, s, '', (p) => phases.push(p), { fuse: w.fuse, qol: createQolWorkerEngine({ createWorker: () => worker as unknown as Worker }), palette: w.palette }, { identity: w.identity });
      expect(phases).toEqual(order === 'fuse-then-qol' ? ['loading', 'palette', 'fuse', 'qol'] : ['loading', 'qol', 'palette', 'fuse', 'qol']);
      expect(worker.posted).toHaveLength(order === 'fuse-then-qol' ? 1 : 2);
      const sync = await generateCombined(w.rom, s, { fuse: w.fuse, qol: w.qol, palette: w.palette }, { identity: w.identity });
      expect(sha1(r.rom)).toBe(sha1(sync.rom));
      expect(PHASE_TEXT.palette).toMatch(/palette/);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// The real ROM
// ---------------------------------------------------------------------------------------------------------
describe.skipIf(!HAVE_ROM)('Symphony of the Colors on the real ROM (AOS_ROM)', () => {
  let rom: Uint8Array;
  let identity: RomIdentity;
  let patched: Uint8Array;
  let words: Uint32Array;
  let fuse: FuseEngine;
  let qol: QolEngine;
  let palette: ReturnType<typeof createPaletteProvider>;
  const golden = (JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/golden/qol.json'), 'utf8')) as { onFuse: Any[] }).onFuse;

  /** Fuse runs once per input and settings; each caller gets its own copy of the output. */
  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(rom);
    expect(identity.isCleanUsa).toBe(true);
    palette = createPaletteProvider({ loadBundled: async () => vendorPatch() });
    patched = await palette.patchedClean('symphony', rom);
    words = changedColorWords(rom, patched);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
  });

  it('the patched clean ROM has the patch\'s target CRC32 00d0fddf; the provider keeps it for the same ROM', async () => {
    expect(crc32(patched)).toBe(0x00d0fddf);
    expect(patched.length).toBe(rom.length);
    expect(await palette.patchedClean('symphony', rom)).toBe(patched); // cached: no second application
    expect(await palette.patchedClean('symphony', rom, { sourceCrc32: identity.crc32 })).toBe(patched);
    const r = applyBps(rom, vendorPatch());
    expect(sha1(r.target)).toBe(sha1(patched));
    // every changed byte lies in a range the patch writes, and the changes stay inside the palette area measured
    let changed = 0;
    let inWritten = 0;
    for (const [a, b] of r.written) for (let i = a; i < b; i++) if (rom[i] !== patched[i]) inWritten++;
    for (let i = 0; i < rom.length; i++) if (rom[i] !== patched[i]) changed++;
    expect(inWritten).toBe(changed);
    expect(changed).toBe(134688);
    expect(words[0]! + 0x08000000).toBeGreaterThanOrEqual(0x080e5382);
    expect(words[words.length - 1]! + 0x08000000).toBeLessThan(0x0860ad6a);
    // a ROM that is not clean is refused by the provider too
    const dirty = rom.slice();
    dirty[0x100] = dirty[0x100]! ^ 1;
    await expect(createPaletteProvider({ loadBundled: async () => vendorPatch() }).patchedClean('symphony', dirty)).rejects.toMatchObject({ code: 'WRONG_ROM' });
  });

  const MARKERS: [number, number] = [0x701400, 0x701430]; // Fuse's ChecksumDisplay table, 0x08701400-0x0870142F

  /**
   * The checks of docs/PALETTES.md "Verification" for one settings pair:
   *   (a) every byte that differs from the same settings without the palette lies in the mod's changes;
   *   (b) there it holds the mod's value, as a whole color (both bytes of the 16-bit word);
   *   (c) every byte Fuse, IPS or the QoL patch wrote (differs from the clean ROM without the palette, or is written by
   *       the QoL patch whatever it finds) is unchanged;
   *   (d) the naming-screen markers are those of the ROM without the palette.
   */
  /** `ipsWrites`: the byte ranges the test's own IPS records write (they must stay as without the palette). */
  async function compare(
    s: CombinedSettings,
    ipsWrites: [number, number][] = [],
  ): Promise<{ plain: CombinedResult; pal: CombinedResult; stats: { changed: number; applied: number; kept: number } }> {
    const plain = await generateCombined(rom, s, { fuse, qol }, { identity });
    const pal = await generateCombined(rom, { ...s, palette: 'symphony' }, { fuse, qol, palette }, { identity });
    const A = plain.rom;
    const B = pal.rom;
    expect(B.length).toBe(A.length);
    // QoL's footprint whatever it finds there: QoL(clean) and QoL(patched clean) agree but differ from the mod
    const qolWrites = new Set<number>();
    if (s.qol) {
      const q1 = qol.patch(rom, s.qol);
      const q2 = qol.patch(patched, s.qol);
      for (const h of words) for (const j of [h, h + 1]) if (q1[j] === q2[j] && q1[j] !== patched[j]) qolWrites.add(j);
    }
    let differing = 0;
    for (let i = 0; i < A.length; i++) {
      if (A[i] === B[i]) continue;
      differing++;
      if (rom[i] === patched[i]) throw new Error(`(a) 0x${(0x08000000 + i).toString(16)} changed, but the mod does not change it`);
      const h = i & ~1;
      if (B[h] !== patched[h] || B[h + 1] !== patched[h + 1]) throw new Error(`(b) 0x${(0x08000000 + h).toString(16)} is not the mod's whole color`);
      if (A[i] !== rom[i]) throw new Error(`(c) 0x${(0x08000000 + i).toString(16)} was written by Fuse or QoL`);
      if (qolWrites.has(i)) throw new Error(`(c) 0x${(0x08000000 + i).toString(16)} is written by the QoL patch`);
      if (ipsWrites.some(([a, b]) => i >= a && i < b)) throw new Error(`(c) 0x${(0x08000000 + i).toString(16)} is written by an IPS patch`);
    }
    expect(Buffer.from(B.subarray(...MARKERS)).equals(Buffer.from(A.subarray(...MARKERS))), '(d) markers').toBe(true);
    expect(A.subarray(...MARKERS).some((b) => b !== 0)).toBe(true);
    expect(differing).toBeGreaterThan(100000);
    // the spoiler's numbers are these counts, and the file name does not change
    const stats = paletteMergeStats(B, rom, patched, words, s.patches.mode === 'ips' ? ipsFootprint([...s.patches.before, ...s.patches.after].map((f) => f.bytes)) : []);
    const line = pal.spoiler.split('\n').find((l) => l.startsWith('Palette: '))!;
    expect(line).toContain(`${stats.applied.toLocaleString('en-US')} of the ${stats.changed.toLocaleString('en-US')} bytes it changes applied`);
    expect(pal.spoiler).toContain('  - JonataGuitar: the palette mod Symphony of the Colors v1.0');
    expect(pal.filename).toBe(plain.filename);
    return { plain, pal, stats };
  }

  const presets: [string, string, string][] = [
    ['CopperSoul2026', 'CopperSoul2026', 'CopperSoul'],
    ['IronSoul', 'IronSoul', 'IronSoul'],
  ];
  for (const [id, fusePreset, qolPreset] of presets) {
    // the seeds: tests/tier.ts (the quick tier runs the first and lists the others as skipped)
    for (const seed of FULL.palette.seeds) {
      for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
        itIn(SIZES.palette.seeds.includes(seed), it)(`${id} seed ${seed}, ${order}: only colors change, all of the mod applies, outputs without it stay golden`, async () => {
          const s: CombinedSettings = { ...plainPreset(id), order };
          s.fuse.seed = seed;
          const { plain, stats } = await compare(s);
          expect(stats.kept, 'these presets leave every palette byte to the mod').toBe(0);
          expect(stats.applied).toBe(134688);
          // (e) without the palette the output is unchanged (the original tools' golden SHA-1s)
          const g = golden.find((x) => x.fusePreset === fusePreset && x.qolPreset === qolPreset && x.seed === seed);
          expect(g, 'golden entry').toBeTruthy();
          expect(sha1(plain.rom)).toBe(order === 'fuse-then-qol' ? g.output.sha1 : g.reverseOrder.sha1);
        });
      }
    }
  }

  for (const seed of FULL.palette.fuseAloneSeeds) {
    itIn(SIZES.palette.fuseAloneSeeds.includes(seed), it)(`Fuse alone (SGLive2022, Palette Random Mode1.5) seed ${seed}: the shuffle keeps its colors, the mod fills in the rest`, async () => {
      const s = plainPreset('fuse:SGLive2022');
      expect(s.fuse.options.palette).toBe('Mode1.5');
      s.fuse.seed = seed;
      const { stats } = await compare(s);
      expect(stats.kept).toBeGreaterThan(5000);
      expect(stats.applied).toBeGreaterThan(100000);
    });
  }

  for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
    it(`QoL Shanoa + Doppelganger, ${order}: the QoL graphics keep their colors (also a color written with the clean value)`, async () => {
      const s: CombinedSettings = { ...plainPreset('CopperSoul2026'), order };
      s.qol = { ...s.qol!, character: 'shanoa', enableDoppelganger: true };
      const { pal } = await compare(s);
      // The color at 0x082097F6 is written by the Shanoa palette with Soma's clean value; it must stay clean.
      expect([pal.rom[0x2097f6], pal.rom[0x2097f7]]).toEqual([rom[0x2097f6], rom[0x2097f7]]);
      expect([patched[0x2097f6], patched[0x2097f7]]).not.toEqual([rom[0x2097f6], rom[0x2097f7]]);
    });
  }

  // IPS patches (PAL-IPS-1): an 'after' record that rewrites 32 bytes of the mod's colors with their clean values (IPS
  // tools merge nearby changes into one record like this) and one color of Soma's palette with its clean value, and a
  // 'before' record with real colors. Every byte they write must stay as without the palette, in every order.
  const IPS_AT = 0x5485a8;
  const SOMA = 0x2097f6; // a color the mod gives Soma (see the Shanoa test above)
  const ipsCfgs: [string, string, CombinedSettings['order'], boolean][] = [
    ['CopperSoul 2026, Fuse then QoL, before + after', 'CopperSoul2026', 'fuse-then-qol', true],
    ['CopperSoul 2026, QoL then Fuse, before + after', 'CopperSoul2026', 'qol-then-fuse', true],
    ['Fuse alone (Normal), after only', 'fuse:Normal', 'fuse-then-qol', false],
  ];
  for (const [label, id, order, withBefore] of ipsCfgs) {
    it(`IPS patches keep every byte they write, clean values included: ${label}`, async () => {
      const after = ipsFile([
        { off: IPS_AT, data: Array.from(rom.subarray(IPS_AT, IPS_AT + 32)) },
        { off: SOMA, data: Array.from(rom.subarray(SOMA, SOMA + 2)) },
      ]);
      const before = ipsFile([{ off: 0x548588, data: [0x1f, 0x00, 0xe0, 0x03] }]);
      const writes: [number, number][] = [
        [IPS_AT, IPS_AT + 32],
        [SOMA, SOMA + 2],
        ...(withBefore ? [[0x548588, 0x54858c] as [number, number]] : []),
      ];
      // every color these records write is one the mod changes, or the test would prove nothing
      for (const [a, b] of writes) for (let h = a; h < b; h += 2) expect(patched[h] !== rom[h] || patched[h + 1] !== rom[h + 1], `mod color 0x${h.toString(16)}`).toBe(true);
      const s: CombinedSettings = { ...plainPreset(id), order, patches: { mode: 'ips', before: withBefore ? [{ name: 'before.ips', bytes: before }] : [], after: [{ name: 'after.ips', bytes: after }] } };
      s.fuse.seed = 5;
      const { pal, plain, stats } = await compare(s, writes);
      for (const [a, b] of writes) expect(Buffer.from(pal.rom.subarray(a, b)).equals(Buffer.from(plain.rom.subarray(a, b))), `0x${a.toString(16)}`).toBe(true);
      expect(Array.from(pal.rom.subarray(IPS_AT, IPS_AT + 32))).toEqual(Array.from(rom.subarray(IPS_AT, IPS_AT + 32)));
      // the mod's bytes under the records are not counted as applied
      let modBytesWritten = 0;
      for (const [a, b] of writes) for (let j = a; j < b; j++) if (rom[j] !== patched[j]) modBytesWritten++;
      expect(stats.kept).toBeGreaterThanOrEqual(modBytesWritten);
      const line = pal.spoiler.split('\n').find((l) => l.startsWith('Palette: '))!;
      expect(line).toMatch(id === 'fuse:Normal' ? /left to the randomizer and the IPS patches$/ : /left to the randomizer, the IPS patches and the QoL patch$/);
    });
  }

  for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
    it(`the page's runGeneration (QoL in a stand-in worker) gives the same bytes, ${order}`, async () => {
      resetQolWorkerEngine();
      const s: CombinedSettings = { ...plainPreset('CopperSoul2026'), order, palette: 'symphony' };
      const worker = new StandInWorker();
      const r = await runGeneration(rom, s, '', () => {}, { fuse, qol: createQolWorkerEngine({ createWorker: () => worker as unknown as Worker }), palette }, { identity });
      const sync = await generateCombined(rom, s, { fuse, qol, palette }, { identity });
      expect(sha1(r.rom)).toBe(sha1(sync.rom));
      expect(crc32(r.rom)).not.toBe(crc32((await generateCombined(rom, { ...s, palette: undefined }, { fuse, qol }, { identity })).rom));
    });
  }
});
