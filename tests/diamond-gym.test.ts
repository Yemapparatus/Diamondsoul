// DiamondSoul DEBUG boss gym (mod "gym", docs/DIAMONDSOUL.md "Testing with the boss gym"):
//   * the option-block / RAM / mailbox layout of src-asm/diamond/gym/gym.asm equals the engine's and the emulator
//     scripts' copies (tools/emu);
//   * target placement on a synthetic room map (door, door of another boss, door record, inside the boss room,
//     Chaos, missing), the option block, the engine run (only allocated bytes, hook 0, test build, refused when test
//     options are not allowed);
//   * with AOS_ROM: the targets of the clean ROM, and of a Fuse CopperSoul2026 output (area randomizer + dead-end boss
//     shuffle) through the real pipeline; the gym never changes a ROM it is not applied to;
//   * with AOS_ROM and the headless emulator (tools/emu, .tools/mgba): teleport + boss fight for a few targets and the
//     L+R chord on the vanilla map (the full matrix: node tools/emu/scripts/gym-matrix.mjs, see the docs).
// Nothing derived from the ROM is written into the project (emulator files go to the OS temp directory and are removed).

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DiamondSettings } from '../src/engines/types';
import { generateCombined, identifyRom, setDiamondModEnabled, setDiamondParam } from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, diamondLayer, hexBytes } from '../src/engines/diamond/index';
import {
  GYM_FLAG,
  GYM_LOADOUTS,
  GYM_MAILBOX,
  GYM_MAX_TARGETS,
  GYM_OPT,
  GYM_RAM,
  GYM_RESULT,
  GYM_TARGET_IDS,
  GYM_TARGET_SIZE,
  GYM_LOADOUT_SIZE,
  findGymTargets,
  gymAllBossBits,
  gymOptionBlock,
  gymOptions,
  gymPlacement,
  gymStageMasks,
  gymXpForLevel,
  type GymTarget,
} from '../src/engines/diamond/mods/gym';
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

const gymOnly = (params: Record<string, unknown> = {}): DiamondSettings => {
  let d = setDiamondModEnabled({ enabled: true }, 'gym', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'gym', k, v as never);
  return d;
};
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const gymOptsAddr = () => DS + parseInt(DS_TEMPLATES.gym!.symbols.gym_opts!, 16);

/** The target table as the ROM code reads it. */
function decodeTargets(rom: Uint8Array) {
  const o = gymOptsAddr() - GBA;
  return Array.from({ length: rom[o + GYM_OPT.count]! }, (_, i) => {
    const e = o + GYM_OPT.targets + GYM_TARGET_SIZE * i;
    return { room: u32(rom, e), camX: u16(rom, e + 4), camY: u16(rom, e + 6), sx: s16(rom, e + 8), sy: s16(rom, e + 10), enemy: rom[e + 12], bit: rom[e + 13], stage: rom[e + 14], testHp: u16(rom, e + 16), extra: u16(rom, e + 18) };
  });
}

