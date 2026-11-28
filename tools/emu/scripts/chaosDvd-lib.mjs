// tools/emu/scripts/chaosDvd-lib.mjs - shared helpers for the Chaos smoke tests of the DiamondSoul mods "Spiral DVD
// Chaos" (chaosDvd) and "Desperation snake" (chaosDesperation) in the window-free emulator (tools/emu).
//   * reading the fight from RAM: phase-2 cores (room slots, update 0x080A6ED5), bone-snake heads (particle slots,
//     update 0x080A5A7D), the two modules' RAM blocks (layout: src/engines/diamond/mods/chaosDvd.ts DVD_RAM,
//     chaosDesperation.ts DESP_RAM);
//   * the gym route to the core room (mailbox gym, target 11 = Chaos core, 11:22) and waiting for the fight state;
//   * a simple "chase and hit" bot that walks Soma under the core and swings (jumping when the core is high);
//   * PNG reading/writing for montages with the core's track drawn on them (the runner writes plain PNGs).
// Nothing here opens a window. Files go to the caller's output directory (keep it outside the project).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { AOS } from '../run.mjs';
import { inControl, waitForControl } from './aos-flow.mjs';

export const CHAOS = Object.freeze({
  coreRoom: 0x08522bdc, // 11:22
  endingRoom: 0x0852362c, // TeleportPlayer target of the core's death state (0x080A4BC6)
  coreUpdate: 0x080a6ed5,
  headUpdate: 0x080a5a7d,
  eyeUpdate: 0x080a4e81,
  chaosId: 0x70,
  gymTarget: 11, // mailbox gym arg0: the Chaos core (src/engines/diamond/mods/gym.ts GYM_TARGET_IDS)
});
export const DVD_RAM = Object.freeze({ base: 0x0203f200, size: 0x20 });
export const DESP_RAM = Object.freeze({ base: 0x0203f220, size: 0x20, staticBlock: 0x0203f400 });
export const GYM_RESULT_ADDR = 0x0203f0f9;
const ROOM_SLOT0 = 0x020012d0;
const PART_SLOT0 = 0x02002a88;
const ENTITY = 0x84;
const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

export function must(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  if (reply.met === false) throw new Error(`${what}: condition not met after ${reply.ran} frames`);
  return reply;
}

/** Phase-2 cores (room slots) and bone-snake heads (particle slots), as the modules see them. */
export async function chaosState(emu) {
  const room = await emu.readBytes(ROOM_SLOT0, 46 * ENTITY);
  const part = await emu.readBytes(PART_SLOT0, 135 * ENTITY);
  const cores = [];
  const heads = [];
  let eyes = 0;
  for (let i = 0; i < 46; i++) {
    const o = i * ENTITY;
    if (room.readUInt32LE(o) !== CHAOS.coreUpdate || room[o + 0x36] !== CHAOS.chaosId) continue;
    cores.push({
      addr: ROOM_SLOT0 + o, slot: 0x1b + i, state: room[o + 0x0a], sub: room[o + 0x0b],
      x: room.readInt32LE(o + 0x40) / 65536, y: room.readInt32LE(o + 0x44) / 65536, hp: room.readInt16LE(o + 0x34),
    });
  }
  for (let i = 0; i < 135; i++) {
    const o = i * ENTITY;
    const u = part.readUInt32LE(o);
    if (u === CHAOS.eyeUpdate) eyes++;
    if (u !== CHAOS.headUpdate) continue;
    heads.push({
      slot: 0x49 + i, state: part[o + 0x0a], sub: part[o + 0x0b], parent: part.readUInt32LE(o + 0x10), heap: part.readUInt32LE(o + 0x24),
      x: Math.round(part.readInt32LE(o + 0x40) / 65536), y: Math.round(part.readInt32LE(o + 0x44) / 65536),
    });
  }
  return { cores, heads, eyes };
}

