// DiamondSoul in the real pipeline (AOS_ROM; our Fuse adapter and our QoL engine, like tests/e2e.test.ts):
//   * DiamondSoul off, on with every mod off, and on with every mod switched off but its parameters changed all give
//     the golden ROM of the original tools (both orders, also with the palette mod);
//   * stand-in mods (written here, using the real core templates) write only inside the allocation map, and the
//     naming-screen markers are recomputed over the final ROM: they follow the DiamondSoul settings, the cosmetic
//     palette never changes them, and the ChecksumDisplay port reproduces Fuse's own table;
//   * the real DiamondSoul layer is loaded by the pipeline itself when none is injected.
// Nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { CombinedSettings, DiamondSettings, DsModId, FuseEngine, PaletteProvider, QolEngine } from '../src/engines/types';
import {
  DS_MODS,
  dsModStatus,
  generateCombined,
  identifyRom,
  markerHash,
  markerPairsFromHash,
  readMarkerPairs,
  restampMarkers,
  setDiamondBossParam,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { DS_LAYOUT, DS_MOD_IMPLS, DS_TEMPLATES, createDiamondLayer, diamondLayer, type DsModImpl, type DsModuleTemplates } from '../src/engines/diamond/index';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { createPaletteProvider } from '../src/engines/palette/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

// ------------------------------------------------------------------------------------------------ stand-in mods
const STANDIN_TEMPLATES: Record<string, DsModuleTemplates> = {
  ...DS_TEMPLATES,
  chaosDvd: {
    format: 'diamond-templates/1',
    module: 'chaosDvd',
    layoutVersion: 1,
    sourceSha256: '',
    frameHook: { index: 5, label: 'dvd_frame' },
    symbols: { dvd_opts: '0x2000', dvd_frame: '0x2008' },
    templates: { code: { site: 'DS+0x2000', len: 20, holes: 2, hex: '0000000000000000{u32(dsram+0x200)}7047{bl(ds:core.ds_prng)}0000' } },
    expect: {},
  },
  deathSickles: {
    format: 'diamond-templates/1',
    module: 'deathSickles',
    layoutVersion: 1,
    sourceSha256: '',
    frameHook: null,
    symbols: {},
    templates: {},
    // movs r0,#0x7F / movs r0,#0x3F (docs/DIAMONDSOUL-DESIGN.md 5.3)
    expect: { masknormal: { site: '0x080BE92E', len: 2, hex: '7f20' }, maskhard: { site: '0x080BE93C', len: 2, hex: '3f20' } },
  },
};
const standIn = (id: DsModId, apply: DsModImpl['apply']): DsModImpl => ({ id, implemented: true, apply });
const STANDINS: Partial<Record<DsModId, DsModImpl>> = {
  chaosDvd: standIn('chaosDvd', (api) => {
    api.writeAt('chaosDvd', 'dvd_opts', 0, [1, (api.params.speed as number) & 255, api.rng().int(256)]);
    api.spoiler('Chaos: stand-in');
  }),
  deathSickles: standIn('deathSickles', (api) => {
    const mask = { hard: 0x3f, harder: 0x1f, hardest: 0x0f }[api.params.level as string]!;
    api.write(0x080be92e, [mask, 0x20]);
    api.write(0x080be93c, [Math.min(mask, 0x3f), 0x20]);
    api.spoiler(`Death: mask ${mask}`);
  }),
};
const standInLayer = createDiamondLayer({ templates: STANDIN_TEMPLATES, impls: DS_MOD_IMPLS.map((m) => STANDINS[m.id] ?? m) });

/**
 * Every mod (the gym too) switched off, but with every parameter changed from its default: must still leave the ROM
 * unchanged (parameters of a mod that is off write nothing). Every mod is implemented now, so "an unimplemented mod
 * switched on" (the framework-era check) has no real case left; the stand-in engine tests cover it.
 */
function allOffWithParams(): DiamondSettings {
  let d: DiamondSettings = { enabled: true };
  for (const m of DS_MODS) {
    expect(dsModStatus(m.id).implemented, m.id).toBe(true);
    for (const p of m.params) {
      if (p.locked) continue;
      if (p.kind === 'bool') d = setDiamondParam(d, m.id, p.id, !p.default);
      else if (p.kind === 'int') d = setDiamondParam(d, m.id, p.id, p.default === p.max ? p.min : p.max);
      else if (p.kind === 'choice') d = setDiamondParam(d, m.id, p.id, p.choices.find((c) => c.value !== p.default)!.value);
      else if (p.kind === 'multi') d = setDiamondParam(d, m.id, p.id, p.choices.map((c) => c.value));
      else for (const b of p.bosses) d = setDiamondBossParam(d, m.id, p.id, b, p.choices.find((c) => c.value !== p.default[b])!.value);
    }
    d = setDiamondModEnabled(d, m.id, false);
  }
  return d;
}

describe.skipIf(!HAVE_ROM)('DiamondSoul in the real pipeline (AOS_ROM)', () => {
  let rom: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  let palette: PaletteProvider;
  const golden = (JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/golden/qol.json'), 'utf8')) as { onFuse: Any[] }).onFuse;

  /** Fuse runs once per input and settings; each caller gets its own copy. */
  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(rom);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    palette = createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', file))) });
  });

  const settingsFor = (order: CombinedSettings['order'], diamond: DiamondSettings | null, pal = false): CombinedSettings => ({
    ...plainPreset('CopperSoul2026'),
    order,
    diamond,
    ...(pal ? { palette: 'symphony' as const } : {}),
  });

  for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
    it(`${order}: DiamondSoul off / on with no mod / on with every mod off but its parameters changed = the golden ROM (also with the palette)`, async () => {
      const g = golden.find((x) => x.fusePreset === 'CopperSoul2026' && x.qolPreset === 'CopperSoul' && x.seed === 0)!;
      const want = order === 'fuse-then-qol' ? g.output.sha1 : g.reverseOrder.sha1;
      const off = await generateCombined(rom, settingsFor(order, null), { fuse, qol }, { identity });
      expect(sha1(off.rom)).toBe(want);
      for (const d of [{ enabled: true }, allOffWithParams()]) {
        // the injected real layer and the lazily loaded one
        const a = await generateCombined(rom, settingsFor(order, d), { fuse, qol, diamond: diamondLayer }, { identity, diamondTest: true });
        const b = await generateCombined(rom, settingsFor(order, d), { fuse, qol }, { identity, diamondTest: true });
        expect(sha1(a.rom)).toBe(want);
        expect(sha1(b.rom)).toBe(want);
        expect(a.filename).toBe(off.filename);
      }
      const palOff = await generateCombined(rom, settingsFor(order, null, true), { fuse, qol, palette }, { identity });
      const palOn = await generateCombined(rom, settingsFor(order, allOffWithParams(), true), { fuse, qol, palette }, { identity, diamondTest: true });
      expect(sha1(palOn.rom)).toBe(sha1(palOff.rom));
    });
  }

  for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
    it(`${order}: stand-in mods write only inside the allocation map; the markers follow DiamondSoul, never the palette`, async () => {
      let d: DiamondSettings = setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, 'chaosDvd', true), 'deathSickles', true);
      const base = await generateCombined(rom, settingsFor(order, null), { fuse, qol }, { identity });
      const ds = await generateCombined(rom, settingsFor(order, d), { fuse, qol, diamond: standInLayer }, { identity });
      expect(ds.filename).toBe(base.filename.replace('.gba', '_(ds).gba'));
      // every changed byte is in an allocated range (slots, sites) or the marker table
      const allowed: [number, number][] = [
        ...Object.values(DS_LAYOUT.modules).flatMap((m) => m.rom.map((r) => [r.start - GBA, r.endExclusive - GBA] as [number, number])),
        ...Object.values(DS_LAYOUT.sites).map((r) => [r.start - GBA, r.endExclusive - GBA] as [number, number]),
        [0x701400, 0x701430],
      ];
      let changed = 0;
      for (let i = 0; i < rom.length; i++) {
        if (ds.rom[i] === base.rom[i]) continue;
        changed++;
        expect(allowed.some(([a, b]) => i >= a && i < b), (i + GBA).toString(16)).toBe(true);
      }
      expect(changed).toBeGreaterThan(900);
      const lines = ds.spoiler.split('\n');
      expect(lines).toContain('Naming-screen markers: recomputed over the final ROM (palette colors excluded)');
      expect(lines).toContain('  Death: mask 63');
      // the table is Fuse's algorithm over the final ROM, and it differs from the plain ROM's
      const pairs = readMarkerPairs(ds.rom);
      expect(pairs).toEqual(markerPairsFromHash(markerHash(ds.rom, rom)));
      expect(pairs).not.toEqual(readMarkerPairs(base.rom));
      // same DiamondSoul settings with the palette mod: identical markers; the ROMs differ only in palette bytes
      const pal = await generateCombined(rom, settingsFor(order, d, true), { fuse, qol, diamond: standInLayer, palette }, { identity });
      expect(readMarkerPairs(pal.rom)).toEqual(pairs);
      const patched = await palette.patchedClean('symphony', rom);
      for (let i = 0; i < rom.length; i++) if (pal.rom[i] !== ds.rom[i]) expect(patched[i] !== rom[i], (i + GBA).toString(16)).toBe(true);
      // another gameplay setting: other markers; markers off: Fuse's (or QoL-first) table stays
      d = setDiamondParam(d, 'deathSickles', 'level', 'harder');
      const harder = await generateCombined(rom, settingsFor(order, d), { fuse, qol, diamond: standInLayer }, { identity });
      expect(readMarkerPairs(harder.rom)).not.toEqual(pairs);
      const keep = await generateCombined(rom, settingsFor(order, { ...d, restampMarkers: false }), { fuse, qol, diamond: standInLayer }, { identity });
      expect(readMarkerPairs(keep.rom)).toEqual(readMarkerPairs(base.rom));
      expect(keep.spoiler).toContain('DiamondSoul settings: Spiral DVD Chaos, Hard-mode Death (Sickle rate: Harder: one per 32 frames); naming-screen markers not recomputed');
    });
  }

  it('the ChecksumDisplay port reproduces the table Fuse wrote (Fuse alone; QoL first, where Fuse runs last)', async () => {
    const alone = await generateCombined(rom, plainPreset('fuse:Normal'), { fuse, qol }, { identity });
    const copy = alone.rom.slice();
    const r = restampMarkers(copy, rom);
    expect(r.written).toBe(true);
    expect(r.changed).toBe(false);
    expect(Buffer.from(copy).equals(Buffer.from(alone.rom))).toBe(true);
    const qf = await generateCombined(rom, settingsFor('qol-then-fuse', null), { fuse, qol }, { identity });
    const c2 = qf.rom.slice();
    expect(restampMarkers(c2, rom).changed).toBe(false);
    // Fuse first: the QoL patch ran after Fuse, so the recomputed markers now include the QoL settings
    const fq = await generateCombined(rom, settingsFor('fuse-then-qol', null), { fuse, qol }, { identity });
    expect(restampMarkers(fq.rom.slice(), rom).changed).toBe(true);
  });
});
