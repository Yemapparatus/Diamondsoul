# DiamondSoul: windy and bouncy boss rooms (roguelike room modifiers)

Topic of the DiamondSoul list: "Roguelike effects for bosses: Bouncy, windy", plus the per-boss items "Great Armor (with random swarm and windy/bouncy)", "Big Golem (with random swarm and windy/bouncy)" and "Double Balore (or windy/bouncy)".

**Status:** design and a working prototype. The prototype is assembled with armips v0.11.0 (`.tools/armips/v0.11.0`). It was unit-tested on the assembled bytes in a Thumb interpreter: every check passes (up to 46 per build) on the clean ROM, on a CopperSoul 2026 Fuse + CopperSoul QoL ROM, and on a Fuse AreaExpert ROM (Double Chaos, unlimited enemy rando). It has **not** been played on an emulator or hardware. It is **not** wired into `src/engines/diamond`. Every boss fight with a modifier still needs a human beatability test (section 10).

**Credits.** The windy and bouncy mechanics come from **Xanthus**'s room modifiers in *Castlevania: Aria of Sorrow Reprise*. Their source is published as the always-on patches in "Aria of Sorrow Patches by Xanthus" (`research/aos_patches-main`). The wind strengths, the wind cycle, the dust particle, the bounce timing, the hold-jump bounce, the player-state checks and the per-frame hook technique are all his. DSVEdit (LagoLunatic, MIT) supplied the entity, room and boss-id formats. Xanthus's Ghidra export supplied most function names. That repository has **no licence**, so our port is third-party-derived. It must be listed as such in `vendor/PERMISSIONS.json` before any public build. This doc does not edit that file. The module also carries an in-ROM credit string (`rm_credit`).

Files:

| File | What |
|---|---|
| `tools/re/diamond/proto/room_modifiers.asm` | the module: `rm_frame` frame hook, gates, windy, bouncy, input-lock stub target, boss-id table, 64-byte option block |
| `tools/re/diamond/proto/room_modifiers_testrom.asm` | builds a **test ROM** from any pipeline output with the modifier on every boss (section 10) |
| `tools/re/diamond/proto/room_modifiers_template.asm` | engine-side build: code blob + 8-byte stub + sym2, no hook-site write (section 11) |
| `tools/re/diamond/proto/rm-sim.mjs` | Thumb interpreter + 46 behaviour checks on an assembled test ROM (section 7.4) |
| shared, by the knowledge-base work | `tools/re/diamond/asm/ds_vanilla.inc` (labels), `asm/hello_hook.asm` (dispatcher pattern), `docs/re/diamond/rom-facts.json` (rooms, bosses), `docs/re/diamond/taken-hooks.json` (Fuse/QoL write sites) |

Tags: **VERIFIED** means checked against the user's clean ROM (CRC32 35536183) by disassembly with `tools/re/thumb-disasm.js`, by a byte scan, or by running the assembled code. **INFERRED** means interpretation (names, purposes, game feel) or something that was not executed. Addresses are GBA bus addresses.

---

## 1. Summary

* **Hook.** The hook is the HP-display entity's update pointer, a literal at `0x08043104` (vanilla value `0x0804306D`). Xanthus uses the same method. No Fuse or QoL option writes `0x08043000-0x080431FF` (VERIFIED against `docs/re/fuse-rom-usage.json` and `docs/re/qol-writes.json`). `rm_frame` is one entry in the shared DiamondSoul frame dispatcher. An optional 8-byte stub at `SetInputOverride` (`0x080009A0`) records the frames in which the game forces the player's input.
* **Boss detection.** When the current room's entity list changes, the module scans it for a boss enemy with var A ≠ 0. It then gates every frame on four conditions:
  * the game's own "boss fight" bit, `GlobalFlags 0x0200042C & 0x2`: each boss except Chaos sets it when the fight starts, and the boss-defeat code clears it;
  * the boss's `BossFlags` bit;
  * the event bits `0x201`;
  * the input-lock stamp.

  This survives Fuse boss shuffle, area rando, enemy rando and Double Chaos, because shuffles rewire doors and do not move boss rooms (section 4).
* **Off when it should be.** The effect only runs:
  * in game state 4 with menu state 1;
  * outside events;
  * not while input is forced;
  * after a 90-frame warm-up;
  * until the boss's defeat flag is set.

  A gap in calls longer than 120 frames (a reload, a long pause) restarts the warm-up.
* **Cost.** The module is about 1.2 KB of ROM (fits at `0x087B0000`; everything from `0x087AE000` to `0x087FFFFF` is unused by every Fuse and QoL option) and uses 64 bytes of EWRAM at `0x0203F100`. Each frame it runs about 130 Thumb instructions in an active boss room and 38 elsewhere.
* **Switchable.** Each boss has its own mode byte in a ROM option block: off, windy, bouncy, both, or "pick one of the two on each entry". Global flags cover particles, Julius mode, the hold-jump bounce, the lock stamp and the double-jump cancel. A test-ROM builder turns any generated seed into a test build.

---

## 2. How Xanthus's modifiers work (from `aos_r_*.asm`; constants are his)

### 2.1 XanHooks: the per-frame hook (`aos_r_xan_hook_update.asm`)

* `.org 0x08043104 : .word 0x087D0001`. The HP-display entity's update pointer is redirected to a dispatcher at `0x087D0000`. The dispatcher calls the original `0x0804306D` (`HPDisplayUpdate`, Ghidra label) through `bx r4`. It then walks 12 word slots at `0x087D0040`, calling each non-zero entry with `bx r6`.
* Code for hook *n* lives at `0x087D0100 + 0x200*(n-1)`. Its 16 bytes of RAM are at `0x0203E000 + 0x10*(n-1)`. Hooks must preserve r4-r6, the loop state.
* Slots: 9 = bouncy, 10 = windy, 11 = low/high gravity; 1-8 hold other modes.
* VERIFIED context: `CreatePlayerHPDisplay` `0x080430B0` does `GetEntitySlot(0x16, 0x19, [0x08043104])`, as `ldr r2,[pc]` at `0x080430B2`. So the HUD lives in a restricted slot (0x16-0x19). The ROM has exactly one word equal to `0x0804306D`, the literal at `0x08043104`, so repointing it affects nothing else.

