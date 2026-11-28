# fixer qol-engine

## Fixed
- CV-8: Reproduced: tools/verify/code-verifier/small-checks.ts gave hp NaN -> engine NaN (core 0), hp 2.7 -> engine 2.7 (core 2), lck '12abc' -> engine NaN (core 0). Root cause: src/engines/qol/settings.ts clampQolStat only had the reducer's max/min. It was missing the original stats-class setter step (HP/MP max(1) again, then `& 0xFFFF`), which the bundle applies (E1 setters, re = r&65535). Fix: the engine's clampQolStat now takes `number | string` and does Number(), the reducer clamp, the setter max(1) for hp/mp and `& 0xffff`. That makes it identical to src/core/qol/settings.ts clampQolStat and to what the original stores. The doc comment says so. ROM bytes do not change: statWords already masked, and the UI uses the core version. docs/QOL-ENGINE.md was updated. (test: tests/qol.test.ts > 'clampQolStat = what the ORIGINAL stores for a typed stat ...' > 'engine and core clamps both return the original stored value for every typed input'. It covers 6 stats x 47 typed inputs ('', 'abc', '12abc', fractions, exponents, +-Infinity, -0, values past the limits, as strings and numbers). The oracle is the original reducer via tools/re/qol-headless.js buildSettings (updateStat dispatch, exactly what the original <input> onChange sends), read back from its stats class. With the old engine clamp temporarily restored, it failed with 80 mismatches (e.g. hp "2.7": original=2 engine=2.7; hp "abc": original=0 engine=NaN). It passes after the fix. A companion test, 'typed strings: the clamped settings patch like the original UI given the same text', compares whole ROMs against the oracle for typed strings. Both run without a ROM.)
- QOL-V2: Reproduced the gap with tools/verify/qol-verifier/control.ts. Ours vs the original via the raw st path is identical. Ours vs the reducer path (what compareAll used) differs at 0x87AC040+1 (hp=0) and 0x87AC044+2 (str=65535), so the existing tests could not see the share-link path. The engine was already correct, so there is no engine change. Added oracle-based coverage to tests/qol.test.ts:
(1) oracleRawState/oracleRawStats: the original's reducer for everything except stats, which are injected with the original's own wA.fromBytes (what its `st=` parser does), then its click handler. compareRaw also accepts 'both throw' only when both sides throw the renamer TypeError ('... is not iterable').
(2) Raw u16 stats, synthetic ROM (no-ROM suite) and real ROM: 17 u16 edges per stat, all-equal words, the finding's hp=0/mp=65535/str=40000, Shanoa ch=1 with raw stats, and 30 (synthetic) / 60 (real) random full combinations with raw stats. A control asserts that the raw path really differs from the reducer path for hp=0 and str=65535. On the real ROM, two share links built by the original app's own encoder (encodeQuery) also go through the rendered original page (patchViaUI with ?st=...&ch=1&flags...) and must equal ours.
(3) Non-vanilla name tables on synthetic and real ROM: a 'translation' with accented vowels, multi-space names, no terminators, marker-less soul tables, plus 20/40 seeded random mutations (renames, stray bytes, merged and split entries). Synthetic must include both-throw cases.
(4) Inputs cut at 14 sizes (0, 1, 0xF2D20, 0xF2D30, 0xF3000, 0xF3500, 0xF3C00, 0x7AC000, 0x7AC001, 0x7AC003, 0x7AC040, 0x7AC041, 0x7AC044, 0x7AC04B) x 8 variants. Both sides must throw or patch identically. Observed: 86 identical, 26 both threw.
(5) Weapon Box without a weapon-ban table (auto-equip without bans, with Doppelganger, armor-only bans, bans without auto-equip) for rom[0] = 0, 1, 58, 59, 60, 0x80, 0xFE, 0xFF: 32 cases, all identical.
The generators yield cases lazily so ROM copies do not pile up. docs/QOL-ENGINE.md (tests section, timings, QOL_FUZZ scaling) was updated. (test: tests/qol.test.ts:
- synthetic suite: 'raw share-link stats (any u16, no UI clamp) equal the original share-link path' and 'non-vanilla name tables (...)';
- real-ROM suite: 'raw share-link stats (any u16, outside the UI clamp) equal the original share-link path', 'non-vanilla name tables: the renamer on mutated tables (...)', 'inputs cut inside the name tables or the data region (...)' and 'Weapon Box without a weapon-ban table (...) on rom[0] >= 59'.
They cannot fail before the change, because there was no engine bug. Sensitivity was shown by mutation instead.
- M1: the engine clamps stats in statWords. Both new raw-stat tests failed (77 and 108 mismatches), while the existing golden-hash, 'every option alone' and synthetic 'single options' tests still passed. This is exactly the blind spot the finding describes.
- M2: the renamer removes every space instead of the first. The new name-table tests failed (17 synthetic, 26 real). On the synthetic ROM, only the new test caught it.
Both mutations were reverted.)

## Not reproduced

## Deferred

## Tests
- node vite-node tools/verify/code-verifier/small-checks.ts (before fix) -> clamp hp NaN core=0 engine=NaN; hp 2.7 core=2 engine=2.7; lck 12abc core=0 engine=NaN (CV-8 reproduced)
- AOS_ROM=... node vite-node tools/verify/qol-verifier/control.ts -> hp=0 and str=65535 identical on the raw path, DIFF 0x87AC040+1 / 0x87AC044+2 vs the reducer path (QOL-V2 gap reproduced)
- AOS_ROM=... vite-node tools/verify/qol-verifier/targeted.ts sizes -> 114 cases, 0 fails, 12 both threw (baseline before writing the tests)
- npx vitest run tests/qol.test.ts -t clampQolStat with the OLD engine clamp temporarily restored -> 1 failed (80 mismatches vs the original), then fix restored
- Mutation M1 (engine clamps stats): -t 'raw share-link|every option alone|single options|matches every whole-output' -> 2 new tests failed, 3 existing passed; reverted
- Mutation M2 (renamer strips all spaces): new name-table tests failed on synthetic and real ROM; reverted
- npx tsc -p tsconfig.json --noEmit -> 0 errors (after final edits)
- AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run tests/qol.test.ts tests/qol-fuse.test.ts -> 2 files, 30/30 tests passed (253 s wall)
- npx vitest run tests/qol.test.ts tests/qol-fuse.test.ts (no AOS_ROM) -> 14 passed, 16 skipped (52 s)
- AOS_ROM=... npx vitest run tests/qol.test.ts -t 'clampQolStat|raw share-link|non-vanilla|inputs cut|Weapon Box without' after the final helper refactor -> 8/8 passed

## Cross-area needs
- docs/ARCHITECTURE.md, src/engines/qol/index.ts row: clampQolStat is now accurately 'the original UI's clamp'. It takes number | string and returns the u16 the original stores: an integer 0..30000, NaN -> 0, fractions truncated, identical to src/core clampQolStat. Optionally add that detail.
- Optional (core area): src/core/qol/settings.ts could re-export clampQolStat from src/engines/qol/settings.ts to remove the duplicate. They are now identical, and tests/qol.test.ts checks both against the original reducer, so this is cleanup only.
