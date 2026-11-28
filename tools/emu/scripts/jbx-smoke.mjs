#!/usr/bin/env node
// tools/emu/scripts/jbx-smoke.mjs - emulator smoke test of "JB-X" (DiamondSoul mod jbx; docs/DIAMONDSOUL.md "JB-X",
// research docs/re/diamond/jbx.md) in the window-free emulator (tools/emu). For the ROMs of jbx-lib.mjs JBX_BUILDS
// (test builds with the boss gym; --build makes them through the project's own code), each part from a new game in
// control, rooms entered with the game's teleport (Change_Room through one of the room's doors), Soma held still:
// every (vanilla map, every room):
//   opening   the new game's opening completes (the IPS hung there on a ROM without Fuse)
//   normal / save / transition (0:3, 0:14, 0:4)   a spawner at the room load; Julius (id 0x6E, update 0x080CFED1, var
//             A 0) 148-152 frames after it, where Soma stood at the spawner's 30th update; right after his create the
//             fight bit (GlobalFlags bit 1), the current boss (0x02013220) and 0x0200A074 bit 1 are what they were
//             before it; his on-damaged callback is jbx_on_damaged; his HP, attack (+0x1C) and defence (+0x3D) are the
//             enemy table's (no Fuse here, so no stats of his own: the option block's flag is clear)
//   menusOff  0x0200A074 bit 1 cleared shortly before the create (his create sets it): still clear after it
//   pause     the pause menu (120 frames) while the spawner waits: its timer stands still, Julius comes that much later
//   boss / warp (0:10, 6:7, 0:1)   no spawner, no Julius ("not allowed")
//   hit       from one savestate the same bot fight (600 frames) once with jbx_on_damaged and once with his vanilla
//             callback: the same HP and state on every step (DamageEnemy's steps and his hurt reaction)
//   grandCross his HP below a third: his cast sets GlobalFlags 0x1000 (0:3: the cross cannot load); the next room load
//             clears it, and so does his removal; set before his create, the bit is left alone
//   pendingCross 0:6 (the cross loads): the lethal hit's result written while his cross runs: his own update finishes
//             the cross (cross entity gone, the hold pointer 0x0201316C cleared, 0x1000 cleared), then the death effect
//   kill      the bot's lethal hit: the common death effect (flame particles, update 0x0806E525), the entity gone
//             within 100 frames; never song 0x25, BossFlags and the fight bit unchanged, the bestiary bit of 0x6E set
//             (left as it was when he has his own stats), exactly the room's kill bit new; the name popup's string
//             (0x02000420) is the enemy table's (his own string 0x68F with his own stats, never the table's)
//   again     0:5 gets him; through its left door into 0:3 (a door load): none; back into 0:5: Julius; 0:3 by teleport:
//             none
//   save      the statue in 0:14: the kill bit reaches the file's slot in SRAM; reset, load: the bits are back, 0:3 has
//             no Julius, 0:5 does
//   newgame   reset, the kill bits set to 0xFF at the file select, NEW GAME on file 2: every kill bit 0, 0:3 gets
//             Julius
//   hookoff   the gym's hook-off toggle of hook 12 (mailbox toggle 12): "off", no spawner; toggled back: Julius; the
//             toggle while a spawner waits: it holds; the core's kill switch (0x0203F006 = 1): "off"
// perArea (vanilla map, one room per area): the option block allows 13 rooms, one eligible room per area; Julius in
//             the Castle Corridor's rolled room, none in 0:3 (another eligible room there; or 0:5 when 0:3 rolled)
// oneArea (vanilla map, one area): the allowed rooms are the rolled area's eligible rooms; Julius in two of them (6:0,
//             6:8 on the build's seed: the Clock Tower), none in 0:3; a kill in the first sets the kill bits of every
//             allowed room, so the second has no Julius
// cs26 (CopperSoul 2026 + QoL, its gear reset on; and the same ROM without JB-X): the opening event run on both with
//             the same inputs: the same entities (every slot but the spawner) and room palettes on every sample, so
//             every actor of the event loaded; no Julius in it; the spawner's timers stand still while the event runs
//             (GlobalFlags & 0x201) and advance after it (then it holds: the room's four palettes are in use); then a
//             kill with a non-starting weapon equipped: the gear stays; the control: the same kill with his vanilla
//             callback resets it. His own stats (Fuse rolled the enemy stats): his record differs from the enemy
//             table's Julius (the Garden's roll) and is what his entity carries after the create; the name popup and
//             the bestiary as under "kill"; his Grand Cross line is a third of his own HP (an HP between the two
//             thirds, then one below both: cast or not as his own record says); a hit of his carries his own attack
//             (+0x3C while he attacks); with his vanilla callback (as the Garden's Julius has it) the popup is the
//             table's string and the kill sets the bestiary bit
// ruleset (the DiamondSoul ruleset's base and mods, Second Julius among them): Second Julius's hook is in the ROM;
//             our Julius keeps jbx_on_damaged for 300 frames and Second Julius stays idle; his kill: the death effect,
//             no twin, Second Julius still idle; his own stats on the entity, his own name popup, the bestiary left
// Harness RAM writes (nothing else of the game is changed): Change_Room's words (jbx-lib.mjs changeRoom); Soma's HP
// and max HP 9999 and his invulnerability timer (0x02000502, player +0x1E) every frame, so nothing knocks him away
// (god mode through the gym's mailbox too); for a kill Julius's HP (+0x34) 1 and his Grand Cross counted as cast (+0x14
// bit 3: at HP 1 he would cast it first); his HP 1500 for the Grand Cross cases (and the two HP values of the Grand
// Cross line of his own stats); his update = jbx_pending in
// pendingCross; his +0x80 = 0x080D1A45 for the two vanilla-callback controls; 0x0200A074 bit 1 in menusOff;
// GlobalFlags 0x1000 once; the equipped weapon (0x02013268) for the gear check; the kill bits 0xFF at the file select;
// the core's kill switch 0x0203F006.
//
//   node tools/emu/scripts/jbx-smoke.mjs --out <scratch dir> --build [--rom <clean.gba>] [--only every,cs26] [--json f]
//   node tools/emu/scripts/jbx-smoke.mjs --out <scratch dir> --dir <dir of the jbx-*.gba> [--only ...] [--json f]
// ROMs, states and screenshots go to --out (never into the project).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { bootToTitle, inControl, newGameToControl, startNewGame, waitForControl } from './aos-flow.mjs';
import { mailbox, must, parseArgs, roomEntities, safeOutDir } from './juliusTwin-lib.mjs';
import { G, JBX_BUILDS, JBX_KILL_OFFSETS, JBX_RAM, JULIUS, ENTITY, PART_SLOT0, PART_SLOTS, ROOM_SLOT0, ROOM_SLOTS, AREA_NAMES, buildJbxRoms, changeRoom, decodeJbxRam, entityAt, hex, jbxEntities, jbxSymbols, killBit, placements, readJbxRom, readKillBytes, sramKillAddr, JBX_NAME_STRING } from './jbx-lib.mjs';
import { installedHooks } from './diamond-all-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
/** The rooms the parts enter (sector:room). */
export const JBX_SMOKE_ROOMS = Object.freeze({ normal: '0:3', other: '0:5', third: '0:6', save: '0:14', transition: '0:4', boss: ['0:10', '6:7'], warp: '0:1', oneArea: ['6:0', '6:8'] });
export const JBX_PARTS = ['every', 'perArea', 'oneArea', 'cs26', 'ruleset'];
const INVULN = 0x02000502; // player +0x1E: invulnerability frames
const JT_RAM = 0x0203f280; // Second Julius's RAM block (JTR_PHASE +0, JTR_TWIN +8, JTR_FIGHTS +0x19)
const HOLD = 0x0201316c; // the object Soma's movement is held by (Grand Cross: the cross entity)
const LOAD_FRAMES = 240; // a teleport loads the room within this many frames
const ABSENT_FRAMES = 300; // a room without a spawner is watched this long
const SPAWN_WINDOW = [148, 152]; // frames from the room load to his create (the IPS: 150 / 151)

