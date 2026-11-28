; swarms.asm - DiamondSoul swarm director (armips v0.11.0, Thumb). Our own work.
; Design: docs/DIAMONDSOUL-DESIGN.md 3.6 / 3.7, research docs/re/diamond/bosses.md 2-4; user guide docs/DIAMONDSOUL.md
; "Boss swarms". Engine side: src/engines/diamond/mods/swarms.ts (option block, patch-time rolls, spoiler).
;
; Frame hook 2 (DS_HOOK_SWARMS): r0 = boss context, r1 = core state. Per room visit (another room-list cache key starts
; a visit; so does a new core epoch in the same room unless our spawner is still in its slot: the core bumps the epoch
; after every gap of 120 frames or more in its calls, i.e. also for the pause menu or a message box):
;   IDLE    the room's boss (BC_BOSSBIT) has a row in sw_opts? Its kind is the engine's patch-time roll, or (test
;           switch SWF_PERENTRY) one of the row's kind mask picked with the core's ds_prng. No row: OFF.
;   WAIT    every gate of the boss context open (BCG_ELIGIBLE: boss room, fight bit, Soma alive, boss not defeated,
;           no event, input not forced) and (SWF_BOSSCHECK) a live entity of the boss in the room, for more than the
;           warm-up frames in a row. Then, in this order:
;             room palette  the kind's (palette, sub) is already one of the room's 4 OBJ palettes or an entry is free;
;                           otherwise the swarm is refused for this visit (NO_PALETTE): Ghost and Medusa would show in
;                           the wrong colors, Winged Skeletons would delete themselves;
;             room slots    free room slots >= reserve + max alive + 1 (else wait; NO_SLOTS);
;             OBJ VRAM      (SWF_PRELOAD) the kind's 1-slot graphics are loaded by us with a high-to-low slot search
;                           (LoadOBJTilesGfx flags SW_GFX_FLAGS), so they sit at the top of OBJ VRAM like the player's
;                           graphics instead of splitting the aligned 4-slot runs in the middle that large graphics
;                           need; a slot below SWO_MINHIGH is taken only if SWO_KEEPRUNS free aligned 4-slot runs
;                           remain (else wait; NO_VRAM). The children then share them by pointer (LoadGFXRelated?);
;             spawn         ds_spawn of a spawner record (uid 0x3F, var A 0, var B = the kind's spawner mode); a
;                           spawner of this kind already in the room is adopted instead (never a second one).
;   ACTIVE  every frame: the spawner still there (slot, update, id, uid)? Children = room entities with the spawner's
;           update function and parent link. Its count (+0x18) := children, its var A (+0x30) := max alive while the
;           gates are open, fewer children than max alive are up and more room slots than the reserve are free, else
;           0 (the vanilla spawners compare +0x18 < +0x30 every frame: Ghost 0x08089C42, Winged Skeleton 0x08074A1C,
;           Medusa Head 0x080937FA, Zombie 0x0807AAD0). Stop when the boss is defeated or the fight bit drops, or (SWF_BOSSCHECK) when no
;           live entity of the boss has been in the room for SWO_DOWNFRAMES frames (the killing blow).
;   stop    var A 0; (SWF_CLEAR) every child deleted; the spawner deleted; (SWF_CLEAR + SWF_RELEASEPAL) the room
;           palette entry the swarm took is freed again when no entity uses it (the room's palette list is then as
;           it would be without the swarm). DONE until the next visit.
; A lost spawner (the game removed it) is placed again after 60 frames, at most SWO_RESPAWN spawns per visit.
; The game's RNG is never used by this module (only by the vanilla spawners' own AI, as in any room with them).

; ---------------------------------------------------------------- vanilla addresses (checked against the clean ROM)
.definelabel SW_LoadOBJTilesGfx, 0x0803B801   ; r0 graphics header, r1 flags -> r0 OBJ VRAM slot or -1
.definelabel SW_FindLoadedGfx,   0x0803AFB9   ; LoadGFXRelated?: r0 graphics -> r0 its slot if loaded, else -1 (read only)
.definelabel SW_GfxSlots,        0x02012FF0   ; 16 x 8 bytes, byte 0 bit 0 = slot in use
.definelabel SW_GfxSlotCount,    0x02013070   ; s16 number of OBJ VRAM slots
.definelabel SW_RoomPals,        0x020003E0   ; 4 x u32 room OBJ palette pointers (0 = free entry)
.definelabel SW_GroundEntity,    0x0806AF99   ; r0 entity: steps it up out of solid ground or down onto the floor
.definelabel SW_PointCollision,  0x08001D95   ; CheckWallCollisionAtPoint?: r0 room x, r1 room y -> r0 tile flags
.definelabel SW_CamBasePtr,      0x084F0B14   ; -> the game's block; + SW_CAM_OFF: camera (+6 x, +0xA y, s16)
SW_CAM_OFF        equ 0xA094
SW_GROUND_STEPS   equ 32                      ; sw_ground: 8 px steps tried before a Zombie is dropped (256 px; a
                                              ; Zombie that far from an on-screen start is off screen, which its
                                              ; update deletes anyway: EntityCheckOffScreen(e, 4), 48 px margins)
SW_ROOMPAL_SUBS   equ 0x10                    ; 4 x u8 sub-palette index at SW_RoomPals + 0x10
SW_FIRST_PAL      equ 10                      ; LoadPalette? returns 10 + entry
SW_GFX_FLAGS      equ 0x01000000              ; LoadOBJTilesGfx flags: != 0 = high-to-low search (FUN_0803DAB4),
                                              ; low 16 bits 0 = DMA copy, bits 16-23 0 = room graphics (freed at the
                                              ; room change, 0x0800FC70)
