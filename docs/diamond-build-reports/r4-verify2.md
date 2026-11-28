# verify 2

Integration is sound: I found no correctness or integration defect. All findings are low severity and concern docs, comments or test tools.

**Checks run**
- templates --check is up to date, ds-alloc-check reports no conflicts, tsc passes, and the full vitest suite passes (1016 of 1016, including the golden and emulator tests).
- DS-off identity: 480 off-equivalent ROMs all equal the golden SHA-1.
- The production and public vite builds succeed, and npm run build:public refuses as it should.
- With both-at-once off, none of its 22 ranges is written.
- The exclusion between the two Double Balore switches holds in every settings path, the engine, the pipeline and the card.
- Old links with 70 / 50 / fixed 500 / throttle normal decode as intended in dev and production (production reads the throttle as off, with a warning).
- The new defaults put 100 % HP into the option blocks and spoilers, using the HP after Fuse (Balore 2840 / 7560, Julius 9999 / 6000, Headhunter 1113 / 462).
- The palette mod never touches the module, and 300 random settings keep every changed byte inside its allowed region.

**Findings (all low severity)**
- **ROM counts:** the docs and the card's status note say "17 ROMs plus 7 baselines" and "every one passed". The kept matrix has 16 two-Balore ROMs (11 configurations plus 5 controls) and 8 baselines, and the nocap control fails by design.
- **Lone beam rate:** the throttle help says 28 beams for one Balore, while the status note on the same card says 27.
- **HP default:** the both-at-once card description never states the copy's default HP, unlike the other three copy mods.
- **"Test switch" wording:** README and DIAMONDSOUL.md call a production experimental switch a "test switch".
- **Design doc:** section 3.12, which the card points to, still says two at once were not built.
- **Stale code comments:** doubleBaloreTogether.ts still says the option block is 0x28 bytes (it is 0x30), and its tuning numbers are outdated.
- **build-roms.mjs:** the 'max' variant now silently gives the Julius twin full HP instead of its fixed 3000.
- **Link version:** DS_LINK_VERSION was not bumped although the module's output changed for the same settings (informational).
- **fuzz-alloc.ts:** this existing verifier fails on its own because the Kaizo phase-2 file is not bundled (unrelated to this change).

**Files**
- My scripts are in C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tools\verify\dbt2\: links-hp.ts, rom-int.ts, pal-all.ts, fuzz-throws.ts and run.mjs. Run them with `node tools/verify/dbt2/run.mjs <script>`.
- Logs and the vitest JSON are in C:\Users\Admin\AppData\Local\Temp\claude\C--Users-Admin-AppData-Roaming-Claude-scratch-workspaces-7604a02f-d0ef-4d52-9a4f-b9f03f33a252-729c1ff6-7f1a-4b16-aab9-7d83dcc18051-scratch-2026-10-17-370241\1f619fe8-015e-4b51-b7f3-aed5848db49f\scratchpad\vint4\ (433 KB, no ROMs).
- The dev server on port 5179 is stopped and the browser viewport is back to desktop.

## INT-DOC-1 [low] The ROM counts and the 'every one passed' claim for both-at-once disagree with the kept matrix
Kept matrix scratchpad/dbt3/m/summary.md: 'ROMs 24, checks 1402/1414'. That is 16 two-Balore ROMs (11 regular, including t-normal, plus 5 controls: nocap, cap0+cull0+budget0, budget0, x2+budget0, x2+cap1) and 8 lone baselines. dbt-vanilla-nocap fails 12 checks by design. The docs instead say '17 ROMs plus 7 baseline ROMs', 'four controls' and 'Every one of the 17 passed every check (1402 of 1414 ...; the 12 others are the capacity rules off control)'. These texts are at docs/DIAMONDSOUL.md:46 and :506-516, docs/re/diamond/double-balore.md:546 and docs/re/diamond/double-balore-phase2.md:19. The same claim is in the doubleBaloreTogether note of src/core/diamond/test-status.json, which the UI card shows ('on 17 ROMs ... Every one passed every check'). The measured numbers themselves (within 4 %, lag 0-87, 0 failed spawns) match summary.md.

Fix: Change the text to '16 ROMs with two Balores (11 configurations plus 5 controls) and 8 one-Balore baselines'. Change 'every one passed every check' to 'every non-control ROM passed every check; the nocap control fails its 12 rate checks by design'. Edit DIAMONDSOUL.md, double-balore.md 12.3, double-balore-phase2.md and the test-status.json note.

## INT-DOC-2 [low] Two different lone-Balore beam rates on the same card (28 in the throttle help, 27 in the status note)
The throttle help in src/core/diamond/registry.ts:651 says 'one Balore alone 28, or 43 at 999 HP or less'. The same 28 appears at docs/DIAMONDSOUL.md:633-634, in the DBT_THROTTLE comment at doubleBaloreTogether.ts:239 and in the double-balore.md 12 intro ('against 28 for one Balore above 999 HP'). The new rate-plan baseline that the card's status note and double-balore.md 12.3 cite is 27 / 459 above 999 HP (summary.md lone rows: 27 on every base). A dev user reading the throttle help and the status note on the same card sees two numbers for the same quantity.

