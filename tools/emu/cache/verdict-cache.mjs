#!/usr/bin/env node
// tools/emu/cache/verdict-cache.mjs - emulator verdict reuse for byte-identical ROMs (docs/speedup/PLAN.md rank 14, user
// decision D2; suite.md P7, process.md Q6; docs/EMULATOR-TESTS.md section 13.1).
//
//   export async function runDvdSmoke(opts) {
//     return cachedSmoke({ url: import.meta.url, fn: 'runDvdSmoke', args: opts }, () => runDvdSmokeLive(opts));
//   }
//
// A scenario's exported run function is wrapped once; the vitest emulator blocks and the CLI matrices then share its
// results. Our code always runs live: the test builds its ROM with the code under test, and only the emulator run of
// that exact ROM by that exact harness is reused.
//
// KEY (PLAN G3: computed, not listed by hand). Level 1, known before the run:
//   * the scenario: the script's path and export;
//   * the sha256 of the script's import closure (every relative import, recursively: run.mjs, aos-flow.mjs, the
//     libraries, this cache; a whitespace edit in any of them misses);
//   * the runner executable's sha256, the mGBA version, the effective render and sampling modes (run.mjs emuSettings),
//     AOS_EMU_TIER / AOS_TEST_TIER (unset = full), the Node major version, the clean ROM's sha1 (AOS_ROM);
//   * the arguments, canonical: numbers and strings as they are, a file argument as its folder anchor + name + content
//     sha1, a folder argument as an anchor (which anchors coincide or nest is part of the key);
//   * VERDICT_SCHEMA.
// Level 2, observed: everything the live run read, recorded while it ran - the ROM, BIOS and runner of every runner it
// started, every file it read (fs.readFileSync / fs.promises.readFile) inside the project or the call's folders (the
// sidecar JSONs, the module templates under src/engines/diamond/templates, ...), every existsSync answer and folder
// listing there (files the run itself created are outputs, not inputs). A stored verdict is served only when every
// observed input still has the same content. Up to 4 variants per level-1 key (e.g. two code states of one mod).
//
// VALUE: the scenario's report, normalized (the call's folders replaced by placeholders, re-mapped to the new call's
// folders on a hit), serialized with v8.serialize, its sha1 in the entry (PLAN G4: a corrupt or partial entry is a
// miss, never a pass). Stored only when a v8 round trip gives back exactly the live report (util.isDeepStrictEqual).
// Screenshots and montages are not stored: a reused verdict brings no new PNGs (AOS_EMU_CACHE=off or refresh makes
// them).
//
// ONLY PASSES ARE REUSED. A report is stored only when the scenario passed by its own flags (defaultPass: pass /
// ok true, every check true, no error, emulator result ok, every target / run passing) - and, inside a vitest test,
// only once that test has passed (until then the entry is pending and never served). A failing or throwing run is
// never stored and is always reproduced live; it leaves a repro bundle (repro.mjs). If a test fails although it was
// served a reused verdict, the entry is deleted and the scenario is re-run live right away, and must give the same
// report (else the run reports a cache mismatch).
//
// DETERMINISM GATE (per scenario, per closure and settings): a script's verdicts are served only after two live runs of
// one key gave identical normalized reports (timings removed). The gate opens by itself - the first run stores, the
// next run of the same key runs live once more and compares - or at once with AOS_EMU_CACHE=gate (every call runs
// twice). Two different live reports close the gate for that closure (the script stays uncached; both reports kept
// in emu-verdicts/mismatch/).
//
// MODES (common.mjs): AOS_EMU_VERDICT_CACHE / AOS_EMU_CACHE / AOS_CACHE = use (default) | off | refresh (run live and
// store) | verify (every hit re-run live and compared) | gate; AOS_REFERENCE=1 = off. In use mode a random share of the
// hits (AOS_EMU_CACHE_VERIFY_RATE, default 5 %) is re-run live and compared (PLAN G5); a difference keeps both
// reports in emu-verdicts/mismatch/ and fails the run.
//
//   node tools/emu/cache/verdict-cache.mjs [stats [--since <ISO time>] | gates | list]
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import v8 from 'node:v8';
import { AosEmu, DEFAULT_RUNNER, MGBA_VERSION, emuSettings } from '../run.mjs';
import { REPO, REPO_FORMS, cacheDirs, cacheMode, canonicalJson, fileHash, flushStats, hookExitSummary, log, maybeEnforceCap, origFs, origReadFileSync, realForm, rmQuiet, sampled, sha1, sha256, stats, statsLine, touch, verifyRate, warnOnce, writeAtomic } from './common.mjs';
import { Checkpointer, reproEnabled, restoreFiles, stashFiles, writeBundle } from './repro.mjs';
import { noteRom } from './rom-index.mjs';

export const VERDICT_SCHEMA = 1;
const MAX_VARIANTS = 4;
const KEEP_MISMATCHES = 20;
const TOOLS_EMU = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/**
 * Keys left out when two reports are compared: timings, and the runner's render counters (report.render
 * framesRendered / framesSkipped: a boot loaded from a kept state was not drawn in that runner - bookkeeping of how the
 * run was done, not of what the emulator computed; boot-reuse-check.mjs leaves `render` out for the same reason). They
 * stay in the stored report as the live run gave them.
 */
export const VOLATILE_KEYS = new Set(['ms', 'seconds', 'fps', 'elapsed', 'elapsedMs', 'wallMs', 'durationMs', 'waitedMs', 'framesRendered', 'framesSkipped']);
const WIN = process.platform === 'win32';
const VERDICT_TAG = Symbol.for('aos.emuCache.verdict');
const CK = Symbol.for('aos.emuCache.checkpointer');

// Process-wide state (module instances are re-evaluated per vitest test file; the fs tracer must exist once).
const G = (globalThis[Symbol.for('aos.emuCache.verdicts')] ??= { stack: [], fsPatched: false, tests: new WeakMap(), failures: [], runners: [] });

// ------------------------------------------------------------------------------------------------ paths and anchors

const norm = (p) => (WIN ? p.toLowerCase() : p);
const isUnder = (p, dir) => {
  const a = norm(path.resolve(p));
  const d = norm(path.resolve(dir));
  return a === d || a.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
};
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const relRepo = (abs) => {
  const f = REPO_FORMS.find((r) => isUnder(abs, r));
  return f ? path.relative(f, abs).split(path.sep).join('/') : null;
};
/** Inside one of the call's own folders (what a test deletes after the call)? */
const underRoots = (abs, roots) => roots.some(([, r]) => isUnder(abs, r));

