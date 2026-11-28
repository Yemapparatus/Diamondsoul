// Kaizo Graham (fusecv). Not an item of the DiamondSoul list: fusecv's relink patch for Graham's fights
// (graham_kaizo20250930.tar, or the phase-2-only graham2_kaizo20250927.tar), published on the community Discord for
// Fuse's beta page ("Relink Obj/Tar", vanilla ROM only). docs/DIAMONDSOUL.md "Kaizo Graham".
//
// DiamondSoul runs on the finished ROM, so the patch is not relinked the way Fuse's page does it (that moves every
// vanilla byte and only works on a vanilla ROM). The relink adapter (src/engines/diamond/relinkAdapter) links the
// same objects, unchanged, at fixed addresses in this module's slot instead:
//   * enemy_graham2_rl.o        code replace 0x080D4860-0x080D48EC  the first form's fireball phase (state 0xE0, his
//                                                                    "phase 2"): a volley every 161 frames and a
//                                                                    faster one 40 frames after it
//   * enemy_graham2_kaizo_spawn code replace 0x080D52A8-0x080D5454  the spread spawner: 3-6 orbs (fast volley 3-4),
//                                                                    random spin and spread speeds
//   * enemy_graham2_orb_hook    hook 0x080D5454                       spinning fireballs: speed-up, fewer particles
//   * enemy_graham1_rl.o        hook 0x080D42A8                       phase 1, the first form: shorter delays (final)
//   * enemy_graham1_orb_hook    hook 0x080D50E0                       phase 1 fireballs: curve up or down (final)
// Each of the five entries gets an 8-byte stub (ldr r3,[pc,#0]; bx r3; .word target; r3 is free at these entries:
// fusecv's prototypes take the entity in r0, the spawner two more arguments in r1/r2). A hook keeps the vanilla
// function behind a thunk (the displaced 8 bytes, then a jump back), so the entities' update pointers keep their
// vanilla values (the speed module's Graham rules and the gym's test HP still recognise them). The engine checks the
// five entries' vanilla instructions (src-asm/diamond/kaizoGraham, layout.json sites) before the first stub.
//
// The file comes from the store of src/engines/diamond/relinkAdapter/patches.ts: bundled from
// vendor/diamond/kaizoGraham (the 0930 file; fusecv's permission is recorded, so public builds include it too), or
// loaded by the user in the card. Without it the mod refuses with a message that says how to load it.
//
// Final form +25 % (parameter finalSpeed, default '25'; the user's 2026-10-20 play test: "phase 1 and 2 are great,
// add 25% +speed for phase 3"). Phase 3 is Graham's final form. The shared speed module (mods/enemySpeed.ts, module
// enemySpeed, written by its owner's applyModule) gives Graham's class 5 of 20 (+25 %) with a final-form-only gate: his
// core 0x080D5DF5 must be in state 3 sub-state 1 (the sub-state FUN_080D31D0 sets when it creates the final form; 0 =
// the first form, its fireball phase and the transformation), and no part changes while it appears (state 0) or is
// beaten (0xE0 and above); his defeat (core 0xF0), the fight bit, events and forced input close it as for every boss.
// The speed roll never changes Graham (Graham always faster, once never combined with this mod, is retired since 2026-10-22).

import type { DsModImpl } from '../api';
import { DiamondError, hex32 } from '../errors';
import { KAIZO_FINAL_FORM_PERCENT, kaizoFinalSpeedOn } from './enemySpeed';
import { RelinkAdapterError, linkFixed, type RelinkSite } from '../relinkAdapter/link';
import { knownRelinkPatch, relinkPatchFile, relinkPatchObjects } from '../relinkAdapter/patches';
import type { StubKind } from '../relinkAdapter/thumb';

/** Patch version -> the published file it needs, and which of its objects are linked. */
export const KAIZO_VARIANTS: Readonly<Record<string, { file: string; phase2Only: boolean; text: string }>> = {
  final: { file: 'graham_kaizo20250930', phase2Only: false, text: 'final version (both phases)' },
  phase2: { file: 'graham2_kaizo20250927', phase2Only: false, text: 'phase 2 only (the 0927 release)' },
  finalPhase2: { file: 'graham_kaizo20250930', phase2Only: true, text: 'phase 2 only, the 0930 file without its two phase-1 objects (test)' },
};

