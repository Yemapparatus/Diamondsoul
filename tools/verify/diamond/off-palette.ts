// Skeptic: DiamondSoul off-equivalents with the palette mod and with random Fuse options / random QoL settings give the
// same bytes (and file name) as DiamondSoul null. (off-identity.ts compares the non-palette presets with the golden
// SHA-1s of the original tools.)
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs off-palette.ts [n=10]

import type { CombinedSettings, DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { makeEnv, mulberry32, randomDiamond, randomFuseOptions, randomQol, sha1, describe, type Any } from './common';

export async function main(args: string[]): Promise<number> {
  const n = Number(args[0] ?? 10);
  const env = await makeEnv();
  const rnd = mulberry32(0x0ff9a1);
  const fails: string[] = [];
  let roms = 0;
  let skipped = 0;
  for (let i = 0; i < n; i++) {
    const s: CombinedSettings = {
      fuse: { seed: (Math.floor(rnd() * 4294967296) - 2147483648) | 0, options: i < 3 ? core.applyCombinedPreset(['CopperSoul2026', 'IronSoul', 'fuse:AreaExpert'][i]!).fuse.options : randomFuseOptions(rnd) },
      qol: i === 2 ? null : rnd() < 0.8 ? randomQol(rnd) : null,
      order: rnd() < 0.5 ? 'fuse-then-qol' : 'qol-then-fuse',
      patches: { mode: 'none' },
      diamond: null,
      palette: i % 2 === 0 ? 'symphony' : 'vanilla',
    };
    let plain: Any;
    try {
      plain = await env.gen(s, true);
    } catch (e) {
      skipped++;
      continue;
    }
    const want = sha1(plain.rom);
    const offs: [string, DiamondSettings, boolean | undefined][] = [
      ['enabled:false', { enabled: false }, true],
      ['enabled:true', { enabled: true }, false],
      ['master off, mods on', randomDiamond(rnd, true, 0.8, { master: false }), true],
      ['all mods off, random params', { ...randomDiamond(rnd, true, 0), enabled: true }, true],
      ['gym only, production', core.setDiamondModEnabled({ enabled: true }, 'gym', true), false],
    ];
    for (const [what, d, test] of offs) {
      const r = await env.gen({ ...s, diamond: d }, test);
      roms++;
      if (sha1(r.rom) !== want) fails.push(`#${i} ${describe(s)} [${what}]: ROM differs from DiamondSoul null`);
      if (r.filename !== plain.filename) fails.push(`#${i} [${what}]: file name ${r.filename} != ${plain.filename}`);
      if (core.expectedOutputName({ ...s, diamond: d }, { diamondTest: test }) !== plain.filename) fails.push(`#${i} [${what}]: expectedOutputName differs`);
    }
    env.clearFuseCache();
  }
  console.log(`off-palette: ${roms} off-equivalent ROMs (${skipped} configurations failed inside Fuse and were skipped)`);
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  return 0;
}
