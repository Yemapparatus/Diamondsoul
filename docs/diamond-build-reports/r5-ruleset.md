# ruleset

## Summary
The RULESET package is done. The page now has a combined preset called "DiamondSoul", placed right after IronSoul. It sets:
- Fuse's IronSoul options plus weaponstat=RandomExcludeStarter (every other Fuse option is IronSoul's, including Spiral Chaos);
- the QoL IronSoul preset, applied after Fuse;
- the DiamondSoul ruleset, production values only (no gym, no test-only values).

The ruleset's mods are: Spiral DVD Chaos, Desperation snake, regular-enemy speed rolls (mild, 115-125% / 50-75%, +Sp/-Sp), Boss swarms and Windy/bouncy arenas set to random for Creaking Skull and Manticore, the Great Armor / Big Golem / Legion challenges with a random swarm and a random windy-or-bouncy arena (Legion's arena effect turned on), Double Headhunter (100%), Hard-mode Death (the hard-mode rate), Kaizo Graham (final version, final form +25%), Second Julius (twin with 500 HP at 500 HP) and a weapon per boss kill. It does not include Death phase 2 double or +25% speed, Double Balore (stacked), the Balore challenge or Graham +Speed. A test checks all of this.

**How the preset behaves**
- In src/core/presets.ts, CombinedPreset gets `fuseOverrides` and `diamondRuleset`.
- Picking it calls `applyDiamondRuleset`. That uses the new card preset "DiamondSoul ruleset" (id 'ruleset'), keeps a dev build's gym and turns the naming-screen marker recompute on.
- It matches only through `isDiamondRuleset`: the exact ruleset with markers recomputed; the gym is ignored. Any other DiamondSoul setting, or markers off, shows "Custom settings". Applying QoL first shows "Custom settings (DiamondSoul with the QoL patch first)".
- Every other combined preset still keeps whatever DiamondSoul settings are there and ignores them when matching.
- The spoiler names it with `Preset: DiamondSoul`. Its DiamondSoul block lists every roll; the file is aosrand_<seed>_(csqol)_(ds).gba.
- The share link round-trips with no warning and no dsdbg, in both production and dev parsing, and a page locked by the link shows the preset.
- Expected compatibility notes: the cosmetic weaponstat + IronSoul weapon-ban "[X]" mark warning, plus two info notes (swarm with the enemy randomizer, boss shuffle).

**"DiamondSoul (test)" preset**
The old "DiamondSoul (test)" card preset is now dev-only and described as the earlier play-test set; its contents are unchanged. TEST_DEFAULTS and test-all are unchanged, so the all-mods integration builds what it did before.

**Edits outside my listed files (small and targeted)**
- src/app/state.ts: the applyPreset reducer now takes the DiamondSoul settings from the ruleset preset only, and keeps the same object for every other preset.
- src/core/diamond/index.ts: added the new exports.
- Three shared tests that my change necessarily broke, one or two lines each: core.test.ts (34 presets, DiamondSoul is 4th), diamond-framework.test.ts (DiamondSoul skipped in the "presets leave DiamondSoul off" loop; 'test' is now devOnly), and diamond-card-dom.test.ts (the "(dev)" suffix on the option label).

**Docs**
- New section "DiamondSoul rules" in docs/DIAMONDSOUL.md: IronSoul in our words, what DiamondSoul adds with each parameter, what is not in it, matching/link/spoiler/compatibility/build notes, and its status.
- Updated "Using it", the opt-in bullet and the preset-matching sentence in the same file.
- docs/EMULATOR-TESTS.md: a scripts row and a new section 9c with the results.
- README: the ruleset bullet and a command row. One-line updates in SHARE-LINKS.md and UI.md.

**New emulator scripts**
- tools/emu/scripts/ruleset-roms.mjs builds, per seed: the production ROM, the same with the gym, and a Kaizo pair with and without the final-form speed. Each gets a sidecar JSON that the existing smoke scripts can read.
- tools/emu/scripts/ruleset-smoke.mjs has the parts boot / gym / combo / julius / weapon / chaos / kaizo. It reuses the existing smoke scripts and adds a new per-frame combo checker for swarm and arena effect at once.

**Roll fairness**
Over 400 seeds, each of the five bosses was bouncy in 47-50% of seeds and got each swarm kind in 21-29%.

