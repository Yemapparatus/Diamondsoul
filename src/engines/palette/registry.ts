// The palette mods this tool can apply (docs/PALETTES.md). Pure data: core, the UI and Node tests import it without
// pulling in the patch files themselves (src/engines/palette/browser.ts loads those in the browser).

import type { PaletteModId } from '../types';

export interface PaletteMod {
  readonly id: PaletteModId;
  readonly name: string;
  /** Follows the name: "v1.0", or "(Masked Dedede’s version)" for a version that has no number. */
  readonly version: string;
  /** The artist who made this version of the mod. Shown next to the control, in the footer and in the spoiler. */
  readonly author: string;
  /**
   * The mod this one is a newer version of (its id in this list). Its author made the colors this version starts
   * from, so every credit names them too: "by Masked Dedede, based on v1.0 by JonataGuitar" (paletteByline).
   */
  readonly basedOn?: PaletteModId;
  /** One line in our own words. */
  readonly description: string;
  /** Our share-link value (`pal=<code>`, docs/SHARE-LINKS.md). */
  readonly shareCode: string;
  /**
   * 'bps': the author's BPS release, unchanged. 'ips': an IPS patch of the colors (and other small writes) plus the
   * sprite sheet edits in `sheetsPath`, extracted from a patched ROM by tools/extract-palette-ips.mjs.
   */
  readonly format: 'bps' | 'ips';
  /** The patch file as vendored: vendor/<vendorPath>, imported as @vendor/<vendorPath> (vendor/PERMISSIONS.json). */
  readonly vendorPath: string;
  /** 'ips' mods: the sprite sheet edits (src/engines/palette/sheets.ts), vendored next to the patch. */
  readonly sheetsPath?: string;
  /**
   * The file name the author published, so users can recognise their copy. Only a mod the author published as a
   * file has one, and only such a mod offers to take the user's own copy when a build does not include it.
   */
  readonly originalFileName?: string;
  /** The clean USA ROM in, the recolored ROM out (8 MiB each): the BPS patch's own records, or ours for 'ips'. */
  readonly sourceSize: number;
  readonly sourceCrc32: number;
  readonly targetSize: number;
  readonly targetCrc32: number;
  /** SHA-256 of the patch file (vendor/palettes). Any file passing the CRC checks gives the same ROM. */
  readonly patchSha256: string;
  /** Size of the patch file in bytes. */
  readonly patchSize: number;
  /** 'ips' mods: CRC32 of the patch file (an IPS file records none of its own). */
  readonly patchCrc32?: number;
  /** 'ips' mods: SHA-256 of the sprite sheet file. */
  readonly sheetsSha256?: string;
}

export const PALETTES: readonly PaletteMod[] = [
  {
    id: 'symphony',
    name: 'Symphony of the Colors',
    version: 'v1.0',
    author: 'JonataGuitar',
    description: 'New colors for rooms, characters and enemies, in the spirit of Castlevania: Symphony of the Night.',
    shareCode: 'soc',
    format: 'bps',
    vendorPath: 'palettes/symphony-of-the-colors-v1.0.bps',
    originalFileName: 'Castlevania - AoS (USA) - Symphony of the Colors by Jonata Guitar v1.0.bps',
    sourceSize: 0x800000,
    sourceCrc32: 0x35536183,
    targetSize: 0x800000,
    targetCrc32: 0x00d0fddf,
    patchSha256: '03de3b167f9b79a6688d6e5aca1f8562080e191a6a35bab24108c1238df59a2c',
    patchSize: 141702,
  },
  {
    // Extracted on 2026-11-06 from a ROM the site owner had with it applied ("aria recolor.gba", CRC32 4b533d43): the
    // recolor JupiterClimb plays with. It is Symphony of the Colors v1.0 with 2,617 colors changed and one more sprite
    // sheet edited; no file of it was published, so the user cannot pick their own copy. It is a newer version made by
    // Masked Dedede (the site owner, 2026-11-08): the v1.0 colors it starts from are JonataGuitar's, the colors and the
    // sheet it changes beyond v1.0 are Masked Dedede's. Masked Dedede's permission is not confirmed yet; the owner keeps
    // it in the build meanwhile (vendor/PERMISSIONS.json).
    id: 'symphonyAlt',
    name: 'Symphony of the Colors',
    version: '(Masked Dedede’s version)',
    author: 'Masked Dedede',
    basedOn: 'symphony',
    description:
      'A newer version of Symphony of the Colors v1.0 with about 2,600 more colors changed, among them a black-and-red Shadow Knight and a gold Final Guard close to the original game’s.',
    shareCode: 'soa',
    format: 'ips',
    vendorPath: 'palettes/symphony-of-the-colors-alt.ips',
    sheetsPath: 'palettes/symphony-of-the-colors-alt.sheets.json',
    sourceSize: 0x800000,
    sourceCrc32: 0x35536183,
    targetSize: 0x800000,
    targetCrc32: 0x5962ae94,
    patchSha256: 'c26bda98ca7719a3b851327011767c275f6899be5f72d5f8bad5213e4729d753',
    patchSize: 23439,
    patchCrc32: 0x5288eafc,
    sheetsSha256: '5b56a7a129cc9fbccf25838e4a9b6aad98d963e6957ebd125d48361489c891fb',
  },
];

export function paletteMod(id: string | null | undefined): PaletteMod | undefined {
  return PALETTES.find((p) => p.id === id);
}

/** The mod `mod` is a newer version of (PaletteMod.basedOn), if any. */
export function paletteBase(mod: PaletteMod): PaletteMod | undefined {
  return mod.basedOn ? paletteMod(mod.basedOn) : undefined;
}

/** Everyone whose colors the mod has: its author, then the author of the version it is based on. */
export function paletteArtists(mod: PaletteMod): string[] {
  const base = paletteBase(mod);
  return base && base.author !== mod.author ? [mod.author, ...paletteArtists(base)] : [mod.author];
}

/** Who the mod is by: "JonataGuitar", or "Masked Dedede, based on v1.0 by JonataGuitar". */
export function paletteByline(mod: PaletteMod): string {
  const base = paletteBase(mod);
  return base ? `${mod.author}, based on ${base.version} by ${paletteByline(base)}` : mod.author;
}

/**
 * "Symphony of the Colors v1.0 by JonataGuitar", "Symphony of the Colors (Masked Dedede’s version) by Masked Dedede,
 * based on v1.0 by JonataGuitar" (the spoiler's Palette: line).
 */
export function paletteCredit(mod: PaletteMod): string {
  return `${mod.name} ${mod.version} by ${paletteByline(mod)}`;
}

/**
 * The spoiler's Credits lines for the mod (without the "  - "): its author, then the author of each version it is
 * based on.
 */
export function paletteCreditLines(mod: PaletteMod): string[] {
  const base = paletteBase(mod);
  if (!base) return [`${mod.author}: the palette mod ${mod.name} ${mod.version}`];
  return [
    `${mod.author}: the palette mod ${mod.name} ${mod.version}, based on ${base.version} by ${paletteByline(base)}`,
    ...paletteCreditLines(base).map((l, i) => (i === 0 ? `${l}, which ${mod.author}’s version is based on` : l)),
  ];
}
