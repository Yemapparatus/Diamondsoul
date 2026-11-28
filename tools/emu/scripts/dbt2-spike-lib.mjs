// tools/emu/scripts/dbt2-spike-lib.mjs - helpers of the phase-2 spike for a TRUE simultaneous Double Balore
// (research only; docs/re/diamond/double-balore-phase2.md). Nothing here is shipped or written into the project:
//   * SCRATCH-ROM INSTRUMENTATION (never in src/): GetEntitySlot (0x08000DA0, every room / particle allocation of the
//     game) is replaced in a scratch copy of a test ROM by an 8-byte ldr/bx at its entry that jumps to a replica of
//     it in the unused DiamondSoul reserve (0x087CE000). The replica allocates exactly like the game and counts
//     attempts and failures per caller (the caller of GetRoomEntitySlot / Particle_Create when called through them)
//     and, for Balore's phase-2 spawn sites, per body (his r4 / r6 there, or an ember's flame's +0x18). Two BLs in
//     Balore's flare / eye-beam code to the affine allocator (FUN_0803E654) are counted as well (a failure deletes the
//     flare / beam at once). Runtime switches in RAM (CNT + 4) turn on the prototypes of the capacity designs:
//       bit 0  particle fallback: a Balore phase-2 room spawn (flare, eye beam, floor flame) that finds the room range
//              full takes a particle slot (0x49..0xCF) instead, while more than CNT+5 particle slots are free;
//       bit 1  his flares (purely visual) always from the particle range first;
//       bit 2  every Balore phase-2 room spawn from the particle range first (the "flames in particle slots" test);
//       bit 3  counting on (the table is only written while set);
//       bit 4  no embers (Particle_Create from his floor flames: smoke / sparks, purely visual);
//       bit 5  every other ember only (one global toggle);
//       bit 6  no ember born far off screen (screen x < -64 or >= 304; embers only rise, so they never come into
//              view unless the camera moves that far during their short life);
//       bit 7  per flame half: of a flame's three last embers (its state 3, timer 8 / 4 / 0) only the first;
//       CNT+1  adaptive cap: his embers are left out while at least this many particle slots are in use (0 = off).
//   * readers: the counter table, an entity census of the room and particle slots by update function (hitbox flag
//     +0x72 bit 0, kind +0x70), Balore's attacks per body.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { ARMIPS } from './doubleBalore-spike-lib.mjs';
import { ENTITY, PART_SLOT0, PART_SLOTS, ROOM_SLOT0, ROOM_SLOTS, hex } from './juliusTwin-lib.mjs';

export const CNT = 0x0203d000; // scratch counters (EWRAM 0x02030000-0x0203FFFF: no game literal points there)
export const TAB = CNT + 0x40;
export const NTAB = 96;
export const CODE = 0x087ce000; // DiamondSoul reserve, zero in every build used here (checked before patching)
export const TRAMP_AF = 0x08107400; // French string block (language 1 never reads it); scratch ROMs only
export const SITES = Object.freeze({
  getEntitySlot: 0x08000da0,
  afFlare: 0x080b50e2, // bl FUN_0803E654 in the flare's state 0 (negative = no matrix: the flare deletes itself)
  afBeam: 0x080b5448, // the same in the eye beam's state 0
});
/** Return addresses (lr) of the callers that matter here. */
export const CALLERS = Object.freeze({
  0x080b5881: 'flareA (FUN_080B5860 sub 0)',
  0x080b58a3: 'flareB (FUN_080B5860 sub 0)',
  0x080b5903: 'eyeBeam (FUN_080B5860 sub 1)',
  0x080b5531: 'floorFlame (eye beam, every 4 frames)',
  0x080b5349: 'ember (flame state 2, Particle_Create)',
  0x080b53ab: 'ember (flame state 3, Particle_Create)',
  0x0800f243: 'Load_Entity',
});
export const UPDATE_NAMES = Object.freeze({
  0x080b5dc1: 'Balore body',
  0x080b41e1: 'Balore pupil',
  0x080b4371: 'Balore right half',
  0x080b44c5: 'Balore hit-flash part',
  0x080b4c7d: 'Balore hand',
  0x080b4a29: 'Balore arm',
  0x080b5095: 'Balore flare',
  0x080b53f9: 'Balore eye beam',
  0x080b5225: 'Balore floor flame',
  0x08045c9d: 'particle (Particle_Create)',
  0x0804306d: 'HP display',
});

