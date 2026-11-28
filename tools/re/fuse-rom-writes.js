#!/usr/bin/env node
'use strict';
/*
 * fuse-rom-writes.js - ROM write tracer for Fuse's "Aria of Sorrow Randomizer 2" (page version 20260913, the
 * https://aosrando.surge.sh/beta/ build; every minified name below belongs to it).
 *
 * Documentation: docs/re/fuse-patches.md (section "Method") and docs/re/fuse-rom-usage.json.
 *
 * What it does
 *   Executes the ORIGINAL bundle research/fuse/aosrando-opt-bundle.js in a node:vm context with one
 *   injected line at the top of webpack module 3 (window.__fuseRE = s => eval(s); exposes module scope,
 *   no behavioural change; same hook as tools/re/fuse-headless.js). Then:
 *     - the ROM handed to the randomizer is a Scala.js Array[Byte] (class En) whose backing Int8Array is
 *       wrapped in a Proxy: every element write (rom.b[i] = v, also the ByteBuffer putShort/putInt path)
 *       and every bulk write (rom.b.set(src, off), used by En.prototype.T = System.arraycopy, i.e. by the
 *       Thumb assembler's Ju() and by the ELF linkers) is logged with the current attribution label;
 *     - methods of every aosrando.tweaks.* / armthumb.elf32.* / gbautils.RomAllocator / *Randomizer$
 *       class are wrapped so writes are attributed to the innermost Scala class+method;
 *     - module functions Ju (assemble+write a Thumb patch), hc (RomAllocator reserve) and fc (allocator
 *       cursor) are wrapped to record patch origins / allocations;
 *     - Randomizer.randomize (ne) is re-compiled from its own source text with every statement, every
 *       sequence-expression element, every element of `cond || (a, b, c)` / `cond && (a, b)` and every
 *       statement inside `if (...) {...}` blocks wrapped in its own try/catch and labelled
 *       "Zt#<path>@L<line in research/pretty/fuse.js>" (see `zt-statements`). The label prefix stays "Zt#"
 *       (the function's minified name in 20260531) so that label consumers such as fuse-rom-usage-build.js
 *       keep one format; <path> and <line> refer to the 20260913 function ne.
 *       [DEBUG-CONTINUE] This is needed only because the synthetic ROM is not a real Aria ROM: stages that
 *       follow vanilla pointers crash on garbage data; with per-statement try/catch the later, mostly
 *       data-independent patch stages still run. Every caught exception is reported.
 *   Synthetic fills: A and B (two xorshift seeds; a write whose address is identical under both fills is
 *   "fixed", one whose address differs is "data-dependent"), P / PB (A / B plus every vanilla pointer
 *   location of addrlist-b made to point inside the ROM), 00, ff.
 *   [DEBUG-SYNTH] runOnce() also pre-sets the entity-type byte of the 118 item-location entities to the
 *   pickup type (as fuse-headless.js --debug-synth-item-entities) so the item write-back completes.
 *
 * There is NO game ROM in this project and none may be downloaded. The input checksum is not checked
 * here at all (the tracer calls Zt directly, like engine 'direct' of fuse-headless.js with
 * FUSE_DEBUG_SKIP_CHECKSUM). Nothing produced here is a playable ROM.
 *
 * CLI
 *   node tools/re/fuse-rom-writes.js run   [--query "k=v&..."] [--preset NAME] [--seed N] [--fill A|B|P|PB|ff|00] [--json out.json]
 *   node tools/re/fuse-rom-writes.js sweep  --out <dir> [--filter REGEX] [--fills A,B]
 *        (default + every non-default option value + every preset; --filter keeps config ids matching REGEX)
 *   node tools/re/fuse-rom-writes.js listing --configs "q1;;q2;;preset:NAME" [--out f.txt]   (disassembly of every patch)
 *   node tools/re/fuse-rom-writes.js zt-statements               (prints the statement table of Zt with pretty line numbers)
 *   Gap G1 (docs/re/fuse-pipeline.md "Gap G1 resolution"): `run`, `listing` and `sweep` accept
 *   --rom <file.gba> to trace a user-supplied ROM (never committed) or a [DEBUG-SYNTH-WORLD] ROM from
 *   tools/re/golden-synth-world.js instead of a synthetic fill; the item-entity forcing is then OFF.
 *   `sweep --rom` traces once per config and writes the summary under each --fills label (default A,B);
 *   `sweep --no-bytes` omits written byte values from the per-config files.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const BUNDLE = path.join(ROOT, 'research', 'fuse', 'aosrando-opt-bundle.js');
const PRETTY = path.join(ROOT, 'research', 'pretty', 'fuse.js');
const NM = path.join(ROOT, 'tools', 'node_modules');
const SETTINGS_JSON = path.join(ROOT, 'docs', 're', 'fuse-settings.json');
const HOOK_ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
const HOOK_REPLACEMENT = 'function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';
const ROM_SIZE = 0x800000;

const hex = (v, w = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(w, '0');
const gba = (off) => hex(0x08000000 + off);

// ------------------------------------------------------------------------------------------------
// synthetic ROMs
// ------------------------------------------------------------------------------------------------
function syntheticRom(kind) {
  const b = new Uint8Array(ROM_SIZE);
  if (kind === '00') return b;
  if (kind === 'ff') return b.fill(0xff);
  let x = kind === 'B' || kind === 'PB' ? 0x9E3779B9 : 0x12345678; // A = same xorshift as fuse-headless.js syntheticRom()
  for (let i = 0; i < b.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x & 0xff; }
  if (kind === 'P' || kind === 'PB') {
    // [DEBUG-SYNTH] pointer-sane variant: every vanilla ROM-pointer location (addrlist-b = m24) holds a
    // pointer into the ROM (to a per-location pseudo-random 4-aligned address in 0x08100000..0x084FFFFF),
    // so stages that follow vanilla pointers read in-range data instead of crashing.
    const list = fs.readFileSync(path.join(ROOT, 'research', 'fuse-data', 'addrlist-b.txt'), 'utf8').split(/\r?\n/).filter(Boolean).map((v) => parseInt(v, 16));
    for (const a of list) {
      const o = a - 0x08000000; let h = Math.imul(a ^ 0x5bd1e995, 0x01000193) >>> 0;
      const v = 0x08100000 + ((h % 0x400000) & ~3);
      b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255;
    }
  }
  return b;
}

// ------------------------------------------------------------------------------------------------
// bundle loading
// ------------------------------------------------------------------------------------------------
let srcCache = null;
function bundleSrc() { return srcCache || (srcCache = fs.readFileSync(BUNDLE, 'utf8')); }

function loadCore() {
  const { JSDOM } = require(path.join(NM, 'jsdom'));
  const xmlWin = new JSDOM('').window;
  const consoleLines = [];
  const push = (lvl) => (...a) => consoleLines.push((lvl ? lvl + ': ' : '') + a.map(String).join(' '));
  const sandbox = { console: { log: push(''), info: push('INFO'), warn: push('WARN'), error: push('ERROR'), debug: push('DEBUG'), trace: push('TRACE') },
    setTimeout, clearTimeout, setInterval, clearInterval, DOMParser: xmlWin.DOMParser };
  sandbox.window = sandbox; sandbox.self = sandbox;
  vm.createContext(sandbox);
  const src = bundleSrc();
  if (!src.includes(HOOK_ANCHOR)) throw new Error('hook anchor not found');
  try { vm.runInContext(src.replace(HOOK_ANCHOR, HOOK_REPLACEMENT), sandbox, { filename: 'aosrando-opt-bundle.js' }); } catch (e) { /* expected: ReactDOM.render without document */ }
  const R = sandbox.__fuseRE;
  if (typeof R !== 'function') throw new Error('module 3 did not initialise');
  return { R, sandbox, consoleLines };
}

