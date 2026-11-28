#!/usr/bin/env node
// tools/lib/slots.mjs - the machine-wide slot lock for test work, plus the disk-space floor (docs/speedup/PLAN.md
// rank 4, process.md Q3/Q9; docs/TESTING.md "Slots"). No daemon: a counting semaphore over lock files.
//
// ---------------------------------------------------------------------------------------------------------------
// API (ESM; import it from any script, test helper or CLI wrapper)
// ---------------------------------------------------------------------------------------------------------------
//
//   import { acquire, withSlots, holders, status, checkDiskFloor, requireDiskFloor, WEIGHTS } from '../lib/slots.mjs';
//
//   const h = await acquire(pool, { weight, capacity, label, timeoutMs, pollMs, onWait, inherit });
//     ...work...
//   h.release();                       // idempotent; also runs automatically when the process exits
//
//   acquire(pool, opts) -> Promise<{ release(), pool, weight, slots: number[], waitedMs, inherited }>
//     pool       'cpu' (capacity AOS_CPU_SLOTS, default 3: one of the 4 threads stays free), 'emu' (AOS_EMU_SLOTS,
//                default 1; 2 on an otherwise idle machine), 'mem' (AOS_MEM_SLOTS, default 1), or any other name
//                (AOS_SLOTS_<NAME>, default 1). Pool names: [a-z0-9-]+.
//     weight     slots taken at once, all or nothing (default 1; clamped to the capacity, so a lower capacity never
//                deadlocks). WEIGHTS below lists the agreed weights per job.
//     capacity   overrides the pool's capacity for this call (default poolCapacity(pool)).
//     label      shown to waiters and by --status (default: the script name).
//     timeoutMs  give up and throw (the error names the holders and the queue). Default: AOS_SLOT_TIMEOUT_S, else
//                3 h for 'cpu'/'mem' (a full run waits for another full run), AOS_EMU_SLOT_TIMEOUT (ms) or 480 s for
//                'emu' (below vitest's 600 s testTimeout).
//     onWait     (info) => void, called when the request first has to wait and then every 60 s; info = { pool,
//                weight, capacity, waitedMs, holders, ahead }. Default: one line on stderr. Every wait and every
//                acquisition after a wait is also appended to <slot dir>/waits.log.
//     inherit    when true and an ancestor process (or this process) already holds this pool, the call returns at
//                once with { inherited: true } and holds nothing: a child of `check:full` runs inside its parent's
//                cpu weight. Default: true for 'cpu' and 'mem', false otherwise ('emu' counts every runner process).
//                The held pools travel to child processes in the environment variable AOS_SLOTS_HELD.
//
//   withSlots(pool, opts, fn)          acquire, run `await fn(handle)`, release (also when fn throws).
//   holders(pool, { capacity })        live holders [{ slot, pid, t, label, ... }]; reclaims stale slots on the way.
//   queue(pool)                        live waiting tickets, oldest first.
//   status({ pools })                  a printable multi-line status of every pool (what --status prints).
//   poolCapacity(pool)                 the capacity from the environment.
//   slotDir()                          AOS_SLOT_DIR, else <os.tmpdir()>\aos-slots (%TEMP%\aos-slots).
//   WEIGHTS                            { 'check:full': 2, 'check:full --idle': 3, 'check:mod': 2, 'check:quick': 1,
//                                        'check:matrix-job': 1, tsc: 1, 'rom-build': 1 }  (PLAN.md rank 4 table)
//
//   diskFree(p)                        { freeBytes, totalBytes, freeGB, root } of the volume holding p (default C:\
//                                      or the cwd's volume).
//   checkDiskFloor({ path, minGB, warnGB })
//                                      -> { ok, warn, freeGB, minGB, warnGB, message }. minGB = AOS_DISK_FLOOR_GB
//                                      (default 3: the agents' hard stop), warnGB = AOS_DISK_WARN_GB (default 10: below
//                                      it the page file may not grow, round 5's crash). The message lists the folders
//                                      to clean (cleanupHints()).
//   requireDiskFloor(opts)             checkDiskFloor, then throws DiskFloorError when below minGB; prints the warning
//                                      when below warnGB. Every check:* command calls it before starting.
//   cacheRoot()                        the speed-up cache root (re-exported from tools/lib/cache-root.mjs, which also
//                                      has the size cap: AOS_CACHE_MAX_GB, default 1.5)
//
// tools/emu/emu-slot.mjs takes the `emu` slot of every runner with the same lock-file format (and uses this module
// as its backend with AOS_EMU_SLOT_BACKEND=shared); tests/helpers/file-lock.ts does the same for the `emu-file` lane.
//
// ---------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------
//
//   node tools/lib/slots.mjs --status                          every pool's holders and queue, plus free disk space
//   node tools/lib/slots.mjs --disk                            the disk floor check alone (exit 1 below the floor)
//   node tools/lib/slots.mjs --pool cpu --weight 2 [--label t] [--timeout-s n] -- <command> [args...]
//                                                              run <command> while holding the slots
//
// ---------------------------------------------------------------------------------------------------------------
// Files and rules (shared with tools/emu/emu-slot.mjs and tests/helpers/file-lock.ts, which use the same format)
// ---------------------------------------------------------------------------------------------------------------
//
// * A slot is <dir>/<pool>-<i>.lock (i = 0..capacity-1), created exclusively (O_EXCL) and holding JSON
//   { pid, t, label, weight, hb, host }. Whoever creates the file holds the slot.
// * First come, first served: each request first leaves a ticket <dir>/<pool>-queue-<15-digit ms>-<pid>-<n>; only the
//   oldest live ticket may take slots, so a weight-2 run is not starved by a stream of weight-1 jobs, and a script that
//   starts runner after runner cannot overtake a waiter. (Tickets of emu-slot.mjs use the same name, so both queue
//   together.)
// * Stale-lock recovery, checked by every waiter on every poll:
//     - the owner process is gone (process.kill(pid, 0) fails): removed at once;
//     - a lock or ticket written by this module carries `hb` (heartbeat period); its holder refreshes the file's mtime
//       every 30 s, so one not refreshed for AOS_SLOT_STALE_S (default 900 s) belongs to a hung process or a reused
//       PID and is removed;
//     - an empty or unreadable lock file (its writer died between create and write) older than 60 s is removed.
//   Locks from other writers without `hb` are only checked by PID, as before.
// * Release on process exit (normal exit, uncaught error, and SIGINT/SIGTERM/SIGHUP/SIGBREAK when nothing else handles
//   them). A hard kill (TerminateProcess) leaves the file; the PID check reclaims it on the next poll.
// * AOS_SLOTS=off turns every acquisition into a no-op (debugging only; never in a workflow).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cacheRoot } from './cache-root.mjs';

