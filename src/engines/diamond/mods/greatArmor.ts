// Great Armor challenge (DiamondSoul list item 6: "Great Armor (with random swarm and windy/bouncy)").
// Design: docs/DIAMONDSOUL-DESIGN.md 3.7. Configuration only, no code of its own: api.arena() lists Great Armor with
// this mod as the owner of its swarm and arena effect, and the shared modules write them in their applyModule:
//   * swarm (parameters swarm, swarmMax, swarmReserve): src/engines/diamond/mods/swarms.ts (module swarms; "random
//     kind" rolled per seed from "swarms/boss/greatArmor"), spoiler line "Swarms: ...";
//   * arena effect (parameter roomEffect): src/engines/diamond/mods/roomEffects.ts (module roomEffects, vendor-gated;
//     "windy or bouncy" rolled per seed from "roomEffects/boss/greatArmor"), spoiler line "Room effects: ...".
// Each part is needed only while its parameter is not off (registry optionalModules). Great Armor (enemy 0x3C,
// BossFlags bit 15) has three free room palettes for a swarm (docs/re/diamond/bosses.md 2.4); his create, shared with
// Final Guard / Shadow Knight, is never patched.

import type { DsModImpl } from '../api';
import { challengeApply } from './swarms';

export const greatArmor: DsModImpl = {
  id: 'greatArmor',
  implemented: true,
  apply(api) {
    challengeApply(api);
  },
};
