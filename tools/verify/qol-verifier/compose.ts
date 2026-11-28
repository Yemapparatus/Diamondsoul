// Composition check: src/core generateCombined (our Fuse adapter + our QoL engine) in BOTH orders vs
// tools/re/combo-oracle.js runCombo (original Fuse + original QoL composed): A = Fuse->QoL, B = QoL->Fuse.
// Usage: vite-node compose.ts -- [fuseEngine=direct|ui] [maxCases]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { CombinedSettings, QolSettings } from '../../../src/engines/types';
import { applyCombinedPreset, generateCombined, clampQolStat, QOL_STAT_KEYS } from '../../../src/core';
import { createFuseEngine } from '../../../src/engines/fuse/index';
import { relink } from '../../../src/engines/fuse/relink/index';
import { createQolEngine, toOriginalQolState } from '../../../src/engines/qol';
import { S, sfc32, randomSettings, diffSummary, sha1, all, QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS, FLAG_KEYS, SHANOA_STATS } from './common';

const require = createRequire(import.meta.url);
const combo = require('../../re/combo-oracle.js');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const ROM = process.env.AOS_ROM!;
const fuseEngineName = (process.argv[2] || 'direct') as 'direct' | 'ui';
const maxCases = Number(process.argv[3] || 1e9);

function inRangeStats(s: QolSettings): QolSettings {
  for (const k of QOL_STAT_KEYS) s.startingStats[k] = clampQolStat(k, s.startingStats[k]);
  return s;
}

async function main() {
  const rom = new Uint8Array(fs.readFileSync(ROM));
  const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
  const engines = { fuse: await createFuseEngine({ bundleText, relink }), qol: createQolEngine() };
  const r = sfc32(0xc0b0);
  const everything = (): QolSettings => {
    const s = S({ muteBGM: true, character: 'shanoa', startingStats: { ...SHANOA_STATS }, minaHeal: 2, hammerShop: 2 });
    for (const k of FLAG_KEYS) (s as any)[k] = true;
    s.equipmentBans = { weapons: all(QOL_WEAPONS), armor: all(QOL_ARMOR) };
    s.soulBans = { red: all(QOL_RED_SOULS), blue: all(QOL_BLUE_SOULS), yellow: all(QOL_YELLOW_SOULS) };
    return s;
  };
  const presets = ['SpicyNormal', 'AreaExpert', 'DoorAllBosses', 'SGLive2022', 'SGLive2024_Dracula', 'CopperSoul2026'];
  const seeds = [7, -424242];
  const cases: Array<{ id: string; preset: string; seed: number; qol: QolSettings }> = [];
  for (const preset of presets) for (const seed of seeds) {
    cases.push({ id: `${preset}/${seed}/everything`, preset, seed, qol: everything() });
    cases.push({ id: `${preset}/${seed}/random`, preset, seed, qol: inRangeStats(randomSettings(r)) });
  }
  let fails = 0, n = 0;
  for (const c of cases.slice(0, maxCases)) {
    const t0 = Date.now();
    const res = await combo.runCombo({ engine: 'real', rom, fuse: { preset: c.preset, seed: c.seed }, qol: toOriginalQolState(c.qol), fuseEngine: fuseEngineName });
    const { A, B } = res.bytes;
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      const s: CombinedSettings = { ...applyCombinedPreset(`fuse:${c.preset}`), order };
      s.fuse.seed = c.seed;
      s.qol = c.qol;
      s.patches = { mode: 'none' };
      s.diamond = null;
      let d: string;
      try {
        const out = await generateCombined(rom, s, engines);
        d = diffSummary(out.rom, order === 'fuse-then-qol' ? A : B);
      } catch (e: any) { d = 'ours threw: ' + e.message; }
      n++;
      if (d) { fails++; console.log(`FAIL ${c.id} ${order}: ${d}`); }
    }
    console.log(`${c.id}: A=${sha1(A).slice(0, 10)} B=${sha1(B).slice(0, 10)} ${((Date.now() - t0) / 1000).toFixed(0)}s fails=${fails}`);
  }
  console.log(`DONE compose fuseEngine=${fuseEngineName} comparisons=${n} fails=${fails}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
