// tools/emu/scripts/enemySpeed-lib.mjs - shared helpers for the DiamondSoul speed smoke tests (Plus or minus speed,
// Graham always faster) in the window-free emulator (tools/emu): test-ROM building through the project's own
// TypeScript code (Vite SSR loader, gym-roms.mjs), per-tier ROM variants (the class table of spd_config rewritten in a
// scratch copy), and decoding of the speed module's RAM.
//
// ROM-derived files are written only to the directory the caller names (the scratchpad), never into the project.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { loadProject } from './gym-roms.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));
export const GBA = 0x08000000;
export const DS_ROM = 0x087b0000;
/** speed.asm RAM (src/engines/diamond/mods/enemySpeed.ts SPEED_RAM). */
export const SPD_RAM = 0x0203f300;
export const SPDR = { lastFrame: 0x00, budget: 0x04, gateOk: 0x05, roomBoss: 0x06, frameFlags: 0x07, list: 0x08, extra: 0x14, skip: 0x18, bossExtra: 0x1c, bossSkip: 0x1e, lastBoss: 0x20, openRun: 0x24, save: 0x28 };
/** Bytes of the speed RAM block (SPEED_RAM.size; the full path's register save area SPDR.save since 2026-11-07). */
export const SPD_RAM_SIZE = 0x3c;
export const ROOM_SLOT0 = 0x020012d0;
export const ROOM_SLOTS = 0x2e;
export const ENTITY = 0x84;
export const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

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

/**
 * DiamondSoul settings for a speed test build: the gym (optional), Plus or minus speed with `profile` (null = off),
 * `budget`, `tag` (the retired 'glyph' is normalized to 'text'), and Graham always faster at `graham` percent (null =
 * off). The roll never changes a boss-only type (2026-10-20; the former includeBosses switch is retired); the four
 * shared boss types (Creaking Skull, Manticore, Great Armor, Big Golem) take their roll in their boss fight too.
 */
export function speedSettings(core, { profile = null, budget = null, tag = null, graham = null, gym = true, extra = [] } = {}) {
  let d = { enabled: true };
  if (gym) d = core.setDiamondModEnabled(d, 'gym', true);
  if (profile) {
    d = core.setDiamondModEnabled(d, 'enemySpeed', true);
    d = core.setDiamondParam(d, 'enemySpeed', 'profile', profile);
    if (budget !== null) d = core.setDiamondParam(d, 'enemySpeed', 'budget', budget);
    if (tag !== null) d = core.setDiamondParam(d, 'enemySpeed', 'tag', tag);
  }
  if (graham !== null) {
    d = core.setDiamondModEnabled(d, 'grahamSpeed', true);
    d = core.setDiamondParam(d, 'grahamSpeed', 'percent', String(graham));
  }
  for (const m of extra) d = core.setDiamondModEnabled(d, m, true);
  return d;
}

/**
 * Builds test ROMs: builds = [{ name, base: 'vanilla' | <combined preset id>, seed?, settings: speedSettings args }].
 * Returns the sidecar metadata (file, crc32, gym targets, spoiler lines, written ranges, spd_config address). A build
 * with Kaizo Graham among its extra mods gets fusecv's bundled patch file (vendor/diamond/kaizoGraham).
 */
