// DiamondSoul Plus or minus speed (mod "enemySpeed", docs/DIAMONDSOUL-DESIGN.md 3.8) and the shared speed module:
//   * the module (src-asm/diamond/enemySpeed): the BL at 0x08000B96 and its EXPECT, the trampoline, the option block
//     layout the engine writes (equal to SPC_* of speed.asm), no frame hook;
//   * the rolls: per enemy type from its own stream (independent of the other types and of every other mod), the
//     profiles' shares and tiers (2026-10-22: faster 125..150 %, until then 115/120/125 %; slower 75..50 % in 5 % steps;
//     the same seed and profile still roll the same types faster / slower, with the same slower tiers), never-rolled types,
//     no boss-only type (the retired "bosses are rolled too" switch is ignored); the four shared boss types (Creaking
//     Skull, Manticore, Great Armor, Big Golem) are rolled once per type for their common enemies and their boss (class
//     flag sharedBoss: the boss after the warm-up of the boss gate), with the tag in the type's one name; the third play
//     test's per-copy name call (0x0806BAA6, trampoline 0x08107558, French entries 0x781-0x784) is retired;
//   * the 20-frame phase masks (asm table = engine table), the gate entries (blocked list, whitelist, part guard) and
//     the owner-fixed bits;
//   * the name tags (Fuse's suffix style; Fuse-built names get ",+Sp", vanilla names " +Sp"; one tier; too wide: no
//     comma, then a shorter name; the retired arrow-glyph style becomes text and its links warn);
//   * the engine on a synthetic ROM (what is written where, nothing else);
//   * with AOS_ROM: the EXPECT bytes and the trampoline slot are the clean ROM's; on the clean ROM and on real
//     pipeline outputs (CopperSoul2026 + QoL in both orders = area randomizer + dead-end boss shuffle + enemy-stat
//     names; Fuse AreaExpert alone = boss shuffle, enemy shuffle, random stats, Double Chaos; Fuse Normal = vanilla
//     names) only the module's ranges, the core, the header and the credits change, DiamondSoul never writes a byte
//     Fuse or the QoL changed except the enemy-name pointers it re-points on purpose, the tagged names read back
//     right, and the pipeline names the file _(ds), recomputes the markers and prints the spoiler lines.
//   * THE STACK RULE (2026-11-07, the reboot found live on the site owner's stream): the wrapper's assembled bytes on a
//     Thumb model over every path (each update entered with UpdateEntities' sp, r0 = the entity, r1 = its update; the
//     update counts per frame and the module's counters as documented); with AOS_ROM, nothing can re-enter the wrapper
//     (UpdateEntities' callers' backward call graph, the built ROMs' calls and pointers, Kaizo Graham's linked code);
//     with the emulator, enemySpeed-smoke.mjs depth (a Peeping Eye made the frame's first room entity keeps its
//     stack-local record at UpdateEntities' depth: no reboot), on the speed roll and on Kaizo Graham alone.
// The other emulator tests (movement per tier, every boss unchanged by the roll, names on screen) are
// tools/emu/scripts/enemySpeed-smoke.mjs. Nothing derived from the ROM is written anywhere but the emulator block's
// temporary directory.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolEngine } from '../src/engines/types';
import { DIAMOND_PRESETS, MARKER_TABLE, MARKER_TABLE_LEN, decodeDiamondLink, encodeDiamondLink, generateCombined, identifyRom, normalizeDiamondSettings, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { encodeQolBytes } from '../src/core/qol/codec';
import { dsMod } from '../src/core/diamond/registry';
import { DS_LAYOUT, DS_TEMPLATES, diamondLayer, dsRng, hexBytes } from '../src/engines/diamond/index';
import { addRelinkPatchFile, clearRelinkPatchStore } from '../src/engines/diamond/relinkAdapter';
import {
  BOSS_ONLY_IDS,
  BOSS_TYPE_IDS,
  ENEMY_TABLE,
  GRAHAM_ID,
  KAIZO_FINAL_FORM_CLASS,
  KAIZO_GRAHAM_GATE,
  MINUS,
  MINUS_TIERS,
  PLUS_TIERS,
  SPC_GATE_FLAG,
  SPC_CLASS_FLAG,
  SHARED_BOSS_IDS,
  SHARED_BOSS_WARMUP,
  SPEED_HOOK_INDEX,
  SPEED_RAM,
  NEVER_ROLLED,
  SPC,
  SPC_FLAG,
  SPEED_COMPANIONS,
  SPEED_ENEMY_COUNT,
  SPEED_EXCLUSIONS,
  SPEED_GATES,
  SPEED_PATTERNS,
  SPEED_PROFILES,
  classLabel,
  classForPercent,
  classSpeedPercent,
  eligibleTypes,
  gateBytes,
  enemyNamePointer,
  grahamClass,
  looksFuseBuilt,
  readGameString,
  rollSpeedClasses,
  SPEED_NAME_MAX_PX,
  showText,
  textWidth,
  speedOptionBlock,
  speedTag,
  stringRecord,
  tagName,
  type SpeedProfile,
} from '../src/engines/diamond/mods/enemySpeed';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { ThumbModel } from './helpers/thumb-model';
import { createQolEngine } from '../src/engines/qol/index';
import { DEFAULT_RUNNER } from '../tools/tool-paths.mjs';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(DEFAULT_RUNNER);
const GBA = 0x08000000;
const SITE = 0x08000b96;
const TRAMP = 0x081075b8;
/** The retired per-copy name call of the third play test (never written any more): its site, trampoline, French entries. */
const NAME_SITE = 0x0806baa6;
const NAME_TRAMP = 0x08107558;
const NAME_STRS = 0x0850893c; // string-table entries 0x781-0x784
const T = DS_TEMPLATES.enemySpeed!;
const CONFIG = 0x087b0000 + parseInt(T.symbols.spd_config!, 16);
/** The pointer that holds a rolled type's tagged name: its EN pointer (the shared boss types too: one name per type). */
const tagPointer = (id: number) => enemyNamePointer(id);
const rd32 = (b: Uint8Array, a: number) => (b[a - GBA]! | (b[a - GBA + 1]! << 8) | (b[a - GBA + 2]! << 16) | (b[a - GBA + 3]! << 24)) >>> 0;
const range = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
const L = DS_LAYOUT;
const site = (id: string) => range(L.sites[id]!);
/** Every range a speed build may change. */
const ALLOWED = [
  ...L.modules.enemySpeed!.rom.map(range),
  site('speedCall'),
  range(L.trampolines.speed!),
  range(L.owned.enNamePtrs!),
  ...L.modules.core!.rom.map(range),
  site('frameHook'),
  site('inputStamp'),
  range(L.modules.header!.rom[0]!),
  range(L.modules.credits!.rom[0]!),
];

function speedOn(profile: SpeedProfile = 'mild', more: Record<string, unknown> = {}): DiamondSettings {
  let d = setDiamondModEnabled({ enabled: true }, 'enemySpeed', true);
  d = setDiamondParam(d, 'enemySpeed', 'profile', profile);
  for (const [k, v] of Object.entries(more)) d = setDiamondParam(d, 'enemySpeed', k, v as never);
  return d;
}
const rngFor = (seed: number) => (id: number) => dsRng(`enemySpeed/type/${id}`, seed);

// ------------------------------------------------------------------------------------------------ module
describe('Speed module: template', () => {
  it('no frame hook; BL at 0x08000B96 to the trampoline; EXPECT = the vanilla bl CallFuncInR1', () => {
    expect(T.module).toBe('enemySpeed');
    expect(T.frameHook).toBeNull();
    expect(T.expect.speedcall).toEqual({ site: '0x08000B96', len: 4, hex: 'd9f005fe' }); // bl 0x080DA7A4
    const call = T.templates.speed_call!;
    expect(call.site).toBe('0x08000B96');
    // decode the BL: target = site + 4 + offset
    const b = hexBytes(call.hex);
    const hi = (b[0]! | (b[1]! << 8)) & 0x7ff;
    const lo = (b[2]! | (b[3]! << 8)) & 0x7ff;
    const off = (((hi << 12) | (lo << 1)) << 9) >> 9;
    expect(SITE + 4 + off).toBe(TRAMP);
    expect(T.templates.speed_tramp).toMatchObject({ site: '0x081075B8', len: 8, hex: '004a1047{u32(ds:enemySpeed.spd_entity_call|1)}' });
    expect(L.trampolines.speed).toMatchObject({ start: TRAMP, scratch: 'r2' });
  });

  it('the option block is SPC.size bytes in the module slot; the code fits its slot; the 20-frame masks equal the engine table', () => {
    expect(parseInt(T.symbols.spd_config_end!, 16) - parseInt(T.symbols.spd_config!, 16)).toBe(SPC.size);
    const code = T.templates.speed_code!;
    expect(code.site).toBe('DS+0x4000');
    expect(code.len).toBeLessThanOrEqual(L.modules.enemySpeed!.rom[0]!.endExclusive - L.modules.enemySpeed!.rom[0]!.start);
    // the default block in the template: off, flags spread|boss gate|hook-off, budget 12, hook bit 7, the masks
    const hex = code.hex.replace(/\{[^}]*\}/g, '');
    const def = hexBytes(hex.slice(0, SPC.size * 2));
    expect(def[SPC.enabled]).toBe(0);
    expect(def[SPC.flags]).toBe(SPC_FLAG.spread | SPC_FLAG.bossGate | SPC_FLAG.hookOff);
    expect(def[SPC.budget]).toBe(12);
    expect(def[SPC.hookBit]).toBe(L.modules.enemySpeed!.hook);
    expect(def[SPC.warmup]).toBe(SHARED_BOSS_WARMUP);
    const dv = new DataView(def.buffer, def.byteOffset, def.byteLength);
    expect(Array.from({ length: 21 }, (_, k) => dv.getUint32(SPC.pattern + 4 * k, true))).toEqual([...SPEED_PATTERNS]);
    // k of the 20 phases, evenly spread: +25 % (5) every 4th frame, -50 % (10) every other frame
    SPEED_PATTERNS.forEach((m, k) => expect([...m.toString(2)].filter((c) => c === '1').length, `k ${k}`).toBe(k));
    expect(SPEED_PATTERNS[5]).toBe(0x88888);
    expect(SPEED_PATTERNS[10]).toBe(0xaaaaa);
    expect(SPEED_PATTERNS[20]).toBe(0xfffff);
  });

  it('the retired arrow glyphs are no longer written: no glyph template or EXPECT (the layout sites stay unused)', () => {
    expect(Object.keys(T.templates).sort()).toEqual(['speed_call', 'speed_code', 'speed_tramp']);
    expect(Object.keys(T.expect).sort()).toEqual(['speedcall']);
  });

  it('the per-copy name call of the third play test is retired: no template, no symbol, no layout site or trampoline', () => {
    expect(Object.keys(T.symbols).filter((s) => /name/.test(s))).toEqual([]);
    expect(L.sites.speedNameCall).toBeUndefined();
    expect(L.sites.speedNameStrs).toBeUndefined();
    expect(L.trampolines.speedName).toBeUndefined();
    expect(L.modules.enemySpeed!.sites).toEqual(['speedCall', 'speedGlyphs', 'speedGlyphWidths']);
    expect(L.modules.enemySpeed!.trampolines).toEqual(['speed']);
    // the wrapper follows the option block directly
    expect(parseInt(T.symbols.spd_entity_call!, 16)).toBe(parseInt(T.symbols.spd_config_end!, 16));
    // no other trampoline or site took the freed bytes (0x08107558, the French entries 0x781-0x784) in this layout
    for (const tr of Object.values(L.trampolines)) expect(tr.start >= NAME_TRAMP + 8 || tr.endExclusive <= NAME_TRAMP, `${tr.start.toString(16)}`).toBe(true);
    for (const s of Object.values(L.sites)) expect(s.start >= NAME_STRS + 16 || s.endExclusive <= NAME_STRS, `${s.start.toString(16)}`).toBe(true);
  });

  it('the RAM block holds the open-gate run of the warm-up (speed.asm SPDR_OPENRUN)', () => {
    expect(SPEED_RAM.openRun).toBe(0x24);
    // since 2026-11-07 also the full path's register save area (THE STACK RULE: r4-r7 and lr, never on the stack)
    expect(SPEED_RAM.save).toBe(0x28);
    expect(SPEED_RAM.size).toBe(0x3c);
    expect(L.modules.enemySpeed!.ram[0]!.endExclusive - L.modules.enemySpeed!.ram[0]!.start).toBe(SPEED_RAM.size);
    expect(SPC.warmup).toBe(0x07);
    expect(SHARED_BOSS_WARMUP).toBe(3);
  });
});

