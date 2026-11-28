#!/usr/bin/env node
// Throwaway prototype for docs/speedup/process.md (sections 5.2 and 5.4). Read-only on the repository.
// Computes a "code state" fingerprint of everything the tests read, per impact area, without git:
//   node tools/speedup/process-statehash.mjs [--stamp out.json] [--diff old.json]
// --stamp writes {area: hash, files: {path: sha256}}; --diff prints the files and areas changed since an older stamp
// and the vitest files / emulator scripts the rule map in process.md would select.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { DEFAULT_RUNNER } from '../tool-paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..'));
const argv = process.argv.slice(2);
const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
const t0 = performance.now();

const ROOTS = ['src', 'src-asm', 'tests', 'tools', 'vendor', 'vendor-stub', 'docs/re/golden', 'vite.config.ts', 'package-lock.json', 'tsconfig.json',
  path.relative(path.resolve(HERE, '..', '..'), DEFAULT_RUNNER).split(path.sep).join('/')];
const SKIP = /(^|\/)(node_modules|out-[^/]*|\.vite)(\/|$)/;
const files = {};
let bytes = 0;
const walk = (rel) => {
  const abs = path.join(REPO, rel);
  if (!fs.existsSync(abs) || SKIP.test(rel)) return;
  const st = fs.statSync(abs);
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(abs).sort()) walk(rel + '/' + e);
    return;
  }
  const b = fs.readFileSync(abs);
  bytes += b.length;
  files[rel] = crypto.createHash('sha256').update(b).digest('hex');
};
for (const r of ROOTS) walk(r);

// Impact areas (process.md section 5.4). First match wins.
const AREAS = [
  [/^src-asm\/diamond\/(core|inc)\//, 'ds-core'],
  [/^src\/engines\/diamond\/(layout\.json|engine\.ts|template\.ts|layout\.ts|templates\.ts|rng\.ts|api\.ts|index\.ts)$/, 'ds-core'],
  [/^src\/engines\/diamond\/templates\/core\.json$/, 'ds-core'],
  [/^src-asm\/diamond\/([^/]+)\//, (m) => `mod:${m[1]}`],
  [/^src\/engines\/diamond\/templates\/([^/.]+)\.json$/, (m) => `mod:${m[1]}`],
  [/^src\/engines\/diamond\/mods\/([^/.]+)\.ts$/, (m) => `mod:${m[1]}`],
  [/^src\/engines\/diamond\/relinkAdapter\//, 'ds-relink'],
  [/^src\/core\/diamond\//, 'ds-settings'],
  [/^(src\/core\/|src\/engines\/(fuse|qol|relink|palette)\/|vendor\/|tools\/re\/|docs\/re\/golden\/)/, 'orig'],
  [/^src\/app\//, 'ui'],
  [/^tools\/emu\//, 'emu'],
  [/^\.tools\//, 'emu'],
  [/^tests\/([^/]+\.test\.ts)$/, (m) => `test:${m[1]}`],
  [/^tests\//, 'test-helpers'],
  [/^(vite\.config\.ts|package-lock\.json|tsconfig\.json)$/, 'all'],
];
const areaOf = (f) => {
  for (const [re, a] of AREAS) {
    const m = re.exec(f);
    if (m) return typeof a === 'function' ? a(m) : a;
  }
  return 'other';
};
const areas = {};
for (const [f, h] of Object.entries(files)) {
  const a = areaOf(f);
  (areas[a] ??= crypto.createHash('sha256')).update(f + '\0' + h + '\n');
}
const areaHashes = Object.fromEntries(Object.entries(areas).map(([a, h]) => [a, h.digest('hex').slice(0, 16)]));
const state = crypto.createHash('sha256').update(JSON.stringify(areaHashes)).digest('hex').slice(0, 16);
const ms = Math.round(performance.now() - t0);
console.log(`state ${state}: ${Object.keys(files).length} files, ${(bytes / 2 ** 20).toFixed(1)} MiB hashed in ${ms} ms, ${Object.keys(areaHashes).length} areas`);

const stampOut = opt('--stamp');
if (stampOut) fs.writeFileSync(stampOut, JSON.stringify({ state, areas: areaHashes, files }, null, 1));
const old = opt('--diff');
if (old) {
  const o = JSON.parse(fs.readFileSync(old, 'utf8'));
  const changed = Object.keys({ ...o.files, ...files }).filter((f) => o.files[f] !== files[f]);
  const touched = [...new Set(changed.map(areaOf))].sort();
  console.log('changed files:', changed.length ? changed.join(', ') : '(none)');
  console.log('changed areas:', touched.join(', ') || '(none)');
  // selection per process.md 5.4 (illustration; mod -> test file / smoke script by naming convention)
  const sel = new Set();
  const emu = new Set();
  for (const a of touched) {
    if (a === 'all' || a === 'test-helpers' || a === 'orig') sel.add('<full>');
    else if (a === 'ds-core') { sel.add('tests/diamond-*.test.ts'); emu.add('diamond-all-smoke (quick tier)'); }
    else if (a.startsWith('mod:')) { const id = a.slice(4); sel.add(`tests/diamond-${id}*.test.ts`); sel.add('<ds-shared>'); emu.add(`${id}-smoke`); emu.add('diamond-all-smoke --only-roms-whose-sha-changed'); }
    else if (a === 'ds-settings') { sel.add('<ds-shared>'); sel.add('tests/core*.test.ts'); }
    else if (a === 'ds-relink') sel.add('tests/diamond-relinkAdapter*.test.ts');
    else if (a === 'ui') sel.add('tests/ui*.test.ts, tests/diamond-card-*.test.ts, tests/palette-ui.test.ts');
    else if (a === 'emu') emu.add('scripts whose import closure changed');
    else if (a.startsWith('test:')) sel.add('tests/' + a.slice(5));
  }
  console.log('vitest selection:', [...sel].join(' ') || '(nothing)');
  console.log('emulator selection:', [...emu].join(', ') || '(nothing)');
}
