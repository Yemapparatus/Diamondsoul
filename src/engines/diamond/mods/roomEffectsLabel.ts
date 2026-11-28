// The arena effects' text label: "Windy" / "Bouncy" (or "Windy and bouncy" for the test setting "both") pops up in
// the game's item-name box when the room effect starts in a boss fight, once per entry into the boss room. The user's
// request after the play-test of 2026-10-20 ("Add text label for windy/bouncy"). Contract: docs/DIAMONDSOUL.md
// "4. Windy / bouncy arenas".
//
// Code: src-asm/diamond/roomEffectsLabel (frame hook 14, slot 0x087CF000, RAM 0x0203F7E0), our own work. It is NOT
// part of the vendor-gated room-effect module (Xanthus-derived templates in vendor/diamond): it only reads that
// module's RAM, and the engine writes it as a companion of the room-effect module (registry companionModules) while
// Windy / bouncy arenas' shared setting `label` is on. So it is in the ROM exactly when some applied mod's arena effect
// module is, and it follows that module out of a public build without it.
//
// This file is called from the roomEffects module's applyModule (src/engines/diamond/mods/roomEffects.ts): it writes
// the option block and points three French string-table entries (ids 0x785-0x787, which the USA build never selects)
// at the module's own strings, so DisplayPickup(id) shows them.

import type { DsModApi } from '../api';

export const LBL_MODULE = 'roomEffectsLabel';
/** label.asm LBO_* / LBF_*. */
export const LBL_OPT = { flags: 0x00, size: 0x04 } as const;
export const LBL_FLAG = { on: 0x01 } as const;
/** The module's RAM block (label.asm LBR_*), for the emulator scripts and tests. */
export const LBL_RAM = { base: 0x0203f7e0, list: 0x00, shown: 0x04, mode: 0x05, count: 0x06, id: 0x08, defer: 0x0a, frame: 0x0c, size: 0x10 } as const;
/** The roomEffects RAM fields label.asm reads (LBL_RM_*); tests compare them with RM_RAM. */
export const LBL_READS_RM = { mode: 0x01, active: 0x02, list: 0x08, lastFrame: 0x1c, magic: 0x20 } as const;
/** EN string table and the three French entries the label strings are reached through (layout.json site rmLabelStrs). */
export const LBL_STRING_TABLE = 0x08506b38;
export const LBL_STRING_IDS = { windy: 0x785, bouncy: 0x786, both: 0x787 } as const;
/** The texts (label.asm lbl_str_*), by the resolved mode byte (1 windy, 2 bouncy, 3 both). */
export const LBL_TEXT = { windy: 'Windy', bouncy: 'Bouncy', both: 'Windy and bouncy' } as const;
/** String id DisplayPickup gets for a resolved mode byte (1..3), as the frame hook computes it. */
export const labelStringId = (mode: number): number | null => ((mode & 3) === 0 ? null : LBL_STRING_IDS.windy - 1 + (mode & 3));

/** Windy / bouncy arenas' shared setting (default on). */
export const roomEffectsLabelOn = (params: Readonly<Record<string, unknown>>): boolean => params.label !== false;

/**
 * Writes the label module (only called while it is written, i.e. the setting is on): the string-table entries and
 * the option block. `api` is the roomEffects owner's (its modules include this companion).
 */
export function writeRoomEffectsLabel(api: DsModApi): void {
  api.writeTemplate(LBL_MODULE, 'lbl_strptrs');
  api.writeAt(LBL_MODULE, 'lbl_opts', LBL_OPT.flags, [LBL_FLAG.on]);
}

/** Spoiler words for the "Room effects:" line. */
export const roomEffectsLabelSpoiler = (on: boolean): string =>
  on ? `text "${LBL_TEXT.windy}" / "${LBL_TEXT.bouncy}" when the effect starts (once per entry)` : 'no text label';
