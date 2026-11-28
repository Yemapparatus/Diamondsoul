// DiamondSoul "New armor at every boss kill" (mod armorPerKill, 2026-10-24; docs/DIAMONDSOUL.md, design 3.5): the
// weapon module's second consumer.
//   * the registry entry (code 27, right after the weapon, its own switch, the decided parameters and defaults), the
//     module's second option block / RAM block / kind table as weapon_kill.asm, the engine and the emulator scripts
//     have them;
//   * the pool rules (Fuse's starting-armor tier, Vanilla or unknown -> Low, the ROM's starting armor, the QoL armor
//     bans, the five Top armors always) and the tables from the mod's own streams, on a synthetic ROM;
//   * stream independence: switching the armor on never changes a weapon table or a byte of wk_opts (and the other way
//     round), and with the armor on the weapon-only ROM changes only in ak_opts and the header;
//   * the QoL gear-reset literal has exactly one owner in every switch combination;
//   * the weapon's new default (by boss), the links (the armor's record, the codec round trip), the DiamondSoul
//     preset turning the armor on, the card's intro sentence following the test statuses, the compatibility notes;
//   * with AOS_ROM: the clean ROM and the real pipeline (CopperSoul2026 + QoL in both orders, IronSoul): only the
//     module's option block, the header and the markers differ from the weapon-only ROM; every armor keeps the clean
//     ROM's stats (Fuse writes only prices);
//   * with AOS_ROM and the headless emulator: the weapon and the armor at their defaults, real kills: both items, the
//     weapon's name first, the QoL reset to both mirrored items, resync, fakeKill (tools/emu/scripts/weaponPerKill-*.mjs).
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolSettings } from '../src/engines/types';
import {
  DIAMOND_PRESETS,
  DIAMOND_RULESET_PRESET_ID,
  DS_MODS,
  activeDiamondMods,
  analyzeCompatibility,
  applyDiamondPreset,
  applyQolPreset,
  diamondLinkBytes,
  dsMod,
  dsModStatus,
  encodeShareQuery,
  generateCombined,
  identifyRom,
  normalizeDiamondSettings,
  parseShareUrl,
  setDiamondModEnabled,
  setDiamondParam,
  type DsModDef,
} from '../src/core';
import { DS_LAYOUT, DS_MOD_IMPLS, DS_TEMPLATES, DiamondError, createDiamondLayer, diamondLayer, dsRng, hexBytes } from '../src/engines/diamond/index';
import * as wk from '../src/engines/diamond/mods/weaponPerKill';
import {
  AK_MIRROR,
  AK_RAM,
  ARMOR_COUNT,
  ARMOR_ESCALATE,
  ARMOR_RECORD_SIZE,
  ARMOR_TABLE,
  EQUIPPED_ARMOR,
  FUSE_ARMOR_TIERS,
  START_ARMOR_IMM,
  TOP_ARMORS,
  armorFilter,
  armorPerKill,
  armorScheduleTier,
  readArmors,
  rollArmor,
  starterArmorTier,
  startingArmor,
} from '../src/engines/diamond/mods/armorPerKill';
import { DiamondCard, offeredDiamondMods, testStatusSentence } from '../src/app/components/DiamondCard';
import { findGymTargets } from '../src/engines/diamond/mods/gym';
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
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));
const sym = (label: string) => DS + parseInt(DS_TEMPLATES.weaponPerKill!.symbols[label]!, 16);
const WK_OPTS = () => sym('wk_opts');
/** ak_opts: right after wk_opts (the assembler names the address wk_opts_end too). */
const AK_OPTS = () => sym('ak_opts');
const opts = (rom: Uint8Array, at: number) => rom.slice(at - GBA, at - GBA + wk.WK_OPT.size);
const QOL_POOL = DS_LAYOUT.owned.qolCodePool!;

const on = (base: DiamondSettings, id: 'weaponPerKill' | 'armorPerKill', params: Record<string, unknown> = {}): DiamondSettings => {
  let d = setDiamondModEnabled(base, id, true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, id, k, v as never);
  return d;
};
const akOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }) => on(base, 'armorPerKill', params);
const wkOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }) => on(base, 'weaponPerKill', params);

/** The QoL gear-reset routine's head and its literal (the bytes the pattern needs). */
function plantGearReset(rom: Uint8Array, at: number): number {
  rom.set([0x04, 0xb5, 0x02, 0x20, 0x06, 0x4c, 0x21, 0x78], at - GBA);
  rom.set([0x76, 0x45, 0x01, 0x08], at + 0x20 - GBA);
  return at + 0x20;
}

/**
 * An 8 MiB ROM with the core's vanilla sites, named weapons (W<w>, ATK 10 + w) and body armors (A<a>, DEF 5 + a,
 * item ids 0x5B + a, string ids 182 + a), the Init_Player starters (`movs r1,#imm`) and optionally the QoL routine.
 */
function syntheticRom(o: { weapon?: number; armor?: number; armorOp?: number; gearReset?: number[] } = {}): Uint8Array {
  const rom = new Uint8Array(0x800000);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.framehook!.hex), 0x043104);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.inputstamp!.hex), 0x0009a0);
  const strings = 0x08600000;
  const name = (sid: number, text: string, at: number) => {
    rom.set([at & 255, (at >>> 8) & 255, (at >>> 16) & 255, at >>> 24], wk.EN_STRING_TABLE + sid * 4 - GBA);
    rom.set([1, 0, ...Buffer.from(text, 'latin1'), 6, 10], at - GBA);
  };
  const item = (id: number, sid: number) => {
    rom[wk.ITEM_STRING_TABLE + id * 2 - GBA] = sid & 255;
    rom[wk.ITEM_STRING_TABLE + id * 2 + 1 - GBA] = sid >> 8;
  };
  for (let w = 0; w < wk.WEAPON_COUNT; w++) {
    const rec = wk.WEAPON_TABLE + w * wk.WEAPON_RECORD_SIZE - GBA;
    rom[rec] = 0x20 + w;
    rom[rec + 0x0a] = 10 + w;
    item(0x20 + w, 123 + w);
    name(123 + w, `W${w}`, strings + w * 16);
  }
  for (let a = 0; a < 45; a++) {
    const rec = ARMOR_TABLE + a * ARMOR_RECORD_SIZE - GBA;
    rom[rec] = 0x5b + a;
    rom[rec + 8] = a < ARMOR_COUNT ? 0 : 1;
    rom[rec + 0x0b] = 5 + a;
    item(0x5b + a, 182 + a);
    name(182 + a, `A${a}`, strings + 0x1000 + a * 16);
  }
  rom[wk.START_WEAPON_IMM - GBA] = o.weapon ?? 0;
  rom[wk.START_WEAPON_IMM + 1 - GBA] = 0x21;
  rom[START_ARMOR_IMM - GBA] = o.armor ?? 0;
  rom[START_ARMOR_IMM + 1 - GBA] = o.armorOp ?? 0x21;
  rom[0x08014586 - GBA] = 0xff;
  rom[0x08014587 - GBA] = 0x21;
  for (const at of o.gearReset ?? []) plantGearReset(rom, at);
  return rom;
}

