// Death phase 2: sickles (mod deathPhase2Sickles). EXPERIMENTAL test build for the user (2026-10-22: "keeping the mini
// scythe spawns active during phase 2"). Research: docs/re/diamond/bosses.md 6.2. Module deathPhase2 (shared with
// deathPhase2Double and deathPhase2Speed; mods/deathPhase2.ts). Our own code. Contract: docs/DIAMONDSOUL.md
// "Mod-author contract".
//
// The frame hook makes his first form's homing sickles in his second form too: one per Death in his second form every
// 128 / 64 / 32 frames, made as his first form makes them. Two fixes make them work there: the break bit of his +0x14
// (set when his first-form body dies; a sickle breaks while it is set) is cleared in his second form and set again
// when he dies, and the sickles draw from a 2 KiB copy of their tiles in an OBJ slot of their own (his graphics are
// paged; the sickle's frames are on a page his second form never holds). His first form and its sickles are the game's.
// Patch time (here): checks Death's code and the sickle's graphics, writes the sickle tiles' graphics entry (from this
// ROM's page 1) and the rate byte of the option block, and the spoiler line. Nothing is rolled.

import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';
import { DP_OPT, DP_SICKLE, dpSickleGfx, readDeath } from './deathPhase2';

const MOD = 'deathPhase2Sickles';
const TITLE = 'Death phase 2: sickles';
/** Frames per sickle -> the option byte (period - 1; the hook spawns when (counter & byte) == 0). */
export const DP_SICKLE_RATES = { '128': 0x7f, '64': 0x3f, '32': 0x1f } as const;
export type DpSickleRate = keyof typeof DP_SICKLE_RATES;
/** The game's own rates for his first form (DIAMONDSOUL.md "Death phase 2: sickles"). */
const RATE_NOTE: Readonly<Record<DpSickleRate, string>> = { '128': 'the normal-mode rate', '64': 'the hard-mode rate', '32': 'twice the hard-mode rate' };

export function dpSicklesSpoiler(rate: DpSickleRate): string {
  return (
    `Death phase 2: sickles (experimental): in his second form one homing sickle every ${rate} frames (${RATE_NOTE[rate]}), the sickles of his first form; ` +
    'they break when he dies; drawn from their own copy of their tiles (one OBJ slot); his first form unchanged; nothing is rolled'
  );
}

export const deathPhase2Sickles: DsModImpl = {
  id: MOD,
  implemented: true,
  apply(api) {
    readDeath(api.rom, MOD, TITLE);
    const gfx = dpSickleGfx(api.rom, MOD, TITLE);
    const rate = (String(api.params.rate ?? '64') in DP_SICKLE_RATES ? String(api.params.rate ?? '64') : '64') as DpSickleRate;
    const slot = api.layout.modules.deathPhase2?.rom[0];
    if (!slot || slot.start + DP_SICKLE.entryOffset + gfx.length > slot.endExclusive) {
      throw new DiamondError('BAD_REFERENCE', `${TITLE}: layout.json gives the deathPhase2 module no room for the sickle tiles at +0x1000.`, MOD);
    }
    api.write(slot.start + DP_SICKLE.entryOffset, gfx);
    api.writeAt('deathPhase2', 'dp_opts', DP_OPT.skMask, [DP_SICKLE_RATES[rate]]);
    api.spoiler(dpSicklesSpoiler(rate));
  },
};
