// Test helper: a small Thumb (ARMv4T) interpreter over a ROM image and a sparse RAM, for running the DiamondSoul
// modules' assembled bytes in unit tests (the same model as tests/diamond-jbx.test.ts's, plus LDMIA / STMIA, the
// sp-relative loads and stores, `add rd, sp|pc, #imm` and `add sp, #imm`, a stack-pointer log of every call into a
// stand-in, and a configurable range of code it may execute). Calls into the game land on a stand-in (`on`): it does
// what the test needs and returns; `ret` leaves junk in r1-r3 and r12, as the calling convention allows. Writes into
// the ROM, unaligned accesses, ARM-mode branches and code outside the allowed ranges fail.

export const GBA = 0x08000000;
/** The address a model run returns to when the test gives no lr of its own (it stops there). */
export const MODEL_RET = 0x0bad0000;

export type ThumbHandler = (m: ThumbModel) => void;
const H = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

export class ThumbModel {
  r = new Array<number>(16).fill(0);
  N = false;
  Z = false;
  C = false;
  V = false;
  pc = 0;
  ram = new Map<number, number>();
  /** Every call into a stand-in: its address, r0-r3, sp and lr at entry. */
  calls: { fn: number; r: number[]; sp: number; lr: number }[] = [];
  on = new Map<number, ThumbHandler>();
  stopped = false;
  steps = 0;
  /** `code`: the ranges [start, endExclusive) the model may execute (default: the DiamondSoul ROM block). */
  constructor(
    readonly rom: Uint8Array,
    readonly code: readonly (readonly [number, number])[] = [[0x087b0000, 0x087d0000]],
  ) {}
  rd8(a: number) {
    a >>>= 0;
    return a >= GBA && a < GBA + this.rom.length ? this.rom[a - GBA]! : (this.ram.get(a) ?? 0);
  }
  rd16(a: number) {
    if (a & 1) throw new Error(`unaligned halfword read ${H(a)} at ${H(this.pc)}`);
    return this.rd8(a) | (this.rd8(a + 1) << 8);
  }
  rd32(a: number) {
    if (a & 3) throw new Error(`unaligned word read ${H(a)} at ${H(this.pc)}`);
    return (this.rd16(a) | (this.rd16(a + 2) << 16)) >>> 0;
  }
  wr8(a: number, v: number) {
    a >>>= 0;
    if (a >= GBA && a < 0x0a000000) throw new Error(`write into the ROM at ${H(a)} (pc ${H(this.pc)})`);
    this.ram.set(a, v & 255);
  }
  wr16(a: number, v: number) {
    if (a & 1) throw new Error(`unaligned halfword write ${H(a)} at ${H(this.pc)}`);
    this.wr8(a, v);
    this.wr8(a + 1, v >>> 8);
  }
  wr32(a: number, v: number) {
    if (a & 3) throw new Error(`unaligned word write ${H(a)} at ${H(this.pc)}`);
    this.wr16(a, v & 0xffff);
    this.wr16(a + 2, v >>> 16);
  }
  /** Returns from a stand-in: pc = lr, `r0` (or junk) in r0, junk in r1-r3 and r12. */
  ret(r0?: number) {
    this.r[0] = r0 === undefined ? 0xdead0000 : r0 >>> 0;
    [this.r[1], this.r[2], this.r[3], this.r[12]] = [0xdead0001, 0xdead0002, 0xdead0003, 0xdead000c];
    this.pc = this.r[14]! & ~1;
  }
  private nz(v: number) {
    v >>>= 0;
    this.N = v >>> 31 === 1;
    this.Z = v === 0;
    return v;
  }
  private add(a: number, b: number, carry = 0) {
    const res = (a + b + carry) >>> 0;
    this.C = (a >>> 0) + (b >>> 0) + carry > 0xffffffff;
    this.V = ((a ^ res) & (b ^ res)) >>> 31 === 1;
    return this.nz(res);
  }
  private sub(a: number, b: number, carry = 1) {
    return this.add(a >>> 0, ~b >>> 0, carry);
  }
  private cond(c: number) {
    const { N, Z, C, V } = this;
    return [Z, !Z, C, !C, N, !N, V, !V, C && !Z, !C || Z, N === V, N !== V, !Z && N === V, Z || N !== V, true][c]!;
  }
  private bx(target: number) {
    if (!(target & 1)) throw new Error(`bx into ARM code at ${H(target)} (pc ${H(this.pc)})`);
    return target & ~1;
  }
  private executable(pc: number) {
    return this.code.some(([s, e]) => pc >= s && pc < e);
  }
  /** Runs from `entry` until a stand-in stops it or the code returns to lr (MODEL_RET unless r14 is given). */
  run(entry: number, regs: Partial<Record<number, number>> = {}, maxSteps = 200_000) {
    this.stopped = false;
    for (const [i, v] of Object.entries(regs)) this.r[Number(i)] = v! >>> 0;
    if (regs[13] === undefined) this.r[13] = 0x03007e00;
    if (regs[14] === undefined) this.r[14] = MODEL_RET | 1;
    this.pc = entry & ~1;
    for (let n = 0; n < maxSteps; n++) {
      if (this.stopped || this.pc === MODEL_RET) return this;
      const h = this.on.get(this.pc);
      if (h) {
        this.calls.push({ fn: this.pc, r: this.r.slice(0, 4), sp: this.r[13]!, lr: this.r[14]! });
        h(this);
        continue;
      }
      if (!this.executable(this.pc)) throw new Error(`a call into the game at ${H(this.pc)} without a stand-in`);
      this.step();
      this.steps++;
    }
    throw new Error(`no return after ${maxSteps} steps (pc ${H(this.pc)})`);
  }
  private step() {
    const r = this.r;
    const pc = this.pc;
    const op = this.rd16(pc);
    let next = pc + 2;
    const lo3 = op & 7;
    const mid3 = (op >> 3) & 7;
    if (op >>> 13 === 0) {
      if (((op >> 11) & 3) !== 3) {
        const kind = (op >> 11) & 3;
        const n = (op >> 6) & 31;
        const v = r[mid3]!;
        let res: number;
        if (kind === 0) {
          if (n) this.C = ((v >>> (32 - n)) & 1) === 1;
          res = n ? v << n : v;
        } else if (kind === 1) {
          const s = n || 32;
          this.C = ((v >>> (s - 1)) & 1) === 1;
          res = s === 32 ? 0 : v >>> s;
        } else {
          const s = n || 32;
          this.C = (((v | 0) >> Math.min(s - 1, 31)) & 1) === 1;
          res = (v | 0) >> Math.min(s, 31);
        }
        r[lo3] = this.nz(res);
      } else {
        const b = (op >> 10) & 1 ? (op >> 6) & 7 : r[(op >> 6) & 7]!;
        r[lo3] = (op >> 9) & 1 ? this.sub(r[mid3]!, b) : this.add(r[mid3]!, b);
      }
    } else if (op >>> 13 === 1) {
      const rd = (op >> 8) & 7;
      const imm = op & 255;
      const kind = (op >> 11) & 3;
      if (kind === 0) r[rd] = this.nz(imm);
      else if (kind === 1) this.sub(r[rd]!, imm);
      else if (kind === 2) r[rd] = this.add(r[rd]!, imm);
      else r[rd] = this.sub(r[rd]!, imm);
    } else if ((op & 0xfc00) === 0x4000) {
      const a = r[lo3]!;
      const b = r[mid3]!;
      const s = b & 255;
      switch ((op >> 6) & 15) {
        case 0: r[lo3] = this.nz(a & b); break;
        case 1: r[lo3] = this.nz(a ^ b); break;
        case 2: if (s) { this.C = s <= 32 ? ((a >>> (32 - s)) & 1) === 1 : false; } r[lo3] = this.nz(s >= 32 ? 0 : a << s); break;
        case 3: if (s) { this.C = s <= 32 ? ((a >>> (s - 1)) & 1) === 1 : false; } r[lo3] = this.nz(s >= 32 ? 0 : a >>> s); break;
        case 4: if (s) { this.C = (((a | 0) >> Math.min(s - 1, 31)) & 1) === 1; } r[lo3] = this.nz((a | 0) >> Math.min(s, 31)); break;
        case 5: r[lo3] = this.add(a, b, this.C ? 1 : 0); break;
        case 6: r[lo3] = this.sub(a, b, this.C ? 1 : 0); break;
        case 8: this.nz(a & b); break;
        case 9: r[lo3] = this.sub(0, b); break;
        case 10: this.sub(a, b); break;
        case 11: this.add(a, b); break;
        case 12: r[lo3] = this.nz(a | b); break;
        case 13: r[lo3] = this.nz(Math.imul(a, b)); break;
        case 14: r[lo3] = this.nz(a & ~b); break;
        case 15: r[lo3] = this.nz(~b); break;
        default: throw new Error(`unexpected ALU opcode ${op.toString(16)} at ${H(pc)}`);
      }
    } else if ((op & 0xfc00) === 0x4400) {
      const rd = lo3 | ((op >> 4) & 8);
      const rs = mid3 | ((op >> 3) & 8);
      const val = (i: number) => (i === 15 ? pc + 4 : r[i]!);
      const kind = (op >> 8) & 3;
      if (kind === 0) r[rd] = (val(rd) + val(rs)) >>> 0;
      else if (kind === 1) this.sub(val(rd), val(rs));
      else if (kind === 2) r[rd] = val(rs);
      else next = this.bx(val(rs));
      if (kind !== 1 && kind !== 3 && rd === 15) throw new Error(`pc written by a hi-register op at ${H(pc)}`);
    } else if ((op & 0xf800) === 0x4800) {
      r[(op >> 8) & 7] = this.rd32(((pc + 4) & ~3) + (op & 255) * 4);
    } else if ((op & 0xf000) === 0x5000) {
      const a = (r[mid3]! + r[(op >> 6) & 7]!) >>> 0;
      switch ((op >> 9) & 7) {
        case 0: this.wr32(a, r[lo3]!); break;
        case 1: this.wr16(a, r[lo3]! & 0xffff); break;
        case 2: this.wr8(a, r[lo3]!); break;
        case 3: r[lo3] = ((this.rd8(a) << 24) >> 24) >>> 0; break;
        case 4: r[lo3] = this.rd32(a); break;
        case 5: r[lo3] = this.rd16(a); break;
        case 6: r[lo3] = this.rd8(a); break;
        case 7: r[lo3] = ((this.rd16(a) << 16) >> 16) >>> 0; break;
      }
    } else if ((op & 0xe000) === 0x6000) {
      const off = (op >> 6) & 31;
      const byte = (op >> 12) & 1;
      const a = (r[mid3]! + (byte ? off : off * 4)) >>> 0;
      if ((op >> 11) & 1) r[lo3] = byte ? this.rd8(a) : this.rd32(a);
      else if (byte) this.wr8(a, r[lo3]!);
      else this.wr32(a, r[lo3]!);
    } else if ((op & 0xf000) === 0x8000) {
      const a = (r[mid3]! + ((op >> 6) & 31) * 2) >>> 0;
      if ((op >> 11) & 1) r[lo3] = this.rd16(a);
      else this.wr16(a, r[lo3]! & 0xffff);
    } else if ((op & 0xf000) === 0x9000) {
      // ldr / str rd, [sp, #imm8 * 4]
      const a = (r[13]! + (op & 255) * 4) >>> 0;
      if ((op >> 11) & 1) r[(op >> 8) & 7] = this.rd32(a);
      else this.wr32(a, r[(op >> 8) & 7]!);
    } else if ((op & 0xf000) === 0xa000) {
      // add rd, pc|sp, #imm8 * 4
      r[(op >> 8) & 7] = ((op >> 11) & 1 ? r[13]! + (op & 255) * 4 : ((pc + 4) & ~3) + (op & 255) * 4) >>> 0;
    } else if ((op & 0xff00) === 0xb000) {
      // add / sub sp, #imm7 * 4
      const imm = (op & 127) * 4;
      r[13] = ((op >> 7) & 1 ? r[13]! - imm : r[13]! + imm) >>> 0;
    } else if ((op & 0xf600) === 0xb400) {
      const list = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i));
      if ((op >> 11) & 1) {
        for (const i of list) r[i] = this.pop();
        if (op & 0x100) next = this.bx(this.pop() | 1);
      } else {
        const vals = [...list.map((i) => r[i]!), ...(op & 0x100 ? [r[14]!] : [])];
        r[13] = (r[13]! - 4 * vals.length) >>> 0;
        vals.forEach((v, i) => this.wr32(r[13]! + 4 * i, v));
      }
    } else if ((op & 0xf000) === 0xc000) {
      // ldmia / stmia rb!, {rlist}
      const rb = (op >> 8) & 7;
      const list = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i));
      if (!list.length) throw new Error(`empty register list at ${H(pc)}`);
      let a = r[rb]!;
      const load = (op >> 11) & 1;
      if (!load && list.includes(rb) && list[0] !== rb) throw new Error(`stmia with its base register not first at ${H(pc)}`);
      for (const i of list) {
        if (load) r[i] = this.rd32(a);
        else this.wr32(a, r[i]!);
        a = (a + 4) >>> 0;
      }
      if (!(load && list.includes(rb))) r[rb] = a;
    } else if ((op & 0xf000) === 0xd000) {
      const c = (op >> 8) & 15;
      if (c >= 14) throw new Error(`unexpected opcode ${op.toString(16)} at ${H(pc)}`);
      if (this.cond(c)) next = pc + 4 + ((op << 24) >> 23);
    } else if ((op & 0xf800) === 0xe000) {
      next = pc + 4 + ((op << 21) >> 20);
    } else if ((op & 0xf800) === 0xf000) {
      const lo = this.rd16(pc + 2);
      if ((lo & 0xf800) !== 0xf800) throw new Error(`bad bl at ${H(pc)}`);
      r[14] = (pc + 4) | 1;
      next = pc + 4 + ((((op & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1));
    } else throw new Error(`unexpected opcode ${op.toString(16)} at ${H(pc)}`);
    this.pc = next >>> 0;
  }
  pop(): number {
    const v = this.rd32(this.r[13]!);
    this.r[13] = (this.r[13]! + 4) >>> 0;
    return v;
  }
}
