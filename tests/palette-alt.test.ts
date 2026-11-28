// The palette mod "Symphony of the Colors (Masked Dedede’s version)" by Masked Dedede, based on v1.0 by JonataGuitar
// (docs/PALETTES.md): an IPS patch of its colors plus the
// edits of 50 compressed sprite sheets, extracted from the site owner's ROM by tools/extract-palette-ips.mjs.
//   * our LZ77 (src/engines/palette/lz77.ts), the strict IPS applier and the sheet edits on synthetic data;
//   * the vendored files and the provider (bundled / public-build stub), the whole-sheet rule of the merge;
//   * with AOS_ROM: the patched clean ROM has the recorded CRC32, the shipped files hold no byte the clean ROM has at
//     the same place, and in generated ROMs every sheet is entirely the mod's or entirely as the other stages left it.
// Nothing derived from the ROM is written anywhere.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { CombinedSettings, FuseEngine, QolEngine } from '../src/engines/types';
import { PALETTES, crc32, generateCombined, identifyRom, paletteArtists, paletteByline, paletteCredit, type RomIdentity } from '../src/core';
import {
  PaletteError,
  SheetError,
  applyIps,
  applySheetEdits,
  changedColorWords,
  checkPalettePatch,
  createPaletteProvider,
  lz77Compress,
  lz77Decompress,
  lz77Literals,
  Lz77Error,
  parseSheetEdits,
  paletteCreditLines,
  readIpsWrites,
  sheetRooms,
  type SheetEdit,
} from '../src/engines/palette/index';
import { blockedWholeRanges } from '../src/engines/palette/merge';
import { createFuseEngine } from '../src/engines/fuse/index';
import { createQolEngine } from '../src/engines/qol/index';
import { memoFuse } from './helpers/memo-fuse';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const ALT = PALETTES.find((p) => p.id === 'symphonyAlt')!;
const vendor = (p: string) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', p)));
const stub = (p: string) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor-stub', p)));
const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const loadVendor = async (_mod: unknown, file: string) => vendor(file);

/** Deterministic pseudo-random bytes (xorshift32). */
function prng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x;
  };
}

/** Data that compresses: runs, repeats and noise over a small alphabet. */
function sample(seed: number, n: number): Uint8Array {
  const r = prng(seed);
  const a = new Uint8Array(n);
  const alpha = 1 + (r() % 8);
  for (let i = 0; i < n; i++) a[i] = i > 20 && r() % 2 ? a[i - 1 - (r() % 20)]! : r() % alpha;
  return a;
}

/** Disp of every back reference in a stream (the format's own reading). */
function displacements(z: Uint8Array): number[] {
  const size = z[1]! | (z[2]! << 8) | (z[3]! << 16);
  const out: number[] = [];
  let p = 4;
  let o = 0;
  while (o < size) {
    const f = z[p++]!;
    for (let b = 7; b >= 0 && o < size; b--) {
      if (!(f & (1 << b))) {
        p++;
        o++;
        continue;
      }
      out.push((((z[p]! & 15) << 8) | z[p + 1]!) + 1);
      o += (z[p]! >> 4) + 3;
      p += 2;
    }
  }
  return out;
}

describe('LZ77 (synthetic data)', () => {
  it('compresses and decompresses back, deterministically, never with displacement 1, padded to 4 bytes', () => {
    for (let k = 0; k < 120; k++) {
      const a = sample(k + 1, (k * 97) % 3000);
      const z = lz77Compress(a);
      expect(z[0]).toBe(0x10);
      expect(z.length % 4).toBe(0);
      expect(Buffer.from(lz77Decompress(z, 0).data).equals(Buffer.from(a))).toBe(true);
      expect(Buffer.from(lz77Compress(a)).equals(Buffer.from(z))).toBe(true);
      expect(displacements(z).every((d) => d >= 2)).toBe(true);
    }
    // a run of one byte value still compresses (from displacement 2 on)
    const zeros = new Uint8Array(4096);
    expect(lz77Compress(zeros).length).toBeLessThan(600);
  });

  it('lz77Literals maps each decompressed byte to its literal, or -1 under a back reference', () => {
    const a = sample(7, 900);
    const z = lz77Compress(a);
    const at = lz77Literals(z, 0);
    expect(at.length).toBe(a.length);
    let lits = 0;
    for (let i = 0; i < a.length; i++) if (at[i]! >= 0) (lits++, expect(z[at[i]!]).toBe(a[i]));
    expect(lits).toBeGreaterThan(0);
    expect(lits).toBeLessThan(a.length);
    expect(at[0]).toBe(5); // the first byte is always a literal, right after the header and the first flag byte
  });

  it('refuses malformed streams', () => {
    expect(() => lz77Decompress(Uint8Array.from([0x11, 4, 0, 0, 0, 1, 2, 3, 4]), 0)).toThrow(Lz77Error);
    expect(() => lz77Decompress(Uint8Array.from([0x10, 8, 0, 0, 0, 1, 2]), 0)).toThrow(/past the end/);
    expect(() => lz77Decompress(Uint8Array.from([0x10, 8, 0, 0, 0x80, 0x00, 0x05]), 0)).toThrow(/before the start/);
  });
});

