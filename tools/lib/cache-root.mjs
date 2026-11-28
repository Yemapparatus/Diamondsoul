// tools/lib/cache-root.mjs - the one place every speed-up cache lives, and its size cap (docs/TESTING.md "Caches").
//
// The caches hold ROM-derived data (oracle outputs, emulator verdicts and savestates, built ROMs in repro bundles), so
// they live OUTSIDE the project and are never copied anywhere:
//   root   AOS_CACHE_DIR, else %LOCALAPPDATA%\aos-diamondsoul-cache (Windows; os.tmpdir() when LOCALAPPDATA is
//          unset), elsewhere $XDG_CACHE_HOME/aos-diamondsoul-cache or ~/.cache/aos-diamondsoul-cache: kept across
//          reboots (many Linux systems empty os.tmpdir() at boot). src/engines/fuse/node-code-cache.ts and
//          tests/helpers/file-times.ts use the same rule (tests/fuse-v8-cache.test.ts checks the first agrees).
//   cap    AOS_CACHE_MAX_GB (default 1.5): enforceCacheCap() deletes the least recently used files until the root is
//          under the cap. "Used" is the file's modification time, so a cache that wants LRU on reads touches an entry
//          on a hit. Files changed in the last 10 minutes are never evicted (a running check may be writing them), and
//          a file that cannot be deleted (open elsewhere) is skipped. Every cache treats a missing or partial entry
//          as a miss (PLAN G4), so eviction never turns into a wrong result.
//
//   import { cacheRoot, cacheStats, enforceCacheCap, clearCache } from '../lib/cache-root.mjs';
//   node tools/lib/cache-root.mjs [--stats] [--enforce] [--clear [<subdir>]]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function cacheRoot(env = process.env) {
  if (env.AOS_CACHE_DIR) return path.resolve(env.AOS_CACHE_DIR);
  return path.join(cacheBase(env), 'aos-diamondsoul-cache');
}

/** %LOCALAPPDATA% (Windows), else an absolute $XDG_CACHE_HOME or ~/.cache; os.tmpdir() when none applies. */
function cacheBase(env) {
  if (env.LOCALAPPDATA) return env.LOCALAPPDATA;
  if (process.platform === 'win32') return os.tmpdir();
  if (env.XDG_CACHE_HOME && path.isAbsolute(env.XDG_CACHE_HOME)) return env.XDG_CACHE_HOME;
  const home = env.HOME || os.homedir();
  return home ? path.join(home, '.cache') : os.tmpdir();
}

export function cacheCapBytes(env = process.env) {
  const gb = Number(env.AOS_CACHE_MAX_GB);
  return (Number.isFinite(gb) && gb > 0 ? gb : 1.5) * 1024 ** 3;
}

function listFiles(root) {
  const out = [];
  const walk = (d) => {
    let es;
    try {
      es = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        try {
          const st = fs.statSync(p);
          out.push({ path: p, size: st.size, mtimeMs: st.mtimeMs });
        } catch {
          /* removed meanwhile */
        }
      }
    }
  };
  walk(root);
  return out;
}

/** { root, totalBytes, files, capBytes, bySub: { <first-level dir>: { bytes, files } } } */
export function cacheStats({ root = cacheRoot(), env = process.env } = {}) {
  const files = listFiles(root);
  const bySub = {};
  let total = 0;
  for (const f of files) {
    const sub = path.relative(root, f.path).split(path.sep)[0];
    const key = path.relative(root, f.path).includes(path.sep) ? sub : '(top)';
    bySub[key] ??= { bytes: 0, files: 0 };
    bySub[key].bytes += f.size;
    bySub[key].files++;
    total += f.size;
  }
  return { root, totalBytes: total, files: files.length, capBytes: cacheCapBytes(env), bySub };
}

/** Deletes least recently used files until the cache is under its cap. Returns { removed, freedBytes, totalBytes }. */
export function enforceCacheCap({ root = cacheRoot(), capBytes = cacheCapBytes(), graceMs = 10 * 60_000, dryRun = false } = {}) {
  const files = listFiles(root).sort((a, b) => a.mtimeMs - b.mtimeMs);
  let total = files.reduce((n, f) => n + f.size, 0);
  let removed = 0;
  let freed = 0;
  const now = Date.now();
  for (const f of files) {
    if (total <= capBytes) break;
    if (now - f.mtimeMs < graceMs) break; // the rest is newer still
    if (!dryRun) {
      try {
        fs.rmSync(f.path, { force: true });
      } catch {
        continue; // open elsewhere
      }
    }
    total -= f.size;
    freed += f.size;
    removed++;
  }
  if (!dryRun) removeEmptyDirs(root);
  return { removed, freedBytes: freed, totalBytes: total };
}

function removeEmptyDirs(root) {
  const walk = (d, top) => {
    let es;
    try {
      es = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of es) if (e.isDirectory() && !e.isSymbolicLink()) walk(path.join(d, e.name), false);
    if (!top) {
      try {
        fs.rmdirSync(d); // only succeeds when empty
      } catch {
        /* not empty */
      }
    }
  };
  walk(root, true);
}

/** Deletes the whole cache, or one first-level folder of it (e.g. "oracle", "fuse-v8"). */
export function clearCache({ root = cacheRoot(), sub = null } = {}) {
  const target = sub ? path.join(root, sub) : root;
  if (sub && (sub.includes('..') || path.isAbsolute(sub))) throw new Error(`bad cache folder ${sub}`);
  const before = cacheStats({ root: target }).totalBytes;
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 3 });
  return { target, freedBytes: before };
}

const mib = (b) => `${(b / 2 ** 20).toFixed(1)} MiB`;

function main(argv) {
  if (argv.includes('--clear')) {
    const v = argv[argv.indexOf('--clear') + 1];
    const r = clearCache({ sub: v && !v.startsWith('--') ? v : null });
    console.log(`cleared ${r.target} (${mib(r.freedBytes)})`);
    return 0;
  }
  if (argv.includes('--enforce')) {
    const r = enforceCacheCap();
    console.log(`cache cap ${mib(cacheCapBytes())}: removed ${r.removed} file(s), ${mib(r.freedBytes)}; now ${mib(r.totalBytes)}`);
    return 0;
  }
  const s = cacheStats();
  console.log(`cache ${s.root}: ${mib(s.totalBytes)} in ${s.files} file(s), cap ${mib(s.capBytes)} (AOS_CACHE_MAX_GB)`);
  for (const [k, v] of Object.entries(s.bySub).sort((a, b) => b[1].bytes - a[1].bytes)) console.log(`  ${k.padEnd(20)} ${mib(v.bytes).padStart(12)}  ${v.files} file(s)`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