// ------------------------------------------------------------------------------------------------ layout
describe('boss gym: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/gym/gym.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);

  it('gym.asm constants = GYM_OPT / GYM_RAM / GYM_FLAG / GYM_RESULT', () => {
    const opt: Record<string, number> = {
      GO_FLAGS: GYM_OPT.flags, GO_AUTO: GYM_OPT.auto, GO_LOADOUT: GYM_OPT.loadout, GO_COUNT: GYM_OPT.count, GO_CHORD: GYM_OPT.chord,
      GO_AUTOMAX: GYM_OPT.autoMax, GO_SND_ARM: GYM_OPT.soundArm, GO_SND_STEP: GYM_OPT.soundStep, GO_SND_GO: GYM_OPT.soundGo,
      GO_SND_NO: GYM_OPT.soundNo, GO_SND_ON: GYM_OPT.soundOn, GO_SND_OFF: GYM_OPT.soundOff, GO_NAMEBASE: GYM_OPT.nameBase,
      GO_DEFHP: GYM_OPT.defaultHp, GO_MASKS: GYM_OPT.masks, GO_ALLBOSS: GYM_OPT.allBoss, GO_TARGETS: GYM_OPT.targets,
      GO_LOADOUTS: GYM_OPT.loadouts, GO_SIZE: GYM_OPT.size, GT_SIZE: GYM_TARGET_SIZE, GL_SIZE: GYM_LOADOUT_SIZE,
      GYM_MAX_TARGETS: GYM_MAX_TARGETS, GOF_MAILBOX: GYM_FLAG.mailbox, GOF_GOD: GYM_FLAG.god, GOF_CHORD: GYM_FLAG.chord,
      GT_CAMX: 4, GT_CAMY: 6, GT_SX: 8, GT_SY: 10, GT_ENEMY: 12, GT_BIT: 13, GT_STAGE: 14, GT_TESTHP: 16, GT_EXTRA: 18,
      GL_WEAPON: 0, GL_ARMOR: 1, GL_ACC: 2, GL_LEVEL: 3, GL_RED: 4, GL_BLUE: 5, GL_YELLOW: 6, GL_ABIL: 7, GL_XP: 8,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    expect(GYM_OPT.targets + GYM_MAX_TARGETS * GYM_TARGET_SIZE).toBeLessThanOrEqual(GYM_OPT.loadouts);
    expect(GYM_OPT.loadouts + 4 * GYM_LOADOUT_SIZE).toBe(GYM_OPT.size);
    const ram: Record<string, number> = {
      GR_TARGET: GYM_RAM.target, GR_GOD: GYM_RAM.god, GR_AUTO: GYM_RAM.auto, GR_LASTRES: GYM_RAM.lastResult, GR_LASTACT: GYM_RAM.lastAction,
      GR_GOCOUNT: GYM_RAM.goCount, GR_LASTTGT: GYM_RAM.lastTarget, GR_LASTTIER: GYM_RAM.lastTier, GR_LEVELUPS: GYM_RAM.levelUps,
      GR_HPSET: GYM_RAM.hpSet, GR_HOOKOFF: GYM_RAM.hookOff, GR_DVDSPEED: GYM_RAM.dvdSpeed, GR_FAKEKILL: GYM_RAM.fakeKill,
      GR_STATUS: GYM_RAM.status, GR_MAILBOX: GYM_RAM.mailbox,
    };
    for (const [k, v] of Object.entries(ram)) expect(GYM_RAM.base + eq[k]!, k).toBe(v);
    expect(GYM_RAM.mailbox + eq.MB_RCMD!).toBe(GYM_RAM.result);
    // the gym's RAM block and mailbox = layout.json (debug block, mailbox at +0x70)
    const ramBlock = DS_LAYOUT.modules.gym!.ram[0]!;
    expect(ramBlock.start).toBe(GYM_RAM.base);
    expect(GYM_RAM.result + 8).toBe(ramBlock.endExclusive);
    const res = Object.entries(eq).filter(([k]) => k.startsWith('RES_')).sort((a, b) => a[1] - b[1]);
    expect(res.map(([, v]) => v)).toEqual(GYM_RESULT.map((_, i) => i));
    // the option block of the template has the size the engine writes
    const t = DS_TEMPLATES.gym!;
    expect(parseInt(t.symbols.gym_opts_end!, 16) - parseInt(t.symbols.gym_opts!, 16)).toBe(GYM_OPT.size);
    expect(t.frameHook).toEqual({ index: 0, label: 'gym_frame' });
    expect(parseInt(t.symbols.gym_end!, 16)).toBeLessThanOrEqual(0x9000);
  });

  it('the emulator scripts use the same mailbox commands, target order and RAM', async () => {
    const run = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/run.mjs')).href)) as Any;
    const matrix = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/gym-matrix.mjs')).href)) as Any;
    for (const [k, v] of Object.entries(run.DS_MAILBOX_COMMANDS as Record<string, number>)) expect((GYM_MAILBOX as Record<string, number>)[k], k).toBe(v);
    expect(run.DS_BOSSES).toEqual([...GYM_TARGET_IDS]);
    expect(Object.keys(run.DS_MAILBOX_COMMANDS as Record<string, number>).sort()).toEqual(Object.keys(GYM_MAILBOX).sort());
    expect(run.AOS.dsMailbox).toBe(GYM_RAM.mailbox);
    expect(matrix.GYM_TARGETS).toEqual([...GYM_TARGET_IDS]);
    expect(matrix.GYM.result).toBe(GYM_RAM.result + 1);
    expect(matrix.GYM.lastResult).toBe(GYM_RAM.lastResult);
    expect(matrix.GYM_RESULTS.length).toBe(GYM_RESULT.length);
  });

  it('stage masks, loadouts and experience', () => {
    expect(gymStageMasks()).toEqual([0, 0x9c00, 0x9c72]); // late = every pre-Graham boss (QoL "all bosses" door)
    expect(gymAllBossBits()).toBe(0x9cf7);
    expect([1, 2, 3, 6, 7].map(gymXpForLevel)).toEqual([0, 84, 204, 1092, 1624]); // 1624 = the pause menu's EXP at Lv 7
    expect(GYM_LOADOUTS.late).toMatchObject({ level: 7, weapon: 17, armor: 13, red: 46, blue: 3, abilities: 0x1f });
    expect(GYM_LOADOUTS.weak).toMatchObject({ level: 1, weapon: 0, red: 0, blue: 0, yellow: 0, abilities: 0 });
  });
});

