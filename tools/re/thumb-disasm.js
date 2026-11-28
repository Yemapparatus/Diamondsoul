#!/usr/bin/env node
'use strict';
/*
 * thumb-disasm.js - minimal ARMv4T Thumb disassembler (all 19 THUMB.x instruction formats of the
 * ARM7TDMI), written for reverse-engineering Fuse's assembled ROM patches and the built-in ELF objects.
 * No external dependencies. Output syntax follows GNU as (unified-ish) closely enough to read.
 *
 * API:  const { disasm } = require('./thumb-disasm');
 *       disasm(bytes: Uint8Array, baseAddr: number, { literalPools?: true, labels?: Map<addr,name>,
 *              relocs?: Map<offset,string>, readWord?: (addr)=>number|undefined }) -> [{addr, size, hex, text}]
 * CLI:  node tools/re/thumb-disasm.js <file> <fileOffsetHex> <lengthHex> [baseAddrHex]
 */

const COND = ['eq', 'ne', 'cs', 'cc', 'mi', 'pl', 'vs', 'vc', 'hi', 'ls', 'ge', 'lt', 'gt', 'le', 'al', 'nv'];
const ALU = ['ands', 'eors', 'lsls', 'lsrs', 'asrs', 'adcs', 'sbcs', 'rors', 'tst', 'negs', 'cmp', 'cmn', 'orrs', 'muls', 'bics', 'mvns'];
const r = (n) => (n === 13 ? 'sp' : n === 14 ? 'lr' : n === 15 ? 'pc' : 'r' + n);
const h = (v) => '0x' + (v >>> 0).toString(16).toUpperCase();
const sx = (v, bits) => (v << (32 - bits)) >> (32 - bits);

function rlist(mask, extra) {
  const out = [];
  for (let i = 0; i < 8; i++) if (mask & (1 << i)) out.push('r' + i);
  if (extra) out.push(extra);
  return '{' + out.join(', ') + '}';
}

/**
 * Decode one halfword (and the following one for BL). Returns {size, text, target?, literal?}.
 */