function allowedRanges(extra: [number, number][] = []): [number, number][] {
  const L = DS_LAYOUT;
  return [
    ...['header', 'credits', 'core', 'weaponPerKill'].flatMap((m) => L.modules[m]!.rom.map((r) => [r.start, r.endExclusive] as [number, number])),
    ...['frameHook', 'inputStamp'].map((s) => [L.sites[s]!.start, L.sites[s]!.endExclusive] as [number, number]),
    [L.owned.markers!.start, L.owned.markers!.endExclusive],
    ...extra,
  ];
}
function changedOutside(a: Uint8Array, b: Uint8Array, allowed: [number, number][]): string[] {
  const bad: string[] = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const addr = i + GBA;
    if (!allowed.some(([s, e]) => addr >= s && addr < e)) bad.push(addr.toString(16));
    if (bad.length > 8) break;
  }
  return bad;
}
/** The bytes two ROMs differ in, as merged [start, end) ranges. */
function diffRanges(a: Uint8Array, b: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const last = out[out.length - 1];
    if (last && last[1] === i + GBA) last[1]++;
    else out.push([i + GBA, i + GBA + 1]);
  }
  return out;
}
const inside = (r: [number, number], s: number, e: number) => r[0] >= s && r[1] <= e;

// ------------------------------------------------------------------------------------------------ registry + layout
describe('New armor at every boss kill: the registry, the layout and the module', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/weaponPerKill/weapon_kill.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);

  it('its own switch: code 27, right after the weapon in the registry, the decided parameters and defaults', () => {
    const def = dsMod('armorPerKill')!;
    const ids = DS_MODS.map((m) => m.id);
    expect(ids.indexOf('armorPerKill')).toBe(ids.indexOf('weaponPerKill') + 1);
    expect(def).toMatchObject({ code: 27, group: 'gear', listItem: null, listText: null, title: 'New armor at every boss kill', modules: ['weaponPerKill'], design: '3.5' });
    expect(def.testOnly).toBeUndefined();
    expect(def.retired).toBeUndefined();
    // the parameter order is the link codec's (fixed once published); the defaults are the site owner's decisions
    expect(def.params.map((p) => [p.id, p.default])).toEqual([
      ['order', 'byBoss'],
      ['pool', 'starter'],
      ['mirror', true],
      ['countJulius', true],
      ['countGraham', true],
      ['showName', true],
      ['sound', true],
      ['own', true],
    ]);
    const order = def.params[0]!;
    expect(order.kind === 'choice' && order.choices.map((c) => [c.value, c.label, c.testOnly ?? false])).toEqual([
      ['byKill', 'Fixed per seed by kill number', false],
      ['byBoss', 'Fixed per seed by boss (route-dependent)', false],
      ['roll', 'Random at the moment of the kill (test)', true],
    ]);
    const pool = def.params[1]!;
    expect(pool.kind === 'choice' && pool.choices.map((c) => c.value)).toEqual(['starter', 'escalate', 'any']);
    // the weapon's 'order' defaults to by boss too since 2026-10-24
    expect(dsMod('weaponPerKill')!.params.find((p) => p.id === 'order')!.default).toBe('byBoss');
    expect(armorPerKill.implemented).toBe(true);
    expect(DS_MOD_IMPLS.find((m) => m.id === 'armorPerKill')).toBe(armorPerKill);
    expect(dsModStatus('armorPerKill').implemented).toBe(true);
    // the credits are the weapon's (the same module code runs): one credit text for both
    expect(def.credits).toEqual(dsMod('weaponPerKill')!.credits);
  });

  it('weapon_kill.asm: the armor kind, the gap, the second RAM block (layout.json) with the weapon\'s offsets', () => {
    expect([eq.WK_ARMOR_COUNT, eq.WK_ARMOR_REC_SIZE]).toEqual([ARMOR_COUNT, ARMOR_RECORD_SIZE]);
    // (+0x10 the equipped item's byte since the review of 2026-10-24: a resync by boss keeps the item Soma has on; for
    // both consumers since the site owner's decision of the same day)
    expect([eq.WK_KIND_COUNT, eq.WK_KIND_SLOT, eq.WK_KIND_RECSZ, eq.WK_KIND_MIRROR, eq.WK_KIND_TABLE, eq.WK_KIND_OWNED, eq.WK_KIND_START, eq.WK_KIND_EQUIP, eq.WK_KIND_SIZE]).toEqual([0, 1, 2, 3, 4, 8, 12, 16, 20]);
    expect(eq.WK_POPUP_GAP).toBe(wk.WK_POPUP_GAP);
    const blocks = DS_LAYOUT.modules.weaponPerKill!.ram;
    expect(blocks.map((b) => [b.start, b.endExclusive - b.start])).toEqual([[wk.WK_RAM.base, 0x28], [AK_RAM.base, 0x28]]);
    expect(eq.WR_SIZE).toBe(AK_RAM.size);
    // the armor's fields sit at the weapon's offsets in its own block
    for (const k of ['pending', 'lastId', 'grants', 'fakePending', 'fakes', 'lastIndex', 'wait', 'nextK', 'popup', 'popDefer', 'popWait', 'popShown'] as const) {
      expect(AK_RAM[k] - AK_RAM.base, k).toBe(wk.WK_RAM[k] - wk.WK_RAM.base);
    }
    // the shared "frames since the last popup" byte is in a gap of the copy the QoL routine never reads
    expect(eq.WR_POPGAP).toBe(wk.WK_RAM.popGap - wk.WK_RAM.base);
    expect([wk.WK_RAM.mirror, wk.WK_RAM.mirror + 8, wk.WK_RAM.mirror + 0x10]).not.toContain(wk.WK_RAM.popGap);
    expect(AK_MIRROR).toBe(wk.WK_RAM.mirror + 8);
    // free RAM before 2026-10-24 (deathPhase2 ends at 0x0203F740, roomEffectsLabel starts at 0x0203F7E0)
    for (const [id, m] of Object.entries(DS_LAYOUT.modules)) {
      for (const r of m.ram) {
        if (id === 'weaponPerKill' && r.start === AK_RAM.base) continue;
        expect(r.endExclusive <= AK_RAM.base || r.start >= AK_RAM.base + AK_RAM.size, `${id} ${r.start.toString(16)}`).toBe(true);
      }
    }
  });

  it('the template: ak_opts right after wk_opts, the kind table (armor table, owned armor, the armor immediate), RAM holes in the two blocks', () => {
    const t = DS_TEMPLATES.weaponPerKill!;
    expect(AK_OPTS() - WK_OPTS()).toBe(wk.WK_OPT.size);
    expect(sym('ak_opts_end') - AK_OPTS()).toBe(wk.WK_OPT.size);
    const hex = t.templates.wk_code!.hex;
    const le = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24].map((x) => x.toString(16).padStart(2, '0')).join('');
    const kinds = sym('wk_kinds') - DS - parseInt(t.templates.wk_code!.site.slice(3), 16);
    // (every hole stands for 4 bytes: u32 words and BLs)
    const k = hex.replace(/\{[^}]*\}/g, '00000000').slice(kinds * 2, kinds * 2 + 80);
    expect(k).toBe(['3b021c00', le(0x08505d3c), le(0x020132b4), le(0x08014576), le(0x02013268), '19001408', le(ARMOR_TABLE), le(0x020132ef), le(START_ARMOR_IMM), le(EQUIPPED_ARMOR)].join(''));
    const holes = [...hex.matchAll(/\{u32\(dsram\+0x([0-9A-Fa-f]+)\)\}/g)].map((m) => 0x0203f000 + parseInt(m[1]!, 16));
    expect(holes).toContain(AK_RAM.base);
    expect(holes).toContain(wk.WK_RAM.popGap);
  });
});

