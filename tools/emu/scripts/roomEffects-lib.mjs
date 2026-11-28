// tools/emu/scripts/roomEffects-lib.mjs - shared helpers for the DiamondSoul room-effect and Hard-mode Death smoke
// tests in the window-free emulator (tools/emu): test-ROM building through the project's own TypeScript code (Vite
// SSR loader, like gym-roms.mjs), the gym flow (mailbox teleport, walk through the boss door, wait for the fight)
// and per-frame sampling of the player, the core's boss context and the room-effect module's RAM.
//
// ROM-derived files are written only to the directory the caller names (the scratchpad); never into the project.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS } from '../run.mjs';
import { inControl, roomPointer, waitForControl } from './aos-flow.mjs';
import { GYM, GYM_TARGETS, mailbox } from './gym-matrix.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));

export const ENEMY_IDS = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45, headhunter: 0x6a, julius: 0x6e, death: 0x6b, legion: 0x6c, balore: 0x6d, graham: 0x6f, chaos: 0x70, chaosCore: 0x70 };
export const FLAG_BITS = { creakingSkull: 11, manticore: 10, greatArmor: 15, bigGolem: 12, headhunter: 4, julius: 2, death: 1, legion: 5, balore: 6, graham: 0, chaos: 7, chaosCore: 7 };
export const ROOM_SLOT0 = 0x020012d0;
export const ROOM_SLOTS = 0x2e;
export const ENTITY = 0x84;
export const DS_RAM = 0x0203f000;
/** Core state / boss context offsets (src-asm/diamond/inc/ds_core.inc). */
export const CORE = { epoch: 0x05, ingame: 0x07, hookMask: 0x0a, lastOvr: 0x14, ticks: 0x1c };
export const BC = { base: 0x40, list: 0x00, bossBit: 0x04, bossId: 0x05, gates: 0x06, epoch: 0x07, armed: 0x08, roomFrames: 0x0a, curBoss: 0x0c, scanFrame: 0x10 };
export const BCG = { fight: 0x01, defeated: 0x02, event: 0x04, forced: 0x08, alive: 0x10, julius: 0x20, bossRoom: 0x40, eligible: 0x80 };
/** roomEffects RAM (src/engines/diamond/mods/roomEffects.ts RM_RAM, relative to 0x0203F100). */
export const RM = { base: 0x100, boss: 0x00, mode: 0x01, active: 0x02, phase: 0x03, prevAir: 0x04, bTimer: 0x05, bFrames: 0x06, down: 0x07, list: 0x08, scan: 0x0c, timer: 0x10, prevVy: 0x14, delta: 0x18, lastFrame: 0x1c, magic: 0x20, frames: 0x24, bounces: 0x28, dust: 0x2a, visits: 0x2c, landVy: 0x30 };
export const RM_PHASES = ['off', 'calm', 'left', 'right', 'paused'];
export const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

export function must(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  return reply;
}

/** Refuses an output directory inside the project (ROM-derived files never go there). */
export function safeOutDir(dir) {
  const out = path.resolve(dir);
  const within = (root, d) => {
    const r = path.relative(root, d);
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
  };
  const roots = [REPO, path.resolve(HERE, '..', '..', '..')];
  if (roots.some((r) => within(r, out))) throw new Error(`refusing to write ROMs inside the project (${out}); use the scratchpad`);
  fs.mkdirSync(out, { recursive: true });
  if (roots.some((r) => within(r, fs.realpathSync.native(out)))) throw new Error(`refusing to write inside the project (${out})`);
  return out;
}

// ------------------------------------------------------------------------------------------------ ROM building
/**
 * The project's DiamondSoul layer (every challenge mod is implemented; the stand-ins this once added are gone). Kept
 * so the scripts that build through it stay as they are.
 */
export function challengeLayer(diamond) {
  return diamond.createDiamondLayer();
}

/** The bosses that can have an arena effect: the four boss challenges (since 2026-10-22). */
export const EFFECT_BOSSES = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'];

/**
 * DiamondSoul settings: the gym, plus `effect` ('windy' | 'bouncy' | 'random' | 'both' | null) on every boss that
 * can have one (the four challenge mods, swarms off), plus Hard-mode Death at `death` (null = off). The shared
 * room-effect settings are fixed at their defaults since their owner, Windy / bouncy arenas, was retired (2026-10-22):
 * `shared` must be empty.
 */
