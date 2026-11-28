// Skeptic: DiamondSoul next to the QoL patch for MANY QoL settings (no Fuse needed: the QoL allocators do not depend on
// Fuse's bytes).
//   * the QoL patch never writes the DiamondSoul ROM block, the trampoline slots or a DiamondSoul vanilla site, for
//     random QoL settings and the all-on / Shanoa extremes (its data allocator starts at 0x087AC000, 16 KiB below);
//   * "New weapon at every boss kill" with the mirror on finds the QoL gear-reset literal exactly once inside the owned
//     QoL code pool (0x08113DF0 + 3600) whenever the gear reset is on, re-points exactly that word, and leaves the QoL
//     bytes alone when the gear reset is off;
//   * every mod at once on QoL(clean): no DiamondSoul byte lands on a byte the QoL patch wrote (except that literal).
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs qol-pool.ts [n=60]

import type { QolSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { diamondLayer } from '../../../src/engines/diamond/index';
import { DS_BLOCK, GBA, H, REGIONS, allMods, makeEnv, mulberry32, randomQol, regionAt, type Any } from './common';

const rd32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

export async function main(args: string[]): Promise<number> {
  const n = Number(args[0] ?? 60);
  const env = await makeEnv();
  const clean = env.clean;
  const rnd = mulberry32(0x9001);
  const fails: string[] = [];
  const cases: [string, QolSettings][] = [];
  const allOn = core.defaultQolSettings();
  for (const k of core.QOL_FLAG_ORDER) (allOn as Any)[k] = true;
  cases.push(['all flags on', allOn]);
  cases.push(['all flags on, Shanoa', core.setQolCharacter({ ...allOn }, 'shanoa')]);
  cases.push(['CopperSoul', core.applyQolPreset('CopperSoul')]);
  cases.push(['IronSoul', core.applyQolPreset('IronSoul')]);
  for (let i = 0; i < n; i++) {
    const q = randomQol(rnd);
    if (i % 2 === 0) q.enableBossKillGearReset = true;
    cases.push([`random ${i}`, q]);
  }
  let highestData = 0;
  let mirrored = 0;
  const literalAt = new Map<string, number>();
  const sites = REGIONS.filter((r) => r.kind === 'site');
  for (const [what, q] of cases) {
    const Q = env.qol.patch(clean, q) as Uint8Array;
    for (let o = DS_BLOCK[0]; o < DS_BLOCK[1]; o++) if (Q[o] !== 0) { fails.push(`${what}: QoL writes the DiamondSoul block at ${H(o + GBA)}`); break; }
    for (let o = 0x7ac000; o < DS_BLOCK[0]; o++) if (Q[o] !== clean[o]) highestData = Math.max(highestData, o + GBA);
    for (const s of sites) for (let o = s.start; o < s.end; o++) if (Q[o] !== clean[o]) { fails.push(`${what}: QoL writes DiamondSoul site ${s.name} at ${H(o + GBA)}`); break; }
    // weapon per kill alone, mirror on (default)
    const d = core.setDiamondModEnabled({ enabled: true }, 'weaponPerKill', true);
    let r: Any;
    try {
      r = diamondLayer.apply(Q, d, { seed: 77, cleanRom: clean, qol: q, fuse: { seed: 77, options: core.defaultFuseOptions() }, order: 'qol-then-fuse' });
    } catch (e) {
      fails.push(`${what} (gear reset ${q.enableBossKillGearReset}): weaponPerKill threw ${(e as Error).message.slice(0, 200)}`);
      continue;
    }
    const F = r.rom as Uint8Array;
    const words = new Set<number>();
    for (let o = 0x113df0; o < 0x113df0 + 3600; o++) if (F[o] !== Q[o]) words.add(o & ~3);
    // the literal anywhere in the whole QoL code region (to see whether it can sit outside the owned pool)
    let anywhere = 0;
    for (let o = 0x113df0; o < 0x120000; o += 2) if (rd32(Q, o) === 0x08014576) anywhere++;
    if (q.enableBossKillGearReset) {
      if (words.size !== 1) fails.push(`${what}: gear reset on, ${words.size} QoL pool words changed (literal occurrences in the QoL code region: ${anywhere})`);
      for (const w of words) {
        if (rd32(Q, w) !== 0x08014576) fails.push(`${what}: changed word ${H(w + GBA)} was ${H(rd32(Q, w))}`);
        literalAt.set(H(w + GBA), (literalAt.get(H(w + GBA)) ?? 0) + 1);
      }
      mirrored++;
    } else if (words.size) fails.push(`${what}: gear reset off, but ${words.size} QoL pool words changed`);
    // every non-test mod at once on this QoL ROM: never a QoL byte outside the owned ranges
    let all: Any;
    try {
      all = diamondLayer.apply(Q, allMods(true), { seed: 5, cleanRom: clean, qol: q, fuse: { seed: 5, options: core.defaultFuseOptions() }, order: 'qol-then-fuse', test: true });
    } catch (e) {
      fails.push(`${what}: all mods threw ${(e as Error).message.slice(0, 200)}`);
      continue;
    }
    const A = all.rom as Uint8Array;
    for (let o = 0; o < A.length; o++) {
      if (A[o] === Q[o]) continue;
      const reg = regionAt(o);
      if (!reg) { fails.push(`${what}: all mods write outside every range at ${H(o + GBA)}`); break; }
      if (reg.kind !== 'owned' && Q[o] !== clean[o]) { fails.push(`${what}: all mods overwrite a QoL byte at ${H(o + GBA)} (${reg.name})`); break; }
    }
  }
  console.log(`qol-pool: ${cases.length} QoL settings; gear reset on in ${mirrored}; mirror literal at ${[...literalAt].map(([a, k]) => `${a} (${k}x)`).join(', ')}`);
  console.log(`highest QoL data byte written below the DiamondSoul block: ${highestData ? H(highestData) : 'none'} (block starts 0x087B0000)`);
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails.slice(0, 60)) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  return 0;
}
