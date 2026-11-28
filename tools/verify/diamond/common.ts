// Shared helpers of the DiamondSoul BYTES & ALLOCATION skeptic (tools/verify/diamond). Independent of the engine's own
// bookkeeping: the allowed ranges are typed in here from docs/DIAMONDSOUL-DESIGN.md section 5 (+ section 11 splits),
// NOT read from src/engines/diamond/layout.json; the marker oracle is cut out of tools/re/combo-oracle.js (the
// re-implementation verified against Fuse's bundle), NOT src/core/diamond/markers.ts. Nothing is written to disk.

import fs from 'node:fs';
import crypto from 'node:crypto';
import type { Bytes, CombinedSettings, DiamondSettings, FuseEngine, QolSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { createFuseEngine } from '../../../src/engines/fuse/index';
import { createQolEngine } from '../../../src/engines/qol/index';
import { createPaletteProvider } from '../../../src/engines/palette/index';
import { addRelinkPatchFile, relinkPatchFile } from '../../../src/engines/diamond/relinkAdapter/patches';

export const GBA = 0x08000000;
export const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
export const H = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Any = any;

// ------------------------------------------------------------------------------------------------ oracle
export interface Oracle {
  cdHash(b: Uint8Array): number;
  cdPairsFromHash(h: number): [number, number][];
  cdPairsFromRom(b: Uint8Array): [number, number][];
  checksumDisplayReport(out: Uint8Array, restoreFrom: Uint8Array): { hash: number; pairs: [number, number][]; predicted: [number, number][]; reimplementationMatches: boolean };
  CD_TABLE: number;
  CD_CODE_END: number;
  CD_HOOK: number;
}

/** The ChecksumDisplay re-implementation of tools/re/combo-oracle.js, evaluated from its own source text. */
export function loadOracle(): Oracle {
  const text = fs.readFileSync('tools/re/combo-oracle.js', 'utf8');
  const a = text.indexOf('const ROM_SIZE = 0x800000;');
  const b = text.indexOf('// small helpers');
  const end = text.lastIndexOf('\n// ----', b);
  if (a < 0 || b < 0 || end < a) throw new Error('combo-oracle.js: cannot find the ChecksumDisplay section');
  const body = text.slice(a, end);
  if (!body.includes('function checksumDisplayReport') || !body.includes('class JRandom')) throw new Error('combo-oracle.js: section moved');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`${body}\nreturn { cdHash, cdPairsFromHash, cdPairsFromRom, checksumDisplayReport, JRandom, CD_TABLE, CD_CODE_END, CD_HOOK };`)() as Oracle;
}

// ------------------------------------------------------------------------------------------------ design map (section 5)
export type RegionKind = 'slot' | 'site' | 'owned';
export interface Region {
  name: string;
  start: number; // file offset
  end: number; // exclusive
  kind: RegionKind;
}
const slot = (name: string, a: number, len: number): Region => ({ name, start: a - GBA, end: a - GBA + len, kind: 'slot' });
const site = (name: string, a: number, len: number): Region => ({ name, start: a - GBA, end: a - GBA + len, kind: 'site' });
const owned = (name: string, a: number, len: number): Region => ({ name, start: a - GBA, end: a - GBA + len, kind: 'owned' });

