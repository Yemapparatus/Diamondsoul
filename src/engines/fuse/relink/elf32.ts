// ELF32 relocatable-object reader, a port of armthumb.elf32.Elf32 (constructor `jC`, pretty/fuse.js 9999-10085;
// symbol table `Db` 17154-17181; relocations 10039-10059). Checks run in the original order and throw the
// original messages (docs/re/fuse-patches.md section 6.1).
import { bytesToString, byteChar, rd16, rd32, rd8, slice, toIntOption } from './bytes';
import { ElfError, RelinkError, indexOutOfBounds } from './errors';

export const SHT_PROGBITS = 1;
export const SHT_REL = 9;
export const STB_GLOBAL = 1;
export const STB_WEAK = 2;
export const STT_SECTION = 3;
export const STT_FILE = 4;
export const R_ARM_ABS32 = 2;
export const R_ARM_THM_CALL = 10;

export interface ElfSection {
  index: number;
  name: string;
  type: number;
  /** Raw section header (shentsize bytes, clamped to the file). */
  header: Uint8Array;
  /** File bytes [sh_offset, sh_offset + sh_size), clamped to the file (also for NOBITS). */
  data: Uint8Array;
}

export interface ElfSymbol {
  index: number;
  /** STT_SECTION symbols are named after their section. */
  name: string;
  value: number;
  bind: number;
  type: number;
  visibility: number;
  /** st_shndx read as a signed 16-bit value (SHN_ABS = -15). */
  shndx: number;
}

export interface ElfReloc {
  /** sh_info of the SHT_REL section = section the relocation patches. */
  section: number;
  offset: number;
  type: number;
  /** Relocations are resolved by symbol NAME (docs/RELINK.md "Resolution"). */
  symbol: string;
}

export interface Elf32 {
  name: string;
  sections: ElfSection[];
  symbols: ElfSymbol[];
  /** First STT_FILE symbol (its name appears in "Unimplemented relocation type" errors). */
  fileSymbol: ElfSymbol;
  relocs: ElfReloc[];
  /** .comment strings split at spaces ("#ident" commands; the GCC banner is one of them). */
  commands: string[][];
  /** First `shared ID VERSION` command; undefined when absent or when its VERSION is not an Int. */
  shared?: { id: string; version: number };
  /** A `removable` command is present (UI-only in the original). */
  removable: boolean;
}

/** Section header field: sh_addralign (`Tk`, read lazily like the original, so it can throw at link time). */
export const sectionAlign = (s: ElfSection): number => rd32(s.header, 32);
/** Section header field: sh_entsize (`jk`). */
const sectionEntsize = (s: ElfSection): number => rd32(s.header, 36);

/** NUL-terminated string at `start` (`qC`, pretty/fuse.js 10097): "" when no NUL follows. */
function cString(b: Uint8Array, start: number): string {
  for (let k = start > 0 ? start : 0; k < b.length; k++) if (b[k] === 0) return bytesToString(slice(b, start, k));
  return '';
}

function at<T>(list: readonly T[], i: number): T {
  if (!(i >= 0 && i < list.length)) throw indexOutOfBounds(String(i));
  return list[i];
}

/** Integer division of the original (`X`): throws on zero, truncates. */
function intDiv(a: number, b: number): number {
  if (b === 0) throw new RelinkError('/ by zero', 'java.lang.ArithmeticException');
  return (a / b) | 0;
}

/** `Db`: the first section NAMED .symtab, its strtab = sections[sh_link]. */
function readSymbols(sections: ElfSection[], objName: string): ElfSymbol[] {
  const symtab = sections.find((s) => s.name === '.symtab');
  if (!symtab) throw new ElfError('SymTab Not Found: ' + objName);
  const strtab = at(sections, rd32(symtab.header, 24));
  const entsize = sectionEntsize(symtab);
  const count = intDiv(symtab.data.length, entsize);
  const out: ElfSymbol[] = [];
  for (let k = 0; k < count; k++) {
    const a = Math.imul(k, entsize);
    const d = symtab.data;
    const value = rd32(d, a + 4);
    const info = rd8(d, a + 12) as number; // undefined behaves as 0 in the bit operations below, as in the original
    const bind = 15 & (info >>> 4);
    const type = 15 & info;
    const visibility = 3 & (rd8(d, a + 13) as number);
    const shndx = rd16(d, a + 14);
    const name = type === STT_SECTION ? at(sections, shndx).name : cString(strtab.data, rd32(d, a));
    out.push({ index: k, name, value, bind, type, visibility, shndx });
  }
  return out;
}

