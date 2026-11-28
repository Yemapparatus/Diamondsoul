// Port of armthumb.elf32.ReplaceLink (the inline closure of the Randomize click handler, pretty/fuse.js
// 6454-6953) and of its converter ReplaceLink$$anon$1 (`Bb`, 17917). The structure follows the original step by
// step, including its quirks; docs/RELINK.md explains each step and quirk.
import { hexX, parseJavaInt, rd16, rd32, slice, wr16, wr32 } from './bytes';
import { RelinkError, indexOutOfBounds } from './errors';
import { STB_GLOBAL, STB_WEAK, R_ARM_ABS32, R_ARM_THM_CALL, sectionAlign, type Elf32 } from './elf32';
import type { GameConfig } from './game-config';
import { ScalaMutableHashMap, immutableMapOrder, intHash, javaStringHash, relinkSymbolOrder } from './scala-order';

/** IntUtil.z: bus address -> image offset. */
const off = (addr: number): number => addr & 0x7ffffff;

/** VanillaChunk (`NL`): a piece of the vanilla ROM that keeps its address modulo 4. */
interface VanillaChunk {
  kind: 'vanilla';
  addr: number;
  bytes: Uint8Array;
}
/** ReplacementChunk (`WL`): one section of one object. */
interface ObjectChunk {
  kind: 'object';
  obj: number;
  section: number;
  bytes: Uint8Array;
  align: number;
}
/** SymbolListChunk (`LL`): NULL-terminated array of pointers, (n + 1) * 4 zero bytes until filled. */
interface ListChunk {
  kind: 'list';
  name: string;
  syms: string[];
}
type Chunk = VanillaChunk | ObjectChunk | ListChunk;

const chunkLength = (c: Chunk): number => (c.kind === 'list' ? (c.syms.length + 1) << 2 : c.bytes.length);

/** One converter entry (`qk`): [so, so + size) maps to [ln, ln + size). */
export interface RelinkMapping {
  so: number;
  size: number;
  ln: number;
}

/** ReplaceLink$$anon$1: floor lookup in a TreeMap keyed by vanilla address, plus the shifted free space. */
export class RelinkConverter {
  private readonly keys: Int32Array;

  constructor(
    private readonly entries: readonly RelinkMapping[],
    /** Vanilla end of data (0x086511E8). */
    readonly dataEnd: number,
    /** End of the mapping with the highest vanilla address, rounded up to 4 (`uI`). */
    readonly newDataEnd: number,
  ) {
    this.keys = Int32Array.from(entries.map((e) => e.so));
  }

  mappings(): readonly RelinkMapping[] {
    return this.entries;
  }

  /** `JC`: greatest key below t + 1 (int arithmetic), then a range check. */
  lookup(t: number): number | undefined {
    const key = (t + 1) | 0;
    let lo = 0;
    let hi = this.keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.keys[mid] < key) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) return undefined;
    const e = this.entries[lo - 1];
    return t < ((e.so + e.size) | 0) ? (e.ln + ((t - e.so) | 0)) | 0 : undefined;
  }

  /** `QC`: lookup or the original RuntimeException. */
  lookupStrict(t: number): number {
    const v = this.lookup(t);
    if (v === undefined) throw new RelinkError(`Converter cannot find address ${hexX(t)}`);
    return v;
  }

  /** `$A` (Option-returning; RelinkRebaseConfig.wB): undefined = deleted / unmapped. */
  convert(addr: number): number | undefined {
    const n = addr | 0;
    return n < this.dataEnd ? this.lookup(n) : (this.newDataEnd + ((n - this.dataEnd) | 0)) | 0;
  }

  /** `Yc` (RelinkRebaseConfig.w): throws "Converter cannot find address %X". */
  convertStrict(addr: number): number {
    const n = addr | 0;
    return n < this.dataEnd ? this.lookupStrict(n) : (this.newDataEnd + ((n - this.dataEnd) | 0)) | 0;
  }
}

