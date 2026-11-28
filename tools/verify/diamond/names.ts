// Skeptic: the file name the page predicts (expectedOutputName) is the one the pipeline gives, for DiamondSoul
// combinations including edge cases (a challenge whose parts are all off, the gym alone in dev / production / "as the
// settings say", restampMarkers off), and "_(ds)" appears exactly when DiamondSoul bytes were written.
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs names.ts

import type { DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { allMods, makeEnv, mulberry32, randomDiamond, sha1, type Any } from './common';

export async function main(): Promise<number> {
  const env = await makeEnv();
  const rnd = mulberry32(0x7a3e5);
  const fails: string[] = [];
  const base = core.applyCombinedPreset('CopperSoul2026');
  base.fuse.seed = 9;
  const plain = await env.gen(base, false);
  let baloreNothing = core.setDiamondModEnabled({ enabled: true }, 'balore', true);
  baloreNothing = core.setDiamondParam(baloreNothing, 'balore', 'roomEffect', 'off');
  const gym: DiamondSettings = core.setDiamondModEnabled({ enabled: true }, 'gym', true);
  const cases: [string, DiamondSettings, boolean | undefined][] = [
    ['balore challenge with its arena effect off', baloreNothing, false],
    ['gym alone, dev', gym, true],
    ['gym alone, production', gym, false],
    ['gym alone, as the settings say', gym, undefined],
    ['all mods, restamp off', core.setRestampMarkers(allMods(false), false), false],
    ['all + test, production run', allMods(true), false],
  ];
  for (let i = 0; i < 6; i++) {
    const t = rnd() < 0.5;
    cases.push([`random ${i}`, randomDiamond(rnd, t, 0.3), t]);
  }
  for (const [what, d, test] of cases) {
    const s = { ...base, diamond: d };
    let r: Any;
    try {
      r = await env.gen(s, test);
    } catch (e) {
      fails.push(`${what}: threw ${(e as Error).message.slice(0, 160)}`);
      continue;
    }
    const exp = core.expectedOutputName(s, test === undefined ? {} : { diamondTest: test });
    const wrote = sha1(r.rom) !== sha1(plain.rom);
    console.log(`${what}: ${r.filename}${exp !== r.filename ? ` (expected ${exp})` : ''}; DiamondSoul bytes ${wrote ? 'written' : 'none'}; spoiler: ${r.spoiler.split('\n').find((l: string) => l.startsWith('DiamondSoul layer:'))}`);
    if (exp !== r.filename) fails.push(`${what}: expectedOutputName ${exp} != ${r.filename}`);
    if (wrote !== /_\(ds\)/.test(r.filename)) fails.push(`${what}: "_(ds)" in the name (${r.filename}) but DiamondSoul bytes ${wrote ? 'written' : 'not written'}`);
  }
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  return 0;
}
