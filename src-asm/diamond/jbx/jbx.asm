; jbx.asm - DiamondSoul module "jbx": JB-X (armips v0.11.0, Thumb). Our own work, after the idea of fusecv's JB-X
; patch for Fuse (aos_jb-x.ips: Julius Belmont - X, after Metroid Fusion's SA-X); no code or bytes of that patch.
; Research: docs/re/diamond/jbx.md; user guide docs/DIAMONDSOUL.md "JB-X". Engine side: src/engines/diamond/mods/jbx.ts
; (the room list, the allowed rooms per mode, the rolls, the option block, the stub, the spoiler).
;
; Room load (site jbxRoomLoad 0x0800F71C, the end of LoadRoomEntities 0x0800F678, after the room's entities were
; created; LoadRoom stores the room pointer 0x02000088 just before it): an 8-byte stub `ldr r0,[pc]; bx r0; .word`
; enters jbx_load, which replays the four instructions it replaced and goes on at 0x0800F724. r0-r3, r12 and lr are free
; there (LoadRoomEntities' epilogue pops r4-r10 from the stack). jbx_load, once per LoadRoom (door, teleport, warp, game
; entry, a loaded save):
;   1. the previous room's Julius: his Grand Cross bit (GlobalFlags 0x1000) is cleared when it was clear before his
;      create (the room cleanup keeps it; only the objects of Julius's own room 5:6 read it);
;   2. nothing more while the core's kill switch or this module's hook-off bit (DS_HOOK_JBX, the gym's B) is set;
;   3. k = the index of the room pointer in the game's sector room lists (one array of 343 pointers in the ROM; address
;      and count in the option block); not found (a room outside the sector lists): nothing;
;   4. the room must be allowed (patch-time bitmap: every room but boss and warp rooms, one room per area, or one
;      area's rooms) and not killed (the saved bits below);
;   5. a spawner: GetEntitySlot(0x1B, 0x48, jbx_spawner) (room slots, deleted on every room change), camera-follow bit,
;      var A / B 0, id 0x6E. No free slot: nothing this visit.
; The spawner (its update, so it waits through freezes, the pause menu and banners): its timers advance only while no
; event runs (GlobalFlags & 0x201 clear), so Julius comes about 150 frames after a cutscene ends; at its 30th update it
; notes Soma's position (0x0201320C / 0x02013210, 16.16 screen coordinates; the camera-follow bit keeps the spot fixed
; in the room), at its 150th it becomes Julius there, once one of the room's four palette slots (0x020003E0) holds his
; palette 0x0820C028 or is free (else it waits a frame and checks again): update 0x080CFED1, JuliusBelmontCreate
; 0x080CFAB1 with var A 0 (no intro). The create's three side effects are undone at once, also when it fails and
; deletes him (no palette or VRAM): the fight bit (GlobalFlags bit 1), the current boss (0x02013220) and bit 1 of
; 0x0200A074. His on-damaged callback becomes jbx_on_damaged (Second Julius takes over only a Julius with the vanilla
; one, 0x080D1A45).
; jbx_on_damaged: DamageEnemy's steps (0x0806E218) done here: the damage formula, CalcDamageToEnemy (Curse and other
; patches inside it still apply), the white flash, HP -= damage, the damage number; never DamageEnemy's HP <= 0 end,
; where the CopperSoul QoL's gear reset hooks in. A hit he survives: his own vanilla reaction (0x080D1A7C: stagger,
; hurt voice). A lethal hit: HP 1 (his code never sees HP <= 0: no defeat scene, no song 0x25, no kneeling corpse),
; his Grand Cross counted as cast (no new one), the kill saved, his bestiary bit set (as a vanilla kill does; not with
; his own stats, below; no EXP or drops: EnemyCheckDrops is not called), update jbx_pending: his own update runs until his state allows the removal
; (never in states 1, 8, 9, 12, 13 or 16 and above: intro, Grand Cross, scripted moves, defeat), then the hit block is
; cleared, the common enemy death effect (flicker, small flames, 0x40 frames) and his death cry 0x1E1;
; UpdateEntities deletes him when the effect ends (+0x59 bit 3).
;
; HIS OWN STATS (JBF_OWNSTATS; the engine sets it when Fuse rolled the enemy stats, so that this Julius does not give
; away the roll of the Garden's Julius, enemy record 0x6E): a private enemy record at jbx_opts + JBO_RECORD (the enemy
; table's layout; HP, attack, defence, weaknesses and resistances rolled by the engine from the clean record) stands
; in for record 0x6E wherever the game reads it for a live Julius:
;   - his create (InitializeEnemyFromDNA) copied the table's HP, attack and defence: jbx_create overwrites them
;     (+0x34, +0x1C: his create moved the attack there, +0x3D);
;   - CalcDamageToEnemy's record pointer (weaknesses, resistances): site jbxCalcRecord 0x0806B7F4, jbx_calc_hook;
;   - his Grand Cross line, HP below a third of the record's (FUN_080D0044): site jbxGrandCross 0x080D00B4,
;     jbx_gc_hook;
;   - the name popup on a hit (SetEnemyMessage, the last call of CalcDamageToEnemy; Fuse writes the roll's tags into the
;     name): jbx_calc_hook shows his own name first (string JB_NAME_STRING, the French entry of his name, which the USA
;     game never reads; site jbxNameStr points it at jbx_name) and sets the entity's "named" bit, so the vanilla call
;     returns at once;
;   - the Enemy Data page (the table's name, HP, weaknesses, resistances): a JB-X kill leaves his bestiary bit alone.
; Both hooks key on the entity's on-damaged callback (jbx_on_damaged), so the Garden's Julius and the Second Julius keep
; the table. Without the flag none of the three sites is written and nothing of this runs.
;
; SAVED KILL BITS (docs/re/diamond/jbx.md; the one exception to "DiamondSoul RAM is never saved"): 344 bits in the
; explored-map "visited" bits of map cells where no room exists (x 56..63 of rows 0..38, x 40..55 of rows 36..37), which
; the game saves, loads, copies and erases with the file and clears on a new game (FUN_08013404); only the map screen
; reads them, and only for cells with a room. Bit k = byte (k >> 3) of the table of 43 offsets from 0x02000000 in the
; option block (written by the engine), mask 1 << (k & 7); written only with ldrb / orr / strb. A kill sets bit k of
; its room; with JBF_AREA (one area) it sets the bits of every allowed room, so the area stays free of him. An unsaved
; kill is forgotten on a death or a reload, like a boss flag.
; The game's RNG is never used: the rolls are the engine's (patch time).
; Known limit (as with fusecv's patch): on a ROM without Fuse (test builds only; the site always runs Fuse, whose
; bounded ground snap ends it) a spot above a bottomless column could make the create's GroundEntity scan forever.

; ---------------------------------------------------------------- vanilla (checked against the clean USA ROM)
.definelabel JB_JuliusCreate,   0x080CFAB1  ; JuliusBelmontCreate(ent): var A 0 = no intro, straight into the fight
.definelabel JB_JuliusUpdate,   0x080CFED1  ; JuliusBelmontUpdate (enemy table 0x6E +4)
.definelabel JB_DamageFormula,  0x08021531  ; GetPlayerDamageFormula(r0 = attack kind, hit +4) -> base damage
.definelabel JB_CalcDamage,     0x0806B7D9  ; CalcDamageToEnemy(enemy, attacker, hit, base) -> damage
.definelabel JB_DamageNumber,   0x08042B8D  ; (enemy, damage, 0): the damage-number popup
.definelabel JB_HurtTail,       0x080D1A7D  ; the not-killed branch of his on-damaged callback 0x080D1A44 (frame of
                                            ; its prologue push {r4,r5,lr}: r4 = Julius, r5 = the hit record)
.definelabel JB_ClearHitBlock,  0x08042829  ; FUN_08042828(ent): clears +0x70..+0x83 (no more hits either way)
.definelabel JB_DeathFlames,    0x0806BE75  ; FUN_0806BE74(ent, 15, x spread, y spread): the common enemy death effect
.definelabel JB_LoadRoomTail,   0x0800F725  ; LoadRoomEntities after the site
.definelabel JB_PlayerPos,      0x0201320C  ; s32 x, s32 y: Soma's +0x40 / +0x44 (16.16 screen), copied every frame
.definelabel JB_RoomPalettes,   0x020003E0  ; 4 x u32: the room's entity palette slots (0 = free)
.definelabel JB_Bestiary,       0x020133AD  ; enemy-killed bits of ids 0x68..0x6F (byte 1 of the word 0x020133AC)
.definelabel JB_Ewram,          0x02000000  ; the game's RAM base: the kill-bit offsets count from it
.definelabel JB_EnemyTable,     0x080E9644  ; 113 records of 0x24 bytes
.definelabel JB_CalcRecordTail, 0x0806B7FD  ; CalcDamageToEnemy after the site: lsls r1, r1, #2; ... adds r1, r1, r0
.definelabel JB_GrandCrossTail, 0x080D00BD  ; FUN_080D0044 after the site: adds r0, r0, r1; lsls r0, r0, #2; ...
.definelabel JB_MessageReset,   0x0801093D  ; FUN_0801093C(RAM base + 0x60): SetEnemyMessage's first call
JB_NAME_STRING    equ 0x68F                 ; string id: the French entry of his name (0x3C4 + 605 + 0x6E)
JB_MSG_FLAGS      equ 0x42C                 ; RAM base + ...: u32 GlobalFlags
JB_MSG_BUSY       equ 0x03000200            ; ... no new message while one of these is set
JB_MSG_KIND       equ 0x423                 ; u8  2 = an enemy name
JB_MSG_STRING     equ 0x420                 ; u16 its string id
JB_PALETTE        equ 0x0820C028            ; his palette (FUN_0806E0D0's argument in JuliusBelmontCreate)
JB_JULIUS_ID      equ 0x6E
JB_BESTIARY_BIT   equ 0x40                  ; id 0x6E: bit 14 of 0x020133AC
JB_GF_GRANDCROSS  equ 0x1000                ; GlobalFlags: set when he decides to cast Grand Cross
JB_GF_FIGHT       equ 0x02
JB_PAUSE_MENUS    equ 0x02                  ; 0x0200A074 bit 1 (FUN_0800C5A8(1) in his create)
JB_SAMPLE_UPDATES equ 30                    ; spawner updates before Soma's position is noted
JB_SPAWN_UPDATES  equ 120                   ; ... and from then until Julius
JB_DIE_FRAMES     equ 0x40                  ; frames of the death effect
JB_DIE_SOUND      equ 0x1E1                 ; his death cry (his vanilla callback's kill sound)
JB_UNSAFE         equ 0x3302                ; bit s: no removal in state s (1, 8, 9, 12, 13); states >= 16 never
JB_KILL_BYTES     equ 43                    ; 344 kill bits
ENT_FLAGS59       equ 0x59                  ; u8: bit 1 follow the camera scroll, bit 3 delete after this update
ENT_HITCB         equ 0x80                  ; u32 on-damaged callback
ENT_FLASH         equ 0x2D                  ; u8 white flash frames
ENT_TIMER         equ 0x0D                  ; u8 death-effect frames
ENT_JFLAGS        equ 0x14                  ; u8 Julius's own flags: bit 3 = Grand Cross cast (one per entity)
ENT_JATK          equ 0x1C                  ; u8 his attack (his create moves +0x3C here)
ENT_DEF           equ 0x3D                  ; u8 defence
ENT_TYPE          equ 0x36                  ; u8 enemy id
ENT_NAMED         equ 0x3E                  ; u8 bit 0: the name popup was shown for this entity
REC_HP            equ 0x0C                  ; enemy record: u16 HP
REC_ATK           equ 0x13                  ; u8 attack
REC_DEF           equ 0x14                  ; u8 defence (weaknesses u16 +0x1A, resistances u16 +0x1C)
JB_GC_DONE        equ 0x08

; ---------------------------------------------------------------- option block (jbx_opts, written by the engine)
JBO_MODE          equ 0x00   ; u8  0 every room, 1 one room per area, 2 one area (for the harness)
JBO_FLAGS         equ 0x01   ; u8  JBF_*
JBO_COUNT         equ 0x02   ; u16 rooms in the list (343 in the game)
JBO_ROOMS         equ 0x04   ; u32 the game's room list: the 12 sector room lists, one after the other
JBO_ALLOWED       equ 0x08   ; u8[44] bit k = Julius may come into room k
JBO_KILLOFS       equ 0x34   ; u16[43] kill-bit bytes: offsets from 0x02000000
JBO_RECORD        equ 0x8C   ; 0x24 bytes: his own enemy record (the enemy table's layout; used with JBF_OWNSTATS)
JBO_SIZE          equ 0xB0
JBF_AREA          equ 0x01   ; a kill marks every allowed room (one area)
JBF_OWNSTATS      equ 0x02   ; his own stats: the record above instead of enemy record 0x6E
JB_NAME_BYTES     equ 32     ; jbx_name: his own name string (written by the engine)

; ---------------------------------------------------------------- RAM (DS_RAM_JBX, 0x20 bytes)
JBR_LIVE          equ 0x00   ; u8  1 = our Julius stands in this room
JBR_GCSNAP        equ 0x01   ; u8  GlobalFlags bit 12 before his create (1: it was set, so it is left alone)
JBR_STATUS        equ 0x02   ; u8  JBS_* (the last event, for the emulator harness)
JBR_ROOM          equ 0x04   ; u16 room index of the last load (0xFFFF: not a listed room, or the module off)
JBR_LOADS         equ 0x06   ; u16 room loads seen
JBR_SPAWNERS      equ 0x08   ; u16 spawners placed
JBR_JULIUS        equ 0x0A   ; u16 Juliuses created
JBR_FAILED        equ 0x0C   ; u16 creates that failed (he deleted himself: no palette or VRAM)
JBR_KILLS         equ 0x0E   ; u16 lethal hits
JBR_REMOVED       equ 0x10   ; u16 death effects ended
JBR_HOLDS         equ 0x12   ; u16 spawner frames held for a palette slot
JBR_FRAME         equ 0x14   ; u32 FrameCounter at the last create
JBR_ENTITY        equ 0x18   ; u32 our Julius (0 = none)
JBR_KILLROOM      equ 0x1C   ; u16 room index of the last kill
JBR_SIZE          equ 0x20

JBS_NONE          equ 0
JBS_OFF           equ 1      ; the room load came while the module was switched off
JBS_NOTLISTED     equ 2      ; the room is not in the room list
JBS_NOTALLOWED    equ 3      ; the room is not allowed in this mode
JBS_KILLED        equ 4      ; Julius was killed in this room (or area) before
JBS_NOSLOT        equ 5      ; no free room slot for the spawner
JBS_SPAWNER       equ 6      ; a spawner was placed
JBS_JULIUS        equ 7      ; Julius was created
JBS_FAILED        equ 8      ; his create failed and deleted him
JBS_LETHAL        equ 9      ; a lethal hit: the removal waits for his state
JBS_REMOVING      equ 10     ; the death effect runs
JBS_REMOVED       equ 11     ; the death effect ended

; ---------------------------------------------------------------- the site (vanilla, then the patch)
.create OUT_EXPECT_JBXROOMLOAD, DS_SITE_JBXROOMLOAD
  ldr  r0, [r15, 0x28]                  ; literal 0x0800F748 (= RamBasePtr)
  ldr  r2, [r0]
  add  r0, r2, 0                        ; movs r0, r2 (encoded as adds #0)
  add  r0, 0x8E
.close

.create OUT_JBX_STUB, DS_SITE_JBXROOMLOAD
  ldr  r0, [r15, 0]                     ; r0 is dead at the site (the room-shape loader's result)
  bx   r0
  .word jbx_load | 1
.close

; ---------------------------------------------------------------- his own stats: three sites (JBF_OWNSTATS only)
; CalcDamageToEnemy 0x0806B7D8, r7 = the enemy: r1 = id * 9 (the record's index in words), after `movs r0, r7`.
.create OUT_EXPECT_JBXCALCRECORD, DS_SITE_JBXCALCRECORD
  add  r0, 0x36
  ldrb r0, [r0]
  lsl  r1, r0, 3
  add  r1, r1, r0
.close

.create OUT_JBX_CALC_STUB, DS_SITE_JBXCALCRECORD
  ldr  r0, [r15, 0]                     ; r0 and r1 are scratch here (r2, r3 are not)
  bx   r0
  .word jbx_calc_hook | 1
.close

; FUN_080D0044 (his update), r5 = Julius, r2 = the enemy table, r4 = his HP: r0 = id * 8, r1 = id.
.create OUT_EXPECT_JBXGRANDCROSS, DS_SITE_JBXGRANDCROSS
  add  r0, r5, 0                        ; movs r0, r5 (encoded as adds #0)
  add  r0, 0x36
  ldrb r1, [r0]
  lsl  r0, r1, 3
.close

.create OUT_JBX_GC_STUB, DS_SITE_JBXGRANDCROSS
  ldr  r3, [r15, 0]                     ; r3 is dead here (Divide2 follows)
  bx   r3
  .word jbx_gc_hook | 1
.close

; The French string-table entry of his name (id JB_NAME_STRING; the USA game never reads the French section).
.create OUT_EXPECT_JBXNAMESTR, DS_SITE_JBXNAMESTR
  .word 0x081056A0
.close

.create OUT_JBX_NAME_PTR, DS_SITE_JBXNAMESTR
  .word jbx_name
.close

; ================================================================ module slot
.create OUT_JBX_CODE, DS_SLOT_JBX
.area DS_SLOT_JBX_SIZE

.align 4
jbx_opts:
  .fill JBO_SIZE, 0
jbx_name:                               ; 01 00 <text> 06 0A 00 00 (the engine writes it with JBF_OWNSTATS)
  .fill JB_NAME_BYTES, 0

; ---------------------------------------------------------------- room load (entered from the stub)
jbx_load:
  push {r4-r7}
  ldr  r7, =DS_RAM_JBX
  ldr  r1, =DS_RAM_CORE
  ldr  r0, [r1, CORE_MAGIC]
  ldr  r1, =CORE_MAGIC_VALUE
  cmp  r0, r1
  beq  @@prev
  mov  r0, 0                            ; the core has not run yet (power-on: the first room comes before the first
  mov  r1, JBR_SIZE                     ; in-game frame), so nothing in this block is ours yet
@@clear:
  sub  r1, 4
  str  r0, [r7, r1]
  bne  @@clear
@@prev:
  ldrb r0, [r7, JBR_LIVE]               ; the previous room's Julius (deleted with the room)
  cmp  r0, 0
  beq  @@count
  mov  r0, 0
  strb r0, [r7, JBR_LIVE]
  str  r0, [r7, JBR_ENTITY]
  ldrb r0, [r7, JBR_GCSNAP]
  cmp  r0, 0
  bne  @@count
  bl   jbx_clear_gc                     ; his Grand Cross bit, set by him
@@count:
  ldrh r0, [r7, JBR_LOADS]
  add  r0, 1
  strh r0, [r7, JBR_LOADS]
  ldr  r0, =0xFFFF
  strh r0, [r7, JBR_ROOM]
  bl   jbx_switched_off
  mov  r5, JBS_OFF
  cmp  r0, 0
  bne  @@status
  bl   jbx_room_index                   ; r0 = k or -1
  mov  r5, JBS_NOTLISTED
  cmp  r0, 0
  blt  @@status
  strh r0, [r7, JBR_ROOM]
  mov  r4, r0
  bl   jbx_allowed
  mov  r5, JBS_NOTALLOWED
  cmp  r0, 0
  beq  @@status
  mov  r0, r4
  bl   jbx_killed
  mov  r5, JBS_KILLED
  cmp  r0, 0
  bne  @@status
  mov  r0, DS_ROOM_SLOT_FIRST
  mov  r1, DS_ROOM_SLOT_FIRST + DS_ROOM_SLOT_COUNT - 1
  ldr  r2, =jbx_spawner | 1
  ldr  r3, =GetEntitySlot               ; zero-filled, +0x64 = 0xFF, +8 / +9 = 0xFE, the update, +0x10 = the slot
  bl   ds_call_r3
  mov  r5, JBS_NOSLOT
  cmp  r0, 0
  beq  @@status
  mov  r3, ENT_FLAGS59
  ldrb r1, [r0, r3]
  mov  r2, 2                            ; follow the camera scroll (Entity_Follow_Camera): the spot stays put in the room
  orr  r1, r2
  strb r1, [r0, r3]
  mov  r1, 0
  strh r1, [r0, ENT_VARA]               ; var A 0: his create takes the no-intro path
  strh r1, [r0, ENT_VARB]
  str  r1, [r0, ENT_DRAW]               ; nothing to draw
  str  r1, [r0, 8]                      ; +8..+0xB: as fusecv's spawner (state and timer 0)
  mov  r1, JB_JULIUS_ID
  mov  r3, ENT_ENEMYID
  strb r1, [r0, r3]
  ldrh r0, [r7, JBR_SPAWNERS]
  add  r0, 1
  strh r0, [r7, JBR_SPAWNERS]
  mov  r5, JBS_SPAWNER
@@status:
  strb r5, [r7, JBR_STATUS]
  pop  {r4-r7}
  ldr  r0, =RamBasePtr                  ; the four instructions the stub replaced
  ldr  r2, [r0]
  add  r0, r2, 0
  add  r0, 0x8E
  ldr  r1, =JB_LoadRoomTail             ; r1 is written there before it is read
  bx   r1
  .pool

; ---------------------------------------------------------------- the spawner's update (r0 = spawner)
jbx_spawner:
  push {r4-r7, lr}
  mov  r4, r0
  ldr  r7, =DS_RAM_JBX
  bl   jbx_switched_off                 ; switched off: it waits
  cmp  r0, 0
  bne  @@ret
  ldr  r0, =GlobalFlags
  ldr  r0, [r0]
  ldr  r1, =DS_GF_EVENT
  tst  r0, r1
  bne  @@ret                            ; an event runs (a cutscene, a dialogue): the timers wait
  ldrb r0, [r4, ENT_STATE]
  ldrb r1, [r4, ENT_SUBSTATE]
  cmp  r0, 0
  bne  @@waiting
  add  r1, 1
  strb r1, [r4, ENT_SUBSTATE]
  cmp  r1, JB_SAMPLE_UPDATES
  bcc  @@ret
  ldr  r0, =JB_PlayerPos                ; where Soma stands now
  ldr  r1, [r0]
  str  r1, [r4, ENT_X]
  ldr  r1, [r0, 4]
  str  r1, [r4, ENT_Y]
  mov  r0, 1
  strb r0, [r4, ENT_STATE]
  mov  r0, 0
  strb r0, [r4, ENT_SUBSTATE]
  b    @@ret
@@waiting:
  cmp  r1, JB_SPAWN_UPDATES
  bcs  @@due                            ; held for a palette slot: checked again every frame
  add  r1, 1
  strb r1, [r4, ENT_SUBSTATE]
  cmp  r1, JB_SPAWN_UPDATES
  bcc  @@ret
@@due:
  bl   jbx_palette_free
  cmp  r0, 0
  bne  @@convert
  ldrh r0, [r7, JBR_HOLDS]
  add  r0, 1
  strh r0, [r7, JBR_HOLDS]
  b    @@ret
@@convert:
  bl   jbx_create
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r0 = 1 when one of the room's four palette slots holds his palette or is free. Clobbers r0-r3.
jbx_palette_free:
  ldr  r1, =JB_RoomPalettes
  ldr  r2, =JB_PALETTE
  mov  r3, 0
@@loop:
  ldr  r0, [r1, r3]
  cmp  r0, r2
  beq  @@yes
  cmp  r0, 0
  beq  @@yes
  add  r3, 4
  cmp  r3, 16
  bcc  @@loop
  mov  r0, 0
  bx   lr
@@yes:
  mov  r0, 1
  bx   lr
  .pool

; r4 = the spawner, r7 = RAM: it becomes Julius (no intro), and the create's three side effects are undone.
jbx_create:
  push {r5, r6, lr}
  ldr  r0, =JB_JuliusUpdate
  str  r0, [r4, ENT_UPDATE]
  mov  r0, 0
  strh r0, [r4, ENT_STATE]              ; state and sub-state 0
  ldr  r0, =GlobalFlags
  ldr  r5, [r0]                         ; before: the fight bit, the Grand Cross bit
  lsl  r1, r5, 19
  lsr  r1, r1, 31                       ; bit 12
  strb r1, [r7, JBR_GCSNAP]
  ldr  r0, =DS_CurrentBoss
  ldr  r6, [r0]
  ldr  r0, =DS_PauseFlags
  ldrb r0, [r0]
  push {r0}
  mov  r0, r4
  ldr  r1, =JB_JuliusCreate
  bl   ds_call_r1
  mov  r2, JB_GF_FIGHT                  ; the fight bit back (also after a failed create)
  ldr  r1, =GlobalFlags
  ldr  r0, [r1]
  bic  r0, r2
  and  r5, r2
  orr  r0, r5
  str  r0, [r1]
  ldr  r1, =DS_CurrentBoss              ; the current boss back
  str  r6, [r1]
  pop  {r3}
  mov  r2, JB_PAUSE_MENUS               ; bit 1 of 0x0200A074 back
  and  r3, r2
  ldr  r1, =DS_PauseFlags
  ldrb r0, [r1]
  bic  r0, r2
  orr  r0, r3
  strb r0, [r1]
  ldr  r0, [r4, ENT_UPDATE]
  ldr  r1, =JB_JuliusUpdate
  cmp  r0, r1
  beq  @@made
  ldrh r0, [r7, JBR_FAILED]             ; the create deleted him (no palette or VRAM)
  add  r0, 1
  strh r0, [r7, JBR_FAILED]
  mov  r0, JBS_FAILED
  strb r0, [r7, JBR_STATUS]
  b    @@ret
@@made:
  ldr  r0, =jbx_on_damaged | 1
  mov  r1, ENT_HITCB
  str  r0, [r4, r1]
  ldr  r1, =jbx_opts
  ldrb r0, [r1, JBO_FLAGS]
  lsr  r0, r0, 2                        ; JBF_OWNSTATS
  bcc  @@table
  add  r1, JBO_RECORD                   ; his own record instead of the table's (the create copied those)
  ldrh r0, [r1, REC_HP]
  strh r0, [r4, ENT_HP]
  ldrb r0, [r1, REC_ATK]
  strb r0, [r4, ENT_JATK]
  ldrb r0, [r1, REC_DEF]
  mov  r2, ENT_DEF
  strb r0, [r4, r2]
@@table:
  mov  r0, 1
  strb r0, [r7, JBR_LIVE]
  str  r4, [r7, JBR_ENTITY]
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  str  r0, [r7, JBR_FRAME]
  ldrh r0, [r7, JBR_JULIUS]
  add  r0, 1
  strh r0, [r7, JBR_JULIUS]
  mov  r0, JBS_JULIUS
  strb r0, [r7, JBR_STATUS]
@@ret:
  pop  {r5, r6}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- his on-damaged callback
; CheckCollisions calls it through CallFuncInR3 with r0 = Julius, r1 = the attacker, r2 = the hit record and ignores
; the result.
jbx_on_damaged:
  push {r4-r7, lr}
  mov  r4, r0
  mov  r5, r1
  mov  r6, r2
  ldr  r0, [r4, ENT_UPDATE]
  ldr  r1, =JB_JuliusUpdate
  cmp  r0, r1
  bne  @@ret                            ; his HP ran out (the removal waits or runs): the hit does nothing
  ldrh r0, [r6, 4]                      ; DamageEnemy 0x0806E218, steps 1-5
  ldr  r1, =JB_DamageFormula
  bl   ds_call_r1
  lsl  r3, r0, 16
  asr  r3, r3, 16                       ; base damage (s16)
  mov  r0, r4
  mov  r1, r5
  mov  r2, r6
  ldr  r7, =JB_CalcDamage
  bl   jbx_call_r7
  lsl  r1, r0, 16
  asr  r1, r1, 16                       ; damage (s16)
  mov  r0, 8
  mov  r2, ENT_FLASH
  strb r0, [r4, r2]                     ; the white flash
  ldrh r0, [r4, ENT_HP]
  sub  r0, r0, r1
  strh r0, [r4, ENT_HP]
  mov  r0, r4                           ; r1 = damage
  mov  r2, 0
  ldr  r3, =JB_DamageNumber
  bl   ds_call_r3
  mov  r1, ENT_HP
  ldrsh r0, [r4, r1]
  cmp  r0, 0
  ble  @@lethal
  bl   jbx_hurt
  b    @@ret
@@lethal:
  mov  r0, 1
  strh r0, [r4, ENT_HP]                 ; held at 1 HP: his own code never sees HP <= 0
  ldrb r0, [r4, ENT_JFLAGS]
  mov  r1, JB_GC_DONE
  orr  r0, r1
  strb r0, [r4, ENT_JFLAGS]             ; Grand Cross counts as cast: no new one while the removal waits
  ldr  r0, =jbx_pending | 1
  str  r0, [r4, ENT_UPDATE]
  bl   jbx_room_index                   ; the room he stands in (room entities die on every room change)
  ldr  r7, =DS_RAM_JBX
  strh r0, [r7, JBR_KILLROOM]
  bl   jbx_mark_kill
  ldr  r1, =jbx_opts                    ; his bestiary entry, as a vanilla kill gives it; not with his own stats
  ldrb r0, [r1, JBO_FLAGS]              ; (the Enemy Data page shows enemy record 0x6E: the Garden's Julius)
  lsr  r0, r0, 2                        ; JBF_OWNSTATS
  bcs  @@counted
  ldr  r1, =JB_Bestiary
  ldrb r0, [r1]
  mov  r2, JB_BESTIARY_BIT
  orr  r0, r2
  strb r0, [r1]
@@counted:
  ldrh r0, [r7, JBR_KILLS]
  add  r0, 1
  strh r0, [r7, JBR_KILLS]
  mov  r0, JBS_LETHAL
  strb r0, [r7, JBR_STATUS]
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
jbx_call_r7:
  bx   r7
  .pool

; r4 = Julius, r6 = the hit record: his vanilla callback from 0x080D1A7C on (a stagger every third weapon hit, his hurt
; voice), with the frame its prologue builds; its own pop {r4,r5}; pop {r0}; bx r0 restores r4 / r5 and returns.
jbx_hurt:
  push {r4, r5, lr}
  mov  r5, r6
  ldr  r0, =JB_HurtTail
  bx   r0
  .pool

; ---------------------------------------------------------------- his own stats (JBF_OWNSTATS: the sites above)
; CalcDamageToEnemy, entered from the stub at jbxCalcRecord: r7 = the enemy, r2 / r3 hold arguments, r0 / r1 are
; scratch, lr is on the stack. Leaves r1 = the record's distance from the enemy table in words (the code after the site
; shifts it and adds the table): id * 9, or our record's for our Julius, whose own name popup comes first.
jbx_calc_hook:
  mov  r0, ENT_HITCB
  ldr  r0, [r7, r0]
  ldr  r1, =jbx_on_damaged | 1
  cmp  r0, r1
  beq  @@ours
  mov  r0, r7                           ; the four instructions the stub replaced
  add  r0, ENT_TYPE
  ldrb r0, [r0]
  lsl  r1, r0, 3
  add  r1, r1, r0
  b    @@back
@@ours:
  push {r2, r3}
  mov  r0, r7
  bl   jbx_show_name
  pop  {r2, r3}
  ldr  r1, =jbx_opts + JBO_RECORD       ; both are 4-aligned
  ldr  r0, =JB_EnemyTable
  sub  r1, r1, r0
  lsr  r1, r1, 2
@@back:
  ldr  r0, =JB_CalcRecordTail
  bx   r0
  .pool

; His update's Grand Cross decision, entered from the stub at jbxGrandCross: r5 = Julius, r2 = the enemy table, r4 =
; his HP, r3 scratch. The code after the site reads the u16 at r2 + (r0 + r1) * 4 + 12: the table's HP of his id, or
; (r2 = our record, r0 = r1 = 0) our record's.
jbx_gc_hook:
  mov  r0, ENT_HITCB
  ldr  r0, [r5, r0]
  ldr  r1, =jbx_on_damaged | 1
  cmp  r0, r1
  bne  @@vanilla
  ldr  r2, =jbx_opts + JBO_RECORD
  mov  r0, 0
  mov  r1, 0
  b    @@back
@@vanilla:
  mov  r0, r5                           ; the four instructions the stub replaced
  add  r0, ENT_TYPE
  ldrb r1, [r0]
  lsl  r0, r1, 3
@@back:
  ldr  r3, =JB_GrandCrossTail
  bx   r3
  .pool

; r0 = our Julius: SetEnemyMessage 0x0800EA98 with his own string instead of the name of his enemy id; once per
; entity, like the vanilla popup (the bit set here makes the vanilla call return at once).
jbx_show_name:
  push {r4, r5, lr}
  mov  r5, r0
  add  r5, ENT_NAMED
  ldrb r0, [r5]
  lsr  r0, r0, 1
  bcs  @@ret
  ldr  r4, =RamBasePtr
  ldr  r4, [r4]
  mov  r0, r4
  add  r0, 0x60
  ldr  r1, =JB_MessageReset
  bl   ds_call_r1
  ldr  r1, =JB_MSG_FLAGS
  ldr  r0, [r4, r1]
  ldr  r1, =JB_MSG_BUSY
  tst  r0, r1
  bne  @@named
  ldr  r1, =JB_MSG_KIND
  mov  r0, 2
  strb r0, [r4, r1]
  ldr  r1, =JB_MSG_STRING
  ldr  r0, =JB_NAME_STRING
  strh r0, [r4, r1]
@@named:
  ldrb r0, [r5]
  mov  r1, 1
  orr  r0, r1
  strb r0, [r5]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- after the lethal hit (r0 = Julius)
jbx_pending:
  push {r4, lr}
  mov  r4, r0
  bl   jbx_safe
  cmp  r0, 0
  bne  @@remove
  mov  r0, r4
  ldr  r1, =JB_JuliusUpdate
  bl   ds_call_r1                       ; his own update ends the state (Grand Cross, a scripted move)
  ldr  r0, [r4, ENT_UPDATE]
  ldr  r1, =jbx_pending | 1
  cmp  r0, r1
  bne  @@ret
  bl   jbx_safe
  cmp  r0, 0
  beq  @@ret
@@remove:
  mov  r0, r4
  ldr  r1, =JB_ClearHitBlock            ; no more hits or contact damage
  bl   ds_call_r1
  mov  r0, JB_DIE_FRAMES
  strb r0, [r4, ENT_TIMER]
  ldr  r0, =jbx_dying | 1
  str  r0, [r4, ENT_UPDATE]
  ldr  r0, =JB_DIE_SOUND
  ldr  r1, =PlaySound
  bl   ds_call_r1
  ldr  r1, =DS_RAM_JBX
  mov  r0, JBS_REMOVING
  strb r0, [r1, JBR_STATUS]
@@ret:
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

; r4 = Julius: r0 = 1 when his state allows the removal (not JB_UNSAFE, below 16). Clobbers r0, r1.
jbx_safe:
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 16
  bcs  @@no
  ldr  r1, =JB_UNSAFE
  lsr  r1, r0
  mov  r0, 1
  bic  r0, r1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr
  .pool

; the dying Julius (r0): the common enemy death effect; UpdateEntities deletes him after its last frame
jbx_dying:
  push {r4, r5, lr}
  mov  r5, r0
  mov  r1, 15
  ldr  r2, =0x00200000                  ; x spread 32 px
  ldr  r3, =0x00300000                  ; y spread 48 px
  ldr  r4, =JB_DeathFlames
  bl   jbx_call_r4
  mov  r0, ENT_FLAGS59
  ldrb r0, [r5, r0]
  lsl  r0, r0, 28                       ; bit 3: the effect is over
  bpl  @@ret
  ldr  r4, =DS_RAM_JBX
  mov  r0, 0
  strb r0, [r4, JBR_LIVE]
  str  r0, [r4, JBR_ENTITY]
  ldrh r0, [r4, JBR_REMOVED]
  add  r0, 1
  strh r0, [r4, JBR_REMOVED]
  mov  r0, JBS_REMOVED
  strb r0, [r4, JBR_STATUS]
  ldrb r0, [r4, JBR_GCSNAP]
  cmp  r0, 0
  bne  @@ret
  bl   jbx_clear_gc
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
jbx_call_r4:
  bx   r4
  .pool

; ---------------------------------------------------------------- helpers
; r0 = 1 when the core runs and its kill switch or this module's hook-off bit is set. Clobbers r0-r2.
jbx_switched_off:
  ldr  r1, =DS_RAM_CORE
  ldr  r0, [r1, CORE_MAGIC]
  ldr  r2, =CORE_MAGIC_VALUE
  cmp  r0, r2
  bne  @@on                             ; not initialised yet: nothing is switched off
  ldrb r0, [r1, CORE_KILL]
  cmp  r0, 0
  bne  @@off
  ldrh r0, [r1, CORE_HOOKOFF]
  lsr  r0, r0, DS_HOOK_JBX + 1          ; C = this module's bit
  bcs  @@off
@@on:
  mov  r0, 0
  bx   lr
@@off:
  mov  r0, 1
  bx   lr
  .pool

; r0 = the index of CurrentRoomPtr in the option block's room list, or -1. Clobbers r0-r3.
jbx_room_index:
  push {r4}
  ldr  r3, =jbx_opts
  ldrh r1, [r3, JBO_COUNT]
  ldr  r2, [r3, JBO_ROOMS]
  ldr  r3, =CurrentRoomPtr
  ldr  r3, [r3]
  mov  r0, 0
@@loop:
  cmp  r0, r1
  bcs  @@none
  ldr  r4, [r2]
  add  r2, 4
  cmp  r4, r3
  beq  @@ret
  add  r0, 1
  b    @@loop
@@none:
  mov  r0, 0
  mvn  r0, r0
@@ret:
  pop  {r4}
  bx   lr
  .pool

; r0 = k: r0 = its allowed bit. Clobbers r0-r3.
jbx_allowed:
  ldr  r3, =jbx_opts
  add  r3, JBO_ALLOWED
  lsr  r1, r0, 3
  ldrb r1, [r3, r1]
  mov  r2, 7
  and  r2, r0
  lsr  r1, r2
  mov  r0, 1
  and  r0, r1
  bx   lr
  .pool

; r0 = k: r0 = its saved kill bit. Clobbers r0-r3.
jbx_killed:
  ldr  r3, =jbx_opts
  add  r3, JBO_KILLOFS
  lsr  r1, r0, 3
  lsl  r1, r1, 1
  ldrh r1, [r3, r1]
  ldr  r2, =JB_Ewram
  ldrb r1, [r2, r1]
  mov  r2, 7
  and  r2, r0
  lsr  r1, r2
  mov  r0, 1
  and  r0, r1
  bx   lr
  .pool

; r0 = k (-1: not a listed room): sets the saved kill bit of room k; with JBF_AREA those of every allowed room.
; Preserves r4-r7.
jbx_mark_kill:
  push {r4-r6, lr}
  ldr  r4, =jbx_opts
  ldr  r5, =JB_Ewram
  ldrb r1, [r4, JBO_FLAGS]
  lsr  r1, r1, 1                        ; C = JBF_AREA
  bcs  @@area
  cmp  r0, 0
  blt  @@ret
  lsr  r2, r0, 3
  lsl  r2, r2, 1
  add  r2, r2, r4
  add  r2, JBO_KILLOFS
  ldrh r2, [r2]
  mov  r3, 7
  and  r3, r0
  mov  r1, 1
  lsl  r1, r3
  ldrb r3, [r5, r2]
  orr  r3, r1
  strb r3, [r5, r2]
  b    @@ret
@@area:
  mov  r6, 0
@@next:
  mov  r1, r4
  add  r1, JBO_ALLOWED
  ldrb r1, [r1, r6]
  lsl  r2, r6, 1
  add  r2, r2, r4
  add  r2, JBO_KILLOFS
  ldrh r2, [r2]
  ldrb r3, [r5, r2]
  orr  r3, r1
  strb r3, [r5, r2]
  add  r6, 1
  cmp  r6, JB_KILL_BYTES
  bcc  @@next
@@ret:
  pop  {r4-r6}
  pop  {r0}
  bx   r0
  .pool

; GlobalFlags &= ~0x1000. Clobbers r0-r2.
jbx_clear_gc:
  ldr  r1, =GlobalFlags
  ldr  r0, [r1]
  ldr  r2, =JB_GF_GRANDCROSS
  bic  r0, r2
  str  r0, [r1]
  bx   lr
  .pool

.endarea
.close
