// Relink files added in SEVERAL uploads (drops / file selections) against Fuse's ORIGINAL Patches view on the real
// ROM (CV-1). On the page each upload is its own FileReader chain (`pe`, research/pretty/fuse.js 5608-5646): a file
// that crashes the reader drops only its own upload, earlier and later uploads stay listed and are relinked.
// The oracle below is tools/re/relink-oracle.js's UI path with one `change` event per upload (that tool uploads a
// single batch): jsdom page + the unmodified bundle (plus the scope-accessor line) -> ROM -> Patches -> "Relink
// Obj/Tar" -> uploads -> Randomize, with Randomizer.randomize (ne) wrapped to capture the relinked image and the
// RelinkRebaseConfig. Needs AOS_ROM; skipped otherwise.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadRelinkFiles, relink, relinkUploads, RelinkError, type RelinkResult } from '../src/engines/fuse/relink/index';
import { buildElf, buildTar, le32, THUMB_BL_PLACEHOLDER } from '../src/engines/fuse/relink/elf-builder';
import type { NamedFile } from '../src/engines/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ROM_PATH = process.env.AOS_ROM;

const BUNDLE = path.join(ROOT, 'research', 'fuse', 'aosrando-opt-bundle.js');
const HOOK_ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
const HOOK_REPLACEMENT = 'function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';
const STOP = '__RELINK_UPLOADS_ORACLE_STOP__';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

interface UploadsOracleResult {
  reachedRandomizer: boolean;
  relinked: boolean;
  rom: Uint8Array | null;
  convertSamples: Array<[number, number | null | { error: string }]>;
  mappings: Array<[number, number, number]> | null;
  newDataEnd: number | null;
  /** Console lines printed while each upload was read. */
  loadLogs: string[][];
  /** Console lines of the Randomize click. */
  linkLog: string[];
  /** The list after each upload. */
  listedAfter: string[][];
  error: string | null;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(pred: () => T, ms: number, what: string): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('uploads oracle: timeout waiting for ' + what);
    await sleep(2);
  }
}
// Scala.js Throwables keep their message in .wu (.tu in 20260531); plain JS errors in .message.
const errorMessage = (e: Any): string => (e && e.wu !== undefined ? String(e.wu) : e && e.message !== undefined ? String(e.message) : String(e));

