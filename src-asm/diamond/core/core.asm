; core.asm - DiamondSoul runtime core (armips v0.11.0, Thumb). Our own work.
;
; Written by the engine whenever an enabled mod needs a frame hook, a spawn or the boss context
; (docs/DIAMONDSOUL-DESIGN.md 2.4, docs/DIAMONDSOUL.md "Runtime core"):
;   * frame dispatcher on the HP-display entity's update literal 0x08043104 (the per-frame hook technique of
;     Xanthus's XanHooks; this code is ours): vanilla HPDisplayUpdate first, then housekeeping and the boss
;     context, then the 16-entry hook table in index order (a hook whose bit is set in the debug hook-off mask
;     CORE_HOOKOFF is skipped);
;   * input-lock stamp: an 8-byte stub at SetInputOverride 0x080009A0 records the frame of every forced-input
;     call (cutscenes, boss-door walk-ins) and continues the vanilla routine;
;   * boss context shared by every boss mod (room scan, gates, armed-frame counter);
;   * call veneers, a private PRNG, and ds_spawn (Load_Entity on a record in DiamondSoul RAM).
;
; Outputs: CORE_CODE (core slot), CORE_FRAMEHOOK / CORE_STAMPSTUB (vanilla sites), EXPECT_* (the vanilla
; instructions the engine checks before writing those sites; assembled here from mnemonics, nothing is copied
; from the ROM).

; ================================================================ vanilla sites
.create OUT_EXPECT_FRAMEHOOK, DS_SITE_FRAMEHOOK
  .word HPDisplayUpdate                 ; 0x0804306D, the HP-display entity's update function
.close

.create OUT_EXPECT_INPUTSTAMP, DS_SITE_INPUTSTAMP
  push {r4, r5, lr}
  add  r4, r0, 0                        ; vanilla encodes these moves as adds #0
  add  r5, r1, 0
  ldr  r0, [r15, 0x30]                  ; literal 0x080009D8 (= RamBasePtr)
.close

.create OUT_CORE_FRAMEHOOK, DS_SITE_FRAMEHOOK
  .word ds_dispatch | 1
.close

.create OUT_CORE_STAMPSTUB, DS_SITE_INPUTSTAMP
  ldr  r3, [r15, 0]                     ; r2/r3 are dead at SetInputOverride entry (both written before use)
  bx   r3
  .word ds_input_stamp | 1
.close

; ================================================================ core slot
.create OUT_CORE_CODE, DS_SLOT_CORE
.area DS_SLOT_CORE_SIZE

.align 4
ds_hook_table:                          ; 16 frame hooks, written by the engine (0 = off); index order = call order
  .fill 16 * 4, 0

ds_core_opts:                           ; 16 bytes, written by the engine
  .byte 0                               ; +0 flags: bit 0 = test build (DEBUG gym present)
  .byte DS_LAYOUT_VERSION               ; +1 layout version this code was built for
  .fill 14, 0

ds_boss_table:                          ; (enemy id, BossFlags bit index); ids per DSVEdit, bits checked against the
  .byte 0x21, 0x0B                      ; Creaking Skull   inside boss doors (special object 2/4 var B)
  .byte 0x36, 0x0A                      ; Manticore
  .byte 0x3C, 0x0F                      ; Great Armor
  .byte 0x45, 0x0C                      ; Big Golem
  .byte 0x6A, 0x04                      ; Headhunter
  .byte 0x6B, 0x01                      ; Death
  .byte 0x6C, 0x05                      ; Legion
  .byte 0x6D, 0x06                      ; Balore
  .byte 0x6E, 0x02                      ; Julius Belmont
  .byte 0x6F, 0x00                      ; Graham
  .byte 0x70, 0x07                      ; Chaos (sets the fight bit too: design section 1 row 1)
  .byte 0xFF, 0xFF

; ---------------------------------------------------------------- veneers (vanilla code is out of BL range)
.align 2
ds_call_r0:
  bx   r0
ds_call_r1:
  bx   r1
ds_call_r2:
  bx   r2
ds_call_r3:
  bx   r3

; ---------------------------------------------------------------- frame dispatcher
; r0 = HP-display entity (argument of the vanilla update). Preserves r4-r7 for UpdateEntities.
ds_dispatch:
  push {r4-r7, lr}
  ldr  r1, =HPDisplayUpdate
  bl   ds_call_r1                       ; vanilla behaviour first, unchanged
  bl   ds_core_frame                    ; r0 = 1 when the hooks may run this frame
  cmp  r0, 0
  beq  @@done
  ldr  r4, =ds_hook_table
  mov  r5, 0                            ; hook index
  mov  r6, 0                            ; mask of the hooks called this frame
