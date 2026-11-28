#!/usr/bin/env node
// tools/emu/scripts/roomEffects-timeline.mjs - prints a per-frame timeline of one gym target of a room-effect test
// ROM (door walk-in, intro, fight): menu state, input lock, GlobalFlags, the core's gates and BC_ARMED, the room
// effect's state, and the boss entities (update pointer, state, HP). For calibrating the gating per boss.
//
//   node tools/emu/scripts/roomEffects-timeline.mjs --rom <re-*.gba> --target balore [--frames 1500] [--every 5]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { ENEMY_IDS, RM_PHASES, entitiesOf, gymTo, hex, step, towardsBoss } from './roomEffects-lib.mjs';

export async function timeline(opts) {
  const rom = path.resolve(opts.rom);
  const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/i, '.json'), 'utf8'));
  const outDir = path.resolve(opts.out || path.dirname(rom));
  const emu = await AosEmu.start({ rom, outDir });
  const lines = [];
  try {
    await newGameToControl(emu);
    await emu.saveState('tl-control.state');
    const g = await gymTo(emu, 'tl-control.state', opts.target, meta);
    const dir = towardsBoss(g.target);
    const every = Number(opts.every ?? 5);
    let last = '';
    for (let i = 0; i < Number(opts.frames ?? 1500); i++) {
      const st = emu.lastStatus.aos;
      const inRoom = parseInt(st.room, 16) === g.bossRoom;
      const keys = !inRoom ? dir : st.inputLock ? (i % 12 < 2 ? 'A' : 'none') : 'none';
      const s = await step(emu, keys, { slots: true });
      const ents = entitiesOf(s.slots, ENEMY_IDS[opts.target]).filter((e) => e.hp > 0).map((e) => `${hex(e.update)}/s${e.state}/${e.hp}`).join(' ');
      const line = `menu${s.menu} lock${s.lock} gf=${hex(s.gf)} gates=${hex(s.ds.gates, 2)} act=${s.ds.rm.active} ph=${RM_PHASES[s.ds.rm.phase]} boss=[${ents}] p=${s.p.state}`;
      if (i % every === 0 || line !== last) lines.push(`${String(i).padStart(5)} f${s.f} armed=${String(s.ds.armed).padStart(4)} ${line}`);
      last = line;
    }
  } finally {
    await emu.close();
  }
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
  timeline(args).then((l) => console.log(l.join('\n')), (e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
