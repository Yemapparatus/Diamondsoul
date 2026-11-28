#!/usr/bin/env node
// tools/check/snapshot.mjs - run checks against a snapshot of the tree, not the live shared tree (docs/speedup/PLAN.md
// rank 12, process.md Q8; docs/TESTING.md "Snapshots").
//
// All agents edit one directory. A test run in it sees whatever state the other agents' files are in at that moment
// (at least 11 reports of failures caused by someone else's unfinished edit). A snapshot freezes one code state: the
// run happens in <AOS_SNAP_DIR or %TEMP%\aos-snap>\<state>, so another agent's edit can neither fail nor pass it, the
// agent can keep editing while the run goes on, and the verdict belongs to exactly one code state.
//
//   node tools/check/snapshot.mjs [--variant noemu]  make (or reuse) the snapshot of the current tree; prints its dir
//                                                    (noemu: without the emulator runner, for check:quick)
//   node tools/check/snapshot.mjs --status           list the snapshots, their size and who uses them
//   node tools/check/snapshot.mjs --prune [N]        keep the N most recently used snapshots not in use (default
//                                                    AOS_SNAP_KEEP or 2; 0 removes every snapshot not in use)
//
// API: createSnapshot({ root, base, keep, variant, log }) -> { dir, name, state, reused, copied, bytes, ms, passes,
//                                                              hashes: { rel: sha1 }, linkedSignature }
//      useSnapshot(dir) -> release()   marks the snapshot as in use until release() or exit, so pruning skips it
//      pruneSnapshots({ base, keep }), listSnapshots({ base }), removeSnapshot(base, name), snapshotBase()
//
// What a snapshot holds (tools/check/tree.mjs): a real copy of every project file (about 870 files, 86 MB; tests walk
// the whole tree, e.g. e2e's scan for QoL material, so nothing is left out); research as hard links; node_modules,
// tools/node_modules and .tools as real directories whose entries are junctions to the project's own. The tree a test
// sees is the project's, entry for entry. The run's own caches (node_modules/.vite) start empty.
//
// Consistency: after copying, the source is walked again; a file whose size or time changed meanwhile is copied again,
// until a whole pass finds no change (at most 5 passes, then it gives up naming the files that keep changing). The
// snapshot is named by the code state of what it holds (tree.mjs stateHash), so a verdict names exactly what was
// tested; a second run of the same state reuses it after checking that nothing in it was changed or added. The manifest
// lives next to the snapshot (<base>\<name>.json), never inside it, so the tree stays identical to the project.
//
// Never edit files inside a snapshot: research's files are hard links to the project's own, and the attached
// directories lead (through junctions) into the project's node_modules and .tools.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATTACHED, REPO, hashFiles, linkedSignature, stateHash, walkProject } from './tree.mjs';

export const snapshotBase = (env = process.env) => (env.AOS_SNAP_DIR ? path.resolve(env.AOS_SNAP_DIR) : path.join(os.tmpdir(), 'aos-snap'));
const keepDefault = (env = process.env) => {
  const n = Number(env.AOS_SNAP_KEEP);
  return env.AOS_SNAP_KEEP !== undefined && Number.isInteger(n) && n >= 0 ? n : 2;
};

/**
 * Snapshot variants: a predicate over attached entries that the variant leaves out. "noemu" (check:quick) has no
 * emulator runner (.tools/mgba), so every emulator block skips exactly as on a machine without the runner.
 */
