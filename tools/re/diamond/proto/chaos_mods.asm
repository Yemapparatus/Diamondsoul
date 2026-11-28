; chaos_mods.asm - DiamondSoul Chaos mods "Desperation Snake" and "DVD core" (PROTOTYPE, armips v0.11.0, Thumb).
;
; Module only: .include it inside an output block of a build file that has already included ../asm/ds_vanilla.inc
; (see chaos_mods_testrom.asm). Design, evidence and test plan: docs/re/diamond/chaos.md.
;
; Status: assembles (asm-build.mjs self-check); NOT YET RUN in an emulator.
;
; Credits. "Desperation snake" is fusecv's idea (Discord #iron-soul 2026-02-11, desparation_snake20260211.tar). Their
; relink patch was never available to us; this is an independent implementation that only calls the game's own
; BoneDragonCreate. "Spiral DVD Chaos" is from the DiamondSoul list; the core movement here is our own code.
; Function names in comments are Xanthus's Ghidra labels / DSVEdit names (research notes, not code).
;
; Interface
;   ch_frame     DiamondSoul frame hook (one entry in the shared dispatcher on 0x08043104). r0 = HP-display entity,
;                ignored. Preserves r4-r7, clobbers r0-r3/r12.
;   ch_config    0x20-byte option block in ROM (the engine rewrites it per seed / options; CHC_* offsets).
;                ch_frame copies it to RAM once (CH_LIVE) and reads only the copy, so a debug layer can retune it.
; Required equs from the includer
;   CH_RAM       base of 0x40 bytes of otherwise unused EWRAM (DiamondSoul RAM block)
;   CH_CFG_*     defaults written into ch_config (see below)

; ------------------------------------------------------------------ vanilla addresses (VERIFIED, docs/re/diamond/chaos.md)
.definelabel CH_BoneDragonCreate,     0x080A57BD  ; r0 parent core, r1 dx (16.16), r2 dy (16.16), r3 unused
.definelabel CH_CoreUpdate,           0x080A6ED5  ; entity+0 of the phase-2 core ("ChaosUpdate2?" / EnemyChaos2Update)
.definelabel CH_HeadUpdate,           0x080A5A7D  ; entity+0 of a bone-snake head (BoneDragonUpdate)
.definelabel CH_RoomEntityAltFlag,    0x0200008E  ; u8, & 0x40 -> GetRoomEntitySlot uses slots 0xD0..0xDF
.definelabel CH_WorkHeap,             0x020143F4  ; 512-word work heap of FUN_0806C2CC / FUN_0806C250
.definelabel CH_AffineStart,          0x03001A06  ; u16 first matrix of the entity range (0x030019D8+0x2E, = 8)
.definelabel CH_AffineMask,           0x03001A0C  ; u32 allocated-matrix bits (0x030019D8+0x34)
.definelabel CH_AltSlot0,             0x02007024  ; entity slot 0xD0
CH_CHAOS_ID     equ 0x70
CH_SLOT_SIZE    equ 0x84
CH_ROOM_SLOTS   equ 46        ; 0x1B..0x48
CH_ALT_SLOTS    equ 16        ; 0xD0..0xDF
CH_PART_SLOTS   equ 135       ; 0x49..0xCF
CH_HEAD_DYING   equ 10        ; head state 10 = dying (BoneDragonUpdate 0x080A6110 / 0x080A61F2)
CH_SNAKE_WORDS  equ 180       ; BoneDragonCreate: FUN_0806C2CC(180) at 0x080A57F4
CH_HEAP_LAST    equ 0x1FE     ; FUN_0806C2CC walks block indexes 0..0x1FE
CH_SIGNATURE    equ 0x53444843  ; "CHDS"

; ------------------------------------------------------------------ option flags (CHC_FLAGS)
CHF_DESPERATION   equ 0x01    ; spawn extra bone snakes once core HP < CHC_THRESH
CHF_DVD           equ 0x02    ; core drifts and bounces off the screen edges (DVD screensaver)
CHF_DVD_SPIKES    equ 0x04    ; DVD: move only during the spike attack (core state 1, substates 1-2)
CHF_DVD_FLASH     equ 0x08    ; DVD: white flash (+0x2D = 8) when the core bounces
CHF_DVD_MIRROR    equ 0x10    ; DVD with Double Chaos: the second core starts with mirrored X velocity

