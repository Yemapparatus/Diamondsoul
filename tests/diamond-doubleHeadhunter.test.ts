// DiamondSoul "Double Headhunter" (mod doubleHeadhunter, experimental; docs/DIAMONDSOUL-DESIGN.md 3.11):
//   * one layout for the ROM code (src-asm/diamond/doubleHeadhunter/double_headhunter.asm), the engine
//     (mods/doubleHeadhunter.ts) and the emulator scripts (tools/emu/scripts/doubleHeadhunter-smoke.mjs); the
//     templates: frame hook 3, code and option block in its own slot, the two gate BLs at Create_BossOrb 0x080D6EFA and
//     SpawnSoulForBoss 0x080D730A with their EXPECT (assembled from mnemonics) and trampolines 0x081075A0 / 0x081075A8
//     (scratch r4), our own code;
//   * the option block (copy HP share of her HP in this ROM, start / below half, the gate flag) and the spoiler line;
//   * the engine on a synthetic ROM: the gate sites and trampolines are written only with "one orb and one soul";
//     refusal of a changed site (SITE_CHANGED), a changed trampoline slot (TRAMPOLINE_CHANGED) and a changed
//     Headhunter (MOD_PRECHECK); deterministic, nothing rolled;
//   * with AOS_ROM: the EXPECT bytes are the clean ROM's; real pipeline outputs (CopperSoul2026 + QoL in both orders =
//     area randomizer + dead-end boss shuffle, CopperSoul2026 without QoL, Fuse DoorAllBosses = door randomizer): only
//     the allocation changes, never a byte Fuse or the QoL changed; DiamondSoul on with this mod off changes nothing;
//     generateCombined names the file _(ds) and prints the spoiler line; an IPS patch on a gate site is refused;
//   * with AOS_ROM and the headless emulator: the copy materialises once after her intro, both fight, the first death
//     gives nothing and leaves the room as it was, the last gives exactly one orb and one soul and ends the fight (both
//     kill orders; tools/emu/scripts/doubleHeadhunter-smoke.mjs, the full matrix of ROMs is a manual run).
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine } from '../src/engines/types';
import { CombinedPipelineError, MARKER_TABLE, MARKER_TABLE_LEN, generateCombined, identifyRom, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, DiamondError, diamondLayer, hexBytes, instantiateTemplate, makeResolver } from '../src/engines/diamond/index';
import {
  DH_FLAG,
  DH_OPT,
  DH_RAM,
  DH_SITES,
  DH_SPAWN_RECORD,
  DH_SPAWN_UID,
  DH_STATES,
  DH_STATUS,
  DH_TUNING,
  HEADHUNTER,
  REWARD_UPDATES,
  dhCopyHp,
  dhOptionBlock,
  dhSpoiler,
  readHeadhunter,
} from '../src/engines/diamond/mods/doubleHeadhunter';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { DEFAULT_RUNNER as RUNNER } from '../tools/tool-paths.mjs';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(RUNNER);
const GBA = 0x08000000;
const DS = 0x087b0000;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const dhOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = setDiamondModEnabled(base, 'doubleHeadhunter', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'doubleHeadhunter', k, v as never);
  return d;
};
const T = () => DS_TEMPLATES.doubleHeadhunter!;
const sym = (label: string) => DS + parseInt(T().symbols[label]!, 16);
const readOpts = (rom: Uint8Array) => rom.slice(sym('dh_opts') - GBA, sym('dh_opts') - GBA + DH_OPT.size);
/** Target of a Thumb BL (two halfwords) at `at`. */
function blTarget(b: Uint8Array, o: number, at: number): number {
  const h1 = u16(b, o);
  const h2 = u16(b, o + 2);
  return (at + 4 + ((((h1 & 0x7ff) << 21) >> 9) | ((h2 & 0x7ff) << 1))) >>> 0;
}
const r2 = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const BASE_ALLOWED = [...['header', 'credits', 'core', 'doubleHeadhunter'].flatMap((m) => DS_LAYOUT.modules[m]!.rom.map(r2)), r2(DS_LAYOUT.sites.frameHook!), r2(DS_LAYOUT.sites.inputStamp!)];
const GATE_RANGES = [r2(DS_LAYOUT.sites.createBossOrb!), r2(DS_LAYOUT.sites.spawnSoulForBoss!), r2(DS_LAYOUT.trampolines.orb!), r2(DS_LAYOUT.trampolines.soul!)];
const ALLOWED = [...BASE_ALLOWED, ...GATE_RANGES];
const MARKERS = [GBA + MARKER_TABLE, GBA + MARKER_TABLE + MARKER_TABLE_LEN] as const; // MARKER_TABLE is a file offset
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}

