# DiamondSoul: JB-X (`jbx`): room load, rooms and areas, saved kill bits, kill path, gates

The site owner's request of 2026-11-07: fusecv's JB-X patch for Fuse (`aos_jb-x.ips`, "Julius Belmont - X", named after
the SA-X of Metroid Fusion: Julius hunts the player from room to room) as a DiamondSoul mod of our own. These are the
research notes behind the module `src-asm/diamond/jbx/jbx.asm` and its engine side `src/engines/diamond/mods/jbx.ts`.
User guide and test steps: docs/DIAMONDSOUL.md "JB-X (`jbx`)"; design: docs/DIAMONDSOUL-DESIGN.md 3.16.

**Status.** Research of 2026-11-07: disassembly of the clean USA ROM, byte scans, and headless mGBA 0.10.5 runs of probe
scripts and scratch prototypes (in the research session's scratchpad, not in the project). The module itself has unit
tests (`tests/diamond-jbx.test.ts`, with a small Thumb model of the written code); its emulator smoke test
(`tools/emu/scripts/jbx-smoke.mjs`, docs/EMULATOR-TESTS.md 9e) passed 113 / 113 on 2026-11-07 and 130 / 130 on
2026-11-10 (with his own stats, section 4); it is not human-tested.

**Legend.** **VERIFIED** = checked against the clean ROM (CRC32 `35536183`) by disassembly or a byte scan, or seen in
the emulator. **INFERRED** = read from code or notes, not executed. Addresses are GBA bus addresses. "fc" = the game's
frame counter at `0x02000000`.

**fusecv's patch is third-party data.** Neither it nor any of its bytes is in the project, and this document gives
addresses and behaviour only, no listing. `src/core/diamond/compat.ts` keeps a fingerprint (its size, SHA-256 and the
two ranges it writes) to recognise it.

## 1. The site: the end of `LoadRoomEntities`

| Fact | Address | Status |
|---|---|---|
| `LoadRoom` `0x0800F9EC` stores the new room's header pointer in `CurrentRoomPtr` `0x02000088` (`str r0,[r10,#0x28]`, r10 = `0x02000060`) right before its only, unconditional call of `LoadRoomEntities` | `0x0800FB90`, `0x0800FB94` | VERIFIED |
| `LoadRoomEntities` `0x0800F678` (r0 = room + 0x14, the entity list) saves r4-r10 and lr, sets the list pointer `0x020003DC`, runs one of the two room-shape loaders (`0x0800F4F8` square / wide, `0x0800F5BC` tall) and reaches the site from both (`0x0800F6FC` jumps there, the tall path falls through). Only a null entity list skips it (`0x0800F694`); no room of the clean ROM has one | `0x0800F678`-`0x0800F746` | VERIFIED |
| The site, 8 bytes, four vanilla instructions: `ldr r0,[pc,#0x28]` (literal `0x0800F748` = `0x084F0B14`, `RamBasePtr`), `ldr r2,[r0]`, `adds r0,r2,#0` (`movs r0,r2`), `adds r0,#0x8E` | `0x0800F71C`-`0x0800F723` | VERIFIED (CRC32 of the 8 bytes `0xA170EDDA`) |
| After the site only r0 (= `0x0200008E`) and r2 (= `0x02000000`) are live; r1, r3, r12 and lr are free, the flags are recomputed, and the epilogue pops r4-r10 and pc from the stack, so a handler must keep only sp and the stack | `0x0800F724`-`0x0800F746` | VERIFIED |
| The literal word of an `ldr r0,[pc,#0]; bx r0; .word` stub lands at `0x0800F720`, 4-aligned: the 8 bytes take such a stub (as the core's input stamp and Kaizo Graham's stubs) with no trampoline | `0x0800F720` | VERIFIED |
| Nobody else writes there: Fuse writes only its pickup-reserve stub `0x0800F6E0`-`0x0800F6E7` in this function (enemy randomizer on; `docs/re/fuse-rom-usage.json`, every traced configuration); the QoL only `0x0800F30E` and `0x0800F3B2` in `0x0800Fxxx` (`docs/re/qol-writes.json`); no DiamondSoul site was there before | - | VERIFIED (`ds-alloc-check.mjs --rom`: free under every Fuse and QoL option) |

So the module's site `jbxRoomLoad` is that stub into `jbx_load`, which replays the four instructions and goes on at
`0x0800F724`. It runs once per `LoadRoom`, after the room's own entities (events, enemies, objects) were created and
before any of them updates.

**Who loads a room** (VERIFIED by BL scans; "emu" = seen in the emulator):

| `LoadRoom` call | Reached from | When |
|---|---|---|
| `0x0800ECF2` (`FUN_0800ECA0`) | `Change_Room` `0x08011BEA` (menu state 8) | teleports, warp statues, Fuse's start teleport, the gym (emu) |
| same | `FUN_0800EBE0` (`0x0800EC24` / `0x0800EC58`) from `FUN_0800C5D8` | game entry: a new game, a loaded save (emu) |
| same | `0x08055A6A` | an object / event teleport (INFERRED) |
| `0x080104D8` (`FUN_08010350`) | `FUN_080104EC` (menu state 3) and event code | doors and screen-edge transitions (emu) |
| same | `FUN_080106DC` (menu state 5) | INFERRED, never seen in a run |
| `0x08036CDC`, `0x08036D5C`, `0x08037FC2` | scripted sequences (tables `0x084F1544`, `0x084F1568`) | INFERRED: endings and cutscenes |

**Timing** (VERIFIED, emulator): on teleports and game entry `Change_Room` runs `UpdateEntities` in the load frame
(`0x08011C04`), so a spawner's first update is in that frame; through a door it comes one frame later. Re-entering a
room makes a new spawner. Nothing loads a room at the title, in the attract demo or at the file select
(`0x02000088` reads `0x0850F01C` there). After a death the entities are cleared and nothing spawns until the next game
entry.

**Leaving a room** (VERIFIED): `ClearRoomEntities` `0x0800FBD8` (from `FUN_080104EC` at `0x08010516`, `FUN_080106DC` at
`0x08010744` and `Change_Room` `0x08011B76` through `FUN_080109B8`) walks slots 2..0xCF (`0x0800FC5C`) and deletes every
slot from 0x1B on (below it, those without +0x59 bit 2). A spawner or Julius in the room slots 0x1B-0x48 therefore lives
for one visit only, which is what makes the one-area mode's "he cannot leave the area" exact. The room cleanup
`FUN_0806C354` stops looping sounds, resets palette effects, sets the current boss `0x02013220` to 0 (`0x0806C39A`)
and the hold pointer `0x0201316C` to 0 (`0x0806C39E`), and masks GlobalFlags with `0xFFBBF7FF`, which keeps the fight
bit 2 and the Grand Cross bit 0x1000.

## 2. Rooms and areas

**The room list** (VERIFIED): the word at `0x08001990` points to the 12 sector list pointers (`0x0850EF08`;
`GetRoomPointer` `0x08001980`). The 12 sector lists are plain arrays of room-header pointers with no terminator, laid
one after the other: one array of 343 pointers, `0x0850E9AC`-`0x0850EF07`, the same in the clean ROM and in Fuse
outputs. Rooms per sector: 45, 17, 22, 29, 22, 15, 35, 56, 23, 26, 12, 41, so the flat index of room s:r is
`prefix[s] + r` with `prefix` = 0, 45, 62, 84, 113, 135, 150, 185, 241, 264, 290, 302 (343 in all). No two rooms share a
header, and no room has an alternate state (header +2 is 0xFFFF everywhere), so `0x02000088` always equals the list
entry. The engine reads the list from the final ROM and refuses (`MOD_PRECHECK`) if the lists are not that one array of
343 distinct pointers. A room outside the lists (DSVEdit's 13 hard-coded rooms, such as the bad-ending room
`0x085236A4`) gets no spawner.

Room keys that do not work: the entity-list pointer `0x020003DC` (all 20 save rooms share `0x08510F84`, all 8 warp rooms
`0x08510A44`); the map position `0x0200008C` (right sector, but 9:1 reads 9:0 and the Cemetery cannot be told apart);
the player's map cell `0x0200009E` / `0x0200009F` (written after `LoadRoom`, so stale at the site). The core's boss
context has no room-load event either: `BC_LIST` caches `0x020003DC`, so a room change between two rooms that share a
list is invisible to it. Hence the site, and the room pointer as the key (the same as `chaosDvd` / `chaosDesperation`
compare one room pointer).

**Areas** (VERIFIED, disassembly): the area-name popup `FUN_0800FCB8` returns -1 (no popup) for a transition room, a
save room (map tile bit 15), a warp room (bit 14) and the 13 (sector, room) pairs of the table `0x080E0FA4`; otherwise
the sector, except (7,13) -> 12 and the Arena corridors (8,9) / (8,10) / (8,11) -> 13-15, which are never shown. The
drawer `FUN_0800FE98` has 13 names (index 0-12 per language, tables `0x084F0FB8` / `0x084F0FEC` / `0x084F1020`). So the
game names 13 areas: the sectors 0-11 (Castle Corridor, Chapel, Study, Dance Hall, Inner Quarters, Floating Garden,
Clock Tower, Underground Reservoir, The Arena, Top Floor, Forbidden Area, Chaotic Realm) and the **Underground
Cemetery** (name 12). The Cemetery's 13 rooms are filed in sector 7: 7:13, 16, 22, 34, 35, 36, 37, 41, 51-55 (a search
of the door graph from 7:13; its only entrance is the door pair 7:10 - 7:13). The module keeps that list as a constant
of ours, because Fuse's door randomizer can rewire that pair, so a search of the final ROM's doors would be wrong.
Fuse's logic and the QoL tracker treat the Cemetery as an area of its own too (Fuse `Area` 12; the QoL's save-room slot
12 is 7:41). With the door randomizer an area's rooms are scattered over the castle, but membership stays the same.

