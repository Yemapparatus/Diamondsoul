# DiamondSoul knowledge base: Aria of Sorrow (USA) facts every mod needs

Scope: the game facts the DiamondSoul mods build on (entities, spawning, RNG, rooms, bosses, flags, enemy and item
tables, equipment, hard mode). Where DiamondSoul may put code and data is in `free-space.json`. Which vanilla sites
Fuse and the QoL already patch is in `taken-hooks.json`. How to build a patch is in `toolchain.md`, and how to test
one is in `test-strategy.md`.

**Legend.** **VERIFIED** means checked against the user's clean ROM (CRC32 `35536183`) by disassembly or by
`tools/re/diamond/rom-facts.mjs`. **INFERRED** means read from code or notes but not run. Every address is a GBA bus
address (ROM file offset = address - 0x08000000). Function addresses are entry points, so add 1 for a Thumb call
pointer. "Xanthus" refers to his Ghidra export and patches in `research/aos_patches-main` (third party, no licence).
"DSVEdit" refers to `research/DSVEdit-master/docs` (MIT).

## 0. Tools and generated data

| File | What |
|---|---|
| `aos-symbols.json` | `tools/re/diamond/ghidra-extract.mjs`, a streaming parse of Xanthus's 116 MB Ghidra XML. It holds all 2,897 functions with Thumb/ARM mode, ranges, size and comments (413 named by Xanthus), 265 labelled non-function symbols (RAM variables, IO registers, ROM data labels), and 65 comments. |
| `rom-facts.json` | `tools/re/diamond/rom-facts.mjs --rom <clean ROM>`. Holds 22 pointer/instruction checks, the first instruction of 86 cited functions, the create/update pointers of all 113 enemies cross-checked with DSVEdit, a scan of all 343 rooms (boss rooms, boss doors, save/warp rooms, swarm-enemy placements), BL/pointer cross-references, hard-mode reads, ROM padding runs and the RAM literal scan. Only addresses, counts and single decoded values are stored. |
| `tools/re/diamond/rom-query.mjs` | Ad-hoc queries on the ROM with Xanthus's labels: `dis`, `fn`, `bl` (callers), `lit`, `ptr`, `imm`, `sym`. |
| `free-space.json` / `taken-hooks.json` | `tools/re/diamond/free-space-audit.mjs` and `tools/re/diamond/hook-registry.mjs` (run after `rom-facts.mjs`). |
| `tools/re/diamond/asm/`, `asm-build.mjs` | armips sources (`ds_vanilla.inc`, `hello_hook.asm`) and the template builder (toolchain.md). |
| `tools/re/diamond/emu/ds-boss-test.lua` | mGBA attempt logger for human boss tests (test-strategy.md). |

Regenerate everything with `node tools/re/diamond/ghidra-extract.mjs && node tools/re/diamond/rom-facts.mjs --rom
<clean ROM> && node tools/re/diamond/free-space-audit.mjs && node tools/re/diamond/hook-registry.mjs`.
`ghidra-extract.mjs --check` confirms the symbol file is current.

**Same image as Xanthus's analysis: VERIFIED.** The MD5 of the user's ROM (`e7470df4...90ce`) equals the
"Executable MD5" in the Ghidra export, so every Ghidra address applies unchanged.

## 1. Code conventions

* Code is Thumb (ARMv4T). In Ghidra's TMode map 2,892 of the 2,897 functions are Thumb. The rest is ARM: crt0 at
  `0x080000C0` and IWRAM code. VERIFIED.
* Most game code reaches RAM as `ldr rX,=0x084F0B14 ; ldr rX,[rX]`, then adds an offset. The word at `0x084F0B14`
  is `0x02000000` (DSVEdit "PointerToGameObject"). So a search for a RAM variable must look for the *offset* (for
  example `0x37E`, or `adds rX,#0xA1`) as well as the absolute address. VERIFIED (`rom-facts` check `ramBasePtr`;
  `rom-query lit 0x37E` finds 45 users of the boss flags).
* There is a helper for every register: `CallFuncInRn` at `0x080DA79C + 4n`, a `bx rn` in the libgcc style (DSVEdit).
  VERIFIED for r1 (`0x080DA7A4`, used by `UpdateEntities`).
* **BL range.** Thumb BL reaches +-4 MiB. Vanilla code (`0x080000C0`-`0x080E0334`) and the DiamondSoul block
  (`0x087B0000`+) are out of range of each other in both directions. DiamondSoul code calls vanilla through a register
  (`ldr r1,=Func|1` and a `bx r1` veneer). Vanilla is redirected into DiamondSoul through pointers, through 8-byte
  `ldr rX,=target; bx rX` stubs (Fuse's method), or through a BL to a trampoline in the French string block (the
  QoL does the same with its code pool in the German strings; free-space.json `blTrampolines`).
* Strings: table `0x08506B38` holds three language sections of 0x3C4 entries (EN, FR at +0x3C4, DE at +0x788).
  `GetStringByIndex` `0x08041434` picks the section from the u32 language word `[0x020004D0]` (2 = FR, 3 = DE).
  String bodies: EN `0x080EA72C`-`0x080F90C7`, FR `0x080F90CC`-`0x081075BF`, DE `0x081075C0`-`0x08116623`.
  VERIFIED (table walk and disassembly).
