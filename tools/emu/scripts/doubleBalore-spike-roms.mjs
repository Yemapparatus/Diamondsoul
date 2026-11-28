#!/usr/bin/env node
// tools/emu/scripts/doubleBalore-spike-roms.mjs - test ROMs of the Double Balore feasibility spike (research only;
// docs/re/diamond/double-balore.md), built through the project's own TypeScript code (juliusTwin-lib.mjs buildRoms):
//   dbs-nogate  clean ROM + DiamondSoul TEST BUILD with the boss gym only (vanilla rewards per kill)
//   dbs-gate    the same + doubleHeadhunter (gate on), whose Create_BossOrb / SpawnSoulForBoss gate is then
//               retargeted to Balore in the scratch ROM (doubleBalore-spike-lib.mjs retargetGateToBalore)
//
//   node tools/emu/scripts/doubleBalore-spike-roms.mjs --out <dir outside the project> [--rom <clean ROM>]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoms, parseArgs } from './juliusTwin-lib.mjs';
import { retargetGateToBalore } from './doubleBalore-spike-lib.mjs';

export async function buildSpikeRoms({ rom, out }) {
  const metas = await buildRoms({
    rom,
    out,
    builds: [
      { name: 'dbs-nogate', base: 'vanilla', mods: {} },
      { name: 'dbs-gate', base: 'vanilla', mods: { doubleHeadhunter: {} } },
    ],
  });
  const gate = metas.find((m) => m.name === 'dbs-gate');
  gate.gatePatch = retargetGateToBalore(gate.file);
  return metas;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out) {
    console.error('usage: doubleBalore-spike-roms.mjs --out <dir> [--rom <clean ROM>]');
    process.exitCode = 1;
  } else {
    buildSpikeRoms({ rom: args.rom, out: args.out }).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, balore: m.targets.find((t) => t.id === 'balore'), gatePatch: m.gatePatch, warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
