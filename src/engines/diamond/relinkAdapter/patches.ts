// Relink patch files a DiamondSoul mod links through the relink adapter (today: fusecv's Kaizo Graham). They are
// third-party files: never generated, never changed. Each known file is identified by its SHA-256 (the content hash
// of the Discord attachment it was published as; a file with that hash is the published file).
//
// Where a file comes from:
//   * bundled: vendor/diamond/kaizoGraham/<file>.tar, loaded through '@vendor/diamond/kaizoGraham' (a public build
//     without fusecv's recorded permission resolves that to vendor-stub/diamond/kaizoGraham, which has no .tar), so
//     dropping the published file there is all a private build needs. The page fetches it once
//     (loadBundledRelinkPatches) before the DiamondSoul engine runs; Node callers pass their own reader.
//   * loaded by the user in the DiamondSoul card (addRelinkPatchFile with source 'user'): checked here (tar and ELF
//     parse, SHA-256 of a published file) and kept in memory for this page.
// The engine reads the store synchronously (relinkPatchFile); a missing file is a clear refusal of the mod.

import type { NamedFile } from '../../types';
import { flattenEntries, loadRelinkFiles } from '../../fuse/relink/load';
import type { Elf32 } from '../../fuse/relink/elf32';
import { sha256Hex } from '../../fuse/sha256';

export interface KnownRelinkPatch {
  /** Stable id (the file name without .tar). */
  id: string;
  fileName: string;
  sha256: string;
  author: string;
  /** Where and when it was published. */
  published: string;
  /** What it contains (our words). */
  contents: string;
  /** The DiamondSoul mod that uses it. */
  mod: string;
}

export const KNOWN_RELINK_PATCHES: readonly KnownRelinkPatch[] = [
  {
    id: 'graham_kaizo20250930',
    fileName: 'graham_kaizo20250930.tar',
    sha256: 'f60723321a3673becd621dfa6abe5d5ffd2d06cae5cf81d555d2948f7dbb6a6e',
    author: 'fusecv',
    published: 'community Discord, 2025-10-01 ("graham patch with some grahm 1 tweaks included as well")',
    contents: 'Graham phase 2 fireball patterns (spreads of 3-6 with speed variation, a faster second spread crossing the first) and phase 1 tweaks (shorter delays, curving fireballs)',
    mod: 'kaizoGraham',
  },
  {
    id: 'graham2_kaizo20250927',
    fileName: 'graham2_kaizo20250927.tar',
    sha256: '7add06f4b8bcf85f913fe04311847eb803e88c089cd883fa5bfdd67af78398bb',
    author: 'fusecv',
    published: 'community Discord, 2025-09-27',
    contents: 'Graham phase 2 fireball patterns only',
    mod: 'kaizoGraham',
  },
];

export const knownRelinkPatch = (id: string): KnownRelinkPatch | undefined => KNOWN_RELINK_PATCHES.find((p) => p.id === id);

export type RelinkPatchSource = 'bundled' | 'user';

export interface StoredRelinkPatch {
  patch: KnownRelinkPatch;
  name: string;
  bytes: Uint8Array;
  source: RelinkPatchSource;
}

// ------------------------------------------------------------------------------------------------ validation
export type RelinkPatchCheck =
  | { ok: true; patch: KnownRelinkPatch; objects: string[] }
  | { ok: false; error: string };

/** Loads the objects of a relink patch file like Fuse's Patches view (members sorted by the original's rules). */
export function relinkPatchObjects(file: NamedFile): Elf32[] {
  const loaded = loadRelinkFiles([file]);
  if (loaded.lost.length) throw new Error(`${file.name}: ${loaded.lost[0]!.error.message}`);
  if (loaded.rejected.length) throw new Error(`${file.name}: ${loaded.rejected[0]!.message}`);
  return flattenEntries(loaded.entries);
}

/**
 * Checks a file someone supplies: it must parse as a tar (or ELF object) with at least one object, and its SHA-256
 * must be one of the published files (`expect`: the id it should be, when the caller knows).
 */
