#!/usr/bin/env node
// tools/emu/scripts/gym-chord.mjs - the DiamondSoul boss gym's in-game controls, played with the pad in the
// window-free emulator (tools/emu): hold L+R until the chord arms, step the target with Right / Left, teleport with
// Down, refill with A, switch the other DiamondSoul hooks off and on with B, walk into the boss and set its test HP
// with Up. Also checks the auto teleport of a ROM built with --auto (gym-roms.mjs).
//
//   node tools/emu/scripts/gym-chord.mjs --rom <gym-*.gba> [--meta <json>] [--out <dir>] [--steps 3] [--json <file>]
//   node tools/emu/scripts/gym-chord.mjs --rom <gym-auto-*.gba> --auto <target>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { inControl, newGameToControl, roomPointer, waitForControl } from './aos-flow.mjs';
import { GYM, GYM_TARGETS, bossEntities } from './gym-matrix.mjs';

const GYM_RAM = { hold: 0x0203f081, armed: 0x0203f082, target: 0x0203f083, auto: 0x0203f085, lastAction: 0x0203f087, hookOffFlag: 0x0203f096 };
const CORE_HOOKOFF = 0x0203f024;
const ENEMY_IDS = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45, headhunter: 0x6a, julius: 0x6e, death: 0x6b, legion: 0x6c, balore: 0x6d, graham: 0x6f, chaos: 0x70, chaosCore: 0x70 };

function must(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  return reply;
}

/** Holds `held` and taps `key` on top of it for `frames` frames, then holds `held` again for `after` frames. */
async function tap(emu, held, key, frames = 3, after = 6) {
  await emu.keys(`${held}+${key}`);
  must(await emu.run(frames), `tap ${key}`);
  await emu.keys(held);
  return must(await emu.run(after), `after ${key}`);
}