/** docs/DIAMONDSOUL-DESIGN.md 5.1 (slots; Chaos and doubles split as in section 11), 5.2 (trampolines), 5.3 (sites and owned). */
export const REGIONS: Region[] = [
  slot('header', 0x087b0000, 0x100),
  slot('core', 0x087b0100, 0xf00),
  slot('roomEffects', 0x087b1000, 0x1000),
  slot('chaosDvd', 0x087b2000, 0x800),
  slot('chaosDesperation', 0x087b2800, 0x800),
  slot('swarms', 0x087b3000, 0x1000),
  slot('enemySpeed', 0x087b4000, 0x1000),
  slot('weaponPerKill', 0x087b5000, 0x1000),
  slot('doubleHeadhunter', 0x087b6000, 0x800),
  slot('doubleBalore', 0x087b6800, 0x800),
  slot('juliusTwin', 0x087b7000, 0x1000),
  slot('gym', 0x087b8000, 0x1000),
  // 0x087B9000-0x087B90FF: the old 256-byte credit slot, unused since the credits moved (findings DS-BYTES-1)
  slot('speedStrings', 0x087b9100, 0x2f00),
  slot('credits', 0x087bc000, 0x400),
  // 0x087BC400-0x087BCFFF reserve: never written
  slot('doubleBaloreTogether', 0x087bd000, 0x1800), // Double Balore (both at once), design 5.1 (2026-10-19; 6 KiB since the OBJ line budget)
  // 0x087BE800-0x087C7FFF reserve: never written
  slot('kaizoGraham', 0x087c8000, 0x4000), // fusecv's objects linked by the relink adapter (design 5.1, 2026-10-19)
  // 0x087CC000-0x087CFFFF reserve: never written
  site('frameHook', 0x08043104, 4),
  site('inputStamp', 0x080009a0, 8),
  site('deathNormal', 0x080be92e, 2),
  site('deathHard', 0x080be93c, 2),
  site('speedCall', 0x08000b96, 4),
  site('orbCall', 0x080d6efa, 4),
  site('soulCall', 0x080d730a, 4),
  site('snakeHeapCall', 0x080a57f4, 4),
  site('trOrb', 0x081075a0, 8),
  site('trSoul', 0x081075a8, 8),
  site('trSnake', 0x081075b0, 8),
  site('trSpeed', 0x081075b8, 8),
  site('glyphs', 0x08509cf4, 0x14), // 0x08509CF4-D07
  site('glyphWidths', 0x080e308d, 5), // 0x080E308D-91
  site('kaizoG1Fsm', 0x080d42a8, 8), // Kaizo Graham redirect stubs (design 5.3)
  site('kaizoG2Wave', 0x080d4860, 8),
  site('kaizoG1Orb', 0x080d50e0, 8),
  site('kaizoG2Spawn', 0x080d52a8, 8),
  site('kaizoG2Orb', 0x080d5454, 8),
  // Double Balore (both at once): BLs at Balore's five LoadPalette calls and four fades, two trampolines (design 5.2 / 5.3)
  site('dbtPalBody', 0x080b4600, 4),
  site('dbtPalHand', 0x080b4d22, 4),
  site('dbtPalBeam', 0x080b511a, 4),
  site('dbtPalFlame', 0x080b524c, 4),
  site('dbtPalSweep', 0x080b5482, 4),
  site('dbtFadeHandIn', 0x080b4764, 4),
  site('dbtFadeHandOut', 0x080b4ec8, 4),
  site('dbtFadeEntry', 0x080b575a, 4),
  site('dbtFadeDeath', 0x080b5bb0, 4),
  site('trBalorePal', 0x08107580, 8),
  site('trBaloreFade', 0x08107588, 16),
  // ... and its phase-2 capacity rules (2026-10-19, double-balore.md 12): four GetRoomEntitySlot calls, two Particle_Create
  // calls, the eye beam's hum stop, three more trampolines
  site('dbtSlotFlareA', 0x080b587c, 4),
  site('dbtSlotFlareB', 0x080b589e, 4),
  site('dbtSlotBeam', 0x080b58fe, 4),
  site('dbtSlotFlame', 0x080b552c, 4),
  site('dbtEmberBurn', 0x080b5344, 4),
  site('dbtEmberDie', 0x080b53a6, 4),
  site('dbtHumStop', 0x080b55ea, 4),
  site('trBaloreSlot', 0x08107598, 8),
  site('trBaloreEmber', 0x08107568, 16),
  site('trBaloreHum', 0x08107578, 8),
  // ... and its OBJ line budget (double-balore.md 13): the game loop's Sprite_Update call, one more trampoline
  site('dbtObj', 0x08000250, 4),
  site('trBaloreObj', 0x08107560, 8),
  owned('enNamePtrs', 0x085074ac, 0x0850766f + 1 - 0x085074ac),
  owned('markers', 0x08701400, 0x30),
  owned('qolPool', 0x08113df0, 3600),
];
export const DS_BLOCK: [number, number] = [0x087b0000 - GBA, 0x087d0000 - GBA];

export function regionAt(i: number): Region | null {
  for (const r of REGIONS) if (i >= r.start && i < r.end) return r;
  return null;
}

/**
 * The mods that apply (master on, mod on, test-only mods only in test runs, and not switched off by another mod that is
 * on: Graham always faster while Kaizo Graham is on).
 */
