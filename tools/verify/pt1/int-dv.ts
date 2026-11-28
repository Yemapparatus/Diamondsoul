// PT1 integration skeptic: do pre-2026-10-20 dv=2 links whose settings are still valid (no retired value) get any
// warning, although the same settings now give a different ROM (new speed tiers / 20-frame module, Kaizo Graham's
// appended finalSpeed parameter defaulting to +25 %, the Julius page multiplexer)? src/core/version.ts says
// DS_LINK_VERSION must be bumped whenever a layer we own changes its output for the same settings.
// Usage: node tools/verify/pt1/run.mjs int-dv.ts

import * as core from '../../../src/core';

const zz = (n: number): number[] => {
  let x = ((n << 1) ^ (n >> 31)) >>> 0;
  const o: number[] = [];
  while (x >= 0x80) {
    o.push((x & 0x7f) | 0x80);
    x >>>= 7;
  }
  o.push(x);
  return o;
};
const rec = (code: number, p: number[]) => [code, p.length, ...p];

export async function main(): Promise<number> {
  const base = core.encodeShareUrl({ ...core.applyCombinedPreset('IronSoul'), diamond: { enabled: true } }, 'http://localhost/');
  const cases: [string, number[]][] = [
    // Kaizo Graham as linked on 2026-10-19: [on, variant final] (finalSpeed did not exist yet)
    ['kaizo (10-19 link, no finalSpeed byte)', rec(16, [1, 0])],
    // the speed roll with bosses off by hand and the text tag (no retired value)
    ['enemySpeed mild, includeBosses off, text tag', rec(3, [1, 0, 0, ...zz(12), 0])],
    // Julius twin, fixed 500 HP
    ['juliusTwin twin 500', rec(13, [1, 0, ...zz(500), ...zz(500), ...zz(100)])],
  ];
  for (const [name, bytes] of cases) {
    const dso = core.encodeQolBytes(Uint8Array.from([core.DSO_VERSION, 0, ...bytes]));
    const url = base.replace('&ds=1', `&ds=1&dso=${dso}`);
    const r = core.parseShareUrl(url, { allowDiamondTest: false });
    const n = core.normalizeDiamondSettings(r.settings.diamond);
    const k = n.mods.kaizoGraham.params;
    console.log(`${name}: dv=${r.linkVersion} (tool ${core.DS_LINK_VERSION}); warnings ${JSON.stringify(r.warnings)}${name.startsWith('kaizo') ? `; finalSpeed=${k.finalSpeed}` : ''}`);
  }
  return 0;
}
