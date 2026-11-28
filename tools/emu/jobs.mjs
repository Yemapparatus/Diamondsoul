// tools/emu/jobs.mjs - a small process pool for the emulator matrices' --jobs N (docs/speedup/PLAN.md rank 8): every
// job is a separate `node <script> ...` process, so each runs its own aos-runner and takes its own emu slot
// (emu-slot.mjs; AOS_EMU_SLOTS sets how many run at once machine-wide). A job's stdout and stderr go to its own log
// file; its result is the JSON file it was told to write. Results come back in job order.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * jobs: [{ id, script, args, result }] (result: the JSON file the job writes). Resolves with
 * [{ id, code, result (parsed or null), log, seconds }] in job order. onDone(job outcome) is called as each finishes.
 */
export async function runJobs(jobs, { concurrency = 1, logDir, onDone = null, env = process.env } = {}) {
  fs.mkdirSync(logDir, { recursive: true });
  const out = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      const j = jobs[i];
      const log = path.join(logDir, `${String(j.id).replace(/[^\w.-]+/g, '_')}.log`);
      const fd = fs.openSync(log, 'w');
      const t0 = Date.now();
      const code = await new Promise((resolve) => {
        const child = spawn(process.execPath, [j.script, ...j.args], { stdio: ['ignore', fd, fd], windowsHide: true, env });
        child.on('error', () => resolve(1));
        child.on('exit', (c) => resolve(c ?? 1));
      });
      fs.closeSync(fd);
      let result = null;
      try {
        result = JSON.parse(fs.readFileSync(j.result, 'utf8'));
      } catch {
        result = null;
      }
      out[i] = { id: j.id, code, result, log, seconds: Math.round((Date.now() - t0) / 1000) };
      if (onDone) onDone(out[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, jobs.length)) }, worker));
  return out;
}

/** --jobs N from argv-style options (default 1). */
export function jobsOption(v) {
  const n = Number(v ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > 8) throw new Error(`--jobs must be 1-8 (got ${v})`);
  return n;
}