// ------------------------------------------------------------------------------------------------ rolls
describe('Speed rolls', () => {
  it('regular enemy types: the boss-only types and the never-rolled types are never changed; the shared four are rolled', () => {
    expect(BOSS_TYPE_IDS).toEqual([...SHARED_BOSS_IDS, ...BOSS_ONLY_IDS]);
    expect(SHARED_BOSS_IDS).toEqual([0x21, 0x36, 0x3c, 0x45]); // Creaking Skull, Manticore, Great Armor, Big Golem
    expect(eligibleTypes()).toHaveLength(SPEED_ENEMY_COUNT - Object.keys(NEVER_ROLLED).length - BOSS_ONLY_IDS.length);
    expect(eligibleTypes()).toHaveLength(101);
    for (const id of BOSS_ONLY_IDS) expect(eligibleTypes()).not.toContain(id);
    for (const id of SHARED_BOSS_IDS) expect(eligibleTypes()).toContain(id);
    const sharedRolled = new Set<number>();
    for (let seed = 0; seed < 50; seed++) {
      for (const p of Object.keys(SPEED_PROFILES) as SpeedProfile[]) {
        const c = rollSpeedClasses(p, rngFor(seed));
        for (const id of [...Object.keys(NEVER_ROLLED).map(Number), ...BOSS_ONLY_IDS]) expect(c[id], `${p} ${id}`).toBe(0);
        for (const id of SHARED_BOSS_IDS) if (c[id]) sharedRolled.add(id);
        // the roll itself never carries the class flag (the option block adds it)
        for (let id = 0; id < SPEED_ENEMY_COUNT; id++) expect(c[id]! & SPC_CLASS_FLAG.sharedBoss).toBe(0);
      }
    }
    expect([...sharedRolled].sort((a, b) => a - b)).toEqual([...SHARED_BOSS_IDS]);
  });

  it('the tiers: faster 125 / 130 / 135 / 140 / 145 / 150 %, slower 75 / 70 / 65 / 60 / 55 / 50 % (k of 20 frames)', () => {
    // 2026-10-22 (the user's "+speed 25 % to 50 % faster"): k = 5..10; until then 115 / 120 / 125 % (k = 3..5)
    expect([...PLUS_TIERS]).toEqual([5, 6, 7, 8, 9, 10]);
    expect([...MINUS_TIERS]).toEqual([0x85, 0x86, 0x87, 0x88, 0x89, 0x8a]);
    expect(PLUS_TIERS.map(classSpeedPercent)).toEqual([125, 130, 135, 140, 145, 150]);
    expect(MINUS_TIERS.map(classSpeedPercent)).toEqual([75, 70, 65, 60, 55, 50]);
    // the module's phase masks cover them (k of 20 phases; the 20-frame cycle and its 21 masks are unchanged)
    for (const k of PLUS_TIERS) expect([...SPEED_PATTERNS[k]!.toString(2)].filter((c) => c === '1').length).toBe(k);
    expect(SPEED_PATTERNS.length).toBe(21);
  });

  it('allplus / allminus give every eligible type 150 % / 50 % speed', () => {
    const p = rollSpeedClasses('allplus', rngFor(1));
    const m = rollSpeedClasses('allminus', rngFor(1));
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
      expect(p[id]).toBe(eligibleTypes().includes(id) ? 0x0a : 0);
      expect(m[id]).toBe(eligibleTypes().includes(id) ? 0x8a : 0);
    }
    expect(SPEED_PROFILES.allplus.text).toBe('allplus (test): every type at 150 % speed');
  });

  it('the 2026-10-22 range change keeps every roll but the faster tier: the same types faster / slower, the same slower tiers', () => {
    // the roll before 2026-10-22 (faster 115 / 120 / 125 %), from the same per-type streams and draws: share first, tier second
    const before = (p: 'mild' | 'wild', seed: number) => {
      const share = SPEED_PROFILES[p];
      const c = new Uint8Array(SPEED_ENEMY_COUNT);
      for (const id of eligibleTypes()) {
        const r = rngFor(seed)(id);
        const draw = r.int(1000);
        if (draw < share.plus) c[id] = [3, 4, 5][r.int(3)]!;
        else if (draw < share.plus + share.minus) c[id] = MINUS_TIERS[r.int(MINUS_TIERS.length)]!;
      }
      return c;
    };
    for (const p of ['mild', 'wild'] as const) {
      for (let seed = 0; seed < 100; seed++) {
        const now = rollSpeedClasses(p, rngFor(seed));
        const old = before(p, seed);
        for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
          if (old[id]! & MINUS) expect(now[id], `${p} ${seed} ${id}`).toBe(old[id]);
          else if (old[id]) expect(PLUS_TIERS, `${p} ${seed} ${id}`).toContain(now[id]);
          else expect(now[id], `${p} ${seed} ${id}`).toBe(0);
        }
      }
    }
    // pinned rolls (the engine's, 2026-10-22): seed 31337 mild, the ruleset's first emulator seed
    const pinned = (seed: number, p: SpeedProfile) => {
      const c = rollSpeedClasses(p, rngFor(seed));
      const ids = (minus: boolean) => [...c.keys()].filter((id) => c[id] && !!(c[id]! & MINUS) === minus).map((id) => [id, c[id]]);
      return { faster: ids(false), slower: ids(true) };
    };
    expect(pinned(31337, 'mild')).toEqual({
      // 19 faster (before: 0x04 0x05 0x03 0x04 0x05 0x03 0x03 0x03 0x05 0x03 0x03 0x05 0x04 0x04 0x04 0x03 0x04 0x05 0x04)
      faster: [
        [0x01, 0x08], [0x02, 0x09], [0x05, 0x06], [0x06, 0x07], [0x07, 0x09], [0x0a, 0x06], [0x0d, 0x05], [0x1f, 0x05], [0x21, 0x09], [0x25, 0x05],
        [0x2c, 0x05], [0x2e, 0x09], [0x37, 0x08], [0x42, 0x08], [0x47, 0x08], [0x58, 0x05], [0x5a, 0x08], [0x62, 0x09], [0x69, 0x07],
      ],
      // 10 slower, unchanged since 2026-10-20
      slower: [[0x12, 0x86], [0x13, 0x89], [0x1c, 0x87], [0x1d, 0x8a], [0x2f, 0x8a], [0x38, 0x89], [0x4e, 0x85], [0x51, 0x87], [0x5c, 0x88], [0x65, 0x85]],
    });
    // Creaking Skull (0x21, the first boss in the ruleset) at 145 % on 31337 mild (125 % before); Manticore (0x36) at
    // 135 % on 26 wild (120 % before)
    expect(rollSpeedClasses('mild', rngFor(31337))[0x21]).toBe(0x09);
    expect(rollSpeedClasses('wild', rngFor(26))[0x36]).toBe(0x07);
  });

  it('profile shares and tiers (500 seeds): mild 15/15 %, wild 25/25 %, every tier of the range used', () => {
    for (const [p, plusShare, minusShare, plusTiers, minusTiers] of [
      ['mild', 0.15, 0.15, PLUS_TIERS, MINUS_TIERS],
      ['wild', 0.25, 0.25, PLUS_TIERS, MINUS_TIERS],
      ['plus', 0.3, 0, PLUS_TIERS, []],
      ['minus', 0, 0.3, [], MINUS_TIERS],
    ] as const) {
      let plus = 0;
      let minus = 0;
      let n = 0;
      const seenPlus = new Set<number>();
      const seenMinus = new Set<number>();
      for (let seed = 0; seed < 500; seed++) {
        const c = rollSpeedClasses(p, rngFor(seed));
        for (const id of eligibleTypes()) {
          n++;
          const v = c[id]!;
          if (!v) continue;
          if (v & MINUS) {
            minus++;
            seenMinus.add(v);
          } else {
            plus++;
            seenPlus.add(v);
          }
        }
      }
      expect(Math.abs(plus / n - plusShare), `${p} plus`).toBeLessThan(0.01);
      expect(Math.abs(minus / n - minusShare), `${p} minus`).toBeLessThan(0.01);
      expect([...seenPlus].sort((a, b) => a - b)).toEqual([...plusTiers]);
      expect([...seenMinus].sort((a, b) => a - b)).toEqual([...minusTiers]);
    }
  });

  it('each type has its own stream; seeds and profiles differ; the same seed gives the same roll', () => {
    const s1 = rollSpeedClasses('mild', rngFor(1));
    const s2 = rollSpeedClasses('mild', rngFor(2));
    expect(Buffer.from(s1).equals(Buffer.from(s2))).toBe(false);
    expect(Buffer.from(rollSpeedClasses('mild', rngFor(1))).equals(Buffer.from(s1))).toBe(true);
    // one type's stream changed: no other type's roll changes
    const other = rollSpeedClasses('mild', (id) => dsRng(`enemySpeed/type/${id}`, id === 0x10 ? 999 : 1));
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) if (id !== 0x10) expect(other[id]).toBe(s1[id]);
  });

  it('labels and the classes of Graham +Speed and Kaizo Graham', () => {
    expect(classLabel(0x05)).toBe('+25%');
    expect(classLabel(0x14)).toBe('+100%');
    expect(classLabel(0x85)).toBe('-25%');
    expect(classLabel(0x8a)).toBe('-50%');
    expect(classSpeedPercent(0x03)).toBe(115);
    expect([25, 50, 75, 100].map(grahamClass)).toEqual([5, 10, 15, 20]);
    expect(classForPercent(25)).toBe(5);
    expect(classForPercent(-80)).toBe(0x8a); // never slower than 50 %
    expect(classForPercent(300)).toBe(20); // never faster than +100 %
  });
});