export function testSettings(core, { effect = null, death = null, shared = {}, gym = true } = {}) {
  if (Object.keys(shared).length) throw new Error(`the shared room-effect settings are fixed since 2026-10-22 (Windy / bouncy arenas is retired): ${Object.keys(shared).join(', ')}`);
  let d = { enabled: true };
  if (gym) d = core.setDiamondModEnabled(d, 'gym', true);
  if (effect) {
    for (const m of EFFECT_BOSSES) {
      d = core.setDiamondModEnabled(d, m, true);
      d = core.setDiamondParam(d, m, 'swarm', 'off');
      d = core.setDiamondParam(d, m, 'roomEffect', effect);
    }
  }
  if (death) {
    d = core.setDiamondModEnabled(d, 'deathSickles', true);
    d = core.setDiamondParam(d, 'deathSickles', 'level', death);
  }
  return d;
}

/**
 * Builds test ROMs. builds: [{ name, base: 'vanilla' | <combined preset id>, seed?, settings }] -> files + sidecars.
 * `p` = loadProject() of gym-roms.mjs.
 */
export async function buildTestRoms(p, romPath, outDir, builds) {
  const out = safeOutDir(outDir);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const { core, diamond, gym } = p;
  const identity = core.identifyRom(rom);
  if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
  const layer = challengeLayer(diamond);
  let fuse = null;
  let qol = null;
  const results = [];
  for (const b of builds) {
    let bytes;
    let spoiler;
    let targetsRom;
    let writes;
    if (b.base === 'vanilla') {
      const r = layer.apply(rom, b.settings, { seed: b.seed ?? 424242, cleanRom: rom, test: true });
      bytes = r.rom;
      spoiler = r.spoiler;
      writes = r.writes.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner }));
      targetsRom = rom;
    } else {
      fuse ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
      qol ??= p.qol.createQolEngine();
      const s = core.applyCombinedPreset(b.base);
      s.fuse.seed = b.seed ?? 424242;
      s.palette = 'vanilla'; // the DiamondSoul preset sets Symphony of the Colors (2026-10-22): cosmetic, no palette engine here
      s.diamond = b.settings;
      const r = await core.generateCombined(rom, s, { fuse, qol, diamond: layer }, { identity, diamondTest: true });
      bytes = r.rom;
      spoiler = r.spoiler.split('\n').filter((l) => /DiamondSoul|Room effects|Death:|Gym|TEST BUILD|markers/.test(l));
      writes = r.diamond?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null;
      targetsRom = bytes;
    }
    const file = path.join(out, `${b.name}.gba`);
    fs.writeFileSync(file, bytes);
    const meta = { name: b.name, base: b.base, seed: b.seed ?? 424242, file, crc32: core.crc32Hex(core.crc32(bytes)), targets: gym.findGymTargets(targetsRom), spoiler, writes };
    fs.writeFileSync(path.join(out, `${b.name}.json`), JSON.stringify(meta, null, 1));
    results.push(meta);
  }
  return results;
}

// ------------------------------------------------------------------------------------------------ sampling
const s32 = (b, o) => b.readInt32LE(o);
const u32 = (b, o) => b.readUInt32LE(o);
const u16 = (b, o) => b.readUInt16LE(o);

/** Decodes the core / boss context / room-effect RAM (0x0203F000..0x0203F140). */
export function decodeDs(buf) {
  const bc = BC.base;
  const rm = RM.base;
  return {
    epoch: buf[CORE.epoch],
    ingame: buf[CORE.ingame],
    hookMask: u16(buf, CORE.hookMask),
    lastOvr: u32(buf, CORE.lastOvr),
    bossBit: buf[bc + BC.bossBit],
    bossId: buf[bc + BC.bossId],
    gates: buf[bc + BC.gates],
    armed: u16(buf, bc + BC.armed),
    roomFrames: u16(buf, bc + BC.roomFrames),
    curBoss: u32(buf, bc + BC.curBoss),
    rm: {
      boss: buf[rm + RM.boss],
      mode: buf[rm + RM.mode],
      active: buf[rm + RM.active],
      phase: buf[rm + RM.phase],
      bFrames: buf[rm + RM.bFrames],
      bTimer: buf[rm + RM.bTimer],
      down: buf[rm + RM.down],
      timer: u32(buf, rm + RM.timer),
      delta: s32(buf, rm + RM.delta),
      magic: u32(buf, rm + RM.magic),
      lastFrame: u32(buf, rm + RM.lastFrame),
      frames: u32(buf, rm + RM.frames),
      bounces: u16(buf, rm + RM.bounces),
      dust: u16(buf, rm + RM.dust),
      visits: u16(buf, rm + RM.visits),
      landVy: s32(buf, rm + RM.landVy),
    },
  };
}

