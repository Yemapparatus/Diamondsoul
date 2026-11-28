// RETIRED as a switch on 2026-10-22 (registry `retired`: never on, its dp_opts bytes stay 0; Death's second-form
// challenge is deathPhase2Sickles). Kept so old links decode and the code stays available.
// Death phase 2: double (mod deathPhase2Double). EXPERIMENTAL test build for the user (2026-10-20 play-test
// feedback: "double Death on his second phase"). Research: docs/re/diamond/bosses.md 6.1. Module deathPhase2 (shared
// with deathPhase2Speed; mods/deathPhase2.ts). Our own code. Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
//   * the second Death: when the first Death plays his transformation (state 2, substate 2: animation 6), a second
//     Death (enemy 0x6B, uid 0x3E, var A 0) is spawned 96 px beside him at his height, on the side away from Soma
//     that stays on the screen, and starts the same transformation at once (its first-form body, made by its create,
//     is deleted before it ever runs), so both turn into the second form together and each makes his own scythe. Its
//     HP = a share (100 % by default) of the second-form HP in this ROM (the literal his create stores: 2444; Fuse's
//     stat randomizer changes only the enemy table's HP, which his create overwrites). Graphics and the room palette
//     entries are the first's: shared, nothing new is loaded (the room has no free palette);
//   * one orb and one soul: a Death's reward sphere is retired before its reward point while another Death still
//     fights or has his reward ahead (frame hook), so the orb, the soul, BossFlags bit 1 and the doors come with the
//     last death, either order. Each Death gives his EXP.
// Patch time (here): checks Death's code (mods/deathPhase2.ts readDeath), writes the double's bytes of the option
// block and the spoiler line. Nothing is rolled.

import type { DsModImpl } from '../api';
import { DP_OPT, DP_TUNING, readDeath } from './deathPhase2';

export interface DeathDoubleOptions {
  copyHpPercent: number;
  /** The second form's HP in this ROM. */
  secondFormHp: number;
}

/** The second Death's HP: its share of the second form's HP, at least 1. */
export const dpCopyHp = (hp: number, pct: number): number => Math.max(1, Math.floor((hp * Math.max(1, Math.min(100, Math.round(pct)))) / 100));

/** The double's bytes of dp_opts: [byte 0] and [bytes 2..0x0B] (byte 1 belongs to the speed mod). */
export function dpDoubleBytes(o: DeathDoubleOptions, t: typeof DP_TUNING = DP_TUNING): { head: Uint8Array; body: Uint8Array } {
  const body = new Uint8Array(DP_OPT.hp + 2 - DP_OPT.pct);
  const dv = new DataView(body.buffer);
  const at = (o2: number) => o2 - DP_OPT.pct;
  body[at(DP_OPT.pct)] = Math.max(1, Math.min(100, Math.round(o.copyHpPercent)));
  body[at(DP_OPT.margin)] = t.margin;
  dv.setUint16(at(DP_OPT.copyHp), dpCopyHp(o.secondFormHp, o.copyHpPercent), true);
  dv.setInt16(at(DP_OPT.dx), t.dx, true);
  body[at(DP_OPT.tries)] = t.tries;
  body[at(DP_OPT.retry)] = t.retryFrames;
  dv.setUint16(at(DP_OPT.hp), Math.min(0xffff, o.secondFormHp), true);
  return { head: new Uint8Array([1]), body };
}

export function dpDoubleSpoiler(o: DeathDoubleOptions): string {
  const pct = Math.round(o.copyHpPercent);
  return (
    `Death phase 2 double (experimental): when Death turns into his second form, a second Death transforms ${DP_TUNING.dx} px beside him (away from Soma) ` +
    `with ${pct}% of his second-form HP (${dpCopyHp(o.secondFormHp, pct)} of ${o.secondFormHp}); one orb and one soul, after both are dead; nothing is rolled`
  );
}

export const deathPhase2Double: DsModImpl = {
  id: 'deathPhase2Double',
  implemented: true,
  apply(api) {
    const d = readDeath(api.rom, 'deathPhase2Double', 'Death phase 2: double');
    const o: DeathDoubleOptions = {
      copyHpPercent: Math.max(1, Math.min(100, Math.round(Number(api.params.copyHpPercent ?? 100)))),
      secondFormHp: d.secondFormHp,
    };
    const b = dpDoubleBytes(o);
    api.writeAt('deathPhase2', 'dp_opts', DP_OPT.double, b.head);
    api.writeAt('deathPhase2', 'dp_opts', DP_OPT.pct, b.body);
    api.spoiler(dpDoubleSpoiler(o));
  },
};
