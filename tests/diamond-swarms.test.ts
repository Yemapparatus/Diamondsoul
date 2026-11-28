// DiamondSoul boss swarms: the shared swarm module behind the Creaking Skull, Manticore, Great Armor and Big Golem
// challenges (docs/DIAMONDSOUL-DESIGN.md 3.6, 3.7). Its own switch, Boss swarms (mod "swarms"), and the Legion
// challenge are retired since 2026-10-22: the module is written for the four challenges with its shared settings at
// their defaults (the head mapping is tested through the pure functions); the two new challenges give the same option
// bytes the retired switches gave for the same choices (goldens captured before the change):
//   * one layout for the ROM code (src-asm/diamond/swarms), the engine (mods/swarms.ts) and the emulator scripts
//     (tools/emu/scripts/swarms-lib.mjs, swarms-smoke.mjs);
//   * the template (frame hook 2, its relocations, the slot), our own code (no vendor gating);
//   * the patch-time rolls (per boss, per seed, from the module owner's stream), the option block, the kind records read
//     from the ROM and the refusal of a ROM whose spawner enemies were changed, the spoiler line;
//   * the engine writes only the core, the module's slot, hook 2, the two core sites, the header and the credits;
//     the challenges' arena effects go through the room-effect module (and are left out in a public build);
//   * with AOS_ROM: the kind records read from the clean ROM and from real pipeline outputs (Fuse CopperSoul2026 +
//     QoL in both orders = area randomizer + dead-end boss shuffle + enemy randomizer, Fuse AreaExpert alone =
//     unlimited enemy shuffle + random enemy stats, Fuse DoorAllBosses = door randomizer), the module changes only its
//     ranges there and never a byte Fuse or the QoL changed, with the room effects of the challenges and with the
//     palette mod too; DiamondSoul on with the swarm mods off changes nothing; generateCombined names the file _(ds)
//     and prints the spoiler line.
// The emulator test (spawn after the warm-up, the cap, the reserve, palettes and VRAM, a pause, the stop and clear at
// the kill) is tools/emu/scripts/swarms-smoke.mjs; nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, DsBoss, FuseEngine, PaletteProvider, QolEngine } from '../src/engines/types';
import {
  DS_BOSSES,
  MARKER_TABLE,
  MARKER_TABLE_LEN,
  arenaView,
  dsBoss,
  generateCombined,
  identifyRom,
  setDiamondBossParam,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, createDiamondLayer, diamondLayer, dsRng, hexBytes, type DsModuleTemplates } from '../src/engines/diamond/index';
import {
  SW_ALL_KINDS_MASK,
  SW_FLAG,
  SW_KINDS,
  SW_KIND_SPEC,
  SW_KREC,
  SW_OPT,
  SW_RAM,
  SW_ROW,
  SW_SPAWN_RECORD,
  SW_STATES,
  SW_STATUS,
  SW_TUNING,
  readSwarmKind,
  resolveSwarms,
  swarmHeadBytes,
  swarmRowBytes,
  swarmShared,
  swarmsSpoiler,
} from '../src/engines/diamond/mods/swarms';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { createPaletteProvider } from '../src/engines/palette/index';
import { RM_OPT } from '../src/engines/diamond/mods/roomEffects';
import crypto from 'node:crypto';
import { DEFAULT_RUNNER as RUNNER } from '../tools/tool-paths.mjs';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const DS = 0x087b0000;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** The four boss challenges, the only owners of a swarm since 2026-10-22. */
const CHALLENGES = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'] as const;

/** DiamondSoul settings: a swarm kind per challenge (its arena effect `effect` or off), and extra mods. */
function settings(kinds: Partial<Record<DsBoss, string>>, opts: { effect?: string; extra?: (d: DiamondSettings) => DiamondSettings } = {}): DiamondSettings {
  let d: DiamondSettings = { enabled: true };
  for (const m of CHALLENGES) {
    if (kinds[m] === undefined) continue;
    d = setDiamondModEnabled(d, m, true);
    d = setDiamondParam(d, m, 'swarm', kinds[m]!);
    d = setDiamondParam(d, m, 'roomEffect', opts.effect ?? 'off');
  }
  return opts.extra ? opts.extra(d) : d;
}
/** The retired switches with a swarm (Boss swarms' grid and shared settings, the Legion challenge): never read. */
const retiredToo = (d: DiamondSettings): DiamondSettings => {
  let x = setDiamondModEnabled(d, 'swarms', true);
  for (const b of ['creakingSkull', 'manticore'] as const) x = setDiamondBossParam(x, 'swarms', 'bosses', b, 'ghost');
  x = setDiamondParam(setDiamondParam(x, 'swarms', 'warmupFrames', 30), 'swarms', 'swarmMax', 1);
  return setDiamondParam(setDiamondModEnabled(x, 'legion', true), 'legion', 'swarm', 'medusaBlue');
};
const optsAddr = () => DS + parseInt(DS_TEMPLATES.swarms!.symbols.sw_opts!, 16);
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
function decodeOpts(rom: Uint8Array) {
  const o = optsAddr() - GBA;
  const rows: Record<number, { kind: number; max: number; reserve: number; mask: number }> = {};
  for (let bit = 0; bit < 16; bit++) {
    const r = o + SW_OPT.rows + bit * SW_OPT.rowSize;
    rows[bit] = { kind: rom[r]!, max: rom[r + 1]!, reserve: rom[r + 2]!, mask: rom[r + 3]! };
  }
  const kinds = [1, 2, 3, 4].map((k) => {
    const r = o + SW_OPT.kinds + (k - 1) * SW_OPT.kindSize;
    return { id: rom[r]!, parent: rom[r + 1]!, wide: rom[r + 2]!, palSub: rom[r + 3]!, varB: u16(rom, r + 4), gfx: u32(rom, r + 8), pal: u32(rom, r + 12) };
  });
  return { flags: rom[o]!, respawn: rom[o + 1]!, warmup: u16(rom, o + 2), ghostDelay: u16(rom, o + 4), minHigh: rom[o + 6]!, keepRuns: rom[o + 7]!, downFrames: rom[o + 8]!, rows, kinds };
}
const rowOf = (rom: Uint8Array, boss: DsBoss) => decodeOpts(rom).rows[dsBoss(boss)!.flagBit]!;
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
const r2 = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
// the Zombie grounding's two call sites and its trampoline (written only with a Zombie row)
const ZOMBIE_GROUND = [r2(DS_LAYOUT.sites.zombieGroundSpawner!), r2(DS_LAYOUT.sites.zombieGroundChild!), r2(DS_LAYOUT.trampolines.zombieGround!)];
const ALLOWED = [...['header', 'credits', 'core', 'swarms'].flatMap((m) => DS_LAYOUT.modules[m]!.rom.map(r2)), r2(DS_LAYOUT.sites.frameHook!), r2(DS_LAYOUT.sites.inputStamp!), ...ZOMBIE_GROUND];
// the room-effect module brings the arena effects' text label (its slot and its three string-table entries; label on by default)
const ALLOWED_WITH_EFFECTS = [...ALLOWED, ...DS_LAYOUT.modules.roomEffects!.rom.map(r2), ...DS_LAYOUT.modules.roomEffectsLabel!.rom.map(r2), r2(DS_LAYOUT.sites.rmLabelStrs!)];

// ------------------------------------------------------------------------------------------------ synthetic ROM
const ldrPc = (insn: number, lit: number) => 0x4800 | ((lit - ((insn + 4) & ~3)) / 4);
/**
 * A blank 8 MiB image with the core's EXPECT bytes and, for the four swarm kinds, the enemy-table entries and the
 * loader instructions the engine reads (encoded here from mnemonics: ldr r0,[pc,#n] / movs r1,#sub), each loading a
 * synthetic graphics header (1 slot) and palette.
 */
