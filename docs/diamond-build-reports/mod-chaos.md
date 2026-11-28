# mod-chaos

## Summary
Both Chaos mods are implemented. The emulator smoke tests passed on 6 test ROMs per mod.

Spiral DVD Chaos (chaosDvd)
- Frame hook 5. Code in slot 0x087B2000 (544 B); RAM at 0x0203F200.
- What it does: in room 11:22 each phase-2 core in its fight state (state 1) moves on both axes by the speed. It reverses an axis at the box edge, like the DVD logo. It writes only the core's screen position +0x40/+0x44.
- What it does not touch: no vanilla byte besides the core's two frame-hook sites, and never Fuse's Spiral constants. Spikes, orbs and the new snake fire from wherever the core is at that moment.
- Option block, written by the TS: speed (registry 0.01-px unit, stored 16.16), start direction, box, room gate and flags.
  - Start direction: one of 4 diagonals, rolled per seed from stream "chaosDvd/direction" and printed in the spoiler. A future registry param 'start' can fix it; the code is already prepared for it.
  - Flags: spikesOnly, flash, mirrorDouble, and a test flag (test builds only) that lets the gym mailbox dvdSpeed at 0x0203F0A0 override the speed.
- Calibration seen in the emulator:
  - The camera in 11:22 is fixed at scroll (0,48), so screen bounds equal arena bounds.
  - The core is a 26-px black disc. A second black disc at the centre is part of the background and stays put.
  - 'screen' box = core centre x 16-224, y 16-128 (bottom keeps it above the floor line at y 143).
  - 'eyes' box = x 48-192, y 40-120.
- Double Chaos decision:
  - Default: both cores start in the same frame, at the same spot, in the same direction, so they move stacked as one double emitter. The spoiler says so; the existing compat warning stays.
  - mirrorDouble (test): the second core starts with the mirrored X direction.
- The spoiler reports the spike type read from the ROM (vanilla 12 or Fuse Spiral 177), the core count and Fuse eye respawn.

Desperation snake (chaosDesperation)
- Frame hook 8. Code in slot 0x087B2800 (736 B); RAM at 0x0203F220.
- Trigger: for each core in state 1 with 0 < HP < threshold, it counts the live heads attached to that core. This count is the stateless "already spawned" marker. Below 1 + extraSnakes, it spawns one more.
- Before each spawn, an all-or-nothing check that BoneDragonCreate cannot fail half way:
  - 1 particle slot;
  - 8 slots in the range GetRoomEntitySlot will use;
  - a work-heap block of at least 182 words (walked like FUN_0806C2CC);
  - 2 free affine matrices.
- The spawn: optional cue PlaySound(0x77), which is the snake's own cry. Then BoneDragonCreate(core,0,0) through a local bx r12 veneer. A second extra snake waits 120 frames.
- RAM records the last result and the free counts for the harness.
- v2 (doubleChaos=staticBuffer, test):
  - The engine also writes the EXPECT-checked BL at 0x080A57F4 to trampoline 0x081075B0 (scratch r3), which leads to desp_heap_alloc.
  - desp_heap_alloc runs the vanilla allocator first. Only when that fails during our own spawn does it hand out a zeroed 720-byte block at 0x0203F400.
  - The head's vanilla free call releases it. A reclaim step hands it back if a head disappears without freeing it.
- Double Chaos v1: no extra snake. The spoiler shows "Not in effect: desperation snake with Double Chaos (... leave 127 words ..., a snake needs 182 ...)". A second extra snake without v2 is noted the same way, because only 138 words are left after the first.

Common to both mods
- Neither mod rolls anything else.
- Gym test HP for the core = threshold + 50 (the gym already did this).
- Both are `implemented: true` in their impls. test-status.json still has to be updated; that change is listed for the integration step.

## Emulator
All runs used the headless runner (.tools/mgba/0.10.5 aos-runner.exe, HLE BIOS, windowsHide). No window opened.

**ROMs** (tools/emu/scripts/chaosDvd-roms.mjs; gym + both mods; all in scratchpad/dschaos/roms):
- vanilla: clean ROM, chaos=Vanilla;
- cs2026: CopperSoul2026 + QoL, Fuse first, Spiral;
- cs2026-qf: QoL first, eyes RespawnFastWeak;
- double: chaos=Double, eyes RespawnClassic;
- double-static: Double Chaos with mirrorDouble and staticBuffer;
- options: 1.00 px/frame, spikes only, eye box, flash, threshold 1000, 2 extra snakes, no cue, staticBuffer.

