#!/usr/bin/env node
// tools/verify/dbt2/calib.mjs - verifier side probe: Balore's phase-2 attack entities next to the OAM entries drawn in
// the same frame (to calibrate which OAM entries a floor flame / eye beam / flare uses), with screenshots.
//   node tools/verify/dbt2/calib.mjs --rom <x.gba> --state <s0.state> --out <dir> [--samples 3]
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { parseArgs } from '../../emu/scripts/juliusTwin-lib.mjs';
import { census, oamScan } from './lib.mjs';

const a = parseArgs(process.argv.slice(2));
const emu = await AosEmu.start({ rom: path.resolve(a.rom), outDir: path.resolve(a.out) });
await emu.loadState(path.resolve(a.state));
let cen = await census(emu);
for (const b of cen.filter((e) => e.role === 'body')) await emu.write(b.addr + 0x34, 16, 999);
for (let n = 0; n < 700; n += 2) {
  await emu.run(2);
  cen = await census(emu);
  for (const b of cen.filter((e) => e.role === 'body')) if (b.hp < 300 || b.hp > 999) await emu.write(b.addr + 0x34, 16, 999);
}
for (let k = 0; k < Number(a.samples ?? 3); k++) {
  for (let i = 0; i < 9; i++) await emu.run(2);
  cen = await census(emu);
  const oam = await emu.readBytes(0x07000000, 1024);
  const s = oamScan(oam, await emu.read(0x03002cb0, 16));
  console.log('--- sample', k);
  console.log(cen.filter((e) => ['flame', 'beam', 'flare', 'body', 'particle'].includes(e.role)).map((e) => `${e.role}@${e.slot.toString(16)} s${e.state} x${e.x} y${e.y} pal${(e.f5a >> 3) & 15} f58 ${e.f58.toString(16)} z${e.z}`).join('\n'));
  console.log(s.ents.filter((o) => !(o.x === 480 && o.y === 0)).map((o) => `#${o.i} p${o.pal} ${o.w}x${o.h}${o.affine ? 'A' : ''} @${o.x},${o.y} prio${o.prio} c${o.cost}`).join('\n'));
  console.log('maxLine', s.maxLine, 'dropped', [...s.dropped.entries()].map(([i, c]) => `#${i}:${c}`).join(' '));
  await emu.screenshot(path.join(path.resolve(a.out), `calib-${k}.png`));
}
await emu.close();
