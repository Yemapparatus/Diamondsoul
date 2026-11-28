# mod-weapon

## Summary
The weaponPerKill mod ("Different starting weapon at every boss kill") is implemented. It passed the emulator smoke test on all five test builds, with one exception: Graham was not killed in the emulator.

**ROM code** (`src-asm/diamond/weaponPerKill/weapon_kill.asm`, 844 bytes at 0x087B5000, frame hook 6, RAM 0x0203F340, 0x28 bytes). The code is ours. Only the idea of the safe moment to swap comes from Xanthus.
- Every in-game frame the hook compares BossFlags, masked to the counted bosses, with the kills it has already handled. The mask is 0x9C77, or 0x9C73 when Julius does not count.
- It grants at the first safe frame: Soma alive, no forced input this frame or the last (core stamp), no event, not Julius mode, no weapon swing. One grant per frame.
- The grant calls `EquipInitialItems(2, id)` and options: ownership := max(1, count), the name as a pickup popup, and the game's own item-pickup sound 0xB7.
- Weapon choice by mode:
  - by kill (default): kill table [number of other counted bosses already down];
  - by boss: a table per BossFlags bit;
  - roll (test): drawn from a pool with the core's private PRNG. The game's RNG is never touched.
- Resync rules:
  - Full resync (no grant, pending grants dropped): power-on, FrameCounter going back, GameTime going back or jumping ahead (a save was loaded).
  - Adopt without a grant, keeping pending kills that are still set: a core epoch bump while the hook ran on the previous frames (a gym flag edit), or more than one new bit at once.
  - An epoch bump after a long gap (pause, soul screen) changes nothing, so a kill just before a pause is still granted.
- Mirror: every frame the module keeps a RAM copy of the starting gear: the weapon of the latest counted kill (or the ROM starter), plus the ROM's starting armor and accessory.
- Test builds: each gym mailbox `fakeKill` grants the next weapon without touching BossFlags.

**Engine** (`mods/weaponPerKill.ts`, `implemented: true`).
- The pool is Fuse's startweap tier, read from the Fuse settings. Vanilla or unknown falls back to LowMid. `escalate` = kills 1-4 LowMid, 5-7 Mid, 8+ HighTop; `any` = all 59.
- Left out of the pool: the final ROM's starter, the QoL weapon bans, and weapons whose final attack is below the floor % of the clean ROM's attack. With `escalate` the OP list is also left out.
- The tables come from the mod's own streams `weaponPerKill/kills` and `weaponPerKill/bosses`. No weapon repeats while the tier has unused ones; never the same weapon twice in a row.
- Mirror: the QoL gear-reset literal 0x08014576 is found by pattern inside qolCodePool and re-pointed to 0x0203F354.
  - Exactly one match is required when the QoL gear reset is on; otherwise generation stops with `MOD_PRECHECK`.
  - Without the QoL gear reset nothing is written and a "Not in effect" note is added.
  - Found at 0x08113F14 in CopperSoul builds and 0x08113F48 in IronSoul builds.
- Spoiler: the whole sequence with names and attack values (Fuse element glyphs shown as "(water)" and so on), the excluded starter, bans, OP list and skipped weak weapons, the mirror address, and the flags.
- Every registry parameter is honoured. Two proposed parameters, `own` and `excludeOp`, are read with their defaults until the registry has them.

**Checks.**
- With DiamondSoul off, or with the mod switched off, the output stays byte-identical (CopperSoul2026 seed 424242, both orders).
- Every write stays inside the allocation: header, credits, core, the module's slot, the two core sites, the marker table, plus that one QoL word.
- `ds-alloc-check` reports no conflicts and `--check` passes.

## Emulator
Headless mGBA 0.10.5 (.tools/mgba/0.10.5/bin/aos-runner.exe, HLE BIOS, windowsHide; no window opened).

Test ROMs were built by tools/emu/scripts/weaponPerKill-roms.mjs into scratchpad/ds-shots/weaponPerKill/roms:
- vanilla: clean ROM, no QoL;
- cs2026: CopperSoul2026 + QoL, Fuse first, seed 777;
- cs2026-qf: QoL first, seed 424242;
- byboss: seed 99, by boss, escalate, Julius not counted, mirror off;
- roll: test mode.

tools/emu/scripts/weaponPerKill-smoke.mjs ran all five builds. Result: **every build passed**, with no watchdog event (report-all.json).

Kill method: gym mailbox teleport or warp, god mode, a marker weapon written into Soma's hands, walk in, then the gym `bossHp 1` RAM command and a bot hit. I did not set HP to 0 directly, because a boss dies only from a hit.

Observed weapon sequences (start → QoL reset → grant):

