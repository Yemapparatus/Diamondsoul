// Shared contracts between the UI, the core pipeline and the three engine layers.
// Everything here is environment-agnostic (browser main thread, Web Worker, Node tests).
// Changing a type in this file is an interface change: update docs/ARCHITECTURE.md with it.

export type Bytes = Uint8Array;

// ---------------------------------------------------------------------------------------------
// Fuse randomizer ("Aria of Sorrow Randomizer 2" beta 20260913, aosrando.surge.sh/beta/)
// ---------------------------------------------------------------------------------------------

/** One of the 41 option keys, exactly as they appear in Fuse share URLs (docs/re/fuse-settings.json). */
export type FuseOptionKey = string;

export interface FuseSettings {
  /** Signed 32-bit seed (Fuse parses it with Integer.parseInt / toIntOption). */
  seed: number;
  /**
   * Option key -> value string exactly as written in a Fuse share URL ("true"/"false" for checkboxes,
   * the choice name for dropdowns, e.g. weaponstat: "RandomExcludeStarter"). Missing keys = Fuse default.
   */
  options: Record<FuseOptionKey, string>;
}

export interface NamedFile {
  name: string;
  bytes: Bytes;
}

/** Fuse "Patches" view. IPS and relink are mutually exclusive, as on the original page. */
export type FuseUserPatches =
  | { mode: 'none' }
  | { mode: 'ips'; before: NamedFile[]; after: NamedFile[] }
  | { mode: 'relink'; objects: NamedFile[] }; // .o or .tar; applied in file-name order like Fuse

export interface FuseGenerateRequest {
  rom: Bytes; // clean ROM (Fuse copies it into an 8 MiB buffer, truncating or zero-padding)
  settings: FuseSettings;
  patches?: FuseUserPatches;
}

/**
 * Prefix of the FuseGenerateResult warning added when the input fails Fuse's SimpleChecksum (the original
 * page only warns too). The combined pipeline drops it: identifyRom already reports a non-clean input, and in
 * order 'qol-then-fuse' the mismatch is expected.
 */
export const FUSE_CHECKSUM_WARNING_PREFIX = 'Fuse checksum mismatch';

export interface FuseGenerateResult {
  rom: Bytes;
  /** "aosrand_<seed>.gba", as on the original page. */
  filename: string;
  /**
   * Lines Fuse printed to its console during generation (its only spoiler record). With relink objects the
   * relinker's lines come first, as they do in the original click handler.
   */
  spoiler: string[];
  /** Notes for the user. The input-checksum note starts with FUSE_CHECKSUM_WARNING_PREFIX. */
  warnings: string[];
}

export interface FuseEngine {
  /** Fuse page version string, e.g. "20260913". */
  readonly version: string;
  /** SHA-256 (hex) of the engine bundle actually loaded. */
  readonly bundleSha256: string;
  /** Fuse's SimpleChecksum over the 8 MiB buffer (int32). Clean USA ROM = -1899898863 (0x8EC1D811). */
  checksum(rom: Bytes): number;
  generate(req: FuseGenerateRequest): Promise<FuseGenerateResult>;
}

// ---------------------------------------------------------------------------------------------
// CopperSoul QoL patch (coppersoulqol.surge.sh) - re-implemented in src/engines/qol
// ---------------------------------------------------------------------------------------------

export interface QolStartingStats {
  hp: number; // 1..30000, Soma default 320
  mp: number; // 1..30000, default 80
  str: number; // 0..9999, default 10
  con: number; // 0..30000, default 12
  int: number; // 0..9999, default 11
  lck: number; // 0..30000, default 9
}

/**
 * Mirrors the original QoL settings object one-to-one (docs/re/qol-engine.md section 3.1).
 * Ban ids use the original QoL enum ids (docs/re/qol-blobs/enums.json):
 * weapons 0..58, armor/accessories 0..44, red souls 1..55, blue 1..24, yellow 1..35.
 */
