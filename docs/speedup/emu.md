# Emulator harness speed-ups (`tools/emu`): profile and proposals

Status: analysis only (2026-10-20). Nothing in `src/`, `tests/`, `tools/emu/`, `tools/re/`, `vite.config.ts` or
`package.json` was changed. The throwaway benchmark scripts are in `tools/speedup/`. The experimental runner was
built only into the scratchpad (`speedup-emu/exp.exe`).

## 0. Summary

Two costs dominate. First, raw emulation runs at about 1.3-1.6 ms per frame here (about 650-800 fps). Second, scripts
that read RAM every frame over the JSON pipe often pay 2-10 times the cost of the frame itself. Process start and
ROM loading (about 0.12 s), savestates (2-4 ms) and screenshots (7 ms) are cheap.

| # | Proposal | Measured / expected effect | Effort | Fidelity risk |
|---|---|---|---|---|
| 1 | `readbytes`: hex through a lookup table instead of one `snprintf` per byte | reads are 4-6x faster (27 KB: 4.5 -> 0.76 ms); per-frame-heavy tests 1.5-2.8x faster | S | none |
| 2 | Lazy rendering: mGBA's GBA frameskip, render only the frames that are captured | raw frame time -25 to -33 % (boot 573 -> 856 fps); RAM, VRAM, OAM, IO and PNG are **bit-identical** (checked) | S-M | low |
| 3 | Post-boot savestate cache keyed by ROM SHA-1 + runner hash + flow version | about 6-7 s saved per boot. About 25 boots per vitest run, 9 per ruleset seed, 2 in `diamond-all.test.ts` | M | low |
| 4 | Batched per-frame sampling: one round trip per frame (`step` / `readmulti`), or an in-runner binary trace | the comboStep pattern goes from 3.2 to about 1.6 ms per frame (1.2 ms with #2); Death graphics measure goes from about 13 to 2.5-4.5 ms | M-L | none |
| 5 | Tiered frame budgets (quick / full) with event-driven stopping | the all-mods matrix spends 69 % of its frames in fixed 1800-frame fights | S-M | medium (soak coverage); keep the full tier for releases |
| 6 | 2 runners in parallel (matrix `--jobs 2`; emulator vitest pass `--maxWorkers=2`) | about 1.7-1.9x throughput on an idle 2-core machine; runner 23 MB, driver 36 MB | S-M | none |
| 7 | Fight-start state cache (ROM + target + tier + god) | about 470 walk-in frames per target on reruns | M | low-medium |
| 8 | Quicker boot input (A every 2-4 frames, condition-driven file select) | perhaps 10-20 % of a cold boot; measure first | S | low |

Combined estimates (model from the measured unit costs, about +-30 %):

* **All-mods matrix** (`diamond-all-smoke.mjs`, 8 ROMs, about 7.6 min): about 4.5 min with #1-#4. About 2.5 min with
  2 jobs. About 1.5 min for a quick tier with 600-frame fights.
* **Ruleset smoke** (271 s per seed, 13.5 min for 3 seeds): about 140-150 s per seed with #1-#4. The same ROM
  `rs-<seed>-gym.gba` is booted 6 times per seed today.
* **vitest emulator tests** (665 s in emulator tests in the last full run): about 300 s with a warm state cache, or
  about 380 s cold. The full suite's wall time drops by about 3-5 min of 20.6, because the other worker is busy with
  non-emulator files.

Cross-ROM state reuse is **not** safe in general (section 4). The safe form is one boot per ROM, with every scenario
branching from it (#3). Most scripts already do this within one process.

## 1. Setup and caveats

* Machine: Intel i5-7200U, **2 cores / 4 threads**, 8 GB RAM, Windows 10. mGBA 0.10.5, static `/MT`, MSVC Release
  (`.tools/mgba/0.10.5/bin/aos-runner.exe`), HLE BIOS, clean USA ROM via `AOS_ROM`.
* **A concurrent workflow was running** (DiamondSoul play-test round 2). CPU load was 37-93 % before each run.
  Absolute numbers are therefore lower than the 550-1500 fps in docs/EMULATOR-TESTS.md section 9. For renderer
  on / off I alternated the modes and report best-of-4 and medians. Ratios are more reliable than absolute values.
* Budget: one runner at a time, about 55 s of emulator time in total (three runs plus one 2 s memory probe). No
  vitest run.
* Scripts (read-only use of `tools/emu/run.mjs` and `aos-flow.mjs`):
  * `tools/speedup/emu-bench.mjs`: unit costs on the installed runner.
  * `tools/speedup/make-exp-runner.mjs`: writes an experimental copy of `aos-runner.c` with `config render 0|1`
    (sets `gba->video.frameskip` / `frameskipCounter`) and `readhex` (lookup-table hex). It was compiled with `cl` from
    the kept SDK into the scratchpad (`speedup-emu/build.cmd`; link needs `shell32.lib ole32.lib` beyond
    ws2_32 / shlwapi). The runner must be started through the 8.3 short path, because CreateProcess fails on the
    260+ character scratch path.
  * `tools/speedup/emu-bench-render.mjs` and `emu-bench-render2.mjs`: renderer on / off speed and the fidelity check.
* Raw results: `<scratchpad>/speedup-emu/emu-bench.json`, `emu-bench-render.json`, `emu-bench-render2.json`.

## 2. Unit costs (measured)

| What | Cost | Note |
|---|---|---|
| Process start + 8 MB ROM read + CRC32 + core init, until the `ready` line | 114-132 ms | `quit` 5-10 ms. Starting a process is **not** a cost worth optimizing |
| Raw frames, one `run N` command, render on: boot (licence / logos / intro) | 643 fps (1.55 ms) | under load; 414 fps in a busier minute |
| Raw, in game, Soma idle in 0:0 | 650-795 fps (1.26-1.54 ms) | best-of-4 795 |
| Raw, in game, walking (scrolling) | 441-680 fps | best-of-4 680 |
| Same with the renderer **off** (frameskip) | idle best 1063 fps, walking best 981, boot 981, new-game flow 856 (vs 573) | **-25 to -33 % time per frame** |
| `config aos 0` (no slot count / frame-counter probe) | within noise | `countSlots` is 181 EWRAM reads; canary / watch checks are also negligible |
| `run 1` from Node (round trip + status JSON) | 1.72 ms vs 1.54 raw | about 0.18 ms of overhead per command |
| `read` (tiny reply) | 0.135 ms | the pipe round trip itself |
| `keys` | 0.185 ms | |
| `status` | 0.28 ms | builds about 60 reads into a 1.2 KB JSON |
| `readbytes` 16 B / 768 B / 6,072 B (46 room slots) / 27,456 B (all 208 entities) / 64 KB | 0.19 / 0.41 / 1.2-1.65 / 4.5-4.8 / 10.4 ms | 0.16-0.27 us per byte: one `bprintf("%02x")` per byte in C, then JSON.parse and `Buffer.from(hex)` in Node |
| same through `readhex` (lookup table, experimental runner) | 6,072 B: 0.30 ms; 27,456 B: 0.76 ms | **4-6x** |
| comboStep pattern (`keys` + `run 1` + 768 B + 6,072 B per frame, `ruleset-smoke.mjs combo`) | 3.24 ms per frame | 2.1x the raw frame |
| `screenshot` (stored-deflate PNG, 115 KB) | 6.8 ms | about 60 per all-mods ROM: about 0.4 s, under 1 % |
| `savestate` (430 KB raw) / `loadstate` | 2 ms / 3.7 ms | branching from a state is practically free |
| Waiting 300 frames: `until` (in the runner) vs a Node loop of `run 1` + `read` | 427 vs 640 ms | |
| `newGameToControl` (boot, title, file select, name entry, opening event until 60 idle frames) | **7.2 s**, 4112 frames, 367 round trips, 338 KB stdout | renderer off: 4.8 s, the **same control frame 4112** (deterministic) |
| Memory | runner 23 MB working set; Node driver 36 MB RSS | RAM does not limit parallel runs; CPU cores do |

## 3. Where the wall time goes

### 3.1 All-mods matrix (`diamond-all-smoke.mjs`, from `rt-tests/logs/all-smoke.log`)

Per ROM: 30,968-31,373 frames in 54-64 s, so about 1.8 ms per frame on average. Model:

| Phase | Frames | Share of time (approx.) |
|---|---|---|
| Boot to control (`newGameToControl`) | 4,112 | about 7 s (12 %) |
| 12 fights x 1,800 frames in 150-frame chunks, sample every 150 frames | 21,600 | about 33 s (58 %); samples about 0.5 s |
| Teleport, `waitForControl`, `walkInto` (10-frame steps, each with status), `waitForFight` (Legion: about 1000 forced frames) | about 3,500 | about 6 s (10 %) |
| Probes after the fights: Graham 900 frames with 3 round trips + 6 KB read per frame, Death 480 per-frame + `chaseAndHit`, Julius, Chaos, fakeKill | about 2,000 | about 6 s (10 %) |
| Statuses, reads, about 60 screenshots, the montage | - | about 5 s |

8 ROMs: about 7.6 min. ROM building is about 1.1 s per ROM (the JSON timestamps in `rt-tests/all/`), so it does not
matter here.

### 3.2 Ruleset smoke (`ruleset-smoke.mjs all`, `pt1-fix/final-rs-smoke.log`)

Per seed: boot 7 s, gym 68 s, combo 62 s, julius 30 s, weapon 12 s, chaos 21 s, kaizo 71 s, so **271 s**.

* `gym`, `combo`, `julius`, `weapon` and `chaos` (`dvd` and `snake`) each start a runner on the **same**
  `rs-<seed>-gym.gba` and boot it again. That is 6 boots where 1 would do: about 35 s per seed, about 105 s for 3
  seeds. `kaizo` boots 2 more ROMs.
* `combo` steps every frame with the comboStep pattern (3.24 ms per frame for about 2,400 + kill + up to 2,400
  frames per boss). It is IPC-bound: half of its time is pipe and hex.

### 3.3 vitest emulator tests (`rt-tests/logs/full.json`, 1050 tests, 1238 s wall with 2 workers)

* File time adds up to 2,347 s; the emulator tests account for 665 s. Slowest emulator tests:
  * deathPhase2 graphics 99 s, doubleBaloreTogether 74 s, weaponPerKill 70 s, juliusTwin graphics 68 s;
  * kaizoGraham final 63 s, grahamSpeed 54 s, diamond-all 36 s, relinkAdapter-sdk 31 s.
* About 25 boots per run (21 scenario calls; some take 2-3 ROMs): about **175 s** of boot. The same ROM is booted
  twice in `diamond-all.test.ts` (two `runAllSmoke` calls: 14 of its 36 s), in `grahamSpeed` (`es-allminus` twice)
  and in `gym` (matrix + chord).
* **Per-frame-heavy example, deathPhase2 graphics**: `measure()` reads per frame:
  * the gfx records, the frame counter, `unitsPerPage` x 4 VRAM rows of 512 B and the OAM;
  * the sprite records (3,840 B), **all 208 entities (27,456 B)**, the room slots (census) and a status;
  * the bot also reads the room slots every 2 frames.
  That is about 13-15 ms per frame against 1.5 ms of emulation. About 6,900 measured frames (fight 1800 + copy 900,
  off and on, + copyFalls 1500) x about 13 ms = about 90 s, which **matches the 99 s test**. The test is about 85 %
  pipe and hex.

### 3.4 What is not a problem

* Process start (0.12 s).
* Savestates (2-4 ms).
* Screenshots (7 ms; the gfx tests already pass `noShots`).
* The per-frame watchdog (slot count, canaries, watches).
* The `until` waits.
* ROM building for the emulator matrices.
* Audio: with no audio stream, mGBA's blip buffer fills and stops taking samples. The FIFO / DMA timing that matters
  for fidelity still runs.

## 4. Can a savestate be reused across ROMs?

**Not in general.** An mGBA state holds RAM, VRAM, OAM, IO and CPU registers, not the ROM. Loading ROM A's state into
a runner that loaded ROM B gives a hybrid machine. At the control point, that state contains several things that
came from the ROM:

* the IWRAM code and data AoS copies from the ROM at boot;
* graphics, palettes and tiles decompressed from the ROM (LZ77 SWIs) into VRAM and EWRAM;
* room and entity pointers into the ROM;
* Fuse / QoL changes to the starting state (weapon 50, stats, flags);
* DiamondSoul RAM. From the first frame of game state 4 (about frame 1880, during the opening event) the DS core
  runs every in-game frame and builds its RAM (magic, hook mask, epoch, module state) from the ROM's option blocks.

ROMs that differ "only in template bytes" therefore usually differ in the state as well.

The state is valid for ROM B only if the boot up to the snapshot never reads, or copies, a byte where A and B
differ. A safe, checkable variant for families of test ROMs (A/B pairs such as `kg-final` / `kg-nospeed`, the
multiplexer off / on scratch builds, the `p<N>` / `s<N>` modifiers):

1. Require that A and B differ **only inside the DS block** (diff the two buffers).
2. Snapshot **before any DS code runs**: at the name entry (game state 2, about frame 1800), not at control. Key it
   by the SHA-1 of the ROM with the DS block masked out.
3. Validate once per DS layout version. Boot the base ROM with the whole DS block filled with 0x00, and again with
   0xFF, to the checkpoint. Both states must be bit-identical to the normal boot's. If they are, the boot up to the
   checkpoint does not depend on DS bytes; this also covers trampolines in vanilla code paths.
4. From the checkpoint, play the remaining 2,300 frames with ROM B.

This saves only about 45 % of a **cold** boot for such pairs. With the per-ROM cache (#3) the reruns cost nothing
anyway, so this is low priority. The safe default is one boot per ROM (cached), with scenarios branched from it. RAM
pokes that jump straight into game state 4 skip the game's new-game initialisation (inventory, flags, RNG, entities).
**Not recommended**.

## 5. Proposals in detail

### 5.1 Fast hex for `readbytes` (#1)

* **How.** In `aos-runner.c`, replace the per-byte `bprintf(&r->b, "%02x", rd8(a + i))` loop with a 16-entry lookup
  table written into the grown buffer. The experimental `readhex` (`make-exp-runner.mjs`) is the exact code. Read
  EWRAM / IWRAM / VRAM / OAM through `mCoreGetMemoryBlock` pointers where the range allows, and keep the bus for
  others.
* No protocol or script change. `run.mjs` and every script benefit at once.
* **Effect.** 27 KB: 4.5 -> 0.76 ms; 6 KB: 1.2 -> 0.30 ms. Expected per-frame costs:
  * comboStep: 3.24 -> about 1.9 ms per frame;
  * deathPhase2 graphics `measure`: about 13 -> about 4.5 ms per frame (that test: 99 -> about 40 s);
  * juliusTwin graphics, doubleBaloreTogether (room every 2 frames, OAM every 4) and the Graham / Death probes improve
    similarly.
* **Fidelity.** None: the same bytes are read at the same frames.

### 5.2 Lazy rendering (#2)

* **How.** mGBA 0.10.5's `struct GBAVideo` has `frameskip` / `frameskipCounter`. With `frameskipCounter > 0` the
  software renderer's `drawScanline` and `finishFrame` are skipped. Emulation does not change: memory, IO, DMA, IRQ
  and VCOUNT are unaffected, and VRAM / OAM / palette writes still update the renderer's caches. Add
  `config render always|lazy|off` (default `always` until validated, then `lazy`).
* In `lazy` mode, a frame is rendered when it is:
  * the last frame of a `run N` / `press`;
  * a `shotat` frame;
  * any frame of an `until` / `mailbox WAIT` (open-ended: the matching frame is known only afterwards);
  * every frame while `fail-shot` is set.
* Frame-running replies carry `rendered: true|false`. `run.mjs`'s `screenshot()` refuses a stale frame unless it is
  asked to take it anyway.
* Per-frame loops that take no screenshots (`measure`, comboStep, the bots) switch to `off` around the loop.
* **Measured.**
  * Boot 414 -> 981 fps (busy minute); new-game flow 573 -> 856 fps (7.2 -> 4.8 s).
  * In game, best-of-4: idle 795 -> 1063, walking 680 -> 981.
  * About **-25 to -33 % per frame**, more in scrolling and sprite-heavy scenes. Boss fights are sprite-heavy, so
    expect the upper end there (not measured: no gym ROM without a build).
* **Fidelity check (done).** Same state, same 600-frame input (RIGHT 200, A+LEFT 30, LEFT 370), renderer on vs off:
  * EWRAM, IWRAM, IO, palette, VRAM and OAM SHA-1s identical, frame counter 4489 in both;
  * after one frame with the renderer back on, the **screenshot PNG is byte-identical**.
  * Remaining risk: a test that screenshots after a frame that was not rendered. The `rendered` flag and
    `screenshot()` guard handle it.

### 5.3 Post-boot savestate cache (#3)

* **How.** `newGameToControl(emu, { cache: true })` in `aos-flow.mjs` (or a wrapper used by the scripts):
  * Key:
    * SHA-1 of the ROM bytes;
    * SHA-256 of the runner exe (BUILD-INFO);
    * a `FLOW_VERSION` constant, or a hash of `aos-flow.mjs`;
    * `--bios`, if any.
  * Location: `$AOS_EMU_STATE_CACHE` or `<os tmp>/aos-emu-cache/`, never the repository.
  * On a hit: `loadstate`, then return the stored `{ titleFrame, inGameFrame, controlFrame, status }`.
  * On a miss: boot, `savestate`, write the JSON sidecar.
  * `AOS_EMU_STATE_CACHE=off` disables it for a release run.
* **Runner support (small).**
  * `config frame N`: restore the runner's frame number, so reports and `shotat` / `timeline` frames match an
    uncached run.
  * `config booted 1`: set `fcAdvances` past 60, so the RegisterRamReset and frame-counter-reset criteria are armed
    as after a real boot.
* **Keep these uncached.** They are the boot's own coverage:
  * `boot-to-title`, `new-game`, `control-check`, `--ds-canary` (canary armed at the title);
  * `hello-hook`, `watchdog-selftest`;
  * the ruleset `boot` part;
  * `gym-chord`'s auto-teleport new game.
* **Effect.**
  * In-run dedupe, even with a cold cache: ruleset saves 5 boots per seed (about 35 s); `diamond-all.test.ts`,
    `grahamSpeed` and `gym` save about 5 boots (about 35 s).
  * Warm (test ROMs are deterministic builds, so reruns of unchanged code hit): about 175 s per vitest run, about
    55 s per all-mods matrix, about 63 s per ruleset seed.
  * Any source or template change produces new ROM bytes, so it misses safely.
* **Fidelity.** Low.
  * Emulation is deterministic: control at frame 4112 in both runs here, and the identical-state check in 5.2.
  * A stale entry would need an input missing from the key, which is why the key carries the runner hash and the
    flow version.
  * Reports of cached runs lack the boot's watchdog and log counts. The uncached boot scenarios keep that coverage.

### 5.4 Batched per-frame sampling (#4)

* **Tier a (Node only, no C change).** `emu.batch(lines)` writes several commands at once and awaits as many replies.
  This removes about 0.13-0.18 ms per extra command. comboStep's 4 commands become 1 round trip.
* **Tier b (small C change).** One-round-trip step commands:
  * `readmulti A1 L1 A2 L2 ...` returns several regions in one reply;
  * `step KEYS N [A L ...]` sets the keys, runs N frames and returns the regions;
  * `run N nostatus` skips the 1.2 KB status block.
  These fit the bots (`chaseAndHit`, `fightKeys`), whose next input depends on the state just read.
* **Tier c (post-hoc checks).** An in-runner trace:
  * `trace add NAME ADDR LEN [every K]` and `trace file PATH`: after each sampled frame, append
    `{u32 frame, bytes...}` to a binary file;
  * Node decodes it with `fs.readFileSync` after one `run N`;
  * optional `trace count NAME ADDR SIZE OP VALUE`: in-C counters, e.g. Death's eligible frames
    (`BOSS_GATES & 0x80`).
  It fits the "every frame, then count / compare" probes:
  * the Death rate (480 frames x 3 round trips);
  * Graham phase 1 (900 x 3 + 6 KB);
  * the doubleBaloreTogether OAM / room samples;
  * the A/B traces of the graphics tests.
* **Effect.** comboStep 3.24 -> about 1.6 ms per frame (#1 + #4), about 1.2 ms with #2. deathPhase2 graphics: about
  2.5 ms per frame, so that test drops from about 99 s to about 25-30 s. The Graham probe: 3.2 s -> about 1 s.
* **Fidelity.** None, as long as samples are taken after the same frames as today (the trace hooks `afterFrame`,
  where the watchdog already runs).

### 5.5 Tiered frame budgets and event-driven stops (#5)

* All-mods fights run a fixed 1,800 frames (69 % of the matrix). The per-fight checks need:
  * the full hook mask seen at least once;
  * ticks of at least half the fight frames;
  * magic and canary intact at every sample.
* Quick tier (`AOS_EMU_TIER=quick`; the inner loop and vitest): 600 frames, stopping early once the mask has been
  seen and 4 samples are clean. Keep Balore at 1,800 (his wind-up starts after about 400 frames). The full tier keeps
  1,800 everywhere: that is the soak test that finds rare slot exhaustion, lag and garbling.
* Prefer `until` (or a multi-condition `untilany`) over Node polling loops: 1.5x on wait phases. The coarse
  `run(10)` / `run(30)` loops (approach, grant wait) are fine as they are.
* **Effect.** All-mods quick tier: fights about 23.5 -> about 9 s per ROM (with #2). vitest `diamond-all` already
  uses 600.
* **Fidelity.** Medium for the quick tier (shorter soak), so it is a tier, not a replacement.

### 5.6 Parallel runners (#6)

* Each runner is single-threaded. The Node driver mostly waits on the pipe. Memory is small (23 + 36 MB).
* On this **2-core / 4-thread** CPU, expect about 1.7-1.9x with 2 runners on an idle machine. 3-4 runners give
  perhaps 2.0-2.3x (hyperthreads), and less while vitest or another workflow runs.
* **How.**
  * A small pool in the matrix scripts (`--jobs N`, default 1): ROMs in `diamond-all-smoke.mjs`, seeds in
    `ruleset-smoke.mjs`, cells in `smoke.mjs`. Output paths are already per ROM; JSON lines interleave harmlessly.
  * The emulator pass of the vitest suite (the second pass in `r2-fix/suite.sh` runs `--maxWorkers=1`) can use
    `--maxWorkers=2` when nothing else is running.
* **Fidelity.** None: independent, deterministic processes.

### 5.7 Fight-start state cache (#7)

* Cache the state at "fight started" per (ROM SHA-1, target, tier, god, flow version). This skips teleport, door,
  walk-in and intro (about 470 frames per target, Legion about 1,000) on reruns.
* Keep at least one uncached pass in the full tier, because the walk-in itself is under test (door collision,
  teleport camera).

### 5.8 Boot input (#8)

* Of the 4,112 boot frames: 904 are to the title, 976 are title -> in game (A every 34 frames; file select and name
  entry with fixed 30-40-frame releases) and 2,232 are the opening event (A every 12 frames).
* A quicker cadence (A every 2-4 frames while not in control) and condition-driven menu steps might save 10-20 % of a
  cold boot. That part is unmeasured: how much of the opening event is scripted animation needs a measurement.
* This is only worth doing for the cold path once #3 exists.

### Not recommended

* Batching scenarios only to save process starts: 0.12 s each.
* Optimizing the PNG writer: under 1 %.
* Turning off audio emulation: little gain, and it is a timing risk.
* RAM-poke skip-intro: section 4.
* A different compiler (clang-cl / LTO for libmgba): speculative 0-25 %, and it changes the pinned build. Measure
  only if #1-#4 are not enough.

## 6. Suggested order

1. **#1** (fast hex): minutes of work, no API change, largest effect per line.
2. **#2** (render lazy / off): about 30 lines in C plus the `rendered` flag. Turn the fidelity check above into a
   `watchdog-selftest`-style case (state, input, on / off, compare the dumps and the PNG).
3. **#3** (state cache + `config frame` / `config booted`), then switch the scripts' `newGameToControl` calls (about
   25 call sites) to the cached form, except the boot scenarios.
4. **#4**: tier a (`emu.batch`) first, then port the hottest loops (deathPhase2 graphics, juliusTwin graphics,
   comboStep, chaseAndHit, the Graham / Death probes, doubleBaloreTogether sampling) to `readmulti` / `step` /
   `trace`.
5. **#5 / #6** as switches (`AOS_EMU_TIER`, `--jobs`), the full tier unchanged for releases.

Every change to `aos-runner.c` needs `node tools/emu/build.mjs --runner-only` (about 10 s) and an updated
BUILD-INFO. The pinned mGBA library is unchanged.
