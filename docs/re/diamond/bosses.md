# DiamondSoul: boss challenge mods (swarms, double bosses, hard-mode Death, Graham +Speed, second Julius)

Topic items from the DiamondSoul list:

* "Add swarms to bosses (winged skeleton, ghost, medusas)"
* "Great Armor (with random swarm and windy/bouncy)" and "Big Golem (with random swarm and windy/bouncy)"
* "Legion (with random swarm)"
* "Double Headhunter?" and "Double Balore (or windy/bouncy)"
* "Hard mode death (extra mini scythes)"
* "Graham always +Speed?"
* "Second Julius at 500HP?"

Windy and bouncy themselves are designed and prototyped in `room-modifiers.md` (port of Xanthus's Reprise room
modifiers). This document covers everything else in the list above and how it combines with windy/bouncy.

**Status.** Research and design. One mod has a working test-ROM builder: hard-mode Death
(`tools/re/diamond/proto/boss_death_sickles_testrom.asm`, assembled and byte-diffed against the clean ROM). Nothing
here has been played in an emulator, and nothing is wired into `src/engines/diamond`. **Every boss challenge in this
document is untested by a human.** Each one is designed as its own switch so the user can test them one at a time
(section 9).

**Legend.** **VERIFIED** means checked against the user's clean ROM (CRC32 `35536183`) by disassembly
(`tools/re/diamond/rom-query.mjs`, `tools/re/thumb-disasm.js`) or by the static survey `tools/re/diamond/boss-scan.mjs`.
**INFERRED** means read from code, names or notes but not executed. All addresses are GBA bus addresses. Function
names in angle brackets or with `FUN_` come from Xanthus's Ghidra export (`aos-symbols.json`). Names marked "(ours)"
were given here.

**Credits and licensing.** Xanthus (Aria of Sorrow Reprise / "Aria of Sorrow Patches") for the per-frame hook
technique, the hyper-mode double-update (basis for "Graham +Speed"), the windy/bouncy logic and most function names
(no licence: anything shipped that is substantially his must be credited and listed as third-party in
`vendor/PERMISSIONS.json` terms; this document does not edit that file). fusecv for the explanation of the OBJ
graphics slot system and the GraphicsAllocFixes history (Discord, `research/kemono/ironsoul_channel.txt` L4210-4222),
and for prior art in boss mods (Graham "kaizo" relink patches L6944/L6966, desperation snake L7220). LagoLunatic's
DSVEdit (MIT) for formats, RAM map and enemy var A/B meanings.

Files:

| File | What |
|---|---|
| `docs/re/diamond/bosses.md` | this document |
| `tools/re/diamond/boss-scan.mjs` | static survey of a boss's code region: graphics/palette/slot/affine calls with constant arguments (and the slot size decoded from the graphics header), EWRAM globals touched, sub-entity update pointers. `node tools/re/diamond/boss-scan.mjs [--json] [boss ...]` |
| `tools/re/diamond/emu/ds-vram-watch.lua` | mGBA read-only resource monitor (OBJ graphics slots, room palettes, affine matrices, room/particle entity slots, boss HP). Prints room high-water marks. Not yet run |
| `tools/re/diamond/proto/boss_death_sickles_testrom.asm` | test-ROM builder for "hard mode Death" (2 immediates) |
| shared | `aos-kb.md` (game facts), `room-modifiers.md` (windy/bouncy, boss detection, gating), `test-strategy.md` (boss gym, attempt logger), `taken-hooks.json`, `free-space.json`, `toolchain.md` |

---

## 1. Summary

| Mod | Recommended implementation | Vanilla sites written | New code (est.) | Feasibility |
|---|---|---|---|---|
| Hard-mode Death (extra mini scythes) | Rewrite the sickle-period immediates in Death's state-1 routine | `0x080BE92E`, `0x080BE93C` (2 B each) | none | **straightforward**; test ROM built |
| Swarms (generic) | "Swarm director" in the DiamondSoul frame dispatcher: when the boss fight arms, spawn one vanilla spawner (Ghost, Winged Skeleton or Medusa Head) with `Load_Entity`, throttle it by free room slots, stop it on the boss's defeat | none (frame hook `0x08043104` shared) | ~350 B + 64 B config + 32 B RAM | **moderate** |
| Great Armor: random swarm + windy/bouncy | swarm director + room modifiers | none | config only | **moderate** (fits: 1 palette, 4 VRAM slots) |
| Big Golem: random swarm + windy/bouncy | same | none | config only | **moderate** (fits: 2 palettes, 6 slots) |
| Legion: random swarm | same | none | config only | **moderate** (fits: 2 palettes; slot pressure is the risk) |
| Double Headhunter | second Headhunter spawned with `Load_Entity` at room entry; "last one standing" gate on `Create_BossOrb` and `SpawnSoulForBoss` | BL hooks inside `Create_BossOrb` (`0x080D6EFA`) and `SpawnSoulForBoss` (`0x080D730A`) + 2 BL trampolines | ~250 B | **hard** |
| Double Balore | same mechanism; Balore's real body is created by its intro cutscene and is screen-sized | as Double Headhunter | ~250 B + per-boss work | **very hard / risky**. Recommend windy/bouncy for Balore now |
| Graham always +Speed | per-boss override of the generic speed mechanism (another agent's design) + Graham-specific entity list and state gating | none beyond the speed module | ~100 B on top of the speed module | **moderate** (depends on the speed module) |
| Second Julius at 500 HP | "Twin": frame hook watches Julius's HP; at or below the threshold it spawns a second Julius with `Load_Entity` (var A = 0, no intro), and on-damaged wrappers keep the vanilla defeat script for the real Julius only | none (entity callbacks are RAM fields) | ~350 B | **hard** |

What makes these hard is not the spawning, which the game does safely, but four shared, fixed-size pools that
an extra enemy competes for (section 2.3) and the defeat logic that a second instance runs (section 2.5).

---

## 2. Shared mechanics (what every boss challenge relies on)

### 2.1 How bosses are spawned (VERIFIED)

* Every boss is an ordinary type-1 record in its room's entity list (room header `+0x14`, 12-byte records;
  `aos-kb.md` 5). The table below lists all records of each boss room (clean ROM). Byte `+7`'s low nibble is
  non-zero for entities that are **loaded at room entry regardless of the camera**: the second pass of
  `LoadRoomEntitiesSquareOrWideRoom` `0x0800F584`-`0x0800F590` calls `Load_Entity` for every record with
  `byte7 & 0xF != 0`. Fuse's Double Chaos sets byte 7 = 1 on both Chaos copies for this reason (fuse-logic.md 17).
* `Load_Entity` `0x0800F1FC(record)`:
  * refuses records whose unique id (`+4`) bit is set in the per-visit bitfield `0x020003D4 + (uid>>5)*4`, bit
    `uid & 31` (`0x0800F20C`-`0x0800F226`). The bitfield is 8 bytes; `0x020003DC` is the room's entity-list pointer.
    **So a uid must be < 64**, or the test reads the list pointer.
  * takes `GetEntitySlot(0x1B, 0x48, 0x08000F39)` (`0x08000F39` is a `bx lr` placeholder update);
  * screen X/Y = room pixel << 16 minus camera (`0x0800F24C`-`0x0800F266`), uid at `+0x37`, id at `+0x36`, var A/B at
    `+0x30/+0x32`, HP = enemy table `+0x0C`, update = table `+4`, then calls table `create` (`0x0800F2F0`-`0x0800F324`);
  * sets the uid bit and **returns 1 on success, 0 on failure** (`0x0800F4C2`-`0x0800F4E4`). Note: when the
    room slots are full it also sets the uid bit and returns 0 (`0x0800F248` jumps to `0x0800F4C4` with r7 = 0), so
    that record will not spawn again during this visit.
  * Fuse hooks the slot allocation inside it when `enemy != Vanilla` (pickup-slot reserve, `0x0800F238`,
    `0x0800F2C4`, `0x0800F36C`; taken-hooks.json). Calling `Load_Entity` from DiamondSoul honours that reserve.
* The create function decides "boss or common enemy" from var A: Creaking Skull, Manticore and Big Golem need
  var A = 1 and Great Armor var A = 0x0F (= its flag bit; DSVEdit). The real bosses check BossFlags and delete
  themselves once defeated. Julius and Graham take a different path for var A = 1 (with intro) and var A = 0
  (straight into the fight, no intro): `JuliusBelmontCreate` `0x080CFAC6`-`0x080CFB46`, `GrahamCreate`
  `0x080D246C`-`0x080D24EC`.
* Fight start: most bosses set `GlobalFlags 0x0200042C |= 2` (sites listed in room-modifiers.md 3.1) and call
  `FUN_08034498(entity)`, which stores the boss entity at **`0x02013220` ("current boss", ours)**; the defeat paths
  call it with 0. VERIFIED callers: Manticore, Headhunter, Great Armor, Creaking Skull, Legion, Chaos, Big Golem,
  Minotaur, Balore, Death, Julius (`0x080CFB34`, `0x080D19D0`), Graham (`0x080D24DC`, `0x080D2F90`, `0x080D30A0`).
  Readers of `0x02013220`: soul code, for example `FUN_080213F4` "boss in fight and boss HP 1..199" used by
  `BalorePunchSoul` and two other soul routines (VERIFIED). A second boss instance overwrites it; the effect is limited
  to those soul behaviours.

Boss room entity lists (VERIFIED, clean ROM; special objects per DSVEdit: `02` boss door, `04` forced-entry boss
door, `07` visual effect, `0A` "boss-death-conditional enemy" (spawns enemy var A once flag bit var B is set), `20`
event, `2F/30/31` Julius-fight objects):

| Boss | Room | List | Records (x,y uid byte7 A B) |
|---|---|---|---|
| Creaking Skull | 0:10 | `0x08510E64` | O07, O07, O02(8,160), O0A(Skeleton) x3, **boss (256,176) uid4 b7=0 A=1** , O02(504,160) |
| Manticore | 1:6 | `0x0851279C` | 1 pickup, O0A x8 (Gargoyle 0x57 x3, Ghost Dancer 0x1D x4, 0x1A x1), O02 x4, O19 x2, **boss (256,959) uid14 A=1** |
| Great Armor | 2:15 | `0x08513D80` | O07, O02(8,160), **boss (144,144) uid2 b7=0 A=0x0F**, O02(504,160) |
| Big Golem | 3:19 | `0x08515818` | O02, **boss (128,184) uid1 b7=1 A=1**, O02(488,160) |
| Headhunter | 4:11 | `0x08516D94` | O07 x2, O04(88,160), O0A(Witch 0x2A), **boss (304,192) uid4 b7=1 A=1**, O04(424,160) |
| Julius | 5:6 | `0x08517FA8` | O20(event 0x15), O02(8,160), O31 x4, O2F x3, O30, **boss (288,175) uid10 b7=1 A=1**, O02(504,160) |
| Death | 6:7 | `0x08519B70` | O07 x2, O02(8,160), **boss (256,128) uid3 b7=0 A=1**, O02(504,160) |
| Legion | 7:37 | `0x0851DE74` | O07, O04(56,416), **boss (256,256) uid3 b7=0 A=1**, O04(456,416) |
| Balore | 8:1 | `0x0851F1E4` | O20(event 0x0A), O02(8,160), **boss (256,128) uid2 b7=0 A=1**, O02(504,160) |
| Graham | 9:4 | `0x08520CCC` | O02(8,160), **boss (233,175) uid1 b7=1 A=1**, O02(233,160) |
| Chaos | 11:20 / 11:22 | `0x08523B90` / `0x08523C20` | boss + O07 (Fuse Double Chaos re-points these, taken-hooks.json) |

The highest uid in any boss room is 15 (Manticore), so DiamondSoul spawn records can use uids 0x3C-0x3F.

### 2.2 Spawning an extra enemy at run time: `ds_spawn(record)` (design)

Two ways exist to add an enemy to a boss room:

