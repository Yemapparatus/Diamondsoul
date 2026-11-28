// Relink adapter (src/engines/diamond/relinkAdapter): relink objects linked at fixed addresses, without relayout.
// Synthetic objects (the relink tests' ELF builder) on a synthetic ROM; a small Thumb interpreter runs the results,
// so the stubs, thunks (displaced instructions, pc-relative loads, adr, conditional branches, BLs) and veneers are
// checked by what they compute, not only by their bytes. No ROM needed. The SDK samples and Kaizo Graham against
// the original relinker: tests/diamond-relinkAdapter-sdk.test.ts.
import { describe, expect, it } from 'vitest';
import { buildElf, buildTar, le32, THUMB_BL_PLACEHOLDER, type BuildElf } from '../src/engines/fuse/relink/elf-builder';
import { parseElf32, type Elf32 } from '../src/engines/fuse/relink/elf32';
import {
  RelinkAdapterError,
  STUB_KINDS,
  assembleThunk,
  decodeDisplaced,
  encodeStub,
  linkFixed,
  stubSize,
  stubTarget,
  thunkSize,
  type FixedLinkOptions,
  type StubKind,
} from '../src/engines/diamond/relinkAdapter';
import { T } from '../src/engines/diamond/relinkAdapter/thumb';

const GBA = 0x08000000;
const REGION = { start: 0x087c8000, endExclusive: 0x087cc000 };
const STOP = 0x0ffffff0;

