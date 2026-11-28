// Differential tests: our QoL engine (src/engines/qol) vs the ORIGINAL patcher run by tools/re/qol-headless.js,
// plus the real-ROM golden hashes of docs/re/golden/qol.json. Every comparison is byte-for-byte on the whole ROM.
//
// Real ROM:   AOS_ROM=<path to the clean USA ROM> npx vitest run tests/qol.test.ts
// Case counts: tests/tier.ts (AOS_TEST_TIER; the full tier: 500 random combinations on the real ROM, 100 on the
// synthetic one; the quick tier samples). Bigger fuzz: QOL_FUZZ=<n>, as before.
// Without AOS_ROM only the no-ROM suites run (primitives, renamer, stub build, synthetic-ROM differential).

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { QolSettings } from '../src/engines/types';
import {
  createQolEngine,
  defaultQolEngineSettings,
  toOriginalQolState,
  clampQolStat,
  equipmentBanBits,
  soulBanBits,
  SOMA_STATS,
  SHANOA_STATS,
  QOL_WEAPONS,
  QOL_ARMOR,
  QOL_RED_SOULS,
  QOL_BLUE_SOULS,
  QOL_YELLOW_SOULS,
  QOL_STUB_MESSAGE,
  QOL_SHANOA_SOURCE_MESSAGE,
  type QolEnumEntry,
  type QolStatKey,
} from '../src/engines/qol';
import { QolWriter, u16, u32, bgr555 } from '../src/engines/qol/writer';
import { renameBanned, NAME_TABLE_WEAPONS, NAME_TABLE_RED } from '../src/engines/qol/renamer';
import { loadQolVendor } from '../src/engines/qol/vendor';
import { CLEAN_USA_CRC32, crc32 } from '../src/core/rom';
import { clampQolStat as coreClampQolStat } from '../src/core/qol/settings';
import { SIZES } from './tier';

const require = createRequire(import.meta.url);
/** The original's settings object (state of its reducer); `startingStats` is its stats class `wA`. */
type OracleState = { equipmentBans: { bytes: Uint8Array }; soulBans: { bytes: Uint8Array }; startingStats: Record<string, number> & { data: Uint8Array } };
interface OracleEnv {
  Q: { wA: { fromBytes(b: Uint8Array): OracleState['startingStats'] } };
  captured: Array<{ blob: { parts: Uint8Array[] } }>;
}
interface OracleModule {
  patch(rom: Uint8Array, opts: object): Uint8Array;
  patchViaUI(rom: Uint8Array, opts: { query: string }): Promise<{ bytes: Uint8Array; query: string }>;
  encodeQuery(st: OracleState): string;
  closeEnv(): void;
  synthRom(size: number, seed: number): Uint8Array;
  debugSynthNameTables(rom: Uint8Array): Uint8Array;
  getInternals(): { AA: new (b?: Uint8Array) => { bytes: Uint8Array }; x1: new (b?: Uint8Array) => { bytes: Uint8Array } };
  buildSettings(env: OracleEnv, rom: Uint8Array, opts: object): OracleState;
  /** The app's own click handler on `st`: the downloaded bytes (its button re-enable timer is not scheduled). */
  runClickHandler(env: OracleEnv, st: OracleState): Uint8Array;
  getEnv(): OracleEnv;
  crcMemoStats(): { hits: number; misses: number; verified: number; live: number; entries: number };
}
// tools/re/qol-headless.js through the oracle cache wrapper (tools/re/cache, docs/re/oracle-cache.md): every function is the
// original's own except patchViaUI(), whose page renders are reused for unchanged inputs (AOS_ORACLE_CACHE)
const oracle = require('../tools/re/cache/qol-headless.cjs') as OracleModule;

const ROOT = path.resolve(__dirname, '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
// every case count of this file: tests/tier.ts (the tier, and QOL_FUZZ as before)
const N = SIZES.qol;

// ------------------------------------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------------------------------------
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const buf = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength);

function diffSummary(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `length ${a.length} vs ${b.length}`;
  if (buf(a).equals(buf(b))) return '';
  const out: string[] = [];
  for (let i = 0; i < a.length && out.length < 8; ) {
    if (a[i] === b[i]) { i++; continue; }
    let j = i;
    while (j < a.length && a[j] !== b[j]) j++;
    out.push(`0x${((i | 0x08000000) >>> 0).toString(16).toUpperCase()}+${j - i}`);
    i = j;
  }
  return out.join(' ');
}

/** The QoL patcher's original Shanoa graphics, Konami's bytes included (vendor/qol/shanoa-s2.json; never shipped). */
const S2_ORIGINAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/qol/shanoa-s2.json'), 'utf8')) as { blobs: [string, string][] };
const S2_BLOBS = S2_ORIGINAL.blobs.map(([a, b64]) => [parseInt(a, 16) - 0x08000000, Buffer.from(b64, 'base64')] as const);
/** `rom` with the original blobs at their offsets, long enough for all of them (the patcher drops stores past `rom`'s end). */
const withOriginalShanoaBlobs = (rom: Uint8Array): Uint8Array => {
  const src = new Uint8Array(Math.max(rom.length, ...S2_BLOBS.map(([o, b]) => o + b.length)));
  src.set(rom);
  for (const [o, b] of S2_BLOBS) src.set(b, o);
  return src;
};
/** The last ROM `shanoaSource` was asked for and its source: one entry, so per-case input ROMs never pile up. */
let lastShanoaSource: { rom: Uint8Array; src: Uint8Array } | null = null;
/**
 * The clean ROM Play as Shanoa rebuilds its graphics from (QolEngine.patch's `source`). The real clean ROM is its own;
 * a synthetic ROM has no game graphics, so it gets the original blobs at their addresses (as the clean ROM has there).
 */
function shanoaSource(rom: Uint8Array): Uint8Array {
  if (lastShanoaSource?.rom !== rom) {
    lastShanoaSource = null; // release the previous copy before making the next one
    lastShanoaSource = { rom, src: crc32(rom) === CLEAN_USA_CRC32 ? rom : withOriginalShanoaBlobs(rom) };
  }
  return lastShanoaSource.src;
}

const engine = createQolEngine();
// only Play as Shanoa reads the source (the engine falls back to `rom`), so the 8 MB copy is made for it alone
const ours = (rom: Uint8Array, s: QolSettings) => engine.patch(rom, s, s.character === 'shanoa' ? shanoaSource(rom) : undefined);

const S = (patch: Partial<QolSettings> = {}): QolSettings => ({ ...defaultQolEngineSettings(), ...patch });
const byName = (table: readonly QolEnumEntry[], name: string): number => {
  const e = table.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!e) throw new Error('unknown name ' + name);
  return e.id;
};
const ids = (table: readonly QolEnumEntry[], names: string[]) => names.map((n) => byName(table, n));

