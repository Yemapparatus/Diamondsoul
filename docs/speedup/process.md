# The test process of the agent workflows: profile and a leaner standard procedure

Status: analysis only (2026-10-20). Nothing in `src/`, `tests/`, `tools/emu/`, `tools/re/`, `vite.config.ts` or
`package.json` was changed. The throwaway scripts are `tools/speedup/process-*.mjs` (section 7).

This note is about how the agents use the tests: who runs what, how often, side by side with whom, and what they
build again. The two companion notes cover the inside of each tool:

* `docs/speedup/suite.md` covers the vitest suite. Its proposals are numbered **P1-P8**.
* `docs/speedup/emu.md` covers the emulator harness. Its proposals are numbered **#1-#8**.

The proposals here are numbered **Q1-Q10**. They are meant to be combined with the other two notes.

## 0. Summary

**Today.** The DiamondSoul work so far ran in 7 rounds. A round is parallel implementers, then one or two verifiers,
then a fixer.

* The rounds ran the complete vitest suite **18 times**, about 2.6 times per round. The 13 runs with a known
  duration took **5.2 h** in total, 24 min on average and up to 43 min.
* In round 7, the last complete one, vitest ran for about **123 min** across 5 agents. That is 46-61 % of the
  wall time of the agents that ran the suite.
* The verifier and the fixer run one after the other at the end of a round. Their test time alone was about 62 min,
  half of the round's tail.

**Most of the waste is in how the runs are organised, not in the tools.** Measured:

| # | Loss | Evidence | Size |
|---|---|---|---|
| L1 | The full suite runs in **two passes, one after the other**: files without the emulator on 2 workers, then the emulator files on 1 worker, "so only one emulator runs at a time" | r2-fix: 1175 s + 1071 s = **37.4 min**. r6-retest, one pass on 2 workers: **20.6 min** | +17 min per full run |
| L2 | **Agents run their suites at the same time** on 2 cores / 4 threads | the same 7 heavy files took **2.1× as long** (1.6-3.1× per file) while two implementers' vitest runs overlapped | the runs gain no throughput, and the memory risk doubles |
| L3 | **Out-of-memory crashes, then reruns** | 5 incidents in the logs. Round 5's fix: a 958 s run lost 7 files, then **1363 s** of reruns. Round 7's verifier lost a run of about 12 min | about 15-25 min whenever it happens |
| L4 | **Full runs for changes that cannot affect most of the suite** | the files that compare with the original tools (Fuse, QoL, relink, e2e) are **50-54 %** of a full run's file time, but a DiamondSoul-only change cannot move them. The emulator tests of mods whose ROM bytes did not change took about 400-480 s of the round-7 fixer's run | about half of every full run after a DiamondSoul-only change |
| L5 | **Coordination churn on a shared working tree** | `layout.json`'s full text is hashed into every template, so 12 of 28 reports since round 2 rebuilt all 16 templates (bytes unchanged), and 2 agents skipped needed `layout.json` edits to avoid it. At least 11 reports had test failures caused by another agent's unfinished edit | re-diagnosis and reruns in almost every round |

**What is cheap (measured, so not worth optimizing for time):**

* Rebuilding all templates takes **6.9 s**. The hash-only check takes 0.3 s.
* Building a test ROM takes **1.2-1.6 s**, plus about **6 s** once per script to start Vite and load the modules.
  The DiamondSoul stage alone takes **55-65 ms**.
* ROM builds are deterministic. The same settings gave the same bytes twice. The round-7 fixer rebuilt the
  verifier's pre-fix ROMs and got the identical CRCs `6b5304f1` / `0fcb9b61`.

A shared ROM build cache therefore saves only seconds. Its real value is as the key that lets verifiers and fixers
reuse earlier emulator verdicts (Q6).

**The proposal in one paragraph.** Use four standard commands with fixed rules (Q1, Q2):

* quick, about 1-3 min;
* mod, about 5-8 min;
* full, one pass, 20.6 min today;
* matrix, for the emulator matrices.

Add a machine-wide slot lock so that parallel agents queue instead of thrashing (Q3; a working prototype is
included). Use a code-state stamp with a rule map instead of git to select what a change affects (Q5). Index ROMs
and verdicts by content hash, so that the verifier and the fixer reuse instead of rebuilding and replaying (Q6). Hash
templates per module (Q7).

With process changes alone, round 7's 123 min of vitest becomes about **83 min**, and the verify-and-fix tail goes
from 62 to about **42 min**. Together with the suite note's P1, P5 and P7, the totals are about **45-50 min** and
**20-25 min** (section 4).

## 1. Sources and caveats

* **Build reports.** `docs/diamond-build-reports/*.md` covers 42 reports in rounds 1 (`framework` ... `fix`) to 7
  (`r7-*`). The report files' modification times group them into rounds.
* **vitest logs and JSON reports** in the workflow's scratchpad. `tools/speedup/process-timeline.mjs` found 49
  vitest invocations with a summary line. Many agent runs were not logged, so every count of runs and minutes here
  is a lower bound.
* **Light measurements, taken while the DiamondSoul play-test round 2 workflow was active:**
  * `build-diamond --check` and `--check-hashes`;
  * `tsc --noEmit`;
  * `ds-alloc-check`;
  * one vitest run of 2 small files with 1 worker;
  * one ROM-build benchmark (3 ROMs, no emulator);
  * a memory snapshot.

  **No emulator was started and no full suite was run.**
* **Machine:** i5-7200U, **2 cores / 4 threads**, 8 GB RAM. C: had 9.1 GB free at measurement time. During round 5
  it was about 99 % full, and the page file could not grow.
