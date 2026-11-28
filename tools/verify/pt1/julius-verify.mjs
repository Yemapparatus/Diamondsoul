#!/usr/bin/env node
// tools/verify/pt1/julius-verify.mjs - independent check of Second Julius (twin HP at spawn, trigger, graphics) on any
// gym build, including an earlier round's play-tested ROM (the baseline: no page multiplexer).
//
// Garble criterion (the verifier's own, not the module's): Julius's body graphics are paged (bosses.md 8: four 4 KiB
// pages at gfx entry 0x08119520, one 2-unit VRAM slot holds one). Each displayed frame: the page actually in the VRAM
// slot is identified by comparing all 8 rows of the slot with the 4 ROM pages; every OAM entry drawn from the slot's
// tiles is attributed to the Julius bodies / afterimages (state sampled after the previous frame = the logic frame
// that built this OAM) whose sprite rectangle it overlaps; an entry is GARBLED when none of its owners' frames needs the
// page held (frame table: part 0 byte +9). Lag frames are skipped. Conflict frames: both bodies on screen, different
// pages needed; for each, how many of the two were drawn at all.
//   node tools/verify/pt1/julius-verify.mjs --rom <gym build.gba> --meta <sidecar.json> --out <dir> [--frames 2400]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { inControl, newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { chaseAndHit, gymTo, montage, must, parseArgs, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { BOSSFLAGS, FC, GLOBALFLAGS, decodeOam, hex, scratchDir, writeJson } from './pt1-lib.mjs';

const J = { id: 0x6e, uid: 0x3d, body: 0x08119520, gfxRec: 0x0200fec4, sprRec: 0x02010170, vmode: 0x02012fec, ents: 0x020004e4 };
const args = parseArgs(process.argv.slice(2));
const romFile = path.resolve(args.rom);
const name = args.name ?? path.basename(romFile, '.gba');
const out = scratchDir(path.join(args.out, name));
const meta = JSON.parse(fs.readFileSync(args.meta ?? romFile.replace(/\.gba$/i, '.json'), 'utf8'));
const FRAMES = Number(args.frames ?? 2400);
const R = fs.readFileSync(romFile);
const u8 = (a) => R[a - 0x08000000];
const u16 = (a) => R.readUInt16LE(a - 0x08000000);
const u32 = (a) => R.readUInt32LE(a - 0x08000000);
const s8 = (a) => (u8(a) << 24) >> 24;
const pages = [0, 1, 2, 3].map((p) => {
  const ptr = u32(J.body + 4 + p * 4) + 4;
  return R.subarray(ptr - 0x08000000, ptr - 0x08000000 + 0x1000);
});
const frameCache = new Map();
function frameInfo(sd, f) {
  const k = `${sd}:${f}`;
  if (frameCache.has(k)) return frameCache.get(k);
  const n = u16(sd);
  const fr = u32(sd + 4) + (f < n ? f : 0) * 16;
  const np = u8(fr + 5);
  const pp = u32(fr + 12);
  let x0 = 0;
  let x1 = 0;
  let y0 = 0;
  let y1 = 0;
  for (let i = 0; i < np; i++) {
    const a = pp + i * 12;
    const px = s8(a);
    const py = s8(a + 1);
    const w = u8(a + 6);
    const h = u8(a + 7);
    const r = Math.max(Math.abs(px), Math.abs(px + w));
    x1 = Math.max(x1, r);
    x0 = Math.min(x0, -r);
    y0 = Math.min(y0, py);
    y1 = Math.max(y1, py + h);
  }
  const v = { page: np ? u8(pp + 9) : -1, x0, x1, y0, y1, parts: np };
  frameCache.set(k, v);
  return v;
}

const rep = { rom: name, source: romFile, header: meta.header ?? null, res: {}, shots: [] };
const emu = await AosEmu.start({ rom: romFile, outDir: out });
rep.crc = emu.ready.crc32;
const shot = async (f) => {
  await emu.screenshot(f);
  rep.shots.push(path.join(out, f));
};

