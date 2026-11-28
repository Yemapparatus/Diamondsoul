// Pure helpers for the UI (no DOM, no React): seed and stat input rules, list filtering and sorting,
// file naming and readable error descriptions. Unit-tested in tests/ui.test.ts.

import { QOL_STAT_LIMITS, clampQolStat, toIntOption, type QolEnumEntry, type QolStatKey } from '../core';
import type { LoadedRom } from './useRom';

export const SEED_MIN = -2147483648;
export const SEED_MAX = 2147483647;

/**
 * The seed a typed text stands for, or null when Fuse would reject it. Fuse runs Integer.parseInt on every
 * keystroke and ignores text it cannot parse, so the field reverts (docs/re/fuse-settings.md §3.4). We accept the
 * same strings (optional sign, decimal digits, int32 range); surrounding spaces are tolerated as our own leniency.
 */
export function parseSeedInput(text: string): number | null {
  return toIntOption(text.trim());
}

/** A uniformly random signed 32-bit seed (Fuse's "Roll New" can also give negative seeds). */
export function rollSeed(random: (a: Int32Array) => Int32Array = (a) => globalThis.crypto.getRandomValues(a)): number {
  return random(new Int32Array(1))[0]!;
}

/**
 * Live value while a stat is being typed: a plain integer already inside the limits, else null (the field then
 * keeps the draft and clamps on blur, so typing "3" on the way to "300" is not clamped to the minimum).
 */
export function liveStatValue(stat: QolStatKey, text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  const { min, max } = QOL_STAT_LIMITS[stat];
  return n >= min && n <= max ? n : null;
}

/**
 * Value stored when the stat field is left: the original reducer's clamp, quirks included (blank counts as 0,
 * so HP/MP become 1; fractions are truncated; text that is not a number becomes 0). docs/re/qol-engine.md §3.1.
 */
export function commitStatText(stat: QolStatKey, text: string): number {
  return clampQolStat(stat, text);
}

/** A ban-table id as the QoL page shows it: two-digit uppercase hex ("0A", "1A"; docs/re/qol-options.md §13). */
export function enumIdHex(id: number): string {
  return id.toString(16).toUpperCase().padStart(2, '0');
}

/**
 * Ban-table search: case-insensitive substring of the name, or the exact id in hex as the table shows it ("1a",
 * "1A" or "0x1A"). Keeps the input order.
 */
export function filterEnumEntries(entries: readonly QolEnumEntry[], query: string): QolEnumEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  const hex = /^(?:0x)?([0-9a-f]+)$/.exec(q);
  const asId = hex ? parseInt(hex[1]!, 16) : null;
  return entries.filter((e) => e.id === asId || e.name.toLowerCase().includes(q));
}

/**
 * Files in the order Fuse applies relink objects: by name with Java's String.compareTo (UTF-16 code units, which is
 * what JavaScript's < does), stable, so equal names keep their upload order (docs/RELINK.md §2). `index` is the
 * position in the original list.
 */
export function sortFilesByName<T extends { name: string }>(files: readonly T[]): { file: T; index: number }[] {
  return files
    .map((file, index) => ({ file, index }))
    .sort((a, b) => (a.file.name < b.file.name ? -1 : a.file.name > b.file.name ? 1 : 0));
}

/** Identifies a loaded input ROM by content (loading the same file again is not a change). */
export function romKeyOf(rom: LoadedRom | null): string | null {
  return rom ? `${rom.identity.crc32Hex}/${rom.identity.fuseChecksumHex}/${rom.identity.size}` : null;
}

