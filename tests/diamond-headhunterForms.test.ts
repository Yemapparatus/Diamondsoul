// DiamondSoul "Headhunter: all forms at once" (mod headhunterForms, link code 31, experimental; docs/DIAMONDSOUL-DESIGN.md
// 3.17):
//   * one layout for the ROM code (src-asm/diamond/headhunterForms/headhunter_forms.asm), the engine
//     (mods/headhunterForms.ts) and the emulator scripts (tools/emu/scripts/headhunterForms-smoke.mjs); the templates:
//     no frame hook, code and option block in its own slot, BLs at the end of her intro (0x08081FD8) and in her damage
//     handler (0x08083AE2) to the trampolines 0x08107538 / 0x08107540 (scratch r3), and Double Headhunter's gate sites
//     (Create_BossOrb 0x080D6EFA, SpawnSoulForBoss 0x080D730A, trampolines 0x081075A0 / 0x081075A8, scratch r4) with their
//     EXPECT (assembled from mnemonics), our own code;
//   * the registry: link code 31, off by default and in every preset, Double Headhunter off while it is on; an IPS
//     patch on its sites named by the compatibility check;
//   * the option block (each form's share of her HP in this ROM, the copies' spots) and the spoiler line;
//   * the engine on a synthetic ROM: the four sites and trampolines; refusal of a changed site (SITE_CHANGED), a
//     changed trampoline slot (TRAMPOLINE_CHANGED) and a changed Headhunter (MOD_PRECHECK); deterministic, nothing rolled;
//   * with AOS_ROM: the EXPECT bytes are the clean ROM's; real pipeline outputs (CopperSoul2026 + QoL in both orders,
//     CopperSoul2026 without QoL, Fuse DoorAllBosses): only the allocation changes, never a byte Fuse or the QoL changed;
//     DiamondSoul on with this mod off changes nothing; generateCombined names the file _(ds) and prints the spoiler line;
//   * with AOS_ROM and the headless emulator: the copies come at her intro's end and turn into forms 2 and 3 (and keep
//     fighting: the head helpers of the forms they skip are gone), each Headhunter dies after one bar, the first two
//     give nothing (no EXP), the last exactly one orb, one soul and her EXP (both kill orders;
//     tools/emu/scripts/headhunterForms-smoke.mjs); no sprite drawn from another graphics page's tiles while the three
//     fight (the page multiplexer; tools/emu/scripts/headhunterForms-gfx.mjs, short); the full matrix of ROMs is a
//     manual run.
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine } from '../src/engines/types';
import {
  COMBINED_PRESETS,
  DIAMOND_PRESETS,
  DS_MODS,
  activeDiamondMods,
  analyzeCompatibility,
  decodeDiamondLink,
  dsMod,
  encodeDiamondLink,
  generateCombined,
  identifyRom,
  normalizeDiamondSettings,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, DiamondError, diamondLayer, hexBytes, instantiateTemplate, makeResolver } from '../src/engines/diamond/index';
import {
  HF_FLAG,
  HF_FLICKER,
  HF_MUX,
  HF_OPT,
  HF_RAM,
  HF_SITES,
  HF_STATUS,
  HF_TUNING,
  HF_UIDS,
  HH_DEATH_NO_EXP,
  HH_FORM_SUBSTATES,
  HH_GFX,
  HH_HELPER,
  hfFormHp,
  hfOptionBlock,
  hfSpoiler,
  readHeadhunterForms,
} from '../src/engines/diamond/mods/headhunterForms';
import { HEADHUNTER, REWARD_UPDATES } from '../src/engines/diamond/mods/doubleHeadhunter';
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
const hfOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = setDiamondModEnabled(base, 'headhunterForms', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'headhunterForms', k, v as never);
  return d;
};
const T = () => DS_TEMPLATES.headhunterForms!;
const sym = (label: string) => DS + parseInt(T().symbols[label]!, 16);
const readOpts = (rom: Uint8Array) => rom.slice(sym('hhf_opts') - GBA, sym('hhf_opts') - GBA + HF_OPT.size);
/** Target of a Thumb BL (two halfwords) at `at`. */
function blTarget(b: Uint8Array, o: number, at: number): number {
  const h1 = u16(b, o);
  const h2 = u16(b, o + 2);
  return (at + 4 + ((((h1 & 0x7ff) << 21) >> 9) | ((h2 & 0x7ff) << 1))) >>> 0;
}
const r2 = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const SITES = ['hhfIntro', 'hhfBar', 'hhfPage', 'createBossOrb', 'spawnSoulForBoss'] as const;
const TRAMPS = ['hhfIntro', 'hhfBar', 'hhfPage', 'orb', 'soul'] as const;
const SITE_RANGES = [...SITES.map((s) => r2(DS_LAYOUT.sites[s]!)), ...TRAMPS.map((t) => r2(DS_LAYOUT.trampolines[t]!))];
const ALLOWED = [
  ...['header', 'credits', 'core', 'headhunterForms'].flatMap((m) => DS_LAYOUT.modules[m]!.rom.map(r2)),
  r2(DS_LAYOUT.sites.frameHook!),
  r2(DS_LAYOUT.sites.inputStamp!),
  ...SITE_RANGES,
];
const MARKERS_FROM = async () => {
  const c = await import('../src/core');
  return [GBA + c.MARKER_TABLE, GBA + c.MARKER_TABLE + c.MARKER_TABLE_LEN] as const; // MARKER_TABLE is a file offset
};
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}

