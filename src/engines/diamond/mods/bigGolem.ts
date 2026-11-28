// Big Golem challenge (DiamondSoul list item 7: "Big Golem (with random swarm and windy/bouncy)").
// Design: docs/DIAMONDSOUL-DESIGN.md 3.7. Configuration only (see greatArmor.ts): the swarm module
// (mods/swarms.ts, "swarms/boss/bigGolem") and the room-effect module (mods/roomEffects.ts, "roomEffects/boss/bigGolem")
// write this boss from api.arena(). Big Golem (enemy 0x45, BossFlags bit 12) uses two room palettes and loads his parts
// at room entry without checking their graphics result (0x080A8482): the swarm director never loads anything before
// the fight runs and the boss is up, so the golem always gets his graphics first.

import type { DsModImpl } from '../api';
import { challengeApply } from './swarms';

export const bigGolem: DsModImpl = {
  id: 'bigGolem',
  implemented: true,
  apply(api) {
    challengeApply(api);
  },
};
