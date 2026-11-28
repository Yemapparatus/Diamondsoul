// DiamondSoul templates: literal hex with relocation holes, produced by tools/build-diamond.mjs from src-asm/diamond
// (the browser never assembles). The instantiation here is the same algorithm as the build tool's self-check
// (`instantiateTemplate` / `makeResolver` in tools/build-diamond.mjs); tests/diamond-templates.test.ts compares them.

import { DiamondError, hex32 } from './errors';

export interface DsTemplateEntry {
  /** "DS+0xNNNN" (offset from the DiamondSoul ROM base) or "0x08XXXXXX" (fixed vanilla site). */
  site: string;
  len: number;
  holes: number;
  hex: string;
}

export interface DsExpectEntry {
  site: string;
  len: number;
  hex: string;
}

export interface DsModuleTemplates {
  /** Public-build stand-in (vendor-stub/diamond): no code. */
  stub?: boolean;
  /** Placeholder written before the module's sources exist. */
  placeholder?: boolean;
  format: string;
  module: string;
  layoutVersion: number;
  sourceSha256: string;
  frameHook: { index: number; label: string } | null;
  exports?: Record<string, string>;
  /** label -> offset from the DiamondSoul ROM base ("0xNNNN"). */
  symbols: Record<string, string>;
  templates: Record<string, DsTemplateEntry>;
  expect: Record<string, DsExpectEntry>;
}

export interface DsBases {
  /** DiamondSoul ROM base (0x087B0000). */
  rom: number;
  /** DiamondSoul RAM base (0x0203F000). */
  ram: number;
}

/** Absolute address of a template's first byte. */
export function templateSite(t: { site: string }, bases: DsBases): number {
  return t.site.startsWith('DS+') ? (bases.rom + parseInt(t.site.slice(3), 16)) >>> 0 : parseInt(t.site, 16) >>> 0;
}

/** Resolves hole expressions against the symbol tables of the loaded modules. */
export function makeResolver(symbols: Readonly<Record<string, Readonly<Record<string, string>>>>, bases: DsBases): (expr: string) => number {
  return (expr) => {
    if (expr.startsWith('dsram+')) return (bases.ram + parseInt(expr.slice(6), 16)) >>> 0;
    if (expr.startsWith('ds:')) {
      let e = expr.slice(3);
      let thumb = 0;
      if (e.endsWith('|1')) {
        thumb = 1;
        e = e.slice(0, -2);
      }
      let plus = 0;
      const pi = e.indexOf('+');
      if (pi >= 0) {
        plus = parseInt(e.slice(pi + 1), 16);
        e = e.slice(0, pi);
      }
      const dot = e.indexOf('.');
      const mod = e.slice(0, dot);
      const label = e.slice(dot + 1);
      const off = symbols[mod]?.[label];
      if (off === undefined) throw new DiamondError('BAD_REFERENCE', `Unknown DiamondSoul symbol ${mod}.${label}.`, mod);
      return ((bases.rom + parseInt(off, 16) + plus) | thumb) >>> 0;
    }
    if (/^0x[0-9A-Fa-f]+$/.test(expr)) return parseInt(expr, 16) >>> 0;
    throw new DiamondError('BAD_REFERENCE', `Bad template hole ${expr}.`);
  };
}

/** The bytes of a template placed at `site`. */
export function instantiateTemplate(hex: string, site: number, resolve: (expr: string) => number): Uint8Array {
  const out: number[] = [];
  const re = /\{(u32|bl)\(([^)]+)\)\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const lit = (s: string) => {
    if (s.length % 2) throw new DiamondError('BAD_REFERENCE', 'Malformed template (odd hex run).');
    for (let i = 0; i < s.length; i += 2) out.push(parseInt(s.slice(i, i + 2), 16));
  };
  while ((m = re.exec(hex))) {
    lit(hex.slice(last, m.index));
    const v = resolve(m[2]!) >>> 0;
    if (m[1] === 'u32') out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24);
    else {
      const at = site + out.length;
      const off = (v & ~1) - (at + 4);
      if (off < -0x400000 || off >= 0x400000) throw new DiamondError('BAD_REFERENCE', `A BL from ${hex32(at)} cannot reach ${hex32(v)}.`, null, at);
      const hi = 0xf000 | ((off >> 12) & 0x7ff);
      const lo = 0xf800 | ((off >> 1) & 0x7ff);
      out.push(hi & 0xff, hi >> 8, lo & 0xff, lo >> 8);
    }
    last = m.index + m[0].length;
  }
  lit(hex.slice(last));
  return Uint8Array.from(out);
}

export function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}
