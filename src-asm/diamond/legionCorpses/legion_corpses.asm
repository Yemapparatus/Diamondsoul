; legion_corpses.asm - DiamondSoul module "legionCorpses": Legion's tough corpses and early lasers (armips v0.11.0,
; Thumb). Our own work. docs/re/diamond/bosses.md 4.2, docs/DIAMONDSOUL-DESIGN.md 3.13.
;
; Corpses: a hit on a shell piece that leaves it alive drops a corpse (the little man, a particle-slot entity with
; update 0x0809F411) with chance 16/64 while Legion's corpse counter ([[main+0x14]+0x1C]) is at most 3, so at most
; four are alive. The corpse's create function (0x0809F304) sets its HP with `movs r0,#200; strh r0,[r4,#0x34]`. Any
; HP up to 32767 needs three instructions, so the six instructions before it, which copy the parent's attack byte
; (+0x3C) with two `adds #0x3C` each, are packed into three with a register offset, and the HP is built as
; (hi << 8) + lo; the engine writes the two immediates. The spawn cap and chance are left alone.
;
; Lasers: Legion's main update (FUN_0809C994) creates each laser arm (six bead segments, FUN_0809F764) once, under
; its own flag in +0x22: arm 1 when the low nibble of +0x1A (one bit per broken shell piece) is not zero, arms 2 and 3
; only when it is 0xF (all four pieces gone). Early lasers turn the two `cmp r0,#15; bne` into `cmp r0,#0; beq`, so all
; three arms come out when the first piece breaks.

; ---- corpse HP (0x0809F3BE, 16 bytes)
.create OUT_EXPECT_LEGIONCORPSEHP, DS_SITE_LEGIONCORPSEHP
  add  r0, r5, 0                        ; movs r0, r5
  add  r0, 0x3C
  ldrb r1, [r0]                         ; the parent's attack byte
  add  r0, r4, 0                        ; movs r0, r4
  add  r0, 0x3C
  strb r1, [r0]                         ; -> the corpse
  mov  r0, 200                          ; vanilla corpse HP
  strh r0, [r4, 0x34]
.close

.create OUT_LC_HP, DS_SITE_LEGIONCORPSEHP
  mov  r0, 0x3C
  ldrb r1, [r5, r0]                     ; the parent's attack byte
  strb r1, [r4, r0]                     ; -> the corpse
  mov  r0, 0                            ; HP >> 8 (the engine writes this immediate, site + 6)
  lsl  r0, r0, 8
  add  r0, 0                            ; HP & 0xFF (the engine writes this immediate, site + 10)
  strh r0, [r4, 0x34]
  nop
.close

; ---- laser arms 2 and 3 (0x0809CE0C and 0x0809CEC0, 4 bytes each)
.create OUT_EXPECT_LEGIONARM2GATE, DS_SITE_LEGIONARM2GATE
  cmp  r0, 0x0F                         ; all four shell pieces broken?
  bne  0x0809CEAE                       ; no: skip arm 2
.close

.create OUT_LC_ARM2, DS_SITE_LEGIONARM2GATE
  cmp  r0, 0                            ; any shell piece broken?
  beq  0x0809CEAE
.close

.create OUT_EXPECT_LEGIONARM3GATE, DS_SITE_LEGIONARM3GATE
  cmp  r0, 0x0F
  bne  0x0809CF62                       ; no: skip arm 3
.close

.create OUT_LC_ARM3, DS_SITE_LEGIONARM3GATE
  cmp  r0, 0
  beq  0x0809CF62
.close
