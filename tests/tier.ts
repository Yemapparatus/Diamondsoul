// tests/tier.ts - the test tiers: every sample size of the heavy test files in one place (docs/TESTING.md section 3;
// docs/speedup/PLAN.md rank 17, user decision D3).
//
//   AOS_TEST_TIER = quick | full | exhaustive      unset = full
//
// The check commands set it (check:quick and check:mod: quick; check:full and check:reference: full;
// `check:full -- --exhaustive`: exhaustive), so an agent's shell cannot weaken a full run by accident.
//
// FULL is exactly the suite as it was before the tiers existed (2026-10-21): the same seeds, case counts and test
// names. tests/inventory/full-tier.json freezes it, together with every test ID of the full tier, and
// tests/tier-inventory.test.ts fails when the full tier would shrink (guardrail G1). Changing a FULL value is a
// deliberate act: the frozen inventory has to be rewritten with it (node tools/check/inventory.mjs write).
//
// QUICK samples: fewer seeds, fewer random cases, every n-th preset or option config. A test it leaves out is still
// registered, as skipped under its full-tier name (itIn below), so the quick run lists what it did not run. A test that
// loops over cases inside itself runs fewer of them, and its name says how many where it always did.
//
// The old knobs still override one size each, in every tier (the check commands remove them for the full and the
// reference run): E2E_RANDOM=<n> random e2e combinations, RELINK_FUZZ=<n> random relink sets, QOL_FUZZ=<n> raises the
// QoL case counts as it always did (and sets the 500-case test to n), FUSE_FULL=1 every golden Fuse run.
//
// Plain TypeScript with no imports: tools/check/inventory.mjs loads this file with Node's own type stripping.

export type TestTier = 'quick' | 'full' | 'exhaustive';
export const TEST_TIERS: readonly TestTier[] = ['quick', 'full', 'exhaustive'];

export interface TierSizes {
  /** tests/e2e.test.ts: ours == the originals composed. */
  e2e: {
    /** section 1: the seeds of each combined preset (both orders each). */
    combinedSeeds: readonly number[];
    /** section 2: every n-th Fuse-only preset (1 = all ten). */
    fuseOnlyStride: number;
    /** section 2: the seeds each Fuse-only preset runs. */
    fuseOnlySeeds: readonly number[];
    /** section 3: random settings combinations. */
    random: number;
  };
  /** tests/fuse.test.ts: the golden Fuse outputs. */
  fuse: {
    /** golden preset runs per preset: 'pair' = two seeds spread over the 20 (today's default), 'one', 'all' (20). */
    presetRuns: 'one' | 'pair' | 'all';
    /** every n-th option config (1 = all). */
    optionStride: number;
    /** golden runs per option config: 'one' (today's default) or 'all' (3). */
    optionRuns: 'one' | 'all';
  };
  /** tests/relink.test.ts: random relink sets against the original relinker. */
  relink: { random: number };
  /**
   * tests/qol.test.ts: case counts (synthetic ROM, then the real ROM; memoRandom: the random settings of the oracle
   * harness's CRC32-memo check, per ROM).
   */
  qol: { synthRandom: number; synthRaw: number; synthRenamer: number; realRaw: number; realRenamer: number; realRandom: number; memoRandom: number };
  /** tests/qol-fuse.test.ts: Fuse seeds per preset and random QoL combinations per Fuse output. */
  qolFuse: { seeds: readonly number[]; perOutput: number };
  /** tests/pipeline.test.ts: real-ROM seeds of each combined preset. */
  pipeline: { seeds: readonly number[] };
  /** tests/palette.test.ts: real-ROM seeds with the palette mod. */
  palette: { seeds: readonly number[]; fuseAloneSeeds: readonly number[] };
}

/** The full tier: today's suite, value for value. Frozen in tests/inventory/full-tier.json. */
export const FULL: TierSizes = {
  e2e: { combinedSeeds: [0, 3, 4, -98765, 2147483647], fuseOnlyStride: 1, fuseOnlySeeds: [11, -31337], random: 30 },
  fuse: { presetRuns: 'pair', optionStride: 1, optionRuns: 'one' },
  relink: { random: 30 },
  qol: { synthRandom: 100, synthRaw: 30, synthRenamer: 20, realRaw: 60, realRenamer: 40, realRandom: 500, memoRandom: 20 },
  qolFuse: { seeds: [0, 1, 2], perOutput: 50 },
  pipeline: { seeds: [0, 3, -77] },
  palette: { seeds: [0, 2, 4], fuseAloneSeeds: [0, 3] },
};

