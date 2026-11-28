# emulator

## Summary
Work package H is done. The headless harness is built from the official mGBA source and opens no window. It boots the clean ROM, a Fuse CopperSoul2026 output, a Fuse+QoL CopperSoul output and the hello-hook ROM. On all four it reaches Soma standing, controllable, in the first room, and all checks pass.

**Source and build**
- mGBA 0.10.5 comes from a shallow `git clone` of github.com/mgba-emu/mgba at that tag. GitHub publishes no digest for source archives, so I pinned the commit and tree ids from the GitHub API instead:
  - commit `26b7884bc25a5933960f3cdcd98bac1ae14d42e2`
  - tree `0a66ab6125a449967628ebda7cd69fd2299024ac`
- `build.mjs` checks that HEAD, the tree and a clean working tree match the pins, before and after the build. `--verify-remote` also checks the tag with `git ls-remote`.
- Build mode is mGBA's own "library only" mode: GBA core only, no Qt/SDL/OpenGL, no optional dependencies. It uses CMake 3.31 with VS2022 (cl 19.42), static runtime.
- MSBuild and cl.exe fail on paths over 260 characters, and both the project and scratchpad paths are too long. So the build works in `%TEMP%\claude\aos-mgba` (about 100 MB) and deletes it afterwards, also after an error. That folder is outside the scratchpad, but nothing is left there.
- Installed size is 3.7 MB under `.tools/mgba/0.10.5`: the runner exe, a small SDK (`mgba.lib` plus headers, for fast rebuilds of the runner alone), `BUILD-INFO.json` (pins, SHA-256 of the exe and lib, source hashes) and mGBA's MPL-2.0 licence.
- `build.mjs --check` confirms the installed runner matches the recorded hashes, the pinned commit and the current `aos-runner.c`. `--runner-only` relinks in about 10 s.

**`tools/emu/aos-runner.c` (the C driver)**
- Loads the ROM with mGBA's built-in HLE BIOS (`--bios` is optional). It never reads mGBA's config file, never writes a `.sav` next to the ROM, and can open paths longer than 260 characters.
- Runs from a script file or over stdin/stdout and prints JSON lines: a ready line, one reply per command, and always a final report.
- Commands: run, keys, press, frame timeline, until (run until a RAM condition), read/write/fill/dump RAM, PNG screenshot now or at a set frame, watch, canary/uncanary, DiamondSoul mailbox write with optional wait, raw save/load state, reset, config, clearfail, status, report.
- The status block reads the player entity at 0x020004E4 (update pointer, state, flags, grounded, screen and room x/y, scroll) plus game, menu and input-lock state, room, HP, boss flags, language word, entity-slot high-water marks, and the DiamondSoul magic word and mailbox.
- The watchdog checks after every frame:
  - **crash:** illegal opcode; jump to an unmapped address; CPU Stop with no wake-up; PC outside BIOS/IWRAM/ROM.
  - **hang:** no VBlankIntrWait/IntrWait/Halt for K frames; game frame counter 0x02000000 frozen for K frames; the same non-BIOS PC at the end of K frames. K defaults to 180.
  - **reset:** SoftReset or RegisterRamReset after boot, or the frame counter going back.
  - **canary:** a watched RAM byte changed.
- Logs are grouped by message type with counts, because vanilla AoS logs thousands of identical harmless errors per run.

**`tools/emu/run.mjs`, `smoke.mjs` and the canned scripts**
- `run.mjs` has an `AosEmu` class with one method per command and a CLI for the scenarios. It also converts PNG savestates saved by the mGBA GUI into the raw format the runner loads. That round trip is byte-identical on a PNG state I built in mGBA's format and gives the same machine state.
- `smoke.mjs` runs every ROM against every scenario, one fresh runner each, and writes a JSON summary.
- Scenarios in `tools/emu/scripts/`:
  - **boot-to-title**
  - **new-game:** waits on RAM state, not fixed frame counts, so the same script works on clean, Fuse, QoL and DiamondSoul ROMs.
  - **control-check:** first-room checks and RIGHT/LEFT movement. `--ds-canary` also reports whether the game touches DiamondSoul RAM.
  - **hello-hook**
  - **gym `<boss>` / gym `--direct`** (see below).
  - **watchdog-selftest:** injects six faults into emulated RAM and confirms each is detected.
  - **timeline** replay from a JSON file, with an example.

**Boss gym hook**
- `gym <boss> --tier ...` writes the DiamondSoul mailbox at 0x0203F0F0 (boss index in design order, loadout tier) and waits for the ROM to clear the command byte. On a ROM without a DiamondSoul test build it reports `supported: false`.
- `gym --direct --sector --room --x --y` uses Fuse's telestart RAM recipe instead. This is verified: `--sector 0 --room 9 --x 464 --y 1440` puts Soma in Creaking Skull's antechamber next to the boss door. Use it to calibrate the per-boss door positions until the framework exists.

