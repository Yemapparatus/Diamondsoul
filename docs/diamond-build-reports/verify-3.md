# verifier 3

The DiamondSoul UI, links and docs mostly hold up. All 14 list mods and the gym are in the card with accurate defaults, badges, credits and gym routes. Share links carry the settings, old dv=1 links still parse, the spoiler spells out every roll, layout holds at 360px with no console errors, and the public build excludes Xanthus's templates while check-public-release refuses.

Two medium problems:
1. **Number fields:** every DiamondSoul number field clamps and snaps on each keystroke. Typing 750 into Julius's threshold gives 3000, and the scaled DVD speed field cannot be cleared with Backspace.
2. **Chaos gym route:** the card's gym route for Spiral DVD Chaos and the desperation snake says 'Chaos', which is phase 1. Both mods only act on the 'Chaos core' target.

Low problems:
- DS help tips are disabled on a link-locked page.
- The arena and swarm text says the challenges are 'below' when the card shows them above.
- The weapon warning names a QoL option that does not exist.
- Reset also switches the mod off.
- Picking a preset keeps the gym on in dev builds.
- In a public build the Balore challenge stays switchable but does nothing.
- The spoiler prints raw glyph codes.
- The results logger is untested and its CSV folder is missing.
- The details label promises a credit and a test procedure it does not contain.

Scripts I added in tools/verify/diamond/: ui-public-scan.mjs, ui-roll-dist.ts and ui-text-checks.ts. ui-text-checks.ts exits 1 with 4 issues (UI-2 and UI-4).

## UI-1 [medium] (UI: DiamondCard number parameters) Typing a number key by key in a DiamondSoul number field gives a wrong value (750 becomes 3000)
In src/app/components/DiamondCard.tsx (ParamControl, case 'int', about lines 94-106), the input is controlled. Every onChange runs Math.round(x*scale), and setDiamondParam then clamps and snaps the value to the step right away. Tested with real keystrokes in the built-in browser on the dev server at :5176: I selected 'Second Julius > Threshold' (500) and pressed 7, 5, 0. After '7' the field showed 100 (the min), then 1000 after '5' and 3000 after '0'. Backspace cannot clear the scaled Spiral DVD 'Speed' field: from 0.75, four Backspaces leave 0.70 because React rewrites '0.7' to '0.70' each time. By the same logic, typing 10 into 'Room slots kept free' gives 30, and typing 50 into 'Second Headhunter HP' gives 100%. Typing over a selection with one paste-like insert works, which is probably why tests/diamond-ui.test.ts did not catch it. StatsEditor.tsx's NumberField already avoids this: it keeps the text as a draft and only commits it on blur.

Fix: Use the StatsEditor NumberField pattern in ParamControl: keep the field text in local state while it is focused, and commit (normalize, clamp, step) on blur or Enter. Re-sync from props only while the field is not focused. Add a test that sends per-key input events, e.g. '7','5','0' should give 750.

## UI-2 [medium] (UI: boss-gym route for the Chaos mods) The gym route for Spiral DVD Chaos and the desperation snake points to Chaos phase 1, not 'Chaos core'
The registry has gymTargets ['chaos'] for chaosDvd and chaosDesperation (src/core/diamond/registry.ts lines 217 and 256), so the card shows 'Boss gym: Chaos (late loadout)'. The in-game gym has two separate targets: 'Chaos' (phase 1, 11:20) and 'Chaos core' (phase 2, 11:22; GYM_TARGET_IDS in mods/gym.ts). Both mods only act on the core in 11:22. docs/DIAMONDSOUL.md's 'Test it yourself' steps correctly say 'Right until "Chaos core"', but the closing line of each section still says 'Boss gym: Chaos.' A tester who follows the card lands in phase 1 and has to fight through it first. tools/verify/diamond/ui-text-checks.ts flags both.

Fix: Make gymRoute() (DiamondCard.tsx) name 'Chaos core (late loadout)' for these two mods. For example, add an optional gymRouteTargets/gymLabel field to the registry, or special-case it in gymRoute. Regenerate the docs line 'Boss gym: Chaos core'.

## UI-3 [low] (UI: locked (shared-link) page) DiamondSoul help tips cannot be opened on a page locked by a link
Each DS group is a <fieldset disabled={locked}> (DiamondCard.tsx line 324), so every HelpTip button inside it is disabled too. On a page opened from a share link (:5176 and the public build on :5177), 22 of the 23 DiamondSoul '?' buttons matched :disabled. In the same state the Fuse card (59) and the QoL card (22) had none disabled. Racers who open a shared link cannot read the parameter help (for example the swarm reserve or the threshold help).

Fix: Disable the individual controls (they already get disabled={off}) instead of the whole group fieldset. Or keep the fieldset and render the HelpTip outside it, or let HelpTip use a non-form element (span role=button) that a disabled fieldset does not disable.

