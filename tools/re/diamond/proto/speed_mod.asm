; speed_mod.asm - DiamondSoul "Plus or Minus speed" enemy stat roll and "Graham always +Speed" (PROTOTYPE,
; armips v0.11.0, Thumb). Design and evidence: docs/re/diamond/stats-and-weapons.md, part A.
;
; Module only: .include it inside an output block of a build file that has already included
; ../asm/ds_vanilla.inc (see speed_mod_testrom.asm).
;
; HOW IT WORKS. UpdateEntities (0x08000B64) calls every live entity's update function through
; `bl CallFuncInR1` at 0x08000B96 (r0 = entity, r1 = update function). The build file replaces that single BL with
; a BL to an 8-byte trampoline in the BL-reachable French string block, which jumps to spd_entity_call. For entities
; outside the room slots 0x1B..0x48 spd_entity_call is exactly `bx r1`. For a room entity with a speed class it
; runs the update twice (plus class) or not at all (minus class) on k of every 8 frames, which is how Xanthus's
; "hyper mode" (aos_r_hyper_mode_*.asm, research/aos_patches-main) makes enemies faster; the minus direction, the
; per-type classes, the call site and every guard are ours. No Xanthus code is copied; the idea (double update on
; a fraction of frames) and the knowledge of which entities misbehave (Quetzalcoatl, Man-Eater tentacles, Needles,
; Graham's fireballs, spawner counters) come from his patches and must be credited.
;
; Interface
;   spd_entity_call   target of the trampoline. In: r0 = entity, r1 = update fn, lr = return into UpdateEntities.
;                     Clobbers r0-r3 (as CallFuncInR1 + the update would), preserves r4-r7.
;   spd_config        SPC_SIZE-byte option block; the DiamondSoul engine writes it per seed.
; Required equs from the includer
;   SPD_RAM           base of SPDR_SIZE bytes of otherwise unused EWRAM
;   SPD_DEBUG_KEYS    1 = L+R held + Right pressed toggles the module (test ROMs only)

; ------------------------------------------------------------------ vanilla addresses not in ds_vanilla.inc
.definelabel SPD_EnemyTableUpdate, 0x080E9648    ; EnemyTable + 4: update pointer of enemy 0 (stride 0x24)
.definelabel SPD_CurrentRoomPtr,   0x02000088    ; u32 room header pointer (aos-kb.md 5)
SPD_ROOM_END        equ 0x02002A88               ; first byte after room slot 0x48 (= ParticleSlot0)
SPD_ENT_FLAGS59     equ 0x59                      ; u8, bit 3 = delete after this update (UpdateEntities 0x08000BA0)
SPD_ENEMY_COUNT     equ 113

; ------------------------------------------------------------------ class byte
; 0            no change
; 0x01..0x08   plus: one extra update on k of every 8 frames (k = class & 0x0F; +12.5 % .. +100 %)
; 0x81..0x84   minus: the update is skipped on k of every 8 frames (k = class & 0x0F; -12.5 % .. -50 %)
; bit 6 (0x40) is added internally for HP-less companions (their HP field is not checked by spd_alive)
SPD_MINUS           equ 0x80
SPD_NOHP            equ 0x40

; ------------------------------------------------------------------ config block layout (spd_config)
SPC_ENABLED  equ 0x00    ; u8  master switch (0 = every call is a plain bx r1)
SPC_FLAGS    equ 0x01    ; u8  bit0: spread the active frames by slot index (fewer extra updates in one frame)
SPC_BUDGET   equ 0x02    ; u8  max extra updates per frame (0 = unlimited)
SPC_NCOMP    equ 0x03    ; u8  used entries in SPC_COMP
SPC_NGATE    equ 0x04    ; u8  used entries in SPC_GATE
SPC_NROOM    equ 0x05    ; u8  used entries in SPC_ROOM
SPC_NEXCL    equ 0x06    ; u8  used entries in SPC_EXCL
SPC_PATTERN  equ 0x08    ; u8[16] frame mask for k (bit p = frame phase p is active); [0] = 0
SPC_CLASS    equ 0x18    ; u8[113] class per enemy id (0x18..0x88)
SPC_COMP     equ 0x8C    ; 8 x {u32 update|1, u8 owner id, 3 pad}: HP-less parts that move with their owner's class
SPC_GATE     equ 0xCC    ; 4 x {u8 owner id, u8 n | 0x80 (= allowed while owner absent), u8 blocked states[6]}
SPC_ROOM     equ 0xEC    ; 2 x {u32 room header, u8 owner id, 3 pad}: every HP>0 room entity in that room
SPC_EXCL     equ 0xFC    ; 4 x u32 update|1 never changed by the secondary rules
SPC_SIZE     equ 0x10C
SPC_MAXCOMP  equ 8
SPC_MAXGATE  equ 4
SPC_MAXROOM  equ 2
SPC_MAXEXCL  equ 4

; ------------------------------------------------------------------ RAM layout (SPD_RAM)
SPDR_LASTFRAME equ 0x00  ; u32 FrameCounter when the budget was last refilled
SPDR_BUDGET    equ 0x04  ; u8  extra updates left in this frame
SPDR_GATEOK    equ 0x05  ; u8  bit i = gate i's owner was last seen in an allowed state
SPDR_OFF       equ 0x06  ; u8  DEBUG: 1 = module switched off in game
SPDR_GATEFRM   equ 0x08  ; u32[4] FrameCounter when gate i's owner was last classified
SPDR_NEXTRA    equ 0x18  ; u32 extra updates run (statistics for RAM watch)
SPDR_NSKIP     equ 0x1C  ; u32 updates skipped
SPDR_MAGIC     equ 0x20  ; u32 'SPDS' once the block was cleared (EWRAM is not known to be zero at boot)
SPDR_SIZE      equ 0x24
SPD_MAGIC_VALUE equ 0x53445053

; ==================================================================================================================
.align 4
spd_entity_call:
    ldr  r2, =RoomEntitySlot0
    cmp  r0, r2
    bcc  spd_tail                       ; player, weapon/soul and restricted slots: untouched
    ldr  r2, =SPD_ROOM_END
    cmp  r0, r2
    bcs  spd_tail                       ; particles / projectiles 0x49..0xCF: untouched
    push {r4-r7, lr}
    mov  r4, r0                         ; r4 = entity
    mov  r5, r1                         ; r5 = update function
    ldr  r7, =spd_config
    ldrb r0, [r7, SPC_ENABLED]
    cmp  r0, 0
    beq  @@plain
    ldr  r1, =GameState
    ldrb r0, [r1]
    cmp  r0, 4
    bne  @@plain
    bl   spd_frame_start                ; budget refill once per frame (+ DEBUG toggle)
    ldr  r1, =SPD_RAM
    ldrb r0, [r1, SPDR_OFF]
    cmp  r0, 0
    bne  @@plain
    bl   spd_classify                   ; r0 = class
    cmp  r0, 0
    beq  @@plain
    mov  r6, r0
    ldr  r1, =FrameCounter              ; frame phase 0..7
    ldr  r0, [r1]
    ldrb r1, [r7, SPC_FLAGS]
    lsr  r1, r1, 1
    bcc  @@phase
    ldrb r1, [r4, ENT_SLOT]
    add  r0, r0, r1
@@phase:
    mov  r1, 7
    and  r0, r1
    mov  r1, 0x0F
    and  r1, r6
    mov  r2, r7
    add  r2, SPC_PATTERN
    ldrb r1, [r2, r1]
    lsr  r1, r0
    lsr  r1, r1, 1
    bcc  @@plain                        ; not an active frame for this class
    lsl  r0, r6, 24
    bmi  @@minus
    bl   spd_call_update                ; plus: the normal update ...
    bl   spd_take_budget
    cmp  r0, 0
    beq  @@done
    bl   spd_alive                      ; ... then one more, only if the entity is still alive and not deleted
    cmp  r0, 0
    beq  @@done
    ldr  r0, [r4, ENT_UPDATE]           ; and still the same object in the same state function: a slot freed and
    cmp  r0, r5                         ; re-used by a new entity during the first call is not updated twice
    bne  @@done
    bl   spd_call_update
    ldr  r1, =SPD_RAM
    ldr  r0, [r1, SPDR_NEXTRA]
    add  r0, 1
    str  r0, [r1, SPDR_NEXTRA]
    b    @@done
@@minus:
    bl   spd_alive                      ; never skip a dying entity or one already marked for deletion:
    cmp  r0, 0                          ; its update may own a parent's counter (spawner children)
    beq  @@plain
    ldr  r1, =SPD_RAM
    ldr  r0, [r1, SPDR_NSKIP]
    add  r0, 1
    str  r0, [r1, SPDR_NSKIP]
    b    @@done                         ; skip: no update this frame (draw and i-frame tick still run)
@@plain:
    bl   spd_call_update
@@done:
    pop  {r4-r7}
    pop  {r0}
    bx   r0
spd_tail:
    bx   r1
    .pool

; ------------------------------------------------------------------ r5(r4): run the entity's update
spd_call_update:
    push {lr}
    mov  r0, r4
    bl   spd_bx_r5
    pop  {r0}
    bx   r0
spd_bx_r5:
    bx   r5

; ------------------------------------------------------------------ r0 = 1 if r4 is alive: slot used, not marked for
; deletion, HP > 0, and the player is alive
spd_alive:
    ldr  r0, [r4, ENT_UPDATE]
    cmp  r0, 0
    beq  @@no
    mov  r0, r4
    add  r0, SPD_ENT_FLAGS59
    ldrb r0, [r0]
    lsr  r0, r0, 4                      ; bit 3 -> carry
    bcs  @@no
    lsl  r0, r6, 25                     ; class bit 6 (SPD_NOHP): HP-less companion, skip the HP test
    bmi  @@player
    mov  r0, ENT_HP
    ldrsh r0, [r4, r0]
    cmp  r0, 0
    ble  @@no
@@player:
    ldr  r0, =PlayerHP
    ldrh r0, [r0]
    cmp  r0, 0
    beq  @@no
    mov  r0, 1
    bx   lr
@@no:
    mov  r0, 0
    bx   lr
    .pool

; ------------------------------------------------------------------ once per frame: refill the extra-update budget
spd_frame_start:
    ldr  r3, =SPD_RAM
    ldr  r0, [r3, SPDR_MAGIC]
    ldr  r1, =SPD_MAGIC_VALUE
    cmp  r0, r1
    beq  @@inited
    mov  r0, 0                          ; first call since boot: clear the block
    mov  r2, SPDR_MAGIC
@@clr:
    sub  r2, 4
    str  r0, [r3, r2]
    bne  @@clr
    str  r1, [r3, SPDR_MAGIC]
@@inited:
    ldr  r1, =FrameCounter
    ldr  r0, [r1]
    ldr  r1, [r3, SPDR_LASTFRAME]
    cmp  r0, r1
    beq  @@ret
    str  r0, [r3, SPDR_LASTFRAME]
    ldrb r0, [r7, SPC_BUDGET]
    strb r0, [r3, SPDR_BUDGET]
.if SPD_DEBUG_KEYS
    ldr  r1, =KeysHeld                  ; DEBUG: L+R held and Right pressed toggles the module
    ldrh r0, [r1]
    ldr  r2, =0x0300
    and  r0, r2
    cmp  r0, r2
    bne  @@ret
    ldrh r0, [r1, 2]                    ; KeysPressed
    mov  r2, 0x10
    tst  r0, r2
    beq  @@ret
    ldrb r0, [r3, SPDR_OFF]
    mov  r2, 1
    eor  r0, r2
    strb r0, [r3, SPDR_OFF]
.endif
@@ret:
    bx   lr
    .pool

; ------------------------------------------------------------------ r0 = 1 if one more extra update is allowed
spd_take_budget:
    ldrb r0, [r7, SPC_BUDGET]
    cmp  r0, 0
    beq  @@yes                          ; 0 = unlimited
    ldr  r1, =SPD_RAM
    ldrb r0, [r1, SPDR_BUDGET]
    cmp  r0, 0
    beq  @@no
    sub  r0, 1
    strb r0, [r1, SPDR_BUDGET]
@@yes:
    mov  r0, 1
    bx   lr
@@no:
    mov  r0, 0
    bx   lr
    .pool

; ------------------------------------------------------------------ class of entity r4 (update fn r5) -> r0
; Primary rule:   enemy id +0x36 < 113, class[id] != 0, update == EnemyTable[id].update, HP > 0, owner gate open.
;                 Only the enemy itself (as spawned from its DNA, or a spawner child that copied the parent's update)
;                 matches; a special object whose subtype collides with an enemy id never does.
; Secondary rules (exclusion list first): companion update pointers, then "room-wide" (every HP>0 entity in a
;                 configured room), each mapped to an owner id whose class (and gate) applies.
spd_classify:
    push {r6, lr}
    mov  r0, ENT_ENEMYID
    ldrb r0, [r4, r0]
    cmp  r0, SPD_ENEMY_COUNT
    bcs  @@secondary
    mov  r1, r7
    add  r1, SPC_CLASS
    ldrb r6, [r1, r0]
    cmp  r6, 0
    beq  @@secondary
    lsl  r1, r0, 3
    add  r1, r1, r0
    lsl  r1, r1, 2                      ; id * 0x24
    ldr  r2, =SPD_EnemyTableUpdate
    ldr  r1, [r2, r1]
    cmp  r1, r5
    bne  @@secondary
    mov  r1, ENT_HP
    ldrsh r1, [r4, r1]
    cmp  r1, 0
    ble  @@none
    mov  r1, 1                          ; r0 = owner id = this enemy
    bl   spd_gate
    cmp  r0, 0
    beq  @@none
    mov  r0, r6
    b    @@ret
@@secondary:
    ldrb r2, [r7, SPC_NEXCL]
    mov  r3, r7
    add  r3, SPC_EXCL
@@excl:
    cmp  r2, 0
    beq  @@comp0
    ldr  r1, [r3]
    cmp  r1, r5
    beq  @@none
    add  r3, 4
    sub  r2, 1
    b    @@excl
@@comp0:
    ldrb r2, [r7, SPC_NCOMP]
    mov  r3, r7
    add  r3, SPC_COMP
@@comp:
    cmp  r2, 0
    beq  @@room0
    ldr  r1, [r3]
    cmp  r1, r5
    beq  @@owner_nohp
    add  r3, 8
    sub  r2, 1
    b    @@comp
@@room0:
    ldrb r2, [r7, SPC_NROOM]
    cmp  r2, 0
    beq  @@none
    mov  r1, ENT_HP
    ldrsh r1, [r4, r1]
    cmp  r1, 0
    ble  @@none
    ldr  r1, =SPD_CurrentRoomPtr
    ldr  r6, [r1]
    mov  r3, r7
    add  r3, SPC_ROOM
@@room:
    ldr  r1, [r3]
    cmp  r1, r6
    beq  @@owner_hp
    add  r3, 8
    sub  r2, 1
    bne  @@room
    b    @@none
@@owner_nohp:
    mov  r2, SPD_NOHP                   ; companion: HP-less part (hands, hazards)
    b    @@owner
@@owner_hp:
    mov  r2, 0                          ; room-wide: HP > 0 was checked above
@@owner:
    ldrb r0, [r3, 4]                    ; owner id
    cmp  r0, SPD_ENEMY_COUNT
    bcs  @@none
    mov  r1, r7
    add  r1, SPC_CLASS
    ldrb r6, [r1, r0]
    cmp  r6, 0
    beq  @@none
    orr  r6, r2                         ; spd_gate preserves r6
    mov  r1, 0                          ; not the owner itself
    bl   spd_gate
    cmp  r0, 0
    beq  @@none
    mov  r0, r6
    b    @@ret
@@none:
    mov  r0, 0
@@ret:
    pop  {r6}
    pop  {r1}
    bx   r1
    .pool

; ------------------------------------------------------------------ owner gate: r0 = owner id, r1 = 1 if r4 IS the
; owner. Returns r0 = 1 allowed / 0 blocked. Owners without a gate entry are always allowed.
; The owner records "allowed = its state +0x0A is not in the blocked list" every frame it is classified; parts and
; room-wide entities follow that record while it is at most 2 frames old (the owner may update after them), else
; the gate's 0x80 flag decides.
spd_gate:
    push {r5, r6, lr}
    ldrb r2, [r7, SPC_NGATE]
    mov  r3, r7
    add  r3, SPC_GATE
    mov  r6, 0                          ; gate index
@@find:
    cmp  r2, 0
    beq  @@open
    ldrb r5, [r3]
    cmp  r5, r0
    beq  @@have
    add  r3, 8
    add  r6, 1
    sub  r2, 1
    b    @@find
@@have:
    cmp  r1, 0
    beq  @@part
    ldrb r5, [r4, ENT_STATE]            ; the owner itself
    ldrb r2, [r3, 1]
    lsl  r2, r2, 25
    lsr  r2, r2, 25                     ; n (low 7 bits)
    add  r3, 2
    mov  r1, 1
@@st:
    cmp  r2, 0
    beq  @@rec
    ldrb r0, [r3]
    cmp  r0, r5
    beq  @@blocked
    add  r3, 1
    sub  r2, 1
    b    @@st
@@blocked:
    mov  r1, 0
@@rec:
    ldr  r3, =SPD_RAM                   ; gateOk bit and frame stamp
    ldrb r2, [r3, SPDR_GATEOK]
    mov  r0, 1
    lsl  r0, r6
    bic  r2, r0
    cmp  r1, 0
    beq  @@rec2
    orr  r2, r0
@@rec2:
    strb r2, [r3, SPDR_GATEOK]
    lsl  r0, r6, 2
    add  r0, r0, r3
    ldr  r2, =FrameCounter
    ldr  r2, [r2]
    str  r2, [r0, SPDR_GATEFRM]
    mov  r0, r1
    b    @@ret
@@part:
    ldr  r5, =SPD_RAM
    lsl  r0, r6, 2
    add  r0, r0, r5
    ldr  r0, [r0, SPDR_GATEFRM]
    ldr  r1, =FrameCounter
    ldr  r1, [r1]
    sub  r1, r1, r0
    cmp  r1, 2
    bhi  @@absent
    ldrb r0, [r5, SPDR_GATEOK]
    add  r6, 1
    lsr  r0, r6                         ; bit i -> carry
    bcc  @@closed
    b    @@open
@@absent:
    ldrb r0, [r3, 1]
    lsr  r0, r0, 8                      ; bit 7 -> carry
    bcs  @@open
@@closed:
    mov  r0, 0
    b    @@ret
@@open:
    mov  r0, 1
@@ret:
    pop  {r5, r6}
    pop  {r1}
    bx   r1
    .pool

; ------------------------------------------------------------------ option block (defaults: module off)
.align 4
spd_config:
    .byte 0                             ; SPC_ENABLED
    .byte 1                             ; SPC_FLAGS: spread by slot
    .byte 12                            ; SPC_BUDGET
    .byte 0, 0, 0, 0, 0                 ; NCOMP, NGATE, NROOM, NEXCL, pad
    ; SPC_PATTERN: k-of-8 masks, spread evenly over the 8 frame phases
    .byte 0x00, 0x01, 0x11, 0x25, 0x55, 0x5B, 0x77, 0x7F, 0xFF, 0, 0, 0, 0, 0, 0, 0
    .fill SPD_ENEMY_COUNT, 0            ; SPC_CLASS
    .fill SPC_COMP - (SPC_CLASS + SPD_ENEMY_COUNT), 0
    .fill SPC_SIZE - SPC_COMP, 0
spd_config_end:
.if spd_config_end - spd_config != SPC_SIZE
    .error "spd_config size"
.endif
