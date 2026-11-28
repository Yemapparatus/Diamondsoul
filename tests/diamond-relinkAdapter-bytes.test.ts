// Relink adapter = the original relinker, checked by following BYTES (2026-10-19 verifier; complements
// tests/diamond-relinkAdapter-sdk.test.ts, whose equivalence.ts reads the link result's veneer / thunk / redirect lists).
// Here nothing of that metadata is used: a BL or pointer of our output is followed through the veneer and stub patterns
// decoded from the ROM bytes; every thunk is re-decoded instruction by instruction against the vanilla instructions its
// stub displaced (plain copies, pc-relative literals, the inverted conditional branch over a long jump, BLs through a
// veneer, the long jump back); and besides every object relocation and list entry, EVERY vanilla BL site and pointer
// site of Fuse's lists (addrlist-a / -b) must mean the same as in the original's relaid image. Cases: the five SDK
// tars alone and together, two hooks without a replacement, Kaizo Graham alone and with SDK patches; stubs preserve,
// r3 and r12 (16-byte stubs: thunks with a conditional branch and a BL); our byte-identical port of ReplaceLink, and
// the original page (tools/re/relink-oracle.js) where its harness is present. Needs AOS_ROM and research/sdk.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { NamedFile } from '../src/engines/types';
import { flattenEntries, loadRelinkFiles, relink } from '../src/engines/fuse/relink/index';
import { gameConfig } from '../src/engines/fuse/relink/game-config';
import { R_ARM_ABS32, R_ARM_THM_CALL } from '../src/engines/fuse/relink/elf32';
import { dedupShared, linkFixed, type StubKind } from '../src/engines/diamond/relinkAdapter';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ROM_PATH = process.env.AOS_ROM;
const HAVE = !!ROM_PATH && fs.existsSync(ROM_PATH) && fs.existsSync(path.join(ROOT, 'research/sdk/sound_hook_t1.tar'));
const HAVE_ORACLE = fs.existsSync(path.join(ROOT, 'tools/re/relink-oracle.js')) && fs.existsSync(path.join(ROOT, 'research/fuse'));
const GBA = 0x08000000;
const REGION = { start: 0x087c8000, endExclusive: 0x087cc000 };
const read = (p: string): NamedFile => ({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, p))) });
const T = (n: string) => `research/sdk/${n}.tar`;
const KAIZO = 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar';
const hx = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

const r16 = (b: Uint8Array, a: number) => b[a - GBA]! | (b[a - GBA + 1]! << 8);
const r32 = (b: Uint8Array, a: number) => (r16(b, a) | (r16(b, a + 2) << 16)) >>> 0;
const bl = (b: Uint8Array, a: number): number | null => {
  const hi = r16(b, a);
  const lo = r16(b, a + 2);
  if ((hi & 0xf800) !== 0xf000 || (lo & 0xf800) !== 0xf800) return null;
  return (a + 4 + ((((hi & 0x7ff) << 21) | ((lo & 0x7ff) << 10)) >> 9)) | 0;
};

/** Long jump forms decoded from bytes at a: returns the target word, or null. */
function longJump(b: Uint8Array, a: number): number | null {
  if (a < GBA || a - GBA + 16 > b.length) return null;
  const h = (i: number) => r16(b, a + 2 * i);
  const odd = (a & 3) !== 0;
  // ldr rN,[pc,#0|4]; bx rN
  const h0 = h(0);
  if ((h0 & 0xf800) === 0x4800) {
    const n = (h0 >> 8) & 7;
    const imm = (h0 & 0xff) * 4;
    if (h(1) === (0x4700 | (n << 3))) {
      const lit = ((a + 4) & ~3) + imm;
      if (lit === (odd ? a + 6 : a + 4)) return r32(b, lit);
    }
  }
  // push {r0,r1}; ldr r0,[pc,#4]; str r0,[sp,#4]; pop {r0,pc}
  if (h0 === 0xb403 && (h(1) & 0xff00) === 0x4800 && h(2) === 0x9001 && h(3) === 0xbd01) {
    const lit = ((a + 2 + 4) & ~3) + (h(1) & 0xff) * 4;
    return r32(b, lit);
  }
  // push {r0}; ldr r0,[pc]; mov rN,r0; pop {r0}; bx rN
  if (h0 === 0xb401 && (h(1) & 0xff00) === 0x4800 && (h(2) & 0xfff8) === 0x4680 && h(3) === 0xbc01) {
    const n = (h(2) & 7) | 8;
    if (h(4) === (0x4700 | (n << 3))) return r32(b, ((a + 2 + 4) & ~3) + (h(1) & 0xff) * 4);
  }
  return null;
}

