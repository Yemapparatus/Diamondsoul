// The emulator caches of docs/speedup/PLAN.md ranks 14 and 15 (tools/emu/cache), without a ROM or the emulator:
//   * verdict reuse (verdict-cache.mjs cachedSmoke) on a stand-in scenario: the determinism gate opens after two
//     identical live runs and only then are verdicts served; a reused report is re-mapped to the new call's folders;
//   * G3 key sensitivity: every input changed on its own misses - a file argument's bytes, a file the run read, an
//     existsSync answer, a folder listing, an argument, the script's import closure (one whitespace edit in a library),
//     the tier and render settings;
//   * G4: a corrupt or partial entry is a miss and is deleted, never a pass;
//   * only passes are stored: a failing or throwing run is never stored and always runs live;
//   * G5 / verify: a stored verdict that differs from a live run fails the run, keeps both, closes the gate;
//   * G6: AOS_REFERENCE=1 / AOS_CACHE=off / an unknown mode = no cache at all;
//   * files the run itself writes are outputs, not inputs, and a file written just before the call is an input (the
//     file system's clock, not Date.now()); a report a v8 round trip would change is not stored;
//   * boot-states.mjs (rank 15): the key covers every part, a stored boot is checked by its sha1s, a changed file is a
//     miss, compareBoot finds a difference;
//   * under vitest, an entry stored inside a test stays pending until that test has passed.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const imp = async (rel: string) => (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, rel)).href)) as Any;

const ENV_KEYS = ['AOS_CACHE_DIR', 'AOS_EMU_CACHE', 'AOS_EMU_VERDICT_CACHE', 'AOS_EMU_STATE_CACHE', 'AOS_CACHE', 'AOS_REFERENCE', 'AOS_EMU_CACHE_VERIFY_RATE', 'AOS_CACHE_VERIFY_RATE', 'AOS_EMU_TIER', 'AOS_EMU_RENDER', 'AOS_EMU_CACHE_VITEST', 'AOS_EMU_CACHE_QUIET', 'AOS_EMU_REPRO'];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let V: Any;
let C: Any;
let B: Any;

