#!/usr/bin/env node
// tools/emu/scripts/juliusTwin-gfx.mjs - graphics check of "Second Julius" (DiamondSoul mod juliusTwin) in the
// window-free emulator (tools/emu): are the two Juliuses drawn from the right tiles?
//
// Julius's body graphics are paged (four 4 KiB pages, one 2-unit VRAM slot holds one page; julius_twin.asm header
// "Graphics"). The check is tile-exact, frame by frame: every entity drawn from that slot (both Juliuses and their
// afterimages) is matched part by part against the OAM (position, shape, size; either facing), and every tile of a
// matched OAM entry is compared with the tile of the ROM page its frame needs. A drawn part whose VRAM tiles differ
// from the reference is GARBLED; a frame with at least one garbled part is a garbled frame. Timing: the OAM and VRAM
// read after a frame are the ones the previous logic frame built (the VBlank copies them), so they are matched against
// the entity state sampled one frame earlier (checked by the vanilla single-Julius baseline: none of his own parts
// garbled). When two drawn sprites overlap, an OAM entry goes to the one that matches the most of its parts.
//
// Each scenario runs from the same savestate twice, with the module's page multiplexer switched off (harness switch
// JT_MUX_RAM.off = 1: the game's own behaviour, the shared slot) and on; the gameplay trace (positions, states, HP of
// both Juliuses and Soma) must be identical in both runs (drawing only; mechanics untouched).
//   baseline   vanilla fight, Julius alone (no twin): the method's false-positive check (Julius's own parts are never
//              garbled; his dash afterimages can be for a frame or two in the game itself, reported separately)
//   fight      twin spawned, both fight, the bot chases and hits Julius (held at 1 HP): whips, sub-weapons, jumps, hurt
//              animations (no Grand Cross since 2026-10-22: Julius casts his before the twin comes, the twin never)
//   twin       the bot chases and hits the twin (its hurt animations)
//   falls      the twin's HP runs out: its death effect, then Julius alone (wrapper removed); off and on as well
// Lag frames (FrameCounter not moving on by 1 in a display frame) are counted in both runs; the gameplay comparison
// runs up to the first lag frame of either run (a lag frame shifts the bot's inputs against the game frames).
// Screenshots go to --out: the multiplexer-off run of each scenario shoots up to 12 garbled frames (at least 40 frames
// apart, marked -G), the multiplexer-on run shoots the same frames (same gameplay), and a montage pairs them (off | on).
//
//   node tools/emu/scripts/juliusTwin-gfx.mjs --rom <jt-*.gba> [--out <dir>] [--frames 2400] [--noShots] [--json <file>]
//   node tools/emu/scripts/juliusTwin-gfx.mjs --dir <dir of jt-*.gba> [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { chaseAndHit, gymTo, hex, montage, must, parseArgs, readMeta, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';
import { JT, jtRam, juliuses, readJtOptions, spawnTwin } from './juliusTwin-smoke.mjs';

export const JT_GFX = Object.freeze({
  body: 0x08119520, // Julius's paged body graphics (gfx entry: type 2, page pointers at +4)
  ramBase: 0x02000000,
  gfxRecords: 0x0200fec4, // 16 records x 20 bytes: +4 VRAM slot (-1 free), +8 paged, +0xC pages held, +0x10 gfx entry
  spriteRecords: 0x02010170, // 16 bytes: +4 gfx record, +8 VRAM slot, +0xC sprite data
  vramMode: 0x02012fec, // u16: bit 0 = slot -> tile table
  slotTiles: [0x080e2b04, 0x080e2b24], // u16 tile index per slot (mode bit 1 clear / set)
  mux: { base: 0x0203f2d0, page: 0x04, vslot: 0x05, off: 0x07, conflicts: 0x08, hidden: 0x0a, loads: 0x0c, wraps: 0x0e },
  drawSprite: 0x0803b9d1,
});

