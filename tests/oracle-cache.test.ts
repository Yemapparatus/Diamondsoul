// The cache of the original tools' outputs (tools/re/cache/oracle-cache.cjs; docs/speedup/PLAN.md rank 13, guardrails
// G3-G5; docs/re/oracle-cache.md). Without a ROM: round trips, the byte encodings, corruption (always a miss, never a
// pass), key sensitivity (every input of a call changes the key, including the oracle's code, data, packages and
// environment), the calls that are never cached, the modes and the spot check. With AOS_ROM: for a sample of real
// oracle calls, the result served from the cache is identical to the live result.
//
// Every test uses its own cache directory in the system temp folder (deleted afterwards) and explicit modes, so this
// file tests the mechanism the same way in a reference run (AOS_REFERENCE=1 turns only the default instances off).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cacheRoot } from '../tools/lib/cache-root.mjs';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OC = require('../tools/re/cache/oracle-cache.cjs') as Any;
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH) && fs.existsSync(path.join(ROOT, 'research/fuse'));

const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
let TMP = '';
let n = 0;
/** A fresh cache directory (outside the project). */
const freshRoot = () => path.join(TMP, `root-${++n}`);
const entries = (root: string) => {
  const out: string[] = [];
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.aosc')) out.push(p);
    }
  };
  walk(path.join(root, 'oracle'));
  return out;
};

beforeAll(() => {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-oracle-cache-test-'));
});
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 });
});

/** A fixture "oracle" on disk (its code, a helper, a data file, a package, a lock file) for the dependency scan. */
function fixture(): string {
  const dir = path.join(TMP, `fx-${++n}`);
  fs.mkdirSync(path.join(dir, 're', 'node_modules', 'fakepkg'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 're', 'oracle.cjs'),
    [
      "'use strict';",
      "const fs = require('fs');",
      "const path = require('path');",
      "const helper = require('./helper.cjs');",
      "const pkg = require('fakepkg');",
      "const ROOT = path.resolve(__dirname, '..');",
      "const TABLE = path.join(ROOT, 'data', 'table.bin');",
      'const quiet = process.env.AOS_FAKE_CACHE; // a cache switch: never part of a key',
      'function run(o) { const mode = process.env.FAKE_ORACLE_MODE || "a"; return helper(fs.readFileSync(TABLE), o, mode, pkg, quiet); }',
      'module.exports = { run };',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(path.join(dir, 're', 'helper.cjs'), "'use strict';\nconst e = process.env;\nmodule.exports = (t, o, m) => [t.length, o, m, e.FAKE_HELPER_LEVEL];\n");
  fs.writeFileSync(path.join(dir, 'data', 'table.bin'), Buffer.from([1, 2, 3, 4]));
  fs.writeFileSync(path.join(dir, 're', 'node_modules', 'fakepkg', 'package.json'), JSON.stringify({ name: 'fakepkg', version: '1.0.0', main: 'index.js' }));
  fs.writeFileSync(path.join(dir, 're', 'node_modules', 'fakepkg', 'index.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(dir, 're', 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/fakepkg': { version: '1.0.0' } } }));
  return dir;
}

