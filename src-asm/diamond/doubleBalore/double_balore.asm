; double_balore.asm - DiamondSoul "Double Balore (second round)" (armips v0.11.0, Thumb). Our own work. EXPERIMENTAL.
; Research and the plan: docs/re/diamond/double-balore.md (sections 4.7 and 6); user guide docs/DIAMONDSOUL.md
; "Double Balore (second round)". Engine side: src/engines/diamond/mods/doubleBalore.ts (option block, checks, spoiler).
;
; Two Balores cannot fight at the same time without heavy workarounds (double-balore.md 4.2-4.6: a plain copy crashes
; the game when its first hand appears, two bodies fill all 46 room slots in phase 2, shared palette fades blacken the
; other one). So the second Balore comes when the first has faded out: one Balore on screen at a time, every palette,
; graphics and VRAM resource of the first reused, nothing beyond vanilla use. No vanilla byte is changed.
;
; Frame hook 9 (DS_HOOK_DOUBLEBALORE), in Balore's room (boss context: enemy id 0x6D; not in the [0x0200008E] & 0x40
; mode, where his update has a state of its own). The hook runs before the room entities in each frame and not at
; all while the game freezes them (hit-stop, menus), so every step below sees the state the entities left last frame.
;   * his cutscene entity (0x080B6881) in the room = a new visit (first visit, reload, QoL softcore death): IDLE;
;   * a Balore body (BaloreUpdate) that is not ours and not dying = round 1 (ROUND1): every frame the palette entries
;     of his body and hands (+0x2C) are noted (by the trigger his hands have retracted and hide);
;   * round 1 in his death state (4) at substate DBO_TRIGGER (5: his fades are done, his rewards not yet called):
;       1. the rows a fresh Balore asks LoadPalette for: body entry = DBO_BODYROW (7), hand entries = DBO_HANDROW
;          (15). LoadPalette reuses an entry only when pointer AND row match, Balore's fades rewrite the row, and his
;          code never checks LoadPalette's -1 (a missed match writes a row byte into the player entity: the crash of
;          the naive copy). Nobody shows these entries any more, so nothing flickers;
;       2. his hands and arms that wait for a command leave through their own exits: hand state 10, arm state 3 (heap
;          block and affine matrices freed, deleted). Every real kill passes his phase-2 threshold (1999 HP) first,
;          so his hands have retracted and hide in hand state 9 when he dies, waiting for a command from his slot;
;       3. with at least DBO_MINFREE free room slots (his body, three parts, two hands and two arms; fewer could leave
;          a body without its parts), ds_spawn a Balore (uid 0x3C, var A 0 = straight into the fight: fight graphics,
;          three parts, current boss, fight bit; his own entry: hands fly in, the body descends and fades in) on the
;          room's Balore spot, HP = DBO_HP. Refused (or no room): tried again next frame while round 1 is still at the
;          trigger substate (DBO_TRIES).
;   * ROUND2: round 1 reaching DBO_REWARD (6: 32 frames, then SpawnSoulForBoss / Create_BossOrb, then BaloreUpdate
;     deletes him) is deleted at once, as BaloreUpdate would right after the two calls: round 1 gives no orb, no soul,
;     no BossFlags bit, the fight bit stays on, the doors stay shut. While round 2 runs his entry, the noted hand
;     entries not yet taken by one of his hands are put back at DBO_HANDROW just before each hand asks (his timer 56
;     and 24). Round 2 gone (his vanilla death: one orb, one soul, BossFlags bit 6, fight bit off) -> DONE;
;   * FAILED (fallback): round 1 passed the trigger substate without a round 2 (refused every time, or the hooks were
;     off): nothing is done, round 1 keeps his vanilla rewards.
; Each Balore gives his EXP (EnemyCheckDrops at the killing blow). The game's RNG is never used by this module.

