#!/usr/bin/env node
// build-diamond.mjs - assembles the DiamondSoul sources (src-asm/diamond) into checked-in byte templates with
// relocation holes, so the browser never assembles (docs/DIAMONDSOUL.md "Templates", docs/DIAMONDSOUL-DESIGN.md 2.2).
//
//   node tools/build-diamond.mjs                 build every module, write the templates that changed
//   node tools/build-diamond.mjs --check         rebuild in memory and compare with the checked-in templates (exit 1 on
//                                                any difference); without armips it checks the source hashes only and
//                                                says so
//   node tools/build-diamond.mjs --check-hashes  only compare each template's sourceSha256 with the current sources and
//                                                its contentSha256 with its own content (a hand edit fails)
//
// Hashes (docs/speedup/PLAN.md rank 11): sourceSha256 covers the module's sources, inc/, the core's exports and only
// the slice of layout.json the module's build reads (layoutSlice: its own entry, its sites' ranges, the ROM/RAM
// bounds, layoutVersion and the ds_layout.inc constants its sources name), so a description edit or another module's
// new slot leaves it alone. contentSha256 hashes what the engine writes (templates, holes, sites, expect, symbols,
// exports, frame hook) without metadata: the key for selections and caches. --check still compares fresh bytes.
//   node tools/build-diamond.mjs --module <id>   build one module (the core is always built first: modules link to it)
//   node tools/build-diamond.mjs --keep <dir>    also write build-A binaries, sym2 files and listings to <dir>
//   node tools/build-diamond.mjs --list          list the modules found
//   --asm-dir / --layout / --out-dir / --vendor-dir / --stub-dir   other inputs and outputs (fixture builds in tests);
//                                                with --out-dir alone the vendor outputs go to <out-dir>/vendor-diamond
//                                                and <out-dir>/vendor-stub-diamond, never into the repository
//
// Modules: every directory src-asm/diamond/<dir>/ with a module.json:
//   { "module": "<id in src/engines/diamond/layout.json>", "main": "<file>.asm", "hook": "<frame hook label>"?,
//     "exports": ["label", ...]? (core only), "description": "..." }
// A module's sources are fragments: the build wraps them in a generated main file that includes
// inc/ds_vanilla.inc, inc/ds_core.inc, a generated ds_layout.inc (slots, RAM blocks, sites, hook indices from
// layout.json) and, for every module but the core, the core's exported labels. Every `.create OUT_<NAME>, <addr>`
// becomes one template (OUT_EXPECT_<NAME> = the vanilla bytes the engine checks at a site before writing it).
// <addr> must be one of DS_SLOT_<M>[+n], DS_SITE_<NAME>, DS_TRAMP_<NAME>, DS_OWNED_<NAME>[+n] or a number.
//
// Relocations are found by assembling four times (assembler-agnostic, like tools/re/diamond/asm-build.mjs):
//   A: DS_ROM_BASE 0x087B0000, DS_RAM_BASE 0x0203F000      B: ROM base +0x1000 (every DS address moves)
//   C: RAM base +0x100                                      D: only this module's slots move by +0x2000
// A word that moves with the ROM base is {u32(ds:<module>.<label>[+0xN][|1])}, one that moves with the RAM base is
// {u32(dsram+0xN)}, a BL whose bytes change is {bl(<target>)} (target = 0x... or ds:<module>.<label>). Anything else
// that differs aborts the build. Each template is then re-instantiated for A, B, C and D with the same resolver the
// engine uses (src/engines/diamond/template.ts) and compared with armips's output byte for byte.
//
// Output: src/engines/diamond/templates/<module>.json, or, for a module whose layout entry has "vendor"
// (third-party-derived code), vendor/diamond/<module>.json plus a stub in vendor-stub/diamond/<module>.json.
// Needs armips v0.11.0 at tools/tool-paths.mjs's ARMIPS (.tools/armips/v0.11.0/armips.exe on Windows,
// .tools/armips/v0.11.0/<platform>/armips elsewhere; or $ARMIPS); see docs/re/diamond/toolchain.md.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ARMIPS as TOOL_ARMIPS } from './tool-paths.mjs';

export const BUILD_FORMAT = 'diamond-templates/1';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let ASM_DIR = path.join(ROOT, 'src-asm', 'diamond');
let LAYOUT_FILE = path.join(ROOT, 'src', 'engines', 'diamond', 'layout.json');
let OUT_DIR = path.join(ROOT, 'src', 'engines', 'diamond', 'templates');
let VENDOR_DIR = path.join(ROOT, 'vendor', 'diamond');
let STUB_DIR = path.join(ROOT, 'vendor-stub', 'diamond');
let ARMIPS = process.env.ARMIPS || TOOL_ARMIPS;

/**
 * Overrides the input and output locations (tests build fixture modules into a temporary directory with this).
 * Keys: asmDir, layout, outDir, vendorDir, stubDir, armips.
 */
export function configure(o = {}) {
  if (o.asmDir) ASM_DIR = path.resolve(o.asmDir);
  if (o.layout) LAYOUT_FILE = path.resolve(o.layout);
  if (o.outDir) OUT_DIR = path.resolve(o.outDir);
  if (o.vendorDir) VENDOR_DIR = path.resolve(o.vendorDir);
  if (o.stubDir) STUB_DIR = path.resolve(o.stubDir);
  if (o.armips) ARMIPS = path.resolve(o.armips);
}
export const armipsAvailable = () => fs.existsSync(ARMIPS);
/** Repository-relative path for messages (absolute when outside the repository). */
const rel = (p) => {
  const r = path.relative(ROOT, p);
  return r.startsWith('..') || path.isAbsolute(r) ? p : r.split(path.sep).join('/');
};

