#!/usr/bin/env node
// rm-sim.mjs - unit tests for the room-modifier prototype (room_modifiers.asm), run on the ASSEMBLED test ROM
// in a minimal ARMv4T Thumb interpreter. Prints PASS/FAIL lines to stdout; writes nothing.
//
//   node tools/re/diamond/proto/rm-sim.mjs --rom <test.gba> --sym <test.sym2> [--mode 1|2|131]
//
// The test ROM is the output of room_modifiers_testrom.asm (keep it outside the repository). Room entity lists
// are read from that ROM at run time (rooms located through docs/re/diamond/rom-facts.json). Vanilla functions
// that the module calls are stubbed (Particle_Create, HPDisplayUpdate); the vanilla SetInputOverride body is
// executed for real to test the 0x080009A0 stub. The interpreter covers the 19 Thumb formats except SWI.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const romPath = opt('--rom'), symPath = opt('--sym');
const MODE = Number(opt('--mode', '1'));
if (!romPath || !symPath) { console.log('usage: rm-sim.mjs --rom <test.gba> --sym <test.sym2> [--mode 1|2|131]'); process.exit(2); }
const rom = fs.readFileSync(romPath);
const sym = new Map();
for (const line of fs.readFileSync(symPath, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([0-9A-Fa-f]{8}) ([A-Za-z_][\w]*)$/);
  if (m) sym.set(m[2].toLowerCase(), parseInt(m[1], 16));
}
const S = (n) => { const v = sym.get(n.toLowerCase()); if (v === undefined) throw new Error('symbol ' + n); return v; };
const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

// ------------------------------------------------------------------------------------------------ memory
const ewram = new Uint8Array(0x40000), iwram = new Uint8Array(0x8000), io = new Uint8Array(0x400);
function region(a, write) {
  a >>>= 0;
  if (a >= 0x02000000 && a < 0x03000000) return [ewram, (a - 0x02000000) & 0x3FFFF];
  if (a >= 0x03000000 && a < 0x04000000) return [iwram, (a - 0x03000000) & 0x7FFF];
  if (a >= 0x04000000 && a < 0x04000400) return [io, a - 0x04000000];
  if (a >= 0x08000000 && a < 0x0A000000) { if (write) throw new Error('write to ROM ' + H(a)); return [rom, (a - 0x08000000) % rom.length]; }
  throw new Error((write ? 'write' : 'read') + ' to unmapped ' + H(a));
}
const r8 = (a) => { const [m, o] = region(a); return m[o]; };
const r16 = (a) => { if (a & 1) throw new Error('unaligned r16 ' + H(a)); const [m, o] = region(a); return m[o] | (m[o + 1] << 8); };
const r32 = (a) => { if (a & 3) throw new Error('unaligned r32 ' + H(a)); const [m, o] = region(a); return (m[o] | (m[o + 1] << 8) | (m[o + 2] << 16) | (m[o + 3] << 24)) >>> 0; };
const w8 = (a, v) => { const [m, o] = region(a, true); m[o] = v & 0xFF; };
const w16 = (a, v) => { if (a & 1) throw new Error('unaligned w16 ' + H(a)); const [m, o] = region(a, true); m[o] = v & 0xFF; m[o + 1] = (v >> 8) & 0xFF; };
const w32 = (a, v) => { if (a & 3) throw new Error('unaligned w32 ' + H(a)); const [m, o] = region(a, true); m[o] = v & 0xFF; m[o + 1] = (v >>> 8) & 0xFF; m[o + 2] = (v >>> 16) & 0xFF; m[o + 3] = (v >>> 24) & 0xFF; };
const s32 = (v) => v | 0;