// ------------------------------------------------------------------------------------------------ option block
describe('Speed option block', () => {
  it('classes, room-wide bits for every boss type, the rule tables, the masks', () => {
    const classes = new Uint8Array(SPEED_ENEMY_COUNT);
    classes[0x01] = 0x04;
    classes[0x0f] = 0x86;
    classes[GRAHAM_ID] = 0x0a;
    const b = speedOptionBlock({ classes, budget: 9 });
    expect(b.length).toBe(SPC.size);
    expect(b[SPC.enabled]).toBe(1);
    expect(b[SPC.budget]).toBe(9);
    expect(b[SPC.flags]).toBe(7);
    expect(b[SPC.hookBit]).toBe(7);
    expect(b[SPC.class + 0x01]).toBe(0x04);
    expect(b[SPC.class + 0x0f]).toBe(0x86);
    expect(b[SPC.class + GRAHAM_ID]).toBe(0x0a);
    // the room-wide rule only for the boss-only types (a shared type's class is never a boss's)
    for (let id = 0; id < 128; id++) expect(!!(b[SPC.roomWide + (id >> 3)]! & (1 << (id & 7))), `room-wide ${id}`).toBe(BOSS_ONLY_IDS.includes(id));
    expect([...b.subarray(SPC.fixed, SPC.fixed + 16)].every((x) => x === 0)).toBe(true);
    const dv = new DataView(b.buffer);
    expect(b[SPC.nexcl]).toBe(SPEED_EXCLUSIONS.length);
    SPEED_EXCLUSIONS.forEach((e, i) => expect(dv.getUint32(SPC.excl + 4 * i, true)).toBe(e.update));
    expect(b[SPC.ncomp]).toBe(SPEED_COMPANIONS.length);
    SPEED_COMPANIONS.forEach((c, i) => {
      expect(dv.getUint32(SPC.comp + 8 * i, true)).toBe(c.update);
      expect(b[SPC.comp + 8 * i + 4]).toBe(c.owner);
      expect(b[SPC.comp + 8 * i + 5]).toBe(c.noHp ? 1 : 0);
    });
    expect(b[SPC.ngate]).toBe(SPEED_GATES.length);
    const graham = SPEED_GATES.findIndex((g) => g.owner === GRAHAM_ID);
    const o = SPC.gate + SPC.gateSize * graham;
    expect([...b.subarray(o, o + 5)]).toEqual([GRAHAM_ID, 3, 0x01, 0xe0, 0xf0]);
    expect(Array.from({ length: 21 }, (_, k) => dv.getUint32(SPC.pattern + 4 * k, true))).toEqual([...SPEED_PATTERNS]);
    // a block without any class is switched off
    expect(speedOptionBlock({ classes: new Uint8Array(SPEED_ENEMY_COUNT), budget: 12 })[SPC.enabled]).toBe(0);
  });

  it('the shared boss types carry the sharedBoss flag (common enemies and boss, the boss after the warm-up); nothing else does', () => {
    const classes = new Uint8Array(SPEED_ENEMY_COUNT);
    classes[0x21] = 0x04;
    classes[0x36] = 0x86;
    classes[0x3c] = 0x05;
    classes[0x01] = 0x04;
    const b = speedOptionBlock({ classes, budget: 12 });
    expect(SPC_CLASS_FLAG.sharedBoss).toBe(0x40);
    expect(b[SPC.warmup]).toBe(SHARED_BOSS_WARMUP);
    expect(speedOptionBlock({ classes, budget: 12, warmup: 0 })[SPC.warmup]).toBe(0);
    // no room-wide bit and no companion for them: their bosses' parts follow the boss's own entity
    for (const id of SHARED_BOSS_IDS) expect(b[SPC.roomWide + (id >> 3)]! & (1 << (id & 7))).toBe(0);
    for (const c of SPEED_COMPANIONS) expect(SHARED_BOSS_IDS).not.toContain(c.owner);
    expect(b[SPC.class + 0x21]).toBe(0x44);
    expect(b[SPC.class + 0x36]).toBe(0xc6);
    expect(b[SPC.class + 0x3c]).toBe(0x45);
    expect(b[SPC.class + 0x45]).toBe(0); // not rolled: no class, no flag
    expect(b[SPC.class + 0x01]).toBe(0x04);
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) if (!SHARED_BOSS_IDS.includes(id)) expect(b[SPC.class + id]! & 0x40, `${id}`).toBe(0);
    // the flag never changes the class itself: k = class & 0x1F, bit 7 = slower
    expect(b[SPC.class + 0x36]! & 0x1f).toBe(6);
    expect(b[SPC.class + 0x36]! & MINUS).toBe(MINUS);
  });

  it("Kaizo Graham's gate: a whitelist of (state 3, sub-state 1) with the part guard; his core keeps its speed", () => {
    expect(gateBytes(KAIZO_GRAHAM_GATE)).toEqual([GRAHAM_ID, 1 | SPC_GATE_FLAG.whitelist | SPC_GATE_FLAG.partGuard, 0x03, 0x01]);
    const classes = new Uint8Array(SPEED_ENEMY_COUNT);
    classes[GRAHAM_ID] = 5;
    const gates = SPEED_GATES.map((g) => (g.owner === GRAHAM_ID ? KAIZO_GRAHAM_GATE : g));
    const b = speedOptionBlock({ classes, budget: 12, gates, ownerFixed: [GRAHAM_ID] });
    const gi = gates.indexOf(KAIZO_GRAHAM_GATE);
    expect([...b.subarray(SPC.gate + SPC.gateSize * gi, SPC.gate + SPC.gateSize * gi + 4)]).toEqual([GRAHAM_ID, 0x61, 3, 1]);
    for (let id = 0; id < 128; id++) expect(!!(b[SPC.fixed + (id >> 3)]! & (1 << (id & 7))), `fixed ${id}`).toBe(id === GRAHAM_ID);
    // the Julius gate stays as it was
    const ji = gates.findIndex((g) => g.owner === 0x6e);
    expect(b[SPC.gate + SPC.gateSize * ji + 1]).toBe(7);
    // a list longer than an entry holds is refused
    expect(() => gateBytes({ owner: 1, allowed: [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6]], whenAbsent: false, what: '' })).toThrow(/too long/);
  });

  it('every companion and exclusion is a Thumb pointer into the game code', () => {
    for (const x of [...SPEED_COMPANIONS, ...SPEED_EXCLUSIONS]) {
      expect(x.update & 1).toBe(1);
      expect(x.update).toBeGreaterThan(0x08000000);
      expect(x.update).toBeLessThan(0x08100000);
    }
  });
});

// ------------------------------------------------------------------------------------------------ names
describe('Speed name tags', () => {
  const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
  it('one tier in Fuse suffix style: +Sp (faster), -Sp (slower); none', () => {
    for (const c of PLUS_TIERS) expect(String.fromCharCode(...speedTag(c, 'text'))).toBe('+Sp');
    for (const c of MINUS_TIERS) expect(String.fromCharCode(...speedTag(c, 'text'))).toBe('-Sp');
    expect(String.fromCharCode(...speedTag(0x14))).toBe('+Sp');
    expect(speedTag(0x04, 'none')).toEqual([]);
    expect(speedTag(0, 'text')).toEqual([]);
  });

  it('recognizes Fuse-built names', () => {
    expect(looksFuseBuilt(str('Zmb -Hp,-At,-Df'))).toBe(true);
    expect(looksFuseBuilt([...str('Bphrn -Df,W-'), 137])).toBe(true);
    expect(looksFuseBuilt([...str('Llth W-'), 0x8b, ...str(',R-'), 0x88, 0x8a])).toBe(true);
    expect(looksFuseBuilt(str('Llth W-,R-'))).toBe(false);
    expect(looksFuseBuilt(str('Killer Mantle'))).toBe(false);
    expect(looksFuseBuilt(str('Bat'))).toBe(false);
    expect(looksFuseBuilt(str('Skeleton Knight'))).toBe(false);
  });

  it('a name too wide for the popup loses the comma before the tag, then letters of its first word; never an arrow', () => {
    const rom = new Uint8Array(0x800000);
    for (let c = 32; c < 256; c++) rom[0x080e2ec1 + 4 * (c - 32) - GBA] = c >= 0x80 ? 8 : 5; // 5 px letters, 8 px element glyphs
    const put = (id: number, text: number[]) => {
      const at = 0x08704000 + id * 64;
      rom.set(stringRecord(text), at - GBA);
      new DataView(rom.buffer).setUint32(enemyNamePointer(id) - GBA, at, true);
    };
    put(1, str('Abcdefghi -Hp,+At')); // 17 letters = 85 px
    put(2, str('Abcdefghij -Hp,+At')); // 90 px
    put(3, str('Abcdefghijklmnop -Hp,+At')); // 120 px
    put(4, str('Abcdefgh -Hp')); // 60 px
    put(5, [...str('Abcdefghij -Hp,+At,-Df,R-'), 0x88, 0x89]); // 2 letters + 15 + 2 glyphs + -Sp = 10 + 75 + 16 + 15 = 116 px
    expect(textWidth(rom, str('Abcdefghij -Hp,+At'))).toBe(90);
    const fit = (id: number, cls: number) => {
      const t = tagName(rom, id, cls, 'text')!;
      expect(t.px).toBeLessThanOrEqual(SPEED_NAME_MAX_PX);
      expect(t.px).toBe(textWidth(rom, t.after));
      expect(t.after.some((c) => c === 147 || c === 148)).toBe(false);
      return [t.fit, t.after.map((c) => (c < 128 ? String.fromCharCode(c) : `<${c}>`)).join(''), t.px];
    };
    expect(fit(4, 0x04)).toEqual(['text', 'Abcdefgh -Hp,+Sp', 80]); // 60 + 5 + 15
    expect(fit(1, 0x04)).toEqual(['tight', 'Abcdefghi -Hp,+At+Sp', 100]); // with the comma 85 + 5 + 15 = 105
    expect(fit(2, 0x04)).toEqual(['shortened', 'Abcdefghi -Hp,+At+Sp', 100]); // without the comma still 105
    expect(fit(3, 0x8a)).toEqual(['shortened', 'Abcdefghi -Hp,+At-Sp', 100]);
    // nothing fits: no tag
    expect(tagName(rom, 5, 0x8a, 'text')).toBeNull();
    expect(tagName(rom, 3, 0x8a, 'text', 30)).toBeNull();
  });

  it('tags a vanilla name with a space and a Fuse-built one with a comma; records are 01 00 .. 06 0A 00 00, 4-aligned', () => {
    const rom = new Uint8Array(0x800000);
    const put = (addr: number, text: number[]) => rom.set(stringRecord(text), addr - GBA);
    const ptr = (id: number, to: number) => new DataView(rom.buffer).setUint32(enemyNamePointer(id) - GBA, to, true);
    put(0x080f6308, str('Bat'));
    ptr(0, 0x080f6308);
    put(0x08704010, str('Zmb -Hp,-At'));
    ptr(1, 0x08704010);
    expect(readGameString(rom, 0x080f6308)).toEqual(str('Bat'));
    const a = tagName(rom, 0, 0x04, 'text')!;
    expect(String.fromCharCode(...a.after)).toBe('Bat +Sp');
    expect(a.fuseBuilt).toBe(false);
    const b = tagName(rom, 1, 0x86, 'text')!;
    expect(String.fromCharCode(...b.after)).toBe('Zmb -Hp,-At,-Sp');
    expect(b.fuseBuilt).toBe(true);
    expect(tagName(rom, 0, 0x04, 'none')).toBeNull();
    expect(tagName(rom, 2, 0x04, 'text')).toBeNull(); // no string there
    expect(a.fit).toBe('text');
    const rec = stringRecord(str('Bat +Sp'));
    expect(rec.length % 4).toBe(0);
    expect(rec.slice(0, 2)).toEqual([1, 0]);
    expect(rec.slice(9, 13)).toEqual([6, 10, 0, 0]);
  });
});

