// DiamondSoul Graham always faster (mod "grahamSpeed", docs/DIAMONDSOUL-DESIGN.md 3.9), RETIRED as a switch on
// 2026-10-22: Graham's speed-up is Kaizo Graham's final form (+25 %; tests/diamond-kaizoGraham.test.ts). Its data in
// the shared speed module (Graham's forced class, written by the module owner's applyModule, mods/enemySpeed.ts) stays
// in the code, as Double Balore (second round)'s did; here:
//   * the registry entry (link code 12, list item 12, its parameter) stays, retired: never on, in no preset (its test
//     preset is gone), no exclusion with Kaizo Graham any more; list item 12 is delivered by Kaizo Graham;
//   * settings that switch it on write nothing, alone or with the speed roll (Graham keeps class 0: the roll never
//     changes him); Graham's rules are still in every speed build's block;
//   * with AOS_ROM: settings with it on leave pipeline outputs byte-identical.
// (The emulator runs of Graham +50 % / +100 % are tools/emu/scripts/enemySpeed-smoke.mjs's graham part, on ROMs built
// before the retirement.)

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DiamondSettings } from '../src/engines/types';
import {
  DIAMOND_PRESETS,
  DS_LIST_ITEMS,
  activeDiamondMods,
  dsMod,
  generateCombined,
  identifyRom,
  normalizeDiamondSettings,
  setDiamondModEnabled,
  setDiamondParam,
} from '../src/core';
import { DS_TEMPLATES, diamondLayer, dsRng, hexBytes } from '../src/engines/diamond/index';
import { GRAHAM_ID, SPC, SPEED_ENEMY_COUNT, SPEED_GATES, enemyNamePointer, rollSpeedClasses, stringRecord } from '../src/engines/diamond/mods/enemySpeed';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const T = DS_TEMPLATES.enemySpeed!;
const CONFIG = 0x087b0000 + parseInt(T.symbols.spd_config!, 16);

const grahamOn = (percent?: string, d: DiamondSettings = { enabled: true }): DiamondSettings => {
  let s = setDiamondModEnabled(d, 'grahamSpeed', true);
  if (percent) s = setDiamondParam(s, 'grahamSpeed', 'percent', percent);
  return s;
};
const classes = (rom: Uint8Array) => [...rom.subarray(CONFIG - GBA + SPC.class, CONFIG - GBA + SPC.class + SPEED_ENEMY_COUNT)];

function synthetic(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  rom.set(hexBytes(T.expect.speedcall!.hex), 0x08000b96 - GBA);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.framehook!.hex), 0x043104);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.inputstamp!.hex), 0x0009a0);
  for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
    const at = 0x080f6000 + id * 16;
    rom.set(stringRecord([...`E${id.toString(16)}`].map((c) => c.charCodeAt(0))), at - GBA);
    new DataView(rom.buffer).setUint32(enemyNamePointer(id) - GBA, at, true);
  }
  return rom;
}

/** Applies to a fresh synthetic ROM, passed as the clean ROM too (its trampoline slot is compared with it). */
function applySynthetic(d: DiamondSettings, ctx: { seed: number }) {
  const rom = synthetic();
  return diamondLayer.apply(rom, d, { ...ctx, cleanRom: rom });
}

describe('Graham always faster: retired (2026-10-22)', () => {
  it('its registry entry stays (link code 12, list item 12, its parameter) but it is retired: never on, in no preset, no exclusion', () => {
    const def = dsMod('grahamSpeed')!;
    expect(def).toMatchObject({ code: 12, listItem: 12, group: 'bosses', modules: ['enemySpeed'], gymTargets: ['graham'], design: '3.9' });
    expect(def.retired).toMatch(/retired on 2026-10-22: Graham's challenge is Kaizo Graham \(his final form at \+25% speed\) now/);
    expect(def.excludedBy).toBeUndefined();
    expect(def.params.map((p) => p.id)).toEqual(['percent']);
    // list item 12 ("Graham always +Speed?") is Kaizo Graham's final form now
    expect(DS_LIST_ITEMS.find((x) => x.item === 12)!.mods).toEqual(['kaizoGraham']);
    const on = grahamOn('100');
    expect(normalizeDiamondSettings(on).mods.grahamSpeed).toEqual({ enabled: false, params: { percent: '50' } });
    expect(activeDiamondMods(on)).toEqual([]);
    for (const p of DIAMOND_PRESETS) expect(activeDiamondMods(p.settings()), p.id).not.toContain('grahamSpeed');
    expect(DIAMOND_PRESETS.map((p) => p.id)).not.toContain('test-graham-speed');
    // nothing excludes Kaizo Graham any more: both "on" leave Kaizo Graham on
    expect(activeDiamondMods(setDiamondModEnabled(grahamOn(), 'kaizoGraham', true))).toEqual(['kaizoGraham']);
  });

  it('settings that still switch it on write nothing; with the speed roll Graham keeps class 0 and no Graham line', () => {
    const rom = synthetic();
    const alone = diamondLayer.apply(rom, grahamOn('75'), { seed: 1, cleanRom: rom });
    expect(alone.writes).toEqual([]);
    expect(alone.rom).toBe(rom);
    for (const seed of [1, 2, 3, 42]) {
      let d = setDiamondModEnabled({ enabled: true }, 'enemySpeed', true);
      d = setDiamondParam(d, 'enemySpeed', 'profile', 'wild');
      const withRoll = applySynthetic(grahamOn('50', d), { seed });
      const roll = applySynthetic(d, { seed });
      expect(Buffer.from(withRoll.rom).equals(Buffer.from(roll.rom)), `seed ${seed}`).toBe(true);
      expect(rollSpeedClasses('wild', (id) => dsRng(`enemySpeed/type/${id}`, seed))[GRAHAM_ID]).toBe(0);
      expect(classes(withRoll.rom)[GRAHAM_ID]).toBe(0);
      expect(withRoll.spoiler.some((l) => /^ {2}Graham: always/.test(l))).toBe(false);
    }
  });

  it("Graham's rules stay in every speed build's block (his fighting forms gated: intro, killing hit and defeat blocked)", () => {
    const r = applySynthetic(setDiamondModEnabled({ enabled: true }, 'enemySpeed', true), { seed: 1 });
    const b = r.rom.subarray(CONFIG - GBA, CONFIG - GBA + SPC.size);
    const gi = SPEED_GATES.findIndex((g) => g.owner === GRAHAM_ID);
    expect([...b.subarray(SPC.gate + SPC.gateSize * gi, SPC.gate + SPC.gateSize * gi + 5)]).toEqual([GRAHAM_ID, 3, 0x01, 0xe0, 0xf0]);
  });
});

describe.skipIf(!HAVE_ROM)('Graham always faster on the real ROM (AOS_ROM): retired', () => {
  it('settings with it on leave a pipeline output byte-identical (no _(ds))', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const identity = identifyRom(clean);
    const fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    const qol = createQolEngine();
    const cs = plainPreset('CopperSoul2026');
    cs.fuse.seed = 424242;
    const base = await generateCombined(clean, { ...cs, diamond: null }, { fuse, qol }, { identity });
    const r = await generateCombined(clean, { ...cs, diamond: grahamOn('100') }, { fuse, qol }, { identity, diamondTest: false });
    expect(Buffer.from(r.rom).equals(Buffer.from(base.rom))).toBe(true);
    expect(r.filename).toBe(base.filename);
  }, 600_000);
});