const FLAG_KEYS = [
  'enableSuspendsWithoutSaving', 'enableAutoEquipItems', 'enableBossKillGearReset', 'enableSaveHealOncePerArea',
  'enableAutoConsumeDuplicates', 'enableIngameTracker', 'enableWeaponBox', 'enableRevealBestiary', 'enableAllBosses',
  'enableDisableEquipping', 'enableDownToSave', 'enableSoftcore', 'enableHODQuicksave', 'enableDoppelganger',
] as const;

// The two presets as QolSettings (docs/re/qol-engine.md §3.3), checked against the oracle's own preset block below.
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

const STAT_MAP: Record<string, QolStatKey> = { hp: 'hp', mp: 'mp', strength: 'str', constitution: 'con', intelligence: 'int', luck: 'lck' };

/** Oracle option object (golden-data shape, names allowed) -> QolSettings, with the original UI's semantics. */
function fromOracleOptions(o: Record<string, any>): QolSettings {
  let s = S();
  if (o.preset === 'CopperSoul') s = copperSoul();
  if (o.preset === 'IronSoul') s = ironSoul();
  if (o.muteBGM !== undefined) s.muteBGM = !!o.muteBGM;
  if (o.character !== undefined) {
    const shanoa = o.character === 1 || o.character === 'SHANOA';
    s.character = shanoa ? 'shanoa' : 'soma';
    s.startingStats = { ...(shanoa ? SHANOA_STATS : SOMA_STATS) }; // the UI's setCharacter
  }
  if (o.startingStats) for (const [k, v] of Object.entries(o.startingStats)) s.startingStats[STAT_MAP[k]!] = clampQolStat(STAT_MAP[k]!, v as number);
  for (const k of FLAG_KEYS) if (o[k] !== undefined) s[k] = !!o[k];
  if (o.minaHeal !== undefined) s.minaHeal = o.minaHeal;
  if (o.hammerShop !== undefined) s.hammerShop = o.hammerShop;
  const res = (t: readonly QolEnumEntry[], v: number | string) => (typeof v === 'number' ? v : byName(t, v));
  if (o.equipmentBans) s.equipmentBans = { weapons: (o.equipmentBans.weapons || []).map((v: any) => res(QOL_WEAPONS, v)), armor: (o.equipmentBans.armor || []).map((v: any) => res(QOL_ARMOR, v)) };
  if (o.soulBans) s.soulBans = { red: (o.soulBans.red || []).map((v: any) => res(QOL_RED_SOULS, v)), blue: (o.soulBans.blue || []).map((v: any) => res(QOL_BLUE_SOULS, v)), yellow: (o.soulBans.yellow || []).map((v: any) => res(QOL_YELLOW_SOULS, v)) };
  return s;
}

/** Deterministic PRNG (mulberry32). */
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

/** Random subset of a table; sizes cover empty, small, any, and the whole table. */
function randomSubset(r: () => number, table: readonly QolEnumEntry[]): number[] {
  const x = r();
  let k: number;
  if (x < 0.35) k = 0;
  else if (x < 0.6) k = 1 + Math.floor(r() * 3);
  else if (x < 0.95) k = 1 + Math.floor(r() * table.length);
  else k = table.length;
  const pool = table.map((e) => e.id);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
  return pool.slice(0, Math.min(k, pool.length));
}

const STAT_RANGES: Record<QolStatKey, [number, number]> = { hp: [1, 30000], mp: [1, 30000], str: [0, 9999], con: [0, 30000], int: [0, 9999], lck: [0, 30000] };
function randomSettings(r: () => number): QolSettings {
  const s = S();
  for (const k of FLAG_KEYS) s[k] = r() < 0.5;
  s.muteBGM = r() < 0.3;
  s.character = r() < 0.3 ? 'shanoa' : 'soma';
  const sm = r();
  if (sm < 0.4) s.startingStats = { ...(s.character === 'shanoa' && r() < 0.5 ? SHANOA_STATS : SOMA_STATS) };
  else {
    for (const k of Object.keys(STAT_RANGES) as QolStatKey[]) {
      const [lo, hi] = STAT_RANGES[k];
      const y = r();
      s.startingStats[k] = y < 0.15 ? lo : y < 0.3 ? hi : y < 0.5 ? SOMA_STATS[k] : lo + Math.floor(r() * (hi - lo + 1));
    }
  }
  s.minaHeal = Math.floor(r() * 3) as 0 | 1 | 2;
  s.hammerShop = Math.floor(r() * 3) as 0 | 1 | 2;
  s.equipmentBans = { weapons: randomSubset(r, QOL_WEAPONS), armor: randomSubset(r, QOL_ARMOR) };
  s.soulBans = { red: randomSubset(r, QOL_RED_SOULS), blue: randomSubset(r, QOL_BLUE_SOULS), yellow: randomSubset(r, QOL_YELLOW_SOULS) };
  return s;
}

/** Single-option variants: every flag, every Mina/Hammer value, Shanoa, stat edges. */
function singleOptionVariants(): Array<{ id: string; s: QolSettings; oracleStats?: Record<string, number> }> {
  const v: Array<{ id: string; s: QolSettings; oracleStats?: Record<string, number> }> = [];
  v.push({ id: 'defaults', s: S() });
  v.push({ id: 'muteBGM', s: S({ muteBGM: true }) });
  for (const k of FLAG_KEYS) { const s = S(); s[k] = true; v.push({ id: k, s }); }
  for (const m of [1, 2] as const) v.push({ id: `minaHeal=${m}`, s: S({ minaHeal: m }) });
  for (const h of [1, 2] as const) v.push({ id: `hammerShop=${h}`, s: S({ hammerShop: h }) });
  v.push({ id: 'shanoa (Soma stats)', s: S({ character: 'shanoa' }) });
  v.push({ id: 'shanoa (Shanoa stats)', s: S({ character: 'shanoa', startingStats: { ...SHANOA_STATS } }) });
  // stat edges, in range
  for (const k of Object.keys(STAT_RANGES) as QolStatKey[]) {
    for (const val of [STAT_RANGES[k][0], STAT_RANGES[k][1], SOMA_STATS[k] + 1]) {
      v.push({ id: `stat ${k}=${val}`, s: S({ startingStats: { ...SOMA_STATS, [k]: val } }) });
    }
  }
  // clamp extremes: the oracle gets the raw typed value (its UI reducer clamps), we get clampQolStat(value)
  const rev: Record<QolStatKey, string> = { hp: 'hp', mp: 'mp', str: 'strength', con: 'constitution', int: 'intelligence', lck: 'luck' };
  for (const k of Object.keys(STAT_RANGES) as QolStatKey[]) {
    for (const raw of [-5, 0, 65535, 99999, 12.7]) {
      const st = { ...SOMA_STATS, [k]: clampQolStat(k, raw) };
      const os = { hp: SOMA_STATS.hp, mp: SOMA_STATS.mp, strength: SOMA_STATS.str, constitution: SOMA_STATS.con, intelligence: SOMA_STATS.int, luck: SOMA_STATS.lck, [rev[k]]: raw };
      v.push({ id: `stat ${k} typed ${raw}`, s: S({ startingStats: st }), oracleStats: os });
    }
  }
  return v;
}

