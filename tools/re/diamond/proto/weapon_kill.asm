; weapon_kill.asm - DiamondSoul "Different starting weapon at every boss kill" (PROTOTYPE, armips v0.11.0, Thumb).
; Design and evidence: docs/re/diamond/stats-and-weapons.md, part B.
;
; Module only: .include it inside an output block of a build file that has already included
; ../asm/ds_vanilla.inc (see weapon_kill_testrom.asm).
;
; HOW IT WORKS. wk_frame is one entry of the DiamondSoul frame dispatcher (HP-display update pointer 0x08043104).
; Every in-game frame it compares the boss-defeat flags (BossFlags 0x0200037E, masked to the real bosses) with the
; set it has already handled. A new bit means a boss was just killed (Create_BossOrb 0x080D6F78 for the eight
; pre-Graham bosses, the Julius and Graham defeat scripts for those two). The grant waits until the player has no
; active weapon swing, then equips the weapon chosen for this kill with the game's own EquipInitialItems (which
; recalculates stats and re-applies the yellow soul) and optionally shows its name like a pickup.
; Because it runs one frame AFTER Create_BossOrb, it always lands after the CopperSoul QoL gear reset (0x080D7078),
; so the reset still restores armor/accessory and this module replaces the weapon.
; Xanthus's "attack shuffle" (aos_r_attack_shuffle_mode.asm) showed the safe moment to swap (no weapon entity at
; 0x0201311C); the rest is ours.
;
; Interface
;   wk_frame          frame hook. Preserves r4-r7, clobbers r0-r3.
;   wk_config         WKC_SIZE-byte option block; the DiamondSoul engine writes it per seed.
; Required equs from the includer
;   WK_RAM            base of WKR_SIZE bytes of otherwise unused EWRAM
;   WK_DEBUG_KEYS     1 = L+R held + Up pressed grants the next weapon now (test ROMs only)

; ------------------------------------------------------------------ vanilla addresses not in ds_vanilla.inc
.definelabel WK_CurrentWeaponEntity, 0x0201311C ; u32, non-zero while a weapon swing entity exists (UseWeapon 0x080197FA)
.definelabel WK_DisplayPickup,       0x0800EF99 ; r0 = string id: HUD "pickup" message (kind 1 at 0x02000423)
.definelabel WK_WeaponTable,         0x08505D3C ; 59 x 28 B, +0 u16 global item id
.definelabel WK_ItemStringTable,     0x08506734 ; u16 string id per global item id (weapon w -> 123 + w)
.definelabel WK_StartWeaponImm,      0x08014576 ; Init_Player: movs r1,#<starting weapon> (Fuse startweap writes it)
.definelabel WK_StartArmorImm,       0x0801457E
.definelabel WK_StartAccImm,         0x08014586
WK_WEAPON_COUNT  equ 59

; ------------------------------------------------------------------ config block (wk_config)
WKC_ENABLED  equ 0x00    ; u8
WKC_MODE     equ 0x01    ; u8 0 = by kill count, 1 = by boss, 2 = roll with the game's RNG at the kill
WKC_FLAGS    equ 0x02    ; u8 WKF_*
WKC_NPOOL    equ 0x03    ; u8 entries in WKC_POOL (mode 2)
WKC_MASK     equ 0x04    ; u16 BossFlags bits that count as boss kills (default 0x9C77)
WKC_SOUND    equ 0x06    ; u16 sound id for WKF_SOUND
WKC_KILL     equ 0x08    ; u8[12] weapon for the 1st..12th counted kill (0xFF = keep what the player has)
WKC_BOSS     equ 0x14    ; u8[16] weapon per BossFlags bit index (mode 1)
WKC_POOL     equ 0x24    ; u8[60] weapon ids (mode 2)
WKC_SIZE     equ 0x60

WKF_OWN      equ 0x01    ; also set the inventory count to at least 1 (like Init_Player does for the starter)
WKF_TEXT     equ 0x02    ; show the weapon's name as a pickup message
WKF_SOUND    equ 0x04    ; play WKC_SOUND
WKF_MIRROR   equ 0x08    ; keep a "starting gear" mirror in RAM for a re-pointed QoL gear reset (B.6)

WKM_KILL     equ 0
WKM_BOSS     equ 1
WKM_ROLL     equ 2