/**
 * The argument anchors of one call: every argument that names a path gives one (a file: its folder, `<key>:dir`; a
 * folder or a path that does not exist yet: itself). A path is an absolute path, or a relative one that exists; any
 * other string is a plain value. Roots are the anchors not inside another; the others are expressed relative to their
 * root. Returns { roots: [[name, abs]], structure, value (canonical arguments), uncacheable }.
 */
export function canonArgs(args) {
  const anchors = [];
  let uncacheable = null;
  const statOf = (abs) => {
    try {
      return fs.statSync(abs);
    } catch {
      return null;
    }
  };
  const pathish = (s) => s.length > 1 && (path.isAbsolute(s) || (/[\\/]/.test(s) && statOf(path.resolve(s)) !== null));
  const collect = (v, kp) => {
    if (typeof v === 'string') {
      if (!pathish(v)) return;
      const abs = path.resolve(v);
      const st = statOf(abs);
      if (st?.isFile()) anchors.push({ name: `${kp}:dir`, abs: path.dirname(abs) });
      else anchors.push({ name: kp, abs });
      return;
    }
    if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') {
      uncacheable ??= `${kp} is a ${typeof v}`;
      return;
    }
    if (Array.isArray(v)) return v.forEach((x, i) => collect(x, `${kp}[${i}]`));
    if (v && typeof v === 'object') {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) {
        uncacheable ??= `${kp} is a ${v.constructor?.name ?? 'object'}`;
        return;
      }
      for (const k of Object.keys(v).sort()) collect(v[k], `${kp}.${k}`);
    }
  };
  collect(args ?? null, 'args');
  // roots: not inside another anchor (equal paths: the first name in key order is the root, the others aliases)
  const roots = [];
  const structure = {};
  for (const a of anchors) {
    if (structure[a.name]) continue;
    const containing = anchors.filter((b) => b !== a && isUnder(a.abs, b.abs) && (norm(b.abs) !== norm(a.abs) || anchors.indexOf(b) < anchors.indexOf(a)));
    if (!containing.length) {
      roots.push([a.name, path.resolve(a.abs)]);
      structure[a.name] = 'root';
    }
  }
  for (const a of anchors) {
    if (structure[a.name]) continue;
    const r = [...roots].sort((x, y) => y[1].length - x[1].length).find(([, abs]) => isUnder(a.abs, abs));
    structure[a.name] = `<<${r[0]}>>/${path.relative(r[1], a.abs).split(path.sep).join('/')}`;
  }
  const express = (abs) => {
    const r = [...roots].sort((x, y) => y[1].length - x[1].length).find(([, d]) => isUnder(abs, d));
    if (r) return `<<${r[0]}>>/${path.relative(r[1], abs).split(path.sep).join('/')}`;
    const rr = relRepo(abs);
    return rr != null ? `<<REPO>>/${rr}` : abs;
  };
  const canon = (v) => {
    if (typeof v === 'string') {
      if (!pathish(v)) return v;
      const abs = path.resolve(v);
      const st = statOf(abs);
      return st?.isFile() ? `${express(abs)}#${fileHash(abs)}` : express(abs);
    }
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, canon(v[k])]));
    if (typeof v === 'number' && !Number.isFinite(v)) return `$${String(v)}`;
    return v;
  };
  return { roots, structure, value: uncacheable ? null : canon(args ?? null), uncacheable };
}

/** The named folders of one call: its roots, the project and the clean ROM, as [name, path] (primary forms). */
function named(roots) {
  const list = roots.map(([n, abs]) => [n, abs]);
  list.push(['REPO', REPO]);
  if (process.env.AOS_ROM) list.push(['AOS_ROM', path.resolve(process.env.AOS_ROM)]);
  return list;
}

const realMemo = new Map();
const realOf = (abs) => {
  if (!realMemo.has(abs)) realMemo.set(abs, realForm(abs));
  return realMemo.get(abs);
};

/**
 * Replacement list for one call, longest path first: every named folder, and its real form as `<name>~real` when the
 * real path differs (a placeholder of the real form is restored to the real form, or to the primary one in a process
 * where both are the same).
 */
function replacements(roots) {
  const list = [];
  for (const [n, abs] of named(roots)) {
    list.push([n, abs]);
    const r = realOf(abs);
    if (r) list.push([`${n}~real`, r]);
  }
  return list.sort((a, b) => b[1].length - a[1].length);
}

/** Path strings in a value -> placeholders (`<<name>>` native separators, `<<name|/>>` forward slashes). */
export function toPlaceholders(value, roots) {
  const reps = replacements(roots).flatMap(([n, abs]) => {
    const fwd = abs.split(path.sep).join('/');
    const out = [[new RegExp(`${escRe(abs)}(?=$|[\\\\/"'\\s,;)\\]}>|])`, WIN ? 'gi' : 'g'), `<<${n}>>`]];
    if (fwd !== abs) out.push([new RegExp(`${escRe(fwd)}(?=$|[\\\\/"'\\s,;)\\]}>|])`, WIN ? 'gi' : 'g'), `<<${n}|/>>`]);
    return out;
  });
  return mapStrings(value, (s) => {
    if (s.length < 3) return s;
    let t = s;
    for (const [re, ph] of reps) t = t.replace(re, ph);
    return t;
  });
}

/** Placeholders -> this call's paths. */
export function fromPlaceholders(value, roots) {
  const map = new Map(replacements(roots));
  for (const [n, abs] of named(roots)) if (!map.has(`${n}~real`)) map.set(`${n}~real`, abs);
  return mapStrings(value, (s) => (s.includes('<<') ? s.replace(/<<([^<>|]+)(\|\/)?>>/g, (m, n, fwd) => {
    const abs = map.get(n);
    if (abs === undefined) return m;
    return fwd ? abs.split(path.sep).join('/') : abs;
  }) : s));
}

/** A copy of a value with every string mapped (plain objects, arrays, Maps, Sets; other objects as they are). */
function mapStrings(v, fn) {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) if (i in v) out[i] = mapStrings(v[i], fn);
    return out;
  }
  if (v instanceof Map) return new Map([...v].map(([k, x]) => [mapStrings(k, fn), mapStrings(x, fn)]));
  if (v instanceof Set) return new Set([...v].map((x) => mapStrings(x, fn)));
  if (v && typeof v === 'object') {
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return v;
    const out = proto === null ? Object.create(null) : {};
    for (const k of Object.keys(v)) out[k] = mapStrings(v[k], fn);
    return out;
  }
  return v;
}