1. **Data-driven:** copy the room's entity list into DiamondSoul ROM, append records, re-point the room's `+0x14`
   (what Fuse's Double Chaos does).
2. **Code-driven:** build a 12-byte record in DiamondSoul RAM and call `Load_Entity` on it from the DiamondSoul frame
   dispatcher, at the moment the mod needs it.

**Recommended: code-driven** for every mod in this document. Reasons:

* Timing is under our control: a swarm starts when the fight arms (after the intro and door walk-in), and a twin
  appears when an HP threshold is crossed. Room data cannot express either.
* The boss loads its graphics and palettes first (at room entry). The extra enemy loads afterwards and can only take
  what is left (2.3), which protects the boss.
* Room data is untouched. There is nothing to coordinate with Fuse (boss shuffle reads the inside door records of
  boss rooms, Double Chaos owns the two Chaos list pointers, `obfPickups` encodes pickups by record address so a
  copied list with a pickup, as in Manticore's room, would decode wrongly).
* `Load_Entity` does everything a room entity needs: slot, position, uid, id, var A/B, HP and update from the
  (Fuse-randomized) enemy table, the create call, and graceful failure.

Contract of `ds_spawn` (ours): fill `rec` = `{x, y (room px), uid 0x3C..0x3F, type 1, id, byte7 0, varA, varB}`,
call `Load_Entity` (`0x0800F1FD`) through a register (DiamondSoul code cannot BL into vanilla code, toolchain.md),
then find the entity by scanning slots `0x1B..0x48` for `+0x37 == uid && +0x36 == id && +0 != 0`. A create function
that fails to get graphics deletes its own entity (`+0` = 0), so "not found" means "did not fit". Record the result
in a status byte for the RAM watch.

### 2.3 The four shared pools (VERIFIED unless noted)

**(a) OBJ graphics slots (VRAM).** 16 slots of 0x800 bytes in OBJ VRAM `0x06010000`.

* Table: `0x02012FF0 + 8*slot`. Byte 0 bit 0 means used; byte 1 is the run length. The slot count is the u16 at
  `0x02013070`.
* Loader: `LoadOBJTilesGfx` `0x0803B800(gfx, flags)`. Graphics header byte 0 is the type:
  * type 0 raw or 1 compressed: `FUN_08039E90`, size from header byte 3 (4 means 1 slot, 8 means 2, 16 means 4);
  * type 2/3 multi-page: `FUN_0803A1E8`/`FUN_0803A544`, byte 2 slots per page times byte 3 pages, aligned to byte 2.
* First, `LoadGFXRelated?` `0x0803AFB8` searches the loaded-graphics list (20-byte entries at `0x0200FEC4`, head
  index `0x02011072`) for the same pointer. **Identical graphics are shared**, so a second instance of an enemy
  that is already loaded costs no VRAM.
* Otherwise `FUN_0803DAB4(slotsPerPage, pages, flags)` searches for a free aligned run:
  * `FUN_0803D580` searches low to high, used for 4-slot graphics and for `flags == 0`;
  * `FUN_0803D640` searches high to low, used for 1- and 2-slot graphics when `flags != 0`.
* It returns -1 when no run fits. Almost every caller seen here then fails gracefully: `LoadEnemyGfxPalSprite`
  returns 0 and the create deletes the entity (Medusa Head `0x080938F4`-`0x08093904`, Julius `0x080CFB50`-`0x080CFB5C`).
  Exception: Big Golem's part loader passes the result unchecked to `LoadSprite` (`0x080A8482`, section 3.3).
* Freeing: `FreeGfxSlot?` `0x0803B980(slot)` (ours). It is called by Balore's cutscene (`0x080B6A3A`), by Graham's
  state-0xF0 sequence (`0x080D2DD4`, `0x080D2DDE`) and by Fuse's GraphicsAllocFixes wrappers.
* fusecv (Discord L4210-4222) explains the consequences:
  * slot 15 is always in use;
  * runs of 4 must start at 0, 4, 8 or 12, so slots 4-11 are the valuable ones;
  * enemies fill from the bottom, player attacks from the top;
  * late bosses (Graham's hands, Julius's Grand Cross, Chaos) need **two** free aligned 4-runs;
  * a leaked player-attack graphic in 4-11 once made Chaos not spawn.

  The allocator code above matches every part of this that the ROM can show.

**(b) Room OBJ palettes.** Four entries (OBJ palettes 0xA-0xD).

* Pointer list `0x020003E0`, sub-index bytes `0x020003F0`.
* `LoadPalette?` `0x08068264(pal, sub)` reuses an entry with the same pointer **and** sub, takes a free one, or
  **returns -1** when all four hold other pairs (`0x08068264`-`0x080682EC`).
* Failure behaviour depends on the caller:
  * the common helper `LoadEnemyGfxPalSprite` (ours; `FUN_0806E0D0(ent, gfx, pal, sub, [sp] sprite)`, 141 callers)
    returns 0 and the enemy deletes itself (`0x0806E0EC`-`0x0806E0F6`);
  * direct callers such as `FUN_08093B68` (Medusa Head) store the -1 and `LoadSprite` masks it to palette 15: the
    enemy appears in the wrong colours. INFERRED, not seen on screen.
* Entries are never freed inside a room. They are cleared on room transition by `FUN_0804CCC8` (callers
  `0x0804C6C4`, `0x0804C9E4`, `0x0804CC18`) and re-uploaded after unpausing (`FUN_080682F4`, caller
  `Unpause_Function 0x08047B7C`). Graham's state-0xF0 sequence empties them (`0x080D2DAC` loop).

**(c) Affine matrices.** 32 OAM rotation/scale parameter sets.

* Mask `0x03001A0C`, bit set = used. Allocator `AllocAffineSlot` (ours) `0x0803E654(kind)`:
  * kind 0 uses `[0, [0x03001A06])`;
  * kind 1 (enemies) uses `[[0x03001A06], +[0x03001A08])`;
  * kind 2 uses `[[0x03001A08], 32)`.
* Returns -1 when full. Death's sickles, Headhunter's heads, Balore's hands, Legion's parts and Julius's crosses
  allocate one each and delete themselves on failure (Death sickle `0x080BDB5A`-`0x080BDB66`).

**(d) Entity slots.** 46 room slots `0x1B..0x48` and 135 particle/projectile slots `0x49..0xCF` (aos-kb.md 2).

* `GetEntitySlot` returns 0 when the range is full. All boss code read here checks for 0, so on exhaustion an attack
  or part silently does not appear.
* With Fuse `enemy != Vanilla`, Fuse's pickup reserve also holds room slots.

### 2.4 Per-boss resource use (VERIFIED from `boss-scan.mjs` unless noted)

"Slots" is the VRAM run (and its alignment). "Pal" lists room palette (pointer, sub) pairs, all `0x0820xxxx` ROM
palettes. "Later loads" means graphics a boss loads after room entry. Those are the loads an extra enemy could block.

| Boss | VRAM at room entry | Room palettes | Later loads | Post-defeat room enemies (`O0A`) | Free palettes for a swarm |
|---|---|---|---|---|---|
| Creaking Skull | `0x081CC044` 4 (al. 4) | `0x0820AB38`/0, /1 | none new | Skeleton x3 (needs 1) | 1-2 |
| Manticore | `0x081CBF54` 4 | `0x0820A4D0`/0 | none new | Gargoyle, Ghost Dancer, 0x1A (need 3) | 3 during the fight, but a swarm palette then denies one post-defeat enemy type |
| Great Armor | `0x081CC004` 4 | `0x0820A8F8`/0 (Final Guard /1, Shadow Knight /2, by id at `0x0808E046`-`0x0808E07C`) | none new | none | **3** |
| Big Golem | `0x0825EB04` 4 + parts `0x0825EB0C` 2 | `0x0826642C`/0, /1 (`0x080AD1E8`, `0x080AD1F6`) | none new | none | **2** |
| Headhunter | `0x08118F00` type 3, 8 (two 4-runs) | `0x0820A780`/0,/1,/2,/3 (`0x08083A58`-`0x08083A82`) | none new | Witch 0x2A | **0** |
| Death | `0x08119498` type 2, 8 | `0x0820BC1C`/0 at create; /1, /2, /3 during the fight (`0x080BC904`, `0x080BD00A`, `0x080BE00A`) | none new | none | **0** |
| Legion | `0x081190C0` type 3, 8 | `0x0820AC4C`/0, /1 (`0x0809DEA0`, `0x0809DEAE`) | none new | none | **2** |
| Balore | intro `0x0811940C` type 2, 8 (freed at `0x080B6A3A`); fight `0x081193FC` type 2, 8; `0x081EC1EC` 2 | `0x0820B92C`/0x0F, /0x10, /0x11, `0x0820BBB0`/0 | yes (cutscene swaps 8-slot graphics) | none | **0** |
| Julius | `0x08119520` type 2, 2 | `0x0820C028`/0, `0x0820C004`/0, `0x0820C04C`/1 (Grand Cross), one more /1 at `0x080D09D4` | **Grand Cross `0x081F82B4` 4 slots (al. 4) at each cast (`0x080D1B04`)**; `0x081F429C` 2 | none | 0-1, and a 4-run must stay free |
| Graham | `0x081FD2C0`, `0x081FF2C4` (phase 1), `0x0811954C` type 2, 4, fireballs `0x081FB2BC` 4 | `0x0820C158`/0,/4,/5,/6, `0x0820C134`/0 ... | **yes: the state-0xF0 sequence (`FUN_080D2BDC`) frees graphics and empties the palette list; more entities load after it** | none | **0** (excluded) |

Swarm enemies (VERIFIED): **Ghost** `0x081CBFFC` 1 slot + `0x0820A8D4`/0 (`0x0808A1B4`); **Winged Skeleton**
`0x081CBF64` 1 slot + `0x0820A518`/0 (`0x080754E8`); **Medusa Head** `0x081CC034` 1 slot + `0x0820AAB0`/0 (blue) or
/1 (yellow) (`0x08093B70`). None uses affine matrices. Each needs one VRAM slot (any alignment) and one room palette.

Conclusion: palettes, not VRAM, decide where a swarm fits. Great Armor, Big Golem, Legion and Creaking Skull have
room. Headhunter, Death and Balore have none. Julius and Graham must not get swarms (their mid-fight 4-slot loads
and transforms are exactly the failure fusecv described).

### 2.5 Defeat paths (what a second instance would run) (VERIFIED)

| Boss | Defeat routine | Calls | Global writes in the boss region (`boss-scan.mjs`) |
|---|---|---|---|
| Headhunter | `FUN_08083860` | `SpawnSoulForBoss(x, y, 0x6A, 4)` `0x08083A16`, `Create_BossOrb(x, 0x20, 4, 0x60)` `0x08083A28` | `0x02000348` (event bits) `0x080839DE`; IWRAM `0x03002CB0 &= ~0x400` at `0x080839F2`-`0x080839FA` (INFERRED: DISPCNT mirror, BG2 off) |
| Death | `0x080BE0D4`/`0x080BE0E6` | `SpawnSoulForBoss(.., 0x6B, 1)`, `Create_BossOrb(.., 1, ..)` | `0x020000A1` read once (hard mode, section 6) |
| Legion | `FUN_0809D51C` | `SpawnSoulForBoss(.., 0x6C, 5)` `0x0809D994`, `Create_BossOrb(.., 5, 0x20)` `0x0809DA2C` | `0x02000427`, `0x0200A074` (intro) |
| Balore | `0x080B5C10`/`0x080B5C22` | `SpawnSoulForBoss(.., ?, 6)`, `Create_BossOrb(.., 6, ..)` | `0x02012FE4` (palette-fade level used by `0x0803BF5C`/`0x0803C49C`; written in `FUN_080B6DEC`), reads `0x020004BE` (time stop) |
| Great Armor, Big Golem, Creaking Skull, Manticore | `Create_BossOrb` callers `0x0808E14C`, `0x080AC644`, `0x0809807C`, `0x08072FD8`/`0x08073012` | | none beyond fight bit and BossFlags |
| **Julius** | `FUN_080D1854` (state 0xF0) | **no `Create_BossOrb`**: it spawns a cutscene helper (`CutsceneRelated?` `0x080CFC04`, table `0x08528D14`), then `FUN_08012048(0x29)`, `BossFlags |= 4` `0x080D19B6`, fight bit off `0x080D19CC`, current boss = 0, `GlobalFlags |= 0x1000`, `0x02000348 |= 0x02000000` | |
| **Graham** | `FUN_080D2BDC` (state 0xF0, after the killing hit) | **no `Create_BossOrb`**. One substate clears the fight bit (`0x080D2D80`-`0x080D2D8C`); another empties the room palette list (`0x080D2DAC`-`0x080D2DCC`), frees the graphics `0x081FD2C0` and `0x081FF2C4` (`0x080D2DD0`-`0x080D2DDE`) and sets `BossFlags |= 1` (`0x080D2DEA`-`0x080D2DF0`); later substates force input (`0x080D2FC0`) and spawn more entities (`FUN_080D31D0`). Whether the final form is fought inside this sequence or afterwards is not traced (open question 2) | `0x0200A074`, `JuliusMode` |

`Create_BossOrb` `0x080D6EF8(x, y, bossBit, 0x60, [sp])` sets `BossFlags |= 1 << bossBit` and clears the fight bit
(room-modifiers.md 3). Its epilogue holds the QoL gear-reset hook (`0x080D7078`) and Fuse's BossLevels stub
(`0x080D7080`). `SpawnSoulForBoss` `0x080D7308(x, y, enemyId, bossBit)` drops the boss soul. None of the
callers above uses the return value of `Create_BossOrb` (VERIFIED for Headhunter `0x08083A2C`, Manticore
`0x08073016`).

The QoL gear reset has a second hook **inside `DamageEnemy`** (`0x0806E256`, HP <= 0 branch). Its code
(`qol-code-listing.txt`, `0x08113E24`) resets gear when the killed entity's `+0x36` is **0x6E (Julius) or 0x6F
(Graham)**. Any extra Julius or Graham that dies through `DamageEnemy` resets the player's gear mid-fight.

---

## 3. Swarms (generic "add swarms to bosses")

### 3.1 How vanilla spawners work (VERIFIED)

All four are ordinary enemies whose create switches into an invisible spawner state when var B says so. The
children are created by the spawner itself.

| | Ghost 0x0E | Winged Skeleton 0x14 | Medusa Head 0x39 | Zombie 0x01 (VERIFIED 2026-11-06) |
|---|---|---|---|---|
| Spawner when | var B != 0 (`0x08089D5E`) | var B = 1 (DSVEdit; create `0x08074B38`) | var B & 2 (`0x08093974`-`0x08093982`): 2 blue, 3 yellow | var B != 0 (`Zombie_Create` `0x0807ABFC`): state 3, invisible, grounded by `GroundEntity` `0x0806AF98` (steps up out of solid ground or down to the floor) |
| Max alive | var A (`+0x30`) vs count `+0x18` (s16) `0x08089C42`-`0x08089C4C` | var A vs `+0x18` (u32) `0x08074A1C`-`0x08074A24` | var A vs `+0x18` (u32) `0x080937FA`-`0x08093802` | var A (`+0x30`, s16) vs `+0x18` (u32) `0x0807AACC`-`0x0807AAD4` |
| Spawn chance | counter `+0x1A` >= var B (delay) **and** `Rand & 0x1F == 0` | `Rand & 0x1F == 0` per frame | `Rand & 0x1F == 0` per frame | `Rand & 0x1F == 0` per frame (`0x0807AABE`) |
| Child position | random on screen, at least 48 px from the player in X and Y (re-rolls) | left or right screen edge depending on player X; Y random | left (-16) or right (256) edge; Y 64..127 | random screen x 0-239 at least 32 px from the player in X (re-rolls, `0x0807AB08`-`0x0807AB30`), y = the spawner's; then grounded; dropped (state 1) when that floor is 8 px or more higher or the point is solid (`0x0807ACF2`-`0x0807AD12`) |
| Child parent link | child `+0x14` = spawner (`0x08089D20`) | child `+0x18` = spawner (`0x08074B10`) | child `+0x1C` = spawner (`0x080938BC`) | child `+0x18` = spawner (`0x0807AB7A`) |
| Child HP/MP | enemy table `+0x0C/+0x0E` (so Fuse enemystat applies) | same | same | same (`0x0807AB5E`, `0x0807AB6C`) |
| On despawn | decrements spawner count if spawner still alive and its id matches | same | same (Xanthus hyper mode patches a double decrement at `0x080937DE`) | state 1 decrements the spawner's count if its update is set and its id is 1 (`0x0807AA8C`-`0x0807AAAC`) |

Fuse's enemy rando treats exactly these as one swappable group: ids {1, 14, 20, 44, 57} may only become {14, 20,
57, n}, with params Ghost 3/60, Winged 2/1, Medusa 3/(2 or 3) (fuse-logic.md 8.1). Fuse has therefore already shown
that any of the three spawners can replace another in any room that had one. Graphics-wise all three are 1 VRAM slot
plus 1 palette.
The Zombie (a swarm kind since 2026-11-06) is in that group as a source only: Fuse never places one (its targets are
{14, 20, 57, n}; why is not recorded). Its children need a floor: in a boss arena the director's camera-centre record lands its spawner on the floor below, and
its loader (`FUN_0807B404`: graphics `0x081CBF8C`, palette `0x0820A62C` sub 0) has the Ghost loader's shape: 1 VRAM
slot plus 1 palette.

### 3.2 Swarm director (design, module `bs_swarm`, ours)

One entry in the shared DiamondSoul frame dispatcher (`0x08043104`, toolchain.md). It shares the boss-detection
and gating code with the room modifiers (room-modifiers.md 4: boss from the room list, fight bit, BossFlags, event
bits, input-lock stamp, warm-up). Proposal: factor that into a common `ds_bossctx` that both modules read.

```
per frame (after ds_bossctx updated this frame):
  cfg = swarm_cfg[ctx.bossBit]                    ; kind, maxAlive, delay, flags (per boss, ROM option block)
  if room changed: state = IDLE, status = 0
  if cfg.kind == 0 or not ctx.eligible: (if SPAWNED and ctx.defeated) -> STOP ; return
  IDLE, warm-up done:
      kind = cfg.kind resolved (random: patch-time choice, or per visit from a private LCG; never Rand 0x02000008)
      if no free room-palette entry and (pal,sub) of kind not resident   -> status = NO_PALETTE; state = OFF; return
      if free room slots < cfg.reserve + cfg.maxAlive + 1                -> wait (retry next frame)
      rec = {camX+120, camY+80, uid 0x3F, type 1, id(kind), byte7 0, varA = maxAlive, varB = param(kind)}
      Load_Entity(&rec); e = find(uid 0x3F, id)    ; e == 0 -> status = NO_VRAM_OR_SLOT; state = OFF
      state = SPAWNED; save e, e->update
  SPAWNED:
      if e->update != saved: state = OFF (the game removed it)
      free = count of empty room slots 0x1B..0x48
      e->varA (+0x30) = (free < cfg.reserve) ? current count : maxAlive   ; throttle, the spawner compares +0x18 < +0x30
      if ctx.defeated or fight bit cleared: STOP
  STOP: e->varA = 0; if cfg.flags & CLEAR: delete children (scan room slots for parent link == e, offset per kind)
        and e itself; state = OFF
```

Option values (per boss, switchable):

* `kind`: off, Ghost, Winged Skeleton, blue Medusa, yellow Medusa, or random from a mask.
* `maxAlive`: 1-4 (Fuse uses 2-3).
* `delay`: Ghost only, frames.
* `reserve`: minimum free room slots, default 12.
* `warm-up`: frames after the fight arms, default 120.
* `stopOnDefeat`: default on.
* `clearOnDefeat`: default on.

**Random:** resolve at patch time from the DiamondSoul RNG stream by default, so it is fixed per seed, race-fair
and printed in the spoiler log ("Great Armor: Medusa Heads x3"). "Per attempt" is a test option.

**Costs:**

* ROM: about 350 bytes of Thumb plus a 64-byte option block (4 bytes for each of the 16 BossFlags bits).
* RAM: 32 bytes. Proposed at `0x0203F200`; the DiamondSoul RAM block is `0x0203F000`-`0x0203F7FF` per
  free-space.json, and RM uses `0x0203F100`.
* Entity slots: 1 spawner plus `maxAlive` children.
* No vanilla code is changed.

**Why throttle var A instead of patching the spawner:** the three compare instructions above read `+0x30` every
frame, so writing it from the hook is enough to pause or resume spawning. It leaves the shared vanilla code
untouched, so Xanthus's hyper-mode fix at `0x080937DE` and Fuse's spawner swap stay compatible.

### 3.3 Per-boss verdict for swarms

| Boss | Verdict | Notes |
|---|---|---|
| Great Armor | **yes** (requested) | 1 palette used; boss graphics shared after create; fight bit set at create when var A != 0 (`0x0808A898`) so the warm-up and lock stamp gate the walk-in |
| Big Golem | **yes** (requested) | 2 palettes; parts are created in a loop at create (`0x080A8456`) and their graphics load result is not checked (`0x080A8482` passes a possibly negative slot to `LoadSprite`), so make sure the swarm never loads before the boss (code-driven spawn guarantees this) |
| Legion | **yes** (requested), watch slots | 2 palettes; Legion is many entities (create `0x0809C6BC` allocates a 28-byte buffer via `FUN_0806C2CC` (INFERRED: a heap allocator) and builds at least 5 parts through `FUN_0809E5A8`); long intro with 9 `SetInputOverride` calls (`FUN_0809DB00`) and a freeze flag (`0x0200A074`), so the fight-bit gate matters; start with `maxAlive` 2 and `reserve` 14 |
| Creaking Skull | yes (not requested) | first boss; avoid by default (early loadout) |
| Manticore | possible, with a side effect | one post-defeat room enemy type would fail to load (palette full); delete the swarm on defeat does not free its palette |
| Headhunter, Death, Balore | **no** | no free room palette (2.4); a Medusa swarm would show wrong colours, Ghost/Winged would delete themselves |
| Julius, Graham, Chaos | **no** | mid-fight graphics loads / transform; Chaos already has Double/Spiral/eyes and its own agents |

The swarm director should refuse kinds whose palette cannot be obtained (status `NO_PALETTE`), so a wrong
configuration degrades to "no swarm" instead of a visual glitch.

### 3.4 Interactions

* Fuse:
  * **boss shuffle**: the swarm is configured per boss, not per area, so it follows the boss. With shuffle, Legion
    may be the first dead-end boss reachable at level 1-2, so test early loadouts too (section 9);
  * **area/door rando**: none;
  * **enemy rando**: no effect inside boss rooms (vanilla boss rooms contain no common enemies), but Fuse's pickup
    reserve shares room slots;
  * **enemystat**: swarm enemies use the randomized table (a "+Atk Medusa" seed makes the swarm hit harder);
  * **GraphicsAllocFixes**: unaffected (1-slot enemy graphics, freed on room change; they never sit in slots that
    player attacks leak);
  * **palette rando**: recolours swarm enemies.
* QoL:
  * gear reset, BossLevels and all-bosses are unaffected (the swarm never touches BossFlags);
  * softcore auto-save on boss entry (`0x080108BE` hook, special cases for Balore's and Death's rooms in its code
    `0x08113E60`-`0x08113E78`): a death reloads the room and the swarm state resets on the room change.
* Room modifiers: they combine. Medusa petrification ends a bounce (room-modifiers.md 8.3), and wind pushes the
  player into Medusa streams. Test the requested combos (Great Armor and Big Golem: swarm + windy, swarm + bouncy).

---

## 4. Great Armor, Big Golem, Legion (swarm and/or windy/bouncy)

| | Great Armor | Big Golem | Legion |
|---|---|---|---|
| Enemy id / flag | 0x3C / `0x8000` (bit 15) | 0x45 / `0x1000` (bit 12) | 0x6C / `0x0020` (bit 5) |
| HP / ATK / DEF (vanilla) | 650 / 40 / 25 | 1200 / 55 / 15 | 5000 / 55 / 25 |
| Room | 2:15 Study `0x085134AC` | 3:19 Dance Hall `0x08514B48` | 7:37 Cemetery `0x0851BFD4` |
| Create / update | `0x0808A43C` (shared with Final Guard / Shadow Knight) / `0x0808A224` | `0x080A8328` / `0x080A8224` | `0x0809C6BC` / `0x0809C5E8` |
| Spawn | room record, byte7 0, var A 0x0F | room record, byte7 1 (loads at room entry) | room record, byte7 0 |
| Fight armed at | create (`0x0808A898`, only var A != 0) | `0x080A89C6` | update `0x0809C8C2`/`0x0809C8DE`, intro `0x0809DB9C` |
| Defeat | `Create_BossOrb` `0x0808E14C` | `Create_BossOrb` `0x080AC644` | `SpawnSoulForBoss` `0x0809D994`, `Create_BossOrb` `0x0809DA2C` |
| Approach | swarm director + room modifiers (`rm_config` mode byte for bit 15) | same (bit 12) | swarm director only (bit 5) |
| Feasibility | moderate | moderate | moderate |
| Risks | first boss of Study; with boss shuffle it can be a late boss (fine) or the swarm meets an early player | parts graphics load unchecked (above); wind + golem punches | entity count; intro locks; Legion's soft corpse shell plus Medusa heads can hide projectiles |

**"Random swarm and windy/bouncy" semantics (proposal):**

* The swarm kind is random among those enabled in the per-boss mask.
* Windy or bouncy is chosen by the room-modifier mode byte (`RM_M_WINDY | RM_M_BOUNCY | RM_M_PICK_ONE`,
  room-modifiers.md 7.2).
* Both are fixed per seed by default.
* The UI shows four switches per boss: swarm kind mask, swarm count, windy, bouncy (both checked plus "pick one"
  means random). This keeps every component testable on its own.

**Test plan (each of the three):**

1. Gym to the boss with the reference loadout (test-strategy.md 1.4).
2. Run `ds-vram-watch.lua`. Before the fight, note the free palettes (expected: Great Armor 3, Big Golem 2,
   Legion 2) and free VRAM slots.
3. Fight with swarm only, then with swarm + windy, then with swarm + bouncy.
4. Confirm each of these:
   * no swarm before the fight arms;
   * children never exceed `maxAlive`;
   * room slots stay at least `reserve` free;
   * the swarm stops and clears at the defeat;
   * the orb and soul appear;
   * the doors open;
   * the next room is normal.
5. Log attempts with `ds-boss-test.lua`.
6. Repeat once with Fuse `enemy=RandomNoLimit` (pickup reserve) and once with `enemystat=Random`.

### 4.1 Entity graphs of the four bosses that are also common enemies (VERIFIED 2026-10-20, for the speed roll)

Creaking Skull, Manticore, Great Armor and Big Golem take their type's speed roll in their boss fight too
(DIAMONDSOUL.md section 3). Every room entity of the four fights was recorded every frame from the gym's door to 400
frames after the kill (vanilla map, gym build, stage loadout; scratch script `explore.mjs`), and the part updates were
read in the clean ROM:

| Boss | Its own entity (enemy table update, var A != 0) | Parts with the boss's id (other update, var A 0) | Other entities |
|---|---|---|---|
| Creaking Skull 0x21 | `0x08095321`, var A 1, 240 HP | `0x0809808D` (up to 13, HP 0): bone segments; each reads its joint from the boss's table (boss `+0x1C`, then its own index `+0x20`) and copies the boss's position plus that joint every update, angle from the neighbouring joint | `0x080989DD` (id 0, HP 0, short-lived) |
| Manticore 0x36 | `0x08072769`, var A 1, 440 HP | `0x08073215` (1, HP 1): copies the boss's position every update (`+0x14` = the boss) and picks its hit box from the boss's animation frame (`FUN_08073568` reads the boss's `+0x6D` / `+0x6E`); `0x080733D5` (6, HP 0): the tail, a chain the first segment updates itself (`+0x1D` = updated this frame), every segment at the boss's position | `0x0807309D`, `0x08073C3D` (id 0, HP 0: the breath) |
| Great Armor 0x3C | `0x0808A225`, var A 0x0F, 650 HP | `0x0808E165` (up to 14, HP 0): body pieces, the same scheme as Creaking Skull's bones (the boss's joint table) | none |
| Big Golem 0x45 | `0x080A8225`, var A 1, 1200 HP | `0x080AC6E9` (up to 14, HP 0): body pieces, the same scheme | none |

* The parts are followers: they never move or animate on their own, so a part entity needs no speed class of its
  own (with only the boss entity sped they stay attached; the emulator shows the boss's animation clock at x1.20-1.25 /
  x0.47-0.54 and the fights complete). The speed module gives these four types' classes to their typed entities only (its
  class flag 0x40 keeps them out of the companion and room-wide rules). Projectiles and the breath keep their own
  speed, as for every rolled common enemy (more of them, at their normal speed).