describe('the strict IPS applier', () => {
  const ips = (...records: number[][]) => Uint8Array.from([...Buffer.from('PATCH'), ...records.flat(), ...Buffer.from('EOF')]);
  it('writes plain records and RLE runs', () => {
    const t = new Uint8Array(16);
    applyIps(t, ips([0, 0, 2, 0, 3, 7, 8, 9], [0, 0, 10, 0, 0, 0, 4, 0xaa]));
    expect([...t]).toEqual([0, 0, 7, 8, 9, 0, 0, 0, 0, 0, 0xaa, 0xaa, 0xaa, 0xaa, 0, 0]);
  });
  it('refuses what it cannot apply exactly', () => {
    const t = new Uint8Array(16);
    expect(() => applyIps(t, Buffer.from('PATCX\0\0\0\0\0EOF'))).toThrow(/Not an IPS file/);
    expect(() => applyIps(t, Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 1, 0, 1, 5]))).toThrow(/without "EOF"/);
    expect(() => applyIps(t, Uint8Array.from([...ips([0, 0, 1, 0, 1, 5]), 0, 0, 16]))).toThrow(/after "EOF"/); // no resize
    expect(() => applyIps(t, ips([0, 0, 15, 0, 2, 1, 2]))).toThrow(/past the end of the ROM/);
    expect(() => applyIps(t, ips([0, 0, 14, 0, 0, 0, 3, 1]))).toThrow(/past the end of the ROM/);
    expect(() => applyIps(t, Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 1, 0, 9, 1]))).toThrow(/past the end of the file/);
  });
});