* The only vanilla code that runs every frame and can be redirected with a single pointer is `0x08043104`, the
  literal-pool word of `CreatePlayerHPDisplay` (`ldr r2` at `0x080430B2`). It holds `HPDisplayUpdate|1 =
  0x0804306D`, which is the update function of the HP-display entity. That entity is created in restricted slots
  0x16..0x19 (`movs r0,#22; movs r1,#25` at `0x080430B4`) and is updated every in-game frame by `UpdateEntities`.
  Xanthus's XanHooks redirect this word to a dispatcher. VERIFIED (`rom-facts` checks `hpDisplayUpdatePtr`,
  `hpDisplaySlotRange`; xref: the only reference is the literal). Fuse and the QoL never write it
  (`taken-hooks.json`, candidate `perFrameHook`). It does not run while the game is paused or in menus, which suits
  gameplay effects. INFERRED from Xanthus's Reprise relying on it.

## 2. Entities

Memory: `0x020004E4`-`0x02007863` holds 0xE0 slots of 0x84 bytes (DSVEdit RAM map; slot stride and base are
VERIFIED in `GetEntitySlot`, which computes `0x4E4 + idx*0x84` and steps by 0x84).

| Slots | Address | Use (DSVEdit; Xanthus `func_get_entity_slot`) |
|---|---|---|
| 0x00 | `0x020004E4` | player |
| 0x02-0x10 | `0x020005EC` | weapon, red/blue soul entities, Julius skills (Xanthus "ENTITY_REDSOUL" 0x02..0x10) |
| 0x11 | `0x02000DA8` | yellow soul (Soma) / sub-weapon icon (Julius) |
| 0x12 | `0x02000E2C` | menu (QoL auto-consume references it) |
| 0x16-0x19 | `0x0200103C` | "restricted": HP display, level-up text and similar. They survive room changes (Xanthus `ENTITY_RESTRICTED`) |
| 0x1B-0x48 | `0x020012D0` | **room entities: enemies, special objects, candles, pickups (46 slots)** |
| 0x49-0xCF | `0x02002A88` | particles and enemy projectiles (135 slots) |
| 0xD0-0xDF | `0x02007024` | alternative room range, used by `GetRoomEntitySlot` when `[0x0200008E] & 0x40` |

`UpdateEntities` (`0x08000B64`) walks slots 0x00..0xCF and calls `[entity+0]` with `r0 = entity` for every
non-zero slot. VERIFIED (disassembly).

### 2.1 Entity fields (0x84 bytes)

