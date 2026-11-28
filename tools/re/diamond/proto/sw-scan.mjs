#!/usr/bin/env node
// sw-scan.mjs - static scans behind docs/re/diamond/stats-and-weapons.md (speed rolls and weapon-per-kill).
// Prints addresses and counts only; writes nothing.
//
//   node tools/re/diamond/proto/sw-scan.mjs --rom <clean AoS USA ROM> [--out <pipeline output.gba> ...]
//
// 1. reads of the global frame counter / game time in enemy and boss code (register-tracked)
// 2. special objects (record type 2) whose create/update writes entity HP (+0x34)
// 3. the enemy-name string-id table 0x080EA628 (== 605 + id?)
// 4. blank font codes 136..191 (glyph rows 0x08509876 + 10*(c-32), width 0x080E2EC1 + 4*(c-32))
// 5. per pipeline output: the QoL gear-reset literal (pattern), font codes changed vs clean, longest enemy name

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const require = createRequire(import.meta.url);
const { disasm } = require(path.join(ROOT, 'tools/re/thumb-disasm.js'));
const argv = process.argv.slice(2);
const romPath = argv.includes('--rom') ? argv[argv.indexOf('--rom') + 1] : null;
const outs = argv.flatMap((a, i) => (a === '--out' ? [argv[i + 1]] : []));
if (!romPath) { console.log('usage: sw-scan.mjs --rom <clean rom> [--out <pipeline rom> ...]'); process.exit(2); }
const B = 0x08000000, CODE_END = 0x080E0334;
const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const clean = fs.readFileSync(romPath);
const sym = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/diamond/aos-symbols.json'), 'utf8'));
const fns = sym.functions.map((f) => [parseInt(f.addr, 16), parseInt(f.end, 16), f.name]).sort((a, b) => a[0] - b[0]);
const fnOf = (a) => { let r = null; for (const f of fns) { if (f[0] > a) break; if (a <= f[1]) r = f; } return r; };
const nextFnStart = (a) => { for (const f of fns) if (f[0] > a) return f[0]; return a + 0x400; };
const mk = (rom) => ({ u8: (a) => rom[a - B], u16: (a) => rom.readUInt16LE(a - B), u32: (a) => rom.readUInt32LE(a - B) >>> 0 });
const C = mk(clean);