; ------------------------------------------------------------------ RAM (WK_RAM)
WKR_MAGIC    equ 0x00    ; u32 'WKDS'
WKR_DONE     equ 0x04    ; u16 masked BossFlags already handled
WKR_PENDING  equ 0x06    ; u16 kills waiting for a safe moment
WKR_LASTFC   equ 0x08    ; u32 FrameCounter at the previous call
WKR_LASTT    equ 0x0C    ; u32 GameTime at the previous call
WKR_LASTID   equ 0x10    ; u8  last weapon granted (0xFF = none since boot/load)
WKR_COUNT    equ 0x11    ; u8  grants since boot (RAM watch)
WKR_MIRROR   equ 0x14    ; u8[0x11]: +0 weapon, +8 armor, +0x10 accessory (same layout as the Init_Player immediates)
WKR_SIZE     equ 0x28
WK_MAGIC_VALUE equ 0x5344574B

; ==================================================================================================================
.align 4
wk_frame:
    push {r4-r7, lr}
    ldr  r7, =WK_RAM
    ldr  r6, =wk_config
    ldrb r0, [r6, WKC_ENABLED]
    cmp  r0, 0
    beq  @@exit
    ldr  r1, =GameState
    ldrb r0, [r1]
    cmp  r0, 4
    bne  @@exit
    ldr  r1, =BossFlags
    ldrh r4, [r1]
    ldrh r1, [r6, WKC_MASK]
    and  r4, r1                         ; r4 = f = masked boss flags
    ldr  r0, [r7, WKR_MAGIC]
    ldr  r1, =WK_MAGIC_VALUE
    cmp  r0, r1
    beq  @@inited
    str  r1, [r7, WKR_MAGIC]            ; first call since boot: everything already set counts as handled
    mov  r0, 0xFF
    strb r0, [r7, WKR_LASTID]
    mov  r0, 0
    strb r0, [r7, WKR_COUNT]
    b    @@resync
@@inited:
    ldr  r1, =FrameCounter
    ldr  r0, [r1]
    ldr  r1, [r7, WKR_LASTFC]
    sub  r2, r0, r1                     ; r2 = frames since the previous call
    bmi  @@resync                       ; the frame counter went back: soft reset / boot
    ldr  r1, =GameTime
    ldr  r0, [r1]
    ldr  r1, [r7, WKR_LASTT]
    sub  r3, r0, r1                     ; r3 = game-time frames since the previous call
    bmi  @@resync                       ; time went back: a save was loaded
    lsl  r2, r2, 1
    add  r2, 60
    cmp  r3, r2
    bhi  @@resync                       ; time jumped ahead: another save was loaded
    ldrh r0, [r7, WKR_DONE]
    mov  r1, r4
    bic  r1, r0                         ; new kills
    ldrh r0, [r7, WKR_PENDING]
    orr  r0, r1
    and  r0, r4                         ; forget kills whose flag disappeared (gym / debug edits)
    strh r0, [r7, WKR_PENDING]
    b    @@stamp
@@resync:
    mov  r0, 0
    strh r0, [r7, WKR_PENDING]
@@stamp:
    strh r4, [r7, WKR_DONE]
    ldr  r1, =FrameCounter
    ldr  r0, [r1]
    str  r0, [r7, WKR_LASTFC]
    ldr  r1, =GameTime
    ldr  r0, [r1]
    str  r0, [r7, WKR_LASTT]
    ldrb r0, [r6, WKC_FLAGS]
    lsr  r0, r0, 4                      ; WKF_MIRROR -> carry
    bcc  @@nomirror
    bl   wk_update_mirror
@@nomirror:
.if WK_DEBUG_KEYS
    bl   wk_debug
.endif
    ldrh r5, [r7, WKR_PENDING]
    cmp  r5, 0
    beq  @@exit
    bl   wk_safe
    cmp  r0, 0
    beq  @@exit                         ; try again next frame
    neg  r0, r5
    and  r0, r5                         ; lowest pending kill (one grant per frame)
    bic  r5, r0
    strh r5, [r7, WKR_PENDING]
    mov  r5, r0                         ; r5 = bit mask of the boss
    bl   wk_pick                        ; r0 = weapon id
    bl   wk_grant
@@exit:
    pop  {r4-r7}
    pop  {r0}
    bx   r0
    .pool

