# Window-free emulator tests (`tools/emu`)

A headless test runner built from the **official mGBA source** (0.10.5). It boots a ROM, plays scripted input,
reads and writes RAM, watches for crashes, hangs and resets, and saves PNG screenshots. It never opens a window: there
is no frontend, no audio device, no OpenGL and no input device, so it can run unattended while the user works.

It is tier B of the DiamondSoul test plan (`docs/DIAMONDSOUL-DESIGN.md` 4.7, `docs/re/diamond/test-strategy.md` 3).
It proves that a ROM boots, runs and does not crash, hang or exhaust entity slots, and it checks RAM facts. **It does
not prove that a boss is beatable by a human.** That is tier C: the user plays it.

| Part | File | What it does |
|---|---|---|
| Runner | `tools/emu/aos-runner.c` | small C program linked to libmgba; command protocol over stdin or a script file, JSON out |
| Build | `tools/emu/build.mjs`, `tools/emu/CMakeLists.txt` | fetches and verifies mGBA, builds libmgba and the runner, installs into `.tools/mgba/0.10.5/` (Windows) or `.tools/mgba/0.10.5/<platform>/` (`tools/tool-paths.mjs`) |
| Node driver | `tools/emu/run.mjs` | `AosEmu` class (one method per command), PNG-savestate conversion, scenario CLI, render / sampling settings |
| Emulator slot | `tools/emu/emu-slot.mjs` | the machine-wide `emu` slot every runner takes (section 12.5) |
| Scenarios | `tools/emu/scripts/*.mjs` | boot to title, new game, control check, gym, hello hook, watchdog self-test, timeline replay |
| Matrix | `tools/emu/smoke.mjs`, `tools/emu/check-matrix.mjs`, `tools/emu/jobs.mjs` | every ROM x every scenario, one fresh runner per cell, JSON summary; `npm run check:matrix` (section 12.6) |
| Proofs | `tools/emu/scripts/runner-ab.mjs`, `render-selftest.mjs`, `sampling-equivalence.mjs`, `boot-reuse-check.mjs`, `tools/emu/cache/emu-cache-check.mjs` | the one-time equivalence proofs of the speed-ups (sections 12, 13.5) |
| Caches | `tools/emu/cache/verdict-cache.mjs`, `boot-states.mjs`, `repro.mjs`, `rom-index.mjs`, `common.mjs` | verdict reuse for byte-identical ROMs, post-boot states across runs, repro bundles, the ROM index (section 13) |

## 1. Build

```
export PATH="$PWD/.tools/node:$PATH"
node tools/emu/build.mjs                  # full build, about 1 minute after the clone; deletes its work directory
node tools/emu/build.mjs --check          # the runner run.mjs uses = recorded hashes, pinned commit, current aos-runner.c
node tools/emu/build.mjs --runner-only --install-as <version>   # after editing aos-runner.c (about 10 s)
node tools/emu/build.mjs --runner-only --direct --install-as <version> --work <8.3 short dir>
```