/** Live room entities with this enemy id: slot, update, state, hp, screen x/y (px). */
export function entitiesOf(slotsBuf, enemyId) {
  const out = [];
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    const update = u32(slotsBuf, o);
    if (!update || slotsBuf[o + 0x36] !== enemyId) continue;
    out.push({ slot: 0x1b + i, addr: ROOM_SLOT0 + o, update, state: slotsBuf[o + 0x0a], hp: slotsBuf.readInt16LE(o + 0x34), x: s32(slotsBuf, o + 0x40) >> 16, y: s32(slotsBuf, o + 0x44) >> 16 });
  }
  return out;
}

/** Room entities whose update pointer equals `update` (e.g. Death's sickles 0x080BDAF1). */
export function entitiesWithUpdate(slotsBuf, update) {
  const out = [];
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    if (u32(slotsBuf, o) === update) out.push({ slot: 0x1b + i, addr: ROOM_SLOT0 + o, state: slotsBuf[o + 0x0a] });
  }
  return out;
}

/**
 * One frame: hold `keys`, run 1 frame, read the DS RAM (and the room slots when `slots`). Returns a compact sample.
 */
export async function step(emu, keys, { slots = false } = {}) {
  if (keys !== undefined) await emu.keys(keys);
  const r = must(await emu.run(1), 'step');
  const a = r.status.aos;
  const ds = decodeDs(await emu.readBytes(DS_RAM, 0x140));
  const sample = {
    f: a.fc,
    menu: a.menuState,
    lock: a.inputLock,
    room: parseInt(a.room, 16),
    gf: parseInt(a.globalFlags, 16),
    fight: a.bossFight,
    bossFlags: parseInt(a.bossFlags, 16),
    hp: a.hp,
    p: { state: a.player.state, flags: parseInt(a.player.flags, 16), grounded: a.player.grounded, x: a.player.roomX, y: a.player.roomY, sx: a.player.x, vx: a.player.vx, vy: a.player.vy },
    ds,
    slotsUsed: a.slots,
  };
  if (slots) sample.slots = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
  return sample;
}

// ------------------------------------------------------------------------------------------------ gym flow
/** Mailbox gym to `target` (stage tier unless given) from the saved new-game state; waits for control in the room. */
export async function gymTo(emu, stateFile, target, meta, { tier = 4, god = true } = {}) {
  await emu.loadState(stateFile);
  await emu.clearFail();
  if (god) {
    const g = await mailbox(emu, 'god', { arg0: 1 });
    if (!g.consumed) throw new Error('god mode: mailbox not consumed (no gym in this ROM?)');
  }
  const index = GYM_TARGETS.indexOf(target);
  const mb = await mailbox(emu, 'gym', { arg0: index, arg1: tier });
  if (!mb.consumed || mb.result !== 0) throw new Error(`gym ${target}: ${mb.consumed ? mb.resultText : 'mailbox not consumed'}`);
  const t = meta.targets[index];
  const [sector, room] = t.room.split(':').map(Number);
  const want = await roomPointer(emu, sector, room);
  must(await emu.until(AOS.room, 32, '==', want, 600), 'gym teleport: room change');
  const ctl = await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  const [bs, br] = t.bossRoom.split(':').map(Number);
  const bossRoom = await roomPointer(emu, bs, br);
  return { target: t, arrived: ctl.status.aos, antechamber: want, bossRoom, tier: await emu.read(GYM.lastTier, 8) };
}

/** Direction from the gym position towards the boss (the boss door, or into the room for an inside placement). */
export function towardsBoss(t) {
  const toDoor = t.doorX != null ? (t.doorX < t.x ? 'LEFT' : 'RIGHT') : t.x % 256 < 128 ? 'LEFT' : 'RIGHT';
  if (t.method === 'inside') return toDoor === 'LEFT' ? 'RIGHT' : 'LEFT';
  return toDoor;
}

/**
 * Walks from the antechamber into the boss room and on until the fight runs (fight bit + a live boss entity),
 * sampling every frame. `onSample(sample, phase)` receives each sample. Phases: 'walk' (antechamber and door),
 * 'enter' (in the boss room, before the fight), 'fight' (first frame of the fight returns).
 */
