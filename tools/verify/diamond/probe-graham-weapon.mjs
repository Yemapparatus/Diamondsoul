#!/usr/bin/env node
// VERIFIER probe: does "New weapon at every boss kill" grant a weapon after Graham's kill (BossFlags bit 0)?
//   node tools/verify/diamond/probe-graham-weapon.mjs --rom <gba> --out <dir> [--real] [--target graham]
// Gym to Graham (stage loadout, god), kill him (gym bossHp 1 + bot, or --real: raised ATK, real damage), then idle and
// walk for 4000 frames logging the weapon module RAM (0x0203F340), the boss-context gates and the equipped weapon.
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl, inControl, waitForControl } from '../../emu/scripts/aos-flow.mjs';
import { gymTo, enterFight, killBoss } from '../../emu/scripts/roomEffects-lib.mjs';
import { dsSnap, status, roomEntities, hex, ENEMY_IDS, FLAG_BITS } from './emu-lib.mjs';

const a = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--') ? true : process.argv[++i];
const rom = path.resolve(a.rom);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const out = path.resolve(a.out);
fs.mkdirSync(out, { recursive: true });
const name = path.basename(rom, '.gba');
const target = a.target || 'graham';
const emu = await AosEmu.start({ rom, outDir: out });
const L = (o) => console.log(JSON.stringify(o));
try {
  await newGameToControl(emu);
  await emu.saveState(`${name}-ng.state`);
  const g = await gymTo(emu, `${name}-ng.state`, target, meta, { god: true });
  const w0 = await dsSnap(emu);
  L({ step: 'arrived', flags: g.arrived.bossFlags, weapon: g.arrived.weapon, wk: w0.wk });
  const f = await enterFight(emu, g, target, { maxFrames: 6000 });
  L({ step: 'fight', f: f.fight, frames: f.frames });
  await emu.run(200);
  if (a.real) {
    const id = ENEMY_IDS[target];
    for (let n = 0; n < 20000; n += 4) {
      if (n % 60 === 0 && !a.noforce) { for (const e of (await roomEntities(emu)).filter((x) => x.id === ENEMY_IDS[target] && x.hp > 1 && (target !== 'graham' || x.update === 0x080d32f9 || x.update === 0x080d42a9))) await emu.write(e.addr + 0x34, 16, 1); }
      const st = emu.lastStatus.aos;
      let keys = 'none';
      if (st.menuState === 6) keys = 'B';
      else if (!inControl(st)) keys = n % 24 < 4 ? 'A' : 'none';
      else {
        const e = (await roomEntities(emu)).filter((x) => x.id === id && x.hp > 0);
        const p = e.filter((x) => x.update === 0x080d32f9 || x.update === 0x080d42a9);
        const t = (p.length ? p : e)[0];
        const k = [];
        if (t) k.push(t.x < st.player.x ? 'LEFT' : 'RIGHT');
        if (n % 12 < 4) k.push('B');
        if (n % 40 >= 20 && n % 40 < 32) k.push('A');
        keys = k.join('+') || 'none';
      }
      await emu.keys(keys);
      const r = await emu.run(4);
      if (n % 1000 === 0) L({ n, keys, player: [st.player.x, st.player.y, st.player.state], ents: (await roomEntities(emu)).filter((x) => x.id === ENEMY_IDS[target]).map((x) => `${x.update.toString(16)}/${x.state}/${x.hp}@${x.x},${x.y}`) });
      if (r.status.aos.hp < r.status.aos.maxHp) await emu.write(0x0201327a, 16, r.status.aos.maxHp);
      if ((parseInt(r.status.aos.bossFlags, 16) >> FLAG_BITS[target]) & 1) { L({ step: 'flag', n }); break; }
    }
    await emu.keys('none');
  } else {
    const ev = await killBoss(emu, target, { flagBit: FLAG_BITS[target], maxFrames: 8000, after: 10 });
    L({ step: 'killed', flagFrame: ev.flagFrame, killFrame: ev.killFrame });
  }
  let prev = '';
  for (let n = 0; n < 4000; n += 10) {
    const st = await status(emu);
    const ds = await dsSnap(emu);
    const wk = await emu.readBytes(0x0203f340, 0x28);
    const key = JSON.stringify([st.room, st.menuState, st.inputLock, st.weapon, ds.wk.grants, ds.wk.done, ds.wk.pending, ds.bc.gates, ds.wk.resyncs, ds.wk.adopts, st.globalFlags]);
    if (key !== prev) {
      L({ n, room: st.room, gs: st.gameState, ms: st.menuState, lock: st.inputLock, gf: st.globalFlags, flags: st.bossFlags, weapon: st.weapon, gates: hex(ds.bc.gates, 2), bossId: ds.bc.id, wk: ds.wk, wkRaw: wk.toString('hex'), weaponEnt: hex(await emu.read(0x0201311c, 32)), hookMask: hex(ds.hookMask, 4) });
      prev = key;
    }
    const k = !inControl(st) ? (n % 60 < 10 ? 'A' : 'none') : n > 2000 ? (n % 400 < 200 ? 'LEFT' : 'RIGHT') : 'none';
    await emu.keys(k);
    await emu.run(10);
  }
  await emu.screenshot(`${name}-${target}-weapon-end.png`);
} catch (e) {
  L({ error: e.message });
} finally {
  const rep = await emu.close();
  L({ result: rep?.result, fail: rep?.fail });
}
