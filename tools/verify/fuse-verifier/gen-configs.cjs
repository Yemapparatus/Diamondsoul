// Throwaway verifier script: random Fuse option combinations (uniform per option) + targeted combos.
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const s = require(path.join(ROOT, 'docs/re/fuse-settings.json'));
const opts = s.options.filter((x) => !x.key.startsWith('ui:') && x.key !== 'seed');
const N = Number(process.argv[2] || 160);
const SEED = Number(process.argv[3] || 0xC0FFEE);
const out = process.argv[4];
let x = SEED | 0 || 1;
const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const EDGE = [0, -1, 1, -2147483648, 2147483647, 2147483646, -2147483647, 42, 1000000, -999, 65535, 65536, 0x7fff, -0x8000];
const seedOf = () => (rnd() < 0.4 ? pick(EDGE) : (Math.floor(rnd() * 4294967296) | 0));
const configs = [];
const full = () => Object.fromEntries(opts.map((o) => [o.key, pick(o.values).value]));
for (let i = 0; i < N; i++) configs.push({ id: `rand${i}`, seed: seedOf(), options: full() });
// targeted combos (rest of the options random too)
const targeted = [
  { area: 'DoorRandom', boss: 'Dead-endShuffle' },
  { area: 'DoorRandom', boss: 'Dead-endShuffle', logic: 'VeryRandomHardOnly' },
  { area: 'AreaRandom', boss: 'Dead-endShuffle', chaos: 'Double' },
  { area: 'AreaRandomLite', boss: 'Dead-endShuffle', chaos: 'Spiral' },
  { logic: 'VeryRandomHardOnly', nodupes: 'true' },
  { logic: 'VeryRandomHard', nodupes: 'true' },
  { logic: 'ForwardFeedHard', nodupes: 'true' },
  { logic: 'AreaTechTiers2Expert', nodupes: 'true', itempool: 'AllSouls' },
  { enemy: 'RandomNoLimit', enemypartial: 'HalfAreas', weaponstat: 'Random' },
  { enemy: 'RandomPMaxM5', enemypartial: 'HalfRooms', weaponstat: 'RandomExcludeStarter' },
  { enemy: 'RandomPM20', enemypartial: 'HalfRooms', weaponstat: 'Random', enemystat: 'RandomElementOnly' },
  { palette: 'Harsh', music: 'RandomHV', obfPickups: 'true' },
  { palette: 'Mode1.5', music: 'RandomExpanded', obfPickups: 'true', hidePickups: 'true' },
  { palette: 'Mode2', music: 'RandomSafe', obfPickups: 'true', soulGuaren: 'true' },
  { itempool: 'NoSouls', grahm: 'SoulBossObjectives', shopSouls: 'OnlySouls' },
  { itempool: 'AllSouls', reqallsouls: 'true', dropOnce: 'true' },
];
targeted.forEach((t, i) => {
  configs.push({ id: `tgt${i}`, seed: seedOf(), options: { ...full(), ...t } });
});
// all-default with edge seeds and partial key sets (missing keys = default)
configs.push({ id: 'empty-min', seed: -2147483648, options: {} });
configs.push({ id: 'empty-max', seed: 2147483647, options: {} });
const partial = full(); for (const k of Object.keys(partial)) if (rnd() < 0.6) delete partial[k];
configs.push({ id: 'partial', seed: seedOf(), options: partial });
fs.writeFileSync(out, JSON.stringify(configs, null, 1));
console.log(`wrote ${configs.length} configs to ${out}`);
