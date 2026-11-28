// Legion: tough corpses, early lasers (2026-10-21, the user's design after the corpse-cap measurements: the cap stays
// at the game's four, the corpses get 500 HP, all three laser arms come out at the first shell break).
// Design: docs/DIAMONDSOUL-DESIGN.md 3.13, docs/re/diamond/bosses.md 4.2. Module: legionCorpses (three vanilla sites,
// no code, no RAM, no core). Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
// Corpse HP: the corpse's create function (0x0809F304) sets `movs r0,#200; strh r0,[r4,#0x34]`. The template lc_hp
// repacks the six instructions before it (the parent's attack byte copied to the corpse) into three and builds the
// HP as (hi << 8) + lo; we write the two immediates (low byte of `movs r0,#hi` at site + 6, of `adds r0,#lo` at site
// + 10). Early lasers: templates lc_arm2 / lc_arm3 turn `cmp r0,#15; bne` (arms 2 and 3 only when all four shell
// pieces are broken) into `cmp r0,#0; beq` (any piece broken, as arm 1). The engine checks every site against the
// EXPECT bytes of src-asm/diamond/legionCorpses before the first write.

import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';

const MOD = 'legionCorpses';
/** The game's corpse HP (the EXPECT's `movs r0,#200`). */
export const LEGION_CORPSE_VANILLA_HP = 200;
export const LEGION_CORPSE_DEFAULT_HP = 500;
/** strh into the s16 HP field: anything above this would read as negative (an instant kill). */
export const LEGION_CORPSE_MAX_HP = 0x7fff;

export const legionCorpses: DsModImpl = {
  id: MOD,
  implemented: true,
  apply(api) {
    const hp = Math.round(Number(api.params.corpseHp ?? LEGION_CORPSE_DEFAULT_HP));
    const early = api.params.earlyLasers !== false;
    if (!Number.isFinite(hp) || hp < 1 || hp > LEGION_CORPSE_MAX_HP) throw new DiamondError('MOD_PRECHECK',`Legion: corpse HP ${api.params.corpseHp} is outside 1..${LEGION_CORPSE_MAX_HP}.`, MOD);
    const site = api.layout.sites.legionCorpseHp;
    if (!site) throw new DiamondError('BAD_REFERENCE', 'Legion: layout.json has no legionCorpseHp site.', MOD);
    if (hp !== LEGION_CORPSE_VANILLA_HP) {
      api.writeTemplate(MOD, 'lc_hp');
      api.writeU8(site.start + 6, hp >> 8);
      api.writeU8(site.start + 10, hp & 0xff);
    }
    if (early) {
      api.writeTemplate(MOD, 'lc_arm2');
      api.writeTemplate(MOD, 'lc_arm3');
    }
    api.spoiler(
      `Legion: corpses with ${hp} HP (the game: ${LEGION_CORPSE_VANILLA_HP}; at most four at a time, unchanged); ` +
        (early ? 'all three laser arms come out when the first shell piece breaks' : "laser arms in the game's order (one at the first break, two when the shell is gone)"),
    );
  },
};
