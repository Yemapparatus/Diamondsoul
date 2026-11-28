# mod-swarms

## Summary
The swarm director and the Great Armor, Big Golem and Legion challenges are done and smoke-tested in the emulator. None is human-tested yet. All four mods now have `implemented: true` in their code and in `test-status.json`.

**What a swarm does in the game**
Once the boss fight is running and the boss is really up, the module waits 120 frames. Then it places one vanilla spawner: Ghosts, Winged Skeletons, or blue or yellow Medusa Heads.
- **Cap and slots:** it never allows more children than the set number alive. It pauses spawning whenever free room slots would drop to the reserve.
- **At the kill:** it stops 8 frames after the boss's last live entity is gone, or as soon as the boss counts as defeated. It deletes the swarm and the spawner and frees the room palette it took.
- **Bosses:** Creaking Skull and Manticore go through Boss swarms. Great Armor, Big Golem and Legion go through their own challenges.

**Graphics safety**
Fuse's own fix is for the player's attacks, not enemies, so these checks are new:
- **Palette:** the kind's colors must already be loaded in the room, or one of the four palette entries must be free. Otherwise there is no swarm for that visit. The Ghost and Medusa loaders don't check this themselves and would show wrong colors.
- **Graphics memory:** the swarm's one-slot graphic is loaded at the top of OBJ VRAM, in the same way the game loads the player's graphics. It never splits the aligned 4-slot blocks that big graphics need, and children share it. In every fight it landed in slot 13.
- **Enemy check:** the engine reads each kind's graphics and palette from the final ROM. It refuses a ROM where another patch changed those enemies.

**Settings and output**
- **Parameters:** exactly as the registry declares; I made no registry changes.
- **Rolls:** "Random kind" is rolled per seed and per boss from the swarms mod's own random stream. With the test switch for "roll the kind again on every entry", the ROM picks per entry instead.
- **Spoiler:** one line spells out every roll, count, reserve and switch.
- **Challenges:** the three challenges have no code of their own. Their arena effect is written by the room-effects module, and a public build leaves only that part out, with a warning.

**Bug found and fixed in the emulator**
The core restarts its "epoch" after any pause of 120 frames or more: the pause menu, a soul-get or level-up message box, or a long boss-intro freeze. My first version treated every epoch change as a new room visit.
- **What went wrong:** after a 2-second pause, the director lost track of its spawner and placed a second one. The leftover spawner survived the stop.
- **Fix:** in the same room, the visit continues while our spawner is still in its slot. As a safeguard, an existing spawner of the same kind is adopted instead of placing another.
- **Check:** the smoke test now pauses for 200 frames in every fight. The old build fails that check and the fixed build passes it.

**Allocation**
- **Writes:** only the swarm slot (1644 bytes at 0x087B3000), hook 2, the core with its two sites, the header and the credits.
- **RAM:** `0x0203F240` plus the core's spawn record for uid 0x3F.
- **Checks:** no vanilla site of its own. `ds-alloc-check` and `build-diamond --check` both pass.

## Emulator
Headless mGBA 0.10.5 (`aos-runner.exe`, HLE BIOS, no window). ROMs were built by `tools/emu/scripts/swarms-roms.mjs` through the project's TypeScript code and kept in `scratchpad/swarms/`. Screenshots and one montage per ROM are in `scratchpad/ds-shots/swarms/<rom>/`.

**ROMs**
- Clean ROM with Ghosts, Winged Skeletons, blue Medusa and yellow Medusa on all five swarm bosses.
- Shipped defaults (random kinds; Great Armor and Big Golem windy-or-bouncy).
- Random with windy, random with bouncy, yellow Medusa with clear off, and the per-entry test switch.
- CopperSoul2026 + QoL seeds 424242 and 777 (area rando, dead-end boss shuffle, enemy rando).
- Fuse DoorAllBosses 9999 (door rando).
- Fuse AreaExpert 4242 (unlimited enemy shuffle, random enemy stats, no levelling).

**Each fight**
New game, god mode, gym to the antechamber, walk in, 1800 fight frames with walking and jumping, a 200-frame pause, then test HP 1 and an attack bot until the orb. Every frame is sampled, and an independent count of room slots does not trust the module's own counters.

**Result: 60/60 fights pass every check**
- **Spawning:** the spawner appeared only after the warm-up (Legion spawned about 950 to 1155 frames in, after its long intro).
- **Limits:** children never went over the cap (3, Legion 2), and none was born when free slots were at or below the reserve. Free slots never fell below 21.
- **Graphics:** every child's palette index pointed at the kind's own colors. The graphics sat in slot 13 every time. The screenshots show correct sprites in every fight, also under Fuse's renamed enemies and the windy and bouncy arenas.
- **Bosses and pause:** the boss stayed up for the whole fight phase. There was never more than one spawner, and the pause kept the same one.
- **At the kill:** the module stopped within 2 frames of the defeat, or 8 frames after Legion's core died (its orb comes about 280 frames later). Children were cleared, or with clear off none were born after the stop. The palette was freed, and BossFlags and the orb came normally.

