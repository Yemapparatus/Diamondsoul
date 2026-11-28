// Apply a BPS patch to the clean ROM in memory and report what it changes, plus any overlap with
// Fuse's and the QoL patch's write ranges. Prints ranges and counts only (never ROM bytes).
// usage: node tools/bps-analyze.mjs <rom.gba> <patch.bps>
import fs from 'node:fs';
import zlib from 'node:zlib';

const [romPath, bpsPath] = process.argv.slice(2);
const rom = fs.readFileSync(romPath);
const bps = fs.readFileSync(bpsPath);

const crc = (b) => zlib.crc32(b) >>> 0;
if (bps.toString('latin1', 0, 4) !== 'BPS1') throw new Error('not a BPS1 file');

let p = 4;
const num = () => {
  let data = 0, shift = 1;
  for (;;) {
    const x = bps[p++];
    data += (x & 0x7f) * shift;
    if (x & 0x80) break;
    shift *= 128;
    data += shift;
  }
  return data;
};
const srcSize = num(), dstSize = num(), metaSize = num();
const meta = bps.toString('utf8', p, p + metaSize);
p += metaSize;
const out = Buffer.alloc(dstSize);
let outOff = 0, srcRel = 0, dstRel = 0;
const end = bps.length - 12;
while (p < end) {
  const d = num(), len = (d >> 2) + 1;
  switch (d & 3) {
    case 0: rom.copy(out, outOff, outOff, outOff + len); outOff += len; break; // SourceRead
    case 1: bps.copy(out, outOff, p, p + len); p += len; outOff += len; break; // TargetRead
    case 2: { const o = num(); srcRel += (o & 1 ? -1 : 1) * (o >> 1); rom.copy(out, outOff, srcRel, srcRel + len); srcRel += len; outOff += len; break; }
    case 3: { const o = num(); dstRel += (o & 1 ? -1 : 1) * (o >> 1); for (let i = 0; i < len; i++) out[outOff++] = out[dstRel++]; break; }
  }
}
const [sc, tc, pc] = [bps.readUInt32LE(end), bps.readUInt32LE(end + 4), bps.readUInt32LE(end + 8)];
console.log(JSON.stringify({ srcSize, dstSize, metaSize, meta: meta.slice(0, 200),
  sourceCrc: sc.toString(16), romCrc: crc(rom).toString(16), targetCrc: tc.toString(16), outCrc: crc(out).toString(16),
  patchCrcOk: crc(bps.subarray(0, bps.length - 4)) === pc }));

// changed ranges (merge gaps < 16 bytes)
const ranges = [];
for (let i = 0; i < Math.min(rom.length, out.length); i++) {
  if (rom[i] !== out[i]) {
    const last = ranges[ranges.length - 1];
    if (last && i - last[1] <= 16) last[1] = i + 1; else ranges.push([i, i + 1]);
  }
}
const total = ranges.reduce((s, [a, b]) => s + b - a, 0);
console.log(`changed: ${ranges.length} ranges, ${total} bytes (span), lowest 0x${(0x08000000 + ranges[0][0]).toString(16)}, highest 0x${(0x08000000 + ranges.at(-1)[1]).toString(16)}`);

// overlap with Fuse (real-ROM usage incl. data-dependent) and QoL write ranges
const overlaps = (label, list) => {
  const hits = [];
  for (const r of list) {
    const s = r.start - 0x08000000, e = r.end - 0x08000000;
    for (const [a, b] of ranges) if (a < e && s < b) { hits.push({ ...r, bps: [a, b] }); break; }
  }
  console.log(`${label}: ${hits.length} overlapping ranges`);
  const byFeature = {};
  for (const h of hits) byFeature[h.feature || h.label || '?'] = (byFeature[h.feature || h.label || '?'] || 0) + 1;
  console.log(JSON.stringify(byFeature, null, 0).slice(0, 3000));
};
const usage = JSON.parse(fs.readFileSync('docs/re/fuse-rom-usage.json', 'utf8'));
const toNum = (v) => (typeof v === 'string' ? parseInt(v, 16) : v);
const fuseRanges = (usage.patchedRanges || []).map((r) => ({ start: toNum(r.start), end: toNum(r.end), feature: `${r.feature}${r.optionKey ? ' [' + r.optionKey + ']' : ''}` }));
overlaps('Fuse patchedRanges', fuseRanges);
const ws = JSON.parse(fs.readFileSync('docs/re/qol-writes.json', 'utf8'));
const qolRanges = [];
const walk = (o, feat) => {
  if (Array.isArray(o)) return o.forEach((x) => walk(x, feat));
  if (o && typeof o === 'object') {
    const a = o.gba ?? o.addr ?? o.start;
    const n = o.len ?? o.length ?? (o.end !== undefined ? toNum(o.end) - toNum(a) : undefined);
    if (a !== undefined && n !== undefined && Number.isFinite(toNum(a))) qolRanges.push({ start: toNum(a) | 0x08000000, end: (toNum(a) | 0x08000000) + n, feature: feat });
    for (const [k, v] of Object.entries(o)) walk(v, o.option ?? o.feature ?? o.method ?? feat ?? k);
  }
};
walk(ws, undefined);
overlaps(`QoL writes (${qolRanges.length} parsed)`, qolRanges);
