// tools/check/tree.mjs - what a test run reads from the project tree, file by file (docs/TESTING.md): the shared walker
// behind the snapshot (snapshot.mjs) and the code-state stamp (state-stamp.mjs).
//
// Every path of the project is one of:
//   copied     a real copy in a snapshot, hashed by content into the code state: everything not listed below.
//   attached   the dependency trees node_modules, tools/node_modules and .tools (Node, armips, the emulator runner).
//              In a snapshot each is a real directory whose entries are junctions (directories) or hard links
//              (files) to the project's own entries. The tests that walk the tree (e2e's scan for QoL material,
//              tools/check-public-release.mjs) skip these three by name, as in the project; a junction in their path
//              would break them (readdir reports a junction as a link, and reading it fails). Their state is covered
//              by the package lock files (copied) and the size and time of the executables and JSON files in .tools.
//   hardlinked research: walked by e2e's scan like any project directory, so every file is a hard link (a real
//              directory entry; no space, no copy). Covered by path, size and modification time.
//   skipped    .git, and node_modules/.vite and .cache (the run's own caches start empty in a snapshot, as in a fresh
//              checkout).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The project root this copy of the tool belongs to (also correct inside a snapshot). */
export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const ATTACHED = ['node_modules', 'tools/node_modules', '.tools'];
export const HARDLINKED = ['research'];
const SKIP_TOP = new Set(['.git']);
const SKIP_IN_ATTACHED = new Set(['.vite', '.cache']);
const MARKER_RE = /\.(exe|dll|json)$/i;

/**
 * Walks the project. Returns
 *   copied      [{ rel, abs, size, mtimeMs }]  files to copy
 *   dirs        [rel]                          directories of the copied part (empty ones included)
 *   hardlinked  [{ rel, abs, size, mtimeMs }]  files to hard-link
 *   attached    [{ rel, abs, dir }]            entries of the attached trees (dir: junction, else hard link)
 *   markers     [{ rel, size, mtimeMs }]       executables and JSON files in .tools (the code state)
 *   links       [rel]                          symbolic links or junctions found in the copied part (not followed)
 */
export function walkProject(root = REPO) {
  const out = { copied: [], dirs: [], hardlinked: [], attached: [], markers: [], links: [] };
  const attachedSet = new Set(ATTACHED);
  const hardSet = new Set(HARDLINKED);
  const list = (abs) => {
    try {
      return fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return [];
      throw e;
    }
  };
  const stat = (p) => {
    try {
      return fs.statSync(p);
    } catch (e) {
      if (e.code === 'ENOENT') return null; // removed while walking
      throw e;
    }
  };
  const markers = (abs, rel) => {
    for (const d of list(abs)) {
      const p = path.join(abs, d.name);
      const r = `${rel}/${d.name}`;
      if (d.isDirectory()) markers(p, r);
      else if (d.isFile() && MARKER_RE.test(d.name)) {
        const st = stat(p);
        if (st) out.markers.push({ rel: r, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  };
  const walk = (abs, rel, mode) => {
    for (const d of list(abs)) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      const p = path.join(abs, d.name);
      if (mode === 'copy' && attachedSet.has(r) && (d.isDirectory() || d.isSymbolicLink())) {
        for (const e of list(p)) {
          if (SKIP_IN_ATTACHED.has(e.name)) continue;
          out.attached.push({ rel: `${r}/${e.name}`, abs: path.join(p, e.name), dir: e.isDirectory() || e.isSymbolicLink() });
        }
        if (r === '.tools') markers(p, r);
        out.dirs.push(r);
        continue;
      }
      if (d.isSymbolicLink()) {
        out.links.push(r);
        continue;
      }
      if (d.isDirectory()) {
        if (!rel && SKIP_TOP.has(d.name)) continue;
        const m = mode === 'copy' && hardSet.has(r) ? 'hard' : mode;
        if (m === 'copy') out.dirs.push(r);
        walk(p, r, m);
        continue;
      }
      if (!d.isFile()) continue;
      const st = stat(p);
      if (!st) continue;
      (mode === 'hard' ? out.hardlinked : out.copied).push({ rel: r, abs: p, size: st.size, mtimeMs: st.mtimeMs });
    }
  };
  walk(root, '', 'copy');
  return out;
}

export const sha1File = (abs) => crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');

/** Signature of what is attached or hard-linked: entry names, markers, and path, size and time of hard-linked files. */
export function linkedSignature(tree) {
  const h = crypto.createHash('sha256');
  for (const a of tree.attached) h.update(`a\0${a.rel}\0${a.dir ? 'd' : 'f'}\n`);
  for (const m of tree.markers) h.update(`m\0${m.rel}\0${m.size}\0${Math.round(m.mtimeMs)}\n`);
  for (const f of tree.hardlinked) h.update(`h\0${f.rel}\0${f.size}\0${Math.round(f.mtimeMs)}\n`);
  return h.digest('hex');
}

/** The code state: sha256 over every copied file's path and content hash, plus the linked part's signature. */
export function stateHash(fileHashes, linkedSig) {
  const h = crypto.createHash('sha256');
  for (const rel of Object.keys(fileHashes).sort()) h.update(`${rel}\0${fileHashes[rel]}\n`);
  h.update(`linked\0${linkedSig}\n`);
  return h.digest('hex');
}

/**
 * Content hashes of the copied files, reading only what changed since the last call: a cache of (size, time, sha1) per
 * absolute path in `cacheFile`. A file whose size and modification time are unchanged is taken as unchanged.
 */
export function hashFiles(files, cacheFile) {
  let cache = {};
  if (cacheFile) {
    try {
      cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    } catch {
      cache = {};
    }
  }
  const out = {};
  const next = {};
  let read = 0;
  for (const f of files) {
    const c = cache[f.abs];
    let h;
    if (c && c[0] === f.size && c[1] === f.mtimeMs) h = c[2];
    else {
      h = sha1File(f.abs);
      read++;
    }
    out[f.rel] = h;
    next[f.abs] = [f.size, f.mtimeMs, h];
  }
  if (cacheFile) {
    try {
      // keep other roots' entries (several projects or snapshots may share the cache)
      for (const [k, v] of Object.entries(cache)) if (!(k in next) && fs.existsSync(k)) next[k] = v;
      const tmp = `${cacheFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next));
      fs.renameSync(tmp, cacheFile);
    } catch {
      /* the cache is only an optimisation */
    }
  }
  return { hashes: out, read };
}