export interface ReplaceLinkResult {
  rom: Uint8Array;
  converter: RelinkConverter;
  /** Resolved global symbols and symbol lists, in the order the original logs them. */
  symbols: Array<[string, number]>;
  /** Bus address just past the last chunk (vanilla data, then symbol lists and appended object data). */
  imageEnd: number;
}

// LinkUtil$ (pretty/fuse.js 10134-10154): vanilla names, full match, checked in this order.
const RE_ROM = /^_rom_([0-9A-Fa-f]+)$/;
const RE_THUMB = /^_thumb_([0-9A-Fa-f]+)$/;
const RE_ARM = /^_arm_([0-9A-Fa-f]+)$/;

/** `OC`: address where a vanilla-named symbol's bytes start (_thumb_ clears bit 0). */
function nameStart(name: string): number | undefined {
  let m = RE_ROM.exec(name);
  if (m) return parseJavaInt(m[1], 16);
  m = RE_THUMB.exec(name);
  if (m) return -2 & parseJavaInt(m[1], 16);
  m = RE_ARM.exec(name);
  return m ? parseJavaInt(m[1], 16) : undefined;
}

/** `zC`: the value a reference to that name means (_thumb_ sets bit 0). */
function nameValue(name: string): number | undefined {
  let m = RE_ROM.exec(name);
  if (m) return parseJavaInt(m[1], 16);
  m = RE_THUMB.exec(name);
  if (m) return 1 | parseJavaInt(m[1], 16);
  m = RE_ARM.exec(name);
  return m ? parseJavaInt(m[1], 16) : undefined;
}

/** `NC`: split vanilla chunks at t (object and list chunks are kept as they are). */
function splitAt(list: Chunk[], t: number): Chunk[] {
  const out: Chunk[] = [];
  for (const c of list) {
    if (c.kind === 'vanilla' && t > c.addr && ((c.addr + c.bytes.length) | 0) > t) {
      out.push({ kind: 'vanilla', addr: c.addr, bytes: slice(c.bytes, 0, (t - c.addr) | 0) });
      out.push({ kind: 'vanilla', addr: t, bytes: slice(c.bytes, (t - c.addr) | 0, c.bytes.length) });
    } else out.push(c);
  }
  return out;
}

/** `HC`: split at a and b, then drop the vanilla chunks lying inside [a, b). */
function deleteRange(list: Chunk[], a: number, b: number): Chunk[] {
  return splitAt(splitAt(list, a), b).filter((c) => !(c.kind === 'vanilla' && c.addr >= a && ((c.addr + c.bytes.length) | 0) <= b));
}

/** Place a section before the first vanilla chunk at or after `at`, else at the end (pretty/fuse.js 6739-6757). */
function place(list: Chunk[], chunk: Chunk, at: number | undefined): void {
  if (at === undefined) {
    list.push(chunk);
    return;
  }
  const i = list.findIndex((c) => c.kind === 'vanilla' && c.addr >= at);
  if (i < 0) list.push(chunk);
  else list.splice(i, 0, chunk);
}

/** `YC`: only alignments 4 and 2 are honoured; any other sh_addralign means "no alignment" (quirk). */
function aligned(t: number, align: number): boolean {
  return align === 4 ? (t & 3) === 0 : align === 2 ? (t & 1) === 0 : true;
}

interface GlobalDef {
  obj: number;
  shndx: number;
  bind: number;
  value: number;
}

interface Hook {
  obj: number;
  sym: string;
}

/** First placement command of an object: `<kind> replace A B` -> B (sic, the end address), `<kind> insert A` -> A. */
function placementAddress(elf: Elf32, kind: 'code' | 'data'): number | undefined {
  let first: number | undefined;
  for (const c of elf.commands) {
    let v: number | undefined;
    if (c.length === 4 && c[0] === kind && c[1] === 'replace') v = parseJavaInt(c[3], 16);
    else if (c.length === 3 && c[0] === kind && c[1] === 'insert') v = parseJavaInt(c[2], 16);
    if (v !== undefined && first === undefined) first = v;
  }
  return first;
}

