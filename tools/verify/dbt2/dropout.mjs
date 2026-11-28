#!/usr/bin/env node
// tools/verify/dbt2/dropout.mjs - verifier side probe: frames where the GBA's per-scanline OBJ budget (1210 cycles; mGBA
// emulates it) is exceeded with both Balores in phase 2 (lo band, in step). Saves screenshots of the worst frames and
// lists, per such frame, which sprites lose which lines (by palette: 10 faces, 13 attacks, 6/7 embers, 0 Soma).
//   node tools/verify/dbt2/dropout.mjs --rom <x.gba> --out <dir with <name>-s0.state> [--frames 1500] [--shots 4]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { must, parseArgs, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
import { GAME, census, oamScan } from './lib.mjs';

const a = parseArgs(process.argv.slice(2));
const rom = path.resolve(a.rom);
const name = path.basename(rom, '.gba');
const out = path.resolve(a.out);
const frames = Number(a.frames ?? 1500);
const maxShots = Number(a.shots ?? 4);
const trigger = String(a.trigger ?? 'face'); // face | flame (a non-affine attack sprite, i.e. a floor flame, losing half its lines or more)
const emu = await AosEmu.start({ rom, outDir: out });
const rep = { name, frames: [], shots: [] };
try {
  await emu.loadState(path.join(out, `${name}-s0.state`));
  await toughen(emu);
  let cen = await census(emu);
  for (const b of cen.filter((e) => e.role === 'body')) await emu.write(b.addr + 0x34, 16, 999);
  let shots = 0;
  let lastShot = -1000;
  for (let n = 0; n < frames; n++) {
    cen = await census(emu);
    for (const b of cen.filter((e) => e.role === 'body')) if (b.hp < 300 || b.hp > 999) await emu.write(b.addr + 0x34, 16, 999);
    const s = oamScan(await emu.readBytes(0x07000000, 1024), await emu.read(GAME.dispcnt, 16));
    const lost = s.ents.filter((e) => e.droppedLines).map((e) => `p${e.pal}${e.affine ? 'A' : ''} ${e.w}x${e.h}@${e.x},${e.y}: ${e.droppedLines}/${e.lines}`);
    if (lost.length) rep.frames.push({ n, maxLine: s.maxLine, lost: lost.slice(0, 12) });
    const faceLost = s.ents.filter((e) => e.pal === 10).reduce((t, e) => t + e.droppedLines, 0);
    const flameLost = s.ents.filter((e) => e.pal === 13 && !e.affine && e.lines && e.droppedLines * 2 >= e.lines);
    const hit = trigger === 'flame' ? flameLost.length > 0 : faceLost >= 40;
    if (hit && shots < maxShots && n - lastShot > 60 && n > 300) {
      // the frame on screen now was drawn from the OAM read above (the game writes OAM in VBlank for the next frame):
      // screenshot after one more frame shows the frame rendered with this OAM
      must(await emu.run(1), 'shot');
      const f = path.join(out, `${name}-dropout-${shots}.png`);
      await emu.screenshot(f);
      rep.shots.push({ n, file: f, faceLost, flameLost: flameLost.map((e) => `${e.w}x${e.h}@${e.x},${e.y}: ${e.droppedLines}/${e.lines}`), lost });
      shots++;
      lastShot = n;
      continue;
    }
    await emu.keys(n % 240 < 120 ? 'RIGHT' : 'LEFT');
    must(await emu.run(1), 'run');
  }
} finally {
  await emu.close();
}
rep.summary = { framesWithDrops: rep.frames.length, of: frames };
fs.writeFileSync(path.join(out, `${name}-dropout.json`), JSON.stringify(rep, null, 1));
console.log(JSON.stringify({ summary: rep.summary, shots: rep.shots }, null, 1));
