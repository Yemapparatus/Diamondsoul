#!/usr/bin/env node
// VERIFIER probe: the gym's hook-off toggle (B in the L+R chord / mailbox toggle 0) in the middle of a modded fight.
//   node tools/verify/diamond/probe-toggle.mjs --rom <gba> --out <dir> --target julius|creakingSkull|headhunter|greatArmor
// julius: twin spawned (HP 480), hooks OFF, kill the real Julius, hooks ON; what happens to the twin, the fight bit,
// BossFlags, the doors? swarm bosses: swarm running, hooks OFF, kill the boss, observe the swarm, hooks ON.
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl, inControl } from '../../emu/scripts/aos-flow.mjs';
import { gymTo, enterFight } from '../../emu/scripts/roomEffects-lib.mjs';
import { mailbox } from '../../emu/scripts/gym-matrix.mjs';
import { dsSnap, roomEntities, status, ENEMY_IDS, FLAG_BITS, hex } from './emu-lib.mjs';

const a = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--') ? true : process.argv[++i];
const rom = path.resolve(a.rom);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const out = path.resolve(a.out);
fs.mkdirSync(out, { recursive: true });
const name = path.basename(rom, '.gba');
const target = a.target || 'julius';
const id = ENEMY_IDS[target];
const L = (o) => console.log(JSON.stringify(o));
const emu = await AosEmu.start({ rom, outDir: out });
const ents = async () => (await roomEntities(emu)).filter((e) => e.id === id || e.uid >= 0x3c).map((e) => `${e.update.toString(16)}/u${e.uid.toString(16)}/s${e.state}/${e.hp}@${e.x}`);
const snap = async (tag) => {
  const st = await status(emu);
  const d = await dsSnap(emu);
  L({ tag, fc: st.fc, room: st.room, ms: st.menuState, fight: st.bossFight, flags: st.bossFlags, hookOff: hex(d.hookOff, 4), hookMask: hex(d.hookMask, 4), jt: `${d.jt.phase}/${d.jt.status}/holds${d.jt.holds}`, sw: `${d.swarm.state}/${d.swarm.status}/alive${d.swarm.alive}`, dh: `${d.dh.state}/${d.dh.status}`, rm: d.rm.active, ents: await ents() });
};
async function hitFor(n, { hp1 = false } = {}) {
  for (let i = 0; i < n; i += 4) {
    const st = emu.lastStatus.aos;
    let keys = 'none';
    if (st.menuState === 6) keys = 'B';
    else if (!inControl(st)) keys = i % 24 < 4 ? 'A' : 'none';
    else {
      const e = (await roomEntities(emu)).filter((x) => x.id === id && x.hp > 0 && x.uid !== 0x3d && x.uid !== 0x3e);
      if (hp1 && i % 120 === 0) for (const x of e) if (x.hp > 1) await emu.write(x.addr + 0x34, 16, 1);
      const t = e[0];
      const k = [];
      if (t && (Math.abs(t.x - st.player.x) > 24 || i % 32 < 4)) k.push(t.x < st.player.x ? 'LEFT' : 'RIGHT');
      if (i % 12 < 4) k.push('B');
      keys = k.join('+') || 'none';
    }
    await emu.keys(keys);
    const r = await emu.run(4);
    if (r.fail) { L({ fail: r.fail }); return 'fail'; }
    if (r.status.aos.hp < r.status.aos.maxHp) await emu.write(0x0201327a, 16, r.status.aos.maxHp);
    if ((parseInt(r.status.aos.bossFlags, 16) >> FLAG_BITS[target]) & 1) return i;
  }
  await emu.keys('none');
  return null;
}
try {
  await newGameToControl(emu);
  await emu.saveState(`${name}-tg.state`);
  const g = await gymTo(emu, `${name}-tg.state`, target, meta, { god: true });
  await enterFight(emu, g, target, { maxFrames: 6000 });
  await emu.run(600);
  await snap('fight');
  if (target === 'julius') {
    const real = (await roomEntities(emu)).find((e) => e.id === id && e.hp > 0);
    await emu.write(real.addr + 0x34, 16, 480);
    await emu.run(120);
    await snap('twin?');
  }
  const t1 = await mailbox(emu, 'toggle', { arg0: 0 });
  await emu.run(30);
  await snap(`hooks off (${t1.resultText})`);
  const k = await hitFor(6000, { hp1: true });
  await snap(`after kill attempt (flag at ${k})`);
  for (let i = 0; i < 10; i++) await emu.press('A', 4, 56);
  await snap('600 later, hooks still off');
  await emu.screenshot(`${name}-tg-${target}-off.png`);
  const t2 = await mailbox(emu, 'toggle', { arg0: 0 });
  await emu.run(30);
  await snap(`hooks on (${t2.resultText})`);
  await emu.run(600);
  await snap('600 later, hooks on');
  if (target === 'julius') {
    // the twin left alone: can it still be killed, and does anything else happen?
    const k2 = await (async () => {
      for (let i = 0; i < 4000; i += 4) {
        const tw = (await roomEntities(emu)).filter((x) => x.id === id && x.hp > 0);
        if (!tw.length) return i;
        if (i % 120 === 0) for (const x of tw) if (x.hp > 1) await emu.write(x.addr + 0x34, 16, 1);
        const st = emu.lastStatus.aos;
        const kk = [];
        if (inControl(st)) { kk.push(tw[0].x < st.player.x ? 'LEFT' : 'RIGHT'); if (i % 12 < 4) kk.push('B'); } else if (i % 24 < 4) kk.push('A');
        await emu.keys(kk.join('+') || 'none');
        await emu.run(4);
      }
      return null;
    })();
    await emu.keys('none');
    await emu.run(300);
    await snap(`twin killed at ${k2}`);
  }
  await emu.screenshot(`${name}-tg-${target}-end.png`);
} catch (e) {
  L({ error: e.message });
} finally {
  const rep = await emu.close();
  L({ result: rep?.result, fail: rep?.fail });
}
