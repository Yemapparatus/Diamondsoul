// UI-PATCH-1 / CV-6: removing a `removable` member of a relink archive in our Patches view must give the ROM that
// Fuse's own page gives after its per-member X is clicked (Update 88). Oracle: the ORIGINAL, unmodified Fuse bundle
// driving its real page in jsdom (as tools/re/fuse-headless.js engine 'ui' and tools/re/relink-oracle.js do): load
// the ROM, open Patches, choose "Relink Obj/Tar", upload the files as one batch, expand the archive with "+",
// click the member's "X", click Randomize and read the downloaded ROM. Ours: the UI reducer (the same actions the
// Patches view dispatches) -> toCombined -> generateCombined with our Fuse adapter and relinker port.
// Needs AOS_ROM; skipped otherwise. No ROM bytes are written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { appReducer, initialState, toCombined, type Action, type AppState } from '../src/app/state';
import { relinkFileInfo } from '../src/app/relinkMembers';
import { encodeFuseQuery, generateCombined, type CombinedEngines } from '../src/core';
import { createFuseEngine } from '../src/engines/fuse/index';
import { relink } from '../src/engines/fuse/relink/index';
import { buildElf, buildTar, THUMB_BL_PLACEHOLDER } from '../src/engines/fuse/relink/elf-builder';
import type { CombinedResult, NamedFile } from '../src/engines/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const ORIGINAL_BUNDLE = path.join(ROOT, 'research/fuse/aosrando-opt-bundle.js');
const PAGE_URL = 'https://aosrando.surge.sh/';
const LOG_MARKER = '---- Fuse randomizer log ----';
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(pred: () => T, what: string, ms = 180_000): Promise<NonNullable<T>> {
  const t0 = Date.now();
  for (;;) {
    const v = pred();
    if (v) return v as NonNullable<T>;
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what);
    await sleep(5);
  }
}

// ------------------------------------------------------------------------------------------------
// fixtures: code-inserting objects with and without `removable`, in a tar, plus a loose object
// ------------------------------------------------------------------------------------------------
function thumb(len: number, bls: number[] = []): Uint8Array {
  const b = new Uint8Array(len);
  for (let i = 0; i + 1 < len; i += 2) b.set([0xc0, 0x46], i);
  b.set([0x70, 0x47], len - 2);
  for (const o of bls) b.set(THUMB_BL_PLACEHOLDER, o);
  return b;
}
/** A function calling a vanilla routine (BL), inserted before vanilla code at `at`. */
const obj = (name: string, fn: string, at: string, extra: string[], len = 16): Uint8Array =>
  buildElf({
    file: name.replace(/\.o$/, '.c'),
    sections: [
      { name: '.text', data: thumb(len, [4]), align: 2 },
      { name: '.rodata', data: Uint8Array.from({ length: 12 }, (_, i) => i + fn.length), align: 4 },
    ],
    symbols: [{ name: fn, value: 1, type: 2, section: '.text' }, { name: `${fn}_data`, section: '.rodata' }, { name: '_thumb_08000A90' }],
    relocs: [{ section: '.text', offset: 4, type: 10, symbol: '_thumb_08000A90' }],
    comments: [`code insert ${at}`, 'data append', ...extra],
  });

const TAR: NamedFile = {
  name: 'mods.tar',
  bytes: buildTar([
    { name: 'mods/a_first.o', data: obj('a_first.o', 'fn_a', '080D0000', ['removable'], 24) },
    { name: 'README.txt', data: new TextEncoder().encode('not an object') },
    { name: 'mods/b_fixed.o', data: obj('b_fixed.o', 'fn_b', '080C0000', []) },
    { name: 'c_last.o', data: obj('c_last.o', 'fn_c', '080B0000', ['removable'], 40) },
  ]),
};
/** An archive whose only object is removable: removing it leaves an empty list entry (docs/RELINK.md Q16). */
const SOLO: NamedFile = { name: 'solo.tar', bytes: buildTar([{ name: 'only.o', data: obj('only.o', 'fn_o', '080D0000', ['removable'], 20) }]) };
const LOOSE: NamedFile = { name: 'zz.o', bytes: obj('zz.o', 'fn_z', '080A0000', ['removable']) };

// ------------------------------------------------------------------------------------------------
// the original page
// ------------------------------------------------------------------------------------------------
interface PageRun {
  rom: Uint8Array;
  filename: string;
  /** Console lines printed during the Randomize click. */
  console: string[];
  /** Member lines the page lists after the clicks (expanded archive; loose objects left out). */
  members: string[];
}

