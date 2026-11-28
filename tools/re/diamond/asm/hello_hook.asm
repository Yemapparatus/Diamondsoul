; hello_hook.asm - DiamondSoul toolchain proof (armips v0.11.0).
;
; A per-frame hook through the HP-display entity's update pointer (the site Xanthus uses for his
; XanHooks, 0x08043104; free under every Fuse and QoL option, see docs/re/diamond/taken-hooks.json).
; The dispatcher runs the vanilla HPDisplayUpdate first, then walks a table of DiamondSoul frame hooks
; (0 = disabled), so each mod stays switchable by writing (or not writing) its table entry.
; The single hook here increments a u32 frame counter in DiamondSoul RAM and, while the player holds
; L+R, refills HP - easy to see in an emulator's memory viewer.
;
; Build (tools/re/diamond/asm-build.mjs does this and turns the output into a relocatable template):
;   armips hello_hook.asm -equ DS_ROM_BASE 0x087B0000 -equ DS_RAM_BASE 0x0203F000
;          -strequ OUT_CODE <dir>/code.bin -strequ OUT_HOOK <dir>/hook.bin -sym2 <dir>/hello.sym2
; Output: code.bin (placed at DS_ROM_BASE) + hook.bin (4 bytes for 0x08043104).

.gba
.thumb
.erroronwarning on
.include "ds_vanilla.inc"

DS_HOOK_COUNT equ 4
DS_FRAMECOUNT equ DS_RAM_BASE + 0x0   ; u32
DS_HOOK_RAM   equ DS_RAM_BASE + 0x10  ; per-hook scratch, 0x10 each

; ---------------------------------------------------------------- vanilla site: 4-byte pointer
.create OUT_HOOK, ADDR_HPDISPLAY_UPDATE_PTR
  .word ds_frame_dispatch | 1
.close

; ---------------------------------------------------------------- free space block
.create OUT_CODE, DS_ROM_BASE
.area 0x400               ; hard size guard; no fill so the output is exactly the code

ds_signature:
  .ascii "DSOUL"            ; marker so a patched ROM can be recognised
  .byte 0, 0, 1             ; padding + layout version

.align 4
ds_hook_table:              ; DS_HOOK_COUNT entries; 0 = hook disabled (option off)
  .word ds_hello_hook | 1
  .word 0
  .word 0
  .word 0

; r0 = HP-display entity (argument of the vanilla update function)
ds_frame_dispatch:
  push {r4-r7, lr}
  mov  r7, r0
  ldr  r1, =HPDisplayUpdate
  bl   ds_call_r1           ; vanilla behaviour first, unchanged
  ldr  r4, =ds_hook_table
  mov  r5, #0
@@next:
  ldr  r1, [r4]
  cmp  r1, #0
  beq  @@skip
  mov  r0, r7               ; every hook gets the HP-display entity in r0 (unused here)
  bl   ds_call_r1
@@skip:
  add  r4, #4
  add  r5, #1
  cmp  r5, DS_HOOK_COUNT
  blt  @@next
  pop  {r4-r7}
  pop  {r0}
  bx   r0

ds_call_r1:
  bx   r1

; hook 0: hello - frame counter + L+R refill (only while the game runs and input is not locked)
ds_hello_hook:
  ldr  r0, =DS_FRAMECOUNT
  ldr  r1, [r0]
  add  r1, #1
  str  r1, [r0]
  ldr  r0, =KeysHeld
  ldrh r0, [r0]
  ldr  r1, =0x0300          ; L | R
  and  r0, r1
  cmp  r0, r1
  bne  @@done
  ldr  r0, =PlayerMaxHP
  ldrh r1, [r0]
  ldr  r0, =PlayerHP
  strh r1, [r0]
@@done:
  bx   lr

.pool
.endarea
.close
