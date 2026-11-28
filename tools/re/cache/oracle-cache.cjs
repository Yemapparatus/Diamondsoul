#!/usr/bin/env node
'use strict';
/*
 * tools/re/cache/oracle-cache.cjs - content-addressed cache of the ORIGINAL tools' outputs
 * (docs/speedup/PLAN.md rank 13, user decision D1; documentation: docs/re/oracle-cache.md).
 *
 * The oracles under tools/re run the pinned original bundles (Fuse's page, its relinker, the QoL page) on unchanged
 * bytes, and they are deterministic. This module lets the TESTS reuse an earlier live result of an oracle call when
 * every input of that call is unchanged. Our own code is never cached: only the originals' outputs are.
 *
 *   Key    sha256 of a canonical JSON of everything the call reads, computed rather than listed by hand:
 *          - the oracle's code: the sha256 of every file of its require closure (found by scanning the sources for
 *            require() calls), the cache wrapper and this module included;
 *          - the data those files read (path.join(ROOT|__dirname, '...') literals: the bundles, address lists ...);
 *          - the packages they load (name@version, e.g. jsdom) and the lock file next to those packages;
 *          - the environment variables those files read (process.env.X, aliases of process.env, and every
 *            SCREAMING_SNAKE literal of a file that reads process.env dynamically), except this cache's own switches;
 *          - the Node major version and ORACLE_CACHE_SCHEMA;
 *          - the whole request: byte arrays as length + sha1, every other field as canonical JSON. A request that
 *            cannot be put into a key (a callback, a class instance) is never cached.
 *   Value  the outcome (a return value, or the one failure class a wrapper declares cacheable, e.g. Fuse's own
 *          GENERATION_FAILED) as JSON; every byte array in it is stored as a sparse diff against the call's input (or
 *          an earlier array of the same result), with the sha1 of the full array.
 *   Entry  one file per key: "AOSORC1\n" + sha256(body) + "\n" + deflateRaw(body). A file whose sha256 does not
 *          match, that does not parse, whose key or schema differ, or whose rebuilt bytes fail their sha1 is a MISS
 *          (with a warning; the file is deleted), never a pass (PLAN G4).
 *
 * Modes (env, read at every call): AOS_REFERENCE=1 or AOS_CACHE=off -> off. Else AOS_ORACLE_CACHE, else AOS_CACHE:
 *   use (default)  hits are served from the cache; a sample of them is re-run live and compared (below)
 *   off            exactly the original call, nothing read or written
 *   refresh        always live; the result replaces the entry
 *   verify         every hit is also run live and must equal the cached result (else the call throws)
 * Spot verification (PLAN G5): in mode `use`, each hit is re-run live with probability AOS_ORACLE_CACHE_RATE (else
 * AOS_CACHE_VERIFY_RATE, default 0.05). The draw is sha256(seed|oracle|key|n) with seed = AOS_ORACLE_CACHE_SEED or the
 * UTC date (so a day's choice is reproducible; "random" = a new seed per process). Every verification is logged
 * (<cache>/oracle/verify.jsonl). A mismatch fails the call (OracleCacheMismatchError), keeps both results in
 * <cache>/oracle-mismatch/ and removes the entry. Fields a wrapper declares volatile (timings, stack traces) are not
 * compared.
 *
 * Storage: <cache root>/oracle/<oracle id>/<key[0..1]>/<key>.aosc, where the cache root is AOS_CACHE_DIR, else
 * %LOCALAPPDATA%\aos-diamondsoul-cache (os.tmpdir() when LOCALAPPDATA is unset); never inside the project (the
 * entries are ROM-derived). Size cap AOS_ORACLE_CACHE_MAX_GB (default 1, never above AOS_CACHE_MAX_GB): the least
 * recently used entries (mtime; a hit touches its entry) are deleted, entries written in the last 10 minutes kept.
 * Statistics per process: <cache>/oracle/stats/*.json; `node tools/re/cache/oracle-cache.cjs --stats [--since ISO]`.
 * Clear: `npm run check:cache -- --clear oracle`, `node tools/re/cache/oracle-cache.cjs --clear`, or delete the folder.
 *
 * API (used by the wrappers next to this file: fuse-headless.cjs, relink-oracle.cjs, combo-oracle.cjs, qol-headless.cjs):
 *   const c = wrapOracle({ id, roots: [__filename], async: true, live: (...a) => original(...a),
 *                          prepare: (...a) => ({ request, bases: () => [Uint8Array...] }) | { bypass: 'reason' },
 *                          fromError?: (err) => value | null, toError?: (value) => Error, volatile?: ['timings'] });
 *   c.call(...args)  c.keyOf(...args) -> { key, material } | { bypass }  c.stats()  c.withOptions({ root, mode, rate, seed })
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { builtinModules } = require('module');

/** Bump on any semantic change of the key, the value encoding or a wrapper's outcome mapping. */
const ORACLE_CACHE_SCHEMA = 1;
const MAGIC = 'AOSORC1\n';
const ENTRY_EXT = '.aosc';
const REPO = path.resolve(__dirname, '..', '..', '..');
const CACHE_DIR_OF_THIS_MODULE = __dirname;
/** Switches of the caches and memos themselves: they never change an output, so they are not key inputs. */
const CACHE_SWITCH = /^AOS_(REFERENCE|CACHE(_[A-Z0-9_]+)?|[A-Z0-9_]+_CACHE(_[A-Z0-9_]+)?|[A-Z0-9_]+_MEMO(_[A-Z0-9_]+)?)$/;
const DIFF_GAP = 8; // equal bytes merged into a diff segment rather than starting a new one
const GRACE_MS = 10 * 60_000;

const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const posix = (p) => p.split(path.sep).join('/');
const tagOf = (v) => Object.prototype.toString.call(v).slice(8, -1);
const isBytes = (v) => ArrayBuffer.isView(v) && tagOf(v) === 'Uint8Array';
const asBuffer = (u) => Buffer.from(u.buffer, u.byteOffset, u.byteLength);
/** A plain object of any realm (jsdom objects included): its prototype is null or an Object.prototype. */
function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || tagOf(v) !== 'Object') return false;
  const p = Object.getPrototypeOf(v);
  return p === null || Object.getPrototypeOf(p) === null;
}

