# retest

## Summary
I re-ran everything that was skipped last round, extended the every-mod-at-once emulator matrix to cover the newer switches, and ran the whole suite. Everything passes, and I found no real failures, so no product code changed.

1) QoL tests (AOS_ROM, 1 worker, no memory trouble this time): qol.test.ts 27/27, including '500 seeded random full combinations' (70 s). qol-fuse.test.ts 3/3, including '50 random combinations per Fuse output' (54 s).

2) Every-mod-at-once matrix
- What the scripts were missing: they already had Death phase 2 double + 25 % and stacked Balore, but nothing checked those switches in the emulator. Kaizo Graham and the DiamondSoul ruleset were not in the matrix at all.
- diamond-all-lib.mjs:
  - `allModsSettings(core, {kaizo})` turns on Kaizo Graham (final version, finalSpeed '25') and turns off Graham always faster.
  - A new 8th baseline `ruleset` uses the combined preset "DiamondSoul" (seed 424242) with every mod and Kaizo Graham.
  - New helpers: `baselineDiamond`, `KAIZO_TAR` and `kaizoLinked(rom)`, which spots Kaizo Graham by his stub at 0x080D42A8.
- diamond-all-roms.mjs: loads fusecv's bundled tar into the relink adapter for Kaizo builds and writes `kaizo` and `preset` into each sidecar.
- diamond-all-smoke.mjs, new checks after each fight:
  - Balore: both stacked bodies are up; the original's fists draw from the game's RNG; the copy's draw from their own stream (DBTE_OWNSEED), with exactly the seed's strikes-at-once (fistChoices). It also reports how often a copy hand stands exactly on an original hand.
  - Death: no extra update in his first form; the first form is beaten with the bot; both Deaths reach the second form with 2 scythe ends each; over 480 frames each Death gets extra updates on 2 of 8 eligible frames.
  - Graham: 900 frames of his first form. Kaizo ROMs (found from the ROM itself) must show delays of 8 after a shot, curving fireballs and 0 boss extra updates. Other ROMs must show straight fireballs.
  - A failed check fails that fight.
- Results, run one emulator at a time, 1800 frames per fight: **96/96 fights passed**, every check passed on all 8 ROMs, 0 watchdog events.
  - Peak room slots: 27/46 (AreaExpert), 21-25 on the others. Peak particles: 78/135. Hook mask 0x257F was called in one frame.
  - Balore: 6/6 choices per body on every ROM, matching the model.
  - Death: both Deaths in phase 2; extra updates exactly as expected (for example 173 of 173).
  - Kaizo on the ruleset ROM: delays [8,8,8] and curving fireballs. The other 7 ROMs: delays 63-64 and straight fireballs.
- I re-ran the Graham fight on all 8 ROMs with the final script: 8/8. I also re-ran the ruleset gym part (seed 424242) through the updated smoke: 12/12, with Kaizo detected from the ROM.

3) Checks and full suite
- tsc: exit 0. build-diamond --check: up to date. ds-alloc-check: OK, no conflicts.
- Complete suite (AOS_ROM, --maxWorkers=2): one pass, no worker died, **51 files, 1050/1050 passed** in 20.6 min. Per file:

| File | Tests | File | Tests |
|---|---|---|---|
| core-originals | 42 | diamond-ui | 6 |
| core-presets | 10 | diamond-weaponPerKill | 25 |
| core | 29 | e2e | 70 |
| diamond-all | 15 | fuse-engine | 14 |
| diamond-card-dom | 5 | fuse-relink-rebase | 19 |
| diamond-card-public | 3 | fuse-xml-lite | 5 |
| diamond-chaosDesperation | 15 | fuse | 142 |
| diamond-chaosDvd | 15 | palette-share | 12 |
| diamond-deathPhase2 | 19 | palette-ui | 8 |
| diamond-deathSickles | 14 | palette | 42 |
| diamond-doubleBalore | 9 | pipeline | 19 |
| diamond-doubleBaloreTogether | 19 | qol-fuse | 3 |
| diamond-doubleHeadhunter | 15 | qol | 27 |
| diamond-enemySpeed | 30 | relink-units | 13 |
| diamond-framework | 29 | relink-uploads | 8 |
| diamond-grahamSpeed | 10 | relink | 100 |
| diamond-gym | 12 | ui-dom | 3 |
| diamond-juliusTwin | 20 | ui-engines | 12 |
| diamond-kaizoGraham-ui | 5 | ui-fixes | 14 |
| diamond-kaizoGraham | 16 | ui-relink-members | 5 |
| diamond-pipeline | 5 | ui | 28 |
| diamond-relinkAdapter-bytes | 40 | | |
| diamond-relinkAdapter-sdk | 20 | | |
| diamond-relinkAdapter | 12 | | |
| diamond-review | 8 | | |
| diamond-roomEffects | 15 | | |
| diamond-ruleset | 11 | | |
| diamond-share | 2 | | |
| diamond-swarms | 21 | | |
| diamond-templates | 9 | | |

  These match last round's per-file counts; diamond-all has 2 more tests. Last round's reported total of 1078 does not match its own per-file list, which adds up to 1018.
- npx vite build: exit 0. PUBLIC_BUILD=1 npx vite build: exit 0. npm run build:public: exit 1 and refuses, as it should (permissions not recorded).

Test changes (tests/diamond-all.test.ts):
- A static test for the Kaizo variant and the ruleset baseline.
- The real-pipeline loop now builds the ruleset baseline too, with the Kaizo tar loaded. It checks that the ROM has Kaizo, that `kaizoLinked` matches, and the spoiler lines for Death phase 2, stacked Balore and Kaizo. The ruleset case passes, including the DiamondSoul-off identity check.
- The emulator case now runs Legion, Chaos core, Death and Graham at 600 frames, and Balore at 1800, and asserts the new checks.
- Docs: I updated DIAMONDSOUL.md ('All mods at once' and the 8-baseline command) and EMULATOR-TESTS.md (scripts table row and a 9b re-run note).

