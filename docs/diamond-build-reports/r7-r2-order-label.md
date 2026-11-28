# r2-order-label

## Summary
Both parts of the ORDER+LABEL package are done. The full test suite, the builds and the emulator runs pass. The one failing test belongs to the weapon package (see known gaps).

(1) QoL first is now the default patch order.
- A new constant, DEFAULT_PATCH_ORDER = 'qol-then-fuse' in src/core/presets.ts, sets the order for every combined preset: CopperSoul 2026, CopperSoul 2024, IronSoul and DiamondSoul. The Fuse-only presets get it too, so turning QoL on later also gives QoL first.
- The page's default follows from the preset. The CopperSoul 2026/2024 descriptions no longer say "then the QoL patch".
- Share links still always write order=; a link with QoL first now reads order=qf. Old links carry their own order=fq / order=qf and decode to exactly what they said. A link without the key, which only a hand-made link can be, or with an unknown value, is still read as Fuse first. Tests cover this.
- Compatibility advice:
  - QoL first, the default, shows no note. Fuse's checksum warning is still dropped by the pipeline.
  - The old 'qol-first-markers' note is replaced by 'fuse-first-markers', an info note shown only with Fuse first. It says the naming-screen markers then match only Fuse-first players, lists what Fuse first loses (the "[X]" ban marks, the encoded Skula pickup) and offers an "Apply QoL first" fix.
  - The weaponstat + weapon-bans warning now says "Apply the QoL patch first to keep the marks". So the DiamondSoul ruleset, with IronSoul bans and weapon stats, no longer shows that warning.
- OrderCard: "QoL, then Fuse (default)" is now listed first. Its text covers the expected checksum warning, the markers that also cover the QoL settings, and the kept "[X]" marks.
- Spoiler "Output file" line with QoL first now reads: "(with the QoL patch first the original tools name it aosrand_N.gba; "_(csqol)" shows the QoL patch is in it)".
- docs/re/combo-order.md has a dated note that the user overrode its Fuse-first recommendation.
- Tests for both orders are kept. Byte identity against the originals composed in the same order passes in both orders (pipeline, e2e, golden, palette, diamond-pipeline).
- Mod tests that had silently become QoL-first still say "fuse-then-qol" and still test Fuse first. I made their order explicit: diamond-all's cs2026 baseline and the cs2026 baselines of the room-effects, swarms, Death, Double Balore, Headhunter, Julius and enemy-speed tests.
- Checked in the browser on port 5173 (my own tab, closed afterwards): QoL first is selected by default with "No known conflicts". Choosing Fuse first shows the new note with its fix.

(2) Text label for windy / bouncy.
- New module roomEffectsLabel, our own code outside the Xanthus vendor template. Source is src-asm/diamond/roomEffectsLabel/label.asm, plus src/engines/diamond/mods/roomEffectsLabel.ts. It uses frame hook 14 (after room effects, hook 1), slot 0x087CF000 (0x200 bytes, 228 used) and RAM 0x0203F7E0 (0x10 bytes).
- It only reads the room-effect RAM. On the first frame the effect runs after Soma enters the boss room, it calls the game's own DisplayPickup with the effect's string: "Windy", "Bouncy", or "Windy and bouncy" for the test setting "both". That is the item-name box the gym popup and the weapon grant use. It shows once per room entry. It never shows when the core gate is closed (event or forced input), when the game is suppressing messages, or for a boss whose effect is off.
- The strings are reached through the last three French string-table entries (ids 0x785-0x787, at 0x0850894C). The USA build never selects French. That range is a layout site with an EXPECT check of the vanilla words, and ds-alloc-check now supports checking several words.
- Registry: Windy / bouncy arenas gets an appended shared bool parameter `label`, on by default, shown as 'Shared: show "Windy" / "Bouncy" when the effect starts'. The registry description mentions it.
- A small generic mechanism, `companionModules` with withCompanionModules(), makes the engine write the label module wherever the room-effect module is written, for any mod (the Great Armor, Big Golem, Legion and Balore challenges too), while `label` is on. In a public build without the room-effect module, the label is left out too.
- DS_LINK_VERSION goes from 3 to 4, because the label changes output for the same dso. DS_LINK_COMPATIBLE gets '3'.
- Docs updated: DIAMONDSOUL.md (rules / links / pipeline, section 4 including the parameter row, how it works, the test step and the status, the test-status row, the allocation map, the mod-author contract), DIAMONDSOUL-DESIGN.md 5.1 / 5.3, EMULATOR-TESTS.md 9d, and the test-status.json note for roomEffects.
- I edited shared files with small targeted edits only: layout.json, registry, engine, version, tests and docs. Another agent edited layout.json, test-status.json, registry.ts and ds-alloc-check.mjs during the run; my entries are still there. I rebuilt all templates once because changing layout.json changes every module's source hash. build-diamond --check is now "up to date". If anyone edits layout.json again, they need to rebuild.