// ---------------------------------------------------------------- 1. global time reads
{
  const out = [];
  for (let a = 0x08000100; a < CODE_END; a += 2) {
    const hw = C.u16(a); if ((hw & 0xF800) !== 0x4800) continue;
    const rd = (hw >> 8) & 7, lit = ((a + 4) & ~3) + (hw & 0xFF) * 4;
    if (lit >= CODE_END || (C.u32(lit) !== 0x084F0B14 && C.u32(lit) !== 0x02000000 && C.u32(lit) !== 0x020000AC)) continue;
    const direct = C.u32(lit) !== 0x084F0B14;
    const ins = disasm(new Uint8Array(clean.subarray(a - B + 2, a - B + 22)), a + 2, {});
    let ptr = `r${rd}`, base = direct ? ptr : null, ac = null, kind = null;
    for (const i of ins) {
      const m = i.text.match(/^(\w+)\s+(r\d+|sp|lr|pc)?,?\s*(.*)$/); if (!m) break;
      const [, op, dst, rest] = m; const r = rest.replace(/\s/g, '');
      if (!base) { if (op === 'ldr' && r === `[${ptr},#0]`) { base = dst; continue; } if (dst === ptr) break; continue; }
      if (/^ldr/.test(op) && r.startsWith(`[${base},#0]`)) { kind = direct && C.u32(lit) === 0x020000AC ? 'GameTime' : 'FrameCounter'; break; }
      if (ac && /^ldr/.test(op) && r.startsWith(`[${ac},#0]`)) { kind = 'GameTime'; break; }
      if (op === 'adds' && dst === base && /#172/.test(rest)) { ac = base; base = '--'; continue; }
      if (!/^(str|cmp|cmn|tst|b|bl|bx|push|pop)/.test(op) && dst === base) break;
    }
    if (kind) out.push([a, kind]);
  }
  const reg = (a) => (a < 0x08036000 ? 'system/player/souls' : a < 0x0806B000 ? 'objects/HUD/menus' : a < 0x080D7400 ? 'ENEMIES/BOSSES' : 'other');
  const by = {}; for (const [a, k] of out) { const key = `${reg(a)} ${k}`; by[key] = (by[key] || 0) + 1; }
  console.log('1. global frame-counter / game-time reads by region:', JSON.stringify(by));
  for (const [a, k] of out.filter(([a]) => a >= 0x0806B000 && a < 0x080D7400)) console.log(`   enemy/boss read ${H(a)} ${k} ${fnOf(a)?.[2] || '?'}`);
}

// ---------------------------------------------------------------- 2. special objects with HP
{
  const found = [], noFn = [];
  for (let i = 0; i < 0x38; i++) {
    for (const [tbl, what] of [[0x084F0DF8, 'create'], [0x084F0ED8, 'update']]) {
      const p = C.u32(tbl + 4 * i) & ~1; if ((p >>> 24) !== 8) continue;
      const f = fnOf(p); const s = f ? f[0] : p, e = f ? f[1] : nextFnStart(p) - 1;
      if (!f) noFn.push(`${i.toString(16)}:${what}`);
      for (const ins of disasm(new Uint8Array(clean.subarray(s - B, e - B + 1)), s, {})) {
        if (/^strh\s+r\d+,\s*\[r\d+,\s*#(52|0x34)\b/.test(ins.text)) found.push(`obj 0x${i.toString(16)} ${what} ${H(ins.addr)}`);
      }
    }
  }
  console.log(`2. special objects writing +0x34: ${found.length ? found.join(', ') : 'none'}`);
  console.log(`   entries without a Ghidra function (swept to the next function start): ${noFn.length}`);
  for (const [fn, n] of [[0x08046080, 'InitCandle'], [0x08045EE0, 'CandleUpdate'], [0x08044054, 'SpawnItem?'], [C.u32(0x084F0DF8 + 8) & ~1, 'object 2 create'], [C.u32(0x084F0ED8 + 8) & ~1, 'object 2 update']]) {
    const f = fnOf(fn); const s = f ? f[0] : fn, e = f ? f[1] : nextFnStart(fn) - 1;
    const w = disasm(new Uint8Array(clean.subarray(s - B, e - B + 1)), s, {}).filter((x) => /^strh\s+r\d+,\s*\[r\d+,\s*#(52|0x34)\b/.test(x.text));
    console.log(`   ${n} ${H(fn)}: ${w.length} HP writes`);
  }
}

// ---------------------------------------------------------------- 3. name-id table
{
  let ok = 0; for (let id = 0; id < 113; id++) if (C.u16(0x080EA628 + 2 * id) === 605 + id) ok++;
  console.log(`3. 0x080EA628[id] == 605+id for ${ok}/113 enemy ids`);
}

// ---------------------------------------------------------------- 4. blank font codes
const blank = (R, c) => { for (let k = 0; k < 8; k++) if (R.u8(0x08509876 + 10 * (c - 32) + k)) return false; return R.u8(0x080E2EC1 + 4 * (c - 32)) === 4; };
{
  const b = []; for (let c = 136; c <= 191; c++) if (blank(C, c)) b.push(c);
  const runs = []; for (const c of b) { const l = runs[runs.length - 1]; if (l && l[1] === c - 1) l[1] = c; else runs.push([c, c]); }
  console.log(`4. blank font codes in 136..191 (clean): ${runs.map(([x, y]) => (x === y ? x : `${x}-${y}`)).join(', ')}`);
}

// ---------------------------------------------------------------- 5. pipeline outputs
for (const f of outs) {
  const rom = fs.readFileSync(f); const R = mk(rom);
  const lits = [];
  for (let a = 0x08113DF0; a < 0x081183D8; a += 4) {
    if (R.u32(a) !== 0x08014576) continue;
    for (let p = a - 0x40; p < a; p += 2) {
      const hw = R.u16(p);
      if ((hw & 0xF800) === 0x4800 && ((p + 4) & ~3) + (hw & 0xFF) * 4 === a && R.u16(p - 4) === 0xB504 && R.u16(p + 2) === 0x7821) lits.push(`${H(a)} (routine ${H(p - 4)})`);
    }
  }
  const changed = []; for (let c = 136; c <= 191; c++) if (blank(C, c) && !blank(R, c)) changed.push(c);
  let longest = 0; for (let id = 0; id < 113; id++) { const p = R.u32(0x08506B38 + (605 + id) * 4); let n = 0; while (n < 64 && !(R.u8(p + 2 + n) === 6 && R.u8(p + 3 + n) === 10)) n++; longest = Math.max(longest, n); }
  console.log(`5. ${path.basename(f)}: QoL gear-reset literal ${lits.join(', ') || 'none'}; font codes used beyond clean: ${changed.join(',') || 'none'}; longest enemy name ${longest} chars; 0x08000B96 ${R.u32(0x08000B96 & ~3) === C.u32(0x08000B96 & ~3) && R.u16(0x08000B98) === C.u16(0x08000B98) ? 'vanilla' : 'CHANGED'}`);
}