SW_REC            equ 0x24                    ; the swarm's spawn record in DS_RAM_CORE_2 (uid 0x3F)
SW_ALL_SLOTS      equ 0xDF - 0x1B + 1         ; room, particle and extra slots 0x1B-0xDF (contiguous)
ENT_COUNT         equ 0x18                    ; spawner: children alive (Ghost s16, Winged Skeleton / Medusa u32)
ENT_PALETTE       equ 0x2C                    ; u8 palette index (10 + room entry) set by the enemy loaders
ENT_UID           equ 0x37
SW_KIND_COUNT     equ 5

; ---------------------------------------------------------------- option block sw_opts (written by the engine)
SWO_FLAGS         equ 0x00   ; u8  SWF_*
SWO_RESPAWN       equ 0x01   ; u8  spawner spawns per visit (first one included)
SWO_WARMUP        equ 0x02   ; u16 frames with every gate open (and the boss up) before the first spawn
SWO_GHOSTDLY      equ 0x04   ; u16 Ghost spawner var B: frames between Ghost spawns (plus the spawner's own 1/32 roll)
SWO_MINHIGH       equ 0x06   ; u8  graphics: lowest OBJ VRAM slot taken without the 4-run check
SWO_KEEPRUNS      equ 0x07   ; u8  graphics: free aligned 4-slot runs that must remain below SWO_MINHIGH
SWO_DOWNFRAMES    equ 0x08   ; u8  SWF_BOSSCHECK: frames without a live boss entity that end the swarm
SWO_ROWS          equ 0x10   ; 16 rows of 4 bytes, index = BossFlags bit
SWO_ROW_SIZE      equ 4
SWO_KINDS         equ 0x50   ; 5 kind records of 16 bytes (kind 1-5), read from the ROM by the engine
SWO_KIND_SIZE     equ 16
SWO_SIZE          equ 0xA0

SWW_KIND          equ 0x00   ; u8  0 off, 1 Ghost, 2 Winged Skeleton, 3 Medusa Head blue, 4 Medusa Head yellow, 5 Zombie
SWW_MAX           equ 0x01   ; u8  children alive at once
SWW_RESERVE       equ 0x02   ; u8  room slots kept free
SWW_MASK          equ 0x03   ; u8  SWF_PERENTRY: kinds to pick from (bit k-1 = kind k), 0 = keep SWW_KIND

SWK_ID            equ 0x00   ; u8  enemy id of the spawner and its children
SWK_PARENT        equ 0x01   ; u8  child's parent link offset (Ghost 0x14, Winged Skeleton and Zombie 0x18, Medusa 0x1C)
SWK_WIDE          equ 0x02   ; u8  1 = the spawner's count +0x18 is a word, 0 = a halfword
SWK_PALSUB        equ 0x03   ; u8  sub-palette of the kind
SWK_VARB          equ 0x04   ; u16 spawner var B (0 = Ghost: SWO_GHOSTDLY)
SWK_GFX           equ 0x08   ; u32 graphics header (1 OBJ VRAM slot)
SWK_PAL           equ 0x0C   ; u32 palette

SWF_ON            equ 0x01
SWF_CLEAR         equ 0x02   ; delete the children at the stop
SWF_PERENTRY      equ 0x04   ; test: pick the kind on every visit (rows with a mask)
SWF_BOSSCHECK     equ 0x08   ; start only with a live boss entity, stop at the killing blow
SWF_RELEASEPAL    equ 0x10   ; with SWF_CLEAR: free the room palette entry the swarm took
SWF_PRELOAD       equ 0x20   ; load the graphics high in OBJ VRAM first

; ---------------------------------------------------------------- RAM (DS_RAM_SWARMS, 0x20 bytes)
SWR_STATE         equ 0x00   ; u8  SWS_*
SWR_STATUS        equ 0x01   ; u8  SWST_* (last result, for the emulator harness)
SWR_EPOCH         equ 0x02   ; u8  core epoch of this visit
SWR_KIND          equ 0x03   ; u8  kind of this visit (1-5)
SWR_LIST          equ 0x04   ; u32 boss-context room list of this visit
SWR_SPAWNER       equ 0x08   ; u32 spawner entity
SWR_UPDATE        equ 0x0C   ; u32 its update function (the children copy it)
SWR_ALIVE         equ 0x10   ; u8  children this frame
SWR_PEAK          equ 0x11   ; u8  most children at once this visit
SWR_SPAWNS        equ 0x12   ; u8  spawner spawns tried this visit
SWR_FREE          equ 0x13   ; u8  free room slots this frame
SWR_READY         equ 0x14   ; u16 frames in a row with the gates open (and the boss up)
SWR_ACTIVE        equ 0x16   ; u16 frames the spawner was open
SWR_PAL           equ 0x18   ; u8  room palette entry of the kind (0-3, +0x80 = freed again at the stop), 0xFF unknown
SWR_GFX           equ 0x19   ; u8  OBJ VRAM slot of the kind's graphics, 0xFF unknown
SWR_CLEARED       equ 0x1A   ; u8  children deleted at the stop
SWR_DOWN          equ 0x1B   ; u8  frames in a row without a live boss entity (ACTIVE)
SWR_RETRY         equ 0x1C   ; u8  frames until the next spawn attempt
SWR_PRERES        equ 0x1D   ; u8  1 = the kind's palette was loaded before the swarm (never freed by us)
SWR_BORN          equ 0x1E   ; u16 children that appeared this visit
SWR_SIZE          equ 0x20

SWS_IDLE          equ 0
SWS_WAIT          equ 1
SWS_ACTIVE        equ 2
SWS_DONE          equ 3
SWS_OFF           equ 4

SWST_NONE         equ 0
SWST_WARMUP       equ 1      ; waiting for the fight / warm-up
SWST_ACTIVE       equ 2      ; spawner placed and running
SWST_NO_PALETTE   equ 3      ; refused: the room's four palettes hold other colors
SWST_NO_VRAM      equ 4      ; waiting: no OBJ VRAM slot that keeps a free aligned 4-slot run
SWST_NO_SLOTS     equ 5      ; waiting: too few free room slots
SWST_SPAWN_FAILED equ 6      ; Load_Entity refused it or its create deleted it
SWST_LOST         equ 7      ; the game removed the spawner
SWST_STOP_KILL    equ 8      ; stopped: no live boss entity (killing blow)
SWST_STOP_DONE    equ 9      ; stopped: boss defeated or the fight bit dropped
SWST_LIMIT        equ 10     ; gave up: SWO_RESPAWN spawns used

; ================================================================ module slot
; ---------------------------------------------------------------- Zombie grounding (vanilla sites, Zombie swarms only)
; Zombie_Create (0x0807ABEC) grounds the spawner (0x0807AC20) and every Zombie, a spawner's children too (0x0807ACB2),
; with GroundEntity. In a column that is solid or air all the way, GroundEntity never returns: a child is placed at a
; random screen x, and when the camera shows a boss arena's full-height wall it can land inside it (seen at Big Golem's
; right wall: the game hangs). Both calls go through the trampoline to sw_ground (below), which gives the game's own
; result whenever GroundEntity would return within SW_GROUND_STEPS steps (a Zombie grounded farther away is off screen,
; which its update deletes anyway). The engine writes these only when a boss can get a Zombie swarm.
.create OUT_EXPECT_ZOMBIEGROUNDSPAWNER, DS_SITE_ZOMBIEGROUNDSPAWNER
  bl   SW_GroundEntity & ~1
