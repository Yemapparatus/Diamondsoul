#!/usr/bin/env node
// sw-sim.mjs - unit tests for the speed and weapon-per-kill prototypes (speed_mod.asm, weapon_kill.asm), run on
// the ASSEMBLED test ROM in a minimal ARMv4T Thumb interpreter. Prints PASS/FAIL lines; writes nothing.
//
//   node tools/re/diamond/proto/sw-sim.mjs --rom <test.gba> --spd-sym <speed.sym2> --wk-sym <weapon.sym2>
//
// <test.gba> is a pipeline output with BOTH test builds applied (speed_mod_testrom.asm, then
// weapon_kill_testrom.asm on its output; option blocks may be left at their defaults: the tests write their own
// configuration into the in-memory copy of the ROM). Vanilla functions the modules call are stubbed
// (entity update functions, EquipInitialItems, DisplayPickup, PlaySound, Rand, UMod). The QoL gear-reset routine,
// when present in the ROM (QoL "Reset gear on boss kill"), is EXECUTED for real to test the mirror option (B.6).
// The interpreter core (memory map + Thumb decoder) is copied from rm-sim.mjs (room-modifier tests).

import fs from 'node:fs';

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const romPath = opt('--rom'), spdSymPath = opt('--spd-sym'), wkSymPath = opt('--wk-sym');
if (!romPath || !spdSymPath || !wkSymPath) { console.log('usage: sw-sim.mjs --rom <test.gba> --spd-sym <sym2> --wk-sym <sym2>'); process.exit(2); }
const rom = Buffer.from(fs.readFileSync(romPath));
const sym = new Map();
for (const p of [spdSymPath, wkSymPath]) for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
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
  FrameCounter: 0x02000000, RngSeed: 0x02000008, GameState: 0x02000010, KeysHeld: 0x02000014, KeysPressed: 0x02000016,
  InputLock: 0x0200001B, MenuState: 0x02000064, CurRoom: 0x02000088, GameTime: 0x020000AC, BossFlags: 0x0200037E,
  WeaponEnt: 0x0201311C, Julius: 0x02013266, Weapon: 0x02013268, HP: 0x0201327A, Owned: 0x020132B4,
};
const SLOT = (i) => 0x020004E4 + i * 0x84;
const SPD_RAM = 0x0203F300, WK_RAM = 0x0203F340;
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); };
const romW8 = (a, v) => { rom[a - 0x08000000] = v & 0xFF; };
const romW32 = (a, v) => { rom.writeUInt32LE(v >>> 0, a - 0x08000000); };
const romR32 = (a) => rom.readUInt32LE(a - 0x08000000) >>> 0;
const preservedAll = [];
function run(addr, args) { R[4] = 0x44444444; R[5] = 0x55555555; R[6] = 0x66666666; R[7] = 0x77777777; const r = call(addr, args); preservedAll.push(r.preserved); return r; }

