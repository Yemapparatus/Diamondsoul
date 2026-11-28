// What the Patches view does with dropped/selected relink files (`pe`, pretty/fuse.js 5608-5646):
// try ELF; on "Invalid Magic" try tar and keep its *.o members that parse; log other failures and skip the file;
// finally sort the whole list by file name (stable). Tar members keep their archive order.
//
// Each drop / file selection is one UPLOAD: its own FileReader chain, started with an empty list. Only when the
// chain reaches its last file is the result merged into the list (`a.Db.jj.Fd(E)`, then the stable sort). A file
// that throws something other than an ELF/tar format error kills that chain, so that upload never reaches the
// list, while earlier uploads stay listed. This module has no dependency on Fuse's site lists, so a UI can call
// `loadRelinkFiles` when files are added (to show what the page would list, and to refuse a lost upload).
import type { NamedFile } from '../../types';
import { compareJavaStrings } from './bytes';
import { ElfError, RelinkError, TarError } from './errors';
import { parseElf32, type Elf32 } from './elf32';
import { parseTar } from './tar';

export type RelinkEntry =
  | { kind: 'object'; name: string; elf: Elf32 }
  | { kind: 'archive'; name: string; members: Array<{ name: string; elf: Elf32 }> };

/** A file the page skipped with a console line (the line does not always name the file, e.g. "Unexpected end"). */
export interface RelinkRejection {
  file: string;
  /** The console line, exactly as the page prints it. */
  message: string;
}

/** An upload the page drops entirely (its FileReader chain died). */
export interface LostRelinkUpload {
  /** Position of the upload in the list given to loadRelinkUploads (0 for loadRelinkFiles). */
  upload: number;
  /** Names of all files of that upload, in upload order. */
  files: string[];
  /** The file whose parsing threw. */
  file: string;
  error: RelinkError;
}

export interface LoadResult {
  /** What the Patches view lists, sorted by file name (stable). Lost uploads contribute nothing. */
  entries: RelinkEntry[];
  /**
   * Console lines the page prints while it READS the files (one per rejected file), in upload order. They appear
   * when the files are added, before any Randomize click, so they are not part of a generation's console.
   */
  log: string[];
  /** The same lines with the file each belongs to. */
  rejected: RelinkRejection[];
  /** Uploads the page drops silently because a file made the original throw a non-format error. */
  lost: LostRelinkUpload[];
  /**
   * Set when a file made the original throw something other than an ELF/tar format error (for example a
   * section header beyond the end of the file) - for loadRelinkFiles: the whole upload is dropped (no file of it
   * reaches the list). With loadRelinkUploads: the error of the first lost upload.
   */
  batchLost?: RelinkError;
}

function loadOne(file: NamedFile, rejected: RelinkRejection[]): RelinkEntry | null {
  const reject = (e: RelinkError): null => {
    rejected.push({ file: file.name, message: e.message });
    return null;
  };
  try {
    return { kind: 'object', name: file.name, elf: parseElf32(file.name, file.bytes) };
  } catch (e) {
    if (!(e instanceof ElfError)) throw e;
    if (!e.message.startsWith('Invalid Magic In Object: ')) return reject(e);
  }
  try {
    const members: Array<{ name: string; elf: Elf32 }> = [];
    for (const m of parseTar(file.bytes)) {
      if (!(m.name.length > 2 && m.name.endsWith('.o'))) continue;
      try {
        members.push({ name: m.name, elf: parseElf32(m.name, m.data) });
      } catch (e) {
        if (!(e instanceof ElfError)) throw e; // members that are not valid objects are dropped silently
      }
    }
    return { kind: 'archive', name: file.name, members };
  } catch (e) {
    if (!(e instanceof TarError)) throw e;
    return reject(e);
  }
}

/** sortWith((a, b) => a.name.compareTo(b.name) < 0): a stable merge sort. */
function sortEntries(entries: readonly RelinkEntry[]): RelinkEntry[] {
  return entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => compareJavaStrings(a.e.name, b.e.name) || a.i - b.i)
    .map((x) => x.e);
}

/**
 * Several uploads, in the order they were added. Each one is read like its own FileReader chain: a lost upload
 * is dropped alone. The merged list is the stable name sort of all surviving entries in upload order, which is
 * what the page's repeated `sort(list ++ upload)` yields (a stable sort of a stably sorted prefix plus new
 * entries equals the stable sort of the concatenation).
 */
export function loadRelinkUploads(uploads: ReadonlyArray<readonly NamedFile[]>): LoadResult {
  const rejected: RelinkRejection[] = [];
  const lost: LostRelinkUpload[] = [];
  const entries: RelinkEntry[] = [];
  uploads.forEach((files, upload) => {
    const mine: RelinkEntry[] = [];
    for (const f of files) {
      let entry: RelinkEntry | null;
      try {
        entry = loadOne(f, rejected);
      } catch (e) {
        if (!(e instanceof RelinkError)) throw e;
        // The chain dies here: lines printed for earlier files of this upload stay in the console.
        lost.push({ upload, files: files.map((x) => x.name), file: f.name, error: e });
        return;
      }
      if (entry) mine.push(entry);
    }
    entries.push(...mine);
  });
  return {
    entries: sortEntries(entries),
    log: rejected.map((r) => r.message),
    rejected,
    lost,
    ...(lost.length > 0 ? { batchLost: lost[0]!.error } : {}),
  };
}

/** One upload (one drop or file selection on the page). */
export function loadRelinkFiles(files: readonly NamedFile[]): LoadResult {
  return loadRelinkUploads([files]);
}

/** The click handler flattens the list: objects as they are, archives as their members (pretty/fuse.js 6427-6431). */
export function flattenEntries(entries: readonly RelinkEntry[]): Elf32[] {
  return entries.flatMap((e) => (e.kind === 'object' ? [e.elf] : e.members.map((m) => m.elf)));
}
