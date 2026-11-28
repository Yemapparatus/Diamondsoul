# mod-death-rooms

## Summary
Both mods are implemented, and the headless-emulator smoke tests pass. Both mods should move to 'emulator-smoke'; I did not edit test-status.json because it is a shared file (see contract changes).

**Hard-mode Death (`deathSickles`)**
- `src-asm/diamond/deathSickles/` holds no code. It only declares the two vanilla instructions as EXPECT entries, assembled from mnemonics: `movs r0,#0x7F` at 0x080BE92E and `movs r0,#0x3F` at 0x080BE93C.
- The engine rewrites only the immediate byte of each instruction:
  - Hard: 0x3F at the normal site; the hard-mode site stays as it is.
  - Harder: 0x1F at both sites.
  - Hardest: 0x0F at both sites.
- A save in the game's own hard mode never gets easier. No core, hook or RAM is used. Each level prints a spoiler line.

**Windy / bouncy arenas (`roomEffects`)**
- `src-asm/diamond/roomEffects/room_effects.asm` is a port of Xanthus's windy and bouncy room modifiers: wind strengths, the 300/120/300/120-frame cycle, dust, bounce timing, hold-jump bounce. The file credits him.
- It runs as frame hook 1 and is gated by the core's boss context: fight bit, not defeated, no event, no forced input, Soma alive, not Julius mode, and a warm-up counted on BC_ARMED.
- Our own additions:
  - an option block: flags, a 16-bit warm-up, one mode byte per BossFlags bit, and a list of up to 4 "intro" update functions;
  - the bounce keeps its timer in our RAM, so no room slot is used;
  - the dust particle is null-checked, and the landing speed uses `asr`;
  - a "boss check": the effect runs only while a live entity of the room's boss exists and none of them runs a listed intro update.
- The boss check came from an emulator finding. Balore sets the fight bit when the room loads, then his cutscene entity waits with input free until Soma comes close. The first version blew wind during that wait.
  - The fix lists Balore's cutscene update (0x080B6881) as an intro.
  - The engine checks it in the final ROM through the literal at 0x080B67C4 and warns if it is missing.
- The same check stops the effect at the killing blow. Before, it stopped only once BossFlags was set after the death animation, about 290–750 frames later depending on the boss.
- `mods/roomEffects.ts`:
  - `applyModule` writes flags, warm-up, the mode byte for every boss in `api.arena()` (all owners, so Great Armor, Big Golem, Legion and Balore need no code of their own) and the intro list;
  - "random" is rolled per boss from `api.rng('boss/<boss>')`; the test option `rollPerEntry` writes 0x83 and the ROM picks with `ds_prng` on each entry; "both" (test only) is 3;
  - it writes one "Room effects:" spoiler line covering every boss.
- The Xanthus wind and bounce constants exist only in the assembled template (`vendor/diamond/roomEffects.json`). The public build uses the stub in `vendor-stub`; I checked that `rm_frame` appears in `dist/` but not in `dist-public/`.
- The build tool also rewrote three files that sit outside my `<mod>/` subdirectories, because those are its fixed output paths for this module: `vendor/diamond/roomEffects.json`, `vendor-stub/diamond/roomEffects.json`, and `vendor/diamond/availability.json` (now `included` instead of `placeholder`).

**Emulator tooling (new, in `tools/emu/scripts`)**
- `roomEffects-roms.mjs` builds test ROMs through the real TypeScript code. The Great Armor, Big Golem, Legion and Balore stubs count as implemented there, with swarms off.
- `roomEffects-smoke.mjs` samples every frame and runs the probes: gating, warm-up, wind cycle, push sign and strength, jump drift, bounces including hold-jump, a bot kill, nothing after the kill, and the per-entry pick.
- `deathSickles-smoke.mjs` counts sickles per frame against the mask.
- `roomEffects-matrix.mjs` runs everything. `roomEffects-survey.mjs` and `roomEffects-timeline.mjs` are calibration tools; `roomEffects-lib.mjs` is shared.

The allocation check passes (`OK: no conflicts`), and `build-diamond.mjs --check` passes.

## Emulator
Everything ran in the headless runner `.tools/mgba/0.10.5/bin/aos-runner.exe` (HLE BIOS, windowsHide); no window opened. Final run: `node tools/emu/scripts/roomEffects-matrix.mjs --out <scratchpad>`, about 2.3 minutes, every cell PASS, watchdog result ok everywhere. Screenshots are in `scratchpad/ds-shots/roomEffects/` and `scratchpad/ds-shots/deathSickles/`; the summary is `scratchpad/re/matrix.json`; the test ROMs (gym builds) are in `scratchpad/re/`.

