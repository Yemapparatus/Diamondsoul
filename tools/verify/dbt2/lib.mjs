// tools/verify/dbt2/lib.mjs - verifier (mechanics parity & stability) of "Double Balore (both at once)" phase 2 at the
// game's rate. INDEPENDENT of the module's own RAM counters (DBTR_SPAWN* / DBTR_NOSLOT): scratch ROMs only.
//
// Call-site instrumentation (scratch copies of test ROMs; never in src/):
//   the BL at each of Balore's eight spawn / allocation call sites is redirected to one 16-byte r12 trampoline in the
//   French string block (0x08107400, checked equal to the clean ROM first), which jumps to a wrapper in the unused
//   DiamondSoul reserve (0x087CE000, checked zero). The wrapper finds the site from lr, calls the BL's ORIGINAL target
//   (whatever the ROM had there: the vanilla function in a gym-only ROM, the mod's trampoline in a mod ROM) with the
//   caller's r0-r7 restored, and counts per BODY: attempts, failures (null slot / negative affine index) and results in
//   a particle slot. So it sees exactly what Balore's own code receives, whatever the mod does in between.
//     k0 0x080B587C flare A   GetRoomEntitySlot   body r4
//     k1 0x080B589E flare B   GetRoomEntitySlot   body r4
//     k2 0x080B58FE eye beam  GetRoomEntitySlot   body r4
//     k3 0x080B552C flame     GetRoomEntitySlot   body r6 (the beam's body)
//     k4 0x080B5344 ember     Particle_Create     body [r5 + 0x18] (r5 = the flame)
//     k5 0x080B53A6 ember     Particle_Create     body [r5 + 0x18]
//     k6 0x080B50E2 flare     affine matrix       body r6   (negative = the flare deletes itself)
//     k7 0x080B5448 eye beam  affine matrix       body r6   (negative = the beam deletes itself: no flames)
//   Counters: EWRAM 0x0203D800 (no game literal points into 0x02030000-0x0203FFFF; the DiamondSoul RAM is 0x0203F000+).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ARMIPS } from '../../tool-paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..', '..', '..');
export { ARMIPS };
export const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

export const CODE = 0x087ce000;
export const TRAMP = 0x08107400;
export const CNT = 0x0203d800;
export const RECSZ = 0x40;
export const NREC = 6;
export const SITES = Object.freeze([
  { k: 0, name: 'flareA', at: 0x080b587c, body: 'r4', fail: 'zero', vanilla: 0x0806dff8 },
  { k: 1, name: 'flareB', at: 0x080b589e, body: 'r4', fail: 'zero', vanilla: 0x0806dff8 },
  { k: 2, name: 'beam', at: 0x080b58fe, body: 'r4', fail: 'zero', vanilla: 0x0806dff8 },
  { k: 3, name: 'flame', at: 0x080b552c, body: 'r6', fail: 'zero', vanilla: 0x0806dff8 },
  { k: 4, name: 'emberBurn', at: 0x080b5344, body: 'r5+18', fail: 'zero', vanilla: 0x08045cec },
  { k: 5, name: 'emberDie', at: 0x080b53a6, body: 'r5+18', fail: 'zero', vanilla: 0x08045cec },
  { k: 6, name: 'flareAffine', at: 0x080b50e2, body: 'r6', fail: 'neg16', vanilla: 0x0803e654 },
  { k: 7, name: 'beamAffine', at: 0x080b5448, body: 'r6', fail: 'neg16', vanilla: 0x0803e654 },
]);
/** The mod's trampolines a site may point at instead (layout.json). */
export const MOD_TRAMPS = Object.freeze({ 0x08107598: 'baloreSlot', 0x08107568: 'baloreEmber' });

export const ENTITY = 0x84;
export const SLOT0 = 0x020004e4; // entity slot 0 (the player)
export const ROOM0 = 0x020012d0; // slot 0x1B
export const PART0 = 0x02002a88; // slot 0x49
export const NROOM = 46;
export const NPART = 135;
export const U = Object.freeze({
  body: 0x080b5dc1,
  pupil: 0x080b41e1,
  half: 0x080b4371,
  part3: 0x080b44c5,
  hand: 0x080b4c7d,
  arm: 0x080b4a29,
  flare: 0x080b5095,
  beam: 0x080b53f9,
  flame: 0x080b5225,
  particle: 0x08045c9d,
  cutscene: 0x080b6881,
  orb: 0x080d6b0d,
  soul: 0x080446d5,
});
export const ROLE = Object.freeze(Object.fromEntries(Object.entries(U).map(([k, v]) => [v, k])));
export const DBT_RAM = 0x0203f380;
export const GAME = Object.freeze({
  frame: 0x02000000,
  playerHp: 0x0201327a,
  playerMaxHp: 0x0201327e,
  invuln: 0x02000502, // player +0x1E
  bossFlags: 0x0200037e,
  globalFlags: 0x0200042c,
  palPtr: 0x020003e0,
  palRow: 0x020003f0,
  objPal: 0x02011ddc,
  affine: 0x03001a0c,
  camX: 0x0200a09a,
  gymGod: 0x0203f084,
  dispcnt: 0x03002cb0,
});

