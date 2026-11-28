#!/usr/bin/env node
// tools/emu/scripts/gym-matrix.mjs - DiamondSoul boss gym smoke test in the window-free emulator (tools/emu).
// For every gym target of a DiamondSoul TEST BUILD (made by gym-roms.mjs): from one new-game savestate, write the
// gym mailbox (0x0203F0F0: cmd 1, arg0 = target, arg1 = tier), wait for the teleport, check where Soma stands and
// what he carries, walk through the boss door, wait until the boss fight starts (GlobalFlags & 2, the boss entity
// alive), let it run, try the "boss to test HP" command, and screenshot each step. Any watchdog failure (crash,
// hang, reset) fails the target.
//
//   node tools/emu/scripts/gym-matrix.mjs --rom <gym-*.gba> [--meta <gym-*.json>] [--out <dir>] [--targets a,b]
//        [--tier early|mid|late|weak|stage] [--fight-frames N] [--fight-chunk N] [--json <report.json>] [--no-god]
//
// --meta defaults to the ROM path with .json (gym-roms.mjs writes it); it gives each target's boss room and position.
// The ROM must come from gym-roms.mjs (or the app with the DEBUG boss gym on); output goes to --out (scratchpad).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { openFightStates } from '../cache/fight-states.mjs';
import { inControl, newGameToControl, roomPointer, waitForControl } from './aos-flow.mjs';

export const GYM = {
  ram: 0x0203f080,
  init: 0x0203f080,
  lastResult: 0x0203f086,
  goCount: 0x0203f08c,
  lastTier: 0x0203f08f,
  levelUps: 0x0203f094,
  hpSet: 0x0203f095,
  mailbox: 0x0203f0f0,
  resultCmd: 0x0203f0f8,
  result: 0x0203f0f9,
  resultSeq: 0x0203f0fa,
};
export const GYM_TARGETS = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'headhunter', 'julius', 'death', 'legion', 'balore', 'graham', 'chaos', 'chaosCore'];
export const GYM_TIER_CODES = { early: 0, mid: 1, late: 2, weak: 3, stage: 4 };
export const GYM_RESULTS = ['ok', 'boss fight running', 'busy', 'player dead', 'Julius mode', 'no such target', 'no fight', 'no boss entity', 'bad argument', 'unknown command'];
const ENEMY_IDS = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45, headhunter: 0x6a, julius: 0x6e, death: 0x6b, legion: 0x6c, balore: 0x6d, graham: 0x6f, chaos: 0x70, chaosCore: 0x70 };
const ROOM_SLOT0 = 0x020012d0;
const ROOM_SLOTS = 0x2e;
const ENTITY = 0x84;
const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

/** Room entities with the given enemy id (+0x36) that are alive (update pointer set). */
export async function bossEntities(emu, enemyId) {
  const buf = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
  const out = [];
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    const update = buf.readUInt32LE(o);
    if (!update || buf[o + 0x36] !== enemyId) continue;
    out.push({ slot: 0x1b + i, update: hex(update), state: buf[o + 0x0a], hp: buf.readInt16LE(o + 0x34) });
  }
  return out;
}

/** Writes the mailbox and waits until it is consumed; returns { consumed, result, resultText }. */
export async function mailbox(emu, cmd, { arg0 = 0, arg1 = 0, arg2 = 0, waitFrames = 120 } = {}) {
  const r = await emu.mailbox({ cmd, arg0, arg1, arg2, waitFrames });
  const result = await emu.read(GYM.result, 8);
  return { consumed: !!r.consumed, result, resultText: GYM_RESULTS[result] ?? String(result), frame: r.frame };
}

function must(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  return reply;
}

/**
 * Holds a direction until the room changes to `toRoom` (or maxFrames); returns true when it did. Some boss doors
 * stand one step above the antechamber's floor (4:6, 7:36): when Soma stops moving, he jumps while walking on.
 */