/** The `shared` ids of the final version's phase-1 objects (left out by the finalPhase2 test variant). */
export const KAIZO_PHASE1_SHARES: readonly string[] = ['graham_1_fsm_hook', 'graham1_orb_speedup'];

/** The stub register at each declared site (layout.json sites of the kaizoGraham module): r3, see above. */
const SITE_STUB: StubKind = 'r3';

/** What each site is, for the spoiler. */
const SITE_TEXT: Readonly<Record<number, string>> = {
  0x080d42a8: "first form's update (phase 1)",
  0x080d4860: 'fireball phase state (phase 2)',
  0x080d50e0: 'phase 1 fireballs',
  0x080d52a8: 'phase 2 spread spawner',
  0x080d5454: 'spinning fireballs (phase 2)',
};

/** "needs ..." text of the missing-file refusal and of the card. */
export function kaizoMissingFileText(variant: string): string {
  const v = KAIZO_VARIANTS[variant] ?? KAIZO_VARIANTS.final!;
  const f = knownRelinkPatch(v.file)!;
  return `Kaizo Graham needs fusecv's ${f.fileName}, which this build does not include: load your copy in the DiamondSoul card.`;
}

export const kaizoGraham: DsModImpl = {
  id: 'kaizoGraham',
  implemented: true,
  apply(api) {
    const variant = String(api.params.variant ?? 'final');
    const v = KAIZO_VARIANTS[variant] ?? KAIZO_VARIANTS.final!;
    const stored = relinkPatchFile(v.file);
    if (!stored) throw new DiamondError('MOD_PRECHECK', kaizoMissingFileText(variant), 'kaizoGraham');
    let objects = relinkPatchObjects({ name: stored.name, bytes: stored.bytes });
    if (v.phase2Only) objects = objects.filter((o) => !(o.shared && KAIZO_PHASE1_SHARES.includes(o.shared.id)));
    const L = api.layout;
    const m = L.modules.kaizoGraham!;
    const sites: RelinkSite[] = m.sites.map((id) => {
      const s = L.sites[id]!;
      return { address: s.start, len: s.endExclusive - s.start, stub: SITE_STUB, what: id };
    });
    let res;
    try {
      res = linkFixed(objects, { region: m.rom[0]!, rom: api.input, sites });
    } catch (e) {
      if (e instanceof RelinkAdapterError) {
        throw new DiamondError('MOD_PRECHECK', `Kaizo Graham: ${stored.patch.fileName} cannot be linked at fixed addresses: ${e.message}`, 'kaizoGraham');
      }
      throw e;
    }
    // vanilla sites first (the engine checks their EXPECT bytes before the first write), then the slot
    for (const w of [...res.writes].sort((a, b) => (a.kind === 'stub' ? 0 : 1) - (b.kind === 'stub' ? 0 : 1) || a.addr - b.addr)) api.write(w.addr, w.bytes);

    const src = stored.source === 'bundled' ? 'bundled' : 'loaded in the card';
    api.spoiler(
      `Kaizo Graham (fusecv): ${stored.patch.fileName} (${src}, sha256 ${stored.patch.sha256.slice(0, 16)}…, the published file), ${v.text}: ` +
        `${res.objects.length} objects linked unchanged at ${hex32(m.rom[0]!.start)}-${hex32(res.end - 1)}`,
    );
    api.spoiler(
      `Kaizo Graham entries: ${res.redirects
        .map((r) => `${hex32(r.site)} ${SITE_TEXT[r.site] ?? ''} -> ${r.via} (${r.why === 'hook' ? 'hook; the vanilla function still runs after it' : 'replaced'})`)
        .join('; ')}`,
    );
    api.spoiler(
      kaizoFinalSpeedOn(api)
        ? `Kaizo Graham speed: his final form (phase 3) at +${KAIZO_FINAL_FORM_PERCENT}% (an extra update on 5 of every 20 frames for its body, head, hands and attack director; spinning fireballs unchanged); ` +
            'phase 1, phase 2 (the fireball phase), the transformation, his intro and his defeat at normal speed'
        : 'Kaizo Graham speed: off (test comparison: every phase at normal speed)',
    );
    if (res.log.length) for (const l of res.log) api.spoiler(`Kaizo Graham relink note: ${l}`);
  },
};
