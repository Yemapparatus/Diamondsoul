; dvd.asm - DiamondSoul "Spiral DVD Chaos" (armips v0.11.0, Thumb). Our own work.
; Design: docs/DIAMONDSOUL-DESIGN.md 3.4 (reading A, the user's decision), research docs/re/diamond/chaos.md 3.3;
; user guide: docs/DIAMONDSOUL.md "Spiral DVD Chaos". Engine side: src/engines/diamond/mods/chaosDvd.ts.
;
; Frame hook 5. In the Chaos core room (11:22, header 0x08522BDC) every phase-2 core (update 0x080A6ED5, enemy id
; 0x70) that is in its fight state (state 1) drifts diagonally at a constant speed and bounces off a box, like the
; DVD-player logo: when its centre leaves the box on one axis, it is put back on the edge and that axis reverses.
; The core never moves in vanilla (no velocity is ever applied to it, and its +0x48/+0x50 are the spike angle and
; angle step), so writing its screen position +0x40/+0x44 (16.16) is the only change. Fuse's Spiral Chaos constants
; (0x080A45A4/B4/460C/4662) are never touched: every spike is fired from wherever the core is at that moment.
; The camera does not scroll in 11:22 (seen in the emulator: scroll (0,48) whatever Soma does), so screen bounds are
; arena bounds.
;
; Double Chaos (Fuse chaos=Double: two stacked cores): each core has its own entry. Both start with the same
; direction from the same spot in the same frame, so they move together, one moving double emitter. DOF_MIRROR
; (test) gives the second core to start moving the mirrored X direction instead.
;
; A core in its intro (state 0: a new or restarted fight: reload, gym jump, soft reset) loses its entry; an entry
; whose slot no longer holds a phase-2 core is free again; a dying core (state 3) stays where it is. A pause keeps
; the direction (the core epoch, which also bumps after the pause menu, is not used to drop entries).
;
; Test builds (DOF_TEST): the gym mailbox command dvdSpeed stores a 16.16 speed at DS_RAM_GYM + 0x20; when it is not
; 0 it replaces the option-block speed (the bounce direction is kept).

.definelabel DVD_CoreUpdate,   0x080A6ED5   ; update of the phase-2 Chaos core (literal 0x080A44E0, stored at 0x080A4414)
DVD_CHAOS_ID      equ 0x70
DVD_GYM_SPEED     equ 0x20                  ; u32 in the gym RAM block (gym.asm GR_DVDSPEED)
DVD_FLASH_FRAMES  equ 8                     ; +0x2D damage-flash countdown (EntityUpdateDamageFlashing 0x0806AE54)

; ---------------------------------------------------------------- option block (dvd_opts, written by the engine)
DO_FLAGS   equ 0x00   ; u8  DOF_*
DO_DIR     equ 0x01   ; u8  start direction: bit 0 = left (x negative), bit 1 = up (y negative)
DO_RES02   equ 0x02   ; u16
DO_SPEED   equ 0x04   ; u32 16.16 px per frame on each axis
DO_LEFT    equ 0x08   ; u16 box for the core centre, screen pixels
DO_TOP     equ 0x0A   ; u16
DO_RIGHT   equ 0x0C   ; u16
DO_BOTTOM  equ 0x0E   ; u16
DO_ROOM    equ 0x10   ; u32 room header the hook runs in (0 = every room)
DO_SIZE    equ 0x14

DOF_ON     equ 0x01
DOF_SPIKES equ 0x02   ; move only during the spike attack (state 1, substates 1 wind-up and 2 spikes)
DOF_FLASH  equ 0x04   ; white flash on every bounce
DOF_MIRROR equ 0x08   ; Double Chaos: the second core starts with the mirrored X direction
DOF_TEST   equ 0x10   ; test build: the gym mailbox speed overrides DO_SPEED when it is not 0

; ---------------------------------------------------------------- RAM (DS_RAM_CHAOSDVD, 0x20 bytes)
DR_EPOCH   equ 0x00   ; u8  core epoch the entries belong to
DR_FLAGS   equ 0x01   ; u8  this frame: bit 0 a core moved, bit 1 a core bounced (for the emulator harness)
DR_BOUNCES equ 0x02   ; u16 bounces since power-on (harness)
DR_ENTRY0  equ 0x04   ; per core: u32 entity, s8 x direction (+1/-1), s8 y direction, u16 bounces of this core
DR_ENTRY1  equ 0x0C
DE_CORE    equ 0x00
DE_DX      equ 0x04
DE_DY      equ 0x05
DE_BOUNCES equ 0x06
DE_SIZE    equ 0x08
DR_SPEED   equ 0x14   ; u32 speed in use this frame
DR_MOVED   equ 0x18   ; u32 frames a core moved (harness)
DR_CORES   equ 0x1C   ; u8  phase-2 cores seen this frame

; ================================================================ module slot
.create OUT_DVD_CODE, DS_SLOT_CHAOSDVD
.area DS_SLOT_CHAOSDVD_SIZE

.align 4
dvd_opts:
  .fill DO_SIZE, 0
dvd_opts_end:

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
dvd_frame:
  push {r4-r7, lr}
  ldr  r6, =dvd_opts
  ldrb r0, [r6, DO_FLAGS]
  cmp  r0, 0
  beq  @@out
  ldr  r7, =DS_RAM_CHAOSDVD
  mov  r0, 0
  strb r0, [r7, DR_FLAGS]
  strb r0, [r7, DR_CORES]
  ; the core epoch is only recorded (for the harness): a new epoch also follows the pause menu, so dropping the
  ; entries there would turn the core back to its start direction after every pause. Entries validate themselves
  ; instead: a new or restarted fight passes the core's intro state 0 (forget), and an entry whose slot no longer
  ; holds a phase-2 core is free again (dvd_entry_free).
  ldrb r0, [r1, CORE_EPOCH]
  strb r0, [r7, DR_EPOCH]
  ldr  r0, [r6, DO_ROOM]
  cmp  r0, 0
  beq  @@anyroom
  ldr  r1, =CurrentRoomPtr
  ldr  r1, [r1]
  cmp  r0, r1
  bne  @@out
@@anyroom:
  ldr  r0, [r6, DO_SPEED]
  ldrb r1, [r6, DO_FLAGS]
  mov  r2, DOF_TEST
  tst  r1, r2
  beq  @@speed
  ldr  r1, =DS_RAM_GYM + DVD_GYM_SPEED
  ldr  r1, [r1]
  cmp  r1, 0
  beq  @@speed
  mov  r0, r1
@@speed:
  str  r0, [r7, DR_SPEED]
  ldr  r4, =RoomEntitySlot0             ; the core is a room entity (Load_Entity -> slots 0x1B..0x48)
  mov  r5, DS_ROOM_SLOT_COUNT
@@scan:
  ldr  r0, [r4]
  ldr  r1, =DVD_CoreUpdate
  cmp  r0, r1
  bne  @@next
  mov  r1, ENT_ENEMYID
  ldrb r0, [r4, r1]
  cmp  r0, DVD_CHAOS_ID
  bne  @@next
  mov  r0, r4
  bl   dvd_core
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
; r0 = phase-2 core; r6 = dvd_opts, r7 = DS_RAM_CHAOSDVD (kept). Clobbers r0-r3.
dvd_core:
  push {r4, r5, lr}
  mov  r4, r0
  ldrb r0, [r7, DR_CORES]
  add  r0, 1
  strb r0, [r7, DR_CORES]
  ldrb r0, [r4, ENT_STATE]
  cmp  r0, 0
  bne  @@notintro
  mov  r0, r4                           ; intro (a new or restarted fight): forget this core
  bl   dvd_forget
  b    @@ret
@@notintro:
  cmp  r0, 1
  bne  @@ret                            ; only the fight state (3 = dying: stays where it is)
  ldrb r0, [r6, DO_FLAGS]
  mov  r1, DOF_SPIKES
  tst  r0, r1
  beq  @@move
  ldrb r0, [r4, ENT_SUBSTATE]           ; FUN_080A4508 jump table 0x080A452C: 1 spike wind-up, 2 spikes
  sub  r0, 1
  cmp  r0, 1
  bhi  @@ret
@@move:
  mov  r0, r4
  bl   dvd_entry
  cmp  r0, 0
  beq  @@ret
  mov  r5, r0
  mov  r0, r4                           ; x axis
  add  r0, ENT_X
  mov  r1, r5
  add  r1, DE_DX
  ldrh r2, [r6, DO_LEFT]
  ldrh r3, [r6, DO_RIGHT]
  bl   dvd_axis
  push {r0}
  mov  r0, r4                           ; y axis
  add  r0, ENT_Y
  mov  r1, r5
  add  r1, DE_DY
  ldrh r2, [r6, DO_TOP]
  ldrh r3, [r6, DO_BOTTOM]
  bl   dvd_axis
  pop  {r1}
  orr  r0, r1                           ; r0 = 1 when either axis bounced
  ldrb r1, [r7, DR_FLAGS]
  mov  r2, 1
  orr  r1, r2
  strb r1, [r7, DR_FLAGS]
  ldr  r1, [r7, DR_MOVED]
  add  r1, 1
  str  r1, [r7, DR_MOVED]
  cmp  r0, 0
  beq  @@ret
  ldrb r1, [r7, DR_FLAGS]
  mov  r2, 2
  orr  r1, r2
  strb r1, [r7, DR_FLAGS]
  ldrh r1, [r7, DR_BOUNCES]
  add  r1, 1
  strh r1, [r7, DR_BOUNCES]
  ldrh r1, [r5, DE_BOUNCES]
  add  r1, 1
  strh r1, [r5, DE_BOUNCES]
  ldrb r0, [r6, DO_FLAGS]
  mov  r1, DOF_FLASH
  tst  r0, r1
  beq  @@ret
  mov  r0, r4
  add  r0, 0x2D
  mov  r1, DVD_FLASH_FRAMES
  strb r1, [r0]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0

; ---------------------------------------------------------------- one axis
; r0 = &position (s32 16.16), r1 = &direction (s8 +1/-1), r2 = low edge, r3 = high edge (pixels); r7 = RAM.
; Moves by DR_SPEED in the direction; outside [low, high] the position is put on the edge and, when it was moving
; outwards, the direction reverses. Returns r0 = 1 when it bounced.
dvd_axis:
  push {r4-r6, lr}
  mov  r6, r0
  ldr  r4, [r6]
  ldr  r5, [r7, DR_SPEED]
  mov  r0, 0
  ldrsb r0, [r1, r0]
  cmp  r0, 0
  bge  @@pos
  neg  r5, r5
@@pos:
  add  r4, r4, r5
  lsl  r2, r2, 16
  lsl  r3, r3, 16
  mov  r5, 0
  cmp  r4, r2
  bge  @@notlow
  mov  r4, r2
  cmp  r0, 0
  bge  @@store                          ; already moving inwards (started outside the box): no bounce
  mov  r0, 1
  strb r0, [r1]
  mov  r5, 1
  b    @@store
@@notlow:
  cmp  r4, r3
  ble  @@store
  mov  r4, r3
  cmp  r0, 0
  blt  @@store
  mov  r0, 0xFF                         ; -1
  strb r0, [r1]
  mov  r5, 1
@@store:
  str  r4, [r6]
  mov  r0, r5
  pop  {r4-r6}
  pop  {r1}
  bx   r1

; ---------------------------------------------------------------- per-core entries
; r0 = core -> r0 = its entry (made on first use with the start direction), 0 when both entries hold live cores.
; r6 = dvd_opts, r7 = RAM.
dvd_entry:
  push {r4, r5, lr}
  mov  r4, r0
  mov  r5, r7
  add  r5, DR_ENTRY0
  ldr  r0, [r5, DE_CORE]
  cmp  r0, r4
  beq  @@have
  ldr  r0, [r5, DE_SIZE + DE_CORE]
  cmp  r0, r4
  beq  @@have1
  mov  r0, r5                           ; a new core: the first free entry
  bl   dvd_entry_free
  cmp  r0, 0
  bne  @@make
  add  r5, DE_SIZE
  mov  r0, r5
  bl   dvd_entry_free
  cmp  r0, 0
  beq  @@none
@@make:
  str  r4, [r5, DE_CORE]
  mov  r0, 0
  strh r0, [r5, DE_BOUNCES]
  ldrb r2, [r6, DO_DIR]
  mov  r0, 1                            ; x: bit 0 = left
  lsr  r1, r2, 1
  bcc  @@xdir
  neg  r0, r0
@@xdir:
  ldrb r1, [r6, DO_FLAGS]               ; mirror (test): when the other entry holds a live core, flip x
  mov  r3, DOF_MIRROR
  tst  r1, r3
  beq  @@xset
  push {r0, r2}
  mov  r0, r7
  add  r0, DR_ENTRY0
  cmp  r0, r5
  bne  @@other
  add  r0, DE_SIZE
@@other:
  bl   dvd_entry_free
  mov  r3, r0
  pop  {r0, r2}
  cmp  r3, 0
  bne  @@xset
  neg  r0, r0
@@xset:
  strb r0, [r5, DE_DX]
  mov  r0, 1                            ; y: bit 1 = up
  lsr  r1, r2, 2
  bcc  @@yset
  neg  r0, r0
@@yset:
  strb r0, [r5, DE_DY]
  b    @@have
@@have1:
  add  r5, DE_SIZE
@@have:
  mov  r0, r5
  b    @@ret
@@none:
  mov  r0, 0
@@ret:
  pop  {r4, r5}
  pop  {r1}
  bx   r1

; r0 = entry -> r0 = 1 when it is unused or its slot no longer holds a phase-2 core. Clobbers r1, r2.
dvd_entry_free:
  ldr  r1, [r0, DE_CORE]
  cmp  r1, 0
  beq  @@yes
  ldr  r1, [r1]
  ldr  r2, =DVD_CoreUpdate
  cmp  r1, r2
  bne  @@yes
  mov  r0, 0
  bx   lr
@@yes:
  mov  r0, 1
  bx   lr
  .pool

; r0 = core: drop its entry. r7 = RAM. Clobbers r1-r3.
dvd_forget:
  mov  r3, 0
  ldr  r1, [r7, DR_ENTRY0 + DE_CORE]
  cmp  r1, r0
  bne  @@e1
  str  r3, [r7, DR_ENTRY0 + DE_CORE]
@@e1:
  ldr  r1, [r7, DR_ENTRY1 + DE_CORE]
  cmp  r1, r0
  bne  @@done
  str  r3, [r7, DR_ENTRY1 + DE_CORE]
@@done:
  bx   lr

dvd_end:
.endarea
.close