; ---------------------------------------------------------------- vanilla (checked against the clean USA ROM)
DB_ID             equ 0x6D
DB_DYING          equ 4                     ; his death state (FUN_080B594C, substates 0-6)
DB_ENTRY          equ 1                     ; body state 1: entry (substate 1: hands at timer 56 and 24)
DB_ENTRY_HANDS    equ 1
DB_HAND_T1        equ 56                    ; FUN_080B569C: left hand (room 64,128) when the timer reads 56
DB_HAND_T2        equ 24                    ; ... right hand (room 448,128) at 24
DB_HAND_RETIRE    equ 10                    ; hand state 10: FUN_0806C250(+0x28), affine matrix freed, DeleteEntity
DB_ARM_RETIRE     equ 3                     ; arm state 3: affine matrix freed, DeleteEntity
DB_MODE_ALT       equ 0x40                  ; [0x0200008E] & 0x40: the alternative mode (BaloreUpdate state 5)
DB_REC            equ 0x00                  ; spawn record of uid 0x3C in DS_RAM_CORE_2
DB_UID            equ 0x3C                  ; SPAWN_UID_RESERVED: the round-2 Balore
PAL_FIRST         equ 0x0A                  ; room OBJ palette entries 0x0A..0x0D (LoadPalette)
PAL_COUNT         equ 4
ENT_TIMER         equ 0x0D
ENT_OWNER         equ 0x18                  ; u32 hand / arm: their body (FUN_080B4FB0)
ENT_PALENT        equ 0x2C                  ; u8  the entity's room OBJ palette entry (LoadPalette's result)
ENT_UIDOFF        equ 0x37
.definelabel DB_ModeByte,   0x0200008E
.definelabel DB_PalRows,    0x020003F0      ; u8[4] row ("sub") of entries 0x0A..0x0D (LoadPalette matches it)
.definelabel DB_Cutscene,   0x080B6881      ; BaloreCutscene (literal 0x080B67C4)
.definelabel DB_HandUpdate, 0x080B4C7D      ; his hand (literal 0x080B4FD0)
.definelabel DB_ArmUpdate,  0x080B4A29      ; its arm (literal 0x080B5054)

; ---------------------------------------------------------------- option block db_opts (written by the engine)
DBO_FLAGS         equ 0x00   ; u8  DBF_*
DBO_PCT           equ 0x01   ; u8  round 2's share of his HP (for the spoiler and the harness; DBO_HP is used)
DBO_X             equ 0x02   ; s16 round 2's spawn x (room pixels: the room record of Balore in this ROM)
DBO_Y             equ 0x04   ; s16 ... y (BaloreCreate lifts the body 16 px, as for the real one)
DBO_HP            equ 0x06   ; u16 round 2's HP
DBO_MAXHP         equ 0x08   ; u16 his HP in this ROM (enemy table)
DBO_TRIGGER       equ 0x0A   ; u8  round 1's death substate that brings round 2 (5)
DBO_REWARD        equ 0x0B   ; u8  round 1's death substate that ends with his rewards (6): deleted on entering it
DBO_TRIES         equ 0x0C   ; u8  spawn attempts (one per frame at the trigger substate) before the fallback
DBO_BODYROW       equ 0x0D   ; u8  the body row a fresh Balore asks for (7)
DBO_HANDROW       equ 0x0E   ; u8  the hand row a fresh hand asks for (15)
DBO_MINFREE       equ 0x0F   ; u8  free room slots needed before the spawn (body, 3 parts, 2 hands, 2 arms: 8)
DBO_UPDATE        equ 0x10   ; u32 BaloreUpdate (enemy table 0x6D, checked by the engine)
DBO_SIZE          equ 0x14

DBF_ON            equ 0x01