/** .comment: NUL-separated strings, each split at single spaces with empty words dropped (pretty/fuse.js 10067-10083). */
function readCommands(data: Uint8Array): string[][] {
  const strings: string[] = [];
  let e = 0;
  while (e < data.length) {
    let s = '';
    for (let k = e; k < data.length && data[k] !== 0; k++) s += byteChar(data[k]);
    if (s.length > 0) strings.push(s);
    e += 1 + s.length;
  }
  return strings.map((s) => s.split(' ').filter((w) => w.length !== 0));
}

export function parseElf32(name: string, t: Uint8Array): Elf32 {
  if (t.length < 4 || t[0] !== 0x7f || t[1] !== 0x45 || t[2] !== 0x4c || t[3] !== 0x46) throw new ElfError('Invalid Magic In Object: ' + name);
  if (t.length < 52) throw new ElfError('Invalid Object Size: ' + name);
  if (rd8(t, 4) !== 1) throw new ElfError('Not 32 bit In Object: ' + name);
  if (rd8(t, 5) !== 1) throw new ElfError('Not Little Endian In Object: ' + name);
  if (rd16(t, 16) !== 1) throw new ElfError('Not Relocatable Object: ' + name);
  if (rd16(t, 18) !== 40) throw new ElfError('Wrong Architecture: ' + name);
  // e_version is a u32 at 20; the original compares only its low half.
  if (rd16(t, 20) !== 1) throw new ElfError('Wrong Elf Version: ' + name);
  const shoff = rd32(t, 32);
  const shentsize = rd16(t, 46);
  const shnum = rd16(t, 48);
  const shstrndx = rd16(t, 50);
  const shstrOff = rd32(t, (shoff + Math.imul(shstrndx, shentsize) + 16) | 0);
  const sections: ElfSection[] = [];
  for (let o = 0; o < shnum; o++) {
    const i = (shoff + Math.imul(o, shentsize)) | 0;
    const secName = cString(t, (shstrOff + rd32(t, i)) | 0);
    const type = rd32(t, i + 4);
    const off = rd32(t, i + 16);
    const size = rd32(t, i + 20);
    sections.push({ index: o, name: secName, type, header: slice(t, i, (i + shentsize) | 0), data: slice(t, off, (off + size) | 0) });
  }
  if (sections.some((s) => s.name === '.data' && s.data.length > 0)) throw new ElfError('Contains data section of mutable initialized data: ' + name);
  const symbols = readSymbols(sections, name);
  const fileSymbol = symbols.find((s) => s.type === STT_FILE);
  if (!fileSymbol) throw new ElfError('File Section Not Found: ' + name);
  const relocs: ElfReloc[] = [];
  for (const sec of sections) {
    if (sec.type !== SHT_REL) continue;
    const target = rd32(sec.header, 28);
    const syms = readSymbols(sections, name); // the original re-reads the first .symtab, ignoring sh_link
    const entsize = sectionEntsize(sec);
    const count = intDiv(sec.data.length, entsize);
    for (let k = 0; k < count; k++) {
      const u = Math.imul(k, entsize);
      const offset = rd32(sec.data, u);
      const info = rd32(sec.data, u + 4);
      relocs.push({ section: target, offset, type: info & 255, symbol: at(syms, info >>> 8).name });
    }
  }
  const comment = sections.find((s) => s.name === '.comment');
  const commands = comment ? readCommands(comment.data) : [];
  // Elf32$$anonfun$1: collectFirst of the `shared X Y` shape, then Y.toIntOption (pretty/fuse.js 30841).
  const sharedCmd = commands.find((c) => c.length === 3 && c[0] === 'shared');
  const version = sharedCmd ? toIntOption(sharedCmd[2]) : undefined;
  return {
    name,
    sections,
    symbols,
    fileSymbol,
    relocs,
    commands,
    shared: sharedCmd && version !== undefined ? { id: sharedCmd[1], version } : undefined,
    removable: commands.some((c) => c.length === 1 && c[0] === 'removable'),
  };
}