| Off | Size | Meaning | Source / status |
|---|---|---|---|
| 0x00 | u32 | update function (Thumb ptr). 0 means a free slot. The first call usually acts as "create" (state 0) | VERIFIED (`GetEntitySlot` stores r2 here) |
| 0x04 | u32 | draw function (`GenericSpriteDraw 0x0803B9D1` for room entities) | VERIFIED (`Load_Entity` 0x0800F2AA) |
| 0x08, 0x09 | u8 | initialised to 0xFE | VERIFIED (`GetEntitySlot`) |
| 0x0A / 0x0B | u8 | state / substate | DSVEdit; Xanthus (player states) |
| 0x0D | u8 | per-entity counter, used for example by Death's attack timer | VERIFIED (Death `0x080BE918`) |
| 0x10 | u8 | slot index (non-player) | VERIFIED (`GetEntitySlot` `strb r2,[r3,#16]`) |
| 0x14 | u8/u16 | varies (bounce timer in Xanthus's bouncy entity; flags in Death) | INFERRED |
| 0x1C | u32 | parent entity for multi-part enemies | DSVEdit |
| 0x22 | u16 | frame counter | DSVEdit |
| 0x2D | u8 | white-flash counter after damage (`DamageEnemy` stores 8) | VERIFIED (`0x0806E23C`) |
| 0x30 / 0x32 | u16 | var A / var B (copied from the room entity record) | VERIFIED (`Load_Entity` 0x0800F294-0x0800F29A) |
| 0x34 | s16 | **current HP** (set from the enemy table at spawn; `DamageEnemy` subtracts; `<= 0` means killed) | VERIFIED (`0x0800F2FE`, `0x0806E248`-`0x0806E256`) |
| 0x36 | u8 | enemy id / subtype | VERIFIED (`Load_Entity` 0x0800F2A8) |
| 0x37 | u8 | room unique id (entity record +4) | VERIFIED (`0x0800F2A2`) |
| 0x3C / 0x3D | u8 | attack / defence | DSVEdit |
| 0x40 / 0x44 | s32 | X / Y in 16.16 fixed point, **screen-relative** (room pixel << 16 minus the BG1 scroll at `0x0200A098`/`0x0200A09C`). Pixel halfwords are at 0x42 / 0x46 | VERIFIED (`Load_Entity` 0x0800F24C-0x0800F266) |
| 0x48 / 0x4C | s32 | X / Y velocity (16.16) | DSVEdit, Xanthus |
| 0x50 / 0x54 | s32 | X / Y acceleration; 0x54 is gravity | DSVEdit, Xanthus low gravity |
| 0x58 | u8 | draw flags: 0x20 hidden, 0x40 h-flip, 0x80 v-flip | DSVEdit; VERIFIED h-flip set from the player side in `Load_Entity` |
| 0x59 | u8 | flags; `|= 2` on spawn | VERIFIED |
| 0x5A | u8 | mosaic/semi-transparent/OBJ palette (bits 0x78) | DSVEdit |
| 0x5C | u8 | z-index (particles 13) | VERIFIED (`Particle_Create`) |
| 0x64 | u8 | sprite-info index (0xFF = none) | VERIFIED (`GetEntitySlot` stores 0xFF) |
| 0x6D / 0x6E | u8 | animation / keyframe | DSVEdit |
| 0x70 | u8 | i-frames index | DSVEdit |
| 0x7C / 0x80 | u32 | on-hurt-player / on-damaged callbacks | DSVEdit |

### 2.2 Player (slot 0, `0x020004E4`)

| Address | Meaning | Source |
|---|---|---|
| `+0x0A` (`0x020004EE`) | player state: 0 normal, 2 red soul, 4 hard landing, 5 Hippogryph, 7 dive kick, 9 rush soul (substate 3), 0x0F stone, 0x11 teleporting | Xanthus (bouncy/windy/shuffle code); state labels in Ghidra (`SomaState*`) |
| `+0x10..0x13` | state flag bytes. Byte 0: 0x02 single jump, 0x04 double jump, 0x20 attack, 0x80 damaged. Byte 1: 0x01 red soul, 0x04 crouch. Byte 3 (`+0x13`): 0x01 underwater, 0x08 on ground, 0x10 backdash, 0x20 hit ceiling. `[+0x10] & 0xF == 0` means grounded | Xanthus notes and bouncy code |
| `+0x1E` (`0x02000502`) | invulnerability timer | Xanthus |
| `0x02000526` / `0x0200052A` | X / Y in pixels (`+0x42` / `+0x46`) | Xanthus, DSVEdit |
| `+0x48` / `+0x4C` / `+0x54` | X velocity, Y velocity, Y acceleration (wind, bounce, gravity) | Xanthus windy/bouncy/low gravity |
| `0x020131B8` | ability-block bits: 0x01 no-clip, 0x08 no hard landing, 0x10 no gravity, 0x20 can't move, 0x80 weapons off, 0x100/0x200/0x400 red/blue/yellow off | DSVEdit |
| `0x020131D6` | 1 = just hit, 2 = big knockback | DSVEdit; Xanthus |
| `0x02013110`, `0x02013168` | pointer to the player entity (`0x02013168` is "where enemies look for the player") | DSVEdit, Xanthus |

Player stat block at `0x0201325C` (`PlayerStruct`, the base `EquipInitialItems` uses): equipped weapon `0x02013268`,
red/blue/yellow soul `0x02013269`/`6A`/`6B`, armor `0x0201326C`, accessory `0x0201326D`, level `0x02013279`, HP
`0x0201327A`, MP `0x0201327C`, max HP `0x0201327E`, max MP `0x02013280`, base STR/CON/INT/LCK `0x02013282..88`, XP
`0x0201328C`, gold `0x02013290`, item counts `0x02013294..`, weapon counts `0x020132B4+id`, armor/accessory counts
`0x020132EF+id`, soul nibbles `0x0201331C..0x02013394`, equipped ability souls `0x02013396`, button config
`0x02013398..9F`. Calculated stats ATK/DEF/STR/CON/INT/LCK are at `0x020131EE..` (DSVEdit; Xanthus). VERIFIED in
`Init_Player` (offsets `0x13279`, `0x13269..6B`, `0x132B4`, `0x132EF`, `0x1327A/7E`).

## 3. Creating entities

| Function | Call | Contract | Status |
|---|---|---|---|
| `GetEntitySlot` `0x08000DA0` | r0 first slot, r1 last slot (inclusive), r2 update fn | Finds the first slot with word 0 = 0, zero-fills it by DMA3 (0x21 words), sets +0x64=0xFF, +8/+9=0xFE, +0=r2, +0x10=slot. Returns the entity, or **0 when the range is full** | VERIFIED (disassembly) |
| `GetRoomEntitySlot` `0x0806DFF8` | r0 update fn | `GetEntitySlot(0x1B,0x48)`, or `(0xD0,0xDF)` if `[0x0200008E]&0x40` | VERIFIED |
| `DeleteEntity` `0x08000E14` | r0 entity | frees the slot | DSVEdit, Xanthus |
| `Particle_Create` `0x08045CEC` | r0 X (16.16 screen), r1 Y, r2 animation index (4 = dust), r3 OBJ palette | Uses particle slots 0x49..0xCF with the common sprite (`0x081C15F4` gfx, `0x0820ED60` sprite), z 13. **Returns 0 when particles are full**: Xanthus's windy code does not check this, so ours must | VERIFIED |
| `Load_Entity` `0x0800F1FC` | r0 room entity record | The spawn path for room entities. For an enemy (type 1) it does `GetEntitySlot(0x1B,0x48, tmp)`, sets screen X/Y, facing, var A/B, uid, id, draw fn, `HP = table.hp`, `update = table.update`, then **calls `table.create(entity)` immediately**. Returns 0 when the record's unique id (+4) is already marked in the room's used-id bitfield `0x020003D4`, when the type is 0, or when the slot range is full | VERIFIED (0x0800F238-0x0800F328) |
| `InitializeEnemyFromDNA` `0x0806B04C` | r0 entity | Copies the enemy-table values into the entity (by `+0x36`). Called by most create functions | DSVEdit; xrefs VERIFIED |
| `PreloadRoomEnemies` `0x0800F92C` | r0 room entity list | On room entry it loads and deletes every enemy so their graphics and palettes are resident | DSVEdit; calls `Load_Entity` (xref VERIFIED) |
| `SpawnSoul` `0x0804459C`, `SpawnSoulContainer` `0x08044980`, `SpawnItem?` `0x08044054`, `SpawnSoulForBoss` `0x080D7308` (r0 x, r1 y, r2 enemy id, r3 boss flag to set when absorbed) | | | Xanthus, DSVEdit; `SpawnSoulForBoss` disassembled |
| `Create_BossOrb` `0x080D6EF8` | | Heal orb after a pre-Graham boss dies. Called from 10 sites (Manticore, Headhunter, Creaking Skull, Legion, Big Golem, Balore, Death, ...) | VERIFIED xrefs (`rom-facts.xrefs`) |

**Spawning extra enemies at run time ("swarms", "double bosses").** Calling the enemy `create` function after the
room has loaded works only if that enemy's graphics and palette are already resident (the preload loads them only for
enemies in the room's list). Otherwise the create function allocates VRAM/OBJ-palette slots itself. Only 4
room-entity palette slots exist (OBJ palettes 0x0A-0x0D, `LoadRoomEntityOBJPalette 0x080681D8`, list
`0x020003E0`), and Fuse's always-on GraphicsAllocFixes exists because slot leaks crash the game (fuse-patches.md
A16). Two safer patterns:

