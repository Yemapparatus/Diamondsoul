// vitest setup file (vite.config.ts test.setupFiles): one lane for the emulator test files, so a one-pass run with
// several workers runs them one at a time, as the old second pass with one worker did, while the other files use the
// remaining workers (docs/speedup/PLAN.md rank 2).
//
// An emulator test file is one that names the headless runner (aos-runner, or DEFAULT_RUNNER of tools/tool-paths.mjs,
// the runner's path on every platform since 2026-10-25). Such a file holds one slot of the
// machine-wide pool "emu-file" (capacity AOS_EMU_SLOTS, default 1) from before its first hook until after its last
// one, through the shared slot library tools/lib/slots.mjs (first come, first served; lock files in AOS_SLOT_DIR or
// %TEMP%\aos-slots; `node tools/lib/slots.mjs --status` lists the holders). Without that library the lane falls back
// to tests/helpers/file-lock.ts (same lock-file format). Every other file runs free.
//
// Each runner process also takes the machine-wide `emu` slot itself (tools/emu/run.mjs, tools/emu/emu-slot.mjs). The
// lane keeps two emulator files from interleaving their runners, so no test waits for another file's scenarios (the
// runner slot gives up after AOS_EMU_SLOT_TIMEOUT, 480 s). The two pools are separate, so a file holding the lane
// never waits for itself. AOS_EMU_LANE=off turns the lane off (the runner slot alone then keeps the limit).
//
// For every file it also records how long the file itself took, without the lane wait (tests/helpers/file-times.ts),
// for the file order of tests/setup/lane-sequencer.ts.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll } from 'vitest';
import { acquireSlot } from '../helpers/file-lock';
import { recordFileTime } from '../helpers/file-times';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SLOTS = path.join(ROOT, 'tools', 'lib', 'slots.mjs');
const WAIT_MS = Math.max(60, Number(process.env.AOS_EMU_LANE_WAIT_S) || 3600) * 1000;

interface SlotsLib {
  acquire(pool: string, opts: Record<string, unknown>): Promise<{ release(): void }>;
}
interface WaitInfo {
  waitedMs: number;
  holders: Array<{ pid?: number | null; label?: string }>;
  ahead?: number;
}

function isEmulatorFile(file: string | undefined): boolean {
  if (!file) return false;
  try {
    return /aos-runner|DEFAULT_RUNNER/.test(fs.readFileSync(file, 'utf8'));
  } catch {
    return false;
  }
}

async function takeLane(name: string): Promise<() => void> {
  const capacity = Math.max(1, Number(process.env.AOS_EMU_SLOTS) || 1);
  const label = `vitest ${name}`;
  const onWait = (i: WaitInfo) =>
    console.log(
      `[emu-lane] ${name} waiting ${Math.round(i.waitedMs / 1000)} s for the emulator lane, held by ${i.holders.map((h) => `pid ${h.pid} (${h.label})`).join(', ') || '?'}${i.ahead ? `, ${i.ahead} ahead` : ''}`,
    );
  if (fs.existsSync(SLOTS)) {
    let lib: SlotsLib | null = null;
    try {
      lib = (await import(/* @vite-ignore */ pathToFileURL(SLOTS).href)) as SlotsLib;
    } catch (e) {
      console.log(`[emu-lane] tools/lib/slots.mjs not usable (${(e as Error).message}); using tests/helpers/file-lock.ts`);
    }
    if (lib && typeof lib.acquire === 'function') {
      const h = await lib.acquire('emu-file', { capacity, label, timeoutMs: WAIT_MS, onWait });
      return () => h.release();
    }
  }
  return acquireSlot({ pool: 'emu-file', capacity, label, timeoutMs: WAIT_MS, onWait: (holders, waitedMs) => onWait({ waitedMs, holders }) });
}

let release: (() => void) | null = null;
let name: string | null = null;
let started = 0;

beforeAll(async (suite) => {
  const file = (suite as { filepath?: string }).filepath ?? (suite as { file?: { filepath?: string } }).file?.filepath;
  name = file ? path.basename(file) : null;
  if ((process.env.AOS_EMU_LANE ?? '').toLowerCase() !== 'off' && isEmulatorFile(file)) {
    const t0 = Date.now();
    release = await takeLane(name!);
    const waited = Date.now() - t0;
    if (waited > 1000) console.log(`[emu-lane] ${name} got the emulator lane after ${Math.round(waited / 1000)} s`);
  }
  started = Date.now();
}, WAIT_MS + 60_000);

afterAll(() => {
  if (name && started) recordFileTime(name, Date.now() - started);
  release?.();
  release = null;
});
