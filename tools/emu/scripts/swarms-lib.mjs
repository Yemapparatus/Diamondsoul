// tools/emu/scripts/swarms-lib.mjs - shared helpers for the DiamondSoul swarm smoke test (the Creaking Skull,
// Manticore, Great Armor and Big Golem challenges; Boss swarms and the Legion challenge are retired since 2026-10-22)
// in the window-free emulator (tools/emu): test-ROM building through the
// project's own TypeScript code (Vite SSR loader, see gym-roms.mjs), the swarm module's RAM and option block, and an
// independent per-frame census of the swarm (room slots, room palettes, OBJ VRAM slots) that does not trust the
// module's own counters.
//
// ROM-derived files are written only to the directory the caller names (the scratchpad); never into the project.
import fs from 'node:fs';
import path from 'node:path';
import { AOS } from '../run.mjs';
import { inControl } from './aos-flow.mjs';
import { mailbox } from './gym-matrix.mjs';
import { ENEMY_IDS, FLAG_BITS, REPO, entitiesOf, hex, must, safeOutDir } from './roomEffects-lib.mjs';

export { ENEMY_IDS, FLAG_BITS, hex, must, safeOutDir };

/** The bosses a swarm can be given (registry: each through its own challenge since 2026-10-22). */
export const SWARM_BOSSES = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'];
export const CHALLENGE_OF = { creakingSkull: 'creakingSkull', manticore: 'manticore', greatArmor: 'greatArmor', bigGolem: 'bigGolem' };
export const KINDS = ['ghost', 'wingedSkeleton', 'medusaBlue', 'medusaYellow', 'zombie'];
/** Kind code (1-5) -> enemy id, parent link, the spawner's var B. */
export const KIND_INFO = {
  1: { name: 'ghost', id: 0x0e, parent: 0x14, wide: false },
  2: { name: 'wingedSkeleton', id: 0x14, parent: 0x18, wide: true },
  3: { name: 'medusaBlue', id: 0x39, parent: 0x1c, wide: true },
  4: { name: 'medusaYellow', id: 0x39, parent: 0x1c, wide: true },
  5: { name: 'zombie', id: 0x01, parent: 0x18, wide: true },
};
/** Module RAM (src/engines/diamond/mods/swarms.ts SW_RAM). */
export const SW = {
  base: 0x0203f240, state: 0x00, status: 0x01, epoch: 0x02, kind: 0x03, list: 0x04, spawner: 0x08, update: 0x0c, alive: 0x10, peak: 0x11,
  spawns: 0x12, free: 0x13, ready: 0x14, active: 0x16, pal: 0x18, gfx: 0x19, cleared: 0x1a, down: 0x1b, retry: 0x1c, preres: 0x1d, born: 0x1e, size: 0x20,
};
export const SW_STATES = ['idle', 'wait', 'active', 'done', 'off'];
export const SW_STATUS = ['none', 'warm-up', 'active', 'no palette', 'no VRAM', 'no slots', 'spawn failed', 'lost', 'stopped at the kill', 'stopped: boss defeated', 'gave up'];
export const SPAWN_UID = 0x3f;
const DS_RAM = 0x0203f000;
const BCX = 0x40; // boss context offset in the DS RAM
const ROOM_SLOT0 = 0x020012d0;
const ROOM_SLOTS = 0x2e;
const ENTITY = 0x84;
const ROOM_PALS = 0x020003e0;
const GFX_SLOTS = 0x02012ff0;
const GFX_COUNT = 0x02013070;

// ------------------------------------------------------------------------------------------------ settings / ROMs
/**
 * DiamondSoul settings for a swarm test ROM: the gym, then per challenge boss a swarm kind ('off' | 'random' | kind)
 * and an arena effect, and its caps. The shared swarm settings (warm-up, Ghost delay, clear at the kill, per-entry
 * roll) are fixed at their defaults since their owner, Boss swarms, was retired (2026-10-22): `shared` must be empty.
 */
export function swarmSettings(core, { kinds = {}, effects = {}, max = {}, reserve = {}, shared = {}, gym = true } = {}) {
  if (Object.keys(shared).length) throw new Error(`the shared swarm settings are fixed since 2026-10-22 (Boss swarms is retired): ${Object.keys(shared).join(', ')}`);
  let d = { enabled: true };
  if (gym) d = core.setDiamondModEnabled(d, 'gym', true);
  for (const b of SWARM_BOSSES) {
    if (kinds[b] === undefined && effects[b] === undefined) continue;
    d = core.setDiamondModEnabled(d, b, true);
    d = core.setDiamondParam(d, b, 'swarm', kinds[b] ?? 'off');
    d = core.setDiamondParam(d, b, 'roomEffect', effects[b] ?? 'off');
    if (max[b] !== undefined) d = core.setDiamondParam(d, b, 'swarmMax', max[b]);
    if (reserve[b] !== undefined) d = core.setDiamondParam(d, b, 'swarmReserve', reserve[b]);
  }
  return d;
}