// ------------------------------------------------------------------------------------------------ synthetic map
interface SynRoom {
  w: number;
  h: number;
  ents?: [x: number, y: number, type: number, sub: number, varA: number, varB: number][];
  doors?: [dest: string, x: number, y: number, camX?: number, camY?: number][];
}

/** An 8 MiB ROM with the core's vanilla sites and a tiny room map (sector list at 0x08001990, as the game reads it). */
function syntheticWorld(rooms: Record<string, SynRoom>): Uint8Array {
  const rom = new Uint8Array(0x800000);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.framehook!.hex), 0x043104);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.inputstamp!.hex), 0x0009a0);
  const w32 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);
  const w16 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255], a - GBA);
  const COUNTS = [45, 17, 22, 29, 22, 15, 35, 56, 23, 26, 12, 41];
  const list = 0x08600000;
  w32(0x08001990, list);
  let heap = 0x08610000;
  const alloc = (n: number) => ((heap += (n + 15) & ~15), heap - ((n + 15) & ~15));
  const roomAddr = new Map<string, number>();
  const make = (key: string, r: SynRoom) => {
    const hdr = alloc(0x24);
    roomAddr.set(key, hdr);
    const layers = alloc(16);
    const lh = alloc(8);
    rom.set([r.w, r.h], lh - GBA);
    w32(hdr + 8, layers);
    w32(layers + 8, lh);
    const el = alloc(12 * ((r.ents?.length ?? 0) + 1));
    (r.ents ?? []).forEach(([x, y, type, sub, a, b], i) => {
      w16(el + 12 * i, x);
      w16(el + 12 * i + 2, y);
      rom.set([0, type, sub, 0], el + 12 * i + 4 - GBA);
      w16(el + 12 * i + 8, a);
      w16(el + 12 * i + 10, b);
    });
    w16(el + 12 * (r.ents?.length ?? 0), 0x7fff);
    w32(hdr + 0x14, el);
    return hdr;
  };
  const empty = make('empty', { w: 1, h: 1 });
  for (const [k, r] of Object.entries(rooms)) make(k, r);
  for (let s = 0; s < 12; s++) {
    const arr = alloc(4 * COUNTS[s]!);
    w32(list + 4 * s, arr);
    for (let i = 0; i < COUNTS[s]!; i++) w32(arr + 4 * i, roomAddr.get(`${s}:${i}`) ?? empty);
  }
  for (const [k, r] of Object.entries(rooms)) {
    if (!r.doors?.length) continue;
    const dl = alloc(16 * r.doors.length);
    r.doors.forEach(([dest, x, y, cx, cy], i) => {
      w32(dl + 16 * i, roomAddr.get(dest)!);
      rom.set([x & 255, y & 255], dl + 16 * i + 4 - GBA);
      w16(dl + 16 * i + 10, cx ?? 0);
      w16(dl + 16 * i + 12, cy ?? 0);
    });
    w32(roomAddr.get(k)! + 0x18, dl);
    w16(roomAddr.get(k)! + 0x1c, r.doors.length);
  }
  return rom;
}