// ------------------------------------------------------------------------------------------------ CPU
const R = new Uint32Array(16);
let N = 0, Z = 0, C = 0, V = 0;
const SENTINEL = 0xFFFFFFF0, SENTINEL1 = 0xFFFFFFF1;
const stubs = new Map(); // even address -> fn()
let steps = 0;
const setNZ = (v) => { N = (v >>> 31) & 1; Z = (v >>> 0) === 0 ? 1 : 0; };
function addF(a, b, c = 0) { const r = (a + b + c) >>> 0; C = (a + b + c) > 0xFFFFFFFF ? 1 : 0; V = ((~(a ^ b) & (a ^ r)) >>> 31) & 1; setNZ(r); return r; }
function subF(a, b, c = 1) { return addF(a >>> 0, (~b) >>> 0, c); }
function cond(c) {
  switch (c) {
    case 0: return Z; case 1: return !Z; case 2: return C; case 3: return !C; case 4: return N; case 5: return !N;
    case 6: return V; case 7: return !V; case 8: return C && !Z; case 9: return !C || Z; case 10: return N === V;
    case 11: return N !== V; case 12: return !Z && N === V; case 13: return Z || N !== V; default: return true;
  }
}
function step() {
  const pc = R[15];
  if (stubs.has(pc)) { stubs.get(pc)(); R[15] = R[14] & ~1; return; }
  const hw = r16(pc); const PC4 = (pc + 4) >>> 0; let next = (pc + 2) >>> 0;
  steps++;
  if ((hw & 0xF800) === 0x1800) { // F2
    const I = (hw >> 10) & 1, sub = (hw >> 9) & 1, rn = (hw >> 6) & 7, rs = (hw >> 3) & 7, rd = hw & 7;
    const op2 = I ? rn : R[rn]; R[rd] = sub ? subF(R[rs], op2) : addF(R[rs], op2);
  } else if ((hw & 0xE000) === 0x0000) { // F1
    const op = (hw >> 11) & 3, off = (hw >> 6) & 31, rs = (hw >> 3) & 7, rd = hw & 7; let v = R[rs];
    if (op === 0) { if (off) { C = (v >>> (32 - off)) & 1; v = (v << off) >>> 0; } }
    else if (op === 1) { const o = off || 32; C = (v >>> (o - 1)) & 1; v = o === 32 ? 0 : v >>> o; }
    else { const o = off || 32; C = (v >>> (o - 1)) & 1; v = o === 32 ? (s32(v) < 0 ? 0xFFFFFFFF : 0) : (s32(v) >> o) >>> 0; }
    R[rd] = v; setNZ(v);
  } else if ((hw & 0xE000) === 0x2000) { // F3
    const op = (hw >> 11) & 3, rd = (hw >> 8) & 7, imm = hw & 0xFF;
    if (op === 0) { R[rd] = imm; setNZ(imm); } else if (op === 1) subF(R[rd], imm);
    else if (op === 2) R[rd] = addF(R[rd], imm); else R[rd] = subF(R[rd], imm);
  } else if ((hw & 0xFC00) === 0x4000) { // F4
    const op = (hw >> 6) & 15, rs = (hw >> 3) & 7, rd = hw & 7; const a = R[rd], b = R[rs]; let r;
    switch (op) {
      case 0: r = a & b; setNZ(r); R[rd] = r; break;
      case 1: r = a ^ b; setNZ(r); R[rd] = r; break;
      case 2: { const s = b & 0xFF; r = a; if (s) { C = s <= 32 ? (a >>> (32 - s)) & 1 : 0; r = s < 32 ? (a << s) >>> 0 : 0; } setNZ(r); R[rd] = r; break; }
      case 3: { const s = b & 0xFF; r = a; if (s) { C = s <= 32 ? (a >>> (s - 1)) & 1 : 0; r = s < 32 ? a >>> s : 0; } setNZ(r); R[rd] = r; break; }
      case 4: { const s = b & 0xFF; r = a; if (s) { if (s < 32) { C = (a >>> (s - 1)) & 1; r = (s32(a) >> s) >>> 0; } else { C = a >>> 31; r = s32(a) < 0 ? 0xFFFFFFFF : 0; } } setNZ(r); R[rd] = r; break; }
      case 5: R[rd] = addF(a, b, C); break;
      case 6: R[rd] = subF(a, b, C); break;
      case 7: { const s = b & 0xFF; r = a; if (s) { const k = s & 31; r = k ? ((a >>> k) | (a << (32 - k))) >>> 0 : a; C = r >>> 31; } setNZ(r); R[rd] = r; break; }
      case 8: setNZ(a & b); break;
      case 9: R[rd] = subF(0, b); break;
      case 10: subF(a, b); break;
      case 11: addF(a, b); break;
      case 12: r = (a | b) >>> 0; setNZ(r); R[rd] = r; break;
      case 13: r = Math.imul(a, b) >>> 0; setNZ(r); R[rd] = r; break;
      case 14: r = (a & ~b) >>> 0; setNZ(r); R[rd] = r; break;
      case 15: r = (~b) >>> 0; setNZ(r); R[rd] = r; break;
    }
  } else if ((hw & 0xFC00) === 0x4400) { // F5
    const op = (hw >> 8) & 3, h1 = (hw >> 7) & 1, h2 = (hw >> 6) & 1, rs = ((hw >> 3) & 7) + 8 * h2, rd = (hw & 7) + 8 * h1;
    const vs = rs === 15 ? PC4 : R[rs];
    if (op === 3) { if ((vs >>> 0) === SENTINEL1 || (vs >>> 0) === SENTINEL) { R[15] = SENTINEL; return; } if (!(vs & 1)) throw new Error('bx to ARM ' + H(vs) + ' at ' + H(pc)); next = vs & ~1; }
    else if (op === 0) { if (rd === 15) next = (PC4 + vs) & ~1; else R[rd] = (R[rd] + vs) >>> 0; }
    else if (op === 1) subF(rd === 15 ? PC4 : R[rd], vs);
    else { if (rd === 15) next = vs & ~1; else R[rd] = vs; }
  } else if ((hw & 0xF800) === 0x4800) { R[(hw >> 8) & 7] = r32(((PC4 & ~3) + (hw & 0xFF) * 4) >>> 0); } // F6
  else if ((hw & 0xF200) === 0x5000) { // F7
    const L = (hw >> 11) & 1, B = (hw >> 10) & 1, ro = (hw >> 6) & 7, rb = (hw >> 3) & 7, rd = hw & 7, a = (R[rb] + R[ro]) >>> 0;
    if (L) R[rd] = B ? r8(a) : r32(a); else if (B) w8(a, R[rd]); else w32(a, R[rd]);
  } else if ((hw & 0xF200) === 0x5200) { // F8
    const Hh = (hw >> 11) & 1, Sg = (hw >> 10) & 1, ro = (hw >> 6) & 7, rb = (hw >> 3) & 7, rd = hw & 7, a = (R[rb] + R[ro]) >>> 0;
    if (!Sg && !Hh) w16(a, R[rd]); else if (!Sg && Hh) R[rd] = r16(a);
    else if (Sg && !Hh) R[rd] = ((r8(a) << 24) >> 24) >>> 0; else R[rd] = ((r16(a) << 16) >> 16) >>> 0;
  } else if ((hw & 0xE000) === 0x6000) { // F9
    const B = (hw >> 12) & 1, L = (hw >> 11) & 1, off = (hw >> 6) & 31, rb = (hw >> 3) & 7, rd = hw & 7;
    const a = (R[rb] + (B ? off : off * 4)) >>> 0;
    if (L) R[rd] = B ? r8(a) : r32(a); else if (B) w8(a, R[rd]); else w32(a, R[rd]);
  } else if ((hw & 0xF000) === 0x8000) { // F10
    const L = (hw >> 11) & 1, off = ((hw >> 6) & 31) * 2, rb = (hw >> 3) & 7, rd = hw & 7, a = (R[rb] + off) >>> 0;
    if (L) R[rd] = r16(a); else w16(a, R[rd]);
  } else if ((hw & 0xF000) === 0x9000) { // F11
    const L = (hw >> 11) & 1, rd = (hw >> 8) & 7, a = (R[13] + (hw & 0xFF) * 4) >>> 0;
    if (L) R[rd] = r32(a); else w32(a, R[rd]);
  } else if ((hw & 0xF000) === 0xA000) { const rd = (hw >> 8) & 7; R[rd] = (((hw >> 11) & 1 ? R[13] : (PC4 & ~3)) + (hw & 0xFF) * 4) >>> 0; } // F12
  else if ((hw & 0xFF00) === 0xB000) { const v = (hw & 0x7F) * 4; R[13] = ((hw & 0x80) ? R[13] - v : R[13] + v) >>> 0; } // F13
  else if ((hw & 0xF600) === 0xB400) { // F14
    const L = (hw >> 11) & 1, Rb = (hw >> 8) & 1, list = hw & 0xFF;
    if (!L) {
      let n = 0; for (let i = 0; i < 8; i++) if (list & (1 << i)) n++; if (Rb) n++;
      let a = (R[13] - 4 * n) >>> 0; R[13] = a;
      for (let i = 0; i < 8; i++) if (list & (1 << i)) { w32(a, R[i]); a += 4; }
      if (Rb) w32(a, R[14]);
    } else {
      let a = R[13];
      for (let i = 0; i < 8; i++) if (list & (1 << i)) { R[i] = r32(a); a += 4; }
      if (Rb) { const v = r32(a); a += 4; if (((v & ~1) >>> 0) === SENTINEL) { R[13] = a; R[15] = SENTINEL; return; } next = v & ~1; }
      R[13] = a >>> 0;
    }
  } else if ((hw & 0xF000) === 0xC000) { // F15
    const L = (hw >> 11) & 1, rb = (hw >> 8) & 7, list = hw & 0xFF; let a = R[rb];
    for (let i = 0; i < 8; i++) if (list & (1 << i)) { if (L) R[i] = r32(a); else w32(a, R[i]); a += 4; }
    if (!(L && (list & (1 << rb)))) R[rb] = a >>> 0;
  } else if ((hw & 0xFF00) === 0xDF00) throw new Error('swi at ' + H(pc));
  else if ((hw & 0xF000) === 0xD000) { if (cond((hw >> 8) & 15)) next = (PC4 + (((hw & 0xFF) << 24) >> 23)) >>> 0; } // F16
  else if ((hw & 0xF800) === 0xE000) next = (PC4 + (((hw & 0x7FF) << 21) >> 20)) >>> 0; // F18
  else if ((hw & 0xF800) === 0xF000) { // F19 (pair)
    const lo = r16(pc + 2); if ((lo & 0xF800) !== 0xF800) throw new Error('bad bl at ' + H(pc));
    const tgt = (PC4 + (((hw & 0x7FF) << 21) >> 9) + ((lo & 0x7FF) << 1)) >>> 0;
    R[14] = ((pc + 4) | 1) >>> 0; next = tgt;
  } else throw new Error('undefined ' + hw.toString(16) + ' at ' + H(pc));
  R[15] = next;
}
function call(addr, args = [], maxSteps = 200000) {
  for (let i = 0; i < 4; i++) R[i] = args[i] >>> 0 || 0;
  R[13] = 0x03007E00; R[14] = SENTINEL1; R[15] = addr & ~1;
  const saved = [R[4], R[5], R[6], R[7]], sp0 = R[13];
  let n = 0;
  while (R[15] !== SENTINEL) { step(); if (++n > maxSteps) throw new Error('runaway at ' + H(R[15])); }
  return { r0: R[0], preserved: saved.every((v, i) => R[4 + i] === v) && R[13] === sp0 };
}