/** The comparable form of a (normalized) report: canonical JSON, timings left out, bytes as their sha1. */
export function comparable(v) {
  const walk = (x) => {
    if (x === undefined) return '$undefined';
    if (typeof x === 'number') return Number.isFinite(x) ? (Object.is(x, -0) ? '$-0' : x) : `$${String(x)}`;
    if (typeof x === 'bigint') return `$${x}n`;
    if (x === null || typeof x !== 'object') return x;
    if (ArrayBuffer.isView(x)) return { $bytes: sha1(Buffer.from(x.buffer, x.byteOffset, x.byteLength)), type: x.constructor.name };
    if (Array.isArray(x)) return x.map(walk);
    if (x instanceof Map) return { $map: [...x].map(([k, y]) => [walk(k), walk(y)]) };
    if (x instanceof Set) return { $set: [...x].map(walk) };
    if (x instanceof Date) return { $date: x.getTime() };
    if (x instanceof Error) return { $error: x.message };
    const out = {};
    for (const k of Object.keys(x).sort()) if (!VOLATILE_KEYS.has(k)) out[k] = walk(x[k]);
    return out;
  };
  return JSON.stringify(walk(v));
}

// ------------------------------------------------------------------------------------------------ pass predicate

const allTrue = (o) => Object.values(o).every((v) => (typeof v === 'boolean' ? v : v && typeof v === 'object' && !Array.isArray(v) ? allTrue(v) : true));

/**
 * Whether a scenario report is a pass by its own flags. Strict on purpose: a report this does not recognize as a pass
 * is simply not stored (it runs live every time), so a wrong "no" costs time and a wrong "yes" is what it avoids.
 */
export function defaultPass(r) {
  if (Array.isArray(r)) return r.length > 0 && r.every(defaultPass);
  if (!r || typeof r !== 'object') return false;
  if (r.error) return false;
  if (Array.isArray(r.errors) && r.errors.length) return false;
  let decided = false;
  if ('pass' in r) {
    if (r.pass !== true) return false;
    decided = true;
  }
  if (typeof r.ok === 'boolean') {
    if (!r.ok) return false;
    decided = true;
  }
  if (r.checks && typeof r.checks === 'object') {
    if (!allTrue(r.checks)) return false;
    decided = true;
  }
  if (r.emulator && typeof r.emulator === 'object' && 'result' in r.emulator && r.emulator.result !== 'ok') return false;
  for (const k of ['targets', 'runs', 'results', 'cases', 'parts', 'scenarios', 'plans']) {
    const v = r[k];
    const items = Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [];
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      if (it.error) return false;
      if ('pass' in it && it.pass !== true) return false;
      if (it.checks && typeof it.checks === 'object' && !allTrue(it.checks)) return false;
    }
  }
  return decided;
}

// ------------------------------------------------------------------------------------------------ closure and settings

const SPEC_RE = /\b(?:from|import)\s*\(?\s*['"]([^'"\n]+)['"]/g;
const closureMemo = new Map();

/** sha256 over the script and every file it imports by a relative path (recursively). { hash, files }. */
export function closureOf(entryFile) {
  const files = new Map();
  const todo = [path.resolve(entryFile)];
  const O = origFs();
  while (todo.length) {
    const f = todo.pop();
    if (files.has(norm(f))) continue;
    let buf;
    try {
      buf = O.readFileSync(f);
    } catch {
      files.set(norm(f), { f, h: 'missing' });
      continue;
    }
    files.set(norm(f), { f, h: sha256(buf) });
    if (!/\.(mjs|js|cjs)$/i.test(f)) continue;
    for (const m of buf.toString('utf8').matchAll(SPEC_RE)) {
      const s = m[1];
      let abs = null;
      if (s.startsWith('./') || s.startsWith('../')) abs = path.resolve(path.dirname(f), s);
      else if (s.startsWith('file:')) {
        try {
          abs = fileURLToPath(s);
        } catch {
          abs = null;
        }
      }
      if (abs && O.existsSync(abs)) todo.push(abs);
    }
  }
  const base = path.dirname(path.resolve(entryFile));
  const list = [...files.values()].map(({ f, h }) => `${relRepo(f) ?? `~/${path.relative(base, f).split(path.sep).join('/')}`}:${h}`).sort();
  return { hash: sha256(list.join('\n')), files: list };
}

function closureFor(entryFile) {
  // once per module instance: the code this process loaded (a file edited during a long run must not re-key it)
  if (!closureMemo.has(entryFile)) closureMemo.set(entryFile, closureOf(entryFile));
  return closureMemo.get(entryFile);
}

/** For the cache's own tests: forget the closure hashes (as a new process would). */
export function clearClosureMemo() {
  closureMemo.clear();
}

/** The run settings in the key (see the header). */
export function settingsKey(env = process.env) {
  const runner = env.AOS_RUNNER || DEFAULT_RUNNER;
  let s = { render: null, sampling: null };
  try {
    s = emuSettings(runner);
  } catch {
    /* an invalid mode: the run itself will say so */
  }
  const O = origFs();
  return {
    runner: O.existsSync(runner) ? fileHash(runner, 'sha256') : null,
    mgba: MGBA_VERSION,
    render: s.render,
    sampling: s.sampling,
    emuTier: env.AOS_EMU_TIER || 'full',
    testTier: env.AOS_TEST_TIER || 'full',
    node: process.versions.node.split('.')[0],
    cleanRom: env.AOS_ROM && O.existsSync(env.AOS_ROM) ? fileHash(env.AOS_ROM) : null,
  };
}

// ------------------------------------------------------------------------------------------------ the read tracer

const toPath = (p) => {
  if (typeof p === 'string') return p;
  if (p instanceof URL) return p.protocol === 'file:' ? fileURLToPath(p) : null;
  if (Buffer.isBuffer(p)) return p.toString();
  return null;
};

function installTracer() {
  if (G.fsPatched) return;
  const O = (globalThis[Symbol.for('aos.emuCache.fsOrig')] ??= { readFileSync: fs.readFileSync, existsSync: fs.existsSync, readdirSync: fs.readdirSync, readFile: fs.promises.readFile });
  G.fsPatched = true;
  const note = (what, p, result, opt) => {
    if (!G.stack.length) return;
    try {
      const s = toPath(p);
      if (!s) return;
      const abs = path.resolve(s);
      for (const rec of G.stack) rec.observe(what, abs, result, opt);
    } catch {
      /* the tracer never changes what the script sees */
    }
  };
  fs.readFileSync = function readFileSync(p, ...rest) {
    const r = O.readFileSync.call(this, p, ...rest);
    note('file', p, r);
    return r;
  };
  fs.existsSync = function existsSync(p) {
    const r = O.existsSync.call(this, p);
    note('exists', p, r);
    return r;
  };
  fs.readdirSync = function readdirSync(p, ...rest) {
    const r = O.readdirSync.call(this, p, ...rest);
    note('dir', p, r, rest[0]);
    return r;
  };
  fs.promises.readFile = async function readFile(p, ...rest) {
    const r = await O.readFile.call(this, p, ...rest);
    note('file', p, r);
    return r;
  };
  syncBuiltinESMExports();
}

/**
 * A time on the file system's own clock that splits the files written before it from those written after it (the
 * Recorder: a file born or changed after it is an output of the run). No process clock can do this: file stamps are
 * the system time as of its last timer tick (up to 15.6 ms old on Windows, a jiffy on Linux), and on Windows Date.now()
 * and performance.timeOrigin are offset from them by up to a tick either way, by a different amount in each process.
 * (2026-10-22 probe, input written just before a Date.now() start, output just after: up to 78 % of the inputs
 * stamped after the start - left out of the key - and up to 76 % of the outputs before it; the same with
 * timeOrigin + now().) So a marker file is stamped, then rewritten until its stamp moves on (one tick, ~1-16 ms):
 * every file last written before the call is stamped at most the fence, every file written after the return later.
 */
function fileClockFence() {
  const marker = path.join(cacheDirs().verdicts, `clock-${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, '');
    const fence = fs.statSync(marker).mtimeMs;
    const t0 = performance.now();
    for (;;) {
      fs.writeFileSync(marker, '');
      if (fs.statSync(marker).mtimeMs > fence) return fence;
      if (performance.now() - t0 > 250) {
        warnOnce(`the file clock did not move on within 250 ms (${path.dirname(marker)}): outputs of a run's first moments may count as inputs`);
        return fence;
      }
    }
  } catch (e) {
    // no cache folder to write to (so nothing is stored either): a time more than a tick ahead keeps every input before it
    warnOnce(`no file-clock fence (${e.message}): outputs of a run's first 20 ms count as inputs`);
    return Date.now() + 20;
  } finally {
    rmQuiet(marker);
  }
}

