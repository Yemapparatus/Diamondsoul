// Our QoL engine vs the ORIGINAL QoL patcher on Fuse outputs (order Fuse -> QoL, the default pipeline).
// Fuse outputs are generated in memory with the original Fuse bundle (tools/re/fuse-headless.js, engine 'direct')
// and checked against docs/re/golden/qol.json; then both QoL presets and 50 random combinations per output are
// compared byte for byte. Needs AOS_ROM. QOL_FUZZ=<n> raises the random combinations per output to n / 10. The seeds and
// the count per output: tests/tier.ts (AOS_TEST_TIER; the quick tier samples).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { QolSettings } from '../src/engines/types';
import {
  createQolEngine,
  defaultQolEngineSettings,
  toOriginalQolState,
  SOMA_STATS,
  SHANOA_STATS,
  QOL_WEAPONS,
  QOL_ARMOR,
  QOL_RED_SOULS,
  QOL_BLUE_SOULS,
  QOL_YELLOW_SOULS,
  type QolEnumEntry,
  type QolStatKey,
} from '../src/engines/qol';
import { SIZES } from './tier';

const require = createRequire(import.meta.url);
const oracle = require('../tools/re/qol-headless.js') as { patch(rom: Uint8Array, o: object): Uint8Array; closeEnv(): void };
// Fuse's outputs through the oracle cache (tools/re/cache, docs/re/oracle-cache.md; AOS_ORACLE_CACHE)
const fuse = require('../tools/re/cache/fuse-headless.cjs') as {
  generate(req: { rom: Uint8Array; preset: string; query: string; seed: number; engine: 'direct' }): Promise<{ rom: Uint8Array }>;
};

const ROOT = path.resolve(__dirname, '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const PER_OUTPUT = SIZES.qolFuse.perOutput;

const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));
function firstDiff(a: Uint8Array, b: Uint8Array): string {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return '0x' + ((i | 0x08000000) >>> 0).toString(16).toUpperCase();
  return `length ${a.length} vs ${b.length}`;
}

const engine = createQolEngine();
const S = (patch: Partial<QolSettings> = {}): QolSettings => ({ ...defaultQolEngineSettings(), ...patch });
const ids = (t: readonly QolEnumEntry[], names: string[]) => names.map((n) => t.find((e) => e.name === n)!.id);
const FLAG_KEYS = [
  'enableSuspendsWithoutSaving', 'enableAutoEquipItems', 'enableBossKillGearReset', 'enableSaveHealOncePerArea',
  'enableAutoConsumeDuplicates', 'enableIngameTracker', 'enableWeaponBox', 'enableRevealBestiary', 'enableAllBosses',
  'enableDisableEquipping', 'enableDownToSave', 'enableSoftcore', 'enableHODQuicksave', 'enableDoppelganger',
] as const;

