#!/usr/bin/env node
// tools/emu/scripts/deathPhase2-gfx.mjs - graphics check of "Death phase 2: double" (DiamondSoul mod
// deathPhase2Double) in the window-free emulator (tools/emu): are the two Deaths drawn from the right tiles?
//
// Death's graphics are paged (gfx entry 0x08119498: four 8 KiB pages, a VRAM slot of 2 sub-slots; sub-slot 0 always
// holds page 0, sub-slot 1 swaps pages 1-3; death_phase2.asm header "GRAPHICS"). Every frame: the page sub-slot 1 of
// that slot REALLY holds (all of its VRAM rows compared with the ROM pages, exact), the entities drawn from that slot
// in the logic frame that built this OAM (the VBlank copies them: the entity state sampled one frame earlier), whether
// each one was drawn (its frame's parts matched against the OAM: position, shape, size; either facing), and the swap
// page its frame needs (FUN_0803EEFC: the first part whose page byte +9 is not 0). A DRAWN Death body or dash
// afterimage whose swap page sub-slot 1 does not hold is GARBLED (drawn from another page's tiles).
//
// Each scenario runs from the same savestate twice, with the module's page multiplexer switched off (harness switch
// DPM_OFF = 1: the game's own behaviour, one shared slot) and on; the gameplay trace (positions, states, HP of both
// Deaths and Soma) must be identical in both runs up to the first frame that lagged in one run only (drawing
// only; mechanics untouched).
//   fight      both Deaths in their second form, the bot chases and hits the first (HP topped up)
//   copy       the bot chases and hits the second Death
//   copyFalls  the second Death's HP runs out: his death, then the first alone: his draw callback is set back to
//              GenericSpriteDraw when the second is gone (multiplexer on only)
// Screenshots go to --out: the multiplexer-off run shoots up to 10 garbled frames (at least 30 frames apart, -G), the
// on run the same frames, and a montage pairs them (off | on).
//
//   node tools/emu/scripts/deathPhase2-gfx.mjs --rom <dp-*-double*.gba> [--out <dir>] [--frames 2400] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { DP, census, dpRam, readDpOptions } from './deathPhase2-smoke.mjs';
import { chaseAndHit, enterBossRoom, gymTo, hex, montage, must, parseArgs, readMeta, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';

export const DP_GFX = Object.freeze({
  entry: 0x08119498, // Death's paged graphics (type 2: byte 2 = units per page, byte 3 = resident pages)
  gfxRecords: 0x0200fec4, // 16 records x 20 bytes: +4 VRAM slot (-1 free), +0xC + sub = page held, +0x10 gfx entry
  spriteRecords: 0x02010170, // 16 bytes: +8 VRAM slot, +0xC sprite data
  vramMode: 0x02012fec,
  slotTiles: [0x080e2b04, 0x080e2b24],
  afterimage: 0x08045749,
  drawSprite: 0x0803b9d1,
  /** The multiplexer's RAM (death_phase2.asm DPR_MUX + DPM_*). */
  mux: { base: 0x0203f728, page: 0x04, vslot: 0x05, off: 0x07, conflicts: 0x08, hidden: 0x0a, loads: 0x0c, wraps: 0x0e, both: 0x10 },
});
const MUX = DP_GFX.mux;
const FULL_HP = 2444;

/** ROM reference data: Death's pages and the frames of a sprite (parts, swap page). */
export function romData(romFile) {
  const rom = fs.readFileSync(romFile);
  const u8 = (a) => rom[a - 0x08000000];
  const u16 = (a) => rom.readUInt16LE(a - 0x08000000);
  const u32 = (a) => rom.readUInt32LE(a - 0x08000000);
  const s8 = (a) => (u8(a) << 24) >> 24;
  const unitsPerPage = u8(DP_GFX.entry + 2);
  const resident = u8(DP_GFX.entry + 3);
  const pageBytes = unitsPerPage * 0x800;
  const pages = [];
  for (let i = 0; i < 8; i++) {
    const p = u32(DP_GFX.entry + 4 + 4 * i);
    if (p < 0x08100000 || p >= 0x08800000) break;
    pages.push(rom.subarray(p + 4 - 0x08000000, p + 4 - 0x08000000 + pageBytes));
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
    for (let i = 0; i < np; i++) {
      const a = p + i * 12;
      const sz = u8(a + 8);
      parts.push({ x: s8(a), y: s8(a + 1), w: u8(a + 6), h: u8(a + 7), shape: sz & 3, size: sz >> 4 });
      if (!swap && u8(a + 9)) swap = u8(a + 9);
    }
    const r = { swap, parts };
    cache.set(key, r);
    return r;
  }
  return { rom, u8, u16, u32, frame, pages, unitsPerPage, resident };
}

async function deathSlot(emu) {
  const b = await emu.readBytes(DP_GFX.gfxRecords, 16 * 20);
  for (let i = 0; i < 16; i++) {
    const o = i * 20;
    const vslot = b.readInt32LE(o + 4);
    if (vslot >= 0 && b.readUInt32LE(o + 16) === DP_GFX.entry) return { vslot, held: [b[o + 12], b[o + 13]] };
  }
  return null;
}

/** The page sub-slot 1 really holds in VRAM (exact row compare with every ROM page; -1: none matches). */
async function heldInVram(emu, R, vslot) {
  const mode = await emu.read(DP_GFX.vramMode, 16);
  const table = DP_GFX.slotTiles[(mode >> 1) & 1];
  const tileOf = (s) => (((mode & 1) ? R.u16(table + s * 2) : ((mode >> 1) & 1 ? 0x80 : 0x40) * s) + ((mode & 4) ? 0x200 : 0)) & 0x3ff;
  const rows = [];
  for (let u = 0; u < R.unitsPerPage; u++) {
    const base = tileOf(vslot + R.unitsPerPage + u);
    for (let r = 0; r < 4; r++) rows.push({ off: u * 0x800 + r * 0x200, data: await emu.readBytes(0x06010000 + (base + r * 32) * 32, 0x200) });
  }
  for (let p = 0; p < R.pages.length; p++) if (rows.every((row) => row.data.equals(R.pages[p].subarray(row.off, row.off + 0x200)))) return p;
  return -1;
}

/** Entities drawn from Death's slot: bodies, afterimages, scythe ends, overlays (frame, swap page, parts, callback). */
async function slotUsers(emu, R, vslot) {
  const sp = await emu.readBytes(DP_GFX.spriteRecords, 0xf0 * 16);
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
    const kind = update === DP.update ? (buf[o + 0x37] === DP.uid ? 'copy' : 'first') : update === DP_GFX.afterimage ? 'afterimage' : update === DP.scythe ? 'scythe' : update === DP.overlay ? 'overlay' : 'other';
    out.push({ kind, addr: 0x020004e4 + o, update, draw: buf.readUInt32LE(o + 4), state: buf[o + 0x0a], hp: buf.readInt16LE(o + 0x34), x: buf.readInt16LE(o + 0x42), y: buf.readInt16LE(o + 0x46), hidden: (buf[o + 0x58] & 0x20) !== 0, f, swap: fr.swap, parts: fr.parts });
  }
  return out;
}

