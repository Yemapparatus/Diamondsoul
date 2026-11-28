# fix

## Summary
I fixed all four high and medium review findings. The low ones were fixed or documented, and the user's question is answered at the end.

**What changed**

- **Death phase 2 double: wrong tiles fixed.** The two Deaths share one VRAM slot for his graphics, which is split into pages, so one Death was sometimes drawn with the other's tiles. A page multiplexer now handles this, built the same way as Julius's. Both Death bodies and their dash afterimages draw through `dp_draw`. Once per frame it picks the page the slot holds, and a Death needing a different page skips that frame. When the two need different pages, they take turns frame by frame: a 30 Hz flicker in a few percent of frames. No layout or site change.
  - Measured with the new script `tools/emu/scripts/deathPhase2-gfx.mjs`, multiplexer off vs on: garbled body frames went from 88 to 0 (vanilla), 11 to 0 (CopperSoul), 7 to 0 (the exact preset ROM). Stale afterimages also went to 0. Gameplay was the same off and on.
  - `deathPhase2-smoke.mjs` passes 48/48 on the new build.
  - New emulator test in `tests/diamond-deathPhase2.test.ts`.
- **Double Balore (stacked): now in lockstep.** The copy was always one frame behind, and his hands made their own random punch choice.
  - At spawn, the copy's update runs again until it matches the original.
  - The copy's hands take the original's random choice.
  - The copy's fist slams make no dust. Two simultaneous slams made 32 dust particles at once, which was the cause of the lag. This needed one new site, `dbtDust` at `0x080B49BC`, routed through the existing ember trampoline. I added it to `layout.json` and `ds-alloc-check` and rebuilt every template; `--check` is clean.
  - Both Balores turn to phase 2 in the same frame: one at 1999 HP or less waits in phase 1 until the other gets there. This fixes the fists being drawn from the phase-2 page.
  - Measured on vanilla, 118/118 checks:

    | Phase 1, bot fighting, 3600 frames | Before | Now |
    |---|---|---|
    | Face loses lines | 25 % | 0 of 900 samples |
    | Fist loses lines | 8 % | 0 of 900 samples |
    | Lag frames | 307 | 18 |
    | Two hands of a side in step | – | 1800 / 1800 samples |

    The turn lock held for 600 frames, then both turned in the same frame. The mixed-phase plans still pass on the `noturnlock` control ROM (35/35).
  - CopperSoul 424242: 118/118 checks, phase-1 lag 43 (was 250).
  - From one savestate with identical input: lag 10 and 11, against 22 and 48 for the old build.
  - The vitest emulator case now covers the lockstep and the turn lock.
- **Shared all-mods suite (INT-1):** `diamond-all` now includes both Death phase 2 switches. Its hook list and expected hook mask were updated, and uid 0x3E is documented as shared between Double Headhunter and Death. The overlap check now looks at every pair of writes. It accepts only one overlap: a mod writing its option bytes into a module it uses whose name is not a mod id (here the two Death mods in `deathPhase2`). The retired arrow-glyph tag setting is gone.
- **Link version (INT-2):** bumped to `dv=3`. Old `dv=1` and `dv=2` links without DiamondSoul settings open with no warning; links with DiamondSoul settings warn that the ROM may differ.
- **Docs and layout text (INT-3, INT-4):** updated `DIAMONDSOUL.md`, `README.md` (two new Death rows), `EMULATOR-TESTS.md`, `SHARE-LINKS.md`, `DIAMONDSOUL-DESIGN.md`, `bosses.md` 6.1, and a new section 15 in `double-balore.md`. Also updated the `layout.json` descriptions and marked the glyph sites retired. Added dated notes to `test-status.json`.
- **Smaller fixes:**
  - The Balore build config `x2` now uses speed class 20 (+100 % in the new 20-frame speed module).
  - Two new control builds, `nolock` and `noturnlock`.
  - The Balore smoke has a new `turnLock` plan.

**Low findings, documented only**

- **Julius flicker:** documented plainly. Garbled frames are 0 (394 with the fix off on the ruleset ROM), but each Julius is hidden in about 21 % of the frames he is on screen.
- **Creaking Skull slowdown with swarm and wind:** written into the ruleset notes for the play-test; the swarm itself is unchanged.

**Checks**

- `tsc` passes, templates are up to date, `ds-alloc-check` reports no conflicts.
- Both `vite build` runs succeed, and `npm run build:public` refuses as intended.
- Full suite: 1078 tests passed in 51 files. Two QoL random-combination tests could not finish because Windows ran out of memory (C: is full, so the page file cannot grow). They are not in DiamondSoul code.

