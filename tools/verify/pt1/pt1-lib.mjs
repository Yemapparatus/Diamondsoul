// tools/verify/pt1/pt1-lib.mjs - independent verifier helpers (play-test round 1, behaviour verifier).
// Measurement code written for the verifier: its own OAM scanline model, lag counter, reward census, entity reader.
// Only the generic emulator driver (tools/emu/run.mjs) and the generic routing helpers (gym mailbox, door walk, bot)
// are reused from tools/emu/scripts. ROM-derived files go to the caller's scratch directory, never into the project.
import fs from 'node:fs';
import path from 'node:path';

export const ROOM0 = 0x020012d0;
export const PART0 = 0x02002a88;
export const ESZ = 0x84;
export const NROOM = 46;
export const NPART = 135;
export const FC = 0x02000000; // game frame counter (u32): +1 per finished game frame
export const BOSSFLAGS = 0x0200037e;
export const GLOBALFLAGS = 0x0200042c;
export const CURBOSS = 0x02013220;
export const AFFINE = 0x03001a0c;
export const PAL_LIST = 0x020003e0;
export const PAL_ROWS = 0x020003f0;
export const REWARD = { orb: 0x080d6b0d, soul: 0x080446d5 };
export const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');
export const popcount = (v) => {
  let n = 0;
  for (let x = v >>> 0; x; x &= x - 1) n++;
  return n;
};

export function scratchDir(dir) {
  const out = path.resolve(dir);
  if (!/scratchpad[\\/]+pt1-verify-emu/i.test(out)) throw new Error(`refusing: ${out} is not under scratchpad/pt1-verify-emu`);
  fs.mkdirSync(out, { recursive: true });
  return out;
}

export function ent(buf, o, base, slot) {
  return {
    addr: base + o,
    slot,
    update: buf.readUInt32LE(o),
    state: buf[o + 0x0a],
    sub: buf[o + 0x0b],
    t0d: buf[o + 0x0d],
    p14: buf[o + 0x14],
    p15: buf[o + 0x15],
    hp: buf.readInt16LE(o + 0x34),
    id: buf[o + 0x36],
    uid: buf[o + 0x37],
    x: buf.readInt16LE(o + 0x42),
    y: buf.readInt16LE(o + 0x46),
    spr: buf[o + 0x64],
    frame: buf[o + 0x65],
    hidden: (buf[o + 0x58] & 0x20) !== 0,
  };
}

/** Every live room-slot entity (slots 0x1B..0x48). */
export async function room(emu) {
  const b = await emu.readBytes(ROOM0, NROOM * ESZ);
  const out = [];
  for (let i = 0; i < NROOM; i++) if (b.readUInt32LE(i * ESZ)) out.push(ent(b, i * ESZ, ROOM0, 0x1b + i));
  return out;
}

/** Every live particle-slot entity. */
export async function particles(emu) {
  const b = await emu.readBytes(PART0, NPART * ESZ);
  const out = [];
  for (let i = 0; i < NPART; i++) if (b.readUInt32LE(i * ESZ)) out.push(ent(b, i * ESZ, PART0, 0x49 + i));
  return out;
}

/**
 * Counts reward entities appearing (a particle slot whose update becomes the orb / soul update). Call scan() every
 * frame (or every few frames: an orb or soul lives for many seconds).
 */
export function rewardWatch(emu) {
  const prev = new Map();
  const seen = { orb: 0, soul: 0, events: [] };
  return {
    seen,
    async scan(tag = '') {
      const b = await emu.readBytes(PART0, NPART * ESZ);
      const fc = await emu.read(FC, 32);
      for (let i = 0; i < NPART; i++) {
        const u = b.readUInt32LE(i * ESZ);
        const was = prev.get(i);
        for (const [k, v] of Object.entries(REWARD)) {
          if (u === v && was !== v) {
            seen[k]++;
            seen.events.push({ kind: k, slot: i, fc, tag });
          }
        }
        prev.set(i, u);
      }
    },
  };
}

/** Lag counter: frames where the game frame counter did not advance by exactly 1 since the previous call. */
export function lagMeter() {
  let last = null;
  const r = { frames: 0, lag: 0, gameFrames: 0 };
  return {
    r,
    tick(fc) {
      if (last !== null) {
        r.frames++;
        const d = (fc - last) >>> 0;
        r.gameFrames += d;
        if (d !== 1) r.lag++;
      }
      last = fc;
    },
  };
}

