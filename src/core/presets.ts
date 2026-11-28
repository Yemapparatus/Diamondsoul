// Combined presets: the three community rulesets (Fuse preset + QoL preset), the DiamondSoul ruleset (IronSoul with
// weapon stat randomization, plus the DiamondSoul layer), then every Fuse preset with QoL off.
// Descriptions are our own summaries of docs/re/fuse-settings.md §7, docs/re/qol-engine.md §3.3 and
// docs/DIAMONDSOUL.md "DiamondSoul rules".

import type { CombinedSettings, PaletteId, PatchOrder } from '../engines/types';
import { DIAMOND_DVD_PRESET_ID, applyCombinedDiamondLayer, applyDiamondRuleset, isCombinedDiamondLayer, isDiamondRuleset } from './diamond/presets';
import { FUSE_PRESETS, fusePreset, normalizeFuseOptions } from './fuse/schema';
import { applyQolPreset, type QolPresetId } from './qol/presets';
import { qolSettingsEqual } from './qol/settings';

export interface CombinedPreset {
  readonly id: string;
  /** Shown in the preset list, the summary and the spoiler. Presets with identical settings name each other: "(same as …)". */
  readonly label: string;
  readonly description: string;
  /** Fuse preset whose 41 option values it uses. */
  readonly fusePreset: string;
  /** Fuse options set on top of that preset (the DiamondSoul ruleset: weapon stat randomization). */
  readonly fuseOverrides?: Readonly<Record<string, string>>;
  /** QoL preset, or null for "QoL off". */
  readonly qolPreset: QolPresetId | null;
  readonly order: PatchOrder;
  /**
   * The preset is the DiamondSoul ruleset: applying it turns on the DiamondSoul card's "DiamondSoul ruleset" (the
   * DEBUG gym of a dev build kept, the naming-screen markers recomputed), and only those DiamondSoul settings match
   * it. Every other preset keeps the DiamondSoul settings as they are and does not compare them.
   */
  readonly diamondRuleset?: true;
  /**
   * The preset turns DiamondSoul on with this DiamondSoul preset's mods (src/core/diamond/presets.ts), the gym kept and
   * the markers recomputed, and only exactly those DiamondSoul settings match it ("DVD Coppersoul": Spiral DVD Chaos
   * alone, since 2026-10-23). Of several matching presets, one with its own DiamondSoul layer is named first.
   */
  readonly diamondPreset?: string;
  /**
   * The palette mod the preset sets (the DiamondSoul ruleset: Symphony of the Colors v1.0 since 2026-10-22, Masked
   * Dedede's version of it since 2026-11-06; every IronSoul, CopperSoul and DiamondSoul preset since 2026-11-08, both
   * at the site owner's request; links keep their own `pal=`). The Fuse-only presets keep the palette as it is. Preset
   * matching never compares the palette (it is cosmetic, like Mute BGM).
   */
  readonly palette?: PaletteId;
  /** Ids of the other presets with exactly the same settings (Fuse's SGLive2021 and Tournament2022), else empty. */
  readonly sameAs: readonly string[];
}

/** The page's default: the DiamondSoul ruleset (the public site's purpose). Links never depend on it (docs/SHARE-LINKS.md). */
export const DEFAULT_PRESET_ID = 'DiamondSoul';

/** The randomizer settings a plain CopperSoul QoL link starts from on page load (what it gave before DiamondSoul was the default). */
export const QOL_LINK_BASE_PRESET_ID = 'CopperSoul2026';

/**
 * The patch order of every preset and of the page's default settings: the QoL patch first, then Fuse (the user's
 * choice after the play-test of 2026-10-20). Fuse then randomizes the QoL-patched ROM: its input checksum warning is
 * expected (and hidden), the naming-screen markers also cover the QoL settings, Fuse copies the QoL's "[X]" ban marks
 * into the weapon names it rebuilds, and with Obfuscate Pickups it also encodes the Skula pickup of "All bosses"
 * (docs/re/combo-order.md §2-§7). Fuse first stays available as the other order. The Fuse-only presets have no QoL
 * patch, so their order only matters once the QoL patch is switched on.
 */