**Transition rooms** (they join two areas; VERIFIED): the word at `0x080017DC` points to a null-terminated list
(`0x0850E968`): 0:4, 0:7, 0:27, 0:28, 0:29, 0:30, 0:32, 0:34, 1:13, 2:13, 3:23, 4:15, 6:34, 7:38, 9:24, 10:7.

**Tags from the entity lists** (special objects, entity type 2; VERIFIED on the clean ROM, pinned by the module's
real-ROM test): save `0x1C` (20 rooms), warp `0x1F` (0:1, 1:12, 3:17, 4:21, 6:16, 7:40, 8:22, 9:25; the warp list
`0x08525FBC` agrees), event `0x20` (0:0, 0:26, 2:4, 2:5, 3:14, 5:6, 6:11, 6:30, 7:7, 8:1, 11:11, 11:23, 11:40; 11:40 is
the white ending room `0x0852362C`). Boss rooms by the core's rule (`ds_scan_room`: an enemy of its boss table with var
A != 0): 0:10, 1:6, 2:15, 3:19, 4:11, 5:6, 6:7, 7:37, 8:1, 9:4, 11:20, 11:22. Fuse writes none of the room lists, the
transition list, the map tiles or the popup table; in the entity lists it only retypes one destructible (3:28) and one
flame (7:25) into pickups, and its boss shuffle changes only the var B of outside boss doors (VERIFIED over the 137
traced configurations).