* Soma hits Great Armor through his body pieces (id 0x3C, var A 0): the name popup is the type's string 605 + id,
  as for the other three.
* Timeline at the door (all four): the fight bit is set when Soma enters; GlobalFlags `0x80` (entities frozen) for
  about 190 frames; **one frame with the gate open** (fight bit, no `0x281`, no input stamp); then the door's walk-in
  forces input for about 67 frames while the door closes (states 10 -> 11 -> 20). The speed module therefore waits
  for 3 open frames in a row before these bosses change.
* The death: the killing hit takes the boss's HP to 0 or below; in that frame's update it enters state 2 and calls
  `Create_BossOrb` (BossFlags bit, fight bit off, the QoL gear reset in its epilogue, one heal orb, particle slot,
  update `0x080D6B0D`); state 2 lasts 100 game frames (Creaking Skull), 99 (Manticore), 313 (Great Armor) and 118 (Big
  Golem; in one exploration run, killed elsewhere in the room, over 400), at HP <= 0 (the module never changes an entity at
  HP 0). After the kill the doors open (states 21, 22).
* Waiting states before the fight proper: Great Armor loads when the camera reaches him and stands in state 0:20
  until Soma comes near (then 0:21, 0:22, his fight states); Big Golem and Manticore wait in 0:0 until Soma is near.
  These run with the fight bit set and no event or forced input, so the roll applies there (it only makes them check
  Soma's distance more or less often).

### 4.2 Legion's corpses and laser arms (VERIFIED 2026-10-21, for "Legion: tough corpses, early lasers")

Clean ROM disassembly plus headless mGBA 0.10.5 runs (gym to Legion, mid loadout, god mode, a bot hitting the shell;
scratch probe, then `tools/emu/scripts/legionCorpses-smoke.mjs`).

| Thing | Where | What |
|---|---|---|
| Legion's entities | room slots | main `0x0809C5E9` (5000 HP, his data block at `+0x14`), four shell pieces `0x0809E889` (each its own HP, from the enemy table; state 10 = broken), ten decorative parts `0x0809FE79` (HP 0); particle `0x0809E0C1` (up to 8, the shell's moving bits) |
| Corpse (the "little man") | particle slots `0x49`-`0xCF`, update `0x0809F411`, create `FUN_0809F304` | HP `movs r0,#200; strh r0,[r4,#0x34]` at `0x0809F3CA`; parent = Legion's main entity (`+0x10`); death (state 10) at `0x0809F61C`; the counter decrement at `0x0809F6B4` |
| Corpse drop | the shell piece's on-damaged code (`0x0809EF48`), only when the hit leaves the piece alive | `Rand & 0x3F <= 15` (16 / 64) at `0x0809EFC2`-`0x0809EFCC`; cap: the counter `[[main+0x14]+0x1C]` must be `<= 3` (`cmp r0,#3` at `0x0809EFD2`), then +1. Two call sites of the create (`0x0809F062`, `0x0809F0B2`), position random around the piece |
| Laser arms | Legion's main update `FUN_0809C994` | three arms, each six bead segments (room entities, update `0x0809F855`, created by `FUN_0809F764`) plus bead projectiles (particles `0x0809FFED`, `0x0809FED1`); created once each under its flag in `+0x22` (8 / 0x10 / 0x20). Arm 1 when the low nibble of `+0x1A` (one bit per broken piece) is not 0 (`0x0809CD54`); arms 2 and 3 only when it is 0xF (`cmp r0,#15; bne` at `0x0809CE0C`, `0x0809CEC0`) |
| Sprites | OAM | unused entries are left at y 0 (not hidden): count the non-zero ones. 30 to 60 of 128 in use in every scenario below |

