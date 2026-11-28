; room_modifiers_testrom.asm - builds a TEST ROM with the boss-room modifiers switched on for every boss.
; PROTOTYPE for human play-testing (docs/re/diamond/room-modifiers.md, "Testing"). Not the engine integration.
;
; Input: any AoS (USA) ROM that the pipeline produced (Fuse output, Fuse+QoL output, or the clean ROM). The input
; file is only read; the patched copy goes to RM_OUT (keep it outside the repository).
;
;   armips room_modifiers_testrom.asm -strequ RM_IN <in.gba> -strequ RM_OUT <out.gba>
;          -equ DS_ROM_BASE 0x087B0000 -equ DS_RAM_BASE 0x0203F000
;          -equ RM_TEST_MODE 1 -equ RM_TEST_CHAOS 0 -equ RM_LOCK_HOOK 1
;
;   RM_TEST_MODE   1 windy, 2 bouncy, 3 both, 0x83 one of the two picked on every room entry
;   RM_TEST_CHAOS  mode for Chaos (0 = off; Chaos never sets the boss-fight bit, see the doc)
;   RM_LOCK_HOOK   1 = also patch SetInputOverride (0x080009A0) so cutscene / door walk-in frames are skipped
;
; Free space: DS_ROM_BASE..+0x1000 must be unused in the input (0x087AE000-0x087FFFFF is untouched by every Fuse
; and QoL option, docs/re/fuse-rom-usage.json and qol-writes.json). Hook sites written: 0x08043104 (4 bytes) and,
; with RM_LOCK_HOOK, 0x080009A0 (8 bytes); neither is written by Fuse or the QoL (docs/re/diamond/taken-hooks.json).
; Not compatible with Xanthus's XanHook patches (they own 0x08043104 too).

.gba
.thumb
.relativeinclude on
.erroronwarning on
.include "../asm/ds_vanilla.inc"

RM_RAM              equ (DS_RAM_BASE + 0x100)
RM_CFG_ENABLED      equ 1
RM_CFG_MODE_DEFAULT equ RM_TEST_MODE
RM_CFG_MODE_CHAOS   equ RM_TEST_CHAOS
.if RM_LOCK_HOOK
RM_CFG_FLAGS        equ 0x1D        ; particles | hold-jump | lock stamp | double-jump cancel
.else
RM_CFG_FLAGS        equ 0x15        ; particles | hold-jump | double-jump cancel
.endif

.open RM_IN, RM_OUT, 0x08000000

; ---------------------------------------------------------------- per-frame hook: HP-display entity update pointer
.org ADDR_HPDISPLAY_UPDATE_PTR
    .word rm_test_dispatch | 1

; ---------------------------------------------------------------- optional: SetInputOverride entry stub
.if RM_LOCK_HOOK
.org 0x080009A0
    .halfword 0x4B00                ; ldr r3, [pc, #0]   (word at 0x080009A4)
    .halfword 0x4718                ; bx  r3
    .word rm_input_override_hook | 1
.endif

; ---------------------------------------------------------------- free space
.org DS_ROM_BASE
.area 0x1000, 0x00

    .ascii "DSOUL-RM-TEST"          ; marker for a test ROM
    .byte 0, 0, 1

.align 4
; Minimal stand-in for the shared DiamondSoul dispatcher (tools/re/diamond/asm/hello_hook.asm pattern):
; vanilla HPDisplayUpdate first, then the room-modifier hook.
rm_test_dispatch:
    push {r4-r7, lr}
    mov  r7, r0
    ldr  r1, =HPDisplayUpdate
    bl   rm_test_call_r1
    mov  r0, r7
    bl   rm_frame
    pop  {r4-r7}
    pop  {r0}
    bx   r0
rm_test_call_r1:
    bx   r1
    .pool

.include "room_modifiers.asm"

.endarea
.close
