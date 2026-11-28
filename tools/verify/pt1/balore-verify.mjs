#!/usr/bin/env node
// tools/verify/pt1/balore-verify.mjs - independent behaviour verification of Double Balore (stacked) and of a lone
// Balore baseline in the headless emulator (own measurements, pt1-lib.mjs):
//   setup   bodies, positions, HP, fists / arms, palettes right after the fight starts
//   p1      3600 frames of phase 1 with the bot (HP kept >= 2100): HP of both sampled (every hit reaches both), the faces'
//           y, OAM every 4 frames: scanline losses (own model) of face sprites (not affine, OBJ palette 10-13) and fists /
//           arms (affine 64x64, palette 10-13), exact duplicate pairs left in OAM, lag
//   p2      both pinned in one HP band (hi 1200-1999, lo 300-999), 3600 frames each: eye beams / floor flames / flares
//           born (new entities in room + particle slots), face / beam / flame scanline losses, lag
//   kills   origFirst, copyFirst (phase 2), sameHit (both at 1 HP: one hit, the normal stacked case), p1orig (phase 1)
//   node tools/verify/pt1/balore-verify.mjs --rom <bl-*.gba> --out <dir> [--plans setup,p1,p2,kills] [--frames 3600]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { inControl, newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { chaseAndHit, enterBossRoom, gymTo, montage, must, parseArgs, readMeta, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { AFFINE, BOSSFLAGS, FC, GLOBALFLAGS, decodeOam, oamLines, palettes, particles, popcount, rewardWatch, room, scratchDir, writeJson } from './pt1-lib.mjs';

const B = { body: 0x080b5dc1, hand: 0x080b4c7d, arm: 0x080b4a29, sweep: 0x080b53f9, flame: 0x080b5225, flare: 0x080b5095, uid: 0x3c, id: 0x6d, flag: 6 };
const args = parseArgs(process.argv.slice(2));
const rom = path.resolve(args.rom);
const name = path.basename(rom, '.gba');
const out = scratchDir(path.join(args.out, name));
const plans = String(args.plans ?? 'setup,p1,p2,kills').split(',');
const FR = Number(args.frames ?? 3600);
const meta = readMeta(rom);
const rep = { rom: name, res: {}, shots: [] };
const emu = await AosEmu.start({ rom, outDir: out });
rep.crc = emu.ready.crc32;
const shot = async (f) => {
  await emu.screenshot(f);
  rep.shots.push(path.join(out, f));
};
const bodies = (es) => es.filter((e) => e.update === B.body && e.id === B.id);
const load = async (f) => {
  await emu.loadState(f);
  await emu.clearFail();
  await toughen(emu);
};

/** OAM classification for Balore: faces (not affine, pal 10-13 or 4), fists / arms / flares (affine 64x64 pal 10-13), beam segments (affine 32x32). */
function oamBalore(oam) {
  const es = decodeOam(oam);
  const m = oamLines(es);
  const r = { face: 0, fist: 0, beam: 0, flame: 0, faceLines: 0, dupPairs: 0, worst: m.worst, faces: 0 };
  const seen = new Set();
  for (const e of es) {
    if (e.disabled || !m.lines[e.i]) continue;
    const key = `${e.a0}:${e.a1}:${e.a2}`;
    if (!e.affine && seen.has(key)) r.dupPairs++;
    seen.add(key);
    const isFace = !e.affine && ((e.pal >= 10 && e.pal <= 13) || e.pal === 4) && e.w >= 32;
    const isFist = e.affine && e.w === 64 && e.h === 64 && e.pal >= 10 && e.pal <= 13;
    const isBeam = e.affine && e.w === 32 && e.h === 32;
    const isFlame = !e.affine && e.pal >= 10 && e.pal <= 13 && e.w < 32;
    if (isFace) r.faces++;
    if (!m.lost[e.i]) continue;
    if (isFace) {
      r.face++;
      r.faceLines += m.lost[e.i];
    } else if (isFist) r.fist++;
    else if (isBeam) r.beam++;
    else if (isFlame) r.flame++;
  }
  return r;
}