**Room effects: Great Armor, Big Golem and Balore**
Run windy and bouncy on the vanilla map, on CopperSoul2026+QoL seed 424242 (windy; Great Armor behind 6:19, Big Golem behind 8:5, Balore behind 7:36) and on seed 777 (bouncy). All 12 boss-by-mode runs pass.

Gating:
- The effect never ran in the antechamber, during the door walk-in, during the 66-frame door-close input lock, during an intro, or before the fight bit.
- It never ran while input was forced: about 260 forced frames per boss, about 830 for Balore.
- The first active frame had BC_ARMED = 91, so the warm-up of 90 holds.
- Great Armor started at 106, because it only becomes a live entity (HP > 0) when it wakes as Soma approaches.
- Balore: 107 samples with his cutscene entity present, 0 of them active.

Windy:
- The phases ran exactly calm 119, left 300, calm 120, right 300, calm 120, left 300.
- The X-speed push had the wind's sign, with strengths 0x3000 (ground), 0x4A00 (air), 0x2000 (hit-stun) and 0x1000 (crouch).
- Straight jumps drifted -11 to -66 px in left wind and +20 to +74 px in right wind; calm jumps drifted 0 px.
- On the ground, Soma's X position moved in about half of the push frames.
- 37–57 dust particles per run.

Bouncy:
- 15–21 bounces per run; each rose at -4 px/frame for 4·px-6 frames.
- Holding jump through a landing gave 10-frame bounces that then decayed 10, 6, 2.
- A jump in the antechamber gave no bounce.

Kill (mailbox bossHp 1, then a bot attack):
- Every boss died.
- No active hook call after the frame with the killing blow, and none after BossFlags was set.
- A 240-frame probe afterwards (jumps) showed no wind and no bounce.
- Balore's death animation lasted about 290–350 frames between the killing blow and BossFlags, and the effect was already off during it.

Other probes:
- Per-entry pick (test option): over 6 PRNG states, Great Armor got windy 5 times and bouncy once.
- Extended run of all 12 gym targets, windy, vanilla: the cycle and gating hold everywhere. Some jumps did not move because the wind had pushed Soma against a wall. The bot could not kill Graham or Chaos phase 1 in 3600 frames, so stopping at the kill is unverified for those two.

**Hard-mode Death**
Gym to Death (mid loadout, god mode), 3000 frames of Soma idle, sickles counted per frame (room entities with update 0x080BDAF1):

| ROM | Normal game | Hard-mode game | Sickles seen / expected | Most alive |
|---|---|---|---|---|
| Vanilla (gym only) | one per 128 frames | one per 64 | 20/21 (normal), 40/41 (hard mode) | 2 / 4 |
| Hard | 64 | 64 | 40/41 | 4 |
| Harder | 32 | 32 | 81/82 | 7–8 |
| Hardest | 16 | 16 | 162/163 | 13–15, 25–27 of 46 room slots |
| CopperSoul2026+QoL 424242, Harder, every boss windy | 32 | not run | 49/50 | 8 |

- The hard-mode game was made by writing GameMode's high nibble at runtime.
- No crash, hang or slot exhaustion at any level.