async function slotInfo() {
  const g = await emu.readBytes(J.gfxRec, 16 * 20);
  let vslot = -1;
  for (let i = 0; i < 16; i++) if (g.readInt32LE(i * 20 + 4) >= 0 && g.readUInt32LE(i * 20 + 16) === J.body) vslot = g.readInt32LE(i * 20 + 4);
  if (vslot < 0) return null;
  const mode = await emu.read(J.vmode, 16);
  const table = mode & 2 ? 0x080e2b24 : 0x080e2b04;
  const tileOf = (s) => ((mode & 1 ? u16(table + s * 2) : (mode & 2 ? 0x80 : 0x40) * s) + (mode & 4 ? 0x200 : 0)) & 0x3ff;
  return { vslot, base: [tileOf(vslot), tileOf(vslot + 1)] };
}

/** Julius-family entities: whose sprite record draws from the body slot. */
async function family(vslot) {
  const sp = await emu.readBytes(J.sprRec, 0xf0 * 16);
  const b = await emu.readBytes(J.ents, 0xd0 * 0x84);
  const out = [];
  for (let i = 0; i < 0xd0; i++) {
    const o = i * 0x84;
    if (!b.readUInt32LE(o)) continue;
    const spr = b[o + 0x64];
    if (spr > 0xef || sp.readInt32LE(spr * 16 + 8) !== vslot) continue;
    const sd = sp.readUInt32LE(spr * 16 + 12);
    if (!sd || sd < 0x08000000 || sd >= 0x09000000) continue;
    const fi = frameInfo(sd, b[o + 0x65]);
    out.push({ slot: i, addr: J.ents + o, id: b[o + 0x36], uid: b[o + 0x37], hp: b.readInt16LE(o + 0x34), state: b[o + 0x0a], x: b.readInt16LE(o + 0x42), y: b.readInt16LE(o + 0x46), hidden: (b[o + 0x58] & 0x20) !== 0, ...fi });
  }
  return out;
}

/** The page held in the slot (exact match of all 8 rows) and the slot's OAM entries. */
async function display(si) {
  const rows = [];
  for (let h = 0; h < 2; h++) for (let r = 0; r < 4; r++) rows.push({ h, r, t: si.base[h] + r * 32 });
  let held = -1;
  const vr = [];
  for (const row of rows) vr.push(await emu.readBytes(0x06010000 + row.t * 32, 0x200));
  for (let p = 0; p < 4 && held < 0; p++) if (rows.every((row, k) => vr[k].equals(pages[p].subarray(row.h * 0x800 + row.r * 0x200, row.h * 0x800 + row.r * 0x200 + 0x200)))) held = p;
  const inSlot = (t) => rows.some((row) => t >= row.t && t < row.t + 16);
  const es = decodeOam(await emu.readBytes(0x07000000, 1024)).filter((e) => !e.disabled && inSlot(e.tile));
  return { held, es };
}

const sx = (x) => (x >= 256 ? x - 512 : x);
const sy = (y) => (y >= 160 ? y - 256 : y);
const overlaps = (u, e) => {
  const ex0 = sx(e.x);
  const ey0 = sy(e.y);
  return ex0 < u.x + u.x1 + 8 && ex0 + e.bw > u.x + u.x0 - 8 && ey0 < u.y + u.y1 + 8 && ey0 + e.bh > u.y + u.y0 - 8;
};