/** Decodes sw_opts from a ROM image (the expected configuration for the checks). */
export function decodeSwOpts(rom, optsAddr) {
  const o = optsAddr - 0x08000000;
  const b = Buffer.from(rom.buffer, rom.byteOffset, rom.length);
  const rows = {};
  for (let bit = 0; bit < 16; bit++) {
    const r = o + 0x10 + bit * 4;
    if (b[r]) rows[bit] = { kind: b[r], maxAlive: b[r + 1], reserve: b[r + 2], mask: b[r + 3] };
  }
  const kinds = {};
  for (let k = 1; k <= Object.keys(KIND_INFO).length; k++) {
    const r = o + 0x50 + (k - 1) * 16;
    if (!b[r]) continue;
    kinds[k] = { id: b[r], parent: b[r + 1], wide: b[r + 2], palSub: b[r + 3], varB: b.readUInt16LE(r + 4), gfx: b.readUInt32LE(r + 8), pal: b.readUInt32LE(r + 12) };
  }
  return { flags: b[o], respawn: b[o + 1], warmup: b.readUInt16LE(o + 2), ghostDelay: b.readUInt16LE(o + 4), minHigh: b[o + 6], keepRuns: b[o + 7], downFrames: b[o + 8], rows, kinds };
}

/**
 * Builds swarm test ROMs: [{ name, base: 'vanilla' | <combined preset id>, seed?, settings }] -> files + .json sidecars
 * (gym targets, spoiler lines, written ranges, the decoded option block). `p` = loadProject() of gym-roms.mjs.
 */
export async function buildSwarmRoms(p, romPath, outDir, builds) {
  const out = safeOutDir(outDir);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const { core, diamond, gym } = p;
  const identity = core.identifyRom(rom);
  if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
  const optsAddr = 0x087b0000 + parseInt(diamond.DS_TEMPLATES.swarms.symbols.sw_opts, 16);
  let fuse = null;
  let qol = null;
  const results = [];
  for (const b of builds) {
    let bytes;
    let spoiler;
    let writes;
    let warnings;
    if (b.base === 'vanilla') {
      const r = diamond.applyDiamond(rom, b.settings, { seed: b.seed ?? 424242, cleanRom: rom, test: true });
      bytes = r.rom;
      spoiler = r.spoiler;
      warnings = r.warnings;
      writes = r.writes.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner }));
    } else {
      fuse ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
      qol ??= p.qol.createQolEngine();
      const s = core.applyCombinedPreset(b.base);
      s.fuse.seed = b.seed ?? 424242;
      s.palette = 'vanilla';  // every soul preset sets Symphony of the Colors (Masked Dedede’s version) since 2026-11-08; no palette engine here
      s.diamond = b.settings;
      const r = await core.generateCombined(rom, s, { fuse, qol, diamond: diamond.diamondLayer }, { identity, diamondTest: true });
      bytes = r.rom;
      spoiler = r.spoiler.split('\n').filter((l) => /DiamondSoul|Swarms|Room effects|Gym|TEST BUILD|markers|Not in effect/.test(l));
      warnings = r.warnings ?? [];
      writes = r.diamond?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null;
    }
    const file = path.join(out, `${b.name}.gba`);
    fs.writeFileSync(file, bytes);
    const meta = {
      name: b.name,
      base: b.base,
      seed: b.seed ?? 424242,
      file,
      crc32: core.crc32Hex(core.crc32(bytes)),
      targets: gym.findGymTargets(bytes),
      spoiler,
      warnings,
      writes,
      swOpts: decodeSwOpts(bytes, optsAddr),
    };
    fs.writeFileSync(path.join(out, `${b.name}.json`), JSON.stringify(meta, null, 1));
    results.push(meta);
  }
  return results;
}

