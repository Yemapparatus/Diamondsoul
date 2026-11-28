#!/usr/bin/env node
// Prototype for docs/speedup/process.md (proposal Q3): a machine-wide counting semaphore for test work, so parallel
// agents queue instead of thrashing 4 logical CPUs / 8 GB. Not wired into anything; nothing in the project uses it.
//
//   node tools/speedup/process-slot.mjs [--pool cpu] [--weight 2] [--capacity 3] [--label text] -- <command> [args...]
//   node tools/speedup/process-slot.mjs --status [--pool cpu]
//
// Holds `weight` of the pool's `capacity` slots while <command> runs, then releases them (also on Ctrl+C / crash:
// a slot whose owner PID is gone is reclaimed). Slots are files <dir>/<pool>-<i>.lock created with O_EXCL, so it
// works across vitest, Node scripts and agents without a daemon. <dir> = $AOS_SLOT_DIR or <os.tmpdir()>/aos-slots.
// Suggested pools (process.md section 4.3): cpu capacity 3 (full vitest run = 2, ROM build or tsc = 1),
// emu capacity 1 today, 2 once the emulator notes' #6 is adopted, mem: qol.test.ts / qol-fuse.test.ts weight 1 of 1
// until the QoL oracle harness stops retaining outputs (suite notes P1).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const dd = argv.indexOf('--');
const own = dd >= 0 ? argv.slice(0, dd) : argv;
const cmd = dd >= 0 ? argv.slice(dd + 1) : [];
const opt = (k, d) => (own.includes(k) ? own[own.indexOf(k) + 1] : d);
const pool = opt('--pool', 'cpu');
const weight = Number(opt('--weight', '1'));
const capacity = Number(opt('--capacity', process.env.AOS_SLOT_CAPACITY ?? '3'));
const label = opt('--label', cmd.join(' ').slice(0, 120));
const dir = process.env.AOS_SLOT_DIR || path.join(os.tmpdir(), 'aos-slots');
fs.mkdirSync(dir, { recursive: true });

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
const slotFile = (i) => path.join(dir, `${pool}-${i}.lock`);
const holders = () => {
  const out = [];
  for (let i = 0; i < capacity; i++) {
    try {
      const j = JSON.parse(fs.readFileSync(slotFile(i), 'utf8'));
      if (!alive(j.pid)) {
        fs.rmSync(slotFile(i), { force: true }); // stale: owner died without releasing
        continue;
      }
      out.push({ slot: i, ...j });
    } catch {
      /* free or being written */
    }
  }
  return out;
};

if (own.includes('--status')) {
  const h = holders();
  console.log(`${pool}: ${h.length}/${capacity} slots held${h.length ? '' : ' (idle)'}`);
  for (const x of h) console.log(`  slot ${x.slot}: pid ${x.pid}, ${Math.round((Date.now() - x.t) / 1000)} s, ${x.label}`);
  process.exit(0);
}
if (!cmd.length) {
  console.error('usage: process-slot.mjs [--pool cpu] [--weight N] [--capacity N] -- <command> [args...]');
  process.exit(2);
}
if (weight > capacity) throw new Error(`weight ${weight} > capacity ${capacity}`);

const mine = [];
const release = () => {
  for (const i of mine.splice(0)) fs.rmSync(slotFile(i), { force: true });
};
const tryAcquire = () => {
  holders(); // reclaim stale slots
  for (let i = 0; i < capacity && mine.length < weight; i++) {
    try {
      fs.writeFileSync(slotFile(i), JSON.stringify({ pid: process.pid, t: Date.now(), label }), { flag: 'wx' });
      mine.push(i);
    } catch {
      /* taken */
    }
  }
  if (mine.length === weight) return true;
  release(); // all or nothing, so two heavy runs cannot each hold half
  return false;
};

const t0 = Date.now();
let announced = false;
while (!tryAcquire()) {
  if (!announced) {
    console.error(`[slot] waiting for ${weight} ${pool} slot(s) of ${capacity}; held by: ${holders().map((h) => `${h.label} (pid ${h.pid})`).join('; ')}`);
    announced = true;
  }
  await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1000));
}
if (announced) console.error(`[slot] acquired after ${Math.round((Date.now() - t0) / 1000)} s`);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { release(); process.exit(130); });
process.on('exit', release);
// On Windows npx/npm are .cmd files, which Node only starts through the shell; quote every argument so cmd.exe
// leaves characters such as > & | alone.
const win = process.platform === 'win32';
const q = (a) => (/^[\w./:=@,+-]+$/.test(a) ? a : `"${a.replace(/"/g, '""')}"`);
const child = win ? spawn([cmd[0], ...cmd.slice(1)].map(q).join(' '), { stdio: 'inherit', shell: true }) : spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' });
child.on('exit', (code, sig) => {
  release();
  process.exit(code ?? (sig ? 1 : 0));
});