## Emulator
Headless mGBA 0.10.5 (tools/emu), no window, 2026-10-20. The ROMs come from the project's own code: ruleset-roms.mjs uses the combined preset "DiamondSoul" with the bundled graham_kaizo20250930.tar, on seeds 31337, 424242 and 2026. The gym builds add god mode; the bots use RAM-forced boss HP. On the first run, the Kaizo part failed on seeds 31337 and 2026. Cause: IronSoul's level-1 Soma took one hit from Graham's final form above his max HP, which gets past the gym's god mode and gave a Game Over at about frame 450 (traced, with a screenshot). The speed module itself was fine. ruleset-smoke.mjs now holds HP and max HP at 9999 during that part, as the other scripts already do; this is harness only. After that every part passed on every seed except the one snake check on seed 2026 (see gaps). The production boot part also failed at first because my script read the header flags from the wrong byte (+6 instead of +7); I fixed that and reran it. Kept in scratchpad/pt1-ruleset/out: the montages gym-<seed>-montage.png (12 targets), combo-<seed>-montage.png (5 bosses with both effects) and kaizo-<seed>-montage.png, plus the JSON reports (ruleset-<part>-<seed>.json). Julius, weapon and chaos screenshots are in their own subfolders, and ROM sidecars are in roms/*.json. All ROMs and savestates are deleted; scratch is about 61 MB.

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- node tools/build-diamond.mjs --check: templates up to date
- npx vite build and PUBLIC_BUILD=1 npx vite build: both succeed. npm run build:public refuses with exit 1, as required.
- AOS_ROM vitest, run in three groups with 2 workers (the single full-suite run crashed: the worker ran out of memory and bash could not fork): tests/diamond-ruleset.test.ts is new, 11 tests (presets, matching, applying, card presets, link round trip, spoiler header, compatibility notes, page reducer/SetupCard/DiamondCard, and the production ROM through the real pipeline on 3 seeds). Results: group 1 (core, core-presets, core-originals, the ui* files, diamond-framework, card-dom, card-public, diamond-ui, kaizoGraham-ui, share, ruleset, review, palette-share, palette-ui) 232/232; group 2 (pipeline, diamond-pipeline, kaizoGraham, doubleBalore, deathPhase2, templates, gym, weaponPerKill, swarms, roomEffects) 149/149; e2e 70/70; diamond-doubleBaloreTogether 19/19.
- diamond-all.test.ts: 9 of 13 tests fail, and none of them is from my change. They are the failures already reported for the deathPhase2 package: hook 13 missing from the expected list, the 0x0203F2B8 spawn record not allowed, and allModsSettings without deathPhase2Double/Speed (15 vs 17 mods).
- Emulator boot (production ROM, no gym), seeds 31337/424242/2026: pass 3/3. DiamondSoul header flags 0x02 (not a test build, markers recomputed); new game reaches Soma in control and he moves; no watchdog event.
- Emulator gym: 36/36 fights. Every target for 1800 frames on all 3 seeds; hook mask 0x017F called in one frame; probes all OK (fakeKill weapon grant, hook toggle, Headhunter copy, Julius twin, DVD direction through a pause, snake at 450 HP).
- Emulator combo (swarm and arena effect at the same time): 15/15. Five bosses times three seeds, 2400 frames each, every frame sampled. The rolled mode and swarm kind matched every time. The effect never ran before the fight, with a gate closed or with input forced, and started at BC_ARMED 91 (Great Armor 108). Both were active together for 1237-2281 frames. Swarm enemies never went over the cap (3; Legion 2), none were born while free room slots were at the reserve, and at least 19 room slots stayed free. At the kill the swarm stopped and cleared within 2 frames (Legion 9) and the effect stopped. BossFlags was set, and each kill gave the weapon the option block expects for that kill number.
- Emulator julius (juliusTwin-smoke.mjs): 46/46 checks on each seed. Twin HP built as 500 (Julius has 6000 / 9999 / 6000 HP on the three seeds).
- Emulator weapon (weaponPerKill-smoke.mjs, creakingSkull:gym then manticore:warp): pass 3/3. Exact weapon after the QoL gear reset; the RAM scenarios pass.
- Emulator chaos with Fuse chaos=Spiral: DVD 3/3. Desperation snake: 31337 and 424242 pass; 2026 fails the instant snakesDieWithCore check (10 of 11 checks pass, see gaps).
- Emulator kaizo final-form comparison (with Soma's HP held at 9999): pass 3/3. Rate 0.250 (2239 extra updates in 8957 part-frames); director timers 56.7-56.8 / 103.2 frames vs 71 / 129; phase 1 timers unchanged; no extra update before the final form or after the killing blow; Graham defeated.

## Known gaps
- Not human-tested. Every emulator run uses god mode, RAM-forced HP and bots.
- Desperation snake, seed 2026 (this is chaosDesperation's code, not my package): the extra snake went into its dying state 20-45 frames after the core died, while the game's own snake died at once. The extra snake was gone before the ending began. chaosDesperation-smoke's snakesDieWithCore check is instant, so it fails on 2026 and passes on the other two seeds. It is deterministic and was traced. During that short window the extra snake could in theory still touch Soma.
- diamond-all.test.ts still fails 9 tests from the Death package (hook 13, RAM 0x0203F2B8, allModsSettings without deathPhase2Double/Speed). An integration update is needed; I did not touch it.
- The full ~22 minute suite could not run in one go: the vitest worker ran out of memory and bash could not fork, on a machine shared with other agents and with C: about 99% full. I ran the relevant suites in three groups instead. These were not rerun after my change: fuse*, qol*, relink*, palette.test, the chaos* / enemySpeed / grahamSpeed / deathSickles / doubleHeadhunter / juliusTwin / relinkAdapter suites, and diamond-chaosDvd / chaosDesperation. None of them depends on the combined preset list.
- Kaizo Graham is in the ruleset, so a build without fusecv's tar (any public build) cannot make the DiamondSoul ROM until the user loads the file in the card; generation stops with a message saying so. In a public build without Xanthus's recorded permission, the windy/bouncy parts are not applied: the same link then gives a different ROM, which the spoiler states. This is documented.
- Combined presets other than DiamondSoul still keep the current DiamondSoul settings (existing contract). So picking DiamondSoul and then IronSoul leaves the ruleset layer on while the label shows "IronSoul". This is documented.
- The weaponstat plus IronSoul QoL weapon-ban warning shows for the ruleset as the user specified it (Fuse first): banned weapons that the weapon shuffle renamed lose their cosmetic "[X]" mark. The bans still work.
- On seed 2026 the room-slot high-water mark reached 43 of 46. It happened in Creaking Skull's antechamber before the fight (Fuse's enemies there), not during a fight; fights peaked at 28.
- Harness: on IronSoul, the Kaizo final-form measurement only works with Soma's HP held. Bot hits on Graham's first form were often forced through RAM, as in kaizoGraham-smoke, and are reported as forced.
- The SetupCard optgroup is still labelled "Community rulesets (randomizer + QoL)", and DiamondSoul is listed there. I did not change the UI component.
