// CopperSoul QoL patcher, re-implemented (docs/QOL-ENGINE.md). Output is byte-identical to the original
// (coppersoulqol.surge.sh, bundle sha256 2a3abb45...3b7d); the pre-assembled templates come from vendor/qol.

import type { QolEngine, QolSettings } from '../types';
import { applyQol } from './apply';
import { loadQolVendor } from './vendor';

export interface QolEngineOptions {
  /** Called with each template key as it is written (tests use it to prove every template is reachable). */
  onTemplate?: (key: string) => void;
}

/** Throws "QoL templates not included in this build ..." in public builds without vendor/qol. */
export function createQolEngine(opts: QolEngineOptions = {}): QolEngine {
  const vendor = loadQolVendor();
  return {
    patch(rom: Uint8Array, settings: QolSettings, source?: Uint8Array): Uint8Array {
      return applyQol(rom, settings, vendor, opts.onTemplate, source);
    },
  };
}

export { QOL_BUNDLE_SHA256, QOL_SHANOA_SOURCE_MESSAGE, QOL_STUB_MESSAGE } from './vendor';
export {
  SOMA_STATS,
  SHANOA_STATS,
  clampQolStat,
  isVanillaStats,
  banLists,
  defaultQolEngineSettings,
  toOriginalQolState,
  equipmentBanBits,
  soulBanBits,
} from './settings';
export type { QolStatKey, QolBanLists, OriginalQolState } from './settings';
export { QOL_ENUMS, QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS } from './enums';
export type { QolEnumEntry, QolEnumKind } from './enums';
