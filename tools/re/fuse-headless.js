#!/usr/bin/env node
'use strict';
/*
 * fuse-headless.js - headless reference oracle for Fuse's "Aria of Sorrow Randomizer 2"
 * (https://aosrando.surge.sh/beta/, page version string "20260913"; the 20260531 release it replaced is
 * archived in research/fuse-20260531/ and is NOT supported by engine 'direct' or trace mode: every minified
 * name below belongs to the 20260913 bundle).
 *
 * Documentation: docs/re/fuse-pipeline.md
 *
 * Two engines, both executing the ORIGINAL bundle research/fuse/aosrando-opt-bundle.js:
 *
 *  engine 'ui' (default, the reference oracle)
 *      The bundle text is evaluated byte-for-byte unmodified inside jsdom. The harness only
 *      shims URL.createObjectURL/revokeObjectURL (jsdom lacks them), observes FileReader
 *      completion, and drives the real React UI exactly like a user: file <input> change
 *      -> (optional) preset <select> / seed <input> / Patches tab uploads -> click "Randomize"
 *      -> read the Blob behind the "Download" anchor (download="aosrand_<seed>.gba").
 *
 *  engine 'direct' (fast path, no DOM)
 *      Same bundle in a bare node:vm context with ONE injected line at the top of webpack
 *      module 3 (window.__fuseRE = s => eval(s)) that only exposes module scope; nothing else
 *      changes. It then calls the same internal entry points the "Randomize" click handler calls:
 *        settings = foldLeft(options, YS(seed, defaults...))      (pretty/fuse.js 6959-6961)
 *        rom'     = IPS-before patches ($t)                       (pretty/fuse.js 6425)
 *        out      = ne(new Zt(rom', Qn().pD, Qn().nD, Qn().fD, Pt.CF, settings, Ps().Wz)) (6964)
 *        out'     = IPS-after patches ($t)                        (pretty/fuse.js 6964)
 *      Relink (.o/.tar) patches are NOT supported here (the relinker is an inline closure of
 *      the click handler); use engine 'ui' for those. Use crosscheck() to prove both engines
 *      agree on a given input.
 *
 * Validation policy: the site only WARNS on checksum mismatch ("CHECKSUM MISMATCH") and still
 * lets the user randomize. This harness REFUSES by default (an oracle run on a non-clean ROM is
 * meaningless) unless the clearly-labelled debug switch is set:
 *     FUSE_DEBUG_SKIP_CHECKSUM=1   (or generate({debugSkipChecksum:true}) / --debug-skip-checksum)
 * in which case it proceeds exactly like a user clicking "Randomize" despite the warning.
 *
 * Site-equivalent checksum policy (Gap G2, docs/re/combo-order.md): for inputs that are EXPECTED
 * to fail the check - above all a clean ROM that was first patched by the CopperSoul QoL patcher
 * (order QoL -> Fuse) - use
 *     checksumPolicy: 'warn'   (or --checksum-policy warn / env FUSE_CHECKSUM_POLICY=warn)
 * The harness then behaves exactly like the site: the page's own verdict is recorded
 * (log.checksum.pageWarning), a "SITE-POLICY:" line is added to log.warnings, and generation
 * proceeds. Unlike the DEBUG switch this does NOT mark the output as invalid: it IS what the site
 * produces for that input. The two switches are independent; 'warn' never implies a debug run.
 *
 * API:
 *   const fh = require('./tools/re/fuse-headless.js');
 *   const r = await fh.generate({ rom: Uint8Array, query: 'seed=1&logic=...' | {logic:'...'},
 *                                 seed?: string|number, preset?: string, userPatches?: [...],
 *                                 engine?: 'ui'|'direct', trace?: boolean, rollNew?: boolean,
 *                                 checksumPolicy?: 'refuse'|'warn' });
 *   -> { rom: Uint8Array, filename: 'aosrand_<seed>.gba', spoiler: undefined, log: {...} }
 *   userPatches: [{ name: 'x.ips', data: Uint8Array, when: 'before'|'after' }]  (IPS mode)
 *             or [{ name: 'x.o'|'x.tar', data: Uint8Array }]                  (relink mode)
 *
 * CLI:
 *   node tools/re/fuse-headless.js <rom> "<query>" <out.gba> [--seed N] [--preset NAME]
 *        [--patch file.ips[:before|:after]]... [--patch obj.o|archive.tar]... [--engine ui|direct]
 *        [--trace] [--report report.json] [--crosscheck] [--checksum-policy refuse|warn]
 *        [--debug-skip-checksum]
 *   node tools/re/fuse-headless.js --selftest [--debug-skip-checksum] [--debug-synth-item-entities]
 *   node tools/re/fuse-headless.js --presets            (prints each preset's share-link query)
 *   node tools/re/fuse-headless.js --checksum <rom>     (prints Fuse's input checksum)
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_BUNDLE = path.join(ROOT, 'research', 'fuse', 'aosrando-opt-bundle.js');
const JSDOM_PATH = path.join(ROOT, 'tools', 'node_modules', 'jsdom');
const PAGE_URL = 'https://aosrando.surge.sh/';

/** Input ROM is copied into a fixed 8 MiB buffer (pretty/fuse.js 5997-6019: `new En(8388608)`). */
const ROM_SIZE = 0x800000;
/** aosrando.SimpleChecksum$.OQ (pretty/fuse.js 5421-5423) = 0x8EC1D811 as int32. */
const EXPECTED_CHECKSUM = -1899898863;
/** Seed of the checksum accumulator (pretty/fuse.js 5426): 0x12345678. */
const CHECKSUM_INIT = 0x12345678;
/** Accessor hook injected ONLY for engine 'direct' / trace mode (exposes module-3 scope, no behaviour change). */
const HOOK_ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
const HOOK_REPLACEMENT = 'function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';

/**
 * Order of the 42 fields of the settings class YS = aosrando.RandoOptions (seed + 41 options; constructor at
 * pretty/fuse.js 22893, order from 6961). Ea (consumstat, new in 20260913) sits right after Ja (weaponstat).
 */
const IS_FIELDS = ['Ga', 'na', 'xa', 'ha', 'wa', 'Va', 'nb', 'Wa', 'mb', 'Fa', 'Ja', 'Ea', 'Pa', 'jb', 'Sa', 'Xa', 'lb', 'ob', 'Za', 'cb', 'ib', 'kb', 'eb', 'Ia', 'Ma', 'Na', 'La', 'Ba', 'Ta', 'Ra', 'hb', 'bb', 'ua', 'Aa', 'Qa', 'Ha', 'Ka', 'Oa', 'gb', 'db', 'Ya', 'Ca'];

/**
 * Trace table: [identifier in module-3 scope, how to reach the prototype, expected Scala class, methods].
 * kind 'ctor'  -> R(id).prototype ; kind 'acc' -> Object.getPrototypeOf(R(id + '()')).
 * Order = call order inside Randomizer.randomize (ne, pretty/fuse.js 1931-5309).
 * Every row is verified at runtime against $classData.name; mismatches are skipped and reported.
 * Not traceable here: ConsumableStatRando$ (consumstat, Update 101) and WeaponStatRando$ run as inline
 * closures of ne (no method to wrap); DiscArmorFreezeFix$ (Update 102) is the module function ta (FUNC_TRACE).
 */
