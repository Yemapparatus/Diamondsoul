// DiamondSoul "New weapon at every boss kill" (mod weaponPerKill, docs/DIAMONDSOUL.md, design 3.5):
//   * one layout for the ROM code (src-asm/diamond/weaponPerKill/weapon_kill.asm), the engine (mods/weaponPerKill.ts)
//     and the emulator scripts; the template stays in its slot, writes no vanilla site and uses only its own RAM (+ the
//     gym's fakeKill counter, read in test builds);
//   * the pool (Fuse's starting-weapon tier, the starter, QoL weapon bans, the OP list always), the tables rolled from
//     the mod's own RNG stream, the option block, the QoL literal pattern, the vanilla restore of the pool weapons after
//     Fuse's weapon stat shuffle (attack, element / heavy bits, name pointer, icon tiles; nothing else) and the
//     spoiler, on a synthetic ROM;
//   * with AOS_ROM: the clean ROM and the real pipeline (CopperSoul2026 + QoL in both orders with the mirror, without
//     QoL, IronSoul with its weapon bans, Fuse presets with boss shuffle / area rando / door rando): only the core, the
//     module's slot, the two core sites, the header, the credit text, the marker table and (with the QoL gear reset)
//     the one re-pointed QoL literal change (plus, with Fuse's weapon stat shuffle, the restored fields of the pool
//     weapons); every table weapon passes the pool rules and has its vanilla stats on the final ROM; the DiamondSoul
//     ruleset in both patch orders: pool and starter exactly vanilla, every other weapon and Fuse's rebuilt names as
//     Fuse left them;
//   * with AOS_ROM and the headless emulator: a gym fight, the boss killed, the equipped weapon becomes the seed's
//     weapon for that kill; with QoL the reset first returns to the mirror; the DiamondSoul ruleset with the gym: five
//     bosses through the gym's "go" in a row (each resets BossFlags to the stage mask) give five different weapons
//     (the user's play-test of 2026-10-20 got the first weapon four times).
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolSettings } from '../src/engines/types';
import { applyQolPreset, dsMod, generateCombined, identifyRom, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { DS_LAYOUT, DS_MOD_IMPLS, DS_TEMPLATES, DiamondError, createDiamondLayer, diamondLayer, dsRng, hexBytes } from '../src/engines/diamond/index';
import {
  ESCALATE,
  FUSE_WEAPON_TIERS,
  OP_WEAPONS,
  START_WEAPON_IMM,
  WEAPON_COUNT,
  WK_BOSS_SLOTS,
  WK_FLAG,
  WK_KILL_SLOTS,
  WK_MAGIC,
  WK_MODE,
  WK_OPT,
  WK_PICKUP_SOUND,
  WK_RAM,
  countedBosses,
  findGearResetLiteral,
  gameString,
  killMask,
  poolFilter,
  readWeapons,
  rollSequence,
  scheduleTier,
  starterTier,
  startingWeapon,
  weaponPerKill,
  wkOptionBlock,
} from '../src/engines/diamond/mods/weaponPerKill';
import * as wkModule from '../src/engines/diamond/mods/weaponPerKill';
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
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
/**
 * The weapon mod on. The tests below were written for the order by kill number, the default until 2026-10-24 (since
 * then by boss): they set it explicitly, so they stay the module's regression tests (the new default is tested in
 * tests/diamond-armorPerKill.test.ts, beside the armor).
 */
const wkOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = setDiamondParam(setDiamondModEnabled(base, 'weaponPerKill', true), 'weaponPerKill', 'order', 'byKill');
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'weaponPerKill', k, v as never);
  return d;
};
const optsAddr = () => DS + parseInt(DS_TEMPLATES.weaponPerKill!.symbols.wk_opts!, 16);
const readOpts = (rom: Uint8Array) => rom.slice(optsAddr() - GBA, optsAddr() - GBA + WK_OPT.size);
const QOL_POOL = DS_LAYOUT.owned.qolCodePool!;