// ------------------------------------------------------------------------------------------------ settings and links
describe('Speed settings and links (2026-10-20 retirements)', () => {
  it('the arrow-glyph tag is retired: never kept (it becomes +Sp / -Sp), never offered, and an old link warns', () => {
    const tag = dsMod('enemySpeed')!.params.find((p) => p.id === 'tag')!;
    expect(tag.kind === 'choice' && tag.choices.map((c) => [c.value, !!c.retired])).toEqual([['text', false], ['glyph', true], ['none', false]]);
    expect(normalizeDiamondSettings(speedOn('wild', { tag: 'glyph' })).mods.enemySpeed.params.tag).toBe('text');
    expect(normalizeDiamondSettings(speedOn('wild', { tag: 'none' })).mods.enemySpeed.params.tag).toBe('none');
    // a link made before: enemySpeed on, profile wild (1), includeBosses true, budget 12, tag glyph (1)
    const old = encodeQolBytes(Uint8Array.from([1, 0, dsMod('enemySpeed')!.code, 5, 1, 1, 1, 24, 1]));
    for (const allowTest of [false, true]) {
      const d = decodeDiamondLink({ ds: '1', dso: old, dsdbg: null }, { allowTest });
      const m = normalizeDiamondSettings(d.settings).mods.enemySpeed;
      expect(m).toEqual({ enabled: true, params: { profile: 'wild', includeBosses: false, budget: 12, tag: 'text' } });
      expect(d.warnings.some((w) => /arrow glyphs are retired/.test(w)), d.warnings.join(' | ')).toBe(true);
      expect(d.warnings.some((w) => /"bosses are rolled too" switch is retired/.test(w)), d.warnings.join(' | ')).toBe(true);
    }
    // a current link round-trips without a warning
    const now = encodeDiamondLink(speedOn('wild'));
    const back = decodeDiamondLink({ ds: '1', dso: now.dso, dsdbg: now.dsdbg });
    expect(back.warnings).toEqual([]);
    expect(normalizeDiamondSettings(back.settings).mods.enemySpeed.params).toEqual({ profile: 'wild', includeBosses: false, budget: 12, tag: 'text' });
  });

  it('texts that say bosses are never rolled name the four shared boss types the roll covers in their fight (registry, test presets)', () => {
    const m = dsMod('enemySpeed')!;
    const speedPresets = DIAMOND_PRESETS.filter((p) => /^speed-/.test(p.id));
    expect(speedPresets.map((p) => p.id).sort()).toEqual(['speed-allminus', 'speed-allplus']);
    const texts = [m.summary, m.description, ...speedPresets.map((p) => p.description)];
    for (const t of texts) {
      // never the bare claim: every boss-related "never rolled" sentence leaves the shared four out explicitly
      expect(t, t).not.toMatch(/(?<!other )bosses are never rolled/i);
      if (/boss(es)? (is|are) never rolled/i.test(t)) expect(t, t).toMatch(/Creaking Skull, Manticore, Great Armor and Big Golem/);
    }
    for (const p of speedPresets) expect(p.description).toMatch(/also in their boss fight; every other boss is never rolled/);
  });

  it('"bosses are rolled too" is retired: always off, whatever the settings say', () => {
    const p = dsMod('enemySpeed')!.params.find((x) => x.id === 'includeBosses')!;
    expect(p).toMatchObject({ kind: 'bool', default: false, retired: expect.stringContaining('"bosses are rolled too" switch is retired') });
    expect(normalizeDiamondSettings(speedOn('mild', { includeBosses: true })).mods.enemySpeed.params.includeBosses).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
/**
 * A blank 8 MiB image with the speed call's and the core's EXPECT bytes, the retired name call's vanilla bytes, the two
 * glyph-width bytes and a name string for every type. It is passed as the clean ROM too: without one, the trampoline
 * slot would be compared with the checksum of the real game's bytes there (layout.json vanillaCrc32), which a synthetic
 * ROM does not have.
 */
function speedSyntheticRom(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  rom.set(hexBytes(T.expect.speedcall!.hex), SITE - GBA);
  // the retired name call's site and French entries hold their vanilla bytes (they must stay so)
  rom.set(hexBytes('a2f7f7ff'), NAME_SITE - GBA);
  rom.set(hexBytes('1c751008347510085075100860751008'), NAME_STRS - GBA);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.framehook!.hex), 0x043104);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.inputstamp!.hex), 0x0009a0);
  rom[0x080e308d - GBA] = 4;
  rom[0x080e3091 - GBA] = 4;
  // a name string for every type
  for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
    const at = 0x080f6000 + id * 16;
    rom.set(stringRecord([...`E${id.toString(16)}`].map((c) => c.charCodeAt(0))), at - GBA);
    new DataView(rom.buffer).setUint32(enemyNamePointer(id) - GBA, at, true);
  }
  return rom;
}

describe('Speed on a synthetic ROM', () => {
  const synthetic = speedSyntheticRom;

  it('mild: the BL, the trampoline, the option block, the tagged names; nothing else outside the core/header/credits', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, speedOn('mild'), { seed: 4242, cleanRom: rom });
    expect([...r.rom.subarray(SITE - GBA, SITE - GBA + 4)]).toEqual([...hexBytes(T.templates.speed_call!.hex)]);
    expect(rd32(r.rom, TRAMP + 4)).toBe((0x087b0000 + parseInt(T.symbols.spd_entity_call!, 16)) | 1);
    expect([...r.rom.subarray(TRAMP - GBA, TRAMP - GBA + 4)]).toEqual([0x00, 0x4a, 0x10, 0x47]);
    const want = rollSpeedClasses('mild', rngFor(4242));
    expect([...r.rom.subarray(CONFIG - GBA + SPC.class, CONFIG - GBA + SPC.class + SPEED_ENEMY_COUNT)]).toEqual([...want]);
    expect(r.rom[CONFIG - GBA + SPC.enabled]).toBe(1);
    expect(r.rom[CONFIG - GBA + SPC.budget]).toBe(12);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    // names: exactly the changed types are re-pointed, into the string block, with the tag (the shared boss types too:
    // their one name is their common enemies' and their boss's)
    const strings = L.modules.enemySpeed!.rom[1]!;
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
      const p = rd32(r.rom, tagPointer(id));
      if (!want[id]) {
        expect(p).toBe(rd32(rom, tagPointer(id)));
        continue;
      }
      expect(p >= strings.start && p < strings.endExclusive).toBe(true);
      expect(String.fromCharCode(...readGameString(r.rom, p)!)).toBe(`E${id.toString(16)} ${want[id]! & MINUS ? '-' : '+'}Sp`);
    }
    // the shared types: the flag in the block; the retired name call and its French entries are never written
    const shared = SHARED_BOSS_IDS.filter((id) => want[id]);
    for (const id of SHARED_BOSS_IDS) expect(r.rom[CONFIG - GBA + SPC.class + id]).toBe(want[id] ? want[id]! | SPC_CLASS_FLAG.sharedBoss : 0);
    expect(r.rom[CONFIG - GBA + SPC.warmup]).toBe(SHARED_BOSS_WARMUP);
    expect(rd32(r.rom, NAME_SITE)).toBe(rd32(rom, NAME_SITE));
    expect([...r.rom.subarray(NAME_STRS - GBA, NAME_STRS - GBA + 16)]).toEqual([...rom.subarray(NAME_STRS - GBA, NAME_STRS - GBA + 16)]);
    // the glyph sites are never written
    expect(diff(rom, r.rom).filter((a) => inside(a, [site('speedGlyphs'), site('speedGlyphWidths')]))).toEqual([]);
    const line = r.spoiler.find((l) => /^ {2}Enemy speed \(mild: /.test(l))!;
    expect(line).toMatch(/; regular enemy types, Creaking Skull, Manticore, Great Armor and Big Golem with their boss; other bosses never rolled\): \d+ faster, \d+ slower of 101 types: /);
    for (const id of shared) expect(line).toMatch(new RegExp(`0x${id.toString(16).toUpperCase()} E${id.toString(16)} \\(mobs and boss\\) \\d+% speed \\([+-]Sp\\)`));
    expect(line).toMatch(/0x[0-9A-F]{2} E[0-9a-f]+ (125|130|135|140|145|150)% speed \(\+Sp\)/);
    expect(line).not.toMatch(/ (105|110|115|120)% speed \(\+Sp\)/);
    expect(line).toMatch(/0x[0-9A-F]{2} E[0-9a-f]+ (75|70|65|60|55|50)% speed \(-Sp\)/);
    expect(r.spoiler.some((l) => /^ {2}Enemy speed rules: an extra update \(faster\) or a skipped one \(slower\) on k of every 20 frames; up to 12 extra updates per frame/.test(l))).toBe(true);
    expect(new Set(r.writes.map((w) => w.owner))).toEqual(new Set(['core', 'enemySpeed', 'header', 'credits']));
  });

  it('the shared boss types (allplus): the flag and the warm-up in the block, their one name tagged (common enemies and boss)', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, speedOn('allplus'), { seed: 7, test: true, cleanRom: rom });
    for (const id of SHARED_BOSS_IDS) {
      expect(r.rom[CONFIG - GBA + SPC.class + id]).toBe(0x0a | SPC_CLASS_FLAG.sharedBoss);
      // the type's own name (605 + id), which SetEnemyMessage shows for the common enemies and the boss alike
      expect(String.fromCharCode(...readGameString(r.rom, rd32(r.rom, enemyNamePointer(id)))!)).toBe(`E${id.toString(16)} +Sp`);
    }
    expect(r.rom[CONFIG - GBA + SPC.warmup]).toBe(SHARED_BOSS_WARMUP);
    // the retired name call: its site, trampoline slot and French entries untouched
    expect([...r.rom.subarray(NAME_SITE - GBA, NAME_SITE - GBA + 4)]).toEqual([...rom.subarray(NAME_SITE - GBA, NAME_SITE - GBA + 4)]);
    expect([...r.rom.subarray(NAME_TRAMP - GBA, NAME_TRAMP - GBA + 8)]).toEqual([...rom.subarray(NAME_TRAMP - GBA, NAME_TRAMP - GBA + 8)]);
    expect([...r.rom.subarray(NAME_STRS - GBA, NAME_STRS - GBA + 16)]).toEqual([...rom.subarray(NAME_STRS - GBA, NAME_STRS - GBA + 16)]);
    expect(r.writes.some((w) => w.start < NAME_SITE + 4 && w.endExclusive > NAME_SITE)).toBe(false);
    // the boss-only types: no class, no room-wide change
    for (const id of BOSS_ONLY_IDS) expect(r.rom[CONFIG - GBA + SPC.class + id]).toBe(0);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const line = r.spoiler.find((l) => /^ {2}Enemy speed \(allplus/.test(l))!;
    for (const id of SHARED_BOSS_IDS) expect(line).toContain(`0x${id.toString(16).toUpperCase()} E${id.toString(16)} (mobs and boss) 150% speed (+Sp)`);
    const rules = r.spoiler.find((l) => /^ {2}Enemy speed rules: /.test(l))!;
    expect(rules).toContain('0x21 0x36 0x3C 0x45: one roll for the common enemies and the boss, the boss only in its fight');
    expect(rules).toContain('never rolled: the other bosses (0x6A 0x6B 0x6C 0x6D 0x6E 0x6F 0x70) and 0x15 0x1A 0x3F 0x40 0x5F');
    // tag 'none': the classes stay, no name is written
    const n = diamondLayer.apply(rom, speedOn('allplus', { tag: 'none' }), { seed: 7, test: true, cleanRom: rom });
    for (const id of SHARED_BOSS_IDS) expect(n.rom[CONFIG - GBA + SPC.class + id]).toBe(0x4a);
    for (const id of SHARED_BOSS_IDS) expect(rd32(n.rom, enemyNamePointer(id))).toBe(rd32(rom, enemyNamePointer(id)));
    // Graham +Speed alone (the module without the roll): no class for the shared four
    const g = diamondLayer.apply(rom, setDiamondParam(setDiamondModEnabled({ enabled: true }, 'grahamSpeed', true), 'grahamSpeed', 'percent', '50'), { seed: 7, cleanRom: rom });
    expect(rd32(g.rom, NAME_SITE)).toBe(rd32(rom, NAME_SITE));
    for (const id of SHARED_BOSS_IDS) expect(g.rom[CONFIG - GBA + SPC.class + id]).toBe(0);
  });

  it("a settings object with the retired glyph style gives the text tags; none writes no names; the budget is written", () => {
    const rom = synthetic();
    const g = diamondLayer.apply(rom, speedOn('wild', { tag: 'glyph', budget: 20 }), { seed: 9, cleanRom: rom });
    const t = diamondLayer.apply(rom, speedOn('wild', { tag: 'text', budget: 20 }), { seed: 9, cleanRom: rom });
    expect(Buffer.from(g.rom).equals(Buffer.from(t.rom))).toBe(true);
    for (const a of [0x080e308d, 0x080e3091, 0x08509cf4, 0x08509cfe]) expect(g.rom[a - GBA]).toBe(rom[a - GBA]);
    expect(g.rom[CONFIG - GBA + SPC.budget]).toBe(20);
    const n = diamondLayer.apply(rom, speedOn('mild', { tag: 'none' }), { seed: 9, cleanRom: rom });
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) expect(rd32(n.rom, enemyNamePointer(id))).toBe(rd32(rom, enemyNamePointer(id)));
  });

  it('a settings object that still says "bosses are rolled too" changes no boss-only type (the switch is retired)', () => {
    const rom = synthetic();
    const a = diamondLayer.apply(rom, speedOn('wild'), { seed: 31, cleanRom: rom }).rom;
    const b = diamondLayer.apply(rom, speedOn('wild', { includeBosses: true }), { seed: 31, cleanRom: rom }).rom;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    for (const id of BOSS_ONLY_IDS) expect(a[CONFIG - GBA + SPC.class + id]).toBe(0);
    // the shared four: a class only with their flag (their boss behind the warm-up)
    for (const id of SHARED_BOSS_IDS) if (a[CONFIG - GBA + SPC.class + id]) expect(a[CONFIG - GBA + SPC.class + id]! & SPC_CLASS_FLAG.sharedBoss).toBe(SPC_CLASS_FLAG.sharedBoss);
  });

  it('test-only profiles: kept in test builds, reset to mild where test options are not allowed', () => {
    const rom = synthetic();
    const test = diamondLayer.apply(rom, speedOn('allplus'), { seed: 5, test: true, cleanRom: rom });
    expect(test.rom[CONFIG - GBA + SPC.class + 0x01]).toBe(0x0a);
    expect(test.rom[CONFIG - GBA + SPC.class + GRAHAM_ID]).toBe(0);
    expect(normalizeDiamondSettings(speedOn('allplus'), { allowTest: false }).mods.enemySpeed.params.profile).toBe('mild');
    expect(normalizeDiamondSettings(speedOn('wild'), { allowTest: false }).mods.enemySpeed.params.profile).toBe('wild');
  });

  it('refuses a ROM whose update call was changed (e.g. another double-update patch); nothing is returned', () => {
    const rom = synthetic();
    rom[SITE - GBA + 2] = 0x00;
    expect(() => diamondLayer.apply(rom, speedOn('mild'), { seed: 1 })).toThrow(/0x08000B98.*not what DiamondSoul expects/);
  });
});

