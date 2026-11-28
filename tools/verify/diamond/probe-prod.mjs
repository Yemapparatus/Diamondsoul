#!/usr/bin/env node
// VERIFIER probe: a PRODUCTION-like DiamondSoul ROM (no gym, no mailbox): teleport through RAM the way the vanilla
// warps do (TeleportPlayer fields + SetTeleportState effects) to each boss antechamber, walk in, play random input
// for --frames frames (HP refilled by the harness), and check that the mods run (hook mask, room effect, swarm, copy,
// DVD) and nothing crashes.   node probe-prod.mjs --rom <gba> --out <dir> [--targets a,b] [--frames 2400]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl, waitForControl, roomPointer, inControl } from '../../emu/scripts/aos-flow.mjs';
import { enterFight } from '../../emu/scripts/roomEffects-lib.mjs';
import { dsSnap, roomEntities, mulberry32, randomKeys, hex, status } from './emu-lib.mjs';

const a = { frames: '2400' };
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--') ? true : process.argv[++i];
const rom = path.resolve(a.rom);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const emu = await AosEmu.start({ rom, outDir: path.resolve(a.out) });
const L = (o) => console.log(JSON.stringify(o));
const ALL = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'headhunter', 'julius', 'death', 'legion', 'balore', 'graham', 'chaos', 'chaosCore'];
await newGameToControl(emu);
await emu.saveState('prod.state');
for (const target of (a.targets ? String(a.targets).split(',') : ALL)) {
  const res = { target };
  try {
    await emu.loadState('prod.state');
    await emu.clearFail();
    await emu.keys('none');
    const t = meta.targets[ALL.indexOf(target)];
    const [s, r] = t.room.split(':').map(Number);
    const ptr = await roomPointer(emu, s, r);
    // the gym's boss flags of earlier stages would be set by the gym: here set the pre-Graham mask for Graham/Chaos
    if (['graham', 'chaos', 'chaosCore'].includes(target)) await emu.write(0x0200037e, 16, 0x9c72);
    await emu.write(0x020003f8, 32, ptr);
    await emu.write(0x020003fc, 16, t.camX);
    await emu.write(0x020003fe, 16, t.camY);
    await emu.write(0x02000400, 16, t.screenX);
    await emu.write(0x02000402, 16, t.screenY);
    await emu.write(0x03002ca8, 16, 0xff);
    await emu.write(0x03002cac, 16, 0x10);
    await emu.write(0x03002cb0, 16, (await emu.read(0x03002cb0, 16)) & 0xdfff);
    const fz = (await emu.read(0x084f0b14, 32)) + 0xa074;
    await emu.write(fz, 8, ((await emu.read(fz, 8)) & ~2 & 0xff) | 1);
    await emu.write(0x02000065, 8, 0);
    await emu.write(0x02000064, 8, 8);
    const u = await emu.until(0x02000088, 32, '==', ptr, 600);
    if (!u.met) throw new Error('teleport failed');
    await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
    const [bs, br] = t.bossRoom.split(':').map(Number);
    const g = { target: t, antechamber: ptr, bossRoom: await roomPointer(emu, bs, br) };
    const f = await enterFight(emu, g, target, { maxFrames: 6000 });
    res.fight = f.fight;
    const d0 = await dsSnap(emu);
    const rnd = mulberry32(7);
    let masks = new Set();
    for (let n = 0; n < Number(a.frames); ) {
      const st = emu.lastStatus.aos;
      const k = st.menuState === 6 ? 'B' : !inControl(st) ? (n % 30 < 6 ? 'A' : 'none') : randomKeys(rnd, { allowStart: false }).keys;
      await emu.keys(k);
      const rr = await emu.run(10);
      n += 10;
      if (rr.fail) { res.fail = rr.fail; break; }
      if (rr.status.aos.hp < rr.status.aos.maxHp && rr.status.aos.hp > 0) await emu.write(0x0201327a, 16, rr.status.aos.maxHp);
      if (n % 300 === 0) masks.add(hex((await dsSnap(emu)).hookMask, 4));
    }
    const d1 = await dsSnap(emu);
    res.masks = [...masks];
    res.delta = { rm: d1.rm.frames - d0.rm.frames, swarm: (d1.swarm.born - d0.swarm.born) & 0xffff, dh: d1.dh.state, jt: d1.jt.phase, dvd: d1.dvd.moved - d0.dvd.moved, spd: `${d1.speed.extra - d0.speed.extra}/${d1.speed.skip - d0.speed.skip}`, magic: d1.magic, canary: d1.canaryOk, mailbox: hex(await emu.read(0x0203f0f0, 32)) };
    res.slots = (await emu.status()).aos.slots;
    await emu.screenshot(`prod-${target}.png`);
  } catch (e) {
    res.error = e.message;
  }
  L(res);
}
const rep = await emu.close();
L({ result: rep.result, fail: rep.fail, roomMax: rep.slots });