export const DEFAULT_PATCH_ORDER: PatchOrder = 'qol-then-fuse';

const FUSE_PRESET_DESCRIPTIONS: Readonly<Record<string, string>> = {
  Normal: 'Fuse defaults: AreaTechTiers2 item logic and nothing else changed.',
  Beginner: 'Gentle start: Panther first, open shop with 30k gold and some souls for sale, casual EXP, map assist.',
  SpicyNormal: 'VeryRandom logic with boss, enemy and enemy-stat shuffles, random shop prices, hard EXP and strong palette changes.',
  ExtraFastNormal: 'Short race: Panther first, no Graham requirement, Kicker without Malphas, open shop with 30k gold, teleport to start.',
  Area: 'Area randomizer with dead-end boss shuffle; everything else at defaults.',
  AreaBeginner: "Area randomizer on top of Beginner's helpers.",
  AreaSpicy: 'Area randomizer on top of SpicyNormal.',
  AreaAllBosses: 'Area randomizer where Graham needs every boss defeated; open shop with souls for sale.',
  AreaExtraFast: 'Area randomizer on top of ExtraFastNormal.',
  AreaExpert: 'Area randomizer without Panther, unlimited enemy shuffle, random enemy stats, no levelling and Double Chaos.',
  AreaRequireAllSouls: 'Area randomizer where Chaos needs every soul; the shop sells only souls and you start with a Soul Eater Ring.',
  DoorAllBossesEasy: 'Door randomizer, every boss needed for Graham, with shop, map assist and teleport helpers.',
  DoorAllBosses: 'Door randomizer, every boss needed for Graham, with enemy shuffle.',
  IronSoul: "Fuse's IronSoul randomizer settings: area rando, enemy and stat shuffles, no levelling, Spiral Chaos, one-time drops, hidden pickups.",
  CopperSoul2024: 'IronSoul randomizer settings with better starting armor and levels from boss kills (up to level 7).',
  CopperSoul2026: 'CopperSoul 2024 randomizer settings plus weapon stat randomization that spares the starting weapon.',
  SGLive2020: '2020 Summer Games race: the original AreaTechTiers logic.',
  Tournament2021: '2021 tournament: area rando, open shop with 30k gold, random prices, half of the shop sells souls.',
  SGLive2021: '2021 Summer Games: the 2021 tournament settings with Panther first.',
  Tournament2022: '2022 tournament (the same settings as SGLive2021).',
  SGLive2022: '2022 Summer Games: adds random starting gear, Soul Compass, wrong-warp block, obfuscated pickups and palette changes.',
  Tournament2023: '2023 tournament: random enemy stats, soul/boss objectives for Graham, random starting gear, Soul Compass.',
  SGLive2023_Element: '2023 Summer Games "Element": the 2023 tournament with a cheaper shop, casual EXP and extra safety options.',
  SGLive2023_Backdash: '2023 Summer Games "Backdash": start with backdash, Panther at its vanilla source, cheap soul shop.',
  SGLive2023_Magician: '2023 Summer Games "Magician": souls-only item pool, elemental stat shuffle, every boss for Graham, Chaos Ring at the start.',
  SGLive2024_Dracula: '2024 Summer Games "Dracula": start with Rune Ring and Headhunter, enemies always drop souls, Spiral Chaos.',
  SGLive2024_Thief: '2024 Summer Games "Thief": souls-only item pool, soul-only shop, Rare Ring and boosted item drops.',
  SGLive2024_StatsEnemies: '2024 Summer Games "Stats Enemies": enemy and stat shuffles with vanilla enemy souls and a Soul Eater Ring.',
  SGLive2025_PartialEnemy: '2025 Summer Games "Partial Enemy": enemy shuffle in half of the areas, elemental stat shuffle, Gold Ring.',
  SGLive2025_StatSpiral: '2025 Summer Games "Stat Spiral": random enemy stats, Spiral Chaos, Gold Ring.',
};

