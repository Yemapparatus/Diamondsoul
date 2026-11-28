#!/usr/bin/env node
'use strict';
// Throwaway micro-benchmark (docs/speedup/suite.md): unit costs of the original-code oracles the vitest suite
// calls most, and the memory the QoL oracle keeps between calls.
// Usage: AOS_ROM=<clean rom> node tools/speedup/suite-bench-oracles.cjs [qolRuns=8] [fuseUiRuns=1]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { performance } = require('perf_hooks');

const ROOT = path.resolve(__dirname, '..', '..');
const QOL_RUNS = Number(process.argv[2] || 8);
const UI_RUNS = Number(process.argv[3] || 1);
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM));
const mb = (n) => (n / 1048576).toFixed(0);
const memLine = () => { const m = process.memoryUsage(); return `rss ${mb(m.rss)} MiB, arrayBuffers ${mb(m.arrayBuffers)} MiB`; };

(async () => {
  // ---- unit costs that every comparison pays ----
  let a = performance.now();
  for (let i = 0; i < 5; i++) crypto.createHash('sha1').update(rom).digest('hex');
  console.log(`sha1 of 8 MiB (node:crypto): ${((performance.now() - a) / 5).toFixed(1)} ms`);
  a = performance.now();
  for (let i = 0; i < 5; i++) rom.slice();
  console.log(`8 MiB slice: ${((performance.now() - a) / 5).toFixed(1)} ms`);
  const copy = rom.slice(); copy[0x7fffff] ^= 1;
  a = performance.now();
  for (let i = 0; i < 5; i++) Buffer.from(rom.buffer).equals(Buffer.from(copy.buffer));
  console.log(`Buffer.equals 8 MiB: ${((performance.now() - a) / 5).toFixed(1)} ms`);

  // ---- QoL oracle (jsdom env reused; direct mode = the app's reducer + click handler) ----
  const qh = require(path.join(ROOT, 'tools/re/qol-headless.js'));
  a = performance.now();
  qh.getEnv();
  console.log(`QoL oracle env (jsdom + bundle eval), once per process: ${(performance.now() - a).toFixed(0)} ms; ${memLine()}`);
  const Q = qh.getInternals();
  a = performance.now();
  for (let i = 0; i < 3; i++) Q.Jn(rom);
  console.log(`  QoL page CRC32 of the input (Q.Jn, runs inside every buildSettings): ${((performance.now() - a) / 3).toFixed(0)} ms`);
  const times = [];
  for (let i = 0; i < QOL_RUNS; i++) {
    const t = performance.now();
    qh.patch(rom, { preset: i % 2 ? 'IronSoul' : 'CopperSoul' });
    times.push(performance.now() - t);
  }
  console.log(`  qh.patch x${QOL_RUNS}: ${times.map((x) => x.toFixed(0)).join(', ')} ms; captured outputs kept: ${qh.getEnv().captured.length}; ${memLine()}`);
  qh.getEnv().captured.length = 0;
  if (global.gc) global.gc();
  console.log(`  after clearing env.captured${global.gc ? ' + gc' : ''}: ${memLine()}`);
  qh.closeEnv();

  // ---- Fuse oracle: 'direct' (vm context) and 'ui' (jsdom page + React) ----
  const fh = require(path.join(ROOT, 'tools/re/fuse-headless.js'));
  for (const engine of ['direct', ...Array(UI_RUNS).fill('ui')]) {
    const t = performance.now();
    const r = await fh.generate({ rom, engine, preset: 'CopperSoul2026', seed: 0 });
    const ms = performance.now() - t;
    console.log(`fuse-headless ${engine}: ${ms.toFixed(0)} ms total; timings ${JSON.stringify(r.log.timings || {})}; out sha1 ${crypto.createHash('sha1').update(r.rom).digest('hex').slice(0, 12)}; ${memLine()}`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