const ASM = `; dbt2 spike instrumentation (assembled by dbt2-spike-lib.mjs into scratch ROMs only; never shipped)
.gba
.thumb
.create OUT, 0x${CODE.toString(16)}
CNT  equ 0x${CNT.toString(16)}
TAB  equ 0x${TAB.toString(16)}
NTAB equ ${NTAB}

; GetEntitySlot (0x08000DA0) is entered through "ldr r3,=gs_hook; bx r3": r0 first, r1 last, r2 update, lr = caller.
gs_hook:
  push {r4-r7, lr}
  sub  sp, 16                           ; [sp+4] first, [sp+8] last, [sp+12] update
  str  r0, [sp, 4]
  str  r1, [sp, 8]
  str  r2, [sp, 12]
  ldr  r5, [sp, 32]                     ; lr
  mov  r6, 0
  ldr  r3, =0x0806E015                  ; GetRoomEntitySlot (normal range) -> its caller at [its sp]
  cmp  r5, r3
  beq  @@ger
  ldr  r3, =0x0806E025                  ; ... (alternative range)
  cmp  r5, r3
  beq  @@ger
  ldr  r3, =0x08045D05                  ; Particle_Create -> its caller at [its sp + 20]
  cmp  r5, r3
  beq  @@pc
  b    @@ident
@@ger:
  ldr  r5, [sp, 36]
  ldr  r3, =0x080B5531                  ; floor flame: body = the eye beam's r6
  cmp  r5, r3
  bne  @@nf
  ldr  r6, [sp, 24]
  b    @@ident
@@nf:
  ldr  r3, =0x080B5881
  cmp  r5, r3
  beq  @@r4
  ldr  r3, =0x080B58A3
  cmp  r5, r3
  beq  @@r4
  ldr  r3, =0x080B5903
  cmp  r5, r3
  bne  @@ident
@@r4:
  ldr  r6, [sp, 16]                     ; flares, eye beam: body = r4
  b    @@ident
@@pc:
  ldr  r5, [sp, 56]
  ldr  r3, =0x080B5349
  cmp  r5, r3
  beq  @@ember
  ldr  r3, =0x080B53AB
  cmp  r5, r3
  bne  @@ident
@@ember:
  ldr  r6, [sp, 44]                     ; the flame (its r5)
  ldr  r6, [r6, 0x18]                   ; its body
  mov  r7, 2                            ; an ember: counted with its body, never redirected
  ldr  r3, =CNT
  ldr  r0, [sp, 28]                     ; Particle_Create's r7 = the ember's X (16.16, screen)
  asr  r0, r0, 16
  add  r0, 64                           ; "near the view": -64 <= x < 304
  ldr  r2, =368
  cmp  r0, r2
  bcc  @@near
  ldr  r0, [r3, 0x3C]
  add  r0, 1
  str  r0, [r3, 0x3C]                   ; embers born far off screen
  ldrb r1, [r3, 4]
  lsl  r2, r1, 25                       ; bit 6: none far off screen
  bmi  @@noember
@@near:
  ldrb r1, [r3, 4]
  lsl  r2, r1, 24                       ; bit 7: per flame, of its three last embers (state 3, timer 8 / 4 / 0) only
  bpl  @@all3                           ; the first: 2 of its 4 embers
  ldr  r2, =0x080B53AB
  cmp  r5, r2
  bne  @@all3
  ldr  r2, [sp, 44]
  ldrb r2, [r2, 0x0D]
  cmp  r2, 8
  bne  @@noember
@@all3:
  ldrb r2, [r3, 0x01]                   ; CNT+1: his embers left out while this many particle slots are in use (0 off)
  cmp  r2, 0
  beq  @@nocap
  push {r1, r2}
  bl   pfree
  pop  {r1, r2}
  mov  r3, 135
  sub  r0, r3, r0
  ldr  r3, =CNT
  cmp  r0, r2
  bcs  @@noember
@@nocap:
  lsl  r2, r1, 27                       ; bit 4: no embers from his flames (visual only)
  bmi  @@noember
  lsl  r2, r1, 26                       ; bit 5: every other ember only
  bpl  @@alloc0
  ldrb r2, [r3, 0x00]
  add  r2, 1
  strb r2, [r3, 0x00]
  lsr  r2, r2, 1
  bcc  @@alloc0
@@noember:
  ldr  r0, [r3, 0x30]
  add  r0, 1
  str  r0, [r3, 0x30]                   ; embers left out
  mov  r7, 0
  b    @@ret
@@ident:
  mov  r7, 0                            ; r7 = 1: a Balore phase-2 room spawn
  cmp  r6, 0
  beq  @@alloc0
  ldr  r0, [sp, 4]
  cmp  r0, 0x1B
  bne  @@alloc0
  mov  r7, 1
@@alloc0:
  mov  r4, 0                            ; r4 = 1: a particle slot given instead of a room slot
  cmp  r7, 1
  bne  @@plain
  ldr  r3, =CNT
  ldrb r1, [r3, 4]
  lsl  r2, r1, 29                       ; bit 2: all from the particle range first
  bmi  @@pfirst
  lsl  r2, r1, 30                       ; bit 1: flares from the particle range first
  bpl  @@plain
  ldr  r2, =0x080B5881
  cmp  r5, r2
  beq  @@pfirst
  ldr  r2, =0x080B58A3
  cmp  r5, r2
  bne  @@plain
@@pfirst:
  bl   pfree
  ldr  r3, =CNT
  ldrb r1, [r3, 5]
  cmp  r0, r1
  bls  @@plain
  mov  r0, 0x49
  mov  r1, 0xCF
  ldr  r2, [sp, 12]
  bl   gs_find
  cmp  r0, 0
  beq  @@plain
  mov  r4, 1
  b    @@got
@@plain:
  ldr  r0, [sp, 4]
  ldr  r1, [sp, 8]
  ldr  r2, [sp, 12]
  bl   gs_find
  cmp  r0, 0
  bne  @@got
  cmp  r7, 1
  bne  @@got
  ldr  r3, =CNT
  ldrb r1, [r3, 4]
  lsl  r1, r1, 31                       ; bit 0: particle fallback
  bpl  @@got
  bl   pfree
  ldr  r3, =CNT
  ldrb r1, [r3, 5]
  cmp  r0, r1
  bhi  @@fb
  ldr  r0, [r3, 0x10]                   ; refused: the particle reserve
  add  r0, 1
  str  r0, [r3, 0x10]
  mov  r0, 0
  b    @@got
@@fb:
  mov  r0, 0x49
  mov  r1, 0xCF
  ldr  r2, [sp, 12]
  bl   gs_find
  cmp  r0, 0
  beq  @@got
  mov  r4, 1
@@got:
  mov  r7, r0                           ; r7 = the result
  ldr  r3, =CNT
  ldrb r1, [r3, 4]
  lsl  r1, r1, 28                       ; bit 3: counting
  bpl  @@ret
  ldr  r0, [r3, 8]
  add  r0, 1
  str  r0, [r3, 8]
  cmp  r4, 0
  beq  @@nofb
  ldr  r0, [r3, 0x0C]
  add  r0, 1
  str  r0, [r3, 0x0C]
@@nofb:
  ldr  r2, =TAB
  mov  r0, 0
@@srch:
  ldrh r1, [r3, 6]
  cmp  r0, r1
  bcs  @@new
  ldr  r1, [r2, 0]
  cmp  r1, r5
  bne  @@nx
  ldr  r1, [r2, 4]
  cmp  r1, r6
  bne  @@nx
  ldrb r1, [r2, 12]
  push {r0}
  ldr  r0, [sp, 8]                      ; first (sp moved by 4)
  cmp  r1, r0
  pop  {r0}
  beq  @@hit
@@nx:
  add  r0, 1
  add  r2, 16
  b    @@srch
@@new:
  cmp  r0, NTAB
  bcc  @@add
  ldr  r0, [r3, 0x14]
  add  r0, 1
  str  r0, [r3, 0x14]
  b    @@ret
@@add:
  add  r0, 1
  strh r0, [r3, 6]
  str  r5, [r2, 0]
  str  r6, [r2, 4]
  mov  r0, 0
  str  r0, [r2, 8]
  strh r0, [r2, 14]
  ldr  r0, [sp, 4]
  strb r0, [r2, 12]
  ldr  r0, [sp, 8]
  strb r0, [r2, 13]
@@hit:
  ldrh r0, [r2, 8]
  add  r0, 1
  strh r0, [r2, 8]                      ; attempts
  cmp  r7, 0
  bne  @@ok
  ldrh r0, [r2, 10]
  add  r0, 1
  strh r0, [r2, 10]                     ; failures (0 returned)
@@ok:
  cmp  r4, 0
  beq  @@ret
  ldrh r0, [r2, 14]
  add  r0, 1
  strh r0, [r2, 14]                     ; given a particle slot instead
@@ret:
  mov  r0, r7
  add  sp, 16
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; replica of GetEntitySlot (0x08000DA0..0x08000E11): r0 first, r1 last, r2 update -> r0 entity or 0
gs_find:
  push {r4-r7, lr}
  sub  sp, 4
  mov  r4, r1
  mov  r12, r2
  mov  r6, 0
  mov  r2, r0
  ldr  r1, =0x084F0B14
  lsl  r0, r2, 5
  add  r0, r0, r2
  lsl  r0, r0, 2
  ldr  r3, =0x4E4
  add  r0, r0, r3
  ldr  r1, [r1]
  add  r3, r1, r0
  cmp  r2, r4
  bgt  @@done
  ldr  r1, =0x040000D4
  mov  r5, 0xFE
  ldr  r7, =0x85000021
@@loop:
  ldr  r0, [r3]
  cmp  r0, 0
  bne  @@next
  str  r0, [sp]
  mov  r0, sp
  str  r0, [r1]
  str  r3, [r1, 4]
  str  r7, [r1, 8]
  ldr  r0, [r1, 8]
  add  r1, r3, 0
  add  r1, 100
  mov  r0, 0xFF
  strb r0, [r1]
  strb r5, [r3, 8]
  strb r5, [r3, 9]
  mov  r0, r12
  str  r0, [r3]
  strb r2, [r3, 16]
  mov  r6, r3
  b    @@done
@@next:
  add  r2, 1
  add  r3, 0x84
  cmp  r2, r4
  ble  @@loop
@@done:
  mov  r0, r6
  add  sp, 4
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; -> r0 = free particle slots (0x49..0xCF). Clobbers r1-r3.
pfree:
  ldr  r1, =0x02002A88
  mov  r2, 135
  mov  r0, 0
@@l:
  ldr  r3, [r1]
  cmp  r3, 0
  bne  @@n
  add  r0, 1
@@n:
  add  r1, 0x84
  sub  r2, 1
  bne  @@l
  bx   lr
  .pool

; FUN_0803E654 (affine matrix) at the flare's / eye beam's state 0, entered through "ldr r3,=af_hook; bx r3"
; (r1-r3 dead at both calls). Counts per call site: CNT+0x18 flare attempts / failures, CNT+0x1C eye beam.
af_hook:
  push {r4, lr}
  ldr  r3, =0x0803E655
  bl   @@via
  mov  r4, r0
  ldr  r3, =CNT
  ldr  r1, [sp, 4]                      ; lr
  ldr  r2, =0x080B50E7
  mov  r0, 0x18
  cmp  r1, r2
  beq  @@cnt
  mov  r0, 0x1C
@@cnt:
  add  r3, r3, r0
  ldrh r0, [r3, 0]
  add  r0, 1
  strh r0, [r3, 0]
  lsl  r1, r4, 16
  bpl  @@okk
  ldrh r0, [r3, 2]
  add  r0, 1
  strh r0, [r3, 2]
@@okk:
  mov  r0, r4
  pop  {r4}
  pop  {r1}
  bx   r1
@@via:
  bx   r3
  .pool
.close
`;

