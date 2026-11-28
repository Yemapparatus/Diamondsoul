// DiamondSoul "Double Balore (stacked)" (mod doubleBaloreTogether, experimental; docs/re/diamond/double-balore.md
// sections 11-14, docs/DIAMONDSOUL.md "Double Balore (stacked)"):
//   * one layout for the ROM code (src-asm/diamond/doubleBaloreTogether/double_balore_together.asm), the engine
//     (mods/doubleBaloreTogether.ts) and the emulator scripts (tools/emu/scripts/doubleBaloreTogether-*.mjs); the
//     template: frame hook 10, code and option block in its own slot, eighteen BLs in Balore's code (five LoadPalette
//     calls, four palette fades, four GetRoomEntitySlot calls of his phase 2, the floor flame's two Particle_Create
//     calls, the eye beam's hum stop, a fist slam's dust call, a fist's wind-up choice) and one in the game loop
//     (Sprite_Update: the OBJ line budget) to six trampolines, RAM only its own three blocks and the spawn record of uid
//     0x3C, our own code;
//   * the registry entry (experimental; the stacked placement is the only one, the placement and mirror parameters are
//     retired: hidden, always the default, old links decode with one warning), its test preset "Test: Double Balore
//     (stacked)", and the retired second-round switch (never on, no row, no preset, old links decode with a warning);
//   * the option block (stacked: both on the spot, the game's anchors, no mirror, the bob sync, the joint turn, the
//     copy's fists on their own stream with the per-seed fist seed; the retired placements by direct call; flags per
//     throttle level, the capacity rules, the OBJ rules with the exact-duplicate rule, the copy's HP: 100 % by default)
//     and the spoiler line; the fist seed and the stream model (dbtFistSeed / dbtFistChoices = the smoke's model);
//   * the engine on a synthetic ROM: what it writes, refusal of a changed Balore (MOD_PRECHECK), of a changed call site
//     (SITE_CHANGED) and of a changed trampoline slot (TRAMPOLINE_CHANGED), deterministic per seed (two seeds differ
//     only in the fist seed word), nothing written when off;
//   * with AOS_ROM: his literals, sites and spot on the clean ROM and real pipeline outputs (CopperSoul2026 + QoL in
//     both orders, Fuse AreaExpert, Fuse DoorAllBosses): only the allocation changes, never a byte Fuse or the QoL
//     changed; DiamondSoul on with this mod off changes nothing; generateCombined names the file _(ds); every other mod
//     but the second-round switch on at once (Double Headhunter's gate sites included) builds without conflict;
//   * with AOS_ROM and the headless emulator: stacked on the spot with the game's anchors, the copy's face merged by the
//     OBJ pass in phase 1 (no pixel-identical face pair left, the faces at one y), every hit reaching both; the two pairs
//     of fists on their own timing (the copy's choices = the model of his seed, the original's from the game's RNG, both
//     pairs slamming, never locked together; every fist sprite the pass drew once was pixel- and entity-identical to the
//     other, hitboxes included); both turn together; both fight in
//     phase 2 at the game's rate with correct colours, every eye beam and floor flame spawns (none failed; the overflow
//     in particle slots), their hidden fists retired, both eye beams sweep at once, both fire equally often (verifier
//     F1); the original is killed first, the copy's colours hold, one orb and one soul after the second death; a dying
//     Balore is never moved onto the attack entry and the survivor's attacks keep their colours (verifier F2)
//     (doubleBaloreTogether-smoke.mjs plans p1, hits, p2, rate (lo, in step), origFirst and attackEntry, short; the
//     full matrix of ROMs and plans and the frame-locked A/B check of the duplicate rule are manual runs); the OBJ line
//     budget: no floor flame loses a scanline, eye-beam segments almost never (double-balore.md 13, 14).
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import type { CombinedSettings, DiamondSettings, FuseEngine } from '../src/engines/types';
import {
  DIAMOND_PRESETS,
  MARKER_TABLE,
  MARKER_TABLE_LEN,
  activeDiamondMods,
  applyDiamondPreset,
  decodeDiamondLink,
  dsMod,
  encodeDiamondLink,
  generateCombined,
  identifyRom,
  matchDiamondPreset,
  normalizeDiamondSettings,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { DiamondCard } from '../src/app/components/DiamondCard';
import { DS_LAYOUT, DS_TEMPLATES, DiamondError, diamondLayer, hexBytes } from '../src/engines/diamond/index';
import { BALORE, ENEMY_RECORD, ENEMY_TABLE, REWARD_UPDATES, findBaloreSpot } from '../src/engines/diamond/mods/doubleBalore';
import {
  BALORE_PARTS,
  DBT_EVENTS,
  DBT_FIST_RAM,
  DBT_FLAG,
  DBT_OAM,
  DBT_OBJ_RAM,
  DBT_OBJ_RULE,
  DBT_OPT,
  DBT_RAM,
  DBT_SITES,
  DBT_SPAWN_RECORD,
  DBT_SPAWN_UID,
  DBT_STATES,
  DBT_STATUS,
  DBT_SYNC,
  DBT_TEMPLATES,
  DBT_THROTTLE,
  DBT_TUNING,
  dbtCopyHp,
  dbtFistChoices,
  dbtFistSeed,
  dbtLayout,
  dbtOptionBlock,
  dbtSpoiler,
  readBaloreTogether,
  type DoubleBaloreTogetherOptions,
} from '../src/engines/diamond/mods/doubleBaloreTogether';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { encodeQolBytes } from '../src/core/qol/codec';
import { createQolEngine } from '../src/engines/qol/index';
import { DEFAULT_RUNNER as RUNNER } from '../tools/tool-paths.mjs';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(RUNNER);
const GBA = 0x08000000;
const DS = 0x087b0000;
const MOD = 'doubleBaloreTogether';
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const on = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = setDiamondModEnabled(base, MOD, true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, MOD, k, v as never);
  return d;
};
const T = () => DS_TEMPLATES[MOD]!;
const sym = (label: string) => DS + parseInt(T().symbols[label]!, 16);
const readOpts = (rom: Uint8Array) => rom.slice(sym('dbt_opts') - GBA, sym('dbt_opts') - GBA + DBT_OPT.size);
const r2 = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const MODULE = DS_LAYOUT.modules[MOD]!;
const ALLOWED = [
  ...['header', 'credits', 'core', MOD].flatMap((m) => DS_LAYOUT.modules[m]!.rom.map(r2)),
  r2(DS_LAYOUT.sites.frameHook!),
  r2(DS_LAYOUT.sites.inputStamp!),
  ...MODULE.sites.map((s) => r2(DS_LAYOUT.sites[s]!)),
  ...MODULE.trampolines.map((t) => r2(DS_LAYOUT.trampolines[t]!)),
];
const MARKERS = [GBA + MARKER_TABLE, GBA + MARKER_TABLE + MARKER_TABLE_LEN] as const; // MARKER_TABLE is a file offset
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
/** Thumb BL from `from` to `to` (4 bytes, little-endian halfwords). */
function thumbBl(from: number, to: number): number[] {
  const off = to - (from + 4);
  const hi = 0xf000 | ((off >> 12) & 0x7ff);
  const lo = 0xf800 | ((off >> 1) & 0x7ff);
  return [hi & 255, hi >>> 8, lo & 255, lo >>> 8];
}
const LOAD_PALETTE = 0x08068264;
const PAL_COPY = 0x0803c7b4;
const ROOM_SLOT = 0x0806dff8; // GetRoomEntitySlot
const PARTICLE = 0x08045cec; // Particle_Create
const STOP_LOOP = 0x08013e18; // FUN_08013E18: stop a looping sound
const SPRITE_UPDATE = 0x0803df70; // Sprite_Update: the frame's sprite list to the shadow OAM (the game loop's call)
const DUST = 0x08045dc8; // FUN_08045DC8: a fist slam's dust particle (the stacked build leaves the copy's out)
const RAND = 0x08000ab0; // FUN_08000AB0: the game's RNG step (a fist's wind-up choice; the copy's draw from his own stream)
const SITE_KEYS: [keyof typeof DBT_SITES, string, number, keyof typeof DBT_SITES][] = [
  ['palBody', 'dbtPalBody', LOAD_PALETTE, 'palTramp'],
  ['palHand', 'dbtPalHand', LOAD_PALETTE, 'palTramp'],
  ['palBeam', 'dbtPalBeam', LOAD_PALETTE, 'palTramp'],
  ['palFlame', 'dbtPalFlame', LOAD_PALETTE, 'palTramp'],
  ['palSweep', 'dbtPalSweep', LOAD_PALETTE, 'palTramp'],
  ['fadeHandIn', 'dbtFadeHandIn', PAL_COPY, 'fadeTramp'],
  ['fadeHandOut', 'dbtFadeHandOut', PAL_COPY, 'fadeTramp'],
  ['fadeEntry', 'dbtFadeEntry', PAL_COPY, 'fadeTramp'],
  ['fadeDeath', 'dbtFadeDeath', PAL_COPY, 'fadeTramp'],
  ['slotFlareA', 'dbtSlotFlareA', ROOM_SLOT, 'slotTramp'],
  ['slotFlareB', 'dbtSlotFlareB', ROOM_SLOT, 'slotTramp'],
  ['slotBeam', 'dbtSlotBeam', ROOM_SLOT, 'slotTramp'],
  ['slotFlame', 'dbtSlotFlame', ROOM_SLOT, 'slotTramp'],
  ['emberBurn', 'dbtEmberBurn', PARTICLE, 'emberTramp'],
  ['emberDie', 'dbtEmberDie', PARTICLE, 'emberTramp'],
  ['humStop', 'dbtHumStop', STOP_LOOP, 'humTramp'],
  ['objCall', 'dbtObj', SPRITE_UPDATE, 'objTramp'],
  ['dust', 'dbtDust', DUST, 'emberTramp'],
  ['handRand', 'dbtHandRand', RAND, 'emberTramp'],
];
/** layout.json trampoline id of each DBT_SITES trampoline key. */
const TRAMP_ID: Partial<Record<keyof typeof DBT_SITES, string>> = { palTramp: 'balorePal', fadeTramp: 'baloreFade', slotTramp: 'baloreSlot', emberTramp: 'baloreEmber', humTramp: 'baloreHum', objTramp: 'baloreObj' };

