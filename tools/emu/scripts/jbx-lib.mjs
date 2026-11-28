// tools/emu/scripts/jbx-lib.mjs - shared parts of the emulator smoke test of "JB-X" (DiamondSoul mod jbx;
// jbx-smoke.mjs), window-free (tools/emu):
//   * the test ROMs (JBX_BUILDS) and their build through the project's own code, which the caller passes in (the vitest
//     file its TypeScript modules with a memoFuse engine, the CLI the modules of Vite's SSR loader, gym-roms.mjs);
//   * the ROM side, read from the ROM file: the room list with sizes, doors and tags, the module's option block (mode,
//     allowed rooms, his own stats when the build has them) at its symbol in the checked-in template, the enemy table's
//     Julius record and name string;
//   * the RAM side: the module's RAM block (JBX_RAM of src/engines/diamond/mods/jbx.ts), the spawner and Julius in the
//     room slots, the saved kill bits, the camera-aware teleport into a room through one of its doors (Change_Room).
// ROMs and sidecars go to the caller's directory, which must be outside the project.
import fs from 'node:fs';
import path from 'node:path';
import { REPO, hex, safeOutDir } from './juliusTwin-lib.mjs';

const GBA = 0x08000000;
const DS = 0x087b0000;

/** The module's RAM block (jbx.asm JBR_*). */
export const JBX_RAM = Object.freeze({ base: 0x0203f770, size: 0x20 });
/** The fields of the module's option block that readJbxRom reads (jbx.ts JBX_OPT; jbx.asm JBO_*). */
export const JBX_OPT = Object.freeze({ mode: 0x00, flags: 0x01, count: 0x02, rooms: 0x04, allowed: 0x08, record: 0x8c });
/** The option block's flags (jbx.ts JBX_FLAG) and the stat fields of an enemy record (jbx.ts JBX_REC). */
export const JBX_FLAG = Object.freeze({ area: 0x01, ownStats: 0x02 });
export const JBX_REC = Object.freeze({ hp: 0x0c, atk: 0x13, def: 0x14, weak: 0x1a, resist: 0x1c });
/** The string id of his own name popup (jbx.ts JBX_NAME_STRING). */
export const JBX_NAME_STRING = 0x68f;
/** JBS_* (JBR_STATUS). */
export const JBX_STATUS = ['none', 'off', 'not listed', 'not allowed', 'killed before', 'no slot', 'spawner', 'Julius', 'create failed', 'lethal hit', 'removing', 'removed'];
/** The 43 saved kill-bit bytes: offsets from 0x02000000 (jbx.ts JBX_KILL_OFFSETS; layout.json savedRam.jbxKills). */
export const JBX_KILL_OFFSETS = [...Array.from({ length: 39 }, (_, j) => 0x1f7 + 8 * j), 0x315, 0x316, 0x31d, 0x31e];
/** The game's addresses the harness reads (docs/re/diamond/aos-kb.md; research in docs/re/diamond/jbx.md). */
export const G = Object.freeze({
  frame: 0x02000000,
  room: 0x02000088,
  song: 0x02000090, // u16 the song PlaySong2 last started (Julius's vanilla kill starts 0x25)
  bossFlags: 0x0200037e,
  palettes: 0x020003e0, // 4 x u32: the room's entity palette slots
  globalFlags: 0x0200042c, // bit 1 the boss fight, 0x201 an event, 0x1000 Grand Cross
  saveFile: 0x02000428,
  pauseFlags: 0x0200a074, // bit 1: the pause menus allowed (his create sets it)
  player: 0x020004e4,
  playerPos: 0x0201320c, // s32 x, s32 y: Soma's +0x40 / +0x44 at the start of his update (16.16 screen)
  currentBoss: 0x02013220,
  equip: 0x02013268, // weapon, red, blue, yellow, armor, accessory
  bestiary: 0x020133ad, // byte 1 of the enemy-killed word 0x020133AC: bit 6 = id 0x6E
  msgString: 0x02000420, // u16 the string id of the last enemy-name popup (SetEnemyMessage)
  hp: 0x0201327a,
  maxHp: 0x0201327e,
  coreKill: 0x0203f006,
  hookOff: 0x0203f024,
  sram: 0x0e000000,
});
export const JULIUS = Object.freeze({ id: 0x6e, update: 0x080cfed1, onDamaged: 0x080d1a45, killSong: 0x25, bestiaryBit: 0x40, flames: 0x0806e525, cross: 0x080d2369 });
/** The enemy table (0x24-byte records) and the enemies' name string ids (u16 per id, SetEnemyMessage's table). */
export const ENEMY_TABLE = 0x080e9644;
export const ENEMY_RECORD = 0x24;
export const ENEMY_NAME_IDS = 0x080ea628;
export const ROOM_SLOT0 = 0x020012d0; // room slot 0x1B
export const ROOM_SLOTS = 0x2e;
export const PART_SLOT0 = 0x02002a88;
export const PART_SLOTS = 135;
export const ENTITY = 0x84;
/** One save slot (SRAM 0x0E000010 + 0x47C * slot): its third block holds 0x020000B4..0x0200037F (the kill bits). */
export const SAVE = Object.freeze({ first: 0x0e000010, size: 0x47c, mapBlock: 0x1b0, mapRam: 0x020000b4 });

