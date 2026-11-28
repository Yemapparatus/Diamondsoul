#!/usr/bin/env node
// tools/verify/dbt2/linecost.mjs - verifier side probe: what fills the GBA's per-scanline OBJ budget (1210 cycles) on
// the lines where sprites are dropped, with both Balores in phase 2 (lo band). Per over-budget line: the cycles spent
// by each sprite kind (OAM order = draw-list order) and which kinds lose the line.
//   node tools/verify/dbt2/linecost.mjs --rom <x.gba> --out <dir with <name>-s0.state> [--frames 1800]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { must, parseArgs, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
import { GAME, census } from './lib.mjs';

const OBJ_SIZE = [
  [[8, 8], [16, 16], [32, 32], [64, 64]],
  [[16, 8], [32, 8], [32, 16], [64, 32]],
  [[8, 16], [8, 32], [16, 32], [32, 64]],
];
const kindOf = (pal, aff, w) => (pal === 13 ? (aff ? (w >= 64 ? 'flare(13A 64x64)' : 'beamSeg(13A 32x32)') : 'flame(13)') : pal === 10 ? 'face(10)' : pal === 11 || pal === 12 ? 'fist' : pal === 0 ? 'soma(0)' : pal === 6 || pal === 7 ? 'ember(6/7)' : `pal${pal}`);

const a = parseArgs(process.argv.slice(2));
const rom = path.resolve(a.rom);
const name = path.basename(rom, '.gba');
const out = path.resolve(a.out);
const frames = Number(a.frames ?? 1800);
const emu = await AosEmu.start({ rom, outDir: out });
const spent = {};
const lostBy = {};
let overLines = 0;
let lines = 0;
try {
  await emu.loadState(path.join(out, `${name}-s0.state`));
  await toughen(emu);
  for (let n = 0; n < frames; n++) {
    const cen = await census(emu);
    for (const b of cen.filter((e) => e.role === 'body')) if (b.hp < 300 || b.hp > 999) await emu.write(b.addr + 0x34, 16, 999);
    if (n > 300 && n % 2 === 0) {
      const oam = await emu.readBytes(0x07000000, 1024);
      const disp = await emu.read(GAME.dispcnt, 16);
      const budget = disp & 0x20 ? 954 : 1210;
      const ents = [];
      for (let i = 0; i < 128; i++) {
        const a0 = oam.readUInt16LE(i * 8);
        const a1 = oam.readUInt16LE(i * 8 + 2);
        const a2 = oam.readUInt16LE(i * 8 + 4);
        const mode = (a0 >> 8) & 3;
        const shape = (a0 >> 14) & 3;
        if (mode === 2 || shape === 3) continue;
        let [w, h] = OBJ_SIZE[shape][(a1 >> 14) & 3];
        if (mode === 3) {
          w *= 2;
          h *= 2;
        }
        let y = a0 & 0xff;
        if (y + h > 256) y -= 256;
        const aff = mode & 1;
        ents.push({ y, h, w, cost: aff ? 10 + 2 * w : w, kind: kindOf((a2 >> 12) & 15, aff, w) });
      }
      for (let ly = 16; ly < 160; ly++) {
        let c = 0;
        const per = {};
        let over = false;
        for (const e of ents) {
          if (ly < e.y || ly >= e.y + e.h) continue;
          c += e.cost;
          if (c > budget) {
            over = true;
            lostBy[e.kind] = (lostBy[e.kind] ?? 0) + 1;
          } else per[e.kind] = (per[e.kind] ?? 0) + e.cost;
        }
        lines++;
        if (over) {
          overLines++;
          for (const [k, v] of Object.entries(per)) spent[k] = (spent[k] ?? 0) + v;
        }
      }
    }
    await emu.keys(n % 240 < 120 ? 'RIGHT' : 'LEFT');
    must(await emu.run(1), 'run');
  }
} finally {
  await emu.close();
}
const avg = Object.fromEntries(Object.entries(spent).map(([k, v]) => [k, Math.round(v / Math.max(1, overLines))]).sort((x, y) => y[1] - x[1]));
const rep = { name, frames, linesSampled: lines, overBudgetLines: overLines, avgCyclesSpentOnOverBudgetLinesByKind: avg, lineLossesByKind: lostBy };
fs.writeFileSync(path.join(out, `${name}-linecost.json`), JSON.stringify(rep, null, 1));
console.log(JSON.stringify(rep, null, 1));
