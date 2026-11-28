// Thumb (ARMv4T) pieces the relink adapter writes: the long-jump stubs at vanilla addresses, the long-call veneers
// in DiamondSoul space, and the "vanilla entry" thunks that run the instructions a stub displaced and jump back.
// Encodings are those of the ARM7TDMI Thumb instruction set; docs/re/fuse-patches.md section 6.4 for Fuse's own
// `append redirect` stubs, which the r0-r12 forms reproduce byte for byte.

/** How a redirect stub at a vanilla address reaches its target. */
export type StubKind = 'r0' | 'r1' | 'r2' | 'r3' | 'r4' | 'r5' | 'r6' | 'r7' | 'r8' | 'r9' | 'r10' | 'r11' | 'r12' | 'preserve';

export const STUB_KINDS: readonly StubKind[] = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11', 'r12', 'preserve'];

const u16 = (out: number[], v: number): void => {
  out.push(v & 0xff, (v >>> 8) & 0xff);
};
const u32 = (out: number[], v: number): void => {
  out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
};

// ------------------------------------------------------------------------------------------------ encoders
export const T = {
  /** ldr Rd, [pc, #imm] (imm multiple of 4, 0..1020). */
  ldrPc: (rd: number, imm: number): number => 0x4800 | (rd << 8) | (imm >>> 2),
  /** bx Rm (any register). */
  bx: (rm: number): number => 0x4700 | (rm << 3),
  /** mov Rd, Rs (high-register form). */
  movHi: (rd: number, rs: number): number => 0x4600 | ((rd & 8) << 4) | ((rs & 8) << 3) | ((rs & 7) << 3) | (rd & 7),
  pushR0: 0xb401,
  popR0: 0xbc01,
  pushR0R1: 0xb403,
  /** str r0, [sp, #4] */
  strR0Sp4: 0x9001,
  popR0Pc: 0xbd01,
  nop: 0x46c0,
  /** b<cond> with a byte offset from the instruction (offset - 4 must fit -256..254). */
  bcond: (cond: number, from: number, to: number): number => {
    const d = to - (from + 4);
    if (d < -256 || d > 254 || (d & 1)) throw new Error(`b<cond> out of range (${d})`);
    return 0xd000 | (cond << 8) | ((d >> 1) & 0xff);
  },
  /** bl: [hi, lo] for a branch from `from` to `to`. */
  bl: (from: number, to: number): [number, number] => {
    const d = (to - (from + 4)) | 0;
    if (d < -0x400000 || d >= 0x400000) throw new Error(`bl out of range (${d})`);
    return [0xf000 | ((d >> 12) & 0x7ff), 0xf800 | ((d >> 1) & 0x7ff)];
  },
};

/** The Thumb BL target encoded at `addr` (hi, lo halfwords), or null when it is not a BL pair. */
export function blTarget(hi: number, lo: number, addr: number): number | null {
  if ((hi & 0xf800) !== 0xf000 || (lo & 0xf800) !== 0xf800) return null;
  return (addr + 4 + ((((hi & 0x7ff) << 21) | ((lo & 0x7ff) << 10)) >> 9)) | 0;
}

// ------------------------------------------------------------------------------------------------ stubs
/** Bytes a stub of this kind takes at `addr` (Fuse's AppendLink sizes for r0-r12). */
export function stubSize(kind: StubKind, addr: number): number {
  const odd = (addr & 3) !== 0;
  if (kind === 'preserve') return odd ? 14 : 12;
  const n = Number(kind.slice(1));
  if (n <= 7) return odd ? 10 : 8;
  return odd ? 14 : 16;
}