@@next:
  ldr  r3, [r4]
  cmp  r3, 0
  beq  @@skip
  ldr  r1, =DS_RAM_CORE                 ; debug hook-off mask (gym B / mailbox toggle): bit i set = skip hook i
  ldrh r1, [r1, CORE_HOOKOFF]
  lsr  r1, r5
  lsl  r1, r1, 31
  bmi  @@skip
  ldr  r0, =DS_RAM_BOSSCTX
  ldr  r1, =DS_RAM_CORE
  bl   ds_call_r3
  mov  r0, 1
  lsl  r0, r5
  orr  r6, r0
@@skip:
  add  r4, 4
  add  r5, 1
  cmp  r5, 16
  blt  @@next
  ldr  r1, =DS_RAM_CORE
  strh r6, [r1, CORE_HOOKMASK]
@@done:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- housekeeping; returns r0 = 1 if hooks may run
ds_core_frame:
  push {r4-r7, lr}
  ldr  r7, =DS_RAM_CORE
  ldr  r0, [r7, CORE_MAGIC]
  ldr  r1, =CORE_MAGIC_VALUE
  cmp  r0, r1
  beq  @@inited
  bl   ds_ram_init                      ; power-on: clear the 2 KiB block, magic, canary, PRNG seed
@@inited:
  ldr  r0, [r7, CORE_CALLS]
  add  r0, 1
  str  r0, [r7, CORE_CALLS]
  mov  r0, 0
  strh r0, [r7, CORE_HOOKMASK]
  ; epoch: FrameCounter went back (soft reset) or a gap of CORE_GAP_FRAMES or more (pause, death, reload)
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  ldr  r2, [r7, CORE_LASTFRAME]
  str  r0, [r7, CORE_LASTFRAME]
  cmp  r0, r2
  bcc  @@bump
  sub  r3, r0, r2
  cmp  r3, CORE_GAP_FRAMES
  bcc  @@nobump
@@bump:
  bl   ds_bump_epoch
@@nobump:
  ; in game = GameState 4 and MenuState 1
  mov  r4, 0
  ldr  r1, =GameState
  ldrb r0, [r1]
  cmp  r0, 4
  bne  @@setig
  ldr  r1, =MenuState
  ldrb r0, [r1]
  cmp  r0, 1
  bne  @@setig
  mov  r4, 1
@@setig:
  strb r4, [r7, CORE_INGAME]
  cmp  r4, 0
  beq  @@ret0
  ; GameTime went back (a save was loaded): epoch
  ldr  r1, =GameTime
  ldr  r0, [r1]
  ldr  r2, [r7, CORE_LASTTIME]
  str  r0, [r7, CORE_LASTTIME]
  cmp  r0, r2
  bcs  @@timeok
  bl   ds_bump_epoch
@@timeok:
  ldr  r0, [r7, CORE_TICKS]
  add  r0, 1
  str  r0, [r7, CORE_TICKS]
  bl   ds_bossctx_update
  ldrb r0, [r7, CORE_KILL]
  cmp  r0, 0
  bne  @@ret0
  mov  r0, 1
  b    @@ret
@@ret0:
  mov  r0, 0
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; r7 = DS_RAM_CORE
ds_bump_epoch:
  ldrb r0, [r7, CORE_EPOCH]
  add  r0, 1
  strb r0, [r7, CORE_EPOCH]
  bx   lr

; r7 = DS_RAM_CORE (= DS_RAM_BASE). Clears the whole 2 KiB DiamondSoul RAM block.
ds_ram_init:
  ldr  r0, =DS_RAM_BASE
  ldr  r1, =DS_RAM_SIZE
  mov  r2, 0
