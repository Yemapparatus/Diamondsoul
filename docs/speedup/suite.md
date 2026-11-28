# Vitest suite: where the time goes, and how to cut it

Status: analysis only (2026-10-20). Nothing in `src/`, `tests/`, `tools/re/`, `tools/emu/`, `vite.config.ts` or
`package.json` was changed. The throwaway benchmarks are `tools/speedup/suite-*` (section 6).

Every number comes from one of these sources:

* The latest complete run, `r2-fix` (2026-10-20 19:30). It ran in two passes:
  * Pass 1: the 39 files without the emulator, `--maxWorkers=2`, with a JSON report.
  * Pass 2: the 13 files that use the emulator, `--maxWorkers=1`, with only a text log.
* Older logs of the full suite (`vitest-full.log`, `full-suite2.log`, `r2-order-label/vitest-b.log`) and the build
  reports.
* Micro-measurements run while another workflow was using the machine (4 logical CPUs, 8 GB RAM). Absolute
  times are therefore inflated. The ratios are what matter.

## 1. The profile

### 1.1 Whole run

| Pass | Files | Tests | Wall | Summed test time |
|---|---|---|---|---|
| 1: no emulator, 2 workers | 39 | 845 | **1175 s (19.6 min)** | 2113 s (+ about 40 s in `beforeAll` hooks) |
| 2: emulator files, 1 worker | 13 | about 231 | **about 930-1000 s (16 min)** | emulator 745 s, real-ROM pipeline 243 s, other 16 s |
| Both, run one after the other (as `suite.sh` does today) | 52 | about 1076 | **about 36 min** | |

Overheads are small: transform 7 s, collect 36 s and worker start 19 s across all files of pass 1.

Run-to-run variance is large. The same `qol.test.ts` took 424 s, 401 s and 878 s in three full runs, and 70 s
for the 500-case test alone when run with 1 worker (r6-retest), against 131 s with 2 workers. Section 1.4, F2
explains why.

### 1.2 Pass 1 by what each test spends its time on (summed test time)

| Cost category | Time | Share | Tests | Dominant unit cost |
|---|---|---|---|---|
| Our QoL engine vs the QoL oracle (`qol`, `qol-fuse`) | 531 s | 25 % | 21 (loops of 100-500 cases) | QoL oracle about 128 ms per call, of which 109 ms is a CRC32 (F1) |
| e2e: our full stack vs the original Fuse UI in jsdom plus the QoL oracle | 456 s | 22 % | 60 | Fuse `ui` oracle about 2.6 s, ours about 1.9 s, per order |
| Relink family vs the original relinker through the jsdom page | 361 s | 17 % | 133 | jsdom page, bundle evaluation and ROM upload on every call |
| Our Fuse engine vs the golden hashes (`fuse`) | 284 s | 13 % | 142 | about 226 generations, each on a new bundle instance (F4) |
| DiamondSoul and palette tests on the real ROM | 177 s | 8 % | 65 | `generateCombined` about 1.9 s, mostly Fuse (F5) |
| Everything else (unit tests, no ROM) | 118 s | 6 % | 330 | |
| `pipeline`: `generateCombined` vs the originals composed | 99 s | 5 % | 11 | `direct` oracle plus ours |
| `diamond-relinkAdapter-bytes` | 50 s | 2 % | 40 | relink oracle |
| `core-originals`: the original UIs' share links | 37 s | 2 % | 43 | jsdom pages |

Tests that need the ROM or run an oracle account for 1995 s. Plain tests account for 118 s. In other words, more
than 60 % of pass 1 is the original code being re-run.

### 1.3 The largest files