/** Each single ban in every category (equipment with and without auto-equip). */
function singleBanVariants(): Array<{ id: string; s: QolSettings }> {
  const v: Array<{ id: string; s: QolSettings }> = [];
  for (const auto of [true, false]) {
    for (const e of QOL_WEAPONS) v.push({ id: `weapon ${e.name} auto=${auto}`, s: S({ enableAutoEquipItems: auto, equipmentBans: { weapons: [e.id], armor: [] } }) });
    for (const e of QOL_ARMOR) v.push({ id: `armor ${e.name} auto=${auto}`, s: S({ enableAutoEquipItems: auto, equipmentBans: { weapons: [], armor: [e.id] } }) });
  }
  for (const e of QOL_RED_SOULS) v.push({ id: `red ${e.name}`, s: S({ soulBans: { red: [e.id], blue: [], yellow: [] } }) });
  for (const e of QOL_BLUE_SOULS) v.push({ id: `blue ${e.name}`, s: S({ soulBans: { red: [], blue: [e.id], yellow: [] } }) });
  for (const e of QOL_YELLOW_SOULS) v.push({ id: `yellow ${e.name}`, s: S({ soulBans: { red: [], blue: [], yellow: [e.id] } }) });
  return v;
}

/** Runs ours and the oracle on each case; returns the failing ids with their first differing ranges. */
function compareAll(rom: Uint8Array, cases: Array<{ id: string; s: QolSettings; oracleStats?: Record<string, number> }>): string[] {
  const failures: string[] = [];
  for (const c of cases) {
    const a = ours(rom, c.s);
    const opts = toOriginalQolState(c.s);
    if (c.oracleStats) opts.startingStats = c.oracleStats as typeof opts.startingStats;
    const b = oracle.patch(rom, opts);
    const d = diffSummary(a, b);
    if (d) failures.push(`${c.id}: ${d}${failures.length < 3 ? ' settings=' + JSON.stringify(c.s) : ''}`);
  }
  return failures;
}

// ---- raw (share-link) stats, data-dependent paths ------------------------------------------------

const STAT_KEYS = Object.keys(STAT_RANGES) as QolStatKey[];
const ORIG_STAT: Record<QolStatKey, string> = { hp: 'hp', mp: 'mp', str: 'strength', con: 'constitution', int: 'intelligence', lck: 'luck' };

/** The 12-byte stats block of the original's stats class (`wA.data`): u16 LE hp, mp, str, con, int, lck. */
function statData(st: QolSettings['startingStats']): Uint8Array {
  const data = new Uint8Array(12);
  STAT_KEYS.forEach((k, i) => { data[2 * i] = st[k] & 255; data[2 * i + 1] = (st[k] >> 8) & 255; });
  return data;
}

/**
 * The original's settings object with the stats injected RAW, exactly as its share-link parser does (`st=` ->
 * `wA.fromBytes`, no reducer clamp), so any u16 (hp 0, str 40000, ...) gets in. Everything else goes through its reducer.
 */
function oracleRawState(rom: Uint8Array, s: QolSettings): { env: OracleEnv; st: OracleState } {
  const env = oracle.getEnv();
  const { startingStats: _ignored, ...rest } = toOriginalQolState(s);
  const st = oracle.buildSettings(env, rom, rest);
  st.startingStats = env.Q.wA.fromBytes(statData(s.startingStats));
  return { env, st };
}

/** The original patcher (its own click handler) on `oracleRawState`. */
function oracleRawStats(rom: Uint8Array, s: QolSettings): Uint8Array {
  const { env, st } = oracleRawState(rom, s);
  // the harness's own click: it copies the bytes out and keeps neither the output nor (via the page's re-enable
  // timer) the input ROM alive
  return oracle.runClickHandler(env, st);
}

/** The share-link query the ORIGINAL app's own encoder produces for these settings with raw stats. */
function originalShareQuery(rom: Uint8Array, s: QolSettings): string {
  return oracle.encodeQuery(oracleRawState(rom, s).st);
}

interface RawOutcome { failures: string[]; identical: number; bothThrew: number }
/** A case may bring its own input ROM; the generators below yield them one by one so the copies do not pile up. */
interface RawCase { id: string; s: QolSettings; rom?: Uint8Array }
/**
 * Ours vs `oracleRawStats` on each case (each may carry its own input ROM). When one side throws, the other must
 * throw too, and both with the renamer's TypeError ("... is not iterable": a ban whose name entry does not exist).
 */
function compareRaw(rom: Uint8Array, cases: Iterable<RawCase>): RawOutcome {
  const res: RawOutcome = { failures: [], identical: 0, bothThrew: 0 };
  const msg = (e: unknown) => (e instanceof Object && 'message' in e ? `${(e as Error).name}: ${(e as Error).message}` : String(e));
  for (const c of cases) {
    const r = c.rom ?? rom;
    let a: Uint8Array | null = null, b: Uint8Array | null = null, ea: unknown = null, eb: unknown = null;
    try { a = ours(r, c.s); } catch (e) { ea = e ?? 'thrown'; }
    try { b = oracleRawStats(r, c.s); } catch (e) { eb = e ?? 'thrown'; }
    if (ea || eb) {
      const renamerError = (e: unknown) => /^TypeError: .*is not iterable/.test(msg(e));
      if (ea && eb && renamerError(ea) && renamerError(eb)) res.bothThrew++;
      else res.failures.push(`${c.id}: throw mismatch: ours=${ea ? msg(ea) : 'ok'} | original=${eb ? msg(eb) : 'ok'}`);
      continue;
    }
    const d = diffSummary(a!, b!);
    if (d) res.failures.push(`${c.id}: ${d}${res.failures.length < 3 ? ' settings=' + JSON.stringify(c.s) : ''}`);
    else res.identical++;
  }
  return res;
}