type PresetDraft = Omit<CombinedPreset, 'sameAs'>;

const DRAFTS: readonly PresetDraft[] = [
  {
    id: 'CopperSoul2026',
    label: 'CopperSoul 2026',
    description: "The current CopperSoul challenge: the CopperSoul QoL patch, then Fuse's CopperSoul2026 randomizer settings.",
    fusePreset: 'CopperSoul2026',
    qolPreset: 'CopperSoul',
    order: DEFAULT_PATCH_ORDER,
    palette: 'symphonyAlt',
  },
  {
    id: 'CopperSoul2024',
    label: 'CopperSoul 2024',
    description: 'The original CopperSoul challenge (no weapon stat shuffle) with the CopperSoul QoL patch.',
    fusePreset: 'CopperSoul2024',
    qolPreset: 'CopperSoul',
    order: DEFAULT_PATCH_ORDER,
    palette: 'symphonyAlt',
  },
  {
    id: 'IronSoul',
    label: 'IronSoul',
    description: 'The IronSoul challenge: no levelling, no Mina or Hammer, top weapons and key souls banned.',
    fusePreset: 'IronSoul',
    qolPreset: 'IronSoul',
    order: DEFAULT_PATCH_ORDER,
    palette: 'symphonyAlt',
  },
  {
    id: 'DiamondSoul',
    label: 'DiamondSoul',
    description:
      "Based on the DiamondSoul list, on top of IronSoul: the IronSoul randomizer settings plus weapon stat randomization (the starting weapon spared), the IronSoul QoL patch, the Symphony of the Colors palette (Masked Dedede's version, based on JonataGuitar's v1.0), then the DiamondSoul ruleset: harder bosses (fusecv's Kaizo Graham among them), swarms with windy or bouncy arenas for the early bosses (ported from Xanthus's Aria of Sorrow Reprise), faster or slower enemies and a new weapon and a new body armor at every boss kill.",
    fusePreset: 'IronSoul',
    fuseOverrides: { weaponstat: 'RandomExcludeStarter' },
    qolPreset: 'IronSoul',
    order: DEFAULT_PATCH_ORDER,
    diamondRuleset: true,
    palette: 'symphonyAlt',
  },
  {
    id: 'DVDCoppersoul',
    label: 'DVD Coppersoul',
    description:
      'CopperSoul 2026 with one DiamondSoul mod: Spiral DVD Chaos, the Chaos core drifting and bouncing off the screen edges while it fires its spiral. Everything else is CopperSoul 2026 (no desperation snake).',
    fusePreset: 'CopperSoul2026',
    qolPreset: 'CopperSoul',
    order: DEFAULT_PATCH_ORDER,
    diamondPreset: DIAMOND_DVD_PRESET_ID,
    palette: 'symphonyAlt',
  },
  ...FUSE_PRESETS.map(
    (p): PresetDraft => ({
      id: `fuse:${p.name}`,
      label: `Fuse: ${p.name}`,
      description: FUSE_PRESET_DESCRIPTIONS[p.name] ?? `Fuse's ${p.name} preset without the QoL patch.`,
      fusePreset: p.name,
      qolPreset: null,
      order: DEFAULT_PATCH_ORDER,
    }),
  ),
];

/** The Fuse options a preset sets: its Fuse preset's, with its overrides on top. */
function presetFuseOptions(p: Pick<PresetDraft, 'fusePreset' | 'fuseOverrides'>): Record<string, string> {
  const fp = fusePreset(p.fusePreset);
  if (!fp) throw new Error(`unknown Fuse preset ${p.fusePreset}`);
  return { ...fp.options, ...(p.fuseOverrides ?? {}) };
}

