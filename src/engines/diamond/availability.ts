// Whether this build ships the third-party-derived DiamondSoul templates (for the UI: greyed-out switches with a
// reason in a public build without the author's recorded permission). Reads only the small availability file that
// tools/build-diamond.mjs writes next to the templates (vendor/diamond, or vendor-stub/diamond in a public build), so
// the page never carries the templates themselves.

import availability from '@vendor/diamond/availability.json';

export type DiamondVendorState = 'included' | 'stub' | 'placeholder';

const BY_VENDOR: Readonly<Record<string, readonly string[]>> = { xanthus: ['roomEffects'] };

/** 'stub' = public build without permission; 'placeholder' = the module's code has not been written yet. */
export function diamondVendorState(vendor: string): DiamondVendorState {
  const modules = (availability as { modules: Record<string, DiamondVendorState> }).modules;
  const states = (BY_VENDOR[vendor] ?? []).map((m) => modules[m] ?? 'stub');
  if (states.includes('stub')) return 'stub';
  if (states.includes('placeholder')) return 'placeholder';
  return 'included';
}
