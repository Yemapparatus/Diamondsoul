#!/usr/bin/env node
// boss-scan.mjs - static survey of a boss's code region in the user's clean AoS (USA) ROM, for the
// DiamondSoul boss-challenge design (docs/re/diamond/bosses.md). Prints to stdout only; nothing derived
// from the ROM is written into the project.
//
//   node tools/re/diamond/boss-scan.mjs [--rom <path>] [--json] [boss ...]
//
// For each boss region (start..end, INFERRED from the order of the enemy-table create/update pointers,
// see REGIONS) it reports, by a linear Thumb sweep with simple register tracking:
//   * calls of interest (graphics/palette loaders, entity-slot allocators, particles, RNG, boss orb,
//     input override, sound) with constant r0..r3 arguments where they are known;
//   * EWRAM fields reached through the game's base pointer ([0x084F0B14] = 0x02000000) or absolute
//     literals, with R/W and access width. Entity-relative fields (through r0 = entity) are NOT tracked.
//   * Thumb code pointers stored in literal pools inside the region (sub-entity update functions).
// The register tracking is heuristic (it resets at branch targets, after unconditional branches and BLs
// clobber r0-r3), so a missing field is not proof of absence. Every reported access is a real instruction.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const argv = process.argv.slice(2);
const ri = argv.indexOf('--rom');
let romPath = ri >= 0 ? argv.splice(ri, 2)[1] : process.env.AOS_ROM;
if (!romPath && fs.existsSync(path.join(ROOT, '.dev-rom-path'))) romPath = fs.readFileSync(path.join(ROOT, '.dev-rom-path'), 'utf8').trim();
const ji = argv.indexOf('--json');
const asJson = ji >= 0; if (asJson) argv.splice(ji, 1);
if (!romPath) { console.error('need --rom <clean AoS USA ROM> (or $AOS_ROM / .dev-rom-path)'); process.exit(2); }
const rom = fs.readFileSync(romPath);
const B = 0x08000000;
const u16 = (a) => rom.readUInt16LE(a - B), u32 = (a) => rom.readUInt32LE(a - B);
const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

const sym = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/diamond/aos-symbols.json'), 'utf8'));
const ramLabel = new Map();
for (const s of sym.symbols) if (s.region !== 'ROM') ramLabel.set(parseInt(s.addr, 16), s.name.replace(/_?DAT_[0-9a-f]+$/i, '').replace(/_[0-9a-f]{7,8}$/i, ''));
const fnLabel = new Map();
for (const f of sym.functions) fnLabel.set(parseInt(f.addr, 16), f.name);

// Regions: from the boss's lowest code address to the next unrelated enemy's first pointer (INFERRED;
// a region may contain shared helpers). Ordered list in aos-kb / bosses.md.
const REGIONS = {
  creaking: [0x08095320, 0x08098EEC],
  manticore: [0x08072768, 0x08074130],
  greatarmor: [0x0808A224, 0x0808EC64],
  headhunter: [0x08081B10, 0x080864A0],
  legion: [0x0809C5E8, 0x080A00DC],
  biggolem: [0x080A8224, 0x080AD2A8],
  balore: [0x080B3F4C, 0x080B712C],
  death: [0x080BC210, 0x080BFE1C],
  julius: [0x080CFAB0, 0x080D2424],
  graham: [0x080D2424, 0x080D6B0C],
  chaos: [0x080A1E38, 0x080A71B4],
  ghost: [0x08089AF8, 0x0808A224],
  wingedskel: [0x08074910, 0x08075660],
  medusa: [0x08093714, 0x08093C34],
};

