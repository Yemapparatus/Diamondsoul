#!/usr/bin/env node
// tools/verify/doubleBaloreTogether/probe-gymup.mjs - VERIFIER probe: the gym's Up key (mailbox bossHp 0 = test HP)
// in the simultaneous Double Balore fight. (1) Which bodies does it lower (doc: "the current boss")? (2) Pressed while
// Soma's swing hits a Balore in phase 1: can he die without passing phase 2 (state 2 -> 4), and what then happens to
// the palette entries / the survivor's phase-2 attack colours?   node probe-gymup.mjs --rom <gba> --state <s0> --out <dir>
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { inControl } from '../../emu/scripts/aos-flow.mjs';
import { roomEntities, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
import { baloreCensus } from '../../emu/scripts/doubleBalore-spike-lib.mjs';
import { dbtRam } from './lib.mjs';
const A = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) A[process.argv[i].slice(2)] = process.argv[++i];
const out = path.resolve(A.out);
fs.mkdirSync(out, { recursive: true });
const emu = await AosEmu.start({ rom: path.resolve(A.rom), outDir: out });
const BODY = 0x080b5dc1;
const bodies = async () => (await roomEntities(emu)).filter((e) => e.update === BODY);
const res = { part1: null, attempts: [] };
const run = async (n) => { const r = await emu.run(n); if (r.fail) throw new Error(JSON.stringify(r.fail)); return r; };
try {
  // (1) Up once, both in phase 1
  await emu.loadState(path.resolve(A.state));
  await toughen(emu);
  await run(30);
  const before = (await bodies()).map((b) => `${b.uid === 0x3c ? 'C' : 'O'} s${b.state} hp${b.hp}`);
  await emu.mailbox({ cmd: 'bossHp', arg1: 0, waitFrames: 30 });
  await run(2);
  const after = (await bodies()).map((b) => `${b.uid === 0x3c ? 'C' : 'O'} s${b.state} hp${b.hp}`);
  const cb = (await emu.read(0x02013220, 32)).toString(16);
  res.part1 = { before, after, currentBoss: cb };
  console.log(JSON.stringify(res.part1));
  // (2) Up timed against a swing on the original (phase 1): offsets 0..13 frames after the swing starts
  for (let off = 0; off < 14; off++) {
    await emu.loadState(path.resolve(A.state));
    await toughen(emu);
    await run(2);
    // walk under the original
    for (let f = 0; f < 600; f += 2) {
      const o = (await bodies()).find((b) => b.uid !== 0x3c);
      const dx = o.x - emu.lastStatus.aos.player.x;
      if (Math.abs(dx) <= 16) break;
      await emu.keys(dx > 0 ? 'RIGHT' : 'LEFT');
      await run(2);
    }
    let died = null;
    for (let s = 0; s < 4 && !died; s++) {
      await emu.keys('A'); await run(10);
      await emu.keys('A+B');
      for (let k = 0; k < 20; k++) {
        if (k === off) await emu.mailbox({ cmd: 'bossHp', arg1: 0, waitFrames: 0 });
        await run(1);
        if (k === 3) await emu.keys('none');
        for (const b of await bodies()) if (b.state === 4 && !died) died = { who: b.uid === 0x3c ? 'C' : 'O', k, swing: s };
      }
      await run(30);
      // reload HP of both to phase 1 for the next swing
      if (!died) for (const b of await bodies()) await emu.write(b.addr + 0x34, 16, 3000);
    }
    const c = await baloreCensus(emu);
    const flares = c.entities.filter((e) => e.role === 'p2Beam').length;
    const r = { off, died, states: c.bodies.map((b) => `${b.uid === 0x3c ? 'C' : 'O'} s${b.state}/${b.sub} hp${b.hp}`), flares };
    if (died) {
      // follow his death, then the survivor's phase 2 (attack palettes)
      let prev = '';
      r.trace = [];
      for (let f = 0; f < 500; f += 2) {
        const cc = await baloreCensus(emu);
        const ram = await dbtRam(emu);
        const rows = [...(await emu.readBytes(0x020003f0, 4))].join(',');
        const key = `${cc.bodies.map((b) => `${b.uid === 0x3c ? 'C' : 'O'}${b.state}/${b.sub}e${b.pal2c.toString(16)}`).join(' ')} rows ${rows} rep${ram.repEntry} fb${ram.fallbacks}`;
        if (key !== prev) r.trace.push(key);
        prev = key;
        if (!cc.bodies.some((b) => b.state === 4)) break;
        const st = emu.lastStatus.aos;
        await emu.keys(!inControl(st) && f % 12 < 2 ? 'A' : 'none');
        await run(2);
      }
      for (const b of await bodies()) if (b.state !== 4) await emu.write(b.addr + 0x34, 16, 1900);
      await run(400);
      const cc = await baloreCensus(emu);
      const rows = [...(await emu.readBytes(0x020003f0, 4))];
      r.survivorAttacks = cc.entities.filter((e) => ['p2Beam', 'p2Orb', 'p2Child'].includes(e.role)).map((e) => { const spr = (e.f5a >> 3) & 15; return `${e.role}:pal${spr}:row${spr >= 10 && spr <= 13 ? rows[spr - 10] : '-'}`; });
      r.ram = await dbtRam(emu);
      await emu.screenshot(path.join(out, `gymup-${off}-survivor.png`));
    }
    res.attempts.push(r);
    console.log(JSON.stringify(r).slice(0, 1500));
    if (died && A.stopAtFirst) break;
  }
} catch (e) {
  res.error = e.message;
  console.log('error', e.message);
} finally {
  res.emulator = await emu.close().then((x) => x && { result: x.result, fail: x.fail });
  fs.writeFileSync(path.join(out, 'probe-gymup.json'), JSON.stringify(res, null, 1));
}
