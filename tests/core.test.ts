// Core module: schemas vs the reverse-engineering data, presets, share-link vectors and quirks, ROM identity.
// Checks against the running original bundles are in tests/core-originals.test.ts.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { CombinedSettings, QolSettings } from '../src/engines/types';
import {
  FUSE_OPTIONS,
  FUSE_VIEWS,
  FUSE_PRESETS,
  FUSE_VERSION,
  QOL_OPTIONS,
  QOL_SECTIONS,
  QOL_PRESETS,
  QOL_ENUMS,
  QOL_FLAG_ORDER,
  COMBINED_PRESETS,
  DEFAULT_PRESET_ID,
  DEFAULT_PATCH_ORDER,
  SOMA_STATS,
  SHANOA_STATS,
  QOL_STAT_LIMITS,
  defaultQolSettings,
  normalizeQolSettings,
  normalizeFuseOptions,
  applyCombinedPreset,
  defaultCombinedSettings,
  matchCombinedPreset,
  encodeShareUrl,
  encodeShareQuery,
  parseShareUrl,
  encodeFuseQuery,
  encodeFuseShareUrl,
  parseFuseQuery,
  encodeQolQuery,
  parseQolQuery,
  encodeQolBytes,
  decodeQolBytes,
  toIntOption,
  fuseOptionsInView,
  clampQolStat,
  setQolCharacter,
  resetQolStats,
  crc32,
  fuseChecksum,
  identifyRom,
  analyzeCompatibility,
  FUSE_QUERY_KEYS,
  QOL_QUERY_KEYS,
  DS_QUERY_KEYS,
  DS_LINK_VERSION,
} from '../src/core';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
const FUSE_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/fuse-settings.json'), 'utf8'));
const QOL_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/qol-options.json'), 'utf8'));
const FUSE_MD = fs.readFileSync(path.join(ROOT, 'docs/re/fuse-settings.md'), 'utf8');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);

const ids = (kind: keyof typeof QOL_ENUMS, names: string[]) => names.map((n) => QOL_ENUMS[kind].find((e) => e.name === n)!.id).sort((a, b) => a - b);

