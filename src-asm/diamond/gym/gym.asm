; gym.asm - DiamondSoul DEBUG boss gym (armips v0.11.0, Thumb). Our own work. TEST BUILDS ONLY: the engine links
; this module only when the test-only mod "gym" is applied, which marks the ROM as a test build (-DSTEST, header
; flag, spoiler banner). Design: docs/DIAMONDSOUL-DESIGN.md section 4; user guide: docs/DIAMONDSOUL.md "Testing with
; the boss gym".
;
; Frame hook 0 (called first every in-game frame by the core dispatcher):
;   * god mode (HP/MP refilled every frame while on);
;   * the RAM mailbox at 0x0203F0F0 for the emulator scripts (tools/emu, tools/re/diamond/emu);
;   * auto teleport on a new game (option), once Soma has been controllable for GYM_AUTO_STABLE frames;
;   * the L+R chord: hold L+R for GO_CHORD frames (sound), then while holding:
;       Left / Right  previous / next target (its enemy name pops up)
;       Down          go: boss flags of the target's stage, loadout, HP/MP refill, epoch bump, teleport
;       Up            during a fight: every entity of the room's boss drops to its test HP
;       A             refill HP/MP
;       B             every other DiamondSoul hook off / on (needs the core's hook-off mask, see GYM_CORE_HOOKOFF)
;
; Targets (room pointer and position in front of the boss door) are computed by the engine from the FINAL ROM
; (src/engines/diamond/mods/gym.ts), because Fuse's boss shuffle and area randomizer rewrite door records. This code
; only reads its option block (gym_opts), which the engine fills; every value below is a layout, not a choice.

; ---------------------------------------------------------------- vanilla addresses not in ds_vanilla.inc
.definelabel GYM_DisplayPickup,    0x0800EF99   ; r0 = string id: HUD pickup message (weapon module evidence, SW B.3)
.definelabel GYM_PlayerLevelUp,    0x08033CAD   ; r0 = player stat block 0x0201325C -> r0 = levels gained
.definelabel GYM_SetTeleportState, 0x08011AD1   ; r0 = 0x02000060: freeze entities, MenuState 8 (the vanilla warps' call)
.definelabel GYM_UpdatePlayerStats, 0x0804AD9D
.definelabel GYM_WeaponEntity,     0x0201311C   ; u32, non-zero while a weapon swing exists
.definelabel GYM_RedSouls,         0x0201331C   ; soul ownership: one nibble per soul id (id 1 = nibble 0)
.definelabel GYM_BlueSouls,        0x02013354
.definelabel GYM_YellowSouls,      0x0201336E
.definelabel GYM_AbilitySouls,     0x02013392   ; 6 ability souls, one nibble each
.definelabel GYM_AbilityEquip,     0x02013396   ; bit i = ability soul i active
.definelabel GYM_MenuBase,         0x02000060   ; argument of GYM_SetTeleportState

; ---------------------------------------------------------------- core field this module writes
; u16 at DS_RAM_CORE + 0x24 (CORE_HOOKOFF): bit i = the core's dispatcher skips hook i (bit 0, the gym, is never
; set); the enemy-speed wrapper honours its reserved bit 7 too.
GYM_CORE_HOOKOFF  equ CORE_HOOKOFF

; ---------------------------------------------------------------- option block (gym_opts, written by the engine)
GO_FLAGS     equ 0x00   ; u8 GOF_*
GO_AUTO      equ 0x01   ; u8 auto-teleport target index, 0xFF = none
GO_LOADOUT   equ 0x02   ; u8 0 = the target's stage, 1 early, 2 mid, 3 late, 4 weak
GO_COUNT     equ 0x03   ; u8 number of targets (<= GYM_MAX_TARGETS)
GO_CHORD     equ 0x04   ; u8 frames L+R must be held before the chord arms
GO_RES05     equ 0x05
GO_AUTOMAX   equ 0x06   ; u16 GameTime below which the game counts as new (auto teleport)
GO_SND_ARM   equ 0x08   ; u16 sound ids (0 = silent)
GO_SND_STEP  equ 0x0A
GO_SND_GO    equ 0x0C
GO_SND_NO    equ 0x0E
GO_SND_ON    equ 0x10
GO_SND_OFF   equ 0x12
GO_NAMEBASE  equ 0x14   ; u16 string id of enemy 0's name (605 in the USA ROM)
GO_DEFHP     equ 0x16   ; u16 test HP when the target table has none
GO_MASKS     equ 0x18   ; u16[3] BossFlags set for a target of stage early / mid / late
GO_ALLBOSS   equ 0x1E   ; u16 every BossFlags bit the gym manages
GO_TARGETS   equ 0x20   ; GYM_MAX_TARGETS x GT_SIZE
GO_LOADOUTS  equ 0x140  ; 4 x GL_SIZE (early, mid, late, weak)
GO_SIZE      equ 0x180

GOF_MAILBOX  equ 0x01
GOF_GOD      equ 0x02   ; god mode at power-on
GOF_CHORD    equ 0x04

GYM_MAX_TARGETS equ 12
GT_SIZE      equ 24
GT_ROOM      equ 0x00   ; u32 room header (0 = target not available in this ROM)
GT_CAMX      equ 0x04   ; u16 camera (scroll) position, room pixels, inside the room's camera range
GT_CAMY      equ 0x06
GT_SX        equ 0x08   ; s16 Soma's screen position (room position = camera + screen)
GT_SY        equ 0x0A
GT_ENEMY     equ 0x0C   ; u8 enemy id (name popup, boss-HP scan)
GT_BIT       equ 0x0D   ; u8 BossFlags bit index (cleared on go)
GT_STAGE     equ 0x0E   ; u8 0 early, 1 mid, 2 late
GT_FLAGS     equ 0x0F   ; u8 reserved
GT_TESTHP    equ 0x10   ; u16 Up / mailbox bossHp 0
GT_EXTRA     equ 0x12   ; u16 BossFlags bits set in addition to the stage mask
                        ; 0x14..0x17 reserved

GL_SIZE      equ 16
GL_WEAPON    equ 0x00   ; u8 weapon id, 0xFF = keep
GL_ARMOR     equ 0x01   ; u8 armor id, 0xFF = keep
GL_ACC       equ 0x02   ; u8 accessory id, 0xFF = none, 0xFE = keep
GL_LEVEL     equ 0x03   ; u8 0 = keep level and stats, else Init_Player_Stats + GL_XP + Player_Level_Up
GL_RED       equ 0x04   ; u8 soul id, 0 = none, 0xFF = keep
GL_BLUE      equ 0x05
GL_YELLOW    equ 0x06
GL_ABIL      equ 0x07   ; u8 ability-soul mask (owned and active), 0xFF = keep
GL_XP        equ 0x08   ; u32 experience written before levelling up

; ---------------------------------------------------------------- RAM (DS_RAM_GYM = 0x0203F080, 0x80 bytes)
GR_INIT      equ 0x00   ; u8 1 after the first in-game frame
GR_HOLD      equ 0x01   ; u8 frames L+R held (saturates)
GR_ARMED     equ 0x02   ; u8 chord armed during this hold
GR_TARGET    equ 0x03   ; u8 selected target
GR_GOD       equ 0x04   ; u8 god mode
GR_AUTO      equ 0x05   ; u8 auto teleport pending (new game seen)
GR_LASTRES   equ 0x06   ; u8 result of the last action (RES_*)
GR_LASTACT   equ 0x07   ; u8 last action (ACT_*)
GR_LASTTIME  equ 0x08   ; u32 GameTime at the previous call
GR_GOCOUNT   equ 0x0C   ; u16 teleports done
GR_LASTTGT   equ 0x0E   ; u8 target of the last go
GR_LASTTIER  equ 0x0F   ; u8 loadout tier of the last go (0 early, 1 mid, 2 late, 3 weak)
GR_GOFRAME   equ 0x10   ; u32 FrameCounter of the last go
GR_LEVELUPS  equ 0x14   ; u8 Player_Level_Up calls that gained a level at the last go
GR_HPSET     equ 0x15   ; u8 entities changed by the last boss-HP action
GR_HOOKOFF   equ 0x16   ; u8 1 = the B toggle asked for every other hook off
GR_AUTORDY   equ 0x17   ; u8 consecutive frames the auto teleport could have gone
GR_DVDSPEED  equ 0x20   ; u32 mailbox dvdSpeed: 16.16 px/frame for the Spiral DVD module (0 = its own setting)
GR_FAKEKILL  equ 0x24   ; u8 mailbox fakeKill: counter the weapon-per-kill module may consume
GR_STATUS    equ 0x60   ; u8[16] status byte per hook index (written by each module for the harness; 0 = gym)
GR_MAILBOX   equ 0x70   ; mailbox (design 4.3), then the result block
MB_CMD       equ 0x00   ; u8 command (the harness writes it last; cleared here when consumed)
MB_ARG0      equ 0x01   ; u8
MB_ARG1      equ 0x02   ; u16
MB_ARG2      equ 0x04   ; u32
MB_RCMD      equ 0x08   ; u8 last command consumed
MB_RES       equ 0x09   ; u8 its result (RES_*)
MB_SEQ       equ 0x0A   ; u16 commands consumed
MB_FRAME     equ 0x0C   ; u32 FrameCounter when consumed

RES_OK       equ 0
RES_FIGHT    equ 1      ; a boss fight is running (GlobalFlags & 2)
RES_BUSY     equ 2      ; input forced / event / door transition / weapon swing: try again
RES_DEAD     equ 3
RES_JULIUS   equ 4      ; Julius mode (the gym assumes Soma)
RES_NOTARGET equ 5      ; target index out of range or not found in this ROM
RES_NOFIGHT  equ 6      ; boss HP outside a fight
RES_NOBOSS   equ 7      ; no boss entity in the room
RES_BADARG   equ 8
RES_UNKNOWN  equ 9      ; unknown mailbox command

ACT_CHORD    equ 1
ACT_AUTO     equ 2
ACT_MAIL     equ 3
ACT_BOSSHP   equ 4
ACT_REFILL   equ 5
ACT_TOGGLE   equ 6

GYM_AUTO_STABLE equ 30  ; frames of "could go" before the auto teleport fires (dialogue boxes in between reset it)

KEY_A        equ 0x001
KEY_B        equ 0x002
KEY_RIGHT    equ 0x010
KEY_LEFT     equ 0x020
KEY_UP       equ 0x040
KEY_DOWN     equ 0x080
KEY_LR       equ 0x300

; ================================================================ module slot
.create OUT_GYM_CODE, DS_SLOT_GYM
.area DS_SLOT_GYM_SIZE

.align 4
gym_opts:
  .fill GO_SIZE, 0
gym_opts_end:

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
gym_frame:
  push {r4-r7, lr}
  ldr  r7, =DS_RAM_GYM
  ldr  r6, =gym_opts
  ldrb r0, [r7, GR_INIT]
  cmp  r0, 0
  bne  @@inited
  mov  r0, 1
  strb r0, [r7, GR_INIT]
  ldrb r0, [r6, GO_FLAGS]
  mov  r1, GOF_GOD
  and  r0, r1
  strb r0, [r7, GR_GOD]
  ldrb r0, [r6, GO_AUTO]
  cmp  r0, GYM_MAX_TARGETS
  bcc  @@firsttarget
  mov  r0, 0
@@firsttarget:
  strb r0, [r7, GR_TARGET]
  mov  r0, 0
  mvn  r0, r0
  str  r0, [r7, GR_LASTTIME]            ; the first frame always counts as "time went back"
@@inited:
  ; a new game (GameTime went back to a small value) arms the auto teleport
  ldr  r1, =GameTime
  ldr  r0, [r1]
  ldr  r1, [r7, GR_LASTTIME]
  str  r0, [r7, GR_LASTTIME]
  cmp  r0, r1
  bcs  @@samegame
  mov  r2, 0
  ldrh r1, [r6, GO_AUTOMAX]
  cmp  r0, r1
  bcs  @@setauto
  mov  r2, 1
@@setauto:
  strb r2, [r7, GR_AUTO]
  mov  r2, 0
  strb r2, [r7, GR_AUTORDY]
@@samegame:
  ldrb r0, [r7, GR_GOD]
  cmp  r0, 0
  beq  @@nogod
  bl   gym_god
@@nogod:
  ldrb r0, [r6, GO_FLAGS]
  mov  r1, GOF_MAILBOX
  tst  r0, r1
  beq  @@nomail
  bl   gym_mailbox
@@nomail:
  bl   gym_auto
  ldrb r0, [r6, GO_FLAGS]
  mov  r1, GOF_CHORD
  tst  r0, r1
  beq  @@done
  bl   gym_chord
@@done:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- auto teleport on a new game
gym_auto:
  push {r4-r7, lr}
  ldr  r7, =DS_RAM_GYM
  ldr  r6, =gym_opts
  ldrb r0, [r7, GR_AUTO]
  cmp  r0, 0
  beq  @@ret
  ldrb r4, [r6, GO_AUTO]
  mov  r0, r4
  bl   gym_can_go
  cmp  r0, RES_OK
  beq  @@ready
  cmp  r0, RES_NOTARGET
  beq  @@off
  cmp  r0, RES_JULIUS
  beq  @@off
  mov  r0, 0                            ; not now (dialogue, door, swing): start counting again
  strb r0, [r7, GR_AUTORDY]
  b    @@ret
@@ready:
  ldrb r0, [r7, GR_AUTORDY]
  add  r0, 1
  strb r0, [r7, GR_AUTORDY]
  cmp  r0, GYM_AUTO_STABLE
  bcc  @@ret
  mov  r0, r4
  mov  r1, 0xFF                         ; the build's loadout setting
  mov  r2, ACT_AUTO
  bl   gym_go
@@off:
  mov  r0, 0
  strb r0, [r7, GR_AUTO]
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- r0 = target index -> r0 = RES_OK or the reason
gym_can_go:
  push {r4, lr}
  mov  r4, r0
  ldr  r1, =JuliusModeFlag
  ldrb r0, [r1]
  cmp  r0, 0
  beq  @@soma
  mov  r0, RES_JULIUS
  b    @@ret
@@soma:
  ldr  r3, =gym_opts
  ldrb r0, [r3, GO_COUNT]
  cmp  r4, r0
  bcs  @@notarget
  mov  r0, r4
  bl   gym_target
  ldr  r0, [r0, GT_ROOM]
  cmp  r0, 0
  bne  @@target
@@notarget:
  mov  r0, RES_NOTARGET
  b    @@ret
@@target:
  ldr  r1, =GlobalFlags
  ldr  r0, [r1]
  mov  r1, DS_GF_FIGHT
  tst  r0, r1
  beq  @@nofight
  mov  r0, RES_FIGHT
  b    @@ret
@@nofight:
  ldr  r1, =PlayerHP
  mov  r2, 0
  ldrsh r0, [r1, r2]
  cmp  r0, 0
  bgt  @@alive
  mov  r0, RES_DEAD
  b    @@ret
@@alive:
  ldr  r1, =DS_RAM_BOSSCTX
  ldrb r0, [r1, BC_GATES]
  mov  r1, BCG_FORCED | BCG_EVENT
  tst  r0, r1
  bne  @@busy
  ldr  r1, =PlayerInputLocked
  ldrb r0, [r1]
  cmp  r0, 0
  bne  @@busy
  ldr  r1, =MenuState
  ldrb r0, [r1]
  cmp  r0, 1
  bne  @@busy
  ldr  r1, =GYM_WeaponEntity
  ldr  r0, [r1]
  cmp  r0, 0
  bne  @@busy
  mov  r0, RES_OK
  b    @@ret
@@busy:
  mov  r0, RES_BUSY
@@ret:
  pop  {r4}
  pop  {r1}
  bx   r1
  .pool

; ---------------------------------------------------------------- go: r0 = target, r1 = tier code, r2 = ACT_*
; Tier code: 0 early, 1 mid, 2 late, 3 weak, 4 = the target's stage, 0xFF = the build's loadout setting.
; The caller has checked gym_can_go.
gym_go:
  push {r4-r7, lr}
  mov  r4, r0
  mov  r6, r1
  bl   gym_target
  mov  r5, r0                           ; r5 = target entry
  mov  r1, r6
  cmp  r1, 0xFF
  bne  @@explicit
  ldr  r0, =gym_opts
  ldrb r1, [r0, GO_LOADOUT]
  cmp  r1, 0
  beq  @@stage
  sub  r1, 1
  cmp  r1, 3
  bls  @@tier
  b    @@stage
@@explicit:
  cmp  r1, 3
  bls  @@tier
@@stage:
  ldrb r1, [r5, GT_STAGE]
@@tier:
  mov  r6, r1                           ; r6 = tier 0..3
  ldr  r7, =DS_RAM_GYM
  strb r2, [r7, GR_LASTACT]
  strb r4, [r7, GR_LASTTGT]
  strb r6, [r7, GR_LASTTIER]
  mov  r0, r5
  bl   gym_set_flags                    ; first: Fuse's BossLevels derives the level from BossFlags
  mov  r0, r6
  bl   gym_loadout
  bl   gym_refill
  ldr  r1, =DS_RAM_CORE                 ; new epoch: modules drop per-visit state, the weapon module resyncs
  ldrb r0, [r1, CORE_EPOCH]
  add  r0, 1
  strb r0, [r1, CORE_EPOCH]
  mov  r0, r5
  bl   gym_teleport
  ldrh r0, [r7, GR_GOCOUNT]
  add  r0, 1
  strh r0, [r7, GR_GOCOUNT]
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  str  r0, [r7, GR_GOFRAME]
  mov  r0, RES_OK
  strb r0, [r7, GR_LASTRES]
  ldr  r0, =gym_opts
  ldrh r0, [r0, GO_SND_GO]
  bl   gym_sound
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r0 = target entry. BossFlags := (BossFlags & ~GO_ALLBOSS) | mask[stage] | extra, without the target's own bit.
gym_set_flags:
  ldr  r3, =gym_opts
  ldrb r1, [r0, GT_STAGE]
  cmp  r1, 2
  bls  @@stageok
  mov  r1, 2
@@stageok:
  lsl  r1, r1, 1
  add  r1, GO_MASKS
  ldrh r2, [r3, r1]
  ldrh r1, [r0, GT_EXTRA]
  orr  r2, r1
  ldrb r1, [r0, GT_BIT]
  mov  r0, 1
  lsl  r0, r1
  bic  r2, r0
  ldrh r1, [r3, GO_ALLBOSS]
  ldr  r3, =BossFlags
  ldrh r0, [r3]
  bic  r0, r1
  orr  r0, r2
  strh r0, [r3]
  bx   lr
  .pool

; r0 = tier 0..3 (early, mid, late, weak)
gym_loadout:
  push {r4-r5, lr}
  ldr  r4, =gym_opts + GO_LOADOUTS
  lsl  r0, r0, 4
  add  r4, r4, r0                       ; r4 = loadout entry
  ldr  r1, =DS_RAM_GYM
  mov  r0, 0
  strb r0, [r1, GR_LEVELUPS]
  ldrb r0, [r4, GL_LEVEL]
  cmp  r0, 0
  beq  @@nolevel
  ldr  r1, =Init_Player_Stats           ; level 1 base stats, then the XP of the wanted level
  bl   ds_call_r1
  ldr  r0, [r4, GL_XP]
  ldr  r1, =PlayerXP
  str  r0, [r1]
  mov  r5, 100
@@levelup:                              ; the game's own routine, so Fuse's levelexp curve applies
  ldr  r0, =PlayerStruct
  ldr  r1, =GYM_PlayerLevelUp
  bl   ds_call_r1
  cmp  r0, 0
  beq  @@nolevel
  ldr  r1, =DS_RAM_GYM
  ldrb r2, [r1, GR_LEVELUPS]
  add  r2, 1
  strb r2, [r1, GR_LEVELUPS]
  sub  r5, 1
  bne  @@levelup
@@nolevel:
  ldrb r0, [r4, GL_RED]                 ; souls before the gear: EquipInitialItems refreshes stats and the yellow soul
  ldr  r1, =GYM_RedSouls
  ldr  r2, =EquippedRedSoul
  bl   gym_soul
  ldrb r0, [r4, GL_BLUE]
  ldr  r1, =GYM_BlueSouls
  ldr  r2, =EquippedBlueSoul
  bl   gym_soul
  ldrb r0, [r4, GL_YELLOW]
  ldr  r1, =GYM_YellowSouls
  ldr  r2, =EquippedYellowSoul
  bl   gym_soul
  ldrb r0, [r4, GL_ABIL]
  cmp  r0, 0xFF
  beq  @@noabil
  bl   gym_abilities
@@noabil:
  ldrb r1, [r4, GL_ARMOR]
  cmp  r1, 0xFF
  beq  @@noarmor
  ldr  r2, =OwnedArmor
  bl   gym_own
  mov  r0, 0                            ; EquipInitialItems(0 = armor, id)
  ldr  r2, =EquipInitialItems
  bl   ds_call_r2
@@noarmor:
  ldrb r1, [r4, GL_ACC]
  cmp  r1, 0xFE
  beq  @@noacc
  cmp  r1, 0xFF
  beq  @@acc                            ; 0xFF = no accessory
  ldr  r2, =OwnedArmor
  bl   gym_own
@@acc:
  mov  r0, 1                            ; EquipInitialItems(1 = accessory, id)
  ldr  r2, =EquipInitialItems
  bl   ds_call_r2
@@noacc:
  ldrb r1, [r4, GL_WEAPON]
  cmp  r1, 0xFF
  beq  @@noweapon
  ldr  r2, =OwnedWeapons
  bl   gym_own
  mov  r0, 2                            ; EquipInitialItems(2 = weapon, id)
  ldr  r2, =EquipInitialItems
  bl   ds_call_r2
@@noweapon:
  ldr  r1, =GYM_UpdatePlayerStats       ; stats once more (a loadout that keeps every piece of gear)
  bl   ds_call_r1
  pop  {r4-r5}
  pop  {r0}
  bx   r0
  .pool

; r1 = item id, r2 = owned-count table: count := max(count, 1). Keeps r1 and r2.
gym_own:
  ldrb r0, [r2, r1]
  cmp  r0, 0
  bne  @@ret
  mov  r0, 1
  strb r0, [r2, r1]
@@ret:
  bx   lr

; r0 = soul id (0 = none, 0xFF = keep), r1 = ownership nibbles, r2 = equipped byte. Owned count := max(count, 1).
gym_soul:
  cmp  r0, 0xFF
  beq  @@ret
  strb r0, [r2]
  cmp  r0, 0
  beq  @@ret
  sub  r0, 1                            ; nibble index
  lsr  r3, r0, 1
  add  r1, r1, r3
  ldrb r3, [r1]
  lsl  r0, r0, 31                       ; odd nibble index -> high nibble
  bmi  @@high
  mov  r2, 0x0F
  tst  r3, r2
  bne  @@ret
  add  r3, 0x01
  strb r3, [r1]
  b    @@ret
@@high:
  mov  r2, 0xF0
  tst  r3, r2
  bne  @@ret
  add  r3, 0x10
  strb r3, [r1]
@@ret:
  bx   lr

; r0 = ability-soul mask: every soul in the mask owned (count >= 1) and active, every other soul inactive.
gym_abilities:
  push {r4-r5, lr}
  mov  r4, r0
  ldr  r1, =GYM_AbilityEquip
  strb r4, [r1]
  ldr  r5, =GYM_AbilitySouls
  mov  r2, 0
@@loop:
  mov  r0, 1
  lsl  r0, r2
  tst  r0, r4
  beq  @@next
  lsr  r0, r2, 1
  ldrb r1, [r5, r0]
  lsl  r3, r2, 31
  bmi  @@high
  mov  r3, 0x0F
  tst  r1, r3
  bne  @@next
  add  r1, 0x01
  strb r1, [r5, r0]
  b    @@next
@@high:
  mov  r3, 0xF0
  tst  r1, r3
  bne  @@next
  add  r1, 0x10
  strb r1, [r5, r0]
@@next:
  add  r2, 1
  cmp  r2, 6
  blt  @@loop
  pop  {r4-r5}
  pop  {r0}
  bx   r0
  .pool

gym_refill:
  ldr  r1, =PlayerMaxHP
  ldrh r0, [r1]
  ldr  r1, =PlayerHP
  strh r0, [r1]
  ldr  r1, =PlayerMaxMP
  ldrh r0, [r1]
  ldr  r1, =PlayerMP
  strh r0, [r1]
  bx   lr
  .pool

; god mode: refill every frame while alive (a single hit above max HP still kills)
gym_god:
  ldr  r1, =PlayerHP
  mov  r2, 0
  ldrsh r0, [r1, r2]
  cmp  r0, 0
  ble  @@ret
  b    gym_refill
@@ret:
  bx   lr
  .pool

; r0 = target index -> r0 = its entry in gym_opts (clobbers r1)
gym_target:
  lsl  r1, r0, 3
  lsl  r0, r0, 4
  add  r0, r0, r1                       ; index * 24
  ldr  r1, =gym_opts + GO_TARGETS
  add  r0, r0, r1
  bx   lr
  .pool

; r0 = target entry: the vanilla teleport. TeleportPlayer's fields (0x08011F44) are the room, the camera position
; (FUN_0800ECA0 loads the room there) and Soma's screen position (copied to the player's +0x42 / +0x46 by the
; transition at 0x08011BB4), then the state call the vanilla warps make (0x08052E84, 0x080A2410).
gym_teleport:
  push {r4, lr}
  mov  r4, r0
  ldr  r1, =TeleportDestRoom
  ldr  r0, [r4, GT_ROOM]
  str  r0, [r1]
  ldrh r0, [r4, GT_CAMX]
  strh r0, [r1, 4]
  ldrh r0, [r4, GT_CAMY]
  strh r0, [r1, 6]
  ldrh r0, [r4, GT_SX]
  strh r0, [r1, 8]
  ldrh r0, [r4, GT_SY]
  strh r0, [r1, 10]
  ldr  r0, =GYM_MenuBase
  ldr  r1, =GYM_SetTeleportState
  bl   ds_call_r1
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

