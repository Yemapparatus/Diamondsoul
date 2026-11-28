#!/usr/bin/env node
// tools/verify/pt1/ruleset-verify.mjs - the DiamondSoul ruleset on fresh seeds (ROMs from ruleset-roms.mjs):
//   boot     the production ROM: header (no test flag), new game, Soma moves
//   gym      every gym target of the -gym build: gym (stage loadout), door, fight, 1800 frames of the bot (boss HP kept
//            up), every 30 frames: DS magic + canary, core ticks, hook mask, room slots; per frame: lag; the five
//            swarm + arena bosses: frames with the arena effect active, swarm children alive / born, the rolled kind;
//            Headhunter: two heads; Julius: the twin at 500 HP when Julius drops to 500; screenshots
//   kill     Creaking Skull and Legion killed (HP 1 + bot): BossFlags bit, swarm cleared, effect off, weapon changed
//   node tools/verify/pt1/ruleset-verify.mjs --dir <dir> --seed N [--parts boot,gym,kill] [--targets a,b]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { inControl, newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { GYM_TARGETS, chaseAndHit, enterBossRoom, gymTo, montage, must, parseArgs, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { BOSSFLAGS, FC, room, scratchDir, writeJson } from './pt1-lib.mjs';

const args = parseArgs(process.argv.slice(2));
const dir = scratchDir(args.dir);
const seed = args.seed;
const parts = String(args.parts ?? 'boot,gym,kill').split(',');
const out = scratchDir(path.join(dir, `verify-${seed}`));
const IDS = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45, headhunter: 0x6a, julius: 0x6e, death: 0x6b, legion: 0x6c, balore: 0x6d, graham: 0x6f, chaos: 0x70, chaosCore: 0x70 };
const BITS = { creakingSkull: 11, manticore: 10, greatArmor: 15, bigGolem: 12, headhunter: 4, julius: 2, death: 1, legion: 5, balore: 6, graham: 0, chaos: 7 };
const COMBO = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'legion'];
const rep = { seed, res: {}, shots: [] };

async function ds(emu) {
  const b = await emu.readBytes(0x0203f000, 0x280);
  return { magic: b.toString('latin1', 0, 4), hookMask: b.readUInt16LE(0x0a), ticks: b.readUInt32LE(0x1c), rmMode: b[0x101], rmActive: b[0x102], rmFrames: b.readUInt32LE(0x124), rmBounces: b.readUInt16LE(0x128), swState: b[0x240], swKind: b[0x243], swAlive: b[0x250], swPeak: b[0x251], swBorn: b.readUInt16LE(0x25e) };
}

if (parts.includes('boot')) {
  const file = path.join(dir, `rs-${seed}.gba`);
  const emu = await AosEmu.start({ rom: file, outDir: out });
  const r = {};
  try {
    const h = fs.readFileSync(file).subarray(0x7b0000, 0x7b0010);
    r.header = { magic: h.subarray(0, 5).toString(), flags: h[7], bits: '0x' + h.readUInt32LE(8).toString(16) };
    await newGameToControl(emu);
    const x0 = emu.lastStatus.aos.player.roomX;
    await emu.keys('RIGHT');
    must(await emu.run(40), 'walk');
    await emu.keys('none');
    must(await emu.run(10), 'stop');
    r.moved = emu.lastStatus.aos.player.roomX - x0;
    r.hp = [emu.lastStatus.aos.hp, emu.lastStatus.aos.maxHp];
    await emu.screenshot('boot.png');
    rep.shots.push(path.join(out, 'boot.png'));
    r.gymMailboxConsumed = null;
  } catch (e) {
    r.error = e.message;
  } finally {
    r.watchdog = (await emu.close().catch(() => null))?.result;
  }
  rep.res.boot = r;
  console.log('boot', JSON.stringify(r));
}

