// DiamondSoul "Double Balore (second round)" (mod doubleBalore): RETIRED on 2026-10-20 after the user's play-test (its
// test build is replaced by Double Balore (stacked), tests/diamond-doubleBaloreTogether.test.ts). Its registry entry,
// code and module stay (old links decode; the link code 17 is never reused), but it is never on, in no preset and has no
// card row, so the engine never writes it (docs/DIAMONDSOUL.md "Double Balore (second round) - retired"). Here:
//   * one layout for its ROM code (src-asm/diamond/doubleBalore/double_balore.asm), the engine side
//     (mods/doubleBalore.ts) and its emulator script, still consistent: frame hook 9, code and option block in its own
//     slot, no vanilla site, RAM only its own block and its spawn record (uid 0x3C), our own code;
//   * the retirement: never on (normalization, updaters, active list), no preset, item 11 delivered by the stacked
//     switch; the option block and spoiler functions; the engine writes nothing for settings that still switch it on;
//   * with AOS_ROM: his enemy entry, code literals and spot on the clean ROM and pipeline outputs (shared with the stacked
//     switch); DiamondSoul with only this switch on (old settings) changes no byte.
// Nothing derived from the ROM is written into the project.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine } from '../src/engines/types';
import {
  DIAMOND_PRESETS,
  DS_LIST_ITEMS,
  activeDiamondMods,
  applyDiamondPreset,
  dsMod,
  generateCombined,
  identifyRom,
  normalizeDiamondSettings,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, diamondLayer, hexBytes } from '../src/engines/diamond/index';