1. **Data-driven (recommended).** Copy the boss room's entity list (room `+0x14`, 12-byte records, terminator
   `x = 0x7FFF`) into DiamondSoul free space, append spawner records, and re-point room `+0x14`. Fuse's Double Chaos
   does exactly this. The vanilla preload then loads the extra enemies' assets on room entry. Spawner parameters seen
   in vanilla rooms (VERIFIED scan): Ghost (0x0E) var A = max alive, var B = delay in frames (e.g. 3/60 in 1:4);
   Medusa Head (0x39) var B 2/3 = blue/yellow spawner, var A = max (13 placements, e.g. 3/2 in 6:2); Winged
   Skeleton (0x14) var B 1 = spawner, var A = count (e.g. 2/1 in 1:15). Each unique id (+4) must stay unique in the
   room. **Caveats:**
   * With Fuse `obfPickups`, every pickup record's item id and kind are XOR-encoded with a key derived from the
     record's **address** (fuse-patches.md 4.4). A copied list that contains pickups decodes to the wrong items, so
     re-encode them for the new addresses or leave lists with pickups in place.
   * The two Chaos rooms' list pointers (`0x08522AD0`, `0x08522BF0`) belong to Fuse when `chaos=Double` is on
     (taken-hooks.json).
2. **Code-driven.** Spawn the same enemy id a boss already uses (graphics resident), with a NULL check on the slot.

Limits: 46 room slots (0x1B-0x48) shared by enemies, pickups, candles, boss parts and, with `enemy≠Vanilla`, Fuse's
placeholder entities that reserve slots for uncollected pickups (m19 `engine_pickup_reserve`). 135 particle slots
are shared by projectiles and particles (Chaos orbs use them too).

## 4. RNG

`Rand` at `0x08000A90` computes `seed = (seed >> 8) * 0x3243F6AD + 0x1B0CB175`, stores it at `0x02000008` and
returns it in r0. VERIFIED (disassembly). DSVEdit's "RandClampToMax" at `0x080DAA00` is an unsigned modulo
(`r0 % r1`, libgcc style). VERIFIED by its first instructions. Fuse's built-in m17 calls `0x08000A90` as the RNG.
Xanthus's attack shuffle uses `Rand` then `0x080DAA00`. The anti-manip word `0x080041A4`, where Fuse writes a
random u32 per seed, is the initial seed: `0x08004164..0x0800416A` stores it to `0x02000008`. VERIFIED (disassembly).
The calling state was not traced. Calling `Rand` from DiamondSoul code changes the
game's RNG sequence, which is acceptable for difficulty mods but changes vanilla manipulation.

## 5. Rooms

* Sector list: the word at `0x08001990` is `0x0850EF08`, which holds 12 sector pointers. `GetRoomPointer(sector,
  room)` is at `0x08001980`. Room counts, VERIFIED: 0 Castle Corridor 45, 1 Chapel 17, 2 Study 22, 3 Dance Hall 29,
  4 Inner Quarters 22, 5 Floating Garden 15, 6 Clock Tower 35, 7 Underground Reservoir (incl. Cemetery) 56, 8 The
  Arena 23, 9 Top Floor 26, 10 Forbidden Area 12, 11 Chaotic Realm 41. That makes 343 rooms with 2,336 entities.
  DSVEdit also lists 13 hard-coded rooms (`HARDCODED_ROOM_IDS`).
* Room header (Fuse fuse-logic.md 19; DSVEdit Room Formats): `+0x08` layer list, `+0x0C` tileset, `+0x10`
  palette/graphics list, **`+0x14` entity list**, `+0x18` door list, `+0x1C` u16 door count, `+0x22` u16 map
  position (x = bits 0-6, y = bits 7-13). VERIFIED by the scan, which resolved every door to a known room.
* Entity record (12 bytes): `+0` s16 x, `+2` s16 y (room pixels), `+4` unique id, `+5` type (1 enemy, 2 special
  object, 3 candle, 4 pickup, 5 hard-mode pickup, 6 all-souls pickup), `+6` subtype (enemy id / object id / pickup
  kind), `+7` byte, `+8` var A, `+0xA` var B. The list ends at `x = 0x7FFF`.
* Door record (16 bytes): `+0` destination room, `+4/+5` screen x/y of the trigger, `+6..+0xD` destination offsets.
* RAM: current room `0x02000088` (pointer), map XY `0x0200008C`, save sector/room `0x0200009E`/`0x0200009F`, room
  entity list `0x020003DC`, menu/transition state `0x02000064` (1 in game, 3 transition, 6 pause, 8 teleport).
* Teleport (VERIFIED from Fuse's generated StartTeleport code, fuse-patches.md Appendix A; the code bytes do not
  depend on the ROM, and the real-ROM trace confirms the write sites). Write the room pointer at `0x020003F8`,
  `x | y<<16` (room pixels) at `0x020003FC`, 0 at `0x02000400`, then 8 at `0x02000064`. Fuse refuses to do this
  while `0x0200042C & 2` (boss fight) is set. `TeleportPlayer` `0x08011F44` (r0 room, r1 x, r2 y, r3 x-off,
  [sp] y-off) is the function form (DSVEdit; 10 callers).

