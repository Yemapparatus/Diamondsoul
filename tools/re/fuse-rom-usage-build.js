#!/usr/bin/env node
'use strict';
/*
 * fuse-rom-usage-build.js - build docs/re/fuse-rom-usage.json from
 *   (1) a sweep directory produced by `node tools/re/fuse-rom-writes.js sweep --out DIR`
 *       (default + every non-default option value + every preset, synthetic fills A and B), and
 *   (2) the curated FEATURES / STATIC / FREE tables below (feature names, option keys, evidence).
 *
 * Every runtime-observed range is VERIFIED (it was written by the original bundle); the "stable"
 * ranges are those written at the same address under both synthetic fills, i.e. addresses that do
 * not depend on ROM content. STATIC entries are from code reading only (status INFERRED or
 * VERIFIED-code) and cover stages that cannot complete on synthetic data.
 *
 * Bundle: Fuse page version 20260913 (https://aosrando.surge.sh/beta/). Trace labels come from
 * fuse-rom-writes.js: "Zt#<statement path>@L<line>" plus the innermost traced class method. The "Zt#" prefix
 * keeps the 20260531 name of Randomizer.randomize; in 20260913 that function is ne (research/pretty/fuse.js
 * 1931-5309), so the evidence below says "ne" and every line number refers to the 20260913 pretty copy.
 *
 * Usage: node tools/re/fuse-rom-usage-build.js <sweepDir> [out.json]
 */
const fs = require('fs');
const path = require('path');
const { catalog, loadSweep } = require('./fuse-patch-catalog');

const hex = (v) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');
const P = (n) => `research/pretty/fuse.js:${n}`;