// ------------------------------------------------------------------------------------------------ fixtures
const A = {
  FrameCounter: 0x02000000, RngSeed: 0x02000008, GameState: 0x02000010, KeysHeld: 0x02000014, InputLock: 0x0200001B,
  KeysHeldActive: 0x0200001C, MenuState: 0x02000064, GameTime: 0x020000AC, BossFlags: 0x0200037E,
  RoomList: 0x020003DC, GlobalFlags: 0x0200042C, Player: 0x020004E4, AbilityFlags: 0x020131B8, JustDamaged: 0x020131D6,
  Julius: 0x02013266, HP: 0x0201327A, JumpCfg: 0x0201339A,
};
const RM = 0x0203F100; // DS_RAM_BASE 0x0203F000 + 0x100 (room_modifiers_testrom.asm)
const RMO = { BOSS: 0, MODE: 1, WARM: 2, ACTIVE: 3, PREVAIR: 4, BTIMER: 5, BFRAMES: 6, LIST: 8, TIMER: 12, PREVVY: 16, LASTOVR: 20, LCG: 24, LASTFRAME: 28 };
const P = A.Player;
const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/diamond/rom-facts.json'), 'utf8'));
const romU32 = (a) => rom.readUInt32LE(a - 0x08000000) >>> 0;
const listOf = (roomPtr) => romU32(roomPtr + 0x14);
const BOSS_IDX = { 0x21: 11, 0x36: 10, 0x3C: 15, 0x45: 12, 0x6A: 4, 0x6B: 1, 0x6C: 5, 0x6D: 6, 0x6E: 2, 0x6F: 0, 0x70: 7 };
const bossRoom = (name) => { const b = fx.rooms.bosses.find((x) => x.boss === name); if (!b) throw new Error('no boss ' + name); return parseInt(b.roomPtr, 16); };

