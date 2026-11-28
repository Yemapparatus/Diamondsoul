// tools/emu/scripts/juliusTwin-lib.mjs - shared helpers of the emulator smoke tests of the DiamondSoul mods
// "Second Julius" (juliusTwin) and "Double Headhunter" (doubleHeadhunter), window-free (tools/emu):
//   * test-ROM builds through the project's own TypeScript code (Vite SSR loader of gym-roms.mjs): the DEBUG boss gym
//     plus the mods named, on the vanilla map or through generateCombined with any combined preset;
//   * reading the room's entities (slots 0x1B-0x48), reward entities (orb, soul) and a few game globals;
//   * the gym route (mailbox), walking through a boss door, waiting for a fight, and a simple "chase and hit" bot;
//   * montages of the screenshots (PNG helpers of chaosDvd-lib.mjs).
// ROMs, states and screenshots go to the caller's output directory, which must be outside the project.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS } from '../run.mjs';
import { inControl, roomPointer, waitForControl } from './aos-flow.mjs';
import { loadProject } from './gym-roms.mjs';
import { GYM_TARGETS, mailbox } from './gym-matrix.mjs';
import { montage } from './chaosDvd-lib.mjs';

export { montage, mailbox, GYM_TARGETS };

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));
export const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

export const ROOM_SLOT0 = 0x020012d0;
export const PART_SLOT0 = 0x02002a88;
export const ENTITY = 0x84;
export const ROOM_SLOTS = 0x2e;
export const PART_SLOTS = 135;
export const GAME = Object.freeze({
  song: 0x02000090, // u16 song PlaySong2 last started (0x02000060 + 0x30)
  xp: 0x0201328c, // u32 player EXP
  equip: 0x02013268, // weapon, red, blue, yellow, armor, accessory
  events348: 0x02000348, // u32 event bits (Headhunter's death sets 0x40000)
  dispcnt: 0x03002cb0, // u16 DISPCNT mirror (Headhunter's death clears 0x400, BG2)
  affine: 0x03001a0c, // u32 used affine matrices (bit set = used)
  currentBoss: 0x02013220,
  playerMaxHp: 0x0201327e,
  playerHp: 0x0201327a,
});
export const GYM_TIER = { early: 0, mid: 1, late: 2, weak: 3, stage: 4 };

export function must(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  if (reply.met === false) throw new Error(`${what}: condition not met after ${reply.ran} frames`);
  return reply;
}

/** A directory for ROM-derived files: never inside the project. */
export function safeOutDir(dir) {
  const out = path.resolve(dir);
  const inside = [REPO, path.resolve(HERE, '..', '..', '..')].some((root) => {
    const r = path.relative(root, out);
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
  });
  if (inside) throw new Error(`refusing to write ROM-derived files inside the project (${out}); use the scratchpad`);
  fs.mkdirSync(out, { recursive: true });
  return out;
}

// ------------------------------------------------------------------------------------------------ ROM builds
/**
 * Builds test ROMs: [{ name, base: 'vanilla' | <combined preset id>, seed?, order?, mods: { <modId>: { <param>: v } } }]
 * with the DEBUG boss gym on. Writes <out>/<name>.gba and <name>.json (gym targets, spoiler lines, warnings, writes).
 */
export async function buildRoms({ rom: romPath = process.env.AOS_ROM, out, builds }) {
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const dir = safeOutDir(out);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadProject();
  const results = [];
  try {
    const { core, diamond, gym } = p;
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    let fuse = null;
    let qol = null;
    for (const b of builds) {
      // b.settings(core): a whole DiamondSoul settings object to start from (default: the gym alone); b.mods on top
      let d = b.settings ? b.settings(core) : core.setDiamondModEnabled({ enabled: true }, 'gym', true);
      for (const [id, params] of Object.entries(b.mods ?? {})) {
        d = core.setDiamondModEnabled(d, id, true);
        for (const [k, v] of Object.entries(params ?? {})) d = core.setDiamondParam(d, id, k, v);
      }
      const seed = b.seed ?? 424242;
      let bytes;
      let spoiler;
      let warnings;
      let writes;
      if (b.base === 'vanilla') {
        const r = diamond.applyDiamond(rom, d, { seed, cleanRom: rom, test: true });
        bytes = r.rom;
        spoiler = r.spoiler;
        warnings = r.warnings;
        writes = r.writes.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner }));
      } else {
        fuse ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        qol ??= p.qol.createQolEngine();
        const s = core.applyCombinedPreset(b.base);
        s.fuse.seed = seed;
        s.palette = 'vanilla';  // every soul preset sets Symphony of the Colors (Masked Dedede’s version) since 2026-11-08; no palette engine here
        if (b.order) s.order = b.order;
        if (b.qol === false) s.qol = null;
        s.diamond = d;
        const r = await core.generateCombined(rom, s, { fuse, qol, diamond: diamond.diamondLayer }, { identity, diamondTest: true });
        bytes = r.rom;
        spoiler = r.spoiler.split('\n').filter((l) => /DiamondSoul|Julius|Headhunter|Balore|Gym|TEST BUILD|markers|Not in effect/.test(l));
        warnings = r.warnings ?? [];
        writes = r.diamond?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null;
      }
      const file = path.join(dir, `${b.name}.gba`);
      fs.writeFileSync(file, bytes);
      const meta = { name: b.name, base: b.base, seed, file, crc32: core.crc32Hex(core.crc32(bytes)), mods: b.mods, targets: gym.findGymTargets(bytes), spoiler, warnings, writes };
      fs.writeFileSync(path.join(dir, `${b.name}.json`), JSON.stringify(meta, null, 1));
      results.push(meta);
    }
  } finally {
    await p.close();
  }
  return results;
}