| Build | Boss | k | QoL reset | Grant |
|---|---|---|---|---|
| vanilla | Creaking Skull | 0 | none | Cutall, 22 frames after the flag |
| vanilla | Manticore (warp) | 1 | none | Spear |
| cs2026 | Creaking Skull | 0 | Whip Sword (ROM starter), in the flag frame | Cutall (flame), 22 frames later |
| cs2026 | Manticore | 1 | Cutall (the previous DiamondSoul weapon) | Estoc (dark) |
| cs2026-qf | Julius | 8 | Claymore (thunder) = table[7] at the killing hit (frame 677) | Hrunting after the defeat scene (flag 1360, grant 1429) |
| cs2026-qf | Death (flag cleared, warp) | 8 | Claymore | Hrunting |
| byboss | Headhunter | 4 | ROM starter Estoc (mirror off) | boss-table Partizan |
| byboss | Death | 5 | ROM starter Estoc | Osafune |
| roll | Creaking Skull | 0 | none | a pool member (Hrunting) |

Every kill also checked:
- exactly one grant, after the flag;
- the weapon owned afterwards;
- RAM lastId and kill index;
- nothing pending;
- the weapon kept for 150 frames.

The name popup shows in the grant screenshots.

RAM scenario, passed on all five builds:
- GameTime moved back: resync, no grant.
- Two new flag bits at once: adopted, no grant.
- Clearing bits: adopted silently.
- One bit written to BossFlags (a kill through RAM): the next table weapon.
- Gym `bossFlags` edit: adopted, no grant.

fakeKill ×2: table[0], then table[1]. By boss: the next two bosses' weapons. BossFlags untouched.

Found while testing:
- A boss's soul-get screen freezes entities, so the dispatcher does not run. The grant correctly waits until A closes it. The bot first missed this; the script now presses A.
- **Graham could not be killed by the bot.** The hit sends his first-form entity (update 0x080D42A9) to state 0xE0 with 1500 HP. The core then stays in state 3, substate 0, for more than 5000 frames. A gym-only build stalls identically (same frames), so this is not caused by this mod. Graham's real-kill grant timing is unverified in the emulator.

Screenshots: scratchpad/ds-shots/weaponPerKill/<variant>/wk-<variant>-<n>-<boss>-{1-arrival,2-fight,3-grant,4-after}.png, plus -ram-kill.png and -fake-1.png. Total about 48 MB including the ROMs.

## Tests
- npx tsc -p tsconfig.json --noEmit: exit 0
- AOS_ROM=... npx vitest run tests/diamond-weaponPerKill.test.ts: 25/25 passed, about 54 s. Covered: layout and template, pool and RNG helpers, engine on a synthetic ROM (mirror present, missing or doubled, bans, tiers, attack floor, byBoss / escalate / roll, test flag, RNG independence), the clean ROM, 6 real-pipeline variants (CopperSoul2026+QoL Fuse-first seed 777, QoL-first seed 424242, CopperSoul2026 without QoL, IronSoul+QoL IronSoul bans with pool any, CopperSoul2024 with Julius not counted, Fuse DoorAllBosses), the gym routes, and an emulator run of two builds (vanilla and cs2026) on the real ROM
- AOS_ROM=... npx vitest run tests/diamond-templates.test.ts: 8 of 9 passed in my combined run. The failure was the --check test, caused by vendor/diamond/availability.json, which this file's own fixture test rewrites (see contract changes). After I restored that file, node tools/build-diamond.mjs --check reports 'DiamondSoul templates are up to date.'
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts
- tests/diamond-pipeline.test.ts: 2 golden byte-identity tests FAIL in the shared state. 'every unimplemented mod switched on' reads test-status.json, where weaponPerKill (and chaosDvd and others) are still implemented:false, so the test switches implemented mods on. A direct check with the mod off or unset in both orders matched the plain output.
- tests/diamond-framework.test.ts: the worker runs out of memory. Its first engine test still expects chaosDvd to be a stub (expect(r.rom).toBe(rom)); chaosDvd is now implemented, so vitest tries to print a diff of two 8 MiB arrays. This is another mod's change, not this one.
- tests/diamond-ui.test.ts and tests/diamond-share.test.ts: passed
- npx vite build: OK. PUBLIC_BUILD=1 npx vite build: OK. npm run build:public: refuses, listing the components without a recorded permission (as required).

