; room_effects.asm - DiamondSoul module "roomEffects": windy / bouncy boss arenas (armips v0.11.0, Thumb).
;
; CREDITS. The windy and bouncy mechanics are a port of Xanthus's room modifiers from his Aria of Sorrow roguelike
; hack "Castlevania: Aria of Sorrow Reprise", as published in "Aria of Sorrow Patches by Xanthus"
; (aos_patches: aos_r_windy_mode.asm, aos_r_bouncy_mode.asm). The wind strengths, the left / calm / right / calm
; cycle, the dust particle, the bounce timing, the hold-jump bounce and the player-state checks are his. The
; boss-fight gating (the core's boss context), the RAM layout, the option block, the entity-less bounce, the
; boss check (live boss entity, not in its intro) and the counters are ours. Xanthus's repository has no licence:
; this module is third-party-derived. Its templates are written to vendor/diamond/roomEffects.json (component
; diamond-xanthus-room-effects in vendor/PERMISSIONS.json) and need his permission before any public build; a public
; build gets the stub in vendor-stub/diamond/. Design: docs/DIAMONDSOUL-DESIGN.md 3.2 / 3.12,
; docs/re/diamond/room-modifiers.md.
;
; Fixes against the originals (room-modifiers.md 2.5): the dust particle's result is null-checked; the bounce keeps its
; timer in our RAM instead of a helper entity in a room slot (so a full room cannot swallow it and no slot is taken);
; the landing speed is shifted with asr (an upward speed can no longer become a huge bounce); state lives in our own
; RAM block; the effect only runs in the boss fight; a double jump can end a bounce (option).
;
; Frame hook rm_frame (hook index DS_HOOK_ROOMEFFECTS): r0 = boss context (DS_RAM_BOSSCTX), r1 = core state. The
; dispatcher calls it only in game (GameState 4, MenuState 1). The effect runs while
;   * the room's boss has a mode in rm_opts (per BossFlags bit index; "pick one" resolved per visit with ds_prng),
;   * the core's gate BCG_ELIGIBLE is open (boss room, fight bit, Soma alive, boss not defeated, no event, input not
;     forced this or the previous frame, not Julius mode),
;   * with RMF_BOSSCHECK: a live entity of the boss is in the room (enemy id, HP > 0) and none of the boss's entities
;     runs an intro update listed in rm_opts (Balore's cutscene entity waits, fight bit set and input free, until
;     Soma comes close), so the effect ends at the killing blow instead of at the end of the death animation and
;     never blows while the boss is still asleep or in its intro,
;   * and the gates have been open for more than the warm-up (BC_ARMED > warm-up frames).

; ---------------------------------------------------------------- option block rm_opts (written by the engine)
RMC_FLAGS        equ 0x00   ; u8  RMF_*
RMC_RES1         equ 0x01   ; u8
RMC_WARMUP       equ 0x02   ; u16 frames the gates must be open before the effect starts
RMC_B_FPP        equ 0x04   ; u8  bounce: rise frames per px/frame of landing speed (Xanthus 4)
RMC_B_SUB        equ 0x05   ; u8  bounce: minus this many frames (Xanthus 6)
RMC_B_MINPX      equ 0x06   ; u8  bounce: minimum landing speed in px/frame (Xanthus 2)
RMC_B_ABILMASK   equ 0x07   ; u8  bounce: cancel while PlayerAbilityFlags & mask (Xanthus 0x02)
RMC_MODES        equ 0x08   ; u8[16] mode per BossFlags bit index (RM_M_*)
RMC_T_LEFT       equ 0x18   ; u16 wind timer: left wind while timer <  T_LEFT
RMC_T_CALM1      equ 0x1A   ; u16             calm       while timer <  T_CALM1
RMC_T_RIGHT      equ 0x1C   ; u16             right wind while timer <  T_RIGHT, then calm
RMC_T_CYCLE      equ 0x1E   ; u16             the timer wraps to 0 at T_CYCLE
RMC_WIND_START   equ 0x20   ; u16 timer value at the start of a visit (720: inside the second calm)
RMC_RES2         equ 0x22   ; u16
RMC_W_GROUND     equ 0x24   ; s32 X-speed change per frame on the ground
RMC_W_AIR        equ 0x28   ; s32 ... in the air
RMC_W_CROUCH     equ 0x2C   ; s32 ... crouching / sliding
RMC_W_HITSTUN    equ 0x30   ; s32 ... in hit-stun
RMC_W_MAX        equ 0x34   ; s32 the wind only accelerates Soma up to this speed
RMC_B_MINVY      equ 0x38   ; s32 hold-jump minimum bounce speed
RMC_B_RISEVY     equ 0x3C   ; s32 Y speed forced while a bounce rises
RMC_INTRO        equ 0x40   ; u32[4] update functions (|1) of boss entities that are still in their intro (0 = none)
RMC_INTRO_COUNT  equ 4
RMC_SIZE         equ 0x50

