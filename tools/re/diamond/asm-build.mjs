#!/usr/bin/env node
// asm-build.mjs - assemble a DiamondSoul armips source and turn it into a relocatable byte template
// (same idea as vendor/qol/templates.json: literal hex with {holes} the engine fills in the browser,
// so the web app never needs an assembler).
//
// How relocations are found (assembler-agnostic "two-base diff"):
//   build A: DS_ROM_BASE = 0x087B0000, DS_RAM_BASE = 0x0203F000
//   build B: DS_ROM_BASE moved by +0x1000            -> words that move by +0x1000 are {u32(ds+off)}
//   build C: DS_RAM_BASE moved by +0x100             -> words that move by +0x100  are {u32(dsram+off)}
//   BL pairs that differ between A and B             -> {bl(0xTARGET)} (a call between DS code and a fixed address)
// Every template is then re-instantiated for A, B and C in JS and compared byte for byte with armips's
// own output, which proves the hole list is complete for that source.
//
// Every `.create OUT_<NAME>, <addr>` in the source becomes one output/template. Sources get -equ DS_ROM_BASE,
// -equ DS_RAM_BASE and -strequ OUT_<NAME> <file> from this script.
//
// Usage: node tools/re/diamond/asm-build.mjs <src.asm> --out <dir> [--rom <clean rom> --patched <file.gba>]
//   --out      directory for code/hook binaries, sym2 files and <name>.template.json (use the scratchpad)
//   --patched  also write a patched copy of the ROM (build A applied) for manual testing in an emulator
// Needs armips v0.11.0 at tools/tool-paths.mjs's ARMIPS (see docs/re/diamond/toolchain.md).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ARMIPS } from '../../tool-paths.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { disasm, format } = require(path.join(ROOT, 'tools/re/thumb-disasm.js'));

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const src = argv[0];
const outDir = opt('--out');
if (!src || !outDir) { console.error('usage: node tools/re/diamond/asm-build.mjs <src.asm> --out <dir> [--rom <rom> --patched <file>]'); process.exit(2); }
if (!fs.existsSync(ARMIPS)) { console.error(`armips not found at ${ARMIPS}`); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const H = (n, w = 8) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(w, '0');
const BASES = {
  A: { rom: 0x087B0000, ram: 0x0203F000 },
  B: { rom: 0x087B1000, ram: 0x0203F000 },
  C: { rom: 0x087B0000, ram: 0x0203F100 },
};
const srcText = fs.readFileSync(src, 'utf8');
const creates = [...srcText.matchAll(/^\s*\.create\s+OUT_(\w+)\s*,\s*([^\s;]+)/gm)].map((m) => ({ name: m[1], addrExpr: m[2] }));
if (!creates.length) { console.error('no `.create OUT_<NAME>, <addr>` in source'); process.exit(2); }

// armips (2020 build) cannot open paths longer than MAX_PATH (260): it writes short, uniquely prefixed names into
// the --out directory or the nearest parent whose path is short enough; node (long-path aware) moves the results.
const outAbs = path.resolve(outDir);
const shortBase = [outAbs, path.dirname(outAbs), path.dirname(path.dirname(outAbs))].find((d) => d.length + 24 < 259) || os.tmpdir();
const tok = '_' + Math.random().toString(16).slice(2, 6);
const shortDir = shortBase;
function build(tag) {
  const b = BASES[tag];
  const files = {};
  const args = [path.basename(src), '-equ', 'DS_ROM_BASE', H(b.rom), '-equ', 'DS_RAM_BASE', H(b.ram), '-erroronwarning'];
  for (const c of creates) { files[c.name] = path.join(shortDir, `${tok}${tag}${c.name.slice(0, 4)}.bin`); args.push('-strequ', `OUT_${c.name}`, files[c.name]); }
  const sym = path.join(shortDir, `${tok}${tag}.sym`);
  args.push('-sym2', sym);
  try {
    execFileSync(ARMIPS, args, { cwd: path.dirname(path.resolve(src)), stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    console.error(String(e.stdout || '') + String(e.stderr || '')); process.exit(1);
  }
  const out = { sym: parseSym(fs.readFileSync(sym, 'utf8')), bins: {} };
  for (const c of creates) out.bins[c.name] = new Uint8Array(fs.readFileSync(files[c.name]));
  return out;
}
function parseSym(text) {
  const labels = new Map(); // addr -> name (first non-directive label)
  const byName = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9A-F]{8}) (\S+)/.exec(line); if (!m) continue;
    const a = parseInt(m[1], 16), n = m[2];
    if (n.startsWith('.')) continue;
    byName.set(n, a);
    if (!labels.has(a) && !n.startsWith('@@')) labels.set(a, n);
  }
  return { labels, byName };
}
const A = build('A'), Bb = build('B'), C = build('C');
const rd32 = (u8, o) => (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0;
const isBL = (u8, o) => o + 3 < u8.length && (u8[o + 1] & 0xF8) === 0xF0 && (u8[o + 3] & 0xF8) === 0xF8;
function blTarget(u8, o, at) {
  const h1 = u8[o] | (u8[o + 1] << 8), h2 = u8[o + 2] | (u8[o + 3] << 8);
  const off = (((h1 & 0x7FF) << 21) >> 9) | ((h2 & 0x7FF) << 1);
  return (at + 4 + off) >>> 0;
}
function baseOf(c, b) { // resolve the .create address for a build: DS_ROM_BASE-relative or fixed
  if (/DS_ROM_BASE/.test(c.addrExpr)) return b.rom + (Number(c.addrExpr.replace(/.*DS_ROM_BASE\s*\+?\s*/, '') || 0) || 0);
  const v = A.sym.byName.get(c.addrExpr);
  return v !== undefined ? v : Number(c.addrExpr);
}
// fixed .create addresses given as equ constants are not in sym2: read them from the include files
const equs = new Map();
for (const f of [src, ...[...srcText.matchAll(/\.include\s+"([^"]+)"/g)].map((m) => path.join(path.dirname(src), m[1]))]) {
  for (const m of fs.readFileSync(f, 'utf8').matchAll(/^\s*(\w+)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) equs.set(m[1], Number(m[2]));
}
function siteOf(c, b) { if (/DS_ROM_BASE/.test(c.addrExpr)) return baseOf(c, b); return equs.get(c.addrExpr) ?? baseOf(c, b); }
const labelFor = (addr) => { // ds-relative label text for a ROM address in build A
  let best = null; for (const [a, n] of A.sym.labels) if (a <= addr && a >= BASES.A.rom && (!best || a > best[0])) best = [a, n];
  return best ? `${best[1]}${addr - best[0] ? '+' + H(addr - best[0], 1) : ''}` : H(addr - BASES.A.rom, 1);
};

const templates = {};
const report = [];
for (const c of creates) {
  const a = A.bins[c.name], b = Bb.bins[c.name], cc = C.bins[c.name];
  if (a.length !== b.length || a.length !== cc.length) throw new Error(`${c.name}: size depends on base address`);
  const siteA = siteOf(c, BASES.A), siteB = siteOf(c, BASES.B);
  const dsRelative = siteA !== siteB;
  const holes = []; // {off, len, text}
  for (let o = 0; o < a.length; o += 2) {
    if (o + 3 < a.length && o % 4 === 0) {
      const wa = rd32(a, o), wb = rd32(b, o), wc = rd32(cc, o);
      if (((wb - wa) >>> 0) === 0x1000 && wc === wa) { holes.push({ off: o, len: 4, text: `{u32(ds:${labelFor(wa & ~1)}${wa & 1 ? '|1' : ''})}`, kind: 'abs-rom', valueA: wa }); o += 2; continue; }
      if (((wc - wa) >>> 0) === 0x100 && wb === wa) { holes.push({ off: o, len: 4, text: `{u32(dsram+${H(wa - BASES.A.ram, 1)})}`, kind: 'abs-ram', valueA: wa }); o += 2; continue; }
    }
    if (isBL(a, o) && (a[o] !== b[o] || a[o + 1] !== b[o + 1] || a[o + 2] !== b[o + 2] || a[o + 3] !== b[o + 3])) {
      const tA = blTarget(a, o, siteA + o);
      const tgt = tA >= BASES.A.rom && tA < BASES.A.rom + 0x100000 ? `ds:${labelFor(tA)}` : H(tA);
      holes.push({ off: o, len: 4, text: `{bl(${tgt})}`, kind: 'bl', valueA: tA }); o += 2; continue;
    }
    if (a[o] !== b[o] || a[o + 1] !== b[o + 1] || a[o] !== cc[o] || a[o + 1] !== cc[o + 1]) throw new Error(`${c.name}+${H(o, 1)}: unexplained difference between builds (not a word pointer or BL)`);
  }
  let hex = '', p = 0;
  for (const hl of holes) { hex += Buffer.from(a.subarray(p, hl.off)).toString('hex') + hl.text; p = hl.off + hl.len; }
  hex += Buffer.from(a.subarray(p)).toString('hex');
  const key = `${path.basename(src, '.asm')}/${c.name.toLowerCase()}`;
  templates[key] = { site: dsRelative ? `DS_ROM_BASE+${H(siteA - BASES.A.rom, 1)}` : H(siteA), alloc: dsRelative ? 'diamondRom' : null, len: a.length, holes: holes.length, hex };

  // self-check: instantiate the template for A, B, C and compare with armips output
  for (const [tag, bins, base] of [['A', A, BASES.A], ['B', Bb, BASES.B], ['C', C, BASES.C]]) {
    const inst = instantiate(templates[key], base, dsRelative ? base.rom + (siteA - BASES.A.rom) : siteA);
    const ref = bins.bins[c.name];
    if (inst.length !== ref.length || inst.some((v, i) => v !== ref[i])) throw new Error(`${key}: template instantiation for build ${tag} differs from armips output`);
  }
  report.push({ key, site: templates[key].site, len: a.length, holes: holes.map((h) => `${H(h.off, 1)} ${h.kind} ${h.text}`) });
}

// Template instantiation as the browser engine would do it (symbols resolved from build A's sym2 offsets).
function instantiate(t, base, site) {
  const out = [];
  const re = /\{(u32|bl)\(([^)]+)\)\}/g;
  let last = 0, m;
  const resolve = (expr) => {
    let v;
    if (expr.startsWith('ds:')) {
      let e = expr.slice(3), thumb = false;
      if (e.endsWith('|1')) { thumb = true; e = e.slice(0, -2); }
      const [name, plus] = e.split('+');
      const a = /^0x/.test(name) ? BASES.A.rom + parseInt(name, 16) : A.sym.byName.get(name);
      v = base.rom + (a - BASES.A.rom) + (plus ? parseInt(plus, 16) : 0);
      if (thumb) v |= 1;
    } else if (expr.startsWith('dsram+')) v = base.ram + parseInt(expr.slice(6), 16);
    else v = parseInt(expr, 16);
    return v >>> 0;
  };
  while ((m = re.exec(t.hex))) {
    const lit = t.hex.slice(last, m.index);
    for (let i = 0; i < lit.length; i += 2) out.push(parseInt(lit.slice(i, i + 2), 16));
    const v = resolve(m[2]);
    if (m[1] === 'u32') out.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, v >>> 24);
    else { // Thumb BL pair at `site + out.length`
      const at = site + out.length, off = (v & ~1) - (at + 4);
      const hi = 0xF000 | ((off >> 12) & 0x7FF), lo = 0xF800 | ((off >> 1) & 0x7FF);
      out.push(hi & 0xFF, hi >> 8, lo & 0xFF, lo >> 8);
    }
    last = m.index + m[0].length;
  }
  const lit = t.hex.slice(last);
  for (let i = 0; i < lit.length; i += 2) out.push(parseInt(lit.slice(i, i + 2), 16));
  return out;
}

// outputs
const stem = path.basename(src, '.asm');
for (const c of creates) fs.writeFileSync(path.join(outDir, `${stem}.${c.name.toLowerCase()}.A.bin`), A.bins[c.name]);
fs.copyFileSync(path.join(shortDir, `${tok}A.sym`), path.join(outDir, `${stem}.A.sym2`));
fs.writeFileSync(path.join(outDir, `${stem}.template.json`), JSON.stringify({ note: 'DiamondSoul template generated by tools/re/diamond/asm-build.mjs (two-base diff, self-checked against armips output). {u32(ds:label|1)} = absolute pointer into the DiamondSoul ROM block, {u32(dsram+off)} = DiamondSoul RAM, {bl(target)} = Thumb BL from this site.', bases: { A: BASES.A }, templates }, null, 1));
for (const f of fs.readdirSync(shortDir)) if (f.startsWith(tok)) fs.rmSync(path.join(shortDir, f), { force: true });

for (const r of report) {
  console.log(`${r.key}: site ${r.site}, ${r.len} bytes, holes: ${r.holes.length ? '\n    ' + r.holes.join('\n    ') : 'none'}`);
}
for (const c of creates) {
  const site = siteOf(c, BASES.A);
  const lab = new Map(A.sym.labels);
  console.log(`\n-- ${c.name} @ ${H(site)} (build A)`);
  if (A.bins[c.name].length > 4) console.log(format(disasm(A.bins[c.name], site, { labels: lab })));
  else console.log(`  .word ${H(rd32(A.bins[c.name], 0))}`);
}

// optional patched ROM for manual testing (build A)
const romPath = opt('--rom'), patched = opt('--patched');
if (romPath && patched) {
  const rom = Buffer.from(fs.readFileSync(romPath));
  for (const c of creates) {
    const site = siteOf(c, BASES.A), off = site - 0x08000000, bin = A.bins[c.name];
    if (site >= BASES.A.rom && site < BASES.A.rom + 0x20000) {
      for (let i = 0; i < bin.length; i++) if (rom[off + i] !== 0x00) throw new Error(`free space not empty at ${H(site + i)}`);
    }
    Buffer.from(bin).copy(rom, off);
  }
  fs.writeFileSync(patched, rom);
  console.log(`\npatched test ROM: ${patched} (build A applied; for manual testing only)`);
}
console.log(`\noutputs in ${outDir}`);
