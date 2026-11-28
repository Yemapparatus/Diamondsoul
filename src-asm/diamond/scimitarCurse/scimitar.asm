; scimitar.asm - DiamondSoul module "scimitarCurse": Curse of Scimitar (armips v0.11.0, Thumb). Our own work.
; Research: docs/re/diamond/stats-and-weapons.md "F. The curse status"; user guide docs/DIAMONDSOUL.md "Curse of
; Scimitar". Engine side: src/engines/diamond/mods/scimitarCurse.ts (the spoiler line only).
;
; The game's curse (an Ectoplasm hit, DamagePlayer 0x080218A0-0x080218D4): PlayerStatus (0x02013270) |= 2, the hit
; sound 0x198, DisplayPlayerStatus(1) (the curse's effect entity, spawned only while the curse timer is 0), the curse
; timer (0x02013274) := the status table's time (0x080E133C: 600 frames), the table's sound (173). Every frame
; Player_Update_status (0x08021994) counts the timer down and clears the status bit at 0; while cursed, MP does not
; regenerate and Soma loses max(1, MaxMP >> 7) MP on every frame with timer & 3 == 0.
;
; Frame hook 11 (DS_HOOK_SCIMITARCURSE), every in-game frame, in Soma's game only (JuliusModeFlag 0):
;   * the Scimitar held (EquippedWeapon 0x13) and Soma not cursed (the bit clear or the timer 0: the first frame, after
;     an Uncurse Potion, after a load): the game's curse, exactly the steps above;
;   * the Scimitar held and cursed: when the timer is below CS_LOW it gets CS_TOPUP more frames (a multiple of 4, so the
;     MP drain keeps the game's every-fourth-frame rhythm), so the curse never runs out;
;   * the Scimitar no longer held after this module held the curse (same core epoch): a curse still running gets
;     timer 1, so the game's own countdown ends it (bit, effect) on the next frame.
; The weapon is read from RAM, so it does not matter how the Scimitar came (the equip menu, Fuse's starting weapon,
; the QoL gear reset, a weapon per kill). The game's RNG is never used.

; ---------------------------------------------------------------- vanilla (checked against the clean USA ROM)
CS_SCIMITAR   equ 0x13                     ; weapon index (record 0x08505D3C + 0x13 * 28; QoL weapon table "13 Scimitar")
CS_CURSEBIT   equ 0x02                     ; PlayerStatus: 1 poison, 2 curse, 4 stone
CS_CURSEIDX   equ 1                        ; status index of the curse (timer 0x02013272 + 2 * index, table entry)
CS_HITSOUND   equ 0x198                    ; DamagePlayer's sound for a status hit
.definelabel CS_PlayerStatus,  0x02013270  ; u16
.definelabel CS_CurseTimer,    0x02013274  ; s16, frames
.definelabel CS_CurseEntry,    0x080E133C  ; status table entry 1: u16 time, u8 sound
.definelabel CS_DisplayStatus, 0x080220F9  ; DisplayPlayerStatus(r0 = status index)
CS_LOW        equ 64                       ; top up below this many frames
CS_TOPUP      equ 512                      ; frames added at a top-up (a multiple of 4)

; ---------------------------------------------------------------- RAM (DS_RAM_SCIMITARCURSE, 0x10 bytes)
CSR_EPOCH     equ 0x00   ; u8  core epoch the state belongs to
CSR_MINE      equ 0x01   ; u8  1 = the Scimitar holds the curse
CSR_CURSES    equ 0x02   ; u16 curses given (harness)
CSR_TOPUPS    equ 0x04   ; u16 top-ups (harness)
CSR_ENDS      equ 0x06   ; u16 curses ended when the Scimitar went (harness)

; ================================================================ module slot
.create OUT_SCIMITARCURSE_CODE, DS_SLOT_SCIMITARCURSE
.area DS_SLOT_SCIMITARCURSE_SIZE

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
cs_frame:
  push {r4-r7, lr}
  ldr  r4, =DS_RAM_SCIMITARCURSE
  ldrb r0, [r1, CORE_EPOCH]
  ldrb r2, [r4, CSR_EPOCH]
  cmp  r0, r2
  beq  @@epoch
  strb r0, [r4, CSR_EPOCH]              ; a soft reset, a load or a gap: the curse is no longer this module's
  mov  r0, 0
  strb r0, [r4, CSR_MINE]
@@epoch:
  ldr  r5, =CS_PlayerStatus
  ldr  r6, =CS_CurseTimer
  ldr  r0, =JuliusModeFlag
  ldrb r0, [r0]
  cmp  r0, 0
  bne  @@notheld                        ; Julius's game: no Scimitar
  ldr  r0, =EquippedWeapon
  ldrb r0, [r0]
  cmp  r0, CS_SCIMITAR
  bne  @@notheld
  ldrh r0, [r5]
  mov  r1, CS_CURSEBIT
  tst  r0, r1
  beq  @@curse
  mov  r1, 0
  ldrsh r0, [r6, r1]
  cmp  r0, 0
  ble  @@curse
  cmp  r0, CS_LOW
  bge  @@mine
  ldr  r1, =CS_TOPUP
  add  r0, r0, r1                       ; + a multiple of 4: the drain's phase stays
  strh r0, [r6]
  ldrh r0, [r4, CSR_TOPUPS]
  add  r0, 1
  strh r0, [r4, CSR_TOPUPS]
  b    @@mine
@@curse:
  ldrh r0, [r5]                         ; the game's steps for a status hit (DamagePlayer 0x080218A0-0x080218D4)
  mov  r1, CS_CURSEBIT
  orr  r0, r1
  strh r0, [r5]
  ldr  r0, =CS_HITSOUND
  ldr  r1, =PlaySound
  bl   ds_call_r1
  mov  r0, CS_CURSEIDX
  ldr  r1, =CS_DisplayStatus            ; the effect entity, spawned only while the timer is still 0
  bl   ds_call_r1
  ldr  r7, =CS_CurseEntry
  ldrh r0, [r7]
  strh r0, [r6]                         ; the curse's time from the status table
  ldrb r0, [r7, 2]
  ldr  r1, =PlaySound
  bl   ds_call_r1
  ldrh r0, [r4, CSR_CURSES]
  add  r0, 1
  strh r0, [r4, CSR_CURSES]
@@mine:
  mov  r0, 1
  strb r0, [r4, CSR_MINE]
  b    @@out
@@notheld:
  ldrb r0, [r4, CSR_MINE]
  cmp  r0, 0
  beq  @@out
  mov  r0, 0
  strb r0, [r4, CSR_MINE]
  ldrh r0, [r5]
  mov  r1, CS_CURSEBIT
  tst  r0, r1
  beq  @@out                            ; already cured
  mov  r1, 0
  ldrsh r0, [r6, r1]
  cmp  r0, 1
  ble  @@out                            ; ends on its own this frame or the next
  mov  r0, 1
  strh r0, [r6]                         ; the game's countdown ends it (bit, effect) on the next frame
  ldrh r0, [r4, CSR_ENDS]
  add  r0, 1
  strh r0, [r4, CSR_ENDS]
@@out:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

.endarea
.close
