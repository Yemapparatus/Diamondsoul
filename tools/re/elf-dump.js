#!/usr/bin/env node
'use strict';
/*
 * elf-dump.js - dump an ARM ELF32 relocatable object (.o) the way Fuse's relinker sees it:
 * header checks, sections, symbols, relocations (with ARM type names), the .comment strings
 * (which carry the relinker's `#ident` commands), and a Thumb disassembly of every executable
 * section with relocation / symbol annotations. Also accepts a .tar (lists and dumps each .o member).
 *
 * Usage: node tools/re/elf-dump.js <file.o|file.tar> [--json] [--no-disasm]
 * API:   const { parseElf, dumpElf, parseTar } = require('./elf-dump');
 */
const fs = require('fs');
const path = require('path');
const { disasm, format } = require('./thumb-disasm');

const SHT = { 0: 'NULL', 1: 'PROGBITS', 2: 'SYMTAB', 3: 'STRTAB', 4: 'RELA', 8: 'NOBITS', 9: 'REL', 0x70000003: 'ARM_ATTRIBUTES' };
const STT = ['NOTYPE', 'OBJECT', 'FUNC', 'SECTION', 'FILE'];
const STB = ['LOCAL', 'GLOBAL', 'WEAK'];
const RTYPE = { 0: 'R_ARM_NONE', 2: 'R_ARM_ABS32', 3: 'R_ARM_REL32', 5: 'R_ARM_ABS16', 8: 'R_ARM_ABS8', 10: 'R_ARM_THM_CALL', 11: 'R_ARM_THM_PC8', 28: 'R_ARM_CALL', 29: 'R_ARM_JUMP24', 30: 'R_ARM_THM_JUMP24', 40: 'R_ARM_V4BX', 102: 'R_ARM_THM_JUMP11', 103: 'R_ARM_THM_JUMP8', 104: 'R_ARM_THM_JUMP6' };

function cstr(buf, off) { let e = off; while (e < buf.length && buf[e] !== 0) e++; return buf.toString('latin1', off, e); }

function parseElf(buf) {
  if (buf.readUInt32BE(0) !== 0x7F454C46) throw new Error('not ELF');
  const cls = buf[4], data = buf[5];
  const hdr = {
    class: cls === 1 ? 'ELF32' : 'ELF' + cls, data: data === 1 ? 'LE' : 'BE', version: buf[6],
    type: buf.readUInt16LE(16), machine: buf.readUInt16LE(18), eversion: buf.readUInt32LE(20),
    shoff: buf.readUInt32LE(32), flags: buf.readUInt32LE(36), ehsize: buf.readUInt16LE(40),
    shentsize: buf.readUInt16LE(46), shnum: buf.readUInt16LE(48), shstrndx: buf.readUInt16LE(50),
  };
  const sections = [];
  for (let i = 0; i < hdr.shnum; i++) {
    const o = hdr.shoff + i * hdr.shentsize;
    sections.push({ idx: i, nameOff: buf.readUInt32LE(o), type: buf.readUInt32LE(o + 4), flags: buf.readUInt32LE(o + 8), addr: buf.readUInt32LE(o + 12), offset: buf.readUInt32LE(o + 16), size: buf.readUInt32LE(o + 20), link: buf.readUInt32LE(o + 24), info: buf.readUInt32LE(o + 28), align: buf.readUInt32LE(o + 32), entsize: buf.readUInt32LE(o + 36) });
  }
  const shstr = sections[hdr.shstrndx];
  for (const s of sections) { s.name = cstr(buf, shstr.offset + s.nameOff); s.typeName = SHT[s.type] || hex(s.type); s.data = s.type === 8 ? null : buf.subarray(s.offset, s.offset + s.size); }
  const symtab = sections.find((s) => s.type === 2);
  const symbols = [];
  if (symtab) {
    const strtab = sections[symtab.link];
    for (let o = 0; o < symtab.size; o += 16) {
      const p = symtab.offset + o;
      const info = buf[p + 12];
      symbols.push({ idx: o / 16, name: cstr(buf, strtab.offset + buf.readUInt32LE(p)), value: buf.readUInt32LE(p + 4), size: buf.readUInt32LE(p + 8), type: STT[info & 15] || info & 15, bind: STB[info >> 4] || info >> 4, other: buf[p + 13], shndx: buf.readUInt16LE(p + 14) });
    }
    for (const s of symbols) if (s.type === 'SECTION' && !s.name && sections[s.shndx]) s.name = sections[s.shndx].name;
  }
  const relocs = [];
  for (const s of sections) {
    if (s.type !== 9 && s.type !== 4) continue;
    const ent = s.type === 9 ? 8 : 12;
    for (let o = 0; o < s.size; o += ent) {
      const p = s.offset + o;
      const info = buf.readUInt32LE(p + 4);
      relocs.push({ section: sections[s.info].name, target: s.info, offset: buf.readUInt32LE(p), type: info & 0xFF, typeName: RTYPE[info & 0xFF] || 'type' + (info & 0xFF), sym: info >>> 8, symName: symbols[info >>> 8] ? symbols[info >>> 8].name : '?', addend: s.type === 4 ? buf.readInt32LE(p + 8) : undefined });
    }
  }
  const comment = sections.find((s) => s.name === '.comment');
  const comments = comment ? comment.data.toString('latin1').split('\0').filter(Boolean) : [];
  return { hdr, sections, symbols, relocs, comments };
}