describe('sprite sheet edits (synthetic data)', () => {
  // A "ROM" of 8 KiB with one compressed sheet at 0x400 and the room the stream has there.
  function world(seed: number) {
    const sheet = sample(seed, 2048);
    const z = lz77Compress(sheet);
    const rom = new Uint8Array(0x2000).fill(0xee);
    rom.set(z, 0x400);
    return { rom, sheet, room: z.length };
  }
  const editOf = (w: ReturnType<typeof world>, edited: Uint8Array, room = w.room): SheetEdit => {
    const runs: [number, Uint8Array][] = [];
    for (let i = 0; i < edited.length; i++) if (edited[i] !== w.sheet[i]) runs.push([i, edited.subarray(i, i + 1)]);
    return { offset: 0x400, room, size: w.sheet.length, cleanCrc32: crc32(w.sheet), crc32: crc32(edited), runs };
  };

  it('a change of literals only is made in place; more is compressed again into the room; both decompress to the edit', async () => {
    const w = world(3);
    const at = lz77Literals(w.rom, 0x400);
    const lit = at.length - 1 - [...at].reverse().findIndex((x) => x >= 0);
    const small = w.sheet.slice();
    small[lit] = small[lit]! ^ 0x55;
    const out1 = w.rom.slice();
    expect(await applySheetEdits(out1, w.rom, [editOf(w, small)])).toEqual({ inPlace: 1, recompressed: 0 });
    let diff = 0;
    for (let i = 0; i < out1.length; i++) if (out1[i] !== w.rom[i]) diff++;
    expect(diff).toBe(1); // one literal byte
    expect(crc32(lz77Decompress(out1, 0x400).data)).toBe(crc32(small));

    const big = w.sheet.map((v, i) => (i % 3 ? v : (v + 1) & 7));
    const out2 = w.rom.slice();
    let paused = 0;
    expect(await applySheetEdits(out2, w.rom, [editOf(w, big, w.room + 400)], async () => void paused++)).toEqual({ inPlace: 0, recompressed: 1 });
    expect(paused).toBe(1);
    expect(crc32(lz77Decompress(out2, 0x400).data)).toBe(crc32(big));
    // nothing outside the room changes
    for (let i = 0; i < out2.length; i++) if (i < 0x400 || i >= 0x400 + w.room + 400) expect(out2[i]).toBe(w.rom[i]);
  });

  it('refuses a sheet that is not the one recorded, an edit that does not match and one that does not fit', async () => {
    const w = world(5);
    const big = w.sheet.map((v, i) => (i % 2 ? v : (v + 3) & 15));
    const e = editOf(w, big, w.room + 2000);
    await expect(applySheetEdits(w.rom.slice(), w.rom, [{ ...e, cleanCrc32: e.cleanCrc32 ^ 1 }])).rejects.toThrow(/not the one the palette mod edits/);
    await expect(applySheetEdits(w.rom.slice(), w.rom, [{ ...e, crc32: e.crc32 ^ 1 }])).rejects.toThrow(/does not match/);
    await expect(applySheetEdits(w.rom.slice(), w.rom, [{ ...e, room: 64 }])).rejects.toThrow(SheetError);
    await expect(applySheetEdits(w.rom.slice(), w.rom, [{ ...e, offset: 0x10 }])).rejects.toThrow(/no sprite sheet/);
  });

  it('parses the sheets file format; the stub is null; damage is refused', () => {
    const f = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
    const sheet = { address: '0x08000400', room: 8, size: 4, cleanCrc32: '00000000', crc32: '00000000', runs: [[1, 'AQI=']] };
    const [e] = parseSheetEdits(f({ sheets: [sheet] }))!;
    expect(e).toMatchObject({ offset: 0x400, room: 8, size: 4 });
    expect([...e!.runs[0]![1]]).toEqual([1, 2]);
    expect(parseSheetEdits(stub(ALT.sheetsPath!))).toBeNull();
    expect(() => parseSheetEdits(Buffer.from('nope'))).toThrow(/not JSON/);
    expect(() => parseSheetEdits(f({ sheets: [{ ...sheet, runs: [[3, 'AQI=']] }] }))).toThrow(/outside the sheet/);
    expect(() => parseSheetEdits(f({ sheets: [{ ...sheet, address: '0x400' }] }))).toThrow(/malformed/);
    expect(() => parseSheetEdits(f({}))).toThrow(/no sheets/);
  });

  it('the merge takes a sheet whole or leaves it: blockedWholeRanges', () => {
    const clean = new Uint8Array(64);
    const out = clean.slice();
    const whole: [number, number][] = [[8, 16], [24, 32], [40, 48]];
    expect(blockedWholeRanges(out, clean, clean, whole)).toEqual([]);
    out[30] = 1; // a stage before the merge wrote into the second sheet
    const qolBase = clean.slice();
    qolBase[44] = 2; // the QoL patch (first) wrote into the third, and Fuse kept it
    const out2 = out.slice();
    out2[44] = 2;
    expect(blockedWholeRanges(out2, qolBase, clean, whole)).toEqual([[24, 32], [40, 48]]);
    expect(blockedWholeRanges(clean, clean, clean, whole, [[15, 16]])).toEqual([[8, 16]]); // an IPS record
  });
});

