// Relink adapter: links relink objects (the .o / .tar patches of Fuse's "Relink Obj/Tar" view, e.g. fusecv's Kaizo
// Graham) at FIXED addresses in DiamondSoul space, without re-laying out the ROM. docs/RELINK.md (our port of the
// original relinker), docs/re/fuse-patches.md section 6 (the format), docs/DIAMONDSOUL.md "Relink adapter".
//
// The original relinker (ReplaceLink) cuts the vanilla ROM into chunks, inserts the objects and re-lays everything
// out, rewriting every pointer and BL it knows. DiamondSoul runs last on a finished ROM (Fuse, the QoL patch and the
// palette already wrote fixed addresses), so nothing may move. The adapter does what Fuse's own AppendLink does for
// its built-in objects instead:
//   * every object section is placed in the given DiamondSoul region (.text first, then the other PROGBITS sections,
//     then symbol lists, thunks and veneers), and its R_ARM_ABS32 / R_ARM_THM_CALL relocations are applied;
//   * vanilla names (_rom_X, _thumb_X, _arm_X) mean the vanilla address X, because nothing was relaid;
//   * a BL from the region to vanilla code is out of BL range: it goes through a long-call veneer (all registers kept);
//   * `code replace A B` (and `delete A B` with an object defining _thumb_X inside) becomes a redirect stub at X to the
//     object's function. Assumption: vanilla code enters [A, B) only at the provided entry points. With Fuse's
//     BL/pointer site lists (`references`) the adapter checks that and refuses otherwise; it always scans the code
//     around the range for local branches into it;
//   * `hook SYM A` becomes a redirect stub at A to the first hook; hook k calls hook k+1, the last hook calls the
//     replacement (if one) or a thunk that runs the vanilla instructions the stub displaced and jumps back to
//     A + stub size. Every vanilla pointer to A stays A (an entity's update pointer, for example, keeps its value, so
//     other code comparing it still recognises it); calls arrive at the stub, which enters the chain;
//   * `append redirect ADDR Rn` (AppendLink's command) is a stub with that register;
//   * `retarget SYM ADDR` of a pointer word writes the word; `list create` / `list add` build the lists; `shared`
//     de-duplicates like the original; `code insert` / `data insert` / `append` only place (nothing moves);
//   * refused, with the command named: providing vanilla data or ARM code (_rom_X / _arm_X definitions, i.e. `data
//     replace` meant to move every pointer), a retarget of a BL site (out of BL range), a hook inside a range the
//     patch deletes without a replacement, a stub that would cut an instruction it cannot move.
// Each redirect overwrites only the stub's bytes; with `sites` given, only those vanilla addresses may be written
// (DiamondSoul's layout.json declares them with their vanilla instructions, which the engine checks first).

import { parseJavaInt } from '../../fuse/relink/bytes';
import { R_ARM_ABS32, R_ARM_THM_CALL, SHT_PROGBITS, STB_GLOBAL, STB_WEAK, sectionAlign, type Elf32 } from '../../fuse/relink/elf32';
import { RelinkError } from '../../fuse/relink/errors';
import {
  DisplacedInstructionError,
  T,
  VENEER_SIZE,
  assembleThunk,
  blTarget,
  branchesInto,
  decodeDisplaced,
  encodeStub,
  encodeVeneer,
  stubSize,
  thunkSize,
  type Displaced,
  type StubKind,
} from './thumb';

const GBA = 0x08000000;
const hex = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

export type RelinkAdapterErrorCode =
  /** A link error of the original kind (missing symbol, collision, unknown relocation ...). */
  | 'LINK'
  /** A command or definition that cannot be expressed without re-laying out the ROM. */
  | 'UNSUPPORTED'
  /** A vanilla address the caller did not declare (layout.json sites), or a stub that does not fit its site. */
  | 'SITE'
  /** Vanilla code enters a replaced range (or a stub's displaced bytes) somewhere else than at a provided entry. */
  | 'MID_FUNCTION'
  /** A displaced instruction that cannot be moved into a thunk. */
  | 'DISPLACED'
  /** The objects do not fit the region. */
  | 'REGION_FULL';

export class RelinkAdapterError extends Error {
  constructor(
    readonly code: RelinkAdapterErrorCode,
    message: string,
    /** The object (file name) concerned, when known. */
    readonly object: string | null = null,
    /** The command (space-joined) concerned, when known. */
    readonly command: string | null = null,
  ) {
    super(message);
    this.name = 'RelinkAdapterError';
  }
}