/** A blank 8 MiB image with the core's and the gate sites' EXPECT bytes, French-text stand-ins in the trampoline
 *  slots, and Headhunter's enemy entry. */
function synthetic(hp = 700): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const e of [...Object.values(DS_TEMPLATES.core!.expect), ...Object.values(T().expect)]) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  rom.set([0x0a, 0, 0, 0, 1, 0, 0x43, 0x69, 0x6d, 0x65, 0x74, 0x69, 0xe8, 0x72, 0x65, 0x20], DH_SITES.orbTramp - GBA);
  const w32 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);
  const e = 0x080e9644 + HEADHUNTER.id * 0x24;
  w32(e, HEADHUNTER.create);
  w32(e + 4, HEADHUNTER.update);
  rom.set([hp & 255, hp >>> 8], e + 0x0c - GBA);
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('Double Headhunter: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/doubleHeadhunter/double_headhunter.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);

  it('double_headhunter.asm constants = DH_OPT / DH_FLAG / DH_RAM / states / status codes; RAM inside layout.json', () => {
    const opt: Record<string, number> = {
      DHO_FLAGS: DH_OPT.flags, DHO_PCT: DH_OPT.pct, DHO_X: DH_OPT.x, DHO_XL: DH_OPT.xLeft, DHO_XR: DH_OPT.xRight, DHO_Y: DH_OPT.y,
      DHO_CLEAR: DH_OPT.clear, DHO_WARMUP: DH_OPT.warmup, DHO_UPDATE: DH_OPT.update, DHO_MAXHP: DH_OPT.maxHp, DHO_COPYHP: DH_OPT.copyHp,
      DHO_HALF: DH_OPT.half, DHO_TRIES: DH_OPT.tries, DHO_RETRY: DH_OPT.retry, DHO_SIZE: DH_OPT.size,
      DHF_ON: DH_FLAG.on, DHF_GATE: DH_FLAG.gate, DHF_BELOW50: DH_FLAG.below50,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    const ram: Record<string, number> = {
      DHR_STATE: DH_RAM.state, DHR_STATUS: DH_RAM.status, DHR_TRIES: DH_RAM.tries, DHR_DELAY: DH_RAM.delay, DHR_COPY: DH_RAM.copy,
      DHR_LASTHP: DH_RAM.lastHp, DHR_SCALED: DH_RAM.scaled, DHR_SNAP: DH_RAM.snap, DHR_HELD: DH_RAM.held, DHR_PASSED: DH_RAM.passed,
      DHR_FIGHTS: DH_RAM.fights, DHR_SIZE: DH_RAM.size,
    };
    for (const [k, v] of Object.entries(ram)) expect(eq[k], k).toBe(v);
    DH_STATES.forEach((s, i) => expect(eq[`DHS_${s.toUpperCase()}`], s).toBe(i));
    expect(DH_STATUS).toHaveLength(eq.DHST_COPYGONE! + 1);
    const block = DS_LAYOUT.modules.doubleHeadhunter!.ram[0]!;
    expect(block.start).toBe(DH_RAM.base);
    expect(block.endExclusive - block.start).toBe(DH_RAM.size);
    expect(eq.DH_REC).toBe(0x18);
    expect(DH_SPAWN_RECORD).toBe(DS_LAYOUT.modules.core!.ram.find((r) => r.what.startsWith('spawn records'))!.start + 0x18);
    expect(DH_SPAWN_UID).toBe(0x3e);
    expect(eq.DH_ID).toBe(HEADHUNTER.id);
    expect(eq.DH_BIT).toBe(HEADHUNTER.flagBit);
  });

  it('the emulator script reads the same RAM, ids and reward entities', async () => {
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/doubleHeadhunter-smoke.mjs')).href)) as Any;
    expect(smoke.DH.ram).toBe(DH_RAM.base);
    expect(smoke.DH.uid).toBe(DH_SPAWN_UID);
    expect(smoke.DH.update).toBe(HEADHUNTER.update);
    expect(smoke.DH.rewards).toEqual(REWARD_UPDATES);
    expect(smoke.DH.states).toEqual([...DH_STATES]);
    expect(smoke.DH.status).toEqual([...DH_STATUS]);
  });

  it('the templates: frame hook 3, the slot, the gate BLs to the trampolines, the trampolines to the gates (scratch r4)', () => {
    const t = T();
    expect(t.frameHook).toEqual({ index: DS_LAYOUT.modules.doubleHeadhunter!.hook, label: 'dh_frame' });
    expect(DS_LAYOUT.modules.doubleHeadhunter!.hook).toBe(3);
    expect(Object.keys(t.templates).sort()).toEqual(['dh_orbcall', 'dh_orbtramp', 'dh_soulcall', 'dh_soultramp', 'doubleheadhunter_code']);
    const slot = DS_LAYOUT.modules.doubleHeadhunter!.rom[0]!;
    const code = t.templates.doubleheadhunter_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(parseInt(t.symbols.dh_opts_end!, 16) - parseInt(t.symbols.dh_opts!, 16)).toBe(DH_OPT.size);
    // every RAM hole '{u32(dsram+0x...)}' (before the 2026-10-19 verifier fix the regex lacked the 0x and matched none)
    const ramHoles = [...code.hex.matchAll(/\{u32\(dsram\+0x([0-9A-Fa-f]+)\)\}/g)];
    expect(ramHoles.length).toBeGreaterThan(0);
    for (const m of ramHoles) {
      const a = 0x0203f000 + parseInt(m[1]!, 16);
      expect((a >= DH_RAM.base && a < DH_RAM.base + DH_RAM.size) || a === DH_SPAWN_RECORD, a.toString(16)).toBe(true);
    }
    for (const m of code.hex.matchAll(/\{bl\(ds:core\.(\w+)\)\}/g)) expect(m[1]).toBe('ds_spawn');
    // the EXPECTs are the vanilla prologue instructions (mov r7,r10 / mov r6,r9 and sub sp,#4 / movs r7,r3)
    expect(t.expect.createbossorb).toEqual({ site: '0x080D6EFA', len: 4, hex: '57464e46' });
    expect(t.expect.spawnsoulforboss).toEqual({ site: '0x080D730A', len: 4, hex: '81b01f1c' });
    expect(DS_LAYOUT.sites.createBossOrb!.start).toBe(DH_SITES.orb);
    expect(DS_LAYOUT.sites.spawnSoulForBoss!.start).toBe(DH_SITES.soul);
    expect(DS_LAYOUT.trampolines.orb).toMatchObject({ start: DH_SITES.orbTramp, scratch: 'r4' });
    expect(DS_LAYOUT.trampolines.soul).toMatchObject({ start: DH_SITES.soulTramp, scratch: 'r4' });
    expect(blTarget(hexBytes(t.templates.dh_orbcall!.hex), 0, DH_SITES.orb)).toBe(DH_SITES.orbTramp);
    expect(blTarget(hexBytes(t.templates.dh_soulcall!.hex), 0, DH_SITES.soul)).toBe(DH_SITES.soulTramp);
    expect(t.templates.dh_orbtramp!.hex).toBe('004c2047{u32(ds:doubleHeadhunter.dh_orb_gate|1)}');
    expect(t.templates.dh_soultramp!.hex).toBe('004c2047{u32(ds:doubleHeadhunter.dh_soul_gate|1)}');
    const resolve = makeResolver({ doubleHeadhunter: t.symbols }, { rom: DS, ram: 0x0203f000 });
    expect(u32(instantiateTemplate(t.templates.dh_orbtramp!.hex, DH_SITES.orbTramp, resolve), 4)).toBe(sym('dh_orb_gate') | 1);
  });
});

