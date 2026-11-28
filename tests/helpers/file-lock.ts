// A machine-wide counting lock over lock files, without a daemon (the format of tools/speedup/process-slot.mjs:
// <dir>/<pool>-<i>.lock holding {pid, t, label}). A slot whose owner process has died is reclaimed.
// <dir> = AOS_SLOT_DIR, else <os.tmpdir()>/aos-slots. Used by tests/setup/emu-lane.ts.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface LockHolder {
  slot: number;
  pid: number;
  t: number;
  label: string;
}

export function slotDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.AOS_SLOT_DIR || path.join(os.tmpdir(), 'aos-slots');
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Current holders of a pool (stale slots, whose owner died, are removed on the way). */
export function holders(pool: string, capacity: number, dir = slotDir()): LockHolder[] {
  const out: LockHolder[] = [];
  for (let i = 0; i < capacity; i++) {
    const f = path.join(dir, `${pool}-${i}.lock`);
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8')) as Omit<LockHolder, 'slot'>;
      if (typeof j.pid === 'number' && !alive(j.pid)) {
        fs.rmSync(f, { force: true });
        continue;
      }
      out.push({ slot: i, ...j });
    } catch {
      /* free, or being written */
    }
  }
  return out;
}

function tryTake(file: string, label: string): boolean {
  let fd: number;
  try {
    fd = fs.openSync(file, 'wx');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    // reclaim a slot whose owner died
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: number };
      if (typeof j.pid === 'number' && !alive(j.pid)) fs.rmSync(file, { force: true });
    } catch {
      /* being written by its owner: leave it */
    }
    return false;
  }
  try {
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, t: Date.now(), label }));
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

export interface AcquireOptions {
  pool: string;
  capacity: number;
  label: string;
  /** Give up after this long (ms); the error names the holders. */
  timeoutMs: number;
  /** Called once when the slot is not free at once, and then every minute while waiting. */
  onWait?: (h: LockHolder[], waitedMs: number) => void;
  dir?: string;
}

/** Waits for a free slot of the pool; resolves with its release function. */
export async function acquireSlot(o: AcquireOptions): Promise<() => void> {
  const dir = o.dir ?? slotDir();
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  let lastReport = -Infinity;
  for (;;) {
    for (let i = 0; i < o.capacity; i++) {
      const file = path.join(dir, `${o.pool}-${i}.lock`);
      if (tryTake(file, o.label)) {
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          process.off('exit', release);
          try {
            const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: number };
            if (j.pid === process.pid) fs.rmSync(file, { force: true });
          } catch {
            /* already gone */
          }
        };
        process.on('exit', release);
        return release;
      }
    }
    const waited = Date.now() - t0;
    if (waited > o.timeoutMs) {
      const h = holders(o.pool, o.capacity, dir);
      throw new Error(`slot pool "${o.pool}" still busy after ${Math.round(waited / 1000)} s: ${h.map((x) => `pid ${x.pid} (${x.label})`).join(', ') || 'holder unknown'}`);
    }
    if (o.onWait && waited - lastReport >= 60_000) {
      lastReport = waited;
      o.onWait(holders(o.pool, o.capacity, dir), waited);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}