Scratch: every ROM, savestate and single screenshot is deleted. The folder is 4.7 MB of montages, JSON and logs. C: has 9.7 GB free. The server was not restarted in this step; that part of the user's request is not done.

All-mods montage: C:/Users/Admin/AppData/Local/Temp/claude/C--Users-Admin-AppData-Roaming-Claude-scratch-workspaces-7604a02f-d0ef-4d52-9a4f-b9f03f33a252-729c1ff6-7f1a-4b16-aab9-7d83dcc18051-scratch-2026-10-17-370241/1f619fe8-015e-4b51-b7f3-aed5848db49f/scratchpad/rt-tests/all/all-ruleset-montage.png. A Balore / Death / Graham after-check montage across all 8 ROMs is in the same folder: all-newer-switches-montage.png.

## Emulator
Headless mGBA 0.10.5 (tools/emu, no window), 2026-10-20, never more than one emulator process at a time. All-mods test ROMs built through the project's code: vanilla, cs2026, cs2026-qf, ironsoul, area, expert, cs2026-pal and the new ruleset (the "DiamondSoul" preset with Kaizo Graham), all with hook mask 0x257F.
- Each ROM ran 12 gym targets x 1800 frames, with DS RAM checks every 150 frames and checks after each fight. 96/96 passed, 0 watchdog events. Emulator result 'ok' on every ROM. Peak room slots 21-27/46, particles 74-78/135.
- Balore (stacked): 2 bodies; orig 6 / copy 6 wind-up choices; the copy's strikes-at-once equal fistChoices(0xC50F6DB8) on all 8 ROMs.
- Death phase 2: no extra update in the first form; 2 Deaths in phase 2 with 2 scythes each; extra body updates exactly 2/8 of eligible frames per Death (for example 173 of 173 expected).
- Graham: Kaizo on the ruleset ROM (delays 8, curving fireballs, 0 boss extra updates); straight fireballs and delays 63-64 on the other 7 ROMs.
- Also ran: the Graham fight on all 8 ROMs with the final script (8/8) and the ruleset gym part for seed 424242 (12/12).
- Montages: rt-tests/all/all-<rom>-montage.png and all-newer-switches-montage.png. ROMs and savestates deleted; scratch is 4.7 MB.

## Tests
- qol.test.ts (AOS_ROM, maxWorkers=1): 27/27, incl. '500 seeded random full combinations' (70 s)
- qol-fuse.test.ts (AOS_ROM, maxWorkers=1): 3/3, incl. '50 random combinations per Fuse output' (54 s)
- npx tsc -p tsconfig.json --noEmit: exit 0 (before and after the test edits)
- node tools/build-diamond.mjs --check: templates up to date
- ds-alloc-check --rom <clean ROM>: OK, no conflicts
- Full vitest suite (AOS_ROM, --maxWorkers=2, one pass, no worker died): 51 files, 1050/1050 passed, 20.6 min; per-file counts in the summary (diamond-all 15, incl. 2 new)
- tests/diamond-all.test.ts alone: 15/15 (the new ruleset/Kaizo baseline passes the DS-off identity and allocation checks; the emulator case now has 5 fights with the new checks)
- Emulator matrix: diamond-all-roms + diamond-all-smoke, 8 ROMs x 12 targets x 1800 frames, run one at a time: 96/96 fights passed, every new check passed, 0 watchdog events, peak 27/46 room slots, 78/135 particles
- Emulator: Graham fight re-run on all 8 ROMs with the final script: 8/8
- Emulator: ruleset-roms (seed 424242, no Kaizo pair) + ruleset-smoke gym through the updated smoke: 12/12, Kaizo Graham found from the ROM
- npx vite build: exit 0; PUBLIC_BUILD=1 npx vite build: exit 0; npm run build:public: exit 1, refuses as required

## Known gaps
- Death phase 2 double + 25 % together, with every other mod on and Soma standing still: 341-388 game frames in 480 emulator frames (19-29 % lag frames) while both Deaths fight. The extra updates are exactly right. No preset has both switches; this is measured, not profiled or fixed.
- Stacked Balore: the 'copy hand exactly on an original hand' share (18-59 % of 9 samples per fight) comes from a fight with no bot, where the hands spend much of the time at rest on their shared anchors. It is not comparable to last round's bot-fighting 2-36 %, and it is reported only, not checked.
- The vitest emulator case needs Balore's fight at 1800 frames: at 600 frames his hands had made no wind-up choice yet (draws 0), so the first version of the new test failed. It is now split into two runs.
- Not run this round: real hardware, a human play-test, QoL softcore death, soft reset or save/load in the Death or Balore fights, the other ruleset-smoke parts (boot, combo, julius, weapon, chaos, kaizo final-form comparison) and the Kaizo final form (+25 %) in the all-mods matrix. The new Graham check only covers his first form.
- Still open from earlier rounds: doubleBaloreTogether-dedupe.mjs does not know the new fist hitbox check; tools/verify/doubleBaloreTogether and tools/verify/dbt2 are out of date; the phase-1 scanline loss and lag with four independent fists; the ruleset's high phase-2 lag on Balore (not profiled).
- test-status.json and DIAMONDSOUL-DESIGN.md still quote the older 7-ROM / 84-fight matrix as history; I did not edit them.
- The user's request to restart the server was not part of this step; no dev server was started or restarted.
