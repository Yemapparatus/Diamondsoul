; desperation.asm - DiamondSoul "Desperation snake" (armips v0.11.0, Thumb). Our own work; the idea is fusecv's
; (a second bone snake once the Chaos core is below 500 HP). His relink patch was never available; this calls only
; the game's own BoneDragonCreate. Design: docs/DIAMONDSOUL-DESIGN.md 3.3, research docs/re/diamond/chaos.md 4;
; user guide: docs/DIAMONDSOUL.md "Desperation snake". Engine side: src/engines/diamond/mods/chaosDesperation.ts.
;
; Frame hook 8. In the Chaos core room (11:22, header 0x08522BDC), for every phase-2 core (update 0x080A6ED5, enemy
; id 0x70) in its fight state (state 1) with 0 < HP < threshold: count the live bone-snake heads attached to it
; (particle slots, update 0x080A5A7D, parent +0x10 = the core, state != 10 dying). Below DP_HEADS (the vanilla snake
; + the extra snakes) it spawns one more with BoneDragonCreate(core, dx, dy) 0x080A57BD, after an all-or-nothing
; check of what that call needs (BoneDragonCreate leaks its heap block when it fails half way, chaos.md 1.5):
;   1 particle slot (head), 8 free slots in the range GetRoomEntitySlot uses (segments), a free work-heap block of at
;   least 182 words (FUN_0806C2CC first fit: size >= n + 2, n = 180), 2 free OAM affine matrices (head, tail).
; The head count is the "already spawned" marker: every snake whose parent is the core dies with it, so nothing has
; to be remembered per fight, and retries, reloads and Double Chaos cannot get out of step. Two extra snakes are
; spawned DP_GAP frames apart so they do not start on top of each other. Optional cue: PlaySound(DP_SOUND).
;
; v2 (DPF_STATIC, test option for Double Chaos: two cores and two snakes leave 127 free heap words, chaos.md 4.4):
; the engine also redirects the heap call inside BoneDragonCreate (0x080A57F4, bl 0x0806C2CC) through the French-text
; trampoline 0x081075B0 to desp_heap_alloc. It calls the vanilla allocator first; only when that fails while our own
; spawn is running (DR_ARMED) does it hand out a static 720-byte block in DiamondSoul RAM (DS_RAM_CHAOSDESPERATION_1:
; u16 used, u16 size, 180 words), zeroed like the vanilla allocator does. The head's free call (FUN_0806C250) only
; clears the u16 before the block and then tidies the real heap, so it frees our block too. desp_static_reclaim hands
; the block back when no snake head holds it any more (a head deleted without its death path, e.g. a game over).

.definelabel DSP_BoneDragonCreate, 0x080A57BD   ; r0 parent core, r1 dx (16.16), r2 dy (16.16), r3 unused
.definelabel DSP_CoreUpdate,       0x080A6ED5   ; update of the phase-2 Chaos core
.definelabel DSP_HeadUpdate,       0x080A5A7D   ; update of a bone-snake head (BoneDragonUpdate)
.definelabel DSP_HeapAlloc,        0x0806C2CD   ; r0 words -> r0 block (zeroed) or 0; first fit, size >= n + 2
.definelabel DSP_RoomAltFlag,      0x0200008E   ; u8, & 0x40: GetRoomEntitySlot uses slots 0xD0..0xDF
.definelabel DSP_WorkHeap,         0x020143F4   ; 512-word work heap: per block u16 used, u16 size (words), data
.definelabel DSP_AffineStart,      0x03001A06   ; u16 first matrix of the entity range (0x030019D8 + 0x2E)
.definelabel DSP_AffineCount,      0x03001A08   ; u16 number of matrices in it (0x030019D8 + 0x30)
.definelabel DSP_AffineMask,       0x03001A0C   ; u32 allocated-matrix bits (0x030019D8 + 0x34)
.definelabel DSP_AltSlot0,         0x02007024   ; entity slot 0xD0
DSP_CHAOS_ID      equ 0x70
DSP_PART_SLOTS    equ 135                       ; particle slots 0x49..0xCF
DSP_ALT_SLOTS     equ 16                        ; 0xD0..0xDF
DSP_SEGMENTS      equ 8                         ; room slots one snake needs
DSP_MATRICES      equ 2                         ; affine matrices one snake needs
DSP_HEAD_DYING    equ 10                        ; head state 10 = dying (0x080A6110)
DSP_SNAKE_WORDS   equ 180                       ; BoneDragonCreate: FUN_0806C2CC(180) at 0x080A57F4
DSP_HEAP_LAST     equ 0x1FE                     ; FUN_0806C2CC walks block indexes 0..0x1FE
DSP_STATIC_WORDS  equ 180                       ; static block data size (DS_RAM_CHAOSDESPERATION_1 = 4 + 720 bytes)

