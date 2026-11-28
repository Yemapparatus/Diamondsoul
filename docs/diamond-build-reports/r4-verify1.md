# verify 1

Phase 2 of Double Balore (both at once) is a true double. Each Balore fires his eye beams and floor flames at a lone vanilla Balore's rate (within ±2.2 % per game frame, both HP bands, beams in step or half a cycle apart). Two beams sweep at once and no mechanical spawn fails anywhere. I measured this with my own instrumentation at the eight Balore call sites, against a gym-only baseline with no Double Balore at all.

Flames in particle slots are mechanically identical to room-slot flames:
- they hit Soma for the same damage; with every flame forced into a particle slot, 25 hits all came from particle-slot flames;
- same armed time, same flags, never hidden while armed, never removed early.

Deaths in every order, overlapping deaths, mixed phases, pauses during fades, a soft reset and twelve 12,000+ frame random-input sessions ran with no crash and nothing left behind. Bases: vanilla, CopperSoul2026+QoL, +50 %, +100 %, and every mod at once at +100 %.

All the copies now default to 100 % HP, and those fights complete:
- Double Headhunter 700 / 1113 (vanilla / CopperSoul2026 424242)
- Double Balore second round 4000 / 2840
- Julius twin 6000 / 9999
- Double Balore (both at once) 4000 / 2840

Findings:
1. **Medium.** With both in phase 2 the GBA's per-scanline sprite budget overflows. mGBA emulates this limit, and the screenshots match the prediction. Nothing documents it.
   - At normal speed the faces and some eye-beam segments lose scanlines in about 20 % of samples at 999 HP or less (a lone Balore: 0.2 %). Floor flames are never affected.
   - With Balore at +100 % speed, floor flames lose scanlines in about 1.5-1.8 % of on-screen samples, and half their lines in 0.2-0.4 %. That touches the "visibility of threats" condition. The faces mostly vanish.
2. **Low.** The registry and DIAMONDSOUL.md say the smoke is thinned to "between half and all of one Balore's worth". Measured: about 40 % at 999 HP or less, and about 0-7 % when the speed roll makes Balore faster. Cosmetic only.
3. **Low.** tools/verify/diamond/build-roms.mjs's 'max' variant sets twinHp 3000 but leaves mode at the new default twinShare, so the 3000 is ignored.

Lag with +100 % speed (14 % of frames above 999 HP, 35 % with every mod) is larger than with one Balore, as the implementer already documented.

Not run: QoL softcore death, the gym's B through a death, sound, a human play-test.

Scripts are in tools/verify/dbt2/: lib.mjs, roms.mjs, mech.mjs, summary.mjs, oam-probe.mjs, dropout.mjs, linecost.mjs, fists.mjs, entry-pause.mjs, calib.mjs, hp-roms.mjs. Results are in the scratchpad under vmp/: summary.md, the per-run JSON and logs, and the montages in keep/. All scratch ROMs and savestates were deleted; 2.5 MB is left. No file under src, tests or docs was edited.

## DBT2-OBJ-LINE-DROPOUT [medium] Two Balores in phase 2 go over the GBA's per-scanline sprite budget. Faces and eye-beam segments lose scanlines at normal speed, and with Balore at +100 % speed floor flames (threats) partly vanish too. This is not documented anywhere.
Sprites are drawn in OAM (sprite memory) order: embers (z13), then Soma, then flames (z19), then beam segments (z20), then faces (z30). Faces lose lines first.

Method (tools/verify/dbt2/mech.mjs oamSample, lib.mjs oamScan, linecost.mjs):
- OAM decoded every 6 frames.
- GBATEK cycle model: 1210 cycles per line; a normal sprite costs its width, an affine one 10 + 2 x width.
- mGBA 0.10.5 emulates this limit (renderer field spriteCyclesRemaining in .tools/mgba/0.10.5/sdk/include/mgba/internal/gba/renderers/video-software.h).
- Screenshots of predicted frames match: scratchpad vmp/keep/dropout-montage.png and rate-montage.png. At +100 % the faces are mostly gone, only the eye is left.

