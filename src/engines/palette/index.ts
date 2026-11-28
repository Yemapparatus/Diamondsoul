// Palette mods (docs/PALETTES.md): the registry, our BPS and IPS appliers and the sprite sheet edits, the merge into a
// randomized ROM, and the provider the pipeline asks for "the clean ROM with this palette mod". Environment-agnostic:
// the browser hands the provider a loader that fetches the bundled files (./browser.ts), Node tests one that reads
// vendor/, and a public build without a BPS mod's file uses the copy the user picks (validated by the same checks).

import { crc32 } from '../../core/rom';
import type { Bytes, PaletteModId, PaletteProvider } from '../types';
import { BpsError, applyBps, readBpsHeader, type BpsHeader } from './bps';
import { applyIps } from './ips';
import { paletteByline, paletteCredit, paletteMod, type PaletteMod } from './registry';
import { applySheetEdits, parseSheetEdits, sheetRooms } from './sheets';

export { PALETTES, paletteMod, paletteCredit, paletteByline, paletteArtists, paletteCreditLines, type PaletteMod } from './registry';
export { applyBps, readBpsHeader, hasBpsMagic, BpsError, type BpsErrorCode, type BpsHeader, type ApplyBpsResult } from './bps';
export { changedColorWords, mergeColorWords, paletteMergeStats, type PaletteMergeStats } from './merge';
export { applyIps, ipsFootprint, readIpsWrites, normalizeRanges, rangesOverlap, type ByteRanges, type IpsWrites } from './ips';
export { applySheetEdits, parseSheetEdits, sheetRooms, SheetError, type SheetEdit, type ApplySheetsResult } from './sheets';
export { lz77Compress, lz77Decompress, lz77Literals, Lz77Error } from './lz77';

export type PaletteErrorCode =
  | 'UNKNOWN_PALETTE' // no such palette id
  | 'NOT_INCLUDED' // the patch file is not part of this build (public-build stub) and the user gave none
  | 'LOAD_FAILED' // the bundled patch file could not be loaded
  | 'BAD_PATCH' // not a BPS (or IPS) file, or a damaged one
  | 'WRONG_PATCH' // a valid patch, but not this palette mod (another mod, or another version)
  | 'WRONG_ROM'; // the input is not the clean USA ROM the mod is made for

export class PaletteError extends Error {
  readonly code: PaletteErrorCode;
  constructor(code: PaletteErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PaletteError';
    this.code = code;
  }
}

/** First bytes of vendor-stub/palettes/* (public builds without the patch file). Not a BPS or IPS file on purpose. */
export const PALETTE_STUB_MARKER = 'aos-vendor-stub:palette';

export function isPaletteStub(bytes: Uint8Array): boolean {
  const m = PALETTE_STUB_MARKER;
  if (bytes.length < m.length) return false;
  for (let i = 0; i < m.length; i++) if (bytes[i] !== m.charCodeAt(i)) return false;
  return true;
}

const hex = (v: number) => (v >>> 0).toString(16).padStart(8, '0');

function modOf(id: string): PaletteMod {
  const mod = paletteMod(id);
  if (!mod) throw new PaletteError('UNKNOWN_PALETTE', `Unknown palette "${id}".`);
  return mod;
}

/** What a palette patch turns into what: the BPS header's records, or the registry's for an IPS mod. */
export type PalettePatchHeader = Pick<BpsHeader, 'sourceSize' | 'sourceCrc32' | 'targetSize' | 'targetCrc32'>;

/**
 * Checks that `bytes` is this palette mod's patch: for a BPS mod a sound BPS file (magic, its own CRC32) whose source
 * and target records are the ones in the registry; for an IPS mod exactly the vendored IPS file (size and CRC32).
 * Throws PaletteError ('NOT_INCLUDED' for the public-build stub, 'BAD_PATCH', 'WRONG_PATCH'); returns the header.
 * Needs no ROM.
 */