const BASES = {
  A: { rom: 0x087b0000, ram: 0x0203f000, shift: 0 },
  B: { rom: 0x087b1000, ram: 0x0203f000, shift: 0 },
  C: { rom: 0x087b0000, ram: 0x0203f100, shift: 0 },
  D: { rom: 0x087b0000, ram: 0x0203f000, shift: 0x2000 },
};
const ROM_STEP = 0x1000;
const RAM_STEP = 0x100;
const SHIFT_STEP = 0x2000;

const H = (n, w = 8) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(w, '0');
const P = (s) => (typeof s === 'number' ? s : parseInt(s, 16));

// ------------------------------------------------------------------------------------------------ layout
export function readLayout(file = LAYOUT_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Upper-case symbol stem of a module or site id ("chaosDvd" -> "CHAOSDVD"). */
const stem = (id) => id.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

/**
 * Constants of the generated ds_layout.inc for one build. ROM slots are expressed relative to DS_ROM_BASE and RAM
 * blocks relative to DS_RAM_BASE, so the base moves of builds B and C show up as relocations.
 */
export function layoutConstants(layout, base, shiftModule) {
  const romStart = P(layout.rom.start);
  const ramStart = P(layout.ram.start);
  const c = [];
  c.push(['DS_LAYOUT_VERSION', String(layout.layoutVersion)]);
  c.push(['DS_RAM_SIZE', H(P(layout.ram.endExclusive) - ramStart)]);
  c.push(['DS_ROM_SIZE', H(P(layout.rom.endExclusive) - romStart)]);
  for (const [id, m] of Object.entries(layout.modules)) {
    const S = stem(id);
    const shift = id === shiftModule ? base.shift : 0;
    (m.rom || []).forEach(([s, len], i) => {
      const name = i === 0 ? `DS_SLOT_${S}` : `DS_SLOT_${S}_${i}`;
      c.push([name, `DS_ROM_BASE + ${H(P(s) - romStart + shift)}`]);
      c.push([`${name}_SIZE`, H(P(len))]);
    });
    (m.ram || []).forEach(([s, len], i) => {
      const name = i === 0 ? `DS_RAM_${S}` : `DS_RAM_${S}_${i}`;
      c.push([name, `DS_RAM_BASE + ${H(P(s) - ramStart)}`]);
      c.push([`${name}_SIZE`, H(P(len))]);
    });
    if (m.hook !== undefined) c.push([`DS_HOOK_${S}`, String(m.hook)]);
  }
  c.push(['DS_RAM_BOSSCTX', 'DS_RAM_CORE_1']);
  for (const [id, s] of Object.entries(layout.sites)) c.push([`DS_SITE_${stem(id)}`, H(P(s.start))], [`DS_SITE_${stem(id)}_SIZE`, String(s.len)]);
  for (const [id, s] of Object.entries(layout.trampolines)) c.push([`DS_TRAMP_${stem(id)}`, H(P(s.start))]);
  for (const [id, s] of Object.entries(layout.owned)) c.push([`DS_OWNED_${stem(id)}`, H(P(s.start))], [`DS_OWNED_${stem(id)}_SIZE`, String(s.len)]);
  return c;
}

/** Numeric value of a layout constant for a build (DS_ROM_BASE / DS_RAM_BASE substituted). */
function constValue(expr, base) {
  const t = expr.replace('DS_ROM_BASE', String(base.rom)).replace('DS_RAM_BASE', String(base.ram));
  return t.split('+').reduce((a, x) => a + Number(x.trim()), 0) >>> 0;
}

/** Evaluates a `.create` address: identifiers from the layout constants, numbers, + and -. */
function evalAddress(expr, consts, base) {
  const map = new Map(consts.map(([k, v]) => [k, v]));
  const tokens = expr.replace(/\s+/g, '').match(/[+-]|[A-Za-z_]\w*|0x[0-9A-Fa-f]+|[0-9A-Fa-f]+h|\d+/g);
  if (!tokens || tokens.join('') !== expr.replace(/\s+/g, '')) throw new Error(`cannot evaluate .create address "${expr}"`);
  let sum = 0;
  let sign = 1;
  for (const t of tokens) {
    if (t === '+') sign = 1;
    else if (t === '-') sign = -1;
    else {
      let v;
      if (/^[A-Za-z_]/.test(t)) {
        if (t === 'DS_ROM_BASE') v = base.rom;
        else if (t === 'DS_RAM_BASE') v = base.ram;
        else if (map.has(t)) v = constValue(map.get(t), base);
        else throw new Error(`.create address "${expr}": unknown name ${t} (use DS_SLOT_*, DS_SITE_*, DS_TRAMP_*, DS_OWNED_* or a number)`);
      } else if (/h$/i.test(t)) v = parseInt(t.slice(0, -1), 16);
      else v = Number(t);
      sum += sign * v;
    }
  }
  return sum >>> 0;
}

// ------------------------------------------------------------------------------------------------ discovery
export function discoverModules(layout = readLayout()) {
  const out = [];
  for (const d of fs.readdirSync(ASM_DIR, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name === 'inc' || d.name.startsWith('_') || d.name.startsWith('.')) continue;
    const mf = path.join(ASM_DIR, d.name, 'module.json');
    if (!fs.existsSync(mf)) continue;
    const spec = JSON.parse(fs.readFileSync(mf, 'utf8'));
    if (!layout.modules[spec.module]) throw new Error(`${rel(mf)}: module "${spec.module}" is not in layout.json`);
    if (!spec.main || !fs.existsSync(path.join(ASM_DIR, d.name, spec.main))) throw new Error(`${rel(mf)}: main file "${spec.main}" not found`);
    out.push({ dir: d.name, ...spec });
  }
  out.sort((a, b) => (a.module === 'core' ? -1 : b.module === 'core' ? 1 : a.module < b.module ? -1 : 1));
  const seen = new Set();
  for (const m of out) {
    if (seen.has(m.module)) throw new Error(`two source directories build module "${m.module}"`);
    seen.add(m.module);
  }
  return out;
}

/** Files that make up a module's input, as [relative path, LF-normalized text] (hashed into sourceSha256). */
function sourceFiles(mod) {
  const files = [];
  // Paths relative to the source directory, so a fixture copy elsewhere hashes like the original.
  const add = (abs) => files.push([path.relative(ASM_DIR, abs).split(path.sep).join('/'), fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n')]);
  for (const f of fs.readdirSync(path.join(ASM_DIR, 'inc')).sort()) add(path.join(ASM_DIR, 'inc', f));
  const walk = (dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else add(p);
    }
  };
  walk(path.join(ASM_DIR, mod.dir));
  return files;
}

// ------------------------------------------------------------------------------------------------ hashes
// sourceSha256 (docs/speedup/PLAN.md rank 11): the module's sources, the shared inc/ files, the core's exports and only
// the part of layout.json the module's build reads (layoutSlice), not the whole file. A description edit then changes
// no template, and a new slot or site invalidates only the modules that reference it. `--check` still rebuilds and
// compares the bytes, so a dependency the slice missed cannot hide a stale template. contentSha256: a hash of what the
// engine writes (templates with their sites and holes, expect, symbols, exports, frame hook), without the metadata;
// use it, not sourceSha256, as the key for any selection or cache.
export const HASH_SCHEME = 'per-module-layout/1';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** JSON with sorted object keys (arrays keep their order). */
export function canonicalJson(v) {
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
  }
  return JSON.stringify(v ?? null);
}

/** Identifier tokens of a text, upper-cased (armips symbol lookup ignores case, so the scan does too). */
const tokensOf = (text) => new Set((text.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).map((t) => t.toUpperCase()));

/** A `DS_..._` name that is cut off before a non-identifier character outside comments: a name built by a macro. */
const builtNameRe = /\bDS_[A-Za-z0-9_]*_(?![A-Za-z0-9_])/;
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(;|\/\/).*$/gm, '');

