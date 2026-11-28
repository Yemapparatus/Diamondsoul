// Our port of Fuse's relinker (Patches view, format "Relink Obj/Tar"). Entry point used by the Fuse adapter
// (src/engines/fuse/index.ts, FuseRelinkFn). Byte-identical to the original; see docs/RELINK.md.
import type { NamedFile } from '../../types';
import { type Elf32 } from './elf32';
import { RelinkError } from './errors';
import { gameConfig, type GameConfig } from './game-config';
import { flattenEntries, loadRelinkUploads, type LoadResult, type RelinkEntry } from './load';
import { replaceLink, type RelinkMapping } from './replace-link';
import { hexX } from './bytes';

export { parseElf32, type Elf32 } from './elf32';
export { parseTar } from './tar';
export {
  loadRelinkFiles,
  loadRelinkUploads,
  flattenEntries,
  type RelinkEntry,
  type LoadResult,
  type RelinkRejection,
  type LostRelinkUpload,
} from './load';
export { RelinkError, ElfError, TarError } from './errors';
export { RelinkConverter, type RelinkMapping } from './replace-link';
export { gameConfig, CODE_START, CODE_END, DATA_END, ARM_BRANCH_SITES } from './game-config';

export interface RelinkResult {
  /** Image handed to the randomizer: the relinked ROM (8, 16 or 32 MiB), or the input when nothing was relinked. */
  rom: Uint8Array;
  /**
   * ReplaceLink$$anon$1.$A (what RelinkRebaseConfig.wB answers): vanilla address -> new address, undefined
   * when the address was deleted or is not covered by any mapping. Addresses >= 0x086511E8 are shifted to
   * newDataEnd + (addr - 0x086511E8). Identity when nothing was relinked (ShiftRebaseConfig by 0).
   */
  convert(addr: number): number | undefined;
  /** ReplaceLink$$anon$1.Yc (RelinkRebaseConfig.w): like convert, but throws "Converter cannot find address %X". */
  convertStrict(addr: number): number;
  /**
   * Console lines the page prints during the Randomize click, in order: share de-dup, duplicate retargets,
   * mappings, "%s - %08X". Empty when nothing was relinked.
   */
  log: string[];
  /**
   * Console lines the page prints when the files are ADDED (one per rejected file, e.g. "Invalid Object Size: x.o"
   * or "Invalid entry size"), before any click. Not part of a generation's console; each is also in `warnings`.
   */
  loadLog: string[];
  /** false when the page would not have relinked (no file survived loading): use the default rebase. */
  relinked: boolean;
  /** Resolved global symbols and symbol lists, in log order. */
  symbols: Array<[string, number]>;
  /** The converter's entries in address order (empty when not relinked). */
  mappings: readonly RelinkMapping[];
  /** Rebased 0x086511E8, i.e. where symbol lists and appended data start (null when not relinked). */
  newDataEnd: number | null;
  /**
   * End of everything the relinker placed (null when not relinked). Fuse rebases its free space to
   * newDataEnd + (addr - 0x086511E8), so relinked bytes in [convert(0x08651200), imageEnd) lie in Fuse's free space
   * and are overwritten wherever the settings make Fuse write there: the original's latent bug, reproduced
   * (docs/RELINK.md "Latent bug").
   */
  imageEnd: number | null;
  /**
   * Notes about what the page does with the files without telling the user in the click's console: files skipped
   * while loading (their load line), uploads dropped because a file crashed the page's reader. Not console lines.
   */
  warnings: string[];
  /** What the Patches view would list (sorted by file name; archives with their object members). */
  entries: RelinkEntry[];
}

/** Share de-dup of the click handler (pretty/fuse.js 6432-6454): highest version per id, ties keep the first. */
function dedupShared(elfs: readonly Elf32[], log: string[]): Elf32[] {
  const best = new Map<string, { version: number; index: number }>();
  elfs.forEach((elf, index) => {
    if (!elf.shared) return;
    const { id, version } = elf.shared;
    const cur = best.get(id);
    if (cur !== undefined && version <= cur.version) log.push(`Dropping duplicate share ${id} version ${version}`);
    else best.set(id, { version, index });
  });
  return elfs.filter((elf, index) => !elf.shared || best.get(elf.shared.id)!.index === index);
}

