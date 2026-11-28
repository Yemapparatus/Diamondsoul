#!/usr/bin/env node
// tools/emu/scripts/juliusTwin-roms.mjs - builds DiamondSoul TEST BUILD ROMs (DEBUG boss gym on) for the "Second
// Julius" smoke test, through the project's own TypeScript code (juliusTwin-lib.mjs buildRoms).
//
//   node tools/emu/scripts/juliusTwin-roms.mjs --out <dir> [--rom <clean ROM>] --build <base>:<config>[:<seed>] ...
//
//   base    vanilla (clean ROM + DiamondSoul) or a combined preset id (CopperSoul2026, fuse:DoorAllBosses, ...)
//   config  twin (default, the registry's default since 2026-10-20: the twin with the fixed HP, 500 unless hp<N>) |
//           share (the twin with a share of Julius's HP in the ROM, 100 % unless s<N>) | refill, with modifiers joined
//           by "+": t<N> (threshold), hp<N> (fixed twin HP / refill amount), s<N> (share %), qolfirst (patch order
//           qol-then-fuse), noqol (QoL off)
//   e.g. vanilla:twin, vanilla:share, vanilla:refill, IronSoul:twin:424242, CopperSoul2026:twin+qolfirst:777
// Each build writes <dir>/jt-<base>-<config>[-<seed>].gba and a .json sidecar. The output directory must be outside
// the project (the scratchpad).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoms, parseArgs } from './juliusTwin-lib.mjs';

export function parseBuild(spec) {
  let fields = spec.split(':');
  if (fields[0] === 'fuse') fields = [`fuse:${fields[1]}`, ...fields.slice(2)];
  const [base, config = 'twin', seed] = fields;
  const params = {};
  const b = { base, seed: seed ? Number(seed) : undefined };
  for (const c of config.split('+')) {
    if (c === 'twin' || c === 'refill') params.mode = c;
    else if (c === 'share') params.mode = 'twinShare';
    else if (/^s\d+$/.test(c)) params.twinHpPercent = Number(c.slice(1));
    else if (/^t\d+$/.test(c)) params.threshold = Number(c.slice(1));
    else if (/^hp\d+$/.test(c)) params.twinHp = Number(c.slice(2));
    else if (c === 'qolfirst') b.order = 'qol-then-fuse';
    else if (c === 'noqol') b.qol = false;
    else throw new Error(`unknown config ${c} in ${spec}`);
  }
  return { ...b, name: `jt-${base.replace(/[^\w-]+/g, '_')}-${config}${seed ? `-${seed}` : ''}`, mods: { juliusTwin: params } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const builds = [].concat(args.build ?? []);
  if (!args.out || !builds.length) {
    console.error('usage: juliusTwin-roms.mjs --out <dir> --build <base>:<config>[:<seed>] ...');
    process.exitCode = 1;
  } else {
    buildRoms({ rom: args.rom, out: args.out, builds: builds.map(parseBuild) }).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, crc32: m.crc32, julius: m.targets.find((t) => t.id === 'julius'), spoiler: m.spoiler.filter((l) => /Julius/.test(l)), warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