; ------------------------------------------------------------------ r0 = 1 when equipping now is safe
wk_safe:
    ldr  r1, =MenuState
    ldrb r0, [r1]
    cmp  r0, 1                          ; normal play only (not room transition, pause, teleport)
    bne  @@no
    ldr  r1, =JuliusModeFlag
    ldrb r0, [r1]
    cmp  r0, 0                          ; Soma only
    bne  @@no
    ldr  r1, =WK_CurrentWeaponEntity
    ldr  r0, [r1]
    cmp  r0, 0                          ; no weapon swing in progress (Xanthus attack shuffle uses the same test)
    bne  @@no
    ldr  r1, =PlayerInputLocked
    ldrb r0, [r1]
    mov  r1, 0xFC
    tst  r0, r1                         ; no cutscene / door / event input override
    bne  @@no
    ldr  r1, =PlayerHP
    ldrh r0, [r1]
    cmp  r0, 0
    beq  @@no
    mov  r0, 1
    bx   lr
@@no:
    mov  r0, 0
    bx   lr
    .pool

; ------------------------------------------------------------------ r5 = boss bit mask, r4 = masked flags -> r0 = weapon
wk_pick:
    push {lr}
    ldrb r0, [r6, WKC_MODE]
    cmp  r0, WKM_BOSS
    beq  @@byboss
    cmp  r0, WKM_ROLL
    beq  @@roll
    mov  r0, r4                         ; by kill count: k = other bosses already down
    bic  r0, r5
    bl   wk_popcount
    cmp  r0, 11
    bls  @@k
    mov  r0, 11
@@k:
    mov  r1, r6
    add  r1, WKC_KILL
    ldrb r0, [r1, r0]
    b    @@ret
@@byboss:
    mov  r0, 0                          ; bit index of r5
    mov  r1, r5
@@bi:
    lsr  r1, r1, 1
    bcs  @@bd
    add  r0, 1
    b    @@bi
@@bd:
    mov  r1, r6
    add  r1, WKC_BOSS
    ldrb r0, [r1, r0]
    b    @@ret
@@roll:
    ldrb r0, [r6, WKC_NPOOL]
    cmp  r0, 0
    beq  @@keep
    ldr  r1, =Rand                      ; the game's RNG (changes the vanilla RNG sequence; see the doc)
    bl   wk_bx_r1
    lsr  r0, r0, 16
    ldrb r1, [r6, WKC_NPOOL]
    ldr  r2, =UMod
    bl   wk_bx_r2
    mov  r1, r6
    add  r1, WKC_POOL
    ldrb r0, [r1, r0]
    b    @@ret
@@keep:
    mov  r0, 0xFF
@@ret:
    pop  {r1}
    bx   r1
    .pool

; ------------------------------------------------------------------ r0 = number of set bits in r0
wk_popcount:
    mov  r1, 0
@@l:
    cmp  r0, 0
    beq  @@d
    sub  r2, r0, 1
    and  r0, r2
    add  r1, 1
    b    @@l
@@d:
    mov  r0, r1
    bx   lr

; ------------------------------------------------------------------ equip weapon r0 (0..58; anything else = no change)
wk_grant:
    push {r4, lr}
    mov  r4, r0
    cmp  r4, WK_WEAPON_COUNT
    bcs  @@ret
    ldrb r0, [r6, WKC_FLAGS]
    lsr  r0, r0, 1                      ; WKF_OWN -> carry
    bcc  @@noown
    ldr  r1, =OwnedWeapons
    ldrb r0, [r1, r4]
    cmp  r0, 0
    bne  @@noown
    mov  r0, 1
    strb r0, [r1, r4]
@@noown:
    mov  r0, 2                          ; EquipInitialItems(2 = weapon slot, id): sets 0x02013268, then
    mov  r1, r4                         ; Update_Player_Stats and the yellow-soul refresh (0x0804B26C)
    ldr  r2, =EquipInitialItems
    bl   wk_bx_r2
    strb r4, [r7, WKR_LASTID]
    ldrb r0, [r7, WKR_COUNT]
    add  r0, 1
    strb r0, [r7, WKR_COUNT]
    ldrb r0, [r6, WKC_FLAGS]
    lsr  r0, r0, 2                      ; WKF_TEXT -> carry
    bcc  @@notext
    mov  r0, 28                         ; string id = ItemStringTable[WeaponTable[id].itemId] (= 123 + id, VERIFIED)
    mul  r0, r4
    ldr  r1, =WK_WeaponTable
    ldrh r0, [r1, r0]
    lsl  r0, r0, 1
    ldr  r1, =WK_ItemStringTable
    ldrh r0, [r1, r0]
    ldr  r2, =WK_DisplayPickup
    bl   wk_bx_r2