export async function buildSpeedRoms(romPath, outDir, builds) {
  const out = safeOutDir(outDir);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadProject();
  const results = [];
  try {
    const { core, diamond, gym } = p;
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    if (builds.some((b) => b.settings?.extra?.includes('kaizoGraham'))) {
      const adapter = await p.load('/src/engines/diamond/relinkAdapter/index.ts');
      const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
      const added = adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
      if (!added.ok) throw new Error(added.error);
    }
    let fuse = null;
    let qol = null;
    for (const b of builds) {
      const settings = speedSettings(core, b.settings ?? {});
      let bytes;
      let spoiler;
      let writes;
      let targetsRom;
      if (b.base === 'vanilla') {
        const r = diamond.applyDiamond(rom, settings, { seed: b.seed ?? 424242, cleanRom: rom, test: true });
        bytes = r.rom;
        spoiler = r.spoiler;
        writes = r.writes.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner }));
        targetsRom = rom;
      } else {
        fuse ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        qol ??= p.qol.createQolEngine();
        const s = core.applyCombinedPreset(b.base);
        s.fuse.seed = b.seed ?? 424242;
        s.palette = 'vanilla';  // every soul preset sets Symphony of the Colors (Masked Dedede’s version) since 2026-11-08; no palette engine here
        s.diamond = settings;
        const r = await core.generateCombined(rom, s, { fuse, qol }, { identity, diamondTest: true });
        bytes = r.rom;
        spoiler = r.spoiler.split('\n').filter((l) => /DiamondSoul|Enemy speed|Graham|Gym|TEST BUILD|markers/.test(l));
        writes = r.diamond?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null;
        targetsRom = bytes;
      }
      const file = path.join(out, `${b.name}.gba`);
      fs.writeFileSync(file, bytes);
      const sym = diamond.DS_TEMPLATES.enemySpeed.symbols;
      const meta = {
        name: b.name,
        base: b.base,
        seed: b.seed ?? 424242,
        file,
        crc32: core.crc32Hex(core.crc32(bytes)),
        targets: gym.findGymTargets(targetsRom),
        spoiler,
        writes,
        spdConfig: hex(DS_ROM + parseInt(sym.spd_config, 16)),
        settings: b.settings ?? {},
      };
      fs.writeFileSync(path.join(out, `${b.name}.json`), JSON.stringify(meta, null, 1));
      results.push(meta);
    }
  } finally {
    await p.close();
  }
  return results;
}

/**
 * The four boss types that are also common enemies (src/engines/diamond/mods/enemySpeed.ts SHARED_BOSS_IDS): their
 * class bytes carry the flag 0x40 (SPC_CLASS_FLAG.sharedBoss: one class for the common enemies and the boss; the boss
 * changes after SPC.warmup open-gate frames in a row).
 */
export const SHARED_BOSS_IDS = [0x21, 0x36, 0x3c, 0x45];
export const CLASS_FLAG_SHAREDBOSS = 0x40;
const withFlag = (id, cls) => (cls && SHARED_BOSS_IDS.includes(id) ? cls | CLASS_FLAG_SHAREDBOSS : cls);

/**
 * A scratch copy of a speed ROM whose class table gives every type that has a class now `cls` (one tier for all: k of
 * 20 frames, 0x80 = slower), or whose given ids get the given classes (`map`), or (`only`) where only the ids in `map`
 * keep a class and every other type has none. The four shared boss types keep their sharedBoss flag. The spoiler of the
 * copy is no longer the ROM's: these are measurement ROMs only.
 */
export function tierVariant(srcFile, dstFile, { cls = null, map = null, only = false } = {}) {
  const meta = JSON.parse(fs.readFileSync(srcFile.replace(/\.gba$/i, '.json'), 'utf8'));
  const buf = fs.readFileSync(srcFile);
  const at = parseInt(meta.spdConfig, 16) - GBA;
  if (buf[at] !== 1) throw new Error(`${srcFile}: spd_config is not enabled`);
  const classAt = at + 0x18;
  for (let id = 0; id < 113; id++) {
    if (map && map[id] !== undefined) buf[classAt + id] = withFlag(id, map[id]);
    else if (only) buf[classAt + id] = 0;
    else if (cls !== null && buf[classAt + id]) buf[classAt + id] = withFlag(id, cls);
  }
  fs.writeFileSync(dstFile, buf);
  fs.writeFileSync(dstFile.replace(/\.gba$/i, '.json'), JSON.stringify({ ...meta, file: dstFile, derivedFrom: path.basename(srcFile), tier: cls, map, only }, null, 1));
  return dstFile;
}

/**
 * Room entity records of the four shared boss types in every room of a ROM (sector list 0x0850EF08 through
 * GetRoomPointer's literal 0x08001990; room header +0x14 = entity list of 12-byte records, x 0x7FFF ends it): the
 * common enemies have var A 0, the bosses var A != 0. Also lists the "boss-death-conditional enemy" objects (special
 * object 0x0A, which spawns enemy var A) that would spawn one of the four.
 */
