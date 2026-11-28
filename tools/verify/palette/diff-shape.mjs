// Skeptic (palette): what does the BPS diff look like? Palette-shaped (BGR555 words, bit 15 clear)? Any changes in
// free space (clean 0xFF / 0x00 fill)? Prints statistics and offsets only, never ROM bytes.
// Usage: node tools/verify/palette/diff-shape.mjs  (AOS_ROM set)
import fs from 'node:fs';
import { decodeBps } from './mybps.mjs';

const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM));
const patch = new Uint8Array(fs.readFileSync('vendor/palettes/symphony-of-the-colors-v1.0.bps'));
const { out } = decodeBps(rom, patch);
const hx = (n) => '0x' + (0x08000000 + n).toString(16);
let words = 0, oddOnly = 0, evenOnly = 0, both = 0, hiBitClean = 0, hiBitPatched = 0;
const hiBitAt = [];
for (let h = 0; h < rom.length; h += 2) {
  const d0 = rom[h] !== out[h], d1 = rom[h + 1] !== out[h + 1];
  if (!d0 && !d1) continue;
  words++;
  if (d0 && d1) both++; else if (d0) evenOnly++; else oddOnly++;
  if (rom[h + 1] & 0x80) hiBitClean++;
  if (out[h + 1] & 0x80) { hiBitPatched++; if (hiBitAt.length < 30) hiBitAt.push(hx(h)); }
}
console.log({ words, both, evenOnly, oddOnly, hiBitClean, hiBitPatched });
console.log('first words with bit15 set in patched:', hiBitAt.join(' '));
// free space: changed bytes inside runs of >= 64 bytes of 0xFF or 0x00 in the clean ROM
const fill = new Uint8Array(rom.length);
for (const v of [0xff, 0x00]) {
  let i = 0;
  while (i < rom.length) {
    if (rom[i] !== v) { i++; continue; }
    let j = i;
    while (j < rom.length && rom[j] === v) j++;
    if (j - i >= 64) fill.fill(1, i, j);
    i = j;
  }
}
let inFill = 0; const fillAt = [];
for (let i = 0; i < rom.length; i++) if (rom[i] !== out[i] && fill[i]) { inFill++; if (fillAt.length < 20) fillAt.push(hx(i)); }
console.log('changed bytes inside >=64-byte 0xFF/0x00 runs of the clean ROM:', inFill, fillAt.join(' '));
// where does the clean ROM's trailing free space begin?
let e = rom.length; while (e > 0 && (rom[e - 1] === 0xff || rom[e - 1] === 0x00)) e--;
console.log('clean ROM data ends at', hx(e));
// Large runs (>= 0x1000) of fill bytes in clean: list them
const big = [];
{ let i = 0; while (i < rom.length) { if (!fill[i]) { i++; continue; } let j = i; while (j < rom.length && fill[j]) j++; if (j - i >= 0x1000) big.push(`${hx(i)}-${hx(j)} (${(j - i).toString(16)})`); i = j; } }
console.log('free-space-like runs >= 0x1000:', big.join(', '));
// Coarse map of the diff: 64 KiB buckets
const buckets = new Map();
for (let i = 0; i < rom.length; i++) if (rom[i] !== out[i]) { const b = i >>> 16; buckets.set(b, (buckets.get(b) ?? 0) + 1); }
console.log('changed bytes per 64KiB:', [...buckets].map(([b, c]) => `${hx(b << 16)}:${c}`).join(' '));