/** Which users were drawn (most of their parts found in the OAM; entries go to the best-matching users first). */
async function drawnUsers(emu, users) {
  const oam = await emu.readBytes(0x07000000, 1024);
  const entries = [];
  for (let i = 0; i < 128; i++) {
    const a0 = oam.readUInt16LE(i * 8);
    const a1 = oam.readUInt16LE(i * 8 + 2);
    if ((a0 & 0x300) === 0x200) continue;
    entries.push({ y: a0 & 0xff, x: a1 & 0x1ff, shape: a0 >> 14, size: a1 >> 14, used: false });
  }
  const fits = (u, p, q) => q.y === ((u.y + p.y) & 0xff) && (q.x === ((u.x + p.x) & 0x1ff) || q.x === ((u.x - p.x - p.w) & 0x1ff)) && q.shape === p.shape && q.size === p.size;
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

/** Gameplay state of both Deaths and Soma (the A/B trace: must not depend on the multiplexer). */
async function trace(emu) {
  const c = await census(emu);
  const st = (await emu.status()).aos;
  const e = (x) => (x ? [x.x, x.y, x.state, x.sub, x.hp] : null);
  return JSON.stringify([e(c.orig), c.copies.map(e), c.scythes.length, st.player.x, st.player.y]);
}

async function measure(emu, R, { frames, drive, shot, shootAt = null, shootGarbled = 0, name }) {
  const stats = { frames: 0, checked: 0, garbledFrames: 0, bodyGarbledFrames: 0, afterimageGarbledFrames: 0, bothOnScreen: 0, bothDrawn: 0, oneHidden: 0, conflictFrames: 0, lagFrames: 0, firstLag: null, heldUnknown: 0, users: {}, shots: [], samples: [] };
  const traces = [];
  let prev = null;
  let lastFc = null;
  let n = 0;
  // no screenshot in this run: nothing needs the frames drawn (render off; the emulation is the same, render-selftest.mjs)
  await emu.withRender(shot ? emu.render : 'off', () => drive(async () => {
    n++;
    const slot = await deathSlot(emu);
    const fc = await emu.read(0x02000000, 32);
    if (lastFc !== null && fc - lastFc !== 1) {
      stats.lagFrames++;
      stats.firstLag ??= traces.length;
      (stats.lagAt ??= []).push(traces.length);
    }
    lastFc = fc;
    if (prev && slot) {
      const held = await heldInVram(emu, R, slot.vslot);
      if (held < 0) stats.heldUnknown++;
      const res = await drawnUsers(emu, prev.users);
      stats.checked++;
      let body = 0;
      let after = 0;
      for (const u of res) {
        const s = (stats.users[u.kind] ??= { frames: 0, drawn: 0, garbled: 0 });
        s.frames++;
        if (u.drawn) s.drawn++;
        const bad = u.drawn && u.swap !== 0 && held >= 0 && u.swap !== held;
        if (bad) {
          s.garbled++;
          if (u.kind === 'first' || u.kind === 'copy') body++;
          else if (u.kind === 'afterimage') after++;
        }
      }
      const on = res.filter((u) => (u.kind === 'first' || u.kind === 'copy') && !u.hidden && u.x > -64 && u.x < 304 && u.y > -32 && u.y < 224);
      if (on.length === 2) {
        stats.bothOnScreen++;
        if (on[0].swap && on[1].swap && on[0].swap !== on[1].swap) stats.conflictFrames++;
        const d = on.filter((u) => u.drawn).length;
        if (d === 2) stats.bothDrawn++;
        else if (d === 1) stats.oneHidden++;
      }
      if (body || after) {
        stats.garbledFrames++;
        if (body) stats.bodyGarbledFrames++;
        if (after) stats.afterimageGarbledFrames++;
        if (stats.samples.length < 10) stats.samples.push({ n, held, users: res.filter((u) => u.kind !== 'scythe' && u.kind !== 'overlay').map((u) => `${u.kind}@${u.x},${u.y} f${u.f} swap${u.swap} st${u.state}${u.drawn ? ' drawn' : ''}`) });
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

function botDriver(emu, { pick, keep }) {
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

async function muxRam(emu) {
  const b = await emu.readBytes(MUX.base, 0x12);
  return { page: b[MUX.page], vslot: b[MUX.vslot], off: b[MUX.off], conflicts: b.readUInt16LE(MUX.conflicts), hidden: b.readUInt16LE(MUX.hidden), loads: b.readUInt16LE(MUX.loads), wraps: b.readUInt16LE(MUX.wraps), both: b.readUInt16LE(MUX.both) };
}

export async function runDeathGfx(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runDeathGfx', args: opts }, () => runDeathGfxLive(opts));
}

async function runDeathGfxLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-gfx`));
  const o = readDpOptions(rom);
  if (!o?.double) throw new Error(`${name}: not a Death phase 2 double build`);
  const meta = readMeta(rom);
  const R = romData(rom);
  const frames = Number(opts.frames ?? 2400);
  const rep = { rom, outDir, options: o, entry: { unitsPerPage: R.unitsPerPage, resident: R.resident, pages: R.pages.length }, scenarios: {}, checks: {}, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (f) => {
    await emu.screenshot(f);
    rep.screenshots.push(path.join(outDir, f));
  };
  const p2 = `${name}-gfx-p2.state`;
  try {
    await newGameToControl(emu, { reuse: true });
    const a = await gymTo(emu, { target: 'death', tier: 'mid', meta });
    const dir = await enterBossRoom(emu, a.target);
    const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.update === DP.update && e.state === 1) && st.inputLock === 0, { dir, maxFrames: 6000 });
    if (!w.ok) throw new Error("Death's fight did not start");
    await toughen(emu);
    let c = await census(emu);
    await emu.write(c.robes[0].addr + 0x34, 16, 1);
    const hit = await chaseAndHit(emu, { pick: (es) => es.find((e) => e.update === DP.robe) ?? null, done: async (es) => es.some((e) => e.update === DP.update && e.uid !== DP.uid && e.state === 2), maxFrames: 3000 });
    if (!hit.done) throw new Error('his first-form body did not fall');
    // the transformation (multiplexer on): both transform, then both fight
    const tr = await measure(emu, R, {
      frames: 900,
      drive: async (each, n) => {
        for (let k = 0; k < n; k++) {
          must(await emu.run(1), 'transformation');
          await each();
          const cc = await census(emu);
          if (k > 60 && cc.bodies.length === 2 && cc.bodies.every((b) => b.state >= 3)) break;
        }
      },
      shot: null,
      name: `${name}-transform`,
    });
    c = await census(emu);
    rep.scenarios.transform = { ...tr.stats, bodies: c.bodies.map((b) => [b.uid, b.state, b.hp]), mux: await muxRam(emu) };
    rep.checks['transform.bothSecondForm'] = c.bodies.length === 2 && c.bodies.every((b) => b.state >= 3);
    rep.checks['transform.noGarbledBody'] = tr.stats.bodyGarbledFrames === 0;
    {
      const b = c.bodies.map((x) => x.addr);
      const draws = [];
      for (const addr of b) draws.push((await emu.readBytes(addr, 8)).readUInt32LE(4));
      rep.scenarios.transform.draws = draws.map((d) => hex(d));
      rep.checks['transform.bothWrapped'] = draws.length === 2 && draws.every((d) => d !== DP_GFX.drawSprite && d !== 0);
    }
    await toughen(emu);
    await emu.saveState(p2);
    const first = c.orig.addr;
    const copy = c.copies[0].addr;
    const keep = async (es, n) => {
      if (n % 10) return;
      for (const e of es) if (e.update === DP.update && e.hp > 0 && e.hp < 1200) await emu.write(e.addr + 0x34, 16, FULL_HP);
    };
    const scenarios = [
      ['fight', frames, { pick: (es) => es.find((e) => e.addr === first && e.hp > 0) ?? null, keep }],
      ['copy', Math.round(frames / 2), { pick: (es) => es.find((e) => e.addr === copy && e.hp > 0) ?? null, keep }],
    ];
    for (const [sc, n, d] of scenarios) {
      const ab = {};
      let shootAt = null;
      for (const off of [1, 0]) {
        await emu.loadState(p2);
        await emu.clearFail();
        await toughen(emu);
        await emu.write(MUX.base + MUX.off, 8, off);
        const tag = `${name}-${sc}-${off ? 'muxoff' : 'muxon'}`;
        const m = await measure(emu, R, { frames: n, drive: botDriver(emu, d), shot: opts.noShots ? null : shot, shootGarbled: off ? 10 : 0, shootAt: off ? null : shootAt, name: tag });
        if (off) shootAt = new Set(m.stats.shotFrames ?? []);
        ab[off ? 'off' : 'on'] = { ...m.stats, mux: await muxRam(emu) };
        ab[off ? 'offTrace' : 'onTrace'] = m.traces;
        ab[off ? 'offShots' : 'onShots'] = m.stats.shots;
      }
      if (!opts.noShots && ab.offShots.length && ab.offShots.length === ab.onShots.length) {
        const pairs = ab.offShots.flatMap((x, i) => [x, ab.onShots[i]]).map((x) => path.join(outDir, x));
        rep[`${sc}Montage`] = montage(path.join(outDir, `${name}-${sc}-off-on-montage.png`), pairs, 4);
      }
      delete ab.offShots;
      delete ab.onShots;
      // up to the first frame where only one of the runs lagged (a lag frame shifts the bot's inputs against the game
      // frames; the same lag frame in both runs shifts both alike)
      const lagOff = new Set(ab.off.lagAt ?? []);
      const lagOn = new Set(ab.on.lagAt ?? []);
      const lagDiff = [...lagOff].filter((x) => !lagOn.has(x)).concat([...lagOn].filter((x) => !lagOff.has(x)));
      const upto = Math.min(lagDiff.length ? Math.min(...lagDiff) : Infinity, ab.offTrace.length, ab.onTrace.length);
      // (at least 120 frames compared: a lag frame in one run only - the multiplexer queues a page load in a conflict
      // frame, which can tip a frame that is already at the CPU limit - ends the comparison, not the check)
      const same = upto >= Math.min(120, ab.offTrace.length) && ab.offTrace.slice(0, upto).every((t, i) => t === ab.onTrace[i]);
      const firstDiff = ab.offTrace.findIndex((t, i) => t !== ab.onTrace[i]);
      ab.comparedFrames = upto;
      delete ab.offTrace;
      delete ab.onTrace;
      rep.scenarios[sc] = { ...ab, sameGameplay: same, firstDiff: firstDiff < 0 ? null : firstDiff };
      rep.checks[`${sc}.sameGameplay`] = same;
      rep.checks[`${sc}.noGarbledBody`] = ab.on.bodyGarbledFrames === 0;
      rep.checks[`${sc}.bothShown`] = (ab.on.users.first?.drawn ?? 0) > 0 && (ab.on.users.copy?.drawn ?? 0) > 0;
      // the method sees the bug without the multiplexer (else a 0 above would prove nothing)
      if (sc === 'fight') rep.checks[`${sc}.offShowsGarbling`] = ab.off.bodyGarbledFrames > 0;
    }
    // the second Death falls: the first is unwrapped when the second is gone
    {
      await emu.loadState(p2);
      await emu.clearFail();
      await toughen(emu);
      await emu.write(MUX.base + MUX.off, 8, 0);
      await emu.write(copy + 0x34, 16, 1);
      let gone = null;
      const m = await measure(emu, R, {
        frames: 1500,
        drive: async (each, n) => {
          await chaseAndHit(emu, {
            pick: (es) => es.find((e) => e.addr === copy && e.update === DP.update && e.hp > 0) ?? es.find((e) => e.addr === first),
            maxFrames: n,
            step: 1,
            done: async (es, st, k) => {
              const f = es.find((e) => e.addr === first);
              if (f && f.hp > 0 && f.hp < 1200) await emu.write(first + 0x34, 16, FULL_HP);
              if (gone === null && (await dpRam(emu)).state === 3) gone = k;
              return gone !== null && k > gone + 120;
            },
            onStep: async () => each(),
          });
        },
        shot: null,
        name: `${name}-copyFalls`,
      });
      const ram = await dpRam(emu);
      const fd = (await emu.readBytes(first, 8)).readUInt32LE(4);
      rep.scenarios.copyFalls = { ...m.stats, copyGoneAfter: gone, firstDraw: hex(fd), ram, mux: await muxRam(emu) };
      rep.checks['copyFalls.copyGone'] = gone !== null && ram.state === 3;
      rep.checks['copyFalls.firstUnwrapped'] = fd === DP_GFX.drawSprite;
      rep.checks['copyFalls.noGarbledBody'] = m.stats.bodyGarbledFrames === 0;
    }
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
    const r = await runDeathGfx(args);
    const brief = Object.fromEntries(
      Object.entries(r.scenarios).map(([k, v]) => [
        k,
        v.on
          ? {
              off: { garbledBody: v.off.bodyGarbledFrames, garbledAfterimage: v.off.afterimageGarbledFrames, checked: v.off.checked, bothOnScreen: v.off.bothOnScreen, conflicts: v.off.conflictFrames, lag: v.off.lagFrames },
              on: { garbledBody: v.on.bodyGarbledFrames, garbledAfterimage: v.on.afterimageGarbledFrames, checked: v.on.checked, bothDrawn: v.on.bothDrawn, oneHidden: v.on.oneHidden, users: v.on.users, lag: v.on.lagFrames, mux: v.on.mux },
              sameGameplay: v.sameGameplay,
              comparedFrames: v.comparedFrames,
              firstDiff: v.firstDiff,
            }
          : { garbledBody: v.bodyGarbledFrames, garbledAfterimage: v.afterimageGarbledFrames, checked: v.checked, lag: v.lagFrames, mux: v.mux },
      ]),
    );
    console.log(JSON.stringify({ rom: path.basename(r.rom), pass: r.pass, checks: r.checks, scenarios: brief, error: r.error, emulator: r.emulator?.result }, null, 1));
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
    process.exitCode = r.pass ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
