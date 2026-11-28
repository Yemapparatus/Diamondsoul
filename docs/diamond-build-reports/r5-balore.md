# balore

## Summary
Package BALORE is done. Double Balore is now a stacked test build ("Double Balore (stacked)", registry id doubleBaloreTogether): the second Balore is spawned on the first one's spot (x 256 in 8:1), not mirrored, and both pairs of fists come from the game's own anchors 64/448. It has 100% HP by default. Phase 2 is still a true double, each Balore at the vanilla beam rate.

New ROM code:
- **Bob sync:** while both idle in phase 1, the copy's bob timer (+0x0D) and y (+0x44) are copied from the original, so the two faces are always at the same y.
- **Merge step in the OBJ pass:** in both phases, a sprite of his that is pixel-identical to an earlier one is disabled. That covers face sprites with equal attributes 0-2, and 64x64 affine fists/arms/flares with equal attributes apart from the matrix index plus equal matrix values. Fists that differ by a pixel, frame or angle are both drawn. Floor flames and beam segments are never merged.
- **Phase 1 cost:** phase 1 runs only the merge step (about 5 scanlines). A first version ran the whole pass there and doubled the lag, so it was cut back.

Retirement:
- New `retired` field on mods and parameters (registry, settings, codec, DiamondCard).
- doubleBalore (second round): never on, no card row, in no preset. Its code and link code 17 stay. An old link decodes with a warning.
- placement and mirror are hidden and always stacked/off. An old side-by-side link decodes to stacked with one warning and keeps its HP share. The retired placements are still reachable as scratch ROM configs mirrored/offset for comparisons.
- Presets "Test: Double Balore" and "Test: Double Balore (both at once)" are removed. Added "Test: Double Balore (stacked)" (gym to Balore, mid loadout, only this mod). test-all no longer has doubleBalore. allModsSettings now includes the stacked mod.

Emulator results (smoke, every plan, --long 3600) on vanilla, CopperSoul2026+QoL 424242, IronSoul+QoL 31337 and the all-mods ROM, each against its lone baseline: every check passed (132-137 per ROM).
- Both bodies on the spot at the same y; every hit reached both (same HP in all 60 samples).
- Phase 1 and phase 2 ran 3600+ frames each.
- Per-body eye beams and floor flames within 4% of one Balore alone; 0 failed spawns.
- Both kill orders, mixed and attackEntry: one orb, one soul, BossFlags bit 6.
- The merge took the copy's face in every sample, and no pixel-identical pair was left in OAM.
- Frame-locked A/B check (with vs without the merge), phase 1 and phase 2 in both HP bands, 3600 frames each: OAM matched the model exactly in every in-step frame, and all 276 compared screenshots were pixel-identical.

Scanline loss and lag vs the play-tested mirrored build (vanilla, bot fighting, 3600 frames):

| Build | Phase 1 face loses lines | Phase 1 fist/arm loses lines | Phase 1 lag (frames) | Phase 2 lag, 999 HP or less (in step) |
|---|---|---|---|---|
| Mirrored (play-tested) | 4.2% | 0% | 11 | 124 |
| Stacked (this build) | 25.3% | 8.4% | 307 | 754 |
| Stacked without the merge | 52.6% | 6.8% | 195 | 771 |

What is left in phase 1 is one side's four fists and four arms on the same lines (8 x 138 = 1104 of the 1210 cycles per line). Most of the extra lag comes from stacking itself, not from the pass: with Soma idle phase 1 lags 9 frames per 1800, attacking 50, and 47 with the pass off. The cause is inferred to be every hit landing on two Balores.

testStatus: doubleBaloreTogether is emulator-smoke (all emulator checks passed); doubleBalore's note is prefixed with RETIRED.

## Emulator
Headless mGBA 0.10.5 (tools/emu), gym mid loadout, god mode, the bot fighting, OAM read every 4 frames (900 samples per 3600 frames).

Stacked results:
- **Setup:** the copy appears 1 frame after the first body; both are at room x 256 with the same y; anchors 64/448 for both pairs; not mirrored; 3 of 4 palette entries; no -1 fallback.
- **hits plan:** from 3900 HP, both lost the same HP in all 60 samples. End HP: vanilla 3747, CopperSoul 3660, IronSoul 3835, all-mods 3577.
- **Phase 1 (3600 frames):** colours right. The merge took the copy's face in 100% of samples (7.2-7.6 sprites a frame). No pixel-identical pair was left, and the faces were at the same y in 900/900 samples.
- **Phase 2 and rate:** eye beams per body 27/27 above 999 HP and 43/43 at 999 or less, against 27 and 43 alone. Floor flames 455-466 and 707-725, against 459 and 730 alone. Both beams at once in 451-767 of 900 samples. 0 failed spawns. Room at most 30-31 of 46. No floor-flame line lost; eye-beam segments in at most 1% of samples.
- **Deaths:** origFirst, copyFirst, mixed and attackEntry each give exactly one orb and one soul, BossFlags bit 6, and Soma in control. Pause works. No watchdog event.

Lines lost (mGBA model) and lag, frames of 3600:

