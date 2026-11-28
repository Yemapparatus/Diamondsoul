// NODE ONLY (vitest and the ROM-build scripts); the app and its worker never import this file.
//
// A V8 code cache for the Fuse bundle (docs/FUSE-ENGINE.md §9, docs/speedup/PLAN.md rank 7). It plugs into
// bundle.ts through setFuseCompiler(); outputs cannot change, only how fast an instance is compiled:
//
// * Every instance is still compiled on its own: a new vm.Script per instance, with its own unique trailing comment,
//   so no SharedFunctionInfo and no inline-cache feedback is shared between instances (the megamorphic slowdown of
//   §9). The cache only lets V8 skip parsing and bytecode generation.
// * The counter in the comment has a fixed width (8 digits): V8 accepts a cache only for a source of the same length.
// * The cache is made with createCachedData() after the first instance has been evaluated, so it also holds the
//   functions that evaluation compiled lazily. Later instances of the same process use it at once; it is also stored.
// * Only the pinned bundle (FUSE_BUNDLE_SHA256) is cached. Any other text (tests feed changed bundles) takes the
//   default compiler, i.e. exactly the browser path.
// * V8 itself rejects a cache made by another V8 version or with other flags (`cachedDataRejected`); the code then
//   compiles normally and stores a new cache. A stored file carries the sha256 of its payload: a file that fails the
//   check is a miss (with a warning) and is deleted, never fed to V8.
//
// Storage: the cache is compiled third-party code, so it lives OUTSIDE the project, in <cache root>/fuse-v8/ where the
// cache root is AOS_CACHE_DIR, else %LOCALAPPDATA%\aos-diamondsoul-cache (os.tmpdir() when LOCALAPPDATA is unset).
// About 2 MiB per Node version; at most MAX_FILES files are kept (least recently used deleted). To clear it, delete
// the fuse-v8 folder.
//
// Modes: AOS_FUSE_V8_CACHE=use (default) | refresh (ignore the stored file, store a new one) | off (no hook: today's
// `new Function` path). AOS_CACHE=off and AOS_REFERENCE=1 (the reference run) also turn it off.

import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { FUSE_BUNDLE_SHA256, FUSE_HOOK_ANCHOR, FUSE_HOOK_REPLACEMENT, defaultFuseCompiler, getFuseCompiler, setFuseCompiler, type FuseCompiler, type FuseFactory } from './bundle';

/** Bump when the wrapper source or the file format changes. */
const SCHEMA = 1;
const MAGIC = Buffer.from('AOSV8C1\n', 'latin1');
const MAX_FILES = 4;

export type FuseCodeCacheMode = 'use' | 'refresh' | 'off';

export interface FuseCodeCacheStats {
  mode: FuseCodeCacheMode;
  /** Directory of the stored caches (null when off or refused). */
  dir: string | null;
  /** A stored file was found and passed its sha256 check. */
  loaded: number;
  /** A stored file failed its check (deleted, counted as a miss). */
  corrupt: number;
  /** Instances compiled with a cache V8 accepted. */
  accepted: number;
  /** Instances whose cache V8 rejected (compiled normally; a new cache is made). */
  rejected: number;
  /** Instances of the pinned bundle compiled without a cache (cold start). */
  cold: number;
  /** Instances of another text, compiled by the default compiler. */
  other: number;
  /** Caches stored. */
  written: number;
  /** Non-fatal problems (unwritable directory, ...). */
  notes: string[];
}

const stats: FuseCodeCacheStats = { mode: 'off', dir: null, loaded: 0, corrupt: 0, accepted: 0, rejected: 0, cold: 0, other: 0, written: 0, notes: [] };

export function fuseCodeCacheStats(): FuseCodeCacheStats {
  return { ...stats, notes: [...stats.notes] };
}