export function checkPalettePatch(id: PaletteModId, bytes: Uint8Array): PalettePatchHeader {
  const mod = modOf(id);
  if (isPaletteStub(bytes)) throw new PaletteError('NOT_INCLUDED', notIncludedMessage(mod));
  if (mod.format === 'ips') {
    if (!hasIpsMagic(bytes)) throw new PaletteError('BAD_PATCH', `This is not an IPS patch. The ${mod.name} ${mod.version} patch is an IPS file.`);
    if (bytes.length !== mod.patchSize || crc32(bytes) !== mod.patchCrc32) {
      throw new PaletteError('WRONG_PATCH', `This IPS patch is not ${paletteCredit(mod)} (${bytes.length} bytes, CRC32 ${hex(crc32(bytes))}).`);
    }
    return { sourceSize: mod.sourceSize, sourceCrc32: mod.sourceCrc32, targetSize: mod.targetSize, targetCrc32: mod.targetCrc32 };
  }
  let h: BpsHeader;
  if (hasIpsMagic(bytes)) throw new PaletteError('BAD_PATCH', ipsInsteadMessage(mod));
  try {
    h = readBpsHeader(bytes);
  } catch (e) {
    if (e instanceof BpsError) throw new PaletteError('BAD_PATCH', `${e.message} Choose the ${mod.name} ${mod.version} .bps file.`, { cause: e });
    throw e;
  }
  if (h.sourceSize !== mod.sourceSize || h.sourceCrc32 !== mod.sourceCrc32 || h.targetSize !== mod.targetSize || h.targetCrc32 !== mod.targetCrc32) {
    throw new PaletteError(
      'WRONG_PATCH',
      `This BPS patch is not ${paletteCredit(mod)}: it turns a file with CRC32 ${hex(h.sourceCrc32)} into one with CRC32 ${hex(h.targetCrc32)}, ` +
        `but the mod turns the clean USA ROM (CRC32 ${hex(mod.sourceCrc32)}) into CRC32 ${hex(mod.targetCrc32)}.`,
    );
  }
  return h;
}

/** checkPalettePatch as a result object, for file pickers. */
export function validatePalettePatch(id: PaletteModId, bytes: Uint8Array): { ok: true; header: PalettePatchHeader } | { ok: false; error: PaletteError } {
  try {
    return { ok: true, header: checkPalettePatch(id, bytes) };
  } catch (e) {
    if (e instanceof PaletteError) return { ok: false, error: e };
    throw e;
  }
}

export function notIncludedMessage(mod: PaletteMod): string {
  if (!mod.originalFileName) return `The ${mod.name} ${mod.version} patch files (palette mod by ${paletteByline(mod)}) are not included in this build. Choose another palette in the Palette section.`;
  return `The ${mod.name} patch file (palette mod by ${paletteByline(mod)}) is not included in this build. Choose your copy of "${mod.originalFileName}" in the Palette section.`;
}

/** An IPS file ("PATCH"): the mod also comes as an IPS release, but this option takes the BPS release. */
function hasIpsMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x50 && bytes[1] === 0x41 && bytes[2] === 0x54 && bytes[3] === 0x43 && bytes[4] === 0x48;
}

function ipsInsteadMessage(mod: PaletteMod): string {
  return `This is an IPS patch, not a BPS patch. If it is the IPS release of ${mod.name}, choose the .bps release instead: "${mod.originalFileName}".`;
}

export interface PaletteProviderOptions {
  /**
   * Loads a bundled file of the mod, `vendorPath` being mod.vendorPath or mod.sheetsPath (browser: fetch the asset;
   * Node: read vendor/). Without it only user patches of BPS mods work.
   */
  loadBundled?: (mod: PaletteMod, vendorPath: string) => Promise<Uint8Array>;
  /** Patch files the user picked; used instead of the bundled file and checked the same way. */
  userPatches?: Partial<Record<PaletteModId, Uint8Array>>;
}

export interface PaletteProviderWithSource extends PaletteProvider {
  /** Where the patch for `id` comes from: the user's file, or the bundled one (which may still turn out missing). */
  sourceOf(id: PaletteModId): 'user' | 'bundled';
}

/**
 * The provider the pipeline uses. It keeps the last result (one 8 MiB copy), so generating again from the same ROM
 * object does not apply the patch again.
 */