function decode(hw, next, addr) {
  const op5 = hw >>> 11;
  // format 2: add/sub
  if ((hw & 0xF800) === 0x1800) {
    const I = (hw >> 10) & 1, sub = (hw >> 9) & 1, rn = (hw >> 6) & 7, rs = (hw >> 3) & 7, rd = hw & 7;
    if (I && !sub && rn === 0) return { size: 2, text: `movs ${r(rd)}, ${r(rs)}  @ adds #0` };
    return { size: 2, text: `${sub ? 'subs' : 'adds'} ${r(rd)}, ${r(rs)}, ${I ? '#' + rn : r(rn)}` };
  }
  // format 1: shifts
  if ((hw & 0xE000) === 0x0000) {
    const op = (hw >> 11) & 3, off = (hw >> 6) & 31, rs = (hw >> 3) & 7, rd = hw & 7;
    if (op === 0 && off === 0) return { size: 2, text: `movs ${r(rd)}, ${r(rs)}` };
    return { size: 2, text: `${['lsls', 'lsrs', 'asrs'][op]} ${r(rd)}, ${r(rs)}, #${off === 0 && op ? 32 : off}` };
  }
  // format 3: mov/cmp/add/sub imm8
  if ((hw & 0xE000) === 0x2000) {
    const op = (hw >> 11) & 3, rd = (hw >> 8) & 7, imm = hw & 0xFF;
    return { size: 2, text: `${['movs', 'cmp', 'adds', 'subs'][op]} ${r(rd)}, #${imm}${imm > 9 ? '  @ ' + h(imm) : ''}` };
  }
  // format 4: ALU
  if ((hw & 0xFC00) === 0x4000) {
    const op = (hw >> 6) & 15, rs = (hw >> 3) & 7, rd = hw & 7;
    return { size: 2, text: `${ALU[op]} ${r(rd)}, ${r(rs)}` };
  }
  // format 5: hi register ops / bx
  if ((hw & 0xFC00) === 0x4400) {
    const op = (hw >> 8) & 3, h1 = (hw >> 7) & 1, h2 = (hw >> 6) & 1, rs = ((hw >> 3) & 7) + 8 * h2, rd = (hw & 7) + 8 * h1;
    if (op === 3) return { size: 2, text: `bx ${r(rs)}` + (h1 ? '  @ (H1 set: blx on v5)' : '') };
    if (op === 2 && rd === 8 && rs === 8) return { size: 2, text: 'nop  @ mov r8, r8' };
    return { size: 2, text: `${['add', 'cmp', 'mov'][op]} ${r(rd)}, ${r(rs)}` };
  }
  // format 6: pc-relative load
  if ((hw & 0xF800) === 0x4800) {
    const rd = (hw >> 8) & 7, imm = (hw & 0xFF) << 2;
    const lit = ((addr + 4) & ~3) + imm;
    return { size: 2, text: `ldr ${r(rd)}, [pc, #${imm}]`, literal: lit };
  }
  // format 7/8: register offset
  if ((hw & 0xF000) === 0x5000) {
    const ro = (hw >> 6) & 7, rb = (hw >> 3) & 7, rd = hw & 7, opc = (hw >> 9) & 7;
    const names = ['str', 'strh', 'strb', 'ldrsb', 'ldr', 'ldrh', 'ldrb', 'ldrsh'];
    return { size: 2, text: `${names[opc]} ${r(rd)}, [${r(rb)}, ${r(ro)}]` };
  }
  // format 9: imm offset word/byte
  if ((hw & 0xE000) === 0x6000) {
    const B = (hw >> 12) & 1, L = (hw >> 11) & 1, off = (hw >> 6) & 31, rb = (hw >> 3) & 7, rd = hw & 7;
    const o = B ? off : off << 2;
    return { size: 2, text: `${L ? 'ldr' : 'str'}${B ? 'b' : ''} ${r(rd)}, [${r(rb)}, #${o}${o > 9 ? ' @' + h(o) : ''}]` };
  }
  // format 10: halfword imm
  if ((hw & 0xF000) === 0x8000) {
    const L = (hw >> 11) & 1, off = ((hw >> 6) & 31) << 1, rb = (hw >> 3) & 7, rd = hw & 7;
    return { size: 2, text: `${L ? 'ldrh' : 'strh'} ${r(rd)}, [${r(rb)}, #${off}${off > 9 ? ' @' + h(off) : ''}]` };
  }
  // format 11: sp-relative
  if ((hw & 0xF000) === 0x9000) {
    const L = (hw >> 11) & 1, rd = (hw >> 8) & 7, imm = (hw & 0xFF) << 2;
    return { size: 2, text: `${L ? 'ldr' : 'str'} ${r(rd)}, [sp, #${imm}]` };
  }
  // format 12: load address
  if ((hw & 0xF000) === 0xA000) {
    const SP = (hw >> 11) & 1, rd = (hw >> 8) & 7, imm = (hw & 0xFF) << 2;
    if (!SP) return { size: 2, text: `add ${r(rd)}, pc, #${imm}  @ =${h(((addr + 4) & ~3) + imm)}`, target: ((addr + 4) & ~3) + imm };
    return { size: 2, text: `add ${r(rd)}, sp, #${imm}` };
  }
  // format 13: sp adjust
  if ((hw & 0xFF00) === 0xB000) {
    const S = (hw >> 7) & 1, imm = (hw & 0x7F) << 2;
    return { size: 2, text: `${S ? 'sub' : 'add'} sp, #${imm}` };
  }
  // format 14: push/pop
  if ((hw & 0xF600) === 0xB400) {
    const L = (hw >> 11) & 1, R = (hw >> 8) & 1, mask = hw & 0xFF;
    return { size: 2, text: `${L ? 'pop' : 'push'} ${rlist(mask, R ? (L ? 'pc' : 'lr') : null)}` };
  }
  // format 15: multiple load/store
  if ((hw & 0xF000) === 0xC000) {
    const L = (hw >> 11) & 1, rb = (hw >> 8) & 7, mask = hw & 0xFF;
    return { size: 2, text: `${L ? 'ldmia' : 'stmia'} ${r(rb)}!, ${rlist(mask)}` };
  }
  // format 17: swi
  if ((hw & 0xFF00) === 0xDF00) return { size: 2, text: `swi ${h(hw & 0xFF)}` };
  // format 16: conditional branch
  if ((hw & 0xF000) === 0xD000) {
    const c = (hw >> 8) & 15;
    if (c === 14) return { size: 2, text: `.hword ${h(hw)}  @ undefined (cond 1110)` };
    const t = addr + 4 + (sx(hw & 0xFF, 8) << 1);
    return { size: 2, text: `b${COND[c]} ${h(t)}`, target: t };
  }
  // format 18: unconditional branch
  if ((hw & 0xF800) === 0xE000) {
    const t = addr + 4 + (sx(hw & 0x7FF, 11) << 1);
    return { size: 2, text: `b ${h(t)}`, target: t };
  }
  // format 19: long branch with link
  if ((hw & 0xF800) === 0xF000 && next !== undefined && (next & 0xF800) === 0xF800) {
    const off = (sx(hw & 0x7FF, 11) << 12) | ((next & 0x7FF) << 1);
    const t = (addr + 4 + off) >>> 0;
    return { size: 4, text: `bl ${h(t)}`, target: t };
  }
  if ((hw & 0xF800) === 0xF800) return { size: 2, text: `.hword ${h(hw)}  @ bl low half (orphan)` };
  if ((hw & 0xF800) === 0xF000) return { size: 2, text: `.hword ${h(hw)}  @ bl high half (orphan)` };
  return { size: 2, text: `.hword ${h(hw)}  @ ???` };
}

