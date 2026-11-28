#!/usr/bin/env node
// tools/emu/scripts/doubleHeadhunter-smoke.mjs - emulator smoke test of "Double Headhunter" (DiamondSoul mod
// doubleHeadhunter, experimental) in the window-free emulator (tools/emu). For a test-build ROM made by
// doubleHeadhunter-roms.mjs (gym + doubleHeadhunter):
//   setup    new game, god mode (gym mailbox), gym route to Headhunter's antechamber, through her door; her intro
//            (Soma walked in, input locked) runs;
//   copy     start mode: within 600 frames of her intro's end exactly one second Headhunter (uid 0x3E, var A 1) with
//            the copy's HP, her intro already done (no second walk-in: no forced input for 120 frames), not on top of
//            Soma; below50 mode: nothing for 300 frames, then (RAM write: the first below half her HP) the copy;
//   long     3600 frames with both fighting; the bot drops the copy's first form (HP 3, then hits): her next form's
//            refill is cut back to the copy's share (at 100 %, the default, the refill is her share: never above it,
//            nothing cut); resources (room and particle slots, affine matrices) sampled;
//   first    one Headhunter (HP kept at 3 through her forms, the bot hits her) dies: with the gate no orb, no soul,
//            BossFlags bit 4 clear, the fight bit on, the gate held 2 calls (orb + soul) back; she is gone; the room
//            is as it was (BG2 = the shelf of heads, 0x03002CB0 & 0x400, still on; her event bit 0x02000348 &
//            0x40000 still clear; the music unchanged);
//   last     the other one dies: exactly one orb and one soul, BossFlags bit 4 set, the fight bit off (gate: 2
//            passed), the shelf off and the event bit set as after a vanilla kill;
//   reverse  (from the savestate with both up) the original first, then the copy;
// nogate (test option) ROMs: the first kill gives its orb and soul and sets BossFlags (vanilla rewards per kill).
//
//   node tools/emu/scripts/doubleHeadhunter-smoke.mjs --rom <dh-*.gba> [--out <dir>] [--json <file>] [--long 3600]
//   node tools/emu/scripts/doubleHeadhunter-smoke.mjs --dir <dir of dh-*.gba> [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import {
  GAME, chaseAndHit, enterBossRoom, gymTo, hex, montage, must, parseArgs, particleCount, popcount, readMeta, readOptions, roomEntities, safeOutDir, toughen, waitUntil,
} from './juliusTwin-lib.mjs';

export const DH = Object.freeze({
  ram: 0x0203f260,
  id: 0x6a,
  uid: 0x3e,
  update: 0x08081b11,
  flagBit: 4,
  dying: 2,
  rewards: { orb: 0x080d6b0d, soul: 0x080446d5 },
  bossctxGates: 0x0203f046,
  states: ['idle', 'wait', 'out', 'done', 'failed'],
  status: ['none', 'fight started', 'copy spawned', 'spawn refused, retrying', 'gave up', 'copy gone'],
});

export function readDhOptions(romFile) {
  const { bytes: b } = readOptions(romFile, 'doubleHeadhunter', 'dh_opts', 0x18);
  return {
    flags: b[0], gate: (b[0] & 2) !== 0, below50: (b[0] & 4) !== 0, pct: b[1], x: b.readInt16LE(2), xLeft: b.readInt16LE(4), xRight: b.readInt16LE(6),
    y: b.readInt16LE(8), clear: b[10], warmup: b[11], update: b.readUInt32LE(12), maxHp: b.readUInt16LE(16), copyHp: b.readUInt16LE(18), half: b.readUInt16LE(20),
  };
}

export async function dhRam(emu) {
  const b = await emu.readBytes(DH.ram, 0x10);
  return {
    state: b[0], stateText: DH.states[b[0]] ?? String(b[0]), status: b[1], statusText: DH.status[b[1]] ?? String(b[1]), tries: b[2],
    copy: b.readUInt32LE(4), lastHp: b.readInt16LE(8), scaled: b[10], held: b[12], passed: b[13], fights: b[14],
  };
}

export async function headhunters(emu) {
  const ents = (await roomEntities(emu)).filter((e) => e.id === DH.id && e.update === DH.update);
  return { orig: ents.find((e) => e.uid !== DH.uid) ?? null, copies: ents.filter((e) => e.uid === DH.uid), all: ents };
}

