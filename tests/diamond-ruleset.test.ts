// The DiamondSoul ruleset (the user's decisions after the play-test of 2026-10-20, restructured on 2026-10-22;
// docs/DIAMONDSOUL.md "DiamondSoul rules"): the combined preset "DiamondSoul" (Fuse IronSoul +
// weaponstat=RandomExcludeStarter, QoL IronSoul, QoL first, the Symphony of the Colors (Masked Dedede’s version) palette, the DiamondSoul layer
// with exactly the ruleset's 16 mods: the armor per kill since 2026-10-24), the matching DiamondSoul-card preset "DiamondSoul ruleset", preset matching
// (the palette not compared), the share link round trip, the spoiler header and the page. With AOS_ROM: the production
// ROM through the real pipeline (Fuse, QoL, the palette, DiamondSoul with fusecv's bundled Kaizo Graham file).

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import type { Bytes, CombinedSettings, DiamondLayer, DsBoss, DsModId, FuseEngine, FuseGenerateRequest, QolEngine } from '../src/engines/types';
import {
  COMBINED_PRESETS,
  DIAMOND_PRESETS,
  DIAMOND_RULESET_PRESET_ID,
  DS_BOSS_IDS,
  DS_MODS,
  FUSE_PRESETS,
  FUSE_VERSION,
  QOL_PRESETS,
  activeDiamondMods,
  analyzeCompatibility,
  applyCombinedPreset,
  applyDiamondPreset,
  applyDiamondRuleset,
  arenaView,
  choiceLabel,
  describeCombinedPreset,
  diamondIsTestBuild,
  encodeShareQuery,
  encodeShareUrl,
  fuseChecksum,
  generateCombined,
  identifyRom,
  isDiamondRuleset,
  matchCombinedPreset,
  matchDiamondPreset,
  matchingCombinedPresets,
  normalizeDiamondSettings,
  normalizeFuseOptions,
  normalizeQolSettings,
  parseShareUrl,
  setDiamondModEnabled,
  setDiamondParam,
  setRestampMarkers,
} from '../src/core';
import { App } from '../src/app/App';
import { DiamondCard } from '../src/app/components/DiamondCard';
import { SetupCard } from '../src/app/components/SetupCard';
import { appReducer, initialState, toCombined, type Action, type AppState } from '../src/app/state';
import { addRelinkPatchFile } from '../src/engines/diamond/relinkAdapter';
import { createPaletteProvider } from '../src/engines/palette/index';
import { createFuseEngine } from '../src/engines/fuse/index';
import { createQolEngine } from '../src/engines/qol/index';

