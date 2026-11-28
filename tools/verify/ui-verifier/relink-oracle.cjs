// Throwaway: original Fuse page (engine 'ui') with relink tars uploaded in the given order.
// usage: node relink-oracle.cjs <rom> <seed> <fusePreset> <tar>...
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const fh = require(path.join(ROOT, 'tools/re/fuse-headless.js'));
(async () => {
  const [romPath, seedS, fp, ...tars] = process.argv.slice(2);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const userPatches = tars.map((t) => ({ name: path.basename(t), data: new Uint8Array(fs.readFileSync(t)) }));
  const F = await fh.generate({ rom, preset: fp, seed: seedS, engine: 'ui', userPatches });
  console.log(JSON.stringify({ sha1: crypto.createHash('sha1').update(F.rom).digest('hex'), filename: F.filename }));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