// ================================================================================================ A. speed module
const CFG = S('spd_config');
const ENTRY = S('spd_entity_call');
function spdConfig({ enabled = 1, flags = 0, budget = 0, classes = {}, comp = [], gate = [], room = [], excl = [] } = {}) {
  for (let i = 0; i < 0x10C; i++) if (i < 0x08 || i >= 0x18) romW8(CFG + i, 0);
  romW8(CFG + 0, enabled); romW8(CFG + 1, flags); romW8(CFG + 2, budget);
  romW8(CFG + 3, comp.length); romW8(CFG + 4, gate.length); romW8(CFG + 5, room.length); romW8(CFG + 6, excl.length);
  for (const [id, c] of Object.entries(classes)) romW8(CFG + 0x18 + Number(id), c);
  comp.forEach(([fn, owner], i) => { romW32(CFG + 0x8C + 8 * i, fn); romW8(CFG + 0x90 + 8 * i, owner); });
  gate.forEach(([owner, n, states], i) => { romW8(CFG + 0xCC + 8 * i, owner); romW8(CFG + 0xCD + 8 * i, n); states.forEach((s, k) => romW8(CFG + 0xCE + 8 * i + k, s)); });
  room.forEach(([ptr, owner], i) => { romW32(CFG + 0xEC + 8 * i, ptr); romW8(CFG + 0xF0 + 8 * i, owner); });
  excl.forEach((fn, i) => romW32(CFG + 0xFC + 4 * i, fn));
}
// update-function stubs: count calls per entity, optional side effect
const ZOMBIE_UPD = romR32(0x080E9644 + 1 * 0x24 + 4);      // enemy 1's DNA update (0x0807A9ED)
const GRAHAM_UPD = romR32(0x080E9644 + 0x6F * 0x24 + 4);   // 0x080D5DF5
const HANDS_UPD = 0x080D374D, FIREBALL_UPD = 0x080D5455, OTHER_UPD = 0x08053D11;
const calls = new Map();
let sideEffect = null;
for (const fn of [ZOMBIE_UPD, GRAHAM_UPD, HANDS_UPD, FIREBALL_UPD, OTHER_UPD]) {
  stubs.set(fn & ~1, () => { const e = R[0]; calls.set(e, (calls.get(e) || 0) + 1); if (sideEffect) sideEffect(e, fn); R[0] = 0xDEAD; R[1] = 0xDEAD; R[2] = 0xDEAD; R[3] = 0xDEAD; });
}
function ent(slot, { id = 1, upd = ZOMBIE_UPD, hp = 10, state = 0, f59 = 0 } = {}) {
  const e = SLOT(slot); for (let i = 0; i < 0x84; i++) w8(e + i, 0);
  w32(e, upd); w8(e + 0x10, slot); w8(e + 0x36, id); w16(e + 0x34, hp); w8(e + 0x0A, state); w8(e + 0x59, f59); return e;
}
let frame = 5000;
function world({ game = 4, hp = 100, room = 0x0850F58C } = {}) { w8(A.GameState, game); w16(A.HP, hp); w32(A.CurRoom, room); }
function frameSet(f) { frame = f; w32(A.FrameCounter, f); }
function updFrame(entities, n = 8) { // n frames, every entity once per frame like UpdateEntities
  calls.clear();
  for (let i = 0; i < n; i++) { frameSet(frame + 1); for (const e of entities) run(ENTRY, [e, r32(e)]); }
  return entities.map((e) => calls.get(e) || 0);
}
w32(SPD_RAM + 0x20, 0); world();

