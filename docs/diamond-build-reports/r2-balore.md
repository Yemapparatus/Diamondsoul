# balore

## Summary
I built Double Balore as a new experimental DiamondSoul switch, `doubleBalore` (registry code 17), shown in the UI as "Double Balore (second round)". It follows the spike's recommended variant: one Balore after the other, never two at once. Status is now emulator-smoke; nobody has play-tested it.

**Why it was not built earlier.** The design held it back as "very hard / risky" until Double Headhunter was proven, and shipped the windy/bouncy arena instead. The spike showed that caution was right:
- A second Balore spawned the way the Double Headhunter copy is spawned resets and then crashes the game when its first hand appears. The four room palettes are full, Balore never checks LoadPalette's -1 result, and the hand's fade writes into the player entity.
- Two at once only run with five workarounds, use all 46 room slots in phase 2, and their shared palette fades blacken each other.

The name says "second round" so the UI is honest that the two Balores do not fight at the same time.

**How it works.**
- One frame hook (hook 9; slot 0x087B6800, 924 B; RAM 0x0203F270; spawn record uid 0x3C, which layout.json now assigns to this mod). It patches no vanilla code and needs no orb/soul gate.
- When the first Balore reaches death substate 5 (his fades are done, his rewards not yet called), the hook does three things in that frame:
  - it sets the palette rows that a fresh Balore and his hands ask for;
  - it retires the first Balore's hidden hands and arms;
  - if at least 8 room slots are free, it spawns a second Balore (var A 0) on the room's Balore spot with 50% HP by default (`hpPercent`, 10–100%).
- The first Balore is deleted when he enters substate 6, so he never calls SpawnSoulForBoss or Create_BossOrb. Only the second death gives the orb, the soul, BossFlags bit 6, the QoL gear reset and Fuse's BossLevels.
- If the spawn is refused 30 times, the first Balore keeps his vanilla rewards.
- It works together with the Balore windy/bouncy challenge.

**Other changes.**
- The Balore challenge's old locked `double` switch stays locked and now points to this switch.
- List item 11 now lists both `balore` and `doubleBalore`.
- Presets: "DiamondSoul (test, with experimental)" now includes it. There is a new dev preset, "Test: Double Balore", which sets the gym to Balore's door with the mid loadout. Plain "DiamondSoul (test)" leaves it off.
- The engine refuses a ROM where Balore's enemy entry or four code literals were changed by another patch. It reads his HP after Fuse and his spot from the ROM's room data.
- The card shows a note when it is on together with the Balore challenge.

**Emulator results** (headless runner, all 4 required ROMs pass every check):
- ROMs: vanilla map, CopperSoul2026+QoL 424242, CopperSoul2026+QoL 777 with QoL first, and vanilla with the Balore challenge set to windy. Also run on all-mods ROMs for vanilla, Fuse Area (boss shuffle, Balore behind 2:16) and CopperSoul2026 with the palette mod.
- Plan p1: round 1 fights 3600 frames and is killed. The second Balore appears once, one frame after substate 5. Round 1 gives no orb, no soul, no flag and no gear reset; the fight bit stays on.
- The second Balore takes no new palette entry and no new VRAM slot; affine use goes back to 4. He has all three face parts, both hands and both arms, and nothing of round 1 is left behind.
- He fights 3600 frames into his second phase: at most 30 of 46 room slots, 8 affine, every palette entry valid. His death gives exactly one orb, one soul, BossFlags bit 6, fight bit off, and Soma is controllable again.
- Plan p2 (round 1 killed after 400 frames in phase 2) and the fallback plan (all room slots filled, so the first Balore gives his vanilla rewards) both pass.
- Windy: the effect stops at the first killing blow, runs again within 10 frames of the second Balore appearing, and stops at the second killing blow.
- I inspected the montages; no garbled graphics.

**Verification.**
- `npx tsc` is clean; `node tools/build-diamond.mjs --check` passes; `ds-alloc-check` reports no conflicts.
- Full vitest run: 949 of 955 passed. The 6 failures were all in `tests/diamond-all.test.ts`: it expected the old installed-hook mask, which now includes hook 9. I updated it; that suite, the new doubleBalore suite and the framework suite then passed 57/57, and the UI/template suites 80/80.
- `vite build` and `PUBLIC_BUILD=1 vite build` succeed; `npm run build:public` refuses (exit 1).
- Turning DiamondSoul on with this mod off gives a byte-identical ROM on 4 pipeline bases.

**Kaizo Graham.** The Fuse Kaizo Graham option and its separate test preset ("Test: Kaizo Graham", next to "Test: Graham +Speed", with no +Speed when Kaizo is on) were not part of this package. The docs and code already show them implemented by the other package; I did not change them.

## Feasibility
Feasible as a sequential second round, and verified. Variant (c), a second Balore after the first falls, is implemented and passes the emulator smoke test.
- Vanilla map, CopperSoul2026+QoL 424242 and 777 (QoL first): every check passed.
  - The second Balore appears once, one frame after the first reaches death substate 5.
  - The first gives no orb and no soul.
  - The second reuses the first one's palette entries and graphics.
  - He fights 3600 frames: at most 30 of 46 room slots, 8 affine matrices, every palette entry valid.
  - His death gives exactly one orb, one soul and BossFlags bit 6, the doors open, and Soma is controllable again.
- The refused-spawn fallback gives the first Balore his vanilla rewards.
- It combines with windy/bouncy.
- All-mods ROMs:
  - vanilla map and CopperSoul2026 with the palette mod: all checks passed;
  - Fuse Area (boss shuffle): passed except the room-slot check, which the speed roll's +100% Balore causes on its own (one Balore alone reached 45 of 46).