// ------------------------------------------------------------------------------------------------ sampling
const REGIONS = [
  [JBX_RAM.base, JBX_RAM.size],
  [G.frame, 4],
  [G.room, 4],
  [ROOM_SLOT0, ROOM_SLOTS * ENTITY],
  [G.player, ENTITY],
  [G.playerPos, 8],
  [G.globalFlags, 4],
  [G.currentBoss, 4],
  [G.pauseFlags, 1],
  [G.palettes, 16],
  [G.song, 2],
  [G.bossFlags, 2],
];

function decode(bufs, sym) {
  const [ram, fc, room, slots, pl, pos, gf, boss, pause, pal, song, bf] = bufs;
  return {
    ram: decodeJbxRam(ram), fc: fc.readUInt32LE(0), room: room.readUInt32LE(0), slots, ents: jbxEntities(slots, sym),
    player: { fx: pl.readInt32LE(0x40), fy: pl.readInt32LE(0x44), x: pl.readInt16LE(0x42), y: pl.readInt16LE(0x46) },
    pos: { fx: pos.readInt32LE(0), fy: pos.readInt32LE(4) }, gf: gf.readUInt32LE(0), boss: boss.readUInt32LE(0), pause: pause[0],
    pal: [0, 4, 8, 12].map((o) => pal.readUInt32LE(o)), song: song.readUInt16LE(0), bossFlags: bf.readUInt16LE(0),
  };
}

/** Soma kept safe (harness writes): HP and max HP 9999, invulnerable, so no hit knocks him off his spot. */
async function guard(emu) {
  await emu.write(G.maxHp, 16, 9999);
  await emu.write(G.hp, 16, 9999);
  await emu.write(INVULN, 8, 0x3c);
}

/** One frame (keys held as they are), then the sample. */
async function frame(t) {
  await guard(t.emu);
  const r = await t.emu.step('=', 1, REGIONS);
  must(r.reply, 'frame');
  return decode(r.regions, t.sym);
}

async function sampleNow(t) {
  return decode(await t.emu.readMulti(REGIONS), t.sym);
}

const julius = (s) => s.ents.juliuses.find((j) => j.addr === s.ram.entity) ?? s.ents.juliuses[0] ?? null;

// ------------------------------------------------------------------------------------------------ room visits
/**
 * Teleports into `key` (or, with `walk`, holds that direction until Soma walks through a door into it), then Soma is
 * still and the spawner is followed to his create. Returns the visit's facts: status at the load, frames to the
 * create, the noted spot against Soma's, the three side effects before / after, his callback.
 */
async function visit(t, key, { wait = 420, beforeCreate = null, walk = null } = {}) {
  const T = t.R.get(key);
  const pl = placements(t.R, key)[0];
  if (!T || !pl) throw new Error(`no placement for room ${key}`);
  await t.emu.keys(walk ?? 'none');
  const before = decodeJbxRam(await t.emu.readBytes(JBX_RAM.base, JBX_RAM.size));
  if (!walk) await changeRoom(t.emu, T.ptr, pl);
  let s = null;
  let load = null;
  for (let n = 0; n < (walk ? 900 : LOAD_FRAMES) && !load; n++) {
    s = await frame(t);
    if (s.ram.loads !== before.loads && s.room === T.ptr) load = s;
  }
  await t.emu.keys('none');
  if (!load) throw new Error(`room ${key}: no room load within ${walk ? 900 : LOAD_FRAMES} frames`);
  const v = { key, k: T.k, status: load.ram.statusText, room: load.ram.room, loadFrame: load.fc, spawner: load.ents.spawners.length, gfAtLoad: hex(load.gf) };
  if (load.ram.statusText !== 'spawner') {
    let seen = 0;
    for (let n = 0; n < ABSENT_FRAMES; n++) {
      s = await frame(t);
      seen += s.ents.spawners.length + s.ents.juliuses.length;
    }
    v.absent = seen === 0 && s.ram.julius === before.julius;
    return v;
  }
  const spAddr = load.ents.spawners[0]?.addr;
  let prev = load;
  let sampled = null;
  for (let n = 0; n < wait; n++) {
    s = await frame(t);
    const sp = s.ents.spawners.find((e) => e.addr === spAddr);
    if (!sampled && sp?.state === 1) {
      sampled = { frames: s.fc - load.fc, spot: { fx: sp.fx, fy: sp.fy }, somaBefore: { fx: prev.player.fx, fy: prev.player.fy }, somaNow: { fx: s.player.fx, fy: s.player.fy } };
    }
    if (beforeCreate && sp?.state === 1) await beforeCreate(sp);
    if (s.ram.julius !== before.julius) {
      const j = julius(s);
      v.created = s.ram.julius - before.julius;
      v.frames = s.ram.frame - load.fc;
      v.sampled = sampled;
      v.julius = j && { slot: j.slot, update: hex(j.update), id: j.id, state: j.state, varA: j.varA, hp: j.hp, atk: j.atk, def: j.def, x: j.x, y: j.y, fx: j.fx, onDamaged: hex(j.onDamaged) };
      v.sideEffects = { before: { fight: prev.gf & 2, boss: hex(prev.boss), pause: prev.pause & 2 }, after: { fight: s.gf & 2, boss: hex(s.boss), pause: s.pause & 2 } };
      v.failed = s.ram.failed - before.failed;
      v.entity = j?.addr ?? null;
      return v;
    }
    if (!sp && !s.ents.juliuses.length) break;
    prev = s;
  }
  v.created = 0;
  v.holds = s.ram.holds - before.holds;
  return v;
}

/** His stats after the create: his own record's when the build has one (Fuse rolled the enemy stats), else the enemy table's. */
const statsOf = (t) => t.R.opts?.stats ?? t.R.table;
const hasStats = (t, v) => !!v.julius && v.julius.hp === statsOf(t).hp && v.julius.atk === statsOf(t).atk && v.julius.def === statsOf(t).def;

/**
 * The visit's checks: a spawner, Julius at the noted spot in the frame window, side effects undone, our callback, his
 * HP, attack and defence.
 */
function spawnChecks(t, v) {
  const sa = v.sampled;
  return {
    stats: hasStats(t, v),
    spawner: v.status === 'spawner',
    julius: v.created === 1 && v.julius?.update === hex(JULIUS.update) && v.julius.id === JULIUS.id && v.julius.varA === 0 && v.failed === 0,
    timing: v.frames >= SPAWN_WINDOW[0] && v.frames <= SPAWN_WINDOW[1] && sa?.frames >= 29 && sa.frames <= 31,
    spot: !!sa && sa.spot.fx === sa.somaBefore.fx && sa.spot.fy === sa.somaBefore.fy && v.julius?.fx === sa.spot.fx,
    sideEffects: !!v.sideEffects && JSON.stringify(v.sideEffects.before) === JSON.stringify(v.sideEffects.after),
    callback: v.julius?.onDamaged === hex((t.sym.jbx_on_damaged | 1) >>> 0),
  };
}

function addChecks(t, prefix, obj) {
  for (const [k, ok] of Object.entries(obj)) t.checks[`${prefix}.${k}`] = !!ok;
}

// ------------------------------------------------------------------------------------------------ fights
/**
 * A fighting bot on our Julius (after juliusTwin-lib's chaseAndHit, kept inside the room): Soma walks towards him and
 * swings when he is close, jumps now and then when he is high, and keeps 48 px from the room's left and right edges (32
 * px for a turn: a door there would take him out of the room). Soma is guarded every step. Ends when `done` or after
 * maxFrames.
 */