* **Time zones.** Times of day are local (UTC-6), from the vitest "Start at" lines and the scratch files'
  modification times.

## 2. Profile

### 2.1 Full-suite runs per round

| Round | Reports | Full or near-full runs | Known wall time |
|---|---|---|---|
| 1, DiamondSoul build (2026-10-18/19) | framework, emulator, gym, 6 mod packages, integration, verify-1..3, fix | framework, integration, fix | 750 s, 1010 s, 842 s |
| 2 | r2-balore, r2-kaizo, r2-spike, r2-verify | balore, kaizo, verify | 1173 s, ?, ? |
| 3 | balore-together impl, verify1, verify2, fix | impl, verify2, fix | about 1020 s ("17 min"), 1535 s, 1258 s |
| 4 | r4 spike, impl, hp, verify1, verify2, fix | impl, verify2, fix | 1214 s, ?, ? |
| 5 | 5 implementers, verify1, verify2, fix | ruleset (crashed, then 3 groups), fix | ?, **2321 s** (958 s run + 1363 s of reruns after OOM) |
| 6 | r6-balore, r6-retest | retest | 1238 s (one pass, 2 workers) |
| 7 | 3 implementers, verify, fix | order-label (two passes), verify (crashed, then the rest), fix (two passes) | **2594 s**, about 1510 s, **2246 s** |

That makes 18 runs in 7 rounds. The 13 known runs add up to 18,711 s, or **5.2 h**, a mean of 24 min. The suite
grew from 26 to 52 files over these rounds, so the later runs are the representative ones. Most other agent runs
were targeted file lists, often with the emulator files included: 1-10 min each.

The rules agents followed were improvised and inconsistent:

* Some implementers skipped the full run: gym ("about 12 min, not run"), mod-twins, r4-hp ("about 21 minutes"),
  r5-julius ("about 22 minutes").
* Others ran it twice.
* Reports often add "the whole suite was not re-run end to end" after a late edit. These are r3-impl, integration
  and r2-balore.

### 2.2 Round 7 as a timeline

| Agent | Scratch activity | vitest (logged) | vitest wall | Share of the agent's span |
|---|---|---|---|---|
| weapon implementer | 15:16-16:37 | 4 targeted runs (16:12-16:33) | 891 s | 18 % |
| order-label implementer | 15:18-16:51 | a full run that crashed, then pass 1 (16:08-16:35, 1661 s) and pass 2 (16:35-16:51, 932 s) | 2594 s | **46 %** |
| speed implementer | 16:46-17:58 | 2 targeted runs logged (more listed in its report) | ≥ 151 s | |
| verifier | about 18:05-18:58 | a full run that crashed after 10 files (about 12 min), then the other 42 files (759 s) | about 1510 s | **about 51 %** |
| fixer | 19:06-20:07 | pass 1 (19:30-19:49, 1175 s) and pass 2 (19:49-20:07, 1071 s) | 2246 s | **61 %** |

Emulator script runs come on top:

* **Verifier:** about 18:20-18:56. These are its own plans on 4 new seeds, with `emu-*` and `mobs-*` logs.
* **Fixer:** about 10 min. It reproduced the verifier's failure on a rebuilt pre-fix ROM (3 min), ran a RAM
  smoke before and after, the after-fix plan, and the mobs check.
* **Implementers:** menu screenshots, smokes on the ruleset in both orders, and the label smokes.

### 2.3 L1: the two-pass schedule

Since round 7 a "complete suite" has been two vitest invocations, one after the other (`r2-fix/suite.sh`):

* the 39 files without the emulator, `--maxWorkers=2`;
* the 13 emulator files, `--maxWorkers=1`, "so only one emulator ran at a time".

| Run | Schedule | Files | Wall |
|---|---|---|---|
| r6-retest, `rt-tests/logs/full.log` (11:24, alone on the machine) | one pass, 2 workers, up to 2 emulators at once | 51 | **1238 s = 20.6 min** |
| r7 fixer, `r2-fix/suite-pass1.log` + `suite-pass2.log` | pass 1 (2 workers), then pass 2 (1 worker) | 52 | 1175 + 1071 = **2246 s = 37.4 min** |
| r7 order-label, `vitest-a.log` + `vitest-b.log` | the same, while another agent ran vitest | 52 | 1661 + 932 = **2593 s = 43.2 min** |

Pass 2 runs 13 files with about 1060 s of file time on a single lane. For 18 min one core does emulator work and
the other core is idle.

