; double_balore_together.asm - DiamondSoul "Double Balore (stacked)" (registry id doubleBaloreTogether; armips v0.11.0,
; Thumb). Our own work. EXPERIMENTAL, a test build. Research: docs/re/diamond/double-balore.md (the spike: sections 3-5;
; this module: sections 11-14) and docs/re/diamond/double-balore-phase2.md (the phase-2 spike); user guide
; docs/DIAMONDSOUL.md "Double Balore (stacked)". Engine side: src/engines/diamond/mods/doubleBaloreTogether.ts (option
; block, checks, spoiler). Double Balore (second round), which shares the spawn record, is retired and never written.
;
; Two Balores at the same time. The spike (double-balore.md 4.2-4.6) found what breaks and what the fixes are; here
; every fix is tied to the game's own state, not to frame counts:
;   1. palettes. The room has four OBJ palette entries (0x0A-0x0D); one Balore uses all four (body, left hand, right
;      hand, phase-2 attacks), and LoadPalette (0x08068264) matches pointer AND row byte, which Balore's fades rewrite.
;      A plain copy therefore gets -1, which Balore never checks: his hand's fade then writes a row byte into the
;      player entity (the crash). Guard A (dbt_loadpal, BLs at his five LoadPalette calls through DS_TRAMP_BALOREPAL):
;      a second body takes the entry of the body already there, a second hand the entry of the hand already on its
;      side, and -1 never reaches his code (any entry holding his palette is used instead);
;   2. shared fades. The two now share an entry per role, so one fading would fade the other (black survivor after the
;      first death, dark fists after a phase-2 retract). Guard B (dbt_fade, BLs at his four fade calls through
;      DS_TRAMP_BALOREFADE): while a body in state 2/3 or a drawn hand in states 2-7 (they do not fade) uses the entry,
;      a fade step of another user keeps that steady row (row byte written back, steady colours loaded). One Balore
;      alone, or two fading together (their entries run in step), fade exactly as in the game. Before a dying body's
;      own fade, the frame hook moves him to a hand entry nobody draws with any more (option), so he fades out there
;      (never to the attack entry: his attacks ask LoadPalette for its row 16 again);
;   3. orphans. A body dying in phase 2 leaves his hidden hands (state 9) and their arms waiting for a command: they
;      leave through their own exits (hand state 10, arm state 3) while he dies;
;   4. hand anchors. Each hand's room anchor (+0x24, vanilla immediates 64 / 448) follows its own body (option block);
;   5. rewards. The first body to reach his reward substate while the other Balore is still there is deleted at once,
;      as BaloreUpdate does right after his SpawnSoulForBoss / Create_BossOrb: one orb, one soul, BossFlags bit 6 and
;      the fight bit's end only with the last death. No gate at the reward functions (Double Headhunter owns those).
; Plus: the copy is spawned the frame after the first body appears (his cutscene's last step creates it), so both run
; their entry (hands fly in, the bodies descend and fade in) together on shared entries. The stacked placement (the
; default since 2026-10-20) spawns the copy on the original's spot and neither moves nor mirrors anyone; the retired
; placements stay as option bits: the original moves to his side (mirrored), the copy may be mirrored (h-flip of his
; body, pupil and hit-flash part; his right half unflipped). "Current boss" stays on a Balore that is up.
; Phase 2, both at once at the game's own rate (DBTF_CAPACITY; docs/re/diamond/double-balore-phase2.md): each Balore
; fires his eye beams on his own vanilla schedule. Two of them need about 57 room slots at their peak and the room has
; 46 (one alone peaks at 30), and every spawn that finds no slot silently fails (fewer floor flames: an easier fight).
; So, while the copy is up (DBTS_FIGHT / DBTS_ONE):
;   6. the hidden fists and arms of a body in phase 2 leave through their own exits (hand state 10, arm state 3): they
;      wait for a command phase 2 never sends and their hitboxes are never checked (inert);
;   7. his four phase-2 room spawns (two flares, the eye beam, each floor flame; BLs at his GetRoomEntitySlot calls
;      through DS_TRAMP_BALORESLOT) take a particle slot (0x49..0xCF: updated, drawn and collision-checked like a room
;      slot) once the room is down to DBTO_ROOMKEEP free slots (what one Balore leaves free), as long as more than
;      DBTO_PRESERVE particle slots stay free (the reward orb and soul, Soma's attacks, effects); every spawn is counted;
;   8. (stacked) the dust of the copy's fist slams: two slams' 32 dust particles (purely visual) cost more CPU than the
;      frame has (measured in lockstep: 132 lag frames of 3600 with Soma idle, against 22 with the copy a frame behind
;      and 0 without the dust): while both are in phase 1, the copy's hands make no dust (BL at the slam's dust call
;      FUN_08045DC8 0x080B49BC through DS_TRAMP_BALOREEMBER); the original's dust is drawn as in the game;
;   8a. (stacked, 2026-10-20: the user's "different attack seeds") the copy's fists choose their strikes from their own
;      random stream: the one random choice of a fist (FUN_080B4780, the end of its wind-up: strike at once or after a
;      second wind-up; BL at its FUN_08000AB0 call 0x080B47DA through DS_TRAMP_BALOREEMBER) draws, for a hand of the
;      copy, from a private xorshift32 seeded at his spawn with the engine's per-seed word (DBTO_FISTSEED, from the
;      DiamondSoul stream "doubleBaloreTogether/fists"); the original's hands draw from the game's RNG as in the game.
;      The bodies stay in step (same place, same bob, merged faces: the eye is the one shared hurtbox), the two pairs
;      of fists punch on their own timing and meet only by chance;
;   8b. the embers his floor flames leave (purely visual smoke; BLs at the flame's two Particle_Create calls through
;      DS_TRAMP_BALOREEMBER) are left out while both are up when born far off screen, while DBTO_EMBERCAP of them exist,
;      or while they and his floor flames together reach DBTO_EMBERBUDGET (counted once a frame by the hook): two
;      Balores' embers cost more CPU than the game has (lag), the flames themselves are untouched;
;   9. the eye beam's looping hum (one sound for all beams) is not stopped by a beam that ends while another one still
;      sweeps (BL at the beam's stop call through DS_TRAMP_BALOREHUM);
;  10. the OBJ line budget (BL at the game loop's Sprite_Update call through DS_TRAMP_BALOREOBJ, dbt_obj): the GBA draws
;      at most 1210 sprite cycles per scanline and drops the sprites after that in OAM order, and two Balores go over
;      it (his faces, last in OAM, and eye-beam segments lost scanlines). While both are up the frame's shadow OAM is
;      fitted: in both phases a sprite of his that is pixel for pixel an earlier one (stacked: the copy's face, or a fist
;      lying exactly on the other's while the two fists and arms of that side are also the same entities field for field,
;      hitboxes included: dbt_fist_gate) is drawn once and sprites wholly outside the view are disabled; in phase 2 purely
;      visual ones (generic particles, his flares) are left out of a frame on the scanlines that are still over, and
;      floor flames that overflow by themselves (only with the speed roll's +75 / +100 %) alternate their order every
;      other frame.
; The throttle (dbt_throttle; a test option, off by default) can still make them take turns with their eye beams.
;
; Frame hook 10 (DS_HOOK_DOUBLEBALORETOGETHER), Balore's room only (boss context id 0x6D, not the [0x0200008E] & 0x40
; mode). It runs before the room entities and not at all while they are frozen (hit-stop, menus), so it always sees
; the state they left. The two guards run inside Balore's own updates, at the moment of the load or the fade, so they
; hold under freezes, the speed roll's double updates and any frame timing. The game's RNG is never used for a decision
; of this module (the original's fists keep drawing from it, as in the game; the copy's never do).

; ---------------------------------------------------------------- vanilla (checked against the clean USA ROM)
DBT_ID            equ 0x6D
DBT_UID           equ SPAWN_UID_RESERVED     ; 0x3C (record DS_RAM_CORE_2 + 0, shared with the second-round mod)
DBT_REC           equ 0x00
DBT_DYING         equ 4                      ; his death state (substates 0-6; rewards at the end of 6)
DBT_PHASE2        equ 3                      ; phase 2 (FUN_080B5860): substate 1 counts down to the next eye beam
DBT_P2_WAIT       equ 1
DBT_HAND_HIDDEN   equ 9                      ; hand: hidden, waiting for command 1 (never sent in phase 2)
DBT_HAND_RETIRE   equ 10                     ; hand: heap block and affine matrix freed, deleted
DBT_ARM_RETIRE    equ 3                      ; arm: affine matrix freed, deleted
DBT_MODE_ALT      equ 0x40                   ; [0x0200008E] & 0x40: the alternative mode (BaloreUpdate state 5)
DBT_PARTICLES     equ 135                    ; particle slots 0x49..0xCF (ParticleSlot0), right after the room slots
PAL_FIRST         equ 0x0A                   ; room OBJ palette entries 0x0A..0x0D (LoadPalette)
PAL_COUNT         equ 4
ENT_TIMER         equ 0x0D
ENT_OWNER         equ 0x18                   ; u32 parts, hands, arms: their body
ENT_HANDOF        equ 0x14                   ; u32 arm: its hand
ENT_ANCHORX       equ 0x24                   ; s16 hand: room x anchor of its keyframe script
ENT_PALENT        equ 0x2C                   ; u8  room OBJ palette entry (LoadPalette's result; bodies, hands, attacks)
ENT_UIDOFF        equ 0x37
ENT_F58           equ 0x58                   ; bit 5 not drawn, bit 6 h-flip
ENT_F5A           equ 0x5A                   ; bits 3-6 OBJ palette of the sprite
F58_HIDDEN        equ 0x20
F58_HFLIP         equ 0x40
F5A_PALMASK       equ 0x78
.definelabel DBT_ModeByte,    0x0200008E
.definelabel DBT_PalPtrs,     0x020003E0     ; u32[4] palette pointer of entries 0x0A..0x0D
.definelabel DBT_PalRows,     0x020003F0     ; u8[4] row ("sub") of entries 0x0A..0x0D
.definelabel DBT_LoadPalette, 0x08068265     ; r0 palette, r1 row -> r0 entry 0x0A..0x0D or -1
.definelabel DBT_PalCopy,     0x0803C7B5     ; FUN_0803C7B4: r0 palette, r1 row, r2 count, r3 entry (colours -> buffer)
.definelabel DBT_Cutscene,    0x080B6881     ; BaloreCutscene (literal 0x080B67C4)
.definelabel DBT_HandUpd,     0x080B4C7D     ; his hand (literal 0x080B4FD0)
.definelabel DBT_ArmUpd,      0x080B4A29     ; its arm (literal 0x080B5054)
.definelabel DBT_PupilUpd,    0x080B41E1     ; body part 1 (literal 0x080B5D68)
.definelabel DBT_HalfUpd,     0x080B4371     ; body part 2, the h-flipped right half (literal 0x080B5D6C)
.definelabel DBT_Part3Upd,    0x080B44C5     ; body part 3, the hit flash (literal 0x080B5D70)
.definelabel DBT_SweepUpd,    0x080B53F9     ; his phase-2 eye beam (FUN_080B53F8; literal 0x080B5924), +0x18 = his body
.definelabel DBT_FlameUpd,    0x080B5225     ; its floor flames (FUN_080B5224; literal 0x080B55C4), +0x18 = his body
.definelabel DBT_FlareUpd,    0x080B5095     ; his phase-2 flares (FUN_080B5094; literal 0x080B58F0)
.definelabel DBT_ParticleUpd, 0x08045C9D     ; Particle_Create's generic particle (literal 0x08045D50): his embers
.definelabel DBT_DustCreate,  0x08045DC9     ; FUN_08045DC8(x, y, animation, palette): a fist's slam dust particle
.definelabel DBT_DustReturn,  0x080B49C1     ; the return address of the dust call (DS_SITE_DBTDUST + 4, Thumb)
.definelabel DBT_GameRand,    0x08000AB1     ; FUN_08000AB0: the game's RNG step (state 0x02000008), r0 = the new state
.definelabel DBT_RandReturn,  0x080B47DF     ; the return address of a fist's wind-up choice (DS_SITE_DBTHANDRAND + 4, Thumb)
.definelabel DBT_HitboxTable, 0x03001A58     ; 8 bytes per hitbox index (+0x73): the hitbox, then the hurtbox (SetHitbox)
.definelabel DBT_StopLoop,    0x08013E19     ; FUN_08013E18: r0 = a looping sound to stop (the eye beam's hum 0x66)
.definelabel DBT_SpriteUpdate, 0x0803DF71    ; Sprite_Update (FUN_0803DF70): the frame's sprite list -> shadow OAM
.definelabel DBT_ShadowOam,   0x03000C58     ; shadow OAM (128 x 8 B; literal 0x0803DFD8), copied to OAM by FUN_0803E594
.definelabel DBT_OamCount,    0x030019D8     ; u16 x 2: sprites queued this frame (Sprite_Clearing zeroes it; entries from there
                                             ; on stay parked at x 480)
.definelabel DBT_DispCnt,     0x04000000     ; REG_DISPCNT (bit 5: H-blank interval free)
.definelabel DBT_VCount,      0x04000006     ; REG_VCOUNT (the scanline being drawn, 0..227)
OAM_ENTRIES       equ 128
OAM_VIEW_W        equ 240
OAM_VIEW_H        equ 160
OAM_PARKED_Y      equ 24                     ; a particle above this line is never left out (the HUD's rows)

; ---------------------------------------------------------------- the nineteen call sites (vanilla, then the patch)
.create OUT_EXPECT_DBTPALBODY, DS_SITE_DBTPALBODY
  bl   0x08068264                       ; FUN_080B45C0: LoadPalette(0x0820B92C, 7) of a fight body
.close
.create OUT_EXPECT_DBTPALHAND, DS_SITE_DBTPALHAND
  bl   0x08068264                       ; hand state 0: LoadPalette(0x0820B92C, 15)
.close
.create OUT_EXPECT_DBTPALBEAM, DS_SITE_DBTPALBEAM
  bl   0x08068264                       ; FUN_080B5094 (phase-2 flare): LoadPalette(0x0820B92C, 16)
.close
.create OUT_EXPECT_DBTPALFLAME, DS_SITE_DBTPALFLAME
  bl   0x08068264                       ; FUN_080B5224 (floor flame): LoadPalette(0x0820B92C, 16)
.close
.create OUT_EXPECT_DBTPALSWEEP, DS_SITE_DBTPALSWEEP
  bl   0x08068264                       ; FUN_080B53F8 (eye beam): LoadPalette(0x0820B92C, 16)
.close
.create OUT_EXPECT_DBTFADEHANDIN, DS_SITE_DBTFADEHANDIN
  bl   0x0803C7B4                       ; FUN_080B46FC: hand fade-in, rows 15 -> 8
.close
.create OUT_EXPECT_DBTFADEHANDOUT, DS_SITE_DBTFADEHANDOUT
  bl   0x0803C7B4                       ; hand state 8: retract fade, rows 8 -> 15
.close
.create OUT_EXPECT_DBTFADEENTRY, DS_SITE_DBTFADEENTRY
  bl   0x0803C7B4                       ; FUN_080B569C substate 2: the body's descent, rows 7 -> 0
.close
.create OUT_EXPECT_DBTFADEDEATH, DS_SITE_DBTFADEDEATH
  bl   0x0803C7B4                       ; FUN_080B594C substate 4: the body's death fade, rows 0 -> 7
.close
.create OUT_EXPECT_DBTSLOTFLAREA, DS_SITE_DBTSLOTFLAREA
  bl   0x0806DFF8                       ; FUN_080B5860 substate 0: GetRoomEntitySlot(flare)
.close
.create OUT_EXPECT_DBTSLOTFLAREB, DS_SITE_DBTSLOTFLAREB
  bl   0x0806DFF8                       ; ... the second flare
.close
.create OUT_EXPECT_DBTSLOTBEAM, DS_SITE_DBTSLOTBEAM
  bl   0x0806DFF8                       ; FUN_080B5860 substate 1 at timer 0: GetRoomEntitySlot(eye beam)
.close
.create OUT_EXPECT_DBTSLOTFLAME, DS_SITE_DBTSLOTFLAME
  bl   0x0806DFF8                       ; FUN_080B53F8 (eye beam) every 4 frames: GetRoomEntitySlot(floor flame)
.close
.create OUT_EXPECT_DBTEMBERBURN, DS_SITE_DBTEMBERBURN
  bl   0x08045CEC                       ; FUN_080B5224 (floor flame) state 2: Particle_Create (an ember)
.close
.create OUT_EXPECT_DBTEMBERDIE, DS_SITE_DBTEMBERDIE
  bl   0x08045CEC                       ; ... state 3 at timer 8 / 4 / 0: Particle_Create (an ember)
.close
.create OUT_EXPECT_DBTHUMSTOP, DS_SITE_DBTHUMSTOP
  bl   0x08013E18                       ; FUN_080B53F8 state 3: stop the looping hum 0x66
.close
.create OUT_EXPECT_DBTOBJ, DS_SITE_DBTOBJ
  bl   0x0803DF70                       ; the game loop (FUN_080001F4): Sprite_Update, once a frame after UpdateGameState
.close
.create OUT_EXPECT_DBTDUST, DS_SITE_DBTDUST
  bl   0x08045DC8                       ; FUN_080B4850 substate 3 (a fist's slam): one of its 16 dust particles
.close
.create OUT_EXPECT_DBTHANDRAND, DS_SITE_DBTHANDRAND
  bl   0x08000AB0                       ; FUN_080B4780 (hand state 5, the end of a wind-up): the random strike choice
.close

.create OUT_DBT_PALBODY, DS_SITE_DBTPALBODY
  bl   DS_TRAMP_BALOREPAL
.close
.create OUT_DBT_PALHAND, DS_SITE_DBTPALHAND
  bl   DS_TRAMP_BALOREPAL
.close
.create OUT_DBT_PALBEAM, DS_SITE_DBTPALBEAM
  bl   DS_TRAMP_BALOREPAL
.close
.create OUT_DBT_PALFLAME, DS_SITE_DBTPALFLAME
  bl   DS_TRAMP_BALOREPAL
.close
.create OUT_DBT_PALSWEEP, DS_SITE_DBTPALSWEEP
  bl   DS_TRAMP_BALOREPAL
.close
.create OUT_DBT_FADEHANDIN, DS_SITE_DBTFADEHANDIN
  bl   DS_TRAMP_BALOREFADE
.close
.create OUT_DBT_FADEHANDOUT, DS_SITE_DBTFADEHANDOUT
  bl   DS_TRAMP_BALOREFADE
.close
.create OUT_DBT_FADEENTRY, DS_SITE_DBTFADEENTRY
  bl   DS_TRAMP_BALOREFADE
.close
.create OUT_DBT_FADEDEATH, DS_SITE_DBTFADEDEATH
  bl   DS_TRAMP_BALOREFADE
.close
.create OUT_DBT_SLOTFLAREA, DS_SITE_DBTSLOTFLAREA
  bl   DS_TRAMP_BALORESLOT
.close
.create OUT_DBT_SLOTFLAREB, DS_SITE_DBTSLOTFLAREB
  bl   DS_TRAMP_BALORESLOT
.close
.create OUT_DBT_SLOTBEAM, DS_SITE_DBTSLOTBEAM
  bl   DS_TRAMP_BALORESLOT
.close
.create OUT_DBT_SLOTFLAME, DS_SITE_DBTSLOTFLAME
  bl   DS_TRAMP_BALORESLOT
.close
.create OUT_DBT_EMBERBURN, DS_SITE_DBTEMBERBURN
  bl   DS_TRAMP_BALOREEMBER
.close
.create OUT_DBT_EMBERDIE, DS_SITE_DBTEMBERDIE
  bl   DS_TRAMP_BALOREEMBER
.close
.create OUT_DBT_DUST, DS_SITE_DBTDUST
  bl   DS_TRAMP_BALOREEMBER                 ; (shared with the embers: dbt_ember tells the two apart by the return address)
.close
.create OUT_DBT_HANDRAND, DS_SITE_DBTHANDRAND
  bl   DS_TRAMP_BALOREEMBER                 ; (shared too: FUN_08000AB0 takes no argument, r12 is caller-saved there)
.close
.create OUT_DBT_HUMSTOP, DS_SITE_DBTHUMSTOP
  bl   DS_TRAMP_BALOREHUM
.close
.create OUT_DBT_OBJ, DS_SITE_DBTOBJ
  bl   DS_TRAMP_BALOREOBJ
.close

; LoadPalette takes r0/r1 only and r3 is dead at every one of its call sites (caller-saved, clobbered by the call).
.create OUT_DBT_PALTRAMP, DS_TRAMP_BALOREPAL
  ldr  r3, [r15, 0]
  bx   r3
  .word dbt_loadpal | 1
.close
; FUN_0803C7B4 takes r0-r3: the jump goes through r12 (caller-saved, no argument).
.create OUT_DBT_FADETRAMP, DS_TRAMP_BALOREFADE
  push {r0}
  ldr  r0, [r15, 8]
  mov  r12, r0
  pop  {r0}
  bx   r12
  .halfword 0
  .word dbt_fade | 1
.close
; GetRoomEntitySlot takes r0 only; r1-r3 are dead at its four phase-2 call sites (each result goes to r2 and r3 is
; written before it is read; the callee clobbers r0-r3 anyway).
.create OUT_DBT_SLOTTRAMP, DS_TRAMP_BALORESLOT
  ldr  r3, [r15, 0]
  bx   r3
  .word dbt_slot | 1
.close
; Particle_Create takes r0-r3: the jump goes through r12 (caller-saved; GetEntitySlot inside it clobbers it).
.create OUT_DBT_EMBERTRAMP, DS_TRAMP_BALOREEMBER
  push {r0}
  ldr  r0, [r15, 8]
  mov  r12, r0
  pop  {r0}
  bx   r12
  .halfword 0
  .word dbt_ember | 1
.close
; FUN_08013E18 takes r0 only; r3 is dead after the call (the beam is deleted right after it).
.create OUT_DBT_HUMTRAMP, DS_TRAMP_BALOREHUM
  ldr  r3, [r15, 0]
  bx   r3
  .word dbt_hum | 1
.close
; Sprite_Update takes no argument and r0-r3 are dead after the game loop's call (r0 is loaded right after it, r3 is
; written before it is read; the callee clobbers r0-r3 anyway); r4 / r5 (used after it) are callee-saved.
.create OUT_DBT_OBJTRAMP, DS_TRAMP_BALOREOBJ
  ldr  r3, [r15, 0]
  bx   r3
  .word dbt_obj | 1
.close

; ---------------------------------------------------------------- option block dbt_opts (written by the engine)
DBTO_FLAGS        equ 0x00   ; u8  DBTF_*
DBTO_PCT          equ 0x01   ; u8  the copy's share of his HP (spoiler and harness; DBTO_COPYHP is used)
DBTO_COPYX        equ 0x02   ; s16 the copy's room x
DBTO_COPYY        equ 0x04   ; s16 the copy's room y (his room record's; BaloreCreate lifts the body 16 px)
DBTO_ORIGX        equ 0x06   ; s16 the original's room x (DBTF_MOVEORIG)
DBTO_COPYHP       equ 0x08   ; u16 the copy's HP
DBTO_MAXHP        equ 0x0A   ; u16 his HP in this ROM (enemy table)
DBTO_ANCHOR_OL    equ 0x0C   ; s16 room x anchor of the original's left hand (h-flipped), +2 his right hand
DBTO_ANCHOR_OR    equ 0x0E
DBTO_ANCHOR_CL    equ 0x10   ; s16 ... of the copy's left hand, +2 his right hand
DBTO_ANCHOR_CR    equ 0x12
DBTO_RESERVE      equ 0x14   ; u8  throttle: free room slots a body needs before his next eye beam while both are up (0 = off)
DBTO_TRIES        equ 0x15   ; u8  spawn attempts (one per frame) before a single Balore is left as in the game
DBTO_MINFREE      equ 0x16   ; u8  free room slots needed before the spawn (body, 3 parts, 2 hands, 2 arms: 8)
DBTO_HIDESUB      equ 0x17   ; u8  death substate from which the first one to die is not drawn (5: his fade is over)
DBTO_REWARDSUB    equ 0x18   ; u8  death substate that ends with his rewards (6): deleted on entering it
DBTO_BODYROW      equ 0x19   ; u8  the row a fight body asks LoadPalette for (7)
DBTO_HANDROW      equ 0x1A   ; u8  the row a hand asks for (15)
DBTO_BODYSTEADY   equ 0x1B   ; u8  a body's row once his entry fade is over (0)
DBTO_HANDSTEADY   equ 0x1C   ; u8  a hand's row once its fade-in is over (8)
DBTO_HOLD         equ 0x1D   ; u8  the phase-2 timer value a held eye beam waits at (2)
DBTO_MAXHOLD      equ 0x1E   ; u8  most frames a due eye beam waits for room slots / flames, counted from when it is due
DBTO_SYNC         equ 0x1F   ; u8  stacked, DBTSY_* bits: 0 the copy's bob kept in step with the original's (dbt_sync); 1 the
                             ;     copy caught up at the spawn and his fist slams without dust (and, without bit 3, his
                             ;     hands take the original's random choices: the lockstep of 2026-10-20); 2 both turn to
                             ;     phase 2 together (dbt_lockstep); 3 his hands draw from their own stream (dbt_rand)
DBTO_UPDATE       equ 0x20   ; u32 BaloreUpdate (enemy table 0x6D, checked by the engine)
DBTO_PALPTR       equ 0x24   ; u32 his palette (0x0820B92C, read from his code literals by the engine)
DBTO_ROOMKEEP     equ 0x28   ; u8  capacity: with this many free room slots or fewer, his phase-2 spawns go to a particle
                             ;     slot first (16: what one Balore alone leaves free at his peak, 30 of 46 in use)
DBTO_PRESERVE     equ 0x29   ; u8  capacity: particle slots that always stay free (never taken for his spawns)
DBTO_EMBERCAP     equ 0x2A   ; u8  capacity: while both are up, his embers are left out while this many generic
                             ;     particles exist (0 = never)
DBTO_EMBERCULL    equ 0x2B   ; u8  capacity: while both are up, his embers born more than this many pixels outside the
                             ;     240-px view are left out (embers only rise; 0 = never)
DBTO_EMBERBUDGET  equ 0x2C   ; u8  capacity: while both are up, his embers are left out while generic particles and his
                             ;     floor flames together reach this many (the flames cost CPU too: the speed roll's +100 %
                             ;     makes twice the flames; 0 = never)
DBTO_OBJRULES     equ 0x2D   ; u8  OBJ line budget while both are up (dbt_obj), DBTOR_* bits (0 = the pass is off)
DBTO_OBJBUDGET    equ 0x2E   ; u16 OBJ cycles per scanline (GBATEK: 1210; 256 fewer while DISPCNT bit 5 is set)
DBTO_FISTSEED     equ 0x30   ; u32 the seed of the copy's fist stream (engine: per seed, never 0); restarted at each spawn
DBTO_SIZE         equ 0x34

DBTSY_BOB         equ 0x01   ; DBTO_SYNC bits
DBTSY_LOCKSTEP    equ 0x02
DBTSY_TURN        equ 0x04
DBTSY_OWNSEED     equ 0x08

DBTOR_CULL        equ 0x01   ; disable shadow OAM entries wholly outside the 240 x 160 view (nothing visible changes)
DBTOR_PARTICLES   equ 0x02   ; leave generic particles (embers, sparks) out of a frame on over-budget scanlines
DBTOR_FLARES      equ 0x04   ; ... then his flares (purely visual, no hitbox)
DBTOR_FLAMEORDER  equ 0x08   ; floor flames that overflow by themselves: their OAM order reversed on odd frames
DBTOR_DEDUPE      equ 0x10   ; a sprite of his that is pixel for pixel an earlier one (faces; fists, arms and flares
                             ; with the same matrix contents) drawn once, in both phases (dbt_obj_pass step 0)
DBT_OBJ_AGE       equ 60     ; frames the frame hook's arming stays valid (hit-stop freezes skip the hook)

DBTF_ON           equ 0x01
DBTF_MIRROR       equ 0x02   ; the copy is h-flipped (his open eye on the other side; retired placements only)
DBTF_MOVEORIG     equ 0x04   ; mirrored placement (retired): the original moves to DBTO_ORIGX when the copy comes
DBTF_CURBOSS      equ 0x08   ; keep the game's "current boss" on a Balore that is up
DBTF_REPOINT      equ 0x10   ; a dying body moves to a free hand entry before his fade (his own fade-out)
DBTF_ALTERNATE    equ 0x20   ; throttle: turns (never during the other's sweep; both due: the one waiting longer first)
DBTF_ALTFLAMES    equ 0x40   ; throttle (with ALTERNATE): ... and while the other Balore's floor flames burn
DBTF_CAPACITY     equ 0x80   ; phase 2 at the game's rate: hidden fists retired, particle slots for his spawns, embers
                             ; thinned, the beam hum kept (DBTO_ROOMKEEP .. DBTO_EMBERBUDGET)

; ---------------------------------------------------------------- RAM (DS_RAM_DOUBLEBALORETOGETHER, 0x40 bytes)
DBTR_STATE        equ 0x00   ; u8  DBTS_*
DBTR_STATUS       equ 0x01   ; u8  DBTST_* (last event, for the emulator harness)
DBTR_TRIES        equ 0x02   ; u8  spawn attempts this visit
DBTR_FIGHTS       equ 0x03   ; u8  copies spawned (kept across visits)
DBTR_ORIG         equ 0x04   ; u32 the original at the spawn
DBTR_COPY         equ 0x08   ; u32 the copy
DBTR_EVENTS       equ 0x0C   ; u32 DBTE_* (sticky for this visit)
DBTR_SUPPRESSED   equ 0x10   ; u16 fade steps that kept another Balore's steady row (guard B)
DBTR_HOLDS        equ 0x12   ; u16 frames an eye beam was held (throttle)
DBTR_SHAREDBODY   equ 0x14   ; u8  body palette loads given the other body's entry (guard A)
DBTR_SHAREDHAND   equ 0x15   ; u8  hand palette loads given the same-side hand's entry (guard A)
DBTR_FALLBACKS    equ 0x16   ; u8  LoadPalette -1 replaced by an entry holding his palette (guard A)
DBTR_RETIRED      equ 0x17   ; u8  hidden hands / arms of a dying body sent through their exits
DBTR_DELETED      equ 0x18   ; u8  bodies deleted at their reward substate (the first of the two to die)
DBTR_PEAK         equ 0x19   ; u8  most room slots in use at once (while a copy was up)
DBTR_REPENTRY     equ 0x1A   ; u8  the hand entry a dying body was moved to (0 = none)
DBTR_ANCHORS      equ 0x1B   ; u8  hand anchors rewritten (saturates)
DBTR_FREE         equ 0x1C   ; u8  free room slots at the last hook call
DBTR_GRANT        equ 0x1D   ; u8  throttle: 1 the original / 2 the copy: his eye beam was let go and has not come yet
DBTR_LAST         equ 0x1E   ; u8  throttle: 1 / 2 whose eye beam came last (0 none yet)
DBTR_MIRRORS      equ 0x1F   ; u8  stacked lockstep: hand choices of the copy set to the original's (saturates)
DBTR_REPBODY      equ 0x20   ; u32 the body that was moved to it
DBTR_WAITO        equ 0x24   ; u16 throttle: frames the original's due eye beam has waited so far (0: not due)
DBTR_WAITC        equ 0x26   ; u16 ... the copy's
DBTR_BEAMSO       equ 0x28   ; u16 throttle: eye beams of the original that came while both were up
DBTR_BEAMSC       equ 0x2A   ; u16 ... of the copy
DBTR_MAXWAITO     equ 0x2C   ; u16 throttle: the longest wait (frames) of an eye beam of the original before it went
DBTR_MAXWAITC     equ 0x2E   ; u16 ... of the copy
DBTR_SPAWNBO      equ 0x30   ; u16 eye beams spawned by the original (or by a Balore alone) this visit
DBTR_SPAWNBC      equ 0x32   ; u16 ... by the copy
DBTR_SPAWNFO      equ 0x34   ; u16 floor flames spawned for the original's eye beams this visit
DBTR_SPAWNFC      equ 0x36   ; u16 ... for the copy's
DBTR_PSLOTS       equ 0x38   ; u16 phase-2 spawns of his (flares, eye beams, floor flames) placed in a particle slot
DBTR_THINNED      equ 0x3A   ; u16 embers left out (purely visual)
DBTR_NOSLOT       equ 0x3C   ; u8  phase-2 spawns of his that got no slot at all (saturates; must stay 0 with a copy)
DBTR_HUMKEPT      equ 0x3D   ; u8  eye beams that ended while another one swept: the hum was left on (saturates)
DBTR_EMBERS       equ 0x3E   ; u8  generic particles (his embers) at the start of this frame, plus those made since
DBTR_FLAMES       equ 0x3F   ; u8  his floor flames (room and particle slots) at the start of this frame
DBTR_SIZE         equ 0x40

; ---------------------------------------------------------------- RAM (DS_RAM_DOUBLEBALORETOGETHER_1, 0x20 bytes): OBJ budget
OBJR_ARMED        equ 0x00   ; u8  1 = the frame hook saw both Balores up (cleared at every hook call in his room)
OBJR_ATK          equ 0x01   ; u8  his attack entry (his palette at row 16; 0x0A..0x0D, 0 = none) at the arming
OBJR_CULLED       equ 0x02   ; u8  entries disabled as wholly outside the view in the last pass
OBJR_DUPS         equ 0x03   ; u8  exact duplicates of a face sprite left out in the last pass (DBTOR_DEDUPE)
OBJR_STAMP        equ 0x04   ; u32 FrameCounter at the arming
OBJR_PASSES       equ 0x08   ; u16 frames the pass ran (saturating counters from here on)
OBJR_SHEDP        equ 0x0A   ; u16 generic particles left out of a frame
OBJR_SHEDF        equ 0x0C   ; u16 flares left out of a frame
OBJR_SHEDFRAMES   equ 0x0E   ; u16 frames with a flare left out
OBJR_OVER         equ 0x10   ; u16 frames with a band still over the budget after the pass (sprites late in OAM
                             ;     - faces, then eye-beam segments - lose scanlines there)
OBJR_FLAMEOVER    equ 0x12   ; u16 frames where the floor flames and every sprite before them already exceed the budget
OBJR_REVERSED     equ 0x14   ; u16 frames the floor flames' OAM order was reversed
OBJR_MAXBAND      equ 0x16   ; u16 the costliest 2-scanline band left after a pass (cycles, highest so far)
OBJR_LASTPEAK     equ 0x18   ; u16 the costliest band of the last pass before anything was left out
OBJR_PEAK         equ 0x1A   ; u16 ... the highest so far
OBJR_LINESNOW     equ 0x1C   ; u16 scanlines (1232 cycles each) the last pass took (VCOUNT before / after)
OBJR_LINESMAX     equ 0x1E   ; u16 ... the most so far
OBJR_SIZE         equ 0x20

; ---------------------------------------------------------------- RAM (DS_RAM_DOUBLEBALORETOGETHER_2, 0x20 bytes): the fists
FISTR_PRNG        equ 0x00   ; u32 the copy's fist stream (xorshift32, DBTO_FISTSEED at his spawn)
FISTR_DRAWSO      equ 0x04   ; u16 wind-up choices of the original's hands this visit (the game's RNG; saturating)
FISTR_DRAWSC      equ 0x06   ; u16 ... of the copy's hands (his own stream; the game's without DBTSY_OWNSEED)
FISTR_ATONCEO     equ 0x08   ; u16 ... of them "strike at once" (r0 & 63 <= 31; the rest wind up a second time first)
FISTR_ATONCEC     equ 0x0A   ; u16
FISTR_READY       equ 0x0C   ; u8  the joint turn: bit 0 the original / bit 1 the copy has his fists home and waits
FISTR_MERGED      equ 0x0D   ; u8  fist / arm sprites drawn once in the last pass (pixel-identical, same entities)
FISTR_KEPT        equ 0x0E   ; u8  fist / arm sprites pixel-identical to an earlier one but kept (the entities differ)
FISTR_GATE        equ 0x0F   ; u8  the last pass's fist gate: bits 2-5 OBJ palettes 10-13 allowed, bit 7 computed
FISTR_MERGEFR     equ 0x10   ; u16 frames with a fist / arm sprite drawn once (saturating)
FISTR_MERGEN      equ 0x12   ; u16 fist / arm sprites drawn once (saturating)
FISTR_KEPTN       equ 0x14   ; u16 pixel-identical fist / arm sprites kept (saturating)
FISTR_HELD        equ 0x16   ; u16 frames a body with his fists home waited for the other's (saturating)
FISTR_HELDMAX     equ 0x18   ; u16 the longest such wait
FISTR_HELDNOW     equ 0x1A   ; u16 the current one
FISTR_UNDONE      equ 0x1C   ; u8  turns taken back (a body turned in the frame his fists came home, the other's were out)
FISTR_SIZE        equ 0x20

DBTS_IDLE         equ 0
DBTS_FIGHT        equ 1      ; the copy was placed (or adopted)
DBTS_ONE          equ 2      ; one of the two is gone
DBTS_DONE         equ 3      ; both gone (the last one's vanilla death gave the rewards)
DBTS_FAILED       equ 4      ; no copy could be placed: a single Balore, as in the game

DBTST_NONE        equ 0
DBTST_VISIT       equ 1      ; his cutscene and no body yet: a new visit
DBTST_SPAWNED     equ 2      ; the copy was placed
DBTST_RETRY       equ 3      ; refused (Load_Entity, or fewer than DBTO_MINFREE free room slots): next frame again
DBTST_GAVEUP      equ 4      ; DBTO_TRIES refusals: one Balore as in the game
DBTST_ADOPTED     equ 5      ; a copy was already there (RAM reset in the room)
DBTST_DELETED     equ 6      ; the first one to die was removed at his reward substate
DBTST_DONE        equ 7      ; both gone

DBTE_SPAWNED      equ 0x0001
DBTE_MOVED        equ 0x0002
DBTE_FAILED       equ 0x0004
DBTE_HIDDEN       equ 0x0008     ; the first one to die stopped being drawn (hide substate)
DBTE_DELETED      equ 0x0010
DBTE_REPOINTED    equ 0x0020
DBTE_DONE         equ 0x0040
DBTE_RETIRED      equ 0x0080
DBTE_HELD         equ 0x0100     ; an eye beam waited (its turn, room slots or flames)
DBTE_ANCHORED     equ 0x0200
DBTE_ADOPTED      equ 0x0400
DBTE_CAPPED       equ 0x0800     ; an eye beam went after DBTO_MAXHOLD frames although room slots / flames would hold it
DBTE_PSLOT        equ 0x1000     ; a phase-2 spawn of his was placed in a particle slot
DBTE_NOSLOT       equ 0x2000     ; a phase-2 spawn of his got no slot at all
DBTE_THINNED      equ 0x4000     ; an ember was left out
DBTE_HUMKEPT      equ 0x8000     ; an eye beam's end left the hum on for another one
DBTE_SYNCED       equ 0x10000    ; stacked: the copy's bob was brought in step with the original's (dbt_sync)
DBTE_CAUGHTUP     equ 0x20000    ; stacked lockstep: the copy's update ran again at the spawn (dbt_catch_up)
DBTE_MIRRORED     equ 0x40000    ; stacked lockstep: a hand of the copy took the original's random choice (dbt_hand_pair)
DBTE_TURNHELD     equ 0x80000    ; stacked lockstep: a body's turn to phase 2 waited for the other's (dbt_lockstep)
DBTE_OWNSEED      equ 0x100000   ; stacked: a hand of the copy drew its strike from his own stream (dbt_rand)
DBTE_READYHELD    equ 0x200000   ; stacked: a body with his fists home waited for the other's before his turn (dbt_ready)
DBTE_FISTMERGED   equ 0x400000   ; stacked: a fist / arm sprite was drawn once (pixel-identical, same entities; dbt_fist_gate)
DBTE_FISTKEPT     equ 0x800000   ; stacked: a pixel-identical fist / arm sprite was kept (the two entities differ)
DBTE_TURNUNDONE   equ 0x1000000  ; stacked: a turn was taken back (the other's fists were still out; dbt_turn)

; ================================================================ module slot
.create OUT_DOUBLEBALORETOGETHER_CODE, DS_SLOT_DOUBLEBALORETOGETHER
.area DS_SLOT_DOUBLEBALORETOGETHER_SIZE

.align 4
dbt_opts:
  .byte 0                               ; +0x00 flags (engine)
  .byte 100                             ; +0x01 copy HP %
  .halfword 256                         ; +0x02 copy x (engine)
  .halfword 128                         ; +0x04 copy y
  .halfword 256                         ; +0x06 original's x
  .halfword 0                           ; +0x08 copy HP (engine)
  .halfword 0                           ; +0x0A his HP (engine)
  .halfword 64                          ; +0x0C anchor: original, left hand
  .halfword 448                         ; +0x0E                    right hand
  .halfword 64                          ; +0x10 anchor: copy, left hand
  .halfword 448                         ; +0x12               right hand
  .byte 0                               ; +0x14 throttle: room slots kept free for a new eye beam (0 = off)
  .byte 60                              ; +0x15 spawn tries
  .byte 8                               ; +0x16 free room slots for the spawn
  .byte 5                               ; +0x17 hide substate
  .byte 6                               ; +0x18 reward substate
  .byte 7                               ; +0x19 body row
  .byte 15                              ; +0x1A hand row
  .byte 0                               ; +0x1B body steady row
  .byte 8                               ; +0x1C hand steady row
  .byte 2                               ; +0x1D eye-beam hold timer
  .byte 240                             ; +0x1E most frames held in a row
  .byte 0x0F                            ; +0x1F stacked: bob sync, catch-up and no copy dust, turn together, own fist stream
  .word 0                               ; +0x20 BaloreUpdate (engine)
  .word 0                               ; +0x24 his palette (engine)
  .byte 16                              ; +0x28 room slots left to others before his spawns take particle slots
  .byte 24                              ; +0x29 particle slots always kept free
  .byte 24                              ; +0x2A ember cap (generic particles)
  .byte 64                              ; +0x2B ember cull margin (px outside the view)
  .byte 40                              ; +0x2C ember budget (generic particles + his floor flames)
  .byte 0x1F                            ; +0x2D OBJ line budget rules (DBTOR_*)
  .halfword 1210                        ; +0x2E OBJ cycles per scanline
  .word 1                               ; +0x30 the copy's fist seed (engine: per seed)
dbt_opts_end:

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
dbt_frame:
  push {r4-r7, lr}
  ldr  r7, =dbt_opts
  ldr  r2, =DS_RAM_DOUBLEBALORETOGETHER_1
  mov  r3, 0
  strb r3, [r2, OBJR_ARMED]             ; armed again below while both are up (dbt_obj_arm)
  ldrb r1, [r7, DBTO_FLAGS]
  lsl  r1, r1, 31                       ; DBTF_ON
  bpl  @@out
  ldrb r1, [r0, BC_BOSSID]
  cmp  r1, DBT_ID
  bne  @@out
  ldr  r1, =DBT_ModeByte
  ldrb r1, [r1]
  mov  r2, DBT_MODE_ALT
  tst  r1, r2
  bne  @@out
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  bl   dbt_census                       ; r4 = a Balore that is not ours, r5 = ours, r0 = 1: his cutscene is here
  cmp  r0, 0
  beq  @@state
  cmp  r4, 0
  bne  @@state
  cmp  r5, 0
  bne  @@state
  ldrb r0, [r6, DBTR_STATE]             ; his cutscene waits or plays and no body yet: a new visit
  cmp  r0, DBTS_IDLE
  beq  @@out
  bl   dbt_reset
  b    @@out
@@state:
  ldrb r0, [r6, DBTR_STATE]
  cmp  r0, DBTS_IDLE
  bne  @@running
  cmp  r5, 0
  bne  @@adopt                          ; a copy is here although we are idle (our RAM was reset): keep it
  cmp  r4, 0
  beq  @@out
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, DBT_DYING
  beq  @@out
  bl   dbt_spawn                        ; the body is here (his cutscene's last step made it): the copy now
  b    @@out
@@adopt:
  str  r4, [r6, DBTR_ORIG]
  str  r5, [r6, DBTR_COPY]
  mov  r0, DBTS_FIGHT
  strb r0, [r6, DBTR_STATE]
  mov  r0, DBTST_ADOPTED
  strb r0, [r6, DBTR_STATUS]
  ldr  r0, =DBTE_ADOPTED
  bl   dbt_event
  bl   dbt_seed                         ; (his fist stream starts again)
  b    @@maint
@@running:
  cmp  r0, DBTS_FIGHT
  beq  @@maint
  cmp  r0, DBTS_ONE
  bne  @@out                            ; DONE / FAILED: nothing until the next visit
@@maint:
  bl   dbt_maintain
@@out:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r7 = dbt_opts. Room slots: r4 = the first Balore body (BaloreUpdate) that is not ours, r5 = ours (uid 0x3C), 0 =
; none; r0 = 1 when his cutscene entity is in the room. Clobbers r1-r3.
dbt_census:
  push {r6}
  mov  r4, 0
  mov  r5, 0
  mov  r6, 0
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@next
  ldr  r2, =DBT_Cutscene
  cmp  r1, r2
  bne  @@body
  mov  r6, 1
  b    @@next
@@body:
  ldr  r2, [r7, DBTO_UPDATE]
  cmp  r1, r2
  bne  @@next
  mov  r2, ENT_UIDOFF
  ldrb r1, [r0, r2]
  cmp  r1, DBT_UID
  bne  @@orig
  cmp  r5, 0
  bne  @@next
  mov  r5, r0
  b    @@next
@@orig:
  cmp  r4, 0
  bne  @@next
  mov  r4, r0
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r0, r6
  pop  {r6}
  bx   lr
  .pool

.if DS_RAM_DOUBLEBALORETOGETHER_2 != DS_RAM_DOUBLEBALORETOGETHER_1 + OBJR_SIZE
  .error "dbt_reset clears the OBJ and fist blocks as one: they must be adjacent (layout.json)"
.endif
; r6 = RAM: back to IDLE, every per-visit field cleared (the spawn counter stays). Clobbers r0-r3.
dbt_reset:
  ldrb r1, [r6, DBTR_FIGHTS]
  mov  r0, r6
  mov  r2, 0
  mov  r3, DBTR_SIZE
@@clear:
  strb r2, [r0]
  add  r0, 1
  sub  r3, 1
  bne  @@clear
  strb r1, [r6, DBTR_FIGHTS]
  mov  r0, DBTST_VISIT
  strb r0, [r6, DBTR_STATUS]
  ldr  r0, =DS_RAM_DOUBLEBALORETOGETHER_1 ; the OBJ budget's block and the fists' block too (adjacent)
  mov  r3, OBJR_SIZE + FISTR_SIZE
@@clear2:
  strb r2, [r0]
  add  r0, 1
  sub  r3, 1
  bne  @@clear2
  bx   lr
  .pool

; r7 = dbt_opts: the copy's fist stream starts from the engine's seed (never 0, where xorshift would stay). Clobbers r0,
; r1.
dbt_seed:
  ldr  r0, [r7, DBTO_FISTSEED]
  cmp  r0, 0
  bne  @@s
  add  r0, 1
@@s:
  ldr  r1, =DS_RAM_DOUBLEBALORETOGETHER_2
  str  r0, [r1, FISTR_PRNG]
  bx   lr
  .pool

; r0 = DBTE_* bits, r6 = RAM: sticky events. Clobbers r1.
dbt_event:
  ldr  r1, [r6, DBTR_EVENTS]
  orr  r1, r0
  str  r1, [r6, DBTR_EVENTS]
  bx   lr

; -> r0 = free room slots (0x1B..0x48, GetRoomEntitySlot's range outside the alternative mode). Clobbers r1-r3.
dbt_free_slots:
  mov  r0, 0
  ldr  r1, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r2, [r1]
  cmp  r2, 0
  bne  @@next
  add  r0, 1
@@next:
  add  r1, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  bx   lr
  .pool

; r4 = the original (not dying), r6 = RAM, r7 = dbt_opts: places the copy or counts a refusal. On success r5 = the copy.
dbt_spawn:
  push {lr}
  ldrb r0, [r6, DBTR_TRIES]
  ldrb r1, [r7, DBTO_TRIES]
  cmp  r0, r1
  bcc  @@try
  mov  r0, DBTS_FAILED                  ; refused every time: one Balore, as in the game
  strb r0, [r6, DBTR_STATE]
  mov  r0, DBTST_GAVEUP
  strb r0, [r6, DBTR_STATUS]
  mov  r0, DBTE_FAILED
  bl   dbt_event
  b    @@ret
@@try:
  add  r0, 1
  strb r0, [r6, DBTR_TRIES]
  bl   dbt_free_slots                   ; room for all of him (a body without its parts would be half a face)
  ldrb r1, [r7, DBTO_MINFREE]
  cmp  r0, r1
  bcc  @@refused
  ldr  r3, =DS_RAM_CORE_2 + DBT_REC
  ldrh r1, [r7, DBTO_COPYX]
  strh r1, [r3, 0]
  ldrh r1, [r7, DBTO_COPYY]
  strh r1, [r3, 2]
  mov  r1, DBT_UID
  strb r1, [r3, 4]
  mov  r1, 1
  strb r1, [r3, 5]                      ; type 1 = enemy
  mov  r1, DBT_ID
  strb r1, [r3, 6]
  mov  r1, 0
  strb r1, [r3, 7]
  strh r1, [r3, 8]                      ; var A 0: straight into the fight (graphics, 3 parts, current boss, fight bit)
  strh r1, [r3, 10]                     ; var B 0
  mov  r0, r3
  bl   ds_spawn
  cmp  r0, 0
  beq  @@refused
  mov  r5, r0
  ldrh r1, [r7, DBTO_COPYHP]
  strh r1, [r5, ENT_HP]
  bl   dbt_seed                         ; his fists' own stream (before his first update below)
  bl   dbt_catch_up                     ; stacked: the copy's update count = the original's
  ldrb r1, [r7, DBTO_FLAGS]
  mov  r2, DBTF_MIRROR
  tst  r1, r2
  beq  @@nomirror
  mov  r2, ENT_F58                      ; his body h-flipped (BaloreCreate cleared the bit; nothing sets it again)
  ldrb r1, [r5, r2]
  mov  r3, F58_HFLIP
  orr  r1, r3
  strb r1, [r5, r2]
@@nomirror:
  ldrb r1, [r7, DBTO_FLAGS]
  mov  r2, DBTF_MOVEORIG
  tst  r1, r2
  beq  @@nomove
  mov  r1, DBTO_ORIGX                   ; the original to his side (screen x = room x - camera x; his parts follow)
  ldrsh r0, [r7, r1]
  ldr  r1, =CamX
  ldrh r1, [r1]
  sub  r0, r0, r1
  lsl  r0, r0, 16
  str  r0, [r4, ENT_X]
  mov  r0, DBTE_MOVED
  bl   dbt_event
@@nomove:
  str  r4, [r6, DBTR_ORIG]
  str  r5, [r6, DBTR_COPY]
  mov  r0, DBTS_FIGHT
  strb r0, [r6, DBTR_STATE]
  mov  r0, DBTST_SPAWNED
  strb r0, [r6, DBTR_STATUS]
  ldrb r0, [r6, DBTR_FIGHTS]
  add  r0, 1
  strb r0, [r6, DBTR_FIGHTS]
  mov  r0, DBTE_SPAWNED
  bl   dbt_event
  bl   dbt_curboss                      ; his create made the copy the current boss: back to the original
  b    @@ret
@@refused:
  mov  r0, DBTST_RETRY
  strb r0, [r6, DBTR_STATUS]
@@ret:
  pop  {r0}
  bx   r0
  .pool

; FIGHT / ONE: r4 / r5 = the two bodies (0 = gone), r6 = RAM, r7 = dbt_opts.
dbt_maintain:
  push {lr}
  cmp  r4, 0
  bne  @@some
  cmp  r5, 0
  bne  @@some
  mov  r0, DBTS_DONE                    ; both gone: the last one's vanilla death gave the orb, the soul and the flag
  strb r0, [r6, DBTR_STATE]
  mov  r0, DBTST_DONE
  strb r0, [r6, DBTR_STATUS]
  mov  r0, DBTE_DONE
  bl   dbt_event
  b    @@ret
@@some:
  cmp  r4, 0
  beq  @@one
  cmp  r5, 0
  bne  @@two
@@one:
  mov  r0, DBTS_ONE
  strb r0, [r6, DBTR_STATE]
@@two:
  bl   dbt_bodies                       ; the first death: own palette, not drawn after his fade, deleted before his rewards
  bl   dbt_lockstep                     ; stacked: both turn to phase 2 together; each side's fists move as one
  bl   dbt_sync                         ; stacked: the copy bobs in step with the original
  cmp  r5, 0
  beq  @@parts
  ldrb r0, [r7, DBTO_FLAGS]
  mov  r1, DBTF_MIRROR
  tst  r0, r1
  beq  @@parts
  mov  r1, ENT_F58                      ; the copy's body stays mirrored
  ldrb r0, [r5, r1]
  mov  r2, F58_HFLIP
  orr  r0, r2
  strb r0, [r5, r1]
@@parts:
  bl   dbt_parts                        ; hand anchors, the copy's face parts, orphans of a dying body
  bl   dbt_curboss
  bl   dbt_count_p2                     ; embers and floor flames this frame (the ember rules read them)
  bl   dbt_obj_arm                      ; both up: this frame's OBJ line budget (dbt_obj, after the game's drawing)
  bl   dbt_throttle
@@ret:
  pop  {r0}
  bx   r0

; ---------------------------------------------------------------- stacked: bodies in step (DBTO_SYNC, DBTSY_* bits)
; Balore's phase 1 is deterministic but for one choice: a hand whose wind-up keyframe ends (hand state 5, FUN_080B4780
; at 0x080B47DA) draws a random number and strikes at once (substate 3, timer 47) or after a second keyframe (substate
; 2). The body sends the command 5 every frame of his idle (state 2 substate 1); each hand runs its own cycle from it
; (wind-up and choice, home, slam at Soma's x of that moment, home, the next command), so each pair of fists is timed
; only by its own choices. So:
;   * catch-up (DBTSY_LOCKSTEP, at the spawn): the copy is created the frame after the original (the hook sees the body
;     only then), which has already run an update; the copy's update runs again (at most twice) until his state,
;     substate and timer equal the original's: from then on both bodies are updated in the same frames from the same
;     state (with the bob sync, DBTSY_BOB, the two faces are one: the eye is the one hurtbox they share);
;   * own seeds (DBTSY_OWNSEED, since the user's request of 2026-10-20 "different attack seeds so the fists don't always
;     perfectly overlap"): the copy's hands make that choice from his own stream (dbt_rand), so his two fists punch on
;     their own timing (which one, when, and so where: the slam aims at Soma's x of its own moment) and meet the
;     original's only by chance;
;   * hand mirror (DBTSY_LOCKSTEP without DBTSY_OWNSEED: the lockstep of 2026-10-20 morning, now a scratch control):
;     when the two hands of one side made different random choices in the frame before (both in hand state 5,
;     substates 2 / 3, nothing else differs: the choice sets only the substate and the timer), the copy's hand takes
;     the original's substate and timer before it runs again: each side's two fists then move as one;
;   * turn (DBTSY_TURN): a Balore turns to phase 2 only together with the other one (dbt_turn), so the phase-1 fists
;     (page 1 of his paged graphics) and the phase-2 attacks (page 2, which replaces page 1 in the same VRAM half) are
;     never on the screen together (review finding DBT-MIXED-PHASE-PAGED-GFX: the fists drew from the attack page).
; r4 / r5 = the bodies (0 = gone), r6 = RAM, r7 = dbt_opts. Keeps r4-r7.

; r4 = the original, r5 = the copy (just spawned), r6 = RAM, r7 = dbt_opts. Clobbers r0-r3.
dbt_catch_up:
  push {lr}
  ldrb r0, [r7, DBTO_SYNC]
  lsr  r0, r0, 2                        ; bit 1 -> carry
  bcc  @@ret
  mov  r0, 2                            ; [sp] = updates left
  push {r0}
@@cmp:
  ldrh r0, [r4, ENT_STATE]              ; state and substate
  ldrh r1, [r5, ENT_STATE]
  cmp  r0, r1
  bne  @@run
  ldrb r0, [r4, ENT_TIMER]
  ldrb r1, [r5, ENT_TIMER]
  cmp  r0, r1
  beq  @@done
@@run:
  ldr  r0, [sp]
  cmp  r0, 0
  beq  @@done                           ; (they differ in another way: left as they are)
  sub  r0, 1
  str  r0, [sp]
  mov  r0, r5
  ldr  r1, [r5]
  bl   ds_call_r1                       ; the copy's own update, once more
  ldr  r0, =DBTE_CAUGHTUP
  bl   dbt_event
  b    @@cmp
@@done:
  add  sp, 4
@@ret:
  pop  {r0}
  bx   r0
  .pool

dbt_lockstep:
  push {r4, r5, lr}
  bl   dbt_turn                         ; both turn to phase 2 together
  cmp  r4, 0
  beq  @@ret
  cmp  r5, 0
  beq  @@ret
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 2
  bne  @@ret
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, 2
  bne  @@ret                            ; both in phase 1 (state 2) only
  ldrb r0, [r7, DBTO_SYNC]
  mov  r1, DBTSY_LOCKSTEP | DBTSY_OWNSEED
  and  r0, r1
  cmp  r0, DBTSY_LOCKSTEP
  bne  @@ret                            ; the hand mirror: the lockstep control only (no own seeds)
  sub  sp, 16                           ; [sp] the original's left / [sp+4] right hand, [sp+8] / [sp+12] the copy's
  mov  r0, 0
  str  r0, [sp]
  str  r0, [sp, 4]
  str  r0, [sp, 8]
  str  r0, [sp, 12]
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@scan:
  ldr  r1, [r0]
  ldr  r2, =DBT_HandUpd
  cmp  r1, r2
  bne  @@next
  ldr  r1, [r0, ENT_OWNER]
  mov  r2, 0
  cmp  r1, r4
  beq  @@side
  mov  r2, 8
  cmp  r1, r5
  bne  @@next
@@side:
  ldrh r1, [r0, ENT_ANCHORX]            ; 64 (left) / 448 (right) in the stacked placement
  lsr  r1, r1, 8
  beq  @@store
  add  r2, 4
@@store:
  mov  r1, sp
  str  r0, [r1, r2]
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@scan
  ldr  r0, [sp]
  ldr  r1, [sp, 8]
  bl   dbt_hand_pair
  ldr  r0, [sp, 4]
  ldr  r1, [sp, 12]
  bl   dbt_hand_pair
  add  sp, 16
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r0 = the original's hand, r1 = the copy's hand on the same side (0 = none), r6 = RAM: both in hand state 5 with
; different random choices (substates 2 / 3) -> the copy's hand takes the original's substate and timer. Clobbers r0-r3.
dbt_hand_pair:
  cmp  r0, 0
  beq  @@ret
  cmp  r1, 0
  beq  @@ret
  ldrb r2, [r0, ENT_STATE]
  cmp  r2, 5
  bne  @@ret
  ldrb r2, [r1, ENT_STATE]
  cmp  r2, 5
  bne  @@ret
  ldrb r2, [r0, ENT_SUBSTATE]
  ldrb r3, [r1, ENT_SUBSTATE]
  cmp  r2, r3
  beq  @@ret
  sub  r2, 2
  cmp  r2, 1
  bhi  @@ret
  sub  r3, 2
  cmp  r3, 1
  bhi  @@ret
  ldrb r2, [r0, ENT_SUBSTATE]
  strb r2, [r1, ENT_SUBSTATE]
  ldrb r2, [r0, ENT_TIMER]
  strb r2, [r1, ENT_TIMER]
  ldrb r2, [r6, DBTR_MIRRORS]
  add  r2, 1
  lsr  r3, r2, 8
  bne  @@sat
  strb r2, [r6, DBTR_MIRRORS]
@@sat:
  push {lr}
  ldr  r0, =DBTE_MIRRORED
  bl   dbt_event
  pop  {r0}
  mov  lr, r0
@@ret:
  bx   lr
  .pool

; r4 / r5 = the bodies (0 = gone), r6 = RAM, r7 = dbt_opts. The joint turn (DBTSY_TURN), before the entities update:
;   * substates: while both are in phase 1 (state 2), a body whose own update moved him to substate 2 (his HP at 1999
;     or less: the turn; FUN_080B577C writes the command 5 before that check, so he keeps punching) is put back to
;     substate 1 while the other one is still in substate 1 (above 1999 HP);
;   * fists home (dbt_ready): in substate 2 a body sends the command 7 and turns (state 3) in the frame his fists'
;     retract has set his +0x1E bit 5. A hand takes the command only between two strikes, so with their own timing one
;     pair is home first: that body's bit 5 is taken back and latched (FISTR_READY) until the other's is set too, and
;     then both get it back in the same frame;
;   * taken back (dbt_turn @@undo): where a body's hands update before him, his bit 5 is set and read in one frame, so
;     he turns at once: in the next frame (before his phase-2 code ever ran: state 3 substate 0, which spawns his flares)
;     he is put back to state 2 substate 2 with his bit latched, while the other one is still in phase 1;
;   * a latch whose pair is no longer both turning (one died, or the hook was off) gives the bit back (dbt_ready_release).
; Clobbers r0-r3.
dbt_turn:
  push {lr}
  ldrb r0, [r7, DBTO_SYNC]
  lsl  r0, r0, 29                       ; DBTSY_TURN (bit 2) -> sign
  bpl  @@ret
  cmp  r4, 0
  beq  @@release
  cmp  r5, 0
  beq  @@release
  mov  r0, r4
  mov  r1, r5
  mov  r2, 1
  bl   @@undo
  mov  r0, r5
  mov  r1, r4
  mov  r2, 2
  bl   @@undo
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 2
  bne  @@release
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, 2
  bne  @@release
  ldrb r0, [r4, ENT_SUBSTATE]
  ldrb r1, [r5, ENT_SUBSTATE]
  cmp  r0, 1
  bne  @@o2
  cmp  r1, 2
  bne  @@release
  strb r0, [r5, ENT_SUBSTATE]           ; the copy turns, the original does not yet: the copy waits (substate 1)
  b    @@held
@@o2:
  cmp  r0, 2
  bne  @@release
  cmp  r1, 1
  beq  @@oheld
  cmp  r1, 2
  bne  @@release
  bl   dbt_ready                        ; both turning: each turns when both have their fists home
  b    @@ret
@@oheld:
  strb r1, [r4, ENT_SUBSTATE]           ; the original turns, the copy does not yet: the original waits
@@held:
  ldr  r0, =DBTE_TURNHELD
  bl   dbt_event
@@release:
  bl   dbt_ready_release
@@ret:
  pop  {r0}
  bx   r0
@@undo:                                 ; r0 = a body, r1 = the other one, r2 = his latch bit. Clobbers r1-r3.
  ldrb r3, [r0, ENT_STATE]
  cmp  r3, DBT_PHASE2
  bne  @@ur
  ldrb r3, [r0, ENT_SUBSTATE]
  cmp  r3, 0
  bne  @@ur                             ; (his phase 2 has run: too late, left as it is)
  ldrb r3, [r1, ENT_STATE]
  cmp  r3, 2
  bne  @@ur                             ; the other one is not in phase 1: his turn stands
  mov  r3, 2
  strb r3, [r0, ENT_STATE]
  strb r3, [r0, ENT_SUBSTATE]           ; back to his turn (his turn cleared his bit 5: latched instead)
  ldr  r3, =DS_RAM_DOUBLEBALORETOGETHER_2
  ldrb r1, [r3, FISTR_READY]
  orr  r1, r2
  strb r1, [r3, FISTR_READY]
  ldrb r1, [r3, FISTR_UNDONE]
  add  r1, 1
  lsr  r2, r1, 8
  sub  r1, r1, r2                       ; (saturates)
  strb r1, [r3, FISTR_UNDONE]
  ldr  r1, [r6, DBTR_EVENTS]
  ldr  r3, =DBTE_TURNUNDONE
  orr  r1, r3
  str  r1, [r6, DBTR_EVENTS]
@@ur:
  bx   lr
  .pool

; Both turning (state 2 substate 2), r4 / r5 = the bodies, r6 = RAM: see dbt_turn. Clobbers r0-r3.
dbt_ready:
  ldr  r3, =DS_RAM_DOUBLEBALORETOGETHER_2
  ldrb r2, [r3, FISTR_READY]
  ldrh r0, [r4, 0x1E]
  lsl  r0, r0, 26                       ; bit 5 (his fists are home) -> sign
  bpl  @@o
  mov  r0, 1
  orr  r2, r0
@@o:
  ldrh r0, [r5, 0x1E]
  lsl  r0, r0, 26
  bpl  @@c
  mov  r0, 2
  orr  r2, r0
@@c:
  mov  r1, 0x20
  cmp  r2, 3
  beq  @@both
  strb r2, [r3, FISTR_READY]
  cmp  r2, 0
  beq  @@ret                            ; neither yet
  ldrh r0, [r4, 0x1E]                   ; one is home: his bit is taken back (the other's is clear anyway)
  bic  r0, r1
  strh r0, [r4, 0x1E]
  ldrh r0, [r5, 0x1E]
  bic  r0, r1
  strh r0, [r5, 0x1E]
  ldrh r0, [r3, FISTR_HELD]
  add  r0, 1
  lsr  r1, r0, 16
  sub  r0, r0, r1
  strh r0, [r3, FISTR_HELD]
  ldrh r0, [r3, FISTR_HELDNOW]
  add  r0, 1
  lsr  r1, r0, 16
  sub  r0, r0, r1
  strh r0, [r3, FISTR_HELDNOW]
  ldrh r1, [r3, FISTR_HELDMAX]
  cmp  r0, r1
  bls  @@ev
  strh r0, [r3, FISTR_HELDMAX]
@@ev:
  ldr  r0, [r6, DBTR_EVENTS]
  ldr  r1, =DBTE_READYHELD
  orr  r0, r1
  str  r0, [r6, DBTR_EVENTS]
  b    @@ret
@@both:                                 ; both home: both get the bit back and turn in this frame
  ldrh r0, [r4, 0x1E]
  orr  r0, r1
  strh r0, [r4, 0x1E]
  ldrh r0, [r5, 0x1E]
  orr  r0, r1
  strh r0, [r5, 0x1E]
  mov  r0, 0
  strb r0, [r3, FISTR_READY]
  strh r0, [r3, FISTR_HELDNOW]
@@ret:
  bx   lr
  .pool

; r4 / r5 = the bodies (0 = gone): a latch whose pair is no longer both turning is let go; a latched body still turning
; (state 2 substate 2) gets his bit 5 back. Clobbers r0-r3.
dbt_ready_release:
  push {lr}
  ldr  r3, =DS_RAM_DOUBLEBALORETOGETHER_2
  ldrb r2, [r3, FISTR_READY]
  cmp  r2, 0
  beq  @@ret
  mov  r0, 0
  strb r0, [r3, FISTR_READY]
  strh r0, [r3, FISTR_HELDNOW]
  lsr  r2, r2, 1                        ; bit 0 (the original) -> carry
  bcc  @@c
  mov  r0, r4
  bl   @@give
@@c:
  cmp  r2, 0                            ; bit 1 (the copy), shifted to bit 0
  beq  @@ret
  mov  r0, r5
  bl   @@give
@@ret:
  pop  {r0}
  bx   r0
@@give:                                 ; r0 = a body (0 = gone). Clobbers r0, r1.
  cmp  r0, 0
  beq  @@gr
  ldrb r1, [r0, ENT_STATE]
  cmp  r1, 2
  bne  @@gr
  ldrb r1, [r0, ENT_SUBSTATE]
  cmp  r1, 2
  bne  @@gr
  ldrh r1, [r0, 0x1E]
  push {r2}
  mov  r2, 0x20
  orr  r1, r2
  pop  {r2}
  strh r1, [r0, 0x1E]
@@gr:
  bx   lr
  .pool

; r4 / r5 = the bodies (0 = gone), r6 = RAM, r7 = dbt_opts. Stacked (DBTO_SYNC bit 0): while both idle in phase 1
; (state 2, substate 1), the copy's bob timer (+0x0D) and room y (+0x44) are set to the original's before the entities
; update. That state does nothing else with them (FUN_080B577C: y -= sin(timer) / 8, timer + 1; x never changes), so
; the two faces then move as one (with the lockstep above they are in step anyway; this keeps them so whatever
; happens). Clobbers r0-r2.
dbt_sync:
  cmp  r4, 0
  beq  @@ret
  cmp  r5, 0
  beq  @@ret
  ldrb r0, [r7, DBTO_SYNC]
  lsr  r0, r0, 1
  bcc  @@ret
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 2
  bne  @@ret
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, 2
  bne  @@ret
  ldrb r0, [r4, ENT_SUBSTATE]
  cmp  r0, 1
  bne  @@ret
  ldrb r0, [r5, ENT_SUBSTATE]
  cmp  r0, 1
  bne  @@ret
  ldrb r0, [r4, ENT_TIMER]
  ldrb r1, [r5, ENT_TIMER]
  strb r0, [r5, ENT_TIMER]
  ldr  r2, [r4, ENT_Y]
  ldr  r0, [r5, ENT_Y]
  str  r2, [r5, ENT_Y]
  cmp  r0, r2
  bne  @@moved
  ldrb r0, [r4, ENT_TIMER]
  cmp  r0, r1
  beq  @@ret
@@moved:
  push {lr}
  ldr  r0, =DBTE_SYNCED
  bl   dbt_event
  pop  {r0}
  mov  lr, r0
@@ret:
  bx   lr
  .pool

; r4 / r5 = the bodies. While both are there, each one in his death: moved to a free hand entry before his fade
; (DBTF_REPOINT), not drawn from DBTO_HIDESUB on, deleted on entering DBTO_REWARDSUB (his SpawnSoulForBoss and
; Create_BossOrb come at the end of that substate; BaloreUpdate deletes him right after them). A deleted body's
; register becomes 0. Two at their reward substate in the same frame: the first is deleted, the second rewards.
dbt_bodies:
  push {lr}
  cmp  r4, 0
  beq  @@ret
  cmp  r5, 0
  beq  @@ret                            ; alone: his vanilla death
  mov  r0, r4
  mov  r1, r5
  bl   dbt_death_step
  cmp  r0, 0
  beq  @@second
  mov  r4, 0
  b    @@ret
@@second:
  mov  r0, r5
  mov  r1, r4
  bl   dbt_death_step
  cmp  r0, 0
  beq  @@ret
  mov  r5, 0
@@ret:
  pop  {r0}
  bx   r0

; r0 = a body, r1 = the other one (there): his death steps while the other Balore is still there. -> r0 = 1 deleted.
; r6 = RAM, r7 = dbt_opts. Clobbers r1-r3.
dbt_death_step:
  push {r4, r5, lr}
  mov  r4, r0
  mov  r5, r1
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, DBT_DYING
  bne  @@keep
  ldrb r0, [r4, ENT_SUBSTATE]
  ldrb r1, [r7, DBTO_REWARDSUB]
  cmp  r0, r1
  bcs  @@delete
  ldrb r1, [r7, DBTO_HIDESUB]
  cmp  r0, r1
  bcs  @@hide
  cmp  r0, 3
  bhi  @@keep                           ; his fade runs (substate 4)
  ldrb r1, [r7, DBTO_FLAGS]
  mov  r2, DBTF_REPOINT
  tst  r1, r2
  beq  @@keep
  ldrb r0, [r5, ENT_STATE]
  cmp  r0, DBT_DYING
  beq  @@keep                           ; both dying: nobody to protect, they fade together on their shared entry
  bl   dbt_repoint
  b    @@keep
@@hide:
  mov  r2, ENT_F58
  ldrb r1, [r4, r2]
  mov  r3, F58_HIDDEN
  tst  r1, r3
  bne  @@keep
  orr  r1, r3
  strb r1, [r4, r2]
  mov  r0, DBTE_HIDDEN
  bl   dbt_event
  b    @@keep
@@delete:
  bl   dbt_retire_all                   ; anything of his still there leaves through its exit
  mov  r0, r4
  ldr  r1, =DeleteEntity
  bl   ds_call_r1
  ldrb r0, [r6, DBTR_DELETED]
  add  r0, 1
  strb r0, [r6, DBTR_DELETED]
  mov  r0, DBTST_DELETED
  strb r0, [r6, DBTR_STATUS]
  mov  r0, DBTE_DELETED
  bl   dbt_event
  mov  r0, 1
  b    @@ret
@@keep:
  mov  r0, 0
@@ret:
  pop  {r4, r5}
  pop  {r1}
  bx   r1
  .pool

; r4 = a dying body, r5 = the other one (up). When the two share his body entry and a hand entry holding his palette is
; drawn by nobody (only hidden or retiring hands use it; dbt_entry_free), he and his pupil move there with his steady
; colours, so his death fade runs on an entry of his own. Never the attack entry: it stays at row 16 for the survivor's
; flares, eye beams and floor flames. Otherwise guard B keeps the shared entry steady and he is hidden after his fade.
; r6 = RAM, r7 = dbt_opts. Clobbers r0-r3.
dbt_repoint:
  push {lr}
  ldr  r0, [r6, DBTR_REPBODY]
  cmp  r0, r4
  beq  @@ret                            ; done for him
  mov  r2, ENT_PALENT
  ldrb r0, [r4, r2]
  ldrb r1, [r5, r2]
  cmp  r0, r1
  bne  @@ret                            ; his entry is his alone: his fade concerns nobody else
  mov  r3, PAL_FIRST
@@cand:
  cmp  r3, r0
  beq  @@nextc
  push {r0, r3}
  mov  r0, r3
  bl   dbt_entry_free
  mov  r1, r0
  pop  {r0, r3}
  cmp  r1, 0
  bne  @@found
@@nextc:
  add  r3, 1
  cmp  r3, PAL_FIRST + PAL_COUNT
  bcc  @@cand
  b    @@ret
@@found:
  mov  r0, r3                           ; r3 = the entry: his steady row and colours there
  sub  r0, PAL_FIRST
  ldr  r1, =DBT_PalRows
  ldrb r2, [r7, DBTO_BODYSTEADY]
  strb r2, [r1, r0]
  push {r3}
  ldr  r0, [r7, DBTO_PALPTR]
  ldrb r1, [r7, DBTO_BODYSTEADY]
  mov  r2, 1
  bl   dbt_rowcopy
  pop  {r3}
  mov  r0, r4
  bl   dbt_set_pal
  ldr  r0, =RoomEntitySlot0             ; his pupil draws with it too (his other two parts left at his killing blow)
  push {r4}
@@pupil:
  ldr  r1, [r0]
  ldr  r2, =DBT_PupilUpd
  cmp  r1, r2
  bne  @@nextp
  ldr  r1, [r0, ENT_OWNER]
  ldr  r2, [sp]
  cmp  r1, r2
  bne  @@nextp
  push {r0, r3}
  bl   dbt_set_pal
  pop  {r0, r3}
@@nextp:
  add  r0, DS_ENTITY_SIZE
  ldr  r1, =RoomEntitySlot0 + DS_ROOM_SLOT_COUNT * DS_ENTITY_SIZE
  cmp  r0, r1
  bcc  @@pupil
  pop  {r4}
  str  r4, [r6, DBTR_REPBODY]
  strb r3, [r6, DBTR_REPENTRY]
  mov  r0, DBTE_REPOINTED
  bl   dbt_event
@@ret:
  pop  {r0}
  bx   r0
  .pool

; r0 = an entity, r3 = a palette entry: it draws with that entry (+0x2C and the sprite's palette bits). Clobbers r1, r2.
dbt_set_pal:
  mov  r1, ENT_PALENT
  strb r3, [r0, r1]
  mov  r1, ENT_F5A
  ldrb r2, [r0, r1]
  push {r3}
  mov  r1, F5A_PALMASK
  bic  r2, r1
  mov  r1, 15
  and  r3, r1
  lsl  r3, r3, 3
  orr  r2, r3
  pop  {r3}
  mov  r1, ENT_F5A
  strb r2, [r0, r1]
  bx   lr

; FUN_0803C7B4(r0 = palette, r1 = row, r2 = count, r3 = entry): the row's colours into the OBJ palette buffer.
dbt_rowcopy:
  push {r4, lr}
  ldr  r4, =DBT_PalCopy
  bl   @@via
  pop  {r4}
  pop  {r0}
  bx   r0
@@via:
  bx   r4
  .pool

; r0 = an entry, r7 = dbt_opts -> r0 = 1 when it is a hand entry that nobody draws with any more: it holds his palette
; at a hand row (DBTO_HANDSTEADY..DBTO_HANDROW; only his hands load and fade those rows), and every room entity naming
; it (+0x2C) is a hidden or retiring hand (in phase 2 his hidden hands are retired, so nobody may name it at all). Never
; the attack entry (row 16: LoadPalette leaves an entry to the room, and his flares, eye beams and floor flames ask for
; that pointer and row again; another row there would send them to the -1 fallback) and never a body entry (rows 0-7).
; Clobbers r1-r3.
dbt_entry_free:
  push {r4-r6, lr}
  mov  r4, r0
  sub  r0, PAL_FIRST
  ldr  r1, =DBT_PalRows
  ldrb r1, [r1, r0]
  ldrb r2, [r7, DBTO_HANDSTEADY]
  cmp  r1, r2
  bcc  @@busy                           ; below the hand rows: a body's entry
  ldrb r2, [r7, DBTO_HANDROW]
  cmp  r1, r2
  bhi  @@busy                           ; above them: the attack entry (row 16)
  lsl  r0, r0, 2
  ldr  r1, =DBT_PalPtrs
  ldr  r1, [r1, r0]
  ldr  r2, [r7, DBTO_PALPTR]
  cmp  r1, r2
  bne  @@busy
  ldr  r0, =RoomEntitySlot0             ; who names it
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@next
  mov  r2, ENT_PALENT
  ldrb r2, [r0, r2]
  cmp  r2, r4
  bne  @@next
  ldr  r2, =DBT_HandUpd
  cmp  r1, r2
  bne  @@busy                           ; something else draws with it
  ldrb r2, [r0, ENT_STATE]
  cmp  r2, DBT_HAND_HIDDEN
  bcs  @@next                           ; hidden (9) or retiring (10)
  mov  r2, ENT_F58
  ldrb r2, [r0, r2]
  mov  r5, F58_HIDDEN
  tst  r2, r5
  beq  @@busy                           ; a drawn hand
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  ldr  r0, =RoomEntitySlot0             ; and no drawn sprite of the room or particle slots shows that OBJ palette
  mov  r3, DS_ROOM_SLOT_COUNT + DBT_PARTICLES ; (+0x5A bits 3-6; an arm draws with its hand's, his eye beam with
@@spr:                                  ; the attack entry while its +0x2C stays 0). Hands: checked above.
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@nexts
  ldr  r2, =DBT_HandUpd
  cmp  r1, r2
  beq  @@nexts
  mov  r2, ENT_F58
  ldrb r2, [r0, r2]
  mov  r5, F58_HIDDEN
  tst  r2, r5
  bne  @@nexts                          ; not drawn
  mov  r2, ENT_F5A
  ldrb r2, [r0, r2]
  lsl  r2, r2, 25
  lsr  r2, r2, 28
  cmp  r2, r4
  beq  @@busy
@@nexts:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@spr
  mov  r0, 1
  b    @@ret
@@busy:
  mov  r0, 0
@@ret:
  pop  {r4-r6}
  pop  {r1}
  bx   r1
  .pool

; r4 = a body about to be deleted: his hands and arms still there leave through their exits. Clobbers r0-r3.
dbt_retire_all:
  push {lr}
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0, ENT_OWNER]
  cmp  r1, r4
  bne  @@next
  ldr  r1, [r0]
  ldr  r2, =DBT_HandUpd
  cmp  r1, r2
  bne  @@arm
  ldrb r1, [r0, ENT_STATE]
  sub  r1, 1
  cmp  r1, DBT_HAND_HIDDEN - 1
  bhi  @@next                           ; state 0 (not set up) or already retiring
  mov  r1, DBT_HAND_RETIRE
  strb r1, [r0, ENT_STATE]
  b    @@count
@@arm:
  ldr  r2, =DBT_ArmUpd
  cmp  r1, r2
  bne  @@next
  ldrb r1, [r0, ENT_STATE]
  sub  r1, 1
  cmp  r1, 1
  bhi  @@next                           ; only a running arm (states 1, 2)
  mov  r1, DBT_ARM_RETIRE
  strb r1, [r0, ENT_STATE]
@@count:
  push {r0}
  bl   dbt_count_retired
  pop  {r0}
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  pop  {r0}
  bx   r0
  .pool

; r6 = RAM: one more hand or arm retired. Clobbers r0, r1.
dbt_count_retired:
  ldrb r0, [r6, DBTR_RETIRED]
  cmp  r0, 0xFF
  beq  @@ev
  add  r0, 1
  strb r0, [r6, DBTR_RETIRED]
@@ev:
  ldr  r1, [r6, DBTR_EVENTS]
  mov  r0, DBTE_RETIRED
  orr  r1, r0
  str  r1, [r6, DBTR_EVENTS]
  bx   lr

; One pass over the room slots for the entities of r4 / r5 (their +0x18): every hand's anchor follows its body, the
; copy's face parts take his mirror, a dying body's hidden hands and their arms leave. Clobbers r0-r3.
dbt_parts:
  push {lr}
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@next
  ldr  r2, [r0, ENT_OWNER]
  cmp  r2, 0
  beq  @@next
  cmp  r2, r4
  beq  @@ours
  cmp  r2, r5
  bne  @@next
@@ours:
  push {r0, r3}
  bl   dbt_part
  pop  {r0, r3}
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  pop  {r0}
  bx   r0
  .pool

; r0 = an entity, r1 = its update, r2 = its body (r4 or r5). r6 = RAM, r7 = dbt_opts. Clobbers r0-r3.
dbt_part:
  push {lr}
  ldr  r3, =DBT_HandUpd
  cmp  r1, r3
  beq  @@hand
  ldr  r3, =DBT_ArmUpd
  cmp  r1, r3
  beq  @@arm
  cmp  r2, r5
  bne  @@ret                            ; face parts: only the copy's mirror
  ldrb r3, [r7, DBTO_FLAGS]
  mov  r2, DBTF_MIRROR
  tst  r3, r2
  beq  @@ret
  mov  r2, ENT_F58
  ldrb r3, [r0, r2]
  ldr  r2, =DBT_HalfUpd
  cmp  r1, r2
  beq  @@unflip                         ; his right half sets its own flip; mirrored, it is drawn unflipped
  ldr  r2, =DBT_PupilUpd
  cmp  r1, r2
  beq  @@flip
  ldr  r2, =DBT_Part3Upd
  cmp  r1, r2
  bne  @@ret
@@flip:
  mov  r1, F58_HFLIP
  orr  r3, r1
  b    @@store
@@unflip:
  mov  r1, F58_HFLIP
  bic  r3, r1
@@store:
  mov  r2, ENT_F58
  strb r3, [r0, r2]
  b    @@ret
@@hand:
  mov  r1, DBTO_ANCHOR_OL               ; his anchor: by body, then by side (h-flip = the left hand)
  cmp  r2, r5
  bne  @@side
  mov  r1, DBTO_ANCHOR_CL
@@side:
  mov  r3, ENT_F58
  ldrb r3, [r0, r3]
  lsl  r3, r3, 25                       ; bit 6 -> sign
  bmi  @@left
  add  r1, 2
@@left:
  ldrsh r1, [r7, r1]
  mov  r3, ENT_ANCHORX
  ldrsh r3, [r0, r3]
  cmp  r1, r3
  beq  @@retire
  strh r1, [r0, ENT_ANCHORX]
  ldrb r1, [r6, DBTR_ANCHORS]
  cmp  r1, 0xFF
  beq  @@anchored
  add  r1, 1
  strb r1, [r6, DBTR_ANCHORS]
@@anchored:
  push {r0, r2}
  ldr  r0, =DBTE_ANCHORED
  bl   dbt_event
  pop  {r0, r2}
@@retire:
  bl   dbt_retiring                     ; his body dying (or in phase 2, DBTF_CAPACITY), the hand hidden in state 9:
  beq  @@ret                            ; it would wait forever for a command phase 2 never sends
  ldrb r1, [r0, ENT_STATE]
  cmp  r1, DBT_HAND_HIDDEN
  bne  @@ret
  mov  r1, DBT_HAND_RETIRE
  strb r1, [r0, ENT_STATE]
  bl   dbt_count_retired
  b    @@ret
@@arm:
  bl   dbt_retiring
  beq  @@ret
  ldrb r1, [r0, ENT_STATE]
  sub  r1, 1
  cmp  r1, 1
  bhi  @@ret                            ; only a running arm (states 1, 2)
  ldr  r3, [r0, ENT_HANDOF]             ; its hand: gone, someone else's, or hidden / retiring -> the arm leaves too
  ldr  r1, [r3]
  push {r2}
  ldr  r2, =DBT_HandUpd
  cmp  r1, r2
  pop  {r2}
  bne  @@armgo
  ldr  r1, [r3, ENT_OWNER]
  cmp  r1, r2
  bne  @@armgo
  ldrb r1, [r3, ENT_STATE]
  cmp  r1, DBT_HAND_HIDDEN
  bcc  @@ret                            ; its hand still runs: they retire together through the hand's own path
@@armgo:
  mov  r1, DBT_ARM_RETIRE
  strb r1, [r0, ENT_STATE]
  bl   dbt_count_retired
@@ret:
  pop  {r0}
  bx   r0
  .pool

; r2 = a body, r7 = dbt_opts -> r1 != 0 (flags NE) when his hidden hands and their arms leave: he is dying, or he is in
; phase 2 and DBTF_CAPACITY is on (hand state 9 waits for command 1, which only his state 2 writes; a hidden arm skips
; its own CheckCollisions call: both are inert, and retired they free 4 room slots and 4 affine matrices per body).
; Clobbers r1, r3.
dbt_retiring:
  ldrb r1, [r2, ENT_STATE]
  cmp  r1, DBT_DYING
  beq  @@yes
  cmp  r1, DBT_PHASE2
  bne  @@no
  ldrb r1, [r7, DBTO_FLAGS]
  mov  r3, DBTF_CAPACITY
  and  r1, r3
  bx   lr
@@yes:
  mov  r1, 1
  cmp  r1, 0
  bx   lr
@@no:
  mov  r1, 0
  cmp  r1, 0
  bx   lr

; r4 / r5 = the bodies: the game's "current boss" ([0x02013220]: soul code and the gym's HP key read it) stays on a
; Balore that is up, the original first (the copy's create made itself current boss; a killing blow sets 0). Only 0
; or one of the two is ever replaced. Clobbers r0-r3.
dbt_curboss:
  push {lr}
  ldrb r0, [r7, DBTO_FLAGS]
  mov  r1, DBTF_CURBOSS
  tst  r0, r1
  beq  @@ret
  mov  r0, r4
  bl   dbt_alive
  cmp  r0, 0
  bne  @@have
  mov  r0, r5
  bl   dbt_alive
  cmp  r0, 0
  beq  @@ret
@@have:
  ldr  r2, =DS_CurrentBoss
  ldr  r1, [r2]
  cmp  r1, r0
  beq  @@ret
  cmp  r1, 0
  beq  @@set
  cmp  r1, r4
  beq  @@set
  cmp  r1, r5
  bne  @@ret
@@set:
  str  r0, [r2]
@@ret:
  pop  {r0}
  bx   r0
  .pool

; r0 = a body or 0 -> r0 = the body when he is up (not dying, HP > 0), else 0. Clobbers r1, r2.
dbt_alive:
  cmp  r0, 0
  beq  @@ret
  ldrb r1, [r0, ENT_STATE]
  cmp  r1, DBT_DYING
  beq  @@no
  mov  r2, ENT_HP
  ldrsh r1, [r0, r2]
  cmp  r1, 0
  bgt  @@ret
@@no:
  mov  r0, 0
@@ret:
  bx   lr

; The test throttle (registry `throttle`, test-only, off by default: every level lowers the beam rate below the game's;
; the capacity rules make room for both at full rate). Without them each eye beam drops 17 floor flames (room slots),
; two at once fill all 46 and every further beam, flame or other room spawn fails. While both are up (DBTO_RESERVE 0 =
; off), a body whose next eye
; beam is due (phase-2 substate 1, timer at DBTO_HOLD or below) is held there (timer kept at DBTO_HOLD) or let go:
;   * turns (DBTF_ALTERNATE): never while the other's eye beam sweeps or was let go and has not come yet; and when both
;     are due, the one that has waited longer goes first (equal: the one whose beam did not come last). So the two
;     alternate and neither can be shut out: the other cannot start again while this one waits;
;   * room: while fewer than DBTO_RESERVE room slots are free, or (DBTF_ALTFLAMES) the other's floor flames burn, at
;     most DBTO_MAXHOLD frames counted from the frame his beam came due (a turn does not restart the count); then his
;     beam goes anyway (still never during the other's sweep).
; A beam that was let go is not held again until it has come (the latch DBTR_GRANT), so a decision never flips while
; his timer runs out, also under the speed roll's double updates. Keeps the peak of used room slots. Clobbers r0-r3.
dbt_throttle:
  push {lr}
  bl   dbt_free_slots
  strb r0, [r6, DBTR_FREE]
  mov  r1, DS_ROOM_SLOT_COUNT
  sub  r1, r1, r0
  ldrb r2, [r6, DBTR_PEAK]
  cmp  r1, r2
  bls  @@peak
  strb r1, [r6, DBTR_PEAK]
@@peak:
  ldrb r2, [r7, DBTO_RESERVE]
  cmp  r2, 0
  beq  @@ret
  cmp  r4, 0
  beq  @@ret
  cmp  r5, 0
  beq  @@ret                            ; alone: as in the game
  bl   dbt_sched
@@ret:
  pop  {r0}
  bx   r0

; r4 / r5 = the two bodies (both there), r6 = RAM, r7 = dbt_opts. Locals (8 bytes): +0 the attack bits (dbt_attacks),
; +1 the original's beam due, +2 the copy's, +3 who is asked first (1 / 2), +4 who is asked now, +5 1 = asked second.
dbt_sched:
  push {lr}
  sub  sp, 8
  mov  r0, r4
  bl   dbt_due
  mov  r1, sp
  strb r0, [r1, 1]
  mov  r0, r5
  bl   dbt_due
  mov  r1, sp
  strb r0, [r1, 2]
  ldrb r2, [r1, 1]
  orr  r0, r2
  ldrb r2, [r6, DBTR_GRANT]
  orr  r0, r2
  bne  @@busy
  strh r0, [r6, DBTR_WAITO]             ; no beam due, none let go (most frames): no waits, no room scan
  strh r0, [r6, DBTR_WAITC]
  b    @@done
@@busy:
  bl   dbt_attacks
  mov  r1, sp
  strb r0, [r1, 0]
  ldrb r0, [r6, DBTR_GRANT]             ; a let-go beam: once his wait is over (his beam came, or he left it), unlatch
  cmp  r0, 0
  beq  @@order
  ldrb r1, [r1, r0]
  cmp  r1, 0
  bne  @@order                          ; his timer still runs out
  strb r1, [r6, DBTR_GRANT]
  mov  r2, r4
  cmp  r0, 1
  beq  @@came
  mov  r2, r5
@@came:
  ldrb r1, [r2, ENT_STATE]
  cmp  r1, DBT_PHASE2
  bne  @@order                          ; he is dying: no beam
  strb r0, [r6, DBTR_LAST]
  lsl  r1, r0, 1
  add  r1, DBTR_BEAMSO - 2
  ldrh r2, [r6, r1]
  add  r2, 1
  lsr  r3, r2, 16
  sub  r2, r2, r3                       ; saturates at 0xFFFF
  strh r2, [r6, r1]
@@order:                                ; asked first: the one waiting longer; equal: not the one whose beam came last
  ldrh r0, [r6, DBTR_WAITO]
  ldrh r1, [r6, DBTR_WAITC]
  mov  r2, 1
  cmp  r0, r1
  bhi  @@first
  mov  r2, 2
  cmp  r0, r1
  bcc  @@first
  ldrb r3, [r6, DBTR_LAST]
  cmp  r3, 1
  beq  @@first
  mov  r2, 1
@@first:
  mov  r1, sp
  strb r2, [r1, 3]
  strb r2, [r1, 4]
  mov  r0, 0
  strb r0, [r1, 5]
  bl   dbt_decide
  mov  r1, sp
  ldrb r0, [r1, 3]
  mov  r2, 3
  sub  r2, r2, r0
  strb r2, [r1, 4]
  mov  r0, 1
  strb r0, [r1, 5]
  bl   dbt_decide
@@done:
  add  sp, 8
  pop  {r0}
  bx   r0

; r1 = dbt_sched's locals (+4 = who: 1 the original / 2 the copy, +5 = 1 when asked second), r4 / r5 = the bodies,
; r6 = RAM, r7 = dbt_opts: his due eye beam is held or let go (see dbt_throttle). Clobbers r0-r3.
dbt_decide:
  push {r4, r5, lr}
  ldrb r0, [r1, 4]
  cmp  r0, 1
  beq  @@body
  mov  r4, r5
@@body:
  mov  r5, r1                           ; r4 = his body, r5 = the locals, r0 = who
  lsl  r2, r0, 1
  add  r2, DBTR_WAITO - 2               ; r2 = his wait (u16)
  ldrb r1, [r5, r0]
  cmp  r1, 0
  bne  @@due
  strh r1, [r6, r2]                     ; not due: no wait
  b    @@ret
@@due:
  ldrb r1, [r6, DBTR_GRANT]
  cmp  r1, r0
  beq  @@ret                            ; let go: his timer runs out and his beam comes
  ldrb r3, [r7, DBTO_FLAGS]
  lsl  r3, r3, 26                       ; DBTF_ALTERNATE -> sign
  bpl  @@room
  cmp  r1, 0
  bne  @@hold                           ; the other's beam was let go and has not come yet
  bl   dbt_other_bits
  lsr  r1, r3, 1                        ; the other's eye beam -> carry
  bcs  @@hold                           ; it sweeps
  ldrb r1, [r5, 5]
  cmp  r1, 0
  beq  @@room
  mov  r1, 3
  sub  r1, r1, r0
  ldrb r1, [r5, r1]
  cmp  r1, 0
  bne  @@hold                           ; asked second and the other's beam is due as well: he goes first
@@room:
  bl   dbt_other_bits
  mov  r1, 0                            ; r1 = 1: room slots or the other's flames hold him
  push {r0, r2}
  ldrb r0, [r6, DBTR_FREE]
  ldrb r2, [r7, DBTO_RESERVE]
  cmp  r0, r2
  bcs  @@slots
  mov  r1, 1
@@slots:
  lsr  r0, r3, 2                        ; the other's floor flames -> carry
  bcc  @@flames
  ldrb r0, [r7, DBTO_FLAGS]
  lsl  r0, r0, 25                       ; DBTF_ALTFLAMES -> sign
  bpl  @@flames
  mov  r1, 1
@@flames:
  pop  {r0, r2}
  cmp  r1, 0
  beq  @@go
  ldrh r3, [r6, r2]
  ldrb r1, [r7, DBTO_MAXHOLD]
  cmp  r3, r1
  bcc  @@hold                           ; waited less than the cap: wait on
  ldr  r1, [r6, DBTR_EVENTS]            ; the cap: his beam goes whatever the room
  ldr  r3, =DBTE_CAPPED
  orr  r1, r3
  str  r1, [r6, DBTR_EVENTS]
@@go:
  strb r0, [r6, DBTR_GRANT]
  ldrh r3, [r6, r2]
  add  r2, DBTR_MAXWAITO - DBTR_WAITO
  ldrh r1, [r6, r2]
  cmp  r3, r1
  bls  @@ret
  strh r3, [r6, r2]                     ; his longest wait
  b    @@ret
@@hold:
  ldrb r0, [r7, DBTO_HOLD]
  strb r0, [r4, ENT_TIMER]
  ldrh r1, [r6, r2]
  add  r1, 1
  lsr  r3, r1, 16
  sub  r1, r1, r3                       ; saturates at 0xFFFF
  strh r1, [r6, r2]
  ldrh r1, [r6, DBTR_HOLDS]
  add  r1, 1
  lsr  r3, r1, 16
  sub  r1, r1, r3
  strh r1, [r6, DBTR_HOLDS]
  ldr  r1, [r6, DBTR_EVENTS]
  ldr  r3, =DBTE_HELD
  orr  r1, r3
  str  r1, [r6, DBTR_EVENTS]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r0 = who is asked (1 / 2), r5 = dbt_sched's locals -> r3 = the OTHER body's attack bits (bit 0 his eye beam sweeps,
; bit 1 his floor flames burn). Clobbers nothing else.
dbt_other_bits:
  ldrb r3, [r5, 0]
  cmp  r0, 2
  beq  @@ret                            ; the copy asks: the original's bits (0-1)
  lsr  r3, r3, 2                        ; the original asks: the copy's bits (2-3)
@@ret:
  bx   lr

; r0 = a body, r7 = dbt_opts -> r0 = 1 when his next eye beam is due (phase-2 substate 1, timer <= DBTO_HOLD).
; Clobbers r1.
dbt_due:
  ldrb r1, [r0, ENT_STATE]
  cmp  r1, DBT_PHASE2
  bne  @@no
  ldrb r1, [r0, ENT_SUBSTATE]
  cmp  r1, DBT_P2_WAIT
  bne  @@no
  ldrb r1, [r0, ENT_TIMER]
  ldrb r0, [r7, DBTO_HOLD]
  cmp  r1, r0
  bhi  @@no
  mov  r0, 1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr

; r4 / r5 = the bodies -> r0 = bit 0 the original's eye beam (0x080B53F9) is there, bit 1 his floor flames
; (0x080B5225) are; bits 2 / 3 the copy's (both name their body at +0x18). Clobbers r1-r3.
dbt_attacks:
  push {r6}
  mov  r0, 0
  ldr  r1, =RoomEntitySlot0
  mov  r2, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r6, [r1]
  ldr  r3, =DBT_SweepUpd
  cmp  r6, r3
  bne  @@flame
  mov  r3, 1
  b    @@owner
@@flame:
  ldr  r3, =DBT_FlameUpd
  cmp  r6, r3
  bne  @@next
  mov  r3, 2
@@owner:
  ldr  r6, [r1, ENT_OWNER]
  cmp  r6, r4
  beq  @@set
  cmp  r6, r5
  bne  @@next
  lsl  r3, r3, 2
@@set:
  orr  r0, r3
@@next:
  add  r1, DS_ENTITY_SIZE
  sub  r2, 1
  bne  @@loop
  pop  {r6}
  bx   lr
  .pool

; ---------------------------------------------------------------- guard A: LoadPalette at Balore's five calls
; Entered from DS_TRAMP_BALOREPAL: r0 = palette, r1 = row, lr = back into his code; at the body's call r4 = the body,
; at the hand's r6 = the hand (both callee-saved there). Returns r0 = the entry for his code to store.
;   * a body (row DBTO_BODYROW): another Balore body's entry, when one holds his palette;
;   * a hand (row DBTO_HANDROW): the entry of another hand on the same side (h-flip), when it holds his palette;
;   * anything else, or nothing to share: LoadPalette as in the game; its -1 (four entries in use, no match) is
;     replaced by an entry holding his palette (else 0x0A): Balore's code never checks it, and a -1 entry makes his
;     fades write a row byte into the player entity.
; With one Balore there is nothing to share and LoadPalette never fails: his loads are the game's.
dbt_loadpal:
  push {r4-r7, lr}
  mov  r2, r4                           ; the body (body call)
  mov  r3, r6                           ; the hand (hand call)
  ldr  r7, =dbt_opts
  ldrb r4, [r7, DBTO_FLAGS]
  lsl  r4, r4, 31
  bpl  @@load
  ldr  r4, [r7, DBTO_PALPTR]
  cmp  r0, r4
  bne  @@load
  ldrb r4, [r7, DBTO_HANDROW]
  cmp  r1, r4
  beq  @@hand
  ldrb r4, [r7, DBTO_BODYROW]
  cmp  r1, r4
  bne  @@load
  ldr  r4, [r7, DBTO_UPDATE]            ; a body: any other body
  mov  r5, 0
  mov  r6, 0
  b    @@share
@@hand:
  ldr  r4, =DBT_HandUpd                 ; a hand: another hand on its side
  ldr  r5, [r3]
  cmp  r5, r4
  bne  @@load
  mov  r5, ENT_F58
  ldrb r6, [r3, r5]
  mov  r5, F58_HFLIP
  and  r6, r5
  mov  r2, r3
@@share:
  push {r0, r1}
  bl   dbt_find_entry                   ; r2 = requester, r4 = update, r5 = side mask, r6 = side -> r0 = entry or 0
  mov  r4, r0
  pop  {r0, r1}
  cmp  r4, 0
  beq  @@load
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  mov  r5, DBTR_SHAREDBODY
  ldrb r2, [r7, DBTO_HANDROW]
  cmp  r1, r2
  bne  @@count
  mov  r5, DBTR_SHAREDHAND
@@count:
  ldrb r2, [r6, r5]
  cmp  r2, 0xFF
  beq  @@shared
  add  r2, 1
  strb r2, [r6, r5]
@@shared:
  mov  r0, r4
  b    @@ret
@@load:
  push {r0}
  ldr  r3, =DBT_LoadPalette
  bl   ds_call_r3
  pop  {r1}                             ; r1 = the palette
  cmp  r0, 0
  bge  @@ret
  mov  r0, PAL_FIRST                    ; -1: an entry holding his palette instead (else 0x0A)
  ldr  r2, =DBT_PalPtrs
  mov  r3, 0
@@fb:
  ldr  r4, [r2, r3]
  cmp  r4, r1
  beq  @@fbfound
  add  r3, 4
  cmp  r3, PAL_COUNT * 4
  bcc  @@fb
  b    @@fbcount
@@fbfound:
  lsr  r3, r3, 2
  mov  r0, r3
  add  r0, PAL_FIRST
@@fbcount:
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  ldrb r2, [r6, DBTR_FALLBACKS]
  cmp  r2, 0xFF
  beq  @@ret
  add  r2, 1
  strb r2, [r6, DBTR_FALLBACKS]
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; r2 = the requester, r4 = the update to look for, r5 = side mask, r6 = side, r7 = dbt_opts -> r0 = the entry (0x0A..
; 0x0D, holding his palette) of another such entity whose (+0x58 & mask) == side, or 0. Clobbers r1, r3.
dbt_find_entry:
  push {r2, r4-r6, lr}
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  cmp  r1, r4
  bne  @@next
  cmp  r0, r2
  beq  @@next
  mov  r1, ENT_F58
  ldrb r1, [r0, r1]
  and  r1, r5
  cmp  r1, r6
  bne  @@next
  mov  r1, ENT_PALENT
  ldrb r1, [r0, r1]
  sub  r1, PAL_FIRST
  cmp  r1, PAL_COUNT - 1
  bhi  @@next
  push {r0, r3}
  lsl  r0, r1, 2
  ldr  r3, =DBT_PalPtrs
  ldr  r0, [r3, r0]
  ldr  r3, [r7, DBTO_PALPTR]
  cmp  r0, r3
  pop  {r0, r3}
  bne  @@next
  mov  r0, r1
  add  r0, PAL_FIRST
  b    @@ret
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r0, 0
@@ret:
  pop  {r2, r4-r6}
  pop  {r1}
  bx   r1
  .pool

; ---------------------------------------------------------------- guard B: Balore's four palette fades
; Entered from DS_TRAMP_BALOREFADE instead of FUN_0803C7B4: r0 = palette, r1 = row, r2 = count, r3 = entry; the
; caller has just written the entry's row byte. When a body in state 2 / 3 or a drawn hand in states 2-7 (they do not
; fade) uses the entry, this step is another Balore's fade: the entry keeps that steady row (row byte written back,
; steady colours loaded). Otherwise the fade step runs as in the game.
dbt_fade:
  push {r4-r7, lr}
  ldr  r7, =dbt_opts
  ldrb r4, [r7, DBTO_FLAGS]
  lsl  r4, r4, 31
  bpl  @@call
  ldr  r4, [r7, DBTO_PALPTR]
  cmp  r0, r4
  bne  @@call
  mov  r4, r3
  sub  r4, PAL_FIRST
  cmp  r4, PAL_COUNT - 1
  bhi  @@call
  push {r0-r3}
  mov  r0, r3
  bl   dbt_steady_row                   ; -> r0 = the steady row of a user that does not fade, or -1
  mov  r4, r0
  pop  {r0-r3}
  cmp  r4, 0
  blt  @@call
  cmp  r4, r1
  beq  @@call
  mov  r1, r4
  mov  r5, r3
  sub  r5, PAL_FIRST
  ldr  r6, =DBT_PalRows
  strb r1, [r6, r5]
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  ldrh r5, [r6, DBTR_SUPPRESSED]
  add  r5, 1
  lsr  r4, r5, 16
  sub  r5, r5, r4                       ; saturates at 0xFFFF
  strh r5, [r6, DBTR_SUPPRESSED]
@@call:
  ldr  r4, =DBT_PalCopy
  bl   @@via
  pop  {r4-r7}
  pop  {r0}
  bx   r0
@@via:
  bx   r4
  .pool

; r0 = an entry, r7 = dbt_opts -> r0 = DBTO_BODYSTEADY when a body in state 2 / 3 uses it, DBTO_HANDSTEADY when a
; hand in states 2-7 that is drawn uses it, else -1. Clobbers r1-r3.
dbt_steady_row:
  push {r4, r5, lr}
  mov  r4, r0
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@next
  mov  r2, ENT_PALENT
  ldrb r2, [r0, r2]
  cmp  r2, r4
  bne  @@next
  ldr  r2, [r7, DBTO_UPDATE]
  cmp  r1, r2
  bne  @@hand
  ldrb r2, [r0, ENT_STATE]
  sub  r2, 2
  cmp  r2, 1
  bhi  @@next                           ; a body not in state 2 or 3
  ldrb r0, [r7, DBTO_BODYSTEADY]
  b    @@ret
@@hand:
  ldr  r2, =DBT_HandUpd
  cmp  r1, r2
  bne  @@next
  ldrb r2, [r0, ENT_STATE]
  sub  r2, 2
  cmp  r2, 5
  bhi  @@next                           ; a hand not in states 2-7
  mov  r2, ENT_F58
  ldrb r2, [r0, r2]
  mov  r5, F58_HIDDEN
  tst  r2, r5
  bne  @@next
  ldrb r0, [r7, DBTO_HANDSTEADY]
  b    @@ret
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r0, 0
  sub  r0, 1
@@ret:
  pop  {r4, r5}
  pop  {r1}
  bx   r1
  .pool

; ---------------------------------------------------------------- capacity: phase 2 at the game's rate (DBTF_CAPACITY)
; r7 = dbt_opts -> r0 = 1 (flags NE) when the capacity rules act: DBTF_ON and DBTF_CAPACITY, the copy was placed and the
; fight is not over (DBTS_FIGHT / DBTS_ONE), not the [0x0200008E] & 0x40 mode. A single Balore (copy refused) and every
; other moment get the game's code. Clobbers r1.
dbt_cap_on:
  ldrb r0, [r7, DBTO_FLAGS]
  mov  r1, DBTF_ON | DBTF_CAPACITY
  and  r0, r1
  cmp  r0, r1
  bne  @@no
  ldr  r0, =DS_RAM_DOUBLEBALORETOGETHER
  ldrb r0, [r0, DBTR_STATE]
  sub  r0, DBTS_FIGHT
  cmp  r0, DBTS_ONE - DBTS_FIGHT
  bhi  @@no
  ldr  r0, =DBT_ModeByte
  ldrb r0, [r0]
  mov  r1, DBT_MODE_ALT
  tst  r0, r1
  bne  @@no
  mov  r0, 1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr
  .pool

; r0 = an update to look for (0 = any) -> r0 = particle slots (0x49..0xCF) holding it. Clobbers r1-r3.
dbt_count_part:
  push {r4}
  mov  r4, r0
  mov  r0, 0
  ldr  r1, =ParticleSlot0
  mov  r3, DBT_PARTICLES
@@loop:
  ldr  r2, [r1]
  cmp  r2, 0
  beq  @@next
  cmp  r4, 0
  beq  @@count
  cmp  r2, r4
  bne  @@next
@@count:
  add  r0, 1
@@next:
  add  r1, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  pop  {r4}
  bx   lr
  .pool

; Frame hook (FIGHT / ONE), r6 = RAM: one pass over the room and particle slots counts the generic particles (his
; embers; particle slots only) and his floor flames (either range) for dbt_ember (DBTR_EMBERS / DBTR_FLAMES, saturating
; at 255). Clobbers r0-r3.
dbt_count_p2:
  push {r4, r5, lr}
  mov  r4, 0                            ; embers
  mov  r5, 0                            ; flames
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT + DBT_PARTICLES
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@next
  ldr  r2, =DBT_FlameUpd
  cmp  r1, r2
  bne  @@ember
  add  r5, 1
  b    @@next
@@ember:
  ldr  r2, =DBT_ParticleUpd             ; only ever in the particle slots
  cmp  r1, r2
  bne  @@next
  add  r4, 1
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r1, 0xFF
  cmp  r4, r1
  bls  @@e
  mov  r4, r1
@@e:
  cmp  r5, r1
  bls  @@f
  mov  r5, r1
@@f:
  mov  r1, DBTR_EMBERS
  strb r4, [r6, r1]
  mov  r1, DBTR_FLAMES
  strb r5, [r6, r1]
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; r0 = an event bit (DBTE_*), r1 = a RAM counter offset (u16, saturating), r6 = RAM. Clobbers r0-r2.
dbt_count16:
  push {r0}
  ldrh r2, [r6, r1]
  add  r2, 1
  lsr  r0, r2, 16
  sub  r2, r2, r0                       ; saturates at 0xFFFF
  strh r2, [r6, r1]
  pop  {r0}
  ldr  r1, [r6, DBTR_EVENTS]
  orr  r1, r0
  str  r1, [r6, DBTR_EVENTS]
  bx   lr

; r0 = an event bit (DBTE_*), r1 = a RAM counter offset (u8, saturating), r6 = RAM. Clobbers r0-r2.
dbt_count8:
  ldrb r2, [r6, r1]
  cmp  r2, 0xFF
  beq  @@ev
  add  r2, 1
  strb r2, [r6, r1]
@@ev:
  ldr  r1, [r6, DBTR_EVENTS]
  orr  r1, r0
  str  r1, [r6, DBTR_EVENTS]
  bx   lr

; Entered from DS_TRAMP_BALORESLOT instead of GetRoomEntitySlot (0x0806DFF8) at his four phase-2 spawns: r0 = the update
; (flare 0x080B5095 twice at phase-2 entry, eye beam 0x080B53F9, floor flame 0x080B5225), r4 = his body at the flares'
; and the eye beam's call, r6 = the eye beam's body at the floor flame's (both callee-saved there), lr = back into his
; code, which checks a null result (no spawn). Returns r0 = an entity slot or 0.
;   * capacity rules off (one Balore, the fight over, DBTF_CAPACITY clear): GetRoomEntitySlot, as in the game;
;   * on: a room slot while more than DBTO_ROOMKEEP are free; else (or when the room range is full) a particle slot
;     (0x49..0xCF: UpdateEntities updates and draws it, its hitbox index is its slot, and the flame checks its own
;     collisions) while more than DBTO_PRESERVE particle slots are free; else the kept room slots as the last resort.
; Counts eye beams and floor flames per body (DBTR_SPAWN*: a body that is not the copy counts as the original), the
; particle placements and every spawn that got nothing (DBTR_NOSLOT).
dbt_slot:
  push {r4-r7, lr}
  mov  r5, r4                           ; his body (flares, eye beam)
  ldr  r1, =DBT_FlameUpd
  cmp  r0, r1
  bne  @@body
  mov  r5, r6                           ; a floor flame: the eye beam's body
@@body:
  mov  r4, r0                           ; r4 = the update
  ldr  r7, =dbt_opts
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  bl   dbt_cap_on
  beq  @@vanilla
  bl   dbt_free_slots
  mov  r1, DBTO_ROOMKEEP
  ldrb r1, [r7, r1]
  cmp  r0, r1
  bls  @@particle                       ; the room is down to what one Balore leaves free: a particle slot first
  bl   @@room
  bne  @@got
@@particle:
  mov  r0, 0                            ; every used particle slot
  bl   dbt_count_part
  mov  r1, DBT_PARTICLES
  sub  r1, r1, r0
  mov  r2, DBTO_PRESERVE
  ldrb r2, [r7, r2]
  cmp  r1, r2
  bls  @@last                           ; the particle reserve stays free
  mov  r0, DS_ROOM_SLOT_FIRST + DS_ROOM_SLOT_COUNT ; 0x49
  mov  r1, 0xCF
  mov  r2, r4
  ldr  r3, =GetEntitySlot
  bl   ds_call_r3
  cmp  r0, 0
  beq  @@last
  push {r0}
  ldr  r0, =DBTE_PSLOT
  mov  r1, DBTR_PSLOTS
  bl   dbt_count16
  pop  {r0}
  b    @@got
@@last:
  bl   @@room                           ; the kept room slots, as the last resort
  bne  @@got
  b    @@none
@@vanilla:
  bl   @@room
  bne  @@got
@@none:
  ldr  r0, =DBTE_NOSLOT
  mov  r1, DBTR_NOSLOT
  bl   dbt_count8
  mov  r0, 0
  b    @@ret
@@got:
  push {r0}
  mov  r1, DBTR_SPAWNBO                 ; eye beams
  ldr  r0, =DBT_SweepUpd
  cmp  r4, r0
  beq  @@who
  mov  r1, DBTR_SPAWNFO                 ; floor flames
  ldr  r0, =DBT_FlameUpd
  cmp  r4, r0
  bne  @@counted                        ; a flare
@@who:
  ldr  r0, [r6, DBTR_COPY]
  cmp  r0, 0
  beq  @@add
  cmp  r5, r0
  bne  @@add
  add  r1, 2                            ; the copy's
@@add:
  mov  r0, 0                            ; no event
  bl   dbt_count16
@@counted:
  pop  {r0}
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
@@room:                                 ; r4 = the update -> r0 = GetRoomEntitySlot (flags NE: got one). Clobbers r1-r3.
  push {lr}
  mov  r0, r4
  ldr  r3, =GetRoomEntitySlot
  bl   ds_call_r3
  pop  {r1}
  cmp  r0, 0
  bx   r1
  .pool

; Entered from DS_TRAMP_BALOREEMBER instead of Particle_Create (0x08045CEC; r0 = x, r1 = y (16.16, screen), r2 = the
; animation, r3 = the OBJ palette) at his floor flame's two ember calls (one when its burn ends, three while it dies);
; his code checks a null result. Embers are smoke and sparks only. While both Balores are up (DBTS_FIGHT, capacity
; rules on) an ember is left out when it is born more than DBTO_EMBERCULL pixels outside the 240-px view (embers only
; rise: it would never be seen unless the camera moved that far during its short life), while DBTO_EMBERCAP or more
; generic particles exist (about one Balore's embers on screen), or while those and his floor flames together reach
; DBTO_EMBERBUDGET (the counts of this frame: dbt_count_p2, plus the embers made since). Otherwise Particle_Create, as
; in the game.
dbt_ember:
  push {r0}
  mov  r0, lr
  sub  r0, 1                            ; (Thumb bit)
  push {r1}
  ldr  r1, =DBT_DustReturn - 1
  cmp  r0, r1
  beq  @@dust
  ldr  r1, =DBT_RandReturn - 1
  cmp  r0, r1
  pop  {r1}
  pop  {r0}
  bne  dbt_ember_flame
  b    dbt_rand                         ; a fist's wind-up choice (r4 = the hand)
@@dust:
  pop  {r1}
  pop  {r0}
  b    dbt_dust                         ; the fist slam's dust call (r7 = the hand)
dbt_ember_flame:
  push {r0-r3}
  push {r4-r7, lr}
  ldr  r7, =dbt_opts
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  bl   dbt_cap_on
  beq  @@make
  ldrb r0, [r6, DBTR_STATE]
  cmp  r0, DBTS_FIGHT
  bne  @@make                           ; one Balore left: his embers as in the game
  mov  r1, DBTO_EMBERCULL
  ldrb r1, [r7, r1]
  cmp  r1, 0
  beq  @@cap
  ldr  r0, [sp, 20]                     ; x (screen, 16.16) + margin in [0, 240 + 2 * margin) = near the view
  asr  r0, r0, 16
  add  r0, r0, r1
  lsl  r1, r1, 1
  add  r1, 240
  cmp  r0, r1
  bcs  @@skip                           ; (unsigned: left of the margin wraps around)
@@cap:
  mov  r5, DBTR_EMBERS
  ldrb r5, [r6, r5]                     ; r5 = embers now
  mov  r4, DBTO_EMBERCAP
  ldrb r4, [r7, r4]
  cmp  r4, 0
  beq  @@budget
  cmp  r5, r4
  bcs  @@skip
@@budget:
  mov  r4, DBTO_EMBERBUDGET
  ldrb r4, [r7, r4]
  cmp  r4, 0
  beq  @@make
  mov  r0, DBTR_FLAMES
  ldrb r0, [r6, r0]
  add  r0, r0, r5
  cmp  r0, r4
  bcc  @@make
@@skip:
  ldr  r0, =DBTE_THINNED
  mov  r1, DBTR_THINNED
  bl   dbt_count16
  mov  r0, 0
  b    @@ret
@@make:
  ldr  r0, [sp, 20]
  ldr  r1, [sp, 24]
  ldr  r2, [sp, 28]
  ldr  r3, [sp, 32]
  ldr  r4, =Particle_Create
  bl   @@via
  cmp  r0, 0
  beq  @@ret
  mov  r2, DBTR_EMBERS                  ; one more ember this frame
  ldrb r1, [r6, r2]
  cmp  r1, 0xFF
  beq  @@ret
  add  r1, 1
  strb r1, [r6, r2]
@@ret:
  pop  {r4-r7}
  pop  {r1}
  add  sp, 16
  bx   r1
@@via:
  bx   r4
  .pool

; Entered (through dbt_ember) from DS_TRAMP_BALOREEMBER instead of FUN_08045DC8 (r0 = x,
; r1 = y, r2 = the animation, r3 = the palette; r7 = the hand) at a fist slam's dust call (16 per slam, then his code
; sets each one's speed unless the result is null). Stacked (DBTSY_LOCKSTEP): while both Balores are in phase 1 (state
; 2), a hand of the copy makes no dust (purely visual: 16 particles a slam, which two stacked Balores cannot afford; the
; original's dust is drawn as in the game). Otherwise FUN_08045DC8, as in the game. Keeps r4-r7.
dbt_dust:
  push {r0-r3}
  push {r4-r7, lr}
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  mov  r4, r7                           ; the hand
  ldr  r7, =dbt_opts
  ldrb r0, [r7, DBTO_SYNC]
  lsr  r0, r0, 2                        ; bit 1 -> carry
  bcc  @@make
  ldrb r0, [r6, DBTR_STATE]
  cmp  r0, DBTS_FIGHT
  bne  @@make
  ldr  r1, [r6, DBTR_COPY]
  ldr  r0, [r4, ENT_OWNER]
  cmp  r0, r1
  bne  @@make                           ; the original's hand (or a hand of a Balore alone)
  ldrb r0, [r1, ENT_STATE]
  cmp  r0, 2
  bne  @@make
  ldr  r1, [r6, DBTR_ORIG]
  cmp  r1, 0
  beq  @@make
  ldrb r0, [r1, ENT_STATE]
  cmp  r0, 2
  bne  @@make
  mov  r0, 0                            ; no particle (his code checks for null)
  b    @@ret
@@make:
  ldr  r0, [sp, 20]
  ldr  r1, [sp, 24]
  ldr  r2, [sp, 28]
  ldr  r3, [sp, 32]
  ldr  r4, =DBT_DustCreate
  bl   @@via
@@ret:
  pop  {r4-r7}
  pop  {r1}
  add  sp, 16
  bx   r1
@@via:
  bx   r4
  .pool

; Entered (through dbt_ember) from DS_TRAMP_BALOREEMBER instead of FUN_08000AB0 (no argument; r0 = the game's new RNG
; state) at a fist's wind-up choice (FUN_080B4780 0x080B47DA, r4 = the hand; his code then strikes at once when r0 & 63
; <= 31, else winds up a second time). A hand of the copy, while his fight runs and DBTSY_OWNSEED is set, draws from his
; own stream (xorshift32 13/17/5 in FISTR_PRNG, seeded at his spawn; the upper half is returned, so the choice uses its
; bits 16-21) and never touches the game's RNG; every other hand (the original's, a Balore alone) draws from the game's
; RNG, as in the game. Both are counted per body (choices and strikes at once). Keeps r4-r7.
dbt_rand:
  push {r4-r7, lr}
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  ldr  r5, =DS_RAM_DOUBLEBALORETOGETHER_2
  ldr  r7, =dbt_opts
  ldrb r0, [r6, DBTR_STATE]
  sub  r0, DBTS_FIGHT
  cmp  r0, DBTS_ONE - DBTS_FIGHT
  bhi  @@lone                           ; no copy this visit: the game's RNG, nothing counted
  ldr  r1, [r4, ENT_OWNER]
  ldr  r0, [r6, DBTR_COPY]
  cmp  r1, r0
  bne  @@orig
  ldrb r0, [r7, DBTO_SYNC]
  lsr  r0, r0, 4                        ; DBTSY_OWNSEED (bit 3) -> carry
  bcc  @@copygame
  ldr  r0, [r5, FISTR_PRNG]
  lsl  r2, r0, 13
  eor  r0, r2
  lsr  r2, r0, 17
  eor  r0, r2
  lsl  r2, r0, 5
  eor  r0, r2
  str  r0, [r5, FISTR_PRNG]
  lsr  r0, r0, 16
  ldr  r1, [r6, DBTR_EVENTS]
  ldr  r2, =DBTE_OWNSEED
  orr  r1, r2
  str  r1, [r6, DBTR_EVENTS]
  b    @@copy
@@copygame:
  bl   @@rng
@@copy:
  mov  r2, FISTR_DRAWSC
  mov  r3, FISTR_ATONCEC
  b    @@count
@@orig:
  bl   @@rng
  mov  r2, FISTR_DRAWSO
  mov  r3, FISTR_ATONCEO
@@count:                                ; r0 = the value (kept), r2 / r3 = his two counters
  ldrh r1, [r5, r2]
  add  r1, 1
  lsr  r7, r1, 16
  sub  r1, r1, r7                       ; (saturates)
  strh r1, [r5, r2]
  lsl  r1, r0, 26                       ; bit 5 clear: r0 & 63 <= 31, a strike at once
  bmi  @@ret
  ldrh r1, [r5, r3]
  add  r1, 1
  lsr  r7, r1, 16
  sub  r1, r1, r7
  strh r1, [r5, r3]
  b    @@ret
@@lone:
  bl   @@rng
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
@@rng:                                  ; FUN_08000AB0 returns to our caller
  ldr  r3, =DBT_GameRand
  bx   r3
  .pool

; Entered from DS_TRAMP_BALOREHUM instead of FUN_08013E18 (r0 = 0x66: stop the looping hum) when an eye beam ends
; (r7 = that beam). The game keeps one hum for every beam, and the second beam's start only plays it again: the first
; beam to end would silence another one still sweeping. While the capacity rules act and another eye beam is in its
; sweep (states 1-2: its hum was started), the stop is left out; the last beam to end stops it. The result is unused.
dbt_hum:
  push {r4-r7, lr}
  mov  r5, r0                           ; the sound
  mov  r4, r7                           ; this beam
  ldr  r7, =dbt_opts
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER
  bl   dbt_cap_on
  beq  @@stop
  ldr  r0, =RoomEntitySlot0             ; room and particle slots (beams may be in either)
  mov  r3, DS_ROOM_SLOT_COUNT + DBT_PARTICLES
@@loop:
  ldr  r1, [r0]
  ldr  r2, =DBT_SweepUpd
  cmp  r1, r2
  bne  @@next
  cmp  r0, r4
  beq  @@next
  ldrb r1, [r0, ENT_STATE]
  sub  r1, 1
  cmp  r1, 1
  bls  @@keep                           ; another beam in state 1 or 2: it still hums
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
@@stop:
  mov  r0, r5
  ldr  r3, =DBT_StopLoop
  bl   ds_call_r3
  b    @@ret
@@keep:
  ldr  r0, =DBTE_HUMKEPT
  mov  r1, DBTR_HUMKEPT
  bl   dbt_count8
  mov  r0, 0
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1
  .pool

; ---------------------------------------------------------------- the OBJ line budget (DBTO_OBJRULES)
; FIGHT / ONE (frame hook), r4 / r5 = the two bodies (0 = gone), r7 = dbt_opts: while both are up, this frame's pass is
; armed with his attack entry (his palette at a row above the hand rows: 16) and the frame counter. Clobbers r0-r3.
dbt_obj_arm:
  cmp  r4, 0
  beq  @@ret
  cmp  r5, 0
  beq  @@ret
  mov  r3, 0
@@find:
  lsl  r0, r3, 2
  ldr  r1, =DBT_PalPtrs
  ldr  r0, [r1, r0]
  ldr  r1, [r7, DBTO_PALPTR]
  cmp  r0, r1
  bne  @@nextp
  ldr  r1, =DBT_PalRows
  ldrb r0, [r1, r3]
  ldrb r1, [r7, DBTO_HANDROW]
  cmp  r0, r1
  bhi  @@found
@@nextp:
  add  r3, 1
  cmp  r3, PAL_COUNT
  bcc  @@find
  mov  r3, 0                            ; nobody in phase 2 yet: no attack entry
  b    @@store
@@found:
  add  r3, PAL_FIRST
@@store:
  ldr  r2, =DS_RAM_DOUBLEBALORETOGETHER_1
  strb r3, [r2, OBJR_ATK]
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  str  r0, [r2, OBJR_STAMP]
  mov  r0, 1
  strb r0, [r2, OBJR_ARMED]
@@ret:
  bx   lr
  .pool

; Entered from DS_TRAMP_BALOREOBJ instead of Sprite_Update (0x0803DF70) at the game loop's call 0x08000250, once a frame
; after the game updated and drew everything. Sprite_Update builds the shadow OAM DBT_ShadowOam from the frame's sprite
; list in the order of the entities' z (his embers 13, Soma, floor flames and flares 19, eye-beam segments 20, faces
; 28-31); the game loop copies it to OAM after the VBlank wait (FUN_0803E594), after this. The GBA draws at most 1210
; sprite cycles per scanline (GBATEK: a sprite costs its width, an affine one 10 + 2 x its width, double size counted
; double; 954 with DISPCNT bit 5) and drops every sprite after that in OAM order, so with two Balores in phase 2 his
; faces and eye-beam segments lost scanlines (docs/re/diamond/double-balore.md 13); stacked, the two faces share every
; line in both phases (14). While the frame hook armed it (both up, the stamp at most DBT_OBJ_AGE frames old: hit-stop
; freezes skip the hook), in game outside menus (GameState 4, MenuState 1), the shadow OAM is fitted (dbt_obj_pass; in
; phase 1, his attack entry not loaded yet, only the exact duplicates of step 0). Otherwise only the game's
; Sprite_Update.
dbt_obj:
  push {r4-r7, lr}
  ldr  r3, =DBT_SpriteUpdate
  bl   ds_call_r3                       ; the game's own shadow OAM first
  ldr  r7, =dbt_opts
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER_1
  ldrb r0, [r7, DBTO_FLAGS]
  mov  r1, DBTF_ON | DBTF_CAPACITY
  and  r0, r1
  cmp  r0, r1
  bne  @@ret
  mov  r0, DBTO_OBJRULES
  ldrb r0, [r7, r0]
  cmp  r0, 0
  beq  @@ret
  ldrb r0, [r6, OBJR_ARMED]
  cmp  r0, 0
  beq  @@ret
  ldr  r0, =GameState
  ldrb r0, [r0]
  cmp  r0, 4
  bne  @@ret
  ldr  r0, =MenuState
  ldrb r0, [r0]
  cmp  r0, 1
  bne  @@ret
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  ldr  r1, [r6, OBJR_STAMP]
  sub  r0, r0, r1
  cmp  r0, DBT_OBJ_AGE
  bhi  @@ret
  ldrh r0, [r7, DBTO_OBJBUDGET]
  cmp  r0, 0
  beq  @@ret
  ldr  r1, =DBT_DispCnt
  ldrh r1, [r1]
  lsl  r1, r1, 26                       ; bit 5: H-blank interval free (954 cycles)
  bpl  @@budget
  sub  r0, 0xFF
  sub  r0, 1
@@budget:
  ldr  r1, =DBT_VCount
  ldrh r4, [r1]                         ; the scanline the pass starts on (its cost, for the tests)
  bl   dbt_obj_pass
  ldr  r1, =DBT_VCount
  ldrh r0, [r1]
  sub  r0, r0, r4
  bpl  @@time
  add  r0, 228                          ; past the frame's last scanline
@@time:
  strh r0, [r6, OBJR_LINESNOW]
  ldrh r1, [r6, OBJR_LINESMAX]
  cmp  r0, r1
  bls  @@ret
  strh r0, [r6, OBJR_LINESMAX]
@@ret:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; The pass's stack frame (on the game loop's own stack; the game's deeper calls go further below it every frame).
OBJS_BUDGET       equ 0                          ; u32 cycles per scanline
OBJS_RULES        equ 4                          ; u32 DBTO_OBJRULES
OBJS_CULLED       equ 8                          ; u32 entries disabled as wholly outside the view
OBJS_FLARED       equ 12                         ; u32 flares left out
OBJS_N            equ 16                         ; u32 entries the game wrote this frame
OBJS_LEFT         equ 20                         ; u32 the costliest band left
OBJS_RET          equ 24                         ; u32 return addresses of the local routines
OBJS_RET2         equ 28
OBJS_TMP          equ 32
OBJS_LASTFLAME    equ 36                         ; s32 OAM index of his last floor flame sprite (-1: none)
OBJS_SHED         equ 40                         ; u32 sprites left out in this pass
OBJS_ATKPAL       equ 44                         ; u32 his attack entry (the OBJ palette of his attack sprites)
OBJS_NCAND        equ 48                         ; u32 purely visual sprites recorded (step 0: entries kept)
OBJS_HINT         equ 52                         ; u32 step 0: the kept entry to compare first (after the last match)
OBJS_FISTOK       equ 56                         ; u32 step 0: 0 = not asked yet, else 0x80000000 | the OBJ palettes whose
                                                 ;     two pairs of fists and arms are the same entities (dbt_fist_gate)
OBJS_FISTN        equ 60                         ; u32 step 0: fist / arm sprites drawn once
OBJS_FISTK        equ 64                         ; u32 step 0: pixel-identical fist / arm sprites kept (entities differ)
OBJS_CAND         equ 68                         ; u32[DBT_OBJ_CANDS] OAM index | kind << 7 (0 generic particle, 1
                                                 ;     flare) | first band << 8 | the band after its last << 16 | its
                                                 ;     cycles << 24
DBT_OBJ_CANDS     equ 32
DBT_DUP_WINDOW    equ 8                          ; step 0: kept entries searched back from the newest (after the hint)
OBJS_LINES        equ OBJS_CAND + DBT_OBJ_CANDS * 4 ; s16[DBT_OBJ_BANDS + 2] cycles per 2-scanline band (a difference
                                                 ;     array while the entries are read, then summed)
DBT_OBJ_BANDS     equ OAM_VIEW_H / 2
OBJS_SIZE         equ OBJS_LINES + (DBT_OBJ_BANDS + 2) * 2
OBJF_FLARE        equ 0x80                       ; dbt_objsize flags (bits 14 / 15 of an entry, as seen in byte 1)
OBJF_PARTICLE     equ 0x40

; r0 = the budget, r6 = OBJ RAM, r7 = dbt_opts. Clobbers r0-r3, r12.
;   0. exact duplicates (DBTOR_DEDUPE): an entry the game wrote this frame that is pixel for pixel the same sprite as
;      an earlier one is disabled: it would cover the same pixels with the same tiles and colours, under the earlier one
;      (the hardware shows the first in OAM), so the picture is the same and the lines keep its cycles. Compared: not
;      affine, OBJ palette 4 (the hit flash) or one of his room entries but the attack entry (his faces: body, pupil,
;      right half): attributes 0-2 equal; affine 64 x 64 single size on one of his room entries (fists, arms, flares):
;      attributes 0-2 equal but the matrix index, and the two matrices hold the same four parameters (same place, same
;      frame, same rotation and scale). Stacked, the copy's face is such a duplicate whenever both show the same frame
;      on the same spot; a fist or arm of his (a hand entry) only while that side's two fists and two arms are also the
;      same entities field for field, hitboxes included (dbt_fist_gate: then it is one threat; two fists that differ by
;      a pixel, a frame, an angle or anything of their hitboxes are both drawn). Floor flames (his attack entry, not affine) and the
;      eye-beam segments (affine 32 x 32) are not compared (many, rarely the same);
;      240 pixels, or below line 160 without wrapping into it) it is disabled (DBTOR_CULL; it shows nothing, and the
;      hardware charges a sprite whose scanlines are in view whatever its x); else its cycles go to the 2-scanline
;      bands it touches (a band's sum is at least each of its two scanlines' cost);
;   (phase 1, his attack entry not loaded yet: step 0 only. Steps 1-3 cost about 4 scanlines a frame, which the game
;      does not have there with two Balores (measured: lag), and he has nothing purely visual there to leave out)
;   2. only when a band is over the budget: the purely visual sprites are noted (generic particles: OBJ palette 6 / 7,
;      not affine, at most 16 x 16, below the HUD's rows, before his first attack sprite; his flares: his attack entry,
;      64 x 64 affine single size; never anything else), and each one whose bands are over somewhere is left out of
;      this frame, generic particles first, then his flares, in OAM order, each time with the bands brought up to date;
;   3. a band still over: counted; when his floor flames and every sprite before them in OAM already exceed the
;      budget (DBTOR_FLAMEORDER), their OAM order is reversed on odd frames (dbt_obj_reverse): a flame that loses
;      scanlines on one frame is among the first drawn on the next (sprite flicker: measured at +100 %, a flame cut for
;      at most 2 frames in a row, against up to 22 in the game's order; the hardware drops what is past the budget, so
;      a small flame low in a full line can be skipped whole for those frames). Never a floor flame, an eye-beam
;      segment, a face, a fist or Soma's sprite is left out by the pass itself.
dbt_obj_pass:
  push {r4-r7, lr}
  sub  sp, OBJS_SIZE
  str  r0, [sp, OBJS_BUDGET]
  mov  r0, DBTO_OBJRULES
  ldrb r0, [r7, r0]
  str  r0, [sp, OBJS_RULES]
  mov  r0, 0
  str  r0, [sp, OBJS_CULLED]
  str  r0, [sp, OBJS_FLARED]
  str  r0, [sp, OBJS_SHED]
  str  r0, [sp, OBJS_NCAND]
  sub  r0, 1
  str  r0, [sp, OBJS_LASTFLAME]         ; none (step 2 sets it; phase 1 never runs it)
  ldrb r0, [r6, OBJR_ATK]
  str  r0, [sp, OBJS_ATKPAL]
  bl   @@zero
  ldr  r0, =DBT_OamCount                 ; the entries the game wrote this frame (the rest stay parked)
  ldrh r1, [r0, 0]
  ldrh r0, [r0, 2]
  cmp  r0, r1
  bcs  @@n0
  mov  r0, r1
@@n0:
  cmp  r0, OAM_ENTRIES
  bls  @@n1st
  mov  r0, OAM_ENTRIES
@@n1st:
  str  r0, [sp, OBJS_N]
  ; 0. exact duplicates of his face sprites
  ldr  r1, [sp, OBJS_RULES]
  lsr  r1, r1, 5                        ; DBTOR_DEDUPE
  bcc  @@nodup
  bl   @@dedupe
  ldr  r0, [sp, OBJS_N]
@@nodup:
  ldr  r1, [sp, OBJS_ATKPAL]
  cmp  r1, 0
  bne  @@p2
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER_1  ; phase 1 (his attack entry not loaded): only the duplicates (the rest costs
  mov  r1, OBJR_PASSES                  ; CPU the game does not have there, and he has nothing to leave out there)
  bl   dbt_objcount
  b    @@ret
@@p2:
  ldr  r4, =DBT_ShadowOam
  lsl  r5, r0, 3
  add  r5, r5, r4
  mov  r6, sp
  add  r6, OBJS_LINES
  ldr  r0, =dbt_objsize
  mov  r12, r0
  b    @@p1test
  ; 1. every entry (the hot loop: no branch is taken for a sprite inside the view's x 0..239 and 160 lines)
@@p1:
  ldrh r0, [r4, 0]                      ; attribute 0
  ldrh r3, [r4, 2]                      ; attribute 1
  lsr  r1, r0, 14                       ; shape
  lsl  r1, r1, 2
  lsr  r2, r3, 14                       ; size
  orr  r1, r2
  lsl  r1, r1, 2
  lsl  r2, r0, 22
  lsr  r2, r2, 30                       ; mode
  orr  r1, r2
  lsl  r1, r1, 2
  add  r1, r12
  ldr  r1, [r1]                         ; cycles | flags << 14 | height << 16 | width << 24 (0: disabled / invalid)
  cmp  r1, 0
  beq  @@n1
  lsl  r3, r3, 23
  lsr  r3, r3, 23                       ; x
  cmp  r3, OAM_VIEW_W
  bcs  @@xhigh                          ; x 240..511: off to a side, or in view from the left edge
@@xin:
  lsl  r0, r0, 24
  lsr  r0, r0, 24                       ; y
  lsl  r2, r1, 8
  lsr  r2, r2, 24
  add  r2, r0, r2                       ; y + height (unwrapped end)
  cmp  r2, OAM_VIEW_H
  bhi  @@ylow                           ; ends below line 160 (or starts there, or wraps)
@@cost:
  lsl  r1, r1, 18
  lsr  r1, r1, 18                       ; cycles
  lsr  r0, r0, 1
  lsl  r0, r0, 1                        ; first band (byte offset)
  ldrh r3, [r6, r0]
  add  r3, r3, r1
  strh r3, [r6, r0]
  add  r2, 1
  lsr  r2, r2, 1
  lsl  r2, r2, 1                        ; the band after the last
  ldrh r3, [r6, r2]
  sub  r3, r3, r1
  strh r3, [r6, r2]
@@n1:
  add  r4, 8
@@p1test:
  cmp  r4, r5
  bcc  @@p1
  b    @@summed
@@xhigh:
  lsr  r2, r1, 24                       ; width
  add  r2, r3, r2
  sub  r2, 1
  lsr  r2, r2, 9
  beq  @@off                            ; x >= 240 and x + width <= 512: wholly left or right of the view
  b    @@xin
@@ylow:                                 ; y + height > 160
  cmp  r0, OAM_VIEW_H
  bcs  @@low
  lsr  r3, r2, 8
  beq  @@clip
  mov  r0, 0                            ; reaches round into the top as well (128-pixel double size): every line
@@clip:
  mov  r2, OAM_VIEW_H
  b    @@cost
@@low:                                  ; y >= 160: in view only where it wraps round into the top
  sub  r2, 0xFF
  sub  r2, 1                            ; y + height - 256
  ble  @@off
  mov  r0, 0
  b    @@cost
@@off:
  ldr  r0, [sp, OBJS_RULES]
  lsr  r0, r0, 1                        ; DBTOR_CULL
  bcc  @@n1
  mov  r0, r4
  bl   dbt_oam_hide
  ldr  r0, [sp, OBJS_CULLED]
  add  r0, 1
  str  r0, [sp, OBJS_CULLED]
  b    @@n1
@@summed:
  bl   @@summax                         ; r1 = the costliest band
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER_1
  strh r1, [r6, OBJR_LASTPEAK]
  ldrh r0, [r6, OBJR_PEAK]
  cmp  r1, r0
  bls  @@pk
  strh r1, [r6, OBJR_PEAK]
@@pk:
  str  r1, [sp, OBJS_LEFT]
  ldr  r0, [sp, OBJS_BUDGET]
  cmp  r1, r0
  bls  @@left                           ; everything fits (the usual frame)
  ; 2. a band over the budget: the purely visual sprites, then left out where needed
  ldr  r0, [sp, OBJS_RULES]
  mov  r1, DBTOR_PARTICLES | DBTOR_FLARES | DBTOR_FLAMEORDER
  tst  r0, r1
  beq  @@shed                           ; (rules without anything to leave out: only counted)
  bl   @@cands
  ldr  r0, [sp, OBJS_RULES]
  lsr  r0, r0, 2                        ; DBTOR_PARTICLES
  bcc  @@flares
  mov  r0, 0
  bl   @@shedkind
@@flares:
  ldr  r0, [sp, OBJS_RULES]
  lsr  r0, r0, 3                        ; DBTOR_FLARES
  bcc  @@shed
  mov  r0, 1
  bl   @@shedkind
@@shed:
  ; 3. what is left over
  ldr  r0, [sp, OBJS_LEFT]              ; nothing left out: the costliest band is the one summed
  ldr  r1, [sp, OBJS_SHED]
  cmp  r1, 0
  beq  @@over2
  bl   @@max                            ; r0 = the costliest band now
  str  r0, [sp, OBJS_LEFT]
@@over2:
  ldr  r1, [sp, OBJS_BUDGET]
  cmp  r0, r1
  bls  @@left
  mov  r1, OBJR_OVER
  bl   dbt_objcount
  ldr  r1, [sp, OBJS_RULES]
  lsr  r1, r1, 4                        ; DBTOR_FLAMEORDER
  bcc  @@left
  ldr  r5, [sp, OBJS_LASTFLAME]
  cmp  r5, 0
  blt  @@left
  bl   @@flames                         ; -> r1 = the costliest band up to his last floor flame
  ldr  r2, [sp, OBJS_BUDGET]
  cmp  r1, r2
  bls  @@left
  mov  r1, OBJR_FLAMEOVER
  bl   dbt_objcount
  ldr  r0, =FrameCounter
  ldr  r0, [r0]
  lsr  r0, r0, 1
  bcc  @@left                           ; even frames: the game's order
  ldr  r0, [sp, OBJS_LASTFLAME]
  ldrb r1, [r6, OBJR_ATK]
  bl   dbt_obj_reverse
  mov  r1, OBJR_REVERSED
  bl   dbt_objcount
@@left:
  ldr  r0, [sp, OBJS_LEFT]              ; the costliest band left
  ldrh r1, [r6, OBJR_MAXBAND]
  cmp  r0, r1
  bls  @@counters
  strh r0, [r6, OBJR_MAXBAND]
@@counters:
  mov  r1, OBJR_PASSES
  bl   dbt_objcount
  ldr  r0, [sp, OBJS_CULLED]
  strb r0, [r6, OBJR_CULLED]
  ldr  r0, [sp, OBJS_FLARED]
  cmp  r0, 0
  beq  @@ret
  mov  r1, OBJR_SHEDFRAMES
  bl   dbt_objcount
@@ret:
  add  sp, OBJS_SIZE
  pop  {r4-r7}
  pop  {r0}
  bx   r0

; local routines: none pushes, so the frame is at sp in each (a routine that calls another keeps lr in the frame)
@@zero:                                 ; the bands (and the spare end entries) = 0. Clobbers r0-r2.
  mov  r0, 0
  mov  r2, sp
  add  r2, OBJS_LINES
  mov  r1, (DBT_OBJ_BANDS + 2) * 2
@@z:
  sub  r1, 4
  str  r0, [r2, r1]
  bne  @@z
  bx   lr
@@summax:                               ; the difference array summed into cycles per band -> r1 = the costliest.
  mov  r3, sp                           ; Clobbers r0, r2, r3, r7.
  add  r3, OBJS_LINES
  mov  r7, DBT_OBJ_BANDS * 2
  add  r7, r7, r3
  mov  r0, 0
  mov  r1, 0
@@s:
  mov  r2, 0
  ldsh r2, [r3, r2]
  add  r0, r0, r2
  strh r0, [r3, 0]
  cmp  r0, r1
  bhi  @@new1
@@s1:
  mov  r2, 2
  ldsh r2, [r3, r2]
  add  r0, r0, r2
  strh r0, [r3, 2]
  cmp  r0, r1
  bhi  @@new2
@@s2:
  add  r3, 4
  cmp  r3, r7
  bcc  @@s
  bx   lr
@@new1:
  mov  r1, r0
  b    @@s1
@@new2:
  mov  r1, r0
  b    @@s2
@@max:                                  ; -> r0 = the costliest band. Clobbers r1-r3.
  mov  r0, 0
  mov  r2, sp
  add  r2, OBJS_LINES
  mov  r1, DBT_OBJ_BANDS * 2
@@m:
  sub  r1, 2
  ldrh r3, [r2, r1]
  cmp  r3, r0
  bls  @@mn
  mov  r0, r3
@@mn:
  cmp  r1, 0
  bne  @@m
  bx   lr
@@flames:                               ; the bands again with his entries up to his last floor flame only (r5 = its
  mov  r0, lr                           ; index) -> r1 = the costliest. Clobbers r0-r5, r7.
  str  r0, [sp, OBJS_RET]
  bl   @@zero
  ldr  r4, =DBT_ShadowOam
  lsl  r5, r5, 3
  add  r5, r5, r4
@@f:
  mov  r0, r4
  bl   dbt_oam_decode
  cmp  r3, 0
  bne  @@fn
  cmp  r1, r0
  bls  @@fn
  mov  r3, sp                           ; into the difference array
  add  r3, OBJS_LINES
  lsr  r0, r0, 1
  lsl  r0, r0, 1
  ldrh r7, [r3, r0]
  add  r7, r7, r2
  strh r7, [r3, r0]
  add  r1, 1
  lsr  r1, r1, 1
  lsl  r1, r1, 1
  ldrh r7, [r3, r1]
  sub  r7, r7, r2
  strh r7, [r3, r1]
@@fn:
  add  r4, 8
  cmp  r4, r5
  bls  @@f
  bl   @@summax
  ldr  r0, [sp, OBJS_RET]
  bx   r0
@@cands:                                ; the purely visual sprites -> OBJS_CAND (and his last floor flame). r6 = OBJ
  mov  r0, 0                            ; RAM. Clobbers r0-r5, r7.
  str  r0, [sp, OBJS_NCAND]
  sub  r0, 1
  str  r0, [sp, OBJS_LASTFLAME]
  mov  r7, 0                            ; 1 once his first attack sprite came
  ldr  r4, =DBT_ShadowOam
  ldr  r5, [sp, OBJS_N]
  lsl  r5, r5, 3
  add  r5, r5, r4
@@cl:
  cmp  r4, r5
  bcs  @@cdone
  ldrh r0, [r4, 4]
  lsr  r0, r0, 12                       ; OBJ palette
  ldr  r1, [sp, OBJS_ATKPAL]
  cmp  r0, r1
  beq  @@catk
  cmp  r7, 0
  bne  @@cnext                          ; behind his first attack sprite (the door, ...): never left out
  sub  r0, 6
  cmp  r0, 1
  bhi  @@cnext                          ; not OBJ palette 6 / 7
  ldrh r0, [r4, 0]
  lsl  r0, r0, 24
  lsr  r0, r0, 24                       ; y
  cmp  r0, OAM_PARKED_Y
  bcc  @@cnext                          ; the HUD's rows
  cmp  r0, OAM_VIEW_H
  bcs  @@cnext                          ; below the view / wrapping
  mov  r3, OBJF_PARTICLE
  b    @@ckind
@@catk:
  mov  r7, 1
  ldrh r0, [r4, 0]
  lsl  r1, r0, 22
  lsr  r1, r1, 30
  bne  @@cflare
  ldr  r1, =DBT_ShadowOam               ; a floor flame (not affine): the last so far
  sub  r1, r4, r1
  lsr  r1, r1, 3
  str  r1, [sp, OBJS_LASTFLAME]
  b    @@cnext
@@cflare:
  mov  r3, OBJF_FLARE
@@ckind:                                ; r3 = the shape flag it needs
  ldrh r0, [r4, 0]
  ldrh r2, [r4, 2]
  lsr  r1, r0, 14
  lsl  r1, r1, 2
  lsr  r2, r2, 14
  orr  r1, r2
  lsl  r1, r1, 2
  lsl  r2, r0, 22
  lsr  r2, r2, 30
  orr  r1, r2
  lsl  r1, r1, 2
  add  r1, r12
  ldr  r1, [r1]                         ; (entries left out by the cull are disabled: 0)
  lsr  r2, r1, 8
  and  r2, r3
  beq  @@cnext                          ; not that shape
  lsl  r0, r0, 24
  lsr  r0, r0, 24                       ; y
  lsl  r2, r1, 8
  lsr  r2, r2, 24
  add  r2, r0, r2                       ; y + height
  cmp  r0, OAM_VIEW_H
  bcs  @@cnext                          ; (a flare wrapping in from below: not left out)
  cmp  r2, OAM_VIEW_H
  bls  @@cin
  mov  r2, OAM_VIEW_H
@@cin:
  lsr  r0, r0, 1                        ; first band
  add  r2, 1
  lsr  r2, r2, 1                        ; the band after the last
  lsl  r1, r1, 18
  lsr  r1, r1, 18                       ; cycles (at most 138 for these two kinds)
  lsl  r1, r1, 8
  orr  r1, r2
  lsl  r1, r1, 8
  orr  r1, r0
  lsl  r1, r1, 8                        ; cycles << 24 | end << 16 | first << 8
  ldr  r0, =DBT_ShadowOam
  sub  r0, r4, r0
  lsr  r0, r0, 3
  orr  r1, r0                           ; | OAM index
  cmp  r3, OBJF_FLARE
  bne  @@crec
  mov  r0, 0x80
  orr  r1, r0                           ; | kind 1 << 7
@@crec:
  ldr  r0, [sp, OBJS_NCAND]
  cmp  r0, DBT_OBJ_CANDS
  bcs  @@cnext
  add  r0, 1
  str  r0, [sp, OBJS_NCAND]
  sub  r0, 1
  lsl  r0, r0, 2
  add  r0, sp
  str  r1, [r0, OBJS_CAND]
@@cnext:
  add  r4, 8
  b    @@cl
@@cdone:
  cmp  r7, 0
  bne  @@cret
  str  r7, [sp, OBJS_NCAND]             ; none of his attack sprites shows: nothing is left out (the particle rule
@@cret:                                 ; needs one after them)
  bx   lr
@@shedkind:                             ; r0 = 0 generic particles / 1 flares: each recorded one whose bands are over
  mov  r1, lr                           ; somewhere is disabled and its cycles taken off its bands. Clobbers r0-r5, r7;
  str  r1, [sp, OBJS_RET2]              ; r6 = OBJ RAM again at the end.
  mov  r5, r0
  mov  r4, 0
@@sk:
  ldr  r0, [sp, OBJS_NCAND]
  cmp  r4, r0
  bcs  @@skdone
  lsl  r0, r4, 2
  add  r0, sp
  ldr  r0, [r0, OBJS_CAND]
  lsl  r1, r0, 24
  lsr  r1, r1, 31                       ; kind
  cmp  r1, r5
  bne  @@sknext
  lsl  r1, r0, 16
  lsr  r1, r1, 24
  lsl  r1, r1, 1                        ; first band (byte offset)
  lsl  r2, r0, 8
  lsr  r2, r2, 24
  lsl  r2, r2, 1                        ; the band after the last
  mov  r3, sp
  add  r3, OBJS_LINES
  ldr  r7, [sp, OBJS_BUDGET]
@@ska:
  cmp  r1, r2
  bcs  @@sknext                         ; none of its bands is over: kept
  ldrh r6, [r3, r1]
  cmp  r6, r7
  bhi  @@skout
  add  r1, 2
  b    @@ska
@@skout:
  str  r0, [sp, OBJS_TMP]
  lsl  r0, r0, 25
  lsr  r0, r0, 22                       ; OAM index * 8
  ldr  r1, =DBT_ShadowOam
  add  r0, r0, r1
  bl   dbt_oam_hide
  ldr  r0, [sp, OBJS_TMP]
  lsr  r7, r0, 24                       ; its cycles
  lsl  r1, r0, 16
  lsr  r1, r1, 24
  lsl  r1, r1, 1
  lsl  r2, r0, 8
  lsr  r2, r2, 24
  lsl  r2, r2, 1
  mov  r3, sp
  add  r3, OBJS_LINES
@@sks:
  cmp  r1, r2
  bcs  @@skc
  ldrh r6, [r3, r1]
  sub  r6, r6, r7
  strh r6, [r3, r1]
  add  r1, 2
  b    @@sks
@@skc:
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER_1
  ldr  r0, [sp, OBJS_SHED]
  add  r0, 1
  str  r0, [sp, OBJS_SHED]
  mov  r1, OBJR_SHEDP
  cmp  r5, 0
  beq  @@skcount
  ldr  r0, [sp, OBJS_FLARED]
  add  r0, 1
  str  r0, [sp, OBJS_FLARED]
  mov  r1, OBJR_SHEDF
@@skcount:
  bl   dbt_objcount
@@sknext:
  add  r4, 1
  b    @@sk
@@skdone:
  ldr  r6, =DS_RAM_DOUBLEBALORETOGETHER_1
  ldr  r0, [sp, OBJS_RET2]
  bx   r0
  .pool
@@dedupe:                               ; step 0: exact duplicates of his sprites disabled (the later one); the kept
  mov  r0, lr                           ; ones' entry addresses go to OBJS_CAND (step 2 records its own), the number
  str  r0, [sp, OBJS_RET]               ; left out to OBJR_DUPS. Clobbers r0-r7, r12 (r6 / r7 / r12 are set again by
  mov  r0, 0                            ; the caller).
  str  r0, [sp, OBJS_TMP]               ; duplicates left out
  str  r0, [sp, OBJS_HINT]
  str  r0, [sp, OBJS_FISTOK]
  str  r0, [sp, OBJS_FISTN]
  str  r0, [sp, OBJS_FISTK]
  ldr  r4, =DBT_ShadowOam
  ldr  r5, [sp, OBJS_N]
  lsl  r5, r5, 3
  add  r5, r5, r4
@@dl:
  cmp  r4, r5
  bcs  @@ddone
  ldrh r0, [r4, 0]                      ; attribute 0
  ldrh r1, [r4, 4]
  lsr  r1, r1, 12                       ; OBJ palette
  lsr  r2, r0, 8
  lsl  r2, r2, 30                       ; mode (attribute 0 bits 8-9)
  beq  @@dflat
  lsr  r2, r2, 30
  cmp  r2, 1
  bne  @@dnext                          ; double size, or disabled
  lsr  r2, r0, 14
  bne  @@dnext                          ; affine: only square ...
  ldrh r2, [r4, 2]
  lsr  r2, r2, 14
  cmp  r2, 3
  bne  @@dnext                          ; ... 64 x 64 (fists, arms, flares; never the eye-beam segments)
  sub  r1, PAL_FIRST
  cmp  r1, PAL_COUNT - 1
  bhi  @@dnext                          ; not one of his room entries
  ldr  r3, =0x3E000000                  ; attribute 1 bits 9-13: its matrix (compared by its contents, @@dmat)
  b    @@dcand
@@dflat:
  ldr  r2, [sp, OBJS_ATKPAL]
  cmp  r1, r2
  beq  @@dnext                          ; his attack entry (floor flames): never
  mov  r3, 0                            ; every attribute bit counts (flips)
  cmp  r1, 4
  beq  @@dcand                          ; the hit flash
  sub  r1, PAL_FIRST
  cmp  r1, PAL_COUNT - 1
  bhi  @@dnext                          ; not one of his room entries
@@dcand:                                ; r3 = the attribute bits that may differ (affine: the matrix index)
  ldr  r2, [r4, 0]                      ; attributes 0 and 1 (entries are 8-byte aligned)
  bic  r2, r3
  ldr  r7, [sp, OBJS_HINT]              ; first the kept entry after the last one matched: the copy's sprites of one
  ldr  r6, [sp, OBJS_NCAND]             ; z value repeat the original's, in the same order, right after them
  cmp  r7, r6
  bcs  @@dscan
  lsl  r0, r7, 2
  add  r0, sp
  ldr  r0, [r0, OBJS_CAND]
  bl   @@dsame
  beq  @@dhit
@@dscan:                                ; then the last DBT_DUP_WINDOW kept ones, newest first
  ldr  r7, [sp, OBJS_NCAND]
  mov  r1, r7
  sub  r1, DBT_DUP_WINDOW
  bpl  @@dw
  mov  r1, 0
@@dw:
  sub  r7, 1
  cmp  r7, r1
  blt  @@dkeep                          ; equal to none of them: kept (a duplicate farther back is only drawn twice)
  lsl  r0, r7, 2
  add  r0, sp
  ldr  r0, [r0, OBJS_CAND]
  ldr  r6, [r0, 0]                      ; (attributes 0-1 here: most kept entries differ there)
  bic  r6, r3
  cmp  r6, r2
  bne  @@dw
  bl   @@dsame
  bne  @@dw
@@dhit:                                 ; r7 = the kept entry it repeats
  cmp  r3, 0
  beq  @@dmerge                         ; a face sprite
  ldrh r0, [r4, 4]
  lsr  r6, r0, 12                       ; its OBJ palette
  ldr  r0, [sp, OBJS_ATKPAL]
  cmp  r6, r0
  beq  @@dmerge                         ; a flare (his attack entry): purely visual
  ldr  r0, [sp, OBJS_FISTOK]            ; a fist or an arm: drawn once only while that side's two fists and two arms are
  cmp  r0, 0                            ; the same entities field for field, hitboxes included (asked once a pass)
  bne  @@dgated
  bl   dbt_fist_gate
  str  r0, [sp, OBJS_FISTOK]
@@dgated:
  lsr  r0, r6
  lsr  r0, r0, 1
  bcs  @@dfist
  ldr  r0, [sp, OBJS_FISTK]             ; the same pixels, but not the same threat: both drawn
  add  r0, 1
  str  r0, [sp, OBJS_FISTK]
  b    @@dkeep
@@dfist:
  ldr  r0, [sp, OBJS_FISTN]
  add  r0, 1
  str  r0, [sp, OBJS_FISTN]
@@dmerge:
  add  r7, 1
  str  r7, [sp, OBJS_HINT]
  mov  r0, r4                           ; the same picture on the same pixels, under the earlier one: drawn once
  bl   dbt_oam_hide
  ldr  r0, [sp, OBJS_TMP]
  add  r0, 1
  str  r0, [sp, OBJS_TMP]
  b    @@dnext
@@dkeep:
  ldr  r7, [sp, OBJS_NCAND]
  cmp  r7, DBT_OBJ_CANDS
  bcs  @@dnext                          ; (more than 32 kept: the rest are only drawn)
  lsl  r0, r7, 2
  add  r0, sp
  str  r4, [r0, OBJS_CAND]
  add  r7, 1
  str  r7, [sp, OBJS_NCAND]
@@dnext:
  add  r4, 8
  b    @@dl
@@ddone:
  ldr  r0, [sp, OBJS_TMP]
  ldr  r1, =DS_RAM_DOUBLEBALORETOGETHER_1
  strb r0, [r1, OBJR_DUPS]
  ldr  r0, [sp, OBJS_FISTN]
  ldr  r1, [sp, OBJS_FISTK]
  ldr  r2, [sp, OBJS_FISTOK]
  bl   dbt_fist_count
  mov  r0, 0
  str  r0, [sp, OBJS_NCAND]
  ldr  r0, [sp, OBJS_RET]
  bx   r0
@@dsame:                                ; r0 = a kept entry, r2 = this entry's attributes 0-1 without the r3 bits, r4 =
  ldr  r6, [r0, 0]                      ; this entry -> flags EQ: the same picture (affine: the same matrix contents).
  bic  r6, r3                           ; Keeps r1-r5, r7. Clobbers r0, r6, r12.
  cmp  r6, r2
  bne  @@dsret
  ldrh r6, [r0, 4]                      ; attribute 2 (tiles, priority, palette)
  mov  r12, r6
  ldrh r6, [r4, 4]
  cmp  r6, r12
  bne  @@dsret
  cmp  r3, 0
  bne  @@dmat                           ; affine: the matrices (returns to our caller with its flags)
@@dsret:
  bx   lr
@@dmat:                                 ; r0 = a kept affine entry, r4 = this one -> flags EQ when their matrices hold
  push {r1, r2}                         ; the same four parameters (the same index, or equal contents). Clobbers r0, r6.
  ldrh r1, [r0, 2]
  lsl  r1, r1, 18
  lsr  r1, r1, 27                       ; matrix index
  ldrh r2, [r4, 2]
  lsl  r2, r2, 18
  lsr  r2, r2, 27
  cmp  r1, r2
  beq  @@dmret
  lsl  r1, r1, 5
  lsl  r2, r2, 5                        ; matrix n: attribute 3 of entries 4n..4n+3
  ldr  r0, =DBT_ShadowOam + 6
  add  r1, r1, r0
  add  r2, r2, r0
  ldrh r0, [r1, 0]                      ; pa
  ldrh r6, [r2, 0]
  cmp  r0, r6
  bne  @@dmret
  ldrh r0, [r1, 8]                      ; pb
  ldrh r6, [r2, 8]
  cmp  r0, r6
  bne  @@dmret
  ldrh r0, [r1, 16]                     ; pc
  ldrh r6, [r2, 16]
  cmp  r0, r6
  bne  @@dmret
  ldrh r0, [r1, 24]                     ; pd
  ldrh r6, [r2, 24]
  cmp  r0, r6
@@dmret:
  pop  {r1, r2}
  bx   lr
  .pool

; r0 = a shadow OAM entry -> r0 = its first scanline in view (0..159), r1 = the scanline after its last (r1 <= r0: none
; in view), r2 = its OBJ cycles per scanline (width; affine 10 + 2 x width; double size: twice the width and height),
; r3 = 0 shown, 1 disabled (or an invalid shape), 2 wholly outside the view: left or right of the 240 pixels (x >= 240
; and x + width <= 512 in the 9-bit wrap; r0 / r1 still its scanlines), or no scanline in view. A sprite wrapping from
; below line 160 into the top whose scanlines reach both (128-pixel double size only) is taken as covering every line.
dbt_oam_decode:
  push {r4, r5}
  ldrh r4, [r0, 0]                      ; attribute 0
  ldrh r5, [r0, 2]                      ; attribute 1
  lsr  r1, r4, 14
  lsl  r1, r1, 2
  lsr  r2, r5, 14
  orr  r1, r2
  lsl  r1, r1, 2
  lsl  r2, r4, 22
  lsr  r2, r2, 30
  orr  r1, r2
  lsl  r1, r1, 2                        ; ((shape * 4 + size) * 4 + mode) * 4
  ldr  r2, =dbt_objsize
  ldr  r1, [r2, r1]                     ; cycles | flags << 14 | height << 16 | width << 24
  cmp  r1, 0
  beq  @@disabled
  push {r1}
  lsl  r3, r1, 8
  lsr  r3, r3, 24                       ; height
  lsr  r2, r1, 24                       ; width
  lsl  r4, r4, 24
  lsr  r4, r4, 24                       ; y (0..255; the scanlines wrap at 256)
  add  r3, r4, r3
  sub  r3, 1                            ; its last scanline, unwrapped
  lsr  r0, r3, 8
  beq  @@nowrap
  mov  r0, 0                            ; wraps into the top: lines 0 .. last - 256
  lsl  r1, r3, 24
  lsr  r1, r1, 24
  add  r1, 1
  cmp  r4, OAM_VIEW_H
  bcs  @@lines
  mov  r1, OAM_VIEW_H                   ; and starts in view too: every line
  b    @@lines
@@nowrap:
  mov  r0, r4
  add  r1, r3, 1
  cmp  r0, OAM_VIEW_H
  bcc  @@clip
  mov  r1, r0                           ; below the view
  b    @@lines
@@clip:
  cmp  r1, OAM_VIEW_H
  bls  @@lines
  mov  r1, OAM_VIEW_H
@@lines:
  lsl  r3, r5, 23
  lsr  r3, r3, 23                       ; x (0..511)
  mov  r4, 2
  cmp  r1, r0
  bls  @@cost                           ; no scanline in view
  cmp  r3, OAM_VIEW_W
  bcc  @@shown
  add  r3, r3, r2
  sub  r3, 1
  lsr  r3, r3, 9
  beq  @@cost                           ; x >= 240 and x + width <= 512: left or right of the view
@@shown:
  mov  r4, 0
@@cost:
  pop  {r2}
  lsl  r2, r2, 18
  lsr  r2, r2, 18                       ; cycles
  mov  r3, r4
  pop  {r4, r5}
  bx   lr
@@disabled:
  mov  r0, 0
  mov  r1, 0
  mov  r2, 0
  mov  r3, 1
  pop  {r4, r5}
  bx   lr
  .pool

; r0 = a shadow OAM entry: disabled for this frame (mode 2; the game writes every attribute of a used entry anew each
; frame, and an unused one stays hidden). Clobbers r1, r2.
dbt_oam_hide:
  ldrh r1, [r0, 0]
  mov  r2, 3
  lsl  r2, r2, 8
  bic  r1, r2
  mov  r2, 2
  lsl  r2, r2, 8
  orr  r1, r2
  strh r1, [r0, 0]
  bx   lr

; Step 0's gate for fists and arms (asked once a pass, only when one of their sprites is pixel for pixel an earlier
; one): fists are threats, so a fist or arm sprite is drawn once only while its side's two hands (0x080B4C7D; side =
; h-flip, set on the left hand) and their two arms (0x080B4A29, +0x14 = the hand; the arm has the contact hitbox) of
; the original and the copy are the same entities field for field (dbt_same: every byte but their identity, and the
; same hitbox and hurtbox) - then the two threats are one and the same. -> r0 = 0x80000000 | a bit for each OBJ palette
; (+0x5A bits 3-6) a sprite may be merged on: all but the palettes of the hands and arms of a side whose two pairs are
; not the same (or not both there). Keeps r4-r7.
dbt_fist_gate:
  push {r4-r7, lr}
  sub  sp, 32                           ; hands [sp]: the original's left, right, the copy's left, right; arms [sp + 16]
  mov  r6, sp
  mov  r0, 0
  mov  r1, 0
@@clr:
  str  r0, [r6, r1]
  add  r1, 4
  cmp  r1, 32
  bcc  @@clr
  ldr  r0, =DS_RAM_DOUBLEBALORETOGETHER
  ldr  r4, [r0, DBTR_ORIG]
  ldr  r5, [r0, DBTR_COPY]
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@hl:
  ldr  r1, [r0]
  ldr  r2, =DBT_HandUpd
  cmp  r1, r2
  bne  @@hn
  ldr  r1, [r0, ENT_OWNER]
  mov  r2, 0
  cmp  r1, r4
  beq  @@hside
  mov  r2, 8
  cmp  r1, r5
  bne  @@hn
@@hside:
  mov  r1, ENT_F58
  ldrb r1, [r0, r1]
  lsl  r1, r1, 25                       ; h-flip (bit 6): the left hand -> sign
  bmi  @@hput
  add  r2, 4
@@hput:
  str  r0, [r6, r2]
@@hn:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@hl
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@al:
  ldr  r1, [r0]
  ldr  r2, =DBT_ArmUpd
  cmp  r1, r2
  bne  @@an
  ldr  r1, [r0, ENT_HANDOF]
  cmp  r1, 0
  beq  @@an
  mov  r2, 0
@@af:
  ldr  r7, [r6, r2]
  cmp  r7, r1
  beq  @@aput
  add  r2, 4
  cmp  r2, 16
  bcc  @@af
  b    @@an
@@aput:
  add  r2, 16
  str  r0, [r6, r2]
@@an:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@al
  mov  r5, 0                            ; palettes of sides that differ
  mov  r7, 0                            ; side: 0 left, 4 right
@@side:
  mov  r3, 0                            ; this side's palettes (its hands' and arms')
  mov  r4, 0
@@pals:
  add  r2, r6, r7
  ldr  r0, [r2, r4]
  bl   @@palbit
  add  r4, 8
  cmp  r4, 32
  bcc  @@pals
  add  r2, r6, r7
  ldr  r0, [r2, 0]                      ; the two hands
  ldr  r1, [r2, 8]
  bl   @@pair
  bne  @@differ
  add  r2, r6, r7
  ldr  r0, [r2, 16]                     ; the two arms
  ldr  r1, [r2, 24]
  bl   @@pair
  beq  @@nexts
@@differ:
  orr  r5, r3
@@nexts:
  add  r7, 4
  cmp  r7, 8
  bcc  @@side
  ldr  r0, =0x8000FFFF                  ; every palette but those of a side that differs (a palette no fist or arm
  bic  r0, r5                           ; shows is no threat's: his flares before the arming named his attack entry)
  add  sp, 32
  pop  {r4-r7}
  pop  {r1}
  bx   r1
@@palbit:                               ; r0 = an entity or 0: r3 |= 1 << its OBJ palette. Clobbers r0-r2.
  cmp  r0, 0
  beq  @@pbr
  mov  r1, ENT_F5A
  ldrb r1, [r0, r1]
  lsl  r1, r1, 25
  lsr  r1, r1, 28                       ; bits 3-6
  mov  r2, 1
  lsl  r2, r1
  orr  r3, r2
@@pbr:
  bx   lr
@@pair:                                 ; r0 / r1 = two entities (0 = none) -> flags EQ: both there and the same
  cmp  r0, 0
  beq  @@pno
  cmp  r1, 0
  beq  @@pno
  b    dbt_same                         ; (returns to our caller)
@@pno:
  cmp  r6, 0                            ; NE (r6 = sp, never 0)
  bx   lr
  .pool

; r0 / r1 = two entities -> flags EQ when they are the same field for field (every bit dbt_cmpmask keeps: all but
; their identity - list links, an arm's slot number (+0x10), owner, an arm's hand, a hand's keyframe block, affine matrix index, sprite record,
; hitbox index) and, when they have a hitbox (+0x72 bit 0, SetHitbox's check), their hitbox and hurtbox are the same
; (DBT_HitboxTable by their +0x73). Keeps r0, r1, r3-r7. Clobbers r2.
dbt_same:
  push {r3-r6}
  ldr  r4, =dbt_cmpmask
  mov  r5, 0
@@w:
  ldr  r2, [r0, r5]
  ldr  r3, [r1, r5]
  eor  r2, r3
  ldr  r3, [r4, r5]
  tst  r2, r3
  bne  @@ret
  add  r5, 4
  cmp  r5, DS_ENTITY_SIZE
  bcc  @@w
  mov  r2, 0x72
  ldrb r2, [r0, r2]
  lsr  r2, r2, 1
  bcc  @@eq                             ; no hitbox
  mov  r2, 0x73
  ldrb r3, [r1, r2]
  ldrb r2, [r0, r2]
  lsl  r2, r2, 3
  lsl  r3, r3, 3
  ldr  r4, =DBT_HitboxTable
  add  r2, r2, r4
  add  r3, r3, r4
  ldr  r4, [r2, 0]
  ldr  r5, [r3, 0]
  cmp  r4, r5
  bne  @@ret
  ldr  r4, [r2, 4]
  ldr  r5, [r3, 4]
  cmp  r4, r5
  b    @@ret
@@eq:
  cmp  r2, r2
@@ret:
  pop  {r3-r6}
  bx   lr
  .pool

; r0 = fist / arm sprites drawn once in this pass, r1 = pixel-identical ones kept, r2 = the gate (0: not asked) ->
; FISTR_* and the events. Clobbers r0-r3.
dbt_fist_count:
  push {r4, r5}
  ldr  r3, =DS_RAM_DOUBLEBALORETOGETHER_2
  strb r0, [r3, FISTR_MERGED]           ; (at most 128 entries a pass)
  strb r1, [r3, FISTR_KEPT]
  mov  r4, 0
  cmp  r2, 0
  beq  @@g
  lsr  r4, r2, 8
  mov  r5, 0x3C                         ; OBJ palettes 10-13 -> bits 2-5
  and  r4, r5
  mov  r5, 0x80
  orr  r4, r5
@@g:
  strb r4, [r3, FISTR_GATE]
  ldr  r5, =DS_RAM_DOUBLEBALORETOGETHER
  cmp  r0, 0
  beq  @@k
  ldrh r4, [r3, FISTR_MERGEFR]
  add  r4, 1
  lsr  r2, r4, 16
  sub  r4, r4, r2
  strh r4, [r3, FISTR_MERGEFR]
  ldrh r4, [r3, FISTR_MERGEN]
  add  r4, r4, r0
  lsr  r2, r4, 16
  beq  @@m
  ldr  r4, =0xFFFF
@@m:
  strh r4, [r3, FISTR_MERGEN]
  ldr  r4, [r5, DBTR_EVENTS]
  ldr  r2, =DBTE_FISTMERGED
  orr  r4, r2
  str  r4, [r5, DBTR_EVENTS]
@@k:
  cmp  r1, 0
  beq  @@ret
  ldrh r4, [r3, FISTR_KEPTN]
  add  r4, r4, r1
  lsr  r2, r4, 16
  beq  @@n
  ldr  r4, =0xFFFF
@@n:
  strh r4, [r3, FISTR_KEPTN]
  ldr  r4, [r5, DBTR_EVENTS]
  ldr  r2, =DBTE_FISTKEPT
  orr  r4, r2
  str  r4, [r5, DBTR_EVENTS]
@@ret:
  pop  {r4, r5}
  bx   lr
  .pool

.align 4
dbt_cmpmask:                            ; per word of an entity: the bits dbt_same compares (0: the entity's identity)
  .word 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFF0000, 0xFFFFFFFF  ; 0x00 update, 0x04 draw, 0x08 links | state, substate, 0x0C
  .word 0xFFFFFF00, 0x00000000, 0x00000000, 0xFFFFFFFF  ; 0x10 (an arm's own slot number), 0x14 an arm's hand, 0x18 his body, 0x1C
  .word 0xFFFFFFFF, 0xFFFFFFFF, 0x00000000, 0xFFFFFFFF  ; 0x20, 0x24 anchor, 0x28 a hand's keyframe block, 0x2C
  .word 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF  ; 0x30 .. 0x3C
  .word 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF  ; 0x40 x, 0x44 y, 0x48, 0x4C
  .word 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFE0, 0xFFFFFFFF  ; 0x50, 0x54, 0x58 flags but the affine matrix index, 0x5C
  .word 0xFFFFFFFF, 0x00000000, 0xFFFFFFFF, 0xFFFFFFFF  ; 0x60, 0x64 sprite record, 0x68, 0x6C
  .word 0x00FFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF  ; 0x70 collision flags but 0x73 the hitbox index, 0x74 .. 0x7C
  .word 0xFFFFFFFF                                      ; 0x80
dbt_cmpmask_end:
.if (dbt_cmpmask_end - dbt_cmpmask) != DS_ENTITY_SIZE
  .error "dbt_cmpmask: one word per entity word"
.endif

; r0 = the OAM index of his last floor flame, r1 = his attack entry: the floor flames' entries (his attack entry, not
; affine) up to it swap their attributes 0-2 end for end (attribute 3 belongs to the affine matrices and stays). Their
; overlap order among themselves is all that changes. Clobbers r0-r3.
dbt_obj_reverse:
  push {r4, r5, lr}
  ldr  r4, =DBT_ShadowOam
  lsl  r5, r0, 3
  add  r5, r5, r4
@@lo:
  cmp  r4, r5
  bcs  @@done
  mov  r0, r4
  bl   @@flame
  bne  @@hi
  add  r4, 8
  b    @@lo
@@hi:
  cmp  r5, r4
  bls  @@done
  mov  r0, r5
  bl   @@flame
  bne  @@swap
  sub  r5, 8
  b    @@hi
@@swap:
  ldrh r0, [r4, 0]
  ldrh r2, [r5, 0]
  strh r2, [r4, 0]
  strh r0, [r5, 0]
  ldrh r0, [r4, 2]
  ldrh r2, [r5, 2]
  strh r2, [r4, 2]
  strh r0, [r5, 2]
  ldrh r0, [r4, 4]
  ldrh r2, [r5, 4]
  strh r2, [r4, 4]
  strh r0, [r5, 4]
  add  r4, 8
  sub  r5, 8
  b    @@lo
@@done:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
@@flame:                                ; r0 = an entry, r1 = his attack entry -> flags NE: a floor flame. Clobbers r2, r3.
  ldrh r2, [r0, 4]
  lsr  r2, r2, 12
  cmp  r2, r1
  bne  @@no
  ldrh r2, [r0, 0]
  lsl  r2, r2, 22
  lsr  r2, r2, 30
  bne  @@no
  mov  r3, 1
  cmp  r3, 0                            ; NE
  bx   lr
@@no:
  mov  r3, 0
  cmp  r3, 0                            ; EQ
  bx   lr
  .pool

; r1 = an OBJ RAM counter offset (u16, saturating), r6 = OBJ RAM. Clobbers r0, r2.
dbt_objcount:
  ldrh r0, [r6, r1]
  add  r0, 1
  lsr  r2, r0, 16
  sub  r0, r0, r2
  strh r0, [r6, r1]
  bx   lr

.align 4
dbt_objsize:                            ; by ((shape * 4 + size) * 4 + mode): cycles (GBATEK: width; affine 10 + 2 x
                                        ; width, double size doubled) | 0x4000 a particle's shape (not affine, at most
                                        ; 16 x 16) | 0x8000 a flare's (64 x 64 affine single size) | height << 16 |
                                        ; width << 24; 0 = disabled (mode 2) or the invalid shape 3
  .word 0x08084008, 0x0808001A, 0x00000000, 0x1010002A  ; shape 0 size 0: modes 0-3
  .word 0x10104010, 0x1010002A, 0x00000000, 0x2020004A  ; shape 0 size 1: modes 0-3
  .word 0x20200020, 0x2020004A, 0x00000000, 0x4040008A  ; shape 0 size 2: modes 0-3
  .word 0x40400040, 0x4040808A, 0x00000000, 0x8080010A  ; shape 0 size 3: modes 0-3
  .word 0x10084010, 0x1008002A, 0x00000000, 0x2010004A  ; shape 1 size 0: modes 0-3
  .word 0x20080020, 0x2008004A, 0x00000000, 0x4010008A  ; shape 1 size 1: modes 0-3
  .word 0x20100020, 0x2010004A, 0x00000000, 0x4020008A  ; shape 1 size 2: modes 0-3
  .word 0x40200040, 0x4020008A, 0x00000000, 0x8040010A  ; shape 1 size 3: modes 0-3
  .word 0x08104008, 0x0810001A, 0x00000000, 0x1020002A  ; shape 2 size 0: modes 0-3
  .word 0x08200008, 0x0820001A, 0x00000000, 0x1040002A  ; shape 2 size 1: modes 0-3
  .word 0x10200010, 0x1020002A, 0x00000000, 0x2040004A  ; shape 2 size 2: modes 0-3
  .word 0x20400020, 0x2040004A, 0x00000000, 0x4080008A  ; shape 2 size 3: modes 0-3
  .word 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0  ; shape 3 (invalid)

dbt_end:

.endarea
.close
