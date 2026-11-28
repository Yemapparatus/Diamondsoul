# Double Balore (both at once): a TRUE simultaneous phase 2 (work package S, spike)

Question: can both Balores run their full vanilla phase 2 at the same time (each his own eye beams at the vanilla rate,
one of them mirrored), accepting palette artifacts that never touch mechanics? What blocks it, by how much, and which
designs remove the blockers? **Research only: nothing in `src/` changed.** The experiments are scratch-ROM scripts
(`tools/emu/scripts/dbt2-spike-*`); the mod under study is the current `doubleBaloreTogether` (docs/re/diamond/
double-balore.md section 11).

**Legend.** **VERIFIED** = disassembly of the clean USA ROM (`tools/re/diamond/rom-query.mjs`) or measured in the
window-free emulator (mGBA 0.10.5, `tools/emu`). **INFERRED** = read from code, not run.

**Implemented (2026-10-19): docs/re/diamond/double-balore.md section 12.** The recommended design was built into the
module as outlined in section 6, with four differences found while tuning it in the emulator: (1) the particle slots are
taken not only when the room is full but already once 16 or fewer room slots are free (what one Balore leaves free), so
other room spawns keep that headroom (same lag, the room never above 30-31 of 46); (2) the ember rule is a cull (64 px
outside the view) plus a cap of 24 generic particles plus a budget of 40 for embers and floor flames together, counted
once a frame by the hook (the cap alone left 188-203 lag frames at 999 HP or less in step, the combination 31-32, and
it cuts the +100 % speed roll's lag from 1590-1661 to 440-456 frames above 999 HP); (3) the hum fix of 4 (palettes,
point 2) was built too (`0x080B55EA`); (4) the throttle stays as a test-only parameter, default off. Result on 16 ROMs
with two Balores (11 configurations and 5 controls) and 8 one-Balore baselines: every Balore within 4 % of one Balore alone
(eye beams and floor flames per game frame), 0 failed spawns; every non-control ROM passed every check (the "capacity
rules off" control fails its 12 rate checks by design). Not covered by this spike: the GBA's per-scanline sprite budget,
which two second phases exceed (faces and eye-beam segments lost scanlines; 3.7 counted OAM entries only): handled
afterwards by the OBJ line budget, docs/re/diamond/double-balore.md 13.

## 1. Short answer

* **Yes, it is possible, and palettes are not the blocker.** In phase 2 both Balores share the body entry (row 0) and
  the attack entry (row 16); nothing fades while both are in phase 2, and in every run below the OBJ palette buffer
  matched the palette data in all samples (0 mismatches, row bytes constant). Two beams at once draw correctly
  (montages). The only "two beams" artifact found is audio (INFERRED from the code): the looping beam hum (sound 0x66)
  is stopped by whichever beam ends first.
* **Beam rate: with the throttle off each Balore already fires at the vanilla rate** (28 eye beams per body per 3600
  game frames above 999 HP, 43 at 999 or less, exactly a lone Balore's; the later rate plan of double-balore.md 12.3
  counts 27 above 999 HP for one Balore alone). The current default `normal` gives 16 per body
  at either band (57 % / 37 % of vanilla).
* **What breaks with the throttle off is capacity, then CPU:**
  1. *Room slots.* Two phase-2 Balores need about 57 room slots at their peak (measured: 46 plus up to 11 flames that
     had to go elsewhere); the room range has 46. With both beam cycles in
     step, **29-35 % of the floor flames fail to spawn** (null from `GetRoomEntitySlot`), and at 999 HP or less with the
     cycles half a cycle apart **6 of 43 eye beams per body fail too** (a lost beam loses its 17 flames). Failed
     spawns make the fight easier: a mechanical change.
  2. *CPU.* When every flame does spawn (designs below), the dying flames' embers (purely visual smoke / sparks in
     particle slots, about 4 per flame) cost so much that the game lags **16-31 % of frames** at 999 HP or less (lone
     Balore: 0). Thinning those embers brings it to **1-3 %** (no embers at all: 0).