// ------------------------------------------------------------------------------------------------ the wrapper, run
// THE STACK RULE (speed.asm; 2026-11-07, the reboot found live on the site owner's stream): every entity update is
// entered exactly as vanilla's `bl CallFuncInR1` at 0x08000B96 enters it: sp = UpdateEntities' sp, r0 = the entity,
// r1 = its update pointer, with nothing of the wrapper on the stack. The wrapper's assembled bytes (the template, built
// into a synthetic ROM by the engine) run here on a Thumb model, called the way UpdateEntities calls it (through the
// BL's trampoline, with UpdateEntities' loop registers r4-r8 and its return address), frame after frame, over every
// path: outside the room slots, the fast path, the frame's first room entity, a classified type on an inactive frame,
// the extra update of a faster type, the budget running out, the skipped update of a slower type, a dying entity, the
// module off (hook-off mask), disabled, out of game; Kaizo Graham's final form (his core with its fixed speed, his
// parts through the companion and room-wide rules behind the whitelist gate, the part guard, the boss gate), the
// exclusion list; a shared boss type's boss, faster and slower, behind the warm-up. Each update stand-in records sp,
// r0, r1 and lr, keeps a stack-local record's address in +0x68 as Peeping Eye does (the next call must find its record
// at the same address), and fills its own stack frame. The update counts per frame follow the documented rules (k of 20
// frames by the entity's phase, the budget, the gates), so the behaviour is the one before the rule; the module's
// statistics counters agree.
const UE_SP = 0x03007eac; // UpdateEntities' sp in game (the depth at which vanilla enters every update)
const UE_BACK = 0x08000b9a; // vanilla's BL at 0x08000B96 returns here (lr = UE_BACK | 1)
const UE_R7 = 0x03001f00; // UpdateEntities' r7 (a pointer it keeps in the loop); r8 = entity slot 0
const SLOT_BASE = 0x020004e4; // entity slot 0 (the player); the room slots 0x1B..0x48 start at 0x020012D0
const slotAt = (slot: number) => SLOT_BASE + slot * 0x84;
const GAME_RAM = { frame: 0x02000000, gameState: 0x02000010, globalFlags: 0x0200042c, playerHp: 0x0201327a, roomList: 0x020003dc, core: 0x0203f000 } as const;
const CORE_LASTOVR = 0x14;
const CORE_HOOKOFF = 0x24;
const H8 = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
/** Stand-in update functions (Thumb pointers; never executed: the model's stand-ins answer them). */
const FN = {
  player: 0x08013c01,
  hud: 0x0804306d, // HPDisplayUpdate (slot 0x16-0x19)
  candle: 0x0804f771,
  peepingEye: 0x08087dc1,
  plusA: 0x08060001,
  minusB: 0x08060101,
  plusE: 0x08060201,
  notTheTable: 0x08060301, // an object whose +0x36 holds a classed id but whose update is not that type's
  particle: 0x08045c9d,
  grahamCore: 0x080d5df5,
  grahamBody: 0x080d32f9, // companion, HP part
  grahamHands: 0x080d374d, // companion, HP-less
  grahamHead: 0x080d34fd, // the room-wide rule
  grahamFireball: 0x080d5455, // the exclusion list
  creakingSkull: 0x08097001,
  skullPart: 0x0809808d,
} as const;
interface ModelEnt {
  slot: number;
  fn: number;
  id?: number;
  hp?: number;
  state?: number;
  sub?: number;
}
interface ModelCall {
  frame: number;
  slot: number;
  fn: number;
  sp: number;
  r0: number;
  r1: number;
  lr: number;
}

/** The engine's speed build on the synthetic ROM, with `cfg` as its option block and `table` (id -> update) in the enemy table. */
function speedModelRom(cfg: Parameters<typeof speedOptionBlock>[0], table: Record<number, number>): Uint8Array {
  const rom = diamondLayer.apply(speedSyntheticRom(), speedOn('allplus'), { seed: 1, test: true, cleanRom: speedSyntheticRom() }).rom;
  rom.set(speedOptionBlock(cfg), CONFIG - GBA);
  const dv = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
  for (const [id, fn] of Object.entries(table)) dv.setUint32(ENEMY_TABLE + Number(id) * 0x24 + 4 - GBA, fn, true);
  return rom;
}

/** UpdateEntities around the wrapper: slots in order, the BL's registers, its return checked; the updates recorded. */
function speedModel(rom: Uint8Array, ents: ModelEnt[], { roomBoss = 0xff, fc0 = 1000 } = {}) {
  const m = new ThumbModel(rom, [
    [0x087b0000, 0x087d0000],
    [TRAMP, TRAMP + 8],
  ]);
  const calls: ModelCall[] = [];
  const records: string[] = [];
  let frame = 0;
  m.wr8(GAME_RAM.gameState, 4);
  m.wr16(GAME_RAM.playerHp, 100);
  m.wr32(GAME_RAM.roomList, 0x08600000);
  m.wr32(GAME_RAM.globalFlags, roomBoss === 0xff ? 0 : 2);
  m.on.set(0x087b0000 + parseInt(DS_TEMPLATES.core!.symbols.ds_scan_room!, 16), (x) => x.ret(roomBoss === 0xff ? 0xffff : (roomBoss << 8) | 3));
  m.on.set(UE_BACK, (x) => {
    x.stopped = true;
  });
  const update = (x: ThumbModel) => {
    const sp = x.r[13]!;
    const e = x.r[0]!;
    const slot = (e - SLOT_BASE) / 0x84;
    calls.push({ frame, slot, fn: x.pc | 1, sp, r0: e, r1: x.r[1]!, lr: x.r[14]! });
    // a stack-local record as Peeping Eye keeps one (push {r4-r7, lr}; sub sp, #60; the record at sp + 52): its address
    // in +0x68 must still be its record's in the next call
    const rec = (sp - 28) >>> 0;
    const kept = x.rd32(e + 0x68);
    if (kept && kept !== rec) records.push(`frame ${frame} slot 0x${slot.toString(16)}: +0x68 = ${H8(kept)}, its record is at ${H8(rec)} now`);
    x.wr32(e + 0x68, rec);
    for (let a = sp - 80; a < sp; a += 4) x.wr32(a, 0xa5a5a5a5); // its own stack frame
    x.ret();
  };
  for (const e of ents) {
    const a = slotAt(e.slot);
    for (let i = 0; i < 0x84; i++) m.wr8(a + i, 0);
    m.wr32(a, e.fn);
    m.wr8(a + 0x0a, e.state ?? 2);
    m.wr8(a + 0x0b, e.sub ?? 0);
    m.wr8(a + 0x10, e.slot);
    m.wr16(a + 0x34, (e.hp ?? 0) & 0xffff);
    m.wr8(a + 0x36, e.id ?? 0);
    m.on.set(e.fn & ~1, update);
  }
  const slots = ents.map((e) => e.slot).sort((a, b) => a - b);
  /** One pass of UpdateEntities over the slots (a free slot, +0x00 = 0, is skipped as the game skips it). */
  const runFrame = () => {
    frame++;
    m.wr32(GAME_RAM.frame, fc0 + frame);
    for (const slot of slots) {
      const e = slotAt(slot);
      const fn = m.rd32(e);
      if (!fn) continue;
      for (let a = UE_SP; a < UE_SP + 0x20; a += 4) m.wr32(a, 0x5eed0000 + a - UE_SP); // UpdateEntities' own frame
      const regs = { 0: e, 1: fn, 2: 0x02000000, 3: 0xc0de, 4: e, 5: 0xcf - slot, 6: e + 0x59, 7: UE_R7, 8: SLOT_BASE, 13: UE_SP, 14: UE_BACK | 1 };
      m.run(TRAMP, regs);
      // back in UpdateEntities after the BL: its sp, its loop registers r4-r8, its frame untouched
      expect(m.pc, `frame ${frame} slot 0x${slot.toString(16)}`).toBe(UE_BACK);
      expect(m.r[13]).toBe(UE_SP);
      expect(m.r.slice(4, 9)).toEqual([e, 0xcf - slot, e + 0x59, UE_R7, SLOT_BASE]);
      for (let a = UE_SP; a < UE_SP + 0x20; a += 4) expect(m.rd32(a)).toBe(0x5eed0000 + a - UE_SP);
    }
  };
  return { m, calls, records, runFrame, frame: () => frame };
}

/** Every update entered as vanilla enters it; returns the count of updates per `frame:slot`. */
function checkEntries(w: ReturnType<typeof speedModel>): Map<string, number> {
  const wrapper = [0x087b0000 + parseInt(T.symbols.spd_entity_call!, 16), 0x087b0000 + parseInt(T.symbols.spd_end!, 16)];
  for (const c of w.calls) {
    const at = `frame ${c.frame} slot 0x${c.slot.toString(16)} (${H8(c.fn)})`;
    expect(H8(c.sp), `${at}: sp at the update's entry`).toBe(H8(UE_SP));
    expect(H8(c.r0), `${at}: r0`).toBe(H8(slotAt(c.slot)));
    expect(H8(c.r1), `${at}: r1`).toBe(H8(c.fn));
    // it returns into UpdateEntities (the fast path's tail call) or into the wrapper
    expect(c.lr === (UE_BACK | 1) || ((c.lr & 1) === 1 && c.lr >= wrapper[0]! && c.lr < wrapper[1]!), `${at}: lr ${H8(c.lr)}`).toBe(true);
  }
  expect(w.records).toEqual([]);
  const n = new Map<string, number>();
  for (const c of w.calls) n.set(`${c.frame}:${c.slot}`, (n.get(`${c.frame}:${c.slot}`) ?? 0) + 1);
  return n;
}
/** Phase-mask test of a class at an entity phase (k of 20; plus capped at 20, minus at 10). */
const activeAt = (cls: number, phase: number) => ((SPEED_PATTERNS[Math.min(cls & 0x1f, cls & MINUS ? 10 : 20)]! >>> phase) & 1) === 1;
const spdRam32 = (m: ThumbModel, off: number) => m.rd32(SPEED_RAM.base + off);
const spdRam16 = (m: ThumbModel, off: number) => m.rd16(SPEED_RAM.base + off);