| ROM | Phase 1 face | Phase 1 fist/arm | Phase 1 lag | Phase 2 face (hi-step / hi-half / lo-step / lo-half) | Phase 2 lag (same runs) |
|---|---|---|---|---|---|
| Stacked vanilla | 25.3% | 8.4% | 307 | 3.0 / 0 / 8.8 / 0% | 137 / 107 / 754 / 617 |
| CopperSoul2026 + QoL 424242 | 23.6% | 5.6% | 250 | up to 8.0% | 161 / 107 / 803 / 622 |
| IronSoul + QoL 31337 | 14.7% | 1.7% | 126 | up to 9.1% | 156 / 91 / 745 / 695 |
| All mods at once | 33.0% | 5.9% | 506 | up to 5.8% | 576 / 1005 / 1518 / 1511 |
| Stacked without the merge | 52.6% | 6.8% | 195 | up to 20.8% | 144 / 91 / 771 / 717 |
| Old mirrored (play-tested) | 4.2% | 0% | 11 | up to 0.4% | 12 / 10 / 124 / 100 |
| Mirrored, new code | 4.2% | 0.1% | 18 | up to 0.4% | 14 / 23 / 220 / 188 |

The phase-1 merge step costs about 5 scanlines per frame. With scripted, lighter input, phase 2 lagged 12-33 frames per 1800 stacked against 8-24 mirrored.

Kept in the scratchpad: montage PNGs and smoke/A-B JSON. ROMs and savestates were deleted (scratch is about 5.5 MB).

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- node tools/build-diamond.mjs --check: templates up to date (doubleBaloreTogether code 5268 B of the 0x1800 slot)
- ds-alloc-check --rom <clean ROM>: OK, no conflicts
- AOS_ROM npx vitest run tests/diamond-doubleBaloreTogether.test.ts tests/diamond-doubleBalore.test.ts: 28/28 pass, including the emulator test (setup, p1, hits, p2, rate lo-step, origFirst, attackEntry)
- npx vitest run diamond-framework, diamond-ui, diamond-card-dom, diamond-share, diamond-templates, diamond-review, diamond-card-public, core-presets, ui: 93 pass, 7 skipped
- AOS_ROM vitest diamond-all, diamond-kaizoGraham, diamond-pipeline, diamond-roomEffects: golden/pipeline and both emulator fights pass. 10 failures, all because of another agent's deathPhase2Double/deathPhase2Speed: allModsSettings does not enable them, hook 13 is missing from the expected order list, and deathPhase2 uses the RAM spawn record 0x0203F2B8, which the RAM test does not allow. The Balore parts of these tests (stacked on, second round retired) are consistent
- npx vite build and PUBLIC_BUILD=1 npx vite build: ok; npm run build:public: refuses as required
- Emulator smoke (doubleBaloreTogether-smoke.mjs, every plan, --long 3600) on stacked vanilla, CopperSoul2026+QoL 424242, IronSoul+QoL 31337 and the all-mods ROM, each with its lone baseline: every check passes (vanilla 132/132)
- doubleBaloreTogether-dedupe.mjs frame-locked A/B (objr17 vs objr1), phase 1, phase 2 1200-1999 HP and phase 2 300-999 HP, 3600 frames each: OAM matched the model in 3581/3571/3445 frames and 276/276 screenshots were identical
- Comparison runs (p1 + rate): the old play-tested mirrored ROM, a mirrored scratch ROM on the new code, and stacked with the merge off (objr15)

## Known gaps
- Phase 1 of the stacked fight still loses scanlines often: the face in 15-33% of samples and a fist or arm in 2-8% (side by side was 4% / 0%). One side's four fists and four arms are 64x64 affine sprites on the same lines and move a frame apart, so they are rarely pixel-identical and can't be merged under the keep-both-fists rule.
- Exactly coincident fists ARE merged (same position, same frame, same matrix values), which reads the brief literally only in spirit. The picture is provably the same (confirmed by the A/B check), but say if you want fists excluded entirely.
- Lag is clearly higher than side by side (phase 1 126-506 vs 11; phase 2 at 999 HP or less in step 745-803 vs 124). Measured to come from stacking itself, not the pass; the cause is inferred to be each hit landing on two Balores. Not reduced: that would need new hooks in the damage/effects code.
- The old play-tested mirrored ROM's smoke results overwrote the first stacked vanilla JSON because both were named dbt-vanilla-std. The stacked vanilla run was repeated (deterministic: identical numbers). The attackEntry plan needed a longer wait for the stacked fists to come home before phase 2; fixed in the smoke script and re-run on all four ROMs, all pass.
- layout.json descriptions for doubleBaloreTogether and doubleBalore are not updated (they still say 'fights next to the first'). Editing layout.json changes every module's template hash and forces a full template rebuild while other agents are editing their modules, so it was skipped.
- tools/verify/dbt2/* and tools/verify/doubleBaloreTogether/* (earlier verifier scripts) still assume the old exclusion and the mirrored default; they are not run by vitest and were not updated.
- doubleBalore-roms.mjs and doubleBalore-smoke.mjs no longer produce a second-round ROM, because the settings keep the retired mod off. They are documented as retired.
- Shared tests diamond-all and diamond-kaizoGraham currently fail only because of the other agent's new deathPhase2Double/deathPhase2Speed mods (not in allModsSettings, hook 13 missing from the expected order list, RAM spawn record 0x0203F2B8 not allowed). Not my entries.
- Not run: real hardware (which of the two scanline models it follows is unsettled), QoL softcore death, soft reset or save/load during the fight, and a human play-test of whether the stacked fight is beatable. testStatus is emulator-smoke, not human-tested.
