#!/usr/bin/env node
// tools/verify/r2/r2-alloc.mjs - every byte the DiamondSoul layer changes lies inside a layout.json allocation.
// Per seed: the combined preset "DiamondSoul" with the DiamondSoul layer OFF (QoL first, the preset's order) is rebuilt
// and diffed against r2-roms.mjs's production and gym ROMs; each differing byte must fall in the DS ROM block, a
// module's ROM slot, a site, a trampoline or an owned range (src/engines/diamond/layout.json).
//
//   node tools/verify/r2/r2-alloc.mjs --roms <dir> --seed A [--seed B ...] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { GBA, REPO, hex, loadProject } from './r2-lib.mjs';

const argv = process.argv.slice(2);
const seeds = [];
let roms = null;
let jsonOut = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--roms') roms = argv[++i];
  else if (argv[i] === '--seed') seeds.push(Number(argv[++i]));
  else if (argv[i] === '--json') jsonOut = argv[++i];
}
const layout = JSON.parse(fs.readFileSync(path.join(REPO, 'src/engines/diamond/layout.json'), 'utf8'));
const ranges = [];
const num = (v) => (typeof v === 'string' ? parseInt(v, 16) : v);
ranges.push({ what: 'DS ROM block', start: num(layout.rom.start), end: num(layout.rom.endExclusive) });
for (const [id, m] of Object.entries(layout.modules)) for (const r of m.rom ?? []) ranges.push({ what: `module ${id}`, start: num(r[0]), end: num(r[0]) + num(r[1]) });
for (const kind of ['sites', 'trampolines', 'owned']) for (const [id, r] of Object.entries(layout[kind])) ranges.push({ what: `${kind}.${id}`, start: num(r.start), end: num(r.start) + num(r.len) });
const where = (a) => ranges.find((r) => a >= r.start && a < r.end)?.what ?? null;

const clean = new Uint8Array(fs.readFileSync(process.env.AOS_ROM));
const report = { ranges: ranges.length, seeds: {} };
const p = await loadProject();
try {
  const core = await p.load('/src/core/index.ts');
  const fuseMod = await p.load('/src/engines/fuse/index.ts');
  const qolMod = await p.load('/src/engines/qol/index.ts');
  const fuse = await fuseMod.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
  const qol = qolMod.createQolEngine();
  const idn = core.identifyRom(clean);
  for (const seed of seeds) {
    const s = core.applyCombinedPreset('DiamondSoul');
    s.fuse.seed = seed;
    const off = await core.generateCombined(clean, { ...s, diamond: { ...s.diamond, enabled: false } }, { fuse, qol }, { identity: idn });
    const base = Buffer.from(off.rom);
    const out = {};
    for (const n of [`rs-${seed}`, `rs-${seed}-gym`]) {
      const b = fs.readFileSync(path.join(roms, `${n}.gba`));
      const by = new Map();
      const outside = [];
      let changed = 0;
      for (let o = 0; o < Math.max(b.length, base.length); o++) {
        if (b[o] === base[o]) continue;
        changed++;
        const a = GBA + o;
        const w = where(a);
        if (!w) outside.push(hex(a));
        else by.set(w, (by.get(w) ?? 0) + 1);
      }
      out[n] = { changed, outside: outside.slice(0, 40), outsideCount: outside.length, byAllocation: Object.fromEntries([...by.entries()].sort((x, y) => y[1] - x[1])), pass: outside.length === 0 && changed > 0 };
    }
    report.seeds[seed] = out;
  }
} finally {
  await p.close();
}
report.pass = Object.values(report.seeds).every((o) => Object.values(o).every((x) => x.pass));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 1));
console.log(JSON.stringify({ pass: report.pass, seeds: Object.fromEntries(Object.entries(report.seeds).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([n, x]) => [n, { changed: x.changed, outside: x.outsideCount, first: x.outside.slice(0, 5) }]))])) }, null, 1));
process.exitCode = report.pass ? 0 : 2;