async function fight(t, addr, { maxFrames, done = async () => false, onStep = null }) {
  let st = (await t.emu.status()).aos;
  let n = 0;
  let swings = 0;
  while (n < maxFrames) {
    const ents = await roomEntities(t.emu);
    if (await done(ents, st, n)) {
      await t.emu.keys('none');
      return { done: true, frames: n, swings };
    }
    let keys = 'none';
    if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else {
      const j = ents.find((e) => e.addr === addr);
      if (j) {
        const width = (t.R.byPtr.get(parseInt(st.room, 16))?.w ?? 1) * 256;
        const dx = j.x - st.player.x;
        const dir = dx >= 0 ? 'RIGHT' : 'LEFT';
        const room = dir === 'RIGHT' ? width - st.player.roomX : st.player.roomX; // px to the edge he would walk to
        const k = [];
        if ((Math.abs(dx) > 28 && room > 48) || (n % 28 < 2 && room > 32)) k.push(dir);
        if (Math.abs(dx) <= 56 && n % 14 < 3) {
          k.push('B');
          if (n % 14 === 0) swings++;
        }
        if (j.y < st.player.y - 40 && n % 64 >= 40 && n % 64 < 52) k.push('A');
        keys = k.length ? k.join('+') : 'none';
      }
    }
    await t.emu.keys(keys);
    const r = must(await t.emu.run(2), 'fight');
    n += r.ran ?? 2;
    st = r.status.aos;
    await guard(t.emu);
    if (onStep) await onStep(ents, st, n);
  }
  await t.emu.keys('none');
  return { done: false, frames: n, swings };
}

/** 600 frames of the bot on Julius: his HP and state after every step. */
async function hitTrace(t, addr) {
  const trace = [];
  const r = await fight(t, addr, {
    maxFrames: 600,
    onStep: async () => {
      const b = await t.emu.readBytes(addr, 0x48);
      trace.push(`${b.readInt16LE(0x34)}/${b[0x0a]}/${b.readInt16LE(0x42)}`);
    },
  });
  const hps = trace.map((x) => Number(x.split('/')[0]));
  let hits = 0;
  for (let i = 1; i < hps.length; i++) if (hps[i] < hps[i - 1]) hits++;
  return { trace, hits, frames: r.frames, swings: r.swings, hpLost: hps.length ? hps[0] - hps.at(-1) : 0 };
}

/**
 * Julius's HP to 1 (harness write), the bot hits until the lethal hit, then every frame to the end of the removal. The
 * facts: the statuses on the way, frames from the lethal hit to the entity's deletion, flame particles, song,
 * BossFlags, the fight bit, the bestiary bit, the kill bits before / after, the gear.
 */
async function kill(t, addr, { maxFrames = 3000 } = {}) {
  const s0 = await sampleNow(t);
  const kills0 = s0.ram.kills;
  const removed0 = s0.ram.removed;
  const bits0 = await readKillBytes(t.emu);
  const bestiary0 = await t.emu.read(G.bestiary, 8);
  const equip0 = (await t.emu.readBytes(G.equip, 6)).toString('hex');
  // HP 1 and his Grand Cross counted as cast (+0x14 bit 3): below a third of his HP he would cast it first (583 frames)
  await t.emu.write(addr + 0x14, 8, (await t.emu.read(addr + 0x14, 8)) | 0x08);
  await t.emu.write(addr + 0x34, 16, 1);
  let song25 = false;
  const songs = new Set([s0.song]);
  const names = new Set(); // the name popup's string id on the way
  const f = await fight(t, addr, {
    maxFrames,
    done: async () => decodeJbxRam(await t.emu.readBytes(JBX_RAM.base, JBX_RAM.size)).kills !== kills0,
    onStep: async () => {
      const song = await t.emu.read(G.song, 16);
      songs.add(song);
      song25 ||= song === JULIUS.killSong;
      names.add(await t.emu.read(G.msgString, 16));
    },
  });
  await t.emu.keys('none');
  names.add(await t.emu.read(G.msgString, 16));
  const k = { hit: f.done, botFrames: f.frames, statuses: [], kills: 0, names: [...names].map((x) => hex(x, 4)) };
  if (!f.done) return k;
  let s = await sampleNow(t);
  k.statuses.push(s.ram.statusText);
  k.kills = s.ram.kills - kills0;
  const lethalFrame = s.fc;
  let flames = 0;
  let gone = null;
  let fight2 = false;
  for (let n = 0; n < 240 && gone === null; n++) {
    s = await frame(t);
    if (k.statuses.at(-1) !== s.ram.statusText) k.statuses.push(s.ram.statusText);
    songs.add(s.song);
    song25 ||= s.song === JULIUS.killSong;
    fight2 ||= (s.gf & 2) !== 0;
    const parts = await t.emu.readBytes(PART_SLOT0, PART_SLOTS * ENTITY);
    for (let i = 0; i < PART_SLOTS; i++) if (parts.readUInt32LE(i * ENTITY) === JULIUS.flames) flames++;
    const e = entityAt(s.slots, (addr - ROOM_SLOT0) / ENTITY);
    if (e.update === 0 || s.ram.removed !== removed0) gone = s.fc - lethalFrame;
  }
  for (let n = 0; n < 60; n++) {
    s = await frame(t);
    songs.add(s.song);
    song25 ||= s.song === JULIUS.killSong;
  }
  const bits1 = await readKillBytes(t.emu);
  Object.assign(k, {
    goneAfter: gone,
    flames,
    removed: s.ram.removed - removed0,
    song25,
    songs: [...songs].map((x) => hex(x, 4)),
    bossFlags: [hex(s0.bossFlags, 4), hex(s.bossFlags, 4)],
    fightBit: fight2 || (s.gf & 2) !== 0,
    grandCross: hex(s.gf & 0x1000, 4),
    bestiary: [hex(bestiary0, 2), hex(await t.emu.read(G.bestiary, 8), 2)],
    killRoom: s.ram.killRoom,
    newBits: bits1.flatMap((b, j) => [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (b >> i) & 1 && !((bits0[j] >> i) & 1)).map((i) => 8 * j + i)),
    equip: [equip0, (await t.emu.readBytes(G.equip, 6)).toString('hex')],
    left: s.ents.juliuses.length,
  });
  return k;
}

/**
 * The kill's checks (the room's own bit, or every allowed room's with `area`). With his own stats his name popup is his
 * own string and the kill leaves Julius's bestiary bit (the page shows the enemy table's stats) as it was; without, the
 * table's string and the bit set.
 */
function killChecks(t, k, { room, allowed = null }) {
  const want = allowed ? [...allowed].sort((a, b) => a - b) : [room];
  if (!k.hit) return { lethalHit: false };
  const own = !!t.R.opts?.stats;
  const bit = (i) => parseInt(k.bestiary[i], 16) & JULIUS.bestiaryBit;
  const [name, notName] = own ? [JBX_NAME_STRING, t.R.table.nameId] : [t.R.table.nameId, JBX_NAME_STRING];
  return {
    name: k.names.includes(hex(name, 4)) && !k.names.includes(hex(notName, 4)),
    lethalHit: k.hit && k.kills === 1 && ['lethal hit', 'removing'].includes(k.statuses[0]),
    deathEffect: k.flames > 0 && k.statuses.includes('removing') && k.statuses.at(-1) === 'removed' && k.removed === 1,
    gone: k.goneAfter !== null && k.goneAfter <= 100 && k.left === 0,
    noKillSong: !k.song25,
    bossFlagsKept: k.bossFlags[0] === k.bossFlags[1],
    noFightBit: !k.fightBit && k.grandCross === '0x0000',
    bestiary: own ? bit(1) === bit(0) : bit(1) !== 0,
    killBits: k.killRoom === room && JSON.stringify(k.newBits) === JSON.stringify(want),
  };
}

