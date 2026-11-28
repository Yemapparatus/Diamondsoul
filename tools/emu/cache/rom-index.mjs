#!/usr/bin/env node
// tools/emu/cache/rom-index.mjs - the ROM index (docs/speedup/PLAN.md rank 14, process.md Q6; docs/EMULATOR-TESTS.md
// section 13.4): one JSON line per distinct test ROM a runner started on (and per ROM a builder script announced),
// so a verifier can tell which code state and settings made a ROM, rebuild it and compare the sha256 instead of
// trusting a file, and a verdict can be traced back to its ROM. The ROMs themselves are not kept (a build takes about
// 1.5 s); repro bundles keep the ones that failed.
//
//   <cache root>/emu-index/rom-index.jsonl    { t, romSha256, romSha1, size, name, sidecar: { sha1, json }, cleanRomSha256,
//                                              codeState: { <area>: sha256 }, by, verdict?, settings?, builder? }
//   codeState: per area of tools/check/impact.mjs (ds-core, mod:<id>, ds-settings, orig, ...), the sha256 of that
//   area's files at the time of the line (src, src-asm, vendor, vendor-stub, tools/build-diamond.mjs, tools/re/diamond).
//
//   node tools/emu/cache/rom-index.mjs [--find <sha prefix | name part>] [--stats]
//
// Written only while the verdict cache is on (never under AOS_REFERENCE=1 or AOS_CACHE=off). Rotated at 8 MB.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REPO, cacheDirs, fileHash, origFs, origReadFileSync, sha256 } from './common.mjs';

const G = (globalThis[Symbol.for('aos.emuCache.romIndex')] ??= { seen: null, codeState: null, codeStateAt: 0, file: null });
const MAX_BYTES = 8 * 1024 * 1024;
const CODE_DIRS = ['src', 'src-asm', 'vendor', 'vendor-stub', 'tools/re/diamond'];
// loaded now, not during a scenario: a module load inside a recorded run would show up among its inputs
const IMPACT = await import(pathToFileURL(path.join(REPO, 'tools', 'check', 'impact.mjs')).href).catch(() => null);

const indexFile = () => path.join(cacheDirs().index, 'rom-index.jsonl');

function seen() {
  const f = indexFile();
  if (G.seen && G.file === f) return G.seen;
  G.file = f;
  G.seen = new Set();
  try {
    for (const line of origReadFileSync()(f, 'utf8').split('\n')) {
      const m = /"romSha256":"([0-9a-f]{64})"/.exec(line);
      if (m) G.seen.add(m[1]);
    }
  } catch {
    /* no index yet */
  }
  return G.seen;
}

/** Per-area content hashes of the code that builds ROMs (memoized for a minute). */
async function codeState() {
  if (G.codeState && Date.now() - G.codeStateAt < 60_000) return G.codeState;
  const areaOf = IMPACT?.areaOf ?? ((rel) => rel.split('/')[0]);
  const byArea = new Map();
  const walk = (rel) => {
    const abs = path.join(REPO, rel);
    let es;
    try {
      es = origFs().readdirSync(abs, { withFileTypes: true }); // (untraced: not an input of the run)
    } catch {
      return;
    }
    for (const e of es) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) {
        const a = areaOf(r);
        if (!byArea.has(a)) byArea.set(a, []);
        byArea.get(a).push(`${r}:${fileHash(path.join(REPO, r)) ?? '-'}`);
      }
    }
  };
  for (const d of CODE_DIRS) walk(d);
  const one = path.join(REPO, 'tools', 'build-diamond.mjs');
  if (origFs().existsSync(one)) {
    const a = areaOf('tools/build-diamond.mjs');
    if (!byArea.has(a)) byArea.set(a, []);
    byArea.get(a).push(`tools/build-diamond.mjs:${fileHash(one)}`);
  }
  G.codeState = Object.fromEntries([...byArea].sort(([x], [y]) => (x < y ? -1 : 1)).map(([a, l]) => [a, sha256(l.sort().join('\n')).slice(0, 16)]));
  G.codeStateAt = Date.now();
  return G.codeState;
}

function append(line) {
  const f = indexFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  try {
    if (fs.statSync(f).size > MAX_BYTES) {
      fs.renameSync(f, `${f}.1`);
      G.seen = null;
    }
  } catch {
    /* new file */
  }
  fs.appendFileSync(f, JSON.stringify(line) + '\n');
}

function sidecarOf(rom) {
  const side = rom.replace(/\.gba$/i, '.json');
  if (side === rom || !origFs().existsSync(side)) return null;
  const text = origReadFileSync()(side, 'utf8');
  let json = null;
  if (text.length <= 64 * 1024) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { name: path.basename(side), sha1: fileHash(side), json };
}

/**
 * Adds a ROM a runner started on (once per ROM sha256 and index file). `by`: who ran it (the scenario or test file).
 * Never throws.
 */
export async function noteRom(rom, { by = null, extra = {} } = {}) {
  try {
    const romSha256 = fileHash(rom, 'sha256');
    if (!romSha256 || seen().has(romSha256)) return false;
    seen().add(romSha256);
    const clean = process.env.AOS_ROM && origFs().existsSync(process.env.AOS_ROM) ? fileHash(process.env.AOS_ROM, 'sha256') : null;
    append({
      t: new Date().toISOString(), romSha256, romSha1: fileHash(rom), size: fs.statSync(rom).size, name: path.basename(rom),
      sidecar: sidecarOf(rom), cleanRomSha256: clean, codeState: await codeState(), by, ...extra,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * For ROM builder scripts: records how a ROM was made (settings as canonical JSON-able data, the builder and its
 * arguments), so it can be rebuilt and compared. Never throws.
 */
export async function indexRom({ file, settings = null, builder = null, args = null }) {
  if (process.env.AOS_REFERENCE === '1' || process.env.AOS_CACHE === 'off') return false;
  seen().delete(fileHash(file, 'sha256') ?? '');
  return noteRom(file, { by: builder, extra: { settings, builder, args } });
}

function main(argv) {
  const f = indexFile();
  let lines = [];
  for (const g of [`${f}.1`, f]) {
    try {
      lines.push(...origReadFileSync()(g, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    } catch {
      /* none */
    }
  }
  const q = argv.includes('--find') ? argv[argv.indexOf('--find') + 1] : null;
  if (q) lines = lines.filter((l) => l.romSha256.startsWith(q) || l.romSha1?.startsWith(q) || l.name?.includes(q));
  if (argv.includes('--stats') || !q) {
    console.log(`${f}: ${lines.length} ROM line(s)`);
    if (!q) return 0;
  }
  for (const l of lines) console.log(JSON.stringify(l));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
