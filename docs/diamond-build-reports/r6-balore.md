# balore

## Summary
The phase-1 doubled Balore now gives each pair of fists its own attack seed. The two bodies stay exactly stacked and in step (same spot, same bob, one merged face), so the eye is the only hitbox they share. The original's fists still draw from the game's RNG. The copy's fists draw their one random choice (strike at once, or wind up a second time first) from a private xorshift32 stream. That stream is seeded per seed from the DiamondSoul stream "doubleBaloreTogether/fists", and the spoiler prints the seed. This choice decides which fist comes down, when, and where it lands (the slam aims at Soma's x at its own moment). So the two pairs now punch independently and only overlap by chance.

How it works in the ROM (src-asm/diamond/doubleBaloreTogether/double_balore_together.asm):
- New site `dbtHandRand` at 0x080B47DA. It replaces `bl 0x08000AB0` and goes through the existing ember trampoline, which tells it apart by return address. `dbt_rand` serves the copy's hands from the private stream and every other hand from the game's RNG, and counts draws per body.
- The hand mirror only runs in the lockstep control now.
- Catch-up, bob sync, merged face and "no dust from the copy's slams" are unchanged.
- The joint turn to phase 2 is extended: whichever Balore gets his fists home first waits for the other's (`dbt_ready`). If a Balore turns too early, the hook takes the turn back before his phase-2 code runs (`dbt_turn`).
- The OBJ pass now draws a fist or arm once only if it is pixel-identical AND that side's hands and arms are the same entities field for field, with the same hitbox and hurtbox (`dbt_fist_gate`). Two different threats are always both drawn.
- Allocation changes: slot 0x087BD000 grew 0x1800 → 0x2000 (code is 6808 B), new RAM block 0x0203F3E0 (0x20), option word +0x30 holds the fist seed, DBT_SYNC is now 0x0F.

I updated layout.json, rebuilt every template (`--check` is clean) and updated ds-alloc-check (no conflicts). The engine now rolls the seed, and I updated the option block, spoiler, registry text, test-status and the docs: DIAMONDSOUL.md, new section 16 in double-balore.md, DIAMONDSOUL-DESIGN.md, EMULATOR-TESTS.md and README. The smoke script has new fist measurements and checks plus a fists-apart montage. The ROM builder has new configs `lockfists`, `seed<N>` and a `ruleset` base.

Results (3600 phase-1 frames, bot fighting):

| ROM | Fists exactly together, left / right | Faces lose lines (mGBA) | Fist or arm loses lines | Lag (frames of 3600) |
|---|---|---|---|---|
| Vanilla | 24.4 / 2.2 % | 18 % | 0.6 % | 34 |
| CopperSoul2026+QoL 424242 | 2.2 / 12.8 % | 23 % | 2.9 % | 37 |
| Ruleset 424242 + this mod | 2.2 / 13.6 % | 15.8 % | 0.6 % | 76 |
| Before (lockstep control) | 100 / 100 % | 0 % | 0 % | 77 on the new code (the lockstep build itself measured 18) |

- Each hand slammed 9 times per body. A side's two slams were a median 12–54 frames apart; before, they landed in the same frame every time.
- The copy's choices matched the seed's model exactly in every run.
- Every fist sprite drawn once was pixel- and hitbox-identical to its twin: 0 violations.
- Both Balores turned to phase 2 in the same frame.
- Phase 2 is still a true double: per body within 4 % of a lone Balore, 0 failed spawns.
- Both kill orders gave one orb, one soul and BossFlags bit 6. Screenshots show no garbage.

The montage of the two pairs punching at different times is C:/Users/Admin/AppData/Local/Temp/claude/C--Users-Admin-AppData-Roaming-Claude-scratch-workspaces-7604a02f-d0ef-4d52-9a4f-b9f03f33a252-729c1ff6-7f1a-4b16-aab9-7d83dcc18051-scratch-2026-10-17-370241/1f619fe8-015e-4b51-b7f3-aed5848db49f/scratchpad/rt-balore/acc/fists-apart-all-montage.png. Per-ROM montages and JSON reports are in the same acc folder. All ROMs and savestates are deleted; the folder is 32 MB.