Lag frames (emulated frames the frame counter `0x02000000` did not advance) per 3600 frames of the bot hitting the
shell, corpses at their cap most of the time (HP 400, the drop chance at 100 % for the stress rows):

| Build | Phase | Cap 4 | Cap 5 | Cap 6 | Cap 8 |
|---|---|---|---|---|---|
| vanilla + gym, stress | shell whole | 0 / 0 / 0 | 3 / 1 / 1 | 5 / 3 / 2 | 15 / 13 / 6 |
| vanilla + gym, 16 / 64 | shell whole | 0 / 0 | 0 / 0 | 1 / 1 | 4 / 9 |
| vanilla + gym, 16 / 64 | one piece broken, one arm (the game) | 0 / 0 | 0 / 0 | 0 / 0 | - |
| vanilla + gym, 16 / 64 | one piece broken, three arms | 20 / 1 | 90 / 1 | 126 / 5 | 518 / 54 |
| DiamondSoul ruleset, 16 / 64 | shell whole | 0 / 0 | 3 / 6 | 8 / 8 | - |
| DiamondSoul ruleset, 16 / 64 | one piece broken, one arm | 2 / 5 | 6 / 5 | 25 / 22 | - |
| DiamondSoul ruleset, 16 / 64, HP 500 | one piece broken, three arms | 263 / 235 / 251 | - | - | - |

The game's own final phase (all pieces gone, three arms, no corpses): 0 lag. Three arms with the cap lowered to 3 or
2 on the vanilla build: 1 to 4. Two arms early (arm 2 only): 24-37 per 3600 on the ruleset at cap 4. The DiamondSoul
ruleset's own per-frame hooks are what push the three-arm phase into lag.

---

## 5. Double bosses

### 5.1 Common mechanism (design)

1. **Second instance:** on the first eligible frame in the boss room, `ds_spawn` a record with the boss id, var A as
   in the room (1, or 0x0F for Great Armor), uid 0x3E, and a mirrored X. Graphics and palettes are the same
   pointer/sub pairs, so they are shared (2.3 a/b): **no extra VRAM or palette is needed for any boss**.
   Entity, particle and affine use doubles.
