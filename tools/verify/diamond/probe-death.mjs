#!/usr/bin/env node
// VERIFIER probe: what happens after Soma dies in a DiamondSoul boss fight (game over flow, softcore reload).
//   node tools/verify/diamond/probe-death.mjs --rom <gba> --target creakingSkull --out <dir> [--state ng.state]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { gymTo, enterFight } from '../../emu/scripts/roomEffects-lib.mjs';
import { dsSnap, status, roomEntities, dsSpawned, hex } from './emu-lib.mjs';

const a = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[i + 1]?.startsWith('--') ? true : process.argv[++i];
const rom = path.resolve(a.rom);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const out = path.resolve(a.out);
fs.mkdirSync(out, { recursive: true });
const name = path.basename(rom, '.gba');
const emu = await AosEmu.start({ rom, outDir: out });
const log = [];
const L = (o) => { log.push(o); console.log(JSON.stringify(o)); };
try {
  const st = `${name}-ng.state`;
  if (!fs.existsSync(path.join(out, st))) {
    await newGameToControl(emu);
    await emu.saveState(st);
  }
  const target = a.target || 'creakingSkull';
  const g = await gymTo(emu, st, target, meta, { god: false });
  L({ step: 'arrived', room: g.arrived.room, hp: g.arrived.hp });
  const f = await enterFight(emu, g, target);
  L({ step: 'fight', fight: f.fight, frames: f.frames });
  await emu.run(300);
  await emu.write(0x0201327a, 16, 1);
  let prev = null;
  let n = 0;
  for (; n < 6000; n += 10) {
    const s = await status(emu);
    const key = `${s.gameState}/${s.menuState}/${s.menuSub}/${s.inputLock}/${s.hp}/${s.room}`;
    if (key !== prev) {
      const ds = await dsSnap(emu);
      L({ n, gs: s.gameState, ms: s.menuState, sub: s.menuSub, lock: s.inputLock, hp: s.hp, room: s.room, fight: s.bossFight, bossFlags: s.bossFlags, epoch: ds.epoch, ingame: ds.ingame, rmActive: ds.rm.active, swarm: ds.swarm.state, magic: ds.magic });
      await emu.screenshot(`${name}-death-${String(n).padStart(5, '0')}.png`);
      prev = key;
    }
    // after death: press A periodically (game over / title / file select / dialogue)
    const k = s.hp === 0 || s.gameState !== 4 ? (n % 60 < 10 ? 'A' : 'none') : 'none';
    await emu.keys(k);
    const r = await emu.run(10);
    if (r.fail) { L({ fail: r.fail }); break; }
    if (s.gameState === 4 && s.hp > 0 && n > 600 && s.menuState === 1 && prev && log.some((x) => x.hp === 0)) {
      // back in game after a death
      const ds = await dsSnap(emu);
      const ents = await roomEntities(emu);
      L({ step: 'back in game', n, room: s.room, ds: { epoch: ds.epoch, rm: ds.rm, swarm: ds.swarm, dh: ds.dh, jt: ds.jt, wk: ds.wk }, dsSpawned: dsSpawned(ents).map((e) => `${e.uid.toString(16)}:${hex(e.update)}`) });
      break;
    }
  }
} catch (e) {
  L({ error: e.message });
} finally {
  const rep = await emu.close();
  L({ result: rep?.result, fail: rep?.fail, events: rep?.events?.slice(0, 5) });
  fs.writeFileSync(path.join(out, `${name}-death.json`), JSON.stringify(log, null, 1));
}
