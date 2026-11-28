// Patch primitives of the CopperSoul QoL patcher (docs/re/qol-engine.md §4), reproduced exactly:
// cursor-based writes without bounds checks, Thumb BL encoding, little-endian helpers, the two bump allocators.

import type { QolVendor, Template } from './vendor';

export type ByteSource = ArrayLike<number> | string;

/** A BL whose offset is computed at the hole's own position (the original evaluates bl() there). */
export interface BranchFill {
  readonly bl: number;
}
export type Fill = ByteSource | BranchFill;
export const blTo = (target: number): BranchFill => ({ bl: target });
const isBranch = (f: Fill): f is BranchFill => typeof f === 'object' && f !== null && 'bl' in f && !('length' in f);

/** Free-space regions (docs/re/qol-engine.md §4 `#j`). */
export const CODE_REGION_START = 0x08113df0; // unused German bestiary flavour text
export const DATA_REGION_START = 0x087ac000; // right after Fuse's RomAllocator region
export type Region = 'code' | 'data';

/** 4-byte little endian (`#u1`: n >> 8*i & 255 per byte). */
export function u32(n: number): Uint8Array {
  return new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255]);
}

/** 2-byte little endian of n & 0xFFFF (`#we`). */
export function u16(n: number): Uint8Array {
  n = n & 65535;
  return new Uint8Array([n & 255, (n >> 8) & 255]);
}

/** RGB888 -> BGR555 with truncating division (`#r2`, docs/re/qol-engine.md §4). */
export function bgr555(r: number, g: number, b: number): Uint8Array {
  r &= 255;
  g &= 255;
  b &= 255;
  const c = (((b * 31) / 255) & 31) << 10 | (((g * 31) / 255) & 31) << 5 | (((r * 31) / 255) & 31);
  return new Uint8Array([c & 255, (c >> 8) & 255]);
}

export class QolWriter {
  /** Working copy; every read (ban renamer, Weapon Box) and write goes through it. */
  readonly bytes: Uint8Array;
  cursor = 0;
  private readonly free: Record<Region, number> = { code: CODE_REGION_START, data: DATA_REGION_START };

  constructor(
    rom: Uint8Array,
    protected readonly vendor: QolVendor,
    private readonly onTemplate?: (key: string) => void,
  ) {
    this.bytes = rom.slice();
  }

  /** Accepts GBA addresses or file offsets: the 0x08000000 bit is cleared (`& 0xF7FFFFFF`). */
  seek(addr: number): void {
    this.cursor = addr & -134217729;
  }

  /** Current position as a GBA address. */
  pos(): number {
    return this.cursor | 0x08000000;
  }

  /** Sequential stores from the cursor. Typed-array semantics: out-of-range stores are silently dropped. */
  write(src: ByteSource): void {
    if (typeof src === 'string') {
      for (let i = 0; i < src.length; i++) this.bytes[this.cursor++] = src.charCodeAt(i) & 0xff;
    } else {
      for (let i = 0; i < src.length; i++) this.bytes[this.cursor++] = src[i]!;
    }
  }

  /**
   * Thumb BL pair from the current cursor to `target` (docs/re/qol-engine.md §4 `bl()`); written in the
   * Thumb-2 form, which equals the ARMv4T F000/F800 pair for every offset the patcher uses.
   */
  bl(target: number): Uint8Array {
    target |= 0x08000000;
    const pc = this.cursor + 0x08000000 + 4;
    const m = (target - pc) >> 1;
    const s = (m >> 22) & 1;
    const i1 = (m >> 21) & 1;
    const i2 = (m >> 20) & 1;
    const hi = (m >> 11) & 1023;
    const lo = m & 2047;
    const j1 = ~(i1 ^ s) & 1;
    const j2 = ~(i2 ^ s) & 1;
    const hw1 = 0xf000 | (s << 10) | hi;
    const hw2 = 0xc000 | (j1 << 13) | 0x1000 | (j2 << 11) | lo;
    return new Uint8Array([hw1 & 255, (hw1 >> 8) & 255, hw2 & 255, (hw2 >> 8) & 255]);
  }

  writeBl(target: number): void {
    this.write(this.bl(target));
  }

  /** seek(site) + BL to target: the usual hook into allocated code. */
  hook(site: number, target: number): void {
    this.seek(site);
    this.writeBl(target);
  }

  /**
   * Bump allocator `#j`: the callback receives the region's next free address; afterwards the region continues at
   * the 4-aligned position of the cursor (wherever the callback left it, not the block's own end).
   */
  alloc(region: Region, cb: (addr: number) => void): void {
    cb(this.free[region]);
    this.free[region] = Math.ceil(this.pos() / 4) * 4;
  }

  template(key: string): Template {
    const t = this.vendor.templates.get(key);
    if (!t) throw new Error(`QoL template missing: ${key}`);
    return t;
  }

  /** Writes template `key` at the cursor, filling its holes in order. */
  emit(key: string, ...fills: Fill[]): void {
    const t = this.template(key);
    if (fills.length !== t.holes) throw new Error(`QoL template ${key}: ${t.holes} hole(s), ${fills.length} fill(s)`);
    this.onTemplate?.(key);
    for (const p of t.parts) {
      if (typeof p !== 'number') this.write(p);
      else {
        const f = fills[p]!;
        this.write(isBranch(f) ? this.bl(f.bl) : f);
      }
    }
  }

  /** seek(addr) + emit(key, ...fills). */
  emitAt(addr: number, key: string, ...fills: Fill[]): void {
    this.seek(addr);
    this.emit(key, ...fills);
  }
}
