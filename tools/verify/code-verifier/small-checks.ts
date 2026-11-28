// Throwaway: sha256 fallback, the two Fuse checksum implementations, and the two clampQolStat helpers.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { sha256Hex } from '../../../src/engines/fuse/sha256';
import { FUSE_BUNDLE_SHA256 } from '../../../src/engines/fuse/bundle';
import { fuseChecksum } from '../../../src/core/rom';
import { fuseChecksumOf } from '../../../src/engines/fuse/checksum';
import { clampQolStat as coreClamp } from '../../../src/core/qol/settings';
import { clampQolStat as engineClamp } from '../../../src/engines/qol/settings';
let x = 99;
const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
let bad = 0;
for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000, 65537]) {
  const b = Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256));
  if (sha256Hex(b) !== crypto.createHash('sha256').update(b).digest('hex')) { bad++; console.log('sha256 mismatch at', n); }
}
const bundle = fs.readFileSync('vendor/fuse/aosrando-opt-bundle.js');
console.log('sha256 fallback on bundle:', sha256Hex(new Uint8Array(bundle)) === FUSE_BUNDLE_SHA256, 'random mismatches:', bad); // the pinned 20260913 sha
let ck = 0;
for (const n of [0, 1, 100, 0x7fffff, 0x800000, 0x800001, 0x1000000]) {
  const b = Uint8Array.from({ length: n }, (_, i) => (i * 2654435761) >>> 24);
  if (fuseChecksum(b) !== fuseChecksumOf(b)) { ck++; console.log('checksum mismatch at size', n); }
}
console.log('checksum implementations differ on', ck, 'sizes');
for (const [k, v] of [['hp', NaN], ['hp', 2.7], ['str', 12000.5], ['con', 70000], ['mp', -3], ['lck', '12abc' as unknown as number]] as const) {
  console.log('clamp', k, v, 'core =', coreClamp(k, v), 'engine =', engineClamp(k, v as number));
}
process.exit(0);
