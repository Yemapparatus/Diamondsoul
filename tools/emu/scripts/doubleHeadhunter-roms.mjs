#!/usr/bin/env node
// tools/emu/scripts/doubleHeadhunter-roms.mjs - builds DiamondSoul TEST BUILD ROMs (DEBUG boss gym on) for the
// "Double Headhunter" smoke test, through the project's own TypeScript code (juliusTwin-lib.mjs buildRoms).
//
//   node tools/emu/scripts/doubleHeadhunter-roms.mjs --out <dir> [--rom <clean ROM>] --build <base>:<config>[:<seed>] ...
//
//   base    vanilla (clean ROM + DiamondSoul) or a combined preset id (CopperSoul2026, fuse:DoorAllBosses, ...)
//   config  start | below50, with modifiers joined by "+": p<N> (copy HP %), nogate (singleReward off, test option),
//           qolfirst (patch order qol-then-fuse), noqol (QoL off)
//   e.g. vanilla:start, vanilla:below50, vanilla:start+nogate, CopperSoul2026:start:424242
// Each build writes <dir>/dh-<base>-<config>[-<seed>].gba and a .json sidecar. The output directory must be outside
// the project (the scratchpad).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoms, parseArgs } from './juliusTwin-lib.mjs';

export function parseBuild(spec) {
  let fields = spec.split(':');
  if (fields[0] === 'fuse') fields = [`fuse:${fields[1]}`, ...fields.slice(2)];
  const [base, config = 'start', seed] = fields;
  const params = {};
  const b = { base, seed: seed ? Number(seed) : undefined };
  for (const c of config.split('+')) {
    if (c === 'start' || c === 'below50') params.appear = c;
    else if (/^p\d+$/.test(c)) params.copyHpPercent = Number(c.slice(1));
    else if (c === 'nogate') params.singleReward = false;
    else if (c === 'qolfirst') b.order = 'qol-then-fuse';
    else if (c === 'noqol') b.qol = false;
    else throw new Error(`unknown config ${c} in ${spec}`);
  }
  return { ...b, name: `dh-${base.replace(/[^\w-]+/g, '_')}-${config}${seed ? `-${seed}` : ''}`, mods: { doubleHeadhunter: params } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const builds = [].concat(args.build ?? []);
  if (!args.out || !builds.length) {
    console.error('usage: doubleHeadhunter-roms.mjs --out <dir> --build <base>:<config>[:<seed>] ...');
    process.exitCode = 1;
  } else {
    buildRoms({ rom: args.rom, out: args.out, builds: builds.map(parseBuild) }).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, crc32: m.crc32, headhunter: m.targets.find((t) => t.id === 'headhunter'), spoiler: m.spoiler.filter((l) => /Headhunter/.test(l)), warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
