#!/usr/bin/env node
// tools/emu/scripts/headhunterForms-gfx.mjs - graphics check of "Headhunter: all forms at once" (DiamondSoul mod
// headhunterForms) in the window-free emulator (tools/emu): are the three Headhunters and what they throw drawn from
// the right tiles?
//
// Her graphics are paged (gfx entry 0x08118F00: four LZ77 pages of 8 KiB, a VRAM slot of 2 sub-slots; sub-slot 0
// always holds page 0, sub-slot 1 swaps pages 1-3; a page is 4 units of 2 KiB = its pixel rows 32u..32u+31;
// headhunter_forms.asm header "GRAPHICS"). Every frame: the page each unit of sub-slot 1 REALLY holds (its VRAM rows
// compared with the decompressed ROM pages, exact), the entities drawn from that slot in the logic frame that built
// this OAM (the VBlank copies them: the entity state sampled one frame earlier), whether each one was drawn (its frame's
// parts matched against the OAM: position, shape, size; either facing) and the units its frame draws from (each part on
// a swap page: bytes +5 y and +7 height on the page, +9 the page). A DRAWN sprite with a unit that holds another page
// is GARBLED (drawn from another page's tiles).
//
// From a savestate with all three in their forms (the copies' changes done), two scenarios:
//   idle   Soma stands still (god mode, no input) while the three fight: run twice, with the module's page
//          multiplexer switched off (harness switch HFM_OFF = 1: the game's own behaviour, one shared swap sub-slot)
//          and on. With no input the game logic is the same frame by frame whatever lags, so the gameplay trace
//          (positions, states, HP of the three and Soma) must be identical (drawing only; mechanics untouched) and the
//          lag frames compare the CPU cost of the multiplexer;
//   fight  the bot hits the nearest (HP kept up), multiplexer on: no garbled sprite.
// A third run covers the start: from her intro's end (the copies' changes into their forms), multiplexer on.
//
//   node tools/emu/scripts/headhunterForms-gfx.mjs --rom <hf-*.gba> [--out <dir>] [--frames 1800] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { HF, headhunters, hfRam } from './headhunterForms-smoke.mjs';
import { chaseAndHit, enterBossRoom, gymTo, montage, must, parseArgs, readMeta, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';

export const HF_GFX = Object.freeze({
  entry: 0x08118f00, // her paged graphics (type 3: byte 2 = units per page, byte 3 = resident pages)
  gfxRecords: 0x0200fec4, // 16 records x 20 bytes: +4 VRAM slot (-1 free), +0xC + sub = page held, +0x10 gfx entry
  spriteRecords: 0x02010170, // 16 bytes: +8 VRAM slot, +0xC sprite data
  vramMode: 0x02012fec,
  slotTiles: [0x080e2b04, 0x080e2b24],
  drawSprite: 0x0803b9d1,
  /** The unit multiplexer's RAM (headhunter_forms.asm HFM_*, DS_RAM_HEADHUNTERFORMS_1; = HF_MUX of the TS mod). */
  mux: { base: 0x0203f6e0, frame: 0x00, on: 0x04, vslot: 0x05, turn: 0x06, off: 0x07, conflicts: 0x08, hidden: 0x0a, loads: 0x0c, wraps: 0x0e, acc: 0x10, holds: 0x12, unit: 0x14, rec: 0x18, held: 0x1c, game: 0x1e, size: 0x20 },
});
const MUX = HF_GFX.mux;

/** GBA BIOS LZ77 (type 0x10), as src/engines/palette/lz77.ts. */
function lz77(buf, off) {
  if (buf[off] !== 0x10) throw new Error(`no LZ77 stream at 0x${off.toString(16)}`);
  const size = buf[off + 1] | (buf[off + 2] << 8) | (buf[off + 3] << 16);
  const out = Buffer.alloc(size);
  let p = off + 4;
  let o = 0;
  while (o < size) {
    const flags = buf[p++];
    for (let bit = 7; bit >= 0 && o < size; bit--) {
      if (!(flags & (1 << bit))) {
        out[o++] = buf[p++];
        continue;
      }
      const hi = buf[p++];
      const lo = buf[p++];
      const len = (hi >> 4) + 3;
      const disp = (((hi & 0x0f) << 8) | lo) + 1;
      for (let k = 0; k < len && o < size; k++, o++) out[o] = out[o - disp];
    }
  }
  return out;
}

/** ROM reference data: her pages (decompressed from the ROM under test: a palette mod may have recoloured them) and the frames of a sprite. */
export function romData(romFile) {
  const rom = fs.readFileSync(romFile);
  const u8 = (a) => rom[a - 0x08000000];
  const u16 = (a) => rom.readUInt16LE(a - 0x08000000);
  const u32 = (a) => rom.readUInt32LE(a - 0x08000000);
  const s8 = (a) => (u8(a) << 24) >> 24;
  const unitsPerPage = u8(HF_GFX.entry + 2);
  const resident = u8(HF_GFX.entry + 3);
  const pageBytes = unitsPerPage * 0x800;
  const pages = [];
  for (let i = 0; i < u8(HF_GFX.entry + 1); i++) {
    const d = u32(HF_GFX.entry + 4 + 4 * i); // page descriptor: u8 type (1 = LZ77), ..., u32 data
    // the page's data (decompressed when type 1) is a 4-byte header and the tiles
    const data = u8(d) === 1 ? lz77(rom, u32(d + 4) - 0x08000000) : rom.subarray(u32(d + 4) - 0x08000000, u32(d + 4) - 0x08000000 + 4 + pageBytes);
    pages.push(data.subarray(4, 4 + pageBytes));
  }
  const cache = new Map();
  function frame(sd, f) {
    const key = `${sd}:${f}`;
    if (cache.has(key)) return cache.get(key);
    const n = u16(sd);
    const fr = u32(sd + 4) + (f < n ? f : 0) * 16;
    const np = u8(fr + 5);
    const p = u32(fr + 12);
    const parts = [];
    let swap = 0;
    let need = 0; // unit mask: bit 4p+u (as hhf_need)
    for (let i = 0; i < np; i++) {
      const a = p + i * 12;
      const sz = u8(a + 8);
      const page = u8(a + 9);
      parts.push({ x: s8(a), y: s8(a + 1), sx: u8(a + 4), sy: u8(a + 5), page, w: u8(a + 6), h: u8(a + 7), shape: sz & 3, size: sz >> 4 });
      if (!swap && page) swap = page;
      if (page >= 1 && page <= 3) {
        const y = u8(a + 5);
        for (let u = y >> 5; u <= Math.min(3, (y + u8(a + 7) - 1) >> 5); u++) need |= 1 << (4 * page + u);
      }
    }
    const r = { swap, need, parts };
    cache.set(key, r);
    return r;
  }
  return { rom, u8, u16, u32, frame, pages, unitsPerPage, resident };
}

async function hhSlot(emu) {
  const b = await emu.readBytes(HF_GFX.gfxRecords, 16 * 20);
  for (let i = 0; i < 16; i++) {
    const o = i * 20;
    const vslot = b.readInt32LE(o + 4);
    if (vslot >= 0 && b.readUInt32LE(o + 16) === HF_GFX.entry) return { vslot, held: [b[o + 12], b[o + 13]] };
  }
  return null;
}

/**
 * What each unit of sub-slot 1 really holds in VRAM (exact row compare with every page's unit): `mask` = bit 4p+u for
 * every page p whose unit u matches (two pages can have equal units), `units` = the first matching page per unit (-1:
 * none matches), `page` = the page all four hold (-1: a mix, or none).
 */
/** OBJ tile of VRAM unit s (FUN_0803D8B4) in VRAM mode `mode` (RAM base + 0x12FEC). */
const unitTile = (R, mode, s) => (((mode & 1) ? R.u16(HF_GFX.slotTiles[(mode >> 1) & 1] + s * 2) : ((mode >> 1) & 1 ? 0x80 : 0x40) * s) + ((mode & 4) ? 0x200 : 0)) & 0x3ff;

/**
 * The OBJ tile a part of a sprite on VRAM slot `vslot` is drawn from (its page's sub-slot, the unit of its rows,
 * 2D tiles: 32 a row), or null when the VRAM mode is not her fight's (mode bit 0: the unit table).
 */
function partTile(R, mode, vslot, p) {
  if (!(mode & 1) || (mode & 2)) return null;
  return unitTile(R, mode, vslot + (p.page ? R.unitsPerPage : 0) + (p.sy >> 5)) + (p.sx >> 3) + ((p.sy & 31) >> 3) * 32;
}

async function heldInVram(emu, R, vslot) {
  const mode = await emu.read(HF_GFX.vramMode, 16);
  const tileOf = (s) => unitTile(R, mode, s);
  let mask = 0;
  const units = [];
  for (let u = 0; u < R.unitsPerPage; u++) {
    const base = tileOf(vslot + R.unitsPerPage + u);
    const rows = [];
    for (let r = 0; r < 4; r++) rows.push({ off: u * 0x800 + r * 0x200, data: await emu.readBytes(0x06010000 + (base + r * 32) * 32, 0x200) });
    let first = -1;
    for (let p = 0; p < R.pages.length; p++) {
      if (!rows.every((row) => row.data.equals(R.pages[p].subarray(row.off, row.off + 0x200)))) continue;
      mask |= 1 << (4 * p + u);
      if (first < 0) first = p;
    }
    units.push(first);
  }
  const page = units.every((p) => p >= 0 && p === units[0]) ? units[0] : -1;
  return { mask, units, page };
}

/** Entities drawn from her slot (bodies by form, helpers, projectiles): frame, swap page, parts, callback. */
async function slotUsers(emu, R, vslot) {
  const sp = await emu.readBytes(HF_GFX.spriteRecords, 0xf0 * 16);
  const buf = await emu.readBytes(0x020004e4, 0xd0 * 0x84);
  const out = [];
  for (let i = 0; i < 0xd0; i++) {
    const o = i * 0x84;
    const update = buf.readUInt32LE(o);
    if (!update) continue;
    const spr = buf[o + 0x64];
    if (spr > 0xef || sp.readInt32LE(spr * 16 + 8) !== vslot) continue;
    const sd = sp.readUInt32LE(spr * 16 + 12);
    if (sd < 0x08000000 || sd >= 0x09000000) continue;
    const f = buf[o + 0x65];
    const fr = R.frame(sd, f);
    const body = update === HF.update && buf[o + 0x36] === HF.id;
    const kind = body ? `form${buf[o + 0x18]}` : update === 0x08083fd1 ? 'helper' : i >= 0x49 ? 'projectile' : 'other';
    out.push({ kind, body, addr: 0x020004e4 + o, update, draw: buf.readUInt32LE(o + 4), state: buf[o + 0x0a], hp: buf.readInt16LE(o + 0x34), x: buf.readInt16LE(o + 0x42), y: buf.readInt16LE(o + 0x46), hidden: (buf[o + 0x58] & 0x20) !== 0, f, swap: fr.swap, need: fr.need, parts: fr.parts });
  }
  return out;
}

/**
 * Which users were drawn (most of their parts found in the OAM: position, shape, size and, in her fight's VRAM mode,
 * the tile; entries go to the best-matching users first).
 */
async function drawnUsers(emu, R, vslot, users) {
  const oam = await emu.readBytes(0x07000000, 1024);
  const mode = await emu.read(HF_GFX.vramMode, 16);
  const entries = [];
  for (let i = 0; i < 128; i++) {
    const a0 = oam.readUInt16LE(i * 8);
    const a1 = oam.readUInt16LE(i * 8 + 2);
    const a2 = oam.readUInt16LE(i * 8 + 4);
    if ((a0 & 0x300) === 0x200) continue;
    entries.push({ y: a0 & 0xff, x: a1 & 0x1ff, shape: a0 >> 14, size: a1 >> 14, tile: a2 & 0x3ff, used: false });
  }
  const tileOk = (p, q) => {
    const t = partTile(R, mode, vslot, p);
    return t === null || q.tile === t;
  };
  const fits = (u, p, q) => q.y === ((u.y + p.y) & 0xff) && (q.x === ((u.x + p.x) & 0x1ff) || q.x === ((u.x - p.x - p.w) & 0x1ff)) && q.shape === p.shape && q.size === p.size && tileOk(p, q);
  const ratio = (u) => (u.hidden || !u.parts.length ? -1 : u.parts.filter((p) => entries.some((q) => fits(u, p, q))).length / u.parts.length);
  const order = users.map((u, k) => [ratio(u), k]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const res = new Array(users.length);
  for (const [r, k] of order) {
    const u = users[k];
    let n = 0;
    for (const p of r < 0 ? [] : u.parts) {
      const e = entries.find((q) => !q.used && fits(u, p, q));
      if (!e) continue;
      e.used = true;
      n++;
    }
    res[k] = { ...u, drawnParts: n, drawn: n > 0 && n * 2 >= u.parts.length };
  }
  return res;
}

/** Gameplay state of the three and Soma (the A/B trace: must not depend on the multiplexer). */
async function trace(emu) {
  const h = await headhunters(emu);
  const st = (await emu.status()).aos;
  return JSON.stringify([...h.all.map((e) => [e.uid, e.x, e.y, e.state, e.sub, e.hp, e.form]), st.player.x, st.player.y]);
}

async function measure(emu, R, { frames, drive, shot, shootAt = null, shootGarbled = 0, name }) {
  const stats = { frames: 0, checked: 0, skippedLag: 0, garbledFrames: 0, bodyGarbledFrames: 0, projectileGarbledFrames: 0, allThreeOnScreen: 0, allThreeDrawn: 0, lagFrames: 0, heldUnknown: 0, users: {}, shots: [], samples: [] };
  const traces = [];
  let prev = null;
  let lastFc = null;
  let steady = 0; // emulator frames in a row that each did exactly one game frame
  let n = 0;
  await emu.withRender(shot ? emu.render : 'off', () => drive(async () => {
    n++;
    const slot = await hhSlot(emu);
    const fc = await emu.read(0x02000000, 32);
    if (lastFc !== null && fc - lastFc !== 1) {
      stats.lagFrames++;
      (stats.lagAt ??= []).push(traces.length);
      (stats.lagFc ??= []).push(fc);
      steady = 0;
    } else steady++;
    lastFc = fc;
    // around a lag frame (one game frame over two emulator frames) the OAM and the sampled state do not pair up:
    // those frames are not judged
    if (prev && slot && steady < 2) stats.skippedLag++;
    else if (prev && slot) {
      const held = await heldInVram(emu, R, slot.vslot);
      if (held.units.some((p) => p < 0)) stats.heldUnknown++;
      if (held.page < 0) stats.mixedFrames = (stats.mixedFrames ?? 0) + 1;
      const res = await drawnUsers(emu, R, slot.vslot, prev.users);
      stats.checked++;
      let body = 0;
      let proj = 0;
      for (const u of res) {
        const s = (stats.users[u.kind] ??= { frames: 0, drawn: 0, garbled: 0 });
        s.frames++;
        if (u.drawn) s.drawn++;
        const bad = u.drawn && (u.need & ~held.mask) !== 0;
        if (!bad) continue;
        s.garbled++;
        if (u.body) body++;
        else proj++;
      }
      const on = res.filter((u) => u.body && u.hp > 0 && !u.hidden && u.x > -64 && u.x < 304 && u.y > -32 && u.y < 224);
      if (on.length === 3) {
        stats.allThreeOnScreen++;
        if (on.every((u) => u.drawn)) stats.allThreeDrawn++;
      }
      if (body || proj) {
        stats.garbledFrames++;
        if (body) stats.bodyGarbledFrames++;
        if (proj) stats.projectileGarbledFrames++;
        if (stats.samples.length < 10) stats.samples.push({ n, held: held.units.join(','), users: res.filter((u) => u.kind !== 'helper').map((u) => `${u.kind}@${u.x},${u.y} f${u.f} need${u.need.toString(16)}${u.drawn ? ' drawn' : ''}`) });
      }
      const last = stats.shotFrames?.at(-1) ?? -1000;
      const want = shootAt ? shootAt.has(n) : shootGarbled && body && n - last >= 30 && (stats.shotFrames?.length ?? 0) < shootGarbled;
      if (shot && want) {
        (stats.shotFrames ??= []).push(n);
        const f = `${name}-${String(n).padStart(5, '0')}${body ? '-G' : ''}.png`;
        await shot(f);
        stats.shots.push(f);
      }
    }
    prev = slot ? { users: await slotUsers(emu, R, slot.vslot), fc } : null;
    traces.push(`${fc}:${await trace(emu)}`);
  }, frames));
  stats.frames = n;
  return { stats, traces };
}

/** The bot hits the Headhunter nearest the screen's middle; everybody's HP is kept above 40 (nobody dies here). */
function botDriver(emu, formHp) {
  return async (each, frames) => {
    await chaseAndHit(emu, {
      pick: (es) => es.filter((e) => e.id === HF.id && e.update === HF.update && e.hp > 0).sort((p, q) => Math.abs(p.x - 120) - Math.abs(q.x - 120))[0] ?? null,
      maxFrames: frames,
      step: 1,
      done: async (es, st, n) => {
        if (n % 10 === 0) for (const e of es) if (e.id === HF.id && e.update === HF.update && e.hp > 0 && e.hp < 40) await emu.write(e.addr + 0x34, 16, formHp);
        return false;
      },
      onStep: async () => each(),
    });
  };
}

export async function muxRam(emu) {
  const b = await emu.readBytes(MUX.base, MUX.size);
  return {
    on: b[MUX.on],
    vslot: b[MUX.vslot],
    turn: b[MUX.turn],
    off: b[MUX.off],
    conflicts: b.readUInt16LE(MUX.conflicts),
    hidden: b.readUInt16LE(MUX.hidden),
    loads: b.readUInt16LE(MUX.loads),
    wraps: b.readUInt16LE(MUX.wraps),
    holds: b.readUInt16LE(MUX.holds),
    units: [...b.subarray(MUX.unit, MUX.unit + 4)],
    game: b.readUInt16LE(MUX.game),
  };
}

export async function runFormsGfx(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runFormsGfx', args: opts }, () => runFormsGfxLive(opts));
}

async function runFormsGfxLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-gfx`));
  const meta = readMeta(rom);
  const R = romData(rom);
  const frames = Number(opts.frames ?? 1800);
  const rep = { rom, outDir, entry: { unitsPerPage: R.unitsPerPage, resident: R.resident, pages: R.pages.length }, scenarios: {}, checks: {}, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (f) => {
    await emu.screenshot(f);
    rep.screenshots.push(path.join(outDir, f));
  };
  const intro = `${name}-gfx-intro.state`;
  const forms = `${name}-gfx-forms.state`;
  try {
    await newGameToControl(emu, { reuse: true });
    const a = await gymTo(emu, { target: 'headhunter', tier: 'stage', meta });
    const dir = await enterBossRoom(emu, a.target);
    const w = await waitUntil(emu, async () => (await hfRam(emu)).fights >= 1, { dir, maxFrames: 6000, nudge: false });
    if (!w.ok) throw new Error("Headhunter's intro did not end");
    must(await emu.run(12), 'settle');
    await toughen(emu);
    const ram = await hfRam(emu);
    rep.fight = { ram, mux: await muxRam(emu) };
    if (ram.status !== 1) throw new Error(`not all forms up (status ${ram.status})`);
    const formHp = (await headhunters(emu)).orig?.hp ?? 700;
    await emu.saveState(intro);
    // the start: her intro's end, the copies change into their forms (multiplexer on), no input
    const start = await measure(emu, R, {
      frames: 480,
      drive: async (each, k) => {
        for (let i = 0; i < k; i++) {
          must(await emu.run(1), 'start');
          await each();
        }
      },
      shot: null,
      name: `${name}-start`,
    });
    rep.scenarios.start = { ...start.stats, mux: await muxRam(emu) };
    rep.checks['start.noGarbledBody'] = start.stats.bodyGarbledFrames === 0;
    rep.checks['start.noGarbledProjectile'] = start.stats.projectileGarbledFrames === 0;
    const h = await headhunters(emu);
    const draws = [];
    for (const e of h.all) draws.push((await emu.readBytes(e.addr, 8)).readUInt32LE(4));
    rep.checks['start.bodiesWrapped'] = draws.length === 3 && draws.every((d) => d !== HF_GFX.drawSprite && d !== 0);
    await emu.saveState(forms);
    const idle = async (each, k) => {
      for (let i = 0; i < k; i++) {
        must(await emu.run(1), 'idle');
        await each();
      }
    };
    const ab = {};
    let shootAt = null;
    for (const off of [1, 0]) {
      await emu.loadState(forms);
      await emu.clearFail();
      await toughen(emu);
      await emu.write(MUX.base + MUX.off, 8, off);
      const tag = `${name}-idle-${off ? 'muxoff' : 'muxon'}`;
      const m = await measure(emu, R, { frames, drive: idle, shot: opts.noShots ? null : shot, shootGarbled: off ? 10 : 0, shootAt: off ? null : shootAt, name: tag });
      if (off) shootAt = new Set(m.stats.shotFrames ?? []);
      ab[off ? 'off' : 'on'] = { ...m.stats, mux: await muxRam(emu) };
      ab[off ? 'offTrace' : 'onTrace'] = m.traces;
      ab[off ? 'offShots' : 'onShots'] = m.stats.shots;
    }
    if (!opts.noShots && ab.offShots.length && ab.offShots.length === ab.onShots.length) {
      const pairs = ab.offShots.flatMap((x, i) => [x, ab.onShots[i]]).map((x) => path.join(outDir, x));
      rep.idleMontage = montage(path.join(outDir, `${name}-idle-off-on-montage.png`), pairs, 4);
    }
    delete ab.offShots;
    delete ab.onShots;
    // game frames (FrameCounter) of both runs, up to the first game frame that lagged in one run only (a lag frame
    // can move what runs per emulator frame against the game frames); at least 120 game frames compared
    const logic = (t) => [...new Map(t.map((x) => [Number(x.split(':')[0]), x.slice(x.indexOf(':') + 1)])).entries()];
    const lo = logic(ab.offTrace);
    const ln = new Map(logic(ab.onTrace));
    const lagOff = new Set(ab.off.lagFc ?? []);
    const lagOn = new Set(ab.on.lagFc ?? []);
    const firstLagDiff = Math.min(...[...lagOff].filter((x) => !lagOn.has(x)), ...[...lagOn].filter((x) => !lagOff.has(x)), Infinity);
    const common = lo.filter(([fc]) => ln.has(fc) && fc < firstLagDiff);
    const same = common.length >= Math.min(120, lo.length) && common.every(([fc, t]) => ln.get(fc) === t);
    const firstDiff = lo.find(([fc, t]) => ln.has(fc) && ln.get(fc) !== t)?.[0] ?? null;
    ab.comparedFrames = common.length;
    ab.firstDiffFc = firstDiff;
    ab.firstLagDiffFc = Number.isFinite(firstLagDiff) ? firstLagDiff : null;
    delete ab.offTrace;
    delete ab.onTrace;
    rep.scenarios.idle = { ...ab, sameGameplay: same };
    rep.checks['idle.sameGameplay'] = same;
    rep.checks['idle.noGarbledBody'] = ab.on.bodyGarbledFrames === 0;
    rep.checks['idle.noGarbledProjectile'] = ab.on.projectileGarbledFrames === 0;
    rep.checks['idle.allFormsShown'] = ['form1', 'form2', 'form3'].every((k) => (ab.on.users[k]?.drawn ?? 0) > 0);
    // the method sees the bug without the multiplexer (else a 0 above would prove nothing)
    rep.checks['idle.offShowsGarbling'] = ab.off.bodyGarbledFrames > 0;
    // the fight with the bot, multiplexer on
    await emu.loadState(forms);
    await emu.clearFail();
    await toughen(emu);
    await emu.write(MUX.base + MUX.off, 8, 0);
    const fm = await measure(emu, R, { frames, drive: botDriver(emu, formHp), shot: null, name: `${name}-fight` });
    rep.scenarios.fight = { ...fm.stats, mux: await muxRam(emu) };
    rep.checks['fight.noGarbledBody'] = fm.stats.bodyGarbledFrames === 0;
    rep.checks['fight.noGarbledProjectile'] = fm.stats.projectileGarbledFrames === 0;
    rep.checks['fight.allFormsShown'] = ['form1', 'form2', 'form3'].every((k) => (fm.stats.users[k]?.drawn ?? 0) > 0);
  } catch (e) {
    rep.error = e.stack || e.message;
  } finally {
    rep.emulator = await emu.close();
    for (const f of fs.readdirSync(outDir)) if (/\.state$|\.raw$/.test(f)) fs.rmSync(path.join(outDir, f), { force: true });
  }
  rep.checks.noWatchdogEvent = rep.emulator?.result === 'ok';
  rep.pass = !rep.error && Object.values(rep.checks).every(Boolean);
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  (async () => {
    const r = await runFormsGfx(args);
    const v = r.scenarios.idle;
    const s = r.scenarios.start;
    const f = r.scenarios.fight;
    const brief = {
      start: s && { garbledBody: s.bodyGarbledFrames, garbledProjectile: s.projectileGarbledFrames, checked: s.checked, lag: s.lagFrames, mux: s.mux },
      fight: f && { garbledBody: f.bodyGarbledFrames, garbledProjectile: f.projectileGarbledFrames, checked: f.checked, lag: f.lagFrames, users: f.users, mux: f.mux, samples: f.samples.slice(0, 3) },
      idle: v && {
        off: { garbledBody: v.off.bodyGarbledFrames, garbledProjectile: v.off.projectileGarbledFrames, checked: v.off.checked, allThreeOnScreen: v.off.allThreeOnScreen, lag: v.off.lagFrames },
        on: { garbledBody: v.on.bodyGarbledFrames, garbledProjectile: v.on.projectileGarbledFrames, checked: v.on.checked, allThreeOnScreen: v.on.allThreeOnScreen, allThreeDrawn: v.on.allThreeDrawn, users: v.on.users, lag: v.on.lagFrames, mux: v.on.mux, samples: v.on.samples.slice(0, 3) },
        sameGameplay: v.sameGameplay,
        comparedFrames: v.comparedFrames,
      },
    };
    console.log(JSON.stringify({ rom: path.basename(r.rom), pass: r.pass, checks: r.checks, error: r.error, brief, montage: r.idleMontage, emulator: r.emulator && { result: r.emulator.result, frames: r.emulator.frames, slots: r.emulator.slots } }, null, 1));
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
    process.exitCode = r.pass ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
