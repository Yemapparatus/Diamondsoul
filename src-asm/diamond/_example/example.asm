; example.asm - a minimal DiamondSoul module, for mod authors and for tests/diamond-templates.test.ts.
; Directories starting with "_" are not built into the product. The test copies this one into a temporary source
; tree as module "example" (with a temporary layout entry) and checks every kind of relocation the build supports.
;
; A module source is a fragment: the build has already included inc/ds_vanilla.inc, the generated ds_layout.inc
; (DS_SLOT_EXAMPLE, DS_RAM_EXAMPLE, DS_HOOK_EXAMPLE, DS_SITE_*), inc/ds_core.inc and the core exports
; (ds_call_r0..r3, ds_spawn, ds_prng, ds_hook_table, ...).

; ---------------------------------------------------------------- vanilla site: expected bytes, then the patch
.create OUT_EXPECT_EXAMPLESITE, DS_SITE_EXAMPLESITE
  mov  r0, 0x7F                         ; what the clean ROM holds here (checked before the module writes)
.close

.create OUT_EXAMPLE_SITE, DS_SITE_EXAMPLESITE
  mov  r0, 0x3F                         ; the patch (an option-dependent immediate would be written by the engine)
.close

; ---------------------------------------------------------------- code + option block in the module's slot
.create OUT_EXAMPLE_CODE, DS_SLOT_EXAMPLE
.area DS_SLOT_EXAMPLE_SIZE

.align 4
ex_opts:                                ; option block: the engine writes it per settings (api.writeSymbol)
  .byte 0                               ; +0 enabled
  .byte 90                              ; +1 warm-up frames
  .halfword 0                           ; +2 reserved
  .word ex_table                        ; +4 pointer to own data -> {u32(ds:example.ex_table)}

; frame hook: r0 = boss context, r1 = core state (see inc/ds_core.inc)
ex_frame:
  push {r4, lr}
  ldr  r4, =DS_RAM_EXAMPLE              ; own RAM block -> {u32(dsram+0x...)}
  ldrb r2, [r0, BC_GATES]
  mov  r3, BCG_ELIGIBLE
  tst  r2, r3
  beq  @@out
  ldr  r0, [r4]
  add  r0, 1
  str  r0, [r4]
  bl   ds_prng                          ; cross-module BL into the core -> {bl(ds:core.ds_prng)}
  ldr  r1, =PlaySound                   ; vanilla call through a core veneer
  mov  r0, 0x2B
  bl   ds_call_r1
  ldr  r1, =ds_spawn                    ; pointer to a core export -> {u32(ds:core.ds_spawn)}
@@out:
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

.align 4
ex_table:
  .word ex_frame | 1                    ; own Thumb pointer -> {u32(ds:example.ex_frame|1)}
  .word 0x080DA7A5                      ; a fixed vanilla address stays literal

.endarea
.close
