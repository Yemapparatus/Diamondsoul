// Browser loader for the bundled palette patches. '@vendor/palettes' resolves to vendor/palettes in private builds and
// to vendor-stub/palettes in a public build where either palette component has no recorded permission
// (vendor/PERMISSIONS.json; both are permissionGranted, Masked Dedede's own permission is not confirmed yet); the stubs
// are not patch files, so the provider reports NOT_INCLUDED and the page says so (and, for a mod the author published
// as a file, asks for the user's own copy instead).

import symphonyUrl from '@vendor/palettes/symphony-of-the-colors-v1.0.bps?url';
import symphonyAltUrl from '@vendor/palettes/symphony-of-the-colors-alt.ips?url';
import symphonyAltSheetsUrl from '@vendor/palettes/symphony-of-the-colors-alt.sheets.json?url';
import { PaletteError, isPaletteStub, type PaletteMod } from './index';

/** URL of each bundled file, by its vendor path (PaletteMod.vendorPath / sheetsPath). */
const URLS: Record<string, string> = {
  'palettes/symphony-of-the-colors-v1.0.bps': symphonyUrl,
  'palettes/symphony-of-the-colors-alt.ips': symphonyAltUrl,
  'palettes/symphony-of-the-colors-alt.sheets.json': symphonyAltSheetsUrl,
};
const loaded = new Map<string, Promise<Uint8Array>>();

/**
 * A bundled file of `mod` (or its public-build stub): `vendorPath` defaults to the patch itself. Fetched once
 * (141 kB for Symphony of the Colors v1.0, 23 kB + 114 kB for Masked Dedede’s version), a failed fetch is retried.
 */
export function loadBundledPalette(mod: PaletteMod, vendorPath: string = mod.vendorPath): Promise<Uint8Array> {
  let p = loaded.get(vendorPath);
  if (!p) {
    p = (async () => {
      const url = URLS[vendorPath];
      if (!url) throw new PaletteError('LOAD_FAILED', `This build has no file ${vendorPath} for ${mod.name}.`);
      const res = await fetch(url);
      if (!res.ok) throw new PaletteError('LOAD_FAILED', `Could not load the ${mod.name} patch file (HTTP ${res.status}).`);
      return new Uint8Array(await res.arrayBuffer());
    })();
    p.catch(() => loaded.delete(vendorPath));
    loaded.set(vendorPath, p);
  }
  return p;
}

/**
 * Whether this build ships the patch file for `mod`:
 *   * 'bundled': it does (and it loaded);
 *   * 'missing': it does not (a public build without permission: the file is the stub);
 *   * 'failed': loading it failed (network, HTTP error), so nothing is known; `message` says why. Asking again retries.
 */
export type BundledPaletteStatus = { state: 'bundled' } | { state: 'missing' } | { state: 'failed'; message: string };

export async function bundledPaletteStatus(mod: PaletteMod): Promise<BundledPaletteStatus> {
  try {
    return isPaletteStub(await loadBundledPalette(mod)) ? { state: 'missing' } : { state: 'bundled' };
  } catch (e) {
    const message = e instanceof PaletteError ? e.message : `Could not load the ${mod.name} patch file (${e instanceof Error ? e.message : String(e)}).`;
    return { state: 'failed', message };
  }
}
