# death

## Summary
I added two experimental test builds for Death's second form. They are separate switches that can be combined, and they share one new module, deathPhase2. It uses frame hook 13, ROM slot 0x087C6000 (0x1000), RAM at 0x0203F700 (0x40), the 0x3E spawn record, and no vanilla site.

**Research** (now in bosses.md section 6.1, checked in the emulator):
- Death is one body entity for the whole fight: state 1 is the first form (a separate 2000-HP first-form body takes the hits), state 2 is the transformation, states 3-6 are the second form, state 7 is his death.
- His create stores his HP itself: 2444 for the second form (literal at 0x080BF49C) and 2000 for the first form. The enemy table's 4444 is never used, so Fuse's HP roll (and its +Hp/-Hp tag) does not affect him. ATK and DEF still come from the table.
- In the second form the scythe is two child entities (update 0x080BC82D, one affine matrix each), plus a sprite overlay (0x080BC299). There are no other projectiles.
- Death holds 3 room palette entries (0x0820BC1C rows 0, 2, 1).
- His orb and soul come from a separate reward-sphere entity (0x080BDFC5). It appears 64 frames after the killing hit, grows, waits 96 frames in its state 2, then calls SpawnSoulForBoss and Create_BossOrb.

**(a) Death phase 2: double** (registry code 21, `copyHpPercent` default 100 %):
- When the first Death starts the transformation animation (state 2 substate 2), the hook spawns a second Death with Load_Entity (var A 0, no intro). It is placed 96 px beside him at his height, on the side away from Soma that stays on screen.
- In the same frame, before any of its entities runs, its first-form body is deleted, its HP is set to 100 % of the ROM's 2444, and it is put at the same point of the transformation. It then transforms in place and makes its own scythe.
- It shares the first Death's graphics and palette entries; nothing new is loaded. The current-boss pointer is set back to the first Death.
- One orb and one soul: any reward sphere that reaches its wait while another Death still fights, is still dying, or has a sphere on the way is switched to its shrink state. So only the last death gives the orb, the soul and BossFlags bit 1, in either kill order. I did not need the Create_BossOrb/SpawnSoulForBoss sites, which belong to Double Headhunter.
- If the spawn is refused 3 times, the first Death fights alone with his normal rewards.

**(b) Death phase 2: +25% speed** (code 22, `percent` 25; 50/75/100 only in test builds):
- On 2 of every 8 frames, the hook runs the update once more for each Death in a second-form fight state (3-6, HP > 0), his scythe ends (states 1-8) and his overlay. That is exactly 10 updates per 8 frames.
- It never runs in the intro, the first form, the transformation or the death sequence, and only while every boss-context gate is open.
- It is its own mechanism; the speed module is untouched. If a build's speed roll still includes bosses, it warns that Death's rolled class would stack on top.
- A second Death takes his extra frames on phases 2/6, between the first's (0/4).

**Presets** (dev only, both also switch on the gym): "Test: Death phase 2 double" and "Test: Death phase 2 +25% speed". Each has Hard-mode Death on and sends a new game to Death's door with the mid loadout.

Both switches are set to emulator-smoke in test-status.json. Neither is in any normal preset or the ruleset. Docs updated: DIAMONDSOUL.md, EMULATOR-TESTS.md and bosses.md 6.1.

**Shared-file edits** were small and targeted: layout.json, registry, types, mods index, presets, test-status, DiamondCard gym note, DIAMONDSOUL.md, EMULATOR-TESTS.md, one RAM entry in ds-alloc-check, and two assertions each in diamond-framework.test.ts and diamond-card-dom.test.ts. Every template got rebuilt, because the layout.json text is hashed into each template's source hash; the code bytes did not change and `--check` is up to date.

## Emulator
Headless mGBA 0.10.5, 2026-10-20. Gym to Death with the mid loadout, god mode, Hard-mode Death on, the bot fighting, HP forced through RAM. Screenshot montages and JSON reports are in my scratch folder under final/.

**DOUBLE** (vanilla, and CopperSoul2026+QoL 424242):
- The second Death appears 1 frame after the first's transformation animation starts, 96 px beside him (the other spot was off screen), at the same height.
- It has 2444 HP and starts in the same transformation (state 2 substate 2); its first-form body was deleted before it ran (robes=1); 1 try.
- Both reach the second form within 1 frame of each other, 398 frames after the transformation starts, the same as a single Death. Each has 2 scythe ends and 1 overlay.
- Room palette entries are unchanged (0x0820BC1C rows 0, 2, 1; no new entry). The current boss stays the first Death.
- 3600 frames with both fighting: at most 12/46 room slots, 86/135 particles and 5 affine matrices. In 900 OAM samples (mGBA model) no scanline was lost for body or scythe sprites. Lag: 4 of 3600 frames (vanilla), 12 of 3600 (CopperSoul). Both Deaths used all four attack states (3-6).
- The pause menu kept both Deaths, their colours and their scythes.
- Kill orders tested: original first, copy first, one after the other (gap 126-214 frames), and both in the same frame with both spheres up at once. Every time the first death gave no orb, no soul and no BossFlags bit, the fight bit stayed on and the music kept playing. The last death gave exactly one orb and one soul, set BossFlags bit 1 and ended the fight. Each Death gave 4444 EXP.
- Fallback (every room slot filled): refused 3 times (state FAILED); the first Death got his scythe and gave the normal orb and soul.