function synthetic(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  // the core's EXPECT bytes, and the arena effects' text label's (its string-table entries; written with the room-effect module)
  for (const m of ['core', 'roomEffectsLabel', 'swarms']) for (const e of Object.values(DS_TEMPLATES[m]!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  const w16 = (a: number, v: number) => {
    rom[a - GBA] = v & 255;
    rom[a - GBA + 1] = (v >>> 8) & 255;
  };
  const w32 = (a: number, v: number) => {
    w16(a, v & 0xffff);
    w16(a + 2, v >>> 16);
  };
  const SYN_GFX = 0x08700000;
  const SYN_PAL = 0x08700100;
  rom.set([1, 4, 0x10, 4], SYN_GFX - GBA);
  for (const k of SW_KINDS) {
    const s = SW_KIND_SPEC[k];
    w32(0x080e9644 + s.enemyId * 0x24, s.create);
    w32(0x080e9644 + s.enemyId * 0x24 + 4, s.update);
    const gl = ((s.gfxLoad + 4) & ~3) + 0x40;
    w16(s.gfxLoad, ldrPc(s.gfxLoad, gl));
    w16(s.gfxLoad + 2, 0x2100);
    w32(gl, SYN_GFX);
    const pl = ((s.palLoad + 4) & ~3) + 0x48;
    w16(s.palLoad, ldrPc(s.palLoad, pl));
    w16(s.subLoad, 0x2100 | (k === 'medusaYellow' ? 1 : 0));
    w32(pl, SYN_PAL + s.code * 0x20);
  }
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('swarms: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/swarms/swarms.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);

  it('swarms.asm constants = SW_OPT / SW_ROW / SW_KREC / SW_FLAG / SW_RAM / states / status codes', () => {
    expect([eq.SWO_FLAGS, eq.SWO_RESPAWN, eq.SWO_WARMUP, eq.SWO_GHOSTDLY, eq.SWO_MINHIGH, eq.SWO_KEEPRUNS, eq.SWO_DOWNFRAMES, eq.SWO_ROWS, eq.SWO_ROW_SIZE, eq.SWO_KINDS, eq.SWO_KIND_SIZE, eq.SWO_SIZE]).toEqual([
      SW_OPT.flags, SW_OPT.respawn, SW_OPT.warmup, SW_OPT.ghostDelay, SW_OPT.minHigh, SW_OPT.keepRuns, SW_OPT.downFrames, SW_OPT.rows, SW_OPT.rowSize, SW_OPT.kinds, SW_OPT.kindSize, SW_OPT.size,
    ]);
    expect(SW_OPT.rows + SW_OPT.rowCount * SW_OPT.rowSize).toBe(SW_OPT.kinds);
    expect(SW_OPT.kinds + SW_OPT.kindCount * SW_OPT.kindSize).toBe(SW_OPT.size);
    expect({ kind: eq.SWW_KIND, max: eq.SWW_MAX, reserve: eq.SWW_RESERVE, mask: eq.SWW_MASK }).toEqual(SW_ROW);
    expect({ id: eq.SWK_ID, parent: eq.SWK_PARENT, wide: eq.SWK_WIDE, palSub: eq.SWK_PALSUB, varB: eq.SWK_VARB, gfx: eq.SWK_GFX, pal: eq.SWK_PAL }).toEqual(SW_KREC);
    expect({ on: eq.SWF_ON, clear: eq.SWF_CLEAR, perEntry: eq.SWF_PERENTRY, bossCheck: eq.SWF_BOSSCHECK, releasePalette: eq.SWF_RELEASEPAL, preload: eq.SWF_PRELOAD }).toEqual(SW_FLAG);
    const ram: Record<string, string> = {
      state: 'SWR_STATE', status: 'SWR_STATUS', epoch: 'SWR_EPOCH', kind: 'SWR_KIND', list: 'SWR_LIST', spawner: 'SWR_SPAWNER', update: 'SWR_UPDATE', alive: 'SWR_ALIVE', peak: 'SWR_PEAK',
      spawns: 'SWR_SPAWNS', free: 'SWR_FREE', ready: 'SWR_READY', active: 'SWR_ACTIVE', pal: 'SWR_PAL', gfx: 'SWR_GFX', cleared: 'SWR_CLEARED', down: 'SWR_DOWN', retry: 'SWR_RETRY',
      preres: 'SWR_PRERES', born: 'SWR_BORN', size: 'SWR_SIZE',
    };
    for (const [k, v] of Object.entries(ram)) expect(eq[v], v).toBe((SW_RAM as Record<string, number>)[k]);
    expect(['SWS_IDLE', 'SWS_WAIT', 'SWS_ACTIVE', 'SWS_DONE', 'SWS_OFF'].map((n) => eq[n])).toEqual(SW_STATES.map((_, i) => i));
    expect(['SWST_NONE', 'SWST_WARMUP', 'SWST_ACTIVE', 'SWST_NO_PALETTE', 'SWST_NO_VRAM', 'SWST_NO_SLOTS', 'SWST_SPAWN_FAILED', 'SWST_LOST', 'SWST_STOP_KILL', 'SWST_STOP_DONE', 'SWST_LIMIT'].map((n) => eq[n])).toEqual(
      SW_STATUS.map((_, i) => i),
    );
    expect(eq.SW_REC).toBe(SW_SPAWN_RECORD - 0x0203f2a0);
    // the RAM block = layout.json's, and fits it; the spawn record is the core's uid-0x3F record
    const block = DS_LAYOUT.modules.swarms!.ram[0]!;
    expect(block.start).toBe(SW_RAM.base);
    expect(block.endExclusive - block.start).toBe(SW_RAM.size);
    const layoutJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/layout.json'), 'utf8'));
    expect(layoutJson.spawnUids['0x3F']).toMatch(/swarm/);
    expect(DS_LAYOUT.modules.swarms!.hook).toBe(2);
  });

  it('the kinds: codes, enemy ids, parent links and spawner modes as the vanilla spawners use them (docs/re/diamond/bosses.md 3.1)', () => {
    expect(SW_KINDS).toEqual(['ghost', 'wingedSkeleton', 'medusaBlue', 'medusaYellow', 'zombie']);
    expect(SW_KINDS.map((k) => SW_KIND_SPEC[k].code)).toEqual([1, 2, 3, 4, 5]);
    expect(SW_KINDS.map((k) => [SW_KIND_SPEC[k].enemyId, SW_KIND_SPEC[k].parentOff, SW_KIND_SPEC[k].wide, SW_KIND_SPEC[k].varB])).toEqual([
      [0x0e, 0x14, false, 0], // Ghost: var B = delay (the Ghost delay parameter)
      [0x14, 0x18, true, 1],
      [0x39, 0x1c, true, 2], // Medusa Head: var B & 2 = spawner, & 1 = yellow
      [0x39, 0x1c, true, 3],
      [0x01, 0x18, true, 1], // Zombie (since 2026-11-06): var B != 0 = spawner (Zombie_Create 0x0807ABFC), child +0x18 = spawner (0x0807AB7A)
    ]);
    expect(SW_ALL_KINDS_MASK).toBe(0x1f);
  });

  it('the emulator scripts read the same RAM, kinds and PRNG model', async () => {
    const lib = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/swarms-lib.mjs')).href)) as Any;
    for (const k of Object.keys(lib.SW)) expect(lib.SW[k], k).toBe((SW_RAM as Record<string, number>)[k]);
    expect(lib.SW_STATES).toEqual([...SW_STATES]);
    expect(lib.SW_STATUS).toEqual([...SW_STATUS]);
    for (const k of SW_KINDS) {
      const s = SW_KIND_SPEC[k];
      expect(lib.KIND_INFO[s.code], k).toEqual({ name: k, id: s.enemyId, parent: s.parentOff, wide: s.wide });
    }
    expect(lib.SWARM_BOSSES).toEqual([...CHALLENGES]);
    for (const b of DS_BOSSES) {
      expect(lib.ENEMY_IDS[b.id], b.id).toBe(b.enemyId);
      expect(lib.FLAG_BITS[b.id], b.id).toBe(b.flagBit);
    }
    // the smoke test's model of the core's ds_prng (xorshift32) and sw_pick
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/swarms-smoke.mjs')).href)) as Any;
    let x = 0x9e3779b9;
    const seen = new Set<number>();
    for (let i = 0; i < 64; i++) {
      x = smoke.xorshift32(x);
      expect(x).toBeGreaterThan(0);
      seen.add(smoke.predictPick(0x0f, x));
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4]);
    expect(smoke.predictPick(0b0100, 12345)).toBe(3);
    // all five kinds (the per-entry mask since 2026-11-06)
    const seen5 = new Set<number>();
    for (let i = 0; i < 128; i++) {
      x = smoke.xorshift32(x);
      seen5.add(smoke.predictPick(SW_ALL_KINDS_MASK, x));
    }
    expect([...seen5].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(smoke.predictPick(0b10000, 12345)).toBe(5);
  });

  it('the template: frame hook 2, the option block, the slot, its relocations; our own code', () => {
    const t = DS_TEMPLATES.swarms!;
    expect(t.placeholder).toBeFalsy();
    expect(t.stub).toBeFalsy();
    expect(DS_LAYOUT.modules.swarms!.vendor).toBeFalsy();
    expect(t.frameHook).toEqual({ index: 2, label: 'sw_frame' });
    expect(parseInt(t.symbols.sw_opts_end!, 16) - parseInt(t.symbols.sw_opts!, 16)).toBe(SW_OPT.size);
    const code = t.templates.swarms_code!;
    expect(code.site).toBe('DS+0x3000');
    expect(code.len).toBeLessThanOrEqual(0x1000);
    expect(parseInt(t.symbols.sw_end!, 16)).toBeLessThanOrEqual(0x4000);
    // the code, and (Zombie swarms only) Zombie_Create's two GroundEntity calls and their trampoline
    expect(Object.keys(t.templates).sort()).toEqual(['sw_zground_child', 'sw_zground_spawner', 'sw_zground_tramp', 'swarms_code']);
    expect(t.expect).toEqual({
      zombiegroundchild: { site: '0x0807ACB2', len: 4, hex: 'f0f771f9' }, // bl 0x0806AF98 (GroundEntity)
      zombiegroundspawner: { site: '0x0807AC20', len: 4, hex: 'f0f7baf9' },
    });
    expect(t.templates.sw_zground_tramp).toMatchObject({ site: '0x08107548', len: 8, hex: '004b1847{u32(ds:swarms.sw_ground|1)}' }); // ldr r3,[pc]; bx r3
    // holes: the option block, the module RAM, the core's spawn record, and BLs into the core; nothing else moves
    expect([...new Set([...code.hex.matchAll(/\{[^}]+\}/g)].map((m) => m[0]))].sort()).toEqual(
      ['{bl(ds:core.ds_call_r1)}', '{bl(ds:core.ds_call_r2)}', '{bl(ds:core.ds_prng)}', '{bl(ds:core.ds_spawn)}', '{u32(dsram+0x240)}', '{u32(dsram+0x2C4)}', '{u32(ds:swarms.sw_opts)}'].sort(),
    );
    expect(fs.readFileSync(path.join(ROOT, 'src-asm/diamond/swarms/swarms.asm'), 'utf8')).toMatch(/Our own work/);
  });
});

// ------------------------------------------------------------------------------------------------ rolls
describe('swarms: per-boss rolls, rows, option head', () => {
  const rng = (seed: number) => (boss: DsBoss) => dsRng(`swarms/boss/${boss}`, seed);

  it('owners, fixed kinds, max alive and reserve per boss; "off" and the bosses without a swarm are left out', () => {
    let d = settings({ creakingSkull: 'ghost', manticore: 'off', greatArmor: 'medusaYellow', bigGolem: 'wingedSkeleton' }, { extra: retiredToo });
    // each challenge has its own caps (Boss swarms' were shared by Creaking Skull and Manticore)
    d = setDiamondParam(setDiamondParam(d, 'creakingSkull', 'swarmMax', 2), 'creakingSkull', 'swarmReserve', 12);
    const rows = resolveSwarms(arenaView(d), rng(1), false);
    expect(rows.map((r) => [r.boss, r.owner, r.kind, r.maxAlive, r.reserve, r.rolled])).toEqual([
      ['creakingSkull', 'creakingSkull', 'ghost', 2, 12, false],
      ['greatArmor', 'greatArmor', 'medusaYellow', 3, 8, false],
      ['bigGolem', 'bigGolem', 'wingedSkeleton', 3, 8, false],
    ]);
    const bytes = swarmRowBytes(rows);
    expect([...bytes.subarray(11 * 4, 11 * 4 + 4)]).toEqual([1, 2, 12, 0]); // Creaking Skull = BossFlags bit 11
    expect([...bytes.subarray(15 * 4, 15 * 4 + 4)]).toEqual([4, 3, 8, 0]); // Great Armor bit 15
    expect([...bytes.subarray(12 * 4, 12 * 4 + 4)]).toEqual([2, 3, 8, 0]); // Big Golem bit 12
    expect([...bytes.subarray(5 * 4, 5 * 4 + 4)]).toEqual([0, 0, 0, 0]); // Legion: its challenge is retired
    expect([...bytes.subarray(10 * 4, 10 * 4 + 4)]).toEqual([0, 0, 0, 0]); // Manticore off (Boss swarms' Ghosts ignored)
  });

  it('"random kind" is rolled per boss and seed from swarms/boss/<boss>, independent of every other setting', () => {
    const d = settings({ creakingSkull: 'random', greatArmor: 'random', bigGolem: 'random' });
    const seen = new Set<string>();
    for (let seed = 0; seed < 60; seed++) {
      const rows = resolveSwarms(arenaView(d), rng(seed), false);
      expect(rows.map((r) => r.boss)).toEqual(['creakingSkull', 'greatArmor', 'bigGolem']);
      for (const r of rows) {
        expect(r.rolled).toBe(true);
        expect(r.kind).toBe(SW_KINDS[dsRng(`swarms/boss/${r.boss}`, seed).int(5)]);
        seen.add(r.kind!);
      }
      // other bosses switched on, other mods on, arena effects on, the retired switches: the three rolls stay
      const more = settings({ creakingSkull: 'random', manticore: 'ghost', greatArmor: 'random', bigGolem: 'random' }, { effect: 'windy', extra: (x) => retiredToo(setDiamondModEnabled(x, 'deathSickles', true)) });
      const rows2 = resolveSwarms(arenaView(more), rng(seed), false);
      for (const b of ['creakingSkull', 'greatArmor', 'bigGolem']) expect(rows2.find((r) => r.boss === b)!.kind).toBe(rows.find((r) => r.boss === b)!.kind);
    }
    expect([...seen].sort()).toEqual([...SW_KINDS].sort());
  });

  it('the per-entry test switch: random bosses get every kind in the mask, fixed ones keep theirs', () => {
    // (a shared test switch of the retired owner: tested through the pure functions)
    const rows = resolveSwarms(arenaView(settings({ manticore: 'ghost', greatArmor: 'random' })), rng(3), true);
    expect(rows.map((r) => [r.boss, r.kind, r.rolled])).toEqual([
      ['manticore', 'ghost', false],
      ['greatArmor', null, false],
    ]);
    const bytes = swarmRowBytes(rows);
    expect([...bytes.subarray(15 * 4, 15 * 4 + 4)]).toEqual([1, 3, 8, 0x1f]);
    expect(bytes[10 * 4 + 3]).toBe(0);
    expect(swarmHeadBytes(rows, swarmShared({ rollPerEntry: true }))[0]! & SW_FLAG.perEntry).toBe(SW_FLAG.perEntry);
  });

  it('shared parameters -> option head; the fixed tuning', () => {
    const rows = resolveSwarms(arenaView(settings({ greatArmor: 'ghost' })), rng(1), false);
    const h = swarmHeadBytes(rows, swarmShared({}));
    expect(h.length).toBe(SW_OPT.rows);
    expect(h[SW_OPT.flags]).toBe(SW_FLAG.on | SW_FLAG.clear | SW_FLAG.releasePalette | SW_FLAG.bossCheck | SW_FLAG.preload);
    expect([h[SW_OPT.respawn], u16(h, SW_OPT.warmup), u16(h, SW_OPT.ghostDelay), h[SW_OPT.minHigh], h[SW_OPT.keepRuns], h[SW_OPT.downFrames]]).toEqual([
      SW_TUNING.respawn, 120, 90, SW_TUNING.minHigh, SW_TUNING.keepRuns, SW_TUNING.downFrames,
    ]);
    expect(swarmHeadBytes(rows, swarmShared({ clearOnDefeat: false, warmupFrames: 30, ghostDelay: 200 }))[0]).toBe(SW_FLAG.on | SW_FLAG.bossCheck | SW_FLAG.preload);
    expect(u16(swarmHeadBytes(rows, swarmShared({ warmupFrames: 30 })), SW_OPT.warmup)).toBe(30);
    expect(swarmHeadBytes([], swarmShared({}))[0]! & SW_FLAG.on).toBe(0);
  });

  it('the spoiler line spells out every roll, count, reserve and switch', () => {
    const rows = resolveSwarms(arenaView(settings({ manticore: 'ghost', greatArmor: 'random' })), rng(424242), false);
    const ga = SW_KINDS[dsRng('swarms/boss/greatArmor', 424242).int(SW_KINDS.length)]!;
    const label = { ghost: 'Ghosts', wingedSkeleton: 'Winged Skeletons', medusaBlue: 'Medusa Heads (blue)', medusaYellow: 'Medusa Heads (yellow)', zombie: 'Zombies' }[ga];
    expect(swarmsSpoiler(rows, swarmShared({}))).toBe(
      `Swarms: Manticore Ghosts, at most 3 at once, 8 room slots kept free; Great Armor ${label} (rolled per seed), at most 3 at once, 8 room slots kept free; ` +
        'starts 120 frames after the fight starts and the boss is up; a Ghost at most every 90 frames; stops and clears the swarm at the killing blow',
    );
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
describe('swarms: engine on a synthetic ROM', () => {
  it('writes the core, the module slot, hook 2, the core sites, the header and the credits, nothing else', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, settings({ creakingSkull: 'ghost', manticore: 'medusaYellow' }), { seed: 5 });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'header', 'swarms']);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 8)).toBe((DS + parseInt(DS_TEMPLATES.swarms!.symbols.sw_frame!, 16)) | 1);
    expect(u32(r.rom, table)).toBe(0); // no gym
    const o = decodeOpts(r.rom);
    expect(o.flags).toBe(SW_FLAG.on | SW_FLAG.clear | SW_FLAG.releasePalette | SW_FLAG.bossCheck | SW_FLAG.preload);
    expect([o.warmup, o.ghostDelay]).toEqual([120, 90]); // the shared defaults (their owner, Boss swarms, is retired)
    expect(rowOf(r.rom, 'creakingSkull')).toEqual({ kind: 1, max: 3, reserve: 8, mask: 0 });
    expect(rowOf(r.rom, 'manticore')).toEqual({ kind: 4, max: 3, reserve: 8, mask: 0 });
    expect(Object.values(o.rows).filter((x) => x.kind).length).toBe(2);
    // only the used kinds' records, read from the (synthetic) loaders
    expect(o.kinds[0]).toEqual({ id: 0x0e, parent: 0x14, wide: 0, palSub: 0, varB: 0, gfx: 0x08700000, pal: 0x08700120 });
    expect(o.kinds[3]).toEqual({ id: 0x39, parent: 0x1c, wide: 1, palSub: 1, varB: 3, gfx: 0x08700000, pal: 0x08700180 });
    expect(o.kinds[1]!.id).toBe(0);
    expect(o.kinds[2]!.id).toBe(0);
    expect(r.spoiler.find((l) => l.startsWith('  Swarms:'))).toMatch(/^ {2}Swarms: Creaking Skull Ghosts, at most 3 at once, 8 room slots kept free; Manticore Medusa Heads \(yellow\), .*starts 120 frames .*a Ghost at most every 90 frames/);
    // the retired switches add nothing: the same ROM
    expect(Buffer.from(diamondLayer.apply(rom, settings({ creakingSkull: 'ghost', manticore: 'medusaYellow' }, { extra: retiredToo }), { seed: 5 }).rom).equals(Buffer.from(r.rom))).toBe(true);
  });

  it('a challenge with its swarm off does not write the swarm module; the retired switches alone write nothing', () => {
    const r = diamondLayer.apply(synthetic(), settings({ manticore: 'off' }), { seed: 1 });
    expect(r.writes.some((w) => w.owner === 'swarms')).toBe(false);
    expect(r.spoiler.some((l) => l.includes('Manticore challenge: the swarm and the arena effect are both off'))).toBe(true);
    expect(diamondLayer.apply(synthetic(), retiredToo({ enabled: true }), { seed: 1 }).writes).toEqual([]);
  });

  it('the challenges go through the shared module (its owner off: its shared defaults), notes for an empty challenge', () => {
    const r = diamondLayer.apply(synthetic(), settings({ creakingSkull: 'off', greatArmor: 'random', bigGolem: 'ghost' }), { seed: 424242 });
    const ga = SW_KINDS[dsRng('swarms/boss/greatArmor', 424242).int(SW_KINDS.length)]!;
    expect(rowOf(r.rom, 'greatArmor').kind).toBe(SW_KIND_SPEC[ga].code);
    expect(rowOf(r.rom, 'bigGolem')).toEqual({ kind: 1, max: 3, reserve: 8, mask: 0 });
    expect(rowOf(r.rom, 'creakingSkull').kind).toBe(0);
    expect(rowOf(r.rom, 'legion').kind).toBe(0);
    expect(decodeOpts(r.rom).warmup).toBe(120);
    expect(r.spoiler.some((l) => l.includes('Not in effect: Creaking Skull challenge: the swarm and the arena effect are both off'))).toBe(true);
    // Great Armor's arena effect off: the room-effect module is not written
    expect(r.writes.some((w) => w.owner === 'roomEffects')).toBe(false);
  });

  it('a challenge with an arena effect also writes the room-effect module; a public build leaves only that part out', () => {
    const d = settings({ greatArmor: 'ghost' }, { effect: 'windy' });
    const r = diamondLayer.apply(synthetic(), d, { seed: 1 });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'header', 'roomEffects', 'roomEffectsLabel', 'swarms']);
    for (const a of diff(synthetic(), r.rom)) expect(inside(a, ALLOWED_WITH_EFFECTS), a.toString(16)).toBe(true);
    const stub = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-stub/diamond/roomEffects.json'), 'utf8')) as DsModuleTemplates;
    const pub = createDiamondLayer({ templates: { ...DS_TEMPLATES, roomEffects: stub } });
    const p = pub.apply(synthetic(), d, { seed: 1 });
    expect(p.warnings.some((w) => w.includes('Great Armor challenge: roomEffects is not included in this build'))).toBe(true);
    expect(p.writes.some((w) => w.owner === 'roomEffects')).toBe(false);
    expect(rowOf(p.rom, 'greatArmor')).toEqual({ kind: 1, max: 3, reserve: 8, mask: 0 });
  });

  it('refuses a ROM whose spawner enemies or loaders were changed (MOD_PRECHECK), naming the enemy', () => {
    const rom = synthetic();
    rom[0x080e9644 + 0x14 * 0x24 - GBA] ^= 0x10; // Winged Skeleton's create pointer
    expect(() => diamondLayer.apply(rom, settings({ greatArmor: 'wingedSkeleton' }), { seed: 1 })).toThrow(/Boss swarms: enemy 0x14 no longer has its original create \/ update functions \(Winged Skeletons\)/);
    // a kind no row uses is not read
    expect(() => diamondLayer.apply(rom, settings({ greatArmor: 'ghost' }), { seed: 1 })).not.toThrow();
    const rom2 = synthetic();
    rom2[SW_KIND_SPEC.ghost.gfxLoad + 1 - GBA] = 0x20; // no longer ldr r0,[pc,#n]
    expect(() => diamondLayer.apply(rom2, settings({ creakingSkull: 'ghost' }), { seed: 1 })).toThrow(/graphics loader is not the original code \(Ghosts\)/);
    const rom3 = synthetic();
    rom3[0x08700000 + 3 - GBA] = 8; // graphics of two slots
    expect(() => diamondLayer.apply(rom3, settings({ creakingSkull: 'medusaBlue' }), { seed: 1 })).toThrow(/no longer fit one OBJ VRAM slot/);
    expect(() => readSwarmKind(rom3, 'medusaBlue')).toThrow(/MOD_PRECHECK|no longer fit/);
  });

  it('deterministic, and DiamondSoul on with the challenges off (parameters changed) and the retired switches writes nothing', () => {
    const d = settings({ creakingSkull: 'random', manticore: 'random', greatArmor: 'random' });
    expect(Buffer.from(diamondLayer.apply(synthetic(), d, { seed: 9 }).rom).equals(Buffer.from(diamondLayer.apply(synthetic(), d, { seed: 9 }).rom))).toBe(true);
    const off: DiamondSettings = { ...retiredToo({ enabled: true }) };
    off.mods = { ...off.mods, greatArmor: { enabled: false, params: { swarm: 'ghost' } }, manticore: { enabled: false, params: { swarm: 'medusaBlue' } } };
    const rom = synthetic();
    const r = diamondLayer.apply(rom, off, { seed: 9 });
    expect(r.writes).toEqual([]);
    expect(r.rom).toBe(rom);
  });
});