/** Deterministic xorshift32. */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------------------
describe('Fuse schema vs docs/re/fuse-settings.json', () => {
  const jsonOpts = FUSE_JSON.options.filter((o: { urlOrder?: number }) => typeof o.urlOrder === 'number').sort((a: { urlOrder: number }, b: { urlOrder: number }) => a.urlOrder - b.urlOrder);

  it('has the version and exactly the 41 options in Fuse order', () => {
    expect(FUSE_VERSION).toBe('20260913');
    expect(FUSE_JSON.shareUrl.currentVersion).toBe(FUSE_VERSION);
    expect(FUSE_OPTIONS).toHaveLength(41);
    expect(FUSE_OPTIONS.map((o) => o.key)).toEqual(jsonOpts.map((o: { key: string }) => o.key));
  });

  it('matches every label, view, type, value list and default', () => {
    FUSE_OPTIONS.forEach((o, i) => {
      const j = jsonOpts[i];
      expect(o.index).toBe(i);
      expect(o.label).toBe(j.label);
      expect(o.view).toBe(j.group);
      expect(o.type).toBe(j.type);
      expect(o.values.map((v) => v.value)).toEqual(j.values.map((v: { value: string }) => v.value));
      expect(o.default).toBe(j.default);
      expect(o.help.length).toBeGreaterThan(20);
    });
    expect(FUSE_OPTIONS.filter((o) => o.type === 'enum')).toHaveLength(29);
    expect(FUSE_OPTIONS.filter((o) => o.type === 'bool')).toHaveLength(12);
  });

  it('has the five views with the documented members', () => {
    expect(FUSE_VIEWS.map((v) => v.name)).toEqual(['Overview', 'Basic', 'Advanced', 'Obscure', 'Patches']);
    for (const v of FUSE_VIEWS) {
      const j = FUSE_JSON.views.find((x: { name: string }) => x.name === v.name);
      expect(v.optionKeys).toEqual(j.optionKeys);
      expect(v.dynamic).toBe(!!j.dynamic);
    }
    expect(FUSE_VIEWS.map((v) => v.optionKeys.length)).toEqual([9, 9, 18, 14, 0]);
  });

  it('Overview = Basic options plus every non-default option (IronSoul example from the docs)', () => {
    const iron = FUSE_PRESETS.find((p) => p.name === 'IronSoul')!.options;
    expect(fuseOptionsInView('Overview', iron).map((o) => o.key)).toEqual([
      'panther', 'backdash', 'area', 'boss', 'enemy', 'enemystat', 'weight', 'startweap', 'startarm', 'levelexp', 'telestart', 'mapassist',
      'majctr', 'chaos', 'dropOnce', 'hidePickups', 'palette', 'music',
    ]);
    expect(fuseOptionsInView('Overview', {}).map((o) => o.key)).toEqual(FUSE_VIEWS[1]!.optionKeys);
    expect(fuseOptionsInView('Patches', iron)).toEqual([]);
  });

  it('has all 30 presets in Fuse order with complete 41-key values', () => {
    expect(FUSE_PRESETS.map((p) => p.name)).toEqual(FUSE_JSON.presetOrder);
    for (const p of FUSE_PRESETS) {
      expect(Object.keys(p.options)).toEqual(FUSE_OPTIONS.map((o) => o.key));
      expect(p.options).toEqual(FUSE_JSON.presets[p.name]);
    }
    expect(FUSE_PRESETS[0]!.options).toEqual(normalizeFuseOptions({}));
  });

  it('the generated file is up to date', async () => {
    const { execFileSync } = await import('node:child_process');
    expect(() => execFileSync(process.execPath, [path.join(ROOT, 'tools/gen-schemas.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('QoL schema vs docs/re/qol-options.json', () => {
  const SECTION_MAP: Record<string, string> = { ROM: 'rom', Preset: 'preset', Config: 'config', 'Pre-game': 'pregame', General: 'general', 'Save modifiers': 'saveModifiers', Extra: 'extra' };

  it('describes all 32 controls in the original order and sections', () => {
    expect(QOL_OPTIONS).toHaveLength(32);
    expect(QOL_OPTIONS.map((o) => o.originalKey)).toEqual(QOL_JSON.options.map((o: { key: string }) => o.key));
    expect(QOL_SECTIONS.map((s) => s.id)).toEqual(QOL_JSON.sections.map((s: { name: string }) => SECTION_MAP[s.name]));
    for (const s of QOL_JSON.sections) {
      expect(QOL_OPTIONS.filter((o) => o.section === SECTION_MAP[s.name]).map((o) => o.originalKey)).toEqual(s.optionKeys);
    }
    for (const o of QOL_OPTIONS) expect(o.help.length).toBeGreaterThan(10);
  });

  it('matches types, values, defaults, limits and URL placement', () => {
    for (const o of QOL_OPTIONS) {
      const j = QOL_JSON.options.find((x: { key: string }) => x.key === o.originalKey);
      if (j.type === 'bool') {
        expect(o.kind).toBe('toggle');
        expect(o.default).toBe(false);
      }
      if (j.type === 'number') {
        expect(o.kind).toBe('number');
        expect([o.min, o.max]).toEqual([j.values.min, j.values.max]);
        expect(o.default).toBe(j.default);
      }
      if (j.type === 'enum') {
        expect(o.kind).toBe('select');
        expect(o.values).toHaveLength(j.values.length);
        if (o.id !== 'character') expect(o.values!.map((v) => v.value)).toEqual(j.values.map((v: { value: number }) => v.value));
      }
      if (j.type === 'list') expect(o.kind).toBe('banlist');
      const url = j.urlParam as string | null;
      if (url === null) expect(o.urlParam).toBeNull();
      else if (url.startsWith('flags')) {
        expect(o.urlParam).toBe('flags');
        expect(`flags (bit ${o.flagBit})`).toBe(url);
        expect(QOL_FLAG_ORDER[o.flagBit!]).toBe(o.id);
      } else expect(o.urlParam).toBe(url);
    }
  });

  it('ban universes are the original enums (59 / 45 / 55 / 24 / 35)', () => {
    expect([QOL_ENUMS.weapons, QOL_ENUMS.armor, QOL_ENUMS.red, QOL_ENUMS.blue, QOL_ENUMS.yellow].map((t) => t.length)).toEqual([59, 45, 55, 24, 35]);
    const j = QOL_JSON.options.find((x: { key: string }) => x.key === 'equipmentBans').values;
    expect(QOL_ENUMS.weapons.map((e) => e.id)).toEqual(j.weapons.map((e: { id: number }) => e.id));
  });

  it('defaults, stats and clamps match the original', () => {
    const d = QOL_JSON.presets['----- (value 0: no-op)'];
    const def = defaultQolSettings();
    for (const k of QOL_FLAG_ORDER) expect(def[k]).toBe(d[k]);
    expect([def.minaHeal, def.hammerShop, def.character]).toEqual([0, 0, 'soma']);
    expect(def.startingStats).toEqual({ hp: d['startingStats.hp'], mp: d['startingStats.mp'], str: d['startingStats.strength'], con: d['startingStats.constitution'], int: d['startingStats.intelligence'], lck: d['startingStats.luck'] });
    expect(SOMA_STATS).toEqual({ hp: 320, mp: 80, str: 10, con: 12, int: 11, lck: 9 });
    expect(SHANOA_STATS).toEqual({ hp: 280, mp: 50, str: 10, con: 0, int: 11, lck: 9 });
    expect(QOL_STAT_LIMITS).toEqual({ hp: { min: 1, max: 30000 }, mp: { min: 1, max: 30000 }, str: { min: 0, max: 9999 }, con: { min: 0, max: 30000 }, int: { min: 0, max: 9999 }, lck: { min: 0, max: 30000 } });
    // probes from docs/re/qol-options.md §4.2
    expect(clampQolStat('hp', 999999)).toBe(30000);
    expect(clampQolStat('hp', -5)).toBe(1);
    expect(clampQolStat('str', 123456)).toBe(9999);
    expect(clampQolStat('con', 123456)).toBe(30000);
    expect(clampQolStat('con', -3)).toBe(0);
    expect(clampQolStat('int', 12.9)).toBe(12);
    expect(clampQolStat('hp', 'abc')).toBe(0); // NaN quirk
    const sh = setQolCharacter(def, 'shanoa');
    expect(sh.startingStats).toEqual(SHANOA_STATS);
    expect(resetQolStats({ ...sh, startingStats: { ...SOMA_STATS, hp: 5 } }).startingStats).toEqual(SHANOA_STATS);
  });

  it('QoL presets equal the documented complete values and share queries', () => {
    for (const p of QOL_PRESETS) {
      const j = QOL_JSON.presets[p.id];
      const s = p.settings;
      for (const k of QOL_FLAG_ORDER) expect(s[k]).toBe(j[k]);
      expect([s.minaHeal, s.hammerShop, s.muteBGM, s.character]).toEqual([j.minaHeal, j.hammerShop, false, 'soma']);
      expect(s.startingStats).toEqual(SOMA_STATS);
      expect(s.equipmentBans).toEqual({ weapons: ids('weapons', j.equipmentBans), armor: [] });
      expect(s.soulBans).toEqual({ red: ids('red', j.soulBans.red), blue: ids('blue', j.soulBans.blue), yellow: ids('yellow', j.soulBans.yellow) });
      expect('?' + encodeQolQuery(s)).toBe(j.shareQuery);
    }
    expect(encodeQolQuery(QOL_PRESETS[0]!.settings)).toBe('flags=0PwMAAA&sbans=0AAAAAAIAQIAAHwAJAAAA&m=1&h=1');
    expect(encodeQolQuery(QOL_PRESETS[1]!.settings)).toBe('flags=0PwMAAA&ebans=13A1C1B154A1I7A&sbans=0AAAAgAMAQIAAHwAJAAAA&m=2&h=2');
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('combined presets', () => {
  it('lists the three rulesets and the DiamondSoul ruleset first, then all 30 Fuse presets with QoL off', () => {
    expect(DEFAULT_PRESET_ID).toBe('DiamondSoul'); // the public site's default (2026-10-23)
    expect(DEFAULT_PATCH_ORDER).toBe('qol-then-fuse'); // the user's choice of 2026-10-20
    expect(COMBINED_PRESETS).toHaveLength(35);
    expect(COMBINED_PRESETS.slice(0, 5).map((p) => [p.id, p.label, p.fusePreset, p.qolPreset])).toEqual([
      ['CopperSoul2026', 'CopperSoul 2026', 'CopperSoul2026', 'CopperSoul'],
      ['CopperSoul2024', 'CopperSoul 2024', 'CopperSoul2024', 'CopperSoul'],
      ['IronSoul', 'IronSoul', 'IronSoul', 'IronSoul'],
      ['DiamondSoul', 'DiamondSoul', 'IronSoul', 'IronSoul'], // + weaponstat and the DiamondSoul layer (tests/diamond-ruleset.test.ts)
      ['DVDCoppersoul', 'DVD Coppersoul', 'CopperSoul2026', 'CopperSoul'], // + Spiral DVD Chaos alone (tests/dvd-coppersoul.test.ts)
    ]);
    // identical presets name each other (tests/core-presets.test.ts)
    const twin: Record<string, string> = { SGLive2021: 'Tournament2022', Tournament2022: 'SGLive2021' };
    expect(COMBINED_PRESETS.slice(5).map((p) => p.label)).toEqual(FUSE_PRESETS.map((p) => `Fuse: ${p.name}${twin[p.name] ? ` (same as ${twin[p.name]})` : ''}`));
    for (const p of COMBINED_PRESETS) {
      expect(p.order).toBe(DEFAULT_PATCH_ORDER);
      expect(p.description.length).toBeGreaterThan(15);
      if (p.id.startsWith('fuse:')) expect(p.qolPreset).toBeNull();
    }
  });

  it('apply keeps seed and Mute BGM like the originals, and match finds the preset again', () => {
    const base = applyCombinedPreset('fuse:Area');
    base.fuse.seed = 4242;
    const withMute = applyCombinedPreset('IronSoul', { ...base, qol: { ...defaultQolSettings(), muteBGM: true } });
    expect(withMute.fuse.seed).toBe(4242);
    expect(withMute.qol!.muteBGM).toBe(true);
    expect(withMute.fuse.options).toEqual(FUSE_PRESETS.find((p) => p.name === 'IronSoul')!.options);
    expect(withMute.qol!.minaHeal).toBe(2);
    expect(matchCombinedPreset(withMute)!.id).toBe('IronSoul');
    expect(matchCombinedPreset(defaultCombinedSettings())!.id).toBe('DiamondSoul');
    expect(defaultCombinedSettings().palette).toBe('symphonyAlt');
    for (const p of COMBINED_PRESETS) {
      const m = matchCombinedPreset(applyCombinedPreset(p.id))!;
      // Tournament2022 is identical to SGLive2021 (docs/re/fuse-settings.md §7)
      expect(m.id).toBe(p.id === 'fuse:Tournament2022' ? 'fuse:SGLive2021' : p.id);
      // with the picked preset passed in, every preset is found again as itself
      expect(matchCombinedPreset(applyCombinedPreset(p.id), p.id)!.id).toBe(p.id);
    }
    const custom = applyCombinedPreset('CopperSoul2026');
    custom.qol!.enableSoftcore = true;
    expect(matchCombinedPreset(custom)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('Fuse share links', () => {
  // docs/re/fuse-settings.md §7.4: the share link the original UI shows for every preset (seed 0).
  const vectors = new Map<string, string>();
  for (const m of FUSE_MD.matchAll(/^- \*\*(\w+)\*\*: `(http:\/\/aosrando\.surge\.sh\/\?seed=[^`]+)`$/gm)) vectors.set(m[1]!, m[2]!);

  it('every preset link is byte-identical to the documented vectors', () => {
    expect(vectors.size).toBe(30);
    for (const p of FUSE_PRESETS) expect(encodeFuseShareUrl('http://aosrando.surge.sh/', { seed: 0, options: p.options })).toBe(vectors.get(p.name));
    expect(encodeFuseShareUrl('http://aosrando.surge.sh/', { seed: 0, options: {} })).toBe(FUSE_JSON.shareUrl.example_defaults);
  });

  it('keeps the page path, writes negative seeds and only non-default Obscure keys', () => {
    expect(encodeFuseShareUrl('https://aosrando.surge.sh/beta/?seed=1&x', { seed: -77, options: {} })).toMatch(new RegExp(`^https://aosrando\\.surge\\.sh/beta/\\?seed=-77&v=${FUSE_VERSION}&logic=`));
    const q = encodeFuseQuery({ seed: 1, options: { bigtoss: 'Enabled', kicker: 'true' } });
    expect(q).toContain('&grahm=BookSouls&kicker=true&startshop=');
    expect(q).toContain('&eyes=Vanilla&bigtoss=Enabled&palette=');
    expect(q).not.toContain('nodupes');
    expect(() => encodeFuseQuery({ seed: 2 ** 31, options: {} })).toThrow(RangeError);
  });

  it('reproduces the parser quirks (docs/re/fuse-settings.md §5.2 / §5.4)', () => {
    const p = (q: string) => parseFuseQuery(q);
    expect(p('?panther=vanilla').options.panther).toBe('Rand70Dup');
    expect(p('?weight=2.50').options.weight).toBe('2.5');
    expect(p('?hidePickups=TRUE').options.hidePickups).toBe('true');
    expect(p('?dropOnce=1').options.dropOnce).toBe('false');
    expect(p('?seed=%2B5').seed).toBe(0);
    expect(p('?seed=+7').seed).toBe(7);
    expect(p('?seed=99999999999').seed).toBe(0);
    expect(p('?seed=-2147483648').seed).toBe(-2147483648);
    expect(p('?seed=2147483648').seed).toBe(0);
    expect(p('?seed=007').seed).toBe(7);
    expect(p('?logic=VeryRandom&logic=ForwardFeed').options.logic).toBe('ForwardFeed');
    expect(p('?doublechaos=true').options.chaos).toBe('Vanilla');
    expect(p('?bigtoss=true').options.bigtoss).toBe('Disabled');
    expect(p('?area=Random').options.area).toBe('Vanilla');
    expect(p('?palette=Mode1%2E5').options.palette).toBe('Vanilla'); // no percent-decoding
    expect(p('?music&seed=3').options.music).toBe('Vanilla');
    expect(p('?a=b=c&seed=5=6').seed).toBe(0); // split at the first "=" only
    const locked = p('?seed=');
    expect([locked.locked, locked.seed, locked.versionMismatch]).toEqual([true, 0, true]);
    const fine = p(`?seed=1&v=${FUSE_VERSION}`);
    expect([fine.locked, fine.versionMismatch]).toEqual([true, false]);
    const unlocked = p('?logic=VeryRandom&v=1');
    expect([unlocked.locked, unlocked.versionMismatch, unlocked.hasFuseKeys]).toEqual([false, false, true]);
    expect(p('').hasFuseKeys).toBe(false);
    expect(p('?').options).toEqual(normalizeFuseOptions({}));
  });

  it('toIntOption follows Scala semantics on ASCII input', () => {
    const cases: [string, number | null][] = [['0', 0], ['-0', 0], ['+', null], ['-', null], ['', null], ['12a', null], [' 1', null], ['2147483647', 2147483647], ['-2147483649', null], ['0000000000002', 2], ['+-1', null]];
    for (const [s, v] of cases) expect(toIntOption(s)).toBe(v);
  });

  it('parses fusecv\'s 2024-04 IronSoul link like the current page (§5.5)', () => {
    const url = 'http://aosrando.surge.sh/?logic=AreaTechTiers2&nodupes=false&panther=Vanilla&backdash=true&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&itempool=Standard&weight=0&grahm=BookSouls&kicker=false&startshop=Vanilla&shopprice=Vanilla&shopSouls=Vanilla&soulPrice=15k&startweap=RandLowMid&startarm=RandLow&startacc=None&levelexp=Lvl1&telestart=false&mapassist=false&majctr=true&doublechaos=false&bigtoss=false&reqallsouls=false&soulGuaren=false&noww=false&obfPickups=false&palette=Vanilla';
    const r = parseShareUrl(url);
    expect(r.kind).toBe('fuse');
    expect(r.fuse.locked).toBe(false);
    expect(r.settings.qol).toBeNull();
    const iron = FUSE_PRESETS.find((p) => p.name === 'IronSoul')!.options;
    expect({ ...r.settings.fuse.options, chaos: 'Spiral', dropOnce: 'true', hidePickups: 'true' }).toEqual(iron);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('QoL share links', () => {
  it('codec: documented single-flag values and examples', () => {
    const single = QOL_JSON.shareUrl.params[0].bitOrder as { bit: number; key: string; singleFlagValue: string }[];
    for (const b of single) {
      const s = { ...defaultQolSettings(), [b.key]: true } as QolSettings;
      expect(encodeQolQuery(s)).toBe(`flags=${b.singleFlagValue}`);
      expect(parseQolQuery('?flags=' + b.singleFlagValue).settings).toEqual(s);
    }
    expect(encodeQolQuery(setQolCharacter(defaultQolSettings(), 'shanoa'))).toBe('st=0GAEyAAoAAAALAAkA&ch=1');
    const all = defaultQolSettings();
    for (const k of QOL_FLAG_ORDER) all[k] = true;
    expect(encodeQolQuery(all)).toBe('flags=0_z8AAA');
    expect(encodeQolQuery({ ...defaultQolSettings(), minaHeal: 2, hammerShop: 1 })).toBe('m=2&h=1');
    expect(encodeQolQuery(defaultQolSettings())).toBe('');
  });

  it('codec round trip on random bytes and RLE edge cases', () => {
    const r = rng(7);
    for (let i = 0; i < 300; i++) {
      const n = Math.floor(r() * 20);
      const b = Uint8Array.from({ length: n }, () => (r() < 0.6 ? 0 : Math.floor(r() * 256)));
      const e = encodeQolBytes(b);
      expect(e[0] === '0' || e[0] === '1').toBe(true);
      expect(Array.from(decodeQolBytes(e) as Uint8Array)).toEqual(Array.from(b));
    }
    const zeros = new Uint8Array(200); // 267 base64 "A"s = 4 runs of 63 + 15 (runs are capped at 63)
    expect(encodeQolBytes(zeros)).toBe('1' + '-A-A-A-A' + 'fA');
    expect(decodeQolBytes('xyz')).toBe('yz');
    expect(() => decodeQolBytes('11')).toThrow();
    expect(() => decodeQolBytes('0A')).toThrow();
  });

  it('parser quirks (docs/re/qol-options.md §6, docs/re/qol-engine.md §3.2)', () => {
    const ch = parseQolQuery('?ch=1').settings;
    expect(ch.character).toBe('shanoa');
    expect(ch.startingStats).toEqual(SOMA_STATS); // ch=1 keeps Soma's stats
    const bad = parseQolQuery('?m=3&h=-1&ch=7').settings;
    expect([bad.minaHeal, bad.hammerShop, bad.character]).toEqual([0, 0, 'soma']);
    const g = parseQolQuery('?flags=garbage');
    expect(g.errors).toEqual(['Invalid flags query string']);
    expect(g.settings).toEqual(defaultQolSettings());
    expect(parseQolQuery('?m=2x&h=0x1').settings.minaHeal).toBe(2);
    expect(parseQolQuery('?h=0x1').settings.hammerShop).toBe(1);
    expect(parseQolQuery('?flags=x1').settings.enableSuspendsWithoutSaving).toBe(true); // raw "1" read as byte 1
    const shortSt = parseQolQuery('?st=0AQ').settings.startingStats; // one byte: only HP's low byte changes
    expect(shortSt).toEqual({ ...SOMA_STATS, hp: 0x0101 });
    const raw = parseQolQuery('?st=0AAAAAAAAAAAAAAAA').settings.startingStats; // no clamping on load
    expect(raw).toEqual({ hp: 0, mp: 0, str: 0, con: 0, int: 0, lck: 0 });
    expect(parseQolQuery('?ebans=xyz').errors).toEqual(['Invalid ebans query string']);
    expect(parseQolQuery('?m=1&m=2').settings.minaHeal).toBe(1); // first duplicate wins
    expect(parseQolQuery('?m=').settings.minaHeal).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('combined share links', () => {
  const r = rng(12345);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  function randomSettings(): CombinedSettings {
    const options: Record<string, string> = {};
    for (const o of FUSE_OPTIONS) if (r() < 0.6) options[o.key] = pick(o.values).value;
    let qol: QolSettings | null = null;
    if (r() < 0.8) {
      qol = defaultQolSettings();
      for (const k of QOL_FLAG_ORDER) qol[k] = r() < 0.4;
      qol.muteBGM = r() < 0.3;
      qol.character = r() < 0.3 ? 'shanoa' : 'soma';
      if (r() < 0.4) qol.startingStats = { hp: 1 + Math.floor(r() * 30000), mp: 1 + Math.floor(r() * 30000), str: Math.floor(r() * 10000), con: Math.floor(r() * 30001), int: Math.floor(r() * 10000), lck: Math.floor(r() * 30001) };
      qol.minaHeal = pick([0, 1, 2] as const);
      qol.hammerShop = pick([0, 1, 2] as const);
      const sub = (kind: keyof typeof QOL_ENUMS) => QOL_ENUMS[kind].filter(() => r() < 0.15).map((e) => e.id);
      qol.equipmentBans = { weapons: sub('weapons'), armor: sub('armor') };
      qol.soulBans = { red: sub('red'), blue: sub('blue'), yellow: sub('yellow') };
    }
    return {
      fuse: { seed: (Math.floor(r() * 4294967296) | 0), options },
      qol,
      order: r() < 0.5 ? 'fuse-then-qol' : 'qol-then-fuse',
      patches: { mode: 'none' },
      diamond: r() < 0.2 ? { enabled: true } : null,
    };
  }
  const canon = (s: CombinedSettings) => ({ ...s, fuse: { seed: s.fuse.seed, options: normalizeFuseOptions(s.fuse.options) }, qol: s.qol ? normalizeQolSettings(s.qol) : null });

  it('no key collides between Fuse, QoL and our own parameters', () => {
    const all = [...FUSE_QUERY_KEYS, ...QOL_QUERY_KEYS, ...DS_QUERY_KEYS];
    expect(new Set(all).size).toBe(all.length);
    expect(FUSE_QUERY_KEYS).toHaveLength(43);
  });

  it('our link = exact Fuse query + exact QoL query + our parameters', () => {
    const s = applyCombinedPreset('CopperSoul2026');
    s.fuse.seed = 123456;
    const fusePart = encodeFuseQuery(s.fuse);
    const q = encodeShareQuery(s);
    expect(q).toBe(`${fusePart}&flags=0PwMAAA&sbans=0AAAAAAIAQIAAHwAJAAAA&m=1&h=1&q=1&order=qf&pal=soa&dv=${DS_LINK_VERSION}`);
    expect(encodeShareUrl(s, 'https://example.test/app/?old=1#x')).toBe(`https://example.test/app/?${q}`);
    // each original reads its own part of our link unchanged
    expect(parseFuseQuery('?' + q).options).toEqual(normalizeFuseOptions(s.fuse.options));
    expect(parseFuseQuery('?' + q).seed).toBe(123456);
    expect(parseQolQuery('?' + q).settings).toEqual(s.qol);
    const off = applyCombinedPreset('fuse:Normal');
    expect(encodeShareQuery(off)).toBe(`${encodeFuseQuery(off.fuse)}&q=0&order=qf&dv=${DS_LINK_VERSION}`);
    // the order is always written, so links keep their order when the default changes: an old Fuse-first link
    // (order=fq, the default before 2026-10-20) stays Fuse first; a hand-made link without the key gets the default,
    // QoL first (round-2 review R2V-LINK-NOKEY: it was read as Fuse first)
    const fq: CombinedSettings = { ...s, order: 'fuse-then-qol' };
    expect(encodeShareQuery(fq)).toBe(q.replace('&order=qf&', '&order=fq&'));
    expect(parseShareUrl(encodeShareQuery(fq)).settings.order).toBe('fuse-then-qol');
    expect(parseShareUrl(q).settings.order).toBe('qol-then-fuse');
    const noKey = parseShareUrl(q.replace('&order=qf', ''));
    expect([noKey.kind, noKey.settings.order, noKey.warnings]).toEqual(['combined', DEFAULT_PATCH_ORDER, []]);
    expect(DEFAULT_PATCH_ORDER).toBe('qol-then-fuse');
    // every combined preset: a link without the key decodes to the same settings as the full link
    for (const p of COMBINED_PRESETS) {
      const full = encodeShareQuery(applyCombinedPreset(p.id));
      expect(parseShareUrl(full.replace(/&order=qf/, '')).settings, p.id).toEqual(parseShareUrl(full).settings);
    }
    const bad = parseShareUrl(q.replace('&order=qf', '&order=xy'));
    expect([bad.settings.order, bad.warnings]).toEqual(['qol-then-fuse', expect.arrayContaining(['Unknown order=xy; using the QoL patch first.'])]);
  });

  it('round-trips every combined preset and 300 random settings', () => {
    for (const p of COMBINED_PRESETS) {
      const s = applyCombinedPreset(p.id);
      s.fuse.seed = -2147483648;
      const back = parseShareUrl(encodeShareUrl(s, 'http://localhost:5173/'));
      expect(back.kind).toBe('combined');
      expect(back.warnings).toEqual([]);
      expect(canon(back.settings)).toEqual(canon(s));
    }
    for (let i = 0; i < 300; i++) {
      const s = randomSettings();
      const back = parseShareUrl(encodeShareQuery(s));
      expect(canon(back.settings)).toEqual(canon(s));
      expect(encodeShareQuery(back.settings)).toBe(encodeShareQuery(s));
    }
  });

  it('accepts plain Fuse links and plain QoL links', () => {
    const f = parseShareUrl(`https://aosrando.surge.sh/?seed=42&v=${FUSE_VERSION}&logic=VeryRandom&chaos=Spiral`);
    expect(f.kind).toBe('fuse');
    expect(f.settings.fuse.seed).toBe(42);
    expect(f.settings.fuse.options.logic).toBe('VeryRandom');
    expect(f.settings.qol).toBeNull();
    const oldV = parseShareUrl('https://aosrando.surge.sh/?seed=42&v=20250101');
    expect(oldV.warnings.some((w) => w.includes('Fuse version 20250101'))).toBe(true);
    for (const p of QOL_PRESETS) {
      const q = parseShareUrl('https://coppersoulqol.surge.sh/?' + encodeQolQuery(p.settings));
      expect(q.kind).toBe('qol');
      expect(q.settings.qol).toEqual(p.settings);
      expect(q.settings.fuse).toEqual({ seed: 0, options: normalizeFuseOptions({}) });
    }
    expect(parseShareUrl('https://coppersoulqol.surge.sh/?ch=1').settings.qol!.startingStats).toEqual(SOMA_STATS);
    expect(parseShareUrl('').kind).toBe('empty');
    expect(parseShareUrl('seed=5&q=1').settings.fuse.seed).toBe(5);
    expect(parseShareUrl('?seed=5&dv=999').warnings.some((w) => w.includes('dv=999'))).toBe(true);
    expect(parseShareUrl('seed=1 2').settings.fuse.seed).toBe(0); // the browser encodes the space; Fuse sees "1%202"
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('compatibility warnings', () => {
  const ids_ = (s: CombinedSettings) => analyzeCompatibility(s).map((w) => w.id);

  it('the standard presets have no warnings', () => {
    for (const id of ['CopperSoul2026', 'CopperSoul2024', 'IronSoul']) expect(ids_(applyCombinedPreset(id))).toEqual([]);
  });

  it('flags every documented interaction and offers working fixes', () => {
    const relink = applyCombinedPreset('CopperSoul2026');
    relink.patches = { mode: 'relink', objects: [{ name: 'a.o', bytes: new Uint8Array(1) }] };
    const w = analyzeCompatibility(relink);
    expect(w[0]!.id).toBe('qol-relink');
    expect(w[0]!.severity).toBe('error');
    for (const f of w[0]!.fixes) expect(ids_(f.settings)).not.toContain('qol-relink');

    const ws = applyCombinedPreset('IronSoul');
    ws.fuse.options.weaponstat = 'Random';
    expect(ids_(ws)).toEqual([]); // QoL first (the default): Fuse copies the marked names
    ws.order = 'fuse-then-qol';
    expect(ids_(ws)).toContain('weaponstat-equipment-bans');
    const fixed = analyzeCompatibility(ws).find((x) => x.id === 'weaponstat-equipment-bans')!.fixes[0]!.settings;
    expect(fixed.order).toBe('qol-then-fuse');
    expect(ids_(fixed)).not.toContain('weaponstat-equipment-bans');
    expect(ids_(applyCombinedPreset('CopperSoul2026'))).not.toContain('weaponstat-equipment-bans'); // CopperSoul QoL has no weapon bans

    const obf = applyCombinedPreset('fuse:SGLive2022');
    obf.qol = QOL_PRESETS[0]!.settings;
    expect(ids_(obf)).toContain('obfpickups-allbosses');

    const music = applyCombinedPreset('CopperSoul2026');
    music.fuse.options.music = 'RandomSafe';
    music.qol!.muteBGM = true;
    expect(ids_(music)).toContain('mutebgm-music');

    const fq = applyCombinedPreset('CopperSoul2026');
    fq.order = 'fuse-then-qol';
    expect(ids_(fq)).toEqual(['fuse-first-markers']);

    const bans = applyCombinedPreset('IronSoul');
    bans.qol!.enableAutoEquipItems = false;
    expect(ids_(bans)).toContain('equipment-bans-need-autoequip');
    for (const c of [...analyzeCompatibility(music), ...analyzeCompatibility(obf), ...analyzeCompatibility(bans)]) {
      expect(c.message.length).toBeGreaterThan(20);
      expect(c.suggestion.length).toBeGreaterThan(10);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('ROM identity', () => {
  const fh = require('../tools/re/fuse-headless.js') as { fuseChecksum(b: Uint8Array): number; normalizeRom(b: Uint8Array): Uint8Array };

  it('crc32 and fuseChecksum agree with references on synthetic data', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const r = rng(99);
    for (const size of [0, 1, 1000, 0x800000 - 3, 0x800000, 0x800000 + 17]) {
      const b = Uint8Array.from({ length: size }, () => Math.floor(r() * 256));
      expect(fuseChecksum(b)).toBe(fh.fuseChecksum(fh.normalizeRom(b)));
    }
    const id = identifyRom(new Uint8Array(1234));
    expect(id.isCleanUsa).toBe(false);
    expect(id.warnings).toHaveLength(2);
  });

  describe.skipIf(!HAVE_ROM)('on the real ROM (AOS_ROM)', () => {
    const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/golden/rom-identity.json'), 'utf8')).identity;
    it('equals docs/re/golden/rom-identity.json', () => {
      const rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
      const id = identifyRom(rom);
      expect(id.crc32Hex).toBe(golden.crc32);
      expect(id.fuseChecksum).toBe(golden.fuseChecksum);
      expect(id.fuseChecksumHex).toBe(golden.fuseChecksumHex);
      expect(id.size).toBe(golden.size);
      expect(id.isCleanUsa).toBe(true);
      expect(id.warnings).toEqual([]);
      const changed = rom.slice();
      changed[0x100] ^= 1;
      const bad = identifyRom(changed);
      expect([bad.crc32Ok, bad.fuseChecksumOk, bad.isCleanUsa]).toEqual([false, false, false]);
    });
  });
});
