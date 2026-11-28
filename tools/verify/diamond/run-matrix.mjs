#!/usr/bin/env node
// tools/verify/diamond/run-matrix.mjs - VERIFIER: runs emu-skeptic.mjs jobs in parallel (one runner process each).
//   node tools/verify/diamond/run-matrix.mjs --roms <dir> --out <dir> --plan <phase1|phase2|...> [--jobs 3]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const a = { jobs: '3' };
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[++i];
const roms = path.resolve(a.roms);
const out = path.resolve(a.out);
fs.mkdirSync(out, { recursive: true });

const ALL = 'creakingSkull,manticore,greatArmor,bigGolem,headhunter,julius,death,legion,balore,graham,chaos,chaosCore';
const PLANS = {
  phase1: [
    ...['soak-random', 'kill', 'pause', 'death', 'softreset', 'transit', 'soak-idle'].flatMap((sc) => ['v-all', 'cs-soft-all'].map((r) => ({ rom: r, sc, targets: ALL }))),
    ...['soak-random', 'kill', 'death'].flatMap((sc) => ['area-all-4242', 'area-all-9001', 'area-all-31337'].map((r) => ({ rom: r, sc, targets: ALL }))),
    { rom: 'v-all', sc: 'roam', frames: 6000 },
    { rom: 'cs-soft-all', sc: 'roam', frames: 6000 },
  ],
  phase3: [
    ...['soak-random', 'kill', 'death', 'pause'].flatMap((sc) => ['v-variants1', 'v-variants2', 'cs-variants1', 'expert-all'].map((r) => ({ rom: r, sc, targets: ALL }))),
    { rom: 'cs-soft-all', sc: 'chain' }, { rom: 'area-all-4242', sc: 'chain' }, { rom: 'expert-all', sc: 'chain' }, { rom: 'cs-variants1', sc: 'chain' },
    { rom: 'cs-soft-all', sc: 'rekill', targets: 'creakingSkull,manticore,greatArmor,bigGolem,death,legion,balore' },
  ],
  phase2: [
    { rom: 'v-chaosDvd', targets: 'chaos,chaosCore' },
    { rom: 'v-chaosDesperation', targets: 'chaosCore' },
    { rom: 'v-enemySpeed', targets: ALL },
    { rom: 'v-roomEffects', targets: ALL },
    { rom: 'v-swarms', targets: 'creakingSkull,manticore' },
    { rom: 'v-greatArmor', targets: 'greatArmor' },
    { rom: 'v-bigGolem', targets: 'bigGolem' },
    { rom: 'v-doubleHeadhunter', targets: 'headhunter' },
    { rom: 'v-deathSickles', targets: 'death' },
    { rom: 'v-legion', targets: 'legion' },
    { rom: 'v-balore', targets: 'balore' },
    { rom: 'v-grahamSpeed', targets: 'graham' },
    { rom: 'v-juliusTwin', targets: 'julius' },
    { rom: 'v-weaponPerKill', targets: 'creakingSkull,manticore,julius,death,graham,headhunter' },
    { rom: 'v-gym', targets: ALL },
  ].flatMap((j) => ['soak-random', 'kill', 'death', 'pause'].map((sc) => ({ ...j, sc }))),
};
const plan = (a.plan || 'phase1').split(',').flatMap((p) => PLANS[p] ?? []);
const only = a.only ? new Set(a.only.split(',')) : null;
const queue = plan.filter((j) => !only || only.has(j.rom));
let running = 0;
let idx = 0;
const t0 = Date.now();
await new Promise((resolve) => {
  const next = () => {
    while (running < Number(a.jobs) && idx < queue.length) {
      const j = queue[idx++];
      const dir = path.join(out, j.rom);
      fs.mkdirSync(dir, { recursive: true });
      const args = [path.join(HERE, 'emu-skeptic.mjs'), '--rom', path.join(roms, `${j.rom}.gba`), '--out', dir, '--scenarios', j.sc, '--frames', String(j.frames ?? 3600), '--jsonl', path.join(dir, `${j.sc}.jsonl`)];
      if (j.targets) args.push('--targets', j.targets);
      running++;
      const log = fs.openSync(path.join(dir, `${j.sc}.log`), 'a');
      const c = spawn(process.execPath, args, { stdio: ['ignore', log, log], windowsHide: true });
      const ts = Date.now();
      c.on('exit', (code) => {
        running--;
        console.log(`${new Date().toISOString().slice(11, 19)} done ${j.rom} ${j.sc} code=${code} ${Math.round((Date.now() - ts) / 1000)}s (${idx}/${queue.length})`);
        if (idx >= queue.length && running === 0) resolve();
        else next();
      });
    }
  };
  next();
});
console.log(`all done in ${Math.round((Date.now() - t0) / 1000)} s`);
