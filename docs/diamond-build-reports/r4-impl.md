# impl

## Summary
Built the spike's design into doubleBaloreTogether. In phase 2 both Balores now fire at the same time, each on his own vanilla beam schedule. No beam or flame ever fails to spawn, and the copy defaults to 100 % HP.

ROM code (module 3156 B of its 0x1000 slot, option block 0x30, RAM 0x40):
1. Hidden fists retired in phase 2. A body in state 3 now sends its state-9 hands and their arms through their own exits (hand state 10, arm state 3), freeing 4 room slots and 4 affine matrices per body. dbt_entry_free no longer needs a hand that names the entry (rows 8-15 of his palette, no drawn user). The attack-entry exclusion is kept.
2. Particle-slot fallback (dbt_slot). BLs at the 4 GetRoomEntitySlot sites (0x080B587C, 0x080B589E, 0x080B58FE, 0x080B552C) go to a new r3 trampoline at 0x08107598.
   - A spawn takes a room slot while more than 16 are free (what one Balore leaves free).
   - Otherwise it takes a particle slot (0x49-0xCF) while more than 24 particle slots stay free; the kept room slots are the last resort.
   - Beam and flame spawns are counted per body, and every null result is counted.
3. Ember thinning (dbt_ember), purely visual. BLs at the flame's 2 Particle_Create sites (0x080B5344, 0x080B53A6) go to an r12 trampoline at 0x08107568. While both are up, an ember is left out if:
   - it is born more than 64 px off screen, or
   - 24 generic particles exist, or
   - embers plus his floor flames reach 40.
   The counts are taken once a frame by the hook (dbt_count_p2).
4. Beam hum (dbt_hum, audio). BL at 0x080B55EA goes to an r3 trampoline at 0x08107578; the hum stop is skipped while another eye beam is still sweeping.
5. Every new rule is active only while the copy's fight runs (dbt_cap_on: FIGHT/ONE, DBTF_CAPACITY 0x80). The ember rule needs FIGHT. A refused copy plays the game's code.

Throttle: kept as a test-only registry parameter, default 'off'; the choice order is unchanged so old links still decode. A production build reads an old 'normal' link as off, with the test-variant warning. dbt_sched and the throttle code are unchanged.

Tuning came from emulator runs (worst case: both Balores at 300-999 HP, beams in step, the bot fighting; lag per 3600 frames):
- no thinning: 923-1160
- cap 24 alone: 203
- cap 16 alone: 70-82
- default (cap 24 + cull 64 + budget 40): 32
- a lone Balore: 0
The budget brought +100 % speed above 999 HP from 1590-1661 lag frames down to 440-456.

Palettes: no new palette entries. Both Balores' attacks share the attack entry at row 16, which has the same colours and never fades; 0 mismatches and 0 fallbacks in every run.

Engine and checks:
- Engine: checks 2 new literals (flare 0x080B58F0, generic particle 0x08045D50), 7 new EXPECT sites and 3 trampoline CRCs.
- layout.json, ds-alloc-check and the verifier site lists updated; ds-alloc-check: OK, no conflicts.

Registry and UI: copyHpPercent default 100. The description now states the remaining cosmetic artifacts:
- the smoke from the floor flames is thinned to between half and all of one Balore's worth;
- a Balore killed while the other's fists are out stays lit through his explosion;
- the fists of a Balore turning to phase 2 while the other punches retract without darkening.
The preset text, README, DIAMONDSOUL.md section and test-status row, DIAMONDSOUL-DESIGN.md allocation map and EMULATOR-TESTS.md are updated. double-balore.md has a new section 12, double-balore-phase2.md an implementation note, and test-status.json a new note (status stays emulator-smoke).

Smoke tooling:
- New `rate` plan: both pinned to one HP band, beams in step or half a cycle apart, per-body beams and flames from the module counters per 3600 game frames, lag, two-beams-at-once and armed-hitbox checks, and `--baseline` comparison (±15 %) against a `lone` ROM.
- New `p2` checks: no failed spawns, hidden fists retired, 17 flames per beam.
- New ROM configs: lone, nocap, keep/cap/cull/budget<N>.

## Emulator
Headless mGBA 0.10.5 (tools/emu, aos-runner; no window opened). ROMs built through the project's own code with doubleBaloreTogether-roms.mjs (test builds with the gym), always paired with a 'lone' scratch ROM. In the lone ROM the spawn tries are 0, so the copy never comes and the fight is one vanilla Balore with the same module counters.

Bases:
- vanilla map: defaults, windy, offset+nomirror, every-type +50 % (fast), Balore +100 % (x2)
- every mod at once with Balore +100 % (all+x2)
- CopperSoul2026+QoL 424242, and 777 QoL-first
- Fuse AreaExpert 4242 (7560 HP each)
- Fuse Area 4242 with every mod (the wild roll gives Balore +100 %)
- t-normal (the test throttle)
- controls: nocap, cap0+cull0+budget0, budget0, x2+budget0, x2+cap1

Each run uses gym mid loadout, god mode, the chase-and-hit bot and HP held in RAM. The rate plan runs 3600 frames per band and stagger.

Scratch use stayed under 250 MB at peak. All scratch ROMs, savestates, stub binaries, single screenshots and the listing dir were deleted (0 .gba/.state/.bin left). Kept (about 6.5 MB) in scratchpad/dbt3:
- 24 montages: m/shots/<rom>/<rom>-montage.png
- per-ROM JSON and logs: m/rep
- the matrix table: m/summary.md
- the full-suite vitest JSON: vitest-full.json

