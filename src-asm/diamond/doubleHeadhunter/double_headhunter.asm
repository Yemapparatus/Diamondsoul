; double_headhunter.asm - DiamondSoul "Double Headhunter" (armips v0.11.0, Thumb). Our own work. EXPERIMENTAL.
; Design: docs/DIAMONDSOUL-DESIGN.md 3.11, research docs/re/diamond/bosses.md 5.1/5.2; user guide docs/DIAMONDSOUL.md
; "Double Headhunter". Engine side: src/engines/diamond/mods/doubleHeadhunter.ts (option block, checks, spoiler).
;
; Frame hook 3 (DS_HOOK_DOUBLEHEADHUNTER), in Headhunter's room (boss context: enemy id 0x6A):
;   * her intro (FUN_08082EA0: the player is walked in, input locked, the event bit set) keeps its step in +0x14
;     (s8) until it is 4 (done); a Headhunter still in her intro means a new fight (a first visit, a reload, a
;     soft reset): phase WAIT;
;   * WAIT: every boss-context gate open (fight bit, no event, input not forced, Soma alive, not defeated) for
;     DHO_WARMUP frames, the original up (HP > 0, AI state 0, intro done) and (option) below half her HP: ds_spawn a
;     second Headhunter (uid 0x3E, var A 1 like the room's record) at DHO_X, or on the other side when Soma stands
;     near it. Her intro step is set to 4 at once, so she does not walk Soma in or lock his input again: she only
;     materialises (her own 100-frame appear animation). Her HP is set to DHO_COPYHP. Graphics and the four room
;     palettes are the same (pointer, sub) pairs as the original's, so they are shared. Refused spawns are tried
;     again (DHO_TRIES); her create also builds its own three helpers and restarts nothing (PlaySong2 of the song
;     that already plays does nothing);
;   * OUT: Headhunter fights in forms; when a form's HP runs out her damage handler (FUN_08083AC4) refills it from
;     the enemy table and she changes form (the last form dies). Every such refill of the copy (her HP rising from
;     one frame to the next) is cut back to DHO_COPYHP, so the copy keeps her share in every form;
;   * OUT -> DONE when the copy is gone (a dead Headhunter is deleted right after her reward point).
;
; Last-one-standing gate (DHF_GATE): Create_BossOrb 0x080D6EFA and SpawnSoulForBoss 0x080D730A each get a BL to a
; trampoline (0x081075A0 / 0x081075A8, scratch r4: both functions pushed r4 just before). For Headhunter's flag bit
; (4) the reward is held back while ANOTHER Headhunter (her update, id 0x6A) is alive (HP > 0) or still dying before
; her own reward point (state 2, substate < 4: the caller itself has just stepped to 4). Held back = return straight
; to the boss with 0 (the boss ignores the result): no orb, no soul, BossFlags clear, the fight bit stays on, the
; doors stay shut, and the epilogue hooks of Create_BossOrb (QoL gear reset, Fuse BossLevels) do not run either.
; The last Headhunter's death runs both functions untouched: exactly one orb and one soul. Every other boss, and a
; Headhunter fight without a copy, passes straight through (stateless check). A held-back death also undoes the two
; room changes her death code made just before (seen in the emulator): BG2, the shelf of heads behind her, switched
; off, and her "defeated" event bit; both go back to their state when the copy came, the last death sets them.
; The game's RNG is never used for a decision of this module.

; ---------------------------------------------------------------- vanilla (checked against the clean USA ROM)
DH_ID             equ 0x6A
DH_BIT            equ 4                     ; BossFlags bit of Headhunter (0x0010)
DH_REC            equ 0x18                  ; spawn record of uid 0x3E in DS_RAM_CORE_2
DH_DYING          equ 2                     ; her death state (FUN_08083860); substate 4 = past the reward point
DH_REWARDED       equ 4
ENT_INTROSTEP     equ 0x14                  ; s8 step of her intro (FUN_08082EA0); 4 = done
.definelabel DH_DispCntMirror, 0x03002CB0   ; u16 DISPCNT mirror: her death flickers bit 10 (BG2) and clears it
.definelabel DH_EventBits,     0x02000348   ; u32: her death sets bit 18 (0x080839D0-0x080839DE)
DH_BG2            equ 0x0400
DH_EVENTBIT       equ 0x00040000
ENT_UIDOFF        equ 0x37
ENT_SCREENX       equ 0x42

; ---------------------------------------------------------------- the two gate sites (vanilla, then the patch)
.create OUT_EXPECT_CREATEBOSSORB, DS_SITE_CREATEBOSSORB
  mov  r7, r10                          ; Create_BossOrb, after push {r4-r7, lr}
  mov  r6, r9
.close
.create OUT_EXPECT_SPAWNSOULFORBOSS, DS_SITE_SPAWNSOULFORBOSS
  sub  sp, 4                            ; SpawnSoulForBoss, after push {r4-r7, lr}
  add  r7, r3, 0                        ; movs r7, r3 (encoded as adds #0)
.close

.create OUT_DH_ORBCALL, DS_SITE_CREATEBOSSORB
  bl   DS_TRAMP_ORB
.close
.create OUT_DH_SOULCALL, DS_SITE_SPAWNSOULFORBOSS
  bl   DS_TRAMP_SOUL
.close

.create OUT_DH_ORBTRAMP, DS_TRAMP_ORB
  ldr  r4, [r15, 0]                     ; r4: pushed by Create_BossOrb just before the call, set again after it
  bx   r4
  .word dh_orb_gate | 1
.close
.create OUT_DH_SOULTRAMP, DS_TRAMP_SOUL
  ldr  r4, [r15, 0]                     ; r4: pushed by SpawnSoulForBoss just before the call, set again after it
  bx   r4
  .word dh_soul_gate | 1
.close

; ---------------------------------------------------------------- option block dh_opts (written by the engine)
DHO_FLAGS         equ 0x00   ; u8  DHF_*
DHO_PCT           equ 0x01   ; u8  the copy's share of her HP (for the spoiler and the harness; DHO_COPYHP is used)
DHO_X             equ 0x02   ; s16 the copy's x (room pixels)
DHO_XL            equ 0x04   ; s16 ... when Soma stands near DHO_X on the right half of the room
DHO_XR            equ 0x06   ; s16 ... when Soma stands near DHO_X on the left half of the room
DHO_Y             equ 0x08   ; s16 the copy's y (her create grounds her)
DHO_CLEAR         equ 0x0A   ; u8  the copy never appears closer to Soma than this (pixels)
DHO_WARMUP        equ 0x0B   ; u8  frames of an open fight before the copy comes
DHO_UPDATE        equ 0x0C   ; u32 Headhunter's update function (enemy table 0x6A, checked by the engine)
DHO_MAXHP         equ 0x10   ; u16 her HP in this ROM (enemy table)
DHO_COPYHP        equ 0x12   ; u16 the copy's HP
DHO_HALF          equ 0x14   ; u16 DHF_BELOW50: the original must be below this
DHO_TRIES         equ 0x16   ; u8  refused spawns before giving up
DHO_RETRY         equ 0x17   ; u8  frames between two attempts
DHO_SIZE          equ 0x18

DHF_ON            equ 0x01
DHF_GATE          equ 0x02   ; one orb and one soul, after both (the gate sites are written only with this)
DHF_BELOW50       equ 0x04   ; the copy comes when the original drops below half her HP

; ---------------------------------------------------------------- RAM (DS_RAM_DOUBLEHEADHUNTER, 0x10 bytes)
DHR_STATE         equ 0x00   ; u8  DHS_*
DHR_STATUS        equ 0x01   ; u8  DHST_* (last event, for the emulator harness)
DHR_TRIES         equ 0x02   ; u8  spawn attempts this fight
DHR_DELAY         equ 0x03   ; u8  frames until the next attempt
DHR_COPY          equ 0x04   ; u32 the copy
DHR_LASTHP        equ 0x08   ; s16 the copy's HP last frame (a rise = her next form refilled it)
DHR_SCALED        equ 0x0A   ; u8  times the copy's HP was cut back to her share after a form change
DHR_SNAP          equ 0x0B   ; u8  DHSN_*: the room's state when the copy came (restored at a held-back death)
DHR_HELD          equ 0x0C   ; u8  reward calls held back (orb and soul count one each)
DHR_PASSED        equ 0x0D   ; u8  Headhunter reward calls let through while the gate is on
DHR_FIGHTS        equ 0x0E   ; u8  fights seen
DHR_SPARE1        equ 0x0F
DHR_SIZE          equ 0x10

DHSN_EVENT        equ 0x01   ; her "defeated" event bit (EventFlags+8 bit 18) was set
DHSN_BG2          equ 0x02   ; BG2 (the shelf of heads; DISPCNT mirror bit 10) was on
DHSN_VALID        equ 0x80

DHS_IDLE          equ 0
DHS_WAIT          equ 1
DHS_OUT           equ 2      ; the copy was placed
DHS_DONE          equ 3      ; the copy is gone
DHS_FAILED        equ 4      ; the copy could not be placed

DHST_NONE         equ 0
DHST_WAIT         equ 1      ; a fight started
DHST_SPAWNED      equ 2
DHST_RETRY        equ 3      ; Load_Entity refused the copy (or her create deleted herself): trying again
DHST_GAVEUP       equ 4
DHST_COPYGONE     equ 5

; ================================================================ module slot
.create OUT_DOUBLEHEADHUNTER_CODE, DS_SLOT_DOUBLEHEADHUNTER
.area DS_SLOT_DOUBLEHEADHUNTER_SIZE

.align 4
dh_opts:
  .byte 0                               ; +0x00 flags (engine)
  .byte 100                             ; +0x01 copy HP % (engine; the registry default)
  .halfword 208                         ; +0x02 x
  .halfword 144                         ; +0x04 x, Soma near it on the right half
  .halfword 368                         ; +0x06 x, Soma near it on the left half
  .halfword 192                         ; +0x08 y
  .byte 64                              ; +0x0A clearance
  .byte 30                              ; +0x0B warm-up
  .word 0                               ; +0x0C her update (engine, from the ROM)
  .halfword 0                           ; +0x10 her HP (engine)
  .halfword 0                           ; +0x12 the copy's HP (engine)
  .halfword 0                           ; +0x14 half her HP (engine)
  .byte 3                               ; +0x16 tries
  .byte 30                              ; +0x17 retry delay
dh_opts_end:

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
dh_frame:
  push {r4-r7, lr}
  sub  sp, 4
  mov  r4, r0
  ldr  r7, =dh_opts
  ldrb r0, [r7, DHO_FLAGS]
  lsl  r0, r0, 31                       ; DHF_ON
  bpl  @@out
  ldrb r0, [r4, BC_BOSSID]
  cmp  r0, DH_ID
  bne  @@out
  ldr  r6, =DS_RAM_DOUBLEHEADHUNTER
  bl   dh_find                          ; r5 = the original, r0 = the copy (0 = none)
  str  r0, [sp]
  cmp  r5, 0
  beq  @@state
  mov  r1, ENT_INTROSTEP
  ldrsb r0, [r5, r1]
  cmp  r0, 4
  bge  @@state
  ldrb r0, [r6, DHR_STATE]              ; her intro runs: a new fight
  cmp  r0, DHS_WAIT
  beq  @@state
  bl   dh_new_fight
@@state:
  ldrb r0, [r6, DHR_STATE]
  cmp  r0, DHS_WAIT
  beq  @@wait
  cmp  r0, DHS_OUT
  bne  @@out
  ldr  r0, [sp]
  cmp  r0, 0
  beq  @@gone
  bl   dh_keep_share                    ; her next form refills her HP: the copy keeps her share
  b    @@out
@@gone:
  mov  r0, DHS_DONE                     ; the copy is gone
  strb r0, [r6, DHR_STATE]
  mov  r0, DHST_COPYGONE
  strb r0, [r6, DHR_STATUS]
  b    @@out
@@wait:
  cmp  r5, 0
  beq  @@out
  ldr  r0, [sp]
  cmp  r0, 0
  bne  @@adopt                          ; a copy is already there (our RAM was reset in the room): keep it
  ldrb r0, [r4, BC_GATES]
  mov  r1, BCG_ELIGIBLE
  tst  r0, r1
  beq  @@out
  ldrh r0, [r4, BC_ARMED]
  ldrb r1, [r7, DHO_WARMUP]
  cmp  r0, r1
  bcc  @@out
  mov  r1, ENT_INTROSTEP
  ldrsb r0, [r5, r1]
  cmp  r0, 4
  blt  @@out
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, 0
  bne  @@out                            ; her normal AI state (not dying, not a special mode)
  mov  r1, ENT_HP
  ldrsh r0, [r5, r1]
  cmp  r0, 0
  ble  @@out
  ldrb r1, [r7, DHO_FLAGS]
  mov  r2, DHF_BELOW50
  tst  r1, r2
  beq  @@go
  ldrh r1, [r7, DHO_HALF]
  cmp  r0, r1
  bge  @@out
@@go:
  ldrb r0, [r6, DHR_DELAY]
  cmp  r0, 0
  beq  @@spawn
  sub  r0, 1
  strb r0, [r6, DHR_DELAY]
  b    @@out
@@spawn:
  bl   dh_spawn_copy
  b    @@out
@@adopt:
  str  r0, [r6, DHR_COPY]
  mov  r1, ENT_HP
  ldrsh r1, [r0, r1]
  strh r1, [r6, DHR_LASTHP]
  mov  r0, DHS_OUT
  strb r0, [r6, DHR_STATE]
@@out:
  add  sp, 4
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r7 = dh_opts. Room slots: r5 = the first Headhunter (her update, id 0x6A) that is not ours, r0 = ours (uid 0x3E);
; 0 = none. Clobbers r1-r3.
dh_find:
  mov  r5, 0
  mov  r0, 0
  push {r0}
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  ldr  r2, [r7, DHO_UPDATE]
  cmp  r1, r2
  bne  @@next
  mov  r2, ENT_ENEMYID
  ldrb r1, [r0, r2]
  cmp  r1, DH_ID
  bne  @@next
  mov  r2, ENT_UIDOFF
  ldrb r1, [r0, r2]
  cmp  r1, SPAWN_UID_DOUBLE
  bne  @@orig
  ldr  r1, [sp]
  cmp  r1, 0
  bne  @@next
  str  r0, [sp]
  b    @@next
@@orig:
  cmp  r5, 0
  bne  @@next
  mov  r5, r0
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  pop  {r0}
  bx   lr
  .pool

; r0 = the copy, r6 = RAM, r7 = dh_opts. Her damage handler (FUN_08083AC4) refills her HP from the enemy table when a
; form's HP runs out (forms 1 and 2; form 0 dies): the only way her HP rises. Then the copy is cut back to her share.
dh_keep_share:
  ldrb r1, [r0, ENT_STATE]
  cmp  r1, DH_DYING
  beq  @@ret
  mov  r2, ENT_HP
  ldrsh r1, [r0, r2]
  mov  r3, DHR_LASTHP
  ldrsh r3, [r6, r3]
  cmp  r1, r3
  ble  @@store
  ldrh r3, [r7, DHO_COPYHP]
  cmp  r1, r3
  ble  @@store
  mov  r1, r3
  strh r1, [r0, r2]
  ldrb r3, [r6, DHR_SCALED]
  add  r3, 1
  strb r3, [r6, DHR_SCALED]
@@store:
  strh r1, [r6, DHR_LASTHP]
@@ret:
  bx   lr

; r5 = the original, r6 = RAM: a new fight
dh_new_fight:
  mov  r0, DHS_WAIT
  strb r0, [r6, DHR_STATE]
  mov  r0, DHST_WAIT
  strb r0, [r6, DHR_STATUS]
  mov  r0, 0
  strb r0, [r6, DHR_TRIES]
  strb r0, [r6, DHR_DELAY]
  str  r0, [r6, DHR_COPY]
  strh r0, [r6, DHR_LASTHP]
  strb r0, [r6, DHR_SCALED]
  strb r0, [r6, DHR_SNAP]
  strb r0, [r6, DHR_HELD]
  strb r0, [r6, DHR_PASSED]
  ldrb r0, [r6, DHR_FIGHTS]
  add  r0, 1
  strb r0, [r6, DHR_FIGHTS]
  bx   lr

; r5 = the original, r6 = RAM, r7 = dh_opts: places the copy or counts a refusal
dh_spawn_copy:
  push {lr}
  ldr  r3, =DS_RAM_CORE_2 + DH_REC
  ldr  r0, =PlayerEntity                ; Soma's room x
  mov  r1, ENT_SCREENX
  ldrsh r0, [r0, r1]
  ldr  r1, =CamX
  ldrh r1, [r1]
  add  r0, r0, r1
  mov  r2, DHO_X
  ldrsh r1, [r7, r2]
  sub  r2, r0, r1
  bpl  @@dist
  neg  r2, r2
@@dist:
  push {r1}
  ldrb r1, [r7, DHO_CLEAR]
  cmp  r2, r1
  pop  {r1}
  bge  @@xok                            ; far enough from Soma
  asr  r2, r0, 8                        ; Soma on the left half (x < 256): the right spot, else the left one
  mov  r1, DHO_XR
  cmp  r2, 0
  ble  @@alt
  mov  r1, DHO_XL
@@alt:
  ldrsh r1, [r7, r1]
@@xok:
  strh r1, [r3, 0]                      ; x (room pixels)
  mov  r2, DHO_Y
  ldrsh r1, [r7, r2]
  strh r1, [r3, 2]                      ; y
  mov  r1, SPAWN_UID_DOUBLE
  strb r1, [r3, 4]
  mov  r1, 1
  strb r1, [r3, 5]                      ; type 1 = enemy
  mov  r1, DH_ID
  strb r1, [r3, 6]
  mov  r1, 0
  strb r1, [r3, 7]
  mov  r1, 1
  strh r1, [r3, 8]                      ; var A 1, as the room's record
  mov  r1, 0
  strh r1, [r3, 10]                     ; var B 0
  mov  r0, r3
  bl   ds_spawn
  ldrb r1, [r6, DHR_TRIES]
  add  r1, 1
  strb r1, [r6, DHR_TRIES]
  cmp  r0, 0
  bne  @@ok
  ldrb r2, [r7, DHO_TRIES]
  cmp  r1, r2
  bcc  @@retry
  mov  r0, DHS_FAILED
  strb r0, [r6, DHR_STATE]
  mov  r0, DHST_GAVEUP
  strb r0, [r6, DHR_STATUS]
  b    @@ret
@@retry:
  ldrb r0, [r7, DHO_RETRY]
  strb r0, [r6, DHR_DELAY]
  mov  r0, DHST_RETRY
  strb r0, [r6, DHR_STATUS]
  b    @@ret
@@ok:
  str  r0, [r6, DHR_COPY]
  mov  r1, ENT_INTROSTEP                ; her intro is over: no second walk-in or input lock, she only materialises
  mov  r2, 4
  strb r2, [r0, r1]
  ldrh r1, [r7, DHO_COPYHP]
  mov  r2, ENT_HP
  strh r1, [r0, r2]
  strh r1, [r6, DHR_LASTHP]
  mov  r3, DHSN_VALID                   ; the room's state now, for the first of the two deaths
  ldr  r1, =DH_EventBits
  ldr  r1, [r1]
  ldr  r2, =DH_EVENTBIT
  tst  r1, r2
  beq  @@noev
  mov  r1, DHSN_EVENT
  orr  r3, r1
@@noev:
  ldr  r1, =DH_DispCntMirror
  ldrh r1, [r1]
  ldr  r2, =DH_BG2
  tst  r1, r2
  beq  @@nobg
  mov  r1, DHSN_BG2
  orr  r3, r1
@@nobg:
  strb r3, [r6, DHR_SNAP]
  mov  r0, DHS_OUT
  strb r0, [r6, DHR_STATE]
  mov  r0, DHST_SPAWNED
  strb r0, [r6, DHR_STATUS]
@@ret:
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- the gate
; Create_BossOrb(x, y, bossBit, ...): entered from its bl after push {r4-r7, lr}; lr = 0x080D6EFF; r0-r3 = its
; arguments; r8-r10 must stay. Continue = replay mov r7,r10 / mov r6,r9 and return; hold = leave Create_BossOrb.
dh_orb_gate:
  push {r0-r3, lr}
  mov  r0, r2                           ; boss bit
  bl   dh_block
  cmp  r0, 0
  pop  {r0-r3}                          ; (pop keeps the flags)
  bne  @@hold
  pop  {r4}                             ; the return address into Create_BossOrb (r4 is set again there)
  mov  r7, r10
  mov  r6, r9
  bx   r4
@@hold:
  add  sp, 4                            ; our saved lr
  pop  {r4-r7}                          ; Create_BossOrb's own push {r4-r7, lr}: straight back to the boss
  pop  {r1}
  mov  r0, 0
  bx   r1

; SpawnSoulForBoss(x, y, enemyId, bossBit): entered from its bl after push {r4-r7, lr}; lr = 0x080D730F.
dh_soul_gate:
  push {r0-r3, lr}
  mov  r0, r3                           ; boss bit
  bl   dh_block
  cmp  r0, 0
  pop  {r0-r3}
  bne  @@hold
  pop  {r4}                             ; the return address (r4 is set again there)
  sub  sp, 4
  add  r7, r3, 0
  bx   r4
@@hold:
  add  sp, 4
  pop  {r4-r7}
  pop  {r1}
  mov  r0, 0
  bx   r1

; r0 = boss bit -> r0 = 1: hold this reward back (another Headhunter is alive or still dying before her reward point)
dh_block:
  push {r4-r7, lr}
  ldr  r7, =dh_opts
  ldrb r1, [r7, DHO_FLAGS]
  mov  r2, DHF_ON | DHF_GATE
  and  r1, r2
  cmp  r1, r2
  bne  @@pass0
  cmp  r0, DH_BIT
  bne  @@pass0
  ldr  r4, =RoomEntitySlot0
  mov  r5, DS_ROOM_SLOT_COUNT
  ldr  r6, [r7, DHO_UPDATE]
@@loop:
  ldr  r1, [r4]
  cmp  r1, r6
  bne  @@next
  mov  r2, ENT_ENEMYID
  ldrb r1, [r4, r2]
  cmp  r1, DH_ID
  bne  @@next
  mov  r2, ENT_HP
  ldrsh r1, [r4, r2]
  cmp  r1, 0
  bgt  @@hold                           ; another Headhunter is still up
  ldrb r1, [r4, ENT_STATE]
  cmp  r1, DH_DYING
  bne  @@next
  ldrb r1, [r4, ENT_SUBSTATE]
  cmp  r1, DH_REWARDED
  bcc  @@hold                           ; another one is still dying: the reward comes with her
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
  ldr  r1, =DS_RAM_DOUBLEHEADHUNTER     ; the last one: let it through
  ldrb r0, [r1, DHR_PASSED]
  add  r0, 1
  strb r0, [r1, DHR_PASSED]
@@pass0:
  mov  r0, 0
  b    @@ret
@@hold:
  ldr  r1, =DS_RAM_DOUBLEHEADHUNTER
  ldrb r0, [r1, DHR_HELD]
  add  r0, 1
  strb r0, [r1, DHR_HELD]
  ; Her death code has just switched BG2 off (the shelf of heads) and set her "defeated" event bit, but another
  ; Headhunter still fights: both back as they were when the copy came (the last death sets them for good).
  ldrb r2, [r1, DHR_SNAP]
  lsl  r0, r2, 24                       ; DHSN_VALID
  bpl  @@held
  mov  r0, DHSN_BG2
  tst  r2, r0
  beq  @@bgdone
  ldr  r3, =DH_DispCntMirror
  ldrh r0, [r3]
  ldr  r4, =DH_BG2
  orr  r0, r4
  strh r0, [r3]
@@bgdone:
  mov  r0, DHSN_EVENT
  tst  r2, r0
  bne  @@held
  ldr  r3, =DH_EventBits
  ldr  r0, [r3]
  ldr  r4, =DH_EVENTBIT
  bic  r0, r4
  str  r0, [r3]
@@held:
  mov  r0, 1
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

dh_end:
.endarea
.close
