// Typed view of layout.json, the fixed DiamondSoul allocation map (docs/DIAMONDSOUL-DESIGN.md section 5). The same
// file drives tools/build-diamond.mjs, so code slots, sites and RAM blocks cannot drift between build and engine.

import layoutJson from './layout.json';

export interface DsRange {
  /** GBA address. */
  start: number;
  endExclusive: number;
}

export interface DsLayoutModule {
  id: string;
  owner: 'engine' | 'framework' | 'mod';
  description: string;
  rom: DsRange[];
  ram: (DsRange & { what: string })[];
  hook: number | null;
  sites: string[];
  trampolines: string[];
  owned: string[];
  testOnly: boolean;
  vendor: string | null;
}

export interface DsLayout {
  version: number;
  rom: DsRange;
  ram: DsRange;
  hookCount: number;
  modules: Record<string, DsLayoutModule>;
  sites: Record<string, DsRange & { vanilla: string; trampoline: string | null }>;
  /** vanillaCrc32: CRC32 of the clean-ROM bytes the trampoline replaces (checked when the input is not the clean USA ROM). */
  trampolines: Record<string, DsRange & { scratch: string; vanillaCrc32: number | null }>;
  owned: Record<string, DsRange & { owner: string; why: string }>;
}

interface RawLayout {
  layoutVersion: number;
  rom: { start: string; endExclusive: string };
  ram: { start: string; endExclusive: string };
  hookCount: number;
  modules: Record<
    string,
    {
      owner: string;
      description: string;
      rom?: [string, string][];
      ram?: [string, string, string][];
      hook?: number;
      sites?: string[];
      trampolines?: string[];
      owned?: string[];
      testOnly?: boolean;
      vendor?: string;
    }
  >;
  sites: Record<string, { start: string; len: number; vanilla: string; trampoline?: string }>;
  trampolines: Record<string, { start: string; len: number; scratch: string; vanillaCrc32?: string }>;
  owned: Record<string, { start: string; len: number; owner: string; why: string }>;
}

const P = (s: string) => parseInt(s, 16);

export function parseLayout(raw: RawLayout): DsLayout {
  const modules: Record<string, DsLayoutModule> = {};
  for (const [id, m] of Object.entries(raw.modules)) {
    modules[id] = {
      id,
      owner: m.owner as DsLayoutModule['owner'],
      description: m.description,
      rom: (m.rom ?? []).map(([s, l]) => ({ start: P(s), endExclusive: P(s) + P(l) })),
      ram: (m.ram ?? []).map(([s, l, what]) => ({ start: P(s), endExclusive: P(s) + P(l), what })),
      hook: m.hook ?? null,
      sites: m.sites ?? [],
      trampolines: m.trampolines ?? [],
      owned: m.owned ?? [],
      testOnly: m.testOnly === true,
      vendor: m.vendor ?? null,
    };
  }
  const sites: DsLayout['sites'] = {};
  for (const [id, s] of Object.entries(raw.sites)) sites[id] = { start: P(s.start), endExclusive: P(s.start) + s.len, vanilla: s.vanilla, trampoline: s.trampoline ?? null };
  const trampolines: DsLayout['trampolines'] = {};
  for (const [id, t] of Object.entries(raw.trampolines)) trampolines[id] = { start: P(t.start), endExclusive: P(t.start) + t.len, scratch: t.scratch, vanillaCrc32: t.vanillaCrc32 !== undefined ? P(t.vanillaCrc32) >>> 0 : null };
  const owned: DsLayout['owned'] = {};
  for (const [id, o] of Object.entries(raw.owned)) owned[id] = { start: P(o.start), endExclusive: P(o.start) + o.len, owner: o.owner, why: o.why };
  return {
    version: raw.layoutVersion,
    rom: { start: P(raw.rom.start), endExclusive: P(raw.rom.endExclusive) },
    ram: { start: P(raw.ram.start), endExclusive: P(raw.ram.endExclusive) },
    hookCount: raw.hookCount,
    modules,
    sites,
    trampolines,
    owned,
  };
}

export const DS_LAYOUT: DsLayout = parseLayout(layoutJson as unknown as RawLayout);

/** Every ROM range a module may write: its slots, sites, trampolines and owned ranges. */
export function moduleWriteRanges(layout: DsLayout, module: string): { range: DsRange; kind: 'slot' | 'site' | 'trampoline' | 'owned'; id: string }[] {
  const m = layout.modules[module];
  if (!m) return [];
  return [
    ...m.rom.map((r, i) => ({ range: r, kind: 'slot' as const, id: `${module}#${i}` })),
    ...m.sites.map((s) => ({ range: layout.sites[s]!, kind: 'site' as const, id: s })),
    ...m.trampolines.map((t) => ({ range: layout.trampolines[t]!, kind: 'trampoline' as const, id: t })),
    ...m.owned.map((o) => ({ range: layout.owned[o]!, kind: 'owned' as const, id: o })),
  ];
}