## UI-4 [low] (UI text: Windy/bouncy arenas, Boss swarms) The arena and swarm text says the boss challenges are 'below', but the card shows them above
roomEffects summary: 'for the bosses not covered by their own challenge below'. roomEffects description: 'Great Armor, Big Golem, Legion and Balore have their own challenges below'. swarms description: 'Great Armor, Big Golem and Legion have their own challenges below'. The card renders the groups in DS_GROUPS order (chaos > bosses > arenas > ...), so the 'Boss challenges' group comes ABOVE the 'Arena effects for the other bosses' group. docs/DIAMONDSOUL.md copies the text, where 'below' happens to be right because the docs use list order. Found by tools/verify/diamond/ui-text-checks.ts.

Fix: Change the wording to 'above' or to place-neutral wording ('have their own challenges in "Boss challenges"'). Rerun the docs generator / parameter-sync test.

## UI-5 [low] (UI text: compatibility check and spoiler note) The weapon-mod warning names a QoL option that does not exist ('Reset gear on boss kill')
src/core/diamond/compat.ts:142 and src/engines/diamond/mods/weaponPerKill.ts:339 (spoiler note) both say 'Reset gear on boss kill'. The QoL card label (src/core/qol/schema.ts:118) is 'Reset gear after boss kills'. I saw the mismatch in the Checks list after turning the QoL patch off.

Fix: Use the schema label ('Reset gear after boss kills') in both strings, ideally read from the QoL schema rather than hard-coded.

## UI-6 [low] (UI: Reset button) 'Reset <mod>' also switches the mod off and hides its parameters
resetDiamondMod uses defaultModSettings, which has enabled false. In the browser, clicking 'Reset Second Julius' turned the mod off and collapsed its parameters. docs/DIAMONDSOUL.md says only that '"Reset" puts that mod back to its defaults', and a tester using Reset to undo parameter experiments will find the mod off.

Fix: Keep `enabled` as it is when resetting the parameters (reset only the params), or label the button 'Reset and turn off'.

## UI-7 [low] (UI: presets vs the DEBUG gym (dev builds)) Picking a preset keeps the gym on, and the preset select then shows 'DiamondSoul (test)' or 'IronSoul'
No preset definition contains the gym, which is correct. But applyDiamondPreset copies the current gym into the new settings, and combined presets keep all DiamondSoul settings. In the dev UI: gym on, then 'DiamondSoul (test)' gives preset select 'DiamondSoul (test)' with output aosrand_0_(csqol)_(ds)-DSTEST.gba. Picking the combined preset 'IronSoul' also kept 14 mods and the gym on. A red notice and the -DSTEST name are shown, so the risk is limited to dev builds; production hides the gym and drops dsdbg with a warning, both checked on the public build.

Fix: Optional: when a preset is picked while the gym is on, add '+ DEBUG gym' to the matched preset label, or offer 'turn the gym off' next to the preset. At least note in the preset description that test-build settings are kept.

## UI-8 [low] (Public build: Balore/Great Armor/Big Golem/Legion with the Xanthus module stubbed) In a public build the Balore challenge can be switched on but does nothing, and the arena select shows 'Windy or bouncy'
Checked on a fresh PUBLIC_BUILD=1 build served at :5177. Windy/bouncy arenas is correctly greyed out with 'This build does not include its code'. But Balore challenge (only a roomEffects part plus the locked 'Second Balore') stays switchable. Its Arena effect select shows 'random' (disabled, with the 'Not included' help), and the engine silently leaves the part out with a warning (engine.ts lines 216-222). The same applies to the arena part of Great Armor, Big Golem and Legion. The same link therefore gives a different ROM in a public build than in the private one; recomputed markers would differ, so racers could notice. This only matters once Fuse and QoL permissions exist, because today the public build cannot generate at all.

Fix: In DiamondCard, treat a mod as not included when every module it would write is a stub, which covers Balore. Show the stubbed optional parameter as 'Off (not included)' instead of its stored value.

## SPOIL-1 [low] (Spoiler readability) Speed-tag names in the spoiler print raw glyph codes ('<147>', '<139>')
Spoiler from the browser (CopperSoul 2026, seed 424242, DiamondSoul (test)): '3 names shortened to fit: ZmbOff +Hp,+Df,R-<139>,<147>, CrkngS +At,W-<138>,R-<137>,<148>, ...'. 147/148 are the up and down arrow glyphs (per docs/DIAMONDSOUL.md), which a reader cannot decode.