; ---------------------------------------------------------------- RAM (DS_RAM_DOUBLEBALORE, 0x10 bytes)
DBR_STATE         equ 0x00   ; u8  DBS_*
DBR_STATUS        equ 0x01   ; u8  DBST_* (last event, for the emulator harness)
DBR_TRIES         equ 0x02   ; u8  spawn attempts this fight
DBR_FIGHTS        equ 0x03   ; u8  fights seen (round 1 adopted)
DBR_ROUND1        equ 0x04   ; u32 round 1's body (0 once deleted)
DBR_ROUND2        equ 0x08   ; u32 round 2's body
DBR_PALBODY       equ 0x0C   ; u8  round 1's body palette entry (0 = not seen)
DBR_PALHAND0      equ 0x0D   ; u8  round 1's hand palette entries (0 = not seen)
DBR_PALHAND1      equ 0x0E
DBR_EVENTS        equ 0x0F   ; u8  DBE_* (sticky for this fight)
DBR_SIZE          equ 0x10

DBS_IDLE          equ 0
DBS_ROUND1        equ 1
DBS_ROUND2        equ 2
DBS_DONE          equ 3      ; round 2 gone (his vanilla death gave the rewards)
DBS_FAILED        equ 4      ; no round 2: round 1 keeps his vanilla rewards

DBST_NONE         equ 0
DBST_VISIT        equ 1      ; his cutscene: a new visit
DBST_FIGHT        equ 2      ; round 1 adopted
DBST_SPAWNED      equ 3      ; round 2 placed
DBST_RETRY        equ 4      ; Load_Entity refused round 2 (or his create deleted himself): trying again
DBST_GAVEUP       equ 5      ; past the trigger without a round 2: vanilla rewards for round 1
DBST_DELETED      equ 6      ; round 1 removed at his reward point
DBST_DONE         equ 7      ; round 2 gone
DBST_LOST         equ 8      ; round 1 vanished without us (room change, reload)

DBE_ROWS          equ 0x01   ; the palette rows were set for round 2
DBE_SPAWNED       equ 0x02
DBE_DELETED       equ 0x04   ; round 1 deleted before his reward calls
DBE_FALLBACK      equ 0x08
DBE_DONE          equ 0x10
DBE_REARMED       equ 0x20   ; a hand row was put back during round 2's entry (something had changed it)

; ================================================================ module slot
.create OUT_DOUBLEBALORE_CODE, DS_SLOT_DOUBLEBALORE
.area DS_SLOT_DOUBLEBALORE_SIZE

.align 4
db_opts:
  .byte 0                               ; +0x00 flags (engine)
  .byte 100                             ; +0x01 round 2 HP % (engine; the registry default)
  .halfword 256                         ; +0x02 x (engine, from the room record)
  .halfword 128                         ; +0x04 y
  .halfword 0                           ; +0x06 round 2 HP (engine)
  .halfword 0                           ; +0x08 his HP (engine)
  .byte 5                               ; +0x0A trigger substate
  .byte 6                               ; +0x0B reward substate
  .byte 30                              ; +0x0C tries
  .byte 7                               ; +0x0D body row
  .byte 15                              ; +0x0E hand row
  .byte 8                               ; +0x0F free room slots needed
  .word 0                               ; +0x10 BaloreUpdate (engine, from the ROM)
db_opts_end:

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
db_frame:
  push {r4-r7, lr}
  ldr  r7, =db_opts
  ldrb r1, [r7, DBO_FLAGS]
  lsl  r1, r1, 31                       ; DBF_ON
  bpl  @@out
  ldrb r1, [r0, BC_BOSSID]
  cmp  r1, DB_ID
  bne  @@out
  ldr  r1, =DB_ModeByte
  ldrb r1, [r1]
  mov  r2, DB_MODE_ALT
  tst  r1, r2
  bne  @@out
  ldr  r6, =DS_RAM_DOUBLEBALORE
  bl   db_scan                          ; r4 = a body that is not ours, r5 = ours, r0 = 1: his cutscene entity is here
  cmp  r0, 0
  beq  @@state
  ldrb r0, [r6, DBR_STATE]              ; a new visit (the cutscene waits for Soma or plays): forget the last fight
  cmp  r0, DBS_IDLE
  beq  @@out
  bl   db_reset
  b    @@out