; r0 = sound id (0 = none). Tail call: PlaySound returns to the caller.
gym_sound:
  cmp  r0, 0
  beq  @@ret
  ldr  r1, =PlaySound
  bx   r1
@@ret:
  bx   lr
  .pool

; r0 = target index: its enemy name as a pickup message
gym_name:
  push {lr}
  bl   gym_target
  ldrb r0, [r0, GT_ENEMY]
  ldr  r3, =gym_opts
  ldrh r2, [r3, GO_NAMEBASE]
  add  r0, r0, r2
  ldr  r1, =GYM_DisplayPickup
  bl   ds_call_r1
  pop  {r0}
  bx   r0
  .pool

; r0 = +1 or -1: select the next available target in that direction, show its name
gym_step:
  push {r4-r6, lr}
  mov  r6, r0
  ldr  r4, =DS_RAM_GYM
  ldr  r5, =gym_opts
  ldrb r2, [r5, GO_COUNT]
  cmp  r2, 0
  beq  @@ret
  ldrb r0, [r4, GR_TARGET]
  mov  r3, r2
@@try:
  add  r0, r0, r6
  bpl  @@nonneg
  add  r0, r0, r2
@@nonneg:
  cmp  r0, r2
  bcc  @@inrange
  sub  r0, r0, r2