export interface QolSettings {
  muteBGM: boolean;
  character: 'soma' | 'shanoa';
  startingStats: QolStartingStats;
  enableSuspendsWithoutSaving: boolean;
  enableSaveHealOncePerArea: boolean;
  enableBossKillGearReset: boolean;
  enableAutoConsumeDuplicates: boolean;
  enableDisableEquipping: boolean;
  enableAllBosses: boolean;
  enableAutoEquipItems: boolean;
  equipmentBans: { weapons: number[]; armor: number[] };
  soulBans: { red: number[]; blue: number[]; yellow: number[] };
  minaHeal: 0 | 1 | 2; // Default / One time heal / Disabled
  hammerShop: 0 | 1 | 2; // Default / One time purchase / Disabled
  enableIngameTracker: boolean;
  enableWeaponBox: boolean;
  enableRevealBestiary: boolean;
  enableDownToSave: boolean;
  enableSoftcore: boolean;
  enableHODQuicksave: boolean;
  enableDoppelganger: boolean;
}

export interface QolEngine {
  /**
   * Returns a patched copy; never mutates the input. Same length as the input. `source` is the clean ROM that
   * Play as Shanoa takes its unchanged graphics bytes from when `rom` is not clean (default: `rom`).
   */
  patch(rom: Bytes, settings: QolSettings, source?: Bytes): Bytes;
}

// ---------------------------------------------------------------------------------------------
// DiamondSoul layer (src/engines/diamond, settings schema in src/core/diamond; docs/DIAMONDSOUL.md)
// ---------------------------------------------------------------------------------------------

/**
 * The DiamondSoul mods, one per item of the DiamondSoul list plus Double Balore (second round; the "double" half of
 * list item 11, its own experimental switch) and its simultaneous variant Double Balore (both at once), fusecv's Kaizo Graham (not a list item) and the DEBUG boss gym (test
 * builds only). The schema of each mod's parameters is the data-driven registry `DS_MODS` in
 * src/core/diamond/registry.ts.
 */
export type DsModId =
  | 'chaosDvd'
  | 'chaosDesperation'
  | 'enemySpeed'
  | 'roomEffects'
  | 'swarms'
  | 'creakingSkull'
  | 'manticore'
  | 'greatArmor'
  | 'bigGolem'
  | 'doubleHeadhunter'
  | 'headhunterForms'
  | 'deathSickles'
  | 'deathPhase2Double'
  | 'deathPhase2Speed'
  | 'deathPhase2Sickles'
  | 'legion'
  | 'legionCorpses'
  | 'balore'
  | 'doubleBalore'
  | 'doubleBaloreTogether'
  | 'grahamSpeed'
  | 'kaizoGraham'
  | 'juliusTwin'
  | 'weaponPerKill'
  | 'armorPerKill'
  | 'curseDamage'
  | 'scimitarCurse'
  | 'jbx'
  | 'gym';

export type DsBoss =
  | 'creakingSkull'
  | 'manticore'
  | 'greatArmor'
  | 'bigGolem'
  | 'headhunter'
  | 'julius'
  | 'death'
  | 'legion'
  | 'balore'
  | 'graham'
  | 'chaos';

/** A parameter value: bool, int, choice (string), multi-choice (string[]) or a per-boss map of choices. */
export type DsParamValue = boolean | number | string | readonly string[] | Readonly<Partial<Record<DsBoss, string>>>;

export interface DsModSettings {
  enabled: boolean;
  /** Parameter id -> value; missing ones take the registry default (normalizeDiamondSettings). */
  params?: Record<string, DsParamValue>;
}

/**
 * DiamondSoul settings. `{ enabled: true }` alone (the master switch, link `ds=1`) leaves every mod off, and the ROM
 * is then byte-identical to the one without DiamondSoul.
 */
export interface DiamondSettings {
  /** Master switch (link: ds=1). */
  enabled: boolean;
  /** Recompute Fuse's naming-screen markers over the final ROM when a mod changed it (default true; link: dso). */
  restampMarkers?: boolean;
  /** Per-mod switches and parameters (link: dso; the test-only gym: dsdbg). Missing mods are off. */
  mods?: Partial<Record<DsModId, DsModSettings>>;
}

export interface DiamondContext {
  /** Fuse seed: the input of every DiamondSoul RNG stream (never Fuse's own RNG). */
  seed: number;
  fuse?: FuseSettings;
  qol?: QolSettings | null;
  order?: PatchOrder;
  /** The clean input ROM, when the caller has it (trampoline pre-checks, vanilla weapon ATK for the weapon pool). */
  cleanRom?: Bytes;
  /**
   * Whether test-only mods (the DEBUG boss gym) may be applied. Undefined = as the settings say (the production UI
   * and link parser never produce them); false = ignore them with a warning.
   */
  test?: boolean;
}

