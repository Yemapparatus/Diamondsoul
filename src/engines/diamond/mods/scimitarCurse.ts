// Curse of Scimitar (2026-10-28, the site owner's request): while Soma holds the Scimitar he is cursed, with the game's
// own curse (an Ectoplasm hit's: MP drains and does not regenerate), and the curse does not run out; replacing the
// Scimitar ends it. Module scimitarCurse (src-asm/diamond/scimitarCurse/scimitar.asm; slot 0x087BC500, RAM 0x0203F2E0,
// frame hook 11; no vanilla site). Research: docs/re/diamond/stats-and-weapons.md "F. The curse status".
// Contract: docs/DIAMONDSOUL.md.
//
// Patch time (here): nothing but the spoiler line; the engine writes the slot and the hook-table entry. Run time
// (scimitar.asm): the curse's own steps when the Scimitar is held and Soma is not cursed, top-ups that keep the timer
// from running out (multiples of 4, so the MP drain keeps its rhythm), and timer 1 when the Scimitar goes.

import type { DsModImpl } from '../api';

/** The Scimitar's weapon index (scimitar.asm CS_SCIMITAR). */
export const SCIMITAR_WEAPON = 0x13;
/** RAM block DS_RAM_SCIMITARCURSE (scimitar.asm CSR_*). */
export const SCIMITAR_RAM = Object.freeze({ epoch: 0x00, mine: 0x01, curses: 0x02, topups: 0x04, ends: 0x06, size: 0x10 });
/** Top-up rule (scimitar.asm CS_LOW, CS_TOPUP). */
export const SCIMITAR_LOW = 64;
export const SCIMITAR_TOPUP = 512;

export const scimitarCurse: DsModImpl = {
  id: 'scimitarCurse',
  implemented: true,
  apply(api) {
    api.spoiler(
      "Curse of Scimitar: while Soma holds the Scimitar he is cursed (the game's curse: MP drains and does not regenerate), and the curse does not run out; replacing the Scimitar ends it",
    );
  },
};