/** A preset's Fuse options as a comparable string (memoized: the UI matches presets on every edit). */
const fuseKeys = new Map<string, string>();
function fusePresetKey(p: PresetDraft): string {
  let k = fuseKeys.get(p.id);
  if (k === undefined) {
    k = JSON.stringify(normalizeFuseOptions(presetFuseOptions(p)));
    fuseKeys.set(p.id, k);
  }
  return k;
}

const sameSettings = (a: PresetDraft, b: PresetDraft): boolean =>
  a.qolPreset === b.qolPreset &&
  a.order === b.order &&
  a.diamondRuleset === b.diamondRuleset &&
  a.diamondPreset === b.diamondPreset &&
  fusePresetKey(a) === fusePresetKey(b);
/** The name used in "(same as …)": the Fuse preset name for a Fuse-only entry, else the label. */
const shortName = (p: PresetDraft): string => (p.qolPreset === null ? p.fusePreset : p.label);

/**
 * Every preset, in list order. Settings alone cannot tell identical presets apart (Fuse's Tournament2022 equals
 * SGLive2021, docs/re/fuse-settings.json), so their labels name each other and `sameAs` lists the twins.
 */
export const COMBINED_PRESETS: readonly CombinedPreset[] = DRAFTS.map((p) => {
  const twins = DRAFTS.filter((q) => q !== p && sameSettings(p, q));
  return {
    ...p,
    label: twins.length ? `${p.label} (same as ${twins.map(shortName).join(', ')})` : p.label,
    sameAs: twins.map((q) => q.id),
  };
});

export function combinedPreset(id: string): CombinedPreset | undefined {
  return COMBINED_PRESETS.find((p) => p.id === id);
}

/**
 * Applies a preset on top of `base`: like both originals, the seed is kept (Fuse) and Mute BGM is kept (QoL);
 * user patches, the DiamondSoul layer and, unless the preset sets its own, the palette mod (cosmetic, like Mute BGM)
 * are kept too. Every option and
 * the patch order come from the preset. The DiamondSoul ruleset also sets the DiamondSoul layer (applyDiamondRuleset:
 * the gym of a dev build kept), and every soul preset sets the palette (Symphony of the Colors (Masked Dedede’s
 * version): CombinedPreset.palette).
 */
export function applyCombinedPreset(id: string, base?: CombinedSettings): CombinedSettings {
  const p = combinedPreset(id);
  if (!p) throw new Error(`unknown preset ${id}`);
  return {
    fuse: { seed: base?.fuse.seed ?? 0, options: presetFuseOptions(p) },
    qol: p.qolPreset ? applyQolPreset(p.qolPreset, base?.qol ?? null) : null,
    order: p.order,
    patches: base?.patches ?? { mode: 'none' },
    diamond: p.diamondRuleset
      ? applyDiamondRuleset(base?.diamond ?? null)
      : p.diamondPreset
        ? applyCombinedDiamondLayer(p.diamondPreset, base?.diamond ?? null)
        : (base?.diamond ?? null),
    ...(p.palette !== undefined ? { palette: p.palette } : base?.palette !== undefined ? { palette: base.palette } : {}),
  };
}

/**
 * The default settings: the DiamondSoul preset (IronSoul with weapon stats, QoL patch first, the DiamondSoul ruleset,
 * Symphony of the Colors), seed 0 (Fuse's initial seed), no patches.
 */
export function defaultCombinedSettings(): CombinedSettings {
  return applyCombinedPreset(DEFAULT_PRESET_ID);
}

function presetMatches(p: CombinedPreset, s: CombinedSettings, fuseKey: string, ignoreOrder: boolean): boolean {
  if (fusePresetKey(p) !== fuseKey) return false;
  if (p.diamondRuleset && !isDiamondRuleset(s.diamond)) return false;
  if (p.diamondPreset && !isCombinedDiamondLayer(p.diamondPreset, s.diamond)) return false;
  if (p.qolPreset === null) return s.qol === null; // without the QoL patch the order changes nothing
  if (s.qol === null || (!ignoreOrder && s.order !== p.order)) return false;
  return qolSettingsEqual(applyQolPreset(p.qolPreset, s.qol), s.qol);
}

