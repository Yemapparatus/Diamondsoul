#!/usr/bin/env node
// tools/emu/scripts/swarms-roms.mjs - builds DiamondSoul TEST BUILD ROMs (gym on) for the swarm smoke test, through
// the project's own TypeScript code (Vite SSR loader, see gym-roms.mjs).
//
//   node tools/emu/scripts/swarms-roms.mjs --out <dir> [--rom <clean ROM>] --build <base>:<config>[:<seed>] ...
//
//   base    vanilla (clean ROM + DiamondSoul) or a combined preset id (CopperSoul2026, fuse:DoorAllBosses, ...)
//   config  a swarm for all four swarm bosses (the Creaking Skull, Manticore, Great Armor and Big Golem challenges,
//           arena effects off):
//             ghost | wingedSkeleton | medusaBlue | medusaYellow | zombie | random
//           default   the shipped defaults: the four challenges at their defaults (random swarm, windy-or-bouncy
//                     rolled per seed)
//           modifiers joined with "+": windy | bouncy (every challenge gets that arena effect too), max<N> (alive at
//           once). (noclear, perEntry and warm<N> set the shared settings of Boss swarms, retired on 2026-10-22: no
//           longer buildable.)
//   e.g. vanilla:ghost, vanilla:medusaYellow+windy, CopperSoul2026:default:424242
// Each build writes <dir>/sw-<base>-<config>[-<seed>].gba and a .json sidecar (gym targets, spoiler, written ranges,
// the decoded option block). --rom defaults to $AOS_ROM. The output directory must be outside the project.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from './gym-roms.mjs';
import { KINDS, SWARM_BOSSES, buildSwarmRoms, swarmSettings } from './swarms-lib.mjs';

export function parseBuild(core, spec) {
  let fields = spec.split(':');
  if (fields[0] === 'fuse') fields = [`fuse:${fields[1]}`, ...fields.slice(2)]; // Fuse preset ids are "fuse:<name>"
  const [base, config, seed] = fields;
  const parts = (config || 'random').split('+');
  const kinds = {};
  const effects = {};
  const shared = {};
  const max = {};
  let main = null;
  for (const c of parts) {
    if (KINDS.includes(c) || c === 'random' || c === 'default') main = c;
    else if (c === 'windy' || c === 'bouncy') for (const b of SWARM_BOSSES) effects[b] = c;
    else if (/^max\d$/.test(c)) for (const b of SWARM_BOSSES) max[b] = Number(c.slice(3));
    else if (c === 'noclear' || c === 'perEntry' || /^warm\d+$/.test(c)) throw new Error(`${c} sets a shared swarm setting, fixed since 2026-10-22 (Boss swarms is retired)`);
    else throw new Error(`unknown config ${c} in ${spec}`);
  }
  if (main === 'default') {
    for (const b of SWARM_BOSSES) {
      kinds[b] = 'random';
      effects[b] ??= 'random';
    }
  } else {
    for (const b of SWARM_BOSSES) kinds[b] = main ?? 'random';
  }
  const name = `sw-${base.replace(/[^\w-]+/g, '_')}-${parts.join('+')}${seed ? `-${seed}` : ''}`;
  return { name, base, seed: seed ? Number(seed) : undefined, settings: swarmSettings(core, { kinds, effects, shared, max }) };
}

export async function buildRoms({ out, rom = process.env.AOS_ROM, builds }) {
  if (!rom) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const p = await loadProject();
  try {
    return await buildSwarmRoms(p, rom, out, builds.map((b) => parseBuild(p.core, b)));
  } finally {
    await p.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const args = { builds: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--build') args.builds.push(argv[++i]);
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--rom') args.rom = argv[++i];
  }
  if (!args.out || !args.builds.length) {
    console.error('usage: swarms-roms.mjs --out <dir> --build <base>:<config>[:<seed>] ...');
    process.exitCode = 1;
  } else {
    buildRoms(args).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, crc32: m.crc32, spoiler: m.spoiler.filter((l) => /Swarms|Room effects|Not in effect/.test(l)), warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