## Tests
- `npx tsc -p tsconfig.json --noEmit`: clean.
- `AOS_ROM=... npx vitest run tests/diamond-deathSickles.test.ts tests/diamond-roomEffects.test.ts`: 29/29 pass in about 18 s. Real ROM: clean ROM; CopperSoul2026+QoL fuse-then-qol seed 424242; CopperSoul2026+QoL qol-then-fuse seed 777; Fuse AreaExpert without QoL, seed 4242 (boss shuffle, area and enemy rando, Double Chaos). Checks:
- EXPECT bytes equal the clean ROM.
- Only allocated bytes change, and never a byte Fuse or the QoL changed.
- Each mod alone, and both together, is deterministic.
- `generateCombined` gives `_(ds)`, the spoiler line and recomputed markers.
- DiamondSoul on with the mod off (parameters changed) is byte-identical to the base output.
- With the palette mod, still only allocated ranges change.
- The public stub refuses roomEffects and drops a challenge's arena part with a warning.
- asm constants equal the TS constants and the emulator library's offsets.
- `AOS_ROM=... npx vitest run tests/diamond-templates.test.ts tests/diamond-gym.test.ts tests/diamond-ui.test.ts tests/diamond-share.test.ts`: all pass, 9 + 19 tests. Side effect: diamond-templates resets `vendor/diamond/availability.json` to `placeholder`; see contract changes.
- `tests/diamond-framework.test.ts` and `tests/diamond-pipeline.test.ts`: expected failures until the integration step updates test-status.json (the implemented flags now differ: mine and other agents' mods). In the framework test:
- 'test-status.json agrees with the engine' fails.
- 'names the file _(ds)' fails.
- 'with every mod off…' runs out of memory: vitest diffs two 8 MiB arrays once the real chaosDvd (another agent's mod) writes.
In the pipeline test, the golden test fails because `allUnimplemented()` still switches on mods that are now implemented.
- `node tools/build-diamond.mjs --check`: 'DiamondSoul templates are up to date.' `--check --module roomEffects` and `--module deathSickles`: self-check OK.
- `node tools/re/diamond/ds-alloc-check.mjs`: OK, no conflicts.
- `npx vite build` and `PUBLIC_BUILD=1 npx vite build`: both build. `rm_frame` is in `dist/` and absent from `dist-public/`.
- `npm run build:public`: refuses as required (components without recorded permission).

## Contract changes
- `src/core/diamond/test-status.json` (shared file, not edited). Set:
```
"deathSickles": { "implemented": true, "status": "emulator-smoke", "note": "2026-10-18 headless mGBA 0.10.5 (tools/emu/scripts/roomEffects-matrix.mjs): gym Death, sickles counted per frame: vanilla 1/128 frames, Hard 1/64, Harder 1/32, Hardest 1/16; in a hard-mode game 64/64/32/16; CS2026+QoL 424242 Harder 1/32; up to 15 alive, 27/46 room slots, no watchdog event." }
"roomEffects": { "implemented": true, "status": "emulator-smoke", "note": "2026-10-18 headless mGBA 0.10.5 (roomEffects-matrix.mjs): Great Armor, Big Golem, Balore x windy/bouncy on vanilla, CS2026+QoL 424242 and 777: no effect before the fight, during door walk-in, intro or forced input; warm-up 90; wind cycle 120 calm/300 left/120/300 right; jumps drift -11..-66 / +20..+74 px; bounces incl. hold-jump; stops at the killing blow. Other bosses: cycle and gating checked; kill not automated for Graham and Chaos phase 1." }
```
Until this lands:
- `tests/diamond-framework.test.ts` 'test-status.json agrees with the engine' fails;
- `tests/diamond-pipeline.test.ts` golden tests fail (`allUnimplemented()` switches on implemented mods);
- the UI still shows 'not implemented yet'.
- `src/engines/diamond/mods/balore.ts` (not mine). The Balore windy/bouncy fallback is written entirely by `roomEffects.applyModule`; balore.ts only needs `implemented: true` (apply may stay empty, since the roomEffects line already names Balore). Then set test-status 'balore' to `{ implemented: true, status: 'emulator-smoke', note: 'arena effect via the roomEffects module; windy/bouncy on vanilla, CS2026 424242/777; no wind during his cutscene wait or intro; stops at the killing blow' }`. Until then a real build writes no Balore row, because unimplemented challenge mods are not in `api.arena()`. My tests and emulator ROMs use them as implemented stand-ins.
- `greatArmor.ts`, `bigGolem.ts`, `legion.ts` (swarms owner). Their arena effect comes from `roomEffects.applyModule`, which writes the single 'Room effects:' spoiler line for every boss and owner. These mods should not add their own room-effect line, only swarm lines. Their arena part is emulator-smoke-tested (Great Armor, Big Golem; Legion only in the extended run).
- `tests/diamond-templates.test.ts` (framework). The spawned build (line 103 ff.) passes `--asm-dir`, `--layout` and `--out-dir` but not `--vendor-dir` or `--stub-dir`. Every run therefore rewrites the real `vendor/diamond/availability.json` to `roomEffects: placeholder`, and the card then greys out the room effects. Fix: add `'--vendor-dir', path.join(tmp, 'vendor'), '--stub-dir', path.join(tmp, 'stub')` to the three spawnSync calls. Until then, run `node tools/build-diamond.mjs` after that test (`--check` reports the difference).
- `tests/diamond-framework.test.ts` line 499 ('every mod is a stub today') and lines 726–731 ('nothing implemented in the real engine yet') must change now that real mods are implemented. In the 'with every mod off…' test, `expect(r.rom).toBe(rom)` with the real chaosDvd now writing makes vitest diff two 8 MiB arrays and run out of memory; use a stand-in or compare `r.writes` instead.
- `vendor/PERMISSIONS.json`: the component `diamond-xanthus-room-effects` (framework's proposal) is now required. `vendor/diamond/roomEffects.json` holds the Xanthus-derived code, `vendor-stub/diamond/roomEffects.json` is the stub, and the sources are `src-asm/diamond/roomEffects/**`. Add `tests/diamond-roomEffects.test.ts` to its list in `tests/e2e.test.ts` if the alias test enumerates users.
- `src/core/diamond/registry.ts` (append-only, optional).
- Add to roomEffects `{ kind: 'bool', id: 'stopAtKill', label: 'Shared: only while the boss is up (not before it wakes or during its intro; stops at the killing blow)', default: true, testOnly: true }`. `roomEffectShared()` already reads `params.stopAtKill` and treats a missing value as true.
- roomEffects description: replace 'stops at the kill' with 'waits until the boss is awake and its intro is over (Great Armor wakes when you come close; Balore after his cutscene) and stops at the killing blow'.
- Balore summary: add 'after his intro'.
- `docs/DIAMONDSOUL.md` (shared).
- Sections 4 (roomEffects) and 9 (deathSickles): implemented, emulator results as above, the boss check and Balore intro list (0x080B6881, verified through the literal at 0x080B67C4), RAM 0x0203F100 fields (RM_* in `mods/roomEffects.ts` RM_RAM), option block 0x50 bytes.
- Verification table: add `tests/diamond-deathSickles.test.ts`, `tests/diamond-roomEffects.test.ts` and `node tools/emu/scripts/roomEffects-matrix.mjs --out <scratch>`.
- The intro sentence 'every mod is still a stub' is outdated.
- `docs/re/diamond/aos-kb.md` / `room-modifiers.md`, facts verified in the emulator:
- BaloreCutscene (0x080B6880) state 1 waits, with the fight bit set since room load and input free, until Soma is within 0xBFFFFF (FUN_0806E3F8 distance); then state 2 starts the forced-input intro (about 570 frames). The real body is update 0x080B5DC1 (the enemy-table update).
- Great Armor's entity has HP 0 until it wakes.
- `[0x02013220]` (current boss) is 0 for Balore, Legion and Creaking Skull at fight start, so it is not usable as 'the boss'.
- Boss death animations last 0 (GA, BG, Creaking Skull) to about 750 frames (Chaos core) between the killing blow and BossFlags.
- Runner frames can contain a game lag frame (FrameCounter unchanged); deduplicate by the module's call stamp.
- `docs/EMULATOR-TESTS.md` (shared): list the new scripts `roomEffects-{roms,smoke,matrix,survey,timeline,lib}.mjs` and `deathSickles-smoke.mjs`. Optional `package.json` script: `"emu:room-effects": "node tools/emu/scripts/roomEffects-matrix.mjs"`.

## Known gaps
- Nothing is human-tested. Beatability of windy or bouncy per boss and of Harder/Hardest Death is for the user to play-test.
- Until balore.ts (and greatArmor.ts, bigGolem.ts and legion.ts) are marked implemented, a real build applies arena effects only to the roomEffects grid (Creaking Skull, Manticore, Headhunter, Death, Julius, Graham, Chaos). The challenge bosses were tested through stand-ins that flip only the implemented flag; the bytes written are the product's.
- Stopping at the killing blow was confirmed on 10 of 12 gym targets. The bot could not kill Graham or Chaos phase 1. Graham's core entity (HP 5000) stays alive while the body is fought, so there the effect stops when his post-kill sequence clears the fight bit.
- The intro exclusion list holds only Balore. A boss with an input-free intro wait longer than the 90-frame warm-up that is not on the list would show wind early. The other bosses' timelines (door walk-in, door close, intros) all forced input until the fight really started.
- In the extended Balore run one hook call in the middle of the fight was inactive for a single frame (cause not found; harmless, the wind timer continued).
- The hard-mode Death checks wrote GameMode's hard nibble at runtime instead of loading a real hard-mode save.
- 'both' (test-only windy and bouncy at once) is unit-tested but not emulator-tested. The per-entry pick was emulator-tested on Great Armor only.
- The gym's B button and mailbox toggle do not switch the room effects off yet: the core does not read the hook-off mask (gym contract change 1).
- Wind on the ground: Soma's X position moved in about half of the push frames while idle. The interplay with the game's friction was measured, not modelled.
- Running tests/diamond-templates.test.ts resets vendor/diamond/availability.json to 'placeholder' until `node tools/build-diamond.mjs` is run again (framework test bug, see contract changes). I restored it to 'included' after my runs.
