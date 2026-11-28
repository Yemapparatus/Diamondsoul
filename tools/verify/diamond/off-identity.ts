// Skeptic: DiamondSoul OFF (and every off-equivalent) gives exactly the ROM recorded as ground truth BEFORE DiamondSoul
// existed: docs/re/golden/fuse-presets.json (the ORIGINAL Fuse bundle, 30 presets x 20 seeds, cross-checked with its
// real UI) and docs/re/golden/qol.json "onFuse" (original Fuse + original QoL page, both orders). For every golden run
// picked, each of these DiamondSoul settings must give the golden SHA-1 (and the same file name):
//   null | {enabled:false} | {enabled:true} | master off with random mods on | master on with every mod off but random
//   parameters | the DEBUG gym alone in a production run (diamondTest false) | DS preset 'off'
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs off-identity.ts [seedsPerPreset=2]

import fs from 'node:fs';
import type { CombinedSettings, DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { makeEnv, mulberry32, randomDiamond, sha1, type Any } from './common';

export async function main(args: string[]): Promise<number> {
  const perPreset = Number(args[0] ?? 2);
  const env = await makeEnv();
  const rnd = mulberry32(0xd1a0_0ff);
  const fails: string[] = [];
  const notes = new Map<string, number>();
  let checked = 0;
  let runs = 0;

  /** The off-equivalents; each [label, settings, diamondTest]. */
  const offs = (): [string, DiamondSettings | null, boolean | undefined][] => {
    let gymOnly: DiamondSettings = core.setDiamondModEnabled({ enabled: true }, 'gym', true);
    gymOnly = core.setDiamondParam(gymOnly, 'gym', 'god', true);
    let allOffParams = randomDiamond(rnd, true, 0); // every mod off, random parameters (test values included)
    allOffParams = { ...allOffParams, enabled: true };
    return [
      ['null', null, undefined],
      ['enabled:false', { enabled: false }, false],
      ['enabled:true no mods', { enabled: true }, true],
      ['master off, random mods on', randomDiamond(rnd, true, 0.7, { master: false }), true],
      ['master on, all mods off, random params', allOffParams, true],
      ['master on, all mods off, random params (prod)', allOffParams, false],
      ['gym alone, production run', gymOnly, false],
      ['DS preset off', core.applyDiamondPreset('off'), undefined],
    ];
  };

  async function check(label: string, base: CombinedSettings, want: string): Promise<void> {
    let fname: string | null = null;
    for (const [what, d, test] of offs()) {
      const s = { ...base, diamond: d };
      let r: Any;
      try {
        r = await env.gen(s, test);
      } catch (e) {
        fails.push(`${label} [${what}]: threw ${(e as Error).message}`);
        continue;
      }
      runs++;
      const got = sha1(r.rom);
      if (got !== want) fails.push(`${label} [${what}]: sha1 ${got} != golden ${want}`);
      if (fname === null) fname = r.filename;
      else if (r.filename !== fname) fails.push(`${label} [${what}]: file name ${r.filename} != ${fname}`);
      if (r.spoiler.includes('DiamondSoul: applied')) fails.push(`${label} [${what}]: spoiler claims DiamondSoul applied`);
      if (d?.enabled && r.warnings.some((w: string) => /not available in this build/.test(w))) {
        const k = `[${what}] warning: ${r.warnings.find((w: string) => /not available/.test(w))}`;
        notes.set(k, (notes.get(k) ?? 0) + 1);
      }
    }
    checked++;
  }

  // 1. Fuse alone: golden runs of the original bundle
  const fp = JSON.parse(fs.readFileSync('docs/re/golden/fuse-presets.json', 'utf8')) as Any;
  for (const r of fp.results) {
    const ok = r.runs.filter((x: Any) => x.ok && x.kind === 'preset' && x.output?.sha1);
    const chosen = [ok[0], ok[ok.length - 1], ok[Math.floor(ok.length / 2)]].filter(Boolean).slice(0, perPreset);
    for (const run of chosen) {
      const id = `fuse:${r.preset}`;
      if (!core.combinedPreset(id)) {
        fails.push(`no combined preset ${id}`);
        continue;
      }
      const s = core.applyCombinedPreset(id);
      s.fuse.seed = run.seed;
      await check(`${id} seed ${run.seed}`, s, run.output.sha1);
    }
    env.clearFuseCache();
  }
  // 2. Fuse + QoL in both orders: golden compositions of the originals
  const q = JSON.parse(fs.readFileSync('docs/re/golden/qol.json', 'utf8')) as Any;
  for (const g of q.onFuse) {
    const id = g.fusePreset;
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      const want = order === 'fuse-then-qol' ? g.output.sha1 : g.reverseOrder?.sha1;
      if (!want) continue;
      const s = core.applyCombinedPreset(id);
      if (s.qol === null || core.combinedPreset(id)!.qolPreset !== g.qolPreset) {
        fails.push(`combined preset ${id} is not ${g.fusePreset}+${g.qolPreset}`);
        continue;
      }
      s.fuse.seed = g.seed;
      s.order = order;
      await check(`${id} seed ${g.seed} ${order}`, s, want);
    }
    env.clearFuseCache();
  }
  console.log(`off-identity: ${checked} golden configurations x ${offs().length} DiamondSoul off-equivalents = ${runs} ROMs; Fuse runs ${env.fuseRuns()}`);
  for (const [k, v] of notes) console.log(`note (${v}x): ${k}`);
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails.slice(0, 60)) console.log('  ' + f);
    return 1;
  }
  console.log('OK: every off-equivalent ROM equals the golden SHA-1');
  return 0;
}
