// The contract between the DiamondSoul engine and one mod (docs/DIAMONDSOUL.md "Mod-author contract").
// A mod lives in src/engines/diamond/mods/<modId>.ts (+ src-asm/diamond/<module>/ for code) and exports a DsModImpl.

import type { Bytes, DiamondContext, DsModId, DsParamValue } from '../types';
import type { DsArenaBoss, DsModDef, NormalizedDiamondSettings } from '../../core/diamond';
import type { DsLayout } from './layout';
import type { DsRng } from './rng';

export interface DsModApi {
  readonly id: DsModId;
  /** The registry entry (src/core/diamond/registry.ts). */
  readonly def: DsModDef;
  /** This mod's parameters, normalized (every parameter present and valid). */
  readonly params: Readonly<Record<string, DsParamValue>>;
  /** All DiamondSoul settings, normalized (e.g. Graham +Speed reads the speed roll's settings). */
  readonly settings: NormalizedDiamondSettings;
  /** The mods applied in this run (enabled and implemented), in registry order. */
  readonly applied: readonly DsModId[];
  readonly ctx: DiamondContext;
  /** The ROM before DiamondSoul (never changed). */
  readonly input: Bytes;
  /** The output being built: read freely, write only through the methods below. */
  readonly rom: Bytes;
  readonly layout: DsLayout;
  /** A test-only mod (the gym) is applied in this run. */
  readonly testBuild: boolean;
  /** Per boss: arena effect and swarm in force (before patch-time rolls), from every arena mod. */
  arena(): DsArenaBoss[];

  /** This mod's RNG stream: "DiamondSoul/<mod id>[/<sub>]/<seed>". Independent of Fuse and of every other mod. */
  rng(sub?: string): DsRng;

  /** Absolute address of a label of one of this mod's modules (or a core export). */
  symbol(module: string, label: string): number;
  /** Writes one template of one of this mod's modules (the engine writes the DS-slot ones itself; use this for
   *  fixed-site templates such as a BL at a vanilla site). Its EXPECT is checked first. */
  writeTemplate(module: string, key: string): void;
  /** Writes bytes at an address inside this mod's allocation (slots, sites with an EXPECT, trampolines, owned). */
  write(addr: number, bytes: ArrayLike<number>): void;
  writeU8(addr: number, v: number): void;
  writeU16(addr: number, v: number): void;
  writeU32(addr: number, v: number): void;
  /** Writes at `symbol(module, label) + offset` (option blocks). */
  writeAt(module: string, label: string, offset: number, bytes: ArrayLike<number>): void;
  readU8(addr: number): number;
  readU16(addr: number): number;
  readU32(addr: number): number;

  /** A spoiler line (shown indented under "DiamondSoul: applied"). Spell out patch-time rolls. */
  spoiler(line: string): void;
  /** A warning for the generate result and the spoiler. */
  warn(message: string): void;
  /** "Not in effect: ..." note (an option that does nothing with these settings). */
  note(message: string): void;
}

export interface DsModImpl {
  readonly id: DsModId;
  /**
   * false until the mod writes its effect: the engine then only warns that switching it on changes nothing. Keep
   * src/core/diamond/test-status.json "implemented" equal to this (tests/diamond-framework.test.ts checks it).
   */
  readonly implemented: boolean;
  /** Patch-time work: rolls, option blocks, vanilla sites, strings, spoiler lines. Throw DiamondError to refuse. */
  apply(api: DsModApi): void;
  /**
   * For the mod that owns a shared code module (its id equals the module id: roomEffects, swarms, enemySpeed):
   * called once per run, before the mods' own apply, whenever any applied mod uses the module, even when the owner
   * itself is switched off. `api` is the owner's (its parameters = the module's shared settings). Write the
   * module-wide configuration here, e.g. one row per boss from `api.arena()`, so configuration-only mods such as
   * the Great Armor challenge need no code of their own.
   */
  applyModule?(api: DsModApi): void;
}