| File | Wall (pass 1, 2 workers) | Earlier runs | What dominates |
|---|---|---|---|
| `e2e.test.ts` | 479 s | 395 / 587 s | 2 × (Fuse `ui` oracle 2.6 s + ours 1.9 s) per combined case; 30 random cases |
| `qol.test.ts` | 424 s | 401 / 878 s | 500 random (131 s), single bans (80 s), raw stats (46 + 39 s), synthetic suites (about 100 s, run even without a ROM) |
| `fuse.test.ts` | 285 s | 189 / 252 s | golden sample: 2 seeds per preset and 1 per option config (`FUSE_FULL=1` runs all 918) |
| `relink.test.ts` | 209 s | 178 / 263 s | 69 fixed and 31 random sets, one jsdom relink-oracle run each |
| `qol-fuse.test.ts` | 113 s | 98 / 132 s | 9 Fuse `direct` runs in `beforeAll`, then 9 outputs × 50 random QoL pairs |
| `pipeline.test.ts` | 101 s | 92 / 112 s | 6 of its 11 real-ROM cases repeat e2e cases exactly (CS2026 0 and 3, CS2024 3, IronSoul 0, 3 and 2147483647) |
| `fuse-relink-rebase.test.ts` | 96 s | 75 / 89 s | Fuse `ui` oracle with relink objects, plus ours |
| `palette.test.ts` | 59 s | 40 / 333 s | `generateCombined` in both orders, with and without the mod |
| Pass 2 (1 worker): `weaponPerKill` 149 s, `deathPhase2` 146 s, `doubleBaloreTogether` 123 s, `juliusTwin` 121 s, `kaizoGraham` 112 s, `grahamSpeed` 71 s, `chaosDesperation` 62 s, `diamond-all` 57 s, `chaosDvd` 51 s, `doubleHeadhunter` 49 s, `relinkAdapter-sdk` 42 s, `swarms` 38 s, `gym` 23 s | | | emulator 745 s; ROM builds and real-ROM checks 243 s |

### 1.4 Unit costs (measured here, under load)

| Operation | Time | Source |
|---|---|---|
| One new Fuse bundle instance (as `src/engines/fuse/bundle.ts` does it: `new Function` with a unique trailing comment) | **530 ms** (compile 90, evaluation 440, including graphml 70-90) | `suite-bench-fuse-eval.cjs` |
| The same through `vm.Script` with a V8 code cache (`cachedData` made after the first evaluation, 2.0 MiB; fixed-width unique comment so the cache is accepted) | **340 ms** (compile 25, evaluation 315) | same |
| Our `fuse.generate`, defaults / `music=RandomHV` | 1.1-1.7 s / 3.6-4.4 s | `suite-bench-ours.ts` |
| Our `generateCombined`, CopperSoul2026, per order | 1.9 s | same |
| Our `qol.patch` | 35 ms | same |
| `identifyRom` (CRC32 and Fuse checksum) / our CRC32 / sha1 of 8 MiB / `Buffer.equals` of 8 MiB | 82 / 45 / 15 / 2 ms | both benches |
| Fuse oracle `direct` (vm context + `new JSDOM('')` for the DOMParser), CopperSoul2026 | 1.9 s (randomize 1.0 s) | `suite-bench-oracles.cjs` |
| Fuse oracle `ui` (new JSDOM page, bundle `w.eval`, React, ROM through FileReader, click, Blob) | **2.6-2.7 s** (ROM load 0.37 s, randomize 1.5-1.6 s) | same |
| QoL oracle `patch` (jsdom environment reused) | **128 ms**, of which the page's CRC32 of the input (`Q.Jn`) takes **109 ms** | same |
| QoL oracle `patch` with that CRC32 memoized by content and `env.captured` cleared | **about 30 ms**, output identical | `suite-bench-qol-memo.cjs` |
| Memory the QoL oracle keeps per `patch` call | **+9 MiB, never released** | `suite-bench-oracles.cjs` |
| One relink-oracle call (jsdom page and the Patches view; stops before the randomizer) | about 1.5-3 s per `relink.test.ts` case, 7.5 s for the largest SDK tar | per-test JSON |
| Fuse `ui` oracle with relink objects (the whole click, randomizer included) | 5-7 s, 12.8 s for the first in a process | `rl-ui.log` (earlier session) |

### 1.5 Findings

**F1. The QoL oracle spends 85 % of each call on a CRC32.** `buildSettings`
(`tools/re/qol-headless.js:310`) dispatches `loadROM` with `checksum: Q.Jn(rom)`. That is the page's own CRC32,
written in JavaScript, over the full 8 MiB input on every call. The same input ROM is checked thousands of times
per run. `Q.Jn` is a pure function of the bytes, and the value only fills the settings' `checksum` field.