**Per area** (the module's rules: every room = no boss or warp room; the rolled modes' pool = no boss, event, warp or
transition room; save rooms stay in both):

| # | Area | Rooms | Boss | Warp | Event | Transition | Rolled pool |
|---|---|---|---|---|---|---|---|
| 0 | Castle Corridor | 45 | 0:10 | 0:1 | 0:0, 0:26 | 8 | 33 |
| 1 | Chapel | 17 | 1:6 | 1:12 | - | 1:13 | 14 |
| 2 | Study | 22 | 2:15 | - | 2:4, 2:5 | 2:13 | 18 |
| 3 | Dance Hall | 29 | 3:19 | 3:17 | 3:14 | 3:23 | 25 |
| 4 | Inner Quarters | 22 | 4:11 | 4:21 | - | 4:15 | 19 |
| 5 | Floating Garden | 15 | 5:6 | - | 5:6 | - | 14 |
| 6 | Clock Tower | 35 | 6:7 | 6:16 | 6:11, 6:30 | 6:34 | 30 |
| 7 | Underground Reservoir (sector 7 without the Cemetery) | 43 | - | 7:40 | 7:7 | 7:38 | 40 |
| 8 | The Arena | 23 | 8:1 | 8:22 | 8:1 | - | 21 |
| 9 | Top Floor | 26 | 9:4 | 9:25 | - | 9:24 | 23 |
| 10 | Forbidden Area | 12 | - | - | - | 10:7 | 11 |
| 11 | Chaotic Realm | 41 | 11:20, 11:22 | - | 11:11, 11:23, 11:40 | - | 36 |
| 12 | Underground Cemetery | 13 | 7:37 | - | - | - | 12 |

