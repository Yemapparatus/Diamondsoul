// Core: settings schemas, presets, share links, ROM identity, the combined pipeline and compatibility warnings.
// The exports required by docs/ARCHITECTURE.md come first; the rest are helpers for the UI and tests.

// ---- Fuse schema ----
export {
  FUSE_OPTIONS,
  FUSE_VIEWS,
  FUSE_PRESETS,
  FUSE_VERSION,
  FUSE_OPTION_KEYS,
  fuseOption,
  fusePreset,
  defaultFuseOptions,
  normalizeFuseOptions,
  parseFuseOptionValue,
  fuseOptionsInView,
} from './fuse/schema';
export type { FuseOptionDef, FuseOptionValue, FuseOptionView, FusePreset, FuseView, FuseViewName } from './fuse/schema';
export { encodeFuseQuery, encodeFuseShareUrl, parseFuseQuery, toIntOption, isFuseSeed } from './fuse/share';
export type { ParsedFuseQuery } from './fuse/share';

// ---- QoL schema ----
export { QOL_OPTIONS, QOL_SECTIONS, QOL_PROGRESSION_SOULS, qolOption } from './qol/schema';
export type { QolOptionDef, QolSection, QolSectionId, QolControlKind, QolUrlParam } from './qol/schema';
export { QOL_PRESETS, qolPreset, applyQolPreset } from './qol/presets';
export type { QolPreset, QolPresetId } from './qol/presets';
export {
  defaultQolSettings,
  cloneQolSettings,
  normalizeQolSettings,
  qolSettingsEqual,
  clampQolStat,
  setQolCharacter,
  resetQolStats,
  isSomaStats,
  SOMA_STATS,
  SHANOA_STATS,
  QOL_STAT_LIMITS,
  QOL_STAT_KEYS,
  QOL_FLAG_ORDER,
} from './qol/settings';
export type { QolStatKey, QolFlagKey } from './qol/settings';
export { QOL_ENUMS } from '../engines/qol/enums';
export type { QolEnumEntry, QolEnumKind } from '../engines/qol/enums';
export { encodeQolQuery, parseQolQuery } from './qol/share';
export type { ParsedQolQuery } from './qol/share';
export { encodeQolBytes, decodeQolBytes } from './qol/codec';

// ---- combined presets ----
export {
  COMBINED_PRESETS,
  DEFAULT_PRESET_ID,
  QOL_LINK_BASE_PRESET_ID,
  DEFAULT_PATCH_ORDER,
  combinedPreset,
  applyCombinedPreset,
  defaultCombinedSettings,
  matchCombinedPreset,
  matchingCombinedPresets,
  describeCombinedPreset,
  presetOfDiamondLayer,
  setsDiamondLayer,
} from './presets';
export type { CombinedPreset, PresetDescription } from './presets';

// ---- share links ----
export { encodeShareUrl, encodeShareQuery, parseShareUrl, shareSearchOf, FUSE_QUERY_KEYS, QOL_QUERY_KEYS, DS_QUERY_KEYS } from './share';
export type { ParsedShareLink, ShareLinkKind, ParseShareOptions } from './share';

// ---- DiamondSoul (schema, settings, link codec, presets, markers; the engine is src/engines/diamond) ----
export * from './diamond/index';

// ---- ROM identity ----
export { crc32, fuseChecksum, identifyRom, hex32, crc32Hex, CLEAN_USA_CRC32, CLEAN_USA_FUSE_CHECKSUM, FUSE_ROM_SIZE } from './rom';
export type { RomIdentity } from './rom';

// ---- pipeline and compatibility ----
export { generateCombined, expectedOutputName, CombinedPipelineError } from './pipeline';
export type { CombinedEngines, GenerateCombinedOptions, CombinedErrorCode } from './pipeline';
export { analyzeCompatibility } from './compat';
export type { CompatWarning, CompatFix, CompatSeverity } from './compat';

// ---- palette mods (registry only; the BPS applier and provider live in src/engines/palette) ----
export { PALETTES, paletteMod, paletteCredit, paletteByline, paletteArtists } from '../engines/palette/registry';
export type { PaletteMod } from '../engines/palette/registry';

export { APP_NAME, DS_LINK_COMPATIBLE, DS_LINK_VERSION, QOL_ORIGINAL } from './version';