; ------------------------------------------------------------------ config block layout (ch_config / CH_LIVE)
CHC_FLAGS   equ 0x00    ; u8  CHF_*
CHC_SNAKES  equ 0x01    ; u8  heads wanted per core once HP < threshold (2 = the vanilla snake + 1)
CHC_THRESH  equ 0x02    ; u16 core HP threshold (fusecv: 500; the core always starts at 3000)
CHC_SOUND   equ 0x04    ; u16 PlaySound id played when a desperation snake spawns (0 = none)
CHC_DX      equ 0x06    ; s16 spawn offset of the new head from the core, pixels
CHC_DY      equ 0x08    ; s16
CHC_LEFT    equ 0x0A    ; u16 DVD bounds for the core centre, screen pixels
CHC_TOP     equ 0x0C    ; u16
CHC_RIGHT   equ 0x0E    ; u16
CHC_BOTTOM  equ 0x10    ; u16
CHC_VX      equ 0x14    ; s32 DVD start velocity, 16.16 pixels per frame
CHC_VY      equ 0x18    ; s32
CHC_ROOM    equ 0x1C    ; u32 room header the hook runs in (0x08522BDC = Chaotic Realm 11:22; 0 = every room)

; ------------------------------------------------------------------ RAM layout (CH_RAM, 0x40 bytes)
CHR_SIG     equ 0x00    ; u32 CH_SIGNATURE when initialised
CHR_ENTRY0  equ 0x04    ; DVD state per core: u32 core, s32 vx, s32 vy
CHR_ENTRY1  equ 0x10
CHR_DEBUG   equ 0x1C    ; 4 bytes for a debug layer (hold counter ...)
CHR_LIVE    equ 0x20    ; 0x20-byte live copy of ch_config
CH_LIVE     equ (CH_RAM + CHR_LIVE)

.align 4
ch_config:
    .byte CH_CFG_FLAGS
    .byte CH_CFG_SNAKES
    .halfword CH_CFG_THRESH
    .halfword CH_CFG_SOUND
    .halfword CH_CFG_DX
    .halfword CH_CFG_DY
    .halfword CH_CFG_LEFT
    .halfword CH_CFG_TOP
    .halfword CH_CFG_RIGHT
    .halfword CH_CFG_BOTTOM
    .halfword 0
    .word CH_CFG_VX
    .word CH_CFG_VY
    .word CH_CFG_ROOM