@@state:
  ldrb r0, [r6, DBR_STATE]
  cmp  r0, DBS_ROUND1
  beq  @@round1
  cmp  r0, DBS_ROUND2
  beq  @@round2
  cmp  r5, 0                            ; IDLE, DONE, FAILED: a Balore that fights and no round 2 = a new fight
  bne  @@out
  cmp  r4, 0
  beq  @@out
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, DB_DYING
  beq  @@out
  bl   db_new_fight
@@round1:
  bl   db_round1
  b    @@out
@@round2:
  bl   db_round2
@@out:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r7 = db_opts. Room slots: r4 = the first Balore body (BaloreUpdate) that is not ours, r5 = ours (uid 0x3C), 0 =
; none; r0 = 1 when his cutscene entity is in the room. Clobbers r1-r3.
db_scan:
  push {r6}
  mov  r4, 0
  mov  r5, 0
  mov  r6, 0
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@next
  ldr  r2, =DB_Cutscene
  cmp  r1, r2
  bne  @@body
  mov  r6, 1
  b    @@next
@@body:
  ldr  r2, [r7, DBO_UPDATE]
  cmp  r1, r2
  bne  @@next
  mov  r2, ENT_UIDOFF
  ldrb r1, [r0, r2]
  cmp  r1, DB_UID
  bne  @@first
  cmp  r5, 0
  bne  @@next
  mov  r5, r0
  b    @@next
@@first:
  cmp  r4, 0
  bne  @@next
  mov  r4, r0
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r0, r6
  pop  {r6}
  bx   lr
  .pool

; r6 = RAM: back to IDLE (the fight counter stays)
db_reset:
  mov  r0, DBS_IDLE
  strb r0, [r6, DBR_STATE]
  mov  r0, 0
  strb r0, [r6, DBR_TRIES]
  str  r0, [r6, DBR_ROUND1]
  str  r0, [r6, DBR_ROUND2]
  strb r0, [r6, DBR_PALBODY]
  strb r0, [r6, DBR_PALHAND0]
  strb r0, [r6, DBR_PALHAND1]
  strb r0, [r6, DBR_EVENTS]
  mov  r0, DBST_VISIT
  strb r0, [r6, DBR_STATUS]
  bx   lr

; r4 = round 1, r6 = RAM: a new fight
db_new_fight:
  mov  r0, 0
  strb r0, [r6, DBR_TRIES]
  str  r0, [r6, DBR_ROUND2]
  strb r0, [r6, DBR_PALBODY]
  strb r0, [r6, DBR_PALHAND0]
  strb r0, [r6, DBR_PALHAND1]
  strb r0, [r6, DBR_EVENTS]
  str  r4, [r6, DBR_ROUND1]
  mov  r0, DBS_ROUND1
  strb r0, [r6, DBR_STATE]
  mov  r0, DBST_FIGHT
  strb r0, [r6, DBR_STATUS]
  ldrb r0, [r6, DBR_FIGHTS]
  add  r0, 1
  strb r0, [r6, DBR_FIGHTS]
  bx   lr

; r4 -> r0 = 1 when r4 is a Balore body (BaloreUpdate) that is not ours. r7 = db_opts. Clobbers r1, r2.
db_is_round1:
  mov  r0, 0
  cmp  r4, 0
  beq  @@ret
  ldr  r1, [r4, ENT_UPDATE]
  ldr  r2, [r7, DBO_UPDATE]
  cmp  r1, r2
  bne  @@ret
  mov  r2, ENT_UIDOFF
  ldrb r1, [r4, r2]
  cmp  r1, DB_UID
  beq  @@ret
  mov  r0, 1
@@ret:
  bx   lr

