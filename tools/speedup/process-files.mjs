#!/usr/bin/env node
// Throwaway analysis script (docs/speedup/process.md). Read-only.
// Reads vitest JSON reports (one full run, possibly split into passes) and prints, per test file: wall time,
// summed test time, emulator test time, test count and the impact group the file belongs to; then totals per
// group. The groups model "what does a change of kind X have to re-run" (section 4 of process.md).
// Usage: node tools/speedup/process-files.mjs <report.json> [<report2.json> ...] [--out rows.json]
import fs from 'node:fs';

const args = process.argv.slice(2);
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
const inputs = args.filter((a, i) => a !== '--out' && args[i - 1] !== '--out');

// Impact groups. "mod:<id>" = a DiamondSoul mod's own file; "ds-shared" = DiamondSoul files every mod change must run;
// "orig" = files that compare our engines with the original tools (oracles, golden hashes) and do not turn
// DiamondSoul on, except to prove that DiamondSoul off is byte-identical; "ui" = page/UI files; "unit" = the rest.
const GROUP = [
  [/^diamond-(all|framework|templates|pipeline|review|ruleset|share|ui|card-dom|card-public)\.test\.ts$/, 'ds-shared'],
  [/^diamond-relinkAdapter(-bytes|-sdk)?\.test\.ts$/, 'ds-relink'],
  [/^diamond-kaizoGraham(-ui)?\.test\.ts$/, 'mod:kaizoGraham'],
  [/^diamond-roomEffects(Label)?\.test\.ts$/, 'mod:roomEffects'],
  [/^diamond-([A-Za-z0-9]+)\.test\.ts$/, (m) => `mod:${m[1]}`],
  [/^(fuse|qol|qol-fuse|e2e|relink|core-originals|fuse-relink-rebase|pipeline)\.test\.ts$/, 'orig'],
  [/^(palette|palette-share|palette-ui)\.test\.ts$/, 'palette'],
  [/^(ui|ui-dom|ui-engines|ui-fixes|ui-relink-members)\.test\.ts$/, 'ui'],
];
const groupOf = (n) => {
  for (const [re, g] of GROUP) {
    const m = re.exec(n);
    if (m) return typeof g === 'function' ? g(m) : g;
  }
  return 'unit';
};

const rows = {};
let runStart = Infinity;
let runEnd = 0;
for (const f of inputs) {
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const t of j.testResults) {
    const n = t.name.replace(/.*tests[\\/]/, '');
    const wall = (t.endTime - t.startTime) / 1000;
    runStart = Math.min(runStart, t.startTime);
    runEnd = Math.max(runEnd, t.endTime);
    const sum = t.assertionResults.reduce((a, x) => a + (x.duration || 0), 0) / 1000;
    const emu = t.assertionResults.filter((x) => /emulator|tools\/emu|headless/i.test(x.fullName)).reduce((a, x) => a + (x.duration || 0), 0) / 1000;
    rows[n] = { group: groupOf(n), wall: +wall.toFixed(1), sum: +sum.toFixed(1), emu: +emu.toFixed(1), tests: t.assertionResults.length };
  }
}
const ent = Object.entries(rows).sort((a, b) => b[1].wall - a[1].wall);
console.log('file'.padEnd(42), 'group'.padEnd(22), 'wall_s'.padStart(7), 'sum_s'.padStart(7), 'emu_s'.padStart(7), 'tests'.padStart(6));
for (const [n, r] of ent) console.log(n.padEnd(42), r.group.padEnd(22), String(Math.round(r.wall)).padStart(7), String(Math.round(r.sum)).padStart(7), String(Math.round(r.emu)).padStart(7), String(r.tests).padStart(6));
const G = {};
for (const r of Object.values(rows)) {
  const g = r.group.startsWith('mod:') ? 'mod:*' : r.group;
  G[g] ??= { files: 0, wall: 0, emu: 0, tests: 0 };
  G[g].files++;
  G[g].wall += r.wall;
  G[g].emu += r.emu;
  G[g].tests += r.tests;
}
const tot = Object.values(rows).reduce((a, r) => a + r.wall, 0);
console.log('\nper group (file wall s, share of summed file wall):');
for (const [g, v] of Object.entries(G).sort((a, b) => b[1].wall - a[1].wall))
  console.log(' ', g.padEnd(12), String(v.files).padStart(3), 'files', String(Math.round(v.wall)).padStart(6), 's', ((100 * v.wall) / tot).toFixed(1).padStart(5), '%', ' emu', Math.round(v.emu), 's', ' tests', v.tests);
console.log('summed file wall', Math.round(tot), 's; first start to last end', Math.round((runEnd - runStart) / 1000), 's');
if (out) fs.writeFileSync(out, JSON.stringify(rows, null, 1));