/** Runs `frames` frames with a driver; measures garbles per displayed frame. */
async function measure(label, frames, { pick, keep, shotEvery = 300, shotGarbled = 8 }) {
  const st = { frames: 0, checked: 0, lag: 0, slotFrames: 0, garbledFrames: 0, garbledEntries: 0, entries: 0, unattributed: 0, heldUnknown: 0, conflict: 0, conflictDrawn: [0, 0, 0], bothOn: 0, bodyOnNotDrawn: { julius: 0, twin: 0 }, bodyOn: { julius: 0, twin: 0 }, samples: [] };
  let prev = null;
  let lastFc = await emu.read(FC, 32);
  let shotsG = 0;
  let lastShot = -100;
  await chaseAndHit(emu, {
    pick,
    maxFrames: frames,
    step: 1,
    done: async (es, s, n) => {
      if (keep) await keep(es, n);
      return false;
    },
    onStep: async (es, s, n) => {
      st.frames++;
      const fc = await emu.read(FC, 32);
      const lag = ((fc - lastFc) >>> 0) !== 1;
      lastFc = fc;
      if (lag) st.lag++;
      const si = await slotInfo();
      if (si && prev && !lag && !prev.lag) {
        st.checked++;
        const d = await display(si);
        if (d.held < 0) st.heldUnknown++;
        const users = prev.users;
        let g = 0;
        const drawnBy = new Set();
        for (const e of d.es) {
          st.entries++;
          const owners = users.filter((u) => !u.hidden && overlaps(u, e));
          if (!owners.length) {
            st.unattributed++;
            continue;
          }
          if (d.held >= 0 && !owners.some((u) => u.page === d.held)) {
            g++;
          } else for (const u of owners.filter((u) => u.page === d.held)) drawnBy.add(u.addr);
        }
        if (d.es.length) st.slotFrames++;
        if (g) {
          st.garbledFrames++;
          st.garbledEntries += g;
          if (shotsG < shotGarbled && n - lastShot >= 30) {
            shotsG++;
            lastShot = n;
            await shot(`${label}-G-${String(n).padStart(5, '0')}.png`);
            st.samples.push({ n, held: d.held, users: users.map((u) => `${u.id === J.id ? (u.uid === J.uid ? 'twin' : 'julius') : 'after'}@${u.x},${u.y} p${u.page}${u.hidden ? ' hidden' : ''}`) });
          }
        }
        const bodies = users.filter((u) => u.id === J.id && !u.hidden && u.x > -40 && u.x < 280 && u.y > -40 && u.y < 200);
        for (const b of bodies) {
          const k = b.uid === J.uid ? 'twin' : 'julius';
          st.bodyOn[k]++;
          if (!drawnBy.has(b.addr)) st.bodyOnNotDrawn[k]++;
        }
        if (bodies.length === 2) {
          st.bothOn++;
          if (bodies[0].page !== bodies[1].page) {
            st.conflict++;
            st.conflictDrawn[bodies.filter((b) => drawnBy.has(b.addr)).length]++;
          }
        }
      }
      prev = { users: si ? await family(si.vslot) : [], lag };
      if (shotEvery && n % shotEvery === 0) await shot(`${label}-${String(n).padStart(5, '0')}.png`);
    },
  });
  await emu.keys('none');
  return st;
}

const bodiesOf = async () => {
  const b = await emu.readBytes(0x020012d0, 46 * 0x84);
  const out = [];
  for (let i = 0; i < 46; i++) {
    const o = i * 0x84;
    if (b.readUInt32LE(o) && b[o + 0x36] === J.id) out.push({ addr: 0x020012d0 + o, uid: b[o + 0x37], hp: b.readInt16LE(o + 0x34), state: b[o + 0x0a], update: b.readUInt32LE(o), x: b.readInt16LE(o + 0x42) });
  }
  return { real: out.find((e) => e.uid !== J.uid) ?? null, twin: out.find((e) => e.uid === J.uid) ?? null, all: out };
};