const CALLS = {
  0x0803B800: 'LoadOBJTilesGfx(gfx,flags)',
  0x08068264: 'LoadPalette(pal,sub)->0xA..0xD|-1',
  0x080681D8: 'LoadRoomEntityOBJPalette(pal)',
  0x0806E0D0: 'LoadEnemyGfxPalSprite(ent,gfx,pal,sub,[sp]sprite)',
  0x0803B924: 'LoadSprite(ent,sprite,gfxslot,pal)',
  0x08000DA0: 'GetEntitySlot(first,last,update)',
  0x0806DFF8: 'GetRoomEntitySlot(update)',
  0x08045CEC: 'Particle_Create(x,y,anim,pal)',
  0x08000A90: 'Rand()',
  0x080DAA00: 'RandClampToMax/umod',
  0x08000E14: 'DeleteEntity(ent)',
  0x080D6EF8: 'Create_BossOrb(x,y,bossBit,...)',
  0x080D7308: 'SpawnSoulForBoss(x,y,enemyId,bossBit)',
  0x080009A0: 'SetInputOverride(prio,keys)',
  0x0806B04C: 'InitializeEnemyFromDNA(ent)',
  0x0800F1FC: 'Load_Entity(record)',
  0x0803B980: 'FreeGfxSlot(slot)',
  0x0803E654: 'AllocAffineSlot(kind)->0..31|-1',
};
const TRACK_CALLS = new Set(Object.keys(CALLS).map(Number));

// OBJ graphics header (VERIFIED in LoadOBJTilesGfx 0x0803B800 / FUN_08039E90 / FUN_0803A1E8):
// byte0 type 0 raw, 1 compressed -> slots by byte3 (4:1, 8:2, 16:4); type 2/3 multi-page -> byte2 slots per page x byte3 pages.
function gfxInfo(p) {
  if (p < 0x08000000 || p >= 0x08800000) return null;
  const t = rom[p - B], b2 = rom[p - B + 2], b3 = rom[p - B + 3];
  const slots = t <= 1 ? ({ 4: 1, 8: 2, 16: 4 })[b3] ?? '?' : t <= 3 ? b2 * b3 : '?';
  return { ptr: H(p), type: t, slots, align: t <= 1 ? slots : b2 };
}