// ------------------------------------------------------------------------------------------------ a tiny Thumb CPU
/** Enough of the ARMv4T Thumb set for the synthetic functions, stubs, thunks and veneers below. */
class Thumb {
  r = new Int32Array(16);
  n = false;
  z = false;
  c = false;
  v = false;
  steps = 0;
  readonly ram = new Uint8Array(0x8000); // IWRAM 0x03000000: the stack
  constructor(readonly rom: Uint8Array) {}
  private mem(a: number): [Uint8Array, number] {
    a >>>= 0;
    if (a >= GBA && a < GBA + this.rom.length) return [this.rom, a - GBA];
    if (a >= 0x03000000 && a < 0x03008000) return [this.ram, a - 0x03000000];
    throw new Error(`bus error at 0x${a.toString(16)} (pc 0x${(this.r[15]! >>> 0).toString(16)})`);
  }
  rd8(a: number) {
    const [m, o] = this.mem(a);
    return m[o]!;
  }
  rd16(a: number) {
    const [m, o] = this.mem(a);
    return m[o]! | (m[o + 1]! << 8);
  }
  rd32(a: number) {
    const [m, o] = this.mem(a & ~3);
    return m[o]! | (m[o + 1]! << 8) | (m[o + 2]! << 16) | (m[o + 3]! << 24);
  }
  wr32(a: number, v: number) {
    const [m, o] = this.mem(a & ~3);
    m.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255], o);
  }
  private nz(x: number) {
    this.n = x < 0;
    this.z = x === 0;
  }
  private add(a: number, b: number) {
    const r = (a + b) | 0;
    this.c = (a >>> 0) + (b >>> 0) > 0xffffffff;
    this.v = ((a ^ r) & (b ^ r)) < 0;
    this.nz(r);
    return r;
  }
  private sub(a: number, b: number) {
    const r = (a - b) | 0;
    this.c = a >>> 0 >= b >>> 0;
    this.v = ((a ^ b) & (a ^ r)) < 0;
    this.nz(r);
    return r;
  }
  private cond(c: number): boolean {
    const { n, z, c: cf, v } = this;
    return [z, !z, cf, !cf, n, !n, v, !v, cf && !z, !cf || z, n === v, n !== v, !z && n === v, z || n !== v][c]!;
  }
  /** Calls `fn` (Thumb) with r0 = arg and lr = STOP; returns when it returns to STOP. */
  call(fn: number, arg: number, regs: Partial<Record<number, number>> = {}): number {
    this.r.fill(0);
    for (const [k, v] of Object.entries(regs)) this.r[Number(k)] = v!;
    this.r[0] = arg;
    this.r[13] = 0x03007f00;
    this.r[14] = STOP | 1;
    this.r[15] = fn & ~1;
    for (this.steps = 0; this.steps < 10000; this.steps++) {
      if ((this.r[15]! & ~1) >>> 0 === STOP) return this.r[0]!;
      this.step();
    }
    throw new Error('no return');
  }
  step() {
    const r = this.r;
    const pc = r[15]! >>> 0;
    const hw = this.rd16(pc);
    let next = pc + 2;
    const rd = hw & 7;
    const rs = (hw >> 3) & 7;
    if (hw < 0x0800) {
      const sh = (hw >> 6) & 31;
      r[rd] = r[rs]! << sh;
      this.nz(r[rd]!);
    } else if (hw < 0x1000) {
      const sh = (hw >> 6) & 31 || 32;
      r[rd] = sh === 32 ? 0 : r[rs]! >>> sh;
      this.nz(r[rd]!);
    } else if (hw >= 0x1800 && hw < 0x2000) {
      const x = (hw >> 6) & 7;
      const b = hw & 0x400 ? x : r[x]!;
      r[rd] = hw & 0x200 ? this.sub(r[rs]!, b) : this.add(r[rs]!, b);
    } else if (hw >= 0x2000 && hw < 0x4000) {
      const d = (hw >> 8) & 7;
      const imm = hw & 0xff;
      const op = (hw >> 11) & 3;
      if (op === 0) this.nz((r[d] = imm));
      else if (op === 1) this.sub(r[d]!, imm);
      else if (op === 2) r[d] = this.add(r[d]!, imm);
      else r[d] = this.sub(r[d]!, imm);
    } else if (hw >= 0x4000 && hw < 0x4400) {
      const op = (hw >> 6) & 15;
      if (op === 0xa) this.sub(r[rd]!, r[rs]!);
      else if (op === 0xc) this.nz((r[rd] = r[rd]! | r[rs]!));
      else if (op === 0x0) this.nz((r[rd] = r[rd]! & r[rs]!));
      else throw new Error(`ALU op ${op}`);
    } else if (hw >= 0x4400 && hw < 0x4800) {
      const op = (hw >> 8) & 3;
      const s = ((hw >> 3) & 7) | ((hw >> 3) & 8);
      const d = (hw & 7) | ((hw >> 4) & 8);
      const val = s === 15 ? pc + 4 : r[s]!;
      if (op === 0) r[d] = (r[d]! + val) | 0;
      else if (op === 1) this.sub(r[d]!, val);
      else if (op === 2) {
        if (d === 15) next = val & ~1;
        else r[d] = val;
      } else {
        if (!(val & 1)) throw new Error('bx to ARM');
        next = val & ~1;
      }
    } else if (hw >= 0x4800 && hw < 0x5000) {
      r[(hw >> 8) & 7] = this.rd32(((pc + 4) & ~3) + (hw & 0xff) * 4);
    } else if (hw >= 0x6000 && hw < 0x8000) {
      const byte = hw & 0x1000;
      const load = hw & 0x800;
      const off = ((hw >> 6) & 31) * (byte ? 1 : 4);
      const a = (r[rs]! + off) >>> 0;
      if (!load) throw new Error('str imm not needed');
      r[rd] = byte ? this.rd8(a) : this.rd32(a);
    } else if (hw >= 0x9000 && hw < 0xa000) {
      const d = (hw >> 8) & 7;
      const a = r[13]! + (hw & 0xff) * 4;
      if (hw & 0x800) r[d] = this.rd32(a);
      else this.wr32(a, r[d]!);
    } else if (hw >= 0xa000 && hw < 0xb000) {
      const d = (hw >> 8) & 7;
      r[d] = hw & 0x800 ? r[13]! + (hw & 0xff) * 4 : ((pc + 4) & ~3) + (hw & 0xff) * 4;
    } else if ((hw & 0xff00) === 0xb000) {
      r[13] = r[13]! + (hw & 0x80 ? -1 : 1) * (hw & 0x7f) * 4;
    } else if ((hw & 0xfe00) === 0xb400) {
      const list = [...Array(8).keys()].filter((i) => hw & (1 << i));
      if (hw & 0x100) list.push(14);
      r[13] = r[13]! - 4 * list.length;
      list.forEach((reg, i) => this.wr32(r[13]! + 4 * i, r[reg]!));
    } else if ((hw & 0xfe00) === 0xbc00) {
      const list = [...Array(8).keys()].filter((i) => hw & (1 << i));
      if (hw & 0x100) list.push(15);
      list.forEach((reg, i) => {
        const v = this.rd32(r[13]! + 4 * i);
        if (reg === 15) next = v & ~1; // ARMv4T: pop {pc} stays in Thumb state
        else r[reg] = v;
      });
      r[13] = r[13]! + 4 * list.length;
    } else if ((hw & 0xf000) === 0xd000) {
      if (this.cond((hw >> 8) & 15)) next = pc + 4 + (((hw & 0xff) << 24) >> 23);
    } else if (hw >>> 11 === 0b11100) {
      next = pc + 4 + (((hw & 0x7ff) << 21) >> 20);
    } else if (hw >>> 11 === 0b11110) {
      const lo = this.rd16(pc + 2);
      r[14] = (pc + 4) | 1;
      next = pc + 4 + ((((hw & 0x7ff) << 21) | ((lo & 0x7ff) << 10)) >> 9);
    } else throw new Error(`instruction 0x${hw.toString(16)} at 0x${pc.toString(16)}`);
    r[15] = next;
  }
}

