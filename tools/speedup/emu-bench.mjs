#!/usr/bin/env node
// tools/speedup/emu-bench.mjs - throwaway micro-benchmark of the headless mGBA harness (tools/emu), for
// docs/speedup/emu.md. Read-only use of tools/emu/run.mjs and aos-flow.mjs; one runner at a time; clean ROM ($AOS_ROM).
//   node tools/speedup/emu-bench.mjs --out <scratch dir> [--json <file>]
// Measures: process start + ROM load, raw fps (one `run N` command), boot-to-control cost and its round trips,
// per-command IPC latency (run 1, read, status, readbytes of several sizes), screenshot, savestate / loadstate.
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu, AOS } from '../emu/run.mjs';
import { newGameToControl } from '../emu/scripts/aos-flow.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const out = path.resolve(opt('--out', '.'));
fs.mkdirSync(out, { recursive: true });
const now = () => Number(process.hrtime.bigint()) / 1e6;
const res = { cpuNote: 'timings skewed by a concurrent workflow on the same 2-core / 4-thread i5-7200U', steps: {} };

function meter(emu) {
  // counts round trips and stdout bytes
  const m = { cmds: 0, bytes: 0 };
  const orig = emu.cmd.bind(emu);
  emu.cmd = async (line, o) => {
    m.cmds++;
    return orig(line, o);
  };
  emu.child.stdout.on('data', (c) => { m.bytes += Buffer.byteLength(c); });
  return m;
}

async function loop(n, fn) {
  const t = now();
  for (let i = 0; i < n; i++) await fn(i);
  return (now() - t) / n;
}

// A: process start + ROM load (ready line), then quit
{
  const times = [];
  for (let i = 0; i < 3; i++) {
    const t = now();
    const emu = await AosEmu.start({ outDir: out });
    const ready = now() - t;
    const t2 = now();
    await emu.close();
    times.push({ readyMs: +ready.toFixed(1), closeMs: +(now() - t2).toFixed(1) });
  }
  res.steps.startAndQuit = times;
}