let frame = 1000, gameTime = 0;
let particles = [];
let particleReturn = 0x02030000; // fake entity in EWRAM (0x02030000+ is free in the simulator)
stubs.set(S('Particle_Create') & ~1, () => { particles.push({ x: R[0], y: R[1], anim: R[2], pal: R[3] }); R[0] = particleReturn; if (particleReturn) w32(particleReturn + 0x48, 0); });
let hudCalls = [];
stubs.set(S('HPDisplayUpdate') & ~1, () => { hudCalls.push(R[0]); });

function world({ list, gflags = 2, bflags = 0, hp = 100, julius = 0, menu = 1, game = 4 } = {}) {
  w8(A.GameState, game); w8(A.MenuState, menu); w32(A.RoomList, list); w32(A.GlobalFlags, gflags); w16(A.BossFlags, bflags);
  w16(A.HP, hp); w8(A.Julius, julius);
}
function playerReset() { for (let i = 0; i < 0x84; i++) w8(P + i, 0); }
function tick(n = 1, before) { let last; for (let i = 0; i < n; i++) { frame++; gameTime++; w32(A.FrameCounter, frame); w32(A.GameTime, gameTime); if (before) before(i); last = call(S('rm_frame'), [0x0200103C]); } return last; }
const ram8 = (o) => r8(RM + o), ram32 = (o) => r32(RM + o);

