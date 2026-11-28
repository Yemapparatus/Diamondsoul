; sw_template.asm - engine-side build of the speed module and the weapon-per-kill module (PROTOTYPE).
; For tools/re/diamond/asm-build.mjs (byte templates with relocation holes, docs/re/diamond/toolchain.md):
;
;   node tools/re/diamond/asm-build.mjs tools/re/diamond/proto/sw_template.asm --out <scratch dir>
;
; Outputs
;   OUT_SPDHOOK   0x08000B96, 4 B: BL to the trampoline (replaces `bl CallFuncInR1` in UpdateEntities)
;   OUT_SPDTRAMP  0x081075B8, 8 B: ldr r2,[pc]; bx r2; .word spd_entity_call|1 (slot chosen by the engine's
;                 trampoline allocator; this prototype uses the last 8 bytes of the French string block)
;   OUT_SPDCODE   DS_ROM_BASE + 0x000: speed module + option block (written only when a speed option is on)
;   OUT_WKCODE    DS_ROM_BASE + 0x400: weapon module + option block; the engine puts wk_frame|1 into the shared
;                 frame-dispatcher table (asm/hello_hook.asm pattern) instead of writing 0x08043104 itself
; Debug hotkeys are compiled out.

.gba
.thumb
.relativeinclude on
.erroronwarning on
.include "../asm/ds_vanilla.inc"

SPD_RAM          equ (DS_RAM_BASE + 0x300)
WK_RAM           equ (DS_RAM_BASE + 0x340)
SPD_DEBUG_KEYS   equ 0
WK_DEBUG_KEYS    equ 0

.create OUT_SPDHOOK, 0x08000B96
    bl   spd_tramp_t
.close

.create OUT_SPDTRAMP, 0x081075B8
spd_tramp_t:
    .halfword 0x4A00                    ; ldr r2, [pc, #0]
    .halfword 0x4710                    ; bx  r2
    .word spd_entity_call | 1
.close

.create OUT_SPDCODE, DS_ROM_BASE
.area 0x400
.include "speed_mod.asm"
.endarea
.close

.create OUT_WKCODE, DS_ROM_BASE+0x400
.area 0x400
.include "weapon_kill.asm"
.endarea
.close