/**
 * The part of layout.json a module's build depends on:
 *   global      layoutVersion and the DiamondSoul ROM / RAM bounds (constants, BL-target classification);
 *   entry       the fields of layout.modules[<module>] the build reads: rom and ram (start, length), hook, sites,
 *               trampolines, owned, vendor (descriptions left out);
 *   ranges      start and length of the module's own sites, trampolines and owned ranges (the allowed write ranges);
 *   constants   the generated ds_layout.inc constants that the module's sources and inc/ name (a token scan; a
 *               constant's value that names another constant pulls that one in too). When a source builds a name
 *               from pieces (a `DS_..._` token cut off outside a comment), every constant is included.
 * Addresses and lengths are compared as numbers, so a reformatted hex literal changes nothing.
 */
export function layoutSlice(layout, mod, texts = sourceFiles(mod).map(([, t]) => t)) {
  const lm = layout.modules[mod.module];
  if (!lm) throw new Error(`module "${mod.module}" is not in layout.json`);
  const consts = layoutConstants(layout, BASES.A, null);
  const byName = new Map(consts.map(([k, v]) => [k.toUpperCase(), [k, v]]));
  const allConstants = texts.some((t) => builtNameRe.test(stripComments(t)));
  const used = new Set();
  const visit = (name) => {
    if (used.has(name) || !byName.has(name)) return;
    used.add(name);
    for (const t of tokensOf(byName.get(name)[1])) visit(t);
  };
  if (allConstants) for (const k of byName.keys()) used.add(k);
  else for (const t of texts) for (const k of tokensOf(t)) visit(k);
  const range = (r) => ({ start: P(r.start), len: P(r.len) });
  const pick = (kind) => Object.fromEntries((lm[kind] || []).map((id) => [id, layout[kind][id] ? range(layout[kind][id]) : null]));
  return {
    global: {
      layoutVersion: layout.layoutVersion,
      rom: [P(layout.rom.start), P(layout.rom.endExclusive)],
      ram: [P(layout.ram.start), P(layout.ram.endExclusive)],
    },
    entry: {
      rom: (lm.rom || []).map(([s, len]) => [P(s), P(len)]),
      ram: (lm.ram || []).map(([s, len]) => [P(s), P(len)]),
      hook: lm.hook ?? null,
      sites: lm.sites || [],
      trampolines: lm.trampolines || [],
      owned: lm.owned || [],
      vendor: lm.vendor ?? null,
    },
    ranges: { sites: pick('sites'), trampolines: pick('trampolines'), owned: pick('owned') },
    constants: consts.filter(([k]) => used.has(k.toUpperCase())).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    allConstants,
  };
}

export function sourceHash(mod, coreExports, layout = readLayout()) {
  const h = crypto.createHash('sha256');
  h.update(BUILD_FORMAT + '\n' + HASH_SCHEME + '\n');
  const files = sourceFiles(mod);
  for (const [p, t] of files) h.update(`${p}\n${t.length}\n${t}\n`);
  h.update('layout-slice\n' + canonicalJson(layoutSlice(layout, mod, files.map(([, t]) => t))) + '\n');
  if (mod.module !== 'core') h.update('core-exports\n' + JSON.stringify(coreExports ?? {}) + '\n');
  return h.digest('hex');
}