/**
 * Linear-sweep disassembly. Words referenced by ldr-pc literals are shown as `.word` when the sweep
 * reaches them (if literalPools !== false).
 */
function disasm(bytes, base, opts = {}) {
  const out = [];
  const lits = new Set();
  const rd16 = (o) => (o + 1 < bytes.length ? bytes[o] | (bytes[o + 1] << 8) : undefined);
  const rd32 = (o) => (o + 3 < bytes.length ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0 : undefined);
  // first pass: find literal pool words
  for (let o = 0; o + 1 < bytes.length;) {
    const d = decode(rd16(o), rd16(o + 2), base + o);
    if (d.literal !== undefined) lits.add(d.literal - base);
    o += d.size;
  }
  for (let o = 0; o + 1 < bytes.length;) {
    const addr = base + o;
    const label = opts.labels && opts.labels.get(addr);
    if (label) out.push({ addr, size: 0, hex: '', text: `${label}:` });
    const rel = opts.relocs && opts.relocs.get(o);
    if (opts.literalPools !== false && lits.has(o) && o + 3 < bytes.length) {
      const w = rd32(o);
      out.push({ addr, size: 4, hex: Buffer.from(bytes.subarray(o, o + 4)).toString('hex'), text: `.word ${h(w)}${rel ? '  @ reloc ' + rel : ''}` });
      o += 4; continue;
    }
    const d = decode(rd16(o), rd16(o + 2), addr);
    let text = d.text;
    if (d.literal !== undefined) {
      const lo = d.literal - base;
      const w = rd32(lo);
      const lrel = opts.relocs && opts.relocs.get(lo);
      text += `  @ =${w !== undefined ? h(w) : '?'}${lrel ? ' (' + lrel + ')' : ''}`;
    }
    if (rel) text += `  @ reloc ${rel}`;
    if (d.target !== undefined && opts.labels && opts.labels.get(d.target)) text += `  <${opts.labels.get(d.target)}>`;
    out.push({ addr, size: d.size, hex: Buffer.from(bytes.subarray(o, o + d.size)).toString('hex'), text });
    o += d.size;
  }
  return out;
}

function format(lines) {
  return lines.map((l) => (l.size === 0 ? l.text : `  ${h(l.addr).padEnd(11)} ${l.hex.padEnd(9)} ${l.text}`)).join('\n');
}

module.exports = { decode, disasm, format };

if (require.main === module) {
  const fs = require('fs');
  const [file, offHex, lenHex, baseHex] = process.argv.slice(2);
  if (!file) { console.log('usage: node thumb-disasm.js <file> <fileOffsetHex> <lengthHex> [baseAddrHex]'); process.exit(2); }
  const buf = fs.readFileSync(file);
  const off = parseInt(offHex, 16), len = parseInt(lenHex, 16);
  const base = baseHex ? parseInt(baseHex, 16) : 0x08000000 + off;
  console.log(format(disasm(new Uint8Array(buf.subarray(off, off + len)), base)));
}