/**
 * A long jump at `addr` to `target` (Thumb; bit 0 is set here). Forms:
 *   * r0-r7 (Fuse's `append redirect ADDR Rn`): ldr Rn,[pc]; bx Rn; [pad]; .word target  (8 / 10 bytes) - Rn must be
 *     dead at `addr` (at a function entry: a register the function does not take as an argument);
 *   * r8-r12: push {r0}; ldr r0,[pc]; mov Rn,r0; pop {r0}; bx Rn; [pad]; .word target  (16 / 14 bytes);
 *   * preserve: push {r0,r1}; ldr r0,[pc]; str r0,[sp,#4]; pop {r0,pc}; [pad]; .word target  (12 / 14 bytes) - keeps
 *     every register, the flags and lr (pop {pc} does not change state on ARMv4T: the target must be Thumb code).
 * `addr` must be halfword aligned.
 */
export function encodeStub(kind: StubKind, addr: number, target: number): Uint8Array {
  if (addr & 1) throw new Error('stub address must be halfword aligned');
  const t = (target | 1) >>> 0;
  const out: number[] = [];
  const odd = (addr & 3) !== 0;
  if (kind === 'preserve') {
    // ldr at addr+2: pc = (addr+6) & ~3; the literal is at addr+8 (aligned) or addr+10 (addr = 2 mod 4): offset 4 either way
    u16(out, T.pushR0R1);
    u16(out, T.ldrPc(0, 4));
    u16(out, T.strR0Sp4);
    u16(out, T.popR0Pc);
    if (odd) u16(out, 0);
    u32(out, t);
    return Uint8Array.from(out);
  }
  const n = Number(kind.slice(1));
  if (n <= 7) {
    u16(out, T.ldrPc(n, odd ? 4 : 0));
    u16(out, T.bx(n));
    if (odd) u16(out, 0);
    u32(out, t);
  } else {
    u16(out, T.pushR0);
    u16(out, T.ldrPc(0, odd ? 4 : 8));
    u16(out, T.movHi(n, 0));
    u16(out, T.popR0);
    u16(out, T.bx(n));
    if (!odd) u16(out, 0);
    u32(out, t);
  }
  return Uint8Array.from(out);
}

/** A long-call veneer (4-byte aligned, 12 bytes): every register, the flags and lr kept (the caller's bl set lr). */
export const VENEER_SIZE = 12;
export function encodeVeneer(target: number): Uint8Array {
  return encodeStub('preserve', 0, target);
}

