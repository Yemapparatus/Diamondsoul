#!/usr/bin/env node
'use strict';
/*
 * relink-oracle.js - runs Fuse's ORIGINAL relinker ("Relink Obj/Tar", armthumb.elf32.ReplaceLink, an inline
 * closure of the Randomize click handler, pretty/fuse.js 6426-6957) on a real ROM and returns what it produced:
 * the relinked image handed to the randomizer, the address converter (ReplaceLink$$anon$1) and the console log.
 *
 * How (same UI path as tools/re/fuse-headless.js engine 'ui'):
 *   jsdom page + the original bundle -> load the ROM through the file <input> -> "Patches" -> format "GRA"
 *   (Relink Obj/Tar) -> set the files on the relink <input> (one batch, like a multi-select) -> click Randomize.
 * The only change to the bundle is the one-line scope accessor of fuse-headless.js (window.__fuseRE = s => eval(s)
 * at the top of webpack module 3). Through it Randomizer.randomize (ne) is wrapped: the wrapper records its
 * argument (Randomizer Zt: LF = ROM, zb = rebase config) and throws a sentinel, so the randomizer itself does not
 * run (unless passThrough is set). The relinker, the share de-dup, the file loading and sorting all run unmodified.
 * Every minified name in this file belongs to the 20260913 bundle (https://aosrando.surge.sh/beta/).
 *
 * API:
 *   const o = require('./tools/re/relink-oracle.js');
 *   const r = await o.relinkOracle({ rom, files: [{ name, data }], samples: [addr, ...] });
 *   -> { reachedRandomizer, relinked, rebaseClass, rom: Uint8Array|null, convertSamples: [[addr, value|null]],
 *        mappings: [[so, size, ln]] (the converter's TreeMap, in order), newDataEnd,
 *        loadLog, linkLog, log (= loadLog ++ linkLog), listed, error: null|{cls, message}, loadErrors: [...] }
 *   rom = what ne received: the relinked image, or the normalised 8 MiB input when nothing was relinked.
 *   convertSamples use rebase.wB (Option-returning converter; null = None). error = uncaught exception of the
 *   Randomize click (the relinker threw). loadErrors = uncaught exceptions while the files were read, as far as
 *   jsdom reports them: jsdom 24 SWALLOWS exceptions thrown in FileReader callbacks (EventTarget-impl.js, no owner
 *   document), so a file that crashes the page's reader is only visible through its effect (listed = [], the
 *   batch never reaches the list, nothing is relinked) - exactly what a browser user would see.
 *
 *   const s = await o.internals();   // original classes through the scope accessor (no ROM, no UI clicks)
 *   s.symbolMapOrder(globals, lists)  -> key order of (mutable D ++ lists).toMap, built like pretty 6806-6847
 *   s.mutableHashMapOrder(keys)       -> iteration order of a scala.collection.mutable.HashMap after puts
 *   s.intMapOrder(keys)               -> iteration order of an immutable Map[Int, _] built by updated()
 *   s.parseElf(name, bytes)           -> armthumb.elf32.Elf32 (jC) as plain data, or { error: {cls, message} }
 *   s.parseTar(bytes)                 -> armthumb.elf32.TarArchive (nc) members [{name, data}], or { error }
 *   s.close()
 *
 * CLI: node tools/re/relink-oracle.js <rom.gba> <obj.o|archive.tar>... [--json out.json] [--samples 80001EC,...]
 *      (writes no ROM bytes anywhere; prints the log, the rebase summary and the output sha1)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const BUNDLE = path.join(ROOT, 'research', 'fuse', 'aosrando-opt-bundle.js');
const NM = path.join(ROOT, 'tools', 'node_modules');
const HOOK_ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
const HOOK_REPLACEMENT = 'function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';
const PAGE_URL = 'https://aosrando.surge.sh/';
const ROM_SIZE = 0x800000;
const STOP = '__RELINK_ORACLE_STOP__';

let bundleText = null;
function hookedBundle() {
  if (!bundleText) {
    const src = fs.readFileSync(BUNDLE, 'utf8');
    if (!src.includes(HOOK_ANCHOR)) throw new Error('relink-oracle: accessor anchor not found in bundle');
    bundleText = src.replace(HOOK_ANCHOR, HOOK_REPLACEMENT);
  }
  return bundleText;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, ms, what) {
  const t0 = Date.now();
  for (;;) {
    const v = pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('relink-oracle: timeout waiting for ' + what);
    await sleep(2);
  }
}

function describeError(e) {
  if (e === null || e === undefined) return { cls: String(e), message: String(e) };
  const cls = (e.$classData && e.$classData.name) || (e.constructor && e.constructor.name) || typeof e;
  // Scala.js Throwables keep their message in .wu (getMessage; .tu in 20260531); plain JS errors in .message.
  const message = e.wu !== undefined ? (e.wu === null ? null : String(e.wu)) : e.message !== undefined ? String(e.message) : String(e);
  return { cls, message };
}

function newPage() {
  const { JSDOM, VirtualConsole } = require(path.join(NM, 'jsdom'));
  const vc = new VirtualConsole();
  const lines = [];
  // Scala.js println -> console.log; jsdom also routes uncaught errors to console.error (not println).
  vc.on('log', (...a) => lines.push(a.map(String).join(' ')));
  // Other uncaught exceptions jsdom reports (e.detail is the thrown value).
  const jsdomErrors = [];
  vc.on('jsdomError', (e) => jsdomErrors.push(e && e.detail !== undefined ? e.detail : e));
  const dom = new JSDOM('<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>',
    { url: PAGE_URL, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.URL.createObjectURL = () => 'blob:relink-oracle';
  w.URL.revokeObjectURL = () => {};
  const uncaught = [];
  w.addEventListener('error', (ev) => { uncaught.push(ev.error !== undefined ? ev.error : ev.message); ev.preventDefault(); });
  const reads = { pending: 0 };
  const orig = w.FileReader.prototype.readAsArrayBuffer;
  w.FileReader.prototype.readAsArrayBuffer = function (blob) {
    reads.pending++;
    this.addEventListener('loadend', () => { reads.pending--; });
    return orig.call(this, blob);
  };
  w.eval(hookedBundle());
  return { dom, w, R: w.__fuseRE, lines, uncaught, jsdomErrors, reads };
}

const q$ = (w, sel) => Array.from(w.document.querySelectorAll(sel));
function setFiles(w, input, files) {
  Object.defineProperty(input, 'files', { value: files.map((f) => new w.File([f.data], f.name)), configurable: true });
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
}

/**
 * @param {object} o
 * @param {Uint8Array} o.rom          ROM file bytes (the page normalises to 8 MiB like a file load)
 * @param {{name:string,data:Uint8Array}[]} o.files  relink objects / archives, uploaded as one batch
 * @param {number[]} [o.samples]      addresses to push through the converter (rebase.wB)
 * @param {boolean} [o.passThrough]   let the randomizer run after capturing (default false: stop at ne)
 */