/** u16 stat values a share link can carry, many outside the UI clamp (hp/mp 0, str/int > 9999, > 30000, > 32767). */
const RAW_STAT_EDGES = [0, 1, 2, 255, 256, 319, 320, 321, 9999, 10000, 30000, 30001, 32767, 32768, 40000, 65534, 65535];
function rawStatCases(): Array<{ id: string; s: QolSettings }> {
  const v: Array<{ id: string; s: QolSettings }> = [];
  for (const k of STAT_KEYS) for (const val of RAW_STAT_EDGES) v.push({ id: `raw ${k}=${val}`, s: S({ startingStats: { ...SOMA_STATS, [k]: val } }) });
  for (const val of [0, 0x00ff, 0x8000, 0xff00, 0xffff]) v.push({ id: `raw all=${val}`, s: S({ startingStats: { hp: val, mp: val, str: val, con: val, int: val, lck: val } }) });
  v.push({ id: 'raw finding example hp=0 mp=65535 str=40000', s: S({ startingStats: { ...SOMA_STATS, hp: 0, mp: 65535, str: 40000 } }) });
  v.push({ id: 'raw shanoa (ch=1) + hp=0 int=65535', s: S({ character: 'shanoa', startingStats: { ...SHANOA_STATS, hp: 0, int: 65535 } }) });
  return v;
}
function randomRawStats(r: () => number): QolSettings['startingStats'] {
  const st = { ...SOMA_STATS };
  for (const k of STAT_KEYS) {
    const y = r();
    st[k] = y < 0.35 ? RAW_STAT_EDGES[Math.floor(r() * RAW_STAT_EDGES.length)]! : y < 0.5 ? SOMA_STATS[k] : Math.floor(r() * 65536);
  }
  return st;
}
function randomRawStatCases(seed: number, n: number): Array<{ id: string; s: QolSettings }> {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const s = randomSettings(r);
    s.startingStats = randomRawStats(r);
    return { id: `raw random #${i}`, s };
  });
}

/** The five name tables the renamer scans (weapons 0xF2D20 ... yellow souls, ending before 0xF3C00). */
const NAME_REGION: readonly [number, number] = [NAME_TABLE_WEAPONS, 0xf3c00];
const nameMarkers = (rom: Uint8Array): number[] => {
  const m: number[] = [];
  for (let p = NAME_REGION[0]; p < NAME_REGION[1]; p++) if (rom[p] === 1 && rom[p + 1] === 0) m.push(p);
  return m;
};
/**
 * Non-vanilla name tables (what an IPS "before" patch or a translation could leave): random renames, stray bytes,
 * merged entries (dropped "01 00" marker), split entries (inserted marker), all-vowel / no-vowel / all-space names.
 */
function mutateNameTables(base: Uint8Array, r: () => number): Uint8Array {
  const x = base.slice();
  const markers = nameMarkers(x);
  const ALPHABET = "aeiouAEIOU  bcdfghjklmnpqrstvwxyzBCDXYZ'-.0123";
  const n = 1 + Math.floor(r() * 30);
  for (let k = 0; k < n; k++) {
    const mi = Math.floor(r() * (markers.length - 1));
    const a = markers[mi]! + 2, b = markers[mi + 1]!;
    if (b <= a) continue;
    const kind = r();
    if (kind < 0.35) {
      const len = Math.floor(r() * (b - a + 1));
      x.fill(0, a, b);
      for (let p = a; p < a + len && p < b; p++) x[p] = ALPHABET.charCodeAt(Math.floor(r() * ALPHABET.length));
      if (a + len + 1 < b && r() < 0.8) { x[a + len] = 6; x[a + len + 1] = 10; }
    } else if (kind < 0.55) {
      const pool = [0, 1, 6, 10, 0x20, 0x61, 0x65, 0x7a, 0x80, 0xe9, 0xff];
      x[a + Math.floor(r() * (b - a))] = r() < 0.5 ? pool[Math.floor(r() * pool.length)]! : Math.floor(r() * 256);
    } else if (kind < 0.7) {
      x[b] = 0x41; // drop the next marker: two entries merge
    } else if (kind < 0.8) {
      const p = a + Math.floor(r() * Math.max(1, b - a - 1));
      x[p] = 1; x[p + 1] = 0; // split the entry
    } else {
      const ch = r() < 0.33 ? 0x65 : r() < 0.5 ? 0x78 : 0x20;
      x.fill(ch, a, Math.max(a, b - 2));
    }
  }
  return x;
}
/**
 * Deterministic whole-table rewrites: a "translation" (accented vowels, so no [aeiou] to drop), multi-space names,
 * no terminators, and soul tables without any "01 00" marker (soul bans then find no name entry unless other data
 * happens to contain markers within the 61 440-byte scan).
 */
function rewriteNameTables(base: Uint8Array, mode: 'accents' | 'spaces' | 'noterm' | 'nomarkers'): Uint8Array {
  const x = base.slice();
  if (mode === 'nomarkers') {
    for (let p = NAME_TABLE_RED; p < NAME_REGION[1]; p++) if (x[p] === 1 && x[p + 1] === 0) x[p] = 0x41;
    return x;
  }
  const markers = nameMarkers(x);
  const ACC: Record<number, number> = { 0x61: 0xe0, 0x65: 0xe9, 0x69: 0xed, 0x6f: 0xf3, 0x75: 0xfa };
  for (let i = 0; i + 1 < markers.length; i++) {
    const a = markers[i]! + 2, b = markers[i + 1]!;
    if (mode === 'accents') for (let p = a; p < b; p++) x[p] = ACC[x[p]!] ?? x[p]!;
    else if (mode === 'spaces') {
      const text = 'A B  C D E  F G H I J K L M N O'.slice(0, Math.max(0, b - a - 2));
      x.fill(0, a, b);
      for (let j = 0; j < text.length; j++) x[a + j] = text.charCodeAt(j);
      if (b - a >= 2) { x[a + text.length] = 6; x[a + text.length + 1] = 10; }
    } else for (let p = a; p < b; p++) if (x[p] === 6 || x[p] === 10) x[p] = 0x78;
  }
  return x;
}
const ALL_BANS = (): Pick<QolSettings, 'equipmentBans' | 'soulBans'> => ({
  equipmentBans: { weapons: QOL_WEAPONS.map((e) => e.id), armor: QOL_ARMOR.map((e) => e.id) },
  soulBans: { red: QOL_RED_SOULS.map((e) => e.id), blue: QOL_BLUE_SOULS.map((e) => e.id), yellow: QOL_YELLOW_SOULS.map((e) => e.id) },
});
function* nameTableCases(base: Uint8Array, seed: number, n: number): Generator<RawCase> {
  const r = rng(seed);
  for (const mode of ['accents', 'spaces', 'noterm', 'nomarkers'] as const) {
    const x = rewriteNameTables(base, mode);
    yield { id: `names ${mode}, everything banned`, rom: x, s: S({ enableAutoEquipItems: true, ...ALL_BANS() }) };
    yield { id: `names ${mode}, few bans + weapon box`, rom: x, s: S({ enableAutoEquipItems: true, enableWeaponBox: true, equipmentBans: { weapons: [1, 30], armor: [5] }, soulBans: { red: [3], blue: [2], yellow: [7] } }) };
  }
  for (let i = 0; i < n; i++) {
    const x = mutateNameTables(base, r);
    const full = r() < 0.3;
    const s = S({
      enableAutoEquipItems: r() < 0.8,
      enableWeaponBox: r() < 0.3,
      enableDoppelganger: r() < 0.2,
      character: r() < 0.15 ? 'shanoa' : 'soma',
      ...(full ? ALL_BANS() : {
        equipmentBans: { weapons: randomSubset(r, QOL_WEAPONS), armor: randomSubset(r, QOL_ARMOR) },
        soulBans: { red: randomSubset(r, QOL_RED_SOULS), blue: randomSubset(r, QOL_BLUE_SOULS), yellow: randomSubset(r, QOL_YELLOW_SOULS) },
      }),
    });
    yield { id: `names mutated #${i}`, rom: x, s };
  }
}