class NotKeyable extends Error {}
class NotStorable extends Error {}
class OracleCacheMismatchError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'OracleCacheMismatchError';
    this.code = 'ORACLE_CACHE_MISMATCH';
    Object.assign(this, details);
  }
}

// ------------------------------------------------------------------------------------------------ configuration
function normMode(v) {
  const m = String(v || '').trim().toLowerCase();
  if (m === 'use' || m === 'on' || m === '1' || m === 'true') return 'use';
  if (m === 'off' || m === '0' || m === 'false') return 'off';
  if (m === 'refresh' || m === 'verify') return m;
  return null;
}

/** The mode the environment asks for (see the header). */
function cacheMode(env = process.env) {
  if (env.AOS_REFERENCE === '1') return 'off';
  if (normMode(env.AOS_CACHE) === 'off') return 'off';
  return normMode(env.AOS_ORACLE_CACHE) || normMode(env.AOS_CACHE) || 'use';
}

function verifyRate(env = process.env) {
  for (const k of ['AOS_ORACLE_CACHE_RATE', 'AOS_CACHE_VERIFY_RATE']) {
    if (env[k] === undefined || env[k] === '') continue;
    const r = Number(env[k]);
    if (Number.isFinite(r)) return Math.min(1, Math.max(0, r));
  }
  return 0.05;
}

let processSeed = null;
function verifySeed(env = process.env) {
  const s = env.AOS_ORACLE_CACHE_SEED;
  if (s === 'random') return processSeed || (processSeed = crypto.randomBytes(8).toString('hex'));
  if (s) return s;
  return new Date().toISOString().slice(0, 10); // UTC date
}

/**
 * The speed-up cache root, by the rule of tools/lib/cache-root.mjs cacheRoot() (an ES module, which CommonJS cannot load
 * synchronously; tests/oracle-cache.test.ts checks they agree): AOS_CACHE_DIR, else %LOCALAPPDATA% (Windows), else an
 * absolute $XDG_CACHE_HOME or ~/.cache (kept across reboots), os.tmpdir() when none applies.
 */
function cacheRootDir(env = process.env) {
  if (env.AOS_CACHE_DIR) return path.resolve(env.AOS_CACHE_DIR);
  let base;
  if (env.LOCALAPPDATA) base = env.LOCALAPPDATA;
  else if (process.platform === 'win32') base = os.tmpdir();
  else if (env.XDG_CACHE_HOME && path.isAbsolute(env.XDG_CACHE_HOME)) base = env.XDG_CACHE_HOME;
  else {
    const home = env.HOME || os.homedir();
    base = home ? path.join(home, '.cache') : os.tmpdir();
  }
  return path.join(base, 'aos-diamondsoul-cache');
}

function insideRepo(p) {
  const rel = path.relative(REPO, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolved settings of one call. `o` = explicit overrides: only the cache's own tests pass them (a private root and
 * mode, to test the mechanism itself, also in a reference run); everything else comes from the environment.
 */
function resolveConfig(o = {}) {
  const env = o.env || process.env;
  const root = path.resolve(o.root || cacheRootDir(env));
  let mode = o.mode ? normMode(o.mode) || 'use' : cacheMode(env);
  let note = null;
  if (mode !== 'off' && insideRepo(root)) {
    note = `oracle cache refused: ${root} is inside the project (ROM-derived data stays outside)`;
    mode = 'off';
  }
  const globalCap = Number(env.AOS_CACHE_MAX_GB) > 0 ? Number(env.AOS_CACHE_MAX_GB) : 1.5;
  const ownCap = Number(env.AOS_ORACLE_CACHE_MAX_GB) > 0 ? Number(env.AOS_ORACLE_CACHE_MAX_GB) : 1;
  return {
    mode,
    root,
    dir: path.join(root, 'oracle'),
    rate: o.rate !== undefined ? Math.min(1, Math.max(0, Number(o.rate))) : verifyRate(env),
    seed: o.seed !== undefined ? String(o.seed) : verifySeed(env),
    capBytes: o.capBytes !== undefined ? o.capBytes : Math.min(globalCap, ownCap) * 1024 ** 3,
    graceMs: o.graceMs !== undefined ? o.graceMs : GRACE_MS,
    note,
  };
}

// ------------------------------------------------------------------------------------------------ canonical keys
/** Canonical, JSON-safe image of a request value; throws NotKeyable for anything it cannot represent faithfully. */
function canonical(v, at = 'request') {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (v === undefined) return { $u: 1 };
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? v : { $n: Object.is(v, -0) ? '-0' : String(v) };
  if (typeof v === 'bigint') return { $big: v.toString() };
  if (ArrayBuffer.isView(v)) {
    const u8 = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return { $bytes: tagOf(v), length: u8.length, sha1: sha1(u8) };
  }
  if (tagOf(v) === 'ArrayBuffer') return { $ab: v.byteLength, sha1: sha1(new Uint8Array(v)) };
  if (Array.isArray(v)) return v.map((x, i) => canonical(x, `${at}[${i}]`));
  if (tagOf(v) === 'Map') return { $map: [...v].map(([k, x], i) => [canonical(k, `${at}<key ${i}>`), canonical(x, `${at}<${i}>`)]) };
  if (tagOf(v) === 'Set') return { $set: [...v].map((x, i) => canonical(x, `${at}<${i}>`)) };
  if (isPlainObject(v)) {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canonical(v[k], `${at}.${k}`);
    return out;
  }
  throw new NotKeyable(`${at}: cannot key a ${typeof v === 'function' ? 'function' : tagOf(v)}`);
}

// ------------------------------------------------------------------------------------------------ dependency scan
function resolveLocal(dir, spec) {
  const base = path.resolve(dir, spec);
  for (const c of [base, base + '.js', base + '.cjs', base + '.mjs', base + '.json', path.join(base, 'index.js')]) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch {
      /* next */
    }
  }
  return null;
}

/** Node's lookup of a bare package from `dir`, WITHOUT following links (a snapshot's junctions keep their paths). */
function findPackageDir(dir, name) {
  for (let d = dir; ; d = path.dirname(d)) {
    const p = path.join(d, 'node_modules', name);
    if (fs.existsSync(path.join(p, 'package.json'))) return p;
    if (path.dirname(d) === d) return null;
  }
}

function nearestLock(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    for (const n of ['package-lock.json', 'npm-shrinkwrap.json']) if (fs.existsSync(path.join(d, n))) return path.join(d, n);
    if (path.dirname(d) === d) return null;
  }
}