; ---------------------------------------------------------------- option block (desp_opts, written by the engine)
DP_FLAGS   equ 0x00   ; u8  DPF_*
DP_HEADS   equ 0x01   ; u8  heads wanted per core below the threshold (1 vanilla + the extra snakes)
DP_THRESH  equ 0x02   ; u16 core HP threshold (the core always starts at 3000)
DP_SOUND   equ 0x04   ; u16 PlaySound id when a snake spawns (0 = none)
DP_GAP     equ 0x06   ; u16 frames between two spawns
DP_DX      equ 0x08   ; s16 spawn offset from the core, pixels
DP_DY      equ 0x0A   ; s16
DP_ROOM    equ 0x0C   ; u32 room header the hook runs in (0 = every room)
DP_SIZE    equ 0x10

DPF_ON     equ 0x01
DPF_STATIC equ 0x02   ; v2: the heap call goes through desp_heap_alloc (the engine wrote the site and trampoline)

; ---------------------------------------------------------------- RAM (DS_RAM_CHAOSDESPERATION, 0x20 bytes)
DR_EPOCH    equ 0x00  ; u8  core epoch
DR_LAST     equ 0x01  ; u8  result of the last check: 0 nothing to do, 1 spawned, 2 no particle slot, 3 no room
                      ;     slots, 4 no heap block, 5 no affine matrices, 6 waiting for the gap
DR_SPAWNS   equ 0x02  ; u8  spawns since power-on (harness)
DR_ARMED    equ 0x03  ; u8  1 while our BoneDragonCreate call runs (desp_heap_alloc)
DR_LASTF    equ 0x04  ; u32 FrameCounter of the last spawn (0 = none in this epoch)
DR_HEAPMAX  equ 0x08  ; u16 largest free heap block (words) at the last check
DR_FREEAFF  equ 0x0A  ; u8  free affine matrices at the last check
DR_FREEPART equ 0x0B  ; u8  free particle slots at the last check
DR_FREEROOM equ 0x0C  ; u8  free room slots at the last check
DR_HEADS    equ 0x0D  ; u8  heads attached to the last core below the threshold
DR_STATIC   equ 0x0E  ; u16 v2: times the static block was handed out
DR_CORE     equ 0x10  ; u32 last core below the threshold
DR_HP       equ 0x14  ; s16 its HP

; ================================================================ vanilla site (v2 only) and its trampoline
.create OUT_EXPECT_SNAKEHEAPCALL, DS_SITE_SNAKEHEAPCALL
  bl   0x0806C2CC                       ; BoneDragonCreate: the head's 180-word history buffer
.close

.create OUT_DESP_HEAPCALL, DS_SITE_SNAKEHEAPCALL
  bl   DS_TRAMP_SNAKEHEAP
.close

.create OUT_DESP_TRAMP, DS_TRAMP_SNAKEHEAP
  ldr  r3, [r15, 0]                     ; r3 is free here (BoneDragonCreate never reads r3 before writing it)
  bx   r3
  .word desp_heap_alloc | 1
.close

; ================================================================ module slot
.create OUT_DESP_CODE, DS_SLOT_CHAOSDESPERATION
.area DS_SLOT_CHAOSDESPERATION_SIZE