const TRACE_TABLE = [
  ['et', 'acc', 'aosrando.AreaRandomizer$', []],
  ['No', 'acc', 'aosrando.tweaks.BossShuffle$', []],
  ['vt', 'acc', 'aosrando.EnemyRandomizer$', ['Fk']],
  ['Xa', 'acc', 'aosrando.tweaks.PickupReserveSlots$', ['hp']],
  ['za', 'acc', 'aosrando.tweaks.MinotaurFakeOut$', ['hp']],
  ['Ca', 'acc', 'aosrando.tweaks.EnemyGuarenteeSoul$', ['jp']],
  ['wt', 'acc', 'aosrando.DoorRandomizer$', ['jp']],
  ['qe', 'acc', 'aosrando.logic.AreaTechTiersRouter$', ['ku']],
  ['Oe', 'acc', 'aosrando.logic.ForwardFeedRouter$', ['ku']],
  ['Aa', 'ctor', 'aosrando.tweaks.EnemySoulDropAlways$', ['cc']],
  ['cs', 'ctor', 'aosrando.tweaks.StartingSoulRandomize$', ['jp']],
  ['Xo', 'ctor', 'aosrando.tweaks.CharInitHook$', ['gp']],
  ['Za', 'ctor', 'aosrando.tweaks.ShopPriceRando$', ['Fk']],
  ['es', 'acc', 'aosrando.tweaks.ShopRando$', ['Fk']],
  ['ca', 'ctor', 'aosrando.tweaks.EnemyItemDropRate$', []],
  ['Ja', 'ctor', 'aosrando.tweaks.RoomPatches$', ['cc']],
  ['Zo', 'ctor', 'aosrando.tweaks.CutsceneSkip$', ['cc']],
  ['ja', 'ctor', 'aosrando.tweaks.KickerPatch$', ['cc']],
  ['Ra', 'ctor', 'aosrando.tweaks.LevelExperiance$', ['gp']],
  ['qa', 'ctor', 'aosrando.tweaks.MapAssist$', ['cc']],
  ['us', 'ctor', 'aosrando.tweaks.StartTeleport$', ['cc']],
  ['ea', 'ctor', 'aosrando.tweaks.DoubleChaos$', ['cc']],
  ['ss', 'ctor', 'aosrando.tweaks.SpiralChaos$', ['cc']],
  ['Go', 'ctor', 'aosrando.tweaks.ChaosRingSpawnFix$', ['cc']],
  ['Ka', 'ctor', 'aosrando.tweaks.RequireAllSouls$', ['cc']],
  ['Ds', 'ctor', 'aosrando.tweaks.WrongWarpReset$', ['cc']],
  ['Ia', 'acc', 'aosrando.tweaks.MajorCounter$', ['fu']],
  ['Ya', 'ctor', 'aosrando.tweaks.PickupsEncode$', ['jp']],
  ['Io', 'ctor', 'aosrando.tweaks.BaloreKnockback$', ['gp']],
  ['ba', 'acc', 'aosrando.tweaks.FontCustom$', ['cc']],
  ['Ba', 'acc', 'aosrando.tweaks.EnemyStatRando$', ['Fk']],
  ['ha', 'acc', 'aosrando.tweaks.EnemyNamePopup$', ['hp']],
  ['ra', 'ctor', 'aosrando.tweaks.DropOnceOnly$', ['cc']],
  ['Ta', 'acc', 'aosrando.tweaks.HidePickups$', ['cc']],
  ['Uo', 'ctor', 'aosrando.tweaks.ChaosEyeRespawn$', ['gp']],
  ['Es', 'ctor', 'aosrando.tweaks.WoodenDoorFailsafe$', ['cc']],
  ['Ho', 'ctor', 'aosrando.tweaks.BuerBaelFix$', ['cc']],
  ['as', 'ctor', 'aosrando.tweaks.SkeletonFix$', ['cc']],
  ['Mo', 'ctor', 'aosrando.tweaks.BonePillarFix$', ['cc']],
  ['Oa', 'ctor', 'aosrando.tweaks.MinotaurFix$', ['cc']],
  ['Sa', 'ctor', 'aosrando.tweaks.GraphicsAllocFixes$', ['cc']],
  ['wa', 'ctor', 'aosrando.tweaks.FlameSpawnFix$', ['fu']],
  ['ls', 'ctor', 'aosrando.tweaks.TempHitboxFix$', ['fu']],
  ['Wa', 'ctor', 'aosrando.tweaks.MovingPlatformFix$', ['cc']],
  ['Va', 'ctor', 'aosrando.tweaks.MimicLagFix$', ['cc']],
  ['Na', 'ctor', 'aosrando.tweaks.NemesisFix$', ['hp']],
  ['Ua', 'ctor', 'aosrando.tweaks.PaletteRando$', ['Fk']],
  ['La', 'ctor', 'aosrando.tweaks.MusicPitchRando$', ['Fk']],
  ['Ko', 'acc', 'aosrando.tweaks.ChecksumDisplay$', ['cc']],
];

/**
 * Module-scope functions (not methods) that trace mode re-binds through the accessor hook.
 * [binding, label, expected first statement fragment (sanity check against a different bundle)]
 */
const FUNC_TRACE = [
  ['ne', 'Randomizer.randomize (ne)', 'n.LF.V()'],
  ['Re', 'logic.AreaTechTiers2Router.route (Re)', null],
  ['To', 'logic.VeryRandomRouter.route (To)', null],
  ['st', 'ClassifyTreasurePool.choose (st)', null],
  ['ta', 'tweaks.DiscArmorFreezeFix (ta)', 'fc(e)'],
  ['$t', 'IPSFile.applyTo ($t)', 'n.nz'],
];

// ----------------------------------------------------------------------------------------------
// small pure helpers (re-implementations used only for reporting / argument handling)
// ----------------------------------------------------------------------------------------------

let bundleCache = null;
function readBundle(bundlePath = DEFAULT_BUNDLE) {
  if (!bundleCache || bundleCache.path !== bundlePath) {
    // index.html declares <meta charset="UTF-8">, so the browser decodes the script as UTF-8.
    bundleCache = { path: bundlePath, src: fs.readFileSync(bundlePath, 'utf8') };
  }
  return bundleCache.src;
}

/** Page version (aosrando.AoSRandoInterface$.Hv, pretty/fuse.js 614; the field was Ev in 20260531). */
function pageVersion(src = readBundle()) {
  const m = /this\.Hv="(\d+)"/.exec(src);
  return m ? m[1] : null;
}

/** Copy into the 8 MiB working buffer exactly like the file-load handler `$e` (truncate / zero-pad). */
function normalizeRom(bytes) {
  const out = new Uint8Array(ROM_SIZE);
  out.set(bytes.subarray(0, Math.min(bytes.length, ROM_SIZE)));
  return out;
}

/** aosrando.SimpleChecksum (pretty/fuse.js 5425-5436): h = 0x12345678; h += (int8(b[i]) + 1) * (i + 1). */
function fuseChecksum(bytes8m) {
  let h = CHECKSUM_INIT | 0;
  for (let i = 0; i < bytes8m.length; i++) h = (h + Math.imul(((bytes8m[i] << 24) >> 24) + 1, i + 1)) | 0;
  return h;
}

function hex32(v) { return '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0'); }

/**
 * Normalise the share-link query. Accepts a full URL, '?a=b&c=d', 'a=b&c=d' or an object.
 * Values are NOT percent-encoded: the page never URL-decodes (no decodeURIComponent in module 3).
 * When `seed` is given, every existing seed= pair is removed and seed=<seed> is put first.
 */
