; weapon_kill.asm - DiamondSoul "New weapon at every boss kill" and "New armor at every boss kill" (armips v0.11.0,
; Thumb). Our own work.
; Design: docs/DIAMONDSOUL-DESIGN.md 3.5, research docs/re/diamond/stats-and-weapons.md part B (prototype
; tools/re/diamond/proto/weapon_kill.asm); user guide: docs/DIAMONDSOUL.md "New weapon at every boss kill" and "New
; armor at every boss kill". Engine side: src/engines/diamond/mods/weaponPerKill.ts (rolls the weapon tables, writes
; wk_opts, re-points the QoL literal) and mods/armorPerKill.ts (the armor tables, ak_opts).
;
; Two consumers share one frame hook (6) and its kill detection (since 2026-10-24): the weapon (wk_opts, RAM block
; DS_RAM_WEAPONPERKILL) and the body armor (ak_opts, RAM block DS_RAM_WEAPONPERKILL_1). Each has its own switch: a
; consumer whose option block is all zero (its mod off) has no mask, takes no kill and grants nothing. The kill state
; (handled flags, stamps, epoch, fakeKill counter, the starting-gear copy, the resync / adopt counters, the frames since
; the last popup) lives in the weapon's block only; the per-consumer fields (pending kills, kill number, last grant,
; popup, harness counters) sit at the same offsets in both blocks. With the armor off the weapon runs exactly as before.
;
; Frame hook 6. Every in-game frame it compares the boss-defeat flags (BossFlags 0x0200037E, masked to the bosses
; either consumer counts) with the set it has already handled. A new bit is a boss kill: Create_BossOrb sets it for the
; eight pre-Graham bosses (0x080D6F6A, before its epilogue where the CopperSoul QoL gear reset runs), the Julius and
; Graham defeat scripts for those two. The hook runs before the room entities, so it sees the bit the frame after the
; kill, always after the QoL reset. Each consumer takes the kill when the bit is one of its counted bosses. The grant
; waits for a safe frame (no weapon swing, no forced input or event, Soma alive, not Julius mode), then equips the item
; chosen for this kill with the game's own EquipInitialItems (it recomputes the stats and refreshes the yellow soul;
; slot 2 = weapon, 0 = body armor) and optionally gives ownership, shows the name like a pickup and plays the
; item-pickup sound. On one safe frame the weapon grants first, then the armor (one each). Xanthus's "attack shuffle"
; (Aria of Sorrow Reprise) showed the safe moment to swap (no weapon entity at 0x0201311C); the code is ours.
;
; Which item: mode 0 = kill table [k mod 12], k = WR_NEXTK, the consumer's kill number: a resync (power-on, soft
; reset, load) sets it to the number of its counted bosses down, every grant to its own k + 1. In a normal game it
; equals the number of counted bosses down that are not waiting for a grant, so the item depends only on the number of
; kills (the same after a reload, whatever the route). Flag edits without a reload never move it: the DEBUG gym's "go"
; sets BossFlags to the target's stage mask (early bosses 0, mid 0x9C00, late 0x9C72), and kills through the gym once
; repeated the same entry (the user's play-test of 2026-10-20: the first weapon at each of the four early bosses) or,
; counting the stage's bits, skipped entries and ran past the table (the round-2 verifier: no weapon at the 11th and
; 12th entry, and a QoL reset to a weapon never received); now the n-th kill since the last resync is the n-th entry.
; The engine fills all 12 entries (a normal game uses the first 8 to 10); past the 12th the table starts again (only
; gym testers get there). Mode 1 (the default of both mods since 2026-10-24) = per boss (BossFlags bit index); mode 2
; (test) = a roll from the pool with the core's private PRNG at the moment of the kill (the game's RNG is never
; touched; both consumers draw from that one PRNG, the weapon first, so in this test mode the armor on changes the
; weapon's rolls). 0xFF in a table = keep the current item.
;
; The name popup (WOF_TEXT) goes through the game's DisplayPickup, which drops the message while GlobalFlags &
; 0x3000200 (set around a boss's death fade, e.g. Death's white fade and Headhunter's; the round-2 verifier saw the
; popup missing after 2 of 2 Death kills). The grant itself does not wait for it: the name (and the pickup sound with
; it) waits in WR_POPUP and is shown on the first frame the game accepts messages again (at most WK_POPUP_MAX_WAIT
; frames; a newer grant or a resync replaces it). The game keeps one HUD message: a second request replaces the box at
; once (DisplayPickupText 0x0800E0E8 redraws it and sets its timer 0x02000422 to 240 frames). So the armor's name also
; waits while the weapon's is still to come and until WK_POPUP_GAP frames after the last name or pickup sound this
; module gave: the weapon's name stays readable, then the armor's replaces it (each with its own pickup sound). The
; armor's sound without its name waits the same way (a sound-only entry in WR_POPUP), so two pickup sounds never play
; in one frame; the weapon's sound without its name plays at once, as before.
;
; Loads and resets (DiamondSoul RAM is not saved): full resync (adopt the flags as handled, drop pending grants,
; WR_NEXTK := counted bosses down, per consumer) on power-on (magic missing), FrameCounter going back (soft reset),
; GameTime going back or jumping ahead by more than 2 x frames + 60 (a save was loaded). A core epoch bump while the
; hook ran in the previous frames (fewer than CORE_GAP_FRAMES since the last call: the gym edited BossFlags) and more
; than one new bit at once (a flag edit or a load that was not caught) adopt the flags without a grant and keep every
; pending kill, also one whose bit the edit cleared (a gym teleport right after a kill still gets that kill's item). An
; epoch bump after a long gap (pause, entity freeze) changes nothing: a kill just before the pause is still granted.
;
; Mirror (WOF_MIRROR): every frame the module keeps a RAM copy of the Init_Player starting-gear immediates (+0 weapon,
; +8 armor, +0x10 accessory, the layout the QoL gear reset reads with ldrb r1,[r4,#0/#8/#16]): for a consumer that is
; on with WOF_MIRROR, mode 0: kill table [(E - 1) mod 12], E = WR_NEXTK + pending kills (the latest kill's item: the
; last grant, or the one about to come; a gym "go" never changes it, so the reset never hands out an item the player
; did not get); modes 1/2, or an empty entry (0xFF): the last grant since the last resync (a resync in modes 1/2
; takes the item Soma has on when it is one the consumer gives for a counted boss already down, mode 1, or a pool
; member, mode 2: wk_resync_last), else the ROM starter; for a consumer that is off or without WOF_MIRROR,
; and for the accessory: the ROM's starter. The engine re-points the QoL
; routine's literal 0x08014576 to it (one owner: the first applied mod with its mirror on), so every later QoL reset
; returns to the current DiamondSoul weapon and armor. The gaps inside the copy hold the module's other bytes (the QoL
; routine reads only those three).
;
; Test builds (WOF_TEST on either consumer): the gym mailbox command fakeKill increments a counter at DS_RAM_GYM + 0x24;
; each increment grants every consumer's next item without touching BossFlags (mode 0: the same rule as a kill, so the
; next index; mode 1: the next counted boss not down yet, skipping the ones earlier fake kills used; mode 2: a roll).

; ---------------------------------------------------------------- vanilla addresses not in ds_vanilla.inc
.definelabel WK_WeaponEntity,     0x0201311C   ; u32, non-zero while a weapon swing exists (UseWeapon 0x080197FA)
.definelabel WK_DisplayPickup,    0x0800EF99   ; r0 = string id: HUD pickup message (dropped while GlobalFlags & 0x3000200)
.definelabel WK_WeaponTable,      0x08505D3C   ; 59 x 28 B, +0 u16 global item id
.definelabel WK_ArmorTable,       0x085063B0   ; 45 x 20 B (ids 0-24 body armor, 25-44 accessories), +0 u16 global item id
.definelabel WK_ItemStringTable,  0x08506734   ; u16 string id per global item id (weapon w -> 123 + w, armor a -> 182 + a)
.definelabel WK_StartWeaponImm,   0x08014576   ; Init_Player: movs r1,#<starting weapon> (Fuse startweap writes it)
.definelabel WK_StartArmorImm,    0x0801457E   ; movs r1,#<starting armor> (Fuse startarm writes it)
.definelabel WK_StartAccImm,      0x08014586   ; movs r1,#<starting accessory> (0xFF = none)
WK_WEAPON_COUNT    equ 59
WK_WEAPON_REC_SIZE equ 28
WK_ARMOR_COUNT     equ 25                      ; body armor only (EquipInitialItems slot 0)
WK_ARMOR_REC_SIZE  equ 20
WK_GYM_FAKEKILL    equ 0x24                    ; u8 in the gym RAM block (gym.asm GR_FAKEKILL, mailbox fakeKill)
WK_MAGIC_VALUE     equ 0x5344574B              ; 'KWDS'
WK_GF_NOMSG        equ 0x3000200               ; GlobalFlags bits that make DisplayPickup drop the message
WK_POPUP_MAX_WAIT  equ 600                     ; frames a name popup may wait for them to clear (then it is dropped)
WK_POPUP_GAP       equ 120                     ; frames the armor's name waits after the last name shown (the game shows one 240)

; ---------------------------------------------------------------- option blocks (wk_opts weapon, ak_opts armor; the engine)
WO_FLAGS   equ 0x00   ; u8  WOF_*
WO_MODE    equ 0x01   ; u8  WKM_*
WO_NPOOL   equ 0x02   ; u8  entries in WO_POOL (mode 2)
WO_RES03   equ 0x03   ; u8  0 (the consumer's kind is the block it is: wk_kind)
WO_MASK    equ 0x04   ; u16 BossFlags bits that count as boss kills (0x9C77; 0x9C73 without Julius)
WO_SOUND   equ 0x06   ; u16 PlaySound id for WOF_SOUND (0 = none)
WO_KILL    equ 0x08   ; u8[12] item for the 1st..12th counted kill (0xFF = keep)
WO_BOSS    equ 0x14   ; u8[16] item per BossFlags bit index (mode 1)
WO_POOL    equ 0x24   ; u8[60] item ids (mode 2)
WO_SIZE    equ 0x60
WK_KILL_SLOTS equ 12
WK_BOSS_SLOTS equ 16
WK_POOL_SLOTS equ 60

WOF_ON     equ 0x01
WOF_OWN    equ 0x02   ; owned count := max(1, count), like Init_Player does for the starting weapon and armor
WOF_TEXT   equ 0x04   ; show the item's name as a pickup message
WOF_SOUND  equ 0x08   ; play WO_SOUND
WOF_MIRROR equ 0x10   ; keep the consumer's byte of the starting-gear copy for the re-pointed QoL gear reset
WOF_TEST   equ 0x20   ; test build: consume the gym's fakeKill counter

WKM_KILL   equ 0
WKM_BOSS   equ 1
WKM_ROLL   equ 2

; ---------------------------------------------------------------- consumer kinds (wk_kinds, one entry per consumer)
WK_KIND_COUNT  equ 0x00  ; u8  ids 0 .. count - 1 are items of this kind (weapons 59, body armor 25)
WK_KIND_SLOT   equ 0x01  ; u8  EquipInitialItems slot (2 weapon, 0 armor)
WK_KIND_RECSZ  equ 0x02  ; u8  record size of its item table
WK_KIND_MIRROR equ 0x03  ; u8  its byte in the starting-gear copy (+0 weapon, +8 armor)
WK_KIND_TABLE  equ 0x04  ; u32 item table (+0 u16 global item id)
WK_KIND_OWNED  equ 0x08  ; u32 owned-count bytes, one per id
WK_KIND_START  equ 0x0C  ; u32 Init_Player's immediate of the starting item
WK_KIND_EQUIP  equ 0x10  ; u32 the equipped item's byte (EquippedWeapon / EquippedArmor; read at a resync)
WK_KIND_SIZE   equ 0x14

; ---------------------------------------------------------------- RAM (DS_RAM_WEAPONPERKILL and _1, 0x28 bytes each)
; s = shared (the weapon's block only), c = per consumer (the same offset in both blocks)
WR_MAGIC    equ 0x00  ; s u32 WK_MAGIC_VALUE once initialised
WR_DONE     equ 0x04  ; s u16 masked BossFlags already handled (both consumers' masks)
WR_PENDING  equ 0x06  ; c u16 kills waiting for a safe frame
WR_LASTFC   equ 0x08  ; s u32 FrameCounter at the previous call
WR_LASTT    equ 0x0C  ; s u32 GameTime at the previous call
WR_LASTID   equ 0x10  ; c u8  last item granted (0xFF = none; a resync in modes 1/2 may set the item worn)
WR_GRANTS   equ 0x11  ; c u8  grants since power-on (harness)
WR_EPOCH    equ 0x12  ; s u8  core epoch seen at the previous call
WR_FAKESEEN equ 0x13  ; s u8  gym fakeKill counter seen
WR_MIRROR   equ 0x14  ; s u8[0x11] starting-gear copy: +0 weapon, +8 armor, +0x10 accessory (read by the QoL reset)
WR_FAKEPEND equ 0x15  ; c u8  fake kills waiting            (in a gap of the copy)
WR_FAKES    equ 0x16  ; c u8  fake kills granted since the last resync
WR_LASTK    equ 0x17  ; c u8  table index of the last grant (kill index, boss bit or pool index)
WR_RESYNCS  equ 0x18  ; s u8  full resyncs (power-on, soft reset, load)  (harness)
WR_ADOPTS   equ 0x19  ; s u8  flag changes adopted without a grant       (harness)
WR_WAIT     equ 0x1A  ; c u16 frames the waiting grant has waited for a safe frame (harness)
                      ;   0x1C = WR_MIRROR + 8 (armor)
WR_NEXTK    equ 0x1D  ; c u8  mode 0: the next kill number (resync: counted bosses down; a grant: its own + 1; 256 -> 16)
WR_POPUP    equ 0x1E  ; c u8  item whose name popup (and pickup sound) waits for the game to accept messages (0xFF = none)
WR_POPDEFER equ 0x1F  ; c u8  popups that had to wait at least one frame since power-on (harness)
WR_POPWAIT  equ 0x20  ; c u16 frames that popup has waited
WR_POPSHOWN equ 0x22  ; c u16 popups shown since power-on (harness)
                      ;   0x24 = WR_MIRROR + 0x10 (accessory)
WR_POPGAP   equ 0x25  ; s u8  frames since the last name popup or pickup sound this module gave (saturates at 255;
                      ;     255 at power-on; past ldrb's 5-bit offset: addressed as DS_RAM_WEAPONPERKILL + WR_POPGAP)
WR_SIZE     equ 0x28

; ================================================================ module slot
.create OUT_WK_CODE, DS_SLOT_WEAPONPERKILL
.area DS_SLOT_WEAPONPERKILL_SIZE

.align 4
wk_opts:
  .fill WO_SIZE, 0
wk_opts_end:
ak_opts:
  .fill WO_SIZE, 0
ak_opts_end:

; the two consumer kinds, in the order of their option blocks
.align 4
wk_kinds:
  .byte WK_WEAPON_COUNT, 2, WK_WEAPON_REC_SIZE, 0
  .word WK_WeaponTable, OwnedWeapons, WK_StartWeaponImm, EquippedWeapon
  .byte WK_ARMOR_COUNT, 0, WK_ARMOR_REC_SIZE, 8
  .word WK_ArmorTable, OwnedArmor, WK_StartArmorImm, EquippedArmor

; ---------------------------------------------------------------- frame hook (r0 = boss context, r1 = core state)
wk_frame:
  push {r4-r7, lr}
  mov  r5, r0                           ; r5 = boss context (gates)
  ldr  r6, =wk_opts
  ldr  r3, =ak_opts
  ldrb r0, [r6, WO_FLAGS]
  ldrb r1, [r3, WO_FLAGS]
  orr  r0, r1
  mov  r1, WOF_ON
  tst  r0, r1
  bne  @@on
  b    @@out
@@on:
  ldr  r7, =DS_RAM_WEAPONPERKILL        ; r7 = the shared state (the weapon's block)
  ldrh r0, [r6, WO_MASK]
  ldrh r1, [r3, WO_MASK]
  orr  r0, r1                           ; the bosses either consumer counts (an off consumer's mask is 0)
  ldr  r1, =BossFlags
  ldrh r4, [r1]
  and  r4, r0                           ; r4 = f = counted bosses down
  ldr  r0, [r7, WR_MAGIC]
  ldr  r1, =WK_MAGIC_VALUE
  cmp  r0, r1
  beq  @@inited
  str  r1, [r7, WR_MAGIC]               ; first call since power-on: what is set already counts as handled
  ldr  r1, =DS_RAM_WEAPONPERKILL + WR_POPGAP
  mov  r0, 0xFF
  strb r0, [r1]                         ; no name shown yet
  ldr  r2, =wk_poweron | 1
  bl   wk_both
  b    @@resync
@@inited:
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  ldr  r1, [r7, WR_LASTFC]
  sub  r2, r0, r1                       ; r2 = frames since the previous call
  bmi  @@resync                         ; went back: soft reset
  ldr  r1, =GameTime
  ldr  r0, [r1]
  ldr  r1, [r7, WR_LASTT]
  sub  r3, r0, r1                       ; r3 = game-time frames since the previous call
  bmi  @@resync                         ; went back: a save was loaded
  lsl  r0, r2, 1
  add  r0, 60
  cmp  r3, r0
  bhi  @@resync                         ; jumped ahead: another save was loaded
  ldr  r1, =DS_RAM_CORE
  ldrb r0, [r1, CORE_EPOCH]
  ldrb r1, [r7, WR_EPOCH]
  cmp  r0, r1
  beq  @@diff
  cmp  r2, CORE_GAP_FRAMES
  bcc  @@adopt                          ; a new epoch while we ran every frame: BossFlags were edited (gym)
@@diff:
  ldrh r0, [r7, WR_DONE]
  mov  r3, r4
  bic  r3, r0                           ; r3 = new bits
  sub  r0, r3, 1
  tst  r0, r3
  bne  @@adopt                          ; more than one at once: not a kill
  ldr  r2, =wk_add_pending | 1          ; each consumer: its counted bosses among them
  bl   wk_both
  b    @@stamp
@@adopt:
  ldrb r0, [r7, WR_ADOPTS]              ; pending kills stay, also one whose bit the edit cleared
  add  r0, 1
  strb r0, [r7, WR_ADOPTS]
  b    @@stamp
@@resync:
  ldr  r2, =wk_resync_one | 1           ; each consumer: the kill index continues from its counted bosses down
  bl   wk_both
  bl   wk_fake_counter
  strb r0, [r7, WR_FAKESEEN]
  ldrb r0, [r7, WR_RESYNCS]
  add  r0, 1
  strb r0, [r7, WR_RESYNCS]
@@stamp:
  strh r4, [r7, WR_DONE]
  ldr  r1, =FrameCounter
  ldr  r0, [r1]
  str  r0, [r7, WR_LASTFC]
  ldr  r1, =GameTime
  ldr  r0, [r1]
  str  r0, [r7, WR_LASTT]
  ldr  r1, =DS_RAM_CORE
  ldrb r0, [r1, CORE_EPOCH]
  strb r0, [r7, WR_EPOCH]
  ; test builds: new fake kills from the gym mailbox (0 otherwise), for every consumer that is on
  bl   wk_fake_counter
  ldrb r2, [r7, WR_FAKESEEN]
  strb r0, [r7, WR_FAKESEEN]
  sub  r0, r0, r2
  lsl  r0, r0, 24
  lsr  r3, r0, 24
  ldr  r2, =wk_add_fakes | 1
  bl   wk_both
  ldr  r1, =DS_RAM_WEAPONPERKILL + WR_POPGAP
  ldrb r0, [r1]                         ; frames since the last name popup or pickup sound (saturating)
  cmp  r0, 0xFF
  beq  @@gapfull
  add  r0, 1
  strb r0, [r1]
@@gapfull:
  ldr  r1, =ak_opts
  ldrb r0, [r1, WO_FLAGS]
  ldrb r1, [r6, WO_FLAGS]
  orr  r0, r1
  mov  r1, WOF_MIRROR
  tst  r0, r1
  beq  @@nomirror
  bl   wk_mirror
@@nomirror:
  ldr  r2, =wk_serve | 1                ; the weapon first, then the armor
  bl   wk_both
@@out:
  pop  {r4-r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- r2 = routine | 1: called for the weapon consumer,
; then for the armor consumer, with r6 = its option block, r7 = its RAM block and r3 = the same argument both times
; (r4 / r5 as the caller has them). r6 / r7 come back as the weapon's. Clobbers r0-r3.
wk_both:
  push {r2, r3, lr}
  ldr  r6, =wk_opts
  ldr  r7, =DS_RAM_WEAPONPERKILL
  bl   ds_call_r2
  ldr  r2, [sp]
  ldr  r3, [sp, 4]
  ldr  r6, =ak_opts
  ldr  r7, =DS_RAM_WEAPONPERKILL_1
  bl   ds_call_r2
  ldr  r6, =wk_opts
  ldr  r7, =DS_RAM_WEAPONPERKILL
  add  sp, 8
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- r0 = the kind entry of the consumer r6 (wk_kinds)
; Clobbers r1.
wk_kind:
  ldr  r0, =wk_kinds
  ldr  r1, =ak_opts
  cmp  r6, r1
  bne  @@ret
  add  r0, WK_KIND_SIZE
@@ret:
  bx   lr
  .pool

; ---------------------------------------------------------------- per consumer (wk_both): the harness counters at power-on
wk_poweron:
  mov  r0, 0
  strb r0, [r7, WR_GRANTS]
  strb r0, [r7, WR_POPDEFER]
  strh r0, [r7, WR_POPSHOWN]
  bx   lr

; ---------------------------------------------------------------- per consumer (wk_both): a new kill bit r3 (r4 = f)
wk_add_pending:
  ldrh r0, [r7, WR_PENDING]
  orr  r0, r3
  and  r0, r4                           ; forget pending kills whose flag disappeared
  ldrh r1, [r6, WO_MASK]
  and  r0, r1                           ; only the bosses this consumer counts
  strh r0, [r7, WR_PENDING]
  bx   lr

; ---------------------------------------------------------------- per consumer (wk_both): full resync (r4 = f)
wk_resync_one:
  push {lr}
  ldrh r0, [r6, WO_MASK]
  and  r0, r4                           ; the kill index continues from this consumer's counted bosses down
  bl   wk_popcount
  strb r0, [r7, WR_NEXTK]
  mov  r0, 0
  strh r0, [r7, WR_PENDING]
  strb r0, [r7, WR_FAKEPEND]
  strb r0, [r7, WR_FAKES]
  strh r0, [r7, WR_WAIT]
  strh r0, [r7, WR_POPWAIT]
  mov  r0, 0xFF
  strb r0, [r7, WR_LASTID]
  strb r0, [r7, WR_POPUP]               ; a waiting name popup belongs to the game before the load
  bl   wk_resync_last
  pop  {r0}
  bx   r0

; ---------------------------------------------------------------- at a resync (r4 = f, r6 / r7 a consumer): in modes
; 1/2 a consumer takes the item Soma has on (its kind's equipped byte: EquippedWeapon / EquippedArmor) as its last
; grant when it is one it gives for a counted boss already down (mode 1: WO_BOSS[bit]) or a pool member (mode 2), so
; after a load the starting-gear copy still holds it and the QoL reset at the next kill (Julius's or Graham's hit, also
; one it does not count) does not fall back to the ROM starter (the review of 2026-10-24: the armor; the site owner's
; decision of the same day: the weapon too). Mode 0 needs nothing: its copy is the kill table's entry. Clobbers r0-r3.
wk_resync_last:
  push {r4, r5, lr}
  ldrb r5, [r6, WO_MODE]
  cmp  r5, WKM_KILL
  beq  @@ret
  bl   wk_kind
  ldr  r1, [r0, WK_KIND_EQUIP]
  ldrb r2, [r1]                         ; r2 = the item Soma has on
  ldrb r1, [r0, WK_KIND_COUNT]
  cmp  r2, r1
  bcs  @@ret                            ; none (0xFF) or not of this kind
  cmp  r5, WKM_BOSS
  bne  @@pool
  ldrh r0, [r6, WO_MASK]
  and  r4, r0                           ; this consumer's counted bosses down
  mov  r3, r6
  add  r3, WO_BOSS                      ; r3 = &WO_BOSS[bit], bit 0 first
@@bit:
  cmp  r4, 0
  beq  @@ret
  lsr  r4, r4, 1
  bcc  @@nextbit
  ldrb r0, [r3]
  cmp  r0, r2
  beq  @@keep
@@nextbit:
  add  r3, 1
  b    @@bit
@@pool:
  ldrb r1, [r6, WO_NPOOL]
  mov  r3, r6
  add  r3, WO_POOL
@@member:
  cmp  r1, 0
  beq  @@ret
  sub  r1, 1
  ldrb r0, [r3, r1]
  cmp  r0, r2
  bne  @@member
@@keep:
  strb r2, [r7, WR_LASTID]
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- per consumer (wk_both): r3 new fake kills (an off
; consumer counts none; at most WK_KILL_SLOTS wait)
wk_add_fakes:
  ldrb r0, [r6, WO_FLAGS]
  mov  r1, WOF_ON
  tst  r0, r1
  beq  @@ret
  ldrb r0, [r7, WR_FAKEPEND]
  add  r0, r3
  cmp  r0, WK_KILL_SLOTS
  bls  @@cap
  mov  r0, WK_KILL_SLOTS
@@cap:
  strb r0, [r7, WR_FAKEPEND]
@@ret:
  bx   lr

; ---------------------------------------------------------------- per consumer (wk_both): the waiting name popup, then
; the waiting grant (one per frame). r4 = f, r5 = boss context, r6 = option block, r7 = RAM block. Clobbers r0-r3.
wk_serve:
  push {lr}
  ldrb r0, [r6, WO_FLAGS]
  mov  r1, WOF_ON
  tst  r0, r1
  beq  @@ret
  bl   wk_kind
  ldrb r1, [r0, WK_KIND_COUNT]
  ldrb r0, [r7, WR_POPUP]               ; a name popup that waits: try again
  cmp  r0, r1
  bcs  @@nopopup
  bl   wk_announce
@@nopopup:
  ldrh r0, [r7, WR_PENDING]
  ldrb r1, [r7, WR_FAKEPEND]
  orr  r0, r1
  cmp  r0, 0
  beq  @@ret
  bl   wk_safe
  cmp  r0, 0
  bne  @@grant
  ldrh r0, [r7, WR_WAIT]                ; try again next frame
  add  r0, 1
  lsr  r1, r0, 16
  bne  @@ret
  strh r0, [r7, WR_WAIT]
  b    @@ret
@@grant:
  ldrh r0, [r7, WR_PENDING]
  cmp  r0, 0
  beq  @@fake
  neg  r1, r0
  and  r1, r0                           ; the lowest pending kill (one grant per frame)
  bic  r0, r1
  strh r0, [r7, WR_PENDING]
  mov  r0, r1
  b    @@pick
@@fake:
  ldrb r0, [r7, WR_FAKEPEND]
  sub  r0, 1
  strb r0, [r7, WR_FAKEPEND]
  ldrb r2, [r7, WR_FAKES]               ; r2 = fake kills granted since the last resync
  add  r1, r2, 1
  strb r1, [r7, WR_FAKES]
  ldrh r0, [r6, WO_MASK]
  bic  r0, r4                           ; counted bosses not down yet
  mov  r3, r2
@@skip:
  cmp  r3, 0                            ; skip the ones earlier fake kills used
  beq  @@lowest
  sub  r3, 1
  sub  r1, r0, 1
  and  r0, r1
  b    @@skip
@@lowest:
  neg  r1, r0
  and  r0, r1                           ; by boss: the next counted boss not down yet (0 = none left)
@@pick:
  bl   wk_pick
  bl   wk_grant
  mov  r0, 0
  strh r0, [r7, WR_WAIT]
@@ret:
  pop  {r0}
  bx   r0

; ---------------------------------------------------------------- r0 = the gym's fakeKill counter (test builds), else 0
; Clobbers r1.
wk_fake_counter:
  ldr  r0, =wk_opts
  ldrb r1, [r0, WO_FLAGS]
  ldr  r0, =ak_opts
  ldrb r0, [r0, WO_FLAGS]
  orr  r0, r1
  mov  r1, WOF_TEST
  tst  r0, r1
  beq  @@zero
  ldr  r1, =DS_RAM_GYM + WK_GYM_FAKEKILL
  ldrb r0, [r1]
  bx   lr
@@zero:
  mov  r0, 0
  bx   lr
  .pool

; ---------------------------------------------------------------- r0 = 1 when equipping now is safe
; r5 = boss context (gates computed by the core this frame). Clobbers r1.
wk_safe:
  ldrb r0, [r5, BC_GATES]
  mov  r1, BCG_ALIVE | BCG_FORCED | BCG_EVENT | BCG_JULIUS
  and  r0, r1
  cmp  r0, BCG_ALIVE                    ; alive, no forced input this or last frame, no event, not Julius mode
  bne  @@no
  ldr  r1, =MenuState
  ldrb r0, [r1]
  cmp  r0, 1                            ; normal play (the dispatcher only calls hooks then; kept for clarity)
  bne  @@no
  ldr  r1, =WK_WeaponEntity
  ldr  r0, [r1]
  cmp  r0, 0                            ; no weapon swing in progress
  bne  @@no
  mov  r0, 1
  bx   lr
@@no:
  mov  r0, 0
  bx   lr
  .pool

; ---------------------------------------------------------------- pick the item
; r0 = boss bit mask (a real kill: its bit, already taken out of WR_PENDING; a fake kill: the next counted boss not
; down, or 0); r4 = f, r6 = option block, r7 = RAM block. Returns r0 = item id (0xFF = keep). Clobbers r1-r3.
wk_pick:
  push {r5, lr}
  mov  r5, r0
  ldrb r0, [r6, WO_MODE]
  cmp  r0, WKM_BOSS
  beq  @@byboss
  cmp  r0, WKM_ROLL
  beq  @@roll
  ldrb r0, [r7, WR_NEXTK]               ; by kill number: k = WR_NEXTK (flag edits without a reload never move it)
  add  r1, r0, 1
  cmp  r1, 255
  bls  @@knext
  sub  r1, 240                          ; a u8: 256 -> 16 (240 = 20 x 12 keeps the table entry)
@@knext:
  strb r1, [r7, WR_NEXTK]
  bl   wk_slot                          ; past the 12th entry the table starts again
  strb r0, [r7, WR_LASTK]
  mov  r1, r6
  add  r1, WO_KILL
  ldrb r0, [r1, r0]
  b    @@ret
@@byboss:
  cmp  r5, 0
  beq  @@keep
  mov  r0, 0                            ; bit index of r5
@@bi:
  lsr  r5, r5, 1
  bcs  @@bd
  add  r0, 1
  b    @@bi
@@bd:
  strb r0, [r7, WR_LASTK]
  mov  r1, r6
  add  r1, WO_BOSS
  ldrb r0, [r1, r0]
  b    @@ret
@@roll:
  ldrb r5, [r6, WO_NPOOL]
  cmp  r5, 0
  beq  @@keep
  bl   ds_prng                          ; the core's private PRNG (the game's RNG is never touched)
  lsr  r0, r0, 16
  mul  r0, r5
  lsr  r0, r0, 16                       ; 0 .. npool - 1
  strb r0, [r7, WR_LASTK]
  mov  r1, r6
  add  r1, WO_POOL
  ldrb r0, [r1, r0]
  b    @@ret
@@keep:
  mov  r0, 0xFF
@@ret:
  pop  {r5}
  pop  {r1}
  bx   r1

; ---------------------------------------------------------------- r0 = r0 mod WK_KILL_SLOTS (r0 <= 255; no clobbers)
wk_slot:
  cmp  r0, WK_KILL_SLOTS
  bcc  @@done
  sub  r0, WK_KILL_SLOTS
  b    wk_slot
@@done:
  bx   lr

; ---------------------------------------------------------------- r0 = number of set bits in r0 (clobbers r1, r2)
wk_popcount:
  mov  r1, 0
@@loop:
  cmp  r0, 0
  beq  @@done
  sub  r2, r0, 1
  and  r0, r2
  add  r1, 1
  b    @@loop
@@done:
  mov  r0, r1
  bx   lr

; ---------------------------------------------------------------- equip item r0 of this consumer's kind (weapon 0..58,
; body armor 0..24; anything else = keep). r6 = option block, r7 = RAM block. Clobbers r0-r3.
wk_grant:
  push {r4, r5, lr}
  mov  r4, r0
  bl   wk_kind
  mov  r5, r0                           ; r5 = the kind entry
  ldrb r0, [r5, WK_KIND_COUNT]
  cmp  r4, r0
  bcs  @@ret
  ldrb r0, [r6, WO_FLAGS]
  mov  r1, WOF_OWN
  tst  r0, r1
  beq  @@noown
  ldr  r1, [r5, WK_KIND_OWNED]
  ldrb r0, [r1, r4]
  cmp  r0, 0
  bne  @@noown
  mov  r0, 1
  strb r0, [r1, r4]
@@noown:
  ldrb r0, [r5, WK_KIND_SLOT]           ; EquipInitialItems(slot, id): 2 = weapon (0x02013268), 0 = armor (0x0201326C);
  mov  r1, r4                           ; then Update_Player_Stats and the yellow-soul refresh (0x0804B26C)
  ldr  r2, =EquipInitialItems
  bl   ds_call_r2
  strb r4, [r7, WR_LASTID]
  ldrb r0, [r7, WR_GRANTS]
  add  r0, 1
  strb r0, [r7, WR_GRANTS]
  ldrb r0, [r6, WO_FLAGS]
  mov  r1, WOF_TEXT
  tst  r0, r1
  bne  @@queue
  ldr  r1, =ak_opts
  cmp  r6, r1
  bne  @@notext                         ; the weapon without its name: its sound at once
  mov  r1, WOF_SOUND
  tst  r0, r1
  beq  @@ret                            ; the armor without its name and silent: nothing to announce
@@queue:
  strb r4, [r7, WR_POPUP]               ; the name (and the sound with it), or the armor's sound alone: now, or once the
  mov  r0, 0                            ; game accepts messages (the armor's after the weapon's, wk_announce)
  strh r0, [r7, WR_POPWAIT]
  bl   wk_announce
  b    @@ret
@@notext:
  bl   wk_sound
@@ret:
  pop  {r4, r5}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- show the waiting name popup (WR_POPUP) if the game
; accepts messages this frame (DisplayPickup drops them while GlobalFlags & 0x3000200), with the pickup sound; else
; count the wait and drop it after WK_POPUP_MAX_WAIT frames. The armor's also waits while the weapon's is still to
; come and for WK_POPUP_GAP frames after the last name or pickup sound (the game's one HUD message: a new one replaces
; the box at once); that wait is not counted (the weapon's own wait ends after WK_POPUP_MAX_WAIT frames, the gap after
; WK_POPUP_GAP). Without WOF_TEXT (the armor's sound-only entry, wk_grant) only the sound plays. r6 = option block,
; r7 = RAM block. Clobbers r0-r3.
wk_announce:
  push {r4, lr}
  ldr  r1, =GlobalFlags
  ldr  r1, [r1]
  ldr  r2, =WK_GF_NOMSG
  tst  r1, r2
  bne  @@wait
  ldr  r1, =ak_opts
  cmp  r6, r1
  bne  @@show                           ; the weapon's name: at once
  ldr  r0, =wk_opts
  ldrb r0, [r0, WO_FLAGS]
  mov  r1, WOF_ON
  tst  r0, r1
  beq  @@gap
  ldr  r3, =DS_RAM_WEAPONPERKILL
  ldrb r0, [r3, WR_POPUP]
  cmp  r0, 0xFF
  bne  @@ret                            ; the weapon's name is still to come (not counted: it is dropped after its own wait)
@@gap:
  ldr  r3, =DS_RAM_WEAPONPERKILL + WR_POPGAP
  ldrb r0, [r3]
  cmp  r0, WK_POPUP_GAP
  bcc  @@ret                            ; the last name shown is still being read (not counted)
@@show:
  ldrb r4, [r7, WR_POPUP]
  mov  r0, 0xFF
  strb r0, [r7, WR_POPUP]
  ldrb r0, [r6, WO_FLAGS]
  mov  r1, WOF_TEXT
  tst  r0, r1
  beq  @@sound                          ; the armor's sound without its name
  bl   wk_kind                          ; string id = ItemStringTable[table[id].itemId] (weapon 123 + id, armor 182 + id)
  ldrb r1, [r0, WK_KIND_RECSZ]
  ldr  r2, [r0, WK_KIND_TABLE]
  mul  r1, r4
  ldrh r0, [r2, r1]
  lsl  r0, r0, 1
  ldr  r1, =WK_ItemStringTable
  ldrh r0, [r1, r0]
  ldr  r1, =WK_DisplayPickup
  bl   ds_call_r1
  ldrh r0, [r7, WR_POPSHOWN]
  add  r0, 1
  strh r0, [r7, WR_POPSHOWN]
  ldr  r1, =DS_RAM_WEAPONPERKILL + WR_POPGAP
  mov  r0, 0
  strb r0, [r1]
@@sound:
  bl   wk_sound
  b    @@ret
@@wait:
  ldrh r0, [r7, WR_POPWAIT]
  cmp  r0, 0
  bne  @@waited
  ldrb r1, [r7, WR_POPDEFER]
  add  r1, 1
  strb r1, [r7, WR_POPDEFER]
@@waited:
  add  r0, 1
  strh r0, [r7, WR_POPWAIT]
  ldr  r1, =WK_POPUP_MAX_WAIT
  cmp  r0, r1
  bcc  @@ret
  mov  r0, 0xFF                         ; waited too long: dropped
  strb r0, [r7, WR_POPUP]
@@ret:
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- the pickup sound (WOF_SOUND); a sound played starts
; the armor's gap like a name (WR_POPGAP). r6 = option block. Clobbers r0-r3.
wk_sound:
  push {lr}
  ldrb r0, [r6, WO_FLAGS]
  mov  r1, WOF_SOUND
  tst  r0, r1
  beq  @@ret
  ldrh r0, [r6, WO_SOUND]
  cmp  r0, 0
  beq  @@ret
  ldr  r1, =PlaySound
  bl   ds_call_r1
  ldr  r1, =DS_RAM_WEAPONPERKILL + WR_POPGAP
  mov  r0, 0
  strb r0, [r1]
@@ret:
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- starting-gear copy for the QoL gear reset
; +0 weapon and +8 armor (wk_mirror_one for each consumer), +0x10 accessory = the ROM starter. Clobbers r0-r3.
wk_mirror:
  push {r6, r7, lr}
  ldr  r6, =wk_opts
  ldr  r7, =DS_RAM_WEAPONPERKILL
  bl   wk_mirror_one
  ldr  r6, =ak_opts
  ldr  r7, =DS_RAM_WEAPONPERKILL_1
  bl   wk_mirror_one
  ldr  r1, =WK_StartAccImm
  ldrb r0, [r1]
  ldr  r1, =DS_RAM_WEAPONPERKILL + WR_MIRROR + 0x10
  strb r0, [r1]
  pop  {r6, r7}
  pop  {r0}
  bx   r0
  .pool

; ---------------------------------------------------------------- one consumer's byte of the starting-gear copy
; on with WOF_MIRROR: the latest kill's item (mode 0: kill table [(E - 1) mod 12], E = WR_NEXTK + pending kills: the
; last grant or the one about to come; an empty entry: the last grant), the last grant since the last resync (modes
; 1/2), else the ROM starter; off or without WOF_MIRROR: the ROM starter. r6 = option block, r7 = RAM block.
; Clobbers r0-r3.
wk_mirror_one:
  push {r4, lr}
  bl   wk_kind
  mov  r4, r0                           ; r4 = the kind entry
  ldr  r1, [r4, WK_KIND_START]
  ldrb r2, [r1]                         ; default: the ROM's starting item
  ldrb r0, [r6, WO_FLAGS]
  mov  r1, WOF_ON | WOF_MIRROR
  and  r0, r1
  cmp  r0, r1
  bne  @@w
  ldrb r0, [r6, WO_MODE]
  cmp  r0, WKM_KILL
  bne  @@last
  push {r2}
  ldrh r0, [r7, WR_PENDING]
  bl   wk_popcount
  ldrb r1, [r7, WR_NEXTK]
  add  r0, r1                           ; r0 = E = kills granted or waiting since the last resync
  pop  {r2}
  cmp  r0, 0
  beq  @@w                              ; no kill yet: the ROM starter
  sub  r0, 1
  bl   wk_slot
  mov  r1, r6
  add  r1, WO_KILL
  ldrb r0, [r1, r0]
  ldrb r1, [r4, WK_KIND_COUNT]
  cmp  r0, r1
  bcc  @@k
@@last:
  ldrb r0, [r7, WR_LASTID]
  ldrb r1, [r4, WK_KIND_COUNT]
  cmp  r0, r1
  bcs  @@w
@@k:
  mov  r2, r0
@@w:
  ldrb r1, [r4, WK_KIND_MIRROR]
  ldr  r0, =DS_RAM_WEAPONPERKILL + WR_MIRROR
  strb r2, [r0, r1]
  pop  {r4}
  pop  {r0}
  bx   r0
  .pool

wk_end:
.endarea
.close