/** "aosrand_5_(csqol).gba" -> "aosrand_5_(csqol)_spoiler.txt". */
export function spoilerFileName(romFileName: string): string {
  return romFileName.replace(/\.[^.]+$/, '') + '_spoiler.txt';
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} bytes`;
}

/** Largest file we read into memory as a ROM (GBA cartridges top out at 32 MiB). */
export const MAX_ROM_BYTES = 64 * 1024 * 1024;

export interface ErrorDescription {
  title: string;
  message: string;
  /** Machine-readable code when the error carries one (FuseEngineError / CombinedPipelineError). */
  code?: string;
  /** Extra lines worth showing in a collapsed block (Fuse console output, exception class). */
  details: string[];
}

const FUSE_ERROR_TITLES: Record<string, string> = {
  NOT_INCLUDED: 'The Fuse randomizer is not included in this build',
  BUNDLE_MISMATCH: 'The Fuse engine file is not the expected version',
  BUNDLE_INIT: 'The Fuse engine could not start',
  BAD_REQUEST: 'Fuse refused these settings',
  RELINK_UNAVAILABLE: 'Relinking is not available in this build',
  RELINK_FAILED: 'Relinking the patch objects failed',
  GENERATION_FAILED: "Fuse's randomizer failed for this seed and these settings",
  WORKER_FAILED: 'The background worker stopped unexpectedly',
};

const FUSE_ERROR_HINTS: Record<string, string> = {
  GENERATION_FAILED: 'The original page fails the same way. Try another seed or change a setting.',
  RELINK_FAILED: 'Check the relink objects; the original page rejects them the same way.',
  WORKER_FAILED: 'Reload the page and try again. Very old browsers cannot run module workers.',
  BUNDLE_MISMATCH: 'The randomizer file this page loaded is not the one it was built with. Reload the page; if it keeps happening, the site is serving a changed file.',
};

const PIPELINE_ERROR_TITLES: Record<string, string> = {
  PALETTE_NEEDS_CLEAN_ROM: 'The palette mod needs the clean USA ROM',
  PALETTE_UNAVAILABLE: 'The palette mod is not available',
};

const PALETTE_ERROR_TITLES: Record<string, string> = {
  // The message itself says that the file is not included and where to choose it.
  NOT_INCLUDED: 'The palette mod needs its patch file',
  LOAD_FAILED: 'The palette patch file could not be loaded',
  BAD_PATCH: 'The palette patch file is not usable',
  WRONG_PATCH: 'That is a different patch',
  WRONG_ROM: 'The palette mod needs the clean USA ROM',
  UNKNOWN_PALETTE: 'Unknown palette',
};

/** What the UI knows about the failed run. */
export interface ErrorContext {
  /** The input ROM is the clean USA dump (false: the ROM is the likeliest cause of a failure inside Fuse). */
  romIsClean?: boolean;
}

/** Hint for a Fuse failure on a ROM that is not the clean USA dump: the ROM comes first, not the seed. */
const UNCLEAN_ROM_HINT =
  'The loaded ROM is not the clean USA ROM, which is the most likely cause: load the clean ROM and generate again. Fuse’s own page fails the same way.';

/** Turns anything thrown during generation into text for the UI. */
export function describeError(e: unknown, ctx: ErrorContext = {}): ErrorDescription {
  if (e && typeof e === 'object') {
    const err = e as { name?: unknown; code?: unknown; message?: unknown; fuseClass?: unknown; spoiler?: unknown };
    const message = typeof err.message === 'string' ? err.message : String(e);
    const code = typeof err.code === 'string' ? err.code : undefined;
    if (err.name === 'CombinedPipelineError') {
      return {
        title: code === 'BAD_SEED' ? 'Invalid seed' : (code && PIPELINE_ERROR_TITLES[code]) || 'These settings cannot be combined',
        message,
        ...(code ? { code } : {}),
        details: [],
      };
    }
    if (err.name === 'PaletteError') {
      return { title: (code && PALETTE_ERROR_TITLES[code]) || 'The palette mod could not be applied', message, ...(code ? { code } : {}), details: [] };
    }
    if (err.name === 'FuseEngineError' && code) {
      const details: string[] = [];
      if (typeof err.fuseClass === 'string') details.push(`Exception inside Fuse: ${err.fuseClass}`);
      if (Array.isArray(err.spoiler) && err.spoiler.length) details.push('Fuse console output before the failure:', ...err.spoiler.map(String));
      const romFirst = code === 'GENERATION_FAILED' && ctx.romIsClean === false;
      const hint = romFirst ? UNCLEAN_ROM_HINT : FUSE_ERROR_HINTS[code];
      const title = romFirst ? "Fuse's randomizer failed on this ROM" : (FUSE_ERROR_TITLES[code] ?? 'The Fuse randomizer failed');
      return { title, message: hint ? `${message} ${hint}` : message, code, details };
    }
    if (/QoL templates not included/i.test(message)) {
      return { title: 'The CopperSoul QoL patch is not included in this build', message, details: [] };
    }
    return { title: 'Generation failed', message, ...(code ? { code } : {}), details: [] };
  }
  return { title: 'Generation failed', message: String(e), details: [] };
}
