// tools/emu/tier.mjs - the emulator tiers (docs/TESTING.md section 3; docs/EMULATOR-TESTS.md 14; docs/speedup/PLAN.md
// ranks 17 and 18, user decisions D3 and D5).
//
//   AOS_EMU_TIER = quick | full        unset = full ('exhaustive' runs the full tier)
//
// The check commands set it: check:quick runs no emulator at all; check:mod quick (--full-tier: full); check:full and
// check:reference full; check:matrix --tier quick|full (default full).
//
// FULL is today's emulator work and is frozen in tests/inventory/full-tier.json (tests/tier-inventory.test.ts fails if
// it shrinks): every all-mods fight runs its whole frame budget (1800 frames: the soak that finds rare slot exhaustion,
// lag and garbling), the ruleset matrix runs all three seeds, and every walk-in to a boss is played.
//
// QUICK, for the inner loop only (every round still ends with the full tier):
//   * all-mods fights (diamond-all-smoke.mjs) last at most 600 frames and stop early once every installed hook was
//     called in one frame and 4 samples in a row were clean; Balore and Headhunter keep their whole budget (Balore's
//     hands make their first wind-up choice only after his intro and some 400 frames; the Double Headhunter copy is not
//     up yet after 450 frames: the quick matrix of 2026-10-21 failed its probe on all 8 ROMs with an early stop);
//   * the ruleset matrix runs 1 seed;
//   * the fight-start state cache (tools/emu/cache/fight-states.mjs): the walk-in to a boss (mailbox teleport, door,
//     intro) is loaded from a state an earlier live run of the same ROM, runner, script and starting state saved.

/** The ruleset seeds of the full tier (ruleset-roms.mjs RULESET_SEEDS). */
const RULESET_SEEDS_FULL = Object.freeze([31337, 424242, 2026]);

export const EMU_TIERS = Object.freeze(['quick', 'full']);

/** The full tier: today's frame budgets and seeds. Frozen in tests/inventory/full-tier.json. */
export const EMU_FULL = Object.freeze({
  /** diamond-all-smoke.mjs --fight-frames default: frames per all-mods gym fight. */
  allFightFrames: 1800,
  /** the most frames an all-mods fight runs (null: the requested budget, always). */
  fightFrameCap: null,
  /** early stop of an all-mods fight (null: never). */
  earlyStop: null,
  /** targets that always run their whole budget. */
  longFights: Object.freeze([]),
  /** ruleset-smoke.mjs / ruleset-roms.mjs default seeds. */
  rulesetSeeds: RULESET_SEEDS_FULL,
  /** ruleset-smoke.mjs --combo-frames default. */
  comboFrames: 2400,
  /** the fight-start state cache (tools/emu/cache/fight-states.mjs). */
  fightStartStates: false,
});

export const EMU_QUICK = Object.freeze({
  allFightFrames: 1800,
  fightFrameCap: 600,
  earlyStop: Object.freeze({ cleanSamples: 4 }),
  longFights: Object.freeze(['balore', 'headhunter']),
  rulesetSeeds: Object.freeze([RULESET_SEEDS_FULL[0]]),
  comboFrames: 2400,
  fightStartStates: true,
});

/** The emulator tier of this process: AOS_EMU_TIER (quick | full | exhaustive = full), unset = full. */
export function emuTier(env = process.env) {
  const v = String(env.AOS_EMU_TIER ?? '').trim().toLowerCase();
  if (!v || v === 'full' || v === 'exhaustive') return 'full';
  if (v === 'quick') return 'quick';
  throw new Error(`AOS_EMU_TIER=${env.AOS_EMU_TIER}: quick or full (docs/TESTING.md section 3)`);
}

/** The settings of the tier in effect. */
export function emuTierSettings(env = process.env) {
  return emuTier(env) === 'quick' ? EMU_QUICK : EMU_FULL;
}

/**
 * The frames one all-mods fight may run: the requested budget in the full tier; in the quick tier at most
 * fightFrameCap, except for the long fights (Balore).
 */
export function fightBudget(target, requested, env = process.env) {
  const t = emuTierSettings(env);
  if (t.fightFrameCap == null || t.longFights.includes(target)) return requested;
  return Math.min(requested, t.fightFrameCap);
}