let pass = 0, fail = 0;
const LOCK_HOOK = rom.readUInt16LE(0x9A0) === 0x4B00 && rom.readUInt16LE(0x9A2) === 0x4718; // stub present (RM_LOCK_HOOK 1)
const check = (name, ok, extra = '') => { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); };

// ------------------------------------------------------------------------------------------------ A. room scan on every room
{
  const rooms = [];
  for (const s of fx.rooms.sectors) { const base = parseInt(s.list, 16); for (let i = 0; i < s.rooms; i++) rooms.push({ ptr: romU32(base + i * 4), id: `${s.index}:${i}` }); }
  let bad = 0, found = [];
  for (const rm of rooms) {
    const list = listOf(rm.ptr);
    // JS reference: first type-1 entity with a boss id and varA != 0
    let exp = 0xFF;
    if ((list >>> 25) === 4) {
      for (let k = 0; k < 64; k++) { const e = list + k * 12; if (rom.readUInt16LE(e - 0x08000000) === 0x7FFF) break; const t = rom[e + 5 - 0x08000000], id = rom[e + 6 - 0x08000000], va = rom.readUInt16LE(e + 8 - 0x08000000); if (t === 1 && va !== 0 && BOSS_IDX[id] !== undefined) { exp = BOSS_IDX[id]; break; } }
    }
    const got = call(S('rm_scan_room'), [list]).r0;
    if (got !== exp) { bad++; console.log('  scan mismatch room', rm.id, H(rm.ptr), 'got', got, 'exp', exp); }
    if (got !== 0xFF) found.push(`${rm.id}=${got}`);
  }
  check(`A1 rm_scan_room equals the JS reference on all ${rooms.length} rooms`, bad === 0);
  check('A2 exactly 12 boss rooms found (11 bosses, Chaos twice)', found.length === 12, found.join(' '));
  check('A3 common Great Armor room 6:18 (varA 0) is not a boss room', call(S('rm_scan_room'), [listOf(0x08518ED0)]).r0 === 0xFF);
  check('A4 list pointer outside ROM -> none', call(S('rm_scan_room'), [0x02001000]).r0 === 0xFF);
}

