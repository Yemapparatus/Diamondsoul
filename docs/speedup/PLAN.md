# Test and emulator speed-up plan

Status: plan only (2026-10-20). Nothing has been implemented. This plan merges the three analyses in this folder into
one ranked list:

* `suite.md` covers the vitest suite (proposals P1-P8).
* `emu.md` covers the emulator harness (proposals #1-#8).
* `process.md` covers how the agent workflows run the tests (proposals Q1-Q10).

Work starts after the DiamondSoul play-test round 2 workflow has finished. That workflow is editing `tests/` and
`tools/emu/scripts/` right now, so the line numbers below may move; function names are the anchors.

Every timing in the three notes was taken on a shared, loaded machine (2 cores / 4 threads, 8 GB). Figures marked
**(m)** were measured; everything else is an estimate built from them, about ±30 %.

## 0. Summary

**Today.**

* A complete suite run takes **37.4 min**, as two vitest passes one after the other (m).
* Round 7 spent about **123 min** in vitest across 5 agents. About 62 min of that was in the verify-and-fix tail.
* Out-of-memory crashes cost 15-25 min each time they happened (rounds 5 and 7).

**The plan has three classes of change.**

| Class | Ranks | What | Fidelity | Your decision? |
|---|---|---|---|---|
| **A. Same tests, less waste** | 1-12 | QoL oracle leak and CRC, one-pass suite with a per-runner lock, faster emulator I/O, lazy rendering, reuse inside one run, a V8 code cache, scheduling, snapshots | **none**: the same tests run on the same inputs. Each item has a one-time equivalence proof | no |
| **B. Reuse results across runs** | 13-15 | content-addressed caches of the original tools' outputs, of emulator verdicts for byte-identical ROMs, and of post-boot states | **low**: our code always runs live; only deterministic reference or emulation work on unchanged inputs is reused | **yes**: how often the live originals and the emulator must still run (D1, D2) |
| **C. Run less** | 16-18 | change-impact selection, quick tiers, shorter emulator soaks | **medium** for the inner loop on its own; the full tier stays exactly today's | **yes** (D3-D5) |

**Expected effect** (section 7 has the full table):

| | Today | After A | After A + B (warm caches) | With C in the inner loop |
|---|---|---|---|---|
| Full suite | 37.4 min (m) | 14-18 min | 7-10 min (one mod changed) | unchanged (full tier = today's tests) |
| Quick check after an edit | none defined (hand-picked runs, 2-10 min) | 1-5 min | 1-4 min | 1-3 min |
| One mod's emulator tests (heavy case) | 2.5 min | about 1 min | 15-50 s | 30-40 s (quick tier) |
| All-mods matrix | 7.6 min (m) | 4.5 min serial, 2.5 min with 2 jobs | about 2.2 min | about 1.5 min (quick tier) |
| Round 7 vitest time (verify-and-fix tail) | 123 min (62) | 50-55 min (about 30) | 30-35 min (about 17) | about 30 min (about 17) |

## 1. Decisions for you

Everything in class A can go ahead without a decision. These items trade some fidelity, or how often something is
re-checked live, for speed:

| # | Question | Options | Recommendation | Cost of the cautious option |
|---|---|---|---|---|
| **D1** | Once rank 13 caches the original tools' outputs (the Fuse page, the relinker, the combo oracle), how often must they still run live? | (a) the round-end `check:full` always runs in `verify` mode (live originals, compared with the cache); (b) every run re-checks a random 5 % of cache hits live, plus a full `verify` run every 3rd round and before every public build; (c) only when a key input changes | (a) for the first 3 rounds, then (b) | (a): the round-end run takes the class-A time (14-18 min) instead of 7-10 min |
| **D2** | The same question for emulator verdicts and stored boot states (ranks 14, 15) | same options | same as D1. In every option only passing reports are reused; a failing run is never served from the cache | same as D1 |
| **D3** | May the everyday inner loop use a sampled quick tier (rank 17), with fewer random cases and 600-frame fights? | yes; the full tier is then mandatory before every hand-off, and the exhaustive tier runs before public builds and at least weekly / no | yes | none |
| **D4** | May implementers skip `check:full` when their change is confined to DiamondSoul paths (rank 16)? Each round then ends with exactly one green `check:full` on the final state | yes / no | yes | about 15-20 min per avoided full run |
| **D5** | Fight-start savestates in the quick tier (rank 18)? The full tier always walks in | yes / no | only after D3, optional | none |
| **D6** | A local git repository with no remote, for diffs and per-agent worktrees, in place of the stamp files (rank 16) and snapshot directories (rank 12)? | yes / no | your preference; the plan works without it | none |

One more choice is a setting, not a fidelity question. On an otherwise idle machine, `check:full --idle` can use 3
vitest workers and 2 emulator slots. That leaves less room for other work on the machine at the same time.

## 2. The ranked plan

Ranked by saving per effort within each class, and class A first. "Saving" is per full suite run unless stated.

| Rank | Item | Merges | Saving | Effort | Fidelity risk | Decision |
|---|---|---|---|---|---|---|
| 1 | Fix the QoL oracle harness: memoize its input CRC32, release captured outputs | suite P1; root cause of process L3 | oracle call 128 → 30 ms (m); 531 → about 200 s of test time; +9 MiB per call → flat (m); ends the 4+ GB peaks and the crash reruns | 30-45 min | none | no |
| 2 | One-pass `check:full` with a per-runner emulator lock | suite P5, process Q4, emu #6 (vitest part) | 37.4 min → 19-22 min (3 lanes) or 23-27 min (2 lanes), with ranks 1 and 3: 10-18 min per run | 1-1.5 h | none | no |
| 3 | Lookup-table hex in the runner's `readbytes` | emu #1 | reads 4-6× faster (m); about 150 s of emulator time per suite; deathPhase2 graphics test 99 → about 40 s | about 1 h | none | no |
| 4 | Machine-wide slot lock, disk floor, at most 3 agents | process Q3, Q9 | removes the 2.1× contention slowdown (m) and the 15-25 min crash reruns | about 2 h | none | no |
| 5 | Reuse inside one run: memoize the Fuse stage in the DiamondSoul files; boot each ROM once per process | suite P3, emu #3 (in-run part), process Q6 (build memo) | about 250 s of repeated Fuse work + about 35 s of boots per suite; 35 s per ruleset seed | 4-6 h | none (memo), low (state reuse) | no |
| 6 | Lazy rendering in the runner | emu #2 | −25 to −33 % per emulated frame (m); about 120 s per suite; matrix −26 % | half a day | low (bit-identical state and PNG, m) | no |
| 7 | V8 code cache for the Fuse bundle in Node | suite P4 | 530 → 340 ms per instance (m); about 130 s per suite | 2-4 h | none for outputs | no |
| 8 | `check:matrix` with parallel jobs; one-line results and log hygiene | emu #6 (matrix part), process Q1 (matrix), Q10 | 1.7-1.9× matrix throughput with 2 runners on an idle machine | half a day | none | no |
| 9 | Small items: identity memo, duplicate pipeline seeds, one DOMParser, `--check` skip, e2e split | suite P8 | about 90 s | 1-2 h | none (coverage grows) | no |
| 10 | Batched per-frame sampling: `batch`, `readmulti` / `step`, in-runner trace | emu #4 | deathPhase2 graphics → 25-30 s; comboStep 3.24 → 1.6 ms per frame; ruleset combo 62 → 25-30 s per seed | 1-2 days | none | no |
| 11 | Per-module template hashes plus `contentSha256` | process Q7 | a `layout.json` edit invalidates 1-3 templates, not 16; ends cross-agent stale-template failures | 2-3 h | none | no |
| 12 | Run checks against a snapshot of the tree | process Q8 | no more failures from other agents' unfinished edits (at least 11 reports; 5-15 min per affected agent) | half a day | none | no |
| 13 | Content-addressed cache of the original tools' outputs | suite P2 | about 650 s of test time (about 5 min wall) when warm | about 1 day | low | **D1** |
| 14 | Emulator verdict reuse for byte-identical ROMs, ROM index, repro bundles | suite P7, process Q6 | 70-90 % of the suite's emulator time when one mod changed (400-480 s in round 7's fixer run); 15-25 min per round | about 1 day | low | **D2** |
| 15 | Persistent post-boot states | emu #3 (across runs) | about 100 s per suite, 40 s per all-mods matrix (warm) | about 2 h on top of rank 5 | low | **D2** |
| 16 | Change-impact selection, `check:quick` / `check:mod`, role rules | process Q1, Q2, Q5; suite P6 (selection) | inner loop 1-3 min; DiamondSoul-only changes skip 50-54 % of full-run file time; full runs per round 2.6 → 2 | about 1 day | medium alone, low with the round-end full run | **D4** |
| 17 | Sample-size and frame-budget tiers (quick / full / exhaustive) | suite P6 (tiers), emu #5 | vitest quick tier about 2 min; matrix quick tier about 1.5 min | half a day | medium for the quick tier | **D3** |
| 18 | Fight-start state cache, quick tier only | emu #7 | about 470 frames per target on reruns (Legion about 1000) | M | low-medium | **D5** |

Deferred: quicker boot input (emu #8, unmeasured; it changes the control frame numbers in reports) and the local git
repository (D6).

## 3. The items

Each item lists the change by file, the saving, the effort, the fidelity risk, and how it is verified (one-time proof
and ongoing guard). Section 4 describes the cache and lock machinery that several items share. Section 5 describes the
guardrails G1-G9.

### Rank 1. Fix the QoL oracle harness (suite P1)

* **Change**, in `tools/re/qol-headless.js` only; the original bundle is untouched:
  * `buildSettings`, at the `loadROM` dispatch (`checksum: Q.Jn(rom).toString(16)`): memoize the value in a small
    module-level map of 16 entries, keyed by `length + sha1(bytes)`. The key costs 15 ms against the 109 ms of the
    CRC32. Never key by object identity, because tests mutate copies (`r0[0] = b0`).
  * `runClickHandler` and `patchViaUI`: copy the bytes out, then drop the entry (`env.captured.length = before`).
    `createObjectURL` builds its URL from `captured.length` today. Give it its own counter, so the page sees the same
    URL sequence as before. `tests/qol.test.ts`'s `oracleRawStats` stays compatible: it reads only its own click.
  * `docs/re/qol-engine.md`: one line on the memo and the release.
* **Saving.**
  * The oracle call drops from 128 to about 30 ms (m), and each comparison pair from about 165 to 67 ms.
  * `qol` + `qol-fuse` drop from 531 to about 200 s of test time.
  * Retained memory goes from +9 MiB per call to flat (m). That removes the calculated 4.5 / 4.2 GB peaks behind the
    2× run-to-run variance, the paging of the neighbouring worker, and the out-of-memory crashes.
* **Effort:** 30-45 min.
* **Fidelity: none.** `Q.Jn` is a pure function of the bytes. The page's reducer, patcher and click handler run
  unchanged.
* **Verification.**
  * One-time: `tools/speedup/suite-bench-qol-memo.cjs` already shows identical output. Turn it into a test in
    `tests/qol.test.ts`: 20 random option sets, memoized environment against a fresh one, byte-identical, and
    `env.captured.length` stays at most 1.
  * Ongoing: G9's heap guard for the QoL files.

### Rank 2. One-pass `check:full` with a per-runner emulator lock (suite P5 = process Q4)

* **Change.**
  * New `tools/test/slots.mjs`, promoted from the tested prototype `tools/speedup/process-slot.mjs`:
    * a counting semaphore over lock files in `%TEMP%\aos-slots`, with no daemon;
    * all-or-nothing acquisition;
    * reclaims a slot whose owner process has died;
    * `--status` lists the holders.
  * `tools/emu/run.mjs`, `AosEmu.start()`:
    * acquire one `emu` slot before `spawn(runner, …)` and release it on the child's `exit`;
    * capacity `AOS_EMU_SLOTS`: 1 by default, 2 when the machine is otherwise idle;
    * the wait times out well below vitest's 600 s `testTimeout`, with a message that names the holder;
    * every wait is logged.

    A runner holds its slot for one scenario at most (about 2.5 min), so waits stay short.
  * New `tools/test/check.mjs` (`full` subcommand) and a `"check:full"` script in `package.json`:
    * one `vitest run` over all 52 files, with `--maxWorkers=W --minWorkers=1` (in vitest 2.1.9, `--maxWorkers` alone
      fails);
    * JSON reporter and a log, and one summary line;
    * `W = 2` by default, and 3 with `--idle` once rank 1 is in.

    This replaces the two-pass script the workflows use today (the scratchpad's `r2-fix/suite.sh`).
  * One invocation also keeps vitest's longest-first file order. Today pass 2 overwrites
    `node_modules/.vite/vitest/results.json`, so `fuse.test.ts` started 889 s into pass 1. suite P5's alternative,
    two concurrent vitest processes, gives the same throughput but loses that order.
* **Saving.**
  * Two passes took 1175 + 1071 s = 37.4 min (m). One pass on 2 workers took 20.6 min in r6-retest (m), but that was a
    smaller suite, and some of the same files ran 1.4× faster in it.
  * For today's suite, with ranks 1 and 3 in: about 19-22 min on 3 lanes (idle machine), 23-27 min on 2 lanes. That
    is 10-18 min less per full run; round 7 had three full runs.
* **Effort:** 1-1.5 h.
* **Fidelity: none.** The same files and the same tests run. The one-emulator limit moves from the schedule into the
  runner, where it also covers smoke scripts and other agents.
* **Verification:** G1 parity of the first one-pass run against the Phase 0 reference run.

### Rank 3. Lookup-table hex in `readbytes` (emu #1)

* **Change.**
  * In `tools/emu/aos-runner.c`, in the `readbytes` branch, replace the per-byte
    `bprintf(&r->b, "%02x", rd8(a + i))` with a 16-entry lookup table that writes into the grown buffer. The code is
    the experimental `readhex` written by `tools/speedup/make-exp-runner.mjs`.
  * Optional: read EWRAM, IWRAM, VRAM, OAM and palette through `mCoreGetMemoryBlock` pointers. IO and every other range
    stay on the bus, because IO reads can have side effects.
  * Rebuild with `node tools/emu/build.mjs --runner-only` and update BUILD-INFO. The protocol does not change.
* **Saving.**
  * Measured: 27 KB 4.5 → 0.76 ms; 6 KB 1.2 → 0.30 ms.
  * Estimated:
    * comboStep 3.24 → about 1.9 ms per frame;
    * deathPhase2 graphics test 99 → about 40 s;
    * per-frame-heavy scripts 1.5-2.8× faster;
    * about 150 s of emulator time per suite.
* **Effort:** about 1 h including the rebuild and the A/B diff.
* **Fidelity: none.**
* **Verification.**
  * One-time: run a fixed script on the old and the new runner and diff the replies byte for byte. The script runs
    the new-game flow, then `readbytes` over every region, IO and ROM included.
  * Ongoing: add a `readbytes`-against-`read` check on random addresses to `watchdog-selftest.mjs`.

### Rank 4. Slot lock, disk floor, agent rules (process Q3 + Q9)

* **Change.**
  * A `cpu` pool with a capacity of 3, so one of the 4 threads stays free. The weights:

    | Job | Weight |
    |---|---|
    | `check:full` | 2 (3 with `--idle`) |
    | `check:mod` | 2 |
    | `check:quick` | 1 |
    | `tsc` | 1 |
    | a ROM-build script | 1 |
    | each matrix job | 1 |

    The `emu` pool is as in rank 2. Q3's `mem` pool is needed only if rank 1 is delayed.
  * `check:full` refuses to start with less than 10 GB free on C:, and lists the scratch ROM, savestate and
    `AOS_EMU_OUT` folders to clean. In round 5 the page file could not grow, and the run crashed.
  * Rules for the workflow scripts' agent instructions:
    * at most 3 agents at once;
    * the verifier starts only after every implementer has finished;
    * tests run only through the `check:*` commands.
* **Saving.**
  * Overlapping suites made the same 7 files take 2.1× as long (m: 1162 → 2471 s). The lock removes that slowdown.
  * It also removes the crash-and-rerun cost of 15-25 min per incident.
  * A queued agent keeps editing while it waits.
* **Effort:** about 2 h. The prototype exists and was tested with 3 concurrent jobs.
* **Fidelity: none.**

### Rank 5. Reuse inside one run (suite P3, emu #3 in-run part, process Q6 build memo)

* **Change, Fuse stage.**
  * New `tests/helpers/memo-fuse.ts`. `memoFuse(engine)` wraps `generate()`:
    * The key is the sha1 of a canonical JSON of every argument. Byte arrays enter as their length and sha1.
    * Relink patches and `userPatches` are part of the key, because the DiamondSoul relink adapter feeds the Fuse
      stage.
    * Every hit returns a deep copy.
    * The memo is off when `AOS_CACHE=off`.
  * About 11 DiamondSoul files build the same standard bases in `beforeAll`, for example
    `tests/diamond-doubleHeadhunter.test.ts`:
    * CopperSoul2026, seeds 424242 and 777;
    * AreaExpert 4242;
    * DoorAllBosses 9999;
    * CopperSoul2026 without QoL, seed 5.

    These files pass `memoFuse(engine)` to `generateCombined` wherever the Fuse stage is not under test. `e2e`, `fuse`,
    `pipeline` and `palette`'s equivalence tests never use it.
  * Optional: `tests/helpers/bases.ts` builds the 5 bases once per worker.
  * Optional: in `tools/emu/scripts/*-roms.mjs`, memoize the Fuse+QoL baseline per (Fuse settings, seed, QoL settings,
    order). That saves 1.2-1.5 s per extra variant (process §2.7).
* **Change, boots.**
  * In `tools/emu/scripts/aos-flow.mjs`, add `newGameToControl(emu, { reuse: true })`:
    * The first call per (ROM sha1, runner sha256, flow version) in a process boots for real. It then saves a state
      and a sidecar: `titleFrame`, `inGameFrame`, `controlFrame`, and the boot's watchdog and log counts.
    * Later calls `loadstate` and merge the stored counts into the report, so assertions over the whole run see the
      same totals.
  * Runner support in `aos-runner.c`:
    * `config frame N` restores the runner's frame number, so `shotat` and timeline frames match.
    * `config booted 1` arms the RegisterRamReset and frame-counter-reset checks as after a real boot.
  * Switch these repeat boots:
    * `ruleset-smoke.mjs`: the gym, combo, julius, weapon and chaos parts boot `rs-<seed>-gym.gba` 6 times per seed;
    * `diamond-all.test.ts`: two `runAllSmoke` calls on one ROM;
    * `diamond-grahamSpeed`: `es-allminus` twice;
    * `diamond-gym`: the matrix.
  * These boot scenarios keep their real boots:
    * `boot-to-title`, `new-game`, `control-check` and `--ds-canary`;
    * `hello-hook` and `watchdog-selftest`;
    * the ruleset `boot` part;
    * `gym-chord`'s auto-teleport new game.
* **Saving.**
  * Repeated Fuse work: about 100 s in the files without the emulator, and about 150 s in the emulator files.
  * Boots: about 35 s per suite run, and about 35 s per ruleset seed.
* **Effort:** 4-6 h.
* **Fidelity: none for the memo.** The stage is deterministic, every argument is in the key, and hits are deep copies.
  **Low for the state reuse:** a savestate holds the whole machine.
* **Verification.**
  * One-time, memo: memo on against memo off gives byte-identical outputs for the 5 bases and in every DiamondSoul
    file.
  * One-time, boots: one gym fight and one ruleset combo, run after a fresh boot and from the reused state, give
    identical normalized reports, frame numbers included.
  * Ongoing: the reference run (G6) uses `AOS_CACHE=off`, which turns both off.

### Rank 6. Lazy rendering (emu #2)

* **Change.**
  * `aos-runner.c`: add `config render always|lazy|off`, using mGBA 0.10.5's `gba->video.frameskip` /
    `frameskipCounter`. In `lazy` mode a frame is rendered when it is:
    * the last frame of a `run N` or `press`;
    * a `shotat` frame;
    * any frame of an `until` or `mailbox WAIT`;
    * any frame while `fail-shot` is set.

    Every reply to a command that runs frames carries a `rendered` flag.
  * `tools/emu/run.mjs`: `screenshot()` refuses a frame that was not rendered, unless the caller asks for it anyway.
    `AOS_EMU_RENDER` sets the default mode.
  * The per-frame loops that take no screenshots (`measure`, comboStep, the bots) switch to `off` around the loop.
  * New `tools/emu/scripts/render-selftest.mjs`, built from `tools/speedup/emu-bench-render2.mjs`:
    * It runs the same state and input with the renderer on and off.
    * It compares the SHA-1s of EWRAM, IWRAM, IO, palette, VRAM and OAM, and the frame counter, then a PNG taken after
      one rendered frame.
    * It covers three scenes: boot, walking, and a sprite-heavy boss fight on an all-mods ROM.
  * The default stays `always` until the self-test passes on all three scenes. Then it becomes `lazy`.
* **Saving.**
  * Measured: −25 to −33 % per emulated frame. The new-game flow went from 573 to 856 fps (7.2 → 4.8 s), and walking
    from 680 to 981 fps.
  * Estimated: the all-mods matrix about −26 %; about 120 s of emulator time per suite.
* **Effort:** half a day, including the self-test.
* **Fidelity: low.** The state and the PNG were bit-identical in the measurement. mGBA's frameskip skips only the
  software renderer's drawing.
* **Verification.**
  * The self-test runs in every `check:full` (about 10 s).
  * The reference run uses `AOS_EMU_RENDER=always`.

### Rank 7. V8 code cache for the Fuse bundle (suite P4)

* **Change.**
  * `src/engines/fuse/bundle.ts`, `instantiateFuse`: the direct `compileWrapper(...)` call goes through a pluggable
    compiler, `setFuseCompiler(fn)`. The default stays today's `new Function` path, so the browser and its worker are
    unchanged.
  * New Node-only `tests/setup/fuse-v8-cache.ts`, registered in `vite.config.ts` as `test.setupFiles`. The ROM-build
    scripts get the same hook.
    * The compiler runs `new vm.Script(wrapper + '\n//# fuse-instance-' + n, { cachedData })`, with `n` padded to 8
      digits. The fixed width matters, because V8 checks the source length before it accepts a cache.
    * The cache is made with `createCachedData()` after the first evaluation, so that it also holds the lazily
      compiled functions.
    * It is stored at `<AOS_CACHE_DIR>/fuse-v8/<bundle sha256>-<process.version>-<arch>.bin` (2 MiB).
    * When V8 rejects the cache (`cachedDataRejected`), the code falls back to a normal compile.
* **Saving.**
  * Measured: 530 → 340 ms per instance.
  * Estimated: about 700 instances per run, so about 130 s.
* **Effort:** 2-4 h.
* **Fidelity: none for outputs.** It is the same source, and the golden tests prove the bytes. The one risk is speed:
  shared inline-cache feedback, the megamorphic slowdown of FUSE-ENGINE.md §9.
* **Verification.**
  * The §9 six-run music check, with the hook on: the music randomizer must stay flat at about 1.2-1.5 s and must not
    creep towards 4.5 s.
  * A test asserts that the cache is accepted after warm-up.
  * `fuse.test.ts`'s golden hashes. Update the §9 table with the new numbers.

### Rank 8. `check:matrix` with parallel jobs, and run hygiene (emu #6, process Q1 matrix part, Q10)

* **Change.**
  * Add `--jobs N` (default 1) to:
    * `tools/emu/scripts/diamond-all-smoke.mjs` (one job per ROM);
    * `ruleset-smoke.mjs` (per seed);
    * `tools/emu/smoke.mjs` (per cell).

    Each job runs its own runner and takes its own `emu` slot.
  * New `tools/test/check.mjs matrix [--mods a,b] [--jobs N] [--tier …]`, and a `"check:matrix"` script in
    `package.json`.
  * Every `check:*` command:
    * writes a JSON result to `AOS_CHECK_RESULTS` (default `%TEMP%\aos-check-results`): the code-state hash, the
      duration, the passed and failed files, and the cache statistics;
    * prints one line that reports quote;
    * always passes `--reporter=json` and keeps a log.
  * One known-failures file per round (`known.json`).
  * Each role deletes its ROMs, savestates and `vt-emu` folders at the end.
* **Saving.**
  * Estimated, from emu §5.6: 1.7-1.9× matrix throughput with 2 runners on an idle machine; less when the machine is
    shared.
  * The all-mods matrix after ranks 3, 5, 6 and 10: about 4.5 min serial, about 2.5 min with 2 jobs.
* **Effort:** half a day.
* **Fidelity: none.**

### Rank 9. Small items (suite P8)

* **`identity`.** Memoize it per input buffer and pass it to `generateCombined` in `e2e`, `pipeline` and `palette`
  (about 12 s).
* **Duplicate seeds in `pipeline.test.ts`.** 6 of its real-ROM cases repeat e2e exactly: CS2026 0 and 3, CS2024 3,
  IronSoul 0, 3 and 2147483647.
  * Either give them new seeds: the same cost, more coverage.
  * Or move their extra assertions into e2e and drop them (about 50 s).
* **DOMParser.** `tools/re/fuse-headless.js`'s `direct` engine creates one `new JSDOM('').window.DOMParser` per call.
  Create one per process instead; the XML parser is stateless.
* **`--check`.** Skip `build-diamond --check` (12 s) when a hash of `src-asm/**`, `layout.json`,
  `tools/build-diamond.mjs` and the assembler matches the last green check.
* **e2e split.** Without rank 13, with 3 workers, `e2e.test.ts` (about 7 min in one file) becomes the long pole. In
  that case, split it by case range into two files.
* **Saving:** about 90 s. **Effort:** 1-2 h. **Fidelity: none.** In `pipeline`, coverage grows.

### Rank 10. Batched per-frame sampling (emu #4)

* **Change.**
  * `run.mjs`: add `emu.batch(lines)`, which writes several commands and awaits as many replies. comboStep's 4 round
    trips become 1, with no C change.
  * `aos-runner.c`: new commands:
    * `readmulti A1 L1 A2 L2 …` returns several regions in one reply;
    * `step KEYS N [A L …]` sets the keys, runs N frames and returns the regions;
    * `run N nostatus` skips the 1.2 KB status block;
    * `trace add NAME ADDR LEN [every K]`, `trace file PATH` and `trace count NAME ADDR SIZE OP VALUE`, hooked in
      `afterFrame` next to the watchdog.

    `run.mjs` gets the wrappers `readMulti`, `step` and `readTrace`.
  * Port the hottest loops:
    * `measure()` in `deathPhase2-gfx.mjs` and `juliusTwin-gfx.mjs`;
    * `comboStep()` in `ruleset-smoke.mjs`;
    * `chaseAndHit` in `chaosDvd-lib.mjs` and `juliusTwin-lib.mjs`;
    * the Graham and Death probes of the all-mods smoke;
    * the sampling in `doubleBaloreTogether-smoke.mjs`.
* **Saving** (estimated):
  * comboStep 3.24 → about 1.6 ms per frame, about 1.2 ms with rank 6;
  * deathPhase2 graphics 13 → about 2.5 ms per frame, so the test drops from 99 to 25-30 s;
  * the Graham probe 3.2 → about 1 s;
  * the ruleset combo 62 → 25-30 s per seed.
* **Effort:** 1-2 days.
* **Fidelity: none**, as long as samples are taken after the same frames as today.
* **Verification.**
  * One-time, per ported loop: new `tools/emu/scripts/sampling-equivalence.mjs` runs the old and the new loop from the
    same savestate. The per-frame sample series and the final report must be byte-identical.
  * The legacy loops stay selectable (`AOS_EMU_SAMPLING=legacy`) until each port has passed.

### Rank 11. Per-module template hashes plus `contentSha256` (process Q7)

* **Change.**
  * `tools/build-diamond.mjs`, `sourceHash()`: replace the full text of `layout.json` with three inputs:
    * the module's own `layout.modules[id]` entry, as canonical JSON;
    * the generated `ds_layout.inc` constants that its sources and `inc/` reference: 7-36 per module, found by a token
      scan (no macro concatenates names);
    * the global fields the build reads.
  * Add `contentSha256` to each template JSON: a hash of the templates, holes, symbols, expect and sites, without the
    metadata. Use it for every selection or cache key.
  * Update `tests/diamond-templates.test.ts`.
* **Saving.**
  * A `layout.json` edit invalidates 1-3 templates instead of 16. Since round 2, 12 of 28 reports rebuilt all 16.
  * It ends the cross-agent "stale template" failures and the deferred layout edits that turned into verifier findings.
  * CPU time is unchanged (6.9 s).
* **Effort:** 2-3 h.
* **Fidelity: none.** `--check` still compares the bytes of a fresh build.
* **Verification:** new tests:
  * a description edit changes no hash;
  * an edit to a shared constant changes exactly the modules that reference it;
  * a hand-edited template byte still fails `--check`.

### Rank 12. Checks against a snapshot of the tree (process Q8)

* **Change.**
  * New `tools/test/snapshot.mjs`. It copies the test inputs into `%TEMP%\aos-snap\<state hash>` (1-2 s, about 10 MB):
    * `src`, `src-asm` and `tests`;
    * `tools`, without `node_modules`;
    * `vendor` and `vendor-stub`;
    * the config files;
    * `docs/re/golden`, `docs/DIAMONDSOUL*.md` and any other doc a test reads.

    `node_modules`, `.tools` and `research` are attached as junctions.
  * `check:mod` and `check:full` run in the snapshot.
  * Fix the scripts that write into the repository, such as round 1's `availability.json` fixture.
* **Saving.**
  * No more false failures from other agents' unfinished edits: at least 11 reports, 5-15 min per affected agent.
  * Agents keep editing during a run.
  * Each verdict belongs to exactly one code state.
  * It is also the base for the canary runs (G8).
* **Effort:** half a day.
* **Fidelity: none**, once one parity run shows that the snapshot gives the same inventory and results as an in-tree
  run. Watch Vite's `realpathSync.native` root and the junctions.

### Rank 13. Cache of the original tools' outputs (suite P2). Needs decision D1

* **Change.**
  * New `tools/re/oracle-cache.cjs`, on the shared cache module (section 4). It wraps the oracles inside their own
    modules, so the tests need no change:
    * `generate` in `tools/re/fuse-headless.js` (`ui` and `direct`);
    * `relinkOracle` in `tools/re/relink-oracle.js`;
    * `runCombo` and `runFuseSynth` in `tools/re/combo-oracle.js`;
    * optionally `tools/re/fuse-ui-harness.js`.

    QoL calls stay live: after rank 1, a live call costs about as much as a hit.
  * **Key:** sha256 of a canonical JSON of:
    * the oracle file's sha256, and those of the local modules it requires;
    * the pinned bundle sha256;
    * the jsdom version and the Node major version;
    * the input length and sha1;
    * the request without the ROM: options, preset, seed, engine, checksum policy, `userPatches` as name / when / sha1,
      and relink `samples` as a sha1;
    * `ORACLE_CACHE_SCHEMA`.
  * **Never cached:**
    * `rollNew` (random seed), `trace` and debug options;
    * any outcome other than `ok` or the page's own `GENERATION_FAILED`, such as timeouts or worker errors.
  * **Value:**
    * the outcome, the filename, the console and generation lines, the share link and the warnings;
    * for relink, the mappings and convert samples;
    * the output bytes, as a sparse diff against the input (Fuse changes about 6.5k bytes; appended relink data is
      kept raw), plus the sha1 of the full output.

    A hit rebuilds the bytes and checks the sha1 (about 25 ms), so every byte-for-byte assertion stays as it is.
  * New `tests/oracle-cache.test.ts`, which needs no ROM:
    * round trip;
    * a corrupted entry is a miss with a warning, never a pass;
    * each key field changes the key;
    * non-cacheable requests bypass the cache.
* **Saving, warm cache** (estimated; the relink share is an estimate):

  | Group | Now | Warm |
  |---|---|---|
  | e2e | 456 s | about 180 s |
  | relink family | 411 s | about 110 s |
  | `pipeline` | 99 s | about 45 s |
  | `qol-fuse` `beforeAll` | 18 s | 0 s |
  | **Total** | | **about 650 s less, about 5 min of wall time** |

  A cold run costs what it costs today. Changes to our code never invalidate the cache, so it also speeds up runs
  after changes to the core engines.
* **Effort:** about 1 day.
* **Fidelity: low.**
  * Our engines always run live. The reference side is the pinned original, re-run on unchanged bytes, and it is
    deterministic (golden data and crosschecks).
  * The risks are a key that misses an input, or a stale entry after an upgrade. Versions are in the key, and D1 sets
    how often the originals still run live.

### Rank 14. Emulator verdict reuse, ROM index, repro bundles (suite P7 + process Q6). Needs decision D2

* **Change.**
  * New `tools/emu/verdict-cache.mjs` with `cachedSmoke({ rom, sidecar, script, fn, args, tier }, run)`. It is used
    inside each smoke script's exported run function (`runAllSmoke` and the per-mod equivalents). The CLI matrices and
    the vitest emulator blocks then share it, and the tests keep their assertions on the returned report.
  * **Key:**
    * the sha256 of the ROM bytes and of the sidecar JSON;
    * the sha256 of the script's import closure inside `tools/emu`, computed rather than listed by hand, and of
      `run.mjs`;
    * the `aos-runner.exe` sha256 and the mGBA version;
    * the BIOS;
    * the canonical args, the tier and the render mode;
    * `VERDICT_SCHEMA`.
  * **Value:** the report, normalized (timestamps, durations and absolute paths removed), plus the small artifacts the
    tests read. Only passing reports are reused. A failing or erroring run is never served from the cache, so
    failures are always reproduced live.
  * **Determinism gate:** before a script is enabled, run it twice cold. The normalized reports must be identical.
    Scripts that fail this stay uncached.
  * **ROM index:** `<AOS_CACHE_DIR>/rom-index.jsonl` gets one line per built ROM: `romSha256`, the canonical settings,
    the clean ROM's sha, the code-state areas and the sidecar. The ROMs themselves are rebuilt from the settings (about
    1.5 s each) instead of kept, except in repro bundles.
  * **Repro bundles:** for each failure the verifier finds, `<AOS_CACHE_DIR>/repro/<id>/` keeps:
    * the ROM and its sidecar;
    * a savestate a few hundred frames before the failure (2-4 ms to write);
    * the exact command.

    The fixer loads the state instead of rebuilding and replaying, which took 3 min in round 7.
* **Saving.**
  * On a run that changes one mod: about 70-90 % of the suite's emulator time. Round 7's fixer run spent 400-480 s on
    ROMs whose bytes had not changed (from logs).
  * 15-25 min per round, with repro bundles and the verifier reusing the implementers' verdicts (estimated).
* **Effort:** about 1 day.
* **Fidelity: low.**
  * ROM builds are deterministic (m).
  * The emulator was deterministic as far as it was checked (m): control at frame 4112 on every run, and a
    bit-identical state.
  * Determinism over whole scenarios is checked per script by the gate above.

### Rank 15. Persistent post-boot states (emu #3 across runs). Needs decision D2

* **Change:** rank 5's state reuse, with a lifetime beyond one process:
  * stored as `<AOS_CACHE_DIR>/emu-state/<key>.state` plus a sidecar;
  * key: ROM sha1 + runner sha256 + `FLOW_VERSION` (a hash of `aos-flow.mjs`) + BIOS;
  * the same boot scenarios as in rank 5 stay uncached.
* **Saving, warm** (estimated):
  * about 20 remaining boots per suite at about 4.8 s each with rank 6: about 100 s;
  * about 40 s per all-mods matrix;
  * about 15 s per ruleset seed.
* **Effort:** about 2 h on top of rank 5.
* **Fidelity: low**, as for rank 5. A stale state would need an input that is missing from the key.

### Rank 16. Change-impact selection, `check:quick` / `check:mod`, role rules (process Q1, Q2, Q5; suite P6). Needs decision D4

* **Change.**
  * **Stamp:** `tools/test/state-stamp.mjs`, from `tools/speedup/process-statehash.mjs`, hashes 562 files in 0.7-1.1 s.
  * **Rule map:** `tools/test/impact-map.json` maps areas to test files and matrices.
    * Areas: `mod:<id>`, `ds-core`, `ds-settings`, `ds-relink`, `ui`, `orig`, `emu`, `test:<file>`, and helpers and
      config.
    * Fixed extras:
      * `docs/DIAMONDSOUL*.md` → `diamond-framework`;
      * `chaosDvd` and `weaponPerKill` read the gym's RAM;
      * `roomEffectsLabel` reads roomEffects' RAM.
    * `orig`, helpers and config fall back to `check:full`.
    * `vitest related` alone is not enough, because almost every test imports `src/core/index.ts`.
  * **`check:quick`:**
    * `tsc --noEmit` alongside vitest on the selected files, with the emulator off;
    * `build-diamond --check-hashes`, or `--check` when `src-asm/**` or `layout.json` changed;
    * `ds-alloc-check`.
  * **`check:mod <mods>`:**
    * the mods' test files, with the emulator;
    * the DiamondSoul shared files and `diamond-pipeline`;
    * each mod's smoke script.
  * **Role rules** for the workflow instructions (process Q2):
    * implementers run `check:quick` after each change and `check:mod` before hand-off, and `check:full` only for
      `orig`, helper or config changes;
    * the verifier runs one `check:full` on the integrated state;
    * the round ends with exactly one green `check:full` on the final state.
* **Saving.**
  * The inner loop takes 1-3 min, instead of hand-picked runs of 2-10 min or a full run of 20-40 min.
  * DiamondSoul-only changes skip 50-54 % of a full run's file time.
  * Full runs per round drop from 2.6 to 2.
* **Effort:** about 1 day, for the scripts and the instructions.
* **Fidelity: medium for the selection on its own**, because a missing map entry misses a dependency. **Low under the
  role rules**, because every round still ends with a complete full run.

### Rank 17. Sample-size and frame-budget tiers (suite P6 + emu #5). Needs decision D3

* **Change, vitest.** `tests/tier.ts` reads `AOS_TEST_TIER=quick|full|exhaustive` and sets every sample size in one
  place. The `full` tier is exactly today's numbers. The old knobs (`E2E_RANDOM`, `RELINK_FUZZ`, `QOL_FUZZ`,
  `FUSE_FULL`) remain as overrides. It is used by `e2e`, `relink`, `qol` (including its fixed 500-case test),
  `qol-fuse` and `fuse`.
  * **quick:** about 2 min.
    * 1 seed per combined preset;
    * `E2E_RANDOM=3`;
    * 50 QoL cases and 5 relink sets;
    * 1 run per Fuse preset and every 3rd option config;
    * no emulator.
  * **exhaustive:**
    * `FUSE_FULL=1` and `QOL_FUZZ=5000`;
    * larger e2e and relink loops;
    * `AOS_CACHE=verify` and `AOS_EMU_RENDER=always`.
* **Change, emulator.** `AOS_EMU_TIER=quick|full`:
  * In `diamond-all-smoke.mjs`, quick fights last 600 frames and stop early once the full hook mask has been seen and
    4 samples are clean. Balore keeps 1800, because his wind-up starts after about 400 frames.
  * In `ruleset-smoke.mjs`, the quick tier runs 1 seed.
  * The `full` tier keeps 1800 frames everywhere: that soak is what finds rare slot exhaustion, lag and garbling.
* **Saving:**
  * vitest quick tier: about 2 min;
  * all-mods matrix quick tier: about 1.5 min with 2 jobs, against 7.6 min today.
* **Effort:** half a day, plus the matrix flags.
* **Fidelity: medium for the quick tier** (sampling, a shorter soak). The full tier is unchanged.

### Rank 18. Fight-start state cache, quick tier only (emu #7). Needs decision D5

* **Change.** Cache the state at "fight started" per (ROM sha1, target, tier, god, flow version). This skips the
  teleport, door, walk-in and intro: about 470 frames per target, about 1000 for Legion.
* It is for the quick tier only. The walk-in itself is under test (door collision, teleport camera), so the full tier
  always walks in.
* **Saving:** about 6 s per all-mods ROM, and more in the per-mod smokes. **Effort:** M. **Fidelity: low-medium.**

### Deferred

* **Quicker boot input (emu #8).** It might save 10-20 % of a cold boot, but that is unmeasured, and it changes the
  control frame numbers in reports. It only matters for the cold path once ranks 5 and 15 exist. Measure first.
* **A local git repository** (D6).

## 4. Shared machinery

* **Cache root.** `AOS_CACHE_DIR`, by default `%TEMP%\aos-cache`.
  * The path is short on purpose: long scratch paths already broke `CreateProcess` and `mkdtemp`.
  * It is outside the repository, so `tools/check-public-release.mjs` and the builds never see it.
  * It holds ROM-derived data, so it is never copied anywhere.
  * Contents: `oracle/`, `verdicts/`, `emu-state/`, `fuse-v8/`, `repro/` and `rom-index.jsonl`.
  * An LRU cap (2 GB by default) and `check:full`'s disk floor (rank 4) keep C: from filling up.
* **One module, one switch.** `tools/test/aos-cache.cjs` is CommonJS, so both the CJS oracles and the ESM scripts can
  load it.
  * `AOS_CACHE=use|off|refresh|verify`; the default is `use`.
  * Per-cache overrides: `AOS_CACHE_ORACLE`, `AOS_CACHE_VERDICT`, `AOS_CACHE_STATE`.
  * `AOS_CACHE_VERIFY_RATE` sets spot verification.
  * `off` restores today's behaviour exactly, rank 5's reuse inside a run included.
* **Key rule.** Everything the computation reads is in the key.
  * Compute the inputs rather than list them by hand: hashes of import closures, exe hashes, tool versions.
  * Add a schema constant, and bump it on any semantic change of a wrapper.
* **Self-checking entries.** Every entry carries the sha1 of its full output. An entry that fails its own check is a
  miss and a warning, never a pass.
* **Statistics.** Every check prints, for example, `oracle 412 hit / 18 miss / 21 verified`,
  `verdicts 9 hit / 4 run`, `states 6 hit`.
* **Slots.** `tools/test/slots.mjs`, as in ranks 2 and 4.

## 5. Guardrails: how the plan keeps the tests as strong as they are

* **G1 Inventory parity.** `tools/test/compare-reports.mjs a.json b.json` checks that two runs have the same test IDs
  with the same pass, skip or fail status. The only exceptions are skips that a tier declares by name.
  * It runs on the first run after every phase, against the reference run.
  * It catches tests that silently stop running, for example a `describe.skipIf(!HAVE_EMU)` that turns true in a
    snapshot.
* **G2 Our code always runs live.**
  * The caches hold only the original tools' outputs (rank 13) and emulator verdicts for byte-identical ROMs (rank 14).
  * ROMs are always built by the code under test.
  * The in-process Fuse memo (rank 5) applies only to the Fuse stage, in files that do not test it.
* **G3 Complete keys.** Section 4's key rule, plus a key-sensitivity test for each cache: every key input, changed on
  its own, must cause a miss.
* **G4 Self-checking entries.** See section 4.
* **G5 Spot verification.** Each run re-runs a random share of its cache hits live and compares the results. The share
  is set by `AOS_CACHE_VERIFY_RATE`; D1 and D2 recommend 5 %. A mismatch fails the run and keeps both outputs.
* **G6 Reference run.** A full run with `AOS_CACHE=off AOS_EMU_RENDER=always AOS_TEST_TIER=full` does exactly today's
  work. Run in `verify` mode, it also refreshes the caches. D1 and D2 set how often it runs.
* **G7 One-time equivalence proofs.** Each item lists its own. They are kept as scripts, so they can be repeated when
  the runner, jsdom or Node changes.
* **G8 Canary regressions.** `tools/test/canaries.mjs` plants a few regressions in a snapshot (rank 12). It runs both
  the fast configuration and the reference configuration, and requires the same failing tests:
  1. a QoL option writes a wrong byte: `qol`, `qol-fuse` and `e2e` must fail (the oracle side is cached, ours runs
     live);
  2. a Fuse option mapping changes: `fuse` (golden), `e2e` and `pipeline` must fail;
  3. an off-by-one in the relink adapter: the relink family must fail;
  4. one immediate changes in a mod's `.asm`: `diamond-<mod>` must fail, and its emulator test must run live (the ROM
     sha is new) and fail;
  5. a threshold changes in a smoke script, or whitespace in an oracle harness: the verdict and oracle caches must
     miss, because the files are in their keys.

  Run the canaries whenever a cache or a tier is introduced, or its key code changes.
* **G9 Speed and memory guards.**
  * Rank 7: the §9 music check.
  * Rank 1: `--logHeapUsage` on the QoL files, with a limit of about 1 GB per file.

## 6. Implementation order

Each phase stands on its own, so the plan can stop after any phase.

### Phase 0: when the play-test workflow has finished (about 1 h, mostly unattended)

* Re-read the files that workflow changed (`tests/`, `tools/emu/scripts/`) and re-anchor this plan's references.
* Free C: to at least 10 GB.
* **Reference run:** today's two-pass script, with JSON reporters for both passes, on an otherwise idle machine. It
  gives:
  * the "before" timing without the concurrent load that skews every number in these notes;
  * the inventory that G1 compares against.

### Phase 1: no-regret (about half a day): ranks 1, 2, 3, 4

* **Gate:**
  * one `check:full`, in one pass, with G1 parity against the reference;
  * QoL files under about 1 GB of heap;
  * the wall time recorded. Expected: about 19-22 min with 3 lanes, 23-27 min with 2.

### Phase 2: the same work, cheaper (about 1.5-2 days): ranks 5, 6, 7, 9

* **Gates:**
  * rank 5: memo on and off byte-identical; fresh-boot and reused-state reports identical;
  * rank 6: the render self-test;
  * rank 7: the §9 music check;
  * G1 parity.

### Phase 3: throughput and stability (about 2-3 days): ranks 8, 10, 11, 12

* Add the agent rules of ranks 4 and 8 to the workflow scripts' instructions.
* **Gates:**
  * sampling equivalence for every ported loop;
  * the snapshot parity run;
  * G1 parity.
* Expected:
  * full suite 14-18 min;
  * all-mods matrix about 2.5 min with 2 jobs;
  * ruleset smoke about 4 min for 3 seeds with 2 jobs.

### Phase 4: after D1 and D2 (about 2.5 days): ranks 13, 14, 15

* Order:
  1. section 4's cache module and its tests;
  2. rank 13: Fuse `ui` and `direct` first, then relink;
  3. rank 14: the determinism gate first;
  4. rank 15.
* **Gates:**
  * the cache unit tests;
  * G8 canaries 1-5;
  * one full run in `verify` mode with zero mismatches.

### Phase 5: after D3, D4 and D5 (about 1.5 days): ranks 16, 17, 18

* Write `docs/TESTING.md`: the commands, the tiers, the caches, the reference run and the role rules.
* Update:
  * `docs/EMULATOR-TESTS.md`: render modes, new commands, caches, slots;
  * `docs/FUSE-ENGINE.md` §9;
  * `docs/re/qol-engine.md`.

## 7. Before and after

Estimates, ±30 %, built from the measured unit costs. They assume one test job at a time on the machine, which rank 4
enforces.

| Scenario | Today | Phase 1 | Phases 1-3 (class A, no fidelity change) | + B, warm caches (D1, D2) | + C (D3, D4) |
|---|---|---|---|---|---|
| **Full suite**, default tier | **37.4 min** (m; 43 min while another agent's run overlapped) | 19-22 min (3 lanes) / 23-27 min (2 lanes) | **14-18 min** | **7-10 min** with one mod changed; 10-12 min when every DiamondSoul ROM changes; a cold cache = class-A time | unchanged |
| **Quick check** after an edit | none defined: hand-picked runs of 2-10 min, often a full run | hand-picked 1.5-7 min | 1-5 min | 1-4 min | **`check:quick` 1-3 min** |
| **One mod's emulator tests** (its vitest emulator block; deathPhase2 as the heavy case) | **2.5 min** (146 s, m; lighter mods 25-60 s) | about 1.5 min | **about 1 min** | about 50 s with warm boot states; **about 15 s** when the mod's ROM bytes are unchanged (verdict hit) | quick tier 30-40 s |
| **All-mods matrix** (8 ROMs, 1800-frame fights) | **7.6 min** (m) | about 7 min | **4.5 min serial, 2.5 min with 2 jobs** | about 2.2 min (a DiamondSoul change rebuilds all 8 ROMs, so verdict hits happen only when no DiamondSoul byte changed) | quick tier about 1.5 min |
| **Ruleset smoke**, 3 seeds | **13.5 min** (m) | about 12.5 min | 7 min serial, 4 min with 2 jobs | about 3.5 min | quick tier, 1 seed: about 2 min |
| **Agent round**, round-7 shape: vitest time summed over agents | **about 123 min** | 65-70 min | **50-55 min** | **30-35 min** | about 30 min (round 7's full runs were all needed; other rounds save a further 15-20 min per full run they avoid) |
| Verify-and-fix tail, vitest only | **about 62 min** | about 40 min | about 30 min | **about 17 min** | about 17 min |
| Emulator scripts per round (verifier plans, fixer replays) | about 45 min | about 40 min | 20-25 min | about 15 min (repro bundles) | about 12 min |
| Peak memory of a QoL test worker | about 4.5 GB (calculated) | under about 1 GB (to be measured) | same | same | same |
| Out-of-memory crash and rerun | 15-25 min per incident (rounds 5, 7) | none expected | | | |

## 8. Files touched

| File | Ranks |
|---|---|
| `tools/re/qol-headless.js` | 1 |
| `tools/re/fuse-headless.js` | 9 (DOMParser), 13 |
| `tools/re/relink-oracle.js`, `tools/re/combo-oracle.js` (optionally `fuse-ui-harness.js`) | 13 |
| `tools/re/oracle-cache.cjs` (new) | 13 |
| `tools/emu/aos-runner.c` (+ BUILD-INFO, `build.mjs --runner-only`) | 3, 5 (`config frame` / `booted`), 6, 10 |
| `tools/emu/run.mjs` | 2 (slot), 6 (`rendered`, screenshot guard), 10 (`batch`, `readMulti`, `step`, `readTrace`) |
| `tools/emu/scripts/aos-flow.mjs` | 5, 15 |
| `tools/emu/scripts/ruleset-smoke.mjs`, `diamond-all-smoke.mjs`, `tools/emu/smoke.mjs` | 5, 8 (`--jobs`), 10, 17 |
| `tools/emu/scripts/deathPhase2-gfx.mjs`, `juliusTwin-gfx.mjs`, `chaosDvd-lib.mjs`, `juliusTwin-lib.mjs`, `doubleBaloreTogether-smoke.mjs`, `diamond-all-lib.mjs` | 10 |
| the exported run function of every `tools/emu/scripts/*-smoke.mjs` | 14 |
| `tools/emu/scripts/render-selftest.mjs`, `sampling-equivalence.mjs` (new) | 6, 10 |
| `tools/emu/verdict-cache.mjs` (new) | 14 |
| `src/engines/fuse/bundle.ts` | 7 |
| `tools/build-diamond.mjs` | 9 (`--check` skip), 11 |
| `tests/helpers/memo-fuse.ts`, `tests/helpers/bases.ts` (new); about 11 `tests/diamond-*.test.ts` | 5 |
| `tests/diamond-all.test.ts`, `diamond-grahamSpeed.test.ts`, `diamond-gym.test.ts` | 5 (boot reuse) |
| `tests/setup/fuse-v8-cache.ts` (new); `vite.config.ts` (`test.setupFiles`) | 7 |
| `tests/qol.test.ts` | 1 (memo identity test), 17 |
| `tests/e2e.test.ts`, `pipeline.test.ts`, `palette.test.ts` | 9, 17 |
| `tests/diamond-templates.test.ts` | 11 |
| `tests/oracle-cache.test.ts` (new) | 13 |
| `tests/tier.ts` (new); `relink`, `qol-fuse`, `fuse` tests | 17 |
| `tools/test/` (new): `slots.mjs`, `check.mjs`, `compare-reports.mjs`, `snapshot.mjs`, `state-stamp.mjs`, `impact-map.json`, `canaries.mjs`, `aos-cache.cjs` | 2, 4, 8, 12, 16, section 4, G1, G8 |
| `package.json` scripts: `check:full`, `check:matrix`, `check:quick`, `check:mod` | 2, 8, 16 |
| `docs/TESTING.md` (new), `docs/EMULATOR-TESTS.md`, `docs/FUSE-ENGINE.md` §9, `docs/re/qol-engine.md` | 1, 6, 7, phase 5 |
| the workflow scripts' agent instructions (outside the repository) | 4, 8, 16 |

## 9. Considered and rejected

* **Reusing one jsdom window or one Fuse instance for several generations.** Scala.js singletons are per instance, and
  the golden outputs are first-click outputs.
* **A V8 startup snapshot of an evaluated Fuse instance.** It gains nothing over rank 7.
* **vitest `pool: 'threads'` or `isolate: false`.** At most 30-40 s, with a real risk of state leaking between files.
* **Running ours and the oracle concurrently in worker threads.** The cores are already busy.
* **Reusing a savestate across different ROMs, or RAM pokes that skip the intro.** The state holds ROM-derived RAM,
  and DiamondSoul builds its RAM from game state 4 on (emu §4). A validated pre-game-state-4 variant exists on paper.
  It saves only about 45 % of a cold boot for ROM pairs, which is not worth it once rank 15 exists.
* **Emulator micro-optimizations:** batching scenarios to save process starts (0.12 s each), a faster PNG writer,
  turning off audio, a different compiler for libmgba.
* **A persistent cache of built ROMs.** A ROM costs 1.2-1.6 s, plus about 6 s per script. Rank 5's memo and rank 14's
  index cover it.
* **Faster template rebuilds.** They take 6.9 s; the cost is churn, which rank 11 fixes.
* **More agents, or more than 3 lanes on the machine.**
* **Replacing the verifier's full run with an affected-only run.**

## 10. Caveats and open measurements

* **Loaded machine.** Every timing was taken on a shared, loaded machine. The same file varied 1.4-2× between runs,
  for example `qol.test.ts` at 296, 401, 424 and 878 s. Phase 0's reference run fixes the baseline.
* **Not measured, estimated:**
  * the relink oracle's share (rank 13);
  * the number of Fuse instances per run (rank 7);
  * the 4+ GB retention (calculated from the 9 MiB per call);
  * the one-pass time of today's larger suite (rank 2);
  * the gain from a third worker;
  * lazy rendering in boss fights;
  * the gain from 2 runners under load;
  * every combined projection in section 7.
* **Emulator determinism** was checked for the boot and for one 600-frame segment, not for whole scenarios. Rank 14
  checks it per script before enabling the cache.
* **Sources.** The underlying data and scripts are listed in `suite.md` §6, `emu.md` §1 and `process.md` §7.