/** The target a stub (or veneer) at `addr` jumps to, or null when the bytes are not one of the forms above. */
export function stubTarget(bytes: Uint8Array, addr: number): number | null {
  const w =(i: number) => (bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24)) >>> 0;
  if (bytes.length < 8) return null;
  for (const kind of STUB_KINDS) {
    const enc = encodeStub(kind, addr, 0);
    const n = enc.length;
    if (bytes.length < n) continue;
    let same = true;
    for (let i = 0; i < n - 4 && same; i++) if (bytes[i] !== enc[i]) same = false;
    if (same) return w(n - 4);
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ relocation of displaced instructions
export class DisplacedInstructionError extends Error {}

/** One instruction of the vanilla code a stub displaces, classified for relocation. */
export type Displaced =
  | { kind: 'plain'; addr: number; hw: number }
  | { kind: 'ldrPc'; addr: number; rd: number; literal: number }
  | { kind: 'adr'; addr: number; rd: number; value: number }
  | { kind: 'bcond'; addr: number; cond: number; target: number }
  | { kind: 'b'; addr: number; target: number }
  | { kind: 'bl'; addr: number; target: number };

/**
 * Decodes the `len` bytes at `addr` into relocatable instructions. Refused (DisplacedInstructionError): an
 * instruction that reads or writes pc as a register (add/mov/cmp with pc, bx pc), a BL pair cut by the end of
 * the range, undefined encodings.
 */
export function decodeDisplaced(read16: (addr: number) => number, addr: number, len: number): Displaced[] {
  const out: Displaced[] = [];
  const end = addr + len;
  let a = addr;
  const hex = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
  while (a < end) {
    const hw = read16(a);
    const top5 = hw >>> 11;
    if (hw >= 0x4400 && hw < 0x4800) {
      const op = (hw >> 8) & 3;
      const rs = ((hw >> 3) & 7) | ((hw >> 3) & 8);
      const rd = (hw & 7) | ((hw >> 4) & 8);
      if (rs === 15 || (op !== 3 && rd === 15)) throw new DisplacedInstructionError(`${hex(a)}: a high-register instruction that uses pc cannot be moved`);
      out.push({ kind: 'plain', addr: a, hw });
    } else if (top5 === 0b01001) {
      const rd = (hw >> 8) & 7;
      out.push({ kind: 'ldrPc', addr: a, rd, literal: ((a + 4) & ~3) + (hw & 0xff) * 4 });
    } else if ((hw & 0xf800) === 0xa000) {
      out.push({ kind: 'adr', addr: a, rd: (hw >> 8) & 7, value: ((a + 4) & ~3) + (hw & 0xff) * 4 });
    } else if (hw >= 0xb000 && hw < 0xc000) {
      // add/sub sp, push, pop are position independent; anything else in this group is not ARMv4T
      const ok = (hw & 0xff00) === 0xb000 || (hw & 0xfe00) === 0xb400 || (hw & 0xfe00) === 0xbc00;
      if (!ok) throw new DisplacedInstructionError(`${hex(a)}: undefined instruction 0x${hw.toString(16)}`);
      out.push({ kind: 'plain', addr: a, hw });
    } else if ((hw & 0xf000) === 0xd000) {
      const cond = (hw >> 8) & 0xf;
      if (cond === 0xe) throw new DisplacedInstructionError(`${hex(a)}: undefined instruction 0x${hw.toString(16)}`);
      if (cond === 0xf) out.push({ kind: 'plain', addr: a, hw }); // swi
      else out.push({ kind: 'bcond', addr: a, cond, target: (a + 4 + (((hw & 0xff) << 24) >> 23)) | 0 });
    } else if (top5 === 0b11100) {
      out.push({ kind: 'b', addr: a, target: (a + 4 + (((hw & 0x7ff) << 21) >> 20)) | 0 });
    } else if (top5 === 0b11110) {
      if (a + 4 > end) throw new DisplacedInstructionError(`${hex(a)}: the stub would cut a BL in half`);
      const t = blTarget(hw, read16(a + 2), a);
      if (t === null) throw new DisplacedInstructionError(`${hex(a)}: a BL prefix without its second half`);
      out.push({ kind: 'bl', addr: a, target: t });
      a += 4;
      continue;
    } else if (top5 === 0b11101 || top5 === 0b11111) {
      throw new DisplacedInstructionError(`${hex(a)}: undefined instruction 0x${hw.toString(16)}`);
    } else {
      out.push({ kind: 'plain', addr: a, hw });
    }
    a += 2;
  }
  return out;
}

/**
 * The thunk that runs displaced instructions at `base` (4-byte aligned) and continues at `resume` in the vanilla
 * code: position-independent instructions are copied, pc-relative loads read a copy of their literal from the
 * thunk's pool, `add Rd, pc` loads its value, a conditional branch becomes the inverted branch over a long jump, an
 * unconditional branch a long jump, a BL a BL to `veneer(target)` (a long-call veneer in BL range). Every long jump
 * keeps all registers and the flags (push/ldr/str/pop). `read32` reads literals from the input ROM.
 */
export function assembleThunk(
  base: number,
  displaced: readonly Displaced[],
  resume: number,
  read32: (addr: number) => number,
  veneer: (target: number) => number,
): Uint8Array {
  if (base & 3) throw new Error('thunk base must be 4-byte aligned');
  // pass 1: items with sizes; literals go to a pool after the code
  type Item = { hw: number } | { lit: number; rd: number; jump: boolean } | { bl: number } | { skip: number; cond: number };
  const items: Item[] = [];
  const longJump = (target: number) => {
    items.push({ hw: T.pushR0R1 }, { lit: (target | 1) >>> 0, rd: 0, jump: true }, { hw: T.strR0Sp4 }, { hw: T.popR0Pc });
  };
  for (const d of displaced) {
    switch (d.kind) {
      case 'plain':
        items.push({ hw: d.hw });
        break;
      case 'ldrPc':
        items.push({ lit: read32(d.literal) >>> 0, rd: d.rd, jump: false });
        break;
      case 'adr':
        items.push({ lit: d.value >>> 0, rd: d.rd, jump: false });
        break;
      case 'bcond':
        // b<!cond> over the 8-byte long jump
        items.push({ skip: 8, cond: d.cond ^ 1 });
        longJump(d.target);
        break;
      case 'b':
        longJump(d.target);
        break;
      case 'bl':
        items.push({ bl: d.target });
        break;
    }
  }
  longJump(resume);
  const size = (it: Item) => ('bl' in it ? 4 : 2);
  const codeLen = items.reduce((n, it) => n + size(it), 0);
  const poolAt = (codeLen + 3) & ~3;
  const pool: number[] = [];
  const out: number[] = [];
  let o = 0;
  for (const it of items) {
    const at = base + o;
    if ('hw' in it) u16(out, it.hw);
    else if ('skip' in it) u16(out, T.bcond(it.cond, at, at + 2 + it.skip));
    else if ('bl' in it) {
      const [hi, lo] = T.bl(at, veneer(it.bl));
      u16(out, hi);
      u16(out, lo);
    } else {
      const slot = pool.length;
      pool.push(it.lit);
      const lit = base + poolAt + slot * 4;
      const imm = lit - ((at + 4) & ~3);
      if (imm < 0 || imm > 1020) throw new Error('thunk literal out of range');
      u16(out, T.ldrPc(it.rd, imm));
    }
    o += size(it);
  }
  while (out.length < poolAt) u16(out, T.nop);
  for (const v of pool) u32(out, v);
  return Uint8Array.from(out);
}

/** Size of the thunk assembleThunk makes for these instructions (without reading the ROM). */
export function thunkSize(displaced: readonly Displaced[]): number {
  let code = 0;
  let lits = 0;
  for (const d of displaced) {
    if (d.kind === 'plain') code += 2;
    else if (d.kind === 'ldrPc' || d.kind === 'adr') {
      code += 2;
      lits++;
    } else if (d.kind === 'bcond') {
      code += 2 + 8;
      lits++;
    } else if (d.kind === 'b') {
      code += 8;
      lits++;
    } else code += 4;
  }
  code += 8;
  lits++;
  return ((code + 3) & ~3) + lits * 4;
}

/**
 * Thumb B / B<cond> instructions in [from, to) whose target lies strictly inside (lo, hi): code that would land in
 * the middle of a stub. Literal-pool words (the targets of `ldr Rd, [pc, #imm]` found from 1 KiB before `from`) are
 * skipped; other data decoded as instructions can still give a false alarm (the caller refuses on any hit, which is
 * the safe side).
 */
export function branchesInto(read16: (addr: number) => number, from: number, to: number, lo: number, hi: number): { at: number; target: number }[] {
  const literal = new Set<number>();
  for (let a = (from - 1024) & ~1; a < to; a += 2) {
    const hw = read16(a);
    if (hw >>> 11 === 0b01001) {
      const w = ((a + 4) & ~3) + (hw & 0xff) * 4;
      literal.add(w);
      literal.add(w + 2);
    }
  }
  const hits: { at: number; target: number }[] = [];
  for (let a = from & ~1; a < to; a += 2) {
    if (literal.has(a)) continue;
    const hw = read16(a);
    let t: number | null = null;
    if ((hw & 0xf000) === 0xd000 && ((hw >> 8) & 0xf) < 0xe) t = (a + 4 + (((hw & 0xff) << 24) >> 23)) | 0;
    else if (hw >>> 11 === 0b11100) t = (a + 4 + (((hw & 0x7ff) << 21) >> 20)) | 0;
    if (t !== null && t > lo && t < hi) hits.push({ at: a, target: t });
  }
  return hits;
}
