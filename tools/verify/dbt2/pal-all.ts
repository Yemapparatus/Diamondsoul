// Verifier (integration skeptic, 2026-10-19): Double Balore (both at once) with every other production mod and the
// palette mod, both patch orders, production run: generation succeeds, the module's 22 ranges are byte-identical with
// and without the palette mod (the palette never touches his code, sites or trampolines), the copy has Balore's HP
// after Fuse, and the test throttle never reaches a production ROM. Nothing written to disk.
// Usage: AOS_ROM=... node tools/verify/dbt2/run.mjs pal-all.ts

import fs from 'node:fs';
import type { CombinedSettings, DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { makeEnv } from '../diamond/common';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const GBA = 0x08000000;

function dbtRanges(): [number, number][] {
  const L = JSON.parse(fs.readFileSync('src/engines/diamond/layout.json', 'utf8')) as Any;
  const m = L.modules.doubleBaloreTogether;
  const num = (x: Any) => (typeof x === 'string' ? parseInt(x, 16) : x);
  const out: [number, number][] = [];
  for (const r of m.rom) out.push([num(r[0]) - GBA, num(r[0]) + num(r[1]) - GBA]);
  for (const s of m.sites) out.push([num(L.sites[s].start) - GBA, num(L.sites[s].start) + num(L.sites[s].len) - GBA]);
  for (const t of m.trampolines) out.push([num(L.trampolines[t].start) - GBA, num(L.trampolines[t].start) + num(L.trampolines[t].len) - GBA]);
  return out;
}

export async function main(): Promise<number> {
  const fails: string[] = [];
  const ok: string[] = [];
  const check = (c: boolean, w: string) => (c ? ok.push(w) : fails.push(w));
  const env = await makeEnv();
  const ranges = dbtRanges();
  // the palette patch itself never writes his ranges
  check(
    ranges.every(([a, b]) => env.palPatched.subarray(a, b).every((x, i) => x === env.clean[a + i])),
    'palette BPS leaves every both-at-once range clean',
  );
  // every production mod on (DiamondSoul (test) + Double Headhunter + both at once instead of the second round)
  let d: DiamondSettings = core.applyDiamondPreset('test');
  d = core.setDiamondModEnabled(d, 'doubleHeadhunter', true);
  d = core.setDiamondModEnabled(d, 'doubleBaloreTogether', true);
  d = core.setDiamondParam(d, 'doubleBaloreTogether', 'throttle', 'strict'); // a stale test value: must not reach the ROM
  for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
    for (const pal of [undefined, 'symphony'] as const) {
      const s: CombinedSettings = core.applyCombinedPreset('CopperSoul2026' as Any);
      s.fuse.seed = 424242;
      s.order = order;
      s.diamond = d;
      if (pal) (s as Any).palette = pal;
      let r: Any;
      try {
        r = await env.gen(s, false);
      } catch (e) {
        fails.push(`${order} ${pal ?? 'vanilla'}: threw ${(e as Error).message}`);
        continue;
      }
      (env as Any)[`r_${order}_${pal ?? 'v'}`] = r.rom;
      const sp = (r.spoiler as string).split('\n');
      const line = sp.find((l) => /a second Balore with/.test(l)) ?? '';
      check(/100% of his HP \((\d+) of \1\)/.test(line) && /each fires his eye beams at his own rate/.test(line), `${order} ${pal ?? 'vanilla'}: both-at-once line 100 %, own rate`);
      check(r.warnings.some((w: string) => /Double Balore \(both at once\) uses test variants/.test(w)), `${order} ${pal ?? 'vanilla'}: production warns about the stale throttle`);
      check(!/-DSTEST/.test(r.filename) && /_\(ds\)/.test(r.filename), `${order} ${pal ?? 'vanilla'}: file name ${r.filename}`);
      const jl = sp.find((l) => /a second Julius with/.test(l)) ?? '';
      check(/100% of Julius's HP \((\d+) of \1\)/.test(jl), `${order} ${pal ?? 'vanilla'}: Julius twin full HP (${jl.slice(0, 160)})`);
    }
    const a = (env as Any)[`r_${order}_v`] as Uint8Array;
    const b = (env as Any)[`r_${order}_symphony`] as Uint8Array;
    if (a && b) check(ranges.every(([x, y]) => a.subarray(x, y).every((v, i) => v === b[x + i])), `${order}: both-at-once ranges identical with and without the palette mod`);
    env.clearFuseCache();
  }
  console.log(`pal-all: ${ok.length} ok, ${fails.length} failed`);
  for (const f of fails) console.log('FAIL: ' + f);
  return fails.length ? 1 : 0;
}