/** Hash of a template file's content (what the engine writes), without metadata such as notes and sourceSha256. */
export function contentHash(json) {
  return sha256(
    canonicalJson({
      format: json.format,
      module: json.module,
      stub: json.stub === true,
      frameHook: json.frameHook ?? null,
      exports: json.exports ?? null,
      symbols: json.symbols ?? {},
      templates: json.templates ?? {},
      expect: json.expect ?? {},
    }),
  );
}

/** All `.create OUT_<NAME>, <addr>` of a module (every .asm file under its directory). */
function findCreates(mod) {
  const out = [];
  const walk = (dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (/\.(asm|inc|s)$/i.test(d.name)) {
        const text = fs.readFileSync(p, 'utf8');
        for (const m of text.matchAll(/^[ \t]*\.create[ \t]+OUT_(\w+)[ \t]*,[ \t]*([^;\r\n]+)/gm)) out.push({ name: m[1], addrExpr: m[2].trim(), file: rel(p) });
      }
    }
  };
  walk(path.join(ASM_DIR, mod.dir));
  const names = new Set();
  for (const c of out) {
    if (names.has(c.name)) throw new Error(`module ${mod.module}: OUT_${c.name} is created twice`);
    names.add(c.name);
  }
  if (!out.length) throw new Error(`module ${mod.module}: no \`.create OUT_<NAME>, <addr>\` found`);
  return out;
}

// ------------------------------------------------------------------------------------------------ armips
function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const d of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, d.name);
    const t = path.join(dst, d.name);
    if (d.isDirectory()) copyTree(s, t);
    else fs.copyFileSync(s, t);
  }
}

function parseSym2(text) {
  const byName = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9A-Fa-f]{8}) (\S+)/.exec(line);
    if (!m) continue;
    const name = m[2];
    if (name.startsWith('.') || name.startsWith('@@') || name === '0') continue;
    byName.set(name, parseInt(m[1], 16) >>> 0);
  }
  return byName;
}

