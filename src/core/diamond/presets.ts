// DiamondSoul presets (the DiamondSoul card's preset list). DiamondSoul is opt-in: every normal combined preset
// keeps it off, except the combined "DiamondSoul" ruleset (src/core/presets.ts), which turns on "DiamondSoul
// ruleset" below (restructured on 2026-10-22: 15 mods, the retired switches out; 16 since 2026-10-24 with the armor
// per kill). "DiamondSoul (test)" is the earlier
// play-test set (dev builds only since 2026-10-20, without the switches retired since); the others are dev-only test
// variants. docs/DIAMONDSOUL.md "Using it" and "DiamondSoul rules".

import type { DiamondSettings, DsModId, DsParamValue } from '../../engines/types';
import { compactDiamondSettings, diamondSettingsEqual, normalizeDiamondSettings } from './settings';

export interface DiamondPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** Shown only in dev builds. */
  readonly devOnly: boolean;
  /**
   * The preset sets the DEBUG boss gym too (Kaizo Graham, Double Balore (stacked), Death phase 2 sickles, Legion
   * corpses: a test build that starts at that boss). Every other preset keeps the current gym settings.
   */
  readonly setsGym?: true;
  readonly settings: () => DiamondSettings;
}

/** The boss gym of the Kaizo Graham test preset: a new game goes straight to Graham's door with the late loadout. */
const GRAHAM_GYM: ModPatch = { gym: { params: { autoTarget: 'graham', loadout: 'late' } } };
/** The boss gym of the Double Balore test preset: a new game goes straight to Balore's door with the mid loadout (his stage). */
const BALORE_GYM: ModPatch = { gym: { params: { autoTarget: 'balore', loadout: 'mid' } } };
/** The boss gym of the Death phase 2 test preset: a new game goes straight to Death's door with the mid loadout (his stage). */
const DEATH_GYM: ModPatch = { gym: { params: { autoTarget: 'death', loadout: 'mid' } } };
/** The boss gym of the Legion test preset: a new game goes straight to Legion's door with the mid loadout (his stage). */
const LEGION_GYM: ModPatch = { gym: { params: { autoTarget: 'legion', loadout: 'mid' } } };

type ModPatch = Partial<Record<DsModId, { enabled?: boolean; params?: Record<string, DsParamValue> }>>;

function build(patch: ModPatch): DiamondSettings {
  const n = normalizeDiamondSettings({ enabled: true });
  for (const [id, p] of Object.entries(patch) as [DsModId, NonNullable<ModPatch[DsModId]>][]) {
    n.mods[id] = { enabled: p.enabled ?? true, params: { ...n.mods[id].params, ...(p.params ?? {}) } };
  }
  return compactDiamondSettings(n);
}

/**
 * The DiamondSoul ruleset (restructured on 2026-10-22 at the user's request; docs/DIAMONDSOUL.md "DiamondSoul
 * rules"): 16 mods (15 until the armor per kill joined on 2026-10-24), each at its production defaults (no gym, no
 * test-only value) unless set here:
 *  - Creaking Skull, Manticore, Great Armor and Big Golem: their challenge, ALWAYS a swarm of a random kind AND a
 *    windy-or-bouncy arena, both rolled per seed (no other boss has an arena effect or a swarm any more);
 *  - the regular-enemy speed rolls at the wild profile (about 25 % of the types faster, 25 % slower; +Sp / -Sp);
 *  - Double Headhunter (copy at 100 % HP), Hard-mode Death (the hard-mode rate) with Death phase 2: sickles (one every
 *    128 frames, the normal-mode rate, since 2026-11-06 at the site owner's request; 64 before), Legion: tough corpses
 *    (500 HP) with early lasers, Double Balore (stacked) (100 % HP), Kaizo Graham
 *    (final version, final form +25 %), Spiral DVD Chaos, the desperation snake, the second Julius (500 HP at 500 HP)
 *    and a new weapon and a new body armor at every boss kill (both fixed per seed by boss since 2026-10-24, the
 *    site owner's decision; Fuse's consumable stats (consumstat) stay off).
 * The combined "DiamondSoul" preset (src/core/presets.ts) also sets the Symphony of the Colors (Masked Dedede’s version) palette.
 */
