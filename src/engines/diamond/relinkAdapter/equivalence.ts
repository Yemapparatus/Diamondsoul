// Instruction-level equivalence of a fixed-address link (linkFixed) with the original relinker's output for the
// same objects (Fuse's ReplaceLink: our byte-identical port src/engines/fuse/relink, or the original itself through
// tools/re/relink-oracle.js). Used by tests/diamond-relinkAdapter-sdk.test.ts; not part of the page.
//
// The two images place everything at different addresses, so they are compared modulo addresses:
//   * every object section: the bytes outside relocation sites are equal, and each relocation (R_ARM_ABS32 word,
//     R_ARM_THM_CALL target) means the same thing in both, after mapping both values to a canonical target:
//       - an address inside an object section -> (object, section, offset, Thumb bit);
//       - an address inside a symbol list -> (list, offset);
//       - ours: a veneer -> what it jumps to; a thunk -> the vanilla function it stands for; a vanilla address with a
//         redirect stub -> what the stub enters; anything else is the vanilla address itself;
//       - the original's: a relocated vanilla address -> the vanilla address (inverse of its converter, including the
//         2 bytes a hooked chunk start gives up to the hook mapping);
//   * every symbol list: the same entries (canonical);
//   * every vanilla address the original maps into an object (a replaced function, a hooked entry) is redirected by
//     our stubs to the same canonical target, and we redirect nothing else.

import { R_ARM_ABS32, R_ARM_THM_CALL, type Elf32 } from '../../fuse/relink/elf32';
import type { FixedLinkResult } from './link';
import { blTarget } from './thumb';

export interface OriginalLink {
  rom: Uint8Array;
  /** Converter entries: vanilla [so, so + size) -> [ln, ln + size). */
  mappings: ReadonlyArray<{ so: number; size: number; ln: number }>;
  /** "%s - %08X" lines of the original: globals and symbol lists. */
  symbols: ReadonlyArray<readonly [string, number]>;
}

export type Canon =
  | { kind: 'obj'; obj: number; section: number; off: number; thumb: number }
  | { kind: 'list'; name: string; off: number }
  | { kind: 'vanilla'; addr: number; thumb: number }
  | { kind: 'unknown'; value: number };

export interface EquivalenceReport {
  ok: boolean;
  sections: { object: string; section: string; ours: number; original: number; size: number; relocs: number }[];
  relocations: number;
  entries: { site: number; target: string }[];
  mismatches: string[];
}

const GBA = 0x08000000;
const hex = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
export const canonText = (c: Canon): string =>
  c.kind === 'obj'
    ? `obj${c.obj}.s${c.section}+0x${c.off.toString(16)}${c.thumb ? '|1' : ''}`
    : c.kind === 'list'
      ? `list ${c.name}+0x${c.off.toString(16)}`
      : c.kind === 'vanilla'
        ? `vanilla ${hex(c.addr)}${c.thumb ? '|1' : ''}`
        : `?${hex(c.value)}`;

const rd16 = (b: Uint8Array, a: number) => b[a - GBA]! | (b[a - GBA + 1]! << 8);
const rd32 = (b: Uint8Array, a: number) => (b[a - GBA]! | (b[a - GBA + 1]! << 8) | (b[a - GBA + 2]! << 16) | (b[a - GBA + 3]! << 24)) >>> 0;

/**
 * Compares `ours` (applied to `oursRom`) with the original link. `objects` are the kept objects in link order
 * (dedupShared of the loaded list), the same for both.
 */