export function checkRelinkPatchFile(name: string, bytes: Uint8Array, expect?: string): RelinkPatchCheck {
  let objects: Elf32[];
  try {
    objects = relinkPatchObjects({ name, bytes });
  } catch (e) {
    return { ok: false, error: `${name} is not a relink patch (${e instanceof Error ? e.message : String(e)}).` };
  }
  if (objects.length === 0) return { ok: false, error: `${name} holds no relink object (.o).` };
  const sha = sha256Hex(bytes);
  const patch = KNOWN_RELINK_PATCHES.find((p) => p.sha256 === sha);
  const want = expect ? knownRelinkPatch(expect) : undefined;
  if (!patch) {
    return {
      ok: false,
      error: `${name} is not ${want ? `fusecv's ${want.fileName}` : 'a published patch file'} (its SHA-256 ${sha.slice(0, 16)}… matches no published file${want ? `; the published one is ${want.sha256.slice(0, 16)}…` : ''}).`,
    };
  }
  if (want && patch.id !== want.id) return { ok: false, error: `${name} is ${patch.fileName}, not ${want.fileName}.` };
  return { ok: true, patch, objects: objects.map((o) => o.name) };
}

// ------------------------------------------------------------------------------------------------ the store
const store = new Map<string, StoredRelinkPatch>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => {
  version++;
  for (const l of listeners) l();
};

/** Adds a checked file (a user file replaces a bundled one of the same id and the other way round only if absent). */
export function addRelinkPatchFile(file: NamedFile, source: RelinkPatchSource): RelinkPatchCheck {
  const c = checkRelinkPatchFile(file.name, file.bytes);
  if (!c.ok) return c;
  const cur = store.get(c.patch.id);
  if (cur && cur.source === 'user' && source === 'bundled') return c;
  store.set(c.patch.id, { patch: c.patch, name: file.name, bytes: file.bytes, source });
  changed();
  return c;
}

/** Forgets a user-loaded file (a bundled one stays). */
export function removeUserRelinkPatchFile(id: string): void {
  const cur = store.get(id);
  if (cur?.source === 'user') {
    store.delete(id);
    changed();
    // a bundled file of the same id comes back (it was replaced by the user's copy)
    bundled = null;
    void loadBundledRelinkPatches();
  }
}

/** The file with this id, when the page has it (bundled or loaded). */
export function relinkPatchFile(id: string): StoredRelinkPatch | undefined {
  return store.get(id);
}

/** For React's useSyncExternalStore. */
export function subscribeRelinkPatches(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export const relinkPatchesVersion = (): number => version;

/** Test helper: empties the store. */
export function clearRelinkPatchStore(): void {
  store.clear();
  bundled = null;
  changed();
}

// ------------------------------------------------------------------------------------------------ bundled files
/**
 * The .tar files of vendor/diamond/kaizoGraham (vendor-stub in a public build without permission: none), as URLs.
 * Dropping a published file there adds it on the next build or dev-server reload.
 */
const BUNDLED_URLS: Record<string, string> = import.meta.glob('@vendor/diamond/kaizoGraham/*.tar', { query: '?url', import: 'default', eager: true });

/** File names the build bundles (whether or not they loaded yet). */
export const bundledRelinkPatchNames = (): string[] => Object.keys(BUNDLED_URLS).map((p) => p.slice(p.lastIndexOf('/') + 1)).sort();

export interface BundledLoadReport {
  loaded: string[];
  /** Files that are not a published patch, or failed to load (name: why). */
  failed: string[];
}
let bundled: Promise<BundledLoadReport> | null = null;

const fetchBytes = async (url: string): Promise<Uint8Array> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

/**
 * Loads every bundled patch file into the store, once (later calls return the same promise; a failure is retried on
 * the next call). `read` fetches a URL of the glob above (the page: fetch; Node callers: read the file).
 */
export function loadBundledRelinkPatches(read: (url: string) => Promise<Uint8Array> = fetchBytes): Promise<BundledLoadReport> {
  if (bundled) return bundled;
  const p = (async () => {
    const report: BundledLoadReport = { loaded: [], failed: [] };
    for (const [path, url] of Object.entries(BUNDLED_URLS).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const name = path.slice(path.lastIndexOf('/') + 1);
      try {
        const c = addRelinkPatchFile({ name, bytes: await read(url) }, 'bundled');
        if (c.ok) report.loaded.push(name);
        else report.failed.push(`${name}: ${c.error}`);
      } catch (e) {
        report.failed.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return report;
  })();
  bundled = p;
  p.then(
    (r) => {
      if (r.failed.length) bundled = null;
    },
    () => {
      bundled = null;
    },
  );
  return p;
}

/** The URLs of the bundled files by name (Node callers map them to disk). */
export const bundledRelinkPatchUrls = (): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(BUNDLED_URLS).map(([p, u]) => [p.slice(p.lastIndexOf('/') + 1), u]));