/** What one live run read and started. */
class Recorder {
  constructor(entryId, roots) {
    this.entryId = entryId;
    this.roots = roots;
    this.scope = replacements(roots).filter(([n]) => !n.startsWith('AOS_ROM')).map(([, abs]) => abs);
    this.cacheRoots = [cacheDirs().root, realOf(cacheDirs().root)].filter(Boolean);
    this.romForms = process.env.AOS_ROM ? [path.resolve(process.env.AOS_ROM), realOf(path.resolve(process.env.AOS_ROM))].filter(Boolean).map(norm) : [];
    this.inputs = new Map();
    this.runners = [];
    this.unstable = null;
    // anything created or modified from here on is an output of the run (stamped after the fence; a file the caller
    // wrote just before the call is not)
    this.fence = fileClockFence();
  }

  inScope(abs) {
    if (/[\\/]node_modules[\\/]/i.test(abs) || this.cacheRoots.some((c) => isUnder(abs, c))) return false;
    const rel = relRepo(abs);
    if (rel !== null) return !/^(\.tools\/node|\.git)(\/|$)/.test(rel);
    if (this.romForms.includes(norm(abs))) return true;
    return this.scope.some((d) => isUnder(abs, d));
  }

  bornDuringRun(abs) {
    try {
      const st = fs.statSync(abs);
      return (st.birthtimeMs || st.ctimeMs) > this.fence;
    } catch {
      return false;
    }
  }

  changedDuringRun(abs) {
    try {
      const st = fs.statSync(abs);
      return (st.birthtimeMs || st.ctimeMs) > this.fence || st.mtimeMs > this.fence;
    } catch {
      return true;
    }
  }

  normPath(abs) {
    return toPlaceholders(abs, this.roots);
  }

  observe(what, abs, result, opt) {
    if (!this.inScope(abs)) return;
    const p = this.normPath(abs);
    if (what === 'file') {
      if (this.changedDuringRun(abs)) return;
      const h = fileHash(abs);
      const k = `file|${p}`;
      const prev = this.inputs.get(k);
      if (prev && prev.sha1 !== h) this.unstable = `${p} changed during the run`;
      if (!prev) this.inputs.set(k, { kind: 'file', path: p, abs, sha1: h });
    } else if (what === 'exists') {
      // (existence checks of code files are module resolution, not scenario input: the code is in the closure hash)
      if (/\.(mjs|cjs|js|ts|tsx|mts|cts)$/i.test(abs)) return;
      if (result && this.bornDuringRun(abs)) return;
      const k = `exists|${p}`;
      if (!this.inputs.has(k)) this.inputs.set(k, { kind: 'exists', path: p, abs, value: !!result });
    } else if (what === 'dir') {
      const k = `dir|${p}`;
      if (this.inputs.has(k) || !Array.isArray(result)) return;
      // a folder the run created is an output folder (the gfx scripts list theirs to delete their savestates)
      if (this.bornDuringRun(abs)) return;
      const recursive = opt && typeof opt === 'object' && opt.recursive;
      if (recursive) return; // (recursive listings walk output folders: the files in them are inputs only when read)
      const names = result.map((e) => (typeof e === 'string' ? e : Buffer.isBuffer(e) ? e.toString() : e.name)).filter((n) => !this.bornDuringRun(path.join(abs, n))).sort();
      this.inputs.set(k, { kind: 'dir', path: p, abs, sha1: sha1(names.join('\n')) });
    }
  }

  runnerStarted(emu, ck) {
    const o = emu.opts || {};
    const rom = o.rom ? path.resolve(o.rom) : null;
    const runner = o.runner ? path.resolve(o.runner) : null;
    const item = {
      kind: 'rom', path: rom ? this.normPath(rom) : null, abs: rom, sha1: rom ? fileHash(rom) : null,
      runner: runner ? this.normPath(runner) : null, runnerAbs: runner, runnerSha256: runner ? fileHash(runner, 'sha256') : null,
      bios: o.bios ? fileHash(path.resolve(o.bios)) : null, biosAbs: o.bios ? path.resolve(o.bios) : null,
      flags: { hangFrames: o.hangFrames ?? null, aos: o.aos !== false, logAll: !!o.logAll },
    };
    this.inputs.set(`rom|${item.path}|${item.runnerSha256}|${item.bios}|${canonicalJson(item.flags)}`, item);
    this.runners.push({ emu, ck });
  }