/** A deterministic stand-in oracle: output = input with a few bytes changed and a tail appended. */
function fakeOracle(opts: { drift?: boolean; fail?: 'page' | 'timeout'; sync?: boolean } = {}) {
  let calls = 0;
  const run = (o: Any) => {
    calls++;
    if (opts.fail === 'page') throw Object.assign(new Error('randomizer threw: X'), { code: 'GENERATION_FAILED', report: { console: ['a', 'b'], error: { name: 'X', stack: `at ${Math.random()}` } } });
    if (opts.fail === 'timeout') throw Object.assign(new Error('timed out'), { code: 'TIMEOUT' });
    const out = new Uint8Array(o.rom.length + 300);
    out.set(o.rom);
    for (let i = 0; i < o.rom.length; i += 977) out[i] ^= (o.seed ?? 1) & 255;
    for (let i = 0; i < 300; i++) out[o.rom.length + i] = (i * 7) & 255;
    if (opts.drift) out[5] = calls;
    return { rom: out, filename: `out_${o.seed}.gba`, spoiler: undefined, log: { lines: ['x', `seed ${o.seed}`], timings: { ms: Math.random() }, empty: [], neg: -0, map: new Map([[1, 'a']]) } };
  };
  const spec = (root: string, mode: string, extra: Any = {}) =>
    OC.wrapOracle(
      {
        id: 'test.fake',
        roots: [path.join(ROOT, 'tools/re/cache/oracle-cache.cjs')],
        async: !opts.sync,
        live: opts.sync ? run : async (o: Any) => run(o),
        prepare: (o: Any) => (o && o.rom instanceof Uint8Array ? { request: o, bases: () => [o.rom] } : { bypass: 'no rom' }),
        fromError: (e: Any) => (e && e.code === 'GENERATION_FAILED' ? { code: e.code, message: e.message, report: e.report } : null),
        toError: (v: Any) => Object.assign(new Error(v.message), { code: v.code, report: v.report }),
        volatile: ['timings', 'stack'],
      },
      { root, mode, rate: 0, ...extra },
    );
  return { spec, calls: () => calls };
}

const romOf = (len = 4096, seed = 1) => {
  const b = new Uint8Array(len);
  let x = seed;
  for (let i = 0; i < len; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    b[i] = x >>> 24;
  }
  return b;
};