/** Inputs cut inside the name tables or inside the data region (0x087AC000...; the stats block lands at 0x087AC040). */
const CUT_SIZES = [0, 1, 0xf2d20, 0xf2d30, 0xf3000, 0xf3500, 0xf3c00, 0x7ac000, 0x7ac001, 0x7ac003, 0x7ac040, 0x7ac041, 0x7ac044, 0x7ac04b];
function cutSizeVariants(): Array<[string, Partial<QolSettings>]> {
  return [
    ['defaults', {}],
    ['raw stats', { startingStats: { hp: 0, mp: 65535, str: 40000, con: 1, int: 2, lck: 3 } }],
    ['everything + raw stats', { ...Object.fromEntries(FLAG_KEYS.map((k) => [k, true])), ...ALL_BANS(), character: 'shanoa', muteBGM: true, minaHeal: 2, hammerShop: 2, startingStats: { hp: 1, mp: 2, str: 3, con: 4, int: 5, lck: 65535 } }],
    ['weapon box + auto-equip + 1 weapon ban', { enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [3], armor: [] } }],
    ['weapon box + auto-equip + all weapons banned', { enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: QOL_WEAPONS.map((e) => e.id), armor: [] } }],
    ['soul ban', { soulBans: { red: [5], blue: [], yellow: [] } }],
    ['doppelganger + soul bans', { enableDoppelganger: true, soulBans: { red: [1], blue: [24], yellow: [35] } }],
    ['shanoa', { character: 'shanoa', startingStats: { ...SHANOA_STATS } }],
  ];
}
function* cutSizeCases(rom: Uint8Array): Generator<RawCase> {
  for (const n of CUT_SIZES) {
    const r = rom.slice(0, n);
    for (const [id, p] of cutSizeVariants()) yield { id: `size 0x${n.toString(16)} ${id}`, rom: r, s: S(p) };
  }
}

/** Weapon Box without a weapon-ban table (auto-equip without bans, armor-only bans, bans without auto-equip): rom[0] decides. */
function* rom0Cases(rom: Uint8Array): Generator<RawCase> {
  const variants: Array<[string, Partial<QolSettings>]> = [
    ['weapon box + auto-equip, no bans', { enableWeaponBox: true, enableAutoEquipItems: true }],
    ['weapon box + auto-equip + doppelganger, no bans', { enableWeaponBox: true, enableAutoEquipItems: true, enableDoppelganger: true }],
    ['weapon box + auto-equip, armor ban only', { enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [], armor: [1] } }],
    ['weapon box, weapon bans without auto-equip', { enableWeaponBox: true, equipmentBans: { weapons: QOL_WEAPONS.map((e) => e.id), armor: [] } }],
  ];
  for (const b0 of [0, 1, 58, 59, 60, 0x80, 0xfe, 0xff]) {
    const r = rom.slice();
    r[0] = b0;
    for (const [id, p] of variants) yield { id: `rom[0]=${b0} ${id}`, rom: r, s: S(p) };
  }
}

/** Typed stat values (the original's number inputs hand the reducer a string; the engine API also takes numbers). */
const TYPED_STATS: Array<number | string> = [
  '', ' ', '0', '-0', '1', '-1', '2.7', '-2.7', '12.7', '0.5', '1e3', '1e20', '-1e20', '0x10', '12abc', 'abc', 'NaN',
  'Infinity', '-Infinity', '9998.9', '9999', '9999.5', '10000', '29999.99', '30000', '30000.5', '30001', '65535', '65536', '99999',
  NaN, Infinity, -Infinity, -5, -0, 0, 0.5, 1, 2.7, 12.7, 319.99, 320, 9999.9, 30000.1, 65535, 99999, 1e300,
];

afterAll(() => oracle.closeEnv());

// ------------------------------------------------------------------------------------------------
// no-ROM suites
// ------------------------------------------------------------------------------------------------
describe('QoL primitives', () => {
  const vendor = loadQolVendor();
  it('encodes BL like the original (values from docs/re/qol-engine.md §6)', () => {
    const w = new QolWriter(new Uint8Array(0x10), vendor);
    const at = (site: number, target: number) => { w.seek(site); return Buffer.from(w.bl(target)).toString('hex'); };
    expect(at(0x080443b8, 0x08113df0)).toBe('cff01afd');
    expect(at(0x0804446c, 0x08113e06)).toBe('cff0cbfc');
    expect(at(0x080d7078, 0x08113e14)).toBe('3cf0ccfe');
    expect(at(0x0801bee2, 0x08113e48)).toBe('f7f0b1ff');
    expect(at(0x0800021c, 0x08113e54)).toBe('13f11afe');
  });
  it('little-endian helpers and BGR555', () => {
    expect([...u32(0x087ac000)]).toEqual([0x00, 0xc0, 0x7a, 0x08]);
    expect([...u16(70000)]).toEqual([70000 & 0xff, (70000 >> 8) & 0xff]);
    expect(Buffer.from(bgr555(66, 82, 57)).toString('hex')).toBe('2819'); // first Shanoa palette entry (§6)
  });
  it('drops out-of-range stores and masks the 0x08000000 bit', () => {
    const w = new QolWriter(new Uint8Array(4), vendor);
    w.seek(0x08000002);
    w.write([1, 2, 3, 4]);
    expect([...w.bytes]).toEqual([0, 0, 1, 2]);
    expect(w.cursor).toBe(6);
    expect(w.pos()).toBe(0x08000006);
  });
  it('allocator continues at the 4-aligned cursor position', () => {
    const w = new QolWriter(new Uint8Array(0x10), vendor);
    const seen: number[] = [];
    w.alloc('code', (a) => { seen.push(a); w.seek(a); w.write([1, 2, 3]); });
    w.alloc('code', (a) => { seen.push(a); w.seek(0x08000001); }); // ends somewhere else entirely
    w.alloc('code', (a) => seen.push(a));
    expect(seen).toEqual([0x08113df0, 0x08113df4, 0x08000004]);
  });
  it('renamer reproduces the stale-vowel quirk ("[X]Knfe" loses its terminator, §4.1)', () => {
    const rom = new Uint8Array(64);
    const table = [1, 0, ...Buffer.from('Knife'), 6, 10, 0, 1, 0, ...Buffer.from('Cutall'), 6, 10, 1, 0];
    rom.set(table, 4);
    const flags: boolean[] = [];
    flags[0] = true;
    renameBanned(rom, 4, flags, 14);
    expect(Buffer.from(rom.subarray(6, 14)).toString('latin1')).toBe('[X]Knfe\x06');
    expect(rom[14]).toBe(1); // next marker untouched
    expect(() => renameBanned(new Uint8Array(32), 0, flags, 14)).toThrow(TypeError);
  });
  it('ban bitfields match the original share-link layout (§3.3 IronSoul / CopperSoul)', () => {
    expect(Buffer.from(equipmentBanBits(ironSoul())).toString('hex')).toBe('00000207900000020000000000');
    expect(Buffer.from(soulBanBits(ironSoul())).toString('hex')).toBe('0000008003004080001f0009000000');
    expect(Buffer.from(soulBanBits(copperSoul())).toString('hex')).toBe('0000000002004080001f0009000000');
  });
});

