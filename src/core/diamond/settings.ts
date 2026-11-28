// DiamondSoul settings: defaults, normalization (clamping, unknown values dropped), compact form, pure updaters
// for the UI, and the per-boss arena view the engine and the spoiler use. docs/DIAMONDSOUL.md "Settings".

import type { DiamondSettings, DsBoss, DsModId, DsModSettings, DsParamValue } from '../../engines/types';
import { DS_BOSS_IDS } from './bosses';
import { DS_MODS, dsMod, dsModStatus, paramDefault, type DsExclusion, type DsModDef, type DsParamDef } from './registry';

/** Every mod with every parameter, normalized. */
export interface NormalizedDiamondSettings {
  enabled: boolean;
  restampMarkers: boolean;
  mods: Record<DsModId, { enabled: boolean; params: Record<string, DsParamValue> }>;
}

export interface NormalizeOptions {
  /** Keep test-only parameters and choices (dev builds). Default true: the UI decides what it shows. */
  allowTest?: boolean;
}

/** DiamondSoul off, every mod off (the master switch alone never changes the ROM). */
export function defaultDiamondSettings(): DiamondSettings {
  return { enabled: false };
}

/** A mod's default settings: off, every parameter at its default. */
export function defaultModSettings(id: DsModId): { enabled: boolean; params: Record<string, DsParamValue> } {
  const def = dsMod(id)!;
  return { enabled: false, params: Object.fromEntries(def.params.map((p) => [p.id, paramDefault(p)])) };
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A parameter value made valid for its definition (clamped, rounded, unknown choices replaced by the default). */
export function normalizeParam(p: DsParamDef, v: unknown, opts: NormalizeOptions = {}): DsParamValue {
  const allowTest = opts.allowTest !== false;
  if (p.locked || p.retired || (p.testOnly && !allowTest)) return paramDefault(p);
  // a retired choice (the speed tag's arrow glyphs) is never kept: it becomes the default
  const ok = (choice: string) => p.kind !== 'bool' && p.kind !== 'int' && p.choices.some((c) => c.value === choice && !c.retired && (allowTest || !c.testOnly));
  switch (p.kind) {
    case 'bool':
      return typeof v === 'boolean' ? v : p.default;
    case 'int': {
      if (!isInt(v)) return p.default;
      let n = Math.round(v);
      if (p.step && p.step > 1) n = p.min + Math.round((n - p.min) / p.step) * p.step;
      return Math.min(p.max, Math.max(p.min, n));
    }
    case 'choice':
      return typeof v === 'string' && ok(v) ? v : p.default;
    case 'multi': {
      if (!Array.isArray(v)) return [...p.default];
      // keep the registry's order, drop duplicates and unknown values
      const set = new Set(v.filter((x): x is string => typeof x === 'string' && ok(x)));
      const out = p.choices.map((c) => c.value).filter((c) => set.has(c));
      return out.length >= (p.minCount ?? 0) ? out : [...p.default];
    }
    case 'bossMap': {
      const src = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
      const out: Partial<Record<DsBoss, string>> = {};
      for (const b of p.bosses) {
        const x = src[b];
        out[b] = typeof x === 'string' && ok(x) ? x : p.default[b] ?? p.choices[0]!.value;
      }
      return out;
    }
  }
}

/** Every mod and parameter present and valid. `null`/`undefined` = DiamondSoul off. */
export function normalizeDiamondSettings(s: DiamondSettings | null | undefined, opts: NormalizeOptions = {}): NormalizedDiamondSettings {
  const mods = {} as NormalizedDiamondSettings['mods'];
  for (const def of DS_MODS) {
    const src: DsModSettings | undefined = s?.mods?.[def.id];
    const params: Record<string, DsParamValue> = {};
    for (const p of def.params) params[p.id] = normalizeParam(p, src?.params?.[p.id], opts);
    const testBlocked = def.testOnly === true && !def.practice && opts.allowTest === false;
    // a retired mod (Double Balore (second round)) is never on and keeps its defaults: no link or preset carries it
    if (def.retired !== undefined) {
      mods[def.id] = { enabled: false, params: Object.fromEntries(def.params.map((p) => [p.id, paramDefault(p)])) };
      continue;
    }
    mods[def.id] = { enabled: src?.enabled === true && !testBlocked, params };
  }
  // a mod another one excludes is off while that one is on (Graham always faster is never combined with Kaizo Graham)
  for (const def of DS_MODS) {
    if ((def.excludedBy ?? []).some((x) => mods[x.by].enabled)) mods[def.id] = { ...mods[def.id], enabled: false };
  }
  return { enabled: s?.enabled === true, restampMarkers: s?.restampMarkers !== false, mods };
}

/** The exclusion that keeps mod `id` off with these settings (its excluding mod is on), or null. */
export function diamondModExcluder(s: DiamondSettings | null | undefined, id: DsModId): DsExclusion | null {
  const def = dsMod(id);
  return def?.excludedBy?.find((x) => s?.mods?.[x.by]?.enabled === true) ?? null;
}

function paramEqual(a: DsParamValue, b: DsParamValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object).sort();
    const kb = Object.keys(b as object).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && (a as Record<string, string>)[k] === (b as Record<string, string>)[k]);
  }
  return a === b;
}

