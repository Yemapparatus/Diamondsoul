#!/usr/bin/env node
// extract-qol-vendor.mjs - deterministic extractor of the CopperSoul QoL patcher's third-party bytes.
//
// Reads the ORIGINAL bundle research/qol/assets/index-BvE3OyEr.js (sha256 asserted) and writes
//   vendor/qol/templates.json   every pre-assembled byte run the patcher class ($M) writes, as hex with holes
//   vendor/qol/data.json        tables, texts and constants the features compose (palette, MP/cooldown tables,
//                               description texts, tracker tables, sound-table constants)
//   vendor/qol/shanoa-s2.json   the 87 Shanoa graphics blobs (base64), in the bundle's write order; never bundled:
//                               tools/extract-qol-shanoa-diff.mjs turns it into shanoa-s2-diff.json (run it after this)
//   vendor/qol/manifest.json    sha256 / size of each file above
// and same-shaped placeholders without third-party content into vendor-stub/qol/.
//
// How templates are cut (docs/QOL-ENGINE.md "Templates"): every method of $M (plus the private helpers #x2 and
// #Ql) is walked in evaluation order. A template is a maximal straight-line run of this.write() calls; it ends at
// every this.seek(), allocation callback, branch (?:, &&, if, loops, switch), assignment, declaration or other call.
// Arguments that fold to constants (string literals, enum lookups, local constant strings, constant arrays) become
// literal bytes; everything else becomes a hole "{label}" that our engine fills (BL offsets, pointers, ...).
// Templates are keyed "<method>/<n>" with n counted in source order inside the method; runs without any literal
// byte are not emitted. Our engine (src/engines/qol) consumes them in that same order.
//
// Usage: node tools/extract-qol-vendor.mjs [--check]   (--check: compare with the files on disk, write nothing)

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const acorn = require('acorn');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = path.join(ROOT, 'research', 'qol', 'assets', 'index-BvE3OyEr.js');
const BUNDLE_SHA256 = '2a3abb45f40d19b9e6ac966c06abd15a9e4840df5ab8d5fe6b425dd9241d3b7d';
const OUT = path.join(ROOT, 'vendor', 'qol');
const STUB_OUT = path.join(ROOT, 'vendor-stub', 'qol');
const CHECK = process.argv.includes('--check');

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const hex8 = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const toHex = (bytes) => Buffer.from(bytes).toString('hex');
function fail(msg) { throw new Error('extract-qol-vendor: ' + msg); }

// ------------------------------------------------------------------------------------------------
// 1. bundle + runtime values of a few module-scope objects (evaluated by the ORIGINAL code in jsdom)
// ------------------------------------------------------------------------------------------------
const bundleBytes = fs.readFileSync(BUNDLE);
if (sha256(bundleBytes) !== BUNDLE_SHA256) fail(`bundle sha256 mismatch (${sha256(bundleBytes)})`);
const src = bundleBytes.toString('utf8');
const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script' });

const qh = require('./re/qol-headless.js');
const Q = qh.getInternals();
// Global names the folder may resolve (enums, Shanoa constants, sound-table constants).
const GLOBALS = { R: Q.R, b: Q.b, h: Q.h, $1: Q.$1, xA: Q.xA };

// ------------------------------------------------------------------------------------------------
// 2. locate the patcher class and its private helpers
// ------------------------------------------------------------------------------------------------
function findAll(node, pred, out = []) {
  if (!node || typeof node.type !== 'string') return out;
  if (pred(node)) out.push(node);
  for (const k of Object.keys(node)) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    const v = node[k];
    if (Array.isArray(v)) for (const c of v) { if (c && typeof c.type === 'string') findAll(c, pred, out); }
    else if (v && typeof v.type === 'string') findAll(v, pred, out);
  }
  return out;
}
const one = (arr, what) => { if (arr.length !== 1) fail(`expected exactly one ${what}, found ${arr.length}`); return arr[0]; };