function buildQuery(query, seed) {
  let q = '';
  if (query == null) q = '';
  else if (typeof query === 'string') {
    q = query.trim();
    const qi = q.indexOf('?');
    if (/^[a-z]+:\/\//i.test(q)) q = qi >= 0 ? q.slice(qi + 1) : '';
    else if (q.startsWith('?')) q = q.slice(1);
    const hi = q.indexOf('#');
    if (hi >= 0) q = q.slice(0, hi);
  } else if (typeof query === 'object') {
    q = Object.entries(query).filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => `${k}=${typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v)}`).join('&');
  } else throw new TypeError('query must be a string or an object');
  if (seed !== undefined && seed !== null) {
    const rest = q.split('&').filter((p) => p && !(p === 'seed' || p.startsWith('seed=')));
    q = ['seed=' + String(seed)].concat(rest).join('&');
  }
  return q;
}

/** Same split rules as the page's parser (pretty/fuse.js 5854-5901): '&' split, first '=' splits, last key wins. */
function parseQueryLikePage(q) {
  const parts = q.split('&');
  while (parts.length && parts[parts.length - 1] === '') parts.pop(); // java String.split drops trailing empties
  const map = new Map();
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i !== -1) map.set(p.slice(0, i), p.slice(i + 1));
  }
  return map;
}

function patchKind(p) {
  if (p.type) return p.type === 'ips' ? 'ips' : 'relink';
  const n = String(p.name || '').toLowerCase();
  if (n.endsWith('.ips')) return 'ips';
  if (n.endsWith('.o') || n.endsWith('.tar')) return 'relink';
  throw new Error(`cannot infer patch type of ${p.name}: use name *.ips / *.o / *.tar or set type`);
}

function describeError(e) {
  if (e == null) return { name: 'null', message: 'null' };
  const name = e.$classData ? e.$classData.name : (e.name || typeof e);
  let message;
  try { message = e.wu !== undefined ? e.wu : (e.message !== undefined ? e.message : String(e)); } catch (_) { message = '?'; }
  const stack = typeof e.stack === 'string' ? e.stack.split('\n').slice(0, 12).join('\n') : undefined;
  return { name, message: message === null ? null : String(message), stack };
}

class FuseHeadlessError extends Error {
  constructor(code, message, report) { super(message); this.name = 'FuseHeadlessError'; this.code = code; this.report = report; }
}

