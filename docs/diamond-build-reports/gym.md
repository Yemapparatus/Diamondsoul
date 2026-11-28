# gym

## Summary
Work package G is done. The DEBUG boss gym is implemented and passed the emulator tests: all 48 boss targets on four different ROMs.

**ROM code** (`src-asm/diamond/gym/gym.asm`, 2,260 bytes in the gym slot `0x087B8000`, frame hook 0, our own code). Its template is in `src/engines/diamond/templates/gym.json` with 37 holes. The self-check passes and `--check` is up to date.
- **L+R chord:** hold L+R for 30 frames; a sound plays and the target's name pops up. While holding:
  - Left/Right step through 12 targets (the 11 bosses plus the Chaos core); missing ones are skipped.
  - Down: go.
  - Up: during a fight, every entity of the room's boss drops to its test HP.
  - A: refill HP/MP.
  - B: switches the other hooks off and on.
- **Down refuses** (error sound) during a boss fight, while input is forced, during an event, door transition or weapon swing, when Soma is dead, and in Julius mode.
- **What a go does:**
  1. Sets BossFlags for the target's stage: early none, mid 0x9C00, late 0x9C72 (every pre-Graham boss, so the QoL "all bosses" door opens). Chaos also gets Graham and Julius beaten. The target's own bit is cleared.
  2. Applies the loadout: `Init_Player_Stats`, XP, then `Player_Level_Up` until it gains nothing (so Fuse's levelexp applies). Then souls (ownership nibble plus equip), ability souls (owned plus exact active mask), then armor, accessory and weapon through `EquipInitialItems`.
  3. Refills HP/MP and bumps the core epoch.
  4. Teleports the way the game's own warps do: TeleportPlayer fields, then `FUN_08011AD0(0x02000060)`.
- **Other features:** god mode, and an auto teleport on a new game (it fires after 30 controllable frames; loading a save never triggers it).
- **RAM mailbox** at `0x0203F0F0`, keeping the harness's numbers:
  - 1 gym, 2 bossHp, 3 toggle, 4 dvdSpeed, 5 fakeKill, 6 god, 7 refill, 8 bossFlags, 9 warp.
  - Every command is consumed. The result block is at `0x0203F0F8`: command, result code 0-9, count, frame.
  - There is a status byte per hook at `0x0203F0E0+i`.

**Engine** (`src/engines/diamond/mods/gym.ts`, `implemented: true`). Targets are computed from the final ROM:
- **Boss room:** the boss enemy with var A ≠ 0. For Chaos, var B 0 is phase 1 and var B 1 is the core.
- **Antechamber:** a door record into the boss room plus a boss door (special object 2, var A 0) that guards that record (same cell row, at its edge or inside its cell). A door with the boss's own var B wins over another boss's door.
- **Placement:** Soma stands 40 px from the door, on the side away from the record's cell. Closer than 28 px, the door locks.
- **Fallbacks:** inside the boss room beside its own var-A-1 door on the boss's floor (Julius, and Fuse door rando), then the bare door record.
- **Chaos:** the game's own warp and hand-over positions.

**Teleport fields, worked out in the emulator.** `0x020003FC/FE` is the camera (scroll) position, not the player's. `0x02000400/02` is the player's screen position. Fuse's telestart recipe (camera = target position) fails in some rooms:
- the boss door ends up off its collision;
- Soma is pushed into a wall;
- the room transition never ends.

So the gym uses a camera the game itself uses for that room (a door record's destination camera that shows the spot), or the cell grid. Soma appears 48 px above the door's y and drops to the floor.

**Loadouts:**

| Tier | Level | Weapon | Armor | Red / blue soul | Ability souls |
|---|---|---|---|---|---|
| early | 3 | Claymore | Leather Plate | kept / none | kept |
| mid | 6 | Osafune | Iron Plate | Axe Armor / Black Panther | Skeleton Blaze, Malphas |
| late | 7 | Balmung | Silver Plate | Valkyrie / Black Panther | 5 movement souls |
| weak | 1 | Knife | Casual Clothes | none / none | none |

- The tier follows the target's stage, or the `loadout` parameter / mailbox picks one.
- Under BossLevels6 the level comes from the boss flags: early 1, mid 3, late 7.
- The pause menu confirmed the soul id mapping (Valkyrie, Black Panther) and EXP 1624 at level 7.

**Test HP:** 50. When those mods are on in the same build, Julius gets the Second Julius threshold + 50 and the Chaos core gets the desperation threshold + 50.

**Labelling:** the spoiler lists the controls, every target with room, position and rule, the loadouts and the test HP. The engine adds the TEST BUILD banner and the -DSTEST name. With test options off the gym is ignored, and a ROM with no boss room is refused.

**Tools** (new files only):
- `tools/emu/scripts/gym-roms.mjs` builds test ROMs through the real TypeScript code via Vite's SSR loader and refuses any output directory inside the project.
- `tools/emu/scripts/gym-matrix.mjs` runs every target: teleport, walk through the door (jumping where the door sits one step up), wait for the fight bit and a live boss, bossHp, screenshots.
- `tools/emu/scripts/gym-chord.mjs` plays the pad controls, or checks the auto teleport.

**Docs:** the gym row and the whole "Testing with the boss gym" section of `docs/DIAMONDSOUL.md` are rewritten (building, chord, target rules with the vanilla table, loadouts and flags, mailbox and RAM, scripts, results, known gaps).

**Status:** `test-status.json` gym row set to `implemented: true` and `emulator-smoke`, with a note.

## Emulator
Everything ran in the headless runner (.tools/mgba/0.10.5/bin/aos-runner.exe, HLE BIOS, windowsHide). No window opened. ROMs, screenshots and JSON reports are all in scratchpad/gym/ (about 63 MB in total).

**gym-matrix.mjs, all 12 targets on each ROM.** Each target: one new-game savestate, mailbox gym with the stage tier, room and position checked, loadout, walk through the boss door, fight bit plus a live boss entity, 300 frames of the fight, bossHp 0, screenshots.

| ROM | Result |
|---|---|
| Vanilla map (clean ROM + DiamondSoul only) | 12/12 PASS |
| CopperSoul2026 + QoL seed 424242 (area rando + dead-end boss shuffle) | 12/12 PASS |
| CopperSoul2026 + QoL seed 777 | 12/12 PASS |
| Fuse DoorAllBosses seed 9999 (door rando) | 12/12 PASS |

- **Where the shuffle put the bosses:** in seed 424242, Great Armor is behind 6:19, Big Golem behind 8:5, Headhunter behind 2:16, Death behind 3:15, Legion behind 4:6 and Balore behind 7:36.
- **Door rando seed:** 7 bosses are reached inside their room, Headhunter and Legion by door record, Graham by its door.
- **Watchdog:** no event of any kind. At most 21 of 46 room slots and 76 of 135 particle slots were used.
- **Graham's fight** starts after his dialogue (924 frames).

**gym-chord.mjs on the vanilla ROM:** every check passed:
- the chord is not armed at 10 frames and is armed at 40;
- Right ×4 then Left lands on Big Golem, and the name popup shows in the screenshot;
- A refills;
- B writes the mask 0xFFFE, then 0;
- Up outside a fight is refused with code 6;
- Down teleports;
- walking in and then Up in the fight sets Big Golem to 50 HP;
- Down in the fight is refused with code 1.

**Auto teleport** (CopperSoul2026 seed 777, autoTarget death, loadout late, god): after a new game Soma ends up in Death's antechamber 3:15 with no input. The harness's own `run.mjs gym legion --tier mid` now reports supported:true and passes.

**Pause menu screenshot** (late tier): Soul Set shows Valkyrie and Black Panther; Equip shows Balmung and Silver Plate; level 7, EXP 1624.

**Found while calibrating:**
- Boss intros that freeze entities (GlobalFlags 0x80, for example Big Golem's) also stop the DiamondSoul dispatcher, so the chord waits until the intro is over.
- Placing Soma within 28 px of a boss door at room load locks that door.

**Montages** (grid order: Creaking Skull, Manticore, Great Armor, Big Golem / Headhunter, Julius, Death, Legion / Balore, Graham, Chaos, Chaos core):
- scratchpad/gym/gym-vanilla-arrivals.png and gym-vanilla-fights.png;
- scratchpad/gym/gym-cs2026-424242-arrivals.png and gym-cs2026-424242-fights.png.

## Tests
- npx tsc -p tsconfig.json --noEmit: passes.
- node tools/build-diamond.mjs --check: templates up to date (core and gym; gym self-check OK).
- AOS_ROM=... npx vitest run tests/diamond-gym.test.ts: 12 of 12 pass in about 25 s. Covered: asm/engine/harness layout identical; synthetic room map with door, door-any, interior door, inside, record, Chaos and missing targets; option block; engine writes only core, gym, header, credits and the two core sites, plus hook 0 and the test flag; ignored when test is false; refusal without boss rooms; vanilla target table from the real ROM; Fuse CopperSoul2026+QoL seed 424242 through generateCombined (targets follow the shuffle, -DSTEST name, production output byte-identical to DS off); emulator run of 3 targets plus the full chord check (runs only when the runner and AOS_ROM exist).
- AOS_ROM=... npx vitest run tests/diamond-templates.test.ts tests/diamond-ui.test.ts tests/diamond-pipeline.test.ts tests/diamond-share.test.ts: all pass (byte-identity with DS off, and with every still-unimplemented mod on, is unchanged).
- AOS_ROM=... npx vitest run tests/diamond-framework.test.ts: 20 of 21 pass. The expected failure is line 499 (`DIAMOND_ENGINE_DEPS.impls.every((m) => !m.implemented)`, written for 'every mod is a stub today'); the gym is now implemented. See contract changes.
- npx vite build and PUBLIC_BUILD=1 npx vite build: both build. npm run build:public: still refuses (exit 1).
- Full suite (about 12 min) not run; only the diamond-* files above.

## Contract changes
- CORE (`src-asm/diamond/core`), needed for B and the mailbox `toggle`: add a hook-off mask. In `inc/ds_core.inc`: `CORE_HOOKOFF equ 0x24 ; u16 bit i = the dispatcher skips hook i (debug; bit 0, the gym, is never set)`. In `core.asm` `ds_dispatch`, right after `ldr r3,[r4] / cmp r3,0 / beq @@skip` add: `ldr r1,=DS_RAM_CORE / ldrh r1,[r1,CORE_HOOKOFF] / lsr r1,r5 / lsl r1,r1,31 / bmi @@skip`. Then rebuild with `node tools/build-diamond.mjs`. The gym already writes the mask at 0x0203F024; `gym.asm` names it `GYM_CORE_HOOKOFF equ 0x24`, which can then become `CORE_HOOKOFF`. Do not use the existing CORE_KILL for this: when it is set the dispatcher calls no hooks at all, so the gym could never switch it back.
- `tests/diamond-framework.test.ts` line 499: `expect(DIAMOND_ENGINE_DEPS.impls.every((m) => !m.implemented)).toBe(true)` now fails because the gym is implemented. Replace it with e.g. `expect(DIAMOND_ENGINE_DEPS.impls.filter((m) => !dsMod(m.id)!.testOnly).every((m) => !m.implemented)).toBe(true)`, or drop it as mods ship.
- `src/core/diamond/test-status.json`: I changed only the gym row: implemented true, status `emulator-smoke`, with a note. Work package H owns that status column; please confirm or reset it.
- `tools/emu/run.mjs`: the mailbox numbers are now defined by `src-asm/diamond/gym/gym.asm` and `GYM_MAILBOX` in `mods/gym.ts`, so drop the PROVISIONAL comment. Add `refill: 7, bossFlags: 8, warp: 9` to DS_MAILBOX_COMMANDS. Optionally append 'chaosCore' to DS_BOSSES (index 11) so `run.mjs gym chaosCore` works. Optionally append 'stage' to LOADOUT_TIERS in `aos-flow.mjs` (index 4 = the target's stage). `scripts/gym.mjs` could print the result code at 0x0203F0F9: every command is consumed, and a refusal is a code (1 fight, 2 busy, 5 no target, ...), not a command left pending. `tests/diamond-gym.test.ts` checks that the shared numbers and the target order stay equal.
- `docs/EMULATOR-TESTS.md` section 7: the gym now exists and the `gym` scenario passes. Point to `scripts/gym-matrix.mjs`, `gym-chord.mjs` and `gym-roms.mjs`, and to the 48/48 results. Correct the teleport note: Fuse's telestart recipe (camera = position, screen 0) is unreliable in some rooms. Examples: boss door off its collision in 1:2 and 7:36, endless transition in 9:1 and 1:2. Still fine for 0:9 calibration.
- `docs/re/diamond/aos-kb.md` section 5 (facts verified in the emulator and by disassembly):
- the TeleportPlayer fields are 0x020003F8 room, 0x020003FC/FE camera (scroll) x/y, and 0x02000400/02 the player's screen x/y (copied to player +0x42/+0x46 at 0x08011BB4; FUN_0800ECA0 clamps only the camera's cell index);
- door record +0x0A/+0x0C is the destination camera;
- room cells are 256x256 and the lowest camera y is height*256-208;
- a boss door locks when the player is within 28 px of it at creation (BossDoorCreate 0x0804E03C) and opens within 40 px (0x0804E1F0).

`docs/DIAMONDSOUL-DESIGN.md`:
- section 9 item 4 is resolved: per-boss positions are calibrated, and Graham, Julius and both Chaos phases are reachable with no event flags;
- section 4.4 should describe the camera rule and the inside fallback.
- `src-asm/diamond/inc/ds_core.inc` (documentation only), the RAM other modules may use from the gym block:
- 0x0203F0A0 u32 dvdSpeed override (16.16; 0 means use the module's own speed). chaosDvd should read it in test builds.
- 0x0203F0A4 u8 fakeKill counter for weaponPerKill.
- 0x0203F0E0+i: one status byte per hook index, which modules may write for the harness.
- `src/core/diamond/registry.ts` (optional, append only):
- add the choice `{ value: 'chaosCore', label: 'Chaos core (phase 2)' }` to the gym's autoTarget; gym.ts already maps it to target 11;
- the gym description promises that B switches effects off, which is true only after the core change above;
- the loadout tiers are not editable in the card (fixed in GYM_LOADOUTS); add parameters if the user wants that.
- `docs/DIAMONDSOUL.md` outside the gym section (not mine): the intro still says 'every mod is still a stub that writes nothing', and the Verification table could list `tests/diamond-gym.test.ts`.
- `package.json` (optional): `"emu:gym": "node tools/emu/scripts/gym-matrix.mjs"` and `"emu:gym-roms": "node tools/emu/scripts/gym-roms.mjs"`.

## Known gaps
- The B button and the mailbox toggle have no effect until the core reads the hook-off mask (contract change 1). Today B only plays its sound and records the request in RAM.
- Story events were not traced. Graham's throne room and Julius's room play their dialogue as usual. Julius is always reached from inside his room, because the data has no outside boss door for him. Chaos phase 1 starts the moment Soma arrives.
- During a boss intro that freezes the room (GlobalFlags 0x80), the DiamondSoul hooks and the chord pause until the intro ends.
- Loadouts are fixed per tier in mods/gym.ts; the card only picks the tier. With Fuse BossLevels the level follows the boss flags, not the table.
- Not tested: soft reset during a jump, hard mode, Julius mode (refused by design), Double Chaos or eyes options together with the gym, and an IPS/relink mix (the gym is test-only).
- The 'record' fallback position (no boss door object guards the record) is a heuristic: cell edge ± 48 px, y = row*256+160. It passed for Headhunter and Legion on the door-rando seed only.
- Menu sound ids 0xF0-0xF3 were taken from the file-select and name-entry code and could not be heard in the headless runner.
- The vitest emulator test adds about 16 s and runs whenever the runner and AOS_ROM exist. It covers 3 targets plus the chord; the full 12-target matrix is a manual script run.
- tests/diamond-framework.test.ts line 499 fails until the integration step updates it (contract change 2).