/** The mode the environment asks for. */
export function fuseCodeCacheMode(env: NodeJS.ProcessEnv = process.env): FuseCodeCacheMode {
  if (env.AOS_REFERENCE === '1' || (env.AOS_CACHE ?? '').toLowerCase() === 'off') return 'off';
  const m = (env.AOS_FUSE_V8_CACHE ?? 'use').toLowerCase();
  if (m === 'off' || m === '0' || m === 'false') return 'off';
  if (m === 'refresh') return 'refresh';
  return 'use';
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * The speed-up cache root, by the rule of tools/lib/cache-root.mjs cacheRoot() (tests/fuse-v8-cache.test.ts checks
 * they agree): AOS_CACHE_DIR, else <base>/aos-diamondsoul-cache with base %LOCALAPPDATA% (Windows), else an absolute
 * $XDG_CACHE_HOME or ~/.cache (kept across reboots), os.tmpdir() when none applies.
 */
function cacheRoot(env: NodeJS.ProcessEnv): string {
  if (env.AOS_CACHE_DIR) return path.resolve(env.AOS_CACHE_DIR);
  let base: string;
  if (env.LOCALAPPDATA) base = env.LOCALAPPDATA;
  else if (process.platform === 'win32') base = os.tmpdir();
  else if (env.XDG_CACHE_HOME && path.isAbsolute(env.XDG_CACHE_HOME)) base = env.XDG_CACHE_HOME;
  else {
    const home = env.HOME || os.homedir();
    base = home ? path.join(home, '.cache') : os.tmpdir();
  }
  return path.join(base, 'aos-diamondsoul-cache');
}

/** <cache root>/fuse-v8, or null when it would be inside the project (refused: ROM hygiene and third-party code). */
export function fuseCodeCacheDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const dir = path.join(cacheRoot(env), 'fuse-v8');
  const rel = path.relative(REPO_ROOT.toLowerCase(), dir.toLowerCase());
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) return null;
  return dir;
}

interface TextState {
  pinned: boolean;
  file: string | null;
  cachedData: Buffer | null;
  /** The next pinned instance makes and stores a cache after its evaluation. */
  needWrite: boolean;
}

const sha256 = (data: string | Uint8Array) => crypto.createHash('sha256').update(data).digest();
const head = (params: readonly string[]) => `(function(${params.join(',')}){`;
const tail = (instance: number) => `\n})\n//# fuse-instance-${String(instance).padStart(8, '0')}`;

let lastText: string | null = null;
let lastState: TextState | null = null;
let mode: FuseCodeCacheMode = 'off';
let dir: string | null = null;

function note(msg: string): void {
  if (stats.notes.length < 20) stats.notes.push(msg);
}

function stateFor(text: string, params: readonly string[]): TextState {
  if (text === lastText && lastState) return lastState;
  // Only the pinned bundle: the prepared text is the original with the accessor line injected.
  const pinned = text.includes(FUSE_HOOK_REPLACEMENT) && sha256(text.replace(FUSE_HOOK_REPLACEMENT, () => FUSE_HOOK_ANCHOR)).toString('hex') === FUSE_BUNDLE_SHA256;
  const st: TextState = { pinned, file: null, cachedData: null, needWrite: pinned };
  if (pinned && dir) {
    const key = sha256(
      JSON.stringify({ schema: SCHEMA, wrapper: sha256(head(params) + text + tail(0)).toString('hex'), node: process.version, v8: process.versions.v8, arch: process.arch, platform: process.platform }),
    ).toString('hex');
    st.file = path.join(dir, `fuse-${process.version}-${process.arch}-${key.slice(0, 24)}.bin`);
    if (mode === 'use') {
      const data = readCacheFile(st.file);
      if (data) {
        st.cachedData = data;
        st.needWrite = false;
      }
    }
  }
  lastText = text;
  lastState = st;
  return st;
}

