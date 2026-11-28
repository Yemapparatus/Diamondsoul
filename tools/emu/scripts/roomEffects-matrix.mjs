#!/usr/bin/env node
// tools/emu/scripts/roomEffects-matrix.mjs - the whole emulator smoke matrix for the DiamondSoul room effects and
// Hard-mode Death: builds the test ROMs (roomEffects-roms.mjs) and runs
//   * roomEffects-smoke.mjs on Great Armor, Big Golem and Balore, windy and bouncy, on the vanilla map and on Fuse
//     CopperSoul2026 + QoL seeds 424242 / 777 (area randomizer + dead-end boss shuffle);
//   * the per-entry pick (test option) on Great Armor;
//   * deathSickles-smoke.mjs: the vanilla rate (gym only) and Hard / Harder / Hardest, each also in a hard-mode game,
//     plus Harder on the CopperSoul2026 seed (with every boss windy at the same time).
// Screenshots go to <out>/ds-shots/roomEffects and <out>/ds-shots/deathSickles, ROMs to <out>/re, the summary to
// <out>/re/matrix.json. Nothing is written into the project.
//
//   node tools/emu/scripts/roomEffects-matrix.mjs --out <scratch dir> [--rom <clean ROM>] [--targets greatArmor,...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoomEffectRoms } from './roomEffects-roms.mjs';
import { runPerEntry, runRoomEffectsSmoke } from './roomEffects-smoke.mjs';
import { runDeathSmoke } from './deathSickles-smoke.mjs';
import { safeOutDir } from './roomEffects-lib.mjs';

export async function runMatrix({ out, rom = process.env.AOS_ROM, targets = 'greatArmor,bigGolem,balore' }) {
  const base = safeOutDir(out);
  const romDir = path.join(base, 're');
  const shots = { re: path.join(base, 'ds-shots', 'roomEffects'), death: path.join(base, 'ds-shots', 'deathSickles') };
  const builds = [
    'vanilla:windy',
    'vanilla:bouncy',
    'vanilla:perEntry',
    'CopperSoul2026:windy+death-harder:424242',
    'CopperSoul2026:bouncy:777',
    'vanilla:gym',
    'vanilla:death-hard',
    'vanilla:death-harder',
    'vanilla:death-hardest',
  ];
  const roms = await buildRoomEffectRoms({ out: romDir, rom, builds });
  const file = (name) => roms.find((r) => r.name === name).file;
  const jobs = [
    ['windy vanilla', () => runRoomEffectsSmoke({ rom: file('re-vanilla-windy'), out: shots.re, targets })],
    ['bouncy vanilla', () => runRoomEffectsSmoke({ rom: file('re-vanilla-bouncy'), out: shots.re, targets })],
    ['windy CopperSoul2026 424242', () => runRoomEffectsSmoke({ rom: file('re-CopperSoul2026-windy+death-harder-424242'), out: shots.re, targets, mode: 'windy' })],
    ['bouncy CopperSoul2026 777', () => runRoomEffectsSmoke({ rom: file('re-CopperSoul2026-bouncy-777'), out: shots.re, targets })],
    ['per-entry pick', () => runPerEntry({ rom: file('re-vanilla-perEntry'), out: shots.re, 'per-entry': 6, target: 'greatArmor' })],
    [
      'death vanilla',
      () => runDeathSmoke({ rom: ['re-vanilla-gym', 're-vanilla-death-hard', 're-vanilla-death-harder', 're-vanilla-death-hardest'].map(file), out: shots.death, frames: 3000, 'hard-mode': true }),
    ],
    ['death CopperSoul2026 424242', () => runDeathSmoke({ rom: [file('re-CopperSoul2026-windy+death-harder-424242')], out: shots.death, frames: 2000 })],
  ];
  // three emulators at a time (each is its own window-free process)
  const results = {};
  const queue = [...jobs];
  await Promise.all(
    [0, 1, 2].map(async () => {
      for (let j = queue.shift(); j; j = queue.shift()) {
        const [name, run] = j;
        try {
          results[name] = await run();
        } catch (e) {
          results[name] = { pass: false, error: e.message };
        }
      }
    }),
  );
  const summary = {};
  for (const [name] of jobs) {
    const r = results[name];
    if (r.targets) summary[name] = { pass: r.pass, targets: r.targets.map((t) => ({ id: t.id, pass: t.pass, error: t.error, failed: Object.entries(t.checks ?? {}).filter(([, v]) => !v).map(([k]) => k) })) };
    else if (r.runs) summary[name] = { pass: r.pass, runs: r.runs.map((x) => ({ rom: x.rom, hardMode: x.hardMode, mask: x.mask, state1Frames: x.state1Frames, expected: x.expectedSpawns, seen: x.sicklesSeen, gap: x.commonGap, maxLive: x.maxLive, pass: x.pass, error: x.error })) };
    else summary[name] = { pass: r.pass, error: r.error, visits: r.visits?.map((v) => v.mode) };
  }
  const report = { pass: Object.values(summary).every((s) => s.pass), summary, roms: roms.map((r) => ({ name: r.name, crc32: r.crc32 })), results };
  fs.writeFileSync(path.join(romDir, 'matrix.json'), JSON.stringify(report, null, 1));
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
  if (!args.out) {
    console.error('usage: roomEffects-matrix.mjs --out <scratch dir> [--rom <clean ROM>] [--targets a,b]');
    process.exitCode = 1;
  } else {
    runMatrix(args).then(
      (r) => {
        console.log(JSON.stringify({ pass: r.pass, summary: r.summary, roms: r.roms }, null, 1));
        process.exitCode = r.pass ? 0 : 2;
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