// ------------------------------------------------------------------------------------------------ Zombie grounding
// Zombie_Create's two GroundEntity calls go through sw_ground when a boss can get a Zombie swarm (a child placed inside
// a boss arena's wall made GroundEntity loop forever: seen at Big Golem in the emulator, 2026-11-06).
const GROUND_ENTITY = 0x0806af98;
const POINT_COLLISION = 0x08001d94;
const GAME_PTR = 0x084f0b14;
const SITE_SPAWNER = 0x0807ac20;
const SITE_CHILD = 0x0807acb2;
const TRAMP = 0x08107548;
const rd32b = (b: Uint8Array, a: number) => (b[a - GBA]! | (b[a - GBA + 1]! << 8) | (b[a - GBA + 2]! << 16) | (b[a - GBA + 3]! << 24)) >>> 0;
const blTarget = (b: Uint8Array, a: number) => {
  const hi = b[a - GBA]! | (b[a - GBA + 1]! << 8);
  const lo = b[a - GBA + 2]! | (b[a - GBA + 3]! << 8);
  return a + 4 + ((((hi & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1));
};

interface GroundCase { camX: number; camY: number; sx: number; sy: number; coll: (x: number, y: number) => number }
/**
 * Runs the written code on a small Thumb model from a Zombie_Create call site (its BL, the trampoline, sw_ground) to
 * the instruction after the BL. The game's collision probe and GroundEntity are stubs: the probe answers from
 * `coll`, GroundEntity is only recorded.
 */
function runGround(rom: Uint8Array, site: number, c: GroundCase) {
  const ram = new Map<number, number>();
  const w8 = (a: number, v: number) => ram.set(a >>> 0, v & 0xff);
  const w16 = (a: number, v: number) => (w8(a, v), w8(a + 1, v >> 8));
  const w32 = (a: number, v: number) => (w16(a, v), w16(a + 2, v >>> 16));
  const rd8 = (a: number) => (a >= GBA && a < GBA + rom.length ? rom[a - GBA]! : (ram.get(a >>> 0) ?? 0));
  const rd16 = (a: number) => rd8(a) | (rd8(a + 1) << 8);
  const rd32 = (a: number) => (rd16(a) | (rd16(a + 2) << 16)) >>> 0;
  const GAME = 0x02000000;
  const ENT = 0x02001000;
  const Y0 = (c.sy << 16) | 0x1234; // 16.16, a fraction to see it kept
  w16(GAME + 0xa094 + 6, c.camX);
  w16(GAME + 0xa094 + 10, c.camY);
  w16(ENT + 0x42, c.sx);
  w32(ENT + 0x44, Y0);
  const probes: [number, number][] = [];
  const grounds: number[] = [];
  const RET = site + 4;
  const r = new Array<number>(16).fill(0);
  r[0] = ENT;
  [r[4], r[5], r[6], r[7]] = [0x44, 0x55, 0x66, 0x77];
  r[13] = 0x03007f00;
  let N = false, Z = false, C = false, V = false;
  const nz = (v: number) => ((N = (v | 0) < 0), (Z = (v >>> 0) === 0), v >>> 0);
  const sub = (a: number, b: number) => {
    const res = (a - b) >>> 0;
    C = a >>> 0 >= b >>> 0;
    V = (((a ^ b) & (a ^ res)) >>> 31) === 1;
    return nz(res);
  };
  const add = (a: number, b: number) => {
    const res = (a + b) >>> 0;
    C = res < a >>> 0;
    V = ((~(a ^ b) & (a ^ res)) >>> 31) === 1;
    return nz(res);
  };
  const cond = (cc: number) => [Z, !Z, C, !C, N, !N, V, !V, C && !Z, !C || Z, N === V, N !== V, !Z && N === V, Z || N !== V][cc]!;
  const romWord = (a: number) => (a === GAME_PTR ? GAME : rd32(a)); // the game's pointer (zero on the synthetic ROM)
  let pc = site;
  for (let steps = 0; steps < 20000; steps++) {
    if (pc === RET) return { probes, grounds, y: rd32(ENT + 0x44), y0: Y0, kept: r[4] === 0x44 && r[5] === 0x55 && r[6] === 0x66 && r[7] === 0x77, sp: r[13] };
    if (pc === POINT_COLLISION) {
      probes.push([r[0]! | 0, r[1]! | 0]);
      r[0] = c.coll(r[0]! | 0, r[1]! | 0) >>> 0;
      [r[1], r[2], r[3]] = [0xdead1, 0xdead2, 0xdead3]; // the callee may clobber r0-r3
      pc = r[14]! & ~1;
      continue;
    }
    if (pc === GROUND_ENTITY) {
      grounds.push(r[0]!);
      [r[1], r[2], r[3]] = [0xdead1, 0xdead2, 0xdead3];
      pc = r[14]! & ~1;
      continue;
    }
    const op = rd16(pc);
    let next = pc + 2;
    const rd = op & 7, rn = (op >> 3) & 7, rm = (op >> 6) & 7, imm5 = (op >> 6) & 31, rh = (op >> 8) & 7;
    if ((op & 0xfe00) === 0xb400) { // push
      const vals = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i)).map((i) => r[i]!).concat(op & 0x100 ? [r[14]!] : []);
      r[13] -= 4 * vals.length;
      vals.forEach((v, i) => w32(r[13]! + 4 * i, v));
    } else if ((op & 0xfe00) === 0xbc00) { // pop
      const regs = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i));
      regs.forEach((reg, i) => (r[reg] = rd32(r[13]! + 4 * i)));
      if (op & 0x100) next = rd32(r[13]! + 4 * regs.length) & ~1;
      r[13] += 4 * (regs.length + (op & 0x100 ? 1 : 0));
    } else if ((op & 0xf800) === 0x0000) { const v = r[rn]!; if (imm5) C = ((v >>> (32 - imm5)) & 1) === 1; r[rd] = nz(v << imm5); } // lsls #imm
    else if ((op & 0xfe00) === 0x1800) r[rd] = add(r[rn]!, r[rm]!); // adds rd,rn,rm
    else if ((op & 0xfe00) === 0x1a00) r[rd] = sub(r[rn]!, r[rm]!); // subs rd,rn,rm
    else if ((op & 0xfe00) === 0x1c00) r[rd] = add(r[rn]!, rm); // adds rd,rn,#imm3 (mov rd,rn)
    else if ((op & 0xf800) === 0x2000) r[rh] = nz(op & 0xff); // movs rd,#imm
    else if ((op & 0xf800) === 0x2800) sub(r[rh]!, op & 0xff); // cmp rn,#imm
    else if ((op & 0xf800) === 0x3000) r[rh] = add(r[rh]!, op & 0xff); // adds rd,#imm
    else if ((op & 0xf800) === 0x3800) r[rh] = sub(r[rh]!, op & 0xff); // subs rd,#imm
    else if ((op & 0xffc0) === 0x4240) r[rd] = sub(0, r[rn]!); // negs
    else if ((op & 0xffc0) === 0x4280) sub(r[rd]!, r[rn]!); // cmp rn,rm
    else if ((op & 0xff87) === 0x4700) next = r[(op >> 3) & 15]! & ~1; // bx
    else if ((op & 0xf800) === 0x4800) r[rh] = romWord(((pc + 4) & ~3) + (op & 0xff) * 4); // ldr rd,[pc,#imm]
    else if ((op & 0xfe00) === 0x5e00) r[rd] = ((rd16(r[rn]! + r[rm]!) << 16) >> 16) >>> 0; // ldrsh rd,[rn,rm]
    else if ((op & 0xf800) === 0x6800) r[rd] = (r[rn]! >= GBA && r[rn]! < GBA + rom.length ? romWord(r[rn]! + imm5 * 4) : rd32(r[rn]! + imm5 * 4)); // ldr rd,[rn,#imm]
    else if ((op & 0xf800) === 0x6000) w32(r[rn]! + imm5 * 4, r[rd]!); // str rd,[rn,#imm]
    else if ((op & 0xf000) === 0xd000 && (op & 0x0f00) < 0x0e00) { if (cond((op >> 8) & 15)) next = pc + 4 + ((op << 24) >> 23); } // b<cond>
    else if ((op & 0xf800) === 0xe000) next = pc + 4 + ((op << 21) >> 20); // b
    else if ((op & 0xf800) === 0xf000) { // bl
      const lo = rd16(pc + 2);
      r[14] = (pc + 4) | 1;
      next = pc + 4 + ((((op & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1));
    } else throw new Error(`unexpected opcode ${op.toString(16)} at ${pc.toString(16)}`);
    pc = next;
  }
  throw new Error('sw_ground did not return');
}

