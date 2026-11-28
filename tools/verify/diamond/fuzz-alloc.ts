// Skeptic: many more DiamondSoul parameter combinations than alloc-matrix.ts, applied directly with the context the
// pipeline passes, on the final (DiamondSoul-off) ROMs of several baselines. Every changed byte must lie in a design
// region that is allowed for the settings, never on a byte the earlier stages or the palette mod wrote (owned
// overwrites excepted), and the engine must not throw. A sample is cross-checked against the full pipeline (same bytes
// outside the marker table).
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs fuzz-alloc.ts [n=1500]

import type { CombinedSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { diamondLayer } from '../../../src/engines/diamond/index';
import { GBA, H, allowedRegions, makeEnv, mulberry32, randomDiamond, regionAt, withKaizoFileDiamond, type Any } from './common';

export async function main(args: string[]): Promise<number> {
  const n = Number(args[0] ?? 1500);
  const env = await makeEnv();
  const { clean, palPatched } = env;
  const rnd = mulberry32(0xf022);
  const fails: string[] = [];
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
  let checked = 0;
  let threw = 0;
  let crossChecked = 0;
  const choiceSeen = new Map<string, Set<string>>();
  for (let i = 0; i < n; i++) {
    const k = i % bases.length;
    const s = bases[k]!;
    const P = plains[k]!;
    const test = rnd() < 0.5;
    // (Kaizo Graham's phase-2 version: the bundled final one when fusecv's file for it is not here, as env.gen does)
    const d = withKaizoFileDiamond(randomDiamond(rnd, test, 0.12 + rnd() * 0.6))!;
    const nn = core.normalizeDiamondSettings(d);
    for (const m of core.DS_MODS) if (nn.mods[m.id].enabled) for (const [pid, v] of Object.entries(nn.mods[m.id].params)) (choiceSeen.get(`${m.id}.${pid}`) ?? choiceSeen.set(`${m.id}.${pid}`, new Set()).get(`${m.id}.${pid}`)!).add(JSON.stringify(v));
    let r: Any;
    try {
      r = diamondLayer.apply(P, d, { seed: s.fuse.seed, fuse: s.fuse, qol: s.qol, order: s.order, cleanRom: clean, test });
    } catch (e) {
      threw++;
      if (threw < 10) fails.push(`#${i} base ${k}: threw ${(e as Error).message.slice(0, 220)} :: ${JSON.stringify(d).slice(0, 300)}`);
      continue;
    }
    checked++;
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
        fails.push(`#${i} base ${k} ${test ? 'test' : 'prod'}: ${H(o + GBA)} ${why} :: ${JSON.stringify(d).slice(0, 300)}`);
        break;
      }
    }
    if (P.length !== F.length) fails.push(`#${i}: size changed`);
    // cross-check a sample with the full pipeline (identical outside the markers, which the pipeline re-stamps)
    if (i % 100 === 7) {
      const full = (await env.gen({ ...s, diamond: d }, test)).rom as Uint8Array;
      crossChecked++;
      for (let o = 0; o < F.length; o++) {
        if (o >= 0x701400 && o < 0x701430) continue;
        if (full[o] !== F[o]) { fails.push(`#${i}: direct apply and the pipeline differ at ${H(o + GBA)}`); break; }
      }
    }
  }
  // parameter coverage: every value of every choice / bool parameter was seen with its mod on
  const missing: string[] = [];
  for (const m of core.DS_MODS) {
    for (const p of m.params as Any[]) {
      if (p.locked) continue;
      const seen = choiceSeen.get(`${m.id}.${p.id}`) ?? new Set();
      if (p.kind === 'choice') for (const c of p.choices) if (!seen.has(JSON.stringify(c.value))) missing.push(`${m.id}.${p.id}=${c.value}`);
      if (p.kind === 'bool') for (const v of [true, false]) if (!seen.has(JSON.stringify(v))) missing.push(`${m.id}.${p.id}=${v}`);
    }
  }
  console.log(`fuzz-alloc: ${checked} combinations checked on ${bases.length} baselines (${threw} threw, ${crossChecked} cross-checked with the pipeline)`);
  if (missing.length) console.log(`choice values never exercised with their mod on: ${missing.join(', ')}`);
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails.slice(0, 30)) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  return 0;
}