/** A blank 8 MiB image with the core's and this module's EXPECT bytes, stand-ins in the trampoline slots (their
 *  checksums are not the clean ROM's: pass the image itself as the clean ROM) and Headhunter's enemy entry. */
function synthetic(hp = 700): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const e of [...Object.values(DS_TEMPLATES.core!.expect), ...Object.values(T().expect)]) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  for (const t of TRAMPS) rom.fill(0x65, DS_LAYOUT.trampolines[t]!.start - GBA, DS_LAYOUT.trampolines[t]!.endExclusive - GBA);
  const w32 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);
  const e = 0x080e9644 + HEADHUNTER.id * 0x24;
  w32(e, HEADHUNTER.create);
  w32(e + 4, HEADHUNTER.update);
  rom.set([hp & 255, hp >>> 8], e + 0x0c - GBA);
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('Headhunter: all forms at once: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/headhunterForms/headhunter_forms.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);

  it('headhunter_forms.asm constants = HF_OPT / HF_FLAG / HF_RAM / statuses; RAM inside layout.json', () => {
    const opt: Record<string, number> = {
      HFO_FLAGS: HF_OPT.flags, HFO_PCT: HF_OPT.pct, HFO_FORMHP: HF_OPT.formHp, HFO_MAXHP: HF_OPT.maxHp, HFO_Y: HF_OPT.y, HFO_UPDATE: HF_OPT.update,
      HFO_SPOTS: HF_OPT.spots, HFO_CLEAR: HF_OPT.clear, HFO_NSPOTS: HF_OPT.nSpots, HFO_HOLD: HF_OPT.hold, HFO_SIZE: HF_OPT.size, HFF_ON: HF_FLAG.on,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    const ram: Record<string, number> = {
      HFR_STATUS: HF_RAM.status, HFR_SNAP: HF_RAM.snap, HFR_FIGHTS: HF_RAM.fights, HFR_PLACED: HF_RAM.placed, HFR_COPY2: HF_RAM.copy2, HFR_COPY3: HF_RAM.copy3,
      HFR_BARS: HF_RAM.bars, HFR_NOEXP: HF_RAM.noExp, HFR_HELD: HF_RAM.held, HFR_PASSED: HF_RAM.passed, HFR_SIZE: HF_RAM.size,
    };
    for (const [k, v] of Object.entries(ram)) expect(eq[k], k).toBe(v);
    expect(HF_STATUS).toHaveLength(eq.HFST_VANILLA! + 1);
    expect([eq.HFST_NONE, eq.HFST_UP, eq.HFST_PART]).toEqual([0, 1, 2]);
    const block = DS_LAYOUT.modules.headhunterForms!.ram[0]!;
    expect(block.start).toBe(HF_RAM.base);
    expect(block.endExclusive - block.start).toBe(HF_RAM.size);
    expect([eq.HH_ID, eq.HH_BIT, eq.HH_SUB_TO2, eq.HH_SUB_TO3]).toEqual([HEADHUNTER.id, HEADHUNTER.flagBit, HH_FORM_SUBSTATES.toHag, HH_FORM_SUBSTATES.toLast]);
    expect([eq.HHF_REC2, eq.HHF_REC3]).toEqual([0x18, 0x0c]); // the records of uids 0x3E and 0x3D
    expect(HF_UIDS).toEqual({ form2: 0x3e, form3: 0x3d });
    // the unit multiplexer's block
    const mux: Record<string, number> = {
      HFM_FRAME: HF_MUX.frame, HFM_ON: HF_MUX.on, HFM_VSLOT: HF_MUX.vslot, HFM_TURN: HF_MUX.turn, HFM_OFF: HF_MUX.off, HFM_CONFLICTS: HF_MUX.conflicts,
      HFM_HIDDEN: HF_MUX.hidden, HFM_LOADS: HF_MUX.loads, HFM_WRAPS: HF_MUX.wraps, HFM_ACC: HF_MUX.acc, HFM_HOLDS: HF_MUX.holds, HFM_UNIT: HF_MUX.unit,
      HFM_REC: HF_MUX.rec, HFM_HELD: HF_MUX.held, HFM_GAME: HF_MUX.game, HFM_SIZE: HF_MUX.size,
    };
    for (const [k, v] of Object.entries(mux)) expect(eq[k], k).toBe(v);
    const block2 = DS_LAYOUT.modules.headhunterForms!.ram[1]!;
    expect(block2.start).toBe(HF_MUX.base);
    expect(block2.endExclusive - block2.start).toBe(HF_MUX.size);
    expect(DS_LAYOUT.modules.headhunterForms!.ram).toHaveLength(2);
    // the head helpers and the vanilla graphics functions
    expect([eq.HH_HELPER_PARENT, eq.HH_HELPER_TYPE]).toEqual([HH_HELPER.parent, HH_HELPER.type]);
    for (const [label, v] of [
      ['HH_HelperUpdate', HH_HELPER.update],
      ['HH_SpriteDraw', HH_GFX.spriteDraw],
      ['HH_QueuePage', HH_GFX.queuePage],
      ['HH_UnitTile', HH_GFX.unitTile],
      ['HH_QueueCopy', HH_GFX.queueCopy],
      ['HH_GfxEntry', HH_GFX.entry],
    ] as const) {
      expect(asm, label).toMatch(new RegExp(`\\.definelabel ${label},\\s+0x${v.toString(16).toUpperCase().padStart(8, '0')}`));
    }
  });

  it('the emulator scripts read the same RAM, ids, reward entities and graphics', async () => {
    const gfx = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/headhunterForms-gfx.mjs')).href)) as Any;
    const { base, ...fields } = HF_MUX;
    expect(gfx.HF_GFX.mux).toEqual({ base, ...fields });
    expect(gfx.HF_GFX.entry).toBe(HH_GFX.entry);
    expect(gfx.HF_GFX.drawSprite).toBe(HH_GFX.spriteDraw);
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/headhunterForms-smoke.mjs')).href)) as Any;
    expect(smoke.HF.ram).toBe(HF_RAM.base);
    expect(smoke.HF.uids).toEqual(HF_UIDS);
    expect(smoke.HF.update).toBe(HEADHUNTER.update);
    expect(smoke.HF.rewards).toEqual(REWARD_UPDATES);
    expect(smoke.HF.status).toEqual([...HF_STATUS]);
    const roms = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/headhunterForms-roms.mjs')).href)) as Any;
    expect(roms.parseBuild('vanilla:p50+weapon')).toMatchObject({ base: 'vanilla', name: 'hf-vanilla-p50+weapon', mods: { headhunterForms: { hpPercent: 50 }, weaponPerKill: {} } });
  });

  // frozen title (tests/inventory/full-tier.json): five BLs since the graphics fix (the page site hhfPage)
  it('the templates: no frame hook, the slot, four BLs to their trampolines, the trampolines to the module', () => {
    const t = T();
    const lm = DS_LAYOUT.modules.headhunterForms!;
    expect(t.frameHook ?? null).toBeNull();
    expect(lm.hook).toBeNull();
    expect(lm.sites).toEqual([...SITES]);
    expect(lm.trampolines).toEqual([...TRAMPS]);
    expect(Object.keys(t.templates).sort()).toEqual([
      'headhunterforms_code',
      'hhf_barcall',
      'hhf_bartramp',
      'hhf_introcall',
      'hhf_introtramp',
      'hhf_orbcall',
      'hhf_orbtramp',
      'hhf_pagecall',
      'hhf_pagetramp',
      'hhf_soulcall',
      'hhf_soultramp',
    ]);
    const slot = lm.rom[0]!;
    const code = t.templates.headhunterforms_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(parseInt(t.symbols.hhf_opts_end!, 16) - parseInt(t.symbols.hhf_opts!, 16)).toBe(HF_OPT.size);
    // RAM: its own two blocks and the spawn records of uids 0x3D and 0x3E only
    const ramHoles = [...code.hex.matchAll(/\{u32\(dsram\+0x([0-9A-Fa-f]+)\)\}/g)].map((m) => 0x0203f000 + parseInt(m[1]!, 16));
    expect(ramHoles.length).toBeGreaterThan(0);
    const own = (a: number) => (a >= HF_RAM.base && a < HF_RAM.base + HF_RAM.size) || (a >= HF_MUX.base && a < HF_MUX.base + HF_MUX.size);
    for (const a of ramHoles) expect(own(a) || a === 0x0203f2ac || a === 0x0203f2b8, a.toString(16)).toBe(true);
    expect(ramHoles).toContain(HF_MUX.base);
    expect([...new Set([...code.hex.matchAll(/\{bl\(ds:core\.(\w+)\)\}/g)].map((m) => m[1]))].sort()).toEqual(['ds_call_r1', 'ds_call_r3', 'ds_spawn']);
    // the multiplexer's draw callback is a module address (written into entity +0x04 at run time)
    expect(code.hex).toContain('{u32(ds:headhunterForms.hhf_draw|1)}');
    // the EXPECTs are the vanilla instructions, assembled from mnemonics
    expect(t.expect).toEqual({
      hhfintro: { site: '0x08081FD8', len: 4, hex: '01203876' }, // movs r0,#1; strb r0,[r7,#0x18]
      hhfbar: { site: '0x08083AE2', len: 4, hex: '18202056' }, // movs r0,#0x18; ldrsb r0,[r4,r0]
      hhfpage: { site: '0x0803EFE2', len: 4, hex: 'fbf71dfd' }, // bl 0x0803AA20
      createbossorb: { site: '0x080D6EFA', len: 4, hex: '57464e46' },
      spawnsoulforboss: { site: '0x080D730A', len: 4, hex: '81b01f1c' },
    });
    expect(DS_LAYOUT.sites.hhfIntro!.start).toBe(HF_SITES.intro);
    expect(DS_LAYOUT.sites.hhfBar!.start).toBe(HF_SITES.bar);
    expect(DS_LAYOUT.sites.hhfPage!.start).toBe(HF_SITES.page);
    expect(DS_LAYOUT.trampolines.hhfIntro).toMatchObject({ start: HF_SITES.introTramp, scratch: 'r3' });
    expect(DS_LAYOUT.trampolines.hhfBar).toMatchObject({ start: HF_SITES.barTramp, scratch: 'r3' });
    expect(DS_LAYOUT.trampolines.hhfPage).toMatchObject({ start: HF_SITES.pageTramp, scratch: 'r3' });
    expect(DS_LAYOUT.trampolines.orb).toMatchObject({ start: HF_SITES.orbTramp, scratch: 'r4' });
    expect(DS_LAYOUT.trampolines.soul).toMatchObject({ start: HF_SITES.soulTramp, scratch: 'r4' });
    const calls: [string, number, number][] = [
      ['hhf_introcall', HF_SITES.intro, HF_SITES.introTramp],
      ['hhf_barcall', HF_SITES.bar, HF_SITES.barTramp],
      ['hhf_pagecall', HF_SITES.page, HF_SITES.pageTramp],
      ['hhf_orbcall', HF_SITES.orb, HF_SITES.orbTramp],
      ['hhf_soulcall', HF_SITES.soul, HF_SITES.soulTramp],
    ];
    for (const [k, site, tramp] of calls) expect(blTarget(hexBytes(t.templates[k]!.hex), 0, site), k).toBe(tramp);
    const resolve = makeResolver({ headhunterForms: t.symbols }, { rom: DS, ram: 0x0203f000 });
    const target = (k: string, at: number) => u32(instantiateTemplate(t.templates[k]!.hex, at, resolve), 4);
    expect(t.templates.hhf_introtramp!.hex.slice(0, 8)).toBe('004b1847'); // ldr r3,[pc,#0]; bx r3
    expect(t.templates.hhf_bartramp!.hex.slice(0, 8)).toBe('004b1847');
    expect(t.templates.hhf_pagetramp!.hex.slice(0, 8)).toBe('004b1847');
    expect(t.templates.hhf_orbtramp!.hex.slice(0, 8)).toBe('004c2047'); // ldr r4,[pc,#0]; bx r4
    expect(target('hhf_introtramp', HF_SITES.introTramp)).toBe(sym('hhf_intro') | 1);
    expect(target('hhf_bartramp', HF_SITES.barTramp)).toBe(sym('hhf_bar') | 1);
    expect(target('hhf_pagetramp', HF_SITES.pageTramp)).toBe(sym('hhf_queue') | 1);
    expect(target('hhf_orbtramp', HF_SITES.orbTramp)).toBe(sym('hhf_orb_gate') | 1);
    expect(target('hhf_soultramp', HF_SITES.soulTramp)).toBe(sym('hhf_soul_gate') | 1);
    // the death path after EnemyCheckDrops the bar hook jumps to (Thumb)
    expect(asm).toContain(`HH_DeathNoExp,    0x${(HH_DEATH_NO_EXP | 1).toString(16).toUpperCase().padStart(8, '0')}`);
  });

  it('the gate sites are Double Headhunter\'s, shared only because the two mods are never on together', () => {
    expect(DS_LAYOUT.modules.doubleHeadhunter!.sites).toEqual(['createBossOrb', 'spawnSoulForBoss']);
    expect(dsMod('doubleHeadhunter')!.excludedBy).toEqual([{ by: 'headhunterForms', note: expect.stringContaining('all forms at once') }]);
    // the same vanilla bytes expected by both modules
    expect(T().expect.createbossorb).toEqual(DS_TEMPLATES.doubleHeadhunter!.expect.createbossorb);
    expect(T().expect.spawnsoulforboss).toEqual(DS_TEMPLATES.doubleHeadhunter!.expect.spawnsoulforboss);
  });
});