const emu = await AosEmu.start({ outDir: out });
const m = meter(emu);
try {
  // B: raw fps over the boot (licence, logos, intro): a single command
  let t = now();
  let r = await emu.run(1400);
  res.steps.rawBoot1400 = { ms: +(now() - t).toFixed(0), fps: +(1400 / ((now() - t) / 1000)).toFixed(0) };
  await emu.reset();

  // C: boot to control with the condition-driven helpers (as every scenario does)
  const c0 = m.cmds;
  const b0 = m.bytes;
  t = now();
  const flow = await newGameToControl(emu);
  const ms = now() - t;
  res.steps.newGameToControl = { ms: +ms.toFixed(0), frames: flow.controlFrame, fps: +(flow.controlFrame / (ms / 1000)).toFixed(0), roundTrips: m.cmds - c0, stdoutKB: +((m.bytes - b0) / 1024).toFixed(0), titleFrame: flow.titleFrame, inGameFrame: flow.inGameFrame };

  // D: savestate / loadstate
  t = now();
  await emu.saveState('bench-ctl.state');
  res.steps.saveState = { ms: +(now() - t).toFixed(1), bytes: fs.statSync(emu.out('bench-ctl.state')).size };
  res.steps.loadStateMs = +(await loop(10, () => emu.loadState('bench-ctl.state'))).toFixed(2);

  // E: in-game raw fps, probes on / off (Soma idle in room 0:0)
  await emu.loadState('bench-ctl.state');
  t = now();
  await emu.run(1200);
  const rawOn = now() - t;
  await emu.config('aos', 0);
  await emu.loadState('bench-ctl.state');
  t = now();
  await emu.run(1200);
  const rawOff = now() - t;
  await emu.config('aos', 1);
  res.steps.inGameRaw1200 = { probesOnMs: +rawOn.toFixed(0), fpsOn: +(1200 / (rawOn / 1000)).toFixed(0), probesOffMs: +rawOff.toFixed(0), fpsOff: +(1200 / (rawOff / 1000)).toFixed(0) };

  // walking (scrolling) in-game: RIGHT/LEFT, single commands
  await emu.loadState('bench-ctl.state');
  await emu.keys('RIGHT');
  t = now();
  await emu.run(300);
  await emu.keys('LEFT');
  await emu.run(300);
  await emu.keys('none');
  res.steps.inGameWalk600 = { ms: +(now() - t).toFixed(0), fps: +(600 / ((now() - t) / 1000)).toFixed(0) };

  // F: per-frame stepping from Node (run 1 = one round trip + the status JSON block)
  await emu.loadState('bench-ctl.state');
  const perRun1 = await loop(600, () => emu.run(1));
  res.steps.run1PerFrameMs = +perRun1.toFixed(3);
  res.steps.rawPerFrameMs = +(rawOn / 1200).toFixed(3);

  // G: pure IPC: read (tiny reply), status (no frame), readbytes of the sizes the scripts use
  res.steps.readMs = +(await loop(1000, () => emu.read(AOS.frameCounter, 32))).toFixed(3);
  res.steps.statusMs = +(await loop(500, () => emu.status())).toFixed(3);
  res.steps.keysMs = +(await loop(500, (i) => emu.keys(i & 1 ? 'none' : 'RIGHT'))).toFixed(3);
  await emu.keys('none');
  const rb = {};
  for (const [len, n] of [[16, 500], [0x300, 300], [0x2e * 0x84, 200], [0xd0 * 0x84, 60], [0x10000, 20]]) {
    const ms2 = await loop(n, () => emu.readBytes(0x020012d0, len));
    rb[len] = { ms: +ms2.toFixed(3), usPerByte: +((ms2 * 1000) / len).toFixed(3) };
  }
  res.steps.readBytes = rb;

  // H: the comboStep pattern (keys + run 1 + readbytes 0x300 + readbytes 46 slots) per frame
  await emu.loadState('bench-ctl.state');
  res.steps.comboStepPerFrameMs = +(await loop(300, async (i) => {
    await emu.keys(i % 140 < 50 ? 'LEFT' : 'none');
    await emu.run(1);
    await emu.readBytes(0x0203f000, 0x300);
    await emu.readBytes(0x020012d0, 0x2e * 0x84);
  })).toFixed(3);

  // I: screenshots (stored-deflate PNG, ~115 KB)
  res.steps.screenshotMs = +(await loop(15, (i) => emu.screenshot(`bench-shot-${i % 3}.png`))).toFixed(2);
  res.steps.screenshotBytes = fs.statSync(emu.out('bench-shot-0.png')).size;

  // J: until (in-process condition wait) vs a Node polling loop of run(1)+read: wait 300 frames for the game frame counter
  await emu.loadState('bench-ctl.state');
  const fc0 = await emu.read(AOS.frameCounter, 32);
  t = now();
  await emu.until(AOS.frameCounter, 32, '>=', fc0 + 300, 1000);
  const untilMs = now() - t;
  await emu.loadState('bench-ctl.state');
  t = now();
  for (let i = 0; i < 1000; i++) {
    await emu.run(1);
    if ((await emu.read(AOS.frameCounter, 32)) >= fc0 + 300) break;
  }
  res.steps.wait300 = { untilMs: +untilMs.toFixed(0), nodePollMs: +(now() - t).toFixed(0) };
} finally {
  const rep = await emu.close();
  res.runnerReport = { frames: rep?.frames, seconds: rep?.seconds, fps: rep?.fps, result: rep?.result };
  res.totals = { roundTrips: m.cmds, stdoutMB: +(m.bytes / 1048576).toFixed(2) };
}
const json = opt('--json', path.join(out, 'emu-bench.json'));
fs.writeFileSync(json, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