@@inrange:
  lsl  r1, r0, 3                        ; entry = gym_opts + GO_TARGETS + index * 24
  add  r1, r1, r5
  lsl  r2, r0, 4
  add  r1, r1, r2
  add  r1, GO_TARGETS
  ldr  r1, [r1, GT_ROOM]
  ldrb r2, [r5, GO_COUNT]
  cmp  r1, 0
  bne  @@found
  sub  r3, 1
  bne  @@try
  b    @@ret
@@found:
  strb r0, [r4, GR_TARGET]
  bl   gym_name
  ldrh r0, [r5, GO_SND_STEP]
  bl   gym_sound
@@ret:
  pop  {r4-r6}
  pop  {r0}
  bx   r0
  .pool

; r0 = HP (0 = the room boss's test HP) -> r0 = RES_*. During a fight, every room entity with the room boss's enemy id
; and more HP than that drops to it.
gym_boss_hp:
  push {r4-r7, lr}
  mov  r7, r0
  ldr  r1, =GlobalFlags
  ldr  r0, [r1]
  mov  r1, DS_GF_FIGHT
  tst  r0, r1
  bne  @@fight
  mov  r0, RES_NOFIGHT
  b    @@ret
@@fight:
  ldr  r1, =DS_RAM_BOSSCTX
  ldrb r6, [r1, BC_BOSSID]
  cmp  r6, 0xFF
  bne  @@boss
  mov  r0, RES_NOBOSS
  b    @@ret
@@boss:
  cmp  r7, 0
  bne  @@scan
  ldr  r3, =gym_opts
  ldrh r7, [r3, GO_DEFHP]
  ldrb r5, [r3, GO_COUNT]
  add  r3, GO_TARGETS
  ldr  r2, =CurrentRoomPtr
  ldr  r2, [r2]
@@find:                                 ; the entry for this enemy id, preferably the one for this room
  cmp  r5, 0
  beq  @@scan
  ldrb r0, [r3, GT_ENEMY]
  cmp  r0, r6
  bne  @@nexttarget
  ldrh r0, [r3, GT_TESTHP]
  cmp  r0, 0
  beq  @@nexttarget
  mov  r7, r0
  ldr  r0, [r3, GT_ROOM]
  cmp  r0, r2
  beq  @@scan
@@nexttarget:
  add  r3, GT_SIZE
  sub  r5, 1
  b    @@find
@@scan:
  ldr  r4, =RoomEntitySlot0
  mov  r5, DS_ROOM_SLOT_COUNT
  mov  r3, 0
@@slot:
  ldr  r0, [r4]
  cmp  r0, 0
  beq  @@nextslot
  mov  r1, ENT_ENEMYID
  ldrb r0, [r4, r1]
  cmp  r0, r6
  bne  @@nextslot
  mov  r1, ENT_HP
  ldrsh r0, [r4, r1]
  cmp  r0, r7
  ble  @@nextslot
  strh r7, [r4, r1]
  add  r3, 1
@@nextslot:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@slot
  ldr  r1, =DS_RAM_GYM
  strb r3, [r1, GR_HPSET]
  mov  r0, RES_OK
  cmp  r3, 0
  bne  @@ret
  mov  r0, RES_NOBOSS
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; every other DiamondSoul hook off / on (core hook-off mask; bit 0 = the gym is never set)
gym_toggle_all:
  push {lr}
  ldr  r1, =DS_RAM_CORE
  ldrh r0, [r1, GYM_CORE_HOOKOFF]
  ldr  r2, =0xFFFE
  cmp  r0, 0
  beq  @@set
  mov  r2, 0
@@set:
  strh r2, [r1, GYM_CORE_HOOKOFF]
  ldr  r1, =DS_RAM_GYM
  mov  r0, 0
  cmp  r2, 0
  beq  @@flag
  mov  r0, 1
@@flag:
  strb r0, [r1, GR_HOOKOFF]
  ldr  r3, =gym_opts
  ldrh r0, [r3, GO_SND_ON]
  cmp  r2, 0
  beq  @@snd
  ldrh r0, [r3, GO_SND_OFF]
@@snd:
  bl   gym_sound
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- the L+R chord
gym_chord:
  push {r4-r7, lr}
  ldr  r7, =DS_RAM_GYM
  ldr  r6, =gym_opts
  ldr  r0, =KeysHeld
  ldrh r4, [r0]                         ; held
  ldrh r5, [r0, 2]                      ; pressed this frame (0x02000016)
  ldr  r1, =KEY_LR
  mov  r0, r4
  and  r0, r1
  cmp  r0, r1
  beq  @@lr
  mov  r0, 0
  strb r0, [r7, GR_HOLD]
  strb r0, [r7, GR_ARMED]
  b    @@ret
@@lr:
  ldrb r0, [r7, GR_HOLD]
  cmp  r0, 0xFF
  beq  @@saturated
  add  r0, 1
  strb r0, [r7, GR_HOLD]
@@saturated:
  ldrb r1, [r7, GR_ARMED]
  cmp  r1, 0
  bne  @@armed
  ldrb r1, [r6, GO_CHORD]
  cmp  r0, r1
  bcc  @@ret
  mov  r0, 1
  strb r0, [r7, GR_ARMED]
  ldrh r0, [r6, GO_SND_ARM]
  bl   gym_sound
  ldrb r0, [r7, GR_TARGET]
  bl   gym_name
  b    @@ret
@@armed:
  mov  r0, KEY_RIGHT
  tst  r5, r0
  beq  @@noright
  mov  r0, 1
  bl   gym_step
@@noright:
  mov  r0, KEY_LEFT
  tst  r5, r0
  beq  @@noleft
  mov  r0, 0
  sub  r0, 1
  bl   gym_step
@@noleft:
  mov  r0, KEY_DOWN
  tst  r5, r0
  beq  @@nodown
  ldrb r0, [r7, GR_TARGET]
  bl   gym_can_go
  cmp  r0, RES_OK
  bne  @@refused
  ldrb r0, [r7, GR_TARGET]
  mov  r1, 0xFF
  mov  r2, ACT_CHORD
  bl   gym_go
  b    @@ret                            ; teleporting: the other keys wait for the next room
@@refused:
  strb r0, [r7, GR_LASTRES]
  ldrh r0, [r6, GO_SND_NO]
  bl   gym_sound
  b    @@ret
@@nodown:
  mov  r0, KEY_UP
  tst  r5, r0
  beq  @@noup
  mov  r0, ACT_BOSSHP
  strb r0, [r7, GR_LASTACT]
  mov  r0, 0
  bl   gym_boss_hp
  strb r0, [r7, GR_LASTRES]
  ldrh r1, [r6, GO_SND_STEP]
  cmp  r0, RES_OK
  beq  @@hpsound
  ldrh r1, [r6, GO_SND_NO]
@@hpsound:
  mov  r0, r1
  bl   gym_sound
@@noup:
  mov  r0, KEY_A
  tst  r5, r0
  beq  @@noa
  mov  r0, ACT_REFILL
  strb r0, [r7, GR_LASTACT]
  bl   gym_refill
  ldrh r0, [r6, GO_SND_STEP]
  bl   gym_sound
@@noa:
  mov  r0, KEY_B
  tst  r5, r0
  beq  @@ret
  mov  r0, ACT_TOGGLE
  strb r0, [r7, GR_LASTACT]
  bl   gym_toggle_all
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- mailbox (0x0203F0F0), one command per frame
; 1 gym (arg0 target, arg1 tier code)   2 bossHp (arg1 HP, 0 = test HP)   3 toggle (arg0 0 = all, else hook index)
; 4 dvdSpeed (arg2)   5 fakeKill   6 god (arg0)   7 refill   8 bossFlags (arg1, then epoch bump)
; 9 warp (arg0 target; teleport only)
gym_mailbox:
  push {r4-r7, lr}
  ldr  r7, =DS_RAM_GYM + GR_MAILBOX
  ldrb r4, [r7, MB_CMD]
  cmp  r4, 0
  beq  @@ret
  ldrb r5, [r7, MB_ARG0]
  ldrh r6, [r7, MB_ARG1]
  cmp  r4, 1
  beq  @@gym
  cmp  r4, 2
  beq  @@bosshp
  cmp  r4, 3
  beq  @@toggle
  cmp  r4, 4
  beq  @@dvd
  cmp  r4, 5
  beq  @@fakekill
  cmp  r4, 6
  beq  @@god
  cmp  r4, 7
  beq  @@refill
  cmp  r4, 8
  beq  @@flags
  cmp  r4, 9
  beq  @@warp
  mov  r0, RES_UNKNOWN
  b    @@result
@@gym:
  ldr  r0, =0xFF
  cmp  r6, r0
  beq  @@tierok
  cmp  r6, 4
  bls  @@tierok
  mov  r0, RES_BADARG
  b    @@result
@@tierok:
  mov  r0, r5
  bl   gym_can_go
  cmp  r0, RES_OK
  bne  @@result
  mov  r0, r5
  mov  r1, r6
  mov  r2, ACT_MAIL
  bl   gym_go
  mov  r0, RES_OK
  b    @@result
@@bosshp:
  mov  r0, r6
  bl   gym_boss_hp
  b    @@result
@@toggle:
  cmp  r5, 0
  bne  @@onehook
  bl   gym_toggle_all
  mov  r0, RES_OK
  b    @@result
@@onehook:
  cmp  r5, 16
  bcc  @@hookok
  mov  r0, RES_BADARG
  b    @@result
@@hookok:
  ldr  r1, =DS_RAM_CORE
  ldrh r0, [r1, GYM_CORE_HOOKOFF]
  mov  r2, 1
  lsl  r2, r5
  eor  r0, r2
  mov  r2, 1
  bic  r0, r2
  strh r0, [r1, GYM_CORE_HOOKOFF]
  mov  r0, RES_OK
  b    @@result
@@dvd:
  ldr  r0, [r7, MB_ARG2]
  ldr  r1, =DS_RAM_GYM
  str  r0, [r1, GR_DVDSPEED]
  mov  r0, RES_OK
  b    @@result
@@fakekill:
  ldr  r1, =DS_RAM_GYM + GR_FAKEKILL
  ldrb r0, [r1]
  add  r0, 1
  strb r0, [r1]
  mov  r0, RES_OK
  b    @@result
@@god:
  ldr  r1, =DS_RAM_GYM
  strb r5, [r1, GR_GOD]
  mov  r0, RES_OK
  b    @@result
@@refill:
  bl   gym_refill
  mov  r0, RES_OK
  b    @@result
@@flags:
  ldr  r1, =BossFlags
  strh r6, [r1]
  ldr  r1, =DS_RAM_CORE
  ldrb r0, [r1, CORE_EPOCH]
  add  r0, 1
  strb r0, [r1, CORE_EPOCH]
  mov  r0, RES_OK
  b    @@result
@@warp:
  mov  r0, r5
  bl   gym_can_go
  cmp  r0, RES_OK
  bne  @@result
  mov  r0, r5
  bl   gym_target
  bl   gym_teleport
  mov  r0, RES_OK
@@result:
  strb r4, [r7, MB_RCMD]
  strb r0, [r7, MB_RES]
  ldr  r1, =DS_RAM_GYM
  strb r0, [r1, GR_LASTRES]
  ldr  r1, =DS_RAM_GYM + GR_STATUS
  strb r0, [r1]
  ldrh r1, [r7, MB_SEQ]
  add  r1, 1
  strh r1, [r7, MB_SEQ]
  ldr  r1, =FrameCounter
  ldr  r1, [r1]
  str  r1, [r7, MB_FRAME]
  mov  r0, 0
  strb r0, [r7, MB_CMD]                 ; consumed (last)
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

gym_end:
.endarea
.close
