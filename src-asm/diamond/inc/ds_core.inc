; ds_core.inc - DiamondSoul runtime core: RAM layout, boss-context fields and conventions (armips v0.11.0).
; Our own work. Included by every DiamondSoul build after ds_vanilla.inc and the generated ds_layout.inc
; (tools/build-diamond.mjs writes ds_layout.inc from src/engines/diamond/layout.json for every build:
; DS_SLOT_<MODULE>, DS_SLOT_<MODULE>_SIZE, DS_RAM_<MODULE>[_<n>], DS_HOOK_<MODULE>, DS_SITE_<NAME>, DS_TRAMP_<NAME>).
;
; Conventions (docs/DIAMONDSOUL.md "Mod-author contract"):
;   * A frame hook is called by ds_dispatch once per in-game frame (GameState 4, MenuState 1, global kill switch
;     off) after the vanilla HPDisplayUpdate and the core housekeeping, with r0 = pointer to the boss context
;     (DS_RAM_BOSSCTX) and r1 = pointer to the core state (DS_RAM_CORE). It may clobber r0-r3 and r12 and must
;     preserve r4-r11 and sp. Return with bx lr (or pop {pc}-style through a register).
;   * Vanilla code is out of BL range: call it with  ldr rX,=Func|1  then  bl ds_call_rX  (core export) or a
;     local  bx rX  veneer.
;   * Never use the game's RNG (0x02000008) for DiamondSoul decisions that are not part of the vanilla AI; patch-time
;     rolls are done by the engine, run-time test rolls use ds_prng (core export).

; ---------------------------------------------------------------- core state (DS_RAM_CORE, 0x40 bytes)
CORE_MAGIC        equ 0x00   ; u32 'DSOL' once the 2 KiB block was cleared at power-on
CORE_LAYOUT       equ 0x04   ; u8  layout version written at init
CORE_EPOCH        equ 0x05   ; u8  bumped on soft reset (FrameCounter went back), a call gap >= CORE_GAP_FRAMES or
                             ;     GameTime going back (a save was loaded). Seen in the emulator: the pause menu (2 s or
                             ;     more), a soul-get or level-up message box and a long boss-intro freeze are call gaps
                             ;     too, so a new epoch does NOT always mean a reload: keep state that is still valid.
