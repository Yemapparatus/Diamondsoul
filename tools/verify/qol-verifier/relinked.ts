// QoL engine vs original on REAL relinked Fuse outputs (SDK sample tars), i.e. the inputs a user gets when running
// the original Fuse with relink objects and then the original QoL page on its output.
import fs from 'node:fs';
import path from 'node:path';
import { applyCombinedPreset } from '../../../src/core';
import { createFuseEngine } from '../../../src/engines/fuse/index';
import { relink } from '../../../src/engines/fuse/relink/index';
import { compare, counters, S, all, sfc32, randomSettings, sha1, FLAG_KEYS, QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS, SHANOA_STATS } from './common';

const ROOT = path.resolve(__dirname, '..', '..', '..');
async function main() {
  const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
  const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
  const fuse = await createFuseEngine({ bundleText, relink });
  const sets = [
    ['sound_filter_hit.tar', 'sound_hook_t2.tar'],
    ['sound_play_rotate.tar'],
    ['sound_filter_hit.tar', 'sound_grunt_heal.tar', 'sound_hook_t1.tar', 'sound_hook_t2.tar'],
  ];
  const r = sfc32(0x7e1);
  let total = 0, fails = 0;
  for (const [i, names] of sets.entries()) {
    const objects = names.map((n) => ({ name: n, bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk', n))) }));
    const s = applyCombinedPreset(i === 2 ? 'fuse:AreaExpert' : 'fuse:AreaSpicy');
    s.fuse.seed = 99 + i;
    let F: Uint8Array;
    try { F = (await fuse.generate({ rom, settings: s.fuse, patches: { mode: 'relink', objects } })).rom; } catch (e: any) { console.log('fuse failed', e.message); continue; }
    console.log(`relinked set ${i}: len=0x${F.length.toString(16)} rom[0]=${F[0]} sha1=${sha1(F).slice(0, 12)}`);
    const ev = S({ muteBGM: true, character: 'shanoa', startingStats: { ...SHANOA_STATS }, minaHeal: 2, hammerShop: 2 });
    for (const k of FLAG_KEYS) (ev as any)[k] = true;
    ev.equipmentBans = { weapons: all(QOL_WEAPONS), armor: all(QOL_ARMOR) };
    ev.soulBans = { red: all(QOL_RED_SOULS), blue: all(QOL_BLUE_SOULS), yellow: all(QOL_YELLOW_SOULS) };
    const cases = [S(), ev, S({ enableWeaponBox: true }), S({ enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [2], armor: [] } })];
    for (let k = 0; k < 15; k++) cases.push(randomSettings(r));
    for (const c of cases) { total++; const d = compare(F, c); if (d) { fails++; console.log(`FAIL set ${i}: ${d}`); } }
  }
  console.log(`DONE relinked total=${total} fails=${fails} bothThrew=${counters.bothThrew}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