/** The rooms of the Underground Cemetery, filed in sector 7 (jbx.ts JBX_CEMETERY). */
export const CEMETERY = [13, 16, 22, 34, 35, 36, 37, 41, 51, 52, 53, 54, 55];
/** The rooms of each of the 12 sectors (jbx.ts JBX_ROOM_COUNTS). */
export const ROOM_COUNTS = [45, 17, 22, 29, 22, 15, 35, 56, 23, 26, 12, 41];
/** DS_BOSSES' enemy ids (src/core/diamond/bosses.ts): a room with one of them at var A != 0 is a boss room. */
export const BOSS_IDS = new Set([0x21, 0x36, 0x3c, 0x45, 0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70]);
/** The 13 areas in the rolls' order (jbx.ts JBX_AREAS). */
export const AREA_NAMES = ['Castle Corridor', 'Chapel', 'Study', 'Dance Hall', 'Inner Quarters', 'Floating Garden', 'Clock Tower', 'Underground Reservoir', 'The Arena', 'Top Floor', 'Forbidden Area', 'Chaotic Realm', 'Underground Cemetery'];

// ------------------------------------------------------------------------------------------------ test ROMs
/**
 * The smoke test's ROMs, every one a test build with the DEBUG boss gym (god mode and the hook-off toggle through its
 * mailbox): JB-X in each mode on the vanilla map (the clean ROM + DiamondSoul), JB-X on CopperSoul 2026 + QoL (the QoL
 * gear reset on) and the same ROM without it (the opening's control), and JB-X on the DiamondSoul ruleset's base with
 * its mods (Second Julius among them; Kaizo Graham left out: it needs fusecv's relink file).
 * On seed 424242 the rolled modes give the Castle Corridor's room 0:8 and the Clock Tower (jbx-smoke.mjs enters rooms
 * of them: JBX_SMOKE_ROOMS).
 */
export const JBX_BUILDS = Object.freeze([
  { name: 'jbx-every', base: 'vanilla', seed: 424242, mode: 'everyRoom' },
  { name: 'jbx-perarea', base: 'vanilla', seed: 424242, mode: 'roomPerArea' },
  { name: 'jbx-onearea', base: 'vanilla', seed: 424242, mode: 'oneArea' },
  { name: 'jbx-cs26', base: 'CopperSoul2026', seed: 424242, mode: 'everyRoom' },
  { name: 'jbx-cs26-off', base: 'CopperSoul2026', seed: 424242, mode: null },
  { name: 'jbx-ruleset', base: 'DiamondSoul', seed: 424242, mode: 'everyRoom', ruleset: true },
]);

/** The DiamondSoul settings of a build: the gym, JB-X in the build's mode (none: off), the ruleset's mods with `ruleset`. */
export function jbxBuildDiamond(core, b) {
  let d = { enabled: true };
  if (b.ruleset) d = core.setDiamondModEnabled(core.DIAMOND_PRESETS.find((p) => p.id === 'ruleset').settings(), 'kaizoGraham', false);
  d = core.setDiamondModEnabled(d, 'gym', true);
  if (b.mode) d = core.setDiamondParam(core.setDiamondModEnabled(d, 'jbx', true), 'jbx', 'mode', b.mode);
  return d;
}

