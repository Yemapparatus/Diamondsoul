// Minimal writer for ARM ELF32 relocatable objects and ustar archives in the shape GCC / tar produce them.
// Used by the relink tests to cover every command, relocation and error path without an ARM toolchain; it can
// also serve tooling that generates relink patches. Not used by the relinker itself.

export interface BuildSection {
  name: string;
  /** sh_type, default SHT_PROGBITS (1). */
  type?: number;
  data?: Uint8Array;
  /** sh_addralign, default 4. */
  align?: number;
  flags?: number;
  /** sh_size override (e.g. NOBITS sizes, or sizes beyond the file). */
  size?: number;
}

export interface BuildSymbol {
  name: string;
  value?: number;
  size?: number;
  bind?: 'local' | 'global' | 'weak' | number;
  /** STT_*: 0 NOTYPE (default), 1 OBJECT, 2 FUNC, 3 SECTION, 4 FILE. */
  type?: number;
  /** Section name, a raw st_shndx number, or undefined = SHN_UNDEF. */
  section?: string | number;
}

export interface BuildReloc {
  /** Name of the section the relocation patches. */
  section: string;
  offset: number;
  type: number;
  /** Symbol name (first match in the table) or raw symbol index. */
  symbol: string | number;
}

export interface BuildElf {
  /** Name of the STT_FILE symbol (omit with file: null to build an object without one). */
  file?: string | null;
  sections?: BuildSection[];
  symbols?: BuildSymbol[];
  relocs?: BuildReloc[];
  /** .comment strings (each NUL-terminated), e.g. "code replace 080D7910 080D7984". */
  comments?: string[];
  /** Add the GCC banner as the first .comment string (default true). */
  gccBanner?: boolean;
  /** Omit .symtab. */
  noSymtab?: boolean;
  /** Emit a section symbol per user section (default true, as GCC does). */
  sectionSymbols?: boolean;
}

const enc = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

