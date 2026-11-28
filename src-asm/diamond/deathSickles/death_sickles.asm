; death_sickles.asm - DiamondSoul module "deathSickles": Hard-mode Death (armips v0.11.0, Thumb). Our own work.
;
; Death's first form (state 1, FUN_080BE608) counts its own +0x0D up once per frame and spawns a homing sickle
; (GetRoomEntitySlot(0x080BDAF1), 0x080BE946) whenever (counter & mask) == 0. The mask is chosen by the hard-mode
; nibble of GameMode 0x020000A1: movs r0,#0x7F at 0x080BE92E on normal (one sickle per 128 frames), movs r0,#0x3F at
; 0x080BE93C in hard mode (one per 64 frames). docs/DIAMONDSOUL-DESIGN.md 3.1, docs/re/diamond/bosses.md 6.
;
; The engine (src/engines/diamond/mods/deathSickles.ts) rewrites only the imm8 field of these two instructions:
;   Hard    normal 0x3F, hard-mode site unchanged (0x3F)      one sickle per 64 frames
;   Harder  normal 0x1F, hard-mode site 0x1F                  one per 32 frames
;   Hardest normal 0x0F, hard-mode site 0x0F                  one per 16 frames
; (the hard-mode immediate is min(option, 0x3F), so a hard-mode file never gets easier). This file only declares
; the vanilla instructions the engine checks before it writes those sites; nothing is copied from the ROM.

.create OUT_EXPECT_DEATHMASKNORMAL, DS_SITE_DEATHMASKNORMAL
  mov  r0, 0x7F                         ; normal difficulty: one sickle per 128 frames
.close

.create OUT_EXPECT_DEATHMASKHARD, DS_SITE_DEATHMASKHARD
  mov  r0, 0x3F                         ; hard mode: one sickle per 64 frames
.close