let hookedBundle: string | null = null;
async function uploadsOracle(rom: Uint8Array, uploads: NamedFile[][], samples: number[]): Promise<UploadsOracleResult> {
  const timeout = 180_000;
  if (!hookedBundle) {
    const src = fs.readFileSync(BUNDLE, 'utf8');
    if (!src.includes(HOOK_ANCHOR)) throw new Error('uploads oracle: accessor anchor not found');
    hookedBundle = src.replace(HOOK_ANCHOR, HOOK_REPLACEMENT);
  }
  const { JSDOM, VirtualConsole } = require(path.join(ROOT, 'tools', 'node_modules', 'jsdom'));
  const vc = new VirtualConsole();
  const lines: string[] = [];
  vc.on('log', (...a: unknown[]) => lines.push(a.map(String).join(' ')));
  vc.on('jsdomError', () => {}); // jsdom swallows exceptions thrown in FileReader callbacks (a crashing upload)
  const dom = new JSDOM('<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>', { url: 'https://aosrando.surge.sh/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.URL.createObjectURL = () => 'blob:uploads-oracle';
  w.URL.revokeObjectURL = () => {};
  const uncaught: unknown[] = [];
  w.addEventListener('error', (ev: Any) => {
    uncaught.push(ev.error !== undefined ? ev.error : ev.message);
    ev.preventDefault();
  });
  const reads = { pending: 0 };
  const origRead = w.FileReader.prototype.readAsArrayBuffer;
  w.FileReader.prototype.readAsArrayBuffer = function (this: Any, blob: Any) {
    reads.pending++;
    this.addEventListener('loadend', () => {
      reads.pending--;
    });
    return origRead.call(this, blob);
  };
  w.eval(hookedBundle);
  const R = w.__fuseRE as (s: string) => unknown;
  const q$ = (sel: string): Any[] => Array.from(w.document.querySelectorAll(sel));
  const setFiles = (input: Any, files: NamedFile[]): void => {
    Object.defineProperty(input, 'files', { value: files.map((f) => new w.File([f.bytes], f.name)), configurable: true });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  const listed = (): string[] =>
    q$('p')
      .map((p) => p.textContent.replace(/\s+/g, ' ').trim())
      .filter((t: string) => / X$/.test(t))
      .map((t: string) => t.replace(/^[•+-]\s*/, '').replace(/\s*X$/, ''));
  try {
    const cap: Any = {};
    w.__uploadsCap = cap;
    R(`ne = (function (orig) { return function (q) { var c = window.__uploadsCap; c.called = true; c.rom = q.LF; c.rebase = q.zb; throw new Error(${JSON.stringify(STOP)}); }; })(ne)`);
    const romInput = await waitFor(() => w.document.querySelector('input[type=file]'), timeout, 'ROM input');
    setFiles(romInput, [{ name: 'rom.gba', bytes: rom }]);
    await waitFor(() => q$('button').find((b) => b.textContent === 'Randomize'), timeout, 'Randomize button');
    await waitFor(() => reads.pending === 0, timeout, 'ROM read');
    q$('a').find((a) => a.textContent === 'Patches').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await waitFor(() => w.document.querySelector('input[name=patchtype]'), timeout, 'patch format radios');
    q$('input[name=patchtype]').find((r) => r.value === 'GRA').click();
    await waitFor(() => q$('input[type=file]').length === 1, timeout, 'relink upload box');
    const loadLogs: string[][] = [];
    const listedAfter: string[][] = [];
    for (const files of uploads) {
      const n = lines.length;
      setFiles(q$('input[type=file]')[0], files);
      await sleep(0);
      await waitFor(() => reads.pending === 0, timeout, 'upload reads');
      await sleep(5);
      loadLogs.push(lines.slice(n));
      listedAfter.push(listed());
    }
    const nLink = lines.length;
    const nUncaught = uncaught.length;
    q$('button').find((b) => b.textContent === 'Randomize').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await sleep(0);
    const thrown = uncaught.slice(nUncaught).map(errorMessage).filter((m) => !m.includes(STOP));
    const res: UploadsOracleResult = {
      reachedRandomizer: !!cap.called,
      relinked: false,
      rom: null,
      convertSamples: [],
      mappings: null,
      newDataEnd: null,
      loadLogs,
      linkLog: lines.slice(nLink),
      listedAfter,
      error: thrown.length ? thrown[0]! : null,
    };
    if (cap.called) {
      const b = cap.rom.b;
      res.rom = new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      res.relinked = cap.rebase.$classData.name === 'aosrando.util.RelinkRebaseConfig';
      for (const a of samples) {
        let v: number | null | { error: string };
        try {
          const opt = cap.rebase.wB(a | 0);
          v = opt.e() ? null : opt.A() | 0;
        } catch (e) {
          v = { error: errorMessage(e) };
        }
        res.convertSamples.push([a | 0, v]);
      }
      if (res.relinked) {
        const conv = cap.rebase.Xn(); // ReplaceLink$$anon$1 (Bb): uI = newDataEnd, tI = TreeMap (root Ic)
        res.newDataEnd = conv.uI | 0;
        const out: Array<[number, number, number]> = [];
        const walk = (nd: Any): void => {
          if (!nd) return;
          walk(nd.S);
          out.push([nd.fa | 0, nd.sa.Nn | 0, nd.sa.On | 0]);
          walk(nd.U);
        };
        walk(conv.tI.Ic);
        res.mappings = out;
      }
    }
    return res;
  } finally {
    try {
      dom.window.close();
    } catch {
      /* ignore */
    }
  }
}

const sha1 = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex');
const read = (p: string): NamedFile => ({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, p))) });