/**
 * Builds the ROMs: `core` = src/core, `layer` = the DiamondSoul layer (src/engines/diamond diamondLayer), `engines()`
 * resolves { fuse, qol } (asked only for a build on a combined preset), `clean` = the clean ROM's bytes. Writes
 * <out>/<name>.gba and <name>.json (name, base, seed, mode, CRC32, the JB-X spoiler lines: the rooms, and his own stats
 * when Fuse rolled the enemy stats; warnings); returns the sidecars with the file.
 */
export async function buildJbxRoms({ core, layer, engines, clean, out, builds = JBX_BUILDS }) {
  const dir = safeOutDir(out);
  const identity = core.identifyRom(clean);
  if (!identity.isCleanUsa) throw new Error(`not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
  const metas = [];
  for (const b of builds) {
    const d = jbxBuildDiamond(core, b);
    let bytes;
    let spoiler;
    let warnings;
    if (b.base === 'vanilla') {
      const r = layer.apply(clean, d, { seed: b.seed, cleanRom: clean, test: true });
      bytes = r.rom;
      spoiler = r.spoiler;
      warnings = r.warnings;
    } else {
      const { fuse, qol } = await engines();
      const s = core.applyCombinedPreset(b.base);
      s.fuse.seed = b.seed;
      s.palette = 'vanilla'; // the DiamondSoul preset's palette is cosmetic (no palette engine here)
      s.diamond = d;
      const r = await core.generateCombined(clean, s, { fuse, qol, diamond: layer }, { identity, diamondTest: true });
      bytes = r.rom;
      spoiler = r.spoiler.split('\n');
      warnings = r.warnings ?? [];
    }
    const file = path.join(dir, `${b.name}.gba`);
    fs.writeFileSync(file, bytes);
    const meta = { name: b.name, base: b.base, seed: b.seed, mode: b.mode, ruleset: !!b.ruleset, crc32: core.crc32Hex(core.crc32(bytes)), spoiler: spoiler.map((l) => l.trim()).filter((l) => l.startsWith('JB-X')), warnings };
    fs.writeFileSync(path.join(dir, `${b.name}.json`), JSON.stringify(meta, null, 1));
    metas.push({ ...meta, file });
  }
  return metas;
}

// ------------------------------------------------------------------------------------------------ the ROM side
/** The module's symbols (absolute addresses, Thumb bit clear) from the checked-in template. */
export function jbxSymbols() {
  const tpl = JSON.parse(fs.readFileSync(path.join(REPO, 'src/engines/diamond/templates/jbx.json'), 'utf8'));
  return Object.fromEntries(Object.entries(tpl.symbols).map(([k, v]) => [k, DS + parseInt(v, 16)]));
}

/**
 * The room list of a ROM file (the 12 sector lists, one array) with each room's size, doors, entities and tags, and the
 * JB-X option block (mode, flags, the allowed rooms; `stats`: his own record when the flag is set, else null) when the
 * module is in it, and `table`: the stats and the name string id of the enemy table's Julius (the Garden's).
 */
export function readJbxRom(file) {
  const rom = fs.readFileSync(file);
  const ok = (a, n = 1) => a >= GBA && a + n <= GBA + rom.length;
  const u8 = (a) => (ok(a) ? rom[a - GBA] : 0);
  const u16 = (a) => (ok(a, 2) ? rom.readUInt16LE(a - GBA) : 0);
  const s16 = (a) => (ok(a, 2) ? rom.readInt16LE(a - GBA) : 0);
  const s8 = (a) => (ok(a) ? rom.readInt8(a - GBA) : 0);
  const u32 = (a) => (ok(a, 4) ? rom.readUInt32LE(a - GBA) : 0);
  const stats = (rec) => ({ hp: u16(rec + JBX_REC.hp), atk: u8(rec + JBX_REC.atk), def: u8(rec + JBX_REC.def), weak: u16(rec + JBX_REC.weak), resist: u16(rec + JBX_REC.resist) });
  const sectors = u32(0x08001990);
  const rooms = [];
  for (let s = 0, k = 0; s < ROOM_COUNTS.length; s++) {
    const sp = u32(sectors + 4 * s);
    for (let i = 0; i < ROOM_COUNTS[s]; i++, k++) {
      const p = u32(sp + 4 * i);
      const hdr = u32(u32(p + 8) + 8);
      const r = { k, sector: s, room: i, key: `${s}:${i}`, ptr: p, w: u8(hdr), h: u8(hdr + 1), area: s === 7 && CEMETERY.includes(i) ? 12 : s, ents: [], doors: [] };
      const el = u32(p + 0x14);
      for (let e = 0; e < 256 && ok(el + 12 * e, 12) && u16(el + 12 * e) !== 0x7fff; e++) {
        const a = el + 12 * e;
        r.ents.push({ x: s16(a), y: s16(a + 2), type: u8(a + 5), sub: u8(a + 6), varA: u16(a + 8), varB: u16(a + 10) });
      }
      const dl = u32(p + 0x18);
      for (let d = 0; d < Math.min(u16(p + 0x1c), 64); d++) {
        const a = dl + 16 * d;
        r.doors.push({ dest: u32(a), x: s8(a + 4), y: s8(a + 5), camX: u16(a + 10), camY: u16(a + 12) });
      }
      const special = (sub) => r.ents.some((e) => e.type === 2 && e.sub === sub);
      Object.assign(r, { boss: r.ents.some((e) => e.type === 1 && e.varA !== 0 && BOSS_IDS.has(e.sub)), save: special(0x1c), warp: special(0x1f), event: special(0x20), transition: false });
      rooms.push(r);
    }
  }
  const byPtr = new Map(rooms.map((r) => [r.ptr, r]));
  for (let a = u32(0x080017dc), i = 0; i < 64 && u32(a + 4 * i); i++) {
    const r = byPtr.get(u32(a + 4 * i));
    if (r) r.transition = true;
  }
  for (const r of rooms) r.eligible = !r.boss && !r.event && !r.warp && !r.transition;
  let opts = null;
  const at = jbxSymbols().jbx_opts;
  const O = JBX_OPT;
  if (ok(at, O.allowed + Math.ceil(rooms.length / 8)) && u16(at + O.count) === rooms.length) {
    const allowed = new Set();
    for (let k = 0; k < rooms.length; k++) if (u8(at + O.allowed + (k >> 3)) & (1 << (k & 7))) allowed.add(k);
    opts = { mode: ['everyRoom', 'roomPerArea', 'oneArea'][u8(at + O.mode)] ?? null, flags: u8(at + O.flags), count: u16(at + O.count), list: u32(at + O.rooms), allowed, stats: u8(at + O.flags) & JBX_FLAG.ownStats ? stats(at + O.record) : null };
  }
  const table = { ...stats(ENEMY_TABLE + ENEMY_RECORD * JULIUS.id), nameId: u16(ENEMY_NAME_IDS + 2 * JULIUS.id) };
  return { rooms, byPtr, get: (key) => rooms.find((r) => r.key === key), opts, table };
}

/**
 * Where Soma enters room `key` through each of its side doors: the camera of the neighbour's door record that leads
 * there (a camera the game itself uses for the room) and his screen position 64 px inside that door (clear of the
 * door's trigger); he drops to the floor. Left doors first: the fighting bot then walks into the room, not out through
 * the door behind him.
 */
export function placements(R, key) {
  const T = R.get(key);
  const out = [];
  for (const d of T.doors) {
    const nb = R.byPtr.get(d.dest);
    if (!nb) continue;
    const side = d.x < 0 ? 'L' : d.x >= T.w ? 'R' : d.y < 0 ? 'T' : d.y >= T.h ? 'B' : 'I';
    if (side === 'I' || side === 'T' || side === 'B') continue;
    const cy = Math.max(0, Math.min(T.h - 1, d.y));
    const want = { camX: side === 'L' ? 0 : (T.w - 1) * 256, camY: cy * 256 };
    const back = nb.doors.filter((e) => e.dest === T.ptr).sort((a, b) => Math.abs(a.camX - want.camX) + Math.abs(a.camY - want.camY) - (Math.abs(b.camX - want.camX) + Math.abs(b.camY - want.camY)));
    const camX = back[0]?.camX ?? want.camX;
    const camY = back[0]?.camY ?? want.camY;
    const rx = side === 'L' ? 64 : T.w * 256 - 64;
    const ry = cy * 256 + 112;
    out.push({ via: nb.key, side, camX, camY, sx: rx - camX, sy: Math.max(16, Math.min(112, ry - camY)) });
  }
  return [...out.filter((p) => p.side === 'L'), ...out.filter((p) => p.side !== 'L')];
}

// ------------------------------------------------------------------------------------------------ the RAM side
/** The module's RAM block. */
export function decodeJbxRam(b) {
  return {
    live: b[0], gcSnap: b[1], status: b[2], statusText: JBX_STATUS[b[2]] ?? String(b[2]), room: b.readUInt16LE(4), loads: b.readUInt16LE(6),
    spawners: b.readUInt16LE(8), julius: b.readUInt16LE(0x0a), failed: b.readUInt16LE(0x0c), kills: b.readUInt16LE(0x0e), removed: b.readUInt16LE(0x10),
    holds: b.readUInt16LE(0x12), frame: b.readUInt32LE(0x14), entity: b.readUInt32LE(0x18), killRoom: b.readUInt16LE(0x1c),
  };
}

/** A room-slot entity from a buffer of the room slots. */
export function entityAt(buf, i) {
  const o = i * ENTITY;
  return {
    addr: ROOM_SLOT0 + o, slot: 0x1b + i, update: buf.readUInt32LE(o), state: buf[o + 0x0a], sub: buf[o + 0x0b], timer: buf[o + 0x0d], jflags: buf[o + 0x14],
    atk: buf[o + 0x1c], def: buf[o + 0x3d], named: buf[o + 0x3e] & 1,
    flash: buf[o + 0x2d], varA: buf.readInt16LE(o + 0x30), hp: buf.readInt16LE(o + 0x34), id: buf[o + 0x36], fx: buf.readInt32LE(o + 0x40), fy: buf.readInt32LE(o + 0x44),
    x: buf.readInt16LE(o + 0x42), y: buf.readInt16LE(o + 0x46), flags59: buf[o + 0x59], onDamaged: buf.readUInt32LE(o + 0x80),
  };
}

/** The spawners (update jbx_spawner) and our Juliuses (id 0x6E with his update or the module's removal updates) in a room-slot buffer. */
export function jbxEntities(buf, sym) {
  const spawner = (sym.jbx_spawner | 1) >>> 0;
  const ours = new Set([JULIUS.update, (sym.jbx_pending | 1) >>> 0, (sym.jbx_dying | 1) >>> 0]);
  const out = { spawners: [], juliuses: [] };
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const u = buf.readUInt32LE(i * ENTITY);
    if (!u) continue;
    if (u === spawner) out.spawners.push(entityAt(buf, i));
    else if (buf[i * ENTITY + 0x36] === JULIUS.id && ours.has(u)) out.juliuses.push(entityAt(buf, i));
  }
  return out;
}

/** The 43 kill-bit bytes in RAM (one read over 0x020001F7..0x02000328: rows 37 and 38 lie above the last four). */
export async function readKillBytes(emu) {
  const lo = Math.min(...JBX_KILL_OFFSETS);
  const b = await emu.readBytes(0x02000000 + lo, Math.max(...JBX_KILL_OFFSETS) - lo + 1);
  return JBX_KILL_OFFSETS.map((o) => b[o - lo]);
}
export const killBit = (bytes, k) => (bytes[k >> 3] >> (k & 7)) & 1;
/** The kill-bit byte j of save slot `slot` in SRAM (its copy of 0x02000000 + JBX_KILL_OFFSETS[j]). */
export const sramKillAddr = (slot, j) => SAVE.first + SAVE.size * slot + SAVE.mapBlock + (0x02000000 + JBX_KILL_OFFSETS[j] - SAVE.mapRam);

/**
 * Change_Room (menu state 8, the game's teleport): the target room's header to 0x020003F8, the camera to 0x020003FC /
 * 0x020003FE, Soma's screen position to 0x02000400 / 0x02000402, then menu state 8 with sub-state 0 (harness RAM
 * writes; the recipe of docs/EMULATOR-TESTS.md 7 "camera-aware teleport"). The sub-state matters: a teleport leaves
 * it at 2, and state 8 entered at sub-state 2 ends at once without a room change.
 */
export async function changeRoom(emu, ptr, { camX, camY, sx, sy }) {
  await emu.write(0x020003f8, 32, ptr);
  await emu.write(0x020003fc, 16, camX);
  await emu.write(0x020003fe, 16, camY);
  await emu.write(0x02000400, 16, sx);
  await emu.write(0x02000402, 16, sy);
  await emu.write(0x02000064, 16, 0x0008);
}

export { hex };