describe('clampQolStat = what the ORIGINAL stores for a typed stat (reducer updateStat, then the stats class setter)', () => {
  it('engine and core clamps both return the original stored value for every typed input', () => {
    const env = oracle.getEnv();
    const bad: string[] = [];
    for (const k of STAT_KEYS) {
      for (const t of TYPED_STATS) {
        // the original UI dispatches exactly this for an <input type=number> change
        const st = oracle.buildSettings(env, new Uint8Array(16), { startingStats: { [ORIG_STAT[k]]: t } });
        const want = st.startingStats[ORIG_STAT[k]];
        const engineValue = clampQolStat(k, t);
        const coreValue = coreClampQolStat(k, t);
        if (!Object.is(engineValue, want) || !Object.is(coreValue, want)) bad.push(`${k} ${JSON.stringify(String(t))}: original=${want} engine=${engineValue} core=${coreValue}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it('typed strings: the clamped settings patch like the original UI given the same text', () => {
    const rom = oracle.debugSynthNameTables(oracle.synthRom(0x800000, 7));
    const cases: Array<{ id: string; s: QolSettings; oracleStats?: Record<string, number> }> = [];
    for (const [k, t] of [['hp', 'abc'], ['hp', 2.7], ['lck', '12abc'], ['str', 12000.5], ['mp', -3], ['con', 70000]] as Array<[QolStatKey, number | string]>) {
      const os = { hp: SOMA_STATS.hp, mp: SOMA_STATS.mp, strength: SOMA_STATS.str, constitution: SOMA_STATS.con, intelligence: SOMA_STATS.int, luck: SOMA_STATS.lck, [ORIG_STAT[k]]: t };
      cases.push({ id: `typed ${k}=${String(t)}`, s: S({ startingStats: { ...SOMA_STATS, [k]: clampQolStat(k, t) } }), oracleStats: os as Record<string, number> });
    }
    expect(compareAll(rom, cases)).toEqual([]);
  });
});

describe('QoL public build (vendor-stub)', () => {
  it('createQolEngine throws the documented message', async () => {
    vi.resetModules();
    const stub = (f: string) => JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-stub', 'qol', f), 'utf8'));
    vi.doMock('@vendor/qol/templates.json', () => ({ default: stub('templates.json') }));
    vi.doMock('@vendor/qol/data.json', () => ({ default: stub('data.json') }));
    vi.doMock('@vendor/qol/shanoa-s2-diff.json', () => ({ default: stub('shanoa-s2-diff.json') }));
    const mod = await import('../src/engines/qol/index');
    expect(() => mod.createQolEngine()).toThrow(QOL_STUB_MESSAGE);
    vi.doUnmock('@vendor/qol/templates.json');
    vi.doUnmock('@vendor/qol/data.json');
    vi.doUnmock('@vendor/qol/shanoa-s2-diff.json');
    vi.resetModules();
  });
});

describe('Play as Shanoa: the site ships only the bytes the patcher changes (vendor/qol/shanoa-s2-diff.json)', () => {
  const blobsEqualOriginal = (blobs: ReadonlyArray<readonly [number, Uint8Array]>) => {
    expect(blobs.map(([a]) => a)).toEqual(S2_ORIGINAL.blobs.map(([a]) => parseInt(a, 16)));
    blobs.forEach(([, b], i) => expect(Buffer.from(b).equals(Buffer.from(S2_ORIGINAL.blobs[i]![1], 'base64')), S2_ORIGINAL.blobs[i]![0]).toBe(true));
  };

  it('a source with the original graphics rebuilds every blob exactly, in the original order', () => {
    blobsEqualOriginal(loadQolVendor().shanoaBlobs(withOriginalShanoaBlobs(new Uint8Array(0x800000))));
  });

  it('a source that differs from the clean ROM there is refused, never patched with other bytes', () => {
    const v = loadQolVendor();
    expect(() => v.shanoaBlobs(new Uint8Array(0x800000))).toThrow(QOL_SHANOA_SOURCE_MESSAGE);
    expect(() => v.shanoaBlobs(new Uint8Array(0x100))).toThrow(QOL_SHANOA_SOURCE_MESSAGE);
    const src = withOriginalShanoaBlobs(new Uint8Array(0x800000));
    src[parseInt(S2_ORIGINAL.blobs[40]![0], 16) - 0x08000000 + 7]! ^= 1;
    expect(() => v.shanoaBlobs(src)).toThrow(QOL_SHANOA_SOURCE_MESSAGE);
    // Soma never needs the graphics: any ROM patches.
    expect(() => createQolEngine().patch(new Uint8Array(0x800000), S({ character: 'soma' }))).not.toThrow();
  });

  it.skipIf(!HAVE_ROM)('real ROM: the clean ROM rebuilds every blob exactly, and no shipped byte equals the clean ROM at its address', () => {
    const rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    expect(crc32(rom)).toBe(CLEAN_USA_CRC32);
    blobsEqualOriginal(loadQolVendor().shanoaBlobs(rom));
    const diff = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/qol/shanoa-s2-diff.json'), 'utf8')) as { blobs: [string, number, string, [number, string][]][] };
    let shipped = 0;
    for (const [a, , , runs] of diff.blobs) {
      const off = parseInt(a, 16) - 0x08000000;
      for (const [at, b64] of runs) {
        const bytes = Buffer.from(b64, 'base64');
        bytes.forEach((b, i) => {
          if (b === rom[off + at + i]) throw new Error(`${a}+${at + i} ships the clean ROM's own byte`);
        });
        shipped += bytes.length;
      }
    }
    expect(shipped).toBeLessThan(40_000); // of 387,776 bytes in the original blobs
  });
});

