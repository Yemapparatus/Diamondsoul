#!/usr/bin/env node
'use strict';
/*
 * qol-headless.js - reference oracle for the CopperSoul QoL patcher (https://coppersoulqol.surge.sh/).
 *
 * It runs the ORIGINAL bundle research/qol/assets/index-BvE3OyEr.js (Vite + React 19, esbuild-minified)
 * inside jsdom. The bundle text is evaluated unchanged; the only additions are
 *   - a prologue  `(function(){"use strict";`   (ES modules are strict; the bundle has no import/export),
 *   - an epilogue that copies module-scope bindings (patcher class $M, reducer Lh, click handler yh, ...)
 *     to window.__QOL__ and defines presetAction(p) whose body is the bundle's own
 *     `switch(o.preset){...}` preset block, cut out of the bundle text at runtime and re-evaluated
 *     in the same scope (so the preset objects come from the original code, not a re-typed copy).
 * Browser side effects are shimmed: window.Blob is replaced by a capturing Blob (the downloaded
 * bytes are read from it), URL.createObjectURL/revokeObjectURL are stubbed, and anchor clicks only
 * record the download file name (jsdom cannot navigate to blob: URLs).
 *
 * Three harness changes, none of which changes what the original code computes (docs/re/qol-engine.md 16.1):
 *   - the input CRC32: loadROM's `checksum` is the page's own CRC32 of the whole input (Q.Jn, ~110 ms for
 *     8 MiB), a pure function of the bytes. It is memoized by length + sha1 of the bytes, never by object
 *     identity (callers mutate copies). AOS_QOL_CRC_MEMO=off (or AOS_CACHE=off, AOS_REFERENCE=1) computes it
 *     live on every call; =verify computes it live too and throws if the memo disagrees.
 *   - direct mode copies the downloaded bytes out of the captured Blob and then drops the capture, so the
 *     environment no longer keeps every output ROM (+8 MiB per call). createObjectURL numbers its URLs with
 *     its own counter, so the page sees the same URL sequence as before.
 *   - direct mode does not schedule the click handler's last step, a 1 s timer that re-enables the button
 *     (runClickHandler). Its closure holds the settings and so the input ROM, and a synchronous caller never
 *     lets it fire: every distinct input stayed alive (+8 MiB each; the exhaustive tier's qol.test.ts worker
 *     crashed out of memory on 2026-10-23). The timer runs after the download is captured.
 *
 * Two ways to patch:
 *   patch(rom, options)            synchronous "direct" mode: builds the settings object with the
 *                                  app's own reducer (Lh) + default factory (aa) + preset block, then
 *                                  calls the app's own click handler yh(settings)(event).
 *   await patchViaUI(rom, options) drives the rendered React UI: settings via the app's share-URL
 *                                  query (?flags=&st=&ebans=&sbans=&m=&h=&ch=), preset via the
 *                                  <select>, Mute BGM via localStorage, ROM via the file <input>,
 *                                  then clicks "Download patched ROM". Used to cross-check direct mode.
 *
 * options (direct mode; all optional; applied in this order, like a user would click them):
 *   filename           input file name (only affects the suggested output name)
 *   preset             0 | 1 | 2 | "none" | "CopperSoul" | "IronSoul"   (applied first; a preset
 *                      RESETS every other setting, exactly like the UI)
 *   muteBGM            boolean            (UI: "Mute BGM", persisted in localStorage)
 *   character          0 | 1 | "SOMA" | "SHANOA"   (dispatches setCharacter: choosing Shanoa also
 *                      sets the starting stats to 280/50/10/0/11/9, as the UI does)
 *   startingStats      {hp, mp, strength, constitution, intelligence, luck} (partial ok, each key
 *                      dispatched as updateStat -> clamped like the UI number boxes)
 *   enableSuspendsWithoutSaving, enableAutoEquipItems, enableBossKillGearReset,
 *   enableSaveHealOncePerArea, enableAutoConsumeDuplicates, enableIngameTracker, enableWeaponBox,
 *   enableRevealBestiary, enableAllBosses, enableDisableEquipping, enableDownToSave, enableSoftcore,
 *   enableDoppelganger, enableHODQuicksave            booleans
 *   minaHeal           0 default | 1 one-time heal | 2 disabled
 *   hammerShop         0 default | 1 max 1 item    | 2 disabled
 *   equipmentBans      {weapons:[id|name...], armor:[id|name...]}  or {bytes: <13-byte hex | number[]>}
 *                      or {ebans: "<app query-string value>"}  (REPLACES the preset's list)
 *   soulBans           {red:[...], blue:[...], yellow:[...]} or {bytes: <15-byte hex>} or {sbans: "..."}
 *                      (REPLACES the preset's list)
 *   debugSynthNameTables  [DEBUG-SYNTH] boolean: before patching, overwrite the 5 item/soul name
 *                      tables of a COPY of the input with synthetic AoS-style entries
 *                      (01 00 <ascii> 06 0A). Needed only for SYNTHETIC ROMs: the ban-rename routine
 *                      (#ti) scans the real name tables and throws on random data.
 *
 * CLI:  node tools/re/qol-headless.js <in.gba> <options.json> <out.gba> [--ui] [--debug-synth-names]
 *       options.json may be "-" or "{}" for defaults.
 *
 * Library: const q = require('./tools/re/qol-headless.js');
 *          q.patch(romU8, opts) -> Uint8Array ; q.patchTraced(romU8, opts) -> {bytes, trace} ;
 *          await q.patchViaUI(romU8, opts) -> {bytes, state, url, downloadName} ;
 *          q.synthRom(size, seed) ; q.getInternals() ; q.closeEnv()
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const BUNDLE = path.join(ROOT, 'research', 'qol', 'assets', 'index-BvE3OyEr.js');
const BUNDLE_SHA256 = '2a3abb45f40d19b9e6ac966c06abd15a9e4840df5ab8d5fe6b425dd9241d3b7d';
const SITE = 'https://coppersoulqol.surge.sh/';

// module-scope bindings of the bundle that are exported to window.__QOL__ (names as minified)
const EXPORT_NAMES = [
  '$M',  // patcher class (constructor(rom) ; .bytes ; feature methods)
  'JM',  // free-space allocator state {germanBestiaryFlavorText, dacoEndROM}
  'yh',  // click handler factory: yh(settings) -> (event) => download
  'Lh',  // settings reducer
  'aa',  // default settings factory
  'n2', 'wA', '$n', // starting-stats: default factory, Soma stats class, Shanoa stats class
  'AA',  // equipment ban bitfield class (13 bytes)
  'x1',  // soul ban bitfield class (15 bytes)
  'b',   // {WEAPONS, ARMOR_ACCESSORIES} name->id
  'R',   // {RED, BLUE, YELLOW} name->id
  'dt',  // {SOMA:0, SHANOA:1}
  'ei',  // presets {COPPER_SOUL:1, IRON_SOUL:2}
  'H', 'Cl', 'WM', 'qM', 'XM', 'KM', // blob / query-string codec (base64url + RLE)
  'Jn',  // CRC32
  's2',  // Shanoa data blobs {gbaAddress: Uint8Array}
  'h',   // Shanoa tables (weaponData, redSoulData, constants)
  '$1',  // sound-effect table constants
  'xA',  // sound-effect pointer constants
  'u2',  // flag order of the "flags" query parameter
  'Gh',  // App component
];

const FLAG_ACTIONS = {
  enableSuspendsWithoutSaving: 'toggleEnableSuspend',
  enableAutoEquipItems: 'toggleAutoEquipItems',
  enableBossKillGearReset: 'toggleGearReset',
  enableSaveHealOncePerArea: 'toggleSaveHealOncePerArea',
  enableAutoConsumeDuplicates: 'toggleAutoConsumeDuplicates',
  enableIngameTracker: 'toggleIngameTracker',
  enableWeaponBox: 'toggleWeaponBox',
  enableRevealBestiary: 'toggleRevealBestiary',
  enableAllBosses: 'toggleAllBosses',
  enableDisableEquipping: 'toggleDisableEquipping',
  enableDownToSave: 'toggleDownToSave',
  enableSoftcore: 'toggleSoftcore',
  enableHODQuicksave: 'toggleHODQuicksave',
  enableDoppelganger: 'toggleDoppelganger',
};
const STAT_KEYS = ['hp', 'mp', 'strength', 'constitution', 'intelligence', 'luck'];

// [DEBUG-SYNTH] file offsets of the name tables scanned by the ban-rename routine (#ti), see $M.soulBans /
// $M.equipItemsOnPickup: ti(994592, weapons, 14), ti(995556, armor, 14), ti(996404, red, 17),
// ti(997320, blue, 17), ti(997716, yellow, 17).
const NAME_TABLES = [
  { key: 'weapons', offset: 994592, group: 'WEAPONS', idBase: 0 },
  { key: 'armor', offset: 995556, group: 'ARMOR_ACCESSORIES', idBase: 0 },
  { key: 'red', offset: 996404, group: 'RED', idBase: 1 },
  { key: 'blue', offset: 997320, group: 'BLUE', idBase: 1 },
  { key: 'yellow', offset: 997716, group: 'YELLOW', idBase: 1 },
];

function requireJsdom() {
  try { return require('jsdom'); } catch (e) { return require(path.join(ROOT, 'tools', 'node_modules', 'jsdom')); }
}

let bundleCache = null;
function loadBundle() {
  if (bundleCache) return bundleCache;
  const src = fs.readFileSync(BUNDLE, 'utf8');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE)).digest('hex');
  if (sha !== BUNDLE_SHA256) process.emitWarning(`qol-headless: bundle sha256 ${sha} != expected ${BUNDLE_SHA256}`);
  // cut the preset block out of the original text (used verbatim, see header)
  const anchor = 'switch(o.preset){';
  const start = src.indexOf(anchor);
  if (start < 0 || src.indexOf(anchor, start + 1) >= 0) throw new Error('preset switch anchor not found exactly once');
  const end = matchBrace(src, start + anchor.length - 1);
  const presetSwitch = src.slice(start, end + 1);
  bundleCache = { src, sha, presetSwitch };
  return bundleCache;
}

function matchBrace(s, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') { // skip string literal (no template expressions in this block)
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  throw new Error('unbalanced braces');
}

/** Create a jsdom window with the original bundle evaluated in it. */
function createEnv({ search = '', localStorage: ls = {}, onLog = null } = {}) {
  const { JSDOM, VirtualConsole } = requireJsdom();
  const { src, presetSwitch } = loadBundle();
  const logs = [];
  const vc = new VirtualConsole();
  const push = (lvl) => (...a) => { const m = a.map(String).join(' '); logs.push([lvl, m]); if (onLog) onLog(lvl, m); };
  vc.on('jsdomError', (e) => push('jsdomError')(e && e.message ? e.message : e));
  for (const lvl of ['log', 'info', 'warn', 'error', 'debug']) vc.on(lvl, push(lvl));
  const dom = new JSDOM('<!doctype html><html><head><title>CopperSoul QoL Patch</title></head><body><div id="root"></div></body></html>', {
    url: SITE + (search ? (search[0] === '?' ? search : '?' + search) : ''),
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const w = dom.window;
  for (const [k, v] of Object.entries(ls)) w.localStorage.setItem(k, v);

  // ---- download capture shims ----
  const captured = [];
  let downloads = 0; // URL numbering: unaffected by direct mode dropping its captures (runClickHandler)
  class CapturingBlob {
    constructor(parts = [], opts = {}) {
      this.parts = Array.from(parts);
      this.type = opts.type || '';
      this.size = this.parts.reduce((n, p) => n + (p.byteLength !== undefined ? p.byteLength : String(p).length), 0);
    }
  }
  w.Blob = CapturingBlob;
  w.URL.createObjectURL = (blob) => { captured.push({ blob }); return 'blob:' + SITE + (++downloads); };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () {
    if (captured.length) captured[captured.length - 1].downloadName = this.download;
  };

  const epilogue = [
    '',
    ';window.__QOL__={' + EXPORT_NAMES.map((n) => `${JSON.stringify(n)}:(typeof ${n}==="undefined"?void 0:${n})`).join(',') + '};',
    'window.__QOL__.presetAction=function(__p){var __cap=null;var T=function(a){__cap=a};var o={preset:__p};' + presetSwitch + ';return __cap};',
  ].join('\n');
  w.eval('(function(){"use strict";\n' + src + epilogue + '\n})();');
  const Q = w.__QOL__;
  for (const n of EXPORT_NAMES) if (Q[n] === undefined) throw new Error('bundle binding not found: ' + n);
  const env = { dom, window: w, Q, captured, logs, tracer: null, closed: false };
  installTracer(env);
  env.close = () => { if (!env.closed) { env.closed = true; w.close(); } };
  return env;
}

// ---------------------------------------------------------------------------------------------
// tracing (optional; wrappers call the original methods unchanged, they only observe)
// ---------------------------------------------------------------------------------------------
const NON_FEATURE = new Set(['constructor', 'seek', 'write', 'getCurrentPosition', 'bl', 'test']);
function installTracer(env) {
  const P = env.Q.$M.prototype;
  const features = Object.getOwnPropertyNames(P).filter((n) => typeof P[n] === 'function' && !NON_FEATURE.has(n));
  env.featureMethods = features;
  for (const name of features) {
    const orig = P[name];
    P[name] = function (...args) {
      const t = env.tracer;
      if (!t) return orig.apply(this, args);
      const top = t.stack.length === 0;
      const before = top ? this.bytes.slice() : null;
      t.stack.push(name);
      t.calls.push({ feature: name, depth: t.stack.length - 1, args: JSON.parse(JSON.stringify(args || [])) });
      try { return orig.apply(this, args); } finally {
        t.stack.pop();
        if (top) t.featureDiffs.push({ feature: name, ranges: diffRanges(before, this.bytes) });
      }
    };
  }
  const origWrite = P.write;
  P.write = function (n) {
    const t = env.tracer;
    if (!t) return origWrite.call(this, n);
    const start = this.cursor;
    const r = origWrite.call(this, n);
    t.writes.push({ feature: t.stack[t.stack.length - 1] || '(constructor)', start, end: this.cursor, data: Buffer.from(this.bytes.slice(start, this.cursor)) });
    return r;
  };
  const J = env.Q.JM.prototype;
  const origSet = J.set;
  J.set = function (n, r) {
    const t = env.tracer;
    if (t) t.allocs.push({ feature: t.stack[t.stack.length - 1] || '(constructor)', region: n, start: this[n], end: r });
    return origSet.call(this, n, r);
  };
}

function diffRanges(a, b, mergeGap = 0) {
  const out = [];
  const n = Math.max(a.length, b.length);
  let i = 0;
  while (i < n) {
    if (a[i] === b[i]) { i++; continue; }
    let j = i + 1;
    for (;;) {
      while (j < n && a[j] !== b[j]) j++;
      let k = j;
      while (k < n && k - j < mergeGap + 1 && a[k] === b[k]) k++;
      if (mergeGap > 0 && k < n && k - j <= mergeGap && a[k] !== b[k]) { j = k; continue; }
      break;
    }
    out.push([i, j]); // [start, endExclusive) file offsets
    i = j;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// settings construction (direct mode) - everything goes through the app's reducer Lh
// ---------------------------------------------------------------------------------------------
let directEnv = null;
function getEnv() {
  if (!directEnv || directEnv.closed) directEnv = createEnv();
  return directEnv;
}
function closeEnv() { if (directEnv) directEnv.close(); directEnv = null; }
function getInternals() { return getEnv().Q; }

function presetId(Q, p) {
  if (p === undefined || p === null || p === 0 || p === 'none' || p === '') return 0;
  if (typeof p === 'number') return p;
  const k = String(p).toLowerCase().replace(/[^a-z]/g, '');
  if (k === 'coppersoul') return Q.ei.COPPER_SOUL;
  if (k === 'ironsoul') return Q.ei.IRON_SOUL;
  throw new Error('unknown QoL preset: ' + p);
}
function characterId(Q, c) {
  if (typeof c === 'number') return c;
  const k = String(c).toUpperCase();
  if (k in Q.dt) return Q.dt[k];
  throw new Error('unknown character: ' + c);
}
function resolveId(map, v, what) {
  if (typeof v === 'number') return v;
  if (Object.prototype.hasOwnProperty.call(map, v)) return map[v];
  const lc = String(v).toLowerCase();
  for (const k of Object.keys(map)) if (k.toLowerCase() === lc) return map[k];
  throw new Error(`unknown ${what}: ${v}`);
}
function toBytes(v) {
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return Uint8Array.from(v);
  if (typeof v === 'string') return Uint8Array.from(Buffer.from(v.replace(/[^0-9a-f]/gi, ''), 'hex'));
  throw new Error('bad byte value');
}

// The page's CRC32 of the input (Q.Jn, a pure function of the bytes; see the header), memoized by length + sha1.
const CRC_MEMO_MAX = 16;
const crcMemo = new Map(); // `${type}:${length}:${sha1}` -> Q.Jn(bytes); least recently used first
const crcStats = { hits: 0, misses: 0, verified: 0, live: 0 };
function crcMemoMode() {
  const e = process.env;
  if (e.AOS_REFERENCE === '1' || String(e.AOS_CACHE || '').toLowerCase() === 'off') return 'off';
  const m = String(e.AOS_QOL_CRC_MEMO || 'use').toLowerCase();
  if (m === 'off' || m === '0' || m === 'false') return 'off';
  return m === 'verify' ? 'verify' : 'use';
}
function inputCrc32(Q, rom) {
  const mode = crcMemoMode();
  if (mode === 'off' || !ArrayBuffer.isView(rom) || typeof rom.length !== 'number') { crcStats.live++; return Q.Jn(rom); }
  const bytes = new Uint8Array(rom.buffer, rom.byteOffset, rom.byteLength);
  const key = Object.prototype.toString.call(rom) + ':' + rom.length + ':' + crypto.createHash('sha1').update(bytes).digest('hex');
  if (crcMemo.has(key)) {
    const v = crcMemo.get(key);
    crcMemo.delete(key);
    crcMemo.set(key, v);
    crcStats.hits++;
    if (mode === 'verify') {
      const live = Q.Jn(rom);
      if (live !== v) throw new Error(`qol-headless: memoized input CRC32 ${v} differs from the live value ${live}`);
      crcStats.verified++;
    }
    return v;
  }
  crcStats.misses++;
  const v = Q.Jn(rom);
  crcMemo.set(key, v);
  if (crcMemo.size > CRC_MEMO_MAX) crcMemo.delete(crcMemo.keys().next().value);
  return v;
}
/** Counters of the input-CRC32 memo (hits, misses, verified hits, live computations with the memo off). */
function crcMemoStats() { return { ...crcStats, entries: crcMemo.size }; }

function buildSettings(env, rom, options = {}) {
  const Q = env.Q;
  // "Mute BGM" is persisted by the app in localStorage (Hh/Yh) and would leak between runs in a reused env:
  // start every build from an empty localStorage so that only options.muteBGM decides.
  env.window.localStorage.clear();
  let st = { rom: new Uint8Array(0), outFile: 'aos_csqol.gba', checksum: '', ...Q.aa(), ...Q.aa() }; // = Gh initial state with empty query
  const dispatch = (a) => { st = Q.Lh(st, a); };
  dispatch({ setting: 'loadROM', value: { filename: options.filename || 'aos.gba', filesize: rom.length, data: rom, checksum: inputCrc32(Q, rom).toString(16) } });
  const p = presetId(Q, options.preset);
  if (p) {
    const a = Q.presetAction(p);
    if (!a) throw new Error('preset block produced no action for ' + p);
    dispatch(a); // exactly what the preset useEffect dispatches
    st.preset = p;
  }
  if (options.muteBGM !== undefined) dispatch({ setting: 'toggleMuteBGM', value: !!options.muteBGM });
  if (options.character !== undefined) dispatch({ setting: 'setCharacter', value: characterId(Q, options.character) });
  if (options.startingStats) for (const k of STAT_KEYS) if (options.startingStats[k] !== undefined) dispatch({ setting: 'updateStat', value: { stat: k, value: options.startingStats[k] } });
  for (const [k, act] of Object.entries(FLAG_ACTIONS)) if (options[k] !== undefined) dispatch({ setting: act, value: !!options[k] });
  if (options.minaHeal !== undefined) dispatch({ setting: 'setMinaHeal', value: options.minaHeal | 0 });
  if (options.hammerShop !== undefined) dispatch({ setting: 'setHammerShop', value: options.hammerShop | 0 });
  if (options.equipmentBans) {
    const e = options.equipmentBans;
    if (e.bytes !== undefined || e.ebans !== undefined) dispatch({ setting: 'set', value: { equipmentBans: new Q.AA(e.ebans !== undefined ? Q.H(e.ebans) : toBytes(e.bytes)) } });
    else {
      dispatch({ setting: 'set', value: { equipmentBans: new Q.AA() } });
      for (const v of e.weapons || []) dispatch({ setting: 'setEquipmentBan', value: { type: Q.AA.TYPE_WEAPON, id: resolveId(Q.b.WEAPONS, v, 'weapon'), on: true } });
      for (const v of e.armor || []) dispatch({ setting: 'setEquipmentBan', value: { type: Q.AA.TYPE_ARMACC, id: resolveId(Q.b.ARMOR_ACCESSORIES, v, 'armor/accessory'), on: true } });
    }
  }
  if (options.soulBans) {
    const s = options.soulBans;
    if (s.bytes !== undefined || s.sbans !== undefined) dispatch({ setting: 'set', value: { soulBans: new Q.x1(s.sbans !== undefined ? Q.H(s.sbans) : toBytes(s.bytes)) } });
    else {
      dispatch({ setting: 'set', value: { soulBans: new Q.x1() } });
      for (const v of s.red || []) dispatch({ setting: 'setSoulBan', value: { type: Q.x1.TYPE_RED, id: resolveId(Q.R.RED, v, 'red soul'), on: true } });
      for (const v of s.blue || []) dispatch({ setting: 'setSoulBan', value: { type: Q.x1.TYPE_BLUE, id: resolveId(Q.R.BLUE, v, 'blue soul'), on: true } });
      for (const v of s.yellow || []) dispatch({ setting: 'setSoulBan', value: { type: Q.x1.TYPE_YELLOW, id: resolveId(Q.R.YELLOW, v, 'yellow soul'), on: true } });
    }
  }
  return st;
}

/** Serialisable view of a settings object (for logs / docs). */
function describeSettings(st) {
  const o = {};
  for (const [k, v] of Object.entries(st)) {
    if (k === 'rom') o.romLength = v.length;
    else if (v && v.bytes) o[k] = Buffer.from(v.bytes).toString('hex');
    else if (v && v.data) o[k] = { hp: v.hp, mp: v.mp, strength: v.strength, constitution: v.constitution, intelligence: v.intelligence, luck: v.luck };
    else o[k] = v;
  }
  return o;
}

// ---------------------------------------------------------------------------------------------
// [DEBUG-SYNTH] synthetic ROM helpers (no game ROM is available)
// ---------------------------------------------------------------------------------------------
/** Deterministic pseudo-random fill (xorshift32). */
function synthRom(size = 0x800000, seed = 1) {
  const out = new Uint8Array(size);
  let x = (seed >>> 0) || 0x9E3779B9;
  for (let i = 0; i < size; i += 4) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    out[i] = x & 255; out[i + 1] = (x >>> 8) & 255; out[i + 2] = (x >>> 16) & 255; out[i + 3] = x >>> 24;
  }
  return out;
}

/**
 * [DEBUG-SYNTH] Overwrite the five name tables with synthetic entries "01 00 <name> 06 0A" (zero-padded to an
 * even length; same framing as the strings the patcher itself writes, e.g. 01 00 "Weapon Box" 06 0A), names
 * taken from the bundle's own enums, plus a terminating "01 00" marker. Returns a copy.
 * The layout is an assumption that merely satisfies the rename routine's scanner; it is NOT the real data.
 */
function debugSynthNameTables(rom, Q = getInternals()) {
  const out = Uint8Array.from(rom);
  const groups = { ...Q.b, ...Q.R };
  const layout = [];
  for (const t of NAME_TABLES) {
    const map = groups[t.group];
    const byId = {};
    for (const [name, id] of Object.entries(map)) byId[id] = name;
    const maxId = Math.max(...Object.values(map));
    let p = t.offset;
    for (let id = t.idBase; id <= maxId; id++) {
      const name = byId[id] !== undefined ? byId[id] : `Unused${id}`;
      const ent = [1, 0, ...Buffer.from(name, 'latin1'), 0x06, 0x0A];
      if (ent.length & 1) ent.push(0);
      out.set(ent, p);
      p += ent.length;
    }
    out.set([1, 0], p); p += 2;
    layout.push({ table: t.key, start: t.offset, end: p, entries: maxId - t.idBase + 1 });
  }
  for (let i = 0; i + 1 < layout.length; i++) if (layout[i].end > layout[i + 1].start) throw new Error(`[DEBUG-SYNTH] ${layout[i].table} table overlaps ${layout[i + 1].table}`);
  out.synthLayout = layout;
  return out;
}

// ---------------------------------------------------------------------------------------------
// patching
// ---------------------------------------------------------------------------------------------
/** The app's own "Download patched ROM" onClick on `st`: the downloaded bytes, copied out (see the header). */
function runClickHandler(env, st) {
  const before = env.captured.length;
  const ev = { target: { classList: { add() {}, remove() {} } } };
  const w = env.window;
  const setTimeout0 = w.setTimeout;
  // only the button re-enable timer looks setTimeout up here (React's scheduler kept its own reference at load)
  w.setTimeout = () => 0;
  try {
    env.Q.yh(st)(ev);
  } finally {
    w.setTimeout = setTimeout0;
  }
  if (env.captured.length !== before + 1) throw new Error('patcher did not produce a download');
  const bytes = capturedBytes(env.captured[env.captured.length - 1]);
  env.captured.length = before; // the bytes are copied out: do not keep the 8 MiB capture (see the header)
  return bytes;
}
function capturedBytes(c) {
  const part = c.blob.parts[0];
  return new Uint8Array(Buffer.from(part.buffer, part.byteOffset, part.byteLength)); // copy out of the jsdom realm
}

function prepRom(rom, options) {
  if (!(rom instanceof Uint8Array)) rom = new Uint8Array(rom);
  return options && options.debugSynthNameTables ? debugSynthNameTables(rom, getInternals()) : rom;
}

/** Direct mode. Returns the patched ROM bytes (same length as the input; the patcher never resizes). */
function patch(rom, options = {}) {
  const env = getEnv();
  rom = prepRom(rom, options);
  const st = buildSettings(env, rom, options);
  return runClickHandler(env, st);
}

/** Direct mode with tracing of every write()/allocation and per-feature byte diffs. */
function patchTraced(rom, options = {}) {
  const env = getEnv();
  rom = prepRom(rom, options);
  const st = buildSettings(env, rom, options);
  env.tracer = { stack: [], calls: [], writes: [], allocs: [], featureDiffs: [] };
  try {
    const bytes = runClickHandler(env, st);
    return { bytes, input: rom, settings: describeSettings(st), trace: env.tracer };
  } finally { env.tracer = null; }
}

/** Share-URL query exactly as the app's own encoder builds it (Gh: n(m)), using the bundle's Cl/u2. */
function encodeQuery(st, Q = getInternals()) {
  const F = new URLSearchParams();
  let U = 0;
  Q.u2.forEach((k, i) => { if (st[k]) U |= 1 << i; });
  const flags = new Uint8Array(4).map((_, i) => (U >> (8 * i)) & 255);
  if (flags.some((x) => x)) F.set('flags', Q.Cl(flags));
  if (!st.startingStats.isVanilla()) F.set('st', Q.Cl(st.startingStats.data));
  if (st.equipmentBans.bytes.some((x) => x)) F.set('ebans', Q.Cl(st.equipmentBans.bytes));
  if (st.soulBans.bytes.some((x) => x)) F.set('sbans', Q.Cl(st.soulBans.bytes));
  if (st.minaHeal) F.set('m', st.minaHeal);
  if (st.hammerShop) F.set('h', st.hammerShop);
  if (st.character) F.set('ch', st.character);
  return F.toString();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what, timeoutMs = 10000) {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for ' + what);
    await sleep(5);
  }
}

/** Read the App's reducer state out of the React fiber tree (introspection only). */
function readAppState(env) {
  const root = env.window.document.getElementById('root');
  const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
  if (!key) return null;
  const hostRoot = root[key];
  const stack = [hostRoot && hostRoot.stateNode && hostRoot.stateNode.current ? hostRoot.stateNode.current : hostRoot]; // FiberRoot.current
  const seen = new Set();
  while (stack.length) {
    const f = stack.pop();
    if (!f || seen.has(f)) continue;
    seen.add(f);
    for (let hk = f.memoizedState; hk && typeof hk === 'object' && 'next' in hk; hk = hk.next) {
      const s = hk.memoizedState;
      if (s && typeof s === 'object' && 'outFile' in s && 'soulBans' in s) return s;
    }
    if (f.child) stack.push(f.child);
    if (f.sibling) stack.push(f.sibling);
  }
  return null;
}

/**
 * UI mode: drive the rendered app. Non-preset options are converted to the app's share-URL query
 * (the app's own URL parser reads them on mount); `query` may be given verbatim instead.
 * A preset is chosen with the <select> (and, like in the UI, resets everything else; so a preset can not be
 * combined with other options in this mode). muteBGM goes through localStorage like the real page.
 */
async function patchViaUI(rom, options = {}) {
  rom = prepRom(rom, options);
  const Qd = getInternals();
  let query = options.query;
  const p = presetId(Qd, options.preset);
  if (query === undefined) {
    const { preset, muteBGM, filename, debugSynthNameTables: _d, ...rest } = options;
    if (p && Object.keys(rest).length) throw new Error('patchViaUI: a preset resets all other settings; combine them in direct mode');
    query = encodeQuery(buildSettings(getEnv(), rom, rest), Qd);
  }
  const ls = {};
  if (options.muteBGM) ls.muteBGM = 'true';
  const env = createEnv({ search: query, localStorage: ls });
  try {
    const w = env.window;
    const doc = w.document;
    const button = await waitFor(() => doc.querySelector('button.save-patch-button'), 'patch button');
    await waitFor(() => readAppState(env), 'app state');
    if (p) {
      const sel = Array.from(doc.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.textContent === 'CopperSoul'));
      sel.value = String(p);
      sel.dispatchEvent(new w.Event('change', { bubbles: true }));
      await waitFor(() => { const s = readAppState(env); return s && s.preset === p && s.enableSuspendsWithoutSaving; }, 'preset applied');
    }
    const input = doc.querySelector('.rom-reader input[type=file]');
    const file = new w.File([rom], options.filename || 'aos.gba', { type: 'application/octet-stream' });
    Object.defineProperty(input, 'files', { configurable: true, get: () => [file] });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(() => { const s = readAppState(env); return s && s.rom.length === rom.length; }, 'ROM loaded');
    await waitFor(() => !button.disabled, 'button enabled');
    await sleep(20); // let the URL-sync effect run
    const state = readAppState(env);
    button.click();
    if (!env.captured.length) throw new Error('UI click produced no download');
    const c = env.captured[env.captured.length - 1];
    return { bytes: capturedBytes(c), downloadName: c.downloadName, url: w.location.href, query, state: describeSettings(state), logs: env.logs.slice() };
  } finally { env.close(); }
}

function crc32hex(u8) { return getInternals().Jn(u8).toString(16).padStart(8, '0'); }

/**
 * Self test on SYNTHETIC ROMs: direct mode vs UI-driven mode must be byte-identical for defaults, both presets
 * and a set of single-option toggles; plus determinism, size behaviour and the synthetic-ROM failure mode.
 */
async function selftest() {
  const sha1 = (u) => crypto.createHash('sha1').update(u).digest('hex');
  const rows = [];
  let ok = true;
  const rom = debugSynthNameTables(synthRom(0x800000, 1)); // [DEBUG-SYNTH] fill seed 1 + name tables
  const cases = [
    ['defaults', {}],
    ['preset CopperSoul', { preset: 'CopperSoul' }],
    ['preset IronSoul', { preset: 'IronSoul' }],
    ['muteBGM', { muteBGM: true }],
    ['enableSuspendsWithoutSaving', { enableSuspendsWithoutSaving: true }],
    ['enableIngameTracker', { enableIngameTracker: true }],
    ['enableSoftcore', { enableSoftcore: true }],
    ['enableDoppelganger', { enableDoppelganger: true }],
    ['enableWeaponBox', { enableWeaponBox: true }],
    ['minaHeal=2, hammerShop=1', { minaHeal: 2, hammerShop: 1 }],
    ['startingStats', { startingStats: { hp: 999, mp: 1, strength: 50, constitution: 0, intelligence: 9999, luck: 30000 } }],
    ['character SHANOA', { character: 'SHANOA' }],
    ['all 14 flags', Object.fromEntries(Object.keys(FLAG_ACTIONS).map((k) => [k, true]))],
    ['auto-equip + bans', { enableAutoEquipItems: true, equipmentBans: { weapons: ['Claimh Solais', 'Valmanway'], armor: ['Chaos Ring'] }, soulBans: { red: ['Bat', 'Chronomage'], blue: ['Death'], yellow: ['Gremlin', 'Undine'] } }],
  ];
  for (const [label, o] of cases) {
    const d1 = patch(rom, o);
    const d2 = patch(rom, o); // determinism / no state leak inside the reused env
    const ui = await patchViaUI(rom, o);
    const same = Buffer.compare(Buffer.from(d1), Buffer.from(ui.bytes)) === 0 && Buffer.compare(Buffer.from(d1), Buffer.from(d2)) === 0;
    ok = ok && same;
    const changed = diffRanges(rom, d1).reduce((n, [a, b]) => n + b - a, 0);
    rows.push(`| ${label} | ${sha1(d1).slice(0, 16)} | ${sha1(ui.bytes).slice(0, 16)} | ${same ? 'yes' : 'NO'} | ${changed} | \`${ui.url.replace(SITE, '/')}\` |`);
  }
  // URL "ch=1" (no stats) vs UI select Shanoa (sets stats) - documented difference
  const viaQuery = await patchViaUI(rom, { query: 'ch=1' });
  const viaSelect = patch(rom, { character: 'SHANOA' });
  const chDiff = diffRanges(viaQuery.bytes, viaSelect).map(([a, b]) => `0x${(0x08000000 + a).toString(16).toUpperCase()}+${b - a}`).join(' ');
  // size behaviour
  const small = patch(debugSynthNameTables(synthRom(0x400000, 3)), {});
  const big = synthRom(0x1000000, 4);
  const bigOut = patch(big, {});
  const bigChanged = diffRanges(big, bigOut).map(([a, b]) => `0x${a.toString(16)}+${b - a}`).join(' ');
  // synthetic ROM without name tables + soul bans -> the original code throws
  let throwMsg = 'no error';
  try { patch(synthRom(0x800000, 1), { preset: 'CopperSoul' }); } catch (e) { throwMsg = String(e.message); }
  const out = [
    '| case | sha1 direct (16) | sha1 UI-driven (16) | identical | changed bytes vs input | app URL after the run (app\'s own share-URL encoder) |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
    `URL ?ch=1 (UI mode) vs select Shanoa (direct): differing ranges: ${chDiff || 'none'}`,
    `4 MiB input -> output ${small.length} bytes (no resize); 16 MiB input -> output ${bigOut.length} bytes, changed: ${bigChanged}`,
    `pure random 8 MiB + preset CopperSoul (no [DEBUG-SYNTH] name tables): ${throwMsg}`,
    `RESULT: ${ok ? 'PASS' : 'FAIL'}`,
  ].join('\n');
  console.log(out);
  closeEnv();
  return ok;
}

module.exports = {
  patch, patchTraced, patchViaUI, buildSettings, runClickHandler, describeSettings, encodeQuery, readAppState, selftest,
  createEnv, getEnv, closeEnv, getInternals, synthRom, debugSynthNameTables, diffRanges, crc32hex, crcMemoStats,
  NAME_TABLES, FLAG_ACTIONS, STAT_KEYS, BUNDLE, BUNDLE_SHA256,
};

// ---------------------------------------------------------------------------------------------
if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    const flags = new Set(args.filter((a) => a.startsWith('--')));
    const pos = args.filter((a) => !a.startsWith('--'));
    if (flags.has('--selftest')) { const ok = await selftest(); process.exit(ok ? 0 : 1); }
    if (pos.length < 3) {
      console.error('usage: node tools/re/qol-headless.js <in.gba> <options.json|-> <out.gba> [--ui] [--debug-synth-names]   |   node tools/re/qol-headless.js --selftest');
      process.exit(2);
    }
    const [inPath, optPath, outPath] = pos;
    const rom = new Uint8Array(fs.readFileSync(inPath));
    let options = {};
    if (optPath !== '-') options = optPath.trim().startsWith('{') ? JSON.parse(optPath) : JSON.parse(fs.readFileSync(optPath, 'utf8'));
    if (flags.has('--debug-synth-names')) options.debugSynthNameTables = true;
    let out;
    if (flags.has('--ui')) {
      const r = await patchViaUI(rom, options);
      out = r.bytes;
      console.error(`[ui] query=${r.query || '(none)'} appUrl=${r.url} download=${r.downloadName}`);
    } else out = patch(rom, options);
    fs.writeFileSync(outPath, out);
    const changed = diffRanges(prepRom(rom, options), out).reduce((n, [a, b]) => n + b - a, 0); // vs the (possibly [DEBUG-SYNTH]-prepared) input
    console.error(`in  ${inPath} ${rom.length} B crc32=${crc32hex(rom)}${crc32hex(rom) === '35536183' ? ' (expected vanilla AoS USA)' : ' (NOT the vanilla CRC32 35536183 - the patcher does not check)'}`);
    console.error(`out ${outPath} ${out.length} B crc32=${crc32hex(out)} sha1=${crypto.createHash('sha1').update(out).digest('hex')} changedBytes=${changed}`);
    closeEnv();
  })().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
}
