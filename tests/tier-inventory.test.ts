// Guardrail G1 for the test tiers (docs/TESTING.md section 3; docs/speedup/PLAN.md section 5 and rank 17; user
// decision D3): the full tier stays exactly the suite it was. tests/inventory/full-tier.json freezes every test ID of the
// full tier and every parameter it runs with (tests/tier.ts FULL, tools/emu/tier.mjs EMU_FULL). This file fails when
// the full tier shrank: a frozen parameter lowered, a frozen test no longer registered to run, a heavy test file that
// reads a sample-size knob around tests/tier.ts. New tests are listed, never a failure (record them with
// `node tools/check/inventory.mjs write`). check:full / check:reference also compare their own report with the frozen
// IDs (tools/check/check.mjs), so a test that is registered but skipped at run time counts as missing there.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EXHAUSTIVE, FULL, QUICK, SIZES, TIER, testTier, tierSizes, type TierSizes } from './tier';
import { DEFAULT_RUNNER } from '../tools/tool-paths.mjs';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(DEFAULT_RUNNER);
const frozen = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'inventory', 'full-tier.json'), 'utf8')) as {
  schema: number;
  params: { test: TierSizes; emu: Record<string, unknown> };
  counts: { tests: number; files: number };
  files: Record<string, string[]>;
};
const inventoryTool = () => import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools', 'check', 'inventory.mjs')).href) as Promise<Any>;
const emuTierModule = () => import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools', 'emu', 'tier.mjs')).href) as Promise<Any>;
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

const PRESET_RUNS = { one: 1, pair: 2, all: 3 } as const;
/** Every way `a` runs less than `b` (fewer cases, fewer seeds, a coarser stride): [] when a covers b. */
function weaker(a: TierSizes, b: TierSizes): string[] {
  const out: string[] = [];
  const nums: [string, number, number][] = [
    ['e2e.random', a.e2e.random, b.e2e.random],
    ['relink.random', a.relink.random, b.relink.random],
    ['qolFuse.perOutput', a.qolFuse.perOutput, b.qolFuse.perOutput],
    ...(Object.keys(b.qol) as (keyof TierSizes['qol'])[]).map((k): [string, number, number] => [`qol.${k}`, a.qol[k], b.qol[k]]),
    ['fuse.presetRuns', PRESET_RUNS[a.fuse.presetRuns], PRESET_RUNS[b.fuse.presetRuns]],
    ['fuse.optionRuns', a.fuse.optionRuns === 'all' ? 2 : 1, b.fuse.optionRuns === 'all' ? 2 : 1],
    // a stride: the larger, the fewer cases
    ['fuse.optionStride', -a.fuse.optionStride, -b.fuse.optionStride],
    ['e2e.fuseOnlyStride', -a.e2e.fuseOnlyStride, -b.e2e.fuseOnlyStride],
  ];
  for (const [k, x, y] of nums) if (!(x >= y)) out.push(`${k}: ${Math.abs(x)} < ${Math.abs(y)}`);
  const seeds: [string, readonly number[], readonly number[]][] = [
    ['e2e.combinedSeeds', a.e2e.combinedSeeds, b.e2e.combinedSeeds],
    ['e2e.fuseOnlySeeds', a.e2e.fuseOnlySeeds, b.e2e.fuseOnlySeeds],
    ['qolFuse.seeds', a.qolFuse.seeds, b.qolFuse.seeds],
    ['pipeline.seeds', a.pipeline.seeds, b.pipeline.seeds],
    ['palette.seeds', a.palette.seeds, b.palette.seeds],
    ['palette.fuseAloneSeeds', a.palette.fuseAloneSeeds, b.palette.fuseAloneSeeds],
  ];
  for (const [k, x, y] of seeds) for (const s of y) if (!x.includes(s)) out.push(`${k}: seed ${s} left out`);
  return out;
}

