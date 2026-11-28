// DiamondSoul framework (no ROM needed): the mod registry (all 14 list items, the user's decisions as defaults),
// settings normalization, the link codec (ds / dso / dsdbg), presets, the seeded RNG, the ChecksumDisplay port, the
// compatibility rules, and the engine with stand-in mods on a synthetic ROM (allocation map enforcement, pre-checks,
// header, hook table) plus the pipeline plumbing (relink refusal, file names, spoiler, lazy engine).

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Bytes, CombinedSettings, DiamondSettings, DsModId, FuseEngine, FuseGenerateRequest, QolEngine } from '../src/engines/types';
import {
  COMBINED_PRESETS,
  DIAMOND_PRESETS,
  DS_BOSS_IDS,
  DS_GROUPS,
  DS_LIST_ITEMS,
  DS_MODS,
  DS_QUERY_KEYS,
  FUSE_QUERY_KEYS,
  FUSE_VERSION,
  QOL_QUERY_KEYS,
  JavaRandom,
  activeDiamondMods,
  diamondIsTestBuild,
  analyzeCompatibility,
  applyDiamondPreset,
  arenaView,
  compactDiamondSettings,
  decodeDiamondLink,
  defaultDiamondSettings,
  diamondAppliedHash,
  diamondLinkBytes,
  diamondSettingsHash,
  dsGymRoute,
  dsMod,
  dsModStatus,
  encodeDiamondLink,
  encodeShareQuery,
  expectedOutputName,
  fuseChecksum,
  generateCombined,
  markerHash,
  markerPairsFromHash,
  markerTableBytes,
  matchDiamondPreset,
  normalizeDiamondSettings,
  parseShareUrl,
  readMarkerPairs,
  restampMarkers,
  setDiamondBossParam,
  setDiamondModEnabled,
  setDiamondParam,
  encodeQolBytes,
} from '../src/core';
import {
  DIAMOND_ENGINE_DEPS,
  DS_LAYOUT,
  DS_MOD_IMPLS,
  DS_TEMPLATES,
  DiamondError,
  applyDiamondWith,
  createDiamondLayer,
  diamondLayer,
  dsRng,
  fnv1a32,
  type DiamondEngineDeps,
  type DsModImpl,
  type DsModuleTemplates,
} from '../src/engines/diamond/index';
import { plainPreset } from './helpers/plain-preset';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GBA = 0x08000000;