/** A blank 8 MiB image with the core's EXPECT bytes, Balore's enemy entry, his code literals, the shadow OAM literal and the nineteen call sites. */
function synthetic(hp = 4000): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const e of Object.values(DS_TEMPLATES.core!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  const w32 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);
  const e = ENEMY_TABLE + BALORE.id * ENEMY_RECORD;
  w32(e, BALORE.create);
  w32(e + 4, BALORE.update);
  rom.set([hp & 255, hp >>> 8], e + 0x0c - GBA);
  w32(BALORE.literals.cutscene, BALORE.cutscene);
  w32(BALORE.literals.hand, BALORE.hand);
  w32(BALORE.literals.arm, BALORE.arm);
  w32(BALORE.literals.body, BALORE.update);
  const P = BALORE_PARTS.partLiterals;
  w32(P.pupil, BALORE_PARTS.pupil);
  w32(P.half, BALORE_PARTS.half);
  w32(P.part3, BALORE_PARTS.part3);
  w32(P.sweep, BALORE_PARTS.sweep);
  w32(P.flame, BALORE_PARTS.flame);
  w32(P.flare, BALORE_PARTS.flare);
  w32(P.particle, BALORE_PARTS.particle);
  for (const a of BALORE_PARTS.paletteLiterals) w32(a, BALORE_PARTS.palette);
  w32(DBT_OAM.shadowLiteral, DBT_OAM.shadow);
  for (const [k, , target] of SITE_KEYS) rom.set(thumbBl(DBT_SITES[k], target), DBT_SITES[k] - GBA);
  return rom;
}
const defaults = (o: Partial<DoubleBaloreTogetherOptions> = {}): DoubleBaloreTogetherOptions => ({
  copyHpPercent: 100,
  placement: 'stacked',
  mirror: false,
  throttle: 'off',
  maxHp: 4000,
  update: BALORE.update,
  palette: BALORE_PARTS.palette,
  spot: { x: 256, y: 128 },
  fistSeed: dbtFistSeed(7),
  ...o,
});