export function appliedMods(d: DiamondSettings | null | undefined, test: boolean): string[] {
  if (!d?.enabled) return [];
  return core.DS_MODS.filter((m) => d.mods?.[m.id]?.enabled === true && (!m.testOnly || test) && core.diamondModExcluder(d, m.id) === null).map((m) => m.id);
}

/** Which regions the design allows for these settings (beyond "some mod applied"). */
export function allowedRegions(d: DiamondSettings | null | undefined, test: boolean, qol: QolSettings | null): Set<string> {
  const ap = new Set(appliedMods(d, test));
  const n = core.normalizeDiamondSettings(d);
  const P = (id: string) => n.mods[id as keyof typeof n.mods].params as Record<string, Any>;
  const ok = new Set<string>();
  if (!ap.size) return ok;
  ok.add('header').add('credits').add('markers');
  const nonDeath = [...ap].filter((m) => m !== 'deathSickles');
  if (nonDeath.length) ok.add('core').add('frameHook').add('inputStamp');
  const challenge = ['greatArmor', 'bigGolem', 'legion', 'balore'];
  if (ap.has('roomEffects') || challenge.some((c) => ap.has(c) && P(c).roomEffect !== undefined && P(c).roomEffect !== 'off')) ok.add('roomEffects');
  if (ap.has('swarms') || challenge.some((c) => ap.has(c) && P(c).swarm !== undefined && P(c).swarm !== 'off')) ok.add('swarms');
  if (ap.has('chaosDvd')) ok.add('chaosDvd');
  if (ap.has('chaosDesperation')) {
    ok.add('chaosDesperation');
    if (P('chaosDesperation').doubleChaos === 'staticBuffer') ok.add('snakeHeapCall').add('trSnake');
  }
  if (ap.has('enemySpeed') || ap.has('grahamSpeed')) ok.add('enemySpeed').add('speedCall').add('trSpeed');
  if (ap.has('enemySpeed') && P('enemySpeed').tag !== 'none') ok.add('speedStrings').add('enNamePtrs').add('glyphs').add('glyphWidths');
  if (ap.has('weaponPerKill')) {
    ok.add('weaponPerKill');
    if (P('weaponPerKill').mirror !== false && qol?.enableBossKillGearReset) ok.add('qolPool');
  }
  if (ap.has('doubleHeadhunter')) ok.add('doubleHeadhunter').add('orbCall').add('soulCall').add('trOrb').add('trSoul');
  if (ap.has('juliusTwin')) ok.add('juliusTwin');
  if (ap.has('doubleBalore')) ok.add('doubleBalore');
  if (ap.has('doubleBaloreTogether')) {
    for (const r of ['doubleBaloreTogether', 'dbtPalBody', 'dbtPalHand', 'dbtPalBeam', 'dbtPalFlame', 'dbtPalSweep', 'dbtFadeHandIn', 'dbtFadeHandOut', 'dbtFadeEntry', 'dbtFadeDeath', 'trBalorePal', 'trBaloreFade', 'dbtSlotFlareA', 'dbtSlotFlareB', 'dbtSlotBeam', 'dbtSlotFlame', 'dbtEmberBurn', 'dbtEmberDie', 'dbtHumStop', 'trBaloreSlot', 'trBaloreEmber', 'trBaloreHum', 'dbtObj', 'trBaloreObj']) ok.add(r);
  }
  if (ap.has('kaizoGraham')) for (const r of ['kaizoGraham', 'kaizoG1Fsm', 'kaizoG2Wave', 'kaizoG1Orb', 'kaizoG2Spawn', 'kaizoG2Orb']) ok.add(r);
  if (ap.has('gym') && test) ok.add('gym');
  if (ap.has('deathSickles')) {
    ok.add('deathNormal');
    if (P('deathSickles').level === 'harder' || P('deathSickles').level === 'hardest') ok.add('deathHard');
  }
  if (!n.restampMarkers) ok.delete('markers');
  return ok;
}

// ------------------------------------------------------------------------------------------------ engines
export interface Env {
  clean: Uint8Array;
  identity: core.RomIdentity;
  fuse: FuseEngine;
  fuseRuns: () => number;
  clearFuseCache: () => void;
  qol: ReturnType<typeof createQolEngine>;
  palette: ReturnType<typeof createPaletteProvider>;
  palPatched: Uint8Array;
  gen(s: CombinedSettings, test?: boolean): Promise<Any>;
}