spdConfig({ classes: { 1: 0x04 } });
let e1 = ent(0x1B);
const a1 = updFrame([e1])[0];
check('A1 plus +50% (k=4): 12 updates in 8 frames', a1 === 12, String(a1));
check('A1b SPD RAM self-initialised (magic SPDS)', r32(SPD_RAM + 0x20) === 0x53445053);
spdConfig({ classes: { 1: 0x08 } });
check('A2 plus +100% (k=8): 16 updates in 8 frames', updFrame([e1])[0] === 16);
spdConfig({ classes: { 1: 0x84 } });
check('A3 minus -50% (k=4): 4 updates in 8 frames', updFrame([e1])[0] === 4);
spdConfig({ classes: { 1: 0x82 } });
check('A4 minus -25% (k=2): 6 updates in 8 frames', updFrame([e1])[0] === 6);
spdConfig({ classes: { 1: 0x04 }, enabled: 0 });
check('A5 module disabled: 8 updates', updFrame([e1])[0] === 8);
spdConfig({ classes: { 1: 0x04 } });
world({ game: 5 });
check('A6 not in game (GameState 5): 8 updates', updFrame([e1])[0] === 8);
world();
const pl = SLOT(0); w32(pl, ZOMBIE_UPD); w8(pl + 0x36, 1); w16(pl + 0x34, 10);
const pa = SLOT(0x49); w32(pa, ZOMBIE_UPD); w8(pa + 0x36, 1); w16(pa + 0x34, 10);
const a7 = updFrame([pl, pa]);
check('A7 player slot and particle slot 0x49 are never changed', a7[0] === 8 && a7[1] === 8, a7.join('/'));
let e2 = ent(0x1C, { upd: OTHER_UPD });
check('A8 enemy id with a class but a non-DNA update (special object / other part): 8', updFrame([e2])[0] === 8);
e1 = ent(0x1B, { hp: 0 });
check('A9 HP 0: 8 updates', updFrame([e1])[0] === 8);
e1 = ent(0x1B, { id: 2 });
check('A10 enemy without class (id 2): 8 updates', updFrame([e1])[0] === 8);
// guards on the extra update
e1 = ent(0x1B);
sideEffect = (e) => { w8(e + 0x59, r8(e + 0x59) | 8); };
const a11 = updFrame([e1], 8)[0];
check('A11 first update marks the entity for deletion: no extra update', a11 === 8, String(a11));
sideEffect = (e) => { w16(e + 0x34, 0); };
e1 = ent(0x1B); check('A12 first update kills it (HP 0): no extra update', updFrame([e1], 8)[0] === 8);
sideEffect = (e) => { w32(e, OTHER_UPD); };
e1 = ent(0x1B); const a13 = updFrame([e1], 1)[0];
sideEffect = null;
check('A13 first update switches the update function: no extra update with the new one', a13 === 1, String(a13));
sideEffect = () => { w16(A.HP, 0); };
e1 = ent(0x1B); world(); const a14 = updFrame([e1], 8)[0]; sideEffect = null; world();
check('A14 player dead after the first update: no extra update', a14 === 8, String(a14));
spdConfig({ classes: { 1: 0x84 } });
e1 = ent(0x1B, { f59: 8 }); check('A15 minus: an entity marked for deletion is never skipped', updFrame([e1])[0] === 8);
e1 = ent(0x1B, { hp: 0 }); check('A15b minus: a dead entity (HP 0) is never skipped', updFrame([e1])[0] === 8);
// budget
spdConfig({ classes: { 1: 0x08 }, budget: 2 });
const many = [ent(0x1B), ent(0x1C), ent(0x1D), ent(0x1E)];
const rb = updFrame(many, 1);
check('A16 budget 2: only 2 extra updates in one frame', rb.reduce((a, b) => a + b, 0) === 6, rb.join('/'));
check('A16b budget refills next frame', updFrame(many, 1).reduce((a, b) => a + b, 0) === 6);
// spread by slot
spdConfig({ classes: { 1: 0x01 }, flags: 1 });
const sp = [ent(0x1B), ent(0x1C)];
const pat = []; for (let i = 0; i < 8; i++) { frameSet(frame + 1); calls.clear(); for (const e of sp) run(ENTRY, [e, r32(e)]); pat.push(sp.map((e) => calls.get(e)).join('')); }
check('A17 spread by slot: the k=1 extra frame of slots 0x1B and 0x1C differ', pat.filter((x) => x === '21').length === 1 && pat.filter((x) => x === '12').length === 1, pat.join(' '));
// Graham: core gate, companions, room-wide, exclusion
const GROOM = 0x0851FD70;
spdConfig({ classes: { 0x6F: 0x04 }, comp: [[HANDS_UPD, 0x6F]], gate: [[0x6F, 3, [1, 0xE0, 0xF0]]], room: [[GROOM, 0x6F]], excl: [FIREBALL_UPD] });
world({ room: GROOM });
const core = ent(0x1B, { id: 0x6F, upd: GRAHAM_UPD, hp: 5000, state: 3 });
const hands = ent(0x1C, { id: 0, upd: HANDS_UPD, hp: 0 });
const body2 = ent(0x1D, { id: 0, upd: OTHER_UPD, hp: 900 });
const fire = ent(0x1E, { id: 0, upd: FIREBALL_UPD, hp: 1 });
let g = updFrame([core, hands, body2, fire]);
check('A18 Graham fight state 3: core, hands, other HP>0 entity in his room sped (12); fireballs not (8)', g.join('/') === '12/12/12/8', g.join('/'));
w8(core + 0x0A, 0xF0);
g = updFrame([core, hands, body2, fire]);
check('A19 Graham core in state 0xF0 (defeat sequence): nothing sped', g.join('/') === '8/8/8/8', g.join('/'));
w8(core + 0x0A, 3); w32(core, 0);
g = updFrame([hands, body2]);
check('A20 core absent (not classified for >2 frames): parts not sped', g.join('/') === '8/8', g.join('/'));
world({ room: 0x0850F58C }); w32(core, GRAHAM_UPD);
g = updFrame([core, body2]);
check('A21 outside Graham\'s room: only the core itself is sped', g.join('/') === '12/8', g.join('/'));
world();
// DEBUG toggle
spdConfig({ classes: { 1: 0x04 } }); e1 = ent(0x1B);
w16(A.KeysHeld, 0x0310); w16(A.KeysPressed, 0x0010); frameSet(frame + 1); run(ENTRY, [e1, r32(e1)]); w16(A.KeysHeld, 0); w16(A.KeysPressed, 0);
check('A22 DEBUG L+R+Right switches the module off', updFrame([e1])[0] === 8 && r8(SPD_RAM + 6) === 1);
w16(A.KeysHeld, 0x0310); w16(A.KeysPressed, 0x0010); frameSet(frame + 1); run(ENTRY, [e1, r32(e1)]); w16(A.KeysHeld, 0); w16(A.KeysPressed, 0);
check('A22b ... and on again', updFrame([e1])[0] === 12);
// cost (instructions executed by the module itself; stub updates count 0)
spdConfig({ classes: { 1: 0x04 } }); e1 = ent(0x1B); e2 = ent(0x1C, { id: 2 });
frameSet(frame + 1); run(ENTRY, [e1, r32(e1)]);
let s0 = steps; run(ENTRY, [pl, r32(pl)]); const fast = steps - s0;
s0 = steps; run(ENTRY, [e2, r32(e2)]); const unclassified = steps - s0;
s0 = steps; run(ENTRY, [e1, r32(e1)]); const classified = steps - s0;
check('A23 cost: non-room slot <= 6 instructions', fast <= 6, `non-room ${fast}, unclassified room entity ${unclassified}, classified ${classified} instructions per call`);

