// How long each test file took the last time it ran, measured by tests/setup/emu-lane.ts from before the file's first
// hook to after its last one, WITHOUT any wait for the emulator lane. tests/setup/lane-sequencer.ts plans the file
// order with it. vitest's own results cache is no substitute: it counts the lane wait as part of the file, and a run
// over a few files rewrites it without the others.
//
// One small JSON file per test file in <cache root>/vitest-file-times/ (cache root: tools/lib/cache-root.mjs; outside
// the project). Nothing ROM-derived. Delete the folder to forget.

import fs from 'node:fs';
import path from 'node:path';
import { cacheRoot } from '../../tools/lib/cache-root.mjs';

export function fileTimesDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(cacheRoot(env), 'vitest-file-times');
}

export function recordFileTime(fileName: string, ms: number, dir = fileTimesDir()): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${fileName}.json`), JSON.stringify({ ms: Math.round(ms), t: Date.now() }));
  } catch {
    /* planning aid only */
  }
}

/** The recorded time in ms, or undefined. */
export function fileTime(fileName: string, dir = fileTimesDir()): number | undefined {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, `${fileName}.json`), 'utf8')) as { ms?: number };
    return typeof j.ms === 'number' && j.ms >= 0 ? j.ms : undefined;
  } catch {
    return undefined;
  }
}
