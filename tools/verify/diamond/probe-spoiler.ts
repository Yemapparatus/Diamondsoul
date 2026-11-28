// Prints the DiamondSoul spoiler lines of the all-mods settings applied to the clean ROM (helper for rolls.ts).
import fs from 'node:fs';
import { diamondLayer } from '../../../src/engines/diamond/index';
import * as core from '../../../src/core';
import { allMods } from './common';
export async function main(): Promise<number> {
  const clean = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
  const fuse = core.applyCombinedPreset('CopperSoul2026').fuse;
  const r = diamondLayer.apply(clean, allMods(true), { seed: 1, cleanRom: clean, test: true, fuse: { ...fuse, seed: 1 }, qol: null });
  for (const l of r.spoiler) console.log(l.slice(0, 400));
  console.log(r.writes.map((w) => `${w.owner}:${w.start.toString(16)}-${w.endExclusive.toString(16)}`).join(' '));
  return 0;
}