**Route:** new game, mailbox god 1, mailbox gym target 11 (Chaos core, late loadout), then wait frame-exactly for core state 1.

**chaosDvd** (chaosDvd-smoke.mjs, per-frame track of 600 frames; scratchpad/ds-shots/chaosDvd/<variant>/):
- The core starts at its vanilla spot (120,80).
- Every frame where the dispatcher ran, it moved exactly 0.5 px on each axis: 596 of 600 frames were full steps, the rest were bounce clamps. It never left the box (0 frames outside). It reversed x once and y three times; the RAM bounce counter agrees.
- Double Chaos: the cores stayed stacked every frame. With mirrorDouble they mirrored exactly (x1 + x2 = 240).
- Spikes-only ROM: it moved only during the spike attack (134 frames, step 1.0) and stayed still otherwise. All 3 bounces set the white flash (+0x2D).
- Mailbox dvdSpeed 0.75 gave 0.75 px steps.
  - The first run on double-static failed this check with 48/60 full steps. The tick counter showed 11 frames in which the game froze all entities (hit-stop: the dispatcher did not run, so the core correctly did not move). The check now discounts frozen frames and passes.
- A bot walked Soma under the moving core and hit it: HP 3000 to 2997/2999 at positions such as (82,85) and (34,123.5), so the hurtbox moves with the disc.
- The montages show the yellow box and the cyan track bouncing like the DVD logo. The moving black disc is the core sprite; a stationary disc at the centre is part of the background.

**chaosDesperation** (chaosDesperation-smoke.mjs; scratchpad/ds-shots/chaosDesperation/<variant>/):
- One vanilla snake per core.
- Mailbox bossHp 0 set the core to the threshold + 50 (550). No spawn in 120 frames.
- A RAM write of HP 450 produced a second head 4-5 frames later, exactly once: in 600 more frames the count never grew and the spawn counter stayed 1. At the check: largest heap block 319 words, 21 free matrices, 127+ free particle slots, 36 free room slots. Screenshots show both snakes.
- Double v1: no extra snake. RAM result 'no heap block', largest block 127.
- double-static: exactly one extra snake from the static block (uses 1, block marked used, size 180).
- options: 2 extra snakes 120 frames apart (heads 3), the second from the static block once the heap was down to 138.
- Kill: HP set to 1, then the bot hit the core. The core entered state 3, every head entered dying state 10 and disappeared, the static block was handed back (used 0), and the ending room 0x0852362C loaded (about 650 frames).
- High-water marks stayed at or below 35 of 46 room slots and 92 of 135 particle slots.

**Watchdog:** result ok on all 12 smoke runs and the 12-target gym matrix: no crash, hang or reset.

Not observed in the emulator: whether the cue sound is audible (headless), and the eye respawn itself (its timer is longer than the runs).

## Tests
- npx tsc -p tsconfig.json --noEmit -> passes (exit 0)
- AOS_ROM=... npx vitest run tests/diamond-chaosDvd.test.ts tests/diamond-chaosDesperation.test.ts tests/diamond-templates.test.ts -> 38 passed, 1 failed. All 15 + 15 tests in my two files pass. They check:
- the asm constants against the TS layout;
- template slot, holes and RAM;
- the EXPECT bytes against the clean ROM, and the BL and trampoline encodings;
- option blocks, RNG independence, spoiler lines and notes on synthetic ROMs;
- the SITE_CHANGED, trampoline-changed and DIAMOND_PRECHECK refusals;
- on the real ROM: the clean ROM; CopperSoul2026+QoL with Fuse first (seed 424242, area rando + dead-end boss shuffle, Spiral); QoL first with eyes RespawnFastWeak; QoL off; fuse:AreaExpert (Double Chaos) with eyes RespawnClassic; fuse:DoorAllBosses. Only my allocation and the marker table change, for v1, v2 and both mods together;
- one headless-emulator test per mod.
The one failure is diamond-templates 'are up to date': build-diamond --check reports only vendor/diamond/availability.json as stale. That file belongs to the roomEffects owner; my templates are up to date.
- node tools/build-diamond.mjs --check -> core, chaosDvd, chaosDesperation, deathSickles, gym and roomEffects each 'self-check OK'. Overall it exits 1 only because of vendor/diamond/availability.json, which is not my file. An earlier run in this session, before that file changed, ended 'DiamondSoul templates are up to date.'
- node tools/re/diamond/ds-alloc-check.mjs -> 'OK: no conflicts'. Includes the 0x080A57F4 site 'bl 0x806C2CC' and the zero DS block.
- AOS_ROM=... npx vitest run on the other diamond suites:
- diamond-gym (12), diamond-share and diamond-ui pass;
- diamond-pipeline: 2 EXPECTED failures. Its 'every unimplemented mod = golden ROM' test reads test-status.json, which still says implemented:false, so it switches on my now-working mods;
- diamond-framework: 3 EXPECTED failures (see contract changes), one of which crashes the worker with OOM because vitest diffs two 8 MiB arrays.
- npx vite build -> ok; PUBLIC_BUILD=1 npx vite build -> ok; npm run build:public -> refuses (exit 1)
- node tools/emu/scripts/chaosDvd-smoke.mjs --dir <roms> -> 6/6 pass
- node tools/emu/scripts/chaosDesperation-smoke.mjs --dir <roms> -> 6/6 pass
- node tools/emu/scripts/gym-matrix.mjs --rom chaos-cs2026.gba (both Chaos mods on, CopperSoul2026+QoL) -> 12/12 gym targets pass, watchdog ok (regression: the hooks do not disturb other bosses)

