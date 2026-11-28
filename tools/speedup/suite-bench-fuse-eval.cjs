#!/usr/bin/env node
'use strict';
// Throwaway micro-benchmark (docs/speedup/suite.md): cost of one fresh Fuse bundle instance, split into
// compile and evaluate, with the engine's current method (new Function + unique trailing comment) and with a
// V8 code cache (vm.Script cachedData produced after the first evaluation, fixed-width unique comment so the
// source length - part of V8's cache check - stays the same).
// Usage: node tools/speedup/suite-bench-fuse-eval.cjs [runs=3]
// Uses jsdom's DOMParser for Qn()'s graphml (like fuse-headless.js 'direct'); the engine uses XmlLiteParser.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { performance } = require('perf_hooks');

const ROOT = path.resolve(__dirname, '..', '..');
const RUNS = Number(process.argv[2] || 3);
const ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
const REPL = 'function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';
const SHADOWED = ['window', 'self', 'globalThis', 'document', 'console', 'DOMParser', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'requestAnimationFrame', 'cancelAnimationFrame', 'MessageChannel', 'performance', 'Blob', 'FileReader', 'URL', 'MSApp', '__REACT_DEVTOOLS_GLOBAL_HOOK__'];

const t0 = performance.now();
const raw = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
const text = raw.replace(ANCHOR, REPL);
const { JSDOM } = require(path.join(ROOT, 'tools/node_modules/jsdom'));
const XmlDOMParser = new JSDOM('').window.DOMParser;
let xmlMs = 0;
class TimedParser {
  parseFromString(s, m) { const a = performance.now(); try { return new XmlDOMParser().parseFromString(s, m); } finally { xmlMs += performance.now() - a; } }
}
console.log(`setup (read 1.9 MB + jsdom require): ${(performance.now() - t0).toFixed(0)} ms`);

function values() {
  const sandbox = {};
  const con = { log() {}, info() {}, warn() {}, error() {}, debug() {}, trace() {} };
  Object.assign(sandbox, { window: sandbox, self: sandbox, console: con, DOMParser: TimedParser });
  const v = { window: sandbox, self: sandbox, globalThis: sandbox, console: con, DOMParser: TimedParser,
    setTimeout, clearTimeout, setInterval, clearInterval };
  return { sandbox, args: SHADOWED.map((k) => v[k]) };
}
function run(fn) {
  const { sandbox, args } = values();
  xmlMs = 0;
  const a = performance.now();
  try { fn.apply(sandbox, args); } catch (e) { /* expected: no document */ }
  const ms = performance.now() - a;
  if (typeof sandbox.__fuseRE !== 'function') throw new Error('no accessor');
  // touch something so the instance is really usable
  const ver = sandbox.__fuseRE('Qn().Hv'); // page version field of the 20260913 bundle (Jn().Ev in 20260531)
  return { ms, xml: xmlMs, ver };
}

let counter = 0;
const results = { newFunction: [], vmNoCache: [], vmCached: [] };
// 1. current engine method
for (let i = 0; i < RUNS; i++) {
  const a = performance.now();
  const fn = new Function(...SHADOWED, `${text}\n//# fuse-instance-${++counter}`);
  const c = performance.now() - a;
  const r = run(fn);
  results.newFunction.push({ compile: c, evaluate: r.ms, xml: r.xml });
}
// 2. vm.Script, no cache (first one also produces the cache after evaluation)
const wrap = (n) => `(function(${SHADOWED.join(',')}){${text}\n})\n//# fuse-instance-${String(n).padStart(8, '0')}`;
let cachedData = null;
for (let i = 0; i < RUNS; i++) {
  const a = performance.now();
  const s = new vm.Script(wrap(++counter), { filename: 'aosrando-opt-bundle.js' });
  const fn = s.runInThisContext();
  const c = performance.now() - a;
  const r = run(fn);
  results.vmNoCache.push({ compile: c, evaluate: r.ms, xml: r.xml });
  if (!cachedData) {
    const b = performance.now();
    cachedData = s.createCachedData();
    console.log(`createCachedData after evaluation: ${(cachedData.length / 1048576).toFixed(2)} MiB in ${(performance.now() - b).toFixed(0)} ms`);
  }
}
// 3. vm.Script with the code cache
for (let i = 0; i < RUNS; i++) {
  const a = performance.now();
  const s = new vm.Script(wrap(++counter), { filename: 'aosrando-opt-bundle.js', cachedData });
  const fn = s.runInThisContext();
  const c = performance.now() - a;
  if (s.cachedDataRejected) console.log('cache REJECTED');
  const r = run(fn);
  results.vmCached.push({ compile: c, evaluate: r.ms, xml: r.xml, rejected: s.cachedDataRejected });
}
for (const [k, v] of Object.entries(results)) {
  console.log(k.padEnd(12) + v.map((x) => `compile ${x.compile.toFixed(0)} + eval ${x.evaluate.toFixed(0)} (graphml ${x.xml.toFixed(0)}) = ${(x.compile + x.evaluate).toFixed(0)} ms`).join(' | '));
}
const mem = process.memoryUsage();
console.log(`rss ${(mem.rss / 1048576).toFixed(0)} MiB, heap ${(mem.heapUsed / 1048576).toFixed(0)} MiB`);