/** A vanilla address the patch may redirect, with the stub form used there. */
export interface RelinkSite {
  address: number;
  /** Bytes the caller allows at `address` (layout.json site length). */
  len: number;
  stub: StubKind;
  what?: string;
}

export interface FixedLinkOptions {
  /** DiamondSoul ROM range for sections, lists, thunks and veneers (bus addresses). */
  region: { start: number; endExclusive: number };
  /** The input ROM (bus address 0x08000000 at offset 0): displaced instructions, literal values, checks. */
  rom: Uint8Array;
  /** When given, the only vanilla addresses that may be written (stubs, retargets), each with its stub form. */
  sites?: readonly RelinkSite[];
  /** Stub form where `sites` is not given (default 'preserve': every register kept). */
  defaultStub?: StubKind;
  /** Fuse's BL-site and pointer-site lists (vendor/fuse/relink-data): enables the "entered mid-function" check. */
  references?: { blSites: Int32Array; pointerSites: Int32Array };
  /** Bytes scanned before and after a range for local branches into it (default 0x800). */
  scanWindow?: number;
}

export interface FixedLinkWrite {
  addr: number;
  bytes: Uint8Array;
  kind: 'section' | 'list' | 'thunk' | 'veneer' | 'stub' | 'pointer';
  what: string;
}

export interface FixedLinkRedirect {
  site: number;
  len: number;
  stub: StubKind;
  target: number;
  why: 'hook' | 'replace' | 'redirect';
  /** The symbol the stub enters (the first hook, the replacement, the redirect target). */
  via: string;
}

export interface FixedLinkResult {
  writes: FixedLinkWrite[];
  /** Kept objects (after `shared` de-duplication), in link order. */
  objects: string[];
  /** Global symbols and symbol lists -> address. */
  symbols: Map<string, number>;
  sections: { object: string; section: string; index: number; addr: number; size: number }[];
  redirects: FixedLinkRedirect[];
  thunks: { site: number; addr: number; size: number; resume: number }[];
  veneers: { target: number; addr: number }[];
  lists: { name: string; addr: number; entries: number[] }[];
  /** First byte after everything placed in the region. */
  end: number;
  /** Like the original's console (shared de-duplication) plus notes on commands that only place. */
  log: string[];
}

// LinkUtil$ names (full match), as in the original
const RE_ROM = /^_rom_([0-9A-Fa-f]+)$/;
const RE_THUMB = /^_thumb_([0-9A-Fa-f]+)$/;
const RE_ARM = /^_arm_([0-9A-Fa-f]+)$/;

/** The vanilla name's kind and start address (_thumb_ without bit 0), or undefined. */
export function vanillaName(name: string): { kind: 'rom' | 'thumb' | 'arm'; start: number; value: number } | undefined {
  let m = RE_ROM.exec(name);
  if (m) {
    const v = parseJavaInt(m[1]!, 16);
    return { kind: 'rom', start: v, value: v };
  }
  m = RE_THUMB.exec(name);
  if (m) {
    const v = parseJavaInt(m[1]!, 16);
    return { kind: 'thumb', start: v & ~1, value: v | 1 };
  }
  m = RE_ARM.exec(name);
  if (m) {
    const v = parseJavaInt(m[1]!, 16);
    return { kind: 'arm', start: v, value: v };
  }
  return undefined;
}

/** Shared de-duplication of the original (highest version per id; ties keep the first). */
export function dedupShared(objs: readonly Elf32[], log: string[]): Elf32[] {
  const best = new Map<string, { version: number; index: number }>();
  objs.forEach((elf, index) => {
    if (!elf.shared) return;
    const { id, version } = elf.shared;
    const cur = best.get(id);
    if (cur !== undefined && version <= cur.version) log.push(`Dropping duplicate share ${id} version ${version}`);
    else best.set(id, { version, index });
  });
  return objs.filter((elf, index) => !elf.shared || best.get(elf.shared.id)!.index === index);
}

interface Placed {
  obj: number;
  section: number;
  name: string;
  bytes: Uint8Array;
  align: number;
  addr: number;
}

interface Hook {
  obj: number;
  sym: string;
}

const pow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;
const alignUp = (a: number, n: number) => (a + n - 1) & -n;

/**
 * Links `objects` (already loaded and in the original's order: files sorted by name, archive members in archive
 * order) at fixed addresses. Throws RelinkAdapterError; never changes `opts.rom`.
 */
export function linkFixed(objects: readonly Elf32[], opts: FixedLinkOptions): FixedLinkResult {
  try {
    return link(objects, opts);
  } catch (e) {
    // a format error of the original kind (bad hex in a name, a truncated section header ...): a LINK refusal
    if (e instanceof RelinkError && !(e instanceof RelinkAdapterError)) throw new RelinkAdapterError('LINK', e.message);
    throw e;
  }
}

