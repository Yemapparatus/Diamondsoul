; boss_death_sickles_testrom.asm - TEST ROM for the DiamondSoul mod "Hard mode Death (extra mini scythes)".
; PROTOTYPE for human play-testing (docs/re/diamond/bosses.md, section "Death"). Not the engine integration.
;
; What it changes (2 + 2 bytes, no new code):
;   Death's state-1 routine FUN_080BE608 increments the u8 counter +0x0D every frame and spawns one small sickle
;   (GetRoomEntitySlot(0x080BDAF1) at 0x080BE946) whenever (counter & mask) == 0. The mask is an immediate:
;     0x080BE92E  movs r0,#0x7F   normal mode  -> one sickle every 128 frames
;     0x080BE93C  movs r0,#0x3F   hard mode    -> one sickle every  64 frames   (GameMode 0x020000A1 high nibble)
;   VERIFIED by disassembly of the clean USA ROM (CRC32 35536183). This file rewrites the two immediates.
;
;   armips boss_death_sickles_testrom.asm -strequ DS_IN <in.gba> -strequ DS_OUT <out.gba>
;          -equ DEATH_MASK_NORMAL 0x3F -equ DEATH_MASK_HARD 0x3F
;
;   DEATH_MASK_NORMAL  0x7F vanilla, 0x3F = vanilla hard mode ("Hard"), 0x1F = every 32 frames ("Harder"),
;                      0x0F = every 16 frames ("Hardest", untested). Use 2^n - 1 for an even period.
;   DEATH_MASK_HARD    the same for a hard-mode save file; keep it <= 0x3F (never easier than vanilla hard).
;
; Input: any AoS (USA) ROM the pipeline produced (clean, Fuse, Fuse+QoL). Neither Fuse nor the QoL writes
; 0x080BE900-0x080BE960 (docs/re/diamond/taken-hooks.json candidate "deathHardModeMask"). The input is only read;
; keep DS_OUT outside the repository (scratchpad) and short (armips v0.11.0 cannot create long paths).

.gba
.thumb
.erroronwarning on

.if DEATH_MASK_NORMAL > 0xFF || DEATH_MASK_HARD > 0xFF
.error "masks are 8-bit immediates"
.endif

; refuse to patch anything that is not the vanilla instruction pair (protects against relinked or foreign ROMs)
.if readu16(DS_IN, 0x0BE92E) != 0x207F
.error "0x080BE92E is not 'movs r0,#0x7F' - not a vanilla-compatible AoS (USA) code layout"
.endif
.if readu16(DS_IN, 0x0BE93C) != 0x203F
.error "0x080BE93C is not 'movs r0,#0x3F' - not a vanilla-compatible AoS (USA) code layout"
.endif

.open DS_IN, DS_OUT, 0x08000000

.org 0x080BE92E
    .halfword 0x2000 | DEATH_MASK_NORMAL   ; movs r0,#mask - normal-mode sickle period mask (vanilla 0x7F)

.org 0x080BE93C
    .halfword 0x2000 | DEATH_MASK_HARD     ; movs r0,#mask - hard-mode sickle period mask (vanilla 0x3F)

.close
