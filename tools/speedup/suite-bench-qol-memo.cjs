#!/usr/bin/env node
'use strict';
// Throwaway micro-benchmark (docs/speedup/suite.md): the QoL oracle's direct patch with the page's input CRC32
// (Q.Jn, a pure function of the bytes) memoized by content sha1, and env.captured cleared after each call.
// Nothing in tools/re is changed: the memo wraps the exported binding in this process only.
// Usage: AOS_ROM=<clean rom> node --expose-gc tools/speedup/suite-bench-qol-memo.cjs [runs=8]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { performance } = require('perf_hooks');

const ROOT = path.resolve(__dirname, '..', '..');
const RUNS = Number(process.argv[2] || 8);
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM));
const qh = require(path.join(ROOT, 'tools/re/qol-headless.js'));
const env = qh.getEnv();
const Q = env.Q;
const plain = [];
for (let i = 0; i < RUNS; i++) { const t = performance.now(); qh.patch(rom, { preset: i % 2 ? 'IronSoul' : 'CopperSoul' }); plain.push(performance.now() - t); }
const ref = qh.patch(rom, { preset: 'IronSoul' });
env.captured.length = 0;

const orig = Q.Jn;
const memo = new Map();
Q.Jn = function (bytes) {
  const k = bytes.length + ':' + crypto.createHash('sha1').update(bytes).digest('hex');
  if (!memo.has(k)) memo.set(k, orig.call(this, bytes));
  return memo.get(k);
};
const memoT = [];
let out;
for (let i = 0; i < RUNS; i++) {
  const t = performance.now();
  out = qh.patch(rom, { preset: i % 2 ? 'IronSoul' : 'CopperSoul' });
  env.captured.length = 0;
  memoT.push(performance.now() - t);
}
if (global.gc) global.gc();
const m = process.memoryUsage();
console.log(`plain qh.patch:            ${plain.map((x) => x.toFixed(0)).join(', ')} ms`);
console.log(`memo CRC + clear captured: ${memoT.map((x) => x.toFixed(0)).join(', ')} ms (IronSoul output identical: ${Buffer.from(out).equals(Buffer.from(ref))})`);
console.log(`arrayBuffers after ${RUNS} memo runs + gc: ${(m.arrayBuffers / 1048576).toFixed(0)} MiB`);
qh.closeEnv();