## Emulator
Headless mGBA 0.10.5 (tools/emu, no window), runs one at a time, gym mid loadout, god mode, bot fighting, HP forced through RAM. ROMs were built in my scratch folder: vanilla, CopperSoul2026+QoL 424242, and the DiamondSoul ruleset 424242 (combined preset "DiamondSoul" with the gym and this mod), each with a lone baseline. Controls: vanilla:lockfists (the copy's hands take the original's choices) and vanilla:seed<N> for four other fist seeds.

Phase 1, 3600 frames, OAM sampled every 4 frames:

| ROM | Fists exactly together, left / right / both sides | Slams per hand | Same-frame slams (of 9), left / right; median gap | Faces lose lines, mGBA (conservative) | Fist or arm loses lines | Lag |
|---|---|---|---|---|---|---|
| Vanilla | 24.4 / 2.2 / 2.2 % | 9 | 2 / 0; 26 / 18 frames | 18.0 % (24.1 %) | 0.6 % (7.9 %) | 34 |
| CopperSoul | 2.2 / 12.8 / 2.2 % | 9 | 0 / 1; 20 / 28 | 23.0 % (32.2 %) | 2.9 % (10.8 %) | 37 |
| Ruleset | 2.2 / 13.6 / 2.2 % | 9 | 0 / 1; 54 / 34 | 15.8 % (24.3 %) | 0.6 % (6.3 %) | 76 |
| Four other seeds (vanilla) | left 2.2–36 %, right 2.2 % | 9 | — | 14.8–20.9 % (20.3–27.9 %) | — | 31–49 |
| Lockstep control (before) | 100 / 100 / 100 % | 9 | 9 / 9; median 0 | 0 % (0 %) | 0 % (0 %) | 77 |

- The 2.2 % "both sides together" in every run is the first 80 frames after the savestate, before any fist has made its first choice.
- The copy made 18 choices per run, and his "strike at once" count matched the seed's model exactly every time. The original drew 18–19 times from the game's RNG.
- 0 unsafe merges in every run. Fist sprites drawn once: vanilla 391, CopperSoul 243, ruleset 246, control 3004.
- Hits plan: both Balores had the same HP in 60 of 60 samples. The faces were at the same y in every sample, and the copy's face was merged in 900 of 900.

Turn to phase 2: in all three ROMs, both entered phase 2 in the same frame (191/191, 191/191, 218/218), with 0 mixed frames. The pair whose fists got home first waited 18 frames. No turn had to be taken back.

Phase 2: per body, eye beams per 3600 frames were 26.6–27.9 above 999 HP and 42.0–43.7 at 999 or less, against 27 / 43 for a lone Balore. Floor flames were within 4 % of a lone Balore. 0 failed spawns, room at most 30 of 46.

| Phase 2 lag (hi-step / hi-half / lo-step / lo-half) | |
|---|---|
| Vanilla | 120 / 101 / 674 / 504 |
| CopperSoul | 126 / 85 / 715 / 523 |
| Ruleset | 462 / 692 / 1404 / 1371 (its lone baseline: 0–1) |