## Contract changes
- src/core/diamond/test-status.json (shared; I did not edit it). Set:
"chaosDvd": { "implemented": true, "status": "emulator-smoke", "note": "2026-10-18 headless mGBA 0.10.5, gym -> Chaos core, late loadout, 6 ROMs (clean chaos=Vanilla; CopperSoul2026+QoL Spiral both orders, eyes RespawnFastWeak; Double Chaos + eyes RespawnClassic stacked and mirrored; 1.00 px/frame spikes-only eye box flash): 0.5 px/frame per axis, stays in the box, bounces on both axes, mailbox dvdSpeed, the moving core can be hit; no watchdog event (tools/emu/scripts/chaosDvd-smoke.mjs)." }
"chaosDesperation": { "implemented": true, "status": "emulator-smoke", "note": "2026-10-18 headless mGBA 0.10.5, same 6 ROMs: nothing above the threshold, exactly one extra snake below it (heap 319 -> spawn), none with Double Chaos v1, one from the reserved block with staticBuffer, two extras 120 frames apart with staticBuffer; the snakes die with the core and the ending starts (tools/emu/scripts/chaosDesperation-smoke.mjs)." }
This also fixes tests/diamond-pipeline.test.ts 'every unimplemented mod = golden ROM', because allUnimplemented() reads test-status.json.
- tests/diamond-framework.test.ts, three tests still treat chaosDvd as the 'not implemented' example:
(a) ~line 489 'with every mod off, or only unimplemented mods, returns the input itself':
- `expect(r.rom).toBe(rom)` now fails on two 8 MiB arrays, and vitest's diff runs the worker out of memory, which takes down the whole file;
- use a layer whose chaosDvd impl is marked unimplemented: createDiamondLayer({ impls: DS_MOD_IMPLS.map(m => m.id === 'chaosDvd' ? { ...m, implemented: false } : m) });
- drop or relax `DIAMOND_ENGINE_DEPS.impls.every((m) => !m.implemented)`.
(b) ~line 170 test-status agreement: fixed by the test-status change.
(c) ~line 708 'names the file _(ds)': the last block expects the real layer to write nothing with deathSickles + chaosDvd on. Use a still-unimplemented mod, or expect aosrand_9_(csqol)_(ds).gba.
- src/core/diamond/registry.ts (append-only, optional):
- chaosDvd: append the param { kind: 'choice', id: 'start', label: 'Start direction', default: 'seed', choices: [{value:'seed',label:'Rolled per seed'},{value:'down-right',label:'Down-right (test)',testOnly:true},{value:'down-left',label:'Down-left (test)',testOnly:true},{value:'up-right',label:'Up-right (test)',testOnly:true},{value:'up-left',label:'Up-left (test)',testOnly:true}] }. mods/chaosDvd.ts already honours it, and the stream is drawn either way, so a fixed choice never shifts the roll. Add its docs row because of the sync test.
- chaosDvd description: add 'It starts in a diagonal direction rolled from the seed (shown in the spoiler).'
- chaosDesperation extraSnakes help: 'The game's memory holds only one extra snake (after it 138 of the 182 words a snake needs are left); the second needs the reserved memory block (test option).'
- docs/DIAMONDSOUL.md (shared):
- Fix the intro line 'every mod is still a stub'.
- In sections 1 and 2 add Status: implemented, emulator smoke-tested (6 ROMs, see note).
- DVD: bounce boxes (screen = core centre x 16-224, y 16-128, the bottom kept above the floor line y 143; eyes = 48-192 x 40-120); start direction rolled per seed; moves only in the core's fight state (not in the intro or death); pauses with the game's entity freezes; the stationary background disc at the centre is scenery.
- Double Chaos: both cores move together, stacked; mirrorDouble (test) mirrors the second.
- Desperation: cue = snake cry 0x77; a second extra snake 120 frames later; v2 static block (site 0x080A57F4 + trampoline 0x081075B0 + RAM 0x0203F400, only with staticBuffer, refused by EXPECT if an IPS patch changed the call).
- Verification table: tests/diamond-chaosDvd.test.ts, tests/diamond-chaosDesperation.test.ts.
- Emulator scripts: chaosDvd-roms.mjs, chaosDvd-smoke.mjs, chaosDesperation-smoke.mjs (--dir runs every chaos-*.gba).
- docs/EMULATOR-TESTS.md (shared): list chaosDvd-roms.mjs / chaosDvd-smoke.mjs / chaosDesperation-smoke.mjs / chaosDvd-lib.mjs and the 6/6 + 6/6 results. Note that the game's hit-stop freezes entities, so the dispatcher skips those frames; CORE_TICKS at 0x0203F01C shows them. chaosDvd-roms.mjs sidecars include gym targets, so gym-matrix.mjs runs on those ROMs.
- docs/DIAMONDSOUL-DESIGN.md section 9 item 5 / chaos.md section 7.3, now answered in the emulator:
- the camera in 11:22 is fixed at scroll (0,48);
- the core sprite is a 26-px disc; the centre disc is background;
- heap before the desperation spawn is 319 words, 21 free matrices; Double Chaos leaves 127;
- the core's hurtbox follows its position;
- the core's death kills every attached head (incl. ours) and starts the ending at 0x0852362C.
- package.json (optional): "emu:chaos-roms": "node tools/emu/scripts/chaosDvd-roms.mjs", "emu:chaos-dvd": "node tools/emu/scripts/chaosDvd-smoke.mjs", "emu:chaos-snake": "node tools/emu/scripts/chaosDesperation-smoke.mjs".
- Not mine, seen during checks: vendor/diamond/availability.json differs from a fresh build (roomEffects owner), so build-diamond --check and the diamond-templates up-to-date test currently fail on it alone. If core.asm changes (e.g. the gym's hook-off mask), rerun node tools/build-diamond.mjs: my templates' sourceSha256 includes the core exports, though their holes resolve core symbols by name.

## Known gaps
- Nobody has played these fights yet. The 'screen' box lets the core sweep down to y 128, through Soma's standing height, and spikes spawn 24 px from the core, so a DVD pass right next to Soma may be harsh. The user's play-test decides; the 'eyes' box and speed are switchable.
- Contact damage of the moving core was not isolated: every run used god mode. The core has no on-hurt-player callback (+0x7C = 0), so no contact damage is expected, but this is inferred.
- The desperation cue (PlaySound 0x77, the snake's cry) cannot be heard in the headless runner. The run only shows that the call happens without a crash.
- A second black disc stays at the centre of the room. It is part of the background, not the core, but players may read it as a second core.
- The emulator runs did not separately check that each Spiral spike spawns at the moving core. That spikes and orbs fire from the core's current position comes from the code (they read +0x40/+0x44 at fire time); the montages are consistent with it.
- Fuse eye respawn: the ROMs with eyes=RespawnClassic and RespawnFastWeak passed, but the respawn itself (timer of 1200+ frames) did not happen inside the runs.
- Double Chaos v2 (staticBuffer) holds one reserved snake block at a time. The second core gets its extra snake only after the first core's snakes die. extraSnakes=2 with Double Chaos is reported as 'Not in effect'.
- Until the integration step applies the test-status.json change, 5 shared tests fail: 3 in diamond-framework, one of them crashing its worker with OOM, and 2 in diamond-pipeline. See contract changes.
- build-diamond --check currently fails only on vendor/diamond/availability.json, which another agent owns. My chaosDvd and chaosDesperation templates are up to date and self-checked.
- The 'start' direction parameter is supported by the engine but has no registry, UI or link entry until the registry gets the proposed parameter.