const RULESET: ModPatch = {
  chaosDvd: {},
  chaosDesperation: {},
  enemySpeed: { params: { profile: 'wild' } },
  creakingSkull: { params: { swarm: 'random', roomEffect: 'random' } },
  manticore: { params: { swarm: 'random', roomEffect: 'random' } },
  greatArmor: { params: { swarm: 'random', roomEffect: 'random' } },
  bigGolem: { params: { swarm: 'random', roomEffect: 'random' } },
  doubleHeadhunter: {},
  deathSickles: { params: { level: 'hard' } },
  deathPhase2Sickles: { params: { rate: '128' } },
  legionCorpses: { params: { corpseHp: 500, earlyLasers: true } },
  doubleBaloreTogether: {},
  kaizoGraham: { params: { variant: 'final', finalSpeed: '25' } },
  juliusTwin: { params: { mode: 'twin', threshold: 500, twinHp: 500 } },
  weaponPerKill: {},
  armorPerKill: {},
};

/** Id of the DiamondSoul card preset the combined "DiamondSoul" ruleset turns on. */
export const DIAMOND_RULESET_PRESET_ID = 'ruleset';
/** Spiral DVD Chaos alone: the DiamondSoul part of the combined preset "DVD Coppersoul" (src/core/presets.ts). */
export const DIAMOND_DVD_PRESET_ID = 'dvd-chaos';

/**
 * The earlier play-test set ("DiamondSoul (test)", 2026-10-19): every list item on except the experimental Double
 * Headhunter and Double Balore; the Legion and Balore challenges and Graham always faster it had are retired
 * (2026-10-22). Kept as a dev-only preset (test fixtures and the "every mod at once" integration build on it); the
 * DiamondSoul ruleset above replaces it for play.
 */
const TEST_DEFAULTS: ModPatch = {
  chaosDvd: {},
  chaosDesperation: {},
  enemySpeed: {},
  greatArmor: {},
  bigGolem: {},
  deathSickles: {},
  juliusTwin: {},
  weaponPerKill: {},
};

/** Only the arena effect, for every boss that can have one (the four boss challenges). */
const ALL_BOSSES_EFFECT = (effect: string): ModPatch => ({
  creakingSkull: { params: { roomEffect: effect, swarm: 'off' } },
  manticore: { params: { roomEffect: effect, swarm: 'off' } },
  greatArmor: { params: { roomEffect: effect, swarm: 'off' } },
  bigGolem: { params: { roomEffect: effect, swarm: 'off' } },
});

