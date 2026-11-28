# impl

## Summary
Built "Double Balore (both at once)" (registry id doubleBaloreTogether, code 18, title "Double Balore (both at once)", experimental, group bosses, gym route Balore, own credit/description wording). The existing "Double Balore (second round)" module and registry entry are unchanged. The two are mutually exclusive through the existing excludedBy mechanism (doubleBaloreTogether.excludedBy = doubleBalore). Settings normalization, activeDiamondMods, the engine, link decoding (with a warning), the card (greyed switch plus note) and the presets all follow it. New dev preset "Test: Double Balore (both at once)": gym to Balore, mid loadout, only this mod.

ROM module (src-asm/diamond/doubleBaloreTogether): slot 0x087BD000, 2212 B, carved from the reserve; RAM 0x0203F380 (0x40); frame hook 10; spawn record uid 0x3C (shared with the second-round mod, never on together); nine BL sites in Balore's code; two trampolines in the French string tail.
- Guard A (palette loads): BLs at his five LoadPalette calls (body 0x080B4600, hand 0x080B4D22, flare 0x080B511A, flame 0x080B524C, eye beam 0x080B5482) go to an 8-byte r3 trampoline at 0x08107580. A second body or hand reuses the entry of the existing body or same-side hand. The -1 result is never returned to his code (an entry holding his palette is used instead).
- Guard B (palette fades): BLs at his four fades (0x080B4764, 0x080B4EC8, 0x080B575A, 0x080B5BB0) go to a 16-byte r12 trampoline at 0x08107588. A fade step on an entry that a non-fading body (state 2/3) or drawn hand (states 2-7) also uses keeps that steady row: the row byte is written back and the steady colours are loaded. Nothing darkens, the unpause reload stays correct, and the guard is immune to freezes, double updates and frame timing.
- Spawn: the copy is spawned the frame after the first body appears, so both entries run in step on shared entries. Mirrored placement moves the original to x 160 and puts the copy at x 352, h-flipped, with face-part flips enforced.
- Hand anchors follow each body: 64/352 for the original and 160/448 for the copy.
- First death: the dying body moves to a free hand entry before its fade when one exists; otherwise it is hidden at death substate 5. Its hidden hands and arms are retired, and it is deleted on entering reward substate 6, so the orb, soul and BossFlags bit 6 come only from the last death. This avoids Double Headhunter's gate sites, so both double mods combine.
- Current boss is kept on a living Balore.
- Phase-2 throttle (measured, normal is the default): off = 46/46 slots, 56 beams, two at once; light (turns) = 43; normal (turns + 18 free slots) = 40, 27 beams; strict (also waits for the other's flames) = 40. Slot and flame waits are capped at 240 frames; the turn-taking itself is never capped.

Engine (mods/doubleBaloreTogether.ts): checks the enemy entry plus 15 code literals; EXPECT and trampoline checks are done by the engine. Reads his HP and room record, writes the option block, the 9 BLs, the 2 trampolines and the spoiler line. Parameters: copyHpPercent (70), placement (mirrored/offset), mirror (on), throttle (normal/light/strict/off).

Also updated: layout.json, ds-alloc-check (map, OK), tools/verify region lists, all templates rebuilt (only sourceSha256 changed in the other modules), and test-status.json set to emulator-smoke with a dated note. Docs: DIAMONDSOUL.md (new section with parameters, how it works, measurements, known limits and a human test procedure; status table, presets, allocation map, contract note on r12 trampolines), double-balore.md section 11 (implementation and results), DIAMONDSOUL-DESIGN.md section 5, EMULATOR-TESTS.md, README row, npm scripts.

## Emulator
Headless mGBA 0.10.5 runner (tools/emu, no window), driven by the new tools/emu/scripts/doubleBaloreTogether-smoke.mjs on ROMs from doubleBaloreTogether-roms.mjs (gym on, mid loadout, god mode, a bot that chases and hits, HP held in RAM).

Plans:
- setup: the copy appears 1 frame after the first body; both entries run together; the copy's body and hands take the first one's palette entries (3 of 4 in use, no -1 fallback); VRAM stays at 14 slots; anchors 64/352/160/448; mirror flips as set; current boss = the original.
- p1: 3600 frames in phase 1 (the copy in phase 2 where his share is 1999 HP or less, e.g. CS2026 424242 where he gets 1988). Every steady face and fist is compared with the palette data's colours every 30 frames.
- p2: 3600 frames with both in phase 2.
- origFirst / copyFirst: the survivor's colours are checked every other frame through the whole first death. The dying one fades on his own entry; his orphaned fists and arms are retired; he is deleted at reward substate 6, giving no orb or soul and leaving BossFlags bit 6 clear and the fight bit on. The survivor fights 600 frames, then the last death gives exactly one orb and one soul, BossFlags bit 6, the fight bit off, and Soma regains control.
- mixed: one Balore in phase 2 while the other's fists are out. Guard B holds the fade steps (24); the dying one stays lit, is hidden after his explosion, and the survivor keeps his colours.
- pause: 120 frames in the pause menu; colours are correct after the unpause reload.
- windy / bouncy / both: the arena effect runs while both fight and through the first death, and stops after the second kill.

Peaks with the default throttle: room slots at most 40 of 46 in phase 2 (at most 18 in phase 1, 38 when the copy starts in phase 2), affine 14 (enemy range 24), particles 77, OAM on screen 90. All 10 ROMs pass all checks.

Scratch ROMs and savestates were deleted; JSON reports and PNG montages are kept in the scratchpad (final/, accout/, pan/, run2/).

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- node tools/build-diamond.mjs --check: templates up to date (all other modules byte-identical except sourceSha256)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts (9 new sites, 2 trampolines with CRCs matching the clean ROM, BL reach OK, new slot and RAM block)
- AOS_ROM=... npx vitest run (full suite, with AOS_EMU_OUT in the scratchpad): 48 of 49 files passed; the only failure was tests/diamond-kaizoGraham.test.ts's all-mods expectation listing every registry mod. Updated it to leave out doubleBaloreTogether (the all-mods settings use the second round); re-run of diamond-kaizoGraham, kaizoGraham-ui and framework with the ROM: 3/3 files passed
- New tests/diamond-doubleBaloreTogether.test.ts: asm constants = TS = smoke script; template (hook 10, slot, 9 BL sites with EXPECT = vanilla BLs, trampoline code, RAM only its own block plus the spawn record); registry; presets; mutual exclusion (normalization, updaters, link codec with warning, engine writes only the second round, card greyed with note); option block for every placement and throttle level; spoiler; synthetic engine (writes, MOD_PRECHECK for each literal, SITE_CHANGED, TRAMPOLINE_CHANGED, deterministic, nothing written when off); real ROM on CS2026 both orders, Fuse AreaExpert and DoorAllBosses (only the allocation changes, never a Fuse/QoL byte, DiamondSoul on with the mod off byte-identical, _(ds) plus spoiler, every other mod at once incl. Double Headhunter's gate builds without conflict); one emulator run (plans p2 and origFirst). All pass
- Updated existing enumeration tests: diamond-framework (DS_MODS 18, listItem null list), diamond-all (hook order 10, spawn-record map, all-mods active list and counts), diamond-ui (excluded rows), diamond-card-dom (gym-note wording and the presets that set the gym); quick suites re-run green after the final doc and status edits
- npx vite build: OK; PUBLIC_BUILD=1 npx vite build: OK; npm run build:public: refused, exit 1 (permissions not recorded), as required
- Emulator acceptance (tools/emu/scripts/doubleBaloreTogether-smoke.mjs --long 3600, all plans) on 10 ROMs: vanilla std, vanilla windy, vanilla bouncy, vanilla both (windy and bouncy at once), vanilla offset+nomirror, vanilla fast (speed roll every type +50%), CopperSoul2026+QoL 424242 fuse-then-qol, 424242 qol-then-fuse, 777 qol-then-fuse, Fuse AreaExpert 4242. Every ROM passed every check (57 each; 62 with an arena effect), no watchdog event, roughly 19-22k frames per ROM
- Throttle measurement (plan p2, 3600 frames, vanilla map): off 46/46 slots, 56 beams, 2 at once; light 43; normal 40 (27 beams); strict 40 (26 beams)
- Visual inspection of montages, cross-base frames and panoramas (mirrored and offset): correct colours, no black or wrong palettes, both faces and four fists drawn

## Known gaps
- Not human-tested. Open design questions for the play-test: the copy's 70% share (with Fuse's stat randomizer it is often already phase 2, e.g. 1988 of 2840); whether the default throttle is right (normal gives about one lone Balore's beam rate, light is harder at 43 of 46 slots); whether the mirrored face (its look towards Soma is mirrored too) reads well
- A Balore that dies while the other still has his fists out cannot fade (all four palette entries are in use): he stays lit through his explosion and disappears at its end. Cosmetic
- Side by side, only one face fits the 240-px view; offset placement overlaps the faces (it is a test variant)
- Each Balore gives his full EXP (double EXP), same precedent as Double Headhunter
- Not run in the emulator: QoL softcore death, soft reset or save/load during the fight, the gym's B (hooks off) in the middle of the fight (the palette guards stay active; spawn, anchors and the reward step stop), Fuse IronSoul or the palette mod with this switch
- The reward handling is a delete-before-reward (as in the second round), not the Double Headhunter gate the computed task suggested: it gives the required one orb / one soul / bit 6 and keeps Double Headhunter's gate sites untouched so both mods combine
- DS_LIST_ITEMS was left unchanged (item 11 still lists balore and doubleBalore) to keep the second-round mod's tests unchanged; the new switch is documented as the simultaneous variant of item 11
- Existing tests that list every registry mod were updated for the new mod: diamond-framework, diamond-all, diamond-ui, diamond-card-dom (whose gym-note wording in DiamondCard changed to name both Double Balore presets), and diamond-kaizoGraham's all-mods expectation
- Edited during the run: test-status.json, the docs and the Kaizo Graham test (all three changed after the full suite started). The affected suites were re-run green afterwards, but the whole 17-minute suite was not re-run end to end
- tools/verify/diamond/* region lists were updated; the verifier tools themselves were not run