.align 4
desp_opts:
  .fill DP_SIZE, 0
desp_opts_end:

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
desp_frame:
  push {r4-r7, lr}
  ldr  r6, =desp_opts
  ldrb r0, [r6, DP_FLAGS]
  cmp  r0, 0
  beq  @@out
  ldr  r7, =DS_RAM_CHAOSDESPERATION
  ldrb r0, [r1, CORE_EPOCH]             ; a new epoch (reload, gym jump, soft reset): no gap pending
  ldrb r2, [r7, DR_EPOCH]
  cmp  r0, r2
  beq  @@epochok
  strb r0, [r7, DR_EPOCH]
  mov  r0, 0
  str  r0, [r7, DR_LASTF]
@@epochok:
  ldrb r0, [r6, DP_FLAGS]
  mov  r1, DPF_STATIC
  tst  r0, r1
  beq  @@nostatic
  bl   desp_static_reclaim
@@nostatic:
  ldr  r0, [r6, DP_ROOM]
  cmp  r0, 0
  beq  @@anyroom
  ldr  r1, =CurrentRoomPtr
  ldr  r1, [r1]
  cmp  r0, r1
  bne  @@out
@@anyroom:
  ldr  r4, =RoomEntitySlot0             ; the core is a room entity (Load_Entity -> slots 0x1B..0x48)
  mov  r5, DS_ROOM_SLOT_COUNT
@@scan:
  ldr  r0, [r4]
  ldr  r1, =DSP_CoreUpdate
  cmp  r0, r1
  bne  @@next
  mov  r1, ENT_ENEMYID
  ldrb r0, [r4, r1]
  cmp  r0, DSP_CHAOS_ID
  bne  @@next
  mov  r0, r4
  bl   desp_core
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@scan
@@out:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- one core
; r0 = phase-2 core; r6 = desp_opts, r7 = RAM (kept). Clobbers r0-r3.
desp_core:
  push {r4, r5, lr}
  mov  r4, r0
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 1
  bne  @@ret                            ; intro (0) or dying (3): never
  mov  r0, ENT_HP
  ldrsh r0, [r4, r0]
  cmp  r0, 0
  ble  @@ret                            ; dead: never
  ldrh r1, [r6, DP_THRESH]
  cmp  r0, r1
  bge  @@ret
  str  r4, [r7, DR_CORE]
  strh r0, [r7, DR_HP]
  mov  r0, r4
  bl   desp_count_heads
  strb r0, [r7, DR_HEADS]
  ldrb r1, [r6, DP_HEADS]
  cmp  r0, r1
  bge  @@done                           ; every snake is there
  ldr  r0, [r7, DR_LASTF]               ; the gap since the previous spawn
  cmp  r0, 0
  beq  @@gapok
  ldr  r1, =FrameCounter
  ldr  r1, [r1]
  sub  r1, r1, r0
  ldrh r2, [r6, DP_GAP]
  cmp  r1, r2
  bcs  @@gapok
  mov  r0, 6
  b    @@result
@@gapok:
  bl   desp_resources                   ; r0 = 0 when one BoneDragonCreate call cannot fail, else the reason
  cmp  r0, 0
  bne  @@result                         ; try again next frame
  ldrh r0, [r6, DP_SOUND]
  cmp  r0, 0
  beq  @@spawn
  ldr  r1, =PlaySound
  bl   ds_call_r1
@@spawn:
  mov  r0, 1
  strb r0, [r7, DR_ARMED]
  mov  r0, DP_DX
  ldrsh r1, [r6, r0]
  lsl  r1, r1, 16
  mov  r0, DP_DY
  ldrsh r2, [r6, r0]
  lsl  r2, r2, 16
  mov  r0, r4
  mov  r3, 0
  ldr  r5, =DSP_BoneDragonCreate
  mov  r12, r5
  bl   desp_call_ip
  mov  r0, 0
  strb r0, [r7, DR_ARMED]
  ldrb r0, [r7, DR_SPAWNS]
  add  r0, 1
  strb r0, [r7, DR_SPAWNS]
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  cmp  r0, 0
  bne  @@stamp
  add  r0, 1