  /** Inputs of a nested scenario served from the cache: observed as if read. */
  absorb(inputs) {
    for (const i of inputs) {
      if (i.kind === 'rom') {
        const item = { ...i, path: i.abs ? this.normPath(i.abs) : null, runner: i.runnerAbs ? this.normPath(i.runnerAbs) : null };
        this.inputs.set(`rom|${item.path}|${item.runnerSha256}|${item.bios}|${canonicalJson(item.flags)}`, item);
      } else if (i.abs && this.inScope(i.abs)) {
        const p = this.normPath(i.abs);
        if (!this.inputs.has(`${i.kind}|${p}`)) this.inputs.set(`${i.kind}|${p}`, { ...i, path: p });
      }
    }
  }

  /** The recorded inputs, JSON-ready (no absolute paths) and in a stable order. */
  list() {
    return [...this.inputs.values()].map(({ abs, runnerAbs, biosAbs, ...rest }) => rest).sort((a, b) => (canonicalJson(a) < canonicalJson(b) ? -1 : 1));
  }
}

/** Every observed input still the same? (inputs: as stored; roots: this call's anchors) */
function inputsMatch(inputs, roots) {
  const O = origFs();
  for (const i of inputs) {
    if (i.kind === 'rom') {
      const rom = i.path ? fromPlaceholders(i.path, roots) : null;
      const runner = i.runner ? fromPlaceholders(i.runner, roots) : null;
      if (rom && fileHash(rom) !== i.sha1) return false;
      if (runner && fileHash(runner, 'sha256') !== i.runnerSha256) return false;
      continue;
    }
    const abs = fromPlaceholders(i.path, roots);
    if (i.kind === 'file' && fileHash(abs) !== i.sha1) return false;
    if (i.kind === 'exists' && O.existsSync(abs) !== i.value) return false;
    if (i.kind === 'dir') {
      let names;
      try {
        names = O.readdirSync(abs).sort();
      } catch {
        return false;
      }
      if (sha1(names.join('\n')) !== i.sha1) return false;
    }
  }
  return true;
}

/** The absolute paths of stored inputs for this call (for a recorder further out). */
const absInputs = (inputs, roots) => inputs.map((i) => ({
  ...i,
  abs: i.path ? fromPlaceholders(i.path, roots) : null,
  runnerAbs: i.runner ? fromPlaceholders(i.runner, roots) : undefined,
}));

// ------------------------------------------------------------------------------------------------ runner hook

function installHook() {
  if (AosEmu.hooks.some((h) => h[CK])) return;
  AosEmu.hooks.push({
    [CK]: true,
    async started(emu) {
      if (!G.stack.length) return;
      let ck = null;
      if (reproEnabled()) {
        try {
          ck = new Checkpointer(emu);
        } catch {
          ck = null;
        }
      }
      emu[CK] = ck;
      for (const rec of G.stack) rec.runnerStarted(emu, ck);
      G.runners.push({ emu, ck });
      if (emu.opts?.rom) noteRom(emu.opts.rom, { by: G.stack[0].entryId }).catch(() => {});
    },
    async afterFrames(emu, reply) {
      const ck = emu[CK];
      if (ck) await ck.afterFrames(reply);
    },
  });
}

// ------------------------------------------------------------------------------------------------ the store

const entryDir = (key1) => path.join(cacheDirs().verdicts, 'entries', key1.slice(0, 2), key1);
const gateFiles = (gk) => {
  const base = path.join(cacheDirs().verdicts, 'gates', gk);
  return { open: `${base}.open`, closed: `${base}.closed` };
};

function gateState(gk) {
  const f = gateFiles(gk);
  if (fs.existsSync(f.closed)) return 'closed';
  if (fs.existsSync(f.open)) return 'open';
  return 'pending';
}

function setGate(gk, state, info) {
  const f = gateFiles(gk);
  try {
    if (state === 'open' && fs.existsSync(f.open)) return;
    writeAtomic(state === 'open' ? f.open : f.closed, JSON.stringify({ state, t: new Date().toISOString(), ...info }, null, 1));
    if (state === 'open') log(`determinism gate open for ${info.entry}: two live runs gave identical reports`);
    else log(`determinism gate CLOSED for ${info.entry}: two live runs of one key gave different reports (${info.why}); it runs live from now on`);
  } catch (e) {
    warnOnce(`gate not written: ${e.message}`);
  }
}

function readEntry(file) {
  let e;
  try {
    e = JSON.parse(origReadFileSync()(file, 'utf8'));
  } catch {
    return { bad: 'unreadable' };
  }
  if (e.schema !== VERDICT_SCHEMA || typeof e.payload !== 'string') return { bad: 'schema' };
  const payload = Buffer.from(e.payload, 'base64');
  if (payload.length !== e.payloadBytes || sha1(payload) !== e.payloadSha1) return { bad: 'payload sha1' };
  return { e, payload };
}

/** The newest stored variant of key1 whose observed inputs all match, or null. */
function findVariant(key1, canon) {
  const dir = entryDir(key1);
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => /^[0-9a-f]{16,64}\.json$/.test(n));
  } catch {
    return null;
  }
  const files = names.map((n) => path.join(dir, n)).map((f) => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { f } of files) {
    const r = readEntry(f);
    if (r.bad) {
      stats.verdicts.corrupt++;
      warnOnce(`verdict entry ${path.basename(f)}: ${r.bad}; deleted (a miss, never a pass)`);
      rmQuiet(f);
      continue;
    }
    if (r.e.key1 !== key1) continue;
    if (inputsMatch(r.e.inputs, canon.roots)) return { file: f, entry: r.e, payload: r.payload };
  }
  return null;
}

function storeVariant(key1, entry, { pending }) {
  const dir = entryDir(key1);
  const file = path.join(dir, `${entry.fp}${pending ? '.pending' : ''}.json`);
  writeAtomic(file, JSON.stringify(entry));
  // at most MAX_VARIANTS per key, the least recently used go
  try {
    const all = fs.readdirSync(dir).filter((n) => /^[0-9a-f]+\.json$/.test(n)).map((n) => path.join(dir, n)).map((f) => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const { f } of all.slice(MAX_VARIANTS)) rmQuiet(f);
  } catch {
    /* best effort */
  }
  return file;
}

function finalizePending(file) {
  try {
    fs.renameSync(file, file.replace(/\.pending\.json$/, '.json'));
  } catch {
    rmQuiet(file);
  }
}

/**
 * Keeps two reports of one key that differ (emu-verdicts/mismatch/<time>-<scenario>-<key>/). `g5`: a reused verdict
 * was checked live and differs (fails the run); otherwise two live runs differ (the script is not deterministic).
 */