const BOSS_DOOR = (x: number, y: number, varA: number, bit: number): [number, number, number, number, number, number] => [x, y, 2, 2, varA, bit];
const ENEMY = (x: number, y: number, id: number, varA: number, varB = 0): [number, number, number, number, number, number] => [x, y, 1, id, varA, varB];

const WORLD: Record<string, SynRoom> = {
  // Creaking Skull (0x21, bit 11): two antechambers with its boss door; 0:9 is chosen (lower room), with the
  // camera the boss room's door record into 0:9 uses
  '0:10': { w: 2, h: 1, ents: [ENEMY(256, 176, 0x21, 1), BOSS_DOOR(8, 160, 1, 11)], doors: [['0:9', -1, 0, 272, 1280], ['0:35', 2, 0, 0, 0]] },
  '0:9': { w: 2, h: 6, ents: [BOSS_DOOR(504, 1440, 0, 11)], doors: [['0:10', 2, 5]] },
  '0:35': { w: 1, h: 2, ents: [BOSS_DOOR(8, 160, 0, 11)], doors: [['0:10', -1, 0]] },
  // a common Creaking Skull copy elsewhere (var A 0) is not a boss room
  '0:20': { w: 1, h: 1, ents: [ENEMY(100, 100, 0x21, 0)] },
  // Great Armor (0x3C, var A 0x0F, bit 15): its antechamber's door names another boss -> door-any
  '2:15': { w: 1, h: 1, ents: [ENEMY(144, 144, 0x3c, 0x0f)], doors: [['2:16', 2, 0, 0, 256]] },
  '2:16': { w: 1, h: 2, ents: [BOSS_DOOR(8, 416, 0, 4)], doors: [['2:15', -1, 1]] },
  // Graham (0x6F, bit 0): the throne-room door stands inside its 4-cell room (record cell 1): Soma goes right of it
  '9:4': { w: 1, h: 1, ents: [ENEMY(233, 175, 0x6f, 1)], doors: [['9:1', 1, 0, 512, 0]] },
  '9:1': { w: 4, h: 2, ents: [BOSS_DOOR(504, 160, 0, 0)], doors: [['9:4', 1, 0]] },
  // Julius (0x6E, bit 2): no boss door outside (record only), boss doors inside -> inside his room
  '5:6': { w: 2, h: 1, ents: [ENEMY(288, 175, 0x6e, 1), BOSS_DOOR(8, 160, 1, 2), BOSS_DOOR(504, 160, 1, 2)], doors: [['5:14', -1, 0, 0, 0], ['5:7', 2, 0, 0, 0]] },
  '5:7': { w: 1, h: 1, doors: [['5:6', -1, 0, 272, 0]] },
  '5:14': { w: 1, h: 1, doors: [['5:6', 1, 0, 0, 0]] },
  // Legion (0x6C, bit 5): reached only through a door record (no boss door object anywhere)
  '7:37': { w: 1, h: 1, ents: [ENEMY(256, 256, 0x6c, 1)], doors: [['7:36', -1, 1, 0, 0]] },
  '7:36': { w: 1, h: 1, doors: [['7:37', 1, 0]] },
  // Manticore (0x36, bit 10): no antechamber, four boss doors inside: the one on the boss's floor
  '1:6': { w: 2, h: 4, ents: [ENEMY(256, 959, 0x36, 1), BOSS_DOOR(8, 672, 1, 10), BOSS_DOOR(504, 672, 1, 10), BOSS_DOOR(8, 928, 1, 10), BOSS_DOOR(504, 928, 1, 10)], doors: [['0:20', -1, 2], ['0:20', -1, 3]] },
  // Death (0x6B, bit 1), door randomizer: the antechamber's boss door stands at its left edge, but the record into
  // Death's room is the right edge -> that door does not guard it; inside Death's room instead
  '6:7': { w: 2, h: 1, ents: [ENEMY(256, 128, 0x6b, 1), BOSS_DOOR(8, 160, 1, 1), BOSS_DOOR(504, 160, 1, 1)], doors: [['6:19', -1, 0, 0, 0]] },
  '6:19': { w: 1, h: 2, ents: [BOSS_DOOR(8, 160, 0, 1)], doors: [['6:7', 1, 0]] },
  // Chaos: phase 1 (var B 0) and the core (var B 1)
  '11:20': { w: 1, h: 1, ents: [ENEMY(128, 128, 0x70, 1, 0)] },
  '11:22': { w: 1, h: 1, ents: [ENEMY(120, 128, 0x70, 1, 1)] },
};

