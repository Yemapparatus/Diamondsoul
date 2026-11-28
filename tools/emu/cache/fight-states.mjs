// tools/emu/cache/fight-states.mjs - the fight-start state cache, QUICK TIER ONLY (docs/speedup/PLAN.md rank 18, user
// decision D5; docs/EMULATOR-TESTS.md 14.3). The full tier always plays the walk-in: the door collision, the teleport
// camera and the boss intro are under test there.
//
// A gym walk-in (the mailbox teleport with the stage loadout, waiting for control, the door, the boss intro until the
// fight runs) is a pure function of the machine and runner state it starts from and of its inputs. This cache keeps
// the state at "fight started" for one such start:
//
//   <cache root>/emu-fight/<k2>/<key>.state     the mGBA savestate at the fight start
//   <cache root>/emu-fight/<k2>/<key>.rs        the runnerstate at the fight start (frame number, watchdog and SWI
//                                              counts, slot maxima, events, logs, the picture)
//   <cache root>/emu-fight/<k2>/<key>.<i>.png   the screenshots the walk-in took (arrival, fight start)
//   <cache root>/emu-fight/<k2>/<key>.json      sidecar, written last: what the walk-in returned (the report fields it
//                                              set, the status at the fight start), the sha1 of every file, and what the
//                                              key was made of
//
// KEY (PLAN G3, everything the walk-in reads): FIGHT_STATE_SCHEMA; the sha256 of the walk-in's code (the calling
// script, aos-flow.mjs, run.mjs, this file); the ROM's sha1, the runner's sha256, the BIOS, the runner options
// (hang frames, AoS probes, log level), the render and sampling modes; the core part of a savestate and the
// runnerstate taken right before the walk-in (side commands that change nothing: the exact machine and runner
// bookkeeping it starts from, whatever ran before in this runner); the walk-in's inputs (target, gym loadout tier, god
// mode, the target's room / door / method from the gym sidecar).
// A hit loads the savestate and the runnerstate and copies the screenshots back: the runner is then exactly where the
// live walk-in would have left it (same frame number, counters, events, picture), so the rest of the run and its
// report are the same as with a live walk-in (checked once by emu-cache-check.mjs fight; reports of runs that used it
// compare equal in the verdict cache's determinism gate and spot checks).
//
// Self-checking (PLAN G4): a hit re-hashes every file; a missing or changed file is a miss and the entry is deleted.
// Spot verification (G5): a share of the hits (AOS_EMU_CACHE_VERIFY_RATE, default 5 %; every hit in verify mode) plays
// the walk-in live instead and compares the savestate core, the runnerstate, the returned fields and the screenshots
// with the stored ones; a difference keeps both in emu-fight/mismatch/ and fails the run.
//
// MODE: off unless AOS_EMU_TIER=quick (tools/emu/tier.mjs); then AOS_EMU_FIGHT_STATES, else AOS_EMU_CACHE, else
// AOS_CACHE = use (default) | off | refresh (play live and store) | verify; AOS_REFERENCE=1 = off. Only successful
// walk-ins are stored (the fight started, no watchdog failure).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerSha256 } from '../run.mjs';
import { emuTier } from '../tier.mjs';
import { cacheDirs, canonicalJson, fileHash, log, origReadFileSync, rmQuiet, sampled, sha1, sha256, touch, verifyRate, warnOnce, writeAtomic } from './common.mjs';

export const FIGHT_STATE_SCHEMA = 1;
/** sizeof(struct GBASerializedState) in mGBA 0.10.5: the core part of a raw savestate (the extdata after it holds a time). */
const STATE_CORE = 0x61000;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODES = ['use', 'off', 'refresh', 'verify'];

// one statistics object per process (module instances are re-evaluated per vitest test file)
const G = (globalThis[Symbol.for('aos.emuCache.fights')] ??= { stats: { hit: 0, miss: 0, stored: 0, verified: 0, mismatch: 0, corrupt: 0, skipped: 0 }, exitHooked: false });
export const fightStats = G.stats;

