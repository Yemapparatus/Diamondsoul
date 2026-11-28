// RETIRED as a switch on 2026-10-22 (registry `retired`: never on; Graham's speed-up is Kaizo Graham's final form).
// Kept so old links decode and the code stays available.
// Graham always faster (DiamondSoul list item 12). Design: docs/DIAMONDSOUL-DESIGN.md 3.9 (default +50 %, the user's
// decision; a switch of its own, with or without the speed roll, never with Kaizo Graham). It is data in the shared
// speed module (src-asm/diamond/enemySpeed/speed.asm): the module owner's applyModule (mods/enemySpeed.ts) writes
// Graham's forced class (class[0x6F] = percent / 5: an extra update on that many of every 20 frames) together with the
// Graham rules every speed build carries:
//   * his core 0x080D5DF5 (the enemy-table entity that directs the fight) gets the class; his first form 0x080D42A9 and
//     every other HP>0 entity in his room follow it (room-wide rule: also the final form's head 0x080D34FD and attack
//     director 0x080D3B8D), so do his final form's body 0x080D32F9 (companion, HP checked) and his hands 0x080D374D
//     (HP-less companion); his spinning fireballs 0x080D5455 never;
//   * nothing changes while his core is in its intro (state 1), at the killing hit (0xE0) or in the defeat sequence
//     (0xF0) - the core's state is re-read right after its own update, so no part runs a frame ahead into them - nor
//     while the fight bit is off, an event runs or input is forced (dialogue).
// The speed roll never changes Graham (2026-10-20), so it never competes with this class. Kaizo Graham switches this
// mod off (settings) and has its own final-form speed (mods/kaizoGraham.ts).
// Emulator (tools/emu/scripts/enemySpeed-smoke.mjs graham): his fight at the forced speed, then his defeat.
// This file only adds the spoiler line.

import type { DsModImpl } from '../api';
import { classLabel, grahamClass } from './enemySpeed';

export const grahamSpeed: DsModImpl = {
  id: 'grahamSpeed',
  implemented: true,
  apply(api) {
    const k = grahamClass(Number(api.params.percent ?? 50));
    api.spoiler(
      `Graham: always ${classLabel(k)} (an extra update on ${k & 0x1f} of every 20 frames for his fighting body, hands and attack patterns, both forms; spinning fireballs unchanged; ` +
        `intro dialogue and post-kill sequence at normal speed)`,
    );
  },
};
