#!/usr/bin/env node
// tools/emu/scripts/roomEffects-roms.mjs - builds DiamondSoul TEST BUILD ROMs (gym on) for the room-effect and
// Hard-mode Death smoke tests, through the project's own TypeScript code (Vite SSR loader, see gym-roms.mjs).
//
//   node tools/emu/scripts/roomEffects-roms.mjs --out <dir> [--rom <clean ROM>] --build <base>:<config>[:<seed>] ...
//
//   base    vanilla (clean ROM + DiamondSoul) or a combined preset id (CopperSoul2026, fuse:DoorAllBosses, ...)
//   config  windy | bouncy | random | both  (every boss that can have one: the Creaking Skull, Manticore, Great Armor
//           and Big Golem challenges with swarms off; perEntry, a shared setting of the retired Windy / bouncy arenas,
//           is no longer buildable since 2026-10-22)
//           death-hard | death-harder | death-hardest  (Hard-mode Death at that level)
//           gym     (the gym alone: the vanilla baseline)
//   Several configs can be joined with "+", e.g. vanilla:windy+death-harder.
// Each build writes <dir>/re-<base>-<config>[-<seed>].gba and a .json sidecar (gym targets, spoiler, written ranges).
// --rom defaults to $AOS_ROM. The output directory must be outside the project (the scratchpad).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from './gym-roms.mjs';
import { buildTestRoms, testSettings } from './roomEffects-lib.mjs';

export function parseBuild(core, spec) {
  const [base, config, seed] = spec.split(':');
  const parts = (config || 'gym').split('+');
  const o = { effect: null, death: null, shared: {} };
  for (const c of parts) {
    if (['windy', 'bouncy', 'random', 'both'].includes(c)) o.effect = c;
    else if (c === 'perEntry') throw new Error('perEntry sets a shared room-effect setting, fixed since 2026-10-22 (Windy / bouncy arenas is retired)');
    else if (c.startsWith('death-')) o.death = c.slice(6);
    else if (c !== 'gym') throw new Error(`unknown config ${c} in ${spec}`);
  }
  const name = `re-${base.replace(/[^\w-]+/g, '_')}-${parts.join('+')}${seed ? `-${seed}` : ''}`;
  return { name, base, seed: seed ? Number(seed) : undefined, settings: testSettings(core, o) };
}

export async function buildRoomEffectRoms({ out, rom = process.env.AOS_ROM, builds }) {
  if (!rom) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const p = await loadProject();
  try {
    return await buildTestRoms(p, rom, out, builds.map((b) => parseBuild(p.core, b)));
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
    console.error('usage: roomEffects-roms.mjs --out <dir> --build <base>:<config>[:<seed>] ...');
    process.exitCode = 1;
  } else {
    buildRoomEffectRoms(args).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, crc32: m.crc32, spoiler: m.spoiler.filter((l) => /Room effects|Death:|Not in effect/.test(l)) }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