import {
  BALORE,
  DB_EVENTS,
  DB_FLAG,
  DB_OPT,
  DB_RAM,
  DB_RETIRE,
  DB_SPAWN_RECORD,
  DB_SPAWN_UID,
  DB_STATES,
  DB_STATUS,
  DB_TUNING,
  ENEMY_RECORD,
  ENEMY_TABLE,
  REWARD_UPDATES,
  dbOptionBlock,
  dbRound2Hp,
  dbSpoiler,
  findBaloreSpot,
  readBalore,
} from '../src/engines/diamond/mods/doubleBalore';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const DS = 0x087b0000;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const dbOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = setDiamondModEnabled(base, 'doubleBalore', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'doubleBalore', k, v as never);
  return d;
};
const T = () => DS_TEMPLATES.doubleBalore!;
/** A blank 8 MiB image with the core's EXPECT bytes, Balore's enemy entry and the code literals the module checks. */
function synthetic(hp = 4000): Uint8Array {
  const rom = new Uint8Array(0x800000);
  // the core's EXPECT bytes, and the arena effects' text label's (its string-table entries; written with the room-effect module)
  for (const m of ['core', 'roomEffectsLabel']) for (const e of Object.values(DS_TEMPLATES[m]!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  const w32 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);
  const e = ENEMY_TABLE + BALORE.id * ENEMY_RECORD;
  w32(e, BALORE.create);
  w32(e + 4, BALORE.update);
  rom.set([hp & 255, hp >>> 8], e + 0x0c - GBA);
  w32(BALORE.literals.cutscene, BALORE.cutscene);
  w32(BALORE.literals.hand, BALORE.hand);
  w32(BALORE.literals.arm, BALORE.arm);
  w32(BALORE.literals.body, BALORE.update);
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('Double Balore: one layout for the ROM code, the engine and the emulator script', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/doubleBalore/double_balore.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);
  const labels: Record<string, number> = {};
  for (const m of asm.matchAll(/^\.definelabel\s+(\w+),\s*(0x[0-9A-Fa-f]+)/gm)) labels[m[1]!] = Number(m[2]);

  it('double_balore.asm constants = DB_OPT / DB_FLAG / DB_RAM / states / status / events; RAM inside layout.json', () => {
    const opt: Record<string, number> = {
      DBO_FLAGS: DB_OPT.flags, DBO_PCT: DB_OPT.pct, DBO_X: DB_OPT.x, DBO_Y: DB_OPT.y, DBO_HP: DB_OPT.hp, DBO_MAXHP: DB_OPT.maxHp,
      DBO_TRIGGER: DB_OPT.trigger, DBO_REWARD: DB_OPT.reward, DBO_TRIES: DB_OPT.tries, DBO_BODYROW: DB_OPT.bodyRow, DBO_HANDROW: DB_OPT.handRow,
      DBO_MINFREE: DB_OPT.minFree, DBO_UPDATE: DB_OPT.update, DBO_SIZE: DB_OPT.size, DBF_ON: DB_FLAG.on,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    const ram: Record<string, number> = {
      DBR_STATE: DB_RAM.state, DBR_STATUS: DB_RAM.status, DBR_TRIES: DB_RAM.tries, DBR_FIGHTS: DB_RAM.fights, DBR_ROUND1: DB_RAM.round1,
      DBR_ROUND2: DB_RAM.round2, DBR_PALBODY: DB_RAM.palBody, DBR_PALHAND0: DB_RAM.palHand0, DBR_PALHAND1: DB_RAM.palHand1,
      DBR_EVENTS: DB_RAM.events, DBR_SIZE: DB_RAM.size,
    };
    for (const [k, v] of Object.entries(ram)) expect(eq[k], k).toBe(v);
    DB_STATES.forEach((s, i) => expect(eq[`DBS_${s.toUpperCase()}`], s).toBe(i));
    expect(DB_STATUS).toHaveLength(eq.DBST_LOST! + 1);
    for (const [k, v] of Object.entries(DB_EVENTS)) expect(eq[`DBE_${k.toUpperCase()}`], k).toBe(v);
    const block = DS_LAYOUT.modules.doubleBalore!.ram[0]!;
    expect(block.start).toBe(DB_RAM.base);
    expect(block.endExclusive - block.start).toBe(DB_RAM.size);
    expect(eq.DB_REC).toBe(0x00);
    expect(DB_SPAWN_RECORD).toBe(DS_LAYOUT.modules.core!.ram.find((r) => r.what.startsWith('spawn records'))!.start + eq.DB_REC!);
    expect(eq.DB_UID).toBe(DB_SPAWN_UID);
    expect(DB_SPAWN_UID).toBe(0x3c);
    const layoutJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/layout.json'), 'utf8'));
    expect(layoutJson.spawnUids['0x3C']).toMatch(/doubleBalore/);
    expect(eq.DB_ID).toBe(BALORE.id);
    expect(eq.DB_DYING).toBe(BALORE.dying);
    expect([eq.DB_HAND_RETIRE, eq.DB_ARM_RETIRE]).toEqual([DB_RETIRE.hand, DB_RETIRE.arm]);
    expect(labels).toMatchObject({ DB_Cutscene: BALORE.cutscene, DB_HandUpdate: BALORE.hand, DB_ArmUpdate: BALORE.arm, DB_PalRows: 0x020003f0, DB_ModeByte: 0x0200008e });
    // the option block's defaults in the source are the engine's tuning
    const t = T();
    const code = hexBytes(t.templates.doublebalore_code!.hex.replace(/\{[^}]*\}/g, '00000000'));
    const at = parseInt(t.symbols.db_opts!, 16) - parseInt(t.templates.doublebalore_code!.site.slice(3), 16);
    expect([code[at + DB_OPT.trigger], code[at + DB_OPT.reward], code[at + DB_OPT.tries], code[at + DB_OPT.bodyRow], code[at + DB_OPT.handRow], code[at + DB_OPT.minFree]]).toEqual([
      DB_TUNING.trigger, DB_TUNING.reward, DB_TUNING.tries, DB_TUNING.bodyRow, DB_TUNING.handRow, DB_TUNING.minFree,
    ]);
  });

  it('the emulator script reads the same RAM, ids, uid, states and reward entities', async () => {
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/doubleBalore-smoke.mjs')).href)) as Any;
    expect(smoke.DB.ram).toBe(DB_RAM.base);
    expect(smoke.DB.uid).toBe(DB_SPAWN_UID);
    expect(smoke.DB.record).toBe(DB_SPAWN_RECORD);
    expect([smoke.DB.id, smoke.DB.update, smoke.DB.hand, smoke.DB.arm, smoke.DB.cutscene, smoke.DB.flagBit, smoke.DB.dying]).toEqual([
      BALORE.id, BALORE.update, BALORE.hand, BALORE.arm, BALORE.cutscene, BALORE.flagBit, BALORE.dying,
    ]);
    expect([smoke.DB.trigger, smoke.DB.reward]).toEqual([DB_TUNING.trigger, DB_TUNING.reward]);
    expect(smoke.DB.rewards).toEqual(REWARD_UPDATES);
    expect(smoke.DB.states).toEqual([...DB_STATES]);
    expect(smoke.DB.status).toEqual([...DB_STATUS]);
    expect(smoke.DB.events).toEqual({ ...DB_EVENTS });
    const roms = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/doubleBalore-roms.mjs')).href)) as Any;
    expect(roms.parseBuild('vanilla:p100+windy')).toMatchObject({ base: 'vanilla', name: 'db-vanilla-p100+windy', mods: { doubleBalore: { hpPercent: 100 }, balore: { roomEffect: 'windy' } } });
    expect(roms.parseBuild('CopperSoul2026:qolfirst:777')).toMatchObject({ base: 'CopperSoul2026', seed: 777, order: 'qol-then-fuse', mods: { doubleBalore: {} } });
  });

  it('the template: frame hook 9, its own slot, no vanilla site, RAM only its block and its spawn record, calls only ds_spawn / ds_call_r1', () => {
    const t = T();
    expect(t.frameHook).toEqual({ index: DS_LAYOUT.modules.doubleBalore!.hook, label: 'db_frame' });
    expect(DS_LAYOUT.modules.doubleBalore!.hook).toBe(9);
    expect(DS_LAYOUT.modules.doubleBalore!.sites).toEqual([]);
    expect(DS_LAYOUT.modules.doubleBalore!.trampolines).toEqual([]);
    expect(Object.keys(t.templates)).toEqual(['doublebalore_code']);
    expect(t.expect).toEqual({});
    const slot = DS_LAYOUT.modules.doubleBalore!.rom[0]!;
    expect(slot.start).toBe(0x087b6800);
    const code = t.templates.doublebalore_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(parseInt(t.symbols.db_opts_end!, 16) - parseInt(t.symbols.db_opts!, 16)).toBe(DB_OPT.size);
    const rams = [...code.hex.matchAll(/\{u32\(dsram\+0x([0-9A-Fa-f]+)\)\}/g)].map((m) => 0x0203f000 + parseInt(m[1]!, 16));
    expect(rams.length).toBeGreaterThan(0);
    for (const a of rams) expect((a >= DB_RAM.base && a < DB_RAM.base + DB_RAM.size) || a === DB_SPAWN_RECORD, a.toString(16)).toBe(true);
    expect([...code.hex.matchAll(/\{bl\(ds:core\.(\w+)\)\}/g)].map((m) => m[1]).sort()).toEqual(['ds_call_r1', 'ds_spawn']);
  });
});