**Findings for DiamondSoul (design §9)**
- **Item 1, hello-world hook, now verified in an emulator:**
  - the counter at 0x0203F000 rose by exactly 120 in 120 in-game frames;
  - it rose by 0 in 60 frames with the pause menu open;
  - holding L+R refilled HP from 10 to 320.
- **DiamondSoul RAM at boot:** the game zeroes 0x0203F000–0x0203F7FF before the title on all ROMs. This answers aos-kb open question 3 for that range.
- **Item 2, partly verified:** a canary on the DiamondSoul RAM block, set at the title, stayed intact through the whole opening on the clean, Fuse and Fuse+QoL ROMs. The language word stayed 1.
- Boot-flow details (game states, title timing, pause and soft-reset controls) are in `docs/EMULATOR-TESTS.md`.

**Documentation:** `docs/EMULATOR-TESTS.md` covers the build and its provenance, the command protocol, watchdog semantics, the driver and scenarios, the boot flow, the mailbox contract, savestates, these results, known gaps and integration notes.

## Emulator
All runs used mGBA 0.10.5 with the HLE BIOS, through the console-only aos-runner.exe started with windowsHide. No window opened.

ROMs, all kept only in the scratchpad:
- clean USA ROM, CRC32 35536183;
- Fuse CopperSoul2026 seed 424242 (tools/re/fuse-headless.js --engine direct), CRC32 2BDB7796;
- the same Fuse output after the QoL CopperSoul preset (tools/re/qol-headless.js), CRC32 59AFF324;
- scratchpad/ds-hello/hello-hook-test.gba, CRC32 1604261E.

Boot flow seen on the clean ROM (game state 0x02000010, input lock 0x0200001B):
- frame 14: state 12, licence screen; frame 155: Konami logo and eclipse; frame 431: state 1, title.
- The title accepts input from about frame 1500; earlier single presses are ignored.
- State 2 is the file select: A, A, then START at name entry (empty name).
- In game (state 4), A advances the opening dialogue. Soma is controllable at frames 4059-4119.

On every ROM, Soma is in room 0:0 (0x0850EF9C, the pointer the ROM itself gives for sector 0 room 0):
- player entity 0x020004E4: update 0x0801B0D9, state 0, grounded, screen (120,143), room (168,703);
- HP 320/320;
- RIGHT for 40 frames moves him +63 px, LEFT -63 px;
- language word 1;
- entity-slot high-water 17-18 of 46 room slots and 63-71 of 135 particle slots.

Fuse and Fuse+QoL show starting weapon 50 and the Fuse major counter on the HUD.

Other observations:
- The DiamondSoul RAM block 0x0203F000-0x0203F7FF is zeroed by the game at boot. A canary set at the title stayed intact through the whole opening on the clean, Fuse and Fuse+QoL ROMs.
- Hello-hook: its counter starts at the first frame of game state 4, then behaves as in the summary: +120 in 120 frames, frozen while paused, L+R refills HP.
- Pause opens with START (menu state 6) and closes with B. Soft reset is SELECT+START held, then A+B; all four at once opens the map.
- The game calls VBlankIntrWait once per game frame.
- Vanilla AoS logs harmless emulator errors on every frame (writes through a null pointer, BIOS reads, video register 0x04E). The runner counts them and does not treat them as failures.

Proof screenshots are in scratchpad/emu/; proof-montage.png shows the title, control in all four ROM types, and the gym teleport.

## Tests
- node tools/emu/build.mjs --verify-remote  -> remote tag matches pin; fresh clone verified (commit/tree/clean); libmgba + aos-runner built and installed (3.7 MiB); work dir (88 MiB) deleted
- node tools/emu/build.mjs --runner-only  -> relink against kept SDK in about 7 s, work dir deleted (after fixing a MAX_PATH failure by building from short staged copies)
- node tools/emu/build.mjs --check  -> {ok:true, problems:[]} (exe hash = BUILD-INFO, reports pinned mGBA commit, built from current aos-runner.c)
- node tools/emu/smoke.mjs --rom <clean> --rom <fuse-cs2026-424242.gba> --rom <hello-hook-test.gba> --scenario boot-to-title --scenario control-check --scenario watchdog-selftest --ds-canary  -> PASS 9/9 cells, 37 s total, 536-1072 fps
- node tools/emu/smoke.mjs --rom <fuse-cs2026-424242-qol-coppersoul.gba> --scenario boot-to-title --scenario control-check --ds-canary  -> PASS 2/2 (all 10 control checks true, DS RAM canary intact)
- node tools/emu/run.mjs hello-hook --rom <hello-hook-test.gba>  -> pass: signature DSOUL, hook ptr 0x087B0019, counter +120/120 frames, +0 while paused, HP 10 -> 320 with L+R, rest of DS RAM untouched, language word != 2
- node tools/emu/run.mjs watchdog-selftest (clean, Fuse, hello)  -> hang@120f, stuck-pc@121f (exact PC 0x0203F7F0), illegal-opcode@1f, invalid-jump@1f, soft-reset@2f, canary@1f: all detected
- node tools/emu/run.mjs gym --direct --sector 0 --room 9 --x 464 --y 1440  -> pass, room 0x0850F4F4, Soma at room (464,1454) next to the Creaking Skull door
- node tools/emu/run.mjs gym death --tier mid --rom <fuse>  -> supported:false (mailbox not consumed; expected without a DS test build)
- node tools/emu/run.mjs timeline tools/emu/scripts/examples/boot-title.timeline.json  -> pass (game state 2 after A at frame 1500; language word 1)
- node tools/emu/run.mjs new-game --rom <fuse> --save-state fuse-control.state  -> pass; raw state 430,144 B
- scratchpad emu/pngstate-test.mjs: PNG savestate synthesized in mGBA's _savePNGState format -> pngStateToRaw round trip byte-identical; loading raw vs PNG gives identical room/pos/HP/fc/RAM CRC, also after 30 frames
- aos-runner --script exercising every command (echo, config, keys, run, fill, readbytes, writebytes, read, write, dump, until, watch, canary, mailbox, savestate, loadstate, uncanary, reset, status, press, timeline, screenshot, error paths, report) -> all ok, errors reported as ok:false, exit 0
- No src/ or tests/ files touched; tsconfig includes only src/tests/vite.config.ts and vitest only tests/**/*.test.ts, so tsc/vitest/vite builds are unaffected (not re-run for that reason)