/** One byte range DiamondSoul wrote, with the mod (or framework part) that wrote it. */
export interface DiamondWrite {
  start: number;
  endExclusive: number;
  owner: string;
}

export interface DiamondResult {
  /** The patched ROM (a copy), or the input itself when nothing was written. */
  rom: Bytes;
  /** "DiamondSoul ..." lines for the spoiler header (empty when nothing was written). */
  spoiler: string[];
  warnings: string[];
  /** Ranges written, merged per owner and sorted (tests, spoiler summary). */
  writes: DiamondWrite[];
  /** Credit lines of the mods applied ("Xanthus: windy and bouncy ..."), for the spoiler's Credits section. */
  credits: string[];
  /** A test-only mod was applied (the output must not be used for races). */
  testBuild: boolean;
}

export interface DiamondLayer {
  /** A plain Bytes return is accepted from stand-in layers (tests); the real layer returns a DiamondResult. */
  apply(rom: Bytes, settings: DiamondSettings, ctx: DiamondContext): DiamondResult | Bytes;
}

// ---------------------------------------------------------------------------------------------
// Palette mods (cosmetic; src/engines/palette, docs/PALETTES.md)
// ---------------------------------------------------------------------------------------------

/**
 * 'vanilla' = no palette mod. 'symphony' = "Symphony of the Colors" v1.0 by JonataGuitar (a BPS patch for the clean
 * USA ROM). 'symphonyAlt' = "Symphony of the Colors (Masked Dedede’s version)" by Masked Dedede, based on v1.0 by
 * JonataGuitar (an IPS patch and sprite sheet edits for the clean USA ROM; the DiamondSoul default since 2026-11-06).
 * A palette mod only recolors: it never changes gameplay bytes or Fuse's naming-screen markers.
 */
export type PaletteId = 'vanilla' | 'symphony' | 'symphonyAlt';
/** The palette ids that name an actual mod. */
export type PaletteModId = Exclude<PaletteId, 'vanilla'>;

export interface PaletteProvider {
  /**
   * The clean ROM with the palette mod applied, its source and target CRC32 verified. Never changes `cleanRom`;
   * callers must not change the result either (it may be cached for the next generation). `sourceCrc32` = CRC32 of
   * `cleanRom` when the caller already has it (saves hashing 8 MiB again).
   */
  patchedClean(id: PaletteModId, cleanRom: Bytes, opts?: { sourceCrc32?: number }): Promise<Bytes>;
  /**
   * The ROM ranges the merge must take whole or not at all (the compressed sprite sheets the mod rewrites; a stream
   * that is half the mod's and half another stage's decompresses to garbage), as sorted [start, end) offsets. Asked
   * after patchedClean for the same mod; none when absent.
   */
  wholeRanges?(id: PaletteModId): ReadonlyArray<readonly [number, number]>;
}

// ---------------------------------------------------------------------------------------------
// Combined pipeline
// ---------------------------------------------------------------------------------------------

/**
 * 'qol-then-fuse' (default since 2026-10-20, DEFAULT_PATCH_ORDER) = QoL applied to the clean ROM first, then
 * randomized (Fuse's input checksum warning is expected).
 * 'fuse-then-qol' = the QoL patcher applied to Fuse's output, like using Fuse's IPS "After" slot.
 * The two differ in Fuse's naming-screen marker table (0x08701400) and a few documented edge cases
 * (docs/re/combo-order.md).
 */
export type PatchOrder = 'fuse-then-qol' | 'qol-then-fuse';

export interface CombinedSettings {
  fuse: FuseSettings;
  /** null = QoL patch not applied. */
  qol: QolSettings | null;
  order: PatchOrder;
  patches: FuseUserPatches;
  diamond: DiamondSettings | null;
  /** Cosmetic palette mod; undefined = 'vanilla'. Applied after Fuse (and before the QoL patch when Fuse goes first). */
  palette?: PaletteId;
}

export interface CombinedResult {
  rom: Bytes;
  filename: string;
  /** Plain-text spoiler log (Fuse console lines plus a header describing the settings). */
  spoiler: string;
  warnings: string[];
}
