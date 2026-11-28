// Test helper: a combined preset's settings without its palette mod. Since 2026-11-08 every IronSoul, CopperSoul and
// DiamondSoul preset sets Symphony of the Colors (Masked Dedede’s version) (CombinedPreset.palette); tests that
// generate without a palette provider, or compare with outputs recorded without the palette (the original tools
// composed, goldens), use this instead of applyCombinedPreset. Without a palette the settings are what those presets
// gave before (the palette key absent, i.e. Vanilla).

import { applyCombinedPreset } from '../../src/core/presets';
import type { CombinedSettings } from '../../src/engines/types';

export function plainPreset(id: string, base?: CombinedSettings): CombinedSettings {
  const { palette: _palette, ...settings } = applyCombinedPreset(id, base);
  return settings;
}
