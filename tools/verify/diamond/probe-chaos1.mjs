#!/usr/bin/env node
// VERIFIER probe: Chaos phase 1 (11:20) entities, then try to finish phase 1 (every entity with HP -> 1, bot hits) and
// follow the transition to the core room 11:22 with every DiamondSoul mod on (DVD, snake, room effect, speed).
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl, inControl } from '../../emu/scripts/aos-flow.mjs';
import { gymTo, enterFight } from '../../emu/scripts/roomEffects-lib.mjs';
import { dsSnap, roomEntities, status } from './emu-lib.mjs';
const [romArg, outArg] = process.argv.slice(2);
const rom = path.resolve(romArg);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const emu = await AosEmu.start({ rom, outDir: path.resolve(outArg) });
const L = (o) => console.log(JSON.stringify(o));
await newGameToControl(emu);
await emu.saveState('c1.state');
const g = await gymTo(emu, 'c1.state', 'chaos', meta, { god: true });
await enterFight(emu, g, 'chaos');
await emu.run(300);
L({ ents: (await roomEntities(emu)).map((e) => `${e.update.toString(16)}/${e.id.toString(16)}/s${e.state}/${e.hp}@${e.x},${e.y}`) });
let prevRoom = null;
for (let n = 0; n < 12000; n += 4) {
  const st = emu.lastStatus.aos;
  if (st.room !== prevRoom) { const d = await dsSnap(emu); L({ n, room: st.room, ms: st.menuState, fight: st.bossFight, dvd: d.dvd.moved, rm: d.rm.active, epoch: d.epoch }); prevRoom = st.room; await emu.screenshot(`c1-${n}.png`); }
  const ents = (await roomEntities(emu)).filter((e) => e.hp > 1 && e.id === 0x70);
  if (n % 120 === 0) for (const e of ents) await emu.write(e.addr + 0x34, 16, 1);
  const live = (await roomEntities(emu)).filter((e) => e.hp > 0 && e.id === 0x70);
  let keys = 'none';
  if (st.menuState === 6) keys = 'B';
  else if (!inControl(st)) keys = n % 24 < 4 ? 'A' : 'none';
  else if (live.length) {
    const t = live[Math.floor(n / 400) % live.length];
    const k = [];
    if (Math.abs(t.x - st.player.x) > 16 || n % 32 < 4) k.push(t.x < st.player.x ? 'LEFT' : 'RIGHT');
    if (n % 12 < 4) k.push('B');
    if (t.y < st.player.y - 30 && n % 40 >= 20 && n % 40 < 32) k.push('A');
    keys = k.join('+') || 'none';
  }
  await emu.keys(keys);
  const r = await emu.run(4);
  if (r.fail) { L({ fail: r.fail }); break; }
  if (r.status.aos.hp < r.status.aos.maxHp) await emu.write(0x0201327a, 16, r.status.aos.maxHp);
  if (r.status.aos.area === 11 && r.status.aos.roomIdx === 22 && n > 0) {
    // phase 2: run 1800 frames with the bot idle and sample DS state
    for (let i = 0; i < 1800; i += 300) { await emu.keys('none'); await emu.run(300); const d = await dsSnap(emu); const s2 = await status(emu); L({ p2: i, room: s2.room, fight: s2.bossFight, dvd: d.dvd.moved, bounces: d.dvd.bounces, rm: d.rm.active, rmFrames: d.rm.frames, snake: d.snake.spawns, ents: (await roomEntities(emu)).filter((e) => e.id === 0x70).map((e) => `${e.update.toString(16)}/s${e.state}/${e.hp}`) }); }
    await emu.screenshot('c1-phase2.png');
    break;
  }
  if (n % 2000 === 0) L({ n, live: live.map((e) => `${e.update.toString(16)}/s${e.state}/${e.hp}@${e.x},${e.y}`) });
}
const rep = await emu.close();
L({ result: rep.result, fail: rep.fail });
