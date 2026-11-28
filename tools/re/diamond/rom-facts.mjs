#!/usr/bin/env node
// rom-facts.mjs - verifies DiamondSoul knowledge-base facts against the user's clean AoS (USA) ROM.
//
// Reads the ROM at run time (never copies it). Writes docs/re/diamond/rom-facts.json with ADDRESSES,
// SIZES, COUNTS and short decoded values only (pointers, small constants, one-line disassembly of an
// instruction) - no data dumps, no graphics, no text.
//
// What it checks / derives:
//   identity     size, CRC32, MD5 (== MD5 of the image Xanthus analysed in Ghidra -> his addresses apply)
//   pointers     key words: sector list, RAM base pointer, HP-display update pointer (Xanthus hook) ...
//   functions    first instruction of every function the KB cites (push/expected shape)
//   enemies      enemy DNA table 0x080E9644: create/update pointers of all 113 ids vs DSVEdit's function
//                list and Xanthus's Ghidra names -> proves the enemy-id table
//   rooms        every room of every sector (list at 0x0850EF08): boss entities, boss doors, save/warp
//                rooms, swarm-enemy spawners; door neighbours of each boss room (antechamber candidates)
//   xrefs        BL call sites / literal-pool references of selected functions (Init_Player, BoneDragon ...)
//   hardmode     code that reads GameMode (RAM 0x020000A1, high nibble = hard mode)
//   freeSpace    runs of 0xFF/0x00 padding >= 256 bytes in the ROM
//   ramRefs      aligned literal words pointing into EWRAM/IWRAM (code region), histogram per 4 KiB page
//
// Usage: node tools/re/diamond/rom-facts.mjs [--rom <path>] [--out <path>] [--print]
//        ROM path also from $AOS_ROM or ./.dev-rom-path

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { decode } = require(path.join(ROOT, 'tools/re/thumb-disasm.js'));

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
let romPath = opt('--rom', process.env.AOS_ROM);
if (!romPath && fs.existsSync(path.join(ROOT, '.dev-rom-path'))) romPath = fs.readFileSync(path.join(ROOT, '.dev-rom-path'), 'utf8').trim();
if (!romPath) { console.error('need --rom <clean AoS USA ROM> (or AOS_ROM / .dev-rom-path)'); process.exit(2); }
const OUT = opt('--out', path.join(ROOT, 'docs/re/diamond/rom-facts.json'));

const rom = fs.readFileSync(romPath);
const ROM_BASE = 0x08000000;
const H = (n, w = 8) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(w, '0');
const inRom = (a) => a >= ROM_BASE && a < ROM_BASE + rom.length;
const u8 = (a) => rom[a - ROM_BASE];
const u16 = (a) => rom.readUInt16LE(a - ROM_BASE);
const s16 = (a) => rom.readInt16LE(a - ROM_BASE);
const u32 = (a) => rom.readUInt32LE(a - ROM_BASE);
const insn = (a) => { const d = decode(u16(a), u16(a + 2), a); return d.text; };

// ---------------------------------------------------------------- identity
const identity = {
  size: rom.length,
  crc32: H(zlib.crc32 ? zlib.crc32(rom) : crc32(rom)),
  md5: crypto.createHash('md5').update(rom).digest('hex'),
  sha1: crypto.createHash('sha1').update(rom).digest('hex'),
};
function crc32(buf) { let c, crc = 0xFFFFFFFF; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xFF; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xFFFFFFFF) >>> 0; }
const symbols = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/diamond/aos-symbols.json'), 'utf8'));
identity.expectedCrc32 = '0x35536183';
identity.ghidraExportMd5 = symbols.meta.program['Executable MD5'];
identity.sameImageAsGhidraExport = identity.md5 === identity.ghidraExportMd5;
identity.cleanUsa = identity.crc32 === '0x35536183';
const fnByAddr = new Map(symbols.functions.map((f) => [parseInt(f.addr, 16), f]));
const fnSorted = symbols.functions.map((f) => [parseInt(f.addr, 16), parseInt(f.end, 16), f]).sort((a, b) => a[0] - b[0]);
function fnContaining(a) {
  let lo = 0, hi = fnSorted.length - 1, best = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (fnSorted[m][0] <= a) { best = m; lo = m + 1; } else hi = m - 1; }
  if (best < 0) return null;
  const [s, e, f] = fnSorted[best];
  return a <= e ? f : null; // ranges may be non-contiguous; end = last byte of last range
}

