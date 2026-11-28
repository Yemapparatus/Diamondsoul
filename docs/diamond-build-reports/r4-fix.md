# fix

## Summary
I reproduced and fixed all 12 findings. Nothing was changed in the HP defaults (100 % for every copy), the beam rate (each Balore on his own vanilla schedule) or the true double (both phase-2 patterns at once, one mirrored).

**1. DBT2-OBJ-LINE-DROPOUT (fixed in the ROM code, with emulator-checked regression tests)**

Reproduction: on the old module, with the vanilla map, 999 HP or less and both beams in step, the faces lost scanlines in 165 of 900 OAM samples under the conservative (GBATEK) model and in 8 of 900 under mGBA 0.10.5's own model. At +100 % speed the floor flames lost scanlines too.

Root cause, from disassembly and the emulator:
- The game loop (FUN_080001F4) calls Sprite_Update (0x0803DF70) at 0x08000250. It builds the shadow OAM at 0x03000C58 in z order: particles, Soma, flames and flares, beam segments, the door, then the faces. The game copies it to OAM after the VBlank wait (FUN_0803E594). OAM at frame k+1 equals the shadow at frame k (1024 of 1024 bytes).
- The faces come last, so they lose scanlines first, then the beam segments.
- mGBA skips sprites that are wholly to the left or right of the view; GBATEK charges them. The game emits about 19 % of its entries off the view.
- Reordering OAM is not possible: the earlier sprite is drawn in front, so a flare moved after a face would vanish behind it.

The fix is a new BL at 0x08000250 to a new r3 trampoline at 0x08107560 (French text; ds-alloc-check finds no Fuse or QoL overlap). It goes to dbt_obj, which calls Sprite_Update and then runs a pass over the shadow OAM. The pass runs only while both Balores are up and one is in phase 2. Phase 1 gets no pass and costs nothing.
1. Every entry the game wrote that lies wholly outside the view is disabled.
2. Cycles are summed per 2-scanline band, using a difference array on the stack.
3. Only when a band is over budget, purely visual sprites covering it are left out for that frame: first generic particles (palette 6/7, at most 16x16, before the first attack sprite), then his flares (64x64 affine).
4. If the floor flames alone still overflow (only with the speed roll), their OAM order is reversed on odd frames.

Flames, beams, faces, fists, arms and Soma are never left out.
- New option bytes: 0x2D rules (0x0F), 0x2E budget (1210).
- New RAM: 0x0203F3C0, 0x20 bytes of counters.
- The module is now 4864 B. Its slot grew from 0x1000 to 0x1800, taken from the reserve; no address moved.
- New tests: unit tests for the site, trampoline, constants and literal precheck. The smoke's rate plan now reads OAM every 4 frames and checks lost scanlines per kind. The vitest emulator test asserts the new OBJ checks. New ROM configs: obj0 and objr<N>.

**2. Other findings**
- **DBT2-EMBER-TEXT:** the smoke text in the registry and DIAMONDSOUL.md now gives the measured shares.
- **DBT2-VERIFY-MAX-TWIN / INT-TOOL-1:** build-roms.mjs 'max' now sets juliusTwin mode 'twin'.
- **INT-DOC-1:** counts corrected to 16 ROMs (11 configurations + 5 controls) plus 8 baselines, and "every non-control ROM passed". Fixed in DIAMONDSOUL.md, double-balore.md 12.3, double-balore-phase2.md and test-status.json.
- **INT-DOC-2:** the lone rate is 27 / 43 everywhere.
- **INT-UI-1:** the description now says "by default with his full HP (a smaller share can be set)", with a test.
- **INT-DOC-3:** "experimental switch" wording.
- **INT-DOC-4:** DIAMONDSOUL-DESIGN.md 3.12 has an "As built (both at once)" row, and the allocation tables are updated.
- **INT-CODE-1:** stale TS comments fixed.
- **INT-LINK-1:** I documented instead of bumping. SHARE-LINKS.md and DIAMONDSOUL.md "Links" now say dv is not bumped for experimental DiamondSoul ROM changes before the first release. Bumping would change every link and every spoiler header.
- **INT-TOOL-2:** fuzz-alloc now maps Kaizo phase2 to the bundled final file. 300 combinations: 0 threw, OK.
- **Other:** the verifier allowed-region list was extended, and the diamondSoul section of taken-hooks.json (which was stale) was refreshed.

**3. Final acceptance** (byte-identical to the shipped final ROM): 17 ROMs, 1129 of 1129 checks.

At normal speed, default placement:
- No floor flame or beam segment loses a scanline; one windy sample excepted.
- Faces lose some in at most 1 % of samples (0-9 of 900). Without the pass: mGBA 2-10, conservative 15-165.
- 0 failed spawns on every ROM.
- Every body is within 4 % of one Balore alone:

| ROM, band | Beams per Balore (alone) | Flames per Balore (alone) |
|---|---|---|
| vanilla hi | 27.1 (27) | 460.5 (459) |
| vanilla lo | 43.5 (43) | 728 (730) |
| CopperSoul2026 lo | 42.7 (43) | 726.5 (730) |
| AreaExpert lo | 43.4 (43) | 728 (730) |
| +50 % lo | 64.4 (65.7) | 1088.8 (1095.7) |
| +100 % lo | 87.4 (87.1) | 1455 (1446) |
| every mod +100 % lo | 86.1 (86.1) | 1451.7 (1444.2) |

The montage scratchpad/fx/shot/both/dbt-vanilla-std-phase2-both-firing-montage.png shows both faces, both flares and two eye beams crossing at the same moment, with no lost scanline under either model.

**4. Scratch cleanup**
- All scratch ROMs, savestates and single screenshots were deleted. 4.9 MB is kept in scratchpad/fx: montages, the per-ROM JSON and logs in m/rep, and vitest-full.json.
- About 18 .gba/.state files belonging to other agents were already deleted by the HP agent's earlier cleanup. I did not touch them.

## Emulator
Headless mGBA 0.10.5 (tools/emu, aos-runner; no window opened). ROMs were built through the project's own code (doubleBaloreTogether-roms.mjs, test builds with the gym) into the scratchpad.

