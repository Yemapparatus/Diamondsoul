; curse.asm - DiamondSoul module "curseDamage": how much of a Curse-weak enemy's HP one of Soma's Curse hits takes
; (armips v0.11.0, Thumb). Our own work. Research: docs/re/diamond/stats-and-weapons.md "Curse damage"; user guide
; docs/DIAMONDSOUL.md "Curse damage". Engine side: src/engines/diamond/mods/curseDamage.ts (percentage, roll, spoiler).
;
; CalcDamageToEnemy (0x0806B7D8) takes the attack's element bits from the weapon (record +0x10), the red soul (+0x0C)
; or the guardian soul (0x020131C4) and ANDs them with the enemy's weaknesses (enemy table +0x1A). When the result has
; the Curse bit (0x80), vanilla adds a quarter of the enemy's current HP (entity +0x34, s16) to the hit:
;   0x0806B93A  ldrh r0,[r7,#0x34]; lsls r0,r0,#16; asrs r0,r0,#18; adds r4,r4,r0
; The module turns the first three instructions into a BL to the trampoline 0x08107550 (scratch r0: the result
; register, free there) and keeps the add, so the bonus is HP * percent / 100 (BIOS Div: exact, rounded toward 0), with
; percent from the option block (1-50, written by the engine; at 25 the engine writes nothing and the ROM stays vanilla).
; HP below 0 (an enemy already dying) keeps vanilla's HP >> 2. Only Soma's hits on enemies run this function: damage to
; Soma is untouched. The game's RNG is never used: a rolled percentage is drawn by the engine at patch time.

; ---------------------------------------------------------------- option block (cd_opts, written by the engine)
CDO_PERCENT equ 0x00   ; u8  percent of the enemy's current HP, 1-50
CDO_SIZE    equ 0x04

; ---------------------------------------------------------------- the bonus site (vanilla, then the patch)
.create OUT_EXPECT_CURSEBONUS, DS_SITE_CURSEBONUS
  ldrh r0, [r7, 0x34]                   ; the enemy's current HP
  lsl  r0, r0, 16
  asr  r0, r0, 18                       ; s16 HP / 4
  add  r4, r4, r0                       ; onto the hit
.close

.create OUT_CD_CALL, DS_SITE_CURSEBONUS
  bl   DS_TRAMP_CURSE                   ; r0 = the bonus
  add  r4, r4, r0                       ; onto the hit, as before
  nop
.close

.create OUT_CD_TRAMP, DS_TRAMP_CURSE
  ldr  r0, [r15, 0]                     ; r0: the result register, free at the site
  bx   r0
  .word cd_bonus | 1
.close

; ================================================================ module slot
.create OUT_CURSEDAMAGE_CODE, DS_SLOT_CURSEDAMAGE
.area DS_SLOT_CURSEDAMAGE_SIZE

.align 4
cd_opts:
  .fill CDO_SIZE, 0

; r7 = the enemy; returns r0 = its Curse bonus. Preserves r1-r12 (the BIOS divide uses r1 and r3).
cd_bonus:
  push {r1-r3, lr}
  ldrh r0, [r7, 0x34]
  lsl  r0, r0, 16
  asr  r0, r0, 16                       ; s16 current HP
  bmi  @@dying
  ldr  r1, =cd_opts
  ldrb r1, [r1, CDO_PERCENT]
  mul  r0, r1                           ; HP * percent (at most 32767 * 50)
  mov  r1, 100
  swi  6                                ; BIOS Div: r0 = r0 / 100
  pop  {r1-r3, pc}
@@dying:
  asr  r0, r0, 2                        ; HP below 0: vanilla's HP >> 2
  pop  {r1-r3, pc}
  .pool

.endarea
.close