// ------------------------------------------------------------------------------------------------ pool rules
describe('New armor at every boss kill: the pool, the tables and the option block', () => {
  it("Fuse's starting-armor tiers, the Top list, the tier per seed and the escalating schedule (never Top)", () => {
    expect(FUSE_ARMOR_TIERS.RandLow).toEqual([0x01, 0x02, 0x03, 0x09, 0x0a, 0x11]);
    expect(FUSE_ARMOR_TIERS.RandMid).toEqual([0x04, 0x05, 0x0b, 0x0c, 0x10, 0x18]);
    expect(FUSE_ARMOR_TIERS.RandHigh).toEqual([0x07, 0x0d, 0x0e, 0x12, 0x15, 0x16]);
    expect(FUSE_ARMOR_TIERS.RandTop).toEqual([0x08, 0x0f, 0x13, 0x14, 0x17]);
    expect(FUSE_ARMOR_TIERS.RandAny).toHaveLength(25);
    // Dracula's Tunic, Eversing, Death's Robe, Demon's Mail, Blocking Mail
    expect(TOP_ARMORS).toEqual([0x08, 0x0f, 0x13, 0x14, 0x17]);
    // the four tiers are disjoint and leave only Casual Clothes and Pitch Black Suit to "Any"
    const tiers = [FUSE_ARMOR_TIERS.RandLow, FUSE_ARMOR_TIERS.RandMid, FUSE_ARMOR_TIERS.RandHigh, FUSE_ARMOR_TIERS.RandTop].flat();
    expect(new Set(tiers).size).toBe(tiers.length);
    expect(FUSE_ARMOR_TIERS.RandAny.filter((a) => !tiers.includes(a as never))).toEqual([0x00, 0x06]);
    expect(starterArmorTier(undefined)).toBe('RandLow');
    expect(starterArmorTier({ seed: 1, options: { startarm: 'Vanilla' } as Any })).toBe('RandLow');
    expect(starterArmorTier({ seed: 1, options: { startarm: 'bogus' } as Any })).toBe('RandLow');
    expect(starterArmorTier({ seed: 1, options: { startarm: 'RandMid' } as Any })).toBe('RandMid');
    expect(starterArmorTier({ seed: 1, options: { startarm: 'RandHigh' } as Any })).toBe('RandHigh');
    expect(starterArmorTier({ seed: 1, options: { startarm: 'RandTop' } as Any })).toBe('RandHigh'); // Top is never handed out
    expect(starterArmorTier({ seed: 1, options: { startarm: 'RandAny' } as Any })).toBe('RandAny');
    expect([0, 2, 3, 5, 6, 9, 11].map((k) => armorScheduleTier('escalate', k, 'RandMid'))).toEqual(['RandLow', 'RandLow', 'RandMid', 'RandMid', 'RandHigh', 'RandHigh', 'RandHigh']);
    expect(ARMOR_ESCALATE).not.toContain('RandTop');
    expect(armorScheduleTier('starter', 4, 'RandMid')).toBe('RandMid');
    expect(armorScheduleTier('any', 0, 'RandLow')).toBe('RandAny');
  });

  it('armorFilter / rollArmor: the starter, the bans and the Top armors never come; no repeat while the tier lasts, never twice in a row', () => {
    const f = armorFilter({ starter: 0x02, bans: [0x03] });
    expect([f.reason(0x02), f.reason(0x03), f.reason(0x14), f.reason(0x01)]).toEqual(['starter', 'banned', 'top', null]);
    expect(f.ok(0x19)).toBe(false); // an accessory is never body armor
    for (let seed = 0; seed < 40; seed++) {
      for (const tier of ['RandLow', 'RandMid', 'RandHigh', 'RandAny'] as const) {
        const s = rollArmor(10, () => tier, f.ok, dsRng('armorPerKill/bosses', seed));
        expect(s).toEqual(rollArmor(10, () => tier, f.ok, dsRng('armorPerKill/bosses', seed)));
        for (const a of s) {
          expect(f.ok(a), `${tier} ${a}`).toBe(true);
          expect(FUSE_ARMOR_TIERS[tier].includes(a as never)).toBe(true);
        }
        const allowed = FUSE_ARMOR_TIERS[tier].filter(f.ok).length;
        expect(new Set(s.slice(0, Math.min(allowed, 10))).size).toBe(Math.min(allowed, 10));
        for (let i = 1; i < s.length; i++) expect(s[i]).not.toBe(s[i - 1]);
      }
    }
    // a seed whose Fuse tier is Top: nothing of it may come, the rule falls back to High (starterArmorTier) - and even
    // a Top schedule could only fall back to an allowed armor
    for (const a of rollArmor(10, () => 'RandTop', f.ok, dsRng('x', 1))) expect(TOP_ARMORS).not.toContain(a);
  });

  it('the engine, armor alone: the core, hook 6, the module slot (wk_opts empty), ak_opts by boss from its own stream, the spoiler', () => {
    const rom = syntheticRom({ armor: 0x03 });
    const r = diamondLayer.apply(rom, akOn(), { seed: 7, cleanRom: rom });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['armorPerKill', 'core', 'credits', 'header', 'weaponPerKill']);
    expect(changedOutside(rom, r.rom, allowedRanges())).toEqual([]);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4 * 6)).toBe(sym('wk_frame') | 1);
    // the weapon is off: its option block stays all zero (no mask, no grant)
    expect([...opts(r.rom, WK_OPTS())].every((x) => x === 0)).toBe(true);
    const bosses = wk.countedBosses(true, true);
    const seq = rollArmor(bosses.length, () => 'RandLow', (a) => a !== 0x03 && !TOP_ARMORS.includes(a), dsRng('armorPerKill/bosses', 7));
    const boss = Array<number>(16).fill(0xff);
    bosses.forEach((b, i) => (boss[b.flagBit] = seq[i]!));
    expect([...opts(r.rom, AK_OPTS())]).toEqual([
      ...wk.wkOptionBlock({ order: 'byBoss', own: true, showName: true, sound: true, mirror: false, test: false, mask: 0x9c77, soundId: wk.WK_PICKUP_SOUND, kill: [], boss, pool: [] }),
    ]);
    expect(seq.includes(0x03)).toBe(false);
    expect(r.spoiler).toContain(`  Armor per boss kill (by boss, Fuse starting-armor tier Low, Julius and Graham count): ${bosses.map((b, i) => `${b.name} A${seq[i]} (DEF ${5 + seq[i]!})`).join(', ')}`);
    expect(r.spoiler).toContain("  Armor per boss kill: starting armor A3 excluded; Top armors never given: A8, A15, A19, A20, A23; the QoL gear reset (if any) keeps the ROM starting armor; owned, name shown (after the weapon's), pickup sound");
    expect(r.spoiler.some((l) => l.startsWith('  Armor per boss kill: pool of 5: A1 (DEF 6), A2 (DEF 7), A9 (DEF 14), A10 (DEF 15), A17 (DEF 22)'))).toBe(true);
    expect(r.spoiler.some((l) => l.startsWith('  Not in effect: New armor at every boss kill: "the QoL gear reset returns to the newest armor" needs the QoL gear reset'))).toBe(true);
    expect(r.spoiler.some((l) => l.includes('Weapons per boss kill'))).toBe(false);
    expect(r.credits).toEqual(dsMod('weaponPerKill')!.credits.map((c) => `${c.who}: ${c.what}`));
    expect(r.warnings).toEqual([]);
  });

  it("every parameter reaches ak_opts: Fuse's tier (Mid; Top -> High), QoL armor bans, any, escalate by kill number, Julius / Graham, name, sound, own", () => {
    const rom = syntheticRom({ armor: 0x0b });
    const qol = { ...applyQolPreset('CopperSoul'), enableBossKillGearReset: false, equipmentBans: { weapons: [], armor: [0x04, 0x05] } } as QolSettings;
    const mid = diamondLayer.apply(rom, akOn(), { seed: 5, fuse: { seed: 5, options: { startarm: 'RandMid' } as Any }, qol });
    const o = opts(mid.rom, AK_OPTS());
    const bosses = wk.countedBosses(true, true);
    const per = bosses.map((b) => o[wk.WK_OPT.boss + b.flagBit]!);
    for (const a of per) expect([0x0c, 0x10, 0x18].includes(a), String(a)).toBe(true); // Mid minus the starter 0x0B and the bans
    expect(mid.spoiler.some((l) => l.includes('QoL armor bans excluded: A4, A5'))).toBe(true);
    const top = diamondLayer.apply(rom, akOn(), { seed: 5, fuse: { seed: 5, options: { startarm: 'RandTop' } as Any }, qol: null });
    for (const b of bosses) expect(FUSE_ARMOR_TIERS.RandHigh.includes(opts(top.rom, AK_OPTS())[wk.WK_OPT.boss + b.flagBit] as never)).toBe(true);
    expect(top.spoiler.some((l) => l.includes('Fuse starting-armor tier Top -> High (Top armors are never given)'))).toBe(true);
    const any = diamondLayer.apply(rom, akOn({ pool: 'any' }), { seed: 5, qol: null });
    const anyPer = bosses.map((b) => opts(any.rom, AK_OPTS())[wk.WK_OPT.boss + b.flagBit]!);
    for (const a of anyPer) expect(TOP_ARMORS.includes(a) || a === 0x0b || a >= ARMOR_COUNT, String(a)).toBe(false);
    // escalate, by kill number, Julius and Graham not counted, no name, silent, not owned
    const esc = diamondLayer.apply(rom, akOn({ order: 'byKill', pool: 'escalate', countJulius: false, countGraham: false, showName: false, sound: false, own: false }), { seed: 5, qol: null });
    const e = opts(esc.rom, AK_OPTS());
    expect([e[0], e[1], u16(e, 4)]).toEqual([wk.WK_FLAG.on, wk.WK_MODE.byKill, 0x9c72]);
    const kill = [...e.slice(wk.WK_OPT.kill, wk.WK_OPT.kill + 12)];
    expect(kill).toEqual(rollArmor(12, (k) => armorScheduleTier('escalate', k, 'RandLow'), (a) => a !== 0x0b && !TOP_ARMORS.includes(a), dsRng('armorPerKill/kills', 5)));
    kill.forEach((a, k) => expect(FUSE_ARMOR_TIERS[armorScheduleTier('escalate', k, 'RandLow')].includes(a as never), `kill ${k + 1}`).toBe(true));
    expect(esc.spoiler.some((l) => l.startsWith('  Armor per boss kill (by kill number, escalating tiers (kills 1-3 Low, 4-6 Mid, 7+ High), Julius and Graham do not count): 1 '))).toBe(true);
    // escalate by boss (the default order): the tier follows the boss's place in a vanilla game, not the kill number,
    // and the spoiler says so (the review of 2026-10-24)
    const escB = diamondLayer.apply(rom, akOn({ pool: 'escalate' }), { seed: 5, qol: null });
    const eb = opts(escB.rom, AK_OPTS());
    bosses.forEach((b, i) => expect(FUSE_ARMOR_TIERS[armorScheduleTier('escalate', i, 'RandLow')].includes(eb[wk.WK_OPT.boss + b.flagBit] as never), b.id).toBe(true));
    expect(
      escB.spoiler.some((l) =>
        l.startsWith("  Armor per boss kill (by boss, escalating tiers by the boss's place in a vanilla game (Low for Creaking Skull to Great Armor, Mid for Big Golem to Death, High for Legion to Graham), Julius and Graham count): Creaking Skull A"),
      ),
    ).toBe(true);
    // roll (test build): the pool of the tier
    const roll = createDiamondLayer({ impls: DS_MOD_IMPLS.map((m) => (m.id === 'gym' ? { ...m, apply: () => undefined } : m)) }).apply(rom, setDiamondModEnabled(akOn({ order: 'roll' }), 'gym', true), { seed: 5, test: true });
    const ro = opts(roll.rom, AK_OPTS());
    expect([ro[0]! & wk.WK_FLAG.test, ro[1], ro[2]]).toEqual([wk.WK_FLAG.test, wk.WK_MODE.roll, 6]);
    expect([...ro.slice(wk.WK_OPT.pool, wk.WK_OPT.pool + 6)]).toEqual(FUSE_ARMOR_TIERS.RandLow);
    // byte 3 stays 0 in both blocks (the consumer's kind is the block it is)
    expect([o[3], e[3], ro[3]]).toEqual([0, 0, 0]);
  });

  it('readArmors / startingArmor; a changed Init_Player (no movs r1,#imm at the armor immediate) is refused', () => {
    const rom = syntheticRom({ armor: 0x05 });
    expect(readArmors(rom)[0x14]).toEqual({ id: 0x14, name: 'A20', def: 25 });
    expect(readArmors(rom)).toHaveLength(ARMOR_COUNT);
    expect(startingArmor(rom)).toBe(0x05);
    const bad = syntheticRom({ armor: 0x05, armorOp: 0x20 });
    expect(startingArmor(bad)).toBeNull();
    let err: unknown = null;
    try {
      diamondLayer.apply(bad, akOn(), { seed: 1 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DiamondError);
    expect((err as DiamondError).code).toBe('MOD_PRECHECK');
    // the weapon alone does not read the armor immediate
    expect(() => diamondLayer.apply(bad, wkOn(), { seed: 1 })).not.toThrow();
  });
});