### 2.2 Windy (`aos_r_windy_mode.asm`, hook 10)

Each frame, on the player entity `0x020004E4`:

1. **Rush-soul exclusion.** If the halfword at `+0x0A` (state | substate<<8) is `0x0309`, return. Xanthus calls this "state 9, substate 3 = rush soul active". The wind timer does not advance in this case.
2. **Strength** `r5`, in subpixels/frame² added to X speed `+0x48`:
   * 0x3000 on the ground. Xanthus's comment: 0x4000 "is too much for friction and will make you slide".
   * 0x4A00 when `+0x10 & 0x02` (airborne).
   * 0x1000 when `+0x11 & 0x04` (crouching or sliding).
   * 0x2000 when `+0x10 & 0x80` (hit-stun).

   These are checked in that order, so the last match wins.
3. **Cycle.** The timer at `[0x0203E090+0x10]` (= `0x0203E0A0`) is incremented first:
   * timer < 300: wind left;
   * < 420: calm;
   * < 720: wind right;
   * < 840: calm;
   * at 840 it resets to 0.

   That is 5 s / 2 s / 5 s / 2 s at 60 fps.
4. **Push.** Left: only if X speed ≥ -0x20000, then subtract `r5`. Right: only if X speed ≤ 0x20000, then add `r5`. The wind therefore never accelerates the player past 2 px/frame. It does not cap a faster player.
5. **Dust.** Whenever `GameTime 0x020000AC & 0xF == 0xF`, the code calls `ParticleCreate(x ± 0x160000, y - 0x160000, 4, 6)` at `0x08045CED`, giving a puff 22 px above the player on the upwind side. It then writes X speed ∓0x30000 into the particle's `+0x48`.

### 2.3 Bouncy (`aos_r_bouncy_mode.asm`, hook 9; "hold jump to keep bouncing")

Each frame:

1. `g = [player+0x10] & 0xF` (0 = on the ground).
2. If `g == 0` and the previous frame's `g != 0`, the player just landed. The landing code has already zeroed the Y speed, so:
   * restore last frame's Y speed into `+0x4C`;
   * if state `+0x0A` is 4 (hard landing), set it to 0;
   * if the high nibble of `+0x10` is exactly `0x80` (hurt), clear it;
   * call `func_create_bounce`;
   * set Y speed to 0.
3. Store `g` and the current Y speed for the next frame.

`func_create_bounce`:

* If the jump button (config `0x0201339A`) is held in the active keys (`0x0200001C`) and Y speed < `0x30000`, force Y speed to `0x30000`. Xanthus: "height similar to normal jump height".
* `px = Yspeed >> 16`. If px < 2, there is no bounce.
* Otherwise `frames = px*4 - 6`. It allocates a helper entity in the room range (`GetEntitySlot(0x1B, 0x48, …)` at `0x08000DA1`) with update `func_bounce_update` and stores `frames` at `+0x30`.
* It then masks `+0x10 &= 0xF2`, keeping the attack bits.

`func_bounce_update`, once per frame:

* Delete the helper if player state is `0x11` (teleport) or `0x0F` (stone).
* Increment the timer `+0x14`. At `frames`, delete.
* From timer 2 on, also delete if:
  * the player bumps the ceiling (`+0x13 & 0x20`);
  * state is 7 (dive kick) or 5 (Hippogryph);
  * the player is damaged (`0x020131D6 != 0`);
  * `0x020131B8 & 0x02` is set. In Reprise this bit was changed to 0x02 when Xanthus buffed Medusa heads.
* Otherwise set Y speed `-0x40000` (4 px/frame up) and `+0x10 |= 2` (single-jump state).

So a bounce rises at a constant 4 px/frame for `4·px-6` frames, then falls freely. Landing speed sets the next bounce, so without the jump button the bounces die out. Holding jump keeps them at roughly normal-jump height.

### 2.4 Low gravity (`aos_r_low_gravity.asm`, hook 11; reference only)

* If not swimming (`+0x12 & 0xF0 != 0x40`) and Y acceleration `+0x54 ≥ 0`: set `+0x54 = -0x2000`.
* If falling (`+0x4C > 0`), reduce `+0x4C` by `0x2000`.

The result is a slow, floaty fall. It is not part of this design, but the same hook and gates would host it.

### 2.5 Hazards in the originals, and what the port changes

| Original | Effect | Port |
|---|---|---|
| Windy writes `+0x48` of the particle without checking `ParticleCreate`'s result | when slots 0x49-0xCF are full (enemy projectiles, swarms), it writes to address 0x48 (BIOS, ignored on hardware; undefined in some emulators) | null check |
| Bouncy `func_create_bounce`: after `lsr r1,0x10`, `str r2,[r1,0x4C]` uses the *speed* as a base | writes 0 to a BIOS address; the intended "speed = 0" happens later in the caller anyway | removed (caller zeroes) |
| `func_get_entity_slot` never sets r2 (the `ldr r2,=func_do_nothing` sits after an unconditional branch), and the caller stores into `[r0]` even when no slot is free | junk update pointer for one moment; null writes when the room is full | **no helper entity at all**: the bounce timer lives in our RAM and runs in the same per-frame hook, after the player's update, exactly where the helper ran |
| Bounce helper uses a room-entity slot 0x1B-0x48 | competes with the boss, its parts and DiamondSoul swarms | no slot used |
| Windy timer at `0x0203E0A0` | overlaps hook 11's RAM slot (harmless only because low gravity has no RAM) | own RAM block |
| `lsr` for the landing speed | an upward speed would become a huge bounce | `asr` |
| No gating at all (always-on modes) | the wind blows during door transitions (UpdateEntities also runs in menu state 3), events and in menus that call UpdateEntities | gates in section 4.3 |
| A double jump during a bounce is swallowed (the helper keeps forcing -4 px/frame) | wasted input | optional cancel when `+0x10 & 0x04` (flag `RMF_DJCANCEL`, ours) |

Reprise's own per-room activation logic is not public. Only the always-on extracts are in the repo. The boss-room gating below is our own.

---

## 3. Vanilla facts the design relies on