describe('the vendored files and the provider (no ROM)', () => {
  it('the registry entry: by Masked Dedede based on JonataGuitar’s v1.0, an IPS mod with sprite sheets, no published file to choose', () => {
    expect(ALT).toMatchObject({ author: 'Masked Dedede', name: 'Symphony of the Colors', version: '(Masked Dedede’s version)', basedOn: 'symphony', shareCode: 'soa', format: 'ips' });
    // every credit names both: Masked Dedede for this version, JonataGuitar for the v1.0 it is based on (2026-11-08)
    expect(paletteByline(ALT)).toBe('Masked Dedede, based on v1.0 by JonataGuitar');
    expect(paletteCredit(ALT)).toBe('Symphony of the Colors (Masked Dedede’s version) by Masked Dedede, based on v1.0 by JonataGuitar');
    expect(paletteArtists(ALT)).toEqual(['Masked Dedede', 'JonataGuitar']);
    expect(paletteCreditLines(ALT)).toEqual([
      'Masked Dedede: the palette mod Symphony of the Colors (Masked Dedede’s version), based on v1.0 by JonataGuitar',
      'JonataGuitar: the palette mod Symphony of the Colors v1.0, which Masked Dedede’s version is based on',
    ]);
    // v1.0 itself is JonataGuitar's alone, as before
    expect(paletteCredit(PALETTES[0]!)).toBe('Symphony of the Colors v1.0 by JonataGuitar');
    expect(paletteCreditLines(PALETTES[0]!)).toEqual(['JonataGuitar: the palette mod Symphony of the Colors v1.0']);
    expect(JSON.stringify(PALETTES)).not.toMatch(/Jup’s|Jup's|older version/);
    expect(ALT.originalFileName).toBeUndefined();
    expect(sha256(vendor(ALT.vendorPath))).toBe(ALT.patchSha256);
    expect(vendor(ALT.vendorPath).length).toBe(ALT.patchSize);
    expect(crc32(vendor(ALT.vendorPath))).toBe(ALT.patchCrc32);
    expect(sha256(vendor(ALT.sheetsPath!))).toBe(ALT.sheetsSha256);
    const perms = fs.readFileSync(path.join(ROOT, 'vendor/PERMISSIONS.json'), 'utf8');
    expect(perms).toContain(ALT.patchSha256);
    expect(perms).toContain(ALT.sheetsSha256!);
    // Masked Dedede's permission is not confirmed yet; the site owner keeps the palette in the build meanwhile
    const rec = (JSON.parse(perms) as { components: { id: string; author: string; permissionGranted: boolean; permissionRecord: { evidence: string; notConfirmed?: string } }[] }).components.find(
      (c) => c.id === 'palette-symphony-of-the-colors-alt',
    )!;
    expect(rec.author).toMatch(/^Masked Dedede .*JonataGuitar$/);
    expect(rec.permissionGranted).toBe(true);
    expect(rec.permissionRecord.notConfirmed).toMatch(/^Masked Dedede /);
    expect(rec.permissionRecord.evidence).toMatch(/JonataGuitar's permission .* 2026-10-23 .*Masked Dedede's permission for their version is NOT confirmed yet/);
  });

  it('the IPS: plain records only (no RLE, no resize), inside the ROM, none touching a sheet room', () => {
    const w = readIpsWrites(vendor(ALT.vendorPath))!;
    expect(w.resize).toBeNull();
    expect(w.records.length).toBe(1197);
    const rooms = sheetRooms(parseSheetEdits(vendor(ALT.sheetsPath!))!);
    for (const [a, b] of w.records) {
      expect(b).toBeGreaterThan(a);
      expect(b).toBeLessThanOrEqual(ALT.sourceSize);
      expect(rooms.some(([s, e]) => a < e && b > s)).toBe(false);
    }
    // the records are in order and never touch each other: every one is a run of changed bytes on its own
    for (let k = 1; k < w.records.length; k++) expect(w.records[k]![0]).toBeGreaterThan(w.records[k - 1]![1]);
  });

  it('the sheets file: 50 sheets in disjoint rooms', () => {
    const sheets = parseSheetEdits(vendor(ALT.sheetsPath!))!;
    expect(sheets.length).toBe(50);
    const rooms = sheetRooms(sheets);
    for (let k = 1; k < rooms.length; k++) expect(rooms[k]![0]).toBeGreaterThanOrEqual(rooms[k - 1]![1]);
    expect(sheets.reduce((t, s) => t + s.runs.reduce((u, [, d]) => u + d.length, 0), 0)).toBe(39070);
  });

  it('checkPalettePatch: the exact IPS file only; the stubs say not included', async () => {
    expect(checkPalettePatch('symphonyAlt', vendor(ALT.vendorPath))).toEqual({ sourceSize: 0x800000, sourceCrc32: 0x35536183, targetSize: 0x800000, targetCrc32: 0x5962ae94 });
    expect(() => checkPalettePatch('symphonyAlt', stub(ALT.vendorPath))).toThrow(expect.objectContaining({ code: 'NOT_INCLUDED' }));
    expect(() => checkPalettePatch('symphonyAlt', vendor(PALETTES[0]!.vendorPath))).toThrow(expect.objectContaining({ code: 'BAD_PATCH' }));
    expect(() => checkPalettePatch('symphonyAlt', Buffer.from('PATCH\0\0\x01\0\x01\x05EOF'))).toThrow(expect.objectContaining({ code: 'WRONG_PATCH' }));
    // the provider: the public-build stub (patch or sheets) or no loader at all is NOT_INCLUDED, with the way on
    const rom = new Uint8Array(0x800000);
    const opts = { sourceCrc32: 0x35536183 };
    const stubbed = createPaletteProvider({ loadBundled: async (_m, f) => stub(f) });
    await expect(stubbed.patchedClean('symphonyAlt', rom, opts)).rejects.toMatchObject({ code: 'NOT_INCLUDED', message: expect.stringMatching(/not included in this build\. Choose another palette/) });
    const halfStub = createPaletteProvider({ loadBundled: async (_m, f) => (f === ALT.sheetsPath ? stub(f) : vendor(f)) });
    await expect(halfStub.patchedClean('symphonyAlt', rom, opts)).rejects.toMatchObject({ code: 'NOT_INCLUDED' });
    await expect(createPaletteProvider().patchedClean('symphonyAlt', rom, opts)).rejects.toBeInstanceOf(PaletteError);
    // a ROM that is not the clean one is refused before anything is applied
    await expect(createPaletteProvider({ loadBundled: loadVendor }).patchedClean('symphonyAlt', rom)).rejects.toMatchObject({ code: 'WRONG_ROM' });
  });
});

describe.skipIf(!HAVE_ROM)('Symphony of the Colors (Masked Dedede’s version) on the real ROM (AOS_ROM)', () => {
  let rom: Uint8Array;
  let identity: RomIdentity;
  let patched: Uint8Array;
  let sheets: SheetEdit[];
  let fuse: FuseEngine;
  let qol: QolEngine;
  let palette: ReturnType<typeof createPaletteProvider>;

  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(rom);
    expect(identity.isCleanUsa).toBe(true);
    palette = createPaletteProvider({ loadBundled: loadVendor });
    patched = await palette.patchedClean('symphonyAlt', rom, { sourceCrc32: identity.crc32 });
    sheets = parseSheetEdits(vendor(ALT.sheetsPath!))!;
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
  });

  it('the patched clean ROM has CRC32 5962ae94: the IPS, 40 sheets patched in place and 10 compressed again', async () => {
    expect(crc32(patched)).toBe(0x5962ae94);
    expect(await palette.patchedClean('symphonyAlt', rom)).toBe(patched); // cached
    expect(palette.wholeRanges!('symphonyAlt')).toEqual(sheetRooms(sheets));
    const again = rom.slice();
    applyIps(again, vendor(ALT.vendorPath));
    expect(await applySheetEdits(again, rom, sheets)).toEqual({ inPlace: 40, recompressed: 10 });
    expect(crc32(again)).toBe(0x5962ae94);
    // every changed byte is an IPS record's or lies in a sheet's room; every sheet decompresses to the mod's
    const ips = readIpsWrites(vendor(ALT.vendorPath))!.records;
    const rooms = sheetRooms(sheets);
    let inIps = 0;
    for (let i = 0; i < rom.length; i++) {
      if (rom[i] === patched[i]) continue;
      const r = ips.some(([a, b]) => i >= a && i < b);
      if (r) inIps++;
      else expect(rooms.some(([a, b]) => i >= a && i < b), `0x${(i + 0x08000000).toString(16)}`).toBe(true);
    }
    expect(inIps).toBe(17446);
    for (const s of sheets) expect(crc32(lz77Decompress(patched, s.offset).data)).toBe(s.crc32);
  });

  it('the shipped files hold no byte the clean ROM has at the same place', () => {
    const file = vendor(ALT.vendorPath);
    let t = 5;
    while (t + 3 <= file.length) {
      const off = (file[t]! << 16) | (file[t + 1]! << 8) | file[t + 2]!;
      if (off === 0x454f46) break;
      const n = (file[t + 3]! << 8) | file[t + 4]!;
      for (let k = 0; k < n; k++) expect(file[t + 5 + k]).not.toBe(rom[off + k]);
      t += 5 + n;
    }
    for (const s of sheets) {
      const clean = lz77Decompress(rom, s.offset).data;
      for (const [o, d] of s.runs) d.forEach((v, k) => expect(v).not.toBe(clean[o + k]));
    }
  });

  /** Every sheet room of `out` holds the mod's sheet or exactly what `without` has there. */
  function sheetsWhole(out: Uint8Array, without: Uint8Array): { mod: number; other: number } {
    let mod = 0;
    let other = 0;
    for (const s of sheets) {
      const a = out.subarray(s.offset, s.offset + s.room);
      if (Buffer.from(a).equals(Buffer.from(patched.subarray(s.offset, s.offset + s.room)))) mod++;
      else if (Buffer.from(a).equals(Buffer.from(without.subarray(s.offset, s.offset + s.room)))) other++;
      else throw new Error(`the sheet at 0x${(s.offset + 0x08000000).toString(16)} is half the mod's`);
    }
    return { mod, other };
  }

  for (const order of ['qol-then-fuse', 'fuse-then-qol'] as const) {
    it(`IronSoul seed 0, ${order}: all of it applies, every sheet is the mod's, the spoiler names the format`, async () => {
      const s: CombinedSettings = { ...plainPreset('IronSoul'), order };
      const plain = await generateCombined(rom, s, { fuse, qol }, { identity });
      const pal = await generateCombined(rom, { ...s, palette: 'symphonyAlt' }, { fuse, qol, palette }, { identity });
      expect(sheetsWhole(pal.rom, plain.rom)).toEqual({ mod: 50, other: 0 });
      const words = changedColorWords(rom, patched);
      for (let k = 0; k < words.length; k++) {
        const h = words[k]!;
        if (plain.rom[h] === rom[h] && plain.rom[h + 1] === rom[h + 1]) expect(pal.rom[h] === patched[h] && pal.rom[h + 1] === patched[h + 1]).toBe(true);
      }
      const line = pal.spoiler.split('\n').find((l) => l.startsWith('Palette: '))!;
      expect(line).toBe(
        'Palette: Symphony of the Colors (Masked Dedede’s version) by Masked Dedede, based on v1.0 by JonataGuitar (IPS and sprite sheet edits for the clean USA ROM, CRC32 35536183 -> 5962ae94); 64,205 of the 64,205 bytes it changes applied, none left to the randomizer or the QoL patch',
      );
      expect(pal.spoiler).toContain(
        [
          '  - Masked Dedede: the palette mod Symphony of the Colors (Masked Dedede’s version), based on v1.0 by JonataGuitar',
          '  - JonataGuitar: the palette mod Symphony of the Colors v1.0, which Masked Dedede’s version is based on',
        ].join('\n'),
      );
      expect(pal.spoiler).not.toMatch(/Jup’s|older version/);
    });
  }

  it('an IPS patch that writes into one sheet leaves that whole sheet to the patch and the randomizer', async () => {
    const target = sheets[20]!;
    const at = target.offset + 40;
    const rec = Uint8Array.from([...Buffer.from('PATCH'), (at >> 16) & 255, (at >> 8) & 255, at & 255, 0, 2, rom[at]!, rom[at + 1]!, ...Buffer.from('EOF')]);
    const s: CombinedSettings = { ...plainPreset('CopperSoul2026'), patches: { mode: 'ips', before: [], after: [{ name: 'x.ips', bytes: rec }] } };
    const plain = await generateCombined(rom, s, { fuse, qol }, { identity });
    const pal = await generateCombined(rom, { ...s, palette: 'symphonyAlt' }, { fuse, qol, palette }, { identity });
    expect(sheetsWhole(pal.rom, plain.rom)).toEqual({ mod: 49, other: 1 });
    expect(Buffer.from(pal.rom.subarray(target.offset, target.offset + target.room)).equals(Buffer.from(plain.rom.subarray(target.offset, target.offset + target.room)))).toBe(true);
    const line = pal.spoiler.split('\n').find((l) => l.startsWith('Palette: '))!;
    const keptBytes = (() => {
      let n = 0;
      for (let i = target.offset; i < target.offset + target.room; i++) if (rom[i] !== patched[i]) n++;
      return n;
    })();
    expect(line).toContain(`${(64205 - keptBytes).toLocaleString('en-US')} of the 64,205 bytes it changes applied, ${keptBytes.toLocaleString('en-US')} left to`);
  });
});