export function sharedTypeRecords(rom) {
  const u8 = (a) => rom[a - GBA];
  const u16 = (a) => rom.readUInt16LE(a - GBA);
  const u32 = (a) => rom.readUInt32LE(a - GBA);
  const s16 = (a) => rom.readInt16LE(a - GBA);
  const inRom = (p) => p >= GBA && p < GBA + rom.length;
  const list = u32(0x08001990);
  const sectors = [];
  for (let i = 0; i < 32; i++) {
    const p = u32(list + i * 4);
    if (!p || !inRom(p)) break;
    sectors.push(p);
  }
  const out = [];
  for (let s = 0; s < sectors.length; s++) {
    for (let r = 0; r < 0x100; r++) {
      const off = sectors[s] + r * 4;
      if (off === sectors[s + 1] || off === list) break;
      const room = u32(off);
      if (!room || !inRom(room)) break;
      const ents = u32(room + 0x14);
      if (!inRom(ents)) continue;
      for (let e = 0; e < 512; e++) {
        const a = ents + e * 12;
        if (s16(a) === 0x7fff) break;
        const type = u8(a + 5);
        const sub = u8(a + 6);
        const varA = u16(a + 8);
        const rec = { sector: s, room: r, roomPtr: hex(room), record: hex(a), x: s16(a), y: s16(a + 2), uid: u8(a + 4), id: sub, varA, varB: u16(a + 10) };
        if (type === 1 && SHARED_BOSS_IDS.includes(sub)) out.push({ ...rec, kind: varA ? 'boss' : 'common' });
        if (type === 2 && sub === 0x0a && SHARED_BOSS_IDS.includes(varA)) out.push({ ...rec, id: varA, kind: 'deathConditional' });
      }
    }
  }
  return out;
}

/**
 * Room records of the given enemy ids (type 1) in every room of a ROM (the same walk as sharedTypeRecords), with the
 * room's record count and the record's index in its list (the room's entities take room slots in list order).
 */
export function enemyTypeRecords(rom, ids) {
  const u8 = (a) => rom[a - GBA];
  const u16 = (a) => rom.readUInt16LE(a - GBA);
  const u32 = (a) => rom.readUInt32LE(a - GBA);
  const s16 = (a) => rom.readInt16LE(a - GBA);
  const inRom = (p) => p >= GBA && p < GBA + rom.length;
  const list = u32(0x08001990);
  const sectors = [];
  for (let i = 0; i < 32; i++) {
    const p = u32(list + i * 4);
    if (!p || !inRom(p)) break;
    sectors.push(p);
  }
  const out = [];
  for (let s = 0; s < sectors.length; s++) {
    for (let r = 0; r < 0x100; r++) {
      const off = sectors[s] + r * 4;
      if (off === sectors[s + 1] || off === list) break;
      const room = u32(off);
      if (!room || !inRom(room)) break;
      const ents = u32(room + 0x14);
      if (!inRom(ents)) continue;
      let n = 0;
      while (n < 512 && s16(ents + n * 12) !== 0x7fff) n++;
      for (let e = 0; e < n; e++) {
        const a = ents + e * 12;
        if (u8(a + 5) === 1 && ids.includes(u8(a + 6))) out.push({ sector: s, room: r, roomPtr: hex(room), record: hex(a), index: e, records: n, x: s16(a), y: s16(a + 2), id: u8(a + 6), varA: u16(a + 8) });
      }
    }
  }
  return out;
}

/** Room position (pixels) of an entity from its 16.16 screen position and the camera (0x0200A09A / 0x0200A09E). */
export const roomXY = (e, cam) => ({ x: (e.x >> 16) + cam.x, y: (e.y >> 16) + cam.y });
export async function readCamera(emu) {
  const b = await emu.readBytes(0x0200a09a, 6);
  return { x: b.readUInt16LE(0), y: b.readUInt16LE(4) };
}