export function createPaletteProvider(opts: PaletteProviderOptions = {}): PaletteProviderWithSource {
  const bundled = new Map<string, Promise<Uint8Array>>();
  const rooms = new Map<PaletteModId, [number, number][]>();
  let last: { id: PaletteModId; patch: Uint8Array; clean: Bytes; crc: number; out: Bytes } | null = null;

  function bundledFile(mod: PaletteMod, vendorPath: string): Promise<Uint8Array> {
    if (!opts.loadBundled) return Promise.reject(new PaletteError('NOT_INCLUDED', notIncludedMessage(mod)));
    let p = bundled.get(vendorPath);
    if (!p) {
      p = opts.loadBundled(mod, vendorPath).catch((e: unknown) => {
        bundled.delete(vendorPath); // a failed load may be retried next time
        if (e instanceof PaletteError) throw e;
        throw new PaletteError('LOAD_FAILED', `Could not load the ${mod.name} patch file: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
      });
      bundled.set(vendorPath, p);
    }
    return p;
  }

  async function patchBytes(mod: PaletteMod): Promise<Uint8Array> {
    const user = opts.userPatches?.[mod.id];
    if (user) return user;
    return bundledFile(mod, mod.vendorPath);
  }

  /** An IPS mod: the IPS patch, then the sprite sheets, then the result's CRC32. */
  async function applyIpsMod(mod: PaletteMod, patch: Uint8Array, cleanRom: Bytes): Promise<Bytes> {
    const sheetsFile = await bundledFile(mod, mod.sheetsPath!);
    let out: Uint8Array;
    try {
      const sheets = parseSheetEdits(sheetsFile);
      if (!sheets) throw new PaletteError('NOT_INCLUDED', notIncludedMessage(mod));
      out = cleanRom.slice();
      applyIps(out, patch);
      // Each compression may take tens of milliseconds: let the page (or the event loop) run between them.
      await applySheetEdits(out, cleanRom, sheets, () => new Promise((r) => setTimeout(r, 0)));
      rooms.set(mod.id, sheetRooms(sheets));
    } catch (e) {
      if (e instanceof PaletteError) throw e;
      throw new PaletteError('BAD_PATCH', `The ${mod.name} ${mod.version} patch files are damaged: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
    if (crc32(out) !== mod.targetCrc32) {
      throw new PaletteError('BAD_PATCH', `The ${mod.name} ${mod.version} patch files do not give the recolored ROM they should (CRC32 ${hex(mod.targetCrc32)}).`);
    }
    return out;
  }

  return {
    sourceOf: (id) => (opts.userPatches?.[id] ? 'user' : 'bundled'),
    wholeRanges: (id) => rooms.get(id) ?? [],
    async patchedClean(id, cleanRom, o = {}) {
      const mod = modOf(id);
      const patch = await patchBytes(mod);
      const header = checkPalettePatch(id, patch);
      if (cleanRom.length !== header.sourceSize) {
        throw new PaletteError('WRONG_ROM', `${mod.name} is made for the clean USA ROM (${header.sourceSize} bytes); this ROM has ${cleanRom.length} bytes.`);
      }
      const crc = o.sourceCrc32 ?? crc32(cleanRom);
      if (crc >>> 0 !== header.sourceCrc32) {
        throw new PaletteError('WRONG_ROM', `${mod.name} is made for the clean USA ROM (CRC32 ${hex(header.sourceCrc32)}); this ROM has CRC32 ${hex(crc)}.`);
      }
      if (last && last.id === id && last.patch === patch && last.clean === cleanRom && last.crc === crc) return last.out;
      if (mod.format === 'ips') {
        const out = await applyIpsMod(mod, patch, cleanRom);
        last = { id, patch, clean: cleanRom, crc, out };
        return out;
      }
      let out: Bytes;
      try {
        out = applyBps(cleanRom, patch, { sourceCrc32: crc }).target;
      } catch (e) {
        if (e instanceof BpsError) {
          if (e.code === 'SOURCE_CRC' || e.code === 'SOURCE_SIZE') throw new PaletteError('WRONG_ROM', e.message, { cause: e });
          throw new PaletteError('BAD_PATCH', `The ${mod.name} patch file is damaged: ${e.message}`, { cause: e });
        }
        throw e;
      }
      last = { id, patch, clean: cleanRom, crc, out };
      return out;
    },
  };
}
