; chaos_debug.asm - DEBUG-only helpers for testing the Chaos mods (PROTOTYPE, armips v0.11.0, Thumb).
; Never part of a race ROM. Module only: include after chaos_mods.asm (uses its labels, equs and CH_RAM layout).
; Status: assembles; NOT YET RUN in an emulator. Test plan: docs/re/diamond/chaos.md section 7.
;
; Hotkeys (L+R held; in game, not paused):
;   L+R+Down held 60 frames  teleport into the Chaos core room 11:22 (phase 2) and refill HP/MP. Same call as the
;                            vanilla phase-1 hand-over at 0x080A23FA: TeleportPlayer(0x08522BDC, 0, 0, 80, 160) and
;                            FUN_08011AD0(0x02000060). Refused during a boss fight (0x0200042C & 2) or input lock.
;   L+R+Up      (press)      every fighting core with HP > threshold + 50 drops to threshold + 50 (desperation test)
;   L+R+Right   (press)      DVD speed +0x2000 (1/8 px per frame per axis), max 0x30000
;   L+R+Left    (press)      DVD speed -0x2000, min 0x2000
;   L+R+A       (press)      toggle DVD core
;   L+R+B       (press)      toggle desperation snake

.definelabel CH_SetTeleportState, 0x08011AD1      ; FUN_08011ad0, called with r0 = 0x02000060 after TeleportPlayer
.definelabel CH_CoreRoom,         0x08522BDC      ; room 11:22 header
CH_DBG_HOLD   equ (CH_RAM + CHR_DEBUG)            ; u8 frames L+R+Down held
CH_SPEED_MIN  equ 0x2000
CH_SPEED_MAX  equ 0x30000