**F2. The QoL oracle keeps every output ROM.** `runClickHandler` (`qol-headless.js:406-412`) pushes each
download into `env.captured` and never trims it. The test helper `oracleRawStats` (`tests/qol.test.ts:279`)
trims it, but direct `patch()` does not. In `qol.test.ts`, about 400 single-option and single-ban calls build up
before the raw-stats tests clear the array. The "500 seeded random" test then holds about 500 × 9 MiB ≈ 4.5 GB.
`qol-fuse.test.ts` holds 468 × 9 MiB ≈ 4.2 GB, and `e2e.test.ts` holds about 0.8 GB until `afterAll`. On an 8 GB
machine with 2 workers, this pushes the system into paging. That is the likely cause of the 2× variance of these
files, and it also slows whatever runs next to them. Measured: arrayBuffers grow from 16 to 88 MiB after 8 calls,
and stay flat once the memo and the clearing are added.

**F3. The original tools are re-run on unchanged inputs in every run.** The originals are pinned by sha256: the
Fuse bundle, the QoL bundle and the relinker inside the Fuse bundle. Their outputs depend only on the harness
code, the bundle, the input bytes and the request. Even so, every run pays for:

* about 90 Fuse `ui` page generations in e2e,
* about 140 relink-oracle pages,
* about 40 `direct` oracle runs in `pipeline`, `qol-fuse` and `fuse`,
* thousands of QoL oracle calls.

Part of this is already pinned by `docs/re/golden`: e2e seeds 0-4 are also checked against golden sha1s.

**F4. Each Fuse generation compiles and evaluates the 1.9 MB bundle.** It is compiled anew on purpose: reusing
the compiled function shares inline-cache feedback, which turns megamorphic (FUSE-ENGINE.md §9). This instance
setup costs about 0.3-0.55 s, or 30-45 % of a default generation. A full run creates about 700 of our instances
(estimated from test counts):

| Where | Instances |
|---|---|
| fuse golden | about 226 |
| e2e | about 86 |
| pipeline and palette | about 70 |
| DiamondSoul tests | about 280 |
| relink-rebase family | about 35 |

The oracles evaluate the bundle about 270 more times.

**F5. The same baseline ROMs are generated again in about 11 DiamondSoul files, and Fuse runs again for every
DiamondSoul setting.**

* Each file's `beforeAll` builds the same `bases` (for example `tests/diamond-doubleHeadhunter.test.ts:279-298`):
  * CopperSoul2026 Fuse first, seed 424242
  * CopperSoul2026 QoL first, seed 777
  * AreaExpert 4242
  * DoorAllBosses 9999
  * CopperSoul2026 without QoL, seed 5