.close
.create OUT_EXPECT_ZOMBIEGROUNDCHILD, DS_SITE_ZOMBIEGROUNDCHILD
  bl   SW_GroundEntity & ~1
.close
.create OUT_SW_ZGROUND_SPAWNER, DS_SITE_ZOMBIEGROUNDSPAWNER
  bl   DS_TRAMP_ZOMBIEGROUND
.close
.create OUT_SW_ZGROUND_CHILD, DS_SITE_ZOMBIEGROUNDCHILD
  bl   DS_TRAMP_ZOMBIEGROUND
.close
.create OUT_SW_ZGROUND_TRAMP, DS_TRAMP_ZOMBIEGROUND
  ldr  r3, [r15, 0]                     ; r3: free at both calls (caller-saved, not used after them)
  bx   r3
  .word sw_ground | 1
.close

.create OUT_SWARMS_CODE, DS_SLOT_SWARMS
.area DS_SLOT_SWARMS_SIZE

.align 4
sw_opts:
  .byte 0                               ; +0x00 flags (engine)
  .byte 3                               ; +0x01 spawns per visit
  .halfword 120                         ; +0x02 warm-up
  .halfword 90                          ; +0x04 Ghost delay
  .byte 12                              ; +0x06 lowest slot without the 4-run check
  .byte 1                               ; +0x07 free 4-slot runs to keep
  .byte 8                               ; +0x08 frames without the boss that end the swarm
  .fill SWO_ROWS - 0x09, 0
  .fill 16 * SWO_ROW_SIZE, 0            ; +0x10 rows (engine)
  .fill SW_KIND_COUNT * SWO_KIND_SIZE, 0 ; +0x50 kinds (engine, from the ROM)
