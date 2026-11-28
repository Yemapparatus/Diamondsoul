#!/usr/bin/env node
// extract-qol-shanoa-diff.mjs - the Shanoa graphics the site ships: only the bytes the QoL patcher changes.
//
// vendor/qol/shanoa-s2.json holds the 87 Shanoa graphics blobs exactly as the CopperSoul QoL patcher writes them
// (tools/extract-qol-vendor.mjs). About 90 % of their bytes are the clean game ROM's own bytes at the same address,
// Konami's graphics, which dacoyaqi's permission cannot cover. This tool writes vendor/qol/shanoa-s2-diff.json: for
// each blob, in the original write order, its address, length, CRC32 and the runs of bytes that differ from the
// clean ROM there. The QoL engine rebuilds every blob from the player's clean ROM and these runs and refuses when a
// CRC32 does not match (src/engines/qol/vendor.ts), so its output stays byte for byte the patcher's. The diff file
// holds no byte that equals the clean ROM's byte at the same address; shanoa-s2.json itself is never published
// (vendor/PERMISSIONS.json privatePaths, neverPublish).
//
// A same-shaped placeholder without third-party content goes to vendor-stub/qol/shanoa-s2-diff.json.
//
// Usage: node tools/extract-qol-shanoa-diff.mjs [--check]   (--check: compare with the files on disk, write nothing)
// The clean USA ROM comes from AOS_ROM, else the first line of .dev-rom-path; it is read, never copied.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLEAN_USA_CRC32 = 0x35536183;
const GBA_ROM = 0x08000000;
const check = process.argv.includes('--check');

const romPath = process.env.AOS_ROM || fs.readFileSync(path.join(ROOT, '.dev-rom-path'), 'utf8').split(/\r?\n/)[0].trim();
const rom = fs.readFileSync(romPath);
if (zlib.crc32(rom) >>> 0 !== CLEAN_USA_CRC32) {
  console.error(`The ROM at AOS_ROM / .dev-rom-path is not the clean USA ROM (CRC32 ${CLEAN_USA_CRC32.toString(16)}).`);
  process.exit(1);
}

const s2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/qol/shanoa-s2.json'), 'utf8'));
const hex8 = (n) => (n >>> 0).toString(16).padStart(8, '0');
let shipped = 0;
let total = 0;
const blobs = s2.blobs.map(([a, b64]) => {
  const blob = Buffer.from(b64, 'base64');
  const off = parseInt(a, 16) - GBA_ROM;
  const clean = rom.subarray(off, off + blob.length);
  if (off < 0 || clean.length !== blob.length) throw new Error(`blob ${a} lies outside the ROM`);
  // Maximal runs of bytes that differ from the clean ROM at the same address.
  const runs = [];
  for (let i = 0; i < blob.length; ) {
    if (blob[i] === clean[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < blob.length && blob[j] !== clean[j]) j++;
    runs.push([i, blob.subarray(i, j).toString('base64')]);
    shipped += j - i;
    i = j;
  }
  total += blob.length;
  // Round trip: the clean ROM plus the runs gives the original blob.
  const rebuilt = Buffer.from(clean);
  for (const [at, r] of runs) Buffer.from(r, 'base64').copy(rebuilt, at);
  if (!rebuilt.equals(blob)) throw new Error(`blob ${a} does not round-trip`);
  return [a, blob.length, hex8(zlib.crc32(blob)), runs];
});

const NOTE =
  'Third-party: the Play as Shanoa graphics of the CopperSoul QoL patcher by dacoyaqi (https://coppersoulqol.surge.sh/), ' +
  'reduced to the bytes the patcher changes. Each blob: [GBA address, length, CRC32 of the full blob, runs [offset, base64]]; ' +
  'the rest is the clean ROM\'s own bytes, taken from the player\'s ROM at run time. Made by tools/extract-qol-shanoa-diff.mjs.';
const STUB_NOTE = 'Public-build placeholder: the CopperSoul QoL Shanoa graphics are not included in this build (see docs/PUBLIC-RELEASE.md).';
const files = {
  'vendor/qol/shanoa-s2-diff.json': { note: NOTE, bundleSha256: s2.bundleSha256, romCrc32: hex8(CLEAN_USA_CRC32), blobs },
  'vendor-stub/qol/shanoa-s2-diff.json': { stub: true, note: STUB_NOTE, bundleSha256: s2.bundleSha256, romCrc32: hex8(CLEAN_USA_CRC32), blobs: [] },
};

let stale = 0;
for (const [rel, data] of Object.entries(files)) {
  const p = path.join(ROOT, rel);
  const text = JSON.stringify(data, null, 1) + '\n';
  if (check) {
    const same = fs.existsSync(p) && fs.readFileSync(p, 'utf8') === text;
    if (!same) stale++;
    console.log(`${same ? 'ok   ' : 'STALE'} ${rel}`);
  } else {
    fs.writeFileSync(p, text);
    console.log(`wrote ${rel}`);
  }
}
console.log(`${blobs.length} blobs, ${total} bytes; ${shipped} bytes differ from the clean ROM and are kept (${((100 * shipped) / total).toFixed(1)} %).`);
process.exit(stale ? 1 : 0);