/** Runs one armips build of `mod` for build tag `tag` in the temp dir; returns {bins, sym}. */
function assemble(tmp, layout, mod, creates, tag, coreExportsAbs) {
  const base = BASES[tag];
  const consts = layoutConstants(layout, base, tag === 'D' ? mod.module : null);
  const inc = [
    '; generated by tools/build-diamond.mjs from src/engines/diamond/layout.json - do not edit',
    ...consts.map(([k, v]) => `${k} equ ${v}`),
  ];
  fs.writeFileSync(path.join(tmp, '_ds_layout.inc'), inc.join('\n') + '\n');
  const exp = ['; generated: core exports for this build'];
  if (mod.module !== 'core') for (const [name, off] of Object.entries(coreExportsAbs)) exp.push(`.definelabel ${name}, DS_ROM_BASE + ${H(off)}`);
  fs.writeFileSync(path.join(tmp, '_ds_exports.inc'), exp.join('\n') + '\n');
  const main = [
    '.gba',
    '.thumb',
    '.erroronwarning on',
    '.include "inc/ds_vanilla.inc"',
    '.include "_ds_layout.inc"',
    '.include "inc/ds_core.inc"',
    '.include "_ds_exports.inc"',
    `.include "${mod.dir}/${mod.main}"`,
  ];
  const mainFile = `_main_${tag}.asm`;
  fs.writeFileSync(path.join(tmp, mainFile), main.join('\n') + '\n');
  const files = {};
  const args = [mainFile, '-equ', 'DS_ROM_BASE', H(base.rom), '-equ', 'DS_RAM_BASE', H(base.ram)];
  for (const c of creates) {
    files[c.name] = `_o_${tag}_${c.name}.bin`;
    args.push('-strequ', `OUT_${c.name}`, files[c.name]);
  }
  args.push('-sym2', `_sym_${tag}.sym`);
  try {
    execFileSync(ARMIPS, args, { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const msg = (String(e.stdout || '') + String(e.stderr || '')).trim();
    throw new Error(`armips failed for module ${mod.module} (build ${tag}):\n${msg || e.message}`);
  }
  const bins = {};
  for (const c of creates) bins[c.name] = new Uint8Array(fs.readFileSync(path.join(tmp, files[c.name])));
  const sym = parseSym2(fs.readFileSync(path.join(tmp, `_sym_${tag}.sym`), 'utf8'));
  return { bins, sym, consts };
}

// ------------------------------------------------------------------------------------------------ templates
const rd32 = (u8, o) => (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0;
const isBL = (u8, o) => o + 3 < u8.length && (u8[o + 1] & 0xf8) === 0xf0 && (u8[o + 3] & 0xf8) === 0xf8;
function blTarget(u8, o, at) {
  const h1 = u8[o] | (u8[o + 1] << 8);
  const h2 = u8[o + 2] | (u8[o + 3] << 8);
  const off = (((h1 & 0x7ff) << 21) >> 9) | ((h2 & 0x7ff) << 1);
  return (at + 4 + off) >>> 0;
}

/**
 * Instantiates a template (the same algorithm as src/engines/diamond/template.ts). `resolve(expr)` returns the value
 * of a hole expression; `site` is the absolute address of the template's first byte.
 */
export function instantiateTemplate(hex, site, resolve) {
  const out = [];
  const re = /\{(u32|bl)\(([^)]+)\)\}/g;
  let last = 0;
  let m;
  const lit = (s) => {
    if (s.length % 2) throw new Error('odd hex run');
    for (let i = 0; i < s.length; i += 2) out.push(parseInt(s.slice(i, i + 2), 16));
  };
  while ((m = re.exec(hex))) {
    lit(hex.slice(last, m.index));
    const v = resolve(m[2]) >>> 0;
    if (m[1] === 'u32') out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24);
    else {
      const at = site + out.length;
      const off = (v & ~1) - (at + 4);
      if (off < -0x400000 || off >= 0x400000) throw new Error(`BL from ${H(at)} to ${H(v)} is out of range`);
      const hi = 0xf000 | ((off >> 12) & 0x7ff);
      const lo = 0xf800 | ((off >> 1) & 0x7ff);
      out.push(hi & 0xff, hi >> 8, lo & 0xff, lo >> 8);
    }
    last = m.index + m[0].length;
  }
  lit(hex.slice(last));
  return Uint8Array.from(out);
}

/** Resolver for hole expressions, given per-module symbol tables (offsets from the DS ROM base). */
export function makeResolver(symbols, base, shifts = {}) {
  return (expr) => {
    if (expr.startsWith('dsram+')) return (base.ram + parseInt(expr.slice(6), 16)) >>> 0;
    if (expr.startsWith('ds:')) {
      let e = expr.slice(3);
      let thumb = 0;
      if (e.endsWith('|1')) {
        thumb = 1;
        e = e.slice(0, -2);
      }
      let plus = 0;
      const pi = e.indexOf('+');
      if (pi >= 0) {
        plus = parseInt(e.slice(pi + 1), 16);
        e = e.slice(0, pi);
      }
      const dot = e.indexOf('.');
      const mod = e.slice(0, dot);
      const label = e.slice(dot + 1);
      const table = symbols[mod];
      if (!table || table[label] === undefined) throw new Error(`unknown DiamondSoul symbol ${mod}.${label}`);
      return (base.rom + parseInt(table[label], 16) + (shifts[mod] || 0) + plus) | thumb;
    }
    if (/^0x[0-9A-Fa-f]+$/.test(expr)) return parseInt(expr, 16) >>> 0;
    throw new Error(`bad hole expression ${expr}`);
  };
}

function inRanges(ranges, s, e) {
  return ranges.some(([a, b]) => s >= a && e <= b);
}

/** Builds one module: four armips runs, hole extraction, self-check. */
function buildModule(tmp, layout, mod, coreTemplate) {
  const creates = findCreates(mod);
  const lm = layout.modules[mod.module];
  // Other modules see only the core's exports (module.json "exports"), as labels at their core-slot addresses.
  const coreSymbols = coreTemplate ? coreTemplate.exports : {};
  const coreExportsAbs = {};
  if (mod.module !== 'core') for (const [k, v] of Object.entries(coreSymbols)) coreExportsAbs[k] = parseInt(v, 16);
  const builds = {};
  for (const tag of ['A', 'B', 'C', 'D']) builds[tag] = assemble(tmp, layout, mod, creates, tag, coreExportsAbs);
  const romBase = BASES.A.rom;
  const romStart = P(layout.rom.start);
  // own rom ranges in build A (absolute)
  const ownRanges = (lm.rom || []).map(([s, len]) => [romBase + (P(s) - romStart), romBase + (P(s) - romStart) + P(len)]);
  const fixedRanges = [
    ...(lm.sites || []).map((id) => ({ kind: 'site', id, s: P(layout.sites[id].start), e: P(layout.sites[id].start) + layout.sites[id].len })),
    ...(lm.trampolines || []).map((id) => ({ kind: 'trampoline', id, s: P(layout.trampolines[id].start), e: P(layout.trampolines[id].start) + layout.trampolines[id].len })),
    ...(lm.owned || []).map((id) => ({ kind: 'owned', id, s: P(layout.owned[id].start), e: P(layout.owned[id].start) + layout.owned[id].len })),
  ];
  // symbols: labels inside the module's own ROM ranges (build A), as offsets from the DS ROM base
  const symbols = {};
  for (const [name, addr] of builds.A.sym) {
    if (mod.module !== 'core' && coreExportsAbs[name] !== undefined && addr === romBase + coreExportsAbs[name]) continue;
    if (inRanges(ownRanges, addr, addr)) symbols[name] = H(addr - romBase, 4);
  }
  const symTables = { [mod.module]: symbols, ...(mod.module !== 'core' ? { core: coreSymbols } : {}) };
  const ownByAddr = [...Object.entries(symbols)].map(([n, o]) => [romBase + parseInt(o, 16), n]).sort((a, b) => a[0] - b[0]);
  const coreByAddr = mod.module !== 'core' ? Object.entries(coreSymbols).map(([n, o]) => [romBase + parseInt(o, 16), n]).sort((a, b) => a[0] - b[0]) : [];
  const nameFor = (addrA, own) => {
    const list = own ? ownByAddr : coreByAddr;
    const modName = own ? mod.module : 'core';
    let best = null;
    for (const [a, n] of list) if (a <= addrA) best = [a, n];
    if (!best) throw new Error(`module ${mod.module}: no ${own ? 'own' : 'core'} label at or below ${H(addrA)}`);
    const d = addrA - best[0];
    return `${modName}.${best[1]}${d ? '+' + H(d, 1) : ''}`;
  };

  const templates = {};
  const expect = {};
  const occupied = [];
  for (const c of creates) {
    const siteA = evalAddress(c.addrExpr, builds.A.consts, BASES.A);
    const siteB = evalAddress(c.addrExpr, builds.B.consts, BASES.B);
    const siteD = evalAddress(c.addrExpr, builds.D.consts, BASES.D);
    const a = builds.A.bins[c.name];
    const b = builds.B.bins[c.name];
    const cc = builds.C.bins[c.name];
    const d = builds.D.bins[c.name];
    if (a.length !== b.length || a.length !== cc.length || a.length !== d.length) throw new Error(`${mod.module}/OUT_${c.name}: the size depends on the base address`);
    if (!a.length) throw new Error(`${mod.module}/OUT_${c.name}: empty output`);
    const dsRelative = siteA !== siteB;
    if (dsRelative && siteD - siteA !== SHIFT_STEP) throw new Error(`${mod.module}/OUT_${c.name}: DS-relative outputs must be placed in the module's own slot (DS_SLOT_${stem(mod.module)}...)`);
    const s = siteA;
    const e = siteA + a.length;
    const isExpect = c.name.startsWith('EXPECT_');
    if (isExpect) {
      if (dsRelative) throw new Error(`${mod.module}/OUT_${c.name}: an EXPECT output must be at a fixed vanilla site`);
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i] || a[i] !== cc[i] || a[i] !== d[i]) throw new Error(`${mod.module}/OUT_${c.name}: expected vanilla bytes must not depend on DiamondSoul addresses`);
      const fr = fixedRanges.find((r) => r.kind === 'site' && s >= r.s && e <= r.e);
      if (!fr) throw new Error(`${mod.module}/OUT_${c.name} (${H(s)}+${a.length}): not inside one of the module's sites in layout.json`);
      expect[c.name.slice(7).toLowerCase()] = { site: H(s), len: a.length, hex: Buffer.from(a).toString('hex') };
      continue;
    }
    if (dsRelative) {
      if (!inRanges(ownRanges, s, e)) throw new Error(`${mod.module}/OUT_${c.name} (${H(s)}..${H(e - 1)}): outside the module's ROM slots in layout.json`);
    } else if (!fixedRanges.some((r) => s >= r.s && e <= r.e)) {
      throw new Error(`${mod.module}/OUT_${c.name} (${H(s)}+${a.length}): not inside one of the module's sites, trampolines or owned ranges in layout.json`);
    }
    for (const [os_, oe, on] of occupied) if (s < oe && os_ < e) throw new Error(`${mod.module}: OUT_${c.name} overlaps OUT_${on}`);
    occupied.push([s, e, c.name]);

    const holes = [];
    for (let o = 0; o < a.length; o += 2) {
      if (o + 3 < a.length && (s + o) % 4 === 0) {
        const wa = rd32(a, o);
        const wb = rd32(b, o);
        const wc = rd32(cc, o);
        const wd = rd32(d, o);
        if (((wb - wa) >>> 0) === ROM_STEP && wc === wa && (wd === wa || ((wd - wa) >>> 0) === SHIFT_STEP)) {
          const own = wd !== wa;
          const thumb = wa & 1;
          holes.push({ off: o, text: `{u32(ds:${nameFor((wa & ~1) >>> 0, own)}${thumb ? '|1' : ''})}` });
          o += 2;
          continue;
        }
        if (((wc - wa) >>> 0) === RAM_STEP && wb === wa && wd === wa) {
          holes.push({ off: o, text: `{u32(dsram+${H(wa - BASES.A.ram, 1)})}` });
          o += 2;
          continue;
        }
      }
      if (isBL(a, o) && (rd32(a, o) !== rd32(b, o) || rd32(a, o) !== rd32(d, o) || rd32(a, o) !== rd32(cc, o))) {
        const tA = blTarget(a, o, s + o);
        let tgt;
        if (tA >= romBase && tA < romBase + (P(layout.rom.endExclusive) - romStart)) {
          const own = inRanges(ownRanges, tA, tA);
          tgt = `ds:${nameFor(tA, own)}`;
        } else tgt = H(tA);
        holes.push({ off: o, text: `{bl(${tgt})}` });
        o += 2;
        continue;
      }
      if (a[o] !== b[o] || a[o + 1] !== b[o + 1] || a[o] !== cc[o] || a[o + 1] !== cc[o + 1] || a[o] !== d[o] || a[o + 1] !== d[o + 1]) {
        throw new Error(`${mod.module}/OUT_${c.name}+${H(o, 1)}: unexplained difference between builds (not a DiamondSoul pointer, RAM pointer or BL)`);
      }
    }
    let hex = '';
    let p = 0;
    for (const hl of holes) {
      hex += Buffer.from(a.subarray(p, hl.off)).toString('hex') + hl.text;
      p = hl.off + 4;
    }
    hex += Buffer.from(a.subarray(p)).toString('hex');
    templates[c.name.toLowerCase()] = { site: dsRelative ? `DS+${H(s - romBase, 4)}` : H(s), len: a.length, holes: holes.length, hex };
  }

  // self-check: instantiate every template for each build and compare with armips's output
  for (const tag of ['A', 'B', 'C', 'D']) {
    const base = BASES[tag];
    const shifts = tag === 'D' ? { [mod.module]: SHIFT_STEP } : {};
    const resolve = makeResolver(symTables, base, shifts);
    for (const c of creates) {
      const t = templates[c.name.toLowerCase()];
      if (!t) continue;
      const site = t.site.startsWith('DS+') ? base.rom + parseInt(t.site.slice(3), 16) + (shifts[mod.module] || 0) : parseInt(t.site, 16);
      const inst = instantiateTemplate(t.hex, site, resolve);
      const ref = builds[tag].bins[c.name];
      if (inst.length !== ref.length || inst.some((v, i) => v !== ref[i])) throw new Error(`${mod.module}/${c.name.toLowerCase()}: instantiation for build ${tag} differs from armips's output`);
    }
  }

  // exports and the frame hook
  let exportsTable;
  if (mod.module === 'core') {
    exportsTable = {};
    for (const n of mod.exports || []) {
      if (symbols[n] === undefined) throw new Error(`core export ${n} is not a label in the core slot`);
      exportsTable[n] = symbols[n];
    }
  }
  let frameHook = null;
  if (mod.hook) {
    if (lm.hook === undefined) throw new Error(`module ${mod.module} declares a hook but layout.json gives it no hook index`);
    if (symbols[mod.hook] === undefined) throw new Error(`module ${mod.module}: hook label ${mod.hook} not found in its slot`);
    frameHook = { index: lm.hook, label: mod.hook };
  }
  const sortObj = (o) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  const json = {
    note: 'DiamondSoul templates generated by tools/build-diamond.mjs from src-asm/diamond - do not edit. Sites: "DS+0xNNNN" = offset from the DiamondSoul ROM base 0x087B0000 (slots: src/engines/diamond/layout.json), "0x08XXXXXX" = fixed vanilla site. Holes: {u32(ds:<module>.<label>[+0xN][|1])} absolute DiamondSoul ROM address, {u32(dsram+0xN)} DiamondSoul RAM, {bl(<target>)} Thumb BL from that position. symbols: label -> offset from the DiamondSoul ROM base. expect: vanilla bytes (assembled from mnemonics) checked before the module writes those sites.',
    format: BUILD_FORMAT,
    module: mod.module,
    layoutVersion: layout.layoutVersion,
    sourceSha256: sourceHash(mod, mod.module === 'core' ? undefined : coreTemplate.exports, layout),
    contentSha256: '',
    assembler: 'armips v0.11.0',
    frameHook,
    ...(exportsTable ? { exports: sortObj(exportsTable) } : {}),
    symbols: sortObj(symbols),
    templates: sortObj(templates),
    expect: sortObj(expect),
  };
  json.contentSha256 = contentHash(json);
  return { json, builds, creates };
}