## Emulator
Ran 2026-10-20 with tools/emu/scripts/roomEffectsLabel-smoke.mjs --build (headless mGBA 0.10.5, one runner at a time; ROMs built into the scratchpad and deleted afterwards). 5 ROMs and 6 targets, all PASS, emulator result ok on every ROM (no crash, hang or reset).
- Vanilla map, every boss windy, Great Armor: "Windy" (string 0x785).
- Vanilla map, every boss bouncy, Big Golem: "Bouncy" (0x786).
- DiamondSoul ruleset test build, seed 424242, QoL first by default, with swarms: Great Armor rolled windy and shows "Windy"; Big Golem rolled bouncy and shows "Bouncy".
In every labelled fight the label appeared exactly once, on the same frame the effect first ran (BC_ARMED 108 for Great Armor, 91 for Big Golem). At that frame the gates were 0xD1, input lock 0 and GlobalFlags 0x2. The item-name box held the label's id for 238-240 frames (about 4 s), then cleared. After a 2.5 s pause (new core epoch) the effect ran again for 309 of 400 frames and no second label came.
- Windy with the label switched off: the effect ran 909 frames; label RAM untouched, hook 14 never in the hook mask, the label never shown.
- No arena effect (gym only): nothing.
Montages, PNG screenshots and JSON (label-all.json) are kept in the scratchpad (paths in files); ROMs and savestates were deleted.

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- AOS_ROM vitest, run in two phases. Non-emulator files with --maxWorkers=2: 39 files, 841 tests. The only failures were tests/pipeline.test.ts (fixed; re-run 19/19 pass) and tests/diamond-framework.test.ts 'describes every mod and every parameter' (weaponPerKill.countGraham is not documented: the weapon package's in-progress parameter, not mine). Emulator-bearing files with --maxWorkers=1 (one emulator at a time): 13 files, 230/230 pass
- New tests/diamond-roomEffectsLabel.test.ts (12 tests): asm/TS/layout/emulator-script constants agree. The template has hook 14, exactly the expected relocation holes and the EXPECT words. The registry parameter is appended and moduleWide, with the companion module. An older link without the parameter decodes to label on with no warning. Synthetic-ROM engine checks cover on, off (nothing written, only label ranges and header differ), challenge-only, Balore with no effect, public-build stub (label left out), and refusal when the string entries were changed. Real-ROM check covers both orders
- node tools/build-diamond.mjs --check: up to date; node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts (new ds slot, RAM block, and the 3-word vanilla site check)
- npx vite build: ok; PUBLIC_BUILD=1 npx vite build: ok; npm run build:public: refuses (exit 1, missing permissions listed)
- Browser check on localhost:5173 in a separate tab: order card defaults to 'QoL, then Fuse (default)' with no conflicts; Fuse first shows the fuse-first-markers note and 'Apply QoL first'. The DiamondSoul card shows the new label checkbox, checked by default. No console errors

## Known gaps
- The label is not centred. It uses the game's own item-name box, as specified ('the same popup mechanism the gym/name popups use'), and the game draws that box at the bottom left (DisplayPickupText left-aligns it in a 32-tile row). Centring would need either moving the box's tilemap/VRAM after the game draws it or our own text renderer. I did not do either; the screenshots show the bottom-left placement.
- If the player hits the boss within about 4 s of the label, the boss's name popup (the same HUD slot, once per entity) replaces it. The label is not shown again in that fight entry.
- The label is not human-tested. The roomEffects test-status row stays emulator-smoke, with a dated note for the label.
- tests/diamond-framework.test.ts 'describes every mod and every parameter' fails on weaponPerKill.countGraham, which the concurrent weapon package added and has not documented yet. It is unrelated to this package.
- layout.json changes alter every template's sourceHash, and other agents edited layout.json during this run (weaponPerKill owned ranges). build-diamond --check was up to date at the end of my run. Any later layout.json edit needs a full template rebuild.
- Older share links that include the roomEffects module now get the label (the default is on), and since dv=4 they show the usual 'different version' warning. Links without DiamondSoul settings are not flagged, because DS_LINK_COMPATIBLE now includes '3'.
