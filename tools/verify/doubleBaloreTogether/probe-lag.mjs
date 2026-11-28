#!/usr/bin/env node
// tools/verify/doubleBaloreTogether/probe-lag.mjs - VERIFIER probe: lag frames (game frame counter 0x02000000 vs
// emulated VBlanks) with both Balores in phase 2 for N frames (HP pinned), Soma swinging at them.
//   node probe-lag.mjs --rom <gba> --state <s0> --out <dir> [--frames 3000] [--hp 1900]
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { roomEntities, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
const A = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) A[process.argv[i].slice(2)] = process.argv[++i];
const emu = await AosEmu.start({ rom: path.resolve(A.rom), outDir: path.resolve(A.out) });
await emu.loadState(path.resolve(A.state));
await toughen(emu);
const hp = Number(A.hp ?? 1900);
for (const e of (await roomEntities(emu)).filter((x) => x.update === 0x080b5dc1)) await emu.write(e.addr + 0x34, 16, hp);
const N = Number(A.frames ?? 3000);
const c0 = await emu.read(0x02000000, 32);
let worst = 0;
let lagged = 0;
for (let f = 0; f < N; f += 60) {
  const a = await emu.read(0x02000000, 32);
  for (const e of (await roomEntities(emu)).filter((x) => x.update === 0x080b5dc1)) if (e.hp < 300) await emu.write(e.addr + 0x34, 16, hp);
  await toughen(emu);
  await emu.keys(f % 120 < 60 ? 'B' : 'A+B');
  await emu.run(60);
  const b = await emu.read(0x02000000, 32);
  const lag = 60 - (b - a);
  lagged += lag;
  worst = Math.max(worst, lag);
}
const c1 = await emu.read(0x02000000, 32);
console.log(JSON.stringify({ rom: path.basename(A.rom), frames: N, gameFrames: c1 - c0, lagFrames: lagged, worstPer60: worst }));
await emu.close();