/** True when the mod is off and every parameter is at its default (it then needs no place in a link). */
export function modIsDefault(def: DsModDef, m: { enabled: boolean; params: Record<string, DsParamValue> }): boolean {
  return !m.enabled && def.params.every((p) => paramEqual(m.params[p.id]!, paramDefault(p)));
}

/**
 * The shortest DiamondSettings describing `n`: mods at their defaults are left out, and so are `mods` and
 * `restampMarkers` when nothing differs (so `{ enabled: true }` stays exactly that).
 */
export function compactDiamondSettings(n: NormalizedDiamondSettings): DiamondSettings {
  const out: DiamondSettings = { enabled: n.enabled };
  if (!n.restampMarkers) out.restampMarkers = false;
  const mods: Partial<Record<DsModId, DsModSettings>> = {};
  for (const def of DS_MODS) {
    const m = n.mods[def.id];
    if (modIsDefault(def, m)) continue;
    mods[def.id] = { enabled: m.enabled, params: cloneParams(m.params) };
  }
  if (Object.keys(mods).length) out.mods = mods;
  return out;
}

function cloneParams(p: Record<string, DsParamValue>): Record<string, DsParamValue> {
  const out: Record<string, DsParamValue> = {};
  for (const [k, v] of Object.entries(p)) out[k] = Array.isArray(v) ? [...v] : typeof v === 'object' ? { ...(v as object) } : v;
  return out;
}

/** Deep copy (the UI keeps settings immutable). */
export function cloneDiamondSettings(s: DiamondSettings): DiamondSettings {
  const out: DiamondSettings = { enabled: s.enabled };
  if (s.restampMarkers !== undefined) out.restampMarkers = s.restampMarkers;
  if (s.mods) {
    out.mods = {};
    for (const [id, m] of Object.entries(s.mods) as [DsModId, DsModSettings][]) {
      out.mods[id] = { enabled: m.enabled, ...(m.params ? { params: cloneParams(m.params) } : {}) };
    }
  }
  return out;
}

/** Equal after normalization (what the ROM and the link depend on). */
export function diamondSettingsEqual(a: DiamondSettings | null | undefined, b: DiamondSettings | null | undefined): boolean {
  return JSON.stringify(compactDiamondSettings(normalizeDiamondSettings(a))) === JSON.stringify(compactDiamondSettings(normalizeDiamondSettings(b)));
}

export interface ActiveOptions {
  /** Include test-only mods (default true: the settings decide; see DiamondContext.test). */
  allowTest?: boolean;
  /** Only mods whose effect is implemented (src/core/diamond/test-status.json). */
  implementedOnly?: boolean;
}

/** The mods that are switched on, with the master switch on, in registry order. */
export function activeDiamondMods(s: DiamondSettings | null | undefined, opts: ActiveOptions = {}): DsModId[] {
  if (!s?.enabled) return [];
  return DS_MODS.filter(
    (def) =>
      s.mods?.[def.id]?.enabled === true &&
      def.retired === undefined &&
      !(def.testOnly && !def.practice && opts.allowTest === false) &&
      !(opts.implementedOnly && !dsModStatus(def.id).implemented) &&
      diamondModExcluder(s, def.id) === null,
  ).map((d) => d.id);
}

/**
 * The relink patch files (src/engines/diamond/relinkAdapter/patches.ts ids) the active mods need with these
 * settings: Kaizo Graham's chosen version. The page loads the bundled ones before the engine runs.
 */
export function diamondRelinkPatchIds(s: DiamondSettings | null | undefined, opts: ActiveOptions = {}): string[] {
  const n = normalizeDiamondSettings(s, opts.allowTest === false ? { allowTest: false } : {});
  const out: string[] = [];
  for (const id of activeDiamondMods(s, opts)) {
    const rp = dsMod(id)!.relinkPatch;
    const file = rp ? rp.files[String(n.mods[id].params[rp.param])] : undefined;
    if (file && !out.includes(file)) out.push(file);
  }
  return out;
}

/** DiamondSoul will change the ROM: the master switch and at least one implemented mod are on. */
export function diamondChangesRom(s: DiamondSettings | null | undefined, opts: { allowTest?: boolean } = {}): boolean {
  return activeDiamondMods(s, { ...opts, implementedOnly: true }).length > 0;
}

/** A test-only mod (the gym) is on: the output is a test build. */
export function diamondIsTestBuild(s: DiamondSettings | null | undefined, opts: { implementedOnly?: boolean; allowTest?: boolean } = {}): boolean {
  return activeDiamondMods(s, opts).some((id) => dsMod(id)!.testOnly === true);
}

