# fix

## Summary
I reproduced all nine findings and fixed them. The Double Balore (second round) switch is unchanged, and DiamondSoul off still gives byte-identical output.

Reproduction on the old code (rebuilt from the original source; the ROM CRCs match the reviewer's, 5f345e43 and 3d617d50):
- F1 / DBT-THROTTLE-STARVE: with HP pinned, the original fired 27 eye beams and the copy 1 (normal throttle, 999 HP or less). Strict gave 0/24 and 0/28. At +100% speed normal gave 14/1. The 240-frame cap never fired.
- F2: verifier plan p1then2 (seed 72, Fuse Area with every mod). The dying body was moved to the attack entry 0x0D (repEntry 13), the guard fell back 201 times, and the survivor's attacks were drawn with entry 0x0A at row 0.
- F4: the gym's Up lowered both Balores (2800 and 4000 to 50).
- F5: gym B during the first death (verifier plan hooksKill) gave 2 orbs, 2 souls and orphaned fists.

Fixes in the ROM code (module is now 2468 B, inside its existing 0x1000 slot; RAM block grew from 0x24 to 0x30 bytes, still inside its 0x40):
- F1, new throttle (dbt_sched / dbt_decide / dbt_attacks):
  - When both beams are due, the one that has waited longer goes first. On a tie, the one whose beam did not come last goes first (a new RAM byte records who fired last).
  - The wait is counted from the frame the beam became due. Waiting for the other's turn no longer resets it.
  - The 240-frame cap overrides the room-slot and flame waits, but never starts a beam while the other's eye beam is sweeping.
  - Once a beam is let go, it stays let go until it has started, so the decision cannot flip, including under the speed roll's double updates.
  - Per-body beam counts and longest waits are kept in RAM for the tests.
  - When no beam is due, the throttle skips its room scan.
- F2: a dying body may only move to a hand entry: palette row 8-15, named by at least one hand, no drawn hand using it, and no drawn room or particle sprite showing that palette. The attack entry (row 16) and body entries never qualify.
- F3 (engine layout): two fists on the same side never share an anchor. Offset placement now gives 64/352/160/448.

Wording fixes:
- The help text, spoiler and docs no longer promise "never longer than 240 frames". They now give the real bound: 240 frames plus the rest of one sweep.
- copyHpPercent help corrected: 45% or less of 4000 starts the copy in phase 2; 50% is 2000 HP.
- The Balore challenge description and DIAMONDSOUL.md no longer say two Balores cannot fight at once.
- The UI description now names the known limit: a Balore killed while the other's fists are out stays lit through his explosion.

F4, F5 and F6 are documented with measured numbers (gym Up lowers both; gym B during the first death gives double rewards and orphaned fists; lag 1 frame by default, 36 with every mod at +100%; throttle off loses about a third of the flames).

Coverage additions:
- New ROM-builder configs: all (every mod, with this switch instead of the second round), x2 (Balore at +100% in a scratch ROM), r<N> (scratch slot reserve; r40 forces the cap).
- New smoke plan attackEntry: a deterministic F2 regression. The dying Balore's attacks are removed in the game at his kill. With the old code: moved to 0x0D and 82-108 fallbacks. Now: never moved, no fallbacks.
- p2 now counts eye beams per body and checks: both fire about equally often, only one beam at a time, each longest wait is within the cap plus one sweep, attack palettes are correct, and the cap fires with r40.
- p1 now checks that fists are not stacked; setup checks that same-side anchors differ.
- The old code fails the new checks (p2.bothFireFairly, attackEntry.neverTaken, attackEntry.survivorAttacksRight).
- The vitest emulator test now runs p2, origFirst and attackEntry and asserts the F1 and F2 checks.
- Verifier tools updated for the new RAM layout, code size and anchor rule. The bytes-matrix verifier passes with 0 failures.

Default throttle stays normal: with the fix it is fair at every HP and speed, and it keeps the most slots free (peak 39-40 of 46).

## Emulator
Headless mGBA 0.10.5 (tools/emu, no window). ROMs went to the scratchpad and were all deleted afterwards, together with every savestate, raw file and stub binary (0 left). Scratch output from this round is about 118 MB (scratchpad/fix). Kept: JSON reports and PNG montages. Combined evidence montage: scratchpad/fix/dbt-fix-evidence-montage.png. Per-ROM montages: scratchpad/fix/acc/shots/<rom>/<rom>/<rom>-montage.png (19 ROMs). Old-vs-new regression montages: scratchpad/fix/sm-old-std, sm-old-x2, sm-new-std, sm-new-x2, sm-new-off and sm-new-strict, each in <rom>/<rom>-montage.png. Stress montages: scratchpad/fix/st-final-area, st-final-allx2 and st-final-off (<rom>-stress-montage.png). Old-code F2 reproduction montage: scratchpad/fix/old-area/area-all-stress-montage.png. Matrix JSON: scratchpad/fix/acc/*.json. Fairness JSON: scratchpad/fix/final-fair/emu-single-report.json. Full-suite JSON: scratchpad/fix/vitest-full.json.

## Tests
- npx tsc -p tsconfig.json --noEmit: 0 errors (run again after the last edit)
- node tools/build-diamond.mjs --check: 'DiamondSoul templates are up to date' (only doubleBaloreTogether.json changed)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts (trampoline CRCs match, the reserve is all zero)
- Complete suite with AOS_ROM: 49 files, 1013/1013 passed, 0 failed, 0 skipped, 1258 s. Per file: core-originals 42/42, core-presets 10/10, core 29/29, diamond-all 13/13, diamond-card-dom 5/5, diamond-card-public 3/3, diamond-chaosDesperation 15/15, diamond-chaosDvd 15/15, diamond-deathSickles 14/14, diamond-doubleBalore 15/15, diamond-doubleBaloreTogether 18/18, diamond-doubleHeadhunter 15/15, diamond-enemySpeed 26/26, diamond-framework 29/29, diamond-grahamSpeed 10/10, diamond-gym 12/12, diamond-juliusTwin 15/15, diamond-kaizoGraham-ui 5/5, diamond-kaizoGraham 15/15, diamond-pipeline 5/5, diamond-relinkAdapter-bytes 40/40, diamond-relinkAdapter-sdk 20/20, diamond-relinkAdapter 12/12, diamond-review 8/8, diamond-roomEffects 15/15, diamond-share 2/2, diamond-swarms 21/21, diamond-templates 9/9, diamond-ui 6/6, diamond-weaponPerKill 25/25, e2e 70/70, fuse-engine 14/14, fuse-relink-rebase 19/19, fuse-xml-lite 5/5, fuse 142/142, palette-share 12/12, palette-ui 8/8, palette 42/42, pipeline 19/19, qol-fuse 3/3, qol 27/27, relink-units 13/13, relink-uploads 8/8, relink 100/100, ui-dom 3/3, ui-engines 12/12, ui-fixes 14/14, ui-relink-members 5/5, ui 28/28 (the mod's emulator test passed in 54.6 s)
- npx vite build: OK; PUBLIC_BUILD=1 npx vite build: OK; npm run build:public: refused with exit code 1 ('Public build blocked. Permission not recorded for: ...')
- Old vs new regression (smoke): the old code fails p2.bothFireFairly (x2: 14/1), attackEntry.neverTaken (moved to 0x0D) and attackEntry.survivorAttacksRight (21-24 bad attack samples, 82-108 fallbacks); the new code passes every check
- Acceptance matrix (smoke, --long 3600, all plans incl. attackEntry): 19 ROMs, 1098/1098 checks passed, every emulator run ended ok. ROMs: vanilla std/windy/bouncy/both/offset+nomirror/fast/x2; CS2026 424242 std and qolfirst; CS2026 777 qolfirst; Fuse AreaExpert 4242; vanilla all+x2; Fuse Area all 4242; p2-only t-light, t-strict, t-off, r40, x2+t-light, x2+t-strict. Phase-2 eye beams per body (normal): 13/14 to 16/15; one beam at a time; longest wait 105-182 frames; the cap fired with r40 (longest wait 307) and with x2+strict (240); peak room slots 39-40 (normal), 43 light, 46 off
- emu-single.mjs --plans single,fairness (final code): with no copy the guards are transparent (zero differences by game tick against the gym-only ROM); beams per body at HP 1200+ and at 999 or less: normal 14/14 and 14/14, light 23/24 and 23/24, strict 11/11 and 11/11, off 24/24 (46 slots, two beams at once)
- stress.mjs on final ROMs: Fuse Area all p1then2 (seed 72), mixed0D, killsP1, p2low, p2long; vanilla all+x2 p2low, p2long, killsP1, gap4, pauseFade; offset same, entryKill, p2low: 0 problems, p2low 20/21 and 21/20 per body, no fallbacks
- probe-lag (3000 frames, both in phase 2): std 1 lag frame, offset 1, t-off 2, x2 2, all+x2 36 (worst 11 per 60)
- Verifier bytes-matrix.ts (quick): FAIL (0) across 16 bases, 176 generator runs, 8 Fuse runs

## Known gaps
- Not human-tested. Open play-test questions: the copy's 70% share (often already phase 2 under Fuse's stat randomizer); the default throttle (normal is 14+14 beams in 3600 frames, about one lone Balore's rate; light 23+24; strict 11+11); whether the mirrored face reads well.
- Cosmetic limit kept and now shown in the UI description: a Balore killed while the other's fists are out cannot fade (no free hand entry). He stays lit through his explosion and vanishes at its end. The attack entry is never used for it any more.
- F5 (gym B, test builds only) is documented, not changed in code: with frame hooks off through the first death the fight gives 2 orbs and 2 souls, opens the doors early and leaves orphaned fists. A hooks-off-proof fix would need extra BL sites at Balore's reward calls.
- F4 is documented, not changed: the gym's Up lowers both Balores, because the gym lowers every entity with the boss's id. Changing that would change gym behaviour for other mods.
- At +100% speed a lone surviving Balore can still fill all 46 room slots and fire two of his own beams at once. That is the speed roll's own behaviour with a single Balore, not the throttle. With every mod at once at +100%: 36 lag frames in 3000 (at most 11 per second).
- The worst-case wait of a due beam is 240 frames plus the rest of one sweep (measured up to 307 frames, only with the impossible r40 reserve). Docs and help say this; the old 'never longer than 4 s / 240 frames' promise is removed.
- The second-round entry's own description (registry.ts:565, 'They cannot fight at the same time ...') was left as it was, because that entry must stay frozen. Only the Balore challenge text and DIAMONDSOUL.md were reworded.
- Still not run in the emulator: QoL softcore death, soft reset or save/load during the fight.
- The attackEntry regression removes the dying Balore's phase-2 attacks with the game's own DeleteEntity, called through the spike's EWRAM call stub, so the condition is deterministic. Naturally it happens with speed-roll timing. Verifier p1then2 (seed 72) no longer reaches that state on the new build because the run's timing changed; F2 is covered by attackEntry on every matrix ROM.