// ------------------------------------------------------------------------------------------------ a synthetic ROM
const h16 = (...hw: number[]) => Uint8Array.from(hw.flatMap((x) => [x & 255, x >>> 8]));
function blAt(from: number, to: number): Uint8Array {
  const [hi, lo] = T.bl(from, to);
  return h16(hi, lo);
}

/**
 * Vanilla functions:
 *   F  0x08001000  r0 <= 16 ? 1 : 2      (prologue: push, adds, ldr pc-relative, cmp, bhi, movs, b)
 *   F2 0x08002000  99                     (replaced below; called from 0x08004000)
 *   G  0x08003000  r0 + 7
 *   F3 0x08005000  G(r0) + [adr literal] = r0 + 107  (prologue: push, adr, bl)
 *   F4 0x08007000  a loop back into its own prologue (a stub there would cut a branch target)
 *   F5 0x08008000  mov r1, pc in the prologue (cannot be moved)
 */
function syntheticRom(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  const put = (addr: number, b: Uint8Array) => rom.set(b, addr - GBA);
  put(0x08001000, h16(0xb510, 0x1c04, 0x4a02, 0x4294, 0xd804, 0x2001, 0xe003, 0x46c0));
  put(0x08001010, le32(16));
  put(0x08001014, h16(0x2002, 0xbc10, 0xbc02, 0x4708));
  put(0x08002000, h16(0x2063, 0x4770, 0x46c0, 0x46c0, 0x46c0, 0x46c0, 0x46c0, 0x46c0));
  put(0x08003000, h16(0x3007, 0x4770));
  put(0x08004000, h16(0xb500));
  put(0x08004002, blAt(0x08004002, 0x08002000));
  put(0x08004006, h16(0xbc02, 0x4708));
  put(0x08005000, h16(0xb500, 0xa103));
  put(0x08005004, blAt(0x08005004, 0x08003000));
  put(0x08005008, h16(0x6809, 0x1840, 0xbc02, 0x4708));
  put(0x08005010, le32(100));
  put(0x08007000, h16(0xb500, 0x2000, 0x3001, 0x2805, 0xd1fc, 0xbc02, 0x4708)); // bne 0x08007004
  put(0x08008000, h16(0xb500, 0x4679, 0x2001, 0xbc02, 0x4708)); // mov r1, pc
  return rom;
}

