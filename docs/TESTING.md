# Testing: the check commands

How tests are run in this project, by people and by agents. Every run goes through one of the `check:*` commands
below. They hold a machine-wide slot (so parallel agents queue instead of slowing each other down 2x or running the
machine out of memory), run in a frozen snapshot of the tree (so another agent's unfinished edit can neither fail nor
pass your run), and print one result line to quote in a report.

Background and measurements: `docs/speedup/PLAN.md` (ranks 2, 4, 8, 11, 12, 16, 17 and guardrails G1-G9).
Emulator details: `docs/EMULATOR-TESTS.md`.

Set up the shell first:

```
export PATH="$PWD/.tools/node:$PATH"                                   # Git Bash
export AOS_ROM="C:/path/to/Castlevania - Aria of Sorrow (USA).gba"     # every ROM test needs it
export AOS_AGENT_LABEL=<your name>                                     # optional: shown to agents waiting for a slot
```

## 1. The commands

| Command | Runs | Tier | Where | cpu weight | Typical time |
|---|---|---|---|---|---|
| `npm run check:quick` | the test files the changes since the last green check can affect (section 6), with no emulator; also `tsc --noEmit`, `build-diamond --check-hashes` (or `--check` when `src-asm/**`, `layout.json` or `tools/build-diamond.mjs` changed) and `ds-alloc-check`. It also prints the emulator matrices the same changes can affect (the `check:matrix` command to run before hand-off). `--emu`: the selected emulator tests too, at the quick emulator tier | quick | snapshot without the emulator runner | 2 (1 with `--no-tsc`) | 1-3 min; every file on the first run (no stamp yet) |
| `npm run check:mod -- <mod>[,<mod>]` | each mod's `tests/diamond-<mod>*.test.ts`, the files of modules that read its slot or RAM, the DiamondSoul shared files, `diamond-pipeline`, files that name the mod, with the emulator at the quick tier (section 3). `--full-tier` for full sample sizes and fights; `--matrix` also runs the emulator matrices of those mods, at the same tier | quick | snapshot | 2 | 3-8 min |
| `npm run check:full` | the whole suite in one pass: **exactly today's tests** (the sample-size knobs `E2E_RANDOM`, `RELINK_FUZZ`, `QOL_FUZZ`, `FUSE_FULL` are ignored, `AOS_TEST_TIER=full`, `AOS_EMU_TIER=full`), and afterwards the G1 check of its own report against the frozen full tier (section 3). `--idle` on an otherwise idle machine: 3 workers and 2 emulator slots. `--exhaustive`: `FUSE_FULL=1`, `QOL_FUZZ=5000` and the exhaustive tier | full | snapshot | 2 (3 with `--idle`) | 15-25 min |
| `npm run check:reference` | `check:full` with `AOS_REFERENCE=1` and `AOS_CACHE=off`, `AOS_EMU_RENDER=always`, every speed-up switch removed from the environment: every cache and every optimisation with any fidelity risk is off, so the tests do exactly the unoptimised work (guardrail G6); the same G1 check | full | snapshot | 2 (3 with `--idle`) | the time of a run without caches |
| `npm run check:matrix -- [args]` | the emulator matrices, `tools/emu/check-matrix.mjs` (`--matrices`, `--mods`, `--tier quick\|full` (default full, whatever the shell's `AOS_EMU_TIER`), `--jobs N`, `--seeds`, `--known`; `docs/EMULATOR-TESTS.md` 12.6 and 14) | its own | snapshot | 1 per job, at most 3 | full: 8-13 min; quick: 2-4 min |
| `npm run check:status` | slots and their holders, snapshots, green stamps, the last result of each command, free disk, cache size | | | | instant |
| `npm run check:cache -- [--clear [<folder>]] [--enforce]` | the speed-up cache: size per folder; `--clear` deletes it (or one folder); `--enforce` applies the size cap now | | | | instant |

Options for every test command:

* `--list`: print what would run (selection, reasons, steps) and stop. No slot, no snapshot, no test.
* `--in-tree`: run in the shared project tree instead of a snapshot. Only for debugging the snapshot itself.
* `--workers N`, `--quiet` (vitest output only into the log), `--label <text>`.
* `--known <known.json>`: failures already known this round, `[{ "file": "tests/x.test.ts", "test": "<part of the
  test name>", "owner": "...", "cause": "..." }]`. They still run and are listed, but do not fail the check.
* Arguments after `--` go to vitest unchanged (for example `-- tests/qol.test.ts -t "500 seeded"`). Such a run is
  "partial": it reports normally but writes no green stamp.

`node tools/check/check.mjs select` prints the files changed since the last green stamp and what `check:quick` would
select for them.

### The result line

Every command ends with one line, for example:

```
check:full PASS state=6a5316992ef74083 tier=full files 59/59 tests 1169 passed 0 failed 0 skipped G1 ok 1169/1169 wall 21.3 min result=C:\...\aos-check-results\full-20261021-011439-5848.json
```

(`G1 ...` only on `check:full` and `check:reference`: section 3.)

`state` names the exact code state that was tested (the snapshot's content hash). Quote the line in reports. The
result JSON next to it lists the selection and why, the steps, every failure, the environment overrides, the log and
the vitest JSON report. All of it lives in `AOS_CHECK_RESULTS` (default `%TEMP%\aos-check-results`). Exit code: 0
pass, 1 fail, 2 usage or setup error (for example the disk floor).

## 2. Who runs what, and when

**Since 2026-11-10 (the site owner's decision): size the check to the change.** The full suite after every change
was too slow and too costly for this project, and in the sessions before that date it ran three times as often as the
targeted checks. For ordinary work in one session these rules replace the table below:

| Change | Check | Time on the Linux machine |
|---|---|---|
| Text only: a mod's `description`, credits, labels, docs, notes | type-check (`tsc --noEmit`), grep the tests for the old wording, `npm run build:public` | under 1 min |
| One mod's code or data | `npm run check:mod -- <mod>` (the mod's tests, the shared DiamondSoul files, the emulator) | about 1 min |
| Shared DiamondSoul code, the page's logic | `npm run check:quick -- --workers 8` (it selects the tests the change can affect) | 0.1 to 1.5 min |
| `check:quick` answers "check:full is due" (shared code outside DiamondSoul, `vendor/**`, a new Fuse bundle), or a dependency or tool update | `npm run check:full -- --workers 8`, once, on the final state | about 2 min |

`check:full` is no gate for a change, a hand-off or a public build unless the last row applies or the site owner asks
for it; `check:reference` and `--exhaustive` run only when the site owner asks. A full run that fails with `0 failed`
and skipped tests (a worker that timed out or died under load; the frozen inventory then reports `G1 SHRANK`) is not
rerun as a whole: rerun the file that did not run (`npm run check:quick -- --files <file>`). The table below stays
the rule for multi-agent workflow rounds only, and those are kept for large or risky work.

These rules apply to every agent workflow (user decisions D1-D5 of `docs/speedup/PLAN.md`). In one sentence:
**implementers iterate with `check:quick` and `check:mod` (the quick tier); every round ends with exactly one green
`check:full`; a hand-off to the user additionally needs one green `check:reference`.** The quick tier never decides
whether work is done.

| Role | After each change | Before hand-off | Full suite |
|---|---|---|---|
| Implementer | `check:quick` | `check:mod -- <every mod it touched>`, plus the `check:matrix` command `check:quick` printed when the change can affect an emulator matrix (quick tier) | only when `check:quick` says "check:full is due": the change touched shared code outside DiamondSoul (`src/core/**` outside `src/core/diamond/`, `src/engines/{fuse,qol,relink,palette}/**`), `vendor/**`, `tools/re/**`, `docs/re/**`, test helpers, `vite.config.ts`, `tsconfig.json`, `package.json` or a lock file |
| Verifier | | `check:matrix -- --tier full` for the matrices the round touched | one `check:full` on the integrated state, at the start; it starts only after every implementer has finished |
| Fixer | `check:quick` | `check:mod` for every mod it touched | |
| End of every round | | | **exactly one green `check:full` on the final state** (the mandatory full tier; its G1 line must say `G1 ok`) |
| Before every hand-off to the user | | | additionally one green `check:reference` on the final state: the complete run with every cache off (user decision D1) |
| Before a public build, and at least weekly | | | `check:full -- --exhaustive` and `check:reference` |

Rules that settle the recurring questions:

* Run tests only through the `check:*` commands. Never start `vitest` directly beside them: it would hold no slot.
  To debug one file, use `npm run check:quick -- --files qol.test.ts` (or `-- -t "<name>"`), or wrap the command:
  `node tools/lib/slots.mjs --pool cpu --weight 1 -- node node_modules/vitest/vitest.mjs run tests/x.test.ts`.
* At most 3 agents at once; at most one `check:full` or `check:reference` at a time (the slots enforce both).
* An edit after a green full check: docs only need nothing (`docs/DIAMONDSOUL*.md`: `check:quick`, it runs
  `diamond-framework`); test files only need those files; anything else needs `check:quick`, plus `check:mod` for the
  mods it touched. `check:full` is repeated only for the areas in the implementer row above.
* A failure in a file another agent owns: add it to the round's `known.json` (file, test, owner, cause) and pass it
  with `--known`; do not re-diagnose it.
* One emulator process per agent at a time: the emulator slot (`AOS_EMU_SLOTS`, default 1) enforces it machine-wide.
* Delete your own ROMs, savestates and emulator output folders at the end of your role. Montages and JSON can stay.

## 3. Tiers

| Tier | Set by | What changes |
|---|---|---|
| `quick` | `check:quick`, `check:mod`, `check:matrix -- --tier quick` | `AOS_TEST_TIER=quick`: sampled cases (table below); `AOS_EMU_TIER=quick`: all-mods fights of at most 600 frames that stop early once every hook was called and 4 samples were clean (Balore and Headhunter keep their budget), the ruleset on 1 seed, and the fight-start state cache. `check:quick` runs no emulator unless `--emu` |
| `full` | `check:full`, `check:reference`, `check:mod -- --full-tier`, `check:matrix` (default) | exactly today's tests: today's sample sizes and frame budgets, all three ruleset seeds, every walk-in played |
| `exhaustive` | `check:full -- --exhaustive` | every golden Fuse run (`FUSE_FULL=1`), `QOL_FUZZ=5000`, 100 random e2e combinations and relink sets |

The quick tier is for the inner loop only. Every round still ends with the full tier, so the quick tier never decides
whether work is done. The tier variables are read by the test files (`tests/tier.ts`, the one place every sample size
is set) and the emulator scripts (`tools/emu/tier.mjs`); the check commands set them, so an agent's shell cannot
weaken a full run by accident. An unknown value is an error, never a smaller tier.

What the quick tier samples (the full tier is the left column, exactly the suite before the tiers):

| File | Full | Quick |
|---|---|---|
| `e2e` | 3 combined presets x 5 seeds, 10 Fuse-only presets x 2 seeds, 30 random combinations | 1 seed (0) per combined preset, every 3rd Fuse-only preset with seed 11, 3 random combinations |
| `fuse` | every preset x 2 golden seeds, every option config x 1 | every preset x 1 seed, every 3rd option config |
| `relink` | every hand-made case, 30 random sets | every hand-made case, 5 random sets |
| `qol` | synthetic ROM 100 / 30 / 20 cases, real ROM 60 / 40 / 500; the oracle harness's CRC-memo check 3 fixed + 20 random per ROM | 20 / 10 / 5, real ROM 10 / 10 / 50; 3 fixed + 3 random |
| `qol-fuse` | 3 presets x seeds 0, 1, 2; 50 combinations per output | seed 0; 10 per output |
| `pipeline` | 3 presets x seeds 0, 3, -77 | seed 0 |
| `palette` | 2 presets x seeds 0, 2, 4 x 2 orders; Fuse alone seeds 0, 3 | seed 0 |
| emulator (`docs/EMULATOR-TESTS.md` 14.1) | 1800-frame matrix fights, 3 ruleset seeds, walk-ins played | 600 frames with early stop (Balore and Headhunter 1800), 1 seed, fight starts loaded |

A test the quick tier leaves out is still registered, as skipped under its full-tier name, so a quick run lists what
it did not run; a test that loops inside itself runs fewer cases (its name says the count where it always did). The
old knobs still override one size each in any tier (`E2E_RANDOM`, `RELINK_FUZZ`, `QOL_FUZZ`, `FUSE_FULL`); the full
and the reference run remove them.

Measured 2026-10-21 (2 workers, warm oracle cache, machine otherwise idle): the seven files above (`e2e`, `fuse`,
`relink`, `qol`, `qol-fuse`, `pipeline`, `palette`) take 374 s of vitest wall time in the full tier (693 s of file time,
405 tests) and 199 s in the quick tier (307 s; 250 run, 155 listed as skipped); the whole `check:quick -- --files ...`
with `tsc`, the template and allocation checks 3.6 min. Per file, full / quick: e2e 197 / 64 s, fuse 239 / 71 s, qol
141 / 95 s, relink 40 / 30 s, palette 39 / 31 s, qol-fuse 24 / 4 s, pipeline 13 / 11 s. The emulator tier:
`docs/EMULATOR-TESTS.md` 14.4 (the all-mods matrix 5.4 min full, 2.9 min quick).

**The full tier is frozen (G1).** `tests/inventory/full-tier.json` lists every test ID the full tier runs (1169 in
59 files on 2026-10-21: the 1154 of the suite before the tiers, unchanged, plus the 15 tests of the tier tooling) and
every parameter it runs them with (`tests/tier.ts` FULL, `tools/emu/tier.mjs` EMU_FULL). It fails a run when the full
tier shrank, in two places:

* `tests/tier-inventory.test.ts`, in every full-tier run: the parameters must be the frozen ones, the knobs may not
  lower a size in a full-tier run, no test file may read a knob around `tests/tier.ts`, and (with the ROM and the
  emulator, about a minute of one process) a collection of the full tier (`vitest list`) must still register every
  frozen test;
* `check:full` and `check:reference`, after vitest, on their own report: every frozen test must have run (passed or
  failed), none missing or skipped. The result line says `G1 ok 1169/1169` or `G1 SHRANK (n missing)`, and a shrunk
  full tier fails the check.

New tests are listed, never a failure. Record them once they belong to the full tier, and only then: after a
deliberate change of the full tier, rewrite the inventory and review its diff:

```
node tools/check/inventory.mjs check [--report <full run .vitest.json>]   # the comparison alone (default: collect now)
node tools/check/inventory.mjs write [--report <full run .vitest.json>]   # rewrite the frozen inventory
```

**Reference run and inventory parity (G1, G6).** `check:reference` does today's work with nothing reused. Compare its
vitest report with a `check:full` report of the same state (both paths are in the result JSON, key `report`):

```
node tools/check/compare-reports.mjs <reference .vitest.json> <full .vitest.json> [--allow-skip <regex>]
```

It passes when both runs hold the same test IDs with the same status (passed, failed, skipped), and lists every test
that is missing, extra or changed. `--allow-skip` names the skips a tier declares, nothing else. Use it on the first
run after every speed-up change, and whenever a run's test count looks different.

## 4. Slots (machine-wide lock)

`tools/lib/slots.mjs` is a counting semaphore over lock files in `%TEMP%\aos-slots` (`AOS_SLOT_DIR`); no daemon.

| Pool | Capacity | Who takes it |
|---|---|---|
| `cpu` | 3 (`AOS_CPU_SLOTS`): one of the 4 threads stays free for the agents, the app and the user | every check command, by weight: `check:full` 2 (3 with `--idle`), `check:mod` 2, `check:quick` 1 (+1 for its parallel `tsc`), each matrix job 1, `tsc` 1, a ROM-build script 1 |
| `emu` | 1 (`AOS_EMU_SLOTS`; 2 on an otherwise idle machine) | every `aos-runner` process (`tools/emu/run.mjs` through `tools/emu/emu-slot.mjs`) |
| `emu-file` | `AOS_EMU_SLOTS` | each emulator test file while it runs (`tests/setup/emu-lane.ts`) |

* Weights are taken all or nothing, first come first served: a weight-2 run is not starved by weight-1 jobs.
* A child process runs inside its parent's `cpu` holding (`AOS_SLOTS_HELD` in the environment), so vitest workers and
  scripts a check starts do not queue again. The `emu` pool is never inherited: every runner counts.
* Stale locks are recovered by every waiter: the owner process has died; a lock written by `slots.mjs` whose holder
  has not refreshed it for 15 min (`AOS_SLOT_STALE_S`; a hung process or a reused PID); an empty lock file older than
  60 s. A hard-killed holder's slot is free again on the next poll.
* `node tools/lib/slots.mjs --status` shows every pool, holder and waiter; waits are logged in
  `%TEMP%\aos-slots\waits.log`. A wait prints who holds the slots; a `cpu` wait gives up after 3 h
  (`AOS_SLOT_TIMEOUT_S`), an `emu` wait after 480 s (`AOS_EMU_SLOT_TIMEOUT`, below vitest's 600 s test timeout).
* In scripts: `const h = await acquire('cpu', { weight: 1, label })` ... `h.release()`, or
  `withSlots(pool, opts, fn)`; the API is documented at the top of `tools/lib/slots.mjs`.

**Disk floor.** Every check command refuses to start with less than 3 GB free on the drive (`AOS_DISK_FLOOR_GB`) and
warns below 10 GB (`AOS_DISK_WARN_GB`: below that the page file may not be able to grow, which crashed round 5). Both
messages list the folders to clean. `node tools/lib/slots.mjs --disk` runs the check alone.

## 5. Snapshots

`tools/check/snapshot.mjs` copies the tree into `%TEMP%\aos-snap\<state>` (`AOS_SNAP_DIR`) and the check runs there.

* What is in it: a real copy of every project file (about 870 files, 86 MB, 3-5 s), including `dist`, `docs` and the
  other directories the tests walk (e2e's scan for QoL material and `check-public-release` walk the whole tree, so
  nothing is left out); `research` as hard links; `node_modules`, `tools/node_modules` and `.tools` as real
  directories whose entries are junctions to the project's own (the tree walks skip these three by name, as in the
  project). The `noemu` variant of `check:quick` leaves out `.tools/mgba`, so every emulator block skips.
* `<state>` is the content hash of what the snapshot holds, so a result names exactly the code it tested. A second run
  of the same state reuses the snapshot (under 1 s) after checking that nothing in it changed.
* If files change while the copy is made, they are copied again until a pass finds no change.
* The 2 most recently used snapshots are kept (`AOS_SNAP_KEEP`); snapshots in use are never removed.
  `node tools/check/snapshot.mjs --status` lists them, `--prune 0` removes every one not in use.
* Never edit files inside a snapshot: `research` files are hard links to the project's, and the junctions lead into the
  project's `node_modules` and `.tools`. Removing a snapshot (the tool, or Explorer) removes only the links.
* The attached directories are live, not frozen: the snapshot's state records the size and time of every executable
  and JSON file under `.tools` and the lock files, but a file replaced in place under `.tools` during a run is seen by
  that run. That is why a new emulator runner is always built to a new versioned path and `tools/emu/run.mjs` is
  switched over afterwards (the snapshot's copy of `run.mjs` keeps pointing at the runner it was made with).
* Parity (G1): the same 8 files (165 tests, emulator, armips, the e2e repository scan, the public build and the dev
  server guard included) gave identical test IDs and statuses in the tree and in a snapshot (2026-10-21).

## 6. What `check:quick` selects

There is no git, so a code-state stamp replaces `git diff`: a green `check:full` / `check:reference` writes
`stamps\green-full.json`, a green `check:quick` writes `stamps\green-quick.json` (in `AOS_CHECK_RESULTS`; they hold the
content hash of every project file, and the signature of the attached `node_modules`, `.tools` and `research` of the
whole tree, whatever the snapshot left out). `check:quick` compares the tree with the newer stamp (`--since full`: with
the full one) and selects by `tools/check/impact.mjs`, first matching rule per changed file. With no stamp yet, or after
`node_modules`, `.tools` or `research` changed, it runs every file (2026-10-21: the whole suite at the quick tier, no
emulator, 1 worker: 10.2 min, 994 tests run and 174 skipped).

| Changed | Selects |
|---|---|
| `tests/<file>.test.ts` | that file |
| `tests/inventory/**` (the frozen full tier) | `tier-inventory.test.ts` |
| `tests/**` (helpers, setup, `tests/tier.ts`), `vite.config.ts`, `tsconfig.json`, `package.json`, lock files, `src/**` outside the areas below, `src/core/**` outside `src/core/diamond/`, `src/engines/{fuse,qol,relink,palette}/**`, `vendor/**`, `tools/re/**`, `docs/re/**` (except `docs/re/diamond`), `node_modules`, `.tools`, `research` | every file at the quick tier, and `check:full` is due before hand-off |
| `src-asm/diamond/{core,inc}/**`, `src/engines/diamond/**` (engine, `layout.json`, `templates/core.json`), `tools/build-diamond.mjs`, `tools/re/diamond/**` | every `tests/diamond-*` file |
| a mod: `src-asm/diamond/<module>/**`, `src/engines/diamond/templates/<module>.json`, `src/engines/diamond/mods/<mod>.ts`, `vendor{,-stub}/diamond/<module>*` | its `tests/diamond-<mod>*.test.ts`; the files of modules whose sources name its slot or RAM (chaosDvd and weaponPerKill read the gym's RAM, roomEffectsLabel reads roomEffects'); the DiamondSoul shared files (`diamond-all`, `-framework`, `-templates`, `-pipeline`, `-review`, `-ruleset`, `-share`, `-ui`, `-card-*`); files that name the mod as a string |
| `src/core/diamond/**` | the DiamondSoul shared files and `core*` |
| `src/engines/diamond/relinkAdapter/**` | `diamond-relinkAdapter*`, `diamond-kaizoGraham*` |
| `src/app/**` | `ui*`, `diamond-ui`, `diamond-card-*`, `*-ui` |
| `tools/emu/**`, `tools/lib/**` | harness files (`run.mjs`, `emu-slot.mjs`, `aos-flow.mjs`, `tier.mjs`, `*-lib.mjs`, `tools/emu/cache/**`, the runner source): every emulator file; a script: the files that name it or any script that imports it (its import closure: `gym-matrix.mjs` selects `diamond-all` too, through `diamond-all-smoke.mjs`) |
| `docs/DIAMONDSOUL*.md` | `diamond-framework` and the files that name the doc |
| `tools/verify/**`, `tools/speedup/**`, `research/**`, `dist*/**` | nothing (e2e's repository scan covers them in `check:full`) |
| anything else (other docs, `README.md`, root files) | the test files that name it |

The same changes map to the emulator matrices (`selectMatrices`; `check:quick` prints the `check:matrix` command,
`docs/EMULATOR-TESTS.md` 14.3):

| Changed | Matrices (`tools/emu/check-matrix.mjs`) |
|---|---|
| `src/engines/diamond/**` outside the mods, `src-asm/diamond/{core,inc}`, `src/core/diamond/**`, `tools/build-diamond.mjs`, a config, the originals' areas | every matrix (`all`, `ruleset`, `chaos`): our code builds every DiamondSoul ROM |
| a mod | `--mods <mod>` (the all-mods matrix; the Chaos smokes for the Chaos mods) |
| the relink adapter | `all`, `ruleset` (the Kaizo Graham ROMs) |
| an emulator harness file | every matrix |
| an emulator script | the matrices whose scripts import it |
| tests, docs, the UI, anything else | none |

The selection can miss a dependency no rule knows. That is why it is the quick tier only and every round ends with
`check:full`.

## 7. Caches

Speed-ups that reuse earlier work keep it in one place outside the project, because it is derived from the ROM:

* **Root:** `AOS_CACHE_DIR`, else `%LOCALAPPDATA%\aos-diamondsoul-cache` on Windows; elsewhere (since 2026-10-25, the
  Linux machine) `$XDG_CACHE_HOME/aos-diamondsoul-cache`, else `~/.cache/aos-diamondsoul-cache`, which survive a reboot (`/tmp` is emptied at boot there). Never inside the repository, never
  copied anywhere, never published.
* **Size cap:** `AOS_CACHE_MAX_GB` (default 1.5). After every check command the least recently used files are deleted
  until the cache is under the cap (`tools/lib/cache-root.mjs`; files changed in the last 10 minutes are kept).
* **Folders** (each documented where it is implemented): `fuse-v8` (V8 code cache of the Fuse bundle,
  `docs/FUSE-ENGINE.md` §9), `vitest-file-times` (file order), `emu-boot-run` (post-boot savestates,
  `docs/EMULATOR-TESTS.md`), `oracle` (the original tools' outputs, PLAN rank 13: `AOS_ORACLE_CACHE`, about 5 % of
  hits re-run live each run, `node tools/re/cache/oracle-cache.cjs --stats` for the hit / miss / verified counts;
  `docs/re/oracle-cache.md`), and the emulator caches of PLAN ranks 14-15 (`docs/EMULATOR-TESTS.md` 13;
  `AOS_EMU_CACHE`, about 5 % of hits re-run live each run, `node tools/emu/cache/verdict-cache.mjs stats` for the
  counts): `emu-verdicts` (reused passing verdicts of the emulator scenarios, the determinism gates, kept mismatches),
  `emu-state` (post-boot savestates across runs), `emu-repro` (repro bundles of failed emulator runs: their ROMs,
  checkpoints, commands; the newest 10), `emu-repro-run` (the running processes' checkpoints) and `emu-index` (the ROM
  index). The emulator caches never serve a failure, and a verdict only after two live runs gave the same report.
  `emu-fight` (PLAN rank 18, quick tier only: the state at a boss fight's start, so a quick-tier rerun of an unchanged
  ROM skips the walk-in; `AOS_EMU_FIGHT_STATES`, about 5 % of hits walk in live and must match;
  `docs/EMULATOR-TESTS.md` 14.2).
* **Rules every cache follows** (PLAN section 4, G3-G5): the key covers every input (file hashes of the code involved,
  tool versions, the input bytes, the request); every entry carries the sha1 of its output, and a corrupt or partial
  entry is a miss, never a pass; only passing emulator verdicts are reused, failures always run live; a random share
  of hits (about 5 %) is re-run live on every run and must match; our own code always runs live.
* **Modes:** `AOS_CACHE=use|off|refresh|verify` for all caches at once, and one variable per cache (for example
  `AOS_ORACLE_CACHE`, `AOS_EMU_CACHE`, `AOS_FUSE_V8_CACHE`; see the table in `README.md` "Tests" for the current
  list). `AOS_REFERENCE=1` turns every cache and every speed-up with any fidelity risk off: that is `check:reference`.

**Clearing the caches.** Any of these, while no check runs:

```
npm run check:cache                      # size per folder
npm run check:cache -- --clear           # delete the whole cache (refuses while a check holds a slot; --force)
npm run check:cache -- --clear fuse-v8   # one folder
```

or delete `%LOCALAPPDATA%\aos-diamondsoul-cache` in Explorer (`~/.cache/aos-diamondsoul-cache` on Linux). The other machine-wide folders, all safe to delete
while no check runs: `%TEMP%\aos-snap` (snapshots; `node tools/check/snapshot.mjs --prune 0`),
`%TEMP%\aos-check-results` (logs, reports, stamps: deleting the stamps makes the next `check:quick` run every file),
`%TEMP%\aos-slots` (only while nothing holds a slot), and the emulator output folders (`AOS_EMU_OUT`).

## 8. Template hashes

`node tools/build-diamond.mjs` writes two hashes into every template JSON (PLAN rank 11):

* `sourceSha256`: the module's sources, `src-asm/diamond/inc/`, the core's exports, and only the part of
  `src/engines/diamond/layout.json` the module's build reads: its own entry (ROM and RAM slots, hook, sites,
  trampolines, owned ranges, vendor; no descriptions), the ranges of its sites, the ROM / RAM bounds, `layoutVersion`,
  and the `ds_layout.inc` constants its sources name. A description edit changes no template; a new slot or site for
  one mod changes that mod and the modules that name its constants.
* `contentSha256`: what the engine writes (templates with sites and holes, expect, symbols, exports, frame hook),
  without metadata. Use it, not `sourceSha256`, as the key of any selection or cache.

`--check-hashes` compares both (a hand edit of a template fails); `--check` still rebuilds every module and compares
the bytes, so a dependency the hash missed cannot hide a stale template.

## 9. Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `AOS_ROM` | | the clean ROM; every ROM test needs it |
| `AOS_AGENT_LABEL` | | your name in slot listings and wait messages |
| `AOS_CHECK_RESULTS` | `%TEMP%\aos-check-results` | logs, reports, result JSON, stamps |
| `AOS_SNAP_DIR`, `AOS_SNAP_KEEP` | `%TEMP%\aos-snap`, 2 | snapshots |
| `AOS_SLOT_DIR` | `%TEMP%\aos-slots` | slot lock files |
| `AOS_CPU_SLOTS`, `AOS_EMU_SLOTS`, `AOS_MEM_SLOTS` | 3, 1, 1 | pool capacities |
| `AOS_SLOT_TIMEOUT_S`, `AOS_EMU_SLOT_TIMEOUT`, `AOS_SLOT_STALE_S` | 3 h, 480000 ms, 900 s | slot waits and stale-lock recovery |
| `AOS_SLOTS=off` | | no slots at all (debugging only; never in a workflow) |
| `AOS_DISK_FLOOR_GB`, `AOS_DISK_WARN_GB` | 3, 10 | disk floor |
| `AOS_CACHE_DIR`, `AOS_CACHE_MAX_GB` | `%LOCALAPPDATA%\aos-diamondsoul-cache` (Windows) or `~/.cache/aos-diamondsoul-cache` (`$XDG_CACHE_HOME` if set), 1.5 | cache root and cap |
| `AOS_CACHE` | `use` | all caches: `use`, `off`, `refresh`, `verify` |
| `AOS_EMU_CACHE`, `AOS_EMU_VERDICT_CACHE`, `AOS_EMU_STATE_CACHE` | `AOS_CACHE` | the emulator caches (both, verdicts, boot states): `use`, `off`, `refresh`, `verify`, `gate` (`docs/EMULATOR-TESTS.md` 13) |
| `AOS_EMU_FIGHT_STATES` | `AOS_EMU_CACHE` | the fight-start state cache, quick tier only: `use`, `off`, `refresh`, `verify` (`docs/EMULATOR-TESTS.md` 14.2) |
| `AOS_EMU_CACHE_VERIFY_RATE` | 0.05 | share of emulator-cache hits re-run live and compared |
| `AOS_EMU_REPRO`, `AOS_EMU_REPRO_INTERVAL`, `AOS_EMU_REPRO_KEEP` | on, 300, 10 | repro checkpoints (`0`: off), frames between them, bundles kept |
| `AOS_REFERENCE` | | `1`: every cache and speed-up off (`check:reference` sets it) |
| `AOS_TEST_TIER`, `AOS_EMU_TIER` | set by the commands; unset = `full` | `quick`, `full`, `exhaustive` (section 3; `tests/tier.ts`, `tools/emu/tier.mjs`; the emulator's `exhaustive` is its `full`) |
| `E2E_RANDOM`, `RELINK_FUZZ`, `QOL_FUZZ`, `FUSE_FULL` | | the old sample-size knobs: override one size in any tier; removed by `check:full` / `check:reference` |
| `AOS_TEST_WORKERS` | 2 | vitest workers when vitest is started directly (the commands pass `--maxWorkers`) |