function envFlag(name) { const v = process.env[name]; return v !== undefined && v !== '' && v !== '0' && v.toLowerCase() !== 'false'; }

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitFor(pred, timeoutMs, what) {
  const t0 = Date.now();
  for (;;) {
    const v = pred();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new FuseHeadlessError('TIMEOUT', `timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(5);
  }
}

// ----------------------------------------------------------------------------------------------
// trace support (needs the accessor hook)
// ----------------------------------------------------------------------------------------------

function installTrace(R, consoleLines, now = () => Date.now()) {
  const events = []; const problems = [];
  for (const [id, kind, expected, methods] of TRACE_TABLE) {
    let proto;
    try {
      if (kind === 'ctor') proto = R(id).prototype;
      else {
        // accessor `function gt(){return Pn||(Pn=new yt),Pn}`: take the ctor's prototype WITHOUT
        // instantiating the singleton early (keeps object-creation / identity-hash order untouched)
        const m = /new\s+([A-Za-z_$][\w$]*)/.exec(String(R(id)));
        if (!m) throw new Error('accessor shape not recognised');
        proto = R(m[1]).prototype;
      }
    } catch (e) { problems.push(`${id}: ${e.message}`); continue; }
    const actual = proto && proto.$classData ? proto.$classData.name : '?';
    if (actual !== expected) { problems.push(`${id}: expected ${expected}, found ${actual}`); continue; }
    for (const m of methods) {
      const orig = proto[m];
      if (typeof orig !== 'function') { problems.push(`${expected}.${m} missing`); continue; }
      proto[m] = function traced(...args) {
        const ev = { stage: `${expected.replace(/^aosrando\./, '')}.${m}`, logIndex: consoleLines.length, t: now() };
        events.push(ev);
        try { return orig.apply(this, args); } finally { ev.ms = now() - ev.t; }
      };
    }
  }
  // module-scope functions: direct eval inside module 3 can re-bind its function declarations
  const g = R('window');
  g.__fuseTraceEnter = (label) => { const ev = { stage: label, logIndex: consoleLines.length, t: now() }; events.push(ev); return ev; };
  g.__fuseTraceExit = (ev) => { ev.ms = now() - ev.t; };
  for (const [fn, label, frag] of FUNC_TRACE) {
    try {
      const f = R(fn);
      if (typeof f !== 'function') throw new Error('not a function');
      if (frag && !String(f).includes(frag)) throw new Error('body does not match expected shape');
      R(`${fn} = (function (orig) { return function () { var ev = window.__fuseTraceEnter(${JSON.stringify(label)}); try { return orig.apply(this, arguments); } finally { window.__fuseTraceExit(ev); } }; })(${fn})`);
    } catch (e) { problems.push(`${fn}: ${e.message}`); }
  }
  return { events, problems };
}

// ----------------------------------------------------------------------------------------------
// engine 'ui' (jsdom, unmodified bundle text)
// ----------------------------------------------------------------------------------------------

function newPage({ src, query, trace, onConsole }) {
  const { JSDOM, VirtualConsole } = require(JSDOM_PATH);
  const vc = new VirtualConsole();
  const consoleLines = [];
  for (const lvl of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
    vc.on(lvl, (...a) => { const line = (lvl === 'log' ? '' : lvl.toUpperCase() + ': ') + a.map((x) => (typeof x === 'string' ? x : String(x))).join(' '); consoleLines.push(line); if (onConsole) onConsole(line); });
  }
  const jsdomErrors = [];
  vc.on('jsdomError', (e) => { jsdomErrors.push(e); });
  const dom = new JSDOM('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Aria of Sorrow Randomizer 2</title></head><body></body></html>',
    { url: PAGE_URL + (query ? '?' + query : ''), runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  // --- shims / observers (no change to the page's own logic) ---
  const blobs = new Map(); let blobCounter = 0;
  w.URL.createObjectURL = (b) => { const u = `blob:${PAGE_URL}headless-${++blobCounter}`; blobs.set(u, b); return u; };
  w.URL.revokeObjectURL = (u) => { blobs.delete(u); };
  const uncaught = [];
  w.addEventListener('error', (ev) => { uncaught.push(ev.error !== undefined ? ev.error : ev.message); ev.preventDefault(); });
  const reads = { pending: 0, total: 0 };
  const origRead = w.FileReader.prototype.readAsArrayBuffer;
  w.FileReader.prototype.readAsArrayBuffer = function (blob) {
    reads.pending++; reads.total++;
    this.addEventListener('loadend', () => { reads.pending--; });
    return origRead.call(this, blob);
  };
  let text = src;
  if (trace) {
    if (!text.includes(HOOK_ANCHOR)) throw new FuseHeadlessError('BUNDLE', 'accessor-hook anchor not found in bundle');
    text = text.replace(HOOK_ANCHOR, HOOK_REPLACEMENT);
  }
  w.eval(text);
  return { dom, w, blobs, uncaught, jsdomErrors, consoleLines, reads, R: trace ? w.__fuseRE : null };
}

function q$(w, sel) { return Array.from(w.document.querySelectorAll(sel)); }
function findButton(w, label) { return q$(w, 'button').find((b) => b.textContent === label); }
function findLink(w, label) { return q$(w, 'a').find((a) => a.textContent === label); }

function setFiles(w, input, files) {
  const list = files.map((f) => new w.File([f.data], f.name));
  Object.defineProperty(input, 'files', { value: list, configurable: true });
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
}

function setReactValue(w, el, value, evt) {
  const proto = el.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : w.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new w.Event(evt, { bubbles: true }));
}

function readBlobBytes(w, blob) {
  return new Promise((resolve, reject) => {
    const fr = new w.FileReader();
    fr.onload = () => resolve(new Uint8Array(fr.result.slice(0)));
    fr.onerror = () => reject(fr.error);
    fr.readAsArrayBuffer(blob);
  });
}

function shareLinkOf(w) {
  const a = q$(w, 'a').find((x) => (x.getAttribute('href') || '').includes('?seed='));
  return a ? a.getAttribute('href') : null;
}

async function loadRomIntoPage(P, romBytes, timeoutMs) {
  const { w } = P;
  const input = await waitFor(() => w.document.querySelector('input[type=file]'), timeoutMs, 'ROM file input');
  setFiles(w, input, [{ name: 'rom.gba', data: romBytes }]);
  await waitFor(() => findButton(w, 'Randomize'), timeoutMs, 'RandoScreen2 (Randomize button)');
  await waitFor(() => P.reads.pending === 0, timeoutMs, 'ROM FileReader');
}

async function uploadPatchesInPage(P, patches, timeoutMs) {
  const { w } = P;
  const kinds = new Set(patches.map(patchKind));
  if (kinds.size > 1) throw new FuseHeadlessError('PATCH_MIX', 'the page accepts either IPS patches or relink objects, not both (Af is WW xor HW)');
  const kind = [...kinds][0];
  const tab = findLink(w, 'Patches');
  if (!tab) throw new FuseHeadlessError('UI', 'Patches view link not found');
  tab.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => w.document.querySelector('input[name=patchtype]'), timeoutMs, 'patch format radios');
  if (kind === 'relink') {
    const radio = q$(w, 'input[name=patchtype]').find((r) => r.value === 'GRA');
    radio.click();
    await waitFor(() => /Drag here/.test(w.document.body.textContent) && q$(w, 'input[type=file]').length === 1, timeoutMs, 'relink upload box');
    setFiles(w, q$(w, 'input[type=file]')[0], patches);
  } else {
    await waitFor(() => q$(w, 'input[type=file]').length === 2, timeoutMs, 'IPS Before/After upload boxes');
    const before = patches.filter((p) => (p.when || 'before') === 'before');
    const after = patches.filter((p) => p.when === 'after');
    if (before.length) {
      setFiles(w, q$(w, 'input[type=file]')[0], before);
      await sleep(0); await waitFor(() => P.reads.pending === 0, timeoutMs, 'IPS before FileReaders');
    }
    if (after.length) {
      setFiles(w, q$(w, 'input[type=file]')[1], after);
      await sleep(0); await waitFor(() => P.reads.pending === 0, timeoutMs, 'IPS after FileReaders');
    }
  }
  await sleep(0);
  await waitFor(() => P.reads.pending === 0, timeoutMs, 'patch FileReaders');
  // Accepted entries render as <div style="white-space: pre;"> " <bullet U+2022> name " <a href="#">X</a></div>
  // (pretty/fuse.js 5663-5691 relink, 5741-5783 IPS); rejected files only produce a console line.
  const BULLET_RE = new RegExp('^\\s*' + String.fromCharCode(0x2022) + '\\s*'); // " %c  " with %c = 8226 (5670)
  const listed = q$(w, 'div').filter((d) => /white-space:\s*pre/.test(d.getAttribute('style') || '') && Array.from(d.querySelectorAll('a')).some((a) => a.textContent === 'X'))
    .map((d) => {
      const h2 = d.parentElement && d.parentElement.querySelector('h2');
      const name = d.textContent.replace(BULLET_RE, '').replace(/^[+-]\s+/, '').replace(/\s*X\s*$/, '').trim();
      return kind === 'ips' && h2 ? `${h2.textContent.replace(':', '').toLowerCase()}:${name}` : name;
    });
  return { kind, listed };
}

async function generateUI(opts, ctx) {
  const { romBytes, query, preset, seed, userPatches, trace, rollNew, timeoutMs } = opts;
  const src = readBundle(opts.bundlePath);
  const pageQuery = preset ? buildQuery(query, undefined).split('&').filter((p) => p && !p.startsWith('seed=') && p !== 'seed').join('&') : query;
  if (preset && [...parseQueryLikePage(pageQuery).keys()].some((k) => k !== 'v')) throw new FuseHeadlessError('ARGS', 'preset cannot be combined with option keys in the UI path; use presetQuery(name) and merge');
  const P = newPage({ src, query: pageQuery, trace, onConsole: opts.onConsole });
  ctx.consoleLines = P.consoleLines;
  try {
    let tr = null;
    if (trace) { tr = installTrace(P.R, P.consoleLines); ctx.trace = tr.events; ctx.traceProblems = tr.problems; }
    const t0 = Date.now();
    await loadRomIntoPage(P, romBytes, timeoutMs);
    ctx.timings.romLoadMs = Date.now() - t0;
    const body = P.w.document.body.textContent;
    ctx.gate(body.includes('CHECKSUM MISMATCH'));
    if (body.includes('Warning: Share Link Version Mismatch')) {
      const m = /Share link version: (\S*)/.exec(body);
      ctx.warnings.push(`page shows "Warning: Share Link Version Mismatch" (link v=${m ? m[1] : '?'}, page ${pageVersion(src)})`);
    }
    if (preset) {
      const sel = q$(P.w, 'select').find((s) => Array.from(s.options).some((o) => o.value === 'ChoosePreset'));
      if (!sel) throw new FuseHeadlessError('UI', 'preset <select> not shown (it is hidden when the URL carries seed=)');
      if (!Array.from(sel.options).some((o) => o.value === preset)) throw new FuseHeadlessError('ARGS', `unknown preset "${preset}"`);
      setReactValue(P.w, sel, preset, 'change');
      if (seed !== undefined && seed !== null) {
        const inp = q$(P.w, 'input').find((i) => !['file', 'checkbox', 'radio'].includes((i.getAttribute('type') || 'text').toLowerCase()));
        setReactValue(P.w, inp, String(seed), 'input');
      }
    }
    if (rollNew) {
      const b = findButton(P.w, 'Roll New');
      if (!b) throw new FuseHeadlessError('UI', '"Roll New" not shown (hidden when the URL carries seed=)');
      b.dispatchEvent(new P.w.MouseEvent('click', { bubbles: true }));
    }
    if (userPatches && userPatches.length) {
      const before = P.consoleLines.length;
      ctx.patches = await uploadPatchesInPage(P, userPatches, timeoutMs);
      ctx.patches.consoleDuringLoad = P.consoleLines.slice(before);
    }
    ctx.shareLink = shareLinkOf(P.w);
    ctx.effectiveQuery = ctx.shareLink ? ctx.shareLink.slice(ctx.shareLink.indexOf('?') + 1) : null;
    const mSeed = ctx.effectiveQuery && /(?:^|&)seed=(-?\d+)/.exec(ctx.effectiveQuery);
    ctx.effectiveSeed = mSeed ? Number(mSeed[1]) : null;
    const btn = findButton(P.w, 'Randomize');
    const nUncaught = P.uncaught.length;
    ctx.generationLogStart = P.consoleLines.length;
    const t1 = Date.now();
    btn.dispatchEvent(new P.w.MouseEvent('click', { bubbles: true }));
    ctx.timings.randomizeMs = Date.now() - t1;
    if (P.uncaught.length > nUncaught) {
      const err = P.uncaught[P.uncaught.length - 1];
      throw Object.assign(new FuseHeadlessError('GENERATION_FAILED', 'randomizer threw: ' + describeError(err).name + ': ' + describeError(err).message), { cause: err });
    }
    const a = await waitFor(() => q$(P.w, 'a').find((x) => x.hasAttribute('download')), timeoutMs, 'Download anchor');
    const href = a.getAttribute('href');
    const filename = a.getAttribute('download');
    const blob = P.blobs.get(href);
    if (!blob) throw new FuseHeadlessError('NO_BLOB', `download href ${href} has no captured Blob`);
    const rom = await readBlobBytes(P.w, blob);
    ctx.blobCount = P.blobs.size;
    return { rom, filename };
  } finally {
    try { P.dom.window.close(); } catch (_) { /* ignore */ }
  }
}

// ----------------------------------------------------------------------------------------------
// engine 'direct' (node:vm, bundle + one-line accessor hook, no DOM)
// ----------------------------------------------------------------------------------------------

// One jsdom window per process lends its XML DOMParser to every 'direct' context (docs/speedup/PLAN.md rank 9). The
// parser is stateless: each parseFromString() builds a new document; the window itself is never used otherwise.
let xmlParserWindow = null;

function newDirectContext({ src, onConsole }) {
  const consoleLines = [];
  const push = (lvl) => (...a) => { const line = (lvl ? lvl + ': ' : '') + a.map((x) => (typeof x === 'string' ? x : String(x))).join(' '); consoleLines.push(line); if (onConsole) onConsole(line); };
  // The only DOM API the randomizer core needs: Qn() parses the graphml map graphs (modules 4-16)
  // with `(new DOMParser).parseFromString(x, "text/xml").getElementsByTagName(...)` + getAttribute
  // (pretty/fuse.js 564). We borrow jsdom's XML DOMParser; no page, no React rendering.
  if (!xmlParserWindow) xmlParserWindow = new (require(JSDOM_PATH).JSDOM)('').window;
  const xmlWin = xmlParserWindow;
  const sandbox = {
    console: { log: push(''), info: push('INFO'), warn: push('WARN'), error: push('ERROR'), debug: push('DEBUG'), trace: push('TRACE') },
    setTimeout, clearTimeout, setInterval, clearInterval,
    DOMParser: xmlWin.DOMParser,
  };
  sandbox.window = sandbox; // no window.document -> React treats the environment as non-DOM
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  if (!src.includes(HOOK_ANCHOR)) throw new FuseHeadlessError('BUNDLE', 'accessor-hook anchor not found in bundle');
  let entryError = null;
  try {
    vm.runInContext(src.replace(HOOK_ANCHOR, HOOK_REPLACEMENT), sandbox, { filename: 'aosrando-opt-bundle.js' });
  } catch (e) {
    // Expected: the entry tail of module 3 runs `document.getElementById("randomizer")` and
    // ReactDOM.render() AFTER every class/singleton is defined and Qn() (data init) has run.
    entryError = e;
  }
  const R = sandbox.__fuseRE;
  if (typeof R !== 'function') throw new FuseHeadlessError('BUNDLE', 'module 3 did not initialise (no accessor hook)');
  // also rejects a bundle whose minified names differ from the ones below (e.g. the 20260531 release)
  let pv; try { pv = R('Qn().Hv'); } catch (_) { pv = undefined; }
  if (pv === undefined || pv !== pageVersion(src)) throw new FuseHeadlessError('BUNDLE', 'AoSRandoInterface$ not initialised (or not the 20260913 bundle this engine is written for)');
  return { R, sandbox, consoleLines, entryError };
}

// Option definitions (Ee().Do, 41 entries) in 20260913: Nb() = URL key, $b() = default index, Fc(s) = value
// string -> index, Ec(i) = index -> value string, Gc(settings) = index read from a settings object,
// Dc(settings, i) = settings with the option applied. (20260531 used Ic / Hc / Jc / Gc for the last four:
// Gc changed meaning.)
function directSettings(R, q, preset) {
  const defs = R('Ee().Do');
  const opts = []; for (let it = defs.o(); it.j();) opts.push(it.i());
  let idx;
  if (preset) {
    // jt().sz is a Seq[(String, YS)] (pretty/fuse.js 1642-1643); the <select> onChange turns it into a Map
    let found = null;
    for (let it = R('jt().sz').o(); it.j();) { const kv = it.i(); if (kv.y() === preset) found = kv.D ? kv.D() : kv.K(); }
    if (!found) throw new FuseHeadlessError('ARGS', `unknown preset "${preset}"`);
    idx = opts.map((o) => o.Gc(found)); // same as the preset <select> onChange (pretty/fuse.js 6149-6169)
  } else {
    const map = parseQueryLikePage(q);
    idx = opts.map((o) => (map.has(o.Nb()) ? o.Fc(map.get(o.Nb())) : o.$b()));
  }
  return { opts, idx };
}

async function generateDirect(opts, ctx) {
  const { romBytes, query, preset, seed, userPatches, trace } = opts;
  if (opts.rollNew) throw new FuseHeadlessError('ARGS', 'rollNew is only meaningful in engine "ui"');
  const src = readBundle(opts.bundlePath);
  const D = newDirectContext({ src, onConsole: opts.onConsole });
  ctx.consoleLines = D.consoleLines;
  ctx.entryError = D.entryError ? describeError(D.entryError).message : null;
  const R = D.R;
  if (trace) { const tr = installTrace(R, D.consoleLines); ctx.trace = tr.events; ctx.traceProblems = tr.problems; }
  // --- query -> (seed, option indices) with the page's own primitives ---
  // Browsers hand location.search through the WHATWG URL parser; mirror that normalisation.
  const q = query ? new URL(PAGE_URL + '?' + query).search.slice(1) : '';
  const map = parseQueryLikePage(q);
  if (preset && [...map.keys()].some((k) => k !== 'v' && k !== 'seed')) throw new FuseHeadlessError('ARGS', 'preset cannot be combined with option keys; use presetQuery(name) and merge');
  let seedInt = 0;
  if (preset) {
    // UI: the seed is typed into the seed box -> Integer.parseInt(s, 10); invalid input keeps 0 (6107-6126)
    if (seed !== undefined && seed !== null) { const v = /^[+-]?\d+$/.test(String(seed)) ? Number(String(seed)) : NaN; seedInt = Number.isInteger(v) && v >= -2147483648 && v <= 2147483647 ? v | 0 : 0; }
  } else if (map.has('seed')) {
    const o = R('_E(TE(), ' + JSON.stringify(map.get('seed')) + ')'); // StringOps.toIntOption
    seedInt = o.e() ? 0 : o.A() | 0;
  }
  if (map.has('v') && map.get('v') !== R('Qn().Hv') && !preset) ctx.warnings.push(`share link v=${map.get('v')} differs from page version ${R('Qn().Hv')} (page would show a warning)`);
  const { opts: options, idx } = directSettings(R, q, preset);
  ctx.effectiveSeed = seedInt;
  ctx.optionIndices = Object.fromEntries(options.map((o, i) => [o.Nb(), o.Ec(idx[i])]));
  // settings = foldLeft(zip(options, idx), YS(seed, defaults)) (pretty/fuse.js 6959-6961)
  const def = R('jt().yc');
  const YS = R('YS');
  let settings = new YS(seedInt, ...IS_FIELDS.slice(1).map((f) => def[f]));
  options.forEach((o, i) => { settings = o.Dc(settings, idx[i]); });
  // --- ROM: pre-IPS, randomize, post-IPS ---
  const En = R('En');
  let rom = new En(romBytes.length);
  rom.b.set(new Int8Array(romBytes.buffer, romBytes.byteOffset, romBytes.length));
  ctx.gate(R('ue')(R('Ce()'), rom) !== R('Ce().OQ')); // SimpleChecksum, exactly as the load handler (6012)
  const patches = userPatches || [];
  if (patches.length) {
    if (patches.some((p) => patchKind(p) !== 'ips')) throw new FuseHeadlessError('UNSUPPORTED', 'engine "direct" supports IPS patches only; use engine "ui" for relink objects');
    ctx.patches = { kind: 'ips', listed: [] };
  }
  const parse = (p) => {
    const a = new En(p.data.length); a.b.set(new Int8Array(p.data.buffer, p.data.byteOffset, p.data.length));
    try { return new (R('mt'))(a); } catch (e) { D.consoleLines.push(String(e.wu === undefined ? e : e.wu)); return null; } // page logs E.wu and skips (5597-5603)
  };
  const nBefore = D.consoleLines.length;
  const before = patches.filter((p) => (p.when || 'before') === 'before').map((p) => [p, parse(p)]).filter((x) => x[1]);
  const after = patches.filter((p) => p.when === 'after').map((p) => [p, parse(p)]).filter((x) => x[1]);
  if (ctx.patches) {
    ctx.patches.listed = before.map((x) => 'before:' + x[0].name).concat(after.map((x) => 'after:' + x[0].name));
    ctx.patches.consoleDuringLoad = D.consoleLines.slice(nBefore);
  }
  const applyIps = R('$t'); // IPSFile.applyTo
  for (const [, ips] of before) rom = applyIps(ips, rom);
  const Zt = R('Zt'); const ne = R('ne'); // Randomizer class, Randomizer.randomize
  const CF = R('(Pt || (Pt = new Rt), Pt.CF)');
  ctx.generationLogStart = D.consoleLines.length;
  const t1 = Date.now();
  let out;
  try {
    out = ne(new Zt(rom, R('Qn().pD'), R('Qn().nD'), R('Qn().fD'), CF, settings, R('Ps().Wz')));
  } catch (e) {
    throw Object.assign(new FuseHeadlessError('GENERATION_FAILED', 'randomizer threw: ' + describeError(e).name + ': ' + describeError(e).message), { cause: e });
  } finally { ctx.timings.randomizeMs = Date.now() - t1; }
  for (const [, ips] of after) out = applyIps(ips, out);
  const bytes = new Uint8Array(out.b.buffer.slice(out.b.byteOffset, out.b.byteOffset + out.b.length));
  ctx.effectiveQuery = null;
  return { rom: bytes, filename: 'aosrand_' + seedInt + '.gba' }; // same formula as pretty/fuse.js 6991
}

// ----------------------------------------------------------------------------------------------
// public API
// ----------------------------------------------------------------------------------------------

/**
 * @param {object} o
 * @param {Uint8Array} o.rom                 source ROM bytes (any size; normalised to 8 MiB like the page)
 * @param {string|object} [o.query]          share-link query (or full URL, or {key: value})
 * @param {string|number} [o.seed]           overrides seed= (UI path with preset: typed into the seed box)
 * @param {string} [o.preset]                preset name (jt().sz keys), selected through the UI dropdown
 * @param {Array}  [o.userPatches]           [{name, data: Uint8Array, when?: 'before'|'after', type?: 'ips'|'relink'}]
 * @param {'ui'|'direct'} [o.engine='ui']
 * @param {boolean} [o.trace]                inject the accessor hook and record stage entry/exit
 * @param {boolean} [o.rollNew]              click "Roll New" (Date.now()-seeded, NON-deterministic)
 * @param {boolean} [o.debugSkipChecksum]    DEBUG: proceed although the input checksum is wrong
 * @param {'refuse'|'warn'} [o.checksumPolicy] 'refuse' (default) or 'warn' = site behaviour: record the
 *                                           page's warning and proceed (output stays a valid reference;
 *                                           used for the QoL -> Fuse order, docs/re/combo-order.md).
 *                                           Default comes from env FUSE_CHECKSUM_POLICY, else 'refuse'.
 * @param {number} [o.timeoutMs=120000]
 * @returns {Promise<{rom: Uint8Array, filename: string, spoiler: undefined, log: object}>}
 */
async function generate(o) {
  if (!o || !(o.rom instanceof Uint8Array)) throw new TypeError('generate: rom must be a Uint8Array');
  const engine = o.engine || 'ui';
  const src = readBundle(o.bundlePath);
  const romBytes = normalizeRom(o.rom);
  const computed = fuseChecksum(romBytes);
  // explicit option wins; otherwise the env switch FUSE_DEBUG_SKIP_CHECKSUM=1 (DEBUG ONLY)
  const debugSkip = o.debugSkipChecksum !== undefined ? !!o.debugSkipChecksum : envFlag('FUSE_DEBUG_SKIP_CHECKSUM');
  // Site-equivalent policy switch (Gap G2). Independent of the DEBUG switch above.
  const policy = String(o.checksumPolicy !== undefined ? o.checksumPolicy : (process.env.FUSE_CHECKSUM_POLICY || 'refuse')).toLowerCase();
  if (policy !== 'refuse' && policy !== 'warn') throw new FuseHeadlessError('ARGS', `checksumPolicy must be 'refuse' or 'warn', got "${policy}"`);
  const log = {
    engine,
    pageVersion: pageVersion(src),
    bundleModified: engine === 'direct' || !!o.trace ? 'accessor-hook line injected into module 3 (no behavioural change)' : false,
    input: { size: o.rom.length, normalizedSize: ROM_SIZE, truncated: o.rom.length > ROM_SIZE, padded: o.rom.length < ROM_SIZE },
    checksum: { computed, computedHex: hex32(computed), expected: EXPECTED_CHECKSUM, expectedHex: hex32(EXPECTED_CHECKSUM), ok: computed === EXPECTED_CHECKSUM, pageWarning: undefined, policy, mismatchAccepted: false, debugSkip },
    query: null, effectiveQuery: null, shareLink: null, effectiveSeed: null, preset: o.preset || null,
    warnings: [], patches: null, timings: {}, trace: null, traceProblems: null, consoleLines: [], generationLogStart: null,
  };
  log.query = o.preset ? buildQuery(o.query, undefined) : buildQuery(o.query, o.seed);
  // Checksum gate, called by the engines right AFTER the page's own code has loaded the ROM and
  // computed its verdict (UI: "CHECKSUM MISMATCH" banner; direct: ue(Ce(), rom) !== Ce().OQ).
  log.gate = (pageSaysMismatch) => {
    log.checksum.pageWarning = pageSaysMismatch;
    if (pageSaysMismatch !== !log.checksum.ok) log.warnings.push('INTERNAL: page checksum verdict disagrees with harness re-implementation');
    if (!pageSaysMismatch && log.checksum.ok) return;
    if (policy === 'warn') {
      // Exactly what the site does: the warning is shown, "Randomize" still works.
      log.checksum.mismatchAccepted = true;
      log.warnings.push(`SITE-POLICY: input checksum ${hex32(computed)} != expected ${hex32(EXPECTED_CHECKSUM)}; the page flagged it ` +
        `(${engine === 'ui' ? 'rendered "CHECKSUM MISMATCH"' : 'ue(Ce(), rom) !== Ce().OQ'}) and, like the site, generation proceeds ` +
        '(checksumPolicy=warn; expected e.g. for a QoL-patched clean ROM, order QoL -> Fuse).');
      return;
    }
    if (!debugSkip) {
      throw new FuseHeadlessError('CHECKSUM_MISMATCH',
        `input checksum ${hex32(computed)} != expected ${hex32(EXPECTED_CHECKSUM)}; the page's own check flagged it (${engine === 'ui' ? 'rendered "CHECKSUM MISMATCH / Loaded rom may be corrupt, please load a clean rom"' : 'ue(Ce(), rom) !== Ce().OQ'}). ` +
        'The site would still allow "Randomize"; this oracle refuses. Use checksumPolicy "warn" (--checksum-policy warn) for site behaviour ' +
        'with an input that is expected to differ (e.g. QoL -> Fuse), or FUSE_DEBUG_SKIP_CHECKSUM=1 to proceed anyway (DEBUG ONLY).');
    }
    log.warnings.push('DEBUG: FUSE_DEBUG_SKIP_CHECKSUM set - proceeding with a ROM that fails the checksum (output is NOT a valid reference)');
  };
  let seedArg = o.seed;
  if (o.preset && (seedArg === undefined || seedArg === null)) {
    const m = parseQueryLikePage(log.query); // preset path: a seed= in the query is typed into the seed box
    if (m.has('seed')) seedArg = m.get('seed');
  }
  const args = { romBytes, query: log.query, preset: o.preset, seed: seedArg, userPatches: o.userPatches || [], trace: !!o.trace, rollNew: !!o.rollNew, timeoutMs: o.timeoutMs || 120000, bundlePath: o.bundlePath, onConsole: o.onConsole };
  try {
    const res = engine === 'direct' ? await generateDirect(args, log) : await generateUI(args, log);
    log.output = { size: res.rom.length, filename: res.filename };
    return { rom: res.rom, filename: res.filename, spoiler: undefined, log: finalizeLog(log) };
  } catch (e) {
    const err = e instanceof FuseHeadlessError ? e : Object.assign(new FuseHeadlessError('HARNESS', e.message), { cause: e });
    err.report = finalizeLog(log);
    if (err.cause) err.report.error = describeError(err.cause);
    throw err;
  }
}