/**
 * Kaizo Graham's phase-2 version needs fusecv's graham2_kaizo20250927.tar, which is not bundled: without it the engine
 * only refuses, so the verifiers use the bundled final version instead (the allocation is the same slot). The settings
 * unchanged when the file is here or Kaizo Graham is off.
 */
export function withKaizoFileDiamond(d: DiamondSettings | null | undefined): DiamondSettings | null | undefined {
  if (!d) return d;
  const n = core.normalizeDiamondSettings(d);
  if (!n.mods.kaizoGraham.enabled || n.mods.kaizoGraham.params.variant !== 'phase2' || relinkPatchFile('graham2_kaizo20250927')) return d;
  return core.setDiamondParam(d, 'kaizoGraham', 'variant', 'final');
}

export async function makeEnv(): Promise<Env> {
  const romPath = process.env.AOS_ROM;
  if (!romPath || !fs.existsSync(romPath)) throw new Error('set AOS_ROM to the clean USA ROM');
  const clean = new Uint8Array(fs.readFileSync(romPath));
  const identity = core.identifyRom(clean);
  if (!identity.isCleanUsa) throw new Error('AOS_ROM is not the clean USA ROM');
  const inner = await createFuseEngine({ bundleText: fs.readFileSync('vendor/fuse/aosrando-opt-bundle.js', 'utf8') });
  const cache = new Map<string, Promise<Any>>();
  let runs = 0;
  const fuse: FuseEngine = {
    get version() {
      return inner.version;
    },
    get bundleSha256() {
      return inner.bundleSha256;
    },
    checksum: (r) => inner.checksum(r),
    async generate(req) {
      const key = `${sha1(req.rom)}|${req.settings.seed}|${JSON.stringify(req.settings.options)}|${JSON.stringify((req as Any).patches ?? null)}`;
      let p = cache.get(key);
      if (!p) {
        runs++;
        cache.set(key, (p = inner.generate(req)));
      }
      const res = await p;
      return { ...res, rom: res.rom.slice(), spoiler: [...res.spoiler], warnings: [...res.warnings] };
    },
  } as FuseEngine;
  const qol = createQolEngine();
  const palette = createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(`vendor/${file}`)) });
  const palPatched = new Uint8Array(await palette.patchedClean('symphony', clean));
  // Kaizo Graham links fusecv's patch file: the bundled ones (vendor/diamond/kaizoGraham), as the page loads them
  const kdir = 'vendor/diamond/kaizoGraham';
  if (fs.existsSync(kdir)) for (const n of fs.readdirSync(kdir).filter((x) => x.endsWith('.tar'))) addRelinkPatchFile({ name: n, bytes: new Uint8Array(fs.readFileSync(`${kdir}/${n}`)) }, 'bundled');
  const withKaizoFile = (s: CombinedSettings): CombinedSettings => ({ ...s, diamond: withKaizoFileDiamond(s.diamond) });
  const env: Env = {
    clean,
    identity,
    fuse,
    fuseRuns: () => runs,
    clearFuseCache: () => cache.clear(),
    qol,
    palette,
    palPatched,
    gen: (s, test) => core.generateCombined(clean, withKaizoFile(s), { fuse, qol, palette }, { identity, ...(test !== undefined ? { diamondTest: test } : {}) }),
  };
  return env;
}

// ------------------------------------------------------------------------------------------------ random settings
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = <T>(rnd: () => number, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const randInt = (rnd: () => number, lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));

/** A random valid value for a parameter (test-only values only when `test`). */
export function randomParam(rnd: () => number, p: Any, test: boolean): Any {
  const choices = (p.choices ?? []).filter((c: Any) => test || !c.testOnly).map((c: Any) => c.value);
  switch (p.kind) {
    case 'bool':
      return rnd() < 0.5;
    case 'int': {
      const step = p.step ?? 1;
      const k = Math.floor((p.max - p.min) / step);
      return p.min + randInt(rnd, 0, k) * step;
    }
    case 'choice':
      return pick(rnd, choices);
    case 'multi': {
      const out = choices.filter(() => rnd() < 0.5);
      return out.length >= (p.minCount ?? 0) ? out : choices.slice(0, Math.max(1, p.minCount ?? 1));
    }
    case 'bossMap':
      return Object.fromEntries(p.bosses.map((b: string) => [b, pick(rnd, choices)]));
  }
  return p.default;
}