// ------------------------------------------------------------------------------------------------ OAM model
const SIZES = [
  [[8, 8], [16, 16], [32, 32], [64, 64]],
  [[16, 8], [32, 8], [32, 16], [64, 32]],
  [[8, 16], [8, 32], [16, 32], [32, 64]],
];

/** Decodes the 128 OAM entries (hardware OAM at 0x07000000). */
export function decodeOam(oam) {
  const out = [];
  for (let i = 0; i < 128; i++) {
    const a0 = oam.readUInt16LE(i * 8);
    const a1 = oam.readUInt16LE(i * 8 + 2);
    const a2 = oam.readUInt16LE(i * 8 + 4);
    const affine = (a0 & 0x100) !== 0;
    const dbl = affine && (a0 & 0x200) !== 0;
    const disabled = !affine && (a0 & 0x200) !== 0;
    const shape = a0 >> 14;
    const size = a1 >> 14;
    const [w, h] = SIZES[shape]?.[size] ?? [8, 8];
    out.push({ i, a0, a1, a2, affine, dbl, disabled, w, h, bw: dbl ? 2 * w : w, bh: dbl ? 2 * h : h, x: a1 & 0x1ff, y: a0 & 0xff, pal: a2 >> 12, tile: a2 & 0x3ff, mode: (a0 >> 10) & 3, matrix: affine ? (a1 >> 9) & 31 : -1 });
  }
  return out;
}

/**
 * Scanline budget model (the verifier's own implementation of GBATEK's rule as mGBA 0.10.5 applies it): per line,
 * entries in OAM order; a sprite wholly left / right of the view (x >= 240 and x + width <= 512) costs nothing; a
 * normal sprite costs its width, an affine one 10 + 2 x its (bounding) width; a sprite is drawn while the cycles spent
 * before it are below the budget (it is charged after it is drawn). Returns per entry the number of in-view lines it
 * lost, and the worst line's cost.
 */
export function oamLines(entries, budget = 1210) {
  const lost = new Array(128).fill(0);
  const lines = new Array(128).fill(0);
  let worst = 0;
  for (let line = 0; line < 160; line++) {
    let used = 0;
    for (const e of entries) {
      if (e.disabled) continue;
      const dy = (line - e.y) & 0xff;
      if (dy >= e.bh) continue;
      const offView = e.x >= 240 && e.x + e.bw <= 512;
      if (offView) continue;
      lines[e.i]++;
      if (used >= budget) {
        lost[e.i]++;
        continue;
      }
      used += e.affine ? 10 + 2 * e.bw : e.bw;
    }
    if (used > worst) worst = used;
  }
  return { lost, lines, worst };
}

/** One OAM sample: which palettes lost lines (and how many entries / lines). */
export async function oamSample(emu, budget = 1210) {
  const oam = await emu.readBytes(0x07000000, 1024);
  const es = decodeOam(oam);
  const m = oamLines(es, budget);
  const byPal = {};
  for (const e of es) {
    if (e.disabled || !m.lines[e.i]) continue;
    const p = (byPal[e.pal] ??= { entries: 0, lostEntries: 0, lostLines: 0 });
    p.entries++;
    if (m.lost[e.i]) {
      p.lostEntries++;
      p.lostLines += m.lost[e.i];
    }
  }
  return { byPal, worst: m.worst, entries: es.filter((e) => !e.disabled && m.lines[e.i]).length, es, lost: m.lost };
}

export async function palettes(emu) {
  const p = await emu.readBytes(PAL_LIST, 16);
  const r = await emu.readBytes(PAL_ROWS, 4);
  return [0, 1, 2, 3].map((i) => (p.readUInt32LE(i * 4) ? `${hex(p.readUInt32LE(i * 4))}/${r[i]}` : '-'));
}

export function writeJson(file, obj) {
  fs.writeFileSync(file, JSON.stringify(obj, (k, v) => (typeof v === 'bigint' ? Number(v) : v), 1));
}

export function stat(arr) {
  if (!arr.length) return { n: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return { n: s.length, mean: +(sum / s.length).toFixed(3), min: s[0], max: s[s.length - 1], median: s[Math.floor(s.length / 2)] };
}
