# spike

## Summary
Work package S (research only, src/ untouched; build-diamond --check still up to date). Answer: a true simultaneous phase 2 is feasible. Palettes are NOT the blocker; the blockers are room slots first, then CPU.

(1) Beam rate: with throttle 'off' each body already fires at exactly the lone rate. Lone Balore: 28 eye beams per 3600 frames at HP>999 (cycle 128) and 43 at <=999 (cycle 80), 17 floor flames per beam, 0 failures, room peak 30, lag 0. Two bodies, throttle off: 28/28 and 42/42 beams per body. Current default 'normal': 16/16 per body at either band, which is 57%/37% of vanilla.

(2) Failed spawns (counted by instrumenting GetEntitySlot in scratch ROMs; null results counted per caller and per body):
- Cycles in step: 29% of floor flames fail at hi, 29-35% at lo. The room is full in 15-27% of samples.
- Cycles half apart: 0 failures at hi (peak 44). At lo, 20% of flames fail AND 5-6 of 42-43 eye beams per body fail.
- CS2026 424242: 18% (hi) and 24-40% (lo).
- Nothing else failed: no ember or Soma effect, and no flare or beam affine allocation.

(3) Census of the 46 room slots, two bodies in phase 2:
- 20 static slots: per body, the body, 3 face parts, 2 hidden hands, 2 hidden arms and 2 flares.
- The rest is eye beams (at most 2; no hitbox, they spawn the flames) and floor flames (at most 23). The floor flames are the only damaging phase-2 entity: hitbox plus DamagePlayer callback 0x080B6B3D.
- Flares (no hitbox) and embers (particles, about 4 per flame) are purely visual.
- The hidden fists are inert. Hand state 9 waits for command 1, which bodies in states 3 and 4 never write. Hidden arms skip their own CheckCollisions call (0x080B4BA4).

(4) The particle range 0x49-0xCF can host the flames:
- UpdateEntities and the draw list cover slots 0..0xCF. The hitbox index equals the slot index (table 0x03001A58 + idx*8), and every entity calls CheckCollisions on itself.
- 59 vanilla particle-range entity types arm hitboxes; the boss orb and the soul are particle-range too.
- Emulator check: a lone Balore with every phase-2 spawn in particle slots gives 43/43 beams, 731/731 flames, flame hitboxes armed, Soma hit 30 vs 33 and 36 vs 34 times, lag 0.
- Slots 0xD0-0xDF are never updated or drawn in normal mode, so they cannot be used without core patches.