// ------------------------------------------------------------------------------------------------ sampling
export function decodeSw(buf, o = 0) {
  return {
    state: buf[o + SW.state],
    status: buf[o + SW.status],
    epoch: buf[o + SW.epoch],
    kind: buf[o + SW.kind],
    list: buf.readUInt32LE(o + SW.list),
    spawner: buf.readUInt32LE(o + SW.spawner),
    update: buf.readUInt32LE(o + SW.update),
    alive: buf[o + SW.alive],
    peak: buf[o + SW.peak],
    spawns: buf[o + SW.spawns],
    free: buf[o + SW.free],
    ready: buf.readUInt16LE(o + SW.ready),
    active: buf.readUInt16LE(o + SW.active),
    pal: buf[o + SW.pal],
    gfx: buf[o + SW.gfx],
    cleared: buf[o + SW.cleared],
    down: buf[o + SW.down],
    retry: buf[o + SW.retry],
    preres: buf[o + SW.preres],
    born: buf.readUInt16LE(o + SW.born),
  };
}

/**
 * Census of one room-slot dump for a swarm kind: the spawner (uid 0x3F), its children (same enemy id, any other
 * uid), free slots, live boss entities. Each child's palette index (+0x2C) and screen position.
 */
export function census(slots, kindCode, bossId) {
  const k = KIND_INFO[kindCode];
  const out = { spawner: null, spawners: 0, children: [], free: 0, bossLive: 0, bossAll: 0 };
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    const update = slots.readUInt32LE(o);
    if (!update) {
      out.free++;
      continue;
    }
    const id = slots[o + 0x36];
    if (id === bossId) {
      out.bossAll++;
      if (slots.readInt16LE(o + 0x34) > 0) out.bossLive++;
    }
    if (!k || id !== k.id) continue;
    const e = { slot: 0x1b + i, addr: ROOM_SLOT0 + o, update, state: slots[o + 0x0a], uid: slots[o + 0x37], pal: slots[o + 0x2c], parent: slots.readUInt32LE(o + k.parent), x: slots.readInt32LE(o + 0x40) >> 16, y: slots.readInt32LE(o + 0x44) >> 16, hp: slots.readInt16LE(o + 0x34) };
    if (e.uid === SPAWN_UID) {
      e.count = k.wide ? slots.readUInt32LE(o + 0x18) : slots.readInt16LE(o + 0x18);
      e.varA = slots.readInt16LE(o + 0x30);
      e.varB = slots.readInt16LE(o + 0x32);
      out.spawner = e;
      out.spawners++;
    } else out.children.push(e);
  }
  return out;
}

/**
 * Opens the pause menu (START), keeps it open for `frames` frames (the core's epoch bumps after 120), and closes it
 * (B until MenuState is 1 again). Returns the frames spent.
 */
export async function pauseFor(emu, frames = 200) {
  let spent = 0;
  for (let i = 0; i < 20 && emu.lastStatus?.aos?.menuState !== 6; i++) spent += must(await emu.press('START', 4, 12), 'pause: open').ran;
  if (emu.lastStatus?.aos?.menuState !== 6) throw new Error('pause: the pause menu did not open');
  spent += must(await emu.run(frames), 'pause: hold').ran;
  for (let i = 0; i < 20 && emu.lastStatus?.aos?.menuState !== 1; i++) spent += must(await emu.press('B', 4, 20), 'pause: close').ran;
  if (emu.lastStatus?.aos?.menuState !== 1) throw new Error('pause: the pause menu did not close');
  await emu.keys('none');
  return spent;
}

/** The room's four OBJ palettes: [{ ptr, sub }]. */
export async function roomPalettes(emu) {
  const b = await emu.readBytes(ROOM_PALS, 0x14);
  return [0, 1, 2, 3].map((i) => ({ ptr: b.readUInt32LE(i * 4), sub: b[0x10 + i] }));
}

/** OBJ VRAM slot usage: [{ used, len }] per slot. */
export async function gfxSlots(emu) {
  const n = await emu.read(GFX_COUNT, 16);
  const b = await emu.readBytes(GFX_SLOTS, 16 * 8);
  return Array.from({ length: Math.min(n, 16) }, (_, i) => ({ used: (b[i * 8] & 1) === 1, len: b[i * 8 + 1] }));
}

/** Free aligned 4-slot runs (bases 0, 4, 8, 12). */
export function freeRuns(slots) {
  let n = 0;
  for (let b = 0; b + 3 < slots.length; b += 4) if ([0, 1, 2, 3].every((i) => !slots[b + i].used)) n++;
  return n;
}

/**
 * One frame: hold `keys`, run 1 frame, read the DS RAM (core, boss context, swarm module) and the room slots.
 * Returns a compact sample with the census for `kindCode` / `bossId`.
 */