/** Assembles the instrumentation (armips, short temp dir); returns { bytes, symbols }. */
export function buildInstrumentation(outDir) {
  const bin = path.join(outDir, 'dbt2-instr.bin');
  const symFile = path.join(outDir, 'dbt2-instr.sym');
  if (!fs.existsSync(bin) || !fs.existsSync(symFile)) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dbt2-'));
    try {
      fs.writeFileSync(path.join(tmp, 'i.asm'), ASM);
      execFileSync(ARMIPS, ['i.asm', '-strequ', 'OUT', 'i.bin', '-sym', 'i.sym'], { cwd: tmp, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      fs.copyFileSync(path.join(tmp, 'i.bin'), bin);
      fs.copyFileSync(path.join(tmp, 'i.sym'), symFile);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  const symbols = {};
  for (const line of fs.readFileSync(symFile, 'utf8').split(/\r?\n/)) {
    const m = /^([0-9A-Fa-f]{8})\s+(\S+)/.exec(line);
    if (m) symbols[m[2].toLowerCase()] = parseInt(m[1], 16);
  }
  return { bytes: fs.readFileSync(bin), symbols };
}

const thumbBl = (from, to) => {
  const off = to - (from + 4);
  if (off < -0x400000 || off >= 0x400000) throw new Error(`BL out of range ${hex(from)} -> ${hex(to)}`);
  const hi = 0xf000 | ((off >> 12) & 0x7ff);
  const lo = 0xf800 | ((off >> 1) & 0x7ff);
  const b = Buffer.alloc(4);
  b.writeUInt16LE(hi, 0);
  b.writeUInt16LE(lo, 2);
  return b;
};

/**
 * Scratch ROM only: writes the instrumentation into `src` and saves it as `dst`. Checks that every patched byte is
 * the clean game's (sites) or zero (the code slot) first. Returns a description.
 */
export function instrumentRom(src, dst, outDir, cleanRomPath = process.env.AOS_ROM) {
  const rom = Buffer.from(fs.readFileSync(src));
  const clean = fs.readFileSync(cleanRomPath);
  const { bytes, symbols } = buildInstrumentation(outDir);
  const off = (a) => a - 0x08000000;
  const sameAsClean = (a, n) => rom.subarray(off(a), off(a) + n).equals(clean.subarray(off(a), off(a) + n));
  for (const [what, a, n] of [['GetEntitySlot entry', SITES.getEntitySlot, 8], ['flare affine BL', SITES.afFlare, 4], ['beam affine BL', SITES.afBeam, 4], ['French tail', TRAMP_AF, 8]]) {
    if (!sameAsClean(a, n)) throw new Error(`${path.basename(src)}: ${what} at ${hex(a)} is not the clean game's`);
  }
  if (!rom.subarray(off(CODE), off(CODE) + 0x1000).every((b) => b === 0)) throw new Error(`${path.basename(src)}: ${hex(CODE)} is not free`);
  bytes.copy(rom, off(CODE));
  const gs = symbols.gs_hook;
  const af = symbols.af_hook;
  if (!gs || !af) throw new Error('instrumentation symbols missing');
  // GetEntitySlot entry: ldr r3,[pc,#0]; bx r3; .word gs_hook|1 (r3 is overwritten by its own code before use)
  const ent = Buffer.alloc(8);
  ent.writeUInt16LE(0x4b00, 0);
  ent.writeUInt16LE(0x4718, 2);
  ent.writeUInt32LE((gs | 1) >>> 0, 4);
  ent.copy(rom, off(SITES.getEntitySlot));
  const tr = Buffer.alloc(8);
  tr.writeUInt16LE(0x4b00, 0);
  tr.writeUInt16LE(0x4718, 2);
  tr.writeUInt32LE((af | 1) >>> 0, 4);
  tr.copy(rom, off(TRAMP_AF));
  thumbBl(SITES.afFlare, TRAMP_AF).copy(rom, off(SITES.afFlare));
  thumbBl(SITES.afBeam, TRAMP_AF).copy(rom, off(SITES.afBeam));
  fs.writeFileSync(dst, rom);
  return { src: path.basename(src), dst, gsHook: hex(gs), afHook: hex(af), codeBytes: bytes.length, crc32: (zlib.crc32(rom) >>> 0).toString(16).padStart(8, '0') };
}

// ------------------------------------------------------------------------------------------------ runtime
export async function setFlags(emu, { fallback = false, flaresParticles = false, allParticles = false, count = true, reserve = 24, noEmbers = false, halfEmbers = false, cullEmbers = false, flameHalfEmbers = false, emberCap = 0 } = {}) {
  const f = (fallback ? 1 : 0) | (flaresParticles ? 2 : 0) | (allParticles ? 4 : 0) | (count ? 8 : 0) | (noEmbers ? 0x10 : 0) | (halfEmbers ? 0x20 : 0) | (cullEmbers ? 0x40 : 0) | (flameHalfEmbers ? 0x80 : 0);
  await emu.write(CNT + 4, 8, f);
  await emu.write(CNT + 1, 8, emberCap);
  await emu.write(CNT + 5, 8, reserve);
  return f;
}

/** Clears every counter (keeps the flags). */
export async function resetCounters(emu) {
  await emu.write(CNT + 6, 16, 0);
  await emu.fill(CNT + 8, 0x38, 0);
  await emu.fill(TAB, NTAB * 16, 0);
}

export async function readCounters(emu) {
  const h = await emu.readBytes(CNT, 0x40);
  const used = h.readUInt16LE(6);
  const t = await emu.readBytes(TAB, Math.max(1, used) * 16);
  const rows = [];
  for (let i = 0; i < used; i++) {
    const o = i * 16;
    rows.push({ caller: t.readUInt32LE(o), name: CALLERS[t.readUInt32LE(o)] ?? null, body: t.readUInt32LE(o + 4), attempts: t.readUInt16LE(o + 8), fails: t.readUInt16LE(o + 10), first: t[o + 12], last: t[o + 13], viaParticle: t.readUInt16LE(o + 14) });
  }
  return {
    flags: h[4], reserve: h[5], used, calls: h.readUInt32LE(8), particleGiven: h.readUInt32LE(0x0c), reserveRefused: h.readUInt32LE(0x10), overflow: h.readUInt32LE(0x14),
    affine: { flare: { attempts: h.readUInt16LE(0x18), fails: h.readUInt16LE(0x1a) }, beam: { attempts: h.readUInt16LE(0x1c), fails: h.readUInt16LE(0x1e) } },
    embersLeftOut: h.readUInt32LE(0x30),
    embersFarOff: h.readUInt32LE(0x3c),
    rows,
  };
}

/** Every live entity of the room and particle slots, compact. */
export async function slotCensus(emu) {
  const room = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
  const part = await emu.readBytes(PART_SLOT0, PART_SLOTS * ENTITY);
  const out = [];
  const add = (buf, i, base, slot) => {
    const o = i * ENTITY;
    const update = buf.readUInt32LE(o);
    if (!update) return;
    out.push({ slot, addr: base + o, update, state: buf[o + 0x0a], sub: buf[o + 0x0b], timer: buf[o + 0x0d], w18: buf.readUInt32LE(o + 0x18), kind70: buf[o + 0x70], hit72: buf[o + 0x72], hp: buf.readInt16LE(o + 0x34), id: buf[o + 0x36], f58: buf[o + 0x58], f5a: buf[o + 0x5a], pal2c: buf[o + 0x2c], x: buf.readInt16LE(o + 0x42), y: buf.readInt16LE(o + 0x46) });
  };
  for (let i = 0; i < ROOM_SLOTS; i++) add(room, i, ROOM_SLOT0, 0x1b + i);
  for (let i = 0; i < PART_SLOTS; i++) add(part, i, PART_SLOT0, 0x49 + i);
  return out;
}