Fix: Map the arrow glyph codes to ↑/↓ (and Fuse's element glyphs to their names) when writing the spoiler line; keep the raw codes only in a debug or test build.

## DOC-1 [low] (docs/DIAMONDSOUL.md: Recording results) The results-recording step relies on a Lua logger that has never been run, and a folder that does not exist
Step 2 of 'Recording results' tells the user to use tools/re/diamond/emu/ds-boss-test.lua and paste results into docs/re/diamond/tests/<mod>.csv. That script's header says 'NOT YET RUN in mGBA', and docs/re/diamond/tests/ does not exist. Its addresses look consistent with tools/emu/run.mjs (player slot 0x020004E4 + 0x1B*0x84 = 0x020012D0, HP 0x0201327A), but it has never been checked.

Fix: Mark the logger as untested in the docs, or smoke it once through the headless runner. Create docs/re/diamond/tests/ with a README or CSV header so the instructions match the repository.

## UI-9 [low] (UI wording) The disclosure 'How it works, how to test it, credit' contains no credit and only the gym route
In DiamondCard ModRow, the <details> holds the description, the list item and the gym route. The credit line is rendered outside the details, and the full numbered test procedure exists only in docs/DIAMONDSOUL.md. The test-status note (dates, ROMs) is only in the badge's title attribute, which cannot be reached on touch phones at 360px.

Fix: Rename it to 'How it works and where to test it', or move the credit inside. Add a 'Test it yourself: docs/DIAMONDSOUL.md#<mod>' pointer and show the status note inside the details.

## Passed
- Dev server started on :5176 (Vite 5.4.21, ?devrom) and driven in the built-in browser. No console errors or warnings across all interactions (master on/off, every mod on, presets, generation, link imports, 360px).
- Every registry mod (14 list items + DEBUG gym) and every parameter is rendered with a label and data-ds. All defaults match the user decisions: DVD 0.50 px/frame whole fight; snake 500 HP / 1 extra / cue on / Double Chaos none; speed mild with bosses included, wild selectable; Graham +50%; Great Armor/Big Golem/Balore random windy-or-bouncy, other bosses selectable, 'both' test-only; Double Headhunter experimental at 70%; Double Balore locked research only; Julius twin 500/500 with refill fallback; Death Hard; weapon byKill/starter/50%/mirror/Julius counts.
- Test-status badges show 'emulator smoke-tested' for all 15 rows, read from test-status.json, with the note as the title. 'human-tested' exists as a label and is set only by editing the JSON. No 'not implemented yet' badge appears.
- Gym is clearly labelled: 'DEBUG boss gym', 'test build only' tag, group 'Test build (dev only)', red notice, -DSTEST file name, a Checks warning, and 'TEST BUILD ... not for races' in the spoiler. No preset definition includes it, and the public build hides it and drops dsdbg with the warning 'test-build link ... ignored'.
- Credits: Jupiter (card intro, footer, spoiler); fusecv (Spiral Chaos, desperation-snake idea, name-tag style); Xanthus (room effects port, hyper-mode idea, weapon-swap moment); dacoyaqi (QoL gear reset); JonataGuitar (palette card, footer, spoiler Credits when the palette is on). All appear in the card and in the spoiler Credits.
- Share links carry ds=1&dso=...&dv=2 (+dsdbg with the gym). A link with non-default params (speed 0.75, wild, Death bouncy, Manticore medusaBlue, autoTarget chaosCore, restamp off) round-trips into a locked page with every value restored and every control disabled.
- Old links: dv=1 with ds=1 and no dso gives no version warning; dv=1 with dso warns 'made by a different version (dv=1, this is dv=2); the ROM may differ'. tools/verify/diamond/links.ts (1500 random round trips + 4000 dso fuzz) passes: OK.
- In-browser generation (CopperSoul 2026, seed 424242, DiamondSoul (test) + Death random + Manticore random swarm + palette). The spoiler lists: windy/bouncy picks per boss, swarm kind per boss (rolled per seed), DVD start direction, desperation threshold, the enemy speed table (11 faster / 15 slower of 108, never-rolled ids, name-tag changes), Death rate, Graham +50%, Julius twin, the full 10-kill weapon sequence with the ATK-floor skip list and mirror literal, the marker line ('palette colors excluded') and Credits. The gym build adds controls, targets, loadouts and test HP.
- Roll distribution (tools/verify/diamond/ui-roll-dist.ts, 4000 seeds) is uniform for swarm kinds and room effects; seed 424242 giving Winged Skeletons for 4 bosses is a coincidence.
- Compatibility checks shown in the Order card: DVD+Double warning with a fix button, snake+Double note, DVD without Spiral note, swarms+enemy rando note, boss-shuffle note, weapon mod without QoL note and mirror warning, test-build warning.
- 360px layout: no element overflows the viewport (scrollWidth 360) with all mods on, all details open and the long Generate summary. Cards have 16px gutters; bossMap grids and selects fit.
- Public build: a fresh PUBLIC_BUILD=1 build has no Xanthus-derived material. tools/verify/diamond/ui-public-scan.mjs found 0 hits for template bytes, rm_* symbols, roomEffects asm lines and aos-symbols names, the stub availability marker is bundled, and the private dist/ contains the template (31 hits). The repo's dist-public also scans clean. tools/check-public-release.mjs refuses with exit 1 and lists diamond-xanthus-room-effects.
- Public build UI: dev presets, test params and choices and the gym are hidden; Windy/bouncy arenas is greyed out with a 'not included (Xanthus)' note; the challenges' arena-effect parameter is locked with the reason.
- docs/DIAMONDSOUL.md has a status table, and every mod except the gym has a numbered 'Test it yourself' procedure. All scripts and tests it references exist (gym-roms/matrix/chord, diamond-all-*, per-mod emu scripts, tests/diamond-*.test.ts, src-asm/diamond/_example). The Death sickle counts (9/19/38 per 10 s) and test HP (threshold + 50 = 550) match the code and the spoiler.
- npx vitest run tests/diamond-ui.test.ts tests/diamond-share.test.ts: 8/8 passed.
