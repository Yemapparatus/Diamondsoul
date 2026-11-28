// vitest file order for the one-pass run (vite.config.ts test.sequence.sequencer; docs/speedup/PLAN.md rank 2).
//
// vitest's own order is failed files first, then the longest first (from its results cache). With the emulator lane
// (tests/setup/emu-lane.ts: one emulator file at a time) that order often hands two emulator files to two workers at
// once, and one worker then idles until the other's file ends (measured: 43 min of lane waits in one 47-min run).
// This sequencer keeps failed-first and longest-first inside each group (emulator files, other files) and
// interleaves the groups by simulating the run: whenever the simulated lane is free, a free worker takes the next
// emulator file, otherwise the next other file. The durations are each file's own last time (tests/helpers/
// file-times.ts, recorded by emu-lane.ts without the lane wait), else vitest's cached duration, else 30 s. Only the
// ORDER changes: the same files and tests run, each in its own process as before. Real durations differ from the
// recorded ones, so an occasional short wait for the lane remains. AOS_EMU_LANE=off or one worker: vitest's order.
//
// No import from vitest on purpose: vite.config.ts is also loaded by the dev server and the build.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileTime } from '../helpers/file-times';

interface Spec {
  project: { name?: string };
  moduleId: string;
}
interface FileResults {
  duration?: number;
  failed?: boolean;
}
interface Ctx {
  config: {
    root: string;
    maxWorkers?: number | string;
    poolOptions?: { forks?: { maxForks?: number | string } };
    shard?: { index: number; count: number };
  };
  cache: {
    getFileTestResults(key: string): FileResults | undefined;
    getFileStats(key: string): { size: number } | undefined;
  };
}

/** Unknown duration (a new file): assumed this long, in ms. */
const UNKNOWN_MS = 30_000;

export function isEmulatorTestFile(file: string): boolean {
  try {
    return /aos-runner|DEFAULT_RUNNER/.test(fs.readFileSync(file, 'utf8')); // the runner, or its path from tools/tool-paths.mjs
  } catch {
    return false;
  }
}

/**
 * The interleaving on its own (exported for tests): `durations` in ms, `emu` marks the emulator files, `workers` the
 * lanes. Returns the indices in dispatch order.
 */
export function laneOrder(durations: number[], emu: boolean[], workers: number): number[] {
  const E: number[] = [];
  const N: number[] = [];
  durations.forEach((_, i) => (emu[i] ? E : N).push(i));
  const free = new Array<number>(Math.max(1, workers)).fill(0);
  let laneFreeAt = 0;
  const order: number[] = [];
  while (E.length || N.length) {
    let w = 0;
    for (let i = 1; i < free.length; i++) if (free[i]! < free[w]!) w = i;
    const t = free[w]!;
    let pick: number;
    if (E.length && (laneFreeAt <= t || !N.length)) pick = E.shift()!;
    else pick = N.shift()!;
    const start = emu[pick] ? Math.max(t, laneFreeAt) : t;
    const end = start + durations[pick]!;
    if (emu[pick]) laneFreeAt = end;
    free[w] = end;
    order.push(pick);
  }
  return order;
}

export default class LaneSequencer {
  ctx: Ctx;
  constructor(ctx: Ctx) {
    this.ctx = ctx;
  }

  /** The results-cache key, as BaseSequencer builds it: "<project name>:<root-relative path with forward slashes>". */
  private key(spec: Spec): string {
    return `${spec.project.name ?? ''}:${path.relative(this.ctx.config.root, spec.moduleId).replace(/\\/g, '/')}`;
  }

  /** vitest's BaseSequencer.shard: stable hash of the path, then a contiguous slice. */
  async shard(files: Spec[]): Promise<Spec[]> {
    const { index, count } = this.ctx.config.shard!;
    const size = Math.ceil(files.length / count);
    const root = this.ctx.config.root.replace(/\\/g, '/');
    return files
      .map((spec) => ({ spec, hash: crypto.createHash('sha1').update(path.resolve(root, spec.moduleId).replace(/\\/g, '/').slice(root.length)).digest('hex') }))
      .sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0))
      .slice(size * (index - 1), size * index)
      .map((x) => x.spec);
  }

  /** vitest's BaseSequencer.sort: failed first, then longest first (from vitest's results cache). */
  private vitestOrder(files: Spec[]): Spec[] {
    const cache = this.ctx.cache;
    return [...files].sort((a, b) => {
      const ka = this.key(a);
      const kb = this.key(b);
      const ra = cache.getFileTestResults(ka);
      const rb = cache.getFileTestResults(kb);
      if (!ra || !rb) {
        const sa = cache.getFileStats(ka);
        const sb = cache.getFileStats(kb);
        if (!sa || !sb) return !sa && sb ? -1 : !sb && sa ? 1 : 0;
        return sb.size - sa.size;
      }
      if (ra.failed && !rb.failed) return -1;
      if (!ra.failed && rb.failed) return 1;
      return (rb.duration ?? 0) - (ra.duration ?? 0);
    });
  }

  async sort(files: Spec[]): Promise<Spec[]> {
    const c = this.ctx.config;
    const workers = Number(c.poolOptions?.forks?.maxForks ?? c.maxWorkers ?? 1) || 1;
    if (workers < 2 || (process.env.AOS_EMU_LANE ?? '').toLowerCase() === 'off') return this.vitestOrder(files);
    const cache = this.ctx.cache;
    // each file's own last time (emu-lane.ts records it, without the lane wait), else vitest's cache, else a guess
    const ms = new Map(files.map((s) => [s, fileTime(path.basename(s.moduleId)) ?? cache.getFileTestResults(this.key(s))?.duration ?? UNKNOWN_MS]));
    const failed = (s: Spec) => (cache.getFileTestResults(this.key(s))?.failed ? 1 : 0);
    const sorted = [...files].sort((a, b) => failed(b) - failed(a) || ms.get(b)! - ms.get(a)!);
    const emu = sorted.map((s) => isEmulatorTestFile(s.moduleId));
    if (!emu.some(Boolean)) return sorted;
    return laneOrder(sorted.map((s) => ms.get(s)!), emu, workers).map((i) => sorted[i]!);
  }
}