@@notext:
    ldrb r0, [r6, WKC_FLAGS]
    lsr  r0, r0, 3                      ; WKF_SOUND -> carry
    bcc  @@ret
    ldrh r0, [r6, WKC_SOUND]
    ldr  r2, =PlaySound
    bl   wk_bx_r2
@@ret:
    pop  {r4}
    pop  {r0}
    bx   r0
    .pool

; ------------------------------------------------------------------ "starting gear" mirror (option WKF_MIRROR)
; weapon = what this module gave for the latest counted kill (by kill count; other modes: the last grant since
; boot, else the ROM starter); armor and accessory = the ROM starters. Recomputed every frame from BossFlags,
; so it is right after a load as well.
wk_update_mirror:
    push {lr}
    ldr  r1, =WK_StartWeaponImm
    ldrb r2, [r1]                       ; default: the ROM starter
    ldrb r0, [r6, WKC_MODE]
    cmp  r0, WKM_KILL
    bne  @@last
    mov  r0, r4
    bl   wk_popcount
    cmp  r0, 0
    beq  @@w
    sub  r0, 1
    cmp  r0, 11
    bls  @@k
    mov  r0, 11
@@k:
    mov  r1, r6
    add  r1, WKC_KILL
    ldrb r0, [r1, r0]
    cmp  r0, WK_WEAPON_COUNT
    bcs  @@w
    mov  r2, r0
    b    @@w
@@last:
    ldrb r0, [r7, WKR_LASTID]
    cmp  r0, WK_WEAPON_COUNT
    bcs  @@w
    mov  r2, r0
@@w:
    mov  r3, r7
    add  r3, WKR_MIRROR
    strb r2, [r3]
    ldr  r1, =WK_StartArmorImm
    ldrb r0, [r1]
    strb r0, [r3, 8]
    ldr  r1, =WK_StartAccImm
    ldrb r0, [r1]
    strb r0, [r3, 0x10]
    pop  {r0}
    bx   r0
    .pool

.if WK_DEBUG_KEYS
; ------------------------------------------------------------------ DEBUG: L+R held + Up pressed = a fake kill of
; the lowest boss bit that is not set yet (only the pending set changes; BossFlags is not touched)
wk_debug:
    ldr  r1, =KeysHeld
    ldrh r0, [r1]
    ldr  r2, =0x0300
    and  r0, r2
    cmp  r0, r2
    bne  @@ret
    ldrh r0, [r1, 2]
    mov  r2, 0x40
    tst  r0, r2
    beq  @@ret
    ldrh r0, [r6, WKC_MASK]
    bic  r0, r4                         ; bosses not yet down
    neg  r1, r0
    and  r0, r1
    ldrh r1, [r7, WKR_PENDING]
    orr  r1, r0
    strh r1, [r7, WKR_PENDING]
@@ret:
    bx   lr
    .pool
.endif

wk_bx_r1:
    bx   r1
wk_bx_r2:
    bx   r2

; ------------------------------------------------------------------ option block (defaults: module off)
.align 4
wk_config:
    .byte 0                             ; WKC_ENABLED
    .byte WKM_KILL                      ; WKC_MODE
    .byte WKF_OWN | WKF_TEXT            ; WKC_FLAGS
    .byte 0                             ; WKC_NPOOL
    .halfword 0x9C77                    ; WKC_MASK: Graham, Death, Julius, Headhunter, Legion, Balore, Manticore,
                                        ;           Creaking Skull, Big Golem, Great Armor (not Chaos, not Minotaur)
    .halfword 0                         ; WKC_SOUND
    .fill 12, 0xFF                      ; WKC_KILL
    .fill 16, 0xFF                      ; WKC_BOSS
    .fill 60, 0xFF                      ; WKC_POOL
wk_config_end:
.if wk_config_end - wk_config != WKC_SIZE
    .error "wk_config size"
.endif