// ------------------------------------------------------------------------------------------------ registry
describe('Headhunter: all forms at once: registry and settings', () => {
  // frozen title (tests/inventory/full-tier.json): two parameters since the graphics fix (flicker)
  it('link code 31, its own switch with one parameter, off by default and in every preset', () => {
    const m = dsMod('headhunterForms')!;
    expect(m).toMatchObject({ code: 31, listItem: null, listText: null, title: 'Headhunter: all forms at once', group: 'bosses', experimental: true, modules: ['headhunterForms'], gymTargets: ['headhunter'], design: '3.17' });
    expect(DS_MODS.filter((d) => d.code === 31)).toHaveLength(1);
    expect(m.params.map((p) => p.id)).toEqual(['hpPercent', 'flicker']);
    expect(m.params[0]).toMatchObject({ kind: 'int', default: 100, min: 10, max: 100, step: 5 });
    expect(m.params[1]).toMatchObject({ kind: 'choice', default: 'everyFrame' });
    const flicker = m.params[1]!;
    expect(flicker.kind === 'choice' ? flicker.choices.map((c) => c.value) : []).toEqual(Object.keys(HF_FLICKER));
    expect(normalizeDiamondSettings({ enabled: true }).mods.headhunterForms).toEqual({ enabled: false, params: { hpPercent: 100, flicker: 'everyFrame' } });
    for (const p of DIAMOND_PRESETS) expect(activeDiamondMods(p.settings()), p.id).not.toContain('headhunterForms');
    for (const p of COMBINED_PRESETS) expect(activeDiamondMods(plainPreset(p.id).diamond), p.id).not.toContain('headhunterForms');
    expect(DS_MODS.findIndex((d) => d.id === 'headhunterForms')).toBe(DS_MODS.findIndex((d) => d.id === 'doubleHeadhunter') + 1);
  });

  it('Double Headhunter is off while it is on (settings, active mods, the engine)', () => {
    const both = setDiamondModEnabled(hfOn(), 'doubleHeadhunter', true);
    const n = normalizeDiamondSettings(both);
    expect(n.mods.headhunterForms.enabled).toBe(true);
    expect(n.mods.doubleHeadhunter.enabled).toBe(false);
    expect(activeDiamondMods(both)).toEqual(['headhunterForms']);
    const rom = synthetic();
    const r = diamondLayer.apply(rom, both, { seed: 1, cleanRom: rom });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'header', 'headhunterForms']);
    expect(r.spoiler.some((l) => l.includes('Double Headhunter'))).toBe(false);
    // the ruleset turns Double Headhunter on; switching this on there leaves Double Headhunter off
    const ruleset = plainPreset('DiamondSoul').diamond;
    expect(activeDiamondMods(ruleset)).toContain('doubleHeadhunter');
    const withForms = activeDiamondMods(setDiamondModEnabled(ruleset, 'headhunterForms', true));
    expect(withForms).toContain('headhunterForms');
    expect(withForms).not.toContain('doubleHeadhunter');
  });

  it('compatibility: an IPS patch on one of its sites or trampolines is named (diamond-ips-site); no other note of its own', () => {
    const s = { ...plainPreset('CopperSoul2026'), diamond: hfOn() } as CombinedSettings;
    const clean = analyzeCompatibility(s).map((w) => w.id);
    expect(clean.filter((id) => id.startsWith('diamond-') && id !== 'diamond-boss-shuffle')).toEqual([]);
    for (const [at, addr] of [[HF_SITES.bar, '0x08083AE2'], [HF_SITES.introTramp, '0x08107538'], [HF_SITES.page, '0x0803EFE2'], [HF_SITES.pageTramp, '0x08107530']] as const) {
      const o = at - GBA;
      const ips = new Uint8Array([...Buffer.from('PATCH'), (o >> 16) & 255, (o >> 8) & 255, o & 255, 0, 2, 0xc0, 0x46, ...Buffer.from('EOF')]);
      const w = analyzeCompatibility({ ...s, patches: { mode: 'ips', before: [], after: [{ name: 'x.ips', bytes: ips }] } }).find((x) => x.id === 'diamond-ips-site');
      expect(w?.message, addr).toContain(`Headhunter: all forms at once (${addr})`);
    }
  });

  it('a link carries it (dso) and reads back to the same settings', () => {
    for (const flicker of Object.keys(HF_FLICKER)) {
      const d = hfOn({ hpPercent: 60, flicker });
      const enc = encodeDiamondLink(d);
      expect(enc.dso).not.toBeNull();
      const back = decodeDiamondLink({ ds: '1', dso: enc.dso, dsdbg: enc.dsdbg });
      expect(back.warnings).toEqual([]);
      expect(normalizeDiamondSettings(back.settings).mods.headhunterForms).toEqual({ enabled: true, params: { hpPercent: 60, flicker } });
    }
  });
});