const apply = (rom: Uint8Array, res: { writes: { addr: number; bytes: Uint8Array }[] }): Uint8Array => {
  const out = rom.slice();
  for (const w of res.writes) out.set(w.bytes, w.addr - GBA);
  return out;
};

// ------------------------------------------------------------------------------------------------ objects
function thumbCode(...parts: (number | 'BL')[]): { data: Uint8Array; bls: number[] } {
  const bytes: number[] = [];
  const bls: number[] = [];
  for (const p of parts) {
    if (p === 'BL') {
      bls.push(bytes.length);
      bytes.push(...THUMB_BL_PLACEHOLDER);
    } else bytes.push(p & 255, p >>> 8);
  }
  while (bytes.length % 4) bytes.push(0xc0, 0x46);
  return { data: Uint8Array.from(bytes), bls };
}
const elf = (name: string, spec: BuildElf): Elf32 => parseElf32(name, buildElf({ file: name.replace(/\.o$/, '.c'), ...spec }));
const fn = (name: string, value = 1, section = '.text') => ({ name, value, type: 2, section });

/** A hook on `at` that calls the next one in the chain and adds `add` to its result. */
function hookObj(file: string, sym: string, at: string, add: number, extra: string[] = []): Elf32 {
  const c = thumbCode(0xb500, 'BL', 0x3000 | add, 0xbc02, 0x4708);
  return elf(file, {
    sections: [{ name: '.text', data: c.data, align: 2 }],
    symbols: [fn(sym), { name: `_thumb_${at}` }],
    relocs: [{ section: '.text', offset: c.bls[0]!, type: 10, symbol: `_thumb_${at}` }],
    comments: [`hook ${sym} ${at}`, ...extra],
  });
}

/** Replaces F2 (0x08002000-0x08002010): G(r0) + 1, with a pointer table to itself, vanilla data and a local. */
function replacementObj(file = 'r.o', comments = ['code replace 08002000 08002010']): Elf32 {
  const c = thumbCode(0xb500, 'BL', 0x3001, 0xbc02, 0x4708);
  return elf(file, {
    sections: [
      { name: '.text', data: c.data, align: 2 },
      { name: '.rodata.tab', data: le32(0, 0, 0), align: 4 },
    ],
    symbols: [fn('_thumb_08002000'), { name: 'tab', value: 0, type: 1, section: '.rodata.tab', bind: 'local' }, { name: '_thumb_08003000' }, { name: '_rom_08001010' }],
    relocs: [
      { section: '.text', offset: c.bls[0]!, type: 10, symbol: '_thumb_08003000' },
      { section: '.rodata.tab', offset: 0, type: 2, symbol: '_thumb_08002000' },
      { section: '.rodata.tab', offset: 4, type: 2, symbol: '_rom_08001010' },
      { section: '.rodata.tab', offset: 8, type: 2, symbol: 'tab' },
    ],
    comments,
  });
}

const opts = (rom: Uint8Array, o: Partial<FixedLinkOptions> = {}): FixedLinkOptions => ({ region: REGION, rom, ...o });
function refused(f: () => unknown): RelinkAdapterError {
  try {
    f();
  } catch (e) {
    if (e instanceof RelinkAdapterError) return e;
    throw e;
  }
  throw new Error('not refused');
}