async function walkInto(emu, dir, toRoom, maxFrames = 900) {
  await emu.keys(dir);
  let spent = 0;
  let lastX = null;
  let still = 0;
  while (spent < maxFrames) {
    const r = must(await emu.run(10), `walk ${dir}`);
    spent += 10;
    const a = r.status.aos;
    if (parseInt(a.room, 16) === toRoom) break;
    still = a.player.roomX === lastX && a.menuState === 1 ? still + 1 : 0;
    lastX = a.player.roomX;
    if (still >= 2) {
      await emu.keys(`${dir}+A`);
      must(await emu.run(12), `jump ${dir}`);
      await emu.keys(dir);
      spent += 12;
      still = 0;
    }
  }
  await emu.keys('none');
  const st = await emu.status();
  return parseInt(st.aos.room, 16) === toRoom;
}

/**
 * Waits for GlobalFlags & 2 (boss fight) and a live boss entity; advances dialogue with A and nudges Soma further in
 * with `dir` (a boss outside the camera's view is loaded only when Soma comes closer, e.g. Great Armor).
 */
async function waitForFight(emu, dir, enemyId, maxFrames = 4800) {
  let spent = 0;
  let nudges = 0;
  while (spent < maxFrames) {
    const st = await emu.status();
    if (st.aos.bossFight && (await bossEntities(emu, enemyId)).some((b) => b.hp > 0)) return { fight: true, frames: spent };
    let r;
    if (st.aos.menuState === 6) r = await emu.press('B', 4, 20);
    else if (!inControl(st.aos)) r = await emu.press('A', 2, 10);
    else if ((spent > 240 || st.aos.bossFight) && nudges < 24) {
      nudges++;
      await emu.keys(dir);
      r = await emu.run(16);
      await emu.keys('none');
    } else r = await emu.run(10);
    must(r, 'wait for the fight');
    spent += r.ran ?? 10;
  }
  return { fight: false, frames: spent };
}

/** The report fields a walk-in sets (what a stored fight start brings back). */
const WALK_IN_FIELDS = ['god', 'mailbox', 'arrived', 'arrivedOk', 'enteredBossRoom', 'fight'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, structuredClone(o[k])]));

/**
 * From the control state to the running boss fight: god mode, the gym mailbox (target, loadout tier), the teleport,
 * control, the arrival screenshot, the walk through the boss door, the fight start and its screenshot. Sets the
 * report fields as it goes; returns { ok, dir, f } (ok false: rec.error says why).
 */
async function walkIn(emu, rec, { t, id, index, tier, god, shotName }) {
  if (god) rec.god = await mailbox(emu, 'god', { arg0: 1 });
  const mb = await mailbox(emu, 'gym', { arg0: index, arg1: tier });
  rec.mailbox = mb;
  if (!mb.consumed || mb.result !== 0) {
    rec.error = `mailbox: ${mb.consumed ? mb.resultText : 'not consumed (no gym in this ROM?)'}`;
    return { ok: false };
  }
  const [sector, room] = (t?.room ?? '').split(':').map(Number);
  const want = t ? await roomPointer(emu, sector, room) : null;
  if (want !== null) must(await emu.until(AOS.room, 32, '==', want, 600), 'teleport: room change');
  const ctl = await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  const a = ctl.status.aos;
  const shot1 = shotName('1-arrived');
  await emu.screenshot(shot1);
  rec.screenshots.push(emu.out(shot1));
  rec.arrived = {
    room: a.room, area: a.area, roomIdx: a.roomIdx, x: a.player.roomX, y: a.player.roomY, grounded: a.player.grounded,
    level: a.level, hp: a.hp, maxHp: a.maxHp, mp: a.mp, maxMp: a.maxMp, weapon: a.weapon, bossFlags: a.bossFlags,
    gymTier: await emu.read(GYM.lastTier, 8), levelUps: await emu.read(GYM.levelUps, 8),
    equip: [...(await emu.readBytes(0x02013268, 6))], abilities: [...(await emu.readBytes(0x02013392, 5))],
  };
  rec.arrivedOk = want === null || parseInt(a.room, 16) === want;
  // Chaos and an inside placement (Julius) start in the boss room; otherwise walk towards the boss door
  const direct = t?.method === 'direct' || t?.method === 'inside';
  const toDoor = t?.doorX != null ? (t.doorX < t.x ? 'LEFT' : 'RIGHT') : (t?.x ?? 0) % 256 < 128 ? 'LEFT' : 'RIGHT';
  const dir = t?.method === 'inside' ? (toDoor === 'LEFT' ? 'RIGHT' : 'LEFT') : toDoor; // inside: towards the boss
  if (!direct && t?.bossRoom) {
    const [bs, br] = t.bossRoom.split(':').map(Number);
    const bossPtr = await roomPointer(emu, bs, br);
    rec.enteredBossRoom = await walkInto(emu, dir, bossPtr);
    if (!rec.enteredBossRoom) {
      rec.error = 'did not reach the boss room through the door';
      const shot = shotName('2-door');
      await emu.screenshot(shot);
      rec.screenshots.push(emu.out(shot));
      return { ok: false };
    }
  }
  const f = await waitForFight(emu, dir, ENEMY_IDS[id]);
  rec.fight = f;
  const shot2 = shotName('2-fight');
  await emu.screenshot(shot2);
  rec.screenshots.push(emu.out(shot2));
  return { ok: true, dir, f };
}