// ------------------------------------------------------------------------------------------------ B. windy
const GA = listOf(bossRoom('Great Armor'));
if (MODE & 1) {
  playerReset(); particles = [];
  world({ list: GA });
  let r = tick(1);
  check('B1 rm_frame preserves r4-r7/sp', r.preserved);
  const expMode = MODE & 0x80 ? [1, 2] : [MODE & 3];
  check('B2 Great Armor room -> boss index 15, mode resolved', ram8(RMO.BOSS) === 15 && expMode.includes(ram8(RMO.MODE)), `boss ${ram8(RMO.BOSS)} mode ${ram8(RMO.MODE)}`);
  if (ram8(RMO.MODE) === 1) {
    let firstActive = -1;
    for (let i = 0; i < 100 && firstActive < 0; i++) { tick(1); if (ram8(RMO.ACTIVE)) firstActive = i + 2; }
    check('B3 warm-up: effect starts on the 91st eligible frame', firstActive === 91, 'first active call #' + firstActive);
    // run a full cycle with vx reset to 0 before each frame; classify the frames
    const seq = [];
    tick(900, () => { w32(P + 0x48, 0); w8(P + 0x10, 0); w8(P + 0x11, 0); });
    // re-run with recording
    w32(RM + RMO.TIMER, 0);
    for (let i = 0; i < 840; i++) { tick(1, () => { w32(P + 0x48, 0); }); seq.push(s32(r32(P + 0x48))); }
    const runs = []; for (const v of seq) { const k = v < 0 ? 'L' : v > 0 ? 'R' : '-'; if (runs.length && runs[runs.length - 1][0] === k) runs[runs.length - 1][1]++; else runs.push([k, 1]); }
    check('B4 cycle from timer 0: 299 left, 120 calm, 300 right, 120 calm, then left again', JSON.stringify(runs) === JSON.stringify([['L', 299], ['-', 120], ['R', 300], ['-', 120], ['L', 1]]), JSON.stringify(runs));
    check('B5 ground push = 0x3000 per frame', seq[0] === -0x3000 && seq[500] === 0x3000);
    w32(RM + RMO.TIMER, 10);
    tick(1, () => { w32(P + 0x48, 0); w8(P + 0x10, 2); }); const air = s32(r32(P + 0x48));
    tick(1, () => { w32(P + 0x48, 0); w8(P + 0x10, 0); w8(P + 0x11, 4); }); const crouch = s32(r32(P + 0x48));
    tick(1, () => { w32(P + 0x48, 0); w8(P + 0x11, 0); w8(P + 0x10, 0x82); }); const stun = s32(r32(P + 0x48));
    check('B6 air 0x4A00, crouch/slide 0x1000, hit-stun 0x2000 (left phase)', air === -0x4A00 && crouch === -0x1000 && stun === -0x2000, `${air} ${crouch} ${stun}`);
    w8(P + 0x10, 0);
    tick(1, () => { w32(P + 0x48, -0x20001); }); const capped = s32(r32(P + 0x48));
    tick(1, () => { w32(P + 0x48, -0x1F000); }); const pushed = s32(r32(P + 0x48));
    check('B7 no push beyond -2 px/frame', capped === -0x20001 && pushed === -0x1F000 - 0x3000);
    const t0 = ram32(RMO.TIMER);
    tick(1, () => { w32(P + 0x48, 0); w16(P + 0x0A, 0x0309); }); const rush = s32(r32(P + 0x48));
    check('B8 rush-soul state 0x0309: no wind, cycle paused', rush === 0 && ram32(RMO.TIMER) === t0);
    w16(P + 0x0A, 0);
    particles = []; w32(RM + RMO.TIMER, 10); gameTime = 0x0E; // next tick -> GameTime 0x0F
    w32(P + 0x40, 0x00800000); w32(P + 0x44, 0x00600000);
    tick(1, () => { w32(P + 0x48, 0); });
    check('B9 dust particle every 16 frames: anim 4, palette 6, right of player, 22 px up, moving left',
      particles.length === 1 && particles[0].anim === 4 && particles[0].pal === 6 && particles[0].x === 0x00960000 && particles[0].y === 0x004A0000 && s32(r32(particleReturn + 0x48)) === -0x30000,
      JSON.stringify(particles.map((p) => [H(p.x), H(p.y), p.anim, p.pal])));
    particleReturn = 0; gameTime = 0x1E;
    let threw = false; try { tick(1); } catch (e) { threw = e.message; }
    check('B10 particle slots full (Particle_Create returns 0): no write through null', threw === false, String(threw));
    particleReturn = 0x02030000;
  }
}

// ------------------------------------------------------------------------------------------------ C. gates
{
  playerReset();
  world({ list: GA }); tick(1); tick(95);
  const active = () => ram8(RMO.ACTIVE) === 1;
  const modeOn = ram8(RMO.MODE) !== 0;
  check('C0 baseline active after warm-up', !modeOn || active());
  world({ list: GA, gflags: 0 }); tick(1); check('C1 boss-fight bit clear -> inactive, warm-up reset', !active() && ram8(RMO.WARM) === 0);
  world({ list: GA, gflags: 0x202 }); tick(1); check('C2 event running (0x200) -> inactive', !active());
  world({ list: GA, gflags: 0x003 }); tick(1); check('C3 event input lock (0x001) -> inactive', !active());
  world({ list: GA, bflags: 0x8000 }); tick(1); check('C4 Great Armor defeated (BossFlags 0x8000) -> inactive', !active());
  world({ list: GA, hp: 0 }); tick(1); check('C5 player HP 0 -> inactive', !active());
  world({ list: GA, julius: 1 }); tick(1); check('C6 Julius mode -> inactive (flag off)', !active());
  world({ list: GA }); tick(95); check('C7 back to normal -> active again after warm-up', !modeOn || active());
  const lf = ram32(RMO.LASTFRAME);
  world({ list: GA, menu: 6 }); tick(1); check('C8 MenuState 6 (pause): returns before touching state', ram32(RMO.LASTFRAME) === lf);
  world({ list: GA, game: 5 }); tick(1); check('C9 GameState 5 (game over): returns', ram32(RMO.LASTFRAME) === lf);
  world({ list: GA }); tick(95);
  if (LOCK_HOOK) {
  w32(RM + RMO.LASTOVR, frame + 1); tick(1); check('C10 SetInputOverride called this frame -> inactive, warm-up restarts', !active() && ram8(RMO.WARM) === 0);
  w32(RM + RMO.LASTOVR, frame); tick(1); check('C11 ... or the previous frame -> inactive', !active());
  w32(RM + RMO.LASTOVR, frame - 1); tick(1); check('C12 two frames ago -> eligible again, warm-up counting', !modeOn || (ram8(RMO.WARM) === 1 && !active()));
  } else console.log('SKIP C10-C12 (built without RM_LOCK_HOOK)');
  frame += 300; tick(1); check('C13 300-frame gap (pause / reload) -> rescan + warm-up restarts', ram8(RMO.WARM) <= 1 && !active());
  world({ list: listOf(0x08518ED0) }); tick(1); check('C14 room change to a room with a common Great Armor -> no boss', ram8(RMO.BOSS) === 0xFF && ram8(RMO.MODE) === 0);
  const chaos = listOf(0x08522ABC);
  world({ list: chaos, gflags: 0 }); tick(1);
  const chaosMode = ram8(RMO.MODE);
  tick(95); check('C15 Chaos room: mode from RM_TEST_CHAOS; active without the boss-fight bit when on', chaosMode === 0 ? !active() : active(), 'chaos mode ' + chaosMode);
  world({ list: chaos, gflags: 0, bflags: 0x80 }); tick(1); check('C16 Chaos defeated -> inactive', !active());
  const seed = r32(A.RngSeed);
  check('C17 game RNG (0x02000008) never touched', seed === r32(A.RngSeed) && seed === 0);
}