beforeAll(async () => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  for (const k of ENV_KEYS) delete process.env[k];
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-emu-cache-test-'));
  process.env.AOS_CACHE_DIR = path.join(tmp, 'cache');
  process.env.AOS_EMU_CACHE_VERIFY_RATE = '0';
  process.env.AOS_EMU_CACHE_VITEST = '0';
  process.env.AOS_EMU_CACHE_QUIET = '1';
  V = await imp('tools/emu/cache/verdict-cache.mjs');
  C = await imp('tools/emu/cache/common.mjs');
  B = await imp('tools/emu/cache/boot-states.mjs');
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

let n = 0;
/** A stand-in scenario script (with a library it imports) and a call folder holding a "ROM" and its sidecar. */
function fixture() {
  const base = path.join(tmp, `fx${++n}`);
  const scripts = path.join(base, 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  fs.writeFileSync(path.join(scripts, 'lib.mjs'), 'export const k = 1;\n');
  fs.writeFileSync(path.join(scripts, 'scenario.mjs'), "import { k } from './lib.mjs';\nexport const run = () => k;\n");
  const call = (name: string) => {
    const dir = path.join(base, name);
    fs.mkdirSync(path.join(dir, 'in'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'in', 'x.gba'), Buffer.from('ROM-BYTES-1'));
    fs.writeFileSync(path.join(dir, 'in', 'x.json'), JSON.stringify({ targets: [1, 2] }));
    return dir;
  };
  return { base, url: pathToFileURL(path.join(scripts, 'scenario.mjs')).href, lib: path.join(scripts, 'lib.mjs'), call };
}

/** The stand-in scenario: reads the sidecar, asks for an optional file, writes and re-reads an output, reports paths. */
function scenario(opts: { drift?: boolean; fail?: boolean; throws?: boolean; extra?: unknown; list?: boolean; listOut?: boolean } = {}) {
  let runs = 0;
  const live = (args: { rom: string; out: string }) => async () => {
    runs++;
    if (opts.throws) throw new Error('scenario crashed');
    const side = JSON.parse(fs.readFileSync(args.rom.replace(/\.gba$/, '.json'), 'utf8'));
    const optional = fs.existsSync(path.join(path.dirname(args.rom), 'extra.txt'));
    const listing = opts.list ? fs.readdirSync(path.dirname(args.rom)).length : -1;
    fs.mkdirSync(args.out, { recursive: true });
    const shot = path.join(args.out, 'shot.png');
    fs.writeFileSync(shot, 'png'); // an output: written and read by the run, never an input
    fs.readFileSync(shot);
    // (as the gfx scripts do: list the output folder the run created, to delete its savestates)
    if (opts.listOut) for (const f of fs.readdirSync(args.out)) if (f.endsWith('.state')) fs.rmSync(path.join(args.out, f));
    return {
      pass: !opts.fail, checks: { a: true, b: !opts.fail }, rom: args.rom, shots: [shot], targets: side.targets.map((t: number) => ({ id: t, pass: true })),
      optional, listing, seconds: runs, rnd: opts.drift ? Math.random() : 0, extra: opts.extra, emulator: { result: 'ok', frames: 1200 },
    };
  };
  return { live, runs: () => runs };
}

async function call(fx: ReturnType<typeof fixture>, dir: string, sc: ReturnType<typeof scenario>, args: Record<string, unknown> = {}) {
  const a = { rom: path.join(dir, 'in', 'x.gba'), out: path.join(dir, 'out'), frames: 600, ...args };
  return V.cachedSmoke({ url: fx.url, fn: 'run', args: a }, sc.live(a as Any));
}

const stats = () => ({ ...C.stats.verdicts });
const delta = (before: Record<string, number>) => Object.fromEntries(Object.entries(C.stats.verdicts as Record<string, number>).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([, v]) => v));

/** The stored (final) verdict entries of one fixture's scenario: [{ file, e }]. */
function storedEntries(fx: ReturnType<typeof fixture>) {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/^[0-9a-f]+\.json$/.test(e.name)) files.push(p);
    }
  };
  walk(path.join(process.env.AOS_CACHE_DIR!, 'emu-verdicts', 'entries'));
  const marker = `/${path.basename(fx.base)}/scripts/scenario.mjs#run`;
  return files.map((file) => ({ file, e: JSON.parse(fs.readFileSync(file, 'utf8')) })).filter(({ e }) => e.entry.endsWith(marker));
}

/** Runs the scenario until its gate is open (two identical live runs), returning the first report. */
async function openGate(fx: ReturnType<typeof fixture>, dir: string, sc: ReturnType<typeof scenario>, args = {}) {
  const r1 = await call(fx, dir, sc, args);
  await call(fx, dir, sc, args);
  return r1;
}

