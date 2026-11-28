---
name: no-heavy-background-test-runs
description: "The site owner's PC must stay usable; no long multi-agent test/emulator workflows; low priority, time budgets, ask before heavy runs"
metadata:
  type: feedback
---

Do not run long multi-agent workflows that run test suites or emulator matrices on the site owner's PC. A 13-hour,
4.3M-token "speedup implementation" workflow (its validation step alone ran 6 hours: full reference + full fast suites
per canary) pegged the CPU and blocked the site owner from testing their own randomizer builds; they called it
unbelievably inefficient (2026-10-21).

**Why:** the old machine was a laptop-class i5-7200U with 8 GB RAM. Parallel agents each running vitest/emulators
contend for the CPU, double every run's time, and the owner plays/tests on the same PC. (Re-check the new machine's
size, but keep the habits.)

**How to apply:**
- Prefer doing small, targeted changes inline over spawning workflows/agents for test-heavy work; at most one agent at a time if needed.
- Run only the targeted tests (`npm run check:quick` / `check:mod <id>`); `check:full` (~10-15 min) only at the end of a change set; `check:reference` only when the owner asks (e.g. before a release).
- Heavy runs go at low priority (tools/check/check.mjs and tools/emu/run.mjs lower themselves; AOS_PRIORITY=normal opts out).
- Give every heavy step a time budget and ask the owner before anything expected to take more than ~20 minutes of CPU.
- Validation must be proportional: a canary only needs the test file that covers it, never whole-suite runs.
- Never stack heavy work: one of {a check run, a test run, a workflow} at a time. On 2026-10-23 the exhaustive check
  plus a 5-lens review workflow plus extra vitest runs (and a failing test printing 8 MB arrays) made the Claude
  desktop app's window go permanently white ("Main webview is unresponsive"), and the owner had to restart the app
  mid-job. Even with the owner's go-ahead for a long check policy, run its steps alone, with nothing else alongside.
- Compare big byte arrays in tests as booleans (Buffer.equals), never with toBe/toEqual: a failing diff of two
  8 MiB arrays exhausts the worker's memory.
- On the old PC C: was nearly full (3.6 GB free on 2026-10-23, so the page file could not grow). "Fatal process out of
  memory: Zone" with a small JS heap means the machine's commit ran out, usually because a test kept 8 MiB ROMs alive
  (that day: the QoL oracle page's pending re-enable timer held every input). Log node private memory during a re-run.

Related: [[project-tool-locations]]
