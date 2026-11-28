; weapon_kill_testrom.asm - builds a TEST ROM with the DiamondSoul "weapon at every boss kill" module installed but
; switched OFF. PROTOTYPE for human play-testing (docs/re/diamond/stats-and-weapons.md, B.9). Not the engine.
;
;   armips weapon_kill_testrom.asm -strequ SW_IN <in.gba> -strequ SW_OUT <out.gba>
;          -equ DS_ROM_BASE 0x087B0000 -equ DS_RAM_BASE 0x0203F000 [-sym2 <out.sym2>]
;
; Then fill the option block (weapon sequence from the seed, flags):
;   node tools/re/diamond/proto/sw-roll.mjs weapons --rom <out.gba> --sym <out.sym2> --seed <n> [...] --write
;
; Writes 0x08043104 (frame hook) and DS_ROM_BASE+0x5000 (must be zero in the input). The test dispatcher calls
; whatever the input had at 0x08043104 first (the vanilla HPDisplayUpdate, or another DiamondSoul test build's
; dispatcher), so this build can be stacked on a room-modifier or Chaos test ROM. Not compatible with Xanthus's
; XanHook patches (they own 0x08043104 too).

.gba
.thumb
.relativeinclude on
.erroronwarning on
.include "../asm/ds_vanilla.inc"

WK_RAM          equ (DS_RAM_BASE + 0x340)
WK_DEBUG_KEYS   equ 1
WK_BLOCK_OFF    equ 0x5000
WK_PREV_HOOK    equ readu32(SW_IN, ADDR_HPDISPLAY_UPDATE_PTR - 0x08000000)

.open SW_IN, SW_OUT, 0x08000000

.if readu32(SW_IN, DS_ROM_BASE + WK_BLOCK_OFF - 0x08000000) != 0
    .error "DiamondSoul weapon block is not empty in the input"
.endif
.if (WK_PREV_HOOK & 0xFF000001) != 0x08000001
    .error "0x08043104 does not hold a Thumb ROM pointer"
.endif

.org ADDR_HPDISPLAY_UPDATE_PTR
    .word wk_test_dispatch | 1

.org DS_ROM_BASE + WK_BLOCK_OFF
.area 0x800, 0x00
    .ascii "DSOUL-WEAPON-TEST"
    .byte 0, 0, 1
    .word wk_config                     ; +0x14: for tools/re/diamond/emu/ds-sw-monitor.lua
    .word WK_RAM                        ; +0x18

.align 4
wk_test_dispatch:                       ; previous HP-display hook first (vanilla or another DS dispatcher)
    push {r4-r7, lr}
    mov  r7, r0
    ldr  r1, =WK_PREV_HOOK
    bl   wk_test_call_r1
    mov  r0, r7
    bl   wk_frame
    pop  {r4-r7}
    pop  {r0}
    bx   r0
wk_test_call_r1:
    bx   r1
    .pool

.include "weapon_kill.asm"
.endarea

.close
