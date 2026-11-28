#!/usr/bin/env node
// rom-query.mjs - small RE helper for DiamondSoul work on the user's clean AoS (USA) ROM.
// Prints to stdout only (nothing is written into the project). Labels come from
// docs/re/diamond/aos-symbols.json (Xanthus's Ghidra names) and are shown as <name>.
//
//   node tools/re/diamond/rom-query.mjs dis  <addr> [len=0x40]   Thumb disassembly with labels
//   node tools/re/diamond/rom-query.mjs fn   <addr|name>          disassemble the whole Ghidra function
//   node tools/re/diamond/rom-query.mjs bl   <target>             BL call sites of target (code region)
//   node tools/re/diamond/rom-query.mjs lit  <value> [mask]       literal-pool words == value (& mask) in code
//   node tools/re/diamond/rom-query.mjs ptr  <target>             words == target|1 or target anywhere < 0x08651200
//   node tools/re/diamond/rom-query.mjs imm  <imm8> [adds|movs|cmp]  Thumb imm8 instructions with that immediate
//   node tools/re/diamond/rom-query.mjs sym  <regex>              search labels
// ROM path: --rom <path> | $AOS_ROM | ./.dev-rom-path

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { disasm, format, decode } = require(path.join(ROOT, 'tools/re/thumb-disasm.js'));

const argv = process.argv.slice(2);
const ri = argv.indexOf('--rom');
let romPath = ri >= 0 ? argv.splice(ri, 2)[1] : process.env.AOS_ROM;
if (!romPath && fs.existsSync(path.join(ROOT, '.dev-rom-path'))) romPath = fs.readFileSync(path.join(ROOT, '.dev-rom-path'), 'utf8').trim();
const [cmd, a1, a2, a3] = argv;
if (!cmd || !romPath) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 14).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(2); }

const rom = fs.readFileSync(romPath);
const B = 0x08000000, CODE_END = 0x080E0334;
const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const u16 = (a) => rom.readUInt16LE(a - B), u32 = (a) => rom.readUInt32LE(a - B);
const sym = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/diamond/aos-symbols.json'), 'utf8'));
const labels = new Map();
for (const f of sym.functions) labels.set(parseInt(f.addr, 16), f.name);
for (const s of sym.symbols) if (s.region === 'ROM' && !labels.has(parseInt(s.addr, 16))) labels.set(parseInt(s.addr, 16), s.name);
const fns = sym.functions.map((f) => [parseInt(f.addr, 16), parseInt(f.end, 16), f]).sort((x, y) => x[0] - y[0]);
const fnAt = (a) => { let r = null; for (const [s, e, f] of fns) { if (s > a) break; if (a <= e) r = f; } return r; };
const num = (s) => { if (/^0x/i.test(s) || /^[0-9A-F]{6,8}$/i.test(s)) return parseInt(s.replace(/^0x/i, ''), 16); return Number(s); };
const where = (a) => { const f = a < CODE_END ? fnAt(a) : null; return f ? f.name : (a >= CODE_END ? 'data' : '?'); };

switch (cmd) {
  case 'dis': {
    const a = num(a1), len = a2 ? num(a2) : 0x40;
    console.log(format(disasm(new Uint8Array(rom.subarray(a - B, a - B + len)), a, { labels })));
    break;
  }
  case 'fn': {
    let f = /^(0x)?[0-9a-f]+$/i.test(a1) ? sym.functions.find((x) => parseInt(x.addr, 16) === num(a1)) : sym.functions.find((x) => x.name === a1 || x.label === a1);
    if (!f) { console.error('no such function'); process.exit(1); }
    const s = parseInt(f.addr, 16), e = parseInt(f.end, 16);
    console.log(`${f.name} ${f.addr}..${f.end} (${f.size} B in ranges)${f.comment ? '\n; ' + f.comment.replace(/\n/g, '\n; ') : ''}`);
    console.log(format(disasm(new Uint8Array(rom.subarray(s - B, e - B + 1 + 0x20)), s, { labels })));
    break;
  }
  case 'bl': {
    const t = num(a1) & ~1;
    for (let a = 0x080000C0; a < CODE_END - 2; a += 2) {
      const h1 = u16(a), h2 = u16(a + 2);
      if ((h1 & 0xF800) === 0xF000 && (h2 & 0xF800) === 0xF800) {
        const off = (((h1 & 0x7FF) << 21) >> 9) | ((h2 & 0x7FF) << 1);
        if (((a + 4 + off) >>> 0) === t) console.log(`${H(a)}  in ${where(a)}`);
      }
    }
    break;
  }
  case 'lit': {
    const v = num(a1) >>> 0, m = a2 ? num(a2) >>> 0 : 0xFFFFFFFF;
    for (let a = 0x080000C0; a < CODE_END; a += 4) if (((u32(a) & m) >>> 0) === ((v & m) >>> 0)) console.log(`${H(a)} = ${H(u32(a))}  in ${where(a)}`);
    break;
  }
  case 'ptr': {
    const t = num(a1) & ~1;
    for (let a = B; a < 0x08651200; a += 4) { const w = u32(a); if (w === t || w === (t | 1)) console.log(`${H(a)} = ${H(w)}  in ${where(a)}`); }
    break;
  }
  case 'imm': {
    const imm = num(a1) & 0xFF, ops = { movs: 0x2000, cmp: 0x2800, adds: 0x3000, subs: 0x3800 };
    const want = a2 ? [a2] : Object.keys(ops);
    for (let a = 0x080000C0; a < CODE_END; a += 2) {
      const hw = u16(a);
      for (const k of want) if ((hw & 0xF8FF) === (ops[k] | imm)) console.log(`${H(a)}  ${decode(hw, u16(a + 2), a).text}  in ${where(a)}`);
    }
    break;
  }
  case 'sym': {
    const re = new RegExp(a1, 'i');
    for (const f of sym.functions) if (f.named && re.test(f.name)) console.log(`fn  ${f.addr} ${f.mode} ${f.name} (${f.size} B)`);
    for (const s of sym.symbols) if (re.test(s.name)) console.log(`sym ${s.addr} ${s.region} ${s.name}`);
    break;
  }
  default: console.error('unknown command'); process.exit(2);
}