// ------------------------------------------------------------------------------------------------ registry, presets
describe('Double Balore (second round): retired (2026-10-20)', () => {
  it('its registry entry stays (link code 17, its parameter) but it is retired: never on, in no preset, no card row', () => {
    const def = dsMod('doubleBalore')!;
    expect(def).toMatchObject({ code: 17, listItem: null, listText: null, group: 'bosses', experimental: true, modules: ['doubleBalore'], gymTargets: ['balore'], design: '3.12' });
    expect(def.title).toBe('Double Balore (second round)');
    expect(def.retired).toMatch(/retired on 2026-10-20.*replaced by Double Balore \(stacked\).*it is off, and the rest of the link applies/);
    expect(def.params.map((p) => p.id)).toEqual(['hpPercent']);
    expect(def.params[0]).toMatchObject({ kind: 'int', default: 100, min: 10, max: 100, step: 5, unit: '%' });
    // the "double" half of item 11 is the stacked switch now (and its arena half, the Balore challenge, is retired since 2026-10-22)
    expect(DS_LIST_ITEMS.find((x) => x.item === 11)!.mods).toEqual(['doubleBaloreTogether']);
    // never on: normalization, the updaters and the active list keep it off with its defaults
    const on = setDiamondParam(dbOn(), 'doubleBalore', 'hpPercent', 50);
    expect(normalizeDiamondSettings(on).mods.doubleBalore).toEqual({ enabled: false, params: { hpPercent: 100 } });
    expect(activeDiamondMods(on)).toEqual([]);
    expect(activeDiamondMods({ enabled: true, mods: { doubleBalore: { enabled: true, params: { hpPercent: 60 } } } } as DiamondSettings)).toEqual([]);
    // no preset has it; its test preset is gone (replaced by "Test: Double Balore (stacked)")
    for (const p of DIAMOND_PRESETS) expect(activeDiamondMods(p.settings()), p.id).not.toContain('doubleBalore');
    expect(DIAMOND_PRESETS.map((p) => p.id)).not.toContain('test-double-balore');
    expect(DIAMOND_PRESETS.map((p) => p.id)).toContain('test-double-balore-stacked');
    expect(activeDiamondMods(applyDiamondPreset('test-all'))).not.toContain('doubleBalore');
    // the Balore challenge's old locked switch points to the stacked one and stays off
    const dbl = dsMod('balore')!.params.find((p) => p.id === 'double')!;
    expect(dbl.locked).toMatch(/Double Balore \(stacked\)/);
  });
});