// ================================================================================================ B. weapon per boss kill
const WCFG = S('wk_config');
const WK_FRAME = S('wk_frame');
let equips = [], texts = [], sounds = [], rands = 0;
stubs.set(0x0804B26C, () => { equips.push([R[0], R[1]]); if (R[0] === 2) w8(A.Weapon, R[1]); });
stubs.set(0x0800EF98, () => { texts.push(R[0]); });
stubs.set(0x080D7910, () => { sounds.push(R[0]); });
stubs.set(0x08000A90, () => { rands++; R[0] = (0x00070000 * rands) >>> 0; });
stubs.set(0x080DAA00, () => { R[0] = (R[0] >>> 0) % R[1]; });
function wkConfig({ enabled = 1, mode = 0, flags = 0x03, kill = [0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1A, 0x1B], boss = {}, pool = [], mask = 0x9C77, sound = 0 } = {}) {
  for (let i = 0; i < 0x60; i++) romW8(WCFG + i, 0xFF);
  romW8(WCFG, enabled); romW8(WCFG + 1, mode); romW8(WCFG + 2, flags); romW8(WCFG + 3, pool.length);
  rom.writeUInt16LE(mask, WCFG + 4 - 0x08000000); rom.writeUInt16LE(sound, WCFG + 6 - 0x08000000);
  kill.forEach((w, k) => romW8(WCFG + 8 + k, w));
  for (const [b, w] of Object.entries(boss)) romW8(WCFG + 0x14 + Number(b), w);
  pool.forEach((w, i) => romW8(WCFG + 0x24 + i, w));
}
let gtime = 100000;
function wkWorld({ flags = 0, menu = 1, julius = 0, weaponEnt = 0, lock = 0, hp = 100 } = {}) {
  w8(A.GameState, 4); w8(A.MenuState, menu); w16(A.BossFlags, flags); w8(A.Julius, julius); w32(A.WeaponEnt, weaponEnt);
  w8(A.InputLock, lock); w16(A.HP, hp);
}
function wtick(n = 1, dT = 1) { for (let i = 0; i < n; i++) { frameSet(frame + 1); gtime += dT; w32(A.GameTime, gtime); run(WK_FRAME, [SLOT(0x16)]); } }
const reset = () => { equips = []; texts = []; sounds = []; };
w32(WK_RAM, 0); wkConfig(); wkWorld({ flags: 0x0802 }); for (let i = 0; i < 0x80; i++) w8(A.Owned + i, 0);
reset(); wtick();
check('B1 first call: kills already in the save count as handled (no grant)', equips.length === 0 && r16(WK_RAM + 4) === 0x0802 && r32(WK_RAM) === 0x5344574B);
w16(A.BossFlags, 0x0802 | 0x8000); reset(); wtick();
check('B2 Great Armor killed after 2 others: weapon of kill #3 (kill[2] = 0x12) equipped', equips.length === 1 && equips[0][0] === 2 && equips[0][1] === 0x12, JSON.stringify(equips));
check('B3 ownership set to 1', r8(A.Owned + 0x12) === 1);
const strId = rom.readUInt16LE(0x08506734 - 0x08000000 + rom.readUInt16LE(0x08505D3C - 0x08000000 + 0x12 * 28) * 2);
check('B4 pickup text with the weapon name string (123 + id)', texts.length === 1 && texts[0] === strId && strId === 123 + 0x12, String(texts));
reset(); wtick(5);
check('B5 nothing more while flags are unchanged', equips.length === 0);
for (const [label, w] of [['weapon swing active', { weaponEnt: 0x02001000 }], ['pause / menu state 6', { menu: 6 }], ['Julius mode', { julius: 1 }], ['input override (cutscene/door)', { lock: 4 }]]) {
  wkWorld({ flags: r16(A.BossFlags), ...w }); w16(A.BossFlags, r16(A.BossFlags) | 0x0400); reset(); wtick(3);
  const waited = equips.length === 0 && (r16(WK_RAM + 6) & 0x0400) !== 0;
  wkWorld({ flags: r16(A.BossFlags) }); wtick(1);
  check(`B6 ${label}: grant waits, then happens`, waited && equips.length === 1 && equips[0][1] === 0x13, JSON.stringify(equips));
  w16(A.BossFlags, r16(A.BossFlags) & ~0x0400); wtick(1);
}
wkConfig(); wkWorld({ flags: 0 }); w32(WK_RAM, 0); wtick();
w16(A.BossFlags, 0x0011); reset(); wtick(2);
check('B7 two bits at once: two grants on consecutive frames, k = 1 for both (each counts the other)', equips.length === 2 && equips[0][1] === 0x11 && equips[1][1] === 0x11, JSON.stringify(equips));
wkConfig(); wkWorld({ flags: 0x0010 }); w32(WK_RAM, 0); wtick();
w16(A.BossFlags, 0x0030); reset(); frameSet(frame + 1); gtime -= 5000; w32(A.GameTime, gtime); run(WK_FRAME, [0]);
check('B8 game time went back (save loaded): no grant, set adopted', equips.length === 0 && r16(WK_RAM + 4) === 0x0030);
w16(A.BossFlags, 0x0070); reset(); frameSet(frame + 30); gtime += 100000; w32(A.GameTime, gtime); run(WK_FRAME, [0]);
check('B9 game time jumped ahead (another save loaded): no grant', equips.length === 0);
w16(A.BossFlags, 0x0071); reset(); frameSet(frame + 400); gtime += 380; w32(A.GameTime, gtime); run(WK_FRAME, [0]); wtick();
check('B10 long freeze (400 frames without a hook call) then a new kill: granted', equips.length === 1 && equips[0][1] === 0x13, JSON.stringify(equips));
w16(A.BossFlags, 0x0073); reset(); frameSet(100); gtime += 10; w32(A.GameTime, gtime); run(WK_FRAME, [0]);
check('B10b frame counter went back (soft reset) with a plausible game time: no grant, set adopted', equips.length === 0 && r16(WK_RAM + 4) === 0x0073);
w16(A.BossFlags, 0x0071); wtick(1);
w16(A.BossFlags, 0x0171); reset(); wtick(2);
check('B11 Minotaur bit 0x0100 (not in mask): ignored', equips.length === 0);
w16(A.BossFlags, 0x01F1); reset(); wtick(2);
check('B12 Chaos bit 0x0080 (not in mask): ignored', equips.length === 0);
wkConfig({ mode: 1, boss: { 1: 0x2B, 6: 0x30 } }); wkWorld({ flags: 0 }); w32(WK_RAM, 0); wtick();
w16(A.BossFlags, 0x0040); reset(); wtick();
check('B13 mode by boss: Balore (bit 6) -> its weapon', equips.length === 1 && equips[0][1] === 0x30, JSON.stringify(equips));
w16(A.BossFlags, 0x0042); reset(); wtick();
check('B13b ... Death (bit 1) -> its weapon', equips.length === 1 && equips[0][1] === 0x2B);
wkConfig({ mode: 2, pool: [0x01, 0x02, 0x05] }); wkWorld({ flags: 0 }); w32(WK_RAM, 0); wtick();
rands = 0; w16(A.BossFlags, 0x0004); reset(); wtick();
check('B14 mode roll: Rand + UMod pick from the pool', rands === 1 && equips.length === 1 && [0x01, 0x02, 0x05].includes(equips[0][1]), JSON.stringify(equips));
wkConfig({ kill: [0xFF] }); wkWorld({ flags: 0 }); w32(WK_RAM, 0); wtick();
w16(A.BossFlags, 0x0010); reset(); wtick();
check('B15 table entry 0xFF: no change', equips.length === 0);
wkConfig({ flags: 0 }); wkWorld({ flags: 0 }); w32(WK_RAM, 0); wtick(); w8(A.Owned + 0x10, 3);
w16(A.BossFlags, 0x0010); reset(); wtick();
check('B16 flags 0: equip only (no text, inventory untouched)', equips.length === 1 && texts.length === 0 && r8(A.Owned + 0x10) === 3);
wkConfig({ flags: 0x04, sound: 0x123 }); wkWorld({ flags: 0 }); w32(WK_RAM, 0); wtick();
w16(A.BossFlags, 0x0010); reset(); wtick();
check('B17 sound flag plays the configured sound', sounds.length === 1 && sounds[0] === 0x123);
wkConfig(); wkWorld({ flags: 0x0010 }); w32(WK_RAM, 0); wtick();
reset(); w16(A.KeysHeld, 0x0340); w16(A.KeysPressed, 0x0040); wtick(); w16(A.KeysHeld, 0); w16(A.KeysPressed, 0); wtick();
check('B18 DEBUG L+R+Up: fake kill of the lowest missing boss (Graham, bit 0) -> weapon of kill #2', equips.length === 1 && equips[0][1] === 0x11 && r16(A.BossFlags) === 0x0010, JSON.stringify(equips));
wkConfig({ flags: 0x08 }); wkWorld({ flags: 0 }); w32(WK_RAM, 0); wtick();
const mir = WK_RAM + 0x14;
check('B19 mirror with no kills = ROM starters (0x08014576/7E/86)', r8(mir) === rom[0x14576] && r8(mir + 8) === rom[0x1457E] && r8(mir + 16) === rom[0x14586]);
w16(A.BossFlags, 0x8811); wtick(4);
check('B20 mirror after 4 kills (0x8811) = kill[3]', r8(mir) === 0x13, H(r8(mir)));
let lit = -1;
for (let a = 0x08113DF0; a < 0x08114B20; a += 4) if (romR32(a) === 0x08014576) { lit = a; break; }
if (lit < 0) console.log('SKIP B21 (no QoL gear reset in this ROM)');
else {
  let entry = -1;
  for (let p = lit - 0x40; p < lit; p += 2) { const hw = rom.readUInt16LE(p - 0x08000000); if ((hw & 0xF800) === 0x4800 && (((p + 4) & ~3) + (hw & 0xFF) * 4) === lit) entry = p - 4; }
  const okEntry = entry > 0 && rom.readUInt16LE(entry - 0x08000000) === 0xB504; // push {r2, lr}
  romW32(lit, mir);
  equips = []; call(entry | 1, []);
  check('B21 QoL gear reset re-pointed to the mirror equips mirror weapon/armor/accessory', okEntry && JSON.stringify(equips) === JSON.stringify([[2, 0x13], [0, rom[0x1457E]], [1, rom[0x14586]]]), `routine ${H(entry)} literal ${H(lit)} ${JSON.stringify(equips)}`);
}
wkConfig(); wkWorld({ flags: 0x0010 }); w32(WK_RAM, 0); wtick(2);
let s1 = steps; wtick(1); const idle = steps - s1;
w16(A.BossFlags, 0x0030); wtick(1); s1 = steps; w16(A.BossFlags, 0x0070); wtick(1); const grant = steps - s1;
check('B22 cost: idle wk_frame <= 70 instructions (test build incl. DEBUG keys)', idle <= 70, `idle ${idle}, frame with a grant ${grant} (stubbed vanilla calls count 0)`);
check('C1 every module call preserved r4-r7 and sp', preservedAll.every(Boolean), `${preservedAll.filter((x) => !x).length} violations of ${preservedAll.length}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
