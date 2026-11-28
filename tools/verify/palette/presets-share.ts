// Skeptic (palette): presets keep the palette, matching ignores it; share-link encode/parse round trips. No ROM.
import { applyCombinedPreset, matchCombinedPreset, encodeShareUrl, parseShareUrl, COMBINED_PRESETS, analyzeCompatibility, describeCombinedPreset } from '../../../src/core';
const base = { ...applyCombinedPreset('CopperSoul2026'), palette: 'symphony' as const };
let bad = 0;
for (const p of COMBINED_PRESETS) {
  const s = applyCombinedPreset(p.id, base);
  const m = matchCombinedPreset(s, p.id);
  const rt = parseShareUrl(encodeShareUrl(s)) as any;
  const ok = s.palette === 'symphony' && m?.id === p.id && rt.settings?.palette === 'symphony' && JSON.stringify(rt.settings.fuse) === JSON.stringify(s.fuse) && (rt.warnings ?? []).length === 0;
  const compat = analyzeCompatibility(s).map((c) => c.id + ':' + c.severity);
  if (!ok) { bad++; console.log('MISMATCH', p.id, s.palette, m?.id, rt.settings?.palette, rt.warnings); }
  if (compat.some((c) => c.startsWith('palette'))) console.log(p.id, 'compat', compat.filter((c) => c.startsWith('palette')).join(','), '| label', describeCombinedPreset(s, p.id).label);
}
console.log('presets checked', COMBINED_PRESETS.length, 'bad', bad);
// Plain (vanilla) link has no pal key
console.log('vanilla url has pal?', /[?&]pal=/.test(encodeShareUrl(applyCombinedPreset('CopperSoul2026'))));