**SPEED** (vanilla, and CopperSoul2026+QoL first 777):
- First form: 240 updates in 240 frames.
- Transformation: 398 frames, as without the mod, with 0 extra updates.
- Second form: the body ran 1.248 / 1.242 updates per game frame and the scythe 1.249 / 1.247. The module ran extra updates on exactly 450 of 1800 frames (2 of 8).
- 0 lag frames in 3600 + 1800; no OBJ scanline lost.
- No extra update from the killing hit on; one orb, one soul, BossFlags bit 1.

**BASE** (no new mod): second form at 1.000, transformation 398 frames, lag 0.

**BOTH ON** (not a preset): each Death at 1.24-1.25 per game frame, but the game lags in 8.2 % of frames (294/3600) and 6.4 % (116/1800). That was 11 % before I moved the second Death's extra updates to the in-between frames.

All runs: watchdog result ok.

## Tests
- export PATH=.tools/node; npx tsc -p tsconfig.json --noEmit: clean
- node tools/build-diamond.mjs --check: templates up to date (deathPhase2 1292 B of 0x1000)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts
- AOS_ROM=... npx vitest run tests/diamond-deathPhase2.test.ts tests/diamond-framework.test.ts tests/diamond-card-dom.test.ts tests/diamond-templates.test.ts: 4 files, 61/61 passed. Includes my 18 tests: layout = asm = smoke script; template; disjoint option bytes; masks and phase offset; spoilers; registry and presets; synthetic-ROM engine runs; changed Death refused; speed-roll warning; real ROM with CopperSoul2026+QoL in both orders and Fuse DoorAllBosses (only the allocation changes, mods off = byte-identical, generateCombined _(ds) and spoilers); two headless emulator runs
- AOS_ROM=... npx vitest run tests/diamond-pipeline.test.ts tests/diamond-review.test.ts tests/diamond-deathSickles.test.ts tests/diamond-framework.test.ts: passed (golden DS-off identity intact)
- npx vite build and PUBLIC_BUILD=1 npx vite build: built; npm run build:public: refuses (no recorded permissions), as required
- tools/emu/scripts/deathPhase2-smoke.mjs full plans on 6 ROMs from deathPhase2-roms.mjs: vanilla base / double / speed / both, CopperSoul2026+QoL 424242 double, CopperSoul2026+QoL first 777 speed. All pass (49, 49, 50, 20, 20 and 17 checks); 'both' fails only a harness timing check, which I then dropped

## Known gaps
- Not human-tested; whether the double is beatable is for the user to judge (the bots use god mode and RAM-forced HP).
- Both switches together (not a preset) make the game slow down in about 7-8 % of frames (two Deaths plus their extra updates are near the GBA's CPU limit). Each switch alone has no lag (speed 0/3600; double 4-12/3600).
- The gym's B toggle (hooks off) also switches off the spawn and the one-orb rule. With both Deaths already up, each death then gives its own orb and soul. Double Headhunter does not have this problem because its gate sits at vanilla sites.
- Both Deaths share the looping thrown-scythe sound 0x105, so one stopping it can cut the other's short. The first death's white flash covers the whole screen. Each Death gives his EXP and his drop roll (4444 EXP each on the vanilla table).
- The enemySpeed module still has includeBosses (default true) in this tree. If the speed package does not remove bosses from the roll, a rolled Death class stacks on top of the +25 %. deathPhase2Speed prints a warning in that case.
- tools/emu/scripts/diamond-all-lib.mjs (every mod at once) does not include the two new experimental switches, so the integration matrix does not exercise them; only my own smoke script and test file do.
- Not checked: the Fuse boss shuffle bringing Death early; QoL softcore death and reload during the double (the new-fight detection handles a room reload by design, but no real save/load was run); Julius mode and boss rush (both are skipped by design).
- Shared-file note: any edit to layout.json invalidates every template's source hash, so whoever edits layout.json last must run node tools/build-diamond.mjs again. I rebuilt everything, and --check is clean as of now.
- Codes 21/22 and hook 13 were chosen to avoid concurrent claims (19/20 and hooks 11/12 left free). Other agents' later registry or layout additions must not reuse them. Separately, the registry count in diamond-framework.test.ts (now 20) will need updating again if another package adds mods.