/** The quick tier: a sample of every group (about 2 min for the heavy files with a warm oracle cache). */
export const QUICK: TierSizes = {
  e2e: { combinedSeeds: [0], fuseOnlyStride: 3, fuseOnlySeeds: [11], random: 3 },
  fuse: { presetRuns: 'one', optionStride: 3, optionRuns: 'one' },
  relink: { random: 5 },
  qol: { synthRandom: 20, synthRaw: 10, synthRenamer: 5, realRaw: 10, realRenamer: 10, realRandom: 50, memoRandom: 3 },
  qolFuse: { seeds: [0], perOutput: 10 },
  pipeline: { seeds: [0] },
  palette: { seeds: [0], fuseAloneSeeds: [0] },
};

/** The exhaustive tier (before public builds, at least weekly): every golden run, bigger random loops. */
export const EXHAUSTIVE: TierSizes = {
  e2e: { combinedSeeds: FULL.e2e.combinedSeeds, fuseOnlyStride: 1, fuseOnlySeeds: FULL.e2e.fuseOnlySeeds, random: 100 },
  fuse: { presetRuns: 'all', optionStride: 1, optionRuns: 'all' },
  relink: { random: 100 },
  // QOL_FUZZ=5000, as `check:full -- --exhaustive` always ran it
  qol: { synthRandom: 1000, synthRaw: 250, synthRenamer: 200, realRaw: 500, realRenamer: 500, realRandom: 5000, memoRandom: 20 },
  qolFuse: { seeds: FULL.qolFuse.seeds, perOutput: 500 },
  pipeline: { seeds: FULL.pipeline.seeds },
  palette: { seeds: FULL.palette.seeds, fuseAloneSeeds: FULL.palette.fuseAloneSeeds },
};

const BY_TIER: Record<TestTier, TierSizes> = { quick: QUICK, full: FULL, exhaustive: EXHAUSTIVE };

type Env = Record<string, string | undefined>;

/** The tier of this run: AOS_TEST_TIER, unset = full. An unknown value is an error (a typo never weakens a run). */
export function testTier(env: Env = process.env): TestTier {
  const v = (env.AOS_TEST_TIER ?? '').trim().toLowerCase();
  if (!v) return 'full';
  if ((TEST_TIERS as readonly string[]).includes(v)) return v as TestTier;
  throw new Error(`AOS_TEST_TIER=${env.AOS_TEST_TIER}: one of ${TEST_TIERS.join(', ')} (docs/TESTING.md section 3)`);
}

const clone = (s: TierSizes): TierSizes => JSON.parse(JSON.stringify(s)) as TierSizes;
const num = (v: string | undefined): number | null => {
  if (v === undefined || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * The sizes of this run: the tier's, with the old knobs applied (E2E_RANDOM, RELINK_FUZZ, QOL_FUZZ, FUSE_FULL). Their
 * effect is the one they always had: E2E_RANDOM and RELINK_FUZZ set their count; QOL_FUZZ=n raises each QoL count to
 * n / (5, 20, 25, 10, 10) and the per-output count to n / 10 (never below the tier's), and sets the random test to n;
 * FUSE_FULL=1 runs every golden Fuse run.
 */
export function tierSizes(env: Env = process.env): TierSizes {
  const s = clone(BY_TIER[testTier(env)]);
  const e2e = num(env.E2E_RANDOM);
  if (e2e !== null) s.e2e.random = Math.max(0, e2e | 0);
  const relink = num(env.RELINK_FUZZ);
  if (relink !== null) s.relink.random = relink;
  const fuzz = num(env.QOL_FUZZ) || 0;
  if (fuzz) {
    const q = s.qol;
    q.synthRandom = Math.max(q.synthRandom, Math.floor(fuzz / 5));
    q.synthRaw = Math.max(q.synthRaw, Math.floor(fuzz / 20));
    q.synthRenamer = Math.max(q.synthRenamer, Math.floor(fuzz / 25));
    q.realRaw = Math.max(q.realRaw, Math.floor(fuzz / 10));
    q.realRenamer = Math.max(q.realRenamer, Math.floor(fuzz / 10));
    q.realRandom = fuzz;
    s.qolFuse.perOutput = Math.max(s.qolFuse.perOutput, Math.floor(fuzz / 10));
  }
  if (!!env.FUSE_FULL && env.FUSE_FULL !== '0') s.fuse = { presetRuns: 'all', optionStride: 1, optionRuns: 'all' };
  return s;
}

/** This run's tier and sizes (read once when a test file loads). */
export const TIER: TestTier = testTier();
export const SIZES: TierSizes = tierSizes();

/** True for every `stride`-th index (0, stride, 2 * stride, ...); stride 1 keeps all. */
export function everyNth(stride: number): (i: number) => boolean {
  const k = Math.max(1, Math.floor(stride));
  return (i: number) => i % k === 0;
}

/**
 * `it` when the test belongs to this run's tier, else `it.skip`: a test the quick tier leaves out is registered under
 * its full-tier name and reported as skipped. Usage: `itIn(keep, it)(name, fn, timeout)`.
 */
export function itIn<T extends { skip: unknown }>(keep: boolean, it: T): T {
  return keep ? it : (it.skip as unknown as T);
}