function notRelinked(rom: Uint8Array, loadLog: string[], warnings: string[], entries: RelinkEntry[]): RelinkResult {
  return {
    rom,
    convert: (a) => a | 0,
    convertStrict: (a) => a | 0,
    log: [],
    loadLog,
    relinked: false,
    symbols: [],
    mappings: [],
    newDataEnd: null,
    imageEnd: null,
    warnings,
    entries,
  };
}

/**
 * Relink already-parsed objects (the list the click handler builds: entries flattened in file-name order).
 * `log` receives the click's console lines. Throws RelinkError with the original message when the original
 * would throw; error.log holds the lines printed before that.
 */
export function relinkObjects(rom: Uint8Array, objects: readonly Elf32[], log: string[] = [], cfg: GameConfig = gameConfig()): RelinkResult {
  try {
    const kept = dedupShared(objects, log);
    const res = replaceLink(rom, kept, cfg, log);
    for (const [name, addr] of res.symbols) log.push(`${name} - ${hexX(addr, 8)}`);
    const conv = res.converter;
    return {
      rom: res.rom,
      convert: (a) => conv.convert(a),
      convertStrict: (a) => conv.convertStrict(a),
      log,
      loadLog: [],
      relinked: true,
      symbols: res.symbols,
      mappings: conv.mappings(),
      newDataEnd: conv.newDataEnd,
      imageEnd: res.imageEnd,
      warnings: [],
      entries: [],
    };
  } catch (e) {
    if (e instanceof RelinkError) e.log = log.slice();
    throw e;
  }
}

/** User-facing notes for what loading did silently or only in the console (RelinkResult.warnings). */
function loadWarnings(loaded: LoadResult): string[] {
  const out = loaded.rejected.map((r) => `Relink file "${r.file}" was not added: ${r.message} (the original page prints this when the file is added and skips the file)`);
  for (const l of loaded.lost) {
    out.push(
      `Relink upload ${l.files.map((f) => `"${f}"`).join(', ')} dropped by the original page (uncaught ${l.error.javaClass} while reading "${l.file}"); none of its files is relinked`,
    );
  }
  return out;
}

/**
 * Relink files added in several uploads (drops / file selections, in the order they were added), like the
 * Patches view: each upload is read on its own, an upload with a file that crashes the page's reader is dropped
 * alone, and the surviving entries are sorted by file name and relinked by the Randomize click.
 */
export async function relinkUploads(rom: Uint8Array, uploads: ReadonlyArray<readonly NamedFile[]>): Promise<RelinkResult> {
  const loaded = loadRelinkUploads(uploads);
  const loadLog = loaded.log.slice();
  const warnings = loadWarnings(loaded);
  // With an empty list the page keeps the default rebase and never runs the relinker (pretty/fuse.js 6426, 6958).
  if (loaded.entries.length === 0) return notRelinked(rom, loadLog, warnings, []);
  try {
    const res = relinkObjects(rom, flattenEntries(loaded.entries), []);
    return { ...res, loadLog, warnings, entries: loaded.entries };
  } catch (e) {
    if (e instanceof RelinkError) e.loadLog = loadLog;
    throw e;
  }
}

/**
 * FuseRelinkFn: `rom` is the 8 MiB-normalised input, `objects` the .o / .tar files of ONE upload. Loads them like
 * the Patches view, then relinks like the Randomize click handler. For files added in several uploads use
 * relinkUploads (or refuse a lost upload when it is added: loadRelinkFiles(upload).lost is non-empty).
 */
export async function relink(rom: Uint8Array, objects: NamedFile[]): Promise<RelinkResult> {
  return relinkUploads(rom, [objects]);
}