/** Lower bound in a sorted Int32Array. */
function lowerBound(a: Int32Array, v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (a[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function replaceLink(rom: Uint8Array, objs: readonly Elf32[], cfg: GameConfig, log: string[]): ReplaceLinkResult {
  // 1. Vanilla code and data as one chunk each (`LC`).
  let code: Chunk[] = [{ kind: 'vanilla', addr: cfg.codeStart, bytes: slice(rom, off(cfg.codeStart), off(cfg.codeStart) + ((cfg.codeEnd - cfg.codeStart) | 0)) }];
  let data: Chunk[] = [{ kind: 'vanilla', addr: cfg.codeEnd, bytes: slice(rom, off(cfg.codeEnd), off(cfg.codeEnd) + ((cfg.dataEnd - cfg.codeEnd) | 0)) }];
  const hooks = new Map<number, Hook[]>(); // insertion order = Scala Map1..Map4 order
  const retargets = new Map<number, string>();

  // 2. Commands, object by object (pretty/fuse.js 6466-6709).
  objs.forEach((elf, idx) => {
    for (const c of elf.commands) {
      const n = c.length;
      if (n === 3 && c[0] === 'delete') {
        const a = parseJavaInt(c[1], 16);
        const b = parseJavaInt(c[2], 16);
        code = deleteRange(code, a, b);
        data = deleteRange(data, a, b);
      } else if (n === 4 && (c[0] === 'code' || c[0] === 'data') && c[1] === 'replace') {
        // Both kinds delete the range from both lists.
        const a = parseJavaInt(c[2], 16);
        const b = parseJavaInt(c[3], 16);
        code = deleteRange(code, a, b);
        data = deleteRange(data, a, b);
      } else if (n === 3 && c[0] === 'code' && c[1] === 'insert') {
        code = splitAt(code, parseJavaInt(c[2], 16));
      } else if (n === 3 && c[0] === 'data' && c[1] === 'insert') {
        data = splitAt(data, parseJavaInt(c[2], 16));
      } else if ((n === 4 || n === 3) && c[0] === 'hook') {
        const a = parseJavaInt(c[2], 16);
        if (n === 4) {
          const b = parseJavaInt(c[3], 16);
          code = splitAt(splitAt(code, a), b);
        } else code = splitAt(code, a);
        const chain = hooks.get(a) ?? [];
        hooks.set(a, [...chain, { obj: idx, sym: c[1] }]);
      } else if (n === 3 && c[0] === 'retarget') {
        const at = parseJavaInt(c[2], 16);
        const prev = retargets.get(at);
        if (prev !== undefined) log.push(`Duplicate retarget: ${c[2]} to ${c[1]} (original: ${prev})`);
        else retargets.set(at, c[1]);
      } else if (n === 3 && c[0] === 'list' && c[1] === 'create') {
        if (!data.some((ch) => ch.kind === 'list' && ch.name === c[2])) data.push({ kind: 'list', name: c[2], syms: [] });
      } else if (n === 4 && c[0] === 'list' && c[1] === 'add') {
        const i = data.findIndex((ch) => ch.kind === 'list' && ch.name === c[2]);
        if (i >= 0) {
          const l = data[i] as ListChunk;
          if (!l.syms.includes(c[3])) data[i] = { kind: 'list', name: l.name, syms: [...l.syms, c[3]] };
        } else data.push({ kind: 'list', name: c[2], syms: [c[3]] });
      }
    }
  });

  // 3. Sections: .text to the code list, other non-empty PROGBITS (except .comment) to the data list.
  objs.forEach((elf, idx) => {
    const codeAt = placementAddress(elf, 'code');
    const dataAt = placementAddress(elf, 'data');
    for (const s of elf.sections) {
      if (s.name === '.text' && s.data.length > 0) place(code, { kind: 'object', obj: idx, section: s.index, bytes: s.data, align: sectionAlign(s) }, codeAt);
    }
    for (const s of elf.sections) {
      if (s.type === 1 && s.name !== '.comment' && s.name !== '.text' && s.data.length > 0) {
        place(data, { kind: 'object', obj: idx, section: s.index, bytes: s.data, align: sectionAlign(s) }, dataAt);
      }
    }
  });

  // 4. Layout from 0x080000C0: vanilla chunks keep their address mod 4.
  const chunks: Chunk[] = code.concat(data);
  const addrs = new Int32Array(chunks.length);
  {
    let t = cfg.codeStart;
    chunks.forEach((c, k) => {
      if (c.kind === 'vanilla') while ((t & 3) !== (c.addr & 3)) t = (t + 1) | 0;
      else if (c.kind === 'object') while (!aligned(t, c.align)) t = (t + 1) | 0;
      else t = (t + (3 & (4 - (3 & t)))) | 0;
      addrs[k] = t;
      t = (t + chunkLength(c)) | 0;
    });
  }
  const zip = (pred: (c: Chunk) => boolean): number => chunks.findIndex(pred);

  // 5. Symbol lists by name, global definitions (`D`, a scala.collection.mutable.HashMap).
  const listNames: string[] = [];
  const listIndex = new Map<string, number>();
  chunks.forEach((c, k) => {
    if (c.kind === 'list') {
      listNames.push(c.name);
      listIndex.set(c.name, k);
    }
  });
  const globals = new ScalaMutableHashMap<string, GlobalDef>(javaStringHash);
  objs.forEach((elf, idx) => {
    for (const s of elf.symbols) {
      if (s.shndx === 0 || (s.bind !== STB_GLOBAL && s.bind !== STB_WEAK)) continue;
      const def: GlobalDef = { obj: idx, shndx: s.shndx, bind: s.bind, value: s.value };
      if (!listIndex.has(s.name)) {
        const cur = globals.get(s.name);
        if (cur !== undefined) {
          if (s.bind === STB_WEAK) continue;
          if (cur.bind === STB_WEAK) {
            globals.put(s.name, def);
            continue;
          }
          throw new RelinkError('Symbol collision: ' + s.name);
        }
        globals.put(s.name, def);
      } else if (s.bind !== STB_WEAK) throw new RelinkError('Symbol collision with symbol list: ' + s.name);
    }
  });

  // 6. Symbol addresses, in D's iteration order (the first missing chunk throws), then symbol lists.
  const symbols = new Map<string, number>();
  const dOrder: string[] = [];
  for (const [name, g] of globals.ordered()) {
    const k = zip((c) => c.kind === 'object' && c.obj === g.obj && c.section === g.shndx);
    if (k < 0) throw new RelinkError('Cannot find chunk for symbol: ' + name);
    symbols.set(name, (addrs[k] + g.value) | 0);
    dOrder.push(name);
  }
  for (const name of listNames) symbols.set(name, addrs[listIndex.get(name)!]);
  const symbolOrder = relinkSymbolOrder(dOrder, listNames);

  // 7. First hook symbol -> hooked address (a Map built from the hooks map; duplicates: the later one wins).
  const hookOfSymbol = new Map<string, number>();
  for (const a of immutableMapOrder([...hooks.keys()], intHash)) hookOfSymbol.set(hooks.get(a)![0].sym, a);

  // 8. Converter entries (pretty/fuse.js 6853-6862).
  const entries: RelinkMapping[] = [];
  chunks.forEach((c, k) => {
    const d = addrs[k];
    if (c.kind === 'vanilla') {
      // A hooked chunk start is not mapped: its first 2 bytes belong to the hook entry below.
      if (!hooks.has(c.addr)) entries.push({ so: c.addr, size: c.bytes.length, ln: d });
      else if (c.bytes.length > 2) entries.push({ so: (2 + c.addr) | 0, size: (c.bytes.length - 2) | 0, ln: (2 + d) | 0 });
    } else if (c.kind === 'object') {
      for (const s of objs[c.obj].symbols) {
        if (!(s.shndx !== 0 && s.shndx === c.section)) continue;
        const g = globals.get(s.name);
        if (!(g !== undefined && g.obj === c.obj && g.shndx === c.section)) continue;
        const start = nameStart(s.name);
        const value = nameValue(s.name);
        if (start !== undefined && value !== undefined) {
          entries.push({ so: start, size: (1 + ((value - start) | 0)) | 0, ln: (d + (start !== value ? -2 & s.value : s.value)) | 0 });
        }
        const hooked = hookOfSymbol.get(s.name);
        if (hooked !== undefined) entries.push({ so: hooked, size: 2, ln: (d + (-2 & s.value)) | 0 });
      }
    }
  });
  // TreeMap(so -> entry): a later entry with the same key replaces an earlier one.
  const tree = new Map<number, RelinkMapping>();
  for (const e of entries) tree.set(e.so, e);
  const sorted = [...tree.values()].sort((a, b) => a.so - b.so);
  for (const e of sorted) log.push(`Mapping ${hexX(e.so, 8)} to ${hexX(e.ln, 8)} size ${hexX(e.size)} (end ${hexX((e.ln + e.size) | 0, 8)})`);
  if (sorted.length === 0) throw new RelinkError('empty.last', 'java.lang.RuntimeException');
  const last = sorted[sorted.length - 1];
  const converter = new RelinkConverter(sorted, cfg.dataEnd, -4 & ((3 + ((last.ln + last.size) | 0)) | 0));

  // 9. Name resolution (`UC`, pretty/fuse.js 10188-10223). obj = -1 for retargets and symbol lists.
  const resolve = (name: string, obj: number): number | undefined => {
    let viaHook: number | undefined;
    if (obj >= 0) {
      const at = nameStart(name);
      const chain = at === undefined ? undefined : hooks.get(at);
      if (at !== undefined && chain !== undefined) {
        const next = 1 + chain.findIndex((h) => h.obj === obj);
        if (next < chain.length) viaHook = symbols.get(chain[next].sym);
        else {
          const own = symbols.get(name);
          if (own !== undefined) viaHook = own;
          else {
            const k = zip((ch) => ch.kind === 'vanilla' && ch.addr === at);
            viaHook = k < 0 ? undefined : 1 | addrs[k];
          }
        }
      }
    }
    let found = viaHook !== undefined ? viaHook : symbols.get(name);
    if (found === undefined && obj >= 0) {
      const local = objs[obj].symbols.find((s) => s.shndx !== 0 && s.name === name);
      if (local) {
        const k = zip((ch) => ch.kind === 'object' && ch.obj === obj && ch.section === local.shndx);
        if (k < 0) throw new RelinkError('Cannot find chunk for local symbol: ' + local.name);
        found = (addrs[k] + local.value) | 0;
      }
    }
    if (found !== undefined) return found;
    const v = nameValue(name);
    return v === undefined ? undefined : converter.convertStrict(v);
  };
  const resolveOrThrow = (name: string): number => {
    const v = resolve(name, -1);
    if (v === undefined) throw new RelinkError('Missing symbol: ' + name);
    return v;
  };
  /** `GC`: a target inside the same vanilla chunk moves with it unless it is a hooked address. */
  const relocate = (c: VanillaChunk, target: number, newAddr: number): number =>
    target >= c.addr && target < ((c.addr + c.bytes.length) | 0) && !hooks.has(target)
      ? (newAddr + ((target - c.addr) | 0)) | 0
      : converter.lookupStrict(target);

  // 10. Image: 8, 16 or 32 MiB, zero-filled, header copied, then every chunk copied and fixed up in order.
  const lastK = chunks.length - 1;
  const end = (off(addrs[lastK]) + chunkLength(chunks[lastK])) | 0;
  const size = end < 0x800000 ? 0x800000 : end < 0x1000000 ? 0x1000000 : 0x2000000;
  const out = new Uint8Array(size);
  if (rom.length < off(cfg.codeStart)) throw indexOutOfBounds('header');
  out.set(rom.subarray(0, off(cfg.codeStart)), 0);
  const ranges = (sites: Int32Array, from: number, to: number): number[] => {
    const r: number[] = [];
    for (let i = lowerBound(sites, from); i < sites.length && sites[i] < to; i++) r.push(sites[i]);
    return r;
  };

  chunks.forEach((c, k) => {
    const E = addrs[k];
    const len = chunkLength(c);
    if (off(E) + len > out.length) throw indexOutOfBounds('chunk beyond image');
    if (c.kind === 'list') out.fill(0, off(E), off(E) + len);
    else out.set(c.bytes, off(E));

    if (c.kind === 'vanilla') {
      const until = (c.addr + c.bytes.length) | 0;
      for (const t of ranges(cfg.pointerSites, c.addr, until)) {
        const n = (E + ((t - c.addr) | 0)) | 0;
        const word = rd32(out, off(n));
        const sym = retargets.get(t);
        const v = sym !== undefined ? resolveOrThrow(sym) : relocate(c, word, E);
        wr32(out, off(n), v);
      }
      for (const t of ranges(cfg.blSites, c.addr, until)) {
        const A = (E + ((t - c.addr) | 0)) | 0;
        const hi = rd16(out, off(A));
        const lo = rd16(out, (2 + off(A)) | 0);
        const sym = retargets.get(t);
        let v = sym !== undefined ? resolveOrThrow(sym) : relocate(c, ((4 + t) | 0) + (((hi << 21) | ((2047 & lo) << 10)) >> 9), E);
        v = (((v - A) | 0) - 4) | 0;
        wr16(out, off(A), (0xf800 & hi) | (2047 & (v >> 12)));
        wr16(out, (2 + off(A)) | 0, (0xf800 & lo) | (2047 & (v >> 1)));
      }
      for (const t of ranges(cfg.armBranchSites, c.addr, until)) {
        const n = (E + ((t - c.addr) | 0)) | 0;
        const s = rd32(out, off(n));
        const target = relocate(c, (8 + ((((s << 8) >> 6) + t) | 0)) | 0, E);
        const a = (((target - ((8 + n) | 0)) | 0) >> 2);
        wr32(out, off(n), (-16777216 & s) | (16777215 & a));
      }
    } else if (c.kind === 'object') {
      const elf = objs[c.obj];
      for (const r of elf.relocs) {
        if (r.section !== c.section) continue;
        const S = resolve(r.symbol, c.obj);
        if (S === undefined) throw new RelinkError('Missing symbol: ' + r.symbol);
        const P = (E + r.offset) | 0;
        if (r.type === R_ARM_ABS32) {
          wr32(out, off(P), (S + rd32(out, off(P))) | 0);
        } else if (r.type === R_ARM_THM_CALL) {
          const hi = rd16(out, off(P));
          const lo = rd16(out, (2 + off(P)) | 0);
          const v = (((S - P) | 0) + (((hi << 21) | ((2047 & lo) << 10)) >> 9)) | 0;
          wr16(out, off(P), (0xf800 & hi) | (2047 & (v >> 12)));
          wr16(out, (2 + off(P)) | 0, (0xf800 & lo) | (2047 & (v >> 1)));
        } else throw new RelinkError(`Unimplemented relocation type: ${r.type} in ${elf.fileSymbol.name}`);
      }
    } else {
      c.syms.forEach((sym, j) => {
        const v = resolve(sym, -1);
        if (v === undefined) throw new RelinkError(`Cannot resolve symbol ${sym} to add to symbol list ${c.name}`);
        wr32(out, (off(E) + (j << 2)) | 0, v);
      });
    }
  });

  // 11. The ARM entry branch at 0x08000000 follows vanilla 0x080000C0 if it pointed there.
  const head = rd32(rom, 0);
  if ((-16777216 & head) === (0xea000000 | 0) && ((0x08000008 + ((head << 8) >> 6)) | 0) === cfg.codeStart) {
    const r = ((converter.convertStrict(cfg.codeStart) - 0x08000008) | 0) >> 2;
    wr32(out, 0, (-16777216 & head) | (16777215 & r));
  }

  return { rom: out, converter, symbols: symbolOrder.map((n) => [n, symbols.get(n)!]), imageEnd: (addrs[lastK] + chunkLength(chunks[lastK])) | 0 };
}