function copperSoul(): QolSettings {
  return S({
    enableSuspendsWithoutSaving: true, enableAutoEquipItems: true, enableBossKillGearReset: true, enableSaveHealOncePerArea: true,
    enableAutoConsumeDuplicates: true, enableIngameTracker: true, enableAllBosses: true, enableDisableEquipping: true,
    minaHeal: 1, hammerShop: 1,
    soulBans: {
      red: ids(QOL_RED_SOULS, ['Dryad', 'Kyoma Demon']),
      blue: ids(QOL_BLUE_SOULS, ['Alura Une', 'Curly', 'Devil', 'Final Guard', 'Manticore', 'Persephone']),
      yellow: ids(QOL_YELLOW_SOULS, ['Giant Worm', 'Succubus']),
    },
  });
}
function ironSoul(): QolSettings {
  const s = copperSoul();
  s.minaHeal = 2;
  s.hammerShop = 2;
  s.soulBans.red = ids(QOL_RED_SOULS, ['Dryad', 'Kyoma Demon', 'Nightmare', 'Slime']);
  s.equipmentBans.weapons = ids(QOL_WEAPONS, ['Ascalon', 'Balmung', 'Claimh Solais', "Death's Sickle", 'Excalibur', 'Final Sword', 'Positron Rifle']);
  return s;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function subset(r: () => number, t: readonly QolEnumEntry[]): number[] {
  const x = r();
  const k = x < 0.35 ? 0 : x < 0.6 ? 1 + Math.floor(r() * 3) : x < 0.95 ? 1 + Math.floor(r() * t.length) : t.length;
  const pool = t.map((e) => e.id);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
  return pool.slice(0, k);
}
const RANGES: Record<QolStatKey, [number, number]> = { hp: [1, 30000], mp: [1, 30000], str: [0, 9999], con: [0, 30000], int: [0, 9999], lck: [0, 30000] };
function randomSettings(r: () => number): QolSettings {
  const s = S();
  for (const k of FLAG_KEYS) s[k] = r() < 0.5;
  s.muteBGM = r() < 0.3;
  s.character = r() < 0.3 ? 'shanoa' : 'soma';
  if (r() < 0.4) s.startingStats = { ...(s.character === 'shanoa' ? SHANOA_STATS : SOMA_STATS) };
  else for (const k of Object.keys(RANGES) as QolStatKey[]) s.startingStats[k] = RANGES[k][0] + Math.floor(r() * (RANGES[k][1] - RANGES[k][0] + 1));
  s.minaHeal = Math.floor(r() * 3) as 0 | 1 | 2;
  s.hammerShop = Math.floor(r() * 3) as 0 | 1 | 2;
  s.equipmentBans = { weapons: subset(r, QOL_WEAPONS), armor: subset(r, QOL_ARMOR) };
  s.soulBans = { red: subset(r, QOL_RED_SOULS), blue: subset(r, QOL_BLUE_SOULS), yellow: subset(r, QOL_YELLOW_SOULS) };
  return s;
}

const FUSE_PRESETS = ['IronSoul', 'CopperSoul2024', 'CopperSoul2026'] as const;
const PAIRED_QOL: Record<string, string> = { IronSoul: 'IronSoul', CopperSoul2024: 'CopperSoul', CopperSoul2026: 'CopperSoul' };
const SEEDS = SIZES.qolFuse.seeds;

afterAll(() => oracle.closeEnv());

describe.skipIf(!HAVE_ROM)('QoL vs original on Fuse outputs (Fuse -> QoL)', () => {
  const outputs: Array<{ preset: string; seed: number; rom: Uint8Array }> = [];
  let golden: { onFuse: Array<{ fusePreset: string; seed: number; qolPreset: string; fuseSha1: string; output: { sha1: string } }> };

  beforeAll(async () => {
    golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 're', 'golden', 'qol.json'), 'utf8'));
    const vanilla = new Uint8Array(fs.readFileSync(ROM_PATH!));
    for (const preset of FUSE_PRESETS) {
      for (const seed of SEEDS) {
        const r = await fuse.generate({ rom: vanilla, preset, query: '', seed, engine: 'direct' });
        outputs.push({ preset, seed, rom: new Uint8Array(r.rom) });
      }
    }
  });

  it('Fuse outputs are the golden ones', () => {
    expect(outputs.length).toBe(FUSE_PRESETS.length * SEEDS.length);
    for (const o of outputs) {
      const g = golden.onFuse.find((x) => x.fusePreset === o.preset && x.seed === o.seed);
      expect(g, `${o.preset} seed ${o.seed} in golden data`).toBeTruthy();
      expect(sha1(o.rom), `${o.preset} seed ${o.seed}`).toBe(g!.fuseSha1);
    }
  });

  it('both QoL presets on every Fuse output (and the golden sha1 of the paired preset)', () => {
    const bad: string[] = [];
    for (const o of outputs) {
      for (const [name, s] of [['CopperSoul', copperSoul()], ['IronSoul', ironSoul()]] as const) {
        const a = engine.patch(o.rom, s);
        const b = oracle.patch(o.rom, { preset: name });
        if (!same(a, b)) bad.push(`QoL ${name} on ${o.preset}/${o.seed}: first diff ${firstDiff(a, b)}`);
        if (PAIRED_QOL[o.preset] === name) {
          const g = golden.onFuse.find((x) => x.fusePreset === o.preset && x.seed === o.seed && x.qolPreset === name);
          if (g && sha1(a) !== g.output.sha1) bad.push(`QoL ${name} on ${o.preset}/${o.seed}: golden sha1 mismatch`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it(`${PER_OUTPUT} random combinations per Fuse output`, () => {
    const bad: string[] = [];
    outputs.forEach((o, n) => {
      const r = rng(0xf0e + n);
      for (let i = 0; i < PER_OUTPUT; i++) {
        const s = randomSettings(r);
        const a = engine.patch(o.rom, s);
        const b = oracle.patch(o.rom, toOriginalQolState(s));
        if (!same(a, b)) bad.push(`${o.preset}/${o.seed} #${i}: first diff ${firstDiff(a, b)}${bad.length < 3 ? ' ' + JSON.stringify(s) : ''}`);
      }
    });
    expect(bad).toEqual([]);
  });
});
