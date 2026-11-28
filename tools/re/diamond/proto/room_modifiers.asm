; room_modifiers.asm - DiamondSoul boss-room modifiers "windy" and "bouncy" (PROTOTYPE, armips v0.11.0, Thumb).
;
; Module only: .include it inside an output block of a build file that has already included
; ../asm/ds_vanilla.inc (see room_modifiers_testrom.asm). Design and evidence: docs/re/diamond/room-modifiers.md.
;
; CREDITS. The windy and bouncy mechanics are a port of Xanthus's room modifiers from his Aria of Sorrow
; roguelike hack "Castlevania: Aria of Sorrow Reprise", as published in "Aria of Sorrow Patches by Xanthus"
; (research/aos_patches-main: aos_r_windy_mode.asm, aos_r_bouncy_mode.asm, aos_r_xan_hook_update.asm).
; Wind strengths, the left/calm/right/calm cycle, the dust particle, the bounce timing, the hold-jump bounce and
; the player-state checks are his. The boss-room gating, the RAM layout, the config table, the entity-less bounce
; and the input-lock stamp are ours. Xanthus's repository has no licence: this file is third-party-derived and
; must be listed as such (vendor/PERMISSIONS.json terms) before any public build.
;
; Interface
;   rm_frame                DiamondSoul frame hook. Called once per UpdateEntities pass from the HP-display
;                           entity's update (r0 = that entity, ignored), after the vanilla HPDisplayUpdate.
;                           Preserves r4-r7 (AAPCS), clobbers r0-r3/r12.
;   rm_input_override_hook  optional target of an 8-byte stub at SetInputOverride (0x080009A0); records the frame
;                           in which the game forced the player's input (cutscene, boss-door walk-in).
;   rm_config               0x40-byte option block (the DiamondSoul engine rewrites it per seed / options).
; Required equs from the includer
;   RM_RAM                  base of 0x40 bytes of otherwise unused EWRAM
;   RM_CFG_ENABLED          0/1 master switch
;   RM_CFG_FLAGS            RMF_* bits
;   RM_CFG_MODE_DEFAULT     mode for every boss except Chaos (RM_M_WINDY | RM_M_BOUNCY | RM_M_PICK_ONE bits, 0 = off)
;   RM_CFG_MODE_CHAOS       mode for Chaos

; ------------------------------------------------------------------ vanilla addresses not in ds_vanilla.inc
.definelabel RM_RoomEntityListPtr, 0x020003DC  ; u32, set by LoadRoomEntities 0x0800F678 (str r6,[base+0x3DC])

RM_GF_BOSS_FIGHT equ 0x002   ; GlobalFlags bit set by each boss (except Chaos) when its fight starts, cleared on defeat
RM_GF_EVENT_MASK equ 0x201   ; GlobalFlags 0x200 = event running, 0x001 = event locks input (Event_Entity_Update)
RM_BOSS_CHAOS    equ 7       ; BossFlags bit index of Chaos (no RM_GF_BOSS_FIGHT set site exists in Chaos code)

; ------------------------------------------------------------------ modes and option flags
RM_M_WINDY         equ 0x01
RM_M_BOUNCY        equ 0x02
RM_M_PICK_ONE      equ 0x80    ; with RM_M_WINDY|RM_M_BOUNCY: pick one of the two on every entry into the boss room

RMF_PARTICLES    equ 0x01    ; windy: dust particles show the wind direction
RMF_JULIUS       equ 0x02    ; also run in Julius mode (off: Create_BossOrb does not clear the fight bit there)
RMF_HOLDJUMP     equ 0x04    ; bouncy: holding jump on landing guarantees a jump-height bounce (Xanthus)
RMF_LOCKSTAMP    equ 0x08    ; gate on rm_input_override_hook's frame stamp (needs the 0x080009A0 stub)
RMF_DJCANCEL     equ 0x10    ; bouncy: a double jump ends the forced rise (ours)

