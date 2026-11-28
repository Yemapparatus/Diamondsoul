#!/usr/bin/env node
// tools/verify/pt1/bouncy-probe.mjs - does the bouncy arena bounce Soma? Gym to a target of a ruleset -gym ROM, in the
// fight Soma jumps every 50 frames (and otherwise stands still) for 900 frames; per frame Soma's y and y velocity
// (+0x4C, 16.16) and the roomEffects mode / active / bounce counter.
//   node tools/verify/pt1/bouncy-probe.mjs --rom <rs-*-gym.gba> --target manticore --out <dir>
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { enterBossRoom, gymTo, must, parseArgs, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { scratchDir, writeJson } from './pt1-lib.mjs';

const IDS = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45, legion: 0x6c };
const args = parseArgs(process.argv.slice(2));
const out = scratchDir(args.out);
const rom = path.resolve(args.rom);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const emu = await AosEmu.start({ rom, outDir: out });
const rep = { rom: path.basename(rom), target: args.target, rolled: meta.rolled?.[args.target] };
try {
  await newGameToControl(emu);
  const a = await gymTo(emu, { target: args.target, tier: 'stage', meta });
  const d = await enterBossRoom(emu, a.target);
  const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.id === IDS[args.target] && e.hp > 0) && st.inputLock === 0, { dir: d, maxFrames: 8000 });
  if (!w.ok) throw new Error('no fight');
  must(await emu.run(200), 'warm');
  const b0 = await emu.readBytes(0x0203f100, 0x30);
  let airborneFrames = 0;
  let minVy = 0;
  let upAfterLanding = 0;
  let prevGrounded = true;
  let shots = 0;
  for (let k = 0; k < 900; k++) {
    if (k % 60 === 0) await toughen(emu);
    await emu.keys(k % 50 < 12 ? 'A' : 'none');
    must(await emu.run(1), 'run');
    const pl = emu.lastStatus.aos.player;
    const vy = pl.vy / 65536;
    const grounded = pl.grounded;
    if (!grounded) airborneFrames++;
    if (vy < minVy) minVy = vy;
    // a jump only starts on A; any upward speed while A is not held and right after a landing is the arena's bounce
    if (prevGrounded === false && grounded === false && vy < -1 && k % 50 >= 14) upAfterLanding++;
    prevGrounded = grounded;
    if (vy < -1 && k % 50 >= 14 && shots < 3) {
      shots++;
      await emu.screenshot(`bouncy-${args.target}-${k}.png`);
    }
  }
  const b1 = await emu.readBytes(0x0203f100, 0x30);
  Object.assign(rep, { mode: b1[1], activeNow: b1[2], effectFrames: b1.readUInt32LE(0x24) - b0.readUInt32LE(0x24), bounces: b1.readUInt16LE(0x28) - b0.readUInt16LE(0x28), airborneFrames, minVy: +minVy.toFixed(2), upwardWithoutA: upAfterLanding });
} catch (e) {
  rep.error = e.stack || String(e);
} finally {
  rep.watchdog = (await emu.close().catch(() => null))?.result;
  writeJson(path.join(out, `bouncy-${path.basename(rom, '.gba')}-${args.target}.json`), rep);
  console.log(JSON.stringify(rep));
}