RMF_DUST         equ 0x01   ; windy: dust particles show the wind direction
RMF_HOLDJUMP     equ 0x04   ; bouncy: holding jump on landing guarantees a jump-height bounce (Xanthus)
RMF_DJCANCEL     equ 0x10   ; bouncy: a double jump ends the forced rise (ours)
RMF_BOSSCHECK    equ 0x20   ; need a live boss entity that is not in its intro (stops at the killing blow) (ours)

RM_M_WINDY       equ 0x01
RM_M_BOUNCY      equ 0x02
RM_M_PICK        equ 0x80   ; with WINDY|BOUNCY: pick one of the two at the start of every visit (ds_prng)

; ---------------------------------------------------------------- RAM (DS_RAM_ROOMEFFECTS, 0x40 bytes)
RM_BOSS          equ 0x00   ; u8  BossFlags bit index of this visit's boss (0xFF none)
RM_MODE          equ 0x01   ; u8  mode resolved for this visit (0 = off)
RM_ACTIVE        equ 0x02   ; u8  1 = the effect ran this frame
RM_PHASE         equ 0x03   ; u8  wind: 0 not running, 1 calm, 2 left, 3 right, 4 paused (rush soul)
RM_PREVAIR       equ 0x04   ; u8  airborne nibble of the previous frame
RM_BTIMER        equ 0x05   ; u8  bounce frames elapsed
RM_BFRAMES       equ 0x06   ; u8  bounce length, 0 = no bounce rising
RM_DOWN          equ 0x07   ; u8  RMF_BOSSCHECK: 0 boss ready, 1 no live entity of the boss (asleep / killed), 2 intro
RM_LIST          equ 0x08   ; u32 BC_LIST of this visit
RM_SCAN          equ 0x0C   ; u32 BC_SCANFRAME of this visit
RM_TIMER         equ 0x10   ; u32 wind timer
RM_PREVVY        equ 0x14   ; s32 Soma's Y speed after the previous frame
RM_DELTA         equ 0x18   ; s32 X-speed change the wind applied this frame
RM_LASTFRAME     equ 0x1C   ; u32 FrameCounter of the previous call
RM_MAGIC         equ 0x20   ; u32 'RMOD' once the block was cleared by this module
RM_NFRAMES       equ 0x24   ; u32 frames with an effect running (counter for tests)
RM_NBOUNCE       equ 0x28   ; u16 bounces started
RM_NDUST         equ 0x2A   ; u16 dust particles created
RM_NVISIT        equ 0x2C   ; u16 visits (room scans) seen
RM_RES           equ 0x2E   ; u16
RM_LANDVY        equ 0x30   ; s32 landing speed of the last landing (after the hold-jump minimum)
RM_RAM_SIZE      equ 0x40
RM_MAGIC_VALUE   equ 0x444F4D52 ; "RMOD"

RM_PH_OFF        equ 0
RM_PH_CALM       equ 1
RM_PH_LEFT       equ 2
RM_PH_RIGHT      equ 3
RM_PH_PAUSED     equ 4

