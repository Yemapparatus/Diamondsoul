// tools/emu/emu-slot.mjs - the machine-wide `emu` slot every aos-runner process takes (docs/speedup/PLAN.md ranks 2
// and 4): AosEmu.start() acquires one before it spawns the runner and releases it when the runner exits, so vitest
// workers, smoke scripts and every agent on the machine share one limit (AOS_EMU_SLOTS, default 1).
//
// Lock files: <AOS_SLOT_DIR or %TEMP%\aos-slots>\emu-<i>.lock, created exclusively ({ pid, t, label }), the format of
// the slot prototype (tools/speedup/process-slot.mjs), so this lock and the machine-wide slot tool see the same slots.
// A slot whose owner process has died is reclaimed. When tools/lib/slots.mjs (the shared slot module) is present and
// exports acquire(pool, options), it is used instead; see slotBackend().
//
// Within one process the slot is re-entrant: a second runner started while the process already holds the slot (e.g.
// doubleBaloreTogether-dedupe.mjs drives two runners in lockstep) shares it. Parallel jobs (--jobs N) run as separate
// processes, each with its own slot.
//
// Environment: AOS_EMU_SLOTS (capacity, default 1), AOS_EMU_SLOT_TIMEOUT (ms, default 480000: below vitest's 600 s
// testTimeout), AOS_EMU_SLOT=off (no lock at all; for debugging only), AOS_SLOT_DIR. Every wait is logged to stderr
// and appended to <slot dir>\emu-waits.log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHARED = path.join(HERE, '..', 'lib', 'slots.mjs');

const state = { held: 0, release: null, pending: null, label: null, backend: null };

export const slotDir = () => process.env.AOS_SLOT_DIR || path.join(os.tmpdir(), 'aos-slots');
export const slotCapacity = () => Math.max(1, Number(process.env.AOS_EMU_SLOTS || 1) | 0);
const slotTimeout = () => Number(process.env.AOS_EMU_SLOT_TIMEOUT || 480000);

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** Current holders of the emu pool (stale lock files of dead processes are removed). */
export function emuSlotHolders({ capacity = slotCapacity() } = {}) {
  const dir = slotDir();
  const out = [];
  for (let i = 0; i < Math.max(capacity, 4); i++) {
    const file = path.join(dir, `emu-${i}.lock`);
    let j;
    try {
      j = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue; // free, or being written
    }
    if (!alive(j.pid)) {
      fs.rmSync(file, { force: true });
      continue;
    }
    out.push({ slot: i, ...j });
  }
  return out;
}

function logWait(line) {
  console.error(`[emu-slot] ${line}`);
  try {
    fs.appendFileSync(path.join(slotDir(), 'emu-waits.log'), `${new Date().toISOString()} pid ${process.pid} ${line}\n`);
  } catch {
    /* logging only */
  }
}

/**
 * First come, first served: every acquisition first leaves a ticket (emu-queue-<time>-<pid>-<n>); only the oldest
 * live ticket may take a free slot. Without it, a process that starts runner after runner would take the slot again
 * at once while a waiter sleeps between polls, and the waiter could time out.
 */
function tickets(dir) {
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    const m = /^emu-queue-(\d+)-(\d+)-(\d+)$/.exec(f);
    if (!m) continue;
    if (!alive(Number(m[2]))) {
      fs.rmSync(path.join(dir, f), { force: true });
      continue;
    }
    out.push({ f, t: Number(m[1]), pid: Number(m[2]), n: Number(m[3]) });
  }
  return out.sort((a, b) => a.t - b.t || a.pid - b.pid || a.n - b.n);
}

let ticketSeq = 0;
const openTickets = new Set();