// ------------------------------------------------------------------------------------------------ tests
describe('relink adapter: Thumb pieces', () => {
  it("the r0-r12 stubs are Fuse's `append redirect` bytes (fuse-patches.md 6.4: NemesisFix, TempHitboxFix, FlameSpawnFix)", () => {
    expect([...encodeStub('r1', 0x080c7b54, 0x0870f029)]).toEqual([0x00, 0x49, 0x08, 0x47, 0x29, 0xf0, 0x70, 0x08]);
    expect([...encodeStub('r2', 0x08021278, 0x0870dc01)]).toEqual([0x00, 0x4a, 0x10, 0x47, 0x01, 0xdc, 0x70, 0x08]);
    expect([...encodeStub('r1', 0x0806af98, 0x0870b601)]).toEqual([0x00, 0x49, 0x08, 0x47, 0x01, 0xb6, 0x70, 0x08]);
    for (const kind of STUB_KINDS) {
      for (const at of [0x08001000, 0x08001002]) {
        const b = encodeStub(kind, at, 0x087c8123);
        expect(b.length, `${kind} at ${at.toString(16)}`).toBe(stubSize(kind, at));
        expect(stubTarget(b, at)).toBe(0x087c8123);
      }
    }
    expect(stubSize('r3', 0x08001000)).toBe(8);
    expect(stubSize('r3', 0x08001002)).toBe(10);
    expect(stubSize('r12', 0x08001000)).toBe(16);
    expect(stubSize('r12', 0x08001002)).toBe(14);
    expect(stubSize('preserve', 0x08001000)).toBe(12);
    expect(stubSize('preserve', 0x08001002)).toBe(14);
  });

  it('every stub form reaches its target with the arguments and the callee-saved registers intact', () => {
    const rom = syntheticRom();
    // (r0 carries the argument here, so an r0 stub is not usable at this entry)
    for (const kind of STUB_KINDS.filter((k) => k !== 'r0')) {
      for (const at of [0x08006000, 0x08006102]) {
        const out = rom.slice();
        out.set(encodeStub(kind, at, 0x08003000), at - GBA); // G: r0 + 7
        const cpu = new Thumb(out);
        const regs = { 4: 44, 5: 55, 6: 66, 7: 77, 8: 88, 9: 99, 10: 1010, 11: 1111 };
        const n = Number(kind.slice(1));
        expect(cpu.call(at, 5, regs), `${kind} at ${at.toString(16)}`).toBe(12);
        for (const [k, v] of Object.entries(regs)) if (Number(k) !== n) expect(cpu.r[Number(k)], `${kind} r${k}`).toBe(v);
        expect(cpu.r[13]).toBe(0x03007f00);
      }
    }
  });

  it('a thunk runs the displaced instructions (pc-relative load, adr, conditional branch, BL) and resumes', () => {
    const rom = syntheticRom();
    const read16 = (a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
    const read32 = (a: number) => (rom[a - GBA]! | (rom[a - GBA + 1]! << 8) | (rom[a - GBA + 2]! << 16) | (rom[a - GBA + 3]! << 24)) >>> 0;
    // F with 12 displaced bytes (push, adds, ldr pc, cmp, bhi, movs) and F3 with 8 (push, adr, bl)
    for (const [fnAt, len, cases] of [
      [0x08001000, 12, [[5, 1], [16, 1], [17, 2], [1000, 2]]],
      [0x08001000, 8, [[3, 1], [40, 2]]],
      [0x08005000, 8, [[1, 108], [0, 107]]],
      [0x08005000, 12, [[1, 108]]],
    ] as const) {
      const d = decodeDisplaced(read16, fnAt, len);
      const base = 0x087c9000;
      const veneerAt = 0x087c9800;
      const thunk = assembleThunk(base, d, fnAt + len, read32, () => veneerAt);
      expect(thunk.length).toBe(thunkSize(d));
      const out = rom.slice();
      out.set(thunk, base - GBA);
      out.set(encodeStub('preserve', 0, 0x08003000), veneerAt - GBA);
      const cpu = new Thumb(out);
      for (const [arg, want] of cases) expect(cpu.call(base, arg, { 4: 4444 }), `${fnAt.toString(16)}/${len} (${arg})`).toBe(want);
      expect(cpu.r[4]).toBe(4444);
    }
    expect(() => decodeDisplaced(read16, 0x08008000, 8)).toThrow(/uses pc/);
    expect(() => decodeDisplaced(read16, 0x08005002, 4)).toThrow(/cut a BL/);
  });
});

describe('relink adapter: linking at fixed addresses (synthetic objects, run on a Thumb interpreter)', () => {
  const rom = syntheticRom();

  it('a hook chain (stub -> hook 1 -> hook 2 -> vanilla through the thunk) with every stub form', () => {
    for (const stub of ['preserve', 'r3', 'r12'] as StubKind[]) {
      const res = linkFixed([hookObj('h1.o', 'h1', '08001000', 10), hookObj('h2.o', 'h2', '08001000', 20)], opts(rom, { defaultStub: stub }));
      expect(res.redirects).toEqual([{ site: 0x08001000, len: stubSize(stub, 0x08001000), stub, target: res.symbols.get('h1')! | 1, why: 'hook', via: 'h1' }]);
      expect(res.thunks).toHaveLength(1);
      const cpu = new Thumb(apply(rom, res));
      for (const [x, want] of [[5, 31], [16, 31], [17, 32]]) expect(cpu.call(0x08001000, x!, { 4: 9 }), `${stub} F(${x})`).toBe(want);
      expect(cpu.r[4]).toBe(9);
      // the writes stay in the region and the stub
      for (const w of res.writes) expect(w.addr >= REGION.start ? w.addr + w.bytes.length <= REGION.endExclusive : w.addr === 0x08001000, w.what).toBe(true);
    }
  });

  it('a replaced function: vanilla callers reach it through the stub, its BL to vanilla code goes through a veneer, data words keep vanilla addresses', () => {
    const res = linkFixed([replacementObj()], opts(rom, { defaultStub: 'r3' }));
    expect(res.redirects.map((r) => [r.site, r.why, r.via])).toEqual([[0x08002000, 'replace', '_thumb_08002000']]);
    expect(res.veneers.map((v) => v.target)).toEqual([0x08003001]);
    const out = apply(rom, res);
    const cpu = new Thumb(out);
    expect(cpu.call(0x08004000, 1)).toBe(9); // the vanilla caller: G(1) + 1
    const tab = res.sections.find((s) => s.section === '.rodata.tab')!.addr;
    expect([cpu.rd32(tab) >>> 0, cpu.rd32(tab + 4) >>> 0, cpu.rd32(tab + 8) >>> 0]).toEqual([0x08002001, 0x08001010, tab]);
  });

  it('a hook on a replaced function ends at the replacement; symbol lists; a pointer retarget', () => {
    const list = elf('l.o', {
      sections: [{ name: '.text', data: thumbCode(0x4770).data, align: 2 }],
      symbols: [fn('lfn')],
      comments: ['list create mylist', 'list add mylist lfn', 'list add mylist _thumb_08003000', 'list add mylist _thumb_08002000', 'retarget lfn 08001010'],
    });
    const res = linkFixed([hookObj('h1.o', 'h1', '08002000', 10), list, replacementObj()], opts(rom, { defaultStub: 'r3' }));
    expect(res.thunks).toEqual([]);
    expect(res.redirects.map((r) => [r.site, r.why, r.via])).toEqual([[0x08002000, 'hook', 'h1']]);
    const cpu = new Thumb(apply(rom, res));
    expect(cpu.call(0x08004000, 1)).toBe(19); // h1(replacement(1)) = (G(1) + 1) + 10
    const l = res.lists[0]!;
    expect(l.name).toBe('mylist');
    expect(l.entries).toEqual([res.symbols.get('lfn')! >>> 0, 0x08003001, 0x08002001]);
    expect(res.writes.find((w) => w.kind === 'pointer')).toMatchObject({ addr: 0x08001010 });
    expect(cpu.rd32(0x08001010) >>> 0).toBe(res.symbols.get('lfn')! >>> 0);
  });

  it("shared objects are de-duplicated like the original (highest version, ties keep the first), with the original's log line", () => {
    const a = hookObj('a.o', 'ha', '08001000', 1, ['shared foo 20250101']);
    const b = hookObj('b.o', 'hb', '08001000', 2, ['shared foo 20250102']);
    const c = hookObj('c.o', 'hc', '08001000', 3, ['shared foo 20250102']);
    const res = linkFixed([a, b, c], opts(rom));
    expect(res.objects).toEqual(['b.o']);
    expect(res.log).toEqual(['Dropping duplicate share foo version 20250102']);
  });

  it('append redirect (AppendLink) uses its register; code insert only places', () => {
    const c = thumbCode(0x2042, 0x4770);
    const o = elf('ar.o', { sections: [{ name: '.text', data: c.data, align: 2 }], symbols: [fn('_thumb_08002000')], comments: ['code replace 08002000 08002010', 'append redirect 08002000 R2', 'code insert 080D0000'] });
    const res = linkFixed([o], opts(rom));
    expect(res.redirects).toMatchObject([{ site: 0x08002000, stub: 'r2', len: 8 }]);
    expect(res.log).toEqual(['ar.o: "code insert 080D0000" placed in DiamondSoul space (nothing moves)']);
    expect(new Thumb(apply(rom, res)).call(0x08004000, 0)).toBe(0x42);
  });

  it('with declared sites only those addresses are written, each with its stub form', () => {
    const sites = [{ address: 0x08001000, len: 8, stub: 'r3' as StubKind }];
    expect(linkFixed([hookObj('h1.o', 'h1', '08001000', 10)], opts(rom, { sites })).redirects[0]).toMatchObject({ stub: 'r3', len: 8 });
    const e = refused(() => linkFixed([replacementObj()], opts(rom, { sites })));
    expect(e.code).toBe('SITE');
    expect(e.message).toContain('0x08002000');
    expect(e.command).toBe('code replace 08002000 08002010');
    expect(refused(() => linkFixed([hookObj('h1.o', 'h1', '08001000', 10)], opts(rom, { sites: [{ address: 0x08001000, len: 8, stub: 'preserve' }] }))).code).toBe('SITE');
  });

  it('refuses what cannot be expressed without a relayout, naming the command', () => {
    // vanilla data provided by an object (a data replace meant to move every pointer)
    const data = elf('d.o', { sections: [{ name: '.rodata', data: le32(1), align: 4 }], symbols: [{ name: '_rom_08001010', type: 1, section: '.rodata' }], comments: ['data replace 08001010 08001014'] });
    expect(refused(() => linkFixed([data], opts(rom)))).toMatchObject({ code: 'UNSUPPORTED', object: 'd.o' });
    // a vanilla function defined without invalidating it
    expect(refused(() => linkFixed([replacementObj('r.o', [])], opts(rom))).message).toMatch(/without a "code replace"/);
    // a retarget of a BL site
    const rt = elf('rt.o', { sections: [{ name: '.text', data: thumbCode(0x4770).data, align: 2 }], symbols: [fn('x')], comments: ['retarget x 08004002'] });
    expect(refused(() => linkFixed([rt], opts(rom)))).toMatchObject({ code: 'UNSUPPORTED', command: 'retarget x 08004002' });
    // a reference into a deleted range that nothing provides
    const del = elf('del.o', {
      sections: [{ name: '.text', data: thumbCode('BL', 0x4770).data, align: 2 }],
      symbols: [fn('y'), { name: '_thumb_08002004' }],
      relocs: [{ section: '.text', offset: 0, type: 10, symbol: '_thumb_08002004' }],
      comments: ['delete 08002000 08002010'],
    });
    expect(refused(() => linkFixed([del], opts(rom)))).toMatchObject({ code: 'LINK' });
    // an appended BL to ARM code
    const arm = elf('arm.o', { sections: [{ name: '.text', data: thumbCode('BL', 0x4770).data, align: 2 }], symbols: [fn('z'), { name: '_arm_08003000' }], relocs: [{ section: '.text', offset: 0, type: 10, symbol: '_arm_08003000' }] });
    expect(refused(() => linkFixed([arm], opts(rom))).code).toBe('UNSUPPORTED');
  });

  it("refuses a stub over code that is entered or cannot be moved, and the original's link errors", () => {
    // a loop branches back into the bytes the stub would replace
    expect(refused(() => linkFixed([hookObj('h.o', 'h', '08007000', 1)], opts(rom)))).toMatchObject({ code: 'MID_FUNCTION' });
    // an instruction that reads pc
    expect(refused(() => linkFixed([hookObj('h.o', 'h', '08008000', 1)], opts(rom)))).toMatchObject({ code: 'DISPLACED' });
    // Fuse's site lists show a BL into the middle of a replaced range
    const references = { blSites: Int32Array.from([0x08004002]), pointerSites: new Int32Array(0) };
    const mid = elf('m.o', { sections: [{ name: '.text', data: thumbCode(0x4770).data, align: 2 }], symbols: [fn('_thumb_08001FF8')], comments: ['code replace 08001FF8 08002010'] });
    expect(refused(() => linkFixed([mid], opts(rom, { references })))).toMatchObject({ code: 'MID_FUNCTION', command: 'code replace 08001FF8 08002010' });
    expect(() => linkFixed([replacementObj()], opts(rom, { references }))).not.toThrow();
    // the original's errors
    const unk = elf('u.o', { sections: [{ name: '.text', data: thumbCode(0x4770).data, align: 2 }], symbols: [fn('u'), { name: 'v' }], relocs: [{ section: '.text', offset: 0, type: 3, symbol: 'v' }] });
    expect(refused(() => linkFixed([unk], opts(rom))).message).toBe('Unimplemented relocation type: 3 in u.c');
    const miss = elf('ms.o', { sections: [{ name: '.text', data: thumbCode('BL', 0x4770).data, align: 2 }], symbols: [fn('w'), { name: 'nowhere' }], relocs: [{ section: '.text', offset: 0, type: 10, symbol: 'nowhere' }] });
    expect(refused(() => linkFixed([miss], opts(rom))).message).toBe('Missing symbol: nowhere');
    expect(refused(() => linkFixed([hookObj('a.o', 'same', '08001000', 1), hookObj('b.o', 'same', '08005000', 1)], opts(rom))).message).toBe('Symbol collision: same');
    // the region is too small
    expect(refused(() => linkFixed([replacementObj()], opts(rom, { region: { start: REGION.start, endExclusive: REGION.start + 16 } }))).code).toBe('REGION_FULL');
  });

  it('loads objects from a tar like the Patches view (members in archive order, non-.o members ignored)', async () => {
    const { relinkPatchObjects } = await import('../src/engines/diamond/relinkAdapter/patches');
    const o1 = buildElf({ file: 'b.c', sections: [{ name: '.text', data: thumbCode(0x4770).data, align: 2 }], symbols: [fn('bfn')] });
    const o2 = buildElf({ file: 'a.c', sections: [{ name: '.text', data: thumbCode(0x4770).data, align: 2 }], symbols: [fn('afn')] });
    const tar = buildTar([{ name: 'obj/b.o', data: o1 }, { name: 'src/b.c', data: new Uint8Array([1, 2, 3]) }, { name: 'obj/a.o', data: o2 }]);
    expect(relinkPatchObjects({ name: 'p.tar', bytes: tar }).map((o) => o.name)).toEqual(['b.o', 'a.o']);
    expect(() => relinkPatchObjects({ name: 'x.tar', bytes: new Uint8Array(100) })).toThrow(/Invalid size/);
  });
});