**Runner versions.** A rebuilt runner is installed under a **new** path, `bin/aos-runner-<version>.exe`, where
`<version>` is the `RUNNER_VERSION` of `aos-runner.c` (bump it with every change; `--install-as` refuses an existing
file and a version the exe does not report). `tools/tool-paths.mjs` names the runner `tools/emu/run.mjs` uses in
`RUNNER_BUILD` (run.mjs re-exports it) and is switched to the new version only after the new runner passed its checks
(`runner-ab.mjs`, the watchdog self-test, `render-selftest.mjs`). A process that already started keeps the runner it
loaded, so another agent's emulator run is never pulled onto a half-checked build. The 1.0.0 runner stays at
`bin/aos-runner.exe` (`runner-ab.mjs` and `sampling-equivalence.mjs` compare against it; until 2026-10-25 the tests'
"is the emulator installed" probe looked for it, now every test looks for `RUNNER_BUILD`'s runner, `DEFAULT_RUNNER`).
`BUILD-INFO.json` keeps the 1.0.0 record under `runner` and every versioned build under `runners.<version>`.

`--direct` builds the same runner with `cl` / `link` from the Visual Studio environment (`vcvars64.bat`; `AOS_VCVARS`
overrides) instead of CMake / MSBuild, with the Release flags of `CMakeLists.txt`. It exists for work directories that
are short only as an 8.3 path (an agent's scratch directory): CMake expands 8.3 names and MSBuild then fails beyond
MAX_PATH. `BUILD-INFO.json` records `builtWith` for such builds.

Options: `--verify-remote` also asks GitHub (`git ls-remote`) which commit tag 0.10.5 points to; `--keep` keeps the
work directory; `--work <dir>` moves it. Set `AOS_CMAKE=<cmake.exe>` if CMake is not in `C:\Program Files\CMake`.
(The name is not `CMAKE` because Windows variable names ignore case and this machine already has `Cmake=<bin dir>`.)

**Linux and other platforms** (since 2026-10-25, when the project moved to a Linux machine). The same pinned source and
`CMakeLists.txt`, built with CMake's default generator and compiler (Release) into a folder named for the platform, so
the Windows binaries and their `BUILD-INFO.json` stay as they are. `tools/tool-paths.mjs` holds the layout for every
tool and test:

```
export PATH="$PWD/.tools/node/bin:$PATH"
node tools/emu/build.mjs                  # full build; installs bin/aos-runner-<RUNNER_BUILD> (no extension)
node tools/emu/build.mjs --check
```

* Installed: `.tools/mgba/0.10.5/linux-x64/` with `bin/aos-runner-1.1.0`, `sdk/{lib/libmgba.a,include}`,
  `BUILD-INFO.json` (records `compiler` and `platform` where Windows records `msvc`) and the mGBA licence.
* Without `--install-as` the build installs as `RUNNER_BUILD`: there is no 1.0.0 runner outside Windows, so
  `runner-ab.mjs` and `sampling-equivalence.mjs` (which compare against it) run on Windows only.
* libmgba links only libm and pthreads (mGBA's own `OS_LIB` on Unix); `aos-runner.c` compiles unchanged (its
  non-Windows branches: `strcasecmp`, plain `fopen`).
* `cmake --build` gets `--parallel <half the CPUs>`: make's bare `-j` would start every compile at once.
* `--direct` is the Windows `cl` / `link` build and is refused elsewhere; the work-path length limit applies to Windows
  only.
* Verified on the Linux machine (2026-10-25, GCC 13.3.0, CMake 3.28.3): the full build takes 14 s; `--check` ok; the
  runner (sha256 `01405252…a010`) was built from the same `aos-runner.c` as the Windows 1.1.0 record and reports the
  same version and features; it links only libc and libm. `--runner-only` against the kept SDK compiles and links.
  On the clean ROM, `smoke.mjs` passes `boot-to-title` (title input at frame 911) and `control-check` (4219 frames),
  and `watchdog-selftest` passes all six cases and the 64 read cross-checks. Not compared yet: the emulator matrices
  (`check:matrix`), whose expectations were recorded with the Windows runner.

**Provenance.**

* Source: `git clone --depth 1 --branch 0.10.5 https://github.com/mgba-emu/mgba.git`. Git checks every object hash
  while it clones.
* `build.mjs` then requires:
  * `HEAD` = `26b7884bc25a5933960f3cdcd98bac1ae14d42e2`;
  * tree = `0a66ab6125a449967628ebda7cd69fd2299024ac`;
  * a clean working tree, before and after the build.
* The two ids come from the GitHub API (`git/ref/tags/0.10.5`, commit "CHANGES: Update for 0.10.5", 2025-03-09).
* GitHub publishes no digest for source archives (the 0.10.5 release assets report `digest: null`, except the Switch
  build), so the commit and tree ids are the verifiable reference.
* No prebuilt binary is downloaded.

**Configuration.**

* mGBA's own "library only" mode (`LIBMGBA_ONLY`): `DISABLE_DEPS` and no frontends. That means:
  * no Qt, SDL, OpenGL or epoxy;
  * no zlib, libpng, SQLite, Lua, FFmpeg, LZMA or libzip;
  * no debugger, GDB stub or scripting.
* Only the GBA core (`M_CORE_GB=OFF`), static library.
* Static CRT (`/MT`), Release x64, built with Visual Studio 2022 (cl 19.42) and CMake 3.31.
* The runner is a console-subsystem program. It calls `SetErrorMode` so Windows never shows an error dialog, and
  `run.mjs` starts it with `windowsHide`.

**Short work path.** MSBuild and cl.exe fail on paths longer than 260 characters, and both the repository and the
scratchpad paths are too long. So `build.mjs` works in `<os tmpdir>\claude\aos-mgba`: about 90 MB for the clone and
10 MB for the build. It builds from short copies of `aos-runner.c` and `CMakeLists.txt`, and it deletes the directory
when it finishes, also after an error.

**Installed** (`.tools/` is git-ignored; 4.6 MB):

```
.tools/mgba/0.10.5/bin/aos-runner-1.1.0.exe  the runner run.mjs uses (RUNNER_BUILD; static CRT, no DLLs besides Windows)
.tools/mgba/0.10.5/bin/aos-runner.exe        the 1.0.0 runner (kept: the A/B proofs)
.tools/mgba/0.10.5/sdk/{lib/mgba.lib,include} for --runner-only rebuilds (headers + generated mgba/flags.h)
.tools/mgba/0.10.5/BUILD-INFO.json           pins, SHA-256 of exe and lib, source hashes of aos-runner.c / CMakeLists.txt
.tools/mgba/0.10.5/LICENSE.mGBA-MPL-2.0.txt  mGBA licence (MPL-2.0)
```

mGBA is MPL-2.0. The runner source is ours and contains no mGBA code. Nothing from mGBA is committed or shipped with
the web app: it is a developer tool, like armips.

## 2. What the runner never does

* It never reads mGBA's `config.ini`, because it calls `mCoreInitConfig(core, NULL)` and never `mCoreLoadConfig`.
* It never looks for a BIOS. mGBA's built-in HLE BIOS boots the ROM; `--bios <file>` is optional.
* It never writes a `.sav` next to the ROM. Save memory lives in RAM only, and no autoload function is called (no
  save, patch or cheat autoload).
* It writes only the files that commands name: screenshots, states and dumps. Put them in the scratchpad.
* It never copies the ROM. It reads it into memory with a long-path-safe reader (`\\?\` paths), because mGBA's own
  file layer stops at 260 characters.

## 3. Runner protocol

```
aos-runner --rom <file.gba> (--stdin | --script <file>) [--bios <file>] [--hang-frames K] [--no-aos] [--log all] [--quiet]
aos-runner --version
```

* The first line is `{"type":"ready",...}`: ROM size, CRC32, header title and code, and the HLE flag.
* Every command line then produces exactly one `{"type":"reply","id":n,"cmd":...,"ok":...,"frame":...,"fail":...}`.
  Commands that run frames add `"status"`. With `config render lazy|off` every reply also says `"rendered"`: whether
  the video buffer holds the current frame (absent in `always` mode: the 1.0.0 layout).
* `aos-runner --version` lists the protocol `features` (1.1.0: render, readmulti, step, nostatus, trace,
  runnerstate). With render `always` and none of the new commands, 1.1.0 prints byte-identical replies and reports
  to 1.0.0 except the version string and the timings (section 12.1). A line with more than 256 arguments is refused.
* The last line is always the final `{"type":"report",...}`.
* Exit codes: 0 ok, 2 a watchdog failure happened, 1 usage or load error.
* Numbers are decimal or `0x` hex. `#` starts a comment. Keys are `A B SELECT START RIGHT LEFT UP DOWN R L` joined
  with `+`, or `none`, or `0x` mask.

| Command | Effect |
|---|---|
| `run N [nostatus] [norender]` | run N frames with the held keys and the timeline; `nostatus` leaves out the status block, `norender` does not draw the last frame (lazy mode) |
| `step K\|= N [status] [norender] [ADDR LEN]...` | 1.1.0: hold K (`=` keeps the held keys), run N frames, reply `regions` (hex) of the regions; one round trip for "keys + run + reads" |
| `readmulti ADDR LEN [ADDR LEN]...` | 1.1.0: several regions in one reply (`regions`, hex; at most 0x40000 bytes each, 0x100000 in all) |
| `trace file PATH` / `trace add NAME ADDR LEN [every K]` / `trace count NAME ADDR 8\|16\|32 OP VALUE` / `trace flush` / `trace report` / `trace clear` | 1.1.0: in-runner sampling after every frame (next to the watchdog): `add` appends `{u32 frame, u16 id, u16 0, u32 len, bytes}` records every K frames to the file, `count` counts the frames in which the condition held; `report` / `flush` reply the counters |
| `runnerstate save\|load PATH` | 1.1.0: the runner's own bookkeeping (frame number, watchdog and SWI counts, slot maxima, events, logs, the video buffer) next to a savestate, so a run branched from a saved boot reports the same totals (section 12.4) |
| `keys K` | hold K until changed |
| `press K [hold=6] [release=6]` | hold K for `hold` frames, then release all keys for `release` frames |
| `timeline F K` | from frame F on, hold K (absolute frame numbers since power-on; used by JSON timelines) |
| `until MAX ADDR 8\|16\|32 OP VALUE` | run until `[ADDR] OP VALUE` (`== != < <= > >= & !&`) or MAX frames; reply `met`, `ran` |
| `read ADDR [8\|16\|32]`, `readbytes ADDR LEN` | bus reads (EWRAM is read directly; since 1.1.0 `readbytes` reads EWRAM, IWRAM, palette, VRAM and OAM, without their mirrors, straight from mGBA's memory blocks and writes the hex through a lookup table: the same bytes, 4-6x faster) |
| `write ADDR 8\|16\|32 V`, `writebytes ADDR HEX`, `fill ADDR LEN BYTE` | bus writes |
| `dump ADDR LEN PATH` | raw memory to a file |
| `screenshot PATH [force]`, `shotat F PATH` | PNG of the current frame, or scheduled for frame F (240x160 RGB). With lazy / off rendering a frame that was not drawn is refused unless `force` (the reply then says `stale`) |
| `watch NAME ADDR SIZE` | track a value after every frame: changes, min/max, first 16 changes |
| `canary NAME ADDR LEN HEX [fail\|report]` | fill with a pattern now, compare after every frame |
| `uncanary NAME\|all` | stop checking |
| `mailbox CMD [A0] [A1] [A2] [WAIT]` | write the DiamondSoul debug mailbox (section 7); with WAIT, run until the ROM clears the command byte |
| `savestate PATH`, `loadstate PATH` | raw mGBA states including save memory. `run.mjs` converts GUI PNG states, section 8 |
| `reset` | power cycle |
| `config hang K` | frame-counter and VBlank-wait criteria |
| `config stuck-pc K` | same non-BIOS PC criterion |
| `config stop-on-fail 0\|1` | after a failure, `run` refuses more frames (default 1) |
| `config allow-reset 0\|1` | a soft reset is not a failure |
| `config allow-ewram-exec 0\|1` | PC in EWRAM is not a crash |
| `config aos 0\|1` | AoS RAM probes and frame-counter criteria |
| `config log all\|warn` | log level kept in the report |
| `config fail-shot PATH` | screenshot at the first failure (every frame is drawn while it is set) |
| `config render always\|lazy\|off` | 1.1.0: which frames mGBA's software renderer draws (section 12.2); default `always`, the 1.0.0 behaviour |
| `config frame N` / `config booted 1` | 1.1.0: set the runner's frame number / arm the after-boot reset criteria (for states of another run) |
| `clearfail` | resume after an intended failure (the event list keeps it) |
| `status`, `report`, `echo TEXT`, `quit` | |

**Status block** (`aos`, with the probes on). From `docs/re/diamond/aos-kb.md`:

* frame counter `0x02000000`, game state `0x02000010`, menu state and sub-state `0x02000064/65`, input lock
  `0x0200001B`, keys held, pause flag;
* room pointer `0x02000088`, area and room `0x0200009E/9F`, entity list, game mode, game time;
* HP, MP and their maxima, level, weapon, Julius mode;
* global flags with the boss-fight bit, boss flags, language word `0x020004D0`;
* the **player entity** `0x020004E4`: update pointer, state and sub-state, flag word, grounded (`flags & 0xF == 0`),
  screen x/y (`+0x42/+0x46`), BG1 scroll, room x/y = screen + scroll, velocity and invulnerability;
* room-slot and particle-slot occupancy with high-water marks;
* DiamondSoul magic and mailbox.

**Report.** It contains:

* `result`: `ok`, `crash`, `hang`, `reset` or `canary`, plus `fail`;
* ROM CRC32, frames and fps;
* the watchdog counters, including per-SWI counts;
* slot maxima against the limits (46 room slots, 135 particle slots);
* events (identical consecutive events are merged and counted);
* logs grouped by format string with counts;
* canaries, watches and screenshots;
* with lazy / off rendering or skipped frames: `render` (mode, frames drawn and skipped);
* the final status.

The clean ROM logs some mGBA "game errors" on every frame, from the first second on: `Bad memory Store8:
0x00000000`, `Bad BIOS Load16` and `Invalid video register 0x04E`. These are vanilla behaviour and only counted.

## 4. Watchdog

The runner checks the following after every frame. The first failure is recorded. With `stop-on-fail`, no further
frame runs, but reads, screenshots and the report still work.

| Failure | Signal | Default |
|---|---|---|
| `crash` | illegal opcode (CPU hook); jump to an unmapped address (`coreCrashed` callback + mGBA log); CPU `Stop` with no wake-up source; PC outside BIOS / IWRAM / ROM at a frame end (EWRAM execution only with `allow-ewram-exec`) | on |
| `hang` | no `VBlankIntrWait` / `IntrWait` / `Halt` SWI for K frames (AoS calls `VBlankIntrWait` exactly once per game frame); game frame counter `0x02000000` unchanged for K frames; the same non-BIOS PC at the end of K consecutive frames | K = 180 |
| `reset` | `SoftReset` or (after boot) `RegisterRamReset` SWI; the frame counter going back | on |
| `canary` | a byte of an armed canary changed (mode `fail`) | per canary |

`node tools/emu/run.mjs watchdog-selftest` proves each row. It starts a new game and saves a state, then injects one
fault into emulated RAM per case and expects that case's failure:

| Case | Fault injected | Detected |
|---|---|---|
| hang | the IRQ vector `0x03007FFC` points to an ARM `b .` loop | after 120 frames |
| stuck PC | the same loop, with only the stuck-PC criterion armed | after 120 frames, PC `0x0203F7F0` exact |
| illegal opcode | an ARM UDF | 1 frame |
| invalid jump | jump to `0x10000000` | 1 frame |
| soft reset | the game's chord: SELECT+START held, then A+B | 2 frames |
| canary | a canary is overwritten | 1 frame |

Results are in section 9.

## 5. Node driver and scenarios

```js
import { AosEmu, AOS } from './tools/emu/run.mjs';
import { newGameToControl, controlCheck, teleport } from './tools/emu/scripts/aos-flow.mjs';
const emu = await AosEmu.start({ rom, outDir });        // rom defaults to $AOS_ROM
await newGameToControl(emu);                             // condition-driven, works on clean / Fuse / QoL / DS ROMs
const res = await controlCheck(emu);                     // { pass, checks, player, screenshots }
await emu.saveState('at-control.state');
const report = await emu.close();
```

CLI: `node tools/emu/run.mjs <scenario> [--rom F] [--out DIR] [--report F.json] [--save-state F] [--hang-frames K]`.
`--out` defaults to `$AOS_EMU_OUT`, or else `<tmp>/aos-emu`. In this project, pass the scratchpad.

Since runner 1.1.0 the driver also has `emu.step(keys, frames, regions, { status })` (keys + frames + reads in one
round trip), `emu.readMulti(regions)`, `emu.batch(lines)`, `emu.runNoStatus(n)`, traces (`traceStart`, `traceAdd`,
`traceCount`, `readTrace`, `traceReport`, `traceClear`), `emu.setRender(mode)` / `emu.withRender(mode, fn)` and
`saveRunnerState` / `loadRunnerState`; `newGameToControl(emu, { reuse: true })` branches from the process's first boot
of the ROM. `AosEmu.start` takes `render` and `sampling` options; `emuSettings()` says what is in effect and why.
Section 12 describes them.

| Scenario | Passes when |
|---|---|
| `boot-to-title` | the title accepts input (game state 1, input lock 0); screenshot |
| `new-game` | title, then GAME START, file 1, NEW GAME, name entry (START), opening dialogue (A), until Soma is controllable for 60 idle frames |
| `control-check [--ds-canary]` | new game, then: in game, input free, player entity live, state 0, grounded, HP = max, room = sector 0 room 0 (pointer read from the ROM like `GetRoomPointer`), RIGHT x40 moves him at least 8 px right, LEFT x40 back, language word = 1. `--ds-canary` also reports DS RAM evidence (section 9) |
| `hello-hook --rom <hello-hook-test.gba>` | design section 9 item 1: the counter at `0x0203F000` counts in-game frames, stops in the pause menu, L+R refills HP; the rest of the DS RAM is untouched |
| `gym <boss> [--tier early\|mid\|late\|weak]` | section 7 |
| `gym --direct --sector S --room R --x X --y Y` | Fuse's telestart RAM recipe to any room position (calibration) |
| `watchdog-selftest` | section 4; since 2026-10-21 also `readbytes` against `read` at 64 random addresses |
| `timeline <file.json>` | replays a frame-to-keys timeline and checks RAM expectations |
| `render-selftest --out DIR [--build-boss \| --boss-rom F]` | section 12.2: lazy / off rendering changes nothing but the drawing |

`node tools/emu/smoke.mjs --rom A --rom B [--scenario S ...] [--ds-canary] [--out DIR] [--json F] [--jobs N]` runs
the matrix (`--jobs N`: one process per cell, N at once). The default scenarios are `boot-to-title` and
`control-check`. It is also importable: `smoke({ roms, scenarios, outDir, jobs })`.

**Timeline files** (`tools/emu/scripts/examples/boot-title.timeline.json`):

```json
{ "frames": 1600, "hangFrames": 180,
  "timeline": { "0": "none", "1500": "A", "1504": "none" },
  "screenshots": { "120": "tl-licence.png", "1450": "tl-title.png", "1600": "tl-file-select.png" },
  "watches": [{ "name": "gameState", "addr": "0x02000010", "size": 8 }],
  "loadState": "optional, relative to the JSON file",
  "expect": [{ "addr": "0x02000010", "size": 8, "op": "==", "value": 2 }] }
```

Timelines are brittle: the title ignores input until its logo animation ends, at about frame 1500 without input.
Prefer the condition-driven helpers in `aos-flow.mjs`.

## 6. Boot flow of Aria of Sorrow (observed with mGBA 0.10.5, HLE BIOS, clean ROM)

| Frame (from power-on) | Game state `0x02000010` | Input lock `0x0200001B` | Screen |
|---|---|---|---|
| 14 | 12 | 3 | "Licensed by Nintendo" |
| 155 | 0 | 3, then 2 | Konami logo, eclipse |
| 431 | 1 | 2, then 1, then 0 at 791 | intro animation, then the title logo |
| about 1500 | 1 | 0 | title menu accepts A / START (earlier presses are ignored or only skip the animation) |
| about 1960, if idle | 7 | 0 | attract demo (prologue text) |
| file select / name entry | 2 | 0 | A: Select Data, then file 1 "NEW GAME", then name entry. START accepts an empty name |
| new game | 7, then 4 | 4 during dialogue | opening event in room 0:0 (`0x0850EF9C`). Menu state 1. A advances the text |
| about 2200 frames after entering | 4 | 0 | Soma controllable, HP 320/320, at room (168,703), screen (120,143), BG1 scroll (48,560) |

* Pause: START opens the menu (menu state 6). B closes it; START does not.
* Optional story lines can start after the player acts. For example, Mina's "......" in the first room starts after
  the first input. `waitForControl` handles them by pressing A only while Soma is not controllable.
* Soft reset: hold SELECT+START, then add A+B. Pressing all four at once opens the map first.
* SWIs seen: `VBlankIntrWait` (0x05) once per game frame, `Div` (0x06), `Sqrt` (0x08), `ArcTan2` (0x0A),
  `CpuSet` (0x0B), `BgAffineSet` (0x0E) and `LZ77UnCompWram` (0x11). The soft reset adds `RegisterRamReset`
  (0x01) and `SoftReset` (0x00). The report's `0xF0` is mGBA's internal stall counter, not a game call.

## 7. Boss gym hook (DiamondSoul test builds)

The gym is ROM code in a DiamondSoul **test build** (`src-asm/diamond/gym/gym.asm`, slot `0x087B8000`, frame hook
0; docs/DIAMONDSOUL.md "Testing with the boss gym"). The harness talks to it through the RAM mailbox at `0x0203F0F0`:
u8 command, u8 arg0, u16 arg1, u32 arg2.

**Contract:**

1. The harness writes arg0, arg1 and arg2 first and the command byte last, between frames.
2. The ROM runs the command on the next in-game frame and **clears the command byte**; every command is consumed, a
   refusal is a result code. Result block `0x0203F0F8`: u8 command, u8 result (0 ok, 1 boss fight running, 2 busy, 3
   Soma dead, 4 Julius mode, 5 no such target, 6 no fight, 7 no boss entity, 8 bad argument, 9 unknown command), u16
   count, u32 frame. `mailbox ... WAIT` and `AosEmu.mailbox({ waitFrames })` report `consumed: true/false`.
3. For `gym`, the ROM applies the loadout, sets the boss flags and bumps the epoch, then teleports. The harness then
   waits until Soma is controllable again.

Command numbers (`DS_MAILBOX_COMMANDS` in `run.mjs` = `GYM_MAILBOX` in `src/engines/diamond/mods/gym.ts`;
`tests/diamond-gym.test.ts` keeps them equal):

| Command | Number | Arguments |
|---|---|---|
| `gym` | 1 | arg0 = target (`DS_BOSSES` order: creakingSkull 0 ... chaos 10, chaosCore 11); arg1 = tier (early 0, mid 1, late 2, weak 3, the target's stage 4) |
| `bossHp` | 2 | arg1 = HP (0 = the target's test HP); it only lowers HP |
| `toggle` | 3 | arg0 = 0: every hook but the gym's off / on; 1-15: that hook (the core's hook-off mask `0x0203F024`) |
| `dvdSpeed` | 4 | arg2 = 16.16 px/frame (Spiral DVD Chaos) |
| `fakeKill` | 5 | none (weapon per kill: the next weapon without touching BossFlags) |
| `god` | 6 | arg0 = 0/1 |
| `refill` | 7 | none |
| `bossFlags` | 8 | arg1 = BossFlags |
| `warp` | 9 | arg0 = target (teleport only) |

On a ROM without the test build, `gym <boss>` reports `supported: false`, because the mailbox is never consumed.

**Teleporting.** The gym uses the game's own warp path with a camera the game itself uses for that room (docs/
DIAMONDSOUL.md "Targets"). Fuse's telestart recipe (`gym --direct`: camera = position, screen 0) is unreliable in
some rooms (the boss door ends up off its collision in 1:2 and 7:36, an endless room transition in 9:1 and 1:2); it is
still fine for calibration in 0:9 (`--sector 0 --room 9 --x 464 --y 1440`).

**Scripts** (`tools/emu/scripts/`; each `*-roms.mjs` builds its test ROMs through the project's TypeScript code with
Vite's SSR loader and refuses an output directory inside the project):

| Script | What it runs |
|---|---|
| `gym-roms.mjs`, `gym-matrix.mjs`, `gym-chord.mjs`, `gym.mjs` | the gym: every target (teleport, door, fight start, test HP; `--fight-frames`, `--fight-chunk` with a sample callback), the L+R chord, the auto teleport |
| `diamond-all-lib.mjs`, `diamond-all-roms.mjs`, `diamond-all-smoke.mjs` | **every DiamondSoul mod at once**: test ROMs on 8 baselines (the DiamondSoul ruleset base with Kaizo Graham since 2026-10-20), every gym fight 1800 frames with RAM checks every 150 frames and post-fight probes, the newer switches included (stacked Balore's own fist seed, Death phase 2 double + 25 %, Kaizo Graham's first form) (section 9b) Since 2026-10-22 (the restructure): every mod but the retired ones (the four boss challenges, Death phase 2: sickles, Legion: tough corpses, early lasers, Double Balore (stacked), ...), the `ruleset` baseline with its palette; the Death probe checks the sickles (`deathSickles`: tiles loaded, sickles at the rate in 480 frames of his second form; the double / +25 % probe only for ROMs built before); not re-run as a whole yet. |
| `roomEffects-lib.mjs`, `roomEffects-roms.mjs`, `roomEffects-smoke.mjs`, `roomEffects-matrix.mjs`, `roomEffects-survey.mjs`, `roomEffects-timeline.mjs`, `deathSickles-smoke.mjs` | windy / bouncy (gating, warm-up, wind cycle, pushes, bounces, stop at the kill) and Hard-mode Death (sickles per frame) Since 2026-10-22 the ROMs are built through the four boss challenges (Creaking Skull, Manticore, Great Armor, Big Golem; the other bosses can no longer have an arena effect), and the shared settings are fixed (`perEntry` and other shared variants are no longer buildable). |
| `chaosDvd-lib.mjs`, `chaosDvd-roms.mjs`, `chaosDvd-smoke.mjs`, `chaosDesperation-smoke.mjs` | Spiral DVD Chaos (per-frame track, box, bounces, mailbox speed, hit) and the desperation snake (spawn once, resources, kill, ending) |
| `swarms-lib.mjs`, `swarms-roms.mjs`, `swarms-smoke.mjs` | swarms (warm-up, cap, reserve, palettes, VRAM, pause, stop and clear) Since 2026-10-22 the ROMs are built through the four boss challenges (Legion has no swarm any more); `noclear`, `perEntry` and `warm<N>` set shared settings of the retired Boss swarms and are no longer buildable. Since 2026-11-06 the fifth kind `zombie` (configs `zombie`, `zombie+windy`, ...). |
| `enemySpeed-lib.mjs`, `enemySpeed-roms.mjs`, `enemySpeed-smoke.mjs` | speed tiers measured against vanilla (2026-10-20: 115 / 120 / 125 % and 75 .. 50 %, k of 20 frames; since 2026-10-22 the tier ROMs are p5 .. p10 = 125 .. 150 %, the rolled faster range, plus p3 / p4 and m5 .. m10, and `es-allplus` runs every type at 150 %, not re-run yet; Skeleton movement ratio and the module's counters per classified entity-frame), every boss left alone by the roll (and only Graham +Speed changing Graham, only in his fight), Graham's fight and kill (the bot's first form forced into its fireball phase / transformation when it misses him, reported), name popups (+Sp / -Sp only, shortened names, no arrow glyph), the wrapper's stack rule (`depth`, 2026-11-07, section 9g: a Peeping Eye made the frame's first room entity keeps its stack-local record at UpdateEntities' depth, on `es-depth` and `es-depth-kaizo`) |
| `enemySpeed-shared-smoke.mjs` (ROMs: `enemySpeed-roms.mjs --set shared` / `--set ruleset`) | the four boss types that are also common enemies (Creaking Skull, Manticore, Great Armor, Big Golem; one roll per type for their common enemies and their boss): their room records (common var A 0, bosses var A != 0, also on a Fuse enemy-rando + boss-shuffle seed), the common enemies' speed (the module's k/20 rate per game frame and each enemy's own animation clock against an unrolled run; game frames per emulated frame for lagging rooms), the name popup after a real hit (the type's own string with the tag), the boss fights through the gym (part `bosses`: every frame from the door to 400 frames after the kill: the boss's k/20 rate and animation clock against the unrolled fight, no change in a closed frame, the warm-up, while the gym's B has it off or at HP 0, the death as long as unrolled, the tagged popup, Up, the kill with one heal orb and one QoL gear reset), and the DiamondSoul ruleset's swarm + windy / bouncy fights at 125 % / 50 % / off (part `ruleset`: 1800 frames each, lag, slots, swarm, arena, the boss's rate, the kill; since 2026-10-22 `-allplus` is 150 % and the expected rate is read from the ROM's class byte), a montage of the name box. Since 2026-10-22 the rolled builds are `-p5` / `-p10` / `-m10` (125 / 150 / 50 %; `--variants` picks) |
| `kaizoGraham-roms.mjs`, `kaizoGraham-smoke.mjs` | Kaizo Graham: phase 1 / 2 patterns (`graham`), the relink SDK samples (`sdk`), and `final`: the final form's +25 % against the same build without it (`kg-nospeed`): no extra update before the final form or after its killing blow, 5 of 20 extra updates per final-form part-frame, the attack director's timed sub-states 1.25 times shorter, phase-1 timers unchanged, the defeat |
| `weaponPerKill-roms.mjs`, `weaponPerKill-smoke.mjs` | weapon grants after real kills, the QoL mirror, resync / adopt, fake kills; Graham on the good path (plan `graham:gym-good`: his soul check satisfied through RAM, the test HP re-sent after his first form heals); since 2026-10-21 the variants `ruleset` / `ruleset-qf` (the combined preset "DiamondSoul" with the gym, both patch orders; `--seed N`) and the way `gymseq` (`gymseq-good` for Graham): the gym's own "go" from the current state, as a tester does with the L+R chord (BossFlags reset to the stage mask), so a plan of several `gymseq` kills checks that every kill gives the next weapon of the table (part `seq`: distinct, the kill number `WR_NEXTK` + 1 per kill, entry = kill number mod 12); the ram part checks that a load resets the module's kill number (`WR_NEXTK`). Since the round-2 review (2026-10-21): every kill checks that the weapon's name reaches the item-name box (`0x02000420`, running timer); the ram part adds a kill while `GlobalFlags` has `0x1000000` for 30 frames (the weapon at once, its name on the first frame after; before the fix it was lost, as after Death's and Headhunter's death fade) and kill numbers 11, 12, 13 set through RAM (table entries 11, 0, 1, the mirror following; before the fix: no weapon, the reset falling back to the ROM starter). `tools/verify/r2/r2-emu-weapons.mjs` runs real kills through the gym on an `r2-roms.mjs` build (the round-2 verifier's tool; plan of 13 kills crosses the end of the table). Since 2026-10-24 (the armor per kill, the weapon module's second consumer): the weapon-only variants of before are built by kill number explicitly (the default became by boss), so they are the refactored module's regression runs; new variants `cs2026-bb` (the weapon at its new default), `armor` (the armor alone), `both` (both at their defaults) and `both-bk` (both by kill number, Julius counted for the weapon only); every kill also samples the equipped armor (`0x0201326C`) and the armor block (`0x0203F740`) and checks each consumer that is on (its item, one grant, owned, its name, the QoL reset to its mirrored item; a consumer that does not count the boss grants nothing), with both on the weapon first, its name first and the armor's at least 120 frames later; the ram and fake parts check both consumers. After the review of 2026-10-24: the way `warp-load` (a save loaded before the kill, GameTime back: by boss each consumer's last grant must survive the resync as the item Soma has on, and the kill's QoL reset puts it on, not the starting item; until the site owner's decision of the same day only the armor's did, and the weapon's reset gave the ROM starter; the plans of `cs2026-bb`, `both` and the new `both-quiet` use it for the second kill), the ram part checks every consumer's last grant after its load (by kill number none, by boss / roll the item Soma has on; the weapon's was none before that decision) and, with the mirror, the copy; the variant `both-quiet` (both by boss without their names) checks that the armor's pickup sound waits in its popup slot (`0x0203F75E`) until 120 frames after the weapon's, with no name shown. Not covered on purpose: two armor grants within those 120 frames (only repeated `fakeKill`s or kills waiting together) show only the newer armor's name, as a newer weapon replaces a waiting weapon name |
| `juliusTwin-lib.mjs`, `juliusTwin-roms.mjs`, `juliusTwin-smoke.mjs`, `doubleHeadhunter-roms.mjs`, `doubleHeadhunter-smoke.mjs` | the Julius twin / refill (and scenario `toggle`: the gym's hook-off toggle while the twin stands) and Double Headhunter (spawn, gate, rewards). Since 2026-10-22 (the twin never casts Grand Cross; 73 / 73 on vanilla:twin and CopperSoul2026:twin:424242, the twin spawned 464 frames after the HP write, once his cross was over) every twin timeline also checks the Grand Cross, sampled from the spawn wait to the removal: the twin comes only when the real Julius is not in state 8 and his cast is not due (`twinNotDuringRealCross`, `spawnAfterRealCross`: at the fight savestate his cross runs, so the spawn waits up to about 600 frames, at most 2000), the twin's `+0x14` bit 3 is set at its first sample and stays (`twinGcBitAtSpawn`, `twinBitKept`), the twin is never in state 8 (`twinNeverState8`) or state 11 (`twinNoStagger`; the main order adds up to 900 frames of the bot hitting the twin, HP topped up, at least 3 hits: `twinTookHits`), no cross entity (update `0x080D2369`) and no real Julius in state 8 while the twin stands (`noCrossWhileTwin`, `noRealCrossWhileTwin`; only when his cast had run, ran or was due at the spawn: with a threshold at or above his line (a high `t<N>` build) the twin comes first and his later cast while it stands is the documented behaviour, reported in `<order>.gc` with `guarded: false` and not counted), the real Julius casts at most once (`realCastsAtMostOnce`), `JTR_KILLST` is never 8 and `JTR_WAITED` stays below 100 frames (`killStateNot8`, `removalWaitShort`); the toggle scenario the same in four checks (`toggle.twinNotDuringRealCross`, `toggle.twinGcBitAtSpawn`, `toggle.twinNeverCasts`, `toggle.killStateNot8`). `juliusTwin-gfx.mjs` waits for the twin the same way (from the fight start his cast is due) |
| `juliusTwin-gfx.mjs` | the two Juliuses' graphics, tile-exact: every OAM part of both Juliuses and their afterimages against the ROM page its frame needs (OAM and VRAM read after a frame belong to the entity state sampled one frame earlier), each scenario with the page multiplexer off and on from one savestate (identical gameplay up to the first lag frame, lag frames counted), off \| on screenshot pairs |
| `curseDamage-smoke.mjs` | Curse damage (its ROMs built by the script itself: vanilla + gym without the mod and with it at 1, 10, 40, 50 %; every weapon record given the Curse element alone in the written test ROMs, harness only): Manticore (weak to Curse) through the gym, a bot's first hit; the hit comes on the same frame with the same HP on every ROM, and one raw hit value explains every ROM's HP drop through the game's defence step with the bonus HP * percent / 100 (the game: HP >> 2); a larger percentage takes more HP. `npm run emu:curse`, `--out <scratch dir>` |
| `scimitarCurse-smoke.mjs` | Curse of Scimitar (its ROMs built by the script itself: vanilla + the mod, vanilla without it): a new game with the Scimitar equipped through RAM: the curse within 2 frames (bit, the table's 600 frames); with MP high and the timer at 70 the MP drain on every fourth frame through a top-up; 1500 frames without a break (top-ups); an Uncurse (bit and timer cleared) undone on the next frame; the starting weapon again: the curse ends within 2 frames, stays gone, MP regenerates; without the mod never cursed. `npm run emu:scimitar`, `--out <scratch dir>` |
| `jbx-lib.mjs`, `jbx-smoke.mjs` | JB-X (its six test ROMs, `jbx-lib.mjs` `JBX_BUILDS`, every one with the gym: every room, one room per area and one area on the vanilla map, every room on CopperSoul 2026 + QoL and that ROM without JB-X, every room on the DiamondSoul ruleset's base and mods without Kaizo Graham; `--build` makes them through the project's code, `--dir` takes built ones; the vitest block builds them itself): rooms entered through one of their doors with the game's teleport (Change_Room: menu state 8 with sub-state 0) or walked into, Soma guarded (HP, invulnerability) and still: the spawner at each load, Julius 148-152 frames later on Soma's spot at its 30th update, the create's three side effects as before it (also with the menus switched off), our on-damaged callback; none in boss or warp rooms; the pause menu stretching the wait; one hit trace against his vanilla callback from one savestate; Grand Cross's GlobalFlags 0x1000 cleared at the next load and at his removal, kept when it was set before; the removal waiting out a running cross; the kill (death effect, no song 0x25, BossFlags, the name popup's string, the bestiary bit, the room's kill bit) and the killed room through a door, a teleport, a statue save, a reset and a load; a new game clearing the bits; the hook-off toggle and the core's kill switch; the rolled modes' rooms and the one-area kill; the opening on CopperSoul 2026 against the ROM without JB-X; the QoL gear; Second Julius left alone; his own stats on the two Fuse builds (his record against the enemy table's, the entity's HP / ATK / DEF, his own name string, no bestiary bit, the Grand Cross line from HP written between and below the two thirds, the damage his attacks carry) and none of it on the vanilla-map builds (section 9e). `npm run emu:jbx -- --out <scratch dir> --build` |
| `headhunterForms-roms.mjs`, `headhunterForms-smoke.mjs`, `headhunterForms-gfx.mjs` | Headhunter: all forms at once (2026-11-07): builds (`--build <base>[:<config>[:<seed>]]`, base `vanilla`, a combined preset or `ruleset` (the combined preset "DiamondSoul" with the gym), config `p<N>` each form's HP %, `f2` turns every second frame, `weapon` / `armor` the gear per kill, `speed` the enemy speed roll, `qolfirst`, `noqol`; `--dir` takes built ones), then per ROM: the copies at her intro's end (the module's fight counter; the spawning game frame waited out on the core's tick counter: it takes 6-8 emulator frames), no second intro (the core's input-override stamp unchanged for 120 frames), all three forms up within 400 frames, 1800 frames of fighting without a form change, then kills in two orders (form 2, 1, 3 and from the savestate form 3, 2, 1), each kept at HP 3 while the bot hits her (after 900 frames the harness puts her beside Soma every 120 frames: `assists`); rewards scanned every frame (a soul that appears on Soma is gone within a frame or two); with gear per kill A closes the soul-get box while the core's ticks stand still; each copy keeps only her own form's head helper (`skippedHeadsGone`) and every Headhunter keeps acting (`allKeepActing`: AI state triples and movement). `headhunterForms-gfx.mjs` (`--frames`, `--no-shots`): what each unit of her swap sub-slot really holds, every drawn sprite's parts matched to OAM entries by position, shape, size and tile, garbled = a drawn sprite with a unit that holds another page; runs: the start, Soma idle with the multiplexer off and on (the same game frames; lag frames compared) and the bot fight. The vitest block runs one vanilla build (the smoke with a 600-frame fight, the graphics check's runs at 480 frames; section 9f) |
| `legionCorpses-smoke.mjs` | Legion: tough corpses, early lasers (its ROMs built by the script itself: vanilla + gym, the mod at its defaults, early lasers off, the game's HP, the DiamondSoul ruleset's base with the mod): every corpse (particle entity, update `0x0809F411`) read on the frame it appears has the ROM's corpse HP, never more than four alive, Legion's corpse counter (`[[main+0x14]+0x1C]`) equal to the corpses alive (2400 frames of a bot hitting the shell); exactly one shell piece broken: the laser-arm segments (update `0x0809F855`, six per arm) are 18 with early lasers, 6 without; lag frames over 1800 more frames with corpses alive (reported); the kill (BossFlags bit 5). `--out <scratch dir>`, `--only <names>` |
| `deathPhase2Sickles-smoke.mjs` | Death phase 2: sickles (its ROMs built by the script: vanilla + gym + Hard-mode Death as the baseline, the mod at 128 / 64 / 32, with Death phase 2: double, the DiamondSoul ruleset's base with the mod): his first form's sickles stay the game's (animation mode 2); in 3600 frames of the second form with a bot: sickles against the rate, each switched (mode 0, its sprite record on the module's tile slot), how many fly and how long they live, every flying sickle's OAM tile inside that slot, his swap sub-slot holding his frame's page (against the baseline), lag; the kill (BossFlags bit 1, no sickle flying into his death); `novram`: slots 12-13 marked used: no sickle, status "no free OBJ slot". `--out <scratch dir>`, `--only <names>` |
| `deathPhase2-gfx.mjs` | Death phase 2: double, graphics (2026-10-20, review finding DP2-DOUBLE-PAGED-GFX): to the second form (the bot hits the first-form body at 1 HP), then `fight` (the bot on the first Death) and `copy` (on the second) from one savestate, each with the page multiplexer off (harness switch `DPM_OFF`) and on: every frame the page the swap half of Death's VRAM slot really holds (VRAM rows against the ROM pages), the entities drawn from the slot in the logic frame that built the OAM (parts matched against the OAM), and the swap page each needs: a drawn Death body or dash afterimage whose page is not there is garbled; the gameplay trace (both Deaths, Soma) the same off and on up to the first frame that lagged in one run only; lag frames; off / on screenshot pairs of the garbled frames; `transform` (multiplexer on: no garbled body, both draw callbacks wrapped) and `copyFalls` (the second Death killed: the first is unwrapped). Results: off 88 / 11 garbled body frames of 2399 (vanilla / CopperSoul2026 + QoL 424242), on 0; afterimages 50 / 30 -> 0; lag equal |
| `deathPhase2-roms.mjs`, `deathPhase2-smoke.mjs` | Death's second form, the two test builds (Death phase 2: double / +25% speed): `setup` (first form at one update per frame), `transform` (the second Death once, 96 px beside the first, in the same transformation, first-form body deleted, no new palette entry, no extra update), `long` (pause menu; 3600 frames: slots, particles, affine, OBJ line budget, palettes, current boss, lag), `rate` (updates per game frame of body and scythe, the module's counters), `origFirst` / `copyFirst` / `quick` / `together` (one orb and one soul at the last death, also both in one frame), `fallback` (every room slot full: refused three times, vanilla rewards), `kill` (one Death: rewards, no extra update while dying); build modifiers `p<N>` (second Death HP %), `s<N>` (speed %), `nohard`, `qolfirst`, `noqol` Both switches are retired since 2026-10-22: the settings no longer build these ROMs (the runs above were made before). |
| `doubleBalore-roms.mjs`, `doubleBalore-smoke.mjs` | Double Balore (second round; retired 2026-10-20: the settings keep it off, so these scripts no longer build it): plans `p1` (round 1 fights 3600 frames, is killed; the second Balore at the trigger, round 1 removed before his rewards, palette entries and graphics reused, orphaned hands retired; round 2 fights 3600 frames and is killed: one orb, one soul, no softlock), `p2` (round 1 killed after 400 frames in phase 2), `fallback` (every free room slot filled: the first keeps his vanilla rewards); windy / bouncy checks when the Balore challenge is on; also runs on an all-mods ROM (`--rom all-<build>.gba`) |
| `doubleBaloreTogether-roms.mjs`, `doubleBaloreTogether-smoke.mjs`, `doubleBaloreTogether-dedupe.mjs` | Double Balore (stacked; the retired side-by-side placements as scratch configs `mirrored` / `offset`): `setup` (the copy right after the first body, both entries together on shared palette entries, stacked on the spot with the game's anchors, not mirrored), `hits` (every hit reaches both), `p1` / `p2` (3600 frames each in phase 1 / phase 2 (own fist seeds, 2026-10-20 evening: the room read every 2 frames - per side how often the two fists lie exactly on top of each other, every slam per hand and how far apart a side's two slams are, the copy's strikes against the model of his seed; the shadow OAM every 4 frames - every fist or arm sprite the pass drew once must have a pixel-identical twin and its side's hands and arms must be the same entities with the same hitboxes; a montage `<rom>-fists-apart-montage.png`; the lockstep control `lockfists`: each side's two hands at one place in one state, no face or fist line lost): every steady face and fist compared with the palette data every 30 frames, every phase-2 attack's palette entry and row, in room and particle slots; room-slot, affine, particle and OAM peaks; no stacked fists (retired placements; stacked: the merge of the second face, no pixel-identical pair left, the faces at one y, lines lost and lag in phase 1); eye beams and floor flames counted per body by the module's own spawn counters: both fire about equally often, 17 flames per beam, not one failed spawn, the hidden fists retired; with a test throttle one beam at a time, each body's longest wait at most the cap plus one sweep, and with an impossible reserve (`r40`) the cap fires), `rate` (the acceptance run: both pinned to one HP band, hi or lo, their beam timers in step or half a cycle apart, 3600 frames with the bot: per-body eye beams and floor flames per 3600 game frames, failed spawns, particle placements, embers left out, hums kept, two beams at once, particle-slot flames with their hitbox armed, lag frames; with `--baseline` the smoke JSON of the same base's `lone` ROM, each body within +-15 % of one Balore alone; the OBJ line budget: OAM every 4 frames against the GBA's 1210 sprite cycles per scanline under mGBA 0.10.5's model and a conservative one, scanlines lost per kind of sprite and the module's pass counters: at the game's speed no floor flame loses a scanline, eye-beam segments in at most 1 % and faces in at most 3 % of the samples; with the speed roll making Balore faster at most 2 % of the flame sprites cut and 1 % cut whole), `origFirst` / `copyFirst` (both in phase 2: the survivor's colours checked through the whole first death, the dying one on his own entry, orphans retired, no rewards until the second death, then one orb and one soul, control), `turnLock` (2026-10-20: one Balore at 1999 HP or less is held in phase 1 while the other is above, then both turn to phase 2 in the same frame, the one whose fists are home first waiting for the other's; replaces `mixed` and `attackEntry` on ROMs with the joint turn), `mixed` (one in phase 2, the other's fists out: guard B, the first hidden; scratch control `noturnlock`), `pause` (unpause reload), `attackEntry` (scratch control `noturnlock`) (a dying Balore is never moved onto the attack entry: his attacks removed in the game at his kill, the survivor's phase-2 attacks then checked); windy / bouncy checks with the Balore challenge; build modifiers for placement, mirror, throttle levels, the speed roll (`fast`, and `x2`: Balore +100 % in the scratch ROM), every mod at once with this switch (`all`), the base `ruleset` (the combined preset "DiamondSoul" with the gym and this switch, e.g. `ruleset:std:424242`), scratch option patches (`nolock`: the bob sync only, the build before the lockstep; `lockfists`: the lockstep (the copy's hands take the first one's choices); `seed<N>`: the copy's fist seed; `noturnlock`: the build without the joint turn; `r<N>` reserve, `lone`: the copy never spawned, the baseline; `nocap`: the capacity rules off, the control; `keep<N>` / `cap<N>` / `cull<N>` / `budget<N>`: the capacity tuning; `obj0`: the OBJ line budget off, the control; `objr<N>`: its rules, 16 = the merge of pixel-identical sprites); `doubleBaloreTogether-dedupe.mjs`: two scratch ROMs with and without the merge run frame-locked from one savestate (re-synchronised every 240 frames): OAM with the merge = OAM without it minus exactly the duplicates, the screens pixel-identical where the control fits the line budget |
| `dbt2-spike-lib.mjs`, `dbt2-spike-roms.mjs`, `dbt2-spike.mjs`, `dbt2-spike-probe.mjs` | the phase-2 spike for a true simultaneous Double Balore (docs/re/diamond/double-balore-phase2.md): scratch-ROM instrumentation of `GetEntitySlot` (attempts / null results per caller and per Balore body) with run-time prototype switches (particle-range fallback, retired hidden fists, ember thinning), slot census by update function, palettes, OAM / VRAM / affine, lag frames; lone Balore vs two, both HP bands, Soma still / moving |
| `ruleset-roms.mjs`, `ruleset-smoke.mjs` | the **DiamondSoul ruleset** (the combined preset "DiamondSoul", section 9c): per seed the production ROM, the same with the gym (god mode) and a Kaizo pair without / with the final-form speed; parts `boot` (production ROM: header flags, new game, control), `gym` (every target 1800 frames through `diamond-all-smoke.mjs`, with its probes), `combo` (the five swarm + arena bosses: both effects at once every frame, gating, rolled mode and kind, cap, reserve, stop at the kill, the weapon grant of that kill), `julius`, `weapon`, `chaos`, `kaizo` (the per-mod smoke scripts on the ruleset ROM) Since 2026-10-22: the restructured ruleset (15 mods; the four challenge bosses for the swarm / arena part, Legion no longer) with the preset's Symphony of the Colors palette (`vendor/palettes`; without the file the script says so and builds Vanilla). |
| `doubleBalore-spike-lib.mjs`, `doubleBalore-spike-roms.mjs`, `doubleBalore-spike.mjs` | the Double Balore feasibility spike (docs/re/diamond/double-balore.md): an EWRAM call stub to call vanilla functions between frames, pool and OAM readers, the experiments (naive copy crash, shared palettes, offset / mirror, phase 2 with two bodies, kills with the retargeted gate, the second round) |

**Harness notes** (seen in these runs):

* The game freezes entities for hit-stop, a soul-get or level-up message box, a long boss-intro freeze and the pause
  menu; the DiamondSoul dispatcher does not run then (the core tick counter `0x0203F01C` stops). A soul-get box keeps
  menu state 1 and input lock 0, so `inControl()` does not see it: a bot must press A when the tick counter stalls.
* Such a call gap of 120 frames or more bumps the core epoch, like a reload.
* God mode does not survive one hit above max HP (seen with Fuse AreaExpert at level 1): the smoke scripts hold max HP
  and HP at 9999.
* A game frame can straddle the runner's frame boundary (a lag frame): read entity or module state 2 frames after an
  event such as a spawn or deletion.
* The camera-aware teleport (camera + screen position, then menu state 8) enters rooms reliably where the telestart
  recipe put Soma elsewhere (0:6 / 0:5 vs 0:12).

## 8. Savestates

* `savestate` writes mGBA's raw format: core state, then extdata with save memory and RTC. The mGBA GUI can load it
  (File > Load State File).
* The GUI itself saves **PNG** states. This libmgba has no libpng, so `AosEmu.loadState()` converts them in Node
  (`pngStateToRaw` in `run.mjs`): it inflates the `gbAs` (state) and `gbAx` (extdata) chunks with Node's zlib and
  rebuilds the raw layout.
* So a tester can save at a boss door in the GUI and hand the `.ss1` file to an automated run.
* Checked against a PNG state synthesized in the format of mGBA's `_savePNGState` (`src/core/serialize.c`) from a
  runner state:
  * the conversion back is byte-identical to the raw file;
  * loading either file gives the same room, position, HP, frame counter and RAM, also 30 frames later.
* Not yet checked: a state saved by the GUI itself. The raw path runs in every `watchdog-selftest` case.

## 9. First session results (2026-10-18)

ROMs:

* the clean USA ROM, CRC32 `35536183`;
* a Fuse **CopperSoul2026** output, seed 424242 (`tools/re/fuse-headless.js --preset CopperSoul2026 --engine direct`),
  CRC32 `2BDB7796`;
* the same Fuse output after the CopperSoul QoL patcher with preset CopperSoul (`tools/re/qol-headless.js`,
  order fuse-then-qol), CRC32 `59AFF324`;
* the toolchain proof `hello-hook-test.gba`, CRC32 `1604261E`.

The ROMs and screenshots stay in the scratchpad.

`node tools/emu/smoke.mjs --rom <each> --scenario boot-to-title --scenario control-check --scenario watchdog-selftest
--ds-canary` over the clean, Fuse and hello-hook ROMs: **9 of 9 cells pass**, in 37 s in total. The Fuse + QoL ROM
passes `boot-to-title` and `control-check` as well. The runner reaches 550-1500 fps with rendering. A new game reaches
control at frame 4059-4119.

| Check | Clean | Fuse CopperSoul2026 | Fuse + QoL CopperSoul | Hello hook |
|---|---|---|---|---|
| boots to title, no failure | yes | yes | yes | yes |
| Soma controllable in room 0:0 (`0x0850EF9C`), HP 320/320, grounded, state 0 | yes | yes (weapon 50: Fuse's random starting weapon) | yes (weapon 50) | yes |
| RIGHT / LEFT move him (room x) | +63 / -63 | +63 / -63 | +63 / -63 | +63 / -63 |
| language word `0x020004D0` | 1 | 1 | 1 | 1 |
| room-slot / particle high-water | 17 / 63 | 18 / 71 | 18 / 71 | 17 / 63 |
| DS RAM canary after the title | intact | intact | intact | only its own counter changed |
| watchdog self-test, 6 cases | pass | pass | not run | pass |

DiamondSoul evidence (design section 9):

* **Item 1, hello-world hook: VERIFIED** (`hello-hook` scenario):
  * signature `DSOUL` and the hook pointer `0x087B0019` are in place;
  * the u32 at `0x0203F000` advanced by exactly 120 in 120 in-game frames, and by 0 in 60 frames with the pause menu
    open;
  * after HP was set to 10, holding L+R for 10 frames restored HP to 320 (max);
  * the counter starts at the first frame of game state 4, during the opening event, because the HP-display entity
    exists from then on.
* **EWRAM `0x0203F000`-`0x0203F7FF` at boot:** a pattern written at power-on was **zeroed** before the title (all 2048
  bytes, on all three ROMs), so the game's boot code clears this range. (It makes 1,670 `CpuSet` calls before the
  title; which call clears the range was not traced.) This answers aos-kb.md open question 3 for the DS block: DS RAM
  starts at zero on power-on. Whether a soft reset clears it too was not checked.
* **Item 2 (partial): the game does not touch the DS RAM block.** A canary armed at the title stayed intact through
  the new-game flow, the whole opening event and the control check, on the clean, Fuse and Fuse + QoL ROMs.
  * On the hello-hook ROM, the only change was its own counter at `0x0203F000`.
  * The language word stayed 1 throughout.
  * A long play session (many rooms, bosses) is still to do; use `armDsRamCanary` in those runs.
* **Teleport recipe:** works in the emulator in 0:9; the gym uses a camera-aware variant (section 7).

## 9b. DiamondSoul results (2026-10-18 / 19)

Every DiamondSoul mod passed its own emulator smoke test (docs/DIAMONDSOUL.md, the "Status" line of each mod, and
`src/core/diamond/test-status.json`). The integration run then put **every mod on at once**:

```
AOS_ROM=<clean ROM> node tools/emu/scripts/diamond-all-roms.mjs --out <dir>      # 8 test ROMs (7 before 2026-10-20)
node tools/emu/scripts/diamond-all-smoke.mjs --dir <dir>                           # 8 x 12 fights, about 8 minutes
```

**Re-run 2026-10-20** (the newer switches; mGBA 0.10.5, no window, one emulator at a time):

* The combination now also has Double Balore (stacked) with the copy's fists on their own seed, Death phase 2 double
  and +25 % speed (frame hook 13; installed hook mask `0x257F`), and an eighth baseline, `ruleset`: the combined preset
  "DiamondSoul" (Fuse IronSoul + `weaponstat=RandomExcludeStarter`, QoL IronSoul, seed 424242) with every mod and
  **Kaizo Graham** (final version, final form +25 %; `allModsSettings(core, { kaizo: true })`) instead of Graham always
  faster (the two exclude each other).
* New probes after the fight run: **Balore**: both stacked bodies up, the original's hands drew from the game's RNG and
  the copy's from his own stream (`DBTE_OWNSEED`), the copy's strikes at once exactly the seed's (`fistChoices`);
  **Death**: no extra update in his first form, his first form beaten (HP 1, bot), both Deaths in the second form with
  two scythe ends each, then 480 frames at +25 % (the module's extra body updates = eligible game frames x 2/8 per
  Death); **Graham**: 900 frames of his first form (since 2026-10-24: at least 900 and on until both attack kinds were
  seen, at most 3600, see 9c): Kaizo builds (told apart by his stub, `kaizoLinked`) wait 8 frames after a shot, their
  fireballs curve and the final-form speed gives no extra update yet; the others fly straight (since 2026-10-24 also
  with the vanilla delay after a shot).
* **96 of 96 fights passed**; every probe passed on every ROM. No watchdog event; at most 27 of 46 room slots
  (AreaExpert; 21-25 elsewhere) and 78 of 135 particles. Every 150 frames: magic, canary, the core running, hook mask
  `0x257F` in one frame.
* **Re-run 2026-11-07** with every mod of that day, JB-X (every room) among them (hook mask `0x6D7F`; Linux,
  `--jobs 4`, about 33 s per ROM): 96 of 96 fights passed, every probe passed, no watchdog event; at most 28 of 46
  room slots (AreaExpert; 23-25 elsewhere) and 77 of 135 particles. A separate replay of all 96 walk-ins (the JB-X
  review) created no Julius: boss rooms are left out, and every walk-in reaches the boss door 69-109 frames after the
  room load, before the spawner's 150.
* Stacked Balore: 6 / 6 wind-up choices per body in every ROM (copy: the seed's model each time). With Soma standing
  still (no bot) a copy hand stood exactly on an original hand in 18-59 % of 9 samples per fight (mostly both at rest
  at their shared anchors); the bot-fighting numbers are in docs/re/diamond/double-balore.md section 16.
* Death phase 2 double + 25 % together, with every other mod, Soma standing still: 341-388 game frames in 480
  emulator frames (19-29 % lag frames) while both Deaths fight; the extra updates were exactly 2/8 of the eligible
  frames per Death. This combination has no preset (each test preset uses one switch).
* Kaizo Graham (ruleset ROM): delays of 8 after a shot, curving fireballs, 0 extra updates in phase 1; Graham always
  faster (the other 7): delays of 63-64, straight fireballs, 900 extra updates in 900 frames.

* Baselines: the clean ROM + DiamondSoul; CopperSoul2026 + QoL seed 424242; the same with QoL first, seed 777; IronSoul
  + QoL seed 31337; Fuse Area seed 4242; Fuse AreaExpert seed 4242 (Double Chaos, enemy and stat randomizers); CopperSoul
  2026 + QoL with the palette mod. Settings: `allModsSettings(core, { test: true })` in `diamond-all-lib.mjs` (every
  list item, Double Headhunter, an arena effect for every boss, swarms for Creaking Skull and Manticore, the gym with god
  mode, the Double Chaos snake block, wild speed rolls; since 2026-10-20 also Double Balore (stacked) and both Death
  phase 2 test switches - frame hook 13 - and the text speed tag, the arrow glyphs being retired).
* **84 of 84 fights passed**: every target teleported, entered and fought for 1800 frames; every 150 frames the
  DiamondSoul magic and canary were intact, the core ran, and all eight installed hooks (`0x017F`) were called in the
  same frame. Probes after the fights all passed: a weapon grant (fakeKill), the hook-off toggle (hook mask `0x0001`
  while off, the speed counters frozen, `0x017F` again after), the Headhunter copy present, the Julius twin at 480 HP,
  the DVD core's direction kept through a 200-frame pause (epoch bumped), the desperation snake at 450 core HP (also
  on Double Chaos, through the reserved block of the test build).
* No watchdog event; high-water marks at most 27 of 46 room slots and 77 of 135 particles (AreaExpert).
* `gym-chord.mjs` on the all-mods ROM: every check passed (B: mask `0xFFFE`, then 0).
* `chaosDvd-smoke.mjs` / `chaosDesperation-smoke.mjs` on their 6 ROMs, rebuilt on the integrated templates: 6/6 and 6/6.
* Screenshots and reports stay in the scratchpad (`<dir>/all-smoke.json`, one montage per ROM).

## 9c. The DiamondSoul ruleset (2026-10-20)

The combined preset "DiamondSoul" (Fuse IronSoul + `weaponstat=RandomExcludeStarter`, QoL IronSoul, Fuse first, the
DiamondSoul ruleset; docs/DIAMONDSOUL.md "DiamondSoul rules") on three seeds. (These runs predate the second play-test:
the preset applies the QoL patch first since then; `ruleset-roms.mjs` builds what the preset gives, so a re-run uses
QoL first; section 9d ran the ruleset that way.)

```
AOS_ROM=<clean ROM> node tools/emu/scripts/ruleset-roms.mjs --out <dir>        # per seed 4 ROMs (seeds 31337, 424242, 2026)
node tools/emu/scripts/ruleset-smoke.mjs all --dir <dir> --out <dir>/out          # every part, about 5 minutes per seed
```

| Part | 31337 | 424242 | 2026 | What passed |
|---|---|---|---|---|
| boot (production ROM, no gym) | pass | pass | pass | header flags 0x02 (not a test build, markers recomputed), `Preset: DiamondSoul`, file `aosrand_<seed>_(csqol)_(ds).gba`, new game, Soma moves, no watchdog event |
| gym (12 targets x 1800 frames) | 12 / 12 | 12 / 12 | 12 / 12 | magic and canary, the core ran 1604-1800 ticks per fight, hook mask `0x017F` in one frame; probes: fakeKill grant, hook toggle, Headhunter copy, Julius twin, DVD pause, snake at 450 HP |
| combo (5 bosses, 2400 frames + kill) | 5 / 5 | 5 / 5 | 5 / 5 | see below |
| julius (`juliusTwin-smoke.mjs`) | 46 / 46 | 46 / 46 | 46 / 46 | twin 500 HP as built, Julius held at 1 HP, both orders, toggle, draw multiplexer |
| weapon (`weaponPerKill-smoke.mjs`, Creaking Skull gym + Manticore warp) | pass | pass | pass | the exact weapon per kill number after the QoL reset, owned, RAM scenarios |
| chaos (`chaosDvd-smoke.mjs`, `chaosDesperation-smoke.mjs`) | pass | pass | DVD pass; snake 10 / 11 | DVD: start direction per seed, exact steps, box, bounces, hit. Snake: once below 500, ending starts; on 2026 the extra snake entered its dying state 20-45 frames after the core (check `snakesDieWithCore` was instant then), gone before the ending. Since 2026-10-24 the check watches every head frame by frame from the kill: a head runs the game's "parent in state 3" check (`0x080A6104`) only in its sub-state 2, so one in its attack (sub-state 3 and the 1-frame sub-state 1: 106 frames until sub-state 2, measured on rs-2026-gym) finishes the attack first, the game's own snake as well; each head of the killed core must be dying within 120 game frames of the kill being seen, and every head gone by the ending. 2026 then passes 11 / 11 (the extra head was in its attack at the kill, dying 42 emulated / 38 game frames later; the instant value is reported as `allDyingAtKill`) |
| kaizo (`kaizoGraham-smoke.mjs final`, ruleset with / without the final-form speed) | pass | pass | pass | rate 0.250 (2239 of 8957 part-frames), director timers 56.7-56.8 / 103.2 vs 71 / 129, phase 1 timers equal, nothing before the final form or after the blow, defeated |

**Swarm + arena effect at once** (`combo`): rolled per seed (the rolls of that build: since 2026-11-06 "Random kind" picks one of five kinds, so these seeds roll
differently now; section "Zombie swarms" below)

| Seed | Creaking Skull | Manticore | Great Armor | Big Golem | Legion |
|---|---|---|---|---|---|
| 31337 | windy + Medusa Heads (blue) | windy + Winged Skeletons | windy + Winged Skeletons | bouncy + Medusa Heads (blue) | windy + Medusa Heads (blue) |
| 424242 | windy + Medusa Heads (blue) | bouncy + Winged Skeletons | windy + Winged Skeletons | bouncy + Winged Skeletons | windy + Winged Skeletons |
| 2026 | windy + Winged Skeletons | windy + Medusa Heads (yellow) | windy + Ghosts | bouncy + Winged Skeletons | bouncy + Ghosts |

In every fight: the effect ran with the rolled mode (wind pushes in 815-1640 frames, 16-37 bounces), first after
BC_ARMED 91 (Great Armor 108: he wakes later), never before the fight bit, with a closed gate or forced input; the
spawner had the rolled kind; both effects at once in 1237-2281 frames (Legion fewer: his intro forces input for about
1000 frames); children never above the cap (3; Legion 2), no birth with free slots at the reserve (8; Legion 14), at
least 19 room slots free; the boss up the whole fight phase; at the killing blow the swarm stopped and cleared within
2 frames (Legion 9), no effect call, child or spawner in the 240 frames after; BossFlags set; one weapon grant with the
option block's weapon for that kill (kill 1, Legion kill 5 through the gym's stage flags). Room slots peaked at 28 in
the fights; the runner's high-water mark 43 / 46 on seed 2026 was in Creaking Skull's antechamber before the fight
(Fuse's enemies there), not in a fight.

Harness notes: `ruleset-smoke.mjs kaizo` holds Soma's HP and max HP at 9999 (every 30th frame-run), like the other
scripts: with IronSoul's level-1 Soma one hit of the final form passed the gym's god mode and ended in a game over
(seeds 31337 and 2026 without it). The bot's first-form hits are often forced as in `kaizoGraham-smoke.mjs` (reported
as `forced`). Montages and JSON reports stay in the scratchpad (`out/*-montage.png`, `out/ruleset-*.json`).

Harness changes of 2026-10-24 (the full-tier matrix of that day failed 3 of 129 on the bots, not on the ROMs; the ROMs
were rebuilt byte-identical and re-run with `AOS_CACHE=off`):
* `kaizoGraham-smoke.mjs final`, the kill: the bot pressed B every 6 frames, so with a long weapon (the ruleset's
  `[X]Balmung` on 424242) Soma was nearly always mid-swing, the jump pressed then was dropped, and 12 px from the body
  (the old dead zone) he never walked under it: kg-nospeed was not beaten in 3000 frames (a one-frame lag difference
  in the run before decided which of the pair it hit). Now within 6 px, A on frames 0-9 of 40 and B on 12-14 only:
  beaten after 218 / 223 frames (424242), 383 / 230 (31337), 306 / 582 (2026).
* `chaosDesperation-smoke.mjs`: the frame-by-frame head watch above (row "chaos").
* `diamond-all-smoke.mjs`, the Graham probe: his first form picks the orb attack or a fireball attack at random
  (`0x080D4686`), so 900 fixed frames could hold orb attacks only (all-cs2026-qf: 3 of 3, no fireball, `orbs: 0`).
  It now runs at least 900 frames and on, at most 3600, until both kinds were seen (all-cs2026-qf: 956 frames), and
  without Kaizo Graham it also checks the vanilla delay (at least 0x30, as `grahamChecks`).

## 9d. The arena effects' text label (2026-10-20)

The "Windy" / "Bouncy" label (module `roomEffectsLabel`, docs/DIAMONDSOUL.md "4. Windy / bouncy arenas"):

```
AOS_ROM=<clean ROM> node tools/emu/scripts/roomEffectsLabel-smoke.mjs --out <dir> --build [--only windy,bouncy,none,ruleset] [--json <file>]
```

`--build` makes the ROMs (the vanilla map with the gym: every challenge boss windy, every challenge boss bouncy, no
arena effect (the label-off ROM is no longer buildable since 2026-10-22: the label's switch belonged to the retired
Windy / bouncy arenas); and `ruleset-roms.mjs`'s ruleset test build, seed 424242, QoL first). Per ROM and target: new game,
mailbox gym, the door walk-in and intro, the fight until the effect ran 600 frames, a 2.5 s pause, 400 more frames;
every frame the label RAM, the room-effect RAM, the core gate and the item-name box (`0x02000420` id, `0x02000422`
timer, `0x02000423` kind) are sampled.

| ROM | Target | Result |
|---|---|---|
| every boss windy | Great Armor | "Windy" (string 0x785), once, on the first frame the effect ran (BC_ARMED 108: he wakes later), gates 0xD1, input free, GlobalFlags 0x2; the box held it 238 frames, then it went; after the pause the effect ran 309 of 400 frames, no second label |
| every boss bouncy | Big Golem | "Bouncy" (0x786), the same (BC_ARMED 91), 240 frames |
| ruleset 424242 (QoL first; Great Armor rolled windy, Big Golem bouncy, with Winged Skeletons) | Great Armor, Big Golem | as above, with the swarms running |
| windy, label off | Great Armor | the effect ran 909 frames; label RAM untouched, hook 14 never in the hook mask, the box never showed 0x785-0x787 |
| no arena effect | Great Armor | no effect, no label, hook 14 never called |

No watchdog event on the five ROMs. The label appears in the game's item-name box at the bottom left (the box item
pickups and the gym's name popup use), not in the centre of the screen. Montages and JSON in the scratchpad.

### 9d. Zombie swarms (2026-11-06)

Zombies became the fifth swarm kind (docs/DIAMONDSOUL.md section 5, "Zombies"). Headless mGBA 0.10.5 on Linux:

| Run | Result |
|---|---|
| `swarms-smoke.mjs`, all four challenge bosses with Zombies, ROMs `vanilla:zombie`, `zombie+windy`, `zombie+bouncy`, `CopperSoul2026:zombie:424242`, `IronSoul:zombie:31337` (fight 1800 frames with the walk / jump bot, a 200-frame pause, the kill) | first build: 19 / 20, then **20 / 20** with the grounding fix below; every check (spawn after the warm-up, cap 3, reserve, palette, VRAM, one spawner through the pause, stop and clear at the kill, palette freed, BossFlags) |
| the same fight with Ghosts (`vanilla:ghost`, Big Golem) | pass (control) |
| `ruleset-smoke.mjs boot,combo`, the DiamondSoul ruleset, seeds 2026 (Manticore: windy + Zombies), 99 (Great Armor: bouncy + Zombies, Big Golem: windy + Zombies) and 31337 | boot 3 / 3; combo **12 / 12** (the harness's kind names learned Zombies first); lag at most 7 of 2400 frames |

The hang the first build found: on `vanilla:zombie`, Big Golem (Dance Hall 3:15), the run stopped with the emulator's
watchdog ("no VBlankIntrWait/IntrWait/Halt for 180 frames", PC `0x08001AA4` in the tile-collision lookup) every
time, only with the pause and the kill both in the run. An instrumented copy of the smoke (outside the project)
sampled the Zombies every frame: at game frame 6053, camera (272, 48), a new child at screen x 210 (room x 482, the
arena's right wall) had its y falling by about 1400 per sample while the frame counter stood still, i.e.
`GroundEntity`'s step-up loop in a column solid all the way. With `sw_ground` the same frame shows that child once and
not the next frame (dropped), and no lag frame. A first version with 512 probe steps cost about 3 lag frames there (one
probe is far more expensive than it looks); 32 steps (256 px) cost none.

### 9e. JB-X (2026-11-07; his own stats 2026-11-10)

`tools/emu/scripts/jbx-smoke.mjs` (docs/DIAMONDSOUL.md "JB-X", research docs/re/diamond/jbx.md), headless mGBA 0.10.5
on Linux (runner 1.1.0), on its six test ROMs (seed 424242; the rolled modes: Castle Corridor's room 0:8, the Clock
Tower's 30 rooms). **130 / 130 checks** (2026-11-10; 113 / 113 on 2026-11-07, before his own stats) in about 30 s, no
watchdog event, room slots at most 19 of 46, particles at most 71 of 135; `tests/diamond-jbx.test.ts` runs it in its
emulator block (45 / 45), and a second run reproduced the report exactly (the verdict cache's determinism gate is
open).

| Part, scenario | Result |
|---|---|
| every room: 0:3 (normal), 0:14 (save), 0:4 (transition), teleported in | a spawner at the load; Julius (update `0x080CFED1`, id 0x6E, var A 0, HP 6000) 149 frames after it (148 into the transition room, whose load the harness sees a frame later), at Soma's spot of the spawner's 30th update (x the same, y on the floor); fight bit 0, current boss 0, `0x0200A074` bit 1 as before the create; `+0x80` = `jbx_on_damaged` |
| menus off before the create (`0x0200A074` bit 1 cleared at the spawner's 110th update) | still clear after it (his create sets it) |
| the pause menu at the spawner's 60th update, 120 frames | its timer stood still (60 before and after); Julius 279 frames after the load |
| boss rooms 0:10, 6:7, warp room 0:1 | "not allowed", no spawner, no Julius in 300 frames |
| 0:5 then left through its door into the killed 0:3 (menu state 3), right back into 0:5 | 0:3 "killed before"; 0:5 a new Julius 149 frames after the door load, on Soma's spot |
| one hit trace: 600 frames of the bot from one savestate, with `jbx_on_damaged` and with his vanilla `0x080D1A45` | identical HP / state / x on all 300 steps, 8 hits each |
| Grand Cross: his HP 1500 in 0:3 (all four palettes in use: no cross) | the cast set GlobalFlags 0x1000 158 frames later; the next room load cleared it; from the same state his removal cleared it; set before his create, the next load kept it |
| the removal through a running cross (0:6: the cross loads; update `jbx_pending` and HP 1 written while it ran, as no hit reaches him there) | his own update ran 581 frames in `jbx_pending`, the death effect started in state 2; cross entity gone, hold pointer `0x0201316C` 0, 0x1000 cleared |
| the kill in 0:3 (HP 1, the bot) | lethal hit, flame particles (72 particle-frames of `0x0806E525`), the entity gone 65 frames later; song 0x0002 throughout (never 0x25), BossFlags 0, fight bit never set, bestiary `0x020133AD` 0x00 -> 0x40, exactly kill bit 3 new (`0x020001F7` = 0x08) |
| statue save in 0:14, reset, load file 1 | SRAM slot 0's copy 0x08; after the load the 43 bytes as saved; 0:3 "killed before", 0:5 Julius |
| reset, the kill bits 0xFF at the file list, NEW GAME on file 2 | all 43 bytes 0; 0:3 gets Julius |
| the gym's toggle of hook 12; the core's kill switch | "off", no spawner; toggled back: Julius; toggled off while a spawner waited (state 1, 30): it held 300 frames, Julius 88 frames after it was back on; kill switch: "off" |
| one room per area | 13 allowed rooms, one eligible room per area (0:8, 1:7, 2:6, 3:26, 4:3, 5:5, 6:15, 7:16, 7:30, 8:17, 9:3, 10:4, 11:8); Julius in 0:8; 0:3 "not allowed" |
| one area (the Clock Tower) | allowed = its 30 eligible rooms; Julius in 6:8 and 6:0, 0:3 "not allowed"; the kill in 6:0 set the bits of all 30 rooms; 6:8 then "killed before" |
| CopperSoul 2026 + QoL: the opening on the ROM with and without JB-X | 174 samples identical (every entity but the spawner, the four room palettes), so every actor of the event loaded; no Julius; the spawner's timer stood still to the end of the event (GlobalFlags & 0x201) and ran after it, then held at 120 (the room's four palettes in use: 220 frames held, no create) |
| CopperSoul 2026: the kill with weapon 0x05 equipped | the gear unchanged; the control, his vanilla callback: the QoL reset put the weapon back to 0x32 |
| DiamondSoul ruleset base + mods (Second Julius's hook 4 in the ROM) | our Julius kept `jbx_on_damaged` for 300 frames; Second Julius idle (phase 0, no twin, no fight counted) before and after his kill |
| his own stats, vanilla-map builds (no Fuse) | flag clear, no record; the entity has the table's HP 6000, ATK 95 (+0x1C), DEF 80 (+0x3D) in every visit; the kill's popup is the table's string 0x02CB, never 0x068F; bestiary 0x00 -> 0x40 |
| his own stats, CopperSoul 2026 + QoL and the ruleset build (Fuse `enemystat` Random, seed 424242) | his record HP 6000, ATK 145, DEF 55, weak 0, resist 0x0FE0 against the table's (Fuse's roll) 9999, 53, 43; the entity carries his own three values; the kill's popup is string 0x068F ("JB-X +At,-Df"), never the table's 0x02CB; bestiary `0x020133AD` stays 0x00 |
| CopperSoul 2026: Grand Cross against his own HP (his third 2000, the table's 3333; from the savestate with him standing, HP written, 900 frames each) | HP 2666 (between the two): no cast; HP 1900: cast after 86 frames; HP 6000: no cast; the damage values seen in +0x3C: 145 (his own ATK) and the fixed 75, never the table's 53 |
| CopperSoul 2026: the control with his vanilla callback (as the Garden's Julius has it) | the popup is the table's string 0x02CB, not 0x068F; the game's kill sets the bestiary bit (0x00 -> 0x40) and the QoL resets the gear |

Harness findings: a teleport leaves the menu sub-state at 2, and menu state 8 entered with sub-state 2 ends at once
without a room change (`jbx-lib.mjs` `changeRoom` writes state 8 with sub-state 0). Soma placed 32 px inside a door
was walked through it by the bot or pushed through it when Julius repositioned (state 9, which he takes below a third of
his HP near a room edge), so the placement is 64 px inside and the bot keeps 48 px from the edges; with HP 1 Julius
would first cast Grand Cross, so the kills count it as cast (`+0x14` bit 3). No JB-X bug was found; nothing in the
module or the engine changed.

### 9f. Headhunter: all forms at once (2026-11-07)

`tools/emu/scripts/headhunterForms-smoke.mjs` (docs/DIAMONDSOUL.md "Headhunter: all forms at once", research
docs/re/diamond/bosses.md 5.4), headless mGBA 0.10.5 on Linux (runner 1.1.0), gym mid loadout, god mode, RAM-forced
HP, on six test ROMs built by `headhunterForms-roms.mjs` (`vanilla`, `vanilla:p50`, `vanilla:weapon+armor`,
`CopperSoul2026:default:424242`, `CopperSoul2026:qolfirst:777`, `fuse:DoorAllBosses:default:9999`). **290 / 290 checks**
(48 per ROM, 50 with the gear per kill), no watchdog event; at most 18 of 46 room slots, 77 of 135 particle slots and 12
of 32 affine matrices in any run. `tests/diamond-headhunterForms.test.ts` runs the vanilla build in its emulator block.
Two more builds with the enemy speed roll on (`vanilla:speed`, `CopperSoul2026:speed:424242`: the speed module's
`UpdateEntities` wrapper in the ROM, which until the fix of the same day ran some entity updates deeper on the stack
(section 9g); Headhunter's forms keep a stack-local animation record in +0x68): 96 / 96 checks, no watchdog event (the
module's template `contentSha256` 26ff98c9..., the old wrapper). Re-run on the fixed wrapper (section 9g), both builds
rebuilt: 96 / 96 checks, no watchdog event, but on a working copy of this module between that template and its
graphics multiplexer of 2026-11-07 (its code differs from both; no template of it is kept). Run again on a later
working copy with the multiplexer (template `contentSha256` f829f17e..., replaced since) and the smoke's 50 checks per
ROM, both builds rebuilt: 49 / 50 checks on each, no watchdog event, at most 18 of 46 room slots and 75 of 135
particles; the one failure, `allKeepActing` (one of the three Headhunters showed 2 or 3 different state / sub-state
pairs in the 1800 frames of fighting, the check asks for 4), failed the same way on `vanilla` and
`CopperSoul2026:default:424242` without the speed roll (49 / 50 each), so it was this module's open check, not the
wrapper's. The module with the multiplexer has been run with the speed roll since: 606 / 606 below, and on the final
speed code and this module's template `contentSha256` 4d095b96... 254 / 254 on five builds with the wrapper (section
9g, "The final code's runs"). The module never calls her update itself:
the copies are room entities that `UpdateEntities` runs like the original.

| Part | Result |
|---|---|
| her intro's end | both copies in the same game frame (it took 6 to 8 emulator frames: one short hitch), status "all forms up", 2 placed; each copy with the share (700, 350, 1113 or 399 HP as the build has it), intro step 4, var A 1; the original cut to the share and in form 1; the copies at room x 144 and 368 (Soma at 213, in from the left) or 208 and 368 (Soma at 298, in from the right), at least 64 px from Soma and from each other; no input override after her intro, no input lock |
| the forms | within about 100 frames the 0x3E copy in form 2 (the hag, flying) and the 0x3D copy in form 3 (the lizard), the original in form 1, all at full share |
| 1800 frames of fighting | no form change, nobody above the share, no bar ended (the harness tops anyone below 40 HP up), all three up, BossFlags bit 4 clear, the fight bit on |
| kills, either order | each Headhunter dies at the end of her bar in her own form (state 2, no refill); the first two: no orb, no soul, EXP unchanged (the killing step gave 0), the gate held 2 calls each, the fight goes on, BG2 (the shelf of heads), her event bit and the song as before, gear and level unchanged; the last: exactly one orb and one soul, her EXP (3000 on every build), BossFlags bit 4, the fight bit off, the shelf off and the event bit set as after a vanilla kill; the module's counters 3 bars, 2 without EXP |
| weapon and armor per kill (`vanilla:weapon+armor`) | the gear unchanged after the first two deaths; after the last (the soul-get box closed) the weapon 29 to 20 and the armor 11 to 9, in both orders |
| harness assists | none, except on DoorAllBosses 9999: the bot could not reach the lizard (she clings to the ceiling and leaps), so the harness put her beside Soma once in each order (her state untouched) |

Harness lessons: making two Headhunters is a long game frame, so the script waits for the core's tick counter before
it reads RAM (read inside that frame, the module's status was half written); the intro's own last input override is
still in the boss context's "forced" bit a frame later, so "no second intro" compares the core's override stamp
instead; a soul that appears where Soma stands is taken within a frame or two (scanned every frame); the soul-get box
freezes the entities and the dispatcher while MenuState stays 1, so the weapon / armor grant needs A pressed while the
core's ticks stand still. No bug of the module was found by these runs; the fallback spot of the option block moved
from 256 to 272 (all spots 64 px apart, so two are always clear of Soma; the runs' spots are unchanged).

**After the site owner's first play-test (2026-11-07).** The owner saw the copies frozen and the hag's graphics
garbled. Both were reproduced and fixed the same day (docs/DIAMONDSOUL.md "Headhunter: all forms at once"): the head
helpers of the forms a copy skips are deleted at her create (the new check `skippedHeadsGone`), and her paged graphics
go through a unit multiplexer (the owner chose flicker). `allKeepActing` now asks each Headhunter for at least 2
different AI state / substate / step triples (+0x0A, +0x0B, +0x0C) and at least 24 px of movement (the lady does all her
walking and throwing in state 0 substate 3, its step toggling 0 / 1, as both ladies of Double Headhunter do: the old
"4 state / substate pairs" failed her whenever the bot hit her rarely), and never stuck in an empty substate. Twelve
builds (`vanilla`, `vanilla:f2`, `vanilla:p50`, `vanilla:weapon+armor`, `vanilla:speed`,
`CopperSoul2026:default:424242`, `CopperSoul2026:qolfirst:777`, `CopperSoul2026:speed:424242`,
`CopperSoul2026:speed+f2:424242`, `fuse:DoorAllBosses:default:9999`, `ruleset:default:424242`, `ruleset:f2:31337`;
`f2` = turns every second frame, `ruleset` = the combined preset "DiamondSoul" with the gym): **606 / 606 checks**, no
watchdog event, at most 10 of 46 room slots, 44 of 135 particles and 16 of 32 affine matrices; no harness assist was
needed. The speed-roll runs owed above are among them (50 / 50 each).

The new `headhunterForms-gfx.mjs` checks the graphics frame by frame: what each 2 KiB unit of her swap sub-slot really
holds (its VRAM rows against the pages unpacked from the ROM under test), which sprites drawn from her slot were really
drawn (each frame part matched to an OAM entry by position, shape, size and its expected tile, so two sprites at the
same place are told apart) and whether a drawn sprite has a unit that holds another page (garbled). Runs: her intro's
end and the change into the forms (480 frames), Soma idle (about 1200 frames) with the multiplexer switched off (harness
byte +7) and on from one savestate (no input: the same game frames, compared up to the first lag that differs), and the
bot fighting with it on. Six builds:

| Build | garbled frames, off | on (start, idle, fight) | lag frames idle, off / on | lag frames, bot fight |
|---|---|---|---|---|
| `vanilla` | 1033 of 1154 | 0, 0, 0 | 23 / 106 | 102 of 1007 |
| `vanilla:f2` | 1033 of 1154 | 0, 0, 0 | 23 / 62 | 52 of 1102 |
| `CopperSoul2026:default:424242` | 817 of 1097 | 0, 0, 0 | 51 / 72 | 63 of 1076 |
| `fuse:DoorAllBosses:default:9999` | 878 of 1177 | 0, 0, 0 | 11 / 29 | 85 of 1037 |
| `ruleset:default:424242` | 788 of 1067 | 0, 0, 0 | 67 / 85 | 228 of 767 |
| `ruleset:f2:31337` | 951 of 1102 | 0, 0, 0 | 51 / 91 | 164 of 880 |

With the multiplexer on, the hag is drawn in about 60 % and the lizard in about 30 to 40 % of the frames while all three
are on the screen (where their units overlap they take turns, three ways when the lady draws from page 3), the lady in
about 90 %; the game's own whole-page loads of her slot are all held back (0 let through with it on, 300 to 530 with it
off). How the lag was brought down: the first, whole-page version queued an 8 KiB page at each turn (vanilla idle 121
lag frames, ruleset 424242 103, 31337 173); the cost is the copying (a scratch build that copied a quarter of each page
lagged 36, one that copied nothing 35), so the multiplexer copies only the units that change (2 KiB each), and the
`flicker` choice every second frame halves the copies. A sprite whose frame needs a unit that holds another page is held
back one frame, never drawn from the wrong tiles.

### 9g. The speed wrapper's stack rule (2026-11-07)

**The finding.** On the site owner's stream a ROM of the DiamondSoul ruleset (seed 39799291) restarted in room 0:42
shortly after a Peeping Eye died. Traced in the emulator: the speed module's `UpdateEntities` wrapper (in every ROM
with the speed roll or Kaizo Graham) called most room entities through its fast path at UpdateEntities' own sp
(`0x03007EAC`), but the frame's first room entity and every classed enemy through its full path 24 bytes deeper
(`0x03007E94`: it had pushed r4-r7 and lr, then lr again). Peeping Eye keeps the address of an animation record on its
own stack frame in `+0x68` (`0x08087F3A` / `0x08087F5E`, through `0x0803F0E4`) and its animation code reads it in later
frames (`0x0803F17C`); at the deeper entry that address held its own saved return address `0x087B4305`, entry 0x87B
of its animation table was 0 and `bx r2` at `0x080DA7A8` jumped to 0 (a reboot). 17 call sites in the game keep such
a record (Peeping Eye, Catoblepas, Gorgon, Mimic, Stolas, Headhunter and her forms). The fix (docs/DIAMONDSOUL.md section
3, `speed.asm` THE STACK RULE): the full path keeps its registers in the module's RAM and calls every update at
UpdateEntities' sp, with r0 = the entity and r1 = its update, like the game's own call.

**The project's check: `enemySpeed-smoke.mjs depth`** (also in `all`; ROMs `es-depth` = every regular type at 150 % but
Peeping Eye, which keeps class 0, and `es-depth-kaizo` = Kaizo Graham alone, from `enemySpeed-roms.mjs`, set `default` or
`depth`). In each vanilla room with a Peeping Eye (0:18, 0:20, 0:35; the eye behind 1, 8 and 3 room entities) it
checks that the eye keeps its record at `0x03007E90` (UpdateEntities' sp - 28), deletes the room entities in the lower
slots the game's way (`+0x59` bit 3), so the eye becomes the frame's first room entity and runs on the wrapper's full
path, and steps 300 frames one by one. The runner 1.1.0 has no PC trace, so the check reads the record's address from
RAM instead of the sp at each update's entry: it moves when the depth does. Results: the fixed builds 6 / 6 rooms pass
(the eye the frame's first room entity in all 300 frames, its record at `0x03007E90` throughout, no watchdog event); the
same builds with the old wrapper 6 / 6 fail (in the first frame on the full path the eye set its record 24 bytes lower,
`0x03007E78`). `tests/diamond-enemySpeed.test.ts` runs it (120 frames) in its emulator block, and its Thumb model checks
sp, r0 and r1 at every update entry on every path without the emulator.

**The investigation's runs** (scratch tools of the investigation, not in the project; the runs of 2026-11-07):

| Run | Old wrapper | Fixed wrapper |
|---|---|---|
| room 0:42 of seed 39799291 (DiamondSoul ruleset, the stream's ROM rebuilt), 60 sessions of 8000 frames (20 each: hopping in from 0:41, fighting from 0:43, sweeping from 0:41) | 7 reboots (5 sweep, 1 hop, 1 fight) | 0 (483,258 frames) |
| the same seed with the speed roll as the only DiamondSoul mod (vanilla palette, no QoL) | 9 reboots | 0 |
| the stream's last 410 frames before the reboot (a ring state and the recorded input) | the reboot at replay frame 404 | no failure; 1800 more frames, the eye died normally at frame 406, its record at `0x03007E90` throughout |
| the frame before the reboot with LEFT+A held | a reboot in 1 frame | runs on in game |
| a single-step trace of every update entry of the room's five update functions (a scratch runner build with a PC trace), 20 frames | the eye that was the frame's first room entity at sp `0x03007E94` in every frame (the room's other eye, on the fast path, at `0x03007EAC`) | every entry at `0x03007EAC`, the first room entity's included |

**The final code's runs** (2026-11-07, after the review fixes: the speed module's template `contentSha256` ac562aae...,
Headhunter: all forms at once 4d095b96...; Linux, runner 1.1.0, mGBA 0.10.5, `AOS_CACHE=off`, at most four runners).
Seed 39799291 rebuilt through the pipeline (DiamondSoul preset) is byte-identical to the fixed build above and differs
from the stream's ROM only in the speed code (DS+0x41A0-0x4693) and Fuse's naming-screen markers (recomputed over the
final ROM). Copying the old speed code into a fixed build ("old twin") gives the stream's ROM back, markers aside, so
each old / fixed pair below differs in the wrapper only. Scratch tools, not in the project:

| Run | Result |
|---|---|
| room 0:42, the 60 sessions above, on four builds | the stream's ROM (the control) 7 reboots again (5 sweep, 1 hop, 1 fight); fixed 0 / 60 (483,258 frames); the speed roll as the only mod 0 / 60; the speed roll and Kaizo Graham as the only mods 0 / 60; at most 39 of 46 room slots and 55 of 135 particles |
| those sessions, old against fixed | 52 of the 53 sessions without a reboot on the stream's ROM give the same report on the fixed one. The other one (hop, seed 208) and a lockstep run of both ROMs (one state, the same input, every frame compared) part exactly where the eye, as the frame's first room entity, keeps its record at `0x03007E78` (old) instead of `0x03007E90` |
| the stream's replay; the frame before the reboot with LEFT+A | fixed: no failure in 410 frames and 1800 more (the eye freed at frame 406, its record at `0x03007E90`); runs on in game. The stream's ROM: the reboot at replay frame 404; a reboot in frame 1 |
| PC trace of every update entry, 12 rooms of the seed with a record keeper, 60 frames as found and 60 with the keeper made the frame's first room entity: Peeping Eye 0:12, 0:42, 2:14, 7:11; Catoblepas 2:7, 3:18, 4:14; Gorgon 4:1, 7:29; Mimic 8:6, 11:8; Stolas 8:12 | 18,878 entries from the wrapper (16,742 on the fast path, 2,136 on the full path), every one at sp `0x03007EAC` with r0 = the entity and r1 = its update; keepers with the record on their stack at `0x03007E90` (Catoblepas `0x03007E8C`). The stream's two states: every entry at `0x03007EAC` (the stream's ROM: the eye at `0x03007E94` with r1 = `0x087B420B`, then pc 0) |
| PC trace in boss fights through the gym, 80-100 frames | Kaizo Graham's final form (`kg-final`): 740 entries, all on the full path and at `0x03007EAC`; body, head, each hand and the director entered 100 times in 80 frames (+25 %), the core 80. Double Headhunter (the ruleset's gym builds, seeds 31337 and 424242) and Headhunter: all forms at once with the speed roll (vanilla, CopperSoul2026 424242, the ruleset 424242; both of that module's templates of the day): every entry at `0x03007EAC`, also with the second Headhunter, the 0x3D copy and the 0x3E copy each made the frame's first room entity |
| speed identity: `es-allplus` and `es-allminus` built with the fixed and with the old speed code, both runners in lockstep from one state with the same input, 1200 frames in each of 12 vanilla rooms (0:5, 0:6, 0:8, 0:18, 0:20, 1:3, 2:4, 3:3, 4:3, 5:4, 6:3, 7:4) | identical in all 28,800 frames: the frame counter, all 46 room slots, the player and the module's counters (19,728 extra updates at 150 %, 20,457 skipped at 50 %) |

The project's suites on the final code (ROMs built by the project's scripts):

| Suite | Result |
|---|---|
| `enemySpeed-smoke.mjs all` (`enemySpeed-roms.mjs --set all`) | tiers pass with the recorded numbers exactly: Skeletons x1.132 / 1.179 / 1.215 / 1.282 / 1.327 / 1.367 / 1.427 / 1.465 at 115 .. 150 % and x0.727 / 0.689 / 0.638 / 0.597 / 0.549 / 0.507 at 75 .. 50 %, the counters exactly k/20; bosses 36 / 36; names 4 / 4 (at most 104 px); depth 6 / 6 rooms. `graham` fails its "sped all through" check only: `es-graham50` is byte-identical to `es-base` since Graham always faster was retired (2026-10-22), so the part has nothing left to measure (his fight, kill and defeat pass) |
| `enemySpeed-shared-smoke.mjs all` (`--set shared`) | records and popups (8 / 8) pass; mobs 23 / 24 and bosses 31 / 32: `es-fuse-greatArmor-p10` (Fuse room 5:4, which lags without DiamondSoul: animation clock x1.43 for 1.50 +- 0.06) and `es-fuse-manticore-p10` (the boss's animation clock); their old twins give byte-identical reports, so neither is the fix |
| `enemySpeed-shared-smoke.mjs ruleset` (`--set ruleset`, seeds 31337 and 26) | 20 / 24: seed 26's Great Armor on all three builds (its rolled swarm is Zombies, which the script's swarm census of Ghosts, Winged Skeletons and Medusa Heads does not count; the arena ran all 1800 frames) and 31337 `allminus` Manticore (two heal orbs at the kill instead of one); the old twins give the same reports |
| `kaizoGraham-smoke.mjs all` | graham 5 / 5, final 2 / 2 (2239 extra updates in 8957 part-frames, exactly 5 of 20; the director's timed states 56-57 and 103-104 frames against 71 and 129; through his defeat), sdk 4 / 4 |
| `doubleHeadhunter-smoke.mjs` (vanilla start, below50, nogate; CopperSoul2026 424242 and 777 QoL first; DoorAllBosses 9999) | 6 / 6 |
| `ruleset-smoke.mjs all` (seeds 31337, 424242, 2026) | every part on every seed: boot, gym 12 / 12 each, combo 4 / 4 each, julius, weapon, chaos, kaizo |
| all-mods (`diamond-all-roms.mjs`, `diamond-all-smoke.mjs --jobs 4`) | 96 / 96 fights, every probe, no watchdog event, hook mask `0x6D7F`; at most 28 of 46 room slots (AreaExpert) and 77 of 135 particles, as in the run before the fix |
| `headhunterForms-smoke.mjs` with the wrapper (`vanilla:speed`, `CopperSoul2026:speed:424242`, `CopperSoul2026:speed+f2:424242`, `ruleset:default:424242`, `ruleset:f2:31337`) | 254 / 254 checks, no watchdog event |
| `tests/diamond-enemySpeed.test.ts` with `AOS_ROM` and the emulator | 43 / 43 |

Harness lessons: deleting entities the game's way (`+0x59` bit 3: UpdateEntities frees the slot after the entity's
update) is enough to make any entity the frame's first room entity; zeroing `+0x00` would leave its sprite and slot
bookkeeping behind. A PC trace on an update function also sees the game's own calls of it (Manticore's tail segment
`0x080733D4` updates the next segment, `0x1C` deeper each time, 600 calls in 7:29), so the depth check counts only
the calls whose `lr` is UpdateEntities' return (`0x08000B9B`, the fast path) or inside the speed code (the full path).

## 10. Known gaps

* Hang detection relies on AoS calling `VBlankIntrWait` once per frame and on the game frame counter at `0x02000000`.
  `--no-aos` turns the frame-counter criterion and the probes off for other ROMs.
* PNG GUI savestates: the conversion is verified only against a synthesized state (section 8). No state saved by the
  GUI was available.
* The emulator runs prove "boots, runs, no crash, softlock or exhaustion, a bot can reach and often kill the boss";
  only human play-testing proves beatability. Bots use god mode and RAM-forced HP; Chaos phase 1 is not killed by the
  generic bot; Graham is killed by `enemySpeed-smoke.mjs graham` and `weaponPerKill-smoke.mjs` (plan `graham:gym-good`).
* Not run: real save / load cycles and QoL softcore deaths (savestates restore RAM too), a real GBA BIOS, sound (the
  desperation cue is not heard headless).
* Screenshots are uncompressed-deflate PNGs (about 115 KB each), because the runner links no zlib.
* The input timeline has frame resolution. Input is applied before each frame, as on hardware, where keys are sampled
  once per frame.

## 11. Commands

`package.json`: `npm run check:matrix` (section 12.6), `npm run emu:build` / `emu:check` / `emu:smoke`, `emu:gym-roms` / `emu:gym`, `emu:all-roms` / `emu:all`,
`emu:room-effects`, `emu:chaos-roms` / `emu:chaos-dvd` / `emu:chaos-snake`, `emu:swarms-roms` / `emu:swarms`,
`emu:speed-roms` / `emu:speed`, `emu:weapon-roms` / `emu:weapon`, `emu:julius`, `emu:headhunter`, `emu:headhunter-forms` (arguments after
`--`). The vitest suites `tests/diamond-*.test.ts` run short emulator checks whenever `.tools/mgba/0.10.5/bin/aos-runner.exe`
and `AOS_ROM` exist (`AOS_EMU_OUT` = where their temporary files go); the full matrices are the scripts above.
docs/re/diamond/test-strategy.md tier B and docs/DIAMONDSOUL-DESIGN.md 4.7 / 9 point here.

## 12. Speed-ups (2026-10-21; docs/speedup/PLAN.md ranks 2/4 runner side, 3, 5, 6, 8, 10)

None of these changes what the emulator computes or what a test checks. Each has a one-time equivalence proof that
is kept as a script (guardrail G7: re-run it when the runner, mGBA or Node changes), and `AOS_REFERENCE=1` switches
every optional one off (render always, legacy sampling, no boot reuse): exactly the 1.0.0 work, on runner 1.1.0
(`AOS_RUNNER=.tools/mgba/0.10.5/bin/aos-runner.exe` selects the 1.0.0 runner itself). `node tools/emu/run.mjs list`
prints the settings in effect and why.

| Switch | Values (default first) | What |
|---|---|---|
| `AOS_REFERENCE` | unset / `1` | `1`: every optional speed-up off (the reference run, PLAN G6) |
| `AOS_EMU_RENDER` | per runner / `always` / `lazy` / `off` | rendering (12.2); the default is `lazy` only for a runner whose SHA-256 passed `render-selftest`, else `always` |
| `AOS_EMU_SAMPLING` | `batched` / `legacy` | batched sampling (12.3) |
| `AOS_EMU_BOOT_REUSE` | on / `0` | boot reuse inside one process (12.4); `AOS_CACHE=off` also turns it off |
| `AOS_EMU_SLOTS` | `1` / `N` | runners at once, machine-wide (12.5) |
| `AOS_EMU_SLOT_TIMEOUT` | `480000` ms | how long a runner start waits for a slot |
| `AOS_RUNNER` | `tools/tool-paths.mjs` `RUNNER_BUILD` | another runner executable |
| `AOS_EMU_READLOG` | unset / `1` | log every value a read returned (the equivalence scripts) |

### 12.1 Fast reads (rank 3)

`readbytes` (and `readmulti`, `step`, `dump`, traces) reads EWRAM, IWRAM, palette, VRAM and OAM - their base ranges,
not the mirrors - straight from mGBA's memory blocks (`mCoreGetMemoryBlock`; `GBALoad8` is a plain array read there
too) and writes the hex through a lookup table instead of one `snprintf` per byte. IO, BIOS, ROM, SRAM, mirrors and
unmapped space still go over the bus.

* Proof: `node tools/emu/scripts/runner-ab.mjs --out <dir> --new <exe>`: the new-game flow recorded on runner 1.0.0
  and replayed as a fixed script on both runners, then `readbytes` over every region (BIOS, EWRAM and its mirror,
  IWRAM, IO, palette, VRAM and its mirror, OAM, ROM, SRAM, unmapped space, block ends, the 32-bit wrap), `read` at
  unaligned addresses, walking, the reads again and `dump` of every region. **2026-10-21 (the installed 1.1.0): 788
  of 788 reply lines byte-identical** (the report differs only in the version and the timings), **23 of 23 dumps
  identical**.
* Ongoing: `watchdog-selftest` compares `readbytes` with `read` at 64 random addresses (2026-10-21: pass).
* Measured (best of 30, on a loaded machine): 27,456 bytes 3.19 -> 0.31 ms, 6,072 bytes 0.76 -> 0.13 ms, 768 bytes
  0.20 -> 0.08 ms.

### 12.2 Lazy rendering (rank 6)

`config render lazy` sets mGBA's GBA frameskip counter before every frame (`src/gba/video.c`: scanlines are drawn and
`finishFrame` is called only while `frameskipCounter <= 0`); memory, IO, DMA, IRQs and timing do not depend on it.
Lazy mode draws exactly the frames a screenshot can see: the last frame of `run` / `press` / `step` (unless
`norender`), every frame of `until` and `mailbox ... WAIT` (their last frame is known only afterwards), `shotat`
frames, and every frame while `fail-shot` is set. `off` draws only `shotat` and `fail-shot` frames. A screenshot of a
frame that was not drawn is refused (by the runner and by `AosEmu.screenshot`); after a watchdog failure that stopped
a run early, the stale picture is written with `stale: true` instead, so the failure stays the reported error.
`deathPhase2-gfx.mjs` and `juliusTwin-gfx.mjs` run their screenshot-free measurements (`noShots`, as the vitest
suites do) with render `off` (`emu.withRender`).

* Proof: `node tools/emu/run.mjs render-selftest --out <dir> (--build-boss | --boss-rom <all-*.gba>)`: the same
  state and input in fresh runners with render always, lazy and off; after every frame-running command the SHA-1 of
  EWRAM, IWRAM, IO, palette, VRAM and OAM in all three and the PNG in always and lazy; at the end one more drawn
  frame, its PNG and the savestate's core part. Scenes: boot (power-on, the new-game flow, 4,120 frames), walk
  (walking, jumping, attacking, 1,215 frames in chunks of 1-400) and boss (Death in the gym of an all-mods ROM, a
  fixed attack pattern, 1,199 frames). **2026-10-21, runner 1.1.0 (SHA-256 2409bb89...): pass - 189, 18 and 216
  checkpoints, every memory hash and every PNG identical, the off runs identical after their one drawn frame.**
* The pass is recorded per runner SHA-256 in `tools/emu/render-selftest.json`; run.mjs uses lazy by default only
  for such a runner, so a rebuilt runner draws every frame again until the self-test has passed on it. A run takes
  about 2-3 minutes (the boss ROM build included); `check:full` can run it every time.
* Measured (walking, 600 frames in chunks of 100, on a loaded machine): always 284-357 fps, lazy 378-571, off
  564-631.

### 12.3 Batched per-frame sampling (rank 10)

* **Prefetch** (`AOS_EMU_SAMPLING=batched`, no script change): after each frame-running command `AosEmu` sends a
  `readmulti` of the regions the script read after the last three frame commands in the same write, and answers
  `read` / `readBytes` / `readMulti` / `status` from that copy until the next command that can change the machine
  (any command but `read`, `readbytes`, `readmulti`, `status`, `screenshot`, `savestate`, `dump`, `report`, `echo`,
  `watch`, `uncanary`, `shotat`, `trace`). The copy is taken right after the same frame, before anything else, so the
  values are the ones a direct read would return. Only memory without read side effects is prefetched (EWRAM,
  IWRAM, palette, VRAM, OAM); unaligned 16/32-bit reads outside EWRAM (the bus rotates them) always go to the runner.
* **`step`** (`emu.step`): keys + frames + reads in one round trip; `ruleset-smoke.mjs`'s `comboStep` uses it (with
  `AOS_EMU_SAMPLING=legacy` or runner 1.0.0 it sends the same keys / run / readbytes commands as before).
* **Traces** (`trace add/count`, `emu.traceStart/traceAdd/traceCount/readTrace`): in-runner sampling after every
  frame for post-hoc checks; available, not yet used by a script.
* Proof: `node tools/emu/scripts/sampling-equivalence.mjs --dir <dir> --build-roms`: each hot loop on runner 1.0.0
  with legacy sampling and render always (today's work) and on runner 1.1.0 with batched sampling and lazy rendering;
  every value every read returned (in order), the normalized report and every PNG must be identical.
  **2026-10-21: identical in all six:**

  | Loop | Reads compared | Seconds, legacy -> batched | Commands sent |
  |---|---|---|---|
  | deathPhase2-gfx `measure` + juliusTwin-lib `chaseAndHit` (600 frames) | 63,884 | 87.8 -> 28.0 | 68,957 -> 5,144 |
  | juliusTwin-gfx `measure` (300 frames) | 31,773 | 85.4 -> 28.4 | 38,154 -> 6,431 |
  | ruleset-smoke `comboStep` (Creaking Skull, 600 frames; 5 PNGs) | 3,083 | 24.2 -> 19.5 | 6,024 -> 2,119 |
  | chaosDvd-lib `chaseAndHit` (chaosDvd-smoke; 13 PNGs) | 2,235 | 20.8 -> 18.2 | 3,228 -> 1,117 |
  | diamond-all-smoke samples and the Balore / Death / Graham probes (300-frame fights; 16 PNGs) | 2,554 | 36.9 -> 28.6 | 5,589 -> 3,133 |
  | doubleBaloreTogether-smoke `p1` sampling (600 frames; 5 PNGs) | 6,192 | 29.6 -> 15.3 | 7,753 -> 1,879 |

  The scenarios were shortened for the proof, and three of them then fail their own long-fight checks - identically
  in both runs. The full-length runs are the vitest suites and the matrices.

### 12.4 Boot reuse (rank 5, emulator part)

`newGameToControl(emu, { reuse: true })`: the first boot of a ROM in a process runs for real and is kept (savestate
plus `runnerstate`: the runner's frame number, watchdog and SWI counts, slot maxima, events, logs and the picture in
the video buffer); a later boot of the same ROM bytes, runner build, `aos-flow.mjs` version (its SHA-256), BIOS and
runner options loads them. Only a runner that has not run anything yet qualifies. The kept boots live in
`<cache root>/emu-boot-run/<pid>-<random>/` (cache root: `AOS_CACHE_DIR`, else `%LOCALAPPDATA%\aos-diamondsoul-cache` on Windows, `~/.cache/aos-diamondsoul-cache` elsewhere) (ROM-derived, so never in the
project) and are deleted when the process exits (leftovers of dead processes at the next start). Used by the gym
matrix (`diamond-all-smoke`, `diamond-gym`), every ruleset part but `boot`, and the per-mod smoke scripts; the boot
scenarios keep real boots (`boot-to-title`, `new-game`, `control-check`, `--ds-canary`, `hello-hook`,
`watchdog-selftest`, the ruleset `boot` part, `gym-chord`).

* Proof: `node tools/emu/scripts/boot-reuse-check.mjs --dir <dir>`: one gym fight (Manticore, 600 frames, with the
  DiamondSoul checks) and one ruleset combo (Creaking Skull, 600 frames) after a real boot and from a reused one.
  **2026-10-21: identical normalized reports (frame numbers, watchdog and SWI counts, logs, events, slot maxima),
  PNGs and post-boot reads in both cases**; gym 10.7 -> 2.4 s, combo 14.7 -> 6.0 s.
* Persistent post-boot states across processes (rank 15) store the same savestate + runnerstate pair under a cache
  key: section 13.2.

### 12.5 The emu slot (ranks 2 / 4, runner side)

`AosEmu.start` takes a slot of the `emu` pool before it spawns the runner and frees it when the runner exits
(`tools/emu/emu-slot.mjs`): lock files `%TEMP%\aos-slots\emu-<i>.lock` in the format of the slot prototype
(`tools/speedup/process-slot.mjs`), a dead owner's slot reclaimed, capacity `AOS_EMU_SLOTS` (1; 2 on an otherwise
idle machine), first come first served (each start leaves a queue ticket `emu-queue-<time>-<pid>-<n>`; only the
oldest live ticket takes a free slot, so a process that starts runner after runner cannot starve a waiter),
re-entrant within one process (a script driving two runners in lockstep shares its slot). The vitest setup file
`tests/setup/emu-lane.ts` adds a per-file lane (pool `emu-file`) on top. A start that has to wait says so (stderr and `%TEMP%\aos-slots\emu-waits.log`, naming the holder) and gives up after
`AOS_EMU_SLOT_TIMEOUT` (480 s, below vitest's 600 s test timeout). `node tools/emu/emu-slot.mjs --status` lists the
holders. When the shared slot module `tools/lib/slots.mjs` exists, `AOS_EMU_SLOT_BACKEND=shared` uses it instead.

### 12.6 `npm run check:matrix` and `--jobs` (rank 8)

`diamond-all-smoke.mjs` (per ROM), `ruleset-smoke.mjs` (per seed) and `smoke.mjs` (per cell) take `--jobs N`: one
`node` process per job, N at once, each with its own runner and emu slot and its output in `<out>/logs/<job>.log`;
the merged report is the one a serial run writes. With `AOS_EMU_SLOTS=1` the jobs still run one runner at a time.

```
AOS_ROM=<clean ROM> npm run check:matrix -- [--matrices all,ruleset,chaos] [--mods a,b] [--jobs N] [--seeds a,b]
                                            [--work <dir>] [--keep] [--known <known.json>]
```

It builds the ROMs of the all-mods matrix (8 baselines), the ruleset (3 seeds) and the Chaos smokes into a work
directory outside the project (`<tmp>\aos-check-matrix\<time>`), runs them with `--jobs N`, deletes the ROMs,
savestates and single screenshots afterwards (reports, montages and logs stay; `--keep` keeps everything), writes one
JSON result to `AOS_CHECK_RESULTS` (default `%TEMP%\aos-check-results\matrix-<time>.json`: code-state hash, duration,
per-matrix counts, failures, runner and settings) and prints one line (`check:matrix PASS|FAIL ...`). `--mods` picks
the matrices that cover those mods (every mod: the all-mods matrix; the Chaos mods: also the Chaos smokes); `--known`
lists failures already known this round (still run and reported, not counted). It refuses to start with less than
3 GB free on the work drive. `--tier full` (the default of `npm run check:matrix`) runs today's frame budgets and
seeds; `--tier quick` is the inner-loop tier of section 14.

2026-10-21, `--jobs 2 --seeds 424242` with `AOS_EMU_SLOTS=1` (so one runner at a time; the parallel-runner gain
needs `AOS_EMU_SLOTS=2` on an idle machine and was not measured): 12.9 min; all-mods 96 / 96 fights, Chaos 12 / 12,
ruleset 6 / 7 parts. The failing part is `combo` on Legion, check `weaponAsBuilt`: the grant was weapon 44 (Trident,
the table's first entry) where the script expects kill 5's weapon 45 (Lance, kill number from the gym's stage flags).
The same run on runner 1.0.0 with `AOS_REFERENCE=1` fails identically (identical normalized report), so it is the
current tree's behaviour against an older expectation, not a speed-up effect.

### 12.7 Measured on the vitest emulator suites

The 20 `tests/diamond-*.test.ts` files that drive the emulator (335 tests), 2 workers, the per-file emulator lane on,
on a machine shared with other agents (so +-30 %), 2026-10-21:

| | Reference: runner 1.0.0, `AOS_REFERENCE=1` | New defaults: runner 1.1.0, lazy, batched, boot reuse |
|---|---|---|
| Result | 335 / 335 passed | 335 / 335 passed, the same test IDs and statuses |
| Wall time | 34.5 min | 15.6 min |
| Time in the emulator tests | 940 s | 599 s |
| juliusTwin / deathPhase2 / weaponPerKill | 150 / 139 / 194 s | 58 / 71 / 115 s |
| doubleBaloreTogether / relinkAdapter-sdk / diamond-all | 114 / 61 / 36 s | 75 / 23 / 25 s |
| kaizoGraham / grahamSpeed | 105 / 55 s | 107 / 54 s |

kaizoGraham and grahamSpeed did not get faster: their loops send `keys` + `run 1` per frame (two round trips with
the prefetch) and are dominated by emulation and mailbox waits; porting their `frame()` helpers to `emu.step`, as
`comboStep` was, is the next candidate.

### 12.8 Clearing

What stays after a process are the reports, montages and logs of `check:matrix` work directories (delete
`%TEMP%\aos-check-matrix`) and its results in `%TEMP%\aos-check-results`. Kept boots are deleted with their process;
`<cache root>/emu-boot-run` can be deleted at any time while no emulator test runs. The caches
of section 13 (`emu-verdicts`, `emu-state`, `emu-repro`, `emu-repro-run`, `emu-index`) are cleared as described in
13.6.

## 13. Caches across runs (2026-10-21; docs/speedup/PLAN.md ranks 14 and 15, user decision D2)

Two caches reuse emulator work across runs, and a third piece keeps what a failure needs. They live in `tools/emu/cache/`
and store only outside the project, under the speed-up cache root (`AOS_CACHE_DIR`, else
`%LOCALAPPDATA%\aos-diamondsoul-cache` on Windows, `$XDG_CACHE_HOME/aos-diamondsoul-cache`, else `~/.cache/aos-diamondsoul-cache` elsewhere; size cap `AOS_CACHE_MAX_GB`, least recently used first, applied after every
check command and by these caches themselves at most every 30 minutes per process; docs/TESTING.md 7), because
everything in them is derived from the ROM. Our code always runs live: a test builds its ROM with the code
under test, and only the emulator run of exactly that ROM by exactly that harness is reused. `AOS_REFERENCE=1` (the
reference run, `check:reference`) and `AOS_CACHE=off` switch all of it off, so those runs send exactly the commands
they sent before.

### 13.1 Verdict reuse for byte-identical ROMs (rank 14)

Each scenario's exported run function goes through `cachedSmoke()` (`verdict-cache.mjs`); the vitest emulator blocks
and the CLI matrices share it, and the tests keep their assertions on the returned report. Wrapped:
`diamond-all-smoke` `runAllSmoke`, `gym-matrix` `runGymMatrix`, `chaosDvd-smoke`, `chaosDesperation-smoke`,
`deathPhase2-smoke`, `deathPhase2-gfx`, `doubleBaloreTogether-smoke`, `doubleHeadhunter-smoke`, `headhunterForms-smoke` (`runFormsSmoke`), `headhunterForms-gfx` (`runFormsGfx`), `juliusTwin-smoke`,
`juliusTwin-gfx`, `jbx-smoke` (`runJbxSmoke`), `swarms-smoke`, `weaponPerKill-smoke`, `enemySpeed-smoke` (`runTiers`, `runBosses`, `runGraham`,
`runNames`, `runDepth`), `kaizoGraham-smoke` (`runGraham`, `runFinal`, `runSdk`), every `ruleset-smoke` part but `boot`, and the
CLI-only `roomEffects-smoke` (`runRoomEffectsSmoke`, `runPerEntry`), `deathSickles-smoke`, `roomEffectsLabel-smoke` and
the retired `doubleBalore-smoke`. The boot scenarios are not wrapped (`boot-to-title`, `new-game`, `control-check`,
`hello-hook`, `watchdog-selftest`, `gym-chord`, the ruleset `boot` part): they always run. Nor is
`enemySpeed-shared-smoke`: its CLI builds a montage from the screenshot paths in the reports without checking that the
files exist, and a reused verdict brings no screenshots.

* **Key, level 1** (known before the run): the script and export; the sha256 of the script's whole import closure
  (every relative import, followed recursively: `run.mjs`, `aos-flow.mjs`, the libraries, the cache itself - a
  whitespace edit anywhere in it misses); the runner's sha256 and the mGBA version; the effective render and sampling
  modes; `AOS_EMU_TIER` / `AOS_TEST_TIER` (unset = full); the Node major version; the clean ROM's sha1; the arguments
  in canonical form (a file argument as its folder, name and content sha1; folders as anchors - which of them coincide
  or nest, and the names below them, are part of the key; plain values as they are; a function or class instance in
  the arguments makes the call uncacheable, as `runAllSmoke`'s sample callback does for its inner `runGymMatrix`);
  `VERDICT_SCHEMA`.
* **Key, level 2** (observed): while a live run goes, the cache records what it read - every runner's ROM, BIOS,
  executable and flags, every file it read with `fs.readFileSync` / `fs.promises.readFile` inside the project or the
  call's folders (the sidecar JSONs, the module templates under `src/engines/diamond/templates`, ...), every
  `existsSync` answer and folder listing there. Files the run itself created or changed are outputs and not recorded;
  existence checks of code files are module loading (the code is in the closure). A stored verdict is served only when
  every recorded input still has the same content; up to 4 variants per level-1 key are kept.
* **Value:** the report with the call's folders replaced by placeholders (re-mapped to the new call's folders on a
  hit), `v8.serialize`d, with its sha1 (a corrupt or partial entry is a miss and is deleted, never a pass). It is stored
  only when a round trip gives back exactly the live report (`util.isDeepStrictEqual`). Screenshots and montages are
  not stored: a reused verdict brings no new PNGs. The served report carries a hidden marker
  (`Symbol.for('aos.emuCache.verdict')`, not enumerable: invisible to `toEqual` and JSON).
* **Only passes.** A report is stored when the scenario passed by its own flags (`defaultPass`: `pass` / `ok` true,
  every `checks` value true, no `error`, emulator result `ok`, every target / run passing; a report that says none of
  this is not stored) and, inside a vitest test, only once that test has passed (until then the entry is
  `*.pending.json` and never served; the running test is taken from vitest's process-global worker state, because an
  import of vitest from the harness can be a second copy of its runner when the project is reached under two paths, as
  `%APPDATA%` and its real `%LOCALAPPDATA%\Packages\...` form are on this machine). A failing or throwing run is never stored, so failures always run live. When a
  test fails although it was served a reused verdict, the entry is deleted and the scenario is run again right away,
  fully live (no reused verdict, no stored boot) on copies of its inputs; a different report then fails the test as a
  cache mismatch (`AOS_EMU_CACHE_FAIL_RERUN=0`: only delete).
* **Determinism gate.** Per scenario, closure and settings, verdicts are served only after two live runs of one key gave
  the same report (normalized: placeholders for the folders; the timing keys `ms`, `seconds`, `fps`, ... and the
  runner's render counters `framesRendered` / `framesSkipped` left out - a boot loaded from a kept state was not drawn
  in that runner). It opens by itself (the first run stores, the next run of that key runs live once more and
  compares) or at once with `AOS_EMU_CACHE=gate` (each call runs twice). Two different live reports close the gate for
  that closure: the scenario then always runs live (`node tools/emu/cache/verdict-cache.mjs gates` lists them; the
  reports are kept in `emu-verdicts/mismatch/`).
* **Verification** (PLAN G5): in use mode about 5 % of the hits (`AOS_EMU_CACHE_VERIFY_RATE`) run live instead and are
  compared; `verify` mode does it for every hit. A difference keeps both reports in `emu-verdicts/mismatch/`, closes the
  gate and fails the run (`EmuCacheMismatchError`).
* **Nested scenarios** (a ruleset part calling `runAllSmoke`): inside a scenario that runs live, an inner scenario runs
  live too (it may store), so the outer report - montages, the files it checks - is exactly what it is without the
  cache.
* **Limits.** Inputs read outside the project and outside the call's own folders are not tracked (no scenario does
  this today); nor are reads through file descriptors, child processes or the network. The determinism gate and the
  spot checks are the guard against an input the key misses; `check:reference` runs everything live.

### 13.2 Post-boot states across runs (rank 15)

`newGameToControl(emu, { reuse: true })` (section 12.4) first looks in the process's own kept boots, then in
`emu-state/` (`boot-states.mjs`): the savestate and the runnerstate of an earlier process's real boot of the same key,
loaded the same way, so the boot's frame number, watchdog and SWI counts, events, logs and picture are part of the
totals as after a real boot (the runnerstate is the boot's sidecar of counts). Key: the in-process reuse key (ROM sha1,
runner sha256, `FLOW_VERSION` = sha256 of `aos-flow.mjs`, BIOS, hang frames, AoS probes, log level, flow options) plus
the sha256 of `run.mjs`, the render and sampling modes and `BOOT_STATE_SCHEMA`. The sidecar JSON holds the boot's
result (title, in-game and control frames, status) and the sha1 of both files; it is written last, and a hit re-hashes
both files (a changed or missing file is a miss and the entry is deleted). About 5 % of the hits (`verify` mode: all)
boot for real instead and must give the stored savestate core (the first 0x61000 bytes; the extdata after them holds a
creation time), runnerstate and result, or the run fails with both kept in `emu-state/mismatch/`. The boot scenarios
never pass `reuse`, so they always boot for real.

### 13.3 Repro bundles

While a wrapped scenario runs live, each of its runners keeps a ring of checkpoints: every `AOS_EMU_REPRO_INTERVAL`
emulated frames (300) a savestate plus runnerstate, the last 3 kept, and one more savestate at the frame a watchdog
failure was recorded. They are side commands (`AosEmu.sideCmd`): not in the transcript or the statistics, and they
change nothing in the machine (13.5). When the scenario passes they are deleted; when it fails - its own flags, an
exception, or under vitest the test - `repro.mjs` writes `emu-repro/<time>-<scenario>-<id>/`: `bundle.json` (the
scenario, its arguments, the switches, the failure, per runner the ROM, frames, last failure and checkpoints), the
input files below their folders (the ROM and its sidecar included), the checkpoints, each runner's transcript and, per
checkpoint, the commands that followed it. The newest `AOS_EMU_REPRO_KEEP` (10) bundles are kept.

```
node tools/emu/cache/repro.mjs --list
node tools/emu/cache/repro.mjs <bundle> --info
node tools/emu/cache/repro.mjs <bundle> --rerun [--out D]                       # the exact scenario again, live
node tools/emu/cache/repro.mjs <bundle> --load r1ck12 --replay [--frames N] [--shot F.png]
```

`--load` starts a runner on the bundle's ROM at that checkpoint (runnerstate included, so frame numbers match);
`--replay` sends the recorded commands after it and stops at the first watchdog failure, which the deterministic
emulator reproduces. `AOS_EMU_REPRO=0` turns checkpoints and bundles off.

### 13.4 The ROM index

`emu-index/rom-index.jsonl` (`rom-index.mjs`) gets one line per distinct ROM a runner started on while the verdict
cache is on: its sha256 and sha1, size, name, sidecar (sha1, and the content up to 64 KB: the `*-roms.mjs` builders
write the build, seed, preset, Fuse / QoL / DiamondSoul settings and the written ranges there), the clean ROM's sha256, the
code state per area of `tools/check/impact.mjs` (a hash per area over `src`, `src-asm`, `vendor`, `vendor-stub`,
`tools/build-diamond.mjs` and `tools/re/diamond`) and the scenario that ran it; `indexRom()` lets a builder add its
settings. `node tools/emu/cache/rom-index.mjs --find <sha prefix | name part>` looks one up. The ROMs themselves are not
kept (a build takes about 1.5 s; a verifier rebuilds and compares the sha256); repro bundles keep the failed ones.

### 13.5 Proofs and measurements

* **Unit tests** (`tests/emu-cache.test.ts`, 26 tests, no ROM): the gate opens after two identical live runs and only
  then is a verdict served; a reused report is re-mapped to another folder; a nondeterministic scenario closes its gate
  and is never served; G3 - each input changed on its own misses: a file argument's bytes, a file the run read, an
  `existsSync` answer, a folder listing, an argument, a whitespace edit in a library of the import closure, the tier,
  the render mode; G4 - a corrupt or truncated entry is a miss and is deleted; failing and throwing runs are never
  stored; verify mode and spot checks catch a different report, keep both and close the gate; `AOS_REFERENCE=1`,
  `AOS_CACHE=off` and an unknown mode use no cache; a report a v8 round trip would change is not stored; the boot
  states' key, self-check and comparison; under vitest an entry stays pending until its test passed.
* **`node tools/emu/cache/emu-cache-check.mjs --dir <dir> --build-roms`** (one Node process per step, a private cache
  folder; re-run it when the runner, mGBA, Node or the cache changes). 2026-10-21, all four cases pass (three runs
  while the code settled; the times are from the run on the final code):

  | Case | Result |
  |---|---|
  | boot (gym fight, Manticore, 600 frames) | reference (every cache off) 5.5 s; state cache cold (real boot, stored) 5.4 s; warm (the boot loaded from disk in a new process) **1.3 s**; verify (real boot compared with the stored one) 5.5 s - report, 6 PNGs and every value read after the boot identical in all four |
  | checkpoints | a checkpoint every 60 frames (6.7 s), none (5.8 s), and no cache at all (5.7 s): identical report, PNGs and reads |
  | verdict (chaosDvd-smoke, 480 frames) | gate mode ran twice (12.1 s) and stored; the next process **0.08 s**, not run, report equal to the live one; verify mode ran live (8.3 s) and matched; `AOS_REFERENCE=1` (9.6 s) reused and stored nothing; the same ROM bytes in another folder: a hit (0.09 s); one byte changed (PLAN G8 canary 4): a miss, run live (8.5 s) |
  | bundle (all-mods smoke on the clean ROM: no gym, fails) | not stored; a bundle with the ROM and checkpoints at frames 3603, 3903 and 4239; loading the last one and replaying the 2 commands after it ends on frame 4359, where the original runner ended |

* **vitest** (`tests/diamond-chaosDvd.test.ts`, its emulator test, private cache folder): 15.6 s cold, 5.7 s on the
  second run (the boot from disk; the live run confirms the gate), 0.8 s on the third (the verdict reused).
* **The 13 emulator test files** (the `tests/diamond-*.test.ts` that drive the runner; 231 tests, 2 workers, a private
  cache folder, the same code and ROMs each time; 2026-10-21):

  | Run | Wall | Emulator tests (sum) | Verdicts | Boots |
  |---|---|---|---|---|
  | reference (`AOS_REFERENCE=1 AOS_CACHE=off AOS_EMU_RENDER=always`: no cache, every speed-up off) | 776 s | 485 s | - | real |
  | 1st, empty cache | 499 s | 371 s | 24 run, 21 stored | 18 real, stored |
  | 2nd | 370 s | 251 s | 19 run (their gates open), 4 reused | 15 from disk |
  | 3rd | **137 s** | **18 s** | 21 reused, 1 run | from disk |

  All four runs: 231 / 231 passed, the same test IDs and statuses as the reference (G1, `tools/check/compare-reports.mjs`);
  no mismatch, no nondeterministic scenario. Every entry of a test was pending until that test passed. Per file
  (emulator tests, seconds, reference / 1st / 2nd / 3rd): diamond-all 31.7 / 19.9 / 11.3 / 0.9, deathPhase2 69.1 /
  39.6 / 23.3 / 0.6, doubleBaloreTogether 48.4 / 42.8 / 22.8 / 0.4, juliusTwin 50.9 / 32.8 / 28.5 / 0.4, kaizoGraham
  73.2 / 63.8 / 55.5 / 1.1, weaponPerKill 83.7 / 65.5 / 35.3 / 3.6, grahamSpeed 41.3 / 32.6 / 23.8 / 3.4, gym 14.5 /
  12.6 / 7.3 / 5.3. What still runs in the 3rd run: `gym-chord` (a boot scenario) and `enemySpeed-smoke` `runTiers` in
  diamond-grahamSpeed (its short 400-frame report says `pass: false`, which that test accepts - so it is never stored),
  plus the files' ROM builds and other non-emulator tests, which are now most of the wall time. A run after one mod
  changed reuses the verdicts of every ROM that does not contain that mod (not measured as such: the mod's own
  scenarios and the all-mods ROM's run live, the others are reused).

### 13.6 Switches and clearing

| Switch | Values (default first) | What |
|---|---|---|
| `AOS_EMU_CACHE` | `AOS_CACHE`, else `use` / `off` / `refresh` / `verify` / `gate` | both caches; `refresh`: run live and store; `verify`: every hit re-run live and compared; `gate`: every call runs twice (opens the determinism gate) |
| `AOS_EMU_VERDICT_CACHE`, `AOS_EMU_STATE_CACHE` | as `AOS_EMU_CACHE` | one cache only (`gate` counts as `use` for the states) |
| `AOS_EMU_CACHE_VERIFY_RATE` | `0.05` (else `AOS_CACHE_VERIFY_RATE`) | share of hits re-run live (PLAN G5) |
| `AOS_EMU_CACHE_FAIL_RERUN` | on / `0` | re-run a reused verdict live when its test failed |
| `AOS_EMU_REPRO`, `AOS_EMU_REPRO_INTERVAL`, `AOS_EMU_REPRO_KEEP` | on, `300`, `10` | repro checkpoints and bundles |
| `AOS_REFERENCE=1`, `AOS_CACHE=off` | | everything in this section off |

`node tools/emu/cache/verdict-cache.mjs stats [--since <ISO time>]` adds up the hit / live / stored / verified /
mismatch counts of the processes that wrote since then (each process keeps its numbers in `emu-verdicts/stats/`);
`gates` lists the determinism gates, `list` the stored verdicts per scenario.

Clearing, while no emulator test runs: `npm run check:cache -- --clear emu-verdicts` (and `emu-state`, `emu-repro`,
`emu-repro-run`, `emu-index`), `npm run check:cache -- --clear` for the whole cache root, or delete those folders under
the cache root (`%LOCALAPPDATA%\aos-diamondsoul-cache` in Explorer, `~/.cache/aos-diamondsoul-cache` on Linux). Nothing of this is ever written into the project.

## 14. Tiers: quick and full (2026-10-21; docs/speedup/PLAN.md ranks 17 and 18, user decisions D3 and D5)

The emulator work comes in two tiers, chosen by `AOS_EMU_TIER` (`tools/emu/tier.mjs`; unset = full). The check
commands set it (docs/TESTING.md 3): `check:mod` runs the quick tier (`--full-tier`: full), `check:full` and
`check:reference` the full tier, `check:matrix -- --tier quick|full` (default full). `check:quick` runs no emulator.

**The full tier is today's work, unchanged.** Every all-mods fight runs its whole budget (1800 frames in the matrix:
the soak that finds rare slot exhaustion, lag and garbling; the vitest file's own 600 / 1800), the ruleset runs all
three seeds (31337, 424242, 2026), every walk-in to a boss is played. Its parameters are frozen in
`tests/inventory/full-tier.json` (`params.emu`), and `tests/tier-inventory.test.ts` fails if they shrink.

### 14.1 What the quick tier changes

For the inner loop only; it never decides whether work is done (every round ends with the full tier).

| Where | Quick tier |
|---|---|
| `diamond-all-smoke.mjs` (all-mods matrix, ruleset `gym` part, `tests/diamond-all.test.ts`) | each fight at most 600 frames, and it stops early once every installed hook was called in one frame and the last 4 samples (one every 150 frames) were clean: usually after 450 frames. The probes run where the fight stops. Balore and Headhunter keep their whole budget (Balore's hands make their first wind-up choice only after his intro and some 400 frames; the Double Headhunter copy is not up yet after 450 frames: the first quick matrix failed that probe on all 8 ROMs before Headhunter was added). The report says so per target (`ds.quick: { budget, ran, earlyStop }`) and `emuTier: 'quick'` |
| `ruleset-smoke.mjs`, `ruleset-roms.mjs` | default seeds: 31337 only |
| `gym-matrix.mjs` (every gym walk-in of the all-mods smoke and `tests/diamond-gym.test.ts`) | the fight-start state cache (14.2) |
| `check-matrix.mjs` | `--tier quick` sets `AOS_EMU_TIER=quick` for its scripts |

The verdict cache (13.1) keys on the tier, so quick and full verdicts never mix.

### 14.2 The fight-start state cache (rank 18, quick tier only)

`tools/emu/cache/fight-states.mjs`. A gym walk-in (god mode, the gym mailbox, the teleport, waiting for control, the
arrival screenshot, the door, the boss intro until the fight runs, the fight-start screenshot) is a pure function of
the machine and runner state it starts from and of its inputs. The cache keeps the state at "fight started":

* **Files**, under `<cache root>/emu-fight/` (outside the project): the savestate and the runnerstate at the fight
  start, the two screenshots, and a sidecar (written last) with the fields the walk-in set (`god`, `mailbox`,
  `arrived`, `arrivedOk`, `enteredBossRoom`, `fight`), the status, the sha1 of every file and the key's parts.
* **Key** (PLAN G3): the sha256 of the walk-in's code (`gym-matrix.mjs`, `aos-flow.mjs`, `run.mjs`, the cache
  itself); the ROM's sha1, the runner's sha256, the BIOS and runner options, the render and sampling modes; the core
  part of a savestate and the runnerstate taken right before the walk-in through side commands (exactly the machine
  and the runner bookkeeping it starts from, whatever ran before in that runner); and the walk-in's inputs (target,
  loadout tier, god mode, the target's room, door and method from the gym sidecar). Any change of the ROM, the walk-in
  code or the starting state is a miss: the walk-in is played live and stored.
* **A hit** loads the savestate and the runnerstate (same frame number, watchdog and SWI counts, slot maxima, events,
  logs, picture) and copies the two screenshots back. The runner is then exactly where the live walk-in would have left
  it, so the rest of the run and its report are the same (14.4): the verdict cache's determinism gate and spot checks
  compare such runs with live ones like any other.
* **Self-checking** (G4): a hit re-hashes every file; a missing or changed one is a miss and the entry is deleted.
  **Spot verification** (G5): about 5 % of hits (`AOS_EMU_CACHE_VERIFY_RATE`; every hit in `verify` mode) play the
  walk-in live and compare savestate core, runnerstate, fields and screenshots with the stored ones; a difference
  keeps both in `emu-fight/mismatch/` and fails the run. Only walk-ins that reached the fight are stored.
* **Switch**: `AOS_EMU_FIGHT_STATES` = `use` (default) / `off` / `refresh` / `verify`, else `AOS_EMU_CACHE`, else
  `AOS_CACHE`; off outside the quick tier, with `AOS_REFERENCE=1` and with `AOS_CACHE=off`.

What it saves: the walk-in of every target on a rerun of an unchanged ROM (about 470 frames, Legion about 1000, plus
the mailbox waits). A changed mod gives new ROM bytes and so a live walk-in; the cache pays off on reruns while a
failure is being chased (failures are never served from the verdict cache) or after a change to the code that runs
after the fight start. The per-mod smokes that walk in through `juliusTwin-lib.mjs` (`gymTo`, `enterBossRoom`,
`waitUntil`) do not use it yet; `openFightStates(emu, { code })` with `begin` / `load` / `finish` is the whole API.

### 14.3 Selecting matrices

`tools/check/impact.mjs selectMatrices` maps a change to the matrices it can affect (docs/TESTING.md 6): our code
builds every DiamondSoul ROM, so a change to the engine, the settings, the relink adapter, a config or the originals
selects every matrix; a mod's change `check:matrix -- --mods <mod>`; an emulator harness file (`run.mjs`,
`aos-flow.mjs`, a `*-lib.mjs`, `tier.mjs`, `tools/emu/cache`) every matrix; a script the matrices whose scripts import
it. `check:quick` prints the resulting command ("emulator matrices these changes can affect") and keeps it in its
result JSON (`matricesDue`); `node tools/check/check.mjs select` prints it too.

### 14.4 Proofs

`node tools/emu/cache/fight-states-check.mjs --dir <scratch> --build-roms --cases fight,tiers,old [--old <dir>]`
(each step its own process, a private cache folder, the verdict cache off; the all-vanilla all-mods ROM, targets
Legion, Balore, Death and Graham in the first run; Legion, Headhunter, Balore, Death and Graham on the final code):

| Case | Result (2026-10-21, runner 1.1.0, lazy rendering, batched sampling) |
|---|---|
| `fight` | PASS. Reference (quick tier, cache off) 20.0 s; cold (4 walk-ins live and stored) 20.8 s; warm (4 fight starts loaded) 18.0 s, 2938 instead of 3118 commands; verify (4 walk-ins live and compared, 0 mismatches) 25.1 s. Cold, warm and verify: the same normalized report and the same 21 screenshots as the reference, and the same final frame number (11334): a run that loads its fight starts is the run that walks in. Final code, 5 targets: 17.6 / 17.9 / 16.4 / 17.7 s, 3013 instead of 3223 commands, 5 stored / 5 loaded / 5 verified, the same report, 26 screenshots and final frame (13253) in all four |
| `tiers` | PASS. Full tier 31.1 s, 14815 frames; quick tier 15.8 s, 11334 frames. Legion, Death and Graham stopped after 450 of 600 frames (every hook seen, 4 clean samples), Balore ran his 1800; both tiers pass every check and probe. Final code, 5 targets: full 21.7 s / 16734 frames, quick 17.7 s / 13253 frames, Headhunter and Balore ran their 1800 |
| `old` | PASS, with `--old` = the scripts before the tiers (`gym-matrix.mjs`, `diamond-all-smoke.mjs` as of 01:53): the full tier of today's scripts gives the same report, the same 21 screenshots, the same values read (run.mjs read log, every read in order) and the same command stream (3260 commands, paths normalized) as the old ones. The full tier is unchanged |

With lazy rendering a walk-in is cheap (about 0.5 s per target here), so the fight-start cache saves little per run;
it matters for the targets with long intros (Legion) and for reruns of a failing scenario, which the verdict cache
never serves. A stored fight start fits only a run that is the same up to that walk-in (its key holds the runner
bookkeeping, the frame number included): when one fight of a ROM changes length, every later target of that ROM walks
in live once and is stored again.

The whole all-mods matrix (`npm run check:matrix -- --matrices all`, 8 ROMs x 12 targets, 1 job, one emulator slot,
verdict cache off so that every scenario ran; 2026-10-21, machine otherwise idle):

| Run | Wall | Result |
|---|---|---|
| `--tier full` | 5.4 min (323 s for the matrix) | 96 / 96 |
| `--tier quick`, first run (Headhunter still stopped early, fight starts all stored) | 3.6 min (217 s) | 88 / 96: the 8 Headhunter probes failed (the copy not up yet at 450 frames): Headhunter now keeps his budget |
| `--tier quick`, then (39 fight starts loaded, 56 walked in live again after Headhunter's longer fight, 1 spot-checked live and equal) | 2.9 min (168 s) | 96 / 96 |

The vitest file `diamond-all.test.ts` inside `check:mod -- deathPhase2` (its emulator test: four fights of 600 frames
and Balore's 1800): 15.5 s in the full tier, 9.9 s in the quick tier with warm boot and fight-start states. The
determinism gate of `diamond-all-smoke.mjs#runAllSmoke` (quick tier) opened on the second quick run, whose walk-ins were
loaded from fight starts: its report was the first run's, which walked in.