export async function runGymMatrix(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runGymMatrix', args: opts }, () => runGymMatrixLive(opts));
}

async function runGymMatrixLive(opts) {
  const rom = path.resolve(opts.rom);
  const metaFile = opts.meta ? path.resolve(opts.meta) : rom.replace(/\.gba$/i, '.json');
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : null;
  const name = path.basename(rom, path.extname(rom));
  const outDir = path.resolve(opts.out || path.join(path.dirname(rom), `${name}-emu`));
  fs.mkdirSync(outDir, { recursive: true });
  const wanted = opts.targets ? String(opts.targets).split(',') : GYM_TARGETS;
  const tier = GYM_TIER_CODES[opts.tier || 'stage'];
  if (tier === undefined) throw new Error(`--tier must be one of ${Object.keys(GYM_TIER_CODES).join(', ')}`);
  const fightFrames = Number(opts['fight-frames'] ?? 300);
  const emu = await AosEmu.start({ rom, outDir });
  const report = { rom, crc32: emu.ready.crc32, outDir, tier: opts.tier || 'stage', targets: [] };
  try {
    const flow = await newGameToControl(emu, { reuse: true });
    report.newGame = { controlFrame: flow.controlFrame, room: flow.status.aos.room, ds: flow.status.aos.ds };
    report.gymRam = { init: await emu.read(GYM.init, 8), magic: flow.status.aos.ds.magic };
    await emu.saveState(`${name}-control.state`);
    // the fight-start state cache: quick tier only (null otherwise: every walk-in is played)
    const fights = openFightStates(emu, { code: fileURLToPath(import.meta.url) });
    for (const id of wanted) {
      const index = GYM_TARGETS.indexOf(id);
      if (index < 0) throw new Error(`unknown target ${id}`);
      const t = meta?.targets?.[index] ?? null;
      const rec = { id, index, expected: t && { room: t.room, x: t.x, y: t.y, door: t.doorX ?? null, method: t.method, bossRoom: t.bossRoom }, pass: false, screenshots: [] };
      report.targets.push(rec);
      try {
        await emu.loadState(`${name}-control.state`);
        await emu.clearFail();
        // the walk-in: played live, or (quick tier only) loaded from the fight-start state an earlier live walk-in from
        // exactly this machine and runner state saved (tools/emu/cache/fight-states.mjs)
        const shotName = (suffix) => `${name}-${String(index).padStart(2, '0')}-${id}-${suffix}.png`;
        const inputs = { target: id, index, tier, god: opts.god !== false, meta: t };
        const entry = fights ? await fights.begin(inputs) : null;
        let w;
        if (entry?.hit && !entry.verify) {
          const stored = await fights.load(entry, [shotName('1-arrived'), shotName('2-fight')]);
          Object.assign(rec, stored.rec);
          rec.screenshots.push(emu.out(shotName('1-arrived')), emu.out(shotName('2-fight')));
          w = { ok: true, dir: stored.dir, f: rec.fight };
        } else {
          w = await walkIn(emu, rec, { t, id, index, tier, god: opts.god !== false, shotName });
          if (entry) {
            const reached = w.ok && !!w.f?.fight;
            const fields = reached ? { rec: pick(rec, WALK_IN_FIELDS), dir: w.dir } : null;
            await fights.finish(entry, fields, reached ? [shotName('1-arrived'), shotName('2-fight')] : [], reached);
          }
        }
        if (!w.ok) continue;
        const { dir, f } = w;
        if (!f.fight) {
          rec.error = 'the boss fight did not start';
          rec.status = (await emu.status()).aos;
          continue;
        }
        // the fight runs in chunks; opts.sample (programmatic use, e.g. diamond-all-smoke.mjs) is called before the
        // first chunk (done 0) and after each one, and may read RAM, write harness values or take screenshots. With
        // opts.fightFramesFor(id) a target gets its own budget (`limit` in the sample context), and a sample call that
        // returns 'stop' ends the fight early (the quick tier of diamond-all-smoke.mjs; tools/emu/tier.mjs).
        const chunk = Math.max(1, Number(opts['fight-chunk'] ?? fightFrames));
        const limit = typeof opts.fightFramesFor === 'function' ? opts.fightFramesFor(id, fightFrames) : fightFrames;
        const ctx = { id, index, enemyId: ENEMY_IDS[id], name, dir, limit, shot: async (suffix) => {
          const file = shotName(suffix);
          await emu.screenshot(file);
          rec.screenshots.push(emu.out(file));
          return emu.out(file);
        } };
        let stop = false;
        if (opts.sample) stop = (await opts.sample(emu, rec, { ...ctx, done: 0 })) === 'stop';
        for (let done = 0; done < limit && !stop; ) {
          const n = Math.min(chunk, limit - done);
          must(await emu.run(n), 'fight runs');
          done += n;
          if (opts.sample) stop = (await opts.sample(emu, rec, { ...ctx, done })) === 'stop';
        }
        rec.boss = await bossEntities(emu, ENEMY_IDS[id]);
        const shot3 = `${name}-${String(index).padStart(2, '0')}-${id}-3-fighting.png`;
        await emu.screenshot(shot3);
        rec.screenshots.push(emu.out(shot3));
        const hp = await mailbox(emu, 'bossHp', { arg1: 0 });
        rec.bossHp = { ...hp, changed: await emu.read(GYM.hpSet, 8), after: await bossEntities(emu, ENEMY_IDS[id]) };
        const st = await emu.status();
        rec.after = { bossFight: st.aos.bossFight, hp: st.aos.hp, slots: st.aos.slots };
        rec.pass = rec.arrivedOk && f.fight && rec.boss.some((b) => b.hp > 0) && hp.consumed && hp.result === 0 && !st.fail;
      } catch (e) {
        rec.error = e.message;
        try {
          const shot = `${name}-${String(index).padStart(2, '0')}-${id}-error.png`;
          await emu.screenshot(shot);
          rec.screenshots.push(emu.out(shot));
        } catch {
          /* runner gone */
        }
      }
    }
  } finally {
    report.emulator = await emu.close();
  }
  report.pass = report.targets.length > 0 && report.targets.every((t) => t.pass) && report.emulator?.result === 'ok';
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
  if (args['no-god']) args.god = false;
  runGymMatrix(args).then(
    (r) => {
      const summary = {
        rom: r.rom, crc32: r.crc32, pass: r.pass, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, frames: r.emulator.frames, slots: r.emulator.slots },
        targets: r.targets.map((t) => ({ id: t.id, pass: t.pass, error: t.error, room: t.arrived?.room && `${t.arrived.area}:${t.arrived.roomIdx} (${t.arrived.x},${t.arrived.y})`, level: t.arrived?.level, fightAfter: t.fight?.frames, boss: t.boss, bossHp: t.bossHp && t.bossHp.resultText })),
      };
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      console.log(JSON.stringify(summary, null, 1));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