export { cacheRoot };

export const SLOTS_VERSION = 1;

/** Agreed weights in the cpu pool (PLAN.md rank 4). */
export const WEIGHTS = Object.freeze({
  'check:full': 2,
  'check:full --idle': 3,
  'check:reference': 2,
  'check:mod': 2,
  'check:quick': 1,
  'check:matrix-job': 1,
  tsc: 1,
  'rom-build': 1,
});

const HEARTBEAT_MS = 30_000;
const EMPTY_GRACE_MS = 60_000;
const SCAN_MIN = 8; // slots scanned beyond the capacity, so holders under a larger capacity elsewhere are still seen

export const slotDir = (env = process.env) => env.AOS_SLOT_DIR || path.join(os.tmpdir(), 'aos-slots');

const staleMs = (env = process.env) => Math.max(120, Number(env.AOS_SLOT_STALE_S) || 900) * 1000;

function checkPool(pool) {
  if (typeof pool !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(pool) || pool.includes('-queue')) {
    throw new Error(`slots: bad pool name ${JSON.stringify(pool)} (use [a-z0-9-]+)`);
  }
}

/** The pool's capacity from the environment. */
export function poolCapacity(pool, env = process.env) {
  const n = (v, d) => {
    const x = Number(v);
    return Number.isFinite(x) && x >= 1 ? Math.floor(x) : d;
  };
  if (pool === 'cpu') return n(env.AOS_CPU_SLOTS, 3);
  if (pool === 'emu') return n(env.AOS_EMU_SLOTS, 1);
  if (pool === 'mem') return n(env.AOS_MEM_SLOTS, 1);
  return n(env[`AOS_SLOTS_${pool.toUpperCase().replace(/-/g, '_')}`], 1);
}

