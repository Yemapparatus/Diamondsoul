// Manticore challenge (DiamondSoul list items 4 and 5: arena effects and swarms; its own switch since 2026-10-22, when
// the generic Windy / bouncy arenas and Boss swarms were retired). Design: docs/DIAMONDSOUL-DESIGN.md 3.7.
// Configuration only, no code of its own: api.arena() lists Manticore with this mod as the owner of his swarm and arena
// effect, and the shared modules write them in their applyModule:
//   * swarm (parameters swarm, swarmMax, swarmReserve): src/engines/diamond/mods/swarms.ts (module swarms; "random
//     kind" rolled per seed from "swarms/boss/manticore"), spoiler line "Swarms: ...";
//   * arena effect (parameter roomEffect): src/engines/diamond/mods/roomEffects.ts (module roomEffects, vendor-gated;
//     "windy or bouncy" rolled per seed from "roomEffects/boss/manticore"), spoiler line "Room effects: ...".
// The streams are the ones Boss swarms and Windy / bouncy arenas used for him, so the same choices give the same option
// bytes as before (tests/diamond-roomEffects.test.ts pins them). Each part is needed only while its parameter is not
// off (registry optionalModules). Manticore (enemy 0x36, BossFlags bit 10): his room's enemies take every free palette
// after the fight, so the swarm's palette is released at the killing blow (swarms "clear on defeat", always on since
// its shared settings are fixed; docs/re/diamond/bosses.md 2.4).

import type { DsModImpl } from '../api';
import { challengeApply } from './swarms';

export const manticore: DsModImpl = {
  id: 'manticore',
  implemented: true,
  apply(api) {
    challengeApply(api);
  },
};