/** The probes the game's GroundEntity makes (0x0806AF98), or null when it never returns (within `limit` probes). */
function gameProbes(c: GroundCase, limit = 5000): number[] | null {
  const x = c.camX + c.sx;
  let y = c.sy;
  const out = [c.camY + y];
  const first = (c.coll(x, c.camY + y) << 16) | 0;
  if (first < 0) {
    for (;;) {
      if (((c.coll(x, c.camY + y) << 16) | 0) === 0) return out;
      y -= 8;
      out.push(c.camY + y);
      if (out.length > limit) return null;
    }
  }
  for (;;) {
    if (((c.coll(x, c.camY + y) << 16) | 0) !== 0) return out;
    y += 8;
    out.push(c.camY + y);
    if (out.length > limit) return null;
  }
}

describe('Zombie swarms: the bounded grounding (Zombie_Create\'s GroundEntity calls)', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/swarms/swarms.asm'), 'utf8');
  const STEPS = Number(/^SW_GROUND_STEPS\s+equ\s+(\d+)/m.exec(asm)![1]);
  // the synthetic ROM is its own clean ROM (the trampoline slot is compared with it, not with the real text's CRC)
  const zombieRom = () => diamondLayer.apply(synthetic(), settings({ greatArmor: 'zombie' }), { seed: 1, cleanRom: synthetic() }).rom;

  it('written only when a boss can get Zombies: both calls into the trampoline, the trampoline into sw_ground', () => {
    expect(STEPS).toBe(32);
    const z = zombieRom();
    for (const site of [SITE_SPAWNER, SITE_CHILD]) expect(blTarget(z, site), site.toString(16)).toBe(TRAMP);
    expect([...z.subarray(TRAMP - GBA, TRAMP - GBA + 4)]).toEqual([0x00, 0x4b, 0x18, 0x47]); // ldr r3,[pc]; bx r3
    expect(rd32b(z, TRAMP + 4)).toBe((DS + parseInt(DS_TEMPLATES.swarms!.symbols.sw_ground!, 16)) | 1);
    // a rolled kind that came out as Zombies writes them too; every other kind leaves the game's calls
    for (const kind of ['ghost', 'wingedSkeleton', 'medusaBlue', 'medusaYellow']) {
      const o = diamondLayer.apply(synthetic(), settings({ creakingSkull: kind, greatArmor: kind }), { seed: 1 }).rom;
      for (const site of [SITE_SPAWNER, SITE_CHILD]) expect(blTarget(o, site), `${kind} ${site.toString(16)}`).toBe(GROUND_ENTITY);
      expect(o.subarray(TRAMP - GBA, TRAMP - GBA + 8).every((b) => b === 0), kind).toBe(true);
    }
    let zombieSeen = 0;
    for (let seed = 0; seed < 40; seed++) {
      const d = settings({ greatArmor: 'random' });
      const rolled = resolveSwarms(arenaView(d), (boss) => dsRng(`swarms/boss/${boss}`, seed), false)[0]!.kind;
      const o = diamondLayer.apply(synthetic(), d, { seed, cleanRom: synthetic() }).rom;
      expect(blTarget(o, SITE_CHILD), `seed ${seed} ${rolled}`).toBe(rolled === 'zombie' ? TRAMP : GROUND_ENTITY);
      if (rolled === 'zombie') zombieSeen++;
    }
    expect(zombieSeen).toBeGreaterThan(0);
  });

  const cam = { camX: 272, camY: 48, sx: 210, sy: 143 };
  const CASES: Record<string, GroundCase> = {
    'floor below (steps down)': { ...cam, coll: (_x, y) => (y >= 205 ? 1 : 0) },
    'already on a floor tile': { ...cam, coll: () => 1 },
    'inside the ground, air above (steps up)': { ...cam, coll: (_x, y) => (y >= 150 ? 0x8001 : 0) },
    'a floor 240 px below (just inside the limit)': { ...cam, coll: (_x, y) => (y >= 191 + 240 ? 1 : 0) },
    'a wall column, solid all the way (the Big Golem hang)': { ...cam, coll: () => 0x8001 },
    'no floor at all': { ...cam, coll: () => 0 },
    'a floor 300 px below (past the limit)': { ...cam, coll: (_x, y) => (y >= 191 + 300 ? 1 : 0) },
  };

  for (const [name, c] of Object.entries(CASES)) {
    it(`${name}: the game's probes, then GroundEntity, or the Zombie left 8 px up`, () => {
      const z = zombieRom();
      for (const site of [SITE_SPAWNER, SITE_CHILD]) {
        const res = runGround(z, site, c);
        expect(res.kept, 'r4-r7 kept').toBe(true);
        expect(res.sp).toBe(0x03007f00);
        for (const [x] of res.probes) expect(x).toBe(c.camX + c.sx);
        const game = gameProbes(c);
        if (game && game.length <= STEPS) {
          // the same probes as the game's loop, then the game's own GroundEntity on the entity, which we leave alone
          expect(res.probes.map(([, y]) => y)).toEqual(game);
          expect(res.grounds).toEqual([0x02001000]);
          expect(res.y).toBe(res.y0);
        } else {
          // the game would loop forever (or far off screen): no GroundEntity, the entity 8 px up (Zombie_Create drops it)
          expect(res.grounds).toEqual([]);
          expect(res.probes.length).toBe(STEPS);
          expect(res.y).toBe((res.y0 - 0x80000) >>> 0);
        }
      }
    });
  }
});