/** Byte ranges DiamondSoul may change with this mod (plus the marker table and, with the mirror, one QoL word). */
function allowedRanges(mirrorAt: number | null = null): [number, number][] {
  const L = DS_LAYOUT;
  return [
    ...['header', 'credits', 'core', 'weaponPerKill'].flatMap((m) => L.modules[m]!.rom.map((r) => [r.start, r.endExclusive] as [number, number])),
    ...['frameHook', 'inputStamp'].map((s) => [L.sites[s]!.start, L.sites[s]!.endExclusive] as [number, number]),
    [L.owned.markers!.start, L.owned.markers!.endExclusive],
    ...(mirrorAt !== null ? [[mirrorAt, mirrorAt + 4] as [number, number]] : []),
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

/** The QoL gear-reset routine's head and its literal (the bytes the pattern needs; the BLs are left zero). */
function plantGearReset(rom: Uint8Array, at: number): number {
  rom.set([0x04, 0xb5, 0x02, 0x20, 0x06, 0x4c, 0x21, 0x78], at - GBA); // push {r2,lr}; movs r0,#2; ldr r4,[pc,#24]; ldrb r1,[r4,#0]
  rom.set([0x76, 0x45, 0x01, 0x08], at + 0x20 - GBA); // literal 0x08014576
  return at + 0x20;
}

/** An 8 MiB ROM with the core's vanilla sites (assembled EXPECT bytes), named weapons with attack values, a starter. */
function syntheticRom(o: { starter?: number; gearReset?: number[] } = {}): Uint8Array {
  const rom = new Uint8Array(0x800000);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.framehook!.hex), 0x043104);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.inputstamp!.hex), 0x0009a0);
  // weapon records: item id 0x20 + w, ATK 10 + w; item string ids 123 + w; strings "W<w>"
  const strings = 0x08600000;
  for (let w = 0; w < WEAPON_COUNT; w++) {
    const rec = wkModule.WEAPON_TABLE + w * wkModule.WEAPON_RECORD_SIZE - GBA;
    rom[rec] = 0x20 + w;
    rom[rec + 0x0a] = 10 + w;
    const sid = 123 + w;
    rom[wkModule.ITEM_STRING_TABLE + (0x20 + w) * 2 - GBA] = sid & 255;
    rom[wkModule.ITEM_STRING_TABLE + (0x20 + w) * 2 + 1 - GBA] = sid >> 8;
    const p = strings + w * 16;
    rom.set([p & 255, (p >>> 8) & 255, (p >>> 16) & 255, p >>> 24], wkModule.EN_STRING_TABLE + sid * 4 - GBA);
    rom.set([1, 0, ...Buffer.from(`W${w}`, 'latin1'), 6, 10], p - GBA);
  }
  rom[START_WEAPON_IMM - GBA] = o.starter ?? 0;
  rom[START_WEAPON_IMM + 1 - GBA] = 0x21; // movs r1,#imm
  for (const at of o.gearReset ?? []) plantGearReset(rom, at);
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('New weapon at every boss kill: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/weaponPerKill/weapon_kill.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);
  const t = DS_TEMPLATES.weaponPerKill!;

  it('weapon_kill.asm constants = WK_OPT / WK_FLAG / WK_MODE / WK_RAM; the RAM block is layout.json\'s', () => {
    const opt: Record<string, number> = {
      WO_FLAGS: WK_OPT.flags, WO_MODE: WK_OPT.mode, WO_NPOOL: WK_OPT.npool, WO_MASK: WK_OPT.mask, WO_SOUND: WK_OPT.sound,
      WO_KILL: WK_OPT.kill, WO_BOSS: WK_OPT.boss, WO_POOL: WK_OPT.pool, WO_SIZE: WK_OPT.size,
      WK_KILL_SLOTS, WK_BOSS_SLOTS, WK_POOL_SLOTS: wkModule.WK_POOL_SLOTS,
      WOF_ON: WK_FLAG.on, WOF_OWN: WK_FLAG.own, WOF_TEXT: WK_FLAG.text, WOF_SOUND: WK_FLAG.sound, WOF_MIRROR: WK_FLAG.mirror, WOF_TEST: WK_FLAG.test,
      WKM_KILL: WK_MODE.byKill, WKM_BOSS: WK_MODE.byBoss, WKM_ROLL: WK_MODE.roll,
      WK_WEAPON_COUNT: WEAPON_COUNT, WK_WEAPON_REC_SIZE: wkModule.WEAPON_RECORD_SIZE, WK_MAGIC_VALUE: WK_MAGIC,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    const ram: Record<string, number> = {
      WR_MAGIC: WK_RAM.magic, WR_DONE: WK_RAM.done, WR_PENDING: WK_RAM.pending, WR_LASTFC: WK_RAM.lastFc, WR_LASTT: WK_RAM.lastTime,
      WR_LASTID: WK_RAM.lastId, WR_GRANTS: WK_RAM.grants, WR_EPOCH: WK_RAM.epoch, WR_FAKESEEN: WK_RAM.fakeSeen, WR_MIRROR: WK_RAM.mirror,
      WR_FAKEPEND: WK_RAM.fakePending, WR_FAKES: WK_RAM.fakes, WR_LASTK: WK_RAM.lastIndex, WR_RESYNCS: WK_RAM.resyncs, WR_ADOPTS: WK_RAM.adopts,
      WR_WAIT: WK_RAM.wait, WR_NEXTK: WK_RAM.nextK, WR_POPUP: WK_RAM.popup, WR_POPDEFER: WK_RAM.popDefer, WR_POPWAIT: WK_RAM.popWait,
      WR_POPSHOWN: WK_RAM.popShown, WR_POPGAP: WK_RAM.popGap,
    };
    for (const [k, v] of Object.entries(ram)) expect(WK_RAM.base + eq[k]!, k).toBe(v);
    expect(eq.WR_SIZE).toBe(WK_RAM.size);
    const block = DS_LAYOUT.modules.weaponPerKill!.ram[0]!;
    expect(block.start).toBe(WK_RAM.base);
    expect(block.endExclusive - block.start).toBe(WK_RAM.size);
    // the QoL routine reads the copy at +0, +8 and +0x10: none of the module's other fields may sit there
    const copy = [WK_RAM.mirror, WK_RAM.mirror + 8, WK_RAM.mirror + 0x10];
    for (const [k, v] of Object.entries(ram)) if (k !== 'WR_MIRROR') expect(copy.includes(v), k).toBe(false);
    // the two u16 popup fields (0x20, 0x22) end before the accessory byte of the copy (0x24)
    expect([WK_RAM.popWait + 1, WK_RAM.popShown + 1].every((a) => !copy.includes(a))).toBe(true);
    // DisplayPickup drops messages while GlobalFlags & 0x3000200: the module waits for the same bits (R2V-POPUP-DROPPED)
    expect(eq.WK_GF_NOMSG).toBe(0x3000200);
    expect(eq.WK_POPUP_MAX_WAIT).toBeGreaterThanOrEqual(300);
    expect(WK_RAM.mirror + 0x10).toBeLessThan(block.endExclusive);
    expect(eq.WK_GYM_FAKEKILL).toBe(0x24); // gym.asm GR_FAKEKILL (mailbox fakeKill), src/engines/diamond/mods/gym.ts GYM_RAM.fakeKill
    // the armor's name waits this many frames after the weapon's (the game's HUD box shows one message for 240)
    expect(eq.WK_POPUP_GAP).toBe(wkModule.WK_POPUP_GAP);
    expect(eq.WK_POPUP_GAP).toBeLessThan(240);
  });

  it('the template: frame hook 6, one block in its own slot, no vanilla site, only its own RAM and the gym fakeKill counter', () => {
    expect(t.frameHook).toEqual({ index: DS_LAYOUT.modules.weaponPerKill!.hook, label: 'wk_frame' });
    expect(Object.keys(t.templates)).toEqual(['wk_code']);
    expect(t.expect).toEqual({});
    const slot = DS_LAYOUT.modules.weaponPerKill!.rom[0]!;
    const code = t.templates.wk_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(optsAddr()).toBe(slot.start);
    expect(parseInt(t.symbols.wk_opts_end!, 16) - parseInt(t.symbols.wk_opts!, 16)).toBe(WK_OPT.size);
    const holes = [...code.hex.matchAll(/\{(u32|bl)\(([^)]+)\)\}/g)].map((m) => m[2]!);
    expect(holes.length).toBe(code.holes);
    for (const h of holes) {
      if (h.startsWith('dsram+')) {
        const a = 0x0203f000 + parseInt(h.slice(6), 16);
        // its two blocks: the weapon's (and the shared state) and, since 2026-10-24, the armor consumer's
        const own = DS_LAYOUT.modules.weaponPerKill!.ram.some((r) => a >= r.start && a < r.endExclusive);
        // 0x0203F000 = the core state (epoch, read only); 0x0203F0A4 = gym RAM + 0x24 (mailbox fakeKill, read only)
        expect(own || a === 0x0203f000 || a === 0x0203f0a4, h).toBe(true);
      } else expect(h.startsWith('ds:weaponPerKill.') || h.startsWith('ds:core.'), h).toBe(true);
    }
    // vanilla addresses stay literal: EquipInitialItems, DisplayPickup, the weapon/string tables, the Init_Player
    // immediates, EquippedWeapon (0x02013268, read at a resync)
    for (const lit of [0x0804b26d, 0x0800ef99, 0x08505d3c, 0x08506734, 0x08014576, 0x0801457e, 0x08014586, 0x0201311c, 0x0200037e, 0x0200042c, 0x03000200, 0x02013268]) {
      const le = [lit & 255, (lit >>> 8) & 255, (lit >>> 16) & 255, lit >>> 24].map((x) => x.toString(16).padStart(2, '0')).join('');
      expect(code.hex, lit.toString(16)).toContain(le);
    }
    // a resync by boss / roll keeps the weapon Soma holds as the last one given, like the armor (the site owner's
    // decision of 2026-10-24): wk_resync_last runs for both consumers, with no check of the option block's address
    // before its mode test (push {r4, r5, lr}; ldrb r5, [r6, #WO_MODE]; cmp r5, #WKM_KILL)
    const flat = code.hex.replace(/\{[^}]*\}/g, '00000000');
    const at = (label: string) => (parseInt(t.symbols[label]!, 16) - parseInt(code.site.slice(3), 16)) * 2;
    expect(flat.slice(at('wk_resync_last'), at('wk_resync_last') + 12)).toBe(['30b5', (0x7800 | (WK_OPT.mode << 6) | (6 << 3) | 5).toString(16).match(/../g)!.reverse().join(''), '002d'].join(''));
    expect(asm).toMatch(/\n {2}bl {3}wk_resync_last\n/);
  });

  it('the registry: every parameter the engine reads exists with the decided defaults', () => {
    const def = dsMod('weaponPerKill')!;
    const p = Object.fromEntries(def.params.map((x) => [x.id, x]));
    // parameters keep their positions (the link codec); countGraham appended 2026-10-21, excludeOp and atkFloorPercent
    // retired then (the OP weapons are always left out; the pool keeps vanilla stats, so no attack floor is needed)
    expect(Object.keys(p)).toEqual(['order', 'pool', 'atkFloorPercent', 'mirror', 'countJulius', 'showName', 'sound', 'own', 'excludeOp', 'countGraham']);
    expect([p.own!.default, p.excludeOp!.default, p.countGraham!.default]).toEqual([true, 'auto', true]);
    // order: by boss since 2026-10-24 (the site owner's decision; by kill number before)
    expect([p.order!.default, p.pool!.default, p.atkFloorPercent!.default, p.mirror!.default, p.countJulius!.default]).toEqual(['byBoss', 'starter', 50, true, true]);
    expect(p.order!.kind === 'choice' && p.order!.choices.map((c) => c.value)).toEqual(['byKill', 'byBoss', 'roll']);
    expect(Object.entries(p).filter(([, x]) => x.retired).map(([k]) => k)).toEqual(['atkFloorPercent', 'excludeOp']);
    expect(p.countGraham!.label).toBe('Graham counts as a kill');
    expect(def.modules).toEqual(['weaponPerKill']);
    expect(weaponPerKill.implemented).toBe(true);
    expect(DS_MOD_IMPLS.find((m) => m.id === 'weaponPerKill')).toBe(weaponPerKill);
  });
});

