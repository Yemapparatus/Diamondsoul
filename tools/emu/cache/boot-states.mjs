// tools/emu/cache/boot-states.mjs - persistent post-boot states (docs/speedup/PLAN.md rank 15; docs/EMULATOR-TESTS.md
// section 13.2). Rank 5's boot reuse (aos-flow.mjs newGameToControl { reuse: true }) keeps the first boot of a ROM in
// a process as a savestate plus the runner's own bookkeeping (runnerstate: frame number, watchdog and SWI counts, slot
// maxima, events, logs, the picture). This module keeps the same pair beyond the process:
//
//   <cache root>/emu-state/<k2>/<key>.state   the mGBA savestate at control
//   <cache root>/emu-state/<k2>/<key>.rs      the runnerstate (the boot's watchdog counts etc., merged on load)
//   <cache root>/emu-state/<k2>/<key>.json    sidecar: the boot's result (title / in-game / control frames, status),
//                                             the sha1 of both files, and what the key was made of
//
// key = sha256 of: the in-process reuse key (ROM sha1, runner sha256, FLOW_VERSION = sha256 of aos-flow.mjs, BIOS
// sha1, hang frames, AoS probes, log level, the flow options), the sha256 of run.mjs (the commands the flow sends),
// the render mode and the sampling mode, and BOOT_STATE_SCHEMA. The boot scenarios themselves never pass reuse, so
// they always boot for real.
//
// Self-checking (PLAN G4): the sidecar is written last, and a hit re-hashes both files; a missing or changed file is a
// miss (the entry is deleted), never a load. Spot verification (G5): a share of the hits (AOS_EMU_CACHE_VERIFY_RATE,
// default 5 %; every hit in verify mode) boots for real instead and compares the result, the savestate's core part
// (0x61000 bytes; the extdata after it holds a creation time) and the runnerstate with the stored ones; a difference
// keeps both in emu-state/mismatch/ and fails the run.
import fs from 'node:fs';
import path from 'node:path';
import { cacheDirs, cacheMode, canonicalJson, copyAtomic, fileHash, log, origReadFileSync, rmQuiet, sampled, sha1, sha256, stats, touch, verifyRate, warnOnce, writeAtomic, hookExitSummary } from './common.mjs';

export const BOOT_STATE_SCHEMA = 1;
/** sizeof(struct GBASerializedState) in mGBA 0.10.5: the core part of a raw savestate. */
export const STATE_CORE = 0x61000;

/** The persistent key of a boot: sha256 over the in-process reuse key and what else shapes the stored files. */
export function persistentBootKey(reuseKey, extra) {
  return sha256(canonicalJson({ schema: BOOT_STATE_SCHEMA, reuseKey, ...extra }));
}

function entryFiles(key, dir = cacheDirs().states) {
  const base = path.join(dir, key.slice(0, 2), key);
  return { state: `${base}.state`, rs: `${base}.rs`, json: `${base}.json` };
}

/** The state cache's mode ({ mode, why }); off under AOS_REFERENCE=1 or AOS_CACHE=off. */
export const stateCacheMode = () => cacheMode('state');

/**
 * A stored boot, or null. { files, meta, verify } - verify: boot for real and compare instead of loading (verify mode,
 * or this hit was sampled for spot verification).
 */
export function lookupBootState(key) {
  const { mode } = stateCacheMode();
  if (mode === 'off' || mode === 'refresh') return null;
  hookExitSummary();
  const files = entryFiles(key);
  if (!fs.existsSync(files.json)) {
    stats.states.miss++;
    return null;
  }
  let meta;
  try {
    meta = JSON.parse(origReadFileSync()(files.json, 'utf8'));
  } catch {
    meta = null;
  }
  const problem = !meta ? 'unreadable sidecar'
    : meta.schema !== BOOT_STATE_SCHEMA || meta.key !== key ? 'sidecar of another key or schema'
      : fileHash(files.state) !== meta.stateSha1 ? 'savestate missing or changed'
        : fileHash(files.rs) !== meta.rsSha1 ? 'runnerstate missing or changed' : null;
  if (problem) {
    stats.states.corrupt++;
    stats.states.miss++;
    warnOnce(`boot state ${key.slice(0, 12)}: ${problem}; deleted, booting for real`);
    rmQuiet(files.json, files.state, files.rs);
    return null;
  }
  touch(files.json, files.state, files.rs);
  return { files, meta, verify: mode === 'verify' || sampled(verifyRate()) };
}

/** Stores a real boot (savestate + runnerstate written by the runner, the boot's result). Never throws. */
export function storeBootState(key, { stateFile, rsFile, result, describe }) {
  const { mode } = stateCacheMode();
  if (mode === 'off') return false;
  hookExitSummary();
  const files = entryFiles(key);
  try {
    const state = origReadFileSync()(stateFile);
    const rs = origReadFileSync()(rsFile);
    writeAtomic(files.state, state);
    writeAtomic(files.rs, rs);
    // the sidecar last: its presence marks a complete entry
    writeAtomic(files.json, JSON.stringify({
      schema: BOOT_STATE_SCHEMA, key, created: new Date().toISOString(), describe, result,
      stateSha1: sha1(state), rsSha1: sha1(rs), stateCoreSha1: sha1(state.subarray(0, STATE_CORE)), stateBytes: state.length, rsBytes: rs.length,
    }, null, 1));
    stats.states.stored++;
    return true;
  } catch (e) {
    warnOnce(`boot state not stored: ${e.message}`);
    rmQuiet(files.json);
    return false;
  }
}

/** Copies a stored boot's files to `base`.state / `base`.rs (the process's own copies for in-process reuse). */
export function copyBootFiles(hit, base) {
  copyAtomic(hit.files.state, `${base}.state`);
  copyAtomic(hit.files.rs, `${base}.rs`);
  return { state: `${base}.state`, runnerState: `${base}.rs` };
}

/** Compares a real boot with a stored one: { same, diffs }. */
export function compareBoot(meta, { stateFile, rsFile, result }) {
  const diffs = [];
  const state = origReadFileSync()(stateFile);
  if (sha1(state.subarray(0, STATE_CORE)) !== meta.stateCoreSha1) diffs.push('savestate core');
  if (fileHash(rsFile) !== meta.rsSha1) diffs.push('runnerstate');
  if (canonicalJson(result) !== canonicalJson(meta.result)) diffs.push('boot result (frames / status)');
  return { same: diffs.length === 0, diffs };
}

/**
 * Keeps a stored boot and the real one that differs from it (emu-state/mismatch/<time>-<key>/), deletes the entry and
 * returns the folder.
 */
export function recordBootMismatch(key, hit, live, diffs) {
  stats.states.mismatch++;
  const dir = path.join(cacheDirs().states, 'mismatch', `${new Date().toISOString().replace(/[:.]/g, '-')}-${key.slice(0, 12)}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const [n, f] of [['stored.state', hit.files.state], ['stored.rs', hit.files.rs], ['stored.json', hit.files.json], ['live.state', live.stateFile], ['live.rs', live.rsFile]]) {
      try {
        fs.copyFileSync(f, path.join(dir, n));
      } catch {
        /* keep what exists */
      }
    }
    fs.writeFileSync(path.join(dir, 'live.json'), JSON.stringify({ result: live.result, diffs }, null, 1));
  } catch (e) {
    log(`boot mismatch not kept: ${e.message}`);
  }
  rmQuiet(hit.files.json, hit.files.state, hit.files.rs);
  return dir;
}
