#!/usr/bin/env node
// tools/emu/scripts/enemySpeed-shared-smoke.mjs - Plus or minus speed for the four boss types that are also common
// enemies (Creaking Skull 0x21, Manticore 0x36, Great Armor 0x3C, Big Golem 0x45) in the window-free emulator
// (tools/emu). One roll per type covers the common enemies and the boss (in its fight), with the same tag in the
// type's one name. ROMs: enemySpeed-roms.mjs --set shared (TEST BUILDS with the boss gym; the vanilla map and a Fuse
// enemy-rando seed: IronSoul + QoL, enemy=RandomPM20, dead-end boss shuffle) and --set ruleset (the DiamondSoul
// ruleset with the gym).
//
//   node tools/emu/scripts/enemySpeed-shared-smoke.mjs <part> --roms <dir> [--out <dir>] [--json <file>] [--frames N]
//        [--types creakingSkull,manticore,...] [--rooms key.where=spec,...] [--maps vanilla,fuse] [--rom-names a,b]
//        [--variants p5,p10,m10] (the rolled builds of mobs and bosses: SHARED_VARIANTS, default all three)
// parts:
//   records  (no emulator) every room record of the four types in es-base / es-fuse-base: the common enemies have
//            var A 0, the bosses var A != 0 and stand in the four boss rooms (also after Fuse's boss shuffle, which
//            swaps doors). Pass: exactly one boss record per type, in its vanilla boss room; every other record var A 0.
//   mobs     per type, its common enemy in a vanilla room (es-base vs es-shared-<type>-p5 / -p10 = only that type at
//            125 / 150 %, the faster range since 2026-10-22, and -m10 = 50 %) and in a room where Fuse placed it
//            (es-fuse-base vs es-fuse-<type>-p5 / -p10 / -m10): new game,
//            god mode, teleport next to it (MOB_ROOMS; Soma idle or pacing), --frames (2400) frames. Per run: the
//            entities of that id whose update is the enemy table's (the classified main entity), their var A, their
//            animation steps (+0x0D counts down once per update) per game frame and per emulated frame, the path length
//            per frame (room coordinates), the game frames per emulated frame (a room whose game loop overruns lags)
//            and the module's extra / skipped updates per game frame of a main entity. Pass: every instance var A 0
//            and the table's update (so the roll applies), the module's rate exactly k/20 (0.25 / 0.50 extra at 125 /
//            150 %, 0.50 skipped at 50 %, within 2 %), the speed ratio to the base run (animation steps per game frame)
//            within 0.06 of 1.25 / 1.50 / 0.50 (Manticore 0.1); the real-time and movement ratios are reported.
//   bosses   per map (--maps, default vanilla and fuse) and type: the unrolled build (es-base / es-fuse-base) and the
//            builds where only that type is rolled (es-shared-<type>-p5 / -p10 / -m10, es-fuse-<type>-..., the same
//            ROMs as mobs): gym to the boss (god mode), the walk-in sampled every frame, the popup (the bot hits the
//            boss), --frames (900) open-gate frames of the fight (the harness writes the boss's HP back when it falls
//            below half), the gym's B (mailbox toggle: 240 frames off, then on again), the gym's Up (mailbox bossHp 0:
//            the test HP), the kill (bossHp 1 and the bot), 400 frames after. Per frame: the gate as the game state
//            has it (fight bit, GlobalFlags & 0x281, the core's input stamp) and the module's own view (gate bit, off
//            bit, open-gate run, last processed frame), the module's boss counters, the boss's own entity (the typed
//            one, var A != 0: HP, state, animation clock), the name-box string, the equipped weapon (a marker written
//            before the kill, written again after each change: the QoL gear reset shows once per call), the particle
//            slots after the kill (the heal orb, update 0x080D6B0D). Pass (rolled builds): the boss entity has var A
//            != 0; its extra / skipped updates exactly k/20 of the frames the module could act (gate open for 3
//            frames in a row, the boss alive), within 3 %, before and after the toggle; no change in a frame whose 3
//            frames before had a closed gate (door freeze, walk-in, events), while the module is off, or once the
//            boss's HP is 0; no change of any other entity; its animation clock against the unrolled build (per AI
//            state) within 0.1 of 1.25 / 1.50 / 0.50; the death sequence as long as on the unrolled build; the popup the
//            type's own string 605 + id ending in +Sp / -Sp (unrolled: no tag); the kill: BossFlags bit, fight bit
//            off, one heal orb, the QoL gear reset exactly once on the Fuse (QoL) map and never on the vanilla map;
//            Up sets the test HP. Unrolled builds: the same fight with the module not installed (reference for the
//            clock, the death length and the kill).
//   popups   es-allplus (vanilla rooms) and es-fuse-allplus (Fuse rooms): hit a common enemy of each type; the popup
//            must show the type's own string 605 + id with the tag (the boss shows the same string, part bosses).
//            Screenshots and a montage of the name box (common enemies, then the bosses).
//   ruleset  (ROMs: --set ruleset) es-rs-<seed>-off / -allplus / -allminus (--rom-names to pick): per ROM and boss,
//            gym, walk-in, 1800 fight frames with the bot (the boss's HP written back when it falls below half),
//            then the kill. The swarm and the windy / bouncy arena the seed rolled run as in the ruleset. Per fight:
//            emulator failures, lag (game frames / emulated frames over the 1800 frames), the most room slots and
//            particles, swarm enemies alive (Ghost, Winged Skeleton, Medusa Head; our spawner left out), arena-effect
//            frames, the boss's extra / skipped updates per frame the module could act, changes in closed frames,
//            the kill (BossFlags bit, one heal orb, no swarm enemy left 60 frames after). Pass: no
//            emulator failure, the rolled builds' boss rate k/20 within 3 % (allplus 0.50 since 2026-10-22, when it
//            became 150 %; 0.25 before; allminus 0.50) and no change in closed frames, the kill on every ROM; lag is
//            reported against the -off build.
//   all      records, mobs, popups, bosses.
// Output (screenshots, montage, JSON) goes to --out (the scratchpad). Nothing is written into the project.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { inControl, newGameToControl, roomPointer, waitForControl } from './aos-flow.mjs';
import { GYM, mailbox } from './gym-matrix.mjs';
import { FLAG_BITS, gymTo, towardsBoss } from './roomEffects-lib.mjs';
import { GBA, decodeSpeedRam, hex, montage, readCamera, roomEntities, ROOM_SLOT0, ROOM_SLOTS, ENTITY, safeOutDir, SPD_RAM, SPD_RAM_SIZE } from './enemySpeed-lib.mjs';
import { SHARED } from './enemySpeed-roms.mjs';

const ENEMY_TABLE = 0x080e9644;
const STRING_TABLE = 0x08506b38;
const MSG_ID = 0x02000420;
const SHARED_IDS = [0x21, 0x36, 0x3c, 0x45];
const VANILLA_BOSS_ROOM = { 0x21: '0:10', 0x36: '1:6', 0x3c: '2:15', 0x45: '3:19' };
const DS_CORE = 0x0203f000;
const CORE_LASTOVR = 0x14;
const CORE_HOOKOFF = 0x24;
/** Room-effect RAM (0x0203F100) +0x02: the arena effect runs this frame. */
const RM_ACTIVE = 0x102;
const GF_CLOSED = 0x281;
/** src/engines/diamond/mods/enemySpeed.ts SHARED_BOSS_WARMUP: open-gate frames in a row before the boss changes. */
const WARMUP = 3;
/** Soma's equipped weapon (the QoL gear reset re-equips the starting weapon there). */
const EQUIPPED = 0x02013268;
/** Two weapons no seed starts with (late-game swords): the marker before the kill, then the other after each change. */
const WEAPON_MARKERS = [57, 58];
const PARTICLE_SLOT0 = 0x02002a88;
const PARTICLE_SLOTS = 135;
/** Create_BossOrb's heal orb (GetEntitySlot(0x49, 0xCF, 0x080D6B0D) at 0x080D6F88). */
const ORB_UPDATE = 0x080d6b0d;
/** Swarm enemies (Ghost, Winged Skeleton, Medusa Head). */
const SWARM_IDS = [0x0e, 0x14, 0x39];