function finalizeLog(log) {
  const lines = log.consoleLines || [];
  log.console = lines;
  log.generationConsole = log.generationLogStart != null ? lines.slice(log.generationLogStart) : [];
  log.lastStage = log.trace && log.trace.length ? log.trace[log.trace.length - 1].stage : null;
  delete log.consoleLines;
  delete log.gate;
  return log;
}

/** Ask the real UI which share-link query a preset corresponds to (select preset, read "Share Link"). */
async function presetQuery(name, { bundlePath, timeoutMs = 120000, rom } = {}) {
  const src = readBundle(bundlePath);
  const P = newPage({ src, query: '' });
  try {
    await loadRomIntoPage(P, rom ? normalizeRom(rom) : new Uint8Array(ROM_SIZE), timeoutMs);
    const sel = q$(P.w, 'select').find((s) => Array.from(s.options).some((op) => op.value === 'ChoosePreset'));
    if (!Array.from(sel.options).some((op) => op.value === name)) throw new FuseHeadlessError('ARGS', `unknown preset "${name}"`);
    setReactValue(P.w, sel, name, 'change');
    const link = shareLinkOf(P.w);
    return link.slice(link.indexOf('?') + 1).split('&').filter((p) => !p.startsWith('seed=')).join('&');
  } finally { P.dom.window.close(); }
}