export function readMeta(romFile) {
  const f = romFile.replace(/\.gba$/i, '.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

/** Bytes of a module's option block in a ROM file (offset from the module's checked-in template). */
export function readOptions(romFile, module, label, size) {
  const tpl = JSON.parse(fs.readFileSync(path.join(REPO, `src/engines/diamond/templates/${module}.json`), 'utf8'));
  const at = 0x087b0000 + parseInt(tpl.symbols[label], 16) - 0x08000000;
  const fd = fs.openSync(romFile, 'r');
  const b = Buffer.alloc(size);
  fs.readSync(fd, b, 0, size, at);
  fs.closeSync(fd);
  return { bytes: b, addr: at + 0x08000000, symbols: tpl.symbols };
}

// ------------------------------------------------------------------------------------------------ RAM views
function entityAt(buf, o, addr, slot) {
  return {
    addr,
    slot,
    update: buf.readUInt32LE(o),
    state: buf[o + 0x0a],
    sub: buf[o + 0x0b],
    timer: buf[o + 0x0d],
    intro: buf.readInt8(o + 0x14),
    jflags: buf[o + 0x14], // the same byte unsigned (Julius: bit 3 = Grand Cross cast / phase 2, bit 4 = intro path)
    varA: buf.readInt16LE(o + 0x30),
    hp: buf.readInt16LE(o + 0x34),
    id: buf[o + 0x36],
    uid: buf[o + 0x37],
    x: buf.readInt16LE(o + 0x42),
    y: buf.readInt16LE(o + 0x46),
    flags58: buf[o + 0x58], // bit 5 = not drawn (the death flicker toggles it)
    flags59: buf[o + 0x59],
    hitActive: buf[o + 0x72],
    onHurt: buf.readUInt32LE(o + 0x7c),
    onDamaged: buf.readUInt32LE(o + 0x80),
  };
}

/** Live room entities (slots 0x1B-0x48). */
export async function roomEntities(emu) {
  const buf = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
  const out = [];
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    if (!buf.readUInt32LE(o)) continue;
    out.push(entityAt(buf, o, ROOM_SLOT0 + o, 0x1b + i));
  }
  return out;
}

/** Particle-slot entities whose update is one of `updates` (the reward orb and soul live there). */
export async function particleCount(emu, updates) {
  const buf = await emu.readBytes(PART_SLOT0, PART_SLOTS * ENTITY);
  const counts = Object.fromEntries(Object.keys(updates).map((k) => [k, 0]));
  let used = 0;
  for (let i = 0; i < PART_SLOTS; i++) {
    const u = buf.readUInt32LE(i * ENTITY);
    if (!u) continue;
    used++;
    for (const [k, v] of Object.entries(updates)) if (u === v) counts[k]++;
  }
  return { ...counts, used };
}

export const popcount = (v) => {
  let n = 0;
  for (let x = v >>> 0; x; x &= x - 1) n++;
  return n;
};

/** Soma's max HP and HP to 9999 (harness only: one hit above the loadout's max HP cannot end a smoke run). */
export async function toughen(emu) {
  await emu.write(GAME.playerMaxHp, 16, 9999);
  await emu.write(GAME.playerHp, 16, 9999);
}

// ------------------------------------------------------------------------------------------------ routes
/** god mode + mailbox gym (target, tier) + the teleport; returns the arrival status. */
export async function gymTo(emu, { target, tier = 'stage', meta }) {
  const g = await mailbox(emu, 'god', { arg0: 1 });
  if (!g.consumed) throw new Error('mailbox god not consumed (no gym in this ROM?)');
  const index = GYM_TARGETS.indexOf(target);
  const mb = await mailbox(emu, 'gym', { arg0: index, arg1: GYM_TIER[tier] });
  if (!mb.consumed || mb.result !== 0) throw new Error(`mailbox gym ${target}: ${mb.consumed ? mb.resultText : 'not consumed'}`);
  const t = meta?.targets?.[index];
  if (t?.room) {
    const [sector, room] = t.room.split(':').map(Number);
    must(await emu.until(AOS.room, 32, '==', await roomPointer(emu, sector, room), 900), 'teleport: room change');
  }
  const ctl = await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  await toughen(emu);
  return { target: t, status: ctl.status };
}

/**
 * Holds a direction until the room changes to `toRoom` (jumping when Soma stops moving: some boss doors stand one
 * step up). Returns true when the room changed.
 */
export async function walkInto(emu, dir, toRoom, maxFrames = 900) {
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

/** From the gym's arrival spot into the boss room (door targets); returns the direction towards the boss. */
export async function enterBossRoom(emu, t) {
  const toDoor = t?.doorX != null ? (t.doorX < t.x ? 'LEFT' : 'RIGHT') : (t?.x ?? 0) % 256 < 128 ? 'LEFT' : 'RIGHT';
  if (t?.method === 'inside' || t?.method === 'direct') return toDoor === 'LEFT' ? 'RIGHT' : 'LEFT';
  const [bs, br] = t.bossRoom.split(':').map(Number);
  const ok = await walkInto(emu, toDoor, await roomPointer(emu, bs, br));
  if (!ok) throw new Error(`did not reach the boss room ${t.bossRoom} through the door`);
  return toDoor;
}

/**
 * Waits until `ready(entities, status)` is true: advances dialogue with A while Soma is not controllable, closes the
 * pause menu, and nudges Soma towards the boss now and then (a boss can wait for him to come closer).
 */
export async function waitUntil(emu, ready, { dir = 'RIGHT', maxFrames = 6000, nudge = true } = {}) {
  let spent = 0;
  let nudges = 0;
  while (spent < maxFrames) {
    const st = (await emu.status()).aos;
    const ents = await roomEntities(emu);
    if (await ready(ents, st)) return { ok: true, frames: spent, entities: ents, status: st };
    let r;
    if (st.menuState === 6) r = await emu.press('B', 4, 20);
    else if (!inControl(st)) r = await emu.press('A', 2, 10);
    else if (nudge && spent > 240 && nudges < 30) {
      nudges++;
      await emu.keys(dir);
      r = await emu.run(16);
      await emu.keys('none');
    } else r = await emu.run(10);
    must(r, 'wait');
    spent += r.ran ?? 10;
  }
  return { ok: false, frames: spent };
}

/**
 * A simple fighting bot: walks Soma towards `pick(entities)` (screen x) and swings, jumping now and then when the
 * target is high, until `done(entities, status, n)` is true or maxFrames pass. `onStep` may sample (e.g. screenshots).
 * Returns { done, frames, swings }.
 */
export async function chaseAndHit(emu, { pick, done, maxFrames = 3000, step = 2, onStep = null }) {
  let n = 0;
  let swings = 0;
  let lastTough = 0;
  while (n < maxFrames) {
    const st = emu.lastStatus?.aos ?? (await emu.status()).aos;
    const ents = await roomEntities(emu);
    if (await done(ents, st, n)) {
      await emu.keys('none');
      return { done: true, frames: n, swings };
    }
    if (n - lastTough >= 60) {
      await toughen(emu);
      lastTough = n;
    }
    let keys = 'none';
    if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else {
      const t = pick(ents);
      if (t) {
        const dx = t.x - st.player.x;
        const k = [];
        if (Math.abs(dx) > 28) k.push(dx > 0 ? 'RIGHT' : 'LEFT');
        else if (n % 28 < 2) k.push(dx >= 0 ? 'RIGHT' : 'LEFT');
        if (Math.abs(dx) <= 56 && n % 14 < 3) {
          k.push('B');
          if (n % 14 === 0) swings++;
        }
        if (t.y < st.player.y - 40 && n % 64 >= 40 && n % 64 < 52) k.push('A');
        keys = k.length ? k.join('+') : 'none';
      }
    }
    await emu.keys(keys);
    const r = must(await emu.run(step), 'chase');
    n += r.ran ?? step;
    if (onStep) await onStep(ents, st, n);
  }
  await emu.keys('none');
  return { done: false, frames: n, swings };
}

/** Runs `frames` frames in steps, calling `sample(n)` after each step (returns the samples). */
export async function runSampled(emu, frames, step, sample) {
  const out = [];
  for (let n = step; n <= frames; n += step) {
    must(await emu.run(step), 'run');
    out.push(await sample(n));
  }
  return out;
}

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) out[k] = true;
    else {
      if (out[k] !== undefined) out[k] = [].concat(out[k], v);
      else out[k] = v;
      i++;
    }
  }
  return out;
}
