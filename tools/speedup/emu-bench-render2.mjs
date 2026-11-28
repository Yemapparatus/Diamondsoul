#!/usr/bin/env node
// tools/speedup/emu-bench-render2.mjs - throwaway: best-of-N renderer on / off timing from one savestate (noise from a
// concurrent workflow: alternate the modes and keep the fastest run of each). Needs the state from emu-bench-render.mjs.
//   node tools/speedup/emu-bench-render2.mjs --runner <exp.exe> --out <scratch dir>
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../emu/run.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const out = path.resolve(opt('--out', '.'));
const runner = opt('--runner');
const now = () => Number(process.hrtime.bigint()) / 1e6;
const emu = await AosEmu.start({ outDir: out, runner });
const t = { idle: { on: [], off: [] }, walk: { on: [], off: [] }, run1: { on: [], off: [] } };
try {
  for (let rep = 0; rep < 4; rep++) {
    for (const r of rep % 2 ? [0, 1] : [1, 0]) {
      const k = r ? 'on' : 'off';
      await emu.config('render', r);
      await emu.loadState('exp-ctl.state');
      let a = now();
      await emu.run(400);
      t.idle[k].push(now() - a);
      await emu.loadState('exp-ctl.state');
      await emu.keys('RIGHT');
      a = now();
      await emu.run(400);
      t.walk[k].push(now() - a);
      await emu.keys('none');
      await emu.loadState('exp-ctl.state');
      a = now();
      for (let i = 0; i < 100; i++) await emu.run(1);
      t.run1[k].push(now() - a);
    }
  }
} finally {
  await emu.close();
}
const best = (xs, n) => Math.round(n / (Math.min(...xs) / 1000));
const med = (xs, n) => Math.round(n / ([...xs].sort((x, y) => x - y)[xs.length >> 1] / 1000));
const res = {
  idle400: { bestFpsOn: best(t.idle.on, 400), bestFpsOff: best(t.idle.off, 400), medFpsOn: med(t.idle.on, 400), medFpsOff: med(t.idle.off, 400) },
  walk400: { bestFpsOn: best(t.walk.on, 400), bestFpsOff: best(t.walk.off, 400), medFpsOn: med(t.walk.on, 400), medFpsOff: med(t.walk.off, 400) },
  run1x100: { bestMsPerFrameOn: +(Math.min(...t.run1.on) / 100).toFixed(3), bestMsPerFrameOff: +(Math.min(...t.run1.off) / 100).toFixed(3) },
  raw: t,
};
fs.writeFileSync(path.join(out, 'emu-bench-render2.json'), JSON.stringify(res, null, 1));
console.log(JSON.stringify({ ...res, raw: undefined }, null, 1));