## Contract changes
- DiamondSoul mailbox at 0x0203F0F0 (design §4.3), as the harness assumes it: u8 command, u8 arg0, u16 arg1, u32 arg2. The harness writes the arguments first and the command byte last, between frames. The ROM clears the command byte when it accepts the command; the harness reports this as `consumed`. After `gym`, the harness waits until Soma is controllable again.
- PROVISIONAL mailbox command numbers in tools/emu/run.mjs `DS_MAILBOX_COMMANDS`: gym=1 (arg0 = boss index in DsBoss order creakingSkull 0 … chaos 10; arg1 = tier early 0 / mid 1 / late 2 / weak 3), bossHp=2 (arg1), toggle=3 (arg0 = mod bit), dvdSpeed=4 (arg2, 16.16 px/frame), fakeKill=5, god=6 (arg0). The framework's src-asm/diamond/debug/mailbox.asm should adopt these, or the table in run.mjs must change together with it.
- Suggested for the integration step (shared files, not edited here): package.json scripts `emu:build` = `node tools/emu/build.mjs`, `emu:check` = `node tools/emu/build.mjs --check`, `emu:smoke` = `node tools/emu/smoke.mjs`. Optional vitest suite: import `smoke()` from tools/emu/smoke.mjs and skip when .tools/mgba/0.10.5/bin/aos-runner.exe or AOS_ROM is missing.
- Suggested doc updates (shared files, not edited here). In docs/re/diamond/test-strategy.md §3 and DIAMONDSOUL-DESIGN §4.7: tier B now exists; point to docs/EMULATOR-TESTS.md. In DIAMONDSOUL-DESIGN §9: item 1 is verified, item 2 is partly verified (DS RAM untouched through the opening, language word 1), and the teleport recipe is verified. In aos-kb.md: open question 3 is answered for 0x0203F000-0x0203F7FF (zeroed at boot).
- Environment note: build.mjs reads AOS_CMAKE, not CMAKE. Windows environment variable names ignore case, and this machine already has `Cmake=C:\Program Files\CMake\bin`.

## Known gaps
- The boss gym needs the DiamondSoul test-build mailbox code. Until it exists, `gym <boss>` reports supported:false. `gym --direct` (Fuse telestart recipe) works now and is the calibration path for the per-boss door positions.
- Only the opening of a new game was played: boot, title, file select, opening event, first-room control. Long sessions through many rooms and boss fights, and the DS RAM canary over a long session, come with the gym.
- PNG savestates from the mGBA GUI: the conversion is verified only against a state I synthesized in mGBA's format. No state saved by the GUI itself was available.
- Hang detection is tuned to AoS: VBlankIntrWait once per frame, frame counter at 0x02000000, and the same non-BIOS PC at a frame end. `--no-aos` turns off the AoS probes and the frame-counter check for other ROMs; the other two hang checks stay on.
- A full build needs git, network access to GitHub and VS2022, and a short work directory (default %TEMP%\claude\aos-mgba, outside the scratchpad, deleted after every build) because of the MAX_PATH limit. `--runner-only` rebuilds need no network.
- Screenshots are uncompressed PNGs, about 115 KB each, because the runner links no zlib.
- Not tested: `--bios` with a real GBA BIOS (none available), and whether a soft reset also clears the DS RAM block.
- The example timeline is brittle by nature: the title ignores input until about frame 1500. The scenario scripts wait on RAM state instead of fixed frames.