* **Recommended design (all measured as prototypes, section 5):** retire the hidden phase-2 fists and arms (inert in
  vanilla; frees 8 room slots and 8 affine matrices), a **particle-range fallback** for Balore's phase-2 room spawns
  (flares, eye beams, floor flames), and **ember thinning** while both are in phase 2. Result in the worst case measured
  (both at 999 HP, cycles in step or half a cycle apart, the bot fighting): **0 failed beams, 0 failed flames, each
  Balore 42-43 eye beams per 3600 game frames (= lone), 49-66 lag frames per 3600 (lone: 0)**; no palette change at
  all. The throttle can then go.

## 2. Method

| Piece | What |
|---|---|
| `dbt2-spike-roms.mjs` | builds test ROMs (gym on) through the project's code: `gym-<base>` (gym only: a lone Balore), `off-<base>` (Double Balore (both at once), copy 100 %, throttle `off`), `normal-<base>` (copy 100 %, default throttle); base `vanilla` and `cs` (CopperSoul2026 + QoL, seed 424242: Balore behind 7:36, HP 2840). `--reinstrument <s>` re-patches them after an instrumentation change |
| `dbt2-spike-lib.mjs` | **scratch-ROM instrumentation** (never in `src/`): `GetEntitySlot` 0x08000DA0 (every room / particle allocation of the game) gets an 8-byte `ldr r3,=gs_hook; bx r3` at its entry (r3 is overwritten by its own code before use); `gs_hook` (0x087CE000, the unused DiamondSoul reserve) is a replica of it that counts attempts / null results per caller (through `GetRoomEntitySlot` and `Particle_Create`: their caller) and, at Balore's phase-2 sites, per body (his r4 / r6, an ember's flame's +0x18). The two affine allocations of flare / eye beam (`bl 0x0803E654` at 0x080B50E2 / 0x080B5448) go through a counter too. RAM switches (0x0203D004) turn on the design prototypes of section 5 at run time |
| `dbt2-spike.mjs` | setup (new game, god mode, gym to Balore, both bodies idle in state 2, then HP pinned at 1999 = band **hi**, a beam every 128 frames, or 999 = band **lo**, every 80, until every body is in state 3), then runs of 3600 frames, Soma **still** (no input) or **moving** (chase-and-hit bot); census of the room and particle slots by update function every 15 frames, OAM / VRAM / affine / the four room palettes (pointer, row, drawn users, colours against the ROM) every 30, lag per window, screenshots. Proto suffixes: `stag` (the copy's beam countdown +64 / +40 frames: cycles half a cycle apart), `fb<N>` (particle fallback, N particle slots kept free), `retire`, `flaresP`, `allP`, `noEmb`, `halfEmb`, `flameHalf`, `cullEmb`, `cap<N>`, `nocount` |
| `dbt2-spike-probe.mjs` | the hidden phase-2 fists / arms: states, positions, hitbox flags and table entries against Soma |
| Evidence | scratchpad `ds-shots/dbt2-spike/` (`dbt2-spike-summary-montage.png` and one montage per run), JSON per ROM in scratchpad `dbt2/out*/` |

"Lag" = emulated frames minus game frames (frame counter 0x02000000) in the 3600-frame window. Attack counts are per
run; with lag, fewer game frames run, so counts are also given per 3600 game frames where it matters. The instrumented
and the plain `off-vanilla` ROM give the same counts and similar lag (still / moving at 999 HP: 89 / 203 instrumented,
77 / 151 plain; with counting switched off the instrumented ROM's lag drops by about 5 %).

## 3. Phase 2, per entity (VERIFIED)

### 3.1 Who spawns what

| Entity (update) | Spawned by | Range | Mechanical? |
|---|---|---|---|
| flare `0x080B5095` x2 | body, phase-2 substate 0 (`0x080B587C`, `0x080B589E`), once per phase-2 entry; ends itself at his death | room (`GetRoomEntitySlot`), affine matrix | **visual**: no hitbox (rotating light by the eye) |
| eye beam `0x080B53F9` x1 per cycle | body, substate 1 at timer 0 (`0x080B58FE`); cycle 128 frames above 999 HP, 80 at 999 or less (`0x080B592C`) | room, affine matrix (null matrix: the beam deletes itself) | no hitbox, but **needed**: it spawns the flames. Draws 8 OAM segments itself (`0x080B6BF4`), no trail entities. Starts / stops the looping sound 0x66 (`FUN_08013D60` / `FUN_08013E18`) |
| floor flame `0x080B5225` | the eye beam, every 4 frames of its 64-frame sweep (`0x080B552C`): **17 per beam** | room | **mechanical**: hitbox `0x2810D8F8`, hurt callback `0x080B6B3D` -> `DamagePlayer`; calls `CheckCollisions` itself (`0x080B52DC`) |
| ember `0x08045C9D` | the flame: 1 at the end of its burn (`0x080B5344`), 3 while it dies (timer 8 / 4 / 0, `0x080B53A6`): **4 per flame** | particle (`Particle_Create`, null-checked by the flame) | **visual** (smoke / sparks, OBJ palettes 6 / 7) |

### 3.2 Lone baseline vs two at once (vanilla map, 3600 frames, counts per body)

| Run | Eye beams (spawned / tried) | Floor flames | Failed flames | Room peak / full samples | Lag |
|---|---|---|---|---|---|
| lone, hi (still and moving identical) | 28 / 28 | 461 / 461 | 0 | 30 / 0 | 0 |
| lone, lo | 43 / 43 | 731 / 731 | 0 | 30 / 0 | 0 |
| two, `off`, hi, in step | 28 / 28 each | 326 / 461, 325 / 460 | **29 %** | 46 / 40 of 240 | 3-5 |
| two, `off`, lo, in step, still | 42 / 42 each | 463 / 714, 504 / 714 | **35 %, 29 %** | 46 / 61 | 89 (plain ROM 77) |
| two, `off`, lo, in step, moving | 41 / 41 each | 451 / 690, 489 / 689 | **35 %, 29 %** | 46 / 55 of 225 | 203 (151) |
| two, `off`, hi, half a cycle apart | 27 / 27 each | 459 / 459, 458 / 458 | 0 (peak 44: 2 to spare) | 44 / 0 | 10 |
| two, `off`, lo, half a cycle apart, still | **37 / 43, 37 / 42** | 494 / 621, 510 / 629 | 20 %, 19 % + 6 and 5 lost beams | 46 / 56 | 42 |
| two, `off`, lo, half a cycle apart, moving | **36 / 42, 37 / 42** | 484 / 607, 497 / 613 | 20 %, 19 % + 5-6 lost beams | 46 / 63 | 113 |
| two, `normal` (default throttle), any band | 16 / 16 each | 272, 267 | 0 | 39 / 0 | 0 |
| CS2026 424242, `off`, hi, still | 28 / 28 each | 379 / 460, 385 / 466 | 18 % | 46 / 18 | 0 |
| CS2026 424242, `off`, lo, moving | 42 / 42 each | 540 / 709, 426 / 714 | 24 %, 40 % | 46 / 72 | 104 |

No other allocation of the game failed in any run (every caller of `GetEntitySlot` is in the table: Soma's damage
numbers, hit sparks, slide afterimages, embers); no affine allocation failed (flare and beam matrices: 56-87 tries,
0 failures); embers never failed (at least 69 particle slots free). Soma (god mode) was hit about as often with two as
with one (22-36 hits per run, his invulnerability frames cap it). The flares are spawned before the counted window (2
per body, census).

### 3.3 Census of the slots in phase 2 (vanilla, lo, still; max / mean of 240 samples)

| Slot range, update | Lone | Two, `off` | Hitbox armed (+0x72 bit 0) | Class |
|---|---|---|---|---|
| room: body | 1 | 2 | yes | mechanical |
| room: pupil, right half, hit-flash part | 3 | 6 | no | the face (visual, part of the boss) |
| room: hand (hidden, state 9) | 2 | 4 | no | **inert** (3.4) |
| room: arm (hidden, state 2) | 2 | 4 | flag yes, never checked | **inert** (3.4) |
| room: flare | 2 | 4 | no | visual |
| room: eye beam | 1 / 0.8 | 2 / 1.5 | no | spawner (needed) |
| room: floor flame | 17 / 14.6 | 23 / 19.1 (full room) | yes | **mechanical** |
| room: boss door `0x0804E0F9` | 2 | 1 | no | scenery |
| particle: ember (`Particle_Create`) | 26 / 22 | 46 / 30 | no | visual |
| particle: slide afterimage `0x08032E4D`, HP-change number `0x08042D4D`, hit spark `0x0806B5DD` | <= 4, 1, 1 | same | no | Soma's / effects |

Room peak: lone 30; two 46 (full). Static use of two phase-2 Balores: 20 room slots (body, 3 face parts, 2 hands,
2 arms, 2 flares each) plus a door, leaving 25 for 2 eye beams and up to 2 x 17 flames plus the previous cycle's last
flames (at 80 frames the cycles overlap).

### 3.4 The hidden fists are inert in phase 2 (VERIFIED)

* Hand state 9 (`0x080B4F12`) waits for its body's command byte `+0x18` to become 1. Only body state 2
  (`FUN_080B577C`) writes that byte; phase 2 (state 3, `FUN_080B5860`) and death (state 4, `FUN_080B594C`) never do,
  so a hidden hand never returns. At death, a hand in states 1-6 retracts (`0x080B4C8A`); a hidden one stays.
* A hidden arm (state 2) copies its hand's hidden bit and, while hidden, skips its whole tail: position, `CheckCollisions`
  (`0x080B4C22`), rotation, animation (`0x080B4BA4`). Collisions are entity-driven (each entity calls `CheckCollisions` on
  itself), so its still-armed hitbox (`+0x72` = 0x03, table entry `ECEC2828`) is never tested. Probe: in phase 2 the
  four hidden arms sit at screen y 95 and never move into a check.
* Retiring them (hand state 10: heap block and matrix freed, deleted; arm state 3: matrix freed, deleted; their own
  exits, which the mod already uses for a dying body) therefore changes nothing in the fight, and frees 4 room slots and
  4 affine matrices per body.

### 3.5 The particle range (0x49-0xCF) can host mechanical entities (VERIFIED)

* `UpdateEntities` (`0x08000B64`) updates slots 0x00-0xCF (update, `FUN_080426B0` i-frame timers, the +0x59 bit 3
  delete) and draws the linked list while the index is at most 0xCF.
* The hitbox index is the slot index (`FUN_08000F3C` = (entity - 0x020004E4) / 0x84, stored at +0x73). The table
  `0x03001A58 + index * 8` covers every slot.
* Collisions are checked by the entity itself (`CheckCollisions(result, entity)` against Soma and his attacks).
* 59 vanilla entity types are allocated in 0x49-0xCF and arm hitboxes with the same calls (`SetCallbacksAndIframes2`
  `0x0804277C` / `0x080427B8`, `SetHitbox` `0x08042884` / `0x08042848`), e.g. `0x080A51C1`, `0x080B264D`, `0x080B31F1`
  (static scan: every `GetEntitySlot(0x49, 0xCF, fn)` call site whose `fn` calls one of those within 0x300 bytes).
  The boss orb (`Create_BossOrb`, `0x080D6F8E`) and the soul (`SpawnSoul`) are particle-range entities too.
* Emulator, a lone Balore with every phase-2 spawn taken from the particle range (`allP`):
  * 43 / 43 beams and 731 / 731 flames (identical to vanilla);
  * the flames' hitboxes armed in 3513 samples;
  * Soma hit 30 times vs 33 (still) and 36 vs 34 (moving): the beam directions differ only through the RNG order;
  * lag 0, room peak 12.
* Differences, none mechanical:
  * a flame in a particle slot gets its first update in the frame it is spawned (a room flame in a slot above its beam's
    already does);
  * `enemySpeed`'s wrapper (`spd_entity_call`) acts only on room slots, but flares, beams and flames have HP 0, so the
    room-wide rule never speeds them up in either range (VERIFIED `spd_classify`);
  * time stop (`0x020004BE`) is read by entity code, not by slot range (INFERRED from its readers).
* **0xD0-0xDF (the alternative range of `GetRoomEntitySlot`) is not usable**: in the normal mode nothing updates or
  draws it (both loops stop at 0xCF). Using it would mean patching `UpdateEntities` and the draw list.

### 3.6 Palettes (VERIFIED, every run)

| Entry | Pointer / row in phase 2 | Drawn users (two at once) |
|---|---|---|
| 0x0A | `0x0820B92C` / 0 | both bodies, pupils, right halves, hit-flash parts |
| 0x0B | `0x0820B92C` / 14 | none (left fists hidden) |
| 0x0C | `0x0820B92C` / 14 | none (right fists hidden) |
| 0x0D | `0x0820B92C` / 16 | both Balores' flares, eye beams, floor flames (up to 24 drawn) |

* Rows never changed during any phase-2 run, guard A never fell back, and colours matched the ROM in every sample, also
  with flames in particle slots (their draw palette is +0x5A, independent of the slot).
* Two beams at once: nothing flickers or blackens (screenshots). The copy's attacks need no row of their own: they
  are the same colours, and row 16 never fades.
* Free in phase 2: entries 0x0B and 0x0C (nobody draws with them once the fists hide; with the fists retired, nobody
  names them at all). They are where a dying Balore fades on his own (the mod's existing repoint, section 11 of
  double-balore.md).
* Artifacts left: the beam hum (audio, above); the existing limit "a Balore killed while the other's fists are out
  stays lit" (phase 1 / phase 2 mix only).

### 3.7 VRAM, OAM, affine, CPU

| | Lone | Two, `off` | Two, fallback + retire, all embers | Two, + ember thinning |
|---|---|---|---|---|
| VRAM slots | 14 | 14 | 14 | 14 |
| OAM entries filled / on screen (peak of 128) | 55 / 49 | 84 / 75 | 92 / 81 | 66-78 / 57-63 |
| affine matrices (peak; enemy range 24) | 8 | 15 | 12 (INFERRED 6 once the fists are gone: 4 per body's set) | 12 |
| particles (peak / fewest free of 135) | 32 / 103 | 54 / 81 | 59-66 / 69-76 | 26-36 / 99-109 |
| lag per 3600, lo, moving, in step | 0 | 151-203 | 916-931 | 49-97 |

The lag comes from the embers, not the flames: the same run with no embers has 0 lag, and lag tracks how many embers
are drawn on screen.

## 4. Designs, ranked by robustness

### Capacity (room slots)

| Rank | Design | Cost | Measured |
|---|---|---|---|
| **1** | **Retire the hidden phase-2 fists and arms** (frame hook: the existing `dbt_part` retire, now for a body in state 3 too, not only 4) **+ particle-range fallback** for his four phase-2 room spawns: BLs at `0x080B587C`, `0x080B589E`, `0x080B58FE`, `0x080B552C` (`bl GetRoomEntitySlot`; r0 the update, r1-r3 dead at all four) to one new 8-byte r3 trampoline in the French tail -> `dbt_slot`: `GetRoomEntitySlot`, and on null `GetEntitySlot(0x49, 0xCF)` while more than a reserve (24) of particle slots are free; only while the copy is up | 4 sites, 1 trampoline, ~100 B; `dbt_entry_free` must stop requiring a hand that names the entry (section 4, palettes) | every run: 0 failed beams, 0 failed flames (vanilla in step and half a cycle apart, hi and lo, still and moving; CS2026). 27 flames per body per 3600 frames at hi, 12-85 at lo, go to particle slots; fewest particles free 69-109. The reserve also protects the boss orb and the soul (particle range) and Soma's soul bullets |
| 2 | Particles **first** for his phase-2 spawns (`allP`) | same sites | proven equivalent on a lone Balore (3.5); the room never fills (peak 12 for one). But every flame changes range, and the particle range carries more (embers, Soma's soul bullets, the reward orb and soul) |
| 3 | Retire only | frame hook only | not enough: lo, in step: 11 % and 6 % of flames still fail |
| 4 | Flares into the particle range (`flaresP`, visual) | 2 sites | saves 4 more room slots; nothing measurable on top of 1 |
| - | Throttle (any level) | exists | keeps the room free only by holding beams: `light` about 23 / 24, `normal` 14-16, `strict` 11 per body (lone 28 / 43): rejected by the request |
| - | Stagger the two cycles | timing change | enough at hi (peak 44), not at lo (6 beams per body lost) |
| - | Slots 0xD0-0xDF | patch `UpdateEntities` + draw list | rejected (3.5) |

The room range still fills briefly with design 1 (17-31 of 225 samples at lo); a non-Balore room spawn in that moment
would fail. Balore's room has none during the fight (the doors exist from the start; the orb and soul are particles).
A margin can be added by taking the particle slot when fewer than K (e.g. 4) room slots are free.

### CPU (needed with any design that lets every flame spawn)

Ember thinning while the copy is up: BLs at the flame's two `Particle_Create` calls (`0x080B5344`, `0x080B53A6`; r0-r3
are arguments: an r12 trampoline like `baloreFade`) -> skip the ember by rule (the flame already handles a null
result). Measured with design 1 (vanilla, both at 999 HP, bot fighting, lag frames per 3600; lone 0):

| Rule | In step | Half a cycle apart | Embers kept | Visual |
|---|---|---|---|---|
| none | 916-931 | 1012 | 100 % | full |
| far off screen only (`cullEmb`: x < -64 or >= 304; embers only rise) | 576 | 523 | 64-66 % | none visible |
| per flame half (`flameHalf`: of the three dying embers only the first) | 120 | - | 50 % | half the smoke |
| adaptive cap (`cap28`: none while 28+ particle slots are in use; a lone Balore loses 3 % with it) | 97 (still: 27; CS2026: 80) | - | 52 % | lone-like density |
| adaptive cap 24 (a lone Balore would lose 12 %) | 66 | - | 43 % | about a lone Balore's density |
| every other (global toggle) | 57 | 62 | 50 % | uneven per body |
| far off screen + per flame half | **49** (CS2026: 49) | **94** | 31-33 % | half the smoke near the view |
| none at all (`noEmb`) | **0** | - | 0 % | no smoke puffs |
| (at hi, cull or cap) | 2-11 | 4 | | |

Recommended: the adaptive cap (24), which keeps about a lone Balore's density on screen. The parameters (cap value,
off-screen margin) are for the implementation to tune; the measured cost of any rule is a few RAM reads per ember.

### Palettes (minimal changes)

1. **Required with the retire:** `dbt_entry_free` today needs at least one hand of this fight naming the entry. With
   the fists retired nobody names 0x0B / 0x0C, so a dying Balore would stop fading on his own entry. Change: accept a
   hand entry (his palette, row 8-15) with no drawn user, or remember the two hand entries at the spawn. Keep the
   attack-entry exclusion (row 16, verifier F2).
2. Nothing else is needed for the steady double phase 2 (3.6). Optional, audio only: skip the beam's stop of sound 0x66
   (`bl 0x08013E18` at `0x080B55EA`) while the other Balore's eye beam lives.

## 5. Prototype runs (instrumented scratch ROMs, RAM switches; 3600 frames)

| Run (vanilla unless CS) | Beams per body | Flames per body (in particle slots) | Lag | Room / particles peak |
|---|---|---|---|---|
| lo still `fb24` | 34, 34 (= 43 per 3600 game frames) | 570 (197), 569 (165): 0 failed | 780 | 46 / 66 |
| lo moving `fb24` | 30, 30 (= 44) | 496 (173), 495 (145): 0 failed | 1132 | 46 / 66 |
| lo still `retire` | 40, 40 | 599 / 676, 636 / 675 (11 %, 6 % failed) | 271 | 46 / 52 |
| lo still `fb24+retire` | 36, 36 | 606 (69), 606 (35): 0 failed | 606 | 46 / 59 |
| lo moving `fb24+retire` | 32, 32 | 543 (62), 542 (31): 0 failed | 916 | 46 / 57 |
| hi moving `fb24+retire` | 27, 27 | 459 (27), 459 (27): 0 failed | 26 | 46 / 53 |
| lo moving `fb24+retire+cap24` | 43, 43 | 717 (83), 716 (42): 0 failed | 66 | 46 / 26 |
| lo still `fb24+retire+cap28` | 43, 43 | 727 (83), 726 (42): 0 failed | 27 | 46 / 30 |
| lo moving `stag+fb24+retire+cullEmb+flameHalf` | 42, 42 | 713 (30), 703 (12): 0 failed | 94 | 46 / 34 |
| lo moving `fb24+retire+noEmb` | 43, 43 | 731 (85), 731 (43): 0 failed | 0 | 46 / 9 |
| CS2026 lo moving `fb24+retire+cap28` | 42, 43 | 714 (41), 718 (82): 0 failed | 80 | 46 / 30 |
| CS2026 hi still `fb24+retire` | 28, 28 | 460, 465: 0 failed, none needed | 3 | 44 / 52 |

Every run: no watchdog event, no colour mismatch, VRAM 14, no affine failure.

## 6. Implementation outline (for the next work package)

* Copy share 100 % (separate request); throttle: remove, or default `off` with the levels kept as an option.
* Frame hook: retire hidden fists and arms of a body in state 3 (`dbt_part`: `state == 3 || state == 4`); `dbt_entry_free`
  change (4, palettes).
* New sites:
  * 4 x `bl GetRoomEntitySlot` -> `dbt_slot` (one r3 trampoline);
  * 2 x `bl Particle_Create` -> `dbt_ember` (one r12 trampoline).
  * Both are active only while the copy is up (a single Balore after a refused spawn stays vanilla) and are added to
    `layout.json`, `ds-alloc-check` and the EXPECT checks like the nine existing sites.
* Smoke additions: per-body beams equal to a lone Balore's (per game frame), 0 null results at the four sites (count them
  in the module's RAM), particle reserve held, lag <= 2 % over 3600 frames at 999 HP in step; a lone Balore with the
  mod on (copy refused) identical to the gym ROM.

## 7. Limits of this spike

* The bot and RAM-pinned HP: no human play. Both bodies were pinned to the same band; in a real fight their HPs and
  cycles drift, between the two extremes measured (in step, half a cycle apart).
* The instrumentation replaces `GetEntitySlot` with a replica in scratch ROMs (same allocation; counting costs about 5 %
  of the measured lag). Lag is the emulator's frame-exact count, which mGBA models closely, but it is not a hardware
  measurement.
* Not run: the speed roll (+100 % for Balore: double updates of the bodies) with the designs; the first death with the
  designs (the retire + `dbt_entry_free` change must be re-verified by the smoke plans `origFirst` / `copyFirst` /
  `mixed` / `attackEntry`); Fuse AreaExpert.

## 8. Reproduce

```
export PATH="$PWD/.tools/node:$PATH"; export AOS_ROM=<clean ROM>; S=<scratchpad>
node tools/emu/scripts/dbt2-spike-roms.mjs --out $S/dbt2/roms --base vanilla,cs            # gym-*, off-*, normal-* (+ -i instrumented)
node tools/emu/scripts/dbt2-spike.mjs --rom $S/dbt2/roms/gym-vanilla-i.gba --out $S/dbt2/out --shots $S/ds-shots/dbt2-spike \
     --runs still:hi,moving:hi,still:lo,moving:lo,still:lo:allP
node tools/emu/scripts/dbt2-spike.mjs --rom $S/dbt2/roms/off-vanilla-i.gba --out $S/dbt2/out --shots $S/ds-shots/dbt2-spike \
     --runs still:lo,moving:lo,still:lo:stag,moving:lo:fb24+retire,moving:lo:fb24+retire+cap24,moving:lo:fb24+retire+noEmb
node tools/emu/scripts/dbt2-spike-probe.mjs --rom $S/dbt2/roms/off-vanilla.gba --out $S/dbt2/probe   # hidden fists / arms
```
