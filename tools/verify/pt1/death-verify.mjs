#!/usr/bin/env node
// tools/verify/pt1/death-verify.mjs - independent behaviour verification of Death's second-form test builds
// (deathPhase2Double / deathPhase2Speed) in the headless emulator. Own measurements (pt1-lib.mjs):
//   first   first form 300 frames: Death's +0x0D, the first-form body's animation-frame changes and the sickles born
//           per game frame (must not depend on the phase-2 mods)
//   trans   transformation length (game frames, state 2 -> 3), the copy's spawn (frame, place, HP, state)
//   long    [double] 3600 frames, both fighting (HP topped up): slots, particles, affine, palettes, current boss, OAM
//           scanline losses of OBJ palettes 10-13 (own model), lag; screenshots; pause round trip
//   rate    1800 frames: per Death, animation-frame changes per game frame, +0x0D per game frame in hover (3.1), mean
//           length of every attack state episode in game frames, lag
//   kills   [double] origFirst, copyFirst, together (both at 1 HP, overlaid), gap (copy killed, 1500 frames, then orig);
//           [single] kill: orbs / souls appearing (own particle scan), BossFlags bit 1, fight bit, leftovers, control
//   node tools/verify/pt1/death-verify.mjs --rom <dp-*.gba> --out <scratch dir> [--plans first,trans,long,rate,kills]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl, inControl } from '../../emu/scripts/aos-flow.mjs';
import { chaseAndHit, enterBossRoom, gymTo, montage, must, parseArgs, readMeta, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { AFFINE, BOSSFLAGS, CURBOSS, FC, GLOBALFLAGS, hex, lagMeter, oamSample, palettes, popcount, rewardWatch, room, scratchDir, stat, writeJson } from './pt1-lib.mjs';

const D = { body: 0x080bf5fd, robe: 0x080bd359, scythe: 0x080bc82d, overlay: 0x080bc299, sphere: 0x080bdfc5, sickle: 0x080bdaf1, uid: 0x3e, id: 0x6b };
const FULL = 2444;

const args = parseArgs(process.argv.slice(2));
const rom = path.resolve(args.rom);
const name = path.basename(rom, '.gba');
const out = scratchDir(path.join(args.out, name));
const plans = String(args.plans ?? 'first,trans,long,rate,kills').split(',');
const meta = readMeta(rom);
const isDouble = /double|both/.test(name);
const rep = { rom: name, crc: null, plans, res: {}, shots: [] };
const emu = await AosEmu.start({ rom, outDir: out });
rep.crc = emu.ready.crc32;
const shot = async (f) => {
  await emu.screenshot(f);
  rep.shots.push(path.join(out, f));
};
const deaths = (es) => es.filter((e) => e.update === D.body && e.id === D.id);
const split = (es) => {
  const b = deaths(es);
  return { orig: b.find((e) => e.uid !== D.uid) ?? null, copy: b.find((e) => e.uid === D.uid) ?? null, all: b };
};
const load = async (f) => {
  await emu.loadState(f);
  await emu.clearFail();
  await toughen(emu);
};

try {
  await newGameToControl(emu);
  const a = await gymTo(emu, { target: 'death', tier: 'mid', meta });
  const dir = await enterBossRoom(emu, a.target);
  const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.update === D.body && e.state === 1) && st.inputLock === 0, { dir, maxFrames: 6000 });
  if (!w.ok) throw new Error('fight did not start');
  await toughen(emu);
  await emu.saveState('fight.state');

  // ---------------------------------------------------------------- first form
  if (plans.includes('first')) {
    const lm = lagMeter();
    let prevSickles = new Set();
    let born = 0;
    let t0dSum = 0;
    let robeFrameChanges = 0;
    let prev = null;
    lm.tick(await emu.read(FC, 32));
    for (let f = 0; f < 300; f++) {
      must(await emu.run(1), 'first');
      const fc = await emu.read(FC, 32);
      lm.tick(fc);
      const es = await room(emu);
      const s = new Set(es.filter((e) => e.update === D.sickle).map((e) => e.slot));
      for (const x of s) if (!prevSickles.has(x)) born++;
      prevSickles = s;
      const d = split(es).orig;
      const robe = es.find((e) => e.update === D.robe);
      if (prev && d && prev.d) t0dSum += (d.t0d - prev.d + 256) & 0xff;
      if (prev && robe && prev.rf !== undefined && robe.frame !== prev.rf) robeFrameChanges++;
      prev = { d: d?.t0d, rf: robe?.frame };
    }
    rep.res.first = { ...lm.r, t0dPerGameFrame: +(t0dSum / lm.r.gameFrames).toFixed(3), robeFrameChanges, sicklesBorn: born };
    await shot('first.png');
  }

  // ---------------------------------------------------------------- transformation
  await load('fight.state');
  {
    const es0 = await room(emu);
    const robe = es0.find((e) => e.update === D.robe);
    await emu.write(robe.addr + 0x34, 16, 1);
    const hit = await chaseAndHit(emu, { pick: (x) => x.find((e) => e.update === D.robe) ?? null, done: async (x) => x.some((e) => e.update === D.body && e.uid !== D.uid && e.state === 2), maxFrames: 3000 });
    if (!hit.done) throw new Error('first form did not fall');
    await emu.keys('none');
    const fc0 = await emu.read(FC, 32);
    const t = { spawnFc: null, sub2Fc: null, s3: {}, copyAtSpawn: null, origAtSpawn: null };
    for (let f = 0; f < 1000; f++) {
      must(await emu.run(1), 'trans');
      const fc = ((await emu.read(FC, 32)) - fc0) >>> 0;
      const es = await room(emu);
      const { orig, copy, all } = split(es);
      if (orig && orig.state === 2 && orig.sub === 2 && t.sub2Fc === null) t.sub2Fc = fc;
      if (copy && t.spawnFc === null) {
        t.spawnFc = fc;
        t.copyAtSpawn = { x: copy.x, y: copy.y, hp: copy.hp, state: copy.state, sub: copy.sub, robes: es.filter((e) => e.update === D.robe).length };
        t.origAtSpawn = orig && { x: orig.x, y: orig.y, hp: orig.hp };
        t.somaX = emu.lastStatus.aos.player.x;
      }
      for (const b of all) if (b.state >= 3 && t.s3[b.uid] === undefined) t.s3[b.uid] = fc;
      if (f % 50 === 0 && f <= 400) await shot(`trans-${String(f).padStart(3, '0')}.png`);
      if (all.length >= (isDouble ? 2 : 1) && all.every((b) => b.state >= 3)) break;
    }
    must(await emu.run(2), 'settle');
    const esT = await room(emu);
    const { orig, copy, all } = split(esT);
    t.after = all.map((b) => ({ uid: b.uid, state: b.state, hp: b.hp, x: b.x, y: b.y, scythes: esT.filter((e) => e.update === D.scythe && e.p14 === b.slot).length, overlays: esT.filter((e) => e.update === D.overlay && e.p14 === b.slot).length }));
    t.pals = await palettes(emu);
    t.curBossIsOrig = (await emu.read(CURBOSS, 32)) === orig?.addr;
    t.robesLeft = esT.filter((e) => e.update === D.robe).length;
    rep.res.trans = t;
    await shot('second-form.png');
    await emu.saveState('p2.state');
  }

  // ---------------------------------------------------------------- long
  if (plans.includes('long')) {
    await load('p2.state');
    // pause round trip
    const pb = await palettes(emu);
    const nb = deaths(await room(emu)).length;
    await emu.press('START', 4, 4);
    must(await emu.run(90), 'pause');
    const menu = emu.lastStatus.aos.menuState;
    await shot('pause.png');
    await emu.press('B', 4, 4);
    must(await emu.run(40), 'unpause');
    const pa = await palettes(emu);
    const na = deaths(await room(emu)).length;
    await shot('after-pause.png');
    rep.res.pause = { menu, palsBefore: pb, palsAfter: pa, deathsBefore: nb, deathsAfter: na, same: JSON.stringify(pa) === JSON.stringify(pb) && na === nb };
    await load('p2.state');
    const fcStart = await emu.read(FC, 32);
    const mx = { room: 0, part: 0, affine: 0, scythes: 0 };
    const obj = { samples: 0, lostBody: 0, lostScythe: 0, lostAny1013: 0, worst: 0, linesBody: 0 };
    const states = {};
    let palChanges = 0;
    let curBossBad = 0;
    const pal0 = JSON.stringify(await palettes(emu));
    let k = 0;
    const r = await chaseAndHit(emu, {
      pick: (es) => deaths(es).filter((e) => e.hp > 0).sort((x, y) => Math.abs(x.x - 120) - Math.abs(y.x - 120))[0] ?? null,
      maxFrames: 3600,
      done: async (es, st, n) => {
        for (const b of deaths(es)) {
          (states[b.uid === D.uid ? 'copy' : 'orig'] ??= {})[b.state] = ((states[b.uid === D.uid ? 'copy' : 'orig'] ?? {})[b.state] ?? 0) + 1;
          if (b.hp > 0 && b.hp < 800) await emu.write(b.addr + 0x34, 16, FULL);
        }
        mx.room = Math.max(mx.room, es.length);
        mx.scythes = Math.max(mx.scythes, es.filter((e) => e.update === D.scythe).length);
        if (n % 4 === 0) {
          mx.part = Math.max(mx.part, emu.lastStatus.aos.slots.particles);
          mx.affine = Math.max(mx.affine, popcount(await emu.read(AFFINE, 32)));
          const o = await oamSample(emu);
          obj.samples++;
          obj.worst = Math.max(obj.worst, o.worst);
          if (o.byPal[10]?.lostEntries) obj.lostBody++;
          if (o.byPal[12]?.lostEntries) obj.lostScythe++;
          if ([10, 11, 12, 13].some((p) => o.byPal[p]?.lostEntries)) obj.lostAny1013++;
        }
        if (n % 30 === 0) {
          if (JSON.stringify(await palettes(emu)) !== pal0) palChanges++;
          const cb = await emu.read(CURBOSS, 32);
          if (!deaths(es).some((b) => b.addr === cb)) curBossBad++;
        }
        if (Math.floor(n / 300) > k) {
          k = Math.floor(n / 300);
          await shot(`long-${String(k).padStart(2, '0')}.png`);
        }
        return false;
      },
    });
    const es = await room(emu);
    const gfLong = ((await emu.read(FC, 32)) - fcStart) >>> 0;
    rep.res.long = { frames: r.frames, gameFrames: gfLong, lag: r.frames - gfLong, mx, obj, states, palChanges, curBossBad, end: deaths(es).map((b) => ({ uid: b.uid, state: b.state, hp: b.hp })), fight: ((await emu.read(GLOBALFLAGS, 32)) & 2) !== 0, bossFlag1: ((await emu.read(BOSSFLAGS, 16)) >> 1) & 1 };
  }

  // ---------------------------------------------------------------- rate
  if (plans.includes('rate')) {
    await load('p2.state');
    const lm = lagMeter();
    let fcPrev = await emu.read(FC, 32);
    lm.tick(fcPrev);
    const per = {};
    const prev = {};
    const ep = {}; // episode tracking per uid: current state, start fc
    const r = await chaseAndHit(emu, {
      pick: (es) => deaths(es).filter((e) => e.hp > 0).sort((x, y) => Math.abs(x.x - 120) - Math.abs(y.x - 120))[0] ?? null,
      maxFrames: 1800,
      step: 1,
      done: async (es0) => {
        const es = await room(emu);
        const fc = await emu.read(FC, 32);
        lm.tick(fc);
        const g = (fc - fcPrev) >>> 0;
        fcPrev = fc;
        for (const b of deaths(es)) {
          const key = b.uid === D.uid ? 'copy' : 'orig';
          if (b.hp > 0 && b.hp < 800) await emu.write(b.addr + 0x34, 16, FULL);
          const P = (per[key] ??= { gf: 0, frameChanges: 0, hoverGf: 0, hoverCount: 0, episodes: {} });
          const p = prev[key];
          if (p && b.state >= 3 && b.state <= 6 && p.state >= 3 && p.state <= 6) {
            P.gf += g;
            if (b.frame !== p.frame) P.frameChanges++;
            if (p.state === 3 && p.sub === 1 && b.state === 3 && b.sub === 1) {
              const d = (b.t0d - p.t0d + 256) & 0xff;
              if (d <= 4) {
                P.hoverGf += g;
                P.hoverCount += d;
              }
            }
          }
          const E = (ep[key] ??= { state: b.state, start: fc });
          if (b.state !== E.state) {
            (P.episodes[E.state] ??= []).push((fc - E.start) >>> 0);
            E.state = b.state;
            E.start = fc;
          }
          prev[key] = { state: b.state, sub: b.sub, t0d: b.t0d, frame: b.frame };
        }
        return false;
      },
    });
    const res = {};
    for (const [k, P] of Object.entries(per)) {
      const episodes = {};
      for (const [s, arr] of Object.entries(P.episodes)) episodes[s] = stat(arr.slice(1)); // first one may be truncated
      res[k] = { gameFrames: P.gf, frameChangesPerGF: +(P.frameChanges / P.gf).toFixed(4), hoverCountPerGF: P.hoverGf ? +(P.hoverCount / P.hoverGf).toFixed(4) : null, hoverGf: P.hoverGf, episodes };
    }
    rep.res.rate = { frames: r.frames, ...lm.r, per: res };
  }

  // ---------------------------------------------------------------- kills
  const fightOn = async () => ((await emu.read(GLOBALFLAGS, 32)) & 2) !== 0;
  const flag1 = async () => ((await emu.read(BOSSFLAGS, 16)) >> 1) & 1;
  const kill = async (rw, addrOf, tag, maxFrames = 4000) => {
    const r = await chaseAndHit(emu, {
      pick: (es) => es.find((e) => e.addr === addrOf && e.update === D.body) ?? null,
      done: async (es) => {
        await rw.scan(tag);
        const h = es.find((e) => e.addr === addrOf && e.update === D.body);
        if (h && h.state !== 7 && h.hp > 1) await emu.write(addrOf + 0x34, 16, 1);
        for (const o of deaths(es)) if (o.addr !== addrOf && o.hp > 0 && o.hp < 800) await emu.write(o.addr + 0x34, 16, FULL);
        return !h || h.state === 7;
      },
      maxFrames,
    });
    await emu.keys('none');
    return r.done;
  };
  const idle = async (rw, frames, tag, until = null) => {
    let f = 0;
    for (; f < frames; f += 2) {
      const st = emu.lastStatus.aos;
      if (st.menuState === 6) await emu.press('B', 2, 2);
      else if (!inControl(st) && f % 12 === 0) await emu.press('A', 2, 2);
      must(await emu.run(2), 'idle');
      await rw.scan(tag);
      for (const o of deaths(await room(emu))) if (o.hp > 0 && o.hp < 800 && o.state !== 7) await emu.write(o.addr + 0x34, 16, FULL);
      if (until && (await until())) break;
    }
    return f;
  };
  const finish = async (rw, label) => {
    // wait for the fight to end (or 1500 frames), then 300 more frames: count everything
    await idle(rw, 1500, 'end', async () => !(await fightOn()) && rw.seen.orb > 0 && rw.seen.soul > 0);
    await idle(rw, 300, 'end+');
    let sphereFrames = 0;
    const sph = [];
    while (sphereFrames < 1500) {
      const s2 = (await room(emu)).filter((e) => e.update === D.sphere);
      if (!s2.length) break;
      if (sphereFrames % 100 === 0) sph.push(s2.map((e) => [e.state, e.sub, e.t0d]));
      await idle(rw, 20, 'sphere');
      sphereFrames += 20;
    }
    const es = await room(emu);
    await shot(`${label}-end.png`);
    return {
      orbs: rw.seen.orb,
      souls: rw.seen.soul,
      events: rw.seen.events,
      bossFlag1: await flag1(),
      fight: await fightOn(),
      left: { deaths: deaths(es).length, scythes: es.filter((e) => e.update === D.scythe).length, overlays: es.filter((e) => e.update === D.overlay).length, spheres: es.filter((e) => e.update === D.sphere).length },
      control: inControl(emu.lastStatus.aos),
      sphereExtraFrames: sphereFrames,
      sphereSamples: sph,
      song: await emu.read(0x02000090, 16),
    };
  };
  if (plans.includes('kills')) {
    const orders = isDouble ? ['origFirst', 'copyFirst', 'together', 'gap'] : ['kill'];
    for (const order of orders) {
      await load('p2.state');
      const rw = rewardWatch(emu);
      const { orig, copy } = split(await room(emu));
      const songBefore = await emu.read(0x02000090, 16);
      const r = { order };
      if (order === 'kill') {
        r.died = await kill(rw, orig.addr, 'kill');
      } else if (order === 'together') {
        // both at 1 HP, the copy held on the original's spot so one swing hits both
        await emu.write(orig.addr + 0x34, 16, 1);
        await emu.write(copy.addr + 0x34, 16, 1);
        const rr = await chaseAndHit(emu, {
          pick: (es) => es.find((e) => e.addr === orig.addr) ?? null,
          done: async (es) => {
            await rw.scan('together');
            const o = es.find((e) => e.addr === orig.addr && e.update === D.body);
            const c = es.find((e) => e.addr === copy.addr && e.update === D.body);
            const fcNow = await emu.read(FC, 32);
            if (o && o.state === 7 && r.o7 === undefined) r.o7 = fcNow;
            if (c && c.state === 7 && r.c7 === undefined) r.c7 = fcNow;
            if (o && c && c.state !== 7 && o.state !== 7) {
              await emu.write(copy.addr + 0x42, 16, o.x & 0xffff);
              await emu.write(copy.addr + 0x46, 16, o.y & 0xffff);
            }
            return (!o || o.state === 7) && (!c || c.state === 7);
          },
          maxFrames: 4000,
        });
        await emu.keys('none');
        r.both = rr.done;
        r.deathFrames = rw.seen.events.length;
      } else {
        const first = order === 'copyFirst' || order === 'gap' ? copy : orig;
        const second = first === copy ? orig : copy;
        r.firstDied = await kill(rw, first.addr, 'first');
        await idle(rw, order === 'gap' ? 1500 : 500, 'between');
        r.between = { orbs: rw.seen.orb, souls: rw.seen.soul, bossFlag1: await flag1(), fight: await fightOn(), songSame: (await emu.read(0x02000090, 16)) === songBefore, survivor: deaths(await room(emu)).map((b) => ({ uid: b.uid, state: b.state, hp: b.hp })), curBoss: hex(await emu.read(CURBOSS, 32)), secondAddr: hex(second.addr) };
        await shot(`${order}-between.png`);
        r.secondDied = await kill(rw, second.addr, 'second');
      }
      r.end = await finish(rw, order);
      rep.res[order] = r;
    }
  }
} catch (e) {
  rep.error = e.stack || String(e);
} finally {
  rep.report = await emu.close().catch(() => null);
  rep.watchdog = rep.report?.result ?? null;
  delete rep.report;
  const shots = rep.shots.filter((f) => fs.existsSync(f));
  if (shots.length) montage(path.join(out, `${name}-montage.png`), shots.slice(0, 40), 6);
  writeJson(path.join(out, `${name}.json`), rep);
  console.log(JSON.stringify(rep.res, null, 0).slice(0, 6000));
  if (rep.error) console.log('ERROR', rep.error);
  console.log('watchdog', rep.watchdog);
}