function recordMismatch({ entryId, key1, cached, live, why, g5 }) {
  if (g5) stats.verdicts.mismatch++;
  else stats.verdicts.nondeterministic++;
  const root = path.join(cacheDirs().verdicts, 'mismatch');
  const dir = path.join(root, `${new Date().toISOString().replace(/[:.]/g, '-')}-${entryId.replace(/[^\w.-]+/g, '_').slice(0, 50)}-${key1.slice(0, 8)}`);
  const pretty = (s) => {
    try {
      return JSON.stringify(JSON.parse(s), null, 1);
    } catch {
      return String(s);
    }
  };
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'cached.json'), pretty(cached));
    fs.writeFileSync(path.join(dir, 'live.json'), pretty(live));
    fs.writeFileSync(path.join(dir, 'info.json'), JSON.stringify({ entry: entryId, key1, why, g5: !!g5, t: new Date().toISOString() }, null, 1));
    const all = fs.readdirSync(root).sort();
    for (const n of all.slice(0, Math.max(0, all.length - KEEP_MISMATCHES))) rmQuiet(path.join(root, n));
  } catch (e) {
    warnOnce(`mismatch not kept: ${e.message}`);
  }
  return dir;
}

export class EmuCacheMismatchError extends Error {}

// ------------------------------------------------------------------------------------------------ vitest

/**
 * The bookkeeping of the vitest test this call runs in (null outside a test, e.g. in beforeAll or a CLI): entries it
 * stored stay pending until it passes; on failure the entries it used are deleted and re-run live.
 */
async function testContext() {
  // (AOS_EMU_CACHE_VITEST=0: the cache's own tests, which call it as a CLI would)
  if (!process.env.VITEST || process.env.AOS_EMU_CACHE_VITEST === '0') return null;
  try {
    // The running test: vitest's process-global worker state first. A module import of vitest can be a second copy of
    // its runner (one file reached under two paths, e.g. %APPDATA% and its real %LOCALAPPDATA%\Packages form on this
    // machine), whose "current test" is never set.
    let test = globalThis.__vitest_worker__?.current;
    if (test?.type !== 'test') {
      try {
        test = (await import('vitest/suite')).getCurrentTest?.();
      } catch {
        test = null;
      }
    }
    if (!test || test.type !== 'test') return null;
    let ctx = G.tests.get(test);
    if (!ctx) {
      ctx = { pending: [], used: [], served: [], runs: [] };
      G.tests.set(test, ctx);
      // what onTestFinished() does, on the task itself: the runner calls test.onFinished with the result after the test
      // and its afterEach hooks (no timeout: a failure re-run may take minutes)
      (test.onFinished ??= []).push((result) => finishTest(ctx, result));
    }
    return ctx;
  } catch {
    return null;
  }
}

async function finishTest(ctx, result) {
  const passed = result?.state === 'pass';
  for (const f of ctx.pending) (passed ? finalizePending(f) : rmQuiet(f));
  // a failing test keeps no verdict it confirmed either: its next run is live
  if (!passed) for (const f of ctx.used) rmQuiet(f);
  for (const r of ctx.runs) {
    if (!passed) writeBundle({ ...r.bundle, why: `the vitest test failed${r.bundle.why ? ` (${r.bundle.why})` : ' (the scenario itself passed)'}` });
    for (const x of r.runners) x.ck?.dispose();
    rmQuiet(r.bundle.stash?.dir);
  }
  let mismatch = null;
  for (const s of ctx.served) {
    if (passed) {
      rmQuiet(s.stash?.dir);
      continue;
    }
    rmQuiet(s.file);
    stats.verdicts.failRerun++;
    if (process.env.AOS_EMU_CACHE_FAIL_RERUN === '0') {
      log(`a failed test used the reused verdict of ${s.entryId}: entry deleted, the next run is live`);
      rmQuiet(s.stash?.dir);
      continue;
    }
    // "failures always re-run live": the scenario again, live (no reused verdict, no stored boot), on the same inputs
    log(`a failed test used the reused verdict of ${s.entryId}: entry deleted; re-running the scenario live now`);
    const cleanup = restoreFiles(s.stash);
    let live;
    try {
      live = await fullyLive(s.live);
    } catch (e) {
      live = { error: e };
    } finally {
      cleanup();
      rmQuiet(s.stash?.dir);
    }
    const liveCmp = live.error ? JSON.stringify({ $error: String(live.error?.message ?? live.error) }) : comparable(toPlaceholders(live.report, s.canon.roots));
    if (liveCmp !== s.comparable) {
      const where = recordMismatch({ entryId: s.entryId, key1: s.key1, cached: s.comparable, live: liveCmp, why: 'the live re-run after a failed test differs from the reused verdict', g5: true });
      setGate(s.gateKey, 'closed', { entry: s.entryId, why: 'the live re-run after a failed test differs', where });
      mismatch ??= `emulator verdict cache mismatch: ${s.entryId} gave a different report live than the reused verdict this test used; both kept in ${where}`;
    } else {
      log(`${s.entryId}: the live re-run equals the reused verdict - the test failure is not a cache effect`);
    }
  }
  if (mismatch) throw new EmuCacheMismatchError(mismatch);
}

/** Runs a scenario with every emulator cache off (no reused verdict, no stored boot) and no recorder. */
async function fullyLive(live) {
  const keys = ['AOS_EMU_VERDICT_CACHE', 'AOS_EMU_STATE_CACHE'];
  const saved = keys.map((k) => process.env[k]);
  for (const k of keys) process.env[k] = 'off';
  try {
    return { report: await live() };
  } finally {
    keys.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i])));
  }
}

// ------------------------------------------------------------------------------------------------ cachedSmoke

/**
 * Runs a scenario through the verdict cache. spec: { url: import.meta.url of the script, fn: the export's name, args:
 * the call's arguments, pass?: (report) => boolean (default defaultPass), skip?: true to always run live }. live: () =>
 * the scenario's own run. Resolves with the report (the live one, or a reused one re-mapped to this call's folders).
 */
export async function cachedSmoke(spec, live) {
  try {
    return await cachedSmokeInner(spec, live);
  } finally {
    if (!G.stack.length) {
      flushStats();
      if (cacheMode('verdict').mode !== 'off') maybeEnforceCap();
    }
  }
}