describe('verdict cache: the determinism gate, hits, re-mapping', () => {
  it('stores after the first run, opens the gate on an identical second run, then serves without running', async () => {
    const fx = fixture();
    const sc = scenario();
    const dirA = fx.call('a');
    const s0 = stats();
    const r1 = await call(fx, dirA, sc);
    expect(sc.runs()).toBe(1);
    expect(delta(s0)).toMatchObject({ live: 1, stored: 1, gated: 1 });
    const r2 = await call(fx, dirA, sc);
    expect(sc.runs()).toBe(2); // gate not open yet: live again, compared
    const r3 = await call(fx, dirA, sc);
    expect(sc.runs()).toBe(2); // served
    expect(delta(s0)).toMatchObject({ live: 2, hit: 1 });
    // the stored report is the second run's (timings differ between runs and are not compared)
    expect(r1.seconds).toBe(1);
    expect(r3).toEqual(r2);
    expect({ ...r3, seconds: 1 }).toEqual(r1);
    // the served report carries a hidden marker, invisible to toEqual and JSON
    expect(r3[Symbol.for('aos.emuCache.verdict')]).toMatchObject({ reused: true });
    expect(JSON.stringify(r3)).toBe(JSON.stringify(r2));
  });

  it('re-maps the call folders: the same ROM bytes in another folder are a hit with that folder in the report', async () => {
    const fx = fixture();
    const sc = scenario();
    const dirA = fx.call('a');
    await openGate(fx, dirA, sc);
    const dirB = fx.call('elsewhere-b');
    const r = await call(fx, dirB, sc);
    expect(sc.runs()).toBe(2);
    expect(r.rom).toBe(path.join(dirB, 'in', 'x.gba'));
    expect(r.shots).toEqual([path.join(dirB, 'out', 'shot.png')]);
    expect(fs.existsSync(path.join(dirB, 'out', 'shot.png'))).toBe(false); // a reused verdict brings no new files
  });

  it('a listing of an output folder the run created is not an input (the next run of a fresh folder still hits)', async () => {
    const fx = fixture();
    const sc = scenario({ listOut: true });
    await openGate(fx, fx.call('a'), sc);
    await call(fx, fx.call('fresh-b'), sc);
    expect(sc.runs()).toBe(2);
  });

  it('a file written just before the call is an input, one the run writes right away an output (the file clock)', async () => {
    // (file stamps lag the system time by up to a timer tick, and Date.now() is offset from them by up to a tick either
    // way: against a Date.now() start, a sidecar written right before the call was often taken for an output, and the
    // run's output folder for an input)
    const fx = fixture();
    const sc = scenario({ list: true, listOut: true });
    for (let i = 0; i < 20; i++) await call(fx, fx.call(`r${i}`), sc, { frames: 1000 + i }); // (20 keys, 20 entries)
    const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');
    const want = [
      `file|<<args.rom:dir>>${path.sep}x.json|${sha1(JSON.stringify({ targets: [1, 2] }))}`,
      `exists|<<args.rom:dir>>${path.sep}extra.txt|false`,
      `dir|<<args.rom:dir>>|${sha1('x.gba\nx.json')}`,
    ].sort();
    const mine = storedEntries(fx);
    expect(mine.length).toBe(20);
    for (const { e } of mine) expect(e.inputs.map((x: Any) => `${x.kind}|${x.path}|${x.sha1 ?? x.value}`).sort(), `frames ${e.args.frames}`).toEqual(want);
  });

  it('a nondeterministic scenario closes its gate and is never served', async () => {
    const fx = fixture();
    const sc = scenario({ drift: true });
    const dir = fx.call('a');
    const s0 = stats();
    for (let i = 0; i < 4; i++) await call(fx, dir, sc);
    expect(sc.runs()).toBe(4);
    expect(delta(s0).nondeterministic).toBe(1);
    expect(delta(s0).hit ?? 0).toBe(0);
  });

  it('AOS_EMU_CACHE=gate runs twice at once and opens the gate', async () => {
    const fx = fixture();
    const sc = scenario();
    const dir = fx.call('a');
    process.env.AOS_EMU_CACHE = 'gate';
    try {
      await call(fx, dir, sc);
    } finally {
      delete process.env.AOS_EMU_CACHE;
    }
    expect(sc.runs()).toBe(2);
    await call(fx, dir, sc);
    expect(sc.runs()).toBe(2);
  });
});

