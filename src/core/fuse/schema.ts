// Fuse randomizer settings schema: the 41 options, the five views and the 30 presets.
// Data: schema.generated.ts (tools/gen-schemas.mjs <- docs/re/fuse-settings.json); help: help.ts (our wording).

import { FUSE_OPTION_DATA, FUSE_PRESET_DATA, FUSE_VERSION } from './schema.generated';
import { FUSE_HELP } from './help';

export { FUSE_VERSION };

export type FuseViewName = 'Overview' | 'Basic' | 'Advanced' | 'Obscure' | 'Patches';
export type FuseOptionView = 'Basic' | 'Advanced' | 'Obscure';

export interface FuseOptionValue {
  /** Exactly as written in a Fuse share link. */
  readonly value: string;
  readonly label: string;
}

export interface FuseOptionDef {
  /** Share-link key (docs/re/fuse-settings.md §4.1). */
  readonly key: string;
  /** Position in Fuse's option list = share-link order. */
  readonly index: number;
  /** Fuse's own control label. */
  readonly label: string;
  readonly view: FuseOptionView;
  readonly type: 'enum' | 'bool';
  readonly values: readonly FuseOptionValue[];
  readonly default: string;
  /** Our own short description. */
  readonly help: string;
}

export interface FusePreset {
  readonly name: string;
  /** All 41 keys, value strings as in share links. Presets never touch the seed. */
  readonly options: Readonly<Record<string, string>>;
}

export interface FuseView {
  readonly name: FuseViewName;
  readonly description: string;
  /** Options always listed in this view (Overview additionally lists every non-default option). */
  readonly optionKeys: readonly string[];
  readonly dynamic: boolean;
}

export const FUSE_OPTIONS: readonly FuseOptionDef[] = FUSE_OPTION_DATA.map((o, index) => ({
  key: o.key,
  index,
  label: o.label,
  view: o.view,
  type: o.type,
  values: o.values.map((v) => ({ value: v, label: o.type === 'bool' ? (v === 'true' ? 'On' : 'Off') : v })),
  default: o.default,
  help: FUSE_HELP[o.key] ?? '',
}));

export const FUSE_OPTION_KEYS: readonly string[] = FUSE_OPTIONS.map((o) => o.key);

const BY_KEY = new Map(FUSE_OPTIONS.map((o) => [o.key, o]));

export function fuseOption(key: string): FuseOptionDef | undefined {
  return BY_KEY.get(key);
}

const keysOfView = (v: FuseOptionView): string[] => FUSE_OPTIONS.filter((o) => o.view === v).map((o) => o.key);

// docs/re/fuse-settings.md §3.3. Overview is Fuse's default view and is dynamic.
export const FUSE_VIEWS: readonly FuseView[] = [
  { name: 'Overview', description: 'The Basic options plus every option that differs from its default.', optionKeys: keysOfView('Basic'), dynamic: true },
  { name: 'Basic', description: 'The options most players change.', optionKeys: keysOfView('Basic'), dynamic: false },
  { name: 'Advanced', description: 'Logic, enemies, shop and starting equipment.', optionKeys: keysOfView('Advanced'), dynamic: false },
  { name: 'Obscure', description: 'Rarely used options; left out of share links while at their defaults.', optionKeys: keysOfView('Obscure'), dynamic: false },
  { name: 'Patches', description: 'External IPS patches or relink objects (not part of share links).', optionKeys: [], dynamic: false },
];

export const FUSE_PRESETS: readonly FusePreset[] = FUSE_PRESET_DATA.map((p) => ({
  name: p.name,
  options: Object.freeze(Object.fromEntries(FUSE_OPTION_KEYS.map((k, i) => [k, p.values[i]!]))),
}));

export function fusePreset(name: string): FusePreset | undefined {
  return FUSE_PRESETS.find((p) => p.name === name);
}

/** All 41 options at Fuse's defaults (= the "Normal" preset). */
export function defaultFuseOptions(): Record<string, string> {
  return Object.fromEntries(FUSE_OPTIONS.map((o) => [o.key, o.default]));
}

/**
 * The value Fuse ends up with for a raw string, exactly like its share-link parser and `Fc()`
 * (docs/re/fuse-settings.md §5.2): dropdowns need an exact, case-sensitive match or fall back to the
 * default; checkboxes are Scala `toBoolean` ("true" in any case), anything else is false.
 */
export function parseFuseOptionValue(def: FuseOptionDef, raw: string | undefined): string {
  if (raw === undefined) return def.default;
  if (def.type === 'bool') return /^true$/i.test(raw) ? 'true' : 'false';
  return def.values.some((v) => v.value === raw) ? raw : def.default;
}

/** Complete 41-key map with Fuse's semantics for missing or invalid values. Unknown keys are dropped. */
export function normalizeFuseOptions(options: Readonly<Record<string, string>> | undefined): Record<string, string> {
  const src = options ?? {};
  const has = (k: string) => Object.prototype.hasOwnProperty.call(src, k);
  return Object.fromEntries(FUSE_OPTIONS.map((o) => [o.key, parseFuseOptionValue(o, has(o.key) ? String(src[o.key]) : undefined)]));
}

/** Options shown in a view, in option order (Patches shows none). */
export function fuseOptionsInView(view: FuseViewName, options?: Readonly<Record<string, string>>): FuseOptionDef[] {
  if (view === 'Patches') return [];
  if (view !== 'Overview') return FUSE_OPTIONS.filter((o) => o.view === view);
  const cur = normalizeFuseOptions(options);
  // pretty/fuse.js 6313-6322: Basic options plus anything not at its default.
  return FUSE_OPTIONS.filter((o) => o.view === 'Basic' || cur[o.key] !== o.default);
}