if (parts.includes('gym') || parts.includes('kill')) {
  const file = path.join(dir, `rs-${seed}-gym.gba`);
  const meta = JSON.parse(fs.readFileSync(file.replace(/\.gba$/, '.json'), 'utf8'));
  rep.rolled = meta.rolled;
  const emu = await AosEmu.start({ rom: file, outDir: out });
  try {
    await newGameToControl(emu);
    await emu.saveState('ng.state');
    const canary0 = (await emu.readBytes(0x0203f7f0, 16)).toString('hex');
    const targets = args.targets ? String(args.targets).split(',') : GYM_TARGETS;
    if (parts.includes('gym')) for (const t of targets) {
      const r = { target: t };
      try {
        await emu.loadState('ng.state');
        await emu.clearFail();
        const a = await gymTo(emu, { target: t, tier: 'stage', meta });
        const dirn = await enterBossRoom(emu, a.target);
        const id = IDS[t];
        const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.id === id && e.hp > 0) && st.inputLock === 0, { dir: dirn, maxFrames: 8000 });
        if (!w.ok) throw new Error('fight did not start');
        const d0 = await ds(emu);
        const fc0 = await emu.read(FC, 32);
        let lastFc = fc0;
        let lag = 0;
        const s = { problems: [], rmActiveFrames: 0, swAliveMax: 0, roomMax: 0, heads: 0, twin: null, ticks0: d0.ticks, masks: new Set() };
        let k = 0;
        const run = await chaseAndHit(emu, {
          pick: (es) => es.filter((e) => e.id === id && e.hp > 0).sort((x, y) => x.slot - y.slot)[0] ?? null,
          maxFrames: 1800,
          step: 2,
          done: async (es, st, n) => {
            for (const e of es) if (e.id === id && e.hp > 0 && e.hp < 300 && !(t === 'julius' && n >= 900)) await emu.write(e.addr + 0x34, 16, 1500);
            if (t === 'julius' && n === 900) {
              const j = es.find((e) => e.id === id && e.uid !== 0x3d);
              if (j) await emu.write(j.addr + 0x34, 16, 500);
            }
            if (t === 'julius' && n > 900 && !s.twin) {
              const tw = es.find((e) => e.id === id && e.uid === 0x3d);
              if (tw) s.twin = { hp: tw.hp, at: n };
            }
            if (t === 'headhunter') s.heads = Math.max(s.heads, es.filter((e) => e.id === id && e.hp > 0).length);
            s.roomMax = Math.max(s.roomMax, es.length);
            const fc = await emu.read(FC, 32);
            if (((fc - lastFc) >>> 0) !== 2 && n > 0) lag += Math.max(0, 2 - ((fc - lastFc) >>> 0));
            lastFc = fc;
            if (n % 30 === 0) {
              const d = await ds(emu);
              if (d.magic !== 'DSOL') s.problems.push(`${n}: magic ${d.magic}`);
              s.masks.add(d.hookMask);
              if (d.rmActive) s.rmActiveFrames += 30;
              s.swAliveMax = Math.max(s.swAliveMax, d.swAlive);
              const c = (await emu.readBytes(0x0203f7f0, 16)).toString('hex');
              if (c !== canary0) s.problems.push(`${n}: canary ${c}`);
            }
            if (Math.floor(n / 600) > k) {
              k = Math.floor(n / 600);
              const f = `${t}-${k}.png`;
              await emu.screenshot(f);
              rep.shots.push(path.join(out, f));
            }
            return false;
          },
        });
        const d1 = await ds(emu);
        Object.assign(r, {
          frames: run.frames,
          gameFrames: ((await emu.read(FC, 32)) - fc0) >>> 0,
          lagApprox: lag,
          ticks: d1.ticks - d0.ticks,
          masks: [...s.masks].map((m) => '0x' + m.toString(16)),
          problems: s.problems,
          roomMax: s.roomMax,
          ...(COMBO.includes(t) ? { rolled: meta.rolled[t], rm: { mode: d1.rmMode, frames: d1.rmFrames - d0.rmFrames, bounces: d1.rmBounces - d0.rmBounces, activeSampled: s.rmActiveFrames }, swarm: { kind: d1.swKind, state: d1.swState, born: d1.swBorn - d0.swBorn, aliveMax: s.swAliveMax, peak: d1.swPeak } } : {}),
          ...(t === 'headhunter' ? { heads: s.heads } : {}),
          ...(t === 'julius' ? { twin: s.twin } : {}),
          control: inControl(emu.lastStatus.aos) || emu.lastStatus.aos.menuState === 1,
        });
      } catch (e) {
        r.error = e.message;
      }
      rep.res[t] = r;
      console.log(t, JSON.stringify(r));
    }
    if (parts.includes('kill')) for (const t of ['creakingSkull', 'legion']) {
      const r = { target: t };
      try {
        await emu.loadState('ng.state');
        await emu.clearFail();
        const a = await gymTo(emu, { target: t, tier: 'stage', meta });
        const dirn = await enterBossRoom(emu, a.target);
        const id = IDS[t];
        const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.id === id && e.hp > 0) && st.inputLock === 0, { dir: dirn, maxFrames: 8000 });
        if (!w.ok) throw new Error('fight did not start');
        must(await emu.run(600), 'warm');
        const weapon0 = (await emu.readBytes(0x02013268, 1))[0];
        const before = await ds(emu);
        const k = await chaseAndHit(emu, {
          pick: (es) => es.filter((e) => e.id === id && e.hp > 0)[0] ?? null,
          done: async (es) => {
            for (const e of es) if (e.id === id && e.hp > 1) await emu.write(e.addr + 0x34, 16, 1);
            return (((await emu.read(BOSSFLAGS, 16)) >> BITS[t]) & 1) === 1;
          },
          maxFrames: 6000,
        });
        for (let f = 0; f < 600; f += 10) {
          const st = emu.lastStatus.aos;
          if (st.menuState === 6) await emu.press('B', 2, 2);
          else if (!inControl(st) && f % 20 === 0) await emu.press('A', 2, 2);
          must(await emu.run(10), 'after');
        }
        const after = await ds(emu);
        const es = await room(emu);
        Object.assign(r, { killed: k.done, swAliveBefore: before.swAlive, swAliveAfter: after.swAlive, swState: after.swState, rmActiveAfter: after.rmActive, childrenLeft: es.filter((e) => e.uid === 0x3f || e.id === 0x39 || e.id === 0x14 || e.id === 0x0e).length, weaponBefore: weapon0, weaponAfter: (await emu.readBytes(0x02013268, 1))[0], fight: ((await emu.read(0x0200042c, 32)) & 2) !== 0 });
        await emu.screenshot(`kill-${t}.png`);
        rep.shots.push(path.join(out, `kill-${t}.png`));
      } catch (e) {
        r.error = e.message;
      }
      rep.res[`kill_${t}`] = r;
      console.log('kill', t, JSON.stringify(r));
    }
  } finally {
    rep.watchdog = (await emu.close().catch(() => null))?.result;
    fs.rmSync(path.join(out, 'ng.state'), { force: true });
  }
}
const shots = rep.shots.filter((f) => fs.existsSync(f));
if (shots.length) montage(path.join(out, `ruleset-${seed}-montage.png`), shots.slice(0, 42), 6);
writeJson(path.join(out, `ruleset-${seed}.json`), rep);
console.log('watchdog', rep.watchdog);