export async function dvdRam(emu) {
  const b = await emu.readBytes(DVD_RAM.base, DVD_RAM.size);
  const entry = (o) => ({ core: b.readUInt32LE(o), dx: b.readInt8(o + 4), dy: b.readInt8(o + 5), bounces: b.readUInt16LE(o + 6) });
  return { epoch: b[0], flags: b[1], bounces: b.readUInt16LE(2), entries: [entry(4), entry(12)], speed: b.readUInt32LE(0x14), moved: b.readUInt32LE(0x18), cores: b[0x1c] };
}

export const DESP_RESULTS = ['nothing to do', 'spawned', 'no particle slot', 'no room slots', 'no heap block', 'no affine matrices', 'waiting for the gap'];
export async function despRam(emu) {
  const b = await emu.readBytes(DESP_RAM.base, DESP_RAM.size);
  const s = await emu.readBytes(DESP_RAM.staticBlock, 4);
  return {
    epoch: b[0], last: b[1], lastText: DESP_RESULTS[b[1]] ?? String(b[1]), spawns: b[2], armed: b[3], lastFrame: b.readUInt32LE(4),
    heapMax: b.readUInt16LE(8), freeMatrices: b[10], freeParticles: b[11], freeRoomSlots: b[12], heads: b[13], staticUses: b.readUInt16LE(14),
    core: hex(b.readUInt32LE(16)), hp: b.readInt16LE(20), staticUsed: s.readUInt16LE(0), staticSize: s.readUInt16LE(2),
  };
}

/**
 * New-game savestate -> god mode -> gym to the Chaos core (11:22) with the late loadout -> waits until every core is
 * in its fight state (state 1; the intro takes about 260 frames). Returns the first chaosState in the fight.
 */
export async function gymToCore(emu, { state, god = true, tier = 2 } = {}) {
  if (state) {
    await emu.loadState(state);
    await emu.clearFail();
  }
  if (god) {
    const g = await emu.mailbox({ cmd: 'god', arg0: 1, waitFrames: 120 });
    if (!g.consumed) throw new Error('mailbox god not consumed (no gym in this ROM?)');
  }
  const r = await emu.mailbox({ cmd: 'gym', arg0: CHAOS.gymTarget, arg1: tier, waitFrames: 120 });
  const res = await emu.read(GYM_RESULT_ADDR, 8);
  if (!r.consumed || res !== 0) throw new Error(`mailbox gym chaosCore: ${r.consumed ? `result ${res}` : 'not consumed'}`);
  must(await emu.until(AOS.room, 32, '==', CHAOS.coreRoom, 900), 'teleport to 11:22');
  // the core (two with Double Chaos) is created with the room; wait for it, then frame-exactly for its fight state
  let st = await chaosState(emu);
  for (let spent = 0; !st.cores.length && spent < 600; spent += 10) {
    must(await emu.run(10), 'core spawn');
    st = await chaosState(emu);
  }
  if (!st.cores.length) throw new Error('no Chaos core in 11:22');
  for (const c of st.cores) must(await emu.until(c.addr + 0x0a, 8, '==', 1, 1500), 'core intro (state 1)');
  st = await chaosState(emu);
  if (!st.cores.every((c) => c.state === 1)) throw new Error('the core never reached its fight state');
  return st;
}

/**
 * Walks Soma under the first live core and swings (B; jumps first when the core is high) until `done(state)` returns
 * true or maxFrames pass. Returns { hit, frames, swings }. Soma's screen position: player +0x42/+0x46 (feet).
 */