// ------------------------------------------------------------------------------------------------ option block, spoiler
describe('Double Headhunter: option block and spoiler', () => {
  it('the copy\'s share of her HP in this ROM, start / below half, the gate flag, the fixed tuning', () => {
    const b = dhOptionBlock({ copyHpPercent: 70, appear: 'start', singleReward: true, maxHp: 700, update: HEADHUNTER.update });
    expect(b[DH_OPT.flags]).toBe(DH_FLAG.on | DH_FLAG.gate);
    expect(b[DH_OPT.pct]).toBe(70);
    expect([u16(b, DH_OPT.x), u16(b, DH_OPT.xLeft), u16(b, DH_OPT.xRight), u16(b, DH_OPT.y)]).toEqual([208, 144, 368, 192]);
    expect(b[DH_OPT.clear]).toBe(DH_TUNING.clear);
    expect(b[DH_OPT.warmup]).toBe(DH_TUNING.warmup);
    expect(u32(b, DH_OPT.update)).toBe(0x08081b11);
    expect(u16(b, DH_OPT.maxHp)).toBe(700);
    expect(u16(b, DH_OPT.copyHp)).toBe(490);
    expect(u16(b, DH_OPT.half)).toBe(350);
    expect([b[DH_OPT.tries], b[DH_OPT.retry]]).toEqual([3, 30]);
    const c = dhOptionBlock({ copyHpPercent: 10, appear: 'below50', singleReward: false, maxHp: 1113, update: HEADHUNTER.update });
    expect(c[DH_OPT.flags]).toBe(DH_FLAG.on | DH_FLAG.below50);
    expect(u16(c, DH_OPT.copyHp)).toBe(111);
    expect(u16(c, DH_OPT.half)).toBe(556);
    expect(dhCopyHp(5, 10)).toBe(1);
    expect(dhCopyHp(700, 100)).toBe(700);
  });

  it('the spoiler line spells out the share, the moment and the rewards; nothing rolled', () => {
    const o = { copyHpPercent: 70, appear: 'start' as const, singleReward: true, maxHp: 700, update: HEADHUNTER.update };
    expect(dhSpoiler(o)).toBe('Double Headhunter (experimental): a second Headhunter with 70% of her HP (490 of 700 in each form) materialises right after her intro; one orb and one soul, after both are dead; nothing is rolled');
    expect(dhSpoiler({ ...o, appear: 'below50', singleReward: false })).toBe(
      'Double Headhunter (experimental): a second Headhunter with 70% of her HP (490 of 700 in each form) materialises once the first drops below half her HP (350); every kill gives the vanilla orb and soul and the first kill opens the doors (test); nothing is rolled',
    );
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('Double Headhunter: the engine on a synthetic ROM', () => {
  it('writes the core, hook 3, its slot, the two gate BLs and trampolines, the header and the credits', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, dhOn(), { seed: 7, cleanRom: rom });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'doubleHeadhunter', 'header']);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4 * 3)).toBe(sym('dh_frame') | 1);
    expect(blTarget(r.rom, DH_SITES.orb - GBA, DH_SITES.orb)).toBe(DH_SITES.orbTramp);
    expect(blTarget(r.rom, DH_SITES.soul - GBA, DH_SITES.soul)).toBe(DH_SITES.soulTramp);
    expect(u32(r.rom, DH_SITES.orbTramp - GBA)).toBe(0x47204c00);
    expect(u32(r.rom, DH_SITES.orbTramp + 4 - GBA)).toBe(sym('dh_orb_gate') | 1);
    expect(u32(r.rom, DH_SITES.soulTramp + 4 - GBA)).toBe(sym('dh_soul_gate') | 1);
    expect([...readOpts(r.rom)]).toEqual([...dhOptionBlock({ copyHpPercent: 100, appear: 'start', singleReward: true, maxHp: 700, update: HEADHUNTER.update })]);
    expect(u16(readOpts(r.rom), DH_OPT.copyHp)).toBe(700); // the default: the copy has her full HP
    expect(r.spoiler).toContain(`  ${dhSpoiler({ copyHpPercent: 100, appear: 'start', singleReward: true, maxHp: 700, update: HEADHUNTER.update })}`);
    expect(r.warnings).toEqual([]);
  });

  it('"one orb and one soul" off (test option): no gate site or trampoline is touched, a warning says so', () => {
    const rom = synthetic(900);
    const r = diamondLayer.apply(rom, dhOn({ singleReward: false, appear: 'below50', copyHpPercent: 50 }), { seed: 7, cleanRom: rom });
    for (const a of diff(rom, r.rom)) expect(inside(a, BASE_ALLOWED), a.toString(16)).toBe(true);
    for (const [s, e] of GATE_RANGES) expect(Buffer.from(r.rom.slice(s - GBA, e - GBA)).equals(Buffer.from(rom.slice(s - GBA, e - GBA)))).toBe(true);
    const o = readOpts(r.rom);
    expect(o[DH_OPT.flags]).toBe(DH_FLAG.on | DH_FLAG.below50);
    expect(u16(o, DH_OPT.copyHp)).toBe(450);
    expect(r.warnings.some((w) => w.includes('test option "one orb and one soul" is off'))).toBe(true);
  });

  it('refuses a changed gate site (SITE_CHANGED), a changed trampoline slot (TRAMPOLINE_CHANGED) and a changed Headhunter (MOD_PRECHECK)', () => {
    const site = synthetic();
    site[DH_SITES.soul - GBA] = 0;
    let err: unknown = null;
    try {
      diamondLayer.apply(site, dhOn(), { seed: 1 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DiamondError);
    expect((err as DiamondError).code).toBe('SITE_CHANGED');
    expect((err as DiamondError).address).toBe(DH_SITES.soul);
    // with the gate off the changed site is not ours to check
    expect(() => diamondLayer.apply(site, dhOn({ singleReward: false }), { seed: 1 })).not.toThrow();
    const clean = synthetic();
    const tramp = synthetic();
    tramp[DH_SITES.orbTramp - GBA] ^= 0xff;
    expect(() => diamondLayer.apply(tramp, dhOn(), { seed: 1, cleanRom: clean })).toThrow(/trampoline slot 0x081075A0/);
    const her = synthetic();
    her[0x080e9644 + HEADHUNTER.id * 0x24 - GBA] ^= 0x20;
    expect(() => diamondLayer.apply(her, dhOn(), { seed: 1 })).toThrow(/Headhunter \(enemy 0x6A\)/);
  });

  it('is deterministic and independent of the seed (nothing rolled); with the mod off nothing is written', () => {
    const rom = synthetic();
    const a = diamondLayer.apply(rom, dhOn(), { seed: 1 });
    const b = diamondLayer.apply(rom, dhOn(), { seed: 12345 });
    expect(Buffer.from(a.rom).equals(Buffer.from(b.rom))).toBe(true);
    const off: DiamondSettings = { enabled: true, mods: { doubleHeadhunter: { enabled: false, params: { copyHpPercent: 30 } } } };
    const n = diamondLayer.apply(rom, off, { seed: 1 });
    expect(n.writes).toEqual([]);
    expect(n.rom).toBe(rom);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Double Headhunter on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  const qol = createQolEngine();
  const bases: { name: string; settings: CombinedSettings; rom: Uint8Array; filename: string }[] = [];

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    const variants: [string, string, number, Partial<CombinedSettings>][] = [
      ['CopperSoul2026 + QoL, fuse-then-qol, seed 424242 (area randomizer, dead-end boss shuffle)', 'CopperSoul2026', 424242, { order: 'fuse-then-qol' }],
      ['CopperSoul2026 + QoL, qol-then-fuse, seed 777', 'CopperSoul2026', 777, { order: 'qol-then-fuse' }],
      ['CopperSoul2026 without QoL, seed 5', 'CopperSoul2026', 5, { qol: null }],
      ['Fuse DoorAllBosses (door randomizer), seed 9999', 'fuse:DoorAllBosses', 9999, {}],
    ];
    for (const [name, preset, seed, extra] of variants) {
      const s = { ...plainPreset(preset), ...extra } as CombinedSettings;
      s.fuse.seed = seed;
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, settings: s, rom: r.rom, filename: r.filename });
    }
  }, 900_000);

  it('the EXPECT bytes are the clean ROM\'s; neither Fuse nor the QoL writes the gate sites or trampolines', () => {
    for (const e of Object.values(T().expect)) expect([...clean.slice(parseInt(e.site, 16) - GBA, parseInt(e.site, 16) - GBA + e.len)]).toEqual([...hexBytes(e.hex)]);
    expect(readHeadhunter(clean)).toEqual({ hp: 700, update: HEADHUNTER.update });
    for (const b of bases) {
      for (const [s, e] of GATE_RANGES) expect(Buffer.from(b.rom.slice(s - GBA, e - GBA)).equals(Buffer.from(clean.slice(s - GBA, e - GBA))), b.name).toBe(true);
      expect(readHeadhunter(b.rom).update).toBe(HEADHUNTER.update);
    }
  });

  it('clean ROM and every pipeline output: only the allocation changes and never a byte Fuse or the QoL changed; deterministic', () => {
    for (const [name, rom, seed] of [['clean', clean, 3] as const, ...bases.map((b) => [b.name, b.rom, b.settings.fuse.seed] as const)]) {
      const d = dhOn({ copyHpPercent: 60 });
      const r = diamondLayer.apply(rom, d, { seed, cleanRom: clean });
      for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), `${name} ${a.toString(16)}`).toBe(true);
      for (const w of r.writes) for (let a = w.start; a < w.endExclusive; a++) expect(rom[a - GBA], `${name} ${w.owner} ${a.toString(16)}`).toBe(clean[a - GBA]);
      const hp = readHeadhunter(rom).hp;
      expect(u16(readOpts(r.rom), DH_OPT.copyHp)).toBe(dhCopyHp(hp, 60));
      expect(r.spoiler).toContain(`  ${dhSpoiler({ copyHpPercent: 60, appear: 'start', singleReward: true, maxHp: hp, update: HEADHUNTER.update })}`);
      expect(blTarget(r.rom, DH_SITES.orb - GBA, DH_SITES.orb)).toBe(DH_SITES.orbTramp);
      expect(Buffer.from(diamondLayer.apply(rom, d, { seed, cleanRom: clean }).rom).equals(Buffer.from(r.rom))).toBe(true);
    }
  });

  it('DiamondSoul on with this mod off (parameters changed) leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const d: DiamondSettings = { enabled: true, mods: { doubleHeadhunter: { enabled: false, params: { appear: 'below50', copyHpPercent: 20 } } } };
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
    }
  }, 900_000);

  it('through generateCombined: _(ds), the spoiler line; only the allocation and the marker table change', async () => {
    for (const b of bases) {
      const r = await generateCombined(clean, { ...b.settings, diamond: dhOn() }, { fuse, qol }, { identity, diamondTest: false });
      expect(r.filename).toBe(b.filename.replace('.gba', '_(ds).gba'));
      const hp = readHeadhunter(b.rom).hp;
      expect(r.spoiler.split('\n')).toContain(`  ${dhSpoiler({ copyHpPercent: 100, appear: 'start', singleReward: true, maxHp: hp, update: HEADHUNTER.update })}`);
      expect(u16(readOpts(r.rom), DH_OPT.copyHp)).toBe(hp); // 100 %: her HP of this ROM
      for (const a of diff(b.rom, r.rom)) expect(inside(a, [...ALLOWED, MARKERS]), `${b.name} ${a.toString(16)}`).toBe(true);
    }
  }, 900_000);

  it('the pipeline turns an IPS patch on a gate site into DIAMOND_PRECHECK (only with the gate)', async () => {
    const s = plainPreset('fuse:Normal');
    s.fuse.seed = 1;
    // an "After" IPS patch that rewrites Create_BossOrb's second instruction pair (0x080D6EFA: two nops)
    const ips = new Uint8Array([...Buffer.from('PATCH'), 0x0d, 0x6e, 0xfa, 0x00, 0x04, 0xc0, 0x46, 0xc0, 0x46, ...Buffer.from('EOF')]);
    s.patches = { mode: 'ips', before: [], after: [{ name: 'orb.ips', bytes: ips }] };
    let err: unknown = null;
    try {
      await generateCombined(clean, { ...s, diamond: dhOn() }, { fuse, qol }, { identity, diamondTest: true });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CombinedPipelineError);
    expect((err as Any).code).toBe('DIAMOND_PRECHECK');
    const ok = await generateCombined(clean, { ...s, diamond: dhOn({ singleReward: false }) }, { fuse, qol }, { identity, diamondTest: true });
    expect(ok.filename).toMatch(/_\(ds\)/);
  }, 300_000);
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('Double Headhunter in the headless emulator (tools/emu)', () => {
  it('the copy comes once after her intro; the first death gives nothing, the last exactly one orb and one soul (both orders)', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-dh-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const r = diamondLayer.apply(clean, setDiamondModEnabled(dhOn(), 'gym', true), { seed: 424242, cleanRom: clean, test: true });
      const { findGymTargets } = await import('../src/engines/diamond/mods/gym');
      const romFile = path.join(dir, 'dh-test.gba');
      fs.writeFileSync(romFile, r.rom);
      fs.writeFileSync(path.join(dir, 'dh-test.json'), JSON.stringify({ name: 'dh-test', targets: findGymTargets(r.rom) }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/doubleHeadhunter-smoke.mjs')).href)) as Any;
      const rep = await smoke.runHeadhunterSmoke({ rom: romFile, out: path.join(dir, 'shots'), long: 1200 });
      expect(rep.error).toBeUndefined();
      const failed = Object.entries(rep.checks as Record<string, boolean>).filter(([, v]) => !v).map(([k]) => k);
      expect(failed).toEqual([]);
      expect(Object.keys(rep.checks).length).toBeGreaterThanOrEqual(25);
      expect(rep.copy.copy).toMatchObject({ hp: 700, intro: 4, varA: 1 });
      expect(rep['copyFirst.first']).toMatchObject({ orbs: 0, souls: 0 });
      expect(rep['copyFirst.last']).toMatchObject({ orbs: 1, souls: 1 });
      expect(rep.emulator.result).toBe('ok');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
