// Lists the Fuse presets with the options relevant to the DiamondSoul byte/allocation matrix (helper, no ROM).
import { FUSE_PRESETS, normalizeFuseOptions, COMBINED_PRESETS } from '../../../src/core';
export async function main(): Promise<number> {
  const keys = ['area', 'boss', 'chaos', 'enemy', 'enemystat', 'weaponstat', 'palette', 'startweap', 'music', 'telestart'];
  for (const p of FUSE_PRESETS) {
    const o = normalizeFuseOptions((p as any).options ?? (p as any).values ?? {});
    console.log(String(p.name).padEnd(28), keys.map((k) => `${k}=${o[k]}`).join(' '));
  }
  console.log('combined:', COMBINED_PRESETS.map((p) => p.id).join(', '));
  return 0;
}