const classM = one(findAll(ast, (n) => n.type === 'ClassDeclaration' && n.id && n.id.name === '$M'), 'class $M');
const helper = (name) => one(findAll(ast, (n) => n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name === name && n.right.type === 'FunctionExpression'), 'helper ' + name).right;
const SKIP_METHODS = new Set(['constructor', 'seek', 'write', 'getCurrentPosition', 'bl', 'test']);
const units = [];
for (const m of classM.body.body) {
  if (m.type !== 'MethodDefinition' || m.kind !== 'method') continue;
  if (SKIP_METHODS.has(m.key.name)) continue;
  units.push({ name: m.key.name, fn: m.value });
}
units.push({ name: '#x2', fn: helper('x2') }, { name: '#Ql', fn: helper('Ql') });

// ------------------------------------------------------------------------------------------------
// 3. scope analysis (enough for the constructs used by $M: params, let/const, arrow callbacks, blocks)
// ------------------------------------------------------------------------------------------------
class Scope {
  constructor(parent) { this.parent = parent; this.vars = new Map(); }
  declare(name, info) { this.vars.set(name, { name, assigns: [], mutated: false, ...info }); }
  lookup(name) { for (let s = this; s; s = s.parent) if (s.vars.has(name)) return s.vars.get(name); return null; }
}
const MUTATORS = new Set(['push', 'unshift', 'splice', 'set', 'fill', 'pop', 'shift', 'sort', 'reverse', 'copyWithin']);
const isFn = (n) => n && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression');

function declarePattern(p, scope, info) {
  if (!p) return;
  if (p.type === 'Identifier') scope.declare(p.name, info);
  else if (p.type === 'AssignmentPattern') declarePattern(p.left, scope, info);
  else if (p.type === 'ObjectPattern') for (const pr of p.properties) declarePattern(pr.value || pr.argument, scope, info);
  else if (p.type === 'ArrayPattern') for (const e of p.elements) declarePattern(e, scope, info);
  else if (p.type === 'RestElement') declarePattern(p.argument, scope, info);
}

/** Pass 1: build scopes (node -> Scope) and record declarations, assignments and mutations. */
function analyze(fn) {
  const scopes = new Map();
  function enterFn(f, parent) {
    const s = new Scope(parent);
    scopes.set(f, s);
    for (const p of f.params) declarePattern(p, s, { kind: 'param' });
    for (const p of f.params) visitPatternDefaults(p, s);
    if (f.body.type === 'BlockStatement') { scopes.set(f.body, s); for (const st of f.body.body) visit(st, s); }
    else visit(f.body, s);
  }
  function visitPatternDefaults(p, s) {
    if (!p) return;
    if (p.type === 'AssignmentPattern') { visit(p.right, s); visitPatternDefaults(p.left, s); }
    else if (p.type === 'ObjectPattern') for (const pr of p.properties) visitPatternDefaults(pr.value || pr.argument, s);
  }
  function visit(n, s) {
    if (!n) return;
    switch (n.type) {
      case 'ArrowFunctionExpression': case 'FunctionExpression': enterFn(n, s); return;
      case 'BlockStatement': { const b = new Scope(s); scopes.set(n, b); for (const st of n.body) visit(st, b); return; }
      case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': {
        const b = new Scope(s); scopes.set(n, b);
        for (const k of ['init', 'left', 'test', 'update', 'right']) if (n[k]) visit(n[k], b);
        visit(n.body, b); return;
      }
      case 'SwitchStatement': { visit(n.discriminant, s); const b = new Scope(s); scopes.set(n, b); for (const c of n.cases) { visit(c.test, b); for (const st of c.consequent) visit(st, b); } return; }
      case 'VariableDeclaration':
        for (const d of n.declarations) { declarePattern(d.id, s, { kind: n.kind, init: d.init, scope: s }); if (d.init) visit(d.init, s); }
        return;
      case 'AssignmentExpression': {
        if (n.left.type === 'Identifier') { const v = s.lookup(n.left.name); if (v) v.assigns.push({ op: n.operator, rhs: n.right, scope: s }); }
        else if (n.left.type === 'MemberExpression') { const o = rootIdent(n.left); if (o) { const v = s.lookup(o); if (v) v.mutated = true; } visit(n.left, s); }
        visit(n.right, s); return;
      }
      case 'UpdateExpression': { if (n.argument.type === 'Identifier') { const v = s.lookup(n.argument.name); if (v) v.assigns.push({ op: n.operator, rhs: null, scope: s }); } return; }
      case 'CallExpression': {
        const c = n.callee;
        if (c.type === 'MemberExpression' && !c.computed && MUTATORS.has(c.property.name)) { const o = rootIdent(c.object); if (o) { const v = s.lookup(o); if (v) v.mutated = true; } }
        visit(c, s); for (const a of n.arguments) visit(a, s); return;
      }
      case 'MemberExpression': visit(n.object, s); if (n.computed) visit(n.property, s); return;
      case 'Property': if (n.computed) visit(n.key, s); visit(n.value, s); return;
      case 'LabeledStatement': visit(n.body, s); return;
      case 'BreakStatement': case 'ContinueStatement': case 'Identifier': case 'Literal': case 'ThisExpression': case 'TemplateElement': return;
      default:
        for (const k of Object.keys(n)) {
          if (k === 'type' || k === 'start' || k === 'end') continue;
          const v = n[k];
          if (Array.isArray(v)) for (const c of v) { if (c && typeof c.type === 'string') visit(c, s); }
          else if (v && typeof v.type === 'string') visit(v, s);
        }
    }
  }
  const top = new Scope(null);
  enterFn(fn, top);
  return scopes;
}
function rootIdent(n) { while (n.type === 'MemberExpression') n = n.object; return n.type === 'Identifier' ? n.name : null; }