// ------------------------------------------------------------------------------------------------ layout
describe('Double Balore (stacked): one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/doubleBaloreTogether/double_balore_together.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);
  const labels: Record<string, number> = {};
  for (const m of asm.matchAll(/^\.definelabel\s+(\w+),\s*(0x[0-9A-Fa-f]+)/gm)) labels[m[1]!] = Number(m[2]);

  it('the asm constants = DBT_OPT / DBT_FLAG / DBT_RAM / states / status / events; RAM inside layout.json', () => {
    const opt: Record<string, number> = {
      DBTO_FLAGS: DBT_OPT.flags, DBTO_PCT: DBT_OPT.pct, DBTO_COPYX: DBT_OPT.copyX, DBTO_COPYY: DBT_OPT.copyY, DBTO_ORIGX: DBT_OPT.origX,
      DBTO_COPYHP: DBT_OPT.copyHp, DBTO_MAXHP: DBT_OPT.maxHp, DBTO_ANCHOR_OL: DBT_OPT.anchorOL, DBTO_ANCHOR_OR: DBT_OPT.anchorOR,
      DBTO_ANCHOR_CL: DBT_OPT.anchorCL, DBTO_ANCHOR_CR: DBT_OPT.anchorCR, DBTO_RESERVE: DBT_OPT.reserve, DBTO_TRIES: DBT_OPT.tries,
      DBTO_MINFREE: DBT_OPT.minFree, DBTO_HIDESUB: DBT_OPT.hideSub, DBTO_REWARDSUB: DBT_OPT.rewardSub, DBTO_BODYROW: DBT_OPT.bodyRow,
      DBTO_HANDROW: DBT_OPT.handRow, DBTO_BODYSTEADY: DBT_OPT.bodySteady, DBTO_HANDSTEADY: DBT_OPT.handSteady, DBTO_HOLD: DBT_OPT.hold,
      DBTO_MAXHOLD: DBT_OPT.maxHold, DBTO_SYNC: DBT_OPT.sync, DBTO_UPDATE: DBT_OPT.update, DBTO_PALPTR: DBT_OPT.palette, DBTO_ROOMKEEP: DBT_OPT.roomKeep,
      DBTO_PRESERVE: DBT_OPT.partReserve, DBTO_EMBERCAP: DBT_OPT.emberCap, DBTO_EMBERCULL: DBT_OPT.emberCull, DBTO_EMBERBUDGET: DBT_OPT.emberBudget,
      DBTO_OBJRULES: DBT_OPT.objRules, DBTO_OBJBUDGET: DBT_OPT.objBudget, DBTO_FISTSEED: DBT_OPT.fistSeed, DBTO_SIZE: DBT_OPT.size,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    for (const [k, v] of Object.entries(DBT_FLAG)) expect(eq[`DBTF_${({ on: 'ON', mirror: 'MIRROR', moveOrig: 'MOVEORIG', curBoss: 'CURBOSS', repoint: 'REPOINT', alternate: 'ALTERNATE', altFlames: 'ALTFLAMES', capacity: 'CAPACITY' } as Record<string, string>)[k]}`], k).toBe(v);
    const ram: Record<string, number> = {
      DBTR_STATE: DBT_RAM.state, DBTR_STATUS: DBT_RAM.status, DBTR_TRIES: DBT_RAM.tries, DBTR_FIGHTS: DBT_RAM.fights, DBTR_ORIG: DBT_RAM.orig,
      DBTR_COPY: DBT_RAM.copy, DBTR_EVENTS: DBT_RAM.events, DBTR_SUPPRESSED: DBT_RAM.suppressed, DBTR_HOLDS: DBT_RAM.holds,
      DBTR_SHAREDBODY: DBT_RAM.sharedBody, DBTR_SHAREDHAND: DBT_RAM.sharedHand, DBTR_FALLBACKS: DBT_RAM.fallbacks, DBTR_RETIRED: DBT_RAM.retired,
      DBTR_DELETED: DBT_RAM.deleted, DBTR_PEAK: DBT_RAM.peak, DBTR_REPENTRY: DBT_RAM.repEntry, DBTR_ANCHORS: DBT_RAM.anchors, DBTR_FREE: DBT_RAM.free,
      DBTR_GRANT: DBT_RAM.grant, DBTR_LAST: DBT_RAM.last, DBTR_REPBODY: DBT_RAM.repBody, DBTR_WAITO: DBT_RAM.waitOrig, DBTR_WAITC: DBT_RAM.waitCopy,
      DBTR_BEAMSO: DBT_RAM.beamsOrig, DBTR_BEAMSC: DBT_RAM.beamsCopy, DBTR_MAXWAITO: DBT_RAM.maxWaitOrig, DBTR_MAXWAITC: DBT_RAM.maxWaitCopy,
      DBTR_SPAWNBO: DBT_RAM.spawnBeamsOrig, DBTR_SPAWNBC: DBT_RAM.spawnBeamsCopy, DBTR_SPAWNFO: DBT_RAM.spawnFlamesOrig, DBTR_SPAWNFC: DBT_RAM.spawnFlamesCopy,
      DBTR_PSLOTS: DBT_RAM.particleSlots, DBTR_THINNED: DBT_RAM.thinned, DBTR_NOSLOT: DBT_RAM.noSlot, DBTR_HUMKEPT: DBT_RAM.humKept,
      DBTR_EMBERS: DBT_RAM.embers, DBTR_FLAMES: DBT_RAM.flames, DBTR_MIRRORS: DBT_RAM.mirrors, DBTR_SIZE: DBT_RAM.size,
    };
    for (const [k, v] of Object.entries(ram)) expect(eq[k], k).toBe(v);
    expect(['IDLE', 'FIGHT', 'ONE', 'DONE', 'FAILED'].map((s) => eq[`DBTS_${s}`])).toEqual([0, 1, 2, 3, 4]);
    expect(DBT_STATES).toHaveLength(5);
    expect(DBT_STATUS).toHaveLength(eq.DBTST_DONE! + 1);
    for (const [k, v] of Object.entries(DBT_EVENTS)) expect(eq[`DBTE_${k.toUpperCase()}`], k).toBe(v);
    const block = MODULE.ram[0]!;
    expect(block.start).toBe(DBT_RAM.base);
    expect(block.endExclusive - block.start).toBeGreaterThanOrEqual(DBT_RAM.size);
    // the OBJ line budget: its rules, its RAM block (the module's second range)
    expect({ cull: eq.DBTOR_CULL, particles: eq.DBTOR_PARTICLES, flares: eq.DBTOR_FLARES, flameOrder: eq.DBTOR_FLAMEORDER, dedupe: eq.DBTOR_DEDUPE }).toEqual({ ...DBT_OBJ_RULE });
    const objRam: Record<string, number> = {
      OBJR_ARMED: DBT_OBJ_RAM.armed, OBJR_ATK: DBT_OBJ_RAM.attackEntry, OBJR_CULLED: DBT_OBJ_RAM.culled, OBJR_DUPS: DBT_OBJ_RAM.dups, OBJR_STAMP: DBT_OBJ_RAM.stamp, OBJR_PASSES: DBT_OBJ_RAM.passes,
      OBJR_SHEDP: DBT_OBJ_RAM.shedParticles, OBJR_SHEDF: DBT_OBJ_RAM.shedFlares, OBJR_SHEDFRAMES: DBT_OBJ_RAM.shedFrames, OBJR_OVER: DBT_OBJ_RAM.over,
      OBJR_FLAMEOVER: DBT_OBJ_RAM.flameOver, OBJR_REVERSED: DBT_OBJ_RAM.reversed, OBJR_MAXBAND: DBT_OBJ_RAM.maxBand, OBJR_LASTPEAK: DBT_OBJ_RAM.lastPeak,
      OBJR_PEAK: DBT_OBJ_RAM.peak, OBJR_LINESNOW: DBT_OBJ_RAM.linesNow, OBJR_LINESMAX: DBT_OBJ_RAM.linesMax, OBJR_SIZE: DBT_OBJ_RAM.size,
    };
    for (const [k, v] of Object.entries(objRam)) expect(eq[k], k).toBe(v);
    const objBlock = MODULE.ram[1]!;
    expect(objBlock.start).toBe(DBT_OBJ_RAM.base);
    expect(objBlock.endExclusive - objBlock.start).toBe(DBT_OBJ_RAM.size);
    // the fists (own seeds, the joint turn, step 0's fist gate): the module's third range, right after the OBJ block
    // (dbt_reset clears the two as one)
    const fistRam: Record<string, number> = {
      FISTR_PRNG: DBT_FIST_RAM.prng, FISTR_DRAWSO: DBT_FIST_RAM.drawsOrig, FISTR_DRAWSC: DBT_FIST_RAM.drawsCopy, FISTR_ATONCEO: DBT_FIST_RAM.atOnceOrig,
      FISTR_ATONCEC: DBT_FIST_RAM.atOnceCopy, FISTR_READY: DBT_FIST_RAM.ready, FISTR_MERGED: DBT_FIST_RAM.merged, FISTR_KEPT: DBT_FIST_RAM.kept, FISTR_GATE: DBT_FIST_RAM.gate,
      FISTR_MERGEFR: DBT_FIST_RAM.mergeFrames, FISTR_MERGEN: DBT_FIST_RAM.mergeSprites, FISTR_KEPTN: DBT_FIST_RAM.keptSprites, FISTR_HELD: DBT_FIST_RAM.held,
      FISTR_HELDMAX: DBT_FIST_RAM.heldMax, FISTR_HELDNOW: DBT_FIST_RAM.heldNow, FISTR_UNDONE: DBT_FIST_RAM.undone, FISTR_SIZE: DBT_FIST_RAM.size,
    };
    for (const [k, v] of Object.entries(fistRam)) expect(eq[k], k).toBe(v);
    const fistBlock = MODULE.ram[2]!;
    expect(fistBlock.start).toBe(DBT_FIST_RAM.base);
    expect(fistBlock.start).toBe(objBlock.endExclusive);
    expect(fistBlock.endExclusive - fistBlock.start).toBe(DBT_FIST_RAM.size);
    expect(MODULE.ram).toHaveLength(3);
    expect({ bob: eq.DBTSY_BOB, lockstep: eq.DBTSY_LOCKSTEP, turnLock: eq.DBTSY_TURN, ownSeed: eq.DBTSY_OWNSEED }).toEqual({ ...DBT_SYNC });
    expect(eq.DBT_REC).toBe(0x00);
    expect(DBT_SPAWN_RECORD).toBe(DS_LAYOUT.modules.core!.ram.find((r) => r.what.startsWith('spawn records'))!.start + eq.DBT_REC!);
    expect(DBT_SPAWN_UID).toBe(0x3c);
    const layoutJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/layout.json'), 'utf8'));
    expect(layoutJson.spawnUids['0x3C']).toMatch(/doubleBaloreTogether/);
    expect(eq.DBT_ID).toBe(BALORE.id);
    expect(eq.DBT_DYING).toBe(BALORE.dying);
    expect(labels).toMatchObject({
      DBT_Cutscene: BALORE.cutscene, DBT_HandUpd: BALORE.hand, DBT_ArmUpd: BALORE.arm, DBT_PupilUpd: BALORE_PARTS.pupil, DBT_HalfUpd: BALORE_PARTS.half,
      DBT_Part3Upd: BALORE_PARTS.part3, DBT_SweepUpd: BALORE_PARTS.sweep, DBT_FlameUpd: BALORE_PARTS.flame, DBT_PalRows: 0x020003f0, DBT_PalPtrs: 0x020003e0,
      DBT_ModeByte: 0x0200008e, DBT_LoadPalette: LOAD_PALETTE | 1, DBT_PalCopy: PAL_COPY | 1, DBT_FlareUpd: BALORE_PARTS.flare,
      DBT_ParticleUpd: BALORE_PARTS.particle, DBT_StopLoop: STOP_LOOP | 1, DBT_SpriteUpdate: DBT_OAM.spriteUpdate | 1, DBT_ShadowOam: DBT_OAM.shadow,
      DBT_OamCount: 0x030019d8,
    });
    // the option block's defaults in the source are the engine's tuning
    const t = T();
    const code = hexBytes(t.templates.doublebaloretogether_code!.hex.replace(/\{[^}]*\}/g, '00000000'));
    const at = parseInt(t.symbols.dbt_opts!, 16) - parseInt(t.templates.doublebaloretogether_code!.site.slice(3), 16);
    const tb = (k: keyof typeof DBT_OPT) => code[at + DBT_OPT[k]];
    expect([tb('tries'), tb('minFree'), tb('hideSub'), tb('rewardSub'), tb('bodyRow'), tb('handRow'), tb('bodySteady'), tb('handSteady'), tb('hold'), tb('maxHold'), tb('reserve')]).toEqual([
      DBT_TUNING.tries, DBT_TUNING.minFree, DBT_TUNING.hideSub, DBT_TUNING.rewardSub, DBT_TUNING.bodyRow, DBT_TUNING.handRow, DBT_TUNING.bodySteady, DBT_TUNING.handSteady,
      DBT_TUNING.hold, DBT_TUNING.maxHold, DBT_THROTTLE.off!.reserve,
    ]);
    expect([tb('pct'), tb('roomKeep'), tb('partReserve'), tb('emberCap'), tb('emberCull'), tb('emberBudget')]).toEqual([100, DBT_TUNING.roomKeep, DBT_TUNING.partReserve, DBT_TUNING.emberCap, DBT_TUNING.emberCull, DBT_TUNING.emberBudget]);
    expect([tb('objRules'), code[at + DBT_OPT.objBudget]! | (code[at + DBT_OPT.objBudget + 1]! << 8)]).toEqual([DBT_TUNING.objRules, DBT_TUNING.objBudget]);
    // every rule on, the exact-duplicate one included (double-balore.md 14); the source's block is the stacked one
    expect(DBT_TUNING).toMatchObject({ objRules: 0x1f, objBudget: 1210 });
    expect([tb('sync'), s16(code, at + DBT_OPT.copyX), s16(code, at + DBT_OPT.origX), s16(code, at + DBT_OPT.anchorOR), s16(code, at + DBT_OPT.anchorCL)]).toEqual([DBT_SYNC.bob | DBT_SYNC.lockstep | DBT_SYNC.turnLock | DBT_SYNC.ownSeed, 256, 256, 448, 64]);
    expect(u32(code, at + DBT_OPT.fistSeed)).toBe(1); // (the engine writes the per-seed word)
  });

  it('the emulator scripts read the same RAM, ids, uid, palette, states, events and reward entities', async () => {
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/doubleBaloreTogether-smoke.mjs')).href)) as Any;
    expect(smoke.DBT.ram).toBe(DBT_RAM.base);
    expect(smoke.DBT.uid).toBe(DBT_SPAWN_UID);
    expect(smoke.DBT.record).toBe(DBT_SPAWN_RECORD);
    expect([smoke.DBT.id, smoke.DBT.update, smoke.DBT.hand, smoke.DBT.arm, smoke.DBT.flagBit, smoke.DBT.dying]).toEqual([BALORE.id, BALORE.update, BALORE.hand, BALORE.arm, BALORE.flagBit, BALORE.dying]);
    expect([smoke.DBT.palette, smoke.DBT.sweep, smoke.DBT.flame]).toEqual([BALORE_PARTS.palette, BALORE_PARTS.sweep, BALORE_PARTS.flame]);
    expect([smoke.DBT.hideSub, smoke.DBT.rewardSub, smoke.DBT.bodySteady, smoke.DBT.handSteady]).toEqual([DBT_TUNING.hideSub, DBT_TUNING.rewardSub, DBT_TUNING.bodySteady, DBT_TUNING.handSteady]);
    expect(smoke.DBT.rewards).toEqual(REWARD_UPDATES);
    expect(smoke.DBT.states).toEqual([...DBT_STATES]);
    expect(smoke.DBT.status).toEqual([...DBT_STATUS]);
    expect(smoke.DBT.events).toEqual({ ...DBT_EVENTS });
    const roms = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/doubleBaloreTogether-roms.mjs')).href)) as Any;
    // the retired placements (the settings no longer offer them) are written into a scratch ROM's option block
    const off = roms.parseBuild('vanilla:p50+offset+nomirror+t-strict');
    expect(off).toMatchObject({
      base: 'vanilla', name: 'dbt-vanilla-p50+offset+nomirror+t-strict', placement: 'offset', nomirror: true,
      mods: { doubleBaloreTogether: { copyHpPercent: 50, throttle: 'strict' } },
    });
    // the Balore challenge's arena effect is retired (2026-10-22): no longer a build option
    expect(() => roms.parseBuild('vanilla:windy')).toThrow(/retired/);
    const mir = roms.parseBuild('vanilla:mirrored');
    const block = dbtOptionBlock(defaults({ placement: 'mirrored', mirror: true }));
    const stackedBlock = dbtOptionBlock(defaults());
    const patched = Uint8Array.from(stackedBlock);
    for (const p of mir.patches) patched[p.at] = p.and !== undefined ? patched[p.at]! & p.and : p.or !== undefined ? patched[p.at]! | p.or : p.value;
    expect([...patched]).toEqual([...block]);
    const patchedOff = Uint8Array.from(stackedBlock);
    for (const p of off.patches.filter((x: Any) => x.what !== 'objRules')) patchedOff[p.at] = p.and !== undefined ? patchedOff[p.at]! & p.and : p.or !== undefined ? patchedOff[p.at]! | p.or : p.value;
    expect([...patchedOff.subarray(0, DBT_OPT.reserve)]).toEqual([...dbtOptionBlock(defaults({ placement: 'offset', mirror: false })).subarray(0, DBT_OPT.reserve)]);
    expect(patchedOff[DBT_OPT.sync]).toBe(0);
    // the JS model of the exact-duplicate rule (the A/B script compares the ROM's OAM with it)
    expect(typeof smoke.oamDuplicates).toBe('function');
    expect(smoke.STACKED_BOUNDS).toMatchObject({ p1Face: expect.any(Number), p1Fist: expect.any(Number) });
    expect(fs.existsSync(path.join(ROOT, 'tools/emu/scripts/doubleBaloreTogether-dedupe.mjs'))).toBe(true);
    expect(roms.parseBuild('CopperSoul2026:qolfirst:777')).toMatchObject({ base: 'CopperSoul2026', seed: 777, order: 'qol-then-fuse', mods: { doubleBaloreTogether: {} } });
    expect(roms.parseBuild('fuse:AreaExpert:fast:4242')).toMatchObject({ base: 'fuse:AreaExpert', seed: 4242, mods: { enemySpeed: { profile: 'allplus' } } });
    // the acceptance matrix's extra builds: every mod (the retired second round is never on), Balore at +100 % (class 20 of the 20-frame speed module),
    // an impossible slot reserve (a test of the throttle's cap); the last two are scratch-ROM patches of the test builds
    const all = roms.parseBuild('vanilla:all+x2');
    expect(all).toMatchObject({ allMods: true, baloreSpeedClass: 20, mods: { doubleBaloreTogether: {} } });
    expect(all.mods.balore).toBeUndefined();
    const allSettings = normalizeDiamondSettings(all.settings(await import('../src/core')));
    expect(allSettings.mods.doubleBalore!.enabled).toBe(false);
    expect(activeDiamondMods(setDiamondModEnabled(allSettings, MOD, true))).toEqual(expect.arrayContaining([MOD, 'gym', 'doubleHeadhunter', 'enemySpeed', 'weaponPerKill', 'creakingSkull']));
    expect(roms.parseBuild('vanilla:x2').mods.enemySpeed).toEqual({ profile: 'allplus' });
    expect(roms.parseBuild('vanilla:t-light+r40')).toMatchObject({ reserve: 40, mods: { doubleBaloreTogether: { throttle: 'light' } } });
    // the rate plan's baseline (the copy never spawned), the control without the capacity rules, tuning patches
    expect(roms.parseBuild('vanilla:x2+lone')).toMatchObject({ name: 'dbt-vanilla-x2+lone', baloreSpeedClass: 20, patches: [{ what: 'tries', at: DBT_OPT.tries, value: 0 }] });
    expect(roms.parseBuild('vanilla:nocap').patches).toEqual([{ what: 'capacity off', at: DBT_OPT.flags, and: 0xff & ~DBT_FLAG.capacity }]);
    // the controls of the fists: the lockstep of 2026-10-20 morning (no own seeds), the build without the joint turn, a fist seed
    expect(roms.parseBuild('vanilla:lockfists').patches).toEqual([expect.objectContaining({ at: DBT_OPT.sync, value: DBT_SYNC.bob | DBT_SYNC.lockstep | DBT_SYNC.turnLock })]);
    expect(roms.parseBuild('vanilla:noturnlock').patches).toEqual([expect.objectContaining({ at: DBT_OPT.sync, value: DBT_SYNC.bob | DBT_SYNC.lockstep | DBT_SYNC.ownSeed })]);
    expect(roms.parseBuild('vanilla:seed305419896').patches.map((p: Any) => [p.at, p.value])).toEqual([[0x30, 0x78], [0x31, 0x56], [0x32, 0x34], [0x33, 0x12]]);
    expect(roms.parseBuild('ruleset:std:424242')).toMatchObject({ base: 'ruleset', ruleset: true, seed: 424242, name: 'dbt-ruleset-std-424242', mods: { doubleBaloreTogether: {} } });
    // the smoke's model of the copy's fist stream is the engine's
    expect(smoke.fistChoices(0x12345678, 64)).toEqual(dbtFistChoices(0x12345678, 64));
    expect(typeof smoke.entityDiff).toBe('function');
    expect(smoke.OWNSEED_BOUNDS).toMatchObject({ p1Face: expect.any(Number), p1Fist: expect.any(Number), overlapMax: expect.any(Number) });
    expect(roms.parseBuild('vanilla:keep0+cap12+cull0').patches.map((p: Any) => [p.at, p.value])).toEqual([[DBT_OPT.roomKeep, 0], [DBT_OPT.emberCap, 12], [DBT_OPT.emberCull, 0]]);
    expect(smoke.DBT.bands).toEqual({ hi: { pin: [1200, 1999], cycle: 128 }, lo: { pin: [300, 999], cycle: 80 } });
    expect([smoke.DBT.flare, smoke.DBT.particle]).toEqual([BALORE_PARTS.flare, BALORE_PARTS.particle]);
  });

  it('the template: hook 10, its own slot, nineteen BLs to six trampolines (EXPECT = the vanilla calls), RAM only its blocks and the spawn record', () => {
    const t = T();
    expect(t.frameHook).toEqual({ index: MODULE.hook, label: 'dbt_frame' });
    expect(MODULE.hook).toBe(10);
    expect(MODULE.sites).toEqual(SITE_KEYS.map(([, id]) => id));
    expect(MODULE.trampolines).toEqual(['balorePal', 'baloreFade', 'baloreSlot', 'baloreEmber', 'baloreHum', 'baloreObj']);
    expect(Object.keys(t.templates).sort()).toEqual([...DBT_TEMPLATES, 'doublebaloretogether_code'].sort());
    const slot = MODULE.rom[0]!;
    expect(slot.start).toBe(0x087bd000);
    expect(slot.endExclusive).toBe(0x087bf000);
    const code = t.templates.doublebaloretogether_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(parseInt(t.symbols.dbt_opts_end!, 16) - parseInt(t.symbols.dbt_opts!, 16)).toBe(DBT_OPT.size);
    // sites: EXPECT = BL to LoadPalette / FUN_0803C7B4 / GetRoomEntitySlot / Particle_Create / FUN_08013E18 / Sprite_Update, patch = BL to the trampoline
    for (const [k, id, target, tramp] of SITE_KEYS) {
      const site = DS_LAYOUT.sites[id]!;
      expect(site.start, id).toBe(DBT_SITES[k]);
      expect(site.endExclusive - site.start).toBe(4);
      const e = Object.values(t.expect).find((x) => parseInt(x.site, 16) === site.start)!;
      expect([...hexBytes(e.hex)], id).toEqual(thumbBl(site.start, target));
      const p = Object.values(t.templates).find((x) => x.site === e.site)!;
      expect([...hexBytes(p.hex)], id).toEqual(thumbBl(site.start, DBT_SITES[tramp]));
      expect(DS_LAYOUT.sites[id]!.trampoline).toBe(TRAMP_ID[tramp]);
    }
    expect(Object.keys(t.expect)).toHaveLength(19);
    // trampolines: ldr r3,[pc,#0]; bx r3 / push {r0}; ldr r0,[pc,#8]; mov r12,r0; pop {r0}; bx r12 - then the handler
    expect(t.templates.dbt_paltramp!.site).toBe('0x08107580');
    expect(t.templates.dbt_paltramp!.hex).toBe('004b1847{u32(ds:doubleBaloreTogether.dbt_loadpal|1)}');
    expect(t.templates.dbt_fadetramp!.site).toBe('0x08107588');
    expect(t.templates.dbt_fadetramp!.hex).toBe('01b40248844601bc60470000{u32(ds:doubleBaloreTogether.dbt_fade|1)}');
    expect(DS_LAYOUT.trampolines.balorePal).toMatchObject({ start: 0x08107580, endExclusive: 0x08107588, scratch: 'r3' });
    expect(DS_LAYOUT.trampolines.baloreFade).toMatchObject({ start: 0x08107588, endExclusive: 0x08107598, scratch: 'r12' });
    // phase 2 at the game's rate: GetRoomEntitySlot (r0 only) / FUN_08013E18 (r0 only) through r3, Particle_Create (r0-r3) through r12
    expect(t.templates.dbt_slottramp!.site).toBe('0x08107598');
    expect(t.templates.dbt_slottramp!.hex).toBe('004b1847{u32(ds:doubleBaloreTogether.dbt_slot|1)}');
    expect(t.templates.dbt_embertramp!.site).toBe('0x08107568');
    expect(t.templates.dbt_embertramp!.hex).toBe('01b40248844601bc60470000{u32(ds:doubleBaloreTogether.dbt_ember|1)}');
    expect(t.templates.dbt_humtramp!.site).toBe('0x08107578');
    expect(t.templates.dbt_humtramp!.hex).toBe('004b1847{u32(ds:doubleBaloreTogether.dbt_hum|1)}');
    expect(DS_LAYOUT.trampolines.baloreSlot).toMatchObject({ start: 0x08107598, endExclusive: 0x081075a0, scratch: 'r3' });
    expect(DS_LAYOUT.trampolines.baloreEmber).toMatchObject({ start: 0x08107568, endExclusive: 0x08107578, scratch: 'r12' });
    expect(DS_LAYOUT.trampolines.baloreHum).toMatchObject({ start: 0x08107578, endExclusive: 0x08107580, scratch: 'r3' });
    // the OBJ line budget: Sprite_Update takes nothing, r3 is dead after the game loop's call
    expect(t.templates.dbt_objtramp!.site).toBe('0x08107560');
    expect(t.templates.dbt_objtramp!.hex).toBe('004b1847{u32(ds:doubleBaloreTogether.dbt_obj|1)}');
    expect(DS_LAYOUT.trampolines.baloreObj).toMatchObject({ start: 0x08107560, endExclusive: 0x08107568, scratch: 'r3' });
    const rams = [...code.hex.matchAll(/\{u32\(dsram\+0x([0-9A-Fa-f]+)\)\}/g)].map((m) => 0x0203f000 + parseInt(m[1]!, 16));
    expect(rams.length).toBeGreaterThan(0);
    for (const a of rams) expect((a >= DBT_RAM.base && a < DBT_RAM.base + DBT_RAM.size) || (a >= DBT_OBJ_RAM.base && a < DBT_OBJ_RAM.base + DBT_OBJ_RAM.size) || (a >= DBT_FIST_RAM.base && a < DBT_FIST_RAM.base + DBT_FIST_RAM.size) || a === DBT_SPAWN_RECORD, a.toString(16)).toBe(true);
    expect(rams).toContain(DBT_OBJ_RAM.base);
    expect(rams).toContain(DBT_FIST_RAM.base);
    // the copy's fist stream: his wind-up choice goes through the ember trampoline too (dbt_ember tells it apart)
    expect(t.templates.dbt_handrand!.site).toBe('0x080B47DA');
    expect([...hexBytes(t.templates.dbt_handrand!.hex)]).toEqual(thumbBl(DBT_SITES.handRand, DBT_SITES.emberTramp));
    expect([...new Set([...code.hex.matchAll(/\{bl\(ds:core\.(\w+)\)\}/g)].map((m) => m[1]))].sort()).toEqual(['ds_call_r1', 'ds_call_r3', 'ds_spawn']);
  });
});

