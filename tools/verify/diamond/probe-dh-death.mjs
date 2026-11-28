#!/usr/bin/env node
// VERIFIER probe: Double Headhunter + QoL softcore. Kill ONE Headhunter (reward held back), then let Soma die, continue
// (softcore auto-save at the boss entry), and win the fight again: one orb, one soul, BossFlags bit 4, the fight ends.
// Also the twin variant: --target julius kills the twin first, then dies.
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl, inControl, waitForControl } from '../../emu/scripts/aos-flow.mjs';
import { gymTo, enterFight } from '../../emu/scripts/roomEffects-lib.mjs';
import { mailbox } from '../../emu/scripts/gym-matrix.mjs';
import { dsSnap, roomEntities, status, hex } from './emu-lib.mjs';

const a = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--') ? true : process.argv[++i];
const rom = path.resolve(a.rom);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const emu = await AosEmu.start({ rom, outDir: path.resolve(a.out) });
const L = (o) => console.log(JSON.stringify(o));
const target = a.target || 'headhunter';
const id = target === 'julius' ? 0x6e : 0x6a;
const bit = target === 'julius' ? 2 : 4;
const ents = async () => (await roomEntities(emu)).filter((e) => e.id === id || e.update === 0x080d6f75 || e.id === 0);
const view = async (tag) => {
  const st = await status(emu);
  const d = await dsSnap(emu);
  const all = await roomEntities(emu);
  L({ tag, room: st.room, ms: st.menuState, fight: st.bossFight, flags: st.bossFlags, hp: st.hp, dh: `${d.dh.state}/${d.dh.status}/h${d.dh.held}/p${d.dh.passed}`, jt: `${d.jt.phase}/${d.jt.status}`, boss: all.filter((e) => e.id === id).map((e) => `${e.update.toString(16)}/u${e.uid.toString(16)}/s${e.state}/${e.hp}`), n: all.length });
};
async function hitUntil(pred, max, { only = null, god = true } = {}) {
  for (let n = 0; n < max; n += 4) {
    const st = emu.lastStatus.aos;
    let keys = 'none';
    if (st.menuState === 6) keys = 'B';
    else if (!inControl(st)) keys = n % 24 < 4 ? 'A' : 'none';
    else {
      let e = (await roomEntities(emu)).filter((x) => x.id === id && x.hp > 0);
      if (only) e = e.filter(only);
      if (n % 120 === 0) for (const x of e) if (x.hp > 1) await emu.write(x.addr + 0x34, 16, 1);
      const t = e[0];
      const k = [];
      if (t && (Math.abs(t.x - st.player.x) > 20 || n % 32 < 4)) k.push(t.x < st.player.x ? 'LEFT' : 'RIGHT');
      if (n % 12 < 4) k.push('B');
      keys = k.join('+') || 'none';
    }
    await emu.keys(keys);
    const r = await emu.run(4);
    if (r.fail) { L({ fail: r.fail }); return null; }
    if (god && r.status.aos.hp < r.status.aos.maxHp && r.status.aos.hp > 0) await emu.write(0x0201327a, 16, r.status.aos.maxHp);
    if (await pred(r.status.aos)) return n;
  }
  return null;
}
try {
  await newGameToControl(emu);
  await emu.saveState('dhd.state');
  await mailbox(emu, 'god', { arg0: 1 });
  const idx = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'headhunter', 'julius'].indexOf(target);
  await mailbox(emu, 'warp', { arg0: idx }); // keep flags: no BossFlags edits -> the softcore auto-save happens at entry
  const t = meta.targets[idx];
  const [s1, r1] = t.room.split(':').map(Number);
  await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  const [bs, br] = t.bossRoom.split(':').map(Number);
  const read = async (s, r) => emu.read((await emu.read((await emu.read(0x08001990, 32)) + s * 4, 32)) + r * 4, 32);
  const g = { target: t, antechamber: await read(s1, r1), bossRoom: await read(bs, br) };
  await enterFight(emu, g, target, { maxFrames: 6000 });
  await view('fight');
  if (target === 'julius') {
    const real = (await roomEntities(emu)).find((e) => e.id === id && e.hp > 0);
    await emu.write(real.addr + 0x34, 16, 480);
    await emu.run(150);
  } else {
    await emu.run(600); // the copy comes after her intro
  }
  await view('two');
  // kill only the copy / the twin (uid 0x3E / 0x3D)
  const uid = target === 'julius' ? 0x3d : 0x3e;
  const k1 = await hitUntil(async () => !(await roomEntities(emu)).some((x) => x.id === id && x.uid === uid && x.hp > 0), 6000, { only: (x) => x.uid === uid });
  await emu.run(300);
  await view(`one killed (${k1})`);
  // die: god off, HP 1, wait for a hit
  await mailbox(emu, 'god', { arg0: 0 });
  await emu.write(0x0201327a, 16, 1);
  const died = await hitUntil(async (s) => s.hp === 0 || s.menuState === 2, 6000, { only: () => false, god: false });
  L({ died });
  // continue
  let back = false;
  for (let n = 0; n < 6000 && !back; n += 10) {
    const st = await status(emu);
    if (st.gameState === 4 && inControl(st) && st.hp > 0 && n > 300) back = true;
    await emu.keys(n % 60 < 8 ? 'A' : 'none');
    await emu.run(10);
  }
  await emu.keys('none');
  await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  await view('reloaded');
  await mailbox(emu, 'god', { arg0: 1 });
  const f2 = await enterFight(emu, { ...g, target: { ...t, method: 'direct' } }, target, { maxFrames: 4000 });
  if (target === 'julius') {
    const real = (await roomEntities(emu)).find((e) => e.id === id && e.hp > 0);
    if (real) await emu.write(real.addr + 0x34, 16, 480);
    await emu.run(150);
  } else await emu.run(600);
  await view(`refight (${f2.fight})`);
  const orbs0 = 0;
  const k2 = await hitUntil(async (s) => (parseInt(s.bossFlags, 16) >> bit) & 1, 9000);
  await emu.run(400);
  await view(`won (${k2})`);
  void orbs0;
  await emu.screenshot(`dhd-${target}-end.png`);
} catch (e) {
  L({ error: e.message });
} finally {
  const rep = await emu.close();
  L({ result: rep?.result, fail: rep?.fail });
}
