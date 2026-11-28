// Preset naming, patch order and the compatibility advice (verifier findings UI-PRESET-1, UI-PRESET-2,
// UI-COMPAT-1, CV-7). No ROM needed: the pipeline runs with fake engines here; tests/pipeline.test.ts checks the
// same labels and file names on the real ROM against the original tools.

import { describe, it, expect } from 'vitest';
import type { Bytes, CombinedSettings, FuseEngine, FuseGenerateRequest, QolEngine } from '../src/engines/types';
import {
  COMBINED_PRESETS,
  FUSE_PRESETS,
  FUSE_VERSION,
  QOL_PRESETS,
  analyzeCompatibility,
  describeCombinedPreset,
  expectedOutputName,
  fuseChecksum,
  generateCombined,
  matchCombinedPreset,
  matchingCombinedPresets,
  normalizeFuseOptions,
  parseShareUrl,
  encodeShareQuery,
} from '../src/core';
import { plainPreset } from './helpers/plain-preset';

const fakeFuse: FuseEngine = {
  version: FUSE_VERSION,
  bundleSha256: 'f'.repeat(64),
  checksum: (rom) => fuseChecksum(rom),
  async generate(req: FuseGenerateRequest) {
    return { rom: req.rom.slice(), filename: `aosrand_${req.settings.seed}.gba`, spoiler: ['Fuse log'], warnings: [] };
  },
};
const fakeQol: QolEngine = { patch: (rom: Bytes) => rom.slice() };
const engines = { fuse: fakeFuse, qol: fakeQol };
const rom = new Uint8Array(64);
const presetLine = (spoiler: string) => spoiler.split('\n').find((l) => l.startsWith('Preset: '));