/** [{ctor, name}] for every Scala class whose $classData name matches `filter`. */
function discoverClasses(filter) {
  const src = bundleSrc();
  const out = [];
  // the classData factory is minified too (bn in 20260531, yn in 20260913)
  const re = /\$classData=[\w$]+\(\{[\w$]+:0\},!1,"([^"]+)"/g;
  let m;
  while ((m = re.exec(src))) {
    const name = m[1];
    if (!filter(name)) continue;
    const before = src.slice(Math.max(0, m.index - 64), m.index);
    let ctor = null;
    const d = /([A-Za-z_$][\w$]*)\.prototype\.$/.exec(before);
    if (d) ctor = d[1];
    else {
      const v = /([A-Za-z_$][\w$]*)\.$/.exec(before);
      if (v) {
        const back = src.slice(Math.max(0, m.index - 200000), m.index);
        const re2 = new RegExp('\\(' + v[1].replace(/\$/g, '\\$') + '=([A-Za-z_$][\\w$]*)\\.prototype\\)', 'g');
        let mm, last = null; while ((mm = re2.exec(back))) last = mm[1];
        ctor = last;
      }
    }
    if (ctor) out.push({ ctor, name });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// tracking
// ------------------------------------------------------------------------------------------------
class Tracker {
  constructor() { this.labels = ['<top>']; this.reset(); }
  reset() {
    this.writes = new Map(); // off -> {v, old, label, n}
    this.bulk = [];           // {off, len, label}
    this.patches = [];        // Wu: {org, len, label}
    this.allocs = [];         // ic/rc
    this.errors = [];         // Zt statement errors
    this.readCount = 0;
    this.readMap = null;      // optional Uint8Array
    this.events = [];
  }
  get label() { const L = this.labels; const parts = [L[1]]; if (L.length > 2) parts.push(L[2]); if (L.length > 3) parts.push(L[L.length - 1]); return parts.join(" > "); }
  write(off, v, old) {
    const e = this.writes.get(off);
    if (e) { e.v = v & 0xff; e.n++; if (!e.labels.includes(this.label)) e.labels.push(this.label); } else this.writes.set(off, { v: v & 0xff, old: old & 0xff, labels: [this.label], n: 1 });
  }
}

function makeTrackedRom(R, bytes, T) {
  const En = R('En');
  const ta = new Int8Array(ROM_SIZE);
  ta.set(new Int8Array(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, ROM_SIZE)));
  const isIdx = (p) => typeof p === 'string' && p.length > 0 && p.charCodeAt(0) >= 48 && p.charCodeAt(0) <= 57;
  const proxy = new Proxy(ta, {
    get(t, p) {
      if (isIdx(p)) { T.readCount++; if (T.readMap) T.readMap[+p] = 1; return t[p]; }
      if (p === 'set') {
        return (src, off = 0) => {
          const s = src instanceof Int8Array || src instanceof Uint8Array ? src : Int8Array.from(src);
          for (let i = 0; i < s.length; i++) T.write(off + i, s[i], t[off + i]);
          T.bulk.push({ off, len: s.length, label: T.label });
          return t.set(s, off);
        };
      }
      if (p === 'length') return t.length;
      const v = Reflect.get(t, p, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(t, p, v) {
      if (isIdx(p)) { const i = +p; T.write(i, v, t[i]); t[i] = v; return true; }
      t[p] = v; return true;
    },
  });
  const rom = new En(0);
  rom.b = proxy;
  rom.V = function () { return rom; }; // ne starts with n.LF.V() (clone); keep the tracked instance
  return { rom, raw: ta };
}

function instrumentClasses(R, T, filter) {
  const classes = discoverClasses(filter);
  const done = new Set();
  const problems = [];
  for (const { ctor, name } of classes) {
    let proto;
    try { proto = R(ctor).prototype; } catch (e) { problems.push(`${ctor}: ${e.message}`); continue; }
    if (!proto || !proto.$classData || proto.$classData.name !== name) { problems.push(`${ctor}: classData ${proto && proto.$classData && proto.$classData.name} != ${name}`); continue; }
    if (done.has(proto)) continue; done.add(proto);
    for (const k of Object.getOwnPropertyNames(proto)) {
      if (k === 'constructor' || k === '$classData') continue;
      const f = proto[k];
      if (typeof f !== 'function' || f.__traced) continue;
      const label = name.replace(/^aosrando\./, '') + '.' + k;
      const w = function (...a) { T.labels.push(label); try { return f.apply(this, a); } finally { T.labels.pop(); } };
      w.__traced = true; w.__orig = f;
      proto[k] = w;
    }
  }
  return { classes, problems };
}

function instrumentFunctions(R, sandbox, T) {
  sandbox.__T = T;
  // Ju(prog, rom, base): assemble Ku program and copy to rom at (Bk||base)&0x1FFFFFF
  R(`Ju = (function (orig) { return function (n, t, e) { var org = 0 !== n.Bk ? n.Bk : e; window.__T.patches.push({ org: org, len: n.Ed.m(), label: window.__T.label }); return orig.apply(this, arguments); }; })(Ju)`);
  // RomAllocator (class lc, base field xX) reserve hc(alloc, start, len, nameOpt) and cursor fc(alloc)
  R(`hc = (function (orig) { return function (n, t, e, r) { window.__T.allocs.push({ kind: 'reserve', start: t, len: e, base: n.xX, label: window.__T.label }); return orig.apply(this, arguments); }; })(hc)`);
  R(`fc = (function (orig) { return function (n) { var v = orig.apply(this, arguments); window.__T.allocs.push({ kind: 'cursor', value: v, base: n.xX, label: window.__T.label }); return v; }; })(fc)`);
}

// ------------------------------------------------------------------------------------------------
// Zt instrumentation (Randomizer.randomize, minified ne in 20260913): recursive statement splitting
//   - top-level statements, sequence-expression elements, `cond || (a, b, c)` / `cond && (a, b)`
//     expression statements (turned into `if (!cond) {...}` / `if (cond) {...}`), and the bodies of
//     `if (...) {...} [else {...}]` blocks are each wrapped in their own try/catch with a label.
//   - the same transformation is applied to the pretty-printed copy (research/pretty/fuse.js) only to
//     obtain line numbers; both ASTs have the same shape (asserted).
// ------------------------------------------------------------------------------------------------
function parseFn(src) {
  const acorn = require(path.join(NM, 'acorn'));
  const ast = acorn.parse('(' + src + ')', { ecmaVersion: 2022, locations: true });
  return ast.body[0].expression;
}

function buildInstrumentedZt(origSrc, prettySrc, prettyStartLine) {
  const A = parseFn(origSrc), B = parseFn(prettySrc);
  const prettyLines = prettySrc.split('\n');
  const table = [];
  const code = (n) => origSrc.slice(n.start - 1, n.end - 1);
  const lbl = (p, nb, kind) => {
    const line = nb.loc.start.line;
    table.push({ path: p, kind, prettyLine: prettyStartLine + line - 1, prettyCode: (prettyLines[line - 1] || '').trim().slice(0, 160) });
    return table.length - 1;
  };
  const same = (a, b) => { if (a.type !== b.type) throw new Error(`AST mismatch ${a.type} vs ${b.type}`); };
  function unitExpr(ea, eb, p) {
    same(ea, eb);
    if (ea.type === 'SequenceExpression') return ea.expressions.map((x, k) => unitExpr(x, eb.expressions[k], `${p}.${k}`)).join('\n');
    if (ea.type === 'LogicalExpression' && (ea.operator === '||' || ea.operator === '&&') && ea.right.type === 'SequenceExpression') {
      const i = lbl(p, eb, 'cond');
      const cond = ea.operator === '||' ? `!(${code(ea.left)})` : `(${code(ea.left)})`;
      return `window.__ztL(${i}); if (${cond}) {\n${ea.right.expressions.map((x, k) => unitExpr(x, eb.right.expressions[k], `${p}.${k}`)).join('\n')}\n}`;
    }
    const i = lbl(p, eb, 'expr');
    return `window.__ztL(${i}); try { (${code(ea)}); } catch (__e) { window.__ztE(${i}, __e); }`;
  }
  function block(ba, bb, p) { return ba.body.map((s, k) => unitStmt(s, bb.body[k], `${p}.${k}`)).join('\n'); }
  function unitStmt(sa, sb, p) {
    same(sa, sb);
    if (sa.type === 'ExpressionStatement') return unitExpr(sa.expression, sb.expression, p);
    if (sa.type === 'IfStatement' && sa.consequent.type === 'BlockStatement' && (!sa.alternate || sa.alternate.type === 'BlockStatement')) {
      const i = lbl(p, sb, 'if');
      let s = `window.__ztL(${i}); if (${code(sa.test)}) {\n${block(sa.consequent, sb.consequent, p + 'T')}\n}`;
      if (sa.alternate) s += ` else {\n${block(sa.alternate, sb.alternate, p + 'F')}\n}`;
      return s;
    }
    if (sa.type === 'ReturnStatement' && sa.argument && sa.argument.type === 'SequenceExpression') {
      const ex = sa.argument.expressions, exb = sb.argument.expressions;
      const parts = ex.slice(0, -1).map((x, k) => unitExpr(x, exb[k], `${p}.${k}`));
      const i = lbl(`${p}.${ex.length - 1}`, exb[ex.length - 1], 'return');
      parts.push(`window.__ztL(${i}); return (${code(ex[ex.length - 1])});`);
      return parts.join('\n');
    }
    const i = lbl(p, sb, 'stmt');
    return `window.__ztL(${i}); try { ${code(sa)} } catch (__e) { window.__ztE(${i}, __e); }`;
  }
  const body = A.body.body.map((s, k) => unitStmt(s, B.body.body[k], String(k))).join('\n');
  return { table, fnSrc: `(function ne(${A.params.map((x) => x.name).join(',')}) {\n${body}\n})` };
}

let ztCache = null;
/** Label table of the instrumented Zt = ne (pretty/fuse.js line numbers) plus the instrumented source. */
function ztStatementTable(R) {
  if (ztCache) return ztCache;
  const orig = String(R('ne'));
  const pretty = fs.readFileSync(PRETTY, 'utf8').split('\n');
  const startLine = pretty.findIndex((l) => /^\s*function ne\(n\) \{/.test(l));
  if (startLine < 0) throw new Error('function ne(n) not found in ' + PRETTY + ' (research/pretty/fuse.js must be the pretty copy of the 20260913 bundle)');
  let depth = 0, endLine = -1;
  for (let i = startLine; i < pretty.length; i++) {
    for (const ch of pretty[i]) { if (ch === '{') depth++; else if (ch === '}') depth--; }
    if (depth === 0 && i > startLine) { endLine = i; break; }
  }
  const prettySrc = pretty.slice(startLine, endLine + 1).join('\n');
  const built = buildInstrumentedZt(orig, prettySrc, startLine + 1);
  ztCache = { table: built.table, fnSrc: built.fnSrc, startLine: startLine + 1 };
  return ztCache;
}

function installInstrumentedZt(R, sandbox, T) {
  const { table, fnSrc } = ztStatementTable(R);
  sandbox.__ztL = (i) => { T.labels[1] = `Zt#${table[i].path}@L${table[i].prettyLine}`; };
  sandbox.__ztE = (i, e) => { T.errors.push({ stmt: table[i].path, line: table[i].prettyLine, error: (e && e.$classData ? e.$classData.name : (e && e.name)) + ': ' + (e && (e.wu !== undefined ? e.wu : e.message)) }); };
  R(`ne = ${fnSrc}`);
}

// ------------------------------------------------------------------------------------------------
// settings
// ------------------------------------------------------------------------------------------------
// Option definitions (Ee().Do): Nb() key, $b() default index, Fc(s) value -> index, Ec(i) index -> value,
// Gc(settings) index read from settings, Dc(settings, i) apply (see fuse-headless.js directSettings).
function optionList(R) {
  const defs = R('Ee().Do');
  const opts = []; for (let it = defs.o(); it.j();) opts.push(it.i());
  return opts;
}

function buildSettings(R, { values = {}, preset = null, seed = 0 } = {}) {
  const opts = optionList(R);
  let idx;
  if (preset) {
    let found = null;
    for (let it = R('jt().sz').o(); it.j();) { const kv = it.i(); if (kv.y() === preset) found = kv.D ? kv.D() : kv.K(); }
    if (!found) throw new Error('unknown preset ' + preset);
    idx = opts.map((o) => o.Gc(found));
  } else {
    idx = opts.map((o) => (Object.prototype.hasOwnProperty.call(values, o.Nb()) ? o.Fc(String(values[o.Nb()])) : o.$b()));
  }
  const def = R('jt().yc');
  let s = Object.assign(Object.create(Object.getPrototypeOf(def)), def);
  s.Ga = seed | 0; // seed field of YS (RandoOptions)
  opts.forEach((o, i) => { s = o.Dc(s, idx[i]); });
  const effective = Object.fromEntries(opts.map((o, i) => [o.Nb(), o.Ec(idx[i])]));
  return { settings: s, effective };
}

// ------------------------------------------------------------------------------------------------
// one traced randomize() run
// ------------------------------------------------------------------------------------------------
function makeSession() {
  const core = loadCore();
  const T = new Tracker();
  const ins = instrumentClasses(core.R, T, (n) => /^aosrando\.(tweaks\.|[A-Za-z]+Randomizer\$|logic\.[A-Za-z0-9]+Router\$|ClassifyTreasurePool\$|IPSFile)/.test(n) || /^armthumb\.elf32\./.test(n) || n === 'gbautils.RomAllocator');
  instrumentFunctions(core.R, core.sandbox, T);
  installInstrumentedZt(core.R, core.sandbox, T);
  return { ...core, T, ins };
}

/**
 * [DEBUG-SYNTH] Force the entity-type byte (+5) of every ItemLocation entity (Xm().pi[*].Fz) to the pickup
 * type Vu().aI so the item write-back statement (ne L4928) does not abort on the synthetic ROM.
 * Same trick as fuse-headless.js --debug-synth-item-entities. Applied to the INPUT, not logged as a write.
 */
function synthItemEntities(R, rom) {
  const pi = R('Xm().pi'); const aI = R('Vu().aI'); let n = 0;
  for (let it = pi.o(); it.j();) { const kv = it.i(); const loc = kv.D ? kv.D() : kv.K(); rom[(loc.Fz & 0x1ffffff) + 5] = aI; n++; }
  return n;
}

function runOnce(S, { values = {}, preset = null, seed = 0, fill = 'A', readMap = false, synthItems, inputBytes = null } = {}) {
  const { R, T } = S;
  T.reset();
  T.labels = ['<setup>', '<setup>'];
  if (readMap) T.readMap = new Uint8Array(ROM_SIZE);
  const { settings, effective } = buildSettings(R, { values, preset, seed });
  // Gap G1: `inputBytes` (a user-supplied ROM, or the [DEBUG-SYNTH-WORLD] ROM of golden-synth-world.js)
  // replaces the synthetic fill; it is normalised to 8 MiB exactly like the page (truncate / zero-pad).
  // [DEBUG-SYNTH] item-entity forcing defaults to ON only for the synthetic fills.
  let input;
  if (inputBytes) { input = new Uint8Array(ROM_SIZE); input.set(inputBytes.subarray(0, Math.min(inputBytes.length, ROM_SIZE))); } else input = syntheticRom(fill);
  if (synthItems === undefined) synthItems = !inputBytes;
  if (synthItems) synthItemEntities(R, input);
  const { rom, raw } = makeTrackedRom(R, input, T);
  const Zt = R('Zt'); const ne = R('ne'); // Randomizer class, Randomizer.randomize (instrumented)
  const CF = R('(Pt || (Pt = new Rt), Pt.CF)');
  T.labels = ['<randomize>', 'Zt#?'];
  const nLog = S.consoleLines.length;
  let fatal = null;
  const t0 = Date.now();
  try { ne(new Zt(rom, R('Qn().pD'), R('Qn().nD'), R('Qn().fD'), CF, settings, R('Ps().Wz'))); } catch (e) { fatal = String(e && (e.wu || e.message) || e); }
  const ms = Date.now() - t0;
  const out = new Uint8Array(raw.buffer.slice(0));
  return { effective, fatal, ms, T: { writes: T.writes, bulk: T.bulk.slice(), patches: T.patches.slice(), allocs: T.allocs.slice(), errors: T.errors.slice(), readCount: T.readCount, readMap: T.readMap }, input, out, console: S.consoleLines.slice(nLog) };
}

/** Merge per-byte writes into ranges [start,end) with identical label sets. */
function writeRanges(writes) {
  const offs = [...writes.keys()].sort((a, b) => a - b);
  const ranges = [];
  let cur = null;
  for (const o of offs) {
    const w = writes.get(o);
    const key = w.labels.join('|');
    if (cur && o === cur.end && cur.key === key) { cur.end++; cur.bytes.push(w.v); cur.changed += w.v !== w.old ? 1 : 0; }
    else { cur = { start: o, end: o + 1, key, labels: w.labels, bytes: [w.v], changed: w.v !== w.old ? 1 : 0 }; ranges.push(cur); }
  }
  return ranges;
}

function summarizeRun(r, { maxBytes = 64 } = {}) {
  const ranges = writeRanges(r.T.writes).map((x) => ({
    start: gba(x.start), end: gba(x.end), len: x.end - x.start, labels: x.labels,
    bytes: x.end - x.start <= maxBytes ? Buffer.from(x.bytes).toString('hex') : undefined,
  }));
  return {
    effective: r.effective, fatal: r.fatal, ms: r.ms,
    zstErrors: r.T.errors,
    patches: r.T.patches.map((p) => ({ org: hex(p.org), len: p.len, label: p.label })),
    allocs: r.T.allocs.map((a) => ({ ...a, start: a.start !== undefined ? hex(a.start) : undefined, value: a.value !== undefined ? hex(a.value) : undefined, base: hex(a.base) })),
    nBytesWritten: r.T.writes.size,
    ranges,
  };
}

// ------------------------------------------------------------------------------------------------
// CLI
// ------------------------------------------------------------------------------------------------
function parseQuery(q) {
  const o = {};
  if (!q || typeof q !== "string") return o;
  for (const p of q.replace(/^\?/, '').split('&')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i)] = p.slice(i + 1); }
  return o;
}

async function main(argv) {
  const cmd = argv[0];
  const flags = {};
  for (let i = 1; i < argv.length; i++) { if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; }
  if (cmd === 'zt-statements') {
    const { R } = loadCore();
    const { table } = ztStatementTable(R);
    for (const s of table) console.log(`${s.path}\tL${s.prettyLine}\t${s.kind}\t${s.prettyCode}`);
    return 0;
  }
  // Gap G1: --rom <file> traces a user-supplied ROM (or a [DEBUG-SYNTH-WORLD] ROM) instead of a synthetic fill.
  const romBytes = flags.rom && flags.rom !== true ? new Uint8Array(fs.readFileSync(flags.rom)) : null;
  if (cmd === 'run') {
    const S = makeSession();
    const values = parseQuery(flags.query);
    const seed = flags.seed !== undefined ? Number(flags.seed) : (values.seed !== undefined ? Number(values.seed) : 0);
    delete values.seed; delete values.v;
    const r = runOnce(S, { values, preset: flags.preset || null, seed, fill: flags.fill || 'A', inputBytes: romBytes });
    const sum = summarizeRun(r);
    if (flags.json) fs.writeFileSync(flags.json, JSON.stringify(sum, null, 1));
    console.log(`fatal=${sum.fatal} ms=${sum.ms} bytesWritten=${sum.nBytesWritten} ranges=${sum.ranges.length} patches=${sum.patches.length} stmtErrors=${sum.zstErrors.length}`);
    if (flags.verbose) for (const e of sum.zstErrors) console.log('  ERR', e.stmt, 'L' + e.line, e.error);
    return 0;
  }
  if (cmd === 'listing') {
    // Disassemble every assembled (Wu) patch and dump every other write range, for one or more configs.
    // --configs "q1;;q2;;preset:NAME" ; output to --out (default stdout)
    const { disasm, format } = require('./thumb-disasm');
    const S = makeSession();
    const cfgs = String(flags.configs === true ? '' : (flags.configs || '')).split(';;');
    const seen = new Set(); const out = [];
    for (const c of cfgs) {
      const preset = c.startsWith('preset:') ? c.slice(7) : null;
      const values = preset ? {} : parseQuery(c);
      const r = runOnce(S, { values, preset, seed: Number(flags.seed || 0), fill: flags.fill || 'A', inputBytes: romBytes });
      out.push('\n================ config: ' + (c || '(default)') + '  errors: ' + JSON.stringify(r.T.errors.map((e) => e.stmt + '@L' + e.line)));
      const inWu = new Set();
      const byLabel = new Map();
      for (const p of r.T.patches) {
        const base = p.org & 0x1FFFFFF;
        for (let i = 0; i < p.len; i++) inWu.add(base + i);
        if (!byLabel.has(p.label)) byLabel.set(p.label, []);
        byLabel.get(p.label).push(p);
      }
      for (const [lab, ps] of byLabel) {
        const blocks = [];
        for (const p of ps) {
          const base = p.org & 0x1FFFFFF; const bytes = r.out.subarray(base, base + p.len);
          const key = base + ':' + Buffer.from(bytes).toString('hex');
          if (seen.has(key)) continue; seen.add(key);
          blocks.push('-- Wu patch @ ' + gba(base) + ' len ' + p.len + ' (file 0x' + base.toString(16).toUpperCase() + ')\n' + format(disasm(new Uint8Array(bytes), 0x08000000 + base)));
        }
        if (blocks.length) out.push('\n######## ' + lab + '\n' + blocks.join('\n'));
      }
      const rng = writeRanges(r.T.writes).filter((x) => { for (let o = x.start; o < x.end; o++) if (!inWu.has(o)) return true; return false; });
      const direct = new Map();
      for (const x of rng) { const k = x.labels.join(' | '); if (!direct.has(k)) direct.set(k, []); direct.get(k).push(x); }
      for (const [lab, xs] of direct) {
        const lines = xs.map((x) => '  ' + gba(x.start) + '..' + gba(x.end) + ' (' + (x.end - x.start) + ' B) = ' + Buffer.from(x.bytes.slice(0, 48)).toString('hex') + (x.end - x.start > 48 ? '...' : ''));
        const key = 'direct:' + lab + lines.join();
        if (seen.has(key)) continue; seen.add(key);
        out.push('\n######## direct writes: ' + lab + '  (' + xs.length + ' ranges)\n' + lines.slice(0, 40).join('\n') + (lines.length > 40 ? '\n  ... ' + (lines.length - 40) + ' more ranges' : ''));
      }
    }
    if (flags.out) fs.writeFileSync(flags.out, out.join('\n')); else console.log(out.join('\n'));
    return 0;
  }
  if (cmd === 'sweep') {
    const outDir = flags.out || path.join(ROOT, 'tools', 're', 'out-sweep');
    fs.mkdirSync(outDir, { recursive: true });
    const S = makeSession();
    const settingsDoc = JSON.parse(fs.readFileSync(SETTINGS_JSON, 'utf8'));
    const configs = [{ id: 'default', values: {} }];
    for (const o of settingsDoc.options) {
      if (o.key.startsWith('ui:') || o.key === 'seed') continue;
      for (const v of o.values || []) {
        const val = typeof v === 'object' ? v.value : v;
        if (String(val) === String(o.default)) continue;
        configs.push({ id: `${o.key}=${val}`, values: { [o.key]: val } });
      }
    }
    for (const p of settingsDoc.presetOrder || []) configs.push({ id: `preset:${p}`, preset: p });
    if (flags.filter) { const re = new RegExp(flags.filter); for (let i = configs.length - 1; i >= 0; i--) if (!re.test(configs[i].id)) configs.splice(i, 1); }
    const fills = (flags.fills || 'A,B').split(',');
    const index = [];
    // Gap G1: with --rom the ROM is traced ONCE per config and the same summary is written under every
    // label in --fills (default A,B), so tools/re/fuse-rom-usage-build.js (which compares fills A and B to
    // separate fixed from ROM-dependent addresses) treats every observed address of that single ROM as
    // listed. --no-bytes drops the byte payload (`bytes`) from the summaries (no ROM-derived bytes on disk).
    for (const c of configs) {
      let cached = null;
      for (const fill of fills) {
        if (!romBytes || !cached) {
          const r = runOnce(S, { values: c.values || {}, preset: c.preset || null, seed: Number(flags.seed || 0), fill, inputBytes: romBytes });
          cached = summarizeRun(r, { maxBytes: flags['no-bytes'] ? 0 : 4096 });
          if (flags['no-bytes']) for (const x of cached.ranges) delete x.bytes;
        }
        const sum = cached;
        const file = `${c.id.replace(/[^A-Za-z0-9_.=-]/g, '_')}.${fill}.json`;
        fs.writeFileSync(path.join(outDir, file), JSON.stringify({ id: c.id, fill, romSource: romBytes ? 'file:' + path.basename(flags.rom) : 'synthetic:' + fill, ...sum }));
        index.push({ id: c.id, fill, file, fatal: sum.fatal, ms: sum.ms, bytes: sum.nBytesWritten, errors: sum.zstErrors.length });
        console.log(`${c.id} [${fill}] bytes=${sum.nBytesWritten} errs=${sum.zstErrors.length} ${sum.ms}ms${sum.fatal ? ' FATAL ' + sum.fatal : ''}`);
      }
    }
    fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 1));
    return 0;
  }
  const lines = fs.readFileSync(__filename, 'utf8').split('\n');
  console.log(lines.slice(2, lines.findIndex((l, i) => i > 2 && l.trim() === '*/') + 1).join('\n'));
  return 2;
}

module.exports = { loadCore, makeSession, runOnce, summarizeRun, writeRanges, buildSettings, syntheticRom, ztStatementTable, discoverClasses, makeTrackedRom, Tracker, hex, gba };

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e && e.stack || e); process.exit(1); });
}
