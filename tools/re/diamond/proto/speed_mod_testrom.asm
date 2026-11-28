; speed_mod_testrom.asm - builds a TEST ROM with the DiamondSoul enemy-speed module (speed_mod.asm) installed but
; switched OFF. PROTOTYPE for human play-testing (docs/re/diamond/stats-and-weapons.md, A.9). Not the engine.
;
;   armips speed_mod_testrom.asm -strequ SW_IN <in.gba> -strequ SW_OUT <out.gba>
;          -equ DS_ROM_BASE 0x087B0000 -equ DS_RAM_BASE 0x0203F000 [-sym2 <out.sym2>]
;
; Then fill the option block with a profile (enemy classes, Graham companions, name tags):
;   node tools/re/diamond/proto/sw-roll.mjs speed --rom <out.gba> --sym <out.sym2> --seed <n> --profile <p> --write
;
; Input: the clean ROM or any pipeline output (Fuse, Fuse+QoL). Writes
;   0x08000B96   4 bytes  BL (was `bl CallFuncInR1` inside UpdateEntities) -> trampoline
;   0x081075B8   8 bytes  trampoline `ldr r2,[pc]; bx r2; .word spd_entity_call|1` at the end of the French string
;                         block (BL-reachable; free-space.json blTrampolines). The engine's allocator owns this slot.
;   DS_ROM_BASE+0x4000   module + option block (must be zero in the input)
; It does NOT write 0x08043104, so it can be stacked on a room-modifier / Chaos / weapon test ROM.

.gba
.thumb
.relativeinclude on
.erroronwarning on
.include "../asm/ds_vanilla.inc"

SPD_RAM          equ (DS_RAM_BASE + 0x300)
SPD_DEBUG_KEYS   equ 1
SPD_BLOCK_OFF    equ 0x4000
SPD_TRAMP_ADDR   equ 0x081075B8
SPD_HOOK_SITE    equ 0x08000B96          ; UpdateEntities: bl CallFuncInR1 (r0 = entity, r1 = update)
SPD_HOOK_VANILLA equ 0xFE05F0D9          ; the vanilla BL pair d9f0 05fe as a little-endian word

.open SW_IN, SW_OUT, 0x08000000

.if readu32(SW_IN, SPD_HOOK_SITE - 0x08000000) != SPD_HOOK_VANILLA
    .error "0x08000B96 is not the vanilla bl CallFuncInR1 - input already patched?"
.endif
.if readu32(SW_IN, DS_ROM_BASE + SPD_BLOCK_OFF - 0x08000000) != 0
    .error "DiamondSoul speed block is not empty in the input"
.endif

.org SPD_HOOK_SITE
    bl   spd_tramp

.org SPD_TRAMP_ADDR
.area 8
spd_tramp:
    .halfword 0x4A00                    ; ldr r2, [pc, #0]   (word at SPD_TRAMP_ADDR + 4)
    .halfword 0x4710                    ; bx  r2             (r2/r3 are dead at the call site)
    .word spd_entity_call | 1
.endarea

.org DS_ROM_BASE + SPD_BLOCK_OFF
.area 0x800, 0x00
    .ascii "DSOUL-SPEED-TEST"
    .byte 0, 0, 0, 1
    .word spd_config                    ; +0x14: for tools/re/diamond/emu/ds-sw-monitor.lua
    .word SPD_RAM                       ; +0x18
.include "speed_mod.asm"
.endarea

.close