**Other runs**
- Per-entry roll: 8 out of 8 visits match the PRNG model.
- Real-damage fights without the test-HP shortcut: all five bosses stayed up throughout, so there is no early stop. Legion took 6000 frames: the swarm stayed at 2 or fewer and stopped 8 frames after the core died.
- Manticore: the palette is freed with clear on and kept with clear off. Its post-fight enemies did not appear within 900 frames of the defeat, so they load only on the next entry and the swarm cannot affect them.

**Failures seen along the way (test-harness problems, not the module)**
- AreaExpert 4242 Legion: Soma died at level 1 to a hit above max HP, which gets past god mode, and the game went back to the title. The harness now holds HP at 9999.
- CopperSoul2026 seed 777 Legion: Fuse gave Legion the Skeleton soul, and its soul-get box waited for a button forever. My bot only pressed A when Soma was not controllable, and the menu state stays 1 during that box. The harness now presses A whenever the core's tick counter stalls.

**Not exercised:** the refusal paths (no palette, no VRAM, no slots) and the respawn path after a lost spawner; none was needed in any fight.

## Tests
- npx tsc -p tsconfig.json --noEmit: no errors
- AOS_ROM=... npx vitest run tests/diamond-swarms.test.ts: 21/21 passed (about 60 s). Covers: layout, PRNG model, template holes, rolls, option head, synthetic engine, refusals, real ROM with the clean ROM and 4 pipeline outputs, byte-identity when off, palette mod, and one live emulator fight
- node tools/build-diamond.mjs --check: templates up to date
- AOS_ROM=... node tools/re/diamond/ds-alloc-check.mjs: OK, no conflicts
- npx vite build and PUBLIC_BUILD=1 npx vite build: both build; npm run build:public refuses (permissions not recorded), as required
- tests/diamond-ui.test.ts passed when run with the others
- tests/diamond-framework.test.ts fails on chaosDvd: its code says implemented but test-status.json still says false. That test stops at the first mismatch, and in one case vitest runs out of memory diffing two 8 MB ROMs in that failing assertion. Neither is from my mods; my four rows agree
- tests/diamond-templates.test.ts and tests/diamond-roomEffects.test.ts failed in one run only because the templates test's fixture build overwrote vendor/diamond/availability.json with 'placeholder'. I restored it with node tools/build-diamond.mjs; see contractChanges
- Emulator: node tools/emu/scripts/swarms-smoke.mjs over 12 ROMs: 60/60 fights pass; the emulator reports ok for every ROM; at most 27 of 46 room slots and 77 of 135 particle slots
- Emulator: swarms-smoke.mjs --per-entry 8: all 8 visits pick exactly the kind the PRNG model predicts, and all four kinds appeared

