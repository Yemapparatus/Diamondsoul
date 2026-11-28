// tools/emu/cache/common.mjs - shared machinery of the emulator caches (docs/speedup/PLAN.md ranks 14 and 15, section 4;
// docs/EMULATOR-TESTS.md section 13): where the caches live, which mode is in effect, file hashes, atomic writes and
// the per-process statistics.
//
// Modes (one variable for both emulator caches, one override per cache):
//   AOS_EMU_CACHE           use | off | refresh | verify | gate   (default: AOS_CACHE, else use)
//   AOS_EMU_VERDICT_CACHE   the same, for the verdict cache only (rank 14)
//   AOS_EMU_STATE_CACHE     the same, for the post-boot states only (rank 15; gate counts as use)
//   AOS_CACHE               use | off | refresh | verify: every cache of the project at once
//   AOS_REFERENCE=1         every cache off, whatever the other variables say (PLAN G6)
//   AOS_EMU_CACHE_VERIFY_RATE (else AOS_CACHE_VERIFY_RATE, else 0.05): the share of cache hits re-run live (PLAN G5)
// An unknown mode value turns that cache off (with one warning): a typo never reuses anything.
//
// Everything is stored under the speed-up cache root (tools/lib/cache-root.mjs: AOS_CACHE_DIR, else
// %LOCALAPPDATA%\aos-diamondsoul-cache on Windows, ~/.cache/aos-diamondsoul-cache elsewhere), never in the project:
// entries are derived from the ROM.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheRoot, enforceCacheCap } from '../../lib/cache-root.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The project root this copy of the harness belongs to (a snapshot's own root inside a snapshot). */
export const REPO = path.resolve(HERE, '..', '..', '..');

/**
 * The real path of a folder when it differs from the given one (Windows app-data redirection: a project under
 * %APPDATA% can really live under %LOCALAPPDATA%\Packages\...; scripts that call realpathSync.native see that form),
 * else null.
 */
export function realForm(p) {
  try {
    const r = fs.realpathSync.native(p);
    return r.toLowerCase() !== path.resolve(p).toLowerCase() ? r : null;
  } catch {
    return null;
  }
}

/** Both forms of the project root (the second only when it differs). */
export const REPO_FORMS = [REPO, realForm(REPO)].filter(Boolean);

export const MODES = Object.freeze(['use', 'off', 'refresh', 'verify', 'gate']);
const SHARED_MODES = ['use', 'off', 'refresh', 'verify'];

// One state object per process (module instances are re-evaluated per vitest test file; the statistics, the warnings
// and the exit handler must not multiply).
const G = (globalThis[Symbol.for('aos.emuCache.common')] ??= {
  warned: new Set(),
  stats: {
    verdicts: { hit: 0, live: 0, stored: 0, verified: 0, mismatch: 0, nondeterministic: 0, uncacheable: 0, notPassing: 0, gated: 0, corrupt: 0, failRerun: 0 },
    states: { hit: 0, miss: 0, stored: 0, verified: 0, mismatch: 0, corrupt: 0 },
    repro: { bundles: 0 },
  },
  exitHooked: false,
  hashMemo: new Map(),
});

export const stats = G.stats;

/** Warn once per process and message. */
export function warnOnce(msg) {
  if (G.warned.has(msg)) return;
  G.warned.add(msg);
  log(msg);
}

export function log(msg) {
  if (process.env.AOS_EMU_CACHE_QUIET === '1') return;
  process.stderr.write(`[emu-cache] ${msg}\n`);
}

/**
 * The mode of one cache ('verdict' or 'state'): { mode, why }. AOS_REFERENCE=1 wins; then the cache's own variable,
 * AOS_EMU_CACHE, AOS_CACHE; default use.
 */
export function cacheMode(kind, env = process.env) {
  if (env.AOS_REFERENCE === '1') return { mode: 'off', why: 'AOS_REFERENCE=1' };
  const own = kind === 'verdict' ? 'AOS_EMU_VERDICT_CACHE' : 'AOS_EMU_STATE_CACHE';
  for (const name of [own, 'AOS_EMU_CACHE', 'AOS_CACHE']) {
    const v = env[name];
    if (v === undefined || v === '') continue;
    const allowed = name === 'AOS_CACHE' ? SHARED_MODES : MODES;
    if (!allowed.includes(v)) {
      warnOnce(`${name}=${v} is not one of ${allowed.join(', ')}: the ${kind} cache is off`);
      return { mode: 'off', why: `${name}=${v} (unknown)` };
    }
    return { mode: kind === 'state' && v === 'gate' ? 'use' : v, why: name };
  }
  return { mode: 'use', why: 'default' };
}

/** Share of cache hits that are re-run live and compared (PLAN G5). */
export function verifyRate(env = process.env) {
  for (const name of ['AOS_EMU_CACHE_VERIFY_RATE', 'AOS_CACHE_VERIFY_RATE']) {
    if (env[name] === undefined || env[name] === '') continue;
    const r = Number(env[name]);
    if (Number.isFinite(r)) return Math.min(1, Math.max(0, r));
    warnOnce(`${name}=${env[name]} is not a number: using 0.05`);
  }
  return 0.05;
}

/** True with probability `rate` (crypto randomness: the sample cannot line up with anything in the run). */
export function sampled(rate) {
  if (rate >= 1) return true;
  if (rate <= 0) return false;
  return randomInt(0, 1_000_000) < rate * 1_000_000;
}