describe('verdict cache: G3 key sensitivity (each input on its own misses)', () => {
  const variants: [string, (fx: ReturnType<typeof fixture>, dir: string) => Record<string, unknown> | void][] = [
    ['the ROM bytes (a file argument)', (_fx, dir) => fs.writeFileSync(path.join(dir, 'in', 'x.gba'), Buffer.from('ROM-BYTES-2'))],
    ['a file the run read (the sidecar)', (_fx, dir) => fs.writeFileSync(path.join(dir, 'in', 'x.json'), JSON.stringify({ targets: [1, 2], more: 1 }))],
    ['an existsSync answer', (_fx, dir) => fs.writeFileSync(path.join(dir, 'in', 'extra.txt'), 'x')],
    ['a folder listing', (_fx, dir) => fs.writeFileSync(path.join(dir, 'in', 'other.bin'), 'x')],
    ['an argument', () => ({ frames: 601 })],
    ['a library in the import closure (whitespace only)', (fx) => {
      fs.appendFileSync(fx.lib, ' ');
      V.clearClosureMemo();
    }],
    ['the tier', () => {
      process.env.AOS_EMU_TIER = 'quick';
    }],
    ['the render mode', () => {
      process.env.AOS_EMU_RENDER = 'off'; // (never the default)
    }],
  ];
  for (const [what, change] of variants) {
    it(what, async () => {
      const fx = fixture();
      const sc = scenario({ list: what === 'a folder listing' });
      const dir = fx.call('a');
      await openGate(fx, dir, sc);
      await call(fx, dir, sc);
      expect(sc.runs()).toBe(2); // a hit before the change
      try {
        const args = change(fx, dir) || {};
        await call(fx, dir, sc, args);
        expect(sc.runs()).toBe(3); // a miss after it
      } finally {
        delete process.env.AOS_EMU_TIER;
        delete process.env.AOS_EMU_RENDER;
      }
    });
  }

  it('canonical arguments: paths become anchors, plain strings stay, functions and class instances are uncacheable', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'canon-'));
    fs.writeFileSync(path.join(dir, 'r.gba'), 'abc');
    const c = V.canonArgs({ rom: path.join(dir, 'r.gba'), out: path.join(dir, 'shots'), plans: 'p1,hits', ratio: '1/2', n: 3 });
    expect(c.uncacheable).toBeNull();
    expect(c.roots.map(([k]: [string]) => k)).toEqual(['args.rom:dir']);
    expect(c.structure['args.out']).toBe('<<args.rom:dir>>/shots');
    expect(c.value.plans).toBe('p1,hits');
    expect(c.value.ratio).toBe('1/2'); // not an existing path: a plain value
    expect(c.value.rom).toMatch(/^<<args\.rom:dir>>\/r\.gba#[0-9a-f]{40}$/);
    expect(V.canonArgs({ sample: () => 1 }).uncacheable).toMatch(/function/);
    expect(V.canonArgs({ when: new Date() }).uncacheable).toMatch(/Date/);
  });
});

