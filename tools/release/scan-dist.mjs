// Static scan of the public build (dist-public). Prints counts and file names only, never ROM bytes.
// Usage: node tools/release/scan-dist.mjs <project root>   (AOS_ROM or .dev-rom-path: the clean ROM, read only)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
const dist = path.join(root, 'dist-public');
const perms = JSON.parse(fs.readFileSync(path.join(root, 'vendor/PERMISSIONS.json'), 'utf8'));
const romPath = process.env.AOS_ROM || fs.readFileSync(path.join(root, '.dev-rom-path'), 'utf8').split(/\r?\n/)[0].trim();
const rom = fs.readFileSync(romPath);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const problems = [];
const files = [];
(function walk(d, rel) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(path.join(d, e.name), r);
    else files.push(r);
  }
})(dist, '');
console.log(`${files.length} files:`);
for (const f of files) console.log(`  ${f}  ${fs.statSync(path.join(dist, f)).size} B`);

// 1. third-party files byte for byte
const altDesc = perms.components.find((c) => c.id === 'palette-symphony-of-the-colors-alt').description;
const expect = {
  'aosrando-opt-bundle-': perms.components.find((c) => c.id === 'fuse-engine').description.match(/sha256 ([0-9a-f]{64})/)[1],
  'symphony-of-the-colors-v1.0-': perms.components.find((c) => c.id === 'palette-symphony-of-the-colors').description.match(/sha256 ([0-9a-f]{64})/)?.[1],
  'symphony-of-the-colors-alt-': altDesc.match(/symphony-of-the-colors-alt\.ips: [^)]*sha256 ([0-9a-f]{64})/)[1],
  'symphony-of-the-colors-alt.sheets-': altDesc.match(/symphony-of-the-colors-alt\.sheets\.json: [^)]*sha256 ([0-9a-f]{64})/)[1],
  'graham_kaizo20250930-': perms.components.find((c) => c.id === 'diamond-fusecv-kaizo-graham').description.match(/sha256 ([0-9a-f]{64})/)[1],
};
for (const [prefix, want] of Object.entries(expect)) {
  const f = files.find((x) => path.basename(x).startsWith(prefix));
  if (!f) problems.push(`missing ${prefix}*`);
  else if (want && sha(fs.readFileSync(path.join(dist, f))) !== want) problems.push(`${f}: sha256 differs from PERMISSIONS.json`);
  else console.log(`ok   ${f} matches its recorded sha256${want ? '' : ' (no sha recorded)'}`);
}