// ------------------------------------------------------------------------------------------------ independence
describe('New armor at every boss kill: its own streams (the weapon never changes)', () => {
  it('the weapon tables and every wk_opts byte are the same with the armor on and off (each order); the armor\'s the same with the weapon on and off', () => {
    const rom = syntheticRom({ weapon: 0x05, armor: 0x02 });
    const impls = DS_MOD_IMPLS.map((m) => (m.id === 'gym' ? { ...m, apply: () => undefined } : m));
    const test = createDiamondLayer({ impls });
    for (let seed = 0; seed < 8; seed++) {
      for (const order of ['byKill', 'byBoss', 'roll'] as const) {
        const gym = order === 'roll';
        const base: DiamondSettings = gym ? setDiamondModEnabled({ enabled: true }, 'gym', true) : { enabled: true };
        const layer = gym ? test : diamondLayer;
        const ctx = { seed, cleanRom: rom, ...(gym ? { test: true } : {}) };
        const w = layer.apply(rom, wkOn({ order }, base), ctx);
        const both = layer.apply(rom, akOn({ order }, wkOn({ order }, base)), ctx);
        const a = layer.apply(rom, akOn({ order }, base), ctx);
        // the weapon alone never writes into ak_opts (all zero: the armor consumer has no mask)
        expect([...opts(w.rom, AK_OPTS())].every((x) => x === 0), `${seed} ${order}: ak_opts with the weapon alone`).toBe(true);
        expect(same(opts(w.rom, WK_OPTS()), opts(both.rom, WK_OPTS())), `${seed} ${order}: wk_opts`).toBe(true);
        expect(same(opts(a.rom, AK_OPTS()), opts(both.rom, AK_OPTS())), `${seed} ${order}: ak_opts`).toBe(true);
        expect(w.spoiler.filter((l) => l.includes('Weapons per boss kill'))).toEqual(both.spoiler.filter((l) => l.includes('Weapons per boss kill')));
        // the weapon-only ROM and the ROM with both: only ak_opts and the header (mod bits, settings hash) differ
        const ak: [number, number] = [AK_OPTS(), AK_OPTS() + wk.WK_OPT.size];
        const hdr = DS_LAYOUT.modules.header!.rom[0]!;
        for (const d of diffRanges(w.rom, both.rom)) expect(inside(d, ...ak) || inside(d, hdr.start, hdr.endExclusive), `${seed} ${order} ${d[0].toString(16)}`).toBe(true);
      }
    }
  });

  it("the weapon's default since 2026-10-24: by boss, from its bosses stream (the kill table empty); an explicit by kill number as before", () => {
    const rom = syntheticRom({ weapon: 0x05 });
    const d = diamondLayer.apply(rom, setDiamondModEnabled({ enabled: true }, 'weaponPerKill', true), { seed: 11, cleanRom: rom });
    const o = opts(d.rom, WK_OPTS());
    expect(o[1]).toBe(wk.WK_MODE.byBoss);
    const bosses = wk.countedBosses(true, true);
    const seq = wk.rollSequence(bosses.length, () => 'RandLowMid', (w) => w !== 0x05 && !wk.OP_WEAPONS.includes(w), dsRng('weaponPerKill/bosses', 11));
    for (let bit = 0; bit < 16; bit++) {
      const i = bosses.findIndex((b) => b.flagBit === bit);
      expect(o[wk.WK_OPT.boss + bit], `bit ${bit}`).toBe(i >= 0 ? seq[i] : 0xff);
    }
    expect([...o.slice(wk.WK_OPT.kill, wk.WK_OPT.kill + 12)].every((x) => x === 0xff)).toBe(true);
    expect(d.spoiler.some((l) => l.startsWith('  Weapons per boss kill (by boss, Fuse starting-weapon tier LowMid, Julius and Graham count): Creaking Skull W'))).toBe(true);
    const k = diamondLayer.apply(rom, wkOn({ order: 'byKill' }), { seed: 11, cleanRom: rom });
    expect([...opts(k.rom, WK_OPTS()).slice(wk.WK_OPT.kill, wk.WK_OPT.kill + 12)]).toEqual(wk.rollSequence(12, () => 'RandLowMid', (w) => w !== 0x05 && !wk.OP_WEAPONS.includes(w), dsRng('weaponPerKill/kills', 11)));
  });
});