**Answer to the user's question:** the down arrow and "-Sp" meant the same thing (slower). The arrow was only a fallback when the name plus "-Sp" didn't fit the popup. Arrows are retired: every tag is now +Sp or -Sp, and the name is shortened to fit.

My scratch folder is cleaned to 5.1 MB (montages and JSON only; every ROM and savestate deleted).

## Emulator
Headless mGBA 0.10.5 (tools/emu, no window), 2026-10-20. Gym routes, god mode, bot fighting, boss HP set through RAM. Scratch folder: C:/Users/Admin/AppData/Local/Temp/claude/C--Users-Admin-AppData-Roaming-Claude-scratch-workspaces-7604a02f-d0ef-4d52-9a4f-b9f03f33a252-729c1ff6-7f1a-4b16-aab9-7d83dcc18051-scratch-2026-10-17-370241/1f619fe8-015e-4b51-b7f3-aed5848db49f/scratchpad/pt1-fix/

Montages (relative to that folder):
- **Death double**: final/tp-death-double/gfx/tp-death-double-fight-off-on-montage.png (off | on pairs of the same frames: left a Death with garbled tiles, right correct, the other Death taking his turn). Also final/tp-death-double/smoke/tp-death-double-montage.png.
- **Death +25%**: final/tp-death-speed/smoke/tp-death-speed-montage.png
- **Stacked Balore phase 1**: final/tp-balore-stacked-phase1-montage.png (one face, one set of fists per side). Also final/tp-balore-stacked-route-montage.png (the exact preset ROM from new game).
- **Stacked Balore phase 2**: final/tp-balore-stacked-phase2-montage.png
- **Julius pair after the fix**: final/rs-extra/julius/rs-424242-gym-fight-off-on-montage.png (on the DiamondSoul ruleset gym ROM)
- **Kaizo final form**: final/rs/out/kaizo-424242-montage.png
- **+Sp/-Sp popup**: final/rs-extra/names/es-wild-is-names-montage.png (the DiamondSoul ruleset production ROM, seed 424242)
- **Ruleset combo and gym**: final/rs/out/combo-424242-montage.png, final/rs/out/gym-424242-montage.png