; ------------------------------------------------------------------ config block layout (rm_config)
RMC_ENABLED      equ 0x00    ; u8
RMC_WARMUP       equ 0x01    ; u8  frames all gates must hold before the effect starts
RMC_FLAGS        equ 0x02    ; u8  RMF_*
RMC_GAP_RESET    equ 0x03    ; u8  a gap of at least this many frames between calls restarts the warm-up
RMC_B_FPP        equ 0x04    ; u8  bounce: rise frames per px/frame of landing speed (Xanthus 4)
RMC_B_SUB        equ 0x05    ; u8  bounce: minus this many frames (Xanthus 6)
RMC_B_MINPX      equ 0x06    ; u8  bounce: minimum landing speed in px/frame (Xanthus 2)
RMC_B_ABILMASK   equ 0x07    ; u8  bounce: cancel while PlayerAbilityFlags & mask (Xanthus/Reprise 0x02)
RMC_MODES        equ 0x08    ; u8[16] mode per BossFlags bit index
RMC_T_LEFT       equ 0x18    ; u16 wind timer: left wind while timer <  T_LEFT
RMC_T_CALM1      equ 0x1A    ; u16             calm       while timer <  T_CALM1
RMC_T_RIGHT      equ 0x1C    ; u16             right wind while timer <  T_RIGHT, then calm
RMC_T_CYCLE      equ 0x1E    ; u16             timer wraps to 0 at T_CYCLE
RMC_WIND_START   equ 0x20    ; u16 timer value on entering the room (720 = start inside the second calm)
RMC_W_GROUND     equ 0x24    ; s32 X-speed change per frame on the ground
RMC_W_AIR        equ 0x28    ; s32 ... in the air
RMC_W_CROUCH     equ 0x2C    ; s32 ... crouching / sliding
RMC_W_HITSTUN    equ 0x30    ; s32 ... in hit-stun
RMC_W_MAX        equ 0x34    ; s32 wind only accelerates the player up to this speed
RMC_B_MINVY      equ 0x38    ; s32 hold-jump minimum bounce speed
RMC_B_RISEVY     equ 0x3C    ; s32 Y speed forced while a bounce rises
RMC_SIZE         equ 0x40