// ------------------------------------------------------------------------------------------------
// 4. constant folding
// ------------------------------------------------------------------------------------------------
const NO = { ok: false };
const yes = (v) => ({ ok: true, v });
function bindingValue(v, depth) {
  if (v.kind === 'param' || v.mutated || depth > 20) return NO;
  if ('memo' in v) return v.memo;
  v.memo = NO; // recursion guard
  let r = NO;
  if (v.init && v.assigns.length === 0 && v.kind !== 'var') r = fold(v.init, v.scope, depth + 1);
  else if (!v.init && v.assigns.length === 1 && v.assigns[0].op === '=') r = fold(v.assigns[0].rhs, v.assigns[0].scope, depth + 1);
  v.memo = r;
  return r;
}
/** Folds an expression to a JS value, or returns NO. Calls are never folded (except `new Uint8Array(const)`). */
function fold(n, scope, depth = 0) {
  if (!n) return NO;
  switch (n.type) {
    case 'Literal': return n.regex ? NO : yes(n.value);
    case 'TemplateLiteral': {
      let s = n.quasis[0].value.cooked;
      for (let i = 0; i < n.expressions.length; i++) { const e = fold(n.expressions[i], scope, depth); if (!e.ok) return NO; s += String(e.v) + n.quasis[i + 1].value.cooked; }
      return yes(s);
    }
    case 'ArrayExpression': {
      const a = new Array(n.elements.length);
      for (let i = 0; i < n.elements.length; i++) {
        const el = n.elements[i];
        if (el === null) continue; // sparse hole (write() uses forEach, which skips it)
        if (el.type === 'SpreadElement') return NO;
        const e = fold(el, scope, depth); if (!e.ok) return NO; a[i] = e.v;
      }
      return yes(a);
    }
    case 'Identifier': {
      if (n.name === 'undefined') return yes(undefined);
      const v = scope && scope.lookup(n.name);
      if (v) return bindingValue(v, depth);
      if (Object.prototype.hasOwnProperty.call(GLOBALS, n.name)) return yes(GLOBALS[n.name]);
      return NO;
    }
    case 'MemberExpression': {
      const o = fold(n.object, scope, depth); if (!o.ok || o.v === null || o.v === undefined) return NO;
      let key;
      if (n.computed) { const k = fold(n.property, scope, depth); if (!k.ok) return NO; key = k.v; } else key = n.property.name;
      if (key === 'length' && (typeof o.v === 'string' || Array.isArray(o.v))) return yes(o.v.length);
      if (typeof o.v !== 'object' && typeof o.v !== 'function') return NO;
      if (!(key in o.v)) return NO;
      const val = o.v[key];
      return typeof val === 'function' ? NO : yes(val);
    }
    case 'UnaryExpression': {
      const a = fold(n.argument, scope, depth); if (!a.ok) return NO;
      switch (n.operator) { case '!': return yes(!a.v); case '-': return yes(-a.v); case '+': return yes(+a.v); case '~': return yes(~a.v); default: return NO; }
    }
    case 'BinaryExpression': {
      const a = fold(n.left, scope, depth); if (!a.ok) return NO;
      const b = fold(n.right, scope, depth); if (!b.ok) return NO;
      const x = a.v, y = b.v;
      switch (n.operator) {
        case '+': return yes(x + y); case '-': return yes(x - y); case '*': return yes(x * y); case '/': return yes(x / y); case '%': return yes(x % y);
        case '|': return yes(x | y); case '&': return yes(x & y); case '^': return yes(x ^ y);
        case '<<': return yes(x << y); case '>>': return yes(x >> y); case '>>>': return yes(x >>> y);
        case '===': return yes(x === y); case '!==': return yes(x !== y); case '<': return yes(x < y); case '>': return yes(x > y);
        case '<=': return yes(x <= y); case '>=': return yes(x >= y);
        default: return NO;
      }
    }
    case 'ConditionalExpression': { const t = fold(n.test, scope, depth); if (!t.ok) return NO; return fold(t.v ? n.consequent : n.alternate, scope, depth); }
    case 'NewExpression': {
      if (n.callee.type !== 'Identifier' || n.callee.name !== 'Uint8Array' || n.arguments.length !== 1) return NO;
      const a = fold(n.arguments[0], scope, depth); if (!a.ok) return NO;
      if (typeof a.v === 'number') return yes(new Uint8Array(a.v));
      if (Array.isArray(a.v)) return yes(Uint8Array.from(a.v)); // `new Uint8Array([..])` (dense here)
      return NO;
    }
    default: return NO;
  }
}
const toUint8 = (v) => { const x = Number(v); return Number.isFinite(x) ? ((Math.trunc(x) % 256) + 256) % 256 : 0; };
/** The bytes write(v) stores: strings via charCodeAt (Latin-1), arrays/typed arrays via forEach (holes skipped). */
function writeBytes(v) {
  if (typeof v === 'string') { const out = []; for (let i = 0; i < v.length; i++) out.push(v.charCodeAt(i) & 0xFF); return out; }
  if (v instanceof Uint8Array) return Array.from(v);
  if (Array.isArray(v)) { const out = []; v.forEach((x) => out.push(toUint8(x))); return out; }
  return null;
}