@@clear:
  sub  r1, 4
  str  r2, [r0, r1]
  bne  @@clear
  ldr  r1, =CORE_MAGIC_VALUE
  str  r1, [r7, CORE_MAGIC]
  mov  r1, DS_LAYOUT_VERSION
  strb r1, [r7, CORE_LAYOUT]
  mov  r1, 1
  strb r1, [r7, CORE_STATUS]
  ldr  r1, =FrameCounter                ; private PRNG seed (never the game's RNG state)
  ldr  r1, [r1]
  ldr  r2, =0x9E3779B9
  eor  r1, r2
  bne  @@seeded
  add  r1, 1
@@seeded:
  str  r1, [r7, CORE_PRNG]
  ldr  r0, =DS_RAM_CORE_3               ; canary for the RAM-watch tests
  ldr  r1, =CANARY_WORD0
  str  r1, [r0, 0]
  ldr  r1, =CANARY_WORD1
  str  r1, [r0, 4]
  ldr  r1, =CANARY_WORD2
  str  r1, [r0, 8]
  ldr  r1, =CANARY_WORD3
  str  r1, [r0, 12]
  ldr  r0, =DS_RAM_BOSSCTX
  mov  r1, 0xFF
  strb r1, [r0, BC_BOSSBIT]
  strb r1, [r0, BC_BOSSID]
  bx   lr
  .pool

; ---------------------------------------------------------------- private PRNG (xorshift32); r0 = next value
ds_prng:
  ldr  r3, =DS_RAM_CORE
  ldr  r0, [r3, CORE_PRNG]
  lsl  r1, r0, 13
  eor  r0, r1
  lsr  r1, r0, 17
  eor  r0, r1
  lsl  r1, r0, 5
  eor  r0, r1
  str  r0, [r3, CORE_PRNG]
  bx   lr
  .pool

; ---------------------------------------------------------------- boss context (every in-game frame)
ds_bossctx_update:
  push {r4-r6, lr}
  ldr  r6, =DS_RAM_BOSSCTX
  ldr  r1, =DS_RAM_CORE                 ; a new epoch forces a rescan (reload in the same room, long pause)
  ldrb r0, [r1, CORE_EPOCH]
  ldrb r1, [r6, BC_EPOCH]
  cmp  r0, r1
  beq  @@epochok
  mov  r0, 0
  str  r0, [r6, BC_LIST]
@@epochok:
  ldr  r1, =DS_RoomEntityListPtr
  ldr  r0, [r1]
  ldr  r1, [r6, BC_LIST]
  cmp  r0, r1
  beq  @@same
  cmp  r0, 0
  bne  @@scan
  add  r0, 1                            ; keep a zero list distinct from "not scanned"
@@scan:
  str  r0, [r6, BC_LIST]
  bl   ds_scan_room                     ; r0 = (id << 8) | bit, 0xFFFF = no boss
  strb r0, [r6, BC_BOSSBIT]
  lsr  r0, r0, 8
  strb r0, [r6, BC_BOSSID]
  mov  r0, 0
  strh r0, [r6, BC_ARMED]
  strh r0, [r6, BC_ROOMFRAMES]
  ldr  r1, =DS_RAM_CORE
  ldrb r0, [r1, CORE_EPOCH]
  strb r0, [r6, BC_EPOCH]
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  str  r0, [r6, BC_SCANFRAME]
@@same:
  mov  r5, 0                            ; gates
  ldrb r4, [r6, BC_BOSSBIT]
  cmp  r4, 0xFF
  beq  @@noboss
  mov  r0, BCG_BOSSROOM
  orr  r5, r0
  ldr  r1, =BossFlags
  ldrh r0, [r1]
  lsr  r0, r4
  mov  r1, 1
  tst  r0, r1
  beq  @@noboss
  mov  r0, BCG_DEFEATED
  orr  r5, r0
@@noboss:
  ldr  r1, =GlobalFlags
  ldr  r0, [r1]
  mov  r1, DS_GF_FIGHT
  tst  r0, r1
  beq  @@nofight
  mov  r2, BCG_FIGHT
  orr  r5, r2
@@nofight:
  ldr  r1, =DS_GF_EVENT
  tst  r0, r1
  beq  @@noevent
  mov  r2, BCG_EVENT
  orr  r5, r2
@@noevent:
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  ldr  r1, =DS_RAM_CORE
  ldr  r1, [r1, CORE_LASTOVR]
  sub  r0, r0, r1
  cmp  r0, 2
  bcs  @@notforced
  mov  r2, BCG_FORCED
  orr  r5, r2
@@notforced:
  ldr  r1, =PlayerHP
  mov  r2, 0
  ldrsh r0, [r1, r2]
  cmp  r0, 0
  ble  @@dead
  mov  r2, BCG_ALIVE
  orr  r5, r2
@@dead:
  ldr  r1, =JuliusModeFlag
  ldrb r0, [r1]
  cmp  r0, 0
  beq  @@soma
  mov  r2, BCG_JULIUS
  orr  r5, r2
@@soma:
  mov  r0, BCG_BOSSROOM | BCG_FIGHT | BCG_ALIVE | BCG_DEFEATED | BCG_EVENT | BCG_FORCED | BCG_JULIUS
  and  r0, r5
  cmp  r0, BCG_BOSSROOM | BCG_FIGHT | BCG_ALIVE
  bne  @@notelig
  mov  r0, BCG_ELIGIBLE
  orr  r5, r0
  ldrh r0, [r6, BC_ARMED]
  ldr  r1, =0xFFFF
  cmp  r0, r1
  beq  @@gatesdone
  add  r0, 1
  strh r0, [r6, BC_ARMED]
  b    @@gatesdone
@@notelig:
  mov  r0, 0
  strh r0, [r6, BC_ARMED]
@@gatesdone:
  strb r5, [r6, BC_GATES]
  ldr  r1, =DS_CurrentBoss
  ldr  r0, [r1]
  str  r0, [r6, BC_CURBOSS]
  ldrh r0, [r6, BC_ROOMFRAMES]
  ldr  r1, =0xFFFF
  cmp  r0, r1
  beq  @@rfsat
  add  r0, 1
  strh r0, [r6, BC_ROOMFRAMES]
@@rfsat:
  pop  {r4-r6}
  pop  {r0}
  bx   r0
  .pool

; r0 = room entity list (12-byte records, x = 0x7FFF ends it). Returns r0 = (enemy id << 8) | BossFlags bit of the
; first boss enemy with var A != 0, else 0xFFFF. Var A = 0 is the common-enemy variant of Creaking Skull, Manticore,
; Great Armor and Big Golem that Fuse's enemy rando can place anywhere (docs/re/diamond/room-modifiers.md 4.2).
ds_scan_room:
  push {r5}
  lsr  r1, r0, 25
  cmp  r1, 4                            ; the list must be in ROM (0x08000000-0x09FFFFFF)
  bne  @@none
  mov  r5, 64                           ; room lists are short; stop after 64 records without a terminator
@@entity:
  ldrh r1, [r0]
  ldr  r2, =0x7FFF
  cmp  r1, r2
  beq  @@none
  ldrb r1, [r0, 5]                      ; type 1 = enemy
  cmp  r1, 1
  bne  @@next
  ldrh r1, [r0, 8]                      ; var A
  cmp  r1, 0
  beq  @@next
  ldrb r1, [r0, 6]                      ; enemy id
  ldr  r3, =ds_boss_table
@@find:
  ldrb r2, [r3]
  cmp  r2, 0xFF
  beq  @@next
  cmp  r2, r1
  beq  @@found
  add  r3, 2
  b    @@find
@@found:
  ldrb r0, [r3, 1]
  lsl  r1, r1, 8
  orr  r0, r1
  b    @@ret
@@next:
  add  r0, 12
  sub  r5, 1
  bne  @@entity
@@none:
  ldr  r0, =0xFFFF
@@ret:
  pop  {r5}
  bx   lr
  .pool

; ---------------------------------------------------------------- input-lock stamp (target of the 0x080009A0 stub)
; Entered with SetInputOverride's arguments in r0/r1 and the caller's lr. Stamps the frame, replays the four
; replaced instructions (the PC-relative literal load becomes an absolute one) and continues at 0x080009A8.
ds_input_stamp:
  ldr  r2, =FrameCounter
  ldr  r2, [r2]
  ldr  r3, =DS_RAM_CORE
  str  r2, [r3, CORE_LASTOVR]
  push {r4, r5, lr}
  add  r4, r0, 0
  add  r5, r1, 0
  ldr  r0, =RamBasePtr
  ldr  r3, =0x080009A9
  bx   r3
  .pool

; ---------------------------------------------------------------- ds_spawn
; r0 = 12-byte record in DiamondSoul RAM. Clears the record's per-visit uid bit (only for the DiamondSoul uids
; 0x3C-0x3F), calls Load_Entity, then finds the entity by uid (+0x37) and id (+0x36) in room slots 0x1B..0x48.
; Returns r0 = entity or 0 (refused: no slot, no graphics, or a create function that deleted itself).
ds_spawn:
  push {r4-r6, lr}
  mov  r4, r0
  ldrb r1, [r4, 4]                      ; uid
  cmp  r1, SPAWN_UID_RESERVED
  bcc  @@call
  cmp  r1, 0x40
  bcs  @@call
  lsr  r2, r1, 5
  lsl  r2, r2, 2
  ldr  r3, =DS_UidVisitBits
  add  r3, r3, r2
  mov  r2, 31
  and  r1, r2
  mov  r2, 1
  lsl  r2, r1
  ldr  r1, [r3]
  bic  r1, r2
  str  r1, [r3]
@@call:
  mov  r0, r4
  ldr  r1, =Load_Entity
  bl   ds_call_r1
  ldrb r5, [r4, 4]                      ; uid
  ldrb r6, [r4, 6]                      ; enemy id
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@nextslot
  mov  r2, 0x37
  ldrb r1, [r0, r2]
  cmp  r1, r5
  bne  @@nextslot
  mov  r2, 0x36
  ldrb r1, [r0, r2]
  cmp  r1, r6
  beq  @@found
@@nextslot:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r0, 0
@@found:
  pop  {r4-r6}
  pop  {r1}
  bx   r1
  .pool

ds_core_end:
.endarea
.close