function sampleAddrs(res: RelinkResult | null): number[] {
  const out = new Set<number>([0, -1, 0x080000c0, 0x080e0330, 0x080e0334, 0x086511e7, 0x086511e8, 0x08651200, 0x08700000, 0x0870f000]);
  for (const m of res?.mappings ?? []) for (const d of [-1, 0, 1, m.size - 1, m.size]) out.add((m.so + d) | 0);
  for (let a = 0x08000000; a < 0x08700000; a += 0x1fff) out.add(a);
  return [...out];
}

/** A function calling `callee` (BL at +4) with a pointer literal to `ptr` at +12. */
function caller(file: string, fn: string, callee: string, ptr: string): NamedFile {
  const text = new Uint8Array(16);
  for (let i = 0; i < 16; i += 2) text.set([0xc0, 0x46], i);
  text.set([0x70, 0x47], 14 - 2);
  text.set(THUMB_BL_PLACEHOLDER, 4);
  text.set(le32(0), 12);
  return {
    name: file,
    bytes: buildElf({
      file: file.replace(/\.o$/, '.c'),
      sections: [{ name: '.text', data: text, align: 2 }],
      symbols: [{ name: fn, value: 1, type: 2, section: '.text' }, { name: callee }, ...(ptr === callee ? [] : [{ name: ptr }])],
      relocs: [
        { section: '.text', offset: 4, type: 10, symbol: callee },
        { section: '.text', offset: 12, type: 2, symbol: ptr },
      ],
    }),
  };
}

/** e_shoff beyond the end of the file: IndexOutOfBounds while reading, not an ELF format error -> the upload dies. */
function crasher(name: string): NamedFile {
  const b = buildElf({ file: 'z.c' });
  new DataView(b.buffer).setUint32(32, 0x100000, true);
  return { name, bytes: b };
}

function wrongArch(name: string): NamedFile {
  const b = buildElf({ file: 'w.c' });
  b[18] = 3;
  return { name, bytes: b };
}

interface UploadCase {
  name: string;
  uploads: () => NamedFile[][];
  expect: 'relinked' | 'not-relinked' | 'error';
}

const cases: UploadCase[] = [
  // The verifier's repro: upload 1 = an SDK object, upload 2 = a file that crashes the reader.
  { name: 'object, then a crashing upload (only the second upload is lost)', uploads: () => [[read('research/sdk/obj/game_uptime.o')], [crasher('z_crash.o')]], expect: 'relinked' },
  { name: 'crashing upload (with a good file) first, then a tar', uploads: () => [[caller('a_ok.o', 'a_fn', '_thumb_08000A90', '_rom_080E9644'), crasher('z_crash.o')], [read('research/sdk/sound_hook_t1.tar')]], expect: 'relinked' },
  {
    name: 'rejected file, a lost upload whose earlier file prints a line, then two tars in one upload',
    uploads: () => [[{ name: 'junk.bin', bytes: new Uint8Array(513) }], [wrongArch('b_wrong_arch.o'), crasher('c_crash.o'), read('research/sdk/obj/sound_play_rotate.o')], [read('research/sdk/sound_filter_hit.tar'), read('research/sdk/sound_hook_t2.tar')]],
    expect: 'relinked',
  },
  {
    name: 'duplicate names across uploads keep upload order; the sort merges uploads',
    uploads: () => [[caller('same.o', 'first_fn', '_thumb_08000A90', '_rom_080E9644'), caller('m.o', 'm_fn', '_thumb_08000A90', '_rom_080E9644')], [caller('b.o', 'b_fn', '_thumb_080458E4', 'first_fn')], [caller('same.o', 'second_fn', '_thumb_080458E4', 'm_fn'), caller('a.o', 'a_fn', '_thumb_08000A90', 'second_fn')]],
    expect: 'relinked',
  },
  { name: 'every upload lost (nothing listed, default rebase)', uploads: () => [[crasher('x.o')], [read('research/sdk/obj/game_uptime.o'), crasher('y.o')]], expect: 'not-relinked' },
  { name: 'symbol collision across uploads (error in the click)', uploads: () => [[read('research/sdk/sound_hook_t2.tar')], [read('research/sdk/obj/sound_hook_t2.o')]], expect: 'error' },
  { name: 'archive with an overflowing size field in its own upload', uploads: () => [[{ name: 'ovf.tar', bytes: buildTar([{ name: 'a.o', data: read('research/sdk/obj/game_uptime.o').bytes, sizeField: '17777777777\0' }]) }], [read('research/sdk/obj/game_uptime.o')]], expect: 'relinked' },
];

