#!/usr/bin/env node
// tools/emu/scripts/doubleBalore-roms.mjs - builds DiamondSoul TEST BUILD ROMs (DEBUG boss gym on) for the
// "Double Balore (second round)" smoke test, through the project's own TypeScript code (juliusTwin-lib.mjs buildRoms).
//
//   node tools/emu/scripts/doubleBalore-roms.mjs --out <dir> [--rom <clean ROM>] --build <base>[:<config>[:<seed>]] ...
//
//   base    vanilla (clean ROM + DiamondSoul) or a combined preset id (CopperSoul2026, fuse:Area, ...)
//   config  modifiers joined by "+" (default "std"): std (defaults), p<N> (second Balore HP %), windy | bouncy (the
//           Balore challenge on with that arena effect), qolfirst (patch order qol-then-fuse), noqol (QoL off)
//   e.g. vanilla, vanilla:p100, vanilla:windy, CopperSoul2026:std:424242, CopperSoul2026:qolfirst:777
// Each build writes <dir>/db-<base>-<config>[-<seed>].gba and a .json sidecar. The output directory must be outside
// the project (the scratchpad).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoms, parseArgs } from './juliusTwin-lib.mjs';

export function parseBuild(spec) {
  let fields = spec.split(':');
  if (fields[0] === 'fuse') fields = [`fuse:${fields[1]}`, ...fields.slice(2)];
  const [base, config = 'std', seed] = fields;
  const params = {};
  const mods = { doubleBalore: params };
  const b = { base, seed: seed ? Number(seed) : undefined };
  for (const c of config.split('+')) {
    if (c === 'std') continue;
    if (/^p\d+$/.test(c)) params.hpPercent = Number(c.slice(1));
    else if (c === 'windy' || c === 'bouncy') mods.balore = { roomEffect: c };
    else if (c === 'qolfirst') b.order = 'qol-then-fuse';
    else if (c === 'noqol') b.qol = false;
    else throw new Error(`unknown config ${c} in ${spec}`);
  }
  return { ...b, name: `db-${base.replace(/[^\w-]+/g, '_')}-${config}${seed ? `-${seed}` : ''}`, mods };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const builds = [].concat(args.build ?? []);
  if (!args.out || !builds.length) {
    console.error('usage: doubleBalore-roms.mjs --out <dir> --build <base>[:<config>[:<seed>]] ...');
    process.exitCode = 1;
  } else {
    buildRoms({ rom: args.rom, out: args.out, builds: builds.map(parseBuild) }).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, crc32: m.crc32, balore: m.targets.find((t) => t.id === 'balore'), spoiler: m.spoiler.filter((l) => /Balore/.test(l)), warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