describe('verdict cache: only passes, self-checking entries, verification, modes', () => {
  it('a failing or throwing run is never stored and always runs live', async () => {
    const fx = fixture();
    const dir = fx.call('a');
    const failing = scenario({ fail: true });
    for (let i = 0; i < 3; i++) expect((await call(fx, dir, failing)).pass).toBe(false);
    expect(failing.runs()).toBe(3);
    const throwing = scenario({ throws: true });
    for (let i = 0; i < 2; i++) await expect(call(fx, dir, throwing)).rejects.toThrow('scenario crashed');
    expect(throwing.runs()).toBe(2);
  });

  it('defaultPass is strict: pass/ok/checks/error/emulator/targets', () => {
    expect(V.defaultPass({ pass: true })).toBe(true);
    expect(V.defaultPass({ checks: { a: true, b: { c: true } } })).toBe(true);
    expect(V.defaultPass({ pass: true, checks: { a: false } })).toBe(false);
    expect(V.defaultPass({ pass: true, error: 'x' })).toBe(false);
    expect(V.defaultPass({ pass: true, emulator: { result: 'hang' } })).toBe(false);
    expect(V.defaultPass({ pass: true, targets: [{ pass: true }, { pass: false }] })).toBe(false);
    expect(V.defaultPass({ frames: 10 })).toBe(false); // nothing that says pass: not stored
    expect(V.defaultPass([{ pass: true }, { pass: true }])).toBe(true);
    expect(V.defaultPass([])).toBe(false);
  });

  it('G4: a corrupt or truncated entry is a miss and is deleted', async () => {
    const fx = fixture();
    const sc = scenario();
    const dir = fx.call('a');
    await openGate(fx, dir, sc);
    const mine = storedEntries(fx).map(({ file }) => file);
    expect(mine.length).toBe(1);
    const e = JSON.parse(fs.readFileSync(mine[0], 'utf8'));
    e.payload = Buffer.from(Buffer.from(e.payload, 'base64').map((b, i) => (i === 10 ? b ^ 1 : b))).toString('base64');
    fs.writeFileSync(mine[0], JSON.stringify(e));
    const s0 = stats();
    await call(fx, dir, sc);
    expect(sc.runs()).toBe(3);
    expect(delta(s0).corrupt).toBe(1);
    // the live run stored a good entry again; truncate it
    const again = fs.readFileSync(mine[0], 'utf8');
    fs.writeFileSync(mine[0], again.slice(0, again.length >> 1));
    await call(fx, dir, sc);
    expect(sc.runs()).toBe(4);
  });

  it('verify mode: a stored verdict that differs from the live run fails the run and keeps both', async () => {
    const fx = fixture();
    const dir = fx.call('a');
    await openGate(fx, dir, scenario({ extra: 1 }));
    process.env.AOS_EMU_CACHE = 'verify';
    try {
      const s0 = stats();
      await call(fx, dir, scenario({ extra: 1 }));
      expect(delta(s0).verified).toBe(1);
      await expect(call(fx, dir, scenario({ extra: 2 }))).rejects.toThrow(/verdict cache mismatch/);
      expect(delta(s0).mismatch).toBe(1);
    } finally {
      delete process.env.AOS_EMU_CACHE;
    }
    const mm = path.join(process.env.AOS_CACHE_DIR!, 'emu-verdicts', 'mismatch');
    const last = fs.readdirSync(mm).sort().at(-1)!;
    expect(fs.existsSync(path.join(mm, last, 'cached.json')) && fs.existsSync(path.join(mm, last, 'live.json'))).toBe(true);
    // the gate is closed: nothing of this scenario is served any more
    const sc = scenario({ extra: 2 });
    await call(fx, dir, sc);
    await call(fx, dir, sc);
    expect(sc.runs()).toBe(2);
  });

  it('spot verification (rate 1) re-runs a hit live and compares', async () => {
    const fx = fixture();
    const sc = scenario();
    const dir = fx.call('a');
    await openGate(fx, dir, sc);
    process.env.AOS_EMU_CACHE_VERIFY_RATE = '1';
    try {
      const s0 = stats();
      await call(fx, dir, sc);
      expect(sc.runs()).toBe(3);
      expect(delta(s0).verified).toBe(1);
    } finally {
      process.env.AOS_EMU_CACHE_VERIFY_RATE = '0';
    }
  });

  it('G6: AOS_REFERENCE=1, AOS_CACHE=off and an unknown mode turn the cache off; refresh runs live and stores', async () => {
    const fx = fixture();
    const sc = scenario();
    const dir = fx.call('a');
    await openGate(fx, dir, sc);
    for (const [k, v] of [['AOS_REFERENCE', '1'], ['AOS_CACHE', 'off'], ['AOS_EMU_CACHE', 'bogus'], ['AOS_EMU_VERDICT_CACHE', 'off']]) {
      process.env[k] = v;
      const s0 = stats();
      try {
        await call(fx, dir, sc);
      } finally {
        delete process.env[k];
      }
      expect(delta(s0), `${k}=${v}`).toEqual({});
    }
    expect(sc.runs()).toBe(6);
    expect(C.cacheMode('verdict', { AOS_REFERENCE: '1', AOS_EMU_CACHE: 'use' }).mode).toBe('off');
    expect(C.cacheMode('state', { AOS_EMU_CACHE: 'gate' }).mode).toBe('use');
    process.env.AOS_EMU_CACHE = 'refresh';
    try {
      const s0 = stats();
      await call(fx, dir, sc);
      expect(delta(s0)).toMatchObject({ live: 1, stored: 1 });
    } finally {
      delete process.env.AOS_EMU_CACHE;
    }
    expect(sc.runs()).toBe(7);
    await call(fx, dir, sc);
    expect(sc.runs()).toBe(7);
  });

  it('a report a v8 round trip would change is not stored', async () => {
    const fx = fixture();
    const dir = fx.call('a');
    class Thing {
      x = 1;
    }
    const sc = scenario({ extra: new Thing() });
    const s0 = stats();
    await call(fx, dir, sc);
    await call(fx, dir, sc);
    await call(fx, dir, sc);
    expect(sc.runs()).toBe(3);
    expect(delta(s0).uncacheable).toBe(3);
  });

  it('placeholders: only whole path components are replaced, both separator styles round-trip', () => {
    const roots = [['args.out', path.join(tmp, 'aos-x')]];
    const fwd = path.join(tmp, 'aos-x').split(path.sep).join('/');
    const v = { a: path.join(tmp, 'aos-x', 'f.png'), b: `${fwd}/g.png`, c: `${path.join(tmp, 'aos-xyz')}`, d: [path.join(tmp, 'aos-x')], m: new Map([['k', `${fwd}`]]) };
    const p = V.toPlaceholders(v, roots);
    expect(p.a).toBe(`<<args.out>>${path.sep}f.png`);
    // where the native separator is already '/', both spellings are the same path and keep the plain placeholder
    expect(p.b).toBe(path.sep === '/' ? '<<args.out>>/g.png' : '<<args.out|/>>/g.png');
    expect(p.c).toBe(v.c);
    expect(V.fromPlaceholders(p, roots)).toEqual(v);
    const other = [['args.out', path.join(tmp, 'elsewhere')]];
    expect(V.fromPlaceholders(p, other).a).toBe(path.join(tmp, 'elsewhere', 'f.png'));
  });

  it('comparable: timings are left out, everything else counts', () => {
    expect(V.comparable({ ms: 1, seconds: 2, fps: 3, a: 1 })).toBe(V.comparable({ ms: 9, seconds: 8, fps: 7, a: 1 }));
    expect(V.comparable({ a: 1 })).not.toBe(V.comparable({ a: 2 }));
    expect(V.comparable({ b: Buffer.from([1]) })).not.toBe(V.comparable({ b: Buffer.from([2]) }));
  });
});