// ------------------------------------------------------------------------------------------------ goldens
// The Creaking Skull and Manticore challenges (2026-10-22) replaced Boss swarms + Windy / bouncy arenas for those two
// bosses. Before the change the option bytes the engine writes (rm_opts: flags, warm-up, modes, intro list; sw_opts:
// all of it) were captured on this synthetic ROM for the old settings (the same choices through the two retired
// switches, Great Armor / Big Golem through their challenges as now) on three seeds; SHA-1 (first 16 hex digits) of
// rm_opts [0, 4) + [8, 0x18) + [0x40, 0x50) + sw_opts. The same choices through the new challenges must give them.
// (Verified the same way on the real ROM, outside the project, together with the whole DiamondSoul block with the
// header's applied bits and settings hash zeroed: identical; only the spoiler's line order changed.)
describe('Creaking Skull and Manticore challenges: the option bytes of the retired switches (goldens)', () => {
  type V = { cs?: [string, string]; man?: [string, string]; ga?: boolean; bg?: boolean };
  const VARIANTS: Record<string, V> = {
    ruleset: { cs: ['random', 'random'], man: ['random', 'random'], ga: true, bg: true },
    fixed: { cs: ['ghost', 'windy'], man: ['medusaYellow', 'bouncy'] },
    csOnly: { cs: ['random', 'random'] },
    manSwarmOnly: { man: ['wingedSkeleton', 'off'] },
    csArenaOnly: { cs: ['off', 'random'], bg: true },
  };
  // Re-captured on 2026-11-06 where "Random kind" rolls one of five kinds instead of four (Zombies): ruleset/31337
  // (was 142b9937a8fbb708), ruleset/424242 (51304f01c1fe811f), csOnly/31337 and /424242 (b49043549446cbb3),
  // csArenaOnly/424242 (b5604f8b9d4839da, Big Golem's random swarm). Every fixed-kind variant and every seed whose
  // rolls came out the same kept its 2026-10-22 value.
  const GOLDEN: Record<string, string> = {
    'ruleset/1': '1d765edc5797eea5',
    'ruleset/31337': '58e56d0929fb37be',
    'ruleset/424242': 'dff157519e90976c',
    'fixed/1': '0b2be0e5164e2493',
    'fixed/31337': '0b2be0e5164e2493',
    'fixed/424242': '0b2be0e5164e2493',
    'csOnly/1': 'b8401de0bc5ba346',
    'csOnly/31337': 'e6750cfac2fb1016',
    'csOnly/424242': 'e6750cfac2fb1016',
    'manSwarmOnly/1': '7c646565534fcbfd',
    'manSwarmOnly/31337': '7c646565534fcbfd',
    'manSwarmOnly/424242': '7c646565534fcbfd',
    'csArenaOnly/1': '73760c5d1e2ed14c',
    'csArenaOnly/31337': '319b8e9ecb8ddbd4',
    'csArenaOnly/424242': '319b8e9ecb8ddbd4',
  };
  const of = (v: V): DiamondSettings => {
    let d: DiamondSettings = { enabled: true };
    for (const [id, pair] of [['creakingSkull', v.cs], ['manticore', v.man]] as const) {
      if (!pair) continue;
      d = setDiamondParam(setDiamondParam(setDiamondModEnabled(d, id, true), id, 'swarm', pair[0]), id, 'roomEffect', pair[1]);
    }
    if (v.ga) d = setDiamondModEnabled(d, 'greatArmor', true);
    if (v.bg) d = setDiamondModEnabled(d, 'bigGolem', true);
    return d;
  };
  const rmAt = DS + parseInt(DS_TEMPLATES.roomEffects!.symbols.rm_opts!, 16) - GBA;
  const SW_OPT_SIZE_4_KINDS = 0x90;

  it('every variant and seed: the same bytes as before', () => {
    for (const [name, v] of Object.entries(VARIANTS)) {
      for (const seed of [1, 31337, 424242]) {
        const rom = diamondLayer.apply(synthetic(), of(v), { seed }).rom;
        const rm = rom.subarray(rmAt, rmAt + RM_OPT.size);
        // sw_opts as it was before the fifth kind (Zombies, 2026-11-06: one more 16-byte record at the end)
        const sw = rom.subarray(optsAddr() - GBA, optsAddr() - GBA + SW_OPT_SIZE_4_KINDS);
        const zombieRecord = rom.subarray(optsAddr() - GBA + SW_OPT_SIZE_4_KINDS, optsAddr() - GBA + SW_OPT.size);
        const zombieRow = [...Array(SW_OPT.rowCount).keys()].some((i) => sw[SW_OPT.rows + i * SW_OPT.rowSize + SW_ROW.kind] === SW_KIND_SPEC.zombie.code);
        expect(zombieRecord.some((x) => x !== 0), `${name}/${seed}: the Zombie record only with a Zombie row`).toBe(zombieRow);
        const h = crypto.createHash('sha1').update(rm.subarray(0, 4)).update(rm.subarray(8, 0x18)).update(rm.subarray(0x40, 0x50)).update(sw).digest('hex').slice(0, 16);
        expect(h, `${name}/${seed}`).toBe(GOLDEN[`${name}/${seed}`]);
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('swarms on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  let palette: PaletteProvider;
  const bases: { name: string; settings: CombinedSettings; rom: Uint8Array; filename: string }[] = [];
  const ALL: Partial<Record<DsBoss, string>> = { creakingSkull: 'random', manticore: 'medusaYellow', greatArmor: 'random', bigGolem: 'random' };
  const VANILLA_KINDS = {
    ghost: { enemyId: 0x0e, palSub: 0, gfx: 0x081cbffc, pal: 0x0820a8d4 },
    wingedSkeleton: { enemyId: 0x14, palSub: 0, gfx: 0x081cbf64, pal: 0x0820a518 },
    medusaBlue: { enemyId: 0x39, palSub: 0, gfx: 0x081cc034, pal: 0x0820aab0 },
    medusaYellow: { enemyId: 0x39, palSub: 1, gfx: 0x081cc034, pal: 0x0820aab0 },
    zombie: { enemyId: 0x01, palSub: 0, gfx: 0x081cbf8c, pal: 0x0820a62c }, // FUN_0807B404
  } as const;

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    palette = createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', file))) });
    const cs: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'fuse-then-qol' }; // the preset applies QoL first
    cs.fuse.seed = 424242;
    const rev: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'qol-then-fuse' };
    rev.fuse.seed = 777;
    const ae = plainPreset('fuse:AreaExpert');
    ae.fuse.seed = 4242;
    const door = plainPreset('fuse:DoorAllBosses');
    door.fuse.seed = 9999;
    for (const [name, s] of [
      ['CopperSoul2026 + QoL, fuse-then-qol, seed 424242', cs],
      ['CopperSoul2026 + QoL, qol-then-fuse, seed 777', rev],
      ['Fuse AreaExpert (no QoL), seed 4242', ae],
      ['Fuse DoorAllBosses (no QoL), seed 9999', door],
    ] as const) {
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, settings: s, rom: r.rom, filename: r.filename });
    }
  }, 900_000);

  it('the kind records read from the clean ROM and from every output are the vanilla loaders', () => {
    for (const rom of [clean, ...bases.map((b) => b.rom)]) {
      for (const k of SW_KINDS) expect(readSwarmKind(rom, k), k).toMatchObject(VANILLA_KINDS[k]);
    }
  });

  it('clean ROM, every challenge: only the allocated ranges change; option block as rolled', () => {
    const r = diamondLayer.apply(clean, settings(ALL), { seed: 99, cleanRom: clean });
    for (const a of diff(clean, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const o = decodeOpts(r.rom);
    for (const row of resolveSwarms(arenaView(settings(ALL)), (b) => dsRng(`swarms/boss/${b}`, 99), false)) {
      expect(o.rows[dsBoss(row.boss)!.flagBit]!.kind, row.boss).toBe(SW_KIND_SPEC[row.kind!].code);
    }
    expect(Object.values(o.rows).filter((x) => x.kind).length).toBe(4);
    expect(u32(r.rom, 0x08043104 - GBA)).toBe((DS + parseInt(DS_TEMPLATES.core!.symbols.ds_dispatch!, 16)) | 1);
  });

  it('pipeline outputs: only the allocated ranges change, never a byte Fuse or the QoL changed; with the challenges\' arena effects too', () => {
    for (const b of bases) {
      for (const [label, d, allowed] of [
        ['swarms', settings(ALL), ALLOWED],
        ['swarms + windy challenges', settings(ALL, { effect: 'random' }), ALLOWED_WITH_EFFECTS],
      ] as const) {
        const r = diamondLayer.apply(b.rom, d, { seed: b.settings.fuse.seed, cleanRom: clean });
        for (const a of diff(b.rom, r.rom)) expect(inside(a, allowed), `${b.name} ${label} ${a.toString(16)}`).toBe(true);
        for (const w of r.writes) for (let a = w.start; a < w.endExclusive; a++) expect(b.rom[a - GBA], `${b.name} ${label} ${w.owner} ${a.toString(16)}`).toBe(clean[a - GBA]);
        expect(decodeOpts(r.rom).kinds.filter((k) => k.id).length).toBeGreaterThan(0);
        expect(Buffer.from(diamondLayer.apply(b.rom, d, { seed: b.settings.fuse.seed, cleanRom: clean }).rom).equals(Buffer.from(r.rom))).toBe(true);
      }
    }
  });

  it('DiamondSoul on with a challenge off (parameters changed) and the retired switches leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const d: DiamondSettings = setDiamondParam(setDiamondParam(retiredToo({ enabled: true }), 'creakingSkull', 'swarm', 'ghost'), 'creakingSkull', 'swarmMax', 4);
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
    }
  }, 900_000);

  it('through generateCombined (the real mods): _(ds), the spoiler line, markers recomputed; with the palette mod too', async () => {
    const d = settings({ manticore: 'ghost', greatArmor: 'random', bigGolem: 'medusaBlue' });
    const markers = [GBA + MARKER_TABLE, GBA + MARKER_TABLE + MARKER_TABLE_LEN] as const; // MARKER_TABLE is a file offset
    for (const b of bases) {
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(r.filename).toBe(b.filename.replace('.gba', '_(ds).gba'));
      const ga = SW_KINDS[dsRng('swarms/boss/greatArmor', b.settings.fuse.seed).int(SW_KINDS.length)]!;
      const label = { ghost: 'Ghosts', wingedSkeleton: 'Winged Skeletons', medusaBlue: 'Medusa Heads (blue)', medusaYellow: 'Medusa Heads (yellow)', zombie: 'Zombies' }[ga];
      expect(r.spoiler).toContain(`  Swarms: Manticore Ghosts, at most 3 at once, 8 room slots kept free; Great Armor ${label} (rolled per seed), at most 3 at once, 8 room slots kept free; Big Golem Medusa Heads (blue), `);
      for (const a of diff(b.rom, r.rom)) expect(inside(a, [...ALLOWED, markers]), `${b.name} ${a.toString(16)}`).toBe(true);
    }
    const s: CombinedSettings = { ...bases[0]!.settings, palette: 'symphony' };
    const palBase = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol, palette }, { identity });
    const palDs = await generateCombined(clean, { ...s, diamond: d }, { fuse, qol, palette }, { identity, diamondTest: false });
    const dd = diff(palBase.rom, palDs.rom);
    expect(dd.length).toBeGreaterThan(0);
    for (const a of dd) expect(inside(a, [...ALLOWED, markers]), `palette ${a.toString(16)}`).toBe(true);
    // the palette mod recolours enemies but leaves the loaders' pointers alone
    for (const k of SW_KINDS) expect(readSwarmKind(palDs.rom, k)).toMatchObject(VANILLA_KINDS[k]);
  }, 900_000);
});

