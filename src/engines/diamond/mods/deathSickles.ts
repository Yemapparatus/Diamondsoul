// Hard-mode Death (DiamondSoul list item 9): Death's first form throws its homing sickles at the hard-mode rate or
// faster, without the game's hard mode (which would also change damage, drops and pickups).
// Design: docs/DIAMONDSOUL-DESIGN.md 3.1, docs/re/diamond/bosses.md 6. Module: deathSickles (two vanilla sites, no
// code, no RAM, no core). Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
// Death's state 1 (FUN_080BE608) counts +0x0D up once per frame and spawns a sickle whenever (counter & mask) == 0;
// the mask is `movs r0,#0x7F` at 0x080BE92E (normal) or `movs r0,#0x3F` at 0x080BE93C (hard mode). We rewrite only
// the imm8 field (the instruction's low byte; the opcode byte stays) of each:
//   hard     normal 0x3F, hard-mode site unchanged     one sickle per 64 frames (the vanilla hard-mode rate)
//   harder   normal 0x1F, hard-mode site 0x1F          one per 32 frames
//   hardest  normal 0x0F, hard-mode site 0x0F          one per 16 frames
// The hard-mode immediate is min(option, 0x3F), so a hard-mode file never gets easier. The engine checks both sites
// against the EXPECT instructions of src-asm/diamond/deathSickles before the first write (an IPS patch that changed
// them stops generation with the site named).

import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';

/** Period mask per level: a sickle when (frame counter & mask) == 0, i.e. one per mask + 1 frames. */
export const DEATH_SICKLE_MASKS = { hard: 0x3f, harder: 0x1f, hardest: 0x0f } as const;
export type DeathSickleLevel = keyof typeof DEATH_SICKLE_MASKS;
/** The vanilla masks (normal / hard mode), as the EXPECT entries assemble them. */
export const DEATH_VANILLA_MASKS = { normal: 0x7f, hard: 0x3f } as const;
const LEVEL_LABEL: Record<DeathSickleLevel, string> = { hard: 'Hard, the hard-mode rate', harder: 'Harder', hardest: 'Hardest' };

/** The two immediates for a level: [normal-difficulty site, hard-mode site]. */
export function deathSickleMasks(level: string): { normal: number; hard: number } {
  const mask = DEATH_SICKLE_MASKS[level as DeathSickleLevel] ?? DEATH_SICKLE_MASKS.hard;
  return { normal: mask, hard: Math.min(mask, DEATH_VANILLA_MASKS.hard) };
}

export const deathSickles: DsModImpl = {
  id: 'deathSickles',
  implemented: true,
  apply(api) {
    const level = (api.params.level as DeathSickleLevel) in DEATH_SICKLE_MASKS ? (api.params.level as DeathSickleLevel) : 'hard';
    const m = deathSickleMasks(level);
    const normalSite = api.layout.sites.deathMaskNormal;
    const hardSite = api.layout.sites.deathMaskHard;
    if (!normalSite || !hardSite) throw new DiamondError('BAD_REFERENCE', 'Hard-mode Death: layout.json has no deathMaskNormal / deathMaskHard site.', 'deathSickles');
    // `movs r0,#imm8` (Thumb 0x20 | rd, imm8): the immediate is the low byte of the halfword
    api.writeU8(normalSite.start, m.normal);
    if (m.hard !== DEATH_VANILLA_MASKS.hard) api.writeU8(hardSite.start, m.hard);
    api.spoiler(
      `Death: a homing sickle every ${m.normal + 1} frames in his first form (${LEVEL_LABEL[level]}; normal game ${DEATH_VANILLA_MASKS.normal + 1}); ` +
        `hard-mode files every ${m.hard + 1}${m.hard === DEATH_VANILLA_MASKS.hard ? ' (unchanged)' : ''}`,
    );
  },
};