; r5 -> r0 = 1 when r5 is our Balore body (BaloreUpdate, uid 0x3C). r7 = db_opts. Clobbers r1, r2.
db_is_round2:
  mov  r0, 0
  cmp  r5, 0
  beq  @@ret
  ldr  r1, [r5, ENT_UPDATE]
  ldr  r2, [r7, DBO_UPDATE]
  cmp  r1, r2
  bne  @@ret
  mov  r2, ENT_UIDOFF
  ldrb r1, [r5, r2]
  cmp  r1, DB_UID
  bne  @@ret
  mov  r0, 1
@@ret:
  bx   lr

; ROUND1: r6 = RAM, r7 = db_opts
db_round1:
  push {lr}
  ldr  r4, [r6, DBR_ROUND1]
  bl   db_is_round1
  cmp  r0, 0
  bne  @@there
  bl   db_reset                         ; he vanished without us (room change, reload): wait for the next fight
  mov  r0, DBST_LOST
  strb r0, [r6, DBR_STATUS]
  b    @@ret
@@there:
  bl   db_note_palettes
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, DB_DYING
  bne  @@ret
  ldrb r0, [r4, ENT_SUBSTATE]
  ldrb r1, [r7, DBO_TRIGGER]
  cmp  r0, r1
  bcc  @@ret                            ; his death fades still run
  bne  @@fallback                       ; past the trigger without a round 2: his own rewards
  ldrb r0, [r6, DBR_TRIES]
  ldrb r1, [r7, DBO_TRIES]
  cmp  r0, r1
  bcs  @@fallback
  bl   db_takeover
  b    @@ret
@@fallback:
  mov  r0, DBS_FAILED
  strb r0, [r6, DBR_STATE]
  mov  r0, DBST_GAVEUP
  strb r0, [r6, DBR_STATUS]
  ldrb r0, [r6, DBR_EVENTS]
  mov  r1, DBE_FALLBACK
  orr  r0, r1
  strb r0, [r6, DBR_EVENTS]
@@ret:
  pop  {r0}
  bx   r0

; r4 = round 1, r6 = RAM: notes the palette entries of his body and of his hands (hands: +0x18 = r4). Clobbers r0-r3.
db_note_palettes:
  push {r5}
  mov  r1, ENT_PALENT
  ldrb r0, [r4, r1]
  mov  r1, r0
  sub  r1, PAL_FIRST
  cmp  r1, PAL_COUNT - 1
  bhi  @@hands
  strb r0, [r6, DBR_PALBODY]
@@hands:
  ldr  r5, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r5]
  ldr  r2, =DB_HandUpdate
  cmp  r1, r2
  bne  @@next
  ldr  r1, [r5, ENT_OWNER]
  cmp  r1, r4
  bne  @@next
  mov  r1, ENT_PALENT
  ldrb r0, [r5, r1]
  mov  r1, r0
  sub  r1, PAL_FIRST
  cmp  r1, PAL_COUNT - 1
  bhi  @@next
  ldrb r1, [r6, DBR_PALHAND0]
  cmp  r1, r0
  beq  @@next
  ldrb r2, [r6, DBR_PALHAND1]
  cmp  r2, r0
  beq  @@next
  cmp  r1, 0
  bne  @@second
  strb r0, [r6, DBR_PALHAND0]
  b    @@next
@@second:
  cmp  r2, 0
  bne  @@next
  strb r0, [r6, DBR_PALHAND1]
@@next:
  add  r5, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  pop  {r5}
  bx   lr
  .pool

; r0 = palette entry, r1 = row: sets the entry's row byte (entries 0x0A..0x0D only). Clobbers r2, r3.
db_set_row:
  mov  r2, r0
  sub  r2, PAL_FIRST
  cmp  r2, PAL_COUNT - 1
  bhi  @@ret
  ldr  r3, =DB_PalRows
  strb r1, [r3, r2]
@@ret:
  bx   lr
  .pool

