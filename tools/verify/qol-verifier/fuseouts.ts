// QoL on Fuse outputs: 5 Fuse presets x 3 seeds generated in memory with the ORIGINAL Fuse bundle
// (tools/re/fuse-headless.js, engine 'direct'); on each, both QoL presets + extremes + N random settings.
// Usage: vite-node fuseouts.ts -- [perOutput]
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type { QolSettings } from '../../../src/engines/types';
import { compare, counters, S, all, sfc32, randomSettings, sha1, FLAG_KEYS, QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS, SHANOA_STATS } from './common';

const require = createRequire(import.meta.url);
const fh = require('../../re/fuse-headless.js');
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const per = Number(process.argv[2] || 30);
const PRESETS = ['SpicyNormal', 'AreaExpert', 'DoorAllBosses', 'SGLive2022', 'SGLive2024_Dracula'];
const SEEDS = [7, -424242, 2026];

function ids(t: typeof QOL_WEAPONS, names: string[]) { return names.map((n) => t.find((e) => e.name === n)!.id); }
function copperSoul(): QolSettings {
  return S({
    enableSuspendsWithoutSaving: true, enableAutoEquipItems: true, enableBossKillGearReset: true, enableSaveHealOncePerArea: true,
    enableAutoConsumeDuplicates: true, enableIngameTracker: true, enableAllBosses: true, enableDisableEquipping: true, minaHeal: 1, hammerShop: 1,
    soulBans: { red: ids(QOL_RED_SOULS, ['Dryad', 'Kyoma Demon']), blue: ids(QOL_BLUE_SOULS, ['Alura Une', 'Curly', 'Devil', 'Final Guard', 'Manticore', 'Persephone']), yellow: ids(QOL_YELLOW_SOULS, ['Giant Worm', 'Succubus']) },
  });
}
function ironSoul(): QolSettings {
  const s = copperSoul();
  s.minaHeal = 2; s.hammerShop = 2;
  s.soulBans.red = ids(QOL_RED_SOULS, ['Dryad', 'Kyoma Demon', 'Nightmare', 'Slime']);
  s.equipmentBans.weapons = ids(QOL_WEAPONS, ['Ascalon', 'Balmung', 'Claimh Solais', "Death's Sickle", 'Excalibur', 'Final Sword', 'Positron Rifle']);
  return s;
}
function everything(): QolSettings {
  const s = S({ muteBGM: true, character: 'shanoa', startingStats: { ...SHANOA_STATS }, minaHeal: 2, hammerShop: 2 });
  for (const k of FLAG_KEYS) (s as any)[k] = true;
  s.equipmentBans = { weapons: all(QOL_WEAPONS), armor: all(QOL_ARMOR) };
  s.soulBans = { red: all(QOL_RED_SOULS), blue: all(QOL_BLUE_SOULS), yellow: all(QOL_YELLOW_SOULS) };
  return s;
}

async function main() {
  const r = sfc32(0xf05e);
  let fails = 0, total = 0;
  for (const preset of PRESETS) for (const seed of SEEDS) {
    const t0 = Date.now();
    let F: Uint8Array;
    try { F = (await fh.generate({ rom, preset, query: '', seed, engine: 'direct' })).rom; }
    catch (e: any) { console.log(`fuse ${preset}/${seed} failed in Fuse: ${e.message}`); continue; }
    const cases: Array<[string, QolSettings]> = [['CopperSoul', copperSoul()], ['IronSoul', ironSoul()], ['everything', everything()], ['defaults', S()]];
    for (let i = 0; i < per; i++) cases.push([`random#${i}`, randomSettings(r)]);
    // rom[0]-style weapon box (no table) on this output, and all weapons banned
    cases.push(['wbox no table', S({ enableWeaponBox: true })]);
    cases.push(['wbox all weapons', S({ enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: all(QOL_WEAPONS), armor: [] } })]);
    for (const [id, s] of cases) {
      total++;
      const d = compare(F, s);
      if (d) { fails++; console.log(`FAIL ${preset}/${seed} ${id}: ${d}`); }
    }
    console.log(`${preset}/${seed} F=${sha1(F).slice(0, 12)} len=${F.length} cases=${cases.length} ${((Date.now() - t0) / 1000).toFixed(0)}s fails=${fails}`);
  }
  console.log(`DONE fuseouts total=${total} fails=${fails} bothThrew=${counters.bothThrew}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