// ------------------------------------------------------------------------------------------------ registry, presets
/** A link record as the codec writes it: [mod code][payload length][payload]; ints as zigzag varints. */
const vz = (n: number): number[] => {
  let x = ((n << 1) ^ (n >> 31)) >>> 0;
  const out: number[] = [];
  while (x >= 0x80) {
    out.push((x & 0x7f) | 0x80);
    x >>>= 7;
  }
  out.push(x);
  return out;
};
const record = (code: number, payload: number[]): number[] => [code, payload.length, ...payload];

describe('Double Balore (stacked): registry entry, presets, the retired placements and the retired second round', () => {
  it('its own experimental switch, the "double" half of item 11; placement and mirror retired (hidden, always stacked / off)', () => {
    const def = dsMod(MOD)!;
    expect(def).toMatchObject({ code: 18, listItem: null, listText: null, group: 'bosses', experimental: true, modules: [MOD], gymTargets: ['balore'], design: '3.12', credits: [] });
    expect(def.title).toBe('Double Balore (stacked)');
    expect(def.retired).toBeUndefined();
    expect(def.excludedBy).toBeUndefined();
    // the link codec reads parameters by position: the order is unchanged, choices only appended
    expect(def.params.map((p) => p.id)).toEqual(['copyHpPercent', 'placement', 'mirror', 'throttle']);
    // every copy defaults to 100 % of the original's HP (the user's decision of 2026-10-19; 70 % before)
    expect(def.params[0]).toMatchObject({ kind: 'int', default: 100, min: 10, max: 100, step: 5, unit: '%' });
    expect(def.params[1]).toMatchObject({ kind: 'choice', default: 'stacked', retired: expect.stringMatching(/exactly on top of the first/) });
    expect((def.params[1] as Any).choices.map((c: Any) => c.value)).toEqual(['mirrored', 'offset', 'stacked']);
    expect(def.params[2]).toMatchObject({ kind: 'bool', default: false, retired: def.params[1]!.retired });
    // the throttle is a test comparison (each Balore at the game's rate by default); its choices keep their order
    expect(def.params[3]).toMatchObject({ kind: 'choice', default: 'off', testOnly: true });
    expect((def.params[3] as Any).choices.map((c: Any) => c.value)).toEqual(['normal', 'light', 'strict', 'off']);
    expect(Object.keys(DBT_THROTTLE).sort()).toEqual(['light', 'normal', 'off', 'strict']);
    expect(normalizeDiamondSettings({ enabled: true }).mods[MOD]).toEqual({ enabled: false, params: { copyHpPercent: 100, placement: 'stacked', mirror: false, throttle: 'off' } });
    // the retired values can no longer be set (normalization keeps the default, the updaters too)
    const tried = setDiamondParam(setDiamondParam(on(), MOD, 'placement', 'mirrored'), MOD, 'mirror', true);
    expect(normalizeDiamondSettings(tried).mods[MOD].params).toMatchObject({ placement: 'stacked', mirror: false });
    expect(normalizeDiamondSettings({ enabled: true, mods: { [MOD]: { enabled: true, params: { placement: 'offset', mirror: true } } } } as DiamondSettings).mods[MOD].params).toMatchObject({ placement: 'stacked', mirror: false });
    // a production build reads an old link's throttle as off (a test variant), a dev build keeps it
    const old = setDiamondParam(on(), MOD, 'throttle', 'normal');
    expect(normalizeDiamondSettings(old, { allowTest: false }).mods[MOD].params.throttle).toBe('off');
    expect(normalizeDiamondSettings(old).mods[MOD].params.throttle).toBe('normal');
    expect(def.summary).toMatch(/exactly on top of the first/);
    expect(def.description).toMatch(/on the same spot and not mirrored: the two faces move as one and are drawn as one, and the hits that reach that face \(the eye\) reach both/);
    // the fists on their own timing (2026-10-20, the user's "different attack seeds"): the bodies in step, the eye shared
    expect(def.description).toMatch(/each pair punches on its own timing/);
    expect(def.description).toMatch(/their own random stream \(fixed per seed/);
    expect(def.description).toMatch(/only now and then meet exactly/);
    expect(def.description).toMatch(/hits that reach that face \(the eye\) reach both/);
    expect(def.description).toMatch(/a fist or arm only while the two of that side are the same in every respect, their hitboxes included/);
    expect(def.description).not.toMatch(/strike together as one/);
    expect(def.description).toMatch(/Both turn to the second phase together/);
    expect(def.description).toMatch(/the one whose fists are home first waits for the other's/);
    expect(def.description).toMatch(/at the game's own rate, both at the same time/);
    expect(def.description).toMatch(/Known cosmetic limits/);
    expect(def.description).toContain('by default with his full HP (a smaller share can be set)');
    expect(def.description).toMatch(/only so many sprites on one line of the screen/);
    expect(def.description).toMatch(/is drawn once/);
    expect(def.description).not.toMatch(/side by side with the second one mirrored/);
    expect(def.description).not.toMatch(/take turns/);
    // the card never shows the retired parameters; the throttle stays a dev-build test option
    const html = renderToString(createElement(DiamondCard, { diamond: on(), locked: false, dispatch: () => {} }));
    expect(html).toContain(`data-ds="${MOD}.copyHpPercent"`);
    expect(html).not.toContain(`data-ds="${MOD}.placement"`);
    expect(html).not.toContain(`data-ds="${MOD}.mirror"`);
  });

  it('the presets: "Test: Double Balore (stacked)" (only it and the gym, Balore, mid loadout); the two old Balore test presets are gone', () => {
    expect(activeDiamondMods(DIAMOND_PRESETS.find((p) => p.id === 'test')!.settings())).not.toContain(MOD);
    const all = activeDiamondMods(DIAMOND_PRESETS.find((p) => p.id === 'test-all')!.settings());
    expect(all).not.toContain('doubleBalore');
    expect(all).not.toContain(MOD);
    expect(DIAMOND_PRESETS.map((p) => p.id)).not.toContain('test-double-balore');
    expect(DIAMOND_PRESETS.map((p) => p.id)).not.toContain('test-double-balore-together');
    for (const p of DIAMOND_PRESETS) expect(normalizeDiamondSettings(p.settings()).mods.doubleBalore.enabled, p.id).toBe(false);
    const t = DIAMOND_PRESETS.find((p) => p.id === 'test-double-balore-stacked')!;
    expect(t).toMatchObject({ devOnly: true, setsGym: true, label: 'Test: Double Balore (stacked)' });
    expect(t.description).toMatch(/exactly on top of the first/);
    const n = normalizeDiamondSettings(applyDiamondPreset('test-double-balore-stacked'));
    expect(activeDiamondMods(n)).toEqual([MOD, 'gym']);
    expect(n.mods.gym.params).toMatchObject({ autoTarget: 'balore', loadout: 'mid' });
    expect(n.mods[MOD].params).toEqual({ copyHpPercent: 100, placement: 'stacked', mirror: false, throttle: 'off' });
    expect(n.mods.balore.enabled).toBe(false);
    expect(matchDiamondPreset(applyDiamondPreset('test-double-balore-stacked'))?.id).toBe('test-double-balore-stacked');
  });

  it('old links: a "both at once" link (side by side, mirrored) gives the stacked build with one warning; its HP share is kept', () => {
    // a link made before 2026-10-20: [version, flags, record 18: on, copyHpPercent 80, placement 0 (mirrored), mirror 1, throttle 3 (off)]
    const dso = encodeQolBytes(Uint8Array.from([1, 0, ...record(18, [1, ...vz(80), 0, 1, 3])]));
    for (const allowTest of [false, true]) {
      const d = decodeDiamondLink({ ds: '1', dso, dsdbg: null }, { allowTest });
      expect(activeDiamondMods(d.settings), String(allowTest)).toEqual([MOD]);
      expect(normalizeDiamondSettings(d.settings).mods[MOD].params).toEqual({ copyHpPercent: 80, placement: 'stacked', mirror: false, throttle: 'off' });
      expect(d.warnings, String(allowTest)).toEqual([expect.stringMatching(/This link was made before a DiamondSoul change: Double Balore now always puts the second Balore exactly on top of the first/)]);
    }
    // the offset placement without the mirror: the same
    const off = decodeDiamondLink({ ds: '1', dso: encodeQolBytes(Uint8Array.from([1, 0, ...record(18, [1, ...vz(100), 1, 0, 3])])), dsdbg: null });
    expect(normalizeDiamondSettings(off.settings).mods[MOD].params).toMatchObject({ placement: 'stacked', mirror: false });
    expect(off.warnings).toHaveLength(1);
    // a link made now carries the stacked placement and decodes without a warning
    const now = encodeDiamondLink(on({ copyHpPercent: 60 }));
    const back = decodeDiamondLink({ ds: '1', dso: now.dso, dsdbg: now.dsdbg });
    expect(back.warnings).toEqual([]);
    expect(normalizeDiamondSettings(back.settings).mods[MOD].params).toEqual({ copyHpPercent: 60, placement: 'stacked', mirror: false, throttle: 'off' });
    // the engine writes the stacked option block for an old link
    const rom = synthetic();
    const r = diamondLayer.apply(rom, decodeDiamondLink({ ds: '1', dso, dsdbg: null }).settings!, { seed: 1, cleanRom: rom });
    expect([...readOpts(r.rom)]).toEqual([...dbtOptionBlock(defaults({ copyHpPercent: 80, fistSeed: dbtFistSeed(1) }))]);
  });

  it('the retired Double Balore (second round): never on, no card row, no preset, never written; its old links decode with a warning', () => {
    const db = dsMod('doubleBalore')!;
    expect(db.retired).toMatch(/Double Balore \(second round\) was retired on 2026-10-20/);
    const both = setDiamondModEnabled(on(), 'doubleBalore', true);
    expect(normalizeDiamondSettings(both).mods.doubleBalore.enabled).toBe(false);
    expect(activeDiamondMods(both)).toEqual([MOD]);
    expect(activeDiamondMods({ enabled: true, mods: { doubleBalore: { enabled: true } } } as DiamondSettings)).toEqual([]);
    // an old second-round link (record 17: on, hpPercent 50): the mod stays off, the rest of the link applies
    const oldDb = decodeDiamondLink({ ds: '1', dso: encodeQolBytes(Uint8Array.from([1, 0, ...record(17, [1, ...vz(50)]), ...record(18, [1, ...vz(100), 2, 0, 3])])), dsdbg: null });
    expect(activeDiamondMods(oldDb.settings)).toEqual([MOD]);
    expect(oldDb.warnings).toEqual([expect.stringMatching(/Double Balore \(second round\) was retired on 2026-10-20.*it is off, and the rest of the link applies/)]);
    expect(normalizeDiamondSettings(oldDb.settings).mods.doubleBalore).toEqual({ enabled: false, params: { hpPercent: 100 } });
    // a link never carries it again (it is never on and keeps its defaults)
    expect(encodeDiamondLink(both).dso).toBe(encodeDiamondLink(on()).dso);
    // the engine: only the stacked switch is written
    const rom = synthetic();
    const r = diamondLayer.apply(rom, { enabled: true, mods: { doubleBalore: { enabled: true }, [MOD]: { enabled: true } } } as DiamondSettings, { seed: 1, cleanRom: rom });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'doubleBaloreTogether', 'header']);
    const only = diamondLayer.apply(rom, { enabled: true, mods: { doubleBalore: { enabled: true } } } as DiamondSettings, { seed: 1, cleanRom: rom });
    expect(only.writes).toEqual([]);
    // the card: no row for it, the stacked switch is never greyed out by it
    const html = renderToString(createElement(DiamondCard, { diamond: both, locked: false, dispatch: () => {} }));
    expect(html).not.toContain('data-ds-mod="doubleBalore"');
    expect(html).toMatch(/<input id="ds-doubleBaloreTogether-on"(?![^>]*disabled)[^>]*>/);
    expect(html).not.toContain('data-ds-excluded=');
  });
});

// ------------------------------------------------------------------------------------------------ option block, spoiler
describe('Double Balore (stacked): option block and spoiler', () => {
  it('stacked: both on the spot, every fist on the game anchors, no mirror, the bob sync; the OBJ rules with the duplicates', () => {
    expect(dbtLayout({ placement: 'stacked', spot: { x: 256, y: 128 } })).toEqual({ origX: 256, copyX: 256, y: 128, anchors: { origL: 64, origR: 448, copyL: 64, copyR: 448 } });
    const b = dbtOptionBlock(defaults());
    // defaults: no throttle, the capacity rules on (phase 2 of both at the game's rate), nobody moved or mirrored
    expect(b[DBT_OPT.flags]).toBe(DBT_FLAG.on | DBT_FLAG.curBoss | DBT_FLAG.repoint | DBT_FLAG.capacity);
    expect(b[DBT_OPT.pct]).toBe(100);
    expect([s16(b, DBT_OPT.copyX), s16(b, DBT_OPT.copyY), s16(b, DBT_OPT.origX)]).toEqual([256, 128, 256]);
    expect([u16(b, DBT_OPT.copyHp), u16(b, DBT_OPT.maxHp)]).toEqual([4000, 4000]);
    expect([s16(b, DBT_OPT.anchorOL), s16(b, DBT_OPT.anchorOR), s16(b, DBT_OPT.anchorCL), s16(b, DBT_OPT.anchorCR)]).toEqual([64, 448, 64, 448]);
    // stacked: the bob sync, the bodies caught up, the joint turn (double-balore.md 15) and the copy's fists on their own
    // stream, seeded per seed (16)
    expect(b[DBT_OPT.sync]).toBe(DBT_SYNC.bob | DBT_SYNC.lockstep | DBT_SYNC.turnLock | DBT_SYNC.ownSeed);
    expect(u32(b, DBT_OPT.fistSeed)).toBe(dbtFistSeed(7));
    expect(u32(dbtOptionBlock(defaults({ fistSeed: 0 })), DBT_OPT.fistSeed)).toBe(1);
    expect([b[DBT_OPT.reserve], b[DBT_OPT.tries], b[DBT_OPT.minFree], b[DBT_OPT.hideSub], b[DBT_OPT.rewardSub], b[DBT_OPT.bodyRow], b[DBT_OPT.handRow], b[DBT_OPT.bodySteady], b[DBT_OPT.handSteady], b[DBT_OPT.hold], b[DBT_OPT.maxHold]]).toEqual([
      0, 60, 8, 5, 6, 7, 15, 0, 8, 2, 240,
    ]);
    expect([u32(b, DBT_OPT.update), u32(b, DBT_OPT.palette)]).toEqual([0x080b5dc1, 0x0820b92c]);
    // the capacity rules: room slots left to others, particle slots always free, the ember cap and cull margin
    expect([b[DBT_OPT.roomKeep], b[DBT_OPT.partReserve], b[DBT_OPT.emberCap], b[DBT_OPT.emberCull], b[DBT_OPT.emberBudget]]).toEqual([16, 24, 24, 64, 40]);
    // every OBJ rule, the exact-duplicate one included
    expect([b[DBT_OPT.objRules], u16(b, DBT_OPT.objBudget)]).toEqual([DBT_OBJ_RULE.cull | DBT_OBJ_RULE.particles | DBT_OBJ_RULE.flares | DBT_OBJ_RULE.flameOrder | DBT_OBJ_RULE.dedupe, 1210]);
    // a mirror asked for with the stacked placement is not written (the copy would not lie on the first)
    expect([...dbtOptionBlock(defaults({ mirror: true }))]).toEqual([...b]);
    // a room record elsewhere moves both with it; the anchors stay the game's (spot -/+ 192)
    expect(dbtLayout({ placement: 'stacked', spot: { x: 300, y: 96 } })).toEqual({ origX: 300, copyX: 300, y: 96, anchors: { origL: 108, origR: 492, copyL: 108, copyR: 492 } });
  });

  it('the retired placements, by direct call (scratch comparisons): mirrored and offset as built until 2026-10-20, no bob sync', () => {
    expect(dbtLayout({ placement: 'mirrored', spot: { x: 256, y: 128 } })).toEqual({ origX: 160, copyX: 352, y: 128, anchors: { origL: 64, origR: 352, copyL: 160, copyR: 448 } });
    // offset: both right fists would clamp to 448 and punch on top of each other (verifier F3); the first one's comes in
    expect(dbtLayout({ placement: 'offset', spot: { x: 256, y: 128 } })).toEqual({ origX: 256, copyX: 352, y: 128, anchors: { origL: 64, origR: 352, copyL: 160, copyR: 448 } });
    const m = dbtOptionBlock(defaults({ placement: 'mirrored', mirror: true }));
    expect(m[DBT_OPT.flags]).toBe(DBT_FLAG.on | DBT_FLAG.mirror | DBT_FLAG.moveOrig | DBT_FLAG.curBoss | DBT_FLAG.repoint | DBT_FLAG.capacity);
    expect([s16(m, DBT_OPT.copyX), s16(m, DBT_OPT.origX), m[DBT_OPT.sync]]).toEqual([352, 160, 0]);
    const o = dbtOptionBlock(defaults({ placement: 'offset', mirror: false }));
    expect(o[DBT_OPT.flags]).toBe(DBT_FLAG.on | DBT_FLAG.curBoss | DBT_FLAG.repoint | DBT_FLAG.capacity);
    expect([s16(o, DBT_OPT.copyX), s16(o, DBT_OPT.origX), o[DBT_OPT.sync]]).toEqual([352, 256, 0]);
    for (const placement of ['mirrored', 'offset'] as const) {
      for (let x = 160; x <= 400; x += 8) {
        const a = dbtLayout({ placement, spot: { x, y: 128 } }).anchors;
        expect(a.origL, `${placement} ${x}`).not.toBe(a.copyL);
        expect(a.origR, `${placement} ${x}`).not.toBe(a.copyR);
        for (const v of Object.values(a)) {
          expect(v).toBeGreaterThanOrEqual(x - DBT_TUNING.handReach);
          expect(v).toBeLessThanOrEqual(x + DBT_TUNING.handReach);
        }
        expect(a.origL).toBeLessThan(a.origR);
        expect(a.copyL).toBeLessThan(a.copyR);
      }
    }
    expect(dbtLayout({ placement: 'mirrored', spot: { x: 300, y: 96 } })).toEqual({ origX: 204, copyX: 396, y: 96, anchors: { origL: 108, origR: 396, copyL: 204, copyR: 492 } });
  });

  it('every throttle level changes only its own bits; the copy\'s HP is his share in this ROM', () => {
    const lvl = (throttle: string) => {
      const x = dbtOptionBlock(defaults({ throttle }));
      return [x[DBT_OPT.reserve], (x[DBT_OPT.flags]! & DBT_FLAG.alternate) !== 0, (x[DBT_OPT.flags]! & DBT_FLAG.altFlames) !== 0];
    };
    expect(lvl('off')).toEqual([0, false, false]);
    expect(lvl('light')).toEqual([1, true, false]);
    expect(lvl('normal')).toEqual([18, true, false]);
    expect(lvl('strict')).toEqual([18, true, true]);
    const c = dbtOptionBlock(defaults({ copyHpPercent: 100, maxHp: 7560 }));
    expect([u16(c, DBT_OPT.copyHp), c[DBT_OPT.pct]]).toEqual([7560, 100]);
    expect(dbtCopyHp(2840, 70)).toBe(1988);
    expect(dbtCopyHp(2840, 100)).toBe(2840);
    // every throttle level keeps the capacity rules
    for (const th of Object.keys(DBT_THROTTLE)) expect(dbtOptionBlock(defaults({ throttle: th }))[DBT_OPT.flags]! & DBT_FLAG.capacity, th).toBe(DBT_FLAG.capacity);
    expect(dbtCopyHp(5, 10)).toBe(1);
  });

  it('the spoiler line spells out the share, the stacking, the fists\' own stream and its seed, the throttle and the rewards', () => {
    const seed = dbtFistSeed(7).toString(16).toUpperCase().padStart(8, '0');
    expect(dbtSpoiler(defaults())).toBe(
      `Double Balore (stacked, experimental): a second Balore with 100% of his HP (4000 of 4000) fights from the start exactly on top of the first, on his spot (room x 256), not mirrored: one face drawn over the other (the eye is the one target both share), two pairs of fists from the same two anchors, each pair on its own timing (the second one's fists choose their strikes from their own random stream, seed 0x${seed}; the two pairs meet only by chance); each turns to his second phase at 1999 HP or less; in the second phase each fires his eye beams at his own rate, as in the game, and every eye beam and floor flame spawns (when the room's entity slots run short they take free particle slots; the purely visual embers are thinned while both are up); one orb and one soul, after both`,
    );
    const s = dbtSpoiler(defaults({ copyHpPercent: 70, maxHp: 2840 }));
    expect(s).toContain('with 70% of his HP (1988 of 2840)');
    expect(s).toContain('the second starts in his second phase (1999 HP or less)');
    expect(dbtSpoiler(defaults({ placement: 'mirrored', mirror: true }))).toContain('side by side (retired placement; the first at room x 160, the second at 352, mirrored)');
    expect(dbtSpoiler(defaults({ placement: 'offset' }))).toContain('the first on his spot (retired placement; x 256), the second beside him (x 352)');
    expect(dbtSpoiler(defaults({ throttle: 'normal' }))).toContain('in the second phase they take turns with their eye beams (test throttle: never two at once; when both are due, the one that has waited longer goes first), and a due beam also waits while fewer than 18 room slots are free, at most 240 frames from when it is due');
    expect(dbtSpoiler(defaults({ throttle: 'strict' }))).toContain("a due beam also waits until the other one's floor flames are gone and while fewer than 18 room slots are free, at most 240 frames from when it is due");
    expect(dbtSpoiler(defaults({ throttle: 'light' }))).toContain('they take turns with their eye beams (test throttle: never two at once; when both are due, the one that has waited longer goes first), and a due beam also waits while fewer than 1 room slot is free, at most 240 frames');
    // the spoiler never promises more than the ROM code does (the old "never longer than 240 frames" did: verifier F1)
    for (const t of ['light', 'normal', 'strict']) expect(dbtSpoiler(defaults({ throttle: t }))).not.toMatch(/never longer/);
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('Double Balore (stacked): the engine on a synthetic ROM', () => {
  it('writes the core, hook 10, its slot, the eighteen BLs, the six trampolines, the header and the credits', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, on(), { seed: 7, cleanRom: rom });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'doubleBaloreTogether', 'header']);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4 * 10)).toBe(sym('dbt_frame') | 1);
    for (let i = 0; i < 16; i++) if (i !== 10) expect(u32(r.rom, table + 4 * i), `hook ${i}`).toBe(0);
    for (const [k, , , tramp] of SITE_KEYS) expect([...r.rom.subarray(DBT_SITES[k] - GBA, DBT_SITES[k] - GBA + 4)], k).toEqual(thumbBl(DBT_SITES[k], DBT_SITES[tramp]));
    expect(u32(r.rom, DBT_SITES.palTramp + 4 - GBA)).toBe(sym('dbt_loadpal') | 1);
    expect(u32(r.rom, DBT_SITES.fadeTramp + 12 - GBA)).toBe(sym('dbt_fade') | 1);
    expect(u32(r.rom, DBT_SITES.slotTramp + 4 - GBA)).toBe(sym('dbt_slot') | 1);
    expect(u32(r.rom, DBT_SITES.emberTramp + 12 - GBA)).toBe(sym('dbt_ember') | 1);
    expect(u32(r.rom, DBT_SITES.humTramp + 4 - GBA)).toBe(sym('dbt_hum') | 1);
    expect(u32(r.rom, DBT_SITES.objTramp + 4 - GBA)).toBe(sym('dbt_obj') | 1);
    // no room data in this image: Balore's spot of the vanilla map, said in a note
    expect([...readOpts(r.rom)]).toEqual([...dbtOptionBlock(defaults())]);
    expect(r.spoiler).toContain(`  ${dbtSpoiler(defaults())}`);
    expect(r.spoiler.some((l) => /no room of this ROM holds Balore's fight record/.test(l))).toBe(true);
    expect(r.warnings).toEqual([]);
    // settings that still ask for a retired placement get the stacked block
    const p = diamondLayer.apply(synthetic(3000), on({ copyHpPercent: 75, placement: 'offset', mirror: false, throttle: 'strict' }), { seed: 7, cleanRom: synthetic(3000) });
    expect([...readOpts(p.rom)]).toEqual([...dbtOptionBlock(defaults({ copyHpPercent: 75, maxHp: 3000, throttle: 'strict' }))]);
  });

  it('refuses a changed Balore (MOD_PRECHECK), a changed call site (SITE_CHANGED) and a changed trampoline slot (TRAMPOLINE_CHANGED)', () => {
    const P = BALORE_PARTS.partLiterals;
    const flip = (a: number) => (r: Uint8Array) => (r[a - GBA] ^= 0x10);
    const cases: [string, (r: Uint8Array) => void, string, RegExp][] = [
      ['update', (r) => (r[ENEMY_TABLE + BALORE.id * ENEMY_RECORD + 4 - GBA] ^= 0x20), 'MOD_PRECHECK', /Balore \(enemy 0x6D\)/],
      ['hand literal', flip(BALORE.literals.hand), 'MOD_PRECHECK', /hand pointer.*0x080B4FD0/],
      ['body literal', flip(BALORE.literals.body), 'MOD_PRECHECK', /body pointer.*0x080B6A8C/],
      ['pupil literal', flip(P.pupil), 'MOD_PRECHECK', /pupil pointer.*0x080B5D68/],
      ['right-half literal', flip(P.half), 'MOD_PRECHECK', /right-half pointer.*0x080B5D6C/],
      ['hit-flash literal', flip(P.part3), 'MOD_PRECHECK', /hit-flash pointer.*0x080B5D70/],
      ['eye-beam literal', flip(P.sweep), 'MOD_PRECHECK', /eye-beam pointer.*0x080B5924/],
      ['floor-flame literal', flip(P.flame), 'MOD_PRECHECK', /floor-flame pointer.*0x080B55C4/],
      ['flare literal', flip(P.flare), 'MOD_PRECHECK', /flare pointer.*0x080B58F0/],
      ['generic-particle literal', flip(P.particle), 'MOD_PRECHECK', /generic-particle pointer.*0x08045D50/],
      ...BALORE_PARTS.paletteLiterals.map((a) => [`palette literal ${a.toString(16)}`, flip(a), 'MOD_PRECHECK', /palette pointer/] as [string, (r: Uint8Array) => void, string, RegExp]),
      ['hand LoadPalette call', flip(DBT_SITES.palHand + 1), 'SITE_CHANGED', /0x080B4D2/],
      ['death fade call', flip(DBT_SITES.fadeDeath), 'SITE_CHANGED', /0x080B5BB0/],
      ['eye-beam room-slot call', flip(DBT_SITES.slotBeam), 'SITE_CHANGED', /0x080B58FE/],
      ['ember call', flip(DBT_SITES.emberDie + 2), 'SITE_CHANGED', /0x080B53A8/],
      ['hum stop call', flip(DBT_SITES.humStop), 'SITE_CHANGED', /0x080B55EA/],
      ['game loop Sprite_Update call', flip(DBT_SITES.objCall), 'SITE_CHANGED', /0x08000250/],
      ['shadow OAM literal', flip(DBT_OAM.shadowLiteral + 1), 'MOD_PRECHECK', /shadow OAM pointer.*0x0803DFD8/],
    ];
    for (const [what, change, code, msg] of cases) {
      const rom = synthetic();
      change(rom);
      let err: unknown = null;
      try {
        diamondLayer.apply(rom, on(), { seed: 1, cleanRom: synthetic() });
      } catch (e) {
        err = e;
      }
      expect(err, what).toBeInstanceOf(DiamondError);
      expect((err as DiamondError).code, what).toBe(code);
      expect((err as Error).message, what).toMatch(msg);
    }
    // no clean ROM to compare with: the trampoline slots must match layout.json's checksums (blank bytes do not)
    let err: unknown = null;
    try {
      diamondLayer.apply(synthetic(), on(), { seed: 1 });
    } catch (e) {
      err = e;
    }
    expect((err as DiamondError).code).toBe('TRAMPOLINE_CHANGED');
    expect((err as Error).message).toMatch(/0x081075[6-9]/);
  });

  it('is deterministic per seed (two seeds differ only in the fist seed word and the header\'s settings hash); with the mod off nothing is written', () => {
    const rom = synthetic();
    const a = diamondLayer.apply(rom, on(), { seed: 1, cleanRom: rom });
    const a2 = diamondLayer.apply(rom, on(), { seed: 1, cleanRom: rom });
    expect(Buffer.from(a.rom).equals(Buffer.from(a2.rom))).toBe(true);
    const b = diamondLayer.apply(rom, on(), { seed: 12345, cleanRom: rom });
    const seedAt = sym('dbt_opts') + DBT_OPT.fistSeed;
    expect(u32(a.rom, seedAt - GBA)).toBe(dbtFistSeed(1));
    expect(u32(b.rom, seedAt - GBA)).toBe(dbtFistSeed(12345));
    expect(dbtFistSeed(1)).not.toBe(dbtFistSeed(12345));
    for (const x of diff(a.rom, b.rom)) expect(x >= seedAt && x < seedAt + 4 ? 'fist seed' : x < DS + 0x100 ? 'header' : x.toString(16)).toMatch(/^(fist seed|header)$/);
    // the fist stream: never 0, per seed, about half strikes at once, the same model as the ROM's (the emulator checks it)
    for (const sd of [0, 1, 424242, 31337, 2026]) expect(dbtFistSeed(sd)).toBeGreaterThan(0);
    const c = dbtFistChoices(dbtFistSeed(424242), 4000).filter(Boolean).length;
    expect(c).toBeGreaterThan(1800);
    expect(c).toBeLessThan(2200);
    expect(dbtFistChoices(1, 3)).toEqual(dbtFistChoices(1, 5).slice(0, 3));
    const off: DiamondSettings = { enabled: true, mods: { [MOD]: { enabled: false, params: { copyHpPercent: 20, placement: 'offset', mirror: false, throttle: 'off' } } } };
    const n = diamondLayer.apply(rom, off, { seed: 1, cleanRom: rom });
    expect(n.writes).toEqual([]);
    expect(n.rom).toBe(rom);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Double Balore (stacked) on the real ROM (AOS_ROM)', () => {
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
      ['CopperSoul2026 + QoL, fuse-then-qol, seed 424242', 'CopperSoul2026', 424242, { order: 'fuse-then-qol' }],
      ['CopperSoul2026 + QoL, qol-then-fuse, seed 777', 'CopperSoul2026', 777, { order: 'qol-then-fuse' }],
      ['Fuse AreaExpert (boss shuffle, area randomizer, enemy stats), seed 4242', 'fuse:AreaExpert', 4242, {}],
      ['Fuse DoorAllBosses (door randomizer), seed 9999', 'fuse:DoorAllBosses', 9999, {}],
    ];
    for (const [name, preset, seed, extra] of variants) {
      const s = { ...plainPreset(preset), ...extra } as CombinedSettings;
      s.fuse.seed = seed;
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, settings: s, rom: r.rom, filename: r.filename });
    }
  }, 900_000);

  it('his literals, the nineteen call sites, the trampoline slots and his spot on the clean ROM and on every pipeline output', () => {
    expect(readBaloreTogether(clean)).toEqual({ hp: 4000, update: BALORE.update, palette: BALORE_PARTS.palette });
    expect(findBaloreSpot(clean)).toEqual({ x: 256, y: 128, room: '8:1' });
    for (const [k, , target] of SITE_KEYS) expect([...clean.subarray(DBT_SITES[k] - GBA, DBT_SITES[k] - GBA + 4)], k).toEqual(thumbBl(DBT_SITES[k], target));
    // the rows his loads ask for (movs r1,#7 / #15 / #16 before each LoadPalette)
    expect(u16(clean, 0x080b45ee - GBA)).toBe(0x2107);
    expect(u16(clean, 0x080b4d20 - GBA)).toBe(0x210f);
    for (const a of [0x080b5118, 0x080b524a, 0x080b5480]) expect(u16(clean, a - GBA), a.toString(16)).toBe(0x2110);
    // the sprite pipeline the OBJ line budget relies on: Sprite_Update writes the shadow OAM 0x03000C58
    expect(u32(clean, DBT_OAM.shadowLiteral - GBA)).toBe(DBT_OAM.shadow);
    for (const b of bases) {
      expect(readBaloreTogether(b.rom).update, b.name).toBe(BALORE.update);
      expect(findBaloreSpot(b.rom), b.name).toEqual({ x: 256, y: 128, room: '8:1' });
      for (const [k, , target] of SITE_KEYS) expect([...b.rom.subarray(DBT_SITES[k] - GBA, DBT_SITES[k] - GBA + 4)], `${b.name} ${k}`).toEqual(thumbBl(DBT_SITES[k], target));
      for (const t of MODULE.trampolines) {
        const tr = DS_LAYOUT.trampolines[t]!;
        expect(Buffer.from(b.rom.subarray(tr.start - GBA, tr.endExclusive - GBA)).equals(Buffer.from(clean.subarray(tr.start - GBA, tr.endExclusive - GBA))), `${b.name} ${t}`).toBe(true);
      }
    }
  });

  it('clean ROM and every pipeline output: only the allocation changes and never a byte Fuse or the QoL changed; deterministic', () => {
    for (const [name, rom, seed] of [['clean', clean, 3] as const, ...bases.map((b) => [b.name, b.rom, b.settings.fuse.seed] as const)]) {
      const d = on({ copyHpPercent: 60 });
      const r = diamondLayer.apply(rom, d, { seed, cleanRom: clean });
      for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), `${name} ${a.toString(16)}`).toBe(true);
      for (const w of r.writes) for (let a = w.start; a < w.endExclusive; a++) expect(rom[a - GBA], `${name} ${w.owner} ${a.toString(16)}`).toBe(clean[a - GBA]);
      const hp = readBaloreTogether(rom).hp;
      expect(u16(readOpts(r.rom), DBT_OPT.copyHp)).toBe(dbtCopyHp(hp, 60));
      expect(r.spoiler).toContain(`  ${dbtSpoiler(defaults({ copyHpPercent: 60, maxHp: hp, fistSeed: dbtFistSeed(seed) }))}`);
      expect(r.warnings).toEqual([]);
      expect(Buffer.from(diamondLayer.apply(rom, d, { seed, cleanRom: clean }).rom).equals(Buffer.from(r.rom))).toBe(true);
    }
  });

  it('DiamondSoul on with this mod off (parameters changed) leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const d: DiamondSettings = { enabled: true, mods: { [MOD]: { enabled: false, params: { copyHpPercent: 20, placement: 'offset', mirror: false, throttle: 'off' } } } };
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
    }
  }, 900_000);

  it('through generateCombined: _(ds), the spoiler line; with every other mod at once: no conflict', async () => {
    for (const b of bases) {
      const r = await generateCombined(clean, { ...b.settings, diamond: on() }, { fuse, qol }, { identity, diamondTest: false });
      expect(r.filename).toBe(b.filename.replace('.gba', '_(ds).gba'));
      const hp = readBaloreTogether(b.rom).hp;
      expect(r.spoiler.split('\n')).toContain(`  ${dbtSpoiler(defaults({ maxHp: hp, fistSeed: dbtFistSeed(b.settings.fuse.seed) }))}`);
      for (const a of diff(b.rom, r.rom)) expect(inside(a, [...ALLOWED, MARKERS]), `${b.name} ${a.toString(16)}`).toBe(true);
    }
    // every mod at once (Double Headhunter's gate, the speed wrapper and the snake's heap site are written next to the
    // nineteen sites of this switch; the second round is retired; Kaizo Graham needs fusecv's file: not here)
    let d = applyDiamondPreset('test-all');
    d = setDiamondModEnabled(d, 'doubleBalore', false);
    d = setDiamondModEnabled(d, MOD, true);
    d = setDiamondParam(d, 'chaosDesperation', 'doubleChaos', 'staticBuffer');
    const b = bases[0]!;
    const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: true });
    const active = activeDiamondMods(d);
    expect(active).toContain(MOD);
    expect(active).toContain('doubleHeadhunter');
    expect(active).not.toContain('doubleBalore');
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4 * 10)).toBe(sym('dbt_frame') | 1);
    expect(u32(r.rom, table + 4 * 9)).toBe(0);
    for (const [k, , , tramp] of SITE_KEYS) expect([...r.rom.subarray(DBT_SITES[k] - GBA, DBT_SITES[k] - GBA + 4)], k).toEqual(thumbBl(DBT_SITES[k], DBT_SITES[tramp]));
    expect(r.spoiler).toMatch(/Double Balore \(stacked, experimental\)/);
    // (the Balore challenge's arena effect is retired since 2026-10-22: the room effects are the challenges' only)
    const room = r.spoiler.split('\n').find((l) => l.startsWith('  Room effects:'))!;
    expect(room).toMatch(/Great Armor/);
    expect(room).not.toMatch(/Balore/);
  }, 900_000);
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('Double Balore (stacked) in the headless emulator (tools/emu)', () => {
  it('stacked with one face (merged, in step, hit together) and two pairs of fists on their own timing (own seeds, every merged fist pixel- and hitbox-identical); both turn together; both fight in phase 2 at the game rate with every spawn and correct colours; the original dies first; one orb and one soul after the copy; the attack entry is never taken', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-dbt-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const r = diamondLayer.apply(clean, setDiamondModEnabled(on(), 'gym', true), { seed: 424242, cleanRom: clean, test: true });
      const { findGymTargets } = await import('../src/engines/diamond/mods/gym');
      const romFile = path.join(dir, 'dbt-test.gba');
      fs.writeFileSync(romFile, r.rom);
      fs.writeFileSync(path.join(dir, 'dbt-test.json'), JSON.stringify({ name: 'dbt-test', targets: findGymTargets(r.rom), mods: { [MOD]: {} } }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/doubleBaloreTogether-smoke.mjs')).href)) as Any;
      const rep = await smoke.runTogetherSmoke({ rom: romFile, out: path.join(dir, 'shots'), plans: 'p1,hits,turnLock,p2,rate,origFirst', 'rate-runs': 'lo-step', long: 1200 });
      expect(rep.error).toBeUndefined();
      const failed = Object.entries(rep.checks as Record<string, boolean>).filter(([, v]) => !v).map(([k]) => k);
      expect(failed).toEqual([]);
      expect(Object.keys(rep.checks).length).toBeGreaterThanOrEqual(45);
      expect(rep.placement).toBe('stacked');
      expect(rep.setup.copy).toMatchObject({ hp: 4000, varA: 0 });
      // stacked (double-balore.md 14): on the spot with the game's anchors, not mirrored; in phase 1 the copy's face is
      // merged by the OBJ pass, no pixel-identical pair of his sprites is left, the faces stay at one y; every hit
      // reaches both
      for (const k of ['setup.stackedOnSpot', 'setup.anchorsGame', 'setup.notMirrored', 'p1.copyFaceMerged', 'p1.noDuplicateLeft', 'p1.facesInStep', 'p1.objLossBounded', 'hits.bothLoseHp', 'hits.sameHp']) expect(rep.checks[k], k).toBe(true);
      // the fists on their own timing (double-balore.md 16, the user's "different attack seeds"): the copy's choices are
      // the model of his seed, the original's from the game's RNG, both pairs slam, no side locked together; every fist
      // or arm sprite the pass drew once was pixel-identical and the same entities with the same hitboxes; the turn lock
      // (DBT-MIXED-PHASE-PAGED-GFX): one held in phase 1 while the other is above 1999 HP, then both turn in the same
      // frame (the one whose fists are home first waits)
      for (const k of ['p1.copyFistsOwnStream', 'p1.originalFistsGameRng', 'p1.bothPairsPunch', 'p1.fistsNotLocked', 'p1.fistMergesSafe', 'turnLock.heldInPhase1', 'turnLock.turnTogether', 'turnLock.phase2Fights']) expect(rep.checks[k], k).toBe(true);
      expect(rep.checks['p1.handsInStep']).toBeUndefined();
      expect(rep.p1.fists.model.atOnce).toBe(rep.p1.fists.model.modelAtOnce);
      expect(rep.p1.fight.obj.mgba.samplesLost.face ?? 0).toBeLessThanOrEqual(Math.ceil(rep.p1.fight.obj.samples * smoke.OWNSEED_BOUNDS.p1Face));
      expect(rep.origFirst.first).toMatchObject({ orbs: 0, souls: 0 });
      expect(rep.origFirst.last).toMatchObject({ orbs: 1, souls: 1 });
      expect(rep.p2.fight.max.room).toBeLessThan(46);
      // phase 2 at the game's rate (no throttle): both fire (verifier F1), 17 floor flames per beam, not one spawn failed
      // (the overflow went to particle slots), their hidden fists are retired, both eye beams sweep at once
      for (const k of ['p2.bothFireFairly', 'p2.flamesPerBeam', 'p2.noFailedSpawns', 'p2.hiddenFistsRetired', 'p2.attackPalettesRight']) expect(rep.checks[k], k).toBe(true);
      for (const k of ['rate.lo-step.noFailedSpawns', 'rate.lo-step.flamesPerBeam', 'rate.lo-step.twoBeamsAtOnce', 'rate.lo-step.particleFlamesArmed']) expect(rep.checks[k], k).toBe(true);
      // the OBJ line budget (double-balore.md 13): the pass ran, no floor flame lost a scanline, eye-beam segments and
      // faces (almost) never
      for (const k of ['rate.lo-step.objPassRan', 'rate.lo-step.objFlamesWhole', 'rate.lo-step.objBeamsWhole', 'rate.lo-step.objFacesKept', 'rate.lo-step.noDuplicateLeft']) expect(rep.checks[k], k).toBe(true);
      expect(rep.p2.fight.delta.beams.orig).toBeGreaterThanOrEqual(2);
      expect(rep.p2.fight.delta.beams.copy).toBeGreaterThanOrEqual(2);
      // one Balore alone fires every 80 frames at 999 HP or less: 15 in 1200 game frames; each of the two the same
      const lo = rep.rate.runs[0];
      for (const w of ['orig', 'copy']) expect(Math.abs(lo.per3600.beams[w] - 43), w).toBeLessThanOrEqual(43 * 0.15);
      expect(lo.delta.particleSlots).toBeGreaterThan(0);
      expect(lo.max.room).toBeLessThanOrEqual(46 - DBT_TUNING.roomKeep + 2);
      expect(rep.emulator.result).toBe('ok');
      // verifier F2 (the mixed-phase code paths, which the turn lock keeps out of a normal fight): the same ROM with the
      // joint turn off (scratch patch of DBTO_SYNC, the control "noturnlock"): a dying Balore is never moved onto the
      // attack entry; the survivor's attacks keep row 16
      const roms = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/doubleBaloreTogether-roms.mjs')).href)) as Any;
      const ntl = path.join(dir, 'dbt-test-ntl.gba');
      fs.copyFileSync(romFile, ntl);
      fs.copyFileSync(path.join(dir, 'dbt-test.json'), path.join(dir, 'dbt-test-ntl.json'));
      roms.patchOption(ntl, { at: DBT_OPT.sync, value: DBT_SYNC.bob | DBT_SYNC.lockstep | DBT_SYNC.ownSeed });
      const rep2 = await smoke.runTogetherSmoke({ rom: ntl, out: path.join(dir, 'shots-ntl'), plans: 'attackEntry', long: 1200 });
      expect(rep2.error).toBeUndefined();
      for (const k of ['attackEntry.setUp', 'attackEntry.neverTaken', 'attackEntry.survivorAttacksRight', 'attackEntry.exactlyOneOrbAndSoul']) expect(rep2.checks[k], k).toBe(true);
      expect(rep2.attackEntry.removed.length).toBeGreaterThan(0);
      expect(rep2.attackEntry.death.ram.repEntry).not.toBe(rep2.attackEntry.attackEntry);
      expect(rep2.emulator.result).toBe('ok');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