async function relinkOracle(o) {
  const timeoutMs = o.timeoutMs || 180000;
  const P = newPage();
  const { w, R } = P;
  try {
    const cap = {};
    w.__relinkCap = cap;
    R(`ne = (function (orig) { return function (q) {
      var c = window.__relinkCap; c.called = true; c.rom = q.LF; c.rebase = q.zb;
      if (!c.passThrough) throw new Error(${JSON.stringify(STOP)});
      return orig(q);
    }; })(ne)`);
    cap.passThrough = !!o.passThrough;
    const romInput = await waitFor(() => w.document.querySelector('input[type=file]'), timeoutMs, 'ROM input');
    setFiles(w, romInput, [{ name: 'rom.gba', data: o.rom }]);
    await waitFor(() => q$(w, 'button').find((b) => b.textContent === 'Randomize'), timeoutMs, 'Randomize button');
    await waitFor(() => P.reads.pending === 0, timeoutMs, 'ROM read');
    q$(w, 'a').find((a) => a.textContent === 'Patches').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await waitFor(() => w.document.querySelector('input[name=patchtype]'), timeoutMs, 'patch format radios');
    q$(w, 'input[name=patchtype]').find((r) => r.value === 'GRA').click();
    await waitFor(() => q$(w, 'input[type=file]').length === 1, timeoutMs, 'relink upload box');
    const nLoad = P.lines.length;
    const nUncaughtLoad = P.uncaught.length;
    const nJsdomLoad = P.jsdomErrors.length;
    if (o.files.length) {
      setFiles(w, q$(w, 'input[type=file]')[0], o.files);
      await sleep(0);
      await waitFor(() => P.reads.pending === 0, timeoutMs, 'patch reads');
      await sleep(0);
    }
    const loadLog = P.lines.slice(nLoad);
    const loadErrors = P.uncaught.slice(nUncaughtLoad).concat(P.jsdomErrors.slice(nJsdomLoad)).map(describeError);
    const listed = q$(w, 'p').map((p) => p.textContent.replace(/\s+/g, ' ').trim()).filter((t) => / X$/.test(t));
    const nLink = P.lines.length;
    const nUncaught = P.uncaught.length;
    q$(w, 'button').find((b) => b.textContent === 'Randomize').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await sleep(0);
    const linkLog = P.lines.slice(nLink);
    const thrown = P.uncaught.slice(nUncaught).map(describeError).filter((e) => !(e.message || '').includes(STOP));
    const res = {
      reachedRandomizer: !!cap.called,
      relinked: false,
      rebaseClass: null,
      rom: null,
      convertSamples: [],
      mappings: null,
      newDataEnd: null,
      loadLog,
      linkLog,
      log: loadLog.concat(linkLog),
      listed,
      error: thrown.length ? thrown[0] : null,
      loadErrors,
    };
    if (cap.called) {
      const b = cap.rom.b;
      res.rom = new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      res.rebaseClass = cap.rebase.$classData.name;
      res.relinked = res.rebaseClass === 'aosrando.util.RelinkRebaseConfig';
      for (const a of o.samples || []) {
        let v;
        try { const opt = cap.rebase.wB(a | 0); v = opt.e() ? null : opt.A() | 0; } catch (e) { v = { error: describeError(e) }; }
        res.convertSamples.push([a | 0, v]);
      }
      if (res.relinked) {
        const conv = cap.rebase.Xn(); // ReplaceLink$$anon$1: Sw config, sI NullAddrConverter, uI newDataEnd, tI TreeMap
        res.newDataEnd = conv.uI | 0;
        const out = [];
        (function walk(nd) { if (!nd) return; walk(nd.S); out.push([nd.fa | 0, nd.sa.Nn | 0, nd.sa.On | 0]); walk(nd.U); })(conv.tI.Ic);
        res.mappings = out;
      }
    }
    return res;
  } finally {
    try { P.dom.window.close(); } catch (_) { /* ignore */ }
  }
}

