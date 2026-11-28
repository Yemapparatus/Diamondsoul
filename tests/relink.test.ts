// Our relinker (src/engines/fuse/relink) against Fuse's ORIGINAL relinker run through the real UI on the real ROM
// (tools/re/relink-oracle.js). Byte-identical images, identical console logs, identical converter tables and
// converter answers on thousands of sample addresses, identical errors. Needs AOS_ROM; skipped otherwise.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { FULL, SIZES, itIn } from './tier';
import { relink, RelinkError, type RelinkResult } from '../src/engines/fuse/relink/index';
import { buildElf, buildTar, le32, THUMB_BL_PLACEHOLDER, type BuildElf } from '../src/engines/fuse/relink/elf-builder';
import type { NamedFile } from '../src/engines/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ROM_PATH = process.env.AOS_ROM;

interface OracleResult {
  reachedRandomizer: boolean;
  relinked: boolean;
  rom: Uint8Array | null;
  convertSamples: Array<[number, number | null | { error: unknown }]>;
  mappings: Array<[number, number, number]> | null;
  newDataEnd: number | null;
  /** Lines printed while the files were read (before the click). */
  loadLog: string[];
  /** Lines printed during the Randomize click. */
  linkLog: string[];
  log: string[];
  listed: string[];
  error: { cls: string; message: string | null } | null;
  loadErrors: Array<{ cls: string; message: string | null }>;
}
// through the oracle cache (tools/re/cache, docs/re/oracle-cache.md; AOS_ORACLE_CACHE): our relinker always runs live
const oracle = require('../tools/re/cache/relink-oracle.cjs') as {
  relinkOracle(o: { rom: Uint8Array; files: Array<{ name: string; data: Uint8Array }>; samples: number[] }): Promise<OracleResult>;
};

const sha1 = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex');
const read = (p: string): NamedFile => ({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, p))) });

function rng(seed: number): () => number {
  let x = seed | 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

/** Addresses for the converter: around every mapping edge, random ones over code/data/free space, odd values. */
function samples(res: RelinkResult | null, seed: number): number[] {
  const out = new Set<number>([0, -1, 1, 0x7fffffff, -0x80000000, 0x08000000, 0x080000bf, 0x080000c0, 0x080e0330, 0x080e0334, 0x086511e7, 0x086511e8, 0x086511e9, 0x08651200, 0x08700000, 0x0870f000, 0x087ac000, 0x09000000, 0x0a000000]);
  for (const m of res?.mappings ?? []) for (const d of [-2, -1, 0, 1, 2, m.size - 2, m.size - 1, m.size, m.size + 1]) out.add((m.so + d) | 0);
  const r = rng(seed);
  for (let i = 0; i < 2500; i++) out.add((0x08000000 + Math.floor(r() * 0x700000)) | 0);
  for (let i = 0; i < 500; i++) out.add((0x08640000 + Math.floor(r() * 0x200000)) | 0);
  for (let i = 0; i < 100; i++) out.add((Math.floor(r() * 0x100000000)) | 0);
  return [...out];
}

function firstDiff(a: Uint8Array, b: Uint8Array): string {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) {
      const hex = (x: Uint8Array): string => Buffer.from(x.subarray(Math.max(0, i - 4), i + 12)).toString('hex');
      return `first difference at 0x${i.toString(16)} (ours ${hex(a)} / original ${hex(b)})`;
    }
  }
  return a.length === b.length ? 'identical' : `length ${a.length} vs ${b.length}`;
}

/** The UI list text " • name X" / "+ name X" -> name. */
const listedName = (t: string): string => t.replace(/^[•+-]\s*/, '').replace(/\s*X$/, '');

type Outcome = 'relinked' | 'error' | 'not-relinked';