export const VARIANTS = { noemu: (rel) => rel === '.tools/mgba' || rel.startsWith('.tools/mgba/') };
const SNAP_NAME_RE = /^[0-9a-f]{16}(-[a-z]+)?$/;
const snapName = (state, variant) => state.slice(0, 16) + (variant ? `-${variant}` : '');

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function copyFileRetry(src, dst) {
  for (let i = 0; ; i++) {
    try {
      fs.copyFileSync(src, dst);
      return;
    } catch (e) {
      if (i >= 4 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      sleepSync(100 * (i + 1));
    }
  }
}

/** Users of a snapshot (live PIDs), from <base>\<name>.users\<pid>. */
function snapshotUsers(base, name) {
  const dir = path.join(base, `${name}.users`);
  let pids = [];
  try {
    pids = fs.readdirSync(dir).map(Number).filter((p) => Number.isInteger(p));
  } catch {
    return [];
  }
  const live = [];
  for (const pid of pids) {
    if (alive(pid)) live.push(pid);
    else fs.rmSync(path.join(dir, String(pid)), { force: true });
  }
  return live;
}

/** Marks the snapshot as in use by this process until release() (or exit). */
export function useSnapshot(dir) {
  const base = path.dirname(dir);
  const name = path.basename(dir);
  const users = path.join(base, `${name}.users`);
  fs.mkdirSync(users, { recursive: true });
  const f = path.join(users, String(process.pid));
  fs.writeFileSync(f, String(Date.now()));
  const now = new Date();
  try {
    fs.utimesSync(path.join(base, `${name}.json`), now, now); // most recently used = pruned last
  } catch {
    /* no manifest */
  }
  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    process.off('exit', release);
    fs.rmSync(f, { force: true });
  };
  process.on('exit', release);
  return release;
}

/** Snapshots under base, most recently used first: [{ name, dir, manifest, state, created, lastUsed, users }]. */
export function listSnapshots({ base = snapshotBase() } = {}) {
  let names = [];
  try {
    names = fs.readdirSync(base);
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    if (!SNAP_NAME_RE.test(n)) continue;
    const mf = path.join(base, `${n}.json`);
    let manifest = null;
    let lastUsed = 0;
    try {
      manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
      lastUsed = fs.statSync(mf).mtimeMs;
    } catch {
      /* incomplete */
    }
    out.push({ name: n, dir: path.join(base, n), manifest, state: manifest?.state ?? null, created: manifest?.created ?? null, lastUsed, users: snapshotUsers(base, n) });
  }
  return out.sort((a, b) => b.lastUsed - a.lastUsed);
}