function must(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  return reply;
}
const readMeta = (roms, n) => JSON.parse(fs.readFileSync(path.join(roms, `${n}.json`), 'utf8'));
const romBytes = (roms, n) => fs.readFileSync(path.join(roms, `${n}.gba`));
const u32 = (rom, a) => rom.readUInt32LE(a - GBA);
const tableUpdate = (rom, id) => u32(rom, ENEMY_TABLE + id * 0x24 + 4);
/** The text of string `sid` of a ROM (game string 01 00 .. 06 0A), readable. */
function stringText(rom, sid) {
  const p = u32(rom, STRING_TABLE + sid * 4);
  if (p < GBA || p >= GBA + rom.length) return null;
  let t = '';
  for (let k = 2; k < 64; k++) {
    const c = rom[p - GBA + k];
    if (c === 6 && rom[p - GBA + k + 1] === 10) return t;
    t += c >= 32 && c < 127 ? String.fromCharCode(c) : `<${c}>`;
  }
  return null;
}

async function startOn(romFile, outDir, label) {
  const emu = await AosEmu.start({ rom: romFile, outDir });
  await newGameToControl(emu, { reuse: true });
  const state = `${label}-control.state`;
  await emu.saveState(state);
  // the weapon a new game starts with (the QoL gear reset re-equips it)
  const starter = await emu.read(EQUIPPED, 8);
  return { emu, state, starter };
}

/** One frame with `keys`: status, speed RAM, room slots, camera, the message id. */
async function frame(emu, keys) {
  if (keys !== undefined) await emu.keys(keys);
  const r = must(await emu.run(1), 'step');
  const a = r.status.aos;
  return {
    f: a.fc,
    a,
    gf: parseInt(a.globalFlags, 16),
    fight: a.bossFight,
    bossFlags: parseInt(a.bossFlags, 16),
    spd: decodeSpeedRam(await emu.readBytes(SPD_RAM, SPD_RAM_SIZE)),
    ents: roomEntities(await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY)),
    cam: await readCamera(emu),
    msg: await emu.read(MSG_ID, 16),
  };
}

// ================================================================================================ records
export function runRecords({ roms }) {
  const report = { part: 'records', roms: [] };
  for (const n of ['es-base', 'es-fuse-base']) {
    const meta = readMeta(roms, n);
    const recs = meta.sharedRecords ?? [];
    const per = {};
    for (const id of SHARED_IDS) {
      const mine = recs.filter((r) => r.id === id);
      const bosses = mine.filter((r) => r.kind === 'boss');
      const commons = mine.filter((r) => r.kind === 'common');
      per[hex(id, 2)] = {
        bosses: bosses.map((r) => ({ room: `${r.sector}:${r.room}`, varA: r.varA })),
        commons: commons.length,
        commonRooms: [...new Set(commons.map((r) => `${r.sector}:${r.room}`))],
        deathConditional: mine.filter((r) => r.kind === 'deathConditional').length,
        pass: bosses.length === 1 && `${bosses[0].sector}:${bosses[0].room}` === VANILLA_BOSS_ROOM[id] && commons.every((r) => r.varA === 0) && commons.length > 0,
      };
    }
    report.roms.push({ rom: n, total: recs.length, types: per, pass: Object.values(per).every((x) => x.pass) });
  }
  report.pass = report.roms.every((r) => r.pass);
  return report;
}

// ================================================================================================ mobs
/**
 * The measured common enemy of each type: its vanilla room and a room where Fuse (IronSoul seed 7) placed it, as
 * "sector:room[#n][/input]" (#n = the n-th record of the type in that room, input = INPUTS key, default idle).
 * Override with --rooms key.where=spec,... (e.g. bigGolem.fuse=7:4/pace).
 */
