// End to end on the real ROM: OUR full stack (src/core generateCombined + our Fuse adapter with XmlLiteParser +
// our relinker port + our QoL re-implementation + the DiamondSoul placeholder) against the ORIGINAL tools composed
// by hand: tools/re/fuse-headless.js engine 'ui' (the unmodified Fuse bundle driving its real React UI in jsdom)
// and tools/re/qol-headless.js (the original QoL bundle's own reducer, preset block and click handler).
// Byte-identical ROMs and identical Fuse console lines are required; Fuse failures must fail the same way.
//
//   E2E_RANDOM=<n>  number of random settings combinations (default: tests/tier.ts, 30 in the full tier)
//   AOS_TEST_TIER=quick samples the seeds, presets and random cases (tests/tier.ts); the others are listed as skipped
//
// The last three suites need no ROM: the public build's per-component vendor resolution, the repository's
// declared third-party paths (vendor/PERMISSIONS.json "privatePaths"), and the dev server's guard against
// cross-site file access (vite.config.ts).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer, resolveConfig, type ViteDevServer } from 'vite';
import {
  guardRequest,
  isAllowedHost,
  readVendorPermissions,
  vendorAliases,
  type VendorAlias,
  type VendorComponent,
  type VendorPermissions,
} from '../vite.config';
import type { CombinedResult, CombinedSettings, NamedFile, QolSettings } from '../src/engines/types';
import {
  clampQolStat,
  combinedPreset,
  defaultQolSettings,
  encodeFuseQuery,
  generateCombined,
  setQolCharacter,
  FUSE_OPTIONS,
  FUSE_VERSION,
  QOL_ENUMS,
  QOL_FLAG_ORDER,
  QOL_STAT_KEYS,
  QOL_STAT_LIMITS,
  type CombinedEngines,
} from '../src/core';
import { createFuseEngine, FuseEngineError } from '../src/engines/fuse/index';
import { relink } from '../src/engines/fuse/relink/index';
import { createQolEngine } from '../src/engines/qol/index';
import { diamondLayer } from '../src/engines/diamond/index';
import { memoIdentity } from './helpers/rom-identity';
import { FULL, SIZES, everyNth, itIn } from './tier';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const RANDOM_RUNS = SIZES.e2e.random;
/** Random cases registered: the run's, and at least the full tier's (a smaller tier lists the rest as skipped). */
const RANDOM_LISTED = Math.max(RANDOM_RUNS, FULL.e2e.random);
const LOG_MARKER = '---- Fuse randomizer log ----';

const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** Fuse lines of our spoiler: everything after the marker line (the spoiler ends with a newline). */
function fuseLinesOf(spoiler: string): string[] {
  const lines = spoiler.split('\n');
  const at = lines.indexOf(LOG_MARKER);
  expect(at, 'spoiler has the Fuse log marker').toBeGreaterThan(0);
  expect(lines[lines.length - 1]).toBe('');
  return lines.slice(at + 1, -1);
}

/** Our QolSettings as qol-headless direct-mode options (applied through the original app's reducer). */
function qolOracleOptions(s: QolSettings): Any {
  const o: Any = {
    muteBGM: s.muteBGM,
    character: s.character === 'shanoa' ? 1 : 0,
    startingStats: {
      hp: s.startingStats.hp,
      mp: s.startingStats.mp,
      strength: s.startingStats.str,
      constitution: s.startingStats.con,
      intelligence: s.startingStats.int,
      luck: s.startingStats.lck,
    },
    minaHeal: s.minaHeal,
    hammerShop: s.hammerShop,
    equipmentBans: { weapons: [...s.equipmentBans.weapons], armor: [...s.equipmentBans.armor] },
    soulBans: { red: [...s.soulBans.red], blue: [...s.soulBans.blue], yellow: [...s.soulBans.yellow] },
  };
  for (const k of QOL_FLAG_ORDER) o[k] = s[k];
  return o;
}

/** Our FuseUserPatches as fuse-headless userPatches (uploaded through the page's Patches view). */
function oraclePatches(p: CombinedSettings['patches']): Any[] {
  if (p.mode === 'relink') return p.objects.map((f) => ({ name: f.name, data: f.bytes }));
  if (p.mode === 'ips') {
    return [...p.before.map((f) => ({ name: f.name, data: f.bytes, when: 'before' })), ...p.after.map((f) => ({ name: f.name, data: f.bytes, when: 'after' }))];
  }
  return [];
}

