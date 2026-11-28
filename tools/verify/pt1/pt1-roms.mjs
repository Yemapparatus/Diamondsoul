#!/usr/bin/env node
// tools/verify/pt1/pt1-roms.mjs - the verifier's own test-ROM builds (through the project's TypeScript code, with the
// DEBUG boss gym), into a scratch directory under scratchpad/pt1-verify-emu only.
//   node tools/verify/pt1/pt1-roms.mjs --out <dir> --set balore|julius
import path from 'node:path';
import { buildRoms, parseArgs } from '../../emu/scripts/juliusTwin-lib.mjs';
import { scratchDir } from './pt1-lib.mjs';

const SETS = {
  balore: [
    { name: 'bl-lone', base: 'vanilla', mods: {} },
    { name: 'bl-stacked', base: 'vanilla', mods: { doubleBaloreTogether: {} } },
    { name: 'bl-stacked-is-8080', base: 'IronSoul', seed: 8080, mods: { doubleBaloreTogether: {} } },
    { name: 'bl-lone-is-8080', base: 'IronSoul', seed: 8080, mods: {} },
  ],
  julius: [
    { name: 'jt-new-vanilla', base: 'vanilla', mods: { juliusTwin: {} } },
    { name: 'jt-new-cs-555', base: 'CopperSoul2026', seed: 555, mods: { juliusTwin: {} } },
  ],
};

const args = parseArgs(process.argv.slice(2));
const out = scratchDir(args.out);
const builds = SETS[args.set];
if (!builds) throw new Error(`unknown set ${args.set}`);
const r = await buildRoms({ rom: args.rom ?? process.env.AOS_ROM, out, builds: args.only ? builds.filter((b) => String(args.only).split(',').includes(b.name)) : builds });
for (const m of r) console.log(JSON.stringify({ name: m.name, crc32: m.crc32, spoiler: m.spoiler.filter((l) => /Balore|Julius|twin/i.test(l)).map((l) => l.slice(0, 300)), warnings: m.warnings, balore: m.targets.find((t) => t.id === 'balore'), julius: m.targets.find((t) => t.id === 'julius') }));
console.log(path.resolve(out));
