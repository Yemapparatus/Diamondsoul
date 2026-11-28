; chaos_mods_testrom_spiral.asm - TEST ROM build of the Chaos mods with the Spiral Chaos spike pattern (Fuse SpiralChaos values: 177 spikes, 15 degree steps).
; PROTOTYPE for human play-testing (docs/re/diamond/chaos.md section 7). Not the engine integration.
;
;   node tools/re/diamond/asm-build.mjs tools/re/diamond/proto/chaos_mods_testrom_spiral.asm --out <scratch dir> ;        --rom <input .gba> --patched <scratch dir>/<name>.gba
;
; Input: the clean ROM or any pipeline output (Fuse, Fuse+QoL). Writes 0x08043104 (frame hook), the four spike
; constants that Fuse's chaos=Spiral owns (0x080A45A4, 0x080A45B4, 0x080A460C, 0x080A4662; this TEST build always
; writes them, overriding the input's chaos setting) and the DiamondSoul block at DS_ROM_BASE (must be zero).
; Not compatible with Xanthus's XanHook patches (they own 0x08043104 too).

.gba
.thumb
.relativeinclude on
.erroronwarning on
.include "../asm/ds_vanilla.inc"

CH_TEST_SPIRAL  equ 1
CH_RAM          equ (DS_RAM_BASE + 0x200)

CH_CFG_FLAGS    equ 0x03            ; desperation snake + DVD core (toggle in game: L+R+B / L+R+A)
CH_CFG_SNAKES   equ 2
CH_CFG_THRESH   equ 500
CH_CFG_SOUND    equ 0
CH_CFG_DX       equ 0
CH_CFG_DY       equ 0
CH_CFG_LEFT     equ 48              ; DVD bounds (screen pixels, core centre): inside the four eyes at x 24/216,
CH_CFG_TOP      equ 40              ; y 40/120 (phase0 0x080A48D4-0x080A4910). Calibrate in the emulator.
CH_CFG_RIGHT    equ 192
CH_CFG_BOTTOM   equ 120
CH_CFG_VX       equ 0x8000          ; 0.5 px per frame per axis (45 degrees, like the DVD logo)
CH_CFG_VY       equ 0x8000
CH_CFG_ROOM     equ 0x08522BDC      ; Chaotic Realm 11:22 (core room)

.if CH_TEST_SPIRAL
CH_SP_STEP_POS  equ 0x00000AAB      ; Fuse SpiralChaos values (docs/re/fuse-patches.md 4.2)
CH_SP_STEP_NEG  equ 0xFFFFF556
CH_SP_PERIOD    equ 0x08
CH_SP_COUNT     equ 0xB0
.else
CH_SP_STEP_POS  equ 0x00001556      ; vanilla (VERIFIED, FUN_080a4508)
CH_SP_STEP_NEG  equ 0xFFFFEAAB
CH_SP_PERIOD    equ 0x05
CH_SP_COUNT     equ 0x0B
.endif

; ---------------------------------------------------------------- per-frame hook: HP-display entity update pointer
.create OUT_HOOK, ADDR_HPDISPLAY_UPDATE_PTR
    .word ch_test_dispatch | 1
.close

; ---------------------------------------------------------------- spike pattern constants (FUN_080a4508)
.create OUT_SPA4, 0x080A45A4
    .word CH_SP_STEP_POS            ; angle step, clockwise
.close
.create OUT_SPB4, 0x080A45B4
    .word CH_SP_STEP_NEG            ; angle step, counter-clockwise
.close
.create OUT_SP0C, 0x080A460C
    .byte CH_SP_PERIOD              ; cmp r0,#imm: frames between spikes = imm + 2
.close
.create OUT_SP62, 0x080A4662
    .byte CH_SP_COUNT               ; cmp r0,#imm: spikes per attack = imm + 1
.close

; ---------------------------------------------------------------- free space
.create OUT_CODE, DS_ROM_BASE
.area 0x800
.include "chaos_testrom_body.asm"
.endarea
.close