/** Preset names in UI order (jt().sz, pretty/fuse.js 1642-1643), read from the rendered dropdown. */
async function listPresets({ bundlePath, timeoutMs = 120000 } = {}) {
  const P = newPage({ src: readBundle(bundlePath), query: '' });
  try {
    await loadRomIntoPage(P, new Uint8Array(ROM_SIZE), timeoutMs);
    const sel = q$(P.w, 'select').find((s) => Array.from(s.options).some((op) => op.value === 'ChoosePreset'));
    return Array.from(sel.options).map((op) => op.value).filter((v) => v !== 'ChoosePreset');
  } finally { P.dom.window.close(); }
}

/** Run both engines on the same input and compare ROM bytes / generation console logs. */
async function crosscheck(o) {
  const run = async (engine) => { try { return { ok: true, r: await generate({ ...o, engine }) }; } catch (e) { return { ok: false, e }; } };
  const a = await run('ui'); const b = await run('direct');
  const logOf = (x) => (x.ok ? x.r.log.generationConsole : (x.e.report ? x.e.report.generationConsole : []));
  const la = logOf(a); const lb = logOf(b);
  const sameLog = la.length === lb.length && la.every((l, i) => l === lb[i]);
  let sameRom = null; let firstDiff = null;
  if (a.ok && b.ok) {
    sameRom = a.r.rom.length === b.r.rom.length;
    for (let i = 0; i < Math.min(a.r.rom.length, b.r.rom.length); i++) if (a.r.rom[i] !== b.r.rom[i]) { sameRom = false; firstDiff = i; break; }
  }
  const errA = a.ok ? null : (a.e.report && a.e.report.error ? a.e.report.error.name + ': ' + a.e.report.error.message : a.e.message);
  const errB = b.ok ? null : (b.e.report && b.e.report.error ? b.e.report.error.name + ': ' + b.e.report.error.message : b.e.message);
  return { uiOk: a.ok, directOk: b.ok, sameLog, logLines: [la.length, lb.length], sameRom, firstDiff, sameError: !a.ok && !b.ok ? errA === errB : null, errors: [errA, errB], results: [a, b] };
}