// ------------------------------------------------------------------------------------------------ D. bouncy
const BAL = listOf(bossRoom('Balore'));
if (MODE & 2) {
  playerReset(); world({ list: BAL }); tick(1);
  if (ram8(RMO.MODE) === 2 || (ram8(RMO.MODE) & 2)) {
    tick(95);
    w8(P + 0x10, 2); w32(P + 0x4C, 0x50000); tick(1);                  // falling at 5 px/frame
    tick(1, () => { w8(P + 0x10, 0); w32(P + 0x4C, 0); });              // landed (player code zeroed the speed)
    check('D1 landing at 5 px/frame starts a 14-frame bounce, rising at once', ram8(RMO.BFRAMES) === 14 && s32(r32(P + 0x4C)) === -0x40000 && (r8(P + 0x10) & 2) === 2,
      `bframes ${ram8(RMO.BFRAMES)} vy ${s32(r32(P + 0x4C))}`);
    let forced = 0;
    for (let i = 0; i < 20; i++) { tick(1, () => { w8(P + 0x10, 2); w32(P + 0x4C, -0x3C000); }); if (s32(r32(P + 0x4C)) === -0x40000) forced++; }
    check('D2 rise forced for frames 2..13 (12 more frames), then released', forced === 12 && ram8(RMO.BFRAMES) === 0, 'forced ' + forced);
    // small drop, jump not held -> no bounce
    w8(P + 0x10, 2); w32(P + 0x4C, 0x10000); tick(1);
    tick(1, () => { w8(P + 0x10, 0); w32(P + 0x4C, 0); });
    check('D3 landing at 1 px/frame without jump held: no bounce', ram8(RMO.BFRAMES) === 0 && s32(r32(P + 0x4C)) === 0);
    // small drop, jump held -> minimum bounce 3 px/frame -> 6 frames
    w16(A.JumpCfg, 0x0001); w16(A.KeysHeldActive, 0x0001);
    w8(P + 0x10, 2); w32(P + 0x4C, 0x10000); tick(1);
    tick(1, () => { w8(P + 0x10, 0); w32(P + 0x4C, 0); });
    check('D4 holding jump: minimum bounce (3 px/frame -> 6 frames)', ram8(RMO.BFRAMES) === 6);
    w16(A.KeysHeldActive, 0);
    // ceiling cancels after frame 2
    tick(1, () => { w8(P + 0x10, 2); }); tick(1, () => { w8(P + 0x10, 2); w8(P + 0x13, 0x20); });
    check('D5 ceiling bump ends the bounce', ram8(RMO.BFRAMES) === 0); w8(P + 0x13, 0);
    // hard landing state 4 is cleared, damage cancels
    w8(P + 0x10, 2); w32(P + 0x4C, 0x60000); tick(1);
    tick(1, () => { w8(P + 0x10, 0); w32(P + 0x4C, 0); w8(P + 0x0A, 4); });
    check('D6 hard-landing state 4 reset to 0 on bounce', r8(P + 0x0A) === 0 && ram8(RMO.BFRAMES) === 18);
    tick(1, () => { w8(P + 0x10, 2); }); tick(1, () => { w8(P + 0x10, 2); w8(A.JustDamaged, 1); });
    check('D7 taking damage ends the bounce', ram8(RMO.BFRAMES) === 0); w8(A.JustDamaged, 0);
    w8(P + 0x10, 2); w32(P + 0x4C, 0x60000); tick(1);
    tick(1, () => { w8(P + 0x10, 0); w32(P + 0x4C, 0); });
    tick(1, () => { w8(P + 0x10, 2); }); tick(1, () => { w8(P + 0x10, 6); });
    check('D8 double jump (0x04) ends the forced rise', ram8(RMO.BFRAMES) === 0);
    // boss dies mid-bounce -> bounce stops
    w8(P + 0x10, 2); w32(P + 0x4C, 0x60000); tick(1);
    tick(1, () => { w8(P + 0x10, 0); w32(P + 0x4C, 0); });
    world({ list: BAL, bflags: 0x40 }); tick(1, () => { w8(P + 0x10, 2); w32(P + 0x4C, 0x1000); });
    check('D9 Balore defeated mid-bounce: bounce cleared, speed left alone', ram8(RMO.BFRAMES) === 0 && s32(r32(P + 0x4C)) === 0x1000);
  } else check('D0 bouncy mode resolved for Balore', false, 'mode ' + ram8(RMO.MODE));
}