Every room: 323 of the 343 rooms. Rolled pool: 296. The Chaotic Realm is reached only through the moon portal in 5:14
at the very end of the game; its pool is in both rolled modes (the owner's decision), so a seed whose one area is the
Chaotic Realm has Julius only there. Elevator, moon-portal and popup-table rooms stay in the pool (the owner's decision;
each was entered with a Julius in the event research, section 5, without a problem; none was ridden or used).

## 3. The saved kill bits

A kill must hold for the rest of the seed, across a save and a load, and reset on a new game. DiamondSoul's own RAM
(`0x0203F000`-`0x0203F7FF`) is not saved, so the module keeps its 344 kill bits in vanilla RAM the game saves itself:
explored-map "visited" bits of map cells where no room exists.

**Save files** (VERIFIED): SRAM is 32 KB with no checksum (magic `CASTLEVANIA2-010` at `0x0E000000`). Slot k (0..5)
starts at `0x0E000010 + 0x47C * k` and holds three RAM blocks: the player block `0x0201325C`-`0x020133EB`, the file
header `0x02000094`-`0x020000B3` and the map bits and flags `0x020000B4`-`0x0200037F`. Each file uses a main slot and a
sleep / suspend slot. `LoadSave` `0x08012744` copies the whole slot into RAM; `SaveData!` `0x08013620` writes the three
blocks (save statue, Sleep, the QoL's softcore autosave and others); copying, the ending save and the soul trade load a
slot, change it and write it back, so they keep every bit. In the emulator RAM equalled the SRAM slot byte for byte
after a statue save, and came back byte for byte (but the game timer) after a reset and load.

**The map bits** (VERIFIED): for each of the 40 map rows an 8-byte pair per half of the map, the "visited" word (A)
and the "explored" word (B): x 0..31 at `0x020000B4 + 8 * row`, x 32..63 at `0x020001F4 + 8 * row`, A first. The map
percentage (`FUN_08011E24`, `FUN_08011E88`) counts only B bits (per mille = count * 1000 / 848). Only the map screen
`FUN_08010E18` reads A bits, and it checks the map tile table (`0x08116650`, `0xFFFF` = empty) first
(`0x08010E04`-`0x08010E3E`, `0x08010F66`-`0x08010F8C`). The game marks visited cells with whole-word `ldr / orr / str`
(`FUN_08011430`), which keeps every other bit.

**The 43 bytes** (layout.json `savedRam.jbxKills`; `JBX_KILL_OFFSETS` in `jbx.ts`): byte j (0..38) is byte 3 of the A
word of x 32..63 of row j, `0x020001F7 + 8 * j` (cells x 56..63); bytes 39..42 are `0x02000315`, `0x02000316`,
`0x0200031D`, `0x0200031E` (cells x 40..55 of rows 36 and 37). Kill bit k is bit `k & 7` of byte `k >> 3`, k the room's
flat index. The module writes them only with `ldrb / orr / strb`.

| Check | Result | Status |
|---|---|---|
| No room covers a claimed cell | every claimed cell is empty in the tile table, and no room's footprint (map position from header +0x22, size from its first layer) reaches it; the furthest any room reaches is x 49 and row 44 | VERIFIED (`ds-alloc-check.mjs --rom` re-checks the tile table for all 344 cells) |
| The map screen | pixel-identical screenshots with the 43 bytes at 0x00 and at 0xFF, in 0:14 and near the right edge in 1:11 | VERIFIED (emulator) |
| The percentage | unchanged (0.2 % / 0.3 %) after saving with the bytes set | VERIFIED (emulator) |
| The game's own writes | exploring cells at x 49 of rows 20 and 21 (the same words) kept our byte-3 bits | VERIFIED (emulator) |
| New game and New Game+ | the file select loads an empty slot (all zeros), then `FUN_08013404` (`0x0800755C`, `0x0800767C`; `0x08007604` for New Game+) zeroes all 80 A words (`0x080134AC`-`0x080134C6`) besides the flags at `0x0200033C`-`0x0200037F`. A save block filled with 0xA5 kept no 0xA5 byte after a new game | VERIFIED (emulator: new game; New Game+ read from code) |
| A death or reload | game state 4 -> 5 -> 0 -> 1 (title); a change made after the last save was gone after loading the file | VERIFIED (emulator) |
| Other writers | Fuse writes only `0x08010E3F` (Map assist, one branch) in the map, save and new-game code; the QoL tracker writes 17 save-room A bytes at a new game (none of ours); the QoL Doppelganger uses `0x0200032D`-`0x02000333` (row 39, left out for that); no DiamondSoul module touches the block; a scan of a Fuse + QoL + DiamondSoul ROM found no other reference into `0x020000B4`-`0x02000333` | VERIFIED (traces and static scans) |

Rejected: B bits of empty cells (they raise the map percentage), the warp bits 8..31 of `0x02000378` (the warp menu
tests the whole word and could loop), the pickup flags `0x02000360`-`0x02000377` (Fuse assigns 160..191), the event
flags `0x0200033C`-`0x0200035F` (too many writers), `0x020000B0`-`0x020000B3` (the boss-rush timer, used by the QoL),
and a separate SRAM block (it needs save, load and new-game hooks). Not exercised in the emulator: New Game+, Copy Data,
the QoL Doppelganger with kill bits set, Fuse's Map assist, a door-randomizer seed.

## 4. Julius: the create, hits and the kill

**The create, var A 0** (`JuliusBelmontCreate` `0x080CFAB0`, enemy table `0x080E9644 + 0x6E * 0x24`: create
`0x080CFAB1`, update `0x080CFED1`; VERIFIED): with `[0x0200008E] & 0x40` (INFERRED: the pause menu's enemy preview) he
goes to state 12; otherwise

1. `FUN_0800C5A8(1)`: `0x0200A074 |= 2`; `FUN_08034498(self)`: current boss `0x02013220` = Julius; GlobalFlags
   `0x0200042C |= 2` (the fight bit) (`0x080CFB2C`-`0x080CFB44`);
2. `FUN_0806E0D0` loads his body (`0x08119520`, 2 VRAM units, paged), his palette `0x0820C028` (the literal at
   `0x080CFB08`) and his sprite (`0x08252748`); on a failure (no palette slot or VRAM) `DeleteEntity` runs, but the
   three writes of step 1 stay (`0x080CFB50`-`0x080CFB5C`);
3. animation, z, flags; `InitializeEnemyFromDNA`: HP (+0x34), ATK, DEF from the enemy table (6000 HP in the clean ROM,
   9999 in the Fuse ROMs tested); state 3 (the fight), contact ATK;
4. `GroundEntity` `0x0806AF98` (vanilla: an unbounded scan; section 5);
5. callbacks: on-hurt `0x0806E1B9` (his attacks hitting the player), on-damaged `0x080D1A45` (the literal at
   `0x080CFC00`).

Var A 1 (his room record in 5:6) sets +0x14 bit 4 (the intro path), deletes him when BossFlags bit 2 is set, and runs
the intro; the defeat cutscene needs that bit.

The spawner uses only fields the create overwrites or never reads: +0x0A / +0x0B as its state and timer (cleared to 0
before the create), var A / B +0x30 / +0x32 = 0 (the create reads only var A, `ldrsh` at `0x080CFAC8`), the id +0x36 =
0x6E, +0x40 / +0x44 the spot. +0x59 bit 1 makes `Entity_Follow_Camera` `0x08000F60` subtract the scroll every frame, so
the spot stays put in the room (VERIFIED: a spot noted at (37, 116) came out at screen (0, 116) after a 37 px scroll).

**Soma's position** `0x0201320C` / `0x02013210` (VERIFIED): the player's +0x40 / +0x44 (16.16 screen coordinates),
copied at the start of every player update (Soma `0x0801B9F6`-`0x0801BA04`; the Julius-mode player
`0x08020442`-`0x08020454`). Slot 0 updates before the room slots, so the spawner copies the position of that frame.

**Readers of the three create side effects** (VERIFIED): the fight bit: Sleep / suspend refused (`0x0804BD72`), the
soul helper `FUN_080213F4`, the boss-rush timer object 0x11, Fuse's start teleport, and DiamondSoul's BCG_FIGHT /
BCG_ELIGIBLE gates (`core.asm`), juliusTwin's WAIT, swarms, the gym's RES_FIGHT; the current boss: soul targeting
(`0x08024530`, `0x0802D484`, ...), `FUN_080213F4`, the soul hit on the boss at `0x080341D0`, the boss-rush door;
`0x0200A074` bit 1: the in-game menu block (`0x0800C1D6`; INFERRED: menus allowed). Julius's own code
(`0x080CFAB0`-`0x080D2424`) reads none of them (its only `0x42C`, `0x13220` and `0xA074` literals are writes). The
module restores all three right after the create, also when it failed; the emulator gave identical 900-frame fight
traces with and without the restore.

**Hits** (VERIFIED): `CheckCollisions` `0x080421AC` calls the target's +0x80 through `CallFuncInR3` `0x080DA7AC` with
r0 = target, r1 = attacker, r2 = the hit record (+0 flags, +4 attack kind), at `0x0804229E` (Soma's body),
`0x0804236A` (weapon), `0x08042422` (soul projectiles) and `0x0804250E` (guardians, INFERRED); it ignores the result
and keeps r4-r10 live. `FUN_080341D0` (`0x08034256`) calls the current boss's +0x80 with a made-up soul hit; with the
current boss restored that is never our Julius (INFERRED). +0x7C is the other direction (his attacks on the player).
`DamageEnemy` `0x0806E218`, in order:

1. `GetPlayerDamageFormula` `0x08021530` (attack kind) -> the base;
2. `CalcDamageToEnemy` `0x0806B7D8` (element and weakness, the Curse bonus at `0x0806B93A` (the curseDamage site), the
   status swap, resistance, DEF, the hit sound, the hit spark, `SetEnemyMessage`) -> the damage;
3. +0x2D = 8 (the white flash); 4. HP -= damage; 5. `0x08042B8C` (the damage number);
6. return HP <= 0, at `0x0806E256`, which the CopperSoul QoL replaces with a call of its gear reset (for id 0x6E or
   0x6F at HP <= 0; the address moves with the QoL's features, e.g. `0x08113E24`, `0x08113F28`, `0x08113F5C`).

Julius's on-damaged callback `0x080D1A44` calls `DamageEnemy`; a kill plays sound 0x1E1 and song 0x25
(`0x080D1A52`, `0x080D1A5A`), goes to state 11 and calls `EnemyCheckDrops` `0x080683BC`; state 11's handler
`0x080D1580` then starts the defeat state 0xF0. A hit he survives continues at `0x080D1A7C`: nothing while +0x14 bit 3
is set or for a hit other than a weapon's (flags 2); weapon hits count up +0x20, and once it is past 2 the next one
staggers him (+0x15 = 0x20, state 11) with his hurt voice 0x1E2 or 0x1E3 (the game's RNG); the return pops r4 / r5 and
pc (`0x080D1AD6`).

The module's callback `jbx_on_damaged` does steps 1-5 itself (the game does the same in many enemies' callbacks:
`CalcDamageToEnemy` has 83 callers, `DamageEnemy` 33), so the Curse bonus, curseDamage and the QoL's Shanoa hook
inside `CalcDamageToEnemy` still apply and the QoL's gear reset is never reached. A hit he survives enters
`0x080D1A7C` with the frame the vanilla prologue builds (`push {r4,r5,lr}`, r4 = Julius, r5 = the hit), so the stagger
is the game's. The engine refuses a ROM in which that code (`0x080D1A7C`-`0x080D1ADB`; compared with the clean ROM,
else with its CRC32), the on-damaged literal, the enemy-table pointers or the palette literal are not the game's.

**The kill**: HP is held at 1 (his code never sees HP <= 0: no defeat state, no song 0x25), +0x14 bit 3 is set (his
Grand Cross counts as cast), the update becomes `jbx_pending`, and the kill bit of the room (recomputed from
`0x02000088`) is set at once. `jbx_pending` runs his own update until his state is safe: not 1, 8, 9, 12, 13 (intro,
Grand Cross, scripted moves; the same set juliusTwin's removal waits out) and below 16 (the defeat states). Then the
hit-block clear `FUN_08042828` (the hit block and its callbacks: no more hits or contact damage), +0x0D = 0x40, the
update becomes `jbx_dying` and his death cry 0x1E1 plays. `jbx_dying` calls the common enemy death effect `0x0806BE75(e,
15, 0x200000, 0x300000)` each frame (flame particles in slots 0x49..0xCF, a flicker, +0x0D counted down, +0x59 bit 3 at
0); `UpdateEntities` then deletes him (`DeleteEntity` `0x08000E14` frees the sprite record, clears the hit block and the
entity). His afterimages (update `0x08045749`) delete themselves once their parent's update is 0. His body's VRAM and
palette stay allocated until the room changes, as with juliusTwin's twin.

**Grand Cross** (state 8, `FUN_080D0E60`; VERIFIED): the cast makes a cross entity (`FUN_080D1ADC`, update
`0x080D2369`), sets the hold pointer `0x0201316C` (Soma's movement calls through it), starts looping sounds 0xFA / 0xFB
and palette effects; only his own landing code undoes them (`0x080D104C`-`0x080D1080`). The cross never reads Julius,
so removing him mid-cast would leave a live cross, a stale hold pointer and a looping sound: hence the wait. GlobalFlags
`0x1000` is set at the cast decision (`0x080D0136`-`0x080D0144`), even when the cross cannot load (all four palettes in
use: state 8 -> 2, the bit set). Its only readers are the updates of the special objects 0x2F / 0x30 / 0x31
(`0x08058D44`, `0x08059034`, `0x080591EC`), which exist only in Julius's room 5:6, and the room cleanup keeps it. The
module notes whether the bit was set before its create and, if not, clears it when the death effect ends or at the next
room load.

**Bestiary, EXP, drops** (VERIFIED): Julius's record has no drops, 0 EXP and no soul (also in two Fuse outputs).
`EnemyCheckDrops` would only set his bestiary bit, `0x020133AC` bit 14 (the byte `0x020133AD`, 0x40), which only the
bestiary menu reads (`0x0804D40C`, `0x0804D744`); it also runs Fuse's soul and drop hooks (`0x080684EC`-`0x080685D4`)
and the QoL's (`0x080685D0`). The module sets the bit itself and does not call it (with his own stats it leaves the bit
alone, below).

**His stats and who reads them** (2026-11-10, for his own stats; VERIFIED by disassembly, and in the emulator through
the smoke test). Enemy record 0x6E (`0x080E9644 + 0x6E * 0x24`): HP u16 +0x0C = 6000, ATK u8 +0x13 = 95, DEF u8 +0x14 =
80, weaknesses u16 +0x1A = 0, resistances u16 +0x1C = 0x0FE0 (bits 0x001..0x100 are the nine elements Slash, Flame,
Water, Thunder, Dark, Holy, Poison, Curse, Stone; the three bits above them are kept as they are). Fuse's enemy stat
randomizer rewrites this record and the name string, so every Julius of a seed shares its roll. The readers:

| Reader | What it reads | With his own stats |
|---|---|---|
| his create (`InitializeEnemyFromDNA`) | HP to +0x34, DEF to +0x3D; the create then moves the record's ATK to +0x1C | after the create the module writes its record's HP, ATK (+0x1C) and DEF (+0x3D) |
| his attacks | the on-hurt callbacks take the damage from +0x3C; his update copies +0x1C to +0x3C while he attacks; two moves write a fixed amount instead (80 at `0x080D056C`, 75 at `0x080D1460`) | follow +0x1C; the two fixed amounts stay |
| `CalcDamageToEnemy` `0x0806B7D8` | at `0x0806B7F4` the record of the enemy's id (+0x36, times 9, times 4): its weaknesses and resistances | an 8-byte stub (r0) into `jbx_calc_hook`: the module's record for an entity whose +0x80 is `jbx_on_damaged`, the table's for every other; the code from `0x0806B7FC` on takes the index it leaves |
| his update `FUN_080D0044` | at `0x080D00B4` the record's HP, a third of which is his Grand Cross line | an 8-byte stub (r3) into `jbx_gc_hook`, the same rule |
| the name popup | the string id `[0x080EA628 + 2 * id]` = 605 + id (0x2CB for Julius), shown once per enemy at its first hit | his own popup from `jbx_calc_hook`, once (a bit in the entity), with string 0x68F through the game's message reset `0x0801093C`, and not over a running message (the popup's three busy bits) |
| the bestiary (Enemy Data) | record 0x6E and string 0x2CB once bit 14 of `0x020133AC` is set | a JB-X kill does not set the bit |

String 0x68F (pointer `0x08508574` in the string table `0x08506B38`, the word `0x081056A0` in the clean ROM) is the
French name of enemy 0x6E; `GetStringByIndex` reads the French section only for language 2, which the USA build never
sets, and no enemy's name id points there (ids 605 + id). The module points it at its own 32-byte string record after
the option block. Both stubs are written only when the stats are (the run's Fuse settings have `enemystat` Random or
RandomElementOnly), and a ROM whose bytes there are not the game's is refused (`SITE_CHANGED`).

Fuse's rules for a boss, re-implemented at patch time on the record above (`jbxStatsRoll`; INFERRED from Fuse's
`EnemyStatRandomizer`, pinned by the unit tests' ranges, not compared against Fuse's stream, which is not used): three
rounds, each takes a change when a 0-3 draw is below 3, the last round a harder change if none came yet; the changes
HP (weight 8), ATK and DEF (4 each; DEF only when it is not 0) up or down, and a weakness or resistance per element; up
is `floor(v * (140..200) / 100)` capped at 9999 (HP) or 255, down `floor(v * (50..80) / 100)`. From the game's Julius:
HP 8400-9999 or 3000-4800, ATK 133-190 or 47-76, DEF 112-160 or 40-64. The name carries Fuse's kind of tags (`+Hp`,
`-At`, `+Df`, `W-` and `R-` with the element glyphs).

**Prototype evidence** (a scratch prototype on the JB-X IPS ROM, headless mGBA): the damage, flash, stagger and damage
numbers matched the vanilla callback frame for frame (6 hits, 1 stagger); after the lethal hit he burned and was gone 64
frames later, the song stayed 0x0002, the fight bit and the current boss were 0 and BossFlags unchanged; on a ROM with
the CopperSoul QoL's gear reset his kill left the equipment as it was, where the IPS ROM's kill in the same run reset
it; a kill simulated during state 9 waited 85 and 10 frames (two runs), one during a live Grand Cross 324 frames until
his own code ended the cast (cross deleted, hold pointer 0, sounds stopped), and GlobalFlags 0x1000 was cleared
afterwards.

## 5. The event gate and the palette check

**The pipeline always runs Fuse** (VERIFIED): `generateCombined` calls Fuse in both patch orders, and Fuse's always-on
stage redirects `GroundEntity` `0x0806AF98` to a bounded snap at `0x0870B600` (`FlameSpawnFix`, object
`entity_snap_ground`; `docs/re/fuse-patches.md`), which scans up while y >= 0 or down while y < room height * 256 + 128.
Vanilla `GroundEntity` re-reads y from the entity on every step, so it loops forever with a NULL entity (its store goes
nowhere; VERIFIED) and, INFERRED, above a column with no floor down to the room's bottom. A vanilla + DiamondSoul ROM
exists only in the test harness (the gym, chaosDvd, kaizoGraham, juliusTwin and swarms ROM scripts build one).

**Palettes** (VERIFIED): a room has exactly four entity palette slots, `u32[0x020003E0..0x020003EF]` (0 = free), filled
as entities load and not freed during the visit. Julius takes one (`0x0820C028`) and VRAM.

**The opening** (VERIFIED): on the clean ROM with fusecv's patch, Julius appears in 0:0 at fc ~1910 and takes the
fourth slot. At fc ~2680 the opening event loads its armoured soldiers late (`FUN_0805E528` -> `FUN_0805B5E8(10)` ->
`FUN_0806E0D0`); with no slot free the load returns 0, `0x0805E540` stores to NULL and `0x0805E54E` calls
`GroundEntity(NULL)`: a hang (2 of 2 runs; stuck in its tile scan, `FUN_08001A00`). On Fuse ROMs the
bounded snap ends it: the opening completes, with the 7 soldiers invisible (screenshots). Events that start on entry
are safe either way: their init runs inside the room loader (`0x084F0DF8[0x20]` = `0x0805B42C`, the condition table
`0x08526658`, the self-actor loader `0x0805B754`), before the site; a self-actor whose load fails deletes its event
(`0x0805B7AC`).

**The event signal** (VERIFIED): GlobalFlags `0x200` is set by event init (`0x0805B4C6`), `0x1` by the condition
functions (`0x0805F1B8`, `0x0805FB28`, ...); both clear when the cutscene ends. That is the core's `DS_GF_EVENT`
(`0x201`, `inc/ds_core.inc`). Not usable: the current event pointer `0x0200041C` (never cleared) and the input lock
`0x0200001B` (0 between text pages). The spawner's timers advance only while `GlobalFlags & 0x201` is 0, so Julius
comes about 150 spawner updates after a cutscene ends; before converting it also waits for a palette slot that holds
his palette or is free.

**Results by room** (VERIFIED, emulator; Fuse ROMs built with the pipeline and fusecv's IPS as an "after" patch, the
gate as a scratch patch on top; "+n" = frames after entering):

| Room (event) | Without the gate | With the gate |
|---|---|---|
| 0:0, a new game | completes; Julius at fc ~1916, the soldiers invisible; the clean ROM hangs | all 13 actors load, no NULL grounding; no Julius during the visit (four palettes in use), no flag left set (with the event gate alone his create failed later and left the fight bit set) |
| 0:26 (Graham), 2:4, 2:5, 3:14, 6:30, 7:7 | Julius at +151..+159 during the event; nothing breaks; Julius cannot hurt Soma during a cutscene (HP unchanged through the 0:26 and 3:14 events) | Julius after the event (+932..+1829) |
| 6:11, an event that starts late (mid-room) | the event starts after Julius came; its actor loads | the gate cannot remove a Julius already there; the palettes sufficed |
| 11:11 -> 11:20 -> `0x085236A4` | no problem; Julius in the `0x085236A4` sequence too, whose 13 late actor loads succeed | Julius at +1200 |
| 11:40 -> 11:23, the ending | the ending completes (credits at +3408, control +3411); Julius in 11:40 and in the shrine dialogue, the fight bit set | no Julius; the credits on the same frame as the control |
| popup-table rooms, 5:14 (moon portal), 8:5 (elevator), transition, save and warp rooms | Julius at +151..+160, no problem | the same, +152..+201 |
| 0:2 (four enemy palettes) | the create fails (palette), no Julius, the fight bit left set | no Julius, no flag left set |

Not covered: riding the elevator, using the moon portals or the Chaos portal, Mina's follow-up events in 0:0, the
alternative endings, Julius mode, Boss Rush, real hardware.

## 6. fusecv's JB-X patch (behaviour only)

**The file**: 210 bytes, SHA-256 `84344a9bd8ad530f884bde377f174f716eda0ac1489c86772dd41c9799c4c2bf`, two records:
the 8 bytes of the site `0x0800F71C` (a long jump into its code) and 184 bytes at `0x0870A000`-`0x0870A0B7` (a call
veneer, the spawner's update, the room-load handler, which replays the four replaced instructions and returns to
`0x0800F725`). The clean ROM is zero there; in Fuse output that range lies in Fuse's free region
`0x08708000`-`0x0870A3FF` (`docs/re/fuse-rom-usage.json`). Applied to the clean ROM it changes 175 bytes. It carries no
author name; the site owner named fusecv.

**What it does** (VERIFIED by disassembly and in the emulator): on every room load, a spawner through
`GetEntitySlot(0x1B, 0x48)` (none when the room slots are full) with the camera-follow bit, var A / B 0 and id 0x6E;
after 30 of its updates it notes Soma's position, after 120 more it becomes Julius there through `JuliusBelmontCreate`
(var A 0: no intro, straight into the fight). Its HP write is dead (the create takes the table's). No room is left out,
there is no gate, and Julius keeps his vanilla on-damaged callback.

**What the emulator showed with it** (VERIFIED unless marked):

* the opening hang on a clean ROM and the invisible soldiers on Fuse ROMs (section 5);
* a kill never completes: he kneels in the defeat state 0xF0 (sub-state 3, waiting for slot 0 to end, observed for 1490
  frames) with no collision, because his defeat script needs the intro path's +0x14 bit 4; BossFlags and the event
  flags are never set (the script never reaches its end); the music changes to song 0x25 until the next room; the
  bestiary bit is set;
* the fight bit stays set across rooms once any of his Juliuses existed (Sleep refused, Fuse's start teleport and the
  gym refused, DiamondSoul's boss gates opened early: INFERRED); the current boss and `0x0200A074` bit 1 are set too
  (the room change resets the current boss), and a failed create leaves all three set, the current boss pointing at a
  deleted entity;
* with the CopperSoul QoL's gear reset, every kill resets the player's gear (the weapon went from 0x05 to the starter
  0x32);
* with DiamondSoul's Second Julius, the Second Julius module took him over as the real Julius and held him at 1 HP
  (375 swings);
* boss rooms: he spawns beside the boss (0:10, 9:4 with Graham's dialogue, 5:6 beside the real Julius), takes a palette
  and 2 VRAM units (all 16 units in use in 6:7, 8:1 and 7:37); INFERRED effects: Death's and Balore's later palette
  loads fail, Chaos may lack VRAM, two Juliuses in 5:6 share the body page (the twin graphics bug);
* save and warp rooms: he spawns, can attack during the save dialogue, and the save works;
* GlobalFlags 0x1000 from a Grand Cross carries over into later rooms;
* no lag (0 lag frames over 600 frames of a fight in 0:3).

**DiamondSoul's JB-X** keeps the spawner, its timing, the spot and the no-intro create, and changes: boss and warp
rooms are left out (every room), plus the two rolled modes; the event gate and the palette check; the three create side
effects restored, also after a failed create; GlobalFlags 0x1000 cleared after him; its own on-damaged callback (no
QoL gear reset, no stuck defeat, no song 0x25, never taken over by Second Julius); the common enemy death effect; a
kill kept for the rest of the seed in the saved bits (section 3); the bestiary bit without `EnemyCheckDrops`.

**How the project recognises the patch**: its first record rewrites the module's site, so the engine refuses a ROM with
it (`SITE_CHANGED`: the EXPECT no longer matches) and the page's generic site warning (`diamond-ips-site`) names the
site when jbx is on; `compat.ts` `isJbxIps` (the SHA-256 for a 210-byte file, otherwise both ranges in the file's
footprint) adds `diamond-jbx-ips` (an error with jbx on: remove the IPS or turn JB-X off), `diamond-jbx-ips-twin` (a
warning with jbx off and Second Julius on: it takes the IPS's Julius over, as above; use JB-X instead or turn Second
Julius off) and `diamond-jbx-ips-info` (an info otherwise, also with DiamondSoul off: DiamondSoul has its own version;
it names the QoL gear reset when that is on).

## 7. Interactions

| Mod or option | Effect | Status |
|---|---|---|
| Second Julius (`juliusTwin`) | it takes over only a Julius whose on-damaged callback is the vanilla `0x080D1A45` (`julius_twin.asm` takeover and WAIT tests), so never ours; while pending or dying his update is not Julius's, so `jt_find` skips him; the real Julius's room 5:6 is a boss room, left out, and room entities die on every room change, so the two never meet | code VERIFIED; emulator VERIFIED (smoke, EMULATOR-TESTS 9e) |
| CopperSoul QoL gear reset | sits in `DamageEnemy`'s HP <= 0 end, which our callback never runs: no reset | VERIFIED (prototype) |
| New weapon / armor at every boss kill | they key on BossFlags, which a JB-X kill never sets: no grant | code VERIFIED |
| The boss challenges, Double Headhunter, the speed roll's boss gate, swarms | their gates (BCG_FIGHT / BCG_ELIGIBLE) read the fight bit, which the module restores; boss rooms are left out | code VERIFIED |
| Plus or minus speed | 0x6E is never rolled; Julius takes the wrapper's fast path | code VERIFIED |
| Curse damage | applies inside `CalcDamageToEnemy` as for any enemy, after the record lookup (so with his own record when he has one); vanilla Julius is not weak to Curse (weaknesses 0), a roll can make him so | code VERIFIED |
| The boss gym | its B (hook-off mask 0xFFFE) holds new spawners and a waiting one; a standing Julius stays; its target rooms in front of the boss doors are not boss rooms, so every room puts him there too | code VERIFIED |
| Fuse enemy randomizer | never places 0x6E (ids up to 106); its pickup reserve (`0x0800F6E0`) runs before the site and takes room slots first, so a full room has no spawner | VERIFIED |
| Fuse boss shuffle, area / door randomizer | Julius stays vanilla; boss rooms stay where they are; the Cemetery list is fixed | VERIFIED |
| Fuse enemy stats | rewrite record 0x6E and its name string, which the Julius of 5:6 and Second Julius's twin read; since 2026-11-10 JB-X Julius has a record and a name of his own then (section 4), so the Garden's roll is not seen on him (CopperSoul2026 424242: the table 9999 / 53 / 43, his own 6000 / 145 / 55, "JB-X +At,-Df") | VERIFIED (emulator) |
| Fuse drops, souls, RequireAllSouls | nothing to drop; souls of 110-112 untouched | VERIFIED |
| Julius mode | not left out (as fusecv's patch); two Juliuses may share graphics | INFERRED, not run |
| Boss Rush | its rooms, if outside the sector lists, get no spawner | INFERRED, not run |

## 8. Known limits and open items

* The create's vanilla `GroundEntity` is unbounded: on a ROM without Fuse (test builds only) a spot above a bottomless
  column could hang the game (INFERRED, not reproduced; fusecv's patch has the same limit).
* He appears on Soma's spot of 30 updates after entering, so a Soma who has not moved takes his contact damage at once
  (as with fusecv's patch).
* Between the lethal hit and the removal (usually the next frame, at most the rest of a Grand Cross) he still acts and
  his attacks still hurt; hits do nothing then.
* The kill bits belong to the save file: a file played on another JB-X ROM keeps its kills in the same rooms
  (INFERRED from the design).
* The core's first-frame RAM setup at power-on comes after the first room load, so the module's counters (harness only)
  start after it.
* His own roll is independent of Fuse's for the Garden's Julius, not forced to differ: a part of it can agree by chance.
  With his own stats a JB-X kill leaves Julius's Enemy Data entry empty until the fight in the Garden.
* Not run: Julius mode, Boss Rush, the menu-state-5 path, the scripted sequences,
  New Game+, Copy Data, Map assist, a door-randomizer seed.