// ----------------------------------------------------------------------------------------------
// self-test on synthetic data (no ROM available in this project)
// ----------------------------------------------------------------------------------------------

/** Deterministic xorshift32 fill (seed 0x12345678). */
function syntheticRom(kind = 'xorshift') {
  const b = new Uint8Array(ROM_SIZE);
  if (kind === 'zero') return b;
  if (kind === 'ff') return b.fill(0xff);
  let x = 0x12345678;
  for (let i = 0; i < b.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x & 0xff; }
  return b;
}

/**
 * DEBUG ONLY: make the synthetic ROM pass the item write-back stage by forcing the entity "type"
 * byte (+5, see EntityView mu at pretty/fuse.js 9496-9498) of every ItemLocation entity to 4
 * (EntityView$.aI, the pickup type). Addresses come from the page's own table Xm().pi[*].Fz.
 */
function debugSynthItemEntities(rom, bundlePath) {
  const D = newDirectContext({ src: readBundle(bundlePath) });
  const pi = D.R('Xm().pi'); const aI = D.R('Vu().aI'); let n = 0;
  for (let it = pi.o(); it.j();) { const kv = it.i(); const loc = kv.D ? kv.D() : kv.K(); rom[(loc.Fz & 0x1ffffff) + 5] = aI; n++; }
  return n;
}