async function globals(emu) {
  return {
    bossFlags: await emu.read(AOS.bossFlags, 16), globalFlags: await emu.read(AOS.globalFlags, 32), song: await emu.read(GAME.song, 16),
    events348: await emu.read(GAME.events348, 32), dispcnt: await emu.read(GAME.dispcnt, 16), affine: popcount(await emu.read(GAME.affine, 32)),
    equip: [...(await emu.readBytes(GAME.equip, 6))], level: await emu.read(0x02013279, 8),
  };
}
const fightOn = (g) => (g.globalFlags & 2) !== 0;
const flagSet = (g) => ((g.bossFlags >> DH.flagBit) & 1) === 1;

/**
 * Kills one Headhunter (by address): her HP is kept at 3 through her forms while the bot hits her, until she enters
 * her death state; then watches up to 600 frames until she is gone, counting distinct reward entities (orb, soul).
 */
async function killOne(emu, addr, label, shot) {
  const seen = { orb: new Set(), soul: new Set() };
  const scanRewards = async () => {
    const buf = await emu.readBytes(0x02002a88, 135 * 0x84);
    for (let i = 0; i < 135; i++) {
      const u = buf.readUInt32LE(i * 0x84);
      if (u === DH.rewards.orb) seen.orb.add(i);
      if (u === DH.rewards.soul) seen.soul.add(i);
    }
  };
  const r = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === addr),
    done: async (es) => {
      await scanRewards();
      const h = es.find((e) => e.addr === addr);
      if (h && h.state !== DH.dying && h.hp > 3) await emu.write(addr + 0x34, 16, 3);
      return !h || h.state === DH.dying;
    },
    maxFrames: 6000,
  });
  await shot(`${label}-dying.png`);
  let goneAfter = null;
  for (let f = 0; f < 600; f += 2) {
    must(await emu.run(2), 'death');
    await scanRewards();
    if (goneAfter === null && !(await roomEntities(emu)).some((e) => e.addr === addr && e.id === DH.id && e.update === DH.update)) goneAfter = f + 2;
    if (goneAfter !== null && f - goneAfter > 120) break;
  }
  await shot(`${label}-after.png`);
  return { died: r.done, killFrames: r.frames, swings: r.swings, goneAfter, orbs: seen.orb.size, souls: seen.soul.size };
}

/** From the savestate with both Headhunters up: kill them in `order` ('copyFirst' | 'origFirst'). */
async function killBoth(emu, o, name, order, shot, checks, rep) {
  let h = await headhunters(emu);
  const first = order === 'copyFirst' ? h.copies[0] : h.orig;
  const second = order === 'copyFirst' ? h.orig : h.copies[0];
  const g0 = await globals(emu);
  const a = await killOne(emu, first.addr, `${name}-${order}-1`, shot);
  const g1 = await globals(emu);
  let ram = await dhRam(emu);
  h = await headhunters(emu);
  rep[`${order}.first`] = { ...a, ram, before: g0, after: g1, other: h.all.find((e) => e.addr === second.addr) ?? null };
  if (o.gate) {
    checks[`${order}.firstDies`] = a.died && a.goneAfter !== null;
    checks[`${order}.firstNoReward`] = a.orbs === 0 && a.souls === 0 && ram.held === 2 && ram.passed === 0;
    checks[`${order}.firstFightGoesOn`] = !flagSet(g1) && fightOn(g1) && h.all.some((e) => e.addr === second.addr && e.hp > 0);
  } else {
    checks[`${order}.firstVanillaReward`] = a.died && a.orbs === 1 && a.souls === 1 && flagSet(g1);
  }
  rep[`${order}.glitchWatch`] = {
    bg2Before: (g0.dispcnt & 0x400) !== 0, bg2After: (g1.dispcnt & 0x400) !== 0, event40000Before: (g0.events348 & 0x40000) !== 0,
    event40000After: (g1.events348 & 0x40000) !== 0, songBefore: g0.song, songAfter: g1.song,
  };
  if (!o.gate) return;
  // a held-back death leaves the room as it was: the shelf of heads (BG2) stays, her event bit stays clear, the music
  checks[`${order}.firstLeavesRoomAsItWas`] = (g1.dispcnt & 0x400) === (g0.dispcnt & 0x400) && (g1.events348 & 0x40000) === (g0.events348 & 0x40000) && g1.song === g0.song;
  // the epilogue of Create_BossOrb (QoL gear reset, Fuse BossLevels) waits for the last kill too. (Each kill still
  // gives her EXP through EnemyCheckDrops in her damage handler, so without BossLevels the level may rise: reported.)
  checks[`${order}.firstNoGearReset`] = g1.equip.join() === g0.equip.join();
  rep[`${order}.levels`] = { before: g0.level, afterFirst: g1.level };
  const b = await killOne(emu, second.addr, `${name}-${order}-2`, shot);
  let g2 = await globals(emu);
  for (let k = 0; k < 60 && fightOn(g2); k++) {
    must(await emu.run(10), 'fight bit off');
    g2 = await globals(emu);
  }
  ram = await dhRam(emu);
  rep[`${order}.last`] = { ...b, ram, after: g2 };
  rep[`${order}.levels`].afterLast = g2.level;
  rep[`${order}.gear`] = { before: g0.equip, afterFirst: g1.equip, afterLast: g2.equip };
  checks[`${order}.lastDies`] = b.died;
  checks[`${order}.exactlyOneOrbAndSoul`] = a.orbs + b.orbs === 1 && a.souls + b.souls === 1 && ram.passed === 2;
  checks[`${order}.fightEnds`] = flagSet(g2) && !fightOn(g2);
  // the last death ends the room like a vanilla kill: shelf of heads off, her event bit set
  checks[`${order}.lastLikeVanilla`] = (g2.dispcnt & 0x400) === 0 && (g2.events348 & 0x40000) !== 0;
}

