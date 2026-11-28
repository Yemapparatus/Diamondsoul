// Targeted extremes vs the original. Usage: vite-node targeted.ts -- [group]
import fs from 'node:fs';
import type { QolSettings } from '../../../src/engines/types';
import {
  compare, counters, S, all, FLAG_KEYS, QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS, SOMA_STATS, SHANOA_STATS, sfc32, randomSettings,
} from './common';

const ROM = process.env.AOS_ROM!;
const rom = new Uint8Array(fs.readFileSync(ROM));
const only = process.argv[2] || '';
let fails = 0, total = 0;
function run(group: string, id: string, r: Uint8Array, s: QolSettings, opts: { rawStats?: boolean } = {}) {
  if (only && only !== group) return;
  total++;
  const d = compare(r, s, opts);
  if (d) { fails++; console.log(`FAIL [${group}] ${id}: ${d}`); }
}
const allBans = () => ({ equipmentBans: { weapons: all(QOL_WEAPONS), armor: all(QOL_ARMOR) }, soulBans: { red: all(QOL_RED_SOULS), blue: all(QOL_BLUE_SOULS), yellow: all(QOL_YELLOW_SOULS) } });
const allFlags = (): Partial<QolSettings> => Object.fromEntries(FLAG_KEYS.map((k) => [k, true])) as Partial<QolSettings>;

// 1. every ban in every list at once, with combinations of the ban-related flags
for (const auto of [false, true]) for (const dopp of [false, true]) for (const wbox of [false, true]) for (const sh of [false, true]) {
  run('bans', `allbans auto=${auto} dopp=${dopp} wbox=${wbox} shanoa=${sh}`, rom, S({ ...allBans(), enableAutoEquipItems: auto, enableDoppelganger: dopp, enableWeaponBox: wbox, character: sh ? 'shanoa' : 'soma' }));
}
// all bans but one in each list (ban count 58 for weapons: the reroll variant at its edge)
{
  const w = all(QOL_WEAPONS); const a = all(QOL_ARMOR);
  for (const drop of [0, 29, 58]) run('bans', `all weapons but #${drop}`, rom, S({ enableAutoEquipItems: true, enableWeaponBox: true, equipmentBans: { weapons: w.filter((_, i) => i !== drop), armor: [] } }));
  run('bans', 'all armor only + wbox', rom, S({ enableAutoEquipItems: true, enableWeaponBox: true, equipmentBans: { weapons: [], armor: a } }));
  run('bans', 'all souls only', rom, S({ soulBans: allBans().soulBans }));
  run('bans', 'all red only + dopp', rom, S({ enableDoppelganger: true, soulBans: { red: all(QOL_RED_SOULS), blue: [], yellow: [] } }));
  run('bans', 'all blue only', rom, S({ soulBans: { red: [], blue: all(QOL_BLUE_SOULS), yellow: [] } }));
  run('bans', 'all yellow only', rom, S({ soulBans: { red: [], blue: [], yellow: all(QOL_YELLOW_SOULS) } }));
  // highest id only in each list (renamer scan bound = highest index + 1)
  const maxId = (t: typeof QOL_WEAPONS) => Math.max(...t.map((e) => e.id));
  run('bans', 'max ids only', rom, S({ enableAutoEquipItems: true, equipmentBans: { weapons: [maxId(QOL_WEAPONS)], armor: [maxId(QOL_ARMOR)] }, soulBans: { red: [maxId(QOL_RED_SOULS)], blue: [maxId(QOL_BLUE_SOULS)], yellow: [maxId(QOL_YELLOW_SOULS)] } }));
  const minId = (t: typeof QOL_WEAPONS) => Math.min(...t.map((e) => e.id));
  run('bans', 'min ids only', rom, S({ enableAutoEquipItems: true, equipmentBans: { weapons: [minId(QOL_WEAPONS)], armor: [minId(QOL_ARMOR)] }, soulBans: { red: [minId(QOL_RED_SOULS)], blue: [minId(QOL_BLUE_SOULS)], yellow: [minId(QOL_YELLOW_SOULS)] } }));
}

// 2. everything on, every Mina x Hammer, muteBGM and character variants, with and without all bans
for (const m of [0, 1, 2] as const) for (const h of [0, 1, 2] as const) for (const ch of ['soma', 'shanoa'] as const) for (const bans of [false, true]) for (const mute of [false, true]) {
  const s = S({ ...allFlags(), minaHeal: m, hammerShop: h, character: ch, muteBGM: mute, startingStats: ch === 'shanoa' ? { ...SHANOA_STATS } : { ...SOMA_STATS }, ...(bans ? allBans() : {}) });
  run('all', `all flags m=${m} h=${h} ch=${ch} bans=${bans} mute=${mute}`, rom, s);
}

// 3. empty / defaults
run('empty', 'defaults', rom, S());
run('empty', 'shanoa only, Soma stats (share-link ch=1)', rom, S({ character: 'shanoa' }));