Both kill orders (origFirst, copyFirst) on all three ROMs: no orb or soul at the first death; one orb, one soul, BossFlags 0x9C40 (bit 6), fight bit off and Soma in control at the last. Pause works. Montages show no black or garbled sprites.

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- node tools/build-diamond.mjs --check: templates up to date (doubleBaloreTogether code 6808 B of the 0x2000 slot; 19 EXPECT sites)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts (new site dbt.handRand is free under every Fuse/QoL option; new RAM block and grown slot are inside the map)
- AOS_ROM npx vitest run tests/diamond-doubleBaloreTogether.test.ts --maxWorkers=1 --minWorkers=1: 19/19 passed, including the real-ROM cases and the emulator case with the new p1 checks (copyFistsOwnStream, originalFistsGameRng, bothPairsPunch, fistsNotLocked, fistMergesSafe) and attackEntry on the noturnlock control
- AOS_ROM vitest (2 workers): diamond-templates, diamond-framework, diamond-pipeline, diamond-doubleBalore, diamond-review, diamond-roomEffects, diamond-ruleset, diamond-deathSickles, diamond-enemySpeed, diamond-ui, diamond-card-dom, diamond-share, diamond-card-public, core-presets, pipeline: 15 files, 175/175 passed (golden and DiamondSoul-off byte-identity included)
- AOS_ROM vitest tests/diamond-all.test.ts (1 worker, emulator inside): 13/13 passed
- npx vite build: exit 0; PUBLIC_BUILD=1 npx vite build: exit 0; npm run build:public: exit 1 (refuses, as required)
- Emulator smoke (doubleBaloreTogether-smoke.mjs, every default plan, --long 3600, run one at a time): vanilla 122/122, CopperSoul2026+QoL 424242 122/122, DiamondSoul ruleset 424242 + this mod 122/122; lone baselines 14/14 each; lockstep control (lockfists) p1+turnLock 29/29; four other fist seeds (p1) 29/29 each; no watchdog event anywhere

## Known gaps
- Phase-1 scanline loss is back. With four independent fists, up to eight rotating 64-px sprites plus the face land on the same screen lines. The face loses some lines (mostly its lower edge) in 16–23 % of phase-1 samples in mGBA's model (20–32 % conservative), and a fist or arm in 0.6–2.9 % (6–11 % conservative). The lockstep had 0 %. Nothing purely visual can be dropped there, and fists are never dropped.
- Phase-1 lag rose: 34–76 frames of 3600, against 18 for the lockstep build. The lockstep control on the new code lags 77, which points to the new fist check costing CPU in every frame that has a pixel-identical fist pair. This is inferred from the two controls; I did not profile it.
- Overlap is by chance but not rare early in a fight. Each hand only makes a choice about every 400 frames, so a side whose two fists matched early can stay together for a while: one side reached 24 % on vanilla and 36 % with one other seed. The other side stays around 2 %.
- On the ruleset ROM, phase-2 lag is much higher (lo-step 1404 frames) than on vanilla (674); its lone baseline is 0–1. Phase 2 code is unchanged, so this is inferred to come from the ruleset's other per-frame mods (the speed-roll update wrapper among them). Not profiled.
- doubleBaloreTogether-dedupe.mjs (the manual frame-locked check of sprite merging) has a JS model that merges every pixel-identical fist. It does not know the new hitbox check, so it now only holds for the lockfists control. Not updated or run.
- With the scratch x2 config (Balore +100 %, two updates per frame), a Balore updated twice in the frame his fists come home would run his phase-2 start before the hook can take the turn back. Inferred, not run. The real speed roll never changes a boss.
- With the gym's B (hooks off), a Balore that is waiting with his fists home keeps waiting until the hook runs again. Documented as a test-build limit.
- Every template was rebuilt because layout.json changed; for the other modules only hash metadata changed. Golden and DiamondSoul-off identity tests pass. I rewrote test-status.json via JSON.stringify with 2-space indent; I could not diff it against the old file (no git), but it has no arrays and likely kept its formatting.
- Not run: real hardware (which scanline model it follows), a human play-test (whether four independent fists are fair), QoL softcore death, soft reset, save/load during the fight, IronSoul+QoL 31337 and the every-mod-at-once Balore ROMs with this build.
- The user's request to restart the server was not part of this step; no dev server was started or restarted here.
- The older verifier scripts under tools/verify/doubleBaloreTogether and tools/verify/dbt2 were not updated (pre-existing gap).
