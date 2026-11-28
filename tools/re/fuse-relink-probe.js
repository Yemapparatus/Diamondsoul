#!/usr/bin/env node
'use strict';
/*
 * fuse-relink-probe.js - run Fuse's own re-linker (the "Relink Obj/Tar" patch mode) on a synthetic,
 * relink-consistent ROM and report what it does: chunk mapping log, resolved symbols, output ROM size,
 * where vanilla code/data and the free space beyond 0x086511E8 end up, and how the randomizer's
 * RelinkRebaseConfig translates Fuse's fixed free-space addresses.
 *
 * Runs the ORIGINAL bundle in jsdom (React UI driven like a user: load ROM -> Patches view -> format
 * "Relink Obj/Tar" -> add files -> click Randomize). One accessor line is injected into webpack
 * module 3 (same hook as fuse-headless.js) so that Randomizer.randomize (ne in page version 20260913)
 * can be wrapped: the wrapper records its input (the relinked ROM, n.LF) and the rebase config (n.zb),
 * then throws a sentinel so the randomizer itself does not run (it cannot work on synthetic data anyway).
 *
 * [DEBUG-SYNTH] The synthetic ROM is NOT a game ROM. To let the relinker run, it is made
 * self-consistent with Fuse's relocation tables:
 *   - word @0x08000000 = 0xEA00002E (ARM "b 0x080000C0", the GBA header entry branch)
 *   - every pointer location in addrlist-b (research/fuse-data/addrlist-b.txt = webpack m25; m24 in
 *     20260531) holds a pointer to itself, every BL site in addrlist-a (m24; m23 in 20260531) holds "bl <itself>",
 *   - the single ARM branch site 0x080E0330 holds "b <itself>" (0xEAFFFFFE).
 *
 * Usage: node tools/re/fuse-relink-probe.js <obj.o|archive.tar> [...more] [--json out.json] [--peek 80001EC,80001FE]
 *        (--peek: print the word / decoded BL target at those addresses of the relinked ROM)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const BUNDLE = path.join(ROOT, 'research', 'fuse', 'aosrando-opt-bundle.js');
const NM = path.join(ROOT, 'tools', 'node_modules');
const HOOK_ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
const HOOK_REPLACEMENT = 'function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';
const PAGE_URL = 'https://aosrando.surge.sh/';
const hex = (v) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');

function readList(name) {
  return fs.readFileSync(path.join(ROOT, 'research', 'fuse-data', name), 'utf8').split(/\r?\n/).filter(Boolean).map((x) => parseInt(x, 16));
}

function synthRelinkRom() {
  const b = new Uint8Array(0x800000);
  let x = 0x12345678;
  for (let i = 0; i < b.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x & 0xff; }
  const w32 = (o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
  const w16 = (o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; };
  for (const a of readList('addrlist-b.txt')) w32(a - 0x08000000, a);
  for (const a of readList('addrlist-a.txt')) { w16(a - 0x08000000, 0xF7FF); w16(a - 0x08000000 + 2, 0xFFFE); }
  w32(0x0E0330, 0xEAFFFFFE);
  w32(0, 0xEA00002E);
  return b;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, ms, what) { const t0 = Date.now(); for (;;) { const v = pred(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what); await sleep(5); } }

async function probe(files, { timeoutMs = 120000, peek = [] } = {}) {
  const { JSDOM, VirtualConsole } = require(path.join(NM, 'jsdom'));
  const vc = new VirtualConsole();
  const lines = [];
  for (const lvl of ['log', 'info', 'warn', 'error']) vc.on(lvl, (...a) => lines.push(a.map(String).join(' ')));
  const dom = new JSDOM('<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>', { url: PAGE_URL, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
  const uncaught = [];
  w.addEventListener('error', (ev) => { uncaught.push(ev.error); ev.preventDefault(); });
  let pending = 0;
  const orig = w.FileReader.prototype.readAsArrayBuffer;
  w.FileReader.prototype.readAsArrayBuffer = function (blob) { pending++; this.addEventListener('loadend', () => { pending--; }); return orig.call(this, blob); };
  w.eval(fs.readFileSync(BUNDLE, 'utf8').replace(HOOK_ANCHOR, HOOK_REPLACEMENT));
  const R = w.__fuseRE;
  const cap = {};
  w.__cap = cap;
  R(`ne = (function (orig) { return function (q) { window.__cap.rom = q.LF; window.__cap.rebase = q.zb; window.__cap.cls = q.zb.$classData.name; throw new Error('__PROBE_STOP__'); }; })(ne)`);
  const q = (sel) => Array.from(w.document.querySelectorAll(sel));
  const setFiles = (input, fl) => { Object.defineProperty(input, 'files', { value: fl.map((f) => new w.File([f.data], f.name)), configurable: true }); input.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const input = await waitFor(() => w.document.querySelector('input[type=file]'), timeoutMs, 'rom input');
  setFiles(input, [{ name: 'rom.gba', data: synthRelinkRom() }]);
  await waitFor(() => q('button').find((b) => b.textContent === 'Randomize'), timeoutMs, 'Randomize');
  await waitFor(() => pending === 0, timeoutMs, 'rom read');
  q('a').find((a) => a.textContent === 'Patches').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => w.document.querySelector('input[name=patchtype]'), timeoutMs, 'patch radios');
  q('input[name=patchtype]').find((r) => r.value === 'GRA').click();
  await waitFor(() => q('input[type=file]').length === 1, timeoutMs, 'relink box');
  const nBefore = lines.length;
  setFiles(q('input[type=file]')[0], files);
  await sleep(0); await waitFor(() => pending === 0, timeoutMs, 'patch read');
  const loadLog = lines.slice(nBefore);
  const listed = q('p').map((p) => p.textContent.replace(/\s+/g, ' ').trim()).filter((t) => /X$/.test(t));
  const n2 = lines.length;
  q('button').find((b) => b.textContent === 'Randomize').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await sleep(50);
  const res = { listedInUi: listed, loadLog, linkLog: lines.slice(n2), uncaught: uncaught.map((e) => String(e && (e.wu || e.message) || e)) };
  if (cap.rom) {
    const r = cap.rom.b;
    res.relinkedRomSize = r.length;
    res.rebaseClass = cap.cls;
    const tr = {};
    for (const a of [0x080000C0, 0x080D7910, 0x080D7984, 0x080E0334, 0x0827CD38, 0x086511E8, 0x08651200, 0x08700000, 0x0870F000, 0x087AC000]) {
      try { const o = cap.rebase.wB(a); tr[hex(a)] = o.e() ? 'None (deleted)' : hex(o.A()); } catch (e) { tr[hex(a)] = 'error: ' + (e.wu || e.message); }
    }
    res.rebase = tr;
    // decode the redirect / replaced function head at its new location
    res.peek = {};
    for (const a of peek) {
      const o = a - 0x08000000; const w = ((r[o] & 255) | ((r[o + 1] & 255) << 8) | ((r[o + 2] & 255) << 16) | ((r[o + 3] & 255) << 24)) >>> 0;
      const h1 = w & 0xFFFF, h2 = w >>> 16;
      const bl = (h1 & 0xF800) === 0xF000 && (h2 & 0xF800) === 0xF800 ? hex((a + 4 + ((((h1 & 0x7FF) << 21) >> 9) | ((h2 & 0x7FF) << 1))) >>> 0) : null;
      res.peek[hex(a)] = { word: hex(w), blTarget: bl };
    }
    res.header = hex((r[0] & 255) | ((r[1] & 255) << 8) | ((r[2] & 255) << 16) | ((r[3] & 255) << 24));
  }
  dom.window.close();
  return res;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
  const peek = args.includes('--peek') ? args[args.indexOf('--peek') + 1].split(',').map((x) => parseInt(x, 16)) : [];
  const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--json' && args[i - 1] !== '--peek').map((f) => ({ name: path.basename(f), data: new Uint8Array(fs.readFileSync(f)) }));
  probe(files, { peek }).then((r) => {
    if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(r, null, 1));
    console.log(JSON.stringify({ ...r, linkLog: r.linkLog.slice(0, 80), linkLogLines: r.linkLog.length }, null, 1));
  }, (e) => { console.error(e.stack || e); process.exit(1); });
}

module.exports = { probe, synthRelinkRom };