describe('Speed wrapper on a Thumb model: every update entered as vanilla enters it (THE STACK RULE)', () => {
  it('regular enemies: outside the room slots, the fast path, the first room entity, faster / slower types, the budget, a dying one, off / disabled / out of game', () => {
    const cls = { plusA: 0x0a, minusB: 0x8a, plusE: 0x05 } as const;
    const classes = new Uint8Array(SPEED_ENEMY_COUNT);
    classes[0x01] = cls.plusA;
    classes[0x02] = cls.minusB;
    classes[0x03] = cls.plusE;
    const budget = 1;
    const rom = speedModelRom({ classes, budget }, { 0x01: FN.plusA, 0x02: FN.minusB, 0x03: FN.plusE, 0x06: FN.peepingEye });
    const ents: ModelEnt[] = [
      { slot: 0x00, fn: FN.player, hp: 100 },
      { slot: 0x16, fn: FN.hud },
      { slot: 0x1b, fn: FN.candle }, // the frame's first room entity until frame 21
      { slot: 0x1c, fn: FN.peepingEye, id: 0x06, hp: 30 }, // no class: the fast path, the first room entity from frame 21
      { slot: 0x1d, fn: FN.plusA, id: 0x01, hp: 10 }, // +50 %
      { slot: 0x1e, fn: FN.minusB, id: 0x02, hp: 10 }, // -50 %
      { slot: 0x1f, fn: FN.plusA, id: 0x01, hp: 0 }, // dying: never changed
      { slot: 0x20, fn: FN.notTheTable, id: 0x01, hp: 5 }, // a classed id, not that type's update: the fast path
      { slot: 0x21, fn: FN.plusA, id: 0x01, hp: 10 }, // +50 % on A's frames (phase + 4): the budget of 1 is spent
      { slot: 0x22, fn: FN.plusE, id: 0x03, hp: 10 }, // +25 % on A's inactive frames (phase + 5)
      { slot: 0x50, fn: FN.particle }, // particles and projectiles: untouched
    ];
    const w = speedModel(rom, ents);
    const FRAMES = 44;
    const env = (f: number) => ({ freed: f >= 21, out: f === 30, off: f === 31, disabled: f === 32 || f === 33 });
    const want = new Map<string, number>();
    let phase = 0;
    let extras = 0;
    let skips = 0;
    let budgetSpent = 0;
    for (let f = 1; f <= FRAMES; f++) {
      const e = env(f);
      if (e.freed) w.m.wr32(slotAt(0x1b), 0);
      w.m.wr8(GAME_RAM.gameState, e.out ? 3 : 4);
      w.m.wr16(GAME_RAM.core + CORE_HOOKOFF, e.off ? 1 << SPEED_HOOK_INDEX : 0);
      rom[CONFIG - GBA + SPC.enabled] = e.disabled ? 0 : 1;
      w.runFrame();
      // the documented behaviour: the frame phase advances once per in-game frame of the module; an entity's phase is
      // that phase plus its slot index (mod 20); a faster type runs twice and a slower one not at all on k of 20 phases
      const started = !e.out && !e.disabled;
      if (started) phase = (phase + 1) % 20;
      let left = budget;
      for (const x of ents) {
        if (e.freed && x.slot === 0x1b) continue;
        const room = x.slot >= 0x1b && x.slot <= 0x48;
        const c = room && x.id !== undefined && classes[x.id] && rd32(rom, ENEMY_TABLE + x.id * 0x24 + 4) === x.fn && (x.hp ?? 0) > 0 ? classes[x.id]! : 0;
        let n = 1;
        if (started && !e.off && c && activeAt(c, (phase + x.slot) % 20)) {
          if (c & MINUS) n = 0;
          else if (left > 0) {
            n = 2;
            left--;
          } else budgetSpent++;
        }
        if (n === 0) skips++;
        if (n === 2) extras++;
        want.set(`${f}:${x.slot}`, n);
      }
    }
    const got = checkEntries(w);
    for (const [k, n] of want) expect(got.get(k) ?? 0, `frame:slot ${k}`).toBe(n);
    expect(w.calls.length).toBe([...want.values()].reduce((a, b) => a + b, 0));
    // every path was taken
    expect(extras).toBeGreaterThan(10);
    expect(skips).toBeGreaterThan(10);
    expect(budgetSpent).toBeGreaterThan(5);
    expect(new Set(w.calls.filter((c) => c.slot === 0x1c).map((c) => c.lr === (UE_BACK | 1)))).toEqual(new Set([true, false])); // Peeping Eye on both paths
    // the module's own statistics agree; the save area holds the last full call's UpdateEntities registers
    expect(spdRam32(w.m, SPEED_RAM.extra)).toBe(extras);
    expect(spdRam32(w.m, SPEED_RAM.skip)).toBe(skips);
    const last = w.calls.filter((c) => c.lr !== (UE_BACK | 1)).at(-1)!;
    expect([0, 4, 8, 12, 16].map((o) => spdRam32(w.m, SPEED_RAM.save + o))).toEqual([slotAt(last.slot), 0xcf - last.slot, slotAt(last.slot) + 0x59, UE_R7, UE_BACK | 1]);
  });

  it("Kaizo Graham's final form: the core keeps its speed, his parts +25 % behind the whitelist gate, the part guard and the boss gate; the exclusion", () => {
    const classes = new Uint8Array(SPEED_ENEMY_COUNT);
    classes[GRAHAM_ID] = KAIZO_FINAL_FORM_CLASS;
    expect(KAIZO_FINAL_FORM_CLASS).toBe(5);
    const gates = SPEED_GATES.map((g) => (g.owner === GRAHAM_ID ? KAIZO_GRAHAM_GATE : g));
    const rom = speedModelRom({ classes, budget: 12, gates, ownerFixed: [GRAHAM_ID] }, { [GRAHAM_ID]: FN.grahamCore });
    const ents: ModelEnt[] = [
      { slot: 0x1b, fn: FN.grahamCore, id: GRAHAM_ID, hp: 1000, state: 3, sub: 0 },
      { slot: 0x1c, fn: FN.grahamBody, hp: 2000 },
      { slot: 0x1d, fn: FN.grahamHands, hp: 0 },
      { slot: 0x1e, fn: FN.grahamHead, hp: 1 },
      { slot: 0x1f, fn: FN.grahamFireball, hp: 1 },
      { slot: 0x20, fn: FN.candle, hp: 0 },
      { slot: 0x16, fn: FN.hud },
    ];
    const w = speedModel(rom, ents, { roomBoss: GRAHAM_ID });
    const FRAMES = 50;
    const want = new Map<string, number>();
    let extras = 0;
    let bossExtras = 0;
    let phase = 0;
    for (let f = 1; f <= FRAMES; f++) {
      const finalForm = f > 8; // the core's sub-state 1
      const freeze = f === 25; // an intro freeze (GlobalFlags 0x80): the boss gate closed
      const beaten = f === 33; // the body's killing hit (state 0xE0): the part guard
      w.m.wr8(slotAt(0x1b) + 0x0b, finalForm ? 1 : 0);
      w.m.wr32(GAME_RAM.globalFlags, freeze ? 0x82 : 2);
      w.m.wr8(slotAt(0x1c) + 0x0a, beaten ? 0xe0 : 2);
      w.runFrame();
      phase = (phase + 1) % 20;
      for (const x of ents) {
        let n = 1;
        const part = [FN.grahamBody, FN.grahamHands, FN.grahamHead].includes(x.fn as never);
        // the body is updated before the hands and the head: its killing hit closes their gate for the frame
        if (part && finalForm && !freeze && !beaten && activeAt(KAIZO_FINAL_FORM_CLASS, (phase + x.slot) % 20)) n = 2;
        if (n === 2) {
          extras++;
          bossExtras++;
        }
        want.set(`${f}:${x.slot}`, n);
      }
    }
    const got = checkEntries(w);
    for (const [k, n] of want) expect(got.get(k) ?? 0, `frame:slot ${k}`).toBe(n);
    expect(extras).toBeGreaterThan(20);
    expect(spdRam32(w.m, SPEED_RAM.extra)).toBe(extras);
    expect(spdRam16(w.m, SPEED_RAM.bossExtra)).toBe(bossExtras);
    expect(spdRam32(w.m, SPEED_RAM.skip)).toBe(0);
    // no room entity took the fast path in his room (untyped room entities may change there)
    expect(w.calls.filter((c) => c.slot >= 0x1b && c.lr === (UE_BACK | 1))).toEqual([]);
  });

  for (const [what, c] of [
    ['slower', 0x8a],
    ['faster', 0x0a],
  ] as const) {
    it(`a shared boss type's boss ${what} (Creaking Skull at ${c & MINUS ? 50 : 150} %): the warm-up, forced input, the live boss gate; its part untouched`, () => {
      const classes = new Uint8Array(SPEED_ENEMY_COUNT);
      classes[0x21] = c;
      const rom = speedModelRom({ classes, budget: 12 }, { 0x21: FN.creakingSkull });
      expect(rom[CONFIG - GBA + SPC.class + 0x21]).toBe(c | SPC_CLASS_FLAG.sharedBoss);
      const ents: ModelEnt[] = [
        { slot: 0x1b, fn: FN.candle },
        { slot: 0x1c, fn: FN.creakingSkull, id: 0x21, hp: 500 },
        { slot: 0x1d, fn: FN.skullPart, hp: 10 }, // a shared type's class never reaches parts: the fast path
      ];
      const fc0 = 2000;
      const w = speedModel(rom, ents, { roomBoss: 0x21, fc0 });
      const want = new Map<string, number>();
      let phase = 0;
      let run = 0;
      let changed = 0;
      for (let f = 1; f <= 40; f++) {
        const forced = f === 15; // forced input this frame (the walk-in, a cutscene): closed this frame and the next
        if (forced) w.m.wr32(GAME_RAM.core + CORE_LASTOVR, fc0 + f);
        w.runFrame();
        phase = (phase + 1) % 20;
        const open = !(f === 15 || f === 16);
        run = open ? run + 1 : 0;
        for (const x of ents) {
          let n = 1;
          if (x.slot === 0x1c && open && run >= SHARED_BOSS_WARMUP && activeAt(c, (phase + x.slot) % 20)) n = c & MINUS ? 0 : 2;
          if (n !== 1) changed++;
          want.set(`${f}:${x.slot}`, n);
        }
      }
      const got = checkEntries(w);
      for (const [k, n] of want) expect(got.get(k) ?? 0, `frame:slot ${k}`).toBe(n);
      expect(changed).toBeGreaterThan(10);
      expect(spdRam32(w.m, c & MINUS ? SPEED_RAM.skip : SPEED_RAM.extra)).toBe(changed);
      expect(spdRam16(w.m, c & MINUS ? SPEED_RAM.bossSkip : SPEED_RAM.bossExtra)).toBe(changed);
      expect(spdRam32(w.m, SPEED_RAM.lastBoss)).toBe(slotAt(0x1c));
      expect(new Set(w.calls.filter((x) => x.slot === 0x1d).map((x) => x.lr))).toEqual(new Set([UE_BACK | 1]));
    });
  }

  it('the wrapper keeps nothing on the stack: its only pushes are in helpers that return before an update; no update is called from a helper', () => {
    // the full path saves UpdateEntities' registers with stmia into SPDR_SAVE and restores them with ldmia; the four
    // update calls are `mov r0, r4; mov r1, r5; bl spd_bx_r1` at the top level, and spd_bx_r1 is `bx r1`
    const hex = T.templates.speed_code!.hex.replace(/\{(?:u32|bl)\([^}]*\)\}/g, '00000000'); // every hole is 4 bytes
    expect(hex).toMatch(/^(?:[0-9a-f]{2})+$/);
    const code = hexBytes(hex);
    const at = (sym: string) => parseInt(T.symbols[sym]!, 16) - 0x4000;
    expect(code.length).toBe(at('spd_end')); // the offsets below are the symbols' offsets
    const op = (a: number) => code[a]! | (code[a + 1]! << 8);
    const blTarget = (a: number) => {
      const hi = op(a);
      const lo = op(a + 2);
      return (hi & 0xf800) === 0xf000 && (lo & 0xf800) === 0xf800 ? a + 4 + ((((hi & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1)) : null;
    };
    const where = (a: number) => `0x${(0x087b4000 + a).toString(16)}: ${op(a).toString(16)}`;
    const start = at('spd_entity_call');
    const callee = at('spd_bx_r1');
    expect(op(callee)).toBe(0x4708); // bx r1
    // the wrapper's instructions end with @@done's `bx lr`; its literal pool follows
    let end = start;
    while (op(end) !== 0x4770) end += 2;
    expect(end).toBeLessThan(callee);
    const bls: number[] = [];
    for (let a = start; a <= end; a += 2) {
      const o = op(a);
      // no push / pop, no sp arithmetic, no sp-relative access and no `add sp, rX` / `mov sp, rX` in the wrapper's own
      // body
      expect((o & 0xf600) === 0xb400 || (o & 0xff00) === 0xb000 || (o & 0xf000) === 0x9000 || (o & 0xf800) === 0xa800 || (o & 0xff87) === 0x4485 || (o & 0xff87) === 0x4685, where(a)).toBe(false);
      const target = blTarget(a);
      if (target !== null) {
        if (target === callee) bls.push(a);
        a += 2;
      }
    }
    expect(bls).toHaveLength(4);
    for (const a of bls) expect([op(a - 4), op(a - 2)]).toEqual([0x1c20, 0x1c29]); // mov r0, r4 (adds #0); mov r1, r5
    // the helpers (spd_bx_r1 up to spd_end; they push and pop on purpose) never call an update: no BL to spd_bx_r1, no
    // `bx r5` (r5 = the update), no `mov pc, rX`, and `bx r1` only as a helper's return right after `pop {r1}`
    for (let a = callee + 2; a < at('spd_end'); a += 2) {
      const o = op(a);
      const target = blTarget(a);
      if (target !== null) {
        expect(target === callee, where(a)).toBe(false);
        a += 2;
        continue;
      }
      expect(o === 0x4728 || (o & 0xff87) === 0x4687, where(a)).toBe(false);
      if (o === 0x4708) expect(op(a - 2), where(a)).toBe(0xbc02);
    }
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Speed on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  const bases: { name: string; settings: CombinedSettings; rom: Uint8Array; filename: string; markers: Uint8Array }[] = [];

  const configs = (): { name: string; settings: CombinedSettings }[] => {
    const cs: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'fuse-then-qol' }; // the preset applies QoL first
    cs.fuse.seed = 424242;
    const rev: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'qol-then-fuse' };
    rev.fuse.seed = 777;
    const ae = plainPreset('fuse:AreaExpert');
    ae.fuse.seed = 4242;
    const nm = plainPreset('fuse:Normal');
    nm.fuse.seed = 99;
    return [
      { name: 'CopperSoul2026 + QoL, fuse-then-qol, seed 424242', settings: cs },
      { name: 'CopperSoul2026 + QoL, qol-then-fuse, seed 777', settings: rev },
      { name: 'Fuse AreaExpert (no QoL), seed 4242', settings: ae },
      { name: 'Fuse Normal (no QoL, vanilla names), seed 99', settings: nm },
    ];
  };

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    for (const c of configs()) {
      const r = await generateCombined(clean, { ...c.settings, diamond: null }, { fuse, qol }, { identity });
      bases.push({ ...c, rom: r.rom, filename: r.filename, markers: r.rom.slice(MARKER_TABLE, MARKER_TABLE + MARKER_TABLE_LEN) });
    }
  }, 600_000);

  it('the EXPECT bytes are the clean ROM bytes; the enemy table updates are Thumb code pointers; the trampoline slot is French text', () => {
    for (const e of Object.values(T.expect)) {
      const at = parseInt(e.site, 16) - GBA;
      expect(Buffer.from(clean.subarray(at, at + e.len)).toString('hex'), e.site).toBe(e.hex);
    }
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) expect(rd32(clean, ENEMY_TABLE + id * 0x24 + 4) & 1).toBe(1);
    // vanilla names of all 113 types are plain strings (605 + id)
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) expect(readGameString(clean, rd32(clean, enemyNamePointer(id)))?.length ?? 0).toBeGreaterThan(0);
    // the retired name call's bytes are the vanilla ones (bl SetEnemyMessage; the French entries 0x781-0x784)
    expect(Buffer.from(clean.subarray(NAME_SITE - GBA, NAME_SITE - GBA + 4)).toString('hex')).toBe('a2f7f7ff');
    expect(Buffer.from(clean.subarray(NAME_STRS - GBA, NAME_STRS - GBA + 16)).toString('hex')).toBe('1c751008347510085075100860751008');
    // SetEnemyMessage reads the type's string id from 0x080EA628 (605 + id for every type): one name per type, shown by
    // the common enemies and the boss of the four shared types alike
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) expect(clean[0x080ea628 + 2 * id - GBA]! | (clean[0x080ea628 + 2 * id + 1 - GBA]! << 8)).toBe(605 + id);
    // the shared boss types' common enemies are in vanilla rooms with var A 0, their bosses with var A != 0 (room
    // records: +6 id, +8 var A); the clean ROM's boss records (bosses.md 2) and four common-enemy records
    const rec = (a: number) => ({ id: clean[a + 6 - GBA], varA: clean[a + 8 - GBA]! | (clean[a + 9 - GBA]! << 8) });
    expect([0x08510e94, 0x08512844, 0x08513d98, 0x08515824].map(rec)).toEqual([{ id: 0x21, varA: 1 }, { id: 0x36, varA: 1 }, { id: 0x3c, varA: 0x0f }, { id: 0x45, varA: 1 }]);
    expect([0x08515584, 0x08518164, 0x08519fb4, 0x0851dff4].map(rec)).toEqual([{ id: 0x21, varA: 0 }, { id: 0x36, varA: 0 }, { id: 0x3c, varA: 0 }, { id: 0x45, varA: 0 }]);
  });

  for (const p of ['mild', 'wild'] as SpeedProfile[]) {
    it(`${p} on the clean ROM: only the allowed ranges change; tags " +Sp" on vanilla names`, () => {
      const r = diamondLayer.apply(clean, speedOn(p), { seed: 4242, cleanRom: clean });
      for (const a of diff(clean, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
      const want = rollSpeedClasses(p, rngFor(4242));
      for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
        const before = readGameString(clean, rd32(clean, enemyNamePointer(id)))!;
        const after = readGameString(r.rom, rd32(r.rom, tagPointer(id)))!;
        expect(after).toEqual(want[id] ? [...before, 0x20, ...speedTag(want[id]!, 'text')] : before);
      }
      // the trampoline slot was French text before (the engine compares it with the clean ROM)
      expect(r.writes.some((w) => w.owner === 'enemySpeed' && w.start === TRAMP)).toBe(true);
    });
  }

  it('Fuse and the QoL never write the speed sites; DiamondSoul writes only unchanged bytes, except the name pointers it re-points', () => {
    for (const b of bases) {
      for (const e of Object.values(T.expect)) {
        const at = parseInt(e.site, 16);
        for (let i = 0; i < e.len; i++) expect(b.rom[at - GBA + i], `${b.name} ${e.site}`).toBe(clean[at - GBA + i]);
      }
      for (let i = 0; i < 8; i++) expect(b.rom[TRAMP - GBA + i]).toBe(clean[TRAMP - GBA + i]);
      for (const p of ['mild', 'wild'] as SpeedProfile[]) {
        for (const tag of ['text', 'none']) {
          const r = diamondLayer.apply(b.rom, speedOn(p, { tag }), { seed: b.settings.fuse.seed, cleanRom: clean });
          for (const a of diff(b.rom, r.rom)) expect(inside(a, ALLOWED), `${b.name} ${p} ${a.toString(16)}`).toBe(true);
          const ptrs = range(L.owned.enNamePtrs!);
          for (const w of r.writes) {
            if (w.start >= ptrs[0] && w.endExclusive <= ptrs[1]) continue;
            for (let a = w.start; a < w.endExclusive; a++) expect(b.rom[a - GBA], `${b.name} ${w.owner} ${a.toString(16)}`).toBe(clean[a - GBA]);
          }
        }
      }
    }
  });

  it('tags follow the current name: Fuse-built names get ",+Sp", vanilla ones " +Sp"; too wide: no comma, then a shorter name', () => {
    let fuseNames = 0;
    let vanillaNames = 0;
    const fits = { text: 0, tight: 0, shortened: 0 };
    for (const b of bases) {
      const r = diamondLayer.apply(b.rom, speedOn('wild'), { seed: b.settings.fuse.seed, cleanRom: clean });
      const want = rollSpeedClasses('wild', rngFor(b.settings.fuse.seed));
      for (let id = 0; id < SPEED_ENEMY_COUNT; id++) {
        if (!want[id]) continue;
        const bp = rd32(b.rom, enemyNamePointer(id));
        const before = readGameString(b.rom, bp)!;
        const fuseBuilt = bp !== rd32(clean, enemyNamePointer(id));
        if (fuseBuilt) {
          expect(looksFuseBuilt(before), `${b.name} ${id} ${String.fromCharCode(...before)}`).toBe(true);
          fuseNames++;
        } else vanillaNames++;
        const after = readGameString(r.rom, rd32(r.rom, tagPointer(id)))!;
        const t = tagName(b.rom, id, want[id]!, 'text')!;
        expect(after).toEqual(t.after);
        expect(textWidth(r.rom, after), `${b.name} ${id} ${showText(after)}`).toBeLessThanOrEqual(SPEED_NAME_MAX_PX);
        fits[t.fit]++;
        // always the text tag at the end, never an arrow glyph
        expect(String.fromCharCode(...after.slice(-3))).toBe(want[id]! & MINUS ? '-Sp' : '+Sp');
        expect(after.some((c) => c === 147 || c === 148)).toBe(false);
        if (t.fit === 'text') expect(after).toEqual([...before, fuseBuilt ? 0x2c : 0x20, ...speedTag(want[id]!, 'text')]);
        else {
          // only Fuse names are ever too wide; their stat tags stay, the comma before the tag and then letters of
          // the enemy's name go
          expect(fuseBuilt).toBe(true);
          const tags = before.slice(before.indexOf(0x20));
          expect(after.slice(after.indexOf(0x20), -3)).toEqual(tags);
          const word = after.slice(0, after.indexOf(0x20));
          expect(before.slice(0, word.length)).toEqual(word);
          if (t.fit === 'tight') expect(word.length).toBe(before.indexOf(0x20));
          else expect(word.length).toBeLessThan(before.indexOf(0x20));
        }
      }
    }
    expect(fuseNames).toBeGreaterThan(10); // CopperSoul2026 / AreaExpert roll enemy stats
    expect(vanillaNames).toBeGreaterThan(10);
    expect(fits.text).toBeGreaterThan(fuseNames / 2);
    // the retired arrow glyphs are never written
    for (const b of bases) {
      const r = diamondLayer.apply(b.rom, speedOn('wild'), { seed: b.settings.fuse.seed, cleanRom: clean });
      for (const a of [0x080e308d, 0x080e3091]) expect(r.rom[a - GBA], b.name).toBe(b.rom[a - GBA]);
    }
  });

  it('nothing re-enters the wrapper while its save area is live: no entity update reaches UpdateEntities; nothing else calls the wrapper (THE STACK RULE)', () => {
    // The full path keeps UpdateEntities' registers in SPDR_SAVE from @@full to @@done, while it runs updates. Its only
    // way in is the BL at 0x08000B96 inside UpdateEntities (0x08000B64). The backward BL call graph of UpdateEntities in
    // the game's Thumb code (0x08000000-0x080E0334; each BL's function = the nearest GCC prologue before it, push
    // {r4-r7 subset, lr}) is closed: its only function pointers are the boot code's (0x080001EC: the main loop's
    // function) and the debug menu's scene table (0x084F1444..); no enemy type's create or update is in it. So no entity
    // update (and no IRQ handler, which is reached through a function pointer too) can call UpdateEntities.
    const CODE_END = 0x080e0334;
    const UPDATE_ENTITIES = 0x08000b64;
    const u16 = (b: Uint8Array, a: number) => b[a - GBA]! | (b[a - GBA + 1]! << 8);
    const blTargets = (b: Uint8Array, from: number, to: number) => {
      const out = new Map<number, number[]>();
      for (let a = from; a + 4 <= to; a += 2) {
        const hi = u16(b, a);
        const lo = u16(b, a + 2);
        if ((hi & 0xf800) !== 0xf000 || (lo & 0xf800) !== 0xf800) continue;
        const t = (a + 4 + ((((hi & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1))) >>> 0;
        out.set(t, [...(out.get(t) ?? []), a]);
      }
      return out;
    };
    const words = (b: Uint8Array, v: number) => {
      const out: number[] = [];
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      for (let o = 0; o + 4 <= b.length; o += 4) if (dv.getUint32(o, true) === v >>> 0) out.push(GBA + o);
      return out;
    };
    const calls = blTargets(clean, GBA, CODE_END);
    const fnStart = (site: number) => {
      for (let a = site - 2; a > site - 0x2000; a -= 2) if ((u16(clean, a) & 0xff0f) === 0xb500) return a;
      return null;
    };
    const closure = new Set<number>([UPDATE_ENTITIES]);
    const todo = [UPDATE_ENTITIES];
    while (todo.length) {
      for (const site of calls.get(todo.pop()!) ?? []) {
        const fn = fnStart(site);
        expect(fn, `the function of the BL at 0x${site.toString(16)}`).not.toBeNull();
        if (!closure.has(fn!)) {
          closure.add(fn!);
          todo.push(fn!);
        }
      }
    }
    expect(calls.get(UPDATE_ENTITIES)).toHaveLength(38);
    expect(closure.size).toBe(28);
    const enemyFns = new Set<number>();
    for (let id = 0; id < SPEED_ENEMY_COUNT; id++) for (const o of [0, 4]) enemyFns.add(rd32(clean, ENEMY_TABLE + id * 0x24 + o) & ~1);
    for (const fn of closure) expect(enemyFns.has(fn), `0x${fn.toString(16)} is an enemy create / update`).toBe(false);
    const refs = [...closure].flatMap((fn) => words(clean, fn | 1).map((at) => ({ fn, at })));
    for (const r of refs) expect(r.at === 0x080001ec || (r.at >= 0x084f1440 && r.at < 0x084f1490), `a pointer to 0x${r.fn.toString(16)} at 0x${r.at.toString(16)}`).toBe(true);
    expect(refs.length).toBe(10);
    expect(words(clean, UPDATE_ENTITIES | 1)).toEqual([]);
    // the built ROMs (the speed roll; the roll with Kaizo Graham, fusecv's linked code): UpdateEntities has the same 38
    // callers and every function that reaches it its clean callers (no new BL into the closure), the trampoline one
    // (the BL at 0x08000B96), the wrapper none but the trampoline's pointer; nothing DiamondSoul or fusecv's code
    // holds (the DiamondSoul block and every range the build writes) points to UpdateEntities or to a function that
    // reaches it
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar'))) }, 'bundled');
    try {
      const kaizoToo = setDiamondParam(setDiamondModEnabled(speedOn('wild'), 'kaizoGraham', true), 'kaizoGraham', 'variant', 'final');
      for (const d of [speedOn('wild'), kaizoToo]) {
        const r = diamondLayer.apply(clean, d, { seed: 4242, cleanRom: clean });
        const all = blTargets(r.rom, GBA, GBA + r.rom.length);
        expect(all.get(UPDATE_ENTITIES)).toEqual(calls.get(UPDATE_ENTITIES));
        // no new BL into any function that reaches UpdateEntities (on the clean ROM the whole-ROM scan gives the same
        // callers as the code-only one for all 28)
        for (const fn of closure) expect(all.get(fn) ?? [], `BL callers of 0x${fn.toString(16)}`).toEqual(calls.get(fn) ?? []);
        expect(all.get(TRAMP)).toEqual([SITE]);
        const wrapper = 0x087b0000 + parseInt(T.symbols.spd_entity_call!, 16);
        expect(all.get(wrapper) ?? []).toEqual([]);
        expect(words(r.rom, wrapper | 1)).toEqual([TRAMP + 4]);
        expect(words(r.rom, TRAMP | 1)).toEqual([]);
        const ds = r.rom.subarray(DS_LAYOUT.rom.start - GBA, DS_LAYOUT.rom.endExclusive - GBA);
        const dsWords = new DataView(ds.buffer, ds.byteOffset, ds.byteLength);
        for (let o = 0; o + 4 <= ds.length; o += 4) {
          const w = dsWords.getUint32(o, true);
          if (w & 1) expect(closure.has(w & ~1), `0x${(DS_LAYOUT.rom.start + o).toString(16)}: a pointer to 0x${(w & ~1).toString(16)}`).toBe(false);
        }
        // the same for every word the build writes outside the block (Kaizo Graham's patches to the game code among them)
        const romWords = new DataView(r.rom.buffer, r.rom.byteOffset, r.rom.byteLength);
        for (const wr of r.writes) {
          for (let a = wr.start & ~3; a < wr.endExclusive; a += 4) {
            const w = romWords.getUint32(a - GBA, true);
            if (w & 1) expect(closure.has(w & ~1), `0x${a.toString(16)} (${wr.owner}): a pointer to 0x${(w & ~1).toString(16)}`).toBe(false);
          }
        }
        if (d === kaizoToo) expect(r.writes.some((w) => w.owner === 'kaizoGraham')).toBe(true);
      }
    } finally {
      clearRelinkPatchStore();
    }
  });

  it('DiamondSoul on with this mod off (parameters set) leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const d: DiamondSettings = { enabled: true, mods: { enemySpeed: { enabled: false, params: { profile: 'wild', tag: 'none' } }, grahamSpeed: { enabled: false, params: { percent: '100' } } } };
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
    }
  }, 600_000);

  it('through generateCombined: _(ds) file name, spoiler lines, markers recomputed, only allowed ranges changed', async () => {
    for (const b of bases) {
      const s: CombinedSettings = { ...b.settings, diamond: speedOn('mild') };
      const r = await generateCombined(clean, s, { fuse, qol }, { identity, diamondTest: false });
      expect(r.filename).toMatch(/_\(ds\)\.gba$/);
      expect(r.spoiler).toMatch(/^ {2}Enemy speed \(mild: 15 % of the types faster, 15 % slower; faster = 125-150 % speed, slower = 50-75 %/m);
      expect(r.spoiler).toMatch(/^ {2}Enemy speed rules: /m);
      for (const a of diff(b.rom, r.rom)) {
        const okMarker = a >= MARKER_TABLE + GBA && a < MARKER_TABLE + GBA + MARKER_TABLE_LEN;
        expect(okMarker || inside(a, ALLOWED), `${b.name} ${a.toString(16)}`).toBe(true);
      }
      if (b.markers.some((x) => x !== 0)) expect(Buffer.from(r.rom.slice(MARKER_TABLE, MARKER_TABLE + MARKER_TABLE_LEN)).equals(Buffer.from(b.markers))).toBe(false);
    }
  }, 600_000);
});

