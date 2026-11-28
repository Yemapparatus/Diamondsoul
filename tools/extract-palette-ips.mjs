#!/usr/bin/env node
// extract-palette-ips.mjs - the palette mod "Symphony of the Colors (Masked Dedede’s version)" (Masked Dedede's, based
// on JonataGuitar's v1.0; docs/PALETTES.md), extracted from a ROM the site owner had with it applied (no patch file of
// it was published).
//
// The mod changes palette colors, swaps two 12-byte records next to the sprite tables and edits 50 LZ77-compressed
// sprite sheets (re-indexed pixels; in most of them only the first byte of the sheet's header). Re-compressed, every
// byte of a sheet's stream changes, and the stream encodes Konami's whole sheet. So the site ships two files
// (vendor/palettes), neither of which holds a byte the clean ROM has at the same place:
//   * <name>.ips: an IPS patch of every byte the mod changes outside the sheets. One record per run of changed
//     bytes (none merged, no RLE), each inside a palette list (the game's "00 04 <rows> 00" header, 16 colors a
//     row) or the one swapped pair of records (OTHER below). The tool checks both.
//   * <name>.sheets.json: per sheet, its address, the room its stream has in the ROM, the decompressed size, the
//     CRC32s of the clean and the edited sheet and the runs of decompressed bytes the mod changes. The palette engine
//     decompresses the player's own sheet, applies the runs and writes it back into the same room
//     (src/engines/palette/sheets.ts).
// Placeholders without third-party content go to vendor-stub/palettes/ (same names).
//
// --full-ips <file> also writes an IPS that reproduces the given ROM byte for byte, the re-compressed sheets
// included, for the owner's own use. It must lie outside the project and is never published.
//
// Usage: node tools/extract-palette-ips.mjs --from <patched ROM> [--check] [--full-ips <file>]
//   (--check: compare with the files on disk, write nothing). The clean USA ROM comes from AOS_ROM, else the first
//   line of .dev-rom-path. Both ROMs are read, never copied.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLEAN_USA_CRC32 = 0x35536183;
/** The ROM the owner supplied on 2026-11-06 ("aria recolor.gba"). */
const FROM_CRC32 = 0x4b533d43;
const FROM_SHA256 = '01b847910b201affe1e01ecde7e1fc28dceab75d7ab523c8fcc3dbb83a9b06f4';
const NAME = 'symphony-of-the-colors-alt';
/** Changed bytes outside palette lists and sheets that the mod may write: [start, end) as ROM offsets. */
const OTHER = [[0x5236c8, 0x5236e0, 'two 12-byte records swapped (the list at 0x08521EC0 points at them; Symphony v1.0 swaps them too)']];
const GBA_ROM = 0x08000000;
const IPS_EOF = 0x454f46;

const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const check = process.argv.includes('--check');
const fromPath = arg('--from');
const fullIpsPath = arg('--full-ips');
if (!fromPath) {
  console.error('Usage: node tools/extract-palette-ips.mjs --from <patched ROM> [--check] [--full-ips <file>]');
  process.exit(2);
}
if (fullIpsPath && path.resolve(fullIpsPath).startsWith(ROOT + path.sep)) {
  console.error('--full-ips must point outside the project: that file carries the re-compressed sheets.');
  process.exit(2);
}

const hex8 = (n) => (n >>> 0).toString(16).padStart(8, '0');
const gba = (off) => `0x${(off + GBA_ROM).toString(16).toUpperCase().padStart(8, '0')}`;
const crc32 = (b) => zlib.crc32(b) >>> 0;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const romPath = process.env.AOS_ROM || fs.readFileSync(path.join(ROOT, '.dev-rom-path'), 'utf8').split(/\r?\n/)[0].trim();
const clean = fs.readFileSync(romPath);
const mod = fs.readFileSync(fromPath);
if (crc32(clean) !== CLEAN_USA_CRC32) throw new Error(`The ROM at AOS_ROM / .dev-rom-path is not the clean USA ROM (CRC32 ${hex8(CLEAN_USA_CRC32)}).`);
if (mod.length !== clean.length || crc32(mod) !== FROM_CRC32 || sha256(mod) !== FROM_SHA256) {
  throw new Error(`${fromPath} is not the ROM this tool is for (CRC32 ${hex8(FROM_CRC32)}, ${clean.length} bytes).`);
}