async function localAcquire(label) {
  const dir = slotDir();
  fs.mkdirSync(dir, { recursive: true });
  const capacity = slotCapacity();
  const t0 = Date.now();
  const ticket = `emu-queue-${String(t0).padStart(15, '0')}-${process.pid}-${ticketSeq++}`;
  fs.writeFileSync(path.join(dir, ticket), label);
  const ticketFile = path.join(dir, ticket);
  openTickets.add(ticketFile);
  const dropTicket = () => {
    openTickets.delete(ticketFile);
    fs.rmSync(ticketFile, { force: true });
  };
  let announced = false;
  for (;;) {
    emuSlotHolders({ capacity }); // reclaim slots of dead processes
    const queue = tickets(dir);
    const first = queue.length === 0 || queue[0].f === ticket;
    for (let i = 0; first && i < capacity; i++) {
      const file = path.join(dir, `emu-${i}.lock`);
      try {
        fs.writeFileSync(file, JSON.stringify({ pid: process.pid, t: Date.now(), label }), { flag: 'wx' });
      } catch {
        continue; // taken
      }
      dropTicket();
      if (announced) logWait(`acquired emu slot ${i} after ${Math.round((Date.now() - t0) / 1000)} s (${label})`);
      const release = () => fs.rmSync(file, { force: true });
      return { release, waitedMs: Date.now() - t0 };
    }
    const holders = emuSlotHolders({ capacity });
    if (!announced) {
      const ahead = queue.findIndex((q) => q.f === ticket);
      logWait(`waiting for an emu slot (${holders.length}/${capacity} held${holders.length ? ` by ${holders.map((h) => h.label).join("; ")}` : ""}${ahead > 0 ? `, ${ahead} ahead in the queue` : ""}) for ${label}`);
      announced = true;
    }
    if (Date.now() - t0 > slotTimeout()) {
      dropTicket();
      logWait(`gave up after ${Math.round((Date.now() - t0) / 1000)} s (${label})`);
      throw new Error(`no emulator slot within ${Math.round(slotTimeout() / 1000)} s: held by ${holders.map((h) => `${h.label} (pid ${h.pid}, ${Math.round((Date.now() - h.t) / 1000)} s)`).join('; ')} (AOS_EMU_SLOTS=${capacity}; node tools/emu/emu-slot.mjs --status)`);
    }
    await new Promise((r) => setTimeout(r, 200 + Math.random() * 300));
  }
}

/**
 * The backend: tools/lib/slots.mjs when it exists and exports acquire(pool, { weight, label, timeoutMs }) returning a
 * release function or an object with release(); else the local lock files above (same files as the slot prototype).
 */
async function slotBackend() {
  if (state.backend) return state.backend;
  let backend = { name: 'local', acquire: localAcquire };
  if (fs.existsSync(SHARED) && process.env.AOS_EMU_SLOT_BACKEND === 'shared') {
    try {
      const lib = await import(pathToFileURL(SHARED).href);
      if (typeof lib.acquire === 'function') {
        backend = {
          name: 'tools/lib/slots.mjs',
          acquire: async (label) => {
            const t0 = Date.now();
            const h = await lib.acquire('emu', { weight: 1, label, timeoutMs: slotTimeout(), capacity: slotCapacity() });
            const release = typeof h === 'function' ? h : typeof h?.release === 'function' ? () => h.release() : null;
            if (!release) throw new Error('tools/lib/slots.mjs acquire() returned no release handle');
            return { release, waitedMs: Date.now() - t0 };
          },
        };
      }
    } catch (e) {
      console.error(`[emu-slot] tools/lib/slots.mjs not usable (${e.message}); using the local lock`);
    }
  }
  state.backend = backend;
  return backend;
}

/**
 * Takes the emu slot for one runner; resolves with { release(), waitedMs, shared }. release() is idempotent. Re-entrant
 * within a process (a second runner shares the held slot).
 */
export async function acquireEmuSlot({ label = path.basename(process.argv[1] || 'node') } = {}) {
  if (process.env.AOS_EMU_SLOT === 'off') return { release() {}, waitedMs: 0, shared: false, backend: 'off' };
  if (state.pending) await state.pending.catch(() => {});
  if (state.held > 0) {
    state.held++;
    return { release: once(releaseOne), waitedMs: 0, shared: true, backend: state.backend?.name };
  }
  const backend = await slotBackend();
  const p = backend.acquire(`${label} (pid ${process.pid})`);
  state.pending = p;
  try {
    const got = await p;
    state.release = got.release;
    state.held = 1;
    state.label = label;
    return { release: once(releaseOne), waitedMs: got.waitedMs, shared: false, backend: backend.name };
  } finally {
    state.pending = null;
  }
}

function releaseOne() {
  if (state.held <= 0) return;
  state.held--;
  if (state.held === 0 && state.release) {
    const r = state.release;
    state.release = null;
    try {
      r();
    } catch {
      /* the next waiter reclaims a stale slot anyway */
    }
  }
}

function once(fn) {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    fn();
  };
}

process.on('exit', () => {
  for (const f of openTickets) fs.rmSync(f, { force: true });
  // a crashed driver: free the slot at once rather than waiting for the next waiter's liveness check
  if (state.held > 0 && state.release) {
    try {
      state.release();
    } catch {
      /* ignore */
    }
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--status')) {
    const capacity = slotCapacity();
    const h = emuSlotHolders({ capacity });
    console.log(`emu: ${h.length}/${capacity} slots held${h.length ? '' : ' (idle)'}; lock dir ${slotDir()}; backend ${fs.existsSync(SHARED) ? 'tools/lib/slots.mjs if usable, else local' : 'local'}`);
    for (const x of h) console.log(`  slot ${x.slot}: pid ${x.pid}, ${Math.round((Date.now() - x.t) / 1000)} s, ${x.label}`);
  } else {
    console.log('usage: node tools/emu/emu-slot.mjs --status');
  }
}