/** Decodes the speed module's RAM (0x3C bytes at 0x0203F300 since 2026-11-07, 0x28 before; the full path's register save area SPDR.save is not decoded; a 0x24-byte read leaves openRun null). */
export function decodeSpeedRam(b) {
  return {
    lastFrame: b.readUInt32LE(SPDR.lastFrame),
    budget: b[SPDR.budget],
    gateOk: b[SPDR.gateOk],
    roomBoss: b[SPDR.roomBoss],
    bossGate: !!(b[SPDR.frameFlags] & 1),
    off: !!(b[SPDR.frameFlags] & 2),
    untypedRoom: !!(b[SPDR.frameFlags] & 4), // the wrapper's fast path: boss parts / room-wide followers may change here
    phase: b[SPDR.frameFlags] >> 3, // the 20-frame cycle's phase 0..19
    list: b.readUInt32LE(SPDR.list),
    extra: b.readUInt32LE(SPDR.extra),
    skip: b.readUInt32LE(SPDR.skip),
    bossExtra: b.readUInt16LE(SPDR.bossExtra),
    bossSkip: b.readUInt16LE(SPDR.bossSkip),
    lastBoss: b.readUInt32LE(SPDR.lastBoss),
    openRun: b.length >= SPDR.openRun + 4 ? b.readUInt32LE(SPDR.openRun) : null, // frames in a row the boss gate was open
  };
}
export async function speedRam(emu) {
  return decodeSpeedRam(await emu.readBytes(SPD_RAM, SPD_RAM_SIZE));
}

/** Live room entities: slot, update, id, state, hp, x/y (16.16 screen). */
export function roomEntities(buf) {
  const out = [];
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    const update = buf.readUInt32LE(o);
    if (!update) continue;
    out.push({ slot: 0x1b + i, update, id: buf[o + 0x36], state: buf[o + 0x0a], hp: buf.readInt16LE(o + 0x34), x: buf.readInt32LE(o + 0x40), y: buf.readInt32LE(o + 0x44), flags59: buf[o + 0x59], varA: buf.readUInt16LE(o + 0x30), nameShown: buf[o + 0x3e] & 1, bytes: buf.subarray(o, o + ENTITY) });
  }
  return out;
}
export async function readRoomEntities(emu) {
  return roomEntities(await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY));
}

// ------------------------------------------------------------------------------------------------ PNG montage
// The runner writes 8-bit RGB(A) PNGs; these helpers read them and write a montage (no dependency).
export function readPng(file) {
  const b = fs.readFileSync(file);
  let o = 8;
  let w = 0;
  let h = 0;
  let ct = 2;
  const idat = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o);
    const t = b.toString('latin1', o + 4, o + 8);
    const d = b.subarray(o + 8, o + 8 + len);
    if (t === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      ct = d[9];
    }
    if (t === 'IDAT') idat.push(d);
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = ct === 6 ? 4 : 3;
  const st = w * bpp;
  const px = Buffer.alloc(w * h * 3);
  let prev = Buffer.alloc(st);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (st + 1)];
    const line = Buffer.from(raw.subarray(y * (st + 1) + 1, (y + 1) * (st + 1)));
    for (let x = 0; x < st; x++) {
      const a = x >= bpp ? line[x - bpp] : 0;
      const up = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (ft === 1) v += a;
      else if (ft === 2) v += up;
      else if (ft === 3) v += (a + up) >> 1;
      else if (ft === 4) {
        const p = a + up - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      line[x] = v & 255;
    }
    prev = line;
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) px[(y * w + x) * 3 + k] = line[x * bpp + k];
  }
  return { w, h, px };
}

export function writePng(file, w, h, px) {
  const st = w * 3;
  const raw = Buffer.alloc((st + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (st + 1) + 1, y * st, (y + 1) * st);
  const table = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const crc = (buf) => {
    let c = -1;
    for (const x of buf) c = table[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (t, d) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t, 'latin1'), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([l, td, c]);
  };
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(w, 0);
  ih.writeUInt32BE(h, 4);
  ih[8] = 8;
  ih[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

/** Stacks the same crop (x, y, w, h) of several screenshots, scaled by `scale`, into one PNG. */
export function montage(out, files, { x = 0, y = 0, w = 240, h = 160, scale = 1 } = {}) {
  const W = w * scale;
  const H = h * scale * files.length;
  const px = Buffer.alloc(W * H * 3);
  files.forEach((f, i) => {
    const im = readPng(f);
    for (let yy = 0; yy < h * scale; yy++) {
      for (let xx = 0; xx < W; xx++) {
        const sx = Math.min(im.w - 1, x + Math.floor(xx / scale));
        const sy = Math.min(im.h - 1, y + Math.floor(yy / scale));
        const s = (sy * im.w + sx) * 3;
        const d = ((i * h * scale + yy) * W + xx) * 3;
        px[d] = im.px[s];
        px[d + 1] = im.px[s + 1];
        px[d + 2] = im.px[s + 2];
      }
    }
  });
  writePng(out, W, H, px);
  return out;
}
