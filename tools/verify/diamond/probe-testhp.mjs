#!/usr/bin/env node
// VERIFIER probe: the gym's "Up" (mailbox bossHp 0 = the target's test HP) during a fight, then a chase-and-hit bot
// with real damage (no further HP writes). Does every boss still die and set its BossFlags bit?
//   node tools/verify/diamond/probe-testhp.mjs --rom <gba> --out <dir> --targets a,b [--max 12000] [--chord]
// --chord: use the in-ROM L+R chord (hold L+R 30 frames, then Up) instead of the mailbox, as a human tester would.
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl, inControl } from '../../emu/scripts/aos-flow.mjs';
import { gymTo, enterFight } from '../../emu/scripts/roomEffects-lib.mjs';
import { mailbox } from '../../emu/scripts/gym-matrix.mjs';
import { roomEntities, ENEMY_IDS, FLAG_BITS, status } from './emu-lib.mjs';

const a = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--') ? true : process.argv[++i];
const rom = path.resolve(a.rom);
const meta = JSON.parse(fs.readFileSync(rom.replace(/\.gba$/, '.json'), 'utf8'));
const out = path.resolve(a.out);
fs.mkdirSync(out, { recursive: true });
const name = path.basename(rom, '.gba');
const emu = await AosEmu.start({ rom, outDir: out });
await newGameToControl(emu);
await emu.saveState(`${name}-thp.state`);
const FIGHT = { graham: [0x080d32f9, 0x080d42a9] };
for (const target of String(a.targets).split(',')) {
  const res = { target };
  try {
    await emu.keys('none');
    const g = await gymTo(emu, `${name}-thp.state`, target, meta, { god: !a.nogod });
    const f = await enterFight(emu, g, target, { maxFrames: 6000 });
    res.fight = f.fight;
    await emu.run(300);
    if (a.only) {
      for (const e of (await roomEntities(emu)).filter((x) => x.id === ENEMY_IDS[target] && x.update === Number(a.only))) await emu.write(e.addr + 0x34, 16, Number(a.hp ?? 50));
    } else if (a.chord) {
      await emu.keys('L+R');
      await emu.run(40);
      await emu.keys('L+R+UP');
      await emu.run(4);
      await emu.keys('none');
      await emu.run(10);
    } else {
      res.mb = await mailbox(emu, 'bossHp', { arg1: Number(a.mbhp ?? 0) });
    }
    const id = ENEMY_IDS[target];
    res.after = (await roomEntities(emu)).filter((e) => e.id === id).map((e) => `${e.update.toString(16)}/${e.state}/${e.hp}`);
    const bit = FLAG_BITS[target];
    let flagAt = null;
    const max = Number(a.max ?? 12000);
    let n = 0;
    for (; n < max; n += 4) {
      const st = emu.lastStatus.aos;
      let keys = 'none';
      if (st.menuState === 6) keys = 'B';
      else if (!inControl(st)) keys = n % 24 < 4 ? 'A' : 'none';
      else {
        const e = (await roomEntities(emu)).filter((x) => x.id === id && x.hp > 0);
        const p = FIGHT[target] ? e.filter((x) => FIGHT[target].includes(x.update) && x.state < 0xe0) : e;
        if (a.idleDying && FIGHT[target] && !p.length) { await emu.keys('none'); const rr = await emu.run(4); if ((parseInt(rr.status.aos.bossFlags, 16) >> bit) & 1) { flagAt = n; break; } continue; }
        const t = (p.length ? p : e).sort((x, y) => Math.abs(x.x - st.player.x) - Math.abs(y.x - st.player.x))[0];
        const k = [];
        if (t && (Math.abs(t.x - st.player.x) > 24 || n % 32 < 4)) k.push(t.x < st.player.x ? 'LEFT' : 'RIGHT');
        if (n % 12 < 4) k.push('B');
        if (n % 40 >= 20 && n % 40 < 32) k.push('A');
        keys = k.join('+') || 'none';
      }
      await emu.keys(keys);
      const r = await emu.run(4);
      if (a.trace && n % 400 === 0) console.log(JSON.stringify({ n, keys, px: st.player.x, py: st.player.y, ents: (await roomEntities(emu)).filter((x) => x.id === id).map((x) => `${x.update.toString(16)}/${x.state}/${x.hp}@${x.x},${x.y}`) }));
      if (r.fail) { res.fail = r.fail; break; }
      if (a.resend && n % 300 === 0 && inControl(r.status.aos) && (await roomEntities(emu)).some((x) => x.id === id && x.hp > Number(a.resend))) { res.resent = (res.resent ?? 0) + 1; await mailbox(emu, 'bossHp', { arg1: Number(a.mbhp ?? 0) }); }
      if (r.status.aos.hp < r.status.aos.maxHp) await emu.write(0x0201327a, 16, r.status.aos.maxHp);
      if ((parseInt(r.status.aos.bossFlags, 16) >> bit) & 1) { flagAt = n; break; }
      if (target === 'chaos' && r.status.aos.area === 11 && r.status.aos.roomIdx === 22) { flagAt = n; break; }
    }
    await emu.keys('none');
    res.flagAt = flagAt;
    res.end = (await roomEntities(emu)).filter((e) => e.id === id).map((e) => `${e.update.toString(16)}/${e.state}/${e.hp}@${e.x},${e.y}`);
    const st = await status(emu);
    res.endState = { room: st.room, fight: st.bossFight, flags: st.bossFlags, ms: st.menuState, lock: st.inputLock };
    await emu.screenshot(`${name}-thp-${target}.png`);
  } catch (e) {
    res.error = e.message;
  }
  console.log(JSON.stringify(res));
}
await emu.close();