async function selftest({ debugSkipChecksum = false, debugSynthItemEntities: synthEntities = false, query = 'seed=12345' } = {}) {
  const out = [];
  const say = (s) => { out.push(s); console.log(s); };
  say(`page version (bundle): ${pageVersion()}`);
  say(`expected input checksum: ${EXPECTED_CHECKSUM} (${hex32(EXPECTED_CHECKSUM)})`);
  const rom = syntheticRom('xorshift');
  if (synthEntities) say(`DEBUG synth: forced ${debugSynthItemEntities(rom)} item-location entity type bytes to the pickup type`);
  say(`synthetic 8 MiB xorshift ROM checksum: ${fuseChecksum(rom)} (${hex32(fuseChecksum(rom))})`);
  // 1) default policy: checksum rejection
  try {
    await generate({ rom, query, engine: 'ui', debugSkipChecksum: false });
    say('UNEXPECTED: generation succeeded without debug flag');
  } catch (e) {
    say(`[1] default run (engine ui) -> ${e.code}: ${e.message}`);
    if (e.report) say(`      page-rendered "CHECKSUM MISMATCH" banner observed: ${e.report.checksum.pageWarning}; ROM load took ${e.report.timings.romLoadMs} ms`);
  }
  if (!debugSkipChecksum && !envFlag('FUSE_DEBUG_SKIP_CHECKSUM')) {
    say('(pass --debug-skip-checksum / FUSE_DEBUG_SKIP_CHECKSUM=1 to continue into generation)');
    return out;
  }
  // 2) DEBUG: proceed like a user ignoring the warning; report how far it gets
  for (const engine of ['ui', 'direct']) {
    try {
      const r = await generate({ rom, query, engine, debugSkipChecksum: true, trace: true });
      say(`[2:${engine}] DEBUG run COMPLETED: ${r.filename}, ${r.rom.length} bytes; page warning shown=${r.log.checksum.pageWarning}`);
      const diff = []; for (let i = 0; i < Math.min(rom.length, r.rom.length); i++) if (rom[i] !== r.rom[i]) diff.push(i);
      say(`      bytes changed vs input: ${diff.length}`);
    } catch (e) {
      const rep = e.report || {};
      say(`[2:${engine}] DEBUG run stopped: ${e.code}: ${e.message}`);
      say(`      page checksum warning shown: ${rep.checksum && rep.checksum.pageWarning}; generation console lines: ${(rep.generationConsole || []).length}; last console line: ${JSON.stringify((rep.generationConsole || []).slice(-1)[0])}`);
      say(`      traced stages entered: ${rep.trace ? rep.trace.map((t) => t.stage).join(' > ') || '(none of the traced tweak methods)' : 'n/a'}${rep.traceProblems && rep.traceProblems.length ? ' (trace problems: ' + rep.traceProblems.join('; ') + ')' : ''}`);
      if (rep.error && rep.error.stack) say('      ' + rep.error.stack.split('\n').slice(0, 4).join('\n      '));
    }
  }
  // 3) cross-engine agreement on the same input
  const cc = await crosscheck({ rom, query, debugSkipChecksum: true });
  say(`[3] crosscheck ui vs direct: sameGenerationLog=${cc.sameLog} (${cc.logLines.join(' vs ')} lines), sameError=${cc.sameError}, sameRom=${cc.sameRom}`);
  return out;
}

// ----------------------------------------------------------------------------------------------
// CLI
// ----------------------------------------------------------------------------------------------

async function main(argv) {
  const flags = { patches: [] }; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--seed') flags.seed = argv[++i];
    else if (a === '--preset') flags.preset = argv[++i];
    else if (a === '--patch') flags.patches.push(argv[++i]);
    else if (a === '--engine') flags.engine = argv[++i];
    else if (a === '--report') flags.report = argv[++i];
    else if (a === '--trace') flags.trace = true;
    else if (a === '--crosscheck') flags.crosscheck = true;
    else if (a === '--roll-new') flags.rollNew = true;
    else if (a === '--debug-skip-checksum') flags.debugSkipChecksum = true;
    else if (a === '--checksum-policy') flags.checksumPolicy = argv[++i];
    else if (a === '--checksum-warn') flags.checksumPolicy = 'warn';
    else if (a === '--debug-synth-item-entities') flags.debugSynthItemEntities = true;
    else if (a === '--selftest') flags.selftest = true;
    else if (a === '--presets') flags.presets = true;
    else if (a === '--checksum') flags.checksum = true;
    else if (a === '-h' || a === '--help') flags.help = true;
    else pos.push(a);
  }
  if (flags.help || (!flags.selftest && !flags.presets && !flags.checksum && pos.length < 3)) {
    const lines = fs.readFileSync(__filename, 'utf8').split('\n');
    console.log(lines.slice(2, lines.findIndex((l, i) => i > 2 && l.trim() === '*/')).join('\n'));
    return flags.help ? 0 : 2;
  }
  if (flags.selftest) { await selftest({ debugSkipChecksum: !!flags.debugSkipChecksum || envFlag('FUSE_DEBUG_SKIP_CHECKSUM'), debugSynthItemEntities: !!flags.debugSynthItemEntities, query: pos[0] || 'seed=12345' }); return 0; }
  if (flags.presets) {
    for (const p of await listPresets()) console.log(`${p}\t${await presetQuery(p)}`);
    return 0;
  }
  if (flags.checksum) {
    const b = normalizeRom(new Uint8Array(fs.readFileSync(pos[0])));
    const c = fuseChecksum(b);
    console.log(`${c} ${hex32(c)} ${c === EXPECTED_CHECKSUM ? 'OK' : 'MISMATCH (expected ' + hex32(EXPECTED_CHECKSUM) + ')'}`);
    return c === EXPECTED_CHECKSUM ? 0 : 1;
  }
  const [romPath, query, outPath] = pos;
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const userPatches = flags.patches.map((spec) => {
    const m = /^(.*?)(?::(before|after))?$/.exec(spec);
    return { name: path.basename(m[1]), data: new Uint8Array(fs.readFileSync(m[1])), when: m[2] || 'before' };
  });
  const opts = { rom, query, seed: flags.seed, preset: flags.preset, userPatches, engine: flags.engine || 'ui', trace: !!flags.trace, rollNew: !!flags.rollNew, debugSkipChecksum: flags.debugSkipChecksum ? true : undefined, checksumPolicy: flags.checksumPolicy };
  if (flags.crosscheck) {
    const cc = await crosscheck(opts);
    console.log(JSON.stringify({ uiOk: cc.uiOk, directOk: cc.directOk, sameLog: cc.sameLog, logLines: cc.logLines, sameRom: cc.sameRom, firstDiff: cc.firstDiff, sameError: cc.sameError, errors: cc.errors }, null, 2));
    return cc.sameRom || (cc.sameRom === null && cc.sameError) ? 0 : 1;
  }
  try {
    const r = await generate(opts);
    const dest = outPath === '-' ? path.join(process.cwd(), r.filename) : outPath;
    fs.writeFileSync(dest, r.rom);
    console.error(`wrote ${dest} (${r.rom.length} bytes; site filename ${r.filename}; seed ${r.log.effectiveSeed})`);
    for (const wmsg of r.log.warnings) console.error('warning: ' + wmsg);
    if (flags.report) fs.writeFileSync(flags.report, JSON.stringify(r.log, null, 2));
    return 0;
  } catch (e) {
    console.error(`${e.code || 'ERROR'}: ${e.message}`);
    if (flags.report && e.report) fs.writeFileSync(flags.report, JSON.stringify(e.report, null, 2));
    return e.code === 'CHECKSUM_MISMATCH' ? 3 : 1;
  }
}

module.exports = {
  generate, crosscheck, presetQuery, listPresets, selftest,
  fuseChecksum, normalizeRom, buildQuery, parseQueryLikePage, pageVersion, syntheticRom,
  debugSynthItemEntities, FuseHeadlessError,
  ROM_SIZE, EXPECTED_CHECKSUM, TRACE_TABLE,
};

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e && e.stack || e); process.exit(1); });
}
