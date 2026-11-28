# verify

Both packages hold up. The Kaizo Graham option and its separate test preset are built as asked: 'Test: Kaizo Graham' never has +Speed, and 'Test: Graham +Speed' is the separate option for testing Graham at +Speed. Each preset sends a new game straight to Graham with the late loadout.

On the user's question, why Double Balore was not built: the design held it back as 'very hard / risky' until Double Headhunter was proven. The list item allowed 'windy/bouncy' instead, so that shipped. The emulator spike then showed the caution was right. A plain second Balore resets and then crashes the game when his first hand appears: the four room palettes are full, Balore never checks LoadPalette's -1, and the hand's fade writes into the player entity. Two at once only run with five workarounds and fill all 46 room slots. It is now built as an experimental 'second round' (the second Balore takes the first's place when he dies; one orb and one soul, after the second).

My independent byte-following check confirms the relink adapter matches the original relinker: object relocations, lists, thunks, and every vanilla BL and pointer site, on the SDK samples and Kaizo, against our port and the original Fuse page. Kaizo also ran correctly in the emulator with every other mod on. Double Balore passed new emulator runs (bouncy on its own, hpPercent 100, AreaExpert, all-mods IronSoul/AreaExpert).

Fixed, with regression tests:
- a hand-made link with both Kaizo and +Speed on gave a misleading 'test variants' warning in production builds (src/core/diamond/codec.ts);
- three template tests whose RAM-hole regex matched nothing;
- the static-footprint and alloc-matrix verifiers and DIAMONDSOUL-DESIGN.md section 5 did not know Kaizo Graham (now OK over 136 combinations);
- the Double Balore smoke harness never brought a high-HP second Balore into his second phase;
- a stale gym note in the card;
- two Kaizo emulator tests that ignored AOS_EMU_OUT.

Not fixed (a design decision): when the speed roll gives Balore +100%, the second Balore's second phase uses all 46 room slots. One Balore alone reaches 45 on the same ROM. Extra beams and flames then fail to spawn; nothing crashes.

Final state:
- tsc clean; templates up to date; ds-alloc-check OK.
- Full suite 995/995.
- Both builds succeed; build:public refuses.
- Scratch ROMs deleted; montages kept in scratchpad/verifier-2026-10-19.

Nobody has play-tested either mod yet.

Changed files:
- src/core/diamond/codec.ts
- src/app/components/DiamondCard.tsx
- tests/diamond-relinkAdapter-bytes.test.ts (new)
- tests/diamond-kaizoGraham.test.ts, diamond-relinkAdapter-sdk.test.ts, diamond-card-dom.test.ts, diamond-doubleHeadhunter.test.ts, diamond-chaosDesperation.test.ts, diamond-juliusTwin.test.ts
- tools/emu/scripts/doubleBalore-smoke.mjs
- tools/verify/diamond/static-footprint.mjs, common.ts, alloc-matrix.ts
- docs/DIAMONDSOUL.md, docs/DIAMONDSOUL-DESIGN.md, docs/re/diamond/double-balore.md
- src/core/diamond/test-status.json

## V-KAIZO-LINK-1 [medium] A link with both Kaizo Graham and Graham always faster on gave a wrong warning in production builds (fixed)
I hand-made a dso with record 12 (grahamSpeed on, 100%) and record 16 (kaizoGraham on). decodeDiamondLink with allowTest:false returned Kaizo Graham alone, but its only warning was 'The link sets DiamondSoul test variants; this build uses the normal values instead.' That is wrong: nothing in the link is a test variant. With allowTest:true there was no warning at all, and grahamSpeed stayed 'enabled: true' in the raw settings. It was still off in practice (normalization and activeDiamondMods). The existing test only used links built by encodeDiamondLink, which normalizes first, so it never produced such a link.

Fix: src/core/diamond/codec.ts: decodeDiamondLink now applies every registry excludedBy rule after reading dso and dsdbg. The excluded mod is switched off and keeps its parameters, with the warning 'The link switches on both Kaizo Graham (fusecv) and Graham always faster; they are never combined, so Graham always faster is off.' Regression test in tests/diamond-kaizoGraham.test.ts covers the hand-made link in dev and production builds (exact settings and warning). docs/DIAMONDSOUL.md is updated.