export async function runGymChord(opts) {
  const rom = path.resolve(opts.rom);
  const metaFile = opts.meta ? path.resolve(opts.meta) : rom.replace(/\.gba$/i, '.json');
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : null;
  const name = path.basename(rom, path.extname(rom));
  const outDir = path.resolve(opts.out || path.join(path.dirname(rom), `${name}-chord`));
  fs.mkdirSync(outDir, { recursive: true });
  const emu = await AosEmu.start({ rom, outDir });
  const checks = {};
  const shots = [];
  const shot = async (n) => {
    const f = `${name}-chord-${n}.png`;
    await emu.screenshot(f);
    shots.push(emu.out(f));
  };
  const report = { rom, crc32: emu.ready.crc32, checks, screenshots: shots };
  try {
    if (opts.auto) {
      // auto teleport: a new game ends in front of the target without any input to the gym
      const index = GYM_TARGETS.indexOf(String(opts.auto));
      const t = meta?.targets?.[index];
      const flow = await newGameToControl(emu);
      let st = flow.status.aos;
      const want = t ? await roomPointer(emu, ...t.room.split(':').map(Number)) : null;
      for (let i = 0; i < 40 && want !== null && parseInt(st.room, 16) !== want; i++) {
        const r = must(await emu.run(30), 'auto teleport');
        st = r.status.aos;
        if (!inControl(st)) st = (await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 })).status.aos;
      }
      await shot('auto');
      checks.autoTeleported = want !== null && parseInt(st.room, 16) === want;
      checks.autoCleared = (await emu.read(GYM_RAM.auto, 8)) === 0;
      report.arrived = { room: st.room, area: st.area, roomIdx: st.roomIdx, x: st.player.roomX, y: st.player.roomY, level: st.level, weapon: st.weapon };
      return report;
    }
    const flow = await newGameToControl(emu);
    const start = flow.status.aos;
    // arm: L+R for the chord's 30 frames
    await emu.keys('L+R');
    must(await emu.run(10), 'hold L+R');
    checks.notArmedEarly = (await emu.read(GYM_RAM.armed, 8)) === 0;
    must(await emu.run(30), 'hold L+R');
    checks.armed = (await emu.read(GYM_RAM.armed, 8)) === 1;
    await shot('1-armed');
    // step the target with Right (and once back with Left)
    const steps = Number(opts.steps ?? 3);
    for (let i = 0; i < steps + 1; i++) await tap(emu, 'L+R', 'RIGHT');
    await tap(emu, 'L+R', 'LEFT');
    const target = await emu.read(GYM_RAM.target, 8);
    checks.stepped = target === steps;
    await shot('2-target');
    // A: refill
    await emu.write(AOS.hp, 16, 10);
    await tap(emu, 'L+R', 'A');
    checks.refilled = (await emu.read(AOS.hp, 16)) === (await emu.read(AOS.maxHp, 16));
    // B: every other DiamondSoul hook off, then on again
    await tap(emu, 'L+R', 'B');
    checks.hooksOff = (await emu.read(CORE_HOOKOFF, 16)) === 0xfffe && (await emu.read(GYM_RAM.hookOffFlag, 8)) === 1;
    await tap(emu, 'L+R', 'B');
    checks.hooksOn = (await emu.read(CORE_HOOKOFF, 16)) === 0 && (await emu.read(GYM_RAM.hookOffFlag, 8)) === 0;
    // Up outside a fight: refused (no fight)
    await tap(emu, 'L+R', 'UP');
    checks.upRefusedOutsideFight = (await emu.read(GYM.lastResult, 8)) === 6;
    // Down: teleport in front of the selected target
    const id = GYM_TARGETS[target];
    const t = meta?.targets?.[target];
    await tap(emu, 'L+R', 'DOWN', 3, 2);
    await emu.keys('none');
    const want = t ? await roomPointer(emu, ...t.room.split(':').map(Number)) : null;
    if (want !== null) must(await emu.until(AOS.room, 32, '==', want, 600), 'teleport');
    const ctl = await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
    const a = ctl.status.aos;
    checks.teleported = want !== null && parseInt(a.room, 16) === want && parseInt(a.room, 16) !== parseInt(start.room, 16);
    checks.goCount = (await emu.read(GYM.goCount, 16)) === 1;
    await shot('3-arrived');
    report.arrived = { id, room: a.room, area: a.area, roomIdx: a.roomIdx, x: a.player.roomX, y: a.player.roomY, level: a.level, weapon: a.weapon, bossFlags: a.bossFlags };
    // walk through the boss door, then Up during the fight
    if (t?.doorX != null && t.bossRoom) {
      const bossPtr = await roomPointer(emu, ...t.bossRoom.split(':').map(Number));
      const dir = t.doorX < t.x ? 'LEFT' : 'RIGHT';
      await emu.keys(dir);
      for (let i = 0; i < 90 && parseInt((await emu.status()).aos.room, 16) !== bossPtr; i++) {
        const r = must(await emu.run(10), 'walk to the boss');
        if (i % 6 === 5) {
          await emu.keys(`${dir}+A`);
          must(await emu.run(12), 'jump');
          await emu.keys(dir);
        }
        if (!r.status.aos) break;
      }
      for (let i = 0; i < 40; i++) {
        const st = (await emu.status()).aos;
        if (st.bossFight && (await bossEntities(emu, ENEMY_IDS[id])).some((b) => b.hp > 0)) break;
        if (!inControl(st)) {
          await emu.keys('none');
          must(await emu.press('A', 2, 10), 'dialogue');
          await emu.keys(dir);
        } else must(await emu.run(16), 'into the room');
      }
      await emu.keys('none');
      // a boss intro can freeze the room's entities (GlobalFlags 0x80): the DiamondSoul hooks (the HP display's
      // update) do not run then; wait until the core's in-game tick counter moves again
      for (let i = 0, t0 = await emu.read(0x0203f01c, 32); i < 60; i++) {
        must(await emu.run(10), 'boss intro');
        const t1 = await emu.read(0x0203f01c, 32);
        if (t1 >= t0 + 10) break;
        t0 = t1;
      }
      await emu.keys('L+R');
      must(await emu.run(36), 'arm in the fight');
      await tap(emu, 'L+R', 'UP');
      await emu.keys('none');
      const boss = await bossEntities(emu, ENEMY_IDS[id]);
      report.upInFight = { result: await emu.read(GYM.lastResult, 8), action: await emu.read(GYM_RAM.lastAction, 8), armed: await emu.read(GYM_RAM.armed, 8), status: (await emu.status()).aos };
      checks.bossHpSet = (await emu.read(GYM.lastResult, 8)) === 0 && boss.some((b) => b.hp === 50);
      checks.downRefusedInFight = null;
      await emu.keys('L+R');
      must(await emu.run(36), 'arm again');
      await tap(emu, 'L+R', 'DOWN');
      await emu.keys('none');
      checks.downRefusedInFight = (await emu.read(GYM.lastResult, 8)) === 1;
      await shot('4-fight');
      report.boss = boss;
    }
  } finally {
    report.emulator = await emu.close();
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) args[k] = true;
    else {
      args[k] = v;
      i++;
    }
  }
  runGymChord(args).then(
    (r) => {
      r.pass = Object.values(r.checks).every((v) => v === true) && r.emulator?.result === 'ok';
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      console.log(JSON.stringify({ pass: r.pass, checks: r.checks, arrived: r.arrived, upInFight: r.upInFight && { result: r.upInFight.result, action: r.upInFight.action, armed: r.upInFight.armed, gf: r.upInFight.status.globalFlags, room: r.upInFight.status.room, ms: r.upInFight.status.menuState, lock: r.upInFight.status.inputLock }, boss: r.boss && r.boss.filter((b) => b.hp > 0), emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail } }, null, 1));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
