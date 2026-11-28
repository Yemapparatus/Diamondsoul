// Test helper: memoize the Fuse stage inside ONE test file (docs/speedup/PLAN.md rank 5; an in-process memo, nothing
// is stored on disk).
//
// For files whose subject is a later stage (DiamondSoul, palette merge, ...) and that call generateCombined() again
// and again on the same few Fuse requests. Fuse is deterministic in its request, every argument is in the key, and
// every call - the first one included - returns a deep copy, so callers may write into the bytes they get. The Fuse
// stage itself is proven by fuse, e2e and pipeline, which never use this helper.
//
//   const fuse = memoFuse(await createFuseEngine({ bundleText }));
//
// Key: sha256 of a canonical JSON of the whole generate() request: the ROM as length + sha1, the settings (seed and
// every option, sorted; an option present as `undefined` differs from an absent one, as it does for Fuse), the user
// patches with each file's name, length and sha1. A request that cannot be put into a key (a function, a class
// instance) bypasses the memo. Failures are never memoized.
//
// Modes: AOS_FUSE_MEMO=use (default) | verify (every hit is also run live and must be identical, else the call throws)
// | off (memoFuse returns the engine itself: exactly the unmemoized behaviour). AOS_CACHE=off and AOS_REFERENCE=1 also
// turn it off. AOS_FUSE_MEMO_MAX bounds the entries kept (default 24, least recently used dropped; ~8 MiB each).

import crypto from 'node:crypto';
import fs from 'node:fs';
import type { FuseEngine, FuseGenerateRequest, FuseGenerateResult } from '../../src/engines/types';

export type MemoMode = 'use' | 'verify' | 'off';

export interface MemoFuseStats {
  hits: number;
  misses: number;
  /** Hits that were also run live and compared (verify mode). */
  verified: number;
  /** Requests that could not be keyed (run live). */
  bypassed: number;
  evicted: number;
}

const stats: MemoFuseStats = { hits: 0, misses: 0, verified: 0, bypassed: 0, evicted: 0 };
/** Totals over every memoFuse engine of this module instance (one test file). */
export function memoFuseStats(): MemoFuseStats {
  return { ...stats };
}

// AOS_MEMO_STATS=<file>: each test file appends one JSON line with its counters after its last test.
const statsSources = new Map<string, () => object>([['fuse', memoFuseStats]]);
export function reportMemoStats(name: string, get: () => object): void {
  statsSources.set(name, get);
}
if (process.env.AOS_MEMO_STATS) {
  const out = process.env.AOS_MEMO_STATS;
  // loaded only here, so the helper also works outside vitest (benchmarks, scripts)
  const { afterAll } = await import('vitest');
  afterAll((suite) => {
    const file = (suite as { filepath?: string }).filepath ?? '?';
    const line: Record<string, unknown> = { file: file.replace(/^.*[\\/]tests[\\/]/, 'tests/') };
    for (const [k, get] of statsSources) line[k] = get();
    try {
      fs.appendFileSync(out, JSON.stringify(line) + '\n');
    } catch {
      /* statistics only */
    }
  });
}

/** The mode the environment asks for (`name` = the helper's own variable). */
export function memoMode(name: string, env: NodeJS.ProcessEnv = process.env): MemoMode {
  if (env.AOS_REFERENCE === '1' || (env.AOS_CACHE ?? '').toLowerCase() === 'off') return 'off';
  const m = (env[name] ?? 'use').toLowerCase();
  if (m === 'off' || m === '0' || m === 'false') return 'off';
  if (m === 'verify') return 'verify';
  return 'use';
}

class NotKeyable extends Error {}

const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');

/** Canonical, JSON-safe image of a request value; throws NotKeyable for anything it cannot represent faithfully. */
export function canonical(v: unknown): unknown {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (v === undefined) return { $undefined: true };
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? v : { $number: Object.is(v, -0) ? '-0' : String(v) };
  if (typeof v === 'bigint') return { $bigint: v.toString() };
  if (ArrayBuffer.isView(v)) {
    const u8 = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return { $bytes: v.constructor.name, length: u8.length, sha1: sha1(u8) };
  }
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v === 'object') {
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) throw new NotKeyable(`not a plain object: ${proto?.constructor?.name}`);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) out[k] = canonical((v as Record<string, unknown>)[k]);
    return out;
  }
  throw new NotKeyable(`cannot key a ${typeof v}`);
}

export function requestKey(req: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(canonical(req))).digest('hex');
}

/** Deep copy: typed arrays copied, arrays and plain objects rebuilt, everything else shared (immutable). */
export function deepCopy<T>(v: T): T {
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return (v as unknown as Uint8Array).slice() as unknown as T;
  if (Array.isArray(v)) return v.map(deepCopy) as unknown as T;
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = deepCopy(x);
    return out as T;
  }
  return v;
}

/** Deep equality for results (typed arrays by bytes). Returns the first differing path, or null. */
export function firstDifference(a: unknown, b: unknown, at = 'result'): string | null {
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b)) return at;
    const x = Buffer.from(a.buffer, a.byteOffset, a.byteLength);
    const y = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
    return x.equals(y) ? null : `${at} (bytes)`;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return `${at} (length)`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i], b[i], `${at}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.join('\0') !== kb.join('\0')) return `${at} (keys)`;
    for (const k of ka) {
      const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return Object.is(a, b) ? null : at;
}

/**
 * The engine with a memoized generate(); every other member is the engine's own. In mode `off` the engine itself is
 * returned.
 */
export function memoFuse<E extends FuseEngine>(inner: E, mode: MemoMode = memoMode('AOS_FUSE_MEMO')): E {
  if (mode === 'off') return inner;
  const max = Math.max(1, Number(process.env.AOS_FUSE_MEMO_MAX) || 24);
  const memo = new Map<string, Promise<FuseGenerateResult>>();

  async function generate(req: FuseGenerateRequest): Promise<FuseGenerateResult> {
    let key: string;
    try {
      key = requestKey(req);
    } catch (e) {
      if (!(e instanceof NotKeyable)) throw e;
      stats.bypassed++;
      return inner.generate(req);
    }
    let p = memo.get(key);
    if (p) {
      stats.hits++;
      memo.delete(key); // least recently used order
      memo.set(key, p);
      const res = deepCopy(await p);
      if (mode === 'verify') {
        const live = await inner.generate(req);
        const d = firstDifference(res, live);
        if (d) throw new Error(`memoFuse verify: the memoized Fuse result differs from a live run at ${d} (seed ${String(req.settings?.seed)})`);
        stats.verified++;
      }
      return res;
    }
    stats.misses++;
    p = inner.generate(req);
    memo.set(key, p);
    while (memo.size > max) {
      memo.delete(memo.keys().next().value!);
      stats.evicted++;
    }
    try {
      return deepCopy(await p);
    } catch (e) {
      if (memo.get(key) === p) memo.delete(key); // never memoize a failure
      throw e;
    }
  }

  return new Proxy(inner, {
    get(target, prop) {
      if (prop === 'generate') return generate;
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}
