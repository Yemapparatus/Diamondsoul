// Curse damage (2026-10-25, the site owner's request): one of Soma's Curse hits on a Curse-weak enemy adds a set or
// rolled share (1-50 %) of the enemy's current HP instead of the game's quarter. Module curseDamage
// (src-asm/diamond/curseDamage/curse.asm; slot 0x087BC400, site 0x0806B93A + trampoline 0x08107550, no RAM, no frame
// hook). Research: docs/re/diamond/stats-and-weapons.md "Curse damage". Contract: docs/DIAMONDSOUL.md.
//
// Patch time (here): the percentage (the parameter, or rolled per seed from this mod's stream: always drawn, so a
// fixed percentage never shifts the stream), the option block cd_opts, the trampoline and the BL at the site, the
// spoiler line. At 25 % (the game's) none of them is written: the vanilla quarter stays in place. Run time
// (curse.asm): HP * percent / 100 with the BIOS divide; HP below 0 keeps the game's HP >> 2.

import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';

const MOD = 'curseDamage';
/** The game's share: `lsls r0,r0,#16; asrs r0,r0,#18` of the current HP, a quarter. */
export const CURSE_VANILLA_PERCENT = 25;
export const CURSE_MIN_PERCENT = 1;
export const CURSE_MAX_PERCENT = 50;
/** Option block cd_opts (curse.asm CDO_*). */
export const CURSE_OPT = Object.freeze({ percent: 0x00, size: 0x04 });

export function curseOptionBlock(percent: number): Uint8Array {
  const b = new Uint8Array(CURSE_OPT.size);
  b[CURSE_OPT.percent] = percent;
  return b;
}

/** What one Curse hit adds against an enemy with `hp` current HP (curse.asm cd_bonus; the game at 25). */
export function curseBonus(hp: number, percent: number): number {
  return hp < 0 ? hp >> 2 : Math.trunc((hp * percent) / 100);
}

export const curseDamage: DsModImpl = {
  id: MOD,
  implemented: true,
  apply(api) {
    // always drawn, so a fixed percentage never shifts the stream
    const rolled = CURSE_MIN_PERCENT + api.rng('percent').int(CURSE_MAX_PERCENT - CURSE_MIN_PERCENT + 1);
    const seeded = api.params.mode === 'seed';
    const percent = seeded ? rolled : Math.round(Number(api.params.percent ?? CURSE_VANILLA_PERCENT));
    if (!Number.isFinite(percent) || percent < CURSE_MIN_PERCENT || percent > CURSE_MAX_PERCENT) {
      throw new DiamondError('MOD_PRECHECK', `Curse damage: ${api.params.percent} % is outside ${CURSE_MIN_PERCENT}..${CURSE_MAX_PERCENT} %.`, MOD);
    }
    if (percent !== CURSE_VANILLA_PERCENT) {
      api.writeAt(MOD, 'cd_opts', 0, curseOptionBlock(percent));
      api.writeTemplate(MOD, 'cd_tramp');
      api.writeTemplate(MOD, 'cd_call');
    }
    api.spoiler(
      `Curse damage: a Curse hit on a Curse-weak enemy adds ${percent} % of its current HP (${seeded ? 'rolled per seed' : 'set'}; the game: ${CURSE_VANILLA_PERCENT} %)` +
        (percent === CURSE_VANILLA_PERCENT ? ', so the ROM keeps the game\'s quarter' : ''),
    );
  },
};