export async function runHeadhunterSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runHeadhunterSmoke', args: opts }, () => runHeadhunterSmokeLive(opts));
}

async function runHeadhunterSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-smoke`));
  const o = readDhOptions(rom);
  const meta = readMeta(rom);
  const long = Number(opts.long ?? 3600);
  const checks = {};
  const rep = { rom, outDir, options: { ...o, update: hex(o.update) }, checks, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (file) => {
    await emu.screenshot(file);
    rep.screenshots.push(path.join(outDir, file));
  };
  try {
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${name}-control.state`);
    const a = await gymTo(emu, { target: 'headhunter', tier: opts.tier ?? 'stage', meta });
    rep.arrived = { target: a.target, room: a.status.aos.room };
    const dir = await enterBossRoom(emu, a.target);
    // her intro: wait until it is done (step 4) and the fight is open
    const w = await waitUntil(emu, async (ents, st) => st.bossFight && ents.some((e) => e.id === DH.id && e.uid !== DH.uid && e.intro >= 4) && st.inputLock === 0, { dir, maxFrames: 6000, nudge: false });
    if (!w.ok) throw new Error('Headhunter\'s intro did not end');
    await toughen(emu);
    rep.introDone = { frames: w.frames, ram: await dhRam(emu) };
    await shot(`${name}-0-intro-done.png`);
    let h = await headhunters(emu);
    if (o.below50) {
      must(await emu.run(300), 'below50: nothing yet');
      h = await headhunters(emu);
      checks.noCopyAboveHalf = h.copies.length === 0 && (await dhRam(emu)).state === 1;
      await emu.write(h.orig.addr + 0x34, 16, o.half - 10);
    }
    // the copy
    let spawnedAfter = null;
    for (let f = 0; f < 600 && spawnedAfter === null; f += 2) {
      must(await emu.run(2), 'copy');
      if ((await headhunters(emu)).copies.length) spawnedAfter = f + 2;
    }
    // a game frame can straddle the emulator's frame boundary (lag): let the spawning game frame finish
    must(await emu.run(2), 'settle');
    h = await headhunters(emu);
    const st0 = (await emu.status()).aos;
    const somaRoomX = st0.player.roomX;
    const cp = h.copies[0] ?? null;
    let forced = 0;
    let locked = 0;
    for (let f = 0; f < 120; f += 2) {
      must(await emu.run(2), 'no second intro');
      if ((await emu.read(DH.bossctxGates, 8)) & 0x08) forced++;
      if (emu.lastStatus.aos.inputLock) locked++;
    }
    let ram = await dhRam(emu);
    rep.copy = { spawnedAfter, somaRoomX, copy: cp && { x: cp.x, y: cp.y, hp: cp.hp, intro: cp.intro, state: cp.state, varA: cp.varA, uid: cp.uid }, orig: h.orig && { hp: h.orig.hp, x: h.orig.x }, forcedFrames: forced, lockedSamples: locked, ram };
    checks.copyAppearsOnce = spawnedAfter !== null && h.copies.length === 1;
    checks.copyFresh = !!cp && cp.hp === o.copyHp && cp.intro === 4 && cp.varA === 1 && ram.state === 2 && ram.status === 2;
    checks.noSecondIntro = forced === 0 && locked === 0;
    await shot(`${name}-1-copy.png`);
    must(await emu.run(60), 'copy materialises');
    await shot(`${name}-2-both.png`);
    await emu.saveState(`${name}-both.state`);

    // long run: both fight; the bot drops the copy's first form, then keeps attacking her
    h = await headhunters(emu);
    const copyAddr = h.copies[0].addr;
    await emu.write(copyAddr + 0x34, 16, 3);
    const max = { room: 0, particles: 0, affine: 0 };
    let overShare = 0;
    let refills = 0; // her HP rose by itself: a form change refilled it (harness top-ups are not counted)
    let lastCopyHp = 3;
    let k = 0;
    const r = await chaseAndHit(emu, {
      pick: (es) => es.find((e) => e.addr === copyAddr) ?? es.find((e) => e.id === DH.id),
      maxFrames: long,
      done: async (es, st, n) => {
        const c = es.find((e) => e.addr === copyAddr && e.id === DH.id);
        if (c) {
          if (c.hp > lastCopyHp) {
            refills++;
            if (c.hp > o.copyHp) overShare++;
          }
          lastCopyHp = c.hp;
          // harness: the copy must not die in this phase (her fall is tested next); after her first form change she is
          // kept above 0 (with a share below 100 % the module has cut that refill: scaled; at 100 % nothing is cut)
          if (c.hp > 0 && c.hp < 40 && (refills >= 1 || (await dhRam(emu)).scaled >= 1)) {
            await emu.write(copyAddr + 0x34, 16, o.copyHp);
            lastCopyHp = o.copyHp;
          }
        }
        const og = es.find((e) => e.id === DH.id && e.uid !== DH.uid);
        if (og && og.hp > 0 && og.hp < 40) await emu.write(og.addr + 0x34, 16, o.maxHp); // harness: stray swings must not end her here
        const s = emu.lastStatus.aos.slots;
        max.room = Math.max(max.room, s.room);
        max.particles = Math.max(max.particles, s.particles);
        if (n % 16 < 2) max.affine = Math.max(max.affine, popcount(await emu.read(GAME.affine, 32)));
        if (Math.floor(n / 600) > k) {
          k = Math.floor(n / 600);
          await shot(`${name}-3-long-${String(k).padStart(2, '0')}.png`);
        }
        return false;
      },
    });
    ram = await dhRam(emu);
    h = await headhunters(emu);
    const gl = await globals(emu);
    rep.long = { frames: r.frames, swings: r.swings, max, overShare, refills, ram, copyHp: h.copies[0]?.hp, origHp: h.orig?.hp, globals: gl };
    checks.ranLong = r.frames >= long;
    // a form change was seen and her HP never went above her share; below 100 % the module cut the refill back
    checks.shareKeptAcrossForms = refills >= 1 && overShare === 0 && (o.copyHp >= o.maxHp || ram.scaled >= 1);
    checks.bothStillUp = h.copies.length === 1 && !!h.orig && !flagSet(gl) && fightOn(gl);
    checks.resourcesUnderLimits = max.room < 46 && max.particles < 135 && max.affine < 32;
    await emu.saveState(`${name}-long.state`);

    await killBoth(emu, o, name, 'copyFirst', shot, checks, rep);
    if (o.gate) {
      await emu.loadState(`${name}-both.state`);
      await emu.clearFail();
      await toughen(emu);
      await killBoth(emu, o, name, 'origFirst', shot, checks, rep);
    }
    const pick = rep.screenshots.filter((f) => !/-long-0[2-5]/.test(f)).slice(0, 16);
    rep.montage = montage(path.join(outDir, `${name}-montage.png`), pick, 4);
    rep.slots = (await emu.status()).aos.slots;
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
  const sl = rep.emulator?.slots;
  checks.slotsUnderLimits = !!sl && sl.roomMax < sl.roomLimit && sl.particlesMax < sl.particleLimit;
  checks.noWatchdogEvent = rep.emulator?.result === 'ok';
  rep.pass = !rep.error && Object.values(checks).every(Boolean);
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const roms = args.dir ? fs.readdirSync(args.dir).filter((f) => /^dh-.*\.gba$/.test(f)).map((f) => path.join(args.dir, f)) : [args.rom];
  (async () => {
    const reports = [];
    for (const rom of roms) {
      const r = await runHeadhunterSmoke({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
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
