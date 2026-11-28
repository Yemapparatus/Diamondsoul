// RETIRED as a switch on 2026-10-22 (registry `retired`: never on; Balore's challenge is doubleBaloreTogether). Kept
// so old links decode and the code stays available.
// Balore challenge (DiamondSoul list item 11: "Double Balore (or windy/bouncy)").
// Design: docs/DIAMONDSOUL-DESIGN.md 3.12. Configuration only, no code of its own: api.arena() lists Balore with this
// mod as the owner of his arena effect, and the room-effect module writes it in its applyModule
// (src/engines/diamond/mods/roomEffects.ts, module roomEffects, vendor-gated; "windy or bouncy" rolled per seed from
// "roomEffects/boss/balore"; its single "Room effects:" spoiler line names Balore). Balore sets the fight bit when his
// room loads and then waits in a cutscene with input free until Soma comes close: the room-effect module lists that
// cutscene's update (0x080B6881, checked in the final ROM through the literal at 0x080B67C4) as an intro, so no wind
// blows and nothing bounces before his real fight (emulator: tools/emu/scripts/roomEffects-matrix.mjs).
// The "double" parameter (a second Balore) is locked off: research only until the Double Headhunter technique has been
// play-tested (design 3.12; the orb/soul gate is keyed on Headhunter's id and boss bit and would need rows for him).
// A public build without Xanthus's recorded permission leaves the arena effect out with a warning; this mod then
// writes nothing.

import type { DsModImpl } from '../api';

export const balore: DsModImpl = {
  id: 'balore',
  implemented: true,
  apply() {
    // configuration only: the roomEffects module owner writes Balore's row and the spoiler line
  },
};