.create OUT_RE_CODE, DS_SLOT_ROOMEFFECTS
.area DS_SLOT_ROOMEFFECTS_SIZE

.align 4
rm_opts:
  .byte RMF_DUST | RMF_HOLDJUMP | RMF_DJCANCEL | RMF_BOSSCHECK  ; +0x00 flags (engine)
  .byte 0                               ; +0x01
  .halfword 90                          ; +0x02 warm-up frames (engine; 1.5 s)
  .byte 4, 6, 2, 0x02                   ; +0x04 bounce frames/px, minus, min px/frame, ability cancel mask (Xanthus)
  .fill 16, 0                           ; +0x08 mode per BossFlags bit (engine)
  .halfword 300, 420, 720, 840          ; +0x18 wind cycle (Xanthus: 5 s left, 2 s calm, 5 s right, 2 s calm)
  .halfword 720, 0                      ; +0x20 start inside the second calm; reserved
  .word 0x3000                          ; +0x24 ground (Xanthus: 0x4000 made Soma slide)
  .word 0x4A00                          ; +0x28 air
  .word 0x1000                          ; +0x2C crouch / slide
  .word 0x2000                          ; +0x30 hit-stun
  .word 0x20000                         ; +0x34 max assisted speed (2 px/frame)
  .word 0x30000                         ; +0x38 hold-jump minimum bounce speed
  .word -0x40000                        ; +0x3C bounce rise speed (4 px/frame up)
  .fill RMC_INTRO_COUNT * 4, 0          ; +0x40 intro update functions (engine; e.g. Balore's cutscene entity)
rm_opts_end:
.if rm_opts_end - rm_opts != RMC_SIZE
  .error "rm_opts size mismatch"
.endif

; ---------------------------------------------------------------- frame hook
; r0 = boss context, r1 = core state. Preserves r4-r7.
rm_frame:
  push {r4-r7, lr}
  mov  r4, r0                           ; r4 = boss context
  ldr  r6, =rm_opts
  ldr  r7, =DS_RAM_ROOMEFFECTS
  ldr  r0, [r7, RM_MAGIC]
  ldr  r1, =RM_MAGIC_VALUE
  cmp  r0, r1
  beq  @@inited
  bl   rm_init
@@inited:
  ; frames since the previous call (pause, room transition, frozen intro, reload): any gap ends a bounce
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  ldr  r1, [r7, RM_LASTFRAME]
  str  r0, [r7, RM_LASTFRAME]
  sub  r0, r0, r1
  cmp  r0, 1
  beq  @@nogap
  bl   rm_clear_motion
@@nogap:
  ; a new room scan (room change or new core epoch) starts a new visit
  ldr  r0, [r4, BC_SCANFRAME]
  ldr  r1, [r7, RM_SCAN]
  cmp  r0, r1
  bne  @@visit
  ldr  r0, [r4, BC_LIST]
  ldr  r1, [r7, RM_LIST]
  cmp  r0, r1
  beq  @@same
@@visit:
  bl   rm_new_visit
@@same:
  ldrb r5, [r7, RM_MODE]
  cmp  r5, 0
  beq  @@idle                           ; no boss here, or its effect is off
  ldrb r0, [r4, BC_GATES]
  mov  r1, BCG_ELIGIBLE
  tst  r0, r1
  beq  @@idle
  ldrb r0, [r6, RMC_FLAGS]
  mov  r1, RMF_BOSSCHECK
  tst  r0, r1
  beq  @@alive
  bl   rm_boss_down
  strb r0, [r7, RM_DOWN]
  cmp  r0, 0
  bne  @@idle
@@alive:
  ldrh r0, [r4, BC_ARMED]               ; consecutive eligible frames, this one included
  ldrh r1, [r6, RMC_WARMUP]
  cmp  r0, r1
  bls  @@idle
  mov  r0, 1
  strb r0, [r7, RM_ACTIVE]
  ldr  r0, [r7, RM_NFRAMES]
  add  r0, 1
  str  r0, [r7, RM_NFRAMES]
  mov  r0, 0
  str  r0, [r7, RM_DELTA]
  mov  r0, RM_M_WINDY
  tst  r0, r5
  beq  @@nowind
  bl   rm_windy
@@nowind:
  mov  r0, RM_M_BOUNCY
  tst  r0, r5
  beq  @@exit
  bl   rm_bouncy
  b    @@exit
@@idle:
  mov  r0, 0
  strb r0, [r7, RM_ACTIVE]
  strb r0, [r7, RM_PHASE]
  str  r0, [r7, RM_DELTA]
  bl   rm_clear_motion
@@exit:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r1 = RM_MAGIC_VALUE. Clears the RAM block once (the core also clears all DiamondSoul RAM at power-on).
rm_init:
  mov  r0, 0
  mov  r2, 0
@@clear:
  str  r0, [r7, r2]
  add  r2, 4
  cmp  r2, RM_RAM_SIZE
  bcc  @@clear
  str  r1, [r7, RM_MAGIC]
  mov  r0, 0xFF
  strb r0, [r7, RM_BOSS]
  bx   lr

rm_clear_motion:
  mov  r0, 0
  strb r0, [r7, RM_BFRAMES]
  strb r0, [r7, RM_BTIMER]
  strb r0, [r7, RM_PREVAIR]
  str  r0, [r7, RM_PREVVY]
  bx   lr

; ---------------------------------------------------------------- new visit: reset, resolve the mode
rm_new_visit:
  push {lr}
  ldr  r0, [r4, BC_SCANFRAME]
  str  r0, [r7, RM_SCAN]
  ldr  r0, [r4, BC_LIST]
  str  r0, [r7, RM_LIST]
  ldrh r0, [r7, RM_NVISIT]
  add  r0, 1
  strh r0, [r7, RM_NVISIT]
  bl   rm_clear_motion
  mov  r0, 0
  strb r0, [r7, RM_ACTIVE]
  strb r0, [r7, RM_PHASE]
  strb r0, [r7, RM_DOWN]
  str  r0, [r7, RM_DELTA]
  ldrh r0, [r6, RMC_WIND_START]
  str  r0, [r7, RM_TIMER]
  ldrb r1, [r4, BC_BOSSBIT]
  strb r1, [r7, RM_BOSS]
  mov  r0, 0
  cmp  r1, 16
  bcs  @@store                          ; 0xFF: not a boss room
  add  r1, RMC_MODES
  ldrb r0, [r6, r1]
  mov  r2, RM_M_PICK
  tst  r0, r2
  beq  @@store
  bic  r0, r2
  cmp  r0, RM_M_WINDY | RM_M_BOUNCY
  bne  @@store
  bl   ds_prng                          ; private PRNG (never the game's RNG): 1 = windy, 2 = bouncy
  lsr  r0, r0, 16
  mov  r2, 1
  and  r0, r2
  add  r0, 1
@@store:
  strb r0, [r7, RM_MODE]
  pop  {r0}
  bx   r0

; ---------------------------------------------------------------- boss ready?
; r4 = boss context, r6 = rm_opts. r0 = 0 when the room holds a live entity of its boss (enemy id BC_BOSSID, update
; set, HP > 0) in the room slots 0x1B-0x48 or 0xD0-0xDF (GetRoomEntitySlot's two ranges); 2 when an entity of the
; boss runs one of the intro updates of rm_opts (it still waits for Soma or plays its intro); 1 when there is no live
; entity of the boss (it took the killing blow, or has not woken up yet, like Great Armor).
rm_boss_down:
  push {r5, lr}
  ldrb r5, [r4, BC_BOSSID]
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
  bl   rm_scan_slots
  cmp  r0, 1
  bne  @@ret
  ldr  r0, =EntitySlots + 0xD0 * DS_ENTITY_SIZE
  mov  r3, 16
  bl   rm_scan_slots
@@ret:
  pop  {r5}
  pop  {r1}
  bx   r1

; r0 = first entity, r3 = count, r5 = enemy id, r6 = rm_opts. Returns r0 = 2 at the first live entity of the boss
; with an intro update, else 0 if a live one was found, else 1. Clobbers r1-r3.
rm_scan_slots:
  push {r4, r7}
  mov  r7, 1                            ; result so far: none found
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@next
  mov  r2, ENT_ENEMYID
  ldrb r2, [r0, r2]
  cmp  r2, r5
  bne  @@next
  mov  r2, ENT_HP
  ldrsh r2, [r0, r2]
  cmp  r2, 0
  ble  @@next
  mov  r7, 0                            ; a live entity of the boss
  mov  r4, 0                            ; offset into the intro list
@@intro:
  add  r2, r6, r4
  ldr  r2, [r2, RMC_INTRO]
  cmp  r2, r1
  beq  @@inintro
  add  r4, 4
  cmp  r4, RMC_INTRO_COUNT * 4
  bcc  @@intro
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r0, r7
  b    @@ret
@@inintro:
  mov  r0, 2
@@ret:
  pop  {r4, r7}
  bx   lr
  .pool

; ---------------------------------------------------------------- windy (after Xanthus, aos_r_windy_mode.asm)
rm_windy:
  push {r4, r5, lr}
  ldr  r4, =PlayerEntity
  ldrh r0, [r4, ENT_STATE]              ; state | substate << 8
  ldr  r1, =0x0309                      ; Xanthus: state 9 / substate 3 = rush soul -> no wind, cycle paused
  cmp  r0, r1
  bne  @@strength
  mov  r0, RM_PH_PAUSED
  strb r0, [r7, RM_PHASE]
  b    @@ret
@@strength:
  ldr  r5, [r6, RMC_W_GROUND]
  ldrb r0, [r4, 0x10]
  mov  r1, 0x02                         ; jumping / airborne
  tst  r0, r1
  beq  @@s1
  ldr  r5, [r6, RMC_W_AIR]
@@s1:
  ldrb r0, [r4, 0x11]
  mov  r1, 0x04                         ; crouching / sliding
  tst  r0, r1
  beq  @@s2
  ldr  r5, [r6, RMC_W_CROUCH]
@@s2:
  ldrb r0, [r4, 0x10]
  mov  r1, 0x80                         ; hit-stun
  tst  r0, r1
  beq  @@s3
  ldr  r5, [r6, RMC_W_HITSTUN]
@@s3:
  ldr  r0, [r7, RM_TIMER]
  add  r0, 1
  ldrh r1, [r6, RMC_T_CYCLE]
  cmp  r0, r1
  bcc  @@tok
  mov  r0, 0
@@tok:
  str  r0, [r7, RM_TIMER]
  ldrh r1, [r6, RMC_T_LEFT]
  cmp  r0, r1
  bcc  @@left
  ldrh r1, [r6, RMC_T_CALM1]
  cmp  r0, r1
  bcc  @@calm
  ldrh r1, [r6, RMC_T_RIGHT]
  cmp  r0, r1
  bcc  @@right
@@calm:
  mov  r0, RM_PH_CALM
  strb r0, [r7, RM_PHASE]
  b    @@ret
@@left:
  mov  r0, RM_PH_LEFT
  strb r0, [r7, RM_PHASE]
  ldr  r0, [r4, ENT_VX]
  ldr  r1, [r6, RMC_W_MAX]
  neg  r1, r1
  cmp  r0, r1
  blt  @@dustl                          ; already faster than the wind
  sub  r0, r0, r5
  str  r0, [r4, ENT_VX]
  neg  r5, r5
  str  r5, [r7, RM_DELTA]
@@dustl:
  mov  r0, 0
  bl   rm_dust
  b    @@ret
@@right:
  mov  r0, RM_PH_RIGHT
  strb r0, [r7, RM_PHASE]
  ldr  r0, [r4, ENT_VX]
  ldr  r1, [r6, RMC_W_MAX]
  cmp  r0, r1
  bgt  @@dustr
  add  r0, r0, r5
  str  r0, [r4, ENT_VX]
  str  r5, [r7, RM_DELTA]
@@dustr:
  mov  r0, 1
  bl   rm_dust
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r0 = 0 wind blowing left, 1 wind blowing right. One dust particle every 16 frames of GameTime (Xanthus).
rm_dust:
  push {r4, r5, lr}
  mov  r5, r0
  ldrb r0, [r6, RMC_FLAGS]
  mov  r1, RMF_DUST
  tst  r0, r1
  beq  @@ret
  ldr  r0, =GameTime
  ldr  r0, [r0]
  mov  r1, 0x0F
  and  r0, r1
  cmp  r0, r1
  bne  @@ret
  ldr  r4, =PlayerEntity
  ldr  r0, [r4, ENT_X]
  ldr  r1, [r4, ENT_Y]
  ldr  r3, =0x160000                    ; 22 px
  sub  r1, r1, r3                       ; above Soma
  cmp  r5, 0
  bne  @@fromleft
  add  r0, r0, r3                       ; wind to the left: the dust starts on Soma's right
  b    @@spawn
@@fromleft:
  sub  r0, r0, r3
@@spawn:
  mov  r2, 4                            ; Xanthus: animation 4 of the common sprite = dust
  mov  r3, 6                            ; Xanthus: 4th argument 6
  ldr  r4, =Particle_Create             ; particle slots 0x49..0xCF, returns 0 when full
  bl   rm_call_r4
  cmp  r0, 0                            ; (the original writes through a null pointer here)
  beq  @@ret
  ldr  r1, =0x30000
  cmp  r5, 0
  bne  @@vel
  neg  r1, r1
@@vel:
  str  r1, [r0, ENT_VX]
  ldrh r1, [r7, RM_NDUST]
  add  r1, 1
  strh r1, [r7, RM_NDUST]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
rm_call_r4:
  bx   r4
  .pool

; ---------------------------------------------------------------- bouncy (after Xanthus, aos_r_bouncy_mode.asm)
; Xanthus spawns a helper entity in a room slot to keep pushing Soma up; the same per-frame logic runs here instead
; (this hook already runs after Soma's update every frame), so no slot is taken from the boss or a swarm.
rm_bouncy:
  push {r4, r5, lr}
  ldr  r4, =PlayerEntity
  ldrb r5, [r4, 0x10]
  mov  r0, 0x0F
  and  r5, r0                           ; airborne nibble (0 = on the ground)
  bne  @@track
  ldrb r0, [r7, RM_PREVAIR]
  cmp  r0, 0
  beq  @@track
  ldr  r0, [r7, RM_PREVVY]              ; landed: the landing code zeroed the speed, restore last frame's
  str  r0, [r4, ENT_VY]
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 4                            ; hard landing -> back to the normal state
  bne  @@nohard
  mov  r0, 0
  strb r0, [r4, ENT_STATE]
@@nohard:
  ldrb r0, [r4, 0x10]
  mov  r1, 0xF0
  and  r1, r0
  cmp  r1, 0x80                         ; only the hurt bit in the high nibble -> clear it (Xanthus)
  bne  @@nohurt
  sub  r0, 0x80
  strb r0, [r4, 0x10]
@@nohurt:
  bl   rm_start_bounce
  mov  r0, 0
  str  r0, [r4, ENT_VY]
@@track:
  strb r5, [r7, RM_PREVAIR]
  ldr  r0, [r4, ENT_VY]
  str  r0, [r7, RM_PREVVY]
  ldrb r0, [r7, RM_BFRAMES]
  cmp  r0, 0
  beq  @@ret
  bl   rm_bounce_step
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r4 = player entity. Starts a bounce whose length depends on the landing speed (Xanthus func_create_bounce).
rm_start_bounce:
  ldrb r0, [r6, RMC_FLAGS]
  mov  r1, RMF_HOLDJUMP
  tst  r0, r1
  beq  @@speed
  ldr  r1, =ButtonConfigJump
  ldrh r1, [r1]
  ldr  r2, =KeysHeldActive
  ldrh r2, [r2]
  tst  r1, r2
  beq  @@speed
  ldr  r0, [r4, ENT_VY]
  ldr  r1, [r6, RMC_B_MINVY]
  cmp  r1, r0
  blt  @@speed                          ; landing speed already above the minimum
  str  r1, [r4, ENT_VY]
@@speed:
  ldr  r0, [r4, ENT_VY]
  str  r0, [r7, RM_LANDVY]
  asr  r0, r0, 16                       ; px per frame (Xanthus uses lsr; asr keeps an upward speed negative)
  ldrb r1, [r6, RMC_B_MINPX]
  cmp  r0, r1
  blt  @@none
  ldrb r1, [r6, RMC_B_FPP]
  mul  r0, r1
  ldrb r1, [r6, RMC_B_SUB]
  sub  r0, r0, r1
  cmp  r0, 1
  blt  @@none
  cmp  r0, 0xFF
  bls  @@lenok
  mov  r0, 0xFF
@@lenok:
  strb r0, [r7, RM_BFRAMES]
  mov  r0, 0
  strb r0, [r7, RM_BTIMER]
  ldrb r0, [r4, 0x10]
  mov  r1, 0xF2                         ; Xanthus: keep the attack bits
  and  r0, r1
  strb r0, [r4, 0x10]
  ldrh r0, [r7, RM_NBOUNCE]
  add  r0, 1
  strh r0, [r7, RM_NBOUNCE]
@@none:
  bx   lr
  .pool

; r4 = player entity. One frame of a running bounce (Xanthus func_bounce_update).
rm_bounce_step:
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 0x11                         ; teleporting
  beq  @@stop
  cmp  r0, 0x0F                         ; petrified (Xanthus: stone + bounce misbehaves)
  beq  @@stop
  ldrb r1, [r7, RM_BTIMER]
  add  r1, 1
  ldrb r2, [r7, RM_BFRAMES]
  cmp  r1, r2
  bcs  @@stop
  strb r1, [r7, RM_BTIMER]
  cmp  r1, 2                            ; first frame: the speed is still 0 from the landing
  bcc  @@push
  ldrb r2, [r4, 0x13]
  mov  r3, 0x20                         ; bumped the ceiling
  tst  r2, r3
  bne  @@stop
  cmp  r0, 7                            ; dive kick
  beq  @@stop
  cmp  r0, 5                            ; Hippogryph
  beq  @@stop
  ldr  r2, =PlayerJustDamaged
  ldrb r2, [r2]
  cmp  r2, 0
  bne  @@stop
  ldr  r2, =PlayerAbilityFlags
  ldrb r2, [r2]
  ldrb r3, [r6, RMC_B_ABILMASK]
  tst  r2, r3
  bne  @@stop
  ldrb r2, [r6, RMC_FLAGS]
  mov  r3, RMF_DJCANCEL
  tst  r2, r3
  beq  @@push
  ldrb r2, [r4, 0x10]
  mov  r3, 0x04                         ; double jump started
  tst  r2, r3
  bne  @@stop
@@push:
  ldr  r2, [r6, RMC_B_RISEVY]
  str  r2, [r4, ENT_VY]
  ldrb r2, [r4, 0x10]
  mov  r3, 0x02                         ; stay in the single-jump state
  orr  r2, r3
  strb r2, [r4, 0x10]
  bx   lr
@@stop:
  mov  r0, 0
  strb r0, [r7, RM_BFRAMES]
  bx   lr
  .pool

; ---------------------------------------------------------------- data
rm_credit:                              ; kept in the ROM next to the code it describes
  .ascii "Windy/bouncy arenas after Xanthus (AoS Reprise)"
  .byte 0

.align 4
rm_end:
.endarea
.close
