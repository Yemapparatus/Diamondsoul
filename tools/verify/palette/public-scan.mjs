// Skeptic check: does a build directory contain any part of JonataGuitar's palette patch?
// Usage: node tools/verify/palette/public-scan.mjs <build dir> [<patch file>]
// Searches every file (raw bytes, base64 of every 3-aligned window, hex) for 24-byte windows of the patch body,
// the whole-file SHA-256, the BPS1 magic and the stub marker. Prints a summary; exit 1 when patch bytes are found.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = process.argv[2];
const patchFile = process.argv[3] ?? path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../../vendor/palettes/symphony-of-the-colors-v1.0.bps');
const patch = fs.readFileSync(patchFile);
const sha = crypto.createHash('sha256').update(patch).digest('hex');

function walk(d) {
  const out = [];
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

// Probe windows: every 997 bytes of the patch, 24 bytes long (skip the first 4 = magic).
const W = 24;
const probes = [];
for (let i = 4; i + W <= patch.length; i += 997) probes.push(patch.subarray(i, i + W));
// base64 probes: for 3 alignments, base64 of a 48-byte window starting at offset with (offset % 3 == k), trimmed
const b64probes = [];
for (let i = 6; i + 48 <= patch.length; i += 1999) {
  for (let k = 0; k < 3; k++) {
    const s = patch.subarray(i + k, i + k + 48).toString('base64');
    b64probes.push(s.slice(4, 4 + 40));
  }
}
const hexProbes = probes.slice(0, 60).map((b) => b.toString('hex'));

let found = 0;
const files = walk(dir);
const report = [];
for (const f of files) {
  const buf = fs.readFileSync(f);
  const txt = buf.toString('latin1');
  const fsha = crypto.createHash('sha256').update(buf).digest('hex');
  const hits = { sha: fsha === sha || txt.includes(sha) ? 1 : 0, raw: 0, b64: 0, hex: 0, magic: 0, stub: 0 };
  for (const p of probes) if (buf.indexOf(p) >= 0) hits.raw++;
  for (const p of b64probes) if (txt.includes(p)) hits.b64++;
  for (const p of hexProbes) if (txt.toLowerCase().includes(p)) hits.hex++;
  if (buf.indexOf(Buffer.from('BPS1')) >= 0) hits.magic++;
  if (txt.includes('aos-vendor-stub:palette')) hits.stub++;
  // also: data URL of stub/base64 of stub marker
  if (txt.includes(Buffer.from('aos-vendor-stub:palette').toString('base64').slice(0, 28))) hits.stub++;
  if (hits.raw + hits.b64 + hits.hex > 0 || hits.sha) found++;
  if (Object.values(hits).some((v) => v > 0)) report.push({ file: path.relative(dir, f), size: buf.length, ...hits });
}
console.log(JSON.stringify({ dir, files: files.length, patchSha256: sha, probes: probes.length, b64probes: b64probes.length, filesWithPatchBytes: found, report }, null, 1));
process.exit(found ? 1 : 0);