2. **"Last one standing" gate:** a DiamondSoul hook at the entry of `Create_BossOrb` and of `SpawnSoulForBoss`.
   If double mode is active for this boss bit and another instance is alive (scan room slots for
   `+0 == table.update && +0x36 == id && HP > 0`; the dying one already has HP <= 0. INFERRED: that the dying instance
   keeps HP <= 0 and its table update pointer until it calls `Create_BossOrb`; verify per boss), return to the caller without
   doing anything. Otherwise run the original. This keeps:
   * the fight bit armed;
   * BossFlags clear, so the inside doors stay shut;
   * the QoL gear reset and Fuse BossLevels (both in `Create_BossOrb`'s epilogue) until the last kill;
   * one soul drop and one heal orb in total.
3. **Hook form** (both sites are free in taken-hooks.json; the knowledge base proposes `createBossOrb`
   `0x080D6EF8` as a candidate for "different starting weapon at every boss kill" too, so the two mods must share one
   gate):
   * `Create_BossOrb` starts `push {r4-r7,lr}; mov r7,r10; mov r6,r9; mov r5,r8` (VERIFIED). Replace the 4 bytes at
     `0x080D6EFA` with `bl tramp`. `tramp` is in the BL-reachable pool `0x08107000`-`0x081075BF` (free-space.json
     `blTrampolines`) and is `ldr r4,=gate|1; bx r4`; r4 is already saved by the push.
   * The gate sees r0-r3 unchanged and lr = `0x080D6EFF`. "Skip" is `pop {r4-r7}; pop {r1}; movs r0,#0; bx r1`,
     which returns straight to the boss with a NULL result. "Continue" re-executes `mov r7,r10; mov r6,r9` and does
     `bx lr`.
   * The gate must preserve r0-r3 and r8-r10.
   * `SpawnSoulForBoss` (`push {r4-r7,lr}; sub sp,#4; movs r7,r3`) uses the same pattern at `0x080D730A`; "continue"
     re-executes `sub sp,#4; movs r7,r3`.
4. **Configuration:** per boss: off/on, X position of the copy, HP percentage of each instance (the copy's HP is
   written after spawn), and whether the copy is delayed until the first instance drops below a threshold.

Bosses whose defeat does not go through `Create_BossOrb` (Julius, Graham) cannot use this gate (section 8 handles
Julius).

### 5.2 Double Headhunter

| Item | Value |
|---|---|
| Id / flag / HP | 0x6A / `0x0010` (bit 4) / 700 HP, ATK 30, DEF 40 |
| Room | 4:11 Inner Quarters `0x08516200`; entered through forced-entry doors (`O04` at x 88 / 424); Fuse boss shuffle moves which doors lead here, not the room |
| Code | create `0x08081C10` (graphics loader `FUN_08083A40`: 8-slot type-3 graphics, all 4 room palettes), update `0x08081B10`, intro `FUN_08082EA0` (`SetInputOverride` `0x08082F94`, `0x08082FC4`), fight start at create `0x08081E7C`-`0x08081E92` (current boss, fight bit, `PlaySong2(0x10)`), death `FUN_08083860` |
| Shared state | fight bit, BossFlags, `0x02013220`, event bits `0x02000348`, IWRAM `0x03002CB0` bit 0x400 (cleared at the first death: INFERRED BG2 off) |
| Create side effects | builds 3 helper entities (update `0x08083FD1`) at fixed room positions relative to the camera (`0x08081D0C`-`0x08081E16`): a second create builds a second set at the same positions (INFERRED: duplicated scenery/attack helpers) |
| Particles/affine | many projectile types in particle slots (14 `GetEntitySlot(0x49,0xCF,...)` sites) and 6 affine allocations: doubling them is the main load |
| Approach | 5.1, copy at x = 208 (mirror of 304 about the room centre 256), y 192, uid 0x3E, var A 1; copy HP default 70 % |
| Feasibility | **hard**: everything shares cleanly, but behaviour with two instances (helpers, music restarts, BG2 bit at the first death, intro walk) is unknown |
| Risks | particle/affine exhaustion (graceful: missing projectiles); visual glitch after the first death (BG2); two instances may stack on the same spot (their AI is position-relative) |
| Test plan | gym to Headhunter; with the resource monitor watch particles (max 135) and affine (max 32) during both instances' multi-head attacks; kill one, then confirm no orb or soul appears, the doors stay shut, the music continues and the background is intact; kill the second, then confirm exactly one orb and one soul, the doors open and BossFlags bit 4 is set; repeat with QoL softcore (death and reload in the room) |

### 5.3 Double Balore (and the fallback: windy/bouncy)

| Item | Value |
|---|---|
| Id / flag / HP | 0x6D / `0x0040` (bit 6) / 4000 HP, ATK 65, DEF 60 |
| Room | 8:1 The Arena `0x0851E528`, record (256,128) var A 1, event object `O20` (event 0x0A) |
| Spawn chain | `BaloreCreate` `0x080B5C38`: with var A != 0 and flag clear it **sets the fight bit at room load** (`0x080B5C64`) and runs `BaloreInitRelated` `0x080B67A8` (intro, 8-slot graphics `0x0811940C`). `BaloreCutscene` `0x080B6880` later frees those graphics (`0x080B6A3A`) and creates the real Balore with `GetRoomEntitySlot(BaloreUpdate 0x080B5DC1)` (`0x080B6A40`). With var A = 0 the create loads the fight graphics (`FUN_080B45C0`) and builds 3 parts (`0x080B41E1`, `0x080B4371`, `0x080B44C5`) that copy the parent's position and keep it at `+0x18` |
| Shared state | fight bit, BossFlags, `0x02013220`, palette-fade level `0x02012FE4`, Chronomage time stop read |
| Approach if attempted | after the cutscene has created the real Balore, `ds_spawn` a var A 0 copy at a mirrored X, then use the 5.1 gate |
| Feasibility | **very hard / risky**: Balore is a screen-sized multi-part body anchored on the room centre. Two would overlap, and whether his parts support a horizontal flip is unknown. His intro is the only creator of the real body. Uses many affine matrices (hands, bats) |
| Recommendation | use the user's fallback now: **windy or bouncy for Balore** (room-modifiers.md, already prototyped; note Balore arms the fight bit at room load, which that design handles with its warm-up and lock stamp). Keep "Double Balore" as an experimental switch for later emulator exploration |
| Update (2026-10-19) | Researched in docs/re/diamond/double-balore.md (emulator): a second Balore at once crashes the game when his first hand appears (room palettes full, `LoadPalette`'s -1 unchecked); two at once need five workarounds. Built as a **second round** instead (`doubleBalore`, double-balore.md 10). Corrections to this section (double-balore.md 8): his death is **state 4** (substates 0-6, rewards at the end of 6), state 5 is an idle of the `[0x0200008E] & 0x40` mode; the face is two sprites (left half + h-flipped right half), so mirroring works; the palette-fade level `0x02012FE4` and the 2.4 / 2.5 resources at `0x080B6B80`+ are the Chronomage's |
| Test plan (experimental) | gym; after the intro, spawn the copy; watch affine (32) and particles; check that both bodies take damage and their lasers, punches and bats work; check the single orb and the doors |


### 5.4 Headhunter's three forms at once (VERIFIED 2026-11-07, for "Headhunter: all forms at once", `headhunterForms`)

Her form is the s8 at entity `+0x18`: 0 until her intro ends, then **1** (the lady), **2** (the flying hag) and **3**
(the lizard). (aos-kb.md said "1, 2, 0"; the ROM writes 1 at `0x08081FDA`, 2 at `0x080822DE` and 3 at `0x0808264A`,
and the emulator shows 3 in the last form.) Her AI `FUN_08081EBC` (state 0) is a 52-way switch on the substate
(`+0x0B`, table `0x08081EF0`): 0 her intro (`FUN_08082EA0`; when it reports done, substate 1 with a 100-frame wait,
form 1 and animation 0x18), 1-5 form 1, 6-9 the change into form 2 (9 sets form 2), 10-12 (and state 1, 13-15) form 2,
20-22 the change into form 3 (22 sets form 3), 23-33 and 40-51 form 3. State 2 is her death `FUN_08083860`
(substates 0-4: knocked up, falls to y 192, animation 0x13 for 90 frames, 90 frames of BG2 flicker, then the event bit,
current boss 0, `+0x59 |= 8`, BG2 off, `SpawnSoulForBoss`, `Create_BossOrb`).

Her damage handler `FUN_08083AC4` (called by her hurtbox parts' callbacks `0x08086310`, `0x080863AC`,
`0x08086492`, which first compute the damage): HP -= damage; at HP <= 0 it loads her form (`0x08083AE2`: `movs
r0,#0x18; ldrsb r0,[r4,r0]`) and
* form 1: `InitializeEnemyFromDNA` (HP, `+0x2E`, attack `+0x3C`, defence `+0x3D` from the enemy table), sound 0x1C5,
  attack + 20 while `[0x020004CC] & 3`, animation 0x19, `SpriteAnimate`, her head flies off (`FUN_08084760(ent,
  +-0xE0000, 0xFFD70000, 0)`: a particle with that velocity, the sign by `+0x58 & 0x40`), state 0, substate 6;
* form 2: the same without the animation and the head, sound 0x1D3, state 0, substate 20;
* any other form: `EnemyCheckDrops` (her EXP), then from `0x08083BA6` sound 0x1C0, `+0x5A` palette bits, `+0x0D = 0`,
  state 2, substate 0 (her death).
At HP > 0 it only rolls hit sounds. The registers r1-r3 are dead at `0x08083AE2` and r6 is 0, so a BL there can return
a form, or jump to `0x08083BA6` to skip `EnemyCheckDrops`.

Emulator probes (a Double Headhunter build, the copy written through RAM, scratch scripts):
* the copy put into substate 6 without the handler's animation still changes into form 2, but waits about 280 frames
  in substate 7 (it waits for the animation 0x19 to end); with the animation, as in the game, about 60;
* the copy put into substate 20 with form 2, straight from the lady: a white flash, then the lizard (form 3 at about
  110 frames), its AI runs normally;
* a form-1 Headhunter put straight into state 2: her normal death (explosions, the shelf flicker), deleted after about
  170 frames. Her death does not depend on her form.

So the mod: at her intro's end (`0x08081FD8`, the two instructions that set form 1) two copies are made in the same
frame and started as the handler starts a form change (the form-2 copy with animation, head and sound; the form-3
copy with form 2 and substate 20); at `0x08083AE2` every Headhunter of such a fight gets the death path, with
`EnemyCheckDrops` only for the last one up. The game frame that makes two Headhunters (two creates, three helpers
each) takes 6 to 8 frames. Two copies and the original use at most 18 of 46 room slots, 77 of 135 particle slots and 12
of 32 affine matrices in the runs (EMULATOR-TESTS.md 9f). After her intro Soma stands at x 213 (in from the left) or
298 (from the right), she at 304.

**Her head helpers** (VERIFIED in the emulator, 2026-11-07, after the site owner's play-test found two copies frozen).
Her create builds three helper entities (update `0x08083FD1`; `+0x14` = her, `+0x20` = type 0, 1, 2). The helper of
type t waits until her form byte is t + 1, then runs once, bumps her substate at its end (code at `0x0808463C`: form
1: 1 -> 2 after the intro; form 2: the wait in substate 9 -> 10; form 3: the wait in substate 23 -> 24) and deletes
itself (`DeleteEntity` at `0x08084740`). Her AI has empty substates (13-19, 34-39, 44-49 of state 0: the switch at
`FUN_08081EBC` exits at `0x08082E92` without changing anything). A copy started past a form keeps that form's helper:
in the first build the hag's form-1 helper ended her wait in substate 9 early and her own form-2 helper then pushed her
from 12 into substate 13, where she stood for good. Deleting the helpers of the skipped forms right after the copy's
create fixes it; the lady herself lives in state 0 substate 3 (its step `+0x0C` toggling 0 / 1 while she walks and
throws), as both ladies of Double Headhunter do.

**Her graphics are paged** (VERIFIED in the emulator, 2026-11-07, after the same play-test found the hag garbled).
Gfx entry `0x08118F00` = `03 04 04 02` (kind 3 = paged, four pages, 4 units a page; the last byte 2, her slot has two sub-slots), each page an LZ77
stream (descriptor `01 04 10 10` + pointer) that the game unpacks once into its page cache (table at RAM base +
`0x25468`: `+4 + 4 * page`, each page a 4-byte header, 0 = tiles as they are, and 8 KiB of tiles). In her fight her
VRAM slot is 4 (OBJ units 4-11; 0-3 the common particles, 12-13 free, 14 and 15 other shared graphics): sub-slot 0
(units 4-7) always holds page 0, sub-slot 1 (units 8-11) one of pages 1-3. Her gfx record (RAM base + `0xFEC4` + 20 *
i: `+4` VRAM slot, `+8` kind 2 = pages from the cache, `+0xA` 4 units a sub-slot, `+0xC + sub` the page a sub-slot
holds, `+0x10` the entry). `FUN_0803EEFC` (a sprite of animation mode 2 setting a new frame) compares the page the
frame needs with `FUN_0803B840(vslot, 1)` and, when they differ, calls `FUN_0803AA20(vslot, 1, page, 1)` (BL at
`0x0803EFE2`, the only caller for sub-slot 1; `0x0803EEEE` the one for sub-slot 0): it notes the page in the record and
`FUN_0803A8C8` queues the copy for the VBlank (`FUN_080016D0(bytes, src, dst)`, the copy list at `0x03002CB0 + 0x808`):
per unit 4 copies of 0x200 bytes to OBJ VRAM rows 0x400 apart (VRAM mode `[base + 0x12FEC]` = 1 in her fight: 2D
tiles, the unit's first tile from the table `0x080E2B04`, `FUN_0803D8B4`). So a page is 16 x 16 tiles and unit u its
pixel rows 32u..32u+31. A frame part (12 bytes) has its offset at +0 / +1, its rows on the page at +4 (x) / +5 (y), its
size at +6 / +7 (pixels), shape | size << 4 at +8 and its page at +9. Her sprite data (`0x0821C190`, 109 frames, shared
by the forms and their projectiles): the lady draws from page 0 (page 3 in some attacks), the hag and her throws from
page 1, the lizard and her fire from page 2; many frames use one or two units of their page. Only one swap page fits:
with all three up two swap pages are wanted in 91 % of the frames, and since each sprite only reloads the page when its
own frame changes, the others draw from the wrong tiles in between (up to 1033 of 1154 frames had a garbled body).
The module's fix (design 3.17, the unit multiplexer): the units of sub-slot 1 each hold the page their sprites need,
two pages that want one unit take turns, the game's own loads of her slot wait meanwhile. The cost is the copying: a
whole 8 KiB page a turn lagged 121 frames in 1200 with Soma idle (23 garbled); a scratch build that copied a quarter of
each page lagged 36 and one that copied nothing 35; per unit 106, every second frame 62.

---

## 6. Hard-mode Death (extra mini scythes)

| Item | Value |
|---|---|
| Id / flag / HP | 0x6B / `0x0002` (bit 1) / 4444 HP, ATK 50, DEF 20 |
| Room | 6:7 Clock Tower `0x08518838` (intro: event + `FUN_080BE414` with `SetInputOverride` `0x080BE5EA`; room-modifiers.md 3.1) |
| Code | create `0x080BF2E8`, update `0x080BF5FC` dispatching on state `+0xA` through the table at `0x080BF618` (state 0 `FUN_080BE414` intro, 1 `FUN_080BE608`, 2 `FUN_080BE984`, 3 `FUN_080BEB50`, 4 `FUN_080BEC84`, 5 `FUN_080BEF04`, 6 `FUN_080BF108`, 7 `FUN_080BF178`) |
| Hard-mode branch (VERIFIED) | `FUN_080BE608` tail: `+0x0D += 1` (`0x080BE918`-`0x080BE91C`); `GameMode 0x020000A1 & 0xF0` (`0x080BE922`) chooses `movs r0,#0x7F` (`0x080BE92E`, normal) or `movs r0,#0x3F` (`0x080BE93C`, hard); `(counter & mask) == 0` spawns `GetRoomEntitySlot(0x080BDAF1)` (`0x080BE946`) and stores Death's slot in the child's `+0x14` (`0x080BE950`). This is the **only** boss AI read of the hard-mode nibble (aos-kb.md 9) |
| The spawned entity (VERIFIED behaviour; "mini scythe" INFERRED from it) | update `0x080BDAF0`: loads Death's graphics/palette 0 (shared) and one affine matrix (deletes itself if none, `0x080BDB5A`); HP 1; damage = Death's ATK x 7 / 10 (`0x080BDB68`-`0x080BDB7C`); appears at a random screen position (x 64..191, y 16..143), aims at the player (`FUN_080D811C`), accelerates (`+0x20 += 0x800`), rotates, breaks when hit or when Death sets bit 0 of its `+0x14` (`0x080BDCF8`-`0x080BDD04`), and is deleted off screen (`0x080BDD34`) |
| Approach | write both immediates from the DiamondSoul option: "Hard" = 0x3F (vanilla hard mode), "Harder" = 0x1F, "Hardest" = 0x0F; the hard-mode immediate is min(option, 0x3F) so a hard-mode save never gets easier. **No code, no RAM, no hook.** Global hard mode is not used (it would also change player damage, drops and pickups: aos-kb.md 9) |
| Sites | `0x080BE92E`, `0x080BE93C` (2 bytes each); not written by Fuse or the QoL (taken-hooks candidate `deathHardModeMask`) |
| Built | `tools/re/diamond/proto/boss_death_sickles_testrom.asm` refuses non-vanilla bytes at both sites; output with mask 0x3F differs from the clean ROM in exactly 1 byte (`0x080BE92E` 7F -> 3F; VERIFIED by byte diff and disassembly) |
| Interactions | Fuse `enemystat` raises Death's ATK and so the sickle damage; Death already holds all 4 room palettes (2.4), so no swarm here; sickles use room slots and affine matrices and fail gracefully when out; with room modifiers, wind pushes into sickles |
| Feasibility | **straightforward** |
| Risks | "Hard" (0x3F) is vanilla hard-mode behaviour and has been beaten by people on hard mode (INFERRED human-beatable; DiamondSoul applies it without hard mode's damage multipliers, so it is easier than vanilla hard mode). 0x1F/0x0F are new: lag and affine exhaustion are possible but graceful |
| Test plan | build three test ROMs (0x3F, 0x1F, 0x0F); gym to Death with the mid loadout; watch affine and room slots in the resource monitor while Death is in its first form; count the sickles per 10 s (expected about 9 at 0x3F, 19 at 0x1F); 5 attempts each; the default goes to the hardest value with at least 1 win in 5 |

### 6.1 Death's two forms (2026-10-20; for "Death phase 2: double" and "+25% speed")

Researched by disassembly (`rom-query.mjs`, the clean ROM) and in the headless emulator (gym to Death, mid loadout,
the bot hitting him, every room entity sampled each frame; scratch scripts, then `tools/emu/scripts/deathPhase2-smoke.mjs`).
Everything in this table is VERIFIED in the emulator unless marked INFERRED.

| Item | Value |
|---|---|
| One body for the whole fight | Death's body entity (update `0x080BF5FD`, id 0x6B, the room record's uid 3) runs every phase; the update dispatches on `+0x0A` (table `0x080BF618`): 0 intro (`FUN_080BE414`), **1 first form** (`FUN_080BE608`: the pale ghost, sickles, his +0x0D counts one per update), **2 transformation** (`FUN_080BE984`), **3-6 second form** (3 `FUN_080BEB50` hover after Soma, `+0x0D` one per update in substate 1, every 32 counts a `Rand` picks 4 / 5 / 6; 4 `FUN_080BEC84` dash with after-images, 5 `FUN_080BEF04`, 6 `FUN_080BF108` scythe throw), **7 death** (`FUN_080BF178`), 8 the `[0x0200008E] & 0x40` mode (only animates) |
| HP | His create (`0x080BF2E8`) runs `InitializeEnemyFromDNA` and then **stores 2444 itself** (`ldr r0,=0x98C` at `0x080BF460`, literal `0x080BF49C`). The enemy table's 4444 (= 2000 + 2444), which Fuse's stat randomizer rolls, is therefore never his HP (ATK / DEF still come from the table). His first-form body stores **2000** itself (`0x080BD3F6`) |
| First form | The body is not hurt (his HP stays 2444); a separate first-form body (update `0x080BD359`, made by his create, `+0x14` = his slot, copies id 0x6B, on-damaged `0x080BF505`) takes the hits, with parts `0x080BCECD` (x3), `0x080BD2D1`, `0x080BD20D`; at 1199 HP or less it sets his `+0x14` bit 0x40; within 2 frames of its death he enters state 2 (state 1 leaves on his `+0x14` bit 0 at `0x080BE95E`; which code sets it is INFERRED: the dying first-form body) |
| Transformation (state 2) | substate 0: timer 64; substate 1: flies for 64 frames toward room x 160, screen y 96 (`FUN_08068CDC`); substate 2: `+0x5A &= ~6`, animation 6, sound 0x121; at animation frame 0x30 (`+0x6E`) it makes the **two scythe ends** (update `0x080BC82D`, `GetRoomEntitySlot` at `0x080BEAB8` / `0x080BEAE4`; `+0x14` = his slot, the second one `+0x15` = the first one's slot, `+0x16` = 1); at the animation's end: animation 7, state 3, `+0x72 &= ~4` (his body can now be hurt). 398 frames from state 2 to state 3 in every run |
| Second form entities | the body (states 3-6), his two scythe ends (one affine matrix each, `LoadEnemyGfxPalSprite(.., 0x08119498, 0x0820BC1C, row 1)`, states 1-8 while he fights: 3 hold, 4 / 5 swing, 6-7 the thrown scythe `FUN_080BC390` bouncing off walls with the looping sound 0x105; they spawn blue sparkles every other update; 9 / 10 fly away after his death and call `FUN_08034498(0)`, "current boss" = 0), his sprite overlay (update `0x080BC299`, made by his create, follows him, hides in his state 4, deletes itself in his state 7). No other projectile: his attacks are the body and the scythe |
| Resources | graphics `0x08119498` (type 2, 8 slots) shared by body, overlay, scythe; room palettes `0x0820BC1C` row 0 (body, at create), row 2 (first-form part), row 1 (scythe, at the transformation), row 3 (reward sphere at his death, after `FUN_08068340(pal, 2)` frees row 2): never more than 3 entries at once in the fight. Affine: kind-1 range [8, 32); the second form uses 2. Room slots: at most 12-17 |
| Death (state 7) | On the killing hit his on-damaged callback (`0x080BF4AD`): `EnemyCheckDrops` (EXP, drops), `FUN_080D6450` (the white kill flash), state 7. Substate 1 waits 64 frames, then (unless GlobalFlags & 0x10) fades BG and FG to white, makes 4 debris (`0x080BE219`) and the **reward sphere** (`0x080BDFC5`, `+0x14` = his slot), hides; substate 2 waits 16 frames, substate 3: clears the fades, the update returns 1 and the body is deleted |
| Reward sphere (`0x080BDFC5`) | state 0: frees palette row 2, loads row 3 and an affine matrix, at room (256,128); state 1: grows 64 frames; **state 2: waits 96 frames, then `SpawnSoulForBoss(x, y, 0x6B, 1)` (`0x080BE0D4`) and `Create_BossOrb(x, 32, 1, 0x60)` (`0x080BE0E6`)**; state 3: shrinks and is deleted. So Death's rewards come about 225 frames after his killing hit, from this entity, not from his body |
| A second second-form Death | `Load_Entity` of a record (id 0x6B, var A **0**: no intro, no BossFlags check, state 1, `PlaySong2(0x10)` = the song already playing) gives a body with its own overlay and first-form body. Deleting that first-form body before it runs (it is still in its set-up state 0 in the frame of the spawn: the frame hook runs before the room entities) and putting the body straight into state 2 substate 2 (`+0x5A &= ~6`, `EntityChangeAnimation(.., 6, 2, 0)`) makes it transform where it stands and make its own scythe; it shares every graphic and palette pair with the first (no new entry). Its create makes it the current boss: set back to the first. `deathPhase2Double` (src-asm/diamond/deathPhase2) |
| One orb and one soul for two | Each Death's rewards come from his sphere's state 2. A sphere that reaches state 2 while another Death fights (HP > 0), another dying Death has not made his sphere (state 7 substate < 2) or another sphere is at or before state 2, is put into state 3 (shrink): no soul, no orb, no BossFlags, the fight bit stays on. No vanilla site is needed (the `Create_BossOrb` / `SpawnSoulForBoss` gate sites belong to Double Headhunter) |
| +speed | The body's `+0x0D` in state 3 / substate 1 and a scythe end's `+0x0B` (while drawn) count one per update: an extra run of their update functions from the frame hook on 2 of 8 frames gives exactly 1.25 per game frame (`deathPhase2Speed`) |
| Graphics (paged; 2026-10-20, review finding DP2-DOUBLE-PAGED-GFX) | gfx entry `0x08119498` = `02 04 04 02`: type 2, four 8 KiB pages (`0x081EC204`, `0x081EE208`, `0x081F020C`, `0x081F2210`, 4-byte headers), two resident: VRAM slot 4 (8 units) = sub-slot 0 (always page 0: the scythe ends, the overlay, his idle frames) and sub-slot 1 (pages 1-3). His sprite runs animation mode 2 (`FUN_0803EEFC`): when his frame (+0x65) changes it takes the page of the frame's first part whose byte +9 is not 0 and queues it into sub-slot 1 (`FUN_0803B840(vslot, 1)` = held page, `FUN_0803AA20(vslot, 1, page, 1)`). His draw callback is `GenericSpriteDraw` (`0x0803B9D1`), as for his dash afterimages (`0x08045749`, parent +0x18, made only by his intro `FUN_080BE414` and his dash `FUN_080BEC84`, state 4). A second Death shares the slot: frames on different swap pages drew one Death from the other's tiles (4 % of the second-form frames; the game itself draws stale afterimages from the wrong page now and then). `deathPhase2Double` multiplexes sub-slot 1 (death_phase2.asm, header "GRAPHICS"; `tools/emu/scripts/deathPhase2-gfx.mjs`: 0 garbled frames) |
| Open | INFERRED: GlobalFlags bit 0x10 (skips his death's white fade and the kill flash); the looping scythe sound 0x105 is one channel for both Deaths (one stopping it cuts the other's) |


### 6.2 Sickles in the second form (research 2026-10-22; implemented the same day as `deathPhase2Sickles`)

The user's idea: keep the homing sickles of his first form coming in his second form, instead of Death phase 2:
double / +speed. Headless mGBA 0.10.5, gym to Death (mid loadout, god mode, a bot fighting), the first-form body set
to 1 HP to reach the second form; sickles spawned exactly as `0x080BE944`-`0x080BE95C` does (GetRoomEntitySlot of
`0x080BDAF1`, Death's slot in the child's `+0x14`, `+0x59 |= 2`) every N frames while he is in states 3-6 (scratch
probe; nothing in the project).

| Finding | Detail |
|---|---|
| Spawning works | the sickle's create loads his graphics `0x08119498`, palette row 0 (both resident in the second form) and one affine matrix; no spawn was refused at any rate (room slots at most 21 of 46, sickles at most 13) |
| They break at once as the game stands | the sickle breaks (state 3) whenever bit 0 of Death's `+0x14` is set (`0x080BDCF8`). The dying first-form body sets that bit (`0x080BDACC`) and nothing clears it: his `+0x14` is odd all through the second form (0x61, 0x63, 0x6B, 0x73 seen). A second-form sickle fades in and aims (state 1, about 30 frames), then breaks as it would start to fly. Only two places read the bit: the sickle and his first-form state (`0x080BE95E`); none of his second-form code does. Clearing it when he enters state 3 (and setting it again in state 7, so live sickles break with him) makes them fly and home as in his first form (median life 100-115 frames) |
| Graphics: wrong tiles | his graphics are paged (6.1): the flying sickle's frames are not on the always-resident page 0, so in the second form they draw from whatever page his own animation put into sub-slot 1: pieces of his pink robe or dark shapes instead of the scythe in roughly 8-27 % of the flying frames (pink robe confirmed in 7.5 % of 638 samples; 27 % lacked the scythe's orange handle, an upper bound). Fix: draw sickles through the deathPhase2 page multiplexer, as the Double Death bodies and afterimages already are |
| Its own counter | his `+0x0D` already counts for his attack choice in the second form (state 3), so the spawner needs a counter of its own (DiamondSoul RAM) |

Lag frames in 3600 frames of the second form with the bot fighting (bit 0 cleared so the sickles fly), two seeds each:

| Sickle every | vanilla + gym | DiamondSoul ruleset (seed 424242) | max alive | max room slots |
|---|---|---|---|---|
| none | 0, 0 | 0, 0 | 0 | 8 |
| 128 frames | 0, 0 | 0, 0 | 2 | 10 |
| 64 frames (the hard-mode rate) | 0, 0 | 0, 0 | 3-4 | 12 |
| 32 frames | 0, 0 | 0, 0 | 6-7 | 15 |
| 16 frames | 0, 2 | 3, 6 | 10-13 | 21 |

With Death phase 2: double on as well (vanilla + gym + Hard-mode Death): none 23, every 64 frames 98 (2.7 %), every 32
frames 284 (7.9 %).

**The graphics, solved (VERIFIED 2026-10-22).** OBJ VRAM has 16 slots of 16 x 4 tiles; each slot's first tile is the
u16 at `0x02012FF4 + 8 * slot` (slots 0-3 are tiles 0 / 128 / 256 / 384, 4-7 are 16 / 144 / 272 / 400, 8-11 are 512 /
640 / 768 / 896, 12-15 are 528 / 656 / 784 / 912; 2D mapping, DISPCNT 0x1F00). His graphics take slots 4-7 (page 0)
and 8-11 (the swap sub-slot); slots 12 and 13 are free in his fight. The sprite draw (ARM in IWRAM, copied from
`0x0804311C` / `0x0804342C`) takes the slot from the sprite record (`0x02010170 + 16 * index`, +8) and, only in
animation mode 2 (`+0x5B`), adds the slot table's run length for a part whose page byte is not 0; the tile is
`FUN_0803DA7C(slot, gx, gy)` = that slot's first tile + (gy / 8) * 32 + gx / 8. Raw (type 0) graphics are the 4-byte
header followed by the tiles, copied 512 bytes per tile row (`FUN_08039E90`). Sickle frames 89-94 (animation 16) all
lie in page 1's first 4 tile rows and 8 columns, so one slot holds them. Hence the mod: a type-0 entry (header 00 04 10
04 + page 1's first 0x800 bytes) loaded with `LoadOBJTilesGfx(entry, 0)` once per fight (slot 12), and each sickle
switched after its create to mode 0 and that slot. Rejected: hiding a sickle while his swap sub-slot holds another page
(his second form needs page 0 only in 51 % of its frames, page 3 in 40 %, page 2 in 9 %, never page 1: the sickles
and he would take turns half the fight).

---

## 7. Graham always +Speed

The generic speed concept ("plus or minus speed as an optional stat randomizer") is another agent's design. The
basis is Xanthus's hyper mode (`aos_r_hyper_mode_*.asm`): on 4 of every 8 frames the update of every room entity
with HP > 0 runs a second time, plus a whitelist of HP-less hazards. "Graham always +Speed" is a per-boss override:
whatever speed the stat rando rolls, Graham (id 0x6F) gets the + tier. This section lists what is specific to
Graham.

| Item | Value |
|---|---|
| Id / flag / HP | 0x6F / `0x0001` (bit 0) / 5000 HP, ATK 100, DEF 80 |
| Room | 9:4 Top Floor `0x0851FD70`; door pushback with QoL all-bosses (`0x0800F30E`/`0x0800F3B2`) |
| Core | create `0x080D2424` (var A 1 with intro, or var A 0 / Julius mode straight to the fight), update `0x080D5DF4`: state 1 intro `FUN_080D26A8`, 3 fight `FUN_080D27C8`, 0xF0 sequence `FUN_080D2BDC` (transform and/or defeat, open question 2), 2 and 0xD0 empty stubs. State 0xE0 is set by the on-damaged callback `0x080D5E44` on the killing hit and is not dispatched by the update; `FUN_080D5E6C` later switches to 0xF0 (INFERRED caller) |
| Sub-entities (VERIFIED spawn sites, roles INFERRED) | room slots: `0x080D32F9` (Xanthus "GrahamPhase3Update"; actually a child linked by slot index `+0x11`, using phase-1 graphics `0x081FD2C0`), `0x080D34FD`, **hands `0x080D374D`** (no HP; Xanthus double-updates them), `0x080D3B8D`, `0x080D5E95`, `0x080D42A9`, `0x080D60D9`, `0x080D4E3D`, `0x080D50E1`; particle slots: `0x080D2999`, `0x080D6061`; **spinning fireballs** create `0x080D52A8` / update `0x080D5454` |
| Graham-specific rules | (1) Speed only the fight: core state 3, and in the second form only while its body runs its fight states. Never states 1, 0xE0, 0xF0 (these run `SetInputOverride`, free graphics and rewrite palettes; double-running them doubles timers and could hand the cutscene a freed slot). (2) **Do not gate on the fight bit or BossFlags**: `FUN_080D2BDC` clears the fight bit (`0x080D2D80`) and sets BossFlags bit 0 (`0x080D2DF0`) inside the state-0xF0 sequence (VERIFIED write sites). If the final form is fought after that (room-modifiers.md lists the same risk), neither flag can gate it. Gate on "Graham room + a Graham entity alive + state whitelist". (3) Fireballs: Xanthus excludes `0x080D5455` from double updates "due to lag" and throttles their particles (`0x080D5690`/`0x080D5698`, his patch, third party); scale their velocity instead. (4) Hands: include (Xanthus's whitelist). (5) Double updates also double collision checks; i-frames should prevent double hits, but verify Graham does not take double damage per frame |
| Fuse / QoL | Fuse `grahm` only changes the soul / boss checks: bytes at `0x080D4CF0/F6/FC`, routine at `0x080D4CEA` inside `FUN_080D4C98`, which tests the three equipped Dracula souls and sets Graham `+0x16 |= 8`. It is idempotent, so a second run per frame is harmless. QoL gear reset fires on Graham's killing hit (id 0x6F in `DamageEnemy`), which speed does not change |
| Approach | in the speed module's per-enemy table, force Graham to the + tier when the option is on; add the Graham entity whitelist and state gate above. Gating on state means reading the core entity (find it by `+0x36 == 0x6F` and update `0x080D5DF5`) |
| Feasibility | **moderate**, and it depends on the speed module |
| Risks | the second-form entity graph is not fully traced (open question); lag with fireballs; fusecv's "Graham kaizo" patches (relink .tar, not available) show the community likes harder Graham but they are not usable with the QoL |
| Test plan | gym to Graham with the late loadout; verify speed in the first form, the transform cutscene at normal speed, speed in the final form (hands, fireballs), no lag spikes, the soul check (good path) still works with Fuse `grahm=BookSouls` and `AllBosses`; 5 attempts |

### 7.1 Graham's phases traced (2026-10-20, for Kaizo Graham's final-form speed; open question 2)

VERIFIED in the headless emulator (vanilla gym build, room slots logged every frame, `tools/emu/scripts/kaizoGraham-smoke.mjs
final`) and the disassembly of the core's fight state `FUN_080D27C8`:

| Phase | Core `0x080D5DF5` (state.sub) | Entities | Notes |
|---|---|---|---|
| Intro | 1 | core | dialogue, forced input |
| 1: first form | 3.0 | first form `0x080D42A9` (1500 HP): hover state 3 (sub 1, 2), ground state 6 (sub 0-8; the after-shot delay +0x0D); phase-1 orbs `0x080D4E3D` / `0x080D50E1` (HP 0) | its damage callback `FUN_080D4C98`: the first time HP <= 0 sets `+0x16 \|= 2` and state 3; state 3 then switches to 0xE0 (`0x080D456A`) |
| 2: fireball phase | 3.0 | first form state 0xE0 (`0x080D4860`, Kaizo's replacement): volleys of spinning fireballs `0x080D5455` | no exit of its own: the next hit (callback, bit 1 set) -> state 5 |
| Transformation | 3.0, then 3.1 | first form state 5 (sub 0-4; event bits 0x201 and forced input for its dialogue), effect `0x080D60D9`; the core's sub 0 sees `+0x16 & 4`, plays 0x1DD and calls `FUN_080D31D0` -> sub 1 | the final form's parts appear in their state 0 (sub 1-4, about 19 frames; the attack director about 63) |
| 3: final form | 3.1 | body `0x080D32F9` (2000 HP, state 1.0), head `0x080D34FD` (2000 HP, 1.0), two hands `0x080D374D` (HP-less, states 1.x / 2.x), attack director `0x080D3B8D` (4000 HP; states 1.0, 1.1, then 2.0 for exactly 71 frames and 2.1 for exactly 129), helper `0x080D5E95` (HP 0, follows the director) | the core's sub 1 only watches the body (`+0x12` slot) for its dead flag (`+0x3E & 2`, `0x080D2818`) |
| Defeat | 0xF0 | the killing hit on the body (hp <= 0, state 0xE0, in the body's own update); the parts go to 0xE0, the director to 0xF0; event bits, the fight bit off, `BossFlags \|= 1` about 200 frames later | |

Kaizo Graham's final-form speed gates on this: core (3, 1) only, parts never in their state 0 or >= 0xE0, the core
itself at normal speed (docs/DIAMONDSOUL.md "Kaizo Graham").

---

## 8. Second Julius at 500 HP ("twin")

| Item | Value |
|---|---|
| Id / flag / HP | 0x6E ("Belmont") / `0x0004` (bit 2) / 6000 HP, ATK 95, DEF 80. With Fuse `enemystat` the HP is x0.5-0.8 or x1.4-2.0 (cap 9999) |
| Room | 5:6 Floating Garden `0x085176F8`; record (288,175) uid 10, byte7 1, var A 1; the room also holds event 0x15 and the Julius-fight objects `O2F/O30/O31`; boss doors are inside his room |
| Create | `JuliusBelmontCreate` `0x080CFAB0`. **Var A = 1**: checks BossFlags bit 2, `FUN_0800C5A8(0)`, state 1 (intro/dialogue `FUN_080CFD0C`), graphics loaded later. **Var A = 0**: `FUN_0800C5A8(1)`, current boss = self, fight bit on, loads graphics (shared), state 3 (fight), `InitializeEnemyFromDNA`, contact ATK moved to `+0x1C`, callbacks `FUN_0806D244(ent, 0x0806E1B9, 0x080D1A45)` (on-hurt-player, on-damaged). VERIFIED (`0x080CFAC6`-`0x080CFBEA`) |
| Update | `0x080CFED0`: state 1 intro `FUN_080CFD0C`, 13 `FUN_080CFDD4`, 12 `FUN_080D2334` (entered when `[0x0200008E] & 0x40`), 0xF0 defeat script `FUN_080D1854`, 9 `FUN_080D10B0`, **11 `FUN_080D1580` = hit stagger and post-kill sequence** (Xanthus labels it "GrandCross?"; the on-damaged callback enters it on a kill, where it ends by setting state 0xF0 at `0x080D1786`/`0x080D1846`, and as the hit stagger at `0x080D1A7C`, only while `+0x14` bit 3 is clear; see "Grand Cross" below). Other states go through the table `0x080CFFA0` (index = state - 2): 2 `FUN_080D0044`, 3 `FUN_080D2328`, 4 `FUN_080D03F8`, 5 `FUN_080D0AA8`, 6 `FUN_080D0B8C`, 7 `FUN_080D0334`, **8 `FUN_080D0E60` = Grand Cross** (calls the spawner `FUN_080D1ADC` at `0x080D0EAC`), 10 `FUN_080D1240`. VERIFIED table and call sites |
| On-damaged | `0x080D1A45`: `DamageEnemy` (returns 1 iff HP <= 0 after the hit, `0x0806E252`-`0x0806E25E`; this is the compare the QoL gear-reset hook replaces); on a kill: sound 0x1E1, `PlaySong2(0x25)`, state 11, `EnemyCheckDrops` (`0x080D1A4E`-`0x080D1A72`); otherwise (`0x080D1A7C`) the hit stagger: with `+0x14` bit 3 clear, every third hit whose hit record starts with the halfword 2 puts him in state 11 (knockback, `+0x15 = 32`, a hurt sound); never once that bit is set (VERIFIED 2026-10-22, "Grand Cross" below) |
| Defeat | scripted (2.5): cutscene helper, `BossFlags |= 4`, fight bit off, `GlobalFlags |= 0x1000`, event bit `0x02000348 |= 0x02000000`. **No `Create_BossOrb`**, so the 5.1 gate does not apply |
| Graphics | body `0x08119520` (2 slots), Grand Cross `0x081F82B4` (4 slots, aligned, loaded by `FUN_080D1ADC` at each cast, `0x080D1B04`), palettes `0x0820C028/0`, `0x0820C004/0`, `0x0820C04C/1`. A twin shares all of them; two simultaneous Grand Crosses would share one load, but since 2026-10-22 the twin never casts, so only the real Julius's single load remains. The pre-existing risk is a missing free 4-run, which the swarm ban for Julius protects. **The body is PAGED** (VERIFIED 2026-10-20, disassembly and emulator): gfx entry type 2 (`LoadOBJTilesGfx` -> `FUN_0803A1E8`), four raw 4 KiB pages (`0x081F42A4`, `0x081F52A8`, `0x081F62AC`, `0x081F72B0`, 4-byte headers), one 2-unit VRAM slot holding one page (gfx record +0xC); a sprite frame needs the page in byte +9 of its first part (frame table: sprite data `0x08252748` +4, 16 B per frame, parts at +0xC, 12 B each). Animation mode 1 (`SpriteAnimate` -> `FUN_0803EE24`) asks `FUN_0803B840(vslot, 0)` for the held page when the entity's frame (+0x65) changes and queues the needed one with `FUN_0803AA20(vslot, 0, page, 1)` (DMA queue `FUN_080016D0`, copied in the VBlank; `FUN_0803A8C8` copies each 2 KiB half as four 0x200-byte rows at a 0x400 stride: a unit is a 16 x 4 tile block of the 2D OBJ map). A twin's create finds the entry loaded and shares the slot, so two Juliuses on different pages draw one of them from the wrong tiles (the second-Julius graphics bug, 40-60 % of the frames). VRAM units in his room (`0x02012FF0` + 8 x unit, bit 0 used; mode `0x02012FEC` = 1: slot -> tile table `0x080E2B04`): 0-3, 4-5 (the room objects, `0x081CBEEC`), 6-7 (his body), 14, 15 taken; the Grand Cross takes 8-11 (4 aligned); every red soul and summoning guardian loads 1 unit at 13 (12 for a second one), measured for all 55 red and 24 blue souls: no 2 units are spare for a second body slot. His afterimages (`AfterImage_Backdash_Omnia` `0x080458E4`, from states 4, 9 and `FUN_080D1D20`; update `0x08045749`, parent +0x18) share the slot with the frame they copied; their first update sets +0x04 = `GenericSpriteDraw`. `LoadSprite` -> `FUN_08000FBC` puts a new sprite at the head of the draw list (`UpdateEntities` draws after all updates, list head `[base+0x13]`, next = +0x08). The juliusTwin module multiplexes the slot (julius_twin.asm, header "Graphics") |
| Grand Cross | VERIFIED 2026-10-22 (disassembly of the clean USA ROM, `tools/re/diamond/rom-query.mjs`; one headless mGBA probe; research note `julius-grand-cross.md` of 2026-10-22, kept outside the project). **A one-shot per entity.** Decide state 2 (`FUN_080D0044`, substates 0-1, every frame he decides): HP (s16 +0x34, `0x080D00AE`) against `Divide2(EnemyTable 0x080E9644[+0x36].HP, 3)` (`0x080D00B2`-`0x080D00CE`; 2000 in the game, it moves with Fuse's stat scaling; a twin reads the same entry); at or above it his normal attack choice (`0x080D0154`). Below it: within 128 px of a room edge (`FUN_0806DF40(ent, +-128, 0)`) state 9 (reposition) first, whatever the flag; then `0x080D011A` tests `+0x14 & 0x08`: set -> normal choice; clear -> `0x080D012A` state 8 (`+0xC`, `+0xB` = 0), `0x080D0130` `+0x14 \|= 0x08`, `0x080D0136`-`0x080D0144` `GlobalFlags 0x0200042C \|= 0x1000` (global, idempotent; read by the room objects O2F/O30/O31, set again by the defeat script at `0x080D19DE`). `0x080D012A` is the only write of state 8 in his code; `FUN_080D0E60` is reached only from the state table and the cross spawner `FUN_080D1ADC` only from state 8. **`+0x14`** (his own flags): bit 3 (0x08) = Grand Cross cast, "phase 2": state 6 (`FUN_080D0B8C`, three projectiles `FUN_080D1BB4`) joins his attack pool (`0x080D027C`-`0x080D02BC`: flag, `FUN_0806C1B0(ent, 0x100, 0x80)`, 1 in 30, cooldown `+0x22`), and his on-damaged callback stops the hit stagger (`0x080D1A7C`: with the bit clear every third hit whose hit record starts with the halfword 2 puts him in **state 11** with a knockback, `+0x15 = 32` and a hurt sound; so state 11 is the stagger as well as the post-kill sequence); bit 4 (0x10) = the var A 1 (intro) create path (`0x080CFAE0`). Nothing outside his code touched it in the emulator. State 8: substate 0 `+0x16++` (a cast counter nothing reads) and `FUN_080D1ADC` (the cross entity: update `0x080D2369`, id 0x6E, contact ATK 75, a room slot from `GetRoomEntitySlot`, the 4 VRAM units at `0x080D1B04`; cross-linked slots Julius `+0x12` / cross `+0x11`; returning 0 = back to state 2, no cross for that Julius since the bit is set), substates 1-2 rise, 3 fall, then state 2 and the cross deleted: 1 + 257 + 257 + 68, about **583 frames**. A twin (var A 0, `+0x14` = 0) created below the line cast on its second update. Since 2026-10-22 the juliusTwin module sets the twin's bit 3 at its spawn (it never casts, phase 2 from its first frame) and does not place it while the real Julius is in state 8 or his cast is due (julius_twin.asm, header "Grand Cross") |

**Design (ours):**

1. **Trigger:** the frame hook finds the real Julius (`+0x36 == 0x6E`, update `0x080CFED1`), and when
   `0 < HP <= threshold` (default 500; option, or a percentage) in a fight state (not 1, 8, 9, 11, 12, 13, 0xF0), it
   spawns the twin once per visit.
2. **Spawn:**
   * `ds_spawn` with id 0x6E, var A 0 (no intro, straight into the fight), uid 0x3D, X on the opposite side of the
     screen from the player, Y 175 (floor; calibrate).
   * Then set the twin's HP (option; default 500, the same as the threshold, so "two Juliuses with 500 HP each").
   * Install the DiamondSoul on-damaged wrapper in the twin's `+0x80` (DSVEdit: on-damaged callback) and in the
     real Julius's `+0x80`.
3. **Wrapper** (`+0x80`, called with the vanilla arguments r0..r3):
   ```
   if self is the real Julius and the twin is not alive: tail-call vanilla 0x080D1A45   ; untouched vanilla hit/kill
   hp0 = HP; HP = 0x7FFF                             ; s16 maximum, so DamageEnemy cannot reach HP <= 0
   call vanilla 0x080D1A45(r0..r3)                   ; hit flash, knockback, damage numbers; no kill branch
   dmg = 0x7FFF - HP; HP = hp0 - dmg
   if HP <= 0:
     twin:  if state in {8 Grand Cross, 9, 11, 12, 13, 0xF0}: HP = 1  ; never delete mid-script
            else: death burst (vanilla enemy-death particles; to pick), DeleteEntity(twin)
     real:  HP = 1                                                    ; "Julius cannot fall while his twin stands"
   ```
   VERIFIED: `DamageEnemy` returns non-zero only when HP <= 0 after the hit, and the vanilla callback runs its kill
   path only then. INFERRED: no other kill-only side effect inside `DamageEnemy` (it calls the damage formula,
   `CalcDamageToEnemy`, the white flash and `ShowEnemyDmg` before the compare). Verify in the emulator.
   This keeps the twin out of `DamageEnemy`'s kill branch. It therefore avoids the QoL gear-reset hook at
   `0x0806E256`, which keys on id 0x6E and would otherwise reset gear mid-fight. It also avoids EXP and drops for the
   twin and the scripted defeat (cutscene, BossFlags, fight bit) running twice. The real Julius dies exactly as in
   vanilla.
4. **Cleanup:**
   * on a room change, state resets;
   * if the real Julius enters state 0xF0 while the twin is somehow alive, delete the twin;
   * the twin's projectiles expire on their own.

**Assessment:**

| Item | Value |
|---|---|
| Shared state | fight bit (the twin's create sets it again: harmless), `0x02013220` (the twin becomes "current boss"; this affects only soul code), `0x0200A074` bit 1 via `FUN_0800C5A8(1)` (same value as the real fight start) |
| Feasibility | **hard** (new damage wrapper; Julius's scripts are long; the twin's interaction with the room's Julius-fight objects is unknown) |
| Alternatives | (a) "phase 2 refill": at the threshold, refill the real Julius by N HP (trivial, no twin); (b) "mirror": the twin is invulnerable and vanishes when the real one dies (simpler wrapper) |
| Risks | the twin deleted while a sub-entity still references it by slot (mitigated by the state guard); two Grand Crosses at once fill the screen (gone since 2026-10-22: the twin never casts, and it does not come while Julius's own cast runs or is due; a threshold at or above his line still lets him cast while the twin stands, as in the game); Julius mode is out of scope (Soma only) |
| Test plan | test-build-only "boss HP" hotkey (see 9) to drop the real Julius to threshold + 50; check the twin appears once, mirrored, without an intro; hit the twin to 0 with mixed weapons and check it vanishes, there is no gear reset (CopperSoul QoL), no EXP, the music continues and the fight bit stays on; hit the real one to 0 while the twin lives and check it stays at 1; kill the twin, then the real one: check the vanilla cutscene, BossFlags bit 2, the doors open; repeat in reverse order; 5 full attempts with the late loadout |

---

## 9. Making every challenge switchable and testable

* **One switch per item:**
  * `death.sickles` (off, hard, harder, hardest);
  * `swarm.<boss>` (kind mask, count, delay, reserve);
  * `rm.<boss>` (room-modifiers.md);
  * `double.headhunter`, `double.balore` (experimental);
  * `graham.speed` (the speed module);
  * `julius.twin` (threshold, twin HP).

  The engine writes only the sites and blocks an enabled mod needs (toolchain.md "Mapping to the engine"). A disabled
  mod leaves vanilla bytes, so any combination can be built.
* **Status per switch** in the UI: untested, smoke-tested, human-beaten (reference loadout), tuned
  (test-strategy.md). All boss challenges start as untested.
* **Test builds** (DEBUG, never in race links; name suffix "-DSTEST"):
  * the boss gym of test-strategy.md 1, to teleport with a loadout to any boss;
  * a **boss HP hotkey** (ours): hold L+R+Up for 30 frames to set the current boss (`[0x02013220]`) HP to a value
    from the option block, for reaching the Julius threshold, Double Headhunter second-death states and Death's
    second form quickly;
  * optional player invincibility for smoke tests.
* **Monitors:**
  * `ds-boss-test.lua` logs attempts (win/death, time, hits, damage);
  * `ds-vram-watch.lua` shows the four pools and logs room high-water marks. The palette and VRAM verdicts of 2.4
    should be confirmed with it once per boss room (open question 1).
* **Boss shuffle matters for beatability:**
  * with `boss=Dead-endShuffle` any of Great Armor, Big Golem, Headhunter, Death, Legion or Balore may be the first
    dead-end boss reached (fuse-logic.md 7.3), and with `levelexp=BossLevels4/6` the player is then level 1-2;
  * test each modded dead-end boss with the "early" loadout as well as its native one;
  * a challenge that is only beatable with mid-game gear should be off when boss shuffle is on, or scaled.
* **Pass criteria** (test-strategy.md 1.4):
  * at least 1 win in 5 with the reference loadout;
  * no unavoidable damage pattern over max HP;
  * no softlock (the boss spawns, the orb and soul appear, the doors open);
  * no crash, no lasting slowdown;
  * resource monitor maxima below the limits (room slots < 46, particles < 135, affine < 32).

### 9.1 Interaction matrix (Fuse settings, QoL options, other DiamondSoul mods)

| Setting | Swarms | Double Headhunter / Balore | Hard-mode Death | Graham +Speed | Julius twin |
|---|---|---|---|---|---|
| Fuse `boss=Dead-endShuffle` (swaps door records of the 6 dead-end boss rooms; rooms, lists and bosses stay; fuse-logic.md 7.3) | keyed by boss, follows it; may meet an early player | same; the copy is spawned in whichever order the rooms are reached | follows Death; may be an early boss | Graham is not shuffled | Julius is not shuffled |
| Fuse `area` / door rando | none | none | none | none | none |
| Fuse `enemy` (pickup reserve inside `Load_Entity`) | slots shared with the reserve; spawn may fail, then status shows it | same for the copy | none | none | same for the twin |
| Fuse `enemystat` (bosses forced to a "harder" roll: +HP up to x2, +ATK, **+DEF**) | swarm enemies also rolled; +DEF bosses mean longer exposure to the swarm | each instance gets the rolled HP/DEF; copy HP % applies to the rolled value | sickle damage = 70 % of the rolled ATK | none | threshold is absolute (500) by default, so a +HP roll lengthens the first phase; offer a percentage |
| Fuse `levelexp=BossLevels4/6` (stub `0x080D7080` in `Create_BossOrb`) | none | runs once, at the last kill (gate) | none | none | Julius does not call `Create_BossOrb` |
| Fuse `grahm` (`0x080D4CEA`) | n/a | n/a | n/a | idempotent check; no conflict | n/a |
| Fuse Double/Spiral Chaos, eye respawn | Chaos excluded | n/a | n/a | n/a | n/a |
| Fuse GraphicsAllocFixes (always) | 1-slot enemy graphics, never in leak-prone use | graphics shared | none | none | graphics shared |
| QoL gear reset (`0x080D7078`; `0x0806E256` for ids 0x6E/0x6F) | none | once, at the last kill | none | fires on Graham's killing hit as in vanilla | the twin never reaches the `DamageEnemy` kill path, so it never fires for the twin |
| QoL all bosses (Graham door) | none | BossFlags set once both are dead | none | none | none |
| QoL softcore (auto-save on boss entry) | room change resets the director | copy re-spawned per visit | none | none | trigger re-armed per visit; HP reloads with the boss |
| Room modifiers (windy/bouncy) | combine (requested for Great Armor / Big Golem) | the room scan finds the first instance; same flag bit | wind pushes into sickles | combine (untested) | combine (untested) |
| "Different weapon at every boss kill" (shares the `Create_BossOrb` hook) | none | must run only when the gate lets the orb through | at Death's kill | n/a (Graham does not call it) | n/a (Julius does not call it) |
| DEBUG boss gym (test-strategy.md 1) | yes | yes | yes | yes (story flags: open question in test-strategy.md 1.3) | yes (story flags: open question 5) |

---

## 10. Hooks, code and RAM budget

| Site | Size | Used by | Status |
|---|---|---|---|
| `0x08043104` (HP-display update pointer) | 4 | shared frame dispatcher: swarm director, double spawner, Julius twin, Graham gating (+ room modifiers, speed, ...) | free in pipeline (taken-hooks `perFrameHook`); third-party XanHooks also use it |
| `0x080BE92E`, `0x080BE93C` | 2 + 2 | hard-mode Death | free (`deathHardModeMask`) |
| `0x080D6EFA` (BL into `Create_BossOrb`) + trampoline in `0x08107000`-`0x081075BF` | 4 + 8 | double-boss gate, shared with "different weapon at every boss kill" | free (`createBossOrb` candidate covers the entry); QoL `0x080D7078` and Fuse `0x080D7080` are in the same function's epilogue, 0x17E bytes away |
| `0x080D730A` (BL into `SpawnSoulForBoss`) + trampoline | 4 + 8 | double-boss gate | free (no Fuse or QoL write near `0x080D7308`; add to taken-hooks candidates) |
| entity `+0x80` (RAM) | - | Julius twin wrappers | runtime only |

* ROM: about 1.1 KB of Thumb for the swarm director, double spawner and gate, and the Julius twin, plus about
  0.2 KB of option blocks, in the DiamondSoul block `0x087B0000`-`0x087CFFFF`.
* RAM: about 96 bytes. Proposal: `0x0203F200` swarm, `0x0203F220` double, `0x0203F240` twin, `0x0203F260` spawn
  record buffer, `0x0203F270` signature. Each is self-initialising with a signature word (free-space.json rules).
* No vanilla boss code is patched except the two Death immediates.

---

## 11. Open questions

1. Confirm the 2.4 palette/VRAM verdicts at run time with `ds-vram-watch.lua` in every boss room. Static analysis
   cannot see what persistent graphics (common sprites, player weapon, red soul) hold at room entry.
2. Graham's second form: which entity is the body, which of the listed updates belong to it, and its fight states
   (for 7). Trace with the resource monitor's boss list, or by watching `+0` update pointers in a memory viewer.
3. What the IWRAM bit `0x03002CB0 & 0x400` cleared at Headhunter's death controls (BG2?), and whether Headhunter's
   three create-time helpers are scenery or attackers.
4. Whether Balore's parts support a horizontal flip (needed for any Double Balore).
5. Julius: which story conditions gate his fight in 5:6 (aos-kb.md open question 1), so the gym can reach him; how
   the twin interacts with the room's `O2F/O30/O31` objects.
6. Default values for swarm counts, the Death mask and Julius twin HP. These are human-test results, not RE results.
7. Whether "Different starting weapon at every boss kill" (other agent) and the double-boss gate agree on one shared
   `Create_BossOrb` gate (proposed here).
8. `0x0200A074` bit 1 (set via `FUN_0800C5A8` by doors, events and boss creates): meaning not traced; harmless for the
   designs above because the twin sets the same value as vanilla.

---

## 12. Reproduce the evidence

```
export AOS_ROM="<clean AoS USA ROM>"     # or .dev-rom-path
node tools/re/diamond/boss-scan.mjs                       # all regions; or: death julius graham ghost medusa ...
node tools/re/diamond/rom-query.mjs dis 0x080BE908 0x7C   # Death state-1 tail: counter, hard-mode mask, sickle spawn
node tools/re/diamond/rom-query.mjs dis 0x080BDAF0 0x2A0  # the sickle entity
node tools/re/diamond/rom-query.mjs dis 0x0803B800 0x40   # LoadOBJTilesGfx; then 0x08039E90, 0x0803DAB4, 0x0803D580
node tools/re/diamond/rom-query.mjs dis 0x08068264 0x90   # LoadPalette (4 entries, -1 when full)
node tools/re/diamond/rom-query.mjs dis 0x0806E0D0 0x50   # LoadEnemyGfxPalSprite (graceful failure)
node tools/re/diamond/rom-query.mjs dis 0x0803E654 0x68   # AllocAffineSlot
node tools/re/diamond/rom-query.mjs fn  0x0800F1FC        # Load_Entity (uid bitfield, return 1/0)
node tools/re/diamond/rom-query.mjs dis 0x08093714 0x1D4  # Medusa Head spawner; Ghost 0x08089BF8; Winged 0x080749E0
node tools/re/diamond/rom-query.mjs dis 0x080CFAB0 0x150  # JuliusBelmontCreate (var A 1 vs 0)
node tools/re/diamond/rom-query.mjs fn  0x080D1854        # Julius defeat script
node tools/re/diamond/rom-query.mjs dis 0x08081C10 0x100  # HeadHunterCreate; death 0x080839F0
node tools/re/diamond/rom-query.mjs fn  0x080B5C38        # BaloreCreate
node tools/re/diamond/rom-query.mjs dis 0x080D6EF8 0x10   # Create_BossOrb prologue (gate site)
node tools/re/diamond/rom-query.mjs bl  0x08034498        # "current boss" setter callers
cd tools/re/diamond/proto && armips boss_death_sickles_testrom.asm -strequ DS_IN <rom> -strequ DS_OUT <short out path> \
   -equ DEATH_MASK_NORMAL 0x3F -equ DEATH_MASK_HARD 0x3F
```