function readCacheFile(file: string): Buffer | null {
  let raw: Buffer;
  try {
    raw = fs.readFileSync(file);
  } catch {
    return null; // no cache yet
  }
  const payload = raw.subarray(MAGIC.length + 32);
  const ok = raw.length > MAGIC.length + 32 && raw.subarray(0, MAGIC.length).equals(MAGIC) && sha256(payload).equals(raw.subarray(MAGIC.length, MAGIC.length + 32));
  if (!ok) {
    stats.corrupt++;
    note(`corrupt cache file deleted: ${file}`);
    process.emitWarning(`fuse V8 code cache: ${file} failed its sha256 check; ignored and deleted`);
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* ignore */
    }
    return null;
  }
  stats.loaded++;
  try {
    const t = new Date();
    fs.utimesSync(file, t, t); // least recently USED
  } catch {
    /* ignore */
  }
  return Buffer.from(payload);
}

function storeCache(st: TextState, data: Buffer): void {
  st.cachedData = data; // later instances of this process use it at once
  if (!st.file || !dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${st.file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, Buffer.concat([MAGIC, sha256(data), data]));
    fs.renameSync(tmp, st.file);
    stats.written++;
    prune();
  } catch (e) {
    note(`could not store the cache: ${(e as Error).message}`);
  }
}

/** Keeps the MAX_FILES most recently used caches; removes stale temp files. */
function prune(): void {
  if (!dir) return;
  try {
    const now = Date.now();
    const files = fs
      .readdirSync(dir)
      .map((name) => ({ name, full: path.join(dir!, name), st: fs.statSync(path.join(dir!, name)) }))
      .filter((f) => f.st.isFile());
    for (const f of files) if (f.name.endsWith('.tmp') && now - f.st.mtimeMs > 3600_000) fs.rmSync(f.full, { force: true });
    const bins = files.filter((f) => f.name.endsWith('.bin')).sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
    for (const f of bins.slice(MAX_FILES)) fs.rmSync(f.full, { force: true });
  } catch {
    /* ignore */
  }
}

/** The compiler installed by installFuseCodeCache (exported for tests). */
export const fuseCodeCacheCompiler: FuseCompiler = (text, params, instance) => {
  const st = stateFor(text, params);
  if (!st.pinned) {
    stats.other++;
    return defaultFuseCompiler(text, params, instance);
  }
  const script = new vm.Script(head(params) + text + tail(instance), {
    filename: 'aosrando-opt-bundle.js',
    ...(st.cachedData ? { cachedData: st.cachedData } : {}),
  });
  if (st.cachedData) {
    if (script.cachedDataRejected) {
      stats.rejected++;
      st.cachedData = null;
      st.needWrite = true;
    } else stats.accepted++;
  } else stats.cold++;
  const fn = script.runInThisContext() as FuseFactory;
  if (!st.needWrite) return fn;
  st.needWrite = false;
  // Make the cache after this instance's evaluation, so it holds the lazily compiled functions too.
  return function (this: unknown, ...globals: unknown[]) {
    try {
      return fn.apply(this, globals);
    } finally {
      try {
        storeCache(st, script.createCachedData());
      } catch (e) {
        note(`createCachedData failed: ${(e as Error).message}`);
      }
    }
  };
};

/**
 * Installs the code cache as bundle.ts's compiler unless the environment turns it off. Idempotent. Returns the mode
 * in force.
 */
export function installFuseCodeCache(env: NodeJS.ProcessEnv = process.env): FuseCodeCacheMode {
  const want = fuseCodeCacheMode(env);
  if (want === 'off') {
    if (getFuseCompiler() === fuseCodeCacheCompiler) setFuseCompiler(null);
    mode = stats.mode = 'off';
    return mode;
  }
  const d = fuseCodeCacheDir(env);
  if (!d) note('cache directory inside the project refused; caching in memory only');
  dir = stats.dir = d;
  mode = stats.mode = want;
  lastText = null;
  lastState = null;
  setFuseCompiler(fuseCodeCacheCompiler);
  return mode;
}

/** Restores bundle.ts's default compiler. */
export function uninstallFuseCodeCache(): void {
  if (getFuseCompiler() === fuseCodeCacheCompiler) setFuseCompiler(null);
  mode = stats.mode = 'off';
}