export const DIAMOND_PRESETS: readonly DiamondPreset[] = [
  {
    id: 'off',
    label: 'Off',
    description: 'No DiamondSoul changes (the ROM is exactly the randomizer and QoL output).',
    devOnly: false,
    settings: () => ({ enabled: false }),
  },
  {
    id: DIAMOND_RULESET_PRESET_ID,
    label: 'DiamondSoul ruleset',
    description:
      'The DiamondSoul rules (the combined preset "DiamondSoul" also sets the randomizer, QoL and the Symphony of the Colors (Masked Dedede’s version) palette): Spiral DVD Chaos, the desperation snake, faster or slower regular enemy types (wild: about a quarter each, +Sp / -Sp), a random swarm plus a windy-or-bouncy arena for Creaking Skull, Manticore, Great Armor and Big Golem, Double Headhunter, hard-mode Death with sickles in his second form too (at the normal-mode rate), Legion with tough corpses and early lasers, Double Balore (stacked), Kaizo Graham (final form +25% speed), a second Julius with 500 HP and a new weapon and a new body armor at every boss kill.',
    devOnly: false,
    settings: () => build(RULESET),
  },
  {
    id: DIAMOND_DVD_PRESET_ID,
    label: 'Spiral DVD Chaos only',
    description:
      'Only Spiral DVD Chaos (the combined preset "DVD Coppersoul" also sets the CopperSoul 2026 randomizer and QoL): the Chaos core drifts and bounces off the screen edges while it fires its spiral. No desperation snake, nothing else.',
    devOnly: false,
    settings: () => build({ chaosDvd: {} }),
  },
  {
    id: 'test',
    label: 'DiamondSoul (test)',
    description:
      'The earlier play-test set (2026-10-19) without its retired switches, replaced by the DiamondSoul ruleset: Spiral DVD Chaos, the desperation snake, mild speed rolls, the Great Armor / Big Golem challenges, hard-mode Death, the second Julius and a new weapon at every kill. Double Headhunter and Double Balore (experimental) stay off.',
    devOnly: true,
    settings: () => build(TEST_DEFAULTS),
  },
  {
    id: 'test-all',
    label: 'DiamondSoul (test, with experimental)',
    description: 'As DiamondSoul (test), plus the experimental Double Headhunter (Double Balore (stacked) has its own test preset).',
    devOnly: true,
    settings: () => build({ ...TEST_DEFAULTS, doubleHeadhunter: {} }),
  },
  {
    id: 'all-windy',
    label: 'Test: every boss windy',
    description: 'Only the arena effect, windy, for the four bosses that can have one (Creaking Skull, Manticore, Great Armor, Big Golem; no swarms).',
    devOnly: true,
    settings: () => build(ALL_BOSSES_EFFECT('windy')),
  },
  {
    id: 'all-bouncy',
    label: 'Test: every boss bouncy',
    description: 'Only the arena effect, bouncy, for the four bosses that can have one (Creaking Skull, Manticore, Great Armor, Big Golem; no swarms).',
    devOnly: true,
    settings: () => build(ALL_BOSSES_EFFECT('bouncy')),
  },
  {
    id: 'speed-allplus',
    label: 'Test: every enemy type faster',
    description:
      'Only the speed roll, with every regular enemy type at 150% speed (the top of the faster range; Creaking Skull, Manticore, Great Armor and Big Golem also in their boss fight; every other boss is never rolled).',
    devOnly: true,
    settings: () => build({ enemySpeed: { params: { profile: 'allplus' } } }),
  },
  {
    id: 'speed-allminus',
    label: 'Test: every enemy type slower',
    description:
      'Only the speed roll, with every regular enemy type at 50% speed (the bottom of the slower range; Creaking Skull, Manticore, Great Armor and Big Golem also in their boss fight; every other boss is never rolled).',
    devOnly: true,
    settings: () => build({ enemySpeed: { params: { profile: 'allminus' } } }),
  },
  {
    id: 'test-kaizo-graham',
    label: 'Test: Kaizo Graham',
    description:
      "DEBUG test build: only fusecv's Kaizo Graham (final version; phases 1 and 2 at normal speed, his final form at +25% speed) and the boss gym, which takes a new game straight to Graham's door with the late loadout.",
    devOnly: true,
    setsGym: true,
    settings: () => build({ kaizoGraham: {}, ...GRAHAM_GYM }),
  },
  {
    // (2026-10-20: replaces "Test: Double Balore" (second round, retired) and "Test: Double Balore (both at once)"
    // (side by side, mirrored: its first phase was not beatable))
    id: 'test-double-balore-stacked',
    label: 'Test: Double Balore (stacked)',
    description:
      "DEBUG test build: only Double Balore (stacked, experimental: a second Balore at 100% HP exactly on top of the first, both second phases at the game's rate) and the boss gym, which takes a new game straight to Balore's door with the mid loadout.",
    devOnly: true,
    setsGym: true,
    settings: () => build({ doubleBaloreTogether: {}, ...BALORE_GYM }),
  },
  {
    id: 'test-death-phase2-sickles',
    label: 'Test: Death phase 2 sickles',
    description:
      "DEBUG test build: Death phase 2: sickles (experimental: his homing sickles keep coming in his second form, one every 64 frames, and break when he dies) with Hard-mode Death (first form, the hard-mode sickle rate) and the boss gym, which takes a new game straight to Death's door with the mid loadout.",
    devOnly: true,
    setsGym: true,
    settings: () => build({ deathPhase2Sickles: {}, deathSickles: {}, ...DEATH_GYM }),
  },
  {
    id: 'test-legion-corpses',
    label: 'Test: Legion corpses + early lasers',
    description:
      "DEBUG test build: only Legion: tough corpses, early lasers (experimental: corpses with 500 HP, at most four as in the game; all three laser arms at the first shell break) and the boss gym, which takes a new game straight to Legion's door with the mid loadout.",
    devOnly: true,
    setsGym: true,
    settings: () => build({ legionCorpses: {}, ...LEGION_GYM }),
  },
];