/** Fuse presets with exactly the same 41 option values, grouped (docs/re/fuse-settings.json). */
function identicalFusePresets(): string[][] {
  const groups = new Map<string, string[]>();
  for (const p of FUSE_PRESETS) {
    const k = JSON.stringify(normalizeFuseOptions(p.options));
    groups.set(k, [...(groups.get(k) ?? []), p.name]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

// ---------------------------------------------------------------------------------------------------------
describe('UI-PRESET-1: presets with identical settings (Fuse SGLive2021 = Tournament2022)', () => {
  it('the data really has this one pair, and both entries say so in their labels', () => {
    expect(identicalFusePresets()).toEqual([['SGLive2021', 'Tournament2022']]);
    const a = COMBINED_PRESETS.find((p) => p.id === 'fuse:SGLive2021')!;
    const b = COMBINED_PRESETS.find((p) => p.id === 'fuse:Tournament2022')!;
    expect(a.sameAs).toEqual(['fuse:Tournament2022']);
    expect(b.sameAs).toEqual(['fuse:SGLive2021']);
    expect(a.label).toBe('Fuse: SGLive2021 (same as Tournament2022)');
    expect(b.label).toBe('Fuse: Tournament2022 (same as SGLive2021)');
    for (const p of COMBINED_PRESETS) if (p !== a && p !== b) expect(p.sameAs, p.id).toEqual([]);
  });

  it('the preset the user picked is kept while the settings still match it', () => {
    const s = plainPreset('fuse:Tournament2022');
    expect(matchCombinedPreset(s, 'fuse:Tournament2022')!.id).toBe('fuse:Tournament2022');
    expect(matchCombinedPreset(s, 'fuse:SGLive2021')!.id).toBe('fuse:SGLive2021');
    expect(matchingCombinedPresets(s).map((p) => p.id)).toEqual(['fuse:SGLive2021', 'fuse:Tournament2022']);
    // without a pick (a loaded link) the first match is used; its label still names the twin
    expect(matchCombinedPreset(s)!.id).toBe('fuse:SGLive2021');
    // a pick that no longer matches (after an edit) is ignored
    expect(matchCombinedPreset(s, 'IronSoul')!.id).toBe('fuse:SGLive2021');
    expect(matchCombinedPreset(s, 'no-such-preset')!.id).toBe('fuse:SGLive2021');
    const edited = { ...s, fuse: { ...s.fuse, options: { ...s.fuse.options, music: 'RandomSafe' } } };
    expect(matchCombinedPreset(edited, 'fuse:Tournament2022')).toBeNull();
    // the share link carries options, not the preset id: a loaded link matches both entries again
    expect(matchingCombinedPresets(parseShareUrl(encodeShareQuery(s)).settings).map((p) => p.id)).toEqual(['fuse:SGLive2021', 'fuse:Tournament2022']);
  });

  it('the spoiler names the picked preset (generateCombined opts.presetId)', async () => {
    const s = plainPreset('fuse:Tournament2022');
    s.fuse.seed = 9;
    const picked = await generateCombined(rom, s, engines, { presetId: 'fuse:Tournament2022' });
    expect(presetLine(picked.spoiler)).toBe('Preset: Fuse: Tournament2022 (same as SGLive2021)');
    const linked = await generateCombined(rom, s, engines);
    expect(presetLine(linked.spoiler)).toBe('Preset: Fuse: SGLive2021 (same as Tournament2022)');
    const stale = await generateCombined(rom, { ...s, fuse: { ...s.fuse, options: { ...s.fuse.options, music: 'RandomSafe' } } }, engines, { presetId: 'fuse:Tournament2022' });
    expect(presetLine(stale.spoiler)).toBe('Preset: Custom settings');
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('UI-PRESET-2: the patch order is part of a preset', () => {
  it('every preset applies the QoL patch first (the default since 2026-10-20)', () => {
    for (const p of COMBINED_PRESETS) expect(p.order, p.id).toBe('qol-then-fuse');
    expect(plainPreset('CopperSoul2026').order).toBe('qol-then-fuse');
  });

  it('a ruleset with Fuse first is custom settings, labelled with the preset it reorders', () => {
    for (const p of COMBINED_PRESETS.filter((x) => x.qolPreset !== null)) {
      const s: CombinedSettings = { ...plainPreset(p.id), order: 'fuse-then-qol' };
      expect(matchCombinedPreset(s), p.id).toBeNull();
      expect(matchCombinedPreset(s, p.id), p.id).toBeNull();
      expect(matchingCombinedPresets(s)).toEqual([]);
      // a preset with its own DiamondSoul layer first; CopperSoul 2026 ignores the layer, so it also matches DVD Coppersoul's
      expect(matchingCombinedPresets(s, { ignoreOrder: true }).map((x) => x.id)).toEqual(p.id === 'DVDCoppersoul' ? [p.id, 'CopperSoul2026'] : [p.id]);
      const d = describeCombinedPreset(s, p.id);
      expect(d.preset).toBeNull();
      expect(d.reordered!.id).toBe(p.id);
      expect(d.label).toBe(`Custom settings (${p.label} with Fuse first)`);
      // back in the preset's order it matches again
      expect(matchCombinedPreset({ ...s, order: 'qol-then-fuse' })!.id).toBe(p.id);
    }
  });

  it('with the QoL patch off the order does not matter (Fuse-only presets)', () => {
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      const s = { ...plainPreset('fuse:Area'), order };
      expect(matchCombinedPreset(s)!.id).toBe('fuse:Area');
      expect(describeCombinedPreset(s)).toEqual({ preset: COMBINED_PRESETS.find((p) => p.id === 'fuse:Area'), reordered: null, label: 'Fuse: Area' });
    }
  });

  it('the spoiler of an IronSoul seed made Fuse first does not say "Preset: IronSoul"', async () => {
    const s = plainPreset('IronSoul');
    s.fuse.seed = 2147483647;
    const a = await generateCombined(rom, s, engines, { presetId: 'IronSoul' });
    const b = await generateCombined(rom, { ...s, order: 'fuse-then-qol' }, engines, { presetId: 'IronSoul' });
    expect(presetLine(a.spoiler)).toBe('Preset: IronSoul');
    expect(a.spoiler).toContain('Patch order: QoL patch, then Fuse randomizer');
    expect(presetLine(b.spoiler)).toBe('Preset: Custom settings (IronSoul with Fuse first)');
    expect(b.spoiler).toContain('Patch order: Fuse randomizer, then QoL patch');
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('UI-COMPAT-1: weapon stat + QoL weapon bans, both orders give consistent advice', () => {
  // CopperSoul 2026 randomizer settings (weaponstat=RandomExcludeStarter) with the QoL IronSoul preset (weapon bans, auto-equip)
  const qolFirst = (): CombinedSettings => ({ ...plainPreset('CopperSoul2026'), qol: QOL_PRESETS.find((p) => p.id === 'IronSoul')!.settings });
  const fuseFirst = (): CombinedSettings => ({ ...qolFirst(), order: 'fuse-then-qol' });
  const find = (s: CombinedSettings, id: string) => analyzeCompatibility(s).find((w) => w.id === id);

  it('QoL first (the default): no warning and no order note, Fuse copies the marked names', () => {
    expect(qolFirst().order).toBe('qol-then-fuse');
    expect(analyzeCompatibility(qolFirst()).map((w) => w.id)).toEqual([]);
  });

  it('Fuse first: the warning states the trade-off of its fix, and the note names what Fuse first loses', () => {
    const w = find(fuseFirst(), 'weaponstat-equipment-bans')!;
    expect(w.severity).toBe('warning');
    expect(w.suggestion).toContain('Apply the QoL patch first to keep the marks (every preset here applies the QoL patch first)');
    expect(w.suggestion).toContain('the bans work in either order');
    expect(w.fixes.map((f) => f.label)).toEqual(['Apply QoL first (keeps the marks)']);
    const n = find(fuseFirst(), 'fuse-first-markers')!;
    expect(n.severity).toBe('info');
    expect(n.message).toContain('lose their "[X]" ban mark');
    expect(n.suggestion).toBe('Apply the QoL patch first unless you need to match Fuse-first players: every preset here applies the QoL patch first.');
    expect(n.fixes.map((f) => f.label)).toEqual(['Apply QoL first (keeps the marks)']);
    // both fixes lead back to the default, where nothing is left to say
    for (const f of [...w.fixes, ...n.fixes]) {
      expect(f.settings.order).toBe('qol-then-fuse');
      expect(analyzeCompatibility(f.settings)).toEqual([]);
    }
  });

  it('names the preset whose options are in use, and keeps the plain note when Fuse first loses nothing else', () => {
    const fq: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'fuse-then-qol' };
    const n = find(fq, 'fuse-first-markers')!;
    expect(n.message).not.toContain('[X]');
    expect(n.suggestion).toBe('Apply the QoL patch first unless you need to match Fuse-first players: the CopperSoul 2026 preset applies the QoL patch first.');
    expect(n.fixes.map((f) => f.label)).toEqual(['Apply QoL first']);
    // obfPickups + All bosses: with Fuse first the added Skula pickup stays unencoded (docs/re/combo-order.md §7)
    const obf: CombinedSettings = { ...plainPreset('fuse:SGLive2022'), qol: QOL_PRESETS[0]!.settings, order: 'fuse-then-qol' };
    const o = find(obf, 'fuse-first-markers')!;
    expect(o.message).toContain('the Skula pickup that "All bosses" adds stays unencoded');
    expect(o.fixes.map((f) => f.label)).toEqual(['Apply QoL first (encodes the Skula pickup)']);
    expect(o.suggestion).toContain('every preset here applies the QoL patch first');
    expect(find({ ...obf, order: 'qol-then-fuse' }, 'fuse-first-markers')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('CV-7: output file name', () => {
  it('expectedOutputName equals the pipeline name in every order (the QoL-first suffix is deliberate)', async () => {
    for (const id of ['CopperSoul2026', 'fuse:Area']) {
      for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
        const s = { ...plainPreset(id), order };
        s.fuse.seed = -31;
        const r = await generateCombined(rom, s, engines);
        expect(r.filename).toBe(expectedOutputName(s));
        expect(r.filename).toBe(id === 'fuse:Area' ? 'aosrand_-31.gba' : 'aosrand_-31_(csqol).gba');
        if (s.qol && order === 'qol-then-fuse') {
          expect(r.spoiler).toContain('Output file: aosrand_-31_(csqol).gba (with the QoL patch first the original tools name it aosrand_-31.gba; "_(csqol)" shows the QoL patch is in it)');
        } else expect(r.spoiler.split('\n')).toContain(`Output file: ${r.filename}`);
      }
    }
  });
});