; ================================================================== frame hook
ch_frame:
    push {r4-r7, lr}
    bl   ch_ram_check
    ldr  r0, =CH_LIVE
    ldrb r1, [r0, #CHC_FLAGS]
    cmp  r1, #0
    beq  @@out
    ldr  r2, [r0, #CHC_ROOM]            ; room gate: cheap early out everywhere but the core room
    cmp  r2, #0
    beq  @@scan
    ldr  r3, =CurrentRoomPtr
    ldr  r3, [r3]
    cmp  r3, r2
    bne  @@out
@@scan:
    ldr  r4, =RoomEntitySlot0           ; the core is a room entity (Load_Entity -> GetEntitySlot(0x1B,0x48))
    mov  r5, #CH_ROOM_SLOTS
    bl   ch_scan_cores
    ldr  r4, =CH_AltSlot0               ; alternative room range 0xD0..0xDF
    mov  r5, #CH_ALT_SLOTS
    bl   ch_scan_cores
@@out:
    pop  {r4-r7}
    pop  {r0}
    bx   r0

; r4 = first slot, r5 = slot count. Calls ch_core for every phase-2 Chaos core. Clobbers r0-r6.
ch_scan_cores:
    push {lr}
    ldr  r6, =CH_CoreUpdate
@@loop:
    ldr  r0, [r4]
    cmp  r0, r6
    bne  @@next
    mov  r0, r4
    add  r0, #ENT_ENEMYID
    ldrb r0, [r0]
    cmp  r0, #CH_CHAOS_ID
    bne  @@next
    mov  r0, r4
    bl   ch_core
@@next:
    add  r4, #CH_SLOT_SIZE
    sub  r5, #1
    bne  @@loop
    pop  {r0}
    bx   r0

; r0 = core. State 0 = intro (phase0, 0x080A4728), 1 = fight (0x080A4508), 3 = dying (0x080A49E0).
ch_core:
    push {r4-r7, lr}
    mov  r7, r0
    ldrb r0, [r7, #ENT_STATE]
    cmp  r0, #0
    bne  @@fight
    mov  r0, r7                         ; a (re)started fight: forget this core's DVD state
    bl   ch_dvd_forget
    b    @@ret
@@fight:
    cmp  r0, #1
    bne  @@ret
    ldr  r4, =CH_LIVE
    ldrb r5, [r4, #CHC_FLAGS]
    mov  r0, #CHF_DESPERATION
    tst  r5, r0
    beq  @@nodesp
    mov  r0, r7
    bl   ch_desperation
@@nodesp:
    mov  r0, #CHF_DVD
    tst  r5, r0
    beq  @@ret
    mov  r0, r7
    bl   ch_dvd
@@ret:
    pop  {r4-r7}
    pop  {r0}
    bx   r0

; ================================================================== desperation snake
; r0 = core in state 1. Stateless: "already spawned" = the number of live heads attached to this core.
ch_desperation:
    push {r4-r7, lr}
    mov  r7, r0
    ldr  r4, =CH_LIVE
    mov  r0, #ENT_HP
    ldrsh r0, [r7, r0]                  ; s16 HP (the damage callback 0x080A4C0C subtracts here)
    cmp  r0, #0
    ble  @@ret                          ; dead or dying: never spawn
    ldrh r1, [r4, #CHC_THRESH]
    cmp  r0, r1
    bge  @@ret
    mov  r0, r7
    bl   ch_count_heads
    ldrb r1, [r4, #CHC_SNAKES]
    cmp  r0, r1
    bge  @@ret
    bl   ch_resources_ok                ; all-or-nothing: BoneDragonCreate must not fail half way
    cmp  r0, #0
    beq  @@ret                          ; try again next frame
    ldrh r0, [r4, #CHC_SOUND]
    cmp  r0, #0
    beq  @@spawn
    ldr  r1, =PlaySound
    mov  r12, r1
    bl   ch_call_ip
@@spawn:
    mov  r0, #CHC_DX
    ldrsh r1, [r4, r0]
    lsl  r1, r1, #16
    mov  r0, #CHC_DY
    ldrsh r2, [r4, r0]
    lsl  r2, r2, #16
    mov  r0, r7
    mov  r3, #0
    ldr  r5, =CH_BoneDragonCreate
    mov  r12, r5
    bl   ch_call_ip
@@ret:
    pop  {r4-r7}
    pop  {r0}
    bx   r0

; r0 = core -> r0 = live heads (BoneDragonUpdate, parent +0x10 == core, state != dying) in particle slots 0x49..0xCF
ch_count_heads:
    push {r4-r6, lr}
    mov  r6, r0
    ldr  r4, =ParticleSlot0
    mov  r5, #CH_PART_SLOTS
    mov  r0, #0
    ldr  r3, =CH_HeadUpdate
@@loop:
    ldr  r1, [r4]
    cmp  r1, r3
    bne  @@next
    ldr  r1, [r4, #0x10]
    cmp  r1, r6
    bne  @@next
    ldrb r1, [r4, #ENT_STATE]
    cmp  r1, #CH_HEAD_DYING
    beq  @@next
    add  r0, #1
@@next:
    add  r4, #CH_SLOT_SIZE
    sub  r5, #1
    bne  @@loop
    pop  {r4-r6}
    pop  {r1}
    bx   r1

; -> r0 = 1 when one BoneDragonCreate call cannot fail: 1 particle slot (head), 8 room slots (segments),
;    a heap block for 180 words, 2 OAM affine matrices (head + tail). Otherwise 0.
ch_resources_ok:
    push {r4-r6, lr}
    ldr  r4, =ParticleSlot0
    mov  r5, #CH_PART_SLOTS
    bl   ch_count_free
    cmp  r0, #1
    blt  @@no
    ldr  r0, =CH_RoomEntityAltFlag       ; same range choice as GetRoomEntitySlot 0x0806DFF8
    ldrb r0, [r0]
    mov  r1, #0x40
    tst  r0, r1
    bne  @@alt
    ldr  r4, =RoomEntitySlot0
    mov  r5, #CH_ROOM_SLOTS
    b    @@count
@@alt:
    ldr  r4, =CH_AltSlot0
    mov  r5, #CH_ALT_SLOTS
@@count:
    bl   ch_count_free
    cmp  r0, #8
    blt  @@no
    ldr  r4, =CH_WorkHeap               ; first-fit rule of FUN_0806C2CC: free block with size >= n + 2
    mov  r5, #0
    ldr  r6, =CH_HEAP_LAST
@@heap:
    ldrh r0, [r4]                       ; u16 "used" marker
    ldrh r1, [r4, #2]                   ; u16 size in words
    cmp  r0, #0
    bne  @@hnext
    cmp  r1, #(CH_SNAKE_WORDS + 2)
    bge  @@heapok
@@hnext:
    add  r1, #1
    add  r5, r5, r1
    lsl  r1, r1, #2
    add  r4, r4, r1
    cmp  r5, r6
    ble  @@heap
    b    @@no
@@heapok:
    ldr  r0, =CH_AffineStart            ; FUN_0803E654(1) searches [start, start + count)
    ldrh r4, [r0]
    ldrh r5, [r0, #2]
    add  r5, r4, r5
    ldr  r0, =CH_AffineMask
    ldr  r6, [r0]
    mov  r0, #0
@@aff:
    cmp  r4, r5
    bge  @@affdone
    cmp  r4, #32
    bge  @@affdone
    mov  r1, r6
    lsr  r1, r4
    mov  r2, #1
    tst  r1, r2
    bne  @@affnext
    add  r0, #1
@@affnext:
    add  r4, #1
    b    @@aff
@@affdone:
    cmp  r0, #2
    blt  @@no
    mov  r0, #1
    b    @@ret
@@no:
    mov  r0, #0
@@ret:
    pop  {r4-r6}
    pop  {r1}
    bx   r1

; r4 = first slot, r5 = count -> r0 = free slots (+0 == 0). Clobbers r1, r4, r5.
ch_count_free:
    mov  r0, #0
@@loop:
    ldr  r1, [r4]
    cmp  r1, #0
    bne  @@next
    add  r0, #1
@@next:
    add  r4, #CH_SLOT_SIZE
    sub  r5, #1
    bne  @@loop
    bx   lr

ch_call_ip:
    bx   r12

    .pool

; ================================================================== DVD core
; r0 = core in state 1. Moves the core's screen position (+0x40/+0x44, 16.16) by its own velocity kept in
; CH_RAM (the core's +0x48/+0x50 are the spike angle and angle step, 0x080A4616-0x080A465A, so they are not free).
ch_dvd:
    push {r4-r7, lr}
    mov  r7, r0
    ldr  r4, =CH_LIVE
    ldrb r0, [r4, #CHC_FLAGS]
    mov  r1, #CHF_DVD_SPIKES
    tst  r0, r1
    beq  @@move
    ldrb r0, [r7, #ENT_SUBSTATE]        ; 1 = spike wind-up, 2 = spikes (FUN_080a4508 jump table 0x080A452C)
    cmp  r0, #1
    beq  @@move
    cmp  r0, #2
    bne  @@ret
@@move:
    mov  r0, r7
    bl   ch_dvd_entry
    cmp  r0, #0
    beq  @@ret
    mov  r6, r0
    mov  r5, #0                         ; r5 = bounced this frame
    ; ---- X
    ldr  r0, [r7, #ENT_X]
    ldr  r1, [r6, #4]
    add  r0, r0, r1
    ldrh r2, [r4, #CHC_LEFT]
    lsl  r2, r2, #16
    cmp  r0, r2
    bge  @@xright
    mov  r0, r2
    cmp  r1, #0
    bge  @@xstore
    neg  r1, r1
    b    @@xbounce
@@xright:
    ldrh r2, [r4, #CHC_RIGHT]
    lsl  r2, r2, #16
    cmp  r0, r2
    ble  @@xstore
    mov  r0, r2
    cmp  r1, #0
    ble  @@xstore
    neg  r1, r1
@@xbounce:
    mov  r5, #1
@@xstore:
    str  r0, [r7, #ENT_X]
    str  r1, [r6, #4]
    ; ---- Y
    ldr  r0, [r7, #ENT_Y]
    ldr  r1, [r6, #8]
    add  r0, r0, r1
    ldrh r2, [r4, #CHC_TOP]
    lsl  r2, r2, #16
    cmp  r0, r2
    bge  @@ybottom
    mov  r0, r2
    cmp  r1, #0
    bge  @@ystore
    neg  r1, r1
    b    @@ybounce
@@ybottom:
    ldrh r2, [r4, #CHC_BOTTOM]
    lsl  r2, r2, #16
    cmp  r0, r2
    ble  @@ystore
    mov  r0, r2
    cmp  r1, #0
    ble  @@ystore
    neg  r1, r1
@@ybounce:
    mov  r5, #1
@@ystore:
    str  r0, [r7, #ENT_Y]
    str  r1, [r6, #8]
    ; ---- optional flash on bounce (the core update ticks +0x2D down via EntityUpdateDamageFlashing 0x0806AE54)
    cmp  r5, #0
    beq  @@ret
    ldrb r0, [r4, #CHC_FLAGS]
    mov  r1, #CHF_DVD_FLASH
    tst  r0, r1
    beq  @@ret
    mov  r0, r7
    add  r0, #0x2D
    mov  r1, #8
    strb r1, [r0]
@@ret:
    pop  {r4-r7}
    pop  {r0}
    bx   r0

; r0 = core -> r0 = its DVD entry (created with the start velocity on first use), 0 when both entries are busy
ch_dvd_entry:
    push {r4-r6, lr}
    mov  r6, r0
    ldr  r4, =(CH_RAM + CHR_ENTRY0)
    ldr  r1, [r4]
    cmp  r1, r6
    beq  @@have
    ldr  r1, [r4, #12]
    cmp  r1, r6
    beq  @@have1
    mov  r0, r4
    bl   ch_entry_free
    cmp  r0, #0
    bne  @@new0
    mov  r0, r4
    add  r0, #12
    bl   ch_entry_free
    cmp  r0, #0
    beq  @@none
    add  r4, #12
    mov  r5, #1
    b    @@init
@@new0:
    mov  r5, #0
@@init:
    str  r6, [r4]
    ldr  r0, =CH_LIVE
    ldr  r1, [r0, #CHC_VX]
    ldr  r2, [r0, #CHC_VY]
    cmp  r5, #0
    beq  @@store
    ldrb r3, [r0, #CHC_FLAGS]
    mov  r5, #CHF_DVD_MIRROR
    tst  r3, r5
    beq  @@store
    neg  r1, r1
@@store:
    str  r1, [r4, #4]
    str  r2, [r4, #8]
    b    @@have
@@have1:
    add  r4, #12
@@have:
    mov  r0, r4
    b    @@ret
@@none:
    mov  r0, #0
@@ret:
    pop  {r4-r6}
    pop  {r1}
    bx   r1

; r0 = entry -> r0 = 1 when the entry is unused or its core is gone (slot no longer holds a phase-2 core)
ch_entry_free:
    ldr  r1, [r0]
    cmp  r1, #0
    beq  @@yes
    ldr  r1, [r1]
    ldr  r2, =CH_CoreUpdate
    cmp  r1, r2
    bne  @@yes
    mov  r0, #0
    bx   lr
@@yes:
    mov  r0, #1
    bx   lr

; r0 = core: drop its DVD entry (called while the core is in its intro, state 0)
ch_dvd_forget:
    ldr  r1, =(CH_RAM + CHR_ENTRY0)
    mov  r3, #0
    ldr  r2, [r1]
    cmp  r2, r0
    bne  @@e1
    str  r3, [r1]
@@e1:
    ldr  r2, [r1, #12]
    cmp  r2, r0
    bne  @@done
    str  r3, [r1, #12]
@@done:
    bx   lr

; RAM is undefined after power-on: (re)initialise when the signature does not match. Clobbers r0-r3.
ch_ram_check:
    ldr  r0, =CH_RAM
    ldr  r1, [r0, #CHR_SIG]
    ldr  r2, =CH_SIGNATURE
    cmp  r1, r2
    beq  @@ok
    str  r2, [r0, #CHR_SIG]
    mov  r1, #0
    str  r1, [r0, #CHR_ENTRY0]
    str  r1, [r0, #(CHR_ENTRY0 + 4)]
    str  r1, [r0, #(CHR_ENTRY0 + 8)]
    str  r1, [r0, #CHR_ENTRY1]
    str  r1, [r0, #(CHR_ENTRY1 + 4)]
    str  r1, [r0, #(CHR_ENTRY1 + 8)]
    str  r1, [r0, #CHR_DEBUG]
    ldr  r1, =ch_config                  ; live copy of the option block (8 words)
    add  r0, #CHR_LIVE
    mov  r3, #8
@@copy:
    ldr  r2, [r1]
    str  r2, [r0]
    add  r1, #4
    add  r0, #4
    sub  r3, #1
    bne  @@copy
@@ok:
    bx   lr

    .pool