; ------------------------------------------------------------------ RAM layout (RM_RAM)
RM_BOSS          equ 0x00    ; u8  BossFlags bit index of the boss in this room, 0xFF = none
RM_MODE          equ 0x01    ; u8  mode resolved for this visit (0 = off)
RM_WARM          equ 0x02    ; u8  warm-up counter
RM_ACTIVE        equ 0x03    ; u8  1 while an effect ran this frame (for RAM watch while testing)
RM_PREVAIR       equ 0x04    ; u8  airborne nibble of the previous frame
RM_BTIMER        equ 0x05    ; u8  bounce frames elapsed
RM_BFRAMES       equ 0x06    ; u8  bounce length, 0 = no bounce rising
RM_LIST          equ 0x08    ; u32 entity list the room was scanned for (cache key)
RM_TIMER         equ 0x0C    ; u32 wind timer
RM_PREVVY        equ 0x10    ; s32 player Y speed after the previous frame
RM_LASTOVR       equ 0x14    ; u32 FrameCounter of the last SetInputOverride call
RM_LCG           equ 0x18    ; u32 private generator for RM_M_PICK_ONE (never the game's RNG at 0x02000008)
RM_LASTFRAME     equ 0x1C    ; u32 FrameCounter of the previous rm_frame call
RM_MAGIC         equ 0x20    ; u32 'RMOD' once the block was cleared
RM_RAM_SIZE      equ 0x40
RM_MAGIC_VALUE   equ 0x444F4D52

RM_SCAN_MAX      equ 64      ; room entity lists are short; stop after 64 entries even without a terminator

; ==================================================================================================================
.align 4
rm_frame:
    push {r4-r7, lr}
    ldr  r7, =RM_RAM
    ldr  r6, =rm_config
    ldrb r0, [r6, RMC_ENABLED]
    cmp  r0, 0
    beq  @@exit
    bl   rm_ram_init
    ldr  r1, =GameState                 ; 4 = in game (UpdateGameState jump table, 0x08000590)
    ldrb r0, [r1]
    cmp  r0, 4
    bne  @@exit
    ldr  r1, =MenuState                 ; 1 = normal play (in-game state table at 0x0800BEF8, case 0x0800C148)
    ldrb r0, [r1]
    cmp  r0, 1
    bne  @@exit
    ldr  r1, =FrameCounter              ; frames since the previous call: pause menu, transitions, reloads
    ldr  r0, [r1]
    ldr  r1, [r7, RM_LASTFRAME]
    str  r0, [r7, RM_LASTFRAME]
    sub  r0, r0, r1
    cmp  r0, 1
    beq  @@no_gap
    ldrb r1, [r6, RMC_GAP_RESET]
    cmp  r0, r1
    bcc  @@small_gap
    mov  r0, 0
    str  r0, [r7, RM_LIST]              ; long gap: rescan and restart the warm-up
@@small_gap:
    bl   rm_clear_motion                ; any gap: forget landing history and stop a running bounce
@@no_gap:
    ldr  r1, =RM_RoomEntityListPtr
    ldr  r0, [r1]
    ldr  r1, [r7, RM_LIST]
    cmp  r0, r1
    beq  @@same_room
    str  r0, [r7, RM_LIST]
    bl   rm_scan_room
    strb r0, [r7, RM_BOSS]
    bl   rm_reset_fight
@@same_room:
    ldrb r5, [r7, RM_MODE]
    cmp  r5, 0
    beq  @@exit                         ; no boss here, or this boss's modifier is off
    bl   rm_fight_active
    cmp  r0, 0
    beq  @@idle
    ldrb r0, [r7, RM_WARM]
    ldrb r1, [r6, RMC_WARMUP]
    cmp  r0, r1
    bcs  @@run
    add  r0, 1
    strb r0, [r7, RM_WARM]
    b    @@idle_keep_warm
@@run:
    mov  r0, 1
    strb r0, [r7, RM_ACTIVE]
    mov  r0, RM_M_WINDY
    tst  r0, r5
    beq  @@no_wind
    bl   rm_windy
@@no_wind:
    mov  r0, RM_M_BOUNCY
    tst  r0, r5
    beq  @@exit
    bl   rm_bouncy
    b    @@exit
@@idle:
    mov  r0, 0
    strb r0, [r7, RM_WARM]
@@idle_keep_warm:
    mov  r0, 0
    strb r0, [r7, RM_ACTIVE]
    bl   rm_clear_motion
@@exit:
    pop  {r4-r7}
    pop  {r0}
    bx   r0
    .pool

; ------------------------------------------------------------------ RAM block init (EWRAM is not cleared for us)
rm_ram_init:
    ldr  r0, [r7, RM_MAGIC]
    ldr  r1, =RM_MAGIC_VALUE
    cmp  r0, r1
    beq  @@done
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
@@done:
    bx   lr
    .pool

rm_clear_motion:
    mov  r0, 0
    strb r0, [r7, RM_BFRAMES]
    strb r0, [r7, RM_BTIMER]
    strb r0, [r7, RM_PREVAIR]
    str  r0, [r7, RM_PREVVY]
    bx   lr

; ------------------------------------------------------------------ new room: reset state, resolve the mode
rm_reset_fight:
    push {lr}
    bl   rm_clear_motion
    mov  r0, 0
    strb r0, [r7, RM_WARM]
    strb r0, [r7, RM_ACTIVE]
    ldrh r0, [r6, RMC_WIND_START]
    str  r0, [r7, RM_TIMER]
    ldrb r1, [r7, RM_BOSS]
    mov  r0, 0
    cmp  r1, 16
    bcs  @@store                        ; 0xFF: not a boss room
    add  r1, RMC_MODES
    ldrb r0, [r6, r1]
    mov  r2, RM_M_PICK_ONE
    tst  r0, r2
    beq  @@store
    bic  r0, r2
    cmp  r0, RM_M_WINDY | RM_M_BOUNCY
    bne  @@store
    ldr  r1, [r7, RM_LCG]               ; LCG mixed with the frame counter; the game's RNG is left untouched
    ldr  r2, =FrameCounter
    ldr  r2, [r2]
    add  r1, r1, r2
    ldr  r2, =1103515245
    mul  r1, r2
    ldr  r2, =12345
    add  r1, r1, r2
    str  r1, [r7, RM_LCG]
    lsr  r0, r1, 16
    mov  r2, 1
    and  r0, r2
    add  r0, 1                          ; 1 = windy, 2 = bouncy
@@store:
    strb r0, [r7, RM_MODE]
    pop  {r0}
    bx   r0
    .pool

; ------------------------------------------------------------------ which boss lives in this room?
; r0 = room entity list (12-byte entries: s16 x, s16 y, u8 uid, u8 type, u8 subtype, u8, u16 varA, u16 varB;
; x = 0x7FFF ends the list). Returns the BossFlags bit index of the first boss enemy with varA != 0, else 0xFF.
; varA = 0 is the common-enemy variant of Creaking Skull / Manticore / Great Armor / Big Golem that Fuse's enemy
; rando can place anywhere (it resets varA/varB to 0/0); the boss rooms use varA = 1 (Great Armor: 0x0F).
rm_scan_room:
    push {r5}
    lsr  r1, r0, 25
    cmp  r1, 4                          ; list must be in ROM (0x08000000-0x09FFFFFF)
    bne  @@none
    mov  r5, RM_SCAN_MAX
@@entity:
    ldrh r1, [r0]
    ldr  r2, =0x7FFF
    cmp  r1, r2
    beq  @@none
    ldrb r1, [r0, 5]                    ; type 1 = enemy
    cmp  r1, 1
    bne  @@next
    ldrh r1, [r0, 8]                    ; varA
    cmp  r1, 0
    beq  @@next
    ldrb r1, [r0, 6]                    ; enemy id
    ldr  r3, =rm_boss_ids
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
    b    @@ret
@@next:
    add  r0, 12
    sub  r5, 1
    bne  @@entity
@@none:
    mov  r0, 0xFF
@@ret:
    pop  {r5}
    bx   lr
    .pool

; ------------------------------------------------------------------ gates; r0 = 1 if the effect may run this frame
rm_fight_active:
    ldrb r3, [r7, RM_BOSS]
    ldr  r1, =BossFlags                 ; boss already defeated (bit set by Create_BossOrb / PickupItem)
    ldrh r0, [r1]
    lsr  r0, r3
    mov  r1, 1
    tst  r0, r1
    bne  @@no
    ldr  r1, =GlobalFlags
    ldr  r0, [r1]
    ldr  r2, =RM_GF_EVENT_MASK          ; cutscene event running or locking input
    tst  r0, r2
    bne  @@no
    cmp  r3, RM_BOSS_CHAOS
    beq  @@hp
    mov  r2, RM_GF_BOSS_FIGHT           ; fight armed (set by the boss, cleared when it dies)
    tst  r0, r2
    beq  @@no
@@hp:
    ldr  r1, =PlayerHP
    mov  r2, 0
    ldrsh r0, [r1, r2]
    cmp  r0, 0
    ble  @@no
    ldr  r1, =JuliusModeFlag
    ldrb r0, [r1]
    cmp  r0, 0
    beq  @@lock
    ldrb r0, [r6, RMC_FLAGS]
    mov  r1, RMF_JULIUS
    tst  r0, r1
    beq  @@no
@@lock:
    ldrb r0, [r6, RMC_FLAGS]
    mov  r1, RMF_LOCKSTAMP
    tst  r0, r1
    beq  @@yes
    ldr  r1, =FrameCounter
    ldr  r0, [r1]
    ldr  r1, [r7, RM_LASTOVR]
    sub  r0, r0, r1
    cmp  r0, 2
    bcc  @@no                           ; input forced this frame or the previous one
@@yes:
    mov  r0, 1
    bx   lr
@@no:
    mov  r0, 0
    bx   lr
    .pool

; ------------------------------------------------------------------ windy (after Xanthus, aos_r_windy_mode.asm)
rm_windy:
    push {r4, r5, lr}
    ldr  r4, =PlayerEntity
    ldrh r0, [r4, ENT_STATE]            ; state | substate << 8
    ldr  r1, =0x0309                    ; Xanthus: state 9 / substate 3 = rush soul -> no wind, cycle paused
    cmp  r0, r1
    beq  @@ret
    ldr  r5, [r6, RMC_W_GROUND]
    ldrb r0, [r4, 0x10]
    mov  r1, 0x02                       ; jumping / airborne
    tst  r0, r1
    beq  @@s1
    ldr  r5, [r6, RMC_W_AIR]
@@s1:
    ldrb r0, [r4, 0x11]
    mov  r1, 0x04                       ; crouching / sliding
    tst  r0, r1
    beq  @@s2
    ldr  r5, [r6, RMC_W_CROUCH]
@@s2:
    ldrb r0, [r4, 0x10]
    mov  r1, 0x80                       ; hit-stun
    tst  r0, r1
    beq  @@s3
    ldr  r5, [r6, RMC_W_HITSTUN]
@@s3:
    ldr  r0, [r7, RM_TIMER]
    add  r0, 1
    ldrh r1, [r6, RMC_T_CYCLE]
    cmp  r0, r1
    bcc  @@t_ok
    mov  r0, 0
@@t_ok:
    str  r0, [r7, RM_TIMER]
    ldrh r1, [r6, RMC_T_LEFT]
    cmp  r0, r1
    bcc  @@left
    ldrh r1, [r6, RMC_T_CALM1]
    cmp  r0, r1
    bcc  @@ret
    ldrh r1, [r6, RMC_T_RIGHT]
    cmp  r0, r1
    bcc  @@right
    b    @@ret
@@left:
    ldr  r0, [r4, ENT_VX]
    ldr  r1, [r6, RMC_W_MAX]
    neg  r1, r1
    cmp  r0, r1
    blt  @@dust_left                    ; already faster than the wind
    sub  r0, r0, r5
    str  r0, [r4, ENT_VX]
@@dust_left:
    mov  r0, 0
    bl   rm_wind_particle
    b    @@ret
@@right:
    ldr  r0, [r4, ENT_VX]
    ldr  r1, [r6, RMC_W_MAX]
    cmp  r0, r1
    bgt  @@dust_right
    add  r0, r0, r5
    str  r0, [r4, ENT_VX]
@@dust_right:
    mov  r0, 1
    bl   rm_wind_particle
@@ret:
    pop  {r4, r5}
    pop  {r0}
    bx   r0
    .pool

; r0 = 0 wind blowing left, 1 wind blowing right. One dust particle every 16 frames of GameTime (Xanthus).
rm_wind_particle:
    push {r4, r5, lr}
    mov  r5, r0
    ldrb r0, [r6, RMC_FLAGS]
    mov  r1, RMF_PARTICLES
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
    ldr  r3, =0x160000                  ; 22 px
    sub  r1, r1, r3                     ; above the player
    cmp  r5, 0
    bne  @@from_left
    add  r0, r0, r3                     ; wind to the left: dust starts on the player's right
    b    @@spawn
@@from_left:
    sub  r0, r0, r3
@@spawn:
    mov  r2, 4                          ; Xanthus: animation 4 of the common sprite = dust
    mov  r3, 6                          ; Xanthus: 4th argument (OBJ palette) 6
    ldr  r4, =Particle_Create           ; slots 0x49..0xCF, returns 0 when full
    bl   rm_call_r4
    cmp  r0, 0                          ; (Xanthus writes through a null pointer here)
    beq  @@ret
    ldr  r1, =0x30000
    cmp  r5, 0
    bne  @@vel
    neg  r1, r1
@@vel:
    str  r1, [r0, ENT_VX]
@@ret:
    pop  {r4, r5}
    pop  {r0}
    bx   r0
rm_call_r4:
    bx   r4
    .pool

; ------------------------------------------------------------------ bouncy (after Xanthus, aos_r_bouncy_mode.asm)
; Xanthus spawns a helper entity in a room-entity slot (0x1B..0x48) to keep pushing the player up; we keep the
; same per-frame logic in RAM instead (this hook already runs after the player's update every frame), so a full
; room cannot swallow the bounce and no slot is taken from the boss or a swarm.
rm_bouncy:
    push {r4, r5, lr}
    ldr  r4, =PlayerEntity
    ldrb r5, [r4, 0x10]
    mov  r0, 0x0F
    and  r5, r0                         ; airborne nibble (0 = on the ground)
    bne  @@track
    ldrb r0, [r7, RM_PREVAIR]
    cmp  r0, 0
    beq  @@track
    ldr  r0, [r7, RM_PREVVY]            ; landed: the landing code zeroed the speed, restore last frame's
    str  r0, [r4, ENT_VY]
    ldrb r0, [r4, ENT_STATE]
    cmp  r0, 4                          ; hard landing -> back to normal state
    bne  @@no_hard_landing
    mov  r0, 0
    strb r0, [r4, ENT_STATE]
@@no_hard_landing:
    ldrb r0, [r4, 0x10]
    mov  r1, 0xF0
    and  r1, r0
    cmp  r1, 0x80                       ; only the hurt bit in the high nibble -> clear it (Xanthus)
    bne  @@no_hurt
    sub  r0, 0x80
    strb r0, [r4, 0x10]
@@no_hurt:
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
    blt  @@speed                        ; landing speed already above the minimum
    str  r1, [r4, ENT_VY]
@@speed:
    ldr  r0, [r4, ENT_VY]
    asr  r0, r0, 16                     ; px per frame (Xanthus uses lsr; asr keeps an upward speed negative)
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
    bls  @@len_ok
    mov  r0, 0xFF
@@len_ok:
    strb r0, [r7, RM_BFRAMES]
    mov  r0, 0
    strb r0, [r7, RM_BTIMER]
    ldrb r0, [r4, 0x10]
    mov  r1, 0xF2                       ; Xanthus: keep the attack bits
    and  r0, r1
    strb r0, [r4, 0x10]
@@none:
    bx   lr
    .pool

; r4 = player entity, r0 = anything. One frame of a running bounce (Xanthus func_bounce_update).
rm_bounce_step:
    ldrb r0, [r4, ENT_STATE]
    cmp  r0, 0x11                       ; teleporting
    beq  @@stop
    cmp  r0, 0x0F                       ; petrified (Xanthus: stone + bounce misbehaves)
    beq  @@stop
    ldrb r1, [r7, RM_BTIMER]
    add  r1, 1
    ldrb r2, [r7, RM_BFRAMES]
    cmp  r1, r2
    bcs  @@stop
    strb r1, [r7, RM_BTIMER]
    cmp  r1, 2                          ; first frame: the speed is still 0 from the landing
    bcc  @@push
    ldrb r2, [r4, 0x13]
    mov  r3, 0x20                       ; bumped the ceiling
    tst  r2, r3
    bne  @@stop
    cmp  r0, 7                          ; dive kick
    beq  @@stop
    cmp  r0, 5                          ; Hippogryph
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
    mov  r3, 0x04                       ; double jump started
    tst  r2, r3
    bne  @@stop
@@push:
    ldr  r2, [r6, RMC_B_RISEVY]
    str  r2, [r4, ENT_VY]
    ldrb r2, [r4, 0x10]
    mov  r3, 0x02                       ; stay in the single-jump state
    orr  r2, r3
    strb r2, [r4, 0x10]
    bx   lr
@@stop:
    mov  r0, 0
    strb r0, [r7, RM_BFRAMES]
    bx   lr
    .pool

; ------------------------------------------------------------------ optional: input-lock stamp
; Reached from the 8-byte stub at SetInputOverride 0x080009A0 ("ldr r3,[pc,#0] ; bx r3 ; .word this|1"), which
; replaces push {r4,r5,lr} / movs r4,r0 / movs r5,r1 / ldr r0,=0x084F0B14. r0/r1 are the caller's arguments,
; r2/r3 are free, lr is still the caller's return address. Replays the four instructions, continues at 0x080009A8.
rm_input_override_hook:
    ldr  r2, =FrameCounter
    ldr  r2, [r2]
    ldr  r3, =RM_RAM + RM_LASTOVR
    str  r2, [r3]
    push {r4, r5, lr}
    mov  r4, r0
    mov  r5, r1
    ldr  r0, =RamBasePtr
    ldr  r3, =0x080009A9
    bx   r3
    .pool

; ------------------------------------------------------------------ data
rm_credit:                              ; kept in the ROM next to the code it describes
    .ascii "Windy/Bouncy boss rooms after Xanthus (AoS Reprise)"
    .byte 0

.align 4
rm_boss_ids:                           ; (enemy id, BossFlags bit index); ids from DSVEdit aos_constants.rb,
    .byte 0x21, 0x0B                    ; Creaking Skull   bit indexes checked against each boss room's
    .byte 0x36, 0x0A                    ; Manticore        inside boss door (special object 2/4, varA 1, varB)
    .byte 0x3C, 0x0F                    ; Great Armor
    .byte 0x45, 0x0C                    ; Big Golem
    .byte 0x6A, 0x04                    ; Headhunter
    .byte 0x6B, 0x01                    ; Death
    .byte 0x6C, 0x05                    ; Legion
    .byte 0x6D, 0x06                    ; Balore
    .byte 0x6E, 0x02                    ; Julius Belmont
    .byte 0x6F, 0x00                    ; Graham
    .byte 0x70, RM_BOSS_CHAOS           ; Chaos (no door; DSVEdit index)
    .byte 0xFF, 0xFF

.align 4
rm_config:
    .byte RM_CFG_ENABLED                ; +0x00 enabled
    .byte 90                            ; +0x01 warm-up frames (1.5 s)
    .byte RM_CFG_FLAGS                  ; +0x02 flags
    .byte 120                           ; +0x03 gap (frames) that restarts the warm-up
    .byte 4, 6, 2, 0x02                 ; +0x04 bounce frames/px, minus, min px/frame, ability-flag cancel mask
    ; +0x08 mode per BossFlags bit index: 0 Graham, 1 Death, 2 Julius, 3 -, 4 Headhunter, 5 Legion, 6 Balore,
    ; 7 Chaos, 8 (Minotaur), 9 -, 10 Manticore, 11 Creaking Skull, 12 Big Golem, 13 -, 14 -, 15 Great Armor
    .byte RM_CFG_MODE_DEFAULT, RM_CFG_MODE_DEFAULT, RM_CFG_MODE_DEFAULT, 0
    .byte RM_CFG_MODE_DEFAULT, RM_CFG_MODE_DEFAULT, RM_CFG_MODE_DEFAULT, RM_CFG_MODE_CHAOS
    .byte 0, 0, RM_CFG_MODE_DEFAULT, RM_CFG_MODE_DEFAULT
    .byte RM_CFG_MODE_DEFAULT, 0, 0, RM_CFG_MODE_DEFAULT
    .halfword 300, 420, 720, 840        ; +0x18 wind cycle (Xanthus: 5 s left, 2 s calm, 5 s right, 2 s calm)
    .halfword 720, 0                    ; +0x20 start inside the second calm; reserved
    .word 0x3000                        ; +0x24 ground (Xanthus: 0x4000 made the player slide)
    .word 0x4A00                        ; +0x28 air
    .word 0x1000                        ; +0x2C crouch / slide
    .word 0x2000                        ; +0x30 hit-stun
    .word 0x20000                       ; +0x34 max assisted speed (2 px/frame)
    .word 0x30000                       ; +0x38 hold-jump minimum bounce speed
    .word -0x40000                      ; +0x3C bounce rise speed (4 px/frame up)
rm_config_end:
.if rm_config_end - rm_config != RMC_SIZE
    .error "rm_config size mismatch"
.endif