## V-TESTS-REGEX-1 [medium] Three template tests checked no RAM holes at all; the Double Balore agent found this but did not fix it (fixed)
tests/diamond-doubleHeadhunter.test.ts:152, tests/diamond-chaosDesperation.test.ts:145 and tests/diamond-juliusTwin.test.ts:138 used /\{u32\(dsram\+([0-9A-Fa-f]+)\)\}/. The templates write holes as '{u32(dsram+0x260)}', so the pattern matched 0 holes and the RAM-bounds loops never ran.

Fix: All three now use /dsram\+0x(...)/ and assert that at least one hole exists. All three pass, so every hole of these modules is inside its allowed RAM.

## V-VERIFY-KAIZO-1 [medium] The independent allocation verifiers and the design map did not know Kaizo Graham (fixed)
node tools/verify/diamond/static-footprint.mjs failed 6 times: the slot 0x087C8000-0x087CBFFF and the five 8-byte stubs at 0x080D42A8, 0x080D4860, 0x080D50E0, 0x080D52A8 and 0x080D5454 are 'not inside one design region'. DIAMONDSOUL-DESIGN.md sections 5.1 and 5.3 had no Kaizo entries. The alloc-matrix verifier (tools/verify/diamond/common.ts) was also broken for any combination with Kaizo on, its all-mods combinations included. It had no Kaizo regions, it never loaded the patch file (so generation threw MOD_PRECHECK), and appliedMods ignored the excludedBy rule.