// ------------------------------------------------------------------------------------------------ his own stats
/**
 * A build after Fuse's enemy-stat roll: his own record is in the option block, differs from the enemy table's Julius
 * (the Garden's roll) and is what his entity carries after the create.
 */
function ownStatsChecks(t, prefix, v) {
  const own = t.R.opts?.stats ?? null;
  const { nameId, ...table } = t.R.table;
  t.facts[`${prefix}.stats`] = { own, table, tableName: hex(nameId, 4), entity: v.julius && { hp: v.julius.hp, atk: v.julius.atk, def: v.julius.def } };
  t.checks[`${prefix}.stats.ownRecord`] = !!own && JSON.stringify(own) !== JSON.stringify(table);
  t.checks[`${prefix}.stats.onEntity`] = !!own && hasStats(t, v);
}

/**
 * From `state` (a fresh Julius, Soma standing still) his HP is written (harness write) and he is watched until his cast
 * decision (GlobalFlags 0x1000, or +0x14 bit 3) or for `frames` frames. Also noted: the attack values his entity carries
 * (+0x3C, what a hit of his deals: +0x1C while he attacks, or one of two fixed values of the game).
 */
async function crossWatch(t, state, addr, hp, frames = 900) {
  await t.emu.loadState(state);
  await t.emu.keys('none');
  await t.emu.write(addr + 0x34, 16, hp);
  const o = ((addr - ROOM_SLOT0) / ENTITY) * ENTITY;
  const attacks = new Set();
  let cast = null;
  for (let n = 0; n < frames && cast === null; n++) {
    const s = await frame(t);
    if (s.slots[o + 0x3c]) attacks.add(s.slots[o + 0x3c]);
    if (s.gf & 0x1000 || s.slots[o + 0x14] & 0x08) cast = n;
  }
  return { hp, cast, attacks: [...attacks].sort((a, b) => a - b) };
}

/**
 * His Grand Cross line (a third of the record's HP) and his attack come from his own record: an HP between the two
 * thirds (when they are 200 or more apart) gets the cast exactly when it is under his own third, an HP below both gets
 * it; the attack value of the enemy table's Julius never shows on his entity, his own does.
 */
async function ownCrossChecks(t, prefix, state, addr) {
  const own = t.R.opts.stats;
  const table = t.R.table;
  const third = (hp) => Math.floor(hp / 3);
  const [lo, hi] = [third(own.hp), third(table.hp)].sort((a, b) => a - b);
  const mid = (lo + hi) >> 1;
  const between = hi - lo >= 200 ? await crossWatch(t, state, addr, mid) : null;
  const below = await crossWatch(t, state, addr, Math.max(1, lo - 100));
  const idle = await crossWatch(t, state, addr, own.hp); // his full HP: no cast, 900 frames of his attacks
  const seen = [...new Set([...(between?.attacks ?? []), ...below.attacks, ...idle.attacks])];
  t.facts[`${prefix}.grandCross`] = { ownThird: third(own.hp), tableThird: third(table.hp), between, below, idle, attacks: seen };
  t.checks[`${prefix}.grandCross.ownLine`] = below.cast !== null && idle.cast === null && (!between || (between.cast !== null) === mid < third(own.hp));
  t.checks[`${prefix}.attack.own`] = seen.includes(own.atk) && ([own.atk, 0x50, 0x4b].includes(table.atk) || !seen.includes(table.atk));
}

// ---------------------------------------------------------------------------------------------- save, reset, new game
/** The save statue of 0:14 (entered at camera 0,0, screen 0x60 / 0x80): right, up, the dialogue confirmed. */
async function statueSave(t) {
  const T = t.R.get(JBX_SMOKE_ROOMS.save);
  const before = decodeJbxRam(await t.emu.readBytes(JBX_RAM.base, JBX_RAM.size)).loads;
  await changeRoom(t.emu, T.ptr, { camX: 0, camY: 0, sx: 0x60, sy: 0x80 });
  for (let n = 0; n < LOAD_FRAMES; n++) if ((await frame(t)).ram.loads !== before) break;
  await waitForControl(t.emu, { maxFrames: 600, stableFrames: 20 });
  await t.emu.keys('RIGHT');
  must(await t.emu.run(16), 'to the statue');
  await t.emu.keys('none');
  must(await t.emu.run(30), 'at the statue');
  must(await t.emu.press('UP', 4, 20), 'save');
  for (let i = 0; i < 12; i++) {
    await guard(t.emu);
    must(await t.emu.run(30), 'save dialogue');
    if ((await t.emu.read(AOS.inputLock, 8)) !== 0) must(await t.emu.press('A', 4, 20), 'save dialogue A');
  }
  await waitForControl(t.emu, { maxFrames: 1200, stableFrames: 20 });
}

/** Power cycle to the title and into the file select's file list. */
async function toFileList(t) {
  await t.emu.config('allow-reset', 1);
  await t.emu.reset();
  await bootToTitle(t.emu);
  for (let i = 0; i < 40 && (await t.emu.read(AOS.gameState, 8)) !== 2; i++) must(await t.emu.press('A', 4, 30), 'title');
  must(await t.emu.run(60), 'file select');
  must(await t.emu.press('A', 4, 40), 'file list');
}

async function inGame(t) {
  must(await t.emu.until(AOS.gameState, 8, '==', 4, 900), 'into the game');
  await waitForControl(t.emu, { maxFrames: 12000 });
  await mailbox(t.emu, 'god', { arg0: 1 });
}

// ------------------------------------------------------------------------------------------------ the parts
async function startPart(t, meta, { boot = true } = {}) {
  t.emu = await AosEmu.start({ rom: meta.file, outDir: t.outDir });
  if (boot) {
    await newGameToControl(t.emu, { reuse: true });
    const g = await mailbox(t.emu, 'god', { arg0: 1 });
    if (!g.consumed) throw new Error('god mode: mailbox not consumed (no gym in this ROM?)');
  }
}