// 2. things that must not ship
const banned = [/\.map$/, /\.gba$/i, /\.sav$/i, /\.ss\d$/i];
for (const f of files) for (const re of banned) if (re.test(f)) problems.push(`${f}: must not ship`);
// ('vendor-stub' appears legitimately as the stub-detection markers "aos-vendor-stub:*"; a shipped stub file would carry
// "Public-build placeholder". "Private build" survives as the dead branch of a prop default; the browser check covers it.)
const textBanned = ['__dev/rom', 'devrom', 'C:/Users', 'C:\\\\Users', 'AppData', 'uimspeedrun', 'Public-build placeholder', 'research/', 'sourceMappingURL=index', '.dev-rom-path', 'DIAMOND_TEST_UI'];
for (const f of files.filter((x) => /\.(js|html|css|txt)$/.test(x))) {
  const t = fs.readFileSync(path.join(dist, f), 'latin1');
  for (const b of textBanned) if (t.includes(b)) problems.push(`${f}: contains ${JSON.stringify(b)}`);
}
for (const f of ['CREDITS.txt', '.nojekyll', 'favicon.svg', 'index.html']) if (!files.includes(f)) problems.push(`missing ${f}`);
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
if (!html.includes('<title>DiamondSoul Randomizer</title>')) problems.push('index.html title');
if (/(src|href)="\//.test(html)) problems.push('index.html has an absolute asset path');

// 3. no Konami graphics bytes: 32-byte windows of the clean ROM inside the Shanoa blob ranges, and of the sprite
// sheets the palette mod edits (their streams and the decompressed sheets), must not appear in any shipped file, raw
// or base64-encoded
const s2 = JSON.parse(fs.readFileSync(path.join(root, 'vendor/qol/shanoa-s2.json'), 'utf8'));
const W = 32;
const needles = new Set();
// The sheets get their own set: JonataGuitar's unmodified Symphony v1.0 .bps re-compresses 49 of the same sheets
// (docs/PALETTES.md), so windows of them in that one file are reported as a note, not a problem.
const sheetNeedles = new Set();
const addWindows = (buf, from, to, step, set = needles) => {
  for (let i = from; i + W <= to; i += step) {
    const w = buf.subarray(i, i + W);
    if (new Set(w).size >= 6) set.add(w.toString('hex'));
  }
};
for (const [a, b64] of s2.blobs) {
  const off = parseInt(a, 16) - 0x08000000;
  addWindows(rom, off, off + Buffer.from(b64, 'base64').length, 8);
}
function lz77(buf, off) {
  const size = buf.readUIntLE(off + 1, 3);
  const data = Buffer.alloc(size);
  let p = off + 4;
  let o = 0;
  while (o < size) {
    const f = buf[p++];
    for (let b = 7; b >= 0 && o < size; b--) {
      if (!(f & (1 << b))) data[o++] = buf[p++];
      else {
        const hi = buf[p++];
        const lo = buf[p++];
        for (let k = 0; k < (hi >> 4) + 3 && o < size; k++, o++) data[o] = data[o - (((hi & 15) << 8) | lo) - 1];
      }
    }
  }
  return data;
}
const sheets = JSON.parse(fs.readFileSync(path.join(root, 'vendor/palettes/symphony-of-the-colors-alt.sheets.json'), 'utf8')).sheets;
for (const sh of sheets) {
  const off = parseInt(sh.address, 16) - 0x08000000;
  addWindows(rom, off, off + sh.room, 4, sheetNeedles);
  const d = lz77(rom, off);
  addWindows(d, 0, d.length, 4, sheetNeedles);
}
let hits = 0;
const hitFiles = new Set();
let symphonyHits = 0;
const scanBytes = (f, buf) => {
  const hex = buf.toString('hex');
  const symphony = path.basename(f).startsWith('symphony-of-the-colors-v1.0-');
  for (let i = 0; i + 2 * W <= hex.length; i += 2) {
    const w = hex.slice(i, i + 2 * W);
    if (needles.has(w) || (!symphony && sheetNeedles.has(w))) { hits++; hitFiles.add(f); }
    else if (symphony && sheetNeedles.has(w)) symphonyHits++;
  }
};
for (const f of files) {
  const buf = fs.readFileSync(path.join(dist, f));
  scanBytes(f, buf);
  const t = buf.toString('latin1');
  for (const m of t.matchAll(/[A-Za-z0-9+/]{44,}={0,2}/g)) {
    // base64 at any of the 4 alignments
    for (let k = 0; k < 4; k++) scanBytes(f, Buffer.from(m[0].slice(k), 'base64'));
  }
}
console.log(`Konami graphics windows checked: ${needles.size + sheetNeedles.size}; found in the build: ${hits}${hits ? ' in ' + [...hitFiles].join(', ') : ''}`);
if (symphonyHits) console.log(`note: ${symphonyHits} windows of the sprite sheets are in JonataGuitar's unmodified Symphony v1.0 .bps (its re-compressed sheets; docs/PALETTES.md)`);
if (hits) problems.push(`${hits} windows of the ROM's Shanoa graphics or sprite sheets ship in ${[...hitFiles].join(', ')}`);

console.log(problems.length ? `PROBLEMS:\n  ${problems.join('\n  ')}` : 'scan clean');
process.exit(problems.length ? 1 : 0);