The montages were inspected: both faces, both beams, flames and smoke in their colours; no black or garbled sprites. The dimmed frames are the game's death flash.

## Tests
- npx tsc -p tsconfig.json --noEmit: 0 errors (also after the last edit)
- node tools/build-diamond.mjs --check: 'DiamondSoul templates are up to date' (all modules rebuilt because layout.json is hashed into every template; only doubleBaloreTogether's bytes changed)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts. The 7 new sites are free under every Fuse/QoL option; trampoline CRCs match (0x705C4E3E, 0xAE8110B4, 0x2BF0605F); BL distances 0x51C96-0x52220
- node tools/verify/diamond/static-footprint.mjs: OK
- Full suite with AOS_ROM, `npx vitest run`: 49 files, 1016/1016 passed, 0 failed, 1214 s. Golden tests green: DiamondSoul off or this mod off gives byte-identical outputs
- tests/diamond-doubleBaloreTogether.test.ts: 18/18. Includes its emulator test: p2 + rate lo-step + origFirst + attackEntry with the copy at 4000 HP; checks noFailedSpawns, flamesPerBeam, twoBeamsAtOnce, particleFlamesArmed, beams within 15 % of 43 per 3600
- Re-run after the final comment-only template rebuild: tests/diamond-templates, diamond-doubleBaloreTogether, diamond-framework: 56/56 passed. Earlier, after the first rebuild, diamond-all, diamond-share and diamond-ui were also re-run (77/77 with the three above)
- npx vite build: OK; PUBLIC_BUILD=1 npx vite build: OK; npm run build:public: refused, exit 1 ('Record permission in vendor/PERMISSIONS.json')
- Emulator acceptance matrix (doubleBaloreTogether-smoke.mjs, every plan incl. rate, --long 3600): 24 ROMs, 1402/1414 checks. All 17 main ROMs pass every check. The 12 failures are the intended nocap control
- Per body, beams and flames per 3600 game frames vs one Balore alone. Vanilla: 27/27 beams and 459/459 flames (lone 27 / 459) above 999 HP; 42.4-43.4 beams and 720-729 flames (lone 43 / 730) at 999 HP or less. Every ROM, speed and stagger stays within 4 % of lone; 0 failed spawns on every main ROM
- Lag frames per 3600 (above 999 HP / at 999 or less): vanilla 0-3 / 31-32; CS2026 and AreaExpert 0-3 / 25-41; windy and offset up to 87; +50 % speed 355-358 / 1093-1096 (lone 1 / 303); +100 % 440-456 / 1697-1742 (lone 47 / 1658); all mods at +100 % 1082-1193 / 1749-1758 (lone 151-163 / 1708-1718)
- Resource peaks: room 30-31/46 (lone 29-30), particles at most 64/135, affine 6-12/24, OAM 46-83, VRAM 14
- Control nocap: room 46/46, 255+ failed spawns per run, floor flames 297-516 per 3600 vs 459/730, up to 5 eye beams per body lost
- Deaths, every main ROM: origFirst and copyFirst (dying one repointed to entry 0x0B and faded there; survivor colours checked), mixed (hidden, not repointed), attackEntry (attack entry never taken). Exactly one orb + one soul after the second death, BossFlags bit 6, fight bit off (doors), Soma in control; pause menu; windy
- Test throttle t-normal: p2 24/23 beams, 0 failed spawns

## Known gaps
- No human play-test (difficulty, look of the thinned smoke, mirrored face)
- Slowdown when the speed roll makes Balore faster. The floor flames themselves (mechanical, kept) exceed the CPU budget: +50 % gives about 10 % lag frames above 999 HP and 30 % at 999 or less; +100 % gives 12-13 % / 47-48 % (one Balore alone at +100 %: 1 % / 46 %); every mod at once with +100 % gives 30-33 % above 999 HP. Lag slows the whole game evenly; it changes no timing between the two
- Ember thinning removes 48-77 % of the flames' smoke puffs while both are up (cosmetic). On screen that leaves between half of one Balore's smoke and all of it
- The beam-hum fix is inferred from code and counted in RAM (humKept 27-95 per run); the headless emulator plays no sound
- Draw order of flames and beams placed in particle slots can differ from room slots when they cross other sprites. Inferred, not seen in screenshots, no mechanical effect
- Not run: QoL softcore death, soft reset, or save/load during the fight. Gym B (hooks off) through the first death with the new rules was not run either (documented: the ember count goes stale and embers stop while B is held)
- Both bodies were pinned to the same HP band; the two measured extremes (in step, half a cycle apart) bound a real fight. Lag is the emulator's frame-exact count, not hardware
- The 'cap 16 alone: 70-82 lag' tuning row comes from intermediate-build runs whose JSON was deleted. All other tuning numbers are backed by kept control runs (cap0+cull0+budget0, budget0, x2+budget0, x2+cap1)
- tools/verify/doubleBaloreTogether/* (earlier throttle-era stress and fairness scripts) were not re-run. They still read the first 0x28 option bytes, which keep their layout
- Remaining palette limits, unchanged and documented: a Balore killed while the other's fists are out stays lit and vanishes at the end of his explosion; when one turns to phase 2 while the other punches, his fists retract without darkening