async function partEvery(t) {
  const RM = JBX_SMOKE_ROOMS;
  // the opening ran to the end: Soma controllable after newGameToControl and the god-mode mailbox
  t.checks['every.openingCompletes'] = inControl((await t.emu.status()).aos);
  // no Fuse, no enemy-stat roll: no stats of his own (the visits' "stats" checks are against the enemy table)
  t.checks['every.noOwnStats'] = !!t.R.opts && t.R.opts.stats === null;
  await t.emu.saveState('every-control.state');
  // a normal room, a save room, a transition room
  for (const [name, key] of [['normal', RM.normal], ['save', RM.save], ['transition', RM.transition]]) {
    await t.emu.loadState('every-control.state');
    const v = await visit(t, key);
    t.facts[`every.${name}`] = v;
    addChecks(t, `every.${name}`, spawnChecks(t, v));
    if (name === 'normal') {
      must(await t.emu.run(2), 'after the create');
      await t.emu.saveState('every-julius.state');
      t.normalJulius = v.entity;
      await t.emu.screenshot('every-julius.png', { allowStale: true }).catch(() => {});
    }
  }
  // the create's side effects against a value the game would not leave: the menus switched off (0x0200A074 bit 1
  // cleared, harness write) shortly before it; his create switches them on, the module puts the bit back
  {
    await t.emu.loadState('every-control.state');
    let wrote = false;
    const v = await visit(t, RM.third, {
      beforeCreate: async (sp) => {
        if (wrote || sp.sub < 110) return;
        wrote = true;
        await t.emu.write(G.pauseFlags, 8, (await t.emu.read(G.pauseFlags, 8)) & ~2);
      },
    });
    t.facts['every.menusOff'] = { created: v.created, sideEffects: v.sideEffects };
    t.checks['every.menusOff.keptOff'] = wrote && v.created === 1 && v.sideEffects.before.pause === 0 && v.sideEffects.after.pause === 0;
  }
  // the pause menu while the spawner waits: entities are frozen, so are its timers; Julius comes that much later
  {
    await t.emu.loadState('every-control.state');
    const p = { opened: false };
    const v = await visit(t, RM.third, {
      wait: 900,
      beforeCreate: async (sp) => {
        if (p.opened || sp.sub < 60) return;
        p.opened = true;
        p.sub = sp.sub;
        must(await t.emu.press('START', 4, 4), 'pause');
        p.menu = await t.emu.read(AOS.menuState, 8);
        must(await t.emu.run(120), 'paused');
        p.subPaused = (await t.emu.readBytes(sp.addr + 0x0a, 2))[1];
        must(await t.emu.press('B', 4, 4), 'unpause');
        must(await t.emu.until(AOS.menuState, 8, '==', 1, 300), 'back in the game');
      },
    });
    t.facts['every.pause'] = { ...p, created: v.created, frames: v.frames };
    t.checks['every.pause.timersFrozen'] = p.menu === 6 && p.subPaused - p.sub <= 1 && v.created === 1 && v.frames >= SPAWN_WINDOW[0] + 120;
  }
  // boss rooms and a warp room: nothing
  for (const key of [...RM.boss, RM.warp]) {
    await t.emu.loadState('every-control.state');
    const v = await visit(t, key);
    t.facts[`every.none.${key}`] = v;
    t.checks[`every.none.${key}`] = v.status === 'not allowed' && v.spawner === 0 && v.absent === true;
  }
  // the hit: jbx_on_damaged against his vanilla callback, from one savestate
  const traces = {};
  for (const cb of ['jbx', 'vanilla']) {
    await t.emu.loadState('every-julius.state');
    await t.emu.write(t.normalJulius + 0x80, 32, cb === 'jbx' ? (t.sym.jbx_on_damaged | 1) >>> 0 : JULIUS.onDamaged);
    traces[cb] = await hitTrace(t, t.normalJulius);
  }
  t.facts['every.hit'] = { hits: traces.jbx.hits, hpLost: traces.jbx.hpLost, vanillaHits: traces.vanilla.hits, vanillaHpLost: traces.vanilla.hpLost, steps: traces.jbx.trace.length };
  t.checks['every.hit.sameAsVanilla'] = traces.jbx.hits >= 2 && JSON.stringify(traces.jbx.trace) === JSON.stringify(traces.vanilla.trace);
  // Grand Cross: his cast decision sets GlobalFlags 0x1000 (also when the cross cannot load: all four of 0:3's room
  // palettes are in use); it was clear before his create, so the next room load clears it, and so does his removal
  await t.emu.loadState('every-julius.state');
  {
    await t.emu.write(t.normalJulius + 0x34, 16, 1500); // below a third of his HP (2000): he casts (harness write)
    let set = null;
    for (let n = 0; n < 900 && set === null; n++) if ((await frame(t)).gf & 0x1000) set = n;
    await t.emu.saveState('every-gc.state');
    const v = await visit(t, RM.other);
    t.facts['every.grandCross'] = { castAfter: set, gfAtNextLoad: v.gfAtLoad };
    t.checks['every.grandCross.clearedAtLoad'] = set !== null && (parseInt(v.gfAtLoad, 16) & 0x1000) === 0;
    await t.emu.loadState('every-gc.state');
    const kg = await kill(t, t.normalJulius);
    t.facts['every.grandCross.kill'] = { hit: kg.hit, statuses: kg.statuses, grandCross: kg.grandCross ?? null };
    t.checks['every.grandCross.clearedAtRemoval'] = set !== null && kg.hit && kg.grandCross === '0x0000' && kg.statuses.at(-1) === 'removed';
  }
  // the removal waits out a running Grand Cross (0:6: the cross loads there): the lethal hit's result written while his
  // cross runs (update jbx_pending, HP 1; harness writes, as no hit reaches him in the air and Soma is held by the
  // cross), then his own update finishes the cross (cross entity gone, the hold pointer 0x0201316C cleared) before the
  // death effect starts
  await t.emu.loadState('every-control.state');
  {
    const v = await visit(t, RM.third);
    const a = v.entity;
    const slot = (a - ROOM_SLOT0) / ENTITY;
    const crosses = (x) => Array.from({ length: ROOM_SLOTS }, (_, i) => x.slots.readUInt32LE(i * ENTITY)).filter((u) => u === JULIUS.cross).length;
    const pending = (t.sym.jbx_pending | 1) >>> 0;
    const dying = (t.sym.jbx_dying | 1) >>> 0;
    await t.emu.write(a + 0x34, 16, 1500);
    let cast = null;
    let s;
    for (let n = 0; n < 900 && cast === null; n++) {
      s = await frame(t);
      if (entityAt(s.slots, slot).state === 8 && crosses(s) && (await t.emu.read(HOLD, 32))) cast = n;
    }
    const r = { cast, pendingFrames: 0, stateAtRemoval: null, gone: null };
    if (cast !== null) {
      await t.emu.write(a + 0x34, 16, 1);
      await t.emu.write(a, 32, pending);
      for (let n = 0; n < 900 && r.gone === null; n++) {
        s = await frame(t);
        const j = entityAt(s.slots, slot);
        if (j.update === pending) r.pendingFrames++;
        if (j.update === dying && r.stateAtRemoval === null) r.stateAtRemoval = j.state;
        if (j.update !== pending && j.update !== dying) r.gone = n;
      }
      r.crossLeft = crosses(s);
      r.hold = hex(await t.emu.read(HOLD, 32));
      r.gf = hex(s.gf & 0x1000, 4);
      r.status = s.ram.statusText;
    }
    t.facts['every.pendingCross'] = r;
    t.checks['every.pendingCross.waitsForTheCross'] = cast !== null && r.pendingFrames >= 100 && r.stateAtRemoval !== null && ![1, 8, 9, 12, 13].includes(r.stateAtRemoval) && r.stateAtRemoval < 16;
    t.checks['every.pendingCross.crossOverThenRemoved'] = r.gone !== null && r.crossLeft === 0 && r.hold === hex(0) && r.gf === '0x0000' && r.status === 'removed';
  }
  // set before his create (another Julius's cast): left alone at the next load
  await t.emu.loadState('every-control.state');
  {
    await t.emu.write(G.globalFlags, 32, (await t.emu.read(G.globalFlags, 32)) | 0x1000);
    const v = await visit(t, RM.other);
    const w = await visit(t, RM.third);
    t.checks['every.grandCross.keptWhenSetBefore'] = v.created === 1 && (parseInt(w.gfAtLoad, 16) & 0x1000) !== 0;
  }
  // the kill
  await t.emu.loadState('every-julius.state');
  const k = await kill(t, t.normalJulius);
  t.facts['every.kill'] = k;
  addChecks(t, 'every.kill', killChecks(t, k, { room: t.R.get(RM.normal).k }));
  await t.emu.screenshot('every-killed.png', { allowStale: true }).catch(() => {});
  // another room: Julius; through its left door into the killed room (a door load, menu state 3): none; back through
  // that door: Julius again; the killed room by teleport: none
  {
    const other = await visit(t, RM.other);
    t.facts['every.other'] = other;
    t.checks['every.other.julius'] = other.status === 'spawner' && other.created === 1;
    const into = await visit(t, RM.normal, { walk: 'LEFT' });
    t.facts['every.door.into'] = into;
    t.checks['every.door.killedBefore'] = into.status === 'killed before' && into.spawner === 0 && into.absent === true;
    const back = await visit(t, RM.other, { walk: 'RIGHT' });
    t.facts['every.door.back'] = back;
    addChecks(t, 'every.door.back', spawnChecks(t, back));
    const again = await visit(t, RM.normal);
    t.facts['every.again'] = again;
    t.checks['every.again.killedBefore'] = again.status === 'killed before' && again.spawner === 0 && again.absent === true;
  }
  // save at the statue, reset, load
  const bits = await readKillBytes(t.emu);
  const k3 = t.R.get(RM.normal).k;
  await statueSave(t);
  const file = await t.emu.read(G.saveFile, 8);
  const sram = await t.emu.read(sramKillAddr(file, k3 >> 3), 8); // [0x02000428] = the file's save slot (2 x file)
  t.facts['every.statue'] = { file, sramByte: hex(sram, 2), ramByte: hex(bits[k3 >> 3], 2) };
  t.checks['every.statue.bitInSram'] = ((sram >> (k3 & 7)) & 1) === 1 && sram === bits[k3 >> 3];
  await toFileList(t);
  must(await t.emu.press('A', 4, 40), 'load file 1');
  await inGame(t);
  const loaded = await readKillBytes(t.emu);
  t.checks['every.load.bitsBack'] = JSON.stringify(loaded) === JSON.stringify(bits) && killBit(loaded, k3) === 1;
  {
    const v = await visit(t, RM.normal);
    t.facts['every.load.normal'] = v;
    t.checks['every.load.killedBefore'] = v.status === 'killed before' && v.absent === true;
    const o = await visit(t, RM.other);
    t.checks['every.load.otherJulius'] = o.status === 'spawner' && o.created === 1;
  }
  // a new game on file 2: the kill bits cleared
  await toFileList(t);
  for (const a of JBX_KILL_OFFSETS) await t.emu.write(0x02000000 + a, 8, 0xff);
  must(await t.emu.press('RIGHT', 4, 30), 'file 2');
  must(await t.emu.press('A', 4, 40), 'NEW GAME');
  for (let i = 0; i < 8 && (await t.emu.read(AOS.gameState, 8)) !== 4; i++) {
    must(await t.emu.press('START', 4, 40), 'name entry');
    const r = await t.emu.until(AOS.gameState, 8, '==', 4, 300);
    if (r.met) break;
  }
  await inGame(t);
  const fresh = await readKillBytes(t.emu);
  t.facts['every.newgame'] = { file: await t.emu.read(G.saveFile, 8), bits: fresh };
  t.checks['every.newgame.bitsClear'] = fresh.every((b) => b === 0);
  {
    const v = await visit(t, RM.normal);
    t.checks['every.newgame.juliusAgain'] = v.status === 'spawner' && v.created === 1;
  }
  // the hook-off toggle of hook 12, the core's kill switch
  await t.emu.loadState('every-control.state');
  {
    const off = await mailbox(t.emu, 'toggle', { arg0: 12 });
    const mask = await t.emu.read(G.hookOff, 16);
    const v = await visit(t, RM.other);
    t.facts['every.hookoff'] = { mailbox: off, mask: hex(mask, 4), visit: v };
    t.checks['every.hookoff.off'] = off.consumed && (mask & (1 << 12)) !== 0 && v.status === 'off' && v.spawner === 0 && v.absent === true;
    const on = await mailbox(t.emu, 'toggle', { arg0: 12 });
    const mask2 = await t.emu.read(G.hookOff, 16);
    const v2 = await visit(t, RM.third);
    t.checks['every.hookoff.backOn'] = on.consumed && (mask2 & (1 << 12)) === 0 && v2.status === 'spawner' && v2.created === 1;
  }
  await t.emu.loadState('every-control.state');
  {
    // the toggle while a spawner waits: it holds; back on: Julius
    const T = t.R.get(RM.other);
    const before = decodeJbxRam(await t.emu.readBytes(JBX_RAM.base, JBX_RAM.size));
    await changeRoom(t.emu, T.ptr, placements(t.R, RM.other)[0]);
    let s;
    for (let n = 0; n < LOAD_FRAMES; n++) if ((s = await frame(t)).ram.loads !== before.loads) break;
    for (let n = 0; n < 60; n++) s = await frame(t);
    await mailbox(t.emu, 'toggle', { arg0: 12 });
    const sp0 = s.ents.spawners[0];
    let held = true;
    for (let n = 0; n < 300; n++) {
      s = await frame(t);
      held &&= s.ents.juliuses.length === 0 && s.ram.julius === before.julius;
    }
    const sp1 = s.ents.spawners[0];
    await mailbox(t.emu, 'toggle', { arg0: 12 });
    let back = null;
    for (let n = 0; n < 200 && back === null; n++) if ((s = await frame(t)).ram.julius !== before.julius) back = n;
    t.facts['every.hookoff.waiting'] = { before: sp0 && [sp0.state, sp0.sub], after: sp1 && [sp1.state, sp1.sub], backAfter: back };
    t.checks['every.hookoff.spawnerHolds'] = held && !!sp0 && !!sp1 && sp0.state === sp1.state && sp1.sub - sp0.sub <= 2 && back !== null;
  }
  await t.emu.loadState('every-control.state');
  {
    await t.emu.write(G.coreKill, 8, 1);
    const v = await visit(t, RM.third);
    await t.emu.write(G.coreKill, 8, 0);
    t.checks['every.coreKill.off'] = v.status === 'off' && v.spawner === 0 && v.absent === true;
  }
}