async function cachedSmokeInner(spec, live) {
  const { mode } = cacheMode('verdict');
  if (mode === 'off') return live();
  hookExitSummary();
  installTracer();
  installHook();
  const entryFile = fileURLToPath(spec.url);
  const entryId = `${path.relative(TOOLS_EMU, entryFile).split(path.sep).join('/')}#${spec.fn}`;
  const pass = spec.pass ?? defaultPass;
  const canon = canonArgs(spec.args);
  const ctx = await testContext();

  if (spec.skip || canon.uncacheable) {
    // still recorded (a scenario further out needs its inputs) and still bundled when it fails
    if (canon.uncacheable) stats.verdicts.uncacheable++;
    const run = await runLive(entryId, canon, live, pass);
    return finishLive(run, ctx);
  }

  const closure = closureFor(entryFile);
  const settings = settingsKey();
  const key1 = sha256(canonicalJson({ schema: VERDICT_SCHEMA, entry: entryId, closure: closure.hash, settings, args: canon.value, anchors: canon.structure }));
  const gateKey = sha256(canonicalJson({ schema: VERDICT_SCHEMA, entry: entryId, closure: closure.hash, settings }));
  const gateInfo = { entry: entryId, closure: closure.hash, settings };
  const hit = mode === 'refresh' ? null : findVariant(key1, canon);
  const gate = gateState(gateKey);
  // inside a scenario that runs live, a nested scenario runs live too: a reused verdict brings no screenshots, and the
  // outer report (montages, files it checks) must be exactly what it is without the cache
  const nested = G.stack.length > 0;

  if (hit && mode === 'use' && gate === 'open' && !nested && !sampled(verifyRate())) {
    stats.verdicts.hit++;
    touch(hit.file);
    const report = fromPlaceholders(v8.deserialize(hit.payload), canon.roots);
    const inputs = absInputs(hit.entry.inputs, canon.roots);
    for (const rec of G.stack) rec.absorb(inputs);
    if (report && typeof report === 'object') {
      Object.defineProperty(report, VERDICT_TAG, { value: { reused: true, entry: entryId, key: key1, fp: hit.entry.fp, created: hit.entry.created, confirmations: hit.entry.confirmations }, enumerable: false });
    }
    if (ctx) {
      // (copies of the inputs: a failing test deletes its folder before its failure re-run)
      const stash = stashFiles(inputs.filter((i) => i.kind === 'file' || i.kind === 'rom').map((i) => i.abs).filter((a) => a && underRoots(a, canon.roots)));
      ctx.served.push({ file: hit.file, entryId, key1, gateKey, comparable: hit.entry.comparable, canon, live, stash });
    }
    return report;
  }

  // live: a miss, refresh, verify, gate, a spot check, or a script whose gate is not open (yet)
  const run = await runLive(entryId, canon, live, pass);
  if (run.error !== undefined || !run.passed || run.rec.unstable) {
    if (run.rec.unstable && run.error === undefined && run.passed) warnOnce(`${entryId}: not stored (${run.rec.unstable})`);
    if (hit && run.error === undefined && !run.passed) log(`${entryId}: a stored passing verdict exists, but this live run did not pass - the live result counts`);
    return finishLive(run, ctx);
  }
  let normalized;
  let payload;
  try {
    normalized = toPlaceholders(run.report, canon.roots);
    payload = v8.serialize(normalized);
    if (!isDeepStrictEqual(fromPlaceholders(v8.deserialize(payload), canon.roots), run.report)) throw new Error('the report does not survive a v8 round trip unchanged');
  } catch (e) {
    stats.verdicts.uncacheable++;
    warnOnce(`${entryId}: report not stored (${e.message})`);
    return finishLive(run, ctx);
  }
  const cmp = comparable(normalized);
  const inputs = run.rec.list();
  const report = finishLive(run, ctx); // (repro / checkpoint bookkeeping of this run; it passed)
  let confirmations = 1;
  let store = gate !== 'closed' || mode === 'refresh';
  if (hit) {
    const isSpot = mode === 'use' && gate === 'open' && !nested;
    if (ctx) ctx.used.push(hit.file);
    if (cmp === hit.entry.comparable) {
      confirmations = (hit.entry.confirmations ?? 1) + 1;
      if (gate === 'pending') setGate(gateKey, 'open', { ...gateInfo, evidence: { key1, fp: hit.entry.fp } });
      if (mode === 'verify' || isSpot) stats.verdicts.verified++;
    } else {
      const g5 = mode === 'verify' || isSpot;
      const where = recordMismatch({ entryId, key1, cached: hit.entry.comparable, live: cmp, why: isSpot ? 'spot verification of a reused verdict' : `${mode} mode: the live report differs from the stored one`, g5 });
      rmQuiet(hit.file);
      setGate(gateKey, 'closed', { ...gateInfo, why: `${mode}: a live report differs from the stored one`, where });
      if (g5) throw new EmuCacheMismatchError(`emulator verdict cache mismatch (${isSpot ? 'spot verification' : 'verify mode'}): ${entryId} gave a different report live than its stored verdict; both kept in ${where}`);
      return report;
    }
  } else if (mode === 'gate' && gate !== 'closed') {
    // the explicit determinism gate: the same call once more, live, right away
    const again = await runLive(entryId, canon, live, pass);
    try {
      finishLive(again, null);
    } catch {
      /* compared below */
    }
    const cmp2 = again.error === undefined && again.passed ? comparable(toPlaceholders(again.report, canon.roots)) : null;
    if (cmp2 === cmp) {
      confirmations = 2;
      setGate(gateKey, 'open', { ...gateInfo, evidence: { key1, how: 'AOS_EMU_CACHE=gate' } });
    } else {
      const where = recordMismatch({ entryId, key1, cached: cmp, live: cmp2 ?? JSON.stringify({ $error: String(again.error?.message ?? 'the second run did not pass') }), why: 'AOS_EMU_CACHE=gate: the second live run differs' });
      setGate(gateKey, 'closed', { ...gateInfo, why: 'AOS_EMU_CACHE=gate: the second live run differs', where });
      store = false;
    }
  } else if (gate === 'pending') {
    stats.verdicts.gated++;
  }
  if (store) {
    const entry = {
      schema: VERDICT_SCHEMA, key1, fp: sha256(canonicalJson(inputs)).slice(0, 32), entry: entryId, created: new Date().toISOString(),
      closure: closure.hash, closureFiles: closure.files, settings, args: canon.value, anchors: canon.structure, inputs,
      comparable: cmp, payloadSha1: sha1(payload), payloadBytes: payload.length, payload: payload.toString('base64'), confirmations,
      by: { pid: process.pid, script: path.basename(process.argv[1] || ''), vitest: !!ctx },
    };
    try {
      const file = storeVariant(key1, entry, { pending: !!ctx });
      if (ctx) ctx.pending.push(file);
      stats.verdicts.stored++;
    } catch (e) {
      warnOnce(`verdict not stored: ${e.message}`);
    }
  }
  return report;
}

