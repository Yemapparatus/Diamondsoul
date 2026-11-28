#!/usr/bin/env node
// Throwaway analysis script (docs/speedup/process.md). Read-only.
// Scans a scratchpad tree for vitest text logs and prints one row per vitest invocation:
// folder, log, start (log mtime date + 'Start at' clock), duration, files, tests, failures.
// Usage: node tools/speedup/process-timeline.mjs <scratchpad-dir> [--since 2026-10-20] [--json out.json]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const root = args[0];
const since = args.includes('--since') ? args[args.indexOf('--since') + 1] : null;
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
if (!root) { console.error('usage: process-timeline.mjs <dir> [--since YYYY-MM-DD] [--json out]'); process.exit(2); }

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const rows = [];
function walk(dir, depth = 0) {
  if (depth > 4) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^speedup-/.test(e.name)) walk(p, depth + 1); continue; }
    if (!/\.(log|txt)$/i.test(e.name)) continue;
    const st = fs.statSync(p);
    if (st.size > 8e6 || st.size < 200) continue;
    const txt = strip(fs.readFileSync(p, 'utf8'));
    // a log may hold several vitest runs (appended); take each 'Duration' block
    const re = /Test Files\s+([^\n]*)\n\s*Tests\s+([^\n]*)\n(?:[^\n]*\n){0,3}?\s*Start at\s+(\d\d:\d\d:\d\d)\n\s*Duration\s+([\d.]+)s/g;
    let m;
    while ((m = re.exec(txt))) {
      const date = st.mtime.toISOString().slice(0, 10);
      if (since && date < since) continue;
      const files = m[1].trim();
      const tests = m[2].trim();
      const failedFiles = /(\d+) failed/.exec(files)?.[1] ?? '0';
      const totalFiles = /\((\d+)\)/.exec(files)?.[1] ?? '?';
      const totalTests = /\((\d+)\)/.exec(tests)?.[1] ?? '?';
      const failedTests = /(\d+) failed/.exec(tests)?.[1] ?? '0';
      rows.push({
        folder: path.relative(root, dir) || '.',
        log: e.name,
        mtime: st.mtime.toISOString().slice(0, 16).replace('T', ' '),
        start: m[3],
        durS: +m[4],
        files: +totalFiles, failedFiles: +failedFiles,
        tests: +totalTests, failedTests: +failedTests,
        workerDied: /Worker exited unexpectedly|heap out of memory|ERR_WORKER/i.test(txt),
      });
    }
  }
}
walk(root);
rows.sort((a, b) => (a.mtime < b.mtime ? -1 : 1));
let total = 0;
console.log('folder\tlog\tmtime(UTC)\tstart(local)\tdur_s\tfiles\tfailedFiles\ttests\tfailedTests\tworkerDied');
for (const r of rows) {
  total += r.durS;
  console.log([r.folder, r.log, r.mtime, r.start, r.durS.toFixed(0), r.files, r.failedFiles, r.tests, r.failedTests, r.workerDied ? 'Y' : ''].join('\t'));
}
const byFolder = {};
for (const r of rows) byFolder[r.folder] = (byFolder[r.folder] ?? 0) + r.durS;
console.log('\nper folder (s):', Object.entries(byFolder).map(([k, v]) => `${k}=${v.toFixed(0)}`).join(', '));
console.log('total vitest wall in these logs:', total.toFixed(0), 's =', (total / 60).toFixed(1), 'min');
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 1));