function scan(name, [start, end]) {
  // pass 1: branch targets inside the region (reset points)
  const targets = new Set();
  for (let a = start; a < end - 2; a += 2) {
    const hw = u16(a);
    if ((hw & 0xF000) === 0xD000 && ((hw >> 8) & 0xF) < 14) targets.add(a + 4 + (((hw & 0xFF) << 24) >> 23));
    else if ((hw & 0xF800) === 0xE000) targets.add(a + 4 + (((hw & 0x7FF) << 21) >> 20));
  }
  const ram = new Map(); // off -> {r:Set,w:Set,sizes:Set,sites:[]}
  const calls = [];
  const codePtrs = new Map();
  const unk = () => ({ k: 'u' });
  let R = Array.from({ length: 8 }, unk);
  const note = (off, rw, size, at) => {
    if (off < 0 || off > 0x3FFFF) return;
    let e = ram.get(off); if (!e) ram.set(off, (e = { r: 0, w: 0, sizes: new Set(), sites: [] }));
    e[rw]++; e.sizes.add(size); if (e.sites.length < 6) e.sites.push(H(at) + rw);
  };
  const addrOf = (v, extra) => (v.k === 'ram' ? v.off + extra : v.k === 'abs' ? (v.v - 0x02000000) + extra : null);
  for (let a = start; a < end - 1; a += 2) {
    if (targets.has(a)) R = Array.from({ length: 8 }, unk);
    const hw = u16(a);
    // literal pool word that is a Thumb code pointer into ROM code
    if ((a & 3) === 0) { const w = u32(a); if ((w & 1) && w > 0x08000000 && w < 0x080E0334) codePtrs.set(w, (codePtrs.get(w) || 0) + 1); }
    if ((hw & 0xF800) === 0x4800) { // ldr rd,[pc,#imm]
      const rd = (hw >> 8) & 7, la = ((a + 4) & ~3) + (hw & 0xFF) * 4;
      const v = u32(la);
      R[rd] = v === 0x084F0B14 ? { k: 'pb' } : (v >= 0x02000000 && v < 0x02040000) ? { k: 'abs', v } : { k: 'c', v };
      continue;
    }
    if ((hw & 0xE000) === 0x2000) { // movs/cmp/adds/subs imm8
      const op = (hw >> 11) & 3, rd = (hw >> 8) & 7, imm = hw & 0xFF;
      if (op === 0) R[rd] = { k: 'c', v: imm };
      else if (op === 2) { const x = R[rd]; R[rd] = x.k === 'rb' ? { k: 'ram', off: imm } : x.k === 'ram' ? { k: 'ram', off: x.off + imm } : x.k === 'c' ? { k: 'c', v: x.v + imm } : x.k === 'abs' ? { k: 'abs', v: x.v + imm } : unk(); }
      else if (op === 3) { const x = R[rd]; R[rd] = x.k === 'c' ? { k: 'c', v: x.v - imm } : unk(); }
      continue;
    }
    if ((hw & 0xE000) === 0x0000 && (hw & 0x1800) !== 0x1800) { // shifts
      const op = (hw >> 11) & 3, off = (hw >> 6) & 31, rs = (hw >> 3) & 7, rd = hw & 7, x = R[rs];
      R[rd] = x.k === 'c' && op === 0 ? { k: 'c', v: (x.v << off) >>> 0 } : (x.k !== 'u' && off === 0 && op === 0) ? x : unk();
      continue;
    }
    if ((hw & 0xF800) === 0x1800) { // add/sub reg/imm3
      const I = (hw >> 10) & 1, sub = (hw >> 9) & 1, rn = (hw >> 6) & 7, rs = (hw >> 3) & 7, rd = hw & 7;
      const x = R[rs], y = I ? { k: 'c', v: rn } : R[rn];
      let res = unk();
      if (!sub) {
        const base = x.k === 'rb' || x.k === 'ram' ? x : y.k === 'rb' || y.k === 'ram' ? y : null;
        const c = base === x ? y : x;
        if (base && c.k === 'c') res = { k: 'ram', off: (base.k === 'ram' ? base.off : 0) + c.v };
        else if (x.k === 'c' && y.k === 'c') res = { k: 'c', v: x.v + y.v };
        else if (I && rn === 0) res = x;
      }
      R[rd] = res; continue;
    }
    if ((hw & 0xFC00) === 0x4400) { // hi-reg add/mov
      const op = (hw >> 8) & 3, rd = (hw & 7) | ((hw >> 4) & 8), rs = (hw >> 3) & 15;
      if (op === 0 && rd < 8) { const x = R[rd], y = rs < 8 ? R[rs] : unk(); const base = x.k === 'rb' || x.k === 'ram' ? x : y.k === 'rb' || y.k === 'ram' ? y : null; const c = base === x ? y : x; R[rd] = base && c.k === 'c' ? { k: 'ram', off: (base.k === 'ram' ? base.off : 0) + c.v } : unk(); }
      else if (op === 2 && rd < 8) R[rd] = rs < 8 ? R[rs] : unk();
      else if (op === 3) R = Array.from({ length: 8 }, unk); // bx
      continue;
    }
    if ((hw & 0xF000) === 0x6000 || (hw & 0xF000) === 0x7000 || (hw & 0xF000) === 0x8000) { // ldr/str imm (word/byte/half)
      const isH = (hw & 0xF000) === 0x8000, isB = (hw & 0xF000) === 0x7000;
      const L = (hw >> 11) & 1, off5 = (hw >> 6) & 31, rb = (hw >> 3) & 7, rd = hw & 7;
      const size = isH ? 2 : isB ? 1 : 4, off = off5 * size, x = R[rb];
      if (x.k === 'pb' && L && size === 4 && off === 0) { R[rd] = { k: 'rb' }; continue; }
      const ad = x.k === 'rb' ? off : addrOf(x, off);
      if (ad !== null) note(ad, L ? 'r' : 'w', size, a);
      if (L) R[rd] = unk();
      continue;
    }
    if ((hw & 0xF000) === 0x5000) { // reg offset
      const op = (hw >> 9) & 7, ro = (hw >> 6) & 7, rb = (hw >> 3) & 7, rd = hw & 7;
      const x = R[rb], y = R[ro];
      const base = x.k === 'rb' || x.k === 'ram' || x.k === 'abs' ? x : y.k === 'rb' || y.k === 'ram' || y.k === 'abs' ? y : null; const c = base === x ? y : x;
      const size = [4, 2, 1, 1, 4, 2, 1, 2][op], L = op >= 3 && op !== 4 ? 1 : (op >= 4 ? 1 : 0);
      if (base && c.k === 'c') note(base.k === 'rb' ? c.v : addrOf(base, c.v), op <= 2 ? 'w' : 'r', size, a);
      if (op >= 3) R[rd] = unk();
      continue;
    }
    if ((hw & 0xF800) === 0xF000 && (u16(a + 2) & 0xF800) === 0xF800) { // BL
      const off = (((hw & 0x7FF) << 21) >> 9) | ((u16(a + 2) & 0x7FF) << 1);
      const t = (a + 4 + off) >>> 0;
      if (TRACK_CALLS.has(t)) {
        const c = { at: H(a), fn: CALLS[t], args: R.slice(0, 4).map((x) => (x.k === 'c' ? H(x.v) : x.k === 'abs' ? H(x.v) : x.k === 'ram' ? 'ram+' + x.off.toString(16) : '?')) };
        const g = t === 0x0803B800 ? R[0] : t === 0x0806E0D0 ? R[1] : null;
        if (g && g.k === 'c') c.gfx = gfxInfo(g.v);
        calls.push(c);
      }
      for (let i = 0; i < 4; i++) R[i] = unk();
      a += 2; continue;
    }
    if ((hw & 0xF800) === 0xE000 || (hw & 0xFF00) === 0xBD00 || (hw & 0xFE00) === 0xBC00 && (hw & 0x100)) { R = Array.from({ length: 8 }, unk); continue; }
    if ((hw & 0xF600) === 0xB400) { // push/pop
      if (hw & 0x0800) for (let i = 0; i < 8; i++) if (hw & (1 << i)) R[i] = unk();
      continue;
    }
    // any other instruction that writes a low register: clobber rd (ALU ops etc.)
    if ((hw & 0xFC00) === 0x4000) { const rd = hw & 7, op = (hw >> 6) & 15; if (op !== 8 && op !== 10 && op !== 11) R[rd] = unk(); continue; }
    if ((hw & 0xF000) === 0x9000 && (hw & 0x0800)) { R[(hw >> 8) & 7] = unk(); continue; }
    if ((hw & 0xF000) === 0xA000) { R[(hw >> 8) & 7] = unk(); continue; }
    if ((hw & 0xF000) === 0xC000) { R[(hw >> 8) & 7] = unk(); if (hw & 0x0800) for (let i = 0; i < 8; i++) if (hw & (1 << i)) R[i] = unk(); continue; }
  }
  const fields = [...ram.entries()].sort((x, y) => x[0] - y[0]).map(([off, e]) => ({
    addr: H(0x02000000 + off), label: ramLabel.get(0x02000000 + off) || '', r: e.r, w: e.w, sizes: [...e.sizes].join('/'), sites: e.sites.join(' '),
  }));
  const ptrs = [...codePtrs.entries()].filter(([w]) => (w & ~1) >= start && (w & ~1) < end).map(([w, n]) => H(w) + (fnLabel.get(w & ~1) ? ' ' + fnLabel.get(w & ~1) : '') + (n > 1 ? ' x' + n : ''));
  return { name, region: [H(start), H(end)], calls, fields, codePtrsInRegion: ptrs };
}

const want = argv.length ? argv : Object.keys(REGIONS);
const out = want.map((n) => { if (!REGIONS[n]) throw new Error('unknown boss ' + n + '; known: ' + Object.keys(REGIONS).join(' ')); return scan(n, REGIONS[n]); });
if (asJson) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
for (const o of out) {
  console.log(`\n== ${o.name} ${o.region[0]}..${o.region[1]}`);
  console.log('-- calls of interest');
  for (const c of o.calls) console.log(`  ${c.at}  ${c.fn}  r0..r3=${c.args.join(',')}` + (c.gfx ? `  [gfx ${c.gfx.ptr} type ${c.gfx.type} slots ${c.gfx.slots} align ${c.gfx.align}]` : ''));
  console.log('-- EWRAM fields via base pointer / absolute literal (not entity-relative)');
  for (const f of o.fields) console.log(`  ${f.addr} ${f.label.padEnd(28)} R${f.r} W${f.w} sz${f.sizes}  ${f.sites}`);
  console.log('-- Thumb code pointers in region literal pools (sub-entity update/callbacks)');
  console.log('  ' + o.codePtrsInRegion.join('\n  '));
}