/**
 * Every preset whose settings equal `s`, in list order: the Fuse options, the QoL settings and, while the QoL
 * patch is applied, the patch order (the two orders give different ROMs for the same seed). Mute BGM, the seed,
 * patch files, the DiamondSoul layer and the palette mod are not compared, except that the DiamondSoul ruleset also
 * needs its DiamondSoul settings (isDiamondRuleset). `ignoreOrder` also accepts the other patch order.
 */
export function matchingCombinedPresets(s: CombinedSettings, opts: { ignoreOrder?: boolean } = {}): CombinedPreset[] {
  const fuseKey = JSON.stringify(normalizeFuseOptions(s.fuse.options));
  const all = COMBINED_PRESETS.filter((p) => presetMatches(p, s, fuseKey, opts.ignoreOrder === true));
  // the most specific first: a preset with its own DiamondSoul layer (DVD Coppersoul) before the one that ignores it
  return [...all.filter(setsDiamondLayer), ...all.filter((p) => !setsDiamondLayer(p))];
}

/** The preset sets a DiamondSoul layer of its own (the DiamondSoul ruleset, DVD Coppersoul). */
export function setsDiamondLayer(p: CombinedPreset): boolean {
  return p.diamondRuleset === true || p.diamondPreset !== undefined;
}

/** The preset whose own DiamondSoul layer `s` is, untouched (the gym not compared), or null. */
export function presetOfDiamondLayer(s: CombinedSettings['diamond']): CombinedPreset | null {
  return (
    COMBINED_PRESETS.find((p) => (p.diamondRuleset && isDiamondRuleset(s)) || (p.diamondPreset !== undefined && isCombinedDiamondLayer(p.diamondPreset, s))) ?? null
  );
}

/**
 * The preset `s` corresponds to, or null for custom settings. `preferredId` is the preset the user picked: of two
 * identical presets (twins) the picked one is shown while the settings still match it. Otherwise the first match is
 * returned, the most specific first: CopperSoul 2026 picked, then "Spiral DVD Chaos only" on the card, is DVD
 * Coppersoul.
 */
export function matchCombinedPreset(s: CombinedSettings, preferredId?: string | null): CombinedPreset | null {
  const all = matchingCombinedPresets(s);
  const first = all[0] ?? null;
  if (first && preferredId && (preferredId === first.id || first.sameAs.includes(preferredId))) return all.find((p) => p.id === preferredId) ?? first;
  return first;
}

export interface PresetDescription {
  /** The matching preset (`matchCombinedPreset`), or null for custom settings. */
  readonly preset: CombinedPreset | null;
  /** Custom settings only: the preset whose options and QoL settings are used, with the other patch order; else null. */
  readonly reordered: CombinedPreset | null;
  /** "CopperSoul 2026", "Custom settings (IronSoul with the QoL patch first)" or "Custom settings". */
  readonly label: string;
}

/** Names the settings for the summary and the spoiler (`preferredId` as for `matchCombinedPreset`). */
export function describeCombinedPreset(s: CombinedSettings, preferredId?: string | null): PresetDescription {
  const preset = matchCombinedPreset(s, preferredId);
  if (preset) return { preset, reordered: null, label: preset.label };
  const near = matchingCombinedPresets(s, { ignoreOrder: true });
  const reordered = near.find((p) => p.id === preferredId) ?? near[0] ?? null;
  if (!reordered) return { preset: null, reordered: null, label: 'Custom settings' };
  const how = s.order === 'qol-then-fuse' ? 'with the QoL patch first' : 'with Fuse first';
  return { preset: null, reordered, label: `Custom settings (${reordered.label} ${how})` };
}