// ------------------------------------------------------------------------------------------------
// 5. template walk
// ------------------------------------------------------------------------------------------------
const srcOf = (n) => src.slice(n.start, n.end);
function holeLabel(n) {
  return srcOf(n)
    .replace(/d\(this,z,u1\)\.call\(this,/g, 'u32(')
    .replace(/d\(this,z,we\)\.call\(this,/g, 'u16(')
    .replace(/this\.bl\(/g, 'bl(')
    .replace(/this\./g, '')
    .replace(/\b(\d{6,})\b/g, (m) => hex8(Number(m)))
    .replace(/[{}]/g, '');
}
const isThisCall = (n, name) => n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.object.type === 'ThisExpression' && !n.callee.computed && n.callee.property.name === name;
/** d(this, z, <helper>).call(this, ...) */
function privCall(n) {
  if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression' || n.callee.property.name !== 'call') return null;
  const inner = n.callee.object;
  if (inner.type !== 'CallExpression' || inner.callee.type !== 'Identifier' || inner.callee.name !== 'd' || inner.arguments.length !== 3) return null;
  return inner.arguments[2].type === 'Identifier' ? inner.arguments[2].name : null;
}

function extractTemplates(unit) {
  const scopes = analyze(unit.fn);
  const out = [];
  let cur = null; // { site, alloc, segs: [{bytes:[]}|{hole:label}] }
  let allocStack = [];
  const flush = () => {
    if (cur && cur.segs.some((g) => g.bytes && g.bytes.length)) {
      let hexs = '', holes = [], len = 0;
      for (const g of cur.segs) { if (g.bytes) { hexs += toHex(g.bytes); len += g.bytes.length; } else { hexs += '{' + g.hole + '}'; holes.push(g.hole); } }
      out.push({ key: `${unit.name}/${out.length}`, site: cur.site, alloc: cur.alloc, len, holes: holes.length, hex: hexs });
    }
    cur = null;
  };
  const ensure = () => { if (!cur) cur = { site: null, alloc: allocStack[allocStack.length - 1] || null, segs: [] }; };
  const addBytes = (bytes) => { ensure(); const last = cur.segs[cur.segs.length - 1]; if (last && last.bytes) last.bytes.push(...bytes); else cur.segs.push({ bytes: [...bytes] }); };
  const addHole = (label) => { ensure(); cur.segs.push({ hole: label }); };

  function scopeFor(n, s) { return scopes.get(n) || s; }
  function visitFnBody(f, s) {
    const fs_ = scopes.get(f) || s;
    if (f.body.type === 'BlockStatement') for (const st of f.body.body) visit(st, fs_);
    else visit(f.body, fs_);
  }
  function visit(n, s) {
    if (!n) return;
    switch (n.type) {
      case 'ExpressionStatement': visit(n.expression, s); return;
      case 'SequenceExpression': for (const e of n.expressions) visit(e, s); return;
      case 'ParenthesizedExpression': visit(n.expression, s); return;
      case 'CallExpression': {
        if (isThisCall(n, 'seek')) {
          flush();
          const f = fold(n.arguments[0], s);
          const site = f.ok && typeof f.v === 'number' ? hex8((f.v & 0xF7FFFFFF) | 0x08000000) : holeLabel(n.arguments[0]);
          cur = { site, alloc: allocStack[allocStack.length - 1] || null, segs: [] };
          return;
        }
        if (isThisCall(n, 'write')) {
          const a = n.arguments[0];
          const f = fold(a, s);
          const bytes = f.ok ? writeBytes(f.v) : null;
          if (bytes) addBytes(bytes); else addHole(holeLabel(a));
          return;
        }
        const pc = privCall(n);
        if (pc === 'j') { // allocation: d(this,z,j).call(this, region, callback)
          flush();
          const region = n.arguments[1].value;
          const cb = n.arguments[2];
          if (!isFn(cb)) fail(`${unit.name}: allocation without callback`);
          allocStack.push(region); visitFnBody(cb, s); flush(); allocStack.pop();
          return;
        }
        if (pc) { flush(); return; } // #Ql, #ti, #x2, u1/we in expression position
        flush();
        visit(n.callee, s);
        for (const a of n.arguments) { if (isFn(a)) { flush(); visitFnBody(a, s); flush(); } else visit(a, s); }
        flush();
        return;
      }
      case 'ArrowFunctionExpression': case 'FunctionExpression': flush(); visitFnBody(n, s); flush(); return;
      case 'AssignmentExpression': flush(); visit(n.right, s); flush(); return;
      case 'ConditionalExpression': visit(n.test, s); flush(); visit(n.consequent, s); flush(); visit(n.alternate, s); flush(); return;
      case 'LogicalExpression': visit(n.left, s); flush(); visit(n.right, s); flush(); return;
      case 'IfStatement': visit(n.test, s); flush(); visit(n.consequent, s); flush(); if (n.alternate) visit(n.alternate, s); flush(); return;
      case 'BlockStatement': { const b = scopeFor(n, s); for (const st of n.body) visit(st, b); return; }
      case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': { flush(); const b = scopeFor(n, s); visit(n.body, b); flush(); return; }
      case 'SwitchStatement': { flush(); const b = scopeFor(n, s); for (const c of n.cases) { for (const st of c.consequent) visit(st, b); flush(); } flush(); return; }
      case 'VariableDeclaration': flush(); for (const d of n.declarations) if (d.init) { if (isFn(d.init)) { flush(); visitFnBody(d.init, s); flush(); } else visit(d.init, s); } flush(); return;
      case 'ReturnStatement': if (n.argument) visit(n.argument, s); flush(); return;
      case 'BreakStatement': case 'ContinueStatement': flush(); return;
      case 'Literal': case 'Identifier': case 'ThisExpression': case 'TemplateLiteral': return;
      case 'MemberExpression': visit(n.object, s); if (n.computed) visit(n.property, s); return;
      case 'ArrayExpression': for (const e of n.elements) if (e) visit(e, s); return;
      case 'BinaryExpression': visit(n.left, s); visit(n.right, s); return;
      case 'UnaryExpression': visit(n.argument, s); return;
      case 'NewExpression': for (const a of n.arguments) visit(a, s); return;
      default: flush(); return; // UpdateExpression etc.: boundary
    }
  }
  visitFnBody(unit.fn, scopes.get(unit.fn));
  flush();
  return { out, scopes };
}

const templates = {};
const unitScopes = new Map();
let nTemplates = 0, nHoles = 0, nLiteral = 0;
for (const u of units) {
  const { out, scopes } = extractTemplates(u);
  unitScopes.set(u.name, scopes);
  for (const t of out) {
    const { key, ...rest } = t;
    templates[key] = rest;
    nTemplates++; nHoles += t.holes; nLiteral += t.len;
  }
}

// ------------------------------------------------------------------------------------------------
// 6. data: tables, texts and constants that features compose at patch time
// ------------------------------------------------------------------------------------------------
const unitByName = Object.fromEntries(units.map((u) => [u.name, u]));
function scopeAt(unitName, node) {
  // innermost scope containing node: walk all scoped nodes of the unit and pick the smallest enclosing range
  const scopes = unitScopes.get(unitName);
  let best = null, bestLen = Infinity;
  for (const [k, s] of scopes) if (k.start <= node.start && node.end <= k.end && k.end - k.start < bestLen) { best = s; bestLen = k.end - k.start; }
  return best;
}
const foldIn = (unitName, node) => { const r = fold(node, scopeAt(unitName, node)); if (!r.ok) fail(`cannot fold ${srcOf(node).slice(0, 80)}`); return r.v; };
const inUnit = (unitName, pred) => findAll(unitByName[unitName].fn, pred);

// Shanoa palette: 16 RGB triples converted by #r2 at patch time.
const paletteRgb = foldIn('playAsShanoa', one(inUnit('playAsShanoa', (n) => n.type === 'VariableDeclarator' && n.id.name === 'b1' && n.init && n.init.type === 'ArrayExpression'), 'palette declarator').init);
if (paletteRgb.length !== 16 || paletteRgb.some((t) => t.length !== 3)) fail('palette shape');

// Shanoa blue-soul flag array: new Uint8Array(R.BLUE.Death+1) with selected ids set to 1.
const blueDecl = one(inUnit('playAsShanoa', (n) => n.type === 'VariableDeclarator' && n.id.name === 'v1' && n.init && n.init.type === 'NewExpression'), 'blue flag array');
const blueFlagLength = foldIn('playAsShanoa', blueDecl.init.arguments[0]);
const blueFlagIds = inUnit('playAsShanoa', (n) => n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && n.left.object.type === 'Identifier' && n.left.object.name === 'v1' && n.left.computed)
  .map((n) => { if (foldIn('playAsShanoa', n.right) !== true) fail('blue flag value'); return foldIn('playAsShanoa', n.left.property); });
if (blueFlagIds.length !== 6) fail('blue flag count');

// Shanoa description strings: two switch statements over the red-soul / weapon id.
function descriptions(kind) {
  const sw = inUnit('playAsShanoa', (n) => n.type === 'SwitchStatement');
  if (sw.length !== 2) fail('expected 2 description switches');
  const s = kind === 'red' ? sw[0] : sw[1];
  const entries = [];
  let cancel = null;
  for (const c of s.cases) {
    const id = foldIn('playAsShanoa', c.test);
    const st = c.consequent[0];
    if (!st || st.type !== 'ExpressionStatement' || st.expression.type !== 'AssignmentExpression' || st.expression.operator !== '+=' || st.expression.right.type !== 'TemplateLiteral') fail('description case shape');
    const tl = st.expression.right;
    const ex = tl.expressions.map(srcOf);
    const quasis = tl.quasis.map((x) => x.value.cooked);
    if (kind === 'red') {
      if (ex.length !== 1 || ex[0] !== 'h.redSoulData[M]') fail('red description expression');
    } else {
      if (ex.length !== 2 || ex[0] !== 'h.weaponData[M][0]') fail('weapon description expression');
      const ce = tl.expressions[1];
      if (ce.type !== 'ConditionalExpression' || srcOf(ce.test) !== 'h.weaponData[M][1]===255' || ce.consequent.type !== 'Literal' || ce.alternate.type !== 'BinaryExpression' || srcOf(ce.alternate.left) !== 'h.weaponData[M][1]') fail('weapon cancel expression');
      const cc = { none: ce.consequent.value, noneValue: ce.test.right.value, suffix: ce.alternate.right.value };
      if (cancel && JSON.stringify(cancel) !== JSON.stringify(cc)) fail('weapon cancel expression differs between cases');
      cancel = cc;
    }
    entries.push([id, ...quasis]);
  }
  // header (`let _ = "\x01\x00"`) and footer (`_ += "\x06\n"`) around the switch
  const loop = one(inUnit('playAsShanoa', (n) => n.type === 'ForStatement' && n.body.type === 'BlockStatement' && n.body.body.includes(s)), 'description loop');
  const hdr = one(loop.body.body.filter((x) => x.type === 'VariableDeclaration'), 'description header').declarations[0];
  const ftr = loop.body.body.find((x) => x.type === 'ExpressionStatement' && x.expression.type === 'SequenceExpression');
  const footer = ftr && ftr.expression.expressions[0];
  if (!footer || footer.type !== 'AssignmentExpression' || footer.operator !== '+=') fail('description footer');
  const first = foldIn('playAsShanoa', loop.init.declarations[0].init);
  const bound = foldIn('playAsShanoa', loop.test.right); // M < bound
  return { header: foldIn('playAsShanoa', hdr.init), footer: foldIn('playAsShanoa', footer.right), firstId: first, endId: bound, entries, ...(cancel ? { cancel } : {}) };
}
const redSoulText = descriptions('red');
const weaponText = descriptions('weapon');

// In-game tracker: 17 [flag index, mask] pairs and 13 save-room lists (h1(list, areaSlot)).
const trackerFlagChecks = foldIn('ingameTracker', one(inUnit('ingameTracker', (n) => n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name === 'T' && n.right.type === 'ArrayExpression'), 'tracker flag table').right);
if (trackerFlagChecks.length !== 17) fail('tracker flag table length');
const saveRoomLists = inUnit('ingameTracker', (n) => n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'h1')
  .map((n) => ({ slot: foldIn('ingameTracker', n.arguments[1]), rooms: foldIn('ingameTracker', n.arguments[0]).map((a) => hex8(a)) }));
if (saveRoomLists.length !== 13) fail('tracker save-room list count');

// Sound-table constants used by muteBGM / playAsShanoa (static members of the bundle's classes).
const statics = (cls) => Object.fromEntries(Object.getOwnPropertyNames(cls).filter((k) => !['length', 'name', 'prototype'].includes(k)).map((k) => [k, cls[k]]));
const soundTable = statics(Q.$1);
const soundPointers = statics(Q.xA);

const h = Q.h;
const data = {
  note: 'Third-party data extracted from the CopperSoul QoL patcher by tools/extract-qol-vendor.mjs. Do not edit.',
  bundleSha256: BUNDLE_SHA256,
  shanoa: {
    paletteRgb,
    weaponMp: h.weaponData.map((x) => [...x]),
    redSoulCooldown: [...h.redSoulData],
    blueSoulFlags: { length: blueFlagLength, ids: blueFlagIds },
    redSoulText,
    weaponText,
  },
  tracker: { flagChecks: trackerFlagChecks, saveRoomLists },
  soundTable,
  soundPointers,
};

// Shanoa s2 blobs, in the bundle's for-in order (= write order).
const s2Keys = Object.keys(Q.s2);
const s2 = {
  note: 'Third-party graphics blobs written verbatim by the CopperSoul QoL patcher when playing as Shanoa (tools/extract-qol-vendor.mjs).',
  bundleSha256: BUNDLE_SHA256,
  blobs: s2Keys.map((k) => [hex8(Number(k)), Buffer.from(Q.s2[k]).toString('base64')]),
};
// Cross-check with docs/re/qol-blobs (independent extraction via the bundle's own decoder), when present.
const blobManifest = path.join(ROOT, 'docs', 're', 'qol-blobs', 'manifest.json');
let s2Checked = 0;
if (fs.existsSync(blobManifest)) {
  const man = JSON.parse(fs.readFileSync(blobManifest, 'utf8'));
  for (const [addr, b64] of s2.blobs) {
    const f = man.files.find((x) => x.gba === addr);
    if (!f) fail('s2 blob missing in docs/re/qol-blobs manifest: ' + addr);
    if (f.sha1 !== sha1(Buffer.from(b64, 'base64'))) fail('s2 blob sha1 differs from docs/re/qol-blobs: ' + addr);
    s2Checked++;
  }
}

const templatesDoc = {
  note: 'Third-party machine code / data templates extracted from the CopperSoul QoL patcher by tools/extract-qol-vendor.mjs. Do not edit. hex = literal bytes; {label} = a hole filled by the engine (label = normalized source of the original argument).',
  bundleSha256: BUNDLE_SHA256,
  stats: { templates: nTemplates, holes: nHoles, literalBytes: nLiteral },
  templates,
};

// ------------------------------------------------------------------------------------------------
// 7. output (deterministic: stable key order, no timestamps)
// ------------------------------------------------------------------------------------------------
function jsonTemplates(doc) {
  const lines = ['{'];
  lines.push(` "note": ${JSON.stringify(doc.note)},`);
  lines.push(` "bundleSha256": ${JSON.stringify(doc.bundleSha256)},`);
  lines.push(` "stats": ${JSON.stringify(doc.stats)},`);
  const keys = Object.keys(doc.templates);
  lines.push(' "templates": {');
  keys.forEach((k, i) => lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(doc.templates[k])}${i < keys.length - 1 ? ',' : ''}`));
  lines.push(' }');
  lines.push('}');
  return lines.join('\n') + '\n';
}
const files = {
  'templates.json': jsonTemplates(templatesDoc),
  'data.json': JSON.stringify(data, null, 1) + '\n',
  'shanoa-s2.json': JSON.stringify(s2, null, 1) + '\n',
};
const manifest = {
  note: 'Generated by node tools/extract-qol-vendor.mjs from the CopperSoul QoL patcher bundle. Third-party material (author: dacoyaqi, https://coppersoulqol.surge.sh/); see vendor/PERMISSIONS.json.',
  bundle: 'research/qol/assets/index-BvE3OyEr.js',
  bundleSha256: BUNDLE_SHA256,
  files: Object.entries(files).map(([name, text]) => ({ file: name, bytes: Buffer.byteLength(text), sha256: sha256(Buffer.from(text)) })),
};
files['manifest.json'] = JSON.stringify(manifest, null, 1) + '\n';

const STUB_NOTE = 'Public-build placeholder: the CopperSoul QoL templates are not included in this build (see docs/PUBLIC-RELEASE.md).';
const stubFiles = {
  'templates.json': JSON.stringify({ stub: true, note: STUB_NOTE, bundleSha256: BUNDLE_SHA256, stats: { templates: 0, holes: 0, literalBytes: 0 }, templates: {} }, null, 1) + '\n',
  'data.json': JSON.stringify({ stub: true, note: STUB_NOTE, bundleSha256: BUNDLE_SHA256, shanoa: null, tracker: null, soundTable: {}, soundPointers: {} }, null, 1) + '\n',
  'shanoa-s2.json': JSON.stringify({ stub: true, note: STUB_NOTE, bundleSha256: BUNDLE_SHA256, blobs: [] }, null, 1) + '\n',
  'manifest.json': JSON.stringify({ stub: true, note: STUB_NOTE, bundle: manifest.bundle, bundleSha256: BUNDLE_SHA256, files: [] }, null, 1) + '\n',
};

let differences = 0;
function emit(dir, set) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(set)) {
    const p = path.join(dir, name);
    const old = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    if (old === text) continue;
    differences++;
    if (CHECK) console.log(`differs: ${path.relative(ROOT, p)}`);
    else fs.writeFileSync(p, text);
  }
}
emit(OUT, files);
emit(STUB_OUT, stubFiles);
qh.closeEnv();
console.log(`templates: ${nTemplates} (${nLiteral} literal bytes, ${nHoles} holes); s2 blobs: ${s2.blobs.length}${s2Checked ? ` (sha1 cross-checked with docs/re/qol-blobs)` : ''}`);
console.log(CHECK ? (differences ? `CHECK FAILED: ${differences} file(s) differ` : 'CHECK OK: vendor/qol and vendor-stub/qol are up to date')
  : `wrote ${path.relative(ROOT, OUT)} and ${path.relative(ROOT, STUB_OUT)} (${differences} file(s) changed)`);
if (CHECK && differences) process.exitCode = 1;
