// Verifier (integration skeptic, 2026-10-19): the same random DiamondSoul settings as tools/verify/diamond/fuzz-alloc.ts
// (same RNG seed and baselines), but every engine refusal is tallied by message, so a refusal other than the missing
// optional Kaizo Graham phase-2 file (graham2_kaizo20250927.tar, not bundled) is visible; then the same settings with
// Kaizo's variant set to the bundled final file are checked against the allocation map like fuzz-alloc.
// Usage: AOS_ROM=... node tools/verify/dbt2/run.mjs fuzz-throws.ts [n=300]

import type { CombinedSettings, DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { diamondLayer } from '../../../src/engines/diamond/index';
import { GBA, H, allowedRegions, makeEnv, mulberry32, randomDiamond, regionAt, type Any } from '../diamond/common';

export async function main(args: string[]): Promise<number> {
  const n = Number(args[0] ?? 300);
  const env = await makeEnv();
  const { clean, palPatched } = env;
  const rnd = mulberry32(0xf022);
  const mk = (preset: string, seed: number, order: 'fuse-then-qol' | 'qol-then-fuse', palette: boolean, qol?: 'CopperSoul' | 'IronSoul' | null): CombinedSettings => {
    const s = core.applyCombinedPreset(preset);
    s.fuse.seed = seed;
    s.order = order;
    if (qol !== undefined) s.qol = qol ? core.applyQolPreset(qol) : null;
    if (palette) s.palette = 'symphony';
    s.diamond = null;
    return s;
  };
  const bases: CombinedSettings[] = [
    mk('CopperSoul2026', 11, 'fuse-then-qol', false),
    mk('CopperSoul2026', 12, 'qol-then-fuse', true),
    mk('IronSoul', 13, 'fuse-then-qol', true),
    mk('fuse:AreaExpert', 14, 'qol-then-fuse', false, 'CopperSoul'),
    mk('fuse:SGLive2024_Dracula', 15, 'fuse-then-qol', false),
    mk('fuse:DoorAllBosses', 16, 'fuse-then-qol', true, 'IronSoul'),
  ];
  const plains: Uint8Array[] = [];
  for (const s of bases) plains.push((await env.gen(s, true)).rom as Uint8Array);
  const throws = new Map<string, number>();
  const fails: string[] = [];
  let checked = 0;
  let dbtOn = 0;
  for (let i = 0; i < n; i++) {
    const k = i % bases.length;
    const s = bases[k]!;
    const P = plains[k]!;
    const test = rnd() < 0.5;
    let d: DiamondSettings = randomDiamond(rnd, test, 0.12 + rnd() * 0.6);
    for (const attempt of [0, 1]) {
      let r: Any;
      try {
        r = diamondLayer.apply(P, d, { seed: s.fuse.seed, fuse: s.fuse, qol: s.qol, order: s.order, cleanRom: clean, test });
      } catch (e) {
        const msg = (e as Error).message.slice(0, 120);
        throws.set(`${attempt ? 'retry: ' : ''}${msg}`, (throws.get(`${attempt ? 'retry: ' : ''}${msg}`) ?? 0) + 1);
        if (attempt === 0 && /graham2_kaizo20250927/.test(msg)) {
          d = core.setDiamondParam(d, 'kaizoGraham', 'variant', 'final');
          continue;
        }
        break;
      }
      checked++;
      if (core.activeDiamondMods(d, { allowTest: test }).includes('doubleBaloreTogether')) dbtOn++;
      const F = r.rom as Uint8Array;
      const allowed = allowedRegions(d, test, s.qol);
      for (let o = 0; o < F.length; o++) {
        if (F[o] === P[o]) continue;
        const reg = regionAt(o);
        let why = '';
        if (!reg) why = 'outside every range';
        else if (!allowed.has(reg.name)) why = `${reg.name} not allowed for these settings`;
        else if (reg.kind !== 'owned' && P[o] !== clean[o]) why = `${reg.name}: byte of an earlier stage`;
        else if (palPatched[o] !== clean[o]) why = `${reg.name}: palette-mod byte`;
        if (why) {
          fails.push(`#${i} base ${k} ${test ? 'test' : 'prod'}: ${H(o + GBA)} ${why}`);
          break;
        }
      }
      break;
    }
  }
  console.log(`fuzz-throws: ${checked} applied (${dbtOn} with Double Balore (both at once) active), refusals by message:`);
  for (const [m, c] of throws) console.log(`  ${c}x ${m}`);
  const other = [...throws.keys()].filter((m) => !/graham2_kaizo20250927/.test(m));
  if (other.length) fails.push(`refusals other than the missing optional Kaizo file: ${other.join(' | ')}`);
  for (const f of fails.slice(0, 30)) console.log('FAIL: ' + f);
  console.log(fails.length ? `FAIL (${fails.length})` : 'OK');
  return fails.length ? 1 : 0;
}