describe('the full tier is frozen (G1: tests/inventory/full-tier.json)', () => {
  it('the frozen inventory is well formed: every test file of the full tier is listed, and its counts add up', () => {
    expect(frozen.schema).toBe(1);
    const n = Object.values(frozen.files).reduce((s, x) => s + x.length, 0);
    expect(n).toBe(frozen.counts.tests);
    expect(Object.keys(frozen.files).length).toBe(frozen.counts.files);
    for (const f of Object.keys(frozen.files)) expect(fs.existsSync(path.join(ROOT, f)), `${f} (frozen) exists`).toBe(true);
    for (const [f, names] of Object.entries(frozen.files)) expect(new Set(names).size, `${f}: IDs unique`).toBe(names.length);
    // the files of the full tier that are not frozen yet (new files): listed, not a failure
    const files = fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.test.ts')).map((f) => `tests/${f}`);
    const fresh = files.filter((f) => !frozen.files[f]);
    if (fresh.length) console.log(`[G1] test files not in the frozen inventory yet: ${fresh.join(', ')} (node tools/check/inventory.mjs write)`);
  });

  it("the full tier's sample sizes are the frozen ones (tests/tier.ts FULL; AOS_TEST_TIER unset or 'full')", () => {
    expect(plain(FULL)).toEqual(frozen.params.test);
    expect(plain(tierSizes({}))).toEqual(frozen.params.test);
    expect(plain(tierSizes({ AOS_TEST_TIER: 'full' }))).toEqual(frozen.params.test);
    expect(testTier({})).toBe('full');
    expect(() => testTier({ AOS_TEST_TIER: 'qiuck' })).toThrow(/AOS_TEST_TIER/);
    // the exhaustive tier never runs less than the full one; the quick tier is a sample of it
    expect(weaker(EXHAUSTIVE, FULL)).toEqual([]);
    expect(weaker(QUICK, FULL).length).toBeGreaterThan(0);
    for (const k of ['combinedSeeds', 'fuseOnlySeeds'] as const) for (const s of QUICK.e2e[k]) expect(FULL.e2e[k]).toContain(s);
    for (const s of QUICK.pipeline.seeds) expect(FULL.pipeline.seeds).toContain(s);
    // the old knobs still work as they did: QOL_FUZZ raises, FUSE_FULL runs every golden run, E2E_RANDOM / RELINK_FUZZ set
    expect(tierSizes({ QOL_FUZZ: '5000' }).qol).toEqual(EXHAUSTIVE.qol);
    expect(tierSizes({ QOL_FUZZ: '50' }).qol).toEqual({ ...FULL.qol, realRandom: 50 });
    expect(tierSizes({ FUSE_FULL: '1' }).fuse).toEqual({ presetRuns: 'all', optionStride: 1, optionRuns: 'all' });
    expect(tierSizes({ FUSE_FULL: '0' }).fuse).toEqual(FULL.fuse);
    expect(tierSizes({ E2E_RANDOM: '7', RELINK_FUZZ: '9' })).toMatchObject({ e2e: { random: 7 }, relink: { random: 9 } });
  });

  it('the full emulator tier is the frozen one (tools/emu/tier.mjs EMU_FULL; AOS_EMU_TIER unset or full)', async () => {
    const t = await emuTierModule();
    expect(plain(t.EMU_FULL)).toEqual(frozen.params.emu);
    expect(plain(t.emuTierSettings({}))).toEqual(frozen.params.emu);
    expect(plain(t.emuTierSettings({ AOS_EMU_TIER: 'full' }))).toEqual(frozen.params.emu);
    expect(plain(t.emuTierSettings({ AOS_EMU_TIER: 'exhaustive' }))).toEqual(frozen.params.emu);
    // in the full tier every fight runs its whole budget
    for (const id of ['legion', 'balore', 'death']) expect(t.fightBudget(id, 1800, {})).toBe(1800);
    expect(t.fightBudget('legion', 1800, { AOS_EMU_TIER: 'quick' })).toBe(600);
    expect(t.fightBudget('balore', 1800, { AOS_EMU_TIER: 'quick' })).toBe(1800);
    // the scripts take their defaults from it
    const rs = fs.readFileSync(path.join(ROOT, 'tools', 'emu', 'scripts', 'ruleset-roms.mjs'), 'utf8');
    expect(rs).toMatch(/export const RULESET_SEEDS = \[\.\.\.EMU_FULL\.rulesetSeeds\]/);
    const all = fs.readFileSync(path.join(ROOT, 'tools', 'emu', 'scripts', 'diamond-all-smoke.mjs'), 'utf8');
    expect(all).toMatch(/\?\? EMU_FULL\.allFightFrames\)/);
  });

  it('this run does not weaken the full tier (in the full tier the sample-size knobs may only raise a size)', () => {
    if (TIER !== 'full') return; // the quick tier samples on purpose; the exhaustive tier runs more
    expect(weaker(SIZES, FULL), 'a sample-size knob (E2E_RANDOM, RELINK_FUZZ, ...) lowers the full tier in this run').toEqual([]);
  });

  it('the heavy test files take every sample size from tests/tier.ts (no knob read around it)', () => {
    const KNOB = /process\.env\.(E2E_RANDOM|RELINK_FUZZ|QOL_FUZZ|FUSE_FULL)\b/;
    const offenders = fs
      .readdirSync(path.join(ROOT, 'tests'))
      .filter((f) => f.endsWith('.test.ts'))
      .filter((f) => KNOB.test(fs.readFileSync(path.join(ROOT, 'tests', f), 'utf8')));
    expect(offenders).toEqual([]);
    for (const f of ['e2e', 'fuse', 'relink', 'qol', 'qol-fuse', 'pipeline', 'palette']) {
      expect(fs.readFileSync(path.join(ROOT, 'tests', `${f}.test.ts`), 'utf8'), f).toMatch(/from '\.\/tier'/);
    }
  });

  it('the comparison itself: a missing frozen ID fails, a new one does not; a run report counts only tests that ran', async () => {
    const inv = await inventoryTool();
    const frozenFiles = { 'tests/a.test.ts': ['s > one', 's > two'] };
    expect(inv.compareInventory(frozenFiles, { 'tests/a.test.ts': ['s > one', 's > two', 's > three'] })).toMatchObject({ ok: true, missing: [], added: ['tests/a.test.ts > s > three'] });
    expect(inv.compareInventory(frozenFiles, { 'tests/a.test.ts': ['s > one'] })).toMatchObject({ ok: false, missing: ['tests/a.test.ts > s > two'] });
    const report = {
      testResults: [
        {
          name: 'C:/x/tests/a.test.ts',
          assertionResults: [
            { ancestorTitles: ['s'], title: 'one', status: 'passed' },
            { ancestorTitles: ['s'], title: 'two', status: 'skipped' },
          ],
        },
      ],
    };
    expect(inv.idsFromReport(report)).toEqual({ 'tests/a.test.ts': ['s > one'] });
    expect(inv.compareInventory(frozenFiles, inv.idsFromReport(report)).missing).toEqual(['tests/a.test.ts > s > two']);
    expect(inv.idsFromList([{ name: 's > one', file: 'C:\\x\\tests\\a.test.ts' }, { name: 's > one', file: 'C:\\x\\tests\\a.test.ts' }])).toEqual({ 'tests/a.test.ts': ['s > one', 's > one #2'] });
  });

  // the collection needs the ROM and the emulator runner (else their tests are not registered) and takes about a minute
  // of one process (vitest list); the quick tier leaves it to the full one
  it.skipIf(TIER === 'quick' || !HAVE_EMU)('every frozen test of the full tier is still registered to run (vitest list at the full tier; needs AOS_ROM and the emulator)', async () => {
    const inv = await inventoryTool();
    const list = await inv.collectFullTier({ root: ROOT });
    const r = inv.compareInventory(frozen.files, inv.idsFromList(list));
    for (const l of inv.describeComparison(r)) console.log(l);
    expect(r.missing, 'frozen tests of the full tier that are no longer registered to run').toEqual([]);
  }, 600_000);
});