export async function swarmStep(emu, keys, kindCode, bossId) {
  if (keys !== undefined) await emu.keys(keys);
  const r = must(await emu.run(1), 'step');
  const a = r.status.aos;
  const ds = await emu.readBytes(DS_RAM, 0x300);
  const sw = decodeSw(ds, SW.base - DS_RAM);
  const slots = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
  const kc = kindCode || sw.kind;
  return {
    f: a.fc,
    menu: a.menuState,
    room: parseInt(a.room, 16),
    fight: a.bossFight,
    bossFlags: parseInt(a.bossFlags, 16),
    hp: a.hp,
    px: a.player.x,
    epoch: ds[0x05],
    ticks: ds.readUInt32LE(0x1c),
    gates: ds[BCX + 0x06],
    armed: ds.readUInt16LE(BCX + 0x08),
    bossBit: ds[BCX + 0x04],
    sw,
    c: census(slots, kc, bossId),
    slotsUsed: a.slots,
    slotsBuf: slots,
  };
}

/**
 * Tracks the core's in-game tick counter (0x0203F01C): it stops while the game freezes its entities (0x0200A074 bit 0:
 * a soul-get or level-up message box waiting for a button, a boss intro) or leaves the game. frozen(s) is true when
 * the counter did not advance since the previous sample; such a frame needs an A press to go on (message boxes keep
 * MenuState 1 and no input lock, so inControl() alone does not see them).
 */
export function freezeTracker() {
  let prev = null;
  return (s) => {
    const frozen = prev !== null && s.ticks === prev;
    prev = s.ticks;
    return frozen;
  };
}

/**
 * Harness only: Soma's max HP and HP to 9999, so that one hit above the loadout's max HP (Fuse's random enemy stats,
 * level 1 with BossLevels / no levelling) cannot end a smoke run; the gym's god mode then keeps him there.
 */
export async function toughen(emu) {
  await emu.write(0x0201327e, 16, 9999);
  await emu.write(0x0201327a, 16, 9999);
}

// ------------------------------------------------------------------------------------------------ kill
/**
 * Kills the room's boss: mailbox bossHp 1 (every entity of the boss drops to 1 HP), then a simple bot walks towards
 * the boss and attacks until BossFlags has the boss's bit, sampling every frame (onSample gets each sample; it may be async, e.g. to take a screenshot).
 * Returns the frames (from the bossHp command) of the killing blow (no live boss entity), the module's stop, the
 * fight bit going off and BossFlags being set.
 */
export async function killBossSampled(emu, target, kindCode, { maxFrames = 4000, after = 150, onSample = () => {} } = {}) {
  const bossId = ENEMY_IDS[target];
  const bit = FLAG_BITS[target];
  const hp = await mailbox(emu, 'bossHp', { arg1: 1 });
  const ev = { bossHp: hp.resultText, killFrame: null, stopFrame: null, fightOffFrame: null, flagFrame: null, bossHpAgain: 0, framesRun: 0 };
  let bx = null;
  let lastHp = 0;
  let n = 0;
  let frozen = false;
  const isFrozen = freezeTracker();
  ev.messageFrames = 0;
  for (; n < maxFrames; n++) {
    const st = emu.lastStatus.aos;
    let keys = 'none';
    if (n % 60 === 0) await toughen(emu);
    if (frozen && st.gameState === 4) {
      keys = n % 12 < 2 ? 'A' : 'none';
      ev.messageFrames++;
    } else if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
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
    const s = await swarmStep(emu, keys, kindCode, bossId);
    s.n = n;
    frozen = isFrozen(s);
    await onSample(s);
    const live = entitiesOf(s.slotsBuf, bossId).filter((e) => e.hp > 0);
    if (ev.killFrame === null && n - lastHp >= 300 && live.some((e) => e.hp > 1) && inControl(emu.lastStatus.aos)) {
      await mailbox(emu, 'bossHp', { arg1: 1 });
      lastHp = n;
      ev.bossHpAgain++;
    }
    if (live.length) bx = live[0].x;
    if (ev.killFrame === null && live.length === 0) ev.killFrame = n;
    if (ev.stopFrame === null && s.sw.state === 3) ev.stopFrame = n;
    if (ev.fightOffFrame === null && !s.fight) ev.fightOffFrame = n;
    if (ev.flagFrame === null && (s.bossFlags >> bit) & 1) ev.flagFrame = n;
    if (ev.flagFrame !== null && n - ev.flagFrame >= after) break;
  }
  await emu.keys('none');
  ev.framesRun = n;
  ev.flagsEnd = await emu.read(AOS.bossFlags, 16);
  return ev;
}