; r0 = HP-display entity (ignored). Run after ch_frame (which initialises CH_RAM).
ch_debug:
    push {r4-r7, lr}
    ldr  r0, =GameState
    ldrb r0, [r0]
    cmp  r0, #4
    bne  @@out
    ldr  r0, =MenuState
    ldrb r0, [r0]
    cmp  r0, #1
    bne  @@out
    ldr  r4, =KeysHeld
    ldrh r5, [r4]                       ; held
    ldrh r6, [r4, #2]                   ; pressed this frame (0x02000016)
    ldr  r7, =CH_DBG_HOLD
    mov  r1, r5
    ldr  r2, =0x0300                    ; L | R
    and  r1, r2
    cmp  r1, r2
    beq  @@lr
    mov  r0, #0
    strb r0, [r7]
    b    @@out
@@lr:
    mov  r1, #0x80                      ; Down held
    tst  r5, r1
    beq  @@nodown
    ldrb r0, [r7]
    cmp  r0, #60
    beq  @@keys                         ; already fired for this hold
    add  r0, #1
    strb r0, [r7]
    cmp  r0, #60
    bne  @@keys
    bl   ch_debug_teleport
    b    @@keys
@@nodown:
    mov  r0, #0
    strb r0, [r7]
@@keys:
    mov  r1, #0x40                      ; Up pressed
    tst  r6, r1
    beq  @@noup
    bl   ch_debug_hp
@@noup:
    mov  r1, #0x10                      ; Right pressed
    tst  r6, r1
    beq  @@noright
    ldr  r0, =CH_SPEED_MIN
    bl   ch_debug_speed
@@noright:
    mov  r1, #0x20                      ; Left pressed
    tst  r6, r1
    beq  @@noleft
    ldr  r0, =CH_SPEED_MIN
    neg  r0, r0
    bl   ch_debug_speed
@@noleft:
    ldr  r4, =CH_LIVE
    mov  r1, #1                         ; A pressed
    tst  r6, r1
    beq  @@noa
    ldrb r0, [r4, #CHC_FLAGS]
    mov  r1, #CHF_DVD
    eor  r0, r1
    strb r0, [r4, #CHC_FLAGS]
@@noa:
    mov  r1, #2                         ; B pressed
    tst  r6, r1
    beq  @@out
    ldrb r0, [r4, #CHC_FLAGS]
    mov  r1, #CHF_DESPERATION
    eor  r0, r1
    strb r0, [r4, #CHC_FLAGS]
@@out:
    pop  {r4-r7}
    pop  {r0}
    bx   r0

ch_debug_teleport:
    push {r4, lr}
    ldr  r0, =GlobalFlags
    ldr  r0, [r0]
    mov  r1, #2                         ; boss fight running
    tst  r0, r1
    bne  @@ret
    ldr  r0, =PlayerInputLocked
    ldrb r0, [r0]
    cmp  r0, #0
    bne  @@ret
    ldr  r0, =PlayerMaxHP
    ldrh r1, [r0]
    ldr  r0, =PlayerHP
    strh r1, [r0]
    ldr  r0, =PlayerMaxMP
    ldrh r1, [r0]
    ldr  r0, =PlayerMP
    strh r1, [r0]
    sub  sp, #4
    mov  r0, #160                       ; 5th argument: y offset
    str  r0, [sp]
    ldr  r0, =CH_CoreRoom
    mov  r1, #0
    mov  r2, #0
    mov  r3, #80                        ; x offset
    ldr  r4, =TeleportPlayer
    mov  r12, r4
    bl   ch_call_ip
    add  sp, #4
    ldr  r0, =0x02000060
    ldr  r4, =CH_SetTeleportState
    mov  r12, r4
    bl   ch_call_ip
@@ret:
    pop  {r4}
    pop  {r0}
    bx   r0

; every phase-2 core in state 1: HP = min(HP, threshold + 50)
ch_debug_hp:
    push {r4-r7, lr}
    ldr  r0, =CH_LIVE
    ldrh r7, [r0, #CHC_THRESH]
    add  r7, #50
    ldr  r4, =RoomEntitySlot0
    mov  r5, #(CH_ROOM_SLOTS + 1)       ; walk 0x1B..0x48, then the alt range 0xD0..0xDF
    ldr  r6, =CH_CoreUpdate
@@loop:
    sub  r5, #1
    bne  @@check
    ldr  r0, =CH_AltSlot0
    cmp  r4, r0
    bhs  @@ret                          ; alt range done
    mov  r4, r0
    mov  r5, #CH_ALT_SLOTS
@@check:
    ldr  r0, [r4]
    cmp  r0, r6
    bne  @@next
    ldrb r0, [r4, #ENT_STATE]
    cmp  r0, #1
    bne  @@next
    mov  r0, #ENT_HP
    ldrsh r1, [r4, r0]
    cmp  r1, r7
    ble  @@next
    strh r7, [r4, r0]
@@next:
    add  r4, #CH_SLOT_SIZE
    b    @@loop
@@ret:
    pop  {r4-r7}
    pop  {r0}
    bx   r0

; r0 = delta added to |v| of the live start velocity and of both DVD entries (sign kept, clamped)
ch_debug_speed:
    push {r4-r6, lr}
    mov  r6, r0
    ldr  r4, =CH_LIVE
    add  r4, #CHC_VX
    bl   @@adj
    add  r4, #4                         ; CHC_VY
    bl   @@adj
    ldr  r4, =(CH_RAM + CHR_ENTRY0 + 4)
    bl   @@adj
    add  r4, #4
    bl   @@adj
    ldr  r4, =(CH_RAM + CHR_ENTRY1 + 4)
    bl   @@adj
    add  r4, #4
    bl   @@adj
    pop  {r4-r6}
    pop  {r0}
    bx   r0
@@adj:                                  ; [r4] = sign([r4]) * clamp(|[r4]| + r6)
    ldr  r0, [r4]
    mov  r5, #0
    cmp  r0, #0
    bge  @@pos
    neg  r0, r0
    mov  r5, #1
@@pos:
    add  r0, r0, r6
    ldr  r1, =CH_SPEED_MIN
    cmp  r0, r1
    bge  @@notlow
    mov  r0, r1
@@notlow:
    ldr  r1, =CH_SPEED_MAX
    cmp  r0, r1
    ble  @@nothigh
    mov  r0, r1
@@nothigh:
    cmp  r5, #0
    beq  @@st
    neg  r0, r0
@@st:
    str  r0, [r4]
    bx   lr

    .pool
