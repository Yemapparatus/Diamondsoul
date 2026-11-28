// Throwaway: compose the ORIGINAL tools by hand on a resized ROM (truncated / extended) in both orders.
// usage: node compose-size.cjs <rom> <newSize> <seed> <fusePreset> <qolPreset>
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const fh = require(path.join(ROOT, 'tools/re/fuse-headless.js'));
const qh = require(path.join(ROOT, 'tools/re/qol-headless.js'));
(async () => {
  const [romPath, sizeS, seedS, fp, qp] = process.argv.slice(2);
  const raw = new Uint8Array(fs.readFileSync(romPath));
  const size = Number(sizeS);
  const rom = new Uint8Array(size); rom.set(raw.subarray(0, Math.min(size, raw.length)));
  const sha = (b) => crypto.createHash('sha1').update(b).digest('hex');
  // Fuse first
  const F = await fh.generate({ rom, preset: fp, seed: seedS, engine: 'ui', checksumPolicy: 'warn' });
  const A = qh.patch(F.rom, { preset: qp });
  // QoL first
  const Q = qh.patch(rom, { preset: qp });
  const B = await fh.generate({ rom: Q, preset: fp, seed: seedS, engine: 'ui', checksumPolicy: 'warn' });
  console.log(JSON.stringify({ size, F: sha(F.rom), A: sha(A), Alen: A.length, Q: Q.length, B: sha(B.rom), Blen: B.rom.length, Fname: F.filename, Bname: B.filename }));
  try { qh.closeEnv(); } catch (_) {}
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
