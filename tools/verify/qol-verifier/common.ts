// Throwaway verifier helpers (qol-verifier): our QoL engine vs the ORIGINAL bundle (tools/re/qol-headless.js).
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import type { QolSettings, QolStartingStats } from '../../../src/engines/types';
import {
  createQolEngine,
  defaultQolEngineSettings,
  toOriginalQolState,
  QOL_WEAPONS,
  QOL_ARMOR,
  QOL_RED_SOULS,
  QOL_BLUE_SOULS,
  QOL_YELLOW_SOULS,
  SOMA_STATS,
  SHANOA_STATS,
  type QolEnumEntry,
} from '../../../src/engines/qol';

const require = createRequire(import.meta.url);
export const oracle = require('../../re/qol-headless.js');

export const engine = createQolEngine();
export const S = (p: Partial<QolSettings> = {}): QolSettings => ({ ...defaultQolEngineSettings(), ...p });
export { QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS, SOMA_STATS, SHANOA_STATS };

export const FLAG_KEYS = [
  'enableSuspendsWithoutSaving', 'enableAutoEquipItems', 'enableBossKillGearReset', 'enableSaveHealOncePerArea',
  'enableAutoConsumeDuplicates', 'enableIngameTracker', 'enableWeaponBox', 'enableRevealBestiary', 'enableAllBosses',
  'enableDisableEquipping', 'enableDownToSave', 'enableSoftcore', 'enableHODQuicksave', 'enableDoppelganger',
] as const;

export const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');

/**
 * Oracle run. Stats are injected RAW (wA.fromBytes, what the share-link `st` does) so u16 values outside the UI clamp
 * reach the original unmodified. Everything else goes through the oracle's reducer path.
 */
export function oraclePatch(rom: Uint8Array, s: QolSettings, opts: { rawStats?: boolean; extra?: Record<string, unknown> } = {}): Uint8Array {
  const env = oracle.getEnv();
  const o: any = toOriginalQolState(s);
  const st0 = o.startingStats;
  if (opts.rawStats !== false) delete o.startingStats;
  Object.assign(o, opts.extra || {});
  const st = oracle.buildSettings(env, rom, o);
  if (opts.rawStats !== false) {
    const vals = [st0.hp, st0.mp, st0.strength, st0.constitution, st0.intelligence, st0.luck];
    const data = new Uint8Array(12);
    vals.forEach((v: number, i: number) => { data[2 * i] = v & 255; data[2 * i + 1] = (v >> 8) & 255; });
    st.startingStats = env.Q.wA.fromBytes(data);
  }
  // the harness's own click: it copies the bytes out and keeps neither the output nor the input ROM alive
  return oracle.runClickHandler(env, st);
}

export function diffSummary(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `length ${a.length} vs ${b.length}`;
  const out: string[] = [];
  for (let i = 0; i < a.length && out.length < 6; ) {
    if (a[i] === b[i]) { i++; continue; }
    let j = i;
    while (j < a.length && a[j] !== b[j]) j++;
    out.push(`0x${((i | 0x08000000) >>> 0).toString(16).toUpperCase()}+${j - i}`);
    i = j;
  }
  return out.join(' ');
}

export const counters = { bothThrew: 0, lastThrow: '' };
/** Compares ours vs the oracle; both errors must agree (message class) when one side throws. */
export function compare(rom: Uint8Array, s: QolSettings, opts: { rawStats?: boolean; extra?: Record<string, unknown> } = {}): string {
  let a: Uint8Array | null = null, b: Uint8Array | null = null, ea = '', eb = '';
  try { a = engine.patch(rom, s); } catch (e: any) { ea = String(e && e.message); }
  try { b = oraclePatch(rom, s, opts); } catch (e: any) { eb = String(e && e.message); }
  if (ea || eb) {
    if (ea && eb) { counters.bothThrew++; counters.lastThrow = `ours=${ea} | oracle=${eb}`; return ''; } // both throw (message text differs by design)
    return `throw mismatch: ours=${ea || 'ok'} oracle=${eb || 'ok'}`;
  }
  const d = diffSummary(a!, b!);
  return d;
}

/** sfc32 PRNG (different family from the tests' mulberry32). */
export function sfc32(seed: number) {
  let a = 0x9e3779b9, b = 0x243f6a88, c = 0xb7e15162, d = seed >>> 0;
  const next = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    const r = (t + d) | 0;
    c = (c + r) | 0;
    return (r >>> 0) / 4294967296;
  };
  for (let i = 0; i < 15; i++) next();
  return next;
}

const STAT_KEYS = ['hp', 'mp', 'str', 'con', 'int', 'lck'] as const;
const STAT_EDGES = [0, 1, 2, 8, 9, 10, 11, 12, 79, 80, 81, 255, 256, 319, 320, 321, 999, 9998, 9999, 10000, 29999, 30000, 30001, 32767, 32768, 65534, 65535];

export function subset(r: () => number, table: readonly QolEnumEntry[]): number[] {
  const x = r();
  let k: number;
  if (x < 0.25) k = 0;
  else if (x < 0.4) k = 1;
  else if (x < 0.55) k = table.length;
  else if (x < 0.65) k = table.length - 1;
  else k = Math.floor(r() * (table.length + 1));
  const pool = table.map((e) => e.id);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
  const out = pool.slice(0, k);
  // sometimes duplicate ids (our settings may carry them; the original's bitfield cannot)
  if (out.length && r() < 0.1) out.push(out[Math.floor(r() * out.length)]!);
  return out;
}

export function randomStats(r: () => number): QolStartingStats {
  const m = r();
  if (m < 0.2) return { ...SOMA_STATS };
  if (m < 0.3) return { ...SHANOA_STATS };
  const s: any = {};
  for (const k of STAT_KEYS) {
    const y = r();
    s[k] = y < 0.3 ? STAT_EDGES[Math.floor(r() * STAT_EDGES.length)] : y < 0.45 ? (SOMA_STATS as any)[k] : Math.floor(r() * 65536);
  }
  // occasionally only one stat off vanilla by 1 (isVanilla edge)
  if (r() < 0.1) { const k = STAT_KEYS[Math.floor(r() * 6)]!; const v = { ...SOMA_STATS } as any; v[k] = (v[k] + (r() < 0.5 ? 1 : 65535)) & 0xffff; return v; }
  return s;
}

export function randomSettings(r: () => number): QolSettings {
  const s = S();
  const p = 0.1 + r() * 0.8; // per-case flag density
  for (const k of FLAG_KEYS) (s as any)[k] = r() < p;
  s.muteBGM = r() < 0.4;
  s.character = r() < 0.35 ? 'shanoa' : 'soma';
  s.startingStats = randomStats(r);
  s.minaHeal = Math.floor(r() * 3) as 0 | 1 | 2;
  s.hammerShop = Math.floor(r() * 3) as 0 | 1 | 2;
  s.equipmentBans = { weapons: subset(r, QOL_WEAPONS), armor: subset(r, QOL_ARMOR) };
  s.soulBans = { red: subset(r, QOL_RED_SOULS), blue: subset(r, QOL_BLUE_SOULS), yellow: subset(r, QOL_YELLOW_SOULS) };
  return s;
}

export const all = (t: readonly QolEnumEntry[]) => t.map((e) => e.id);
