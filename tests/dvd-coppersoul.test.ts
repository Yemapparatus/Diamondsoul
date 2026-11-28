// The combined preset "DVD Coppersoul" (2026-10-23, the site owner's request): CopperSoul 2026 with Spiral DVD Chaos
// switched on and nothing else (no desperation snake, no palette).

import { describe, it, expect } from 'vitest';
import { appReducer, initialState, toCombined, type Action, type AppState } from '../src/app/state';
import { expectedOutputName } from '../src/core/pipeline';
import {
  COMBINED_PRESETS,
  DIAMOND_DVD_PRESET_ID,
  DIAMOND_PRESETS,
  activeDiamondMods,
  applyCombinedPreset,
  diamondIsTestBuild,
  dsMod,
  encodeShareQuery,
  matchCombinedPreset,
  matchDiamondPreset,
  normalizeDiamondSettings,
  setDiamondParam,
} from '../src/core';

const run = (s: AppState, ...actions: Action[]) => actions.reduce(appReducer, s);

describe('the combined preset "DVD Coppersoul"', () => {
  it('is CopperSoul 2026 plus Spiral DVD Chaos at its defaults, nothing else', () => {
    const p = COMBINED_PRESETS.find((x) => x.id === 'DVDCoppersoul')!;
    expect(p).toMatchObject({ label: 'DVD Coppersoul', fusePreset: 'CopperSoul2026', qolPreset: 'CopperSoul', order: 'qol-then-fuse', diamondPreset: DIAMOND_DVD_PRESET_ID, sameAs: [] });
    expect(p.palette).toBe('symphonyAlt'); // every soul preset's palette since 2026-11-08
    expect(COMBINED_PRESETS.map((x) => x.id).slice(0, 5)).toEqual(['CopperSoul2026', 'CopperSoul2024', 'IronSoul', 'DiamondSoul', 'DVDCoppersoul']);
    const cs = applyCombinedPreset('CopperSoul2026');
    const dvd = applyCombinedPreset('DVDCoppersoul');
    expect(dvd.fuse).toEqual(cs.fuse);
    expect(dvd.qol).toEqual(cs.qol);
    expect(dvd.order).toBe(cs.order);
    expect(dvd.palette).toBe(cs.palette);
    expect(activeDiamondMods(dvd.diamond)).toEqual(['chaosDvd']); // no desperation snake (chaosDesperation)
    const n = normalizeDiamondSettings(dvd.diamond);
    const defaults = Object.fromEntries(dsMod('chaosDvd')!.params.map((q) => [q.id, normalizeDiamondSettings(null).mods.chaosDvd.params[q.id]]));
    expect(n.mods.chaosDvd.params).toEqual(defaults);
    expect(n.restampMarkers).toBe(true); // its ROMs show their own naming-screen markers, not plain CopperSoul 2026's
    expect(diamondIsTestBuild(dvd.diamond)).toBe(false);
    // its DiamondSoul part is the card preset "Spiral DVD Chaos only", offered in production too
    expect(DIAMOND_PRESETS.find((x) => x.id === DIAMOND_DVD_PRESET_ID)).toMatchObject({ label: 'Spiral DVD Chaos only', devOnly: false });
    expect(matchDiamondPreset(dvd.diamond)?.id).toBe(DIAMOND_DVD_PRESET_ID);
  });

  it('is named as itself: the more specific preset wins over CopperSoul 2026, which ignores the DiamondSoul layer', () => {
    expect(matchCombinedPreset(applyCombinedPreset('DVDCoppersoul'))?.id).toBe('DVDCoppersoul');
    expect(matchCombinedPreset(applyCombinedPreset('CopperSoul2026'))?.id).toBe('CopperSoul2026');
    // a changed DVD setting is no longer DVD Coppersoul (CopperSoul 2026 with a custom layer, as before)
    const faster = applyCombinedPreset('DVDCoppersoul');
    faster.diamond = setDiamondParam(faster.diamond!, 'chaosDvd', 'speed', 100);
    expect(matchCombinedPreset(faster)?.id).toBe('CopperSoul2026');
    // picked CopperSoul 2026, then "Spiral DVD Chaos only" on the card: the settings are DVD Coppersoul's, so is the name
    expect(matchCombinedPreset(applyCombinedPreset('DVDCoppersoul'), 'CopperSoul2026')?.id).toBe('DVDCoppersoul');
    // identical twins still keep the picked one
    expect(matchCombinedPreset(applyCombinedPreset('fuse:Tournament2022'), 'fuse:Tournament2022')?.id).toBe('fuse:Tournament2022');
  });

  it('the boss gym stays on whichever preset is picked, and its ROM name ends in -DSTEST in production too', () => {
    let s = run(initialState(), { type: 'setDiamondMod', id: 'gym', enabled: true });
    s = run(s, { type: 'applyPreset', id: 'CopperSoul2026' });
    expect(activeDiamondMods(s.diamond)).toEqual(['gym']); // the ruleset's mods go, the gym stays
    expect(s.palette).toBe('symphonyAlt');
    expect(expectedOutputName(toCombined(s), { diamondTest: false })).toBe('aosrand_0_(csqol)_(ds)-DSTEST.gba');
    s = run(s, { type: 'applyPreset', id: 'DVDCoppersoul' });
    expect(activeDiamondMods(s.diamond)).toEqual(['chaosDvd', 'gym']);
    s = run(s, { type: 'applyPreset', id: 'IronSoul' });
    expect(activeDiamondMods(s.diamond)).toEqual(['gym']);
    expect(expectedOutputName(toCombined(run(initialState(), { type: 'applyPreset', id: 'CopperSoul2026' })), { diamondTest: false })).toBe('aosrand_0_(csqol).gba');
  });

  it('on the page: from the default it replaces the ruleset; leaving it untouched switches DiamondSoul off', () => {
    let s = run(initialState(), { type: 'applyPreset', id: 'DVDCoppersoul' });
    expect(activeDiamondMods(s.diamond)).toEqual(['chaosDvd']);
    expect(s.palette).toBe('symphonyAlt'); // the same palette as the ruleset's (every soul preset's since 2026-11-08)
    expect(matchCombinedPreset(toCombined(s), s.presetId)?.id).toBe('DVDCoppersoul');
    // its share link opens as the same settings
    const back = initialState('?' + encodeShareQuery(toCombined(s)));
    expect(toCombined(back)).toEqual(toCombined(s));
    expect(matchCombinedPreset(toCombined(back))?.id).toBe('DVDCoppersoul');
    // CopperSoul 2026 afterwards is plain CopperSoul 2026
    const cs = run(s, { type: 'applyPreset', id: 'CopperSoul2026' });
    expect(cs.diamond).toBeNull();
    expect(toCombined(cs)).toEqual(applyCombinedPreset('CopperSoul2026'));
    // a Fuse-only preset (no palette of its own) afterwards: the preset's palette goes with it, one the user chose stays
    expect(run(s, { type: 'applyPreset', id: 'fuse:Normal' }).palette).toBe('vanilla');
    s = run(s, { type: 'setPalette', palette: 'symphony' }, { type: 'applyPreset', id: 'fuse:Normal' });
    expect(s.palette).toBe('symphony');
    expect(s.diamond).toBeNull();
    // a soul preset sets its own
    expect(run(s, { type: 'applyPreset', id: 'CopperSoul2026' }).palette).toBe('symphonyAlt');
  });
});
