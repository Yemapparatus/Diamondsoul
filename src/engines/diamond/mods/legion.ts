// RETIRED as a switch on 2026-10-22 (registry `retired`: never on; Legion's challenge is legionCorpses). Kept so
// old links decode and the code stays available.
// Legion challenge (DiamondSoul list item 10: "Legion (with random swarm)").
// Design: docs/DIAMONDSOUL-DESIGN.md 3.7. Configuration only (see greatArmor.ts): the swarm module (mods/swarms.ts,
// "swarms/boss/legion") and, when an arena effect is chosen, the room-effect module write this boss from api.arena().
// Legion (enemy 0x6C, BossFlags bit 5) is built from many entities, so its defaults keep 14 room slots free and allow
// two swarm enemies at once; two room palettes are free.

import type { DsModImpl } from '../api';
import { challengeApply } from './swarms';

export const legion: DsModImpl = {
  id: 'legion',
  implemented: true,
  apply(api) {
    challengeApply(api);
  },
};