async function compare(rom: Uint8Array, files: NamedFile[], seed = 1, batchLost = false): Promise<Outcome> {
  let ours: RelinkResult | null = null;
  let ourErr: RelinkError | null = null;
  try {
    ours = await relink(rom.slice(), files);
  } catch (e) {
    if (!(e instanceof RelinkError)) throw e;
    ourErr = e;
  }
  const addrs = samples(ours, seed);
  const o = await oracle.relinkOracle({ rom, files: files.map((f) => ({ name: f.name, data: f.bytes })), samples: addrs });
  if (o.error) {
    expect(ourErr?.message ?? `(no error; ours relinked=${ours?.relinked})`, 'error message').toBe(o.error.message);
    expect(ourErr!.log, 'click console before the error').toEqual(o.linkLog);
    expect(ourErr!.loadLog, 'console while the files were added').toEqual(o.loadLog);
    return 'error';
  }
  expect(ourErr?.message ?? null, 'ours must not throw').toBeNull();
  expect(o.reachedRandomizer, 'original reached the randomizer').toBe(true);
  const res = ours!;
  expect(res.relinked, 'relinked').toBe(o.relinked);
  // Load-time lines are printed when the files are added, not by the click (FUSE-RELINK-SPOILER-LOAD-LINES).
  expect(res.log, 'click console').toEqual(o.linkLog);
  expect(res.loadLog, 'console while the files were added').toEqual(o.loadLog);
  for (const line of res.loadLog) expect(res.warnings.some((w) => w.includes(line)), `warning for "${line}"`).toBe(true);
  // A file that crashes the page's reader drops the whole upload batch: nothing listed (jsdom swallows the error).
  expect(res.entries.map((e) => e.name), 'listed files').toEqual(o.listed.map(listedName));
  if (batchLost) expect(res.warnings.length, 'batch-lost warning').toBeGreaterThan(0);
  const diff = firstDiff(res.rom, o.rom!);
  expect(diff, 'image').toBe('identical');
  expect(sha1(res.rom)).toBe(sha1(o.rom!));
  if (o.relinked) {
    expect(res.mappings.map((m) => [m.so, m.size, m.ln]), 'converter table').toEqual(o.mappings);
    expect(res.newDataEnd).toBe(o.newDataEnd);
  }
  expect(addrs.map((a) => [a | 0, res.convert(a) ?? null]), 'converter samples').toEqual(o.convertSamples);
  return o.relinked ? 'relinked' : 'not-relinked';
}

// ------------------------------------------------------------------------------------------------
// Generated objects
// ------------------------------------------------------------------------------------------------
/** Thumb filler (nops, bx lr at the end) with BL placeholders at the given offsets. */
function thumb(len: number, bls: number[] = [], words: Array<[number, number]> = []): Uint8Array {
  const b = new Uint8Array(len);
  for (let i = 0; i + 1 < len; i += 2) b.set([0xc0, 0x46], i);
  if (len >= 2) b.set([0x70, 0x47], len - 2 - (len % 2));
  for (const o of bls) b.set(THUMB_BL_PLACEHOLDER, o);
  for (const [o, w] of words) b.set(le32(w), o);
  return b;
}
const obj = (name: string, spec: BuildElf): NamedFile => ({ name, bytes: buildElf({ file: name.replace(/\.o$/, '.c'), ...spec }) });
const fnSym = (name: string, value = 1, section = '.text') => ({ name, value, type: 2, section });
const ext = (name: string) => ({ name });
const THM = 10;
const ABS = 2;

/** A function calling `callee` (BL at +4) and holding a pointer literal to `ptr` at +12. */
function caller(file: string, fn: string, callee: string, ptr: string, comments: string[] = [], extra: Partial<BuildElf> = {}): NamedFile {
  return obj(file, {
    sections: [{ name: '.text', data: thumb(16, [4], [[12, 0]]), align: 2 }, ...(extra.sections ?? [])],
    symbols: [fnSym(fn), ...(callee.startsWith('.') ? [] : [ext(callee)]), ...(ptr.startsWith('.') || ptr === callee ? [] : [ext(ptr)]), ...(extra.symbols ?? [])],
    relocs: [{ section: '.text', offset: 4, type: THM, symbol: callee }, { section: '.text', offset: 12, type: ABS, symbol: ptr }, ...(extra.relocs ?? [])],
    comments,
  });
}

/** Hook object in the SDK's shape: `hook <fn> A [B]`, the hook calls the next one through _thumb_A. */
const hook = (file: string, fn: string, at: string, end?: string): NamedFile =>
  caller(file, fn, `_thumb_${at}`, `_thumb_${at}`, [`hook ${fn} ${at}${end ? ' ' + end : ''}`]);

const replacement = (file: string, at: string, end: string): NamedFile =>
  obj(file, {
    sections: [{ name: '.text', data: thumb(40, [8]), align: 2 }],
    symbols: [fnSym(`_thumb_${at}`), ext('_thumb_08000A90')],
    relocs: [{ section: '.text', offset: 8, type: THM, symbol: '_thumb_08000A90' }],
    comments: [`code replace ${at} ${end}`, 'data append'],
  });