export const MOB_ROOMS = {
  creakingSkull: { vanilla: '3:11', fuse: '3:18' },
  manticore: { vanilla: '5:9', fuse: '4:7' },
  greatArmor: { vanilla: '6:18', fuse: '5:4#1/pace' },
  bigGolem: { vanilla: '7:44/pace', fuse: '7:4/pace' },
};
const parseRoom = (spec) => {
  const m = /^(\d+):(\d+)(?:#(\d+))?(?:\/(\w+))?$/.exec(spec);
  if (!m) throw new Error(`bad room spec ${spec}`);
  return { sector: +m[1], room: +m[2], index: m[3] ? +m[3] : 0, input: m[4] ?? 'idle' };
};
const findRecord = (meta, id, spec) => {
  const r = parseRoom(spec);
  return (meta.sharedRecords ?? []).filter((x) => x.kind === 'common' && x.id === id && x.sector === r.sector && x.room === r.room)[r.index];
};

/**
 * Teleports Soma beside a common enemy: TeleportPlayer's fields (room, camera x/y, Soma's screen x/y; then menu state
 * 8) from the record's placement (enemySpeed-roms.mjs: MOB_DX px to its left, the gym's camera rule).
 */
async function toMob(emu, rec) {
  if (!rec.place) throw new Error(`no placement for the record ${rec.record}`);
  const rp = await roomPointer(emu, rec.sector, rec.room);
  const { camX, camY, screenX, screenY } = rec.place;
  await emu.write(0x020003f8, 32, rp);
  await emu.write(0x020003fc, 32, ((camX & 0xffff) | ((camY & 0xffff) << 16)) >>> 0);
  await emu.write(0x02000400, 32, ((screenX & 0xffff) | ((screenY & 0xffff) << 16)) >>> 0);
  await emu.write(AOS.menuState, 8, 8);
  must(await emu.until(AOS.room, 32, '==', rp, 600), 'teleport');
  return (await waitForControl(emu, { maxFrames: 900, stableFrames: 20 })).status.aos;
}

/**
 * The animation clock of each type's main entity, which advances with its updates (found in the emulator: the field
 * changes on every frame of the base run and on k of 20 fewer / more of a 50 % / 125 % run). `down`: a countdown
 * byte, one step per update, that the animation reloads (Creaking Skull, Great Armor, Big Golem: +0x0D); a frame with a
 * reload is left out. `up` (Manticore): a frame timer (+0x6F) counts up per update and restarts when the frame index
 * (+0x6E) moves on; its frames last only 2 updates in places, so a frame with two updates cannot tell "+1, restart" from
 * "restart, +1": the clock counts the frame-index changes instead (one per animation frame, at most one per game frame
 * as no frame is shorter than 2 updates), which scale with the update rate just the same.
 */
const ANIM_CLOCK = {
  creakingSkull: { kind: 'down', off: 0x0d },
  greatArmor: { kind: 'down', off: 0x0d },
  bigGolem: { kind: 'down', off: 0x0d },
  // the frame-index changes are fewer and the Manticore's AI holds its animation in some states: a wider tolerance
  manticore: { kind: 'up', off: 0x6f, frame: 0x6e, tolerance: 0.1 },
};
function animSteps(clock, prev, cur) {
  if (clock.kind === 'down') {
    const d = prev[clock.off] - cur[clock.off];
    return d >= 0 && d <= 3 ? d : null;
  }
  return prev[clock.frame] === cur[clock.frame] ? 0 : 1;
}

/**
 * Soma's input while a common enemy is measured (the same in the base run and the variant): 'idle' stands still,
 * 'pace' walks 24 frames towards the enemy and 24 back, every 96 frames (an enemy that waits for Soma to come near,
 * such as Big Golem, then moves too).
 */
const INPUTS = {
  idle: () => 'none',
  pace: (i) => (i % 96 < 24 ? 'RIGHT' : i % 96 >= 48 && i % 96 < 72 ? 'LEFT' : 'none'),
};

async function measureMob(emu, state, rom, rec, key, frames, shotPrefix, input = 'idle') {
  const id = SHARED[key];
  const clock = ANIM_CLOCK[key];
  await emu.loadState(state);
  await emu.clearFail();
  await mailbox(emu, 'god', { arg0: 1 });
  await toMob(emu, rec);
  must(await emu.run(30), 'settle');
  const keysAt = INPUTS[input];
  const upd = tableUpdate(rom, id);
  const r0 = decodeSpeedRam(await emu.readBytes(SPD_RAM, SPD_RAM_SIZE));
  // per instance (slot): path (room px), animation steps (ANIM_CLOCK: one per update; a reload is left out),
  // emulated frames and game frames (FrameCounter: a frame the game loop overran runs no update)
  const inst = new Map();
  const byState = new Map();
  let mainFrames = 0;
  let mainGameFrames = 0;
  let lastF = null;
  let gameFrames = 0;
  const varAs = new Set();
  const updates = new Set();
  let instances = 0;
  for (let i = 0; i < frames; i++) {
    const s = await frame(emu, keysAt(i));
    const df = lastF === null ? 1 : (s.f - lastF) >>> 0;
    lastF = s.f;
    gameFrames += df;
    const mine = s.ents.filter((e) => e.id === id);
    for (const e of mine) updates.add(hex(e.update));
    const mains = mine.filter((e) => e.update === upd);
    instances = Math.max(instances, mains.length);
    for (const e of mains) varAs.add(e.varA);
    const alive = mains.filter((e) => e.hp > 0 && !(e.flags59 & 8)).length;
    mainFrames += alive;
    mainGameFrames += alive * df;
    for (const e of mains) {
      const x = (e.x >> 16) + s.cam.x;
      const y = (e.y >> 16) + s.cam.y;
      const p = inst.get(e.slot);
      if (p && p.seen === i - 1) {
        const d = Math.abs(x - p.x) + Math.abs(y - p.y);
        if (d < 24) {
          p.path += d;
          p.pathFrames++;
          p.pathGameFrames += df;
        }
        const t = animSteps(clock, p.bytes, e.bytes);
        if (t !== null) {
          p.ticks += t;
          p.tickFrames++;
          p.tickGameFrames += df;
          // per AI state (the state the frame started in): the animation may hold in some states
          const k = `${p.bytes[0x0a]}:${p.bytes[0x0b]}`;
          const st = byState.get(k) ?? { ticks: 0, gameFrames: 0 };
          st.ticks += t;
          st.gameFrames += df;
          byState.set(k, st);
        }
      }
      const q = p ?? { slot: e.slot, path: 0, pathFrames: 0, pathGameFrames: 0, ticks: 0, tickFrames: 0, tickGameFrames: 0 };
      Object.assign(q, { x, y, bytes: e.bytes, seen: i });
      inst.set(e.slot, q);
    }
    if (i === Math.floor(frames / 2)) await emu.screenshot(`${shotPrefix}.png`);
  }
  const r1 = decodeSpeedRam(await emu.readBytes(SPD_RAM, SPD_RAM_SIZE));
  const all = [...inst.values()];
  const sum = (k) => all.reduce((a, p) => a + p[k], 0);
  const per = (n, d) => (d ? +(n / d).toFixed(4) : null);
  return {
    room: `${rec.sector}:${rec.room}`,
    input,
    record: { x: rec.x, y: rec.y, varA: rec.varA },
    instances,
    tableUpdate: hex(upd),
    updatesSeen: [...updates],
    varA: [...varAs],
    frames,
    gameFrames,
    /** game frames per emulated frame (1 = no lag) */
    gameRate: per(gameFrames, frames),
    mainFrames,
    mainGameFrames,
    // movement (room px) per instance-frame: real time and per game frame
    pxPerFrame: per(sum('path'), sum('pathFrames')),
    pxPerGameFrame: per(sum('path'), sum('pathGameFrames')),
    // animation steps = updates: per instance-frame (real time) and per game frame (what the module controls)
    animTicksPerFrame: per(sum('ticks'), sum('tickFrames')),
    animTicksPerGameFrame: per(sum('ticks'), sum('tickGameFrames')),
    byState: Object.fromEntries(byState),
    perInstance: all.map((p) => ({ slot: hex(p.slot, 2), ticksPerFrame: per(p.ticks, p.tickFrames), ticksPerGameFrame: per(p.ticks, p.tickGameFrames), frames: p.tickFrames, lastX: p.x, lastY: p.y })),
    extra: r1.extra - r0.extra,
    skip: r1.skip - r0.skip,
    screenshot: emu.out(`${shotPrefix}.png`),
  };
}

/**
 * The rolled builds of parts mobs and bosses (enemySpeed-roms.mjs --set shared: only that type rolled), by name suffix:
 * the module's counter, its exact rate k/20 and the expected speed ratio. p5 / p10 = the bottom and the top of the
 * faster range since 2026-10-22 (125 / 150 %), m10 = 50 %.
 */
export const SHARED_VARIANTS = {
  p5: { counter: 'extra', rate: 0.25, ratio: 1.25 },
  p10: { counter: 'extra', rate: 0.5, ratio: 1.5 },
  m10: { counter: 'skip', rate: 0.5, ratio: 0.5 },
};

export async function runMobs({ roms, out, frames = 2400, types = Object.keys(SHARED), variants = Object.keys(SHARED_VARIANTS) }) {
  const report = { part: 'mobs', frames, runs: [] };
  const plan = [];
  const rolled = (prefix, key) => variants.map((v) => [`${prefix}-${key}-${v}`, SHARED_VARIANTS[v].rate, SHARED_VARIANTS[v].counter]);
  for (const key of types) {
    plan.push({ key, where: 'vanilla', base: 'es-base', variants: rolled('es-shared', key) });
    plan.push({ key, where: 'fuse', base: 'es-fuse-base', variants: rolled('es-fuse', key) });
  }
  // one emulator per ROM (one at a time): base runs first, then the variants
  const roomOf = (p) => MOB_ROOMS[p.key][p.where];
  const recFor = (meta, p) => findRecord(meta, SHARED[p.key], roomOf(p));
  const results = new Map();
  const byRom = new Map();
  for (const p of plan) for (const name of [p.base, ...p.variants.map((v) => v[0])]) (byRom.get(name) ?? byRom.set(name, []).get(name)).push(p);
  for (const [name, ps] of byRom) {
    const file = path.join(roms, `${name}.gba`);
    const rom = romBytes(roms, name);
    const meta = readMeta(roms, name.startsWith('es-fuse') ? 'es-fuse-base' : 'es-base');
    const { emu, state } = await startOn(file, out, name);
    try {
      for (const p of ps) {
        const rec = recFor(meta, p);
        let res;
        try {
          if (!rec) throw new Error(`no common ${p.key} record in ${roomOf(p)}`);
          res = await measureMob(emu, state, rom, rec, p.key, frames, `mob-${name}-${p.key}-${p.where}`, parseRoom(roomOf(p)).input);
        } catch (e) {
          res = { error: e.message };
        }
        results.set(`${name}|${p.key}|${p.where}`, res);
        console.error(JSON.stringify({ rom: name, type: p.key, where: p.where, room: res.room, anim: res.animTicksPerGameFrame, animRt: res.animTicksPerFrame, px: res.pxPerFrame, gameRate: res.gameRate, extra: res.extra, skip: res.skip, mainGameFrames: res.mainGameFrames, varA: res.varA, err: res.error ?? null }));
      }
    } finally {
      const rep = await emu.close();
      for (const p of ps) {
        const r = results.get(`${name}|${p.key}|${p.where}`);
        if (r) r.emulator = rep && { result: rep.result, fail: rep.fail };
      }
    }
  }
  for (const p of plan) {
    const base = results.get(`${p.base}|${p.key}|${p.where}`);
    for (const [name, rate, counter] of p.variants) {
      const r = results.get(`${name}|${p.key}|${p.where}`) ?? { error: 'not run' };
      // the module's own rate: extra (faster) or skipped (slower) updates per game frame of a classified instance
      const counterRate = r.mainGameFrames ? +(r[counter] / r.mainGameFrames).toFixed(4) : null;
      const q = (a, b) => (a && b ? +(a / b).toFixed(3) : null);
      const expectedRatio = counter === 'extra' ? 1 + rate : 1 - rate;
      // the speed ratio to the base run: animation steps (= updates) per game frame (what the roll controls), per
      // emulated frame (real time: a room that lags, i.e. whose game loop overruns, loses frames on top) and the
      // movement per frame (the AI and the game's RNG make the runs differ in detail: reported, not checked)
      // per game frame, weighted by AI state: the variant's animation steps over the steps the base run's per-state
      // rates give for the variant's time in those states (states the base run never showed are left out), so that a
      // run that spent more time in a state whose animation holds still compares like for like
      let got = 0;
      let want = 0;
      for (const [k, v] of Object.entries(r.byState ?? {})) {
        const b = base?.byState?.[k];
        if (!b || b.gameFrames < 20) continue;
        got += v.ticks;
        want += (v.gameFrames * b.ticks) / b.gameFrames;
      }
      const animRatio = want > 0 ? +(got / want).toFixed(3) : null;
      const animRatioPlain = q(r.animTicksPerGameFrame, base?.animTicksPerGameFrame);
      const animRatioRealTime = q(r.animTicksPerFrame, base?.animTicksPerFrame);
      const moveRatio = q(r.pxPerFrame, base?.pxPerFrame);
      const checks = {
        noEmulatorFailure: !r.error && r.emulator?.result === 'ok' && !base?.error,
        commonInstance: Array.isArray(r.varA) && r.varA.length > 0 && r.varA.every((v) => v === 0),
        typedUpdate: r.mainFrames > 0,
        exactRate: counterRate !== null && Math.abs(counterRate - rate) <= 0.02 * rate + 0.002,
        speedRatio: animRatio !== null && Math.abs(animRatio - expectedRatio) <= (ANIM_CLOCK[p.key].tolerance ?? 0.06),
      };
      report.runs.push({ type: p.key, id: hex(SHARED[p.key], 2), where: p.where, room: r.room, input: r.input, rom: name, base: p.base, expectedRate: rate, counter, counterRate, expectedRatio, animRatio, animRatioPlain, animRatioRealTime, moveRatio, gameRate: [base?.gameRate ?? null, r.gameRate ?? null], run: r, baseRun: base, checks, pass: Object.values(checks).every(Boolean) });
    }
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ bosses
const BOSS_TARGETS = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'];

async function hitUntilMessage(emu, id, want, { maxFrames = 1800, shot, onFrame = () => {} } = {}) {
  // walks to the nearest live entity of `id` and attacks until the message id becomes one of `want`
  let seen = null;
  let at = null;
  let t = null; // screen x of the nearest live entity of `id`
  const ids = [];
  for (let n = 0; n < maxFrames; n++) {
    const st = emu.lastStatus?.aos;
    let keys = 'none';
    if (st && st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (st && !inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else if (seen === null) {
      const k = [];
      if (t != null && st) {
        const px = st.player.x;
        if (Math.abs(t - px) > 24) k.push(t < px ? 'LEFT' : 'RIGHT');
        else if (n % 40 < 2) k.push(t < px ? 'LEFT' : 'RIGHT');
      }
      if (n % 14 < 3) k.push('B');
      if (n % 64 >= 40 && n % 64 < 50) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    }
    const s = await frame(emu, keys);
    onFrame(s);
    const live = s.ents.filter((e) => e.id === id && e.hp > 0);
    t = live.length ? live[0].x >> 16 : null;
    if (ids[ids.length - 1] !== s.msg) ids.push(s.msg);
    if (seen === null && want.includes(s.msg)) {
      seen = s.msg;
      at = n;
    }
    if (seen !== null && n - at >= 24) break;
  }
  await emu.keys('none');
  if (seen !== null && shot) await emu.screenshot(shot);
  return { msg: seen, frames: at, idsSeen: ids.map((x) => hex(x, 3)) };
}

/** Swarm enemies alive (Ghost, Winged Skeleton, Medusa Head), the swarm's own spawner (uid 0x3F) left out. */
const swarmAlive = (ents) => ents.filter((e) => SWARM_IDS.includes(e.id) && e.hp > 0 && e.bytes[0x37] !== 0x3f).length;

/** Live particle / projectile slots (0x49..0xCF): slot and update. */
function particleUpdates(buf) {
  const out = [];
  for (let i = 0; i < PARTICLE_SLOTS; i++) {
    const u = buf.readUInt32LE(i * ENTITY);
    if (u) out.push({ slot: 0x49 + i, update: u });
  }
  return out;
}

/**
 * One frame of a boss fight: the status, the core's input stamp and hook-off mask, the arena effect, the speed RAM,
 * the room slots, the name box; the gate as the game state has it at the end of the frame (`closed`: no fight bit, an
 * event or intro freeze, or the input stamp of this frame or the last); with `particles` the particle slots too.
 */
async function bossFrame(emu, keys, { particles = false } = {}) {
  if (keys !== undefined) await emu.keys(keys);
  const r = must(await emu.run(1), 'step');
  const a = r.status.aos;
  const ds = await emu.readBytes(DS_CORE, 0x300 + SPD_RAM_SIZE);
  const s = {
    f: a.fc,
    a,
    room: parseInt(a.room, 16),
    gf: parseInt(a.globalFlags, 16),
    fight: a.bossFight,
    bossFlags: parseInt(a.bossFlags, 16),
    lastOvr: ds.readUInt32LE(CORE_LASTOVR),
    hookOff: ds.readUInt16LE(CORE_HOOKOFF),
    rmActive: ds[RM_ACTIVE],
    spd: decodeSpeedRam(ds.subarray(0x300, 0x300 + SPD_RAM_SIZE)),
    ents: roomEntities(await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY)),
    msg: await emu.read(MSG_ID, 16),
  };
  s.closed = !s.fight || (s.gf & GF_CLOSED) !== 0 || ((s.f - s.lastOvr) >>> 0) < 2;
  if (particles) s.particles = particleUpdates(await emu.readBytes(PARTICLE_SLOT0, PARTICLE_SLOTS * ENTITY));
  return s;
}

/**
 * Per-frame bookkeeping of one boss fight. The boss's own entity: id `id`, the enemy table's update `upd`, var A != 0
 * (its parts carry the id with other updates; a common enemy of the type has var A 0). `hasModule`: the speed module
 * is installed (an unrolled reference build has none: its frames count as processed when the game frame advanced).
 */
function bossTracker(id, upd, clock, hasModule) {
  return { id, upd, clock, hasModule, prev: null, closedHist: [], n: 0, phases: {}, anim: {}, events: [], death: { start: null, end: null, gameFrames: 0 }, varA: new Set(), mainSlots: new Set() };
}

const newPhase = () => ({ frames: 0, gameFrames: 0, lagFrames: 0, closed: 0, processed: 0, eligible: 0, open: 0, bossExtra: 0, bossSkip: 0, extra: 0, skip: 0, changedClosed: 0, changedClosing: 0, changedDead: 0, changedOff: 0, changedModuleView: 0, otherChanges: 0, offFrames: 0, rmActive: 0, swarmMax: 0, roomMax: 0, particlesMax: 0 });

function trackBoss(T, s, phase) {
  const prev = T.prev;
  const main = s.ents.find((e) => e.id === T.id && e.update === T.upd && e.varA !== 0) ?? null;
  s.main = main;
  if (main) {
    T.varA.add(main.varA);
    T.mainSlots.add(main.slot);
  }
  const ph = (T.phases[phase] ??= newPhase());
  ph.frames++;
  if (s.closed) ph.closed++;
  if (s.rmActive) ph.rmActive++;
  if (s.spd.off) ph.offFrames++;
  ph.swarmMax = Math.max(ph.swarmMax, swarmAlive(s.ents));
  ph.roomMax = Math.max(ph.roomMax, s.a.slots?.room ?? 0);
  ph.particlesMax = Math.max(ph.particlesMax, s.a.slots?.particles ?? 0);
  if (prev) {
    const df = (s.f - prev.f) >>> 0;
    ph.gameFrames += df;
    if (df === 0) ph.lagFrames++;
    const dBE = (s.spd.bossExtra - prev.spd.bossExtra) & 0xffff;
    const dBS = (s.spd.bossSkip - prev.spd.bossSkip) & 0xffff;
    const dE = (s.spd.extra - prev.spd.extra) >>> 0;
    const dS = (s.spd.skip - prev.spd.skip) >>> 0;
    ph.bossExtra += dBE;
    ph.bossSkip += dBS;
    ph.extra += dE;
    ph.skip += dS;
    const changed = dBE + dBS;
    // the boss's entity is the only one of its type in its room: every other change belongs to another entity
    if (T.hasModule === 'only-this-type' && dE + dS > changed) ph.otherChanges += dE + dS - changed;
    const h = T.closedHist;
    const closedBefore = h.length < WARMUP || h.slice(-WARMUP).some(Boolean);
    const aliveBefore = !!prev.main && prev.main.hp > 0;
    const processed = T.hasModule ? s.spd.lastFrame !== prev.spd.lastFrame : df > 0;
    if (processed) ph.processed++;
    // the module's own view: the frame's gate open, not switched off, open for WARMUP frames in a row, boss alive
    const eligible = processed && s.spd.bossGate && !s.spd.off && (s.spd.openRun ?? 0) >= WARMUP && aliveBefore && !!main;
    // the game state's view (independent of the module): the gate open at the end of the WARMUP frames before
    const open = processed && !closedBefore && aliveBefore && !!main && !s.spd.off;
    if (eligible) ph.eligible++;
    if (open) ph.open++;
    if (changed) {
      const ev = { n: T.n, phase, f: s.f, dBE, dBS, closedBefore, closedNow: s.closed, aliveBefore, off: s.spd.off || prev.spd.off, eligible };
      if (closedBefore) ph.changedClosed++;
      if (s.closed) ph.changedClosing++;
      if (!aliveBefore) ph.changedDead++;
      if (ev.off) ph.changedOff++;
      if (!eligible) ph.changedModuleView++;
      if (closedBefore || !aliveBefore || ev.off || !eligible) T.events.push(ev);
    }
    // the boss's animation clock (one step per update), per AI state, in frames the boss could change
    if (open && prev.main && main.slot === prev.main.slot && T.clock) {
      const t = animSteps(T.clock, prev.main.bytes, main.bytes);
      if (t !== null) {
        const k = `${prev.main.bytes[0x0a]}:${prev.main.bytes[0x0b]}`;
        const st = (T.anim[phase] ??= {});
        const x = (st[k] ??= { ticks: 0, gameFrames: 0 });
        x.ticks += t;
        x.gameFrames += df;
      }
    }
    // the death sequence: from the first frame the boss's HP is 0 until its entity is gone (game frames)
    if (main && main.hp <= 0 && T.death.start === null) T.death.start = T.n;
    if (T.death.start !== null && T.death.end === null) {
      if (main) T.death.gameFrames += df;
      else T.death.end = T.n;
    }
  }
  T.closedHist.push(s.closed);
  if (T.closedHist.length > 8) T.closedHist.shift();
  T.prev = s;
  T.n++;
  return s;
}

/** Bot keys towards screen x `bx` (null: stand) with attacks every `every` frames and a jump attack now and then. */
function botKeys(st, n, bx, { every = 14, jump = true, near = 36 } = {}) {
  if (!st) return 'none';
  if (st.menuState === 6) return n % 20 < 4 ? 'B' : 'none';
  if (!inControl(st)) return n % 12 < 2 ? 'A' : 'none';
  const k = [];
  if (bx != null) {
    const px = st.player.x;
    const dir = bx < px ? 'LEFT' : 'RIGHT';
    if (Math.abs(bx - px) > near || n % 30 < 4) k.push(dir);
  }
  if (every && n % every < 3) k.push('B');
  if (jump && n % 96 >= 64 && n % 96 < 76) k.push('A');
  return k.length ? k.join('+') : 'none';
}

/** The weapon-change watch: a marker weapon, written again (the other one) after every change. */
function weaponWatch(starter) {
  const markers = WEAPON_MARKERS.filter((w) => w !== starter);
  if (markers.length < 2) markers.push(56);
  return { markers, cur: markers[0], changes: [] };
}
async function weaponStep(emu, W, n) {
  const w = await emu.read(EQUIPPED, 8);
  if (w !== W.cur) {
    W.changes.push({ n, from: W.cur, to: w });
    W.cur = w === W.markers[0] ? W.markers[1] : W.markers[0];
    await emu.write(EQUIPPED, 8, W.cur);
  }
}

/** Walk-in from the gym's position into the boss room (the logic of roomEffects-lib's enterFight), every frame sampled. */
async function walkIn(emu, g, T, target, { maxFrames = 6000 } = {}) {
  const dir = towardsBoss(g.target);
  let inRoom = g.target.method === 'direct' || g.target.method === 'inside';
  let lastX = null;
  let still = 0;
  let nudges = 0;
  let pressA = 0;
  for (let spent = 0; spent < maxFrames; spent++) {
    const st = emu.lastStatus?.aos;
    if (st && parseInt(st.room, 16) === g.bossRoom) inRoom = true;
    let keys = 'none';
    if (!inRoom) {
      keys = dir;
      if (still >= 20) {
        keys = `${dir}+A`;
        if (still > 32) still = 0;
      }
    } else if (st && st.menuState === 6) keys = spent % 20 < 4 ? 'B' : 'none';
    else if (st && !inControl(st)) {
      pressA++;
      keys = pressA % 12 < 2 ? 'A' : 'none';
    } else if (spent > 240 && nudges < 400) {
      nudges++;
      keys = dir;
    }
    const s = trackBoss(T, await bossFrame(emu, keys), inRoom ? 'enter' : 'walk');
    if (!inRoom) {
      still = s.a.player.x === lastX && s.a.menuState === 1 ? still + 1 : 0;
      lastX = s.a.player.x;
    }
    if (inRoom && s.fight && s.main && s.main.hp > 0) {
      await emu.keys('none');
      return { fight: true, frames: spent };
    }
  }
  await emu.keys('none');
  return { fight: false, frames: maxFrames };
}

/**
 * One boss fight through the gym (see the header, part bosses): returns the tracker's phases, the popup, the toggle,
 * Up, the kill (flag, fight bit, orbs, weapon changes), the death sequence and the screenshots.
 */
async function bossFight(emu, state, { rom, meta, target, hasModule, frames, starter, shotPrefix }) {
  const id = SHARED[target];
  const upd = tableUpdate(rom, id);
  const T = bossTracker(id, upd, ANIM_CLOCK[target], hasModule);
  const rec = { target, id: hex(id, 2), tableUpdate: hex(upd), shots: [] };
  await emu.clearFail();
  const g = await gymTo(emu, state, target, meta);
  Object.assign(rec, { antechamber: g.target.room, bossRoom: g.target.bossRoom, method: g.target.method });
  const w = await walkIn(emu, g, T, target);
  if (!w.fight) throw new Error('the fight did not start');
  rec.walkInFrames = w.frames;
  await emu.screenshot(`${shotPrefix}-1-fight.png`);
  rec.shots.push(emu.out(`${shotPrefix}-1-fight.png`));
  // the popup: hit the boss until its name is put up
  let n = 0;
  let pop = null;
  const ids = [];
  for (; n < 2400 && pop === null; n++) {
    const bx = T.prev?.main ? T.prev.main.x >> 16 : null;
    const s = trackBoss(T, await bossFrame(emu, botKeys(emu.lastStatus?.aos, n, bx, { near: 24 })), 'fight');
    if (ids[ids.length - 1] !== s.msg) ids.push(s.msg);
    if (s.msg === 605 + id) pop = { msg: s.msg, frame: n };
  }
  for (let i = 0; i < 24; i++) trackBoss(T, await bossFrame(emu, 'none'), 'fight');
  if (pop) {
    await emu.screenshot(`${shotPrefix}-2-popup.png`);
    rec.shots.push(emu.out(`${shotPrefix}-2-popup.png`));
  }
  rec.popup = { ...(pop ?? { msg: null }), own: 605 + id, idsSeen: ids.map((x) => hex(x, 3)), text: pop ? stringText(rom, pop.msg) : null, screenshot: pop ? emu.out(`${shotPrefix}-2-popup.png`) : null };
  // the fight: `frames` frames in which the boss could change (Soma swings in place now and then); the harness keeps
  // the boss alive (its HP written back to the fight-start value when it falls below half: HP plays no part in the speed)
  const hp0 = T.prev?.main?.hp ?? 0;
  rec.hpRefills = 0;
  const keepAlive = async (s) => {
    if (s.main && s.main.hp > 0 && s.main.hp < hp0 / 2) {
      await emu.write(ROOM_SLOT0 + (s.main.slot - 0x1b) * ENTITY + 0x34, 16, hp0);
      rec.hpRefills++;
    }
  };
  for (let i = 0; T.phases.fight.open < frames && i < frames + 4000; i++) {
    await keepAlive(trackBoss(T, await bossFrame(emu, i % 60 < 3 ? 'B' : 'none'), 'fight'));
    if (i === 300) {
      await emu.screenshot(`${shotPrefix}-3-mid.png`);
      rec.shots.push(emu.out(`${shotPrefix}-3-mid.png`));
    }
  }
  // the gym's B (mailbox toggle: every other hook and the speed wrapper off), 240 frames, then on again, 300 frames
  const off = await mailbox(emu, 'toggle', { arg0: 0 });
  T.prev = null; // the mailbox ran its frames unsampled: no deltas across them
  for (let i = 0; i < 240; i++) await keepAlive(trackBoss(T, await bossFrame(emu, i % 60 < 3 ? 'B' : 'none'), 'toggleOff'));
  const on = await mailbox(emu, 'toggle', { arg0: 0 });
  T.prev = null;
  for (let i = 0; i < 300; i++) await keepAlive(trackBoss(T, await bossFrame(emu, i % 60 < 3 ? 'B' : 'none'), 'toggleOn'));
  rec.toggle = { off: off.resultText, on: on.resultText, offFrames: T.phases.toggleOff.offFrames, hookOffAfter: hex(T.prev.hookOff, 4) };
  // the gym's Up (mailbox bossHp 0: the test HP)
  const up = await mailbox(emu, 'bossHp', { arg1: 0 });
  T.prev = null;
  const afterUp = trackBoss(T, await bossFrame(emu, 'none'), 'toggleOn');
  rec.up = { result: up.resultText, changed: await emu.read(GYM.hpSet, 8), hp: afterUp.main?.hp ?? null };
  // the kill: bossHp 1, the bot; the weapon marker (QoL gear reset), the particle slots (heal orb)
  const W = weaponWatch(starter);
  await emu.write(EQUIPPED, 8, W.cur);
  const hp1 = await mailbox(emu, 'bossHp', { arg1: 1 });
  T.prev = null;
  const ev = { bossHp: hp1.resultText, killFrame: null, fightOffFrame: null, flagFrame: null, orbs: 0, orbSlots: [], doorStates: new Set(), framesRun: 0 };
  let orbSlots = new Set();
  let bx = null;
  for (n = 0; n < 4200; n++) {
    const s = trackBoss(T, await bossFrame(emu, ev.flagFrame === null ? botKeys(emu.lastStatus?.aos, n, bx) : 'none', { particles: true }), ev.flagFrame === null ? 'kill' : 'after');
    await weaponStep(emu, W, n);
    if (s.main && s.main.hp > 0) bx = s.main.x >> 16;
    else if (ev.killFrame === null) ev.killFrame = n;
    if (ev.fightOffFrame === null && !s.fight) ev.fightOffFrame = n;
    if (ev.flagFrame === null && (s.bossFlags >> FLAG_BITS[target]) & 1) ev.flagFrame = n;
    const orbs = new Set(s.particles.filter((p) => p.update === ORB_UPDATE).map((p) => p.slot));
    for (const sl of orbs) if (!orbSlots.has(sl)) {
      ev.orbs++;
      ev.orbSlots.push({ n, slot: hex(sl, 2) });
    }
    orbSlots = orbs;
    if (ev.flagFrame !== null) for (const e of s.ents.filter((x) => x.update === 0x0804e0f9)) ev.doorStates.add(e.state);
    if (ev.flagFrame !== null && n - ev.flagFrame === 60) {
      await emu.screenshot(`${shotPrefix}-4-after-kill.png`);
      rec.shots.push(emu.out(`${shotPrefix}-4-after-kill.png`));
    }
    if (ev.flagFrame !== null && n - ev.flagFrame >= 400) break;
  }
  await emu.keys('none');
  ev.framesRun = n;
  ev.doorStates = [...ev.doorStates];
  ev.weaponChanges = W.changes;
  ev.markers = W.markers;
  rec.kill = ev;
  rec.death = T.death;
  rec.varA = [...T.varA];
  rec.mainSlots = [...T.mainSlots].map((x) => hex(x, 2));
  rec.phases = T.phases;
  rec.anim = T.anim;
  rec.events = T.events.slice(0, 40);
  rec.eventCount = T.events.length;
  return rec;
}

/** The animation-clock ratio of a run to its base: steps per game frame weighted by the AI states the run spent time in. */
function animRatio(run, base, phases) {
  let got = 0;
  let want = 0;
  const merge = (r) => {
    const out = {};
    for (const p of phases) for (const [k, v] of Object.entries(r?.anim?.[p] ?? {})) {
      const x = (out[k] ??= { ticks: 0, gameFrames: 0 });
      x.ticks += v.ticks;
      x.gameFrames += v.gameFrames;
    }
    return out;
  };
  const a = merge(run);
  const b = merge(base);
  for (const [k, v] of Object.entries(a)) {
    const q = b[k];
    if (!q || q.gameFrames < 20 || q.ticks === 0) continue;
    got += v.ticks;
    want += (v.gameFrames * q.ticks) / q.gameFrames;
  }
  return want > 0 ? +(got / want).toFixed(3) : null;
}

const sumPhases = (run, names, key) => names.reduce((a, p) => a + (run.phases?.[p]?.[key] ?? 0), 0);

export async function runBosses({ roms, out, frames = 900, targets = BOSS_TARGETS, maps = ['vanilla', 'fuse'], variants = Object.keys(SHARED_VARIANTS) }) {
  const report = { part: 'bosses', frames, runs: [] };
  for (const map of maps) {
    const baseName = map === 'fuse' ? 'es-fuse-base' : 'es-base';
    const prefix = map === 'fuse' ? 'es-fuse' : 'es-shared';
    const plan = [[baseName, null, targets]];
    for (const t of targets) {
      for (const v of variants) {
        const { counter, rate, ratio } = SHARED_VARIANTS[v];
        plan.push([`${prefix}-${t}-${v}`, { counter: counter === 'extra' ? 'bossExtra' : 'bossSkip', rate, ratio }, [t]]);
      }
    }
    for (const [name, variant, ts] of plan) {
      const file = path.join(roms, `${name}.gba`);
      const rom = romBytes(roms, name);
      const meta = readMeta(roms, name);
      const { emu, state, starter } = await startOn(file, out, name);
      const mine = [];
      try {
        for (const t of ts) {
          let r;
          try {
            r = await bossFight(emu, state, { rom, meta, target: t, hasModule: variant ? 'only-this-type' : false, frames, starter, shotPrefix: `boss-${name}-${t}` });
          } catch (e) {
            r = { target: t, error: e.message };
          }
          Object.assign(r, { rom: name, map, variant, starter });
          const st = await emu.cmd('status', { allowError: true });
          r.emulatorFail = st.fail ?? null;
          mine.push(r);
          report.runs.push(r);
          const p = r.phases ?? {};
          console.error(JSON.stringify({ rom: name, target: t, open: p.fight?.open, eligible: p.fight?.eligible, bossExtra: sumPhases(r, ['fight', 'toggleOn'], 'bossExtra'), bossSkip: sumPhases(r, ['fight', 'toggleOn'], 'bossSkip'), popup: r.popup && [r.popup.msg, r.popup.text], death: r.death?.gameFrames, kill: r.kill && { flag: r.kill.flagFrame, orbs: r.kill.orbs, weapon: r.kill.weaponChanges?.length }, events: r.eventCount, err: r.error ?? null }));
        }
      } finally {
        const rep = await emu.close();
        for (const r of mine) r.emulator = rep && { result: rep.result, fail: rep.fail };
      }
    }
  }
  const qolMap = { vanilla: false, fuse: true };
  for (const r of report.runs) {
    const base = report.runs.find((x) => x.map === r.map && !x.variant && x.target === r.target);
    const id = SHARED[r.target];
    const all = Object.keys(r.phases ?? {});
    const rate = (names) => {
      const e = sumPhases(r, names, 'eligible');
      return e ? +(sumPhases(r, names, r.variant.counter) / e).toFixed(4) : null;
    };
    const near = (x, want, tol) => x !== null && Math.abs(x - want) <= tol * want;
    const tagged = /[+-]Sp$/.test(r.popup?.text ?? '');
    const checks = {
      noEmulatorFailure: !r.error && !r.emulatorFail && r.emulator?.result === 'ok',
      bossInstance: Array.isArray(r.varA) && r.varA.length > 0 && r.varA.every((v) => v !== 0),
      popupOwnString: r.popup?.msg === 605 + id,
      kill: r.kill?.flagFrame != null && r.kill?.fightOffFrame != null && r.kill.orbs === 1,
      qolGearReset: (r.kill?.weaponChanges?.length ?? -1) === (qolMap[r.map] ? 1 : 0),
      up: r.up?.result === 'ok' && r.up.hp !== null && r.up.hp > 0 && r.up.hp <= 50,
    };
    if (r.variant) {
      r.rateFight = rate(['fight']);
      r.rateOn = rate(['toggleOn']);
      r.rate = rate(['fight', 'toggleOn']);
      r.animRatio = animRatio(r, base, ['fight', 'toggleOn']);
      Object.assign(checks, {
        popupTagged: tagged,
        exactRate: near(r.rateFight, r.variant.rate, 0.03) && (sumPhases(r, ['toggleOn'], 'eligible') < 100 || near(r.rateOn, r.variant.rate, 0.05)),
        animRatio: r.animRatio !== null && Math.abs(r.animRatio - r.variant.ratio) <= (r.target === 'manticore' ? 0.12 : 0.1),
        noChangeClosed: sumPhases(r, all, 'changedClosed') === 0,
        noChangeDead: sumPhases(r, all, 'changedDead') === 0,
        noChangeWhileOff: sumPhases(r, all, 'changedOff') === 0 && (r.phases?.toggleOff?.offFrames ?? 0) >= 200,
        moduleViewConsistent: sumPhases(r, all, 'changedModuleView') === 0,
        noOtherEntityChanged: sumPhases(r, all, 'otherChanges') === 0,
        deathAsBase: base?.death?.gameFrames != null && r.death?.gameFrames != null && Math.abs(r.death.gameFrames - base.death.gameFrames) <= 1,
        noChangeAfterKill: sumPhases(r, ['after'], 'bossExtra') + sumPhases(r, ['after'], 'bossSkip') === 0,
      });
    } else {
      Object.assign(checks, { popupUntagged: !tagged, unchanged: sumPhases(r, all, 'bossExtra') + sumPhases(r, all, 'bossSkip') === 0 });
    }
    r.checks = checks;
    r.pass = Object.values(checks).every(Boolean);
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ popups
export async function runPopups({ roms, out, types = Object.keys(SHARED) }) {
  const report = { part: 'popups', runs: [] };
  for (const [n, where] of [['es-allplus', 'vanilla'], ['es-fuse-allplus', 'fuse']]) {
    const file = path.join(roms, `${n}.gba`);
    const rom = romBytes(roms, n);
    const meta = readMeta(roms, n);
    const { emu, state } = await startOn(file, out, n);
    try {
      for (const key of types) {
        const id = SHARED[key];
        const rec = findRecord(meta, id, MOB_ROOMS[key][where]);
        const { sector: s, room: r } = parseRoom(MOB_ROOMS[key][where]);
        const run = { rom: n, where, type: key, id: hex(id, 2), room: `${s}:${r}`, own: 605 + id, ownText: stringText(rom, 605 + id) };
        try {
          if (!rec) throw new Error('no record');
          await emu.loadState(state);
          await emu.clearFail();
          await mailbox(emu, 'god', { arg0: 1 });
          await toMob(emu, rec);
          must(await emu.run(20), 'settle');
          const varAs = new Set();
          const shot = `popup-${n}-${key}.png`;
          const pop = await hitUntilMessage(emu, id, [605 + id], { maxFrames: 2400, shot, onFrame: (f) => f.ents.filter((e) => e.id === id).forEach((e) => varAs.add(e.varA)) });
          Object.assign(run, { msg: pop.msg, frames: pop.frames, idsSeen: pop.idsSeen, text: pop.msg !== null ? stringText(rom, pop.msg) : null, varA: [...varAs], screenshot: pop.msg !== null ? emu.out(shot) : null });
        } catch (e) {
          run.error = e.message;
        }
        run.checks = {
          tagged: run.msg === 605 + id && /[+-]Sp$/.test(run.text ?? ''),
          commonInstance: Array.isArray(run.varA) && run.varA.includes(0),
        };
        run.pass = !run.error && Object.values(run.checks).every(Boolean);
        report.runs.push(run);
        console.error(JSON.stringify({ rom: n, type: key, msg: run.msg && hex(run.msg, 3), text: run.text, err: run.error ?? null }));
      }
    } finally {
      const rep = await emu.close();
      for (const r of report.runs.filter((x) => x.rom === n)) r.emulator = rep && { result: rep.result, fail: rep.fail };
    }
  }
  for (const r of report.runs) if (r.emulator?.result !== 'ok') r.pass = false;
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ ruleset
/**
 * One ruleset fight: gym, walk-in, `frames` frames of the bot fighting (the seed's swarm and arena effect run), then
 * the kill. Returns the tracker's phases (lag, swarm, arena effect, the boss's counters, changes in closed frames).
 */
async function rulesetFight(emu, state, { rom, meta, target, frames, shotPrefix }) {
  const id = SHARED[target];
  const T = bossTracker(id, tableUpdate(rom, id), null, true);
  const rec = { target, id: hex(id, 2), rolled: meta.rolled?.[target] ?? null, shots: [] };
  await emu.clearFail();
  const g = await gymTo(emu, state, target, meta);
  Object.assign(rec, { antechamber: g.target.room, bossRoom: g.target.bossRoom });
  const w = await walkIn(emu, g, T, target);
  if (!w.fight) throw new Error('the fight did not start');
  // the fight: the bot attacks; the harness keeps the boss alive for the whole `frames` (its HP written back to the
  // fight-start value when it falls below half: HP plays no part in the speed or the lag); heal orbs counted throughout
  let bx = null;
  const hp0 = T.prev?.main?.hp ?? 0;
  rec.hpRefills = 0;
  const ev = { bossHp: null, flagFrame: null, orbs: 0, swarmAfter60: null, earlyFlag: null };
  let orbSlots = new Set();
  const orbStep = (s) => {
    const orbs = new Set(s.particles.filter((p) => p.update === ORB_UPDATE).map((p) => p.slot));
    for (const sl of orbs) if (!orbSlots.has(sl)) ev.orbs++;
    orbSlots = orbs;
  };
  for (let i = 0; i < frames; i++) {
    const s = trackBoss(T, await bossFrame(emu, botKeys(emu.lastStatus?.aos, i, bx, { every: 20 }), { particles: true }), 'fight');
    orbStep(s);
    if (s.main && s.main.hp > 0) bx = s.main.x >> 16;
    if (s.main && s.main.hp > 0 && s.main.hp < hp0 / 2) {
      await emu.write(ROOM_SLOT0 + (s.main.slot - 0x1b) * ENTITY + 0x34, 16, hp0);
      rec.hpRefills++;
    }
    if (ev.earlyFlag === null && (s.bossFlags >> FLAG_BITS[target]) & 1) ev.earlyFlag = i;
    if (i === 900) {
      await emu.screenshot(`${shotPrefix}-mid.png`);
      rec.shots.push(emu.out(`${shotPrefix}-mid.png`));
    }
  }
  const hp1 = await mailbox(emu, 'bossHp', { arg1: 1 });
  ev.bossHp = hp1.resultText;
  T.prev = null;
  let n = 0;
  for (; n < 4200; n++) {
    const s = trackBoss(T, await bossFrame(emu, ev.flagFrame === null ? botKeys(emu.lastStatus?.aos, n, bx) : 'none', { particles: true }), ev.flagFrame === null ? 'kill' : 'after');
    if (s.main && s.main.hp > 0) bx = s.main.x >> 16;
    if (ev.flagFrame === null && (s.bossFlags >> FLAG_BITS[target]) & 1) ev.flagFrame = n;
    orbStep(s);
    if (ev.flagFrame !== null && n - ev.flagFrame === 60) ev.swarmAfter60 = swarmAlive(s.ents);
    if (ev.flagFrame !== null && n - ev.flagFrame >= 120) break;
  }
  await emu.keys('none');
  rec.kill = ev;
  rec.phases = T.phases;
  rec.events = T.events.slice(0, 40);
  rec.eventCount = T.events.length;
  return rec;
}

export async function runRuleset({ roms, out, frames = 1800, targets = BOSS_TARGETS, romNames }) {
  const report = { part: 'ruleset', frames, runs: [] };
  const names = romNames ?? fs.readdirSync(roms).filter((f) => /^es-rs-.*\.gba$/.test(f)).map((f) => f.slice(0, -4)).sort();
  for (const name of names) {
    const file = path.join(roms, `${name}.gba`);
    const rom = romBytes(roms, name);
    const meta = readMeta(roms, name);
    const { emu, state } = await startOn(file, out, name);
    const mine = [];
    try {
      for (const t of targets) {
        let r;
        try {
          r = await rulesetFight(emu, state, { rom, meta, target: t, frames, shotPrefix: `rs-${name}-${t}` });
        } catch (e) {
          r = { target: t, error: e.message };
        }
        Object.assign(r, { rom: name, seed: meta.seed, variant: meta.variant });
        // the boss type's class in this ROM's option block: its exact rate k/20 (allplus 0.50 since 2026-10-22, 0.25
        // on an older 125 % build; also right for a tierVariant copy). Only from an enabled block (SPC.enabled = 1)
        const cfg = meta.spdConfig ? parseInt(meta.spdConfig, 16) - GBA : -1;
        if (cfg >= 0 && rom[cfg] === 1) r.expectedRate = (rom[cfg + 0x18 + SHARED[t]] & 0x1f) / 20;
        const st = await emu.cmd('status', { allowError: true });
        r.emulatorFail = st.fail ?? null;
        const f = r.phases?.fight;
        if (f) {
          r.lagPercent = +(100 * (1 - f.gameFrames / Math.max(1, f.frames - 1))).toFixed(2);
          r.counter = meta.variant === 'allplus' ? 'bossExtra' : meta.variant === 'allminus' ? 'bossSkip' : null;
          r.bossRate = f.eligible ? +((r.counter ? f[r.counter] : f.bossExtra + f.bossSkip) / f.eligible).toFixed(4) : null;
        }
        mine.push(r);
        report.runs.push(r);
        console.error(JSON.stringify({ rom: name, target: t, rolled: r.rolled, lag: r.lagPercent, rate: r.bossRate, eligible: f?.eligible, swarmMax: f?.swarmMax, rm: f?.rmActive, roomMax: f?.roomMax, kill: r.kill && { flag: r.kill.flagFrame, orbs: r.kill.orbs, swarm60: r.kill.swarmAfter60 }, events: r.eventCount, err: r.error ?? null }));
      }
    } finally {
      const rep = await emu.close();
      for (const r of mine) r.emulator = rep && { result: rep.result, fail: rep.fail };
    }
  }
  for (const r of report.runs) {
    const all = Object.keys(r.phases ?? {});
    // allplus = every type at 150 % since 2026-10-22 (10 of 20 extra; 125 % = 0.25 before), allminus = 50 %; the ROM's
    // own class when the sidecar names its option block
    const want = r.expectedRate ?? (r.variant === 'allplus' ? 0.5 : r.variant === 'allminus' ? 0.5 : 0);
    const off = report.runs.find((x) => x.seed === r.seed && x.variant === 'off' && x.target === r.target);
    r.lagVsOff = off?.lagPercent != null && r.lagPercent != null ? +(r.lagPercent - off.lagPercent).toFixed(2) : null;
    r.checks = {
      noEmulatorFailure: !r.error && !r.emulatorFail && r.emulator?.result === 'ok',
      bossRate: want === 0 ? sumPhases(r, all, 'bossExtra') + sumPhases(r, all, 'bossSkip') === 0 : r.bossRate !== null && Math.abs(r.bossRate - want) <= 0.03 * want,
      noChangeClosed: sumPhases(r, all, 'changedClosed') === 0 && sumPhases(r, all, 'changedDead') === 0,
      swarmAndArena: (r.phases?.fight?.swarmMax ?? 0) > 0 && (r.phases?.fight?.rmActive ?? 0) > 0,
      kill: r.kill?.earlyFlag === null && r.kill?.flagFrame != null && r.kill.orbs === 1 && r.kill.swarmAfter60 === 0,
    };
    r.pass = Object.values(r.checks).every(Boolean);
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const part = argv[0];
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const roms = path.resolve(opt('--roms', '.'));
  const out = safeOutDir(opt('--out', path.join(roms, '..', 'out')));
  const frames = opt('--frames') ? Number(opt('--frames')) : undefined;
  const types = opt('--types') ? opt('--types').split(',') : undefined;
  const romNames = opt('--rom-names') ? opt('--rom-names').split(',') : undefined;
  const maps = opt('--maps') ? opt('--maps').split(',') : undefined;
  const variants = opt('--variants') ? opt('--variants').split(',') : undefined;
  for (const v of variants ?? []) if (!SHARED_VARIANTS[v]) throw new Error(`--variants ${v}: one of ${Object.keys(SHARED_VARIANTS).join(', ')}`);
  for (const kv of (opt('--rooms') ?? '').split(',').filter(Boolean)) {
    const [k, spec] = kv.split('=');
    const [key, where] = k.split('.');
    parseRoom(spec);
    MOB_ROOMS[key][where] = spec;
  }
  const parts = part === 'all' ? ['records', 'mobs', 'popups', 'bosses'] : [part];
  const run = async () => {
    const reports = {};
    for (const p of parts) {
      if (p === 'records') reports.records = runRecords({ roms });
      else if (p === 'mobs') reports.mobs = await runMobs({ roms, out, ...(frames ? { frames } : {}), ...(types ? { types } : {}), ...(variants ? { variants } : {}) });
      else if (p === 'bosses') reports.bosses = await runBosses({ roms, out, ...(frames ? { frames } : {}), ...(types ? { targets: types } : {}), ...(maps ? { maps } : {}), ...(variants ? { variants } : {}) });
      else if (p === 'popups') reports.popups = await runPopups({ roms, out, ...(types ? { types } : {}) });
      else if (p === 'ruleset') reports.ruleset = await runRuleset({ roms, out, ...(frames ? { frames } : {}), ...(types ? { targets: types } : {}), ...(romNames ? { romNames } : {}) });
      else throw new Error(`unknown part ${p}`);
    }
    // a montage of the name box: the tagged common-enemy popups, then the boss popups (tagged on the rolled builds)
    const shots = [...(reports.popups?.runs ?? []), ...(reports.bosses?.runs ?? []).map((r) => r.popup ?? {})].map((r) => r.screenshot).filter(Boolean);
    if (shots.length) reports.montage = montage(path.join(out, 'shared-popups-montage.png'), shots, { x: 0, y: 112, w: 240, h: 48, scale: 2 });
    return reports;
  };
  run().then(
    (r) => {
      const file = opt('--json');
      if (file) fs.writeFileSync(path.resolve(file), JSON.stringify(r, null, 1));
      for (const [k, v] of Object.entries(r)) if (v && typeof v === 'object') console.log(JSON.stringify({ part: k, pass: v.pass }));
      process.exitCode = Object.values(r).every((v) => typeof v !== 'object' || v.pass !== false) ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
