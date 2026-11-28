; speed.asm - DiamondSoul "Plus or minus speed" (per-enemy-type speed classes of the regular enemies), "Graham always
; faster" and the final-form speed of "Kaizo Graham" (armips v0.11.0, Thumb). Our own code. Design:
; docs/DIAMONDSOUL-DESIGN.md 3.8 / 3.9, evidence: docs/re/diamond/stats-and-weapons.md part A (prototype
; tools/re/diamond/proto/speed_mod.asm, reworked here) and docs/re/diamond/bosses.md 7 (Graham).
;
; HOW IT WORKS. UpdateEntities (0x08000B64) walks the entity slots 0x00..0xCF and calls each live entity's update
; through `bl CallFuncInR1` at 0x08000B96 (r0 = entity, r1 = update function; r2/r3 are dead there). That BL is
; replaced by a BL to an 8-byte trampoline in the BL-reachable French string block (0x081075B8), which jumps to
; spd_entity_call. Outside the room slots 0x1B..0x48 the wrapper is exactly `bx r1`. For a room entity with a speed
; class it runs the update twice (plus class) or not at all (minus class) on k of every 20 frames (5 % steps since
; 2026-10-20; eighths before). Running an enemy's update twice on some frames is the idea of Xanthus's "hyper mode"
; (Castlevania: Aria of Sorrow Reprise, research/aos_patches-main); the call site, the per-type classes, the minus
; direction, the boss rules and every guard are ours. No Xanthus code is copied.
;
; 20-FRAME CYCLE. The module keeps its own frame phase 0..19 (bits 3..7 of the RAM byte SPDR_FRAMEF), advanced once
; per game frame by spd_frame_start. An entity's phase is that phase plus its slot index (mod 20: the slots of one
; type spread their extra work over different frames). Class k is active on the phases whose bit is set in the u32
; mask SPC_PATTERN[k] (the engine writes k bits spread evenly over the 20 phases), so a plus class runs 20 + k updates
; and a minus class 20 - k updates per 20 frames, exactly.
;
; CLASS of an entity (spd_classify), owner id = the enemy type whose class applies:
;   * typed enemy: id +0x36 < 113 and its update pointer equals the enemy table's update for that id (spawner
;     children copy the parent's pointer and id, so they follow the parent's type). It gets its own class only.
;     Creaking Skull, Manticore, Great Armor and Big Golem are common enemies and bosses at once (their create
;     functions pick the boss from var A). Their class (one roll per type) applies to both: their common enemies
;     change everywhere, their boss through the boss gate below (it is the room's boss wherever its room record sits,
;     so Fuse's boss shuffle needs nothing more). Their class bytes carry bit 6 (SPD_CLS_SHAREDBOSS, set by the engine):
;     the boss gate must also have been open for SPC_WARMUP frames in a row (SPDR_OPENRUN), so the frame between an
;     intro freeze and the door walk-in's forced input never counts. Their bosses' parts (bone, body and tail
;     segments, Manticore's head part) copy their position and animation from the boss's own entity every frame, so
;     only that typed entity needs the class: such a class never reaches anything through the companion or room-wide
;     rules.
;   * otherwise (boss parts, special objects, projectiles): the exclusion list, then the companion list (update pointer
;     -> owner id; HP-less parts such as Graham's hands skip the HP test), then the room-wide rule: in the room of a
;     boss whose room-wide bit is set (room boss = the core's ds_scan_room on the room's entity list), every untyped
;     room entity with HP > 0 follows that boss.
;   * owner gate (optional, per owner): either a list of the owner's blocked states +0x0A (Graham: intro 1, killing
;     hit 0xE0, defeat sequence 0xF0), or (bit 6 of the entry) a whitelist of (state, sub-state) pairs the owner must be
;     in (Kaizo Graham: his core in state 3 sub-state 1 = his final form's fight; sub-state 0xFF = any); its parts
;     follow the owner's last record while it is at most 2 frames old, else the entry's "allowed while absent" bit.
;     With the part guard (bit 5 of the entry) a part in its own state 0 (appearing) or >= 0xE0 (killing hit, defeat)
;     is never changed either. An owner with its SPC_FIXED bit (Kaizo Graham's core, which only watches the final
;     form's body in its sub-state 1) keeps its own speed: it is classified for its gate record only.
;   * boss gate: when the owner is the room's boss, the fight must be running (GlobalFlags & 2), with no event or
;     intro freeze (GlobalFlags & 0x281) and no forced input this frame or the last (the core's SetInputOverride
;     stamp). Intros, dialogue, cutscenes and the defeat scripts therefore always run at normal speed. It is
;     re-checked live before every extra update and before every skipped update of the room's boss (a boss's own
;     update or the door may start a cutscene, the walk-in or the defeat in the middle of the frame).
; FAST PATH (2026-10-22, the restructured DiamondSoul ruleset: the wrapper's own work cost Double Balore's second phase
; up to 600 lag frames of 3600). Once the frame has started, a room entity that cannot be changed is called at once,
; before any register is saved: it is not a typed enemy with a class (no enemy id, class 0, or its update is not the
; enemy table's for its id: most objects and projectiles carry id 0) and this room has no rule for untyped entities
; (SPDR_FRAMEF bit 2 clear: the room's boss has no class its parts can use, or neither the room-wide rule nor a
; companion entry names it). spd_classify would return 0 for it, with one exception: a companion part whose owner
; has a class but is not this room's boss, which spd_classify would classify by its owner. A companion therefore
; follows its owner only in the owner's own boss room, where its parts live (Graham's final form, Balore's hands).
; Guards: only in game (GameState 4); an extra update only for an entity that is alive (slot used, not marked for
; deletion, HP > 0 unless HP-less) and still in the same update function after the first call, while the player is
; alive, and within a per-frame budget; a skip only for a live entity (never a dying one: its update may own a
; spawner's counter); plus classes are capped at 20 (+100 %), minus classes at 10 (-50 %: nothing is ever frozen).
; The core's hook-off mask (u16 at core RAM +0x24, written by the gym's B / mailbox toggle) bit DS_HOOK_ENEMYSPEED
; switches the module off at run time (test builds).
;
; THE STACK RULE (2026-11-07, the reboot found live on the site owner's stream): every entity update, on every path
; (the fast path, the full path's normal update, the extra update of a faster class, the plain call of an unchanged or
; classified-but-inactive entity), is entered exactly as vanilla's `bl CallFuncInR1` enters it: sp = UpdateEntities'
; own sp (0x03007EAC in game), r0 = the entity, r1 = its update function (r2 / r3 are not arguments: the updates are
; C functions of one argument, and the trampoline has always clobbered r2). No wrapper state is on the stack while an
; update runs: the full path keeps UpdateEntities' r4-r7 and its return address in SPDR_SAVE (RAM), not on the stack,
; and calls the update from its top level (sp untouched); its helpers push and pop only between updates. Why: several
; vanilla enemies keep the ADDRESS of a stack-local animation record in +0x68 (SetAnimRecord 0x0803F0E4 sets +0x6C bit
; 3; the record is re-initialized on the update's own frame at every call) and their animation code (0x0803F17C /
; 0x0803F1C6, ldr r3,[r4,#0x68]) reads it in later frames, so it only works when the update is always entered at the
; same depth (17 such call sites: Peeping Eye 0x06, Catoblepas 0x1C, Gorgon 0x33, Mimic 0x60, Stolas 0x61, Headhunter
; 0x6A and her forms). The wrapper before this rule pushed {r4-r7, lr} and then lr again, so its full path entered the
; update 24 bytes deeper than its fast path; an entity that alternated between the two (the frame's first room entity
; always takes the full path) read its own saved return address as the record: Peeping Eye at 0x03007E90 read
; 0x087B4305, its animation table index 0x87B gave 0 and `bx r2` (0x080DA7A8) jumped to 0: a reboot, on every ROM with
; the speed roll or Kaizo Graham since 2026-10-22 (when the fast path made the two depths differ for most entities).
; Re-entry: SPDR_SAVE is live from @@full to @@done. Nothing can enter the wrapper in that time: its only caller is the
; BL at 0x08000B96 inside UpdateEntities (0x08000B64), and UpdateEntities is never reached from an entity update: its
; 38 callers' backward call graph in the clean ROM is closed and its only entries are the boot code's main loop
; (0x08000500 via 0x080001F4) and the debug menu's scene table (0x084F1444); no DiamondSoul, Fuse, QoL or Kaizo Graham
; code calls it or the trampoline (no BL to 0x08000B64 / 0x081075B8 other than these, no literal 0x08000B65); an IRQ
; handler is reached through a function pointer, and no function of that call graph has one besides those two, so no
; IRQ handler reaches it either. The DiamondSoul frame hooks run inside the HUD entity's update (slots 0x16-0x19), which
; the wrapper passes through by its range test before it touches SPDR_SAVE (tests/diamond-enemySpeed.test.ts runs every
; path on a Thumb model and checks sp, r0 and r1 at each update entry; with AOS_ROM it re-checks the call graph).
;
; NAME POPUP: the game shows one name per enemy type (SetEnemyMessage 0x0800EA98 puts up string 0x080EA628[id] =
; 605 + id); the engine re-points a rolled type's English name to its tagged copy, so the four types above show the tag
; on their common enemies and their boss alike (one roll per type). The per-copy name call of the third play test's
; build (CalcDamageToEnemy's SetEnemyMessage call 0x0806BAA6, trampoline 0x08107558, French string-table entries
; 0x781-0x784) is retired: nothing of it is written any more.
;
; Outputs: SPEED_CALL (0x08000B96), SPEED_TRAMP (0x081075B8), SPEED_CODE (slot 0x087B4000: code + spd_config), and the
; EXPECT of the call site the engine checks before writing it (assembled from a mnemonic; nothing is copied from the
; ROM). The arrow glyphs 147-148 of the retired 'glyph' name-tag style (layout sites speedGlyphs / speedGlyphWidths)
; are no longer written (2026-10-20: the tag is always +Sp / -Sp).

; ================================================================ vanilla sites
.create OUT_EXPECT_SPEEDCALL, DS_SITE_SPEEDCALL
  bl   0x080DA7A4                       ; CallFuncInR1: UpdateEntities' only update call
.close

.create OUT_SPEED_CALL, DS_SITE_SPEEDCALL
  bl   DS_TRAMP_SPEED
.close

.create OUT_SPEED_TRAMP, DS_TRAMP_SPEED
  ldr  r2, [r15, 0]                     ; r2 is dead at the call site (SW A.3)
  bx   r2
  .word spd_entity_call | 1
.close

; ================================================================ constants
SPD_ROOM_END        equ 0x02002A88      ; first byte after room slot 0x48 (= ParticleSlot0)
SPD_ENT_FLAGS59     equ 0x59            ; u8, bit 3 = delete after this update (UpdateEntities 0x08000BA0)
SPD_ENEMY_COUNT     equ 113
SPD_GF_FIGHT        equ 0x002           ; GlobalFlags: boss fight armed
SPD_GF_CLOSED       equ 0x281           ; GlobalFlags: event (0x201) or intro freeze (0x80)
SPD_CORE_HOOKOFF    equ CORE_HOOKOFF    ; core RAM u16 (+0x24): bit i = hook i switched off (gym B / mailbox toggle)
SPD_CYCLE           equ 20              ; frames per speed cycle (classes are k of 20 frames)
SPD_MAX_PLUS        equ 20              ; plus classes are capped at +100 % ...
SPD_MAX_MINUS       equ 10              ; ... and minus classes at -50 %

; class byte: 0 = unchanged; 0x01..0x14 plus (an extra update on k of 20 frames, k = class & 0x1F); 0x81..0x8A minus
; (the update skipped on k of 20 frames); bit 6 (engine): a type that is a common enemy and a boss at once (Creaking
; Skull, Manticore, Great Armor, Big Golem): as the room's boss it also waits for SPC_WARMUP open-gate frames in a row,
; and its class never reaches parts through the companion / room-wide rules. Internal flag bits spd_classify adds above
; the class byte (r6):
SPD_MINUS           equ 0x80
SPD_CLS_SHAREDBOSS  equ 0x40
SPD_OWNER_BIT       equ 8               ; 0x100: the entity is the owner itself (its gate record is refreshed after its update)
SPD_BOSS_BIT        equ 9               ; 0x200: the owner is the room's boss (statistics, live boss gate)
SPD_NOHP_BIT        equ 10              ; 0x400: HP-less companion (the HP test is skipped)
SPD_FIXED_BIT       equ 11              ; 0x800: an owner whose own update is never changed (only its parts are)
;                                         bits 16..23: the owner id (spd_owner_refresh)

; ---------------------------------------------------------------- option block (spd_config, written by the engine)
SPC_ENABLED   equ 0x00   ; u8  0 = every call is a plain bx r1
SPC_FLAGS     equ 0x01   ; u8  bit0 spread the active frames by slot index; bit1 boss gate; bit2 honour the hook-off mask
SPC_BUDGET    equ 0x02   ; u8  max extra updates per frame (0 = unlimited)
SPC_NCOMP     equ 0x03   ; u8  used entries of SPC_COMP
SPC_NGATE     equ 0x04   ; u8  used entries of SPC_GATE
SPC_NEXCL     equ 0x05   ; u8  used entries of SPC_EXCL
SPC_HOOKBIT   equ 0x06   ; u8  bit of the hook-off mask (= DS_HOOK_ENEMYSPEED)
SPC_WARMUP    equ 0x07   ; u8  frames the boss gate must have been open in a row before the boss of a type with
                         ;     SPD_CLS_SHAREDBOSS changes (SPDR_OPENRUN >= this; 0 = at once)
SPC_FIXED     equ 0x08   ; u8[16] per owner id (bit (id & 7) of byte (id >> 3)): the owner entity itself keeps its
                         ;     normal speed (it still records its gate); only its parts change (Kaizo Graham's core)
SPC_CLASS     equ 0x18   ; u8[113] class per enemy id
SPC_ROOMWIDE  equ 0x8C   ; u8[16] room-wide rule per owner id: bit (id & 7) of byte (id >> 3)
SPC_EXCL      equ 0x9C   ; 8 x u32 update|1: never changed by the secondary rules
SPC_GATE      equ 0xBC   ; 4 x 12 B {u8 owner id, u8 n | 0x80 (allowed while the owner is absent) | 0x40 (whitelist
                         ;           of (state, sub-state) pairs) | 0x20 (part guard), u8 list[10]}
SPC_COMP      equ 0xEC   ; 12 x 8 B {u32 update|1, u8 owner id, u8 flags (bit0 = HP-less), u16 0}
SPC_PATTERN   equ 0x14C  ; u32[21] phase mask of class k (bit p = phase p of the 20-frame cycle active); [0] = 0
SPC_SIZE      equ 0x1A0
SPC_GATE_SIZE equ 12
SPC_COMP_SIZE equ 8

; ---------------------------------------------------------------- RAM (DS_RAM_ENEMYSPEED, 0x3C bytes)
SPDR_LASTFRAME equ 0x00  ; u32 FrameCounter of the last per-frame refresh
SPDR_BUDGET    equ 0x04  ; u8  extra updates left in this frame
SPDR_GATEOK    equ 0x05  ; u8  bit i = gate i's owner was last seen in an allowed state
SPDR_ROOMBOSS  equ 0x06  ; u8  enemy id of the room's boss (ds_scan_room), 0xFF = none
SPDR_FRAMEF    equ 0x07  ; u8  bit0 = boss gate open this frame, bit1 = module off (hook-off mask), bit2 = untyped room
                         ;     entities may be changed in this room (the fast path's test), bits 3..7 = frame phase
                         ;     0..19 of the 20-frame cycle
SPDR_LIST      equ 0x08  ; u32 room entity list the room boss was scanned for (0 is stored as 1)
SPDR_GATEFRM   equ 0x0C  ; u16[4] FrameCounter (low 16 bits) when gate i's owner was last classified
SPDR_NEXTRA    equ 0x14  ; u32 extra updates run (statistics for the emulator tests)
SPDR_NSKIP     equ 0x18  ; u32 updates skipped
SPDR_BEXTRA    equ 0x1C  ; u16 of those: extra updates of the room boss's entities
SPDR_BSKIP     equ 0x1E  ; u16 updates of the room boss's entities skipped
SPDR_LASTBOSS  equ 0x20  ; u32 the last room-boss entity whose speed was changed
SPDR_OPENRUN   equ 0x24  ; u32 frames in a row (frames with room-entity updates) the boss gate was open; 0 after a
                         ;     closed frame or a room-list change
SPDR_SAVE      equ 0x28  ; u32[5] the full path's saved r4, r5, r6, r7 (UpdateEntities' loop registers) and lr (its
                         ;     return into UpdateEntities), live from @@full to @@done: THE STACK RULE (2026-11-07)
SPDR_SAVE_LR   equ SPDR_SAVE + 16
SPDR_SIZE      equ 0x3C

.if SPDR_SIZE > DS_RAM_ENEMYSPEED_SIZE
  .error "enemySpeed RAM block too small"
.endif

; ================================================================ module slot
.create OUT_SPEED_CODE, DS_SLOT_ENEMYSPEED
.area DS_SLOT_ENEMYSPEED_SIZE

; ---------------------------------------------------------------- option block (defaults: module off)
.align 4
spd_config:
  .byte 0                               ; SPC_ENABLED
  .byte 7                               ; SPC_FLAGS: spread by slot, boss gate, hook-off mask
  .byte 12                              ; SPC_BUDGET
  .byte 0, 0, 0                         ; NCOMP, NGATE, NEXCL
  .byte DS_HOOK_ENEMYSPEED              ; SPC_HOOKBIT
  .byte 3                               ; SPC_WARMUP
  .fill SPC_CLASS - SPC_FIXED, 0        ; SPC_FIXED
  .fill SPD_ENEMY_COUNT, 0              ; SPC_CLASS
  .fill SPC_ROOMWIDE - (SPC_CLASS + SPD_ENEMY_COUNT), 0
  .fill SPC_PATTERN - SPC_ROOMWIDE, 0
  ; SPC_PATTERN: k of 20 phases, spread evenly (phase p active when floor((p+1)k/20) > floor(pk/20)); the engine
  ; writes the same table (mods/enemySpeed.ts speedPatterns)
  .word 0x00000, 0x80000, 0x80200, 0x82040, 0x84210, 0x88888, 0x92248, 0xA4924, 0xA5294, 0xAA954, 0xAAAAA
  .word 0xD56AA, 0xD6B5A, 0xDB6DA, 0xEDBB6, 0xEEEEE, 0xF7BDE, 0xFDFBE, 0xFFBFE, 0xFFFFE, 0xFFFFF
spd_config_end:
.if spd_config_end - spd_config != SPC_SIZE
  .error "spd_config size"
.endif

; ---------------------------------------------------------------- the wrapper (target of the trampoline)
; In: r0 = entity, r1 = update function, lr = return into UpdateEntities. Clobbers r0-r3 like CallFuncInR1 plus the
; update would; preserves r4-r7 (UpdateEntities keeps its loop state in r4-r8) through SPDR_SAVE, never on the stack:
; sp stays at UpdateEntities' sp on every path, so each update is entered as vanilla enters it (THE STACK RULE above;
; every update call is `mov r0, r4; mov r1, r5; bl spd_bx_r1` at the wrapper's top level, never from a helper).
.align 2
spd_entity_call:
  ldr  r2, =RoomEntitySlot0
  cmp  r0, r2
  bcc  @@fasttail                       ; player, weapon / soul and HUD slots: untouched
  ldr  r2, =SPD_ROOM_END
  cmp  r0, r2
  bcs  @@fasttail                       ; particles and projectiles 0x49..0xCF: untouched
  ; the fast path (r0 / r1 kept for the plain call; r2, r3 only): this frame started, the module on, and the entity
  ; neither has a classed type nor can follow a rule for untyped entities here -> a plain call
  ldr  r3, =FrameCounter
  ldr  r3, [r3]
  ldr  r2, =DS_RAM_ENEMYSPEED
  ldr  r2, [r2, SPDR_LASTFRAME]
  cmp  r2, r3
  bne  @@full                           ; the frame's first room entity: the full path starts the frame
  ldr  r2, =DS_RAM_ENEMYSPEED
  ldrb r3, [r2, SPDR_FRAMEF]
  lsr  r3, r3, 2                        ; bit 1 (module off) -> carry
  bcs  @@fasttail
  lsr  r3, r3, 1                        ; bit 2 (untyped entities may change in this room) -> carry
  bcs  @@full
  mov  r3, ENT_ENEMYID
  ldrb r3, [r0, r3]
  cmp  r3, SPD_ENEMY_COUNT
  bcs  @@fasttail                       ; no type
  ldr  r2, =spd_config + SPC_CLASS
  ldrb r2, [r2, r3]
  cmp  r2, 0
  beq  @@fasttail                       ; its type has no class
  lsl  r2, r3, 3                        ; a classed id: only an entity of that type (its update the enemy table's, as
  add  r2, r2, r3                       ; spd_classify tests) is classified; the many objects, projectiles and parts
  lsl  r2, r2, 2                        ; whose +0x36 is 0 (their slot is zero-filled) stay plain even when type 0 (Bat)
  ldr  r3, =EnemyTable + 4              ; has a class: id * 0x24 -> its update pointer
  ldr  r2, [r3, r2]
  cmp  r2, r1
  beq  @@full                           ; a typed enemy with a class: the full classification
@@fasttail:
  bx   r1
@@full:
  ldr  r3, =DS_RAM_ENEMYSPEED + SPDR_SAVE ; UpdateEntities' r4-r7 and lr into RAM (r2 / r3 are dead here); sp stays at
  stmia r3!, {r4-r7}                    ; UpdateEntities' sp until @@done (THE STACK RULE)
  mov  r2, lr
  str  r2, [r3]
  mov  r4, r0                           ; r4 = entity
  mov  r5, r1                           ; r5 = update function
  ldr  r7, =spd_config
  ldrb r0, [r7, SPC_ENABLED]
  cmp  r0, 0
  beq  @@plain
  ldr  r1, =GameState
  ldrb r0, [r1]
  cmp  r0, 4
  bne  @@plain
  bl   spd_frame_start                  ; once per frame: budget, phase, room boss, boss gate, off switch
  ldr  r1, =DS_RAM_ENEMYSPEED
  ldrb r0, [r1, SPDR_FRAMEF]
  lsr  r0, r0, 2                        ; bit 1 (module off) -> carry
  bcs  @@plain
  bl   spd_classify                     ; r0 = class | flags, 0 = unchanged
  cmp  r0, 0
  beq  @@plain
  mov  r6, r0
  lsl  r0, r6, 31 - SPD_FIXED_BIT       ; an owner that keeps its own speed: one update, then its gate record
  bmi  @@once
  ldr  r1, =DS_RAM_ENEMYSPEED           ; the entity's phase: the frame phase (+ its slot index), mod 20
  ldrb r0, [r1, SPDR_FRAMEF]
  lsr  r0, r0, 3
  ldrb r1, [r7, SPC_FLAGS]
  lsr  r1, r1, 1
  bcc  @@phase
  ldrb r1, [r4, ENT_SLOT]
  add  r0, r0, r1
@@mod:
  cmp  r0, SPD_CYCLE
  bcc  @@phase
  sub  r0, SPD_CYCLE
  b    @@mod
@@phase:
  mov  r1, 0x1F                         ; k, capped (plus 20, minus 10)
  and  r1, r6
  mov  r2, SPD_MAX_PLUS
  lsl  r3, r6, 24                       ; SPD_MINUS -> N
  bpl  @@cap
  mov  r2, SPD_MAX_MINUS
@@cap:
  cmp  r1, r2
  bls  @@capped
  mov  r1, r2
@@capped:
  lsl  r1, r1, 2
  ldr  r2, =spd_config + SPC_PATTERN
  ldr  r1, [r2, r1]                     ; the class's phase mask
  lsr  r1, r0
  lsr  r1, r1, 1
  bcc  @@once                           ; not an active frame for this class
  lsl  r0, r6, 24
  bmi  @@minus
  mov  r0, r4                           ; plus: the normal update ...
  mov  r1, r5
  bl   spd_bx_r1
  bl   spd_owner_refresh                ; (an owner records its new state; 0 = now in a blocked state)
  cmp  r0, 0
  beq  @@done
  lsl  r0, r6, 31 - SPD_BOSS_BIT        ; the room's boss: the fight must still run freely after that update (the
  bpl  @@alive                          ; boss may have started a cutscene or its defeat in it)
  bl   spd_boss_live
  cmp  r0, 0
  beq  @@done
@@alive:
  bl   spd_alive                        ; ... then one more, only if the entity is still alive and not deleted
  cmp  r0, 0
  beq  @@done
  ldr  r0, [r4, ENT_UPDATE]             ; and still in the same update function: a slot freed and re-used by a new
  cmp  r0, r5                           ; entity during the first call is not updated twice
  bne  @@done
  bl   spd_take_budget
  cmp  r0, 0
  beq  @@done
  mov  r0, r4                           ; the extra update, entered like the normal one
  mov  r1, r5
  bl   spd_bx_r1
  ldr  r1, =DS_RAM_ENEMYSPEED
  ldr  r0, [r1, SPDR_NEXTRA]
  add  r0, 1
  str  r0, [r1, SPDR_NEXTRA]
  lsl  r0, r6, 31 - SPD_BOSS_BIT
  bpl  @@refresh
  ldrh r0, [r1, SPDR_BEXTRA]
  add  r0, 1
  strh r0, [r1, SPDR_BEXTRA]
  str  r4, [r1, SPDR_LASTBOSS]
@@refresh:
  bl   spd_owner_refresh
  b    @@done
@@once:                                 ; classified, not an active frame: one update, then the owner's record
  mov  r0, r4
  mov  r1, r5
  bl   spd_bx_r1
  bl   spd_owner_refresh
  b    @@done
@@minus:
  bl   spd_alive                        ; never skip a dying entity or one already marked for deletion:
  cmp  r0, 0                            ; its update may own a parent's counter (spawner children)
  beq  @@plain
  lsl  r0, r6, 31 - SPD_BOSS_BIT        ; the room's boss: only while the fight still runs freely at this moment (an
  bpl  @@skip                           ; entity updated before it in this frame may have started a cutscene or
  bl   spd_boss_live                    ; the walk-in)
  cmp  r0, 0
  beq  @@plain
@@skip:
  ldr  r1, =DS_RAM_ENEMYSPEED
  ldr  r0, [r1, SPDR_NSKIP]
  add  r0, 1
  str  r0, [r1, SPDR_NSKIP]
  lsl  r0, r6, 31 - SPD_BOSS_BIT
  bpl  @@done
  ldrh r0, [r1, SPDR_BSKIP]
  add  r0, 1
  strh r0, [r1, SPDR_BSKIP]
  str  r4, [r1, SPDR_LASTBOSS]
  b    @@done                           ; skip: no update this frame (drawing and the i-frame tick still run)
@@plain:
  mov  r0, r4
  mov  r1, r5
  bl   spd_bx_r1
@@done:
  ldr  r3, =DS_RAM_ENEMYSPEED + SPDR_SAVE ; UpdateEntities' r4-r7 and lr back from RAM
  ldr  r0, [r3, SPDR_SAVE_LR - SPDR_SAVE]
  mov  lr, r0
  ldmia r3!, {r4-r7}
  bx   lr
  .pool

; ---------------------------------------------------------------- the update call: r0 = entity, r1 = update, entered
; with sp = UpdateEntities' sp and lr = the return into the wrapper (vanilla: CallFuncInR1 0x080DA7A4 is this `bx r1`;
; it is beyond BL range). Only the wrapper's top level calls it (THE STACK RULE).
spd_bx_r1:
  bx   r1

; ---------------------------------------------------------------- r0 = 1 if r4 is alive: slot used, not marked for
; deletion, HP > 0 (unless r6 has the HP-less bit), and the player is alive
spd_alive:
  ldr  r0, [r4, ENT_UPDATE]
  cmp  r0, 0
  beq  @@no
  mov  r0, r4
  add  r0, SPD_ENT_FLAGS59
  ldrb r0, [r0]
  lsr  r0, r0, 4                        ; bit 3 -> carry
  bcs  @@no
  lsl  r0, r6, 31 - SPD_NOHP_BIT
  bmi  @@player
  mov  r0, ENT_HP
  ldrsh r0, [r4, r0]
  cmp  r0, 0
  ble  @@no
@@player:
  ldr  r0, =PlayerHP
  ldrh r0, [r0]
  cmp  r0, 0
  beq  @@no
  mov  r0, 1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr
  .pool

; ---------------------------------------------------------------- after an update of a classified entity that is
; still the same entity in the same update function: an owner (r6 has the owner bit) records its new state at once, so
; its parts never run a frame ahead of it into a blocked state; a part re-reads its owner's record (and, with the part
; guard, a part beaten in this very update closes its owner's gate for the rest of the frame: the parts updated after
; it never get an extra update after a killing blow). Owner id = r6 bits 16..23. r0 = 1 allowed, 0 blocked.
spd_owner_refresh:
  ldr  r0, [r4, ENT_UPDATE]
  cmp  r0, r5
  bne  @@yes
  push {lr}
  lsl  r0, r6, 8
  lsr  r0, r0, 24                       ; owner id
  mov  r1, 0
  lsl  r2, r6, 31 - SPD_OWNER_BIT
  bpl  @@gate
  mov  r1, 1
@@gate:
  bl   spd_gate
  pop  {r1}
  bx   r1
@@yes:
  mov  r0, 1
  bx   lr

; ---------------------------------------------------------------- r0 = 1 if the boss gate is open right now (the
; fight bit, no event or intro freeze, no forced input in this frame or the last), or the boss gate is switched off
spd_boss_live:
  ldrb r0, [r7, SPC_FLAGS]
  lsr  r0, r0, 2                        ; bit 1 -> carry
  bcc  @@open
  ldr  r1, =GlobalFlags
  ldr  r0, [r1]
  lsr  r1, r0, 2                        ; bit 1 (fight) -> carry
  bcc  @@closed
  ldr  r1, =SPD_GF_CLOSED
  tst  r0, r1
  bne  @@closed
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  ldr  r1, =DS_RAM_CORE
  ldr  r1, [r1, CORE_LASTOVR]
  sub  r0, r0, r1
  cmp  r0, 2
  bcc  @@closed
@@open:
  mov  r0, 1
  bx   lr
@@closed:
  mov  r0, 0
  bx   lr
  .pool

; ---------------------------------------------------------------- once per frame (r7 = config; clobbers r0-r3):
; refill the extra-update budget, advance the frame phase, re-scan the room's boss when the room's entity list
; changed, open or close the boss gate (and count the frames in a row it is open), read the off switch, and say
; whether untyped room entities may change in this room (bit 2, the fast path's test)
spd_frame_start:
  push {r4, r5, lr}
  ldr  r3, =DS_RAM_ENEMYSPEED
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  ldr  r1, [r3, SPDR_LASTFRAME]
  cmp  r0, r1
  beq  @@ret
  str  r0, [r3, SPDR_LASTFRAME]
  ldrb r0, [r7, SPC_BUDGET]
  strb r0, [r3, SPDR_BUDGET]
  ldr  r1, =DS_RoomEntityListPtr
  ldr  r0, [r1]
  cmp  r0, 0
  bne  @@list
  mov  r0, 1                            ; keep a zero list distinct from "never scanned" (RAM starts at 0)
@@list:
  ldr  r1, [r3, SPDR_LIST]
  cmp  r0, r1
  beq  @@gate
  str  r0, [r3, SPDR_LIST]
  bl   ds_scan_room                     ; r0 = (enemy id << 8) | BossFlags bit, 0xFFFF = no boss
  lsr  r0, r0, 8
  ldr  r3, =DS_RAM_ENEMYSPEED
  strb r0, [r3, SPDR_ROOMBOSS]
  mov  r0, 0                            ; another room: the open-gate run starts again
  str  r0, [r3, SPDR_OPENRUN]
@@gate:
  ldrb r2, [r3, SPDR_FRAMEF]            ; the next frame phase (0..19), the flags cleared
  lsr  r2, r2, 3
  add  r2, 1
  cmp  r2, SPD_CYCLE
  bcc  @@cycle
  mov  r2, 0
@@cycle:
  lsl  r2, r2, 3
  ldr  r1, =GlobalFlags
  ldr  r0, [r1]
  lsr  r1, r0, 2                        ; bit 1 (fight) -> carry
  bcc  @@off
  ldr  r1, =SPD_GF_CLOSED
  tst  r0, r1
  bne  @@off
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  ldr  r1, =DS_RAM_CORE
  ldr  r1, [r1, CORE_LASTOVR]
  sub  r0, r0, r1
  cmp  r0, 2
  bcc  @@off                            ; forced input this frame or the last (cutscene, dialogue, door walk-in)
  add  r2, 1                            ; bit 0: boss gate open
@@off:
  ldr  r0, [r3, SPDR_OPENRUN]           ; frames in a row with the gate open, 0 when closed
  add  r0, 1
  lsr  r1, r2, 1                        ; bit 0 -> carry
  bcs  @@run
  mov  r0, 0
@@run:
  str  r0, [r3, SPDR_OPENRUN]
  ldrb r0, [r7, SPC_FLAGS]
  lsr  r0, r0, 3                        ; bit 2 -> carry: honour the core's hook-off mask
  bcc  @@parts
  ldr  r1, =DS_RAM_CORE
  add  r1, SPD_CORE_HOOKOFF
  ldrh r0, [r1]
  ldrb r1, [r7, SPC_HOOKBIT]
  lsr  r0, r1
  lsr  r0, r0, 1
  bcc  @@parts
  mov  r1, 2
  orr  r2, r1
@@parts:                                ; bit 2: the room's boss has a class its parts can use (not 0, not a shared
  ldrb r0, [r3, SPDR_ROOMBOSS]          ; boss type's) and the room-wide rule or a companion entry names it
  cmp  r0, SPD_ENEMY_COUNT
  bcs  @@store
  mov  r1, r0
  add  r1, SPC_CLASS
  ldrb r1, [r7, r1]
  cmp  r1, 0
  beq  @@store
  lsl  r1, r1, 25                       ; bit 6 (SPD_CLS_SHAREDBOSS) -> N
  bmi  @@store
  lsr  r1, r0, 3
  add  r1, SPC_ROOMWIDE
  ldrb r1, [r7, r1]
  mov  r4, 7
  and  r4, r0
  lsr  r1, r4
  lsr  r1, r1, 1                        ; the room-wide bit -> carry
  bcs  @@untyped
  ldrb r4, [r7, SPC_NCOMP]
  mov  r5, r7
  add  r5, SPC_COMP
@@comp:
  cmp  r4, 0
  beq  @@store
  ldrb r1, [r5, 4]                      ; the entry's owner id
  cmp  r1, r0
  beq  @@untyped
  add  r5, SPC_COMP_SIZE
  sub  r4, 1
  b    @@comp
@@untyped:
  mov  r1, 4
  orr  r2, r1
@@store:
  strb r2, [r3, SPDR_FRAMEF]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- r0 = 1 if one more extra update is allowed
spd_take_budget:
  ldrb r0, [r7, SPC_BUDGET]
  cmp  r0, 0
  beq  @@yes                            ; 0 = unlimited
  ldr  r1, =DS_RAM_ENEMYSPEED
  ldrb r0, [r1, SPDR_BUDGET]
  cmp  r0, 0
  beq  @@no
  sub  r0, 1
  strb r0, [r1, SPDR_BUDGET]
@@yes:
  mov  r0, 1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr
  .pool

; ---------------------------------------------------------------- class of entity r4 (update fn r5) -> r0
spd_classify:
  push {r6, lr}
  mov  r0, ENT_ENEMYID
  ldrb r0, [r4, r0]
  cmp  r0, SPD_ENEMY_COUNT
  bcs  @@untyped
  lsl  r1, r0, 3
  add  r1, r1, r0
  lsl  r1, r1, 2                        ; id * 0x24
  ldr  r2, =EnemyTable + 4              ; enemy table: update pointer of each id
  ldr  r1, [r2, r1]
  cmp  r1, r5
  bne  @@untyped
  ; a typed enemy: its own class, nothing else
  mov  r1, r7
  add  r1, SPC_CLASS
  ldrb r6, [r1, r0]
  cmp  r6, 0
  beq  @@none
  mov  r1, ENT_HP
  ldrsh r1, [r4, r1]
  cmp  r1, 0
  ble  @@none
  mov  r1, 1                            ; r4 is the owner itself
  lsl  r1, r1, SPD_OWNER_BIT
  orr  r6, r1
  lsr  r1, r0, 3                        ; an owner that keeps its own speed (SPC_FIXED bit)
  add  r1, SPC_FIXED
  ldrb r2, [r7, r1]
  mov  r1, 7
  and  r1, r0
  lsr  r2, r1
  lsr  r2, r2, 1
  bcc  @@typed
  mov  r1, 1
  lsl  r1, r1, SPD_FIXED_BIT
  orr  r6, r1
@@typed:
  mov  r1, 1
  b    @@gates
@@untyped:
  ldrb r2, [r7, SPC_NEXCL]
  mov  r3, r7
  add  r3, SPC_EXCL
@@excl:
  cmp  r2, 0
  beq  @@comp0
  ldr  r1, [r3]
  cmp  r1, r5
  beq  @@none
  add  r3, 4
  sub  r2, 1
  b    @@excl
@@comp0:
  ldrb r2, [r7, SPC_NCOMP]
  mov  r3, r7
  add  r3, SPC_COMP
@@comp:
  cmp  r2, 0
  beq  @@room
  ldr  r1, [r3]
  cmp  r1, r5
  beq  @@companion
  add  r3, SPC_COMP_SIZE
  sub  r2, 1
  b    @@comp
@@companion:
  ldrb r0, [r3, 4]                      ; owner id
  ldrb r2, [r3, 5]                      ; bit 0 = HP-less part
  lsr  r2, r2, 1
  bcs  @@nohp
  mov  r6, 0                            ; an HP part: also when its HP is gone (beaten), so that the part guard sees
  b    @@owner                          ; it; spd_alive never gives it an extra update or a skip then
@@nohp:
  mov  r6, 1
  lsl  r6, r6, SPD_NOHP_BIT
  b    @@owner
@@room:
  ldr  r1, =DS_RAM_ENEMYSPEED           ; room-wide: the room's boss has the room-wide bit
  ldrb r0, [r1, SPDR_ROOMBOSS]
  cmp  r0, SPD_ENEMY_COUNT
  bcs  @@none
  lsr  r1, r0, 3
  add  r1, SPC_ROOMWIDE
  ldrb r2, [r7, r1]
  mov  r1, 7
  and  r1, r0
  lsr  r2, r1
  lsr  r2, r2, 1
  bcc  @@none
  mov  r1, ENT_HP
  ldrsh r1, [r4, r1]
  cmp  r1, 0
  ble  @@none
  mov  r6, 0
@@owner:                                ; r0 = owner id, r6 = flags
  cmp  r0, SPD_ENEMY_COUNT
  bcs  @@none
  mov  r1, r7
  add  r1, SPC_CLASS
  ldrb r1, [r1, r0]
  cmp  r1, 0
  beq  @@none
  lsl  r2, r1, 25                       ; bit 6: a shared boss type's class reaches its typed entities only (its
  bmi  @@none                           ; bosses' parts follow the boss's own entity)
  orr  r6, r1
  mov  r1, 0                            ; a part, not the owner itself
@@gates:                                ; r0 = owner id, r1 = 1 if r4 is the owner, r6 = class | flags
  push {r0}
  bl   spd_gate
  mov  r1, r0
  pop  {r0}
  cmp  r1, 0
  beq  @@none
  ldr  r2, =DS_RAM_ENEMYSPEED
  ldrb r1, [r2, SPDR_ROOMBOSS]
  cmp  r0, r1
  bne  @@ok                             ; not this room's boss: no boss gate
  ldrb r1, [r7, SPC_FLAGS]
  lsr  r1, r1, 2                        ; bit 1 -> carry: boss gate on
  bcc  @@boss
  ldrb r1, [r2, SPDR_FRAMEF]
  lsr  r1, r1, 1                        ; bit 0 -> carry: the fight runs freely this frame
  bcc  @@none
  lsl  r1, r6, 25                       ; bit 6 -> N: a shared boss type's boss also needs SPC_WARMUP open frames in
  bpl  @@boss                           ; a row (not the lone frame between an intro freeze and the walk-in)
  ldr  r1, [r2, SPDR_OPENRUN]
  ldrb r3, [r7, SPC_WARMUP]
  cmp  r1, r3
  bcc  @@none
@@boss:
  mov  r1, 1
  lsl  r1, r1, SPD_BOSS_BIT
  orr  r6, r1
@@ok:
  lsl  r0, r0, 16                       ; the owner id in bits 16..23 (spd_owner_refresh)
  orr  r0, r6
  b    @@ret
@@none:
  mov  r0, 0
@@ret:
  pop  {r6}
  pop  {r1}
  bx   r1
  .pool

; ---------------------------------------------------------------- owner gate: r0 = owner id, r1 = 1 if r4 IS the
; owner; r7 = config. Returns r0 = 1 allowed / 0 blocked (owners without an entry: allowed). Preserves r4-r7.
; The owner records "allowed" every frame it is classified: its state +0x0A is not in the blocked list, or (whitelist
; entry) its (state, sub-state) is one of the listed pairs. Parts follow that record while it is at most 2 frames old
; (the owner may update after them), else the entry's 0x80 bit decides; with the part guard (0x20) a part in its own
; state 0 or >= 0xE0 is blocked first.
spd_gate:
  push {r5, r6, lr}
  ldrb r2, [r7, SPC_NGATE]
  mov  r3, r7
  add  r3, SPC_GATE
  mov  r6, 0                            ; gate index
@@find:
  cmp  r2, 0
  beq  @@open
  ldrb r5, [r3]
  cmp  r5, r0
  beq  @@have
  add  r3, SPC_GATE_SIZE
  add  r6, 1
  sub  r2, 1
  b    @@find
@@have:
  cmp  r1, 0
  beq  @@part
  ldrb r5, [r4, ENT_STATE]              ; the owner itself
  ldrb r2, [r3, 1]
  lsl  r0, r2, 28
  lsr  r0, r0, 28                       ; n (low 4 bits)
  add  r3, 2
  lsl  r2, r2, 25                       ; bit 6 -> N: whitelist of (state, sub-state) pairs
  bmi  @@white
@@st:
  cmp  r0, 0
  beq  @@allowed
  ldrb r2, [r3]
  cmp  r2, r5
  beq  @@blocked
  add  r3, 1
  sub  r0, 1
  b    @@st
@@white:
  ldrb r1, [r4, ENT_SUBSTATE]
@@wl:
  cmp  r0, 0
  beq  @@blocked                        ; no listed pair matches
  ldrb r2, [r3]
  cmp  r2, r5
  bne  @@wnext
  ldrb r2, [r3, 1]
  cmp  r2, 0xFF                         ; any sub-state
  beq  @@allowed
  cmp  r2, r1
  beq  @@allowed
@@wnext:
  add  r3, 2
  sub  r0, 1
  b    @@wl
@@allowed:
  mov  r1, 1
  b    @@rec
@@blocked:
  mov  r1, 0
@@rec:
  ldr  r3, =DS_RAM_ENEMYSPEED           ; gateOk bit and frame stamp
  ldrb r2, [r3, SPDR_GATEOK]
  mov  r0, 1
  lsl  r0, r6
  bic  r2, r0
  cmp  r1, 0
  beq  @@rec2
  orr  r2, r0
@@rec2:
  strb r2, [r3, SPDR_GATEOK]
  lsl  r0, r6, 1
  add  r0, r0, r3
  ldr  r2, =FrameCounter
  ldr  r2, [r2]
  strh r2, [r0, SPDR_GATEFRM]
  mov  r0, r1
  b    @@ret
@@part:
  ldrb r2, [r3, 1]
  lsl  r2, r2, 26                       ; bit 5 -> N: part guard
  bpl  @@follow
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 0
  beq  @@closed                         ; appearing (state 0)
  cmp  r0, 0xE0
  bcc  @@follow
  ldr  r5, =DS_RAM_ENEMYSPEED           ; beaten (killing hit / defeat, 0xE0 and above): the owner's other parts
  ldrb r0, [r5, SPDR_GATEOK]            ; stop changing at once, until the owner's next record (it sees the kill
  mov  r1, 1                            ; one frame later: Kaizo Graham's core watches the body's dead flag)
  lsl  r1, r6
  bic  r0, r1
  strb r0, [r5, SPDR_GATEOK]
  b    @@closed
@@follow:
  ldr  r5, =DS_RAM_ENEMYSPEED
  lsl  r0, r6, 1
  add  r0, r0, r5
  ldrh r0, [r0, SPDR_GATEFRM]
  ldr  r1, =FrameCounter
  ldr  r1, [r1]
  sub  r1, r1, r0
  lsl  r1, r1, 16
  lsr  r1, r1, 16                       ; frames since the owner's record (mod 65536)
  cmp  r1, 2
  bhi  @@absent
  ldrb r0, [r5, SPDR_GATEOK]
  add  r6, 1
  lsr  r0, r6                           ; bit i -> carry
  bcc  @@closed
  b    @@open
@@absent:
  ldrb r0, [r3, 1]
  lsr  r0, r0, 8                        ; bit 7 -> carry
  bcs  @@open
@@closed:
  mov  r0, 0
  b    @@ret
@@open:
  mov  r0, 1
@@ret:
  pop  {r5, r6}
  pop  {r1}
  bx   r1
  .pool

spd_end:
.endarea
.close
