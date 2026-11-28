#!/usr/bin/env node
// tools/verify/dbt2/entry-pause.mjs - verifier side probe: the pause menu opened while the two Balores run their entry
// (hands fading in, bodies descending), from mech.mjs's <name>-pre.state (his cutscene running). Follows menu state,
// the bodies and hands, the four room palettes (pointer, row) and the module's state, with screenshots.
//   node tools/verify/dbt2/entry-pause.mjs --rom <x.gba> --out <dir> [--at 20] [--hold 90]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { must, parseArgs } from '../../emu/scripts/juliusTwin-lib.mjs';
import { GAME, census, dbtState, hex } from './lib.mjs';

const a = parseArgs(process.argv.slice(2));
const rom = path.resolve(a.rom);
const name = path.basename(rom, '.gba');
const out = path.resolve(a.out);
const at = Number(a.at ?? 20);
const hold = Number(a.hold ?? 90);
const emu = await AosEmu.start({ rom, outDir: out });
const log = [];
const snap = async (f, tag) => {
  const cen = await census(emu);
  const st = (await emu.status()).aos;
  const rows = [...(await emu.readBytes(GAME.palRow, 4))];
  const ptr = await emu.readBytes(GAME.palPtr, 16);
  log.push({ f, tag, menu: st.menuState, lock: st.inputLock, gameState: st.gameState, bodies: cen.filter((e) => e.role === 'body').map((b) => `${b.uid === 0x3c ? 'C' : 'O'}:${b.state}/${b.sub} t${b.timer} pal${hex(b.pal2c, 2)} x${b.x} y${b.y}`), hands: cen.filter((e) => e.role === 'hand').map((h) => `${h.state}/${h.sub} pal${hex(h.pal2c, 2)}`), rows, ptrs: [0, 1, 2, 3].map((i) => hex(ptr.readUInt32LE(i * 4))), dbt: await dbtState(emu) });
};
try {
  await emu.loadState(path.join(out, `${name}-pre.state`));
  let first = null;
  for (let f = 0; f < 3000; f += 2) {
    const cen = await census(emu);
    if (first === null && cen.some((e) => e.role === 'body')) first = f;
    if (first !== null && f - first === at) {
      await snap(f, 'before pause');
      must(await emu.press('START', 2, 4), 'start');
      for (let i = 0; i < 10; i++) {
        must(await emu.run(2), 'open');
        await snap(f + i * 2, 'opening');
      }
      must(await emu.run(hold), 'hold');
      await snap(f, 'held');
      await emu.screenshot(path.join(out, `${name}-entrypause-held.png`));
      must(await emu.press('START', 2, 10), 'close');
      await snap(f, 'after START');
      if ((await emu.read(0x02000064, 8)) !== 1) {
        must(await emu.press('B', 2, 10), 'close B');
        await snap(f, 'after B');
      }
      for (let i = 0; i < 300; i += 10) {
        must(await emu.run(10), 'after');
        await snap(f + i, 'after');
      }
      await emu.screenshot(path.join(out, `${name}-entrypause-after.png`));
      break;
    }
    must(await emu.run(2), 'entry');
  }
} finally {
  await emu.close();
}
fs.writeFileSync(path.join(out, `${name}-entrypause.json`), JSON.stringify(log, null, 1));
for (const l of log) console.log(JSON.stringify(l));