export function compareWithOriginal(objects: readonly Elf32[], ours: FixedLinkResult, oursRom: Uint8Array, original: OriginalLink): EquivalenceReport {
  const mismatches: string[] = [];
  const syms = new Map(original.symbols.map(([n, a]) => [n, a >>> 0]));
  // the original's placement of each section: from a global defined in it, else by a masked search
  const placed = ours.sections.map((s) => {
    const obj = objects.findIndex((o) => o.name === s.object && o.sections[s.index]?.name === s.section);
    return { ...s, ours: s.addr, obj, orig: -1 };
  });
  const vanillaCovered = (a: number) => original.mappings.some((m) => a >= m.ln && a < m.ln + m.size && !placed.some((p) => p.orig >= 0 && m.ln >= p.orig && m.ln < p.orig + p.size));
  for (const p of placed) {
    const elf = objects[p.obj]!;
    // a global (or weak) this object's definition won: the same rule in both links
    const g = elf.symbols.find((x) => x.shndx === p.index && (x.bind === 1 || x.bind === 2) && syms.has(x.name) && ours.symbols.get(x.name) === ((p.ours + x.value) | 0));
    if (g) p.orig = (syms.get(g.name)! - g.value) >>> 0;
  }
  for (const p of placed) {
    if (p.orig >= 0) continue;
    const elf = objects[p.obj]!;
    const data = elf.sections[p.index]!.data;
    const masked = new Uint8Array(data.length);
    for (const r of elf.relocs) if (r.section === p.index) masked.fill(1, r.offset, r.offset + 4);
    const hits: number[] = [];
    for (let o = 0; o + data.length <= original.rom.length; o += 2) {
      const a = GBA + o;
      let same = true;
      for (let i = 0; i < data.length && same; i++) if (!masked[i] && original.rom[o + i] !== data[i]) same = false;
      if (same && !vanillaCovered(a)) hits.push(a);
      if (hits.length > 1) break;
    }
    if (hits.length === 1) p.orig = hits[0]!;
    else mismatches.push(`${p.object} ${p.section}: ${hits.length ? 'several' : 'no'} places in the original image`);
  }
  const listOrig = new Map(ours.lists.map((l) => [l.name, syms.get(l.name)]));
  const hooked = new Set<number>();
  for (const o of objects) for (const c of o.commands) if (c[0] === 'hook' && (c.length === 3 || c.length === 4)) hooked.add(parseInt(c[2]!, 16));

  const inObj = (v: number, which: 'ours' | 'orig'): Canon | null => {
    for (const p of placed) {
      const base = which === 'ours' ? p.ours : p.orig;
      if (base < 0) continue;
      if (v >= base && v < base + p.size) return { kind: 'obj', obj: p.obj, section: p.index, off: v - base, thumb: 0 };
    }
    return null;
  };
  const withThumb = (c: Canon, t: number): Canon => (c.kind === 'obj' || c.kind === 'vanilla' ? { ...c, thumb: t } : c);

  const canonOriginal = (value: number): Canon => {
    const t = value & 1;
    const v = (value & ~1) >>> 0;
    const o = inObj(v, 'orig');
    if (o) return withThumb(o, t);
    for (const [name, at] of listOrig) {
      const l = ours.lists.find((x) => x.name === name)!;
      if (at !== undefined && value >= at && value < at + (l.entries.length + 1) * 4) return { kind: 'list', name, off: value - at };
    }
    for (const m of original.mappings) if (v >= m.ln && v < m.ln + m.size) return { kind: 'vanilla', addr: m.so + (v - m.ln), thumb: t };
    // the first 2 bytes of a hooked chunk belong to the hook's mapping entry
    for (const m of original.mappings) if (hooked.has(m.so - 2) && v >= m.ln - 2 && v < m.ln) return { kind: 'vanilla', addr: m.so - 2 + (v - (m.ln - 2)), thumb: t };
    return { kind: 'unknown', value };
  };
  const canonOurs = (value: number, depth = 0): Canon => {
    const t = value & 1;
    const v = (value & ~1) >>> 0;
    if (depth > 8) return { kind: 'unknown', value };
    const ven = ours.veneers.find((x) => v >= x.addr && v < x.addr + 12);
    if (ven) return canonOurs(ven.target, depth + 1);
    const th = ours.thunks.find((x) => v >= x.addr && v < x.addr + x.size);
    if (th) return { kind: 'vanilla', addr: th.site, thumb: t };
    const o = inObj(v, 'ours');
    if (o) return withThumb(o, t);
    const l = ours.lists.find((x) => value >= x.addr && value < x.addr + (x.entries.length + 1) * 4);
    if (l) return { kind: 'list', name: l.name, off: value - l.addr };
    const stub = ours.redirects.find((r) => r.site === v);
    if (stub) return canonOurs(stub.target, depth + 1);
    return { kind: 'vanilla', addr: v, thumb: t };
  };
  const same = (a: Canon, b: Canon) => canonText(a) === canonText(b);

  let relocations = 0;
  const sections: EquivalenceReport['sections'] = [];
  for (const p of placed) {
    if (p.orig < 0) continue;
    const elf = objects[p.obj]!;
    const data = elf.sections[p.index]!.data;
    const relocs = elf.relocs.filter((r) => r.section === p.index);
    const site = new Uint8Array(data.length);
    for (const r of relocs) site.fill(1, r.offset, r.offset + 4);
    for (let i = 0; i < data.length; i++) {
      if (site[i]) continue;
      const a = oursRom[p.ours - GBA + i];
      const b = original.rom[p.orig - GBA + i];
      if (a !== b) {
        mismatches.push(`${p.object} ${p.section}+0x${i.toString(16)}: byte ${a} (ours) vs ${b} (original)`);
        break;
      }
    }
    for (const r of relocs) {
      relocations++;
      const where = `${p.object} ${p.section}+0x${r.offset.toString(16)} (${r.symbol})`;
      if (r.type === R_ARM_ABS32) {
        const addend = (data[r.offset]! | (data[r.offset + 1]! << 8) | (data[r.offset + 2]! << 16) | (data[r.offset + 3]! << 24)) | 0;
        const so = (rd32(original.rom, p.orig + r.offset) - addend) >>> 0;
        const su = (rd32(oursRom, p.ours + r.offset) - addend) >>> 0;
        const co = canonOriginal(so);
        const cu = canonOurs(su);
        if (!same(co, cu)) mismatches.push(`${where}: word means ${canonText(cu)} (ours ${hex(su)}) vs ${canonText(co)} (original ${hex(so)})`);
      } else if (r.type === R_ARM_THM_CALL) {
        const to = blTarget(rd16(original.rom, p.orig + r.offset), rd16(original.rom, p.orig + r.offset + 2), p.orig + r.offset);
        const tu = blTarget(rd16(oursRom, p.ours + r.offset), rd16(oursRom, p.ours + r.offset + 2), p.ours + r.offset);
        if (to === null || tu === null) {
          mismatches.push(`${where}: not a BL`);
          continue;
        }
        const co = withThumb(canonOriginal(to), 0);
        const cu = withThumb(canonOurs(tu | 1), 0);
        if (!same(co, cu)) mismatches.push(`${where}: BL to ${canonText(cu)} (ours ${hex(tu)}) vs ${canonText(co)} (original ${hex(to)})`);
      }
    }
    sections.push({ object: p.object, section: p.section, ours: p.ours, original: p.orig, size: p.size, relocs: relocs.length });
  }
  for (const l of ours.lists) {
    const at = listOrig.get(l.name);
    if (at === undefined) {
      mismatches.push(`symbol list ${l.name}: not in the original`);
      continue;
    }
    for (let i = 0; i <= l.entries.length; i++) {
      const o = rd32(original.rom, at + 4 * i);
      const u = rd32(oursRom, l.addr + 4 * i);
      if (i === l.entries.length) {
        if (o !== 0 || u !== 0) mismatches.push(`symbol list ${l.name}: not NULL-terminated`);
        continue;
      }
      if (!same(canonOriginal(o), canonOurs(u))) mismatches.push(`symbol list ${l.name}[${i}]: ${canonText(canonOurs(u))} vs ${canonText(canonOriginal(o))}`);
    }
  }
  // entries: what the original maps into an object = what our stubs enter
  const entries: EquivalenceReport['entries'] = [];
  const objectEntries = original.mappings.filter((m) => inObj(m.ln & ~1, 'orig'));
  for (const m of objectEntries) {
    const co = canonOriginal(m.ln | 1);
    const cu = canonOurs((m.so | 1) >>> 0);
    entries.push({ site: m.so, target: canonText(cu) });
    if (!ours.redirects.some((r) => r.site === m.so)) mismatches.push(`${hex(m.so)}: the original maps it into an object (${canonText(co)}), we do not redirect it`);
    else if (!same(withThumb(co, 1), withThumb(cu, 1))) mismatches.push(`${hex(m.so)}: we enter ${canonText(cu)}, the original ${canonText(co)}`);
  }
  for (const r of ours.redirects) if (!objectEntries.some((m) => m.so === r.site)) mismatches.push(`${hex(r.site)}: redirected by us, not mapped into an object by the original`);
  return { ok: mismatches.length === 0, sections, relocations, entries, mismatches };
}