; r4 = round 1 (death substate DBO_TRIGGER), r6 = RAM, r7 = db_opts: rows, retired hands, round 2
db_takeover:
  push {lr}
  mov  r1, ENT_PALENT                   ; 1. the rows a fresh Balore and his hands ask LoadPalette for
  ldrb r0, [r4, r1]
  ldrb r1, [r7, DBO_BODYROW]
  bl   db_set_row
  ldrb r0, [r6, DBR_PALHAND0]
  ldrb r1, [r7, DBO_HANDROW]
  bl   db_set_row
  ldrb r0, [r6, DBR_PALHAND1]
  ldrb r1, [r7, DBO_HANDROW]
  bl   db_set_row
  ldrb r0, [r6, DBR_EVENTS]
  mov  r1, DBE_ROWS
  orr  r0, r1
  strb r0, [r6, DBR_EVENTS]
  bl   db_retire                        ; 2. his hands and arms that still wait for a command: their own exits
  bl   db_free_slots                    ; 3. room for all of him (a body without its parts would be half a face)
  ldrb r1, [r7, DBO_MINFREE]
  cmp  r0, r1
  bcs  @@room
  mov  r0, 0
  b    @@spawned
@@room:
  ldr  r3, =DS_RAM_CORE_2 + DB_REC      ;    the second Balore on the room's Balore spot
  ldrh r1, [r7, DBO_X]
  strh r1, [r3, 0]
  ldrh r1, [r7, DBO_Y]
  strh r1, [r3, 2]
  mov  r1, DB_UID
  strb r1, [r3, 4]
  mov  r1, 1
  strb r1, [r3, 5]                      ; type 1 = enemy
  mov  r1, DB_ID
  strb r1, [r3, 6]
  mov  r1, 0
  strb r1, [r3, 7]
  strh r1, [r3, 8]                      ; var A 0: straight into the fight (no cutscene)
  strh r1, [r3, 10]                     ; var B 0
  mov  r0, r3
  bl   ds_spawn
@@spawned:
  ldrb r1, [r6, DBR_TRIES]
  add  r1, 1
  strb r1, [r6, DBR_TRIES]
  cmp  r0, 0
  bne  @@ok
  mov  r0, DBST_RETRY
  strb r0, [r6, DBR_STATUS]
  b    @@ret
@@ok:
  str  r0, [r6, DBR_ROUND2]
  ldrh r1, [r7, DBO_HP]
  strh r1, [r0, ENT_HP]
  mov  r0, DBS_ROUND2
  strb r0, [r6, DBR_STATE]
  mov  r0, DBST_SPAWNED
  strb r0, [r6, DBR_STATUS]
  ldrb r0, [r6, DBR_EVENTS]
  mov  r1, DBE_SPAWNED
  orr  r0, r1
  strb r0, [r6, DBR_EVENTS]
@@ret:
  pop  {r0}
  bx   r0
  .pool

; -> r0 = free room slots (0x1B..0x48; the range GetRoomEntitySlot uses outside the [0x0200008E] & 0x40 mode).
; Clobbers r1-r3.
db_free_slots:
  mov  r0, 0
  ldr  r1, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r2, [r1]
  cmp  r2, 0
  bne  @@next
  add  r0, 1
@@next:
  add  r1, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  bx   lr
  .pool

; r4 = round 1: every hand (state DB_HAND_RETIRE) and arm (state DB_ARM_RETIRE) whose body (+0x18) is r4 leaves through
; its own exit. Killed in phase 2 he leaves them hidden (hand state 9) waiting for a command; they read his slot every
; frame and hold heap blocks and affine matrices. Clobbers r0-r3.
db_retire:
  push {r5}
  ldr  r5, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r5]
  ldr  r2, =DB_HandUpdate
  cmp  r1, r2
  bne  @@arm
  mov  r0, DB_HAND_RETIRE
  b    @@owner
@@arm:
  ldr  r2, =DB_ArmUpdate
  cmp  r1, r2
  bne  @@next
  mov  r0, DB_ARM_RETIRE
@@owner:
  ldr  r1, [r5, ENT_OWNER]
  cmp  r1, r4
  bne  @@next
  strb r0, [r5, ENT_STATE]