interface Case {
  name: string;
  files: string[];
}
const CASES: Case[] = [
  { name: 'sound_filter_hit', files: [T('sound_filter_hit')] },
  { name: 'sound_grunt_heal', files: [T('sound_grunt_heal')] },
  { name: 'sound_hook_t1', files: [T('sound_hook_t1')] },
  { name: 'sound_hook_t2', files: [T('sound_hook_t2')] },
  { name: 'sound_play_rotate', files: [T('sound_play_rotate')] },
  { name: 't1+t2 (two hooks, no replacement)', files: [T('sound_hook_t1'), T('sound_hook_t2')] },
  { name: 'all five', files: ['sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map(T) },
  { name: 'kaizo 0930', files: [KAIZO] },
  { name: 'kaizo + all five', files: [KAIZO, ...['sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map(T)] },
  { name: 'kaizo + t1 + t2', files: [KAIZO, T('sound_hook_t1'), T('sound_hook_t2')] },
];

describe.skipIf(!HAVE)('relink adapter = the original relinker, following the bytes (every vanilla BL and pointer site, decoded thunks)', () => {
  const rom = HAVE ? new Uint8Array(fs.readFileSync(ROM_PATH!)) : new Uint8Array(0);
  const cfg = gameConfig();
  // through the oracle cache (tools/re/cache, docs/re/oracle-cache.md; AOS_ORACLE_CACHE)
  const oracle = HAVE_ORACLE ? (require(path.join(ROOT, 'tools/re/cache/relink-oracle.cjs')) as any) : null;

  for (const c of CASES) {
    for (const engine of ['port', 'original'] as const) {
      for (const stub of ['preserve', 'r3', 'r12'] as StubKind[]) {
        if (engine === 'original' && (stub !== 'r3' || !HAVE_ORACLE)) continue;
        it(`${c.name} (${engine}, ${stub})`, async () => {
          const files = c.files.map(read);
          let orom: Uint8Array;
          let mappings: { so: number; size: number; ln: number }[];
          let symbols: [string, number][];
          let newDataEnd: number;
          if (engine === 'port') {
            const o = await relink(rom.slice(), files);
            orom = o.rom;
            mappings = o.mappings.map((m: any) => ({ so: m.so, size: m.size, ln: m.ln }));
            symbols = o.symbols;
            newDataEnd = o.newDataEnd!;
          } else {
            const o = await oracle.relinkOracle({ rom, files: files.map((f) => ({ name: f.name, data: f.bytes })), samples: [] });
            expect(o.error).toBeNull();
            orom = o.rom;
            mappings = o.mappings.map(([so, size, ln]: number[]) => ({ so, size, ln }));
            symbols = o.linkLog.map((l: string) => /^(.+) - ([0-9A-F]{8})$/.exec(l)).filter((m: any) => m).map((m: any) => [m[1], parseInt(m[2], 16)]);
            newDataEnd = o.newDataEnd;
          }
          const objsAll = flattenEntries(loadRelinkFiles(files).entries);
          const objs = dedupShared(objsAll, []);
          let ours;
          try {
            ours = linkFixed(objsAll, { rom, region: REGION, defaultStub: stub, references: { blSites: cfg.blSites, pointerSites: cfg.pointerSites } });
          } catch (e: any) {
            // a refusal is acceptable only for the wide r12 stub (it may cut an instruction it cannot move)
            expect(stub, String(e?.message)).toBe('r12');
            expect(['DISPLACED', 'MID_FUNCTION']).toContain(e.code);
            console.log(`${c.name} r12 refused: ${e.code} ${e.message}`);
            return;
          }
          const out = rom.slice();
          for (const w of ours.writes) out.set(w.bytes, w.addr - GBA);
          // nothing outside the region but stubs
          for (const w of ours.writes) if (w.addr < REGION.start) expect(['stub'].includes(w.kind), w.what).toBe(true);
          // our changed bytes outside region: exactly the stub ranges
          const symO = new Map(symbols);
          // section placements: ours from the result; original from a global defined in the section, else a unique masked search
          const secs = ours.sections.map((s) => {
            const obj = objs.findIndex((o) => o.name === s.object && o.sections[s.index]?.name === s.section);
            const elf = objs[obj]!;
            const g = elf.symbols.find((x) => x.shndx === s.index && (x.bind === 1 || x.bind === 2) && symO.has(x.name) && ours.symbols.get(x.name) === ((s.addr + x.value) | 0));
            let orig = g ? (symO.get(g.name)! - g.value) >>> 0 : -1;
            if (orig < 0) {
              const data = elf.sections[s.index]!.data;
              const mask = new Uint8Array(data.length);
              for (const r of elf.relocs) if (r.section === s.index) mask.fill(1, r.offset, r.offset + 4);
              const hits: number[] = [];
              for (let o = 0; o + data.length <= orom.length && hits.length < 3; o += 2) {
                let same = true;
                for (let i = 0; i < data.length && same; i++) if (!mask[i] && orom[o + i] !== data[i]) same = false;
                if (same) hits.push(GBA + o);
              }
              // prefer a hit outside every vanilla mapping
              const outside = hits.filter((a) => !mappings.some((m) => a >= m.ln && a < m.ln + m.size && m.size > 2));
              orig = outside.length === 1 ? outside[0]! : hits.length === 1 ? hits[0]! : -1;
            }
            return { obj, index: s.index, name: `${s.object} ${s.section}`, ours: s.addr, orig, size: s.size };
          });
          for (const s of secs) expect(s.orig, `${s.name} not found in the original image`).toBeGreaterThan(0);
          const listsO = ours.lists.map((l) => ({ name: l.name, at: symO.get(l.name)!, n: l.entries.length }));
          const hooked = new Set<number>();
          for (const o of objs) for (const cmd of o.commands) if (cmd[0] === 'hook') hooked.add(parseInt(cmd[2]!, 16));

          const meaningOrig = (value: number): string => {
            const v = (value & ~1) >>> 0;
            const t = value & 1;
            for (const s of secs) if (v >= s.orig && v < s.orig + s.size) return `obj ${s.name}+${(v - s.orig).toString(16)}|${t}`;
            for (const l of listsO) if (v >= l.at && v < l.at + (l.n + 1) * 4) return `list ${l.name}+${v - l.at}`;
            for (const m of mappings) if (m.size > 2 && v >= m.ln && v < m.ln + m.size) return `van ${hx(m.so + v - m.ln)}|${t}`;
            for (const m of mappings) if (hooked.has(m.so - 2) && v >= m.ln - 2 && v < m.ln) return `van ${hx(m.so - 2 + v - (m.ln - 2))}|${t}`;
            for (const m of mappings) if (v >= m.ln && v < m.ln + m.size) return `van ${hx(m.so + v - m.ln)}|${t}`;
            if (v >= newDataEnd && v < GBA + 0x2000000) return `van ${hx(0x086511e8 + v - newDataEnd)}|${t}`;
            return `raw ${hx(value)}`;
          };
          const thunkChecked = new Map<number, string>();
          // our stub sites, decoded from the bytes we changed outside the region
          const stubSites: { s: number; len: number }[] = [];
          for (let o = 0xc0; o < REGION.start - GBA; o += 2) {
            if (out[o] === rom[o] && out[o + 1] === rom[o + 1]) continue;
            const a = GBA + o;
            if (longJump(out, a) === null) continue;
            const odd = (a & 3) !== 0;
            const h0 = r16(out, a);
            const len = (h0 & 0xf800) === 0x4800 ? (odd ? 10 : 8) : h0 === 0xb403 ? (odd ? 14 : 12) : odd ? 14 : 16;
            stubSites.push({ s: a, len });
            o += len - 2;
          }
          /** The vanilla site whose displaced instructions the thunk at v reproduces (instruction by instruction), else null. */
          const checkThunk = (v: number): string | null => {
            for (const { s, len } of stubSites) {
              let p = s;
              let q = v;
              let ok = true;
              while (ok && p < s + len) {
                const vh = r16(rom, p);
                if ((vh & 0xf800) === 0x4800) {
                  const th = r16(out, q);
                  ok = (th & 0xff00) === (vh & 0xff00) && r32(rom, ((p + 4) & ~3) + (vh & 0xff) * 4) === r32(out, ((q + 4) & ~3) + (th & 0xff) * 4);
                  p += 2; q += 2;
                } else if ((vh & 0xf800) === 0xa000) {
                  const th = r16(out, q);
                  ok = (th & 0xf800) === 0x4800 && ((th >> 8) & 7) === ((vh >> 8) & 7) && r32(out, ((q + 4) & ~3) + (th & 0xff) * 4) === ((p + 4) & ~3) + (vh & 0xff) * 4;
                  p += 2; q += 2;
                } else if ((vh & 0xf000) === 0xd000 && ((vh >> 8) & 0xf) < 0xe) {
                  const cond = (vh >> 8) & 0xf;
                  const target = (p + 4 + (((vh & 0xff) << 24) >> 23)) | 0;
                  ok = r16(out, q) === (0xd000 | ((cond ^ 1) << 8) | 3) && r16(out, q + 2) === 0xb403 && longJump(out, q + 2) === ((target | 1) >>> 0);
                  p += 2; q += 10;
                } else if (vh >>> 11 === 0b11100) {
                  const target = (p + 4 + (((vh & 0x7ff) << 21) >> 20)) | 0;
                  ok = r16(out, q) === 0xb403 && longJump(out, q) === ((target | 1) >>> 0);
                  p += 2; q += 8;
                } else if (vh >>> 11 === 0b11110) {
                  const target = bl(rom, p)!;
                  const tu = bl(out, q);
                  ok = tu !== null && r16(out, tu) === 0xb403 && longJump(out, tu) === ((target | 1) >>> 0);
                  p += 4; q += 4;
                } else {
                  ok = r16(out, q) === vh;
                  p += 2; q += 2;
                }
              }
              if (ok && p === s + len && r16(out, q) === 0xb403 && longJump(out, q) === (((s + len) | 1) >>> 0)) return `van ${hx(s)}|1`;
            }
            return null;
          };
          const meaningOurs = (value: number, depth = 0): string => {
            const v = (value & ~1) >>> 0;
            const t = value & 1;
            if (depth > 6) return `loop ${hx(value)}`;
            for (const s of secs) if (v >= s.ours && v < s.ours + s.size) return `obj ${s.name}+${(v - s.ours).toString(16)}|${t}`;
            for (const l of ours.lists) if (v >= l.addr && v < l.addr + (l.entries.length + 1) * 4) return `list ${l.name}+${v - l.addr}`;
            if (v >= REGION.start && v < REGION.endExclusive) {
              // a veneer (whole-register long jump at an aligned address) or a thunk: decode
              const lj = longJump(out, v);
              if (lj !== null && r16(out, v) === 0xb403) return meaningOurs(lj, depth + 1);
              if (thunkChecked.has(v)) return thunkChecked.get(v)!;
              const m = checkThunk(v) ?? `?thunk ${hx(v)}`;
              thunkChecked.set(v, m);
              return m;
            }
            const lj = longJump(out, v);
            if (lj !== null && longJump(rom, v) === null) return meaningOurs(lj, depth + 1);
            return `van ${hx(v)}|${t}`;
          };

          const mism: string[] = [];
          // 1. every object relocation
          let n = 0;
          for (const s of secs) {
            const elf = objs[s.obj]!;
            const data = elf.sections[s.index]!.data;
            const mask = new Uint8Array(data.length);
            for (const r of elf.relocs) if (r.section === s.index) mask.fill(1, r.offset, r.offset + 4);
            for (let i = 0; i < data.length; i++) if (!mask[i] && out[s.ours - GBA + i] !== data[i]) mism.push(`${s.name}+${i}: bytes changed`);
            for (const r of elf.relocs) {
              if (r.section !== s.index) continue;
              n++;
              if (r.type === R_ARM_ABS32) {
                const add = (data[r.offset]! | (data[r.offset + 1]! << 8) | (data[r.offset + 2]! << 16) | (data[r.offset + 3]! << 24)) | 0;
                const mo = meaningOrig((r32(orom, s.orig + r.offset) - add) >>> 0);
                const mu = meaningOurs((r32(out, s.ours + r.offset) - add) >>> 0);
                if (mo !== mu) mism.push(`${s.name}+${r.offset.toString(16)} ${r.symbol}: ${mu} vs ${mo}`);
              } else if (r.type === R_ARM_THM_CALL) {
                const to = bl(orom, s.orig + r.offset);
                const tu = bl(out, s.ours + r.offset);
                const mo = meaningOrig((to! | 1) >>> 0).replace(/\|\d$/, '');
                const mu = meaningOurs((tu! | 1) >>> 0).replace(/\|\d$/, '');
                if (mo !== mu) mism.push(`${s.name}+${r.offset.toString(16)} BL ${r.symbol}: ${mu} vs ${mo}`);
              }
            }
          }
          // 2. lists
          for (const l of ours.lists) {
            const lo = listsO.find((x) => x.name === l.name)!;
            for (let i = 0; i <= l.entries.length; i++) {
              const a = meaningOrig(r32(orom, lo.at + 4 * i));
              const b = meaningOurs(r32(out, l.addr + 4 * i));
              if (i === l.entries.length ? r32(orom, lo.at + 4 * i) !== 0 || r32(out, l.addr + 4 * i) !== 0 : a !== b) mism.push(`list ${l.name}[${i}]: ${b} vs ${a}`);
            }
          }
          // 3. every vanilla BL site and pointer site the original kept
          const conv = (a: number): number | null => {
            for (const m of mappings) if (m.size > 2 && a >= m.so && a < m.so + m.size) return m.ln + a - m.so;
            return null;
          };
          let blChecked = 0;
          for (const s of cfg.blSites) {
            const so = conv(s);
            if (so === null) continue;
            const to = bl(orom, so);
            const tu = bl(out, s);
            if (to === null || tu === null) continue;
            blChecked++;
            const mo = meaningOrig((to | 1) >>> 0).replace(/\|\d$/, '');
            const mu = meaningOurs((tu | 1) >>> 0).replace(/\|\d$/, '');
            if (mo !== mu) mism.push(`vanilla BL ${hx(s)}: ${mu} vs ${mo}`);
          }
          let ptrChecked = 0;
          for (const s of cfg.pointerSites) {
            const so = conv(s);
            if (so === null || s - GBA + 4 > rom.length) continue;
            const vu = r32(out, s);
            const vv = r32(rom, s);
            if (vu !== vv) mism.push(`pointer ${hx(s)} changed by us`);
            if (vv < GBA || vv >= GBA + 0x2000000) continue;
            ptrChecked++;
            const mo = meaningOrig(r32(orom, so));
            const mu = meaningOurs(vu);
            // the original maps a pointer to hooked/replaced A into the object; ours keeps A and the stub enters it
            if (mo !== mu) mism.push(`pointer ${hx(s)} (${hx(vv)}): ${mu} vs ${mo}`);
          }
          expect(mism.slice(0, 20), `${mism.length} mismatches`).toEqual([]);
          expect(n).toBeGreaterThan(0);
          expect(blChecked).toBeGreaterThan(20000);
          expect(ptrChecked).toBeGreaterThan(30000);
          // changed bytes outside the region: exactly the stubs
          let changedOutside = 0;
          for (let o = 0; o < REGION.start - GBA; o++) if (out[o] !== rom[o]) changedOutside++;
          expect(changedOutside).toBeLessThanOrEqual(ours.redirects.reduce((x, r) => x + r.len, 0));
        }, 300_000);
      }
    }
  }
});