try {
  await newGameToControl(emu);
  const a = await gymTo(emu, { target: 'balore', tier: 'mid', meta });
  const dir = await enterBossRoom(emu, a.target);
  const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.update === B.body && e.state === 2) && st.inputLock === 0, { dir, maxFrames: 8000 });
  if (!w.ok) throw new Error('fight did not start');
  must(await emu.run(60), 'settle');
  await toughen(emu);
  await emu.saveState('p1.state');
  {
    const es = await room(emu);
    rep.res.setup = {
      bodies: bodies(es).map((b) => ({ uid: b.uid, slot: b.slot, x: b.x, y: b.y, hp: b.hp, state: b.state })),
      hands: es.filter((e) => e.update === B.hand).length,
      arms: es.filter((e) => e.update === B.arm).length,
      pals: await palettes(emu),
      room: es.length,
    };
    await shot('p1-start.png');
  }

  const pin = async (es, lo, hi, set) => {
    for (const b of bodies(es)) if (b.hp > 0 && (b.hp < lo || b.hp > hi)) await emu.write(b.addr + 0x34, 16, set);
  };
  const pick = (es) => bodies(es).filter((b) => b.hp > 0)[0] ?? null;

  // ---------------------------------------------------------------- phase 1
  if (plans.includes('p1')) {
    await load('p1.state');
    const fc0 = await emu.read(FC, 32);
    const o = { samples: 0, face: 0, fist: 0, worst: 0, dupSamples: 0, facesMean: 0 };
    const hpSamples = [];
    let yDiff = 0;
    let ySamples = 0;
    let k = 0;
    const mx = { room: 0, affine: 0 };
    const r = await chaseAndHit(emu, {
      pick,
      maxFrames: FR,
      done: async (es, st, n) => {
        const bs = bodies(es);
        for (const b of bs) if (b.hp > 0 && b.hp < 2100) await emu.write(b.addr + 0x34, 16, 3900);
        mx.room = Math.max(mx.room, es.length);
        if (n % 4 === 0) {
          const oa = oamBalore(await emu.readBytes(0x07000000, 1024));
          o.samples++;
          if (oa.face) o.face++;
          if (oa.fist) o.fist++;
          if (oa.dupPairs) o.dupSamples++;
          o.facesMean += oa.faces;
          o.worst = Math.max(o.worst, oa.worst);
          mx.affine = Math.max(mx.affine, popcount(await emu.read(AFFINE, 32)));
          if (bs.length === 2) {
            ySamples++;
            if (bs[0].y !== bs[1].y || bs[0].x !== bs[1].x) yDiff++;
          }
        }
        if (n % 60 === 0 && bs.length) hpSamples.push(bs.map((b) => b.hp));
        if (Math.floor(n / 600) > k) {
          k = Math.floor(n / 600);
          await shot(`p1-${k}.png`);
        }
        return false;
      },
    });
    const gf = ((await emu.read(FC, 32)) - fc0) >>> 0;
    // every hit reaches both: the HP of the two (between top-ups) must be equal in every sample
    const unequal = hpSamples.filter((h) => h.length === 2 && h[0] !== h[1]).length;
    rep.res.p1 = { frames: r.frames, gameFrames: gf, lag: r.frames - gf, swings: r.swings, samples: o.samples, faceLostPct: +((100 * o.face) / o.samples).toFixed(1), fistLostPct: +((100 * o.fist) / o.samples).toFixed(1), dupSamples: o.dupSamples, facesPerSample: +(o.facesMean / o.samples).toFixed(2), worstLine: o.worst, posDiffSamples: yDiff, posSamples: ySamples, hpUnequal: unequal, hpSamples: hpSamples.length, hpFirstLast: [hpSamples[0], hpSamples[hpSamples.length - 1]], mx };
  }

  // ---------------------------------------------------------------- phase 2 (enter it)
  if (plans.includes('p2') || plans.includes('kills')) {
    await load('p1.state');
    for (const b of bodies(await room(emu))) await emu.write(b.addr + 0x34, 16, 1900);
    const t = await waitUntil(emu, async (es) => bodies(es).length > 0 && bodies(es).every((b) => b.state === 3), { maxFrames: 4000, nudge: false });
    rep.res.p2entry = { ok: t.ok, frames: t.frames };
    if (!t.ok) throw new Error('phase 2 not reached');
    must(await emu.run(120), 'p2 settle');
    await emu.saveState('p2.state');
    await shot('p2-start.png');
  }
  if (plans.includes('p2')) {
    for (const band of [
      ['hi', 1200, 1999, 1700],
      ['lo', 300, 999, 900],
    ]) {
      await load('p2.state');
      for (const b of bodies(await room(emu))) await emu.write(b.addr + 0x34, 16, band[3]);
      const fc0 = await emu.read(FC, 32);
      const born = { sweep: 0, flame: 0, flare: 0, flameInParticle: 0 };
      let prevRoom = new Map();
      let prevPart = new Map();
      const o = { samples: 0, face: 0, beam: 0, flame: 0, fist: 0, worst: 0 };
      const mx = { room: 0, part: 0, affine: 0 };
      const r = await chaseAndHit(emu, {
        pick,
        maxFrames: FR,
        step: 1,
        done: async (es, st, n) => {
          await pin(es, band[1], band[2], band[3]);
          mx.room = Math.max(mx.room, es.length);
          const cur = new Map(es.map((e) => [e.slot, e.update]));
          for (const [s, u] of cur) {
            if (prevRoom.get(s) === u) continue;
            if (u === B.sweep) born.sweep++;
            if (u === B.flame) born.flame++;
            if (u === B.flare) born.flare++;
          }
          prevRoom = cur;
          if (n % 2 === 0) {
            const ps = await particles(emu);
            mx.part = Math.max(mx.part, ps.length);
            const cp = new Map(ps.map((e) => [e.slot, e.update]));
            for (const [s, u] of cp) {
              if (prevPart.get(s) === u) continue;
              if (u === B.sweep) born.sweep++;
              if (u === B.flame) {
                born.flame++;
                born.flameInParticle++;
              }
              if (u === B.flare) born.flare++;
            }
            prevPart = cp;
          }
          if (n % 4 === 0) {
            const oa = oamBalore(await emu.readBytes(0x07000000, 1024));
            o.samples++;
            if (oa.face) o.face++;
            if (oa.beam) o.beam++;
            if (oa.flame) o.flame++;
            if (oa.fist) o.fist++;
            o.worst = Math.max(o.worst, oa.worst);
            mx.affine = Math.max(mx.affine, popcount(await emu.read(AFFINE, 32)));
          }
          if (n % 900 === 0) await shot(`p2-${band[0]}-${n}.png`);
          return false;
        },
      });
      const gf = ((await emu.read(FC, 32)) - fc0) >>> 0;
      const es = await room(emu);
      rep.res[`p2${band[0]}`] = { frames: r.frames, gameFrames: gf, lag: r.frames - gf, born, perBodyPer3600gf: { sweep: +((born.sweep / bodies(es).length) * (3600 / gf)).toFixed(1), flame: +((born.flame / bodies(es).length) * (3600 / gf)).toFixed(1) }, oamPct: { face: +((100 * o.face) / o.samples).toFixed(1), beam: +((100 * o.beam) / o.samples).toFixed(1), flame: +((100 * o.flame) / o.samples).toFixed(1), fist: +((100 * o.fist) / o.samples).toFixed(1) }, worst: o.worst, mx, bodies: bodies(es).map((b) => [b.uid, b.state, b.hp]) };
    }
  }

  // ---------------------------------------------------------------- kills
  if (plans.includes('kills')) {
    const flag = async () => ((await emu.read(BOSSFLAGS, 16)) >> B.flag) & 1;
    const fight = async () => ((await emu.read(GLOBALFLAGS, 32)) & 2) !== 0;
    const idle = async (rw, frames, until = null) => {
      let f = 0;
      for (; f < frames; f += 2) {
        const st = emu.lastStatus.aos;
        if (st.menuState === 6) await emu.press('B', 2, 2);
        else if (!inControl(st) && f % 12 === 0) await emu.press('A', 2, 2);
        must(await emu.run(2), 'idle');
        await rw.scan();
        if (until && (await until())) break;
      }
      return f;
    };
    const killUntil = async (rw, targetAddrs, keepAddrs, maxFrames = 5000) => {
      const r = await chaseAndHit(emu, {
        pick: (es) => es.find((e) => targetAddrs.includes(e.addr) && e.update === B.body && e.state !== 4) ?? null,
        done: async (es) => {
          await rw.scan();
          for (const b of bodies(es)) {
            if (targetAddrs.includes(b.addr) && b.state !== 4 && b.hp > 1) await emu.write(b.addr + 0x34, 16, 1);
            if (keepAddrs.includes(b.addr) && b.state !== 4 && b.hp < 1500) await emu.write(b.addr + 0x34, 16, 1900);
          }
          return targetAddrs.every((t) => !es.some((e) => e.addr === t && e.update === B.body && e.state !== 4));
        },
        maxFrames,
      });
      await emu.keys('none');
      return r;
    };
    const plansK = bodies(await room(emu)).length >= 1 ? ['origFirst', 'copyFirst', 'sameHit', 'p1orig'] : [];
    const isStacked = /stacked/.test(name);
    for (const order of isStacked ? plansK : ['single']) {
      await load(order === 'p1orig' ? 'p1.state' : 'p2.state');
      const rw = rewardWatch(emu);
      const bs = bodies(await room(emu));
      const orig = bs.find((b) => b.uid !== B.uid);
      const copy = bs.find((b) => b.uid === B.uid);
      const res = { order };
      const fcStart = await emu.read(FC, 32);
      if (order === 'single') {
        res.k = (await killUntil(rw, [orig.addr], [])).done;
      } else if (order === 'sameHit') {
        await emu.write(orig.addr + 0x34, 16, 1);
        await emu.write(copy.addr + 0x34, 16, 1);
        const r = await killUntil(rw, [orig.addr, copy.addr], []);
        res.k = r.done;
        const es = await room(emu);
        res.statesAfterHit = bodies(es).map((b) => [b.uid, b.state, b.sub]);
      } else {
        const first = order === 'copyFirst' ? copy : orig;
        const second = first === copy ? orig : copy;
        res.k1 = (await killUntil(rw, [first.addr], [second.addr])).done;
        await idle(rw, 600);
        const es = await room(emu);
        res.between = { orbs: rw.seen.orb, souls: rw.seen.soul, flag: await flag(), fight: await fight(), survivor: bodies(es).map((b) => [b.uid, b.state, b.hp]), hands: es.filter((e) => e.update === B.hand).length };
        await shot(`${order}-between.png`);
        res.k2 = (await killUntil(rw, [second.addr], [])).done;
      }
      await idle(rw, 2500, async () => !(await fight()) && rw.seen.orb > 0 && rw.seen.soul > 0);
      await idle(rw, 300);
      const es = await room(emu);
      await shot(`${order}-end.png`);
      res.end = { orbs: rw.seen.orb, souls: rw.seen.soul, events: rw.seen.events, flag: await flag(), fight: await fight(), control: inControl(emu.lastStatus.aos), left: { bodies: bodies(es).length, hands: es.filter((e) => e.update === B.hand).length, arms: es.filter((e) => e.update === B.arm).length, room: es.length }, framesSinceStart: ((await emu.read(FC, 32)) - fcStart) >>> 0 };
      rep.res[order] = res;
    }
  }
} catch (e) {
  rep.error = e.stack || String(e);
} finally {
  const report = await emu.close().catch(() => null);
  rep.watchdog = report?.result ?? null;
  rep.slotMax = report?.slots ?? null;
  const shots = rep.shots.filter((f) => fs.existsSync(f));
  if (shots.length) montage(path.join(out, `${name}-montage.png`), shots.slice(0, 36), 6);
  writeJson(path.join(out, `${name}.json`), rep);
  console.log(JSON.stringify(rep.res).slice(0, 8000));
  if (rep.error) console.log('ERROR', rep.error);
  console.log('watchdog', rep.watchdog);
}