function outputPaths(layout, moduleId) {
  const vendor = layout.modules[moduleId].vendor;
  if (vendor) return { file: path.join(VENDOR_DIR, `${moduleId}.json`), stub: path.join(STUB_DIR, `${moduleId}.json`) };
  return { file: path.join(OUT_DIR, `${moduleId}.json`), stub: null };
}

function stubJson(json, vendor) {
  const stub = {
    stub: true,
    note: `Public-build placeholder: the ${json.module} templates are derived from third-party work (${vendor}) and are not included until permission is recorded in vendor/PERMISSIONS.json (docs/DIAMONDSOUL.md).`,
    format: json.format,
    module: json.module,
    layoutVersion: json.layoutVersion,
    sourceSha256: json.sourceSha256,
    contentSha256: '',
    assembler: json.assembler,
    frameHook: null,
    symbols: {},
    templates: {},
    expect: {},
  };
  // the stub's own (empty) content: a public build writes no code for it
  stub.contentSha256 = contentHash(stub);
  return stub;
}

const serialize = (o) => JSON.stringify(o, null, 1) + '\n';

function writeListing(dir, mod, res) {
  fs.mkdirSync(dir, { recursive: true });
  const disasmFile = path.join(ROOT, 'tools', 're', 'thumb-disasm.js');
  const disasm = fs.existsSync(disasmFile) ? createRequire(import.meta.url)(disasmFile) : null;
  for (const c of res.creates) fs.writeFileSync(path.join(dir, `${mod.module}.${c.name.toLowerCase()}.A.bin`), res.builds.A.bins[c.name]);
  const sym = [...res.builds.A.sym].map(([n, a]) => `${H(a)} ${n}`).join('\n');
  fs.writeFileSync(path.join(dir, `${mod.module}.A.sym`), sym + '\n');
  if (!disasm) return;
  const lines = [];
  const labels = new Map([...res.builds.A.sym].map(([n, a]) => [a, n]));
  for (const [k, t] of Object.entries(res.json.templates)) {
    const site = t.site.startsWith('DS+') ? BASES.A.rom + parseInt(t.site.slice(3), 16) : parseInt(t.site, 16);
    const bin = res.builds.A.bins[k.toUpperCase()];
    lines.push(`-- ${mod.module}/${k} @ ${H(site)} (${bin.length} bytes)`);
    lines.push(bin.length > 4 ? disasm.format(disasm.disasm(bin, site, { labels })) : `  .word ${H(rd32(bin, 0))}`);
  }
  fs.writeFileSync(path.join(dir, `${mod.module}.listing.txt`), lines.join('\n') + '\n');
}

