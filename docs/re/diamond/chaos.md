# DiamondSoul Chaos mods: "Spiral DVD Chaos" and "Desperation Snake"

Scope: how the final Chaos fight works in the vanilla ROM, what Fuse's Chaos options really patch, and a concrete,
switchable design for the two Chaos items on the DiamondSoul list. Both designs have an armips prototype that
assembles and passes the `asm-build.mjs` template self-check, and two test ROMs were built from the user's clean ROM.
**Nothing has been run in an emulator yet** (section 7 says how to do that).

**Legend.** **VERIFIED** = checked against the user's clean ROM (CRC32 `35536183`) by disassembly with
`tools/re/diamond/rom-query.mjs` / `tools/re/thumb-disasm.js`. **INFERRED** = read from code or notes, not run.
Addresses are GBA bus addresses; function names are Xanthus's Ghidra labels (`aos-symbols.json`) or DSVEdit names
(`research/DSVEdit-master/docs/asm/AoS Functions.txt`), otherwise `FUN_<addr>`. Discord lines refer to
`research/kemono/ironsoul_channel.txt`.

## 0. Summary

| Item | Result |
|---|---|
| Chaos fight structure | Phase 1 in room 11:20, phase 2 (core, 4 eyes, bone snake, spikes, orbs) in room 11:22. The core always has **3000 HP** (hard-coded, so Fuse's `enemystat` HP rolls never reach it). VERIFIED, section 1. |
| Fuse `chaos=Spiral` | Its four constants are the **spike attack's** angle step, period and spike count (Fuse docs called them "movement constants"). Vanilla: 12 spikes, 30 degree steps, one every 7 frames. Spiral: 177 spikes, 15 degree steps, one every 10 frames, about 7.4 turns. VERIFIED, section 2. |
| "Spiral DVD Chaos" | The phrase does not occur anywhere in the archive or the docs. Leading reading: the core **drifts and bounces off the screen edges like the DVD-logo screensaver while it fires the Spiral attack**. The core never moves in vanilla and does no contact damage, so this only moves the spiral's centre. Designed and prototyped (section 3). Alternatives: bouncing spikes, bouncing orbs (sketched). |
| Desperation Snake | One more call of the game's own `BoneDragonCreate` once core HP < 500, from the DiamondSoul frame hook. It needs no relink, no vanilla code edits and no new graphics. Spawns are all-or-nothing after a resource pre-check. Prototyped (section 4). |
| Why fusecv's version crashes with the QoL | A relink patch moves vanilla code and data, and the QoL writes fixed addresses (INFERRED, section 4.1). Ours writes only the shared hook pointer `0x08043104` and the DiamondSoul block, so it is compatible with the QoL by construction. |
| Double Chaos | Desperation snake: **no room in the game's work heap** for a third snake (VERIFIED arithmetic, section 4.4). It degrades gracefully to "no extra snake". A v2 fix is described. DVD: both stacked cores move together, with an optional mirror. |
| Files | `tools/re/diamond/proto/chaos_mods.asm` (both mods, 872 B incl. config), `chaos_debug.asm` (DEBUG hotkeys, 460 B), `chaos_testrom_body.asm`, `chaos_mods_testrom.asm` (vanilla spikes), `chaos_mods_testrom_spiral.asm` (Spiral values), `tools/re/diamond/emu/ds-chaos-monitor.lua` (read-only mGBA monitor). |

## 1. The Chaos fight in the vanilla ROM

### 1.1 Rooms, entities, hand-over (VERIFIED)

| Room | Header | Entity list (12-byte records) | Notes |
|---|---|---|---|
| 11:20 (phase 1) | `0x08522ABC`, list pointer at `0x08522AD0` | `0x08523B90`: Chaos `0x70` at (128,128) uid 1 var A 1 var B 0; special object 07 at (0,0) (palette effect) | no doors (door count 0) |
| 11:22 (phase 2) | `0x08522BDC`, list pointer at `0x08522BF0` | `0x08523C20`: object 07 at (0,0); Chaos `0x70` at (120,128) uid 1 var A 1 var B **1** | no doors; collision layer 256 x 256 px |

`EnemyChaosCreate` `0x080A1E38` (the enemy-table create pointer of id 0x70) branches on var B first:

```
0x080A1E40  movs r1,#50 ; ldrsh r0,[r5,r1]     ; var B
0x080A1E44  cmp r0,#0 ; beq 0x80A1E56          ; var B = 0 -> phase 1 below
0x080A1E48  bl FUN_080a4408                    ; var B != 0 -> phase-2 core
```

* Phase 1 (var B 0) checks the Chaos boss flag (`0x0200037E & 0x80`, at `0x080A1E70-0x080A1E7C`) and builds three
  parts (`FUN_080a27f8`, `FUN_080a25a4`, 3 x `FUN_080a2a4c`, which holds a 3000 literal at `0x080A2B40`). Players
  call these the phase-1 "statues"/"orbs" (Discord L4114, L4369). When phase 1 ends, `FUN_080a22a0` does
  `TeleportPlayer(0x08522BDC, 0, 0, 80, 160)` and `FUN_08011ad0(0x02000060)` (`0x080A23FA-0x080A2410`).
* The phase-2 path (`FUN_080a4408`) has **no** boss-flag check, so any entry into 11:22 spawns the core. The DEBUG
  teleport (section 7) relies on this.
* Both rooms are reached only by warp or by this teleport. Fuse's `boss=Dead-endShuffle` keeps Chaos vanilla
  (fuse-settings.md), and area/door rando cannot touch rooms without doors. Neither room has pickups, so Fuse's
  `enemy≠Vanilla` pickup-reserve placeholders never appear there. Fuse's enemy rando never changes id 112.

### 1.2 Phase-2 core: creation (`FUN_080a4408`, VERIFIED)

| Step | Address | Effect |
|---|---|---|
| update := `0x080A6ED5` | `0x080A4412` | `EnemyChaos2Update` (Ghidra "ChaosUpdate2?"). This value identifies a phase-2 core |
| work := `FUN_0806c2cc(10)` | `0x080A4418` | 10 words from the work heap (section 1.6), stored at `+0x20` |
| `FUN_080a712c` (Chaos2Create) | `0x080A4426` | loads gfx `0x08119224` and palette `0x0820AD70` three times. Work `+0` gfx, `+4` palette (eyes), `+8` palette (snake, spikes, orbs) |
| `InitializeEnemyFromDNA` | `0x080A4444` | table stats (ATK/DEF/HP ...) |
| callbacks | `0x080A4448-0x080A4450` | `SetCallbacksAndIframes2(e, 8, 0, 0x080A4C0D)`: **no on-hurt-player callback** (`+0x7C = 0`), on-damaged = `FUN_080a4c0c` |
| z = 26 | `0x080A4470` | |
| **HP := 3000** | `0x080A4476` `ldr r0,=0xBB8 ; strh r0,[r5,#0x34]` | overwrites the table HP. Fuse `enemystat` HP rolls therefore never reach the core. That explains Discord L4114-4117, where a "+HP" Chaos core still took about 2917 damage |
| state 0 | `0x080A447A` | intro |
| `0x0200042C` &#124;= `0x1`&#124;`0x2`&#124;`0x200000`&#124;`0x800000` | `0x080A4486-0x080A44A0` | `0x2` = boss fight (no suspend; Fuse telestart refuses). Phase 1 sets the same bits at `0x080A1F78` |
| eyes alive `+0x1C` := 4, base DEF `+0x1D` := `+0x3D` | `0x080A44BE-0x080A44C8` | used by the DEF formula (1.4) |
| `FUN_080a67c8` | `0x080A44CC` | a transient intro effect (particle slot, 1 affine matrix, deletes itself) |
| song 0x12 | `0x080A44D0` | |

### 1.3 Core update (`0x080A6ED4`) and its states (VERIFIED)

`EnemyChaos2Update` dispatches on state `+0x0A`: 0 → `Chaos2_Update_phase0` `0x080A4728`, 1 → `FUN_080a4508` (the
fight), 2 → empty, 3 → `Chaos2_Update` `0x080A49E0`. The death state sets boss flag `0x80` at `0x080A4B92` and
clears the boss-fight bit 0x2 of `0x0200042C` at `0x080A4BB0`. It plays effects and calls
`TeleportPlayer(0x0852362C, 0, 0, 128, 112)` (the ending) at `0x080A4BC6`.

Neither the core update nor its state functions apply velocity (there is no `FUN_0806d3ac` call; `Check_Collisions?`
`0x0806E314` only collides), so the core is stationary in vanilla. Its `+0x48`/`+0x50` hold the spike angle and angle
step, not a velocity.

**Intro (state 0, substate `+0x0B`, jump table `0x080A474C`):** substate 0 starts fades and sets `0x0200042C |= 0x20`.
Substates 1-3 are timed (60, 120 and 40 frames). At the end of substate 3, `FUN_080a4d64` creates **4 eyes** at screen
(24,40), (216,40), (24,120) and (216,120) (`0x080A48D4-0x080A4910`). Substate 4 waits 40 frames, sets state 1 and
calls **`BoneDragonCreate(core, 0, 0, 0)` at `0x080A4976`**. Substate 10 (dialogue-gated variant, entry not traced)
calls it at `0x080A49C8`. The intro lasts about 260 frames.

**Fight (state 1, `FUN_080a4508`, jump table `0x080A452C`):**

| Substate | What happens |
|---|---|
| 0 idle | Timer work `+0xC` = 180 + rand&127 frames. Then 50/50: spike attack (substate 1), or orb attack (substate 10), but only when no orbs are alive (work `+0x14` == 0); otherwise it re-rolls the timer |
| 1 spike wind-up | 56 frames (`0x080A458E`). Direction is random: `+0x50` = `0x1556` or `0xFFFFEAAB` (literals at `0x080A45A4` / `0x080A45B4`). Start angle `+0x48` = `0x4000` |
| 2 spikes | `FUN_080a5048(core, cos*24, sin*24, angle)` fires one spike at radius 24 px. Then angle += step and count work `+0x10`++. Period: `cmp r0,#5` at `0x080A460C` gives one spike every 7 frames. End: `cmp r0,#11` at `0x080A4662` gives 12 spikes |
| 10 orb wind-up | 60 frames, effect `FUN_080a6be8` every 4 frames |
| 11 orbs | 4 x `Create_Chaos_Orb` (`0x080A46C2-0x080A46F4`) from the core with velocities (±6, ±3) px/frame |

Spikes (`FUN_080a5048`, update `0x080A51C0`): particle slot, ATK 100 (hard-coded, `0x080A515C`), 3 px/frame radially.
A spike is deleted when it goes off screen (`EntityCheckOffScreen` `0x080A5222`), after 240 frames, or when the core
dies.
Orbs (`Create_Chaos_Orb` `0x080A5270`, update `0x080A537C`): particle slot, HP 600, ATK 110, damped and **homing** on
the player (`[0x02013168]`, `0x080A53C4-0x080A5462`), and they live 1500 frames. While any orb lives, work `+0x14`
stays 1.

Eyes (`FUN_080a4d64`, update `0x080A4E80`): particle slot, HP 3000 (literal `0x080A4E70`), ATK 85, contact damage. On
death, core `+0x1C`-- (`0x080A5030-0x080A503C`). An eye dies with the core (state 3) or when its parent pointer
`+0x10` stops being a Chaos entity.

### 1.4 Core damage callback `FUN_080a4c0c` (VERIFIED)

```
0x080A4C14  movs r1,#28 ; ldrsb r1,[r4,r1]      ; eyes alive
0x080A4C18  lsls r0,r1,#2 ; adds r0,r0,r1 ; lsls r0,r0,#2   ; *20   <- Fuse enemystat: movs r0,#L ; muls r0,r1 ; nop
0x080A4C1E  ldrb r1,[r4,#29] ; adds ; cap 255 -> strb [r4,#0x3D]   ; DEF = base + 20*eyes (vanilla 120..200)
...
0x080A4C54  ldrh r0,[r4,#52] ; subs r0,r0,r1 ; strh r0,[r4,#52]    ; HP -= damage
0x080A4C6A  cmp r0,#0 ; bgt done -> state 3, sound 0x1010, 0x0200042C &= ~1
```

The DEF is recomputed on every hit. That is why a poison weakness only helps the first hit (Discord L4351, D25).

### 1.5 The bone snake (`BoneDragonCreate` `0x080A57BC`, `BoneDragonUpdate` `0x080A5A7C`, VERIFIED)

`BoneDragonCreate(r0 = parent core, r1 = dx, r2 = dy)` (16.16; r3 unused) builds **1 head + 8 segments**:

| Resource | Where | Failure handling |
|---|---|---|
| head: 1 **particle** slot (0x49..0xCF), update `0x080A5A7D` | `GetEntitySlot(0x49,0xCF)` `0x080A57DE` | slot full: return, nothing created |
| head history buffer: **180 words** (120 entries x 6 B) | `FUN_0806c2cc(180)` `0x080A57F4`, head `+0x24` | fail: `DeleteEntity(head)`, clean |
| head affine matrix | `FUN_0803e654(1)` `0x080A58B4` | fail: head deleted, **180-word block leaked** until the room reloads |
| 8 segments: **room** slots (0x1B..0x48, or 0xD0..0xDF), update `0x080A62B9` | `GetRoomEntitySlot` `0x080A595C` (loop `r5` = 7..0) | fail: head deleted. Segments made so far kill themselves (parent check `0x080A62D6-0x080A62F4`). Heap block and head matrix leak |
| tail (segment 7) affine matrix | `FUN_0803e654(1)` `0x080A59F0` | fail: only that segment is deleted; the snake runs without its tail piece |
| graphics / palette | **reused** from the core's work block (`LoadSprite(e, 0x08226B58, work+0, work+8)`) | no VRAM or OBJ-palette allocation, so the GraphicsAllocFixes class of bugs cannot occur |

Head fields: `+0x10` = parent core, `+0x3C` ATK = **85 hard-coded** (`0x080A5860`), contact callback `0x080A7045`,
no damage callback (invulnerable), `+0x17` path type 0 and `+0x1B` waypoint 4 at creation (z 30, `+0x72` bit
0x04 set and 0x02 clear). The AI moves between waypoints (tables copied from `0x08119264`-`0x081192EF`) with an
accelerating speed (`+0x50`, step `+0x54`). It switches between a mode with collision flags `+0x72` 0x02/0x04
cleared and z 17 (`0x080A602E-0x080A6044`) and a mode with both set and z 25 (`0x080A5FCC-0x080A5FDE`); the flags'
exact meaning (hitbox on/off) is INFERRED. Sometimes it attacks: animation `0x085283CC`; at keyframe 9
`FUN_080a65c0` fires the "big orb" (Discord L6848). Segments replay the head's history 8 entries apart and correct
for camera scroll with `+0x18/+0x19` (camera at creation).

**Clean-up:** the head enters its dying state 10 (40 frames of explosions, then it frees its heap block at
`0x080A6290` and its matrix at `0x080A629A`, then `DeleteEntity`) when the parent's update is 0, the parent's id
changes (`0x080A5AE8-0x080A5B08`), or the parent enters state 3 (`0x080A6104-0x080A6124`). **Any snake whose head
`+0x10` points at the core dies with the core.** This is what makes an extra snake safe.

### 1.6 Resource budget of the phase-2 room

| Pool | Size | Vanilla phase 2 | Evidence |
|---|---|---|---|
| Room slots 0x1B..0x48 | 46 | core 1 + object 07 1 + snake segments 8 = **10** | VERIFIED (lists, `BoneDragonCreate`) |
| Particle slots 0x49..0xCF | 135 | 4 eyes + 1 head + spikes (about 5-7 alive) + 4 orbs + breath shots + player particles | VERIFIED creators; counts INFERRED |
| Work heap `0x020143F4` | 512 words: header u16 used, u16 size; first-fit needs size >= n+2 | init: 1 free block of **511** (`0x0806C3BE-0x0806C3C2`). Core 10+1 and snake 180+1 → **319 free** | VERIFIED code; INFERRED that `FUN_0806c354` runs on every room load |
| OAM affine matrices, entity range | 24 (matrices 8..31: `FUN_0803e618(8, 24)` at `0x0803E45C`) | snake 2 + transient intro effect 1 + death explosions | VERIFIED; matrices are reset only by game-state changes (`FUN_0803e438` callers), INFERRED |
| Room OBJ palettes | 4 | core uses 3 palette loads; **sub-entities add none** | VERIFIED |

Other heap users that may be live during the fight: the player's after-image `0x08045942`
(`AfterImage_Backdash_Omnia`, 49 words), and code that may also back soul summons (White Dragon create `0x08076694`,
50 words; enemy code at `0x080B3FCC-0x080B3FE4`, 4+4+32 words). There are 17 heap call sites in the whole ROM.
VERIFIED call sites; whether player souls reach them is INFERRED.

## 2. Fuse's Chaos patches on this ROM (VERIFIED disassembly of each site)

| Fuse tweak | Site | Real meaning |
|---|---|---|
| `SpiralChaos$` (`chaos=Spiral`) | `0x080A45A4` u32 `0x1556`→`0xAAB`; `0x080A45B4` u32 `0xFFFFEAAB`→`0xFFFFF556` | spike angle step ±30° → ±15° |
| | `0x080A460C` `cmp r0,#5`→`#8` | one spike every 7 → 10 frames |
| | `0x080A4662` `cmp r0,#11`→`#176` | 12 → 177 spikes per attack (one turn in 84 frames → about 7.4 turns in 1770 frames) |
| `DoubleChaos$` (`chaos=Double`) | list pointers `0x08522AD0`, `0x08522BF0` → copies at `0x08651200+` | duplicates the Chaos record in both rooms (same x,y, byte +7 = 1; fuse-logic.md 17). Two stacked phase-1 bosses, then **two stacked cores**, each with its own 4 eyes, snake, spikes (own random direction) and orbs (follows from 1.2-1.5) |
| `ChaosEyeRespawn$` (`eyes=`) | `0x080A4F2E`, `0x080A4F82` (eye update) → `0x0870A400` | a dead eye waits 1200+(0..2047) frames (Fast: 600+0..511), then revives with 1000 (Fast: 100) HP and does core `+0x1C`++ (DEF back up) |
| `EnemyStatRando$` | `0x080A4C18` | DEF per eye becomes L = def/10 (1.4) |
| `ChaosRingSpawnFix$` | `0x0800F48C` nop | the **Chaos Ring item** pickup spawn check in `Load_Entity`. Unrelated to the boss |

fusecv's "Double + Spiral cannot be dodged" (L4090) follows from the table: two stacked emitters can roll opposite
spin directions. The "HP desync, only one core dies" (L4092) is INFERRED to follow from per-core eye respawn timers:
each core's DEF depends on its own eyes, and the first core to reach 0 HP runs the ending teleport.

Sub-entity attack values are constants set at spawn: spikes 100, eyes 85, snake 85, orbs 110. Fuse's ATK rolls on
id 112 therefore probably do not change phase-2 projectile damage. INFERRED; confirm with a "+Atk" Chaos.

## 3. "Spiral DVD Chaos"

### 3.1 Origin of the phrase

`grep -i dvd` finds nothing in `ironsoul_channel.txt`, the other kemono dumps, `coppersoul_gdoc.txt`, the IronSoul
rules or any `docs/`. "Spiral" is established: Fuse `chaos=Spiral`, originally fusecv's `aos_chaos2sp.ips`, part of
IronSoul and CopperSoul2024/2026. Players describe it as "multiple revolutions" with gaps you can only survive by
"circling the core along with the spikes" (L3963, L3969). "DVD" is new with the user's list. The common meaning is
the bouncing DVD-logo screensaver: constant diagonal motion, reflection at the screen edges, and the "did it hit the
corner?" moment.

### 3.2 Interpretations

| # | Reading | Fit | Cost |
|---|---|---|---|
| **A (lead)** | The Chaos **core drifts diagonally and bounces off the screen edges** while it fights. With Spiral on, the spiral's centre moves | Best fit: Chaos = the core, and the name mirrors Fuse's "Spiral Chaos" / "Double Chaos". It directly attacks the known counter-strategy (circle the static core) | Small: no vanilla code edits (3.3) |
| B | The **spikes** bounce off the screen edges instead of vanishing | Plausible ("DVD" = bouncing projectiles). With Spiral (177 spikes) the screen fills; likely undodgeable without a bounce cap | Medium: 4-byte BL at `0x080A5222` (spike update's off-screen check) to a trampoline. The DS routine reflects `+0x48/+0x4C`, counts bounces, and recomputes the spike frame/flip from the new angle (`FUN_080d811c` atan2; table `0x08119230`, 13 x u16 frame + u16 flip, index = angle / 0x1555 as at `0x080A50E6-0x080A5138`) |
| C | The 4 big **orbs** bounce DVD-style (constant speed, reflect) instead of homing | Plausible, orbs are already "balls" | Medium: replace the homing/damping block `0x080A53C4-0x080A5462` of `ChaosOrbUpdate` (stub + DS routine). Orbs live 1500 frames |
| D | "DVD" as shorthand for **Double**: Spiral + Double Chaos stacked (community-rules.md D13, exorionhagen L4084) | Possible but weaker: "DVD" is not a known abbreviation in the channel. fusecv rejected the combination as undodgeable except by i-frame abuse (L4090) | Trivial: with Fuse `chaos=Double`, DiamondSoul writes the four spike constants itself. Fuse leaves those sites alone under Double, so there is no conflict |

Ask the user to confirm A. B, C and D can be added as separate switches later.

### 3.3 Design A ("DVD core")

* **Hook:** a DiamondSoul frame hook (shared dispatcher on `0x08043104`, toolchain.md). It runs inside the
  HP-display entity's update, i.e. before the room entities in the same `UpdateEntities` pass. The core is
  therefore moved first and then fires its spikes from the new position.
* **Find cores:** cheap gate `[0x02000088] == 0x08522BDC`, then scan slots 0x1B..0x48 and 0xD0..0xDF for
  `+0 == 0x080A6ED5` and `+0x36 == 0x70`. Double Chaos yields two cores.
* **Move:** only in state 1. Optionally only during the spike attack (substates 1-2, flag `CHF_DVD_SPIKES`). Add our
  own (vx, vy) to `+0x40/+0x44` (screen 16.16). When the centre leaves [LEFT, RIGHT] x [TOP, BOTTOM] (screen pixels),
  clamp it and flip the sign of that axis. A bounce counts only when the velocity pointed into the wall. A screen
  edge rather than a room edge keeps the core visible and inside the collision window. Collision runs only on-screen
  (`Check_Collisions?` `0x0806E314` → `CheckEntityCloseToPoint(e,-16,0,272,176)`), and spikes spawned off-screen
  would be deleted at once. Optional white flash on bounce (`+0x2D = 8`, flag `CHF_DVD_FLASH`), a nod to the logo's
  colour change.
* **State:** per-core velocity in DiamondSoul RAM, 2 entries {core, vx, vy}. An entry is dropped when its core is in
  the intro (state 0) and reused when its slot no longer holds a core. The RAM has a signature word.
* **Defaults (calibrate):** speed 0.5 px/frame per axis (45°). Bounds x 48..192, y 40..120, i.e. inside the rectangle
  of the 4 eyes. In a 144 x 80 box a 45° path is periodic and hits a corner about every 1440 frames (24 s).
* **Spiral interplay:** spikes spawn at radius 24 from the core's position at each shot and do not inherit its
  velocity. At 0.5 px/frame the core travels about 885 px per axis during one Spiral attack (1770 frames): about 6
  horizontal and 11 vertical crossings of the box.
* **Fairness facts:** the core has no on-hurt-player callback (`+0x7C = 0`, `0x080A444E`), so touching the moving
  core does no damage (field VERIFIED; "no callback = no contact damage" INFERRED). The eyes stay at their corners.
  The snake moves independently.
* **"Spiral DVD Chaos" preset** = Fuse `chaos=Spiral` (Fuse already writes those four constants in CopperSoul2026)
  + DS DVD on. DiamondSoul must not write the Fuse-owned spiral sites itself (`taken-hooks.json`). With
  `chaos=Double` both cores keep the same velocity and stay stacked. `CHF_DVD_MIRROR` (test only) splits them into
  two moving emitters, which fusecv's L4090 warning predicts to be unfair.

## 4. Desperation Snake (2nd bone snake under 500 core HP)

### 4.1 fusecv's version and the QoL crash

fusecv posted `desparation_snake20260211.tar` on 2026-02-11: "when chaos core hp drops under 500, a 2nd bone snake
spawns" (L7221). Jupiter put it on the DiamondSoul list (L7233). fusecv: "it will most likely crash when trying to
use it with the QOL patch. keep the relink-patches away from non-trivial classic patches" (L7239). The archive gives
no deeper reason, and the .tar was never downloadable (`research/kemono/files/wanted.txt`).

Why (INFERRED from VERIFIED relinker behaviour): a relink `.tar` is linked by Fuse's ReplaceLink. When it replaces or
hooks code, **all vanilla code after the edit and all vanilla data shift** (fuse-patches.md 6.6 probe: data moved
+0xDC). Fuse rebases its own addresses, but the QoL is a fixed-address patch applied afterwards: its hooks
(`0x0806E256`, `0x080D7078`, ...), its code pool in the German strings (`0x08113DF0`) and its data at `0x087AC000`
would land on moved bytes (qol-engine.md notes the same). A desperation snake that hooks the Chaos code at
`0x080A4xxx` shifts everything from there on, including `0x080D7078`.

Our implementation moves nothing. It writes the shared hook pointer `0x08043104` (free under every Fuse and QoL
option), plus code and data in the DiamondSoul block `0x087B0000+`.

### 4.2 Design

* **Trigger (stateless):** in the same frame hook as 3.3, for each core in state 1 with `0 < HP < CHC_THRESH` (500):
  count live heads with `+0 == 0x080A5A7D`, `+0x10 == core` and state != 10 in the particle slots. If fewer than
  `CHC_SNAKES` (2 = vanilla snake + 1), spawn. The head count is the "already spawned" marker: the vanilla snake
  lives until the core dies (1.5). This needs no per-fight RAM, so it cannot get out of step on a retry, a reload
  or with Double Chaos.
* **Spawn:** `BoneDragonCreate(core, dx<<16, dy<<16, 0)` through a register veneer. With dx = dy = 0 the new snake
  starts at the core in the same initial mode as the vanilla snake (path type 0, waypoint 4, z 30, collision bit
  0x02 clear). Whether that first phase is harmless and readable as a telegraph must be checked in the emulator.
  An optional sound cue `CHC_SOUND` (0 = none) is available. fusecv's follow-up "snake radar" (L7243, function
  unknown) hints that a telegraph was felt to be needed.
* **All-or-nothing pre-check** (so the leaky failure paths of 1.5 never run): at least 1 free particle slot, at
  least 8 free slots in the range `GetRoomEntitySlot` will use (`[0x0200008E] & 0x40` picks 0xD0..0xDF), a free heap
  block of at least 182 words (the walk mirrors `FUN_0806c2cc`), and at least 2 free matrices in
  [`[0x03001A06]`, +`[0x03001A08]`) of the bitmask `[0x03001A0C]`. If the check fails, the hook retries next frame.
* **Why it is safe:** graphics and palettes are reused (1.5). The new snake dies, frees its memory and frees its
  matrices together with the core (1.5). Death of the core at HP <= 0 skips spawning (`HP > 0` check). Fuse's
  `enemystat` cannot move the threshold, because core HP is always 3000.
* **Difficulty knobs:** threshold, snake count, spawn offset and cue (config block 5.2). Snake damage is a fixed 85
  ATK.

### 4.3 Budget, single Chaos

Heap after the vanilla snake: 319 free words. The second snake takes 181, leaving **138**. Room slots 10 → 18 of
46. Matrices: +2. Particle slots: +1 (head) and its breath shots. A third snake would not fit the heap (138 < 182),
so `CHC_SNAKES` > 2 is pointless in single Chaos (the hook keeps retrying harmlessly).

### 4.4 Double Chaos (VERIFIED arithmetic, INFERRED runtime)

511 − 2 cores x 11 − 2 snakes x 181 = **127 free words < 182**. No desperation snake can be allocated. Our pre-check
sees this and spawns nothing. Any version that goes through `BoneDragonCreate` hits the same wall; whether fusecv's
did is unknown (vennobennu's "does this work with all variants of Chaos?", L7230, was never answered). Options:

1. v1 (prototype): no effect with `chaos=Double`. The UI shows "no effect with Double Chaos".
2. v2: redirect the BL at `0x080A57F4` (in `BoneDragonCreate`, not taken by Fuse or the QoL) through a French-string
   trampoline (`free-space.json` `blTrampolines`; BL distance about 0x62000, in range) to a wrapper. The wrapper
   calls `FUN_0806c2cc` and, only when that fails **and** our spawner armed it, returns a static 724-byte EWRAM
   buffer (4-byte header + 720 B). The head's free path `FUN_0806c250(ptr)` only zeroes the u16 at `ptr-4` and then
   coalesces the real heap (`0x0806C260-0x0806C2C2`), so it simply marks our static buffer free. Cost: 724 of the
   2 KiB DiamondSoul RAM, one 4-byte vanilla edit, 8 trampoline bytes. Gives one extra snake for both cores together.
3. Alternative v2: in Double Chaos, make "desperation" speed up the two existing snakes instead (head `+0x54`
   acceleration and the speed caps `0x27FFF`/... in `BoneDragonUpdate`). Not a "second snake".

## 5. Implementation (prototype)

### 5.1 Files and sizes (armips v0.11.0, build A at `0x087B0000`)

| File | Content |
|---|---|
| `tools/re/diamond/proto/chaos_mods.asm` | module: `ch_frame` (hook entry), `ch_config` (0x20 B), both mods, resource check. **872 B** incl. config and literal pools |
| `tools/re/diamond/proto/chaos_debug.asm` | DEBUG hotkeys (section 7), **460 B**. Never in a race ROM |
| `tools/re/diamond/proto/chaos_testrom_body.asm` | test dispatcher (`HPDisplayUpdate`, then `ch_frame`, then `ch_debug`) and the "DSOUL-CHAOS-TEST" marker |
| `.../chaos_mods_testrom.asm`, `.../chaos_mods_testrom_spiral.asm` | test builds (vanilla spike constants / Fuse Spiral values written at the four spike sites) |
| `tools/re/diamond/emu/ds-chaos-monitor.lua` | read-only mGBA monitor (core HP/state/position, head count, free room/particle slots, largest heap block, free matrices, camera, DS live config) |

Template (asm-build.mjs, self-check passed): `hook` 4 B at `0x08043104` (`{u32(ds:ch_test_dispatch|1)}`). `code`
1388 B at `DS_ROM_BASE+0`, with 9 holes: 8 x `dsram` and 1 x `ds:ch_config`. Spike sites 4+4+1+1 B. The test ROMs
differ from the clean ROM only in `0x08043104-0x08043106`, the four spike sites (spiral build) and
`0x087B0000-0x087B056A`.

### 5.2 Config block (`ch_config`, copied to RAM once; the engine writes it per seed)

| Off | Field | Prototype default |
|---|---|---|
| 0x00 u8 | flags: 0x01 desperation, 0x02 DVD, 0x04 DVD only during spikes, 0x08 flash on bounce, 0x10 mirror 2nd core | test ROM 0x03 |
| 0x01 u8 | snakes wanted below threshold | 2 |
| 0x02 u16 | HP threshold | 500 |
| 0x04 u16 | spawn sound id (0 = none) | 0 |
| 0x06/0x08 s16 | spawn offset dx/dy (px) | 0/0 |
| 0x0A..0x10 u16 | DVD bounds left/top/right/bottom (screen px, core centre) | 48/40/192/120 |
| 0x14/0x18 s32 | DVD start velocity (16.16 px/frame) | 0x8000/0x8000 |
| 0x1C u32 | room gate | `0x08522BDC` |

RAM (`CH_RAM`, 0x40 B; prototype `DS_RAM_BASE+0x200` = `0x0203F200`): signature "CHDS", 2 DVD entries, 4 debug
bytes, live config. The engine's RAM allocator should own the final offset (the room-modifier prototype uses
`+0x100..+0x13F`).

### 5.3 Engine integration and switchability

* Each mod is a flag bit. With flags = 0, `ch_frame` returns after the RAM check. With both mods off, the engine
  should not register `ch_frame` in the dispatcher at all (hook-table entry 0), so no byte outside the DS block
  changes.
* Vanilla bytes written: none, apart from the shared dispatcher pointer. v2 Double-Chaos support would add the
  4-byte BL at `0x080A57F4` plus a trampoline.
* Not compatible with Xanthus's XanHook patches (they also own `0x08043104`); this is the same for every DS frame
  hook.
* Credits: fusecv for the desperation-snake idea (our code is independent). The DVD idea is from the user's list.
  No Xanthus code is used; his Ghidra labels appear only in comments.

## 6. Interactions

| Setting | Spiral DVD (A) | Desperation snake |
|---|---|---|
| `chaos=Vanilla` | moves the 12-spike emitter | works (2 snakes) |
| `chaos=Spiral` | the intended combination | works. The densest fight; test first |
| `chaos=Double` | both cores move together (mirror optional) | **no extra snake** (4.4) unless v2 |
| `eyes=Respawn*` | independent (eyes static) | independent. More time spent under 500 HP with two snakes if eyes keep DEF up |
| `enemystat` | none (core movement only) | threshold is absolute and the core is always 3000 HP. The DEF patch at `0x080A4C18` is untouched |
| `boss` / `area` / door rando / `enemy` | none: Chaos rooms are never shuffled and have no doors or pickups | same |
| `telestart` (L+Select) | refused during boss fights by Fuse itself | same |
| QoL gear reset, all-bosses, softcore auto-save | not involved: the core uses its own damage callback rather than `DamageEnemy` (QoL hook `0x0806E256`); softcore saves only for pre-Graham bosses; the Chaos kill ends the game | same |
| QoL code/data pools, Shanoa, Doppelganger | no overlap (`taken-hooks.json`) | same. Watch the heap and matrices with Shanoa (unknown users) |
| Other DS mods (+/- speed, room modifiers) | an enemy speed-up that double-updates the core speeds up spikes but not our movement (our hook runs once) | snakes in particle slots are not touched by Xanthus-style hyper mode (it scans 0x1B..0x48 with HP > 0) |

## 7. How to test

### 7.1 Test ROMs (scratchpad only, built 2026-10-18 from the clean ROM)

```
node tools/re/diamond/asm-build.mjs tools/re/diamond/proto/chaos_mods_testrom_spiral.asm --out <scratch>/cb \
     --rom "<clean or pipeline-output ROM>" --patched <scratch>/cb/aos-chaos-test-spiral.gba
```

| Build | SHA-256 |
|---|---|
| `aos-chaos-test-vanillaspikes.gba` (vanilla spike constants) | `3e359556...e5d8` |
| `aos-chaos-test-spiral.gba` (Fuse Spiral values) | `f9cca6f5...6ace` |

To test on the real baseline, build on a Fuse `CopperSoul2026` + QoL `CopperSoul` output instead of the clean ROM.
The test build always writes the four spike constants, so pick the variant that matches the intended `chaos` value.

### 7.2 DEBUG hotkeys (test ROM only; L+R held, in game, not paused)

| Keys | Effect |
|---|---|
| L+R+Down held 1 s | teleport to the core room 11:22 with full HP/MP, with the same call as the vanilla phase-1 hand-over. Refused during a boss fight or input lock |
| L+R+Up | every fighting core drops to HP 550 (threshold + 50), so a few hits test the desperation spawn |
| L+R+Right / Left | DVD speed ±0x2000 (1/8 px/frame) per axis, between 0x2000 and 0x30000 |
| L+R+A / B | toggle DVD / desperation snake |

Loadout: the test ROM does not set one. Use a late-game save, or the reference late loadout of test-strategy.md 1.4
(Lv 7, RandHighTop weapon, full movement, typical Chaos souls), until the shared boss gym exists.

### 7.3 Order of checks

1. **Smoke, one attempt per variant**, with `ds-chaos-monitor.lua` and `ds-boss-test.lua` loaded:
   * the teleport lands in 11:22 and the intro plays;
   * the core moves only in state 1 and stays inside the bounds;
   * after L+R+Up and a hit, the monitor logs "snake heads 1 -> 2" once, never 3;
   * the second snake's segments follow it and it dies with the core;
   * the ending plays.
   Record the monitor's heap/matrix numbers at spawn time. Expected: heap 319 → 138, at least 2 matrices free.
2. **Calibrate:** note the camera (`cam x,y` in the monitor) during the fight. Adjust DVD bounds so the core never
   overlaps an eye and stays fully visible. Note whether the camera scrolls in 11:22 (INFERRED: yes, the room is
   256 x 256 and the segments correct for scroll).
3. **Human beatability** (test-strategy.md 1.4 pass criteria): 5 attempts with the reference loadout and 3 with a weak
   one for each of
   * desperation snake + Spiral;
   * DVD at 0.5 / 0.75 / 1.0 px/frame + Spiral;
   * both together.
   Then repeat the best candidate with `eyes=RespawnClassic` and `enemystat=Random`. Pass: at least 1 win in 5, no
   unavoidable damage pattern, no softlock or crash.
4. **Double Chaos:** confirm that no third snake appears (monitor heap < 182) and that DVD keeps the cores stacked.

## 8. Open questions

1. User: is reading A (moving core) what "DVD" means, or B/C (bouncing spikes/orbs) or D ("Double" + Spiral)? With
   A, should the core move only during Spiral attacks (flag 0x04) or all the time? (Both are switchable.)
2. User: threshold 500 and one extra snake as fusecv had it? Spawn cue (sound or flash)? What should Double Chaos do
   (v1 none / v2 static buffer / speed-up)?
3. Emulator: camera behaviour and DVD bounds in 11:22; the core sprite's real size versus the 16 x 16 hurtbox set at
   `0x080A4458`; whether "+Atk" Chaos changes phase-2 damage (section 2 says probably not).
4. Emulator: confirm the work heap is re-initialised per room load (`FUN_0806c354`) and how much heap/matrix space
   player souls take during the fight.
5. What does substate 10 of the intro (`0x080A4988`, dialogue check) correspond to (Julius mode? a repeat visit?)
   It also creates the snake, so the mods behave the same either way.

## 9. Notes for other DiamondSoul work

* The Chaos core **does** set the boss-fight bit: `0x0200042C |= 2` at `0x080A448C` (phase 2) and `0x080A1F78`
  (phase 1). During the fight Chaos code clears only bits 0x1 and 0x20. Bit 0x2 is cleared in the core's death state
  at `0x080A4BAC-0x080A4BB8`, next to the ending teleport (`TeleportPlayer(0x0852362C, 0, 0, 128, 112)` at
  `0x080A4BC6`). The room-modifier prototype's comment (`proto/room_modifiers.asm`: "no RM_GF_BOSS_FIGHT set site
  exists in Chaos code") should be rechecked against this.
* fuse-logic.md section 17 calls the SpiralChaos constants "INFERRED: Chaos movement constants". They are the spike
  attack's angle step, period and count (section 2).
* Spawning extra copies of a boss sub-entity through its own create function from the frame hook is the cheapest
  "swarm/double" pattern when the sub-entity reuses the boss's resident graphics. Check each create function's
  failure paths for leaks (heap, affine matrices) and pre-check them as in 4.2.