## Contract changes
- src/core/diamond/test-status.json: set weaponPerKill to { implemented: true, status: 'emulator-smoke', note: '2026-10-18 headless mGBA 0.10.5: gym kills (Creaking Skull, Manticore, Julius, Headhunter, Death) on vanilla, CopperSoul2026+QoL in both orders, byBoss/escalate and roll test builds; weapon, QoL reset to the mirror, resync/adopt and fakeKill checked (tools/emu/scripts/weaponPerKill-smoke.mjs). Graham not killed (bot stalls after his first form, also on a gym-only build).' }. tests/diamond-framework.test.ts compares this flag with the engine, and tests/diamond-pipeline.test.ts needs it so the golden test stops switching the mod on.
- src/core/diamond/registry.ts (append only, optional): add { kind: 'bool', id: 'own', label: 'Add the weapon to the inventory (like the starting weapon)', default: true } and { kind: 'choice', id: 'excludeOp', label: 'Leave out the OP weapons (IronSoul list)', default: 'auto', choices: [{ value: 'auto', label: 'Only with better tiers for later kills' }, { value: 'on', label: 'Always' }, { value: 'off', label: 'Never' }] }. The engine already reads both with these defaults. Also add the credit { who: 'Xanthus', what: 'the safe moment to swap a weapon (no swing in progress), from the attack shuffle of Aria of Sorrow Reprise (idea only; our own code)' } (design section 6). docs/DIAMONDSOUL.md must list any new parameter (a framework test checks this).
- docs/DIAMONDSOUL.md section 14 (not mine): add how it works at run time. RAM 0x0203F340: +0 magic 'KWDS', +4 handled, +6 pending, +0x10 last weapon, +0x11 grants, +0x14/+0x1C/+0x24 the starting-gear copy the QoL reset reads, +0x15 fake kills pending, +0x16 fake kills granted, +0x17 last table index, +0x18 resyncs, +0x19 adopts, +0x1A wait frames. Also document: the resync/adopt rules; the safe gate; sound 0xB7; the mirror literal (0x08113F14 CopperSoul, 0x08113F48 IronSoul); mailbox fakeKill semantics per mode; the emulator scripts weaponPerKill-roms.mjs and weaponPerKill-smoke.mjs and their results. Also add tests/diamond-weaponPerKill.test.ts to the Verification table.
- docs/DIAMONDSOUL-DESIGN.md 3.5 and docs/re/diamond/stats-and-weapons.md B.3/B.7: change 'the gym must clear the module's magic' to: the module adopts flag edits through the core epoch (a bump with fewer than CORE_GAP_FRAMES since its last call) and adopts any multi-bit change. Note that roll mode uses ds_prng, not the game's Rand. The safe gate uses the core boss-context gates (FORCED, EVENT, ALIVE, JULIUS) plus the weapon entity at 0x0201311C.
- tests/diamond-templates.test.ts + tools/build-diamond.mjs (framework bug): the fixture test runs the tool with --asm-dir/--out-dir but no vendor directory. The tool then rewrites the real vendor/diamond/availability.json with roomEffects 'placeholder', and the next --check fails. Fix: pass vendor and stub directories inside the temp dir, or write availability only when ASM_DIR is the default. I restored the file through 'node tools/build-diamond.mjs --module weaponPerKill'.
- tests/diamond-framework.test.ts, test 'with every mod off, or only unimplemented mods ...': it uses chaosDvd as the example stub and asserts DIAMOND_ENGINE_DEPS.impls.every(!implemented). Now that chaosDvd (and this mod) are implemented, expect(r.rom).toBe(rom) fails and vitest runs out of memory printing an 8 MiB diff. Use a stand-in unimplemented mod and compare with expect(r.rom === rom).toBe(true).
- src/engines/diamond/mods/gym.ts / src-asm/diamond/gym (gym owner): investigate Graham. After gym 'graham' (late), the first-form entity (update 0x080D42A9) hit to 0 HP goes to state 0xE0 at 1500 HP, and the core (0x080D5DF5) stays in state 3, substate 0 (+0x16 = 0x80, bit 2 never set). The fight never continues, on a gym-only vanilla build too. Possibly a missing event flag or loadout condition.
- package.json (optional): "emu:weaponPerKill": "node tools/emu/scripts/weaponPerKill-smoke.mjs" (ROMs: node tools/emu/scripts/weaponPerKill-roms.mjs --out <scratch dir>). docs/EMULATOR-TESTS.md could list both scripts.
- tools/emu/run.mjs DS_MAILBOX_COMMANDS: the smoke script uses numeric codes for warp (9) and bossFlags (8), so no change is needed. Adding 'refill: 7, bossFlags: 8, warp: 9' as the gym report suggested stays compatible.

## Known gaps
- Graham was not killed in the emulator (bot and gym stall after his first form, also without this mod), so the grant after Graham's real kill is unverified. That includes the mirror at the body's killing hit and the grant after the warp to 11:23. The bit-0 path is the same code as every other bit and was exercised through the RAM-kill check.
- Saves made and loaded in game were not exercised. Resync was tested by moving GameTime back and by gym flag edits. A real save/load cycle and a QoL softcore death and reload are untested. Savestates restore RAM too, so they cannot test this.
- A pause or freeze of 120+ frames between a kill and its grant is handled by design (the soul-get freeze was seen: grant after it). A long pause was not scripted explicitly.
- By-boss and roll modes: the QoL mirror uses the last grant since the last resync. After loading a save it falls back to the ROM starter until the next grant. The default by-kill mode is exact.
- Kill-table slots beyond the counted kills (10, or 9 without Julius) are 0xFF (keep). Fake kills past that index change nothing.
- QoL Shanoa mode, hard mode, the QoL Weapon Box, Double Headhunter and the Julius twin together with this mod were not tested (INFERRED compatible: one flag per fight).
- The pickup popup can cover a soul-name message (cosmetic). The showName switch turns it off.
- The status column in test-status.json and the registry additions (own, excludeOp, Xanthus idea credit) are shared files; they are requested in the contract changes, not edited here.
- tests/diamond-pipeline.test.ts golden tests and tests/diamond-framework.test.ts fail in the shared state until the integration step updates test-status.json and the chaosDvd-based framework assertion.
