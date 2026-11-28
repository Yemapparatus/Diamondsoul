#!/usr/bin/env node
// fuse-ui-harness.js -- runtime harness for Fuse's "Aria of Sorrow Randomizer 2" bundle
// (research/fuse/aosrando-opt-bundle.js). Loads the ORIGINAL bundle in jsdom, exposes a
// debug eval hook into the Scala.js module scope, drives the real React UI with a synthetic
// ROM, and can dump the full settings model / presets / share URLs.
// The bundle is page version 20260913 (the build of https://aosrando.surge.sh/beta/); every minified name
// below belongs to it. The replaced 20260531 release is archived in research/fuse-20260531/.
//
// Usage (from project root, after `export PATH="$PWD/.tools/node:$PATH"`):
//   node tools/re/fuse-ui-harness.js options              # option table (internal model)
//   node tools/re/fuse-ui-harness.js presets              # every preset, complete key=value map
//   node tools/re/fuse-ui-harness.js ui-presets           # select each preset in the real UI, print share link
//   node tools/re/fuse-ui-harness.js parse '<share url>'  # load page at URL, load ROM, read back UI state + share link
//   node tools/re/fuse-ui-harness.js ui-dump [url]        # render every view and dump the visible DOM controls
//   node tools/re/fuse-ui-harness.js json                 # raw runtime model (options incl. internal Scala classes, presets)
//   node tools/re/fuse-ui-harness.js docs-json [outFile]  # full documented model == docs/re/fuse-settings.json
//   node tools/re/fuse-ui-harness.js verify               # 81 self-checks: UI share links vs re-implementation, URL edge cases,
//                                                         # checksum, localStorage codec (aosrom2/aosrom)
//   node tools/re/fuse-ui-harness.js eval '<expr>'        # evaluate an expression inside the Scala.js module scope
// As a library: const H = require('./tools/re/fuse-ui-harness.js'); see module.exports at the bottom.
//
// DEBUG-ONLY MODIFICATIONS (clearly labelled; the shipped bundle is never modified on disk):
//   [DEBUG-HOOK] A single statement `window.__fuseRE=function(s){return eval(s)}` is injected at
//   the top of webpack module 3 (the Scala.js core) so we can evaluate expressions in its scope
//   (e.g. __fuseRE("Ee().Do")). Nothing else is patched.
//   [DEBUG-ROM]  A synthetic 8 MiB buffer (xorshift32 fill, seed 0xC0FFEE) is fed through the
//   real file-input handler. Its checksum does NOT match, so the UI shows "CHECKSUM MISMATCH"
//   but (VERIFIED) still renders every option; no checksum bypass is needed for settings work.
//   No game ROM is used or required.
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const { JSDOM } = require(path.join(ROOT, 'tools/node_modules/jsdom'));

const BUNDLE = path.join(ROOT, 'research/fuse/aosrando-opt-bundle.js');
const HOOK_ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
const HOOK_REPL = 'function(n,t,e){"use strict";/*[DEBUG-HOOK]*/window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';

let _srcCache = null;
function bundleSource() {
  if (_srcCache) return _srcCache;
  const src = fs.readFileSync(BUNDLE, 'utf8');
  if (src.split(HOOK_ANCHOR).length !== 2) throw new Error('hook anchor not unique/not found');
  _srcCache = src.replace(HOOK_ANCHOR, HOOK_REPL);
  return _srcCache;
}