@@stamp:
  str  r0, [r7, DR_LASTF]
  mov  r0, 1
  b    @@result
@@done:
  mov  r0, 0
@@result:
  strb r0, [r7, DR_LAST]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0

desp_call_ip:
  bx   r12
  .pool

; r0 = core -> r0 = live heads attached to it (particle slots: update BoneDragonUpdate, parent +0x10 = core,
; state != dying). Clobbers r1-r3.
desp_count_heads:
  push {r4, r5, lr}
  mov  r2, r0
  ldr  r4, =ParticleSlot0
  mov  r5, DSP_PART_SLOTS
  mov  r0, 0
  ldr  r3, =DSP_HeadUpdate
@@loop:
  ldr  r1, [r4]
  cmp  r1, r3
  bne  @@next
  ldr  r1, [r4, 0x10]
  cmp  r1, r2
  bne  @@next
  ldrb r1, [r4, ENT_STATE]
  cmp  r1, DSP_HEAD_DYING
  beq  @@next
  add  r0, 1
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
  pop  {r4, r5}
  pop  {r1}
  bx   r1
  .pool

; -> r0 = 0 when one BoneDragonCreate call cannot fail, else 2 (particle slot), 3 (room slots), 4 (heap) or
; 5 (matrices). Records the free counts in RAM for the harness. r6 = desp_opts, r7 = RAM. Clobbers r0-r3.
desp_resources:
  push {r4, r5, lr}
  ldr  r4, =ParticleSlot0
  mov  r5, DSP_PART_SLOTS
  bl   desp_count_free
  strb r0, [r7, DR_FREEPART]
  cmp  r0, 1
  bcs  @@part
  mov  r0, 2
  b    @@ret
@@part:
  ldr  r0, =DSP_RoomAltFlag             ; the range GetRoomEntitySlot 0x0806DFF8 will use
  ldrb r0, [r0]
  mov  r1, 0x40
  tst  r0, r1
  bne  @@alt
  ldr  r4, =RoomEntitySlot0
  mov  r5, DS_ROOM_SLOT_COUNT
  b    @@count
@@alt:
  ldr  r4, =DSP_AltSlot0
  mov  r5, DSP_ALT_SLOTS
@@count:
  bl   desp_count_free
  strb r0, [r7, DR_FREEROOM]
  cmp  r0, DSP_SEGMENTS
  bcs  @@room
  mov  r0, 3
  b    @@ret
@@room:
  bl   desp_heap_largest
  strh r0, [r7, DR_HEAPMAX]
  cmp  r0, DSP_SNAKE_WORDS + 2
  bcs  @@heap
  ldrb r0, [r6, DP_FLAGS]               ; v2: the static block can take this snake when it is free
  mov  r1, DPF_STATIC
  tst  r0, r1
  beq  @@noheap
  ldr  r0, =DS_RAM_CHAOSDESPERATION_1
  ldrh r0, [r0]
  cmp  r0, 0
  beq  @@heap
@@noheap:
  mov  r0, 4
  b    @@ret
@@heap:
  ldr  r0, =DSP_AffineStart             ; FUN_0803E654(1) searches [start, start + count), bits of the mask
  ldrh r4, [r0]
  ldr  r0, =DSP_AffineCount
  ldrh r5, [r0]
  add  r5, r4, r5
  cmp  r5, 32
  bls  @@affend
  mov  r5, 32
@@affend:
  ldr  r0, =DSP_AffineMask
  ldr  r3, [r0]
  mov  r0, 0
@@aff:
  cmp  r4, r5
  bcs  @@affdone
  mov  r1, r3
  lsr  r1, r4
  lsr  r1, r1, 1                        ; carry = bit r4
  bcs  @@affnext
  add  r0, 1
@@affnext:
  add  r4, 1
  b    @@aff
@@affdone:
  strb r0, [r7, DR_FREEAFF]
  cmp  r0, DSP_MATRICES
  bcs  @@ok
  mov  r0, 5
  b    @@ret
