#!/usr/bin/env node
// tools/verify/doubleBaloreTogether/probe-window.mjs - VERIFIER probe: how long a Balore stays in phase 1 (state 2)
// after his HP drops to 1999 or less (gym Up = 50 HP for every Balore), sampled from several moments of a fight.
//   node probe-window.mjs --rom <gba> --state <s0> --out <dir>
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { roomEntities, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
const A = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) A[process.argv[i].slice(2)] = process.argv[++i];
const emu = await AosEmu.start({ rom: path.resolve(A.rom), outDir: path.resolve(A.out) });
const BODY = 0x080b5dc1;
const bodies = async () => (await roomEntities(emu)).filter((e) => e.update === BODY);
const out = [];
for (const lead of [0, 37, 81, 133, 190, 251, 317, 400]) {
  await emu.loadState(path.resolve(A.state));
  await toughen(emu);
  await emu.run(2 + lead);
  await emu.mailbox({ cmd: 'bossHp', arg1: 0, waitFrames: 30 });
  const t = {};
  for (let f = 0; f < 600; f++) {
    for (const b of await bodies()) { const k = b.uid === 0x3c ? 'C' : 'O'; if (b.state === 3 && t[k] == null) t[k] = f; }
    if (t.C != null && t.O != null) break;
    await emu.run(1);
  }
  out.push({ lead, framesInPhase1AfterUp: t });
  console.log(JSON.stringify({ lead, framesInPhase1AfterUp: t }));
}
await emu.close();
