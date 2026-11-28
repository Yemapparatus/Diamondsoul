; label.asm - DiamondSoul module "roomEffectsLabel": the "Windy" / "Bouncy" text label of the arena effects
; (armips v0.11.0, Thumb). Our own work. It is not derived from Xanthus's room modifiers (module roomEffects, a
; vendor-gated port); it only reads that module's RAM block. Engine side: src/engines/diamond/mods/roomEffectsLabel.ts,
; written together with the roomEffects module while its shared setting "label" is on (registry companionModules).
; User guide: docs/DIAMONDSOUL.md "4. Windy / bouncy arenas".
;
; Frame hook lbl_frame (DS_HOOK_ROOMEFFECTSLABEL; the dispatcher calls hooks in index order, so the roomEffects hook
; has already run this frame): on the first frame the room effect runs (RM_ACTIVE) after Soma entered the boss room,
; it shows the effect's name in the game's own item-name box: DisplayPickup 0x0800EF98, the routine the gym's name
; popup and the weapon grant use (game font and box, centred by the game, gone after the game's own time). Once per
; entry into the room: a pause or a soul-get box (a new core epoch; the effect's warm-up runs again) does not show it
; again, leaving the room or a reload does. Nothing is shown while
;   * the roomEffects hook did not run this frame (its RM_LASTFRAME stamp) or its RAM describes another room,
;   * the core's gate is closed (no boss fight, the boss not up, an event or input forced this or the previous frame:
;     cutscenes, door walk-ins, dialogue; RM_ACTIVE already implies it, checked again here),
;   * GlobalFlags & 0x3000200 (DisplayPickup drops the message then): it is tried again on the next frame.
; Only the mode of the room's boss counts: an effect that is off for this boss never runs, so it never shows a label.
;
; Strings: the three label texts are game strings in this slot (01 00 <text> 06 0A). DisplayPickup takes a string
; id; GetStringByIndex 0x08041434 reads table 0x08506B38[id + section], section 0 for every language word but 2
; (French, +0x3C4) and 3 (German, +0x788). The USA build never sets 2 or 3, so the ids 0x785..0x787 (the last three
; entries of the French section) read those three French table entries, which this module points at its own strings
; (site rmLabelStrs; their vanilla words are the EXPECT below, checked before the engine writes them).

; ---------------------------------------------------------------- vanilla addresses not in ds_vanilla.inc
.definelabel LBL_DisplayPickup,   0x0800EF99   ; r0 = string id: item-name box (kind 1), dropped while GlobalFlags & 0x3000200
.definelabel LBL_StringTable,     0x08506B38   ; u32 string pointers: English 0..0x3C3, French 0x3C4..0x787, German 0x788..
LBL_GF_NOMSG      equ 0x3000200               ; GlobalFlags bits that make DisplayPickup drop the message
LBL_STR_FIRST     equ (DS_SITE_RMLABELSTRS - LBL_StringTable) / 4   ; 0x785: string id of "Windy"
LBL_STR_COUNT     equ 3                       ; Windy, Bouncy, Windy and bouncy (resolved mode 1, 2, 3)

; ---------------------------------------------------------------- roomEffects RAM (room_effects.asm RM_*, read only)
; The same offsets as src-asm/diamond/roomEffects/room_effects.asm and RM_RAM in src/engines/diamond/mods/roomEffects.ts
; (tests/diamond-roomEffectsLabel.test.ts checks them against RM_RAM).
LBL_RM_MODE       equ 0x01   ; u8  mode resolved for this visit (1 windy, 2 bouncy, 3 both; 0 = off)
LBL_RM_ACTIVE     equ 0x02   ; u8  1 = the effect ran this frame
LBL_RM_LIST       equ 0x08   ; u32 BC_LIST of the visit
LBL_RM_LASTFRAME  equ 0x1C   ; u32 FrameCounter of the hook's last call
LBL_RM_MAGIC      equ 0x20   ; u32 'RMOD' once the block was cleared by the roomEffects hook
LBL_RM_MAGIC_VALUE equ 0x444F4D52

; ---------------------------------------------------------------- option block lbl_opts (written by the engine)
LBO_FLAGS         equ 0x00   ; u8 LBF_*
LBO_SIZE          equ 0x04
LBF_ON            equ 0x01

; ---------------------------------------------------------------- RAM (DS_RAM_ROOMEFFECTSLABEL, 0x10 bytes)
LBR_LIST          equ 0x00   ; u32 BC_LIST of the room the state below belongs to
LBR_SHOWN         equ 0x04   ; u8  1 = the label was shown since Soma entered this room
LBR_MODE          equ 0x05   ; u8  mode of the last label (1 windy, 2 bouncy, 3 both)
LBR_COUNT         equ 0x06   ; u16 labels shown since power-on (harness)
LBR_ID            equ 0x08   ; u16 string id of the last label (harness)
LBR_DEFER         equ 0x0A   ; u16 frames a label waited because the game drops pickup messages (harness)
LBR_FRAME         equ 0x0C   ; u32 FrameCounter of the last label (harness)
LBR_SIZE          equ 0x10

; ================================================================ vanilla site: three French string pointers
.create OUT_EXPECT_RMLABELSTRS, DS_SITE_RMLABELSTRS
  .word 0x08107578                      ; entry 0x785
  .word 0x0810758C                      ; entry 0x786
  .word 0x081075A4                      ; entry 0x787
.close

.create OUT_LBL_STRPTRS, DS_SITE_RMLABELSTRS
  .word lbl_str_windy
  .word lbl_str_bouncy
  .word lbl_str_both
.close

; ================================================================ module slot
.create OUT_LBL_CODE, DS_SLOT_ROOMEFFECTSLABEL
.area DS_SLOT_ROOMEFFECTSLABEL_SIZE

.align 4
lbl_opts:
  .byte LBF_ON                          ; +0 flags (engine)
  .byte 0, 0, 0
lbl_opts_end:
.if lbl_opts_end - lbl_opts != LBO_SIZE
  .error "lbl_opts size mismatch"
.endif

; ---------------------------------------------------------------- frame hook
; r0 = boss context, r1 = core state. Preserves r4-r7.
lbl_frame:
  push {r4-r6, lr}
  mov  r4, r0                           ; r4 = boss context
  ldr  r5, =DS_RAM_ROOMEFFECTSLABEL
  ldr  r6, =DS_RAM_ROOMEFFECTS
  ldr  r0, =lbl_opts
  ldrb r0, [r0, LBO_FLAGS]
  mov  r1, LBF_ON
  tst  r0, r1
  beq  @@out
  ; another room (entity list): the label may show again
  ldr  r0, [r4, BC_LIST]
  ldr  r1, [r5, LBR_LIST]
  cmp  r0, r1
  beq  @@same
  str  r0, [r5, LBR_LIST]
  mov  r1, 0
  strb r1, [r5, LBR_SHOWN]
@@same:
  ldrb r1, [r5, LBR_SHOWN]
  cmp  r1, 0
  bne  @@out
  ; the room effect's RAM is live, describes this room, its hook ran this frame and the effect runs
  ldr  r1, [r6, LBL_RM_MAGIC]
  ldr  r2, =LBL_RM_MAGIC_VALUE
  cmp  r1, r2
  bne  @@out
  ldr  r1, [r6, LBL_RM_LIST]
  cmp  r0, r1                           ; r0 = BC_LIST
  bne  @@out
  ldr  r1, =FrameCounter
  ldr  r1, [r1]
  ldr  r2, [r6, LBL_RM_LASTFRAME]
  cmp  r1, r2
  bne  @@out
  ldrb r1, [r6, LBL_RM_ACTIVE]
  cmp  r1, 0
  beq  @@out
  ldrb r1, [r4, BC_GATES]               ; the core's gate (fight, boss room, no event, input not forced, alive)
  mov  r2, BCG_ELIGIBLE
  tst  r1, r2
  beq  @@out
  ldr  r1, =GlobalFlags
  ldr  r1, [r1]
  ldr  r2, =LBL_GF_NOMSG
  tst  r1, r2
  bne  @@defer
  ldrb r0, [r6, LBL_RM_MODE]
  mov  r1, 3
  and  r0, r1                           ; 1 windy, 2 bouncy, 3 both
  beq  @@out
  strb r0, [r5, LBR_MODE]
  ldr  r1, =LBL_STR_FIRST - 1
  add  r0, r0, r1                       ; string id
  strh r0, [r5, LBR_ID]
  ldr  r1, =LBL_DisplayPickup
  bl   ds_call_r1
  mov  r0, 1
  strb r0, [r5, LBR_SHOWN]
  ldrh r0, [r5, LBR_COUNT]
  add  r0, 1
  strh r0, [r5, LBR_COUNT]
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  str  r0, [r5, LBR_FRAME]
  b    @@out
@@defer:
  ldrh r0, [r5, LBR_DEFER]
  add  r0, 1
  strh r0, [r5, LBR_DEFER]
@@out:
  pop  {r4-r6}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- strings (01 00 <text> 06 0A, like the game's)
.align 4
lbl_str_windy:
  .byte 1, 0
  .ascii "Windy"
  .byte 6, 10, 0, 0
.align 4
lbl_str_bouncy:
  .byte 1, 0
  .ascii "Bouncy"
  .byte 6, 10, 0, 0
.align 4
lbl_str_both:
  .byte 1, 0
  .ascii "Windy and bouncy"
  .byte 6, 10, 0, 0

.align 4
lbl_end:
.endarea
.close