The goal of "at most one emulator" is legitimate when other workflows share the machine. It is better served by a
lock held by the runner itself (Q3) than by serializing the suite. Two emulators at once are fine on this CPU: the
emulator note measured 1.7-1.9× throughput (emu #6).

### 2.4 L2: contention between agents

At 16:08-16:35 the order-label implementer's pass 1 overlapped the weapon implementer's four vitest runs, which
include emulator tests. The same files, against the one-pass run that had the machine to itself:

| File | Alone (r6-retest) | With another agent's vitest (r7 order-label) | Factor |
|---|---|---|---|
| qol.test.ts | 296 s | 699 s | 2.4 |
| e2e.test.ts | 333 s | 734 s | 2.2 |
| fuse.test.ts | 198 s | 323 s | 1.6 |
| relink.test.ts | 130 s | 306 s | 2.4 |
| qol-fuse.test.ts | 97 s | 165 s | 1.7 |
| pipeline.test.ts | 74 s | 139 s | 1.9 |
| palette.test.ts | 34 s | 105 s | 3.1 |
| **Sum** | **1162 s** | **2471 s** | **2.1** |

Two suites with 2 workers each, plus emulator processes, on 4 hardware threads take about twice as long each.
Nothing is gained over running them one after the other. Memory is added on top, which leads to L3. The same holds
for the verifier, which ran its emulator plans (18:24-18:45) while its own 42-file rerun was going (18:46-18:58).

### 2.5 L3: memory and crashes

| Round | What happened | Cost |
|---|---|---|
| 1 (6 mod reports) | `diamond-framework.test.ts` ran its worker out of memory by diffing two 8 MiB arrays: a stale assertion exposed by another mod's change | each of 6 agents diagnosed the same crash on its own |
| 5, fix (`pt1-fix`) | the full run lost 7 files to "JavaScript heap out of memory" / "Worker exited unexpectedly"; C: was full, so the page file could not grow | 958 s run + **1363 s** of reruns (`vitest-rest1`, `-rest2`, `-qol`, `-qol-fuse`, `vq`, `vqf`; 3 of them crashed again) |
| 5, ruleset | the full suite crashed (worker out of memory; bash could not fork) | ran in 3 groups; fuse, qol, relink and palette were not re-run |
| 7, order-label | the first full run crashed in `diamond-framework` ("Worker exited unexpectedly") | restarted as two passes |
| 7, verifier | the full run crashed after 10 files | about 12 min, plus a 759 s rerun of the remaining 42 |

The root cause is in the suite note's F2. The QoL oracle keeps about 9 MiB per call, so `qol.test.ts` holds about
4.5 GB and `qol-fuse.test.ts` about 4.2 GB by their end. With 2 workers, both in one run, or another agent's suite
alongside, the machine pages or runs out of memory.

Memory snapshot taken during this analysis (the other workflow active, no test running):

| Item | Working set |
|---|---|
| Free physical memory | **3.75 GB of 8.05 GB** |
| Commit charge | 7.9 GB of a 11.7 GB limit (page file included) |
| Claude app and agents (13 processes) | 1.27 GB |
| svchost (76), browser, Defender, OBS and the rest | about 2.5-3 GB |

Peaks per test process:

| Process | Peak |
|---|---|
| vitest worker, ordinary files | 0.3-1 GB |
| `qol.test.ts` / `qol-fuse.test.ts` | about 4.5 / 4.2 GB (calculated in suite F2) |
| ROM-build script (Vite SSR + engines, 3 ROMs) | **253 MB** (measured) |
| aos-runner + Node driver | 23 + 36 MB (emu note) |

**Budget for test work: about 3.5 GB.** With the QoL harness as it is today, one QoL file alone can use all of it.

### 2.6 L4: what a full run spends, by kind of change

`tools/speedup/process-files.mjs` groups each file of a full run by what a change must touch for that file's result
to move. The "orig" group is the files that compare our engines with the original tools or golden hashes: `fuse`,
`qol`, `qol-fuse`, `e2e`, `relink`, `fuse-relink-rebase`, `core-originals` and `pipeline`. They prove
DiamondSoul-off identity at most; `diamond-pipeline` and `diamond-all` prove it for DiamondSoul.

| Group | Files | r7-fix run: file wall | Share | Emulator part | r6-retest run: share |
|---|---|---|---|---|---|
| orig | 8 | 1731 s | **54.1 %** | 0 | **50.5 %** |
| per-mod DiamondSoul files (`diamond-<mod>`) | 17 | 1061 s | 33.2 % | 686 s | 37.2 % |
| DiamondSoul shared (all, framework, templates, pipeline, review, ruleset, share, ui, card-*) | 10 | 129 s | 4.0 % | 36 s | 4.4 % |
| relink adapter | 3 | 93 s | 2.9 % | 31 s | 3.0 % |
| palette | 3 | 75 s | 2.4 % | 0 | 1.9 % |
| UI | 5 | 62 s | 1.9 % | 0 | 1.7 % |
| unit | 6 | 47 s | 1.5 % | 0 | 1.3 % |

Rounds 2-7 changed DiamondSoul code and docs almost exclusively. Every full run in them re-ran about 1200-1700 s of
"orig" file time that such a change cannot affect. Round 7's fixer was an exception: it also changed
`src/core/share.ts`, the link order default, which is shared code, so its full run was justified.

The 686 s of per-mod emulator time in that run fall into two parts:

* Only three files' emulator tests ran on ROMs that contain the changed module: `weaponPerKill` (105 s),
  `kaizoGraham`, whose final-form run uses the ruleset ROM (102 s), and `diamond-all` (36 s, in the shared group).
* The other **about 400-480 s** ran on ROMs whose bytes had not changed since the previous full run.
  `doubleBaloreTogether` mentions `weaponPerKill` too, hence the range.

### 2.7 ROM building (measured)

`tools/speedup/process-rombuild-bench.mjs` builds the combined preset "DiamondSoul" (seed 31337) the way
`ruleset-roms.mjs` does: a Vite SSR server, the project modules and the engines. It builds the production ROM twice,
then the gym test build. It times the DiamondSoul stage through a pass-through layer.

The other workflow was editing `enemySpeed` at the time, and the preset failed the allocation check with
`enemySpeed: write at 0x0850893C..0x0850893F is outside its allocation`. The measurement therefore leaves that mod
out (`--skip-mod enemySpeed`). See L5.

| Step | Time |
|---|---|
| Vite `createServer` | 0.3 s |
| `ssrLoadModule` of core, diamond, fuse, qol, relinkAdapter (transform) | **5.7 s** |
| `createFuseEngine` (bundle sha256 and base instance) / `createQolEngine` / `identifyRom` | 0.5 s / 0.03 s / 0.07 s |
| `generateCombined`, production | 1.2 s, 1.6 s (second run) |
| `generateCombined`, gym test build | 1.6 s |
| of which the DiamondSoul stage | **54-64 ms** |
| Process RSS | 73 → 253 MB |

* **Deterministic.** The production ROM built twice had identical bytes.
* **The Fuse+QoL baseline is shared.** The ROM handed to the DiamondSoul stage was byte-identical for the
  production build and the gym build. Every variant of a seed (production, gym, kaizo with or without the speed-up)
  recomputes about 1.2-1.5 s of Fuse+QoL work that a per-process memo would skip.
* A typical `*-roms.mjs` invocation costs about 6 s + about 1.5 s per ROM, so 10-40 s. The emulator note found
  ROM building to be about 1 % of the all-mods matrix (emu §3.1).

**Conclusion:** a disk cache of ROMs is not worth building for speed. Content hashes are worth computing, because
they make ROMs and verdicts reusable across agents (Q6).

### 2.8 L5a: templates and `layout.json`

| Command | Time |
|---|---|
| `node tools/build-diamond.mjs --check-hashes` | 0.3 s |
| `node tools/build-diamond.mjs --check` (16 modules, armips, 4 builds each, in memory) | **6.9 s** |
| `node tools/re/diamond/ds-alloc-check.mjs --rom` | 0.9 s |
| `npx tsc -p tsconfig.json --noEmit` | 27.6 s |

The CPU cost of a full template rebuild is negligible. The cost lies elsewhere:

* `sourceHash()` (`tools/build-diamond.mjs:199`) hashes the **full text** of `layout.json` into every module's
  `sourceSha256`. Any edit therefore rewrites all 16 template JSONs, descriptions included. This was live during
  this analysis: `layout.json` was saved at 20:28, and all 16 templates were rewritten at 20:29.
* **12 of the 28 reports from round 2 on** say they rebuilt every template because of this ("only sourceSha256
  changed").
* **r5-speed** found "11 stale templates [that] belong to other packages: another agent changed layout.json at
  03:28".
* **r5-balore and r5-speed** deliberately left `layout.json` descriptions and retired sites stale "because editing
  layout.json changes every template's source hash". The verifier then reported this as INT-4, and the fixer
  spent time on it.

`tools/speedup/process-template-deps.mjs` shows how little of `layout.json` each module actually depends on:

* The generated `ds_layout.inc` has 189 constants. Each module's sources plus the shared `inc/` reference **7-36
  of them (11.4 on average)**: its own slot, RAM, hook and sites, plus the global and core constants.
* Only three cross-module references exist. `chaosDvd` and `weaponPerKill` use `DS_RAM_GYM`, and
  `roomEffectsLabel` uses `DS_RAM_ROOMEFFECTS`.
* No macro in `inc/` builds constant names by concatenation, so a token scan finds every reference.

A per-module hash would make a typical `layout.json` edit invalidate 1-3 templates instead of 16 (Q7).

### 2.9 L5b: the shared working tree

All agents edit one directory. It is not a git repository, so nothing like `git stash` or a worktree is available.
A test run therefore sees whatever state the other agents' files are in at that moment.

| Report | What another agent's unfinished change did |
|---|---|
| integration | 3 failures "came from changes made while that run was going" |
| mod-chaos, -death-rooms, -speed, -swarms, -twins, -weapon | `diamond-framework` running out of memory, and the `diamond-templates` fixture overwriting `vendor/diamond/availability.json`; 5-6 agents each diagnosed the same two problems |
| r5-balore | 10 failures caused by the concurrently added deathPhase2 modules |
| r5-julius | 9 failures in `diamond-all`, same cause |
| r5-speed | shared-suite failures from juliusTwin, deathPhase2 and the layout change |
| r7-order-label | a `diamond-framework` failure from the weapon package's unfinished parameter |
| this analysis | the "DiamondSoul" preset failed its allocation check during the other workflow's enemySpeed edit (section 2.7) |

### 2.10 Work done twice across roles

* **ROMs built again from scratch by each role and each script.** Each `*-roms.mjs` starts its own Vite server (6 s)
  and runs Fuse again for every variant. Verifiers write their own ROM builders: `tools/verify/` holds 138 files in
  10 folders, and 9 of them start their own Vite server. ROMs and savestates are deleted at the end of every role.
* **Reproduction by rebuilding and replaying.** The round-7 fixer rebuilt the verifier's seed-1357924680 ROMs and
  got identical CRCs. It then re-ran the verifier's plan for 3 min to see the same failure the verifier's JSON
  already contained. Rounds 3, 4 and 5 show the same pattern (`smoke-dbt-*`, `explore-*` in `pt1-fix`).
* **Emulator tests on unchanged ROM bytes in every full run.** In round 7 the 13 emulator files ran 3 times: order-
  label, verifier and fixer. That is about 3 × 11-12 min. Most of them ran on mods whose ROM bytes were unchanged
  since the previous run (section 2.6).
* **Implementer smoke plus the same scenario in vitest.** For example, the weapon implementer ran the ruleset smokes
  in both orders, then the vitest emulator regression on a ruleset ROM.

### 2.11 Small fixed costs per invocation (for the quick tier)

* A vitest run of 2 small files with 1 worker takes **17.4 s** of wall time. Of that, 12.0 s is vitest's own time
  (transform 1.6 s, collect 4.6 s, tests 5.2 s), and the rest is `npx` and Node startup.
* `tsc` takes 27.6 s.
* Computing a code-state fingerprint over every input of the tests takes **0.7-1.1 s** (562 files, 46 MiB;
  `process-statehash.mjs`).

A quick tier of tsc, the template and allocation checks and a selected vitest run can therefore finish in about
1-3 min.

## 3. Proposals

Each proposal lists the expected saving, the effort and the fidelity risk, meaning whether it weakens what the tests
prove.

### Q1. Four canonical commands

These are proposed `package.json` scripts. They were not added, because `package.json` is out of scope here.

| Command | Contents | Expected wall today | After suite P1/P5/P7 and emu #1-#4 |
|---|---|---|---|
| `npm run check:quick` | `tsc --noEmit` alongside vitest on the selected files (Q5) with the emulator off and the quick sample sizes of suite P6; `build-diamond --check-hashes`, or `--check` when `src-asm/**` or `layout.json` changed (7 s); `ds-alloc-check` (1 s) | **1-3 min** | 1-2 min |
| `npm run check:mod -- <mod>[,<mod>]` | each mod's `tests/diamond-<mod>*.test.ts` with the emulator on; the DiamondSoul shared files, `diamond-all`'s emulator block included; `diamond-pipeline` (DiamondSoul-off identity); the mod's smoke script at the quick tier (emu #5) | **5-8 min** per mod | 3-5 min |
| `npm run check:full` | the whole suite in **one pass** (`--maxWorkers=2 --minWorkers=1`; `--maxWorkers` alone errors in this vitest, see r7-r2-speed), or the two passes concurrently (suite P5); emulator concurrency bounded by Q3, not by the schedule; JSON report; writes a green stamp (Q5) | **20.6 min** (measured, r6-retest) | about 13-16 min; about 8 min when one mod changed (suite §3) |
| `npm run check:matrix -- [--mods a,b] [--tier quick\|full]` | emulator matrices: `diamond-all-smoke`, `ruleset-smoke` on 1 seed (quick) or 3 (full), and per-mod smokes; skips (ROM, script, args) triples with a cached verdict (Q6) | all-mods 7.6 min, ruleset 4.5 min per seed (emu §3) | about 2.5-4.5 min, about 2.3 min per seed (emu §0) |

Every command:

* holds slots under Q3;
* writes a JSON result with the code-state hash, duration, and passed and failed files to one shared place
  (`<scratch>/check-results/`);
* prints one summary line that reports can quote.

A report's "Tests" section is then one line per check. It also gives future profiling the data this analysis had to
reconstruct from incomplete logs.

* **Saving:** this is the base for Q2-Q6. On its own it removes the 17 min of L1 from every full run (one pass).
* **Effort:** half a day for the scripts. Q5 is needed for the selection.
* **Fidelity risk: none.** The full command runs exactly today's tests.

### Q2. Who runs what, and when

| Role | Inner loop | Before hand-off | Full check | Emulator matrices |
|---|---|---|---|---|
| Implementer | `check:quick` after each change | `check:mod` for every mod it touched | **only if** the change touched the "orig" or "all" areas (Q5 table): `src/core/**` outside `src/core/diamond/`, `src/engines/{fuse,qol,relink,palette}/**`, `vendor/**`, `tools/re/**`, test helpers, `vite.config.ts`, the lockfile | its own mod's smoke at the full tier; `diamond-all` at the quick tier |
| Integrator or verifier | | | **one `check:full`** on the integrated state, at the start of the verification | reuses the implementers' verdicts by hash (Q6); spends its emulator time on **new** seeds, plans and adversarial cases; leaves repro bundles (Q6) for every finding |
| Fixer | `check:quick`; reproduces from the verifier's bundle | `check:mod` for every mod touched | **one `check:full`** at the end of the round, with verdict reuse | only the failing plans plus the touched mods' smokes |

Rules that settle the recurring questions in the reports:

* **An edit after a green full check:**
  * docs only: nothing, except `diamond-framework` when `docs/DIAMONDSOUL*.md` changed;
  * test files only: those files;
  * anything else: `check:quick` plus `check:mod` for the touched mods.

  The full check is not repeated unless the edit touched the "orig" or "all" areas. Reports that say "the whole
  suite was not re-run end to end" (integration, r2-balore, r3-impl) then simply follow the rule.
* **At most one `check:full` runs on the machine at a time** (Q3). Implementers do not run it in parallel.
* **A failure in a file another agent owns:**
  1. check the shared known-failures list (`<scratch>/check-results/known.json`: file, test name, owner, cause);
  2. add to it if the failure is new;
  3. do not re-diagnose it.

  In round 1 this would have saved 5-6 agents from diagnosing the same two shared-test problems.
* **The round ends with exactly one green `check:full`** and its stamp. The next round starts from that stamp.

**Saving per round.** Full runs go from about 2.6 to 2 per round, at 20.6 min each instead of 24-43 min. That is
about 62 min down to about 41 min per round with process changes alone (section 4).

**Fidelity risk: low.** Every round still ends with the complete suite on the final state. Implementers lose their
own full run only when their change is confined to DiamondSoul paths, which the full checks of the verifier and the
round's end cover anyway.

### Q3. A machine-wide slot lock for test work, sized to 4 threads and 8 GB

Prototype: `tools/speedup/process-slot.mjs`. It is a counting semaphore over exclusive lock files in
`%TEMP%\aos-slots`, so it needs no daemon. It has all-or-nothing acquisition, so two heavy runs cannot each hold
half the slots. A slot whose owner PID died is reclaimed. `--status` lists the holders.

Tested here: two jobs of weight 2 and one of weight 1, on a capacity of 3. The weight-1 job ran beside the first
weight-2 job, and the second weight-2 job waited until the slots were free.

| Pool | Capacity | Holders (weight) |
|---|---|---|
| `cpu` | **3** (4 threads; one left for the agents, the app and the user) | `check:full` 2; `check:mod` 2; `check:quick` 1; `tsc` 1; a ROM-build script 1 |
| `emu` | **1** while other workflows share the machine, **2** otherwise (emu #6: 1.7-1.9× throughput with 2 runners) | each `aos-runner` process: acquired in `tools/emu/run.mjs` before spawning and released on exit, so vitest workers, smoke scripts and every agent share one limit |
| `mem` | **1** until suite P1 lands | `qol.test.ts` and `qol-fuse.test.ts` (about 4.5 GB each), via a small `beforeAll` / `afterAll` in those files or by running them as a separate step of `check:full` |

The memory budget behind the numbers: about 3.5 GB is free for tests (section 2.5). One full run with 2 workers
outside the QoL files peaks at about 2 GB. A ROM build takes 0.25 GB and a runner 0.06 GB. Two full runs at once,
or a QoL file next to anything heavy, do not fit.

Also check C: before a full run. Below 10 GB free, the page file cannot grow; that was round 5's crash. Clear the
scratch ROMs, savestates and `AOS_EMU_OUT` folders first. They are kept per role today, for example 118 MB in round
3's fix and 69 MB in round 5's verify1.

* **Saving.** L2: agents queue for minutes instead of running 2.1× slower for the whole run. L3: the crash-and-rerun
  cost goes away. That cost was 15-25 min each time, and it hit 2 of the 3 rounds with logs (rounds 5 and 7). The
  per-agent wall time does not grow, because a queued agent keeps editing.
* **Effort.** About 2 h: the script exists; it still needs wiring into `run.mjs`, the check commands and the two QoL
  files.
* **Fidelity risk: none.**

### Q4. One pass for the full suite

This is part of Q1, listed separately because it is the single largest item.

Run the 52 files as one vitest invocation with 2 workers, as r6-retest did. The emulator limit comes from Q3's `emu`
pool, not from a second pass. Alternatively, run both passes at the same time as two processes (suite P5). With
emu=1, a worker that reaches an emulator test while the other holds the runner waits for it. With 13 of 52 files
on the emulator, these waits are short against 17 min of idle core.

* **Saving: 2246 s → 1238 s measured, about 17 min per full run.** Round 7 had 3 such runs.
* **Effort:** 15 min.
* **Fidelity risk: none.**

### Q5. A code-state stamp and a rule map instead of git

There is no git, so `vitest --changed` is unavailable. `vitest related` follows the import graph, but almost every
test imports `src/core/index.ts`, so a DiamondSoul change would select nearly everything.

Prototype: `tools/speedup/process-statehash.mjs`.

* It hashes every test input in 0.7-1.1 s: `src`, `src-asm`, `tests`, `tools` (without `node_modules`),
  `vendor`, `vendor-stub`, `docs/re/golden`, the config files, the lockfile and `aos-runner.exe`.
* It assigns each file to an area and writes a stamp.
* `--diff <stamp>` prints the changed files and areas, and the selection the rule map below gives.

The demo against a stamp taken 10 minutes earlier found the other workflow's edit to
`tools/emu/scripts/enemySpeed-roms.mjs` (area `emu`).

| Changed area (first match wins) | `check:quick` / `check:mod` select | `check:matrix` selects |
|---|---|---|
| `mod:<id>`: `src-asm/diamond/<id>/**`, `src/engines/diamond/mods/<id>*.ts`, `templates/<id>.json` | `tests/diamond-<id>*.test.ts` plus the DiamondSoul shared files | `<id>`'s smoke; `diamond-all` on the ROMs whose sha256 changed |
| `ds-core`: `src-asm/diamond/{core,inc}/**`, the engine, template, layout and rng modules, `layout.json` | all `tests/diamond-*` | `diamond-all` (all 8 ROMs) and ruleset on 1 seed |
| `ds-settings`: `src/core/diamond/**` (settings, codec, registry, presets) | the DiamondSoul shared files, `core*`, `diamond-ruleset`, `diamond-share` | ruleset boot, if the presets changed |
| `ds-relink`: `src/engines/diamond/relinkAdapter/**` | `diamond-relinkAdapter*`, `diamond-kaizoGraham*` | kaizo smoke |
| `ui`: `src/app/**` | `ui*`, `diamond-ui`, `diamond-card-*`, `palette-ui` | |
| `orig`: `src/core/**` outside `src/core/diamond/`, `src/engines/{fuse,qol,relink,palette}/**`, `vendor/**`, `tools/re/**`, `docs/re/golden/**` | **`check:full`** | the ROMs whose sha256 changed |
| `emu`: `tools/emu/**`, `aos-runner.exe` | the emulator files whose scripts import the changed file | the changed scripts' matrices |
| `test:<file>` | that file | |
| test helpers, `vite.config.ts`, `package-lock.json`, `tsconfig.json` | **`check:full`** | |

Two DiamondSoul dependencies are invisible to this file-level map:

* `docs/DIAMONDSOUL*.md`: `diamond-framework` checks that every parameter is documented.
* The cross-module RAM references of section 2.8: `chaosDvd` and `weaponPerKill` use the gym's RAM, and
  `roomEffectsLabel` uses roomEffects' RAM.

Both belong in the map as fixed extras.

**Optional:** a local git repository with no remote (git 2.49 is installed) gives the same diff, with no stamp
files, plus per-agent worktrees (Q8). That is the user's decision; the stamp needs no change of habits.

* **Saving.** The DiamondSoul-only case skips the "orig" group, **50-54 % of a full run's file time**. The everyday
  loop goes from a targeted 2-10 min run, or a 20-40 min full run, to `check:quick` in 1-3 min.
* **Effort:** half a day, together with suite P6.
* **Fidelity risk: medium for the selection alone.** A wrong entry in the map misses a dependency. It is low under
  Q2, because the round always ends with a full check, and `ds-core` and `orig` fall back to wide or full selections.

### Q6. Content-addressed artifacts: one ROM and verdict index for all roles

* **Manifest.** Every `*-roms.mjs` and every in-test ROM build appends one line to `<cache>/rom-index.jsonl`:
  `{romSha256, settings (canonical JSON), cleanRomSha, codeState (Q5 areas: orig, ds-core, mod ids), path, sidecar}`.
  The cache directory needs a **short path**, for example `%TEMP%\aos-cache`. Long scratch paths already broke
  `CreateProcess` and `mkdtemp` (emulator.md, r2-verify, emu §1).

  ROMs are kept for the round with an LRU cap, for example 2 GB, and deleted at round end as today. They derive
  from the user's ROM, so they never go into `docs/`.
* **Verdicts.** Each smoke or emulator test result is stored under
  `sha256(ROM bytes) + sha256(script and its imports + run.mjs + aos-runner.exe) + args + tier`. This is suite P7
  seen from the process side, and emu #3/#7 cache the boot and fight-start states under the same ROM key.

  A layout-text or template-metadata change does not change ROM bytes. In this engine `sourceSha256` never reaches
  the ROM, so the verdicts survive the L5 churn.
* **Verifier.** It reads the implementers' index. For each ROM it doubts, it rebuilds the ROM from the recorded
  settings (about 1.5 s) and compares the sha256. That independence check is cheap. It then spends its emulator
  budget on new seeds and plans, which is where round 7's verifier found the real bugs, instead of replaying the
  implementers' matrices.
* **Repro bundle.** For every finding the verifier keeps: the ROM sha, the sidecar, a savestate a few hundred frames
  before the failure (savestates take 2-4 ms, emu §2) and the exact command. The fixer loads the state and sees the
  failure in seconds. In round 7 that replaced rebuilding plus a 3 min replay.
* **ROM building.** Inside one script, memoize the Fuse+QoL baseline per (Fuse settings, seed, QoL settings,
  order). The DiamondSoul stage runs last on it, and section 2.7 showed the baseline is identical across the
  variants. That saves about 1.2-1.5 s per extra variant. A cross-process ROM cache is **not** recommended: it would
  save about 6 s plus 1.5 s per ROM, and needs invalidation rules.

* **Saving.** Per round: the fixer's replays (about 3-5 min); the verifier's re-runs of implementer scenarios; the
  emulator tests of unchanged mods in the second and third full runs. That is 60-90 % of the 686 s per run: about
  400-480 s in the round-7 fixer's run (section 2.6, and suite P7). Together with Q2, about 15-25 min per round.
* **Effort:** 1 day, including P7. Check determinism once: same ROM and script, two runs, identical report.
* **Fidelity risk: low.** It relies on deterministic builds (shown above) and a deterministic emulator: the same
  control frame 4112 on every boot (emu §2). A periodic run with the cache disabled catches drift.

### Q7. Per-module template hashing, plus a content hash

* Replace the raw `layout.json` text in `sourceHash()` with the module's slice of the generated layout constants:
  the 7-36 names its sources and `inc/` actually reference (section 2.8). A per-module token scan finds them, and
  no macro concatenates names.
* `--check` still compares the bytes of a fresh build (6.9 s) and still runs in `check:quick` whenever `src-asm/**`
  or `layout.json` changed, so a reference the scan missed cannot hide a stale template.
* Add `contentSha256` to each template JSON: a hash of the templates, holes, symbols, expect and sites, without the
  metadata. Use it, not `sourceSha256`, as the key for any selection or cache.
* **Saving:**
  * A description edit invalidates nothing.
  * A new slot or site for one mod invalidates that mod and at most two neighbours (gym and roomEffects RAM users),
    not 16.
  * No more "11 stale templates from another agent", and no more deferred `layout.json` edits that turn into
    verifier findings (INT-4 in round 5).
  * CPU time is unchanged (7 s); the saving is churn and reruns.
* **Effort:** 2-3 h in `tools/build-diamond.mjs`, plus updating `diamond-templates.test.ts`.
* **Fidelity risk: none.** Byte equality is still checked.

### Q8. Test against a consistent snapshot, not the live shared tree

`check:mod` and `check:full` copy the test inputs into a snapshot directory. That is about 10 MB: `src`, `src-asm`,
`tests`, `tools` without `node_modules`, `vendor`, `vendor-stub`, the config files and `docs/re/golden`. It takes
1-2 s. `node_modules`, `.tools` and `research` are attached as directory junctions, read-only. The run then happens
there under a short path, for example `%TEMP%\aos-snap\<state hash>`. The stamp hash names the snapshot, so a second
run of the same state reuses it.

* Results then belong to exactly one code state. Another agent's unfinished edit can neither fail nor pass your run
  (section 2.9: at least 11 reports).
* The agent can keep editing while its 20-min run goes on.
* A local git repository with worktrees (Q5) achieves the same and more.

* **Saving.** The re-diagnosis and reruns of section 2.9, roughly 5-15 min per affected agent. It also makes Q6's
  verdicts exact.
* **Effort:** half a day. Paths are computed relative to the files (`REPO = path.resolve(HERE, ...)`), which works
  in a copy. Check the scripts that write into the repository; the `availability.json` fixture bug of round 1 was
  one.
* **Fidelity risk: none.** It removes a source of false failures.

### Q9. Fewer agents testing at once: schedule the round around the tests

The machine has 2 cores. Three implementers in parallel are fine for editing and thinking. Their test runs should
queue through Q3, and the workflow script should not start more than 3 agents.

The suite and the emulator take about half of each agent's time (section 2.2). So adding a fourth or fifth
concurrent agent mainly adds queueing and memory pressure, not throughput. Round 5 had 5 implementers plus
verifiers: 4 of the 5 implementers had results polluted by the others, and one could not run the suite at all.

Make the verifier start only when every implementer has finished. In round 7 the verifier began with a full run on a
moving target that crashed.

* **Saving:** included in Q3, plus fewer integration surprises.
* **Effort:** a setting in the workflow scripts.
* **Fidelity risk: none.**

### Q10. Report and log hygiene

* Always write `--reporter=json`, and give every vitest call a log. Many runs in this analysis left no trace, so all
  totals here are lower bounds.
* Report checks as `check:<tier> state=<hash> result wall` lines, not prose.
* Keep one known-failures file per round (Q2).
* Delete ROMs, savestates and `vt-emu` folders at the end of each role. Montages and JSON can stay; they are small.

**Effort:** minutes, once the Q1 commands exist.

## 4. Projected effect on round 7

Round 7 is used as the reference because it has the most complete logs. Process-only means Q1-Q5 and Q9, with
today's suite and emulator.

| Agent | Today (vitest) | Process-only | Plus suite P1, P5, P7 and Q6 |
|---|---|---|---|
| weapon implementer (DiamondSoul-only change) | 15 min (targeted runs, overlapping order-label) | about 12 min (`check:quick` ×3 + `check:mod`) | about 8 min |
| order-label implementer (changed `pipeline.ts`, so "orig") | 43 min (two passes, contended) | 21 min (one pass, alone) | about 13 min |
| speed implementer | ≥ 3 min | about 8 min (`check:mod` for enemySpeed and grahamSpeed) | about 5 min |
| verifier | about 25 min (crash plus rest) | 21 min (one pass, no crash) | about 10-13 min (unchanged mods' emulator verdicts reused) |
| fixer (changed weaponPerKill and `src/core/share.ts`, so full) | 37 min (two passes) | 21 min | about 8-10 min |
| **Total vitest** | **about 123 min** | **about 83 min** | **about 45-50 min** |
| **Verify-and-fix tail** (critical path) | **about 62 min** | **about 42 min** | **about 20-25 min** |

Emulator scripts come on top. The fixer's about 10 min drops to about 6 with repro bundles. The verifier's about 35
min of new-seed plans stays as coverage; emu #1-#4 roughly halve it.

Rounds of the round-5 type, with an out-of-memory crash and reruns, gain another 15-25 min through Q3.

All figures are estimates from measured unit costs and logged durations, ±25 %. The logs were taken on a shared,
busy machine.

## 5. Suggested order

1. **Q4 and Q3**, about 2-3 h. Use one pass with the `emu` pool in `run.mjs`, put the two QoL files in the `mem`
   pool, and check the disk-space floor. This takes out L1, L2 and L3, the three largest and most certain items, with
   no fidelity risk. Combine it with suite P1 (the QoL harness), which removes the memory spikes at the source.
2. **Q1 and Q2:** the four commands, the role table, the known-failures file and the one-line results. Put the rules
   into the workflow scripts' agent instructions.
3. **Q7:** per-module template hashes and `contentSha256`.
4. **Q5 and Q6** together with suite P6 and P7: stamp, rule map, ROM and verdict index, repro bundles.
5. **Q8:** snapshot runs, or the local git repository if the user wants one.

## 6. Considered and rejected

* **A persistent cross-process cache of built ROMs.** A build costs 1.2-1.6 s plus about 6 s once per script
  (section 2.7). The cache would need invalidation keyed to every engine source, and would save under 1 % of any
  matrix. Hashes and the in-process baseline memo (Q6) give the benefit without the risk.
* **Faster template rebuilds.** 6.9 s for everything. The problem is churn, which Q7 fixes.
* **More parallel agents, or more vitest workers per agent.** The CPU and memory are already saturated (section
  2.4). More workers only help once suite P1 has removed the QoL memory spikes, and only up to 3 lanes machine-wide.
* **Skipping the verifier's full run in favour of affected-only.** After 3 implementers the integrated state differs
  in many areas, so the affected selection would be close to full anyway. The full run also finds integration
  problems that no single area shows.

## 7. Scripts and raw data

All scripts are throwaway, read-only on the repository and on the ROM, and finish in seconds:

* `tools/speedup/process-timeline.mjs <scratchpad> [--json out]`: every vitest invocation found in logs, with
  start, duration, files and failures. Output: `timeline.json`.
* `tools/speedup/process-files.mjs <report.json>...`: per-file and per-impact-group times of a full run. Output:
  `r2fix-files.json`.
* `AOS_ROM=... node tools/speedup/process-rombuild-bench.mjs --cache <dir> [--skip-mod id]`: the ROM-build costs
  and determinism of section 2.7. Output: `rombuild-bench-1.json`.
* `tools/speedup/process-template-deps.mjs`: the layout constants each module references (section 2.8).
* `tools/speedup/process-statehash.mjs [--stamp out] [--diff old]`: the code-state fingerprint and rule-map
  selection (Q5). Output: `stamp-1.json`.
* `tools/speedup/process-slot.mjs [--pool p --weight n --capacity c] -- <cmd>` / `--status`: the slot lock (Q3).

Raw output is in
`C:/Users/Admin/AppData/Local/Temp/claude/C--Users-Admin-AppData-Roaming-Claude-scratch-workspaces-7604a02f-d0ef-4d52-9a4f-b9f03f33a252-729c1ff6-7f1a-4b16-aab9-7d83dcc18051-scratch-2026-10-17-370241/1f619fe8-015e-4b51-b7f3-aed5848db49f/scratchpad/speedup-process/`.
It holds the files named above, plus `perfile-runs.json` (per-file durations across 15 logged runs, used for section
2.4) and `vitest-small.log` (section 2.11).