function defaultTimeoutMs(pool, env = process.env) {
  if (env.AOS_SLOT_TIMEOUT_S) return Number(env.AOS_SLOT_TIMEOUT_S) * 1000;
  if (pool === 'emu') return Number(env.AOS_EMU_SLOT_TIMEOUT || 480_000);
  return 3 * 3600_000;
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function readJson(file) {
  try {
    const txt = fs.readFileSync(file, 'utf8');
    try {
      return { ok: true, j: JSON.parse(txt), txt };
    } catch {
      return { ok: false, txt };
    }
  } catch (e) {
    return { ok: false, missing: e.code === 'ENOENT' };
  }
}

function mtimeMs(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/** Why a lock / ticket file is stale (or null when it is live). Removes nothing. */
function staleReason(file, rec, now = Date.now()) {
  if (!rec.ok) {
    if (rec.missing) return null;
    // a ticket of emu-slot.mjs holds its label as plain text; the PID is in the file name
    const m = /-queue-\d+-(\d+)-\d+$/.exec(file);
    if (m) return alive(Number(m[1])) ? null : 'owner process gone';
    const mt = mtimeMs(file);
    return mt !== null && now - mt > EMPTY_GRACE_MS ? 'empty or unreadable for over 60 s' : null;
  }
  const pid = rec.j?.pid ?? Number(/-queue-\d+-(\d+)-\d+$/.exec(file)?.[1]);
  if (!alive(pid)) return 'owner process gone';
  if (rec.j?.hb && pid !== process.pid) {
    const mt = mtimeMs(file);
    if (mt !== null && now - mt > staleMs()) return `no heartbeat for ${Math.round((now - mt) / 1000)} s`;
  }
  return null;
}

function removeStale(file, reason, dir) {
  try {
    fs.rmSync(file, { force: true });
    logLine(dir, `reclaimed ${path.basename(file)}: ${reason}`);
  } catch {
    /* someone else removed it */
  }
}

function logLine(dir, line) {
  try {
    fs.appendFileSync(path.join(dir, 'waits.log'), `${new Date().toISOString()} pid ${process.pid} ${line}\n`);
  } catch {
    /* logging only */
  }
}

/** Live holders of a pool (stale slots are reclaimed on the way). */
export function holders(pool, { capacity = poolCapacity(pool), dir = slotDir() } = {}) {
  checkPool(pool);
  const out = [];
  for (let i = 0; i < Math.max(capacity, SCAN_MIN); i++) {
    const file = path.join(dir, `${pool}-${i}.lock`);
    const rec = readJson(file);
    if (rec.missing) continue;
    const why = staleReason(file, rec);
    if (why) {
      removeStale(file, why, dir);
      continue;
    }
    if (!rec.ok) {
      out.push({ slot: i, pid: null, t: mtimeMs(file) ?? Date.now(), label: '(being written)' });
      continue;
    }
    out.push({ slot: i, ...rec.j });
  }
  return out;
}

/** Live waiting tickets of a pool, oldest first. */
export function queue(pool, { dir = slotDir() } = {}) {
  checkPool(pool);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const re = new RegExp(`^${pool}-queue-(\\d+)-(\\d+)-(\\d+)$`);
  const out = [];
  for (const f of names) {
    const m = re.exec(f);
    if (!m) continue;
    const file = path.join(dir, f);
    const rec = readJson(file);
    if (rec.missing) continue;
    const why = staleReason(file, rec);
    if (why) {
      removeStale(file, why, dir);
      continue;
    }
    const weight = rec.ok && Number.isInteger(rec.j?.weight) ? rec.j.weight : 1;
    const label = rec.ok ? rec.j?.label ?? '' : (rec.txt ?? '').slice(0, 200);
    out.push({ f, t: Number(m[1]), pid: Number(m[2]), n: Number(m[3]), weight, label });
  }
  return out.sort((a, b) => a.t - b.t || a.pid - b.pid || a.n - b.n);
}

// ---------------------------------------------------------------------------------------------------------------
// Process-wide bookkeeping: held files, heartbeat, exit cleanup, inheritance through the environment
// ---------------------------------------------------------------------------------------------------------------

const held = new Set(); // lock and ticket files this process owns
let heartbeat = null;
let hooksInstalled = false;

function startHeartbeat() {
  if (heartbeat) return;
  heartbeat = setInterval(() => {
    const now = new Date();
    for (const f of held) {
      try {
        fs.utimesSync(f, now, now);
      } catch {
        /* removed under us: the poll loop notices */
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();
}

function stopHeartbeatIfIdle() {
  if (held.size === 0 && heartbeat) {
    clearInterval(heartbeat);
    heartbeat = null;
  }
}

function releaseAllSync() {
  for (const f of held) {
    try {
      const rec = readJson(f);
      if (!rec.ok || rec.j?.pid === process.pid || /-queue-/.test(f)) fs.rmSync(f, { force: true });
    } catch {
      /* ignore */
    }
  }
  held.clear();
}

function installExitHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  process.on('exit', releaseAllSync);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    try {
      if (process.listenerCount(sig) > 0) continue; // the host handles it and will exit through 'exit'
      process.once(sig, () => {
        releaseAllSync();
        process.exit(130);
      });
    } catch {
      /* signal not supported on this platform */
    }
  }
}

function parseHeld(env = process.env) {
  const out = [];
  for (const part of (env.AOS_SLOTS_HELD || '').split(',')) {
    const m = /^([a-z0-9-]+):(\d+):(\d+)$/.exec(part.trim());
    if (m) out.push({ pool: m[1], weight: Number(m[2]), pid: Number(m[3]) });
  }
  return out;
}

function setHeld(list) {
  const s = list.map((h) => `${h.pool}:${h.weight}:${h.pid}`).join(',');
  if (s) process.env.AOS_SLOTS_HELD = s;
  else delete process.env.AOS_SLOTS_HELD;
}

/** The ancestor (or own) holding of a pool that a new request may run inside, or null. */
function inheritedHolding(pool) {
  return parseHeld().find((h) => h.pool === pool && alive(h.pid)) ?? null;
}

let ticketSeq = 0;

function defaultOnWait(info) {
  const who = info.holders.map((h) => `${h.label || '?'} (pid ${h.pid ?? '?'}${h.t ? `, ${Math.round((Date.now() - h.t) / 1000)} s` : ''})`).join('; ');
  console.error(
    `[slots] waiting ${Math.round(info.waitedMs / 1000)} s for ${info.weight} ${info.pool} slot(s) of ${info.capacity}` +
      `${who ? `; held by ${who}` : ''}${info.ahead > 0 ? `; ${info.ahead} ahead in the queue` : ''} (node tools/lib/slots.mjs --status)`,
  );
}

/**
 * Waits for `weight` slots of `pool` (all or nothing, first come first served) and resolves with a handle whose
 * release() frees them. See the API notes at the top of this file.
 */
export async function acquire(pool, opts = {}) {
  checkPool(pool);
  const env = process.env;
  const capacity = Math.max(1, Math.floor(opts.capacity ?? poolCapacity(pool, env)));
  const weight = Math.min(capacity, Math.max(1, Math.floor(opts.weight ?? 1)));
  const label = String(opts.label ?? path.basename(process.argv[1] || 'node')).slice(0, 200);
  const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs(pool, env);
  const pollMs = opts.pollMs ?? (pool === 'emu' ? 250 : 750);
  const onWait = opts.onWait === undefined ? defaultOnWait : opts.onWait;
  const inherit = opts.inherit ?? (pool === 'cpu' || pool === 'mem');
  const dir = opts.dir ?? slotDir(env);
  const t0 = Date.now();

  const noop = (extra) => ({ release() {}, pool, weight, slots: [], waitedMs: 0, inherited: false, ...extra });
  if ((env.AOS_SLOTS || '').toLowerCase() === 'off') return noop({ disabled: true });
  if (inherit) {
    const h = inheritedHolding(pool);
    if (h) return noop({ inherited: true, from: h.pid });
  }

  fs.mkdirSync(dir, { recursive: true });
  installExitHooks();
  const ticketName = `${pool}-queue-${String(t0).padStart(15, '0')}-${process.pid}-${ticketSeq++}`;
  const ticket = path.join(dir, ticketName);
  const ticketBody = JSON.stringify({ pid: process.pid, t: t0, label, weight, hb: HEARTBEAT_MS, host: os.hostname() });
  const writeTicket = () => {
    fs.writeFileSync(ticket, ticketBody);
    held.add(ticket);
  };
  const dropTicket = () => {
    held.delete(ticket);
    fs.rmSync(ticket, { force: true });
  };
  writeTicket();
  startHeartbeat();

  let announcedAt = -Infinity;
  let announced = false;
  try {
    for (;;) {
      if (!fs.existsSync(ticket)) writeTicket(); // reclaimed while this process was blocked: same name, same place
      const live = holders(pool, { capacity, dir });
      const q = queue(pool, { dir });
      const ahead = q.findIndex((x) => x.f === ticketName);
      if (ahead < 0) writeTicket(); // not listed (removed between the check above and the listing): put it back
      const first = ahead === 0;
      if (first && live.length + weight <= capacity) {
        const taken = [];
        const used = new Set(live.map((h) => h.slot));
        const body = JSON.stringify({ pid: process.pid, t: Date.now(), label, weight, hb: HEARTBEAT_MS, host: os.hostname(), pool });
        for (let i = 0; i < capacity && taken.length < weight; i++) {
          if (used.has(i)) continue;
          const file = path.join(dir, `${pool}-${i}.lock`);
          let fd;
          try {
            fd = fs.openSync(file, 'wx');
          } catch (e) {
            if (e.code === 'EEXIST') continue;
            throw e;
          }
          try {
            fs.writeSync(fd, body);
          } finally {
            fs.closeSync(fd);
          }
          held.add(file);
          taken.push(i);
        }
        if (taken.length === weight) {
          dropTicket();
          const waitedMs = Date.now() - t0;
          if (announced) logLine(dir, `acquired ${weight} ${pool} slot(s) [${taken.join(',')}] after ${Math.round(waitedMs / 1000)} s (${label})`);
          if (inherit) setHeld([...parseHeld().filter((h) => alive(h.pid)), { pool, weight, pid: process.pid }]);
          let done = false;
          const files = taken.map((i) => path.join(dir, `${pool}-${i}.lock`));
          return {
            pool,
            weight,
            slots: taken,
            waitedMs,
            inherited: false,
            release() {
              if (done) return;
              done = true;
              for (const f of files) {
                held.delete(f);
                const rec = readJson(f);
                if (!rec.ok || rec.j?.pid === process.pid) fs.rmSync(f, { force: true });
              }
              if (inherit) setHeld(parseHeld().filter((h) => !(h.pool === pool && h.pid === process.pid)));
              stopHeartbeatIfIdle();
            },
          };
        }
        // lost a race for one of the slots: give back what we got (all or nothing) and try again
        for (const i of taken) {
          const f = path.join(dir, `${pool}-${i}.lock`);
          held.delete(f);
          fs.rmSync(f, { force: true });
        }
      }
      const waitedMs = Date.now() - t0;
      if (waitedMs > timeoutMs) {
        const byPid = new Map();
        for (const h of live) {
          const k = `${h.pid}|${h.label}`;
          const e = byPid.get(k) ?? { ...h, n: 0 };
          e.n++;
          byPid.set(k, e);
        }
        const who =
          [...byPid.values()].map((h) => `${h.label} (pid ${h.pid}, ${h.n} slot${h.n > 1 ? 's' : ''}, ${Math.round((Date.now() - h.t) / 1000)} s)`).join('; ') ||
          'nobody (queue)';
        logLine(dir, `gave up waiting for ${weight} ${pool} slot(s) after ${Math.round(waitedMs / 1000)} s (${label})`);
        throw new Error(
          `no ${pool} slot within ${Math.round(timeoutMs / 1000)} s (weight ${weight} of ${capacity}): held by ${who}` +
            `${ahead > 0 ? `; ${ahead} request(s) ahead in the queue` : ''} (node tools/lib/slots.mjs --status)`,
        );
      }
      if (waitedMs - announcedAt >= 60_000 && waitedMs >= Math.min(1000, pollMs * 2)) {
        if (!announced) logLine(dir, `waiting for ${weight} ${pool} slot(s) of ${capacity}; held by ${live.map((h) => `${h.label} (pid ${h.pid})`).join('; ') || '-'} (${label})`);
        announced = true;
        announcedAt = waitedMs;
        if (onWait) onWait({ pool, weight, capacity, waitedMs, holders: live, ahead: Math.max(0, ahead) });
      }
      await new Promise((r) => setTimeout(r, pollMs + Math.random() * pollMs));
    }
  } finally {
    if (held.has(ticket)) dropTicket();
    stopHeartbeatIfIdle();
  }
}

/** acquire(), then `await fn(handle)`, then release (also when fn throws). */
export async function withSlots(pool, opts, fn) {
  const h = await acquire(pool, opts);
  try {
    return await fn(h);
  } finally {
    h.release();
  }
}

/** Printable status of the pools (default: cpu, emu, mem, emu-file, and any other pool with files in the dir). */
export function status({ pools, dir = slotDir() } = {}) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    /* no dir yet */
  }
  const found = new Set(['cpu', 'emu', 'mem', 'emu-file']);
  for (const f of names) {
    const m = /^([a-z0-9-]+?)-(?:\d+\.lock|queue-\d+-\d+-\d+)$/.exec(f);
    if (m) found.add(m[1]);
  }
  const lines = [`slot dir ${dir}`];
  for (const pool of pools ?? [...found]) {
    const cap = poolCapacity(pool);
    const h = holders(pool, { capacity: cap, dir });
    const q = queue(pool, { dir });
    const used = h.length;
    lines.push(`${pool}: ${used}/${cap} held${used ? '' : ' (idle)'}${q.length ? `, ${q.length} waiting` : ''}`);
    for (const x of h) lines.push(`  slot ${x.slot}: pid ${x.pid}, ${Math.round((Date.now() - x.t) / 1000)} s, ${x.label}`);
    for (const x of q) lines.push(`  queued: pid ${x.pid}, weight ${x.weight}, ${Math.round((Date.now() - x.t) / 1000)} s, ${x.label}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Disk floor
// ---------------------------------------------------------------------------------------------------------------

export class DiskFloorError extends Error {}

/** Free space of the volume that holds `p`. */
export function diskFree(p = process.platform === 'win32' ? 'C:\\' : process.cwd()) {
  const root = path.parse(path.resolve(p)).root || p;
  const s = fs.statfsSync(root);
  const freeBytes = Number(s.bavail) * Number(s.bsize);
  const totalBytes = Number(s.blocks) * Number(s.bsize);
  return { root, freeBytes, totalBytes, freeGB: freeBytes / 1024 ** 3 };
}

/** Folders worth cleaning when the disk runs low (existing ones first). */
export function cleanupHints(env = process.env) {
  const tmp = os.tmpdir();
  const hints = [
    [cacheRoot(env), 'speed-up caches (oracle outputs, emulator verdicts and states, V8 code cache): safe to delete while no check runs; npm run check:cache -- --clear'],
    [env.AOS_SNAP_DIR || path.join(tmp, 'aos-snap'), 'check snapshots: node tools/check/snapshot.mjs --prune 0'],
    [env.AOS_EMU_OUT || path.join(tmp, 'aos-emu-out'), 'emulator outputs (AOS_EMU_OUT): screenshots, ROMs, savestates'],
    [env.AOS_CHECK_RESULTS || path.join(tmp, 'aos-check-results'), 'check logs and JSON reports'],
    [path.join(tmp, 'claude'), 'agent scratchpads: the ROMs (*.gba) and savestates (*.ss*) left by finished roles'],
  ];
  return hints.map(([p, what]) => ({ path: p, what, exists: fs.existsSync(p) }));
}

export function checkDiskFloor({ path: p, minGB, warnGB, env = process.env } = {}) {
  const min = minGB ?? (Number(env.AOS_DISK_FLOOR_GB) || 3);
  const warnAt = warnGB ?? (Number(env.AOS_DISK_WARN_GB) || 10);
  const d = diskFree(p);
  const ok = d.freeGB >= min;
  const warn = d.freeGB < warnAt;
  let message = `${d.root} has ${d.freeGB.toFixed(1)} GB free`;
  if (!ok) message += ` - below the floor of ${min} GB; free space before running tests.`;
  else if (warn) message += ` - below ${warnAt} GB: the page file may not be able to grow (round 5's crash).`;
  if (!ok || warn) {
    message += ' Folders to clean:';
    for (const h of cleanupHints(env)) if (h.exists) message += `\n  ${h.path}  (${h.what})`;
  }
  return { ok, warn, freeGB: d.freeGB, minGB: min, warnGB: warnAt, root: d.root, message };
}

export function requireDiskFloor(opts = {}) {
  const r = checkDiskFloor(opts);
  if (!r.ok) throw new DiskFloorError(r.message);
  if (r.warn && opts.quiet !== true) console.error(`[slots] warning: ${r.message}`);
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------

async function main(argv) {
  const dd = argv.indexOf('--');
  const own = dd >= 0 ? argv.slice(0, dd) : argv;
  const cmd = dd >= 0 ? argv.slice(dd + 1) : [];
  const opt = (k, d) => (own.includes(k) ? own[own.indexOf(k) + 1] : d);
  if (own.includes('--status')) {
    console.log(status(own.includes('--pool') ? { pools: [opt('--pool')] } : {}));
    const d = checkDiskFloor();
    console.log(d.message);
    return 0;
  }
  if (own.includes('--disk')) {
    const d = checkDiskFloor();
    console.log(d.message);
    return d.ok ? 0 : 1;
  }
  if (!cmd.length) {
    console.error('usage: node tools/lib/slots.mjs --status | --disk | --pool <cpu|emu|...> [--weight n] [--label t] [--timeout-s n] -- <command> [args...]');
    return 2;
  }
  const pool = opt('--pool', 'cpu');
  const h = await acquire(pool, {
    weight: Number(opt('--weight', '1')),
    label: opt('--label', cmd.join(' ').slice(0, 120)),
    timeoutMs: own.includes('--timeout-s') ? Number(opt('--timeout-s')) * 1000 : undefined,
  });
  // On Windows npx/npm are .cmd files, which Node only starts through the shell; quote every argument.
  const win = process.platform === 'win32';
  const q = (a) => (/^[\w./:=@,+\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '""')}"`);
  const child = win ? spawn(cmd.map(q).join(' '), { stdio: 'inherit', shell: true }) : spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' });
  return await new Promise((resolve) => {
    child.on('error', (e) => {
      console.error(`[slots] ${e.message}`);
      h.release();
      resolve(1);
    });
    child.on('exit', (code, sig) => {
      h.release();
      resolve(code ?? (sig ? 1 : 0));
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`[slots] ${e.message}`);
      process.exit(1);
    },
  );
}