export async function enterFight(emu, g, target, { maxFrames = 6000, onSample = () => {} } = {}) {
  const dir = towardsBoss(g.target);
  const direct = g.target.method === 'direct' || g.target.method === 'inside';
  const enemyId = ENEMY_IDS[target];
  let lastX = null;
  let still = 0;
  let spent = 0;
  let inRoom = direct;
  let nudges = 0;
  let pressA = 0;
  for (; spent < maxFrames; spent++) {
    let keys = 'none';
    const st = emu.lastStatus?.aos;
    const inBossRoom = st && parseInt(st.room, 16) === g.bossRoom;
    if (inBossRoom) inRoom = true;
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
    const s = await step(emu, keys, { slots: inRoom && spent % 4 === 0 });
    const live = s.slots ? entitiesOf(s.slots, enemyId).filter((e) => e.hp > 0) : null;
    onSample(s, inRoom ? 'enter' : 'walk');
    if (!inRoom) {
      still = s.p.x === lastX && s.menu === 1 ? still + 1 : 0;
      lastX = s.p.x;
    }
    if (inRoom && s.fight && live && live.length > 0) {
      await emu.keys('none');
      return { fight: true, frames: spent, sample: s, live };
    }
  }
  await emu.keys('none');
  return { fight: false, frames: spent };
}

/** Screen-space x of the nearest live boss entity, or null. */
export function bossX(slots, enemyId) {
  const e = entitiesOf(slots, enemyId).filter((x) => x.hp > 0);
  return e.length ? e[0].x : null;
}

/**
 * Kills the room's boss: mailbox bossHp 1 (every entity of the boss drops to 1 HP), then a simple bot walks towards
 * the boss and attacks (B, with jump attacks) until BossFlags has the boss's bit, sampling every frame.
 * Returns the frame numbers (relative to the bossHp command) of the killing blow (no live boss entity left), the
 * fight bit going off and BossFlags being set, and how often the room effect ran after each of them.
 */
export async function killBoss(emu, target, { flagBit, maxFrames = 3600, after = 120, onSample = () => {} } = {}) {
  const enemyId = ENEMY_IDS[target];
  const hp = await mailbox(emu, 'bossHp', { arg1: 1 });
  const ev = { bossHp: hp.resultText, changed: await emu.read(GYM.hpSet, 8), killFrame: null, fightOffFrame: null, flagFrame: null, lastActive: null, activeAfterKill: 0, activeAfterFightOff: 0, activeAfterFlag: 0, deltaAfterKill: 0, bouncesAfterKill: 0, framesRun: 0 };
  let bx = null;
  let bouncesAtKill = null;
  let lastHp = 0;
  ev.bossHpAgain = 0;
  let n = 0;
  for (; n < maxFrames; n++) {
    const st = emu.lastStatus.aos;
    let keys = 'none';
    if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else if (ev.killFrame === null) {
      const px = st.player.x;
      const dir = bx == null ? null : bx < px ? 'LEFT' : 'RIGHT';
      const far = bx != null && Math.abs(bx - px) > 36;
      const k = [];
      if (dir && (far || n % 30 < 4)) k.push(dir);
      if (n % 14 < 3) k.push('B');
      if (n % 96 >= 64 && n % 96 < 76) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    }
    const s = await step(emu, keys, { slots: true });
    onSample(s, 'kill');
    const live = entitiesOf(s.slots, enemyId).filter((e) => e.hp > 0);
    // a boss whose fighting entity appears later (Balore after his intro) gets the 1 HP again
    if (ev.killFrame === null && n - lastHp >= 300 && live.some((e) => e.hp > 1) && inControl(emu.lastStatus.aos)) {
      await mailbox(emu, 'bossHp', { arg1: 1 });
      lastHp = n;
      ev.bossHpAgain++;
    }
    if (live.length) bx = live[0].x;
    if (ev.killFrame === null && live.length === 0) {
      ev.killFrame = n;
      bouncesAtKill = s.ds.rm.bounces;
    }
    if (ev.fightOffFrame === null && !s.fight) ev.fightOffFrame = n;
    if (ev.flagFrame === null && (s.bossFlags >> flagBit) & 1) ev.flagFrame = n;
    if (s.ds.rm.active) ev.lastActive = n;
    if (ev.killFrame !== null && s.ds.rm.active) ev.activeAfterKill++;
    if (ev.killFrame !== null && s.ds.rm.delta !== 0) ev.deltaAfterKill++;
    if (ev.fightOffFrame !== null && s.ds.rm.active) ev.activeAfterFightOff++;
    if (ev.flagFrame !== null && s.ds.rm.active) ev.activeAfterFlag++;
    if (ev.flagFrame !== null && n - ev.flagFrame >= after) break;
  }
  await emu.keys('none');
  ev.framesRun = n;
  if (bouncesAtKill !== null) ev.bouncesAfterKill = (await step(emu, 'none')).ds.rm.bounces - bouncesAtKill;
  return ev;
}