const thumbBl = (from, to) => {
  const off = to - (from + 4);
  if (off < -0x400000 || off >= 0x400000) throw new Error(`BL out of range ${hex(from)} -> ${hex(to)}`);
  const b = Buffer.alloc(4);
  b.writeUInt16LE(0xf000 | ((off >> 12) & 0x7ff), 0);
  b.writeUInt16LE(0xf800 | ((off >> 1) & 0x7ff), 2);
  return b;
};
export function decodeBl(rom, at) {
  const o = at - 0x08000000;
  const h1 = rom.readUInt16LE(o);
  const h2 = rom.readUInt16LE(o + 2);
  if ((h1 & 0xf800) !== 0xf000 || (h2 & 0xf800) !== 0xf800) return null;
  let hi = h1 & 0x7ff;
  if (hi & 0x400) hi -= 0x800;
  return (at + 4 + (hi << 12) + ((h2 & 0x7ff) << 1)) >>> 0;
}

function asmText(targets) {
  const tab = SITES.map((s) => `  .word 0x${(s.at + 5).toString(16)}, 0x${(targets[s.k] | 1).toString(16)}`).join('\n');
  return `; dbt2 verifier call-site instrumentation (tools/verify/dbt2/lib.mjs; scratch ROMs only, never shipped)
.gba
.thumb
.create OUT, 0x${CODE.toString(16)}
CNT   equ 0x${CNT.toString(16)}
REC0  equ CNT + 0x20
RECSZ equ 0x${RECSZ.toString(16)}
NREC  equ ${NREC}
NSITE equ ${SITES.length}
; CNT +0 magic (JS), +4 calls, +8 unknown sites, +0x0C body records overflowed, +0x10 flags (bit0 = counting on)
; record: +0 body, +4 u16 att[8], +0x14 u16 fail[8], +0x24 u16 inParticleSlot[8]

; entered from the trampoline: r12 = wrap, lr = site + 4 | 1, r0-r3 arguments, r4-r7 the caller's
wrap:
  push {r0-r3}
  push {r4-r7, lr}
  sub  sp, 8                            ; [0] target, [4] k, [8] r4 [12] r5 [16] r6 [20] r7 [24] lr [28] r0 [32] r1 [36] r2 [40] r3
  ldr  r0, [sp, 24]
  ldr  r1, =sitetab
  mov  r2, 0
@@find:
  ldr  r3, [r1]
  cmp  r3, r0
  beq  @@found
  add  r1, 8
  add  r2, 1
  cmp  r2, NSITE
  bne  @@find
  ldr  r1, =CNT
  ldr  r0, [r1, 8]
  add  r0, 1
  str  r0, [r1, 8]
@@hang:
  b    @@hang                           ; an unknown caller: hang (the runner's watchdog reports it)
@@found:
  ldr  r3, [r1, 4]
  str  r3, [sp, 0]
  str  r2, [sp, 4]
  mov  r12, r3
  ldr  r4, [sp, 8]
  ldr  r5, [sp, 12]
  ldr  r6, [sp, 16]
  ldr  r7, [sp, 20]
  ldr  r0, [sp, 28]
  ldr  r1, [sp, 32]
  ldr  r2, [sp, 36]
  ldr  r3, [sp, 40]
  bl   @@call
  str  r0, [sp, 28]                     ; the result
  ldr  r2, [sp, 4]
  cmp  r2, 3
  bcc  @@r4
  beq  @@r6
  cmp  r2, 6
  bcs  @@r6
  ldr  r1, [sp, 12]                     ; embers: r5 = the flame -> its body
  ldr  r1, [r1, 0x18]
  b    @@have
@@r4:
  ldr  r1, [sp, 8]
  b    @@have
@@r6:
  ldr  r1, [sp, 16]
@@have:
  ldr  r3, =CNT
  ldr  r3, [r3, 0x10]
  lsl  r3, r3, 31
  bpl  @@skip
  bl   record
@@skip:
  ldr  r0, [sp, 28]
  add  sp, 8
  pop  {r4-r7}
  pop  {r1}
  add  sp, 16
  bx   r1
@@call:
  bx   r12

; r0 = result, r1 = body, r2 = k
record:
  push {r4-r7, lr}
  mov  r7, r0
  mov  r6, r2
  ldr  r4, =REC0
  mov  r5, 0
@@look:
  ldr  r3, [r4]
  cmp  r3, r1
  beq  @@rec
  cmp  r3, 0
  beq  @@claim
  add  r4, RECSZ
  add  r5, 1
  cmp  r5, NREC
  bne  @@look
  ldr  r3, =CNT
  ldr  r0, [r3, 0x0C]
  add  r0, 1
  str  r0, [r3, 0x0C]
  b    @@ret
@@claim:
  str  r1, [r4]
@@rec:
  lsl  r2, r6, 1
  add  r3, r4, r2
  ldrh r0, [r3, 4]
  add  r0, 1
  strh r0, [r3, 4]
  cmp  r6, 6
  bcs  @@aff
  cmp  r7, 0
  bne  @@ok
@@failed:
  ldrh r0, [r3, 0x14]
  add  r0, 1
  strh r0, [r3, 0x14]
  b    @@tot
@@aff:
  lsl  r0, r7, 16
  bmi  @@failed
  b    @@tot
@@ok:
  ldr  r0, =0x${PART0.toString(16)}
  cmp  r7, r0
  bcc  @@tot
  ldrh r0, [r3, 0x24]
  add  r0, 1
  strh r0, [r3, 0x24]
@@tot:
  ldr  r3, =CNT
  ldr  r0, [r3, 4]
  add  r0, 1
  str  r0, [r3, 4]
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
.pool

.align 4
sitetab:
${tab}
.close

.create OUT2, 0x${TRAMP.toString(16)}
  push {r0}
  ldr  r0, [r15, 8]
  mov  r12, r0
  pop  {r0}
  bx   r12
  .halfword 0
  .word wrap | 1
.close
`;
}

