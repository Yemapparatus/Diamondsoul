// Fuse adapter (Node, XmlLiteParser, no jsdom) against the real-ROM golden data and the original
// code oracle tools/re/fuse-headless.js. Needs AOS_ROM (the developer's own dump); skipped otherwise.
//   full tier   : every preset x 2 seeds + every option config x 1 seed (deterministic sample)
//   quick tier  : every preset x 1 seed + every 3rd option config (the others listed as skipped)
//   FUSE_FULL=1 : all 600 preset runs + all 318 option runs (also the exhaustive tier)
//   (tests/tier.ts, AOS_TEST_TIER)
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createFuseEngine, fuseChecksumOf, FUSE_CLEAN_CHECKSUM, FUSE_CHECKSUM_WARNING_PREFIX, type FuseCoreEngine } from '../src/engines/fuse/index';
import type { FuseGenerateResult, NamedFile } from '../src/engines/types';
import { SIZES, everyNth, itIn } from './tier';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ROM_PATH = process.env.AOS_ROM;
const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');

interface GoldenRun {
  seed: number;
  ok: boolean;
  query?: string;
  filename: string;
  output: { size: number; sha1: string };
  spoiler: { lines: number; sha1: string; log?: string[] };
}
interface GoldenFile<T> {
  results: T[];
}
const goldenPresets = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/golden/fuse-presets.json'), 'utf8')) as GoldenFile<{ preset: string; runs: GoldenRun[] }>;
const goldenOptions = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/golden/fuse-options.json'), 'utf8')) as GoldenFile<{
  config: string;
  query: Record<string, string>;
  runs: GoldenRun[];
}>;

const sha1 = (b: Uint8Array | string): string => createHash('sha1').update(b).digest('hex');

function expectGolden(res: FuseGenerateResult, g: GoldenRun, label: string): void {
  expect(g.ok, `${label}: golden run must be a success`).toBe(true);
  expect(res.filename, label).toBe(g.filename);
  expect(res.rom.length, label).toBe(g.output.size);
  if (g.spoiler.log) expect(res.spoiler, `${label}: spoiler`).toEqual(g.spoiler.log);
  expect(sha1(res.spoiler.join('\n')), `${label}: spoiler sha1`).toBe(g.spoiler.sha1);
  expect(sha1(res.rom), `${label}: output sha1`).toBe(g.output.sha1);
}

/**
 * Deterministic sample: two seeds per preset spread over the 20 golden seeds (incl. 0, -1, int32 min/max); the quick
 * tier runs the first of the two, FUSE_FULL / the exhaustive tier all 20.
 */
function presetSeedIndices(i: number, n: number): number[] {
  if (SIZES.fuse.presetRuns === 'all') return [...Array(n).keys()];
  const a = i % n;
  const b = (i * 7 + 13) % n;
  const pair = a === b ? [a, (a + 1) % n] : [a, b];
  return SIZES.fuse.presetRuns === 'one' ? pair.slice(0, 1) : pair;
}
const optionKept = everyNth(SIZES.fuse.optionStride);