// ------------------------------------------------------------------------------------------------ main
export function checkHashes(layout = readLayout()) {
  const problems = [];
  const mods = discoverModules(layout);
  const core = mods.find((m) => m.module === 'core');
  let coreJson = null;
  if (core) {
    const p = outputPaths(layout, 'core').file;
    coreJson = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  }
  const contentProblem = (f, j) => {
    if (typeof j.contentSha256 !== 'string' || !j.contentSha256) return `${rel(f)} has no contentSha256 (run node tools/build-diamond.mjs)`;
    if (j.contentSha256 !== contentHash(j)) return `${rel(f)}: contentSha256 does not match the file's content (edited by hand? run node tools/build-diamond.mjs)`;
    return null;
  };
  for (const m of mods) {
    const { file, stub } = outputPaths(layout, m.module);
    if (!fs.existsSync(file)) {
      problems.push(`${rel(file)} is missing (run node tools/build-diamond.mjs)`);
      continue;
    }
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const want = sourceHash(m, m.module === 'core' ? undefined : coreJson?.exports, layout);
    if (j.sourceSha256 !== want) problems.push(`${rel(file)} is out of date with ${rel(path.join(ASM_DIR, m.dir))} (run node tools/build-diamond.mjs)`);
    if (j.layoutVersion !== layout.layoutVersion) problems.push(`${rel(file)}: layoutVersion ${j.layoutVersion} != ${layout.layoutVersion}`);
    const cp = contentProblem(file, j);
    if (cp) problems.push(cp);
    if (stub && fs.existsSync(stub)) {
      const s = JSON.parse(fs.readFileSync(stub, 'utf8'));
      if (s.sourceSha256 !== j.sourceSha256) problems.push(`${rel(stub)}: sourceSha256 differs from ${rel(file)} (run node tools/build-diamond.mjs)`);
      const sp = contentProblem(stub, s);
      if (sp) problems.push(sp);
    }
  }
  // templates without a source module
  if (fs.existsSync(OUT_DIR)) {
    for (const f of fs.readdirSync(OUT_DIR)) {
      if (!f.endsWith('.json')) continue;
      const id = f.slice(0, -5);
      if (!mods.some((m) => m.module === id)) problems.push(`${rel(path.join(OUT_DIR, f))} has no source module in ${rel(ASM_DIR)}`);
    }
  }
  return problems;
}