describe('QoL vs original on a synthetic ROM ([DEBUG-SYNTH] name tables, no game data)', () => {
  let rom: Uint8Array;
  beforeAll(() => { rom = oracle.debugSynthNameTables(oracle.synthRom(0x800000, 1)); });
  it('presets equal the oracle preset block', () => {
    expect(diffSummary(ours(rom, copperSoul()), oracle.patch(rom, { preset: 'CopperSoul' }))).toBe('');
    expect(diffSummary(ours(rom, ironSoul()), oracle.patch(rom, { preset: 'IronSoul' }))).toBe('');
  });
  it('single options', () => {
    expect(compareAll(rom, singleOptionVariants())).toEqual([]);
  });
  it('random combinations', () => {
    const r = rng(0x5eed);
    const n = N.synthRandom;
    const cases = Array.from({ length: n }, (_, i) => ({ id: `synthetic random #${i}`, s: randomSettings(r) }));
    expect(compareAll(rom, cases)).toEqual([]);
  });
  it('raw share-link stats (any u16, no UI clamp) equal the original share-link path', () => {
    // control: the raw path really bypasses the reducer clamp (hp 0 is stored as 1 through the UI)
    const hp0 = S({ startingStats: { ...SOMA_STATS, hp: 0 } });
    expect(diffSummary(oracleRawStats(rom, hp0), oracle.patch(rom, toOriginalQolState(hp0)))).not.toBe('');
    const n = N.synthRaw;
    const res = compareRaw(rom, [...rawStatCases(), ...randomRawStatCases(0x57a75, n)]);
    expect(res.failures).toEqual([]);
  });
  it('non-vanilla name tables (renamer on mutated tables; both sides throw or both patch identically)', () => {
    const n = N.synthRenamer;
    const res = compareRaw(rom, nameTableCases(rom, 0x4a3e5, n));
    expect(res.failures).toEqual([]);
    expect(res.identical).toBeGreaterThan(0);
    expect(res.bothThrew).toBeGreaterThan(0); // marker-less soul tables on random data: no name entry, both throw
  });
});

