// Throwaway verifier (code-verifier): relink files added in TWO uploads, one of which crashes the page's reader.
// Original page: only the crashing batch is lost, the first batch stays listed and is relinked.
// Our app: state.relinkObjects accumulates both uploads and the pipeline passes them to relink() as ONE batch.
// usage: AOS_ROM=... npx vite-node tools/verify/code-verifier/relink-batches.ts
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { buildElf } from '../../../src/engines/fuse/relink/elf-builder';
import { relink } from '../../../src/engines/fuse/relink/index';
import { normalizeFuseRom } from '../../../src/engines/fuse/checksum';
import { appReducer, initialState, patchesOf } from '../../../src/app/state';

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const ROOT = process.cwd();
const { JSDOM, VirtualConsole } = require(path.join(ROOT, 'tools/node_modules/jsdom'));
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(pred: () => T, ms: number, what: string): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout ' + what);
    await sleep(2);
  }
}
const HOOK_ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
const HOOK_REPLACEMENT = 'function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';

async function originalTwoBatches(rom: Uint8Array, batches: Array<Array<{ name: string; data: Uint8Array }>>) {
  const vc = new VirtualConsole();
  const lines: string[] = [];
  vc.on('log', (...a: unknown[]) => lines.push(a.map(String).join(' ')));
  vc.on('jsdomError', () => {});
  const dom = new JSDOM('<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>', { url: 'https://aosrando.surge.sh/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.URL.createObjectURL = () => 'blob:x';
  w.URL.revokeObjectURL = () => {};
  w.addEventListener('error', (ev: Any) => ev.preventDefault());
  const reads = { pending: 0 };
  const orig = w.FileReader.prototype.readAsArrayBuffer;
  w.FileReader.prototype.readAsArrayBuffer = function (this: Any, blob: Any) {
    reads.pending++;
    this.addEventListener('loadend', () => { reads.pending--; });
    return orig.call(this, blob);
  };
  w.eval(fs.readFileSync(path.join(ROOT, 'research/fuse/aosrando-opt-bundle.js'), 'utf8').replace(HOOK_ANCHOR, HOOK_REPLACEMENT));
  const cap: Any = {};
  w.__cap = cap;
  // Randomizer.randomize is ne in 20260913 (Zt is now the Randomizer class); its ROM and rebase fields are LF and zb.
  w.__fuseRE(`ne = (function (orig) { return function (q) { var c = window.__cap; c.called = true; c.rom = q.LF; c.rebase = q.zb; throw new Error('STOP'); }; })(ne)`);
  const q$ = (sel: string) => Array.from(w.document.querySelectorAll(sel)) as Any[];
  const setFiles = (input: Any, files: Array<{ name: string; data: Uint8Array }>) => {
    Object.defineProperty(input, 'files', { value: files.map((f) => new w.File([f.data], f.name)), configurable: true });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  try {
    const romInput = await waitFor(() => w.document.querySelector('input[type=file]'), 60000, 'rom input');
    setFiles(romInput, [{ name: 'rom.gba', data: rom }]);
    await waitFor(() => q$('button').find((b) => b.textContent === 'Randomize'), 60000, 'randomize');
    await waitFor(() => reads.pending === 0, 60000, 'rom read');
    q$('a').find((a) => a.textContent === 'Patches').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await waitFor(() => w.document.querySelector('input[name=patchtype]'), 60000, 'radios');
    q$('input[name=patchtype]').find((r) => r.value === 'GRA').click();
    await waitFor(() => q$('input[type=file]').length === 1, 60000, 'relink box');
    for (const b of batches) {
      setFiles(q$('input[type=file]')[0], b);
      await sleep(0);
      await waitFor(() => reads.pending === 0, 60000, 'patch reads');
      await sleep(5);
    }
    const listed = q$('p').map((p) => p.textContent.replace(/\s+/g, ' ').trim()).filter((t: string) => / X$/.test(t));
    q$('button').find((b) => b.textContent === 'Randomize').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await sleep(0);
    const b = cap.rom?.b;
    return {
      listed,
      reached: !!cap.called,
      relinked: cap.rebase?.$classData?.name === 'aosrando.util.RelinkRebaseConfig',
      sha1: b ? sha1(new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))) : null,
    };
  } finally {
    dom.window.close();
  }
}

async function main() {
  const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
  const good = { name: 'game_uptime.o', bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk/obj/game_uptime.o'))) };
  const crash = buildElf({ file: 'z.c' });
  new DataView(crash.buffer).setUint32(32, 0x100000, true); // e_shoff beyond the file
  const bad = { name: 'z_crash.o', bytes: crash };

  // Our app: two separate uploads into the UI state, then what the pipeline hands to the relinker.
  let s = initialState('', false);
  s = appReducer(s, { type: 'setQolEnabled', enabled: false });
  s = appReducer(s, { type: 'addPatchFiles', slot: 'relink', files: [good] });
  s = appReducer(s, { type: 'addPatchFiles', slot: 'relink', files: [bad] });
  const p = patchesOf(s);
  const objs = p.mode === 'relink' ? p.objects : [];
  const oursBoth = await relink(normalizeFuseRom(rom), objs);
  const oursGoodOnly = await relink(normalizeFuseRom(rom), [good]);
  console.log('ours (app state, 2 uploads):', { files: objs.map((f) => f.name), relinked: oursBoth.relinked, warnings: oursBoth.warnings, sha1: sha1(oursBoth.rom) });
  console.log('ours (good file alone):', { relinked: oursGoodOnly.relinked, sha1: sha1(oursGoodOnly.rom) });
  const o = await originalTwoBatches(rom, [[{ name: good.name, data: good.bytes }], [{ name: bad.name, data: bad.bytes }]]);
  console.log('original page (2 uploads):', o);
  console.log('ROM given to the randomizer identical?', o.sha1 === sha1(oursBoth.rom));
  process.exit(0);
}
void main();