describe('boot states (rank 15)', () => {
  it('the persistent key covers the reuse key, run.mjs, render and sampling', () => {
    const base = { runMjs: 'a'.repeat(64), render: 'lazy', sampling: 'batched' };
    const k = B.persistentBootKey('{"rom":"1"}', base);
    expect(B.persistentBootKey('{"rom":"1"}', base)).toBe(k);
    for (const changed of [['{"rom":"2"}', base], ['{"rom":"1"}', { ...base, runMjs: 'b'.repeat(64) }], ['{"rom":"1"}', { ...base, render: 'always' }], ['{"rom":"1"}', { ...base, sampling: 'legacy' }]]) {
      expect(B.persistentBootKey(changed[0], changed[1])).not.toBe(k);
    }
  });

  it('store, lookup, a changed file is a miss and deleted, compareBoot finds differences', () => {
    const d = fs.mkdtempSync(path.join(tmp, 'boot-'));
    const state = Buffer.alloc(B.STATE_CORE + 64, 3);
    fs.writeFileSync(path.join(d, 's.state'), state);
    fs.writeFileSync(path.join(d, 's.rs'), Buffer.from('runnerstate'));
    const result = { titleFrame: 1, inGameFrame: 2, controlFrame: 4112, status: { frame: 4112 } };
    const key = B.persistentBootKey('{"rom":"boot-test"}', { runMjs: 'x', render: 'lazy', sampling: 'batched' });
    expect(B.lookupBootState(key)).toBeNull();
    expect(B.storeBootState(key, { stateFile: path.join(d, 's.state'), rsFile: path.join(d, 's.rs'), result, describe: {} })).toBe(true);
    const hit = B.lookupBootState(key);
    expect(hit?.meta.result).toEqual(result);
    expect(hit.verify).toBe(false); // rate 0
    // the same boot again: same; a different control frame, state core or runnerstate: different
    expect(B.compareBoot(hit.meta, { stateFile: path.join(d, 's.state'), rsFile: path.join(d, 's.rs'), result }).same).toBe(true);
    expect(B.compareBoot(hit.meta, { stateFile: path.join(d, 's.state'), rsFile: path.join(d, 's.rs'), result: { ...result, controlFrame: 4113 } }).diffs).toEqual(['boot result (frames / status)']);
    const st2 = Buffer.from(state);
    st2[100] ^= 1;
    fs.writeFileSync(path.join(d, 's2.state'), st2);
    expect(B.compareBoot(hit.meta, { stateFile: path.join(d, 's2.state'), rsFile: path.join(d, 's.rs'), result }).diffs).toEqual(['savestate core']);
    // a byte after the core (the extdata's creation time) does not count
    const st3 = Buffer.from(state);
    st3[B.STATE_CORE + 5] ^= 1;
    fs.writeFileSync(path.join(d, 's3.state'), st3);
    expect(B.compareBoot(hit.meta, { stateFile: path.join(d, 's3.state'), rsFile: path.join(d, 's.rs'), result }).same).toBe(true);
    // G4: the stored savestate changed -> miss, entry deleted
    fs.appendFileSync(hit.files.state, 'x');
    expect(B.lookupBootState(key)).toBeNull();
    expect(fs.existsSync(hit.files.json)).toBe(false);
    // verify mode: every hit is marked for a real boot
    B.storeBootState(key, { stateFile: path.join(d, 's.state'), rsFile: path.join(d, 's.rs'), result, describe: {} });
    process.env.AOS_EMU_STATE_CACHE = 'verify';
    try {
      expect(B.lookupBootState(key)?.verify).toBe(true);
    } finally {
      delete process.env.AOS_EMU_STATE_CACHE;
    }
    process.env.AOS_REFERENCE = '1';
    try {
      expect(B.lookupBootState(key)).toBeNull();
    } finally {
      delete process.env.AOS_REFERENCE;
    }
  });
});

describe('verdict cache under vitest: pending until the test passes', () => {
  let fx: ReturnType<typeof fixture>;
  let sc: ReturnType<typeof scenario>;
  let dir = '';
  it('stores a pending entry inside a test', async () => {
    fx = fixture();
    sc = scenario();
    delete process.env.AOS_EMU_CACHE_VITEST;
    try {
      dir = fx.call('a');
      process.env.AOS_EMU_CACHE = 'gate'; // (opens the gate at once)
      await call(fx, dir, sc);
      expect(sc.runs()).toBe(2);
      // still pending inside this test: not served
      delete process.env.AOS_EMU_CACHE;
      await call(fx, dir, sc);
      expect(sc.runs()).toBe(3);
    } finally {
      delete process.env.AOS_EMU_CACHE;
      process.env.AOS_EMU_CACHE_VITEST = '0';
    }
  });
  it('the next test finds it final (the previous test passed)', async () => {
    await call(fx, dir, sc);
    expect(sc.runs()).toBe(3);
  });
});