Vanilla map, normal speed, both at 300-999 HP, beams in step:
- 129 of 600 OAM samples go over the budget; a lone Balore 1 of 600.
- Lines lost: faces 3011, beam segments 129, embers 4.
- Floor flames lose no line (0 of 4537 on-screen flame samples).
- linecost.mjs, cycles spent on over-budget lines: flames 427, flares 266 (purely visual), beam segments 249, faces 189.

Balore +100 % (scratch x2 ROM), same pinning:
- 511 of 600 samples over the budget; lone 211 of 600.
- Flame samples losing scanlines: 137 of 9038 in step, 69 of 8838 half a cycle apart. 20 and 3 of them lost half their lines or more.
- Every mod at once with +100 %: 165 of 9807 and 174 of 9960, of which 21 and 38 lost half or more.
- Lone +100 %: 0 of 5754. +50 % (allplus): 2 of 7519.
- No flame was ever fully invisible.
- linecost at x2: flames fill the lines (862 cycles on average). Line losses: beam segments 20037, faces 13357, flames 5435, embers 4896 (1500 frames).

The implementer's montage review ('no black or garbled sprites') does not cover this.

Fix: 1. Document it in DIAMONDSOUL.md and the registry's 'Known cosmetic limits'.
2. At normal speed, cut the OBJ load on the face rows while both are in phase 2. For example, skip one of each body's two flares (purely visual, no hitbox) at the two flare sites dbt_slot already owns; each flare saves 138 cycles per line. Or skip the copy's flares.
3. Give embers a per-line budget, not only a count.
4. With the speed roll at +75/100 % the flames alone exceed the budget. Either accept and document the occasional partly hidden floor flame (hardware sprite flicker) or skip OAM for flames far off-screen.
5. Add an OBJ-budget check to doubleBaloreTogether-smoke (lib.oamScan logic): 0 flame lines lost at normal speed, a bound at x2.

## DBT2-EMBER-TEXT [low] The user-facing text about smoke thinning overstates what is left: about 40 % of one Balore's smoke at 999 HP or less, and almost none when the speed roll makes Balore faster.
registry.ts:612 (and the DIAMONDSOUL.md section) says the smoke puffs are 'thinned to between half and all of one Balore's worth'.

Embers counted at the flame's two Particle_Create sites by my call-site wrapper, both bodies together, against a gym-only lone Balore, per 3600 frames:

| Run | Made / tried, both | Lone Balore | Share of one Balore |
|---|---|---|---|
| hi, in step | 1471 / 3642 | 1822 | 81 % |
| hi, half a cycle apart | 1877 / 3592 | 1822 | 103 % |
| lo, in step | 1173 / 5656 | 2859 | 41 % |
| lo, half a cycle apart | 1099 / 5636 | 2859 | 38 % |
| +100 % hi | 268 / 6228 | 3620 | 7 % |
| +100 % lo | 2 / 5916 | 3146 | about 0 % |
| every mod +100 % lo | 2 / 5724 | - | about 0 % |
| +50 % lo | 4 / 5912 | 4041 | about 0 % |

Cosmetic only: the embers are generic particles 0x08045C9D with no hitbox and no collision call.

Fix: Reword registry.ts:612 and DIAMONDSOUL.md, for example: 'thinned to about 40-100 % of one Balore's worth at normal speed, and to almost none when the speed roll makes Balore faster'. Or tune DBTO_EMBERBUDGET so the stated floor holds.

## DBT2-VERIFY-MAX-TWIN [low] tools/verify/diamond/build-roms.mjs 'max' variant no longer builds a fixed 3000 HP Julius twin
tools/verify/diamond/build-roms.mjs:68 sets P('juliusTwin','threshold',3000) and P('juliusTwin','twinHp',3000) without setting mode. The new default mode is twinShare (registry.ts juliusTwin 'mode' default 'twinShare'), and twinShare ignores twinHp. The variant therefore builds a 100 % share twin instead of the fixed 3000 HP its name implies. Confirmed by reading the file; this is the gap the HP agent reported. It affects verifier tooling only, not the product.

Fix: Add P('juliusTwin','mode','twin') to the 'max' variant, or set twinHpPercent there instead.