const SDK_TARS = ['sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map((n) => `research/sdk/${n}.tar`);
const SDK_OBJS = ['game_uptime', 'sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map((n) => `research/sdk/obj/${n}.o`);
// Fuse's objects with "code replace" commands: enemy_nemesis_fix, engine_platform_register, entity_snap_ground
// (research/fuse-data; m18/m20/m21 in 20260531, before consumable_status was inserted at m17).
const BUILTIN = ['m19', 'm21', 'm22'].map((m) => `research/fuse-data/${m}.o`);

interface Case {
  name: string;
  files: () => NamedFile[];
  expect?: Outcome;
  batchLost?: boolean;
}

const cases: Case[] = [
  // SDK samples (research/sdk), one by one and combined
  ...SDK_TARS.map((p): Case => ({ name: `sdk ${path.basename(p)}`, files: () => [read(p)] })),
  ...SDK_OBJS.map((p): Case => ({ name: `sdk ${path.basename(p)}`, files: () => [read(p)] })),
  { name: 'sdk: the four tars of fuse-patches.md 6.6', files: () => SDK_TARS.slice(0, 4).map(read), expect: 'relinked' },
  { name: 'sdk: all five tars, reversed upload order', files: () => SDK_TARS.map(read).reverse(), expect: 'relinked' },
  { name: 'sdk: all objects (no shares to drop)', files: () => SDK_OBJS.map(read), expect: 'relinked' },
  { name: 'sdk: all tars + the shared objects (share de-dup across archives and objects)', files: () => [...SDK_TARS, 'research/sdk/obj/game_uptime.o', 'research/sdk/obj/sound_play_rotate.o'].map(read), expect: 'relinked' },
  { name: 'sdk: all tars + all objects (hook objects carry no share id: collision)', files: () => [...SDK_TARS, ...SDK_OBJS].map(read), expect: 'error' },
  // Fuse's own C fixes as relink inputs (code replace + _thumb_ definitions)
  ...BUILTIN.map((p): Case => ({ name: `builtin ${path.basename(p)}`, files: () => [read(p)] })),
  { name: 'builtin m19+m21+m22', files: () => BUILTIN.map(read), expect: 'relinked' },

  // code/data append, BL + ABS32 to vanilla names, section-symbol relocation, data in .rodata.*
  {
    name: 'gen: append code and data, vanilla calls and pointers',
    expect: 'relinked',
    files: () => [obj('basic.o', {
      sections: [{ name: '.text', data: thumb(28, [4, 8], [[16, 0], [20, 0], [24, 4]]), align: 2 }, { name: '.rodata.tbl', data: le32(1, 2, 3, 4), align: 4 }, { name: '.rodata.str1.1', data: Uint8Array.of(65, 66, 67, 0, 68), align: 1 }],
      symbols: [fnSym('basic_fn'), { name: 'basic_tbl', section: '.rodata.tbl', type: 1 }, ext('_thumb_08000A90'), ext('_thumb_080458E4'), ext('_rom_080E9644'), { name: '.LC0', section: '.rodata.str1.1', bind: 'local' }],
      relocs: [
        { section: '.text', offset: 4, type: THM, symbol: '_thumb_08000A90' },
        { section: '.text', offset: 8, type: THM, symbol: '_thumb_080458E4' },
        { section: '.text', offset: 16, type: ABS, symbol: 'basic_tbl' },
        { section: '.text', offset: 20, type: ABS, symbol: '_rom_080E9644' },
        { section: '.text', offset: 24, type: ABS, symbol: '.rodata.str1.1' },
        { section: '.rodata.tbl', offset: 0, type: ABS, symbol: 'basic_fn' },
        { section: '.rodata.tbl', offset: 4, type: ABS, symbol: '.LC0' },
      ],
      comments: ['code append', 'data append'],
    })],
  },
  { name: 'gen: code insert + data insert', files: () => [caller('ins.o', 'ins_fn', '_thumb_08000A90', 'ins_data', ['code insert 080D0000', 'data insert 08300000'], { sections: [{ name: '.rodata', data: le32(7, 8), align: 4 }], symbols: [{ name: 'ins_data', section: '.rodata' }] })] },
  { name: 'gen: replace a function (_thumb_ definition)', files: () => [replacement('rep.o', '080D7910', '080D7984')] },
  { name: 'gen: replace + callers from another object', files: () => [replacement('rep.o', '080D7910', '080D7984'), caller('use.o', 'use_fn', '_thumb_080D7910', '_thumb_080D7910')] },
  { name: 'gen: data replace with a _rom_ definition', files: () => [obj('drep.o', { sections: [{ name: '.rodata', data: le32(0x11, 0x22, 0x33, 0x44), align: 4 }], symbols: [{ name: '_rom_08506580', section: '.rodata' }], comments: ['data replace 08506580 08506590'] })] },
  { name: 'gen: delete a vanilla range', files: () => [obj('del.o', { comments: ['delete 080D1000 080D1010'] })] },
  { name: 'gen: delete a referenced range (converter error)', files: () => [obj('del2.o', { comments: ['delete 080D7910 080D7984'] })] },
  { name: 'gen: delete the entry point (header branch)', files: () => [obj('del3.o', { comments: ['delete 080000C0 080000C4'] })] },
  { name: 'gen: _thumb_ defined without invalidating (overlapping mapping)', files: () => [obj('ovl.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('_thumb_080D7910')], comments: ['code insert 080D0000'] })] },
  { name: 'gen: _rom_ beyond data end moves newDataEnd', files: () => [obj('far.o', { sections: [{ name: '.rodata', data: le32(1, 2), align: 4 }], symbols: [{ name: '_rom_08700000', section: '.rodata' }], comments: ['list create far_list'] })] },
  // hooks
  { name: 'gen: hook chain of three + replacement', files: () => [hook('h1.o', 'hk_one', '080D7910', '080D7984'), hook('h2.o', 'hk_two', '080D7910'), hook('h3.o', 'hk_three', '080D7910', '080D7984'), replacement('h4rep.o', '080D7910', '080D7984')], expect: 'relinked' },
  { name: 'gen: hook chain without replacement (falls through to vanilla)', files: () => [hook('h1.o', 'hk_one', '080D7910', '080D7984'), hook('h2.o', 'hk_two', '080D7910', '080D7984'), caller('other.o', 'other_fn', '_thumb_080D7910', '_thumb_080D7910')] },
  { name: 'gen: same function first hook of two addresses', files: () => [obj('hdup.o', { sections: [{ name: '.text', data: thumb(16, [4]), align: 2 }], symbols: [fnSym('hk_dup'), ext('_thumb_080D7910')], relocs: [{ section: '.text', offset: 4, type: THM, symbol: '_thumb_080D7910' }], comments: ['hook hk_dup 080D7910 080D7984', 'hook hk_dup 080C7B54 080C7B9C'] })] },
  {
    name: 'gen: six hooked addresses, one shared first hook',
    files: () => [obj('hsix.o', {
      sections: [{ name: '.text', data: thumb(16), align: 2 }],
      symbols: [fnSym('hk_a'), fnSym('hk_b', 9)],
      comments: ['hook hk_a 080D7910 080D7984', 'hook hk_b 080C7B54 080C7B9C', 'hook hk_a 08021278 080212C8', 'hook hk_b 0806AF98 0806B04B', 'hook hk_a 080458E4', 'hook hk_b 08000A90'],
    })],
  },
  { name: 'gen: hook through a static (local) function', files: () => [obj('hloc.o', { sections: [{ name: '.text', data: thumb(16), align: 2 }], symbols: [{ name: 'hk_static', value: 1, type: 2, section: '.text', bind: 'local' }], comments: ['hook hk_static 080D7910 080D7984'] })] },
  // retargets
  {
    name: 'gen: retarget a pointer site and a BL site (+ duplicate)',
    files: () => [
      obj('rt1.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }, { name: '.rodata', data: le32(5), align: 4 }], symbols: [fnSym('rt_fn'), { name: 'rt_data', section: '.rodata' }], comments: ['retarget rt_data 080001EC', 'retarget rt_fn 080001FE'] }),
      obj('rt2.o', { comments: ['retarget _thumb_08000A90 080001FE', 'retarget _thumb_08000A90 080001F0'] }),
    ],
  },
  { name: 'gen: retarget to a missing symbol', files: () => [obj('rtm.o', { comments: ['retarget nowhere_fn 080001FE'] })] },
  // symbol lists
  {
    name: 'gen: symbol lists (create/add order, duplicates, six lists, many globals)',
    expect: 'relinked',
    files: () => [
      obj('l1.o', { sections: [{ name: '.text', data: thumb(24), align: 2 }], symbols: ['f_a', 'f_b', 'f_c', 'f_d', 'f_e', 'f_f'].map((n, i) => fnSym(n, 1 + 4 * i)), comments: ['list create L_one', 'list add L_one f_a', 'list add L_two f_b', 'list add L_one f_c', 'list add L_one f_a'] }),
      obj('l2.o', { comments: ['list add L_three f_d', 'list create L_two', 'list add L_two f_e', 'list create L_four', 'list add L_five f_f', 'list add L_six _thumb_08000A90', 'list add L_six f_a'] }),
      caller('l3.o', 'l3_fn', '_thumb_08000A90', 'L_one'),
    ],
  },
  { name: 'gen: two globals and one list (small map order)', files: () => [obj('s1.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('zeta'), fnSym('alpha', 5)], comments: ['list add Lst zeta'] })] },
  { name: 'gen: list entry that cannot be resolved', files: () => [obj('lbad.o', { comments: ['list add L_bad no_such_fn'] })] },
  // shared
  {
    name: 'gen: shared versions (higher later, lower later, equal, non-int)',
    files: () => [
      obj('sh_a.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('sh_fn_a')], comments: ['shared lib 5'] }),
      obj('sh_b.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('sh_fn_b')], comments: ['shared lib 7'] }),
      obj('sh_c.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('sh_fn_c')], comments: ['shared lib 7'] }),
      obj('sh_d.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('sh_fn_d')], comments: ['shared lib 3'] }),
      obj('sh_e.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('sh_fn_e')], comments: ['shared lib v9'] }),
      obj('sh_f.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('sh_fn_f')], comments: ['shared other 20250101'] }),
    ],
  },
  { name: 'gen: shared ids colliding on a symbol when not de-duplicated', files: () => [obj('dup1.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('same_fn')], comments: ['shared x 1'] }), obj('dup2.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('same_fn')], comments: ['shared y 1'] })] },
  // symbol resolution and errors
  { name: 'gen: weak definitions yield to a global', files: () => [obj('w1.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [{ ...fnSym('wk_fn'), bind: 'weak' }] }), obj('w2.o', { sections: [{ name: '.text', data: thumb(12), align: 2 }], symbols: [fnSym('wk_fn', 5)] }), caller('w3.o', 'w3_fn', 'wk_fn', 'wk_fn')] },
  { name: 'gen: weak symbol named like a list is ignored', files: () => [obj('wl.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [{ ...fnSym('L_w'), bind: 'weak' }], comments: ['list create L_w'] })] },
  { name: 'gen: symbol collision', files: () => [obj('c1.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('clash')] }), obj('c2.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('clash')] })] },
  { name: 'gen: symbol collision with a symbol list', files: () => [obj('cl.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('L_x')], comments: ['list create L_x'] })] },
  { name: 'gen: missing symbol', files: () => [caller('miss.o', 'miss_fn', 'not_defined_anywhere', '_rom_080E9644')] },
  { name: 'gen: static function name resolves to another object global first', files: () => [caller('st1.o', 'st1_fn', 'helper', 'helper', [], { symbols: [{ name: 'helper', value: 9, type: 2, section: '.text', bind: 'local' }] }), obj('st2.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }], symbols: [fnSym('helper')] })] },
  { name: 'gen: unimplemented relocation type', files: () => [caller('rel3.o', 'rel3_fn', '_thumb_08000A90', '_rom_080E9644', [], { relocs: [{ section: '.text', offset: 0, type: 3, symbol: 'rel3_fn' }] })] },
  { name: 'gen: unresolvable symbol beats an unknown relocation type', files: () => [caller('rel4.o', 'rel4_fn', '_thumb_08000A90', '_rom_080E9644', [], { symbols: [ext('ghost')], relocs: [{ section: '.text', offset: 0, type: 30, symbol: 'ghost' }] })] },
  { name: 'gen: global in .bss (cannot find chunk for symbol)', files: () => [obj('bss.o', { sections: [{ name: '.text', data: thumb(8), align: 2 }, { name: '.bss', type: 8, size: 16 }], symbols: [fnSym('bss_fn'), { name: 'bss_var', section: '.bss' }] })] },
  { name: 'gen: local in .bss (cannot find chunk for local symbol)', files: () => [caller('bssl.o', 'bssl_fn', '_thumb_08000A90', 'bss_local', [], { sections: [{ name: '.bss', type: 8, size: 16 }], symbols: [{ name: 'bss_local', section: '.bss', bind: 'local' }] })] },
  { name: 'gen: bad hex in a command', files: () => [obj('hex.o', { comments: ['code insert 80D0000Z'] })] },
  { name: 'gen: hex above Int range in a command', files: () => [obj('hex2.o', { comments: ['delete 080D1000 FFFFFFFF'] })] },
  // layout
  {
    name: 'gen: section alignments 1/2/4/8/16 and odd sizes',
    files: () => [obj('al.o', {
      sections: [{ name: '.text', data: thumb(6), align: 2 }, { name: '.rodata.a', data: Uint8Array.of(1, 2, 3), align: 1 }, { name: '.rodata.b', data: Uint8Array.of(4, 5, 6), align: 4 }, { name: '.rodata.c', data: Uint8Array.of(7), align: 2 }, { name: '.rodata.d', data: le32(8, 9), align: 8 }, { name: '.rodata.e', data: Uint8Array.of(1), align: 16 }, { name: '.rodata.f', data: le32(10), align: 4 }],
      symbols: [fnSym('al_fn')],
      comments: ['list create L_al'],
    })],
  },
  {
    name: 'gen: -ffunction-sections code in the data list',
    files: () => [obj('fs.o', {
      sections: [{ name: '.text', data: thumb(8, [2]), align: 2 }, { name: '.text.helper', data: thumb(8, [0]), align: 2 }],
      symbols: [fnSym('fs_main'), fnSym('fs_helper', 1, '.text.helper'), ext('_thumb_08000A90')],
      relocs: [{ section: '.text', offset: 2, type: THM, symbol: 'fs_helper' }, { section: '.text.helper', offset: 0, type: THM, symbol: '_thumb_08000A90' }],
    })],
  },
  { name: 'gen: 2 MiB of data (16 MiB image)', files: () => [obj('big.o', { sections: [{ name: '.rodata.big', data: new Uint8Array(0x200000).fill(0x5a), align: 4 }], symbols: [{ name: 'big_tbl', section: '.rodata.big' }] })], expect: 'relinked' },
  { name: 'gen: 10 MiB of data (32 MiB image)', files: () => [obj('huge.o', { sections: [{ name: '.rodata.huge', data: new Uint8Array(0xa00000).fill(0xa5), align: 4 }], symbols: [{ name: 'huge_tbl', section: '.rodata.huge' }] })], expect: 'relinked' },
  // loading
  {
    name: 'load: rejected files are logged, the rest relinks',
    files: () => {
      const wrongArch = buildElf({ file: 'x.c' });
      wrongArch[18] = 3;
      return [{ name: 'b_wrong_arch.o', bytes: wrongArch }, { name: 'c_text.txt', bytes: new Uint8Array(700) }, { name: 'a_nodata.o', bytes: buildElf({ file: 'y.c', sections: [{ name: '.data', data: le32(1) }] }) }, caller('d_ok.o', 'ok_fn', '_thumb_08000A90', '_rom_080E9644')];
    },
  },
  { name: 'load: only rejected files (nothing relinked)', files: () => [{ name: 'junk.bin', bytes: new Uint8Array(513) }], expect: 'not-relinked' },
  { name: 'load: archive without objects (relinks an empty list)', files: () => [{ name: 'src_only.tar', bytes: buildTar([{ name: 'src/a.c', data: new Uint8Array(10).fill(32) }]) }], expect: 'relinked' },
  {
    name: 'load: archive with a broken member, a prefix and a directory',
    files: () => {
      const bad = buildElf({ file: 'bad.c' });
      bad[4] = 2;
      const good = caller('good.o', 'good_fn', '_thumb_08000A90', '_rom_080E9644').bytes;
      return [{ name: 'mix.tar', bytes: buildTar([{ name: 'dir', type: '5' }, { name: 'bad.o', data: bad }, { name: 'good.o', prefix: 'obj/deep', data: good }, { name: 'x.c', data: Uint8Array.of(1) }]) }];
    },
  },
  {
    name: 'load: a file that crashes the reader drops the whole batch',
    files: () => {
      const crash = buildElf({ file: 'z.c' });
      new DataView(crash.buffer).setUint32(32, 0x100000, true); // e_shoff beyond the file: IndexOutOfBounds, not an ELF error
      return [caller('a_ok.o', 'a_fn', '_thumb_08000A90', '_rom_080E9644'), { name: 'z_crash.o', bytes: crash }];
    },
    expect: 'not-relinked',
    batchLost: true,
  },
  { name: 'load: duplicate file names keep upload order', files: () => [caller('same.o', 'first_fn', '_thumb_08000A90', '_rom_080E9644'), caller('same.o', 'second_fn', '_thumb_080458E4', '_rom_080E9644')] },
  // FUSE-RELINK-TAR-OVERFLOW: a size field near 2^31 makes t + size wrap negative. The original rejects the archive
  // ("Invalid entry size", nothing listed); the port used to take the rest of the archive as the member and relink it.
  {
    name: 'load: tar member size 17777777777 (int32 overflow, archive rejected)',
    files: () => [{ name: 'ovf.tar', bytes: buildTar([{ name: 'a.o', data: read('research/sdk/obj/game_uptime.o').bytes, sizeField: '17777777777\0' }]) }],
    expect: 'not-relinked',
  },
  {
    name: 'load: tar with an overflowing 2nd member next to sound_hook_t2.tar (only the bad archive is skipped)',
    files: () => [
      { name: 'ovf2.tar', bytes: buildTar([{ name: 'sound_hook_t2.o', data: read('research/sdk/obj/sound_hook_t2.o').bytes }, { name: 'a.o', data: read('research/sdk/obj/game_uptime.o').bytes, sizeField: '17777777000\0' }]) },
      read('research/sdk/sound_hook_t2.tar'),
    ],
    expect: 'relinked',
  },
  {
    name: 'load: tar member size 17777776000 as 2nd member, with a valid object (archive rejected, object relinked)',
    files: () => [{ name: 'ovf3.tar', bytes: buildTar([{ name: 'z.o', data: read('research/sdk/obj/game_uptime.o').bytes }, { name: 'a.o', data: read('research/sdk/obj/game_uptime.o').bytes, sizeField: '17777776000\0' }]) }, read('research/sdk/obj/sound_filter_hit.o')],
    expect: 'relinked',
  },
];

describe.skipIf(!ROM_PATH)('relink vs the original relinker (real ROM)', () => {
  let rom: Uint8Array;
  const outcomes: Record<string, Outcome> = {};
  beforeAll(() => {
    const file = new Uint8Array(fs.readFileSync(ROM_PATH!));
    rom = new Uint8Array(0x800000);
    rom.set(file.subarray(0, 0x800000)); // the page's 8 MiB normalisation
  });

  cases.forEach((c, i) => {
    it(c.name, async () => {
      const outcome = await compare(rom, c.files(), 1000 + i, c.batchLost);
      outcomes[c.name] = outcome;
      if (c.expect) expect(outcome, 'case outcome').toBe(c.expect);
    }, 300_000);
  });

  it('reproduces the latent overlap of appended data with DoubleChaos (docs/RELINK.md)', async () => {
    const res = await relink(rom.slice(), SDK_TARS.slice(0, 4).map(read));
    expect(res.newDataEnd).toBe(0x086512c4);
    expect(res.convert(0x086511e8)).toBe(res.newDataEnd);
    expect(res.convert(0x08651200)).toBe(0x086512dc);
    expect(res.imageEnd).toBe(0x086512f0); // symbol list (12 bytes) + music_ids (32 bytes)
    expect(res.imageEnd! > res.convert(0x08651200)!).toBe(true);
  });

  it('covers successes, errors and non-relinked runs', () => {
    const counts = Object.values(outcomes).reduce<Record<string, number>>((a, o) => ({ ...a, [o]: (a[o] ?? 0) + 1 }), {});
    console.log('relink outcomes:', counts, '\n' + Object.entries(outcomes).map(([k, v]) => `  ${v.padEnd(12)} ${k}`).join('\n'));
    expect(counts.relinked ?? 0).toBeGreaterThanOrEqual(15);
    expect(counts.error ?? 0).toBeGreaterThanOrEqual(8);
    expect(counts['not-relinked'] ?? 0).toBeGreaterThanOrEqual(2);
  });
});

// ------------------------------------------------------------------------------------------------
// Seeded random relink sets. Vanilla function starts (BL targets) and data object starts (pointer targets) are
// read from the ROM at run time, so inserts and hooks land on real boundaries; nothing derived is stored.
// RELINK_FUZZ=<n> runs n cases (default: tests/tier.ts, 30 in the full tier; the quick tier runs the first few and
// lists the others as skipped).
// ------------------------------------------------------------------------------------------------
describe.skipIf(!ROM_PATH)('relink vs the original relinker: random relink sets (real ROM)', () => {
  const N = SIZES.relink.random;
  const LISTED = Math.max(Number.isFinite(N) ? N : 0, FULL.relink.random);
  let rom: Uint8Array;
  let fnStarts: number[] = [];
  let dataTargets: number[] = [];
  let ptrSites: number[] = [];
  let blSites: number[] = [];
  const outcomes: Outcome[] = [];

  beforeAll(async () => {
    const file = new Uint8Array(fs.readFileSync(ROM_PATH!));
    rom = new Uint8Array(0x800000);
    rom.set(file.subarray(0, 0x800000));
    const { gameConfig } = await import('../src/engines/fuse/relink/index');
    const cfg = gameConfig();
    const dv = new DataView(rom.buffer);
    const fns = new Set<number>();
    for (const s of cfg.blSites) {
      const o = s & 0x7ffffff;
      const hi = dv.getUint16(o, true);
      const lo = dv.getUint16(o + 2, true);
      const t = (s + 4 + ((((hi << 21) | ((lo & 0x7ff) << 10)) >> 9))) | 0;
      if (t >= 0x080000c0 && t < 0x080e0330) fns.add(t);
    }
    const data = new Set<number>();
    for (const s of cfg.pointerSites) {
      const v = dv.getUint32(s & 0x7ffffff, true);
      if (v >= 0x080e0334 && v < 0x086511e8) data.add(v);
    }
    fnStarts = [...fns].sort((a, b) => a - b);
    dataTargets = [...data].sort((a, b) => a - b);
    ptrSites = [...cfg.pointerSites];
    blSites = [...cfg.blSites];
  });

  const hex8 = (n: number): string => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

  function randomSet(seed: number): NamedFile[] {
    const r = rng(seed);
    const int = (n: number): number => Math.floor(r() * n);
    const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];
    const ident = (): string => {
      const a = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_';
      let s = pick(a.split(''));
      for (let i = int(10); i >= 0; i--) s += pick((a + '0123456789').split(''));
      return s;
    };
    const hookPool = [pick(fnStarts), pick(fnStarts), pick(fnStarts)];
    const listPool = ['L_' + ident(), 'L_' + ident(), 'L_' + ident()];
    const nObj = 1 + int(5);
    const plans = Array.from({ length: nObj }, (_, k) => ({ file: `${ident()}_${k}.o`, globals: Array.from({ length: 1 + int(4) }, () => `${ident()}_${seed}_${k}`) }));
    const allGlobals = plans.flatMap((p) => p.globals);
    const files: NamedFile[] = [];
    plans.forEach((plan, k) => {
      const nFn = plan.globals.length;
      const textLen = nFn * 16;
      const sections: BuildElf['sections'] = [{ name: '.text', data: thumb(textLen), align: pick([2, 4, 2]) }];
      const symbols: NonNullable<BuildElf['symbols']> = plan.globals.map((g, i) => ({ name: g, value: 1 + i * 16, type: 2, section: '.text', bind: r() < 0.1 ? ('weak' as const) : ('global' as const) }));
      symbols.push({ name: `local_${k}`, value: 9, type: 2, section: '.text', bind: 'local' });
      const relocs: NonNullable<BuildElf['relocs']> = [];
      const comments: string[] = [];
      const externs = new Set<string>();
      const text = sections[0].data!;
      const target = (): string => {
        const c = int(4);
        if (c === 0) return `_thumb_${hex8(pick(fnStarts))}`;
        if (c === 1) return pick(allGlobals);
        if (c === 2) return `local_${k}`;
        return hookPool.length && r() < 0.5 ? `_thumb_${hex8(pick(hookPool))}` : `_thumb_${hex8(pick(fnStarts))}`;
      };
      for (let i = 0; i < nFn; i++) {
        // BL at +2 of each function, a literal pointer at +12
        text.set(THUMB_BL_PLACEHOLDER, i * 16 + 2);
        relocs.push({ section: '.text', offset: i * 16 + 2, type: THM, symbol: target() });
        const lit = int(4);
        const sym = lit === 0 ? `_rom_${hex8(pick(dataTargets))}` : lit === 1 ? pick(allGlobals) : lit === 2 ? `_thumb_${hex8(pick(fnStarts))}` : '.rodata.k' + k;
        relocs.push({ section: '.text', offset: i * 16 + 12, type: ABS, symbol: sym });
      }
      const nData = int(3);
      sections.push({ name: '.rodata.k' + k, data: le32(k, seed, 0x1234), align: 4 });
      for (let d = 0; d < nData; d++) {
        const size = 1 + int(40);
        const bytes = new Uint8Array(size).map(() => int(256));
        sections.push({ name: `.rodata.r${d}`, data: bytes, align: pick([1, 2, 4, 8]) });
        if (size >= 4 && r() < 0.5) relocs.push({ section: `.rodata.r${d}`, offset: 0, type: ABS, symbol: pick(allGlobals) });
      }
      for (const rl of relocs) {
        const s = rl.symbol as string;
        if (!s.startsWith('.') && !plan.globals.includes(s) && s !== `local_${k}`) externs.add(s);
      }
      for (const e of externs) symbols.push({ name: e });
      if (r() < 0.4) comments.push(`code insert ${hex8(pick(fnStarts))}`);
      if (r() < 0.3) comments.push(`data insert ${hex8(pick(dataTargets))}`);
      if (r() < 0.5) {
        const at = pick(hookPool);
        comments.push(`hook ${plan.globals[0]} ${hex8(at)}${r() < 0.5 ? ' ' + hex8(at + 2 + 2 * int(8)) : ''}`);
      }
      if (r() < 0.5) comments.push(`list add ${pick(listPool)} ${pick(plan.globals)}`);
      if (r() < 0.3) comments.push(`list create ${pick(listPool)}`);
      if (r() < 0.3) comments.push(`retarget ${pick(plan.globals)} ${hex8(r() < 0.5 ? pick(ptrSites) : pick(blSites))}`);
      if (r() < 0.15) comments.push(`shared lib_${seed % 3} ${int(4)}`);
      if (r() < 0.2) comments.push('code append', 'data append');
      const bytes = buildElf({ file: plan.file.replace(/\.o$/, '.c'), sections, symbols, relocs, comments });
      files.push({ name: plan.file, bytes });
    });
    // sometimes pack some of them into an archive
    if (files.length > 1 && r() < 0.4) {
      const n = 1 + int(files.length - 1);
      const packed = files.splice(0, n);
      files.push({ name: `pack_${seed}.tar`, bytes: buildTar(packed.map((f) => ({ name: 'obj/' + f.name, data: f.bytes }))) });
    }
    return files;
  }

  for (let i = 0; i < LISTED; i++) {
    itIn(i < N, it)(`random set #${i}`, async () => {
      outcomes.push(await compare(rom, randomSet(0x5eed + i), 7000 + i));
    }, 300_000);
  }

  it('random sets mostly relink', () => {
    const ok = outcomes.filter((o) => o === 'relinked').length;
    console.log(`random relink sets: ${ok} relinked, ${outcomes.length - ok} other of ${outcomes.length}`);
    expect(ok).toBeGreaterThanOrEqual(Math.floor(N / 3));
  });
});