export function diamondPreset(id: string): DiamondPreset | undefined {
  return DIAMOND_PRESETS.find((p) => p.id === id);
}

/**
 * Applies a DiamondSoul preset. The test-only gym settings (dev builds) are kept, so picking a preset does not
 * undo the test-build choices; only the boss test presets (setsGym: Kaizo Graham, Double Balore (stacked), Death phase 2
 * sickles, Legion corpses) set the gym themselves.
 */
export function applyDiamondPreset(id: string, current?: DiamondSettings | null): DiamondSettings {
  const p = diamondPreset(id);
  if (!p) throw new Error(`unknown DiamondSoul preset ${id}`);
  const next = normalizeDiamondSettings(p.settings());
  const cur = normalizeDiamondSettings(current ?? null);
  if (!p.setsGym) next.mods.gym = cur.mods.gym;
  next.restampMarkers = cur.restampMarkers;
  return compactDiamondSettings(next);
}

/** `x` normalized and compacted with the marker choice reset (and the gym too unless `keepGym`): what preset matching compares. */
function stripForMatch(x: DiamondSettings | null | undefined, keepGym = false): DiamondSettings {
  const n = normalizeDiamondSettings(x ?? null);
  if (!keepGym) n.mods.gym = normalizeDiamondSettings(null).mods.gym;
  n.restampMarkers = true;
  return compactDiamondSettings(n);
}

/** `s` equals preset `p` (gym and marker choice ignored, except the gym of a preset that sets it). */
function presetEquals(p: DiamondPreset, s: DiamondSettings | null | undefined): boolean {
  if (p.id === 'off') return !normalizeDiamondSettings(s ?? null).enabled;
  return p.setsGym ? diamondSettingsEqual(stripForMatch(p.settings(), true), stripForMatch(s, true)) : diamondSettingsEqual(stripForMatch(p.settings()), stripForMatch(s));
}

/** The preset whose settings equal `s` (gym and marker choice ignored, except the gym of a preset that sets it), or null. */
export function matchDiamondPreset(s: DiamondSettings | null | undefined): DiamondPreset | null {
  if (!normalizeDiamondSettings(s ?? null).enabled) return DIAMOND_PRESETS[0]!;
  return DIAMOND_PRESETS.find((p) => p.id !== 'off' && presetEquals(p, s)) ?? null;
}

/**
 * The DiamondSoul settings of the combined "DiamondSoul" ruleset (src/core/presets.ts): the "DiamondSoul ruleset"
 * preset, with the DEBUG gym kept from `current` (dev builds: presets never change it, so the output stays a -DSTEST
 * test build) and the naming-screen markers recomputed (the ruleset's markers then differ from those of plain
 * IronSoul; a race needs them).
 */
export function applyDiamondRuleset(current?: DiamondSettings | null): DiamondSettings {
  return applyCombinedDiamondLayer(DIAMOND_RULESET_PRESET_ID, current);
}

/**
 * The DiamondSoul layer a combined preset sets (the ruleset, or "Spiral DVD Chaos only" for DVD Coppersoul): the
 * DiamondSoul preset `id`, the boss gym kept from `current`, the naming-screen markers recomputed.
 */
export function applyCombinedDiamondLayer(id: string, current?: DiamondSettings | null): DiamondSettings {
  const n = normalizeDiamondSettings(applyDiamondPreset(id, current));
  n.restampMarkers = true;
  return compactDiamondSettings(n);
}

/** `s` is exactly the layer applyCombinedDiamondLayer(id) sets (the gym not compared). */
export function isCombinedDiamondLayer(id: string, s: DiamondSettings | null | undefined): boolean {
  const p = diamondPreset(id)!;
  return normalizeDiamondSettings(s ?? null).restampMarkers && presetEquals(p, s);
}

/**
 * `s` is the DiamondSoul ruleset (what the combined "DiamondSoul" preset matches): the "DiamondSoul ruleset" preset's
 * mods and parameters with the naming-screen markers recomputed; the DEBUG gym is not compared (as on the card).
 */
export function isDiamondRuleset(s: DiamondSettings | null | undefined): boolean {
  return isCombinedDiamondLayer(DIAMOND_RULESET_PRESET_ID, s);
}