/** The emulator cache folders under the cache root (each can be cleared on its own: check:cache -- --clear <name>). */
export function cacheDirs(env = process.env) {
  const root = cacheRoot(env);
  return {
    root,
    verdicts: path.join(root, 'emu-verdicts'),
    states: path.join(root, 'emu-state'),
    repro: path.join(root, 'emu-repro'),
    reproRun: path.join(root, 'emu-repro-run'),
    index: path.join(root, 'emu-index'),
  };
}

export const sha1 = (b) => createHash('sha1').update(b).digest('hex');
export const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/**
 * sha1 / sha256 of a file, memoized by (path, size, mtime) for the process. Returns null when the file cannot be read.
 */
export function fileHash(file, algo = 'sha1') {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const k = `${algo}|${path.resolve(file)}|${st.size}|${st.mtimeMs}`;
  const memo = G.hashMemo;
  if (memo.has(k)) return memo.get(k);
  let h;
  try {
    h = createHash(algo).update(origReadFileSync()(file)).digest('hex');
  } catch {
    return null;
  }
  if (memo.size > 4000) memo.clear();
  memo.set(k, h);
  return h;
}

// The verdict cache wraps fs.readFileSync / existsSync / readdirSync / promises.readFile to see what a run reads; the
// caches' own reads go around it.
export const origFs = () => globalThis[Symbol.for('aos.emuCache.fsOrig')] ?? { readFileSync: fs.readFileSync, existsSync: fs.existsSync, readdirSync: fs.readdirSync, readFile: fs.promises.readFile };
export const origReadFileSync = () => origFs().readFileSync;

/** Canonical JSON: object keys sorted, undefined dropped (as JSON does). */
export function canonicalJson(v) {
  return JSON.stringify(sortKeys(v));
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = sortKeys(v[k]);
    return out;
  }
  return v;
}

/** Writes a file atomically (temporary file in the same folder, then rename); retries a busy target briefly. */
export function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, data);
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      // brief wait: the target is open in another process (Windows)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (i + 1));
    }
  }
}

/** Copies a file atomically. */
export function copyAtomic(src, dst) {
  writeAtomic(dst, origReadFileSync()(src));
}

/** Marks a cache file as just used (the LRU cap of tools/lib/cache-root.mjs goes by modification time). */
export function touch(...files) {
  const now = new Date();
  for (const f of files) {
    try {
      fs.utimesSync(f, now, now);
    } catch {
      /* gone meanwhile: the next lookup misses */
    }
  }
}

export function rmQuiet(...files) {
  for (const f of files) {
    try {
      fs.rmSync(f, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
}

/** The one-line summary of this process's cache statistics (what check reports quote). */
export function statsLine(s = G.stats) {
  const v = s.verdicts;
  const st = s.states;
  return `verdicts ${v.hit} hit / ${v.live} live (${v.stored} stored, ${v.notPassing} not passing, ${v.uncacheable} uncacheable, ${v.gated} before the determinism gate) / ${v.verified} verified / ${v.mismatch} mismatch${v.nondeterministic ? ` / ${v.nondeterministic} nondeterministic` : ''}; boot states ${st.hit} hit / ${st.miss} miss (${st.stored} stored) / ${st.verified} verified / ${st.mismatch} mismatch; repro bundles ${s.repro.bundles}`;
}

const anyStats = (s) => Object.values(s.verdicts).some(Boolean) || Object.values(s.states).some(Boolean) || s.repro.bundles;

/**
 * Writes this process's statistics to emu-verdicts/stats/<pid>-<start>.json (overwritten; vitest ends its workers
 * without exit handlers, so this runs after every scenario too). `verdict-cache.mjs stats` adds them up.
 */
export function flushStats() {
  if (!anyStats(G.stats)) return;
  try {
    const dir = path.join(cacheDirs().verdicts, 'stats');
    if (!G.statsFile) {
      G.statsFile = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.json`);
      // files of earlier processes older than 14 days go
      try {
        for (const n of fs.readdirSync(dir)) {
          const f = path.join(dir, n);
          if (Date.now() - fs.statSync(f).mtimeMs > 14 * 86400_000) fs.rmSync(f, { force: true });
        }
      } catch {
        /* no folder yet */
      }
    }
    writeAtomic(G.statsFile, JSON.stringify({ t: new Date().toISOString(), pid: process.pid, script: path.basename(process.argv[1] || ''), vitest: !!process.env.VITEST, ...G.stats }));
  } catch {
    /* statistics are best effort */
  }
}

/**
 * Applies the cache root's size cap (tools/lib/cache-root.mjs: AOS_CACHE_MAX_GB, least recently used files first, none
 * changed in the last 10 minutes) at most every 30 minutes per process, so the cap holds also for emulator runs outside
 * the check commands (which apply it after every run). Never throws.
 */
export function maybeEnforceCap() {
  if (G.capAt && Date.now() - G.capAt < 30 * 60_000) return;
  G.capAt = Date.now();
  try {
    const r = enforceCacheCap();
    if (r.removed) log(`cache over its cap: ${r.removed} least recently used file(s) removed (${(r.freedBytes / 2 ** 20).toFixed(1)} MiB)`);
  } catch {
    /* the next check command applies it */
  }
}

/** At exit: the statistics file, and one summary line on stderr. */
export function hookExitSummary() {
  if (G.exitHooked) return;
  G.exitHooked = true;
  process.on('exit', () => {
    if (!anyStats(G.stats)) return;
    flushStats();
    log(statsLine());
  });
}