const relName = (p) => (insideRepo(p) ? posix(path.relative(REPO, p)) : posix(p));

/**
 * Everything the files `roots` (and their require closure) read: { code, data, packages, locks, env, missing }.
 * Files under tools/re/cache (this module and the wrappers) are hashed as code, but their environment reads are
 * this cache's own settings and are not scanned.
 */
function scanDeps(roots, { env = process.env } = {}) {
  const code = {};
  const data = {};
  const packages = {};
  const locks = {};
  const envNames = new Set();
  const missing = new Set();
  const queue = roots.map((r) => path.resolve(r));
  const seen = new Set();
  const addPackage = (pkgDir) => {
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
      packages[pj.name || path.basename(pkgDir)] = String(pj.version);
    } catch {
      packages[path.basename(pkgDir)] = '?';
    }
    const lock = nearestLock(path.dirname(pkgDir));
    if (lock) locks[relName(lock)] = sha256(fs.readFileSync(lock));
  };
  // A file reached through require() is code (hashed, and scanned in turn); a file named by a path constant is data
  // (hashed only: the bundles are evaluated, not required, and are not scanned for requires or environment reads).
  const addPath = (p, from, viaRequire) => {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      missing.add(`${relName(p)} (from ${relName(from)})`);
      return;
    }
    if (st.isFile()) {
      if (viaRequire && /\.(c|m)?js$/.test(p) && !p.includes(`${path.sep}node_modules${path.sep}`)) queue.push(p);
      else data[relName(p)] = sha256(fs.readFileSync(p));
    } else if (st.isDirectory()) {
      const rel = path.relative(p, from);
      if (path.basename(p) === 'node_modules') {
        const lock = nearestLock(path.dirname(p));
        if (lock) locks[relName(lock)] = sha256(fs.readFileSync(lock));
      } else if (p.includes(`${path.sep}node_modules${path.sep}`) && fs.existsSync(path.join(p, 'package.json'))) addPackage(p);
      else if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        /* a root constant (ROOT, REPO): an ancestor of the file itself, not something it reads */
      } else missing.add(`${relName(p)}/ (directory, from ${relName(from)})`);
    }
  };
  /** True when the match at `index` sits on a comment line (doc headers quote require() calls). */
  const inComment = (src, index) => {
    const line = src.slice(src.lastIndexOf('\n', index) + 1, index).trimStart();
    return line.startsWith('*') || line.startsWith('//') || line.startsWith('/*');
  };
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const buf = fs.readFileSync(file);
    code[relName(file)] = sha256(buf);
    const src = buf.toString('utf8');
    const dir = path.dirname(file);
    // constants built from __dirname / other constants with literal segments (ROOT, BUNDLE, NM, JSDOM_PATH ...)
    const consts = new Map([['__dirname', dir]]);
    const segs = (s) => [...s.matchAll(/(['"])([^'"]*)\1/g)].map((m) => m[2]);
    const CALL = /path\.(join|resolve)\(\s*([A-Za-z_$][\w$]*)\s*((?:,\s*(['"])[^'"\n]*\4\s*)*)\)/g;
    for (let pass = 0; pass < 3; pass++) {
      for (const m of src.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*path\.(join|resolve)\(\s*([A-Za-z_$][\w$]*)\s*((?:,\s*(['"])[^'"\n]*\5\s*)*)\)/g)) {
        if (consts.has(m[3]) && !consts.has(m[1])) consts.set(m[1], path[m[2]](consts.get(m[3]), ...segs(m[4])));
      }
    }
    for (const m of src.matchAll(CALL)) {
      if (!consts.has(m[2])) continue;
      const p = path[m[1]](consts.get(m[2]), ...segs(m[3]));
      if (p !== dir && p !== consts.get('ROOT')) addPath(p, file, false);
    }
    for (const m of src.matchAll(/\brequire\(\s*([A-Za-z_$][\w$]*)\s*\)/g)) if (consts.has(m[1]) && m[1] !== '__dirname') addPath(consts.get(m[1]), file, true);
    for (const m of src.matchAll(/\brequire\(\s*path\.(join|resolve)\(\s*([A-Za-z_$][\w$]*)\s*((?:,\s*(['"])[^'"\n]*\4\s*)*)\)\s*\)/g)) {
      if (consts.has(m[2])) addPath(path[m[1]](consts.get(m[2]), ...segs(m[3])), file, true);
    }
    for (const m of src.matchAll(/\brequire\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
      if (inComment(src, m.index)) continue;
      const spec = m[2];
      if (spec.startsWith('node:') || builtinModules.includes(spec)) continue;
      if (spec.startsWith('.') || path.isAbsolute(spec)) {
        const r = resolveLocal(dir, spec);
        if (r) addPath(r, file, true);
        else missing.add(`${spec} (from ${relName(file)})`);
      } else {
        const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        const pkg = findPackageDir(dir, name);
        if (pkg) addPackage(pkg);
        else missing.add(`${name} (package, from ${relName(file)})`);
      }
    }
    // environment variables
    if (path.resolve(dir) === CACHE_DIR_OF_THIS_MODULE) continue;
    for (const m of src.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) envNames.add(m[1]);
    for (const m of src.matchAll(/process\.env\[\s*(['"])([^'"]+)\1\s*\]/g)) envNames.add(m[2]);
    // `const e = process.env; ... e.NAME` (upper-case names only: `e` is also every error and ban list in these files,
    // and Windows matches environment names case-insensitively, so `e.path` would put the PATH into the key)
    for (const a of src.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*process\.env\s*[;,\n]/g)) {
      for (const m of src.matchAll(new RegExp(`(?<![\\w$.])${a[1].replace(/\$/g, '\\$')}\\.([A-Z][A-Z0-9_]*)\\b`, 'g'))) envNames.add(m[1]);
    }
    if (/process\.env\[\s*[^'"\s]/.test(src)) for (const m of src.matchAll(/(['"])([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\1/g)) envNames.add(m[2]);
  }
  const names = [...envNames].filter((x) => !CACHE_SWITCH.test(x)).sort();
  const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  return { code: sortObj(code), data: sortObj(data), packages: sortObj(packages), locks: sortObj(locks), env: envValues(names, env), envNames: names, missing: [...missing].sort() };
}

/** The current values of the environment variables an oracle reads (null = unset). */
function envValues(names, env = process.env) {
  return Object.fromEntries(names.map((x) => [x, env[x] === undefined ? null : String(env[x])]));
}

// ------------------------------------------------------------------------------------------------ byte diffs
/** Changed ranges of `out` against `base` (zero-extended / cut to out.length): flat [offset, length, ...]. */
function diffSegments(out, base) {
  const ob = asBuffer(out);
  const bb = asBuffer(base);
  const n = ob.length;
  const segs = [];
  let start = -1;
  let last = -1;
  const BLOCK = 4096;
  for (let blk = 0; blk < n; blk += BLOCK) {
    const end = Math.min(n, blk + BLOCK);
    if (end <= bb.length && ob.compare(bb, blk, end, blk, end) === 0) continue;
    for (let i = blk; i < end; i++) {
      if (ob[i] === (i < bb.length ? bb[i] : 0)) continue;
      if (start >= 0 && i - last <= DIFF_GAP + 1) last = i;
      else {
        if (start >= 0) segs.push(start, last + 1 - start);
        start = i;
        last = i;
      }
    }
  }
  if (start >= 0) segs.push(start, last + 1 - start);
  return segs;
}

function segBytes(segs) {
  let n = 0;
  for (let i = 1; i < segs.length; i += 2) n += segs[i];
  return n;
}

function applySegments(base, length, segs, payload) {
  const out = new Uint8Array(length);
  out.set(base.subarray(0, Math.min(length, base.length)));
  let p = 0;
  for (let i = 0; i < segs.length; i += 2) {
    const off = segs[i];
    const len = segs[i + 1];
    if (off + len > length || p + len > payload.length) throw new Error('diff segment out of range');
    out.set(payload.subarray(p, p + len), off);
    p += len;
  }
  if (p !== payload.length) throw new Error('diff payload length mismatch');
  return out;
}

/**
 * Copy operations that rebuild `out` from moved pieces of `base` (the relinker shifts most of the ROM, so a same-offset
 * diff would store nearly everything): flat [dst, len, src, ...] sorted by dst; the bytes between copies are literals.
 * Greedy, rsync-like: `base` is indexed by a hash of every aligned K-byte block, `out` is scanned with a rolling hash;
 * the shift of the previous copy and the same offset are tried first. Any equal range is a valid copy, so a hash
 * collision or a poor choice only costs space, never correctness (the rebuilt bytes are checked by sha1 anyway).
 */
function moveOps(out, base, K = 32) {
  const ob = asBuffer(out);
  const bb = asBuffer(base);
  const n = ob.length;
  const m = bb.length;
  if (n < K || m < K) return null;
  const MINCOPY = 24;
  const CH = 4096;
  let pow = 1;
  for (let i = 1; i < K; i++) pow = Math.imul(pow, 31);
  const hashAt = (b, at) => {
    let h = 0;
    for (let i = 0; i < K; i++) h = (Math.imul(h, 31) + b[at + i]) | 0;
    return h;
  };
  const index = new Map();
  for (let q = 0; q + K <= m; q += K) {
    const h = hashAt(bb, q);
    if (!index.has(h)) index.set(h, q);
  }
  const same = (p, q) => q >= 0 && q + K <= m && ob.compare(bb, q, q + K, p, p + K) === 0;
  const copies = [];
  let litStart = 0;
  let shift = 0;
  let p = 0;
  let h = hashAt(ob, 0);
  while (p + K <= n) {
    let src = -1;
    if (same(p, p - shift)) src = p - shift;
    else if (shift !== 0 && same(p, p)) src = p;
    else {
      const q = index.get(h);
      if (q !== undefined && same(p, q)) src = q;
    }
    if (src >= 0) {
      let s = p;
      let t = src;
      while (s > litStart && t > 0 && ob[s - 1] === bb[t - 1]) {
        s--;
        t--;
      }
      let e = p + K;
      let u = src + K;
      while (e + CH <= n && u + CH <= m && ob.compare(bb, u, u + CH, e, e + CH) === 0) {
        e += CH;
        u += CH;
      }
      while (e < n && u < m && ob[e] === bb[u]) {
        e++;
        u++;
      }
      if (e - s >= MINCOPY) {
        copies.push(s, e - s, t);
        litStart = e;
        shift = s - t;
        p = e;
        if (p + K <= n) h = hashAt(ob, p);
        continue;
      }
    }
    if (p + K < n) h = (Math.imul(h - Math.imul(ob[p], pow), 31) + ob[p + K]) | 0;
    p++;
  }
  return copies;
}

function moveLiteralBytes(n, copies) {
  let covered = 0;
  for (let i = 1; i < copies.length; i += 3) covered += copies[i];
  return n - covered;
}

function applyMoves(base, length, copies, payload) {
  const out = new Uint8Array(length);
  let lp = 0;
  let d = 0;
  for (let i = 0; i < copies.length; i += 3) {
    const dst = copies[i];
    const len = copies[i + 1];
    const src = copies[i + 2];
    if (dst < d || dst + len > length || src + len > base.length) throw new Error('move out of range');
    if (dst > d) {
      out.set(payload.subarray(lp, lp + (dst - d)), d);
      lp += dst - d;
    }
    out.set(base.subarray(src, src + len), dst);
    d = dst + len;
  }
  if (d < length) {
    out.set(payload.subarray(lp, lp + (length - d)), d);
    lp += length - d;
  }
  if (lp !== payload.length) throw new Error('move payload length mismatch');
  return out;
}

// ------------------------------------------------------------------------------------------------ value encoding
/** Encodes a result for storage. Byte arrays become blobs (diffs against `bases` or earlier blobs). */
function encodeValue(value, bases) {
  const blobs = [];
  const chunks = [];
  let offset = 0;
  const arrays = [];
  const enc = (v, at) => {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
    if (v === undefined) return { $u: 1 };
    if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? v : { $n: Object.is(v, -0) ? '-0' : String(v) };
    if (isBytes(v)) {
      const u8 = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      let best = null;
      const cands = bases.map((b, i) => ({ ref: { in: i }, b })).concat(arrays.map((b, i) => ({ ref: { blob: i }, b })));
      for (const c of cands) {
        const segs = diffSegments(u8, c.b);
        const cost = segBytes(segs) + 8 * (segs.length / 2);
        if (!best || cost < best.cost) best = { enc: 'diff', ref: c.ref, segs, cost };
      }
      // moved data (the relinker shifts the ROM): copies from other offsets, tried only when the plain diff is large
      if (!best || best.cost > u8.length / 16) {
        for (const c of cands) {
          const moves = moveOps(u8, c.b);
          if (!moves) continue;
          const cost = moveLiteralBytes(u8.length, moves) + 12 * (moves.length / 3);
          if (!best || cost < best.cost) best = { enc: 'moves', ref: c.ref, moves, cost };
        }
      }
      const d = { length: u8.length, sha1: sha1(u8), buffer: Buffer.isBuffer(v) || undefined };
      let bytes;
      if (best && best.enc === 'diff' && best.cost < u8.length / 2) {
        Object.assign(d, { enc: 'diff', base: best.ref, segs: best.segs });
        const parts = [];
        for (let i = 0; i < best.segs.length; i += 2) parts.push(asBuffer(u8.subarray(best.segs[i], best.segs[i] + best.segs[i + 1])));
        bytes = Buffer.concat(parts);
      } else if (best && best.enc === 'moves' && best.cost < u8.length / 2) {
        Object.assign(d, { enc: 'moves', base: best.ref, moves: best.moves });
        const parts = [];
        let at = 0;
        for (let i = 0; i < best.moves.length; i += 3) {
          if (best.moves[i] > at) parts.push(asBuffer(u8.subarray(at, best.moves[i])));
          at = best.moves[i] + best.moves[i + 1];
        }
        if (at < u8.length) parts.push(asBuffer(u8.subarray(at)));
        bytes = Buffer.concat(parts);
      } else {
        d.enc = 'raw';
        bytes = Buffer.from(asBuffer(u8));
      }
      d.offset = offset;
      d.size = bytes.length;
      offset += bytes.length;
      chunks.push(bytes);
      blobs.push(d);
      arrays.push(u8);
      return { $blob: blobs.length - 1 };
    }
    if (ArrayBuffer.isView(v) && tagOf(v) !== 'DataView') return { $ta: tagOf(v), b64: asBuffer(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).toString('base64') };
    if (Array.isArray(v)) return v.map((x, i) => enc(x, `${at}[${i}]`));
    if (tagOf(v) === 'Map') return { $map: [...v].map(([k, x], i) => [enc(k, `${at}<key ${i}>`), enc(x, `${at}<${i}>`)]) };
    if (tagOf(v) === 'Set') return { $set: [...v].map((x, i) => enc(x, `${at}<${i}>`)) };
    if (isPlainObject(v)) {
      const keys = Object.keys(v);
      if (keys.some((k) => k.startsWith('$'))) return { $o: keys.map((k) => [k, enc(v[k], `${at}.${k}`)]) };
      const out = {};
      for (const k of keys) out[k] = enc(v[k], `${at}.${k}`);
      return out;
    }
    throw new NotStorable(`${at}: cannot store a ${typeof v === 'function' ? 'function' : tagOf(v)}`);
  };
  const json = enc(value, 'result');
  return { json, blobs, payload: Buffer.concat(chunks) };
}

/** Rebuilds the byte arrays of an entry (each checked against its sha1) and the value. */
function decodeValue(json, blobs, payload, bases) {
  const arrays = [];
  for (const d of blobs) {
    const raw = payload.subarray(d.offset, d.offset + d.size);
    let u8;
    if (d.enc === 'raw') u8 = new Uint8Array(raw);
    else if (d.enc === 'diff' || d.enc === 'moves') {
      const base = d.base.in !== undefined ? bases[d.base.in] : arrays[d.base.blob];
      if (!base) throw new Error(`entry refers to a missing diff base ${JSON.stringify(d.base)}`);
      u8 = d.enc === 'diff' ? applySegments(base, d.length, d.segs, raw) : applyMoves(base, d.length, d.moves, raw);
    } else throw new Error(`unknown blob encoding ${d.enc}`);
    if (u8.length !== d.length || sha1(u8) !== d.sha1) throw new Error('rebuilt bytes fail their sha1');
    arrays.push(u8);
  }
  const used = new Set();
  const dec = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(dec);
    if (v.$u) return undefined;
    if (v.$n !== undefined) return v.$n === '-0' ? -0 : Number(v.$n);
    if (v.$blob !== undefined) {
      const d = blobs[v.$blob];
      // a result may hold the same array twice; each place gets its own copy, like a fresh live result would
      const a = used.has(v.$blob) ? arrays[v.$blob].slice() : arrays[v.$blob];
      used.add(v.$blob);
      return d.buffer ? Buffer.from(a.buffer, a.byteOffset, a.byteLength) : a;
    }
    if (v.$ta !== undefined) {
      const b = Buffer.from(v.b64, 'base64');
      const C = globalThis[v.$ta];
      const ab = new Uint8Array(b).buffer;
      return new C(ab, 0, ab.byteLength / C.BYTES_PER_ELEMENT);
    }
    if (v.$map) return new Map(v.$map.map(([k, x]) => [dec(k), dec(x)]));
    if (v.$set) return new Set(v.$set.map(dec));
    if (v.$o) return Object.fromEntries(v.$o.map(([k, x]) => [k, dec(x)]));
    const out = {};
    for (const k of Object.keys(v)) out[k] = dec(v[k]);
    return out;
  };
  return dec(json);
}

// ------------------------------------------------------------------------------------------------ entry files
function entryPath(dir, id, key) {
  return path.join(dir, id, key.slice(0, 2), key + ENTRY_EXT);
}

function packEntry(header, payload) {
  const h = Buffer.from(JSON.stringify(header), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(h.length, 0);
  const body = zlib.deflateRawSync(Buffer.concat([len, h, payload]), { level: 6 });
  return Buffer.concat([Buffer.from(MAGIC, 'latin1'), Buffer.from(sha256(body) + '\n', 'latin1'), body]);
}

/** Parses an entry file; throws on any inconsistency (the caller turns that into a miss). */
function unpackEntry(buf) {
  const head = MAGIC.length + 65;
  if (buf.length < head || buf.toString('latin1', 0, MAGIC.length) !== MAGIC) throw new Error('bad magic');
  const want = buf.toString('latin1', MAGIC.length, MAGIC.length + 64);
  const body = buf.subarray(head);
  if (sha256(body) !== want) throw new Error('entry sha256 mismatch');
  const raw = zlib.inflateRawSync(body);
  const hl = raw.readUInt32LE(0);
  const header = JSON.parse(raw.toString('utf8', 4, 4 + hl));
  return { header, payload: raw.subarray(4 + hl) };
}

function writeAtomic(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, buf);
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* ignore */
    }
    if (!fs.existsSync(file)) throw e; // another process holds the same entry open: theirs is as good as ours
  }
}

// ------------------------------------------------------------------------------------------------ LRU cap
function walkFiles(dir) {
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
  walk(dir);
  return out;
}

/** Deletes the least recently used entries until <cache>/oracle is under the cap; drops stale temp/stat files. */
function enforceCap(cfg, now = Date.now()) {
  const files = walkFiles(cfg.dir);
  let total = 0;
  const entries = [];
  for (const f of files) {
    if (f.path.endsWith('.tmp') && now - f.mtimeMs > 3600_000) {
      try {
        fs.rmSync(f.path, { force: true });
      } catch {
        /* open elsewhere */
      }
      continue;
    }
    if (f.path.includes(`${path.sep}stats${path.sep}`) && now - f.mtimeMs > 14 * 86400_000) {
      try {
        fs.rmSync(f.path, { force: true });
      } catch {
        /* ignore */
      }
      continue;
    }
    total += f.size;
    if (f.path.endsWith(ENTRY_EXT)) entries.push(f);
  }
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let removed = 0;
  for (const f of entries) {
    if (total <= cfg.capBytes) break;
    if (now - f.mtimeMs < cfg.graceMs) break;
    try {
      fs.rmSync(f.path, { force: true });
      total -= f.size;
      removed++;
    } catch {
      /* open elsewhere */
    }
  }
  return { removed, totalBytes: total };
}

// ------------------------------------------------------------------------------------------------ comparison
/** First difference between two results (byte arrays by content), ignoring keys named in `volatile`; null if equal. */
function firstDifference(a, b, volatile = [], at = 'result') {
  if (isBytes(a) || isBytes(b)) {
    if (!isBytes(a) || !isBytes(b)) return at;
    return a.length === b.length && asBuffer(a).equals(asBuffer(b)) ? null : `${at} (bytes)`;
  }
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || tagOf(a) !== tagOf(b)) return at;
    return asBuffer(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).equals(asBuffer(new Uint8Array(b.buffer, b.byteOffset, b.byteLength))) ? null : `${at} (bytes)`;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return at;
    if (a.length !== b.length) return `${at} (length ${a.length} vs ${b.length})`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i], b[i], volatile, `${at}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (tagOf(a) === 'Map' || tagOf(b) === 'Map' || tagOf(a) === 'Set' || tagOf(b) === 'Set') {
    if (tagOf(a) !== tagOf(b)) return at;
    return firstDifference([...a], [...b], volatile, at);
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).filter((k) => !volatile.includes(k)).sort();
    const kb = Object.keys(b).filter((k) => !volatile.includes(k)).sort();
    if (ka.join('\0') !== kb.join('\0')) return `${at} (keys ${ka.join(',')} vs ${kb.join(',')})`;
    for (const k of ka) {
      const d = firstDifference(a[k], b[k], volatile, `${at}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return Object.is(a, b) ? null : `${at} (${JSON.stringify(a)} vs ${JSON.stringify(b)})`;
}

// ------------------------------------------------------------------------------------------------ statistics
const STARTED = new Date();
/** Counters of every wrapper that follows the environment (instances with an explicit root are the cache's tests). */
const registry = [];
let statsDir = null;
const newCounters = () => ({ hits: 0, misses: 0, stored: 0, refreshed: 0, bypassed: 0, uncacheable: 0, unstorable: 0, verified: 0, mismatches: 0, corrupt: 0, off: 0, liveMs: 0, hitMs: 0, savedMs: 0 });
/** Counters of this process, per oracle. */
function stats() {
  const out = {};
  for (const { id, c } of registry) {
    out[id] ??= newCounters();
    for (const k of Object.keys(c)) out[id][k] += c[k];
  }
  return out;
}
function flushStats() {
  if (!statsDir || !registry.length) return;
  try {
    fs.mkdirSync(statsDir, { recursive: true });
    const name = `${STARTED.toISOString().replace(/[:.]/g, '-')}-${process.pid}.json`;
    fs.writeFileSync(path.join(statsDir, name), JSON.stringify({ started: STARTED.toISOString(), updated: new Date().toISOString(), pid: process.pid, cwd: process.cwd(), oracles: stats() }));
  } catch {
    /* statistics only */
  }
}
// Written after every call (a small synchronous write): a vitest worker can be ended without an 'exit' event.
function noteStats(cfg) {
  statsDir = path.join(cfg.dir, 'stats');
}
process.on('exit', flushStats);

function appendLog(cfg, name, line) {
  try {
    fs.mkdirSync(cfg.dir, { recursive: true });
    fs.appendFileSync(path.join(cfg.dir, name), JSON.stringify(line) + '\n');
  } catch {
    /* log only */
  }
}

const warned = new Set();
function warn(msg) {
  if (warned.has(msg)) return;
  warned.add(msg);
  process.emitWarning(msg, { code: 'AOS_ORACLE_CACHE' });
}

/** Deterministic spot-check draw (PLAN G5): true for about `rate` of (seed, oracle, key, n). */
function selectedForVerify(seed, id, key, n, rate) {
  if (rate >= 1) return true;
  if (rate <= 0) return false;
  const h = crypto.createHash('sha256').update(`${seed}|${id}|${key}|${n}`).digest();
  return h.readUInt32BE(0) / 2 ** 32 < rate;
}

// ------------------------------------------------------------------------------------------------ the wrapper
/**
 * Wraps one oracle entry point (see the header for the spec). Returns { call, keyOf, stats, withOptions, spec }.
 */
const depsBySpec = new WeakMap();
function wrapOracle(spec, overrides = {}) {
  const id = spec.id;
  const volatile = spec.volatile || [];
  // computed once per spec and process (withOptions() instances share it)
  const depsOf = () => {
    let d = depsBySpec.get(spec);
    if (!d) depsBySpec.set(spec, (d = scanDeps(spec.roots || [])));
    return d;
  };
  const occurrences = new Map();
  let writtenSinceCap = Infinity; // enforce once at the first store of the process
  const local = newCounters();
  const envDriven = !overrides.root;
  if (envDriven) registry.push({ id, c: local });
  const counters = () => local;

  function keyOf(...args) {
    const p = spec.prepare(...args);
    if (!p || p.bypass) return { bypass: (p && p.bypass) || 'not cacheable' };
    let request;
    try {
      request = canonical(p.request);
    } catch (e) {
      if (e instanceof NotKeyable) return { bypass: e.message };
      throw e;
    }
    // files are hashed once per process; the environment is read at every call
    const { envNames, ...files } = depsOf();
    const deps = { ...files, env: envValues(envNames, overrides.env || process.env) };
    const material = { schema: ORACLE_CACHE_SCHEMA, oracle: id, node: process.versions.node.split('.')[0], deps, request };
    return { key: sha256(JSON.stringify(material)), material, bases: p.bases || (() => []) };
  }

  /** Reads an entry: { value } on a valid hit, null on a miss (a corrupt entry is deleted and warned about). */
  function readEntry(cfg, k) {
    const file = entryPath(cfg.dir, id, k.key);
    let buf;
    try {
      buf = fs.readFileSync(file);
    } catch {
      return null;
    }
    try {
      const { header, payload } = unpackEntry(buf);
      if (header.schema !== ORACLE_CACHE_SCHEMA || header.oracle !== id || header.key !== k.key) throw new Error('header does not match the key');
      const value = decodeValue(header.value, header.blobs, payload, k.bases());
      try {
        const t = new Date();
        fs.utimesSync(file, t, t); // least recently used order
      } catch {
        /* read-only or open elsewhere */
      }
      return { value, outcome: header.outcome, liveMs: header.liveMs || 0, file };
    } catch (e) {
      counters(id).corrupt++;
      warn(`oracle cache: ${file} is unusable (${e.message}); treated as a miss and removed`);
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* ignore */
      }
      return null;
    }
  }

  function store(cfg, k, outcome, value, liveMs) {
    const c = counters(id);
    let enc;
    try {
      enc = encodeValue(value, k.bases());
    } catch (e) {
      if (!(e instanceof NotStorable)) throw e;
      c.unstorable++;
      warn(`oracle cache: ${id} result not stored (${e.message})`);
      return;
    }
    const header = { schema: ORACLE_CACHE_SCHEMA, oracle: id, key: k.key, created: new Date().toISOString(), liveMs, outcome, material: k.material, value: enc.json, blobs: enc.blobs };
    const buf = packEntry(header, enc.payload);
    try {
      writeAtomic(entryPath(cfg.dir, id, k.key), buf);
      c.stored++;
    } catch (e) {
      warn(`oracle cache: could not write an entry (${e.message})`);
      return;
    }
    writtenSinceCap += buf.length;
    if (writtenSinceCap > 64 * 2 ** 20) {
      writtenSinceCap = 0;
      try {
        enforceCap(cfg);
      } catch {
        /* best effort */
      }
    }
  }

  /** The cacheable image of a live outcome, or null when it must not be cached. */
  function outcomeOf(r) {
    if (r.ok) return { outcome: 'ok', value: r.value };
    const v = spec.fromError ? spec.fromError(r.error) : null;
    return v == null ? null : { outcome: 'error', value: v };
  }
  const deliver = (r) => {
    if (r.ok) return r.value;
    throw r.error;
  };
  const fromCached = (h) => (h.outcome === 'error' ? { ok: false, error: spec.toError(h.value) } : { ok: true, value: h.value });

  function compare(cfg, k, hit, live, n, reason, ms) {
    const c = counters(id);
    const img = outcomeOf(live);
    if (!live.ok && !img) throw live.error; // a live failure that is no outcome (timeout ...): exactly what a live run gives
    let diff;
    if (!img) diff = 'live outcome not cacheable';
    else if (img.outcome !== hit.outcome) diff = `outcome ${hit.outcome} (cached) vs ${img.outcome} (live)`;
    else diff = firstDifference(hit.value, img.value, volatile);
    appendLog(cfg, 'verify.jsonl', { time: new Date().toISOString(), oracle: id, key: k.key, reason, seed: cfg.seed, rate: cfg.rate, n, result: diff ? 'MISMATCH' : 'match', diff: diff || undefined, liveMs: ms, pid: process.pid });
    if (!diff) {
      c.verified++;
      return;
    }
    c.mismatches++;
    const qdir = path.join(cfg.root, 'oracle-mismatch', id, `${k.key}-${Date.now()}`);
    try {
      fs.mkdirSync(qdir, { recursive: true });
      fs.copyFileSync(hit.file, path.join(qdir, 'cached' + ENTRY_EXT));
      if (img) {
        const enc = encodeValue(img.value, k.bases());
        fs.writeFileSync(path.join(qdir, 'live' + ENTRY_EXT), packEntry({ schema: ORACLE_CACHE_SCHEMA, oracle: id, key: k.key, created: new Date().toISOString(), outcome: img.outcome, material: k.material, value: enc.json, blobs: enc.blobs }, enc.payload));
      }
      fs.writeFileSync(path.join(qdir, 'README.txt'), `oracle ${id}\nkey ${k.key}\nfirst difference: ${diff}\n`);
      fs.rmSync(hit.file, { force: true });
    } catch {
      /* evidence is best effort; the failure below is not */
    }
    throw new OracleCacheMismatchError(`oracle cache: the cached result of ${id} differs from a live run at ${diff} (key ${k.key.slice(0, 16)}; both kept in ${qdir}; entry removed)`, { key: k.key, oracle: id, difference: diff, evidence: qdir });
  }

  function plan(cfg, args) {
    const c = counters(id);
    if (cfg.mode === 'off') {
      c.off++;
      return { live: true };
    }
    if (cfg.note) warn(cfg.note);
    if (envDriven) noteStats(cfg);
    const k = keyOf(...args);
    if (k.bypass) {
      c.bypassed++;
      return { live: true };
    }
    // The diff bases are copied before the live run, as they were when the key was computed: an oracle that wrote into
    // its input would otherwise leave an entry that can only fail its sha1 check later.
    const frozen = () => {
      const b = k.bases().map((x) => x.slice());
      return { ...k, bases: () => b };
    };
    if (cfg.mode === 'refresh') return { live: true, k: frozen(), store: true, refresh: true };
    const t0 = Date.now();
    const hit = readEntry(cfg, k);
    if (!hit) return { live: true, k: frozen(), store: true };
    const n = (occurrences.get(k.key) || 0) + 1;
    occurrences.set(k.key, n);
    const verify = cfg.mode === 'verify' ? 'verify mode' : selectedForVerify(cfg.seed, id, k.key, n, cfg.rate) ? `sample ${cfg.rate}` : null;
    c.hits++;
    c.hitMs += Date.now() - t0;
    c.savedMs += hit.liveMs;
    return { hit, k, verify, n };
  }

  function after(cfg, p, live, ms) {
    const c = counters(id);
    if (p.hit) {
      compare(cfg, p.k, p.hit, live, p.n, p.verify, ms);
      return deliver(live);
    }
    c.liveMs += ms;
    if (p.store) {
      c.misses += p.refresh ? 0 : 1;
      c.refreshed += p.refresh ? 1 : 0;
      const img = outcomeOf(live);
      if (img) store(cfg, p.k, img.outcome, img.value, ms);
      else c.uncacheable++;
    }
    return deliver(live);
  }

  function callSync(...args) {
    const cfg = resolveConfig(overrides);
    const p = plan(cfg, args);
    try {
      if (p.hit && !p.verify) return deliver(fromCached(p.hit));
      const t0 = Date.now();
      let live;
      try {
        live = { ok: true, value: spec.live(...args) };
      } catch (error) {
        live = { ok: false, error };
      }
      return after(cfg, p, live, Date.now() - t0);
    } finally {
      if (envDriven && cfg.mode !== 'off') flushStats();
    }
  }

  async function callAsync(...args) {
    const cfg = resolveConfig(overrides);
    const p = plan(cfg, args);
    try {
      if (p.hit && !p.verify) return deliver(fromCached(p.hit));
      const t0 = Date.now();
      let live;
      try {
        live = { ok: true, value: await spec.live(...args) };
      } catch (error) {
        live = { ok: false, error };
      }
      return after(cfg, p, live, Date.now() - t0);
    } finally {
      if (envDriven && cfg.mode !== 'off') flushStats();
    }
  }

  return {
    id,
    spec,
    call: spec.async === false ? callSync : callAsync,
    keyOf,
    deps: depsOf,
    stats: () => ({ ...counters(id) }),
    config: () => resolveConfig(overrides),
    withOptions: (o) => wrapOracle(spec, { ...overrides, ...o }),
  };
}

// ------------------------------------------------------------------------------------------------ CLI
function cli(argv) {
  const cfg = resolveConfig();
  const mib = (b) => `${(b / 2 ** 20).toFixed(1)} MiB`;
  if (argv.includes('--clear')) {
    fs.rmSync(cfg.dir, { recursive: true, force: true, maxRetries: 3 });
    fs.rmSync(path.join(cfg.root, 'oracle-mismatch'), { recursive: true, force: true, maxRetries: 3 });
    console.log(`cleared ${cfg.dir}`);
    return 0;
  }
  if (argv.includes('--enforce')) {
    const r = enforceCap(cfg);
    console.log(`oracle cache cap ${mib(cfg.capBytes)}: removed ${r.removed} entr${r.removed === 1 ? 'y' : 'ies'}; now ${mib(r.totalBytes)}`);
    return 0;
  }
  if (argv.includes('--stats')) {
    const i = argv.indexOf('--since');
    const since = i >= 0 ? Date.parse(argv[i + 1]) : 0;
    const sum = {};
    let procs = 0;
    for (const f of walkFiles(path.join(cfg.dir, 'stats'))) {
      try {
        const j = JSON.parse(fs.readFileSync(f.path, 'utf8'));
        if (Date.parse(j.updated) < since) continue;
        procs++;
        for (const [id, s] of Object.entries(j.oracles)) {
          sum[id] ??= {};
          for (const [k, v] of Object.entries(s)) sum[id][k] = (sum[id][k] || 0) + v;
        }
      } catch {
        /* skip */
      }
    }
    const tot = { hits: 0, misses: 0, verified: 0, mismatches: 0, corrupt: 0, bypassed: 0, savedMs: 0 };
    for (const s of Object.values(sum)) for (const k of Object.keys(tot)) tot[k] += s[k] || 0;
    console.log(`oracle ${tot.hits} hit / ${tot.misses} miss / ${tot.verified} verified / ${tot.mismatches} mismatch / ${tot.corrupt} corrupt / ${tot.bypassed} live by design; about ${(tot.savedMs / 1000).toFixed(0)} s of original-tool time saved (${procs} process(es)${since ? ` since ${argv[i + 1]}` : ''})`);
    for (const [id, s] of Object.entries(sum)) console.log(`  ${id.padEnd(28)} ${JSON.stringify(s)}`);
    return 0;
  }
  if (argv.includes('--verify-log')) {
    try {
      process.stdout.write(fs.readFileSync(path.join(cfg.dir, 'verify.jsonl'), 'utf8'));
    } catch {
      console.log('(no verifications logged yet)');
    }
    return 0;
  }
  const files = walkFiles(cfg.dir).filter((f) => f.path.endsWith(ENTRY_EXT));
  const by = {};
  for (const f of files) {
    const id = path.relative(cfg.dir, f.path).split(path.sep)[0];
    by[id] ??= { n: 0, bytes: 0 };
    by[id].n++;
    by[id].bytes += f.size;
  }
  console.log(`oracle cache ${cfg.dir} (mode ${cfg.mode}, spot-check rate ${cfg.rate}, seed ${cfg.seed}, cap ${mib(cfg.capBytes)})`);
  for (const [id, v] of Object.entries(by)) console.log(`  ${id.padEnd(28)} ${String(v.n).padStart(5)} entries ${mib(v.bytes).padStart(10)}`);
  if (!files.length) console.log('  (empty)');
  console.log('options: --stats [--since <ISO time>]  --verify-log  --enforce  --clear');
  return 0;
}

module.exports = {
  ORACLE_CACHE_SCHEMA,
  REPO,
  cacheRootDir,
  wrapOracle,
  cacheMode,
  verifyRate,
  verifySeed,
  resolveConfig,
  canonical,
  scanDeps,
  diffSegments,
  applySegments,
  moveOps,
  applyMoves,
  encodeValue,
  decodeValue,
  packEntry,
  unpackEntry,
  entryPath,
  enforceCap,
  firstDifference,
  selectedForVerify,
  stats,
  flushStats,
  NotKeyable,
  NotStorable,
  OracleCacheMismatchError,
};

if (require.main === module) process.exit(cli(process.argv.slice(2)));