// ------------------------------------------------------------------------------------------------ E. random pick
if (MODE & 0x80) {
  const seen = new Set(); playerReset();
  for (let i = 0; i < 64; i++) { world({ list: i & 1 ? GA : BAL }); tick(1); seen.add(ram8(RMO.MODE)); }
  check('E1 pick-one mode yields only windy(1)/bouncy(2), both seen', [...seen].every((m) => m === 1 || m === 2) && seen.size === 2, [...seen].join(','));
}

// ------------------------------------------------------------------------------------------------ F. SetInputOverride stub (vanilla body runs)
if (!LOCK_HOOK) console.log('SKIP F1-F2 (built without RM_LOCK_HOOK)');
else {
  w8(A.InputLock, 0x01); w16(A.KeysHeldActive, 0x0123);
  w32(A.FrameCounter, 4242);
  const r1 = call(0x080009A1, [1, 0]);
  check('F1 stub records the frame and the vanilla body still runs (returns 1, level 1 set, keys forced 0)',
    ram32(RMO.LASTOVR) === 4242 && r1.r0 === 1 && r8(A.InputLock) === ((1 << 2) | 1) && r16(A.KeysHeldActive) === 0 && r1.preserved,
    `stamp ${ram32(RMO.LASTOVR)} r0 ${r1.r0} lock ${H(r8(A.InputLock))}`);
  w8(A.InputLock, (1 << 2) | 1); w32(A.FrameCounter, 4243);
  const r2 = call(0x080009A1, [3, 0x10]);
  check('F2 request with a higher number than the current override is refused by vanilla (returns 0) but still stamped', r2.r0 === 0 && ram32(RMO.LASTOVR) === 4243 && r8(A.InputLock) === ((1 << 2) | 1));
}

// ------------------------------------------------------------------------------------------------ G. dispatcher
{
  hudCalls = []; world({ list: GA });
  R[4] = 0x11111111; R[5] = 0x22222222; R[6] = 0x33333333; R[7] = 0x44444444;
  const r = call(S('rm_test_dispatch'), [0x0200103C]);
  check('G1 dispatcher calls HPDisplayUpdate(entity) first and preserves r4-r7', hudCalls.length === 1 && hudCalls[0] === 0x0200103C && r.preserved);
}

// ------------------------------------------------------------------------------------------------ H. cost per frame
{
  playerReset(); world({ list: GA }); tick(1); tick(100);
  let s0 = steps; tick(100, () => { w32(P + 0x48, 0); }); const active = (steps - s0) / 100;
  world({ list: listOf(0x0850F0B4) }); tick(1); s0 = steps; tick(100); const idle = (steps - s0) / 100;
  check(`H1 per-frame cost: ${active} Thumb instructions in an active boss room, ${idle} in other rooms (budget 300)`, active < 300 && idle < 100);
}

console.log(`\n${pass} passed, ${fail} failed (mode ${MODE}, ${steps} Thumb instructions executed)`);
process.exit(fail ? 1 : 0);
