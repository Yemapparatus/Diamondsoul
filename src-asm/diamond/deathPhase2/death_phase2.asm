; death_phase2.asm - DiamondSoul "Death's second form": Death phase 2 double (mod deathPhase2Double) and Death phase 2
; +speed (mod deathPhase2Speed). armips v0.11.0, Thumb. Our own work. EXPERIMENTAL, test builds for the user.
; Research: docs/re/diamond/bosses.md section 6.1 (Death's two forms, the entity graph, the reward sphere, checked
; in the headless emulator); user guide docs/DIAMONDSOUL.md "Death's second form: the two test builds". Engine side:
; src/engines/diamond/mods/deathPhase2.ts (option block, ROM checks), deathPhase2Double.ts, deathPhase2Speed.ts.
;
; Death (enemy 0x6B, BossFlags bit 1) is one body entity (update 0x080BF5FD) for the whole fight:
;   state 0 intro, 1 first form (the translucent ghost; his body cannot be hurt, a separate first-form body entity
;   0x080BD359 with 2000 HP takes the hits; when it dies it sets bit 0 of his +0x14), 2 the transformation (substate
;   1 flies to room x 160 / screen y 96, substate 2 plays animation 6 and at its frame 48 makes the two ends of his
;   double scythe, update 0x080BC82D, linked by +0x14 = his slot), 3..6 the second form (the robed Death with the
;   scythe; his own HP, 2444 = the literal his create stores, takes the hits), 7 his death (substate 1 waits 64 frames,
;   then 4 debris pieces and the reward sphere 0x080BDFC5; the sphere grows (state 1), waits 96 frames (state 2) and
;   then calls SpawnSoulForBoss(.., 0x6B, 1) and Create_BossOrb(.., 1, ..), then shrinks (state 3) and is deleted).
;   His create also makes a sprite overlay (0x080BC299) that follows him.
;
; Frame hook 13 (DS_HOOK_DEATHPHASE2), in Death's room only (boss context: enemy id 0x6B; never in the
; [0x0200008E] & 0x40 mode, where his create only animates). The hook runs before the room entities each frame and
; not at all while the game freezes them (hit-stop, menus).
;
; DOUBLE (DPO_DOUBLE != 0):
;   * his intro or first form on screen (state 0 / 1) = a new fight (first visit, reload, soft reset): WAIT;
;   * WAIT: every boss-context gate open, the first Death in the second half of his transformation (state 2,
;     substate 2: animation 6) or later in his second form (3..6), HP > 0: ds_spawn a second Death (uid 0x3E, var A
;     0: straight into the fight, no intro, no BossFlags check) at the first's height, DPO_DX pixels beside him on the
;     side away from Soma that stays on the screen. Before it ever runs: its first-form body (made by its create)
;     is deleted, its HP set to DPO_COPYHP, and it enters the transformation where the first is (state 2 substate 2,
;     +0x5A &= ~6, animation 6, as his substate 1 ends), so both transform together and each makes his own scythe;
;     the first stays the "current boss" (0x02013220). Graphics and the room palette entries (0x0820BC1C rows 0-3)
;     are the same pairs as the first's: shared, nothing new is loaded. Refused spawns are tried again (DPO_TRIES);
;   * OUT -> DONE when ours is gone.
; ONE ORB, ONE SOUL (with DOUBLE, stateless, both kill orders): a reward sphere that reaches its waiting state (2)
;   while another Death still fights (HP > 0), another dying Death has not made his sphere yet (state 7 substate < 2)
;   or another sphere is still at or before its reward point is put straight into its shrinking state (3): it never
;   calls SpawnSoulForBoss / Create_BossOrb, so BossFlags, the fight bit, the doors, the QoL gear reset, Fuse's
;   BossLevels and the weapon-per-kill grant all wait for the last Death. Each Death still gives his EXP and drop roll
;   (EnemyCheckDrops at his killing blow). While a Death lives, the current-boss pointer is set back to a living one
;   (a dead Death's scythe ends clear it when they leave the screen).
; SPEED (DPO_PATTERN != 0): on the frames whose phase (FrameCounter & 7) has its bit set in DPO_PATTERN (0x11 = 2 of 8
;   frames = 10 updates per 8 frames = +25 %), every Death body in a second-form fight state (3..6, HP > 0), its
;   scythe ends (their states 1..8) and its overlay get one extra update from this hook, in slot order (the idea of
;   running an update twice: Xanthus's Reprise hyper mode; our own code). Never his intro, first form,
;   transformation (2) or death (7); only while every boss-context gate is open and Soma is alive. A second Death
;   (uid 0x3E) and his parts use the phase DPO_SPREAD frames later (2 for +25 %), so the two Deaths' extra work never
;   falls on the same frame (measured: the same phases made the game lag in 11 % of the frames, this 7-8 %).
; GRAPHICS (with DOUBLE; 2026-10-20, the play-test review: one Death was sometimes drawn with the other's tiles).
;   Death's graphics 0x08119498 are PAGED (gfx entry 02 04 04 02: four 8 KiB pages, 2 resident): one VRAM slot of 2
;   sub-slots x 4 units; sub-slot 0 always holds page 0 (scythe, overlay, idle frames), sub-slot 1 swaps pages 1-3.
;   His sprite (animation mode 2, FUN_0803EEFC) needs, for each frame, the page of its first part whose byte +9 is not
;   0 in sub-slot 1, and queues it (FUN_0803AA20(vslot, 1, page, 1), copied in the VBlank) when HIS frame changes. The
;   second Death shares the slot (the gfx entry is loaded already), so whenever the two Deaths show frames of
;   different swap pages one of them is drawn from the other's tiles (measured: 4 % of the second-form frames). No
;   VRAM is free for a second slot (8 KiB more). The PAGE MULTIPLEXER (as juliusTwin's, julius_twin.asm "Graphics"):
;   while the double runs, both Death bodies and their dash afterimages (FUN_080458E4, parent +0x18) draw through
;   dp_draw instead of GenericSpriteDraw (entity +0x04; set back on the first Death when the second is gone). dp_draw
;   runs in UpdateEntities' draw pass, after every update of the frame: its first call of a frame (dp_decide) picks the
;   page sub-slot 1 holds at the next VBlank and queues it after any page the updates queued; a wrapped entity whose
;   frame needs another swap page is not drawn this frame. One Death needing a swap page, or both the same one: drawn
;   as in the game; different pages: they take turns frame by frame (a 30 Hz flicker of both instead of garbled
;   tiles, only in those frames); none: the page already held, and a stale afterimage needing another one is not
;   drawn (the game itself would draw it from the wrong tiles). Hitboxes, damage and timing are untouched.
; SICKLES (DPO_SKMASK != 0; deathPhase2Sickles, 2026-10-22, the user's idea: his first form's homing sickles keep
;   coming in his second form). Research: docs/re/diamond/bosses.md 6.2. Two things stop the game's own sickle there:
;   * it breaks (state 3) whenever bit 0 of its Death's +0x14 is set (0x080BDCF8); the dying first-form body sets that
;     bit (0x080BDACC) and nothing clears it. Only his first-form state (0x080BE95E) and the sickle read it. So in his
;     second form (3..6) the hook clears it every frame, and in his death (7) sets it again: his sickles break with him;
;   * its frames (animation 16, frames 89..94) are on swap page 1 of his paged graphics and the sickle runs animation
;     mode 2, so in the second form (pages 0 / 2 / 3, never 1) it drew from his other pages and asked for page 1 in
;     his swap sub-slot when its frame changed. The sickle tiles (page 1, the first 4 tile rows = 2 KiB, every part of
;     frames 89..94) get one OBJ slot of their own: a type-0 graphics entry DP_SK_GFX (header 00 04 10 04 + the 2 KiB,
;     written by the engine from the ROM's page 1), loaded once per fight with LoadOBJTilesGfx(DP_SK_GFX, 0) (the
;     game's own loader: low-to-high search, freed at the next room change). Each sickle of this module is switched
;     right after its create: animation mode 0 (+0x5B: the draw then reads every part from its sprite record's slot,
;     the page byte ignored) and its sprite record's OBJ slot = that slot. Its create (still mode 2) may have queued
;     page 1 for his swap sub-slot: his own page is queued again behind it (dp_repage), so he is never drawn from it.
;   Spawning, as his first form does (0x080BE944-0x080BE95C): GetRoomEntitySlot(0x080BDAF1), +0x14 = his slot, +0x59
;   |= 2; its create is run at once from the hook (one extra update of that sickle on its first frame). One sickle per
;   Death in his second form (HP > 0) every DPO_SKMASK + 1 frames while every gate is open and Soma is alive (a second
;   Death of Death phase 2: double makes his own). No free OBJ slot for the tiles: no sickle this fight (status). His
;   first form and its sickles are the game's.
; The game's RNG is never used for a decision of this module.

; ---------------------------------------------------------------- vanilla (checked against the clean USA ROM)
DP_ID             equ 0x6B
DP_UID            equ SPAWN_UID_DOUBLE      ; 0x3E (another room than Double Headhunter's)
DP_REC            equ 0x18                  ; its spawn record in DS_RAM_CORE_2
DP_ST_TRANSFORM   equ 2
DP_SUB_ANIM6      equ 2                     ; transformation substate 2: animation 6, the scythe at its frame 48
DP_ANIM_TRANSFORM equ 6
DP_ST_FIRSTP2     equ 3                     ; second-form fight states 3..6
DP_ST_LASTP2      equ 6
DP_ST_DASH        equ 4                     ; second-form dash (FUN_080BEC84): the only one that makes afterimages
DP_ST_DYING       equ 7
DP_SUB_SPHERE     equ 2                     ; dying substate from which his reward sphere exists
DP_SPHERE_WAIT    equ 2                     ; sphere state that ends with SpawnSoulForBoss + Create_BossOrb
DP_SPHERE_SHRINK  equ 3
DP_SCYTHE_LAST    equ 8                     ; scythe-end states 1..8; 9 / 10 fly off after his death
DP_MODE_ALT       equ 0x40
ENT_UIDOFF        equ 0x37
ENT_SCREENX       equ 0x42
ENT_SCREENY       equ 0x46
ENT_LINK          equ 0x14                  ; u8 the parent's slot index (overlay, first-form body, scythe ends, sphere)
ENT_FLAGS59       equ 0x59                  ; bit 3: deleted after this update
ENT_FLAGS5A       equ 0x5A
.definelabel DP_DeathUpdate,   0x080BF5FD   ; enemy table 0x6B update (the engine checks it)
.definelabel DP_RobeUpdate,    0x080BD359   ; first-form body (literal 0x080BF4A0 in his create)
.definelabel DP_ScytheUpdate,  0x080BC82D   ; scythe end (literal 0x080BEACC, transformation)
.definelabel DP_OverlayUpdate, 0x080BC299   ; overlay (literal 0x080BF3B0 in his create)
.definelabel DP_SphereUpdate,  0x080BDFC5   ; reward sphere (literal 0x080BF29C, his death)
.definelabel DP_ChangeAnim,    0x0803F2C9   ; EntityChangeAnimation(entity, animation, r2, r3)
.definelabel DP_ModeByte,      0x0200008E
.definelabel DP_DrawSprite,    0x0803B9D1   ; GenericSpriteDraw(ent): the draw callback (+0x04) of his body, overlay,
                                            ; scythe ends and afterimages
.definelabel DP_AfterImage,    0x08045749   ; FUN_08045748: update of the dash afterimages (particle slots, parent +0x18)
.definelabel DP_SlotPage,      0x0803B841   ; FUN_0803B840(vslot, sub): page held by sub-slot `sub` of a paged slot
.definelabel DP_QueuePage,     0x0803AA21   ; FUN_0803AA20(vslot, sub, page, 1): queue that page into the sub-slot for
                                            ; the VBlank (the DMA queue FUN_080016D0) and note it as held
DP_SPR_VSLOT      equ 0x10178               ; sprite record (16 bytes at base + 0x10170, index entity +0x64): VRAM slot
DP_SPR_DATA       equ 0x1017C               ;   ... sprite data (u16 frames, u32 frame table at +4, 16 B per frame)
DP_SWAP_SUB       equ 1                     ; the sub-slot that swaps pages (mode 2)
DP_PART_SLOTS     equ 0x87                  ; particle slots 0x49..0xCF (the afterimages live there)
DP_PARENT         equ 0x18                  ; afterimage: its parent entity
; sickles (SICKLES)
.definelabel DP_SickleUpdate,  0x080BDAF1   ; his first form's homing sickle (literal 0x080BE980; create = its state 0)
.definelabel DP_LoadObjGfx,    0x0803B801   ; LoadOBJTilesGfx(gfx, flags) -> OBJ slot, or -1 when no run of slots is free
DP_ST_FIRST       equ 1                     ; first form (intro 0): a new fight for the sickles
DP_SK_FLAG        equ 1                     ; bit 0 of his +0x14 (halfword): set = his sickles break
DP_ANIMMODE       equ 0x5B                  ; u8 animation mode (2 = paged: asks for the frame's swap page)
DP_SPRIDX         equ 0x64                  ; u8 sprite record index (0xFF = none)
DP_SK_GFX         equ DS_SLOT_DEATHPHASE2 + 0x1000 ; the sickle tiles: type-0 graphics entry, written by the engine
DP_SK_GFX_SIZE    equ 4 + 0x800

; ---------------------------------------------------------------- option block dp_opts (written by the engine)
DPO_DOUBLE        equ 0x00   ; u8  1 = the second second-form Death (deathPhase2Double)
DPO_PATTERN       equ 0x01   ; u8  extra-update frames (deathPhase2Speed): bit p = frame phase p; 0 = off
DPO_PCT           equ 0x02   ; u8  the second Death's share of his second-form HP (spoiler / harness; DPO_COPYHP is used)
DPO_MARGIN        equ 0x03   ; u8  the second Death's screen x stays in [margin, 240 - margin]
DPO_COPYHP        equ 0x04   ; u16 the second Death's HP
DPO_DX            equ 0x06   ; s16 his distance from the first (pixels)
DPO_TRIES         equ 0x08   ; u8  refused spawns before giving up
DPO_RETRY         equ 0x09   ; u8  frames between two attempts
DPO_HP            equ 0x0A   ; u16 the second-form HP of this ROM (the create's literal; spoiler / harness)
DPO_PERCENT       equ 0x0C   ; u8  the speed-up in percent (spoiler / harness; DPO_PATTERN is used)
DPO_SPREAD        equ 0x0D   ; u8  the second Death's frame phase offset: his extra updates fall between the first's
DPO_SKMASK        equ 0x0E   ; u8  sickles in the second form (deathPhase2Sickles): one per DPO_SKMASK + 1 frames; 0 = off
DPO_SIZE          equ 0x10

; ---------------------------------------------------------------- RAM (DS_RAM_DEATHPHASE2, 0x40 bytes)
DPR_STATE         equ 0x00   ; u8  DPS_*
DPR_STATUS        equ 0x01   ; u8  DPST_* (last event, for the emulator harness)
DPR_TRIES         equ 0x02   ; u8  spawn attempts this fight
DPR_DELAY         equ 0x03   ; u8  frames until the next attempt
DPR_COPY          equ 0x04   ; u32 the second Death
DPR_ORIG          equ 0x08   ; u32 the first Death when the second came
DPR_HELD          equ 0x0C   ; u8  reward spheres retired before their reward point
DPR_PASSED        equ 0x0D   ; u8  reward spheres let through (each counted once)
DPR_FIGHTS        equ 0x0E   ; u8  fights seen
DPR_ROBES         equ 0x0F   ; u8  first-form bodies of the second Death deleted
DPR_LASTPASS      equ 0x10   ; u32 the last sphere let through
DPR_CURFIX        equ 0x14   ; u8  times the current-boss pointer was set back to a living Death
DPR_SIDE          equ 0x15   ; u8  1 = the second Death came left of the first, 2 = right, 3 = mirrored on the screen
DPR_XBODY         equ 0x16   ; u16 extra updates of Death bodies (speed)
DPR_XPART         equ 0x18   ; u16 extra updates of scythe ends and overlays (speed)
DPR_SPARE         equ 0x1A   ; u16
DPR_XTRA          equ 0x1C   ; u32 extra updates in all (speed)
DPR_XFRAMES       equ 0x20   ; u32 frames with at least one extra update (speed)
DPR_SPAWNF        equ 0x24   ; u32 FrameCounter when the second Death came
; page multiplexer (DOUBLE; see the header, GRAPHICS): DPR_MUX + DPM_* (addressed from DS_RAM_DEATHPHASE2 + DPR_MUX)
DPR_MUX           equ 0x28
DPM_FRAME         equ 0x00   ; u32 FrameCounter of the last decision (one decision per frame)
DPM_PAGE          equ 0x04   ; u8  page sub-slot 1 holds at the next VBlank (0xFF: no filtering this frame)
DPM_VSLOT         equ 0x05   ; u8  Death's VRAM slot (from his body's sprite record)
DPM_TURN          equ 0x06   ; u8  whose turn in the next conflict (bit 0: 0 the first body found, 1 the second)
DPM_OFF           equ 0x07   ; u8  harness switch, written only by the emulator scripts: non-zero = no filtering
DPM_CONFLICTS     equ 0x08   ; u16 frames with two Deaths drawn needing different swap pages (they took turns)
DPM_HIDDEN        equ 0x0A   ; u16 draws skipped (a wrapped entity whose swap page sub-slot 1 does not hold)
DPM_LOADS         equ 0x0C   ; u16 page loads queued by the multiplexer
DPM_WRAPS         equ 0x0E   ; u16 draw callbacks switched to dp_draw (bodies and afterimages)
DPM_BOTH          equ 0x10   ; u16 frames with both Deaths on the screen
DPM_DASH          equ 0x12   ; u8  1 = a Death dashed in the last decision (afterimages can still be new)
; sickles (SICKLES): DPR_SK + DPK_* (addressed from DS_RAM_DEATHPHASE2 + DPR_SK)
DPR_SK            equ 0x3C
DPK_COUNT         equ 0x00   ; u8  frames counted while a Death fights in his second form
DPK_SLOT          equ 0x01   ; u8  OBJ slot of the sickle tiles this fight (0xFF: not loaded)
DPK_STATUS        equ 0x02   ; u8  DPSK_* (last event, for the emulator harness)
DPK_MADE          equ 0x03   ; u8  sickles made this fight (wraps)
DPR_SIZE          equ 0x40

.if DPR_SIZE > DS_RAM_DEATHPHASE2_SIZE
  .error "deathPhase2 RAM block too small"
.endif

DPS_IDLE          equ 0
DPS_WAIT          equ 1
DPS_OUT           equ 2      ; the second Death was placed
DPS_DONE          equ 3      ; the second Death is gone
DPS_FAILED        equ 4      ; the second Death could not be placed

DPST_NONE         equ 0
DPST_WAIT         equ 1      ; a fight started
DPST_SPAWNED      equ 2
DPST_RETRY        equ 3      ; Load_Entity refused the second Death: trying again
DPST_GAVEUP       equ 4
DPST_COPYGONE     equ 5

DPSK_NONE         equ 0
DPSK_ARMED        equ 1      ; the sickle tiles are loaded: sickles come
DPSK_NOVRAM       equ 2      ; no free OBJ slot for the sickle tiles: no sickle this fight
DPSK_REFUSED      equ 3      ; the last sickle was refused (no room slot, or its create found no affine matrix)

; ================================================================ module slot
.create OUT_DEATHPHASE2_CODE, DS_SLOT_DEATHPHASE2
.area DS_SLOT_DEATHPHASE2_SIZE

.align 4
dp_opts:
  .byte 0                               ; +0x00 double (engine)
  .byte 0                               ; +0x01 speed pattern (engine)
  .byte 100                             ; +0x02 second Death HP % (engine; the registry default)
  .byte 24                              ; +0x03 screen margin
  .halfword 0                           ; +0x04 second Death HP (engine)
  .halfword 96                          ; +0x06 distance from the first
  .byte 3                               ; +0x08 tries
  .byte 20                              ; +0x09 retry delay
  .halfword 0                           ; +0x0A second-form HP of the ROM (engine)
  .byte 0                               ; +0x0C speed percent (engine)
  .byte 2                               ; +0x0D the second Death's phase offset (engine)
  .byte 0, 0
dp_opts_end:
.if dp_opts_end - dp_opts != DPO_SIZE
  .error "dp_opts size"
.endif

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
dp_frame:
  push {r4-r7, lr}
  mov  r4, r0                           ; r4 = boss context
  ldr  r7, =dp_opts
  ldrb r0, [r4, BC_BOSSID]
  cmp  r0, DP_ID
  bne  @@out
  ldr  r1, =DP_ModeByte
  ldrb r0, [r1]
  mov  r1, DP_MODE_ALT
  tst  r0, r1
  bne  @@out
  ldr  r6, =DS_RAM_DEATHPHASE2
  ldrb r0, [r7, DPO_DOUBLE]
  cmp  r0, 0
  beq  @@speed
  bl   dp_double
  bl   dp_gate
@@speed:
  ldrb r0, [r7, DPO_PATTERN]
  cmp  r0, 0
  beq  @@sickles
  bl   dp_speed
@@sickles:
  ldrb r0, [r7, DPO_SKMASK]
  cmp  r0, 0
  beq  @@out
  bl   dp_sickles
@@out:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- the second Death
; r4 = boss context, r6 = RAM, r7 = dp_opts; clobbers r0-r3, r5.
dp_double:
  push {lr}
  sub  sp, 4
  bl   dp_find                          ; r5 = the first Death, r0 = ours (0 = none)
  str  r0, [sp]
  cmp  r5, 0
  beq  @@state
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, DP_ST_TRANSFORM
  bcs  @@state                          ; transforming or later
  ldrb r0, [r6, DPR_STATE]              ; his intro or first form: a new fight
  cmp  r0, DPS_WAIT
  beq  @@state
  bl   dp_new_fight
@@state:
  ldrb r0, [r6, DPR_STATE]
  cmp  r0, DPS_WAIT
  beq  @@wait
  cmp  r0, DPS_OUT
  bne  @@ret
  ldr  r0, [sp]
  cmp  r0, 0
  bne  @@out
  ldr  r0, [r6, DPR_ORIG]               ; ours is gone: the first Death draws through GenericSpriteDraw again
  bl   dp_unwrap
  mov  r0, DPS_DONE
  strb r0, [r6, DPR_STATE]
  mov  r0, DPST_COPYGONE
  strb r0, [r6, DPR_STATUS]
  b    @@ret
@@out:
  bl   dp_wrap                          ; ours (r0) and the first (r5) draw through dp_draw (the multiplexer)
  mov  r0, r5
  bl   dp_wrap
  b    @@ret
@@wait:
  cmp  r5, 0
  beq  @@ret
  ldr  r0, [sp]
  cmp  r0, 0
  bne  @@adopt                          ; ours is already there (our RAM was reset in the room): keep it
  ldrb r0, [r4, BC_GATES]
  mov  r1, BCG_ELIGIBLE
  tst  r0, r1
  beq  @@ret
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, DP_ST_TRANSFORM
  bne  @@later
  ldrb r0, [r5, ENT_SUBSTATE]
  cmp  r0, DP_SUB_ANIM6
  bne  @@ret                            ; still flying to his spot
  b    @@alive
@@later:
  sub  r0, DP_ST_FIRSTP2
  cmp  r0, DP_ST_LASTP2 - DP_ST_FIRSTP2
  bhi  @@ret                            ; first form, dying, or another mode
@@alive:
  mov  r1, ENT_HP
  ldrsh r0, [r5, r1]
  cmp  r0, 0
  ble  @@ret
  ldrb r0, [r6, DPR_DELAY]
  cmp  r0, 0
  beq  @@spawn
  sub  r0, 1
  strb r0, [r6, DPR_DELAY]
  b    @@ret
@@spawn:
  bl   dp_spawn_copy
  b    @@ret
@@adopt:
  str  r0, [r6, DPR_COPY]
  str  r5, [r6, DPR_ORIG]
  mov  r0, DPS_OUT
  strb r0, [r6, DPR_STATE]
@@ret:
  add  sp, 4
  pop  {r0}
  bx   r0

; Room slots: r5 = the first Death body (his update, id 0x6B) that is not ours, r0 = ours (uid 0x3E); 0 = none.
; Clobbers r1-r3.
dp_find:
  mov  r5, 0
  mov  r0, 0
  push {r0, r4}
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
  ldr  r4, =DP_DeathUpdate
@@loop:
  ldr  r1, [r0]
  cmp  r1, r4
  bne  @@next
  mov  r2, ENT_ENEMYID
  ldrb r1, [r0, r2]
  cmp  r1, DP_ID
  bne  @@next
  mov  r2, ENT_UIDOFF
  ldrb r1, [r0, r2]
  cmp  r1, DP_UID
  bne  @@orig
  ldr  r1, [sp]
  cmp  r1, 0
  bne  @@next
  str  r0, [sp]
  b    @@next
@@orig:
  cmp  r5, 0
  bne  @@next
  mov  r5, r0
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  pop  {r0, r4}
  bx   lr
  .pool

; r6 = RAM: a new fight
dp_new_fight:
  mov  r0, DPS_WAIT
  strb r0, [r6, DPR_STATE]
  mov  r0, DPST_WAIT
  strb r0, [r6, DPR_STATUS]
  mov  r0, 0
  strb r0, [r6, DPR_TRIES]
  strb r0, [r6, DPR_DELAY]
  str  r0, [r6, DPR_COPY]
  str  r0, [r6, DPR_ORIG]
  strb r0, [r6, DPR_HELD]
  strb r0, [r6, DPR_PASSED]
  strb r0, [r6, DPR_ROBES]
  str  r0, [r6, DPR_LASTPASS]
  strb r0, [r6, DPR_CURFIX]
  strb r0, [r6, DPR_SIDE]
  str  r0, [r6, DPR_SPAWNF]
  ldrb r0, [r6, DPR_FIGHTS]
  add  r0, 1
  strb r0, [r6, DPR_FIGHTS]
  bx   lr

; r5 = the first Death, r6 = RAM, r7 = dp_opts: places the second Death or counts a refusal. Preserves r4.
dp_spawn_copy:
  push {r4, lr}
  mov  r1, ENT_SCREENX
  ldrsh r0, [r5, r1]                    ; r0 = his screen x
  mov  r2, DPO_DX
  ldrsh r2, [r7, r2]
  sub  r1, r0, r2                       ; r1 = the left spot
  add  r2, r0, r2                       ; r2 = the right spot
  ldrb r3, [r7, DPO_MARGIN]
  mov  r4, 0                            ; bit 0 = the left spot is on the screen, bit 1 = the right one
  cmp  r1, r3
  blt  @@noleft
  mov  r4, 1
@@noleft:
  push {r0}
  mov  r0, 240
  sub  r0, r0, r3
  cmp  r2, r0
  pop  {r0}
  bgt  @@noright
  add  r4, 2
@@noright:
  cmp  r4, 3
  bne  @@one
  push {r0}                             ; both fit: the one farther from Soma
  ldr  r3, =PlayerEntity
  mov  r0, ENT_SCREENX
  ldrsh r3, [r3, r0]
  sub  r0, r1, r3
  bpl  @@absl
  neg  r0, r0
@@absl:
  push {r0}
  sub  r0, r2, r3
  bpl  @@absr
  neg  r0, r0
@@absr:
  pop  {r3}                             ; r3 = |left - Soma|, r0 = |right - Soma|
  cmp  r3, r0
  pop  {r0}
  bge  @@left
  b    @@right
@@one:
  cmp  r4, 1
  beq  @@left
  cmp  r4, 2
  beq  @@right
  mov  r1, 240                          ; neither fits (not with the default tuning): mirrored on the screen
  sub  r1, r1, r0
  mov  r4, 3
  b    @@x
@@left:
  mov  r4, 1
  b    @@x
@@right:
  mov  r1, r2
  mov  r4, 2
@@x:
  strb r4, [r6, DPR_SIDE]
  ldr  r3, =DS_RAM_CORE_2 + DP_REC
  ldr  r0, =CamX
  ldrh r0, [r0]
  add  r1, r1, r0
  strh r1, [r3, 0]                      ; x (room pixels)
  mov  r1, ENT_SCREENY
  ldrsh r1, [r5, r1]
  ldr  r0, =CamY
  ldrh r0, [r0]
  add  r1, r1, r0
  strh r1, [r3, 2]                      ; y (room pixels): the first one's height
  mov  r1, DP_UID
  strb r1, [r3, 4]
  mov  r1, 1
  strb r1, [r3, 5]                      ; type 1 = enemy
  mov  r1, DP_ID
  strb r1, [r3, 6]
  mov  r1, 0
  strb r1, [r3, 7]
  strh r1, [r3, 8]                      ; var A 0: straight into the fight (no intro, no BossFlags check)
  strh r1, [r3, 10]                     ; var B 0
  mov  r0, r3
  bl   ds_spawn
  ldrb r1, [r6, DPR_TRIES]
  add  r1, 1
  strb r1, [r6, DPR_TRIES]
  cmp  r0, 0
  bne  @@ok
  ldrb r2, [r7, DPO_TRIES]
  cmp  r1, r2
  bcc  @@retry
  mov  r0, DPS_FAILED
  strb r0, [r6, DPR_STATE]
  mov  r0, DPST_GAVEUP
  strb r0, [r6, DPR_STATUS]
  b    @@ret
@@retry:
  ldrb r0, [r7, DPO_RETRY]
  strb r0, [r6, DPR_DELAY]
  mov  r0, DPST_RETRY
  strb r0, [r6, DPR_STATUS]
  b    @@ret
@@ok:
  mov  r4, r0                           ; r4 = ours (its create ran; none of its entities has run yet)
  str  r4, [r6, DPR_COPY]
  str  r5, [r6, DPR_ORIG]
  bl   dp_drop_robe                     ; its first-form body: deleted before its set-up
  ldrh r1, [r7, DPO_COPYHP]
  strh r1, [r4, ENT_HP]
  mov  r0, r4                           ; as the transformation's substate 1 ends: +0x5A &= ~6, animation 6
  add  r0, ENT_FLAGS5A
  ldrb r1, [r0]
  mov  r2, 6
  bic  r1, r2
  strb r1, [r0]
  mov  r0, DP_ST_TRANSFORM
  strb r0, [r4, ENT_STATE]
  mov  r0, DP_SUB_ANIM6
  strb r0, [r4, ENT_SUBSTATE]
  ldr  r0, =DP_ChangeAnim
  mov  r12, r0
  mov  r0, r4
  mov  r1, DP_ANIM_TRANSFORM
  mov  r2, 2
  mov  r3, 0
  bl   dp_bx_r12
  ldr  r1, =DS_CurrentBoss              ; its create made itself the current boss: the first one stays it
  str  r5, [r1]
  mov  r0, r4                           ; both draw through the multiplexer from this frame on
  bl   dp_wrap
  mov  r0, r5
  bl   dp_wrap
  ldr  r1, =FrameCounter
  ldr  r1, [r1]
  str  r1, [r6, DPR_SPAWNF]
  mov  r0, DPS_OUT
  strb r0, [r6, DPR_STATE]
  mov  r0, DPST_SPAWNED
  strb r0, [r6, DPR_STATUS]
@@ret:
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

dp_bx_r12:
  bx   r12

; r4 = ours, r6 = RAM: deletes the first-form body its create made (+0x14 = its slot, still in its set-up state 0).
; Preserves r4.
dp_drop_robe:
  push {r5, lr}
  ldrb r2, [r4, ENT_SLOT]
  ldr  r5, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r0, [r5]
  ldr  r1, =DP_RobeUpdate
  cmp  r0, r1
  bne  @@next
  ldrb r0, [r5, ENT_LINK]
  cmp  r0, r2
  bne  @@next
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, 0
  bne  @@next
  push {r2, r3}
  mov  r0, r5
  ldr  r1, =DeleteEntity
  bl   ds_call_r1
  pop  {r2, r3}
  ldrb r0, [r6, DPR_ROBES]
  add  r0, 1
  strb r0, [r6, DPR_ROBES]
@@next:
  add  r5, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  pop  {r5}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- one orb, one soul
; r6 = RAM. Every reward sphere in its waiting state is checked; preserves r4-r7.
dp_gate:
  push {r4, r5, lr}
  ldr  r5, =RoomEntitySlot0
  mov  r4, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r0, [r5]
  ldr  r1, =DP_SphereUpdate
  cmp  r0, r1
  bne  @@next
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, DP_SPHERE_WAIT
  bne  @@next
  mov  r0, r5
  bl   dp_hold
  cmp  r0, 0
  beq  @@pass
  mov  r0, DP_SPHERE_SHRINK             ; retired before its reward point: no soul, no orb, no BossFlags, the fight goes on
  strb r0, [r5, ENT_STATE]
  ldrb r0, [r6, DPR_HELD]
  add  r0, 1
  strb r0, [r6, DPR_HELD]
  b    @@next
@@pass:
  ldr  r0, [r6, DPR_LASTPASS]
  cmp  r0, r5
  beq  @@next
  str  r5, [r6, DPR_LASTPASS]
  ldrb r0, [r6, DPR_PASSED]
  add  r0, 1
  strb r0, [r6, DPR_PASSED]
@@next:
  add  r5, DS_ENTITY_SIZE
  sub  r4, 1
  bne  @@loop
  bl   dp_fix_boss
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r0 = a sphere in its waiting state -> r0 = 1: hold it back (another Death still fights, another dying Death has not
; made his sphere yet, or another sphere is still at or before its reward point: the reward comes with that one).
dp_hold:
  push {r4-r6, lr}
  mov  r6, r0
  ldr  r4, =RoomEntitySlot0
  mov  r5, DS_ROOM_SLOT_COUNT
@@loop:
  cmp  r4, r6
  beq  @@next
  ldr  r0, [r4]
  ldr  r1, =DP_DeathUpdate
  cmp  r0, r1
  bne  @@sphere
  mov  r1, ENT_ENEMYID
  ldrb r0, [r4, r1]
  cmp  r0, DP_ID
  bne  @@next
  mov  r1, ENT_HP
  ldrsh r0, [r4, r1]
  cmp  r0, 0
  bgt  @@hold                           ; another Death still fights
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, DP_ST_DYING
  bne  @@next
  ldrb r0, [r4, ENT_SUBSTATE]
  cmp  r0, DP_SUB_SPHERE
  bcc  @@hold                           ; another Death is dying and has not made his sphere yet
  b    @@next
@@sphere:
  ldr  r1, =DP_SphereUpdate
  cmp  r0, r1
  bne  @@next
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, DP_SPHERE_WAIT
  bls  @@hold                           ; another sphere is still at or before its reward point
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
  mov  r0, 0
  b    @@ret
@@hold:
  mov  r0, 1
@@ret:
  pop  {r4-r6}
  pop  {r1}
  bx   r1
  .pool

; r6 = RAM: while a Death lives, the current-boss pointer (soul code reads it) points at a living Death. Preserves
; r4-r7.
dp_fix_boss:
  push {r4, r5, lr}
  ldr  r0, =DS_CurrentBoss
  ldr  r0, [r0]
  bl   dp_alive_death
  cmp  r0, 0
  bne  @@ret
  ldr  r4, =RoomEntitySlot0
  mov  r5, DS_ROOM_SLOT_COUNT
@@loop:
  mov  r0, r4
  bl   dp_alive_death
  cmp  r0, 0
  beq  @@next
  ldr  r0, =DS_CurrentBoss
  str  r4, [r0]
  ldrb r0, [r6, DPR_CURFIX]
  add  r0, 1
  strb r0, [r6, DPR_CURFIX]
  b    @@ret
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r0 = entity or 0 -> r0 = 1 if it is a Death body (his update, id 0x6B) with HP > 0. Clobbers r1, r2.
dp_alive_death:
  cmp  r0, 0
  beq  @@no
  ldr  r1, [r0]
  ldr  r2, =DP_DeathUpdate
  cmp  r1, r2
  bne  @@no
  mov  r2, ENT_ENEMYID
  ldrb r1, [r0, r2]
  cmp  r1, DP_ID
  bne  @@no
  mov  r2, ENT_HP
  ldrsh r1, [r0, r2]
  cmp  r1, 0
  ble  @@no
  mov  r0, 1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr
  .pool

; ---------------------------------------------------------------- +speed in the second form
; r4 = boss context, r6 = RAM, r7 = dp_opts. Preserves r4-r7. The first Death (and any Death of the room's own record)
; takes his extra updates on the frames whose phase (FrameCounter & 7) has its bit in DPO_PATTERN, the second Death
; (uid 0x3E) on the phases DPO_SPREAD later: their extra work falls on different frames (both +25 % each).
dp_speed:
  push {r4, r5, lr}
  ldrb r0, [r4, BC_GATES]
  mov  r1, BCG_ELIGIBLE
  tst  r0, r1
  beq  @@ret
  ldr  r0, =PlayerHP
  ldrh r0, [r0]
  cmp  r0, 0
  beq  @@ret
  ldrb r2, [r7, DPO_PATTERN]
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  mov  r3, 0                            ; r3 bit 0: the first Death's phase is active, bit 1: the second's
  mov  r1, 7
  and  r1, r0
  push {r2}
  lsr  r2, r1
  lsr  r2, r2, 1
  pop  {r2}                             ; (pop keeps the flags)
  bcc  @@nofirst
  mov  r3, 1
@@nofirst:
  ldrb r1, [r7, DPO_SPREAD]
  add  r0, r0, r1
  mov  r1, 7
  and  r1, r0
  lsr  r2, r1
  lsr  r2, r2, 1
  bcc  @@nosecond
  add  r3, 2
@@nosecond:
  cmp  r3, 0
  beq  @@ret                            ; not an extra-update frame
  mov  r0, 0
  push {r0, r3}                         ; [sp] = extra updates this frame, [sp + 4] = the active phases
  ldr  r4, =RoomEntitySlot0
  mov  r5, DS_ROOM_SLOT_COUNT
@@loop:
  mov  r0, r4
  bl   dp_speed_kind                    ; r0 = 0 no / 1 a Death body / 2 one of his parts, r1 = that Death
  cmp  r0, 0
  beq  @@next
  mov  r2, ENT_UIDOFF
  ldrb r1, [r1, r2]
  mov  r2, 1                            ; the first Death's phase ...
  cmp  r1, DP_UID
  bne  @@phase
  mov  r2, 2                            ; ... or the second's
@@phase:
  ldr  r1, [sp, 4]
  tst  r1, r2
  beq  @@next
  push {r0}
  mov  r0, r4
  ldr  r1, [r4]
  bl   ds_call_r1                       ; one more run of the game's own update
  pop  {r0}
  ldr  r1, [sp]
  add  r1, 1
  str  r1, [sp]
  cmp  r0, 1
  bne  @@part
  ldrh r1, [r6, DPR_XBODY]
  add  r1, 1
  strh r1, [r6, DPR_XBODY]
  b    @@next
@@part:
  ldrh r1, [r6, DPR_XPART]
  add  r1, 1
  strh r1, [r6, DPR_XPART]
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
  pop  {r0, r3}
  cmp  r0, 0
  beq  @@ret
  ldr  r1, [r6, DPR_XTRA]
  add  r1, r1, r0
  str  r1, [r6, DPR_XTRA]
  ldr  r1, [r6, DPR_XFRAMES]
  add  r1, 1
  str  r1, [r6, DPR_XFRAMES]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r0 = entity -> r0 = 1 for a Death body in his second form, 2 for a scythe end (states 1..8) or an overlay (past its
; set-up) of such a Death, 0 otherwise (also a free slot or one marked for deletion); r1 = that Death body. Clobbers
; r2, r3.
dp_speed_kind:
  push {lr}
  mov  r3, r0                           ; r3 = the entity
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@no
  mov  r2, r0
  add  r2, ENT_FLAGS59
  ldrb r2, [r2]
  lsr  r2, r2, 4                        ; bit 3 -> carry
  bcs  @@no
  ldr  r2, =DP_DeathUpdate
  cmp  r1, r2
  bne  @@part
  bl   dp_second_form                   ; a Death body: his own Death
  mov  r1, r3
  b    @@ret
@@part:
  ldr  r2, =DP_ScytheUpdate
  cmp  r1, r2
  beq  @@scythe
  ldr  r2, =DP_OverlayUpdate
  cmp  r1, r2
  bne  @@no
  ldrb r1, [r0, ENT_STATE]
  cmp  r1, 0
  beq  @@no
  b    @@parent
@@scythe:
  ldrb r1, [r0, ENT_STATE]
  sub  r1, 1
  cmp  r1, DP_SCYTHE_LAST - 1
  bhi  @@no
@@parent:
  ldrb r0, [r3, ENT_LINK]               ; its Death body (slot index)
  mov  r1, DS_ENTITY_SIZE
  mul  r0, r1
  ldr  r1, =EntitySlots
  add  r0, r0, r1
  mov  r3, r0                           ; r3 = its Death
  bl   dp_second_form
  mov  r1, r3
  cmp  r0, 0
  beq  @@ret
  mov  r0, 2
  b    @@ret
@@no:
  mov  r0, 0
@@ret:
  pop  {r2}
  bx   r2
  .pool

; r0 = entity -> r0 = 1 if it is a Death body (his update, id 0x6B) in a second-form fight state (3..6) with HP > 0.
; Clobbers r1, r2.
dp_second_form:
  ldr  r1, [r0]
  ldr  r2, =DP_DeathUpdate
  cmp  r1, r2
  bne  @@no
  mov  r2, ENT_ENEMYID
  ldrb r1, [r0, r2]
  cmp  r1, DP_ID
  bne  @@no
  ldrb r1, [r0, ENT_STATE]
  sub  r1, DP_ST_FIRSTP2
  cmp  r1, DP_ST_LASTP2 - DP_ST_FIRSTP2
  bhi  @@no
  mov  r2, ENT_HP
  ldrsh r1, [r0, r2]
  cmp  r1, 0
  ble  @@no
  mov  r0, 1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr
  .pool

; ---------------------------------------------------------------- sickles in the second form (header, SICKLES)
; r4 = boss context, r6 = RAM, r7 = dp_opts. Preserves r4-r7.
dp_sickles:
  push {r4-r7, lr}                      ; [sp] = the boss context
  add  r6, DPR_SK                       ; r6 = the sickles' RAM (restored by the pop)
  mov  r5, 0                            ; r5 = Death bodies fighting in their second form
  ldr  r4, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@scan:
  ldr  r0, [r4]
  ldr  r1, =DP_DeathUpdate
  cmp  r0, r1
  bne  @@snext
  mov  r1, ENT_ENEMYID
  ldrb r0, [r4, r1]
  cmp  r0, DP_ID
  bne  @@snext
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, DP_ST_FIRST
  bhi  @@notnew
  mov  r0, 0                            ; his intro or first form: a new fight
  strb r0, [r6, DPK_COUNT]
  strb r0, [r6, DPK_STATUS]
  strb r0, [r6, DPK_MADE]
  mov  r0, 0xFF
  strb r0, [r6, DPK_SLOT]
  b    @@snext
@@notnew:
  cmp  r0, DP_ST_DYING
  bne  @@notdying
  ldrh r0, [r4, ENT_LINK]               ; dying: his sickles break
  mov  r1, DP_SK_FLAG
  orr  r0, r1
  strh r0, [r4, ENT_LINK]
  b    @@snext
@@notdying:
  sub  r0, DP_ST_FIRSTP2
  cmp  r0, DP_ST_LASTP2 - DP_ST_FIRSTP2
  bhi  @@snext                          ; the transformation (2) or another mode
  ldrh r0, [r4, ENT_LINK]               ; second form: his sickles fly
  lsr  r0, r0, 1
  lsl  r0, r0, 1
  strh r0, [r4, ENT_LINK]
  mov  r1, ENT_HP
  ldrsh r0, [r4, r1]
  cmp  r0, 0
  ble  @@snext
  add  r5, 1
@@snext:
  add  r4, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@scan
  cmp  r5, 0
  beq  @@ret
  ldr  r0, [sp]
  ldrb r0, [r0, BC_GATES]
  mov  r1, BCG_ELIGIBLE
  tst  r0, r1
  beq  @@ret
  ldr  r0, =PlayerHP
  ldrh r0, [r0]
  cmp  r0, 0
  beq  @@ret
  ldrb r0, [r6, DPK_COUNT]
  add  r0, 1
  strb r0, [r6, DPK_COUNT]
  ldrb r1, [r7, DPO_SKMASK]
  tst  r0, r1
  bne  @@ret                            ; not a spawn frame
  ldrb r0, [r6, DPK_SLOT]
  cmp  r0, 0xFF
  bne  @@tiles
  ldrb r0, [r6, DPK_STATUS]
  cmp  r0, DPSK_NOVRAM
  beq  @@ret                            ; no room for the tiles this fight
  ldr  r0, =DP_SK_GFX
  mov  r1, 0
  ldr  r3, =DP_LoadObjGfx
  bl   ds_call_r3                       ; r0 = OBJ slot or -1
  cmp  r0, 0
  bge  @@loaded
  mov  r0, DPSK_NOVRAM
  strb r0, [r6, DPK_STATUS]
  b    @@ret
@@loaded:
  strb r0, [r6, DPK_SLOT]
  mov  r0, DPSK_ARMED
  strb r0, [r6, DPK_STATUS]
@@tiles:
  ldr  r4, =RoomEntitySlot0
  mov  r5, DS_ROOM_SLOT_COUNT
@@loop:
  mov  r0, r4
  bl   dp_second_form                   ; a Death body in his second form, HP > 0
  cmp  r0, 0
  beq  @@next
  mov  r0, r4
  bl   dp_sickle_one
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r0 = a Death body in his second form, r6 = RAM + DPR_SK (DPK_SLOT = the tiles' OBJ slot): one sickle for him, as his first
; form makes them, its create run at once, then switched to the sickle tiles. Preserves r4-r7. Clobbers r0-r3.
dp_sickle_one:
  push {r4, r5, lr}
  mov  r5, r0                           ; r5 = his body
  ldr  r0, =DP_SickleUpdate
  ldr  r1, =GetRoomEntitySlot
  bl   ds_call_r1                       ; r0 = the new entity, 0 = no room slot
  cmp  r0, 0
  beq  @@refused
  mov  r4, r0
  ldrb r0, [r5, ENT_SLOT]
  strb r0, [r4, ENT_LINK]               ; +0x14 = his slot (0x080BE950)
  mov  r1, r4
  add  r1, ENT_FLAGS59
  ldrb r0, [r1]
  mov  r2, 2
  orr  r0, r2
  strb r0, [r1]                         ; +0x59 |= 2 (0x080BE958)
  mov  r0, r4
  ldr  r1, [r4]
  bl   ds_call_r1                       ; its create: his graphics and palette, the sprite, an affine matrix
  ldr  r0, [r4]
  ldr  r1, =DP_SickleUpdate
  cmp  r0, r1
  bne  @@gone                           ; it deleted itself (no affine matrix)
  mov  r1, DP_SPRIDX
  ldrb r0, [r4, r1]
  cmp  r0, 0xEF
  bhi  @@gone
  mov  r2, 0
  mov  r1, DP_ANIMMODE
  strb r2, [r4, r1]                     ; animation mode 0: no page requests, every part from the record's slot
  ldr  r2, =RamBasePtr
  ldr  r2, [r2]
  lsl  r0, r0, 4
  add  r2, r2, r0
  ldr  r1, =DP_SPR_VSLOT
  ldrb r0, [r6, DPK_SLOT]
  str  r0, [r2, r1]                     ; its sprite record's OBJ slot = the sickle tiles
  ldrb r0, [r6, DPK_MADE]
  add  r0, 1
  strb r0, [r6, DPK_MADE]
  b    @@repage
@@gone:
  mov  r0, DPSK_REFUSED
  strb r0, [r6, DPK_STATUS]
@@repage:
  mov  r0, r5                           ; its create may have asked for page 1 in his swap sub-slot
  bl   dp_repage
  b    @@ret
@@refused:
  mov  r0, DPSK_REFUSED
  strb r0, [r6, DPK_STATUS]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r0 = a Death body: when his current frame needs a swap page (dp_spr) that his swap sub-slot does not hold, that
; page is queued again (behind any page queued before it this frame). Clobbers r0-r3.
dp_repage:
  push {r4, lr}
  bl   dp_spr                           ; r0 = VRAM slot (-1: none), r1 = swap page (0: none, 0xFF: no sprite data)
  cmp  r0, 0
  blt  @@ret
  cmp  r1, 0
  beq  @@ret
  cmp  r1, 0xFF
  beq  @@ret
  mov  r4, r0
  push {r1}
  mov  r1, DP_SWAP_SUB
  ldr  r3, =DP_SlotPage
  bl   ds_call_r3                       ; r0 = the page it holds
  pop  {r2}
  cmp  r0, r2
  beq  @@ret
  ldr  r0, =DP_QueuePage
  mov  r12, r0
  mov  r0, r4
  mov  r1, DP_SWAP_SUB
  mov  r3, 1
  bl   dp_bx_r12
@@ret:
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

; ================================================================ page multiplexer (DOUBLE; header, GRAPHICS)
; r0 = entity or 0: its draw callback GenericSpriteDraw becomes dp_draw (any other callback is left alone).
; Clobbers r0-r2.
dp_wrap:
  cmp  r0, 0
  beq  @@ret
  ldr  r1, [r0, ENT_DRAW]
  ldr  r2, =DP_DrawSprite
  cmp  r1, r2
  bne  @@ret
  ldr  r1, =dp_draw | 1
  str  r1, [r0, ENT_DRAW]
  ldr  r0, =DS_RAM_DEATHPHASE2 + DPR_MUX
  ldrh r1, [r0, DPM_WRAPS]
  add  r1, 1
  strh r1, [r0, DPM_WRAPS]
@@ret:
  bx   lr
  .pool

; r0 = entity or 0: dp_draw back to GenericSpriteDraw (a Death body only: the slot may hold another entity by now).
; Clobbers r0-r2.
dp_unwrap:
  cmp  r0, 0
  beq  @@ret
  ldr  r1, [r0]
  ldr  r2, =DP_DeathUpdate
  cmp  r1, r2
  bne  @@ret
  ldr  r1, [r0, ENT_DRAW]
  ldr  r2, =dp_draw | 1
  cmp  r1, r2
  bne  @@ret
  ldr  r1, =DP_DrawSprite
  str  r1, [r0, ENT_DRAW]
@@ret:
  bx   lr
  .pool

; ---------------------------------------------------------------- draw callback (r0 = entity), UpdateEntities' draw
; pass (CallFuncInR1; the result is ignored). Draws through GenericSpriteDraw unless sub-slot 1 holds another page than
; this entity's frame needs this frame (dp_decide). Keeps r4-r7.
dp_draw:
  push {r4, r5, lr}
  mov  r4, r0
  bl   dp_decide                        ; r0 = page of sub-slot 1 this frame (0xFF: no filtering)
  cmp  r0, 0xFF
  beq  @@draw
  mov  r5, r0
  mov  r0, r4
  bl   dp_spr                           ; r0 = VRAM slot, r1 = swap page of this entity's frame (0: none)
  ldr  r2, =DS_RAM_DEATHPHASE2 + DPR_MUX
  ldrb r3, [r2, DPM_VSLOT]
  cmp  r0, r3
  bne  @@draw                           ; not drawn from Death's slot
  cmp  r1, 0
  beq  @@draw                           ; page 0 only (sub-slot 0, always resident)
  cmp  r1, 0xFF
  beq  @@draw
  cmp  r1, r5
  beq  @@draw
  ldrh r0, [r2, DPM_HIDDEN]             ; not this frame: sub-slot 1 holds another page
  add  r0, 1
  strh r0, [r2, DPM_HIDDEN]
  mov  r0, 1                            ; as GenericSpriteDraw2 answers for a sprite it does not draw
  b    @@ret
@@draw:
  mov  r0, r4
  ldr  r1, =DP_DrawSprite
  bl   ds_call_r1
@@ret:
  pop  {r4, r5}
  pop  {r1}
  bx   r1
  .pool

; Once per frame (FrameCounter): the page sub-slot 1 must hold at the next VBlank. A dash afterimage made this frame
; (drawn already) decides; else the two Death bodies (DPR_ORIG / DPR_COPY, set when the second came) drawn this frame:
; one needing a swap page -> his page; both the same -> that page; different -> they take turns (DPM_TURN flips at
; each such frame); none -> the page sub-slot 1 holds already (a stale afterimage needing another one is then not
; drawn). The page is queued when the sub-slot does not hold it yet: after every page the updates of this frame
; queued, so it is the one the VBlank leaves in VRAM. Returns r0 = that page (0xFF: no Death body, or the harness
; switch DPM_OFF). Cheap: two bodies, and the particle slots only while one dashes (state 4 makes the afterimages;
; also the frame after). Keeps r4-r7. Clobbers r0-r3, r12.
dp_decide:
  push {r4-r7, lr}
  ldr  r7, =DS_RAM_DEATHPHASE2 + DPR_MUX
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  ldr  r1, [r7, DPM_FRAME]
  cmp  r0, r1
  beq  @@known
  str  r0, [r7, DPM_FRAME]
  mov  r4, 0xFF
  ldrb r0, [r7, DPM_OFF]
  cmp  r0, 0
  bne  @@store
  ldr  r6, =DS_RAM_DEATHPHASE2
  ldr  r0, [r6, DPR_ORIG]
  bl   dp_claim                         ; r0 = the first's swap page (0: none; 0xFF: not drawn), r1 = flags
  mov  r4, r0
  push {r1}
  ldr  r0, [r6, DPR_COPY]
  bl   dp_claim
  mov  r5, r0                           ; r5 = the second's
  pop  {r0}
  orr  r1, r0                           ; bit 0: a Death body, bit 1: one dashes
  cmp  r1, 0
  bne  @@bodies
  mov  r4, 0xFF                         ; no Death: no filtering
  b    @@store
@@bodies:
  mov  r6, r1
  cmp  r4, 0xFF
  beq  @@nboth
  cmp  r5, 0xFF
  beq  @@nboth
  ldrh r0, [r7, DPM_BOTH]
  add  r0, 1
  strh r0, [r7, DPM_BOTH]
@@nboth:
  lsr  r1, r6, 1                        ; dashing now ...
  ldrb r0, [r7, DPM_DASH]               ; ... or in the frame before
  strb r1, [r7, DPM_DASH]
  orr  r0, r1
  cmp  r0, 0
  beq  @@pick                           ; no afterimage can be new
  bl   dp_fresh_trails                  ; an afterimage made this frame is drawn already: its page wins this frame
  cmp  r0, 0
  beq  @@pick
  mov  r4, r0
  b    @@have
@@pick:
  cmp  r4, 0xFF                         ; (0xFF = not drawn and 0 = no swap page both mean "no claim")
  beq  @@onlyb
  cmp  r4, 0
  beq  @@onlyb
  cmp  r5, 0xFF
  beq  @@have                           ; only the first one claims a page
  cmp  r5, 0
  beq  @@have
  cmp  r4, r5
  beq  @@have                           ; the same page: both are drawn
  ldrh r0, [r7, DPM_CONFLICTS]          ; different pages: they take turns
  add  r0, 1
  strh r0, [r7, DPM_CONFLICTS]
  ldrb r0, [r7, DPM_TURN]
  mov  r1, 1
  eor  r0, r1
  strb r0, [r7, DPM_TURN]
  cmp  r0, 0
  beq  @@have
  mov  r4, r5
  b    @@have
@@onlyb:
  mov  r4, r5
  cmp  r4, 0xFF
  beq  @@held
  cmp  r4, 0
  bne  @@have
@@held:
  ldrb r0, [r7, DPM_VSLOT]              ; nobody claims a swap page: keep the one held (stale afterimages filtered)
  mov  r1, DP_SWAP_SUB
  ldr  r3, =DP_SlotPage
  bl   ds_call_r3
  mov  r4, r0
  b    @@store
@@have:
  ldrb r0, [r7, DPM_VSLOT]              ; does sub-slot 1 hold that page already?
  mov  r1, DP_SWAP_SUB
  ldr  r3, =DP_SlotPage
  bl   ds_call_r3
  cmp  r0, r4
  beq  @@store
  ldr  r0, =DP_QueuePage
  mov  r12, r0
  ldrb r0, [r7, DPM_VSLOT]
  mov  r1, DP_SWAP_SUB
  mov  r2, r4
  mov  r3, 1
  bl   dp_bx_r12
  ldrh r0, [r7, DPM_LOADS]
  add  r0, 1
  strh r0, [r7, DPM_LOADS]
@@store:
  strb r4, [r7, DPM_PAGE]
@@known:
  ldrb r0, [r7, DPM_PAGE]
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; The dash afterimages of a Death body (parent +0x18) still on GenericSpriteDraw were made by an update of this frame
; (their first update sets that callback; every older one draws through dp_draw already): LoadSprite puts a new
; sprite at the head of the draw list (FUN_08000FBC), so the draw pass has drawn them before dp_decide runs. Each of
; them draws through dp_draw from the next frame on. r0 = the swap page of such an afterimage drawn from Death's slot
; (+0x58 bit 5 clear; 0: none). One pass over the particle slots per frame. Keeps r4-r7. Clobbers r0-r3.
dp_fresh_trails:
  push {r4-r7, lr}
  ldr  r6, =ParticleSlot0
  ldr  r7, =ParticleSlot0 + DP_PART_SLOTS * DS_ENTITY_SIZE
  ldr  r4, =DP_AfterImage
  ldr  r5, =DP_DrawSprite
  mov  r0, 0
  push {r0}                             ; [sp] = the result
@@loop:
  ldr  r0, [r6, ENT_UPDATE]
  cmp  r0, r4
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
  cmp  r0, r5
  bne  @@next
  ldr  r0, [r6, DP_PARENT]
  ldr  r1, =RoomEntitySlot0             ; the parent must be a Death body (a room slot with his update)
  cmp  r0, r1
  bcc  @@next
  ldr  r1, =ParticleSlot0
  cmp  r0, r1
  bcs  @@next
  ldr  r1, [r0]
  ldr  r2, =DP_DeathUpdate
  cmp  r1, r2
  bne  @@next
  mov  r0, r6
  bl   dp_wrap
  mov  r0, 0x58
  ldrb r0, [r6, r0]
  lsl  r0, r0, 26                       ; bit 5: not drawn this frame
  bmi  @@next
  mov  r0, r6
  bl   dp_spr
  ldr  r2, =DS_RAM_DEATHPHASE2 + DPR_MUX
  ldrb r2, [r2, DPM_VSLOT]
  cmp  r0, r2
  bne  @@next
  cmp  r1, 0xFF
  beq  @@next
  cmp  r1, 0
  beq  @@next
  str  r1, [sp]
  b    @@next
  .pool

; r0 = entity or 0 -> r0 = its swap page this frame (dp_body; 0xFF: not a Death body or not drawn), r1 = 0 not a Death
; body, 1 a Death body, 3 a Death body dashing (state 4: he makes afterimages). Clobbers r2, r3.
dp_claim:
  push {r4, lr}
  mov  r4, 0
  cmp  r0, 0
  beq  @@none
  ldr  r1, [r0]
  ldr  r2, =DP_DeathUpdate
  cmp  r1, r2
  bne  @@none
  mov  r2, ENT_ENEMYID
  ldrb r1, [r0, r2]
  cmp  r1, DP_ID
  bne  @@none
  mov  r4, 1
  ldrb r1, [r0, ENT_STATE]
  cmp  r1, DP_ST_DASH
  bne  @@body
  mov  r4, 3
@@body:
  bl   dp_body
  b    @@ret
@@none:
  mov  r0, 0xFF
@@ret:
  mov  r1, r4
  pop  {r4}
  pop  {r2}
  bx   r2
  .pool

; r0 = a Death body: r0 = the swap page his frame needs (0: none) when GenericSpriteDraw draws him this frame (+0x58
; bit 5 clear, sprite record <= 0xEF, screen x -64..304, y -32..224, as GenericSpriteDraw2 checks), else 0xFF. Notes
; his VRAM slot in DPM_VSLOT. Clobbers r0-r3.
dp_body:
  push {r4, lr}
  mov  r4, r0
  mov  r0, 0x58
  ldrb r0, [r4, r0]
  lsl  r0, r0, 26                       ; bit 5: not drawn (flicker, death)
  bmi  @@none
  mov  r0, ENT_SCREENX
  ldrh r0, [r4, r0]
  add  r0, 64
  lsl  r0, r0, 16
  lsr  r0, r0, 16
  ldr  r1, =0x170
  cmp  r0, r1
  bhi  @@none
  mov  r0, ENT_SCREENY
  ldrsh r0, [r4, r0]
  add  r0, 32
  cmp  r0, 0
  blt  @@none
  ldr  r1, =256
  cmp  r0, r1
  bgt  @@none
  mov  r0, r4
  bl   dp_spr
  cmp  r0, 0
  blt  @@none
  cmp  r1, 0xFF
  beq  @@none
  ldr  r2, =DS_RAM_DEATHPHASE2 + DPR_MUX
  strb r0, [r2, DPM_VSLOT]
  mov  r0, r1
  b    @@ret
@@none:
  mov  r0, 0xFF
@@ret:
  pop  {r4}
  pop  {r1}
  bx   r1
  .pool

; r0 = entity: r0 = the VRAM slot of its sprite record (-1: no sprite record), r1 = the swap page its current frame
; needs (FUN_0803EEFC's rule: frame +0x65, the first frame when out of range, the byte +9 of the first part whose page
; is not 0; 0 = none; 0xFF when the sprite has no data). Clobbers r2, r3.
dp_spr:
  mov  r3, r0
  mov  r0, 0x64
  ldrb r1, [r3, r0]
  cmp  r1, 0xEF
  bhi  @@nospr
  ldr  r2, =RamBasePtr
  ldr  r2, [r2]
  lsl  r1, r1, 4
  add  r2, r2, r1                       ; sprite record - 0x10170 + base
  ldr  r0, =DP_SPR_VSLOT
  ldr  r0, [r2, r0]                     ; r0 = VRAM slot
  ldr  r1, =DP_SPR_DATA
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
  ldrb r3, [r2, 5]                      ; parts in the frame
  ldr  r2, [r2, 0x0C]                   ; the frame's parts
  cmp  r2, 0
  beq  @@nopage
  mov  r1, 0
@@part:
  cmp  r3, 0
  beq  @@ret                            ; every part on page 0
  ldrb r1, [r2, 9]
  cmp  r1, 0
  bne  @@ret
  add  r2, 12
  sub  r3, 1
  b    @@part
@@ret:
  bx   lr
@@nospr:
  mov  r0, 0
  sub  r0, 1
@@nopage:
  mov  r1, 0xFF
  bx   lr
  .pool

dp_end:
.if dp_end > DP_SK_GFX
  .error "deathPhase2 code runs into the sickle tiles (DP_SK_GFX)"
.endif
.if DP_SK_GFX + DP_SK_GFX_SIZE > DS_SLOT_DEATHPHASE2 + DS_SLOT_DEATHPHASE2_SIZE
  .error "the sickle tiles do not fit the deathPhase2 slot"
.endif
.endarea
.close