// ------------------------------------------------------------------------------------------------ registry
describe('DiamondSoul registry', () => {
  it('maps all 14 items of the DiamondSoul list, each with a switch, a description, a test route and a status', () => {
    expect(DS_LIST_ITEMS.map((x) => x.item)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    const texts = DS_LIST_ITEMS.map((x) => x.text);
    for (const t of [
      'Spiral DVD Chaos',
      'Desperation Snake (2nd snake under 500HP)',
      'Plus or Minus speed as an optional stat randomizer',
      'Roguelike effects for bosses: Bouncy, windy',
      'Add swarms to bosses (winged skeleton, ghost, medusas)',
      'Great Armor (with random swarm and windy/bouncy)',
      'Big Golem (with random swarm and windy/bouncy)',
      'Double Headhunter?',
      'Hard mode death (extra mini scythes)',
      'Legion (with random swarm)',
      'Double Balore (or windy/bouncy)',
      'Graham always +Speed?',
      'Second Julius at 500HP?',
      'Different starting weapon at every boss kill',
    ]) {
      expect(texts).toContain(t);
    }
    // 14 list items + Double Balore (second round; retired 2026-10-20, kept for old links) + Double Balore (stacked)
    // (the 'double' half of item 11, its own switch) + fusecv's Kaizo Graham (not a list item) + the DEBUG boss gym
    // + the two Death phase 2 test builds (2026-10-20 feedback: double, +25 % speed; not list items; retired 2026-10-22)
    // + Legion: tough corpses, early lasers (2026-10-21; not a list item) + Death phase 2: sickles (2026-10-22; not a list item)
    // + the Creaking Skull and Manticore challenges (2026-10-22: items 4 and 5 for them, their generic switches retired)
    // + New armor at every boss kill (2026-10-24; not a list item, beside item 14's weapon)
    // + Curse damage (2026-10-25; not a list item, its own switch) + Curse of Scimitar (2026-10-28; the same)
    // + JB-X (2026-11-07; the same) + Headhunter: all forms at once (2026-11-07; the same)
    expect(DS_MODS).toHaveLength(29);
    expect(DS_MODS.filter((m) => m.listItem === null).map((m) => m.id)).toEqual([
      'creakingSkull',
      'manticore',
      'headhunterForms',
      'deathPhase2Double',
      'deathPhase2Speed',
      'deathPhase2Sickles',
      'legionCorpses',
      'doubleBalore',
      'doubleBaloreTogether',
      'kaizoGraham',
      'armorPerKill',
      'curseDamage',
      'scimitarCurse',
      'jbx',
      'gym',
    ]);
    // the restructure of 2026-10-22 retired seven switches (kept for old links, never on); Double Balore (second round) since 2026-10-20
    expect(DS_MODS.filter((m) => m.retired).map((m) => m.id)).toEqual(['roomEffects', 'swarms', 'deathPhase2Double', 'deathPhase2Speed', 'legion', 'balore', 'doubleBalore', 'grahamSpeed']);
    // each list item names the mods that deliver it now (a retired item mod left out)
    const itemMods = Object.fromEntries(DS_LIST_ITEMS.map((x) => [x.item, x.mods]));
    const challenges = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'];
    expect(itemMods[4]).toEqual(challenges);
    expect(itemMods[5]).toEqual(challenges);
    expect(itemMods[10]).toEqual(['legionCorpses']);
    expect(itemMods[11]).toEqual(['doubleBaloreTogether']);
    expect(itemMods[12]).toEqual(['kaizoGraham']);
    for (const x of DS_LIST_ITEMS) {
      expect(x.mods.length, `item ${x.item}`).toBeGreaterThan(0);
      for (const id of x.mods) expect(dsMod(id)!.retired, `item ${x.item}: ${id}`).toBeUndefined();
    }
    expect(new Set(DS_MODS.map((m) => m.code)).size).toBe(DS_MODS.length);
    expect(new Set(DS_MODS.map((m) => m.id)).size).toBe(DS_MODS.length);
    for (const m of DS_MODS) {
      expect(m.title.length, m.id).toBeGreaterThan(3);
      expect(m.summary.length, m.id).toBeGreaterThan(20);
      expect(m.description.length, m.id).toBeGreaterThan(60);
      expect(m.gymTargets.length, m.id).toBeGreaterThan(0);
      for (const b of m.gymTargets) expect(DS_BOSS_IDS).toContain(b);
      expect(m.modules.length, m.id).toBeGreaterThan(0);
      for (const mod of m.modules) expect(DS_LAYOUT.modules[mod], `${m.id} module ${mod}`).toBeTruthy();
      const ids = m.params.map((p) => p.id);
      expect(new Set(ids).size, m.id).toBe(ids.length);
      for (const p of m.params) {
        if (p.kind === 'int') expect(p.default >= p.min && p.default <= p.max, `${m.id}.${p.id}`).toBe(true);
        if (p.kind === 'choice') expect(p.choices.some((c) => c.value === p.default && !c.testOnly), `${m.id}.${p.id}`).toBe(true);
        if (p.kind === 'bossMap') for (const b of p.bosses) expect(p.choices.some((c) => c.value === p.default[b]), `${m.id}.${p.id}.${b}`).toBe(true);
      }
      expect(['untested', 'emulator-smoke', 'human-tested']).toContain(dsModStatus(m.id).status);
    }
    expect(dsMod('gym')!.testOnly).toBe(true);
    expect(DS_MODS.filter((m) => m.testOnly).map((m) => m.id)).toEqual(['gym']);
  });

  it('carries the user\'s decisions as defaults', () => {
    const d = normalizeDiamondSettings({ enabled: true }).mods;
    expect(d.chaosDvd.params).toMatchObject({ speed: 50, when: 'wholeFight', bounds: 'screen' });
    expect(d.chaosDesperation.params).toMatchObject({ threshold: 500, extraSnakes: 1, cue: true, doubleChaos: 'none' });
    expect(d.enemySpeed.params).toMatchObject({ profile: 'mild', includeBosses: false, tag: 'text' }); // 2026-10-20: regular enemies only
    expect(dsMod('enemySpeed')!.params.find((p) => p.id === 'profile')!.kind === 'choice').toBe(true);
    expect(d.grahamSpeed.params).toMatchObject({ percent: '50' });
    expect(d.deathSickles.params).toMatchObject({ level: 'hard' });
    // 2026-10-20: the second Julius has a fixed 500 HP again (the user's decision; the share of 2026-10-19 stays a mode)
    expect(d.juliusTwin.params).toMatchObject({ mode: 'twin', threshold: 500, twinHp: 500, twinHpPercent: 100 });
    // by boss since 2026-10-24 (the site owner's decision; by kill number before); the armor per kill the same way
    expect(d.weaponPerKill.params).toMatchObject({ order: 'byBoss', pool: 'starter', atkFloorPercent: 50, mirror: true, countJulius: true });
    expect(d.armorPerKill.params).toEqual({ order: 'byBoss', pool: 'starter', mirror: true, countJulius: true, countGraham: true, showName: true, sound: true, own: true });
    expect(d.doubleHeadhunter.params).toMatchObject({ copyHpPercent: 100, appear: 'start', singleReward: true });
    expect(d.doubleBalore.params).toMatchObject({ hpPercent: 100 });
    expect(dsMod('doubleHeadhunter')!.experimental).toBe(true);
    expect(d.greatArmor.params).toMatchObject({ swarm: 'random', swarmMax: 3, roomEffect: 'random' });
    expect(d.bigGolem.params).toMatchObject({ swarm: 'random', swarmMax: 3, roomEffect: 'random' });
    expect(d.legion.params).toMatchObject({ swarm: 'random', swarmMax: 2, swarmReserve: 14, roomEffect: 'off' });
    expect(d.balore.params).toMatchObject({ roomEffect: 'random', double: false });
    expect(dsMod('balore')!.params.find((p) => p.id === 'double')!.locked).toBeTruthy();
    expect(Object.values(d.roomEffects.params.bosses as Record<string, string>).every((v) => v === 'off')).toBe(true);
    // 'both' (windy and bouncy at once) is test-only
    const re = dsMod('roomEffects')!.params.find((p) => p.id === 'bosses')!;
    expect(re.kind === 'bossMap' && re.choices.find((c) => c.value === 'both')!.testOnly).toBe(true);
    // every arena effect and swarm belongs to a boss challenge (2026-10-22): with every switch on, exactly the four
    // challenges' bosses have them, each owned by its own challenge; the retired generic switches stay off
    let all: DiamondSettings = { enabled: true };
    for (const m of DS_MODS) all = setDiamondModEnabled(all, m.id, true);
    const owned = arenaView(all).filter((b) => b.effectOwner || b.swarmOwner);
    expect(owned.map((b) => [b.boss, b.effectOwner, b.swarmOwner])).toEqual(['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'].map((b) => [b, b, b]));
    expect(d.creakingSkull.params).toMatchObject({ swarm: 'random', swarmMax: 3, swarmReserve: 8, roomEffect: 'random' });
    expect(d.manticore.params).toMatchObject({ swarm: 'random', swarmMax: 3, swarmReserve: 8, roomEffect: 'random' });
  });

  it('every mod is off by default and in every normal preset; DiamondSoul (test) turns on the listed defaults', () => {
    expect(defaultDiamondSettings()).toEqual({ enabled: false });
    // (except the DiamondSoul ruleset and DVD Coppersoul, which turn their own sets on: tests/diamond-ruleset.test.ts,
    // tests/dvd-coppersoul.test.ts)
    for (const p of COMBINED_PRESETS) if (p.id !== 'DiamondSoul' && p.id !== 'DVDCoppersoul') expect(plainPreset(p.id).diamond, p.id).toBeNull();
    const t = DIAMOND_PRESETS.find((p) => p.id === 'test')!;
    expect(t.devOnly).toBe(true); // the earlier play-test set, dev builds only since the DiamondSoul ruleset (2026-10-20)
    const on = activeDiamondMods(t.settings());
    // (without the Legion and Balore challenges and Graham always faster, retired on 2026-10-22)
    expect(on).toEqual(['chaosDvd', 'chaosDesperation', 'enemySpeed', 'greatArmor', 'bigGolem', 'deathSickles', 'juliusTwin', 'weaponPerKill']);
    expect(on).not.toContain('doubleHeadhunter');
    expect(activeDiamondMods(DIAMOND_PRESETS.find((p) => p.id === 'test-all')!.settings())).toContain('doubleHeadhunter');
    expect(matchDiamondPreset(t.settings())!.id).toBe('test');
    expect(matchDiamondPreset({ enabled: false })!.id).toBe('off');
    expect(matchDiamondPreset(setDiamondModEnabled(t.settings(), 'chaosDvd', false))).toBeNull();
    // applying a preset keeps the test-build (gym) choices
    const withGym = setDiamondModEnabled({ enabled: true }, 'gym', true);
    expect(normalizeDiamondSettings(applyDiamondPreset('test', withGym)).mods.gym.enabled).toBe(true);
    // per-boss arena view: each challenge owns its boss
    const arena = arenaView(t.settings());
    expect(arena.find((b) => b.boss === 'greatArmor')).toMatchObject({ effectOwner: 'greatArmor', roomEffect: 'random', swarmOwner: 'greatArmor', swarm: { kind: 'random', maxAlive: 3 } });
    expect(arena.find((b) => b.boss === 'legion')).toMatchObject({ effectOwner: null, swarmOwner: null, swarm: null });
    expect(arena.find((b) => b.boss === 'balore')).toMatchObject({ effectOwner: null, roomEffect: 'off', swarm: null });
    expect(arena.find((b) => b.boss === 'death')).toMatchObject({ effectOwner: null, roomEffect: 'off' });
  });

  it('src/core/diamond/test-status.json agrees with the engine (implemented flags), mods in registry order', () => {
    expect(DS_MOD_IMPLS.map((m) => m.id)).toEqual(DS_MODS.map((m) => m.id));
    for (const impl of DS_MOD_IMPLS) expect(dsModStatus(impl.id).implemented, impl.id).toBe(impl.implemented);
    const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/core/diamond/test-status.json'), 'utf8')) as { mods: Record<string, unknown> };
    expect(Object.keys(json.mods).sort()).toEqual(DS_MODS.map((m) => m.id).sort());
  });
});

// ------------------------------------------------------------------------------------------------ settings + links
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomDiamond(r: () => number, withTest: boolean): DiamondSettings {
  let s: DiamondSettings = { enabled: r() < 0.8 };
  for (const def of DS_MODS) {
    if (def.testOnly && !withTest) continue;
    if (r() < 0.5) s = setDiamondModEnabled(s, def.id, true);
    for (const p of def.params) {
      if (r() < 0.6) continue;
      if (p.kind === 'bool') s = setDiamondParam(s, def.id, p.id, r() < 0.5);
      else if (p.kind === 'int') s = setDiamondParam(s, def.id, p.id, p.min + Math.floor(r() * (p.max - p.min + 1)));
      else if (p.kind === 'choice') s = setDiamondParam(s, def.id, p.id, p.choices[Math.floor(r() * p.choices.length)]!.value);
      else if (p.kind === 'multi') s = setDiamondParam(s, def.id, p.id, p.choices.filter(() => r() < 0.5).map((c) => c.value));
      else for (const b of p.bosses) if (r() < 0.5) s = setDiamondBossParam(s, def.id, p.id, b, p.choices[Math.floor(r() * p.choices.length)]!.value);
    }
  }
  if (r() < 0.2) s = { ...s, restampMarkers: false };
  return s;
}

const norm = (s: DiamondSettings | null | undefined) => compactDiamondSettings(normalizeDiamondSettings(s));

describe('DiamondSoul settings and share links', () => {
  it('normalizes: clamps numbers, drops unknown values, locked params stay default, test-only gated when asked', () => {
    const n = normalizeDiamondSettings({
      enabled: true,
      mods: {
        chaosDvd: { enabled: true, params: { speed: 9999, when: 'nonsense', flash: 'yes' as unknown as boolean } },
        balore: { enabled: true, params: { double: true } },
        gym: { enabled: true },
        nonsense: { enabled: true },
      } as DiamondSettings['mods'],
    });
    expect(n.mods.chaosDvd.params).toMatchObject({ speed: 400, when: 'wholeFight', flash: false });
    expect(n.mods.balore.params.double).toBe(false);
    expect(n.mods.gym.enabled).toBe(true);
    expect('nonsense' in n.mods).toBe(false);
    const prod = normalizeDiamondSettings({ enabled: true, mods: { gym: { enabled: true, params: { mailbox: false } }, chaosDvd: { enabled: true, params: { when: 'spikesOnly' } } } }, { allowTest: false });
    // the boss gym is offered in production for practice (2026-10-23); its dev-only parameter goes back to its default
    expect(prod.mods.gym.enabled).toBe(true);
    expect(prod.mods.gym.params.mailbox).toBe(true);
    expect(prod.mods.chaosDvd.params.when).toBe('wholeFight');
    // the compact form of the master switch alone is exactly { enabled: true }
    expect(norm({ enabled: true })).toEqual({ enabled: true });
    expect(norm(setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, 'chaosDvd', true), 'chaosDvd', false))).toEqual({ enabled: true });
  });

  it('link keys do not collide; ds=1 alone round-trips as before; dso / dsdbg only when needed', () => {
    const all = [...FUSE_QUERY_KEYS, ...QOL_QUERY_KEYS, ...DS_QUERY_KEYS];
    expect(new Set(all).size).toBe(all.length);
    expect(DS_QUERY_KEYS).toContain('dso');
    expect(DS_QUERY_KEYS).toContain('dsdbg');
    const s = plainPreset('CopperSoul2026');
    s.diamond = { enabled: true };
    const q = encodeShareQuery(s);
    expect(q).toContain('&ds=1&');
    expect(q).not.toContain('dso=');
    expect(parseShareUrl(q).settings.diamond).toEqual({ enabled: true });
    s.diamond = setDiamondModEnabled({ enabled: true }, 'deathSickles', true);
    expect(encodeShareQuery(s)).toMatch(/&ds=1&dso=[01][\w-]+&/);
    expect(encodeShareQuery(s)).not.toContain('dsdbg=');
    s.diamond = { enabled: false };
    expect(encodeShareQuery(s)).not.toMatch(/ds=|dso=/);
  });

  it('round-trips 500 random DiamondSoul settings through the share link (dev build reads dsdbg)', () => {
    const r = rng(1234);
    for (let i = 0; i < 500; i++) {
      const s = plainPreset(i % 2 ? 'CopperSoul2026' : 'fuse:Normal');
      s.diamond = randomDiamond(r, true);
      const q = encodeShareQuery(s);
      const back = parseShareUrl(q, { allowDiamondTest: true });
      expect(back.warnings).toEqual([]);
      expect(norm(back.settings.diamond)).toEqual(norm(s.diamond));
      expect(encodeShareQuery(back.settings)).toBe(q);
      expect(diamondSettingsHash(back.settings.diamond)).toBe(diamondSettingsHash(s.diamond));
    }
  });

  it('a production build reads the practice gym from dsdbg (its dev-only parameters dropped); bad and newer dso values warn and keep what they can', () => {
    const withGym = setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, 'gym', true), 'deathSickles', true);
    const link = encodeDiamondLink(withGym);
    expect(link.dsdbg).toBeTruthy();
    const prod = decodeDiamondLink({ ds: '1', dso: link.dso, dsdbg: link.dsdbg }, { allowTest: false });
    expect(prod.warnings).toEqual([]);
    expect(activeDiamondMods(prod.settings)).toEqual(['deathSickles', 'gym']);
    expect(diamondIsTestBuild(prod.settings)).toBe(true); // still a -DSTEST build
    // the gym's dev-only parameter (the emulator mailbox) is reset with the usual test-variant warning
    const mb = encodeDiamondLink(setDiamondParam(withGym, 'gym', 'mailbox', false));
    const prodMb = decodeDiamondLink({ ds: '1', dso: mb.dso, dsdbg: mb.dsdbg }, { allowTest: false });
    expect(normalizeDiamondSettings(prodMb.settings).mods.gym.params.mailbox).toBe(true);
    expect(prodMb.warnings.length).toBe(1);
    const dev = decodeDiamondLink({ ds: '1', dso: link.dso, dsdbg: link.dsdbg }, { allowTest: true });
    expect(activeDiamondMods(dev.settings)).toEqual(['deathSickles', 'gym']);
    // test variants of normal mods are reset to the normal values by a production parse
    const variant = setDiamondParam(setDiamondModEnabled({ enabled: true }, 'weaponPerKill', true), 'weaponPerKill', 'order', 'roll');
    const vl = encodeDiamondLink(variant);
    expect(vl.dsdbg).toBeNull();
    const vp = decodeDiamondLink({ ds: '1', dso: vl.dso, dsdbg: null });
    expect(normalizeDiamondSettings(vp.settings).mods.weaponPerKill.params.order).toBe('byBoss'); // the default (by kill number until 2026-10-24)
    expect(vp.warnings.some((w) => w.includes('test variants'))).toBe(true);
    expect(normalizeDiamondSettings(decodeDiamondLink({ ds: '1', dso: vl.dso, dsdbg: null }, { allowTest: true }).settings).mods.weaponPerKill.params.order).toBe('roll');
    // unknown layout version
    expect(decodeDiamondLink({ ds: '1', dso: encodeQolBytes([9, 0]), dsdbg: null }).warnings[0]).toMatch(/layout 9/);
    // unreadable value
    expect(decodeDiamondLink({ ds: '1', dso: '0!!', dsdbg: null }).warnings[0]).toMatch(/cannot be read/);
    // an unknown mod record (code 200) is skipped; a record with an extra trailing param byte is read
    const bytes = diamondLinkBytes(setDiamondModEnabled({ enabled: true }, 'deathSickles', true)).dso!;
    const extra = [...bytes, 200, 2, 1, 7];
    const r = decodeDiamondLink({ ds: '1', dso: encodeQolBytes(extra), dsdbg: null });
    expect(activeDiamondMods(r.settings)).toEqual(['deathSickles']);
    expect(r.warnings.some((w) => w.includes('does not know'))).toBe(true);
    // a record cut before its params: the params take their defaults
    const death = dsMod('deathSickles')!;
    const short = [1, 0, death.code, 1, 1];
    const sr = decodeDiamondLink({ ds: '1', dso: encodeQolBytes(short), dsdbg: null });
    expect(normalizeDiamondSettings(sr.settings).mods.deathSickles).toEqual({ enabled: true, params: { level: 'hard' } });
    // ds absent + dso present: settings kept, DiamondSoul off
    expect(decodeDiamondLink({ ds: null, dso: encodeQolBytes(bytes), dsdbg: null }).settings!.enabled).toBe(false);
    expect(decodeDiamondLink({ ds: null, dso: null, dsdbg: null }).settings).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------ RNG + markers
describe('DiamondSoul RNG and the ChecksumDisplay port', () => {
  it('dsRng = FNV-1a("DiamondSoul/<tag>/<seed>") + mulberry32, int(n) = floor(u32 * n / 2^32), one stream per tag', () => {
    // reference (tools/re/diamond/proto/sw-roll.mjs), with BigInt for int()
    const ref = (tag: string, seed: number) => {
      let h = 0x811c9dc5;
      for (const c of Buffer.from(`DiamondSoul/${tag}/${seed}`, 'utf8')) {
        h ^= c;
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      let s = h >>> 0;
      const next = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return (t ^ (t >>> 14)) >>> 0;
      };
      return { next, int: (n: number) => Number((BigInt(next()) * BigInt(n)) >> 32n) };
    };
    for (const [tag, seed] of [['enemySpeed', 0], ['weaponPerKill', -2147483648], ['roomEffects/boss', 2147483647], ['chaosDvd', 12345]] as const) {
      const a = dsRng(tag, seed);
      const b = ref(tag, seed);
      for (let i = 0; i < 200; i++) {
        const n = 1 + (i % 113) * 37;
        expect(a.int(n)).toBe(b.int(n));
      }
    }
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(dsRng('a', 1).next()).not.toBe(dsRng('b', 1).next());
    expect(dsRng('a', 1).shuffle([1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('JavaRandom, the hash and the pairs equal the verified re-implementation in tools/re/combo-oracle.js', () => {
    const oracle = require(path.join(ROOT, 'tools/re/combo-oracle.js')) as {
      JRandom: new (s: number) => { nextInt(n: number): number };
      cdHash(b: Uint8Array): number;
      cdPairsFromHash(h: number): [number, number][];
    };
    for (const seed of [0, 1, -1, 42, 0x12345678, -2147483648, 2147483647]) {
      const a = new JavaRandom(seed);
      const b = new oracle.JRandom(seed);
      for (const bound of [1, 2, 7, 16, 35, 1000, 0x7fffffff]) expect(a.nextInt(bound)).toBe(b.nextInt(bound));
      expect(markerPairsFromHash(seed)).toEqual(oracle.cdPairsFromHash(seed));
    }
    // hash over a synthetic 1 MiB "ROM" with the ChecksumDisplay ranges restored from another buffer
    const r = rng(7);
    const rom = new Uint8Array(0x710000).map(() => Math.floor(r() * 256));
    const input = rom.slice();
    for (let i = 0x701400; i < 0x701484; i++) input[i] = (input[i]! + 1) & 255;
    for (let i = 0x64e8; i < 0x64f0; i++) input[i] = (input[i]! + 3) & 255;
    const pre = rom.slice();
    pre.set(input.subarray(0x701400, 0x701484), 0x701400);
    pre.set(input.subarray(0x64e8, 0x64f0), 0x64e8);
    expect(markerHash(rom, input)).toBe(oracle.cdHash(pre));
    // overrides (the palette-neutral view) count like changed bytes
    const ov = [{ offset: 0x100, value: 5 }, { offset: 0x200001, value: 250 }];
    const pre2 = pre.slice();
    for (const o of ov) pre2[o.offset] = o.value;
    expect(markerHash(rom, input, ov)).toBe(oracle.cdHash(pre2));
    // restamp writes the 48-byte table read back by readMarkerPairs
    const pairs = markerPairsFromHash(1234);
    const t = new Uint8Array(0x710000);
    t.set(markerTableBytes(pairs), 0x701400);
    expect(readMarkerPairs(t)).toEqual(pairs);
    // no ChecksumDisplay hook -> nothing written
    const plain = new Uint8Array(0x710000);
    expect(restampMarkers(plain, plain).written).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ compat
describe('DiamondSoul compatibility rules (design 2.11)', () => {
  const ids = (s: CombinedSettings) => analyzeCompatibility(s).map((w) => w.id);
  const withMods = (mods: DsModId[], base = 'CopperSoul2026'): CombinedSettings => {
    const s = plainPreset(base);
    let d: DiamondSettings = { enabled: true };
    for (const m of mods) d = setDiamondModEnabled(d, m, true);
    s.diamond = d;
    return s;
  };

  it('flags each documented interaction, with working fixes', () => {
    expect(ids(plainPreset('CopperSoul2026'))).toEqual([]);
    expect(ids({ ...plainPreset('CopperSoul2026'), diamond: { enabled: true } })).toEqual([]);
    const relink = withMods(['deathSickles']);
    relink.patches = { mode: 'relink', objects: [{ name: 'a.o', bytes: new Uint8Array(1) }] };
    const rw = analyzeCompatibility(relink).find((w) => w.id === 'diamond-relink')!;
    expect(rw.severity).toBe('error');
    for (const f of rw.fixes) expect(ids(f.settings)).not.toContain('diamond-relink');

    const dvdDouble = withMods(['chaosDvd']);
    dvdDouble.fuse.options = { ...dvdDouble.fuse.options, chaos: 'Double' };
    const w = analyzeCompatibility(dvdDouble).find((x) => x.id === 'diamond-dvd-double')!;
    expect(w.severity).toBe('warning');
    expect(ids(w.fixes[0]!.settings)).not.toContain('diamond-dvd-double');
    const dvdVanilla = withMods(['chaosDvd'], 'fuse:Normal');
    expect(ids(dvdVanilla)).toContain('diamond-dvd-vanilla');
    expect(ids(withMods(['chaosDvd']))).not.toContain('diamond-dvd-vanilla'); // CopperSoul 2026 uses chaos=Spiral

    const snake = withMods(['chaosDesperation']);
    snake.fuse.options = { ...snake.fuse.options, chaos: 'Double' };
    expect(ids(snake)).toContain('diamond-snake-double');

    const weapon = withMods(['weaponPerKill']);
    weapon.qol = { ...weapon.qol!, enableBossKillGearReset: false };
    expect(ids(weapon)).toEqual(expect.arrayContaining(['diamond-weapon-mirror', 'diamond-weapon-noreset']));
    expect(ids(withMods(['weaponPerKill']))).not.toContain('diamond-weapon-mirror'); // CopperSoul QoL resets gear
    // by boss (the default) with Julius or Graham not counted and the mirror on: the review of 2026-10-24 added an info
    // note (after a load the QoL reset at that kill gave the starting weapon); since the site owner's decision of the
    // same day a resync keeps the weapon Soma holds, like the armor, so no note in any of these combinations
    const noJulius = withMods(['weaponPerKill']);
    noJulius.diamond = setDiamondParam(noJulius.diamond, 'weaponPerKill', 'countJulius', false);
    const noBoth = { ...noJulius, diamond: setDiamondParam(noJulius.diamond, 'weaponPerKill', 'countGraham', false) };
    expect(normalizeDiamondSettings(noBoth.diamond).mods.weaponPerKill.params).toEqual(expect.objectContaining({ order: 'byBoss', mirror: true, countJulius: false, countGraham: false }));
    for (const s of [noJulius, noBoth, { ...noJulius, diamond: setDiamondParam(noJulius.diamond, 'weaponPerKill', 'order', 'roll') }, withMods(['weaponPerKill'])]) {
      expect(ids(s)).not.toContain('diamond-weapon-reload');
      expect(ids(s).filter((x) => x.startsWith('diamond-weapon'))).toEqual([]);
    }

    const gym = withMods(['gym']);
    expect(analyzeCompatibility(gym).find((x) => x.id === 'diamond-test-build')!.severity).toBe('warning');
    expect(ids(withMods(['greatArmor'], 'fuse:Area'))).toContain('diamond-boss-shuffle');
    const swarm = withMods(['creakingSkull']);
    expect(ids(swarm)).toContain('diamond-swarm-enemy'); // CopperSoul 2026 shuffles enemies

    // the IPS footprint check names the mod and the site
    const ips = withMods(['deathSickles'], 'fuse:Normal');
    const rec = [...Buffer.from('PATCH'), 0x0b, 0xe9, 0x2e, 0, 2, 0x3f, 0x20, ...Buffer.from('EOF')];
    ips.patches = { mode: 'ips', before: [{ name: 'x.ips', bytes: Uint8Array.from(rec) }], after: [] };
    expect(analyzeCompatibility(ips).find((x) => x.id === 'diamond-ips-site')!.message).toContain('0x080BE92E');
    // fusecv's JB-X patch (its footprint: the stub at 0x0800F71C and its code at 0x0870A000): an error with
    // DiamondSoul's JB-X on, a warning with Second Julius on, an info pointing to it otherwise (tests/diamond-jbx.test.ts
    // has the details)
    const jbxRec = (off: number, n: number) => [(off >> 16) & 255, (off >> 8) & 255, off & 255, n >> 8, n & 255, ...new Array<number>(n).fill(1)];
    const jbxIps = Uint8Array.from([...Buffer.from('PATCH'), ...jbxRec(0x00f71c, 8), ...jbxRec(0x70a000, 0xb8), ...Buffer.from('EOF')]);
    const jbxOn = withMods(['jbx']);
    jbxOn.patches = { mode: 'ips', before: [], after: [{ name: 'aos_jb-x.ips', bytes: jbxIps }] };
    const je = analyzeCompatibility(jbxOn).find((x) => x.id === 'diamond-jbx-ips')!;
    expect(je.severity).toBe('error');
    for (const f of je.fixes) expect(ids(f.settings)).not.toContain('diamond-jbx-ips');
    const jbxOff = { ...plainPreset('CopperSoul2026'), patches: jbxOn.patches };
    expect(analyzeCompatibility(jbxOff).find((x) => x.id === 'diamond-jbx-ips-info')!.severity).toBe('info');
    expect(ids(jbxOff)).not.toContain('diamond-jbx-ips-twin'); // CopperSoul 2026 has no Second Julius
    // with Second Julius on (the DiamondSoul preset's ruleset) it takes the IPS's Julius over: a warning, whose fixes
    // (DiamondSoul's JB-X instead, or Second Julius off) clear it
    const jbxTwin = { ...plainPreset('DiamondSoul'), patches: jbxOn.patches };
    expect(activeDiamondMods(jbxTwin.diamond)).toContain('juliusTwin');
    const jt = analyzeCompatibility(jbxTwin).find((x) => x.id === 'diamond-jbx-ips-twin')!;
    expect(jt.severity).toBe('warning');
    expect(jt.suggestion).not.toContain('Nothing to change');
    expect(ids(jbxTwin)).not.toContain('diamond-jbx-ips-info');
    expect(jt.fixes.map((f) => f.label)).toEqual(["Use DiamondSoul's JB-X instead", 'Turn Second Julius off']);
    for (const f of jt.fixes) expect(ids(f.settings)).not.toContain('diamond-jbx-ips-twin');
    expect(ids(jt.fixes[0]!.settings).filter((x) => x.startsWith('diamond-jbx'))).toEqual([]);
    expect(activeDiamondMods(jt.fixes[0]!.settings.diamond)).toEqual(expect.arrayContaining(['jbx', 'juliusTwin']));
    expect(activeDiamondMods(jt.fixes[1]!.settings.diamond)).not.toContain('juliusTwin');
    expect(ids(jt.fixes[1]!.settings)).toContain('diamond-jbx-ips-info');

    // every mod is implemented now: no "not implemented yet" note for any of them
    expect(ids(withMods(DS_MODS.filter((m) => !m.testOnly).map((m) => m.id)))).not.toContain('diamond-not-implemented');
  });
});

// ------------------------------------------------------------------------------------------------ engine
/** An 8 MiB synthetic "ROM" with the vanilla bytes at the sites the stand-ins write (assembled values). */
function syntheticRom(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  rom.set([0x6d, 0x30, 0x04, 0x08], 0x043104); // HPDisplayUpdate|1 literal
  rom.set([0x30, 0xb5, 0x04, 0x1c, 0x0d, 0x1c, 0x0c, 0x48], 0x0009a0); // SetInputOverride prologue
  rom.set([0x7f, 0x20], 0x0be92e);
  rom.set([0x3f, 0x20], 0x0be93c);
  rom.set([1, 2, 3, 4, 5, 6, 7, 8], 0x1075b8); // speed trampoline slot (French text)
  return rom;
}

/** Stand-in templates for two mods' modules: chaosDvd (a slot + frame hook) and deathSickles (sites only). */
const FAKE_TEMPLATES: Record<string, DsModuleTemplates> = {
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
    expect: { masknormal: { site: '0x080BE92E', len: 2, hex: '7f20' }, maskhard: { site: '0x080BE93C', len: 2, hex: '3f20' } },
  },
};

function standIn(id: DsModId, apply: DsModImpl['apply']): DsModImpl {
  return { id, implemented: true, apply };
}

function deps(over: Partial<Record<DsModId, DsModImpl>>, templates = FAKE_TEMPLATES): DiamondEngineDeps {
  return { layout: DS_LAYOUT, templates, impls: DS_MOD_IMPLS.map((m) => over[m.id] ?? m) };
}

const dvdImpl = standIn('chaosDvd', (api) => {
  const speed = api.params.speed as number;
  api.writeAt('chaosDvd', 'dvd_opts', 0, [1, speed & 255]);
  const r = api.rng();
  api.writeAt('chaosDvd', 'dvd_opts', 2, [r.int(256)]);
  api.spoiler(`Chaos: Spiral DVD core (${(speed / 100).toFixed(2)} px/frame)`);
});
const deathImpl = standIn('deathSickles', (api) => {
  const mask = { hard: 0x3f, harder: 0x1f, hardest: 0x0f }[api.params.level as string]!;
  api.write(0x080be92e, [mask, 0x20]);
  api.write(0x080be93c, [Math.min(mask, 0x3f), 0x20]);
  api.spoiler(`Death: sickle mask ${mask}`);
});

describe('DiamondSoul engine (stand-in mods, synthetic ROM)', () => {
  it('with every mod off, or only unimplemented mods, returns the input itself and writes nothing', () => {
    const rom = syntheticRom();
    // (compared by identity: a failed toBe/toEqual on two 8 MiB arrays makes vitest's diff run out of memory)
    for (const s of [{ enabled: false }, { enabled: true }, setDiamondModEnabled({ enabled: false }, 'chaosDvd', true)] as DiamondSettings[]) {
      const r = diamondLayer.apply(rom, s, { seed: 1 });
      expect(r.rom === rom).toBe(true);
      expect(r.writes).toEqual([]);
      expect(r.spoiler).toEqual([]);
    }
    // every mod switched off but with non-default parameters: still nothing
    let offParams: DiamondSettings = { enabled: true };
    offParams = setDiamondParam(setDiamondModEnabled(offParams, 'deathSickles', false), 'deathSickles', 'level', 'hardest');
    offParams = setDiamondParam(offParams, 'chaosDvd', 'speed', 100);
    expect(diamondLayer.apply(rom, offParams, { seed: 1 }).rom === rom).toBe(true);
    // a switched-on mod that is not implemented (a stand-in: every real mod is implemented) only warns
    const stub: DsModImpl = { id: 'chaosDvd', implemented: false, apply: () => {} };
    const r = applyDiamondWith(deps({ chaosDvd: stub }), rom, setDiamondModEnabled({ enabled: true }, 'chaosDvd', true), { seed: 1 });
    expect(r.rom === rom).toBe(true);
    expect(r.writes).toEqual([]);
    expect(r.warnings[0]).toMatch(/not implemented yet/);
    // the real deps: every mod of the list (and the gym) is implemented, in registry order
    expect(DIAMOND_ENGINE_DEPS.impls.map((m) => m.id)).toEqual(DS_MODS.map((m) => m.id));
    expect(DIAMOND_ENGINE_DEPS.impls.every((m) => m.implemented)).toBe(true);
  });

  it('writes the core, the module slot, the hook table, options and the header only inside the allocation map', () => {
    const rom = syntheticRom();
    let s: DiamondSettings = setDiamondModEnabled({ enabled: true }, 'chaosDvd', true);
    s = setDiamondModEnabled(s, 'deathSickles', true);
    s = setDiamondParam(s, 'deathSickles', 'level', 'harder');
    const r = applyDiamondWith(deps({ chaosDvd: dvdImpl, deathSickles: deathImpl }), rom, s, { seed: 77 });
    expect(r.rom).not.toBe(rom);
    const fresh = syntheticRom();
    expect(rom.every((b, i) => b === fresh[i])).toBe(true); // input untouched
    // every changed byte lies in a reported write, and every write in a layout range of its owner
    const changed: number[] = [];
    for (let i = 0; i < rom.length; i++) if (rom[i] !== r.rom[i]) changed.push(i + GBA);
    for (const a of changed) expect(r.writes.some((w) => a >= w.start && a < w.endExclusive), a.toString(16)).toBe(true);
    const inLayout = (a: number, e: number) =>
      Object.values(DS_LAYOUT.modules).some((m) => m.rom.some((x) => a >= x.start && e <= x.endExclusive)) ||
      Object.values(DS_LAYOUT.sites).some((x) => a >= x.start && e <= x.endExclusive);
    for (const w of r.writes) expect(inLayout(w.start, w.endExclusive), `${w.owner} ${w.start.toString(16)}`).toBe(true);
    expect(new Set(r.writes.map((w) => w.owner))).toEqual(new Set(['core', 'chaosDvd', 'deathSickles', 'header', 'credits']));
    // the frame hook literal points at ds_dispatch|1, the stamp stub is in place
    const rd32 = (a: number) => (r.rom[a - GBA]! | (r.rom[a - GBA + 1]! << 8) | (r.rom[a - GBA + 2]! << 16) | (r.rom[a - GBA + 3]! << 24)) >>> 0;
    const core = DS_TEMPLATES.core!;
    expect(rd32(0x08043104)).toBe((0x087b0000 + parseInt(core.symbols.ds_dispatch!, 16)) | 1);
    expect(rd32(0x080009a4)).toBe((0x087b0000 + parseInt(core.symbols.ds_input_stamp!, 16)) | 1);
    // hook table entry 5 = dvd_frame|1, others 0
    const table = 0x087b0000 + parseInt(core.symbols.ds_hook_table!, 16);
    for (let i = 0; i < 16; i++) expect(rd32(table + 4 * i)).toBe(i === 5 ? (0x087b2008 | 1) : 0);
    // options, RAM hole, cross-module BL into the core
    expect([r.rom[0x7b2000], r.rom[0x7b2001]]).toEqual([1, 50]);
    expect(rd32(0x087b2008)).toBe(0x0203f200);
    // death: Harder = 0x1F in both immediates
    expect([...r.rom.subarray(0x0be92e, 0x0be930), ...r.rom.subarray(0x0be93c, 0x0be93e)]).toEqual([0x1f, 0x20, 0x1f, 0x20]);
    // header
    expect(Buffer.from(r.rom.subarray(0x7b0000, 0x7b0005)).toString('latin1')).toBe('DSOUL');
    expect(r.rom[0x7b0006]).toBe(DS_LAYOUT.version);
    expect(rd32(0x087b0008)).toBe((1 << dsMod('chaosDvd')!.code) | (1 << dsMod('deathSickles')!.code));
    // the settings hash covers what was applied (DS-BYTES-2): the two applied mods' records
    expect(rd32(0x087b000c)).toBe(
      diamondAppliedHash(normalizeDiamondSettings(s), [
        { id: 'chaosDvd', applied: true },
        { id: 'deathSickles', applied: true },
      ]),
    );
    // the credit text, at the header's credit pointer (the 1 KiB credits slot, DS-BYTES-1)
    expect(rd32(0x087b0010)).toBe(DS_LAYOUT.modules.credits!.rom[0]!.start);
    expect(Buffer.from(r.rom.subarray(rd32(0x087b0010) - GBA, rd32(0x087b0010) - GBA + 16)).toString('latin1')).toBe('DiamondSoul. fus');
    // spoiler block, credits
    expect(r.spoiler[0]).toMatch(/^DiamondSoul: applied \(layout 1, settings hash [0-9A-F]{8}\)$/);
    expect(r.spoiler).toContain('  Chaos: Spiral DVD core (0.50 px/frame)');
    expect(r.credits.some((c) => c.startsWith('fusecv:'))).toBe(true);
    expect(r.testBuild).toBe(false);
  });

  it('keeps each mod\'s RNG stream independent of the other mods', () => {
    const rom = syntheticRom();
    const d = deps({ chaosDvd: dvdImpl, deathSickles: deathImpl });
    const one = applyDiamondWith(d, rom, setDiamondModEnabled({ enabled: true }, 'chaosDvd', true), { seed: 5 });
    const two = applyDiamondWith(d, rom, setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, 'chaosDvd', true), 'deathSickles', true), { seed: 5 });
    expect(one.rom[0x7b2002]).toBe(two.rom[0x7b2002]);
    expect(one.rom[0x7b2002]).toBe(dsRng('chaosDvd', 5).int(256));
    const other = applyDiamondWith(d, rom, setDiamondModEnabled({ enabled: true }, 'chaosDvd', true), { seed: 6 });
    expect(other.rom[0x7b2002]).toBe(dsRng('chaosDvd', 6).int(256));
  });

  it('refuses writes outside the allocation, sites without EXPECT, changed sites, a used block and a taken frame hook', () => {
    const rom = syntheticRom();
    const on = (id: DsModId) => setDiamondModEnabled({ enabled: true }, id, true);
    const bad = (apply: DsModImpl['apply']) => () => applyDiamondWith(deps({ chaosDvd: standIn('chaosDvd', apply) }), rom, on('chaosDvd'), { seed: 1 });
    expect(bad((api) => api.write(0x087b3000, [1]))).toThrowError(expect.objectContaining({ code: 'WRITE_OUTSIDE_ALLOCATION' }));
    expect(bad((api) => api.write(0x087b0100, [1]))).toThrowError(expect.objectContaining({ code: 'WRITE_OUTSIDE_ALLOCATION' })); // the core is the engine's
    expect(bad((api) => api.writeTemplate('core', 'core_code'))).toThrowError(expect.objectContaining({ code: 'WRITE_OUTSIDE_ALLOCATION' }));
    expect(bad((api) => void api.symbol('core', 'ds_spawn'))).not.toThrow();
    expect(bad((api) => api.write(0x080be92e, [1]))).toThrowError(expect.objectContaining({ code: 'WRITE_OUTSIDE_ALLOCATION' }));
    expect(bad((api) => api.writeAt('swarms', 'x', 0, [1]))).toThrowError(expect.objectContaining({ code: 'BAD_REFERENCE' }));
    expect(bad((api) => void api.rng('a b'))).toThrowError(expect.objectContaining({ code: 'BAD_REFERENCE' }));
    // a site without an EXPECT entry
    const noExpect = { ...FAKE_TEMPLATES, deathSickles: { ...FAKE_TEMPLATES.deathSickles!, expect: {} } };
    expect(() => applyDiamondWith(deps({ deathSickles: deathImpl }, noExpect), rom, on('deathSickles'), { seed: 1 })).toThrowError(expect.objectContaining({ code: 'NO_EXPECT' }));
    // a site an IPS patch changed
    const changed = syntheticRom();
    changed[0x0be92e] = 0x5f;
    expect(() => applyDiamondWith(deps({ deathSickles: deathImpl }), changed, on('deathSickles'), { seed: 1 })).toThrowError(
      expect.objectContaining({ code: 'SITE_CHANGED', address: 0x080be92e }),
    );
    // the DiamondSoul block already used
    const used = syntheticRom();
    used[0x7c0000] = 1;
    expect(() => applyDiamondWith(deps({ deathSickles: deathImpl }), used, on('deathSickles'), { seed: 1 })).toThrowError(expect.objectContaining({ code: 'DS_BLOCK_USED' }));
    // a third-party per-frame hook
    const hooked = syntheticRom();
    hooked.set([0x01, 0x00, 0x7d, 0x08], 0x043104);
    expect(() => applyDiamondWith(deps({ chaosDvd: dvdImpl }), hooked, on('chaosDvd'), { seed: 1 })).toThrowError(expect.objectContaining({ code: 'FRAME_HOOK_TAKEN' }));
    // a trampoline that differs from the clean ROM (checked only when the clean ROM is known)
    const tramp = standIn('enemySpeed', (api) => api.write(0x081075b8, [0, 0x4a, 0x10, 0x47, 1, 0x40, 0x7b, 0x08]));
    const speedTpl = { ...FAKE_TEMPLATES, enemySpeed: { ...FAKE_TEMPLATES.deathSickles!, module: 'enemySpeed', expect: {} } };
    const clean = syntheticRom();
    clean[0x1075b8] = 9;
    expect(() => applyDiamondWith(deps({ enemySpeed: tramp }, speedTpl), rom, on('enemySpeed'), { seed: 1, cleanRom: clean })).toThrowError(
      expect.objectContaining({ code: 'TRAMPOLINE_CHANGED' }),
    );
    expect(() => applyDiamondWith(deps({ enemySpeed: tramp }, speedTpl), rom, on('enemySpeed'), { seed: 1, cleanRom: rom })).not.toThrow();
    // missing templates / public-build stub
    const stub = { ...FAKE_TEMPLATES, chaosDvd: { ...FAKE_TEMPLATES.chaosDvd!, stub: true } };
    expect(() => applyDiamondWith(deps({ chaosDvd: dvdImpl }, stub), rom, on('chaosDvd'), { seed: 1 })).toThrowError(expect.objectContaining({ code: 'NOT_INCLUDED' }));
    const none = { ...FAKE_TEMPLATES } as Record<string, DsModuleTemplates>;
    delete none.chaosDvd;
    expect(() => applyDiamondWith(deps({ chaosDvd: dvdImpl }, none), rom, on('chaosDvd'), { seed: 1 })).toThrowError(expect.objectContaining({ code: 'TEMPLATES_MISSING' }));
    expect(() => applyDiamondWith(deps({ chaosDvd: dvdImpl }), new Uint8Array(0x100000), on('chaosDvd'), { seed: 1 })).toThrowError(expect.objectContaining({ code: 'ROM_TOO_SMALL' }));
    expect(new DiamondError('SITE_CHANGED', 'x').name).toBe('DiamondError');
  });

  it('a shared module\'s owner writes the module-wide configuration once, also while the owner itself is off', () => {
    const rom = syntheticRom();
    const reTpl = {
      ...FAKE_TEMPLATES,
      roomEffects: { ...FAKE_TEMPLATES.chaosDvd!, module: 'roomEffects', frameHook: { index: 1, label: 'dvd_frame' }, symbols: { dvd_opts: '0x1000', dvd_frame: '0x1008' }, templates: { code: { ...FAKE_TEMPLATES.chaosDvd!.templates.code!, site: 'DS+0x1000' } } },
    };
    const calls: string[] = [];
    const owner: DsModImpl = {
      id: 'roomEffects',
      implemented: true,
      apply: () => calls.push('roomEffects.apply'),
      applyModule: (api) => {
        calls.push(`module by ${api.id}`);
        // one byte per boss with an effect, from the owner's per-boss stream
        for (const b of api.arena().filter((x) => x.effectOwner)) {
          const bit = { greatArmor: 15, creakingSkull: 11 }[b.boss as 'greatArmor' | 'creakingSkull'];
          const mode = b.roomEffect === 'random' ? 1 + api.rng(`boss/${b.boss}`).int(2) : b.roomEffect === 'windy' ? 1 : 2;
          api.writeAt('roomEffects', 'dvd_opts', bit === 15 ? 2 : 3, [mode]);
        }
        api.spoiler(`Room effects: ${api.arena().filter((x) => x.effectOwner).map((x) => x.boss).join(', ')}`);
      },
    };
    const ga = standIn('greatArmor', (api) => calls.push(`${api.id}.apply`));
    const cs = standIn('creakingSkull', (api) => calls.push(`${api.id}.apply`));
    // (the owner, Windy / bouncy arenas, is retired since 2026-10-22: never on, its module still written for the challenges)
    let s = setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, 'greatArmor', true), 'creakingSkull', true);
    s = setDiamondParam(setDiamondParam(s, 'greatArmor', 'swarm', 'off'), 'creakingSkull', 'swarm', 'off');
    const d = deps({ roomEffects: owner, greatArmor: ga, creakingSkull: cs }, reTpl);
    const r = applyDiamondWith(d, rom, s, { seed: 3 });
    expect(calls).toEqual(['module by roomEffects', 'creakingSkull.apply', 'greatArmor.apply']);
    expect(r.rom[0x7b1002]).toBe(1 + dsRng('roomEffects/boss/greatArmor', 3).int(2));
    expect(r.rom[0x7b1003]).toBe(1 + dsRng('roomEffects/boss/creakingSkull', 3).int(2));
    expect(r.spoiler).toContain('  Room effects: creakingSkull, greatArmor');
    // switching Creaking Skull off does not change Great Armor's roll; the hook-table entry is the module's
    const r2 = applyDiamondWith(d, rom, setDiamondModEnabled(s, 'creakingSkull', false), { seed: 3 });
    expect(r2.rom[0x7b1002]).toBe(r.rom[0x7b1002]);
    expect(r2.rom[0x7b1003]).toBe(0);
  });

  it('needs a module only while its parameter is on; a public build without the Xanthus module drops just that part', () => {
    const rom = syntheticRom();
    const swTpl = { ...FAKE_TEMPLATES.chaosDvd!, module: 'swarms', frameHook: { index: 2, label: 'dvd_frame' }, symbols: { dvd_opts: '0x3000', dvd_frame: '0x3008' }, templates: { code: { ...FAKE_TEMPLATES.chaosDvd!.templates.code!, site: 'DS+0x3000' } } };
    const stubRe = { ...FAKE_TEMPLATES.chaosDvd!, module: 'roomEffects', stub: true, frameHook: null, symbols: {}, templates: {} };
    const tpl = { ...FAKE_TEMPLATES, swarms: swTpl, roomEffects: stubRe };
    const ga = standIn('greatArmor', (api) => api.spoiler(`GA swarm ${String(api.params.swarm)}`));
    // the swarm module's real owner would configure the real swarm template: a stand-in owner without applyModule
    const sw = standIn('swarms', () => {});
    const s = setDiamondModEnabled({ enabled: true }, 'greatArmor', true);
    const r = applyDiamondWith(deps({ greatArmor: ga, swarms: sw }, tpl), rom, s, { seed: 1 });
    expect(r.warnings.some((w) => w.includes('roomEffects is not included in this build'))).toBe(true);
    expect(r.writes.some((w) => w.owner === 'swarms')).toBe(true);
    expect(r.writes.some((w) => w.start >= 0x087b1000 && w.start < 0x087b2000)).toBe(false);
    // Xanthus is credited only when his room-effect code is written
    expect(r.credits.some((c) => c.startsWith('Xanthus:'))).toBe(false);
    // with the arena effect off the room-effect module is not needed at all (no warning); with the swarm off neither
    // module is, and the challenge writes nothing but its header bits
    const noEffect = applyDiamondWith(deps({ greatArmor: ga, swarms: sw }, tpl), rom, setDiamondParam(s, 'greatArmor', 'roomEffect', 'off'), { seed: 1 });
    expect(noEffect.warnings).toEqual([]);
    expect(noEffect.credits.some((c) => c.startsWith('Xanthus:'))).toBe(false);
    // the mods that were only the third-party module (Windy / bouncy arenas, the Balore challenge) are retired since
    // 2026-10-22: switched on they stay off, so nothing is applied (no NOT_INCLUDED refusal either)
    const re = standIn('roomEffects', () => {});
    for (const id of ['roomEffects', 'balore'] as const) {
      const off = applyDiamondWith(deps({ roomEffects: re }, tpl), rom, setDiamondModEnabled({ enabled: true }, id, true), { seed: 1 });
      expect(off.writes, id).toEqual([]);
    }
  });

  it('applies the boss gym (practice) in production runs too, and marks the build', () => {
    const rom = syntheticRom();
    const gymTpl = { ...FAKE_TEMPLATES, gym: { ...FAKE_TEMPLATES.chaosDvd!, module: 'gym', frameHook: { index: 0, label: 'dvd_frame' }, symbols: { dvd_opts: '0x8000', dvd_frame: '0x8008' }, templates: { code: { ...FAKE_TEMPLATES.chaosDvd!.templates.code!, site: 'DS+0x8000' } } } };
    const gym = standIn('gym', (api) => api.spoiler('Boss gym: on'));
    const s = setDiamondModEnabled({ enabled: true }, 'gym', true);
    const r = applyDiamondWith(deps({ gym }, gymTpl), rom, s, { seed: 1 });
    expect(r.testBuild).toBe(true);
    expect(r.spoiler[1]).toBe('  TEST BUILD (DiamondSoul debug features) - not for races');
    expect(r.rom[0x7b0007]! & 1).toBe(1);
    const prod = applyDiamondWith(deps({ gym }, gymTpl), rom, s, { seed: 1, test: false });
    expect(prod.testBuild).toBe(true);
    expect(prod.warnings.some((w) => /test-build option/.test(w))).toBe(false);
    expect(Buffer.from(prod.rom).equals(Buffer.from(r.rom))).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ pipeline
function fakeFuse(): FuseEngine {
  return {
    version: FUSE_VERSION,
    bundleSha256: 'f'.repeat(64),
    checksum: (rom) => fuseChecksum(rom),
    async generate(req: FuseGenerateRequest) {
      const out = req.rom.slice();
      out[0] = (out[0]! + 10) & 255;
      return { rom: out, filename: `aosrand_${req.settings.seed}.gba`, spoiler: ['Seed line'], warnings: [] };
    },
  };
}
const fakeQol: QolEngine = { patch: (rom: Bytes) => rom.slice() };

describe('pipeline with DiamondSoul (fake Fuse / QoL, stand-in mods)', () => {
  it('DiamondSoul with relink objects is refused; a pre-check failure becomes DIAMOND_PRECHECK', async () => {
    const rom = syntheticRom();
    const s = plainPreset('fuse:Normal');
    s.diamond = setDiamondModEnabled({ enabled: true }, 'deathSickles', true);
    s.patches = { mode: 'relink', objects: [{ name: 'a.o', bytes: new Uint8Array(4) }] };
    await expect(generateCombined(rom, s, { fuse: fakeFuse(), qol: fakeQol })).rejects.toMatchObject({ code: 'DIAMOND_WITH_RELINK' });
    s.patches = { mode: 'none' };
    const changed = syntheticRom();
    changed[0x0be92e] = 0;
    const layer = createDiamondLayer({ templates: FAKE_TEMPLATES, impls: DS_MOD_IMPLS.map((m) => (m.id === 'deathSickles' ? deathImpl : m)) });
    await expect(generateCombined(changed, s, { fuse: fakeFuse(), qol: fakeQol, diamond: layer })).rejects.toMatchObject({ code: 'DIAMOND_PRECHECK' });
  });

  it('names the file _(ds) (and -DSTEST), adds the DiamondSoul block and credits to the spoiler', async () => {
    const rom = syntheticRom();
    const layer = createDiamondLayer({ templates: FAKE_TEMPLATES, impls: DS_MOD_IMPLS.map((m) => (m.id === 'deathSickles' ? deathImpl : m.id === 'chaosDvd' ? dvdImpl : m)) });
    const s = plainPreset('CopperSoul2026');
    s.fuse.seed = 9;
    s.diamond = setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, 'deathSickles', true), 'chaosDvd', true);
    const r = await generateCombined(rom, s, { fuse: fakeFuse(), qol: fakeQol, diamond: layer });
    expect(r.filename).toBe('aosrand_9_(csqol)_(ds).gba');
    const lines = r.spoiler.split('\n');
    expect(lines).toContain('DiamondSoul layer: applied');
    expect(lines.some((l) => l.startsWith('DiamondSoul settings: Spiral DVD Chaos'))).toBe(true);
    expect(lines.some((l) => l.startsWith('DiamondSoul: applied (layout 1'))).toBe(true);
    expect(lines).toContain('  Death: sickle mask 63');
    expect(lines.join('\n')).not.toMatch(/Jupiter|yemapparatus|monsnoon|woodose|texaninja/); // not credited (the site owner, 2026-10-23)
    expect(lines.some((l) => l.startsWith('  - fusecv: Spiral Chaos'))).toBe(true);
    expect(r.spoiler).toMatch(/Share link: \?.*&ds=1&dso=/);
    // the synthetic ROM has no Fuse marker table: the re-stamp says so and writes nothing there
    expect(lines).toContain('Naming-screen markers: not recomputed (this ROM has no Fuse marker table)');
    // the real engine (loaded lazily by the pipeline) implements both mods: the expected name has _(ds), and so does
    // the output
    expect(expectedOutputName(s)).toBe('aosrand_9_(csqol)_(ds).gba');
    const real = await generateCombined(rom, s, { fuse: fakeFuse(), qol: fakeQol });
    expect(real.filename).toBe('aosrand_9_(csqol)_(ds).gba');
    expect(real.spoiler.split('\n')).toContain('DiamondSoul layer: applied');
    // a layer whose mods are all unimplemented writes nothing and says so
    const none = createDiamondLayer({ templates: FAKE_TEMPLATES, impls: DS_MOD_IMPLS.map((m) => ({ ...m, implemented: false })) });
    const stub = await generateCombined(rom, s, { fuse: fakeFuse(), qol: fakeQol, diamond: none });
    expect(stub.filename).toBe('aosrand_9_(csqol).gba');
    expect(stub.spoiler).toContain('DiamondSoul layer: on, nothing written (no implemented mod is switched on)');
    expect(stub.warnings.some((w) => w.includes('not implemented yet'))).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ docs
describe('docs/DIAMONDSOUL.md', () => {
  it('describes every mod and every parameter of the registry (keep it in sync when a parameter is added)', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/DIAMONDSOUL.md'), 'utf8');
    for (const m of DS_MODS) {
      expect(doc, m.id).toContain(`(\`${m.id}\`)`);
      expect(doc, m.id).toContain(m.title);
      for (const p of m.params) expect(doc, `${m.id}.${p.id}`).toContain(`\`${p.id}\``);
    }
    for (const section of ['## Mod-author contract', '## Testing with the boss gym', '## Naming-screen markers', '## Links']) expect(doc).toContain(section);
  });
});

// ------------------------------------------------------------------------------------------------ review fixes
// Findings of the DiamondSoul review (DS-BYTES-1..5, UI-2/4/5): header hash, credit text, production runs, pipeline
// messages, card wording.
describe('review fixes (stand-in mods, synthetic ROM)', () => {
  const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));
  const rd32 = (r: Uint8Array, a: number) => (r[a - GBA]! | (r[a - GBA + 1]! << 8) | (r[a - GBA + 2]! << 16) | (r[a - GBA + 3]! << 24)) >>> 0;
  const d = () => deps({ chaosDvd: dvdImpl, deathSickles: deathImpl });
  const deathOn = (): DiamondSettings => setDiamondModEnabled({ enabled: true }, 'deathSickles', true);

  it('DS-BYTES-2: parameters of a switched-off mod and ignored dev-only parameters change neither the ROM nor the header hash', () => {
    const rom = syntheticRom();
    const base = applyDiamondWith(d(), rom, deathOn(), { seed: 3 });
    // the finding's case: Spiral DVD Chaos OFF with another speed
    const offParam = applyDiamondWith(d(), rom, setDiamondParam(deathOn(), 'chaosDvd', 'speed', 100), { seed: 3 });
    expect(same(base.rom, offParam.rom)).toBe(true);
    // a dev-only parameter in a production run (the gym's emulator mailbox, reset with a warning): the same ROM as at
    // its default
    const gymTpl = { ...FAKE_TEMPLATES, gym: { ...FAKE_TEMPLATES.chaosDvd!, module: 'gym', frameHook: { index: 0, label: 'dvd_frame' }, symbols: { dvd_opts: '0x8000', dvd_frame: '0x8008' }, templates: { code: { ...FAKE_TEMPLATES.chaosDvd!.templates.code!, site: 'DS+0x8000' } } } };
    const dg = () => deps({ chaosDvd: dvdImpl, deathSickles: deathImpl, gym: standIn('gym', (api) => api.spoiler('Boss gym: on')) }, gymTpl);
    const gymOn = setDiamondModEnabled(deathOn(), 'gym', true);
    const gymDefault = applyDiamondWith(dg(), rom, gymOn, { seed: 3, test: false });
    const gymNoMailbox = applyDiamondWith(dg(), rom, setDiamondParam(gymOn, 'gym', 'mailbox', false), { seed: 3, test: false });
    expect(same(gymDefault.rom, gymNoMailbox.rom)).toBe(true);
    expect(gymNoMailbox.warnings.some((w) => /test variants/.test(w))).toBe(true);
    // what is applied does count: a parameter of the applied mod, and the marker re-stamp switch
    const harder = applyDiamondWith(d(), rom, setDiamondParam(deathOn(), 'deathSickles', 'level', 'hardest'), { seed: 3 });
    expect(rd32(harder.rom, 0x087b000c)).not.toBe(rd32(base.rom, 0x087b000c));
    const noRestamp = applyDiamondWith(d(), rom, { ...deathOn(), restampMarkers: false }, { seed: 3 });
    expect(rd32(noRestamp.rom, 0x087b000c)).not.toBe(rd32(base.rom, 0x087b000c));
    // the owner of a shared module that is off: only its module-wide parameters count (the speed roll's lag guard,
    // read for Kaizo Graham's final-form speed-up)
    const kg = (): DiamondSettings => setDiamondModEnabled({ enabled: true }, 'kaizoGraham', true);
    const read = [
      { id: 'enemySpeed' as DsModId, applied: false },
      { id: 'kaizoGraham' as DsModId, applied: true },
    ];
    const h0 = diamondAppliedHash(normalizeDiamondSettings(kg()), read);
    expect(diamondAppliedHash(normalizeDiamondSettings(setDiamondParam(kg(), 'enemySpeed', 'profile', 'wild')), read)).toBe(h0);
    expect(diamondAppliedHash(normalizeDiamondSettings(setDiamondParam(kg(), 'enemySpeed', 'budget', 20)), read)).not.toBe(h0);
    // a retired owner's (Windy / bouncy arenas since 2026-10-22) module-wide parameters stay at their defaults: never hashed
    const ga = (): DiamondSettings => setDiamondModEnabled({ enabled: true }, 'greatArmor', true);
    const readRe = [
      { id: 'roomEffects' as DsModId, applied: false },
      { id: 'greatArmor' as DsModId, applied: true },
    ];
    const g0 = diamondAppliedHash(normalizeDiamondSettings(ga()), readRe);
    expect(diamondAppliedHash(normalizeDiamondSettings(setDiamondBossParam(ga(), 'roomEffects', 'bosses', 'death', 'windy')), readRe)).toBe(g0);
    expect(diamondAppliedHash(normalizeDiamondSettings(setDiamondParam(ga(), 'roomEffects', 'warmupFrames', 300)), readRe)).toBe(g0);
  });

  it('DS-BYTES-1: the credit text sits in its 1 KiB slot (header pointer) and is refused rather than cut', () => {
    const rom = syntheticRom();
    const slot = DS_LAYOUT.modules.credits!.rom[0]!;
    expect(slot.start).toBe(0x087bc000);
    expect(slot.endExclusive - slot.start).toBe(0x400);
    // the old 256-byte slot belongs to no module any more
    expect(Object.values(DS_LAYOUT.modules).some((m) => m.rom.some((r) => 0x087b9000 >= r.start && 0x087b9000 < r.endExclusive))).toBe(false);
    const s = setDiamondModEnabled(deathOn(), 'chaosDvd', true);
    const r = applyDiamondWith(d(), rom, s, { seed: 1 });
    const ptr = rd32(r.rom, 0x087b0010);
    expect(ptr).toBe(slot.start);
    const text = Buffer.from(r.rom.subarray(ptr - GBA, slot.endExclusive - GBA)).toString('latin1').replace(/\0+$/, '');
    expect(text).toBe(`DiamondSoul. ${r.credits.join('. ')}.`);
    for (const c of r.credits) expect(text).toContain(c);
    // a slot too small for the text: refused with CREDITS_TOO_LONG, never cut
    const small = JSON.parse(JSON.stringify(DS_LAYOUT)) as typeof DS_LAYOUT;
    small.modules.credits!.rom = [{ start: slot.start, endExclusive: slot.start + 40 }];
    expect(() => applyDiamondWith({ ...d(), layout: small }, rom, s, { seed: 1 })).toThrowError(expect.objectContaining({ code: 'CREDITS_TOO_LONG' }));
  });

  it('DS-BYTES-4: a production run uses the normal value of a test-only choice (same ROM as without it, warned, no test build)', () => {
    const rom = syntheticRom();
    const dvd = standIn('chaosDvd', (api) => api.writeAt('chaosDvd', 'dvd_opts', 0, [String(api.params.when) === 'spikesOnly' ? 2 : 1, String(api.params.start).length]));
    const dd = deps({ chaosDvd: dvd });
    const on = setDiamondModEnabled({ enabled: true }, 'chaosDvd', true);
    const test = setDiamondParam(setDiamondParam(on, 'chaosDvd', 'when', 'spikesOnly'), 'chaosDvd', 'start', 'up-left');
    const prod = applyDiamondWith(dd, rom, test, { seed: 1, test: false });
    const stripped = applyDiamondWith(dd, rom, on, { seed: 1, test: false });
    expect(same(prod.rom, stripped.rom)).toBe(true);
    expect(prod.rom[0x7b2000]).toBe(1);
    expect(prod.testBuild).toBe(false);
    expect(prod.spoiler.some((l) => l.includes('TEST BUILD'))).toBe(false);
    expect(prod.warnings.some((w) => w.includes('Spiral DVD Chaos uses test variants'))).toBe(true);
    // a dev run (test allowed, or not said) keeps the test values
    expect(applyDiamondWith(dd, rom, test, { seed: 1 }).rom[0x7b2000]).toBe(2);
    expect(applyDiamondWith(dd, rom, test, { seed: 1, test: true }).rom[0x7b2000]).toBe(2);
  });

  it('DS-BYTES-5: without the clean ROM, a trampoline slot is checked against layout.json vanillaCrc32', () => {
    for (const t of Object.values(DS_LAYOUT.trampolines)) expect(typeof t.vanillaCrc32).toBe('number');
    // a stand-in that writes the speed trampoline; the synthetic ROM's slot (bytes 1..8) is not the game's text
    const tramp = standIn('enemySpeed', (api) => api.write(DS_LAYOUT.trampolines.speed!.start, [0, 0, 0, 0, 0, 0, 0, 0]));
    const tpl = { ...FAKE_TEMPLATES, enemySpeed: { ...FAKE_TEMPLATES.deathSickles!, module: 'enemySpeed', expect: {} } };
    const dd = deps({ enemySpeed: tramp }, tpl);
    const rom = syntheticRom();
    const s = setDiamondModEnabled({ enabled: true }, 'enemySpeed', true);
    expect(() => applyDiamondWith(dd, rom, s, { seed: 1 })).toThrowError(expect.objectContaining({ code: 'TRAMPOLINE_CHANGED' }));
    // with the clean ROM given the comparison is byte for byte (here the "clean ROM" equals the input: accepted)
    expect(() => applyDiamondWith(dd, rom, s, { seed: 1, cleanRom: syntheticRom() })).not.toThrow();
  });

  it('DS-BYTES-3: DiamondSoul on with no mod switched on is skipped quietly, not reported as unavailable', async () => {
    const rom = syntheticRom();
    const s = plainPreset('CopperSoul2026');
    s.fuse.seed = 9;
    for (const diamond of [{ enabled: true }, setDiamondParam({ enabled: true }, 'chaosDvd', 'speed', 100)] as DiamondSettings[]) {
      s.diamond = diamond;
      const r = await generateCombined(rom, s, { fuse: fakeFuse(), qol: fakeQol });
      expect(r.warnings.some((w) => w.includes('not available in this build'))).toBe(false);
      expect(r.spoiler).toContain('DiamondSoul layer: on, nothing written (no mod is switched on)');
      expect(r.filename).toBe('aosrand_9_(csqol).gba');
    }
    // the gym alone in a production run is no longer skipped (practice, since 2026-10-23): no test-build warning
    s.diamond = setDiamondModEnabled({ enabled: true }, 'gym', true);
    expect(activeDiamondMods(s.diamond, { allowTest: false })).toEqual(['gym']);
  });

  it('UI-5: the weapon-mod check names the QoL option by its QoL card label', () => {
    const s = plainPreset('CopperSoul2026');
    s.qol = null;
    s.diamond = setDiamondModEnabled({ enabled: true }, 'weaponPerKill', true);
    const w = analyzeCompatibility(s).find((x) => x.message.includes('returns to the newest weapon'))!;
    expect(w.message).toContain('"Reset gear after boss kills"');
    expect(w.message).not.toContain('Reset gear on boss kill');
  });

  it('UI-2: the boss-gym route of the Chaos mods names the gym target "Chaos core"', () => {
    for (const id of ['chaosDvd', 'chaosDesperation'] as const) expect(dsGymRoute(dsMod(id)!).map((t) => t.name)).toEqual(['Chaos core']);
    expect(dsGymRoute(dsMod('deathSickles')!).map((t) => t.name)).toEqual(['Death']);
  });

  it('UI-4: text that points at the boss challenges matches where the card renders them', () => {
    const rendered = DS_GROUPS.flatMap((g) => DS_MODS.filter((m) => m.group === g.id).map((m) => m.id));
    const pos = (id: string) => rendered.indexOf(id as DsModId);
    for (const m of DS_MODS) {
      const text = `${m.summary} ${m.description}`;
      for (const c of ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem']) {
        if (/challenges? below/i.test(text)) expect(pos(c), `${m.id} says "below"`).toBeGreaterThan(pos(m.id));
        if (/challenges? above/i.test(text)) expect(pos(c), `${m.id} says "above"`).toBeLessThan(pos(m.id));
      }
    }
  });
});