/** The LZ77 stream at `off`, or null when there is none (bad header, size, reference or end). */
function lz77(buf, off) {
  if (buf[off] !== 0x10) return null;
  const size = buf.readUIntLE(off + 1, 3);
  if (size === 0 || size > 0x40000) return null;
  const data = Buffer.alloc(size);
  let p = off + 4;
  let o = 0;
  while (o < size) {
    if (p >= buf.length) return null;
    const f = buf[p++];
    for (let b = 7; b >= 0 && o < size; b--) {
      if (p >= buf.length) return null;
      if (!(f & (1 << b))) {
        data[o++] = buf[p++];
        continue;
      }
      const hi = buf[p++];
      const lo = buf[p++];
      const d = (((hi & 15) << 8) | lo) + 1;
      if (d > o) return null;
      for (let k = 0; k < (hi >> 4) + 3 && o < size; k++, o++) data[o] = data[o - d];
    }
  }
  return { data, end: p };
}

/** Maximal runs [start, end) where a and b differ. */
function diffRuns(a, b) {
  const runs = [];
  for (let i = 0; i < a.length; ) {
    if (a[i] === b[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < a.length && a[j] !== b[j]) j++;
    runs.push([i, j]);
    i = j;
  }
  return runs;
}

function ipsOf(runs, src) {
  const parts = [Buffer.from('PATCH', 'latin1')];
  for (const [s, e] of runs) {
    for (let a = s; a < e; a += 0xffff) {
      const b = Math.min(e, a + 0xffff);
      if (a === IPS_EOF) throw new Error('a record would start at offset 0x454F46 ("EOF")');
      const h = Buffer.alloc(5);
      h.writeUIntBE(a, 0, 3);
      h.writeUInt16BE(b - a, 3);
      parts.push(h, src.subarray(a, b));
    }
  }
  parts.push(Buffer.from('EOF', 'latin1'));
  return Buffer.concat(parts);
}

function applyIps(base, ips) {
  const out = Buffer.from(base);
  let p = 5;
  for (;;) {
    const off = ips.readUIntBE(p, 3);
    p += 3;
    if (off === IPS_EOF) break;
    const n = ips.readUInt16BE(p);
    p += 2;
    ips.copy(out, off, p, p + n);
    p += n;
  }
  if (p !== ips.length) throw new Error('trailing bytes after EOF');
  return out;
}

// What the clean ROM points at: palette lists (their colors) and LZ77 streams (the room each has).
const targets = new Set();
for (let i = 0; i + 4 <= clean.length; i += 4) {
  const v = clean.readUInt32LE(i) - GBA_ROM;
  if (v >= 0 && v < clean.length) targets.add(v);
}
const sortedTargets = [...targets].sort((a, b) => a - b);
const lists = [];
const streams = [];
for (const v of sortedTargets) {
  if (v % 2 === 0 && v + 4 <= clean.length && clean[v] === 0 && clean[v + 1] === 4 && clean[v + 2] > 0 && clean[v + 3] === 0) lists.push([v + 4, v + 4 + clean[v + 2] * 32]);
  const s = v % 4 === 0 ? lz77(clean, v) : null;
  if (s) streams.push([v, v + ((s.end - v + 3) & ~3)]);
}
const within = (ranges, s, e) => ranges.find(([a, b]) => a <= s && e <= b);

// Sort every changed run: palette list, sheet (the stream's room) or OTHER; anything else stops the tool.
const all = diffRuns(clean, mod);
const ipsRuns = [];
const sheetRooms = new Map();
for (const [s, e] of all) {
  if (within(lists, s, e) || within(OTHER, s, e)) {
    ipsRuns.push([s, e]);
    continue;
  }
  const room = within(streams, s, e);
  if (!room) throw new Error(`the changed run at ${gba(s)} (+${e - s}) is in no palette list, no sprite sheet and not in OTHER`);
  sheetRooms.set(room[0], room);
}
const sheets = [];
for (const [start, end] of [...sheetRooms.values()].sort((a, b) => a[0] - b[0])) {
  // No other sheet or palette list may start inside the room. (Plain pointer targets are no test: graphics bytes
  // elsewhere often happen to look like a pointer into a stream.)
  for (const [t] of streams) if (t > start && t < end) throw new Error(`the room of the sheet at ${gba(start)} holds another sheet (${gba(t)})`);
  for (const [t] of lists) if (t - 4 > start && t - 4 < end) throw new Error(`the room of the sheet at ${gba(start)} holds a palette list (${gba(t - 4)})`);
  const c = lz77(clean, start);
  const m = lz77(mod, start);
  if (!m || m.data.length !== c.data.length) throw new Error(`the mod's sheet at ${gba(start)} does not decompress to the clean sheet's size`);
  if (m.end > end) throw new Error(`the mod's sheet at ${gba(start)} is longer than its room`);
  const runs = diffRuns(c.data, m.data).map(([s, e]) => [s, m.data.subarray(s, e).toString('base64')]);
  sheets.push({ address: gba(start), room: end - start, size: c.data.length, cleanCrc32: hex8(crc32(c.data)), crc32: hex8(crc32(m.data)), runs });
}

const ips = ipsOf(ipsRuns, mod);
// Round trip: the clean ROM plus the IPS equals the mod's ROM everywhere outside the sheets' rooms.
const rebuilt = applyIps(clean, ips);
for (const [s, e] of diffRuns(rebuilt, mod)) if (!within([...sheetRooms.values()], s, e)) throw new Error(`the IPS does not round-trip at ${gba(s)}`);
const count = (runs) => runs.reduce((t, [s, e]) => t + e - s, 0);
const sheetBytes = sheets.reduce((t, sh) => t + sh.runs.reduce((u, [, b64]) => u + Buffer.from(b64, 'base64').length, 0), 0);
console.log(`${all.length} runs, ${count(all)} bytes changed in all`);
console.log(`  IPS: ${ipsRuns.length} records, ${count(ipsRuns)} bytes (${count(ipsRuns.filter(([s, e]) => within(lists, s, e)))} in palette lists, the rest in OTHER)`);
console.log(`  sheets: ${sheets.length}, ${count(all) - count(ipsRuns)} bytes of their streams; ${sheetBytes} decompressed bytes changed`);

const NOTE =
  "Third-party: the sprite sheet edits of the palette mod 'Symphony of the Colors (Masked Dedede’s version)' by Masked Dedede, based on v1.0 by JonataGuitar (docs/PALETTES.md), " +
  'reduced to the bytes the mod changes. Each sheet: the GBA address of its LZ77 stream, the room the stream has, the decompressed ' +
  'size, the CRC32 of the clean decompressed sheet and of the edited one, and the runs [offset, base64] of decompressed bytes the ' +
  "mod changes; the rest is the player's own sheet. Made by tools/extract-palette-ips.mjs.";
const STUB_NOTE = 'Public-build placeholder: this palette mod is not included in this build (see docs/PUBLIC-RELEASE.md).';
const stubIps =
  `aos-vendor-stub:palette ${NAME}\n` +
  `Public-build stand-in for vendor/palettes/${NAME}.ips ("Symphony of the Colors (Masked Dedede’s version)",\n` +
  'a palette mod by Masked Dedede, based on v1.0 by JonataGuitar). It contains no third-party material and is\n' +
  'deliberately not an IPS patch: src/engines/palette recognises the marker above and reports that the patch is not\n' +
  'included in this build.\n';
const files = {
  [`vendor/palettes/${NAME}.ips`]: ips,
  // One line per sheet: some sheets have hundreds of runs.
  [`vendor/palettes/${NAME}.sheets.json`]:
    `{\n "note": ${JSON.stringify(NOTE)},\n "romCrc32": ${JSON.stringify(hex8(CLEAN_USA_CRC32))},\n "sheets": [\n` + sheets.map((sh) => `  ${JSON.stringify(sh)}`).join(',\n') + '\n ]\n}\n',
  [`vendor-stub/palettes/${NAME}.ips`]: stubIps,
  [`vendor-stub/palettes/${NAME}.sheets.json`]: JSON.stringify({ stub: true, note: STUB_NOTE, romCrc32: hex8(CLEAN_USA_CRC32), sheets: [] }, null, 1) + '\n',
};

let stale = 0;
for (const [rel, data] of Object.entries(files)) {
  const p = path.join(ROOT, rel);
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  if (check) {
    const same = fs.existsSync(p) && fs.readFileSync(p).equals(buf);
    if (!same) stale++;
    console.log(`${same ? 'ok   ' : 'STALE'} ${rel}`);
  } else {
    fs.writeFileSync(p, buf);
    console.log(`wrote ${rel} (${buf.length} bytes, CRC32 ${hex8(crc32(buf))}, SHA-256 ${sha256(buf)})`);
  }
}

if (fullIpsPath && !check) {
  const full = ipsOf(all, mod);
  if (!applyIps(clean, full).equals(mod)) throw new Error('the full IPS does not round-trip');
  fs.writeFileSync(fullIpsPath, full);
  console.log(`wrote ${fullIpsPath} (${full.length} bytes): the clean ROM plus it gives CRC32 ${hex8(FROM_CRC32)}, SHA-256 ${FROM_SHA256}`);
}
process.exit(stale ? 1 : 0);
