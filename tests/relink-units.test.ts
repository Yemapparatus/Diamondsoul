// Relinker building blocks against the ORIGINAL classes of Fuse's bundle (tools/re/relink-oracle.js internals():
// Elf32, TarArchive and the Scala.js collections, called through the scope accessor). No ROM needed.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import relinkData from '@vendor/fuse/relink-data/relink-data.json';
import { ElfError, RelinkError, parseElf32, parseTar, relink, ARM_BRANCH_SITES, CODE_END, CODE_START, DATA_END, gameConfig } from '../src/engines/fuse/relink/index';
import type { FuseRelinkFn } from '../src/engines/fuse/index';
import { ScalaMutableHashMap, immutableMapOrder, intHash, javaStringHash, relinkSymbolOrder } from '../src/engines/fuse/relink/scala-order';
import { buildElf, buildTar, le32, THUMB_BL_PLACEHOLDER } from '../src/engines/fuse/relink/elf-builder';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

interface OracleError {
  cls: string;
  message: string | null;
}
interface Internals {
  parseElf(name: string, bytes: Uint8Array): unknown;
  parseTar(bytes: Uint8Array): unknown;
  symbolMapOrder(globals: string[], lists: string[]): string[];
  mutableHashMapOrder(keys: string[]): string[];
  intMapOrder(keys: number[]): number[];
  close(): void;
}
const oracle = require('../tools/re/relink-oracle.js') as { internals(): Promise<Internals> };

/** Deterministic PRNG (xorshift32). */
function rng(seed: number): () => number {
  let x = seed | 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

const read = (p: string): Uint8Array => new Uint8Array(fs.readFileSync(path.join(ROOT, p)));
const SDK_OBJS = fs.readdirSync(path.join(ROOT, 'research/sdk/obj')).map((f) => `research/sdk/obj/${f}`);
const SDK_TARS = fs.readdirSync(path.join(ROOT, 'research/sdk')).filter((f) => f.endsWith('.tar')).map((f) => `research/sdk/${f}`);
// Fuse's seven built-in objects (consumable_status ... name_popup_reset; tools/extract-data-modules.js).
const BUILTIN_OBJS = ['m17', 'm18', 'm19', 'm20', 'm21', 'm22', 'm23'].map((m) => `research/fuse-data/${m}.o`);

/** Our parser in the oracle's shape (or the error it throws). */
function ours(name: string, bytes: Uint8Array): unknown {
  try {
    const e = parseElf32(name, bytes);
    return {
      sections: e.sections.map((s) => ({ index: s.index, name: s.name, type: s.type, header: Uint8Array.from(s.header), data: Uint8Array.from(s.data) })),
      symbols: e.symbols,
      fileSymbol: e.fileSymbol.name,
      relocs: e.relocs,
      commands: e.commands,
      shared: e.shared ?? null,
      removable: e.removable,
    };
  } catch (err) {
    if (err instanceof RelinkError) return { error: { kind: err instanceof ElfError ? 'elf' : err.javaClass, message: err.message } };
    throw err;
  }
}

/** Byte arrays -> "len:sha1" so that a mismatch produces a small diff (large Uint8Array diffs exhaust memory). */
function digestBytes(v: unknown): unknown {
  if (v instanceof Uint8Array) return `${v.length}:${createHash('sha1').update(v).digest('hex')}`;
  if (Array.isArray(v)) return v.map(digestBytes);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, digestBytes(x)]));
  return v;
}

/** Normalise the oracle's error: ELF format errors by message, anything else by Java class only. */
function normOracle(r: unknown): unknown {
  const e = (r as { error?: OracleError }).error;
  if (!e) return digestBytes(r);
  if (e.cls.startsWith('armthumb.elf32.Elf32$')) return { error: { kind: 'elf', message: e.message } };
  return { error: { kind: e.cls, message: null } };
}
function normOurs(r: unknown): unknown {
  const e = (r as { error?: { kind: string; message: string } }).error;
  if (!e || e.kind === 'elf') return digestBytes(r);
  return { error: { kind: e.kind, message: null } };
}