export async function chaseAndHit(emu, { maxFrames = 2400, done } = {}) {
  let frames = 0;
  let swings = 0;
  while (frames < maxFrames) {
    const st = await chaosState(emu);
    if (done && (await done(st))) return { hit: true, frames, swings };
    const core = st.cores.find((c) => c.state === 1 && c.hp > 0);
    if (!core) {
      must(await emu.run(8), 'chase: no core');
      frames += 8;
      continue;
    }
    const s = (await emu.status()).aos;
    if (s.menuState === 6) {
      must(await emu.press('B', 4, 6), 'chase: close pause');
      frames += 10;
      continue;
    }
    const dx = core.x - s.player.x;
    if (!inControl(s)) {
      must(await emu.run(4), 'chase: wait');
      frames += 4;
    } else if (Math.abs(dx) > 20) {
      await emu.keys(dx > 0 ? 'RIGHT' : 'LEFT');
      must(await emu.run(4), 'chase: walk');
      await emu.keys('none');
      frames += 4;
    } else {
      // face the core, then swing (jump first when it is above Soma's reach)
      await emu.keys(dx >= 0 ? 'RIGHT' : 'LEFT');
      must(await emu.run(1), 'chase: face');
      await emu.keys('none');
      if (core.y < s.player.y - 60) {
        must(await emu.press('A', 8, 0), 'chase: jump');
        must(await emu.press('B', 4, 20), 'chase: swing');
        frames += 33;
      } else {
        must(await emu.press('B', 4, 24), 'chase: swing');
        frames += 29;
      }
      swings++;
    }
  }
  return { hit: false, frames, swings };
}

// ------------------------------------------------------------------------------------------------ PNG
export function readPng(file) {
  const b = fs.readFileSync(file);
  let o = 8;
  let w = 0;
  let h = 0;
  let ct = 0;
  const idat = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o);
    const type = b.toString('latin1', o + 4, o + 8);
    const d = b.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      ct = d[9];
    }
    if (type === 'IDAT') idat.push(d);
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = ct === 6 ? 4 : 3;
  const px = Buffer.alloc(w * h * 3);
  let prev = Buffer.alloc(w * bpp);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w * bpp + 1)];
    const line = Buffer.from(raw.subarray(y * (w * bpp + 1) + 1, (y + 1) * (w * bpp + 1)));
    for (let x = 0; x < line.length; x++) {
      const a = x >= bpp ? line[x - bpp] : 0;
      const up = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) {
        const p = a + up - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      line[x] = v & 255;
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) px[(y * w + x) * 3 + k] = line[x * bpp + k];
    prev = line;
  }
  return { w, h, px };
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const x of buf) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
export function writePng(file, img) {
  const { w, h, px } = img;
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const chunk = (t, d) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t, 'latin1'), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(td));
    return Buffer.concat([l, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
export const blankImage = (w, h, rgb = [255, 255, 255]) => {
  const px = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) px.set(rgb, i * 3);
  return { w, h, px };
};
export function setPixel(img, x, y, rgb) {
  x = Math.round(x);
  y = Math.round(y);
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  img.px.set(rgb, (y * img.w + x) * 3);
}
export function drawRect(img, x0, y0, x1, y1, rgb) {
  for (let x = x0; x <= x1; x++) {
    setPixel(img, x, y0, rgb);
    setPixel(img, x, y1, rgb);
  }
  for (let y = y0; y <= y1; y++) {
    setPixel(img, x0, y, rgb);
    setPixel(img, x1, y, rgb);
  }
}
/** Montage of same-size screenshots, `cols` per row, with an optional `draw(img, index, ox, oy)` overlay. */
export function montage(out, files, cols, draw) {
  const imgs = files.map(readPng);
  const W = imgs[0].w;
  const H = imgs[0].h;
  const G = 4;
  const rows = Math.ceil(imgs.length / cols);
  const o = blankImage(cols * (W + G) + G, rows * (H + G) + G);
  imgs.forEach((im, i) => {
    const ox = G + (i % cols) * (W + G);
    const oy = G + Math.floor(i / cols) * (H + G);
    for (let y = 0; y < H; y++) im.px.copy(o.px, ((oy + y) * o.w + ox) * 3, y * W * 3, (y + 1) * W * 3);
    if (draw) draw(o, i, ox, oy);
  });
  writePng(out, o);
  return out;
}
