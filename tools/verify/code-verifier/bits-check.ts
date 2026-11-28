// Throwaway: engine vs core ban bitfields on random settings.
import { equipmentBanBits, soulBanBits } from '../../../src/engines/qol/settings';
import { equipmentBanBytes, soulBanBytes, defaultQolSettings } from '../../../src/core/qol/settings';
let x = 5; const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
const ids = (n: number) => Array.from({ length: Math.floor(rnd() * 8) }, () => Math.floor(rnd() * n) - 2);
let diff = 0;
for (let i = 0; i < 5000; i++) {
  const s = defaultQolSettings();
  s.equipmentBans = { weapons: ids(70), armor: ids(60) };
  s.soulBans = { red: ids(70), blue: ids(40), yellow: ids(50) };
  const a = Buffer.from(equipmentBanBits(s)).toString('hex'), b = Buffer.from(equipmentBanBytes(s)).toString('hex');
  const c = Buffer.from(soulBanBits(s)).toString('hex'), d = Buffer.from(soulBanBytes(s)).toString('hex');
  if (a !== b || c !== d) { diff++; if (diff < 3) console.log(JSON.stringify(s.equipmentBans), JSON.stringify(s.soulBans), a, b, c, d); }
}
console.log('bitfield differences:', diff);
process.exit(0);