// 4. stats: u16 extremes and clamp edges (raw, as a share link `st` carries them)
const keys = ['hp', 'mp', 'str', 'con', 'int', 'lck'] as const;
for (const k of keys) for (const v of [0, 1, 255, 256, 9999, 10000, 30000, 30001, 32767, 32768, 65534, 65535]) {
  run('stats', `${k}=${v}`, rom, S({ startingStats: { ...SOMA_STATS, [k]: v } }));
}
for (const v of [0, 65535, 32768, 0x00ff, 0xff00]) run('stats', `all=${v}`, rom, S({ startingStats: { hp: v, mp: v, str: v, con: v, int: v, lck: v } }));
run('stats', 'vanilla with shanoa', rom, S({ character: 'shanoa', startingStats: { ...SOMA_STATS } }));
run('stats', 'shanoa stats soma', rom, S({ startingStats: { ...SHANOA_STATS } }));
// UI path: the reducer clamps typed values; our engine gets the core clamp
run('stats', 'reducer path in-range', rom, S({ startingStats: { hp: 1, mp: 1, str: 9999, con: 30000, int: 0, lck: 30000 } }), { rawStats: false });

// 5. Mina x Hammer x every other single option
const singles: Array<[string, Partial<QolSettings>]> = [
  ['none', {}], ['mute', { muteBGM: true }], ['shanoa', { character: 'shanoa', startingStats: { ...SHANOA_STATS } }],
  ['stats', { startingStats: { hp: 999, mp: 999, str: 99, con: 99, int: 99, lck: 99 } }],
  ['soulban', { soulBans: { red: [1], blue: [24], yellow: [35] } }],
  ['eqban', { enableAutoEquipItems: true, equipmentBans: { weapons: [0], armor: [44] } }],
  ...FLAG_KEYS.map((k) => [k, { [k]: true }] as [string, Partial<QolSettings>]),
];
for (const m of [0, 1, 2] as const) for (const h of [0, 1, 2] as const) for (const [id, p] of singles) run('minahammer', `m=${m} h=${h} + ${id}`, rom, S({ ...p, minaHeal: m, hammerShop: h }));

// 6. ROM byte 0 x Weapon Box variants
for (const b0 of [0, 1, 46, 58, 59, 60, 0x80, 0xfe, 0xff]) {
  const r0 = rom.slice(); r0[0] = b0;
  const variants: Array<[string, Partial<QolSettings>]> = [
    ['wbox', { enableWeaponBox: true }],
    ['wbox+auto no bans', { enableWeaponBox: true, enableAutoEquipItems: true }],
    ['wbox+bans no auto', { enableWeaponBox: true, equipmentBans: { weapons: all(QOL_WEAPONS), armor: [] } }],
    ['wbox+auto armor only', { enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [], armor: [1] } }],
    ['wbox+auto 1 weapon', { enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [1], armor: [] } }],
    ['wbox+everything', { ...allFlags(), ...allBans(), character: 'shanoa', muteBGM: true, minaHeal: 2, hammerShop: 2 }],
  ];
  for (const [id, p] of variants) run('rom0', `rom[0]=${b0} ${id}`, r0, S(p));
}

// 7. input sizes
{
  const sizes = [0, 1, 0x100000, 0xf3000, 0xf3500, 0x200000, 0x266798, 0x266799, 0x400000, 0x507888, 0x50788a, 0x7ac000, 0x7ac001, 0x7ac003, 0x7ac040, 0x7ffffe, 0x800001, 0x1000000, 0x2000000];
  const variants: Array<[string, Partial<QolSettings>]> = [
    ['defaults', {}],
    ['everything', { ...allFlags(), ...allBans(), character: 'shanoa', muteBGM: true, minaHeal: 2, hammerShop: 2, startingStats: { hp: 1, mp: 2, str: 3, con: 4, int: 5, lck: 6 } }],
    ['wbox+auto+1 weapon', { enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [3], armor: [] } }],
    ['wbox+auto+all weapons', { enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: all(QOL_WEAPONS), armor: [] } }],
    ['dopp', { enableDoppelganger: true }],
    ['soul bans', { soulBans: { red: [5], blue: [], yellow: [] } }],
  ];
  for (const n of sizes) {
    let r: Uint8Array;
    if (n <= rom.length) r = rom.slice(0, n);
    else { r = new Uint8Array(n); r.set(rom); for (let i = rom.length; i < n; i++) r[i] = (i * 7) & 255; }
    for (const [id, p] of variants) run('sizes', `size=0x${n.toString(16)} ${id}`, r, S(p));
  }
}

// 8. random settings on a 32 MiB and a 4 MiB input
{
  const big = new Uint8Array(0x2000000); big.set(rom); big.fill(0xff, rom.length);
  const small = rom.slice(0, 0x400000);
  const r = sfc32(0x5151);
  for (let i = 0; i < 40; i++) { run('sizes2', `32MiB random #${i}`, big, randomSettings(r)); run('sizes2', `4MiB random #${i}`, small, randomSettings(r)); }
}

console.log(`DONE targeted group=${only || "all"} total=${total} fails=${fails} bothThrew=${counters.bothThrew} last=${counters.lastThrow}`);