// ------------------------------------------------------------------------------------------------ option block, spoiler
describe('Headhunter: all forms at once: option block and spoiler', () => {
  // frozen title (tests/inventory/full-tier.json): the turns (flicker) too since the graphics fix
  it('each form\'s share of her HP in this ROM, the copies\' spots, y and clearance', () => {
    const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/headhunterForms/headhunter_forms.asm'), 'utf8');
    const b = hfOptionBlock({ hpPercent: 70, maxHp: 700, update: HEADHUNTER.update });
    expect(b[HF_OPT.flags]).toBe(HF_FLAG.on);
    expect(b[HF_OPT.pct]).toBe(70);
    expect(u16(b, HF_OPT.formHp)).toBe(490);
    expect(u16(b, HF_OPT.maxHp)).toBe(700);
    expect(u16(b, HF_OPT.y)).toBe(HF_TUNING.y);
    expect(u32(b, HF_OPT.update)).toBe(0x08081b11);
    expect([0, 1, 2, 3].map((i) => u16(b, HF_OPT.spots + 2 * i))).toEqual([368, 208, 144, 272]);
    expect([b[HF_OPT.clear], b[HF_OPT.nSpots], b[HF_OPT.hold]]).toEqual([64, 4, 1]);
    expect(hfOptionBlock({ hpPercent: 70, maxHp: 700, update: HEADHUNTER.update, flicker: 'everyOtherFrame' })[HF_OPT.hold]).toBe(2);
    expect(asm.match(/^\s*\.byte (\d+)\s*; \+0x16 hold/m)?.[1]).toBe('1'); // the asm's default = every frame
    expect(u16(hfOptionBlock({ hpPercent: 10, maxHp: 1113, update: HEADHUNTER.update }), HF_OPT.formHp)).toBe(111);
    expect(hfFormHp(5, 10)).toBe(1);
    expect(hfFormHp(700, 100)).toBe(700);
    expect(hfFormHp(700, 250)).toBe(700); // clamped to 100 %
    // any Soma position leaves at least two spots 64 px away, 64 px from each other too (no copy falls back to a spot on
    // top of him); the asm's default block is the same
    const sorted = [...HF_TUNING.spots].sort((p, q) => p - q);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(HF_TUNING.clear);
    for (let x = 80; x <= 440; x += 2) expect(HF_TUNING.spots.filter((s) => Math.abs(s - x) >= HF_TUNING.clear).length, String(x)).toBeGreaterThanOrEqual(2);
    expect(asm).toContain(`.halfword ${HF_TUNING.spots.join(', ')} `);
  });

  it('the spoiler line spells out the share and the rewards; nothing rolled', () => {
    expect(hfSpoiler({ hpPercent: 70, maxHp: 700, update: HEADHUNTER.update })).toBe(
      "Headhunter: all forms at once (experimental): right after her intro two more Headhunters appear and turn into her second and third form; all three fight at once with 70% of her HP (490 of 700) and one bar each (no form change); where the hag's and the lizard's graphics cannot be shown together they take turns every frame; EXP from the last one only; one orb and one soul, after all three are dead; nothing is rolled",
    );
    expect(hfSpoiler({ hpPercent: 70, maxHp: 700, update: HEADHUNTER.update, flicker: 'everyOtherFrame' })).toContain('take turns every second frame;');
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('Headhunter: all forms at once: the engine on a synthetic ROM', () => {
  // frozen title (tests/inventory/full-tier.json): five BLs since the graphics fix (the page site hhfPage)
  it('writes the core (no hook entry), its slot, the four BLs and trampolines, the header and the credits', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, hfOn(), { seed: 7, cleanRom: rom });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'header', 'headhunterForms']);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    for (let i = 0; i < 16; i++) expect(u32(r.rom, table + 4 * i), `hook ${i}`).toBe(0);
    for (const [site, tramp] of [
      [HF_SITES.intro, HF_SITES.introTramp],
      [HF_SITES.bar, HF_SITES.barTramp],
      [HF_SITES.page, HF_SITES.pageTramp],
      [HF_SITES.orb, HF_SITES.orbTramp],
      [HF_SITES.soul, HF_SITES.soulTramp],
    ] as const) {
      expect(blTarget(r.rom, site - GBA, site)).toBe(tramp);
    }
    expect(u32(r.rom, HF_SITES.introTramp + 4 - GBA)).toBe(sym('hhf_intro') | 1);
    expect(u32(r.rom, HF_SITES.barTramp + 4 - GBA)).toBe(sym('hhf_bar') | 1);
    expect(u32(r.rom, HF_SITES.pageTramp + 4 - GBA)).toBe(sym('hhf_queue') | 1);
    expect(u32(r.rom, HF_SITES.orbTramp + 4 - GBA)).toBe(sym('hhf_orb_gate') | 1);
    expect(u32(r.rom, HF_SITES.soulTramp + 4 - GBA)).toBe(sym('hhf_soul_gate') | 1);
    expect([...readOpts(r.rom)]).toEqual([...hfOptionBlock({ hpPercent: 100, maxHp: 700, update: HEADHUNTER.update })]);
    expect(r.spoiler).toContain(`  ${hfSpoiler({ hpPercent: 100, maxHp: 700, update: HEADHUNTER.update })}`);
    expect(r.warnings).toEqual([]);
    const half = diamondLayer.apply(synthetic(900), hfOn({ hpPercent: 50, flicker: 'everyOtherFrame' }), { seed: 7, cleanRom: synthetic(900) });
    expect(u16(readOpts(half.rom), HF_OPT.formHp)).toBe(450);
    expect(readOpts(half.rom)[HF_OPT.hold]).toBe(2);
  });

  it('refuses a changed site (SITE_CHANGED), a changed trampoline slot (TRAMPOLINE_CHANGED) and a changed Headhunter (MOD_PRECHECK)', () => {
    for (const s of SITES) {
      const rom = synthetic();
      rom[DS_LAYOUT.sites[s]!.start - GBA] ^= 0xff;
      let err: unknown = null;
      try {
        diamondLayer.apply(rom, hfOn(), { seed: 1, cleanRom: synthetic() }); // the trampolines as in the clean image
      } catch (e) {
        err = e;
      }
      expect(err, s).toBeInstanceOf(DiamondError);
      expect((err as DiamondError).code, s).toBe('SITE_CHANGED');
      expect((err as DiamondError).address, s).toBe(DS_LAYOUT.sites[s]!.start);
    }
    const clean = synthetic();
    const tramp = synthetic();
    tramp[HF_SITES.barTramp - GBA] ^= 0xff;
    expect(() => diamondLayer.apply(tramp, hfOn(), { seed: 1, cleanRom: clean })).toThrow(/trampoline slot 0x08107540/);
    // without the clean ROM the trampolines' checksums are checked: the stand-ins are not the game's text
    expect(() => diamondLayer.apply(clean, hfOn(), { seed: 1 })).toThrow(/trampoline slot/);
    const her = synthetic();
    her[0x080e9644 + HEADHUNTER.id * 0x24 + 4 - GBA] ^= 0x20;
    expect(() => diamondLayer.apply(her, hfOn(), { seed: 1, cleanRom: her })).toThrow(/Headhunter: all forms at once: Headhunter \(enemy 0x6A\)/);
  });

  it('is deterministic and independent of the seed (nothing rolled); with the mod off nothing is written', () => {
    const rom = synthetic();
    const a = diamondLayer.apply(rom, hfOn(), { seed: 1, cleanRom: rom });
    const b = diamondLayer.apply(rom, hfOn(), { seed: 12345, cleanRom: rom });
    expect(Buffer.from(a.rom).equals(Buffer.from(b.rom))).toBe(true);
    const off: DiamondSettings = { enabled: true, mods: { headhunterForms: { enabled: false, params: { hpPercent: 30 } } } };
    const n = diamondLayer.apply(rom, off, { seed: 1 });
    expect(n.writes).toEqual([]);
    expect(n.rom === rom).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Headhunter: all forms at once on the real ROM (AOS_ROM)', () => {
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

  it('the EXPECT bytes and the trampolines\' checksums are the clean ROM\'s; neither Fuse nor the QoL writes the sites or trampolines', () => {
    for (const e of Object.values(T().expect)) expect([...clean.slice(parseInt(e.site, 16) - GBA, parseInt(e.site, 16) - GBA + e.len)]).toEqual([...hexBytes(e.hex)]);
    for (const t of TRAMPS) {
      const tr = DS_LAYOUT.trampolines[t]!;
      expect(zlib.crc32(clean.subarray(tr.start - GBA, tr.endExclusive - GBA)) >>> 0, t).toBe(tr.vanillaCrc32);
    }
    expect(readHeadhunterForms(clean)).toEqual({ hp: 700, update: HEADHUNTER.update });
    for (const b of bases) {
      for (const [s, e] of SITE_RANGES) expect(Buffer.from(b.rom.slice(s - GBA, e - GBA)).equals(Buffer.from(clean.slice(s - GBA, e - GBA))), b.name).toBe(true);
      expect(readHeadhunterForms(b.rom).update).toBe(HEADHUNTER.update);
    }
  });

  it('clean ROM and every pipeline output: only the allocation changes and never a byte Fuse or the QoL changed; deterministic', () => {
    for (const [name, rom, seed] of [['clean', clean, 3] as const, ...bases.map((b) => [b.name, b.rom, b.settings.fuse.seed] as const)]) {
      const d = hfOn({ hpPercent: 60 });
      const r = diamondLayer.apply(rom, d, { seed, cleanRom: clean });
      for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), `${name} ${a.toString(16)}`).toBe(true);
      for (const w of r.writes) for (let a = w.start; a < w.endExclusive; a++) expect(rom[a - GBA], `${name} ${w.owner} ${a.toString(16)}`).toBe(clean[a - GBA]);
      const hp = readHeadhunterForms(rom).hp;
      expect(u16(readOpts(r.rom), HF_OPT.formHp)).toBe(hfFormHp(hp, 60));
      expect(r.spoiler).toContain(`  ${hfSpoiler({ hpPercent: 60, maxHp: hp, update: HEADHUNTER.update })}`);
      expect(blTarget(r.rom, HF_SITES.bar - GBA, HF_SITES.bar)).toBe(HF_SITES.barTramp);
      expect(Buffer.from(diamondLayer.apply(rom, d, { seed, cleanRom: clean }).rom).equals(Buffer.from(r.rom))).toBe(true);
    }
  });

  it('DiamondSoul on with this mod off (parameter changed) leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const d: DiamondSettings = { enabled: true, mods: { headhunterForms: { enabled: false, params: { hpPercent: 20 } } } };
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
    }
  }, 900_000);

  it('through generateCombined: _(ds), the spoiler line; only the allocation and the marker table change', async () => {
    const markers = await MARKERS_FROM();
    for (const b of bases) {
      const r = await generateCombined(clean, { ...b.settings, diamond: hfOn() }, { fuse, qol }, { identity, diamondTest: false });
      expect(r.filename).toBe(b.filename.replace('.gba', '_(ds).gba'));
      const hp = readHeadhunterForms(b.rom).hp;
      expect(r.spoiler.split('\n')).toContain(`  ${hfSpoiler({ hpPercent: 100, maxHp: hp, update: HEADHUNTER.update })}`);
      expect(u16(readOpts(r.rom), HF_OPT.formHp)).toBe(hp); // 100 %: her HP of this ROM
      for (const a of diff(b.rom, r.rom)) expect(inside(a, [...ALLOWED, markers]), `${b.name} ${a.toString(16)}`).toBe(true);
    }
  }, 900_000);
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('Headhunter: all forms at once in the headless emulator (tools/emu)', () => {
  it('the copies come at her intro\'s end in forms 2 and 3; one bar each; the first two give nothing, the last one orb, one soul and her EXP', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-hf-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const r = diamondLayer.apply(clean, setDiamondModEnabled(hfOn(), 'gym', true), { seed: 424242, cleanRom: clean, test: true });
      const { findGymTargets } = await import('../src/engines/diamond/mods/gym');
      const romFile = path.join(dir, 'hf-test.gba');
      fs.writeFileSync(romFile, r.rom);
      fs.writeFileSync(path.join(dir, 'hf-test.json'), JSON.stringify({ name: 'hf-test', targets: findGymTargets(r.rom), mods: { headhunterForms: {} } }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/headhunterForms-smoke.mjs')).href)) as Any;
      const rep = await smoke.runFormsSmoke({ rom: romFile, out: path.join(dir, 'shots'), long: 600 });
      expect(rep.error).toBeUndefined();
      const failed = Object.entries(rep.checks as Record<string, boolean>).filter(([, v]) => !v).map(([k]) => k);
      expect(failed).toEqual([]);
      expect(Object.keys(rep.checks).length).toBeGreaterThanOrEqual(48);
      expect(rep.copies.ram).toMatchObject({ status: 1, placed: 2 });
      expect(rep.forms.form2).toMatchObject({ form: 2, hp: 700, intro: 4, varA: 1 });
      expect(rep.forms.form3).toMatchObject({ form: 3, hp: 700, intro: 4, varA: 1 });
      expect(rep['o1.1']).toMatchObject({ orbs: 0, souls: 0, xpAtDeath: 0, refilled: false });
      expect(rep['o1.3']).toMatchObject({ orbs: 1, souls: 1, refilled: false });
      expect(rep.emulator.result).toBe('ok');
      // the graphics: no sprite drawn from another page's tiles with the unit multiplexer, garbled ones without it; the
      // multiplexer copies units and the game's own whole-page loads of her slot wait meanwhile
      const gfx = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/headhunterForms-gfx.mjs')).href)) as Any;
      const g = await gfx.runFormsGfx({ rom: romFile, out: path.join(dir, 'gfx'), frames: 480, noShots: true });
      expect(g.error).toBeUndefined();
      expect(Object.entries(g.checks as Record<string, boolean>).filter(([, v]) => !v).map(([k]) => k)).toEqual([]);
      expect(g.scenarios.idle.on.bodyGarbledFrames).toBe(0);
      expect(g.scenarios.idle.off.bodyGarbledFrames).toBeGreaterThan(0);
      expect(g.scenarios.idle.on.mux).toMatchObject({ on: 1, game: 0 });
      expect(g.scenarios.idle.on.mux.loads).toBeGreaterThan(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
