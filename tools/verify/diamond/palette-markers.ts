// Skeptic: the cosmetic palette mod never changes the recomputed naming-screen markers, also with the QoL options that
// write or copy colors (Play as Shanoa, the doppelganger, every flag on) in both orders, with Fuse's own Palette
// Random on top, and with every DiamondSoul mod; and the markers still change with the DiamondSoul settings.
// Each case: markers(palette on) == markers(palette off) == combo-oracle over the palette-off final ROM; DiamondSoul's
// own bytes equal with and without the palette.
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs palette-markers.ts

import type { CombinedSettings, QolSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { REGIONS, allMods, describe, loadOracle, makeEnv, type Any } from './common';

const tableOf = (b: Uint8Array) => Buffer.from(b.subarray(0x701400, 0x701430)).toString('hex');

export async function main(): Promise<number> {
  const env = await makeEnv();
  const O = loadOracle();
  const fails: string[] = [];
  const allOn = core.defaultQolSettings();
  for (const k of core.QOL_FLAG_ORDER) (allOn as Any)[k] = true;
  const shanoa = core.setQolCharacter({ ...allOn, startingStats: { ...allOn.startingStats } }, 'shanoa');
  const qols: [string, QolSettings | null][] = [['all flags (Soma)', allOn], ['all flags (Shanoa)', shanoa], ['no QoL', null]];
  const fuses: [string, string, Record<string, string>][] = [
    ['CopperSoul2026', 'CopperSoul2026', {}],
    ['SGLive2022 (Palette Random Mode1.5)', 'fuse:SGLive2022', {}],
    ['Harsh palette + Double Chaos', 'fuse:AreaExpert', { palette: 'Harsh' }],
  ];
  let n = 0;
  for (const [fl, preset, extra] of fuses) {
    for (const [ql, q] of qols) {
      for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
        if (!q && order === 'qol-then-fuse') continue;
        const s: CombinedSettings = core.applyCombinedPreset(preset);
        s.fuse.options = { ...s.fuse.options, ...extra };
        s.fuse.seed = 1000 + n;
        s.qol = q;
        s.order = order;
        const tables: string[] = [];
        for (const [dl, d, test] of [['all mods', allMods(false), false], ['all + test', allMods(true), true], ['Death only', core.setDiamondModEnabled({ enabled: true }, 'deathSickles', true), false]] as const) {
          const label = `${fl} / ${ql} / ${order} / ${dl} (${describe(s)})`;
          n++;
          let on: Any;
          let off: Any;
          try {
            on = await env.gen({ ...s, palette: 'symphony', diamond: d }, test);
            off = await env.gen({ ...s, palette: 'vanilla', diamond: d }, test);
          } catch (e) {
            fails.push(`${label}: threw ${(e as Error).message.slice(0, 200)}`);
            continue;
          }
          const A = on.rom as Uint8Array;
          const B = off.rom as Uint8Array;
          if (tableOf(A) !== tableOf(B)) fails.push(`${label}: markers differ with the palette mod`);
          const fuseInput = q && order === 'qol-then-fuse' ? (env.qol.patch(env.clean, q) as Uint8Array) : env.clean;
          if (!O.checksumDisplayReport(B, fuseInput).reimplementationMatches) fails.push(`${label}: palette-off table != combo-oracle over the final ROM`);
          for (const reg of REGIONS) {
            if (reg.name === 'markers') continue;
            for (let i = reg.start; i < reg.end; i++) if (A[i] !== B[i]) { fails.push(`${label}: ${reg.name} differs with the palette mod at ${(i + 0x08000000).toString(16)}`); break; }
          }
          const plainOn = await env.gen({ ...s, palette: 'symphony', diamond: null }, test);
          if (tableOf(plainOn.rom) === tableOf(A)) fails.push(`${label}: DiamondSoul did not change the markers`);
          tables.push(tableOf(A));
        }
        if (new Set(tables).size !== tables.length) fails.push(`${fl} / ${ql} / ${order}: two DiamondSoul settings gave the same markers`);
        env.clearFuseCache();
      }
    }
  }
  console.log(`palette-markers: ${n} cases`);
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  return 0;
}