describe('oracle cache: storage (no ROM)', () => {
  it('a miss runs live and stores; a hit returns the same result without running the oracle, as a fresh copy', async () => {
    const f = fakeOracle();
    const root = freshRoot();
    const c = f.spec(root, 'use');
    const req = { rom: romOf(), seed: 5, opts: { a: [1, 2], b: 'x' } };
    const live = await c.call(req);
    expect(f.calls()).toBe(1);
    expect(entries(root)).toHaveLength(1);
    const hit = await c.call(req);
    expect(f.calls()).toBe(1);
    expect(OC.firstDifference(hit, live, ['timings'])).toBeNull();
    expect(sha1(hit.rom)).toBe(sha1(live.rom));
    expect('spoiler' in hit && hit.spoiler === undefined).toBe(true);
    expect(Object.is(hit.log.neg, -0)).toBe(true);
    expect(hit.log.map).toBeInstanceOf(Map);
    hit.rom[0] ^= 0xff; // the caller may write into what it gets
    const again = await c.call(req);
    expect(sha1(again.rom)).toBe(sha1(live.rom));
    expect(c.stats()).toMatchObject({ hits: 2, misses: 1, stored: 1, corrupt: 0 });
  });

  it('byte arrays are stored as same-offset diffs, moved copies or raw bytes, and rebuild exactly', () => {
    const base = romOf(1 << 16, 3);
    const few = base.slice();
    for (let i = 100; i < base.length; i += 3001) few[i] ^= 0x55;
    const moved = new Uint8Array(base.length + 1000);
    moved.set(base.subarray(0, 20000));
    moved.set(romOf(1000, 9), 20000); // inserted bytes shift the rest
    moved.set(base.subarray(20000), 21000);
    const random = romOf(1 << 16, 77);
    const value = { few, moved, random, again: few, buf: Buffer.from([1, 2, 3]), nested: { $odd: 1, list: [undefined, NaN, Infinity, -0, 2n.toString()] }, set: new Set(['a']), i8: new Int8Array([-1, 2]) };
    const enc = OC.encodeValue(value, [base]);
    const kinds = enc.blobs.map((b: Any) => b.enc);
    expect(kinds.slice(0, 3)).toEqual(['diff', 'moves', 'raw']);
    expect(enc.blobs[3].enc).toBe('diff'); // the same array twice: a diff of the first copy
    expect(enc.payload.length).toBeLessThan(few.length / 4 + 2000 + random.length + 4000);
    const back = OC.decodeValue(enc.json, enc.blobs, enc.payload, [base]);
    expect(OC.firstDifference(back, value)).toBeNull();
    expect(back.again).not.toBe(back.few); // each place gets its own array
    expect(Buffer.isBuffer(back.buf)).toBe(true);
    expect(Object.keys(back.nested)).toEqual(['$odd', 'list']);
    expect(back.i8).toBeInstanceOf(Int8Array);
  });

  it('a corrupt, truncated, tampered or misplaced entry is a miss (with a warning), never a pass', async () => {
    const warnings: string[] = [];
    const onWarn = (w: Error) => warnings.push(w.message);
    process.on('warning', onWarn);
    try {
      const req = { rom: romOf(), seed: 9 };
      const breakers: Array<[string, (file: string, key: string, root: string) => void | Promise<void>]> = [
        ['a flipped byte', (file) => {
          const b = fs.readFileSync(file);
          b[b.length - 5] ^= 1;
          fs.writeFileSync(file, b);
        }],
        ['a truncated file', (file) => fs.writeFileSync(file, fs.readFileSync(file).subarray(0, 50))],
        ['rebuilt bytes that fail their sha1 (file checksum recomputed)', (file) => {
          const { header, payload } = OC.unpackEntry(fs.readFileSync(file));
          const p = Buffer.from(payload);
          p[0] ^= 1;
          fs.writeFileSync(file, OC.packEntry(header, p));
        }],
        ['a value edited inside a valid file', (file) => {
          const { header, payload } = OC.unpackEntry(fs.readFileSync(file));
          header.blobs[0].sha1 = '0'.repeat(40);
          fs.writeFileSync(file, OC.packEntry(header, payload));
        }],
        ['the entry of another key under this key', (file, _key, root) => {
          const other = { rom: romOf(), seed: 10 };
          const f2 = fakeOracle();
          const c2 = f2.spec(root, 'use');
          return c2.call(other).then(() => {
            const k2 = c2.keyOf(other).key;
            fs.copyFileSync(OC.entryPath(path.join(root, 'oracle'), 'test.fake', k2), file);
          });
        }],
      ];
      for (const [label, breakIt] of breakers) {
        const f = fakeOracle();
        const root = freshRoot();
        const c = f.spec(root, 'use');
        const live = await c.call(req);
        const key = c.keyOf(req).key;
        const file = OC.entryPath(path.join(root, 'oracle'), 'test.fake', key);
        expect(fs.existsSync(file), label).toBe(true);
        await breakIt(file, key, root);
        const before = warnings.length;
        const r = await c.call(req);
        expect(f.calls(), `${label}: ran live`).toBe(2);
        expect(sha1(r.rom), label).toBe(sha1(live.rom));
        expect(c.stats().corrupt, label).toBe(1);
        await new Promise((res) => setImmediate(res)); // warnings are emitted on the next tick
        expect(warnings.slice(before).some((w) => w.includes('unusable')), `${label}: warned`).toBe(true);
        // the bad entry was replaced by the live result: the next call is a valid hit
        await c.call(req);
        expect(f.calls(), `${label}: replaced`).toBe(2);
      }
    } finally {
      process.off('warning', onWarn);
    }
  });

  it('the size cap evicts the least recently used entries; a hit refreshes its entry', async () => {
    const f = fakeOracle();
    const root = freshRoot();
    const c = f.spec(root, 'use');
    for (let s = 0; s < 6; s++) await c.call({ rom: romOf(), seed: s });
    const files = entries(root);
    expect(files).toHaveLength(6);
    const old = Date.now() / 1000 - 3600;
    for (const [i, p] of files.entries()) fs.utimesSync(p, old + i, old + i);
    await c.call({ rom: romOf(), seed: 0 }); // a hit: touched
    const total = (d: string): number =>
      fs.readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? total(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
    const cfg = { ...c.config(), capBytes: total(path.join(root, 'oracle')) - 1, graceMs: 60_000 };
    const r = OC.enforceCap(cfg);
    expect(r.removed).toBe(1);
    const k0 = c.keyOf({ rom: romOf(), seed: 0 }).key;
    expect(fs.existsSync(OC.entryPath(path.join(root, 'oracle'), 'test.fake', k0)), 'the touched entry stays').toBe(true);
  });

  it('refuses a cache directory inside the project', () => {
    const cfg = OC.resolveConfig({ root: path.join(ROOT, 'node_modules', '.cache', 'x'), mode: 'use' });
    expect(cfg.mode).toBe('off');
    expect(cfg.note).toContain('inside the project');
    // its default root is tools/lib/cache-root.mjs's, for every way of choosing it
    for (const e of [{}, { AOS_CACHE_DIR: path.join(os.tmpdir(), 'x') }, { LOCALAPPDATA: path.join(os.tmpdir(), 'L') }, { XDG_CACHE_HOME: '/x/cache', HOME: '/home/x' }, { XDG_CACHE_HOME: 'relative', HOME: '/home/x' }, { HOME: '/home/x' }]) {
      expect(OC.cacheRootDir(e)).toBe(cacheRoot(e));
    }
  });
});

describe('oracle cache: keys (G3, no ROM)', () => {
  it('every request field changes the key; equal requests built differently do not', async () => {
    const f = fakeOracle();
    const c = f.spec(freshRoot(), 'use');
    const rom = romOf();
    const base = { rom, seed: 5, preset: 'A', patches: [{ name: 'a.ips', data: new Uint8Array([1, 2]), when: 'before' }], opts: { x: 1, y: [1, 2] } };
    const k = (o: Any) => c.keyOf(o).key;
    const flipped = rom.slice();
    flipped[4000] ^= 1;
    const variants = [
      { ...base, rom: flipped },
      { ...base, rom: romOf(4097) },
      { ...base, seed: 6 },
      { ...base, seed: '5' },
      { ...base, preset: 'B' },
      { ...base, preset: undefined },
      { ...base, extra: false },
      { ...base, patches: [{ ...base.patches[0], name: 'b.ips' }] },
      { ...base, patches: [{ ...base.patches[0], data: new Uint8Array([1, 3]) }] },
      { ...base, patches: [{ ...base.patches[0], when: 'after' }] },
      { ...base, patches: [] },
      { ...base, opts: { x: 2, y: [1, 2] } },
      { ...base, opts: { x: 1, y: [2, 1] } },
    ];
    const keys = new Set([k(base), ...variants.map(k)]);
    expect(keys.size).toBe(variants.length + 1);
    // same content, other objects and key order: same key
    expect(k({ opts: { y: [1, 2], x: 1 }, patches: [{ when: 'before', data: Uint8Array.from([1, 2]), name: 'a.ips' }], preset: 'A', seed: 5, rom: rom.slice() })).toBe(k(base));
    // a callback cannot be keyed: the call runs live and nothing is stored
    expect(c.keyOf({ ...base, onConsole: () => {} }).bypass).toContain('function');
  });

  it("the oracle's code, required helpers, data files, packages, lock file and environment are in the key", () => {
    const fx = fixture();
    const oracleFile = path.join(fx, 're', 'oracle.cjs');
    const keyNow = (env: Record<string, string | undefined> = {}) => {
      const saved = Object.fromEntries(Object.keys(env).map((k2) => [k2, process.env[k2]]));
      Object.assign(process.env, env);
      for (const [k2, v] of Object.entries(env)) if (v === undefined) delete process.env[k2];
      try {
        const c = OC.wrapOracle({ id: 'test.fx', roots: [oracleFile], live: async () => 0, prepare: (o: Any) => ({ request: o }) }, { root: freshRoot(), mode: 'use' });
        return c.keyOf({ a: 1 });
      } finally {
        for (const [k2, v] of Object.entries(saved)) {
          if (v === undefined) delete process.env[k2];
          else process.env[k2] = v;
        }
      }
    };
    const first = keyNow();
    const deps = first.material.deps;
    expect(Object.keys(deps.code).sort()).toEqual([oracleFile, path.join(fx, 're', 'helper.cjs')].map((p) => p.split(path.sep).join('/')).sort());
    expect(Object.keys(deps.data)).toEqual([path.join(fx, 'data', 'table.bin').split(path.sep).join('/')]);
    expect(deps.packages).toEqual({ fakepkg: '1.0.0' });
    expect(Object.keys(deps.locks)).toHaveLength(1);
    expect(Object.keys(deps.env).sort()).toEqual(['FAKE_HELPER_LEVEL', 'FAKE_ORACLE_MODE']);
    expect(deps.missing).toEqual([]);
    expect(first.material.schema).toBe(OC.ORACLE_CACHE_SCHEMA);
    expect(first.material.node).toBe(process.versions.node.split('.')[0]);
    expect(keyNow().key, 'stable').toBe(first.key);

    const changes: Array<[string, () => void, () => void]> = [];
    const edit = (rel: string, f: (s: Buffer) => Buffer) => {
      const p = path.join(fx, rel);
      const orig = fs.readFileSync(p);
      return [() => fs.writeFileSync(p, f(orig)), () => fs.writeFileSync(p, orig)] as const;
    };
    changes.push(['whitespace in the oracle', ...edit('re/oracle.cjs', (s) => Buffer.concat([s, Buffer.from(' ')]))]);
    changes.push(['a required helper', ...edit('re/helper.cjs', (s) => Buffer.from(s.toString().replace('t.length', 't.length + 0')))]);
    changes.push(['a data file it reads', ...edit('data/table.bin', () => Buffer.from([1, 2, 3, 5]))]);
    changes.push(['the package version', ...edit('re/node_modules/fakepkg/package.json', (s) => Buffer.from(s.toString().replace('1.0.0', '1.0.1')))]);
    changes.push(['the lock file', ...edit('re/package-lock.json', (s) => Buffer.from(s.toString().replace('"1.0.0"', '"1.0.2"')))]);
    for (const [label, apply, undo] of changes) {
      apply();
      try {
        expect(keyNow().key, label).not.toBe(first.key);
      } finally {
        undo();
      }
      expect(keyNow().key, `${label} undone`).toBe(first.key);
    }
    expect(keyNow({ FAKE_ORACLE_MODE: 'b' }).key, 'process.env.X').not.toBe(first.key);
    // the environment is read at every call (the files are hashed once per process)
    const one = OC.wrapOracle({ id: 'test.fx', roots: [oracleFile], live: async () => 0, prepare: (o: Any) => ({ request: o }) }, { root: freshRoot(), mode: 'use' });
    const k1 = one.keyOf({ a: 1 }).key;
    process.env.FAKE_ORACLE_MODE = 'c';
    try {
      expect(one.keyOf({ a: 1 }).key, 'same instance, new environment').not.toBe(k1);
    } finally {
      delete process.env.FAKE_ORACLE_MODE;
    }
    expect(one.keyOf({ a: 1 }).key).toBe(k1);
    expect(keyNow({ FAKE_HELPER_LEVEL: '2' }).key, 'an alias of process.env').not.toBe(first.key);
    // the cache's own switches never change an oracle's output, so they are not in the key
    expect(keyNow({ AOS_FAKE_CACHE: 'off', AOS_ORACLE_CACHE: 'verify', AOS_CACHE: 'use' }).key).toBe(first.key);
  });

  it('the real oracles: computed dependencies cover their code, bundles, jsdom and its lock file', () => {
    const want: Record<string, { code: string[]; data: string[] }> = {
      'fuse-headless': { code: ['tools/re/fuse-headless.js'], data: ['research/fuse/aosrando-opt-bundle.js'] },
      'relink-oracle': { code: ['tools/re/relink-oracle.js'], data: ['research/fuse/aosrando-opt-bundle.js'] },
      'combo-oracle': {
        code: ['tools/re/combo-oracle.js', 'tools/re/fuse-headless.js', 'tools/re/qol-headless.js', 'tools/re/fuse-rom-writes.js'],
        data: ['research/fuse/aosrando-opt-bundle.js', 'research/qol/assets/index-BvE3OyEr.js', 'research/fuse-data/addrlist-b.txt'],
      },
      'qol-headless': { code: ['tools/re/qol-headless.js'], data: ['research/qol/assets/index-BvE3OyEr.js'] },
    };
    for (const [name, w] of Object.entries(want)) {
      const mod = require(`../tools/re/cache/${name}.cjs`) as Any;
      const caches = mod.oracleCache.deps ? [mod.oracleCache] : Object.values(mod.oracleCache);
      for (const c of caches as Any[]) {
        const d = c.deps();
        for (const f of [...w.code, 'tools/re/cache/oracle-cache.cjs', `tools/re/cache/${name}.cjs`]) expect(Object.keys(d.code), `${c.id}: ${f}`).toContain(f);
        for (const f of w.data) if (fs.existsSync(path.join(ROOT, f))) expect(Object.keys(d.data), `${c.id}: ${f}`).toContain(f);
        expect(d.packages.jsdom, `${c.id}: jsdom`).toMatch(/^\d+\.\d+\.\d+/);
        expect(Object.keys(d.locks), `${c.id}: lock`).toContain('tools/package-lock.json');
        expect(d.missing.filter((m: string) => !m.includes('out-sweep')), `${c.id}: unresolved`).toEqual([]);
      }
    }
    const fh = require('../tools/re/cache/fuse-headless.cjs') as Any;
    expect(Object.keys(fh.oracleCache.deps().env)).toEqual(expect.arrayContaining(['FUSE_CHECKSUM_POLICY', 'FUSE_DEBUG_SKIP_CHECKSUM']));
  });

  it('the wrappers keep every other export of the originals, and run the non-deterministic or debug calls live', () => {
    const pairs: Array<[string, string]> = [
      ['fuse-headless.cjs', 'fuse-headless.js'],
      ['relink-oracle.cjs', 'relink-oracle.js'],
      ['combo-oracle.cjs', 'combo-oracle.js'],
      ['qol-headless.cjs', 'qol-headless.js'],
    ];
    const cached = new Set(['generate', 'relinkOracle', 'runCombo', 'patchViaUI']);
    for (const [w, o] of pairs) {
      const W = require(`../tools/re/cache/${w}`) as Any;
      const O = require(`../tools/re/${o}`) as Any;
      for (const k of Object.keys(O)) if (!cached.has(k)) expect(W[k], `${w}: ${k}`).toBe(O[k]);
    }
    const fh = (require('../tools/re/cache/fuse-headless.cjs') as Any).oracleCache;
    const rom = new Uint8Array(16);
    for (const extra of [{ rollNew: true }, { trace: true }, { debugSkipChecksum: true }, { bundlePath: 'x.js' }, { onConsole: () => {} }]) {
      expect(fh.keyOf({ rom, query: 'seed=1', ...extra }).bypass, JSON.stringify(Object.keys(extra))).toBeTruthy();
    }
    expect(fh.keyOf({ rom, query: 'seed=1' }).key).toMatch(/^[0-9a-f]{64}$/);
    const co = (require('../tools/re/cache/combo-oracle.cjs') as Any).oracleCache;
    expect(co.keyOf({ fuse: { preset: 'IronSoul' } }).bypass).toBeTruthy(); // engine 'synth'
    expect(co.keyOf({ engine: 'real', rom }).key).toBeTruthy();
  });
});

describe('oracle cache: what is cached, modes and spot checks (G5, no ROM)', () => {
  it("a declared failure of the original is cached and rebuilt; any other failure is not", async () => {
    const page = fakeOracle({ fail: 'page' });
    const root = freshRoot();
    const c = page.spec(root, 'use');
    const req = { rom: romOf(), seed: 1 };
    const e1 = await c.call(req).catch((e: Any) => e);
    const e2 = await c.call(req).catch((e: Any) => e);
    expect(page.calls()).toBe(1);
    expect([e2.code, e2.message, e2.report.console]).toEqual([e1.code, e1.message, e1.report.console]);
    const t = fakeOracle({ fail: 'timeout' });
    const ct = t.spec(freshRoot(), 'use');
    for (let i = 0; i < 2; i++) await expect(ct.call(req)).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(t.calls()).toBe(2);
    expect(ct.stats().uncacheable).toBe(2);
  });

  it('off reads and writes nothing; refresh always runs live and rewrites; the sync path works the same', async () => {
    const req = { rom: romOf(), seed: 2 };
    const f = fakeOracle({ sync: true });
    const root = freshRoot();
    const off = f.spec(root, 'off');
    off.call(req);
    off.call(req);
    expect(f.calls()).toBe(2);
    expect(fs.existsSync(path.join(root, 'oracle'))).toBe(false);
    const use = f.spec(root, 'use');
    use.call(req);
    use.call(req);
    expect(f.calls()).toBe(3);
    const refresh = f.spec(root, 'refresh');
    const file = OC.entryPath(path.join(root, 'oracle'), 'test.fake', use.keyOf(req).key);
    fs.utimesSync(file, 1000, 1000);
    refresh.call(req);
    expect(f.calls()).toBe(4);
    expect(fs.statSync(file).mtimeMs).toBeGreaterThan(1_000_000);
  });

  it('verify runs every hit live and fails on a difference, keeping both results and dropping the entry', async () => {
    const f = fakeOracle({ drift: true }); // byte 5 = number of live runs: not deterministic
    const root = freshRoot();
    const req = { rom: romOf(), seed: 3 };
    await f.spec(root, 'use').call(req);
    const v = f.spec(root, 'verify');
    const err = await v.call(req).catch((e: Any) => e);
    expect(err).toBeInstanceOf(OC.OracleCacheMismatchError);
    expect(err.difference).toContain('rom');
    expect(fs.existsSync(path.join(err.evidence, 'cached.aosc')) && fs.existsSync(path.join(err.evidence, 'live.aosc'))).toBe(true);
    expect(entries(root)).toHaveLength(0);
    const log = fs.readFileSync(path.join(root, 'oracle', 'verify.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(log.at(-1)).toMatchObject({ oracle: 'test.fake', result: 'MISMATCH', reason: 'verify mode' });
    // a deterministic oracle passes verify mode, ignoring the declared volatile fields (timings)
    const g = fakeOracle();
    const root2 = freshRoot();
    await g.spec(root2, 'use').call(req);
    const r = await g.spec(root2, 'verify').call(req);
    expect(g.calls()).toBe(2);
    expect(r.filename).toBe('out_3.gba');
  });

  it('the spot check re-runs about the configured share of hits, reproducibly for a seed, and logs each one', async () => {
    let picked = 0;
    for (let i = 0; i < 20000; i++) if (OC.selectedForVerify('2026-10-21', 'x', 'k' + (i % 50), i, 0.05)) picked++;
    expect(picked / 20000).toBeGreaterThan(0.04);
    expect(picked / 20000).toBeLessThan(0.06);
    expect(OC.selectedForVerify('s', 'x', 'k', 1, 0.05)).toBe(OC.selectedForVerify('s', 'x', 'k', 1, 0.05));
    expect(OC.verifySeed({})).toBe(new Date().toISOString().slice(0, 10));
    const f = fakeOracle();
    const root = freshRoot();
    const req = { rom: romOf(), seed: 4 };
    await f.spec(root, 'use', { rate: 0 }).call(req);
    const all = f.spec(root, 'use', { rate: 1, seed: 'test' });
    await all.call(req);
    await all.call(req);
    expect(f.calls()).toBe(3);
    expect(all.stats().verified).toBeGreaterThanOrEqual(2);
    const log = fs.readFileSync(path.join(root, 'oracle', 'verify.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(log.filter((l) => l.result === 'match' && l.seed === 'test')).toHaveLength(2);
  });

  it('modes from the environment: AOS_REFERENCE=1 and AOS_CACHE=off turn it off; AOS_ORACLE_CACHE picks the mode', () => {
    expect(OC.cacheMode({})).toBe('use');
    expect(OC.cacheMode({ AOS_REFERENCE: '1', AOS_ORACLE_CACHE: 'use' })).toBe('off');
    expect(OC.cacheMode({ AOS_CACHE: 'off', AOS_ORACLE_CACHE: 'use' })).toBe('off');
    expect(OC.cacheMode({ AOS_CACHE: 'verify' })).toBe('verify');
    expect(OC.cacheMode({ AOS_CACHE: 'verify', AOS_ORACLE_CACHE: 'use' })).toBe('use');
    expect(OC.cacheMode({ AOS_ORACLE_CACHE: 'refresh' })).toBe('refresh');
    expect(OC.cacheMode({ AOS_ORACLE_CACHE: 'off' })).toBe('off');
    expect(OC.verifyRate({})).toBe(0.05);
    expect(OC.verifyRate({ AOS_CACHE_VERIFY_RATE: '0.2' })).toBe(0.2);
    expect(OC.verifyRate({ AOS_CACHE_VERIFY_RATE: '0.2', AOS_ORACLE_CACHE_RATE: '1' })).toBe(1);
    expect(OC.resolveConfig({ env: { AOS_REFERENCE: '1' } }).mode).toBe('off');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// real oracles: the cached result of a sample of calls equals the live result
// ---------------------------------------------------------------------------------------------------------------------
describe.skipIf(!HAVE_ROM)('oracle cache: a cached result is identical to the live result (AOS_ROM)', () => {
  let rom: Uint8Array;
  beforeAll(() => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
  });
  afterAll(() => (require('../tools/re/qol-headless.js') as Any).closeEnv());

  /** refresh = one live run, stored; use (no spot check) = served from the cache; then compared. */
  async function roundTrip(c: Any, args: unknown[], volatile: string[] = []) {
    const root = freshRoot();
    const refresh = c.withOptions({ root, mode: 'refresh' });
    const use = c.withOptions({ root, mode: 'use', rate: 0 });
    const live = await refresh.call(...args);
    const hit = await use.call(...args);
    expect(refresh.stats().refreshed, `${c.id}: one live run, stored`).toBe(1);
    expect(refresh.stats().stored, `${c.id}: stored`).toBe(1);
    expect(use.stats(), `${c.id}: served from the cache`).toMatchObject({ hits: 1, misses: 0, corrupt: 0 });
    expect(OC.firstDifference(hit, live, volatile), c.id).toBeNull();
    fs.rmSync(root, { recursive: true, force: true });
    return { live, hit };
  }

  it('Fuse, engine direct (preset, seed) and engine ui (share link with IPS patches)', async () => {
    const fh = require('../tools/re/cache/fuse-headless.cjs') as Any;
    const a = await roundTrip(fh.oracleCache, [{ rom, preset: 'CopperSoul2026', seed: 3, engine: 'direct' }], ['timings', 'stack']);
    expect(sha1(a.hit.rom)).toBe(sha1(a.live.rom));
    expect(a.hit.log.generationConsole.length).toBeGreaterThan(10);
    const ips = Uint8Array.from([...Buffer.from('PATCH'), 0x7f, 0xf0, 0x00, 0x00, 0x02, 0xab, 0xcd, ...Buffer.from('EOF')]);
    const b = await roundTrip(fh.oracleCache, [{ rom, query: 'seed=11&area=AreaRandom', engine: 'ui', userPatches: [{ name: 'a.ips', data: ips, when: 'after' }] }], ['timings', 'stack']);
    expect(sha1(b.hit.rom)).toBe(sha1(b.live.rom));
    expect(Array.from(b.hit.rom.subarray(0x7ff000, 0x7ff002))).toEqual([0xab, 0xcd]);
  });

  it("Fuse's original relinker (relink-oracle), its moved image and converter samples", async () => {
    const ro = require('../tools/re/cache/relink-oracle.cjs') as Any;
    const files = ['sound_filter_hit.tar', 'sound_hook_t1.tar'].map((n2) => ({ name: n2, data: new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk', n2))) }));
    const r = await roundTrip(ro.oracleCache, [{ rom, files, samples: [0x080000c0, 0x08651200, 0x086511e8, -1] }]);
    expect(r.hit.relinked).toBe(true);
    expect(sha1(r.hit.rom)).toBe(sha1(r.live.rom));
  });

  it('the QoL page driven through its UI (patchViaUI) and the combo oracle (engine real)', async () => {
    const qh = require('../tools/re/cache/qol-headless.cjs') as Any;
    const q = await roundTrip(qh.oracleCache.patchViaUI, [rom, { preset: 'IronSoul', filename: 'x.gba' }]);
    expect(q.hit.downloadName).toBe('x_(csqol).gba');
    const co = require('../tools/re/cache/combo-oracle.cjs') as Any;
    const c = await roundTrip(co.oracleCache, [{ engine: 'real', rom, fuse: { preset: 'IronSoul', seed: 1 }, qol: { preset: 'IronSoul' } }], ['ms']);
    for (const k of ['base', 'F', 'Q', 'A', 'B']) expect(sha1(c.hit.bytes[k]), k).toBe(sha1(c.live.bytes[k]));
  });
});