// ------------------------------------------------------------------------------------------------ pure updaters
function base(s: DiamondSettings | null | undefined): DiamondSettings {
  return s ? cloneDiamondSettings(s) : defaultDiamondSettings();
}

export function setDiamondEnabled(s: DiamondSettings | null | undefined, enabled: boolean): DiamondSettings {
  return { ...base(s), enabled };
}

export function setDiamondModEnabled(s: DiamondSettings | null | undefined, id: DsModId, enabled: boolean): DiamondSettings {
  const n = normalizeDiamondSettings(base(s));
  n.mods[id] = { ...n.mods[id], enabled };
  return compactDiamondSettings(n);
}

export function setDiamondParam(s: DiamondSettings | null | undefined, id: DsModId, param: string, value: DsParamValue): DiamondSettings {
  const def = dsMod(id);
  const p = def?.params.find((x) => x.id === param);
  if (!def || !p) return base(s);
  const n = normalizeDiamondSettings(base(s));
  n.mods[id] = { ...n.mods[id], params: { ...n.mods[id].params, [param]: normalizeParam(p, value) } };
  return compactDiamondSettings(n);
}

/** Sets one boss of a bossMap parameter. */
export function setDiamondBossParam(s: DiamondSettings | null | undefined, id: DsModId, param: string, boss: DsBoss, value: string): DiamondSettings {
  const n = normalizeDiamondSettings(base(s));
  const cur = n.mods[id]?.params[param];
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return base(s);
  return setDiamondParam(s, id, param, { ...(cur as Record<string, string>), [boss]: value });
}

export function setRestampMarkers(s: DiamondSettings | null | undefined, on: boolean): DiamondSettings {
  const n = normalizeDiamondSettings(base(s));
  n.restampMarkers = on;
  return compactDiamondSettings(n);
}

/** Puts one mod's parameters back to their defaults; its switch stays as it is (the card's "Reset" button). */
export function resetDiamondMod(s: DiamondSettings | null | undefined, id: DsModId): DiamondSettings {
  const n = normalizeDiamondSettings(base(s));
  n.mods[id] = { ...defaultModSettings(id), enabled: n.mods[id].enabled };
  return compactDiamondSettings(n);
}

// ------------------------------------------------------------------------------------------------ arena view
export type DsRoomEffect = 'off' | 'windy' | 'bouncy' | 'random' | 'both';

export interface DsArenaBoss {
  boss: DsBoss;
  /** The mod that owns this boss's arena effect (and swarm), or null when no mod covers it. */
  effectOwner: DsModId | null;
  roomEffect: DsRoomEffect;
  swarmOwner: DsModId | null;
  swarm: null | { kind: string; maxAlive: number; reserve: number };
}

// Since 2026-10-22 every arena effect and swarm belongs to a boss challenge (Windy / bouncy arenas and Boss swarms, the
// generic per-boss switches, are retired; their bossMap parameters are never read). Legion's and Balore's challenges
// are retired too: their entries stay so a boss keeps one owner, which is never active.
const EFFECT_OWNER: Partial<Record<DsBoss, DsModId>> = {
  creakingSkull: 'creakingSkull',
  manticore: 'manticore',
  greatArmor: 'greatArmor',
  bigGolem: 'bigGolem',
  legion: 'legion',
  balore: 'balore',
};
const SWARM_OWNER: Partial<Record<DsBoss, DsModId>> = { creakingSkull: 'creakingSkull', manticore: 'manticore', greatArmor: 'greatArmor', bigGolem: 'bigGolem', legion: 'legion' };

/**
 * Per boss: the arena effect and swarm in force (before patch-time rolls). A boss has at most one owner, its own
 * challenge (Creaking Skull, Manticore, Great Armor, Big Golem); every other boss has neither.
 */
export function arenaView(s: DiamondSettings | null | undefined, opts: ActiveOptions = {}): DsArenaBoss[] {
  const n = normalizeDiamondSettings(s);
  const active = new Set(activeDiamondMods(s, opts));
  return DS_BOSS_IDS.map((boss) => {
    const effMod: DsModId | null = EFFECT_OWNER[boss] ?? null;
    const swMod: DsModId | null = SWARM_OWNER[boss] ?? null;
    let roomEffect: DsRoomEffect = 'off';
    if (effMod && active.has(effMod)) roomEffect = n.mods[effMod].params.roomEffect as DsRoomEffect;
    let swarm: DsArenaBoss['swarm'] = null;
    if (swMod && active.has(swMod)) {
      const m = n.mods[swMod].params;
      const kind = m.swarm as string;
      if (kind !== 'off') swarm = { kind, maxAlive: m.swarmMax as number, reserve: m.swarmReserve as number };
    }
    return { boss, effectOwner: effMod && active.has(effMod) && roomEffect !== 'off' ? effMod : null, roomEffect, swarmOwner: swarm ? swMod : null, swarm };
  });
}