// ------------------------------------------------------------------------------------------------
// real-ROM suites
// ------------------------------------------------------------------------------------------------
describe.skipIf(!HAVE_ROM)('QoL vs original on the real ROM (AOS_ROM)', () => {
  let rom: Uint8Array;
  beforeAll(() => { rom = new Uint8Array(fs.readFileSync(ROM_PATH!)); });

  it('matches every whole-output sha1 of docs/re/golden/qol.json (vanilla variants)', () => {
    const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 're', 'golden', 'qol.json'), 'utf8'));
    expect(golden.vanilla.length).toBeGreaterThanOrEqual(31);
    const bad: string[] = [];
    for (const v of golden.vanilla) {
      const out = ours(rom, fromOracleOptions(v.options));
      if (sha1(out) !== v.output.sha1) bad.push(v.id);
    }
    expect(bad).toEqual([]);
  });

  it('presets equal the oracle preset block and the golden hashes', () => {
    const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 're', 'golden', 'qol.json'), 'utf8'));
    const g = (id: string) => golden.vanilla.find((x: any) => x.id === id).output.sha1;
    const c = ours(rom, copperSoul());
    const i = ours(rom, ironSoul());
    expect(diffSummary(c, oracle.patch(rom, { preset: 'CopperSoul' }))).toBe('');
    expect(diffSummary(i, oracle.patch(rom, { preset: 'IronSoul' }))).toBe('');
    expect(sha1(c)).toBe(g('preset CopperSoul'));
    expect(sha1(i)).toBe(g('preset IronSoul'));
  });

  it('never mutates the input and keeps its length', () => {
    const before = sha1(rom);
    const out = ours(rom, ironSoul());
    expect(out.length).toBe(rom.length);
    expect(out).not.toBe(rom);
    expect(sha1(rom)).toBe(before);
  });

  it('every option alone (flags, Mina/Hammer values, Shanoa, stat edges and clamps)', () => {
    expect(compareAll(rom, singleOptionVariants())).toEqual([]);
  });

  it('each single ban in every category (equipment with and without auto-equip)', () => {
    expect(compareAll(rom, singleBanVariants())).toEqual([]);
  });

  it('Weapon Box variants: rom[0] fallback, ban table, all weapons banned', () => {
    const allWeapons = QOL_WEAPONS.map((e) => e.id);
    const cases = [
      { id: 'weapon box, no bans', s: S({ enableWeaponBox: true }) },
      { id: 'weapon box, bans without auto-equip', s: S({ enableWeaponBox: true, equipmentBans: { weapons: [1, 2], armor: [] } }) },
      { id: 'weapon box + auto-equip + weapon bans', s: S({ enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [5, 30], armor: [] } }) },
      { id: 'weapon box + auto-equip + armor ban only', s: S({ enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [], armor: [3] } }) },
      { id: 'weapon box + auto-equip + all weapons banned', s: S({ enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: allWeapons, armor: [] } }) },
      { id: 'weapon box + everything banned + doppelganger', s: S({ enableWeaponBox: true, enableAutoEquipItems: true, enableDoppelganger: true, equipmentBans: { weapons: allWeapons, armor: QOL_ARMOR.map((e) => e.id) }, soulBans: { red: QOL_RED_SOULS.map((e) => e.id), blue: QOL_BLUE_SOULS.map((e) => e.id), yellow: QOL_YELLOW_SOULS.map((e) => e.id) } }) },
    ];
    expect(compareAll(rom, cases)).toEqual([]);
    // rom[0] decides when there is no ban table (docs/re/qol-engine.md §11)
    for (const b0 of [58, 59, 0xff]) {
      const r0 = rom.slice();
      r0[0] = b0;
      expect(compareAll(r0, [{ id: `rom[0]=${b0}`, s: S({ enableWeaponBox: true }) }])).toEqual([]);
    }
  });

  it('short and long inputs (stores past the end are dropped, nothing is resized)', () => {
    const short = rom.slice(0, 0x400000);
    const long = new Uint8Array(0x1000000);
    long.set(rom);
    const cases = [
      { id: 'iron', s: ironSoul() },
      { id: 'everything', s: fromOracleOptions({ ...Object.fromEntries(FLAG_KEYS.map((k) => [k, true])), muteBGM: true, character: 'SHANOA', minaHeal: 2, hammerShop: 2, equipmentBans: { weapons: ['Knife'] }, soulBans: { red: ['Bat'] } }) },
    ];
    expect(compareAll(short, cases)).toEqual([]);
    expect(compareAll(long, cases)).toEqual([]);
    expect(ours(short, ironSoul()).length).toBe(0x400000);
  });

  it('raw share-link stats (any u16, outside the UI clamp) equal the original share-link path', async () => {
    // control: the raw path really bypasses the reducer clamp (through the UI, hp 0 -> 1 and str 65535 -> 9999)
    for (const st of [{ ...SOMA_STATS, hp: 0 }, { ...SOMA_STATS, str: 65535 }]) {
      const s = S({ startingStats: st });
      expect(diffSummary(oracleRawStats(rom, s), oracle.patch(rom, toOriginalQolState(s)))).not.toBe('');
    }
    const n = N.realRaw;
    const res = compareRaw(rom, [...rawStatCases(), ...randomRawStatCases(0x2a57, n)]);
    expect(res.failures).toEqual([]);
    // the same through the rendered original page, from the share link its own encoder builds (`?st=...&ch=1&...`)
    for (const s of [
      S({ startingStats: { ...SOMA_STATS, hp: 0, mp: 65535, str: 40000 } }),
      S({ ...ironSoul(), character: 'shanoa', startingStats: { hp: 0, mp: 1, str: 65535, con: 30001, int: 10000, lck: 32768 } }),
    ]) {
      const query = originalShareQuery(rom, s);
      expect(query).toContain('st=');
      const ui = await oracle.patchViaUI(rom, { query });
      expect(diffSummary(ours(rom, s), ui.bytes), query).toBe('');
    }
  });

  it('non-vanilla name tables: the renamer on mutated tables (both sides throw or both patch identically)', () => {
    const n = N.realRenamer;
    const res = compareRaw(rom, nameTableCases(rom, 0x7ab1e5, n));
    expect(res.failures).toEqual([]);
    expect(res.identical).toBeGreaterThan(0);
  });

  it('inputs cut inside the name tables or the data region (both sides throw or both patch identically)', () => {
    const res = compareRaw(rom, cutSizeCases(rom));
    expect(res.failures).toEqual([]);
    expect(res.identical).toBeGreaterThan(0);
    expect(res.bothThrew).toBeGreaterThan(0); // e.g. a weapon ban on a ROM cut at 0xF3000: no name entry, both throw
  });

  it('Weapon Box without a weapon-ban table (auto-equip without bans, armor-only bans) on rom[0] >= 59', () => {
    const res = compareRaw(rom, rom0Cases(rom));
    expect(res.failures).toEqual([]);
    expect(res.bothThrew).toBe(0);
  });

  it(`${N.realRandom} seeded random full combinations`, () => {
    const r = rng(20261018);
    const n = N.realRandom;
    const cases = Array.from({ length: n }, (_, i) => ({ id: `random #${i}`, s: randomSettings(r) }));
    expect(compareAll(rom, cases)).toEqual([]);
  });

  it('every vendor template is reachable (no dead or mis-keyed template)', () => {
    const used = new Set<string>();
    const e = createQolEngine({ onTemplate: (k) => used.add(k) });
    const all = [
      ...singleOptionVariants().map((x) => x.s),
      copperSoul(), ironSoul(),
      S({ enableAutoEquipItems: true, equipmentBans: { weapons: [1], armor: [] } }),
      S({ enableDoppelganger: true, soulBans: { red: [1], blue: [], yellow: [] } }),
      S({ enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: [3], armor: [] } }),
      S({ enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: { weapons: QOL_WEAPONS.map((x) => x.id), armor: [] } }),
    ];
    for (const s of all) e.patch(rom, s);
    const missing = [...loadQolVendor().templates.keys()].filter((k) => !used.has(k));
    expect(missing).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------
// The oracle harness's own speed-ups (tools/re/qol-headless.js: the input CRC32 memoized by content, downloads
// released after their bytes are copied out) must not change a byte: memo on vs a fresh environment with the memo off.
describe('QoL oracle harness: the CRC32 memo and released downloads change no byte', () => {
  function oracleRun(rom: Uint8Array, cases: QolSettings[], memo: 'use' | 'off'): string[] {
    // this test compares the memo with the live CRC32, so it sets the switches itself (also in a reference run)
    const KEYS = ['AOS_QOL_CRC_MEMO', 'AOS_REFERENCE', 'AOS_CACHE'] as const;
    const prev = KEYS.map((k) => process.env[k]);
    delete process.env.AOS_REFERENCE;
    delete process.env.AOS_CACHE;
    process.env.AOS_QOL_CRC_MEMO = memo;
    oracle.closeEnv(); // a fresh environment
    try {
      const env = oracle.getEnv();
      const live = (env.Q as unknown as { Jn(b: Uint8Array): number }).Jn(rom).toString(16); // the page's own CRC32
      return cases.map((s) => {
        const out = oracle.patch(rom, toOriginalQolState(s));
        expect(env.captured.length).toBeLessThanOrEqual(1);
        const st = oracle.buildSettings(env, rom, toOriginalQolState(s)) as OracleState & { checksum: string };
        expect(st.checksum).toBe(live);
        return `${sha1(out)} ${st.checksum}`;
      });
    } finally {
      KEYS.forEach((k, i) => {
        if (prev[i] === undefined) delete process.env[k];
        else process.env[k] = prev[i];
      });
      oracle.closeEnv();
    }
  }
  function check(rom: Uint8Array, seed: number) {
    const r = rng(seed);
    const cases = [S(), copperSoul(), ironSoul(), ...Array.from({ length: N.memoRandom }, () => randomSettings(r))];
    const before = oracle.crcMemoStats();
    const memoized = oracleRun(rom, cases, 'use');
    const after = oracle.crcMemoStats();
    expect(after.hits - before.hits).toBeGreaterThanOrEqual(cases.length); // the memo was really used
    expect(oracleRun(rom, cases, 'off')).toEqual(memoized);
    // keyed by content, not by object: a mutated copy gets its own CRC32
    const copy = rom.slice();
    copy[0x100] = copy[0x100]! ^ 0xff;
    expect(oracleRun(copy, [S()], 'use')).toEqual(oracleRun(copy, [S()], 'off'));
    expect(oracleRun(copy, [S()], 'use')[0]!.split(' ')[1]).not.toBe(memoized[0]!.split(' ')[1]);
  }
  it(`synthetic ROM ([DEBUG-SYNTH] name tables): 3 fixed + ${N.memoRandom} random settings`, () => {
    check(oracle.debugSynthNameTables(oracle.synthRom(0x800000, 5)), 4242);
  });
  it.skipIf(!HAVE_ROM)(`real ROM: 3 fixed + ${N.memoRandom} random settings`, () => {
    check(new Uint8Array(fs.readFileSync(ROM_PATH!)), 2026);
  });
});