| Fact | Evidence | Status |
|---|---|---|
| EWRAM base: most code reads RAM as `[0x084F0B14] + offset`, and that word is `0x02000000` | ROM word; `docs/re/diamond/rom-facts.json` check `ramBasePtr` | VERIFIED |
| Main loop `0x080001F4`: `bl Input` at `0x0800021C`, `bl UpdateGameState` at `0x0800024C`, `FrameCounter (0x02000000) += 1` at `0x08000254-0x0800025C` | disassembly | VERIFIED |
| `UpdateGameState 0x08000500`: switch on `GameState 0x02000010`; case 4 → `bl 0x0800BEC0` (`GameState_InGame_Update`) | jump table `0x08000524` | VERIFIED |
| `GameState_InGame_Update`: switch on `MenuState 0x02000064` (table `0x0800BEF8`). Case 1 `0x0800C148` = normal play: `bl UpdateEntities` at `0x0800C16A`, then `UpdateTime_and_HUD 0x0800CA40` if not frozen. Case 3 `0x0800C248` (room transition) **also** calls UpdateEntities (`0x0800C2BA`). Case 6 `0x0800C2EE` (pause) calls only `SetInputOverride(1,0)` and `MenuNavigationUpdate 0x08047764` | disassembly | VERIFIED |
| `UpdateEntities 0x08000B64` has 38 BL callers, including menu code at `0x08047AB6`. It skips **all** update calls while `[0x0200A074] & 1` (frozen). Otherwise it updates slots 0..0xCF in order via `bx r1` (`0x080DA7A4`) with r0 = entity, so the player (slot 0) runs before the HUD (slot 0x16), which runs before room entities (0x1B+) | disassembly + BL scan | VERIFIED |
| `GetEntitySlot 0x08000DA0(first, last, update)`: first slot with update = 0; clears 0x84 bytes, stores update at +0 and slot at +0x10; returns 0 if none; does not call `update` | disassembly | VERIFIED |
| `Particle_Create 0x08045CEC(x, y, anim, arg4)`: `GetEntitySlot(0x49, 0xCF, 0x08045C9D)`, loads the common sprite pair `0x081C15F4/0x0820ED60` (the pair the HP display loads; already resident), sets +0x40/+0x44, returns 0 when full. Its update `0x08045C9C` integrates +0x48/+0x4C with +0x50/+0x54 and sets the delete bit (+0x59 \|= 8) at the end of the animation | disassembly | VERIFIED (that arg 4 is a palette: INFERRED) |
| `Input 0x080008B0`: raw keys from `0x04000130` to `0x02000014/16`. If `[0x0200001B] & 0xFC == 0`, the active keys `0x0200001C/1E` = raw; otherwise the level bits are cleared and the forced active keys are kept | disassembly | VERIFIED |
| `SetInputOverride 0x080009A0(prio r0, keys r1)` (Ghidra: "CutsceneMovePlayer?"): applies if no override is active this frame or `prio < current`; writes `0x0200001B = prio<<2 \| low bits`, `0x0200001C = keys`, `0x0200001E = keys & ~old`; returns 1 or 0. 76 BL callers: doors (`WoodDoorUpdate` ×6, `BossDoorUpdate` ×3, `BossDoorCreate`, `FUN_0804E4A0` ×9 …), events, save/warp objects, the in-game state machine, and boss intros (Legion `FUN_0809DB00` ×9, Headhunter ×2, Graham ×3, Julius, Chaos ×4, `BaloreCutscene`, Death `FUN_080BE414`). **No caller in player or soul code** (`0x08014000-0x08035000`) | disassembly; BL scan; simulator test F1/F2 runs the vanilla body | behaviour VERIFIED; caller attribution by nearest Ghidra or enemy-table pointer INFERRED |
| Nothing branches into `0x080009A2-0x080009A7`, and no ROM word points into it | BL, B/Bcond and pointer scans | VERIFIED |
| `GlobalFlags 0x0200042C` bit `0x2` ("boss fight, no suspend", DSVEdit) is **set** only at the 15 sites below and **cleared** at `PickupItem 0x0804455A`, Julius defeat `0x080D19C0`, Graham `FUN_080D2BDC` (`0x080D2D80`, `0x080D2E20`, `0x080D2F98`), `Update_BossOrb 0x080D6E2A` and `Create_BossOrb 0x080D6F7A` | scan of every `ldr =0x42C` use followed by `orr #2` or `and ~2` (249 uses; 89 OR-writes classified) | VERIFIED |
| bit `0x200` set at event start (`CreateCutsceneEvent 0x0805B4C6`) and cleared together with bit `0x1` at event end (`Event_Entity_Update 0x0805B67C-0x0805B686`). Bit 1 makes the event force input (`0x0805B4E6-0x0805B4F4` → `SetInputOverride(1,0)`) | disassembly | VERIFIED (the names "event running" / "event locks input" are INFERRED) |
| `Create_BossOrb 0x080D6EF8(x, y, bossBit, …)`: normal mode → `BossFlags 0x0200037E \|= 1<<bossBit` and `GlobalFlags &= ~2`. When `[0x020004CC] & 3` is set (boss rush, by DSVEdit/Xanthus naming: INFERRED) it sets the flag only. In Julius mode the fight bit is not cleared there. 10 BL callers (`ManticoreDeath` ×2 + 8 other boss routines). The QoL gear-reset hook `0x080D7078` and Fuse's BossLevels stub `0x080D7080` sit in its epilogue | disassembly; QoL/Fuse docs | VERIFIED |
| Great Armor sets the fight bit only for var A ≠ 0 (`0x0808A882-0x0808A8A2`). Balore sets it at **creation**, i.e. on room load, when `BossFlags & 0x40` and `[0x020004CC]&3` are clear (`0x080B5C3C-0x080B5C6E`) | disassembly | VERIFIED |
| No fight-bit set site exists in Chaos code. Chaos code ORs only bits `0x1` (`0x080A22E8`) and `0x20` (`0x080A47C8`) | same scan | VERIFIED (negative result of a pattern scan) |
| `LoadRoomEntities 0x0800F678(list)` stores `list` at `0x020003DC` (`str r6,[base+0x3D0+0xC]`) | disassembly | VERIFIED |
| Room entity record: 12 bytes, `x` s16 (0x7FFF ends the list), `y`, uid, **type +5**, **subtype/enemy id +6**, +7, **var A +8**, var B +10; room header `+0x14` = entity list | DSVEdit `Room Formats.txt`, `dsvlib/room.rb`; scan output decodes consistently | VERIFIED |
| Hippogryph sets player state 5 and `+0x10 \|= 0x12` (`0x08019230-0x08019244`), which matches Xanthus's flag notes | disassembly | VERIFIED (the other player flag meanings are Xanthus's labels: INFERRED) |
| No ROM code references EWRAM `0x02038000-0x0203FFFF` through a literal (highest is `0x02037B78`; rom-facts `ramRefs`). No base-relative offset ≥ 0x30000 is used as a RAM offset (the 5 such literals are masks or compare constants) | literal scans | VERIFIED as far as static scans go; that it is free at run time is INFERRED (Reprise runs with state at `0x0203E000`) |

