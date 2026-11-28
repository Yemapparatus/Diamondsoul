# julius

## Summary
WORK PACKAGE JULIUS is done: the twin is back to a fixed 500 HP by default, and both Juliuses are now always drawn with the right graphics tiles. The emulator shows 0 garbled frames with the fix, against 42-61% of frames without it, and the same gameplay.

(1) Twin HP. The registry default for `mode` is now 'twin' with twinHp 500. 'twinShare' (a share of Julius's HP) stays a choice, and the choice order and codec indexes are unchanged. Every DiamondSoul share link carries each parameter, so old links keep the mode they were made with:
- a link from before the share keeps 'twin' (500 HP);
- a link from 2026-10-19 with the mod on keeps 'twinShare' (a full copy). A unit test checks this using the exact link bytes.
- I also changed juliusTwinOptions to fall back to 'twin', and changed the defaults in the smoke and ROM-build scripts. The presets pick up the new default automatically.

(2) Graphics, root cause (confirmed by disassembly and in the emulator). Julius's body graphics are stored as four 4 KiB "pages", and only one page at a time fits in his VRAM slot. Each animation frame needs one particular page. When his frame changes and the slot holds another page, his animation code queues a load of the right page for the next VBlank.
- The twin's spawn code finds the graphics already loaded, so it shares the same slot.
- Whenever the two Juliuses show frames from different pages, one of them is drawn with the other's tiles. That is the scrambled body the user saw, in about half of the frames with both on screen.
- Giving the twin its own slot is not possible. I measured which VRAM units are in use in his room: units 0-7, 14 and 15 are taken, Grand Cross loads into 8-11, and every one of the 55 red and 24 blue souls loads into unit 13 (or 12 for a second one).

(3) Fix: a page multiplexer. The option flag JTF_MUX is set by the engine and always on.
- While the twin stands, both Juliuses and their afterimages draw through a new draw routine, jt_draw, installed in each entity's draw callback field. When the twin is gone, Julius's normal draw routine is put back. No original game code byte is changed.
- jt_draw runs in the game's draw pass, after every entity update of the frame. Once per frame it picks the page the slot should hold and queues it after any page the updates queued, so it is the one actually in VRAM at display time.
- Anything whose frame needs a different page is skipped for that frame. With one Julius on screen, or both on the same page, both are drawn as in the game. With different pages they take turns frame by frame.
- An afterimage created this frame has already been drawn before the decision (new sprites go to the head of the draw list), so it decides the page for that frame.
- It only affects drawing: in A/B runs from the same savestate the gameplay traces were identical, and lag frames were the same with and without it.
- The new state uses a second RAM block, 0x0203F2D0 (0x10 bytes), which I added to layout.json, the alloc-check design map and the design-doc RAM table. The module code is 1756 bytes of its 0x1000 slot.

(4) Tooling. tools/emu/scripts/juliusTwin-gfx.mjs is new. It compares every drawn part of both Juliuses and their afterimages against the ROM page that frame needs, tile by tile. It runs each scenario twice from the same savestate, with the multiplexer off and on, compares the gameplay traces up to the first lag frame, counts lag frames, and saves off/on screenshot pairs of the same frames. The smoke script now also checks that the draw routines are swapped in while the twin stands and put back afterwards.

(5) Records and docs.
- The juliusTwin row in test-status.json stays 'emulator-smoke', with a dated note added.
- docs/DIAMONDSOUL.md section 13 is updated: status, description, parameter table, how the graphics fix works, the human test procedure (now includes watching for scrambled Juliuses) and known limits. Also updated: the status row, the summary paragraph, the links paragraph, the RAM table and the list of emulator scripts.
- Also updated: DIAMONDSOUL-DESIGN.md (3.10, Q8, RAM map), bosses.md section 8 (the verified paging details), EMULATOR-TESTS.md and README.md.

Note on templates: adding the RAM block to layout.json changes the source hash of every template, so I ran the full `node tools/build-diamond.mjs`. All templates were regenerated from the sources as they were at that moment, and `--check` now reports them up to date.

## Emulator
All runs used the headless mGBA 0.10.5 runner (no window), the gym's late loadout and god mode. ROMs were built with the project's own code: vanilla with the twin at 500 HP, vanilla twinShare, IronSoul+QoL seed 424242 (Fuse IronSoul + QoL IronSoul) and CopperSoul2026+QoL seed 424242.

Before the fix (game behaviour, old ROM): the gfx record and page tracking showed 730 of 1800 frames (40%) with a Julius drawn from the wrong page. Screenshots showed scrambled body parts (scratch z-before.png).

Root-cause measurements:
- VRAM units in Julius's room: 0-7, 14 and 15 used; Grand Cross takes 8-11.
- Red souls (all 55) load into unit 13 and stay loaded; summoning blue souls load into unit 13 while active (24 blue souls checked).
- Only Julius's body and his afterimages (parent field +0x18) use the shared slot.

juliusTwin-gfx.mjs results (garbled frames, multiplexer off → on):
| ROM | both fight, 2400 frames | bot hits the twin, 1200 frames | twin's death animation, 911 frames |
|---|---|---|---|
| vanilla, twin 500 HP | 1084 → 0 | 313 → 0 | 70 → 0 |
| IronSoul+QoL / CopperSoul2026+QoL | 1010 → 0 | 244 → 0 | 37 → 0 |
| vanilla, twinShare | 1474 → 0 | 793 → 0 | 54 → 0 |

- Gameplay traces were identical off and on over all 2400 and 1200 frames, and lag frames were equal (0 in the fights; 2-5 during the death animation in both runs).
- Julius alone (no twin): none of his own parts garbled. The game itself occasionally draws his dash afterimages from the wrong page (2 frames in 1200); that is unchanged.
- During page conflicts each Julius is shown every other frame (multiplexer counters for vanilla twin 500: 874 conflict frames, 848 queued page loads).
- An earlier version cost one lag frame on the Fuse ROMs. Moving to a single tight particle-slot scan per frame removed it.

Visual evidence (scratch): off/on pairs of the same frames (`*-off-on-montage.png` under gfx/<rom>/, and z-pairs.png) and consecutive conflict frames showing the turn-taking (z-turns.png).

Smoke test: 46/46 checks on all 4 ROMs. Twin spawned with 500 HP (twinShare: 6000 vanilla, 9999 Fuse ROMs), Julius held at 1 HP, both kill orders, the hooks-off toggle, vanilla defeat. New checks: draw routines swapped in while the twin stands and put back after.

Scratch is cleaned up: ROMs and savestates deleted; PNG montages and JSON reports kept (2.7 MB) in scratchpad/pt1-julius/.

## Tests
- npx tsc -p tsconfig.json --noEmit: pass
- AOS_ROM=<clean ROM> npx vitest run tests/diamond-juliusTwin.test.ts: 20/20 pass (148 s). This includes the existing smoke test (twin at 500 HP, draw routines swapped in and back) and a new emulator graphics test (multiplexer off: garbled frames > 0; on: 0; same gameplay; the twin's death animation clean).
- npx vitest run tests/diamond-framework.test.ts tests/diamond-card-dom.test.ts tests/diamond-templates.test.ts tests/diamond-gym.test.ts: 51 pass, 4 skipped. In framework and card-dom I changed only the one line each that expects the juliusTwin default.
- AOS_ROM=<clean ROM> npx vitest run tests/diamond-pipeline.test.ts tests/diamond-share.test.ts tests/diamond-ui.test.ts tests/diamond-review.test.ts tests/diamond-card-public.test.ts: 24/24 pass (DiamondSoul off / no mod on stays byte-identical)
- AOS_ROM=<clean ROM> npx vitest run tests/diamond-all.test.ts tests/pipeline.test.ts: pipeline.test.ts passes. diamond-all.test.ts has 9 failures, all caused by the concurrently added deathPhase2 modules: the hook index list, deathPhase2 using the double-copy spawn record 0x0203F2B8, and the all-mods settings count (DS_MODS.length) in tools/emu/scripts/diamond-all-lib.mjs. juliusTwin's two RAM blocks are covered by that test's logic.
- node tools/build-diamond.mjs (full rebuild), then --check: 'DiamondSoul templates are up to date.'
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: 'OK: no conflicts' (after adding julius.mux 0x0203F2D0+0x10 to the design map)
- npx vite build: ok; PUBLIC_BUILD=1 npx vite build: ok; npm run build:public: exit 1 (refuses, as required)
- node tools/emu/scripts/juliusTwin-smoke.mjs --dir <4 ROMs>: 46/46 checks pass on each of jt-vanilla-twin, jt-vanilla-share, jt-IronSoul-twin-424242 and jt-CopperSoul2026-twin-424242
- node tools/emu/scripts/juliusTwin-gfx.mjs --dir <4 ROMs> --frames 2400: all checks pass on all 4 ROMs (numbers in the emulator field)

## Known gaps
- When the two Juliuses' frames need different graphics pages (about 40% of frames with both on screen), each is drawn every other frame: a 30 Hz flicker that looks see-through on GBA hardware. This is the trade-off for correct tiles without extra VRAM, which is not available. Not human-tested.
- If both Juliuses create afterimages in the same frame on different pages, one afterimage can show one scrambled frame. Not seen in the emulator.
- The game's own afterimage glitch (Julius's dash trails drawn from the wrong page after his frame moved on) remains when Julius is alone; the multiplexer only runs while the twin stands.
- tests/diamond-all.test.ts fails 9 tests because of the concurrently added deathPhase2 modules: hook index list, their use of spawn record 0x0203F2B8, and the all-mods settings count in tools/emu/scripts/diamond-all-lib.mjs. That needs an integration or Death-package update; juliusTwin's two RAM blocks are covered by that test's logic.
- The full template rebuild was required by the layout.json change and regenerated every module's template from the sources as they were at that moment. Other agents editing asm should rebuild again after their own changes.
- The full ~22-minute test suite was not run; the juliusTwin, framework, card-dom, templates, gym, pipeline, share, ui, review, card-public and all-mods suites were.
- Not exercised in the emulator (as before): soft reset, QoL softcore death or reload during the twin phase. The draw-routine swaps live in the entities and disappear with them; a new fight resets the multiplexer state.
- With the hooks switched off (gym B or the kill switch), the draw routines already installed stay and keep working; Julius gets his normal draw routine back once the hooks run again after the twin is gone.