## 6. Bosses

### 6.1 Boss rooms (VERIFIED: room scan of the clean ROM, `rom-facts.json rooms.bosses`)

| Boss | Enemy id | Flag (`0x0200037E`) | Sector:room (area) | Room header | Boss entity (x,y), var A | Rooms with the matching boss door (antechamber candidates, door x,y) |
|---|---|---|---|---|---|---|
| Creaking Skull | 0x21 | 0x0800 | 0:10 Castle Corridor | `0x0850F58C` | (256,176), A=1 | 0:9 (504,1440), 0:35 (8,160) |
| Manticore | 0x36 | 0x0400 | 1:6 Chapel | `0x08511DCC` | (256,959), A=1 | 1:2 (760,160), 1:5 (504,672), 1:10 (8,160) |
| Great Armor | 0x3C | 0x8000 | 2:15 Study | `0x085134AC` | (144,144), A=0x0F | 2:16 (8,416) |
| Big Golem | 0x45 | 0x1000 | 3:19 Dance Hall | `0x08514B48` | (128,184), A=1 | 3:15 (8,416) |
| Headhunter | 0x6A | 0x0010 | 4:11 Inner Quarters | `0x08516200` | (304,192) | 4:6 (232,160), 4:14 (8,160) |
| Julius (Belmont) | 0x6E | 0x0004 | 5:6 Floating Garden | `0x085176F8` | (288,175) | doors inside his own room (8 and 504, y 160); neighbours 5:14, 5:7 |
| Death | 0x6B | 0x0002 | 6:7 Clock Tower | `0x08518838` | (256,128) | 6:19 (8,160) |
| Legion | 0x6C | 0x0020 | 7:37 Underground Reservoir (Cemetery) | `0x0851BFD4` | (256,256) | 7:36 (232,160) |
| Balore | 0x6D | 0x0040 | 8:1 The Arena | `0x0851E528` | (256,128) | 8:5 (8,672) |
| Graham | 0x6F | 0x0001 | 9:4 Top Floor | `0x0851FD70` | (233,175) | 9:1 (504,160) |
| Chaos | 0x70 | 0x0080 | 11:20 and 11:22 Chaotic Realm | `0x08522ABC`, `0x08522BDC` | (128,128) var B 0; (120,128) var B 1 | none: entered by warp, no doors |

* The boss door is special object 0x02. Its var B is the boss-flag **bit index** (Creaking Skull 0x0B, Manticore
  0x0A, Great Armor 0x0F, Big Golem 0x0C, Headhunter 4, Julius 2, Death 1, Legion 5, Balore 6, Graham 0). This
  matches the flag column. Var A is 1 on doors inside the boss room and 0 outside. VERIFIED (scan); the meaning of
  var A is INFERRED.
* "Common enemy ids used as bosses" become bosses through var A (Creaking Skull 1, Manticore 1, Big Golem 1, Great
  Armor 0x0F = flag bit) (DSVEdit). VERIFIED values. Minotaur with var A = 1 sets flag 0x0100 but is not a real boss
  (DSVEdit).
* The neighbour lists are **vanilla**. Fuse's `boss=Dead-endShuffle` swaps boss-room door records, and `area` /
  `DoorRandom` rewrite door records. A DiamondSoul feature that needs "the room in front of boss X" must read the
  door list of X's room from the **final** ROM (after Fuse), not from this table.
* Boss flags at `0x0200037E` (u16): Graham 0x0001, Death 0x0002, Julius 0x0004, Headhunter 0x0010, Legion 0x0020,
  Balore 0x0040, Chaos 0x0080, Minotaur 0x0100, Manticore 0x0400, Creaking Skull 0x0800, Big Golem 0x1000, Great
  Armor 0x8000 (DSVEdit). The QoL and Fuse use the pre-Graham mask 0x9C72 (qol-options.md 8; fuse-logic.md 7.3). 45
  code sites read `[base+0x37E]`, including the create functions of Great Armor, Balore, Julius and Graham and
  `Create_BossOrb`/`Update_BossOrb` (VERIFIED `rom-query lit 0x37E`). With boss shuffle Fuse permutes which **area**
  flag a room's boss sets for its own logic, but the game itself still uses the per-boss bits above.