- Simultaneous variants were not built. The spike rated them only partly feasible: five workarounds, room slots full in phase 2, and flicker that cannot be removed.

## Emulator
Headless mGBA 0.10.5 runner (tools/emu/aos-runner.exe via tools/emu/run.mjs), no window. Test ROMs were built by doubleBalore-roms.mjs and diamond-all-roms.mjs from the user's clean ROM into the scratchpad. Gym route to Balore, mid loadout, god mode, the chase-and-hit bot, HP forced in RAM. Afterwards I deleted all ROMs, savestates and single screenshots and kept only the montages and the JSON reports, about 2 MB in the scratchpad.

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- node tools/build-diamond.mjs --check: templates up to date (every template rebuilt; only sourceSha256 changed, because layout.json is part of the source hash)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts
- AOS_ROM=... npx vitest run (full suite, 1173 s): 949 of 955 passed; the 6 failures were all in tests/diamond-all.test.ts, which expected the old installed-hook mask 0x17f/0x17e (it now includes hook 9: 0x37f/0x37e); expectation fixed
- After the fix: npx vitest run tests/diamond-all.test.ts tests/diamond-doubleBalore.test.ts tests/diamond-framework.test.ts: 57/57 passed (includes the all-mods real-pipeline baselines and the all-mods emulator fights)
- npx vitest run on the diamond UI suites (diamond-ui, card-dom, card-public, share, kaizoGraham-ui) plus diamond-templates and tests/ui: 80 passed, 12 skipped
- tests/diamond-doubleBalore.test.ts (new): asm constants = TS/emulator script, template (hook 9, own slot, no site, RAM only its own block plus spawn record 0x0203F2A0, calls only ds_spawn and ds_call_r1), registry and presets, option block and spoiler, synthetic engine (writes, 6 MOD_PRECHECK refusals, deterministic, nothing written when off), real ROM (CopperSoul2026+QoL in both orders, Fuse Area, DoorAllBosses: only the allocation changes, DiamondSoul on with this mod off is byte-identical, _(ds), with the Balore challenge), one emulator run (plan p1)
- Emulator, node tools/emu/scripts/doubleBalore-smoke.mjs --dir (final run): db-vanilla-std 39/39, db-CopperSoul2026-std-424242 39/39, db-CopperSoul2026-qolfirst-777 39/39, db-vanilla-windy 44/44 checks passed (plans p1, p2, fallback), no watchdog event
- Emulator on all-mods ROMs (diamond-all-roms.mjs): all-vanilla and all-cs2026-pal: all checks passed; all-area: every check passed except p1.resourcesUnderLimits (46 of 46 room slots in the second Balore's 3600-frame phase 2). The control plan 'single' (one Balore alone in phase 2 for 3600 frames, same ROM) reached 45/46: the speed roll gave Balore +100% on that ROM
- Ad-hoc probe of a round-2 savestate: second Balore complete (3 face parts, 2 hands, 2 arms), 0 orphans, 9 room slots used
- npx vite build: OK; PUBLIC_BUILD=1 npx vite build: OK; npm run build:public: refused, exit 1 (permission list), as required

## Known gaps
- No human play-test. Is the default 50% fair? With Fuse's stat randomizer Balore's HP is often under 4000 (2840 and 3160 on CopperSoul2026 seeds 424242 / 777), so at 50% the second Balore starts directly in his second phase and never punches. On vanilla 4000 HP he switches at the first hit. Only 100% gives a full rematch. This is a design decision for the user.
- Each Balore gives his EXP at the killing blow (16000 in the game), so the mod doubles Balore's EXP (1092 -> 17092 -> 33092 in the gym). This matches Double Headhunter's precedent; I documented it and did not suppress it.
- With the Balore challenge on, windy/bouncy starts again as soon as the second Balore appears, during his roughly 2-second entry. There is no new 1.5-second warm-up, because nothing interrupts the boss context's armed frames.
- With the gym's B (hooks off) during the first Balore's death, the first one gets his vanilla rewards. This was not run in the emulator.
- Not run in the emulator: a QoL softcore death during the second round (it should reload the room and the cutscene, which resets the mod), soft reset or save/load during the second round, Fuse AreaExpert with this mod, and the bouncy variant on its own (only windy, plus random-bouncy inside the all-mods Fuse Area ROM).
- Pre-existing interaction, not caused by this mod: when the speed roll gives Balore +100% (all-mods Fuse Area ROM), his phase 2 nearly fills the room slots (one Balore alone: 45 of 46; with the second round: 46). Further beams and flames then fail silently; no crash.
- After the hook-mask fix I re-ran only the affected suites (all, doubleBalore, framework, UI, templates), not the whole 15-minute suite. Since the full run I also changed the smoke script, docs, package.json and test-status.json.
- Found, not fixed: tests/diamond-doubleHeadhunter.test.ts's RAM-hole regex (dsram+ followed by digits without 0x) never matches the templates' '{u32(dsram+0x...)}' holes, so that loop checks nothing. The new Double Balore test uses the corrected regex.
- tools/verify/diamond/* (the verifier tools) were updated only so that a doubleBalore write counts as allowed (common.ts, static-footprint.mjs, emu-lib.mjs, alloc-matrix.ts). Those tools were not run.
- No build-report .md was added under docs/diamond-build-reports. The build and test record is in docs/DIAMONDSOUL.md, docs/re/diamond/double-balore.md section 10 and test-status.json.
- The user's Kaizo Graham request (the option plus a separate test option without +Speed) belongs to another work package. The docs and code show it already implemented (presets 'Test: Kaizo Graham' and 'Test: Graham +Speed'). I did not change or re-verify it.
