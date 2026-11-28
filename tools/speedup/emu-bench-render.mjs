#!/usr/bin/env node
// tools/speedup/emu-bench-render.mjs - throwaway: renderer-off speed and fidelity with the EXPERIMENTAL runner built by
// make-exp-runner.mjs (scratchpad only). One runner process; clean ROM ($AOS_ROM).
//   node tools/speedup/emu-bench-render.mjs --runner <exp.exe> --out <scratch dir>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu, AOS } from '../emu/run.mjs';
import { newGameToControl } from '../emu/scripts/aos-flow.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const out = path.resolve(opt('--out', '.'));
const runner = path.resolve(opt('--runner'));
const now = () => Number(process.hrtime.bigint()) / 1e6;
const sha = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex').slice(0, 16);
const res = { runner, steps: {} };
const timed = async (fn) => {
  const t = now();
  await fn();
  return now() - t;
};
const fps = (n, ms) => Math.round(n / (ms / 1000));

const emu = await AosEmu.start({ outDir: out, runner });
try {
  // 1. boot frames (deterministic): render on vs off
  const bootOn = await timed(() => emu.run(1400));
  await emu.reset();
  await emu.config('render', 0);
  const bootOff = await timed(() => emu.run(1400));
  res.steps.boot1400 = { fpsOn: fps(1400, bootOn), fpsOff: fps(1400, bootOff) };
  await emu.reset();

  // 2. new game to control with the renderer off
  let flow;
  const ngMs = await timed(async () => { flow = await newGameToControl(emu); });
  res.steps.newGameRenderOff = { ms: Math.round(ngMs), controlFrame: flow.controlFrame, fps: fps(flow.controlFrame, ngMs) };
  await emu.saveState('exp-ctl.state');

  // 3. in-game idle and walking, on vs off (alternating twice to see the noise)
  const idle = { on: [], off: [] };
  const walk = { on: [], off: [] };
  for (let rep = 0; rep < 2; rep++) {
    for (const r of [1, 0]) {
      await emu.config('render', r);
      await emu.loadState('exp-ctl.state');
      idle[r ? 'on' : 'off'].push(fps(900, await timed(() => emu.run(900))));
      await emu.loadState('exp-ctl.state');
      walk[r ? 'on' : 'off'].push(fps(600, await timed(async () => {
        await emu.keys('RIGHT');
        await emu.run(300);
        await emu.keys('LEFT');
        await emu.run(300);
        await emu.keys('none');
      })));
    }
  }
  res.steps.inGameIdle900 = idle;
  res.steps.inGameWalk600 = walk;

  // 4. fidelity: the same 600-frame input from the same state, renderer on vs off; then one rendered frame + screenshot
  const regions = { ewram: [0x02000000, 0x40000], iwram: [0x03000000, 0x8000], io: [0x04000000, 0x400], pal: [0x05000000, 0x400], vram: [0x06000000, 0x18000], oam: [0x07000000, 0x400] };
  const fid = {};
  for (const r of [1, 0]) {
    const tag = r ? 'on' : 'off';
    await emu.config('render', r);
    await emu.loadState('exp-ctl.state');
    await emu.keys('RIGHT');
    await emu.run(200);
    await emu.keys('A+LEFT');
    await emu.run(30);
    await emu.keys('LEFT');
    await emu.run(370);
    await emu.keys('none');
    const h = {};
    for (const [k, [a, n]] of Object.entries(regions)) {
      await emu.dump(a, n, `fid-${tag}-${k}.bin`);
      h[k] = sha(emu.out(`fid-${tag}-${k}.bin`));
    }
    h.frameCounter = await emu.read(AOS.frameCounter, 32);
    await emu.config('render', 1);
    await emu.run(1);
    await emu.screenshot(`fid-${tag}.png`);
    h.png = sha(emu.out(`fid-${tag}.png`));
    fid[tag] = h;
  }
  fid.identical = Object.keys(fid.on).every((k) => fid.on[k] === fid.off[k]);
  res.steps.fidelity = fid;

  // 5. readbytes (one snprintf per byte) vs readhex (lookup table)
  const rb = {};
  for (const [len, n] of [[0x2e * 0x84, 150], [0xd0 * 0x84, 40]]) {
    const a = (await timed(async () => { for (let i = 0; i < n; i++) await emu.readBytes(0x020012d0, len); })) / n;
    const b = (await timed(async () => { for (let i = 0; i < n; i++) Buffer.from((await emu.cmd(`readhex 0x020012D0 ${len}`)).hex, 'hex'); })) / n;
    rb[len] = { readbytesMs: +a.toFixed(3), readhexMs: +b.toFixed(3) };
  }
  res.steps.readBytesVsHex = rb;
} finally {
  const rep = await emu.close();
  res.runnerReport = { frames: rep?.frames, seconds: rep?.seconds, result: rep?.result };
}
fs.writeFileSync(path.join(out, 'emu-bench-render.json'), JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
