// Verifier (Double Balore (both at once)): Fuse's "Palette Random" modes (Mode1, Mode1.5, Mode2, Harsh) and the music
// pitch randomizer never touch what the mod checks or writes (his palette pointer literals, the nine sites, the
// trampoline bytes): the mod applies on every mode, the DS-off ROM keeps the clean bytes there.
// Usage: AOS_ROM=... node tools/verify/doubleBaloreTogether/run.mjs fuse-palette-modes.ts

import * as core from '../../../src/core';
import { makeEnv, type Any } from '../diamond/common';

const GBA = 0x08000000;
const CHECK: [number, number][] = [
  [0x080b45f8, 4], [0x080b4d64, 4], [0x080b516c, 4], [0x080b52f8, 4], [0x080b54f4, 4], // palette literals
  [0x080b4600, 4], [0x080b4d22, 4], [0x080b511a, 4], [0x080b524c, 4], [0x080b5482, 4], // pal sites
  [0x080b4764, 4], [0x080b4ec8, 4], [0x080b575a, 4], [0x080b5bb0, 4], // fade sites
  [0x08107580, 24], // trampolines
];

export async function main(): Promise<number> {
  const env = await makeEnv();
  const fails: string[] = [];
  let n = 0;
  for (const mode of ['Mode1', 'Mode1.5', 'Mode2', 'Harsh']) {
    for (const seed of [424242, 777, 9]) {
      const s = core.applyCombinedPreset('CopperSoul2026');
      s.fuse.seed = seed;
      s.fuse.options = { ...s.fuse.options, palette: mode, music: seed === 9 ? 'RandomHV' : s.fuse.options.music! };
      const off = await env.gen({ ...s, diamond: null }, false);
      for (const [a, len] of CHECK) for (let i = 0; i < len; i++) if (off.rom[a - GBA + i] !== env.clean[a - GBA + i]) fails.push(`${mode} ${seed}: ${a.toString(16)}+${i} changed before DiamondSoul`);
      try {
        const on = await env.gen({ ...s, diamond: { enabled: true, mods: { doubleBaloreTogether: { enabled: true } } } as Any }, false);
        if (!(on.spoiler as string).includes('Double Balore (both at once, experimental)')) fails.push(`${mode} ${seed}: no spoiler line`);
      } catch (e) {
        fails.push(`${mode} ${seed}: threw ${(e as Error).message}`);
      }
      n++;
    }
  }
  console.log(`${n} runs; FAIL (${fails.length})\n  ${fails.slice(0, 30).join('\n  ')}`);
  return fails.length ? 1 : 0;
}
