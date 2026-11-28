; chaos_testrom_body.asm - shared part of the Chaos-mod TEST ROM builds (chaos_mods_testrom*.asm). PROTOTYPE.
; A minimal stand-in for the shared DiamondSoul frame dispatcher (tools/re/diamond/asm/hello_hook.asm pattern):
; vanilla HPDisplayUpdate first, then the Chaos mods, then the DEBUG hotkeys.

    .ascii "DSOUL-CHAOS-TEST"               ; marker for a test ROM
    .byte 0, 0, 0, 1

.align 4
ch_test_dispatch:
    push {r4-r7, lr}
    mov  r7, r0
    ldr  r1, =HPDisplayUpdate
    bl   ch_test_call_r1
    mov  r0, r7
    bl   ch_frame
    mov  r0, r7
    bl   ch_debug
    pop  {r4-r7}
    pop  {r0}
    bx   r0
ch_test_call_r1:
    bx   r1
    .pool

.include "chaos_mods.asm"
.include "chaos_debug.asm"