sw_opts_end:

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
sw_frame:
  push {r4-r7, lr}
  ldr  r6, =sw_opts
  ldrb r2, [r6, SWO_FLAGS]
  lsl  r2, r2, 31                       ; SWF_ON
  bpl  @@out
  mov  r4, r0
  ldr  r7, =DS_RAM_SWARMS
  ldrb r0, [r1, CORE_EPOCH]
  ldr  r2, [r4, BC_LIST]
  ldr  r3, [r7, SWR_LIST]
  cmp  r2, r3
  bne  @@reset                          ; another room: a new visit
  ldrb r2, [r7, SWR_EPOCH]
  cmp  r0, r2
  beq  @@same
  ; Same room, new core epoch. The core bumps it after any gap of 120 frames or more in its calls (the pause menu,
  ; a soul-get or level-up message box, a long intro freeze) as well as on a reload or soft reset. While our spawner
  ; is still in its slot nothing was reloaded: keep the visit (else a second spawner would follow the first). A visit
  ; still waiting keeps its kind and only restarts the warm-up; a finished one starts again (after a reload the boss
  ; may be up again; the boss check and the defeated gate keep a dead boss's swarm off).
  ldrb r2, [r7, SWR_STATE]
  cmp  r2, SWS_WAIT
  beq  @@keepwait
  cmp  r2, SWS_ACTIVE
  bne  @@reset
  push {r0}                             ; the epoch
  bl   sw_kindrec                       ; r5 = kind record (r6 = sw_opts)
  bl   sw_spawner_ok
  mov  r2, r0
  pop  {r0}
  cmp  r2, 0
  beq  @@reset
  strb r0, [r7, SWR_EPOCH]
  b    @@same
@@keepwait:
  strb r0, [r7, SWR_EPOCH]
  mov  r2, 0
  strh r2, [r7, SWR_READY]
  b    @@same
@@reset:
  bl   sw_reset                         ; r0 = epoch: a new visit
@@same:
  ldrb r0, [r7, SWR_STATE]
  cmp  r0, SWS_ACTIVE
  beq  @@active
  cmp  r0, SWS_WAIT
  beq  @@wait
  cmp  r0, SWS_IDLE
  bne  @@out                            ; DONE / OFF until the next visit
  bl   sw_begin
  b    @@out
@@wait:
  bl   sw_wait
  b    @@out
@@active:
  bl   sw_active
@@out:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; r0 = core epoch, r4 = boss context, r7 = RAM. Starts a visit: IDLE, nothing known.
sw_reset:
  lsl  r0, r0, 16                       ; state IDLE, status 0, epoch, kind 0
  str  r0, [r7, SWR_STATE]
  ldr  r0, [r4, BC_LIST]
  str  r0, [r7, SWR_LIST]
  mov  r0, 0
  mov  r1, SWR_SPAWNER
@@clr:
  str  r0, [r7, r1]
  add  r1, 4
  cmp  r1, SWR_SIZE
  bcc  @@clr
  mov  r0, 0xFF
  strb r0, [r7, SWR_PAL]
  strb r0, [r7, SWR_GFX]
  bx   lr

; r4 = boss context, r6 = sw_opts, r7 = RAM. The kind of this visit, or OFF.
sw_begin:
  push {lr}
  ldrb r0, [r4, BC_BOSSBIT]
  cmp  r0, 16
  bcs  @@off                            ; 0xFF: no boss in this room
  bl   sw_row
  ldrb r1, [r0, SWW_KIND]
  cmp  r1, 0
  beq  @@off
  cmp  r1, SW_KIND_COUNT
  bhi  @@off
  ldrb r2, [r6, SWO_FLAGS]
  mov  r3, SWF_PERENTRY
  tst  r2, r3
  beq  @@kind
  ldrb r0, [r0, SWW_MASK]
  cmp  r0, 0
  beq  @@kind
  bl   sw_pick                          ; r0 = mask -> r0 = kind
  mov  r1, r0
@@kind:
  strb r1, [r7, SWR_KIND]
  mov  r0, SWS_WAIT
  strb r0, [r7, SWR_STATE]
  mov  r0, SWST_WARMUP
  strb r0, [r7, SWR_STATUS]
  b    @@ret
@@off:
  mov  r0, SWS_OFF
  strb r0, [r7, SWR_STATE]
@@ret:
  pop  {r0}
  bx   r0

; r0 = kind mask (bits 0-4) -> r0 = one of its kinds (1-5), from the core's private PRNG (test switch only).
sw_pick:
  push {r4, r5, lr}
  mov  r4, r0
  mov  r5, 0                            ; kinds in the mask
  mov  r1, 0
@@count:
  mov  r2, r4
  lsr  r2, r1
  lsl  r2, r2, 31
  bpl  @@c0
  add  r5, 1
@@c0:
  add  r1, 1
  cmp  r1, SW_KIND_COUNT
  bcc  @@count
  bl   ds_prng
  lsr  r0, r0, 8
  mov  r1, r5
  ldr  r2, =UMod
  bl   ds_call_r2                       ; r0 = random % kinds
  mov  r1, 0
@@find:
  mov  r2, r4
  lsr  r2, r1
  lsl  r2, r2, 31
  bpl  @@f0
  cmp  r0, 0
  beq  @@found
  sub  r0, 1
@@f0:
  add  r1, 1
  cmp  r1, SW_KIND_COUNT
  bcc  @@find
  mov  r1, 0
@@found:
  add  r0, r1, 1
  pop  {r4, r5}
  pop  {r1}
  bx   r1
  .pool

; r4 = boss context, r6 = sw_opts -> r0 = this boss's row. Clobbers r0 only.
sw_row:
  ldrb r0, [r4, BC_BOSSBIT]
  lsl  r0, r0, 2
  add  r0, r0, r6
  add  r0, SWO_ROWS
  bx   lr

; r6 = sw_opts, r7 = RAM -> r5 = kind record of this visit. Clobbers r5 only.
sw_kindrec:
  ldrb r5, [r7, SWR_KIND]
  sub  r5, 1
  lsl  r5, r5, 4
  add  r5, r5, r6
  add  r5, SWO_KINDS
  bx   lr

; r5 = kind record, r7 = RAM -> r0 = 1 while SWR_SPAWNER still holds our spawner (its update function, the kind's
; enemy id, uid 0x3F), else 0. Clobbers r0, r1, r3.
sw_spawner_ok:
  ldr  r3, [r7, SWR_SPAWNER]
  cmp  r3, 0
  beq  @@no
  ldr  r0, [r3]
  ldr  r1, [r7, SWR_UPDATE]
  cmp  r0, r1
  bne  @@no
  mov  r0, ENT_ENEMYID
  ldrb r0, [r3, r0]
  ldrb r1, [r5, SWK_ID]
  cmp  r0, r1
  bne  @@no
  mov  r0, ENT_UID
  ldrb r0, [r3, r0]
  cmp  r0, SPAWN_UID_SWARM
  bne  @@no
  mov  r0, 1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr

; r5 = kind record -> r0 = a spawner of this kind already in the room (uid 0x3F, the kind's enemy id) or 0. Clobbers
; r0-r3.
sw_find_spawner:
  ldr  r0, =RoomEntitySlot0
  mov  r3, DS_ROOM_SLOT_COUNT
@@loop:
  ldr  r1, [r0]
  cmp  r1, 0
  beq  @@next
  mov  r1, ENT_UID
  ldrb r1, [r0, r1]
  cmp  r1, SPAWN_UID_SWARM
  bne  @@next
  mov  r1, ENT_ENEMYID
  ldrb r1, [r0, r1]
  ldrb r2, [r5, SWK_ID]
  cmp  r1, r2
  beq  @@ret
@@next:
  add  r0, DS_ENTITY_SIZE
  sub  r3, 1
  bne  @@loop
  mov  r0, 0
@@ret:
  bx   lr
  .pool

; r0 = status: DONE until the next visit.
sw_done:
  strb r0, [r7, SWR_STATUS]
  mov  r0, SWS_DONE
  strb r0, [r7, SWR_STATE]
  bx   lr

; r0 = status: a failed or lost spawn; again in 60 frames unless SWO_RESPAWN spawns were used.
sw_failed:
  strb r0, [r7, SWR_STATUS]
  mov  r0, 0
  str  r0, [r7, SWR_SPAWNER]
  ldrb r0, [r7, SWR_SPAWNS]
  ldrb r1, [r6, SWO_RESPAWN]
  cmp  r0, r1
  bcc  @@again
  mov  r0, SWS_DONE
  strb r0, [r7, SWR_STATE]
  mov  r0, SWST_LIMIT
  strb r0, [r7, SWR_STATUS]
  bx   lr
@@again:
  mov  r0, SWS_WAIT
  strb r0, [r7, SWR_STATE]
  mov  r0, 60
  strb r0, [r7, SWR_RETRY]
  bx   lr

; ---------------------------------------------------------------- WAIT
sw_wait:
  push {r5, lr}
  bl   sw_kindrec
  ldrb r0, [r4, BC_GATES]
  mov  r1, BCG_DEFEATED
  tst  r0, r1
  beq  @@notdef
  mov  r0, SWST_STOP_DONE               ; never start once the boss counts as defeated
  bl   sw_done
  b    @@ret
@@notdef:
  lsl  r0, r0, 24                       ; BCG_ELIGIBLE (0x80) -> N
  bmi  @@elig
@@notready:
  mov  r0, 0
  strh r0, [r7, SWR_READY]
  b    @@ret
@@elig:
  bl   sw_scan                          ; r0 = live boss entity; SWR_FREE
  ldrb r1, [r6, SWO_FLAGS]
  mov  r2, SWF_BOSSCHECK
  tst  r1, r2
  beq  @@live
  cmp  r0, 0
  beq  @@notready                       ; the boss is not up (asleep, intro entity, or already dead)
@@live:
  ldrh r0, [r7, SWR_READY]
  ldr  r1, =0xFFFF
  cmp  r0, r1
  beq  @@sat
  add  r0, 1
  strh r0, [r7, SWR_READY]
@@sat:
  ldrh r1, [r6, SWO_WARMUP]
  cmp  r0, r1
  bls  @@ret
  ldrb r0, [r7, SWR_RETRY]
  cmp  r0, 0
  beq  @@try
  sub  r0, 1
  strb r0, [r7, SWR_RETRY]
  b    @@ret
@@try:
  bl   sw_try_spawn
@@ret:
  pop  {r5}
  pop  {r0}
  bx   r0
  .pool

; r4 = boss context, r5 = kind record, r6 = sw_opts, r7 = RAM (SWR_FREE of this frame).
sw_try_spawn:
  push {lr}
  bl   sw_find_spawner                  ; a spawner of ours already in the room (never place a second one)
  cmp  r0, 0
  bne  @@spawned
  bl   sw_pal_check                     ; r0 = 0 no room / 1 loaded / 2 a free entry
  cmp  r0, 0
  bne  @@palok
  mov  r0, SWST_NO_PALETTE
  bl   sw_done
  b    @@ret
@@palok:
  bl   sw_row
  ldrb r1, [r0, SWW_MAX]
  ldrb r2, [r0, SWW_RESERVE]
  add  r1, r1, r2
  add  r1, 1                            ; + the spawner
  ldrb r2, [r7, SWR_FREE]
  cmp  r2, r1
  bcs  @@slotsok
  mov  r0, SWST_NO_SLOTS
  strb r0, [r7, SWR_STATUS]
  b    @@ret
@@slotsok:
  ldrb r0, [r6, SWO_FLAGS]
  mov  r1, SWF_PRELOAD
  tst  r0, r1
  beq  @@spawn
  bl   sw_gfx                           ; r0 = slot or -1
  cmp  r0, 0
  bge  @@gfxok
  mov  r0, SWST_NO_VRAM
  strb r0, [r7, SWR_STATUS]
  mov  r0, 30
  strb r0, [r7, SWR_RETRY]
  b    @@ret
@@gfxok:
  strb r0, [r7, SWR_GFX]
@@spawn:
  bl   sw_spawn                         ; r0 = spawner or 0
  ldrb r1, [r7, SWR_SPAWNS]
  add  r1, 1
  strb r1, [r7, SWR_SPAWNS]
  cmp  r0, 0
  bne  @@spawned
  mov  r0, SWST_SPAWN_FAILED
  bl   sw_failed
  b    @@ret
@@spawned:
  str  r0, [r7, SWR_SPAWNER]
  ldr  r1, [r0]
  str  r1, [r7, SWR_UPDATE]
  mov  r0, SWS_ACTIVE
  strb r0, [r7, SWR_STATE]
  mov  r0, SWST_ACTIVE
  strb r0, [r7, SWR_STATUS]
  mov  r0, 0
  strb r0, [r7, SWR_DOWN]
@@ret:
  pop  {r0}
  bx   r0

; r5 = kind record, r7 = RAM -> r0 = 1 the kind's (palette, sub) is a room palette (SWR_PAL, SWR_PRERES = 1),
; 2 it is not but an entry is free, 0 neither.
sw_pal_check:
  push {r4, r6, lr}
  ldr  r1, [r5, SWK_PAL]
  ldrb r2, [r5, SWK_PALSUB]
  ldr  r3, =SW_RoomPals
  mov  r0, 0                            ; entry
  mov  r4, 0                            ; a free entry seen
@@loop:
  lsl  r6, r0, 2
  ldr  r6, [r3, r6]
  cmp  r6, 0
  bne  @@used
  mov  r4, 1
  b    @@next
@@used:
  cmp  r6, r1
  bne  @@next
  mov  r6, r3
  add  r6, SW_ROOMPAL_SUBS
  ldrb r6, [r6, r0]
  cmp  r6, r2
  bne  @@next
  strb r0, [r7, SWR_PAL]
  mov  r0, 1
  strb r0, [r7, SWR_PRERES]
  b    @@ret
@@next:
  add  r0, 1
  cmp  r0, 4
  bcc  @@loop
  mov  r0, 0
  strb r0, [r7, SWR_PRERES]
  lsl  r0, r4, 1
@@ret:
  pop  {r4, r6}
  pop  {r1}
  bx   r1
  .pool

; r5 = kind record, r6 = sw_opts -> r0 = OBJ VRAM slot of the kind's graphics (loaded now if needed) or -1.
sw_gfx:
  push {r4, lr}
  ldr  r0, [r5, SWK_GFX]
  ldr  r1, =SW_FindLoadedGfx
  bl   ds_call_r1                       ; already loaded (shared by pointer)?
  cmp  r0, 0
  bge  @@ret
  ldr  r1, =SW_GfxSlotCount
  mov  r2, 0
  ldrsh r4, [r1, r2]
  ldr  r1, =SW_GfxSlots
@@high:                                 ; the highest free slot: where a high-to-low search puts a 1-slot graphic
  sub  r4, 1
  bmi  @@fail
  lsl  r2, r4, 3
  ldrb r2, [r1, r2]
  lsl  r2, r2, 31
  bmi  @@high
  ldrb r2, [r6, SWO_MINHIGH]
  cmp  r4, r2
  bge  @@load
  mov  r0, r4
  bl   sw_free_runs                     ; r0 = free aligned 4-slot runs without slot r4
  ldrb r1, [r6, SWO_KEEPRUNS]
  cmp  r0, r1
  blt  @@fail
@@load:
  ldr  r0, [r5, SWK_GFX]
  ldr  r1, =SW_GFX_FLAGS
  ldr  r2, =SW_LoadOBJTilesGfx
  bl   ds_call_r2
  b    @@ret
@@fail:
  mov  r0, 0
  mvn  r0, r0
@@ret:
  pop  {r4}
  pop  {r1}
  bx   r1
  .pool

; r0 = a slot -> r0 = free aligned runs of 4 OBJ VRAM slots (bases 0, 4, 8, 12 inside the slot count) that do not
; contain it. Clobbers r1-r3.
sw_free_runs:
  push {r4-r6, lr}
  lsr  r6, r0, 2
  ldr  r1, =SW_GfxSlotCount
  ldrh r5, [r1]
  ldr  r1, =SW_GfxSlots
  mov  r0, 0
  mov  r4, 0
@@run:
  add  r2, r4, 3
  cmp  r2, r5
  bge  @@done
  lsr  r2, r4, 2
  cmp  r2, r6
  beq  @@nextrun
  mov  r2, 0
@@slot:
  add  r3, r4, r2
  lsl  r3, r3, 3
  ldrb r3, [r1, r3]
  lsl  r3, r3, 31
  bmi  @@nextrun
  add  r2, 1
  cmp  r2, 4
  bcc  @@slot
  add  r0, 1
@@nextrun:
  add  r4, 4
  b    @@run
@@done:
  pop  {r4-r6}
  pop  {r1}
  bx   r1
  .pool

; r5 = kind record, r6 = sw_opts -> r0 = the new spawner or 0. The record: centre of the camera (the spawners place
; their children relative to the screen), uid 0x3F, enemy, var A 0 (closed until the next frame), var B = mode.
sw_spawn:
  push {lr}
  ldr  r3, =DS_RAM_CORE_2 + SW_REC
  ldr  r1, =CamX
  ldrh r0, [r1]
  add  r0, 128
  strh r0, [r3, 0]
  ldr  r1, =CamY
  ldrh r0, [r1]
  add  r0, 80
  strh r0, [r3, 2]
  mov  r0, SPAWN_UID_SWARM
  strb r0, [r3, 4]
  mov  r0, 1                            ; type 1: enemy
  strb r0, [r3, 5]
  ldrb r0, [r5, SWK_ID]
  strb r0, [r3, 6]
  mov  r0, 0
  strb r0, [r3, 7]
  strh r0, [r3, 8]
  ldrh r0, [r5, SWK_VARB]
  cmp  r0, 0
  bne  @@varb
  ldrh r0, [r6, SWO_GHOSTDLY]
@@varb:
  strh r0, [r3, 10]
  mov  r0, r3
  bl   ds_spawn
  pop  {r1}
  bx   r1
  .pool

; ---------------------------------------------------------------- ACTIVE
sw_active:
  push {r5, lr}
  bl   sw_kindrec
  bl   sw_spawner_ok                    ; the spawner still there (slot, update, id, uid)?
  cmp  r0, 0
  bne  @@there
@@lost:
  mov  r0, SWST_LOST
  bl   sw_failed
  b    @@ret
@@there:
  ldrb r0, [r7, SWR_ALIVE]
  push {r0}
  bl   sw_scan                          ; r0 = live boss entity; SWR_ALIVE, SWR_FREE
  pop  {r1}
  ldrb r2, [r7, SWR_ALIVE]
  sub  r3, r2, r1
  ble  @@noborn
  ldrh r1, [r7, SWR_BORN]
  add  r1, r1, r3
  strh r1, [r7, SWR_BORN]
@@noborn:
  ldrb r1, [r7, SWR_PEAK]
  cmp  r2, r1
  bls  @@nopeak
  strb r2, [r7, SWR_PEAK]
@@nopeak:
  ldrb r1, [r4, BC_GATES]
  mov  r2, BCG_DEFEATED
  tst  r1, r2
  bne  @@stopdone
  mov  r2, BCG_FIGHT
  tst  r1, r2
  beq  @@stopdone
  ldrb r2, [r6, SWO_FLAGS]
  mov  r3, SWF_BOSSCHECK
  tst  r2, r3
  beq  @@throttle
  cmp  r0, 0
  beq  @@down
  mov  r2, 0
  strb r2, [r7, SWR_DOWN]
  b    @@throttle
@@down:
  ldrb r2, [r7, SWR_DOWN]
  add  r2, 1
  strb r2, [r7, SWR_DOWN]
  ldrb r3, [r6, SWO_DOWNFRAMES]
  cmp  r2, r3
  bcc  @@throttle
  mov  r0, SWST_STOP_KILL
  bl   sw_stop
  b    @@ret
@@stopdone:
  mov  r0, SWST_STOP_DONE
  bl   sw_stop
  b    @@ret
@@throttle:                             ; r1 = gates
  bl   sw_row
  ldrb r2, [r0, SWW_MAX]
  mov  r3, 0                            ; var A: closed
  lsl  r1, r1, 24                       ; BCG_ELIGIBLE
  bpl  @@set
  ldrb r1, [r7, SWR_ALIVE]
  cmp  r1, r2
  bcs  @@set
  ldrb r1, [r7, SWR_FREE]
  ldrb r0, [r0, SWW_RESERVE]
  cmp  r1, r0
  bls  @@set                            ; one more child would eat into the reserve
  mov  r3, r2
@@set:
  ldr  r0, [r7, SWR_SPAWNER]
  ldrb r1, [r7, SWR_ALIVE]
  ldrb r2, [r5, SWK_WIDE]
  cmp  r2, 0
  beq  @@narrow
  str  r1, [r0, ENT_COUNT]
  b    @@vara
@@narrow:
  strh r1, [r0, ENT_COUNT]
@@vara:
  strh r3, [r0, ENT_VARA]
  cmp  r3, 0
  beq  @@ret
  ldrh r1, [r7, SWR_ACTIVE]
  add  r1, 1
  strh r1, [r7, SWR_ACTIVE]
@@ret:
  pop  {r5}
  pop  {r0}
  bx   r0

; r0 = status; r5 = kind record, r6 = sw_opts, r7 = RAM. Ends the swarm for this visit.
sw_stop:
  push {lr}
  strb r0, [r7, SWR_STATUS]
  mov  r0, SWS_DONE
  strb r0, [r7, SWR_STATE]
  ldr  r0, [r7, SWR_SPAWNER]
  mov  r1, 0
  strh r1, [r0, ENT_VARA]
  ldrb r1, [r6, SWO_FLAGS]
  mov  r2, SWF_CLEAR
  tst  r1, r2
  beq  @@spawner
  bl   sw_clear_children
@@spawner:
  ldr  r0, [r7, SWR_SPAWNER]
  ldr  r1, =DeleteEntity
  bl   ds_call_r1
  mov  r0, 0
  str  r0, [r7, SWR_SPAWNER]
  ldrb r1, [r6, SWO_FLAGS]
  mov  r2, SWF_CLEAR | SWF_RELEASEPAL
  and  r1, r2
  cmp  r1, r2
  bne  @@ret
  bl   sw_release_pal
@@ret:
  pop  {r0}
  bx   r0
  .pool

; r5 = kind record, r7 = RAM. Deletes every child of the spawner (SWR_CLEARED = how many).
sw_clear_children:
  push {r4-r6, lr}
  ldrb r6, [r5, SWK_PARENT]
  ldr  r4, =RoomEntitySlot0
  mov  r5, 0
@@loop:
  ldr  r0, [r4]
  ldr  r1, [r7, SWR_UPDATE]
  cmp  r0, r1
  bne  @@next
  ldr  r1, [r7, SWR_SPAWNER]
  cmp  r4, r1
  beq  @@next
  ldr  r0, [r4, r6]
  cmp  r0, r1
  bne  @@next
  mov  r0, r4
  ldr  r1, =DeleteEntity
  bl   ds_call_r1
  add  r5, 1
@@next:
  add  r4, DS_ENTITY_SIZE
  ldr  r0, =RoomEntitySlot0 + DS_ROOM_SLOT_COUNT * DS_ENTITY_SIZE
  cmp  r4, r0
  bcc  @@loop
  strb r5, [r7, SWR_CLEARED]
  pop  {r4-r6}
  pop  {r0}
  bx   r0
  .pool

; r5 = kind record, r7 = RAM. Frees the room palette entry the swarm took (never one that was loaded before it) when
; no entity in slots 0x1B-0xDF uses it any more (+0x2C = 10 + entry). SWR_PAL = entry, +0x80 when freed.
sw_release_pal:
  push {r4, lr}
  ldrb r0, [r7, SWR_PRERES]
  cmp  r0, 0
  bne  @@ret
  ldr  r1, [r5, SWK_PAL]
  ldrb r2, [r5, SWK_PALSUB]
  ldr  r3, =SW_RoomPals
  mov  r4, 0
@@find:
  lsl  r0, r4, 2
  ldr  r0, [r3, r0]
  cmp  r0, r1
  bne  @@nf
  mov  r0, r3
  add  r0, SW_ROOMPAL_SUBS
  ldrb r0, [r0, r4]
  cmp  r0, r2
  beq  @@found
@@nf:
  add  r4, 1
  cmp  r4, 4
  bcc  @@find
  b    @@ret
@@found:
  strb r4, [r7, SWR_PAL]
  mov  r1, r4
  add  r1, SW_FIRST_PAL
  ldr  r0, =RoomEntitySlot0
  ldr  r2, =RoomEntitySlot0 + SW_ALL_SLOTS * DS_ENTITY_SIZE
@@scan:
  ldr  r3, [r0]
  cmp  r3, 0
  beq  @@snext
  mov  r3, ENT_PALETTE
  ldrb r3, [r0, r3]
  cmp  r3, r1
  beq  @@ret                            ; still in use: keep it
@@snext:
  add  r0, DS_ENTITY_SIZE
  cmp  r0, r2
  bcc  @@scan
  ldr  r3, =SW_RoomPals
  lsl  r0, r4, 2
  mov  r1, 0
  str  r1, [r3, r0]                     ; LoadPalette? takes entries whose pointer is 0
  mov  r0, 0x80
  orr  r4, r0
  strb r4, [r7, SWR_PAL]
@@ret:
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- scan
; r4 = boss context, r5 = kind record, r7 = RAM. One pass over the room slots 0x1B-0x48: free slots -> SWR_FREE,
; children of the spawner (its update function and parent link, not the spawner itself) -> SWR_ALIVE, and whether a
; live entity of the room's boss (enemy id BC_BOSSID, HP > 0) is there (slots 0xD0-0xDF too: GetRoomEntitySlot's
; other range). Returns r0 = 1 with a live boss entity, else 0.
sw_scan:
  push {r4-r6, lr}
  ldrb r6, [r4, BC_BOSSID]
  ldrb r1, [r5, SWK_PARENT]
  ldr  r4, [r7, SWR_SPAWNER]
  ldr  r0, [r7, SWR_UPDATE]
  mov  lr, r0
  ldr  r0, =RoomEntitySlot0 + DS_ROOM_SLOT_COUNT * DS_ENTITY_SIZE
  mov  r12, r0
  ldr  r0, =RoomEntitySlot0
  mov  r2, 0                            ; free slots; bit 7 = a live boss entity
  mov  r3, 0                            ; children
@@loop:
  ldr  r5, [r0]
  cmp  r5, 0
  bne  @@used
  add  r2, 1
  b    @@next
@@used:
  cmp  r5, lr
  bne  @@boss
  cmp  r0, r4
  beq  @@next
  ldr  r5, [r0, r1]
  cmp  r5, r4
  bne  @@next
  add  r3, 1
  b    @@next
@@boss:
  mov  r5, ENT_ENEMYID
  ldrb r5, [r0, r5]
  cmp  r5, r6
  bne  @@next
  mov  r5, ENT_HP
  ldrsh r5, [r0, r5]
  cmp  r5, 0
  ble  @@next
  mov  r5, 0x80
  orr  r2, r5
@@next:
  add  r0, DS_ENTITY_SIZE
  cmp  r0, r12
  bcc  @@loop
  strb r3, [r7, SWR_ALIVE]
  lsl  r3, r2, 25
  lsr  r3, r3, 25
  strb r3, [r7, SWR_FREE]
  lsr  r0, r2, 7
  bne  @@ret
  ldr  r0, =EntitySlots + 0xD0 * DS_ENTITY_SIZE
  mov  r1, 16
@@alt:
  ldr  r5, [r0]
  cmp  r5, 0
  beq  @@altnext
  mov  r5, ENT_ENEMYID
  ldrb r5, [r0, r5]
  cmp  r5, r6
  bne  @@altnext
  mov  r5, ENT_HP
  ldrsh r5, [r0, r5]
  cmp  r5, 0
  bgt  @@altlive
@@altnext:
  add  r0, DS_ENTITY_SIZE
  sub  r1, 1
  bne  @@alt
  mov  r0, 0
  b    @@ret
@@altlive:
  mov  r0, 1
@@ret:
  pop  {r4-r6}
  pop  {r1}
  bx   r1
  .pool

; ---------------------------------------------------------------- Zombie grounding (sites zombieGround*)
; r0 = a Zombie (Zombie_Create's GroundEntity calls, through the trampoline). GroundEntity (0x0806AF98) reads the
; collision at camera + screen position: when its low 16 bits have bit 15 set it steps up 8 px while they are not 0
; (then 7 px down), else it steps down 8 px while they are 0. This takes the same steps first, without moving the
; entity, at most SW_GROUND_STEPS of them: when the loop would end it calls GroundEntity (the game's own result, the
; same collision probes again); when it would not, the entity is left 8 px above its start, which Zombie_Create's own
; check (0x0807AD02: a floor 8 px or more higher) turns into state 1 (the Zombie goes, its spawner's count goes
; down). For the spawner (no such check) its children then start from there, each grounded the same way.
; Preserves r4-r7 (Zombie_Create keeps the entity and the game pointer in them).
sw_ground:
  push {r4-r7, lr}
  mov  r7, r0                           ; the entity
  ldr  r0, =SW_CamBasePtr
  ldr  r0, [r0]
  ldr  r1, =SW_CAM_OFF
  add  r6, r0, r1                       ; camera block
  mov  r1, 0x42
  ldrsh r4, [r7, r1]                    ; screen x
  mov  r1, 6
  ldrsh r0, [r6, r1]
  add  r4, r4, r0                       ; room x, as GroundEntity passes it
  mov  r1, 0x46
  ldrsh r5, [r7, r1]                    ; screen y
  bl   sw_ground_probe                  ; r0 = flags << 16 (N: bit 15, Z: none)
  bmi  @@up
@@down:                                 ; GroundEntity 0x0806B000-0x0806B022
  cmp  r0, 0
  bne  @@found
  add  r5, 8
  bl   sw_ground_far
  bne  @@fail
  bl   sw_ground_probe
  b    @@down
@@up:                                   ; GroundEntity 0x0806AFD4-0x0806AFF6
  cmp  r0, 0
  beq  @@found
  sub  r5, 8
  bl   sw_ground_far
  bne  @@fail
  bl   sw_ground_probe
  b    @@up
@@found:
  mov  r0, r7
  ldr  r2, =SW_GroundEntity
  bl   ds_call_r2
  b    @@ret
@@fail:
  ldr  r0, [r7, 0x44]                   ; y (16.16)
  ldr  r1, =0x80000
  sub  r0, r0, r1                       ; 8 px up
  str  r0, [r7, 0x44]
@@ret:
  pop  {r4-r7}
  pop  {r1}
  bx   r1

; r4 = room x, r5 = screen y, r6 = camera block -> r0 = the point's collision flags << 16, flags set from it.
; Clobbers r0-r3.
sw_ground_probe:
  push {lr}
  mov  r1, 0x0A
  ldrsh r1, [r6, r1]
  add  r1, r1, r5                       ; room y
  mov  r0, r4
  ldr  r2, =SW_PointCollision
  bl   ds_call_r2
  lsl  r0, r0, 16
  pop  {r1}
  bx   r1

; r5 = screen y, r7 = the entity -> Z clear (bne) once r5 is SW_GROUND_STEPS steps from the entity's own y.
; Clobbers r0, r1.
sw_ground_far:
  mov  r1, 0x46
  ldrsh r0, [r7, r1]
  sub  r0, r5, r0
  bpl  @@pos
  neg  r0, r0
@@pos:
  ldr  r1, =SW_GROUND_STEPS * 8
  cmp  r0, r1
  bcs  @@far
  mov  r0, 0                            ; Z set
  bx   lr
@@far:
  mov  r0, 1                            ; Z clear
  bx   lr
  .pool

sw_end:
.endarea
.close