async function partPerArea(t) {
  const o = t.R.opts;
  const areas = [...o.allowed].map((k) => t.R.rooms[k].area);
  t.facts['perArea.allowed'] = [...o.allowed].map((k) => t.R.rooms[k].key);
  t.checks['perArea.oneRoomPerArea'] = o.mode === 'roomPerArea' && o.allowed.size === 13 && new Set(areas).size === 13 && [...o.allowed].every((k) => t.R.rooms[k].eligible);
  const rolled = t.R.rooms.find((r) => r.area === 0 && o.allowed.has(r.k)).key;
  const notRolled = rolled === JBX_SMOKE_ROOMS.normal ? JBX_SMOKE_ROOMS.other : JBX_SMOKE_ROOMS.normal;
  await t.emu.saveState('perArea-control.state');
  const v = await visit(t, rolled);
  t.facts['perArea.rolled'] = v;
  addChecks(t, 'perArea.rolled', { julius: v.status === 'spawner' && v.created === 1 && v.julius?.onDamaged === hex((t.sym.jbx_on_damaged | 1) >>> 0) });
  await t.emu.loadState('perArea-control.state');
  const n = await visit(t, notRolled);
  t.facts['perArea.notRolled'] = n;
  t.checks['perArea.notRolled.none'] = t.R.get(notRolled).eligible && n.status === 'not allowed' && n.spawner === 0 && n.absent === true;
}

async function partOneArea(t) {
  const o = t.R.opts;
  const area = t.R.rooms[[...o.allowed][0]].area;
  const eligible = t.R.rooms.filter((r) => r.area === area && r.eligible).map((r) => r.k);
  const [a, b] = JBX_SMOKE_ROOMS.oneArea;
  t.facts['oneArea.area'] = { area, name: AREA_NAMES[area], rooms: o.allowed.size };
  t.checks['oneArea.allowedIsArea'] = o.mode === 'oneArea' && (o.flags & 1) === 1 && JSON.stringify([...o.allowed].sort((x, y) => x - y)) === JSON.stringify(eligible);
  t.checks['oneArea.roomsInRolledArea'] = o.allowed.has(t.R.get(a).k) && o.allowed.has(t.R.get(b).k);
  await t.emu.saveState('oneArea-control.state');
  const vb = await visit(t, b);
  t.facts['oneArea.second'] = vb;
  t.checks['oneArea.second.julius'] = vb.status === 'spawner' && vb.created === 1;
  await t.emu.loadState('oneArea-control.state');
  const vo = await visit(t, JBX_SMOKE_ROOMS.normal);
  t.facts['oneArea.otherArea'] = vo;
  t.checks['oneArea.otherArea.none'] = t.R.get(JBX_SMOKE_ROOMS.normal).area !== area && vo.status === 'not allowed' && vo.absent === true;
  await t.emu.loadState('oneArea-control.state');
  const va = await visit(t, a);
  t.facts['oneArea.first'] = va;
  t.checks['oneArea.first.julius'] = va.status === 'spawner' && va.created === 1;
  must(await t.emu.run(2), 'after the create');
  const k = await kill(t, va.entity);
  t.facts['oneArea.kill'] = k;
  addChecks(t, 'oneArea.kill', killChecks(t, k, { room: t.R.get(a).k, allowed: o.allowed }));
  const again = await visit(t, b);
  t.facts['oneArea.afterKill'] = again;
  t.checks['oneArea.afterKill.areaFree'] = again.status === 'killed before' && again.spawner === 0 && again.absent === true;
}