export async function main(argv = process.argv.slice(2)) {
  const has = (k) => argv.includes(k);
  const opt = (k) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  // A build into another --out-dir (a fixture build in a test) must never rewrite the repository's vendor files: its
  // vendor and stub outputs go next to it unless they are named explicitly.
  const outDir = opt('--out-dir');
  configure({
    asmDir: opt('--asm-dir'),
    layout: opt('--layout'),
    outDir,
    vendorDir: opt('--vendor-dir') ?? (outDir ? path.join(outDir, 'vendor-diamond') : undefined),
    stubDir: opt('--stub-dir') ?? (outDir ? path.join(outDir, 'vendor-stub-diamond') : undefined),
  });
  const layout = readLayout();
  const mods = discoverModules(layout);
  if (has('--list')) {
    for (const m of mods) console.log(`${m.module.padEnd(18)} src-asm/diamond/${m.dir}/${m.main}${m.hook ? `  (frame hook ${m.hook}, index ${layout.modules[m.module].hook})` : ''}`);
    return 0;
  }
  const hashProblems = checkHashes(layout);
  if (has('--check-hashes')) {
    if (hashProblems.length) {
      console.error('DiamondSoul templates out of date:\n  ' + hashProblems.join('\n  '));
      return 1;
    }
    console.log(`DiamondSoul templates: source hashes match (${mods.length} module(s)).`);
    return 0;
  }
  const check = has('--check');
  if (!fs.existsSync(ARMIPS)) {
    if (check) {
      console.log(`armips not found at ${ARMIPS}: full template check skipped (source hashes ${hashProblems.length ? 'DIFFER' : 'match'}).`);
      if (hashProblems.length) console.error('  ' + hashProblems.join('\n  '));
      return hashProblems.length ? 1 : 0;
    }
    console.error(`armips not found at ${ARMIPS} (see docs/re/diamond/toolchain.md)`);
    return 2;
  }
  const only = opt('--module');
  const keep = opt('--keep');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-'));
  const diffs = [];
  const emit = (outs) => {
    for (const [f, text] of outs) {
      const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n') : null;
      if (cur === text) continue;
      if (check) diffs.push(rel(f));
      else {
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, text);
        console.log(`wrote ${rel(f)}`);
      }
    }
  };
  // vendor availability (read by the UI without loading the third-party-derived templates themselves)
  const vendorModules = Object.entries(layout.modules).filter(([, m]) => m.vendor).map(([id]) => id).sort();
  if (vendorModules.length) {
    const built = Object.fromEntries(vendorModules.map((id) => [id, mods.some((m) => m.module === id) ? 'included' : 'placeholder']));
    emit([
      [path.join(VENDOR_DIR, 'availability.json'), serialize({ note: 'Generated by tools/build-diamond.mjs: which third-party-derived DiamondSoul modules this build ships.', modules: built })],
      [path.join(STUB_DIR, 'availability.json'), serialize({ note: 'Public-build placeholder (vendor-stub): no third-party-derived DiamondSoul module is included.', modules: Object.fromEntries(vendorModules.map((id) => [id, 'stub'])) })],
    ]);
  }
  try {
    copyTree(ASM_DIR, tmp);
    let coreJson = null;
    for (const m of mods) {
      if (m.module !== 'core' && only && m.module !== only) continue;
      const res = buildModule(tmp, layout, m, coreJson);
      if (m.module === 'core') coreJson = res.json;
      if (keep) writeListing(path.resolve(keep), m, res);
      const { file, stub } = outputPaths(layout, m.module);
      const outs = [[file, serialize(res.json)]];
      if (stub) outs.push([stub, serialize(stubJson(res.json, layout.modules[m.module].vendor))]);
      emit(outs);
      const t = res.json.templates;
      console.log(`${m.module}: ${Object.keys(t).length} template(s) [${Object.entries(t).map(([k, v]) => `${k} ${v.site} ${v.len} B, ${v.holes} hole(s)`).join('; ')}], ${Object.keys(res.json.expect).length} expect, self-check OK`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (check) {
    const stale = checkHashes(layout);
    if (diffs.length || stale.length) {
      console.error('DiamondSoul templates are not up to date:\n  ' + [...diffs.map((d) => `${d} differs from a fresh build`), ...stale].join('\n  ') + '\nRun: node tools/build-diamond.mjs');
      return 1;
    }
    console.log('DiamondSoul templates are up to date.');
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(e && e.message ? e.message : e);
      process.exit(1);
    },
  );
}
