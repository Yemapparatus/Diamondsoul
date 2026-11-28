# mod-twins

## Summary
Both mods are implemented, pass their tests and passed the emulator smoke run on 11 test ROMs. Neither mod has a random part, so the spoiler says "nothing is rolled".

**Second Julius (juliusTwin)**
- Changes no vanilla byte. It works only through the entity's on-damaged callback (+0x80), in slot 0x087B7000, RAM 0x0203F280 and frame hook 4.
- A new fight is detected when Julius still carries his vanilla callback 0x080D1A45. The game installs it only in JuliusBelmontCreate's var A 0 path, which the intro also re-runs on itself. This covers a first visit, a reload and a soft reset.
- **Twin mode:** when Julius is at or below the threshold (absolute HP), the module spawns a second Julius with var A 0 (no intro) on the far side of the screen, sets its HP to the parameter and installs the wrapper on it. It hands the game's "current boss" pointer back to the real Julius.
- **The wrapper:** it runs the vanilla callback with HP lifted to 0x7000, so DamageEnemy never reaches its kill branch, then subtracts the real damage itself.
  - The twin never runs the kill path: no defeat script, BossFlags, music change, EXP, drops or QoL gear reset.
  - The real Julius is held at 1 HP until the twin is gone.
- When the twin's HP runs out, it is removed with the common enemy death effect (FUN_0806BE74). Removal waits while the twin is in its intro, Grand Cross or another scripted state (1, 8, 9, 12, 13).
- Spawns the game refuses are retried 3 times, then the real Julius is released.
- **Refill mode:** HP plus the amount, once.
- The hold applies only while hook 4 ran in the last dispatch. With the hooks switched off (debug kill switch, or the gym's future B toggle), Julius can never be left unkillable.

**Double Headhunter (doubleHeadhunter, experimental)**
- Slot 0x087B6000, RAM 0x0203F260, frame hook 3. The gate is a BL at Create_BossOrb 0x080D6EFA and at SpawnSoulForBoss 0x080D730A, each to a trampoline (0x081075A0 / 0x081075A8, scratch r4). Both sites have EXPECT bytes assembled from mnemonics, and they are written only when "one orb and one soul" is on.
- **The copy:** after her intro (or below half her HP), a second Headhunter with uid 0x3E and var A 1 appears at x 208, or at 144/368 when Soma stands near that spot. Her intro step is set to 4, so there is no second walk-in or input lock. Her HP is set to the share.
- **Emulator finding, handled:** Headhunter fights in forms. Her damage handler FUN_08083AC4 refills her HP from the enemy table at each form change. The hook cuts every refill of the copy back to her share.
- **The gate:** it holds the reward back while another Headhunter is alive or still dying before her reward point (state 2, substate below 4). It is stateless and applies only to boss bit 4.
- **Emulator finding, fixed:** the first death switched BG2 off (the shelf of heads behind her vanished) and set her "defeated" event bit while the second still fought. A held-back death now puts both back from a snapshot taken when the copy appeared.

**Shared:** each mod reads its enemy-table entry and callbacks from the final ROM and refuses changed ones (MOD_PRECHECK). Fuse's HP is used. Every write stays inside the mod's allocation; the allocation check passes and `--check` is up to date.

## Emulator
All runs used the headless aos-runner (mGBA 0.10.5, HLE BIOS, windowsHide); no window opened. Test ROMs were built through the project's own TypeScript code by juliusTwin-roms.mjs and doubleHeadhunter-roms.mjs. ROMs are in scratchpad/jt and scratchpad/dh; screenshots, per-ROM montages and all.json reports are in scratchpad/ds-shots/juliusTwin and scratchpad/ds-shots/doubleHeadhunter. Savestates were deleted afterwards.

Method: new game, gym mailbox with god mode, the fight, HP forced through RAM writes, and a simple chase-and-swing bot.

**Second Julius.** ROMs: vanilla twin, vanilla refill, CopperSoul2026+QoL 424242, CopperSoul2026+QoL 777 with QoL first, Fuse DoorAllBosses 9999. All pass.
- At the gym's test HP (threshold + 50) nothing happens for 120 frames.
- HP set to 480: exactly one twin appears after 1 frame and is drawn after 2. It has 500 HP, var A 0, no intro state, the wrapper, and stands at screen x 40 on the far side from Soma. The current boss stays the real Julius.
- 3600 frames with both Juliuses fighting while the bot hits the real one (forced to 3 HP): he is held at 1 HP (40–46 holds), the twin stays, no defeat state, BossFlags bit 2 stays clear and the fight bit stays on. Two Grand Crosses at once were seen and rendered correctly.
- The twin falls (kill states seen: 2, 4, 6, 7, 10) and is gone after 65 frames. XP, equipment and song are unchanged; BossFlags stays clear; the fight continues; the real Julius stays at 1 HP. In one earlier run the twin died in state 9 and its removal waited about 85 frames.
- Then his vanilla defeat: state 0xF0, song 0x25, about 610–650 frames of dialogue (also needed without the mod), BossFlags bit 2 set, fight bit off. On the CopperSoul ROMs the QoL gear reset fired once, at the real Julius's kill.
- The reverse order passes as well.
- Kill switch set: Julius takes vanilla hits and dies; no twin.
- Refill mode: 480 becomes 980 once; no second refill; vanilla defeat.

**Double Headhunter.** ROMs: vanilla start, vanilla below50, vanilla start+nogate, CopperSoul2026+QoL 424242 (Headhunter behind 2:16), CopperSoul2026+QoL 777 with QoL first, Fuse DoorAllBosses 9999 (reached by door record). All pass.
- The copy spawns once, 30 frames after her intro ends. Her HP is the share of the ROM's Headhunter HP: 490/700, 779/1113 or 279/399. Intro step 4, no forced input or lock afterwards.
- In below50 nothing happens for 300 frames, then she appears once the first is below half.
- 3600 frames of both fighting: at most 11 room slots, 30 particles and 5 affine matrices during the fight; run-wide high-water 19/46 room and 76/135 particle slots. The copy's form refill was cut back to her share (scaled 1); no HP above the share.
- First death in either order: 0 orbs, 0 souls, 2 reward calls held back; BossFlags bit 4 clear; fight bit on; no gear reset. After the fix the shelf of heads (BG2) and the event bit are kept, and the song is unchanged.
- Last death: exactly 1 orb and 1 soul (2 calls passed), BossFlags bit 4 set, fight over, shelf off and event bit set as in vanilla. The QoL gear reset and BossLevels happen once, at the last kill.
- nogate test option: the first kill already gives an orb and a soul and sets BossFlags.

No watchdog event (crash, hang or reset) in any run. Two harness races (states read inside a lag frame) were fixed by waiting 2 frames before reading.

Both mods' testStatus is set to 'emulator-smoke'; neither is human-tested.

## Tests
- npx tsc -p tsconfig.json --noEmit: passes.
- AOS_ROM=<clean ROM> AOS_EMU_OUT=<scratchpad> npx vitest run tests/diamond-juliusTwin.test.ts tests/diamond-doubleHeadhunter.test.ts: 30/30 pass, about 80 s, emulator tests included. Each suite checks: the asm constants match the TS constants; the templates and EXPECT bytes; the option block; the spoiler; synthetic-ROM engine runs (only allocated ranges written, MOD_PRECHECK, SITE_CHANGED, TRAMPOLINE_CHANGED, deterministic, mod off writes nothing); the real ROM (clean, CopperSoul2026+QoL in both orders, CopperSoul2026 without QoL, Fuse DoorAllBosses): only allocated ranges change and never a byte Fuse or the QoL changed; DiamondSoul on with the mod off is byte-identical; generateCombined gives _(ds), the spoiler line and only allocation plus marker-table diffs; for Headhunter, an IPS patch on a gate site gives DIAMOND_PRECHECK; one emulator smoke run per mod.
- npx vitest run tests/diamond-templates.test.ts tests/diamond-ui.test.ts: pass (45/45 together with my two suites).
- node tools/build-diamond.mjs --check: 'DiamondSoul templates are up to date' (11 modules). --check-hashes: match.
- node tools/re/diamond/ds-alloc-check.mjs (AOS_ROM): OK, no conflicts. The gate sites, their EXPECT bytes and both trampolines are checked.
- npx vite build: ok. PUBLIC_BUILD=1 npx vite build: ok. npm run build:public: refuses (exit 1, missing permissions), as required.
- Shared suites, failing for reasons outside these two mods: tests/diamond-framework.test.ts: the test-status agreement test fails on chaosDvd, chaosDesperation, roomEffects, deathSickles and weaponPerKill (their mod files say implemented, their status rows do not). Its stand-in engine block runs out of memory: an expect(r.rom).toBe(rom) on 8 MiB arrays fails because chaosDvd is now implemented, and the diff exhausts the heap. tests/diamond-pipeline.test.ts golden tests fail because allUnimplemented() switches on those same mods. My two rows are consistent.
- Emulator suites: node tools/emu/scripts/juliusTwin-smoke.mjs --dir <scratchpad>/jt passes 5/5 ROMs (34 checks each in twin mode, 9 in refill mode). node tools/emu/scripts/doubleHeadhunter-smoke.mjs --dir <scratchpad>/dh passes 6/6 ROMs (27 or 28 checks each, 10 for the nogate variant).

## Contract changes
- src/core/diamond/test-status.json: I changed only the juliusTwin and doubleHeadhunter rows (implemented true, status emulator-smoke, a dated note), as the mod-author contract and this task require. Work package H may confirm them.
- src/core/diamond/registry.ts (text only, no codec change), doubleHeadhunter: description 'A second Headhunter joins right after her intro (or, optionally, once the first drops below half her HP) with 70% of her HP in each of her forms (she refills her HP between forms). The fight counts as won only when both are dead: then exactly one orb and one soul appear and the doors open. Each Headhunter still gives her EXP. Experimental: watch for graphics glitches and slowdown.' Change the 'appear' choice labels to start = 'Right after her intro' and below50 = 'When the first drops below half her HP (in her current form)'. copyHpPercent help: 'Share of her HP in this ROM, in each of her forms.'
- src/core/diamond/registry.ts (text only), juliusTwin: append to the description 'The second Julius falls with a short flicker, gives no EXP or items and does not trigger the QoL gear reset; it is never removed in the middle of a Grand Cross.' twinHp help: 'Refill mode: added to his HP once.'
- docs/DIAMONDSOUL.md, sections 8 and 13: extend the mod text with the mechanics above. Section 8 needs the forms, the gate sites and trampolines, that the shelf of heads and the event bit are kept until the last death, EXP per Headhunter, and the copy position 208 or 144/368. Section 13 needs the twin's removal and its unsafe states, the hold rule including 'hooks off releases Julius', and refill = HP plus the amount once. Add the emulator scripts juliusTwin-roms/-smoke and doubleHeadhunter-roms/-smoke with juliusTwin-lib, and their results. Add tests/diamond-juliusTwin.test.ts and tests/diamond-doubleHeadhunter.test.ts to the Verification table. The intro still says every mod is a stub.
- docs/DIAMONDSOUL-DESIGN.md 3.10 and docs/re/diamond/bosses.md 8, Julius findings, VERIFIED in the emulator and by disassembly:
- the on-damaged callback (+0x80) is installed only by JuliusBelmontCreate's var A 0 path, which the intro re-runs on itself at its end (0x080CFDA8 / 0x080CFDC8);
- CheckCollisions calls the callbacks through CallFuncInR3 with r0 = self, r1 = attacker, r2 = hit record, checks them for null and ignores the result;
- state 11 is his hurt/knockback state and enters 0xF0 only when HP <= 0 (0x080D1782 / 0x080D17FA); defeat substate 3 waits for the cutscene helper (long dialogue, about 600 frames of A presses);
- a twin with var A 0 enters straight into its fight, and two Grand Crosses at once render fine.
- docs/DIAMONDSOUL-DESIGN.md 3.11 and docs/re/diamond/bosses.md 5.2, Headhunter findings:
- she fights in forms (+0x18: 1 then 2 then 0). Her damage handler FUN_08083AC4 calls InitializeEnemyFromDNA (HP refilled) at form changes, and only form 0 dies (state 2);
- her intro FUN_08082EA0 keeps its step in +0x14 (4 = done);
- a dead Headhunter sets +0x59 bit 3 right before her reward calls, and UpdateEntities deletes her after that update;
- open question 3 is answered: 0x03002CB0 bit 0x400 is BG2, the shelf of heads behind her; her death also sets 0x02000348 bit 0x40000. The INFERRED claim that the dying instance keeps HP <= 0 until Create_BossOrb is VERIFIED.
- docs/re/diamond/taken-hooks.json: record 0x080D6EFA and 0x080D730A (doubleHeadhunter gate BLs) and the trampolines 0x081075A0 / 0x081075A8 as taken (the framework already listed this bookkeeping).
- tests/diamond-templates.test.ts (bug, not mine to edit): the fixture build runs tools/build-diamond.mjs with --asm-dir, --layout and --out-dir but without --vendor-dir and --stub-dir. It therefore rewrites the real vendor/diamond/availability.json (and vendor-stub/diamond/availability.json) with roomEffects 'placeholder', after which --check fails. Pass --vendor-dir and --stub-dir into the temp dir. Running node tools/build-diamond.mjs restores the correct file; I did that, so the file is now its generated value.
- tests/diamond-framework.test.ts and tests/diamond-pipeline.test.ts (integration step): sync the test-status rows of chaosDvd, chaosDesperation, roomEffects, deathSickles and weaponPerKill with their implemented mod files. Replace expect(r.rom).toBe(rom) with expect(r.rom === rom).toBe(true): a failed toBe on 8 MiB Uint8Arrays makes vitest run out of memory. Update the 'every mod is a stub' assertion at line 499 and the expectedOutputName assertion at line 731 (deathSickles and chaosDvd are now real).
- src-asm/diamond/inc/ds_core.inc (doc only): CORE_HOOKMASK (u16 at core +0x0A) holds the bits of the hooks actually called in the last dispatch. Second Julius relies on it to release Julius when its hook does not run. If the gym's hook-off mask is added to the dispatcher, it must keep skipped hooks out of CORE_HOOKMASK, which the current loop already does.
- docs/EMULATOR-TESTS.md (note): a game frame can straddle the runner's frame boundary (lag frame). Read entity or module state 2 frames after an event such as a spawn or deletion, or a mid-update state can be sampled. Both of my scripts do this.
- package.json (optional): 'emu:julius': 'node tools/emu/scripts/juliusTwin-smoke.mjs' and 'emu:headhunter': 'node tools/emu/scripts/doubleHeadhunter-smoke.mjs'.

## Known gaps
- Not human-tested. Beatability is unknown. The emulator runs force HP through RAM, use god mode, a 9999 max-HP harness and a simple bot. No full-HP fight was played.
- Second Julius: a soft reset, QoL softcore death or reload during the twin phase was not exercised in the emulator. By the code, a freshly created Julius (vanilla callback) resets the phase. Julius mode is skipped on purpose.
- Second Julius: the twin enters with whatever move its AI picks (states 2 or 9 were seen) and has only a white damage flash as an arrival cue, no sound (tuning arriveSound 0). Two simultaneous Grand Crosses are possible; their difficulty is unknown.
- Second Julius: the twin is removed only outside states 1, 8, 9, 12 and 13. Until then it stays at 1 HP and ignores hits, but still attacks (seen once: about 85 frames in state 9).
- Second Julius: if the hooks are switched off while the twin's HP has already run out, the twin stays at 1 HP until the hooks run again. This affects only test builds and the debug kill switch.
- Double Headhunter: each Headhunter, the copy included, still gives her EXP: EnemyCheckDrops in her damage handler is not gated. Without BossLevels the first kill raises the level (6 to 9 at the mid tier); with BossLevels (CopperSoul) the level changes only at the last kill.
- Double Headhunter: her death animation still flickers BG2 (the shelf of heads) at the first death before the module restores it. The copy also builds a second set of her 3 head helpers; no visual problem was seen in the screenshots.
- Double Headhunter: in below50 mode, a single hit that takes the original from above half to dead ends the fight the vanilla way, with no copy. Both Headhunters dying in the same frame is covered by the substate rule but was not exercised in the emulator. QoL softcore and reload in her room were not exercised.
- The shared suites tests/diamond-framework.test.ts and tests/diamond-pipeline.test.ts fail because of other mods' status rows and stale assertions (see contract changes), not because of these mods. The full 12-minute suite was not run.
- Double Balore is still research only. The gate is keyed on Headhunter's id 0x6A and boss bit 4 and would need its own rows for Balore.
