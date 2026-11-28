; room_modifiers_template.asm - engine-side build of the room-modifier module (PROTOTYPE).
;
; Produces position-dependent blobs the DiamondSoul engine can place, in the style of
; tools/re/diamond/asm/hello_hook.asm:
;   OUT_CODE      module code + data, assembled for DS_ROM_BASE (rm_frame is a hook-table entry of the shared
;                 DiamondSoul frame dispatcher that owns 0x08043104; this file does NOT write 0x08043104)
;   OUT_LOCKHOOK  8 bytes for 0x080009A0 (SetInputOverride entry stub); write them only with RMF_LOCKSTAMP set
;   -sym2         gives rm_frame (hook-table entry, Thumb |1) and rm_config (option block, RMC_* offsets)
;
;   armips room_modifiers_template.asm -equ DS_ROM_BASE 0x087B0400 -equ DS_RAM_BASE 0x0203F000
;          -strequ OUT_CODE <dir>/rm_code.bin -strequ OUT_LOCKHOOK <dir>/rm_lockhook.bin -sym2 <dir>/rm.sym2
;
; The engine then: checks that 0x080009A0..0x080009A7 still hold the vanilla prologue (push {r4,r5,lr};
; movs r4,r0; movs r5,r1; ldr r0,=0x084F0B14) and that the target free space is zero, copies the blobs, writes
; rm_frame|1 into the dispatcher's hook table, and fills rm_config (enabled, flags, per-boss modes) per seed.

.gba
.thumb
.relativeinclude on
.erroronwarning on
.include "../asm/ds_vanilla.inc"

RM_RAM              equ (DS_RAM_BASE + 0x100)
RM_CFG_ENABLED      equ 0               ; inert until the engine enables it
RM_CFG_FLAGS        equ 0x15            ; particles | hold-jump | double-jump cancel (engine adds 0x08 with the stub)
RM_CFG_MODE_DEFAULT equ 0
RM_CFG_MODE_CHAOS   equ 0

.create OUT_LOCKHOOK, 0x080009A0
    .halfword 0x4B00                    ; ldr r3, [pc, #0]
    .halfword 0x4718                    ; bx  r3
    .word rm_input_override_hook | 1
.close

.create OUT_CODE, DS_ROM_BASE
.area 0x800, 0x00
.include "room_modifiers.asm"
.endarea
.close