let S: Internals;
beforeAll(async () => {
  S = await oracle.internals();
});
afterAll(() => S?.close());

describe('API', () => {
  it('relink() fits the Fuse adapter FuseRelinkFn', () => {
    const fn: FuseRelinkFn = relink;
    expect(typeof fn).toBe('function');
  });

  it('without usable files nothing is relinked and the converter is the identity (ShiftRebaseConfig by 0)', async () => {
    const rom = new Uint8Array(0x800000);
    const res = await relink(rom, [{ name: 'junk.bin', bytes: new Uint8Array(513) }]);
    expect(res.relinked).toBe(false);
    expect(res.rom).toBe(rom);
    // Printed when the file is added, not by the Randomize click.
    expect(res.loadLog).toEqual(['Invalid size']);
    expect(res.log).toEqual([]);
    expect(res.warnings).toEqual(['Relink file "junk.bin" was not added: Invalid size (the original page prints this when the file is added and skips the file)']);
    for (const a of [0, -1, 0x080000c0, 0x086511e8, 0x08800000]) {
      expect(res.convert(a)).toBe(a | 0);
      expect(res.convertStrict(a)).toBe(a | 0);
    }
  });
});

describe('vendor relink data', () => {
  it('matches the manifest and our GameConfig constants', () => {
    const text = fs.readFileSync(path.join(ROOT, 'vendor/fuse/relink-data/relink-data.json'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/fuse/relink-data/manifest.json'), 'utf8'));
    expect(createHash('sha256').update(text).digest('hex')).toBe(manifest.files[0].sha256);
    const hex = (n: number): string => '0x' + n.toString(16).toUpperCase().padStart(8, '0');
    expect(relinkData.gameConfig).toEqual({ codeStart: hex(CODE_START), codeEnd: hex(CODE_END), dataEnd: hex(DATA_END), armBranchSites: ARM_BRANCH_SITES.map(hex) });
    const cfg = gameConfig();
    expect(cfg.blSites.length).toBe(22896);
    expect(cfg.pointerSites.length).toBe(36384);
    expect(createHash('sha256').update(relinkData.blSites).digest('hex')).toBe(manifest.lists.blSites.sha256);
  });
});

describe('Scala iteration orders vs the original collections', () => {
  const r = rng(12345);
  const word = (): string => {
    const alpha = 'abcdefghijklmnopqrstuvwxyz_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const n = 1 + Math.floor(r() * 18);
    let s = '';
    for (let i = 0; i < n; i++) s += alpha[Math.floor(r() * alpha.length)];
    return s;
  };
  const distinct = (n: number, avoid = new Set<string>()): string[] => {
    const out = new Set<string>();
    while (out.size < n) {
      const w = word();
      if (!avoid.has(w)) out.add(w);
    }
    return [...out];
  };

  it('mutable.HashMap iteration (with repeated puts) for 0..60 keys', () => {
    for (let n = 0; n <= 60; n++) {
      for (let rep = 0; rep < 3; rep++) {
        const keys = distinct(n);
        // repeated puts of existing keys can grow the table (put0 checks before the lookup)
        const puts = [...keys, ...keys.filter(() => r() < 0.3)];
        const m = new ScalaMutableHashMap<string, number>(javaStringHash);
        puts.forEach((k, i) => m.put(k, i));
        expect(m.ordered().map(([k]) => k), `n=${n}`).toEqual(S.mutableHashMapOrder(puts));
      }
    }
  });

  it('symbol map order (D.map ++ lists.map).toMap for 0..40 globals x 0..6 lists', () => {
    for (let n = 0; n <= 40; n++) {
      for (let l = 0; l <= 6; l++) {
        const g = distinct(n);
        const lists = distinct(l, new Set(g));
        const puts = [...g, ...g.filter(() => r() < 0.2)];
        const d = new ScalaMutableHashMap<string, number>(javaStringHash);
        puts.forEach((k, i) => d.put(k, i));
        expect(relinkSymbolOrder(d.ordered().map(([k]) => k), lists), `n=${n} l=${l}`).toEqual(S.symbolMapOrder(puts, lists));
      }
    }
  });

  it('hash-colliding strings ("Aa" / "BB" families) keep the original order', () => {
    const fam = ['AaAa', 'AaBB', 'BBAa', 'BBBB', 'AaAaAa', 'BBBBBB', 'AaBBAa'];
    for (let n = 1; n <= fam.length; n++) {
      const g = fam.slice(0, n);
      const d = new ScalaMutableHashMap<string, number>(javaStringHash);
      g.forEach((k, i) => d.put(k, i));
      expect(d.ordered().map(([k]) => k)).toEqual(S.mutableHashMapOrder(g));
      expect(relinkSymbolOrder(d.ordered().map(([k]) => k), [])).toEqual(S.symbolMapOrder(g, []));
    }
  });

  it('immutable Map[Int, _] order for hook addresses (1..40 keys)', () => {
    for (let n = 1; n <= 40; n++) {
      const keys = [...new Set(Array.from({ length: n }, () => (0x08000000 + Math.floor(r() * 0xe0000)) & ~1))];
      expect(immutableMapOrder(keys, intHash), `n=${n}`).toEqual(S.intMapOrder(keys));
    }
  });
});

describe('ELF32 loader vs armthumb.elf32.Elf32', () => {
  it('parses every SDK and built-in object identically', () => {
    for (const p of [...SDK_OBJS, ...BUILTIN_OBJS]) {
      const b = read(p);
      expect(normOurs(ours(path.basename(p), b)), p).toEqual(normOracle(S.parseElf(path.basename(p), b)));
    }
  });

  it('header checks and their order', () => {
    const base = read('research/sdk/obj/sound_hook_t1.o');
    const variants: Array<[string, (b: Uint8Array) => Uint8Array]> = [
      ['empty', () => new Uint8Array(0)],
      ['3 bytes', (b) => b.slice(0, 3)],
      ['magic only', (b) => b.slice(0, 4)],
      ['51 bytes', (b) => b.slice(0, 51)],
      ['52 bytes', (b) => b.slice(0, 52)],
      ['bad magic', (b) => { const c = b.slice(); c[1] = 0x46; return c; }],
      ['class 2', (b) => { const c = b.slice(); c[4] = 2; return c; }],
      ['big endian', (b) => { const c = b.slice(); c[5] = 2; return c; }],
      ['ET_EXEC', (b) => { const c = b.slice(); c[16] = 2; return c; }],
      ['EM_386', (b) => { const c = b.slice(); c[18] = 3; return c; }],
      ['machine high byte', (b) => { const c = b.slice(); c[19] = 0x80; return c; }],
      ['version 2', (b) => { const c = b.slice(); c[20] = 2; return c; }],
      ['version high half only', (b) => { const c = b.slice(); c[22] = 7; return c; }],
      ['class+endian bad', (b) => { const c = b.slice(); c[4] = 0; c[5] = 0; return c; }],
      ['shoff beyond file', (b) => { const c = b.slice(); new DataView(c.buffer).setUint32(32, 0x10000, true); return c; }],
      ['shoff negative', (b) => { const c = b.slice(); new DataView(c.buffer).setUint32(32, 0x80000000, true); return c; }],
      ['shnum 0', (b) => { const c = b.slice(); new DataView(c.buffer).setUint16(48, 0, true); return c; }],
      ['shnum high bit', (b) => { const c = b.slice(); new DataView(c.buffer).setUint16(48, 0x8001, true); return c; }],
      ['shentsize 20', (b) => { const c = b.slice(); new DataView(c.buffer).setUint16(46, 20, true); return c; }],
      ['truncated half', (b) => b.slice(0, b.length >> 1)],
      ['truncated -8', (b) => b.slice(0, b.length - 8)],
    ];
    for (const [label, f] of variants) {
      const b = f(base);
      expect(normOurs(ours('x.o', b)), label).toEqual(normOracle(S.parseElf('x.o', b)));
    }
  });

  it('structured field corruptions of real objects', () => {
    // Bounded values only. Inputs that give the ORIGINAL a negative string offset (symtab moved onto code bytes,
    // misaligned symtab entries, misaligned section headers) make its NUL scan run from about -2^31 up to 0
    // (minutes); such inputs say nothing about the port, so those three field kinds are constrained.
    const r = rng(777);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
    for (const p of [...SDK_OBJS, ...BUILTIN_OBJS]) {
      const base = read(p);
      const dv = new DataView(base.buffer, base.byteOffset, base.byteLength);
      const shoff = dv.getUint32(32, true);
      const shnum = dv.getUint16(48, true);
      const sec = (i: number, f: number): number => shoff + i * 40 + f;
      const symtab = Array.from({ length: shnum }, (_, i) => i).find((i) => dv.getUint32(sec(i, 4), true) === 2)!;
      const symOff = dv.getUint32(sec(symtab, 16), true);
      const nsym = dv.getUint32(sec(symtab, 20), true) / 16;
      const rels = Array.from({ length: shnum }, (_, i) => i).filter((i) => dv.getUint32(sec(i, 4), true) === 9);
      for (let k = 0; k < 80; k++) {
        const b = base.slice();
        const w = new DataView(b.buffer);
        const edits = 1 + Math.floor(r() * 2);
        for (let e = 0; e < edits; e++) {
          const i = Math.floor(r() * shnum);
          const sym = Math.floor(r() * nsym);
          switch (Math.floor(r() * 13)) {
            case 0: w.setUint32(sec(i, 4), pick([0, 1, 2, 3, 8, 9, 0x70000003]), true); break; // sh_type
            case 1: if (i !== symtab) w.setUint32(sec(i, 16), pick([0, 52, base.length - 4, base.length, base.length + 100]), true); break; // sh_offset
            case 2: w.setUint32(sec(i, 20), pick([0, 1, 3, 16, 0x7fff, 0x10000]), true); break; // sh_size
            case 3: w.setUint32(sec(i, 24), pick([0, 1, shnum - 1, shnum, 0x7fff]), true); break; // sh_link
            case 4: w.setUint32(sec(i, 28), pick([0, 1, 2, 5, shnum + 3]), true); break; // sh_info
            case 5: w.setUint32(sec(i, 32), pick([0, 1, 2, 4, 8, 16]), true); break; // sh_addralign
            case 6: w.setUint32(sec(i, 36), i === symtab ? pick([0, 16, 0xfffffff0]) : pick([0, 4, 8, 12, 16, 20, 0xfffffff0]), true); break; // sh_entsize
            case 7: w.setUint32(sec(i, 0), pick([0, 1, 7, 0x40, 0x7fff]), true); break; // sh_name
            case 8: b[symOff + sym * 16 + 12] = pick([0x00, 0x03, 0x04, 0x10, 0x12, 0x20, 0x22, 0xa2, 0xf3]); break; // st_info
            case 9: w.setUint16(symOff + sym * 16 + 14, pick([0, 1, 2, 3, 5, shnum, 0xfff1, 0xfff2]), true); break; // st_shndx
            case 10: w.setUint32(symOff + sym * 16, pick([0, 1, 2, 5, 0x7fff]), true); break; // st_name
            case 11: if (rels.length) { const rs = pick(rels); const ro = dv.getUint32(sec(rs, 16), true); const n = dv.getUint32(sec(rs, 20), true) / 8; const at = ro + Math.floor(r() * n) * 8 + 4; w.setUint32(at, ((pick([0, 1, 2, 5, nsym - 1, nsym, 0xffffff]) << 8) | pick([2, 10, 0, 3, 30, 40])) >>> 0, true); } break; // r_info
            default: { const f = pick([46, 48, 50]); w.setUint16(f, f === 46 ? pick([0, 40]) : pick([0, 1, shnum - 1, shnum + 1]), true); } // e_shentsize / e_shnum / e_shstrndx
          }
        }
        expect(normOurs(ours('c.o', b)), `${p} #${k}`).toEqual(normOracle(S.parseElf('c.o', b)));
      }
    }
  });

  it('generated objects: commands, symbols, relocations, section kinds and error paths', () => {
    const text = new Uint8Array(32).fill(0x46);
    text.set(THUMB_BL_PLACEHOLDER, 4);
    const cases: Array<[string, Uint8Array]> = [
      ['plain', buildElf({ sections: [{ name: '.text', data: text, align: 2 }], symbols: [{ name: 'f', value: 1, type: 2, section: '.text' }] })],
      ['no file symbol', buildElf({ file: null, sections: [{ name: '.text', data: text }] })],
      ['no symtab', buildElf({ noSymtab: true, sections: [{ name: '.text', data: text }] })],
      ['.data non-empty', buildElf({ sections: [{ name: '.data', data: new Uint8Array(4) }] })],
      ['.data empty', buildElf({ sections: [{ name: '.data', data: new Uint8Array(0) }] })],
      ['.bss nobits', buildElf({ sections: [{ name: '.bss', type: 8, size: 64 }], symbols: [{ name: 'x', section: '.bss' }] })],
      ['shared + removable', buildElf({ comments: ['shared lib 20250815', 'removable', 'shared other 1'] })],
      ['shared bad version', buildElf({ comments: ['shared lib v2', 'shared lib 5'] })],
      ['shared sign', buildElf({ comments: ['shared lib +42'] })],
      ['shared overflow', buildElf({ comments: ['shared lib 2147483648'] })],
      ['spaces', buildElf({ comments: ['  code   insert  080D0000 ', '', 'a\tb c'] })],
      ['high bytes in names', buildElf({ comments: ['list add \xe9t\xff x'], symbols: [{ name: 'na\xefve', section: undefined }] })],
      ['relocs abs32/thm_call/other', buildElf({
        sections: [{ name: '.text', data: text }, { name: '.rodata.t', data: le32(0, 4, 8) }],
        symbols: [{ name: 'g', section: '.rodata.t' }, { name: '_thumb_08000A90' }],
        relocs: [{ section: '.text', offset: 4, type: 10, symbol: '_thumb_08000A90' }, { section: '.text', offset: 12, type: 2, symbol: '.rodata.t' }, { section: '.rodata.t', offset: 0, type: 3, symbol: 'g' }],
      })],
      ['reloc symbol index out of range', buildElf({ sections: [{ name: '.text', data: text }], relocs: [{ section: '.text', offset: 0, type: 2, symbol: 999 }] })],
      ['section symbol of ABS', buildElf({ sections: [{ name: '.text', data: text }], symbols: [{ name: 'abs', type: 3, section: 0xfff1, bind: 'local' }] })],
      ['weak/local/global binds', buildElf({ sections: [{ name: '.text', data: text }], symbols: [{ name: 'a', bind: 'weak', section: '.text' }, { name: 'b', bind: 'local', section: '.text' }, { name: 'c', bind: 10, section: '.text' }] })],
      ['size beyond file', buildElf({ sections: [{ name: '.text', data: text, size: 0x100000 }] })],
    ];
    for (const [label, b] of cases) expect(normOurs(ours('g.o', b)), label).toEqual(normOracle(S.parseElf('g.o', b)));
  });
});

describe('tar reader vs armthumb.elf32.TarArchive', () => {
  const obj = read('research/sdk/obj/game_uptime.o');
  const oursTar = (b: Uint8Array): unknown => {
    try {
      return parseTar(b).map((m) => ({ name: m.name, data: Uint8Array.from(m.data) }));
    } catch (e) {
      if (e instanceof RelinkError) return { error: e.message, cls: e.javaClass };
      throw e;
    }
  };
  const norm = (r: unknown): unknown => {
    const e = (r as { error?: OracleError }).error;
    return e ? { error: e.message, cls: e.cls } : r;
  };
  // Size fields at or near 2^31-1 (FUSE-RELINK-TAR-OVERFLOW): t + size wraps negative. The original's slice is then
  // empty, the next "block" is an empty slice that is not a zero block, and its empty size field throws
  // "Invalid entry size". The port used to read the rest of the archive as the member and accept the archive.
  it('size fields that overflow int32 when added to the offset', () => {
    const cases: Array<[string, Uint8Array]> = [];
    for (const sizeField of ['17777777777\0', '17777777000\0', '17777776000\0', '17777775777\0', '10000000000\0', '7777777777\0', '17777777777 ', '17777777777', '17777777770\0']) {
      cases.push([`first member size ${JSON.stringify(sizeField)}`, buildTar([{ name: 'a.o', data: obj, sizeField }])]);
      cases.push([`second member size ${JSON.stringify(sizeField)}`, buildTar([{ name: 'z.o', data: obj }, { name: 'a.o', data: obj, sizeField }])]);
      cases.push([`third member size ${JSON.stringify(sizeField)}, 3 end blocks`, buildTar([{ name: 'y.o', data: obj }, { name: 'z.o', data: obj }, { name: 'a.o', data: obj, sizeField }], 3)]);
      cases.push([`directory with size ${JSON.stringify(sizeField)}`, buildTar([{ name: 'd', type: '5', sizeField }, { name: 'k.o', data: obj }])]);
    }
    let invalidEntry = 0;
    for (const [label, b] of cases) {
      const original = norm(S.parseTar(b));
      if ((original as { error?: string }).error === 'Invalid entry size') invalidEntry++;
      expect(digestBytes(oursTar(b)), label).toEqual(digestBytes(original));
    }
    expect(invalidEntry, 'cases where the original rejects the archive with "Invalid entry size"').toBeGreaterThanOrEqual(8);
  });
  it('SDK archives and generated edge cases', () => {
    const cases: Array<[string, Uint8Array]> = [
      ...SDK_TARS.map((p): [string, Uint8Array] => [p, read(p)]),
      ['empty', new Uint8Array(0)],
      ['not multiple of 512', new Uint8Array(700)],
      ['one zero block', new Uint8Array(512)],
      ['two zero blocks', new Uint8Array(1024)],
      ['prefix', buildTar([{ name: 'a.o', prefix: 'deep/dir', data: obj }])],
      ['nested name', buildTar([{ name: 'obj/x/y.o', data: obj }])],
      ['trailing slash name', buildTar([{ name: 'dir/', data: obj }])],
      ['directory and NUL flag', buildTar([{ name: 'd', type: '5' }, { name: 'n.o', type: '\0', data: obj }, { name: 'l.o', type: '2', data: obj }])],
      ['zero size', buildTar([{ name: 'z.o', data: new Uint8Array(0) }, { name: 'k.o', data: obj }])],
      ['bad size field', buildTar([{ name: 'b.o', data: obj, sizeField: 'xyz' }])],
      ['size with spaces', buildTar([{ name: 's.o', data: obj, sizeField: ' 1450' }])],
      ['size overflow', buildTar([{ name: 'o.o', data: obj, sizeField: '777777777777' }])],
      ['size beyond end', buildTar([{ name: 'e.o', data: obj, sizeField: '7777777' }])],
      ['missing end blocks', buildTar([{ name: 'm.o', data: obj }], 0)],
      ['one end block', buildTar([{ name: 'm.o', data: obj }], 1)],
      ['zero block between', (() => { const a = buildTar([{ name: 'a.o', data: obj }], 1); const b = buildTar([{ name: 'b.o', data: obj }]); const c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; })()],
      ['data after end', (() => { const a = buildTar([{ name: 'a.o', data: obj }]); const c = new Uint8Array(a.length + 1024); c.set(a); c.fill(1, a.length); return c; })()],
    ];
    for (const [label, b] of cases) expect(digestBytes(oursTar(b)), label).toEqual(digestBytes(norm(S.parseTar(b))));
  });
});
