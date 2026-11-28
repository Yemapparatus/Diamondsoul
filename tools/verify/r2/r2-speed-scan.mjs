#!/usr/bin/env node
// tools/verify/r2/r2-speed-scan.mjs - which seeds roll a speed class for the four shared boss types (Creaking Skull,
// Manticore, Great Armor, Big Golem) under the combined preset "DiamondSoul": the DiamondSoul layer alone on the clean
// ROM (fast; the roll uses the seed's own streams) - pick seeds for the emulator, then confirm on the full build.
//
//   node tools/verify/r2/r2-speed-scan.mjs --from N --count K
import fs from 'node:fs';
import { loadProject } from './r2-lib.mjs';

const argv = process.argv.slice(2);
const from = Number(argv[argv.indexOf('--from') + 1] ?? 1);
const count = Number(argv[argv.indexOf('--count') + 1] ?? 20);
const clean = new Uint8Array(fs.readFileSync(process.env.AOS_ROM));
const p = await loadProject();
try {
  const core = await p.load('/src/core/index.ts');
  const diamond = await p.load('/src/engines/diamond/index.ts');
  const cfg = 0x087b0000 + parseInt(diamond.DS_TEMPLATES.enemySpeed.symbols.spd_config, 16) - 0x08000000;
  const ds = core.setDiamondModEnabled(core.applyCombinedPreset('DiamondSoul').diamond, 'kaizoGraham', false);
  for (let seed = from; seed < from + count; seed++) {
    const r = diamond.applyDiamond(clean, ds, { seed, cleanRom: clean });
    const c = (id) => r.rom[cfg + 0x18 + id];
    console.log(JSON.stringify({ seed, creakingSkull: c(0x21).toString(16), manticore: c(0x36).toString(16), greatArmor: c(0x3c).toString(16), bigGolem: c(0x45).toString(16) }));
  }
} finally {
  await p.close();
}
