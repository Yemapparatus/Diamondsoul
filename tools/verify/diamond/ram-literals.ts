// Skeptic (RAM side of the allocation): do Fuse's or the QoL's ADDED code/data reference EWRAM inside or near the
// DiamondSoul RAM block 0x0203F000-0x0203F7FF? Scans every aligned u32 that Fuse / QoL changed or added (output vs
// clean ROM) for values in 0x02037B78..0x0203FFFF (above the highest vanilla literal), for Fuse options with every
// optional code feature on, both orders, QoL with every flag on (Soma and Shanoa). Also scans the clean ROM (vanilla).
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs ram-literals.ts

import type { CombinedSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { GBA, H, makeEnv, type Any } from './common';

const rd32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

export async function main(): Promise<number> {
  const env = await makeEnv();
  const clean = env.clean;
  const LO = 0x02037b78;
  const HI = 0x02040000;
  const found = new Map<string, Set<string>>();
  const note = (k: string, v: string) => (found.get(k) ?? found.set(k, new Set()).get(k)!).add(v);
  // vanilla
  for (let o = 0; o + 4 <= clean.length; o += 4) {
    const w = rd32(clean, o);
    if (w >= LO && w < HI && o < 0x110000) note('vanilla code (< 0x08110000; data beyond is graphics/sound)', `${H(o + GBA)}=${H(w)}`);
  }
  const allOn = core.defaultQolSettings();
  for (const k of core.QOL_FLAG_ORDER) (allOn as Any)[k] = true;
  const fuseAll: Record<string, string> = {
    ...core.applyCombinedPreset('CopperSoul2026').fuse.options,
    telestart: 'true', mapassist: 'true', majctr: 'true', chaos: 'Double', eyes: 'RespawnFastWeak', bigtoss: 'RandomMpBased', reqallsouls: 'true',
    soulGuaren: 'true', dropOnce: 'true', hidePickups: 'true', noww: 'true', obfPickups: 'true', palette: 'Harsh', music: 'RandomHV', levelexp: 'BossLevels6',
    startshop: 'Unlocked3k', shopSouls: 'OnlySouls', startacc: 'GoldRing', startyellow: 'Headhunter', backdash: 'true', grahm: 'SoulBossObjectives', weaponstat: 'Random', enemystat: 'Random', enemy: 'RandomNoLimit',
  };
  const cases: [string, CombinedSettings][] = [];
  for (const [ql, q] of [['QoL all flags', allOn], ['QoL all flags Shanoa', core.setQolCharacter({ ...allOn }, 'shanoa')], ['no QoL', null]] as const) {
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      if (!q && order === 'qol-then-fuse') continue;
      cases.push([`${ql} ${order}`, { fuse: { seed: 7, options: fuseAll }, qol: q as Any, order, patches: { mode: 'none' }, diamond: null }]);
    }
  }
  for (const [what, s] of cases) {
    let r: Any;
    try {
      r = await env.gen(s, false);
    } catch (e) {
      console.log(`${what}: Fuse failed (${(e as Error).message.slice(0, 100)}), skipped`);
      continue;
    }
    const F = r.rom as Uint8Array;
    for (let o = 0; o + 4 <= F.length; o += 4) {
      if (F[o] === clean[o] && F[o + 1] === clean[o + 1] && F[o + 2] === clean[o + 2] && F[o + 3] === clean[o + 3]) continue;
      const w = rd32(F, o);
      if (w >= LO && w < HI) note(what, `${H(o + GBA)}=${H(w)}`);
    }
    env.clearFuseCache();
  }
  let bad = 0;
  for (const [k, v] of found) {
    const inDs = [...v].filter((x) => {
      const w = parseInt(x.split('=')[1]!, 16);
      return w >= 0x0203f000 && w < 0x0203f800;
    });
    console.log(`${k}: ${v.size} literal(s) in ${H(LO)}..${H(HI - 1)}: ${[...v].slice(0, 12).join(' ')}${v.size > 12 ? ' ...' : ''}${inDs.length ? `  <-- INSIDE the DiamondSoul RAM block: ${inDs.join(' ')}` : ''}`);
    if (inDs.length && !k.startsWith('vanilla')) bad++;
  }
  if (!found.size) console.log('no literal in that range anywhere');
  console.log(bad ? 'FAIL' : 'OK');
  return bad ? 1 : 0;
}