// ------------------------------------------------------------------------------------------------ option block, spoiler
describe('Double Balore (second round): option block and spoiler (the code stays; the engine never applies it)', () => {
  it('round 2\'s share of his HP in this ROM, his spot, the fixed tuning, his update', () => {
    const b = dbOptionBlock({ hpPercent: 50, maxHp: 4000, update: BALORE.update, x: 256, y: 128 });
    expect(b[DB_OPT.flags]).toBe(DB_FLAG.on);
    expect(b[DB_OPT.pct]).toBe(50);
    expect([s16(b, DB_OPT.x), s16(b, DB_OPT.y)]).toEqual([256, 128]);
    expect(u16(b, DB_OPT.hp)).toBe(2000);
    expect(u16(b, DB_OPT.maxHp)).toBe(4000);
    expect([b[DB_OPT.trigger], b[DB_OPT.reward], b[DB_OPT.tries], b[DB_OPT.bodyRow], b[DB_OPT.handRow], b[DB_OPT.minFree]]).toEqual([5, 6, 30, 7, 15, 8]);
    expect(u32(b, DB_OPT.update)).toBe(0x080b5dc1);
    const c = dbOptionBlock({ hpPercent: 100, maxHp: 7999, update: BALORE.update, x: 300, y: 96 });
    expect([u16(c, DB_OPT.hp), c[DB_OPT.pct], s16(c, DB_OPT.x), s16(c, DB_OPT.y)]).toEqual([7999, 100, 300, 96]);
    expect(dbRound2Hp(4000, 10)).toBe(400);
    expect(dbRound2Hp(5, 10)).toBe(1);
    expect(dbRound2Hp(3001, 75)).toBe(2250);
  });

  it('the spoiler line spells out the share, his second phase and the rewards; nothing rolled', () => {
    expect(dbSpoiler({ hpPercent: 50, maxHp: 4000 })).toBe(
      'Double Balore (second round, experimental): when Balore falls, a second Balore takes his place after the first has faded out (no cutscene: his hands fly in, he descends) with 50% of his HP (2000 of 4000); his second phase (eye beams, flares, floor flames) starts at 1999 HP or less, as in the first round; one orb and one soul, after the second; nothing is rolled',
    );
    expect(dbSpoiler({ hpPercent: 40, maxHp: 4000 })).toContain('with 40% of his HP (1600 of 4000); he starts in his second phase (eye beams, flares, floor flames: 1999 HP or less)');
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('Double Balore (second round): the engine never applies it', () => {
  it('settings that still switch it on write nothing, with no warning about it (it is simply off)', () => {
    const rom = synthetic();
    for (const d of [dbOn(), dbOn({ hpPercent: 75 }), { enabled: true, mods: { doubleBalore: { enabled: true, params: { hpPercent: 20 } } } } as DiamondSettings]) {
      const r = diamondLayer.apply(rom, d, { seed: 1, cleanRom: rom });
      expect(r.writes).toEqual([]);
      expect(r.rom).toBe(rom);
    }
    // with another mod: only that one is written (hook 9 stays empty)
    const both = diamondLayer.apply(rom, setDiamondModEnabled(dbOn(), 'balore', true), { seed: 1, cleanRom: rom });
    expect(both.writes.some((w) => w.owner === 'doubleBalore')).toBe(false);
    if (both.writes.length) {
      const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
      expect(u32(both.rom, table + 4 * 9)).toBe(0);
    }
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Double Balore (second round) on the real ROM (AOS_ROM)', () => {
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
      ['Fuse Area (boss shuffle + area randomizer), seed 4242', 'fuse:Area', 4242, {}],
    ];
    for (const [name, preset, seed, extra] of variants) {
      const s = { ...plainPreset(preset), ...extra } as CombinedSettings;
      s.fuse.seed = seed;
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, settings: s, rom: r.rom, filename: r.filename });
    }
  }, 900_000);

  it('his enemy entry, code literals and spot (shared with Double Balore (stacked)) on the clean ROM and on pipeline outputs', () => {
    expect(readBalore(clean)).toEqual({ hp: 4000, update: BALORE.update });
    expect(findBaloreSpot(clean)).toEqual({ x: 256, y: 128, room: '8:1' });
    // the phase-2 threshold the spoilers name (FUN_080B577C: ldr r0,=0x7CF; cmp; bgt)
    expect(u32(clean, 0x080b5818 - GBA)).toBe(BALORE.phase2Hp);
    expect(u16(clean, 0x080b5c0e - GBA)).toBe(0x2306); // movs r3,#6 before SpawnSoulForBoss: his bit
    for (const b of bases) {
      expect(readBalore(b.rom).update, b.name).toBe(BALORE.update);
      expect(findBaloreSpot(b.rom), b.name).toEqual({ x: 256, y: 128, room: '8:1' });
    }
  });

  it('DiamondSoul on with only the retired switch on (old settings) leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const r = await generateCombined(clean, { ...b.settings, diamond: dbOn({ hpPercent: 60 }) }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
      expect(r.spoiler).not.toMatch(/second round/);
    }
  }, 900_000);
});