CORE_KILL         equ 0x06   ; u8  1 = global kill switch (debug): hooks are not called
CORE_INGAME       equ 0x07   ; u8  1 = GameState 4 and MenuState 1 this frame
CORE_STATUS       equ 0x08   ; u8  1 = initialised
CORE_RESERVED     equ 0x09   ; u8
CORE_HOOKMASK     equ 0x0A   ; u16 bit i = hook i was called this frame (RAM watch)
CORE_LASTFRAME    equ 0x0C   ; u32 FrameCounter at the previous dispatcher call
CORE_LASTTIME     equ 0x10   ; u32 GameTime at the previous in-game dispatcher call
CORE_LASTOVR      equ 0x14   ; u32 FrameCounter of the last SetInputOverride call (input-lock stamp)
CORE_PRNG         equ 0x18   ; u32 private xorshift state (never the game's RNG)
CORE_TICKS        equ 0x1C   ; u32 in-game frames seen by the dispatcher (heartbeat for tests)
CORE_CALLS        equ 0x20   ; u32 dispatcher calls (any state)
CORE_HOOKOFF      equ 0x24   ; u16 bit i = the dispatcher skips hook i (debug: the gym's B / mailbox toggle; bit 0, the
                             ;     gym itself, is never set). A skipped hook stays out of CORE_HOOKMASK. The enemy-speed
                             ;     wrapper (no frame hook) honours its reserved bit (DS_HOOK_ENEMYSPEED = 7) too.
CORE_GAP_FRAMES   equ 120
CORE_MAGIC_VALUE  equ 0x4C4F5344  ; 'DSOL'

; ---------------------------------------------------------------- boss context (DS_RAM_BOSSCTX, 0x40 bytes)
BC_LIST           equ 0x00   ; u32 room entity list the context was computed for (cache key)
BC_BOSSBIT        equ 0x04   ; u8  BossFlags bit index of the boss in this room, 0xFF = no boss
BC_BOSSID         equ 0x05   ; u8  enemy id of that boss (0xFF = none)
BC_GATES          equ 0x06   ; u8  BCG_* bits, recomputed every in-game frame
BC_EPOCH          equ 0x07   ; u8  core epoch when the room was scanned
BC_ARMED          equ 0x08   ; u16 consecutive frames with every gate open (BCG_ELIGIBLE), saturates at 0xFFFF
BC_ROOMFRAMES     equ 0x0A   ; u16 in-game frames since the room changed, saturates
BC_CURBOSS        equ 0x0C   ; u32 [0x02013220] "current boss" entity (set by the game at fight start)
BC_SCANFRAME      equ 0x10   ; u32 FrameCounter of the last room scan
BC_SIZE           equ 0x40

BCG_FIGHT         equ 0x01   ; GlobalFlags & 2 (boss fight armed)
BCG_DEFEATED      equ 0x02   ; the room's BossFlags bit is set
BCG_EVENT         equ 0x04   ; GlobalFlags & 0x201 (event running / input locked by an event)
BCG_FORCED        equ 0x08   ; SetInputOverride this frame or the previous one
BCG_ALIVE         equ 0x10   ; player HP > 0
BCG_JULIUS        equ 0x20   ; Julius mode
BCG_BOSSROOM      equ 0x40   ; this room holds a boss (BC_BOSSBIT != 0xFF)
BCG_ELIGIBLE      equ 0x80   ; BOSSROOM and FIGHT and ALIVE, and not DEFEATED / EVENT / FORCED / JULIUS

; ---------------------------------------------------------------- spawn records (DS_RAM_CORE_2, 4 x 12 bytes)
; ds_spawn(r0 = record) clears the record's per-visit uid bit (DiamondSoul uids 0x3C-0x3F only), calls Load_Entity
; and returns the new entity (found by uid and id in room slots 0x1B..0x48) or 0. Record layout = room entity
; record: s16 x, s16 y (room pixels), u8 uid, u8 type (1 = enemy), u8 id, u8 byte7, u16 varA, u16 varB.
SPAWN_REC_SIZE    equ 12
SPAWN_UID_RESERVED equ 0x3C  ; record at DS_RAM_CORE_2 + 0x00
SPAWN_UID_JULIUS  equ 0x3D   ; record at DS_RAM_CORE_2 + 0x0C
SPAWN_UID_DOUBLE  equ 0x3E   ; record at DS_RAM_CORE_2 + 0x18
SPAWN_UID_SWARM   equ 0x3F   ; record at DS_RAM_CORE_2 + 0x24

; ---------------------------------------------------------------- canary (DS_RAM_CORE_3, 16 bytes)
CANARY_WORD0      equ 0x554F5344  ; "DSOU"
CANARY_WORD1      equ 0x41432D4C  ; "L-CA"
CANARY_WORD2      equ 0x5952414E  ; "NARY"
CANARY_WORD3      equ 0x214B4F2D  ; "-OK!"

; ---------------------------------------------------------------- vanilla addresses used by the core (not in ds_vanilla.inc)
.definelabel DS_RoomEntityListPtr, 0x020003DC   ; u32 room entity list (set by LoadRoomEntities)
.definelabel DS_UidVisitBits,      0x020003D4   ; 8 bytes: per-visit "already spawned" bits by uid (Load_Entity)
.definelabel DS_CurrentBoss,       0x02013220   ; u32 boss entity of the running fight (FUN_08034498)
.definelabel DS_PauseFlags,        0x0200A074   ; bit 0 = entities frozen (the dispatcher is not called then)
.definelabel Load_Entity,          0x0800F1FD   ; r0 = 12-byte record -> r0 = 1 spawned / 0 refused
DS_GF_FIGHT       equ 0x002
DS_GF_EVENT       equ 0x201
DS_ROOM_SLOT_FIRST equ 0x1B
DS_ROOM_SLOT_COUNT equ 0x2E   ; slots 0x1B..0x48
DS_ENTITY_SIZE    equ 0x84