/** The cache's mode: { mode, why }. Off outside the quick emulator tier. */
export function fightStateMode(env = process.env) {
  let tier;
  try {
    tier = emuTier(env);
  } catch {
    return { mode: 'off', why: `AOS_EMU_TIER=${env.AOS_EMU_TIER} (unknown)` };
  }
  if (tier !== 'quick') return { mode: 'off', why: 'full tier: every walk-in is played' };
  if (env.AOS_REFERENCE === '1') return { mode: 'off', why: 'AOS_REFERENCE=1' };
  for (const name of ['AOS_EMU_FIGHT_STATES', 'AOS_EMU_CACHE', 'AOS_CACHE']) {
    const v = env[name];
    if (v === undefined || v === '') continue;
    const m = v === 'gate' && name !== 'AOS_CACHE' ? 'use' : v;
    if (!MODES.includes(m)) {
      warnOnce(`${name}=${v} is not one of ${MODES.join(', ')}: the fight-start state cache is off`);
      return { mode: 'off', why: `${name}=${v} (unknown)` };
    }
    return { mode: m, why: name };
  }
  return { mode: 'use', why: 'default' };
}

export const fightDir = (env = process.env) => path.join(cacheDirs(env).root, 'emu-fight');

const codeMemo = new Map();
/** sha256 over the files of the walk-in's code (memoized by path, size and time). */
function codeHash(files) {
  const parts = files.map((f) => {
    const abs = path.resolve(f);
    let st;
    try {
      st = fs.statSync(abs);
    } catch {
      return [path.basename(abs), null];
    }
    const k = `${abs}|${st.size}|${st.mtimeMs}`;
    if (!codeMemo.has(k)) codeMemo.set(k, sha256(origReadFileSync()(abs)));
    return [path.basename(abs), codeMemo.get(k)];
  });
  return sha256(canonicalJson(parts));
}

function entryFiles(key) {
  const base = path.join(fightDir(), key.slice(0, 2), key);
  return { base, state: `${base}.state`, rs: `${base}.rs`, json: `${base}.json`, png: (i) => `${base}.${i}.png` };
}

function hookExit() {
  if (G.exitHooked) return;
  G.exitHooked = true;
  process.on('exit', () => {
    const s = G.stats;
    if (s.hit || s.miss || s.stored || s.verified || s.mismatch) {
      if (process.env.AOS_EMU_CACHE_QUIET !== '1') process.stderr.write(`[emu-cache] fight-start states ${s.hit} hit / ${s.miss} miss (${s.stored} stored) / ${s.verified} verified / ${s.mismatch} mismatch${s.corrupt ? ` / ${s.corrupt} corrupt` : ''}\n`);
    }
  });
}