/** ROM access for the reference data (frames, parts, pages). */
export function romData(romFile) {
  const rom = fs.readFileSync(romFile);
  const u8 = (a) => rom[a - 0x08000000];
  const u16 = (a) => rom.readUInt16LE(a - 0x08000000);
  const u32 = (a) => rom.readUInt32LE(a - 0x08000000);
  const s8 = (a) => (u8(a) << 24) >> 24;
  const frameCache = new Map();
  /** The frame's parts and page (FUN_0803EE24: frame +0x65, the first frame when out of range, part 0 byte +9). */
  function frame(sd, f) {
    const key = `${sd}:${f}`;
    if (frameCache.has(key)) return frameCache.get(key);
    const n = u16(sd);
    const fr = u32(sd + 4) + (f < n ? f : 0) * 16;
    const np = u8(fr + 5);
    const p = u32(fr + 12);
    const parts = [];
    for (let i = 0; i < np; i++) {
      const a = p + i * 12;
      const sz = u8(a + 8);
      parts.push({ x: s8(a), y: s8(a + 1), w: u8(a + 6), h: u8(a + 7), shape: sz & 3, size: sz >> 4 });
    }
    const r = { page: np ? u8(p + 9) : 0xff, parts };
    frameCache.set(key, r);
    return r;
  }
  const pageData = (entry, page) => rom.subarray(u32(entry + 4 + page * 4) + 4 - 0x08000000, u32(entry + 4 + page * 4) + 4 - 0x08000000 + 0x1000);
  return { rom, u8, u16, u32, frame, pageData };
}

/** The body slot (VRAM slot of the gfx record holding Julius's paged body), its tile base, and the pages it holds. */
async function bodySlot(emu) {
  const b = await emu.readBytes(JT_GFX.gfxRecords, 16 * 20);
  for (let i = 0; i < 16; i++) {
    const o = i * 20;
    const vslot = b.readInt32LE(o + 4);
    if (vslot >= 0 && b.readUInt32LE(o + 16) === JT_GFX.body) return { vslot, held: b[o + 12] };
  }
  return null;
}

/** Every entity drawn from the body slot: bodies (id 0x6E) and afterimages, with position, frame, page, draw callback. */
async function slotUsers(emu, R, vslot) {
  const sp = await emu.readBytes(JT_GFX.spriteRecords, 0xf0 * 16);
  const buf = await emu.readBytes(0x020004e4, 0xd0 * 0x84);
  const out = [];
  for (let i = 0; i < 0xd0; i++) {
    const o = i * 0x84;
    if (!buf.readUInt32LE(o)) continue;
    const spr = buf[o + 0x64];
    if (spr > 0xef || sp.readInt32LE(spr * 16 + 8) !== vslot) continue;
    const sd = sp.readUInt32LE(spr * 16 + 12);
    if (!sd) continue;
    const f = buf[o + 0x65];
    const fr = R.frame(sd, f);
    out.push({
      slot: i, addr: 0x020004e4 + o, id: buf[o + 0x36], uid: buf[o + 0x37], update: buf.readUInt32LE(o), draw: buf.readUInt32LE(o + 4),
      state: buf[o + 0x0a], hp: buf.readInt16LE(o + 0x34), x: buf.readInt16LE(o + 0x42), y: buf.readInt16LE(o + 0x46),
      hidden: (buf[o + 0x58] & 0x20) !== 0, f, page: fr.page, parts: fr.parts,
    });
  }
  return out;
}

const OBJ_SIZE = [[[8, 8], [16, 16], [32, 32], [64, 64]], [[16, 8], [32, 8], [32, 16], [64, 32]], [[8, 16], [8, 32], [16, 32], [32, 64]]];

/**
 * One frame's check: users = entity state of the logic frame that built this OAM; returns per user whether it was
 * drawn and how many of its drawn parts are garbled.
 */