* The tests then call `generateCombined` again for every base with DiamondSoul settings ("DiamondSoul on with this
  mod off ... byte-identical", "through generateCombined"). DiamondSoul runs last
  (`src/core/pipeline.ts`, "DiamondSoul runs last"), so the Fuse and QoL stages give the same bytes every time.
* About 420 s of real-ROM time across both passes is mostly this repeated Fuse work.

**F6. Pass 2 waits for pass 1.** Pass 1 keeps 2 cores busy and pass 2 uses one emulator process. Running them
one after the other adds 16 min that could overlap.

**F7. Small fixed costs.**

| Cost | Size |
|---|---|
| `identifyRom` on every `generateCombined` call without `opts.identity` (e2e, pipeline, palette) | about 150 × 82 ms ≈ 12 s |
| `build-diamond --check` | 12 s |
| The repository scan in e2e | 9 s |
| The dev-server guard tests | 11 s |
| One `new JSDOM('')` per `direct` oracle call, only for its DOMParser | |
| `createFuseEngine` per file (sha256 and the base instance) | 28 × 0.8 s |
| Worker start | 19 s |

Each is under 1 % of the run.

## 2. Proposals, ranked by gain for the effort

Each proposal lists the expected saving, the effort and the risk to fidelity, meaning whether it weakens what the
tests prove. Savings are in summed test time; wall time is about half that with 2 workers.

### P1. Fix the QoL oracle harness: memoize the input CRC32 and release the outputs

* **How.** Both changes go in `tools/re/qol-headless.js`. This is harness code; the original bundle is not
  touched.
  1. In `buildSettings`, memoize `Q.Jn(bytes)` in a small map keyed by `length + sha1(bytes)`. The key costs
     15 ms against 109 ms for the CRC32. Never key by object identity, because tests mutate copies (`r0[0] = b0`).
  2. In `runClickHandler`, copy the bytes out, then `env.captured.splice(before)`. `patchViaUI` reads
     `captured` right after its own click, so it is unaffected.
* **Saving.** The oracle drops from 128 ms to about 30 ms per call, and each comparison pair from about 165 ms to
  about 67 ms. `qol` and `qol-fuse` drop from 531 s to about 200 s. Removing 4+ GB of resident ROM copies also
  ends the paging that slows the neighbouring worker, so the true gain is larger whenever two workers run.
* **Effort.** About 30 minutes, plus one line in `docs/re` describing the memo.
* **Fidelity risk: none.** The memo returns the same value from the same pure function, and the patcher, reducer
  and click handler run unchanged. Proven by the output identity check in `suite-bench-qol-memo.cjs` and by the
  suite itself.

### P2. A content-addressed cache of oracle outputs

* **How.** Add a shared `tools/re/oracle-cache.cjs` and wrap the exported entry points of the oracles inside the
  oracle modules: `fuse-headless.generate` (`ui` and `direct`), `relink-oracle.relinkOracle`, `combo-oracle`, and
  optionally `fuse-ui-harness`. Because the wrapping happens inside the oracles, the tests need no changes.
  * **Key:** sha256 of a canonical JSON of:
    * the harness file's own sha256 (and those of its helpers);
    * the pinned bundle sha256;
    * the jsdom version and the Node major version;
    * the input length and sha1;
    * the request without the ROM: options, preset, seed, engine, checksum policy, `userPatches` as name, `when`
      and sha1, relink `samples` as a sha1.

    Requests whose result is not determined by these inputs are never cached, for example `rollNew` (random seed)
    or `trace`.
  * **Value:** a JSON entry with the outcome (ok, or `GENERATION_FAILED` with its class), the filename, the
    console and generation lines, the share link, the warnings, and for relink the mappings and convert samples.
    The output bytes are stored as a sparse diff against the input (Fuse changes about 6.5k bytes; appended relink
    data is kept raw), plus the sha1 of the full output. A hit rebuilds the bytes (input copy, apply the diff,
    verify the sha1: about 25 ms), so every byte-for-byte assertion in the tests stays exactly as it is.
  * **Location:** `node_modules/.cache/aos-oracle/` or `.cache/oracle/`, outside every build. The cache holds
    ROM-derived fragments, so it stays local and the public-release check must exclude it.
  * **Modes:** `ORACLE_CACHE=use` (default), `off`, `refresh`, and `verify`. `verify` runs the original live and
    fails if it disagrees with the cache. Use it nightly and before a hand-off, so the originals still really run
    regularly.
* **Saving, warm cache.**

  | File or group | Now | With the cache | Why |
  |---|---|---|---|
  | e2e | 456 s | about 180 s | ours stays at 1.9 s per order; an oracle hit costs about 30 ms |
  | Relink family and `relinkAdapter-bytes` | 411 s | about 110 s | assumes our relinker is at most about 25 % of each test (an estimate, not measured) |
  | `pipeline` | 99 s | about 45 s | |
  | `qol-fuse` `beforeAll` | 18 s | about 0 s | |
  | **Total** | | **about 650 s less** | |

  QoL calls are left uncached: after P1 the live call (30 ms) costs about as much as a hit.
* **Effort.** About 1 day for the four oracles and the cache, with tests for the cache itself: round trip,
  corruption caught by the sha1, key sensitivity.
* **Fidelity risk: low.** The originals are deterministic for a fixed input and request (the golden data and the
  crosschecks show this). A cache hit is equivalent to re-running unchanged code on unchanged bytes. The risks are
  a key that misses an input, or a stale entry after a jsdom upgrade; both are covered by putting the versions in
  the key and by `verify` runs. The first run after a key change costs what a run costs today.

### P3. Memoize the Fuse stage in the DiamondSoul and palette files, and share the baseline ROMs

* **How.**
  * A test helper `memoFuse(engine)` returns an engine whose `generate()` caches, by sha1 of the input,
    `settings.fuse` and the patches, a deep copy of the result (bytes, spoiler, warnings). The DiamondSoul files
    pass it to `generateCombined` everywhere the Fuse stage is not the thing under test. `e2e`, `fuse`, `pipeline`
    and `palette`'s equivalence tests never use it.
  * Optional: one `tests/helpers/bases.ts` that builds the 5 standard bases once per worker and on disk, keyed by
    the bundle sha256, the source hash of `src/engines/fuse` and `src/engines/qol`, and the settings.
* **Saving.** About 100 s in pass 1 and about 150 s in pass 2 (each file keeps its 4-5 base generations and drops
  the repeats).
* **Effort.** 2-3 hours.
* **Fidelity risk: low.** The Fuse stage is deterministic and covered on its own by `fuse`, `e2e` and `pipeline`.
  The DiamondSoul tests check the DiamondSoul layer on top of a known Fuse output, which is what they actually
  assert.

### P4. A V8 code cache for the Fuse bundle

* **How.** Add an optional `compile(source)` hook to `instantiateFuse` / `createFuseEngine`. The browser keeps
  `new Function`. Node tests pass a compiler that does:

  ```js
  new vm.Script(
    `(function(<shadowed names>){${text}\n})\n//# fuse-instance-${String(n).padStart(8, '0')}`,
    { cachedData },
  ).runInThisContext()
  ```

  * Pad the counter to a fixed width. V8 checks the source length before it accepts a cache, so the counter must
    keep the same width.
  * Produce the cache with `script.createCachedData()` after the first evaluation, so that it also holds the
    lazily compiled functions.
  * Store it as `node_modules/.cache/aos-fuse-v8/<bundle sha256>-<process.version>.bin` (2 MiB).
  * V8 rejects a stale cache by itself (`cachedDataRejected`), and the code then falls back to a normal compile.
  * The oracles can use the same trick through `dom.getInternalVMContext()` without changing the bundle text, but
    after P2 they rarely run.
* **Saving.** Measured 530 → 340 ms per instance. Over about 700 of our instances, about 130 s of CPU across both
  passes (about 15 % of `fuse.test.ts`).
* **Effort.** 2-4 hours, including re-running the six-run music check of FUSE-ENGINE.md §9.
  * Each instance still gets its own source and fresh SharedFunctionInfos, so the feedback should not be shared.
  * This has to be measured, not assumed.
* **Fidelity risk: none for outputs.** The bytecode is that of the same source, and the golden tests prove the
  bytes. The one real risk is speed (the megamorphic issue), and the §9 check covers it.

### P5. Scheduling: overlap the passes, and use 3 workers once P1 is in

* **How.**
  * Start pass 2 (`--maxWorkers=1 --minWorkers=1`, emulator files) at the same time as pass 1
    (`--maxWorkers=2 --minWorkers=1`), as two `vitest` processes. That is 3 lanes on 4 logical CPUs, and still at
    most one emulator. Give each pass its own `--reporter=json` file.
  * Pass 2 overwrites `node_modules/.vite/vitest/results.json` when it runs last. Vitest orders files
    longest-first from that file, so pass 1 now falls back to ordering by file size: `fuse.test.ts` (285 s)
    started at 889 s in the last run. Run both passes in one invocation with a workspace instead, or copy the
    results file per pass, so each pass keeps its own ordering.
  * After P1 no file peaks above about 1 GB. 3 workers for pass 1 are safe on an otherwise idle machine; keep 2
    when another workflow is running.
* **Saving.** About 16 min of wall time (the passes overlap). Up to 1.4× more on pass 1 with 3 workers.
* **Effort.** 15 minutes in the run script.
* **Fidelity risk: none.**

### P6. Tiers and affected-file selection

* **How.** One variable, `AOS_TEST_TIER=quick|full|exhaustive`, read by a small `tests/tier.ts` that sets every
  sample size from one place. Today the knobs are scattered:
  * `E2E_RANDOM` and `RELINK_FUZZ` can go up or down;
  * `QOL_FUZZ` can only go up, except for the 500-case test;
  * `FUSE_FULL` is a switch.

  | Tier | Contents | When | Expected wall (2 workers) |
  |---|---|---|---|
  | quick | every test without a ROM, plus a fixed sample per ROM category: 1 seed per combined preset, `E2E_RANDOM=3`, 50 QoL cases, 5 relink sets, 1 run per Fuse preset, every 3rd option config, no emulator | every change | **about 2 min** (no ROM today: about 2.5 min, because the QoL synthetic suites take about 100 s even without a ROM; about 1.8 min after P1) |
  | full | today's defaults, with the oracle cache | before a hand-off | about 8-9 min for pass 1 after P1-P4 |
  | exhaustive | `FUSE_FULL=1`, `QOL_FUZZ=5000`, larger e2e and relink loops, `ORACLE_CACHE=verify` | nightly | as long as it takes |

  * For the quick tier, add `tools/test-affected.mjs`. The project is not a git repository, so `vitest --changed`
    does not work. Instead the script hashes the source files against a stamp file and calls
    `vitest related --run <changed files>`, which walks the import graph and needs no git.
  * Some dependencies are invisible to the import graph and need a fixed map:

    | Changed path | Tests to run |
    |---|---|
    | `vendor/**`, `research/**` | all |
    | `tools/re/**` | the oracle files |
    | `src-asm/**`, `tools/build-diamond.mjs` | `diamond-templates` and that mod's file |
    | `tools/emu/**` | the emulator files |
    | `docs/re/golden/**` | `fuse`, `qol`, `qol-fuse`, `e2e`, `palette`, `pipeline` |
    | `docs/DIAMONDSOUL*.md` | `diamond-framework` (it checks the docs list every parameter) |

* **Saving.** The everyday loop goes from about 36 min to about 2 min. The full tier still runs before every
  hand-off.
* **Effort.** About half a day.
* **Fidelity risk: medium for the quick tier on its own.** It samples, and the import graph can miss a
  dependency. It has no risk as long as the full tier stays mandatory before a hand-off and the exhaustive tier
  runs nightly.

### P7. Reuse emulator verdicts for unchanged ROM bytes (suite side; the emulator itself is covered in the emulator notes)

* **How.** The emulator cases build their ROMs in the test, then run a smoke script. Cache the smoke report under
  a sha256 of:
  * the ROM bytes and their sidecar JSON;
  * the smoke script and the libraries it imports;
  * `tools/emu/run.mjs`;
  * the `aos-runner.exe` sha256;
  * the arguments.

  On a hit the test asserts on the cached report, with the same assertions as today. A change to a mod changes
  its ROM bytes, so only the affected emulator cases run again, plus `diamond-all`.
* **Saving.** Pass 2 is 745 s of emulator time. On a run that changes one mod, roughly 70-90 % of it is skipped.
* **Effort.** About half a day. First check determinism once: same ROM and script, two runs, identical reports.
* **Fidelity risk: low.** It holds if the runner is deterministic, and `ORACLE_CACHE=verify`-style nightly runs
  catch drift.

### P8. Small items (each under 1 % of the run)

* Pass `identity` (memoized per input buffer) to `generateCombined` in `e2e`, `pipeline` and `palette`: about 12 s.
* In `pipeline.test.ts`, replace the 6 real-ROM cases that repeat e2e with other seeds, or move their extra
  assertions into e2e. This saves about 50 s of our generations, or the same time buys more coverage.
* `qol-fuse` `beforeAll`: generate the 9 Fuse outputs with our engine. The golden sha1 check proves they are the
  original's bytes, so this is equivalent. Saves about 15 s, or let P2 cover it.
* `fuse-headless` `direct`: create one `new JSDOM('').window.DOMParser` per process instead of one per call. The
  XML parser is stateless.
* Cache `build-diamond --check` by a hash of `src-asm/**` and the assembler (12 s).

### Considered and rejected

* **Reusing one jsdom window or one Fuse instance for several generations.** Fuse's Scala.js singletons and
  identity-hash counter are per instance (FUSE-ENGINE.md §6). A second click on the same page is not the same
  computation as a first one, and the golden outputs are first-click outputs.
* **A V8 startup snapshot of an evaluated instance** (`node --build-snapshot`). It yields one fresh instance per
  process. Process start, heap deserialization and passing 8 MiB over IPC cost about as much as the 340 ms code
  cache path, and add complexity.
* **`pool: 'threads'` or `isolate: false`.** At most about 30-40 s (worker start 19 s, collect 36 s, about 22 s of
  per-file engine setup), with a real risk of leaking state between files: module-level oracle environments,
  `Error.stackTraceLimit`, environment variables. Worth trying only for the plain unit files, if at all.
* **Running ours and the oracle concurrently in worker threads inside one test.** The cores are already busy with
  2-3 workers, so there is no net gain on this machine.

## 3. Projected timings

These are estimates built from the measured unit costs. The cache figures assume a warm cache (warmed by the
previous full or nightly run).

| Step | Pass 1 summed | Pass 1 wall (2 workers) | Pass 2 wall | Full run wall |
|---|---|---|---|---|
| Today | 2113 s | 19.6 min | about 16 min | about 36 min (one pass after the other) |
| + P1 (QoL harness) | about 1780 s | about 15 min, less variance | about 16 min | about 31 min |
| + P5 (overlap; 3 workers when idle) | | about 11-15 min | about 16 min | **about 16 min** |
| + P2 (oracle cache) | about 1130 s | about 9.5 min | about 16 min | about 16 min (pass 2 is now the long pole) |
| + P3, P4 | about 950 s | about 8 min | about 13.5 min | about 13.5 min |
| + P7 (one mod changed) | | about 8 min | about 3-5 min | **about 8 min** |
| Quick tier (P6) | | | | **about 2 min** |

## 4. Suggested order

1. **P1 and P5:** under an hour, no fidelity risk; they remove the memory pressure and overlap the passes. Measure
   one full run after them.
2. **P2:** start with `fuse-headless` (e2e and rebase), then `relink-oracle`. Run once with `ORACLE_CACHE=verify`
   to prove that hits equal live runs.
3. **P6:** the quick tier, plus `test-affected.mjs`.
4. **P3 and P4:** P4 together with the six-run music check.
5. **P7:** in coordination with the emulator speed-up work.

## 5. Caveats

* Every timing was taken while another workflow was running vitest and the emulator on the same 4-CPU / 8 GB
  machine.
* The relink-oracle share (P2) and the instance count (F4) are estimates from per-test times and test counts, not
  from instrumentation.
* The 4+ GB retention in F2 is calculated from the measured 9 MiB per call and the case counts, not observed as
  peak RSS in a vitest run.

## 6. Measurement scripts and raw output

All scripts are throwaway, read-only on the ROM (`AOS_ROM`), and each finishes in under 25 s:

* `node tools/speedup/suite-bench-fuse-eval.cjs 3`: one Fuse instance, with `new Function` against `vm.Script`,
  with and without `cachedData`.
* `AOS_ROM=... node --expose-gc tools/speedup/suite-bench-oracles.cjs 8 2`:
  * sha1, copy and compare costs;
  * the QoL oracle environment, its CRC32, its patch, and the memory it keeps;
  * the Fuse oracle `direct` and `ui`.
* `AOS_ROM=... node --expose-gc tools/speedup/suite-bench-qol-memo.cjs 8`: the QoL oracle with the CRC32 memo and
  the clearing; checks that the output is identical.
* `AOS_ROM=... node node_modules/vite-node/vite-node.mjs tools/speedup/suite-bench-ours.ts`: `createFuseEngine`,
  `identifyRom`, `fuse.generate`, `qol.patch`, `generateCombined`.

The raw outputs and the profiling helpers (`groups.cjs` for durations by describe block, `classify.cjs` for
durations by cost category, both run on a vitest JSON report) are in the session scratchpad folder
`speedup-suite/`. The profile in section 1 comes from the `r2-fix` run's `suite-pass1.json` and `suite-pass2.log`.