/** Random DiamondSoul settings: each mod on with probability pOn, every unlocked parameter random. */
export function randomDiamond(rnd: () => number, test: boolean, pOn: number, opts: { master?: boolean; restamp?: boolean } = {}): DiamondSettings {
  let d: DiamondSettings = { enabled: true };
  for (const m of core.DS_MODS) {
    if (m.testOnly && !test) continue;
    for (const p of m.params as Any[]) {
      if (p.locked || (p.testOnly && !test)) continue;
      if (rnd() < 0.4) continue; // keep some defaults
      d = core.setDiamondParam(d, m.id, p.id, randomParam(rnd, p, test));
    }
    if (rnd() < pOn) d = core.setDiamondModEnabled(d, m.id, true);
  }
  if (opts.restamp === false || (opts.restamp === undefined && rnd() < 0.1)) d = core.setRestampMarkers(d, false);
  if (opts.master === false) d = { ...d, enabled: false };
  return d;
}

/** Every non-test mod on with its defaults (+ the gym, the snake block in a test build; the speed tag is always text since 2026-10-20). */
export function allMods(test: boolean): DiamondSettings {
  let d: DiamondSettings = { enabled: true };
  for (const m of core.DS_MODS) if (!m.testOnly || test) d = core.setDiamondModEnabled(d, m.id, true);
  d = core.setDiamondModEnabled(d, 'roomEffects', true);
  for (const b of ['creakingSkull', 'manticore', 'headhunter', 'death', 'julius', 'graham', 'chaos']) d = core.setDiamondBossParam(d, 'roomEffects', 'bosses', b as Any, 'random');
  for (const b of ['creakingSkull', 'manticore']) d = core.setDiamondBossParam(d, 'swarms', 'bosses', b as Any, 'random');
  if (test) {
    d = core.setDiamondParam(d, 'chaosDesperation', 'doubleChaos', 'staticBuffer');
    d = core.setDiamondParam(d, 'gym', 'god', true);
  }
  return d;
}

export function randomQol(rnd: () => number): QolSettings {
  let s = core.defaultQolSettings();
  s.muteBGM = rnd() < 0.25;
  if (rnd() < 0.3) s = core.setQolCharacter(s, 'shanoa');
  if (rnd() < 0.5) {
    for (const k of core.QOL_STAT_KEYS) {
      if (rnd() < 0.5) continue;
      const { min, max } = core.QOL_STAT_LIMITS[k];
      s.startingStats[k] = core.clampQolStat(k, randInt(rnd, min, Math.min(max, 999)));
    }
  }
  for (const k of core.QOL_FLAG_ORDER) (s as Any)[k] = rnd() < 0.5;
  s.minaHeal = randInt(rnd, 0, 2) as 0 | 1 | 2;
  s.hammerShop = randInt(rnd, 0, 2) as 0 | 1 | 2;
  const ids = (kind: keyof typeof core.QOL_ENUMS) => core.QOL_ENUMS[kind].map((e) => e.id);
  const bans = (xs: number[]) => (rnd() < 0.5 ? [] : xs.filter(() => rnd() < 0.1));
  s.equipmentBans = { weapons: bans(ids('weapons')), armor: bans(ids('armor')) };
  s.soulBans = { red: bans(ids('red')), blue: bans(ids('blue')), yellow: bans(ids('yellow')) };
  return s;
}

export function randomFuseOptions(rnd: () => number): Record<string, string> {
  return Object.fromEntries(core.FUSE_OPTIONS.map((o) => [o.key, rnd() < 0.5 ? o.default : pick(rnd, o.values).value]));
}

export function describe(s: CombinedSettings): string {
  const o = core.normalizeFuseOptions(s.fuse.options);
  return `seed ${s.fuse.seed}, ${s.qol ? (s.order === 'qol-then-fuse' ? 'QoL first' : 'Fuse first') : 'no QoL'}, area=${o.area} boss=${o.boss} chaos=${o.chaos} enemy=${o.enemy} enemystat=${o.enemystat} weaponstat=${o.weaponstat} palette=${o.palette}${s.palette === 'symphony' ? ', SotC palette mod' : ''}`;
}