JSON reports are kept next to the montages: final/final-presets-summary.json, final/final-balore-preset.json, final/rs-smoke.json, final/rs-extra/final-ruleset-extra.json, smoke/*.json, gfx/*.json. Every ROM and savestate is deleted; the folder is 5.1 MB.

## Tests
- npx tsc -p tsconfig.json --noEmit: exit 0
- node tools/build-diamond.mjs --check: templates up to date (every template rebuilt after the layout.json edit)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts (the new dbt.dust site included)
- Full suite with AOS_ROM, run as one pass (2 workers) plus serial reruns of the files whose worker died. All passed: diamond-framework 29, palette 42, diamond-doubleBaloreTogether 19 (incl. the new lockstep/turnLock emulator case plus attackEntry on noturnlock), diamond-kaizoGraham 16, relink 100, core 29, diamond-gym 12, diamond-doubleHeadhunter 15, diamond-relinkAdapter 12, diamond-roomEffects 15, diamond-ruleset 11, diamond-deathPhase2 19 (incl. the new multiplexer emulator case), diamond-chaosDesperation 15, relink-units 13, diamond-chaosDvd 15, ui 28, ui-fixes 14, diamond-all 13, diamond-relinkAdapter-bytes 40, fuse-relink-rebase 19, diamond-doubleBalore 9, diamond-templates 9, relink-uploads 8, palette-ui 8, pipeline 19, ui-relink-members 5, palette-share 12, diamond-pipeline 5, diamond-deathSickles 14, fuse-engine 14, core-originals 42, diamond-review 8, diamond-grahamSpeed 10, core-presets 10, diamond-relinkAdapter-sdk 20, diamond-card-dom 5, diamond-kaizoGraham-ui 5, diamond-ui 6, ui-engines 12, ui-dom 3, fuse-xml-lite 5, diamond-share 2, diamond-card-public 3; serial reruns: diamond-weaponPerKill 25, diamond-enemySpeed 30, diamond-swarms 21, diamond-juliusTwin 20, e2e 70, fuse 142. Total 1078 passed.
- Not completed (out of memory, unrelated QoL code): qol.test.ts '500 seeded random full combinations' (its other 26 pass; 3 of them only when run alone), qol-fuse.test.ts '50 random combinations per Fuse output' (its other 2 pass). Windows refused memory (heap 38 MB; C: is full, so the page file cannot grow).
- npx vite build: exit 0; PUBLIC_BUILD=1 npx vite build: exit 0; npm run build:public: exit 1, refuses (permissions not recorded), as required
- Emulator, Death preset 'Test: Death phase 2 double' (exact preset ROM): deathPhase2-smoke 48/48; deathPhase2-gfx: garbled body frames 7 to 0 and afterimages 40 to 0 (fight scenario); the 'copy' scenario compared only 209 frames before a lag frame present in one run only (a harness limit, now a 120-frame minimum)
- Emulator, vanilla and CopperSoul2026+QoL 424242 double builds: deathPhase2-gfx garbled body frames 88 to 0 and 11 (copy scenario 43) to 0, every check passed, lag equal
- Emulator, 'Test: Death phase 2 +25% speed' (exact preset ROM): deathPhase2-smoke 20/20
- Emulator, 'Test: Double Balore (stacked)': the exact preset ROM route (new game teleports to Balore's door, walk in) gave both Balores idle after 692 frames, then 1200 frames with each side's hands in step 300/300. The same preset with only the gym auto-teleport off: smoke 67/67, phase-1 face/fist lines lost 0/900, lag 18, turnLock held 20/20, both turned in frame 206, phase 2 28/28 beams
- Emulator, stacked Balore full default plans against the lone baseline: vanilla 118/118, CopperSoul2026+QoL 424242 118/118; noturnlock control mixed+attackEntry 35/35
- Emulator, DiamondSoul ruleset seed 424242 (ruleset-smoke all): boot, gym (12 targets), combo (5 bosses), julius, weapon, chaos and kaizo parts all pass; +Sp/-Sp popups on the production ROM: 24 tagged names, widest 104 px, 0 arrow glyphs; juliusTwin-gfx on the ruleset gym ROM: 394 garbled frames off, 0 on, all 11 checks passed

## Known gaps
- Nothing is human-tested. All results come from the emulator with god mode, bots and HP set through RAM.
- Two QoL random-combination tests (qol.test.ts '500 seeded random full combinations', qol-fuse.test.ts '50 random combinations per Fuse output') could not finish: the OS ran out of commit memory because C: is full (about 100-200 MB free). The QoL engine was not touched.
- Death double: when the two Deaths need different graphics pages they flicker at 30 Hz, in a few percent of frames. In those frames the multiplexer queues an extra 8 KiB page load, which can push a frame already at the CPU limit into lag. With the double alone lag is about the same (10/11, 13/12, 4/3 of 2400 frames). With double and +25% speed together (no preset) it is 196 against 168 of 2400, and the A/B gameplay-identity check fails in that combination because the two runs' lag frames differ early.
- Stacked Balore phase 2 is unchanged (the true double): lag about 4 % of frames above 999 HP and 18 % at 999 HP or less with both eye beams in step; the face loses lines in up to about 9 % of samples. The joint turn means both always start phase 2 with their beams in step, the worst case for lag.
- Stacked Balore: with copyHpPercent below 100, the copy now waits in phase 1 instead of starting phase 2. At 45 % or less of 4000 HP he falls in phase 1. Documented in the registry help and the docs.
- Stacked Balore lockstep depends on the frame hook. The gym's B (hooks off) switches off the catch-up corrections, the hand mirror and the joint turn; mixed phases are then possible again (already documented for B).
- The 'Test: Double Balore (stacked)' preset's own gym auto-teleport clashes with the smoke harness, which teleports by mailbox itself. So the full smoke ran on the preset with only autoTarget off; the exact preset ROM was checked separately along the user's route.
- Creaking Skull with swarm plus wind (RS-CS-SLOWDOWN) and the Julius flicker (JT-MUX-FLICKER) are documented, not changed in code.
- Old verifier scripts tools/verify/dbt2/* and tools/verify/doubleBaloreTogether/* (not run by vitest) still assume the old Balore defaults and speed class 8.
- The all-mods emulator matrix (diamond-all-smoke over 7 ROMs × 12 targets) was not rerun in full. Only the vitest two-fight emulator case and the static/pipeline checks ran with the new mods included; the docs still quote the 84/84 result of 2026-10-19 for the matrix.
- Not run anywhere: real hardware, QoL softcore death, soft reset or save/load during the Death or Balore fights.