class Buf {
  private buf = new Uint8Array(256);
  length = 0;
  private reserve(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < this.length + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
  get bytes(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
  align(n: number): void {
    while (this.length % n) this.u8(0);
  }
  put(b: ArrayLike<number>): number {
    const at = this.length;
    this.reserve(b.length);
    this.buf.set(b, at);
    this.length += b.length;
    return at;
  }
  u8(v: number): void {
    this.reserve(1);
    this.buf[this.length++] = v & 0xff;
  }
  u16(v: number): void {
    this.u8(v);
    this.u8(v >>> 8);
  }
  u32(v: number): void {
    this.u16(v & 0xffff);
    this.u16(v >>> 16);
  }
}

class StrTab {
  buf = new Buf();
  private seen = new Map<string, number>();
  constructor() {
    this.buf.u8(0);
  }
  add(s: string): number {
    if (s === '') return 0;
    const hit = this.seen.get(s);
    if (hit !== undefined) return hit;
    const at = this.buf.put(enc(s));
    this.buf.u8(0);
    this.seen.set(s, at);
    return at;
  }
}

const BIND = { local: 0, global: 1, weak: 2 } as const;

/** Build an ELF32 little-endian ARM relocatable object. */
export function buildElf(spec: BuildElf): Uint8Array {
  const user = spec.sections ?? [];
  const comments = [...(spec.gccBanner === false ? [] : ['GCC: (Arm GNU Toolchain 14.2.Rel1 (Build arm-14.52)) 14.2.1 20241119']), ...(spec.comments ?? [])];
  // Section order: NULL, user sections, .rel.*, .comment, .symtab, .strtab, .shstrtab
  type Sec = { name: string; type: number; flags: number; data: Uint8Array; size?: number; align: number; link: number; info: number; entsize: number };
  const secs: Sec[] = [{ name: '', type: 0, flags: 0, data: new Uint8Array(0), align: 0, link: 0, info: 0, entsize: 0 }];
  for (const s of user) secs.push({ name: s.name, type: s.type ?? 1, flags: s.flags ?? 6, data: s.data ?? new Uint8Array(0), size: s.size, align: s.align ?? 4, link: 0, info: 0, entsize: 0 });
  const secIndex = (name: string): number => {
    const i = secs.findIndex((s) => s.name === name);
    if (i < 0) throw new Error('buildElf: unknown section ' + name);
    return i;
  };

  // Symbols: null, FILE, section symbols, locals, then globals/weaks (sh_info = first non-local).
  type Sym = { name: string; value: number; size: number; info: number; shndx: number };
  const syms: Sym[] = [{ name: '', value: 0, size: 0, info: 0, shndx: 0 }];
  if (spec.file !== null) syms.push({ name: spec.file ?? 'patch.c', value: 0, size: 0, info: 4, shndx: 0xfff1 });
  if (spec.sectionSymbols !== false) user.forEach((s) => syms.push({ name: '', value: 0, size: 0, info: 3, shndx: secIndex(s.name) }));
  const conv = (s: BuildSymbol): Sym => {
    const bind = typeof s.bind === 'number' ? s.bind : BIND[s.bind ?? 'global'];
    const shndx = s.section === undefined ? 0 : typeof s.section === 'number' ? s.section : secIndex(s.section);
    return { name: s.name, value: s.value ?? 0, size: s.size ?? 0, info: ((bind & 15) << 4) | ((s.type ?? 0) & 15), shndx };
  };
  const all = (spec.symbols ?? []).map(conv);
  const locals = all.filter((s) => s.info >> 4 === 0);
  const others = all.filter((s) => s.info >> 4 !== 0);
  syms.push(...locals);
  const firstGlobal = syms.length;
  syms.push(...others);
  const symIndex = (ref: string | number): number => {
    if (typeof ref === 'number') return ref;
    const i = syms.findIndex((s, k) => k > 0 && (s.name === ref || (s.info === 3 && secs[s.shndx]?.name === ref)));
    if (i < 0) throw new Error('buildElf: unknown symbol ' + ref);
    return i;
  };

  // Relocation sections.
  const byTarget = new Map<string, BuildReloc[]>();
  for (const r of spec.relocs ?? []) byTarget.set(r.section, [...(byTarget.get(r.section) ?? []), r]);
  const relSecs: number[] = [];
  for (const [target, rels] of byTarget) {
    const b = new Buf();
    for (const r of rels) {
      b.u32(r.offset);
      b.u32(((symIndex(r.symbol) << 8) | (r.type & 255)) >>> 0);
    }
    relSecs.push(secs.length);
    secs.push({ name: '.rel' + target, type: 9, flags: 0x40, data: b.bytes, align: 4, link: 0, info: secIndex(target), entsize: 8 });
  }
  if (comments.length) {
    const b = new Buf();
    for (const c of comments) {
      b.put(enc(c));
      b.u8(0);
    }
    secs.push({ name: '.comment', type: 1, flags: 0x30, data: b.bytes, align: 1, link: 0, info: 0, entsize: 1 });
  }
  const strtab = new StrTab();
  const symtabIdx = spec.noSymtab ? -1 : secs.length;
  if (!spec.noSymtab) {
    const b = new Buf();
    for (const s of syms) {
      b.u32(strtab.add(s.name));
      b.u32(s.value);
      b.u32(s.size);
      b.u8(s.info);
      b.u8(0);
      b.u16(s.shndx);
    }
    secs.push({ name: '.symtab', type: 2, flags: 0, data: b.bytes, align: 4, link: secs.length + 1, info: firstGlobal, entsize: 16 });
    secs.push({ name: '.strtab', type: 3, flags: 0, data: strtab.buf.bytes, align: 1, link: 0, info: 0, entsize: 0 });
  }
  for (const i of relSecs) secs[i].link = symtabIdx < 0 ? 0 : symtabIdx;
  const shstr = new StrTab();
  const nameOffsets = secs.map((s) => shstr.add(s.name));
  const shstrName = shstr.add('.shstrtab');
  secs.push({ name: '.shstrtab', type: 3, flags: 0, data: new Uint8Array(0), align: 1, link: 0, info: 0, entsize: 0 });
  nameOffsets.push(shstrName);
  secs[secs.length - 1].data = shstr.buf.bytes;

  // File: header, section contents, section header table.
  const f = new Buf();
  f.put(new Uint8Array(52));
  const offsets: number[] = [];
  for (const s of secs) {
    if (s.type === 0) {
      offsets.push(0);
      continue;
    }
    f.align(Math.max(1, Math.min(s.align || 1, 4)));
    offsets.push(f.put(s.type === 8 ? new Uint8Array(0) : s.data));
  }
  f.align(4);
  const shoff = f.length;
  secs.forEach((s, i) => {
    f.u32(nameOffsets[i]);
    f.u32(s.type);
    f.u32(s.flags);
    f.u32(0);
    f.u32(offsets[i]);
    f.u32(s.size ?? s.data.length);
    f.u32(s.link);
    f.u32(s.info);
    f.u32(s.align);
    f.u32(s.entsize);
  });
  const out = f.bytes;
  const h = new DataView(out.buffer);
  out.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1, 0], 0);
  h.setUint16(16, 1, true); // ET_REL
  h.setUint16(18, 40, true); // EM_ARM
  h.setUint32(20, 1, true);
  h.setUint32(32, shoff, true);
  h.setUint32(36, 0x5000000, true); // EABI5
  h.setUint16(40, 52, true);
  h.setUint16(46, 40, true);
  h.setUint16(48, secs.length, true);
  h.setUint16(50, secs.length - 1, true);
  return out;
}