(5) Palettes: the rows stay constant in every phase-2 run (0x0A row 0, 0x0B and 0x0C row 14 with no drawn user, 0x0D row 16 shared by both bodies' attacks). There were 0 colour mismatches and 0 guard-A fallbacks, and nothing flickers with two beams. The only two-beam artifact is audio, inferred from code: the first beam to end stops the looping hum, sound 0x66.

(6) Other resources: VRAM stays at 14 slots. OAM peak is 92 of 128 entries filled (lone 55). Affine peak is 15 of the 24 enemy matrices.

(7) CPU, the second blocker:
- Throttle off: lag 3-5 frames per 3600 at hi, 77-203 at lo.
- Once every flame spawns: 16-31% lag at lo. The cost is the embers, not the flames: with no embers, lag is 0.

Ranked designs, all prototyped via RAM switches:
1. Retire the hidden phase-2 fists and arms (frees 8 room slots and 8 affine matrices; no gameplay effect), plus a particle-range fallback at the 4 GetRoomEntitySlot BL sites (0x080B587C, 0x080B589E, 0x080B58FE, 0x080B552C) with a 24-slot particle reserve. Measured: 0 failed beams and 0 failed flames in every run (in step, half apart, hi and lo, still and moving, vanilla and CS).
2. Ember thinning at the flame's two Particle_Create calls (0x080B5344, 0x080B53A6). At lo, moving, in step, lag per 3600 frames is 66 with an adaptive cap of 24 particles (recommended), 49 with off-screen cull plus per-flame half, and 0 with no embers. Each body keeps 42-43 beams per 3600 frames, the lone rate.
3. The palette checker dbt_entry_free must stop requiring a hand that names the entry, because the retired fists no longer name 0x0B/0x0C.
4. The throttle can be removed.

Rejected: any throttle level (rate below vanilla), staggering the cycles (still fails at lo), and slots 0xD0-0xDF.

The full tables, the implementation outline and reproduce commands are in the notes doc. Evidence: the summary montage plus 80 per-run montages in ds-shots/dbt2-spike, and JSON and logs in scratchpad dbt2/out, out2, out3, out4 and dbt2/probe.

## Emulator
Headless mGBA 0.10.5 (tools/emu, no window). Scratch ROMs were built by tools/emu/scripts/dbt2-spike-roms.mjs through the project's own code (test builds with the gym on):
- gym only (lone Balore);
- Double Balore (both at once) with the copy at 100% and throttle off (DBTO_RESERVE 0: dbt_throttle returns before dbt_sched, so the throttle is disabled entirely);
- the same with the default throttle 'normal';
- on the vanilla map and on CopperSoul2026 + QoL seed 424242.

Instrumented copies (scratch only) replace GetEntitySlot's first 8 bytes with an ldr/bx to a counting replica at 0x087CE000, and route the two affine BLs through 0x08107400. Runtime switches in EWRAM 0x0203D004 turn on the prototypes.

Each run (about 70 in total) is 3600 frames from a savestate with both bodies in phase 2:
- HP pinned at 1999 (hi) or 999 (lo);
- Soma still or chased by the hit bot, with god mode;
- a census every 15 frames, and palettes/OAM/affine every 30 frames.
No watchdog events.

During the session, another process deleted every .gba in the shared scratchpad. The ROMs were rebuilt with identical CRCs (631df648, b0f1d679, 7ef63509, 855c90bb).

Cleanup: all scratch ROMs, savestates and single screenshots are deleted (0 .gba and 0 .state left). Kept: 80 montages, about 6.3 MB in scratchpad/ds-shots/dbt2-spike (summary: dbt2-spike-summary-montage.png), plus JSON and logs, about 1.4 MB in scratchpad/dbt2.

## Tests
- node tools/build-diamond.mjs --check: 'DiamondSoul templates are up to date' (src/ not modified)
- node --check on the four new tools/emu/scripts/dbt2-spike*.mjs: OK
- Static RE (rom-query): phase-2 spawn sites, GetEntitySlot callers grouped by range (0xD0-0xDF only via GetRoomEntitySlot's alternative mode), UpdateEntities/draw loops stop at 0xCF, hitbox index = slot index, 59 vanilla particle-range types with hitboxes, Create_BossOrb in the particle range, the hand/arm state machines (hidden arm skips CheckCollisions), enemySpeed's room-slot-only wrapper and HP>0 rule
- Emulator matrix 1 (instrumented + plain ROMs, 3600 frames/run): gym-vanilla x7, off-vanilla x16, normal-vanilla x4, off-vanilla plain x4, gym-vanilla plain x2, gym-cs x2, off-cs x3 - no watchdog event
- Emulator matrix 2 (ember switches): off-vanilla x12, gym-vanilla x3, off-cs x3 - no watchdog event
- Emulator matrix 3 (off-screen cull, per-flame half): off-vanilla x8, gym-vanilla x3, off-cs x2 - no watchdog event
- Emulator matrix 4 (adaptive ember cap): off-vanilla x6, gym-vanilla x2, off-cs x2 - no watchdog event
- dbt2-spike-probe.mjs (hidden phase-2 hands/arms, 600 frames): states 9 / 2, hidden, arms at screen y 95, hitbox flag 0x03 but never checked

## Known gaps
- No implementation yet (WP S is read-only): the recommended design (retire hidden phase-2 fists, particle fallback at 4 GetRoomEntitySlot sites, ember thinning at 2 Particle_Create sites, dbt_entry_free change) is only prototyped via scratch-ROM instrumentation/harness writes; the retire was done by the harness, not by the module's frame hook
- Not run with the designs: the speed roll (+100% Balore), deaths (origFirst/copyFirst/mixed/attackEntry must be re-verified after the retire + dbt_entry_free change), Fuse AreaExpert, a lone Balore with the mod on and the designs active
- Both bodies were pinned to the same HP band; real fights drift between the two measured extremes (cycles in step / half a cycle apart)
- Lag is the emulator's count (game frame counter vs emulated frames), not a hardware measurement; instrumentation adds about 5% to measured lag (606 vs 573 with counting off)
- Where two parallel processes ran the same ROM (out2/out3/out4 off-vanilla-j/k/m), the second wrote over the first's <rom>-dbt2.json; the per-run numbers of the first are kept in the .log files (setups are deterministic, so the shared savestates were identical)
- Beam-hum audio artifact (sound 0x66 stopped by whichever beam ends first) is inferred from code, not heard (headless)
- Steady-state affine use with the fists retired (6) is inferred from 4 matrices per body's hand/arm set; the measured peak (12) includes the frames before the retire
- No human play-test