const ROOT = path.resolve(__dirname, '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const KAIZO_TAR = path.join(ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
const PALETTE_BPS = path.join(ROOT, 'vendor/palettes/symphony-of-the-colors-v1.0.bps');

const run = (s: AppState, ...actions: Action[]) => actions.reduce(appReducer, s);
const ruleset = () => applyCombinedPreset('DiamondSoul');
const presetLine = (spoiler: string) => spoiler.split('\n').find((l) => l.startsWith('Preset: '));

/** The mods of the ruleset, in registry order (the user's decisions of 2026-10-20, restructured on 2026-10-22; the armor per kill since 2026-10-24). */
const RULESET_MODS: DsModId[] = [
  'chaosDvd',
  'chaosDesperation',
  'enemySpeed',
  'creakingSkull',
  'manticore',
  'greatArmor',
  'bigGolem',
  'doubleHeadhunter',
  'deathSickles',
  'deathPhase2Sickles',
  'legionCorpses',
  'doubleBaloreTogether',
  'kaizoGraham',
  'juliusTwin',
  'weaponPerKill',
  'armorPerKill',
];
/** Not in the ruleset: the retired switches (never on), the test build's gym, Curse damage (its own switch; the
 *  ruleset keeps the game's 25 %, the site owner's decision of 2026-10-25), Curse of Scimitar (its own switch, 2026-10-28),
 *  JB-X and Headhunter: all forms at once (their own switches, 2026-11-07; the ruleset keeps Double Headhunter). */
const NOT_IN_RULESET: DsModId[] = ['roomEffects', 'swarms', 'deathPhase2Double', 'deathPhase2Speed', 'legion', 'balore', 'doubleBalore', 'grahamSpeed', 'gym', 'curseDamage', 'scimitarCurse', 'jbx', 'headhunterForms'];
/** The four bosses that always get a random swarm AND a random windy-or-bouncy arena (their challenges). */
const SWARM_AND_ARENA: DsBoss[] = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'];

// ------------------------------------------------------------------------------------------------------------
describe('the combined preset "DiamondSoul"', () => {
  it('comes right after IronSoul: IronSoul randomizer settings + weapon stats (starting weapon spared), QoL IronSoul, QoL first', () => {
    const ids = COMBINED_PRESETS.map((p) => p.id);
    expect(ids.slice(0, 4)).toEqual(['CopperSoul2026', 'CopperSoul2024', 'IronSoul', 'DiamondSoul']);
    const p = COMBINED_PRESETS[3]!;
    expect(p).toMatchObject({ label: 'DiamondSoul', fusePreset: 'IronSoul', fuseOverrides: { weaponstat: 'RandomExcludeStarter' }, qolPreset: 'IronSoul', order: 'qol-then-fuse', diamondRuleset: true, sameAs: [] });
    const s = ruleset();
    const iron = normalizeFuseOptions(FUSE_PRESETS.find((x) => x.name === 'IronSoul')!.options);
    const fuse = normalizeFuseOptions(s.fuse.options);
    expect(fuse.weaponstat).toBe('RandomExcludeStarter');
    expect(iron.weaponstat).toBe('Vanilla');
    // every other randomizer option is IronSoul's (Spiral Chaos included: the Chaos mods are built for it)
    expect({ ...fuse, weaponstat: iron.weaponstat }).toEqual(iron);
    expect(fuse.chaos).toBe('Spiral');
    // Fuse's Consumable Stats (consumstat, new in the 20260913 beta) stays off (the site owner's decision of 2026-10-24)
    expect(fuse.consumstat).toBe('Vanilla');
    expect(normalizeQolSettings(s.qol!)).toEqual(normalizeQolSettings(QOL_PRESETS.find((x) => x.id === 'IronSoul')!.settings));
    expect(s.order).toBe('qol-then-fuse');
    expect(s.patches).toEqual({ mode: 'none' });
    // the other three rulesets and the Fuse presets still leave DiamondSoul off (DVD Coppersoul sets its own one mod)
    for (const q of COMBINED_PRESETS) if (q.id !== 'DiamondSoul' && q.id !== 'DVDCoppersoul') expect(applyCombinedPreset(q.id).diamond, q.id).toBeNull();
  });

  it('turns on exactly the ruleset: the decided mods, nothing under test, production values only', () => {
    const d = ruleset().diamond!;
    expect(d.enabled).toBe(true);
    expect(activeDiamondMods(d)).toEqual(RULESET_MODS);
    expect(RULESET_MODS).toHaveLength(16);
    for (const id of NOT_IN_RULESET) expect(activeDiamondMods(d), id).not.toContain(id);
    // every mod is either in the ruleset or retired (or the gym, Curse damage, Curse of Scimitar or JB-X)
    expect(DS_MODS.filter((m) => !RULESET_MODS.includes(m.id) && !m.retired && !NOT_IN_RULESET.includes(m.id)).map((m) => m.id)).toEqual([]);
    expect(diamondIsTestBuild(d)).toBe(false);
    // no test-only parameter or choice: a production normalization changes nothing
    expect(normalizeDiamondSettings(d, { allowTest: false })).toEqual(normalizeDiamondSettings(d));
    expect(normalizeDiamondSettings(d).restampMarkers).toBe(true);
    const n = normalizeDiamondSettings(d).mods;
    // speed rolls: regular enemy types (the four shared boss types with their boss), the wild share, the +Sp / -Sp tag
    expect(n.enemySpeed.params).toMatchObject({ profile: 'wild', includeBosses: false, tag: 'text' });
    // Double Headhunter: the copy with 100% of her HP, right after her intro, one orb and one soul
    expect(n.doubleHeadhunter.params).toEqual({ copyHpPercent: 100, appear: 'start', singleReward: true });
    // Hard-mode Death at the current default rate (the hard-mode rate), and his sickles in his second form every 128
    // frames (the normal-mode rate, since 2026-11-06; the mod's own default stays 64)
    expect(n.deathSickles.params).toEqual({ level: 'hard' });
    expect(n.deathPhase2Sickles.params).toEqual({ rate: '128' });
    // Legion: corpses with 500 HP, all three lasers at the first break
    expect(n.legionCorpses.params).toEqual({ corpseHp: 500, earlyLasers: true });
    // Double Balore (stacked): the second one with 100% of his HP, the game's eye-beam rate
    expect(n.doubleBaloreTogether.params).toMatchObject({ copyHpPercent: 100, placement: 'stacked', throttle: 'off' });
    // Kaizo Graham, fusecv's final version, its final form at +25 %
    expect(n.kaizoGraham.params).toEqual({ variant: 'final', finalSpeed: '25' });
    // the second Julius: 500 HP when he spawns (the exception to the 100 % copy rule), at Julius's 500 HP
    expect(n.juliusTwin.params).toMatchObject({ mode: 'twin', threshold: 500, twinHp: 500 });
    // Spiral DVD Chaos, the desperation snake and the weapon and armor per kill at their defaults (both by boss since
    // 2026-10-24)
    expect([n.weaponPerKill.params.order, n.armorPerKill.params.order]).toEqual(['byBoss', 'byBoss']);
    for (const id of ['chaosDvd', 'chaosDesperation', 'weaponPerKill', 'armorPerKill'] as const) {
      const def = DS_MODS.find((m) => m.id === id)!;
      for (const p of def.params) expect(n[id].params[p.id], `${id}.${p.id}`).toEqual(p.default);
    }
  });

  it('Creaking Skull, Manticore, Great Armor and Big Golem always get a random swarm AND a random windy-or-bouncy arena; no other boss gets either', () => {
    const view = arenaView(ruleset().diamond);
    for (const b of DS_BOSS_IDS) {
      const v = view.find((x) => x.boss === b)!;
      if (SWARM_AND_ARENA.includes(b)) {
        expect(v.roomEffect, b).toBe('random');
        expect(v.effectOwner, b).not.toBeNull();
        expect(v.swarm?.kind, b).toBe('random');
      } else {
        expect(v.roomEffect, b).toBe('off');
        expect(v.swarm, b).toBeNull();
      }
    }
    // the owners: each boss's own challenge, 3 alive at once, 8 room slots kept free
    expect(view.filter((v) => SWARM_AND_ARENA.includes(v.boss)).map((v) => [v.boss, v.effectOwner, v.swarmOwner, v.swarm?.maxAlive, v.swarm?.reserve])).toEqual(
      SWARM_AND_ARENA.map((b) => [b, b, b, 3, 8]),
    );
  });

  it('matches only with the ruleset: an edit, markers off or the QoL patch first make custom settings; the DEBUG gym does not', () => {
    const s = ruleset();
    expect(matchCombinedPreset(s)!.id).toBe('DiamondSoul');
    expect(matchingCombinedPresets(s).map((p) => p.id)).toEqual(['DiamondSoul']);
    expect(describeCombinedPreset(s).label).toBe('DiamondSoul');
    expect(isDiamondRuleset(s.diamond)).toBe(true);
    // the same randomizer and QoL settings without the layer, or with another DiamondSoul setting, are custom
    expect(matchCombinedPreset({ ...s, diamond: null })).toBeNull();
    expect(matchCombinedPreset({ ...s, diamond: { ...s.diamond!, enabled: false } })).toBeNull();
    // a retired switch switched on stays off, so nothing changes
    for (const id of ['grahamSpeed', 'balore', 'roomEffects', 'deathPhase2Double'] as const) expect(matchCombinedPreset({ ...s, diamond: setDiamondModEnabled(s.diamond, id, true) })!.id, id).toBe('DiamondSoul');
    expect(matchCombinedPreset({ ...s, diamond: setDiamondModEnabled(s.diamond, 'legionCorpses', false) })).toBeNull();
    expect(matchCombinedPreset({ ...s, diamond: setDiamondParam(s.diamond, 'creakingSkull', 'roomEffect', 'off') })).toBeNull();
    expect(matchCombinedPreset({ ...s, diamond: setDiamondParam(s.diamond, 'manticore', 'swarm', 'ghost') })).toBeNull();
    expect(matchCombinedPreset({ ...s, diamond: setDiamondParam(s.diamond, 'enemySpeed', 'profile', 'mild') })).toBeNull();
    // the palette is cosmetic: never compared (Vanilla is still the DiamondSoul preset)
    expect(s.palette).toBe('symphonyAlt');
    expect(matchCombinedPreset({ ...s, palette: 'vanilla' })!.id).toBe('DiamondSoul');
    expect(matchCombinedPreset({ ...s, diamond: setRestampMarkers(s.diamond, false) })).toBeNull();
    expect(describeCombinedPreset({ ...s, diamond: null }).label).toBe('Custom settings');
    // weapon stats Vanilla: IronSoul's randomizer settings, so it is IronSoul (which never compares the layer)
    expect(matchCombinedPreset({ ...s, fuse: { ...s.fuse, options: { ...s.fuse.options, weaponstat: 'Vanilla' } } })!.id).toBe('IronSoul');
    // Fuse first (the ruleset applies the QoL patch first): custom settings named after the ruleset
    expect(describeCombinedPreset({ ...s, order: 'fuse-then-qol' }).label).toBe('Custom settings (DiamondSoul with Fuse first)');
    // a dev build's DEBUG gym does not change the match (the output is a -DSTEST build, said elsewhere)
    expect(matchCombinedPreset({ ...s, diamond: setDiamondModEnabled(s.diamond, 'gym', true) })!.id).toBe('DiamondSoul');
    // the card preset
    expect(matchDiamondPreset(s.diamond)!.id).toBe(DIAMOND_RULESET_PRESET_ID);
  });

  it('applying it keeps the seed, Mute BGM and the gym, sets the Symphony alternate palette, and replaces any other DiamondSoul settings; other presets keep the layer and the palette', () => {
    const base = applyCombinedPreset('CopperSoul2026');
    base.fuse.seed = 4242;
    base.qol!.muteBGM = true;
    base.palette = 'vanilla';
    base.diamond = setDiamondParam(setDiamondModEnabled(applyDiamondPreset('test'), 'gym', true), 'gym', 'god', true);
    base.diamond = setRestampMarkers(base.diamond, false);
    const s = applyCombinedPreset('DiamondSoul', base);
    expect(s.fuse.seed).toBe(4242);
    expect(s.qol!.muteBGM).toBe(true);
    expect(s.palette).toBe('symphonyAlt');
    const n = normalizeDiamondSettings(s.diamond);
    expect(n.mods.gym).toMatchObject({ enabled: true, params: expect.objectContaining({ god: true }) });
    expect(n.restampMarkers).toBe(true);
    expect(activeDiamondMods(s.diamond)).toEqual([...RULESET_MODS, 'gym']);
    expect(matchCombinedPreset(s)!.id).toBe('DiamondSoul');
    // picking another ruleset afterwards keeps the DiamondSoul settings; that preset ignores them (and sets the same palette)
    const iron = applyCombinedPreset('IronSoul', s);
    expect(iron.diamond).toEqual(s.diamond);
    expect(iron.palette).toBe('symphonyAlt');
    expect(matchCombinedPreset(iron)!.id).toBe('IronSoul');
    // every soul preset sets the palette (2026-11-08), over the one the settings had; the Fuse-only presets keep it,
    // and without a base leave it unset (Vanilla)
    expect(COMBINED_PRESETS.filter((p) => p.palette).map((p) => [p.id, p.palette])).toEqual(
      ['CopperSoul2026', 'CopperSoul2024', 'IronSoul', 'DiamondSoul', 'DVDCoppersoul'].map((id) => [id, 'symphonyAlt']),
    );
    expect(applyCombinedPreset('IronSoul', { ...s, palette: 'symphony' }).palette).toBe('symphonyAlt');
    expect(applyCombinedPreset('fuse:IronSoul', { ...s, palette: 'symphony' }).palette).toBe('symphony');
    expect(applyCombinedPreset('fuse:IronSoul').palette).toBeUndefined();
    // applyDiamondRuleset alone: the card's preset with the markers recomputed
    expect(isDiamondRuleset(applyDiamondRuleset(null))).toBe(true);
    expect(applyDiamondRuleset(null)).toEqual(applyCombinedPreset('DiamondSoul').diamond);
  });

  it('the DiamondSoul card: "DiamondSoul ruleset" is a normal preset, "DiamondSoul (test)" is the earlier dev-only set', () => {
    const r = DIAMOND_PRESETS.find((p) => p.id === DIAMOND_RULESET_PRESET_ID)!;
    expect(DIAMOND_PRESETS.map((p) => p.id).slice(0, 4)).toEqual(['off', DIAMOND_RULESET_PRESET_ID, 'dvd-chaos', 'test']);
    expect(r).toMatchObject({ label: 'DiamondSoul ruleset', devOnly: false });
    expect(r.setsGym).toBeUndefined();
    expect(DIAMOND_PRESETS.filter((p) => !p.devOnly).map((p) => p.id)).toEqual(['off', DIAMOND_RULESET_PRESET_ID, 'dvd-chaos']);
    expect(activeDiamondMods(applyDiamondPreset(DIAMOND_RULESET_PRESET_ID))).toEqual(RULESET_MODS);
    expect(matchDiamondPreset(applyDiamondPreset(DIAMOND_RULESET_PRESET_ID))!.id).toBe(DIAMOND_RULESET_PRESET_ID);
    // the card's preset keeps the user's marker choice; the combined preset needs the markers recomputed
    const noMarkers = setRestampMarkers(applyDiamondPreset(DIAMOND_RULESET_PRESET_ID), false);
    expect(matchDiamondPreset(noMarkers)!.id).toBe(DIAMOND_RULESET_PRESET_ID);
    expect(isDiamondRuleset(noMarkers)).toBe(false);
    // the card's ruleset on top of IronSoul + weapon stats is the combined preset
    const iron = applyCombinedPreset('IronSoul');
    const manual: CombinedSettings = { ...iron, fuse: { ...iron.fuse, options: { ...iron.fuse.options, weaponstat: 'RandomExcludeStarter' } }, diamond: applyDiamondPreset(DIAMOND_RULESET_PRESET_ID) };
    expect(matchCombinedPreset(manual)!.id).toBe('DiamondSoul');
  });
});

// ------------------------------------------------------------------------------------------------------------
describe('the DiamondSoul ruleset: share link, spoiler header, compatibility notes, page', () => {
  it('round-trips through the share link (production and dev parse): no warning, no test record, matched again', () => {
    const s = ruleset();
    s.fuse.seed = -2147483648;
    const url = encodeShareUrl(s, 'http://localhost:5173/');
    expect(url).toMatch(/&weaponstat=RandomExcludeStarter&/);
    expect(url).toMatch(/&q=1&order=qf&ds=1&dso=[01][\w-]+&pal=soa&dv=/);
    expect(url).not.toContain('dsdbg=');
    for (const allowDiamondTest of [false, true]) {
      const back = parseShareUrl(url, { allowDiamondTest });
      expect(back.kind).toBe('combined');
      expect(back.warnings).toEqual([]);
      expect(back.settings.diamond).toEqual(s.diamond);
      expect(normalizeFuseOptions(back.settings.fuse.options)).toEqual(normalizeFuseOptions(s.fuse.options));
      expect(back.settings.fuse.seed).toBe(-2147483648);
      expect(normalizeQolSettings(back.settings.qol!)).toEqual(normalizeQolSettings(s.qol!));
      expect(back.settings.palette).toBe('symphonyAlt');
      expect(matchCombinedPreset(back.settings)!.id).toBe('DiamondSoul');
      expect(encodeShareQuery(back.settings)).toBe(encodeShareQuery(s));
    }
    // the page opened from the link: locked, the preset shown, the layer on
    const st = initialState(url.slice(url.indexOf('?')), false);
    expect(st.lock).not.toBeNull();
    expect(matchCombinedPreset(toCombined(st))!.id).toBe('DiamondSoul');
  });

  it('a dv=7 ruleset link (before the armor per kill, 2026-10-24) decodes to its own settings with the version notice: the weapon by kill number, no armor, custom settings', () => {
    // what a dv=7 page wrote for the ruleset: the same mods without the armor (it did not exist), the weapon at its
    // then default (by kill number; a link carries every parameter of a mod that is on), Death phase 2 at 64 frames,
    // and the palette of then (Symphony of the Colors v1.0)
    const s = ruleset();
    const then: CombinedSettings = {
      ...s,
      palette: 'symphony',
      diamond: setDiamondParam(setDiamondParam(setDiamondModEnabled(s.diamond, 'armorPerKill', false), 'weaponPerKill', 'order', 'byKill'), 'deathPhase2Sickles', 'rate', '64'),
    };
    const link = encodeShareQuery(then).replace(/&dv=10$/, '&dv=7');
    expect(link).toMatch(/&q=1&order=qf&ds=1&dso=[01][\w-]+&pal=soc&dv=7$/);
    for (const allowDiamondTest of [false, true]) {
      const r = parseShareUrl(link, { allowDiamondTest });
      expect(r.warnings).toEqual([expect.stringContaining('different version of this tool (dv=7, this is dv=10)')]);
      expect(normalizeDiamondSettings(r.settings.diamond).mods.weaponPerKill.params.order).toBe('byKill');
      expect(activeDiamondMods(r.settings.diamond)).toEqual(RULESET_MODS.filter((id) => id !== 'armorPerKill'));
      // not the ruleset any more (the armor is on in it, the weapon by boss): custom settings, not "DiamondSoul"
      expect(matchCombinedPreset(r.settings)).toBeNull();
      expect(matchDiamondPreset(r.settings.diamond)).toBeNull();
      expect(describeCombinedPreset(r.settings).label).toBe('Custom settings');
      // written again by this version: the same settings, now dv=10
      expect(encodeShareQuery(r.settings)).toBe(link.replace('&dv=7', '&dv=10'));
    }
  });

  it('a dv=8 ruleset link (before 2026-11-06) keeps its Death phase 2 rate of 64 frames: custom settings with the version notice', () => {
    // a link carries every parameter of a mod that is on, so the old rate is explicit in it
    const s = ruleset();
    const then: CombinedSettings = { ...s, diamond: setDiamondParam(s.diamond, 'deathPhase2Sickles', 'rate', '64') };
    const link = encodeShareQuery(then).replace(/&dv=10$/, '&dv=8');
    const r = parseShareUrl(link);
    expect(r.warnings).toEqual([expect.stringContaining('different version of this tool (dv=8, this is dv=10)')]);
    expect(normalizeDiamondSettings(r.settings.diamond).mods.deathPhase2Sickles.params.rate).toBe('64');
    expect(matchDiamondPreset(r.settings.diamond)).toBeNull();
    expect(describeCombinedPreset(r.settings).label).toBe('Custom settings');
    // today's ruleset link names its own preset
    expect(matchDiamondPreset(s.diamond)!.id).toBe(DIAMOND_RULESET_PRESET_ID);
  });

  it('the spoiler header names the ruleset ("Preset: DiamondSoul"), also from a link (no picked preset)', async () => {
    const fakeFuse: FuseEngine = {
      version: FUSE_VERSION,
      bundleSha256: 'f'.repeat(64),
      checksum: (rom) => fuseChecksum(rom),
      async generate(req: FuseGenerateRequest) {
        return { rom: req.rom.slice(), filename: `aosrand_${req.settings.seed}.gba`, spoiler: ['Fuse log'], warnings: [] };
      },
    };
    const fakeQol: QolEngine = { patch: (rom: Bytes) => rom.slice() };
    const standIn: DiamondLayer = { apply: (rom: Bytes) => rom.slice() };
    const s = ruleset();
    s.fuse.seed = 77;
    s.palette = 'vanilla'; // no palette engine here (the palette is not compared: still the DiamondSoul preset)
    const profile = DS_MODS.find((m) => m.id === 'enemySpeed')!.params.find((p) => p.id === 'profile')!;
    const wild = `Plus or minus speed (Profile: ${choiceLabel(profile, 'wild')})`;
    const rate = DS_MODS.find((m) => m.id === 'deathPhase2Sickles')!.params.find((p) => p.id === 'rate')!;
    const sickles = `Death phase 2: sickles (One sickle every: ${choiceLabel(rate, '128')})`;
    for (const presetId of ['DiamondSoul', null]) {
      const r = await generateCombined(new Uint8Array(64), s, { fuse: fakeFuse, qol: fakeQol, diamond: standIn }, { presetId });
      expect(presetLine(r.spoiler)).toBe('Preset: DiamondSoul');
      expect(r.spoiler.split('\n')).toContain(
        `DiamondSoul settings: Spiral DVD Chaos, Desperation snake, ${wild}, Creaking Skull challenge, Manticore challenge, Great Armor challenge, Big Golem challenge, Double Headhunter, Hard-mode Death, ${sickles}, Legion: tough corpses, early lasers, Double Balore (stacked), Kaizo Graham (fusecv), Second Julius, New weapon at every boss kill, New armor at every boss kill`,
      );
    }
    // an edited ruleset is not called DiamondSoul
    const edited = { ...s, diamond: setDiamondModEnabled(s.diamond, 'legionCorpses', false) };
    const r2 = await generateCombined(new Uint8Array(64), edited, { fuse: fakeFuse, qol: fakeQol, diamond: standIn }, { presetId: 'DiamondSoul' });
    expect(presetLine(r2.spoiler)).toBe('Preset: Custom settings');
  });

  it('compatibility notes: two info notes (QoL first keeps the ban marks of weapon stats with the IronSoul weapon bans; Fuse first warns)', () => {
    const w = analyzeCompatibility(ruleset());
    expect(w.map((x) => [x.id, x.severity])).toEqual([
      ['diamond-swarm-enemy', 'info'],
      ['diamond-boss-shuffle', 'info'],
    ]);
    const fq = analyzeCompatibility({ ...ruleset(), order: 'fuse-then-qol' });
    expect(fq.map((x) => x.id)).toEqual(['weaponstat-equipment-bans', 'fuse-first-markers', 'diamond-swarm-enemy', 'diamond-boss-shuffle']);
    expect(fq[0]!.suggestion).toContain('Apply the QoL patch first to keep the marks (the DiamondSoul preset applies the QoL patch first)');
    // no DiamondSoul warning (the weapon mod has the QoL gear reset; Spiral Chaos for the DVD core; not a test build)
    expect(w.some((x) => x.id.startsWith('diamond-') && x.severity !== 'info')).toBe(false);
  });

  it('the page: picking it in the preset list turns the DiamondSoul layer on and both cards show it', () => {
    let s = run(initialState('', false), { type: 'setSeed', seed: 31337 }, { type: 'applyPreset', id: 'DiamondSoul' });
    expect(s.presetId).toBe('DiamondSoul');
    expect(s.qolEnabled).toBe(true);
    expect(s.fuse.seed).toBe(31337);
    expect(activeDiamondMods(s.diamond)).toEqual(RULESET_MODS);
    expect(s.palette).toBe('symphonyAlt'); // the preset sets the palette (2026-10-22; the alternate since 2026-11-06)
    const c = toCombined(s);
    expect(matchCombinedPreset(c, s.presetId)!.id).toBe('DiamondSoul');
    const setup = renderToString(createElement(SetupCard, { seed: s.fuse.seed, settings: c, presetId: s.presetId, matched: matchCombinedPreset(c, s.presetId), locked: false, dispatch: () => {} }));
    expect(setup).toMatch(/<option value="DiamondSoul"[^>]*selected/);
    const card = renderToString(createElement(DiamondCard, { diamond: s.diamond, locked: false, dispatch: () => {} }));
    expect(card).toMatch(/<option value="ruleset"[^>]*selected=""[^>]*>DiamondSoul ruleset<\/option>/);
    // a DiamondSoul switch turned off afterwards: custom settings in both cards
    s = run(s, { type: 'setDiamondMod', id: 'doubleHeadhunter', enabled: false });
    expect(matchCombinedPreset(toCombined(s), s.presetId)).toBeNull();
    expect(matchDiamondPreset(s.diamond)).toBeNull();
    // another preset keeps the DiamondSoul settings (unchanged object), as before
    const before = s.diamond;
    s = run(s, { type: 'applyPreset', id: 'IronSoul' });
    expect(s.diamond).toBe(before);
    expect(s.palette).toBe('symphonyAlt'); // and the palette
    // the whole page lists it with its description
    const html = renderToString(createElement(App, { initialSearch: '', storedMute: false }));
    const p = COMBINED_PRESETS.find((x) => x.id === 'DiamondSoul')!;
    expect(html).toContain('value="DiamondSoul"');
    expect(html.replace(/&#x27;/g, "'")).toContain(p.description);
  });
});

// ------------------------------------------------------------------------------------------------------------
describe.skipIf(!HAVE_ROM || !fs.existsSync(KAIZO_TAR) || !fs.existsSync(PALETTE_BPS))('the DiamondSoul ruleset on the real ROM (AOS_ROM)', () => {
  it('the production ROM: named preset, palette, layer applied (not a test build), every ruleset mod in the DiamondSoul block, both rolls for the four bosses, markers recomputed', async () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: new Uint8Array(fs.readFileSync(KAIZO_TAR)) }, 'bundled');
    const rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const { rolledFromSpoiler } = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/ruleset-roms.mjs')).href)) as { rolledFromSpoiler: (lines: string[]) => unknown };
    const identity = identifyRom(rom);
    const fuse = await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
    const qol = createQolEngine();
    const palette = createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', file))) });
    const hashes = new Set<string>();
    for (const seed of [31337, 424242, 2026]) {
      const s = ruleset();
      s.fuse.seed = seed;
      const r = await generateCombined(rom, s, { fuse, qol, palette }, { identity, presetId: 'DiamondSoul' });
      const lines = r.spoiler.split('\n');
      expect(r.filename).toBe(`aosrand_${seed}_(csqol)_(ds).gba`);
      expect(lines).toContain('Preset: DiamondSoul');
      expect(lines).toContain('DiamondSoul layer: applied');
      expect(lines).toContain('Naming-screen markers: recomputed over the final ROM (palette colors excluded)');
      expect(r.spoiler).not.toContain('TEST BUILD');
      expect(lines.find((l) => l.startsWith('Fuse settings: '))).toContain('weaponstat=RandomExcludeStarter');
      // the DiamondSoul block: every ruleset mod, nothing that is not in it
      const block = lines.slice(lines.findIndex((l) => l.startsWith('DiamondSoul: applied')), lines.findIndex((l) => l.startsWith('Naming-screen markers')));
      const text = block.join('\n');
      const room = block.find((l) => l.startsWith('  Room effects: '))!;
      const swarms = block.find((l) => l.startsWith('  Swarms: '))!;
      for (const name of ['Creaking Skull', 'Manticore', 'Great Armor', 'Big Golem']) {
        expect(room, name).toMatch(new RegExp(`${name} (windy|bouncy) \\(rolled per seed\\)`));
        expect(swarms, name).toMatch(new RegExp(`${name} (Ghosts|Winged Skeletons|Medusa Heads \\((blue|yellow)\\)|Zombies) \\(rolled per seed\\)`));
      }
      for (const name of ['Headhunter', 'Death', 'Julius', 'Graham', 'Chaos', 'Legion', 'Balore']) {
        expect(room, name).not.toContain(name);
        expect(swarms, name).not.toContain(name);
      }
      expect(text).toMatch(/Chaos: Spiral DVD core: drifts 0\.50 px\/frame/);
      expect(text).toContain("spikes: Fuse's Spiral");
      expect(text).toMatch(/Chaos: desperation snake: below 500 core HP/);
      expect(text).toMatch(/Enemy speed \(wild: .*regular enemy types, Creaking Skull, Manticore, Great Armor and Big Golem with their boss; other bosses never rolled\)/);
      // the four shared boss types: one roll for their common enemies and their boss ("mobs and boss")
      for (const m of text.matchAll(/0x(21|36|3C|45) [^,]+? \d+% speed/g)) expect(m[0], m[0]).toMatch(/\(mobs and boss\) \d+% speed$/);
      expect(text).not.toMatch(/[↑↓]/);
      expect(text).toMatch(/Double Headhunter \(experimental\): a second Headhunter with 100% of her HP/);
      expect(text).toMatch(/Death: a homing sickle every 64 frames in his first form/);
      expect(text).toMatch(/Death phase 2: sickles \(experimental\): in his second form one homing sickle every 128 frames \(the normal-mode rate\)/);
      expect(text).toMatch(/Legion: corpses with 500 HP .*all three laser arms come out when the first shell piece breaks/);
      expect(text).toMatch(/Double Balore \(stacked/);
      expect(text).toMatch(/Kaizo Graham speed: his final form \(phase 3\) at \+25%/);
      expect(text).toMatch(/Second Julius: at 500 HP or less .* a second Julius with 500 HP joins/);
      expect(text).toMatch(/Weapons per boss kill \(by boss, Fuse starting-weapon tier LowMid/);
      expect(text).toMatch(/Armor per boss kill \(by boss, Fuse starting-armor tier Low, Julius and Graham count\): Creaking Skull /);
      // no gym line (its lines start "Gym targets", "Gym loadouts", "Gym test HP"; "Gym Clothes" is an armor of the
      // armor per kill since 2026-10-24)
      for (const not of ['Graham always', 'Death phase 2 double', 'Death phase 2 +25%', 'Legion challenge', 'Balore challenge', 'Gym targets', 'Gym loadouts', 'Gym test HP', 'DEBUG']) expect(text, not).not.toContain(not);
      // the emulator scripts read the rolls from these lines (tools/emu/scripts/ruleset-roms.mjs)
      const rolled = rolledFromSpoiler(lines) as Record<string, { effect: string | null; swarm: string | null }>;
      for (const b of SWARM_AND_ARENA) {
        expect(rolled[b]!.effect, b).toMatch(/^(windy|bouncy)$/);
        expect(rolled[b]!.swarm, b).not.toBeNull();
      }
      hashes.add(block[0]!);
    }
    // the same settings on every seed: the same settings hash in the DiamondSoul header line
    expect(hashes.size).toBe(1);
  }, 600_000);
});