### 3.1 Boss table

Boss rooms are found by `tools/re/diamond/rom-facts.mjs` (`rooms.bosses`) and independently by this doc's scan. The two agree.

| Boss | Enemy id | BossFlags bit | Room (sector:room) | Inside boss door | Fight bit set at | Intro forces input |
|---|---|---|---|---|---|---|
| Creaking Skull | 0x21 (var A 1) | 11 (0x0800) | `0x0850F58C` (0:10) | 2× (var B 11) | `CreakingSkullCreate` `0x0809586C` | door |
| Manticore | 0x36 (var A 1) | 10 (0x0400) | `0x08511DCC` (1:6) | 4× (var B 10) | Manticore update (`0x08072768`) `0x080729C4` | door |
| Great Armor | 0x3C (var A 0x0F) | 15 (0x8000) | `0x085134AC` (2:15) | 2× (var B 15) | `GreatArmorCreate` `0x0808A898` | door |
| Big Golem | 0x45 (var A 1) | 12 (0x1000) | `0x08514B48` (3:19) | 2× (var B 12) | `0x080A89C6` (Big Golem code: INFERRED from the enemy-table update `0x080A8224` and create `0x080A8328`) | door |
| Headhunter | 0x6A | 4 (0x0010) | `0x08516200` (4:11) | none (forced-entry doors, subtype 4, in the neighbours) | `HeadHunterCreate` `0x08081E84`; `0x08082F2C` | yes (`FUN_08082EA0`) |
| Julius | 0x6E | 2 (0x0004) | `0x085176F8` (5:6) | 2× (var B 2) | `JuliusBelmontCreate` `0x080CFB3A` | dialogue event + `FUN_080CFD0C` |
| Death | 0x6B | 1 (0x0002) | `0x08518838` (6:7) | 2× (var B 1) | Death create (`0x080BF2E8`) `0x080BF486` | Graham/Death event + `FUN_080BE414` |
| Legion | 0x6C | 5 (0x0020) | `0x0851BFD4` (7:37) | none (forced-entry door in 7:36) | Legion update `0x0809C8C2`, `0x0809C8DE`; `0x0809DB9C` | yes (`FUN_0809DB00` ×9) |
| Balore | 0x6D | 6 (0x0040) | `0x0851E528` (8:1) | 2× (var B 6) | `BaloreCreate` `0x080B5C64` (room load), `0x080B5DA0` | `BaloreCutscene 0x080B6880` |
| Graham | 0x6F | 0 (0x0001) | `0x0851FD70` (9:4) | 2× (var B 0) | `GrahamCreate` `0x080D24E2` | dialogue event; `FUN_080D2BDC` |
| Chaos | 0x70 | 7 (0x0080) | `0x08522ABC` (11:20), `0x08522BDC` (11:22) | none | **none** | Chaos code ×4 |

The BossFlags bit index equals the inside boss door's var B in every room that has one. That is the bit the door waits for, and it matches DSVEdit's `BOSS_ID_TO_BOSS_INDEX` (VERIFIED). The Chaos bit (7) is DSVEdit's.

Four ids also exist as **common enemies** with var A = 0:

* Creaking Skull in 3:11 (`0x08514680`);
* Manticore in 5:9 (`0x085178C0`);
* Great Armor in 6:18 (`0x08518ED0`);
* Big Golem in 7:44 (`0x0851C3F4`).

Fuse's enemy rando can place more of them anywhere (next section).

---

## 4. Detecting "in boss fight X" robustly

### 4.1 What Fuse does to boss rooms

* **Boss shuffle** (`boss=Dead-endShuffle`, `docs/re/fuse-logic.md` 7.3, VERIFIED code) swaps the outer and inner **door records** of the six dead-end boss rooms. It also rewrites the **outside** boss doors' var B so they wait for the new boss's flag. The boss room headers, their entity lists and the inside doors are untouched. The boss stays in its room struct; the room is reached through other doors. Room pointer (`0x02000088`), entity list and boss identity all travel together. The *map position* the player sees changes.
* **Area / door rando** reconnects rooms the same way, through door records only.
* **Enemy rando** (`fuse-logic.md` 8.1; `research/pretty/fuse.js` L1223-1305) never replaces ids `{33, 40, 54, 60, 69, 106-112, 3, 81}` (set `kD`), so boss entities stay. But its candidate list **does** include 0x21/0x36/0x3C/0x45 as ordinary picks, with var A/var B reset to 0/0. VERIFIED on a real seed: Fuse preset AreaExpert, seed 4242 (`enemy=RandomNoLimit`), placed **32** var-A-0 Creaking Skulls, Manticores, Great Armors and Big Golems in other rooms.
* **Double Chaos** (`chaos=Double`) copies both Chaos-room entity lists to `0x08651200`/`0x08651230`, each with two Chaos entities, and repoints the room headers' `+0x14` (VERIFIED on the same seed).

### 4.2 Options

| Key | Robust to shuffle/area rando | Problems |
|---|---|---|
| Room pointer `0x02000088` against a table of 12 rooms | yes (headers do not move) | needs a table built per ROM at patch time; blind to DiamondSoul mods that move or duplicate bosses; table lookup every frame |
| Map position `0x0200008C` | no (positions are per room, but a shuffled boss room keeps its *vanilla* map cell; multi-cell rooms) | not unique |
| Live boss entity in slots 0x1B-0x48 (by update pointer) | yes | bosses change update functions between phases and parts; Fuse and DiamondSoul may wrap them; per-frame scan of 46 slots |
| The game's fight bit alone (`GlobalFlags & 2`) | yes | does not say *which* boss; Chaos never sets it; Balore sets it on room load (before its intro) |
| **Scan of the current room's entity list (`0x020003DC`) for a boss id with var A ≠ 0, cached until the list pointer changes, plus the fight bit, BossFlags and the event/lock gates** | yes | needs a 22-byte id table (static game data); first match wins |

