// Throwaway verifier script: random corruptions of SDK ELF objects / tars, our parsers vs the original
// Elf32 / TarArchive (relink-oracle internals). Inputs that would make the original scan from a large
// negative string offset (minutes-long loop) are skipped.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseElf32 } from '../../../src/engines/fuse/relink/elf32';
import { parseTar } from '../../../src/engines/fuse/relink/tar';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const oracle = require(path.join(ROOT, 'tools/re/relink-oracle.js'));
const N = Number(process.argv.slice(2).filter((a) => a !== '--')[0] ?? 2000);
let x = 0x5eed;
const rnd = (): number => {
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return (x >>> 0) / 4294967296;
};
const ri = (n: number): number => Math.floor(rnd() * n);
const objs = fs.readdirSync(path.join(ROOT, 'research/sdk/obj')).map((f) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk/obj', f))));
const tars = fs.readdirSync(path.join(ROOT, 'research/sdk')).filter((f) => f.endsWith('.tar')).map((f) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk', f))));
const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** true when some string offset the original would scan from is a large negative number. */
function risky(b: Uint8Array): boolean {
  try {
    if (b.length < 52) return false;
    const v = dv(b);
    const shoff = v.getInt32(32, true);
    const shentsize = v.getInt16(46, true);
    const shnum = v.getInt16(48, true);
    const shstrndx = v.getInt16(50, true);
    const q = (shoff + Math.imul(shstrndx, shentsize) + 16) | 0;
    if (q < 0 || q + 4 > b.length) return false;
    const shstrOff = v.getInt32(q, true);
    const secs: Array<{ off: number; size: number; link: number; name: string; type: number }> = [];
    for (let o = 0; o < shnum; o++) {
      const i = (shoff + Math.imul(o, shentsize)) | 0;
      if (i < 0 || i + 40 > b.length) return false;
      const nameOff = (shstrOff + v.getInt32(i, true)) | 0;
      if (nameOff < -1000) return true;
      secs.push({ off: v.getInt32(i + 16, true), size: v.getInt32(i + 20, true), link: v.getInt32(i + 24, true), name: '', type: v.getInt32(i + 4, true) });
    }
    // symbol names: strtab-relative offsets
    for (const s of secs) {
      if (s.type !== 2) continue;
      for (let k = 0; k * 16 + 16 <= s.size && s.off + k * 16 + 16 <= b.length && s.off >= 0; k++) {
        const nm = v.getInt32(s.off + k * 16, true);
        if (nm < -1000) return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function oursElf(b: Uint8Array): unknown {
  try {
    const e = parseElf32('f.o', b);
    return {
      sections: e.sections.map((s) => [s.index, s.name, s.type, s.header.length, s.data.length]),
      symbols: e.symbols.map((s) => [s.index, s.name, s.value, s.bind, s.type, s.visibility, s.shndx]),
      fileSymbol: e.fileSymbol.name,
      relocs: e.relocs.map((r) => [r.section, r.offset, r.type, r.symbol]),
      commands: e.commands,
      shared: e.shared ?? null,
      removable: e.removable,
    };
  } catch (err) {
    return { error: (err as Error).message };
  }
}
function theirsElf(s: { parseElf(n: string, b: Uint8Array): any }, b: Uint8Array): unknown {
  const e = s.parseElf('f.o', b);
  if (e.error) return { error: e.error.message };
  return {
    sections: e.sections.map((x: any) => [x.index, x.name, x.type, x.header.length, x.data.length]),
    symbols: e.symbols.map((x: any) => [x.index, x.name, x.value, x.bind, x.type, x.visibility, x.shndx]),
    fileSymbol: e.fileSymbol,
    relocs: e.relocs.map((r: any) => [r.section, r.offset, r.type, r.symbol]),
    commands: e.commands,
    shared: e.shared,
    removable: e.removable,
  };
}
function oursTar(b: Uint8Array): unknown {
  try {
    return parseTar(b).map((m) => [m.name, m.data.length]);
  } catch (err) {
    return { error: (err as Error).message };
  }
}
function theirsTar(s: { parseTar(b: Uint8Array): any }, b: Uint8Array): unknown {
  const t = s.parseTar(b);
  return t.error ? { error: t.error.message } : t.map((m: any) => [m.name, m.data.length]);
}

async function main(): Promise<void> {
  const s = await oracle.internals();
  let elfDiff = 0;
  let tarDiff = 0;
  let skipped = 0;
  const shown = new Set<string>();
  for (let i = 0; i < N; i++) {
    // ELF corruption: 1-4 random bytes, biased towards header / section headers / symtab
    const src = objs[ri(objs.length)];
    const b = src.slice();
    const k = 1 + ri(4);
    for (let j = 0; j < k; j++) {
      const r = rnd();
      const pos = r < 0.3 ? ri(52) : r < 0.6 ? Math.max(0, b.length - 1 - ri(400)) : ri(b.length);
      b[pos] = rnd() < 0.5 ? ri(256) : [0, 0xff, 0x7f, 0x80, 1][ri(5)];
    }
    if (risky(b)) {
      skipped++;
      continue;
    }
    const norm = (o: any): string => { if (o && o.error !== undefined && !/^(Invalid Magic|Invalid Object Size|Not 32 bit|Not Little Endian|Not Relocatable|Wrong Architecture|Wrong Elf Version|Contains data section|SymTab Not Found|File Section Not Found)/.test(String(o.error))) return JSON.stringify({ crash: true }); return JSON.stringify(o); };
    const a = norm(oursElf(b));
    const t = norm(theirsElf(s, b));
    if (a !== t) {
      elfDiff++;
      const key = a.slice(0, 80) + '|' + t.slice(0, 80);
      if (!shown.has(key) && shown.size < 10) {
        shown.add(key);
        console.log(`ELF DIFF #${i}:\n  ours   ${a.slice(0, 300)}\n  theirs ${t.slice(0, 300)}`);
      }
    }
    // tar corruption: header bytes (name, size, type, prefix, magic)
    const tsrc = tars[ri(tars.length)];
    const tb = tsrc.slice();
    const hdrs: number[] = [];
    for (let o = 0; o + 512 <= tb.length; o += 512) if (tb[o + 257] === 0x75) hdrs.push(o);
    const h = hdrs[ri(hdrs.length)] ?? 0;
    const kk = 1 + ri(3);
    for (let j = 0; j < kk; j++) {
      const r = rnd();
      const pos = r < 0.5 ? h + 124 + ri(12) : r < 0.65 ? h + 156 : r < 0.8 ? h + ri(100) : r < 0.9 ? h + 345 + ri(155) : ri(tb.length);
      tb[pos] = rnd() < 0.6 ? [0x30, 0x31, 0x37, 0x38, 0x20, 0, 0x2d][ri(7)] : ri(256);
    }
    const ta = JSON.stringify(oursTar(tb));
    const tt = JSON.stringify(theirsTar(s, tb));
    if (ta !== tt) {
      tarDiff++;
      if (shown.size < 20) {
        shown.add('tar' + i);
        console.log(`TAR DIFF #${i}:\n  ours   ${ta.slice(0, 200)}\n  theirs ${tt.slice(0, 200)}`);
      }
    }
  }
  s.close();
  console.log(`N=${N}: elf diffs ${elfDiff}, tar diffs ${tarDiff}, skipped risky ${skipped}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