/**
 * The new game's opening with the inputs of waitForControl (A while Soma is not controllable), sampled between the
 * presses: every entity's update but the spawner's and Julius's, the room palettes, the event bits, the spawner.
 */
async function openingTrace(t) {
  await bootToTitle(t.emu);
  await startNewGame(t.emu);
  const trace = [];
  const sp = (t.sym.jbx_spawner | 1) >>> 0;
  let spent = 0;
  for (;;) {
    const [fc, slots, pal, gf, ram] = await t.emu.readMulti([[G.frame, 4], [G.player + ENTITY, 0x48 * ENTITY], [G.palettes, 16], [G.globalFlags, 4], [JBX_RAM.base, JBX_RAM.size]]);
    const ups = [];
    let spawner = null;
    let jul = 0;
    for (let i = 0; i < 0x48; i++) {
      const u = slots.readUInt32LE(i * ENTITY);
      if (!u) continue;
      if (u === sp) spawner = [slots[i * ENTITY + 0x0a], slots[i * ENTITY + 0x0b]];
      else if (u === JULIUS.update && slots[i * ENTITY + 0x36] === JULIUS.id) jul++;
      else ups.push(u);
    }
    trace.push({ fc: fc.readUInt32LE(0), census: ups.sort((x, y) => x - y).map((u) => u.toString(16)).join(','), pal: [0, 4, 8, 12].map((o) => hex(pal.readUInt32LE(o))).join(' '), event: (gf.readUInt32LE(0) & 0x201) !== 0, spawner, julius: jul, ram: decodeJbxRam(ram) });
    const st = await t.emu.status();
    if (inControl(st.aos)) {
      const r = must(await t.emu.run(60), 'opening: idle');
      spent += r.ran;
      if (inControl(r.status.aos)) break;
      continue;
    }
    if (spent > 12000) throw new Error('opening: Soma not controllable after 12000 frames');
    const r = must(st.aos.menuState === 6 ? await t.emu.press('B', 4, 30) : await t.emu.press('A', 2, 10), 'opening');
    spent += r.ran;
  }
  return trace;
}

async function partCs26(t, meta, ctlMeta) {
  // the opening on the ROM without JB-X, then with it
  const ctl = { ...t, emu: await AosEmu.start({ rom: ctlMeta.file, outDir: t.outDir }) };
  let without;
  try {
    without = await openingTrace(ctl);
  } finally {
    const emulator = summary(await ctl.emu.close());
    t.parts.cs26Control = { rom: ctlMeta.name, crc32: ctlMeta.crc32 ?? null, emulator, pass: emulator?.result === 'ok' };
  }
  t.checks['cs26.control.noWatchdogEvent'] = t.parts.cs26Control.pass;
  await startPart(t, meta, { boot: false });
  const withJbx = await openingTrace(t);
  const strip = (x) => ({ fc: x.fc, census: x.census, pal: x.pal });
  const same = withJbx.length === without.length && withJbx.every((x, i) => JSON.stringify(strip(x)) === JSON.stringify(strip(without[i])));
  const lastEvent = withJbx.findLastIndex((x) => x.event);
  const moved = withJbx.findIndex((x) => x.spawner && (x.spawner[0] !== 0 || x.spawner[1] !== 0));
  t.facts['cs26.opening'] = { samples: withJbx.length, controlSamples: without.length, firstDiff: withJbx.findIndex((x, i) => JSON.stringify(strip(x)) !== JSON.stringify(strip(without[i] ?? {}))), lastEventSample: lastEvent, spawnerMovedAt: moved, end: withJbx.at(-1) };
  t.checks['cs26.opening.sameActorsAsWithout'] = same;
  t.checks['cs26.opening.noJulius'] = withJbx.every((x) => x.julius === 0) && withJbx.at(-1).ram.julius === 0;
  t.checks['cs26.opening.timersWaitForEvent'] = withJbx.some((x) => x.event && x.spawner) && (moved < 0 || moved > lastEvent);
  // after the opening: the spawner runs (and holds for a palette slot, or Julius comes)
  let s;
  for (let n = 0; n < 300; n++) s = await frame(t);
  const sp = s.ents.spawners[0];
  t.facts['cs26.afterOpening'] = { spawner: sp && [sp.state, sp.sub], holds: s.ram.holds, julius: s.ram.julius, failed: s.ram.failed, pal: s.pal.map((p) => hex(p)) };
  t.checks['cs26.afterOpening.spawnerRuns'] = (!!sp && sp.state === 1) || s.ram.julius > 0;
  t.checks['cs26.afterOpening.noFailedCreate'] = s.ram.failed === 0;
  const g = await mailbox(t.emu, 'god', { arg0: 1 });
  if (!g.consumed) throw new Error('god mode: mailbox not consumed (no gym in this ROM?)');
  // the gear: a weapon that is not the starting one
  const start = await t.emu.read(G.equip, 8);
  await t.emu.write(G.equip, 8, start === 0x05 ? 0x06 : 0x05);
  await t.emu.saveState('cs26-control.state');
  const v = await visit(t, JBX_SMOKE_ROOMS.normal);
  t.facts['cs26.visit'] = v;
  t.checks['cs26.visit.julius'] = v.status === 'spawner' && v.created === 1;
  ownStatsChecks(t, 'cs26', v);
  must(await t.emu.run(2), 'after the create');
  await t.emu.saveState('cs26-julius.state');
  const k = await kill(t, v.entity);
  t.facts['cs26.kill'] = k;
  addChecks(t, 'cs26.kill', killChecks(t, k, { room: t.R.get(JBX_SMOKE_ROOMS.normal).k }));
  t.checks['cs26.kill.gearKept'] = k.equip[0] === k.equip[1];
  // the control: his vanilla callback (DamageEnemy's end, where the QoL hooks) resets the gear
  await t.emu.loadState('cs26-julius.state');
  await t.emu.write(v.entity + 0x80, 32, JULIUS.onDamaged);
  await t.emu.write(v.entity + 0x34, 16, 1);
  const equip0 = (await t.emu.readBytes(G.equip, 6)).toString('hex');
  const bestiary0 = await t.emu.read(G.bestiary, 8);
  const names = new Set();
  const f = await fight(t, v.entity, {
    maxFrames: 3000,
    done: async (es) => (es.find((e) => e.addr === v.entity)?.hp ?? 1) <= 0,
    onStep: async () => void names.add(hex(await t.emu.read(G.msgString, 16), 4)),
  });
  must(await t.emu.run(30), 'after the vanilla kill');
  const equip1 = (await t.emu.readBytes(G.equip, 6)).toString('hex');
  t.facts['cs26.vanillaKill'] = { hit: f.done, equip: [equip0, equip1], names: [...names], bestiary: [hex(bestiary0, 2), hex(await t.emu.read(G.bestiary, 8), 2)] };
  t.checks['cs26.vanillaKill.gearReset'] = f.done && equip0 !== equip1;
  // a Julius without our callback (as the Garden's): the record hook leaves him the enemy table, the popup is its string
  // and the game's own kill fills his Enemy Data entry
  t.checks['cs26.vanillaKill.tableName'] = f.done && names.has(hex(t.R.table.nameId, 4)) && !names.has(hex(JBX_NAME_STRING, 4));
  t.checks['cs26.vanillaKill.bestiary'] = f.done && (parseInt(t.facts['cs26.vanillaKill'].bestiary[1], 16) & JULIUS.bestiaryBit) !== 0;
  // his Grand Cross line and his attack: his own record's
  await ownCrossChecks(t, 'cs26', 'cs26-julius.state', v.entity);
}