async function checkFrame(emu, R, users, slot) {
  const oam = await emu.readBytes(0x07000000, 1024);
  const mode = await emu.read(JT_GFX.vramMode, 16);
  const table = JT_GFX.slotTiles[(mode >> 1) & 1];
  const tileOf = (s) => ((mode & 1) ? R.u16(table + s * 2) : ((mode >> 1) & 1 ? 0x80 : 0x40) * s) + ((mode & 4) ? 0x200 : 0);
  // A unit is a 16 x 4 tile block of the 2D OBJ map (32 tiles per row): the page DMA (FUN_0803A8C8) copies its 2 KiB
  // half u as four 0x200-byte rows at a 0x400 stride. VRAM tile v of the slot <-> page tile q = u * 64 + row * 16 + col.
  const base = [tileOf(slot.vslot), tileOf(slot.vslot + 1)];
  const lo = Math.min(...base);
  const hi = Math.max(...base) + 4 * 32;
  const vram = await emu.readBytes(0x06010000 + lo * 32, (hi - lo) * 32);
  const pageTile = (v) => {
    for (let u = 0; u < 2; u++) {
      const d = v - base[u];
      if (d >= 0 && d < 4 * 32 && d % 32 < 16) return u * 64 + Math.floor(d / 32) * 16 + (d % 32);
    }
    return -1;
  };
  const entries = [];
  for (let i = 0; i < 128; i++) {
    const a0 = oam.readUInt16LE(i * 8);
    const a1 = oam.readUInt16LE(i * 8 + 2);
    const a2 = oam.readUInt16LE(i * 8 + 4);
    if ((a0 & 0x300) === 0x200) continue;
    const t = a2 & 0x3ff;
    if (pageTile(t) < 0) continue;
    entries.push({ i, y: a0 & 0xff, x: a1 & 0x1ff, shape: a0 >> 14, size: a1 >> 14, t, used: false });
  }
  // Two Juliuses (or an afterimage and its parent) can overlap, and then one OAM entry fits a part of each: entries go
  // to the users that match the most of their parts first; a user with +0x58 bit 5 set is not drawn (GenericSpriteDraw2).
  const fits = (u, p, q) => q.y === ((u.y + p.y) & 0xff) && (q.x === ((u.x + p.x) & 0x1ff) || q.x === ((u.x - p.x - p.w) & 0x1ff)) && q.shape === p.shape && q.size === p.size;
  const ratio = (u) => (u.hidden || !u.parts.length ? -1 : u.parts.filter((p) => entries.some((q) => fits(u, p, q))).length / u.parts.length);
  const order = users.map((u, k) => [ratio(u), k]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const res = new Array(users.length);
  for (const [r, k] of order) {
    const u = users[k];
    let drawn = 0;
    let garbled = 0;
    for (const p of r < 0 ? [] : u.parts) {
      const e = entries.find((q) => !q.used && fits(u, p, q));
      if (!e) continue;
      e.used = true;
      drawn++;
      const [w, h] = OBJ_SIZE[p.shape]?.[p.size] ?? [p.w, p.h];
      const page = R.pageData(JT_GFX.body, u.page);
      let bad = false;
      for (let ty = 0; ty < h / 8 && !bad; ty++)
        for (let tx = 0; tx < w / 8 && !bad; tx++) {
          const v = e.t + ty * 32 + tx; // 2D mapping: 32 tiles per row
          const q = pageTile(v);
          if (q < 0 || v < lo || v >= hi || !vram.subarray((v - lo) * 32, (v - lo) * 32 + 32).equals(page.subarray(q * 32, q * 32 + 32))) bad = true;
        }
      if (bad) garbled++;
    }
    res[k] = { ...u, drawn, garbled };
  }
  return { res, unmatched: entries.filter((q) => !q.used).length, held: slot.held };
}

/** Gameplay state of both Juliuses and Soma (the A/B trace: must not depend on the multiplexer). */
async function trace(emu, o) {
  const j = await juliuses(emu, o);
  const st = (await emu.status()).aos;
  const e = (x) => (x ? [x.x, x.y, x.state, x.hp] : null);
  return JSON.stringify([e(j.real), j.twins.map(e), st.player.x, st.player.y, st.hp]);
}

/**
 * Runs `frames` frames of a scenario from the current state, checking every frame. `step(n)` gives the keys / bot
 * (a chaseAndHit-like driver supplied by the caller through `drive`).
 */
async function measure(emu, R, o, { frames, drive, shot, shootAt = null, shootGarbled = 0, shotEvery = 0, name }) {
  const stats = { frames: 0, checked: 0, garbledFrames: 0, garbledParts: 0, drawnParts: 0, unmatched: 0, bothOnScreen: 0, bothDrawn: 0, oneHidden: 0, conflictPages: 0, lagFrames: 0, firstLag: null, users: {}, shots: [] };
  const traces = [];
  let prev = null;
  let lastFc = null;
  let n = 0;
  // no screenshot in this run: nothing needs the frames drawn (render off; the emulation is the same, render-selftest.mjs)
  await emu.withRender(shot ? emu.render : 'off', () => drive(async () => {
    n++;
    const slot = await bodySlot(emu);
    const fc = await emu.read(0x02000000, 32);
    // a lag frame: the game did not finish its frame in one display frame (FrameCounter did not move on by 1)
    if (lastFc !== null && fc - lastFc !== 1) {
      stats.lagFrames++;
      stats.firstLag ??= traces.length;
    }
    lastFc = fc;
    if (prev && slot) {
      const c = await checkFrame(emu, R, prev.users, slot);
      stats.checked++;
      stats.unmatched += c.unmatched;
      let g = 0;
      const bodies = c.res.filter((u) => u.id === JT.id);
      for (const u of c.res) {
        const k = u.id === JT.id ? (u.uid === JT.uid ? 'twin' : 'julius') : 'afterimage';
        const s = (stats.users[k] ??= { frames: 0, drawn: 0, garbledParts: 0, drawnParts: 0 });
        s.frames++;
        if (u.drawn) s.drawn++;
        s.drawnParts += u.drawn;
        s.garbledParts += u.garbled;
        stats.drawnParts += u.drawn;
        stats.garbledParts += u.garbled;
        g += u.garbled;
      }
      const on = bodies.filter((u) => !u.hidden && u.x > -64 && u.x < 304 && u.y > -32 && u.y < 224);
      if (on.length === 2) {
        stats.bothOnScreen++;
        if (on[0].page !== on[1].page) stats.conflictPages++;
        const drawn = on.filter((u) => u.drawn > 0).length;
        if (drawn === 2) stats.bothDrawn++;
        else if (drawn === 1) stats.oneHidden++;
      }
      if (g) {
        stats.garbledFrames++;
        if ((stats.garbled ??= []).length < 12)
          stats.garbled.push({ n, held: c.held, fc: `${prev.fc}->${fc}`, users: c.res.map((u) => `${u.id === JT.id ? (u.uid === JT.uid ? 'twin' : 'julius') : 'afterimage'}@${u.x},${u.y} f${u.f} p${u.page} st${u.state} ${u.hidden ? 'hidden ' : ''}drawn ${u.drawn}/${u.parts.length} garbled ${u.garbled}`) });
      }
      const last = stats.shotFrames?.at(-1) ?? -1000;
      const want = shootAt ? shootAt.has(n) : (shootGarbled && g && n - last >= 40 && (stats.shotFrames?.length ?? 0) < shootGarbled) || (shotEvery && n % shotEvery === 0);
      if (shot && want) {
        (stats.shotFrames ??= []).push(n);
        const f = `${name}-${String(n).padStart(5, '0')}${g ? '-G' : ''}.png`;
        await shot(f);
        stats.shots.push(f);
      }
    }
    if (slot) prev = { users: await slotUsers(emu, R, slot.vslot), fc };
    else prev = null;
    traces.push(`${fc}:${await trace(emu, o)}`);
  }, frames));
  stats.frames = n;
  return { stats, traces };
}

/** The bot as a driver: chases `pick`, calls `each` after every frame, keeps `keep` alive. */
function botDriver(emu, o, { pick, keep }) {
  return async (each, frames) => {
    await chaseAndHit(emu, {
      pick,
      maxFrames: frames,
      step: 1,
      done: async (es, st, n) => {
        if (keep) await keep(es, n);
        return false;
      },
      onStep: async () => each(),
    });
  };
}

const MUX = JT_GFX.mux;

/** Twin mode ROM: all scenarios, multiplexer off then on. */
export async function runJuliusGfx(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runJuliusGfx', args: opts }, () => runJuliusGfxLive(opts));
}

async function runJuliusGfxLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-gfx`));
  const o = readJtOptions(rom);
  const meta = readMeta(rom);
  const R = romData(rom);
  const frames = Number(opts.frames ?? 2400);
  const rep = { rom, outDir, mux: (o.flags & 8) !== 0, scenarios: {}, checks: {}, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (f) => {
    await emu.screenshot(f);
    rep.screenshots.push(path.join(outDir, f));
  };
  try {
    await newGameToControl(emu, { reuse: true });
    await gymTo(emu, { target: 'julius', tier: 'late', meta });
    const w = await waitUntil(emu, async (ents, st) => st.bossFight && ents.some((e) => e.id === JT.id && e.uid !== JT.uid && e.onDamaged === o.wrapper) && (await jtRam(emu)).phase === 1, { dir: 'RIGHT', maxFrames: 9000 });
    if (!w.ok) throw new Error('the Julius fight did not start');
    await toughen(emu);
    await emu.saveState(`${name}-gfx-fight.state`);
    const realAddr = (await juliuses(emu, o)).real.addr;
    const holdReal = async (es) => {
      const r = es.find((e) => e.addr === realAddr);
      if (r && r.hp < o.threshold + 200 && r.hp > 0) await emu.write(realAddr + 0x34, 16, o.threshold + 400);
    };
    // baseline: Julius alone (above the threshold: no twin)
    {
      await emu.write(realAddr + 0x34, 16, o.threshold + 400);
      const m = await measure(emu, R, o, { frames: Math.min(frames, 1200), drive: botDriver(emu, o, { pick: (es) => es.find((e) => e.addr === realAddr), keep: holdReal }), shot: null, name: `${name}-baseline` });
      rep.scenarios.baseline = m.stats;
      // Julius himself is never garbled alone; his dash afterimages can be (the game draws them on after his frame moved
      // to another page: a vanilla artifact, reported, not a failure)
      rep.checks.baselineJuliusClean = m.stats.users.julius?.garbledParts === 0 && m.stats.users.julius?.drawn > 0 && !m.stats.users.twin;
      rep.scenarios.baseline.vanillaAfterimageGarbledParts = m.stats.users.afterimage?.garbledParts ?? 0;
    }
    // the twin (2026-10-22: from the fight's start Julius's own Grand Cross is still due below the threshold, so the
    // twin comes once he has cast it and the cross is over; neither Julius casts while both stand)
    await emu.loadState(`${name}-gfx-fight.state`);
    await emu.clearFail();
    const sp = await spawnTwin(emu, o);
    rep.spawn = { spawnedAfter: sp.spawnedAfter, running: sp.running, due: sp.due, realCast: sp.realCast };
    must(await emu.run(4), 'spawn');
    const tw = (await juliuses(emu, o)).twins[0];
    if (!tw) throw new Error('no twin');
    await emu.write(realAddr + 0x34, 16, 3);
    await emu.saveState(`${name}-gfx-twin.state`);
    const twinAddr = tw.addr;
    const keepBoth = async (es, n) => {
      if (n % 20) return;
      const t = es.find((e) => e.addr === twinAddr);
      if (t && t.hp > 0 && t.hp < o.amount) await emu.write(twinAddr + 0x34, 16, o.amount);
    };
    const scenarios = [
      ['fight', frames, { pick: (es) => es.find((e) => e.addr === realAddr), keep: keepBoth }],
      ['twin', Math.round(frames / 2), { pick: (es) => es.find((e) => e.addr === twinAddr), keep: keepBoth }],
    ];
    for (const [sc, n, d] of scenarios) {
      const ab = {};
      let shootAt = null;
      for (const off of [1, 0]) {
        await emu.loadState(`${name}-gfx-twin.state`);
        await emu.clearFail();
        await emu.write(MUX.base + MUX.off, 8, off);
        const tag = `${name}-${sc}-${off ? 'muxoff' : 'muxon'}`;
        const m = await measure(emu, R, o, { frames: n, drive: botDriver(emu, o, d), shot: opts.noShots ? null : shot, shootGarbled: off ? 12 : 0, shootAt: off ? null : shootAt, name: tag });
        if (off) shootAt = new Set(m.stats.shotFrames ?? []);
        const mux = await emu.readBytes(MUX.base, 0x10);
        ab[off ? 'off' : 'on'] = { ...m.stats, mux: { conflicts: mux.readUInt16LE(MUX.conflicts), hidden: mux.readUInt16LE(MUX.hidden), loads: mux.readUInt16LE(MUX.loads), wraps: mux.readUInt16LE(MUX.wraps) } };
        ab[off ? 'offTrace' : 'onTrace'] = m.traces;
        ab[off ? 'offShots' : 'onShots'] = m.stats.shots;
      }
      // off | on pairs of the same frames
      if (!opts.noShots && ab.offShots.length && ab.offShots.length === ab.onShots.length) {
        const pairs = ab.offShots.flatMap((x, i) => [x, ab.onShots[i]]).map((x) => path.join(outDir, x));
        rep[`${sc}Montage`] = montage(path.join(outDir, `${name}-${sc}-off-on-montage.png`), pairs, 4);
      }
      delete ab.offShots;
      delete ab.onShots;
      // the same gameplay: identical traces (game frame + state) up to the first lag frame of either run (a lag frame
      // shifts the bot's inputs against the game frames, after which the runs may part for that reason alone)
      const upto = Math.min(ab.off.firstLag ?? Infinity, ab.on.firstLag ?? Infinity, ab.offTrace.length, ab.onTrace.length);
      const same = upto >= Math.min(300, ab.offTrace.length) && ab.offTrace.slice(0, upto).every((t, i) => t === ab.onTrace[i]);
      const firstDiff = ab.offTrace.findIndex((t, i) => t !== ab.onTrace[i]);
      ab.comparedFrames = upto;
      delete ab.offTrace;
      delete ab.onTrace;
      rep.scenarios[sc] = { ...ab, sameGameplay: same, firstDiff: firstDiff < 0 ? null : firstDiff };
      rep.checks[`${sc}.sameGameplay`] = same;
      rep.checks[`${sc}.noGarbledFrames`] = ab.on.garbledFrames === 0;
      rep.checks[`${sc}.bothShown`] = (ab.on.users.julius?.drawn ?? 0) > 0 && (ab.on.users.twin?.drawn ?? 0) > 0;
    }
    // the twin falls: its death effect (multiplexer off, then on: lag frames compared), then Julius alone, unwrapped
    for (const off of [1, 0]) {
      await emu.loadState(`${name}-gfx-twin.state`);
      await emu.clearFail();
      await emu.write(MUX.base + MUX.off, 8, off);
      await emu.write(twinAddr + 0x34, 16, 3);
      let fell = null;
      const m = await measure(emu, R, o, {
        frames: 1500,
        drive: async (each, n) => {
          await chaseAndHit(emu, {
            pick: (es) => es.find((e) => e.addr === twinAddr) ?? es.find((e) => e.addr === realAddr),
            maxFrames: n,
            step: 1,
            done: async (es, st, k) => {
              if (fell === null && (await jtRam(emu)).phase === 3) fell = k;
              return fell !== null && k > fell + 240;
            },
            onStep: async () => each(),
          });
        },
        shot: opts.noShots || off ? null : shot,
        shotEvery: 60,
        name: `${name}-falls`,
      });
      const j = await juliuses(emu, o);
      const real = await emu.readBytes(realAddr, 8);
      const r = { ...m.stats, twinGoneAfter: fell, realDraw: hex(real.readUInt32LE(4)), ram: await jtRam(emu) };
      if (off) {
        rep.scenarios.fallsOff = { garbledFrames: r.garbledFrames, checked: r.checked, lagFrames: r.lagFrames, twinGoneAfter: fell };
        continue;
      }
      rep.scenarios.falls = r;
      rep.checks['falls.twinRemoved'] = fell !== null && j.twins.length === 0;
      rep.checks['falls.noGarbledFrames'] = m.stats.garbledFrames === 0;
      rep.checks['falls.juliusUnwrapped'] = real.readUInt32LE(4) === JT_GFX.drawSprite;
    }
    const falls = rep.screenshots.filter((f) => /-falls-/.test(f));
    rep.fallsMontage = falls.length ? montage(path.join(outDir, `${name}-falls-montage.png`), falls.slice(0, 24), 6) : null;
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
  const roms = args.dir ? fs.readdirSync(args.dir).filter((f) => /^jt-.*\.gba$/.test(f) && !/refill/.test(f)).map((f) => path.join(args.dir, f)) : [args.rom];
  (async () => {
    const reports = [];
    for (const rom of roms) {
      const r = await runJuliusGfx({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
      reports.push(r);
      const brief = Object.fromEntries(Object.entries(r.scenarios).map(([k, v]) => [k, v.on ? { off: { garbledFrames: v.off.garbledFrames, checked: v.off.checked, bothOnScreen: v.off.bothOnScreen, conflictPages: v.off.conflictPages, lag: v.off.lagFrames }, on: { garbledFrames: v.on.garbledFrames, checked: v.on.checked, bothDrawn: v.on.bothDrawn, oneHidden: v.on.oneHidden, lag: v.on.lagFrames, mux: v.on.mux }, sameGameplay: v.sameGameplay, comparedFrames: v.comparedFrames, firstDiff: v.firstDiff } : { garbledFrames: v.garbledFrames, checked: v.checked, lag: v.lagFrames }]));
      console.log(JSON.stringify({ rom: path.basename(rom), pass: r.pass, checks: r.checks, scenarios: brief, error: r.error, emulator: r.emulator?.result }));
    }
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(reports, null, 1));
    process.exitCode = reports.every((r) => r.pass) ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