/** One live run under a recorder. */
async function runLive(entryId, canon, live, pass) {
  stats.verdicts.live++;
  const rec = new Recorder(entryId, canon.roots);
  const outermost = G.stack.length === 0;
  if (outermost) {
    G.failures = [];
    G.runners = [];
  }
  G.stack.push(rec);
  let report;
  let error;
  try {
    report = await live();
  } catch (e) {
    error = e;
  } finally {
    const i = G.stack.lastIndexOf(rec);
    if (i >= 0) G.stack.splice(i, 1);
  }
  let passed = false;
  if (error === undefined) {
    try {
      passed = !!pass(report);
    } catch {
      passed = false;
    }
    if (!passed) stats.verdicts.notPassing++;
  }
  if (error !== undefined || !passed) G.failures.push({ entryId, why: error !== undefined ? `threw: ${error?.message ?? error}` : 'the scenario did not pass' });
  return { entryId, canon, report, error, passed, rec, outermost, env: envSwitches() };
}

/**
 * After a live run (outermost scenario only). Inside a vitest test the test decides: the checkpoints are kept with
 * copies of the inputs until its outcome is known, and a bundle is written only when it fails (a test may accept a
 * scenario report that says `pass: false`, as the short enemySpeed `runTiers` run of diamond-grahamSpeed does; that
 * report is still never stored). Elsewhere: a repro bundle when the scenario failed (listing the inner scenarios that
 * did not pass; an inner "failure" the outer scenario accepts - runAllSmoke corrects runGymMatrix's verdict after its
 * probes - writes none), else the checkpoints are dropped. Then the run's own outcome: its report, or its exception.
 */
function finishLive(run, ctx) {
  if (run.outermost && !run.finished) {
    run.finished = true;
    const runners = G.runners.splice(0);
    const failed = run.error !== undefined || !run.passed ? G.failures.splice(0) : (G.failures.splice(0), []);
    const inputs = [...run.rec.inputs.values()];
    const bundle = {
      entryId: run.entryId, script: run.entryId.split('#')[0], fn: run.entryId.split('#')[1], anchors: run.canon.roots,
      args: run.canon.value === null ? null : fromPlaceholders(run.canon.value, run.canon.roots),
      inputs: inputs.map((i) => ({ kind: i.kind, path: i.path, abs: i.abs })), runners, report: run.report,
      error: run.error !== undefined ? String(run.error?.stack || run.error?.message || run.error) : null, env: run.env,
      why: failed.map((f) => `${f.entryId}: ${f.why}`).join('; ') || null,
    };
    if (failed.length && !ctx) {
      writeBundle(bundle);
      for (const r of runners) r.ck?.dispose();
    } else if (ctx) {
      bundle.stash = stashFiles([...inputs.filter((i) => i.kind === 'file' || i.kind === 'rom').map((i) => i.abs), ...runners.map((r) => r.emu.opts?.rom), ...runners.map((r) => r.emu.opts?.rom?.replace(/\.gba$/i, '.json'))].filter((a) => a && underRoots(a, run.canon.roots)));
      ctx.runs.push({ bundle, runners });
    } else {
      for (const r of runners) r.ck?.dispose();
    }
  }
  if (run.error !== undefined) throw run.error;
  return run.report;
}

function envSwitches() {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => /^AOS_(EMU_|CACHE|REFERENCE|RUNNER|TEST_TIER)/.test(k)));
}

// ------------------------------------------------------------------------------------------------ CLI

function main(argv) {
  const dirs = cacheDirs();
  const cmd = argv[0] || 'stats';
  if (cmd === 'stats') {
    // per-process files (common.mjs flushStats), the processes that wrote since --since (ISO time) added up
    const since = argv.includes('--since') ? Date.parse(argv[argv.indexOf('--since') + 1]) : 0;
    const sum = { verdicts: {}, states: {}, repro: {} };
    let n = 0;
    const sdir = path.join(dirs.verdicts, 'stats');
    let names = [];
    try {
      names = fs.readdirSync(sdir).filter((x) => x.endsWith('.json'));
    } catch {
      /* none yet */
    }
    for (const name of names) {
      let x;
      try {
        x = JSON.parse(fs.readFileSync(path.join(sdir, name), 'utf8'));
      } catch {
        continue;
      }
      if (Date.parse(x.t) < since) continue;
      n++;
      for (const g of ['verdicts', 'states', 'repro']) for (const [k, v] of Object.entries(x[g] ?? {})) sum[g][k] = (sum[g][k] ?? 0) + v;
    }
    console.log(JSON.stringify({ processes: n, ...sum }, null, 1));
    console.log(statsLine({ verdicts: { hit: 0, live: 0, stored: 0, verified: 0, mismatch: 0, nondeterministic: 0, uncacheable: 0, notPassing: 0, gated: 0, ...sum.verdicts }, states: { hit: 0, miss: 0, stored: 0, verified: 0, mismatch: 0, ...sum.states }, repro: { bundles: 0, ...sum.repro } }));
    return 0;
  }
  if (cmd === 'gates') {
    const d = path.join(dirs.verdicts, 'gates');
    let names = [];
    try {
      names = fs.readdirSync(d).filter((x) => /\.(open|closed)$/.test(x));
    } catch {
      /* none */
    }
    for (const x of names) {
      const g = JSON.parse(fs.readFileSync(path.join(d, x), 'utf8'));
      console.log(`${g.state.padEnd(6)} ${g.entry}  closure ${String(g.closure).slice(0, 12)}  ${g.t}${g.why ? `  (${g.why})` : ''}`);
    }
    if (!names.length) console.log('no determinism gate decided yet');
    return 0;
  }
  if (cmd === 'list') {
    const by = new Map();
    const root = path.join(dirs.verdicts, 'entries');
    const walk = (d) => {
      let es = [];
      try {
        es = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of es) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.json$/.test(e.name)) {
          const r = readEntry(p);
          const k = r.e ? r.e.entry : `(${r.bad})`;
          by.set(k, (by.get(k) ?? 0) + 1);
        }
      }
    };
    walk(root);
    for (const [k, v] of [...by].sort()) console.log(`${String(v).padStart(4)}  ${k}`);
    if (!by.size) console.log(`no verdicts in ${root}`);
    return 0;
  }
  console.error('usage: verdict-cache.mjs [stats [--since <ISO time>] | gates | list]   (clear: npm run check:cache -- --clear emu-verdicts)');
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));