// ------------------------------------------------------------------------------------------------ emulator
const HAVE_EMU = HAVE_ROM && fs.existsSync(RUNNER);

describe.skipIf(!HAVE_EMU)('swarms in the headless emulator (tools/emu)', () => {
  it('Great Armor with yellow Medusa Heads in a windy arena: spawn after the warm-up, cap, reserve, palette, VRAM, a pause, stop and clear at the kill', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    // outside the project: $AOS_EMU_OUT (the scratchpad) or the OS temp directory; removed afterwards
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-sw-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const d = setDiamondModEnabled(settings({ greatArmor: 'medusaYellow' }, { effect: 'windy' }), 'gym', true);
      const r = diamondLayer.apply(clean, d, { seed: 1, cleanRom: clean, test: true });
      const lib = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/swarms-lib.mjs')).href)) as Any;
      const { findGymTargets } = await import('../src/engines/diamond/mods/gym');
      const romFile = path.join(dir, 'sw-test.gba');
      fs.writeFileSync(romFile, r.rom);
      fs.writeFileSync(path.join(dir, 'sw-test.json'), JSON.stringify({ name: 'sw-test', spoiler: r.spoiler, targets: findGymTargets(clean), swOpts: lib.decodeSwOpts(r.rom, optsAddr()) }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/swarms-smoke.mjs')).href)) as Any;
      const [run] = await smoke.runSwarmSmoke({ rom: [romFile], targets: ['greatArmor'], fightFrames: 700, kill: true, pauseAt: 300, shots: dir });
      const t = run.targets[0];
      expect(t.error).toBeUndefined();
      expect(t.checks).toEqual({
        spawned: true,
        childrenSeen: true,
        underCap: true,
        reserveKept: true,
        palette: true,
        vram: true,
        bossUp: true,
        oneSpawner: true,
        pauseKept: true,
        stopAtKill: true,
        cleared: true,
        noneAfter: true,
        paletteFreed: true,
        defeated: true,
      });
      expect(t.fight.kind).toBe(SW_KIND_SPEC.medusaYellow.code);
      expect(t.fight.maxChildren).toBe(3);
      expect(run.emulator.result).toBe('ok');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