async function partRuleset(t, meta) {
  const layout = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/layout.json'), 'utf8'));
  const hooks = installedHooks(fs.readFileSync(meta.file));
  t.checks['ruleset.secondJuliusInstalled'] = ((hooks >> layout.modules.juliusTwin.hook) & 1) === 1 && meta.ruleset;
  const jt = async () => {
    const b = await t.emu.readBytes(JT_RAM, 0x20);
    return { phase: b[0], twin: b.readUInt32LE(8), fights: b[0x19] };
  };
  const v = await visit(t, JBX_SMOKE_ROOMS.normal);
  t.facts['ruleset.visit'] = v;
  t.checks['ruleset.visit.julius'] = v.status === 'spawner' && v.created === 1 && v.julius?.onDamaged === hex((t.sym.jbx_on_damaged | 1) >>> 0);
  ownStatsChecks(t, 'ruleset', v);
  let kept = true;
  let idle = true;
  for (let n = 0; n < 300; n++) {
    const s = await frame(t);
    const j = s.ents.juliuses.find((e) => e.addr === v.entity);
    kept &&= !!j && j.onDamaged === (t.sym.jbx_on_damaged | 1) >>> 0;
    const r = await jt();
    idle &&= r.phase === 0 && r.twin === 0;
  }
  t.facts['ruleset.secondJulius'] = await jt();
  t.checks['ruleset.notTakenOver'] = kept && idle;
  const k = await kill(t, v.entity);
  t.facts['ruleset.kill'] = k;
  addChecks(t, 'ruleset.kill', killChecks(t, k, { room: t.R.get(JBX_SMOKE_ROOMS.normal).k }));
  const r = await jt();
  t.checks['ruleset.kill.secondJuliusIdle'] = r.phase === 0 && r.twin === 0 && r.fights === 0;
}

function summary(rep) {
  return rep && { result: rep.result, fail: rep.fail ?? null, frames: rep.frames, slots: rep.slots && { roomMax: rep.slots.roomMax, roomLimit: rep.slots.roomLimit, particlesMax: rep.slots.particlesMax, particleLimit: rep.slots.particleLimit } };
}

// ------------------------------------------------------------------------------------------------ the run
export async function runJbxSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runJbxSmoke', args: opts }, () => runJbxSmokeLive(opts));
}

async function runJbxSmokeLive({ dir, out, only = null }) {
  const romDir = path.resolve(dir);
  const outDir = safeOutDir(out || path.join(romDir, 'smoke'));
  const metas = Object.fromEntries(
    JBX_BUILDS.map((b) => {
      const file = path.join(romDir, `${b.name}.gba`);
      const side = path.join(romDir, `${b.name}.json`);
      return [b.name, fs.existsSync(file) ? { ...b, ...(fs.existsSync(side) ? JSON.parse(fs.readFileSync(side, 'utf8')) : {}), file } : null];
    }),
  );
  const parts = only ? JBX_PARTS.filter((p) => [].concat(only).flatMap((x) => String(x).split(',')).includes(p)) : JBX_PARTS;
  const sym = jbxSymbols();
  const report = { pass: false, checks: {}, facts: {}, parts: {} };
  const plan = { every: ['jbx-every'], perArea: ['jbx-perarea'], oneArea: ['jbx-onearea'], cs26: ['jbx-cs26', 'jbx-cs26-off'], ruleset: ['jbx-ruleset'] };
  for (const part of parts) {
    const names = plan[part];
    const missing = names.filter((n) => !metas[n]);
    if (missing.length) {
      report.parts[part] = { error: `missing ROM(s) ${missing.join(', ')} in the ROM directory` };
      continue;
    }
    const meta = metas[names[0]];
    const t = { R: readJbxRom(meta.file), sym, outDir, checks: report.checks, facts: report.facts, parts: report.parts, emu: null };
    const rec = { rom: meta.name, crc32: meta.crc32 ?? null };
    try {
      if (part === 'cs26') await partCs26(t, meta, metas[names[1]]);
      else {
        await startPart(t, meta);
        if (part === 'every') await partEvery(t);
        else if (part === 'perArea') await partPerArea(t);
        else if (part === 'oneArea') await partOneArea(t);
        else if (part === 'ruleset') await partRuleset(t, meta);
      }
    } catch (e) {
      rec.error = e.stack || e.message;
      try {
        await t.emu?.screenshot(`${part}-error.png`, { allowStale: true });
      } catch {
        /* runner gone */
      }
    } finally {
      rec.emulator = summary(t.emu ? await t.emu.close() : null);
    }
    const sl = rec.emulator?.slots;
    report.checks[`${part}.noWatchdogEvent`] = rec.emulator?.result === 'ok';
    report.checks[`${part}.slotsUnderLimits`] = !!sl && sl.roomMax < sl.roomLimit && sl.particlesMax < sl.particleLimit;
    rec.pass = !rec.error && Object.entries(report.checks).filter(([k]) => k.startsWith(`${part}.`)).every(([, v]) => v);
    report.parts[part] = rec;
  }
  report.pass = parts.length > 0 && Object.values(report.parts).every((p) => !p.error && p.pass !== false) && Object.values(report.checks).every(Boolean);
  return report;
}

/** The CLI's ROM build: the project's modules through Vite's SSR loader (gym-roms.mjs loadProject). */
async function buildWithProject(romPath, out) {
  const { loadProject } = await import('./gym-roms.mjs');
  const p = await loadProject();
  try {
    let eng = null;
    const engines = async () => (eng ??= { fuse: await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }), qol: p.qol.createQolEngine() });
    return await buildJbxRoms({ core: p.core, layer: p.diamond.diamondLayer, engines, clean: new Uint8Array(fs.readFileSync(romPath)), out });
  } finally {
    await p.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const rom = args.rom || process.env.AOS_ROM;
  if (!args.out || (args.build && !rom) || (!args.build && !args.dir)) {
    console.error('usage: jbx-smoke.mjs --out <scratch dir> (--build [--rom <clean.gba> | $AOS_ROM] | --dir <ROM dir>) [--only every,perArea,oneArea,cs26,ruleset] [--json f]');
    process.exit(2);
  }
  (async () => {
    const out = safeOutDir(args.out);
    const dir = args.build ? path.join(out, 'roms') : path.resolve(args.dir);
    if (args.build) for (const m of await buildWithProject(rom, dir)) console.log(JSON.stringify({ name: m.name, crc32: m.crc32, spoiler: m.spoiler }));
    const r = await runJbxSmoke({ dir, out: path.join(out, 'smoke'), only: args.only ?? null });
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
    for (const [part, p] of Object.entries(r.parts)) {
      const checks = Object.fromEntries(Object.entries(r.checks).filter(([k]) => k.startsWith(`${part}.`)));
      console.log(JSON.stringify({ part, pass: p.pass ?? false, failed: Object.keys(checks).filter((k) => !checks[k]), checks: Object.keys(checks).length, emulator: p.emulator, error: p.error ?? null }));
    }
    console.log(JSON.stringify({ pass: r.pass }));
    process.exitCode = r.pass ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