// ------------------------------------------------------------------------------------------------ emulator
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!HAVE_EMU)('Speed in the headless emulator (tools/emu): THE STACK RULE', () => {
  it("a Peeping Eye made the frame's first room entity keeps its stack-local record at UpdateEntities' depth, no reboot (the speed roll; Kaizo Graham alone)", async () => {
    const rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'ds-speed-depth-'));
      } catch {
        return null;
      }
    };
    // outside the project: $AOS_EMU_OUT (the scratchpad) or the OS temp directory, like the other emulator suites
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ds-speed-depth-'));
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar'))) }, 'bundled');
    try {
      const gym = (d: DiamondSettings) => setDiamondModEnabled(d, 'gym', true);
      // es-depth: every regular type at 150 % but Peeping Eye (class 0: the fast path behind another room entity, the
      // full path as the frame's first one); es-depth-kaizo: Kaizo Graham alone (the wrapper with Graham's class only)
      const depth = diamondLayer.apply(rom, gym(speedOn('allplus')), { seed: 424242, cleanRom: rom, test: true }).rom;
      expect(depth[CONFIG - GBA + SPC.class + 0x06]).toBe(0x0a);
      depth[CONFIG - GBA + SPC.class + 0x06] = 0;
      const kaizo = diamondLayer.apply(rom, gym(setDiamondModEnabled({ enabled: true }, 'kaizoGraham', true)), { seed: 424242, cleanRom: rom, test: true }).rom;
      expect([kaizo[CONFIG - GBA + SPC.enabled], kaizo[CONFIG - GBA + SPC.class + 0x06], kaizo[CONFIG - GBA + SPC.class + GRAHAM_ID]]).toEqual([1, 0, KAIZO_FINAL_FORM_CLASS]);
      fs.writeFileSync(path.join(dir, 'es-depth.gba'), depth);
      fs.writeFileSync(path.join(dir, 'es-depth-kaizo.gba'), kaizo);
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/enemySpeed-smoke.mjs')).href)) as Any;
      expect(smoke.DEPTH_EYE).toEqual({ id: 0x06, update: 0x08087dc1, record: 0x03007eac - 28 });
      const rep = await smoke.runDepth({ roms: dir, out: dir, frames: 120 });
      expect(rep.runs.map((r: Any) => r.rom)).toEqual(['es-depth', 'es-depth-kaizo']);
      for (const run of rep.runs) {
        expect(run.error, run.rom).toBeUndefined();
        expect(run.emulator, run.rom).toEqual({ result: 'ok', fail: null });
        // the vanilla rooms with a Peeping Eye, each with room entities before it
        expect(run.rooms.map((x: Any) => x.room)).toEqual(['0:18', '0:20', '0:35']);
        for (const x of run.rooms) {
          const at = `${run.rom} ${x.room}`;
          expect(x.deleted.length, at).toBeGreaterThan(0);
          expect([x.recordBefore, x.fail ?? null, x.eyeGone ?? null, x.ran, x.badRecord], at).toEqual(['0x03007E90', null, null, 120, []]);
          expect(x.first, at).toBeGreaterThanOrEqual(30);
          expect(x.pass, at).toBe(true);
        }
      }
      expect(rep.pass).toBe(true);
    } finally {
      clearRelinkPatchStore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
