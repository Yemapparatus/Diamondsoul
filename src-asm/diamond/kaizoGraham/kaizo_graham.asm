; kaizo_graham.asm - DiamondSoul module "kaizoGraham" (armips v0.11.0, Thumb). Our own work: no code of fusecv's.
;
; Kaizo Graham is fusecv's relink patch (graham_kaizo20250930.tar, vendor/diamond/kaizoGraham). The relink adapter
; (src/engines/diamond/relinkAdapter) links his objects at fixed addresses into this module's slot and writes an
; 8-byte redirect stub (ldr r3,[pc,#0]; bx r3; .word target) at the entry of each Graham function the patch hooks or
; replaces. This file only declares the vanilla instructions at those five entries; the engine compares the ROM
; with them before it writes a stub (an IPS patch or another tool that changed one stops generation). Nothing is
; copied from the ROM. docs/DIAMONDSOUL.md "Kaizo Graham".
;
; r3 is free at each entry: every one of these functions takes the entity in r0 and nothing in r3 (fusecv's own
; prototypes: one argument, or three for the spawner, whose replacement takes the third in r2).

.create OUT_EXPECT_KAIZOG1FSM, DS_SITE_KAIZOG1FSM
  push {r4-r7, lr}                      ; Graham's first form update (the gym's 0x080D42A9), hooked
  add  r4, r0, 0                        ; movs r4, r0 (encoded as adds #0)
  ldrb r0, [r4, 0xA]                    ; state
  cmp  r0, 0xD0
.close

.create OUT_EXPECT_KAIZOG2WAVE, DS_SITE_KAIZOG2WAVE
  push {r4, r5, lr}                     ; phase-2 fireball state (calls the spawner), replaced
  add  r4, r0, 0
  ldrb r5, [r4, 0xB]                    ; sub-state
  cmp  r5, 0
.close

.create OUT_EXPECT_KAIZOG1ORB, DS_SITE_KAIZOG1ORB
  push {r4-r7, lr}                      ; first-form orb / gateway update, hooked
  sub  sp, 8
  add  r6, r0, 0
  ldrb r0, [r6, 0x14]
.close

.create OUT_EXPECT_KAIZOG2SPAWN, DS_SITE_KAIZOG2SPAWN
  push {r4-r7, lr}                      ; phase-2 spread spawner, replaced
  mov  r7, r10
  mov  r6, r9
  mov  r5, r8
.close

.create OUT_EXPECT_KAIZOG2ORB, DS_SITE_KAIZOG2ORB
  push {r4-r7, lr}                      ; spinning fireball update (0x080D5455), hooked
  mov  r7, r9
  mov  r6, r8
  push {r6, r7}
.close