Fix: Use the rate-plan baseline (27 above 999 HP, 43 at 999 or less per 3600 frames) everywhere. Or say that 28 came from the earlier fixed-HP fairness method.

## INT-UI-1 [low] The both-at-once card description never states the copy's default HP; the other three copy mods do
Registry descriptions: Double Headhunter says 'with her full HP by default (100% ...)', the second round says 'by default with his full HP', Second Julius says 'by default Julius's full HP'. The doubleBaloreTogether description and summary (registry.ts:606-613, seen on the dev card at port 5179) never mention the HP share. The default is visible only in the 'Second Balore HP 100%' parameter after the switch is on, and in the 'Test: Double Balore (both at once)' preset text.

Fix: Add a clause to the description, e.g. 'a second one comes with him with his full HP by default (a smaller share can be set)'. Mirror it in the DIAMONDSOUL.md section text.

## INT-DOC-3 [low] The 'test switch' wording calls a production experimental switch a test switch
README.md:30 says '(experimental test switch; never on with the second round)'. docs/DIAMONDSOUL.md:120 says 'separately both at once (... both second phases at the game's rate, test switch, never with the second round)'. The registry comment at registry.ts:911-912 calls it 'a test alternative'. In the registry the doubleBaloreTogether entry has no testOnly: it is offered and applied in production builds. Only its throttle parameter is test-only (verified: production run and link decode, and the dev card).

Fix: Say 'experimental switch' (and, if wanted, 'for comparison with the second round'). Keep 'test' only for the throttle parameter.

## INT-DOC-4 [low] Design section 3.12, which the both-at-once card points to, still says the simultaneous variant was not built
The registry entry has design: '3.12'. docs/DIAMONDSOUL-DESIGN.md 3.12 'As built (2026-10-19)' says two at once 'crash the game ... or need five workarounds and fill every room slot in phase 2. Built instead: Double Balore (second round)'. It has no row for doubleBaloreTogether or its game-rate phase 2. Only the allocation tables (lines 241, 682, 698-722) and Q6/Q8 were updated.

Fix: Add an 'As built (both at once)' row to 3.12. It should summarize the palette guards, the game-rate phase 2 (fists retired, particle-slot fallback, ember thinning, hum), the 100 % default and the test-only throttle, and point to double-balore.md 11-12.

## INT-CODE-1 [low] Stale comments in doubleBaloreTogether.ts (option block size, tuning numbers)
src/engines/diamond/mods/doubleBaloreTogether.ts:327 says 'The 0x28-byte option block dbt_opts', but DBT_OPT.size is 0x30 and the code writes 0x30. The DBT_TUNING comment (lines 222-226) gives 'cap 24 alone 231', '1277 with a cap alone' and '368 without any ember'. The docs and the kept control runs give 203 (188), 1590-1661 and 423-457 (summary.md budget0 lo 203/188, x2+budget0 hi 1661/1590).

Fix: Update the comment to 0x30 and use the numbers of double-balore.md 12.2.

## INT-TOOL-1 [low] The verifier build-roms.mjs 'max' variant now silently gets a full-HP twin instead of its fixed 3000
Confirmed tools/verify/diamond/build-roms.mjs:68: P('juliusTwin','threshold',3000); P('juliusTwin','twinHp',3000) with no mode. The mode now defaults to twinShare, so twinHp is ignored and the twin gets 100 % of Julius's HP. The HP agent flagged this. No src or test depends on it.

Fix: Add P('juliusTwin','mode','twin') to the max variant, or set twinHpPercent instead.

## INT-LINK-1 [low] DS_LINK_VERSION not bumped although both-at-once output changed for the same settings (informational)
src/core/version.ts: 'Bump it whenever any layer we own changes its output for the same settings'. An old dv=2 link with doubleBaloreTogether on now builds the new module: capacity rules, 3156 B, five trampolines. In a dev build it keeps throttle normal and gets no 'ROM may differ' warning. A production build does warn ('The link sets DiamondSoul test variants'), because the old throttle value was explicit; this is documented in DIAMONDSOUL.md:535-537. Earlier dev-phase changes did not bump dv either. An old 'DiamondSoul (test)' link (Julius mode twin) now matches no preset and shows as custom settings (verified with matchDiamondPreset).

Fix: Either bump DS_LINK_VERSION to 3 (with DS_LINK_COMPATIBLE for links without the changed mods) or state in SHARE-LINKS.md that dv is bumped only at releases.

## INT-TOOL-2 [low] The existing verifier fuzz-alloc.ts fails on its own (Kaizo phase-2 file not bundled); unrelated to this change
node tools/verify/diamond/run.mjs fuzz-alloc.ts 300: 33 of 300 random settings threw 'Kaizo Graham needs fusecv's graham2_kaizo20250927.tar', so the run exits 1. No allocation violation was reported. My tally variant tools/verify/dbt2/fuzz-throws.ts falls back to the bundled final file: all 300 combinations applied (55 with Double Balore (both at once) active), every changed byte inside its allowed region, and the only refusals were that missing optional file.

Fix: In fuzz-alloc.ts, map kaizoGraham variant phase2 to final when the file is absent, as makeEnv's withKaizoFile does for env.gen.