// ---------------------------------------------------------------- pointers / constants
const checks = [];
function check(id, claim, addr, fn, expect) {
  const actual = fn(addr);
  const ok = expect === undefined ? true : (typeof expect === 'function' ? expect(actual) : actual === expect);
  checks.push({ id, claim, addr: H(addr), value: typeof actual === 'number' ? H(actual) : actual, ok });
}
check('sectorList', 'word = pointer to the sector (area) list used by GetRoomPointer 0x08001980', 0x08001990, u32, 0x0850EF08);
check('ramBasePtr', 'word "PointerToGameObject" = EWRAM base 0x02000000; most game code reads RAM as [0x084F0B14]+offset', 0x084F0B14, u32, 0x02000000);
check('hpDisplayUpdatePtr', 'literal pool of CreatePlayerHPDisplay (ldr r2 at 0x080430B2): update fn of the HP-display entity = HPDisplayUpdate|1; Xanthus redirects it to his per-frame hook list', 0x08043104, u32, 0x0804306D);
check('hpDisplaySlotRange', 'CreatePlayerHPDisplay asks GetEntitySlot for slots 0x16..0x19 (restricted range)', 0x080430B4, (a) => `${insn(a)} ; ${insn(a + 2)}`, (v) => /#22/.test(v) && /#25/.test(v));
check('newGameSector', 'new-game default sector index byte (DSVEdit)', 0x084F0D8C, u8);
check('newGameRoom', 'new-game default room index byte (DSVEdit)', 0x084F0D8D, u8);
check('newGameX', 'new-game default X (DSVEdit)', 0x084F0D92, u16);
check('newGameY', 'new-game default Y (DSVEdit)', 0x084F0D94, u16);
check('initPlayerLevelCheck', 'Init_Player 0x08014548 takes the new-game path only when u8 [base+0x13279] (player level) == 0', 0x0801454E, (a) => [0, 2, 4, 6, 8].map((o) => insn(a + o)).join(' ; '), (v) => /ldrb r4/.test(v) && /bne/.test(v));
check('initPlayerLevelLiteral', 'literal 0x00013279 (offset of player level) used by Init_Player', 0x08014600, u32, 0x00013279);
check('initPlayerSaveRoomSector', 'Init_Player new game: strb r3(=0) to [base+0x9E] (save sector) and [base+0x9F] (save room)', 0x080145C2, (a) => `${insn(a)} ; ${insn(a + 2)} ; ${insn(a + 6)}`, (v) => /#158/.test(v) && /#159/.test(v));
check('initPlayerPositions', 'Init_Player new game: cam X 0x02000334 := 0x110 (movs #136,lsls #1), cam Y 0x02000336 := 0x230, player X 0x02000338 := 0xD0, player Y 0x0200033A := 0x6F', 0x080145D4, (a) => `${insn(a)} ; ${insn(a + 2)}`, (v) => /#136/.test(v));
check('charInitHookSite', 'Fuse CharInitHook overwrites these 8 bytes (movs r4,#206; lsls r4,#2; adds r2,r1,r4; movs r0,#208) and returns to 0x080145EC', 0x080145E4, (a) => [0, 2, 4, 6].map((o) => insn(a + o)).join(' ; '), (v) => /#206/.test(v) && /#208/.test(v));
check('startWeaponImm', 'Init_Player: EquipInitialItems(2, 0) - starting weapon id immediate (Fuse startweap writes this byte)', 0x08014576, (a) => insn(a), (v) => /movs r1, #0/.test(v));
check('equipInitialItems', 'EquipInitialItems 0x0804B26C is BL-called 3x by Init_Player', 0x08014578, (a) => insn(a), (v) => /0x804B26C/i.test(v));
check('bossOrbCreate', 'Create_BossOrb (heal orb after boss death) first instruction', 0x080D6EF8, insn);
check('qolGearResetSite', 'QoL gear reset hook site 0x080D7078 (BL) - vanilla instruction there', 0x080D7078, (a) => `${insn(a)} ; ${insn(a + 2)}`);
check('fuseBossLevelSite', 'Fuse levelexp=BossLevels hook site 0x080D7080 - vanilla instruction there', 0x080D7080, (a) => `${insn(a)} ; ${insn(a + 2)}`);
check('chaosOrbSlotRange', 'Create_Chaos_Orb uses particle slot range 0x49..0xCF (Xanthus hyper mode changes these bytes)', 0x080A5284, (a) => `${insn(a)} ; ${insn(a + 2)}`, (v) => /#73/.test(v) && /#207/.test(v));
check('baloreLittleBatsSpawn', 'Balore little-bat spawn call site that Xanthus NOPs in hyper mode', 0x080B6842, (a) => insn(a));
check('antiManipSeed', 'Fuse anti-manip word 0x080041A4 is stored to the RNG seed 0x02000008 (ldr =0x084F0B14; ldr; ldr =[0x080041A4]; str r0,[r1,#8])', 0x08004164, (a) => [0, 2, 4, 6].map((o) => insn(a + o)).join(' ; '), (v) => v.includes('str r0, [r1, #8]'));
check('stringTableLanguage', 'GetStringByIndex: language word [base+0x4D0] selects section +0 / +0x3C4 (==2, French) / +0x788 (==3, German) of string table 0x08506B38', 0x0804143E, (a) => [0, 2, 0x1A, 0x20].map((o) => insn(a + o)).join(' ; '), (v) => /#154/.test(v) && /#241/.test(v));

// Functions cited by the KB: verify the entry decodes to a push/expected first instruction.
const KB_FUNCS = {
  0x080001F4: 'GameLoop?', 0x08000500: 'UpdateGameState', 0x08000A90: 'Rand', 0x08000B64: 'UpdateEntities', 0x08000DA0: 'GetEntitySlot',
  0x08000E14: 'DeleteEntity', 0x08001980: 'GetRoomPointer', 0x08001D94: 'CheckWallCollisionAtPoint?', 0x08001FE8: 'GetCollisionData',
  0x0800BEC0: 'GameState_InGame_Update', 0x0800F1FC: 'Load_Entity (LoadRoomEntity)', 0x0800F678: 'LoadRoomEntities', 0x0800F92C: 'PreloadRoomEnemies',
  0x0800F9EC: 'LoadRoom?', 0x08011B2C: 'Change_Room', 0x08011F44: 'TeleportPlayer', 0x08012744: 'LoadSave', 0x08014548: 'Init_Player',
  0x08014628: 'InitSomaEntity', 0x0801B0D8: 'SomaUpdate', 0x08019478: 'UseSoul', 0x080197B4: 'UseWeapon', 0x080213BC: 'Reset_Player_Stats (heal)',
  0x08021654: 'DamagePlayer', 0x08021FEC: 'Heal_Player', 0x08033CAC: 'Player_Level_Up', 0x08033DA4: 'Init_Player_Stats', 0x0803B924: 'LoadSprite',
  0x0803C7B4: 'LoadOBJPalette (DSVEdit)', 0x080421AC: 'CheckCollisions', 0x0804306C: 'HPDisplayUpdate', 0x080430B0: 'CreatePlayerHPDisplay',
  0x0804459C: 'SpawnSoul', 0x08044980: 'SpawnSoulContainer', 0x08045CEC: 'Particle_Create', 0x0804AD9C: 'Update_Player_Stats?',
  0x0804B26C: 'EquipInitialItems', 0x0804B314: 'GetEquippedItem', 0x0804DFAC: 'BossDoorCreate', 0x0804E0F8: 'BossDoorUpdate',
  0x080681D8: 'LoadRoomEntityOBJPalette (DSVEdit)', 0x080683BC: 'EnemyCheckDrops', 0x0806AF98: 'GroundEntity', 0x0806B04C: 'InitializeEnemyFromDNA',
  0x0806B7D8: 'CalcDamageToEnemy', 0x0806DFF8: 'GetRoomEntitySlot? (DSVEdit) / GetEntityRelated', 0x0806E0D0: 'LoadSpriteAndAssets (DSVEdit)',
  0x0806E218: 'DamageEnemy', 0x0806E29C: 'CheckPlayerClose', 0x080A1E38: 'ChaosCreate', 0x080A4340: 'ChaosUpdate', 0x080A49E0: 'Chaos2_Update',
  0x080A5270: 'Create_Chaos_Orb', 0x080A57BC: 'BoneDragonCreate', 0x080A5A7C: 'BoneDragonUpdate', 0x080B5C38: 'BaloreCreate', 0x080B5DC0: 'BaloreUpdate',
  0x080BF2E8: 'DeathCreate', 0x080BF5FC: 'DeathUpdate', 0x0809C6BC: 'LegionCreate', 0x0809C5E8: 'LegionUpdate', 0x08081C10: 'HeadHunterCreate',
  0x08081B10: 'HeadHunterUpdate', 0x0808A43C: 'GreatArmorCreate', 0x0808A224: 'GreatArmorUpdate', 0x080A8328: 'BigGolemCreate', 0x080A8224: 'BigGolemUpdate',
  0x080CFAB0: 'JuliusBelmontCreate', 0x080CFED0: 'JuliusBelmontUpdate', 0x080D2424: 'GrahamCreate', 0x080D5DF4: 'GrahamUpdate', 0x080D52A8: 'GrahamSpinningFireballsCreate',
  0x080D6EF8: 'Create_BossOrb', 0x080D6B0C: 'Update_BossOrb', 0x080D7308: 'SpawnSoulForBoss (DSVEdit)', 0x080D7910: 'PlaySound', 0x080D8128: 'Divide', 0x080DAA00: 'RandClampToMax',
  0x08074B38: 'Winged_Skeleton_Create', 0x08074910: 'Winged_Skeleton_Update', 0x08089D54: 'EnemyGhostCreate (DSVEdit)', 0x08089AF8: 'EnemyGhostUpdate (DSVEdit)',
  0x080938E8: 'EnemyMedusaHeadCreate (DSVEdit)', 0x08093714: 'MedusaHeadUpdate', 0x08013EEC: 'PlaySong', 0x08013960: 'RoomChangeMusic?',
};
const functions = [];
for (const [a, label] of Object.entries(KB_FUNCS)) {
  const addr = Number(a);
  const first = insn(addr);
  const g = fnByAddr.get(addr);
  functions.push({ addr: H(addr), label, ghidra: g ? g.name : null, ghidraMode: g ? g.mode : null, first, pushLr: /^push \{.*lr\}/.test(first) });
}

// ---------------------------------------------------------------- enemies
const dsvDir = path.join(ROOT, 'research/DSVEdit-master/docs');
const enemyNames = {};
for (const line of fs.readFileSync(path.join(dsvDir, 'lists/AoS Enemies.txt'), 'utf8').split(/\r?\n/)) {
  const m = /^([0-9A-F]{2}) (.+?)\s*$/.exec(line); if (m) enemyNames[parseInt(m[1], 16)] = m[2];
}
const dsvFuncs = {};
for (const line of fs.readFileSync(path.join(dsvDir, 'asm/AoS Functions.txt'), 'utf8').split(/\r?\n/)) {
  const m = /^([0-9A-F]{8}) Enemy(.+?)(Create|Update)\s*$/.exec(line);
  if (m) { const k = m[2].toLowerCase(); (dsvFuncs[k] ||= {})[m[3].toLowerCase()] = parseInt(m[1], 16); }
}
const ENEMY_TABLE = 0x080E9644, ENEMY_REC = 0x24, ENEMY_COUNT = 113;
const BOSS_FLAG = { 0x21: 0x0800, 0x36: 0x0400, 0x3C: 0x8000, 0x45: 0x1000, 0x6A: 0x0010, 0x6B: 0x0002, 0x6C: 0x0020, 0x6D: 0x0040, 0x6E: 0x0004, 0x6F: 0x0001, 0x70: 0x0080, 0x15: 0x0100 };
// stats are kept only for the enemies the DiamondSoul mods are about (citations, not a table dump)
const MOD_IDS = new Set([0x0E, 0x13, 0x14, 0x1D, 0x39, 0x15, 0x21, 0x36, 0x3C, 0x45, 0x6A, 0x6B, 0x6C, 0x6D, 0x6E, 0x6F, 0x70]);
const enemies = [];
let enemyPtrMatches = 0, enemyPtrCompared = 0;
for (let id = 0; id < ENEMY_COUNT; id++) {
  const rec = ENEMY_TABLE + id * ENEMY_REC;
  const create = u32(rec), update = u32(rec + 4);
  const name = enemyNames[id];
  const key = (name || '').replace(/[^A-Za-z-]/g, '').toLowerCase();
  const dsv = dsvFuncs[key] || dsvFuncs[key.replace(/-/g, '')] || {};
  const cmp = {};
  for (const k of ['create', 'update']) {
    const v = k === 'create' ? create : update;
    if (dsv[k] !== undefined) { enemyPtrCompared++; cmp[k] = (v & ~1) === dsv[k]; if (cmp[k]) enemyPtrMatches++; }
  }
  const gc = fnByAddr.get(create & ~1), gu = fnByAddr.get(update & ~1);
  enemies.push({
    id, idHex: H(id, 2), name, rec: H(rec), create: H(create), update: H(update),
    ...(MOD_IDS.has(id) ? { vanillaHpAtkDef: [u16(rec + 0x0C), u8(rec + 0x13), u8(rec + 0x14)] } : {}),
    dsvEditMatch: Object.keys(cmp).length ? cmp : null,
    ghidraCreate: gc && gc.named ? gc.name : null, ghidraUpdate: gu && gu.named ? gu.name : null,
    bossFlag: BOSS_FLAG[id] !== undefined ? H(BOSS_FLAG[id], 4) : undefined,
  });
}

// ---------------------------------------------------------------- rooms
const SECTOR_NAMES = ['Castle Corridor', 'Chapel', 'Study', 'Dance Hall', 'Inner Quarters', 'Floating Garden', 'Clock Tower', 'Underground Reservoir', 'The Arena', 'Top Floor', 'Forbidden Area', 'Chaotic Realm'];
const AREA_LIST = u32(0x08001990);
const sectorPtrs = [];
for (let i = 0; ; i++) { const p = u32(AREA_LIST + i * 4); if (!p || !inRom(p) || p === 0) break; sectorPtrs.push(p); if (i > 30) break; }
const rooms = []; const roomByPtr = new Map();
for (let s = 0; s < sectorPtrs.length; s++) {
  const next = sectorPtrs[s + 1];
  for (let r = 0; r < 0x100; r++) {
    const off = sectorPtrs[s] + r * 4;
    if (off === next || off === AREA_LIST) break;
    const p = u32(off);
    if (!p || !inRom(p)) break;
    const room = { sector: s, room: r, ptr: p };
    rooms.push(room); roomByPtr.set(p, room);
  }
}
const SPECIAL = { 0x02: 'bossDoor', 0x1C: 'savePoint', 0x1F: 'warpPoint' };
const SWARM_IDS = { 0x14: 'Winged Skeleton', 0x0E: 'Ghost', 0x39: 'Medusa Head', 0x13: 'Giant Ghost', 0x1D: 'Ghost Dancer' };
const bossEntities = []; const bossDoors = []; const saveRooms = []; const warpRooms = []; const swarmSpawners = [];
let entityTotal = 0;
for (const room of rooms) {
  const p = room.ptr;
  const ents = u32(p + 0x14), doors = u32(p + 0x18), doorCount = u16(p + 0x1C), mapPos = u16(p + 0x22);
  room.map = { x: mapPos & 0x7F, y: (mapPos >> 7) & 0x7F };
  room.doors = [];
  if (inRom(doors)) for (let d = 0; d < doorCount && d < 32; d++) {
    const dest = u32(doors + d * 16);
    const dr = roomByPtr.get(dest);
    room.doors.push(dr ? `${dr.sector}:${dr.room}` : H(dest));
  }
  room.entities = [];
  if (!inRom(ents)) continue;
  for (let e = 0; e < 512; e++) {
    const ea = ents + e * 12;
    const x = s16(ea), y = s16(ea + 2);
    if (x === 0x7FFF) break;
    const type = u8(ea + 5), sub = u8(ea + 6), b7 = u8(ea + 7), varA = u16(ea + 8), varB = u16(ea + 10);
    entityTotal++;
    const ent = { addr: H(ea), x, y, uid: u8(ea + 4), type, sub, byte7: b7, varA, varB };
    if (type === 1 && (sub >= 0x6A || (sub === 0x21 && varA === 1) || (sub === 0x36 && varA === 1) || (sub === 0x3C && varA === 0xF) || (sub === 0x45 && varA === 1) || (sub === 0x15 && varA === 1))) {
      bossEntities.push({ boss: enemyNames[sub], enemyId: H(sub, 2), sector: room.sector, sectorName: SECTOR_NAMES[room.sector] || 'hardcoded', room: room.room, roomPtr: H(p), map: room.map, entity: ent, roomDoorsTo: room.doors, bossFlag: BOSS_FLAG[sub] !== undefined ? H(BOSS_FLAG[sub], 4) : undefined });
    }
    if (type === 2 && SPECIAL[sub]) {
      const rec = { sector: room.sector, room: room.room, roomPtr: H(p), map: room.map, entity: { addr: H(ea), x, y, varA, varB } };
      if (sub === 0x02) bossDoors.push(rec); else if (sub === 0x1C) saveRooms.push(rec); else warpRooms.push(rec);
    }
    if (type === 1 && SWARM_IDS[sub]) swarmSpawners.push({ enemy: SWARM_IDS[sub], id: H(sub, 2), sector: room.sector, room: room.room, roomPtr: H(p), varA, varB, spawner: sub === 0x0E ? (varA || varB) !== 0 : sub === 0x14 ? varB === 1 : sub === 0x39 ? varB >= 2 : false });
  }
}
// boss room neighbours: rooms reachable through the boss room's doors, flag those holding a save/warp point
const saveSet = new Set(saveRooms.map((s) => `${s.sector}:${s.room}`));
const warpSet = new Set(warpRooms.map((s) => `${s.sector}:${s.room}`));
for (const b of bossEntities) {
  b.neighbours = b.roomDoorsTo.map((k) => ({ room: k, save: saveSet.has(k), warp: warpSet.has(k) }));
  b.bossDoorsInNeighbours = bossDoors.filter((d) => b.roomDoorsTo.includes(`${d.sector}:${d.room}`)).map((d) => ({ room: `${d.sector}:${d.room}`, x: d.entity.x, y: d.entity.y, varA: d.entity.varA, varB: d.entity.varB }));
  b.bossDoorsInRoom = bossDoors.filter((d) => d.sector === b.sector && d.room === b.room).map((d) => ({ x: d.entity.x, y: d.entity.y, varA: d.entity.varA, varB: d.entity.varB }));
}

// ---------------------------------------------------------------- xrefs (BL + literal pointers) in code region
const CODE_END = 0x080E0334; // Fuse ReplaceLink GameConfig: code [0x080000C0, 0x080E0334)
const XREF_TARGETS = {
  0x08014548: 'Init_Player', 0x08014628: 'InitSomaEntity', 0x080A57BC: 'BoneDragonCreate', 0x080A5A7C: 'BoneDragonUpdate', 0x080A5270: 'Create_Chaos_Orb',
  0x08045CEC: 'Particle_Create', 0x0804B26C: 'EquipInitialItems', 0x080D6EF8: 'Create_BossOrb', 0x080D7308: 'SpawnSoulForBoss', 0x08011F44: 'TeleportPlayer',
  0x0806B04C: 'InitializeEnemyFromDNA', 0x0800F1FC: 'Load_Entity', 0x0806DFF8: 'GetRoomEntitySlot?', 0x0804306C: 'HPDisplayUpdate', 0x080430B0: 'CreatePlayerHPDisplay',
  0x08074B38: 'Winged_Skeleton_Create', 0x08089D54: 'EnemyGhostCreate', 0x080938E8: 'EnemyMedusaHeadCreate', 0x08081C10: 'HeadHunterCreate', 0x080B5C38: 'BaloreCreate',
  0x080CFAB0: 'JuliusBelmontCreate', 0x080D2424: 'GrahamCreate', 0x080BF2E8: 'DeathCreate', 0x0809C6BC: 'LegionCreate', 0x0808A43C: 'GreatArmorCreate', 0x080A8328: 'BigGolemCreate',
  0x080A1E38: 'ChaosCreate', 0x0804AD9C: 'Update_Player_Stats?', 0x08000DA0: 'GetEntitySlot',
};
const xrefs = {};
for (const t of Object.keys(XREF_TARGETS)) xrefs[t] = { name: XREF_TARGETS[t], bl: [], literal: [] };
for (let a = 0x080000C0; a < CODE_END - 2; a += 2) {
  const hw1 = u16(a), hw2 = u16(a + 2);
  if ((hw1 & 0xF800) === 0xF000 && (hw2 & 0xF800) === 0xF800) {
    const off = (((hw1 & 0x7FF) << 21) >> 9) | ((hw2 & 0x7FF) << 1);
    const tgt = (a + 4 + off) >>> 0;
    if (xrefs[tgt]) { const f = fnContaining(a); xrefs[tgt].bl.push({ at: H(a), in: f ? f.name : null }); }
  }
}
for (let a = 0x08000000; a < 0x08651200; a += 4) {
  const w = u32(a);
  if ((w & 1) && xrefs[w & ~1]) { const f = a < CODE_END ? fnContaining(a) : null; xrefs[w & ~1].literal.push({ at: H(a), in: f ? f.name : (a >= CODE_END ? 'data' : null) }); }
}

// ---------------------------------------------------------------- hard mode reads (GameMode u8 at base+0xA1)
// Pattern: an instruction materialising 0xA1 (adds rX,#0xA1 / movs rX,#0xA1) followed within 4 insns by ldrb.
const hardmode = [];
for (let a = 0x080000C0; a < CODE_END - 8; a += 2) {
  const hw = u16(a);
  if ((hw & 0xF8FF) === 0x30A1 || (hw & 0xF8FF) === 0x20A1) {
    let ld = null;
    for (let k = 1; k <= 4; k++) { const t = insn(a + 2 * k); if (/^ldrb/.test(t)) { ld = H(a + 2 * k); break; } }
    if (!ld) continue;
    // require a recent load of the RAM base pointer literal (0x084F0B14) within 8 insns before
    let base = false;
    for (let k = 1; k <= 8; k++) { const d = decode(u16(a - 2 * k), u16(a - 2 * k + 2), a - 2 * k); if (d.literal !== undefined && inRom(d.literal) && u32(d.literal) === 0x084F0B14) { base = true; break; } }
    const f = fnContaining(a);
    hardmode.push({ at: H(a), ldrb: ld, viaBasePtr: base, in: f ? f.name : null, inEnemy: enemyOf(a) });
  }
}
function enemyOf(a) {
  // nearest enemy create/update entry at or below a (approximate ownership)
  let best = null;
  for (const e of enemies) for (const k of ['create', 'update']) { const v = parseInt(e[k], 16) & ~1; if (v <= a && (!best || v > best.v)) best = { v, n: e.name }; }
  return best && a - best.v < 0x2000 ? best.n : null;
}

// ---------------------------------------------------------------- free space (padding runs)
const freeRuns = [];
for (const fill of [0xFF, 0x00]) {
  let start = -1;
  for (let i = 0; i <= rom.length; i++) {
    const b = i < rom.length ? rom[i] : -1;
    if (b === fill) { if (start < 0) start = i; } else if (start >= 0) {
      const len = i - start;
      if (len >= 256) freeRuns.push({ start: H(ROM_BASE + start), end: H(ROM_BASE + i - 1), endExclusive: H(ROM_BASE + i), size: len, fill: H(fill, 2) });
      start = -1;
    }
  }
}
freeRuns.sort((a, b) => parseInt(a.start, 16) - parseInt(b.start, 16));
// last non-padding byte of the image
let lastUsed = rom.length - 1; while (lastUsed > 0 && (rom[lastUsed] === 0xFF || rom[lastUsed] === 0x00)) lastUsed--;

// ---------------------------------------------------------------- RAM references (literal pools in code)
const ramPages = {}; const ramHigh = []; let ewramMax = 0, iwramMax = 0;
const offsetHigh = [];
for (let a = 0x080000C0; a < CODE_END; a += 4) {
  const w = u32(a);
  if (w >= 0x02000000 && w < 0x02040000) {
    const pg = H(w & ~0xFFF); ramPages[pg] = (ramPages[pg] || 0) + 1; ewramMax = Math.max(ewramMax, w);
    if (w >= 0x02026000) ramHigh.push({ at: H(a), value: H(w), in: (fnContaining(a) || {}).name || null });
  } else if (w >= 0x03000000 && w < 0x03008000) {
    const pg = H(w & ~0xFFF); ramPages[pg] = (ramPages[pg] || 0) + 1; iwramMax = Math.max(iwramMax, w);
  } else if (w >= 0x00026000 && w < 0x00040000) {
    offsetHigh.push({ at: H(a), value: H(w) });
  }
}

const out = {
  meta: {
    generatedBy: 'node tools/re/diamond/rom-facts.mjs --rom <clean AoS USA ROM>',
    note: 'Derived from the user\'s ROM at run time; only addresses, sizes, counts, decoded small values and single-instruction disassembly are stored (no data dumps). VERIFIED = read from this ROM.',
    codeRegion: [H(0x080000C0), H(CODE_END)],
  },
  identity,
  checks,
  functions,
  enemyTable: { base: H(ENEMY_TABLE), recordSize: ENEMY_REC, count: ENEMY_COUNT, dsvEditPointerMatches: `${enemyPtrMatches}/${enemyPtrCompared}`, enemies },
  rooms: {
    areaList: H(AREA_LIST), sectors: sectorPtrs.map((p, i) => ({ index: i, name: SECTOR_NAMES[i], list: H(p), rooms: rooms.filter((r) => r.sector === i).length })),
    roomCount: rooms.length, entityCount: entityTotal,
    bosses: bossEntities, bossDoors, saveRooms: saveRooms.map((s) => `${s.sector}:${s.room}`), warpRooms: warpRooms.map((s) => `${s.sector}:${s.room}`),
    swarmEnemyPlacements: swarmSpawners,
  },
  xrefs: Object.fromEntries(Object.entries(xrefs).map(([k, v]) => [H(Number(k)), v])),
  hardModeReads: hardmode,
  freeSpace: { lastNonPaddingByte: H(ROM_BASE + lastUsed), runs: freeRuns },
  ramRefs: { ewramMaxLiteral: H(ewramMax), iwramMaxLiteral: H(iwramMax), pages: ramPages, ewramLiteralsAbove0x02026000: ramHigh, offsetLiteralsInRange0x26000_0x40000: offsetHigh.length },
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
const bad = checks.filter((c) => !c.ok);
console.log(`identity: crc32 ${identity.crc32} cleanUsa=${identity.cleanUsa} sameAsGhidra=${identity.sameImageAsGhidraExport}`);
console.log(`checks: ${checks.length - bad.length}/${checks.length} ok${bad.length ? ' FAIL: ' + bad.map((c) => c.id).join(',') : ''}`);
console.log(`functions: ${functions.filter((f) => f.pushLr).length}/${functions.length} start with push{..lr}`);
console.log(`enemy table: DSVEdit pointer matches ${enemyPtrMatches}/${enemyPtrCompared}`);
console.log(`rooms: ${rooms.length} in ${sectorPtrs.length} sectors, ${entityTotal} entities, ${bossEntities.length} boss entities, ${bossDoors.length} boss doors`);
console.log(`hard-mode reads: ${hardmode.length}; free runs: ${freeRuns.length}; last non-padding byte ${H(ROM_BASE + lastUsed)}; EWRAM max literal ${H(ewramMax)}`);
console.log(`wrote ${path.relative(ROOT, OUT)}`);
