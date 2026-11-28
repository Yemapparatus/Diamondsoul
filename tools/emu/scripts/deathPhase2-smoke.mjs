#!/usr/bin/env node
// tools/emu/scripts/deathPhase2-smoke.mjs - emulator smoke test of Death's second form, the two test builds
// "Death phase 2: double" (mod deathPhase2Double) and "Death phase 2: +25% speed" (mod deathPhase2Speed), in the
// window-free emulator (tools/emu). ROMs from deathPhase2-roms.mjs (gym + Hard-mode Death + the mods named).
//
// Every ROM: new game, god mode (gym mailbox), gym route to Death's antechamber (mid loadout), through his door, his
// intro; then
//   setup      his first form for 240 frames: one update per frame (his +0x0D counter), sickles at the Hard rate;
//   transform  his first-form body (HP forced to 1) is hit until he transforms; every frame until each Death is in
//              his second form: the frame of his transformation's animation (state 2 substate 2), [double] the second
//              Death (uid 0x3E) appears within 4 frames of it, once, 96 px beside him at his height on the screen and
//              away from Soma, with the second Death's HP, in the same transformation, its first-form body deleted
//              before it ran; both reach the second form and each has his own two scythe ends; no new room palette
//              entry (the pairs stay 0x0820BC1C rows 0-2); the first stays the current boss; [speed] no extra update
//              during the transformation; its length (frames from state 2 to state 3);
//   long       the pause menu with the second form up (both Deaths, colours and scythes kept); then each Death fights
//              --long frames (3600) with the bot (HP topped up): every 4 frames room slots, particles, affine matrices,
//              OAM against the per-scanline sprite budget (mGBA's model, the Deaths' body and scythe sprites), the room
//              palette entries, the current boss; each Death visits his attack states; lag (emulator frames without a
//              game frame); screenshots every 600 frames;
//   rate       --rate frames (1800) of the second form with the bot: updates per GAME frame of each Death (his +0x0D
//              counter in state 3 counts one per update) and of his scythe ends (+0x0B), lag, and the module's
//              counters: 1.25 with +25 % speed (each Death on exactly 2 of 8 game frames, a second Death on other frames
//              than the first), 1.00 without;
//   origFirst / copyFirst  [double] from the state with both up: one Death killed (HP 1, the bot hits him): his reward
//              sphere is retired (no orb, no soul, BossFlags bit 1 clear, the fight bit on, the other fights on, the
//              current boss is the survivor); then the other: exactly one orb and one soul, BossFlags bit 1, the
//              fight bit off;
//   quick      [double] both at 1 HP, killed one after the other as fast as the bot can: one orb, one soul (the gap is
//              reported);
//   together   [double] both at 1 HP, the second held on the first's spot: one swing kills both in the same frame, both
//              spheres are up at once: one orb, one soul;
//   fallback   [double] every free room slot filled while he flies to his transformation spot: the second Death is
//              refused three times (FAILED) and never comes; then the first one alone gives the vanilla orb and soul;
//   kill       [single Death] his kill: one orb, one soul, BossFlags bit 1, the fight ends; [speed] no extra update
//              during his death sequence, its length.
// Screenshots, montages and a JSON report go to --out (outside the project).
//
//   node tools/emu/scripts/deathPhase2-smoke.mjs --rom <dp-*.gba> [--out <dir>] [--json <file>] [--long 3600]
//        [--rate 1800] [--plans transform,long,...]
//   node tools/emu/scripts/deathPhase2-smoke.mjs --dir <dir of dp-*.gba> [--out <dir>] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { oamLoss } from './doubleBaloreTogether-smoke.mjs';
import { GAME, chaseAndHit, enterBossRoom, gymTo, hex, montage, must, parseArgs, popcount, readMeta, readOptions, roomEntities, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';

export const DP = Object.freeze({
  ram: 0x0203f700,
  id: 0x6b,
  uid: 0x3e,
  flagBit: 1,
  update: 0x080bf5fd,
  robe: 0x080bd359,
  scythe: 0x080bc82d,
  overlay: 0x080bc299,
  sphere: 0x080bdfc5,
  sickle: 0x080bdaf1,
  rewards: { orb: 0x080d6b0d, soul: 0x080446d5 },
  states: ['idle', 'wait', 'out', 'done', 'failed'],
  status: ['none', 'fight started', 'second Death spawned', 'spawn refused, retrying', 'gave up', 'second Death gone'],
  palList: 0x020003e0,
  palRows: 0x020003f0,
  palette: 0x0820bc1c,
  /** OBJ palettes of his body (room entry 0 = row 0) and of his scythe (room entry 2 = row 1) in this fight. */
  objPal: { body: 10, scythe: 12 },
});
const INERT_UPDATE = 0x0800c5d5; // FUN_0800C5D4: bx lr (slot fillers of the fallback plan)
const FULL_HP = 2444;

export function readDpOptions(romFile) {
  try {
    const { bytes: b } = readOptions(romFile, 'deathPhase2', 'dp_opts', 0x10);
    return { double: b[0] !== 0, pattern: b[1], speed: b[1] !== 0, pct: b[2], margin: b[3], copyHp: b.readUInt16LE(4), dx: b.readInt16LE(6), tries: b[8], retry: b[9], hp: b.readUInt16LE(10), percent: b[12], spread: b[13], skMask: b[14] };
  } catch {
    return null;
  }
}

export async function dpRam(emu) {
  const b = await emu.readBytes(DP.ram, 0x28);
  return {
    state: b[0], stateText: DP.states[b[0]] ?? String(b[0]), status: b[1], statusText: DP.status[b[1]] ?? String(b[1]), tries: b[2], delay: b[3],
    copy: b.readUInt32LE(4), orig: b.readUInt32LE(8), held: b[12], passed: b[13], fights: b[14], robes: b[15], lastPass: b.readUInt32LE(0x10),
    curFix: b[0x14], side: b[0x15], xBody: b.readUInt16LE(0x16), xPart: b.readUInt16LE(0x18), xTotal: b.readUInt32LE(0x1c), xFrames: b.readUInt32LE(0x20), spawnFrame: b.readUInt32LE(0x24),
  };
}

/** Death's entities in the room: bodies (orig = not ours, copy = uid 0x3E), scythe ends / overlays / robes by parent slot, spheres. */
export async function census(emu) {
  const es = await roomEntities(emu);
  const bodies = es.filter((e) => e.update === DP.update && e.id === DP.id);
  const by = (u) => es.filter((e) => e.update === u);
  const linked = (u, b) => es.filter((e) => e.update === u && (e.intro & 0xff) === b.slot);
  return {
    es,
    bodies,
    orig: bodies.find((e) => e.uid !== DP.uid) ?? null,
    copies: bodies.filter((e) => e.uid === DP.uid),
    scythes: by(DP.scythe),
    overlays: by(DP.overlay),
    robes: by(DP.robe),
    spheres: by(DP.sphere),
    sickles: by(DP.sickle),
    linked,
  };
}
const p14 = (e) => e.intro & 0xff; // +0x14 read as s8 by roomEntities: the parent slot of a part

async function globals(emu) {
  return {
    bossFlags: await emu.read(AOS.bossFlags, 16), globalFlags: await emu.read(AOS.globalFlags, 32), song: await emu.read(GAME.song, 16),
    currentBoss: await emu.read(GAME.currentBoss, 32), affine: popcount(await emu.read(GAME.affine, 32)), level: await emu.read(0x02013279, 8),
    xp: await emu.read(GAME.xp, 32), pals: await palettes(emu),
  };
}
const fightOn = (g) => (g.globalFlags & 2) !== 0;
const flagSet = (g) => ((g.bossFlags >> DP.flagBit) & 1) === 1;

/** The four room palette entries: [pointer, row] (null = free). */
async function palettes(emu) {
  const p = await emu.readBytes(DP.palList, 16);
  const r = await emu.readBytes(DP.palRows, 4);
  return [0, 1, 2, 3].map((i) => (p.readUInt32LE(i * 4) ? [p.readUInt32LE(i * 4), r[i]] : null));
}
const palText = (ps) => ps.map((x) => (x ? `${hex(x[0])}/${x[1]}` : '-')).join(' ');

/** Distinct orbs and souls (particle slots) seen while scanning. */
function rewardScanner(emu) {
  const seen = { orb: new Set(), soul: new Set() };
  return {
    seen,
    async scan() {
      const buf = await emu.readBytes(0x02002a88, 135 * 0x84);
      for (let i = 0; i < 135; i++) {
        const u = buf.readUInt32LE(i * 0x84);
        if (u === DP.rewards.orb) seen.orb.add(i);
        if (u === DP.rewards.soul) seen.soul.add(i);
      }
    },
  };
}

export async function runDeathPhase2Smoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runDeathPhase2Smoke', args: opts }, () => runDeathPhase2SmokeLive(opts));
}

