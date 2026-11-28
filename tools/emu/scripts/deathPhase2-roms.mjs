#!/usr/bin/env node
// tools/emu/scripts/deathPhase2-roms.mjs - builds DiamondSoul TEST BUILD ROMs (DEBUG boss gym on) for the smoke test of
// Death's second form (mods deathPhase2Double and deathPhase2Speed), through the project's own TypeScript code
// (juliusTwin-lib.mjs buildRoms).
//
//   node tools/emu/scripts/deathPhase2-roms.mjs --out <dir> [--rom <clean ROM>] --build <base>:<config>[:<seed>] ...
//
//   base    vanilla (clean ROM + DiamondSoul) or a combined preset id (CopperSoul2026, fuse:DoorAllBosses, ...)
//   config  mods joined by "+": base (Hard-mode Death only: the baseline), double, speed, both (double + speed),
//           with modifiers p<N> (second Death HP %), s<N> (speed percent 25 / 50 / 75 / 100), nohard (Hard-mode Death
//           off), qolfirst (patch order qol-then-fuse), noqol (QoL off)
//   e.g. vanilla:base vanilla:double vanilla:speed vanilla:both CopperSoul2026:double:424242
// Each build writes <dir>/dp-<base>-<config>[-<seed>].gba and a .json sidecar. Hard-mode Death is on unless nohard
// (the test presets have it on). The output directory must be outside the project (the scratchpad).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoms, parseArgs } from './juliusTwin-lib.mjs';

export function parseBuild(spec) {
  let fields = spec.split(':');
  if (fields[0] === 'fuse') fields = [`fuse:${fields[1]}`, ...fields.slice(2)];
  const [base, config = 'double', seed] = fields;
  const b = { base, seed: seed ? Number(seed) : undefined };
  const mods = {};
  let hard = true;
  const dbl = {};
  const spd = {};
  for (const c of config.split('+')) {
    if (c === 'base') continue;
    else if (c === 'double') mods.deathPhase2Double = dbl;
    else if (c === 'speed') mods.deathPhase2Speed = spd;
    else if (c === 'both') {
      mods.deathPhase2Double = dbl;
      mods.deathPhase2Speed = spd;
    } else if (/^p\d+$/.test(c)) dbl.copyHpPercent = Number(c.slice(1));
    else if (/^s\d+$/.test(c)) spd.percent = c.slice(1);
    else if (c === 'nohard') hard = false;
    else if (c === 'qolfirst') b.order = 'qol-then-fuse';
    else if (c === 'noqol') b.qol = false;
    else throw new Error(`unknown config ${c} in ${spec}`);
  }
  if (hard) mods.deathSickles = {};
  return { ...b, name: `dp-${base.replace(/[^\w-]+/g, '_')}-${config}${seed ? `-${seed}` : ''}`, mods };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const builds = [].concat(args.build ?? []);
  if (!args.out || !builds.length) {
    console.error('usage: deathPhase2-roms.mjs --out <dir> --build <base>:<config>[:<seed>] ...');
    process.exitCode = 1;
  } else {
    buildRoms({ rom: args.rom, out: args.out, builds: builds.map(parseBuild) }).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, crc32: m.crc32, death: m.targets.find((t) => t.id === 'death'), spoiler: m.spoiler.filter((l) => /Death/.test(l)), warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