// ---------------------------------------------------------------- page lifecycle
function createFuse({ url = 'http://aosrando.surge.sh/', storage = null, quiet = true } = {}) {
  const dom = new JSDOM('<!DOCTYPE html><html><head><title>Aria of Sorrow Randomizer 2</title></head><body></body></html>', {
    url, runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const w = dom.window;
  if (storage) for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  const logs = [];
  w.console.log = (...a) => { logs.push(a.join(' ')); if (!quiet) console.log('[page]', ...a); };
  w.console.error = (...a) => { logs.push('ERR ' + a.join(' ')); if (!quiet) console.error('[page]', ...a); };
  w.eval(bundleSource());
  const R = w.__fuseRE;
  return { dom, w, doc: w.document, R, logs };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// [DEBUG-ROM] deterministic pseudo-random 8 MiB buffer
function syntheticRom(size = 0x800000, seed = 0xC0FFEE) {
  const b = new Uint8Array(size);
  let x = seed >>> 0;
  for (let i = 0; i < size; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b[i] = x & 0xff; }
  return b;
}

// Same algorithm as the bundle's ue() (pretty/fuse.js:5426): n=0x12345678; n += (1+signedByte[i])*(1+i) (int32)
function fuseChecksum(bytes) {
  let n = 305419896;
  for (let i = 0; i < bytes.length; i++) {
    const sb = (bytes[i] << 24) >> 24;
    n = (n + Math.imul(1 + sb, 1 + i)) | 0;
  }
  return n;
}

// localStorage "aosrom2" codec, re-implemented from the bundle's writer (pretty/fuse.js:6048-6059) and
// reader (5948-5957): 2 header chars = length in two 15-bit halves, then big-endian 16-bit words packed
// MSB-first into 15-bit code units (every code unit <= 0x7FFF). Verified byte-exact by `verify`.
function encodeAosrom2(bytes) {
  const n = bytes.length;
  const out = [String.fromCharCode((n & 0x3FFF8000) >> 15, n & 0x7FFF)];
  let acc = 0; let u = 0;
  for (let c = 0; c < n; c += 2) {
    const l = (bytes[c] << 8) | (bytes[c + 1] || 0);
    u = 15 - u;
    out.push(String.fromCharCode(acc | ((l & (((1 << u) - 1) << (16 - u))) >>> (16 - u))));
    u = 16 - u;
    const mask = (1 << u) - 1;
    if (u === 15) { out.push(String.fromCharCode(l & mask)); u = 0; acc = 0; } else acc = (l & mask) << (15 - u);
  }
  if (u > 0) out.push(String.fromCharCode(acc));
  return out.join('');
}
function decodeAosrom2(s) {
  const len = ((s.charCodeAt(0) & 0x7FFF) << 15) | (s.charCodeAt(1) & 0x7FFF);
  const b = new Uint8Array(len);
  let r = 15; let o = 2;
  for (let i = 0; i + 1 < len; i += 2) {
    let w = (s.charCodeAt(o) & ((1 << r) - 1)) << (16 - r);
    w |= (s.charCodeAt(o + 1) & (((1 << (16 - r)) - 1) << (r - 1))) >> (r - 1);
    b[i] = (w >> 8) & 0xFF; b[i + 1] = w & 0xFF;
    o++; r--; if (r === 0) { r = 15; o++; }
  }
  return b;
}

// [DEBUG-ROM] synthetic (garbage) 8 MiB buffer whose fuseChecksum equals the bundle's expected value
// -1899898863 (Ce().OQ). Used only to prove the checksum algorithm/constant end-to-end (the CHECKSUM
// MISMATCH banner disappears). It is NOT a game ROM and cannot be randomized meaningfully.
function syntheticRomMatchingChecksum(target = -1899898863) {
  const b = syntheticRom();
  let d = (target - fuseChecksum(b)) | 0; // remaining signed delta (mod 2^32)
  let idx = b.length - 1;
  const used = new Set();
  for (let guard = 0; d !== 0 && guard < 10000; guard++) {
    let w; // choose an index whose weight (1+i) is just above |d|/127 (or the largest available)
    const want = Math.min(b.length, Math.max(1, Math.ceil(Math.abs(d) / 127)));
    idx = want - 1; while (used.has(idx)) idx--;
    w = idx + 1; used.add(idx);
    const cur = (b[idx] << 24) >> 24; // signed
    let delta = Math.round(d / w);
    delta = Math.max(-128 - cur, Math.min(127 - cur, delta));
    b[idx] = (cur + delta) & 0xFF;
    d = (d - Math.imul(delta, w)) | 0;
  }
  if (fuseChecksum(b) !== target) throw new Error('checksum solver failed');
  return b;
}

async function loadRom(ctx, bytes = syntheticRom()) {
  const { w, doc } = ctx;
  const input = doc.querySelector('input[type=file]');
  if (!input) throw new Error('no file input on page');
  const file = new w.File([bytes], 'synthetic.gba', { type: 'application/octet-stream' });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
  for (let i = 0; i < 200; i++) { // FileReader is async in jsdom
    await tick(10);
    if (doc.body.textContent.includes('Share Link')) return true;
  }
  throw new Error('options screen did not appear after ROM load');
}

// ---------------------------------------------------------------- DOM helpers
function linkByText(doc, text) {
  return [...doc.querySelectorAll('a')].find((a) => a.textContent === text);
}
async function clickView(ctx, name) {
  const a = linkByText(ctx.doc, name);
  if (a) { a.dispatchEvent(new ctx.w.MouseEvent('click', { bubbles: true, cancelable: true })); await tick(5); }
  return currentView(ctx);
}
function currentView(ctx) {
  // the active view is rendered as plain text, the others as <a href="#">
  const names = ['Overview', 'Basic', 'Advanced', 'Obscure', 'Patches'];
  const links = new Set([...ctx.doc.querySelectorAll('a')].map((a) => a.textContent));
  return names.find((n) => !links.has(n));
}
function readControls(ctx) {
  // every option row is <div>Label: <select|input type=checkbox></div>
  const out = [];
  const root = ctx.doc.getElementById('randomizer');
  for (const div of root.querySelectorAll('div')) {
    const kids = [...div.childNodes];
    const ctl = kids.find((k) => k.nodeType === 1 && (k.tagName === 'SELECT' || (k.tagName === 'INPUT' && k.type === 'checkbox')));
    if (!ctl || ctl.parentNode !== div) continue;
    if (ctl.tagName === 'SELECT' && [...ctl.options].some((o) => o.value === 'ChoosePreset')) continue; // preset picker, not an option
    const label = kids.filter((k) => k.nodeType === 3).map((k) => k.textContent).join('').replace(/:\s*$/, '');
    if (ctl.tagName === 'SELECT') out.push({ label, type: 'select', value: ctl.value, disabled: ctl.disabled, options: [...ctl.options].map((o) => ({ value: o.value, text: o.textContent })) });
    else out.push({ label, type: 'checkbox', value: ctl.checked, disabled: ctl.disabled });
  }
  return out;
}
function readShareLink(ctx) {
  const a = [...ctx.doc.querySelectorAll('a')].find((x) => (x.getAttribute('href') || '').includes('seed='));
  return a ? a.getAttribute('href') : null;
}
function readSeed(ctx) {
  const inp = [...ctx.doc.querySelectorAll('input')].find((i) => i.type !== 'file' && i.type !== 'checkbox' && i.type !== 'radio');
  return inp ? { value: inp.value, disabled: inp.disabled } : null;
}
function presetSelect(ctx) {
  return [...ctx.doc.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'ChoosePreset'));
}
async function choosePreset(ctx, name) {
  const s = presetSelect(ctx);
  if (!s) throw new Error('preset select not visible (seeded share link => locked UI)');
  s.value = name;
  s.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
  await tick(5);
}
async function setSeed(ctx, value) {
  const inp = [...ctx.doc.querySelectorAll('input')].find((i) => i.type !== 'file' && i.type !== 'checkbox' && i.type !== 'radio');
  const setter = Object.getOwnPropertyDescriptor(ctx.w.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, String(value));
  inp.dispatchEvent(new ctx.w.Event('input', { bubbles: true }));
  inp.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
  await tick(5);
}

// ---------------------------------------------------------------- internal model (via DEBUG-HOOK)
const scalaList = (l) => { const a = []; for (let it = l.o(); it.j();) a.push(it.i()); return a; };
const VIEW_NAMES = { InterfaceViewBasic: 'Basic', InterfaceViewAdvanced: 'Advanced', InterfaceViewObscure: 'Obscure', InterfaceViewPatch: 'Patches' };
// Default settings object (class YS = aosrando.RandoOptions, seed + 41 options), same expression the Randomize handler
// and every preset start from (pretty/fuse.js:1396, 6960). Dq() is consumstat's default ConsumableStatVanilla.
const DEFAULT_IS_EXPR = 'xd(), new YS(0, OV(), mM(), NM(), WI(), VI(), tq(), Uq(), Nq(), kq(), yO(), Dq(), cV(), wV(), Kq(), vV(), Zz(), az(), dz(), uz(), cO(), Xz(), _z(), AO(), Tq(), Iq(), gq(), qV(), BO(), AM(), cM(), hq(), Cq(), HI(), iz(), vz(), Bq(), eV(), JI(), TM(), WM(), gM())';
// Option definitions (Ee().Do): Nb() key, zc() label, uc() view, wb() choice values (choices only), $b() default index,
// Ec(i) index -> value, Fc(s) value -> index, Gc(settings) index read from a settings object, Dc(settings, i) apply.
// (20260531: yb, Bc, vc, Hc, Ic, Jc, Gc - Gc changed meaning.)

function internalOptions(ctx) {
  const { R } = ctx;
  const defIS = R(DEFAULT_IS_EXPR);
  const fields = Object.keys(defIS);
  return scalaList(R('Ee().Do')).map((o, index) => {
    const isChoice = typeof o.wb === 'function';
    const values = isChoice ? scalaList(o.wb()) : [o.Ec(0), o.Ec(1)];
    const def = o.$b();
    // which IS (settings case class) field this option drives, and the Scala object behind each value
    let field = null;
    const internalValues = values.map((_, i) => {
      const s = o.Dc(defIS, i);
      const changed = fields.filter((f) => s[f] !== defIS[f]);
      if (changed.length === 1) field = changed[0];
      return s;
    });
    if (!field) throw new Error('could not map option ' + o.Nb());
    return {
      index,
      key: o.Nb(),
      label: o.zc(),
      scalaClass: o.$classData.name,
      type: isChoice ? 'enum' : 'bool',
      view: VIEW_NAMES[String(o.uc())] || String(o.uc()),
      values,
      defaultIndex: def,
      default: o.Ec(def),
      internalField: 'YS.' + field,
      internalValues: internalValues.map((s) => s[field].$classData.name),
    };
  });
}

function internalPresets(ctx) {
  const { R } = ctx;
  const opts = scalaList(R('Ee().Do'));
  return scalaList(R('jt().sz')).map((pair) => {
    const name = pair.y();
    const settings = pair.D();
    const values = {};
    for (const o of opts) values[o.Nb()] = o.Ec(o.Gc(settings));
    return { name, seedField: settings.Ga, values };
  });
}

// Re-implementation of the bundle's share-link builder (pretty/fuse.js:6369-6396) for cross-checking.
function buildShareUrl(base, seed, version, optionList, values) {
  const parts = optionList
    .filter((o) => !(o.view === 'Obscure' && values[o.key] === o.default))
    .map((o) => `${o.key}=${values[o.key]}`);
  return `${base}?seed=${seed}&v=${version}&${parts.join('&')}`;
}

// Re-implementation of the bundle's query parser (pretty/fuse.js:5856-5900 + Fc/_d/Sd at 16971-17023).
function parseShareQuery(search, optionList) {
  const q = search.startsWith('?') ? search.slice(1) : search;
  const map = new Map();
  if (q.length > 0) for (const part of q.split('&')) { const i = part.indexOf('='); if (i !== -1) map.set(part.slice(0, i), part.slice(i + 1)); } // later duplicates win
  const values = {};
  for (const o of optionList) {
    if (!map.has(o.key)) { values[o.key] = o.default; continue; }
    const raw = map.get(o.key);
    if (o.type === 'bool') values[o.key] = /^true$/i.test(raw) ? 'true' : 'false'; // Scala toBoolean, failure -> false
    else values[o.key] = o.values.includes(raw) ? raw : o.default; // exact, case-sensitive indexOf, miss -> default
  }
  const seedRaw = map.get('seed');
  const seedNum = seedRaw !== undefined && /^[+-]?\d+$/.test(seedRaw) ? Number(seedRaw) : NaN;
  const seed = Number.isInteger(seedNum) && seedNum >= -2147483648 && seedNum <= 2147483647 ? seedNum : 0;
  return { seed, locked: map.has('seed'), version: map.has('v') ? map.get('v') : null, values };
}

// ---------------------------------------------------------------- verification suite
const FUSECV_IRONSOUL_2024_04 = 'http://aosrando.surge.sh/?logic=AreaTechTiers2&nodupes=false&panther=Vanilla&backdash=true&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&itempool=Standard&weight=0&grahm=BookSouls&kicker=false&startshop=Vanilla&shopprice=Vanilla&shopSouls=Vanilla&soulPrice=15k&startweap=RandLowMid&startarm=RandLow&startacc=None&levelexp=Lvl1&telestart=false&mapassist=false&majctr=true&doublechaos=false&bigtoss=false&reqallsouls=false&soulGuaren=false&noww=false&obfPickups=false&palette=Vanilla';
const EDGE_URLS = [
  FUSECV_IRONSOUL_2024_04,
  'http://aosrando.surge.sh/?seed=123&v=20260531&logic=VeryRandom&itempool=NoSouls',
  'http://aosrando.surge.sh/?seed=-77&v=20250101',
  'http://aosrando.surge.sh/?seed=abc&panther=vanilla&bigtoss=true&logic=VeryRandom&logic=ForwardFeed&doublechaos=true&weight=2.50&foo=bar&music&hidePickups=TRUE&dropOnce=1',
  'http://aosrando.surge.sh/?seed=99999999999&area=Random&chaos=Spiral',
  'http://aosrando.surge.sh/?seed=%2B5&palette=Mode1%2E5',
  'http://aosrando.surge.sh/beta/?seed=+7&v=20260531&music=RandomHV',
  'http://aosrando.surge.sh/beta/?seed=8&v=20260913&weaponstat=Random&consumstat=Random&consumstat=random',
];

async function verify() {
  const results = [];
  const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`); };
  const ctx = createFuse();
  const version = ctx.R('Qn().Hv');
  const opts = internalOptions(ctx);
  const presets = internalPresets(ctx);
  const defaults = Object.fromEntries(opts.map((o) => [o.key, o.default]));
  ok('41 options, 30 presets', opts.length === 41 && presets.length === 30, `${opts.length} options, ${presets.length} presets`);
  ok('Normal preset == option defaults', JSON.stringify(presets[0].values) === JSON.stringify(defaults));
  ok('every preset leaves seed field 0', presets.every((p) => p.seedField === 0));
  await loadRom(ctx);
  ok('checksum of synthetic ROM != expected (UI shows CHECKSUM MISMATCH but still renders options)', ctx.doc.body.textContent.includes('CHECKSUM MISMATCH') && ctx.doc.body.textContent.includes('Share Link'));
  ok('fuseChecksum() re-implementation == bundle ue()', fuseChecksum(syntheticRom()) === ctx.R('ue')(null, { b: Int8Array.from(syntheticRom()) }));
  {
    ctx.w.localStorage.setItem('unrelated', 'x');
    const save = [...ctx.doc.querySelectorAll('button')].find((b) => b.textContent === 'Save To LocalStorage');
    save.click(); await tick(20);
    const keys = Object.keys(ctx.w.localStorage);
    const stored = ctx.w.localStorage.getItem('aosrom2');
    const rom = syntheticRom();
    ok('Save To LocalStorage clears other keys and writes only aosrom2', keys.length === 1 && keys[0] === 'aosrom2', keys.join(','));
    ok('aosrom2 == encodeAosrom2(rom) (byte-exact codec re-implementation)', stored === encodeAosrom2(rom), `len ${stored.length}`);
    const dec = decodeAosrom2(stored);
    ok('decodeAosrom2(aosrom2) == rom', dec.length === rom.length && dec.every((v, i) => v === rom[i]));
    ok('aosrom2 never contains code units > 0x7FFF', ![...stored].some((ch) => ch.charCodeAt(0) > 0x7FFF));
    const c2 = createFuse({ storage: { aosrom2: stored } });
    const load = [...c2.doc.querySelectorAll('button')].find((b) => b.textContent === 'Load From Local Storage');
    load.click(); await tick(50);
    ok('Load From Local Storage restores the ROM (same checksum => same CHECKSUM MISMATCH state, options screen shown)', c2.doc.body.textContent.includes('Share Link') && !c2.doc.body.textContent.includes('Save To LocalStorage'));
    const good = syntheticRomMatchingChecksum();
    const c3 = createFuse(); await loadRom(c3, good);
    ok('synthetic buffer with fuseChecksum == -1899898863 removes the CHECKSUM MISMATCH banner (algorithm + constant verified end-to-end)', !c3.doc.body.textContent.includes('CHECKSUM MISMATCH') && c3.doc.body.textContent.includes('Share Link'));
    let legacy = ''; for (let i = 0; i < good.length; i += 2) legacy += String.fromCharCode((good[i] << 8) | good[i + 1]);
    const c4 = createFuse({ storage: { aosrom: legacy, aosrom2: encodeAosrom2(new Uint8Array([1, 2, 3, 4])) } }); // tiny aosrom2 keeps us under jsdom's 5M-char quota
    [...c4.doc.querySelectorAll('button')].find((b) => b.textContent === 'Load From Local Storage').click(); await tick(50);
    ok('legacy key "aosrom" (2 bytes per UTF-16 unit, big-endian) is read and preferred over "aosrom2"', c4.doc.body.textContent.includes('Share Link') && !c4.doc.body.textContent.includes('CHECKSUM MISMATCH'));
  }
  for (const p of presets) {
    await choosePreset(ctx, p.name);
    const ui = readShareLink(ctx);
    const mine = buildShareUrl('http://aosrando.surge.sh/', 0, version, opts, p.values);
    ok(`preset ${p.name}: UI share link == reimplementation`, ui === mine, ui === mine ? '' : `\n   ui  =${ui}\n   mine=${mine}`);
    ok(`preset ${p.name}: picker resets to ChoosePreset`, presetSelect(ctx).value === 'ChoosePreset');
  }
  for (const url of EDGE_URLS) {
    const c = createFuse({ url });
    await loadRom(c);
    const ui = readShareLink(c);
    const u = new URL(url);
    const p = parseShareQuery(u.search, opts);
    const mine = buildShareUrl(u.origin + u.pathname, p.seed, version, opts, p.values);
    const seedInfo = readSeed(c);
    const lockedUi = seedInfo.disabled && !presetSelect(c);
    const warnUi = c.doc.body.textContent.includes('Share Link Version Mismatch');
    const warnMine = p.locked && p.version !== version;
    ok(`parse ${url.slice(25, 95)}...`, ui === mine && lockedUi === p.locked && warnUi === warnMine,
      ui === mine ? `seed=${p.seed} locked=${p.locked} versionWarning=${warnUi}` : `\n   ui  =${ui}\n   mine=${mine}`);
  }
  // fusecv 2024-04 URL vs current IronSoul preset
  const fp = parseShareQuery(new URL(FUSECV_IRONSOUL_2024_04).search, opts).values;
  const iron = presets.find((x) => x.name === 'IronSoul').values;
  const diff = opts.filter((o) => fp[o.key] !== iron[o.key]).map((o) => `${o.key}: url=${fp[o.key]} preset=${iron[o.key]}`);
  ok('fusecv 2024-04 IronSoul URL vs current IronSoul preset (expected diffs: chaos, dropOnce, hidePickups)', diff.length === 3 && diff.every((d) => /^(chaos|dropOnce|hidePickups):/.test(d)), diff.join('; '));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  return failed === 0;
}

// ---------------------------------------------------------------- documentation model (docs/re/fuse-settings.json)
// Hand-written annotations (paraphrased summaries; the original help wording is NOT copied here).
//   help  = title of the matching section in the page's "Option Info" screen (bundle module 29 ==
//           research/fuse-data/logic-help.txt); consumers wanting the exact text can read that section
//           (helpSections() below extracts it from the running bundle).
//   cl    = changelog update numbers that introduced/changed the option (research/fuse-data/changelog.txt).
//   desc  = our own summary. Value meanings: [V] = stated by help text/changelog, [I] = inferred (name,
//           preset usage, Discord context, reading the bundle's code) and NOT verified against game behaviour.
const ANNOT = {
  logic: { help: 'Logic:', cl: [3, 20, 27, 39, 56, 58], desc: 'Chooses the item-placement algorithm. AreaTechTiers* is the commonly preferred standard; *Hard variants use the same placement but may require advanced techniques (and are not mapped for area rando); VeryRandom* place everything at random and re-roll until completable (VeryRandomHardOnly: beatable with hard logic but not with normal logic); ForwardFeed* aim for a linear chain where each progression item leads to the next. The "2" variants re-implement the older ones on a newly written, more detailed logic map.', notes: 'Default became AreaTechTiers2 with Update 58. Per the FAQ the non-"2" logics are deprecated. The help text also mentions an obsolete "Hybrid" logic that is not in the dropdown any more.' },
  nodupes: { help: 'No Dupes:', cl: [28], desc: 'Stops some progression items from being duplicated. Only honoured by the VeryRandom logic modes.' },
  panther: { help: 'Panther:', cl: [14], desc: 'How the Panther soul is placed. Rand70Dup (default): placed about 70% of the time, usually with a second copy. FirstAlways: always the first intended progression item. ExtraFairRand: first progression 70%, vanilla 20%, absent 10%. AlwaysRand: like Rand70Dup but always present. NeverExists: never placed.', notes: 'The "Vanilla" choice is in the dropdown but not described in help/changelog; [I] Panther stays at its vanilla source. Used by IronSoul/CopperSoul/SGLive2023_Backdash.' },
  backdash: { help: 'Backdash:', cl: [54], desc: 'Start with the backdash ability. Logic does not take it into account.' },
  area: { help: 'Map:', cl: [29, 30, 31, 32, 51], desc: 'Map randomization. AreaRandom = area rando; AreaRandomLite = area rando that joins areas of similar difficulty for a smoother difficulty ramp; DoorRandom = asymmetric door rando (treat as no-logic, usually beatable). Area rando should not be combined with the /Hard or Hybrid logics.', notes: 'URL key is "area" although the UI label is "Map". Update 29 told users to hand-edit area=Random; that value no longer exists and now parses to the default Vanilla (VERIFIED by parser test). Update 32: boss rando adds nothing with DoorRandom and disturbs the outer boss doors.' },
  boss: { help: 'Boss:', cl: [17, 20, 32], desc: 'Dead-endShuffle shuffles the dead-end bosses. Creaking Skull, Manticore, Graham, Julius and Chaos always stay vanilla.' },
  enemy: { help: 'Enemy:', cl: [32, 41], desc: 'Enemy randomization. In "PxMy" P/M (plus/minus) bound how far up/down by enemy id an enemy may be replaced. PM20 is the suggested starting point; NoLimit allows any enemy; PMaxM5 allows unlimited harder replacements but only slight easier ones. No sanity checks on room difficulty.' },
  enemystat: { cl: [58, 59, 60], desc: 'Randomizes enemy stats (Update 58). Weaknesses/resistances are shown with custom glyphs (59); Chaos defense loss per destroyed eye is proportional and the boost is capped (60).', valueNotes: { Random: '[V] enemy stat rando (Update 58)', RandomElementOnly: '[I] only elemental weaknesses/resistances randomized (name; first used by SGLive2023_Magician)' } },
  enemypartial: { cl: [77, 78], desc: 'Partial enemy rando (Update 77); HalfRooms choice added in Update 78.', valueNotes: { Normal: '[I] enemy rando applies everywhere', HalfAreas: '[I] enemy rando applied in half of the areas', HalfRooms: '[I] enemy rando applied in half of the rooms' }, notes: '[I] Only meaningful when Enemy != Vanilla (only preset using it, SGLive2025_PartialEnemy, has enemy=RandomPM20).' },
  weaponstat: { cl: [84, 85, 86, 96], desc: 'Randomizes weapon stats (Update 84). RandomExcludeStarter leaves the starting weapon unrandomized (86). Chance to flip heavy/light raised to 15% (86); Valmanway can never become heavy (96, crash fix).', valueNotes: { RandomExcludeStarter: '[V] stat rando except the starting weapon (Update 86)' } },
  consumstat: { cl: [101], desc: 'Randomizes the stats of consumable items (Update 101). [I] From reading the code (not checked in game): HP-restoring and HP-draining consumables may get their amount doubled or quadrupled (name suffix "+"/"++") or halved or quartered ("-"/"--"), and about a quarter of the HP/MP consumables also inflict Poison, Curse or Stone when used (via the built-in relink object consumable_status, hooked into the item-use routine); changed items get a new name and a marked icon.', notes: 'New in page version 20260913; no Option Info section exists (the help text is unchanged from 20260531). Internally a new RandoOptions field right after weaponstat; no preset sets it (every preset has Vanilla).', valueNotes: { Random: '[I] consumable amounts and on-use status effects randomized (Update 101)' } },
  itempool: { help: 'Item Pool:', cl: [33, 99], desc: 'Which pool of random equipment is placed around the castle. Standard = normal pool; AllSouls = everything lying around is souls; NoSouls added in Update 99.', notes: 'The help text predates NoSouls and still says only two choices exist.', valueNotes: { AllSouls: '[V] only souls lying around', NoSouls: '[I] no souls in the random pickup pool (only the changelog line exists)' } },
  weight: { help: 'Item Weight:', cl: [23, 25, 28], desc: 'How strongly better equipment is pushed toward later / more locked locations. 2.5 is the standard; lower values make strong gear earlier more likely; 0 disables weighting (fully random placement). Does not change which equipment exists.', notes: 'Values are matched as exact strings: "2.50" or "2" do not parse and fall back to 2.5. Hard-coded 3.5 before Update 23, default 2.5 since Update 25.' },
  grahm: { help: 'Grahm:', cl: [32, 58], desc: 'Requirement to get past Graham (true ending). BookSouls = standard book-soul check; AllBosses = all bosses must be beaten, books irrelevant; NoCheck = no requirement; SoulBossObjectives = combined book/boss objectives mode (Update 58).', valueNotes: { SoulBossObjectives: '[I] details not documented (Update 58 only names it)' } },
  kicker: { help: 'Kicker without Malphas:', cl: [19], desc: 'Lets the Kicker soul be used without owning Malphas (vanilla blocks it). Logic ignores the extra movement.' },
  startshop: { help: 'Start with Shop:', cl: [34], desc: 'Unlocked = intro cutscene patched out and Hammer\'s shop available from the start; Unlocked30k additionally gives 30k gold.', valueNotes: { Unlocked30k: '[V] shop + 30k gold', Unlocked3k: '[I] shop + 3k gold (not in help text)' } },
  shopprice: { help: 'Shop Prices:', cl: [34], desc: 'Randomizes shop prices. The help text only describes the high-variance mode (prices anywhere in 1-100k).', valueNotes: { RandHV100k: '[V] high variance 1-100k', RandHV10k: '[I] high variance, up to 10k', RandHV2h2k: '[I] high variance 200-2k', AllZero: '[I] everything free' } },
  shopSouls: { help: 'Shop Souls:', cl: [35, 36], desc: 'Puts purchasable souls in Hammer\'s shop. 2PerGroup = 2 souls in the starting shop plus 2 per shop upgrade; Half = half of the shop items are souls; OnlySouls = Hammer sells only souls.' },
  soulPrice: { cl: [35, 61], desc: '[I] Price of each soul sold in the shop (only relevant when Shop Souls != Vanilla). No help text.' },
  startweap: { cl: [50, 61], desc: 'Start with a random weapon (Update 50). [I] Values pick the tier range it is drawn from (Vanilla = normal starting weapon).' },
  startarm: { cl: [50, 61], desc: 'Start with a random armor (Update 50). [I] Values pick the tier range it is drawn from.' },
  startacc: { cl: [61], desc: 'Start with the chosen accessory (Update 61). Since then Require All Souls no longer grants a Soul Eater ring automatically; use SoulEater here.' },
  startyellow: { cl: [65], desc: '[I] Start with the chosen yellow soul (only Headhunter offered). Probably one of the obscure tournament options from Update 65; only SGLive2024_Dracula uses it.' },
  souldrop: { cl: [12, 65], desc: '[I] Random (default) = which soul each enemy drops is randomized (long-standing rando behaviour); Vanilla = enemies keep their vanilla souls. Only SGLive2024_StatsEnemies sets Vanilla.' },
  souldroprate: { cl: [11, 65], desc: '[I] Always = an enemy always drops its soul. Only SGLive2024_Dracula uses it.' },
  itemdroprate: { cl: [65, 67], desc: '[I] Boosted = higher enemy item-drop chance (the boost was increased in Update 67). Only SGLive2024_Thief uses it.' },
  levelexp: { help: 'Level Exp:', cl: [25, 31, 73, 74], desc: 'Changes the EXP curve. Casual / Hard aim for roughly level 25 / 15 at the EXP that normally gives level 20; Lvl1 disables levelling entirely. BossLevels4/BossLevels6 (Update 73) give levels only from bosses.', notes: 'BossLevels* are not in the help text. Per fusecv on Discord (#iron-soul line 3876): BossLevels4 = one level per 2 of the 8 pre-Graham boss kills (cap level 5); BossLevels6 = one level each for Final Guard, Big Golem, Headhunter, Death, Legion, Balore (cap level 7).' },
  telestart: { help: 'Teleport to Start:', cl: [37], desc: 'Hold L and press Select to teleport back to the starting room.' },
  mapassist: { help: 'Map Assist:', cl: [32], desc: 'Reveals the full map and shows breakable walls (Devanj\'s "noob" patch, Update 32).' },
  majctr: { help: 'Soul Compass:', cl: [48, 49], desc: 'Shows a number next to the HP bar with how many soul canisters and books remain in the current area.', notes: 'URL key "majctr" (internal MajorCounter). The IronSoul pastebin calls it "Countdown".' },
  chaos: { help: 'Double Chaos:', cl: [38, 64], desc: 'Final-boss variant. Double = two Chaos bosses stacked on each other (looks the same, twice the attacks); Spiral = spiral variant added in Update 64.', notes: 'Replaced the old boolean URL key "doublechaos" in Update 64; doublechaos=... is ignored by the current parser (VERIFIED). Spiral was previously the external patch aos_chaos2sp.ips (fusecv thread, research/kemono/resp_448cff.json).', valueNotes: { Spiral: '[I] spiral attack pattern variant (formerly aos_chaos2sp.ips)' } },
  eyes: { cl: [80], desc: 'Chaos eye respawn option (Update 80).', valueNotes: { RespawnClassic: '[I] destroyed Chaos eyes respawn', RespawnFastWeak: '[I] eyes respawn faster but weaker' } },
  bigtoss: { help: 'Big Toss:', cl: [54, 61, 78], desc: 'Enabled = all knockback from enemies is as strong as Balore\'s punch. RandomMpBased added in Update 78.', notes: 'Was a checkbox (bigtoss=true/false) until it became a dropdown; "true"/"false" match no choice and parse to Disabled, so an old bigtoss=true link silently loses Big Toss (VERIFIED by parser test).', valueNotes: { RandomMpBased: '[I] knockback strength randomized depending on MP' } },
  reqallsouls: { help: 'Require All Souls Mode:', cl: [47, 61], desc: 'The door to Chaos in the Chaotic Realm stays locked until the Chaos Ring location is collected, and that location only appears once every soul has been collected.', notes: 'The help text still says the mode gives a starting Soul Eater ring; Update 61 removed that (use startacc=SoulEater, as AreaRequireAllSouls does).' },
  soulGuaren: { help: 'One of Each Enemy Guarentees Soul Drop:', cl: [54], desc: 'For each enemy type one specific instance is chosen that always drops its soul. Enemy spawners are excluded.' },
  dropOnce: { cl: [64, 66, 67], desc: 'Drop Once Only mode (Update 64), formerly the external patch aosrand_onedrop.ips (fusecv, 2024-05-02). [I] each enemy drop slot can only ever drop once.' },
  hidePickups: { cl: [64], desc: 'Hide Pickups mode (Update 64), formerly the external patch aosrand_hidden_equiptment.ips which hid equipment pickups except books (fusecv thread, research/kemono/resp_448cff.json).' },
  noww: { help: 'Block Wrong Warps:', cl: [47], desc: 'Resets the game instead of performing a wrong warp into an unconnected room.' },
  obfPickups: { help: 'Obfuscate Pickups:', cl: [], notes: 'Its introduction is not mentioned in the changelog.', desc: 'No visible in-game effect; makes it harder to read item locations out of the randomized ROM file.' },
  palette: { help: 'Palette Random:', cl: [42, 43, 56], desc: 'Area palette randomization. Mode1 = fixed hue shift per area (safest, fewest combinations); Mode1.5 = hue shift that varies per colour along a generated curve; Mode2 = also boosts/cuts saturation; Harsh = imitates the original, much harsher Mode2 (Update 56).' },
  music: { cl: [87], desc: 'Music pitch randomization (Update 87; fusecv describes it as the audio counterpart of harsh palette rando). [I] Values are increasingly wide pitch ranges.' },
};

function helpSections(ctx) {
  const txt = ctx.R('J(k)'); // module 29 default export = Option Info text
  const out = {};
  for (const sec of txt.split(/\r?\n\r?\n/)) {
    const lines = sec.split(/\r?\n/);
    out[lines[0].trim()] = lines.slice(1).join(' ').trim();
  }
  return out;
}

function docsModel(ctx) {
  const version = ctx.R('Qn().Hv');
  const changelog = ctx.R('J($)'); // module 26 default export = Changelog text
  const updates = [...changelog.matchAll(/Update (\d+)\((\d{4}\/\d{2}\/\d{2})\)/g)];
  const last = updates[updates.length - 1];
  const help = helpSections(ctx);
  const opts = internalOptions(ctx);
  const presets = internalPresets(ctx);
  const views = ['Basic', 'Advanced', 'Obscure'].map((v) => ({ name: v, optionKeys: opts.filter((o) => o.view === v).map((o) => o.key) }));
  const options = [];
  // UI controls that are not settings (no URL key except seed) -- pseudo keys prefixed "ui:"
  options.push({ key: 'seed', label: 'Seed', group: 'Header', type: 'number', values: [], default: '0', description: 'Text input; RNG seed for the randomizer, signed 32-bit integer. "Roll New" button fills a random one.', notes: 'onChange: Integer.parseInt(value,10); unparsable input is ignored (field reverts). Initial value 0 unless the URL has seed=. Disabled (read-only) when the page was opened from a URL that contains seed= (pretty/fuse.js:6105-6126). Roll New = new java.util.Random(Date.now()).next(32) (6127-6136), hidden when locked. Download file is named aosrand_<seed>.gba (6991).', inUrl: true });
  options.push({ key: 'ui:preset', label: 'Preset', group: 'Header', type: 'enum', values: [{ value: 'ChoosePreset', label: 'Choose Preset' }, ...presets.map((p) => ({ value: p.name, label: p.name }))], default: 'ChoosePreset', description: `Dropdown that overwrites ALL ${opts.length} option values with the preset (seed untouched).`, notes: 'Controlled select whose value is always "ChoosePreset", so it snaps back after each choice (VERIFIED). Hidden when the page was opened with seed= in the URL. Not in the share URL. (pretty/fuse.js:6145-6172; option list 1644)', inUrl: false });
  options.push({ key: 'ui:view', label: 'View', group: 'Header', type: 'enum', values: ['Overview', 'Basic', 'Advanced', 'Obscure', 'Patches'].map((v) => ({ value: v, label: v })), default: 'Overview', description: 'Interface view switch (links). See views.', notes: 'Not persisted, not in the URL. (pretty/fuse.js:6182-6309)', inUrl: false });
  for (const o of opts) {
    const a = ANNOT[o.key] || {};
    if (a.help && !(a.help in help)) throw new Error('help section not found: ' + a.help);
    options.push({
      key: o.key,
      label: o.label,
      group: o.view,
      type: o.type,
      values: o.values.map((v, i) => {
        const r = { value: v, label: o.type === 'bool' ? (v === 'true' ? 'checked' : 'unchecked') : v, internal: o.internalValues[i] };
        if (a.valueNotes && a.valueNotes[v]) r.meaning = a.valueNotes[v];
        return r;
      }),
      default: o.default,
      description: a.desc || '',
      descriptionRef: a.help ? `paraphrased from Option Info screen (bundle module 29 = research/fuse-data/logic-help.txt), section "${a.help}" - read that section for the original wording` : `no Option Info section exists; summary compiled from changelog updates ${(a.cl || []).join(', ')}`,
      helpSection: a.help || null,
      changelog: (a.cl || []).map((n) => `Update ${n}`),
      notes: a.notes || '',
      inUrl: o.view === 'Obscure' ? 'only when != default' : 'always',
      urlOrder: o.index,
      scalaClass: o.scalaClass,
      internalField: o.internalField,
    });
  }
  options.push({ key: 'ui:romFile', label: 'Drag rom here / Or select from file browser', group: 'Landing', type: 'file', values: [], default: '', description: 'ROM input (drop zone + <input type=file>, multiple=false). Only acts when exactly one file is given.', notes: 'File is read with FileReader into a fixed 0x800000-byte (8 MiB) buffer (truncated / zero-padded), checksummed, and the page switches to the options screen (pretty/fuse.js:5997-6016). Checksum mismatch only shows a warning.', inUrl: false });
  options.push({ key: 'ui:loadLocalStorage', label: 'Load From Local Storage', group: 'Landing', type: 'other', values: [], default: '', description: 'Button shown on the landing page when localStorage had ANY key at page load; loads the ROM saved by "Save To LocalStorage".', notes: 'See localStorage section.', inUrl: false });
  options.push({ key: 'ui:saveLocalStorage', label: 'Save To LocalStorage', group: 'Header', type: 'other', values: [], default: '', description: 'Button on the options screen (only after the ROM came from a file). Clears localStorage and stores the ROM under "aosrom2".', notes: 'Settings are NOT saved; only the ROM.', inUrl: false });
  options.push({ key: 'ui:patchFormat', label: 'Format: IPS / Relink Obj/Tar', group: 'Patches', type: 'enum', values: [{ value: 'IPS', label: 'IPS' }, { value: 'GRA', label: 'Relink Obj/Tar' }], default: 'IPS', description: 'Radio (name="patchtype"). Chooses between IPS patch lists and relink objects. Disabled once any file has been added.', notes: 'Header text: "Warning: Adding external patches may cause problems. Use at your own risk." (pretty/fuse.js:5783-5841). Not in the share URL.', inUrl: false });
  options.push({ key: 'ui:ipsBefore', label: 'Before: (Drag here / Or select file)', group: 'Patches', type: 'file', values: [], default: '', description: 'IPS mode: list of .ips files applied, in list order, to the clean ROM BEFORE randomization.', notes: 'multiple=true; each entry shows the file name and an "X" remove link. Parsed by aosrando.IPSFile (supports RLE entries); unparsable files are logged and skipped (pretty/fuse.js:5587-5606, 6410-6412).', inUrl: false });
  options.push({ key: 'ui:ipsAfter', label: 'After: (Drag here / Or select file)', group: 'Patches', type: 'file', values: [], default: '', description: 'IPS mode: list of .ips files applied to the randomized output AFTER randomization.', notes: 'pretty/fuse.js:6964.', inUrl: false });
  options.push({ key: 'ui:relinkObjects', label: 'Relink Obj/Tar (Drag here / Or select file)', group: 'Patches', type: 'file', values: [], default: '', description: 'GRA mode: ARM ELF relocatable .o objects, or .tar archives whose *.o members are used; sorted by name. Tar entries expand with +/-; individual members and whole entries removable with X.', notes: 'Objects may carry #ident "shared <id> <version>" (only the highest version of each shared id is kept: "Dropping duplicate share %s version %s") and "removable" (per-member X shown). See research/sdk/readme.txt. Linked together with the 7 built-in relink objects (see other.builtInRelinkObjects). (pretty/fuse.js:5608-5641, 6413-6941)', inUrl: false });
  options.push({ key: 'ui:randomize', label: 'Randomize', group: 'Footer', type: 'other', values: [], default: '', description: 'Generates the ROM; afterwards a "Download" link (blob URL, download="aosrand_<seed>.gba") appears.', notes: 'Not blocked by a checksum mismatch (VERIFIED: generation starts with the synthetic ROM and fails later inside the patcher). The spoiler (item placements) is printed to the browser console, there is no spoiler-log UI option.', inUrl: false });

  const presetsOut = {};
  for (const p of presets) presetsOut[p.name] = p.values;

  return {
    fuseVersion: `Update ${last[1]} (${last[2]}); page version string Qn().Hv = "${version}"`,
    shareUrl: {
      format: '<location.href up to first "?">?seed=<int32>&v=<pageVersion>&<key>=<value>&... ; keys in fixed option order (options[].urlOrder); every Basic/Advanced option is always written, Obscure options only when not at their default; values are written raw (no percent-encoding)',
      versionParam: 'v',
      currentVersion: version,
      example_defaults: buildShareUrl('http://aosrando.surge.sh/', 0, version, opts, Object.fromEntries(opts.map((o) => [o.key, o.default]))),
      notes: [
        'Builder: pretty/fuse.js:6369-6396. Parser: pretty/fuse.js:5856-5893 (query split, RandoInterfaceTop) and 5897-5900 (per-option lookup, seed, v), option parsers Fc(): choice = exact case-sensitive match else default (_d, 17021); checkbox = Scala String.toBoolean case-insensitive "true"/"false", anything else -> false (Sd, 16971).',
        'Parsing: location.search minus "?", split on "&", each piece split at the first "="; pieces without "=" are dropped; no URL-decoding; duplicate keys -> last one wins; unknown keys ignored; missing keys -> option default.',
        'seed: String.toIntOption (signed decimal int32, optional +/-); invalid/overflow -> 0. If the "seed" key is PRESENT (even empty/invalid) the page is LOCKED: seed input and all option controls disabled, Preset picker and Roll New hidden (VERIFIED).',
        `Version check (pretty/fuse.js:6073-6103): only when locked; if v is missing or != page version, shows a block headed "Warning: Share Link Version Mismatch" listing "Share link version: <v>" and "This page version: ${version}" plus a sentence telling both parties to refresh and retry. The link still loads and can still be randomized.`,
        'Links without seed= (e.g. fusecv 2024-04 IronSoul link) just pre-fill options and stay editable; no version check.',
        'Patches (IPS/relink files), view and preset picker state are not part of the share URL.',
        'Legacy keys no longer read: doublechaos (now chaos). Legacy values that no longer match: bigtoss=true/false (now Disabled/Enabled/RandomMpBased), area=Random (now AreaRandom).',
      ].join(' '),
    },
    views: [
      { name: 'Overview', optionKeys: views[0].optionKeys, dynamic: true, rule: 'Default view. Shows every option whose view is Basic PLUS any option whose current value != its default (pretty/fuse.js:6313-6322). optionKeys lists the always-shown (Basic) set.' },
      ...views.map((v) => ({ ...v, dynamic: false, rule: `Shows exactly the options whose view is ${v.name}.` })),
      { name: 'Patches', optionKeys: [], dynamic: false, rule: 'Shows no options, only the patch section (ui:patchFormat, ui:ipsBefore, ui:ipsAfter, ui:relinkObjects).' },
    ],
    options,
    presets: presetsOut,
    presetOrder: presets.map((p) => p.name),
    localStorage: {
      keysRead: ['aosrom', 'aosrom2'],
      keysWritten: ['aosrom2'],
      aosrom: 'Legacy ROM format (read only): one UTF-16 code unit per 2 ROM bytes, big-endian (hi byte = code unit >> 8). Tried first on load (pretty/fuse.js:5932-5947); VERIFIED: with both keys present aosrom wins.',
      aosrom2: 'Current ROM format: chars[0..1] = length as two 15-bit halves (len = (c0&0x7FFF)<<15 | (c1&0x7FFF)); then the ROM as big-endian 16-bit words packed into 15-bit code units (MSB first), so every code unit is <= 0x7FFF (never a surrogate). 8 MiB ROM -> 4,473,927 chars. VERIFIED byte-exact: harness encodeAosrom2()/decodeAosrom2() reproduce the stored string of the page and round-trip. Writer pretty/fuse.js:6038-6067, reader 5948-5957. [I] This is the Update 24 Firefox-safe save format (the old format can contain lone UTF-16 surrogates, which corrupted the ROM).',
      saveBehaviour: 'Save To LocalStorage calls localStorage.clear() (wipes every key of the origin) then setItem("aosrom2", ...); a quota exception is swallowed.',
      loadBehaviour: 'At page load: if localStorage.length > 0 (any key) the landing page shows "Load From Local Storage". Clicking it reads "aosrom" else "aosrom2"; if both missing nothing happens (state reset to base screen).',
      storageStates: { RomStorageNotFound: 'no keys at load: Load hidden', RomStorageFound: 'keys at load: Load shown; Save hidden on options screen', RomStorageReadFile: 'ROM came from a file: Save shown', RomStorageSaved: 'after saving: Save hidden' },
      settingsPersisted: false,
      notes: 'Only the ROM is persisted; option values, seed, view and patches are never written to storage. No sessionStorage/IndexedDB/cookies are used (grep VERIFIED).',
    },
    other: {
      pageTitle: 'Aria of Sorrow Randomizer 2',
      landingPage: ['h2 "Aria of Sorrow Randomizer 2"', 'Disclaimer paragraph (pretty/fuse.js:5923): the page never uploads/downloads game data; output is generated locally from the user-supplied ROM', '[Load From Local Storage]', 'h2 "Drag rom here" / "Or select from file browser" / <input type=file>', 'buttons Info (credits, module 28), FAQ (module 27), Option Info (module 29), Changelog (module 26) - each opens a text screen with "<- Back"', 'link "Re-link patch information and examples" -> https://aosrando.surge.sh/aos_relink_sdk_v1.zip'],
      optionsScreenOrder: ['[CHECKSUM MISMATCH warning]', '[Save To LocalStorage]', '[version mismatch warning]', 'Seed: <input> [Roll New]', 'Preset: <select>', 'View: Overview Basic Advanced Obscure Patches', 'option rows "<Label>: <select|checkbox>" in option order, filtered by view (or the patch section)', 'Share Link: <a href=URL>URL</a>', '[Randomize]', '[Download]'],
      romChecksum: { algorithm: 'n = 0x12345678; for i in 0..len-1: n = (n + (1 + signedByte[i]) * (1 + i)) | 0  (int32, Math.imul); pretty/fuse.js:5421-5436 (ue(), expected value Ce().OQ set by se() at 5421)', expected: ctx.R('Ce().OQ'), expectedHex: '0x' + (ctx.R('Ce().OQ') >>> 0).toString(16).toUpperCase(), bufferSize: 0x800000, onMismatch: 'shows "CHECKSUM MISMATCH" / "Loaded rom may be corrupt, please load a clean rom" but everything stays usable', verification: 'VERIFIED end-to-end: harness syntheticRomMatchingChecksum() builds a garbage 8 MiB buffer solved to this checksum and the banner disappears' },
      builtInRelinkObjects: ['engine_platform_register (module 21)', 'entity_snap_ground (module 22)', 'name_popup_reset (module 23)', 'engine_pickup_reserve (module 20)', 'enemy_mintaur_fake_out (module 18)', 'enemy_nemesis_fix (module 19)', 'consumable_status (module 17, new in 20260913)'],
      spoilerLog: 'No UI toggle exists. During Randomize the core prints "Seed: N", "With rush/Without rush", "Placed <Item> at <Area> - <Location>" and "placed item: <hex id> at item_<hex>" lines to the browser console (VERIFIED in jsdom). Changelog Update 4 mentions leaving the spoiler log on, which refers to this console output.',
      settingsCaseClass: `aosrando settings object "YS" (RandoOptions) has ${Object.keys(ctx.R(DEFAULT_IS_EXPR)).length} fields: Ga = seed, then one field per option (see options[].internalField).`,
      betaBuild: 'fusecv announced https://aosrando.surge.sh/beta/ for test builds (Discord #iron-soul line 3876); share links built there point to /beta/ because the base is location.href. The bundle documented here (page version 20260913) is the build served under /beta/.',
      presetSource: 'Presets: list jt().sz built in pretty/fuse.js:1395-1644 (kH(new _H,"Name",this.field)). IronSoul=this.xc (1495), CopperSoul2024=this.nc = IronSoul with startarm=RandMid, levelexp=BossLevels6 (1498), CopperSoul2026=this.qF = CopperSoul2024 with weaponstat=RandomExcludeStarter (1500).',
    },
  };
}

// ---------------------------------------------------------------- CLI
async function main() {
  const [cmd = 'options', arg] = process.argv.slice(2);
  if (cmd === 'options') {
    const ctx = createFuse();
    console.log('page version (Qn().Hv):', ctx.R('Qn().Hv'));
    for (const o of internalOptions(ctx)) console.log(`${String(o.index).padStart(2)} ${o.key.padEnd(13)} ${o.type.padEnd(4)} ${o.view.padEnd(8)} default=${o.default.padEnd(14)} "${o.label}" [${o.values.join(', ')}]`);
  } else if (cmd === 'presets') {
    const ctx = createFuse();
    for (const p of internalPresets(ctx)) console.log(p.name + '\n  ' + Object.entries(p.values).map(([k, v]) => `${k}=${v}`).join('&'));
  } else if (cmd === 'ui-presets') {
    const ctx = createFuse();
    await loadRom(ctx);
    const names = [...presetSelect(ctx).options].map((o) => o.value).filter((v) => v !== 'ChoosePreset');
    for (const n of names) { await choosePreset(ctx, n); console.log(n + '\n  ' + readShareLink(ctx)); }
  } else if (cmd === 'parse') {
    const ctx = createFuse({ url: arg });
    await loadRom(ctx);
    const out = { url: arg, seed: readSeed(ctx), shareLink: readShareLink(ctx), views: {} };
    for (const v of ['Basic', 'Advanced', 'Obscure']) { await clickView(ctx, v); out.views[v] = readControls(ctx).map((c) => `${c.label}=${c.value}${c.disabled ? ' (disabled)' : ''}`); }
    out.text = ctx.doc.getElementById('randomizer').textContent.slice(0, 400);
    console.log(JSON.stringify(out, null, 2));
  } else if (cmd === 'ui-dump') {
    const ctx = createFuse({ url: arg || 'http://aosrando.surge.sh/' });
    console.log('--- landing page ---\n' + ctx.doc.body.innerHTML);
    await loadRom(ctx);
    for (const v of ['Overview', 'Basic', 'Advanced', 'Obscure', 'Patches']) {
      await clickView(ctx, v);
      console.log(`--- view ${v} (current=${currentView(ctx)}) ---`);
      console.log(ctx.doc.getElementById('randomizer').innerHTML);
    }
  } else if (cmd === 'json') {
    const ctx = createFuse();
    console.log(JSON.stringify({ version: ctx.R('Qn().Hv'), options: internalOptions(ctx), presets: internalPresets(ctx) }, null, 2));
  } else if (cmd === 'docs-json') {
    const ctx = createFuse();
    const out = JSON.stringify(docsModel(ctx), null, 2) + '\n';
    if (arg) { fs.writeFileSync(arg, out); console.log('wrote ' + arg); } else process.stdout.write(out);
  } else if (cmd === 'verify') {
    process.exitCode = (await verify()) ? 0 : 1;
  } else if (cmd === 'eval') { // debug: evaluate an expression inside the Scala.js module scope
    const ctx = createFuse();
    console.log(ctx.R(arg));
  } else {
    console.error('unknown command ' + cmd);
    process.exit(2);
  }
}

module.exports = { syntheticRomMatchingChecksum, encodeAosrom2, decodeAosrom2, createFuse, loadRom, syntheticRom, fuseChecksum, clickView, currentView, readControls, readShareLink, readSeed, presetSelect, choosePreset, setSeed, internalOptions, internalPresets, buildShareUrl, parseShareQuery, verify, docsModel, scalaList, tick, DEFAULT_IS_EXPR };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
