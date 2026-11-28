// RETIRED as a switch on 2026-10-22 (registry `retired`: never on, its dp_opts bytes stay 0; Death's second-form
// challenge is deathPhase2Sickles). Kept so old links decode and the code stays available.
// Death phase 2: +25% speed (mod deathPhase2Speed). EXPERIMENTAL test build for the user (2026-10-20 play-test
// feedback: "increase his speed by 25% on the second phase"). Research: docs/re/diamond/bosses.md 6.1. Module
// deathPhase2 (shared with deathPhase2Double; mods/deathPhase2.ts). Our own code; the idea of running an update twice
// is Xanthus's Reprise hyper mode. Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
// The frame hook gives every Death body in a second-form fight state (3..6, HP > 0), its two scythe ends (their
// states 1..8) and its overlay one extra update on k of every 8 frames: +25 % = 2 of 8 (phases 0 and 4 of the frame
// counter) = exactly 10 updates per 8 frames; a second Death (Death phase 2: double) takes his on the phases between
// (2 / 6), so their extra work never falls on the same frame. Never his intro, his first form, the transformation
// (state 2) or his death (7), and only while every boss-context gate is open (fight running, no event, no forced
// input, Soma alive).
// This is its own mechanism, separate from the speed module (whose roll leaves Death out since the 2026-10-20
// decision; a build whose roll still includes them gets a warning): nothing in the speed module's table changes.
// Patch time (here): checks Death's code, writes the speed's bytes of the option block and the spoiler line.
// Nothing is rolled.

import type { DsModImpl } from '../api';
import { DP_OPT, dpPattern, dpSpread, readDeath } from './deathPhase2';

/** The speed's bytes of dp_opts: [byte 1] = frame mask, [bytes 0x0C, 0x0D] = percent and the second Death's phase
 *  offset (byte 0 / 2..0x0B belong to the double). */
export function dpSpeedBytes(percent: number): { pattern: number; percent: number; spread: number } {
  const p = Math.max(1, Math.min(100, Math.round(percent)));
  const pattern = dpPattern(p);
  return { pattern, percent: p, spread: dpSpread(pattern) };
}

const popcount = (v: number) => {
  let n = 0;
  for (let x = v >>> 0; x; x &= x - 1) n++;
  return n;
};

export function dpSpeedSpoiler(percent: number): string {
  const { pattern } = dpSpeedBytes(percent);
  const k = popcount(pattern);
  return (
    `Death phase 2 +${percent}% speed (experimental): his second form, his scythe and its overlay get an extra update on ${k} of every 8 frames ` +
    `(${8 + k} updates per 8 frames); his intro, first form, transformation and death run at normal speed; nothing is rolled`
  );
}

export const deathPhase2Speed: DsModImpl = {
  id: 'deathPhase2Speed',
  implemented: true,
  apply(api) {
    readDeath(api.rom, 'deathPhase2Speed', 'Death phase 2: +25% speed');
    const percent = Number(api.params.percent ?? '25') || 25;
    const b = dpSpeedBytes(percent);
    api.writeAt('deathPhase2', 'dp_opts', DP_OPT.pattern, [b.pattern]);
    api.writeAt('deathPhase2', 'dp_opts', DP_OPT.percent, [b.percent, b.spread]);
    api.spoiler(dpSpeedSpoiler(b.percent));
    // the speed roll (another module) no longer rolls bosses since 2026-10-20; a build whose roll still includes them
    // would add Death's rolled class on top of this +25 %
    const roll = api.applied.includes('enemySpeed') ? (api.settings.mods.enemySpeed?.params as Record<string, unknown> | undefined) : undefined;
    if (roll?.includeBosses === true) {
      api.warn("Death phase 2: +25% speed: the speed roll in this build also rolls bosses, so Death's rolled speed class adds to the +25 % in his second form.");
    }
  },
};
