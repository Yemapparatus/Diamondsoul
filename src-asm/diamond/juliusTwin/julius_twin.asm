; julius_twin.asm - DiamondSoul "Second Julius at 500 HP" (armips v0.11.0, Thumb). Our own work.
; Design: docs/DIAMONDSOUL-DESIGN.md 3.10, research docs/re/diamond/bosses.md 8; user guide docs/DIAMONDSOUL.md
; "Second Julius". Engine side: src/engines/diamond/mods/juliusTwin.ts (option block, checks, spoiler).
;
; No vanilla byte is changed: the module works through entity fields only (the on-damaged callback +0x80, the twin's
; Grand Cross bit in +0x14).
;
; Frame hook 4 (DS_HOOK_JULIUSTWIN), every in-game frame outside Julius mode:
;   * a Julius whose fight just started still carries the vanilla on-damaged callback (0x080D1A45, installed only by
;     JuliusBelmontCreate's var A 0 path, which the intro also takes when it ends): it gets jt_on_damaged instead and
;     a new fight begins (phase WAIT). That also covers a reload in the room and a soft reset;
;   * WAIT: once his HP is at or below the threshold (a fight running, Soma alive):
;       twin mode    ds_spawn a second Julius (uid 0x3D, var A 0 = straight into the fight, no intro, no dialogue)
;                    on the far side of the screen from Soma, give it the twin HP, jt_on_damaged and the Grand Cross
;                    bit (below), and hand the game's "current boss" back to the real Julius (the twin's create took
;                    it). Not while his own Grand Cross runs or is still due (below): the twin comes once it is over.
;                    Refused spawns are tried again; after JTO_TRIES refusals the real Julius is released (phase
;                    FAILED, vanilla fight);
;       refill mode  his HP grows by the refill amount, once (phase REFILLED);
;   * TWIN: when the twin's HP ran out, it is removed at the first frame its state allows (never in the scripted
;     states of JTO_UNSAFE): hit block cleared (no more hits either way), then the common enemy death effect (flicker
;     and small flames); UpdateEntities deletes it when the effect ends (+0x59 bit 3). Its graphics stay loaded: they
;     are the real Julius's too. Phase DONE.
;
; Grand Cross (2026-10-22, the user's playtest: the second Julius cast Grand Cross while the real one attacked
; normally). Julius's decide state 2 (FUN_080D0044) casts it once per entity: HP below floor(table HP / 3)
; (0x080D00AE-0x080D00CE) and bit 3 of his +0x14 clear, then state 8 and +0x14 |= 8 (0x080D011A-0x080D0134). That
; bit also adds state 6 to his attacks and ends his state-11 stagger ("phase 2"). The twin is a fresh entity below the
; line, so it cast on its second update. Now:
;   * the twin gets that bit at its spawn, before its first update: it never casts and fights as a phase-2 Julius
;     from its first frame (as it did after its cast before);
;   * the twin does not come while the real Julius is in state 8 (his cross runs) or his cast is still due (bit 3
;     clear, HP below JTO_GCLINE = floor(his table HP / 3), written by the engine; 0 = unknown: only state 8). WAIT
;     holds him at 1 HP, so he casts at his next decision and the twin comes when his cross ends (about 583 frames).
;     He keeps his one vanilla Grand Cross. Research: docs/re/diamond/bosses.md 8.
;
; jt_on_damaged (both Juliuses): the vanilla callback runs with the HP lifted to JT_HP_SHIELD, so DamageEnemy never
; reaches its kill branch (white flash, knockback, damage numbers and hurt sounds as usual), and the real damage is
; taken off the saved HP afterwards:
;   * the twin never runs the kill path: no defeat script, no BossFlags, no music change, no EXP or drops, and the
;     CopperSoul QoL gear reset (its hook inside DamageEnemy keys on id 0x6E) never fires for it;
;   * the real Julius is held at 1 HP while the twin is to come or stands (phases WAIT and TWIN), so the defeat scene
;     plays once, after both; in every other phase his hits are the untouched vanilla callback.
; With the hooks switched off (debug kill switch, a test build's B / mailbox hook toggle; CORE_HOOKMASK bit 4 clear):
;   * phase WAIT: no twin can come, so Julius is not held (vanilla hits): the side-by-side comparison;
;   * phase TWIN: a twin stands, so Julius stays held until the twin is gone (the fight still ends only after both,
;     never with the twin left standing in an open room), and the twin's removal no longer needs the frame hook: when
;     its HP runs out without the hook, its update becomes jt_twin_pending (the vanilla update, then the removal as
;     soon as its state allows it); when its death effect ends, jt_twin_dying marks it gone and Julius is released.
; The game's RNG is never used for a decision of this module.
;
; Graphics (2026-10-20, the user's playtest: "serious graphical issues once both Juliuses are on screen"). Julius's
; body graphics 0x08119520 are PAGED: four 4 KiB pages in the ROM, one VRAM slot of 2 units (4 KiB) holds one page at
; a time, and each frame of his sprite needs one page (byte +9 of its first part). His animation (FUN_0803EE24, mode 1)
; queues a page load into that slot for the VBlank whenever HIS frame changes and the slot holds another page. A twin
; shares the slot (the gfx entry is already loaded), so whenever the two Juliuses show frames of different pages the
; slot holds only the page of the one whose frame changed last and the other one is drawn from the wrong tiles
; (measured: 40 % of the frames with both on screen). A second slot for the twin is not free: in the Julius room
; units 0-7, 14 and 15 are taken, the Grand Cross loads 4 aligned units (8-11) and every red soul / summoning guardian
; loads its graphics into unit 13 (12 for a second one); 4 KiB more would take one of them away.
; The page MULTIPLEXER (option flag JTF_MUX) fixes the garbling without more VRAM: while the twin stands, both
; Juliuses and their afterimages (FUN_080458E4's trails, parent +0x18) draw through jt_draw instead of
; GenericSpriteDraw (entity +0x04, set back when the twin is gone). jt_draw runs in UpdateEntities' draw pass, after
; every update of the frame: the first call of a frame decides the page the slot holds at the next VBlank (jt_decide)
; and queues it after any page the updates queued; an entity whose frame needs another page is not drawn this frame.
; Same page or only one on screen: both drawn as in the game. Different pages: they take turns frame by frame (30 Hz
; flicker for both instead of garbled tiles). Hitboxes, damage and timing are untouched (drawing only).

; ---------------------------------------------------------------- vanilla (checked against the clean USA ROM)
.definelabel JT_DeathFlames,   0x0806BE75   ; FUN_0806BE74(ent, r1, x spread, y spread): the common enemy death
                                            ; effect (flicker, small flames; +0x0D frames; then +0x59 |= 8)
.definelabel JT_ClearHitBlock, 0x08042829   ; FUN_08042828(ent): clears the hit block +0x70..+0x83 (DeleteEntity
                                            ; does the same); hits and contact damage stop
.definelabel JT_DrawSprite,    0x0803B9D1   ; GenericSpriteDraw(ent): the draw callback (+0x04) of Julius, his twin
                                            ; and their afterimages (FUN_0806E0D0, LoadSprite users)
.definelabel JT_AfterImage,    0x08045749   ; FUN_08045748: update of the afterimage entities of
                                            ; AfterImage_Backdash_Omnia 0x080458E4 (particle slots, parent at +0x18)
.definelabel JT_SlotPage,      0x0803B841   ; FUN_0803B840(vslot, sub): page held by sub-slot `sub` of a paged slot
.definelabel JT_QueuePage,     0x0803AA21   ; FUN_0803AA20(vslot, sub, page, 1): queue that page into the slot for
                                            ; the VBlank (the DMA queue FUN_080016D0) and note it as held
.definelabel JT_RamBase,       0x084F0B14   ; literal: -> the game's RAM base (0x02000000)
JT_SPR_VSLOT      equ 0x10178               ; sprite record (16 bytes at base + 0x10170, index entity +0x64): VRAM slot
JT_SPR_DATA       equ 0x1017C               ;   ... sprite data (u16 frames, u32 frame table at +4, 16 B per frame)
JT_PART_SLOTS     equ 0x87                  ; particle slots 0x49..0xCF (afterimages live there)
JT_PARENT         equ 0x18                  ; afterimage: its parent entity
JT_JULIUS_ID      equ 0x6E
JT_REC            equ 0x0C                  ; spawn record of uid 0x3D in DS_RAM_CORE_2
JT_HP_SHIELD      equ 0x7000                ; HP during a vanilla hit: far above any damage, far below the s16 limit
JT_HP_MAX         equ 9999
ENT_HITCB         equ 0x80                  ; u32 on-damaged callback (SetCallbacksAndIframes2: +0x70 + 0x10)
ENT_UIDOFF        equ 0x37
ENT_FLASH         equ 0x2D                  ; u8 white flash frames (DamageEnemy writes 8)
ENT_TIMER         equ 0x0D
ENT_SCREENX       equ 0x42                  ; s16 integer part of the screen x
JT_ENT_JFLAGS     equ 0x14                  ; u8 Julius's own flags: bit 3 = Grand Cross cast (one shot per entity,
                                            ; "phase 2": state 6 in his attacks, no state-11 stagger), bit 4 = intro
JT_GC_DONE        equ 0x08
JT_STATE_CROSS    equ 8                     ; his state 8: Grand Cross (FUN_080D0E60; entered only at 0x080D012A)

; ---------------------------------------------------------------- option block jt_opts (written by the engine)
JTO_FLAGS         equ 0x00   ; u8  JTF_*
JTO_TRIES         equ 0x01   ; u8  refused spawns before the real Julius is released
JTO_THRESH        equ 0x02   ; u16 threshold HP (absolute, also when Fuse scales his HP)
JTO_AMOUNT        equ 0x04   ; u16 twin HP (twin mode: the engine's share of his HP, 100 % by default, or a fixed
                             ;     HP; below JT_HP_SHIELD) / HP added once (refill mode)
JTO_Y             equ 0x06   ; s16 spawn y (room pixels; the create grounds him)
JTO_UPDATE        equ 0x08   ; u32 Julius's update function (enemy table 0x6E, checked by the engine)
JTO_VANILLA       equ 0x0C   ; u32 Julius's vanilla on-damaged callback (checked by the engine)
JTO_SXLEFT        equ 0x10   ; s16 twin's screen x when Soma is on the left half of the screen
JTO_SXRIGHT       equ 0x12   ; s16 ... when Soma is on the right half
JTO_DIEFRAMES     equ 0x14   ; u8  frames of the twin's death effect
JTO_RETRY         equ 0x15   ; u8  frames between two spawn attempts
JTO_UNSAFE        equ 0x16   ; u16 bit s = a twin in state s is not removed yet (states >= 16: never)
JTO_DIESND        equ 0x18   ; u16 sound when the twin falls (0 = none)
JTO_ARRSND        equ 0x1A   ; u16 sound when the twin arrives / at the refill (0 = none)
JTO_GCLINE        equ 0x1C   ; u16 Julius's Grand Cross line: floor(his table HP / 3) in this ROM (engine; 0 = unknown:
                             ;     the twin waits only while his cross runs)
JTO_SIZE          equ 0x20   ; (+0x1E padding)

JTF_ON            equ 0x01
JTF_REFILL        equ 0x02   ; fallback mode: refill instead of a twin
JTF_FLASH         equ 0x04   ; white flash on the arrival / refill
JTF_MUX           equ 0x08   ; page multiplexer for the shared body graphics while the twin stands (see the header)

; ---------------------------------------------------------------- RAM (DS_RAM_JULIUSTWIN, 0x20 bytes)
JTR_PHASE         equ 0x00   ; u8  JTP_*
JTR_STATUS        equ 0x01   ; u8  JTS_* (last event, for the emulator harness)
JTR_TRIES         equ 0x02   ; u8  spawn attempts this fight
JTR_DELAY         equ 0x03   ; u8  frames until the next attempt
JTR_REAL          equ 0x04   ; u32 the real Julius of this fight
JTR_TWIN          equ 0x08   ; u32 the twin
JTR_TWINHITS      equ 0x0C   ; u16 hits taken by the twin
JTR_HOLDS         equ 0x0E   ; u16 hits the real Julius survived only because of the mod (held at 1 HP)
JTR_FRAME         equ 0x10   ; u32 FrameCounter at the spawn / refill
JTR_REALHP        equ 0x14   ; s16 the real Julius's HP at the spawn / refill
JTR_TWINHP        equ 0x16   ; s16 the twin's HP after its last hit
JTR_DYING         equ 0x18   ; u8  1 = the twin's HP ran out (removal pending), 2 = removal running, 3 = its death
                             ;     effect ended (UpdateEntities deletes it now)
JTR_FIGHTS        equ 0x19   ; u8  fights seen (fresh real Julius)
JTR_KILLST        equ 0x1A   ; u8  the twin's state when its HP ran out
JTR_REALHITS      equ 0x1B   ; u8  hits taken by the real Julius while held (saturates)
JTR_WAITED        equ 0x1C   ; u16 frames the removal waited for a safe state
JTR_LAST          equ 0x1E   ; u16 damage of the last hit on either Julius
JTR_SIZE          equ 0x20

JTP_IDLE          equ 0
JTP_WAIT          equ 1      ; wrapper on the real Julius, threshold not reached: he is held at 1 HP
JTP_TWIN          equ 2      ; the twin stands: the real one is held at 1 HP
JTP_DONE          equ 3      ; the twin is gone: vanilla from here
JTP_REFILLED      equ 4      ; refill mode: refilled once, vanilla from here
JTP_FAILED        equ 5      ; the twin could not be placed: vanilla from here

JTS_NONE          equ 0
JTS_WATCH         equ 1      ; a fight started (wrapper installed)
JTS_SPAWNED       equ 2
JTS_RETRY         equ 3      ; Load_Entity refused the twin (or its create deleted it): trying again
JTS_GAVEUP        equ 4
JTS_DYING         equ 5      ; the twin's HP ran out
JTS_REMOVING      equ 6      ; its death effect runs
JTS_REMOVED       equ 7
JTS_LOST          equ 8      ; the twin vanished without our removal (room change, reload)
JTS_REFILLED      equ 9

; ---------------------------------------------------------------- RAM (DS_RAM_JULIUSTWIN_1, 0x10 bytes): multiplexer
JTD_FRAME         equ 0x00   ; u32 FrameCounter of the last decision (one decision per frame)
JTD_PAGE          equ 0x04   ; u8  page the body slot holds at the next VBlank (0xFF: no filtering this frame)
JTD_VSLOT         equ 0x05   ; u8  the body slot (VRAM slot of Julius's paged graphics, from his sprite record)
JTD_TURN          equ 0x06   ; u8  whose turn in the next conflict (bit 0: 0 Julius, 1 the twin)
JTD_OFF           equ 0x07   ; u8  harness switch, written only by the emulator scripts: non-zero = no filtering
JTD_CONFLICTS     equ 0x08   ; u16 frames with both on screen on different pages (they took turns)
JTD_HIDDEN        equ 0x0A   ; u16 draws skipped (an entity whose page the slot does not hold this frame)
JTD_LOADS         equ 0x0C   ; u16 page loads queued by the multiplexer
JTD_WRAPS         equ 0x0E   ; u16 draw callbacks switched to jt_draw (bodies and afterimages)
JTD_SIZE          equ 0x10

; ================================================================ module slot
.create OUT_JULIUSTWIN_CODE, DS_SLOT_JULIUSTWIN
.area DS_SLOT_JULIUSTWIN_SIZE

.align 4
jt_opts:
  .byte 0                               ; +0x00 flags (engine)
  .byte 3                               ; +0x01 tries
  .halfword 500                         ; +0x02 threshold
  .halfword 500                         ; +0x04 twin HP / refill amount (engine)
  .halfword 175                         ; +0x06 spawn y
  .word 0                               ; +0x08 Julius update (engine, from the ROM)
  .word 0                               ; +0x0C vanilla on-damaged (engine, from the ROM)
  .halfword 200                         ; +0x10 screen x, Soma on the left
  .halfword 40                          ; +0x12 screen x, Soma on the right
  .byte 0x40                            ; +0x14 death effect frames
  .byte 30                              ; +0x15 retry delay
  .halfword 0                           ; +0x16 unsafe states (engine)
  .halfword 0                           ; +0x18 death sound (engine)
  .halfword 0                           ; +0x1A arrival sound (engine)
  .halfword 0                           ; +0x1C Grand Cross line (engine, from the ROM)
  .halfword 0                           ; +0x1E padding
jt_opts_end:
.if jt_opts_end - jt_opts != JTO_SIZE
  .error "jt_opts size"
.endif

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
jt_frame:
  push {r4-r7, lr}
  sub  sp, 4
  ldrb r0, [r0, BC_GATES]
  str  r0, [sp]
  ldr  r7, =jt_opts
  ldrb r0, [r7, JTO_FLAGS]
  lsl  r0, r0, 31                       ; JTF_ON
  bpl  @@out
  ldr  r0, [sp]
  mov  r1, BCG_JULIUS
  tst  r0, r1
  bne  @@out                            ; Julius mode: no Julius boss
  ldr  r6, =DS_RAM_JULIUSTWIN
  bl   jt_find                          ; r4 = real Julius, r5 = twin (0 = none)
  cmp  r4, 0
  beq  @@phase
  mov  r0, ENT_HITCB                    ; a fight just started (vanilla callback still in place): a new fight
  ldr  r1, [r4, r0]
  ldr  r2, [r7, JTO_VANILLA]
  cmp  r1, r2
  bne  @@phase
  ldr  r1, =jt_on_damaged | 1
  str  r1, [r4, r0]
  bl   jt_new_fight
@@phase:
  ldrb r0, [r6, JTR_PHASE]
  cmp  r0, JTP_TWIN
  beq  @@twin
  mov  r0, r4                           ; no twin: Julius draws through GenericSpriteDraw again
  bl   jt_unwrap
  ldrb r0, [r6, JTR_PHASE]
  cmp  r0, JTP_WAIT
  beq  @@wait
  b    @@out
@@wait:
  cmp  r4, 0
  beq  @@out
  mov  r0, ENT_HITCB                    ; only the Julius of this fight (our wrapper is on him)
  ldr  r1, [r4, r0]
  ldr  r2, =jt_on_damaged | 1
  cmp  r1, r2
  bne  @@out
  mov  r1, ENT_HP
  ldrsh r0, [r4, r1]
  ldrh r1, [r7, JTO_THRESH]
  cmp  r0, r1
  bgt  @@out
  ldrb r1, [r4, ENT_STATE]
  cmp  r1, 0xF0
  beq  @@out
  ldr  r1, [sp]                         ; a fight runs and Soma is alive
  mov  r2, BCG_FIGHT | BCG_ALIVE
  and  r1, r2
  cmp  r1, r2
  bne  @@out
  ldrb r1, [r7, JTO_FLAGS]
  mov  r2, JTF_REFILL
  tst  r1, r2
  beq  @@spawn
  bl   jt_refill
  b    @@out
@@spawn:
  ldrb r0, [r4, ENT_STATE]              ; not while his own Grand Cross runs (state 8) or is still due (bit 3 clear,
  cmp  r0, JT_STATE_CROSS               ; HP below the line): held at 1 HP, he casts at his next decision and the
  beq  @@out                            ; twin comes when the cross is over
  ldrb r0, [r4, JT_ENT_JFLAGS]
  mov  r1, JT_GC_DONE
  tst  r0, r1
  bne  @@due
  ldrh r1, [r7, JTO_GCLINE]
  cmp  r1, 0                            ; 0 = line unknown: no wait
  beq  @@due
  mov  r2, ENT_HP
  ldrsh r0, [r4, r2]
  cmp  r0, r1
  blt  @@out
@@due:
  ldrb r0, [r6, JTR_DELAY]
  cmp  r0, 0
  beq  @@try
  sub  r0, 1
  strb r0, [r6, JTR_DELAY]
  b    @@out
@@try:
  bl   jt_spawn_twin
  b    @@out
@@twin:
  cmp  r5, 0
  bne  @@twinthere
  bl   jt_twin_gone
  b    @@out
@@twinthere:
  bl   jt_mux_wrap                      ; both Juliuses and their afterimages draw through jt_draw
  ldrb r0, [r6, JTR_DYING]
  cmp  r0, 1
  bne  @@out
  bl   jt_start_removal
@@out:
  add  sp, 4
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r7 = jt_opts. Room slots: r4 = the first Julius (id 0x6E, his update or our dying one) that is not ours, r5 = ours
; (uid 0x3D); 0 = none. Clobbers r0-r3.
jt_find:
  mov  r4, 0
  mov  r5, 0
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  ldr  r2, [r7, JTO_UPDATE]
  cmp  r1, r2
  beq  @@match
  ldr  r2, =jt_twin_dying | 1
  cmp  r1, r2
  beq  @@match
  ldr  r2, =jt_twin_pending | 1
  cmp  r1, r2
  bne  @@next
@@match:
  mov  r2, ENT_ENEMYID
  ldrb r1, [r0, r2]
  cmp  r1, JT_JULIUS_ID
  bne  @@next
  mov  r2, ENT_UIDOFF
  ldrb r1, [r0, r2]
  cmp  r1, SPAWN_UID_JULIUS
  bne  @@real
  cmp  r5, 0
  bne  @@next
  mov  r5, r0
  b    @@next
@@real:
  cmp  r4, 0
  bne  @@next
  mov  r4, r0
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  bx   lr
  .pool

; r4 = the real Julius, r6 = RAM: a new fight
jt_new_fight:
  mov  r0, JTP_WAIT
  strb r0, [r6, JTR_PHASE]
  mov  r0, JTS_WATCH
  strb r0, [r6, JTR_STATUS]
  mov  r0, 0
  strb r0, [r6, JTR_TRIES]
  strb r0, [r6, JTR_DELAY]
  str  r4, [r6, JTR_REAL]
  str  r0, [r6, JTR_TWIN]
  strh r0, [r6, JTR_TWINHITS]
  strh r0, [r6, JTR_HOLDS]
  str  r0, [r6, JTR_FRAME]
  strh r0, [r6, JTR_REALHP]
  strh r0, [r6, JTR_TWINHP]
  strb r0, [r6, JTR_DYING]
  strb r0, [r6, JTR_KILLST]
  strb r0, [r6, JTR_REALHITS]
  strh r0, [r6, JTR_WAITED]
  strh r0, [r6, JTR_LAST]
  ldrb r0, [r6, JTR_FIGHTS]
  add  r0, 1
  strb r0, [r6, JTR_FIGHTS]
  ldr  r1, =DS_RAM_JULIUSTWIN_1         ; multiplexer: nothing decided yet (the harness switch JTD_OFF is kept)
  mov  r0, 0
  str  r0, [r1, JTD_FRAME]
  strb r0, [r1, JTD_VSLOT]
  strb r0, [r1, JTD_TURN]
  strh r0, [r1, JTD_CONFLICTS]
  strh r0, [r1, JTD_HIDDEN]
  strh r0, [r1, JTD_LOADS]
  strh r0, [r1, JTD_WRAPS]
  mov  r0, 0xFF
  strb r0, [r1, JTD_PAGE]
  bx   lr
  .pool

; r0 = entity, r7 = jt_opts: the arrival cue (white flash, optional sound)
jt_cue:
  push {lr}
  ldrb r1, [r7, JTO_FLAGS]
  mov  r2, JTF_FLASH
  tst  r1, r2
  beq  @@snd
  mov  r1, ENT_FLASH
  mov  r2, 8
  strb r2, [r0, r1]
@@snd:
  ldrh r0, [r7, JTO_ARRSND]
  cmp  r0, 0
  beq  @@ret
  ldr  r1, =PlaySound
  bl   ds_call_r1
@@ret:
  pop  {r0}
  bx   r0
  .pool

; refill mode: r4 = the real Julius, r6 = RAM, r7 = jt_opts
jt_refill:
  push {lr}
  mov  r1, ENT_HP
  ldrsh r0, [r4, r1]
  strh r0, [r6, JTR_REALHP]
  ldrh r2, [r7, JTO_AMOUNT]
  add  r0, r0, r2
  ldr  r2, =JT_HP_MAX
  cmp  r0, r2
  ble  @@ok
  mov  r0, r2
@@ok:
  strh r0, [r4, r1]
  mov  r0, r4
  bl   jt_cue
  mov  r0, JTP_REFILLED
  strb r0, [r6, JTR_PHASE]
  mov  r0, JTS_REFILLED
  strb r0, [r6, JTR_STATUS]
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  str  r0, [r6, JTR_FRAME]
  pop  {r0}
  bx   r0
  .pool

; twin mode: r4 = the real Julius, r6 = RAM, r7 = jt_opts. Places the twin (r5) or counts a refusal.
jt_spawn_twin:
  push {lr}
  ldr  r3, =DS_RAM_CORE_2 + JT_REC
  ldr  r0, =PlayerEntity                ; the far side of the screen from Soma
  mov  r1, ENT_SCREENX
  ldrsh r0, [r0, r1]
  mov  r2, JTO_SXLEFT
  cmp  r0, 120
  blt  @@side
  mov  r2, JTO_SXRIGHT
@@side:
  ldrsh r1, [r7, r2]
  ldr  r2, =CamX
  ldrh r2, [r2]
  add  r1, r1, r2
  strh r1, [r3, 0]                      ; x (room pixels)
  ldrh r1, [r7, JTO_Y]
  strh r1, [r3, 2]                      ; y
  mov  r1, SPAWN_UID_JULIUS
  strb r1, [r3, 4]
  mov  r1, 1
  strb r1, [r3, 5]                      ; type 1 = enemy
  mov  r1, JT_JULIUS_ID
  strb r1, [r3, 6]
  mov  r1, 0
  strb r1, [r3, 7]
  strh r1, [r3, 8]                      ; var A 0: straight into the fight (no intro, no dialogue)
  strh r1, [r3, 10]                     ; var B 0
  mov  r0, r3
  bl   ds_spawn
  ldrb r1, [r6, JTR_TRIES]
  add  r1, 1
  strb r1, [r6, JTR_TRIES]
  cmp  r0, 0
  bne  @@ok
  ldrb r2, [r7, JTO_TRIES]
  cmp  r1, r2
  bcc  @@retry
  mov  r0, JTP_FAILED                   ; give up: the real Julius fights (and falls) as in the vanilla game
  strb r0, [r6, JTR_PHASE]
  mov  r0, JTS_GAVEUP
  strb r0, [r6, JTR_STATUS]
  b    @@ret
@@retry:
  ldrb r0, [r7, JTO_RETRY]
  strb r0, [r6, JTR_DELAY]
  mov  r0, JTS_RETRY
  strb r0, [r6, JTR_STATUS]
  b    @@ret
@@ok:
  mov  r5, r0
  str  r5, [r6, JTR_TWIN]
  ldrh r1, [r7, JTO_AMOUNT]
  mov  r2, ENT_HP
  strh r1, [r5, r2]
  strh r1, [r6, JTR_TWINHP]
  mov  r2, ENT_HITCB
  ldr  r1, =jt_on_damaged | 1
  str  r1, [r5, r2]
  ldrb r1, [r5, JT_ENT_JFLAGS]          ; Grand Cross "already cast" (checked at 0x080D011A), before its first update:
  mov  r2, JT_GC_DONE                   ; the twin never casts one and fights as a phase-2 Julius from its first frame
  orr  r1, r2
  strb r1, [r5, JT_ENT_JFLAGS]
  ldr  r1, =DS_CurrentBoss              ; the twin's create made itself the "current boss": back to the real Julius
  str  r4, [r1]
  mov  r1, ENT_HP
  ldrsh r1, [r4, r1]
  strh r1, [r6, JTR_REALHP]
  ldr  r1, =FrameCounter
  ldr  r1, [r1]
  str  r1, [r6, JTR_FRAME]
  mov  r1, JTP_TWIN
  strb r1, [r6, JTR_PHASE]
  mov  r1, JTS_SPAWNED
  strb r1, [r6, JTR_STATUS]
  mov  r0, r5
  bl   jt_cue
  bl   jt_mux_wrap                      ; already this frame: the twin's create queued its page into the shared slot
@@ret:
  pop  {r0}
  bx   r0
  .pool

; phase TWIN, no twin in the room any more: r4 = the real Julius (or 0), r6 = RAM
jt_twin_gone:
  push {lr}
  mov  r0, r4                           ; Julius draws through GenericSpriteDraw again
  bl   jt_unwrap
  ldrb r1, [r6, JTR_DYING]
  mov  r2, JTS_REMOVED
  cmp  r1, 2                            ; 2 = removal running, 3 = its death effect ended: removed by us
  bcs  @@st
  mov  r2, JTS_LOST
@@st:
  strb r2, [r6, JTR_STATUS]
  mov  r0, JTP_DONE
  strb r0, [r6, JTR_PHASE]
  ldr  r1, =DS_CurrentBoss
  ldr  r2, [r1]
  ldr  r3, [r6, JTR_TWIN]
  cmp  r2, r3
  bne  @@cb
  str  r4, [r1]
@@cb:
  mov  r0, 0
  str  r0, [r6, JTR_TWIN]
  strb r0, [r6, JTR_DYING]
  pop  {r0}
  bx   r0
  .pool

; ================================================================ page multiplexer (see the header, "Graphics")
; r4 = the real Julius (or 0), r5 = the twin, r7 = jt_opts: while JTF_MUX is set, the two Juliuses draw through
; jt_draw (their afterimages are switched by jt_fresh_trails, in the draw pass of the frame that made them). Keeps
; r4-r7. Clobbers r0-r3.
jt_mux_wrap:
  push {lr}
  ldrb r0, [r7, JTO_FLAGS]
  mov  r1, JTF_MUX
  tst  r0, r1
  beq  @@ret
  mov  r0, r4
  bl   jt_wrap
  mov  r0, r5
  bl   jt_wrap
@@ret:
  pop  {r0}
  bx   r0

; r0 = entity or 0: its draw callback GenericSpriteDraw becomes jt_draw (any other callback is left alone).
; Clobbers r0-r2.
jt_wrap:
  cmp  r0, 0
  beq  @@ret
  ldr  r1, [r0, ENT_DRAW]
  ldr  r2, =JT_DrawSprite
  cmp  r1, r2
  bne  @@ret
  ldr  r1, =jt_draw | 1
  str  r1, [r0, ENT_DRAW]
  ldr  r0, =DS_RAM_JULIUSTWIN_1
  ldrh r1, [r0, JTD_WRAPS]
  add  r1, 1
  strh r1, [r0, JTD_WRAPS]
@@ret:
  bx   lr
  .pool

; r0 = entity or 0: jt_draw back to GenericSpriteDraw. Clobbers r0-r2.
jt_unwrap:
  cmp  r0, 0
  beq  @@ret
  ldr  r1, [r0, ENT_DRAW]
  ldr  r2, =jt_draw | 1
  cmp  r1, r2
  bne  @@ret
  ldr  r1, =JT_DrawSprite
  str  r1, [r0, ENT_DRAW]
@@ret:
  bx   lr
  .pool

; ---------------------------------------------------------------- draw callback (r0 = entity), UpdateEntities' draw
; pass (CallFuncInR1; the result is ignored). Draws through GenericSpriteDraw unless the body slot holds another page
; than this entity's frame needs this frame (jt_decide). Keeps r4-r7.
jt_draw:
  push {r4, r5, lr}
  mov  r4, r0
  bl   jt_decide                        ; r0 = page of the body slot this frame (0xFF: no filtering)
  cmp  r0, 0xFF
  beq  @@draw
  mov  r5, r0
  mov  r0, r4
  bl   jt_spr                           ; r0 = VRAM slot, r1 = page of this entity's frame
  ldr  r2, =DS_RAM_JULIUSTWIN_1
  ldrb r3, [r2, JTD_VSLOT]
  cmp  r0, r3
  bne  @@draw                           ; not drawn from the body slot
  cmp  r1, r5
  beq  @@draw
  cmp  r1, 0xFF
  beq  @@draw
  ldrh r0, [r2, JTD_HIDDEN]             ; not this frame: the slot holds the other Julius's page
  add  r0, 1
  strh r0, [r2, JTD_HIDDEN]
  mov  r0, 1                            ; as GenericSpriteDraw2 answers for a sprite it does not draw
  b    @@ret
@@draw:
  mov  r0, r4
  ldr  r1, =JT_DrawSprite
  bl   ds_call_r1
@@ret:
  pop  {r4, r5}
  pop  {r1}
  bx   r1
  .pool

; Once per frame (FrameCounter): the page the body slot must hold at the next VBlank. Only the two Juliuses decide
; (jt_body): one on screen -> his page; both on the same page -> that page; both on different pages -> they take turns
; (JTD_TURN flips at each such frame). The page is queued into the slot when the slot does not hold it already: after
; every page the updates of this frame queued, so it is the one the VBlank leaves in VRAM. Returns r0 = that page
; (0xFF: none on screen, no Julius, or the harness switch JTD_OFF). Keeps r4-r7. Clobbers r0-r3, r12.
jt_decide:
  push {r4-r7, lr}
  ldr  r7, =DS_RAM_JULIUSTWIN_1
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  ldr  r1, [r7, JTD_FRAME]
  cmp  r0, r1
  beq  @@known
  str  r0, [r7, JTD_FRAME]
  mov  r4, 0xFF
  ldrb r0, [r7, JTD_OFF]
  cmp  r0, 0
  bne  @@store
  ldr  r6, =DS_RAM_JULIUSTWIN
  ldr  r0, [r6, JTR_REAL]
  bl   jt_body
  mov  r4, r0                           ; Julius's page (0xFF: not drawn)
  ldr  r0, [r6, JTR_TWIN]
  bl   jt_body
  mov  r5, r0                           ; the twin's page
  bl   jt_fresh_trails                  ; an afterimage made this frame is drawn already: its page wins this frame
  cmp  r0, 0xFF
  beq  @@pick
  mov  r4, r0
  b    @@store
@@pick:
  cmp  r4, 0xFF
  bne  @@real
  mov  r4, r5                           ; only the twin (or none)
  b    @@store
@@real:
  cmp  r5, 0xFF
  beq  @@store                          ; only Julius
  cmp  r4, r5
  beq  @@store                          ; the same page: both are drawn
  ldrh r0, [r7, JTD_CONFLICTS]          ; different pages: they take turns
  add  r0, 1
  strh r0, [r7, JTD_CONFLICTS]
  ldrb r0, [r7, JTD_TURN]
  mov  r1, 1
  eor  r0, r1
  strb r0, [r7, JTD_TURN]
  cmp  r0, 0
  beq  @@store
  mov  r4, r5
@@store:
  strb r4, [r7, JTD_PAGE]
  cmp  r4, 0xFF
  beq  @@known
  ldrb r0, [r7, JTD_VSLOT]              ; does the slot hold that page already?
  mov  r1, 0
  ldr  r3, =JT_SlotPage
  bl   ds_call_r3
  cmp  r0, r4
  beq  @@known
  ldr  r0, =JT_QueuePage
  mov  r12, r0
  ldrb r0, [r7, JTD_VSLOT]
  mov  r1, 0
  mov  r2, r4
  mov  r3, 1
  bl   jt_call_ip
  ldrh r0, [r7, JTD_LOADS]
  add  r0, 1
  strh r0, [r7, JTD_LOADS]
@@known:
  ldrb r0, [r7, JTD_PAGE]
  pop  {r4-r7}
  pop  {r1}
  bx   r1
jt_call_ip:
  bx   r12
  .pool

; The afterimages of Julius or the twin (parent +0x18; AfterImage_Backdash_Omnia, made in his states 4 and 9 and by
; FUN_080D1D20) still on GenericSpriteDraw were made by an update of this frame (their first update sets that callback,
; and every older one draws through jt_draw already): LoadSprite puts a new sprite at the head of the draw list
; (FUN_08000FBC), so the draw pass has drawn them before jt_decide runs. Each of them draws through jt_draw from the
; next frame on. r0 = the page of such an afterimage drawn from the body slot (+0x58 bit 5 clear; 0xFF: none).
; One pass over the particle slots per frame (constants out of the loop). Keeps r4-r7. Clobbers r0-r3.
jt_fresh_trails:
  push {r4-r7, lr}
  ldr  r4, =DS_RAM_JULIUSTWIN
  ldr  r5, [r4, JTR_TWIN]
  ldr  r4, [r4, JTR_REAL]
  ldr  r6, =ParticleSlot0
  ldr  r7, =ParticleSlot0 + JT_PART_SLOTS * DS_ENTITY_SIZE
  mov  r0, 0xFF
  push {r0}                             ; [sp] = the result
  ldr  r3, =JT_AfterImage
@@loop:
  ldr  r0, [r6, ENT_UPDATE]
  cmp  r0, r3
  beq  @@trail
@@next:
  add  r6, DS_ENTITY_SIZE
  cmp  r6, r7
  bcc  @@loop
  pop  {r0}
  pop  {r4-r7}
  pop  {r1}
  bx   r1
@@trail:
  ldr  r0, [r6, ENT_DRAW]
  ldr  r1, =JT_DrawSprite
  cmp  r0, r1
  bne  @@next
  ldr  r0, [r6, JT_PARENT]
  cmp  r0, 0
  beq  @@next
  cmp  r0, r4
  beq  @@mine
  cmp  r0, r5
  bne  @@next
@@mine:
  mov  r0, r6
  bl   jt_wrap
  mov  r0, 0x58
  ldrb r0, [r6, r0]
  lsl  r0, r0, 26                       ; bit 5: not drawn this frame
  bmi  @@next
  mov  r0, r6
  bl   jt_spr
  ldr  r2, =DS_RAM_JULIUSTWIN_1
  ldrb r2, [r2, JTD_VSLOT]
  cmp  r0, r2
  bne  @@again
  cmp  r1, 0xFF
  beq  @@again
  str  r1, [sp]
@@again:
  ldr  r3, =JT_AfterImage               ; jt_wrap / jt_spr clobbered it
  b    @@next
  .pool

; r0 = JTR_REAL or JTR_TWIN (may be 0, or a slot that holds another entity by now). r0 = the page his frame needs when
; it is a live Julius (id 0x6E with his update or this module's pending / dying one) that GenericSpriteDraw draws this
; frame (+0x58 bit 5 clear, sprite record <= 0xEF, screen x -64..304, y -32..224, as GenericSpriteDraw2 checks); else
; 0xFF. Notes his VRAM slot in JTD_VSLOT. Clobbers r0-r3.
jt_body:
  push {r4, lr}
  mov  r4, r0
  cmp  r4, 0
  beq  @@none
  mov  r0, ENT_ENEMYID
  ldrb r0, [r4, r0]
  cmp  r0, JT_JULIUS_ID
  bne  @@none
  ldr  r0, [r4, ENT_UPDATE]
  ldr  r1, =jt_opts
  ldr  r1, [r1, JTO_UPDATE]
  cmp  r0, r1
  beq  @@live
  ldr  r1, =jt_twin_dying | 1
  cmp  r0, r1
  beq  @@live
  ldr  r1, =jt_twin_pending | 1
  cmp  r0, r1
  bne  @@none
@@live:
  mov  r0, 0x58
  ldrb r0, [r4, r0]
  lsl  r0, r0, 26                       ; bit 5: not drawn (flicker, death effect)
  bmi  @@none
  mov  r0, ENT_SCREENX
  ldrh r0, [r4, r0]
  add  r0, 64
  lsl  r0, r0, 16
  lsr  r0, r0, 16
  ldr  r1, =0x170
  cmp  r0, r1
  bhi  @@none
  mov  r0, 0x46
  ldrsh r0, [r4, r0]
  add  r0, 32
  cmp  r0, 0
  blt  @@none
  ldr  r1, =256
  cmp  r0, r1
  bgt  @@none
  mov  r0, r4
  bl   jt_spr
  cmp  r0, 0
  blt  @@none
  cmp  r1, 0xFF
  beq  @@none
  ldr  r2, =DS_RAM_JULIUSTWIN_1
  strb r0, [r2, JTD_VSLOT]
  mov  r0, r1
  b    @@ret
@@none:
  mov  r0, 0xFF
@@ret:
  pop  {r4}
  pop  {r1}
  bx   r1
  .pool

; r0 = entity: r0 = the VRAM slot of its sprite record (-1: no sprite record), r1 = the page its current frame needs
; (FUN_0803EE24's rule: frame +0x65, the first frame when out of range, byte +9 of the frame's first part; 0xFF when
; the sprite has no data). Clobbers r2, r3.
jt_spr:
  mov  r3, r0
  mov  r0, 0x64
  ldrb r1, [r3, r0]
  cmp  r1, 0xEF
  bhi  @@nospr
  ldr  r2, =JT_RamBase
  ldr  r2, [r2]
  lsl  r1, r1, 4
  add  r2, r2, r1                       ; sprite record - 0x10170 + base
  ldr  r0, =JT_SPR_VSLOT
  ldr  r0, [r2, r0]                     ; r0 = VRAM slot
  ldr  r1, =JT_SPR_DATA
  ldr  r2, [r2, r1]                     ; r2 = sprite data
  cmp  r2, 0
  beq  @@nopage
  mov  r1, 0x65
  ldrb r1, [r3, r1]                     ; frame
  ldrh r3, [r2]                         ; frames in the sprite
  ldr  r2, [r2, 4]                      ; frame table
  cmp  r1, r3
  bcs  @@first
  lsl  r1, r1, 4
  add  r2, r2, r1
@@first:
  ldr  r2, [r2, 0x0C]                   ; the frame's parts
  cmp  r2, 0
  beq  @@nopage
  ldrb r1, [r2, 9]
  bx   lr
@@nospr:
  mov  r0, 0
  sub  r0, 1
@@nopage:
  mov  r1, 0xFF
  bx   lr
  .pool

; the twin's HP ran out: r5 = twin, r6 = RAM, r7 = jt_opts. Starts its removal once its state allows it.
jt_start_removal:
  push {lr}
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, 16
  bcs  @@wait
  ldrh r1, [r7, JTO_UNSAFE]
  lsr  r1, r0
  lsl  r1, r1, 31
  bmi  @@wait
  mov  r0, r5                           ; no more hits or contact damage
  ldr  r1, =JT_ClearHitBlock
  bl   ds_call_r1
  ldrb r0, [r7, JTO_DIEFRAMES]
  strb r0, [r5, ENT_TIMER]
  ldr  r0, =jt_twin_dying | 1
  str  r0, [r5, ENT_UPDATE]
  mov  r0, 2
  strb r0, [r6, JTR_DYING]
  mov  r0, JTS_REMOVING
  strb r0, [r6, JTR_STATUS]
  ldrh r0, [r7, JTO_DIESND]
  cmp  r0, 0
  beq  @@ret
  ldr  r1, =PlaySound
  bl   ds_call_r1
  b    @@ret
@@wait:
  ldrh r0, [r6, JTR_WAITED]
  add  r0, 1
  strh r0, [r6, JTR_WAITED]
@@ret:
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- the twin's update after its HP ran out, hooks off
; (r0 = twin) Julius's own update, then jt_start_removal (which waits for a state that allows it, like the frame
; hook would). Installed by jt_on_damaged only when this module's frame hook did not run in the last dispatch.
jt_twin_pending:
  push {r4-r7, lr}
  mov  r5, r0
  ldr  r6, =DS_RAM_JULIUSTWIN
  ldr  r7, =jt_opts
  ldr  r1, [r7, JTO_UPDATE]
  bl   ds_call_r1                       ; r0 = twin: the vanilla update
  ldr  r0, [r5, ENT_UPDATE]
  ldr  r1, =jt_twin_pending | 1
  cmp  r0, r1
  bne  @@ret                            ; the hook came back and started the removal, or the entity went away
  ldrb r0, [r6, JTR_DYING]
  cmp  r0, 1
  bne  @@ret
  bl   jt_start_removal
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- the dying twin's update function (r0 = twin)
; The common enemy death effect, once per frame; when its frames run out it sets +0x59 bit 3 and UpdateEntities
; deletes the entity after this update (the sprite record is freed, the shared graphics stay). That last frame marks
; the twin gone (JTR_DYING 3), which releases the real Julius also while the frame hooks are switched off.
jt_twin_dying:
  push {r4, r5, lr}
  mov  r5, r0
  mov  r1, 15
  ldr  r2, =0x00200000                  ; x spread 32 px
  ldr  r3, =0x00300000                  ; y spread 48 px
  ldr  r4, =JT_DeathFlames
  bl   jt_call_r4
  mov  r0, 0x59
  ldrb r0, [r5, r0]
  lsl  r0, r0, 28                       ; +0x59 bit 3: the effect is over
  bpl  @@ret
  ldr  r1, =DS_RAM_JULIUSTWIN
  mov  r0, 3
  strb r0, [r1, JTR_DYING]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
jt_call_r4:
  bx   r4
  .pool

; ---------------------------------------------------------------- on-damaged callback of both Juliuses
; CheckCollisions calls it through CallFuncInR3 with r0 = this Julius, r1 = the attacker, r2 = the hit record and
; ignores the result.
jt_on_damaged:
  push {r4-r7, lr}
  mov  r4, r0
  mov  r5, r1
  mov  r6, r2
  ldr  r7, =DS_RAM_JULIUSTWIN
  mov  r0, ENT_UIDOFF
  ldrb r0, [r4, r0]
  cmp  r0, SPAWN_UID_JULIUS
  beq  @@twin
  ldrb r0, [r7, JTR_PHASE]
  cmp  r0, JTP_WAIT
  beq  @@hold
  cmp  r0, JTP_TWIN
  beq  @@hold
@@vanilla:
  bl   jt_vanilla_hit                   ; untouched vanilla (his kill path, defeat script, drops, QoL reset)
  b    @@ret
@@hold:
  cmp  r0, JTP_TWIN                     ; a twin stands or is still falling: held, hooks or not
  bne  @@hookran
  ldrb r1, [r7, JTR_DYING]
  cmp  r1, 3
  bne  @@held
  b    @@vanilla                        ; the twin is gone (its death effect ended)
@@hookran:
  bl   jt_hook_ran                      ; else only while this module's frame hook runs (the debug kill switch or
  beq  @@vanilla                        ; a test build's hook-off toggle must never leave Julius unkillable)
@@held:
  bl   jt_shielded_hit                  ; r0 = HP after the hit
  cmp  r0, 1
  bge  @@realset
  mov  r0, 1                            ; Julius cannot fall while his twin is to come or stands
  ldrh r1, [r7, JTR_HOLDS]
  add  r1, 1
  strh r1, [r7, JTR_HOLDS]
@@realset:
  mov  r1, ENT_HP
  strh r0, [r4, r1]
  ldrb r1, [r7, JTR_REALHITS]
  cmp  r1, 0xFF
  beq  @@ret
  add  r1, 1
  strb r1, [r7, JTR_REALHITS]
  b    @@ret
@@twin:
  ldrb r0, [r7, JTR_DYING]
  cmp  r0, 0
  bne  @@ret                            ; its HP ran out: hits do nothing until it is removed
  bl   jt_shielded_hit
  ldrh r1, [r7, JTR_TWINHITS]
  add  r1, 1
  strh r1, [r7, JTR_TWINHITS]
  strh r0, [r7, JTR_TWINHP]
  cmp  r0, 1
  bge  @@twinset
  mov  r0, 1                            ; removal at the next frame hook (when its state allows it)
  strb r0, [r7, JTR_DYING]
  ldrb r1, [r4, ENT_STATE]
  strb r1, [r7, JTR_KILLST]
  mov  r1, JTS_DYING
  strb r1, [r7, JTR_STATUS]
  bl   jt_hook_ran                      ; hooks off: no frame hook will remove it, its own update will
  bne  @@twinhook
  ldr  r1, =jt_twin_pending | 1
  str  r1, [r4, ENT_UPDATE]
@@twinhook:
  mov  r0, 1
@@twinset:
  mov  r1, ENT_HP
  strh r0, [r4, r1]
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; Z clear (bne) when this module's frame hook ran in the last dispatch (CORE_HOOKMASK bit DS_HOOK_JULIUSTWIN), Z set
; when it did not (hooks switched off). Clobbers r0.
jt_hook_ran:
  ldr  r0, =DS_RAM_CORE
  ldrh r0, [r0, CORE_HOOKMASK]          ; bit i = hook i ran in the last dispatch
  lsr  r0, r0, DS_HOOK_JULIUSTWIN + 1   ; C = this module's bit
  mov  r0, 0
  adc  r0, r0                           ; r0 = the bit; flags from the add: Z set when 0
  bx   lr
  .pool

; r4 = Julius, r5 = attacker, r6 = hit record, r7 = RAM. The vanilla callback with the HP lifted to JT_HP_SHIELD;
; returns r0 = the saved HP minus the damage it took (may be <= 0). The HP field itself is left as vanilla left it.
jt_shielded_hit:
  push {lr}
  mov  r1, ENT_HP
  ldrsh r0, [r4, r1]
  push {r0}
  ldr  r0, =JT_HP_SHIELD
  strh r0, [r4, r1]
  bl   jt_vanilla_hit
  mov  r1, ENT_HP
  ldrsh r1, [r4, r1]
  ldr  r0, =JT_HP_SHIELD
  sub  r0, r0, r1                       ; damage of this hit
  strh r0, [r7, JTR_LAST]
  pop  {r1}
  sub  r0, r1, r0
  pop  {r1}
  bx   r1
  .pool

; r4/r5/r6 = the callback's arguments: Julius's own on-damaged callback (from the option block)
jt_vanilla_hit:
  push {lr}
  mov  r0, r4
  mov  r1, r5
  mov  r2, r6
  ldr  r3, =jt_opts
  ldr  r3, [r3, JTO_VANILLA]
  bl   ds_call_r3
  pop  {r0}
  bx   r0
  .pool

jt_end:
.endarea
.close