* `0x0200042C & 2` is set during boss fights and disables suspend (DSVEdit; checked by Fuse's StartTeleport).

### 6.2 Boss code entry points (enemy table pointers VERIFIED, names from Xanthus/DSVEdit)

| Boss | create / update (table) | Other code |
|---|---|---|
| Creaking Skull | `0x0809549C` / `0x08095320` | boss-orb caller `0x0809807C` |
| Manticore | `0x08072854` / `0x08072768` | `ManticoreDeath 0x08072F40` |
| Great Armor | `0x0808A43C` / `0x0808A224` | create shared with Final Guard 0x67 and Shadow Knight 0x69 (BL from `0x0808EC42`/`0x0808EC5A`) |
| Big Golem | `0x080A8328` / `0x080A8224` | |
| Headhunter | `0x08081C10` / `0x08081B10` | death `FUN_08083860` (boss orb + soul) |
| Death | `0x080BF2E8` / `0x080BF5FC` | update dispatches on state `+0xA` (0..8); state 1 = `FUN_080BE608`, which spawns an entity (update `0x080BDAF1`) every 128 frames, or every 64 frames on hard mode (see 9) |
| Legion | `0x0809C6BC` / `0x0809C5E8` | death `FUN_0809D51C` |
| Balore | `0x080B5C38` / `0x080B5DC0` | hands `0x080B4A28`/`0x080B4C7C`, giant bat `0x080B60EC`, little bats `0x080B5F1C` (spawn BL `0x080B6842`), cutscene `0x080B6880` |
| Julius | `0x080CFAB0` / `0x080CFED0` | `0x080D1854` (contains the death handling, reads boss flags), Grand Cross `0x080D1580` |
| Graham | `0x080D2424` / `0x080D5DF4` | phase 3 `0x080D32F8`, hands `0x080D374C`, spinning fireballs create/update `0x080D52A8`/`0x080D5454` |
| Chaos | `0x080A1E38` / `0x080A4340` | `Chaos2_Update` `0x080A49E0`, phase 0 `0x080A4728` (**calls `BoneDragonCreate` `0x080A57BC` at `0x080A4976` and `0x080A49C8`**; the bone snake update is `0x080A5A7C`), orbs `Create_Chaos_Orb 0x080A5270` (4 calls in `FUN_080A4508`, particle slots 0x49..0xCF set at `0x080A5284`), Fuse SpiralChaos constants `0x080A45A4/B4/460C/4662`, chaos defence `0x080A4C18`, eye respawn hooks `0x080A4F2E/0x080A4F82` |

## 7. Enemy table (VERIFIED)

`0x080E9644`, 113 records of 0x24 bytes (ids 0x00-0x70). The create and update pointers of **all 226 entries match
DSVEdit's function list**. Layout (DSVEdit Enemy DNA): `+0x00` create, `+0x04` update, `+0x08/+0x0A` item drops
(global id + 1), `+0x0C` HP, `+0x0E` MP, `+0x10` EXP, `+0x12` soul rarity, `+0x13` ATK, `+0x14` DEF, `+0x15/+0x16`
drop rarities, `+0x17` soul type, `+0x18` soul index, `+0x1A` weaknesses, `+0x1C` resistances, `+0x1E..+0x22`
unknown. `Load_Entity` reads `+0x0C` (HP), `+0x04` (update) and `+0x00` (create). VERIFIED.

Mod-relevant ids, vanilla HP/ATK/DEF from this ROM:

| Id | Enemy | HP / ATK / DEF | Note |
|---|---|---|---|
| 0x0E | Ghost | 10/12/2 | spawner: var A max alive, var B delay |
| 0x13 | Giant Ghost | 75/18/1 | |
| 0x14 | Winged Skeleton | 20/14/1 | spawner: var B 1, var A count |
| 0x1D | Ghost Dancer | 25/20/1 | 16 placements |
| 0x39 | Medusa Head | 30/28/10 | spawner: var B 2 (blue) / 3 (yellow), var A max |
| 0x21 | Creaking Skull | 240/35/10 | |
| 0x36 | Manticore | 440/40/24 | |
| 0x3C | Great Armor | 650/40/25 | |
| 0x45 | Big Golem | 1200/55/15 | |
| 0x6A | Headhunter | 700/30/40 | |
| 0x6B | Death | 4444/50/20 | |
| 0x6C | Legion | 5000/55/25 | |
| 0x6D | Balore | 4000/65/60 | |
| 0x6E | Julius | 6000/95/80 | "Second Julius at 500 HP" watches `+0x34` |
| 0x6F | Graham | 5000/100/80 | |
| 0x70 | Chaos | 9999/110/120 | the core's HP drives the "desperation snake" (< 500) |

These are vanilla values. Fuse rewrites the table every seed: drops always, souls by default, and HP/ATK/DEF and
weaknesses with `enemystat`. Bosses are always forced to a "harder" roll (EH = {33,54,60,69,106-112}) and Chaos gets
a defence formula patch at `0x080A4C18` (fuse-logic.md 8.2). Fuse's enemy rando never touches ids
{3,33,40,54,60,69,81,106-112}. DiamondSoul runs after Fuse, so it must read and scale the randomized values and must
not restore vanilla constants.

## 8. Items, weapons, equipping

* Tables (DSVEdit `aos_constants.rb`; Fuse uses the same addresses): consumables `0x08505B3C` (32 x 16 B), weapons
  `0x08505D3C` (59 x 28 B: `+0` id, `+2` icon, `+4` price, `+8` attack type, `+0xA` ATK, `+0xB` DEF, `+0x10` effects
  bits, `+0x12..+0x17` gfx/anim, `+0x18` swing sound), armor/accessories `0x085063B0` (45 x 20 B), red souls
  `0x080E1598` (0x38 x 16 B), blue `0x080E192C` (0x19 x 12 B), yellow `0x080E1B08` (0x24 x 12 B). Fuse rewrites
  weapons with `weaponstat`.
* `EquipInitialItems` `0x0804B26C`: **r0 = slot (2 weapon -> `0x02013268`, 0 armor -> `0x0201326C`, 1 accessory ->
  `0x0201326D`), r1 = item id**. It then calls `Update_Player_Stats` `0x0804AD9C` and re-applies the equipped yellow
  soul (`0x08031FC4`). VERIFIED (disassembly). Xanthus's note "r1 is item type" is wrong. Owning an item means
  `[0x020132B4+id] >= 1` (weapon) / `[0x020132EF+id]` (armor/accessory).
* New game: `Init_Player` `0x08014548` takes its new-game path only when `level [0x02013279] == 0`. That path calls
  `EquipInitialItems(2,0)`, `(0,0)`, `(1,0xFF)`, sets owned weapon 0 and armor 0 to 1, calls `Init_Player_Stats`
  `0x08033DA4`, fills HP/MP, and sets the save sector/room `0x0200009E/9F` to 0, camera `0x02000334/6` to
  (0x110,0x230) and player `0x02000338/A` to (0xD0,0x6F). VERIFIED (`rom-facts` checks `initPlayer*`). Fuse writes
  the starting weapon/armor ids into the immediates at `0x08014576`/`0x0801457E` and the inventory offsets into
  `0x08014610/14`. With start* options it hooks `0x080145E4` (CharInitHook, returns to `0x080145EC`).
  `Init_Player` is called from 5 sites (`0x08002752`, `0x080027D0`, `0x08008ED4`, `0x0800C6A2`, `0x08038FF0`).
  VERIFIED xrefs.
* The QoL "gear reset on boss kill" re-equips the starting gear read from ROM `0x08014576` (the Fuse-written
  immediate). Its hooks are `0x0806E256` (the HP<=0 check inside `DamageEnemy`, for Graham/Julius killing hits) and
  `0x080D7078` (qol-engine.md 5 #9; VERIFIED vanilla context).

## 9. Hard mode

* `GameMode` u8 at `0x020000A1`: low nibble 1 = Soma (0 = Julius), high nibble 1 = hard mode (Xanthus Ghidra plate
  comment; DSVEdit). Julius mode is also `0x02013266`.
* Every read of `[base+0xA1]` in the code region (pattern `adds/movs #0xA1` then `ldrb`), VERIFIED
  (`rom-facts.hardModeReads`, 8 sites): file select `0x08007522`/`0x08007532`; `FUN_08008750` `0x080088A6`;
  `Load_Entity` `0x0800F3C8` (type-5 hard-mode pickups); `GetPlayerDamageFormula` `0x08021626` and `DamagePlayer`
  `0x080216C6` (damage both ways); `EnemyCheckDrops` `0x080684AE` (soul chance numerator 7); and **one boss: Death,
  `0x080BE922` in `FUN_080BE608` (DeathUpdate state 1)**. There it picks a spawn-period mask of 0x7F (normal) or 0x3F
  (hard) for an extra entity (`GetRoomEntitySlot` at `0x080BE946`, update `0x080BDAF1`). So "Hard mode Death (extra
  mini scythes)" is a 2-byte change of `movs r0,#127` at `0x080BE92E` (to #63, or lower for more). The code is
  VERIFIED; that `0x080BDAF1` is the small sickle is INFERRED (confirm in game). No other boss AI reads the hard-mode
  nibble. Global hard mode would also change player damage, drops and pickups, so DiamondSoul should patch per boss
  instead.

## 10. Other RAM used by mods

`0x02000014` keys held, `0x02000016` pressed this frame, `0x0200001C/1E` the same but only while input is active
(Xanthus: use these for in-game hotkeys). `0x0200001B` input lock (cutscene/door/teleport). `0x020000AC` game time.
`0x0201339A` jump button config (bouncy reads it). Button bits: A 0x1, B 0x2, Select 0x4, Start 0x8, Right 0x10,
Left 0x20, Up 0x40, Down 0x80, R 0x100, L 0x200 (DSVEdit).

## 11. Xanthus's mode patches (reference implementations; third party, no licence)

`research/aos_patches-main/asm source/gameplay patches/`, armips. All of them hook the per-frame dispatcher of 1.4
and keep 0x10 bytes of state each at `0x0203E000 + (hook-1)*0x10`.

* **Windy** (`aos_r_windy_mode.asm`, hook 10). A cycle of 5 s wind left, 2 s calm, 5 s right, 2 s calm (timer in
  its RAM block +0x10). It adds or subtracts `0x3000` per frame to player X velocity `+0x48` (0x4A00 in the air,
  0x1000 crouching/sliding, 0x2000 in hit-stun), capped at +-0x20000. It skips rush souls (`[+0xA] == 0x0309`) and
  spawns a dust particle (`Particle_Create`, anim 4, palette 6) every 16 frames with velocity +-0x30000 (no NULL
  check).
* **Bouncy** (`aos_r_bouncy_mode.asm`, hook 9). When grounded this frame (`[+0x10] & 0xF == 0`) but not last frame,
  it restores last frame's Y speed, cancels a hard landing (state 4 -> 0) and hurt state, and creates a helper entity
  in slots 0x1B..0x48 that holds Y velocity -0x40000 for `4*speed-6` frames. Holding jump guarantees a minimum
  bounce (0x30000). The helper cancels on ceiling, dive kick, Hippogryph, damage `0x020131D6`, Medusa petrify
  `0x020131B8&2`, teleport state 0x11 and stone 0x0F. Bug: `func_get_entity_slot` never sets r2 (the `ldr r2` is
  after an unconditional branch), so the temporary update pointer is whatever r2 held. The caller overwrites `+0`
  right after, so it works by luck. Our port must pass a real function.
* **Low gravity** (hook 11): keeps `+0x54` at -0x2000 and reduces positive Y velocity by 0x2000 per frame unless
  swimming.
* **Hyper mode** (hook 4, 137/150/175/200%). It runs the update function a second time on every second frame (4..7
  of each 8) for room entities 0x1B..0x48 that have HP > 0, plus a whitelist of HP-less hazards. It wraps Quetzalcoatl
  instead of double-updating it and skips tentacles, needles and Graham's fireballs. It moves Chaos orbs into room
  slots (`0x080A5284`), throttles particles (Graham `0x080D5690`, Death `0x080BCDAC`, Balore `0x080B6842`,
  `0x080B5344`), and fixes spawner double-decrements (Zombie `0x0807AAA6`, Merman `0x08070C4E`, Medusa head
  `0x080937DE`). This is the basis for "+/- speed" and "Graham always +Speed".
* **Attack shuffle** (hook 6): when XP increases, `Rand` and `0x080DAA00` choose weapon 0..0x3A and red soul
  1..0x37. The weapon is written only when no weapon entity is active (`0x0201311C == 0`), then
  `Update_Player_Stats` runs and the yellow soul update is replayed. This is the template for "different starting
  weapon at every boss kill".

Credits and licensing: the repository has no licence. Reading and learning from it is fine. Any code we ship that is
substantially Xanthus's (for example a port of windy/bouncy) must credit "Xanthus (Aria of Sorrow Reprise)" and be
recorded as a third-party component in `vendor/PERMISSIONS.json` terms. That file is not edited here, so this is a
note for whoever adds the component. The Ghidra names in `aos-symbols.json` are his research notes, used for
development only.

## 12. Open questions

1. Julius's fight room reads as 5:6 (Floating Garden) in the ROM data. Which story conditions gate his appearance
   there (event flags) was not traced.
2. What `0x080BDAF1` (Death's periodic spawn) draws needs an in-game check.
3. Whether the game clears EWRAM at boot (so DiamondSoul RAM starts at zero) was not checked. DiamondSoul RAM must
   use a signature word either way (free-space.json).
4. How the two Chaos entities (11:20 var B 0, 11:22 var B 1) divide the fight between them, and which entity holds
   the "core HP" the desperation snake should watch, needs tracing of `ChaosCreate`/`Chaos2_Update`.
5. Hard-mode reads outside the `adds/movs #0xA1` pattern (for example a pointer to `0x020000A1` kept in a register
   across a function) would be missed by the scan. A literal `0x020000A1` occurs nowhere in the code (VERIFIED).

## 13. Verified in the emulator (headless mGBA 0.10.5, 2026-10-18/19)

Answers to section 12 and facts the DiamondSoul mods rely on (docs/EMULATOR-TESTS.md; the mods' smoke scripts):

* **Open question 1**: Julius is reached from inside 5:6 (the data has no outside boss door for him); the gym needs no
  event flags for him, Graham or either Chaos phase.
* **Open question 2**: `0x080BDAF1` is Death's small homing sickle (counted per frame: one per 128 frames normal, 64 hard).
* **Open question 3**: the game zeroes `0x0203F000`-`0x0203F7FF` before the title on every ROM tried, and never wrote
  into it afterwards (canary intact through the opening and through 84 all-mods boss fights). A soft reset was not checked.
* **Open question 4**: the phase-2 core (11:22, var B 1, update `0x080A6ED5`) holds the 3000 HP the desperation snake
  watches; its death kills every attached snake head and starts the ending room `0x0852362C`. The camera in 11:22 is
  fixed at scroll (0,48); the core sprite is a 26-px disc (a second disc at the centre is background); its hurtbox
  follows its position. Heap before a snake spawn: 319 free words (127 with Double Chaos), 21 free affine matrices.
* **TeleportPlayer fields**: `0x020003F8` room, `0x020003FC`/`FE` the camera (scroll) x/y, `0x02000400`/`02` the
  player's screen x/y (copied to player +0x42/+0x46 at `0x08011BB4`). Door record +0x0A/+0x0C is the destination
  camera. Room cells are 256x256; the lowest camera y is height*256-208. A boss door locks when Soma is within 28 px
  of it at creation (`BossDoorCreate` `0x0804E03C`) and opens within 40 px (`0x0804E1F0`).
* **Freezes**: hit-stop, the pause menu, soul-get and level-up boxes and boss intros (GlobalFlags 0x80) freeze
  entities; the HP-display entity (DiamondSoul's dispatcher) does not run then. A soul-get box keeps MenuState 1.
* **Balore**: `BaloreCutscene` `0x080B6880` sets the fight bit at room load and waits (state 1, input free) until Soma
  is close, then plays a forced-input intro (about 570 frames); his body is update `0x080B5DC1`.
* **Great Armor** has HP 0 until he wakes. `[0x02013220]` (current boss) is 0 for Balore, Legion and Creaking Skull
  at fight start, so it is not usable as "the boss". Death animations last 0 frames (Great Armor, Big Golem, Creaking
  Skull) to about 750 (Chaos core) between the killing blow and BossFlags.
* **Graham** fights in two forms (first form `0x080D42A9` 1500 HP, second form `0x080D32F9` 2000 HP); his core
  `0x080D5DF5` directs it; state 0xF0 is the post-kill sequence.
* **Headhunter** fights in forms (+0x18: 1, 2, 3; 0 until her intro ends; bosses.md 5.4); her damage handler `FUN_08083AC4` refills HP at each form change
  (`InitializeEnemyFromDNA`); only form 0 dies. Her intro keeps its step in +0x14 (4 = done). `0x03002CB0` bit
  0x400 is BG2, the shelf of heads behind her; her death also sets `0x02000348` bit 0x40000.
* **Julius**: the on-damaged callback (+0x80) is installed only by `JuliusBelmontCreate`'s var A 0 path (re-run by the
  intro at `0x080CFDA8` / `0x080CFDC8`); state 11 is hurt / knockback and enters 0xF0 only at HP <= 0; a twin with var
  A 0 enters straight into the fight; two Grand Crosses at once render fine.
* **Swarm spawners**: `LoadOBJTilesGfx(gfx, flags)` with flags != 0 searches VRAM high to low; bits 16-23 are a
  marker, and a room change frees every entry with marker 0. The Ghost spawner loads nothing; the Winged Skeleton and
  Medusa spawners load their graphics and palette at create; the Ghost / Winged Skeleton / Medusa code stores
  `LoadPalette`'s result unchecked. `UpdateEntities` deletes an entity with +0x59 & 8 after its update. Manticore's
  post-fight enemies appear only on the next entry. No spawner was despawned off-camera.
* **Name popup**: clean up to 104 px of text; 105-109 px draw a stray column, 113 px glitches, 114 px shows no box.
