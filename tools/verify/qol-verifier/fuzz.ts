// Random full-settings differential fuzz on the real ROM. Usage: vite-node fuzz.ts -- <n> <seed>
import fs from 'node:fs';
import { compare, randomSettings, sfc32 } from './common';

const ROM = process.env.AOS_ROM!;
const n = Number(process.argv[2] || 2000);
const seed = Number(process.argv[3] || 0xa11ce);
const rom = new Uint8Array(fs.readFileSync(ROM));
const r = sfc32(seed);
let fails = 0;
const t0 = Date.now();
const stats = { shanoa: 0, dopp: 0, allW: 0, autoEq: 0, wbox: 0, rawOut: 0 };
for (let i = 0; i < n; i++) {
  const s = randomSettings(r);
  if (s.character === 'shanoa') stats.shanoa++;
  if (s.enableDoppelganger) stats.dopp++;
  if (s.enableAutoEquipItems) stats.autoEq++;
  if (s.enableWeaponBox) stats.wbox++;
  if (new Set(s.equipmentBans.weapons).size === 59 && s.enableAutoEquipItems) stats.allW++;
  const st = s.startingStats;
  if (st.hp === 0 || st.mp === 0 || st.str > 9999 || st.int > 9999 || st.hp > 30000 || st.mp > 30000 || st.con > 30000 || st.lck > 30000) stats.rawOut++;
  const d = compare(rom, s);
  if (d) {
    fails++;
    if (fails <= 5) console.log(`FAIL #${i}: ${d}\n  ${JSON.stringify(s)}`);
  }
  if ((i + 1) % 250 === 0) console.log(`${i + 1}/${n} fails=${fails} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
console.log(`DONE n=${n} seed=${seed} fails=${fails} coverage=${JSON.stringify(stats)} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