/** Removes the junctions of the attached directories first, then the rest (hard links remove only the entry). */
function removeTree(dir) {
  for (const a of ATTACHED) {
    const d = path.join(dir, a);
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      try {
        if (e.isSymbolicLink()) fs.unlinkSync(p); // a junction: removes the link, never what it points to
      } catch {
        /* rmSync below handles it (it does not follow links either) */
      }
    }
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

export function removeSnapshot(base, name) {
  removeTree(path.join(base, name));
  fs.rmSync(path.join(base, `${name}.json`), { force: true });
  fs.rmSync(path.join(base, `${name}.users`), { recursive: true, force: true });
}

/** Removes snapshots beyond the `keep` most recently used (never one in use) and leftovers of interrupted copies. */
export function pruneSnapshots({ base = snapshotBase(), keep = keepDefault() } = {}) {
  const removed = [];
  let names = [];
  try {
    names = fs.readdirSync(base);
  } catch {
    return removed;
  }
  for (const n of names) {
    const m = /^\.tmp-(\d+)-[0-9a-f]+$/.exec(n);
    if (m && !alive(Number(m[1]))) {
      removeTree(path.join(base, n));
      removed.push(n);
    }
  }
  let kept = 0;
  for (const s of listSnapshots({ base })) {
    if (s.users.length) continue;
    if (s.manifest?.complete && kept < keep) {
      kept++;
      continue;
    }
    removeSnapshot(base, s.name);
    removed.push(s.name);
  }
  return removed;
}

/** A reused snapshot must still hold exactly its manifest's copied files, unchanged, and nothing else. */
function intact(dir, manifest, variant) {
  if (!manifest?.complete) return false;
  const now = walkProject(dir);
  if (variant) now.attached = now.attached.filter((a) => !VARIANTS[variant](a.rel));
  if (now.copied.length !== Object.keys(manifest.files).length) return false;
  for (const f of now.copied) {
    const m = manifest.files[f.rel];
    if (!m || m[0] !== f.size || m[2] !== Math.round(f.mtimeMs)) return false;
  }
  return linkedSignature(now) === manifest.linkedSignature;
}

/**
 * Makes (or reuses) the snapshot of `root`.
 * Resolves with { dir, name, state, reused, copied, bytes, ms, passes }.
 */
export async function createSnapshot({ root = REPO, base = snapshotBase(), keep = keepDefault(), variant = null, log = () => {} } = {}) {
  const t0 = Date.now();
  if (variant !== null && !VARIANTS[variant]) throw new Error(`unknown snapshot variant ${variant}`);
  fs.mkdirSync(base, { recursive: true });
  const cacheFile = path.join(base, 'hash-cache.json');
  const walk = () => {
    const t = walkProject(root);
    if (variant) t.attached = t.attached.filter((a) => !VARIANTS[variant](a.rel));
    return t;
  };

  // 1. the state of the live tree
  let tree = walk();
  if (tree.links.length) log(`note: ${tree.links.length} symbolic link(s) in the tree are not copied: ${tree.links.slice(0, 5).join(', ')}`);
  let { hashes } = hashFiles(tree.copied, cacheFile);
  let linkSig = linkedSignature(tree);
  const liveName = snapName(stateHash(hashes, linkSig), variant);
  const existing = path.join(base, liveName);
  if (fs.existsSync(existing)) {
    let manifest = null;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(base, `${liveName}.json`), 'utf8'));
    } catch {
      /* incomplete */
    }
    if (intact(existing, manifest, variant)) {
      useSnapshot(existing)();
      return { dir: existing, name: liveName, state: manifest.state, reused: true, copied: tree.copied.length, bytes: 0, ms: Date.now() - t0, passes: 0, hashes, linkedSignature: linkSig };
    }
    if (!snapshotUsers(base, liveName).length) removeSnapshot(base, liveName);
  }

  // 2. build it in a temporary directory
  const tmp = path.join(base, `.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(tmp);
  try {
    for (const d of tree.dirs) fs.mkdirSync(path.join(tmp, d), { recursive: true });
    let bytes = 0;
    for (const f of tree.copied) {
      copyFileRetry(f.abs, path.join(tmp, f.rel));
      bytes += f.size;
    }
    for (const f of tree.hardlinked) {
      const dst = path.join(tmp, f.rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      try {
        fs.linkSync(f.abs, dst);
      } catch {
        copyFileRetry(f.abs, dst); // another volume, or no hard links here
      }
    }
    for (const a of tree.attached) {
      const dst = path.join(tmp, a.rel);
      if (a.dir) fs.symlinkSync(fs.realpathSync.native(a.abs), dst, 'junction');
      else {
        try {
          fs.linkSync(a.abs, dst);
        } catch {
          copyFileRetry(a.abs, dst);
        }
      }
    }

    // 3. consistency: walk the source again; copy what changed meanwhile, until a pass finds nothing
    let passes = 1;
    for (;;) {
      const again = walk();
      const before = new Map(tree.copied.map((f) => [f.rel, f]));
      const changed = again.copied.filter((f) => {
        const o = before.get(f.rel);
        return !o || o.size !== f.size || o.mtimeMs !== f.mtimeMs;
      });
      const nowRel = new Set(again.copied.map((f) => f.rel));
      const gone = tree.copied.filter((f) => !nowRel.has(f.rel));
      const sig = linkedSignature(again);
      if (!changed.length && !gone.length && sig === linkSig && again.dirs.length === tree.dirs.length) break;
      if (sig !== linkSig) throw new Error('node_modules, .tools or research changed while the snapshot was made (an install or a runner build?); try again when it has finished');
      if (passes >= 5) throw new Error(`the tree kept changing while it was copied (${passes} passes): ${[...changed, ...gone].slice(0, 10).map((f) => f.rel).join(', ')}`);
      passes++;
      log(`pass ${passes}: ${changed.length} file(s) changed and ${gone.length} removed while copying; copying them again`);
      for (const f of gone) fs.rmSync(path.join(tmp, f.rel), { force: true });
      for (const d of again.dirs) fs.mkdirSync(path.join(tmp, d), { recursive: true });
      for (const f of changed) copyFileRetry(f.abs, path.join(tmp, f.rel));
      tree = { ...again, attached: tree.attached };
      ({ hashes } = hashFiles(tree.copied, cacheFile));
    }

    // 4. name it by what it holds and move it into place
    const state = stateHash(hashes, linkSig);
    const name = snapName(state, variant);
    const dir = path.join(base, name);
    const own = walkProject(tmp);
    if (variant) own.attached = own.attached.filter((a) => !VARIANTS[variant](a.rel));
    const files = {};
    for (const f of own.copied) files[f.rel] = [f.size, hashes[f.rel], Math.round(f.mtimeMs)];
    if (fs.existsSync(dir)) removeTree(tmp); // made by another process meanwhile (same state): use that one
    else fs.renameSync(tmp, dir);
    if (!fs.existsSync(path.join(base, `${name}.json`))) {
      const manifest = { tool: 'tools/check/snapshot.mjs', state, variant, source: root, created: new Date().toISOString(), complete: true, linkedSignature: linkedSignature(own), files };
      fs.writeFileSync(path.join(base, `${name}.json`), JSON.stringify(manifest));
    }
    useSnapshot(dir)();
    pruneSnapshots({ base, keep: Math.max(keep, 1) });
    return { dir, name, state, reused: false, copied: own.copied.length, bytes, ms: Date.now() - t0, passes, hashes, linkedSignature: linkSig };
  } catch (e) {
    if (fs.existsSync(tmp)) removeTree(tmp);
    throw e;
  }
}

function ownBytes(dir) {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        const st = fs.statSync(p);
        if (st.nlink <= 1) n += st.size; // hard-linked files take no extra space
      }
    }
  };
  try {
    walk(dir);
  } catch {
    /* partial */
  }
  return n;
}

async function main(argv) {
  if (argv.includes('--status')) {
    const base = snapshotBase();
    const snaps = listSnapshots({ base });
    console.log(`snapshot dir ${base}: ${snaps.length} snapshot(s), keep ${keepDefault()}`);
    for (const s of snaps) {
      console.log(
        `  ${s.name}  created ${s.created ?? '(incomplete)'}  last used ${s.lastUsed ? new Date(s.lastUsed).toISOString() : '-'}  ` +
          `own data ${(ownBytes(s.dir) / 2 ** 20).toFixed(0)} MiB${s.users.length ? `  in use by pid ${s.users.join(', ')}` : ''}`,
      );
    }
    return 0;
  }
  if (argv.includes('--prune')) {
    const v = argv[argv.indexOf('--prune') + 1];
    const keep = v !== undefined && /^\d+$/.test(v) ? Number(v) : keepDefault();
    const removed = pruneSnapshots({ keep });
    console.log(`removed ${removed.length} snapshot(s)${removed.length ? ': ' + removed.join(', ') : ''}`);
    return 0;
  }
  const variant = argv.includes('--variant') ? argv[argv.indexOf('--variant') + 1] : null;
  const r = await createSnapshot({ variant, log: (l) => console.error(`[snapshot] ${l}`) });
  console.log(
    `snapshot ${r.dir} (state ${r.state.slice(0, 16)}): ${r.reused ? 'reused' : `${r.copied} files copied (${(r.bytes / 2 ** 20).toFixed(0)} MiB)`} in ${(r.ms / 1000).toFixed(1)} s` +
      (r.passes > 1 ? `, ${r.passes} passes` : ''),
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (c) => process.exit(c),
    (e) => {
      console.error(`[snapshot] ${e.message}`);
      process.exit(1);
    },
  );
}