async function runDeathPhase2SmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-smoke`));
  const o = readDpOptions(rom) ?? { double: false, speed: false, pattern: 0, copyHp: 0, dx: 96, margin: 24, tries: 3, retry: 20, percent: 0 };
  const meta = readMeta(rom);
  const longFrames = Number(opts.long ?? 3600);
  const rateFrames = Number(opts.rate ?? 1800);
  const defaults = o.double ? ['setup', 'transform', 'long', 'rate', 'origFirst', 'copyFirst', 'quick', 'together', 'fallback'] : ['setup', 'transform', 'long', 'rate', 'kill'];
  const plans = opts.plans ? String(opts.plans).split(',') : defaults;
  const checks = {};
  const rep = { rom, name, outDir, options: o, plans, checks, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (file) => {
    await emu.screenshot(file);
    rep.screenshots.push(path.join(outDir, file));
  };
  const fightState = `${name}-fight.state`;
  const p2State = `${name}-p2.state`;
  const load = async (f) => {
    await emu.loadState(f);
    await emu.clearFail();
    await toughen(emu);
  };
  try {
    // ------------------------------------------------------------------ setup: gym, door, intro, first form
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${name}-control.state`);
    const a = await gymTo(emu, { target: 'death', tier: 'mid', meta });
    rep.arrived = { target: a.target?.room, room: a.status.aos.room };
    const dir = await enterBossRoom(emu, a.target);
    const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.update === DP.update && e.state === 1) && st.inputLock === 0, { dir, maxFrames: 6000 });
    if (!w.ok) throw new Error("Death's fight did not start");
    await toughen(emu);
    await emu.saveState(fightState);
    await shot(`${name}-0-first-form.png`);
    {
      // his first form: one update per frame (state 1 counts +0x0D up once per update)
      let c = await census(emu);
      let prev = c.orig?.timer ?? 0;
      let frames = 0;
      let delta = 0;
      const ram0 = o.double || o.speed ? await dpRam(emu) : null;
      for (let f = 0; f < 240; f++) {
        must(await emu.run(1), 'first form');
        const b = await emu.readBytes(c.orig.addr, 0x10);
        if (b[0x0a] !== 1) break;
        delta += (b[0x0d] - prev + 256) & 0xff;
        prev = b[0x0d];
        frames++;
      }
      const ram1 = o.double || o.speed ? await dpRam(emu) : null;
      c = await census(emu);
      rep.setup = { frames, updates: delta, rate: frames ? +(delta / frames).toFixed(3) : null, ram: ram1, copies: c.copies.length };
      // (a lag frame can make one emulator frame hold no game frame: at most 2 off over 240 frames)
      checks['setup.firstFormNormalSpeed'] = frames >= 200 && Math.abs(delta - frames) <= 2 && (!ram1 || ram1.xTotal === ram0.xTotal);
      checks['setup.noSecondDeathInFirstForm'] = c.copies.length === 0;
    }

    // ------------------------------------------------------------------ transform
    if (plans.includes('transform') || plans.some((p) => p !== 'setup')) {
      await load(fightState);
      let c = await census(emu);
      const robe = c.robes[0];
      if (!robe) throw new Error('no first-form body');
      await emu.write(robe.addr + 0x34, 16, 1);
      const hit = await chaseAndHit(emu, {
        pick: (es) => es.find((e) => e.update === DP.robe) ?? null,
        done: async (es) => es.some((e) => e.update === DP.update && e.uid !== DP.uid && e.state === 2),
        maxFrames: 3000,
      });
      if (!hit.done) throw new Error('his first-form body did not fall');
      await emu.keys('none');
      const t = { tState2: 0, tSub2: null, tSpawn: null, tState3: {}, spawn: null, orig: null, xAt2: null, xAt3: null, frames: 0 };
      t.xAt2 = o.speed ? (await dpRam(emu)).xTotal : null;
      let shots = 0;
      for (let f = 1; f <= 900; f++) {
        must(await emu.run(1), 'transformation');
        c = await census(emu);
        t.frames = f;
        const og = c.orig;
        if (og && t.tSub2 === null && og.state === 2 && og.sub === 2) t.tSub2 = f;
        if (c.copies.length && t.tSpawn === null) {
          t.tSpawn = f;
          const cp = c.copies[0];
          const st = emu.lastStatus.aos;
          t.spawn = { x: cp.x, y: cp.y, hp: cp.hp, state: cp.state, sub: cp.sub, varA: cp.varA, slot: cp.slot, robesLinked: c.linked(DP.robe, cp).length, somaX: st.player.x };
          t.orig = og && { x: og.x, y: og.y, hp: og.hp, state: og.state, sub: og.sub, slot: og.slot };
          t.copiesAtSpawn = c.copies.length;
        }
        for (const b of c.bodies) {
          if (b.state >= 3 && t.tState3[b.uid] === undefined) {
            t.tState3[b.uid] = f;
            // the hook runs before the entities: no extra update can have run yet in the frame he turned
            if (o.speed && b.uid !== DP.uid) t.xAt3 = (await dpRam(emu)).xTotal;
          }
        }
        if (f % 60 === 0 && shots < 8) {
          shots++;
          await shot(`${name}-1-transform-${String(f).padStart(3, '0')}.png`);
        }
        const want = o.double ? 2 : 1;
        if (c.bodies.length >= want && c.bodies.every((b) => b.state >= 3)) break;
      }
      must(await emu.run(2), 'settle');
      c = await census(emu);
      const g = await globals(emu);
      const ram = o.double || o.speed ? await dpRam(emu) : null;
      t.length = c.orig && t.tState3[c.orig.uid] !== undefined ? t.tState3[c.orig.uid] : null;
      t.after = {
        bodies: c.bodies.map((b) => ({ uid: b.uid, slot: b.slot, state: b.state, hp: b.hp, x: b.x, y: b.y, scythes: c.linked(DP.scythe, b).length, overlays: c.linked(DP.overlay, b).length })),
        robes: c.robes.length, pals: palText(g.pals), currentBoss: hex(g.currentBoss), ram,
      };
      rep.transform = t;
      await shot(`${name}-2-second-form.png`);
      await emu.saveState(p2State);
      checks['transform.secondForm'] = c.bodies.length >= 1 && c.bodies.every((b) => b.state >= 3 && c.linked(DP.scythe, b).length === 2);
      // the pairs his fight uses: rows 0 (body), 2 (first-form part) and 1 (scythe) of one palette; nothing else
      checks['transform.noNewPalette'] = g.pals.filter(Boolean).every(([p, r]) => p === DP.palette && r <= 2) && g.pals.filter(Boolean).length <= 3;
      checks['transform.currentBossIsFirst'] = !!c.orig && g.currentBoss === c.orig.addr;
      if (o.speed) checks['transform.noExtraUpdates'] = t.xAt2 === t.xAt3;
      if (o.double) {
        const sp = t.spawn;
        const dx = sp && t.orig ? sp.x - t.orig.x : null;
        rep.transform.dx = dx;
        checks['transform.copyOnce'] = t.tSpawn !== null && t.tSub2 !== null && t.tSpawn - t.tSub2 <= 4 && t.tSpawn >= t.tSub2 && t.copiesAtSpawn === 1 && c.copies.length === 1;
        checks['transform.copyFresh'] = !!sp && sp.hp === o.copyHp && sp.state === 2 && sp.sub === 2 && sp.varA === 0 && sp.robesLinked === 0 && ram.robes === 1 && ram.state === 2 && ram.status === 2 && ram.tries === 1;
        // DPO_DX beside him at his height, on the screen; when the other side was on the screen too, the side away from Soma
        const other = dx !== null ? t.orig.x - dx : null;
        const otherOnScreen = other !== null && other >= o.margin && other <= 240 - o.margin;
        rep.transform.otherSpot = { x: other, onScreen: otherOnScreen };
        checks['transform.copyBeside'] = dx !== null && Math.abs(Math.abs(dx) - o.dx) <= 2 && Math.abs(sp.y - t.orig.y) <= 2 && sp.x >= o.margin - 2 && sp.x <= 240 - o.margin + 2 &&
          (!otherOnScreen || Math.abs(sp.x - sp.somaX) >= Math.abs(other - sp.somaX) - 4);
        checks['transform.bothTransformTogether'] = c.bodies.length === 2 && Math.abs((t.tState3[DP.uid] ?? 1e9) - (t.tState3[c.orig?.uid] ?? -1e9)) <= 8;
        checks['transform.ownScythes'] = c.bodies.length === 2 && c.bodies.every((b) => c.linked(DP.scythe, b).length === 2 && c.linked(DP.overlay, b).length === 1) && c.scythes.length === 4;
        checks['transform.noFirstFormLeft'] = c.robes.length === 0;
      }
    }

    // ------------------------------------------------------------------ long: both fight
    if (plans.includes('long')) {
      await load(p2State);
      {
        // the pause menu with both up (the game re-uploads the room palettes when it closes)
        const before = await census(emu);
        const pb = palText(await palettes(emu));
        await emu.press('START', 4, 4);
        must(await emu.run(90), 'pause');
        const menu = emu.lastStatus.aos.menuState;
        await emu.press('B', 4, 4);
        must(await emu.run(40), 'unpause');
        const after = await census(emu);
        const pa = palText(await palettes(emu));
        await shot(`${name}-2b-after-pause.png`);
        rep.pause = { menu, before: before.bodies.map((b) => [b.uid, b.state, b.hp]), after: after.bodies.map((b) => [b.uid, b.state, b.hp]), pb, pa, menuAfter: emu.lastStatus.aos.menuState };
        checks['long.pauseKeepsBoth'] = menu === 6 && emu.lastStatus.aos.menuState === 1 && after.bodies.length === before.bodies.length && after.bodies.every((b) => b.hp > 0) && pa === pb && after.scythes.length === before.scythes.length;
        await load(p2State);
      }
      const max = { room: 0, particles: 0, affine: 0, scythes: 0 };
      const fcStart = await emu.read(AOS.frameCounter, 32);
      const statesSeen = new Map();
      const obj = { samples: 0, overSamples: 0, bodyLostSamples: 0, scytheLostSamples: 0, bodyLostLines: 0, scytheLostLines: 0, maxBodyLost: 0 };
      let palBad = 0;
      let curBad = 0;
      let k = 0;
      const r = await chaseAndHit(emu, {
        pick: (es) => es.filter((e) => e.update === DP.update && e.hp > 0).sort((x, y) => Math.abs(x.x - 120) - Math.abs(y.x - 120))[0] ?? null,
        maxFrames: longFrames,
        done: async (es, st, n) => {
          const bodies = es.filter((e) => e.update === DP.update);
          for (const b of bodies) {
            if (!statesSeen.has(b.uid)) statesSeen.set(b.uid, new Set());
            statesSeen.get(b.uid).add(b.state);
            if (b.hp > 0 && b.hp < 600) await emu.write(b.addr + 0x34, 16, FULL_HP); // harness: they must not die here
          }
          const s = emu.lastStatus.aos.slots;
          max.room = Math.max(max.room, s.room);
          max.particles = Math.max(max.particles, s.particles);
          max.scythes = Math.max(max.scythes, es.filter((e) => e.update === DP.scythe).length);
          if (n % 4 < 2) {
            max.affine = Math.max(max.affine, popcount(await emu.read(GAME.affine, 32)));
            const L = oamLoss(await emu.readBytes(0x07000000, 1024), await emu.read(0x04000000, 16), { atk: -1, body: DP.objPal.body });
            const m = L.mgba;
            obj.samples++;
            if (m.over) obj.overSamples++;
            const bl = m.lost.face ?? 0;
            const sl = m.lost.fist ?? 0;
            if (bl) obj.bodyLostSamples++;
            if (sl) obj.scytheLostSamples++;
            obj.bodyLostLines += bl;
            obj.scytheLostLines += sl;
            obj.maxBodyLost = Math.max(obj.maxBodyLost, bl);
          }
          if (n % 30 < 2) {
            const ps = await palettes(emu);
            if (!ps.filter(Boolean).every(([p, rr]) => p === DP.palette && rr <= 2)) palBad++;
            const cur = await emu.read(GAME.currentBoss, 32);
            if (!bodies.some((b) => b.addr === cur && b.hp > 0)) curBad++;
          }
          if (Math.floor(n / 600) > k) {
            k = Math.floor(n / 600);
            await shot(`${name}-3-long-${String(k).padStart(2, '0')}.png`);
          }
          return false;
        },
      });
      const gameFrames = ((await emu.read(AOS.frameCounter, 32)) - fcStart) >>> 0;
      const c = await census(emu);
      const g = await globals(emu);
      rep.long = {
        frames: r.frames, gameFrames, lag: r.frames - gameFrames, swings: r.swings, max, obj, palBad, curBad, statesSeen: Object.fromEntries([...statesSeen].map(([u, s]) => [u, [...s].sort()])),
        bodies: c.bodies.map((b) => ({ uid: b.uid, state: b.state, hp: b.hp })), globals: { ...g, pals: palText(g.pals) }, ram: o.double || o.speed ? await dpRam(emu) : null,
      };
      checks['long.ran'] = r.frames >= longFrames;
      checks['long.bothStillUp'] = c.bodies.length === (o.double ? 2 : 1) && c.bodies.every((b) => b.hp > 0 && b.state >= 3 && b.state <= 6) && fightOn(g) && !flagSet(g);
      checks['long.eachAttacks'] = [...statesSeen.values()].length === (o.double ? 2 : 1) && [...statesSeen.values()].every((s) => [3, 4, 5, 6].filter((x) => s.has(x)).length >= 3);
      checks['long.resourcesUnderLimits'] = max.room < 46 && max.particles < 135 && max.affine < 32 && max.scythes <= (o.double ? 4 : 2);
      checks['long.palettesKept'] = palBad === 0;
      checks['long.currentBossAlive'] = curBad === 0;
    }

    // ------------------------------------------------------------------ rate
    if (plans.includes('rate')) {
      // per GAME frame (the frame counter 0x02000000 skips lag frames): updates per game frame of each Death and of
      // his scythe ends; lag = emulator frames without a game frame (the cost of the extra work)
      await load(p2State);
      const ram0 = o.double || o.speed ? await dpRam(emu) : null;
      const prev = new Map();
      const per = new Map(); // uid -> { frames (game frames), updates, scytheFrames, scytheUpdates }
      let frames = 0;
      let eligibleGame = 0;
      let gameFrames = 0;
      let n = 0;
      let swings = 0;
      let fc = await emu.read(AOS.frameCounter, 32);
      while (n < rateFrames) {
        const st = emu.lastStatus?.aos ?? (await emu.status()).aos;
        const es = await roomEntities(emu);
        const bodies = es.filter((e) => e.update === DP.update);
        const target = bodies.filter((b) => b.hp > 0).sort((x, y) => Math.abs(x.x - st.player.x) - Math.abs(y.x - st.player.x))[0];
        let keys = 'none';
        if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
        else if (target) {
          const dx = target.x - st.player.x;
          const kk = [];
          if (Math.abs(dx) > 28) kk.push(dx > 0 ? 'RIGHT' : 'LEFT');
          if (Math.abs(dx) <= 56 && n % 14 < 3) {
            kk.push('B');
            if (n % 14 === 0) swings++;
          }
          if (target.y < st.player.y - 40 && n % 64 >= 40 && n % 64 < 52) kk.push('A');
          keys = kk.length ? kk.join('+') : 'none';
        }
        await emu.keys(keys);
        must(await emu.run(1), 'rate');
        n++;
        frames++;
        const fc1 = await emu.read(AOS.frameCounter, 32);
        const g = (fc1 - fc) >>> 0;
        fc = fc1;
        gameFrames += g;
        if ((await emu.read(0x0203f046, 8)) & 0x80) eligibleGame += g;
        const now = await roomEntities(emu);
        for (const b of now) {
          if (b.update === DP.update) {
            if (b.hp > 0 && b.hp < 600) await emu.write(b.addr + 0x34, 16, FULL_HP);
            const key = `b${b.uid}`;
            const p = prev.get(key);
            if (!per.has(b.uid)) per.set(b.uid, { frames: 0, updates: 0, scytheFrames: 0, scytheUpdates: 0 });
            // state 3 substate 1 counts +0x0D up once per update (both samples in it)
            if (p && p.state === 3 && p.sub === 1 && b.state === 3 && b.sub === 1 && g <= 2) {
              const d = (b.timer - p.timer + 256) & 0xff;
              if (d <= 3 * Math.max(1, g)) {
                per.get(b.uid).frames += g;
                per.get(b.uid).updates += d;
              }
            }
            prev.set(key, { state: b.state, sub: b.sub, timer: b.timer });
          } else if (b.update === DP.scythe) {
            // a scythe end in its state 3 counts +0x0B up once per update while it is drawn (+0x58 bit 5 clear)
            const key = `s${b.slot}`;
            const p = prev.get(key);
            const parent = now.find((x) => x.slot === p14(b) && x.update === DP.update);
            const drawn = (b.flags58 & 0x20) === 0;
            if (b.state === 3 && p && p.state === 3 && p.drawn && drawn && parent && g <= 2) {
              const d = (b.sub - p.sub + 256) & 0xff;
              if (d <= 3 * Math.max(1, g) && per.has(parent.uid)) {
                per.get(parent.uid).scytheFrames += g;
                per.get(parent.uid).scytheUpdates += d;
              }
            }
            prev.set(key, { state: b.state, sub: b.sub, drawn });
          }
        }
      }
      await emu.keys('none');
      const ram1 = o.double || o.speed ? await dpRam(emu) : null;
      const rates = Object.fromEntries([...per].map(([u, v]) => [u, { ...v, rate: v.frames ? +(v.updates / v.frames).toFixed(4) : null, scytheRate: v.scytheFrames ? +(v.scytheUpdates / v.scytheFrames).toFixed(4) : null }]));
      const dx = ram1 && ram0 ? { xBody: (ram1.xBody - ram0.xBody + 0x10000) & 0xffff, xPart: (ram1.xPart - ram0.xPart + 0x10000) & 0xffff, xTotal: ram1.xTotal - ram0.xTotal, xFrames: ram1.xFrames - ram0.xFrames } : null;
      rep.rate = { frames, gameFrames, lag: frames - gameFrames, eligibleGame, swings, rates, module: dx };
      const want = o.speed ? 1 + popcount(o.pattern) / 8 : 1;
      const bodiesN = o.double ? 2 : 1;
      checks['rate.bodyRate'] = [...per.values()].length === bodiesN && [...per.values()].every((v) => v.frames >= 120 && Math.abs(v.updates / v.frames - want) <= 0.03);
      checks['rate.scytheRate'] = [...per.values()].every((v) => v.scytheFrames >= 80 && Math.abs(v.scytheUpdates / v.scytheFrames - want) <= 0.05);
      if (o.speed) {
        // each Death had his extra updates on exactly k of 8 eligible game frames, each with his two scythe ends and his
        // overlay; a second Death on other frames than the first (his phase offset)
        const k = popcount(o.pattern);
        const perBody = (eligibleGame * k) / 8;
        const phases = o.double && k <= 4 ? 2 : 1;
        checks['rate.moduleCounts'] = !!dx && Math.abs(dx.xBody - perBody * bodiesN) <= 2 * bodiesN && dx.xPart === dx.xBody * 3 && dx.xTotal === dx.xBody + dx.xPart && Math.abs(dx.xFrames - perBody * phases) <= 2 * phases;
      } else if (dx) checks['rate.noExtraUpdates'] = dx.xTotal === 0;
    }

    // ------------------------------------------------------------------ kills
    const killOne = async (addr, label, { hp = 1 } = {}) => {
      const rw = rewardScanner(emu);
      let stateAt = null;
      const r = await chaseAndHit(emu, {
        pick: (es) => es.find((e) => e.addr === addr && e.update === DP.update) ?? null,
        done: async (es) => {
          await rw.scan();
          const h = es.find((e) => e.addr === addr && e.update === DP.update);
          if (h && h.state !== 7 && h.hp > hp) await emu.write(addr + 0x34, 16, hp);
          return !h || h.state === 7;
        },
        maxFrames: 4000,
      });
      await emu.keys('none');
      stateAt = (await dpRam(emu).catch(() => null)) ?? null;
      await shot(`${label}-dying.png`);
      return { died: r.done, frames: r.frames, rw, ramAtKill: stateAt };
    };
    /** Runs up to `max` frames (pressing A for message boxes) until `until()`; scans rewards; -> frames run. */
    const watch = async (rw, max, until = async () => false) => {
      let f = 0;
      for (; f < max; f += 2) {
        const st = emu.lastStatus.aos;
        if (st.menuState === 6) await emu.press('B', 2, 2);
        else if (st.inputLock && f % 12 === 0) await emu.press('A', 2, 2);
        must(await emu.run(2), 'watch');
        await rw.scan();
        if (await until()) break;
      }
      return f;
    };
    const killOrder = async (order) => {
      await load(p2State);
      let c = await census(emu);
      const first = order === 'origFirst' ? c.orig : c.copies[0];
      const second = order === 'origFirst' ? c.copies[0] : c.orig;
      if (!first || !second) throw new Error(`${order}: both Deaths are needed`);
      const ram0 = await dpRam(emu);
      const g0 = await globals(emu);
      const a1 = await killOne(first.addr, `${name}-${order}-1`);
      // his death sequence: 64 frames, debris and the sphere; the sphere grows 64 frames and is retired in its wait
      await watch(a1.rw, 500, async () => !(await census(emu)).spheres.length && !(await census(emu)).bodies.some((b) => b.addr === first.addr));
      await shot(`${name}-${order}-1-after.png`);
      const g1 = await globals(emu);
      const ram1 = await dpRam(emu);
      c = await census(emu);
      const other = c.bodies.find((b) => b.addr === second.addr);
      rep[`${order}.first`] = { died: a1.died, orbs: a1.rw.seen.orb.size, souls: a1.rw.seen.soul.size, ram: ram1, before: { ...g0, pals: palText(g0.pals) }, after: { ...g1, pals: palText(g1.pals) }, other };
      checks[`${order}.firstDies`] = a1.died && !c.bodies.some((b) => b.addr === first.addr);
      checks[`${order}.firstNoReward`] = a1.rw.seen.orb.size === 0 && a1.rw.seen.soul.size === 0 && ram1.held - ram0.held === 1 && ram1.passed === ram0.passed;
      checks[`${order}.fightGoesOn`] = !flagSet(g1) && fightOn(g1) && !!other && other.hp > 0 && other.state >= 3 && other.state <= 6;
      checks[`${order}.currentBossIsSurvivor`] = g1.currentBoss === second.addr;
      checks[`${order}.musicKept`] = g1.song === g0.song;
      await toughen(emu);
      const a2 = await killOne(second.addr, `${name}-${order}-2`);
      await watch(a2.rw, 900, async () => !fightOn(await globals(emu)) && a2.rw.seen.orb.size > 0 && a2.rw.seen.soul.size > 0);
      await watch(a2.rw, 120);
      await shot(`${name}-${order}-2-after.png`);
      const g2 = await globals(emu);
      const ram2 = await dpRam(emu);
      rep[`${order}.last`] = { died: a2.died, orbs: a2.rw.seen.orb.size, souls: a2.rw.seen.soul.size, ram: ram2, after: { ...g2, pals: palText(g2.pals) } };
      checks[`${order}.lastDies`] = a2.died;
      checks[`${order}.exactlyOneOrbAndSoul`] = a1.rw.seen.orb.size + a2.rw.seen.orb.size === 1 && a1.rw.seen.soul.size + a2.rw.seen.soul.size === 1 && ram2.held - ram0.held === 1 && ram2.passed - ram0.passed === 1;
      checks[`${order}.fightEnds`] = flagSet(g2) && !fightOn(g2);
    };
    for (const order of ['origFirst', 'copyFirst']) if (plans.includes(order) && o.double) await killOrder(order);

    if (plans.includes('quick') && o.double) {
      await load(p2State);
      let c = await census(emu);
      const ram0 = await dpRam(emu);
      for (const b of c.bodies) await emu.write(b.addr + 0x34, 16, 1);
      const rw = rewardScanner(emu);
      let firstDeath = null;
      let secondDeath = null;
      let n = 0;
      const r = await chaseAndHit(emu, {
        pick: (es) => es.filter((e) => e.update === DP.update && e.hp > 0).sort((x, y) => Math.abs(x.x - emu.lastStatus.aos.player.x) - Math.abs(y.x - emu.lastStatus.aos.player.x))[0] ?? null,
        done: async (es, st, k) => {
          n = k;
          await rw.scan();
          const bodies = es.filter((e) => e.update === DP.update);
          const dying = bodies.filter((b) => b.state === 7).length + (2 - bodies.length);
          if (dying >= 1 && firstDeath === null) firstDeath = k;
          if (dying >= 2 && secondDeath === null) secondDeath = k;
          for (const b of bodies) if (b.state !== 7 && b.hp > 1) await emu.write(b.addr + 0x34, 16, 1);
          return secondDeath !== null;
        },
        maxFrames: 4000,
      });
      await emu.keys('none');
      const spheresAtSecond = (await census(emu)).spheres.map((s) => s.state);
      await watch(rw, 1000, async () => !fightOn(await globals(emu)) && rw.seen.orb.size > 0 && rw.seen.soul.size > 0);
      await watch(rw, 160);
      await shot(`${name}-quick-after.png`);
      const g = await globals(emu);
      const ram = await dpRam(emu);
      c = await census(emu);
      rep.quick = { died: r.done, frames: n, firstDeath, secondDeath, gap: secondDeath - firstDeath, spheresAtSecond, orbs: rw.seen.orb.size, souls: rw.seen.soul.size, ram, after: { ...g, pals: palText(g.pals) } };
      checks['quick.bothDie'] = r.done && c.bodies.length === 0;
      checks['quick.exactlyOneOrbAndSoul'] = rw.seen.orb.size === 1 && rw.seen.soul.size === 1 && ram.held - ram0.held === 1 && ram.passed - ram0.passed === 1;
      checks['quick.fightEnds'] = flagSet(g) && !fightOn(g);
    }

    if (plans.includes('together') && o.double) {
      // both at 1 HP and the second held on the first's spot: one swing kills both (deaths in the same few frames, the
      // two spheres before their reward point at once)
      await load(p2State);
      let c = await census(emu);
      const ram0 = await dpRam(emu);
      const first = c.orig;
      const second = c.copies[0];
      for (const b of c.bodies) await emu.write(b.addr + 0x34, 16, 1);
      const rw = rewardScanner(emu);
      const died = {};
      const r = await chaseAndHit(emu, {
        pick: (es) => es.find((e) => e.addr === first.addr && e.update === DP.update && e.state !== 7) ?? es.find((e) => e.addr === second.addr && e.update === DP.update && e.state !== 7) ?? null,
        done: async (es, st, k) => {
          await rw.scan();
          for (const b of [first, second]) {
            const e = es.find((x) => x.addr === b.addr && x.update === DP.update);
            if ((!e || e.state === 7) && died[b.uid] === undefined) died[b.uid] = k;
          }
          const f = es.find((x) => x.addr === first.addr && x.update === DP.update && x.state !== 7);
          const s = es.find((x) => x.addr === second.addr && x.update === DP.update && x.state !== 7);
          if (f && s) await emu.writeBytes(second.addr + 0x40, await emu.readBytes(first.addr + 0x40, 8)); // harness: on his spot
          for (const e of [f, s]) if (e && e.hp > 1) await emu.write(e.addr + 0x34, 16, 1);
          return died[first.uid] !== undefined && died[second.uid] !== undefined;
        },
        maxFrames: 4000,
      });
      await emu.keys('none');
      const spheres = [];
      for (let f = 0; f < 400; f += 2) {
        must(await emu.run(2), 'together spheres');
        await rw.scan();
        const sp = (await census(emu)).spheres.map((s) => s.state);
        if (sp.length >= 2 && !spheres.length) spheres.push(...sp);
        if (rw.seen.orb.size) break;
      }
      await watch(rw, 1000, async () => !fightOn(await globals(emu)) && rw.seen.orb.size > 0 && rw.seen.soul.size > 0);
      await watch(rw, 160);
      await shot(`${name}-together-after.png`);
      const g = await globals(emu);
      const ram = await dpRam(emu);
      c = await census(emu);
      const gap = Math.abs((died[first.uid] ?? 1e9) - (died[second.uid] ?? -1e9));
      rep.together = { done: r.done, died, gap, spheresBothUp: spheres, orbs: rw.seen.orb.size, souls: rw.seen.soul.size, ram, after: { ...g, pals: palText(g.pals) } };
      checks['together.bothDieAtOnce'] = r.done && gap <= 8 && c.bodies.length === 0;
      checks['together.exactlyOneOrbAndSoul'] = rw.seen.orb.size === 1 && rw.seen.soul.size === 1 && ram.held - ram0.held === 1 && ram.passed - ram0.passed === 1;
      checks['together.fightEnds'] = flagSet(g) && !fightOn(g);
    }

    if (plans.includes('fallback') && o.double) {
      rep.slotsBeforeFallback = (await emu.status()).aos.slots;
      await load(fightState);
      let c = await census(emu);
      await emu.write(c.robes[0].addr + 0x34, 16, 1);
      const fillers = new Set();
      const fill = async () => {
        const buf = await emu.readBytes(0x020012d0, 0x2e * 0x84);
        for (let i = 0; i < 0x2e; i++) {
          if (buf.readUInt32LE(i * 0x84) !== 0) continue;
          const at = 0x020012d0 + i * 0x84;
          const e = Buffer.alloc(0x84);
          e[0x10] = 0x1b + i;
          e[0x58] = 0x20; // not drawn
          await emu.writeBytes(at + 4, e.subarray(4));
          await emu.write(at, 32, INERT_UPDATE);
          fillers.add(at);
        }
      };
      const hit = await chaseAndHit(emu, {
        pick: (es) => es.find((e) => e.update === DP.robe) ?? null,
        done: async (es) => es.some((e) => e.update === DP.update && e.state === 2),
        maxFrames: 3000,
      });
      if (!hit.done) throw new Error('fallback: no transformation');
      await emu.keys('none');
      // he flies to his spot (substate 1, 64 frames): fill every free slot, keep it full past the three attempts
      let failedAt = null;
      for (let f = 0; f < 400; f += 2) {
        await fill();
        must(await emu.run(2), 'fallback');
        const ram = await dpRam(emu);
        if (ram.state === 4 && failedAt === null) failedAt = f;
        if (failedAt !== null && f - failedAt > 10) break;
      }
      for (const at of fillers) await emu.write(at, 32, 0);
      const ramF = await dpRam(emu);
      let st3 = false;
      for (let f = 0; f < 700 && !st3; f += 2) {
        must(await emu.run(2), 'fallback transformation');
        c = await census(emu);
        st3 = !!c.orig && c.orig.state >= 3;
      }
      must(await emu.run(4), 'settle');
      c = await census(emu);
      rep.fallback = { fillers: fillers.size, failedAt, ram: ramF, copies: c.copies.length, origState: c.orig?.state, scythes: c.orig ? c.linked(DP.scythe, c.orig).length : 0 };
      checks['fallback.refusedThreeTimes'] = fillers.size > 0 && ramF.state === 4 && ramF.status === 4 && ramF.tries === o.tries && c.copies.length === 0;
      checks['fallback.firstUnharmed'] = st3 && c.linked(DP.scythe, c.orig).length === 2;
      await toughen(emu);
      const a = await killOne(c.orig.addr, `${name}-fallback`);
      await watch(a.rw, 900, async () => !fightOn(await globals(emu)) && a.rw.seen.orb.size > 0 && a.rw.seen.soul.size > 0);
      const g = await globals(emu);
      rep.fallback.kill = { died: a.died, orbs: a.rw.seen.orb.size, souls: a.rw.seen.soul.size, ram: await dpRam(emu), flag: flagSet(g), fight: fightOn(g) };
      checks['fallback.vanillaRewards'] = a.died && a.rw.seen.orb.size === 1 && a.rw.seen.soul.size === 1 && flagSet(g) && !fightOn(g);
    }

    if (plans.includes('kill') && !o.double) {
      await load(p2State);
      const c = await census(emu);
      const x0 = o.speed ? (await dpRam(emu)).xTotal : null;
      const a = await killOne(c.orig.addr, `${name}-kill`);
      // his death sequence at normal speed: no extra update from his state 7 on
      const xAt7 = o.speed ? (await dpRam(emu)).xTotal : null;
      let goneAfter = null;
      await watch(a.rw, 900, async () => {
        if (goneAfter === null && !(await census(emu)).bodies.length) goneAfter = true;
        return !fightOn(await globals(emu)) && a.rw.seen.orb.size > 0 && a.rw.seen.soul.size > 0;
      });
      const g = await globals(emu);
      const xEnd = o.speed ? (await dpRam(emu)).xTotal : null;
      rep.kill = { died: a.died, orbs: a.rw.seen.orb.size, souls: a.rw.seen.soul.size, flag: flagSet(g), fight: fightOn(g), extraBefore: x0, extraAtKill: xAt7, extraEnd: xEnd };
      checks['kill.oneOrbAndSoul'] = a.died && a.rw.seen.orb.size === 1 && a.rw.seen.soul.size === 1 && flagSet(g) && !fightOn(g);
      if (o.speed) checks['kill.noExtraUpdatesWhileDying'] = xEnd === xAt7;
    }

    const pick = rep.screenshots.filter((f) => !/-long-0[2-5]/.test(f)).slice(0, 20);
    rep.montage = montage(path.join(outDir, `${name}-montage.png`), pick, 4);
  } catch (e) {
    rep.error = e.stack || e.message;
    try {
      await shot(`${name}-error.png`);
    } catch {
      /* runner gone */
    }
  } finally {
    rep.emulator = await emu.close();
  }
  // (the fallback plan fills every free room slot on purpose: the high-water mark before it counts)
  const sl = rep.emulator?.slots;
  const hw = rep.slotsBeforeFallback ?? sl;
  checks.slotsUnderLimits = !!sl && !!hw && hw.roomMax < sl.roomLimit && hw.particlesMax < sl.particleLimit;
  checks.noWatchdogEvent = rep.emulator?.result === 'ok';
  rep.pass = !rep.error && Object.values(checks).every(Boolean);
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const roms = args.dir ? fs.readdirSync(args.dir).filter((f) => /^dp-.*\.gba$/.test(f)).map((f) => path.join(args.dir, f)) : [].concat(args.rom);
  (async () => {
    const reports = [];
    for (const rom of roms) {
      const r = await runDeathPhase2Smoke({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
      reports.push(r);
      console.log(JSON.stringify({ rom: path.basename(rom), pass: r.pass, checks: r.checks, error: r.error, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, frames: r.emulator.frames, slots: r.emulator.slots }, montage: r.montage }));
    }
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(reports, null, 1));
    process.exitCode = reports.every((r) => r.pass) ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
