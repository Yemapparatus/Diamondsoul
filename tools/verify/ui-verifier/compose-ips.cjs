// Throwaway: original Fuse (engine 'ui', real Patches view) + original QoL, composed by hand, with synthetic IPS files.
// usage: node compose-ips.cjs <rom> <seed> <fusePreset> <qolPreset|none> <variant>
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const fh = require(path.join(ROOT, 'tools/re/fuse-headless.js'));
const qh = require(path.join(ROOT, 'tools/re/qol-headless.js'));
const enc = (s) => [...Buffer.from(s, 'latin1')];
const rec = (off, bytes) => [(off >> 16) & 255, (off >> 8) & 255, off & 255, (bytes.length >> 8) & 255, bytes.length & 255, ...bytes];
const rle = (off, n, v) => [(off >> 16) & 255, (off >> 8) & 255, off & 255, 0, 0, (n >> 8) & 255, n & 255, v];
const ips = (...records) => new Uint8Array([...enc('PATCH'), ...records.flat(), ...enc('EOF')]);
const FILES = {
  'p1.ips': ips(rec(0x7f0000, enc('ABCD')), rle(0x7f0010, 16, 0xab)),
  'p2.ips': ips(rec(0x7f0002, [0x11, 0x22, 0x33])),
  'after.ips': ips(rec(0x7f0000, [0x5a])),
  'bad.ips': new Uint8Array(enc('NOT AN IPS FILE AT ALL 0123456789')),
};
module.exports = { FILES };
if (require.main === module) (async () => {
  const [romPath, seedS, fp, qp, variant] = process.argv.slice(2);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const sha = (b) => crypto.createHash('sha1').update(b).digest('hex');
  const patches = variant === 'bad'
    ? [{ name: 'bad.ips', data: FILES['bad.ips'], when: 'before' }]
    : [{ name: 'p1.ips', data: FILES['p1.ips'], when: 'before' }, { name: 'p2.ips', data: FILES['p2.ips'], when: 'before' }, { name: 'after.ips', data: FILES['after.ips'], when: 'after' }];
  const out = {};
  try {
    const F = await fh.generate({ rom, preset: fp, seed: seedS, engine: 'ui', userPatches: patches });
    out.F = sha(F.rom);
    if (qp !== 'none') out.A = sha(qh.patch(F.rom, { preset: qp }));
  } catch (e) { out.Ferr = String(e && e.message || e).slice(0, 300); }
  if (qp !== 'none') {
    try {
      const Q = qh.patch(rom, { preset: qp });
      const B = await fh.generate({ rom: Q, preset: fp, seed: seedS, engine: 'ui', userPatches: patches, checksumPolicy: 'warn' });
      out.B = sha(B.rom);
    } catch (e) { out.Berr = String(e && e.message || e).slice(0, 300); }
  }
  console.log(JSON.stringify(out));
  try { qh.closeEnv(); } catch (_) {}
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