describe.skipIf(!ROM_PATH)('Fuse adapter reproduces the golden outputs (AOS_ROM)', () => {
  let engine: FuseCoreEngine;
  let rom: Uint8Array;
  let presetOptions: Map<string, Record<string, string>>;

  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH as string));
    engine = await createFuseEngine({ bundleText });
    presetOptions = new Map(engine.describe().presets.map((p) => [p.name, p.options]));
  });

  it('checksum of the clean ROM is 0x8EC1D811 (Fuse se() == our TypeScript copy)', () => {
    expect(engine.checksum(rom)).toBe(FUSE_CLEAN_CHECKSUM);
    expect(fuseChecksumOf(rom)).toBe(FUSE_CLEAN_CHECKSUM);
    const patched = rom.slice();
    patched[0x1234] ^= 0xff;
    expect(engine.checksum(patched)).toBe(fuseChecksumOf(patched));
    expect(engine.checksum(patched)).not.toBe(FUSE_CLEAN_CHECKSUM);
  });

  goldenPresets.results.forEach((entry, i) => {
    const idx = presetSeedIndices(i, entry.runs.length);
    it(`preset ${entry.preset} (seeds ${idx.map((k) => entry.runs[k].seed).join(', ')})`, async () => {
      const options = presetOptions.get(entry.preset);
      expect(options, `preset ${entry.preset} known to the bundle`).toBeDefined();
      for (const k of idx) {
        const g = entry.runs[k];
        const res = await engine.generate({ rom, settings: { seed: g.seed, options: options as Record<string, string> } });
        expect(res.warnings).toEqual([]);
        expectGolden(res, g, `${entry.preset} seed ${g.seed}`);
      }
    });
  });

  goldenOptions.results.forEach((entry, j) => {
    const idx = SIZES.fuse.optionRuns === 'all' ? [...entry.runs.keys()] : [j % entry.runs.length];
    itIn(optionKept(j), it)(`option config ${entry.config} (seeds ${idx.map((k) => entry.runs[k].seed).join(', ')})`, async () => {
      for (const k of idx) {
        const g = entry.runs[k];
        const res = await engine.generate({ rom, settings: { seed: g.seed, options: entry.query } });
        expect(res.warnings).toEqual([]);
        expectGolden(res, g, `${entry.config} seed ${g.seed}`);
      }
    });
  });

  it('seed edge cases: 0, -1, int32 min/max match golden runs and file names', async () => {
    const normal = goldenPresets.results.find((r) => r.preset === 'Normal');
    for (const seed of [0, -1, -2147483648, 2147483647]) {
      const g = normal?.runs.find((r) => r.seed === seed);
      expect(g, `golden Normal run for seed ${seed}`).toBeDefined();
      const res = await engine.generate({ rom, settings: { seed, options: {} } });
      expect(res.filename).toBe(`aosrand_${seed}.gba`);
      expectGolden(res, g as GoldenRun, `Normal seed ${seed}`);
    }
    for (const bad of [2147483648, -2147483649, 1.5, Number.NaN]) {
      await expect(engine.generate({ rom, settings: { seed: bad, options: {} } })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }
  });

  it('warns (and behaves like Fuse) on unknown option keys/values and on a non-clean input', async () => {
    const g = goldenOptions.results.find((r) => r.config === 'default')?.runs.find((r) => r.seed === 0) as GoldenRun;
    // logic=Bogus falls back to the default AreaTechTiers2 like the page (docs/re/fuse-pipeline.md §5.1).
    const res = await engine.generate({ rom, settings: { seed: 0, options: { logic: 'Bogus', nope: '1' } } });
    expectGolden(res, g, 'defaults with bogus values');
    expect(res.warnings.some((w) => w.includes('"nope"'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('"Bogus"') && w.includes('AreaTechTiers2'))).toBe(true);
    const dirty = rom.slice();
    dirty[0x7fffff] ^= 1;
    const res2 = await engine.generate({ rom: dirty, settings: { seed: 0, options: {} } });
    expect(res2.warnings.some((w) => w.startsWith(FUSE_CHECKSUM_WARNING_PREFIX))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// IPS before/after: our adapter vs the original-code oracle (engine 'direct', same Fuse mt/$t)
// ---------------------------------------------------------------------------------------------

/** Tiny IPS writer for hand-built test patches. */
function ips(records: Array<{ off: number; data?: number[]; rle?: { count: number; value: number } }>, eofSize?: number): Uint8Array {
  const out: number[] = [...'PATCH'].map((c) => c.charCodeAt(0));
  const u24 = (v: number) => out.push((v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const u16 = (v: number) => out.push((v >>> 8) & 255, v & 255);
  for (const r of records) {
    u24(r.off);
    if (r.rle) {
      u16(0);
      u16(r.rle.count);
      out.push(r.rle.value);
    } else {
      u16(r.data!.length);
      out.push(...r.data!);
    }
  }
  out.push(0x45, 0x4f, 0x46);
  if (eofSize !== undefined) u24(eofSize);
  return Uint8Array.from(out);
}

describe.skipIf(!ROM_PATH)('Fuse adapter IPS handling equals the original (AOS_ROM)', () => {
  // CommonJS oracle running the original bundle (node:vm + jsdom DOMParser).
  // through the oracle cache (tools/re/cache, docs/re/oracle-cache.md; AOS_ORACLE_CACHE)
  const fh = require(path.join(ROOT, 'tools/re/cache/fuse-headless.cjs')) as {
    generate(o: unknown): Promise<{ rom: Uint8Array; filename: string; log: { generationConsole: string[] } }>;
  };
  let engine: FuseCoreEngine;
  let rom: Uint8Array;
  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH as string));
    engine = await createFuseEngine({ bundleText });
  });

  const plain = ips([{ off: 0x7f0000, data: [1, 2, 3, 4, 5, 6, 7, 8] }, { off: 0x7f0100, data: [0xaa] }]);
  const rle = ips([{ off: 0x7f1000, rle: { count: 0x40, value: 0x5a } }, { off: 0x7f2000, data: [9, 9] }]);
  const grow = ips([{ off: 0x7f3000, data: [0x11, 0x22] }], 0x800010); // EOF + size: resize up
  const shrink = ips([{ off: 0x10, rle: { count: 4, value: 0 } }], 0x7ffff0); // EOF + size: truncate
  const beyond = ips([{ off: 0x800004, data: [0xde, 0xad] }]); // record past the end grows the image
  const bad = Uint8Array.from([0x50, 0x41, 0x54, 0x43, 0x58, 0, 0, 0]); // "PATCX": rejected, skipped
  const truncated = Uint8Array.from([...'PATCH'].map((c) => c.charCodeAt(0)).concat([0x7f, 0, 0, 0, 5, 1])); // UnexpectedEnd

  const cases: Array<{ name: string; seed: number; options: Record<string, string>; before: NamedFile[]; after: NamedFile[] }> = [
    { name: 'plain + RLE before, grow after', seed: 7, options: {}, before: [{ name: 'a.ips', bytes: plain }, { name: 'b.ips', bytes: rle }], after: [{ name: 'c.ips', bytes: grow }] },
    { name: 'grow before, shrink + beyond after', seed: -77, options: { area: 'AreaRandom', boss: 'Dead-endShuffle' }, before: [{ name: 'g.ips', bytes: grow }], after: [{ name: 's.ips', bytes: shrink }, { name: 'x.ips', bytes: beyond }] },
    { name: 'malformed patches are skipped', seed: 12345, options: { enemy: 'RandomPM20' }, before: [{ name: 'bad.ips', bytes: bad }, { name: 'a.ips', bytes: plain }], after: [{ name: 't.ips', bytes: truncated }, { name: 'r.ips', bytes: rle }] },
  ];

  for (const c of cases) {
    it(c.name, async () => {
      const ours = await engine.generate({ rom, settings: { seed: c.seed, options: c.options }, patches: { mode: 'ips', before: c.before, after: c.after } });
      const query = ['seed=' + c.seed, ...Object.entries(c.options).map(([k, v]) => `${k}=${v}`)].join('&');
      const userPatches = [
        ...c.before.map((f) => ({ name: f.name, data: f.bytes, when: 'before' })),
        ...c.after.map((f) => ({ name: f.name, data: f.bytes, when: 'after' })),
      ];
      const ref = await fh.generate({ rom, query, engine: 'direct', userPatches });
      expect(ours.filename).toBe(ref.filename);
      expect(ours.spoiler).toEqual(ref.log.generationConsole);
      expect(ours.rom.length).toBe(ref.rom.length);
      expect(sha1(ours.rom)).toBe(sha1(ref.rom));
      const skipped = [...c.before, ...c.after].filter((f) => f.bytes === bad || f.bytes === truncated).map((f) => f.name);
      for (const n of skipped) expect(ours.warnings.some((w) => w.includes(`"${n}"`))).toBe(true);
    });
  }
});