describe.skipIf(!ROM_PATH)('relink uploads vs the original Patches view (real ROM)', () => {
  let rom: Uint8Array;
  beforeAll(() => {
    const file = new Uint8Array(fs.readFileSync(ROM_PATH!));
    rom = new Uint8Array(0x800000);
    rom.set(file.subarray(0, 0x800000));
  });

  for (const c of cases) {
    it(c.name, async () => {
      const uploads = c.uploads();
      let ours: RelinkResult | null = null;
      let ourErr: RelinkError | null = null;
      try {
        ours = await relinkUploads(rom.slice(), uploads);
      } catch (e) {
        if (!(e instanceof RelinkError)) throw e;
        ourErr = e;
      }
      const samples = sampleAddrs(ours);
      const o = await uploadsOracle(rom, uploads, samples);
      const loadLog = o.loadLogs.flat();
      if (o.error) {
        expect(c.expect).toBe('error');
        expect(ourErr?.message ?? null, 'error message').toBe(o.error);
        expect(ourErr!.log, 'click console before the error').toEqual(o.linkLog);
        expect(ourErr!.loadLog, 'console while the files were added').toEqual(loadLog);
        return;
      }
      expect(ourErr?.message ?? null, 'ours must not throw').toBeNull();
      expect(o.reachedRandomizer).toBe(true);
      const res = ours!;
      expect(res.relinked ? 'relinked' : 'not-relinked').toBe(c.expect);
      expect(res.relinked, 'relinked').toBe(o.relinked);
      expect(res.entries.map((e) => e.name), 'listed files').toEqual(o.listedAfter[o.listedAfter.length - 1]);
      expect(res.loadLog, 'console while the files were added').toEqual(loadLog);
      expect(res.log, 'click console').toEqual(o.linkLog);
      expect(sha1(res.rom), 'image handed to the randomizer').toBe(sha1(o.rom!));
      if (o.relinked) {
        expect(res.mappings.map((m) => [m.so, m.size, m.ln]), 'converter table').toEqual(o.mappings);
        expect(res.newDataEnd).toBe(o.newDataEnd);
      }
      expect(samples.map((a) => [a | 0, res.convert(a) ?? null]), 'converter samples').toEqual(o.convertSamples);

      // Per-upload view: the list after each upload is what loadRelinkFiles says that upload adds.
      const lostUploads = uploads.map((u) => loadRelinkFiles(u).lost.length > 0);
      lostUploads.forEach((lost, i) => {
        if (lost) expect(o.listedAfter[i], `upload ${i} adds nothing`).toEqual(i === 0 ? [] : o.listedAfter[i - 1]);
        if (lost) expect(res.warnings.some((w) => w.includes(`"${uploads[i]![0]!.name}"`) && w.includes('dropped')), `warning for lost upload ${i}`).toBe(true);
      });
      // A UI that refuses lost uploads when they are added and relinks the rest as one batch gets the same image.
      const accepted = uploads.filter((_, i) => !lostUploads[i]).flat();
      if (accepted.length > 0) {
        const flat = await relink(rom.slice(), accepted);
        expect(sha1(flat.rom), 'accepted uploads as one batch').toBe(sha1(o.rom!));
        expect(flat.log).toEqual(o.linkLog);
      }
    }, 300_000);
  }

  it('one batch of every file is NOT what the page does when one upload is lost (why uploads must stay separate)', async () => {
    const good = read('research/sdk/obj/game_uptime.o');
    const together = await relink(rom.slice(), [good, crasher('z_crash.o')]);
    const separate = await relinkUploads(rom.slice(), [[good], [crasher('z_crash.o')]]);
    expect(together.relinked).toBe(false);
    expect(separate.relinked).toBe(true);
    expect(separate.entries.map((e) => e.name)).toEqual(['game_uptime.o']);
  });
});