export interface BuildTarEntry {
  name: string;
  data?: Uint8Array;
  /** ustar prefix (bytes 345..499). */
  prefix?: string;
  /** Type flag character, default '0'. Use '\0' for the old NUL flag, '5' for a directory. */
  type?: string;
  /** Raw size field text (default: 11 octal digits of data.length). */
  sizeField?: string;
}

/** Build a ustar archive (blocking factor 1) ending in two zero blocks unless `zeroBlocks` says otherwise. */
export function buildTar(entries: BuildTarEntry[], zeroBlocks = 2): Uint8Array {
  const blocks = new Buf();
  for (const e of entries) {
    const data = e.data ?? new Uint8Array(0);
    const h = new Uint8Array(512);
    h.set(enc(e.name).subarray(0, 100), 0);
    h.set(enc('0000644\0'), 100);
    h.set(enc('0000000\0'), 108);
    h.set(enc('0000000\0'), 116);
    h.set(enc((e.sizeField ?? data.length.toString(8).padStart(11, '0') + '\0').slice(0, 12)), 124);
    h.set(enc('00000000000\0'), 136);
    h[156] = (e.type ?? '0').charCodeAt(0);
    h.set(enc('ustar\x0000'), 257);
    if (e.prefix) h.set(enc(e.prefix).subarray(0, 155), 345);
    h.fill(32, 148, 156);
    let sum = 0;
    for (const b of h) sum += b;
    h.set(enc(sum.toString(8).padStart(6, '0') + '\0 '), 148);
    blocks.put(h);
    const padded = new Uint8Array(Math.ceil(data.length / 512) * 512);
    padded.set(data);
    blocks.put(padded);
  }
  for (let i = 0; i < zeroBlocks; i++) blocks.put(new Uint8Array(512));
  return blocks.bytes;
}

/** Thumb `bl` placeholder as GCC emits it for R_ARM_THM_CALL (addend -4): F7FF FFFE. */
export const THUMB_BL_PLACEHOLDER = Uint8Array.of(0xff, 0xf7, 0xfe, 0xff);

/** Little-endian u32 bytes. */
export function le32(...words: number[]): Uint8Array {
  const out = new Uint8Array(words.length * 4);
  const v = new DataView(out.buffer);
  words.forEach((w, i) => v.setUint32(i * 4, w >>> 0, true));
  return out;
}