/** A tiny IPS file of our own: plain records [offset, bytes] and RLE records [offset, count, value]. */
function ipsFile(records: Array<[number, number[]] | [number, number, number]>): Uint8Array {
  const out: number[] = [...Buffer.from('PATCH', 'latin1')];
  for (const r of records) {
    out.push((r[0] >>> 16) & 255, (r[0] >>> 8) & 255, r[0] & 255);
    if (Array.isArray(r[1])) out.push(r[1].length >>> 8, r[1].length & 255, ...r[1]);
    else out.push(0, 0, (r[1] >>> 8) & 255, r[1] & 255, r[2] as number);
  }
  out.push(...Buffer.from('EOF', 'latin1'));
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------------------------------------------------
// deterministic random settings
// ---------------------------------------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(rnd: () => number, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const randInt = (rnd: () => number, lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));

/** Every option: half the time its default, otherwise any value from Fuse's own value list. */
function randomFuseOptions(rnd: () => number): Record<string, string> {
  return Object.fromEntries(FUSE_OPTIONS.map((o) => [o.key, rnd() < 0.5 ? o.default : pick(rnd, o.values).value]));
}

function randomBans(rnd: () => number, ids: number[]): number[] {
  const mode = rnd();
  if (mode < 0.35) return [];
  if (mode < 0.9) {
    const p = mode < 0.7 ? 0.08 : 0.5;
    return ids.filter(() => rnd() < p);
  }
  return mode < 0.95 ? [...ids] : [pick(rnd, ids)];
}

function randomQol(rnd: () => number): QolSettings {
  let s = defaultQolSettings();
  s.muteBGM = rnd() < 0.25;
  if (rnd() < 0.3) s = setQolCharacter(s, 'shanoa');
  if (rnd() < 0.5) {
    for (const k of QOL_STAT_KEYS) {
      if (rnd() < 0.5) continue;
      const { min, max } = QOL_STAT_LIMITS[k];
      s.startingStats[k] = clampQolStat(k, rnd() < 0.7 ? randInt(rnd, min, Math.min(max, 999)) : randInt(rnd, min, max));
    }
  }
  for (const k of QOL_FLAG_ORDER) s[k] = rnd() < 0.5;
  s.minaHeal = randInt(rnd, 0, 2) as 0 | 1 | 2;
  s.hammerShop = randInt(rnd, 0, 2) as 0 | 1 | 2;
  const ids = (kind: keyof typeof QOL_ENUMS) => QOL_ENUMS[kind].map((e) => e.id);
  s.equipmentBans = { weapons: randomBans(rnd, ids('weapons')), armor: randomBans(rnd, ids('armor')) };
  s.soulBans = { red: randomBans(rnd, ids('red')), blue: randomBans(rnd, ids('blue')), yellow: randomBans(rnd, ids('yellow')) };
  return s;
}

// ---------------------------------------------------------------------------------------------------------
// the originals
// ---------------------------------------------------------------------------------------------------------
type FuseSpec = { preset: string; seed: number } | { options: Record<string, string>; seed: number };
/** What the originals produced: the ROM, file name, Fuse's console lines and the share link the page shows. */
type Outcome =
  | { ok: true; rom: Uint8Array; filename: string; console: string[]; shareQuery: string | null }
  | { ok: false; fuseClass: string; console: string[] };

describe.skipIf(!HAVE_ROM)('e2e: our full stack == the original tools composed (AOS_ROM)', () => {
  // The originals through the oracle cache (tools/re/cache, docs/re/oracle-cache.md): generate() and patchViaUI() reuse an
  // earlier live result for unchanged inputs (AOS_ORACLE_CACHE; off in the reference run). Ours always runs live.
  const fh = require(path.join(ROOT, 'tools/re/cache/fuse-headless.cjs')) as Any;
  const qh = require(path.join(ROOT, 'tools/re/cache/qol-headless.cjs')) as Any;
  const goldenOnFuse = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/golden/qol.json'), 'utf8')).onFuse as Any[];
  let rom: Uint8Array;
  let engines: CombinedEngines;
  const stats = { ok: 0, failedAlike: 0 };

  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
    engines = { fuse: await createFuseEngine({ bundleText, relink }), qol: createQolEngine(), diamond: diamondLayer };
  });
  afterAll(() => {
    qh.closeEnv();
    console.log(`e2e: ${stats.ok} runs byte-identical, ${stats.failedAlike} runs failed identically inside Fuse`);
  });

  /** Fuse through its real UI: preset picked in the dropdown + seed typed, or the settings as a share-link URL. */
  async function fuseOriginal(input: Uint8Array, spec: FuseSpec, qolFirst: boolean, patches: CombinedSettings['patches']): Promise<Outcome> {
    const common = { rom: input, engine: 'ui', checksumPolicy: qolFirst ? 'warn' : 'refuse', userPatches: oraclePatches(patches) };
    const o =
      'preset' in spec
        ? { ...common, preset: spec.preset, seed: spec.seed }
        : { ...common, query: fh.buildQuery({ v: FUSE_VERSION, ...spec.options }, spec.seed) };
    try {
      const r = await fh.generate(o);
      return { ok: true, rom: r.rom, filename: r.filename, console: r.log.generationConsole, shareQuery: r.log.effectiveQuery };
    } catch (e) {
      const err = e as Any;
      if (err?.code !== 'GENERATION_FAILED') throw e;
      return { ok: false, fuseClass: err.report.error.name, console: err.report.generationConsole };
    }
  }

  /**
   * Composes the originals the way a user would: Fuse then the QoL page on its output, or the reverse. `filename`
   * is the name WE are expected to produce: in Fuse -> QoL order that is the QoL page's own name for Fuse's file
   * (checked against the page in "output file names" below); in QoL -> Fuse order the originals end with Fuse's
   * plain aosrand_<seed>.gba, and we add "_(csqol)" on purpose (docs/ARCHITECTURE.md "Pipeline", step 3).
   */
  async function originals(s: CombinedSettings, fuse: FuseSpec, qol: Any | null): Promise<Outcome> {
    if (qol && s.order === 'qol-then-fuse') {
      const B = await fuseOriginal(qh.patch(rom, qol), fuse, true, s.patches);
      if (!B.ok) return B;
      expect(B.filename, "Fuse names its file after the seed only, whatever the input's name").toBe(`aosrand_${fuse.seed}.gba`);
      return { ...B, filename: withQolSuffix(B.filename) };
    }
    const F = await fuseOriginal(rom, fuse, false, s.patches);
    if (!F.ok) return F;
    return qol ? { ...F, rom: qh.patch(F.rom, qol), filename: withQolSuffix(F.filename) } : F;
  }
  /** The QoL page's output name for an input file name (research/pretty/qol.js 13238-13241). */
  const withQolSuffix = (name: string) => name.replace(/(?=\.[^.]+$)/, '_(csqol)');

  /** Runs ours and the originals; returns our result for extra checks (null when both failed inside Fuse). */
  async function check(label: string, s: CombinedSettings, fuse: FuseSpec, qol: Any | null): Promise<CombinedResult | null> {
    const exp = await originals(s, fuse, qol);
    let ours: CombinedResult | null = null;
    let err: unknown = null;
    try {
      ours = await generateCombined(rom, s, engines, { identity: memoIdentity(rom) });
    } catch (e) {
      err = e;
    }
    if (!exp.ok) {
      expect(err, `${label}: the original failed with ${exp.fuseClass}, ours did not fail`).toBeInstanceOf(FuseEngineError);
      const fe = err as FuseEngineError;
      expect(fe.code, label).toBe('GENERATION_FAILED');
      expect(fe.fuseClass, label).toBe(exp.fuseClass);
      expect(fe.spoiler, `${label}: console before the failure`).toEqual(exp.console);
      stats.failedAlike++;
      return null;
    }
    if (err) throw err;
    const r = ours!;
    expect(same(r.rom, exp.rom), `${label}: ROM differs (ours ${sha1(r.rom)}, original ${sha1(exp.rom)})`).toBe(true);
    expect(r.filename, label).toBe(exp.filename);
    expect(fuseLinesOf(r.spoiler), `${label}: Fuse console lines`).toEqual(exp.console);
    // The page shows a share link for the settings it ran with; our encoder and spoiler header must agree.
    expect(exp.shareQuery, `${label}: Fuse page share link`).toBe(encodeFuseQuery(s.fuse));
    expect(r.spoiler.split('\n'), `${label}: spoiler header`).toContain(`Fuse share link: ?${exp.shareQuery}`);
    stats.ok++;
    return r;
  }

  // ---- 1. the three combined presets x 5 seeds x both orders -------------------------------------------------
  const COMBINED: [id: string, fusePreset: string, qolPreset: string][] = [
    ['CopperSoul2026', 'CopperSoul2026', 'CopperSoul'],
    ['CopperSoul2024', 'CopperSoul2024', 'CopperSoul'],
    ['IronSoul', 'IronSoul', 'IronSoul'],
  ];
  const COMBINED_SEEDS = FULL.e2e.combinedSeeds;
  for (const [id, fusePreset, qolPreset] of COMBINED) {
    for (const seed of COMBINED_SEEDS) {
      itIn(SIZES.e2e.combinedSeeds.includes(seed), it)(`combined preset ${id}, seed ${seed}, both orders`, async () => {
        const p = combinedPreset(id)!;
        expect([p.fusePreset, p.qolPreset]).toEqual([fusePreset, qolPreset]);
        const roms: Uint8Array[] = [];
        for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
          const s = { ...plainPreset(id), order };
          s.fuse.seed = seed;
          const r = await check(`${id} ${seed} ${order}`, s, { preset: fusePreset, seed }, { preset: qolPreset });
          expect(r, 'presets never fail').not.toBeNull();
          expect(r!.warnings).toEqual([]);
          roms.push(r!.rom);
          // ground truth recorded from the real ROM (docs/re/golden/qol.json, seeds 0-4)
          const g = goldenOnFuse.find((x) => x.fusePreset === fusePreset && x.qolPreset === qolPreset && x.seed === seed);
          if (g) expect(sha1(r!.rom)).toBe(order === 'fuse-then-qol' ? g.output.sha1 : g.reverseOrder.sha1);
        }
        expect(same(roms[0]!, roms[1]!), 'the two orders differ (docs/re/combo-order.md §3)').toBe(false);
      });
    }
  }

  // ---- 2. ten Fuse-only presets x 2 seeds ------------------------------------------------------------------
  const FUSE_ONLY = [
    'Normal',
    'Beginner',
    'SpicyNormal',
    'AreaExpert',
    'AreaRequireAllSouls',
    'DoorAllBosses',
    'SGLive2022',
    'SGLive2023_Magician',
    'SGLive2024_Thief',
    'SGLive2025_PartialEnemy',
  ];
  const fuseOnlyKept = everyNth(SIZES.e2e.fuseOnlyStride);
  for (const [k, name] of FUSE_ONLY.entries()) {
    const keep = fuseOnlyKept(k);
    const seeds = keep ? SIZES.e2e.fuseOnlySeeds : FULL.e2e.fuseOnlySeeds;
    itIn(keep, it)(`Fuse-only preset ${name} (QoL off), seeds ${seeds.join(' and ')}`, async () => {
      for (const seed of seeds) {
        const s = plainPreset(`fuse:${name}`);
        s.fuse.seed = seed;
        expect(s.qol).toBeNull();
        const r = await check(`${name} ${seed}`, s, { preset: name, seed }, null);
        if (r) {
          expect(r.filename).toBe(`aosrand_${seed}.gba`);
          expect(r.warnings).toEqual([]);
        }
      }
    });
  }

  // ---- 3. random Fuse options + random QoL settings, random order ------------------------------------------
  const rnd = mulberry32(0x5eed2026);
  const randomCases = Array.from({ length: RANDOM_LISTED }, (_, i) => {
    const options = randomFuseOptions(rnd);
    const qol = randomQol(rnd);
    const order = rnd() < 0.5 ? ('fuse-then-qol' as const) : ('qol-then-fuse' as const);
    const seed = (Math.floor(rnd() * 4294967296) - 2147483648) | 0;
    return { i, s: { fuse: { seed, options }, qol, order, patches: { mode: 'none' }, diamond: null } as CombinedSettings };
  });
  for (const { i, s } of randomCases) {
    itIn(i < RANDOM_RUNS, it)(`random settings #${i} (seed ${s.fuse.seed}, ${s.order})`, async () => {
      await check(`random #${i}`, s, { options: s.fuse.options, seed: s.fuse.seed }, qolOracleOptions(s.qol!));
    });
  }
  it('random settings mostly generate (failures, if any, matched the original)', () => {
    if (RANDOM_RUNS >= 10) expect(stats.ok).toBeGreaterThan(stats.failedAlike);
  });

  // ---- 4. relink with SDK sample tars, QoL off --------------------------------------------------------------
  it('relink: SDK sample tars with Fuse preset AreaSpicy, seed 99 (QoL off)', async () => {
    // Uploaded in reverse name order on purpose: Fuse links them sorted by file name.
    const objects: NamedFile[] = ['sound_hook_t2.tar', 'sound_filter_hit.tar'].map((n) => ({ name: n, bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk', n))) }));
    const s = plainPreset('fuse:AreaSpicy');
    s.fuse.seed = 99;
    s.patches = { mode: 'relink', objects };
    const r = await check('relink AreaSpicy 99', s, { preset: 'AreaSpicy', seed: 99 }, null);
    expect(r).not.toBeNull();
    const lines = fuseLinesOf(r!.spoiler);
    expect(lines.some((l) => l.startsWith('Mapping '))).toBe(true);
    expect(r!.spoiler).toContain('External patches: relink objects (in link order): sound_filter_hit.tar, sound_hook_t2.tar');
    expect(r!.rom.length).toBeGreaterThanOrEqual(0x800000);
  });

  it('relink + Double Chaos: four SDK tars with Fuse preset AreaExpert, seed 1234 (the original overlap, reproduced and reported)', async () => {
    const objects: NamedFile[] = ['sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2'].map((n) => ({
      name: n + '.tar',
      bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk', n + '.tar'))),
    }));
    const s = plainPreset('fuse:AreaExpert');
    expect(s.fuse.options.chaos).toBe('Double');
    s.fuse.seed = 1234;
    s.patches = { mode: 'relink', objects };
    const r = await check('relink AreaExpert 1234', s, { preset: 'AreaExpert', seed: 1234 }, null);
    expect(r).not.toBeNull();
    // docs/RELINK.md "Latent bug": appended data ends at 0x086512F0, DoubleChaos starts at rebased 0x086512DC.
    expect(r!.warnings.some((w) => w.includes('Double Chaos') && w.includes('0x086512F0') && w.includes('0x086512DC'))).toBe(true);
  });

  it('IPS before + after (small patches of our own) with combined preset CopperSoul 2026, seed 5, both orders', async () => {
    const before = ipsFile([[0x7ff000, [0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88]], [0x7ff800, 32, 0x5a]]);
    const after = ipsFile([[0x7ff100, [0xde, 0xad, 0xbe, 0xef]]]);
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      const s = { ...plainPreset('CopperSoul2026'), order };
      s.fuse.seed = 5;
      s.patches = { mode: 'ips', before: [{ name: 'before.ips', bytes: before }], after: [{ name: 'after.ips', bytes: after }] };
      const r = await check(`IPS CopperSoul2026 5 ${order}`, s, { preset: 'CopperSoul2026', seed: 5 }, { preset: 'CopperSoul' });
      expect(r).not.toBeNull();
      expect(r!.spoiler).toContain('External patches: IPS before randomizing: before.ips; IPS after randomizing: after.ips');
      if (order === 'fuse-then-qol') expect(Array.from(r!.rom.subarray(0x7ff100, 0x7ff104))).toEqual([0xde, 0xad, 0xbe, 0xef]);
    }
  });

  // ---- 5. output file names against both original pages ---------------------------------------------------
  it('output file names: CopperSoul 2026, seed 7, both orders, through both original UIs', async () => {
    const seed = 7;
    const romName = 'Castlevania - Aria of Sorrow (USA).gba';
    const ours = async (order: CombinedSettings['order']) => {
      const s = { ...plainPreset('CopperSoul2026'), order };
      s.fuse.seed = seed;
      return generateCombined(rom, s, engines, { identity: memoIdentity(rom) });
    };

    // Fuse -> QoL: the QoL page names the patched file after its input, Fuse's aosrand_<seed>.gba. Same name as ours.
    const F = await fuseOriginal(rom, { preset: 'CopperSoul2026', seed }, false, { mode: 'none' });
    if (!F.ok) throw new Error('Fuse failed');
    const A = await qh.patchViaUI(F.rom, { preset: 'CopperSoul', filename: F.filename });
    const a = await ours('fuse-then-qol');
    expect(F.filename).toBe(`aosrand_${seed}.gba`);
    expect(A.downloadName).toBe(`aosrand_${seed}_(csqol).gba`);
    expect(a.filename).toBe(A.downloadName);
    expect(same(a.rom, A.bytes)).toBe(true);

    // QoL -> Fuse: the last tool, Fuse, names the file aosrand_<seed>.gba. Ours keeps "_(csqol)" so the name says the
    // QoL patch is in it. The ROM bytes are the same; only the suggested name differs (documented).
    const Q = await qh.patchViaUI(rom, { preset: 'CopperSoul', filename: romName });
    expect(Q.downloadName).toBe('Castlevania - Aria of Sorrow (USA)_(csqol).gba');
    const B = await fuseOriginal(Q.bytes, { preset: 'CopperSoul2026', seed }, true, { mode: 'none' });
    if (!B.ok) throw new Error('Fuse failed');
    const b = await ours('qol-then-fuse');
    expect(B.filename).toBe(`aosrand_${seed}.gba`);
    expect(b.filename).toBe(`aosrand_${seed}_(csqol).gba`);
    expect(same(b.rom, B.rom)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Build and repository safety (no ROM needed)
// ---------------------------------------------------------------------------------------------------------

describe('public build: each vendor component resolves on its own (vendor/PERMISSIONS.json)', () => {
  const real = readVendorPermissions();
  const withGranted = (ids: string[]): VendorPermissions => ({
    components: real.components.map((c) => ({ ...c, permissionGranted: ids.includes(c.id) })),
  });
  // The imports src/ makes through @vendor, and which directory each one ends up in.
  const IMPORTS = {
    fuse: '@vendor/fuse/aosrando-opt-bundle.js',
    relink: '@vendor/fuse/relink-data/relink-data.json',
    templates: '@vendor/qol/templates.json',
    s2: '@vendor/qol/shanoa-s2-diff.json',
    palette: '@vendor/palettes/symphony-of-the-colors-v1.0.bps',
    diamond: '@vendor/diamond/availability.json',
  } as const;
  /** Vite's alias rule: the first entry whose `find` equals the import or is followed by "/" in it. */
  function resolveImport(aliases: VendorAlias[], id: string): string {
    const a = aliases.find((x) => id === x.find || id.startsWith(x.find + '/'));
    if (!a) throw new Error('no alias for ' + id);
    return a.replacement + id.slice(a.find.length);
  }
  function dirs(perms: VendorPermissions, publicBuild: boolean): Record<keyof typeof IMPORTS, string> {
    const aliases = vendorAliases(perms, publicBuild, ROOT);
    const out = {} as Record<keyof typeof IMPORTS, string>;
    for (const [k, id] of Object.entries(IMPORTS) as [keyof typeof IMPORTS, string][]) {
      const file = resolveImport(aliases, id);
      expect(fs.existsSync(file), file).toBe(true);
      out[k] = path.relative(ROOT, file).split(path.sep)[0]!;
    }
    return out;
  }
  const ALL = real.components.map((c) => c.id);

  it('PERMISSIONS.json names a build alias for every component and records every permission (2026-10-23) with its date and who confirmed it', () => {
    expect(ALL.sort()).toEqual(['diamond-fusecv-kaizo-graham', 'diamond-xanthus-room-effects', 'fuse-engine', 'fuse-relink-data', 'palette-symphony-of-the-colors', 'palette-symphony-of-the-colors-alt', 'qol-shanoa-assets', 'qol-templates']);
    for (const c of real.components) expect(c.buildAlias, c.id).toMatch(/^@vendor\//);
    for (const c of real.components as Array<VendorComponent & { permissionRecord?: { date?: string; confirmedBy?: string; evidence?: string } | null }>) {
      expect(c.permissionGranted, c.id).toBe(true);
      expect(c.permissionRecord?.date, c.id).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(c.permissionRecord?.confirmedBy, c.id).toBeTruthy();
      expect(c.permissionRecord?.evidence, c.id).toBeTruthy();
    }
  });

  it('private builds use vendor/; public builds use vendor/ exactly for the components with permission', () => {
    const V = 'vendor';
    const S = 'vendor-stub';
    expect(dirs(withGranted([]), false)).toEqual({ fuse: V, relink: V, templates: V, s2: V, palette: V, diamond: V });
    expect(dirs(withGranted([]), true)).toEqual({ fuse: S, relink: S, templates: S, s2: S, palette: S, diamond: S });
    // Before the fix a public build used vendor-stub/ for everything, even with every permission recorded.
    expect(dirs(withGranted(ALL), true)).toEqual({ fuse: V, relink: V, templates: V, s2: V, palette: V, diamond: V });
    expect(dirs(withGranted(['fuse-engine']), true)).toEqual({ fuse: V, relink: S, templates: S, s2: S, palette: S, diamond: S });
    expect(dirs(withGranted(['fuse-relink-data']), true)).toEqual({ fuse: S, relink: V, templates: S, s2: S, palette: S, diamond: S });
    // The QoL files mix both QoL components, so QoL needs both permissions.
    expect(dirs(withGranted(['qol-templates']), true)).toEqual({ fuse: S, relink: S, templates: S, s2: S, palette: S, diamond: S });
    expect(dirs(withGranted(['qol-templates', 'qol-shanoa-assets']), true)).toEqual({ fuse: S, relink: S, templates: V, s2: V, palette: S, diamond: S });
    // The two palette mods (JonataGuitar's v1.0, Masked Dedede's version based on it) are components of their own; the
    // folder needs both.
    expect(dirs(withGranted(['palette-symphony-of-the-colors']), true)).toEqual({ fuse: S, relink: S, templates: S, s2: S, palette: S, diamond: S });
    expect(dirs(withGranted(['palette-symphony-of-the-colors', 'palette-symphony-of-the-colors-alt']), true)).toEqual({ fuse: S, relink: S, templates: S, s2: S, palette: V, diamond: S });
    // Xanthus's room-effect templates (DiamondSoul) have their own permission.
    expect(dirs(withGranted(['diamond-xanthus-room-effects']), true)).toEqual({ fuse: S, relink: S, templates: S, s2: S, palette: S, diamond: V });
    // Unclaimed paths under @vendor fall back to the stubs in a public build.
    expect(resolveImport(vendorAliases(withGranted(ALL), true, ROOT), '@vendor/other/x.json')).toBe(path.join(ROOT, 'vendor-stub').replace(/\\/g, '/') + '/other/x.json');
    // A component without a build alias is an error, not a silent fallback.
    expect(() => vendorAliases({ components: [{ id: 'x', permissionGranted: true } as VendorComponent] }, true, ROOT)).toThrow(/buildAlias/);
  });

  it('vite.config.ts uses these aliases for PUBLIC_BUILD=1: every permission recorded, so vendor/ for every component, no source maps, and the guard passes', async () => {
    const prev = process.env.PUBLIC_BUILD;
    process.env.PUBLIC_BUILD = '1';
    let cfg: Awaited<ReturnType<typeof resolveConfig>>;
    try {
      cfg = await resolveConfig({ configFile: path.join(ROOT, 'vite.config.ts'), logLevel: 'silent' }, 'build', 'production');
    } finally {
      if (prev === undefined) delete process.env.PUBLIC_BUILD;
      else process.env.PUBLIC_BUILD = prev;
    }
    const got = (cfg.resolve.alias as VendorAlias[]).filter((a) => typeof a.find === 'string' && a.find.startsWith('@vendor'));
    const want = vendorAliases(real, true);
    // (compared as real paths: the project lives under a redirected AppData path with two spellings)
    const norm = (xs: VendorAlias[]) => xs.map((a) => [a.find, fs.realpathSync.native(a.replacement)]);
    expect(norm(got)).toEqual(norm(want));
    // Every permission is recorded, so every component's prefix points into vendor/; only the catch-all stays a stub.
    const realRoot = fs.realpathSync.native(ROOT);
    expect(norm(got).map(([find, dir]) => [find, path.relative(realRoot, dir!).split(path.sep)[0]])).toEqual(
      want.map((a) => [a.find, a.find === '@vendor' ? 'vendor-stub' : 'vendor']),
    );
    // every import src/ makes through @vendor resolves to an existing vendor/ file
    for (const id of [...Object.values(IMPORTS), '@vendor/qol/data.json', '@vendor/diamond/roomEffects.json', '@vendor/diamond/kaizoGraham/graham_kaizo20250930.tar']) {
      const file = resolveImport(want, id);
      expect(fs.existsSync(file), id).toBe(true);
      expect(path.relative(ROOT, file).split(path.sep)[0], id).toBe('vendor');
    }
    expect(path.basename(cfg.build.outDir)).toBe('dist-public');
    expect(cfg.build.sourcemap).toBe(false); // the public site ships no source maps

    const guard = spawnSync(process.execPath, [path.join(ROOT, 'tools/check-public-release.mjs')], { encoding: 'utf8' });
    expect(guard.status, guard.stderr).toBe(0);
    expect(guard.stdout).toContain('All vendor components have recorded permission.');
  });
});

describe('repository: third-party material only where vendor/PERMISSIONS.json declares it', () => {
  const GUARD = path.join(ROOT, 'tools/check-public-release.mjs');
  type PrivateFile = { path: string; blocked: boolean; reason: string };
  const privateFiles = (dir: string): PrivateFile[] => {
    const r = spawnSync(process.execPath, [GUARD, '--repo', dir, '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    expect(r.status, r.stderr).not.toBe(2);
    return JSON.parse(r.stdout) as PrivateFile[];
  };

  it('check-public-release --repo flags private paths in a copy of the repository', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-repo-'));
    try {
      const put = (rel: string, text = 'x') => {
        fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
        fs.writeFileSync(path.join(tmp, rel), text);
      };
      put('src/core/rom.ts');
      put('docs/re/qol-blobs/manifest.json');
      put('vendor/README.md');
      let r = spawnSync(process.execPath, [GUARD, '--repo', tmp], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      put('tools/re/out-qol-blobs/s2/0x081604A8.bin');
      put('research/qol/index.html');
      put('vendor/qol/templates.json');
      put('vendor/qol/shanoa-s2.json');
      put('vendor/qol/shanoa-s2-diff.json');
      put('tools/re/out-golden/F.gba');
      r = spawnSync(process.execPath, [GUARD, '--repo', tmp], { encoding: 'utf8' });
      expect(r.status).toBe(1);
      const flagged = privateFiles(tmp).filter((f) => f.blocked).map((f) => f.path).sort();
      // vendor/qol has dacoyaqi's permission; the Shanoa blobs as extracted (Konami's bytes) are never published
      expect(flagged).toEqual(['research/qol/index.html', 'tools/re/out-golden/F.gba', 'tools/re/out-qol-blobs/s2/0x081604A8.bin', 'vendor/qol/shanoa-s2.json']);
      expect(privateFiles(tmp).find((f) => f.path === 'vendor/qol/templates.json')).toMatchObject({ blocked: false, reason: 'permission recorded' });
      // The RE write table and listing carry no bytes any more (qol-diffmap.js without --bytes), so they are not private.
      put('docs/re/qol-writes.json');
      put('docs/re/qol-code-listing.txt');
      expect(privateFiles(tmp).map((f) => f.path)).not.toContain('docs/re/qol-writes.json');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('no undeclared file carries the QoL patcher\'s code templates or Shanoa graphics', () => {
    // Fingerprints: 32-byte windows (every 16 bytes) of the template literals and the s2 blobs in vendor/qol, kept
    // when they have at least 6 distinct byte values. A binary file with one match, or a text file with 4 or more
    // (about 80 copied bytes; a short quote in the RE notes is fine), must be declared in "privatePaths".
    const W = 32;
    const needles = new Set<string>();
    const add = (b: Buffer) => {
      for (let i = 0; i + W <= b.length; i += 16) {
        const w = b.subarray(i, i + W);
        if (new Set(w).size >= 6) needles.add(w.toString('hex'));
      }
    };
    const T = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/qol/templates.json'), 'utf8')) as { templates: Record<string, { hex: string }> };
    for (const t of Object.values(T.templates)) for (const run of t.hex.split(/\{[^}]*\}/)) add(Buffer.from(run, 'hex'));
    const S = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/qol/shanoa-s2.json'), 'utf8')) as { blobs: [string, string][] };
    for (const [, b64] of S.blobs) add(Buffer.from(b64, 'base64'));
    expect(needles.size).toBeGreaterThan(1000);

    const matches = (hex: string, into: Set<string>) => {
      for (let i = 0; i + 2 * W <= hex.length; i += 2) {
        const w = hex.slice(i, i + 2 * W);
        if (needles.has(w)) into.add(w);
      }
    };
    const declared = new Set(privateFiles(ROOT).map((f) => f.path));
    // The RE docs about the QoL patcher hold addresses, lengths, SHA-1s and disassembly text, not its bytes: they are
    // not declared private, and a single fingerprint in them fails (other text files may quote up to 3 windows).
    const STRICT = new Set(['docs/re/qol-writes.json', 'docs/re/qol-code-listing.txt', 'docs/re/qol-blobs/manifest.json', 'docs/re/qol-blobs/enums.json']);
    for (const p of STRICT) expect(declared.has(p), p).toBe(false);
    const SKIP_DIRS = new Set(['node_modules', '.git', '.tools']);
    const offenders: string[] = [];
    const walk = (abs: string, rel: string) => {
      for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
        const r = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) walk(path.join(abs, d.name), r);
          continue;
        }
        if (declared.has(r)) continue;
        const buf = fs.readFileSync(path.join(abs, d.name));
        const found = new Set<string>();
        const binary = /\.(bin|o|tar|gba|sav)$/i.test(d.name) || buf.subarray(0, 8192).some((x) => x < 9 || (x > 13 && x < 32 && x !== 27));
        if (binary) matches(buf.toString('hex'), found);
        else {
          const latin = buf.toString('latin1');
          const text = latin.toLowerCase();
          for (const run of text.match(/[0-9a-f]{64,}/g) ?? []) matches(run, found); // hex dumps
          const words = text.match(/(?<=\s)[0-9a-f]{4}(?=\s)/g); // disassembly listings: one halfword per line
          if (words && words.length >= 16) matches(words.join(''), found);
          for (const m of latin.matchAll(/[A-Za-z0-9+/]{64,}={0,2}/g)) matches(Buffer.from(m[0], 'base64').toString('hex'), found); // base64
        }
        if (found.size >= (binary || STRICT.has(r) ? 1 : 4)) offenders.push(`${r} (${found.size} fingerprints)`);
      }
    };
    walk(ROOT, '');
    expect(offenders, 'files with QoL material that vendor/PERMISSIONS.json "privatePaths" does not list').toEqual([]);
  });
});

describe('dev server: no cross-site access to local files (vite.config.ts guard)', () => {
  let tmp: string;
  let secretFile: string;
  let server: ViteDevServer | undefined;
  let port = 0;

  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-dev-'));
    secretFile = path.join(tmp, 'outside.txt');
    fs.writeFileSync(secretFile, 'SECRET-OUTSIDE-ROOT');
    server = await createServer({
      configFile: path.join(ROOT, 'vite.config.ts'),
      cacheDir: path.join(tmp, 'vite-cache'),
      logLevel: 'silent',
      clearScreen: false,
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { port: 0, strictPort: false, watch: null },
    });
    await server.listen();
    port = (server.httpServer!.address() as AddressInfo).port;
  });
  afterAll(async () => {
    await server?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  type Reply = { status: number; headers: http.IncomingHttpHeaders; body: string };
  function get(target: string, headers: Record<string, string> = {}): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: 'localhost', port, path: target, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => {
          if (chunks.length < 64) chunks.push(c);
          else res.destroy(); // enough to judge, do not stream a whole ROM
        });
        const done = () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString('latin1') });
        res.on('end', done);
        res.on('close', done);
      });
      req.on('error', reject);
      req.end();
    });
  }
  /** An HMR WebSocket handshake; `token` = Vite's per-server WebSocket token (the page's client sends it). */
  function upgrade(origin: string, host = `localhost:${port}`, token: string | null = server!.config.webSocketToken): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: 'localhost',
        port,
        path: token === null ? '/' : `/?token=${encodeURIComponent(token)}`,
        headers: {
          host,
          origin,
          connection: 'Upgrade',
          upgrade: 'websocket',
          'sec-websocket-version': '13',
          'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'sec-websocket-protocol': 'vite-hmr',
        },
      });
      req.on('upgrade', (res, socket) => {
        socket.destroy();
        resolve(res.statusCode!);
      });
      req.on('response', (res) => {
        res.resume();
        resolve(res.statusCode!);
      });
      req.on('error', reject);
      req.end();
    });
  }
  const fsUrl = (file: string) => '/@fs/' + file.replace(/\\/g, '/').replace(/^\/+/, '');
  const EVIL = { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' };

  it('refuses the known server.fs bypasses for files outside the project', async () => {
    for (const q of ['?import&raw??', '?raw??', '?import&raw', '?raw', '?inline&import', '']) {
      for (const headers of [{}, EVIL]) {
        const r = await get(fsUrl(secretFile) + q, headers);
        expect(r.status, `${q} ${JSON.stringify(headers)}`).toBeGreaterThanOrEqual(400);
        expect(r.body).not.toContain('SECRET-OUTSIDE-ROOT');
      }
    }
    expect((await get('/src/core/version.ts?import&raw??')).status).toBe(400);
    expect((await get('/src\\core\\version.ts')).status).toBe(400);
    expect((await get('/%2e%2e/%2e%2e/package.json')).status).toBe(400);
  });

  it('sends no CORS header, and refuses cross-site requests and foreign Host headers (DNS rebinding)', async () => {
    const own = await get('/src/core/version.ts');
    expect(own.status).toBe(200);
    expect(own.body).toContain('APP_NAME');
    expect(own.headers['access-control-allow-origin']).toBeUndefined();
    const cross = await get('/src/core/version.ts', EVIL);
    expect(cross.status).toBe(403);
    expect(cross.headers['access-control-allow-origin']).toBeUndefined();
    expect((await get('/src/core/version.ts', { host: `evil.example:${port}` })).status).toBe(403);
    // a top-level navigation from another site may still open the page
    expect((await get('/', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).status).toBe(200);
  });

  it('never serves the dev ROM pointer or the ROM to another site', async () => {
    for (const q of ['', '?raw', '?import&raw']) expect((await get('/.dev-rom-path' + q)).status, q).toBe(403);
    expect((await get('/.dev-rom-path?import&raw??')).status).toBe(400);
    expect((await get('/__dev/rom', EVIL)).status).toBe(403);
    expect((await get('/__dev/rom', { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'cors' })).status).toBe(403);
    if (HAVE_ROM) {
      const r = await get('/__dev/rom', { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' });
      expect(r.status).toBe(200);
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('accepts the HMR WebSocket only from its own origin', async () => {
    expect(await upgrade(`http://localhost:${port}`)).toBe(101);
    // Our guard refuses foreign origins and hosts before Vite sees them, even with the right token.
    expect(await upgrade('https://evil.example')).toBe(403);
    expect(await upgrade(`http://evil.example:${port}`, `evil.example:${port}`)).toBe(403);
    // Vite 5.4.12+ also requires its WebSocket token (CVE-2025-24010); without it even the own origin gets 400.
    expect(await upgrade(`http://localhost:${port}`, `localhost:${port}`, null)).toBe(400);
    expect(await upgrade(`http://localhost:${port}`, `localhost:${port}`, 'not-the-token')).toBe(400);
  });

  it('guardRequest: unit cases', () => {
    const req = (url: string, headers: Record<string, string> = {}) => guardRequest({ url, method: 'GET', headers: { host: 'localhost:5173', ...headers } });
    expect(req('/')).toBeNull();
    expect(req('/?devrom&seed=5&v=20260531')).toBeNull();
    expect(req('/src/main.tsx')).toBeNull();
    expect(req('/@vite/client')).toBeNull();
    expect(req('/@react-refresh')).toBeNull();
    expect(req('/node_modules/.vite/deps/react.js?v=1234')).toBeNull();
    expect(req('/vendor/fuse/aosrando-opt-bundle.js?url')).toBeNull();
    expect(req(fsUrl(path.join(ROOT, 'src/main.tsx')))).toBeNull();
    expect(req('/__dev/rom')).toBeNull();
    expect(req('/.dev-rom-path')?.[0]).toBe(403);
    expect(req('/.tools/node/node.exe')?.[0]).toBe(403);
    expect(req('/tools/re/out-x/F.gba')?.[0]).toBe(403);
    expect(req(fsUrl(secretFile) + '?raw')?.[0]).toBe(403);
    expect(req('/@id/' + secretFile.replace(/\\/g, '/') + '?import&raw')?.[0]).toBe(403);
    expect(req('/C:/Windows/win.ini?raw')?.[0]).toBe(403);
    expect(req('/src/core/version.ts?import&raw??')?.[0]).toBe(400);
    expect(req('/src/core/version.ts#x')?.[0]).toBe(400);
    expect(req('/src/core/version.ts%23x')?.[0]).toBe(400);
    expect(req('/__dev/../../package.json')?.[0]).toBe(400);
    expect(req('/@vite/%2e%2e/%2e%2e/x.txt')?.[0]).toBe(400);
    expect(req('/', { host: 'evil.example' })?.[0]).toBe(403);
    expect(req('/', { host: '127.0.0.1:5173' })).toBeNull();
    expect(req('/', { host: '[::1]:5173' })).toBeNull();
    expect(req('/', { host: 'app.localhost:5173' })).toBeNull();
    expect(req('/src/main.tsx', { origin: 'https://evil.example' })?.[0]).toBe(403);
    expect(req('/src/main.tsx', { origin: 'http://localhost:5173' })).toBeNull();
    expect(isAllowedHost(undefined)).toBe(false);
    expect(isAllowedHost('localhost.evil.example')).toBe(false);
  });
});
