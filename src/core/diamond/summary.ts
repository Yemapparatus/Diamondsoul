// One-line summaries of DiamondSoul settings (spoiler header, Generate card).

import type { DiamondSettings, DsParamValue } from '../../engines/types';
import { dsBoss } from './bosses';
import { DS_MODS, choiceLabel, formatIntParam, paramDefault, type DsParamDef } from './registry';
import { activeDiamondMods, normalizeDiamondSettings } from './settings';

function same(a: DsParamValue, b: DsParamValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** "Label: value" of one parameter. */
export function describeParam(p: DsParamDef, v: DsParamValue): string {
  switch (p.kind) {
    case 'bool':
      return `${p.label}: ${v ? 'on' : 'off'}`;
    case 'int':
      return `${p.label}: ${formatIntParam(p, v as number)}`;
    case 'choice':
      return `${p.label}: ${choiceLabel(p, v as string)}`;
    case 'multi':
      return `${p.label}: ${(v as string[]).map((x) => choiceLabel(p, x)).join(', ') || 'none'}`;
    case 'bossMap': {
      const m = v as Record<string, string>;
      const on = p.bosses.filter((b) => m[b] !== 'off').map((b) => `${dsBoss(b)!.name} ${choiceLabel(p, m[b]!).toLowerCase()}`);
      return `${p.label}: ${on.join(', ') || 'none'}`;
    }
  }
}

/** The switched-on mods with their non-default parameters; "off" when the master switch is off. */
export function diamondSummary(s: DiamondSettings | null | undefined): string {
  if (!s?.enabled) return 'off';
  const n = normalizeDiamondSettings(s);
  const active = activeDiamondMods(s);
  if (!active.length) return 'on, no mod switched on (the ROM is unchanged)';
  const parts = DS_MODS.filter((d) => active.includes(d.id)).map((d) => {
    const changed = d.params.filter((p) => !same(n.mods[d.id].params[p.id]!, paramDefault(p)) || p.kind === 'bossMap');
    return changed.length ? `${d.title} (${changed.map((p) => describeParam(p, n.mods[d.id].params[p.id]!)).join('; ')})` : d.title;
  });
  return parts.join(', ') + (n.restampMarkers ? '' : '; naming-screen markers not recomputed');
}
