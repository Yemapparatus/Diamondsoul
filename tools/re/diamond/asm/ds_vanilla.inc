; ds_vanilla.inc - vanilla Aria of Sorrow (USA) addresses for DiamondSoul patches (armips syntax).
; Every label here was checked against the clean USA ROM (CRC32 35536183) by tools/re/diamond/rom-facts.mjs
; or by disassembly (docs/re/diamond/aos-kb.md cites the evidence). Names follow Xanthus's Ghidra labels /
; DSVEdit where they exist. Function labels are the Thumb CALL address (entry | 1).
; This file is our own; it contains addresses only.

; ---- RAM (EWRAM; most game code reaches it as [0x084F0B14] + offset, 0x084F0B14 holds 0x02000000)
.definelabel RamBasePtr,            0x084F0B14  ; ROM word = 0x02000000
.definelabel FrameCounter,          0x02000000  ; u32, frames since boot
.definelabel RngSeed,               0x02000008  ; u32, Rand() state
.definelabel GameState,             0x02000010  ; u8 (4 = in game)
.definelabel KeysHeld,              0x02000014  ; u16 (A=1 B=2 Select=4 Start=8 Right=0x10 Left=0x20 Up=0x40 Down=0x80 R=0x100 L=0x200)
.definelabel KeysPressed,           0x02000016  ; u16 pressed this frame
.definelabel PlayerInputLocked,     0x0200001B  ; u8 (cutscene / door / teleport lock bits)
.definelabel KeysHeldActive,        0x0200001C  ; u16 held, only while player input is processed
.definelabel KeysPressedActive,     0x0200001E  ; u16
.definelabel MenuState,             0x02000064  ; u8 (1 in game, 3 room transition, 6 pause, 8 teleport)
.definelabel CurrentRoomPtr,        0x02000088  ; u32 ROM pointer to room header
.definelabel CurrentMapXY,          0x0200008C  ; u16
.definelabel SaveSector,            0x0200009E  ; u8 sector (area) index used when loading
.definelabel SaveRoom,              0x0200009F  ; u8 room index used when loading
.definelabel GameMode,              0x020000A1  ; u8: low nibble 1 = Soma / 0 = Julius, high nibble 1 = hard mode
.definelabel GameTime,              0x020000AC  ; u32
.definelabel CamXSave,              0x02000334  ; u16
.definelabel CamYSave,              0x02000336  ; u16
.definelabel PlayerXSave,           0x02000338  ; u16
.definelabel PlayerYSave,           0x0200033A  ; u16
.definelabel EventFlags,            0x02000340
.definelabel PickupFlags,           0x02000360  ; 0x14 bytes of bits
.definelabel BossFlags,             0x0200037E  ; u16 boss-defeated bits (see aos-kb.md)
.definelabel TeleportDestRoom,      0x020003F8  ; u32 room ptr, then u16 x, u16 y, u16 xoff, u16 yoff
.definelabel GlobalFlags,           0x0200042C  ; u32, bit 0x2 = boss fight (no suspend)
.definelabel PlayerEntity,          0x020004E4  ; entity slot 0
.definelabel EntitySlots,           0x020004E4  ; 0xE0 slots x 0x84 bytes
.definelabel RoomEntitySlot0,       0x020012D0  ; slot 0x1B
.definelabel ParticleSlot0,         0x02002A88  ; slot 0x49
.definelabel CamX,                  0x0200A09A  ; u16 pixels (BG1 scroll)
.definelabel CamY,                  0x0200A09E
.definelabel PlayerStruct,          0x0201325C  ; base of the player stat block
.definelabel JuliusModeFlag,        0x02013266
.definelabel EquippedWeapon,        0x02013268
.definelabel EquippedRedSoul,       0x02013269
.definelabel EquippedBlueSoul,      0x0201326A
.definelabel EquippedYellowSoul,    0x0201326B
.definelabel EquippedArmor,         0x0201326C
.definelabel EquippedAccessory,     0x0201326D
.definelabel PlayerLevel,           0x02013279
.definelabel PlayerHP,              0x0201327A
.definelabel PlayerMP,              0x0201327C
.definelabel PlayerMaxHP,           0x0201327E
.definelabel PlayerMaxMP,           0x02013280
.definelabel PlayerXP,              0x0201328C
.definelabel OwnedWeapons,          0x020132B4  ; one count byte per weapon id
.definelabel OwnedArmor,            0x020132EF
.definelabel PlayerAbilityFlags,    0x020131B8  ; bitfield (no-clip, no gravity, weapons disabled ...)
.definelabel PlayerJustDamaged,     0x020131D6
.definelabel ButtonConfigJump,      0x0201339A

; ---- entity field offsets (0x84-byte entity)
ENT_UPDATE   equ 0x00   ; u32 update fn (0 = free slot)
ENT_DRAW     equ 0x04
ENT_STATE    equ 0x0A
ENT_SUBSTATE equ 0x0B
ENT_SLOT     equ 0x10   ; u8 slot index (non-player); player: 4 bytes of state flags at 0x10..0x13
ENT_PARENT   equ 0x1C
ENT_VARA     equ 0x30
ENT_VARB     equ 0x32
ENT_HP       equ 0x34   ; s16
ENT_ENEMYID  equ 0x36   ; u8
ENT_X        equ 0x40   ; s32 screen X, 16.16
ENT_Y        equ 0x44
ENT_VX       equ 0x48
ENT_VY       equ 0x4C
ENT_AX       equ 0x50
ENT_AY       equ 0x54

; ---- functions (Thumb call addresses)
.definelabel Rand,                  0x08000A91  ; r0 = new seed ((seed>>8)*0x3243F6AD + 0x1B0CB175)
.definelabel GetEntitySlot,         0x08000DA1  ; r0 first slot, r1 last slot, r2 update fn -> r0 entity or 0
.definelabel DeleteEntity,          0x08000E15  ; r0 entity
.definelabel GetRoomPointer,        0x08001981  ; r0 sector, r1 room -> r0 room ptr
.definelabel GetCollisionData,      0x08001FE9  ; r0 entity, r1 xoff, r2 yoff
.definelabel TeleportPlayer,        0x08011F45  ; r0 room, r1 x, r2 y, r3 xoff, [sp] yoff
.definelabel Init_Player,           0x08014549
.definelabel Init_Player_Stats,     0x08033DA5
.definelabel HPDisplayUpdate,       0x0804306D  ; update fn of the HP-display entity (restricted slot 0x16..0x19)
ADDR_HPDISPLAY_UPDATE_PTR equ 0x08043104  ; literal pool word holding HPDisplayUpdate (per-frame hook site); equ so .create/.org can use it
.definelabel Particle_Create,       0x08045CED  ; r0 x(16.16), r1 y, r2 anim, r3 OBJ palette -> entity or 0
.definelabel Update_Player_Stats,   0x0804AD9D
.definelabel EquipInitialItems,     0x0804B26D  ; r0 slot (0 armor, 1 accessory, 2 weapon), r1 item id
.definelabel GetRoomEntitySlot,     0x0806DFF9  ; r0 update fn -> slot 0x1B..0x48 (0xD0..0xDF if [0x0200008E]&0x40)
.definelabel InitializeEnemyFromDNA,0x0806B04D
.definelabel PlaySound,             0x080D7911  ; r0 sound id
.definelabel Divide,                0x080D8129  ; swi 6
.definelabel UMod,                  0x080DAA01  ; r0 % r1 (DSVEdit "RandClampToMax")
.definelabel CallFuncInR1,          0x080DA7A5
.definelabel EnemyTable,            0x080E9644  ; 113 x 0x24