@@ok:
  mov  r0, 0
@@ret:
  pop  {r4, r5}
  pop  {r1}
  bx   r1
  .pool

; r4 = first slot, r5 = count -> r0 = free slots (update == 0). Clobbers r1, r4, r5.
desp_count_free:
  mov  r0, 0
@@loop:
  ldr  r1, [r4]
  cmp  r1, 0
  bne  @@next
  add  r0, 1
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
  bx   lr

; -> r0 = size (words) of the largest free work-heap block, walking it like FUN_0806C2CC. Clobbers r1-r3.
desp_heap_largest:
  push {r4, lr}
  ldr  r1, =DSP_WorkHeap
  mov  r2, 0                            ; block index
  mov  r0, 0                            ; largest free size
  ldr  r4, =DSP_HEAP_LAST
@@loop:
  ldrh r3, [r1, 2]                      ; size
  ldrh r1, [r1]                         ; used marker (r1 reloaded below)
  cmp  r1, 0
  bne  @@used
  cmp  r3, r0
  bls  @@used
  mov  r0, r3
@@used:
  add  r3, 1
  add  r2, r2, r3
  cmp  r2, r4
  bhi  @@done
  lsl  r1, r2, 2
  ldr  r3, =DSP_WorkHeap
  add  r1, r1, r3
  b    @@loop
@@done:
  pop  {r4}
  pop  {r1}
  bx   r1
  .pool

; ---------------------------------------------------------------- v2: static heap block
; Reached from BoneDragonCreate's heap call (0x080A57F4) through the trampoline, with r0 = words and lr = its return
; address. Returns r0 = block (zeroed) or 0, like FUN_0806C2CC. Preserves r4-r7.
desp_heap_alloc:
  push {r4, lr}
  mov  r4, r0
  ldr  r1, =DSP_HeapAlloc
  bl   ds_call_r1                       ; the vanilla allocator first
  cmp  r0, 0
  bne  @@ret
  ldr  r1, =DS_RAM_CHAOSDESPERATION
  ldrb r2, [r1, DR_ARMED]
  cmp  r2, 0
  beq  @@ret                            ; a vanilla snake: vanilla behaviour (r0 = 0)
  ldr  r3, =DS_RAM_CHAOSDESPERATION_1
  ldrh r2, [r3]
  cmp  r2, 0
  bne  @@ret0                           ; the static block is in use
  cmp  r4, DSP_STATIC_WORDS
  bhi  @@ret0
  mov  r2, 1
  strh r2, [r3]                         ; used
  strh r4, [r3, 2]                      ; size
  ldrh r2, [r1, DR_STATIC]
  add  r2, 1
  strh r2, [r1, DR_STATIC]
  add  r3, 4
  mov  r0, r3
  mov  r1, 0
@@zero:
  cmp  r4, 0
  beq  @@ret
  str  r1, [r3]
  add  r3, 4
  sub  r4, 1
  b    @@zero
@@ret0:
  mov  r0, 0
@@ret:
  pop  {r4}
  pop  {r1}
  bx   r1
  .pool

; Hands the static block back when it is marked used but no live snake head holds it (+0x24 = its data). r7 = RAM.
; Clobbers r0-r3.
desp_static_reclaim:
  push {r4, r5, lr}
  ldr  r3, =DS_RAM_CHAOSDESPERATION_1
  ldrh r0, [r3]
  cmp  r0, 0
  beq  @@ret
  add  r2, r3, 4
  ldr  r4, =ParticleSlot0
  mov  r5, DSP_PART_SLOTS
  ldr  r1, =DSP_HeadUpdate
@@loop:
  ldr  r0, [r4]
  cmp  r0, r1
  bne  @@next
  ldr  r0, [r4, 0x24]
  cmp  r0, r2
  beq  @@ret                            ; still in use
@@next:
  add  r4, DS_ENTITY_SIZE
  sub  r5, 1
  bne  @@loop
  mov  r0, 0
  strh r0, [r3]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

desp_end:
.endarea
.close