Fix: Updated DIAMONDSOUL-DESIGN.md 5.1 (reserve split around the 0x4000 Kaizo slot) and 5.3 (the five stubs). Updated static-footprint.mjs (design regions), common.ts (REGIONS, appliedMods respects diamondModExcluder, allowedRegions, makeEnv loads vendor/diamond/kaizoGraham/*.tar and falls back to 'final' when the 0927 file is absent) and the alloc-matrix 'need' list. Results: static-footprint OK against 34,027 Fuse ranges and 1,016 QoL writes. alloc-matrix OK: 136 combinations, 474 ROMs, Kaizo regions written in 68 combinations, no byte of another stage overwritten.

## V-DB-SMOKE-1 [low] The Double Balore smoke check failed whenever the second Balore had more than about 2000 HP: a harness limit, not a mod bug (fixed)
New runs: CopperSoul2026+QoL 424242 bouncy with hpPercent 100 (second Balore 2840 HP), Fuse AreaExpert 4242 windy (Balore 7560 HP, second Balore 3780), and the all-mods AreaExpert and IronSoul ROMs. All failed only p1.round2ReachedPhase2. The bot took just 364-780 HP off the second Balore in 3600 frames, so he never reached 1999 HP and his second phase was never sampled. Every mod check passed: one orb and one soul, BossFlags bit 6, palette entries and VRAM reused, the arena effect back with the second Balore.

Fix: tools/emu/scripts/doubleBalore-smoke.mjs: fight() takes a phase2At option. A second Balore still above 1999 HP a third of the way in is set to 1900 HP, and the frame is reported as forcedPhase2At. After this fix the vanilla bouncy, CopperSoul bouncy p100, AreaExpert windy and all-mods IronSoul ROMs pass every check. Recorded in docs/DIAMONDSOUL.md, double-balore.md section 10 and test-status.json.

## V-DB-SLOTS-1 [low] With the speed roll's +100% on Balore, the second Balore's second phase fills all 46 room slots (not fixed: a design decision)
On the all-mods AreaExpert 4242 ROM the spoiler says '0x6D Balore +100%'. The second Balore in his second phase reached 46 of 46 room slots, so p1.resourcesUnderLimits failed. The control run (plan single) on the same ROM had one Balore alone in his second phase at 45 of 46, without Double Balore. No watchdog event and no crash; further beams and flames fail to spawn silently. This matches the Double Balore agent's Fuse Area finding.

Fix: Not fixed. The cause is the speed roll and Balore's own phase 2, and the second round adds one slot. Options for the user: keep Balore out of the + tiers, or cap the speed module's extra updates for bosses with many children. Documented.

## V-UI-GYMNOTE-1 [low] The card's gym note named only the two Graham presets as presets that set the gym (fixed)
src/app/components/DiamondCard.tsx said 'except the two Graham test presets, which set it to Graham'. 'Test: Double Balore' also has setsGym (presets.ts).

Fix: The text now reads '...except the boss test presets: the two Graham ones set it to Graham, Test: Double Balore to Balore'. Added an assertion to tests/diamond-card-dom.test.ts UI-7.

## V-EMUOUT-1 [low] The two new Kaizo emulator tests ignored AOS_EMU_OUT (fixed)
tests/diamond-kaizoGraham.test.ts and tests/diamond-relinkAdapter-sdk.test.ts always used os.tmpdir(). Every other emulator suite honours AOS_EMU_OUT, as the README documents, and falls back to the OS temp directory when mkdtemp fails on the long scratchpad path (MAX_PATH).

Fix: Both now use the same try-AOS_EMU_OUT-then-os.tmpdir() pattern. Re-ran with a long and a short AOS_EMU_OUT: 35/35 pass.

## Passed
- Independent relink-adapter re-check, new permanent tests/diamond-relinkAdapter-bytes.test.ts, 40 cases, all pass. It uses none of the link result's veneer, thunk or redirect lists. Every BL, pointer and list entry of our output is followed through the stub and veneer bytes. Every thunk is decoded instruction by instruction against the vanilla instructions its stub displaced: plain copies, pc-relative literals, inverted conditional branch plus long jump, BL through a veneer, jump back. More than 20,000 vanilla BL sites and more than 30,000 pointer sites from Fuse's lists mean the same as in the original's relaid image. Cases: each SDK tar alone, t1+t2, all five, Kaizo 0930, Kaizo with all five tars, Kaizo with t1+t2. Stubs preserve, r3 and r12 (16-byte stubs whose thunks relocate a bne and a BL). Run against our port and the original Fuse page (relink-oracle.js).
- Kaizo r3 stubs: fusecv's sources inside the tar declare one argument for every hook and three (r0-r2) for the spawner. The vanilla prologues at the three hooked sites do not read r3 before writing it, so r3 is free at all five sites.
- Existing Kaizo and adapter suites: diamond-relinkAdapter, -sdk, kaizoGraham, kaizoGraham-ui, 52/52 pass.
- Kaizo/+Speed exclusion checked in every path. Settings normalization, the card (disabled with the note), activeDiamondMods, presets, the engine (speedPlan sets Graham to class 0, his roll still drawn, a note in the spoiler) and the encoder are correct. Only the link decoder was wrong (V-KAIZO-LINK-1, fixed). Test presets: 'Test: Kaizo Graham' (Kaizo plus the gym at Graham, late loadout, no +Speed) and 'Test: Graham +Speed' (+Speed plus the same gym) never combine the two.
- Missing-file path: the engine and the pipeline refuse with MOD_PRECHECK / DIAMOND_PRECHECK and the exact 'Kaizo Graham needs fusecv's ...' message. The 0927 version asks for its own file. The public build bundles no .tar; the private build bundles graham_kaizo20250930.tar.
- Emulator, new: Kaizo Graham on top of every other mod (Graham +Speed switched off automatically, wild speed roll, Graham's arena bouncy), on the vanilla map and on CopperSoul2026+QoL 424242. Every check passed: phase-1 delays of 8, curving fireballs, 22 volleys of 3-6 with the fast 3-4 volley 40-41 frames later, second form reached, no emulator failure. Montages inspected.
- Emulator, new Double Balore combinations. Vanilla with the Balore challenge bouncy (never run before) passes every plan: p1, p2, fallback. Also run: CopperSoul2026+QoL bouncy with hpPercent 100, Fuse AreaExpert windy (also never run before), and the all-mods AreaExpert and IronSoul ROMs. Every mod check passed (one orb and one soul, round 1 never rewarded, palettes and VRAM reused, the arena effect back with the second Balore). After the harness fix all pass except the speed-roll slot finding. Swarms stay off for Balore by design (no swarm owner).
- DiamondSoul off gives a byte-identical ROM (diamond-pipeline, diamond-all and the golden suites in the full run).
- npx tsc --noEmit: clean (also after the last edits).
- node tools/build-diamond.mjs --check: templates up to date.
- ds-alloc-check.mjs --rom: OK, no conflicts. static-footprint.mjs: OK. alloc-matrix verifier: OK, 136 combinations.
- Complete suite with AOS_ROM: 48 files, 995/995 passed (it includes the new bytes test). The two test files whose temp-directory handling changed afterwards were re-run: 35/35.
- npx vite build and PUBLIC_BUILD=1 npx vite build succeed (no .tar in dist-public). npm run build:public refuses with exit 1 and lists diamond-fusecv-kaizo-graham among the components without permission.
- Scratch cleanup: every verifier ROM, savestate, single screenshot, extracted object and helper script deleted. Kept 11 PNG montages and the JSON/txt reports, 2.1 MB in total, in scratchpad/verifier-2026-10-19.
