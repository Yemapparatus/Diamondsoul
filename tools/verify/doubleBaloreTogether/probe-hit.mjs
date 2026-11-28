#!/usr/bin/env node
// tools/verify/doubleBaloreTogether/probe-hit.mjs - VERIFIER probe: where does one swing of Soma damage BOTH Balores?
// Loads a stress s0 state (both idle), walks Soma to screen positions between / on the two faces, jump-attacks and
// records which body's HP dropped in the same frame. Then, at the best position, sets both to 1 HP and swings: the
// frames at which each entered his death state (a same-frame double kill), followed until both are gone; rewards.
//   node probe-hit.mjs --rom <gba> --state <s0.state> --out <dir>
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { inControl } from '../../emu/scripts/aos-flow.mjs';
import { roomEntities, toughen, montage } from '../../emu/scripts/juliusTwin-lib.mjs';
import { dbtRam, scanRewards, newRewards } from './lib.mjs';
const A = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) A[process.argv[i].slice(2)] = process.argv[++i];
const out = path.resolve(A.out);
fs.mkdirSync(out, { recursive: true });
const emu = await AosEmu.start({ rom: path.resolve(A.rom), outDir: out });
const BODY = 0x080b5dc1;
const bodies = async () => (await roomEntities(emu)).filter((e) => e.update === BODY);
const res = { tries: [] };
let frame = 0;
const run = async (n) => { const r = await emu.run(n); frame += n; if (r.fail) throw new Error(JSON.stringify(r.fail)); return r; };
try {
  for (const shift of [-48, -32, -16, 0, 16, 32, 48]) {
    await emu.loadState(path.resolve(A.state));
    await toughen(emu);
    await run(2);
    // walk to the spot: mid of the two faces + shift (screen x, recomputed)
    for (let f = 0; f < 600; f += 2) {
      const bs = await bodies();
      const st = emu.lastStatus.aos;
      const mid = Math.round((bs[0].x + bs[1].x) / 2) + shift;
      const dx = mid - st.player.x;
      if (Math.abs(dx) <= 3) break;
      await emu.keys(dx > 0 ? 'RIGHT' : 'LEFT');
      await run(2);
    }
    await emu.keys('none');
    let both = 0;
    let one = 0;
    for (let s = 0; s < 6; s++) {
      for (const b of await bodies()) await emu.write(b.addr + 0x34, 16, 3000);
      const before = Object.fromEntries((await bodies()).map((b) => [b.uid, b.hp]));
      // jump, swing at the apex
      await emu.keys('A'); await run(10);
      await emu.keys('A+B'); await run(4);
      await emu.keys('none');
      let hitO = false, hitC = false;
      for (let k = 0; k < 30; k++) {
        await run(1);
        for (const b of await bodies()) {
          if (b.hp < before[b.uid]) { if (b.uid === 0x3c) hitC = true; else hitO = true; }
        }
      }
      if (hitO && hitC) both++; else if (hitO || hitC) one++;
      await run(20);
    }
    res.tries.push({ shift, both, one });
    console.log(JSON.stringify({ shift, both, one }));
  }
  const best = res.tries.slice().sort((a, b) => b.both - a.both)[0];
  res.best = best;
  if (best.both > 0) {
    await emu.loadState(path.resolve(A.state));
    await toughen(emu);
    await run(2);
    for (let f = 0; f < 600; f += 2) {
      const bs = await bodies();
      const mid = Math.round((bs[0].x + bs[1].x) / 2) + best.shift;
      const dx = mid - emu.lastStatus.aos.player.x;
      if (Math.abs(dx) <= 3) break;
      await emu.keys(dx > 0 ? 'RIGHT' : 'LEFT');
      await run(2);
    }
    await emu.keys('none');
    const dyingAt = {};
    const seen = newRewards();
    for (let s = 0; s < 20 && Object.keys(dyingAt).length < 2; s++) {
      for (const b of await bodies()) if (b.state !== 4) await emu.write(b.addr + 0x34, 16, 1);
      await emu.keys('A'); await run(10);
      await emu.keys('A+B'); await run(4);
      await emu.keys('none');
      for (let k = 0; k < 40; k++) {
        await run(1);
        for (const b of await bodies()) if (b.state === 4 && dyingAt[b.uid === 0x3c ? 'C' : 'O'] == null) dyingAt[b.uid === 0x3c ? 'C' : 'O'] = frame;
      }
    }
    res.dyingAt = dyingAt;
    res.gap = dyingAt.C != null && dyingAt.O != null ? dyingAt.C - dyingAt.O : null;
    const states = [];
    let prev = '';
    for (let f = 0; f < 1500; f += 2) {
      const bs = await bodies();
      const key = bs.map((b) => `${b.uid === 0x3c ? 'C' : 'O'}${b.state}/${b.sub}`).join(',') || 'none';
      if (key !== prev) states.push(`${frame}:${key}`);
      prev = key;
      await scanRewards(emu, seen);
      const st = emu.lastStatus.aos;
      await emu.keys(!inControl(st) && f % 12 < 2 ? 'A' : 'none');
      if ([60, 200].includes(f)) await emu.screenshot(path.join(out, `same-frame-${f}.png`));
      if (key === 'none' && f > 400) { await run(60); await scanRewards(emu, seen); break; }
      await run(2);
    }
    for (let i = 0; i < 30; i++) { await scanRewards(emu, seen); const st = (await emu.status()).aos; if (inControl(st)) break; await emu.press('A', 2, 18); }
    res.states = states;
    res.rewards = { orb: seen.orb, soul: seen.soul };
    res.flags = { bossFlags: (await emu.read(0x0200037e, 16)).toString(16), fight: ((await emu.read(0x0200042c, 32)) & 2) !== 0 };
    res.ram = await dbtRam(emu);
    res.control = inControl((await emu.status()).aos);
    await emu.screenshot(path.join(out, 'same-frame-after.png'));
  }
} catch (e) {
  res.error = e.message;
} finally {
  res.emulator = await emu.close().then((r) => r && { result: r.result, fail: r.fail });
  fs.writeFileSync(path.join(out, 'probe-hit.json'), JSON.stringify(res, null, 1));
  console.log(JSON.stringify(res, null, 1).slice(0, 4000));
}