**Chosen: the last row.**

* Identity comes from data that moves with the room. That includes Double Chaos's relocated lists and any future DiamondSoul list repointing (swarms, double bosses).
* "Fight armed / boss alive" comes from the game's own flag.
* "Defeated" comes from BossFlags, which `Create_BossOrb` sets in the same function that clears the fight bit.
* The var A ≠ 0 rule is what separates the boss from Fuse's common copies. Great Armor's own code uses the same test before arming the fight.

Evidence (VERIFIED, simulator test A1/A2 on assembled code): the scan returns exactly the 12 boss rooms, and nothing else among all 343 rooms, on:

* the clean ROM;
* Fuse CopperSoul2026 seed 777 + QoL CopperSoul (boss shuffle, area rando, `enemy=RandomPM20`, Spiral Chaos);
* Fuse AreaExpert seed 4242 (boss shuffle, area rando, `enemy=RandomNoLimit`, Double Chaos).

### 4.3 The gate (`rm_frame`, per call)

```
if config.enabled == 0                       -> return
if GameState != 4 or MenuState != 1          -> return            (menus, transitions, game over, title)
gap = FrameCounter - lastFrame; lastFrame = FrameCounter
if gap >= 120: force rescan (warm-up restarts);  if gap != 1: stop any bounce, forget landing history
if [0x020003DC] != cachedList: cachedList = it; boss = scan(list); mode = config.mode[boss] (resolve "pick one")
if mode == 0                                 -> return
eligible =  !(BossFlags >> boss & 1)                         (not defeated)
         && !(GlobalFlags & 0x201)                            (no event running / locking input)
         && (boss == Chaos || GlobalFlags & 2)                (fight armed)
         && PlayerHP > 0
         && (JuliusMode == 0 || flag RMF_JULIUS)
         && (!RMF_LOCKSTAMP || FrameCounter - lastOverrideFrame >= 2)   (input not forced this or last frame)
if !eligible: warm = 0, stop bounce          -> return
if warm < 90: warm++                         -> return
windy() if mode & 1;  bouncy() if mode & 2
```

Why each part:

* **Menu state 1** is required because the HUD hook also runs in room transitions (state 3 calls UpdateEntities) and in menu code.
* **Warm-up.** Balore arms the fight at room load. Doors walk the player in through `SetInputOverride`. The warm-up gives 1.5 s after the last forced frame or event.
* **Input-lock stamp.** The HUD hook runs *before* room entities, and door or boss code sets the override *during* the entity loop. The level bits in `0x0200001B` are therefore never visible at hook time: `Input` clears them at the start of the next frame. The stub at `0x080009A0` records the frame of every call, which makes the test order-independent.
* **A long gap** means a pause, a death and reload, or a soft reset. QoL softcore can reload into the same list, so the gap test catches stale state.
* **Defeat.** `Create_BossOrb` sets the boss bit at the end of the death animation (INFERRED timing), so the effect stops then. The boss's death explosion itself still has wind or bounce (open question 2).

---

## 5. Per-frame hook choice and conflicts

| Candidate | Fuse / QoL | Verdict |
|---|---|---|
| **HP-display update literal `0x08043104`** (Xanthus) | no write in `0x08043000-0x080431FF` by any Fuse option (136 configs) or QoL variant (30 incl. EVERYTHING); `taken-hooks.json` candidate `perFrameHook` = free | **chosen**. A 4-byte pointer, no code edited, runs once per entity pass after the player's update. It must be **shared**: one DiamondSoul dispatcher (pattern in `asm/hello_hook.asm`) with a table of hooks, of which `rm_frame` is one |
| Game-loop BL `0x0800021C` | QoL save-heal (`0x0800021C`) and Fuse telestart (`0x08000220-0x08000227`) | TAKEN |
| BL `0x0800C16A` (state-1 UpdateEntities call) | free | runs only in normal play and after all entities, but a BL cannot reach `0x087Bxxxx` (±4 MB); it needs a trampoline in the first 4 MB, where there is no safe free space |
| State-1 jump-table entry `0x0800BEFC` | free | jumps into the middle of a function with live r4/r7/r10; runs before entities; fragile |
| **`SetInputOverride` entry `0x080009A0`** (8-byte stub `ldr r3,[pc]; bx r3; .word hook`) | no write by Fuse or QoL within ±0x60 bytes (the nearest is QoL Doppelganger `0x080008E0`, 0xC0 below) | used only for the lock stamp; replays the 4 overwritten instructions, continues at `0x080009A8`. **New site: add to `taken-hooks.json` candidates** (this doc does not edit that file) |

The QoL in-game tracker / save-heal writes the HUD entity's palette byte `0x02001096` (+0x5A) every frame (`taken-hooks.json` `qol.ramState`). This does not conflict: the dispatcher calls the vanilla update first and leaves the entity's fields alone.

**Third-party conflict:** Xanthus's XanHook IPS patches (Metashop, Reprise-style modes) also take `0x08043104`. If a user adds one as a Fuse "after" IPS, our dispatcher is replaced silently. The engine should refuse or warn when `0x08043104` is not `0x0804306D` before DiamondSoul writes it.

---

## 6. RAM and ROM

* **RAM:** 64 bytes at `DS_RAM_BASE + 0x100` = `0x0203F100-0x0203F13F`. `DS_RAM_BASE 0x0203F000` follows the knowledge-base dispatcher build. It does not overlap Xanthus's `0x0203E000-0x0203E0BF`, QoL's `0x020000B0/B4`, `0x0200032D/E` and `0x02001096`, or anything Fuse uses (`qol-engine.md`, `fuse-patches.md`; Fuse code has no `0x0203xxxx` literals). The block is self-initialising: a magic word `'RMOD'` at +0x20 is checked every frame, and the block is zeroed once.

  | Off | Size | Field | Off | Size | Field |
  |---|---|---|---|---|---|
  | +0x00 | u8 | boss bit index (0xFF none) | +0x08 | u32 | cached entity list |
  | +0x01 | u8 | mode for this visit | +0x0C | u32 | wind timer |
  | +0x02 | u8 | warm-up | +0x10 | s32 | last Y speed |
  | +0x03 | u8 | active this frame | +0x14 | u32 | last SetInputOverride frame |
  | +0x04 | u8 | last airborne nibble | +0x18 | u32 | private LCG |
  | +0x05 | u8 | bounce timer | +0x1C | u32 | last call frame |
  | +0x06 | u8 | bounce length (0 = none) | +0x20 | u32 | magic |