async function originalPage(rom: Uint8Array, query: string, files: NamedFile[], removeMembers: string[]): Promise<PageRun> {
  const { JSDOM, VirtualConsole } = require(path.join(ROOT, 'tools/node_modules/jsdom'));
  const vc = new VirtualConsole();
  const lines: string[] = [];
  vc.on('log', (...a: unknown[]) => lines.push(a.map(String).join(' ')));
  const dom = new JSDOM('<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>', {
    url: `${PAGE_URL}?${query}`,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const w = dom.window as Any;
  try {
    const blobs = new Map<string, Any>();
    let n = 0;
    w.URL.createObjectURL = (b: Any) => {
      const u = `blob:${PAGE_URL}ui-test-${++n}`;
      blobs.set(u, b);
      return u;
    };
    w.URL.revokeObjectURL = () => {};
    const uncaught: unknown[] = [];
    w.addEventListener('error', (ev: Any) => {
      uncaught.push(ev.error ?? ev.message);
      ev.preventDefault();
    });
    const reads = { pending: 0 };
    const origRead = w.FileReader.prototype.readAsArrayBuffer;
    w.FileReader.prototype.readAsArrayBuffer = function (this: Any, blob: Any) {
      reads.pending++;
      this.addEventListener('loadend', () => reads.pending--);
      return origRead.call(this, blob);
    };
    w.eval(fs.readFileSync(ORIGINAL_BUNDLE, 'utf8')); // unmodified
    const $ = (sel: string): Any[] => Array.from(w.document.querySelectorAll(sel));
    const click = (el: Any) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const setFiles = (input: Any, list: NamedFile[]) => {
      Object.defineProperty(input, 'files', { value: list.map((f) => new w.File([f.bytes], f.name)), configurable: true });
      input.dispatchEvent(new w.Event('change', { bubbles: true }));
    };
    const settle = async () => {
      await sleep(0);
      await waitFor(() => reads.pending === 0, 'file reads');
      await sleep(0);
    };

    setFiles(await waitFor(() => w.document.querySelector('input[type=file]'), 'ROM input'), [{ name: 'rom.gba', bytes: rom }]);
    await waitFor(() => $('button').find((b) => b.textContent === 'Randomize'), 'Randomize button');
    await settle();
    click($('a').find((a) => a.textContent === 'Patches'));
    await waitFor(() => w.document.querySelector('input[name=patchtype]'), 'patch format radios');
    $('input[name=patchtype]').find((r) => r.value === 'GRA').click();
    await waitFor(() => /Drag here/.test(w.document.body.textContent) && $('input[type=file]').length === 1, 'relink upload box');
    setFiles($('input[type=file]')[0], files);
    await settle();
    // Expand the archive ("+"), then click the X of each member to remove.
    click(await waitFor(() => $('a').find((a) => a.textContent === '+'), 'archive "+" link'));
    await sleep(0);
    const memberLine = (p: Any) => p.textContent.replace(/\s+/g, ' ').trim();
    for (const name of removeMembers) {
      const p = await waitFor(() => $('p').find((x) => memberLine(x).startsWith(`• ${name}`)), `member line ${name}`);
      const x = Array.from(p.querySelectorAll('a') as ArrayLike<Any>).find((a) => a.textContent === 'X');
      if (!x) throw new Error(`the page shows no X for member ${name}`);
      click(x);
      await sleep(0);
    }
    // Bullet lines: archive members, but also loose objects (" •  name X" as a top-level entry).
    const topLevel = new Set(files.map((f) => f.name));
    const members = $('p')
      .map(memberLine)
      .filter((t: string) => t.startsWith('•') && !topLevel.has(t.replace(/^• /, '').replace(/ X$/, '')));
    const start = lines.length;
    const nErr = uncaught.length;
    click($('button').find((b) => b.textContent === 'Randomize'));
    if (uncaught.length > nErr) throw new Error(`the original page threw: ${String((uncaught[nErr] as Any)?.message ?? uncaught[nErr])}`);
    const a = await waitFor(() => $('a').find((x) => x.hasAttribute('download')), 'download link');
    const blob = blobs.get(a.getAttribute('href'));
    const out: Uint8Array = await new Promise((resolve, reject) => {
      const fr = new w.FileReader();
      fr.onload = () => resolve(new Uint8Array(fr.result.slice(0)));
      fr.onerror = () => reject(fr.error);
      fr.readAsArrayBuffer(blob);
    });
    return { rom: out, filename: a.getAttribute('download'), console: lines.slice(start), members };
  } finally {
    try {
      w.close();
    } catch {
      /* ignore */
    }
  }
}

// ------------------------------------------------------------------------------------------------
// ours, through the UI reducer
// ------------------------------------------------------------------------------------------------
function uiState(seed: number, removeMembers: string[], files: NamedFile[] = [TAR, LOOSE]): AppState {
  let s = initialState();
  const act = (a: Action) => (s = appReducer(s, a));
  act({ type: 'applyPreset', id: 'fuse:Normal' }); // Fuse defaults, QoL off (relink objects exclude the QoL patch)
  act({ type: 'setSeed', seed });
  act({ type: 'setPatchFormat', format: 'relink' });
  act({ type: 'addPatchFiles', slot: 'relink', files });
  const info = relinkFileInfo(files[0]!);
  if (info.kind !== 'archive') throw new Error('fixture is not listed as an archive');
  for (const name of removeMembers) act({ type: 'setRelinkMemberRemoved', index: 0, member: info.members.find((m) => m.name === name)!.index, removed: true });
  return s;
}

function fuseLinesOf(spoiler: string): string[] {
  const lines = spoiler.split('\n');
  return lines.slice(lines.indexOf(LOG_MARKER) + 1, -1);
}

describe.skipIf(!HAVE_ROM)('relink archive member removal vs Fuse\'s own page (real ROM)', () => {
  let rom: Uint8Array;
  let engines: CombinedEngines;
  const ours = new Map<string, CombinedResult>();

  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
    engines = {
      fuse: await createFuseEngine({ bundleText, relink }),
      qol: {
        patch() {
          throw new Error('QoL is off in these runs');
        },
      },
    };
  });

  async function oursFor(seed: number, removeMembers: string[]): Promise<CombinedResult> {
    const key = `${seed}:${removeMembers.join(',')}`;
    if (!ours.has(key)) {
      const s = toCombined(uiState(seed, removeMembers));
      expect(s.qol).toBeNull();
      expect(s.patches.mode).toBe('relink');
      ours.set(key, await generateCombined(rom, s, engines));
    }
    return ours.get(key)!;
  }

  const cases: Array<{ seed: number; remove: string[] }> = [
    { seed: 7, remove: ['a_first.o'] },
    { seed: -3, remove: ['c_last.o'] },
    { seed: 2026, remove: ['a_first.o', 'c_last.o'] },
  ];

  for (const c of cases) {
    it(`seed ${c.seed}, X on ${c.remove.join(' + ')}: same ROM, file name and console lines as the original page`, async () => {
      const mine = await oursFor(c.seed, c.remove);
      // Not vacuous: the removal changes the output.
      const untouched = await oursFor(c.seed, []);
      expect(sha1(mine.rom)).not.toBe(sha1(untouched.rom));

      const page = await originalPage(rom, encodeFuseQuery(toCombined(uiState(c.seed, [])).fuse), [TAR, LOOSE], c.remove);
      // The page lists the members we list, minus the removed ones.
      expect(page.members.map((t) => t.replace(/^• /, '').replace(/ X$/, ''))).toEqual(
        ['a_first.o', 'b_fixed.o', 'c_last.o'].filter((m) => !c.remove.includes(m)),
      );
      expect(sha1(mine.rom), 'ROM').toBe(sha1(page.rom));
      expect(Buffer.from(mine.rom).equals(Buffer.from(page.rom))).toBe(true);
      expect(mine.filename).toBe(page.filename);
      expect(fuseLinesOf(mine.spoiler), 'Fuse console lines').toEqual(page.console);
    });
  }

  it('the only member of an archive removed: the page links an empty entry, and so do we', async () => {
    const s = toCombined(uiState(11, ['only.o'], [SOLO]));
    const mine = await generateCombined(rom, s, engines);
    const untouched = await generateCombined(rom, toCombined(uiState(11, [], [SOLO])), engines);
    expect(sha1(mine.rom)).not.toBe(sha1(untouched.rom));
    const page = await originalPage(rom, encodeFuseQuery(s.fuse), [SOLO], ['only.o']);
    expect(page.members).toEqual([]);
    expect(Buffer.from(mine.rom).equals(Buffer.from(page.rom)), 'ROM').toBe(true);
    expect(fuseLinesOf(mine.spoiler), 'Fuse console lines').toEqual(page.console);
  });

  it('without removals our output equals the page with nothing removed (control)', async () => {
    const mine = await oursFor(7, []);
    const page = await originalPage(rom, encodeFuseQuery(toCombined(uiState(7, [])).fuse), [TAR, LOOSE], []);
    expect(page.members).toEqual(['• a_first.o X', '• b_fixed.o', '• c_last.o X']);
    expect(sha1(mine.rom)).toBe(sha1(page.rom));
  });
});
