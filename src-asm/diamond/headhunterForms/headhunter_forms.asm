; headhunter_forms.asm - DiamondSoul "Headhunter: all forms at once" (armips v0.11.0, Thumb). Our own work. EXPERIMENTAL.
; Design: docs/DIAMONDSOUL-DESIGN.md 3.17, research docs/re/diamond/bosses.md 5.4; user guide docs/DIAMONDSOUL.md
; "Headhunter: all forms at once". Engine side: src/engines/diamond/mods/headhunterForms.ts (option block, checks,
; spoiler).
;
; Headhunter fights in three forms (entity +0x18): 1 the lady, 2 the flying hag, 3 the lizard. When a form's HP runs
; out her damage handler (FUN_08083AC4) refills it from the enemy table and starts the next form (form 1: state 0,
; substate 6; form 2: substate 20); only form 3 dies (state 2, with EnemyCheckDrops = her EXP). This module puts one
; Headhunter in each form into the room at once, each with a single bar. No frame hook: everything runs from four
; vanilla sites (a BL each to a trampoline in the French string block):
;   * her intro's end (0x08081FD8, her AI's substate 0 when the intro function reports done: "movs r0,#1; strb
;     r0,[r7,#0x18]" = form 1): the original starts the fight as usual and two copies are made at once with ds_spawn
;     (uid 0x3D in form 3, uid 0x3E in form 2, var A 1 like the room's record) at the first spots of HFO_SPOTS that are
;     at least HFO_CLEAR from Soma. Each copy gets intro step 4 (no second walk-in or input lock), her share of the HP
;     (HFO_FORMHP; the original is cut to it too) and starts the change into her form the way the damage handler
;     starts it (same state, substate, animation, sound and hard-mode attack bonus), so she turns into it at once.
;     Her create also builds her three head helpers (update 0x08083FD1, one per form): the helper of form n waits
;     until her form is n, then runs once and at its end bumps her substate (form 1: 1 -> 2 after the intro; form 2:
;     the wait in substate 9 -> 10; form 3: the wait in substate 23 -> 24) and deletes itself. A copy started past a
;     form keeps that form's helper, which then fires at the wrong time (seen in the emulator: the form-1 helper of
;     the hag ended her wait in substate 9 early, her own form-2 helper then pushed her from 12 into the empty
;     substate 13: frozen for good). So the helpers of the forms a copy skips are deleted right after her create
;     (DeleteEntity, as a helper deletes itself), and only her own form's helper runs, at the time it runs in the game.
;     Graphics and the four room palettes are the same (pointer, sub) pairs as the original's: shared. Not in Julius
;     mode (as Double Headhunter); a refused copy is not retried (the room has 46 slots and the fight uses about 25);
;   * the end of a bar (0x08083AE2, the damage handler loading her form once her HP is <= 0: "movs r0,#0x18; ldrsb
;     r0,[r4,r0]"): while this fight has a copy, every Headhunter dies at the end of her first bar. The last one up
;     takes the vanilla form-3 path (her EXP); one that dies while another is still up skips EnemyCheckDrops (no EXP)
;     and goes on with the death path right after it (0x08083BA6). Without a copy (none placed, Julius mode) her
;     forms are vanilla;
;   * Create_BossOrb 0x080D6EFA and SpawnSoulForBoss 0x080D730A (the sites and trampolines of Double Headhunter's
;     gate; the two mods are never on together): for her flag bit (4) the reward is held back while another
;     Headhunter is alive or still dying before her own reward point, so the orb, the soul, BossFlags, the doors, the
;     QoL gear reset and Fuse's BossLevels all come with the last death. A held-back death also puts back the two room
;     changes her death code made (BG2, the shelf of heads, and her "defeated" event bit) as they were when the
;     copies came.
;   * GRAPHICS (the unit multiplexer; 2026-11-07, the site owner's play-test: "phase 2 has messed up graphics", and
;     the owner's choice of flicker over fewer forms). Her graphics 0x08118F00 are PAGED (gfx entry 03 04 04 02: four
;     LZ77 pages of 8 KiB, two resident): one VRAM slot (slots 4-11 in her fight) of two sub-slots; sub-slot 0 always
;     holds page 0, sub-slot 1 swaps pages 1-3, and every sprite in animation mode 2 queues the page its new frame
;     needs into sub-slot 1 when its frame changes (FUN_0803EEFC, its BL to FUN_0803AA20 at 0x0803EFE2). Measured in
;     the emulator: the lady draws from page 0 (and page 3 in some attacks), the hag and everything she throws from
;     page 1, the lizard and her projectiles from page 2, the helpers from page 0; with all three up two different
;     swap pages are wanted in 91 % of the frames, and OBJ VRAM has no room for another page (slots 0-3 hold the
;     common particle sheet, 14-15 more shared graphics, only 12-13 are free). A page is 4 UNITS of 2 KiB (VRAM mode 1:
;     2D OBJ tiles, a unit = the page's pixel rows 32u..32u+31, 16 x 4 tiles; a frame part's rows are its bytes +5 (y)
;     and +7 (height)), and most frames draw from one or two of them. So, as Death phase 2 double and Second Julius do
;     per page but here per unit: every sprite drawn from her slot draws through hhf_draw instead of GenericSpriteDraw
;     (entity +0x04; the three bodies set at her intro's end, every other one by the frame's scan, from its second
;     frame on). hhf_draw's first call of a frame (hhf_decide) decides which page each unit of sub-slot 1 holds at the
;     next VBlank and queues the 2 KiB of each unit that changes (hhf_load_unit, the game's VBlank copy list): first
;     the units of sprites drawn already this frame through the game's own draw (new ones); then the units the wrapped
;     sprites' draws noted in the frame before (cheap: the scan parses no frame but a new sprite's), page by page; when
;     two pages want one unit the pages take turns frame by frame (a 30 Hz flicker of just those sprites instead of
;     garbled tiles; a unit no page wants keeps what it holds). A wrapped sprite drawn from a unit that holds another
;     page is not drawn this frame; page 0 sprites (the lady, the helpers) are always drawn. The game's own whole-page
;     loads of her slot (8 KiB each; the cost of the first, page-wise version: about 100 more lag frames in 1200) are
;     held back while the multiplexer runs (site hhfPage 0x0803EFE2), and her record's page byte of sub-slot 1 is kept
;     at 0xFF meanwhile, so once the multiplexer stops the game loads the whole page again. Hitboxes, damage and
;     timing are untouched. Only in a fight of this module (a copy placed); a vanilla fight never wraps anything.
; The game's RNG is never used for a decision of this module.

; ---------------------------------------------------------------- vanilla (checked against the clean USA ROM)
HH_ID             equ 0x6A
HH_BIT            equ 4                     ; BossFlags bit of Headhunter (0x0010)
HH_DYING          equ 2                     ; her death state (FUN_08083860); substate 4 = past the reward point
HH_REWARDED       equ 4
HH_FORM           equ 0x18                  ; s8 her form: 1, 2, 3
HH_INTROSTEP      equ 0x14                  ; s8 step of her intro (FUN_08082EA0); 4 = done
HH_ATK            equ 0x3C                  ; u8 her attack (InitializeEnemyFromDNA: enemy table +0x13)
HH_FLAGS58        equ 0x58                  ; bit 0x40 = facing (the side her head flies to)
HH_SUB_TO2        equ 6                     ; substate the damage handler sets at the end of form 1
HH_SUB_TO3        equ 20                    ; ... at the end of form 2
HH_ANIM_TO2       equ 0x19                  ; animation the damage handler starts at the end of form 1
HH_SND_TO2        equ 0x1C5
HH_SND_TO3        equ 0x1D3
HH_HARD_ATK       equ 20                    ; attack bonus of a new form while [0x020004CC] & 3
.definelabel HH_DispCntMirror, 0x03002CB0   ; u16 DISPCNT mirror: her death flickers bit 10 (BG2) and clears it
.definelabel HH_EventBits,     0x02000348   ; u32: her death sets bit 18 (0x080839D0-0x080839DE)
.definelabel HH_FormFlags,     0x020004CC   ; u8: & 3 = her damage handler adds HH_HARD_ATK to a new form's attack
.definelabel HH_DeathNoExp,    0x08083BA7   ; the damage handler's death path right after EnemyCheckDrops
.definelabel HH_ChangeAnim,    0x0803F2C9   ; EntityChangeAnimation(entity, animation, 2, 0)
.definelabel HH_SpriteAnimate, 0x0803F17D   ; SpriteAnimate(entity)
.definelabel HH_HeadOff,       0x08084761   ; FUN_08084760(entity, vx, vy, kind): her head flies off (a particle)
.definelabel HH_SpriteDraw,    0x0803B9D1   ; GenericSpriteDraw(entity): the draw callback (+0x04) of her sprites
.definelabel HH_SlotPage,      0x0803B841   ; FUN_0803B840(vslot, sub): the page sub-slot `sub` of a paged slot holds
.definelabel HH_QueuePage,     0x0803AA21   ; FUN_0803AA20(vslot, sub, page, 1): queue that page into the sub-slot for
                                            ; the VBlank and note it as held
.definelabel HH_UnitTile,      0x0803D8B5   ; FUN_0803D8B4(unit) -> the first OBJ tile of a VRAM unit (all VRAM modes)
.definelabel HH_QueueCopy,     0x080016D1   ; FUN_080016D0(bytes, src, dst): a copy for the VBlank's copy list (as
                                            ; FUN_0803A8C8 queues a page: 4 copies a unit)
.definelabel HH_GfxEntry,      0x08118F00   ; her paged graphics
HH_GFXREC         equ 0xFEC4                ; RAM base + 0xFEC4: 16 gfx records of 20 bytes (FUN_0803AA20's list)
HH_GFXRECS        equ 16
HH_REC_VSLOT      equ 0x04                  ; u32 the VRAM slot (-1: free)
HH_REC_KIND       equ 0x08                  ; u8  2: pages from the cache table below, 1: from the gfx entry, 0: none
HH_REC_UNITS      equ 0x0A                  ; u8  units a sub-slot
HH_REC_PAGE1      equ 0x0D                  ; u8  the page sub-slot 1 holds (FUN_0803B840(vslot, 1))
HH_REC_ENTRY      equ 0x10                  ; u32 the gfx entry
HH_PAGECACHE      equ 0x25468               ; RAM base + 0x25468: +4 + 4 * page = the unpacked page (u8 0, 3 bytes, tiles)
HH_VRAMMODE       equ 0x12FEC               ; RAM base + 0x12FEC: u16, bit 1 = 0x400-byte rows (else 0x200)
HH_VRAM_OBJ       equ 0x06010000
HH_SPR_INDEX      equ 0x64                  ; u8 entity: its sprite record (16 bytes at RAM base + 0x10170 + 16 * index)
HH_SPR_FRAME      equ 0x65                  ; u8 entity: its sprite frame
HH_SPR_VSLOT      equ 0x10178               ; sprite record +8: the VRAM slot
HH_SPR_DATA       equ 0x1017C               ; sprite record +0xC: sprite data (u16 frames, u32 frame table at +4, 16 B per
                                            ; frame: +5 parts, +0x0C parts of 12 B, +9 the part's page)
HH_HIDDEN58       equ 0x20                  ; entity +0x58 bit 5: not drawn (her death flicker toggles it)
HH_SWAP_SUB       equ 1                     ; the sub-slot that swaps pages
HHF_SCAN_SLOTS    equ 0xCF - 0x1B + 1       ; room slots 0x1B..0x48 and particle slots 0x49..0xCF (contiguous)
.definelabel HH_HelperUpdate,  0x08083FD1   ; her three head helpers (built by her create; +0x14 her, +0x20 type)
HH_HELPER_PARENT  equ 0x14                  ; u32 the Headhunter a helper belongs to
HH_HELPER_TYPE    equ 0x20                  ; s8 0, 1, 2: the helper of form 1, 2, 3 (it waits until her form is
                                            ;    type + 1, runs once, bumps her substate at its end, deletes itself)
HH_HEAD_VX        equ 0x000E0000            ; facing right (+0x58 & 0x40); else -HH_HEAD_VX
HH_HEAD_VY        equ 0xFFD70000
HH_BG2            equ 0x0400
HH_EVENTBIT       equ 0x00040000
ENT_UIDOFF        equ 0x37
ENT_SCREENX       equ 0x42
HHF_UID2          equ SPAWN_UID_DOUBLE      ; 0x3E: the form-2 copy
HHF_REC2          equ 0x18                  ; its spawn record in DS_RAM_CORE_2 (Double Headhunter's; never on together)
HHF_UID3          equ SPAWN_UID_JULIUS      ; 0x3D: the form-3 copy
HHF_REC3          equ 0x0C                  ; its spawn record in DS_RAM_CORE_2 (Second Julius's: Julius's room only)

; ---------------------------------------------------------------- vanilla sites (vanilla, then the patch)
.create OUT_EXPECT_HHFINTRO, DS_SITE_HHFINTRO
  mov  r0, 1                            ; her AI, substate 0, after her intro reported done: form 1
  strb r0, [r7, HH_FORM]
.close
.create OUT_EXPECT_HHFBAR, DS_SITE_HHFBAR
  mov  r0, HH_FORM                      ; her damage handler, HP <= 0: which form ran out
  ldrsb r0, [r4, r0]
.close
.create OUT_EXPECT_HHFPAGE, DS_SITE_HHFPAGE
  bl   0x0803AA20                       ; FUN_0803EEFC: queue the page a sprite's new frame needs into sub-slot 1
.close
.create OUT_EXPECT_CREATEBOSSORB, DS_SITE_CREATEBOSSORB
  mov  r7, r10                          ; Create_BossOrb, after push {r4-r7, lr}
  mov  r6, r9
.close
.create OUT_EXPECT_SPAWNSOULFORBOSS, DS_SITE_SPAWNSOULFORBOSS
  sub  sp, 4                            ; SpawnSoulForBoss, after push {r4-r7, lr}
  add  r7, r3, 0                        ; movs r7, r3 (encoded as adds #0)
.close

.create OUT_HHF_INTROCALL, DS_SITE_HHFINTRO
  bl   DS_TRAMP_HHFINTRO
.close
.create OUT_HHF_BARCALL, DS_SITE_HHFBAR
  bl   DS_TRAMP_HHFBAR
.close
.create OUT_HHF_PAGECALL, DS_SITE_HHFPAGE
  bl   DS_TRAMP_HHFPAGE
.close
.create OUT_HHF_ORBCALL, DS_SITE_CREATEBOSSORB
  bl   DS_TRAMP_ORB
.close
.create OUT_HHF_SOULCALL, DS_SITE_SPAWNSOULFORBOSS
  bl   DS_TRAMP_SOUL
.close

.create OUT_HHF_INTROTRAMP, DS_TRAMP_HHFINTRO
  ldr  r3, [r15, 0]                     ; r2/r3 are dead at the site (set again before any use)
  bx   r3
  .word hhf_intro | 1
.close
.create OUT_HHF_BARTRAMP, DS_TRAMP_HHFBAR
  ldr  r3, [r15, 0]                     ; r1-r3 are dead at the site (the handler's arguments are used up)
  bx   r3
  .word hhf_bar | 1
.close
.create OUT_HHF_PAGETRAMP, DS_TRAMP_HHFPAGE
  ldr  r3, [r15, 0]                     ; r3 is the constant 1 at the site (FUN_0803AA20's 4th argument): hhf_queue
  bx   r3                               ; sets it again
  .word hhf_queue | 1
.close
.create OUT_HHF_ORBTRAMP, DS_TRAMP_ORB
  ldr  r4, [r15, 0]                     ; r4: pushed by Create_BossOrb just before the call, set again after it
  bx   r4
  .word hhf_orb_gate | 1
.close
.create OUT_HHF_SOULTRAMP, DS_TRAMP_SOUL
  ldr  r4, [r15, 0]                     ; r4: pushed by SpawnSoulForBoss just before the call, set again after it
  bx   r4
  .word hhf_soul_gate | 1
.close

; ---------------------------------------------------------------- option block hhf_opts (written by the engine)
HFO_FLAGS         equ 0x00   ; u8  HFF_*
HFO_PCT           equ 0x01   ; u8  each form's share of her HP (for the spoiler and the harness; HFO_FORMHP is used)
HFO_FORMHP        equ 0x02   ; u16 each Headhunter's HP
HFO_MAXHP         equ 0x04   ; u16 her HP in this ROM (enemy table)
HFO_Y             equ 0x06   ; s16 the copies' y (room pixels; her create grounds them)
HFO_UPDATE        equ 0x08   ; u32 Headhunter's update function (enemy table 0x6A, checked by the engine)
HFO_SPOTS         equ 0x0C   ; 4 x s16 the copies' x (room pixels), in order of preference: form 3 takes the first
                             ;     spot clear of Soma, form 2 the next one
HFO_CLEAR         equ 0x14   ; u8  a copy never appears closer to Soma than this (pixels) while a spot allows it
HFO_NSPOTS        equ 0x15   ; u8  spots in HFO_SPOTS
HFO_HOLD          equ 0x16   ; u8  frames a page keeps its turn when two pages want one unit (1: they take turns every
                             ;     frame; each turn copies the units that change, 2 KiB each, at the VBlank)
HFO_SIZE          equ 0x18

HFF_ON            equ 0x01

; ---------------------------------------------------------------- RAM (DS_RAM_HEADHUNTERFORMS, 0x10 bytes)
HFR_STATUS        equ 0x00   ; u8  HFST_*: this fight
HFR_SNAP          equ 0x01   ; u8  HFSN_*: the room's state when the copies came (restored at a held-back death)
HFR_FIGHTS        equ 0x02   ; u8  fights seen
HFR_PLACED        equ 0x03   ; u8  copies placed this fight (0-2)
HFR_COPY2         equ 0x04   ; u32 the form-2 copy (0 = refused)
HFR_COPY3         equ 0x08   ; u32 the form-3 copy (0 = refused)
HFR_BARS          equ 0x0C   ; u8  bars that ended in a death this fight
HFR_NOEXP         equ 0x0D   ; u8  ... of them without EXP (another Headhunter was still up)
HFR_HELD          equ 0x0E   ; u8  reward calls held back (orb and soul count one each)
HFR_PASSED        equ 0x0F   ; u8  Headhunter reward calls let through
HFR_SIZE          equ 0x10

HFST_NONE         equ 0      ; no fight yet
HFST_UP           equ 1      ; both copies placed
HFST_PART         equ 2      ; one copy placed (the other refused)
HFST_VANILLA      equ 3      ; no copy (both refused, or Julius mode): her vanilla forms

HFSN_EVENT        equ 0x01   ; her "defeated" event bit (EventFlags+8 bit 18) was set
HFSN_BG2          equ 0x02   ; BG2 (the shelf of heads; DISPCNT mirror bit 10) was on
HFSN_VALID        equ 0x80

; ---------------------------------------------------------------- RAM 2 (DS_RAM_HEADHUNTERFORMS_1, 0x20 bytes): multiplexer
; A unit mask has bit 4p+u for unit u (0-3) of swap page p (1-3).
HFM_FRAME         equ 0x00   ; u32 FrameCounter of the last decision (one decision per frame)
HFM_ON            equ 0x04   ; u8  1: the last decision filtered (0: the multiplexer is off, or the harness switch)
HFM_VSLOT         equ 0x05   ; u8  her VRAM slot this fight (0xFF: the multiplexer is off: no fight of this module)
HFM_TURN          equ 0x06   ; u8  the page that went first at the last conflict (they take turns)
HFM_OFF           equ 0x07   ; u8  harness switch, written only by the emulator scripts: non-zero = no filtering
HFM_CONFLICTS     equ 0x08   ; u16 frames with a unit two pages wanted (they took turns)
HFM_HIDDEN        equ 0x0A   ; u16 draws skipped (a wrapped sprite drawn from a unit that holds another page)
HFM_LOADS         equ 0x0C   ; u16 unit copies (2 KiB) queued by the multiplexer
HFM_WRAPS         equ 0x0E   ; u16 draw callbacks switched to hhf_draw
HFM_ACC           equ 0x10   ; u16 unit mask the wrapped sprites drew (or were held back for) in this frame: the next
                             ;     frame's decision (one frame late: a sprite whose frame just needs another unit is
                             ;     held back one frame, never drawn from the wrong tiles)
HFM_HOLDS         equ 0x12   ; u16 unit mask of what sub-slot 1 holds at the next VBlank (the draws' test)
HFM_UNIT          equ 0x14   ; 4 x u8 the page each unit of sub-slot 1 holds at the next VBlank (0xFF: not known)
HFM_REC           equ 0x18   ; u32 her slot's gfx record (HH_GFXREC)
HFM_HELD          equ 0x1C   ; u8  further frames the page of the last turn keeps it (HFO_HOLD)
HFM_GAME          equ 0x1E   ; u16 whole-page loads of her slot the game made while the multiplexer did not run
HFM_SIZE          equ 0x20

.if HFR_SIZE > DS_RAM_HEADHUNTERFORMS_SIZE
  .error "headhunterForms RAM block too small"
.endif
.if HFM_SIZE > DS_RAM_HEADHUNTERFORMS_1_SIZE
  .error "headhunterForms multiplexer RAM block too small"
.endif

; ================================================================ module slot
.create OUT_HEADHUNTERFORMS_CODE, DS_SLOT_HEADHUNTERFORMS
.area DS_SLOT_HEADHUNTERFORMS_SIZE

.align 4
hhf_opts:
  .byte 0                               ; +0x00 flags (engine)
  .byte 100                             ; +0x01 HP % (engine; the registry default)
  .halfword 0                           ; +0x02 each one's HP (engine)
  .halfword 0                           ; +0x04 her HP (engine)
  .halfword 192                         ; +0x06 y
  .word 0                               ; +0x08 her update (engine, from the ROM)
  .halfword 368, 208, 144, 272          ; +0x0C spots (64 px or more apart: two are always clear of Soma)
  .byte 64                              ; +0x14 clearance
  .byte 4                               ; +0x15 spots
  .byte 1                               ; +0x16 hold (engine)
  .byte 0                               ; +0x17
hhf_opts_end:

; ---------------------------------------------------------------- her intro is over (the original starts the fight)
; Entered by the BL at 0x08081FD8 through the trampoline; r7 = Headhunter. Her AI keeps r4-r6, r8 and r9 live:
; preserved (vanilla calls keep r8-r11). Returns to the site, whose next instructions set r0-r3 again.
hhf_intro:
  push {r4-r7, lr}
  mov  r0, 1                            ; the two instructions the BL replaced
  strb r0, [r7, HH_FORM]
  ldr  r4, =hhf_opts
  ldrb r0, [r4, HFO_FLAGS]
  lsl  r0, r0, 31                       ; HFF_ON
  bpl  @@ret
  mov  r1, ENT_UIDOFF
  ldrb r0, [r7, r1]
  cmp  r0, HHF_UID2                     ; one of ours (never: the copies start past substate 0)
  beq  @@ret
  cmp  r0, HHF_UID3
  beq  @@ret
  ldr  r5, =DS_RAM_HEADHUNTERFORMS      ; a new fight
  ldr  r1, =DS_RAM_HEADHUNTERFORMS_1    ; the multiplexer stays off unless a copy comes
  mov  r0, 0xFF
  strb r0, [r1, HFM_VSLOT]
  mov  r0, 0
  strb r0, [r1, HFM_ON]
  str  r0, [r5, HFR_COPY2]
  str  r0, [r5, HFR_COPY3]
  str  r0, [r5, HFR_BARS]               ; bars, no-EXP deaths, held, passed
  strb r0, [r5, HFR_PLACED]
  mov  r0, HFST_VANILLA
  strb r0, [r5, HFR_STATUS]
  ldrb r0, [r5, HFR_FIGHTS]
  add  r0, 1
  strb r0, [r5, HFR_FIGHTS]
  ldr  r1, =JuliusModeFlag
  ldrb r0, [r1]
  cmp  r0, 0
  bne  @@ret                            ; Julius mode: her vanilla forms
  bl   hhf_snapshot
  ldrh r1, [r4, HFO_FORMHP]             ; the original keeps one bar of her share too
  mov  r2, ENT_HP
  ldrsh r0, [r7, r2]
  cmp  r0, r1
  ble  @@hpok
  strh r1, [r7, r2]
@@hpok:
  ldr  r0, =PlayerEntity                ; r6 = Soma's room x
  mov  r1, ENT_SCREENX
  ldrsh r0, [r0, r1]
  ldr  r1, =CamX
  ldrh r1, [r1]
  add  r6, r0, r1
  mov  r0, 0                            ; form 3 at the first spot clear of Soma
  bl   hhf_pick
  push {r0}
  mov  r0, r1
  mov  r1, HHF_UID3
  mov  r2, 2
  bl   hhf_spawn
  str  r0, [r5, HFR_COPY3]
  pop  {r0}
  add  r0, 1                            ; form 2 at the next one
  bl   hhf_pick
  mov  r0, r1
  mov  r1, HHF_UID2
  mov  r2, 1
  bl   hhf_spawn
  str  r0, [r5, HFR_COPY2]
  ldrb r0, [r5, HFR_PLACED]
  mov  r1, HFST_UP
  cmp  r0, 2
  beq  @@status
  mov  r1, HFST_PART
  cmp  r0, 1
  beq  @@status
  mov  r1, HFST_VANILLA
@@status:
  strb r1, [r5, HFR_STATUS]
  cmp  r1, HFST_VANILLA
  beq  @@ret
  bl   hhf_mux_start
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r5 = RAM, r7 = the original: the unit multiplexer for this fight (GRAPHICS): her VRAM slot and its gfx record, the
; three bodies drawn through hhf_draw. Keeps r4-r7.
hhf_mux_start:
  push {r4, r6, lr}
  ldr  r4, =DS_RAM_HEADHUNTERFORMS_1
  mov  r0, 0
  str  r0, [r4, HFM_FRAME]
  str  r0, [r4, HFM_CONFLICTS]          ; conflicts, hidden
  str  r0, [r4, HFM_LOADS]              ; loads, wraps
  str  r0, [r4, HFM_ACC]                ; acc, holds
  str  r0, [r4, HFM_REC]
  str  r0, [r4, HFM_HELD]               ; held, game loads
  strb r0, [r4, HFM_ON]
  strb r0, [r4, HFM_TURN]
  mov  r0, r7
  bl   hhf_need                         ; r0 = her VRAM slot
  cmp  r0, 0xFF
  bcs  @@ret                            ; no sprite record: the multiplexer stays off
  mov  r6, r0
  ldr  r1, =RamBasePtr                  ; her slot's gfx record (her paged graphics; else the multiplexer stays off)
  ldr  r1, [r1]
  ldr  r2, =HH_GFXREC
  add  r1, r1, r2
  mov  r2, HH_GFXRECS
@@rec:
  ldr  r3, [r1, HH_REC_VSLOT]
  cmp  r3, r6
  bne  @@nextrec
  ldr  r3, [r1, HH_REC_ENTRY]
  ldr  r0, =HH_GfxEntry
  cmp  r3, r0
  beq  @@found
@@nextrec:
  add  r1, 20
  sub  r2, 1
  bne  @@rec
  b    @@ret
@@found:
  str  r1, [r4, HFM_REC]
  ldrb r0, [r1, HH_REC_PAGE1]           ; the page the game loaded last: all four units hold it
  bl   hhf_fill
  str  r0, [r4, HFM_UNIT]
  strb r6, [r4, HFM_VSLOT]
  mov  r0, r7
  bl   hhf_wrap
  ldr  r0, [r5, HFR_COPY2]
  bl   hhf_wrap
  ldr  r0, [r5, HFR_COPY3]
  bl   hhf_wrap
@@ret:
  pop  {r4, r6}
  pop  {r0}
  bx   r0
  .pool

; r0 = a page -> r0 = it in all four bytes (HFM_UNIT: every unit holds it). Clobbers r2.
hhf_fill:
  lsl  r0, r0, 24
  lsr  r0, r0, 24
  lsl  r2, r0, 8
  orr  r0, r2
  lsl  r2, r0, 16
  orr  r0, r2
  bx   lr

; r0 = an entity (or 0): drawn through hhf_draw from now on when it draws through GenericSpriteDraw. Keeps r4-r7.
hhf_wrap:
  cmp  r0, 0
  beq  @@ret
  ldr  r1, [r0, ENT_DRAW]
  ldr  r2, =HH_SpriteDraw
  cmp  r1, r2
  bne  @@ret
  ldr  r1, =hhf_draw | 1
  str  r1, [r0, ENT_DRAW]
  ldr  r2, =DS_RAM_HEADHUNTERFORMS_1
  ldrh r1, [r2, HFM_WRAPS]
  add  r1, 1
  strh r1, [r2, HFM_WRAPS]
@@ret:
  bx   lr
  .pool

; ---------------------------------------------------------------- the unit multiplexer (GRAPHICS)
; The draw callback (+0x04) of every sprite drawn from her slot in a fight of this module; r0 = the entity. Returns
; GenericSpriteDraw's result, or 1 (as for a sprite it does not draw) when its frame draws from a unit of sub-slot 1
; that holds another page at the next VBlank.
hhf_draw:
  push {r4, r5, lr}
  mov  r4, r0
  bl   hhf_decide                       ; r0 = unit mask sub-slot 1 holds (negative: no filtering)
  cmp  r0, 0
  blt  @@draw
  mov  r5, r0
  mov  r1, HH_FLAGS58
  ldrb r1, [r4, r1]
  mov  r2, HH_HIDDEN58
  tst  r1, r2
  bne  @@draw                           ; not drawn anyway (its draw sees the bit)
  mov  r0, r4
  bl   hhf_need                         ; r0 = VRAM slot, r1 = unit mask of its frame
  ldr  r2, =DS_RAM_HEADHUNTERFORMS_1
  ldrb r3, [r2, HFM_VSLOT]
  cmp  r0, r3
  bne  @@draw                           ; not drawn from her slot
  cmp  r1, 0
  beq  @@draw                           ; page 0 only (sub-slot 0, always resident)
  ldrh r3, [r2, HFM_ACC]                ; noted for the next frame's decision
  orr  r3, r1
  strh r3, [r2, HFM_ACC]
  bic  r1, r5
  beq  @@draw
  ldrh r0, [r2, HFM_HIDDEN]             ; not this frame: a unit it draws from holds another page
  add  r0, 1
  strh r0, [r2, HFM_HIDDEN]
  mov  r0, 1
  b    @@ret
@@draw:
  mov  r0, r4
  ldr  r1, =HH_SpriteDraw
  bl   ds_call_r1
@@ret:
  pop  {r4, r5}
  pop  {r1}
  bx   r1
  .pool

; Once per frame (FrameCounter): the page each unit of sub-slot 1 holds at the next VBlank; the units that change are
; queued (after every copy the updates of this frame queued, so they are what the VBlank leaves in VRAM). Returns r0 =
; the unit mask sub-slot 1 holds then (-1: the multiplexer is off, or the harness switch HFM_OFF). Keeps r4-r7.
; Clobbers r0-r3, r12.
hhf_decide:
  push {r4-r7, lr}
  ldr  r7, =DS_RAM_HEADHUNTERFORMS_1
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  ldr  r1, [r7, HFM_FRAME]
  cmp  r0, r1
  beq  @@known
  str  r0, [r7, HFM_FRAME]
  mov  r0, 0
  strb r0, [r7, HFM_ON]
  ldrb r0, [r7, HFM_OFF]
  cmp  r0, 0
  bne  @@known
  ldrb r0, [r7, HFM_VSLOT]
  cmp  r0, 0xFF
  beq  @@known
  bl   hhf_scan                         ; r0 = unit mask of new sprites (drawn already: still on the game's draw)
  mov  r5, r0
  ldrh r6, [r7, HFM_ACC]                ; and what the wrapped sprites noted last frame
  orr  r6, r0
  mov  r0, 0
  strh r0, [r7, HFM_ACC]
  ldr  r0, [r7, HFM_REC]                ; her record's page of sub-slot 1: not known while units change (once the
  mov  r1, 0xFF                         ; multiplexer stops, the game's next frame change loads the whole page)
  strb r1, [r0, HH_REC_PAGE1]
  mov  r4, 0                            ; units claimed this frame
  mov  r0, r5                           ; 1. the new sprites' units (they drew already)
  mov  r1, 1
  bl   hhf_claim
  lsr  r0, r6, 4                        ; 2. the rest: does a unit have two pages wanted?
  lsl  r0, r0, 28
  lsr  r0, r0, 28                       ; page 1
  lsr  r1, r6, 8
  lsl  r1, r1, 28
  lsr  r1, r1, 28                       ; page 2
  lsr  r2, r6, 12
  lsl  r2, r2, 28
  lsr  r2, r2, 28                       ; page 3
  mov  r3, r0
  and  r3, r1
  mov  r5, r0
  and  r5, r2
  orr  r3, r5
  mov  r5, r1
  and  r5, r2
  orr  r3, r5
  mov  r5, 0                            ; pages wanted (bit p)
  cmp  r0, 0
  beq  @@w2
  add  r5, 2
@@w2:
  cmp  r1, 0
  beq  @@w3
  add  r5, 4
@@w3:
  cmp  r2, 0
  beq  @@w4
  add  r5, 8
@@w4:
  mov  r1, 1                            ; no conflict: any order (every page gets its units)
  cmp  r3, 0
  beq  @@claim
  ldrh r1, [r7, HFM_CONFLICTS]          ; a conflict: the page whose turn it is goes first
  add  r1, 1
  strh r1, [r7, HFM_CONFLICTS]
  ldrb r1, [r7, HFM_TURN]
  ldrb r2, [r7, HFM_HELD]               ; the last pick keeps its turn for HFO_HOLD frames while it is wanted
  cmp  r2, 0
  beq  @@turn
  mov  r3, 1
  lsl  r3, r1
  tst  r3, r5
  beq  @@turn
  sub  r2, 1
  strb r2, [r7, HFM_HELD]
  b    @@claim
@@turn:
  ldr  r2, =hhf_opts
  ldrb r2, [r2, HFO_HOLD]
  sub  r2, 1
  bpl  @@hold
  mov  r2, 0
@@hold:
  strb r2, [r7, HFM_HELD]
  mov  r2, 4
@@rot:
  add  r1, 1
  cmp  r1, 4
  bcc  @@chk
  mov  r1, 1
@@chk:
  mov  r3, 1
  lsl  r3, r1
  tst  r3, r5
  bne  @@got
  sub  r2, 1
  bne  @@rot
@@got:
  strb r1, [r7, HFM_TURN]
@@claim:
  mov  r0, r6
  bl   hhf_claim
  mov  r0, 0                            ; the unit mask held at the next VBlank
  mov  r1, 0
@@hm:
  add  r2, r7, r1
  ldrb r2, [r2, HFM_UNIT]
  sub  r3, r2, 1
  cmp  r3, 2
  bhi  @@hmnext                         ; not a swap page (0xFF: not known)
  lsl  r2, r2, 2
  add  r2, r2, r1
  mov  r3, 1
  lsl  r3, r2
  orr  r0, r3
@@hmnext:
  add  r1, 1
  cmp  r1, 4
  bcc  @@hm
  strh r0, [r7, HFM_HOLDS]
  mov  r0, 1
  strb r0, [r7, HFM_ON]
@@known:
  ldrb r0, [r7, HFM_ON]
  cmp  r0, 0
  beq  @@off
  ldrh r0, [r7, HFM_HOLDS]
  b    @@ret
@@off:
  mov  r0, 0
  mvn  r0, r0
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; r0 = a unit mask wanted, r1 = the page that goes first (1-3; then the next ones, wrapping); r4 = units claimed this
; frame (in, out), r7 = the multiplexer's RAM: each wanted unit not claimed this frame by another page holds its page at
; the next VBlank (queued when it holds another one). Keeps r4-r11. Clobbers r0-r3, r12.
hhf_claim:
  push {r5, r6, lr}
  mov  r2, r8
  mov  r3, r9
  push {r2, r3}
  mov  r5, r0
  mov  r6, r1
  mov  r0, 3
  mov  r9, r0                           ; pages to go
@@page:
  mov  r0, 0
  mov  r8, r0                           ; unit
@@unit:
  lsl  r0, r6, 2
  add  r0, r8
  mov  r1, r5
  lsr  r1, r0
  lsl  r1, r1, 31
  bpl  @@nextunit                       ; not wanted
  mov  r2, r8
  mov  r1, 1
  lsl  r1, r2
  tst  r1, r4
  bne  @@nextunit                       ; claimed already this frame (by this page, or another one keeps it)
  orr  r4, r1
  add  r3, r7, r2
  ldrb r0, [r3, HFM_UNIT]
  cmp  r0, r6
  beq  @@nextunit                       ; holds it already
  strb r6, [r3, HFM_UNIT]
  mov  r0, r6
  mov  r1, r8
  bl   hhf_load_unit
@@nextunit:
  mov  r0, r8
  add  r0, 1
  mov  r8, r0
  cmp  r0, 4
  bcc  @@unit
  add  r6, 1
  cmp  r6, 4
  bcc  @@samepage
  mov  r6, 1
@@samepage:
  mov  r0, r9
  sub  r0, 1
  mov  r9, r0
  bne  @@page
  pop  {r2, r3}
  mov  r8, r2
  mov  r9, r3
  pop  {r5, r6}
  pop  {r0}
  bx   r0

; r0 = a page (1-3), r1 = a unit (0-3), r7 = the multiplexer's RAM: queue that unit of the page into sub-slot 1 for the
; VBlank, as FUN_0803A8C8 queues one unit of a page (4 rows of 16 tiles: copies of 0x200 bytes to VRAM rows 0x400
; apart; 0x400-byte copies in VRAM mode bit 1); a page the game must unpack (or a record of another kind) goes through
; its own whole-page load instead. Keeps r4-r11. Clobbers r0-r3, r12.
hhf_load_unit:
  push {r4-r6, lr}
  mov  r5, r0
  mov  r6, r1
  ldr  r4, [r7, HFM_REC]
  ldr  r1, =RamBasePtr
  ldr  r1, [r1]
  ldr  r2, =HH_PAGECACHE
  add  r1, r1, r2                       ; kind 2: the game's table of unpacked pages
  ldrb r0, [r4, HH_REC_KIND]
  cmp  r0, 2
  beq  @@table
  cmp  r0, 1
  bne  @@whole
  ldr  r1, [r4, HH_REC_ENTRY]           ; kind 1: the gfx entry's
@@table:
  lsl  r0, r5, 2
  add  r0, r1, r0
  ldr  r1, [r0, 4]                      ; the page: u8 0 (tiles as they are), 3 bytes, the tiles
  ldrb r0, [r1]
  cmp  r0, 0
  bne  @@whole
  add  r1, 4
  ldr  r2, =RamBasePtr
  ldr  r2, [r2]
  ldr  r3, =HH_VRAMMODE
  ldrh r3, [r2, r3]
  mov  r0, 0x80
  lsl  r0, r0, 2                        ; 0x200 a copy
  lsr  r3, r3, 2
  bcc  @@size
  lsl  r0, r0, 1                        ; mode bit 1: 0x400
@@size:
  lsl  r2, r0, 2                        ; the unit's tiles in the page: 4 copies a unit
  mul  r2, r6
  add  r1, r1, r2
  ldrb r2, [r4, HH_REC_UNITS]           ; its VRAM unit: slot + units a sub-slot + unit
  add  r6, r6, r2
  ldrb r2, [r7, HFM_VSLOT]
  add  r6, r6, r2
  mov  r5, r0                           ; bytes a copy
  mov  r4, r1                           ; source
  mov  r0, r6
  ldr  r3, =HH_UnitTile
  bl   ds_call_r3                       ; r0 = its first tile
  lsl  r0, r0, 21
  lsr  r6, r0, 16                       ; its offset in OBJ VRAM (as FUN_0803A8C8)
  mov  r0, 4
  push {r0}
@@copy:
  mov  r0, r5
  mov  r1, r4
  ldr  r2, =HH_VRAM_OBJ
  add  r2, r2, r6
  ldr  r3, =HH_QueueCopy
  bl   ds_call_r3
  add  r4, r4, r5
  mov  r0, 0x80
  lsl  r0, r0, 3                        ; the next VRAM row of tiles: 0x400 on
  add  r0, r6, r0
  lsl  r0, r0, 16
  lsr  r6, r0, 16
  pop  {r0}
  sub  r0, 1
  push {r0}
  bne  @@copy
  add  sp, 4
  ldrh r0, [r7, HFM_LOADS]
  add  r0, 1
  strh r0, [r7, HFM_LOADS]
  b    @@ret
@@whole:
  ldr  r0, =HH_QueuePage                ; the game's whole-page load: all four units hold the page then
  mov  r12, r0
  ldrb r0, [r7, HFM_VSLOT]
  mov  r1, HH_SWAP_SUB
  mov  r2, r5
  mov  r3, 1
  bl   hhf_call_r12
  mov  r0, r5
  bl   hhf_fill
  str  r0, [r7, HFM_UNIT]
  ldr  r0, [r7, HFM_REC]
  mov  r1, 0xFF
  strb r1, [r0, HH_REC_PAGE1]
  ldrh r0, [r7, HFM_LOADS]
  add  r0, 4
  strh r0, [r7, HFM_LOADS]
@@ret:
  pop  {r4-r6}
  pop  {r0}
  bx   r0
  .pool

hhf_call_r12:
  bx   r12

; The game's own load of a sprite's new page into sub-slot 1 (FUN_0803EEFC's BL at 0x0803EFE2, through the
; trampoline): r0 = VRAM slot, r1 = 1 (sub-slot), r2 = the page, r3 = scratch (the constant 1 at the site), lr = back to
; the site (which drops r0). Held back for her slot while the multiplexer runs (it decided this frame or the frame
; before: the updates come before the draws); otherwise FUN_0803AA20 as in the game, and for her slot all four units
; hold that page then.
hhf_queue:
  push {r4, r5}
  ldr  r4, =DS_RAM_HEADHUNTERFORMS_1
  ldrb r5, [r4, HFM_VSLOT]
  cmp  r5, r0
  bne  @@game
  ldrb r5, [r4, HFM_ON]
  cmp  r5, 0
  beq  @@note
  ldr  r5, =FrameCounter
  ldr  r5, [r5]
  ldr  r3, [r4, HFM_FRAME]
  sub  r5, r5, r3
  cmp  r5, 1
  bhi  @@note
  pop  {r4, r5}
  mov  r0, 0
  bx   lr
@@note:
  lsl  r3, r2, 24                       ; her slot, the multiplexer idle: the whole page comes
  lsr  r3, r3, 24
  lsl  r5, r3, 8
  orr  r3, r5
  lsl  r5, r3, 16
  orr  r3, r5
  str  r3, [r4, HFM_UNIT]
  ldrh r3, [r4, HFM_GAME]
  add  r3, 1
  strh r3, [r4, HFM_GAME]
@@game:
  pop  {r4, r5}
  ldr  r3, =HH_QueuePage
  mov  r12, r3
  mov  r3, 1
  bx   r12
  .pool

; Every room and particle slot: a sprite still on GenericSpriteDraw that draws from her slot was made this frame and is
; drawn already (a new sprite heads the draw list): it draws through hhf_draw from now on, and its units decide first
; this frame. -> r0 = the unit mask of those. Only a sprite on her slot has its frame parsed. Keeps r4-r7. Clobbers
; r0-r3.
hhf_scan:
  push {r4-r7, lr}
  ldr  r4, =RoomEntitySlot0
  mov  r5, HHF_SCAN_SLOTS
  mov  r6, 0
  ldr  r7, =DS_RAM_HEADHUNTERFORMS_1
@@loop:
  ldr  r0, [r4, ENT_UPDATE]
  cmp  r0, 0
  beq  @@next
  ldr  r0, [r4, ENT_DRAW]
  ldr  r1, =HH_SpriteDraw
  cmp  r0, r1
  bne  @@next
  mov  r0, HH_SPR_INDEX                 ; its sprite's VRAM slot (cheap test first)
  ldrb r1, [r4, r0]
  cmp  r1, 0xEF
  bhi  @@next
  ldr  r2, =RamBasePtr
  ldr  r2, [r2]
  lsl  r1, r1, 4
  add  r2, r2, r1
  ldr  r0, =HH_SPR_VSLOT
  ldr  r0, [r2, r0]
  ldrb r3, [r7, HFM_VSLOT]
  cmp  r0, r3
  bne  @@next
  ldr  r0, =hhf_draw | 1                ; from its next frame on through the multiplexer
  str  r0, [r4, ENT_DRAW]
  ldrh r0, [r7, HFM_WRAPS]
  add  r0, 1
  strh r0, [r7, HFM_WRAPS]
  mov  r1, HH_FLAGS58
  ldrb r1, [r4, r1]
  mov  r2, HH_HIDDEN58
  tst  r1, r2
  bne  @@next                           ; not drawn
  mov  r0, r4
  bl   hhf_need
  orr  r6, r1
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
  mov  r0, r6
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; r0 = an entity -> r0 = the VRAM slot of its sprite (0xFFFFFFFF: none), r1 = the unit mask its frame draws from
; (bit 4p+u for each part on swap page p 1-3: units y >> 5 .. (y + height - 1) >> 5 of its rows on the page; 0: page 0
; only, or no frame data). Clobbers r2, r3.
hhf_need:
  push {r4-r7}
  mov  r3, r0
  mov  r0, HH_SPR_INDEX
  ldrb r1, [r3, r0]
  cmp  r1, 0xEF
  bhi  @@nospr
  ldr  r2, =RamBasePtr
  ldr  r2, [r2]
  lsl  r1, r1, 4
  add  r2, r2, r1                       ; its sprite record - 0x10170 + base
  ldr  r0, =HH_SPR_VSLOT
  ldr  r0, [r2, r0]
  ldr  r1, =HH_SPR_DATA
  ldr  r2, [r2, r1]
  mov  r1, 0
  cmp  r2, 0
  beq  @@ret
  mov  r4, HH_SPR_FRAME
  ldrb r4, [r3, r4]
  ldrh r3, [r2]                         ; frames in the sprite
  ldr  r2, [r2, 4]                      ; frame table
  cmp  r4, r3
  bcs  @@first
  lsl  r4, r4, 4
  add  r2, r2, r4
@@first:
  ldrb r3, [r2, 5]                      ; parts in the frame
  ldr  r2, [r2, 0x0C]                   ; the frame's parts
  cmp  r2, 0
  beq  @@ret
@@part:
  cmp  r3, 0
  beq  @@ret
  ldrb r4, [r2, 9]                      ; its page
  sub  r5, r4, 1
  cmp  r5, 2
  bhi  @@next                           ; page 0 (sub-slot 0), or not one of hers
  ldrb r5, [r2, 5]                      ; its rows on the page
  ldrb r6, [r2, 7]
  add  r6, r6, r5
  sub  r6, 1
  lsr  r6, r6, 5                        ; last unit
  lsr  r5, r5, 5                        ; first unit
  mov  r7, 2
  lsl  r7, r6
  mov  r6, 1
  lsl  r6, r5
  sub  r7, r7, r6                       ; units first..last
  mov  r6, 15
  and  r7, r6
  lsl  r4, r4, 2
  lsl  r7, r4
  orr  r1, r7
@@next:
  add  r2, 12
  sub  r3, 1
  b    @@part
@@nospr:
  mov  r0, 0
  sub  r0, 1
  mov  r1, 0
@@ret:
  pop  {r4-r7}
  bx   lr
  .pool

; r5 = RAM: the room's state now (BG2, her event bit), for the deaths before the last one
hhf_snapshot:
  mov  r3, HFSN_VALID
  ldr  r1, =HH_EventBits
  ldr  r1, [r1]
  ldr  r2, =HH_EVENTBIT
  tst  r1, r2
  beq  @@noev
  mov  r1, HFSN_EVENT
  orr  r3, r1
@@noev:
  ldr  r1, =HH_DispCntMirror
  ldrh r1, [r1]
  ldr  r2, =HH_BG2
  tst  r1, r2
  beq  @@nobg
  mov  r1, HFSN_BG2
  orr  r3, r1
@@nobg:
  strb r3, [r5, HFR_SNAP]
  bx   lr
  .pool

; r0 = first spot index to try, r4 = hhf_opts, r6 = Soma's room x -> r0 = the spot's index, r1 = its x. The first spot
; from r0 on that is at least HFO_CLEAR from Soma; when none is, spot r0 (wrapped). Clobbers r2, r3.
hhf_pick:
  push {r0, r7}
  ldrb r7, [r4, HFO_NSPOTS]
@@loop:
  cmp  r0, r7
  bcs  @@none
  lsl  r1, r0, 1
  add  r1, HFO_SPOTS
  ldrsh r1, [r4, r1]
  sub  r2, r6, r1
  bpl  @@abs
  neg  r2, r2
@@abs:
  ldrb r3, [r4, HFO_CLEAR]
  cmp  r2, r3
  bge  @@done
  add  r0, 1
  b    @@loop
@@none:
  ldr  r0, [sp]
  cmp  r0, r7
  bcc  @@take
  mov  r0, 0
@@take:
  lsl  r1, r0, 1
  add  r1, HFO_SPOTS
  ldrsh r1, [r4, r1]
@@done:
  add  sp, 4
  pop  {r7}
  bx   lr

; r0 = x (room pixels), r1 = uid, r2 = the form she leaves (1: she turns into form 2, 2: into form 3), r4 = hhf_opts,
; r5 = RAM -> r0 = the copy (0 = refused). A placed copy counts in HFR_PLACED.
hhf_spawn:
  push {r4-r7, lr}
  mov  r7, r2
  ldr  r3, =DS_RAM_CORE_2 + HHF_REC3    ; her uid's spawn record
  cmp  r1, HHF_UID3
  beq  @@rec
  ldr  r3, =DS_RAM_CORE_2 + HHF_REC2
@@rec:
  strh r0, [r3, 0]                      ; x
  mov  r2, HFO_Y
  ldrsh r0, [r4, r2]
  strh r0, [r3, 2]                      ; y
  strb r1, [r3, 4]                      ; uid
  mov  r0, 1
  strb r0, [r3, 5]                      ; type 1 = enemy
  mov  r0, HH_ID
  strb r0, [r3, 6]
  mov  r0, 0
  strb r0, [r3, 7]
  mov  r0, 1
  strh r0, [r3, 8]                      ; var A 1, as the room's record
  mov  r0, 0
  strh r0, [r3, 10]                     ; var B 0
  mov  r0, r3
  bl   ds_spawn
  cmp  r0, 0
  beq  @@ret
  mov  r6, r0
  ldrb r0, [r5, HFR_PLACED]
  add  r0, 1
  strb r0, [r5, HFR_PLACED]
  mov  r0, r6                           ; the heads of the forms she skips (types below r7) go
  mov  r1, r7
  bl   hhf_drop_heads
  mov  r0, 4                            ; her intro is over: no second walk-in or input lock
  mov  r1, HH_INTROSTEP
  strb r0, [r6, r1]
  ldrh r0, [r4, HFO_FORMHP]
  mov  r1, ENT_HP
  strh r0, [r6, r1]
  strb r7, [r6, HH_FORM]
  ; the change into her form, as her damage handler starts it at the end of form r7
  ldr  r0, =HH_FormFlags
  ldrb r0, [r0]
  mov  r1, 3
  tst  r0, r1
  beq  @@atk
  mov  r1, HH_ATK
  ldrb r0, [r6, r1]
  add  r0, HH_HARD_ATK
  strb r0, [r6, r1]
@@atk:
  cmp  r7, 1
  bne  @@to3
  ldr  r0, =HH_SND_TO2
  ldr  r1, =PlaySound
  bl   ds_call_r1
  mov  r0, r6
  mov  r1, HH_ANIM_TO2
  mov  r2, 2
  mov  r3, 0
  ldr  r7, =HH_ChangeAnim
  bl   hhf_call_r7
  mov  r0, r6
  ldr  r1, =HH_SpriteAnimate
  bl   ds_call_r1
  ldr  r1, =-HH_HEAD_VX
  mov  r0, HH_FLAGS58
  ldrb r0, [r6, r0]
  lsl  r0, r0, 25                       ; bit 6 (0x40)
  bpl  @@vx
  ldr  r1, =HH_HEAD_VX
@@vx:
  ldr  r2, =HH_HEAD_VY
  mov  r0, r6
  mov  r3, 0
  ldr  r7, =HH_HeadOff
  bl   hhf_call_r7
  mov  r1, HH_SUB_TO2
  b    @@state
@@to3:
  ldr  r0, =HH_SND_TO3
  ldr  r1, =PlaySound
  bl   ds_call_r1
  mov  r1, HH_SUB_TO3
@@state:
  mov  r0, 0
  strb r0, [r6, ENT_STATE]
  strb r1, [r6, ENT_SUBSTATE]
  mov  r0, r6
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1

hhf_call_r7:
  bx   r7
  .pool

; r0 = a copy, r1 = a type: her head helpers of a lower type are deleted (DeleteEntity, as they delete themselves).
; Keeps r4-r7.
hhf_drop_heads:
  push {r4-r7, lr}
  mov  r5, r0
  mov  r6, r1
  ldr  r4, =RoomEntitySlot0
  mov  r7, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r0, [r4, ENT_UPDATE]
  ldr  r1, =HH_HelperUpdate
  cmp  r0, r1
  bne  @@next
  ldr  r0, [r4, HH_HELPER_PARENT]
  cmp  r0, r5
  bne  @@next
  mov  r1, HH_HELPER_TYPE
  ldrsb r0, [r4, r1]
  cmp  r0, r6
  bge  @@next
  mov  r0, r4
  ldr  r1, =DeleteEntity
  bl   ds_call_r1
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r7, 1
  bne  @@loop
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- the end of a bar
; Entered by the BL at 0x08083AE2 through the trampoline; r4 = Headhunter (HP <= 0 just now), r6 = 0; r1-r3 are dead.
; Returns r0 = the form the handler acts on (1 and 2: her next form; anything else: her death with her EXP) or goes on
; with the death path after EnemyCheckDrops (no EXP).
hhf_bar:
  push {r4-r7, lr}
  ldr  r7, =hhf_opts
  ldrb r0, [r7, HFO_FLAGS]
  lsl  r0, r0, 31                       ; HFF_ON
  bpl  @@vanilla
  ldr  r5, =DS_RAM_HEADHUNTERFORMS
  ldrb r0, [r5, HFR_STATUS]
  sub  r0, HFST_UP
  cmp  r0, HFST_PART - HFST_UP
  bhi  @@vanilla                        ; no copy this fight: her vanilla forms
  ldrb r0, [r5, HFR_BARS]
  add  r0, 1
  strb r0, [r5, HFR_BARS]
  ldr  r1, =RoomEntitySlot0
  mov  r2, DS_ROOM_SLOT_COUNT
  ldr  r6, [r7, HFO_UPDATE]
@@loop:
  cmp  r1, r4
  beq  @@next
  ldr  r0, [r1]
  cmp  r0, r6
  bne  @@next
  mov  r3, ENT_ENEMYID
  ldrb r0, [r1, r3]
  cmp  r0, HH_ID
  bne  @@next
  mov  r3, ENT_HP
  ldrsh r0, [r1, r3]
  cmp  r0, 0
  bgt  @@noexp                          ; another Headhunter is still up
@@next:
  add  r1, DS_ENTITY_SIZE
  sub  r2, 1
  bne  @@loop
  mov  r0, 3                            ; the last one: the vanilla form-3 death, with her EXP
  b    @@ret
@@noexp:
  ldrb r0, [r5, HFR_NOEXP]
  add  r0, 1
  strb r0, [r5, HFR_NOEXP]
  pop  {r4-r7}
  pop  {r3}                             ; (the return into the handler's form compare is not taken)
  ldr  r3, =HH_DeathNoExp
  bx   r3
@@vanilla:
  mov  r1, HH_FORM
  ldrsb r0, [r4, r1]
@@ret:
  pop  {r4-r7}
  pop  {r3}
  bx   r3
  .pool

; ---------------------------------------------------------------- the gate (as Double Headhunter's)
; Create_BossOrb(x, y, bossBit, ...): entered from its bl after push {r4-r7, lr}; lr = 0x080D6EFF; r0-r3 = its
; arguments; r8-r10 must stay. Continue = replay mov r7,r10 / mov r6,r9 and return; hold = leave Create_BossOrb.
hhf_orb_gate:
  push {r0-r3, lr}
  mov  r0, r2                           ; boss bit
  bl   hhf_block
  cmp  r0, 0
  pop  {r0-r3}                          ; (pop keeps the flags)
  bne  @@hold
  pop  {r4}                             ; the return address into Create_BossOrb (r4 is set again there)
  mov  r7, r10
  mov  r6, r9
  bx   r4
@@hold:
  add  sp, 4                            ; our saved lr
  pop  {r4-r7}                          ; Create_BossOrb's own push {r4-r7, lr}: straight back to the boss
  pop  {r1}
  mov  r0, 0
  bx   r1

; SpawnSoulForBoss(x, y, enemyId, bossBit): entered from its bl after push {r4-r7, lr}; lr = 0x080D730F.
hhf_soul_gate:
  push {r0-r3, lr}
  mov  r0, r3                           ; boss bit
  bl   hhf_block
  cmp  r0, 0
  pop  {r0-r3}
  bne  @@hold
  pop  {r4}                             ; the return address (r4 is set again there)
  sub  sp, 4
  add  r7, r3, 0
  bx   r4
@@hold:
  add  sp, 4
  pop  {r4-r7}
  pop  {r1}
  mov  r0, 0
  bx   r1

; r0 = boss bit -> r0 = 1: hold this reward back (another Headhunter is alive or still dying before her reward point)
hhf_block:
  push {r4-r7, lr}
  ldr  r7, =hhf_opts
  ldrb r1, [r7, HFO_FLAGS]
  lsl  r1, r1, 31                       ; HFF_ON
  bpl  @@pass0
  cmp  r0, HH_BIT
  bne  @@pass0
  ldr  r4, =RoomEntitySlot0
  mov  r5, DS_ROOM_SLOT_COUNT
  ldr  r6, [r7, HFO_UPDATE]
@@loop:
  ldr  r1, [r4]
  cmp  r1, r6
  bne  @@next
  mov  r2, ENT_ENEMYID
  ldrb r1, [r4, r2]
  cmp  r1, HH_ID
  bne  @@next
  mov  r2, ENT_HP
  ldrsh r1, [r4, r2]
  cmp  r1, 0
  bgt  @@hold                           ; another Headhunter is still up
  ldrb r1, [r4, ENT_STATE]
  cmp  r1, HH_DYING
  bne  @@next
  ldrb r1, [r4, ENT_SUBSTATE]
  cmp  r1, HH_REWARDED
  bcc  @@hold                           ; another one is still dying: the reward comes with her
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
  ldr  r1, =DS_RAM_HEADHUNTERFORMS      ; the last one: let it through
  ldrb r0, [r1, HFR_PASSED]
  add  r0, 1
  strb r0, [r1, HFR_PASSED]
@@pass0:
  mov  r0, 0
  b    @@ret
@@hold:
  ldr  r1, =DS_RAM_HEADHUNTERFORMS
  ldrb r0, [r1, HFR_HELD]
  add  r0, 1
  strb r0, [r1, HFR_HELD]
  ; Her death code has just switched BG2 off (the shelf of heads) and set her "defeated" event bit, but another
  ; Headhunter still fights: both back as they were when the copies came (the last death sets them for good).
  ldrb r2, [r1, HFR_SNAP]
  lsl  r0, r2, 24                       ; HFSN_VALID
  bpl  @@held
  mov  r0, HFSN_BG2
  tst  r2, r0
  beq  @@bgdone
  ldr  r3, =HH_DispCntMirror
  ldrh r0, [r3]
  ldr  r4, =HH_BG2
  orr  r0, r4
  strh r0, [r3]
@@bgdone:
  mov  r0, HFSN_EVENT
  tst  r2, r0
  bne  @@held
  ldr  r3, =HH_EventBits
  ldr  r0, [r3]
  ldr  r4, =HH_EVENTBIT
  bic  r0, r4
  str  r0, [r3]
@@held:
  mov  r0, 1
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

hhf_end:
.endarea
.close