function hex(v) { return '0x' + (v >>> 0).toString(16).toUpperCase(); }

function dumpElf(name, buf, { disassemble = true } = {}) {
  const e = parseElf(buf);
  const L = [];
  L.push(`=== ${name} (${buf.length} bytes) ${e.hdr.class} ${e.hdr.data} type=${e.hdr.type}${e.hdr.type === 1 ? '(REL)' : ''} machine=${e.hdr.machine}${e.hdr.machine === 40 ? '(ARM)' : ''} flags=${hex(e.hdr.flags)}`);
  L.push('-- .comment strings (relinker #ident commands + compiler id):');
  for (const c of e.comments) L.push('   ' + JSON.stringify(c));
  L.push('-- sections:');
  for (const s of e.sections) if (s.idx) L.push(`   [${String(s.idx).padStart(2)}] ${s.name.padEnd(28)} ${s.typeName.padEnd(14)} flags=${hex(s.flags).padEnd(5)} size=${hex(s.size).padEnd(6)} align=${s.align}`);
  L.push('-- symbols (non-section):');
  for (const s of e.symbols) if (s.idx && s.type !== 'SECTION' && s.type !== 'FILE') L.push(`   ${s.bind.padEnd(6)} ${String(s.type).padEnd(7)} ${s.name.padEnd(34)} sec=${s.shndx === 0 ? 'UND' : (e.sections[s.shndx] || {}).name || s.shndx} value=${hex(s.value)} size=${s.size}`);
  L.push('-- relocations:');
  for (const r of e.relocs) L.push(`   ${r.section.padEnd(28)} +${hex(r.offset).padEnd(6)} ${r.typeName.padEnd(18)} ${r.symName}`);
  if (disassemble) {
    for (const s of e.sections) {
      if (!(s.flags & 4) || !s.data || !s.size) continue; // SHF_EXECINSTR
      const labels = new Map();
      for (const sym of e.symbols) if (sym.shndx === s.idx && sym.type !== 'SECTION' && sym.name && !/^\$/.test(sym.name)) labels.set(sym.value & ~1, sym.name);
      const relocs = new Map();
      for (const r of e.relocs) if (r.target === s.idx) relocs.set(r.offset, `${r.typeName} ${r.symName}`);
      L.push(`-- disassembly of ${s.name} (section-relative addresses):`);
      L.push(format(disasm(new Uint8Array(s.data), 0, { labels, relocs })));
    }
    for (const s of e.sections) {
      if (s.flags & 4 || !(s.flags & 2) || !s.data || !s.size) continue; // SHF_ALLOC non-exec
      L.push(`-- data ${s.name}: ${s.data.toString('hex')}`);
    }
  }
  return { text: L.join('\n'), elf: e };
}

/** Minimal ustar reader, same acceptance rules as Fuse's armthumb.elf32.TarArchive (pretty/fuse.js 10165-10196). */
function parseTar(buf) {
  if (buf.length % 512) throw new Error('tar size not a multiple of 512 (Fuse: TarArchive$InvalidSizeException)');
  const files = []; let off = 0, zero = 0;
  while (off < buf.length && zero < 2) {
    const blk = buf.subarray(off, off + 512); off += 512;
    if (blk.every((b) => b === 0)) { zero++; continue; }
    zero = 0;
    const nm = cstr(blk, 0).slice(0, 100), prefix = cstr(blk.subarray(345, 500), 0);
    let full = prefix ? prefix + '/' + nm : nm;
    const sizeStr = blk.toString('latin1', 124, 136).replace(/[^0-7].*$/, '');
    const size = parseInt(sizeStr || '0', 8);
    const tflag = blk[156];
    const base = full.slice(full.lastIndexOf('/') + 1);
    if ((tflag === 0 || tflag === 48) && size > 0 && base.length > 0) files.push({ name: base, fullName: full, size, data: buf.subarray(off, off + size) });
    off = (off + size + 511) & ~511;
  }
  if (zero < 2) throw new Error('tar ended without two zero blocks (Fuse: TarArchive$UnexpectedEndException)');
  return files;
}

module.exports = { parseElf, dumpElf, parseTar, RTYPE };

if (require.main === module) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { console.log('usage: node tools/re/elf-dump.js <file.o|file.tar> [--json] [--no-disasm]'); process.exit(2); }
  const buf = fs.readFileSync(file);
  const items = file.toLowerCase().endsWith('.tar') ? parseTar(buf) : [{ name: path.basename(file), data: buf }];
  for (const it of items) {
    if (!it.name.toLowerCase().endsWith('.o')) { console.log(`=== ${it.name} (${it.data.length} bytes, not an object; Fuse ignores non-.o tar members)`); continue; }
    const d = dumpElf(it.name, Buffer.from(it.data), { disassemble: !args.includes('--no-disasm') });
    if (args.includes('--json')) console.log(JSON.stringify({ name: it.name, hdr: d.elf.hdr, comments: d.elf.comments, sections: d.elf.sections.map(({ data, ...s }) => s), symbols: d.elf.symbols, relocs: d.elf.relocs }, null, 1));
    else console.log(d.text);
  }
}