// ------------------------------------------------------------------------------------------------ the mirror
describe('New armor at every boss kill: one QoL gear-reset literal owner in every switch combination', () => {
  const qol = (reset: boolean) => ({ ...applyQolPreset('CopperSoul'), enableBossKillGearReset: reset }) as QolSettings;
  const LIT = 0x08113f14;
  const rom = syntheticRom({ weapon: 0x05, armor: 0x02, gearReset: [0x08113ef4] });

  it('weapon off / on / mirror off x armor off / on / mirror off x QoL gear reset on / off / unknown', () => {
    const states = [null, true, false] as const; // null = mod off, true = on with its mirror, false = on, mirror off
    let cases = 0;
    for (const w of states) {
      for (const a of states) {
        if (w === null && a === null) continue;
        for (const reset of [true, false, undefined]) {
          let d: DiamondSettings = { enabled: true };
          if (w !== null) d = wkOn({ mirror: w }, d);
          if (a !== null) d = akOn({ mirror: a }, d);
          const r = diamondLayer.apply(rom, d, { seed: 3, cleanRom: rom, ...(reset === undefined ? {} : { qol: qol(reset) }) });
          const resetOn = reset !== false; // unknown QoL settings: the routine is in the ROM
          const wantMirror = (w === true || a === true) && resetOn;
          const owners = r.writes.filter((x) => x.start <= LIT && x.endExclusive >= LIT + 4).map((x) => x.owner);
          const label = `weapon ${w} armor ${a} reset ${reset}`;
          expect(owners, label).toEqual(wantMirror ? [w === true ? 'weaponPerKill' : 'armorPerKill'] : []);
          expect(u32(r.rom, LIT - GBA), label).toBe(wantMirror ? wk.WK_RAM.mirror : wk.START_WEAPON_IMM);
          // each consumer's byte of the copy follows its grants only with its own mirror on (and the reset in the ROM)
          expect(opts(r.rom, WK_OPTS())[0]! & wk.WK_FLAG.mirror, label).toBe(w === true && resetOn ? wk.WK_FLAG.mirror : 0);
          expect(opts(r.rom, AK_OPTS())[0]! & wk.WK_FLAG.mirror, label).toBe(a === true && resetOn ? wk.WK_FLAG.mirror : 0);
          expect(changedOutside(rom, r.rom, allowedRanges(wantMirror ? [[LIT, LIT + 4]] : [])), label).toEqual([]);
          if (a === true && resetOn) {
            const line = r.spoiler.find((l) => l.includes('Armor per boss kill: starting armor'))!;
            expect(line, label).toContain(`the QoL gear reset returns to the newest armor (literal 0x08113F14 -> RAM 0x0203F354, armor at 0x0203F35C${w === true ? '; the literal re-pointed by the weapon mod' : ''})`);
          }
          cases++;
        }
      }
    }
    expect(cases).toBe(24);
  });

  it('the gear reset on but its routine missing or doubled: the armor refuses like the weapon', () => {
    for (const g of [[], [0x08113ef4, 0x08114100]]) {
      let err: unknown = null;
      try {
        diamondLayer.apply(syntheticRom({ gearReset: g }), akOn(), { seed: 1, qol: qol(true) });
      } catch (e) {
        err = e;
      }
      expect((err as DiamondError).code).toBe('MOD_PRECHECK');
      expect((err as DiamondError).message).toContain(`found ${g.length} times`);
      expect((err as DiamondError).message).toContain('"The QoL gear reset returns to the newest armor"');
    }
  });
});