// label regex -> metadata.  optionKey "always" = unconditional.
const FEATURES = [
  [/^Zt#12@/, 'AreaRandomizer: area door pairing (door records rewritten)', 'area', ['AreaRandom', 'AreaRandomLite'], 'table', P('2004-2078 (ne stmt 12), class 1682')],
  [/^Zt#13@/, 'BossShuffle: dead-end boss room shuffle (door/room records)', 'boss', ['Dead-endShuffle'], 'table', P('2079-2159 (ne stmt 13), class 11352')],
  [/PickupReserveSlots/, 'Item-despawn fix: built-in object m20 "engine_pickup_reserve" + hooks (Update 90-93; reservation extended to some special objects in Update 100)', 'enemy', ['!Vanilla'], 'hook+code', P('12720-12787 (Ga.hp), 8868-8870, ne 2200')],
  [/MinotaurFakeOut/, 'Minotaur fake-out: built-in object m18 "enemy_mintaur_fake_out"; enemy #21 init pointer replaced (Update 95)', 'enemy', ['!Vanilla'], 'pointer+code', P('12506-12521 (Ma.hp), 8836-8838, ne 2200')],
  [/^Zt#34@/, 'Item placement write-back: item-location entities (type +5 := 4, +6 item kind, +8 pickup flag 160..191, +10 item id)', 'always', [], 'table', P('4928-4932')],
  [/^Zt#36@/, 'Enemy soul shuffle: enemy table soul id/rarity fields (+0x17..+0x18 of each 0x24-byte entry)', 'souldrop', ['Random (default)'], 'table', P('4935-4948')],
  [/EnemySoulDropAlways/, 'Soul drop always: NOP at 0x080684F0', 'souldroprate', ['Always'], 'byte', P('11710-11717, ne 4951')],
  [/^Zt#38\.1@/, 'Grahm check + Dracula soul requirement (code at 0x080D4CEA.., soul ids at 0x080D4CF0/F6/FC, BossObjectives code 0x08708000)', 'grahm', ['all (variant per value); soul ids always'], 'code+byte', P('4952-5002, 8707-8783, 8784-8786')],
  [/StartingSoulRandomize/, 'Starting soul randomize (2 bytes)', 'always', [], 'byte', P('13346-13350, ne 5002')],
  [/CharInitHook/, 'New-game init hook: start shop / gold / accessory / backdash / starting yellow soul', 'startshop|startacc|backdash|startyellow', ['startshop!=Vanilla', 'startacc!=None', 'backdash=true', 'startyellow=Headhunter'], 'hook+code', P('11472-11506, ne 5003-5016')],
  [/^Zt#42\.1@/, 'Blocking mail price := 57300 (entity 0x417 record +4)', 'always', [], 'word', P('5017-5019')],
  [/ShopPriceRando/, 'Shop price rando (item price fields)', 'shopprice', ['!Vanilla'], 'table', P('12861-12870, ne 5022')],
  [/ShopRando\$\.Fk$/, 'Hammer shop rando + shop souls (hooks in shop code, new shop list, soul-shop tables/code at 0x08700000)', 'always (+shopSouls/soulPrice)', [], 'hook+code+table', P('12873-13296, 8989-9112 (is/os), ne 5022')],
  [/^Zt#44\.2@/, 'Enemy item drops: enemy table item fields (+8..+0xB of each entry)', 'always', [], 'table', P('5023-5086')],
  [/^Zt#46T/, 'Enemy item drop rate boost (one Thumb op at 0x0806859C)', 'itemdroprate', ['Boosted'], 'byte', P('8637-8648 (ca/la), ne 5087-5092')],
  [/^Zt#48\.0@/, 'Anti-manip random u32', 'always', [], 'word', P('5093-5094')],
  [/^Zt#49@/, 'Starting weapon / armor (id bytes + u32 each)', 'startweap|startarm', ['!Vanilla'], 'byte+word', P('5095-5106')],
  [/RoomPatches/, 'Room patches (anti-softlock map edits, Update 8)', 'always', [], 'byte', P('12854-12858, 8882-8980')],
  [/CutsceneSkip/, 'Cutscene skip (movs r0,#3 at 0x0805B56C)', 'always', [], 'code', P('11559-11567')],
  [/KickerPatch/, 'Kicker without Malphas (bcc -> b)', 'kicker', ['true'], 'byte', P('12253-12257')],
  [/LevelExperiance/, 'Level exp curve / Lvl1 / BossLevels hooks (BossLevels hook at 0x080D7080 = the QoL conflict)', 'levelexp', ['!Vanilla'], 'hook+code+byte', P('12260-12356')],
  [/MapAssist/, "Map assist (Devanj's 'noob' patch)", 'mapassist', ['true'], 'byte', P('12485-12490')],
  [/StartTeleport/, 'Teleport to start (L+Select)', 'telestart', ['true'], 'hook+code', P('13323-13338')],
  [/DoubleChaos/, 'Double chaos: relocated chaos-room entity lists + 2 pointers', 'chaos', ['Double'], 'pointer+data', P('11575-11590, 8590-8592')],
  [/SpiralChaos/, 'Spiral chaos (4 constants)', 'chaos', ['Spiral'], 'byte+word', P('13315-13320')],
  [/ChaosRingSpawnFix/, 'Chaos ring spawn fix (NOP)', 'always', [], 'code', P('11462-11469')],
  [/RequireAllSouls/, 'Require all souls mode', 'reqallsouls', ['true'], 'hook+code', P('12828-12851')],
  [/WrongWarpReset/, 'Block wrong warp', 'noww', ['true'], 'hook+code', P('13408-13443')],
  [/MajorCounter/, 'Soul compass / major-check countdown (tables + code + hook)', 'majctr', ['true'], 'hook+code+table', P('12359-12482, 8824-8831')],
  [/PickupsEncode/, 'Obfuscate pickups: 256-byte key table + decode hook; every pickup entity XOR-encoded', 'obfPickups', ['true'], 'hook+code+table', P('12790-12825, 8876-8878')],
  [/BaloreKnockback/, 'Big toss (Balore knockback)', 'bigtoss', ['Enabled', 'RandomMpBased'], 'hook+code', P('11261-11325')],
  [/FontCustom/, 'Custom font glyphs for weakness/resistance markers', 'enemystat', ['!Vanilla'], 'data', P('12041-12052, 8683-8692')],
  [/EnemyStatRando/, 'Enemy stat rando: enemy table stats, chaos defence calc patch, new name strings', 'enemystat', ['!Vanilla'], 'table+code+text', P('11720-12025, 8671-8678')],
  [/EnemyNamePopup/, 'Enemy-name-shown reset on pause: built-in object m23 "name_popup_reset" + hook (Update 89)', 'enemystat', ['!Vanilla'], 'hook+code', P('11677-11707, 8649-8651')],
  [/DropOnceOnly/, 'Drop each drop slot once only', 'dropOnce', ['true'], 'hook+code', P('11593-11616')],
  [/HidePickups/, 'Hide pickups (hidden equipment icon + hook)', 'hidePickups', ['true'], 'hook+code+gfx', P('12230-12250, 8812-8814')],
  [/^Zt#77T\.2/, 'Hide drop info on the enemy data (bestiary) screen (BeastiaryScreen$, 2 branches)', 'hidePickups', ['true'], 'code', P('8504-8514 (Vo), ne 5150-5154')],
  [/ChaosEyeRespawn/, 'Chaos eye respawn (classic / fast-weak)', 'eyes', ['RespawnClassic', 'RespawnFastWeak'], 'hook+code', P('11423-11459')],
  [/WoodenDoorFailsafe/, 'Door failsafe: 240-frame counter unlocks movement (Update 64)', 'always', [], 'hook+code', P('13370-13405')],
  [/BuerBaelFix/, 'BuerBaelFix (vanilla crash fixes, 4 hooks)', 'always', [], 'hook+code', P('11357-11420')],
  [/SkeletonFix/, 'SkeletonFix (branch)', 'always', [], 'code', P('13304-13312')],
  [/BonePillarFix/, 'Bone pillar fix (Update 65/66)', 'always', [], 'hook+code', P('11333-11349')],
  [/MinotaurFix\$/, 'Minotaur phantom axe hitbox fix (Update 71)', 'always', [], 'hook+code', P('12524-12545')],
  [/GraphicsAllocFixes/, 'Graphics slot fixes: red-soul attack destructor wrappers + slot list fixes (Update 72/75)', 'always', [], 'pointer+code', P('12060-12227, 8798-8811')],
  [/FlameSpawnFix/, 'Flame pathing / snap-to-ground: built-in object m22 "entity_snap_ground", redirect 0x0806AF98 R1', 'always', [], 'redirect+code', P('12028-12038, 8679-8682')],
  [/TempHitboxFix/, 'Temporary platform register filter: built-in object m21 "engine_platform_register", redirect 0x08021278 R2', 'always', [], 'redirect+code', P('13353-13362, 9133-9142')],
  [/MovingPlatformFix/, 'Moving platform fixes (2 NOPs)', 'always', [], 'code', P('12548-12557')],
  [/MimicLagFix/, 'Mimic lag fix (b 0x08099044)', 'always', [], 'code', P('12493-12503')],
  [/NemesisFix/, 'Nemesis particle fix: built-in object m19 "enemy_nemesis_fix", code replace + redirect 0x080C7B54 R1 (Update 98)', 'always', [], 'redirect+code', P('12643-12658, 8855-8857')],
  [/ChecksumDisplay/, 'Name-entry checksum display (hook + 12-pair table + code)', 'always', [], 'hook+code+table', P('11509-11551, 8549-8551')],
  // DiscArmorFreezeFix (new in 20260913) is a module function (ta), not a class method, so its label is the bare statement.
  [/^Zt#85\.1@/, 'Disc Armor freeze fix (Update 102, every seed): hook 0x080B20B0 (8 B) to a 28-byte helper in the RomAllocator space that returns to 0x080B20B8 or 0x080B20F8', 'always', [], 'hook+code', P('5301-5302 (ne stmt 84-85), 8572-8588 (ta), class 11570-11574 (na)')],
  // Gap G1: runtime labels of the stages that only complete on a structure-sane input (a real ROM, or the
  // [DEBUG-SYNTH-WORLD] buffer of tools/re/golden-synth-world.js, where they were first observed). When a
  // sweep contains one of these labels, the STATIC (code-reading) entry with the same `stage` is dropped.
  [/EnemyRandomizer\$\.Fk/, 'EnemyRandomizer: enemy entity id (+6) and params (+8/+10) rewritten in the room entity lists reached by BFS from 0x0850EF9C / 0x0852320C', 'enemy', ['!Vanilla'], 'table', P('1778-1790, bt 1209-1284, ne 2200'), 'EnemyRandomizer'],
  [/EnemyGuarenteeSoul\$\.jp/, 'EnemyGuarenteeSoul: hook 0x080684EC (8 B) + 110 x 8 B (room, instance) table and code from 0x08702C00', 'soulGuaren', ['true'], 'hook+code+table', P('11624-11669, ne 2203'), 'EnemyGuarenteeSoul'],
  [/DoorRandomizer\$\.jp/, 'DoorRandomizer: door records of paired left/right edge doors swap u32 +0 (destination) and u16 +6..+13', 'area', ['DoorRandom'], 'table', P('1705-1766 (Dt 1171-1173), ne 2206'), 'DoorRandomizer'],
  [/^Zt#81@/, 'WeaponStatRando: weapon records (0x08505D3C, 59 x 28 B), icon tiles recoloured in place (via 0x084F1060), new description strings from 0x0870E000 + string-table pointers #123+i', 'weaponstat', ['Random', 'RandomExcludeStarter'], 'table+gfx+text', P('5158-5220'), 'WeaponStatRando'],
  // ConsumableStatRando (new in 20260913) is an inline function of ne (stmt 83.0), so its label is the bare statement.
  [/^Zt#83\.0@/, 'ConsumableStatRando (Update 101): consumable records (0x08505B3C, 25 x 16 B, amount u16 at +10) rescaled, icon tiles recoloured in place (via 0x084F1060), new name strings in the RomAllocator space + string-table pointers #91+i of 0x08506B38, built-in object m17 "consumable_status" + its status list in the allocator, hook 0x0804B82C (8 B, menu use-item call) to a stub that calls consumable_use_with_status', 'consumstat', ['Random'], 'hook+code+table+gfx+text', P('5221-5300 (ne stmt 83.0), 8557-8566 (Jo, accessor Qo), class 11554-11558, 9550-9552 (Mu: cI/bI)'), 'ConsumableStatRando'],
  [/PaletteRando\$\.Fk/, 'PaletteRando: every room palette block (16 colours x n) HSL-rotated in place', 'palette', ['!Vanilla'], 'gfx', P('12661-12717'), 'PaletteRando'],
  [/MusicPitchRando\$\.Fk/, 'MusicPitchRando: MP2K note-key bytes of songs 1-28, 31-33, 35 rewritten in place', 'music', ['!Vanilla'], 'table', P('12560-12640'), 'MusicPitchRando'],
];

// Not observable on synthetic data (stage throws before writing) -> code reading.
const STATIC = [
  { stage: 'EnemyRandomizer', start: 0x0850EF9C, end: 0x0850EFA0, feature: 'EnemyRandomizer: rewrites enemy entities inside room entity lists reached from the area root pointers 0x0850EF9C / 0x0852320C (data-dependent locations)', optionKey: 'enemy', optionValues: ['!Vanilla'], kind: 'table', addressKind: 'data-dependent', status: 'INFERRED', evidence: P('1301-1307 (EnemyRandomizer$ constructor gt, accessor vt), class 1799, ne 2200') },
  { stage: 'EnemyGuarenteeSoul', start: 0x08702C00, end: 0x08702C00, feature: 'EnemyGuarenteeSoul (size unknown): tables + code block from 0x08702C00 + hook around 0x080684EC (returns 0x080684F4 / 0x0806852C) + enemy location table', optionKey: 'soulGuaren', optionValues: ['true'], kind: 'hook+code', addressKind: 'fixed', status: 'INFERRED', evidence: P('11624-11669, 8629-8636') },
  { stage: 'EnemyGuarenteeSoul', start: 0x080684EC, end: 0x080684F4, feature: 'EnemyGuarenteeSoul hook site: ldr r2,=code; bx r2; .word (8 bytes, 0x080684EC is 4-aligned)', optionKey: 'soulGuaren', optionValues: ['true'], kind: 'hook', addressKind: 'fixed', status: 'VERIFIED-code', evidence: P('11664-11666') },
  { stage: 'WeaponStatRando', start: 0x0870E000, end: 0x0870E000, feature: 'WeaponStatRando (size unknown): new weapon icon graphics/palettes appended from 0x0870E000; weapon table entries (0x08505D3C, 28 bytes each, 59 weapons) and icon pointers rewritten', optionKey: 'weaponstat', optionValues: ['Random', 'RandomExcludeStarter'], kind: 'table+gfx', addressKind: 'fixed-base', status: 'INFERRED', evidence: P('5160-5220') },
  { stage: 'WeaponStatRando', start: 0x08505D3C, end: 0x08505D3C + 59 * 28, feature: 'WeaponStatRando: weapon table (59 x 28 bytes, Ou().eI/dI/lV)', optionKey: 'weaponstat', optionValues: ['Random', 'RandomExcludeStarter'], kind: 'table', addressKind: 'fixed', status: 'INFERRED', evidence: P('9550-9552 (Mu), 5160-5220') },
  { stage: 'ConsumableStatRando', start: 0x08505B3C, end: 0x08505B3C + 25 * 16, feature: 'ConsumableStatRando: consumable table (25 x 16 bytes, items 0..24 Potion..Spoiled Milk, Ou().cI/bI); amount u16 at +10 of the rolled items, name pointers #91+i of 0x08506B38 and icon tiles (via 0x084F1060) rewritten', optionKey: 'consumstat', optionValues: ['Random'], kind: 'table+gfx+text', addressKind: 'fixed', status: 'INFERRED', evidence: P('9550-9552 (Mu), 5221-5300') },
  { stage: 'ConsumableStatRando', start: 0x0804B82C, end: 0x0804B834, feature: 'ConsumableStatRando hook site: ldr r2,=stub; bx r2; .word (8 bytes; the stub calls consumable_use_with_status and returns to 0x0804B834)', optionKey: 'consumstat', optionValues: ['Random'], kind: 'hook', addressKind: 'fixed', status: 'VERIFIED-code', evidence: P('5283-5295') },
  { stage: 'MusicPitchRando', start: 0x0827CD38, end: 0x0827CD38, feature: 'MusicPitchRando: song table root 0x0827CD38; transposes MP2K song data in place (data-dependent)', optionKey: 'music', optionValues: ['!Vanilla'], kind: 'table', addressKind: 'data-dependent', status: 'INFERRED', evidence: P('12560-12640, 8848-8854') },
  { stage: 'PaletteRando', start: 0x0850EF9C, end: 0x0850EF9C, feature: 'PaletteRando: walks all rooms from 0x0850EF9C / 0x0852320C and HSL-rotates every room palette in place (data-dependent)', optionKey: 'palette', optionValues: ['!Vanilla'], kind: 'table', addressKind: 'data-dependent', status: 'INFERRED', evidence: P('12661-12717, 8864-8866') },
  { start: 0x08506B38 + 374 * 4, end: 0x08506B38 + 377 * 4, feature: 'Dracula-soul book texts: string pointer table entries 374..376 of 0x08506B38; texts overwritten in place (data-dependent)', optionKey: 'always', optionValues: [], kind: 'text', addressKind: 'fixed table / data-dependent text', status: 'INFERRED', evidence: P('4998-5001, 8712-8783, 8784-8786, 1201-1203') },
  { start: 0x08651200, end: 0x08651200, feature: 'DoubleChaos relocated entity lists (length = both chaos-room lists + extras; data-dependent)', optionKey: 'chaos', optionValues: ['Double'], kind: 'data', addressKind: 'fixed-base', status: 'VERIFIED-code', evidence: P('8590-8592, 11575-11590') },
  { start: 0x084F1060, end: 0x084F1060, feature: 'HidePickups: two 64-byte icon tiles written through the icon-graphics pointer table 0x084F1060 (gs, icon index 181); location data-dependent (pointer-sane run wrote 0x0813A248/0x0813A448)', optionKey: 'hidePickups', optionValues: ['true'], kind: 'gfx', addressKind: 'data-dependent', status: 'VERIFIED (pointer-sane synthetic run)', evidence: P('9186 (gs), 12230-12250') },
  { start: 0x0850EF9C, end: 0x0850EF9C, feature: 'PickupsEncode: XOR-encodes item id/kind of every pickup entity of every room (data-dependent)', optionKey: 'obfPickups', optionValues: ['true'], kind: 'table', addressKind: 'data-dependent', status: 'VERIFIED-code', evidence: P('12790-12825') },
  { start: 0x0870A800, end: 0x0870A81C, feature: 'Hide pickups: code block (28 B)', optionKey: 'hidePickups', optionValues: ['true'], kind: 'code', addressKind: 'fixed', status: 'VERIFIED (pointer-sane synthetic run, fuse-rom-writes.js listing --fill P)', evidence: P('12230-12250') },
  { start: 0x08044174, end: 0x0804417C, feature: 'Hide pickups: hook ldr r0,=0x0870A801; bx r0; .word', optionKey: 'hidePickups', optionValues: ['true'], kind: 'hook', addressKind: 'fixed', status: 'VERIFIED (pointer-sane synthetic run)', evidence: P('12242-12246') },
  { stage: 'DoorRandomizer', start: 0x0850EF9C, end: 0x0850EF9C, feature: 'DoorRandomizer: rewrites door records (data-dependent)', optionKey: 'area', optionValues: ['DoorRandom'], kind: 'table', addressKind: 'data-dependent', status: 'INFERRED', evidence: P('1770 (class), ne 2206') },
];

// Fuse-owned free space. start = base constant in code; end = next base (the slot Fuse reserves) unless noted.
const FREE = [
  [0x08651200, 0x086FF000, 'DoubleChaos relocated chaos-room entity lists (ea.fT)', 'chaos=Double', P('8591')],
  [0x086FF000, 0x08700000, 'StartTeleport code (92 B used)', 'telestart', P('13324')],
  [0x08700000, 0x08700C00, 'ShopSouls / Hammer shop tables + code (is, 0x087000E8..0x0870030C code observed)', 'always (shop); grows with shopSouls', P('9006')],
  [0x08700C00, 0x08701000, 'CharInitHook code (28-92 B)', 'startshop|startacc|backdash|startyellow', P('11476')],
  [0x08701000, 0x08701400, 'RequireAllSouls code (60 B)', 'reqallsouls', P('12829')],
  [0x08701400, 0x08701800, 'ChecksumDisplay table (48 B) + code (84 B)', 'always', P('11510')],
  [0x08701800, 0x08702000, 'WrongWarpReset code (80 B)', 'noww', P('13409')],
  [0x08702000, 0x08702400, 'PickupsEncode 256-byte key table + code (348 B)', 'obfPickups', P('12791')],
  [0x08702400, 0x08702800, 'MajorCounter tables + code (~435 B, size data-dependent)', 'majctr', P('12360')],
  [0x08702800, 0x08702C00, 'BaloreKnockback code (big toss) (136-188 B)', 'bigtoss', P('11262 (e.w(141568e3))')],
  [0x08702C00, 0x08704000, 'EnemyGuarenteeSoul code/tables', 'soulGuaren', P('11625')],
  [0x08704000, 0x08708000, 'EnemyStatRando new strings', 'enemystat', P('11722')],
  [0x08708000, 0x0870A400, 'Grahm SoulBossObjectives check code (48 B)', 'grahm=SoulBossObjectives', P('4953')],
  [0x0870A400, 0x0870A800, 'ChaosEyeRespawn code (132 B)', 'eyes', P('11424')],
  [0x0870A800, 0x0870AC00, 'HidePickups code (28 B)', 'hidePickups', P('12231')],
  [0x0870AC00, 0x0870AE00, 'WoodenDoorFailsafe code (88 B)', 'always', P('13371')],
  [0x0870AE00, 0x0870B000, 'BuerBaelFix code (196 B)', 'always', P('11358')],
  [0x0870B000, 0x0870B200, 'DropOnceOnly code (64 B)', 'dropOnce', P('11594')],
  [0x0870B200, 0x0870B400, 'BonePillarFix code (24 B)', 'always', P('11334')],
  [0x0870B400, 0x0870B600, 'MinotaurFix code (44 B)', 'always', P('12525')],
  [0x0870B600, 0x0870B800, 'FlameSpawnFix: AppendLink of m22 entity_snap_ground (220 B)', 'always', P('12029')],
  [0x0870B800, 0x0870D000, 'GraphicsAllocFixes: bx-r1 helper + 71 wrappers (0x0870B800..0x0870CBBB observed)', 'always', P('12062')],
  [0x0870D000, 0x0870DC00, 'LevelExperiance code (BossLevels / curves)', 'levelexp', P('12267')],
  [0x0870DC00, 0x0870E000, 'TempHitboxFix: AppendLink of m21 engine_platform_register (104 B)', 'always', P('13355')],
  [0x0870E000, 0x0870F000, 'WeaponStatRando icon graphics/palettes', 'weaponstat', P('5161')],
  [0x0870F000, 0x087AC000, 'gbautils.RomAllocator(0x0870F000, 0x9D000): AppendLink objects m20 (PickupReserveSlots), m18 (MinotaurFakeOut), m23 (EnemyNamePopup), ConsumableStatRando names/status list + m17 consumable_status, m19 (NemesisFix) + their stubs, then the DiscArmorFreezeFix helper (28 B), allocated in that call order', 'enemy / enemystat / consumstat / always', P('1948, 5221-5300, 8572-8588')],
];

function build(sweepDir) {
  const cat = catalog(sweepDir);
  // per (label, offset) -> set of config ids (fill A) that wrote it
  const who = new Map();
  for (const [id, fills] of loadSweep(sweepDir)) {
    if (!fills.A) continue;
    for (const r of fills.A.ranges) {
      const key = r.labels.join(' | ');
      const st = parseInt(r.start, 16);
      for (let i = 0; i < r.len; i++) { const k = key + '@' + (st + i); if (!who.has(k)) who.set(k, new Set()); who.get(k).add(id); }
    }
  }
  const writtenBy = (label, s, e) => {
    const ids = new Set();
    for (let a = s; a < e; a++) { const w = who.get(label + '@' + a); if (w) for (const id of w) ids.add(id); }
    const opts = [...ids].filter((x) => x !== 'default' && !x.startsWith('preset:')).sort();
    const presets = [...ids].filter((x) => x.startsWith('preset:')).map((x) => x.slice(7)).sort();
    return { inDefault: ids.has('default'), optionValues: opts, presets };
  };
  const patchedRanges = [];
  const unmatched = [];
  const observedStages = new Set();
  for (const l of cat.labels) {
    const f = FEATURES.find(([re]) => re.test(l.label.split(' | ')[0]) || re.test(l.label));
    if (!f) { unmatched.push(l.label); continue; }
    if (f[6]) observedStages.add(f[6]); // Gap G1: stage observed at runtime -> its STATIC entry is superseded
    const useRanges = l.unstableBytes === 0 && l.addressKind !== 'unknown' ? l.ranges : l.stableRanges;
    const isAllocator = (s) => s >= 0x0870F000 && s < 0x087AC000;
    for (const r of useRanges) {
      const s = parseInt(r.start, 16);
      const wb = writtenBy(l.label, s, parseInt(r.end, 16));
      patchedRanges.push({
        start: r.start, end: hex(parseInt(r.end, 16) - 1), endExclusive: r.end, len: r.len,
        fileStart: '0x' + (s - 0x08000000).toString(16).toUpperCase(),
        feature: f[1], optionKey: f[2], optionValues: f[3], kind: f[4],
        addressKind: isAllocator(s) ? 'allocator (position depends on enabled features)' : (l.contentDependsOnRom ? 'fixed address, ROM-dependent content' : 'fixed'),
        status: 'VERIFIED (runtime trace)',
        label: l.label, observedInConfigs: l.nConfigs,
        writtenWhen: wb.inDefault ? 'default settings (always or default value)' : (wb.optionValues.length ? wb.optionValues.join(' | ') : 'presets only'),
        presets: wb.presets,
        evidence: f[5] + '; trace label ' + l.label.split(' > ')[0],
      });
    }
    if (l.unstableBytes) patchedRanges.push({ start: null, end: null, len: l.unstableBytes, feature: f[1] + ' [additional ROM-content-dependent writes not listed]', optionKey: f[2], optionValues: f[3], kind: f[4], addressKind: 'data-dependent', status: 'VERIFIED (exists) / addresses unknown without a real ROM', label: l.label, evidence: f[5] });
  }
  for (const s of STATIC.filter((x) => !x.stage || !observedStages.has(x.stage))) patchedRanges.push({ ...s, start: hex(s.start), end: hex(Math.max(s.start, s.end - 1)), endExclusive: hex(s.end), len: s.end - s.start, fileStart: '0x' + (s.start - 0x08000000).toString(16).toUpperCase() });
  patchedRanges.sort((a, b) => (a.start === null) - (b.start === null) || (parseInt(a.start, 16) - parseInt(b.start, 16)));
  // free space: observed max write per region
  const freeSpaceRegions = FREE.map(([s, e, usedBy, opt, ev]) => {
    let maxEnd = null;
    for (const r of patchedRanges) { if (!r.start || !/^VERIFIED/.test(r.status) || !r.len) continue; const a = parseInt(r.start, 16), b = parseInt(r.endExclusive || r.end, 16); if (a >= s && a < e) maxEnd = Math.max(maxEnd || 0, b); }
    return { start: hex(s), end: hex(e - 1), endExclusive: hex(e), size: e - s, usedBy, optionKey: opt, observedUsedEnd: maxEnd ? hex(maxEnd) : null, evidence: ev };
  });
  return { patchedRanges, freeSpaceRegions, unmatched, configs: cat.attribution.length + 1 };
}

if (require.main === module) {
  const [dir, out] = process.argv.slice(2);
  const r = build(dir);
  const doc = {
    meta: {
      subject: 'Fuse "Aria of Sorrow Randomizer 2" beta (https://aosrando.surge.sh/beta/, page version 20260913) - ROM areas written by the randomizer',
      generatedBy: 'node tools/re/fuse-rom-usage-build.js <sweepDir> docs/re/fuse-rom-usage.json  (sweep: node tools/re/fuse-rom-writes.js sweep --out <sweepDir>)',
      configsTraced: r.configs,
      addresses: 'GBA bus addresses (0x08000000 = file offset 0). end = last byte (inclusive); endExclusive = end + 1.',
      caveats: [
        'Synthetic ROMs only (no game ROM): stages that follow vanilla pointers either fail or write at meaningless addresses; those are listed as STATIC / data-dependent entries.',
        'With a relink (Obj/Tar) patch loaded, every address >= the first insertion point is shifted by RelinkRebaseConfig (see docs/re/fuse-patches.md section 6.5); this file describes the non-relinked case.',
        'IPS "After" patches are applied on top of these writes; IPS "Before" patches are overwritten by them.',
        'RomAllocator region 0x0870F000-0x087AC000: object placement depends on which features run (allocation order PickupReserveSlots, MinotaurFakeOut, EnemyNamePopup, ConsumableStatRando, NemesisFix, DiscArmorFreezeFix).',
        'Relink + chaos=Double: appended relink data starts at rebased 0x086511E8 while DoubleChaos writes from rebased 0x08651200 (only 0x18 bytes later) - see fuse-patches.md section 6.6.',
      ],
      seeAlso: 'docs/re/fuse-patches.md',
    },
    freeSpaceRegions: r.freeSpaceRegions,
    patchedRanges: r.patchedRanges,
  };
  if (r.unmatched.length) console.error('unmatched labels:', r.unmatched);
  fs.writeFileSync(out || path.join(__dirname, '..', '..', 'docs', 're', 'fuse-rom-usage.json'), JSON.stringify(doc, null, 1));
  console.error(`patchedRanges ${r.patchedRanges.length}, freeSpaceRegions ${r.freeSpaceRegions.length}`);
}
module.exports = { build, FEATURES, STATIC, FREE };