@@next:
  add  r5, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  pop  {r5}
  bx   lr
  .pool

; ROUND2: r6 = RAM, r7 = db_opts
db_round2:
  push {lr}
  ldr  r4, [r6, DBR_ROUND1]
  bl   db_is_round1
  cmp  r0, 0
  beq  @@gone1
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, DB_DYING
  bne  @@round2
  ldrb r0, [r4, ENT_SUBSTATE]
  ldrb r1, [r7, DBO_REWARD]
  cmp  r0, r1
  bcc  @@round2
  ; his reward point: deleted now, before his update calls SpawnSoulForBoss and Create_BossOrb (BaloreUpdate deletes
  ; him right after them), so only round 2's death gives an orb and a soul
  mov  r0, r4
  ldr  r1, =DeleteEntity
  bl   ds_call_r1
  ldrb r0, [r6, DBR_EVENTS]
  mov  r1, DBE_DELETED
  orr  r0, r1
  strb r0, [r6, DBR_EVENTS]
  mov  r0, DBST_DELETED
  strb r0, [r6, DBR_STATUS]
@@gone1:
  mov  r0, 0
  str  r0, [r6, DBR_ROUND1]
@@round2:
  ldr  r5, [r6, DBR_ROUND2]
  bl   db_is_round2
  cmp  r0, 0
  bne  @@entry
  mov  r0, DBS_DONE                     ; round 2 gone: his vanilla death gave the orb, the soul and the flag
  strb r0, [r6, DBR_STATE]
  mov  r0, DBST_DONE
  strb r0, [r6, DBR_STATUS]
  ldrb r0, [r6, DBR_EVENTS]
  mov  r1, DBE_DONE
  orr  r0, r1
  strb r0, [r6, DBR_EVENTS]
  b    @@ret
@@entry:
  ldrb r0, [r5, ENT_STATE]              ; his entry: just before each hand asks for its palette
  cmp  r0, DB_ENTRY
  bne  @@ret
  ldrb r0, [r5, ENT_SUBSTATE]
  cmp  r0, DB_ENTRY_HANDS
  bne  @@ret
  ldrb r0, [r5, ENT_TIMER]
  cmp  r0, DB_HAND_T1
  beq  @@rearm
  cmp  r0, DB_HAND_T2
  bne  @@ret
@@rearm:
  ldrb r0, [r6, DBR_PALHAND0]
  bl   db_rearm
  ldrb r0, [r6, DBR_PALHAND1]
  bl   db_rearm
@@ret:
  pop  {r0}
  bx   r0
  .pool

; r0 = a hand palette entry of round 1, r5 = round 2, r6 = RAM, r7 = db_opts: the entry back at DBO_HANDROW unless one
; of round 2's hands already uses it (its fade-in runs there) or it is already there. Clobbers r0-r3.
db_rearm:
  push {r4, lr}
  mov  r4, r0
  sub  r0, PAL_FIRST
  cmp  r0, PAL_COUNT - 1
  bhi  @@ret
  ldr  r1, =DB_PalRows
  ldrb r1, [r1, r0]
  ldrb r2, [r7, DBO_HANDROW]
  cmp  r1, r2
  beq  @@ret                            ; already at the hands' first row
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  ldr  r2, =DB_HandUpdate
  cmp  r1, r2
  bne  @@next
  ldr  r1, [r0, ENT_OWNER]
  cmp  r1, r5
  bne  @@next
  mov  r2, ENT_PALENT
  ldrb r1, [r0, r2]
  cmp  r1, r4
  beq  @@ret                            ; taken by round 2's first hand
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r0, r4
  ldrb r1, [r7, DBO_HANDROW]
  bl   db_set_row
  ldrb r0, [r6, DBR_EVENTS]
  mov  r1, DBE_REARMED
  orr  r0, r1
  strb r0, [r6, DBR_EVENTS]
@@ret:
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

db_end:
.endarea
.close