* **ROM:** about 1.2 KB of module (`rm_frame` → `rm_config_end` = 0x48C bytes; the test build's dispatcher adds 0x2C).
  * Fuse's allocations end at `0x087ABFFF`. QoL's data pool starts at `0x087AC000` and reaches `0x087AD9EB` with every option.
  * `0x087AE000-0x087FFFFF` is zero in the clean ROM and in both Fuse+QoL outputs checked.
  * Xanthus uses `0x087D0000-0x087D3FFF` and Reprise `0x087E0000-0x087EFFFF`.
  * Suggested DiamondSoul pool: `0x087B0000-0x087CFFFF`. Placement is the engine allocator's job; the module is position-independent apart from its own literals.
* **Entity slots:** bouncy uses none. Windy's dust uses at most about 2 live particle slots (1 per 16 frames) from 0x49-0xCF and skips quietly when the pool is full. No new graphics or palettes are loaded: the dust is animation 4 of the always-resident common sprite. Fuse's `GraphicsAllocFixes` is not involved.

---

## 7. Our implementation (prototype)

### 7.1 Build

```
cd tools/re/diamond/proto
armips room_modifiers_testrom.asm -strequ RM_IN <seed.gba> -strequ RM_OUT <seed_rm.gba> \
       -equ DS_ROM_BASE 0x087B0000 -equ DS_RAM_BASE 0x0203F000 \
       -equ RM_TEST_MODE 1 -equ RM_TEST_CHAOS 0 -equ RM_LOCK_HOOK 1 [-sym2 <seed_rm.sym2>]
```

* `RM_TEST_MODE`: 1 windy, 2 bouncy, 3 both, `0x83` (131) pick one per room entry.
* Keep `RM_OUT` outside the repository and **short**: armips v0.11.0 cannot create files under paths near the Windows 260-character limit. The scratchpad needed its 8.3 short form.
* Writes: `0x08043104` (4 bytes), `0x080009A0` (8 bytes, when `RM_LOCK_HOOK 1`), and `DS_ROM_BASE`+0x4B8 bytes. A byte diff against the input shows exactly these three ranges (VERIFIED).

### 7.2 Option block `rm_config` (64 bytes; the engine rewrites it per seed)

| Off | Field | Default |
|---|---|---|
| +0x00 | enabled | engine |
| +0x01 | warm-up frames | 90 |
| +0x02 | flags: 0x01 dust, 0x02 Julius mode, 0x04 hold-jump bounce, 0x08 lock stamp (needs the stub), 0x10 double jump ends a bounce | 0x1D in test builds |
| +0x03 | gap that restarts the warm-up | 120 |
| +0x04..07 | bounce frames per px/frame (4), minus (6), minimum landing px/frame (2), ability-flag cancel mask (0x02) | Xanthus |
| +0x08..17 | **mode per BossFlags bit**: bit 0 windy, bit 1 bouncy, 0x80 = pick one of the set bits per room entry (private LCG mixed with the frame counter; the game's RNG `0x02000008` is never used, so drops and AI rolls are unchanged) | engine |
| +0x18..1F | wind cycle ends 300 / 420 / 720 / 840 | Xanthus |
| +0x20 | wind timer on room entry: 720, so it starts in the second calm and the first gust comes 2 s after warm-up | ours |
| +0x24..34 | wind ground 0x3000, air 0x4A00, crouch/slide 0x1000, hit-stun 0x2000, cap 0x20000 | Xanthus |
| +0x38, +0x3C | hold-jump minimum 0x30000, rise speed -0x40000 | Xanthus |

### 7.3 Behaviour

* **Windy** is identical to section 2.2, with the null check.
* **Bouncy** is section 2.3 without the helper entity. The landing check, tracking and bounce step all run inside the hook, in Xanthus's order:
  1. landing;
  2. store `g` and the speed;
  3. bounce step, which also runs on the landing frame, as his helper did.

  Added: `asr`; clamp to 255 frames; the optional double-jump cancel. A bounce stops at once when any gate closes, for example when the boss dies mid-bounce.
* **Warm-up** restarts on every hard gate (fight bit, BossFlags, event, lock stamp, HP, room change, long gap).

### 7.4 Verification done

* armips v0.11.0 assembles the test and template builds with `.erroronwarning on`. A disassembly of the output with `tools/re/thumb-disasm.js` matches the source.
* `node tools/re/diamond/proto/rm-sim.mjs --rom <test.gba> --sym <test.sym2> --mode <m>` runs the **assembled bytes** in a Thumb interpreter (all formats except SWI; writes to ROM or unmapped memory abort). `Particle_Create` and `HPDisplayUpdate` are stubbed; the vanilla `SetInputOverride` body is executed. Results (all pass): mode 1: 36; mode 2: 35; mode 131: 46; without the lock stub: 32, with C10-C12 and F1-F2 skipped; on the CopperSoul2026+QoL seed and the AreaExpert seed: 36/35. The checks cover:
  * **A** scan equals a JS reference on all 343 rooms, and exactly 12 boss rooms are found;
  * **B** warm-up starts on the 91st eligible frame; the full 299/120/300/120 cycle; strengths for ground, air, crouch and stun; the cap; the rush-soul pause; dust position, velocity, animation and palette; full particle pool;
  * **C** each gate (fight bit, event 0x200 and 0x001, BossFlags, HP 0, Julius, pause and game-over states, lock stamp this or last frame, a 300-frame gap, a common Great Armor room, Chaos with and without its flag, game RNG untouched);
  * **D** bounce length 14 frames from 5 px/frame, forced rise for 12 more frames then release, no bounce from 1 px/frame, hold-jump minimum (6 frames), and the ceiling, hard-landing, damage, double-jump and boss-death cases;
  * **E** pick-one yields only windy or bouncy, both seen;
  * **F** the stub stamps and the vanilla body still applies or refuses;
  * **G** the dispatcher calls the vanilla HUD update first and preserves r4-r7;
  * **H** cost: 130/111 instructions per frame active, 38 idle.
* **Not verified:** real-game feel, the timing of each boss's fight bit against its intro, the death-animation window, and emulator or hardware behaviour. These are section 10.

---

## 8. Interactions

### 8.1 Fuse

| Setting | Interaction |
|---|---|
| `boss=Dead-endShuffle` | none: identity from the room's own list (4.1), BossFlags bit from the boss (`Create_BossOrb`'s argument), not from the room's position. Tested |
| `area=AreaRandom` / `DoorRandom` | none (door records only). Tested with AreaRandom |
| `enemy=*` | common var-A-0 copies of four boss ids are ignored. Tested with RandomNoLimit |
| `enemystat=*` | none (boss HP/DEF only). Chaos's defence patch `0x080A4C18` is unrelated |
| `chaos=Double` | list relocation followed through `0x020003DC`. Tested. Chaos is off by default (no fight bit) |
| `chaos=Spiral`, `eyes=*` | none in code; gameplay: Chaos + wind/bounce + spiral may be unfair (default off) |
| `levelexp=BossLevels4/6` (`0x08044550`, `0x080D7080`) | none; both run in the defeat path, after which our gate is closed |
| `telestart` (`0x08000220`), `noww`, `obfPickups`, `palette`, `music`, `bigtoss` | none (different sites; a teleport is a room change and resets) |
| `GraphicsAllocFixes` (always) | none (no new graphics; `Particle_Create`'s own calls untouched) |
| Relink (Obj/Tar) patches | not supported (addresses move; same policy as the QoL) |

### 8.2 CopperSoul QoL

| Option | Interaction |
|---|---|
| Gear reset on boss kill (`0x080D7078`, in `Create_BossOrb`'s epilogue) | none; the effect stops in the same call because BossFlags is set first |
| All bosses (Graham door, `0x0800F30E`/`0x0800F3B2`) | none |
| Softcore (auto-save incl. boss entry; deaths allowed) | a death reload is a long gap, so a full reset follows. If the reload lands in the boss room, the boss re-arms the fight and the warm-up restarts |
| Save-heal once / tracker (HUD palette byte every frame) | none (different field) |
| Play as Shanoa | same player entity and physics. INFERRED compatible; test once |
| Doppelganger (`0x080008E0` in `Input`) | none (the stub is in `SetInputOverride`) |

### 8.3 Other DiamondSoul mods

* **Swarms** (winged skeleton, ghost, medusa heads): extra spawners do not affect the scan, and no slot is taken by bouncy. Dust may skip when projectiles fill 0x49-0xCF. Medusa petrification (state 0x0F) ends a bounce.
* **Double Balore / Double Headhunter / second Julius**: a second boss entity is found by the same scan; the first match decides the BossFlags bit, which is the same bit.
* **Different weapon at every boss kill** (`Create_BossOrb`): runs after our gate closes.
* **Desperation snake, Spiral DVD Chaos, hard-mode Death**: unrelated sites.
* **Shared frame dispatcher:** this module expects to be one entry in it, not the owner of `0x08043104`.

---

## 9. Risks

| Risk | Mitigation / status |
|---|---|
| Wind or bounce during a boss intro that forces input without an event | lock stamp (`RMF_LOCKSTAMP`, default on) + warm-up; Balore's intro is the main case. Without the stub only the 90-frame warm-up protects it |
| Effect during the death animation (before the orb) | expected and harmless (no damage after the kill). Open question 2 if it should stop at the killing blow (needs a per-boss "dying" signal) |
| Graham: `FUN_080D2BDC` clears the fight bit at three places | read as the defeat sequence (it also tests BossFlags and the boss-rush byte): INFERRED. **If it also runs at the phase change, the effect stops in Graham's final form**; tester must check |
| Chaos never arms the fight bit | Chaos uses room + BossFlags only; default off |
| Julius mode: `Create_BossOrb` does not clear the bit | off unless `RMF_JULIUS` |
| Boss rush (`[0x020004CC] & 3`) | not considered. If boss rush runs in game state 4 with these rooms, the effect would apply there; harmless, untested |
| Player flag meanings are Xanthus's labels (rush soul 0x0309, crouch `+0x11&4`, ceiling `+0x13&0x20`, `0x020131B8&2`) | his patches ship in Reprise and Metashop; the Hippogryph bits were confirmed here; the `0x020131B8&2` mask is configurable (Reprise-specific meaning) |
| Bouncing onto ledges or out-of-arena spots, or wind into contact damage with no counterplay | gameplay: the human test decides; per-boss off switch |
| A third-party XanHook IPS steals `0x08043104` | engine pre-check (section 5) |
| EWRAM `0x0203F100` not actually free at run time | static evidence only; watch RAM in the emulator test (magic word stays, no corruption); move the block if needed (it is a build-time `equ`) |
| Softlock or crash | none found in simulation (no writes outside the player entity, a particle and our RAM; no game RNG use); emulator test pending |

---

## 10. Testing plan for a human tester (beatability)

**Builds.** Generate a normal seed in the app with the intended settings, for example the CopperSoul 2026 preset. Build three test ROMs from it (7.1): `RM_TEST_MODE 1` (all windy), `2` (all bouncy), and optionally `131` (random per entry). Keep `RM_LOCK_HOOK 1` and `RM_TEST_CHAOS 0`. Optionally run `rm-sim.mjs` on each output first.

**Getting to bosses.**

* Play the seed normally and make an emulator save state at each boss door.
* To refight a boss from a later save state, clear its BossFlags bit in the memory viewer (`0x0200037E`, bits in 3.1).
* A debug "start next to boss X" build option is a knowledge-base candidate (`taken-hooks.json`: `initPlayerNewGameSaveRoom 0x080145C2`, `initPlayerNewGamePositions 0x080145CC`). It is not implemented yet.
* Test with a loadout typical of that point in a CopperSoul run. Do not use a max-level save, or "beatable" means nothing.

**RAM watch** (mGBA / BizHawk), `0x0203F100`:

* +0 boss bit: 0xFF outside boss rooms;
* +1 mode: 1 windy, 2 bouncy;
* +2 warm-up: counts to 90;
* +3 active: 1 while blowing or bouncing;
* +0xC wind timer;
* +6 bounce length;
* +0x20 should always read `52 4D 4F 44` ("RMOD").

**Per boss, per mode, check:**

1. Nothing happens in the antechamber, in the door walk-in, or during the intro or dialogue. The effect starts about 1.5 s after control returns (watch +3). For Balore: during and after its intro cutscene.
2. Dust shows the wind direction. The cycle is 5 s left, 2 s calm, 5 s right, 2 s calm. The first gust comes about 2 s after the start.
3. Bouncy: every landing from a fall bounces. Holding jump keeps the bounces at about jump height. Releasing jump lets them die out. A double jump, dive kick or Hippogryph takes over, and a ceiling bump ends the rise.
4. Pausing, opening the map, the soul-get text or a level-up freezes the effect, and it resumes afterwards. A pause longer than 2 s restarts the 1.5 s grace.
5. The effect stops when the boss dies (or by the heal orb at the latest). It is not active in the next room. Re-entering the room after the kill does nothing.
6. Death and reload (also with QoL softcore) and a soft reset leave no stale wind or bounce.
7. No slowdown, glitched sprites or missing projectiles (particle pool).
8. Graham: the effect is still active in the final form.

**Beatability record** (one row per boss × mode, against the same boss with the modifier off): attempts until the kill, deaths, time, damage taken, and a note on **unavoidable** damage, meaning the wind or a bounce forces a hit with no counterplay. Suggested acceptance:

* beaten within 5 attempts at a typical loadout;
* no unavoidable hit pattern found in 3 fights;
* no crash or softlock.

Bosses that fail get "off" (or the other modifier) in the DiamondSoul preset.

**What to look at per boss** (INFERRED from room layout and attacks; to be confirmed):

* **Creaking Skull**: early gear. Wind against its club reach; bouncy against its ground sweeps.
* **Manticore**: tall room (four inside doors, two levels). Bounces near ledges; wind near drops.
* **Great Armor** and **Big Golem** (also future swarm targets): check together with swarms later.
* **Headhunter** and **Legion**: forced-entry doors. Confirm the walk-in is skipped.
* **Julius**: very fast; windy may be too much.
* **Death**: the Graham event, then two forms.
* **Balore**: arms at room load; intro.
* **Graham**: three forms.
* **Chaos**: only on purpose (no fight bit; Spiral/Double Chaos).

---

## 11. Engine integration plan (`src/engines/diamond`; not done here)

* **Options:**
  * `roomModifiers.enabled`;
  * per boss `off | windy | bouncy | both | random`. Random is resolved **at patch time** from the DiamondSoul RNG stream, so it is fixed per seed, race-fair and listed in the log, for example "Great Armor: windy";
  * `randomPerAttempt` (writes `0x83`);
  * `lockHook` (default on);
  * `dust` (default on);
  * `warmup` (default 90);
  * `julius` (default off).
* **Presets:**
  * "Test: all windy" and "Test: all bouncy";
  * a DiamondSoul draft from the user's list: Great Armor / Big Golem / Balore = random, others off until tested.
* **Writer:**
  1. assemble `room_modifiers_template.asm` once into a template (as `hello_hook.asm` → template);
  2. check that `0x08043104 == 0x0804306D`, that `0x080009A0..A7` hold the vanilla prologue (compare disassembly, not stored bytes), and that the target pool is zero;
  3. place the code;
  4. add `rm_frame|1` to the shared dispatcher's table;
  5. fill `rm_config`;
  6. write the 8-byte stub only with `lockHook`.
* **Order:** after Fuse and QoL, like the rest of DiamondSoul.
* **Credits:** UI help text for the option ("Windy / bouncy boss rooms, after Xanthus's room modifiers in Aria of Sorrow Reprise"), README credits, and the in-ROM string. `vendor/PERMISSIONS.json`: add "Xanthus, aos_patches (windy/bouncy logic and constants), no licence: permission needed for a public build" (note for whoever owns that file).

---

## 12. Open questions

1. Default assignment per boss (windy / bouncy / random / off). Is "random" fixed per seed (proposed) or re-rolled on each attempt?
2. Should the effect end at the killing blow instead of when the heal orb spawns? That needs a per-boss "dying" signal.
3. Should Chaos be included at all (no fight bit; combined with Spiral or Double Chaos)?
4. Is a 1.5 s warm-up and a 2 s initial calm right? The engine can change both per option.
5. Should the wind also push enemies or projectiles? Reprise does not.
6. Should "both" (windy + bouncy at once) be offered outside testing?
7. Add low gravity (2.4) as a third modifier?
8. Julius mode support?
9. Where else should Xanthus be credited, and is in-ROM text wanted?

---

## 13. Reproduce the evidence

```
node tools/re/diamond/rom-query.mjs dis 0x080430B0 0x60          # CreatePlayerHPDisplay + literal 0x08043104
node tools/re/diamond/rom-query.mjs dis 0x08000B64 0xA0          # UpdateEntities (freeze bit, slot order)
node tools/re/diamond/rom-query.mjs dis 0x0800BEC0 0x40          # in-game state switch (table 0x0800BEF8)
node tools/re/diamond/rom-query.mjs dis 0x080009A0 0x44          # SetInputOverride
node tools/re/diamond/rom-query.mjs bl  0x080009A0               # its 76 callers
node tools/re/diamond/rom-query.mjs lit 0x42C                    # every GlobalFlags use (look for orr #2 / and ~2)
node tools/re/diamond/rom-query.mjs dis 0x080D6EF8 0x90          # Create_BossOrb
node tools/re/diamond/rom-query.mjs dis 0x0800F678 0x20          # LoadRoomEntities -> 0x020003DC
node tools/re/diamond/rom-query.mjs dis 0x08045CEC 0x60          # Particle_Create
node tools/re/fuse-headless.js <rom> "" <F.gba> --seed 777 --preset CopperSoul2026 --engine direct
node tools/re/qol-headless.js <F.gba> <opts.json containing {"preset":"CopperSoul"}> <FQ.gba>
armips room_modifiers_testrom.asm ... ; node tools/re/diamond/proto/rm-sim.mjs --rom ... --sym ... --mode 1
```