/** Original classes of the bundle, driven through the scope accessor (no ROM, no UI clicks). */
async function internals() {
  const P = newPage();
  const { R } = P;
  // Same constructs as the relinker: D = mutable.Map (mI().bc()), puts with D.ia(tuple) (6814/6818), symbol-list
  // map = zipWithIndex-collect(...).toMap (6806), then D.ck(..).ts(lists.ck(..)).Ug() (6823-6847) iterated in order.
  const symbolMapOrder = R(`(function (globals, lists) {
    var D = mI().bc();
    for (var i = 0; i < globals.length; i++) D.ia(kH(new _H, globals[i], i));
    var v = MT(SG());
    for (var j = 0; j < lists.length; j++) v = v.aa(kH(new _H, lists[j], j));
    var p = v.Ug();
    var m = D.ck(new VS(function (n) { return kH(new _H, n.y(), n.D()); })).ts(p.ck(new VS(function (n) { return kH(new _H, n.y(), 1000 + n.K()); })));
    m = m.Ug();
    var out = [];
    for (var it = m.o(); it.j();) out.push(it.i().y());
    return out;
  })`);
  const mutableHashMapOrder = R(`(function (keys) {
    var D = mI().bc();
    for (var i = 0; i < keys.length; i++) D.ia(kH(new _H, keys[i], i));
    var out = [];
    for (var it = D.o(); it.j();) out.push(it.i().y());
    return out;
  })`);
  const intMapOrder = R(`(function (keys) {
    var m = _1();
    for (var i = 0; i < keys.length; i++) m = m.Se(kH(new _H, keys[i] | 0, i));
    var out = [];
    for (var it = m.o(); it.j();) out.push(it.i().y() | 0);
    return out;
  })`);
  const byteArray = R(`(function (u8) { var a = new En(u8.length); for (var i = 0; i < u8.length; i++) a.b[i] = u8[i] << 24 >> 24; return a; })`);
  const list = (l) => { const out = []; for (let it = l.o(); it.j();) out.push(it.i()); return out; };
  const u8 = (a) => Uint8Array.from(a.b, (x) => x & 255);
  const jC = R('jC');
  const nc = R('nc');
  const parseElf = (name, bytes) => {
    let e;
    try { e = new jC(name, byteArray(bytes)); } catch (err) { return { error: describeError(err) }; }
    const sz = e.fA;
    return {
      sections: list(e.tl).map((x) => ({ index: x.qt, name: x.qj, type: x.ar, header: u8(x.Mn), data: u8(x.bf) })),
      symbols: list(e.Vo).map((x) => ({ index: x.Pw, name: x.Wf, value: x.Ki, bind: x.ii, type: x.br, visibility: x.Qw, shndx: x.Dh })),
      fileSymbol: e.cA.Wf,
      relocs: list(e.dA).map((x) => ({ section: x.$q, offset: x.Zq, type: x.Ln, symbol: x.Kn })),
      commands: list(e.Uo).map((c) => list(c)),
      shared: sz.e() ? null : { id: sz.A().y(), version: sz.A().K() },
      removable: !!e.qI,
    };
  };
  const parseTar = (bytes) => {
    let t;
    try { t = new nc(byteArray(bytes)); } catch (err) { return { error: describeError(err) }; }
    return list(t.DI).map((m) => ({ name: m.xm, data: u8(m.Vw) }));
  };
  return {
    parseElf,
    parseTar,
    symbolMapOrder: (g, l) => Array.from(symbolMapOrder(g, l)),
    mutableHashMapOrder: (k) => Array.from(mutableHashMapOrder(k)),
    intMapOrder: (k) => Array.from(intMapOrder(k)),
    close: () => { try { P.dom.window.close(); } catch (_) { /* ignore */ } },
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
  const jsonOut = opt('--json');
  const samples = opt('--samples') ? opt('--samples').split(',').map((x) => parseInt(x, 16)) : [];
  const pos = args.filter((a, i) => !a.startsWith('--') && !['--json', '--samples'].includes(args[i - 1]));
  if (pos.length < 1) { console.error('usage: relink-oracle.js <rom.gba> <obj.o|archive.tar>... [--json out.json] [--samples hex,hex]'); process.exit(2); }
  const romFile = new Uint8Array(fs.readFileSync(pos[0]));
  const files = pos.slice(1).map((f) => ({ name: path.basename(f), data: new Uint8Array(fs.readFileSync(f)) }));
  const t0 = Date.now();
  relinkOracle({ rom: romFile.length === ROM_SIZE ? romFile : romFile, files, samples }).then((r) => {
    const summary = { ...r, rom: r.rom ? { size: r.rom.length, sha1: crypto.createHash('sha1').update(r.rom).digest('hex') } : null, mappings: r.mappings ? r.mappings.length : null, ms: Date.now() - t0 };
    if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(summary, null, 1));
    console.log(JSON.stringify(summary, null, 1));
  }, (e) => { console.error(e && e.stack || e); process.exit(1); });
}

module.exports = { relinkOracle, internals, describeError };