/** A scratch file for this process's side-command saves (outside the project: the cache root). */
function scratch(ext) {
  const dir = path.join(fightDir(), 'run', `${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  if (!G.scratchHooked) {
    G.scratchHooked = true;
    process.on('exit', () => rmQuiet(dir));
  }
  return path.join(dir, `${Date.now()}-${randomBytes(4).toString('hex')}${ext}`);
}

/** Saves the machine and the runner bookkeeping through side commands (nothing in the machine changes). */
async function snapshot(emu) {
  const state = scratch('.state');
  const rs = scratch('.rs');
  const a = await emu.sideCmd(`savestate "${state}"`);
  const b = await emu.sideCmd(`runnerstate save "${rs}"`);
  if (!a?.ok || !b?.ok) {
    rmQuiet(state, rs);
    return null;
  }
  return { state, rs };
}

const coreSha1 = (file) => sha1(origReadFileSync()(file).subarray(0, STATE_CORE));

/**
 * Opens the cache for one runner (null when it is off: full tier, reference run, AOS_*CACHE=off, or a runner without
 * runnerstate). `code`: the calling script's file (its walk-in code is part of the key).
 */
export function openFightStates(emu, { code }) {
  const { mode } = fightStateMode();
  if (mode === 'off' || !emu.features?.has('runnerstate')) return null;
  hookExit();
  const o = emu.opts || {};
  const base = {
    schema: FIGHT_STATE_SCHEMA,
    code: codeHash([code, path.join(HERE, '..', 'scripts', 'aos-flow.mjs'), path.join(HERE, '..', 'run.mjs'), fileURLToPath(import.meta.url)]),
    rom: fileHash(o.rom),
    runner: runnerSha256(o.runner),
    bios: o.bios ? fileHash(path.resolve(o.bios)) : null,
    hangFrames: o.hangFrames ?? null,
    aos: o.aos !== false,
    logAll: !!o.logAll,
    render: emu.render ?? 'always',
    sampling: emu.sampling ?? 'legacy',
  };
  return {
    mode,
    /**
     * Before a walk-in: { key, hit, verify } - hit: a stored fight start for exactly this starting state and these
     * inputs (load it with load()); verify: play the walk-in live and compare (finish() does it). Null when this start
     * cannot be keyed (a recorded failure: the runner refuses runnerstate save).
     */
    async begin(inputs) {
      const snap = await snapshot(emu);
      if (!snap) {
        G.stats.skipped++;
        return null;
      }
      let before;
      try {
        before = { state: coreSha1(snap.state), runner: fileHash(snap.rs) };
      } finally {
        rmQuiet(snap.state, snap.rs);
      }
      const describe = { ...base, before, inputs };
      const key = sha256(canonicalJson(describe));
      const hit = mode === 'refresh' ? null : lookup(key);
      if (!hit) G.stats.miss++;
      return { key, describe, hit, verify: !!hit && (mode === 'verify' || sampled(verifyRate())) };
    },

    /**
     * Loads a stored fight start into the runner and copies its screenshots to `shotNames` (paths in the runner's
     * output folder, in the order the walk-in took them). Resolves with the stored result (the fields the walk-in set).
     */
    async load(entry, shotNames) {
      const { hit } = entry;
      await emu.cmd(`loadstate "${hit.files.state}"`);
      await emu.cmd(`runnerstate load "${hit.files.rs}"`);
      emu.lastStatus = structuredClone(hit.meta.status);
      const shots = hit.meta.shots ?? [];
      if (shots.length !== shotNames.length) throw new Error(`fight start ${entry.key.slice(0, 12)}: ${shots.length} stored screenshots, ${shotNames.length} expected`);
      for (const [i, s] of shots.entries()) fs.copyFileSync(hit.files.png(i), emu.out(shotNames[i]));
      G.stats.hit++;
      return structuredClone(hit.meta.result);
    },

    /**
     * After a live walk-in (`result`: the fields it set, JSON; `shotFiles`: the screenshots it took; `reached`: the
     * fight started): stores it (a miss that reached the fight) or compares it with the stored one (verify; a live
     * walk-in that does not reach the fight differs too). A difference throws after keeping both.
     */
    async finish(entry, result, shotFiles, reached = true) {
      if (!reached) {
        if (entry.verify && entry.hit) {
          G.stats.mismatch++;
          const where = keepMismatch(entry, { snap: { state: null, rs: null }, result, shots: [], diffs: ['the live walk-in did not reach the fight'] });
          throw new Error(`fight-start state ${entry.key.slice(0, 12)}: the stored walk-in reached the fight, the live one did not; kept in ${where}`);
        }
        return;
      }
      const snap = await snapshot(emu);
      if (!snap) return;
      try {
        const status = structuredClone(emu.lastStatus ?? null);
        const shots = shotFiles.map((f) => origReadFileSync()(emu.out(f)));
        if (entry.verify && entry.hit) {
          const m = entry.hit.meta;
          const diffs = [];
          if (coreSha1(snap.state) !== m.stateCoreSha1) diffs.push('savestate core');
          if (fileHash(snap.rs) !== m.rsSha1) diffs.push('runnerstate');
          if (canonicalJson(result) !== canonicalJson(m.result)) diffs.push('walk-in result');
          if (shots.length !== (m.shots ?? []).length || shots.some((b, i) => sha1(b) !== m.shots[i].sha1)) diffs.push('screenshots');
          if (diffs.length) {
            G.stats.mismatch++;
            const where = keepMismatch(entry, { snap, result, shots, diffs });
            throw new Error(`fight-start state ${entry.key.slice(0, 12)} differs from a live walk-in (${diffs.join(', ')}); both kept in ${where}`);
          }
          G.stats.verified++;
          return;
        }
        store(entry, { snap, result, status, shots });
      } finally {
        rmQuiet(snap.state, snap.rs);
      }
    },
  };
}

/** A stored entry, or null (a corrupt one is deleted). */
function lookup(key) {
  const files = entryFiles(key);
  if (!fs.existsSync(files.json)) return null;
  let meta = null;
  try {
    meta = JSON.parse(origReadFileSync()(files.json, 'utf8'));
  } catch {
    meta = null;
  }
  const shots = meta?.shots ?? [];
  const problem = !meta ? 'unreadable sidecar'
    : meta.schema !== FIGHT_STATE_SCHEMA || meta.key !== key ? 'sidecar of another key or schema'
      : fileHash(files.state) !== meta.stateSha1 ? 'savestate missing or changed'
        : fileHash(files.rs) !== meta.rsSha1 ? 'runnerstate missing or changed'
          : shots.some((s, i) => fileHash(files.png(i)) !== s.sha1) ? 'screenshot missing or changed' : null;
  if (problem) {
    G.stats.corrupt++;
    warnOnce(`fight-start state ${key.slice(0, 12)}: ${problem}; deleted, walking in live`);
    rmQuiet(files.json, files.state, files.rs, ...shots.map((_, i) => files.png(i)));
    return null;
  }
  touch(files.json, files.state, files.rs, ...shots.map((_, i) => files.png(i)));
  return { files, meta };
}

function store(entry, { snap, result, status, shots }) {
  const files = entryFiles(entry.key);
  try {
    const state = origReadFileSync()(snap.state);
    const rs = origReadFileSync()(snap.rs);
    writeAtomic(files.state, state);
    writeAtomic(files.rs, rs);
    shots.forEach((b, i) => writeAtomic(files.png(i), b));
    // the sidecar last: its presence marks a complete entry
    writeAtomic(files.json, JSON.stringify({
      schema: FIGHT_STATE_SCHEMA, key: entry.key, created: new Date().toISOString(), describe: entry.describe, result, status,
      stateSha1: sha1(state), stateCoreSha1: sha1(state.subarray(0, STATE_CORE)), rsSha1: sha1(rs), shots: shots.map((b) => ({ sha1: sha1(b), bytes: b.length })),
    }, null, 1));
    G.stats.stored++;
  } catch (e) {
    warnOnce(`fight-start state not stored: ${e.message}`);
    rmQuiet(files.json);
  }
}

function keepMismatch(entry, live) {
  const dir = path.join(fightDir(), 'mismatch', `${new Date().toISOString().replace(/[:.]/g, '-')}-${entry.key.slice(0, 12)}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const f = entry.hit.files;
    for (const [n, src] of [['stored.state', f.state], ['stored.rs', f.rs], ['stored.json', f.json], ['live.state', live.snap.state], ['live.rs', live.snap.rs]].filter(([, x]) => x)) {
      try {
        fs.copyFileSync(src, path.join(dir, n));
      } catch {
        /* keep what exists */
      }
    }
    live.shots.forEach((b, i) => fs.writeFileSync(path.join(dir, `live.${i}.png`), b));
    fs.writeFileSync(path.join(dir, 'live.json'), JSON.stringify({ result: live.result, diffs: live.diffs }, null, 1));
  } catch (e) {
    log(`fight-start mismatch not kept: ${e.message}`);
  }
  const f = entry.hit.files;
  rmQuiet(f.json, f.state, f.rs, ...(entry.hit.meta.shots ?? []).map((_, i) => f.png(i)));
  return dir;
}

/** For tests and docs: the files of one key. */
export const fightEntryFiles = entryFiles;