function link(objects: readonly Elf32[], opts: FixedLinkOptions): FixedLinkResult {
  const log: string[] = [];
  const objs = dedupShared(objects, log);
  const rom = opts.rom;
  const read16 = (a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
  const read32 = (a: number) => (rom[a - GBA]! | (rom[a - GBA + 1]! << 8) | (rom[a - GBA + 2]! << 16) | (rom[a - GBA + 3]! << 24)) >>> 0;
  const W = opts.scanWindow ?? 0x800;
  const fail = (code: RelinkAdapterErrorCode, msg: string, obj: number | null = null, cmd: string[] | null = null): never => {
    throw new RelinkAdapterError(code, msg, obj === null ? null : objs[obj]!.name, cmd ? cmd.join(' ') : null);
  };
  const hexArg = (s: string, obj: number, cmd: string[]): number => {
    try {
      return parseJavaInt(s, 16);
    } catch (e) {
      if (e instanceof RelinkError) fail('LINK', `${objs[obj]!.name}: "${cmd.join(' ')}": ${e.message}`, obj, cmd);
      throw e;
    }
  };

  // ---------------------------------------------------------------------------------------------- commands
  const invalidated: { a: number; b: number; obj: number; cmd: string[] }[] = [];
  const hooks = new Map<number, Hook[]>();
  const retargets = new Map<number, { sym: string; obj: number }>();
  const lists: { name: string; syms: string[] }[] = [];
  const appendRedirects: { addr: number; reg: StubKind; obj: number; cmd: string[] }[] = [];
  objs.forEach((elf, idx) => {
    for (const c of elf.commands) {
      const n = c.length;
      if ((n === 2 || n === 1) && (c[0] === 'code' || c[0] === 'data') && c[1] === 'append') continue;
      if (n === 3 && (c[0] === 'code' || c[0] === 'data') && c[1] === 'insert') {
        hexArg(c[2]!, idx, c);
        log.push(`${elf.name}: "${c.join(' ')}" placed in DiamondSoul space (nothing moves)`);
      } else if (n === 4 && (c[0] === 'code' || c[0] === 'data') && c[1] === 'replace') {
        invalidated.push({ a: hexArg(c[2]!, idx, c), b: hexArg(c[3]!, idx, c), obj: idx, cmd: c });
      } else if (n === 3 && c[0] === 'delete') {
        invalidated.push({ a: hexArg(c[1]!, idx, c), b: hexArg(c[2]!, idx, c), obj: idx, cmd: c });
      } else if ((n === 3 || n === 4) && c[0] === 'hook') {
        const a = hexArg(c[2]!, idx, c);
        if (n === 4) hexArg(c[3]!, idx, c);
        hooks.set(a, [...(hooks.get(a) ?? []), { obj: idx, sym: c[1]! }]);
      } else if (n === 3 && c[0] === 'retarget') {
        const at = hexArg(c[2]!, idx, c);
        const prev = retargets.get(at);
        if (prev !== undefined) log.push(`Duplicate retarget: ${c[2]} to ${c[1]} (original: ${prev.sym})`);
        else retargets.set(at, { sym: c[1]!, obj: idx });
      } else if (n === 3 && c[0] === 'list' && c[1] === 'create') {
        if (!lists.some((l) => l.name === c[2])) lists.push({ name: c[2]!, syms: [] });
      } else if (n === 4 && c[0] === 'list' && c[1] === 'add') {
        let l = lists.find((x) => x.name === c[2]);
        if (!l) lists.push((l = { name: c[2]!, syms: [] }));
        if (!l.syms.includes(c[3]!)) l.syms.push(c[3]!);
      } else if (n === 4 && c[0] === 'append' && c[1] === 'redirect') {
        const reg = c[3]!.toLowerCase();
        if (!/^r(\d|1[0-2])$/.test(reg)) fail('UNSUPPORTED', `${elf.name}: "${c.join(' ')}": register ${c[3]} cannot hold a jump target (r0-r12 only)`, idx, c);
        appendRedirects.push({ addr: hexArg(c[2]!, idx, c), reg: reg as StubKind, obj: idx, cmd: c });
      }
      // shared / removable are handled elsewhere; anything else (the GCC banner, malformed commands) is ignored,
      // as the original does
    }
  });
  const inInvalidated = (x: number) => invalidated.find((r) => x >= r.a && x < r.b);

  // ---------------------------------------------------------------------------------------------- sections
  const code: Placed[] = [];
  const data: Placed[] = [];
  objs.forEach((elf, idx) => {
    for (const s of elf.sections) {
      if (s.name === '.text' && s.data.length > 0) code.push({ obj: idx, section: s.index, name: s.name, bytes: s.data, align: Math.max(2, safeAlign(s)), addr: 0 });
    }
  });
  objs.forEach((elf, idx) => {
    for (const s of elf.sections) {
      if (s.type === SHT_PROGBITS && s.name !== '.comment' && s.name !== '.text' && s.data.length > 0) {
        data.push({ obj: idx, section: s.index, name: s.name, bytes: s.data, align: safeAlign(s), addr: 0 });
      }
    }
  });
  function safeAlign(s: Elf32['sections'][number]): number {
    let a: number;
    try {
      a = sectionAlign(s);
    } catch {
      a = 1;
    }
    return pow2(a) ? Math.min(a, 0x1000) : 1;
  }
  let at = opts.region.start;
  for (const p of [...code, ...data]) {
    at = alignUp(at, p.align);
    p.addr = at;
    at += p.bytes.length;
  }
  const placed = [...code, ...data];
  const placedOf = (obj: number, section: number) => placed.find((p) => p.obj === obj && p.section === section);
  const listAddr = new Map<string, number>();
  for (const l of lists) {
    at = alignUp(at, 4);
    listAddr.set(l.name, at);
    at += (l.syms.length + 1) * 4;
  }

  // ---------------------------------------------------------------------------------------------- globals
  interface Def {
    obj: number;
    shndx: number;
    bind: number;
    value: number;
  }
  const globals = new Map<string, Def>();
  objs.forEach((elf, idx) => {
    for (const s of elf.symbols) {
      if (s.shndx === 0 || (s.bind !== STB_GLOBAL && s.bind !== STB_WEAK)) continue;
      const def: Def = { obj: idx, shndx: s.shndx, bind: s.bind, value: s.value };
      if (listAddr.has(s.name)) {
        if (s.bind !== STB_WEAK) fail('LINK', `Symbol collision with symbol list: ${s.name}`, idx);
        continue;
      }
      const cur = globals.get(s.name);
      if (cur !== undefined) {
        if (s.bind === STB_WEAK) continue;
        if (cur.bind === STB_WEAK) {
          globals.set(s.name, def);
          continue;
        }
        fail('LINK', `Symbol collision: ${s.name}`, idx);
      }
      globals.set(s.name, def);
    }
  });
  const symbols = new Map<string, number>();
  for (const [name, g] of globals) {
    const p = placedOf(g.obj, g.shndx);
    if (!p) fail('LINK', `Cannot find chunk for symbol: ${name} (a symbol in a section that is never placed, e.g. .bss)`, g.obj);
    symbols.set(name, (p!.addr + g.value) | 0);
  }
  for (const [name, a] of listAddr) symbols.set(name, a);

  // vanilla functions and data the objects provide
  const provided = new Map<number, string>(); // vanilla start -> _thumb_ symbol
  for (const [name, g] of globals) {
    const v = vanillaName(name);
    if (!v) continue;
    if (v.kind !== 'thumb') {
      fail(
        'UNSUPPORTED',
        `${objs[g.obj]!.name} provides ${name}: replacing vanilla ${v.kind === 'rom' ? 'data' : 'ARM code'} at ${hex(v.start)} needs every pointer to it moved (a relayout); only Thumb functions can be replaced here.`,
        g.obj,
      );
    }
    const r = inInvalidated(v.start);
    if (!r) {
      fail(
        'UNSUPPORTED',
        `${objs[g.obj]!.name} defines ${name} without a "code replace" or "delete" over ${hex(v.start)}: the vanilla function would stay valid next to it (the original relinker breaks on that too).`,
        g.obj,
      );
    }
    provided.set(v.start, name);
  }

  // ---------------------------------------------------------------------------------------------- redirects
  const siteOf = (addr: number, obj: number, cmd: string[] | null, forced?: StubKind): { kind: StubKind; len: number } => {
    const what = cmd ? `"${cmd.join(' ')}"` : `the redirect at ${hex(addr)}`;
    if (addr & 1) fail('SITE', `${objs[obj]!.name}: ${what}: ${hex(addr)} is not halfword aligned.`, obj, cmd);
    if (opts.sites) {
      const s = opts.sites.find((x) => x.address === addr);
      if (!s) fail('SITE', `${objs[obj]!.name}: ${what} writes vanilla address ${hex(addr)}, which this mod does not declare (layout.json sites); a different patch file needs a layout update.`, obj, cmd);
      const kind = forced ?? s!.stub;
      const len = stubSize(kind, addr);
      if (len > s!.len) fail('SITE', `${objs[obj]!.name}: ${what}: a ${kind} stub at ${hex(addr)} needs ${len} bytes, the site allows ${s!.len}.`, obj, cmd);
      return { kind, len };
    }
    const kind = forced ?? opts.defaultStub ?? 'preserve';
    return { kind, len: stubSize(kind, addr) };
  };
  interface PendingRedirect {
    site: number;
    kind: StubKind;
    len: number;
    why: FixedLinkRedirect['why'];
    via: string;
    /** Resolved once everything is placed. */
    target: () => number;
    obj: number;
  }
  const pending: PendingRedirect[] = [];
  const hookAddr = (h: Hook): number => {
    const a = symbols.get(h.sym);
    if (a === undefined) fail('LINK', `${objs[h.obj]!.name}: the hook symbol ${h.sym} is not a global symbol (the original relinker cannot map it either).`, h.obj);
    return a!;
  };
  // provided functions (code replace / delete + _thumb_X)
  for (const [x, name] of provided) {
    const g = globals.get(name)!;
    const chain = hooks.get(x);
    const s = siteOf(x, g.obj, invalidated.find((r) => x >= r.a && x < r.b)!.cmd);
    pending.push({
      site: x,
      ...s,
      why: chain ? 'hook' : 'replace',
      via: chain ? chain[0]!.sym : name,
      target: () => (chain ? hookAddr(chain[0]!) : symbols.get(name)!),
      obj: g.obj,
    });
  }
  // hooks without a replacement: a stub to the first hook, a thunk for the vanilla body
  const thunkSites: { site: number; displaced: Displaced[]; size: number; resume: number; addr: number }[] = [];
  for (const [a, chain] of hooks) {
    if (provided.has(a)) continue;
    const h0 = chain[0]!;
    const cmd = objs[h0.obj]!.commands.find((c) => c[0] === 'hook' && c[1] === h0.sym) ?? null;
    if (inInvalidated(a)) fail('UNSUPPORTED', `${objs[h0.obj]!.name}: "${cmd?.join(' ')}" hooks ${hex(a)} inside a range the patch deletes, and nothing provides _thumb_${a.toString(16).toUpperCase().padStart(8, '0')}: the last hook would have nothing to call.`, h0.obj, cmd);
    const s = siteOf(a, h0.obj, cmd);
    let displaced: Displaced[];
    try {
      displaced = decodeDisplaced(read16, a, s.len);
    } catch (e) {
      if (e instanceof DisplacedInstructionError) fail('DISPLACED', `${objs[h0.obj]!.name}: "${cmd?.join(' ')}": the stub at ${hex(a)} displaces an instruction that cannot be moved: ${e.message}`, h0.obj, cmd);
      throw e;
    }
    const inside = branchesInto(read16, Math.max(0x080000c0, a - W), a + W, a, a + s.len);
    if (inside.length) fail('MID_FUNCTION', `${objs[h0.obj]!.name}: "${cmd?.join(' ')}": code at ${inside.map((x) => hex(x.at)).join(', ')} branches into the ${s.len} bytes the stub at ${hex(a)} replaces.`, h0.obj, cmd);
    pending.push({ site: a, ...s, why: 'hook', via: h0.sym, target: () => hookAddr(h0), obj: h0.obj });
    thunkSites.push({ site: a, displaced: displaced!, size: thunkSize(displaced!), resume: a + s.len, addr: 0 });
  }
  thunkSites.sort((x, y) => x.site - y.site);
  // append redirect ADDR Rn (AppendLink): to _thumb_ADDR as the objects define it; nothing when that is ADDR itself
  for (const r of appendRedirects) {
    const name = `_thumb_${r.addr.toString(16).toUpperCase().padStart(8, '0')}`;
    const g = globals.get(name);
    if (!g) continue;
    if (pending.some((p) => p.site === r.addr)) {
      // the same function is already redirected because the object also replaces it: keep that stub, with this register
      const p = pending.find((x) => x.site === r.addr)!;
      const s = siteOf(r.addr, r.obj, r.cmd, r.reg);
      p.kind = s.kind;
      p.len = s.len;
      continue;
    }
    const s = siteOf(r.addr, r.obj, r.cmd, r.reg);
    pending.push({ site: r.addr, ...s, why: 'redirect', via: name, target: () => symbols.get(name)!, obj: r.obj });
  }
  pending.sort((x, y) => x.site - y.site);
  for (let i = 1; i < pending.length; i++) {
    const p = pending[i - 1]!;
    const q = pending[i]!;
    if (q.site < p.site + p.len) fail('SITE', `The stubs at ${hex(p.site)} (${p.len} bytes) and ${hex(q.site)} overlap.`, q.obj);
  }

  // entered only at the provided entries: Fuse's site lists, when given
  if (opts.references) {
    const { blSites, pointerSites } = opts.references;
    const entries = new Set(pending.map((p) => p.site));
    const bad = (lo: number, hi: number, own: [number, number] | null): string[] => {
      const out: string[] = [];
      const outside = (s: number) => !own || s < own[0] || s >= own[1];
      for (const s of blSites) {
        if (!outside(s)) continue;
        const t = blTarget(read16(s), read16(s + 2), s);
        if (t !== null && t >= lo && t < hi && !entries.has(t)) out.push(`BL at ${hex(s)} -> ${hex(t)}`);
      }
      for (const s of pointerSites) {
        if (!outside(s) || s - GBA + 4 > rom.length) continue;
        const v = read32(s) & ~1;
        if (v >= lo && v < hi && !entries.has(v)) out.push(`pointer at ${hex(s)} -> ${hex(v)}`);
      }
      return out;
    };
    for (const r of invalidated) {
      const hits = bad(r.a, r.b, [r.a, r.b]);
      if (hits.length) fail('MID_FUNCTION', `${objs[r.obj]!.name}: "${r.cmd.join(' ')}": vanilla code enters the range elsewhere than at a provided function start (${hits.slice(0, 4).join('; ')}).`, r.obj, r.cmd);
    }
    for (const t of thunkSites) {
      const hits = bad(t.site + 1, t.resume, null);
      if (hits.length) fail('MID_FUNCTION', `The stub at ${hex(t.site)} would replace bytes that vanilla code jumps to (${hits.slice(0, 4).join('; ')}).`);
    }
  }
  // local branches into a replaced range (from outside it), except to provided entries
  for (const r of invalidated) {
    const entries = new Set(pending.map((p) => p.site));
    const hits = [
      ...branchesInto(read16, Math.max(0x080000c0, r.a - W), r.a, r.a - 1, r.b),
      ...branchesInto(read16, r.b, r.b + W, r.a - 1, r.b),
    ].filter((h) => !entries.has(h.target));
    if (hits.length && pending.some((p) => p.site >= r.a && p.site < r.b)) {
      fail('MID_FUNCTION', `${objs[r.obj]!.name}: "${r.cmd.join(' ')}": code at ${hits.map((h) => hex(h.at)).join(', ')} branches into the replaced range.`, r.obj, r.cmd);
    }
  }

  // thunks
  for (const t of thunkSites) {
    at = alignUp(at, 4);
    t.addr = at;
    at += t.size;
  }
  const thunkAt = new Map(thunkSites.map((t) => [t.site, t.addr]));

  // ---------------------------------------------------------------------------------------------- resolution
  type Purpose = 'call' | 'abs' | 'list' | 'retarget';
  const resolve = (name: string, obj: number, purpose: Purpose): number | undefined => {
    const v = vanillaName(name);
    // 1. the hook chain (relocations only)
    if (obj >= 0 && v && hooks.has(v.start)) {
      const chain = hooks.get(v.start)!;
      const idx = chain.findIndex((h) => h.obj === obj);
      if (idx < 0) return purpose === 'call' ? hookAddr(chain[0]!) : v.value; // the stub at the address enters the chain
      if (idx + 1 < chain.length) return hookAddr(chain[idx + 1]!);
      const own = symbols.get(name);
      if (own !== undefined) return own;
      const th = thunkAt.get(v.start);
      if (th === undefined) return fail('UNSUPPORTED', `${objs[obj]!.name}: the last hook of ${hex(v.start)} has no vanilla function to call.`, obj);
      return th | 1;
    }
    // 2. globals (a provided vanilla function keeps its vanilla address, except for direct calls) and symbol lists
    const own = symbols.get(name);
    if (own !== undefined) return v && purpose !== 'call' ? v.value : own;
    // 3. local symbols of the same object (relocations only)
    if (obj >= 0) {
      const local = objs[obj]!.symbols.find((s) => s.shndx !== 0 && s.name === name);
      if (local) {
        const p = placedOf(obj, local.shndx);
        if (!p) fail('LINK', `Cannot find chunk for local symbol: ${local.name}`, obj);
        return (p!.addr + local.value) | 0;
      }
    }
    // 4. vanilla names: the vanilla address itself
    if (v) {
      const r = inInvalidated(v.start);
      if (r) fail('LINK', `${obj >= 0 ? objs[obj]!.name + ': ' : ''}${name} lies in the range "${r.cmd.join(' ')}" removes, and no object provides it (Converter cannot find address ${v.start.toString(16).toUpperCase()}).`, obj >= 0 ? obj : null);
      if (purpose === 'call' && v.kind === 'arm') fail('UNSUPPORTED', `${obj >= 0 ? objs[obj]!.name + ': ' : ''}a Thumb BL to ARM code ${name} (needs BLX, which the GBA does not have).`, obj >= 0 ? obj : null);
      return v.value;
    }
    return undefined;
  };

  // ---------------------------------------------------------------------------------------------- relocations -> veneers
  interface Reloc {
    p: Placed;
    offset: number;
    type: number;
    symbol: string;
    S: number;
  }
  const relocs: Reloc[] = [];
  for (const p of placed) {
    const elf = objs[p.obj]!;
    for (const r of elf.relocs) {
      if (r.section !== p.section) continue;
      if (r.type !== R_ARM_ABS32 && r.type !== R_ARM_THM_CALL) fail('LINK', `Unimplemented relocation type: ${r.type} in ${elf.fileSymbol.name}`, p.obj);
      if (r.offset < 0 || r.offset + 4 > p.bytes.length) fail('LINK', `${elf.name}: relocation at ${p.name}+0x${r.offset.toString(16)} is outside the section.`, p.obj);
      const S = resolve(r.symbol, p.obj, r.type === R_ARM_THM_CALL ? 'call' : 'abs');
      if (S === undefined) fail('LINK', `Missing symbol: ${r.symbol}`, p.obj);
      relocs.push({ p, offset: r.offset, type: r.type, symbol: r.symbol, S: S! });
    }
  }
  const veneerTargets = new Set<number>();
  const inRange = (from: number, to: number) => {
    const d = (to & ~1) - (from + 4);
    return d >= -0x400000 && d < 0x400000;
  };
  const blDesired = (rl: Reloc): number => {
    const o = rl.offset;
    const hi = rl.p.bytes[o]! | (rl.p.bytes[o + 1]! << 8);
    const lo = rl.p.bytes[o + 2]! | (rl.p.bytes[o + 3]! << 8);
    const addend = ((hi << 21) | ((lo & 0x7ff) << 10)) >> 9;
    return (rl.S + addend + 4) | 0;
  };
  for (const rl of relocs) {
    if (rl.type !== R_ARM_THM_CALL) continue;
    const want = blDesired(rl);
    if (!inRange(rl.p.addr + rl.offset, want)) veneerTargets.add((want | 1) >>> 0);
  }
  for (const t of thunkSites) for (const d of t.displaced) if (d.kind === 'bl') veneerTargets.add((d.target | 1) >>> 0);
  const veneers = [...veneerTargets].sort((a, b) => a - b).map((target) => {
    at = alignUp(at, 4);
    const v = { target, addr: at };
    at += VENEER_SIZE;
    return v;
  });
  const veneerAt = new Map(veneers.map((v) => [v.target, v.addr]));
  if (at > opts.region.endExclusive) {
    fail('REGION_FULL', `The relink objects need ${at - opts.region.start} bytes; the DiamondSoul region ${hex(opts.region.start)} holds ${opts.region.endExclusive - opts.region.start}.`);
  }

  // ---------------------------------------------------------------------------------------------- bytes
  const writes: FixedLinkWrite[] = [];
  for (const p of placed) {
    const out = p.bytes.slice();
    const w32 = (o: number, v: number) => {
      out[o] = v & 255;
      out[o + 1] = (v >>> 8) & 255;
      out[o + 2] = (v >>> 16) & 255;
      out[o + 3] = (v >>> 24) & 255;
    };
    for (const rl of relocs) {
      if (rl.p !== p) continue;
      const o = rl.offset;
      const P = p.addr + o;
      if (rl.type === R_ARM_ABS32) {
        const addend = (p.bytes[o]! | (p.bytes[o + 1]! << 8) | (p.bytes[o + 2]! << 16) | (p.bytes[o + 3]! << 24)) | 0;
        w32(o, (rl.S + addend) | 0);
      } else {
        const want = blDesired(rl);
        const to = inRange(P, want) ? want : veneerAt.get((want | 1) >>> 0)!;
        const [hi, lo] = T.bl(P, to & ~1);
        const ohi = p.bytes[o]! | (p.bytes[o + 1]! << 8);
        const olo = p.bytes[o + 2]! | (p.bytes[o + 3]! << 8);
        // keep the original prefix bits (BL / BLX encodings of the halfwords), as the original does
        const nhi = (ohi & 0xf800) | (hi & 0x7ff);
        const nlo = (olo & 0xf800) | (lo & 0x7ff);
        out[o] = nhi & 255;
        out[o + 1] = nhi >>> 8;
        out[o + 2] = nlo & 255;
        out[o + 3] = nlo >>> 8;
      }
    }
    writes.push({ addr: p.addr, bytes: out, kind: 'section', what: `${objs[p.obj]!.name} ${p.name}` });
  }
  const listOut: FixedLinkResult['lists'] = [];
  for (const l of lists) {
    const entries = l.syms.map((sym) => {
      const v = resolve(sym, -1, 'list');
      if (v === undefined) return fail('LINK', `Cannot resolve symbol ${sym} to add to symbol list ${l.name}`);
      return v >>> 0;
    });
    const bytes = new Uint8Array((entries.length + 1) * 4);
    entries.forEach((v, i) => bytes.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255], i * 4));
    const addr = listAddr.get(l.name)!;
    writes.push({ addr, bytes, kind: 'list', what: `symbol list ${l.name}` });
    listOut.push({ name: l.name, addr, entries });
  }
  const thunks: FixedLinkResult['thunks'] = [];
  for (const t of thunkSites) {
    const bytes = assembleThunk(t.addr, t.displaced, t.resume, read32, (target) => veneerAt.get((target | 1) >>> 0)!);
    if (bytes.length !== t.size) throw new Error('thunk size mismatch');
    writes.push({ addr: t.addr, bytes, kind: 'thunk', what: `vanilla entry of ${hex(t.site)} (displaced ${t.resume - t.site} bytes)` });
    thunks.push({ site: t.site, addr: t.addr, size: t.size, resume: t.resume });
  }
  for (const v of veneers) writes.push({ addr: v.addr, bytes: encodeVeneer(v.target), kind: 'veneer', what: `long call to ${hex(v.target & ~1)}` });
  const redirects: FixedLinkRedirect[] = [];
  for (const p of pending) {
    const target = p.target();
    writes.push({ addr: p.site, bytes: encodeStub(p.kind, p.site, target), kind: 'stub', what: `${p.why} ${hex(p.site)} -> ${p.via}` });
    redirects.push({ site: p.site, len: p.len, stub: p.kind, target: (target | 1) >>> 0, why: p.why, via: p.via });
  }
  // retargets of pointer words
  for (const [addr, r] of retargets) {
    const cmd = objs[r.obj]!.commands.find((c) => c[0] === 'retarget' && c[1] === r.sym) ?? ['retarget', r.sym, addr.toString(16)];
    const isBl = opts.references ? bsearch(opts.references.blSites, addr) : blTarget(read16(addr), read16(addr + 2), addr) !== null;
    if (isBl) fail('UNSUPPORTED', `${objs[r.obj]!.name}: "${cmd.join(' ')}" retargets a BL at ${hex(addr)}; a BL from vanilla code cannot reach DiamondSoul space.`, r.obj, cmd);
    if (opts.references && !bsearch(opts.references.pointerSites, addr)) fail('UNSUPPORTED', `${objs[r.obj]!.name}: "${cmd.join(' ')}": ${hex(addr)} is not a known pointer site.`, r.obj, cmd);
    if (opts.sites && !opts.sites.some((s) => addr >= s.address && addr + 4 <= s.address + s.len)) {
      fail('SITE', `${objs[r.obj]!.name}: "${cmd.join(' ')}" writes vanilla address ${hex(addr)}, which this mod does not declare (layout.json sites).`, r.obj, cmd);
    }
    const v = resolve(r.sym, -1, 'retarget');
    if (v === undefined) fail('LINK', `Missing symbol: ${r.sym}`, r.obj, cmd);
    writes.push({ addr, bytes: Uint8Array.of(v! & 255, (v! >>> 8) & 255, (v! >>> 16) & 255, (v! >>> 24) & 255), kind: 'pointer', what: `retarget ${hex(addr)} -> ${r.sym}` });
  }
  writes.sort((a, b) => a.addr - b.addr);

  return {
    writes,
    objects: objs.map((o) => o.name),
    symbols,
    sections: placed.map((p) => ({ object: objs[p.obj]!.name, section: p.name, index: p.section, addr: p.addr, size: p.bytes.length })),
    redirects,
    thunks,
    veneers,
    lists: listOut,
    end: at,
    log,
  };
}

function bsearch(a: Int32Array, v: number): boolean {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (a[m]! < (v | 0)) lo = m + 1;
    else hi = m;
  }
  return lo < a.length && a[lo] === (v | 0);
}
