// Every checked-in DiamondSoul template file, by module. Our own modules are picked up from ./templates/*.json
// (written by tools/build-diamond.mjs), so a new module needs no edit here. Xanthus-derived modules come through
// '@vendor/diamond' (vendor/diamond, or vendor-stub/diamond in a public build without his permission).

import type { DsModuleTemplates } from './template';
import roomEffectsVendor from '@vendor/diamond/roomEffects.json';

const own = import.meta.glob<DsModuleTemplates>('./templates/*.json', { eager: true, import: 'default' });

function collect(): Record<string, DsModuleTemplates> {
  const out: Record<string, DsModuleTemplates> = {};
  for (const t of Object.values(own)) out[t.module] = t;
  const v = roomEffectsVendor as unknown as DsModuleTemplates;
  out[v.module] = v;
  return out;
}

export const DS_TEMPLATES: Readonly<Record<string, DsModuleTemplates>> = collect();