try {
  await newGameToControl(emu);
  await gymTo(emu, { target: 'julius', tier: 'late', meta });
  const w = await waitUntil(emu, async (es, s) => s.bossFight && es.some((e) => e.id === J.id && e.state !== 1 && e.hp > 0) && s.inputLock === 0, { dir: 'RIGHT', maxFrames: 9000 });
  if (!w.ok) throw new Error('Julius fight did not start');
  await toughen(emu);
  must(await emu.run(30), 'settle');
  await emu.saveState('fight.state');
  const real0 = (await bodiesOf()).real;
  rep.res.realHpAtStart = real0.hp;
  // trigger: 501 -> no twin in 240 frames; 500 -> twin
  await emu.write(real0.addr + 0x34, 16, 501);
  for (let i = 0; i < 24; i++) {
    must(await emu.run(10), 't501');
    const b = await bodiesOf();
    if (b.real.hp !== 501) await emu.write(real0.addr + 0x34, 16, 501);
  }
  const at501 = await bodiesOf();
  await emu.write(real0.addr + 0x34, 16, 500);
  let spawn = null;
  for (let i = 0; i < 240 && !spawn; i++) {
    must(await emu.run(1), 't500');
    const b = await bodiesOf();
    if (b.twin) spawn = { frame: i + 1, twinHp: b.twin.hp, twinState: b.twin.state, realHp: b.real?.hp, twinX: b.twin.x, realX: b.real?.x };
  }
  rep.res.trigger = { twinAt501: !!at501.twin, spawn };
  await emu.saveState('twin.state');
  await shot('twin-spawn.png');
  const realAddr = real0.addr;

  // A: Julius alone (method sanity: his own parts must not be garbled)
  await emu.loadState('fight.state');
  await toughen(emu);
  rep.res.alone = await measure('alone', 900, {
    pick: (es) => es.find((e) => e.addr === realAddr) ?? null,
    keep: async (es) => {
      const r = es.find((e) => e.addr === realAddr);
      if (r && r.hp < 800) await emu.write(realAddr + 0x34, 16, 1200);
    },
    shotEvery: 0,
  });
  // B: both fight, the bot hits Julius
  await emu.loadState('twin.state');
  await toughen(emu);
  const keepBoth = async (es) => {
    for (const e of es) {
      if (e.id !== J.id || e.hp <= 0) continue;
      if (e.uid === J.uid && e.hp < 200) await emu.write(e.addr + 0x34, 16, 500);
      if (e.uid !== J.uid && e.hp < 100) await emu.write(e.addr + 0x34, 16, 400);
    }
  };
  rep.res.fight = await measure('fight', FRAMES, { pick: (es) => es.find((e) => e.addr === realAddr) ?? null, keep: keepBoth });
  // C: the bot hits the twin
  await emu.loadState('twin.state');
  await toughen(emu);
  rep.res.twin = await measure('twinhit', Math.floor(FRAMES / 2), { pick: (es) => es.find((e) => e.id === J.id && e.uid === J.uid) ?? null, keep: keepBoth, shotEvery: 400 });
  // D: the twin falls, then the real Julius is defeated
  await emu.loadState('twin.state');
  await toughen(emu);
  const tw = (await bodiesOf()).twin;
  if (tw) await emu.write(tw.addr + 0x34, 16, 1);
  rep.res.falls = await measure('falls', 900, {
    pick: (es) => es.find((e) => e.id === J.id && e.uid === J.uid && e.hp > 0) ?? es.find((e) => e.addr === realAddr) ?? null,
    keep: async (es) => {
      const r = es.find((e) => e.addr === realAddr);
      if (r && r.hp < 100) await emu.write(realAddr + 0x34, 16, 400);
    },
    shotEvery: 300,
  });
  const after = await bodiesOf();
  rep.res.afterTwinFalls = { bodies: after.all.map((b) => ({ uid: b.uid, hp: b.hp, state: b.state, update: hex(b.update) })), fight: ((await emu.read(GLOBALFLAGS, 32)) & 2) !== 0 };
  // defeat the real one
  await emu.write(realAddr + 0x34, 16, 1);
  const k = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === realAddr && e.hp > 0) ?? null,
    done: async () => ((await emu.read(BOSSFLAGS, 16)) >> 2) & 1,
    maxFrames: 4000,
  });
  rep.res.defeat = { done: k.done, frames: k.frames, flag: ((await emu.read(BOSSFLAGS, 16)) >> 2) & 1, fight: ((await emu.read(GLOBALFLAGS, 32)) & 2) !== 0, control: inControl(emu.lastStatus.aos) };
  await shot('defeat.png');
} catch (e) {
  rep.error = e.stack || String(e);
} finally {
  const report = await emu.close().catch(() => null);
  rep.watchdog = report?.result ?? null;
  const shots = rep.shots.filter((f) => fs.existsSync(f));
  if (shots.length) montage(path.join(out, `${name}-montage.png`), shots.slice(0, 36), 6);
  writeJson(path.join(out, `${name}.json`), rep);
  const brief = {};
  for (const [k, v] of Object.entries(rep.res)) brief[k] = v && v.samples ? { ...v, samples: v.samples.slice(0, 3) } : v;
  console.log(JSON.stringify(brief).slice(0, 6000));
  if (rep.error) console.log('ERROR', rep.error);
  console.log('watchdog', rep.watchdog);
}