// ------------------------------------------------------------------------------------------------ links, presets, card
describe('New armor at every boss kill: links, the DiamondSoul preset, the card, compatibility', () => {
  it('its link record (code 27, every parameter) and the share-link round trip', () => {
    const d = akOn();
    const b = diamondLinkBytes(d).dso!;
    // [layout 1, flags 0], [27, 9, on, order 1 = byBoss, pool 0, mirror, countJulius, countGraham, showName, sound, own]
    expect([...b]).toEqual([1, 0, 27, 9, 1, 1, 0, 1, 1, 1, 1, 1, 1]);
    const s: CombinedSettings = { ...plainPreset('CopperSoul2026'), diamond: akOn({ order: 'byKill', pool: 'escalate', mirror: false, countJulius: false, countGraham: false, showName: false, sound: false, own: false }) };
    const back = parseShareUrl(encodeShareQuery(s));
    expect(back.warnings).toEqual([]);
    expect(normalizeDiamondSettings(back.settings.diamond).mods.armorPerKill).toEqual(normalizeDiamondSettings(s.diamond).mods.armorPerKill);
    expect(encodeShareQuery(back.settings)).toBe(encodeShareQuery(s));
    // the test-only order (roll) is a dev-build value: a production parse falls back to the default
    const roll = encodeShareQuery({ ...s, diamond: akOn({ order: 'roll' }) });
    expect(parseShareUrl(roll).settings.diamond?.mods?.armorPerKill?.params?.order ?? 'byBoss').toBe('byBoss');
    expect(parseShareUrl(roll, { allowDiamondTest: true }).settings.diamond?.mods?.armorPerKill?.params?.order).toBe('roll');
  });

  it('the DiamondSoul preset and its ruleset turn the armor on (at its defaults); the other presets do not', () => {
    const r = applyDiamondPreset(DIAMOND_RULESET_PRESET_ID);
    expect(activeDiamondMods(r)).toContain('armorPerKill');
    expect(activeDiamondMods(r)).toContain('weaponPerKill');
    expect(normalizeDiamondSettings(r).mods.armorPerKill.params).toEqual(normalizeDiamondSettings(akOn()).mods.armorPerKill.params);
    const c = plainPreset('DiamondSoul');
    expect(activeDiamondMods(c.diamond)).toContain('armorPerKill');
    expect(c.fuse.options.consumstat ?? 'Vanilla').toBe('Vanilla'); // Fuse's Consumable Stats stays off
    for (const p of DIAMOND_PRESETS) if (p.id !== DIAMOND_RULESET_PRESET_ID) expect(activeDiamondMods(p.settings()), p.id).not.toContain('armorPerKill');
    expect(DIAMOND_PRESETS.find((p) => p.id === DIAMOND_RULESET_PRESET_ID)!.description).toContain('a new weapon and a new body armor at every boss kill');
  });

  it("the card's intro sentence follows the test statuses of the offered mods (never more than the badges say)", () => {
    const offered = offeredDiamondMods();
    expect(offered.map((d) => d.id)).toContain('armorPerKill');
    expect(offered.some((d) => d.retired)).toBe(false);
    const statuses = offered.map((d) => dsModStatus(d.id).status);
    const sentence = testStatusSentence(offered);
    if (statuses.every((x) => x === 'human-tested')) expect(sentence).toBe('Every mod is new and human-tested; the badge next to each switch shows its test status.');
    else {
      expect(sentence).not.toContain('and human-tested');
      const h = statuses.filter((x) => x === 'human-tested').length;
      if (h) expect(sentence).toContain(`${h} human-tested`);
      const u = statuses.filter((x) => x === 'untested').length;
      if (u) expect(sentence).toContain(`${u} untested`);
      const e = statuses.filter((x) => x === 'emulator-smoke').length;
      if (e) expect(sentence).toContain(`${e} emulator smoke-tested`);
    }
    // stand-in lists: all human-tested -> the full claim; one that is not -> the counts
    const human = DS_MODS.filter((d) => dsModStatus(d.id).status === 'human-tested' && !d.retired);
    expect(human.length).toBeGreaterThan(2);
    expect(testStatusSentence(human)).toBe('Every mod is new and human-tested; the badge next to each switch shows its test status.');
    const notHuman = DS_MODS.find((d) => dsModStatus(d.id).status !== 'human-tested')!;
    const mixed: DsModDef[] = [...human.slice(0, 2), notHuman];
    expect(testStatusSentence(mixed)).toBe(`Every mod is new: 2 human-tested and 1 ${dsModStatus(notHuman.id).status === 'untested' ? 'untested' : 'emulator smoke-tested'}; the badge next to each switch shows its test status.`);
    // the page shows exactly that sentence
    const html = renderToString(createElement(DiamondCard, { diamond: applyDiamondPreset(DIAMOND_RULESET_PRESET_ID), locked: false, dispatch: () => {} }));
    expect(html).toContain(`<span data-ds="status-sentence">${sentence.replace(/'/g, '&#x27;')}</span>`);
    expect(html).toContain('data-ds-mod="armorPerKill"');
  });

  it('compatibility: the armor mirror without the QoL gear reset warns (with a fix), and a note says each kill still swaps the armor', () => {
    const s: CombinedSettings = { ...plainPreset('CopperSoul2026'), qol: null, diamond: akOn() };
    const w = analyzeCompatibility(s);
    const m = w.find((x) => x.id === 'diamond-armor-mirror')!;
    expect(m.severity).toBe('warning');
    expect(m.fixes[0]!.settings.diamond?.mods?.armorPerKill?.params?.mirror).toBe(false);
    expect(w.find((x) => x.id === 'diamond-armor-noreset')?.severity).toBe('info');
    // with the QoL gear reset (CopperSoul 2026's QoL): none of them
    const ok = analyzeCompatibility({ ...plainPreset('CopperSoul2026'), diamond: akOn() });
    expect(ok.some((x) => x.id.startsWith('diamond-armor'))).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('New armor at every boss kill on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let fuse: FuseEngine;
  const qolEngine = createQolEngine();

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
  });
  const gen = async (s: CombinedSettings) => (await generateCombined(clean, s, { fuse, qol: qolEngine }, { identity: identifyRom(clean), diamondTest: true })).rom;

  it('the clean ROM: the armor table, the starter Casual Clothes, the Low tier by boss; only the allocation changes', () => {
    const names = readArmors(clean).map((a) => a.name);
    expect([names[0x00], names[0x01], names[0x14], names[0x17], names[0x18]]).toEqual(['Casual Clothes', 'Cloth Tunic', "Demon's Mail", 'Blocking Mail', 'Army Jacket']);
    expect(readArmors(clean)[0x14]!.def).toBe(49);
    expect(startingArmor(clean)).toBe(0x00);
    const r = diamondLayer.apply(clean, akOn(), { seed: 777, cleanRom: clean });
    expect(changedOutside(clean, r.rom, allowedRanges())).toEqual([]);
    const bosses = wk.countedBosses(true, true);
    const per = bosses.map((b) => opts(r.rom, AK_OPTS())[wk.WK_OPT.boss + b.flagBit]!);
    expect(per).toEqual(rollArmor(bosses.length, () => 'RandLow', (a) => a !== 0 && !TOP_ARMORS.includes(a), dsRng('armorPerKill/bosses', 777)));
    expect(r.spoiler.some((l) => l.includes(`Creaking Skull ${names[per[0]!]} (DEF `))).toBe(true);
    expect(r.spoiler.some((l) => l.includes("Top armors never given: Dracula's Tunic, Eversing, Death's Robe, Demon's Mail, Blocking Mail"))).toBe(true);
  });

  const variants: { name: string; preset: string; order?: CombinedSettings['order']; seed: number; tier: keyof typeof FUSE_ARMOR_TIERS; literal: number }[] = [
    { name: 'CopperSoul2026 + QoL, Fuse first', preset: 'CopperSoul2026', order: 'fuse-then-qol', seed: 424242, tier: 'RandMid', literal: 0x08113f14 },
    { name: 'CopperSoul2026 + QoL, QoL first', preset: 'CopperSoul2026', order: 'qol-then-fuse', seed: 777, tier: 'RandMid', literal: 0x08113f14 },
    { name: 'IronSoul + QoL IronSoul', preset: 'IronSoul', seed: 4242, tier: 'RandLow', literal: 0x08113f48 },
  ];
  for (const v of variants) {
    it(`${v.name}: with the armor on beside the weapon only ak_opts, the header and the markers change; the armor keeps vanilla stats; one literal`, async () => {
      const s = plainPreset(v.preset);
      s.fuse.seed = v.seed;
      if (v.order) s.order = v.order;
      const w = await gen({ ...s, diamond: wkOn() });
      const both = await gen({ ...s, diamond: akOn({}, wkOn()) });
      const a = await gen({ ...s, diamond: akOn() });
      const hdr = DS_LAYOUT.modules.header!.rom[0]!;
      const mk = DS_LAYOUT.owned.markers!;
      for (const d of diffRanges(w, both)) expect(inside(d, AK_OPTS(), AK_OPTS() + wk.WK_OPT.size) || inside(d, hdr.start, hdr.endExclusive) || inside(d, mk.start, mk.endExclusive), d[0].toString(16)).toBe(true);
      expect(same(opts(w, WK_OPTS()), opts(both, WK_OPTS()))).toBe(true);
      expect(same(opts(a, AK_OPTS()), opts(both, AK_OPTS()))).toBe(true);
      // the QoL literal: re-pointed once (the weapon owns it), the copy's +8 follows the armor
      expect(u32(both, v.literal - GBA)).toBe(wk.WK_RAM.mirror);
      expect(u32(a, v.literal - GBA)).toBe(wk.WK_RAM.mirror);
      expect(wk.findGearResetLiteral(both, QOL_POOL)).toEqual([]);
      // the pool rules on the final ROM: the seed's tier, never the ROM's starter, never Top; every armor record as in
      // the clean ROM but its price (+4, Fuse's shop prices)
      const starter = startingArmor(both)!;
      expect(FUSE_ARMOR_TIERS[v.tier].includes(starter as never), `starter ${starter}`).toBe(true);
      const bosses = wk.countedBosses(true, true);
      const per = bosses.map((b) => opts(both, AK_OPTS())[wk.WK_OPT.boss + b.flagBit]!);
      for (const x of per) {
        expect(FUSE_ARMOR_TIERS[v.tier].includes(x as never), String(x)).toBe(true);
        expect(x).not.toBe(starter);
        expect(TOP_ARMORS).not.toContain(x);
      }
      for (let i = 0; i < 45; i++) {
        const rec = ARMOR_TABLE + i * ARMOR_RECORD_SIZE - GBA;
        const strip = (b: Uint8Array) => [...b.slice(rec, rec + 4), ...b.slice(rec + 8, rec + 20)];
        expect(strip(both), `armor ${i}`).toEqual(strip(clean));
      }
      expect(readArmors(both).map((x) => x.name)).toEqual(readArmors(clean).map((x) => x.name));
    }, 180_000);
  }
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('New armor at every boss kill in the headless emulator (tools/emu)', () => {
  it('the weapon and the armor at their defaults (CopperSoul2026 + QoL): both items, the weapon\'s name first, the QoL reset to both, resync, fakeKill', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const out = process.env.AOS_EMU_OUT;
    const mk = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-ak-'));
      } catch {
        return null;
      }
    };
    const dir = (out && fs.existsSync(out) ? mk(out) : null) ?? mk(os.tmpdir())!;
    try {
      const roms = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/weaponPerKill-roms.mjs')).href)) as Any;
      const ak = await import('../src/engines/diamond/mods/armorPerKill');
      const s = plainPreset('CopperSoul2026');
      s.fuse.seed = 777;
      s.diamond = setDiamondModEnabled(akOn({}, wkOn()), 'gym', true);
      const fuseEngine = await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
      const g = await generateCombined(clean, s, { fuse: fuseEngine, qol: createQolEngine() }, { identity: identifyRom(clean), diamondTest: true });
      const file = path.join(dir, 'wk-both.gba');
      fs.writeFileSync(file, g.rom);
      const exp = roms.expectations(wk, { DS_LAYOUT, DS_TEMPLATES }, g.rom, ak);
      fs.writeFileSync(path.join(dir, 'wk-both.json'), JSON.stringify({ variant: 'both', seed: 777, fuse: { gearReset: true }, spoiler: g.spoiler.split('\n'), targets: findGymTargets(g.rom), expect: exp }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/weaponPerKill-smoke.mjs')).href)) as Any;
      const rep = await smoke.runWeaponSmoke({ rom: [file], out: dir, plan: 'creakingSkull:gym,manticore:warp' });
      const run = rep.runs[0];
      expect(run.emulator?.result).toBe('ok');
      for (const k of run.kills) {
        expect({ target: k.target, error: k.error, checks: k.checks }).toEqual({
          target: k.target,
          error: undefined,
          checks: expect.objectContaining({ granted: true, expectedWeapon: true, armorGranted: true, expectedArmor: true, weaponGrantFirst: true, popupOrder: true, popupGap: true, qolResetFirst: true, armorQolResetFirst: true, mirrorWeapon: true, mirrorArmor: true }),
        });
        expect(k.pass, JSON.stringify(k.checks)).toBe(true);
      }
      // the load keeps both last grants (by boss: the weapon and the armor Soma has on), and the copy the QoL reset reads
      expect(run.ram?.checks).toEqual(expect.objectContaining({ loadResyncs: true, loadResetsNextK: true, loadResetsArmorNextK: true, loadLastGrant: true, loadMirrorKept: true, loadSecondLastGrant: true, loadSecondMirrorKept: true, ramKillGrants: true, ramKillGrantsArmor: true }));
      expect(run.ram.steps.filter((x: Any) => /last grant after the resync/.test(x.step)).map((x: Any) => [x.kind, x.lastId === x.equipped])).toEqual([['weapon', true], ['armor', true]]);
      expect(run.fake?.checks).toEqual(expect.objectContaining({ fake1: true, fake2: true, armorFake1: true, armorFake2: true, flagsUntouched: true }));
      expect(rep.pass).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
