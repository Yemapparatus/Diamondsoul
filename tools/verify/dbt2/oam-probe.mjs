#!/usr/bin/env node
// tools/verify/dbt2/oam-probe.mjs - verifier side probe: OAM use with one / two Balores in phase 2 (from the s0 state
// of mech.mjs). Per sample: OAM entries in use (not disabled, on a visible line), the per-scanline OBJ cycle estimate,
// the entries past the budget, and screenshots of the worst frames (to see whether the emulator drops sprites).
//   node tools/verify/dbt2/oam-probe.mjs --rom <x.gba> --out <dir with <name>-s0.state> [--frames 1200] [--band lo]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../../emu/run.mjs';
import { must, parseArgs, readMeta, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
import { GAME, census, hex, oamScan } from './lib.mjs';

const BANDS = { hi: [1200, 1999], lo: [300, 999] };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  const rom = path.resolve(a.rom);
  const name = path.basename(rom, '.gba');
  const outDir = path.resolve(a.out);
  const frames = Number(a.frames ?? 1200);
  const pin = BANDS[a.band ?? 'lo'];
  const emu = await AosEmu.start({ rom, outDir });
  const rep = { name, samples: [], worst: [] };
  try {
    await emu.loadState(path.join(outDir, `${name}-s0.state`));
    await toughen(emu);
    let cen = await census(emu);
    for (const b of cen.filter((e) => e.role === 'body')) await emu.write(b.addr + 0x34, 16, pin[1]);
    let worst = 0;
    for (let n = 0; n < frames; n += 2) {
      cen = await census(emu);
      for (const b of cen.filter((e) => e.role === 'body')) if (b.hp < pin[0] || b.hp > pin[1]) await emu.write(b.addr + 0x34, 16, pin[1]);
      if (n % 4 === 0) {
        const oam = await emu.readBytes(0x07000000, 1024);
        const disp = await emu.read(GAME.dispcnt, 16);
        const s = oamScan(oam, disp);
        const vis = s.ents.filter((e) => e.y < 160 && e.y + e.h > 0);
        const onScreen = vis.filter((e) => e.x < 240 && e.x + e.w > 0);
        const flames = cen.filter((e) => e.role === 'flame' && e.state === 2).length;
        const embers = cen.filter((e) => e.role === 'particle').length;
        const row = { n, entries: s.count, visibleLines: vis.length, onScreen: onScreen.length, maxLine: s.maxLine, budget: s.budget, dropped: s.dropped.size, flames, embers, beams: cen.filter((e) => e.role === 'beam').length, hblankFree: (disp & 0x20) !== 0 };
        rep.samples.push(row);
        if (s.maxLine > worst && n > 200) {
          worst = s.maxLine;
          const f = path.join(outDir, `${name}-oam-worst.png`);
          await emu.screenshot(f);
          const byPal = {};
          for (const e of onScreen) byPal[e.pal] = (byPal[e.pal] ?? 0) + 1;
          const lines = [];
          // which entries are past the budget, by palette / size / affine
          const past = [...s.dropped.keys()].map((i) => s.ents.find((e) => e.i === i)).map((e) => `#${e.i} pal${e.pal} ${e.w}x${e.h}${e.affine ? 'A' : ''} @${e.x},${e.y}`);
          rep.worstFrame = { ...row, byPal, past: past.slice(0, 40), all: s.ents.map((e) => `#${e.i} p${e.pal} ${e.w}x${e.h}${e.affine ? 'A' : ''} @${e.x},${e.y} c${e.cost}`) };
          void lines;
        }
      }
      await emu.keys(n % 200 < 100 ? 'RIGHT' : 'LEFT');
      must(await emu.run(2), 'probe');
    }
  } finally {
    await emu.close();
  }
  const s = rep.samples;
  const q = (k) => [Math.min(...s.map((x) => x[k])), Math.max(...s.map((x) => x[k]))];
  rep.summary = { samples: s.length, entries: q('entries'), visibleLines: q('visibleLines'), onScreen: q('onScreen'), maxLine: q('maxLine'), overBudget: s.filter((x) => x.maxLine > x.budget).length, flames: q('flames'), embers: q('embers'), hblankFree: [...new Set(s.map((x) => x.hblankFree))] };
  fs.writeFileSync(path.join(outDir, `${name}-oam.json`), JSON.stringify(rep, null, 1));
  console.log(JSON.stringify({ summary: rep.summary, worst: rep.worstFrame && { ...rep.worstFrame, all: undefined } }, null, 1));
}
