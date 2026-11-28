// Throwaway verifier script: synthetic edge-case IPS files (no ROM bytes) + configs that use them.
// usage: node gen-ips.cjs <outDir> <configs.json>
'use strict';
const fs = require('fs');
const path = require('path');
const [outDir, cfgOut] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const enc = (s) => Buffer.from(s, 'latin1');
const u24 = (n) => Buffer.from([(n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const u16 = (n) => Buffer.from([(n >>> 8) & 255, n & 255]);
const rec = (off, bytes) => Buffer.concat([u24(off), u16(bytes.length), Buffer.from(bytes)]);
const rle = (off, count, val) => Buffer.concat([u24(off), u16(0), u16(count), Buffer.from([val])]);
const ips = (...parts) => Buffer.concat([enc('PATCH'), ...parts]);
const EOF = enc('EOF');
const files = {
  'plain_rle.ips': ips(rec(0x1000, [1, 2, 3, 4]), rle(0x2000, 64, 0xaa), EOF),
  'rle_count0.ips': ips(rle(0x3000, 0, 0x55), rec(0x3004, [9]), EOF),
  'eof_truncate_4m.ips': ips(rec(0x10, [0x11]), EOF, u24(0x400000)),
  'eof_truncate_7m.ips': ips(rec(0x10, [0x22]), EOF, u24(0x700000)),
  'eof_grow_12m.ips': ips(rec(0x20, [0x33]), EOF, u24(0xc00000)),
  'eof_grow_ffffff.ips': ips(EOF, u24(0xffffff)),
  'eof_partial2.ips': ips(rec(0x30, [0x44]), EOF, Buffer.from([0x01, 0x02])),
  'eof_extra4.ips': ips(rec(0x30, [0x45]), EOF, Buffer.from([0x00, 0x80, 0x00, 0x01])),
  'record_at_eof_offset.ips': ips(rec(0x454f46, [0xde, 0xad, 0xbe, 0xef]), rec(0x100, [0x66]), EOF),
  'record_at_eof_offset_last.ips': ips(rec(0x100, [0x67]), rec(0x454f46, [0x01, 0x02])),
  'missing_eof.ips': ips(rec(0x100, [0x77]), rec(0x200, [0x78])),
  'header_only.ips': enc('PATCH'),
  'empty_patch.ips': ips(EOF),
  'zero_length.ips': Buffer.alloc(0),
  'bad_header.ips': Buffer.concat([enc('PATCX'), rec(0x100, [1]), EOF]),
  'truncated_record.ips': Buffer.concat([enc('PATCH'), u24(0x100), u16(8), Buffer.from([1, 2, 3])]),
  'record_past_end_grow.ips': ips(rec(0x7ffffe, [1, 2, 3, 4, 5, 6]), EOF),
  'record_far_past_end.ips': ips(rec(0xfffff0, [7, 7, 7, 7]), EOF),
  'rle_past_end.ips': ips(rle(0x7fff00, 0x400, 0x5a), EOF),
  'header_rewrite.ips': ips(rec(0x0, [0, 0, 0, 0]), rec(0xa0, enc('XXXXXXXXXXXX')), EOF),
};
for (const [n, b] of Object.entries(files)) fs.writeFileSync(path.join(outDir, n), b);
const P = (name, when) => ({ name, path: path.join(outDir, name), when });
const opts1 = {}; // defaults
const opts2 = { area: 'AreaRandom', boss: 'Dead-endShuffle', palette: 'Mode1', music: 'RandomSafe', obfPickups: 'true', majctr: 'true' };
const cases = [
  ['b-plain-a-grow', [P('plain_rle.ips', 'before'), P('eof_grow_12m.ips', 'after')]],
  ['b-rle0-a-trunc7m', [P('rle_count0.ips', 'before'), P('eof_truncate_7m.ips', 'after')]],
  ['b-trunc4m', [P('eof_truncate_4m.ips', 'before')]],
  ['b-trunc7m', [P('eof_truncate_7m.ips', 'before')]],
  ['b-grow12m', [P('eof_grow_12m.ips', 'before')]],
  ['a-growffffff', [P('eof_grow_ffffff.ips', 'after')]],
  ['b-partial2-a-extra4', [P('eof_partial2.ips', 'before'), P('eof_extra4.ips', 'after')]],
  ['b-eofoffset', [P('record_at_eof_offset.ips', 'before')]],
  ['a-eofoffset-last', [P('record_at_eof_offset_last.ips', 'after')]],
  ['b-missingeof-a-missingeof', [P('missing_eof.ips', 'before'), P('missing_eof.ips', 'after')]],
  ['b-headeronly-a-empty', [P('header_only.ips', 'before'), P('empty_patch.ips', 'after')]],
  ['b-zerolen-a-badheader', [P('zero_length.ips', 'before'), P('bad_header.ips', 'after')]],
  ['b-truncrec-plus-good', [P('truncated_record.ips', 'before'), P('plain_rle.ips', 'before')]],
  ['b-pastend-grow', [P('record_past_end_grow.ips', 'before')]],
  ['a-farpastend', [P('record_far_past_end.ips', 'after')]],
  ['b-rlepastend-a-rlepastend', [P('rle_past_end.ips', 'before'), P('rle_past_end.ips', 'after')]],
  ['b-header-rewrite', [P('header_rewrite.ips', 'before')]],
  ['multi-order', [P('plain_rle.ips', 'before'), P('rle_count0.ips', 'before'), P('header_rewrite.ips', 'before'), P('eof_truncate_7m.ips', 'after'), P('eof_grow_12m.ips', 'after')]],
];
const configs = [];
cases.forEach(([id, up], i) => {
  configs.push({ id: `ips-${id}-def`, seed: 1000 + i, options: opts1, userPatches: up });
  configs.push({ id: `ips-${id}-mix`, seed: -77 - i, options: opts2, userPatches: up });
});
fs.writeFileSync(cfgOut, JSON.stringify(configs, null, 1));
console.log(`wrote ${Object.keys(files).length} IPS files, ${configs.length} configs`);