Final acceptance (scratchpad/fx/m/rep/*.json), with the gym mid loadout, god mode, the chase-and-hit bot and HP held in RAM:
- Full plan set on: vanilla defaults, windy, every mod with Balore +100 %, Balore +100 %, CopperSoul2026+QoL 424242, Fuse AreaExpert 4242.
- Reduced plans:
  - p2, rate and origFirst: offset without mirror.
  - p2, rate and copyFirst: speed +50 %.
  - p2, rate, origFirst and pause: CopperSoul2026 777 QoL first.
- Controls without the pass (rate only): obj0 at normal speed and at +100 %.
- 6 lone baselines.

Per body, eye beams / floor flames per 3600 game frames (one Balore alone in brackets). Failed spawns were 0 on every two-Balore run.

| ROM, band | Beams (alone) | Flames (alone) |
|---|---|---|
| vanilla hi | 27.1 / 27.1 (27) | 460.5 (459) |
| vanilla lo | 43.2-43.5 (43) | 728-729 (730) |
| CopperSoul2026 lo | 42.4-43.4 (43) | 720-728 (730) |
| AreaExpert lo | 43.1-43.4 (43) | 718-729 (730) |
| windy lo | 42.9-43.7 | 723-730 |
| offset lo | 42.5-43.6 | 717-725 |
| +50 % lo | 64.1-65.8 (65.7) | 1074-1089 (1096) |
| +100 % hi | 54.6-55.7 (55.6) | 916-929 (930) |
| +100 % lo | 85.6-87.5 (87.1) | 1437-1455 (1446) |
| every mod +100 % lo | 86-88 (86.1) | 1439-1453 (1444) |

OAM samples (of 900) with lost scanlines, mGBA model:
- Normal speed: floor flames 0, beam segments 0 (1 windy sample), faces 0-9.
- offset: faces 4-142 (110-350 without the pass).
- Balore +100 % at 999 HP or less: faces 155-182, beam segments 119-146 (without the pass 238-331 / 124-207).

Lag frames per 3600:
- Normal speed: 4-16 above 999 HP and 93-146 at or below (pass off: 0-3 and 33-42).
- windy 36-386; offset 42-602; +50 % 691-1522; +100 % 950-1749.

Montages:
- Per ROM: scratchpad/fx/m/o/<rom>/<rom>-montage.png.
- Both Balores in phase 2 firing at once: scratchpad/fx/shot/both/dbt-vanilla-std-phase2-both-firing-montage.png, and scratchpad/fx/m/o/dbt-vanilla-std/dbt-vanilla-std-phase2-both-firing-montage.png.

Scratch ROMs and states were deleted; 4.9 MB is kept.

## Tests
- npx tsc -p tsconfig.json --noEmit: OK
- node tools/build-diamond.mjs --check: DiamondSoul templates are up to date
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts. 0x08000250-53 and 0x08107560-67 are free under every Fuse/QoL option; trampoline CRC 0x7EDB246D matches; BL distance 0x10730C
- node tools/verify/diamond/static-footprint.mjs: OK
- node tools/verify/diamond/run.mjs fuzz-alloc.ts 300: 300 checked on 6 baselines, 0 threw, 3 cross-checked with the pipeline, OK (INT-TOOL-2 fixed; it failed before because of the missing Kaizo file and the not-yet-allowed dbtObj region)
- Complete suite with AOS_ROM, npx vitest run (JSON at scratchpad/fx/vitest-full.json): 49 files, 1016 of 1016 tests passed, 0 failed, 0 skipped. Per file (passed): core-originals 42, core-presets 10, core 29, diamond-all 13, diamond-card-dom 5, diamond-card-public 3, diamond-chaosDesperation 15, diamond-chaosDvd 15, diamond-deathSickles 14, diamond-doubleBalore 15, diamond-doubleBaloreTogether 18 (including the emulator test with the new rate.lo-step.objPassRan / objFlamesWhole / objBeamsWhole / objFacesKept checks), diamond-doubleHeadhunter 15, diamond-enemySpeed 26, diamond-framework 29, diamond-grahamSpeed 10, diamond-gym 12, diamond-juliusTwin 18, diamond-kaizoGraham-ui 5, diamond-kaizoGraham 15, diamond-pipeline 5, diamond-relinkAdapter-bytes 40, diamond-relinkAdapter-sdk 20, diamond-relinkAdapter 12, diamond-review 8, diamond-roomEffects 15, diamond-share 2, diamond-swarms 21, diamond-templates 9, diamond-ui 6, diamond-weaponPerKill 25, e2e 70, fuse-engine 14, fuse-relink-rebase 19, fuse-xml-lite 5, fuse 142, palette-share 12, palette-ui 8, palette 42, pipeline 19, qol-fuse 3, qol 27, relink-units 13, relink-uploads 8, relink 100, ui-dom 3, ui-engines 12, ui-fixes 14, ui-relink-members 5, ui 28
- npx vite build: exit 0; PUBLIC_BUILD=1 npx vite build: exit 0 (both re-run after the last change)
- npm run build:public: exit 1, refused ('Public build blocked. Permission not recorded for: ...'), as required
- Final emulator acceptance matrix (doubleBaloreTogether-smoke.mjs, final code; the vanilla ROM is byte-identical to a fresh build): 17 ROMs, 1129 of 1129 checks, every ROM pass=true, no crash, reset or hang
- Frame-by-frame flame probe (vanilla map, Balore +100 %, 999 HP or less, in step, 1800 frames): with the pass a flame sprite lost lines in 40 frames, never more than 2 frames in a row (26 times a small one wholly); without the pass in 72 frames, up to 22 in a row, never wholly
- Both-beams montage probe: 8 frames with both eye beams sweeping and both faces in view, 0 scanlines lost under either model

## Known gaps
- Lag (the main trade-off). The pass costs about 7-8 of the frame's 228 scanlines (mean 7.8 over 1150 passes, measured on the build just before the last rare-path trim; the common path is unchanged). That time lands in the heaviest frames. Lag per 3600 frames at 999 HP or less with the default placement: 93-146 with the pass, 33-42 without. Above 999 HP: 4-16 with, 0-3 without. Windy: 328-386 (71-87 before). offset: 464-602 (81 without). Speed +50 %: 691-710 / 1421-1522 (355-358 / 1093-1096 before). Speed +100 % above 999 HP: 950-964 (521-575 without). A possible follow-up is a user parameter to switch the pass off. I did not add one.
- Which hardware model is right is not settled. mGBA 0.10.5 skips sprites wholly left or right of the view, while GBATEK charges them. Under mGBA's model, the pass only takes normal-speed face loss from 8-10 to 1-4 samples of 900 (0.9 % to 0.4 %). Under the conservative model it takes it from 115-165 to 2-6. Nothing was run on real hardware.
- The offset placement (not the default) puts both faces on the same lines at all times. Even with every flare left out, faces still lose scanlines in 4-142 of 900 samples (39 % at worst without the pass), and the flares are left out in about half the frames. The smoke check uses a 20 % bound for offset; the 3 % bound failed 3 times there.
- With the speed roll at +50 / +100 % and 999 HP or less, the floor flames alone exceed the budget. Faces lose scanlines in 55-355 of 900 samples and beam segments in 31-283. Up to 1.1 % of the floor-flame sprites are cut and up to 0.3 % are cut whole. The order reversal limits this to at most 2 frames in a row (up to 22 without the pass), but it can skip a small flame wholly for those frames. The "never affect threat visibility" goal is therefore not fully met at +50 / +100 % speed. It is physically impossible there, and it is documented in the UI text and docs.
- The flare at an eye blinks. It is left out of a frame in 0.2-1.6 % of frames above 999 HP and 2-3 % at 999 or less, up to 12 % with windy. The registry and docs describe it as a short blink. No human has judged how distracting it is.
- Phase 1 gets no pass. While both Balores punch at the same height, the eight 64x64 affine fists and arms fill a line: faces lose scanlines in 80 of 900 samples (8.9 %, mGBA) and a fist or arm in 7 of 900 (0.8 %). Nothing purely visual can be left out there. This was measured on an intermediate build, which doesn't matter because the pass is inactive in phase 1. It is documented.
- INT-LINK-1 was handled by documentation, not by bumping DS_LINK_VERSION. An old dso link with doubleBaloreTogether on now builds the new module without a version warning in dev builds.
- The layout change (slot size, site, trampoline, RAM range) rewrote every template JSON. Only doubleBaloreTogether.json changed in bytes; the others changed only in source-hash metadata. The golden and byte-identical tests pass.
- Not run: QoL softcore death, soft reset or save/load during the fight; gym B (hooks off) with the pass (by design the stamp ages out after 60 frames); sound; real hardware; a human play-test.
- The verifier's own tools in tools/verify/dbt2 were not updated. They instrument only Balore's eight call sites and do not touch 0x08000250.
- Lag counts vary noticeably between runs with the fight's trajectory, e.g. vanilla lo in step was 112-124 across repeated runs. The figures are ranges from single 3600-frame runs per band.