// ------------------------------------------------------------------------------------------------ pure helpers
describe('New weapon at every boss kill: pool, tables and the option block', () => {
  it('the counted bosses: every boss but Chaos (Julius and Graham by option, both on by default); the masks of the design', () => {
    expect(killMask(true)).toBe(0x9c77);
    expect(killMask(true, true)).toBe(0x9c77);
    expect(killMask(false)).toBe(0x9c73);
    expect(killMask(true, false)).toBe(0x9c76);
    expect(killMask(false, false)).toBe(0x9c72);
    expect(countedBosses(true).map((b) => b.id)).toEqual(['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'headhunter', 'death', 'legion', 'balore', 'julius', 'graham']);
    expect(countedBosses(false)).toHaveLength(9);
    expect(countedBosses(true, false).map((b) => b.id)).not.toContain('graham');
    expect(countedBosses(false, false)).toHaveLength(8);
  });

  it('Fuse tiers: startweap picks the tier (Vanilla or unknown -> LowMid); escalate and any', () => {
    expect(FUSE_WEAPON_TIERS.RandLowMid).toHaveLength(17);
    expect(FUSE_WEAPON_TIERS.RandMid).toHaveLength(13);
    expect(FUSE_WEAPON_TIERS.RandHighTop).toHaveLength(21);
    expect(FUSE_WEAPON_TIERS.RandTop).toHaveLength(11);
    expect(FUSE_WEAPON_TIERS.RandAny).toHaveLength(59);
    for (const t of Object.values(FUSE_WEAPON_TIERS)) for (const w of t) expect(w >= 0 && w < WEAPON_COUNT).toBe(true);
    expect(starterTier(undefined)).toBe('RandLowMid');
    expect(starterTier({ seed: 1, options: { startweap: 'Vanilla' } as Any })).toBe('RandLowMid');
    expect(starterTier({ seed: 1, options: { startweap: 'RandTop' } as Any })).toBe('RandTop');
    expect([0, 3, 4, 6, 7, 9, 12].map((k) => scheduleTier('escalate', k, 'RandMid'))).toEqual(['RandLowMid', 'RandLowMid', 'RandMid', 'RandMid', 'RandHighTop', 'RandHighTop', 'RandHighTop']);
    expect(scheduleTier('starter', 5, 'RandMid')).toBe('RandMid');
    expect(scheduleTier('any', 0, 'RandMid')).toBe('RandAny');
    expect(ESCALATE).toHaveLength(10);
  });

  it('rollSequence: no weapon twice while the tier lasts, never twice in a row, only allowed weapons, deterministic', () => {
    const ok = (w: number) => w !== 0x05 && w % 7 !== 0;
    for (let seed = 0; seed < 30; seed++) {
      const a = rollSequence(10, () => 'RandLowMid', ok, dsRng('weaponPerKill/kills', seed));
      const b = rollSequence(10, () => 'RandLowMid', ok, dsRng('weaponPerKill/kills', seed));
      expect(a).toEqual(b);
      for (const w of a) expect(FUSE_WEAPON_TIERS.RandLowMid.includes(w as never) && ok(w)).toBe(true);
      expect(new Set(a).size).toBe(10); // 14 allowed in the tier: no repeat
    }
    // a tier of 3 allowed weapons over 10 kills: repeats, never twice in a row
    const few = (w: number) => [0x01, 0x02, 0x06].includes(w);
    const s = rollSequence(10, () => 'RandLowMid', few, dsRng('x', 1));
    expect(new Set(s.slice(0, 3)).size).toBe(3);
    for (let i = 1; i < s.length; i++) expect(s[i]).not.toBe(s[i - 1]);
    // nothing allowed in the tier: any allowed weapon (twice in a row only when it is the only one); nothing at all: keep
    expect(rollSequence(2, () => 'RandTop', (w) => w === 0x01, dsRng('x', 2))).toEqual([0x01, 0x01]);
    expect(rollSequence(3, () => 'RandTop', () => false, dsRng('x', 3))).toEqual([0xff, 0xff, 0xff]);
  });

  it('poolFilter: starter, QoL bans, OP list and the attack floor against the clean ROM', () => {
    const clean = syntheticRom();
    const fin = clean.slice();
    // Fuse cut weapon 0x06 to 40 % and weapon 0x09 to exactly 50 %
    fin[wkModule.WEAPON_TABLE + 0x06 * 28 + 0x0a - GBA] = Math.floor((10 + 6) * 0.4);
    fin[wkModule.WEAPON_TABLE + 0x09 * 28 + 0x0a - GBA] = (10 + 9) / 2 | 0;
    const f = poolFilter({ rom: fin, cleanRom: clean, starter: 0x01, bans: [0x02], excludeOp: true, atkFloorPercent: 50 });
    expect(f.reason(0x01)).toBe('starter');
    expect(f.reason(0x02)).toBe('banned');
    expect(f.reason(0x19)).toBe('op');
    expect(f.reason(0x06)).toBe('weak');
    expect(f.reason(0x09)).toBe('weak'); // 9 of 19 is below 50 %
    expect(f.reason(0x05)).toBe(null);
    expect(f.weak.map((x) => x[0])).toEqual([0x06, 0x09]);
    expect(f.atkChecked).toBe(true);
    const none = poolFilter({ rom: fin, starter: 0x01, bans: [], excludeOp: false, atkFloorPercent: 50 });
    expect(none.atkChecked).toBe(false);
    expect(none.ok(0x06)).toBe(true);
    expect(poolFilter({ rom: fin, starter: 0x01, bans: [], excludeOp: false, atkFloorPercent: 50, statsVanilla: true }).atkChecked).toBe(true);
    expect(poolFilter({ rom: fin, cleanRom: clean, starter: 0x01, bans: [], excludeOp: false, atkFloorPercent: 0 }).ok(0x06)).toBe(true);
    expect(OP_WEAPONS).toEqual([0x19, 0x1a, 0x24, 0x18, 0x11, 0x27, 0x39]);
  });

  it('the option block encodes as weapon_kill.asm reads it', () => {
    const b = wkOptionBlock({ order: 'byKill', own: true, showName: true, sound: false, mirror: true, test: true, mask: 0x9c77, soundId: 0xb7, kill: [1, 2, 3], boss: [], pool: [7, 8] });
    expect(b).toHaveLength(WK_OPT.size);
    expect(b[0]).toBe(WK_FLAG.on | WK_FLAG.own | WK_FLAG.text | WK_FLAG.mirror | WK_FLAG.test);
    expect(b[1]).toBe(0);
    expect(b[2]).toBe(0); // the pool counts only in roll mode
    expect([u16(b, 4), u16(b, 6)]).toEqual([0x9c77, 0xb7]);
    expect([...b.slice(8, 20)]).toEqual([1, 2, 3, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
    expect([...b.slice(0x14, 0x24)].every((x) => x === 0xff)).toBe(true);
    const r = wkOptionBlock({ order: 'roll', own: false, showName: false, sound: true, mirror: false, test: false, mask: 0x9c73, soundId: 0, kill: [], boss: [], pool: [7, 8] });
    expect([r[0], r[1], r[2], r[0x24], r[0x25], r[0x26]]).toEqual([WK_FLAG.on | WK_FLAG.sound, 2, 2, 7, 8, 0xff]);
    expect(WK_PICKUP_SOUND).toBe(0xb7);
  });

  it('findGearResetLiteral: exactly the routine head the QoL patch assembles, inside the given range', () => {
    const rom = syntheticRom({ gearReset: [0x08113ef4] });
    expect(findGearResetLiteral(rom, QOL_POOL)).toEqual([0x08113f14]);
    // a stray 0x08014576 word without the routine head is ignored; a second routine is found too
    rom.set([0x76, 0x45, 0x01, 0x08], 0x08114000 - GBA);
    expect(findGearResetLiteral(rom, QOL_POOL)).toEqual([0x08113f14]);
    plantGearReset(rom, 0x08114100);
    expect(findGearResetLiteral(rom, QOL_POOL)).toEqual([0x08113f14, 0x08114120]);
    expect(findGearResetLiteral(syntheticRom(), QOL_POOL)).toEqual([]);
  });

  it('gameString decodes Fuse\'s element glyphs', () => {
    const rom = syntheticRom();
    const p = 0x08600000;
    rom.set([1, 0, ...Buffer.from('L Trident', 'latin1'), 0x8a, 0x2b, 6, 10], p - GBA);
    expect(gameString(rom, 123)).toBe('L Trident (water)+');
    expect(readWeapons(rom)[1]).toEqual({ id: 1, name: 'W1', atk: 11 });
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('New weapon at every boss kill: the engine on a synthetic ROM', () => {
  it('writes the core, hook 6, its slot, the header and the credit text, and nothing else (no QoL: no mirror, a note)', () => {
    const rom = syntheticRom({ starter: 0x05 });
    const r = diamondLayer.apply(rom, wkOn(), { seed: 7, cleanRom: rom });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'header', 'weaponPerKill']);
    expect(changedOutside(rom, r.rom, allowedRanges())).toEqual([]);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4 * 6)).toBe((DS + parseInt(DS_TEMPLATES.weaponPerKill!.symbols.wk_frame!, 16)) | 1);
    for (let i = 0; i < 16; i++) if (i !== 6) expect(u32(r.rom, table + 4 * i), `hook ${i}`).toBe(0);
    // the kill table: all 12 entries (10 kills in a game; the gym can kill more, round-2 review R2V-GYM-INDEX-OVERFLOW)
    // from Fuse's LowMid tier (no Fuse settings), minus the starter, from the mod's own stream
    const ok = (w: number) => w !== 0x05;
    const kill = rollSequence(WK_KILL_SLOTS, () => 'RandLowMid', ok, dsRng('weaponPerKill/kills', 7));
    expect(kill.slice(0, 10)).toEqual(rollSequence(10, () => 'RandLowMid', ok, dsRng('weaponPerKill/kills', 7)));
    expect(new Set(kill).size).toBe(12);
    expect([...readOpts(r.rom)]).toEqual([
      ...wkOptionBlock({ order: 'byKill', own: true, showName: true, sound: true, mirror: false, test: false, mask: 0x9c77, soundId: WK_PICKUP_SOUND, kill, boss: [], pool: [] }),
    ]);
    expect(kill.includes(0x05)).toBe(false);
    expect(r.spoiler).toContain(`  Weapons per boss kill (by kill number, Fuse starting-weapon tier LowMid, Julius and Graham count): ${kill.slice(0, 10).map((w, i) => `${i + 1} W${w} (ATK ${10 + w})`).join(', ')}`);
    // a production build does not list the gym-only entries 11 and 12
    expect(r.spoiler.some((l) => l.includes('kills past the'))).toBe(false);
    expect(r.spoiler).toContain('  Weapons per boss kill: starting weapon W5 excluded; OP weapons never given: W25, W26, W36, W24, W17, W39, W57; the QoL gear reset (if any) keeps the ROM starter; owned, name shown, pickup sound');
    // no Fuse settings: no weapon stat shuffle, nothing to restore; the pool is spelled out
    expect(r.spoiler.some((l) => l.startsWith('  Weapons per boss kill: pool of 16 (vanilla stats: no weapon stat shuffle): W1 (ATK 11), W2 (ATK 12),'))).toBe(true);
    expect(r.spoiler.some((l) => l.startsWith('  Not in effect: New weapon at every boss kill: "the QoL gear reset returns to the newest weapon" needs the QoL gear reset'))).toBe(true);
    expect(r.credits).toEqual([
      'dacoyaqi: the CopperSoul QoL gear reset this builds on',
      'Xanthus: the safe moment to swap a weapon (no swing in progress), from the attack shuffle of Aria of Sorrow Reprise (idea only; our own code)',
    ]);
    expect(r.warnings).toEqual([]);
  });

  it('the tables come from the mod\'s own stream: other mods never change them, the seed does', () => {
    const rom = syntheticRom();
    const tables = new Set<string>();
    for (let seed = 0; seed < 12; seed++) {
      const a = diamondLayer.apply(rom, wkOn(), { seed });
      const b = diamondLayer.apply(rom, setDiamondModEnabled(setDiamondModEnabled(wkOn(), 'chaosDvd', true), 'chaosDesperation', true), { seed });
      expect([...readOpts(a.rom)]).toEqual([...readOpts(b.rom)]);
      tables.add(readOpts(a.rom).slice(8, 18).join(','));
    }
    expect(tables.size).toBe(12);
  });

  it('every parameter reaches the option block: by boss, escalate, Julius not counted, roll, name/sound off', () => {
    const rom = syntheticRom({ starter: 0x22 });
    const byBoss = diamondLayer.apply(rom, wkOn({ order: 'byBoss', pool: 'escalate', countJulius: false, showName: false, sound: false }), { seed: 3, cleanRom: rom });
    const o = readOpts(byBoss.rom);
    expect([o[0], o[1], u16(o, 4)]).toEqual([WK_FLAG.on | WK_FLAG.own, WK_MODE.byBoss, 0x9c73]);
    const bosses = countedBosses(false);
    const seq = rollSequence(9, (k) => scheduleTier('escalate', k, 'RandLowMid'), (w) => w !== 0x22 && !OP_WEAPONS.includes(w), dsRng('weaponPerKill/bosses', 3));
    for (let bit = 0; bit < 16; bit++) {
      const i = bosses.findIndex((b) => b.flagBit === bit);
      expect(o[WK_OPT.boss + bit], `bit ${bit}`).toBe(i >= 0 ? seq[i] : 0xff);
    }
    expect([...o.slice(WK_OPT.kill, WK_OPT.kill + 12)].every((x) => x === 0xff)).toBe(true);
    expect(byBoss.spoiler.some((l) => l.includes('by boss, escalating tiers (kills 1-4 LowMid, 5-7 Mid, 8+ HighTop), Graham counts, Julius does not count): Creaking Skull W'))).toBe(true);
    expect(byBoss.spoiler.some((l) => l.includes('OP weapons never given:') && l.includes('not added') === false && l.endsWith('owned, no name, silent'))).toBe(true);
    const roll = createDiamondLayer({ impls: DS_MOD_IMPLS.map((m) => (m.id === 'gym' ? { ...m, apply: () => undefined } : m)) }).apply(
      rom,
      setDiamondModEnabled(wkOn({ order: 'roll', pool: 'any' }), 'gym', true),
      { seed: 3, test: true },
    );
    const ro = readOpts(roll.rom);
    // any weapon but the starter and the seven OP weapons (always left out since 2026-10-21)
    expect([ro[0]! & WK_FLAG.test, ro[1], ro[2]]).toEqual([WK_FLAG.test, WK_MODE.roll, 51]);
    expect([...ro.slice(WK_OPT.pool, WK_OPT.pool + 51)]).toEqual(FUSE_WEAPON_TIERS.RandAny.filter((w) => w !== 0x22 && !OP_WEAPONS.includes(w)));
    expect(roll.spoiler.some((l) => l.includes('test build: the gym mailbox fakeKill grants the next weapon'))).toBe(true);
  });

  it('the kill table has all 12 entries; a test build lists the gym-only ones (round-2 review R2V-GYM-INDEX-OVERFLOW)', () => {
    // the module takes kill number k mod 12 (k = kills since the last load, never moved by the gym's stage masks), so
    // every entry must hold a weapon: before the fix entries past the counted bosses were 0xFF ("keep") and a tester's
    // 11th and 12th gym kill gave nothing
    const rom = syntheticRom({ starter: 0x05 });
    const impls = DS_MOD_IMPLS.map((m) => (m.id === 'gym' ? { ...m, apply: () => undefined } : m));
    const cases: [Record<string, unknown>, number][] = [[{}, 10], [{ countJulius: false }, 9], [{ countJulius: false, countGraham: false }, 8]];
    for (const [params, n] of cases) {
      const t = createDiamondLayer({ impls }).apply(rom, setDiamondModEnabled(wkOn(params), 'gym', true), { seed: 11, test: true });
      const p = diamondLayer.apply(rom, wkOn(params), { seed: 11 });
      const kill = [...readOpts(t.rom).slice(WK_OPT.kill, WK_OPT.kill + WK_KILL_SLOTS)];
      expect(kill).toEqual(rollSequence(WK_KILL_SLOTS, () => 'RandLowMid', (w) => w !== 0x05 && !OP_WEAPONS.includes(w), dsRng('weaponPerKill/kills', 11)));
      expect([...readOpts(p.rom).slice(WK_OPT.kill, WK_OPT.kill + WK_KILL_SLOTS)], 'production: the same table').toEqual(kill);
      expect(kill.every((w) => w < WEAPON_COUNT)).toBe(true);
      expect(new Set(kill).size).toBe(WK_KILL_SLOTS);
      expect(t.spoiler).toContain(
        `  Weapons per boss kill (test build): kills past the ${n}th through the gym continue with ${kill.slice(n).map((w, i) => `${n + i + 1} W${w} (ATK ${10 + w})`).join(', ')}, then from 1 again`,
      );
      expect(p.spoiler.some((l) => l.includes('kills past the'))).toBe(false);
      expect(t.warnings.concat(p.warnings).some((w) => w.includes('leave no weapon'))).toBe(false);
    }
    // nothing allowed at all: every entry "keep", one warning (the gym-only entries do not add another)
    const all = diamondLayer.apply(syntheticRom(), wkOn({ pool: 'starter', mirror: false }), { seed: 1, qol: { ...applyQolPreset('CopperSoul'), equipmentBans: { weapons: FUSE_WEAPON_TIERS.RandAny.filter((w) => w !== 0), armor: [] } } as QolSettings });
    expect([...readOpts(all.rom).slice(WK_OPT.kill, WK_OPT.kill + WK_KILL_SLOTS)].every((w) => w === 0xff)).toBe(true);
    expect(all.warnings.filter((w) => w.includes('leave no weapon'))).toHaveLength(1);
  });

  it('Fuse settings pick the tier; QoL bans and the OP list are left out; a cut attack comes back (no attack floor)', () => {
    const clean = syntheticRom({ starter: 0x0b });
    const fin = clean.slice();
    for (const w of [0x0c, 0x0d]) fin[wkModule.WEAPON_TABLE + w * 28 + 0x0a - GBA] = 1;
    const qol = { ...applyQolPreset('CopperSoul'), enableBossKillGearReset: false, equipmentBans: { weapons: [0x0f, 0x10], armor: [] } } as QolSettings;
    const fuse = { seed: 9, options: { startweap: 'RandHighTop', weaponstat: 'Random' } as Any };
    const r = diamondLayer.apply(fin, wkOn({ mirror: false }), { seed: 9, cleanRom: clean, fuse, qol });
    const kill = [...readOpts(r.rom).slice(WK_OPT.kill, WK_OPT.kill + 10)];
    for (const w of kill) {
      expect(FUSE_WEAPON_TIERS.RandHighTop.includes(w as never), String(w)).toBe(true);
      expect([0x0b, 0x0f, 0x10, ...OP_WEAPONS].includes(w)).toBe(false);
    }
    // the two weapons Fuse cut to ATK 1 stay in the pool, with their vanilla attack back
    expect([readWeapons(r.rom)[0x0c]!.atk, readWeapons(r.rom)[0x0d]!.atk]).toEqual([22, 23]);
    expect(r.spoiler.some((l) => l.includes('Fuse starting-weapon tier HighTop'))).toBe(true);
    expect(r.spoiler.some((l) => l.includes('QoL weapon bans excluded: W15, W16') && l.includes('OP weapons never given: W25, W26, W36, W24, W17, W39, W57'))).toBe(true);
    expect(r.spoiler.some((l) => l.includes("(Fuse's weapon stat shuffle undone for 2: W12 (was W12, ATK 1 -> 22), W13 (was W13, ATK 1 -> 23))"))).toBe(true);
    expect(r.writes.filter((w) => w.owner === 'weaponPerKill' && w.start < DS).map((w) => [w.start, w.endExclusive])).toEqual([
      [wkModule.WEAPON_TABLE + 0x0c * 28 + 0x0a, wkModule.WEAPON_TABLE + 0x0c * 28 + 0x0b],
      [wkModule.WEAPON_TABLE + 0x0d * 28 + 0x0a, wkModule.WEAPON_TABLE + 0x0d * 28 + 0x0b],
    ]);
    // no clean ROM and a stat shuffle: a warning, nothing restored; weaponstat Vanilla: nothing to restore, no warning
    const nc = diamondLayer.apply(fin, wkOn(), { seed: 9, fuse, qol: null });
    expect(nc.warnings.some((w) => w.includes("Fuse's weapon stat shuffle ran, but without the clean ROM"))).toBe(true);
    expect(readWeapons(nc.rom)[0x0c]!.atk).toBe(1);
    const vanillaStats = diamondLayer.apply(fin, wkOn(), { seed: 9, fuse: { seed: 9, options: { startweap: 'RandHighTop' } as Any }, qol: null });
    expect(vanillaStats.warnings).toEqual([]);
    expect(vanillaStats.spoiler.some((l) => l.includes('(vanilla stats: no weapon stat shuffle)'))).toBe(true);
  });

  it('the mirror: the one QoL literal is re-pointed to the RAM copy; none or two with the gear reset on: refused', () => {
    const qol = { ...applyQolPreset('CopperSoul'), enableBossKillGearReset: true } as QolSettings;
    const rom = syntheticRom({ starter: 0x05, gearReset: [0x08113ef4] });
    const r = diamondLayer.apply(rom, wkOn(), { seed: 1, cleanRom: rom, qol });
    expect(u32(r.rom, 0x08113f14 - GBA)).toBe(WK_RAM.mirror);
    expect(readOpts(r.rom)[0]! & WK_FLAG.mirror).toBe(WK_FLAG.mirror);
    expect(changedOutside(rom, r.rom, allowedRanges(0x08113f14))).toEqual([]);
    expect(r.writes.some((w) => w.owner === 'weaponPerKill' && w.start === 0x08113f14 && w.endExclusive === 0x08113f18)).toBe(true);
    expect(r.spoiler.some((l) => l.includes('the QoL gear reset returns to the newest weapon (literal 0x08113F14 -> RAM 0x0203F354)'))).toBe(true);
    // unknown QoL settings (applyDiamond on a finished ROM): the pattern decides
    const u = diamondLayer.apply(rom, wkOn(), { seed: 1, cleanRom: rom });
    expect(u32(u.rom, 0x08113f14 - GBA)).toBe(WK_RAM.mirror);
    // mirror off: the literal stays
    const off = diamondLayer.apply(rom, wkOn({ mirror: false }), { seed: 1, cleanRom: rom, qol });
    expect(u32(off.rom, 0x08113f14 - GBA)).toBe(START_WEAPON_IMM);
    expect(readOpts(off.rom)[0]! & WK_FLAG.mirror).toBe(0);
    // gear reset on, but the routine is missing or doubled: refused before anything is returned
    for (const g of [[], [0x08113ef4, 0x08114100]]) {
      const bad = syntheticRom({ gearReset: g });
      let err: unknown = null;
      try {
        diamondLayer.apply(bad, wkOn(), { seed: 1, qol });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(DiamondError);
      expect((err as DiamondError).code).toBe('MOD_PRECHECK');
      expect((err as DiamondError).message).toContain(`found ${g.length} times`);
    }
    // gear reset off in the QoL settings: no write even though the routine is there
    const noReset = diamondLayer.apply(rom, wkOn(), { seed: 1, qol: { ...qol, enableBossKillGearReset: false } });
    expect(u32(noReset.rom, 0x08113f14 - GBA)).toBe(START_WEAPON_IMM);
  });

  it('parameters own / countGraham (registry; a link from before they existed reads their defaults); excludeOp is retired: OP never given', () => {
    expect(dsMod('weaponPerKill')!.params.map((p) => p.id)).toEqual(expect.arrayContaining(['own', 'excludeOp', 'countGraham']));
    const rom = syntheticRom();
    const lines: string[] = [];
    const written: number[][] = [];
    const api = (params: Record<string, unknown>) =>
      ({
        id: 'weaponPerKill',
        def: dsMod('weaponPerKill'),
        params: { order: 'byKill', pool: 'any', atkFloorPercent: 0, mirror: false, countJulius: true, showName: true, sound: true, ...params },
        input: rom,
        rom,
        ctx: { seed: 4 },
        layout: DS_LAYOUT,
        testBuild: false,
        rng: (sub?: string) => dsRng(`weaponPerKill/${sub}`, 4),
        writeAt: (_m: string, _l: string, _o: number, b: ArrayLike<number>) => written.push([...Array.from(b)]),
        writeU32: () => undefined,
        write: () => undefined,
        spoiler: (l: string) => lines.push(l),
        warn: () => undefined,
        note: () => undefined,
      }) as Any;
    weaponPerKill.apply(api({}));
    weaponPerKill.apply(api({ own: false, excludeOp: 'off', countGraham: false }));
    expect(written[0]![0]! & WK_FLAG.own).toBe(WK_FLAG.own);
    expect(written[1]![0]! & WK_FLAG.own).toBe(0);
    // countGraham missing (an old link): Graham counts; off: bit 0 leaves the mask and the spoiler lists one kill less
    // (the table itself always holds 12 weapons: the gym can kill more bosses than a game counts)
    expect([u16(Uint8Array.from(written[0]!), WK_OPT.mask), u16(Uint8Array.from(written[1]!), WK_OPT.mask)]).toEqual([0x9c77, 0x9c76]);
    for (const w of written) expect(w.slice(WK_OPT.kill, WK_OPT.kill + WK_KILL_SLOTS).every((x) => x < WEAPON_COUNT)).toBe(true);
    const listed = (l: string) => (l.split('): ')[1] ?? '').split(/, (?=\d+ )/).length;
    expect(lines.filter((l) => l.startsWith('Weapons per boss kill (by kill number')).map(listed)).toEqual([10, 9]);
    for (const w of written) expect(w.slice(WK_OPT.kill, WK_OPT.kill + 12).some((x) => OP_WEAPONS.includes(x)), 'an OP weapon in the table').toBe(false);
    expect(lines.filter((l) => l.includes('OP weapons never given')).length).toBe(2);
    expect(lines.some((l) => l.includes('Julius and Graham count)'))).toBe(true);
    expect(lines.some((l) => l.includes('Julius counts, Graham does not count)'))).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ vanilla restore
describe('New weapon at every boss kill: the pool keeps vanilla stats after Fuse\'s weapon stat shuffle (synthetic ROM)', () => {
  const le = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
  const at = (b: Uint8Array, a: number, n: number) => [...b.slice(a - GBA, a - GBA + n)];
  /** A clean ROM with weapon icons as the game has them: ids from 1 (tile id - 1), sheet 1 at the vanilla address, ids
   *  0x41..0x7A (the vanilla range), Handgun (55) and Silver Gun (56) sharing one icon. */
  const cleanWithIcons = (starter: number) => {
    const clean = syntheticRom({ starter });
    const sheet = 0x081c7e04;
    clean.set(le(sheet), wkModule.ICON_SHEET_TABLE + 4 - GBA);
    for (let w = 0; w < WEAPON_COUNT; w++) clean[wkModule.WEAPON_TABLE + w * 28 + 2 - GBA] = 0x41 + (w <= 55 ? w : w - 1);
    for (let a = sheet + 4; a < sheet + 4 + 0x2000; a++) clean[a - GBA] = (a * 7) & 255;
    return clean;
  };
  /** What Fuse's shuffle leaves on weapon w: attack, element (water) and heavy bits, a rebuilt name, a recoloured icon
   *  (not for Silver Gun, which shares Handgun's: Fuse skips its icon too). */
  const shuffle = (clean: Uint8Array, fin: Uint8Array, w: number, atk: number) => {
    const s = wkModule.weaponDataSites(clean, w);
    fin[s.record + 0x0a - GBA] = atk;
    fin[s.record + 0x10 - GBA]! |= 0x04;
    fin[s.record + 0x11 - GBA]! |= 0x20;
    const p = 0x0870e000 + w * 16;
    fin.set([1, 0, ...Buffer.from(`H W${w}+`, 'latin1'), 6, 10], p - GBA);
    fin.set(le(p), s.namePtr - GBA);
    if (w !== 56) for (const t of s.iconTiles) for (let i = 0; i < 64; i += 5) fin[t + i - GBA]! ^= 0x11;
  };
  const fuse = (startweap: string) => ({ seed: 3, options: { startweap, weaponstat: 'Random' } as Any });

  it('weaponDataSites: the record, the name pointer from the item string table, the icon tile (id - 1) and its two halves', () => {
    const clean = cleanWithIcons(0x12);
    const s = wkModule.weaponDataSites(clean, 0x05);
    expect(s.record).toBe(wkModule.WEAPON_TABLE + 5 * 28);
    expect(s.namePtr).toBe(wkModule.EN_STRING_TABLE + (123 + 5) * 4);
    expect(s.icon).toBe(0x46);
    // tile 0x45 of sheet 1: row (0x45 & 63) >> 3 = 0, column 5
    expect(s.iconTiles).toEqual([0x081c7e04 + 4 + 5 * 64, 0x081c7e04 + 4 + 5 * 64 + 512]);
    for (let w = 0; w < WEAPON_COUNT; w++) {
      const t = wkModule.weaponDataSites(clean, w).iconTiles;
      const r = DS_LAYOUT.owned.weaponIcons!;
      expect(t[0] >= r.start && t[1] + 64 <= r.endExclusive, `icon of ${w} in the owned range`).toBe(true);
    }
  });

  it('pool weapons and the starter get the clean ROM\'s attack, element / heavy bits, name and icon; nothing else changes', () => {
    const clean = cleanWithIcons(0x12);
    const fin = clean.slice();
    // LowMid pool: Baselard 0x01 and Whip Sword 0x05; the starter Broadsword 0x12 (weaponstat Random changed it too);
    // outside the pool: Gram 0x07 (Mid), Silver Gun 0x38 (Mid, Handgun's icon); shopprice changed Baselard's price
    for (const [w, atk] of [[0x01, 1], [0x05, 60], [0x12, 99], [0x07, 3], [0x38, 70]] as const) shuffle(clean, fin, w, atk);
    fin.set(le(12345), wkModule.WEAPON_TABLE + 0x01 * 28 + 4 - GBA);
    const r = diamondLayer.apply(fin, wkOn({ mirror: false }), { seed: 3, cleanRom: clean, fuse: fuse('RandLowMid'), qol: null });
    for (const w of [0x01, 0x05, 0x12]) {
      const s = wkModule.weaponDataSites(clean, w);
      expect(at(r.rom, s.record + 0x0a, 1), `ATK ${w}`).toEqual(at(clean, s.record + 0x0a, 1));
      expect(at(r.rom, s.record + 0x10, 2), `attribute bits ${w}`).toEqual(at(clean, s.record + 0x10, 2));
      expect(u32(r.rom, s.namePtr - GBA), `name ${w}`).toBe(u32(clean, s.namePtr - GBA));
      for (const t of s.iconTiles) expect(at(r.rom, t, 64), `icon ${w}`).toEqual(at(clean, t, 64));
      expect(readWeapons(r.rom)[w]).toEqual(readWeapons(clean)[w]);
    }
    // the price shopprice wrote stays; Gram and Silver Gun (not in the pool) and Fuse's rebuilt names stay as Fuse left them
    expect(u32(r.rom, wkModule.WEAPON_TABLE + 0x01 * 28 + 4 - GBA)).toBe(12345);
    for (const w of [0x07, 0x38]) {
      const s = wkModule.weaponDataSites(clean, w);
      expect(at(r.rom, s.record, 28), `record ${w}`).toEqual(at(fin, s.record, 28));
      expect(u32(r.rom, s.namePtr - GBA)).toBe(u32(fin, s.namePtr - GBA));
      for (const t of s.iconTiles) expect(at(r.rom, t, 64)).toEqual(at(fin, t, 64));
    }
    expect(at(r.rom, 0x0870e000, 0x400)).toEqual(at(fin, 0x0870e000, 0x400));
    // only the allocation and the restored fields changed
    const restored = r.writes.filter((w) => w.owner === 'weaponPerKill' && w.start < DS).map((w) => [w.start, w.endExclusive] as [number, number]);
    expect(changedOutside(fin, r.rom, [...allowedRanges(), ...restored])).toEqual([]);
    for (const [a, e] of restored) {
      const inside = (o: { start: number; endExclusive: number }) => a >= o.start && e <= o.endExclusive;
      expect(inside(DS_LAYOUT.owned.weaponTable!) || inside(DS_LAYOUT.owned.weaponNames!) || inside(DS_LAYOUT.owned.weaponIcons!), a.toString(16)).toBe(true);
    }
    const line = r.spoiler.find((l) => l.startsWith('  Weapons per boss kill: vanilla stats, names and icons for the 16 weapons of the pool and the starting weapon'))!;
    expect(line).toContain("(Fuse's weapon stat shuffle undone for 3: W1 (was H W1+, ATK 1 -> 11, icon), W5 (was H W5+, ATK 60 -> 15, icon), W18 (was H W18+, ATK 99 -> 28, icon))");
    expect(line).toContain('pool: W1 (ATK 11), W2 (ATK 12), W5 (ATK 15),');
    // the kill table line shows the restored names and attack
    const kill = [...readOpts(r.rom).slice(WK_OPT.kill, WK_OPT.kill + 10)];
    expect(r.spoiler.find((l) => l.includes('(by kill number,'))).toContain(kill.map((w, i) => `${i + 1} W${w} (ATK ${10 + w})`).join(', '));
  });

  it('a shared icon (Handgun / Silver Gun) is restored only when every weapon that shows it is in the pool', () => {
    const clean = cleanWithIcons(0x12);
    const fin = clean.slice();
    for (const [w, atk] of [[0x37, 2], [0x38, 70]] as const) shuffle(clean, fin, w, atk);
    const icon = wkModule.weaponDataSites(clean, 0x38).iconTiles;
    expect(icon).toEqual(wkModule.weaponDataSites(clean, 0x37).iconTiles);
    // escalating tiers: Silver Gun (Mid) is in the pool, Handgun is not: stats and name restored, the icon kept
    const esc = diamondLayer.apply(fin, wkOn({ mirror: false, pool: 'escalate' }), { seed: 3, cleanRom: clean, fuse: fuse('RandLowMid'), qol: null });
    expect(readWeapons(esc.rom)[0x38]).toEqual(readWeapons(clean)[0x38]);
    expect(readWeapons(esc.rom)[0x37]).toEqual(readWeapons(fin)[0x37]);
    for (const t of icon) expect(at(esc.rom, t, 64)).toEqual(at(fin, t, 64));
    expect(esc.spoiler.some((l) => l.includes('shared icon left as Fuse made it: W56'))).toBe(true);
    // any weapon: both are in the pool, the icon is restored once
    const any = diamondLayer.apply(fin, wkOn({ mirror: false, pool: 'any' }), { seed: 3, cleanRom: clean, fuse: fuse('RandLowMid'), qol: null });
    for (const w of [0x37, 0x38]) expect(readWeapons(any.rom)[w]).toEqual(readWeapons(clean)[w]);
    for (const t of icon) expect(at(any.rom, t, 64)).toEqual(at(clean, t, 64));
    expect(any.spoiler.some((l) => l.includes('shared icon'))).toBe(false);
  });

  it('vanillaRestorePlan: a name whose vanilla text was edited in place keeps its pointer; unchanged weapons write nothing', () => {
    const clean = cleanWithIcons(0x12);
    const fin = clean.slice();
    shuffle(clean, fin, 0x05, 60);
    // another patch edited Whip Sword's vanilla string in place
    const vptr = u32(clean, wkModule.weaponDataSites(clean, 0x05).namePtr - GBA);
    fin[vptr + 2 - GBA] = 'X'.charCodeAt(0);
    const plan = wkModule.vanillaRestorePlan(fin, clean, [0x01, 0x05]);
    expect(plan.nameKept).toEqual([0x05]);
    expect(plan.changes.map((c) => [c.id, c.atk, c.attr, c.name, c.icon])).toEqual([[0x05, true, true, false, true]]);
    expect(wkModule.vanillaRestorePlan(clean, clean, [0x01, 0x05, 0x12]).writes).toEqual([]);
    expect(wkModule.fuseShuffledWeapons(undefined)).toBe(false);
    expect(wkModule.fuseShuffledWeapons({ seed: 1, options: { weaponstat: 'Vanilla' } as Any })).toBe(false);
    expect(wkModule.fuseShuffledWeapons({ seed: 1, options: { weaponstat: 'RandomExcludeStarter' } as Any })).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('New weapon at every boss kill on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  const qolEngine = createQolEngine();
  const cache = new Map<string, Uint8Array>();

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
  });

  const gen = async (s: CombinedSettings) => {
    const key = sha1(Buffer.from(JSON.stringify(s)));
    let r = cache.get(key);
    if (!r) {
      r = (await generateCombined(clean, s, { fuse, qol: qolEngine }, { identity, diamondTest: true })).rom;
      cache.set(key, r);
    }
    return r;
  };

  /** Every kill-table weapon passes the pool rules on the final ROM and has its vanilla name and attack. */
  const checkPool = (rom: Uint8Array, s: CombinedSettings, kill: number[], tier: readonly number[]) => {
    const starter = startingWeapon(rom);
    const fin = readWeapons(rom);
    const van = readWeapons(clean);
    const bans = s.qol?.equipmentBans.weapons ?? [];
    for (const w of kill) {
      expect(w, 'a weapon').toBeLessThan(WEAPON_COUNT);
      expect(tier.includes(w), `${w} in the tier`).toBe(true);
      expect(w).not.toBe(starter);
      expect(bans.includes(w)).toBe(false);
      expect(OP_WEAPONS.includes(w)).toBe(false);
      expect(fin[w], `${fin[w]!.name} ATK ${fin[w]!.atk}: vanilla ${van[w]!.name} ATK ${van[w]!.atk}`).toEqual(van[w]);
    }
    expect(new Set(kill).size).toBe(kill.length);
  };
  /** The bytes the vanilla restore may write for these weapons (record +0x0A, +0x10..0x11, name pointer, icon halves). */
  const restoreRanges = (ids: Iterable<number>): [number, number][] =>
    [...ids].flatMap((w) => {
      const x = wkModule.weaponDataSites(clean, w);
      return [
        [x.record + 0x0a, x.record + 0x0b],
        [x.record + 0x10, x.record + 0x12],
        [x.namePtr, x.namePtr + 4],
        ...x.iconTiles.map((t) => [t, t + 64] as [number, number]),
      ] as [number, number][];
    });
  /** The weapons the engine restores: the schedule's tiers minus the exclusions, the drawn ones, the ROM starter. */
  const poolOf = (base: Uint8Array, s: CombinedSettings, tiers: readonly (keyof typeof FUSE_WEAPON_TIERS)[], kill: number[]) => {
    const filt = poolFilter({ rom: base, starter: startingWeapon(base), bans: s.qol?.equipmentBans.weapons ?? [], excludeOp: true, atkFloorPercent: 0 });
    return new Set([...tiers.flatMap((t) => FUSE_WEAPON_TIERS[t].filter(filt.ok)), ...kill.filter((w) => w < WEAPON_COUNT), startingWeapon(base)]);
  };
  /** Pool weapons as in the clean ROM (attack, element / heavy bits, name pointer, icon); every other weapon as in base. */
  const checkRestore = (base: Uint8Array, ds: Uint8Array, pool: Set<number>) => {
    let fuseChanged = 0;
    for (let w = 0; w < WEAPON_COUNT; w++) {
      const x = wkModule.weaponDataSites(clean, w);
      const shared = pool.has(w) && (w === 55 || w === 56) && !(pool.has(55) && pool.has(56));
      const want = pool.has(w) ? clean : base;
      const rec = (b: Uint8Array) => [b[x.record + 0x0a - GBA], u16(b, x.record + 0x10 - GBA) & 0x21fe];
      expect(rec(ds), `record of ${w}`).toEqual(rec(want));
      expect(u32(ds, x.namePtr - GBA), `name of ${w}`).toBe(u32(want, x.namePtr - GBA));
      for (const t of x.iconTiles) expect([...ds.slice(t - GBA, t - GBA + 64)], `icon of ${w}`).toEqual([...(shared ? base : want).slice(t - GBA, t - GBA + 64)]);
      // the rest of every record (price, class, ...) as Fuse left it
      expect([...ds.slice(x.record - GBA, x.record - GBA + 0x0a)]).toEqual([...base.slice(x.record - GBA, x.record - GBA + 0x0a)]);
      if (pool.has(w) && (rec(base).join() !== rec(clean).join() || u32(base, x.namePtr - GBA) !== u32(clean, x.namePtr - GBA))) fuseChanged++;
    }
    // Fuse's rebuilt weapon names stay in place (unused for the pool weapons)
    expect(sha1(ds.slice(0x0870e000 - GBA, 0x0870f000 - GBA))).toBe(sha1(base.slice(0x0870e000 - GBA, 0x0870f000 - GBA)));
    return fuseChanged;
  };

  it('the clean ROM: only the allocation changes; the table is the LowMid tier minus the Knife', () => {
    const r = diamondLayer.apply(clean, wkOn(), { seed: 777, cleanRom: clean });
    expect(changedOutside(clean, r.rom, allowedRanges())).toEqual([]);
    expect(u32(r.rom, 0x043104)).toBe((DS + parseInt(DS_TEMPLATES.core!.symbols.ds_dispatch!, 16)) | 1);
    const kill = [...readOpts(r.rom).slice(WK_OPT.kill, WK_OPT.kill + 10)];
    expect(kill).toEqual(rollSequence(10, () => 'RandLowMid', (w) => w !== 0, dsRng('weaponPerKill/kills', 777)));
    expect(r.spoiler[1]).toContain('1 Cutall (ATK 20), 2 Spear (ATK 17)');
    expect(findGearResetLiteral(clean, QOL_POOL)).toEqual([]);
    // DiamondSoul off / on with this mod off: the input itself
    expect(diamondLayer.apply(clean, { enabled: true }, { seed: 777 }).rom).toBe(clean);
  });

  const variants: { name: string; preset: string; order?: CombinedSettings['order']; qol?: boolean; seed: number; params?: Record<string, unknown>; literal: number | null; tier: keyof typeof FUSE_WEAPON_TIERS; shuffled: boolean }[] = [
    { name: 'CopperSoul2026 + QoL, Fuse first (area rando, dead-end boss shuffle, weapon stats)', preset: 'CopperSoul2026', order: 'fuse-then-qol', seed: 777, literal: 0x08113f14, tier: 'RandLowMid', shuffled: true },
    { name: 'CopperSoul2026 + QoL, QoL first', preset: 'CopperSoul2026', order: 'qol-then-fuse', seed: 424242, literal: 0x08113f14, tier: 'RandLowMid', shuffled: true },
    { name: 'CopperSoul2026 without QoL (no mirror)', preset: 'CopperSoul2026', qol: false, seed: 5, literal: null, tier: 'RandLowMid', shuffled: true },
    { name: 'IronSoul + QoL IronSoul (weapon bans), any weapon', preset: 'IronSoul', seed: 4242, params: { pool: 'any' }, literal: 0x08113f48, tier: 'RandAny', shuffled: false },
    { name: 'CopperSoul2024 + QoL, Julius not counted', preset: 'CopperSoul2024', seed: 31337, params: { countJulius: false }, literal: 0x08113f14, tier: 'RandLowMid', shuffled: false },
    { name: 'CopperSoul2026 + QoL, Graham not counted', preset: 'CopperSoul2026', seed: 99, params: { countGraham: false }, literal: 0x08113f14, tier: 'RandLowMid', shuffled: true },
    { name: 'Fuse DoorAllBosses (door randomizer), no QoL', preset: 'fuse:DoorAllBosses', seed: 9999, literal: null, tier: 'RandLowMid', shuffled: false },
  ];
  for (const v of variants) {
    it(`${v.name}: only the allocation, the markers, the QoL literal and the restored pool fields change; the pool rules hold`, async () => {
      const s = plainPreset(v.preset);
      s.fuse.seed = v.seed;
      if (v.order) s.order = v.order;
      if (v.qol === false) s.qol = null;
      const base = await gen({ ...s, diamond: null });
      const d = wkOn(v.params ?? {});
      const ds = await gen({ ...s, diamond: d });
      // the QoL literal: found by pattern in the QoL output, re-pointed only with the QoL gear reset
      const hits = findGearResetLiteral(base, QOL_POOL);
      expect(hits).toEqual(v.literal === null ? [] : [v.literal]);
      const o0 = readOpts(ds);
      const n0 = 10 - (v.params?.countJulius === false ? 1 : 0) - (v.params?.countGraham === false ? 1 : 0);
      const pool = poolOf(base, s, v.tier === 'RandAny' ? ['RandAny'] : [starterTier(s.fuse)], [...o0.slice(WK_OPT.kill, WK_OPT.kill + WK_KILL_SLOTS)]);
      expect(changedOutside(base, ds, [...allowedRanges(v.literal), ...restoreRanges(pool)])).toEqual([]);
      // Fuse's weapon stat shuffle (CopperSoul 2026) changed some pool weapons; the restore gives them back their vanilla
      // stats, name and icon; every other weapon stays as Fuse made it
      expect(wkModule.fuseShuffledWeapons(s.fuse)).toBe(v.shuffled);
      const fuseChanged = checkRestore(base, ds, v.shuffled ? pool : new Set());
      if (v.shuffled) expect(fuseChanged, 'pool weapons Fuse had changed').toBeGreaterThan(0);
      if (v.literal !== null) {
        expect(u32(base, v.literal - GBA)).toBe(START_WEAPON_IMM);
        expect(u32(ds, v.literal - GBA)).toBe(WK_RAM.mirror);
      }
      const o = readOpts(ds);
      const n = n0;
      expect(u16(o, WK_OPT.mask)).toBe(killMask(v.params?.countJulius !== false, v.params?.countGraham !== false));
      const kill = [...o.slice(WK_OPT.kill, WK_OPT.kill + n)];
      checkPool(ds, s, kill, FUSE_WEAPON_TIERS[v.tier]);
      // the entries past the counted kills (only the gym reaches them): weapons of the same pool, never "keep"
      const extra = [...o.slice(WK_OPT.kill + n, WK_OPT.kill + WK_KILL_SLOTS)];
      for (const w of extra) expect(w < WEAPON_COUNT && pool.has(w) && w !== startingWeapon(base), String(w)).toBe(true);
      expect(o[0]! & WK_FLAG.mirror).toBe(v.literal === null ? 0 : WK_FLAG.mirror);
      // the same table from the mod's stream as the engine computes it (Fuse's tier, the final ROM's starter/stats)
      const filt = poolFilter({ rom: base, starter: startingWeapon(base), bans: s.qol?.equipmentBans.weapons ?? [], excludeOp: true, atkFloorPercent: 0 });
      expect([...kill, ...extra]).toEqual(rollSequence(WK_KILL_SLOTS, () => (v.tier === 'RandAny' ? 'RandAny' : starterTier(s.fuse)), filt.ok, dsRng('weaponPerKill/kills', v.seed)));
      if (s.qol?.equipmentBans.weapons.length) for (const w of s.qol.equipmentBans.weapons) expect(kill.includes(w)).toBe(false);
      const res = await generateCombined(clean, { ...s, diamond: d }, { fuse, qol: qolEngine }, { identity, diamondTest: true });
      const lines = res.spoiler.split('\n');
      const first = lines.find((l) => l.startsWith('  Weapons per boss kill (by kill number'))!;
      const names = readWeapons(ds);
      expect(first).toContain(kill.map((w, i) => `${i + 1} ${names[w]!.name} (ATK ${names[w]!.atk})`).join(', '));
      expect(lines.some((l) => l.startsWith('  Weapons per boss kill: starting weapon '))).toBe(true);
      expect(res.filename).toMatch(/_\(ds\)\.gba$/);
      expect(lines.some((l) => l.includes('dacoyaqi: the CopperSoul QoL gear reset this builds on'))).toBe(true);
    });
  }

  for (const order of ['qol-then-fuse', 'fuse-then-qol'] as const) {
    it(`the DiamondSoul ruleset (${order}): the pool and the starter keep vanilla stats, names and icons; every other weapon as Fuse made it`, async () => {
      const s = plainPreset('DiamondSoul');
      s.order = order;
      s.fuse.seed = 31337;
      s.palette = 'vanilla'; // the preset sets Symphony of the Colors (2026-10-22); no palette engine here
      expect(s.fuse.options.weaponstat).toBe('RandomExcludeStarter');
      const kaizo = (await import('../src/engines/diamond/relinkAdapter')) as Any;
      const tar = path.join(ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
      if (fs.existsSync(tar)) kaizo.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
      else s.diamond = setDiamondModEnabled(s.diamond!, 'kaizoGraham', false);
      const base = await gen({ ...s, diamond: null });
      const ds = await gen(s);
      const o = readOpts(ds);
      // by boss since 2026-10-24 (the ruleset takes the weapon's defaults): one weapon per counted boss, from the
      // mod's bosses stream; the kill table stays empty
      expect(o[WK_OPT.mode]).toBe(WK_MODE.byBoss);
      expect([...o.slice(WK_OPT.kill, WK_OPT.kill + WK_KILL_SLOTS)].every((x) => x === 0xff)).toBe(true);
      const bosses = countedBosses(true, true);
      const perBoss = bosses.map((b) => o[WK_OPT.boss + b.flagBit]!);
      expect(u16(o, WK_OPT.mask)).toBe(0x9c77); // Julius and Graham count
      const pool = poolOf(base, s, ['RandLowMid'], perBoss);
      checkPool(ds, s, perBoss, FUSE_WEAPON_TIERS.RandLowMid);
      const filt = poolFilter({ rom: base, starter: startingWeapon(base), bans: s.qol?.equipmentBans.weapons ?? [], excludeOp: true, atkFloorPercent: 0 });
      expect(perBoss).toEqual(rollSequence(bosses.length, () => 'RandLowMid', filt.ok, dsRng('weaponPerKill/bosses', 31337)));
      expect(checkRestore(base, ds, pool)).toBeGreaterThan(0);
      for (const w of pool) expect(readWeapons(ds)[w], String(w)).toEqual(readWeapons(clean)[w]);
      // the OP weapons are never in the pool (and banned by the IronSoul QoL anyway)
      for (const w of OP_WEAPONS) expect(pool.has(w)).toBe(false);
      const res = await generateCombined(clean, s, { fuse, qol: qolEngine }, { identity, diamondTest: true });
      const lines = res.spoiler.split('\n');
      const names = readWeapons(ds);
      expect(lines).toContain(`  Weapons per boss kill (by boss, Fuse starting-weapon tier LowMid, Julius and Graham count): ${bosses.map((b, i) => `${b.name} ${names[perBoss[i]!]!.name} (ATK ${names[perBoss[i]!]!.atk})`).join(', ')}`);
      expect(lines.some((l) => l.startsWith(`  Weapons per boss kill: vanilla stats, names and icons for the ${pool.size - 1} weapons of the pool and the starting weapon (Fuse's weapon stat shuffle undone for `))).toBe(true);
      // the ruleset's armor per kill (2026-10-24) is in the same ROM: its own lines
      expect(lines.some((l) => l.startsWith('  Armor per boss kill (by boss, Fuse starting-armor tier Low, Julius and Graham count): Creaking Skull '))).toBe(true);
    }, 120_000);
  }

  it('the gym routes of the registry exist in the final ROM (Creaking Skull, Julius, Graham)', async () => {
    const s = plainPreset('CopperSoul2026');
    s.fuse.seed = 777;
    const rom = await gen({ ...s, diamond: null });
    const targets = findGymTargets(rom);
    for (const b of dsMod('weaponPerKill')!.gymTargets) expect(targets.some((t) => t.id === b && t.room !== null), b).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('New weapon at every boss kill in the headless emulator (tools/emu)', () => {
  it('a gym fight: the killed boss gives the seed\'s weapon; the QoL reset first returns to the mirror', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-wk-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const roms = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/weaponPerKill-roms.mjs')).href)) as Any;
      const diamond = { DS_LAYOUT, DS_TEMPLATES };
      const d = setDiamondModEnabled(wkOn(), 'gym', true);
      // the vanilla map (no QoL)
      const r = diamondLayer.apply(clean, d, { seed: 777, cleanRom: clean, test: true });
      const vFile = path.join(dir, 'wk-vanilla.gba');
      fs.writeFileSync(vFile, r.rom);
      fs.writeFileSync(path.join(dir, 'wk-vanilla.json'), JSON.stringify({ variant: 'vanilla', seed: 777, fuse: null, spoiler: r.spoiler, targets: findGymTargets(clean), expect: roms.expectations(wkModule, diamond, r.rom) }));
      // CopperSoul2026 + QoL (the gear reset and the mirror)
      const fuseEngine = await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
      const s = plainPreset('CopperSoul2026');
      s.fuse.seed = 777;
      s.diamond = d;
      const g = await generateCombined(clean, s, { fuse: fuseEngine, qol: createQolEngine() }, { identity: identifyRom(clean), diamondTest: true });
      const cFile = path.join(dir, 'wk-cs2026.gba');
      fs.writeFileSync(cFile, g.rom);
      fs.writeFileSync(
        path.join(dir, 'wk-cs2026.json'),
        JSON.stringify({ variant: 'cs2026', seed: 777, fuse: { gearReset: true }, spoiler: g.spoiler.split('\n'), targets: findGymTargets(g.rom), expect: roms.expectations(wkModule, diamond, g.rom) }),
      );
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/weaponPerKill-smoke.mjs')).href)) as Any;
      const rep = await smoke.runWeaponSmoke({ rom: [vFile, cFile], out: dir });
      for (const run of rep.runs) {
        expect(run.emulator?.result, run.rom).toBe('ok');
        for (const k of run.kills) expect({ rom: run.rom, target: k.target, checks: k.checks, error: k.error }).toEqual({ rom: run.rom, target: k.target, checks: expect.objectContaining({ granted: true, expectedWeapon: true, exactlyOneGrant: true }), error: undefined });
        expect(run.kills.every((k: Any) => k.pass), run.rom).toBe(true);
        expect(run.ram?.checks).toEqual(expect.objectContaining({ loadResyncs: true, twoBitsAdopted: true, ramKillGrants: true, gymEditAdopted: true }));
        expect(Object.values(run.ram?.checks ?? { none: false }).every(Boolean), run.rom).toBe(true);
        // Graham on the good path (his soul check satisfied): the grant comes after his event, never the credits
        expect(run.kills.find((k: Any) => k.target === 'graham')?.checks, run.rom).toMatchObject({ goodPathNoCredits: true, goodPathNoBadEndingWarp: true, grantInThroneRoom: true });
        expect(run.fake?.pass).toBe(true);
      }
      // with the QoL gear reset the weapon goes to the mirror first (ROM starter, then the first kill's weapon)
      const cs = rep.runs.find((x: Any) => x.rom === 'wk-cs2026');
      expect(cs.kills.map((k: Any) => k.checks.qolResetFirst)).toEqual([true, true, true]);
      expect(rep.pass).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);

  it('the DiamondSoul ruleset with the gym: five bosses through the gym in a row give five different weapons (play-test 2026-10-20)', async () => {
    // Regression: the gym's "go" sets BossFlags to the target's stage mask (the four early bosses: 0), and the kill
    // index came from BossFlags alone, so each of the first four bosses gave table [0] (the user got "H Onikiri" four
    // times). The module now continues from its own next index (WR_NEXTK) when the flags lost bits without a reload.
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const out = process.env.AOS_EMU_OUT;
    const mk = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-wkseq-'));
      } catch {
        return null;
      }
    };
    const dir = (out && fs.existsSync(out) ? mk(out) : null) ?? mk(os.tmpdir())!;
    try {
      const roms = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/weaponPerKill-roms.mjs')).href)) as Any;
      const s = plainPreset('DiamondSoul');
      s.fuse.seed = 2026;
      s.palette = 'vanilla'; // the preset sets Symphony of the Colors (2026-10-22); no palette engine here
      // the weapon by kill number (the ruleset's default until 2026-10-24: this is the kill-number regression), the
      // ruleset's armor by boss beside it
      let d = setDiamondParam(setDiamondParam(setDiamondModEnabled(s.diamond!, 'gym', true), 'gym', 'god', true), 'weaponPerKill', 'order', 'byKill');
      const tar = path.join(ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
      if (fs.existsSync(tar)) ((await import('../src/engines/diamond/relinkAdapter')) as Any).addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
      else d = setDiamondModEnabled(d, 'kaizoGraham', false);
      s.diamond = d;
      const fuseEngine = await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
      const g = await generateCombined(clean, s, { fuse: fuseEngine, qol: createQolEngine() }, { identity: identifyRom(clean), diamondTest: true });
      const file = path.join(dir, 'wk-ruleset.gba');
      fs.writeFileSync(file, g.rom);
      const exp = roms.expectations(wkModule, { DS_LAYOUT, DS_TEMPLATES }, g.rom);
      fs.writeFileSync(path.join(dir, 'wk-ruleset.json'), JSON.stringify({ variant: 'ruleset', seed: 2026, fuse: { gearReset: true }, spoiler: g.spoiler.split('\n'), targets: findGymTargets(g.rom), expect: exp }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/weaponPerKill-smoke.mjs')).href)) as Any;
      const plan = 'creakingSkull:gymseq,manticore:gymseq,greatArmor:gymseq,bigGolem:gymseq,headhunter:gymseq';
      const rep = await smoke.runWeaponSmoke({ rom: [file], out: dir, plan });
      const run = rep.runs[0];
      expect(run.emulator?.result).toBe('ok');
      for (const k of run.kills) expect({ target: k.target, pass: k.pass, error: k.error, checks: k.checks }).toMatchObject({ target: k.target, pass: true, error: undefined });
      // the four early bosses start at BossFlags 0 (the gym's early mask), Headhunter at 0x9C00 (the mid mask)
      expect(run.seq.flagsBefore).toEqual(['0x0000', '0x0000', '0x0000', '0x0000', '0x9C00']);
      expect(run.seq.indices).toEqual([0, 1, 2, 3, 4]);
      expect(run.seq.weapons).toEqual(exp.kill.slice(0, 5));
      expect(new Set(run.seq.weapons).size).toBe(5);
      // every weapon handed out has its vanilla name and attack (the pool keeps vanilla stats)
      const van = readWeapons(clean);
      for (const w of run.seq.weapons as number[]) expect(readWeapons(g.rom)[w]).toEqual(van[w]);
      // the QoL gear reset at each kill returned the weapon of the kill before (the mirror follows the sequence)
      expect(run.kills.map((k: Any) => k.checks.qolResetFirst)).toEqual([true, true, true, true, true]);
      const parts = { seq: run.seq.pass, ram: run.ram?.pass, fake: run.fake?.pass, report: rep.pass };
      expect(parts, JSON.stringify({ seq: run.seq, ram: run.ram, fake: run.fake }).slice(0, 3000)).toEqual({ seq: true, ram: true, fake: true, report: true });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