describe('boss gym: targets from the room data', () => {
  const rom = syntheticWorld(WORLD);
  const t = Object.fromEntries(findGymTargets(rom).map((x) => [x.id, x])) as Record<string, GymTarget>;

  it('places Soma beside the boss door on the room side, with a camera the game uses itself', () => {
    expect(t.creakingSkull).toMatchObject({ bossRoom: '0:10', room: '0:9', x: 464, y: 1440, doorX: 504, camX: 272, camY: 1280, screenX: 192, screenY: 112, method: 'door' });
    // the door names another boss (boss shuffle without the var B rewrite): still used, ranked lower
    expect(t.greatArmor).toMatchObject({ room: '2:16', x: 48, y: 416, method: 'door-any', camX: 0, camY: 256 });
    // an interior door: the side away from the record's cell
    expect(t.graham).toMatchObject({ room: '9:1', x: 544, doorX: 504, camX: 512, screenX: 32, method: 'door' });
    expect(t.julius).toMatchObject({ bossRoom: '5:6', room: '5:6', x: 48, y: 160, doorX: 8, method: 'inside' });
    expect(t.legion).toMatchObject({ room: '7:36', method: 'record', doorX: null });
    expect(t.chaos).toMatchObject({ room: '11:20', x: 120, y: 111, camX: 0, camY: 0, screenX: 120, screenY: 111, method: 'direct' });
    expect(t.chaosCore).toMatchObject({ room: '11:22', x: 80, y: 160, method: 'direct' });
    expect(t.manticore).toMatchObject({ room: '1:6', x: 48, y: 928, doorX: 8, method: 'inside' });
    expect(t.death).toMatchObject({ room: '6:7', x: 48, y: 160, method: 'inside' });
    for (const id of ['bigGolem', 'headhunter', 'balore']) expect(t[id]!.method, id).toBe('missing');
    // every placed target stays on the screen and away from the door (> 28 px: closer locks the door); the Chaos
    // targets keep the game's own warp positions
    for (const x of Object.values(t)) {
      if (x.roomPtr === null || x.method === 'direct') continue;
      expect(x.screenX).toBeGreaterThanOrEqual(16);
      expect(x.screenX).toBeLessThanOrEqual(224);
      expect(x.screenY).toBeGreaterThanOrEqual(16);
      expect(x.screenY).toBeLessThanOrEqual(112);
      if (x.doorX !== null) expect(Math.abs(x.doorX - x.x)).toBeGreaterThan(28);
    }
  });

  it('gymPlacement prefers an entry camera that shows the spot, else the cell grid', () => {
    expect(gymPlacement({ width: 3, height: 1 }, 720, 160, [{ camX: 528, camY: 0 }, { camX: 0, camY: 0 }])).toEqual({ camX: 528, camY: 0, screenX: 192, screenY: 112 });
    expect(gymPlacement({ width: 1, height: 3 }, 48, 672)).toEqual({ camX: 0, camY: 512, screenX: 48, screenY: 112 });
  });

  it('the option block holds the targets, the stage masks and the loadouts', () => {
    const targets = findGymTargets(rom);
    const opts = gymOptions({ params: { autoTarget: 'death', loadout: 'late', god: true, mailbox: true }, settings: { mods: {} } as Any, applied: ['gym'] });
    expect(opts).toMatchObject({ autoTarget: 6, loadoutMode: 3, god: true, mailbox: true });
    const b = gymOptionBlock(targets, opts);
    expect(b.length).toBe(GYM_OPT.size);
    expect(b[GYM_OPT.flags]).toBe(GYM_FLAG.mailbox | GYM_FLAG.god | GYM_FLAG.chord);
    expect([b[GYM_OPT.auto], b[GYM_OPT.loadout], b[GYM_OPT.count], b[GYM_OPT.chord]]).toEqual([6, 3, 12, 30]);
    expect([u16(b, GYM_OPT.masks), u16(b, GYM_OPT.masks + 2), u16(b, GYM_OPT.masks + 4), u16(b, GYM_OPT.allBoss)]).toEqual([0, 0x9c00, 0x9c72, 0x9cf7]);
    const cs = GYM_OPT.targets; // target 0 = Creaking Skull
    expect([u32(b, cs), u16(b, cs + 4), u16(b, cs + 6), s16(b, cs + 8), s16(b, cs + 10), b[cs + 12], b[cs + 13], b[cs + 14]]).toEqual([targets[0]!.roomPtr, 272, 1280, 192, 112, 0x21, 11, 0]);
    const chaosCore = GYM_OPT.targets + 11 * GYM_TARGET_SIZE;
    expect([b[chaosCore + 14], u16(b, chaosCore + 18)]).toEqual([2, 0x0005]); // late; Graham and Julius already beaten
    const missing = GYM_OPT.targets + 3 * GYM_TARGET_SIZE; // Big Golem: no room -> 0 (the ROM code skips it)
    expect(u32(b, missing)).toBe(0);
    const late = GYM_OPT.loadouts + 2 * GYM_LOADOUT_SIZE;
    expect([...b.subarray(late, late + 8)]).toEqual([17, 13, 0xff, 7, 46, 3, 0xff, 0x1f]);
    expect(u32(b, late + 8)).toBe(1624);
    const early = GYM_OPT.loadouts;
    expect([...b.subarray(early, early + 8)]).toEqual([20, 9, 0xff, 3, 0xff, 0, 0xff, 0xff]);
  });

  it('test HP follows the Second Julius and desperation-snake thresholds when those mods are applied', () => {
    const settings = { mods: { juliusTwin: { params: { threshold: 700 } }, chaosDesperation: { params: { threshold: 450 } } } } as Any;
    const o = gymOptions({ params: {}, settings, applied: ['juliusTwin', 'chaosDesperation', 'gym'] });
    expect(o.testHp[GYM_TARGET_IDS.indexOf('julius')]).toBe(750);
    expect(o.testHp[GYM_TARGET_IDS.indexOf('chaosCore')]).toBe(500);
    expect(o.testHp[GYM_TARGET_IDS.indexOf('death')]).toBe(50);
    expect(gymOptions({ params: {}, settings, applied: ['gym'] }).testHp.every((h) => h === 50)).toBe(true);
  });

  it('the engine writes the core, hook 0, the gym slot and the header, and nothing else', () => {
    const r = diamondLayer.apply(rom, gymOnly({ god: true }), { seed: 5 });
    expect(r.testBuild).toBe(true);
    expect(r.rom).not.toBe(rom);
    const owners = [...new Set(r.writes.map((w) => w.owner))].sort();
    expect(owners).toEqual(['core', 'credits', 'gym', 'header']);
    const allowed = [
      ...['header', 'credits', 'core', 'gym'].flatMap((m) => DS_LAYOUT.modules[m]!.rom),
      DS_LAYOUT.sites.frameHook!,
      DS_LAYOUT.sites.inputStamp!,
    ];
    for (let i = 0; i < rom.length; i++) {
      if (r.rom[i] === rom[i]) continue;
      expect(allowed.some((a) => i + GBA >= a.start && i + GBA < a.endExclusive), (i + GBA).toString(16)).toBe(true);
    }
    // hook 0 = gym_frame|1; header test flag
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table)).toBe((DS + parseInt(DS_TEMPLATES.gym!.symbols.gym_frame!, 16)) | 1);
    expect(r.rom[DS - GBA + 7]! & 1).toBe(1);
    // the option block as written decodes back to the targets
    const dec = decodeTargets(r.rom);
    expect(dec).toHaveLength(12);
    expect(dec[0]).toMatchObject({ camX: 272, camY: 1280, sx: 192, sy: 112, enemy: 0x21, bit: 11, stage: 0, testHp: 50 });
    expect(r.rom[gymOptsAddr() - GBA + GYM_OPT.flags]).toBe(GYM_FLAG.mailbox | GYM_FLAG.god | GYM_FLAG.chord);
    // spoiler and warnings
    expect(r.spoiler).toContain('  TEST BUILD (DiamondSoul debug features) - not for races');
    expect(r.spoiler.some((l) => l.startsWith('  Gym targets: Creaking Skull 0:9 (464,1440); Manticore 1:6 (48,928) [inside]; Great Armor 2:16 (48,416) [door-any]; Big Golem missing;'))).toBe(true);
    expect(r.spoiler.some((l) => l.includes('Julius Belmont 5:6 (48,160) [inside]'))).toBe(true);
    expect(r.warnings.some((w) => w.includes('Big Golem was not found'))).toBe(true);
  });

  it('production runs apply it too (practice, since 2026-10-23), as the same test build, and it refuses a ROM without any boss room', () => {
    const prod = diamondLayer.apply(rom, gymOnly(), { seed: 5, test: false });
    const dev = diamondLayer.apply(rom, gymOnly(), { seed: 5 });
    expect(prod.testBuild).toBe(true);
    expect(prod.warnings.some((w) => w.includes('test-build option'))).toBe(false);
    // the same gym, without the emulator mailbox (a dev-only option) in production
    const flags = (r: Uint8Array) => r[gymOptsAddr() - GBA + GYM_OPT.flags]!;
    expect(flags(prod.rom) & GYM_FLAG.mailbox).toBe(0);
    expect(flags(dev.rom) & GYM_FLAG.mailbox).toBe(GYM_FLAG.mailbox);
    expect(decodeTargets(prod.rom)).toEqual(decodeTargets(dev.rom));
    // (compared as a boolean: a failing toEqual would print two 8 MiB arrays)
    expect(Buffer.from(prod.rom).equals(Buffer.from(rom))).toBe(false);
    expect(gymOptions({ params: { mailbox: true }, settings: { mods: {} } as Any, applied: ['gym'], ctx: { test: false } }).mailbox).toBe(false);
    expect(gymOptions({ params: { mailbox: true }, settings: { mods: {} } as Any, applied: ['gym'], ctx: { test: true } }).mailbox).toBe(true);
    const bare = syntheticWorld({});
    expect(() => diamondLayer.apply(bare, gymOnly(), { seed: 5 })).toThrow(/no boss room/);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('boss gym on the real ROM (AOS_ROM)', () => {
  const clean = HAVE_ROM ? new Uint8Array(fs.readFileSync(ROM_PATH!)) : new Uint8Array(0);

  it('vanilla map: every target is found (calibrated in the emulator, docs/DIAMONDSOUL.md)', () => {
    const t = findGymTargets(clean);
    const row = (x: GymTarget) => `${x.room} ${x.x},${x.y} ${x.method} cam ${x.camX},${x.camY}`;
    expect(Object.fromEntries(t.map((x) => [x.id, row(x)]))).toEqual({
      creakingSkull: '0:9 464,1440 door cam 272,1280',
      manticore: '1:2 720,160 door cam 528,0',
      greatArmor: '2:16 48,416 door cam 0,256',
      bigGolem: '3:15 48,416 door cam 0,256',
      headhunter: '4:6 192,160 door cam 0,0',
      julius: '5:6 48,160 inside cam 0,0',
      death: '6:19 48,160 door cam 0,0',
      legion: '7:36 192,160 door cam 0,0',
      balore: '8:5 48,672 door cam 0,512',
      graham: '9:1 544,160 door cam 512,0',
      chaos: '11:20 120,111 direct cam 0,0',
      chaosCore: '11:22 80,160 direct cam 0,0',
    });
  });

  it('Fuse CopperSoul2026 (area randomizer + dead-end boss shuffle) + QoL: targets follow the shuffle; the gym never touches a non-test ROM', async () => {
    const identity = identifyRom(clean);
    const fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    const qol = createQolEngine();
    const s = plainPreset('CopperSoul2026');
    s.fuse.seed = 424242;
    const base = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
    s.diamond = gymOnly();
    const test = await generateCombined(clean, s, { fuse, qol }, { identity, diamondTest: true });
    expect(test.filename).toBe(base.filename.replace('.gba', '_(ds)-DSTEST.gba'));
    expect(test.spoiler).toContain('TEST BUILD');
    // production too (practice, since 2026-10-23): a -DSTEST build, never a plain-looking ROM; without the emulator
    // mailbox (dev-only), so it equals the dev build with the mailbox off
    const prod = await generateCombined(clean, s, { fuse, qol }, { identity, diamondTest: false });
    expect(prod.filename).toBe(test.filename);
    expect(prod.spoiler).toContain('TEST BUILD');
    const flags = (r: Uint8Array) => r[gymOptsAddr() - GBA + GYM_OPT.flags]!;
    expect(flags(prod.rom) & GYM_FLAG.mailbox).toBe(0);
    expect(decodeTargets(prod.rom)).toEqual(decodeTargets(test.rom));
    // targets of the final ROM: each antechamber has a door record into the boss room and a boss door of that boss
    const targets = findGymTargets(base.rom);
    const vanilla = findGymTargets(clean);
    let moved = 0;
    for (const x of targets) {
      expect(x.method, x.id).not.toBe('missing');
      if (x.method === 'door') expect(x.room).not.toBe(x.bossRoom);
      if (x.room !== vanilla.find((v) => v.id === x.id)!.room) moved++;
    }
    expect(moved).toBeGreaterThan(0); // the boss shuffle moved at least one boss behind another antechamber
    // the ROM code's table = the targets of the final ROM
    const dec = decodeTargets(test.rom);
    targets.forEach((x, i) => {
      expect(dec[i]!.room, x.id).toBe(x.roomPtr);
      expect([dec[i]!.camX, dec[i]!.camY, dec[i]!.sx, dec[i]!.sy], x.id).toEqual([x.camX, x.camY, x.screenX, x.screenY]);
    });
  });
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('boss gym in the headless emulator (tools/emu)', () => {
  it('teleports to a boss with the stage loadout and the fight starts; the L+R chord steps, refills, toggles and teleports', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    // outside the project: $AOS_EMU_OUT (the scratchpad) or the OS temp directory; removed afterwards
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-gym-'));
      } catch {
        return null; // e.g. a path longer than mkdtemp accepts on Windows
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const r = diamondLayer.apply(clean, gymOnly(), { seed: 1, cleanRom: clean, test: true });
      const romFile = path.join(dir, 'gym-test.gba');
      fs.writeFileSync(romFile, r.rom);
      fs.writeFileSync(path.join(dir, 'gym-test.json'), JSON.stringify({ targets: findGymTargets(clean) }));
      const matrix = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/gym-matrix.mjs')).href)) as Any;
      const rep = await matrix.runGymMatrix({ rom: romFile, out: dir, targets: 'creakingSkull,graham,chaosCore', 'fight-frames': 120 });
      for (const t of rep.targets) expect(t.pass, `${t.id}: ${t.error ?? ''}`).toBe(true);
      expect(rep.targets.find((t: Any) => t.id === 'graham').arrived).toMatchObject({ level: 7, weapon: 17, bossFlags: '0x9C72' });
      expect(rep.emulator.result).toBe('ok');
      const chord = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/gym-chord.mjs')).href)) as Any;
      const c = await chord.runGymChord({ rom: romFile, out: dir, steps: 3 });
      expect(c.checks).toEqual({
        notArmedEarly: true,
        armed: true,
        stepped: true,
        refilled: true,
        hooksOff: true,
        hooksOn: true,
        upRefusedOutsideFight: true,
        teleported: true,
        goCount: true,
        bossHpSet: true,
        downRefusedInFight: true,
      });
      expect(c.emulator.result).toBe('ok');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