## Contract changes
- src/core/diamond/test-status.json: I changed only the rows swarms, greatArmor, bigGolem and legion: implemented true, status emulator-smoke, with notes. The challenge notes say the arena-effect part is verified by the roomEffects module's own smoke test. Please confirm, or reset the status if work package H owns that column.
- tests/diamond-templates.test.ts: bug. The fixture build ('a fixture module builds with every relocation kind') passes --asm-dir/--layout/--out-dir but no vendor or stub dirs, so tools/build-diamond.mjs overwrites the real vendor/diamond/availability.json with roomEffects: 'placeholder'. After that, --check and the roomEffects test fail. Fix: pass --vendor-dir and --stub-dir pointing into the temp dir, or have build-diamond.mjs skip the availability files when --asm-dir is given. I restored the file with `node tools/build-diamond.mjs`, which changed only availability.json.
- Core (src-asm/diamond/inc/ds_core.inc, CORE_EPOCH comment, plus DIAMONDSOUL.md 'Runtime core'): verified in the emulator that the epoch also bumps after the pause menu (2 s or more), a soul-get or level-up message box, or a long intro freeze, not only on reload or soft reset. Modules that drop their state on a new epoch alone misbehave after a pause; the swarm director had exactly this bug. chaosDvd says 'a new core epoch ... forget every core', so its owner should check. Optional: a separate counter that counts only reloads and soft resets (GameTime or FrameCounter going back).
- docs/DIAMONDSOUL.md (not mine): in sections 5, 6, 7 and 10 add how the swarm works (spawn after the warm-up once the fight runs and the boss is up; cap, reserve, palette and VRAM checks; stop and clear at the killing blow; palette freed; adopt rather than duplicate after a pause) and the emulator results (60/60 over 12 ROMs, per-entry roll matches the PRNG model). In the intro, 'every mod is still a stub' is now outdated. Verification table: add tests/diamond-swarms.test.ts and tools/emu/scripts/swarms-smoke.mjs / swarms-roms.mjs. Allocation map: swarms = 1644 B at 0x087B3000, frame hook 2, RAM 0x0203F240 (0x20) + the uid 0x3F spawn record at 0x0203F2C4.
- docs/EMULATOR-TESTS.md (harness notes for every smoke script): a soul-get or level-up message box freezes entities with MenuState 1 and input lock 0, so inControl() does not see it and a bot must press A when the core tick counter (0x0203F01C) stops. God mode does not stop a single hit above max HP (seen with AreaExpert at level 1); the swarm smoke holds max HP and HP at 9999. In-room boss palettes and VRAM seen: Great Armor's room has 15 entities with id 0x3C and 1 live; Manticore's room already holds 2 palettes (0x0820A4D0/0, 0x08266408/0); Legion fights have no free aligned 4-slot run even before the swarm.
- docs/re/diamond/bosses.md / aos-kb.md (facts checked by disassembly and in the emulator): LoadOBJTilesGfx(gfx, flags): flags != 0 searches high to low (FUN_0803DAB4), bits 0-15 set the copy mode, bits 16-23 are a marker stored in the loaded-graphics entry, and room change (0x0800FC70) frees every entry with marker 0. The Ghost spawner loads nothing; the Winged Skeleton and Medusa spawners load their graphics and palette at create; Ghost (FUN_0808A1AC), Winged Skeleton and Medusa (FUN_08093B68) store LoadPalette's result unchecked. UpdateEntities deletes an entity with +0x59 & 8 after its update. Legion's parts keep their parent at +0x10, and Legion's death state 2.0 waits until its rotation angle (buffer+4 & 0x7FFF) is at most 0x7FF. Manticore's post-fight O0A enemies appear only on the next entry. Ghost children spawn in random spots on screen at least 48 px from Soma; Winged Skeleton and Medusa children at the screen edges.
- src/core/diamond/registry.ts (optional, append only): the fixed tuning in SW_TUNING (spawns per visit 3, boss check on, frames without the boss 8, top-of-VRAM pre-load on, palette release on, lowest preferred slot 12, free 4-slot blocks to keep 1) could become test-only parameters of Boss swarms if the user wants to vary them. The swarms description could also say that the swarm waits until the boss is up (asleep Great Armor, intros).
- src/core/diamond/registry.ts (observation): the challenges' credits list Xanthus even when their arena effect is off, because the engine credits def.credits for every applied mod.
- package.json (optional): "emu:swarms": "node tools/emu/scripts/swarms-smoke.mjs" and "emu:swarms-roms": "node tools/emu/scripts/swarms-roms.mjs".
- tools/emu/scripts/swarms-lib.mjs imports gymTo, enterFight, entitiesOf and safeOutDir from roomEffects-lib.mjs and montage from chaosDvd-lib.mjs, both other agents' files. If their exports change, swarms-lib needs the same change.

## Known gaps
- Nothing is human-tested. Every emulator kill used the gym's test HP (boss at 1 HP) plus a simple attack bot, with Soma held at 9999 HP and god mode; how hard the swarms are for a person is unmeasured. Real-damage fights ran once per boss, as a manual probe, not as part of the matrix.
- The refusal and retry paths were never needed in any fight, so they were checked only by code reading: no free palette, no VRAM, too few room slots, Load_Entity refusing the spawner (possible with Fuse's pickup reserve under enemy rando), and a lost spawner being placed again (at most 3 per visit). The design's worry that a spawner is removed off-camera never happened.
- Cleared children are deleted outright, with no death effect.
- The vanilla spawners use the game's own random numbers (Rand & 0x1F), so a swarm fight consumes RNG differently from vanilla (drops and AI timing). The module itself never touches the game's RNG.
- Per-entry test switch: the kind is rolled per visit. A visit that is still waiting keeps its kind through a reload or long pause in the same room; only a new room starts a new roll.
- For Great Armor and Big Golem, the arena effect itself (wind and bounce behaviour) was not checked by my smoke test, only that swarm plus windy or bouncy runs cleanly. That is the roomEffects module's own smoke test.
- With clear on defeat off, the leftover children stay until killed. Their palette stays taken for the rest of the visit, which is harmless because post-fight room enemies load only on the next entry (seen at Manticore).
- Legion fights already have no free aligned 4-slot block in OBJ VRAM before the swarm. The swarm sits in slot 13 and does not make that worse, but nothing frees memory for large player attacks there.
- SW_TUNING is fixed in the engine and not exposed in the UI.
- tests/diamond-framework.test.ts still fails because of other agents' mods: chaosDvd's code and test-status.json disagree, and an old assertion expects every mod to be a stub. The integration step should update it.
