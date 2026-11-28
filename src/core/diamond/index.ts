// DiamondSoul settings layer: registry (schema), settings helpers, link codec, presets, markers, compatibility.
// Light: no templates or engine code (src/engines/diamond loads lazily when a ROM is generated).

export { DS_BOSSES, DS_BOSS_IDS, DS_SWARM_KINDS, dsBoss } from './bosses';
export type { DsBossDef, DsStage, DsSwarmKind } from './bosses';
export {
  DS_MODS,
  DS_MOD_IDS,
  DS_GROUPS,
  DS_LIST_ITEMS,
  DS_TEST_STATUS_LABEL,
  dsMod,
  dsModByCode,
  dsModStatus,
  paramDefault,
  choiceLabel,
  formatIntParam,
  dsGymRoute,
  withCompanionModules,
} from './registry';
export type {
  DsModDef,
  DsParamDef,
  DsBoolParam,
  DsIntParam,
  DsChoiceParam,
  DsMultiParam,
  DsBossMapParam,
  DsChoice,
  DsCredit,
  DsGroup,
  DsTestStatus,
  DsModStatus,
  DsGymStop,
  DsExclusion,
} from './registry';
export {
  defaultDiamondSettings,
  defaultModSettings,
  normalizeDiamondSettings,
  normalizeParam,
  compactDiamondSettings,
  cloneDiamondSettings,
  diamondSettingsEqual,
  activeDiamondMods,
  diamondChangesRom,
  diamondIsTestBuild,
  modIsDefault,
  setDiamondEnabled,
  setDiamondModEnabled,
  setDiamondParam,
  setDiamondBossParam,
  setRestampMarkers,
  resetDiamondMod,
  arenaView,
  diamondModExcluder,
  diamondRelinkPatchIds,
} from './settings';
export type { NormalizedDiamondSettings, NormalizeOptions, ActiveOptions, DsArenaBoss, DsRoomEffect } from './settings';
export { DSO_VERSION, encodeDiamondLink, decodeDiamondLink, diamondLinkBytes, canonicalDiamondBytes, diamondSettingsHash, appliedDiamondBytes, diamondAppliedHash, enabledModIds } from './codec';
export type { DiamondLinkInput, DsHashedMod } from './codec';
export {
  DIAMOND_PRESETS,
  DIAMOND_RULESET_PRESET_ID,
  DIAMOND_DVD_PRESET_ID,
  diamondPreset,
  applyDiamondPreset,
  matchDiamondPreset,
  applyDiamondRuleset,
  isDiamondRuleset,
  applyCombinedDiamondLayer,
  isCombinedDiamondLayer,
} from './presets';
export type { DiamondPreset } from './presets';
export {
  JavaRandom,
  markerPairsFromHash,
  readMarkerPairs,
  markerTableBytes,
  markerHash,
  hasChecksumDisplay,
  paletteNeutral,
  restampMarkers,
  MARKER_TABLE,
  MARKER_TABLE_LEN,
} from './markers';
export type { MarkerPairs, ByteOverride, PaletteMergeRecord, RestampResult } from './markers';
export { analyzeDiamondCompatibility } from './compat';
export { diamondSummary, describeParam } from './summary';