function assemble(targets) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vmp-'));
  try {
    fs.writeFileSync(path.join(tmp, 'i.asm'), asmText(targets));
    execFileSync(ARMIPS, ['i.asm', '-strequ', 'OUT', 'i.bin', '-strequ', 'OUT2', 't.bin', '-sym', 'i.sym'], { cwd: tmp, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: fs.readFileSync(path.join(tmp, 'i.bin')), tramp: fs.readFileSync(path.join(tmp, 't.bin')), sym: fs.readFileSync(path.join(tmp, 'i.sym'), 'utf8') };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Instruments a scratch ROM in place. Each site must hold a BL to the vanilla function or to one of the mod's
 * trampolines; the trampoline slot must equal the clean ROM; the code slot must be zero. Returns a description.
 */
export function instrument(file, cleanPath = process.env.AOS_ROM) {
  const rom = Buffer.from(fs.readFileSync(file));
  const clean = fs.readFileSync(cleanPath);
  const off = (a) => a - 0x08000000;
  const targets = [];
  const desc = [];
  for (const s of SITES) {
    const t = decodeBl(rom, s.at);
    if (t === null) throw new Error(`${path.basename(file)}: no BL at ${hex(s.at)}`);
    if (t !== s.vanilla && !MOD_TRAMPS[t]) throw new Error(`${path.basename(file)}: BL at ${hex(s.at)} -> ${hex(t)} (unknown target)`);
    targets[s.k] = t;
    desc.push({ site: s.name, at: hex(s.at), target: hex(t), via: t === s.vanilla ? 'vanilla' : MOD_TRAMPS[t] });
  }
  if (!rom.subarray(off(TRAMP), off(TRAMP) + 16).equals(clean.subarray(off(TRAMP), off(TRAMP) + 16))) throw new Error(`${path.basename(file)}: ${hex(TRAMP)} is not the clean game's`);
  if (!rom.subarray(off(CODE), off(CODE) + 0x800).every((b) => b === 0)) throw new Error(`${path.basename(file)}: ${hex(CODE)} is not free`);
  const { code, tramp } = assemble(targets);
  code.copy(rom, off(CODE));
  tramp.copy(rom, off(TRAMP));
  for (const s of SITES) thumbBl(s.at, TRAMP).copy(rom, off(s.at));
  fs.writeFileSync(file, rom);
  return { file: path.basename(file), sites: desc, codeBytes: code.length, crc32: (zlib.crc32(rom) >>> 0).toString(16).padStart(8, '0') };
}

// ------------------------------------------------------------------------------------------------ runtime counters
export async function countersOn(emu, on = true) {
  await emu.fill(CNT, 0x20 + NREC * RECSZ, 0);
  await emu.write(CNT, 32, 0x31504d56); // 'VMP1'
  await emu.write(CNT + 0x10, 32, on ? 1 : 0);
}
export async function readCounters(emu) {
  const b = await emu.readBytes(CNT, 0x20 + NREC * RECSZ);
  const recs = [];
  for (let i = 0; i < NREC; i++) {
    const o = 0x20 + i * RECSZ;
    const body = b.readUInt32LE(o);
    if (!body) continue;
    const r = { body };
    for (const s of SITES) r[s.name] = { att: b.readUInt16LE(o + 4 + s.k * 2), fail: b.readUInt16LE(o + 0x14 + s.k * 2), part: b.readUInt16LE(o + 0x24 + s.k * 2) };
    recs.push(r);
  }
  return { magic: b.readUInt32LE(0), calls: b.readUInt32LE(4), unknown: b.readUInt32LE(8), overflow: b.readUInt32LE(12), on: b.readUInt32LE(16), recs };
}

// ------------------------------------------------------------------------------------------------ census
/** One read of slots 0x1B..0xCF (room + particle are contiguous). */
export async function census(emu) {
  const buf = await emu.readBytes(ROOM0, (NROOM + NPART) * ENTITY);
  const out = [];
  for (let i = 0; i < NROOM + NPART; i++) {
    const o = i * ENTITY;
    const u = buf.readUInt32LE(o);
    if (!u) continue;
    out.push({
      slot: 0x1b + i,
      addr: ROOM0 + o,
      update: u,
      role: ROLE[u] ?? null,
      state: buf[o + 0x0a],
      sub: buf[o + 0x0b],
      timer: buf[o + 0x0d],
      w18: buf.readUInt32LE(o + 0x18),
      pal2c: buf[o + 0x2c],
      hp: buf.readInt16LE(o + 0x34),
      uid: buf[o + 0x37],
      x: buf.readInt16LE(o + 0x42),
      y: buf.readInt16LE(o + 0x46),
      f58: buf[o + 0x58],
      f59: buf[o + 0x59],
      f5a: buf[o + 0x5a],
      z: buf[o + 0x5c],
      f72: buf[o + 0x72],
      hbi: buf[o + 0x73],
    });
  }
  return out;
}

export async function dbtState(emu) {
  const b = await emu.readBytes(DBT_RAM, 0x40);
  return { state: b[0], status: b[1], orig: b.readUInt32LE(4), copy: b.readUInt32LE(8), events: b.readUInt32LE(12), noSlot: b[0x3c], fallbacks: b[0x16] };
}

// ------------------------------------------------------------------------------------------------ OAM
const OBJ_SIZE = [
  [[8, 8], [16, 16], [32, 32], [64, 64]],
  [[16, 8], [32, 8], [32, 16], [64, 32]],
  [[8, 16], [8, 32], [16, 32], [32, 64]],
];
/**
 * Decodes OAM; returns the entries and an estimate of the per-scanline OBJ rendering cycles (GBATEK: normal OBJ =
 * width, affine = 10 + 2 * width (double size: the doubled width); budget 1210, 954 with H-blank interval free), in OAM
 * order, plus the entries that fall past the budget on some line (would not be drawn there on hardware).
 */
export function oamScan(oam, dispcnt) {
  const budget = dispcnt & 0x20 ? 954 : 1210;
  const ents = [];
  for (let i = 0; i < 128; i++) {
    const a0 = oam.readUInt16LE(i * 8);
    const a1 = oam.readUInt16LE(i * 8 + 2);
    const a2 = oam.readUInt16LE(i * 8 + 4);
    const mode = (a0 >> 8) & 3;
    if (mode === 2) continue;
    const shape = (a0 >> 14) & 3;
    if (shape === 3) continue;
    let [w, h] = OBJ_SIZE[shape][(a1 >> 14) & 3];
    const affine = mode & 1;
    let bw = w;
    let bh = h;
    if (mode === 3) {
      bw *= 2;
      bh *= 2;
    }
    let y = a0 & 0xff;
    if (y + bh > 256) y -= 256;
    let x = a1 & 0x1ff;
    if (x + bw > 512) x -= 512;
    const cost = affine ? 10 + 2 * bw : bw;
    ents.push({ i, x, y, w: bw, h: bh, affine, cost, pal: (a2 >> 12) & 15, tile: a2 & 0x3ff, prio: (a2 >> 10) & 3 });
  }
  const lineCost = new Array(160).fill(0);
  const dropped = new Map();
  let maxLine = 0;
  for (const e of ents) {
    e.lines = 0;
    e.droppedLines = 0;
    const onX = e.x < 240 && e.x + e.w > 0;
    for (let ly = Math.max(0, e.y); ly < Math.min(160, e.y + e.h); ly++) {
      lineCost[ly] += e.cost;
      if (onX) e.lines++;
      if (lineCost[ly] > budget) {
        dropped.set(e.i, (dropped.get(e.i) ?? 0) + 1);
        if (onX) e.droppedLines++;
      }
    }
  }
  for (const c of lineCost) maxLine = Math.max(maxLine, c);
  return { ents, count: ents.length, used: ents.filter((e) => !(e.x === 480 && e.y === 0)).length, budget, maxLine, dropped };
}

export function quantiles(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
  return { n: s.length, min: s[0], p10: q(0.1), p50: q(0.5), p90: q(0.9), max: s[s.length - 1], mean: Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10 };
}
