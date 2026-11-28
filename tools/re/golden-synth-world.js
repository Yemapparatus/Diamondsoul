#!/usr/bin/env node
'use strict';
/*
 * golden-synth-world.js - [DEBUG-SYNTH-WORLD] structure-sane synthetic 8 MiB buffer for Gap G1.
 *
 * Documentation: docs/re/fuse-pipeline.md, section "Gap G1 resolution".
 *
 * THIS IS NOT A GAME ROM AND NOT GROUND TRUTH. It contains no byte of Castlevania: Aria of Sorrow.
 * It is the pointer-sane synthetic fill "P" of tools/re/fuse-rom-writes.js (xorshift noise in which
 * every addrlist-b pointer location points inside the ROM) with a small synthetic "world" laid over it,
 * built ONLY from the table layouts documented in docs/re/fuse-logic.md section 19 (offsets read from
 * Fuse's own accessors), so that every Fuse stage that follows vanilla structures can run to completion
 * (accessor names and line numbers: page version 20260913, research/pretty/fuse.js):
 *
 *   structure (documented accessor, pretty/fuse.js)            needed by
 *   room headers (+8 layers, +16 gfx list, +20 entity list,    EnemyRandomizer$ (1778-1790, bt 1209-1284),
 *     +24 doors, +28 door count, +34 map position; Lu 9576-9602) PaletteRando$ (12661-12717), DoorRandomizer$
 *   two BFS roots at the fixed addresses 0x0850EF9C/0x0852320C  (1705-1766, pt 1175-1191), EnemyGuarenteeSoul$
 *   door records (16 B, Ms 9301-9351), left/right edge pairs     (11624-11669), PickupsEncode$ (12815-12823)
 *   entity lists (12 B, terminator 0x7FFF/0x7FFF, wu 9468-9545)
 *   map-square -> area table 0x08116650 (yt 1285-1300)          enemypartial=HalfAreas
 *   the 118 item-location entities (Xm().pi) inside room lists  item write-back (4928-4932), PickupsEncode$
 *   enemy table 0x080E9644 (113 x 36 B, souls +23/+24)          Dracula book texts (ga 8712-8748), oa 8603
 *   string table 0x08506B38 (#123+i, #374-376, #605+i)          book texts (4998-5001), WeaponStatRando
 *   icon sheet table 0x084F1060 (gs 9186)                       WeaponStatRando, HidePickups$ (12230-12250)
 *   weapon table 0x08505D3C (59 x 28 B)                         WeaponStatRando (5158-5220)
 *   MP2K song table 0x0827CD38 (songs 1-28, 31-33, 35)          MusicPitchRando$ (12560-12640)
 *   chaos-room entity-list pointers 0x08522AD0 / 0x08522BF0     DoubleChaos$ (11575-11590)
 *
 * All synthetic structures except the fixed-address ones live in 0x08600000-0x0863FFFF, a window that
 * neither Fuse (docs/re/fuse-rom-usage.json) nor the QoL patcher (docs/re/qol-writes.json) writes.
 *
 * Use: only to smoke-test the golden pipeline (tools/re/golden-run.js --debug-synthetic-world) and to
 * observe which code paths / labels / RNG draws the ten "code-only" stages produce. Every number it
 * yields is synthetic; real ranges and placements require the user's own ROM (golden-run.js --rom).
 *
 * CLI:  node tools/re/golden-synth-world.js <out.bin> [--seed N]     (writes the buffer + prints layout stats)
 * API:  const { buildSyntheticWorld } = require('./golden-synth-world.js');
 *       const { rom, layout } = buildSyntheticWorld({ seed: 1 });
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ROM_SIZE = 0x800000;
const HEAP_START = 0x08600000;
const HEAP_END = 0x08640000;

const ROOT_A = 0x0850EF9C; // EnemyRandomizer$ AD / PaletteRando$ YT / DoorRandomizer$ uD / EnemyGuarenteeSoul$ hH
const ROOT_B = 0x0852320C; // EnemyRandomizer$ xD / PaletteRando$ XT / EnemyGuarenteeSoul$ fH
const AREA_TABLE = 0x08116650; // yt(): 135358032
const ENEMY_TABLE = 0x080E9644; const N_ENEMIES = 113; const ENEMY_REC = 36;
const STRING_TABLE = 0x08506B38;
const ICON_TABLE = 0x084F1060;
const WEAPON_TABLE = 0x08505D3C; const N_WEAPONS = 59; const WEAPON_REC = 28;
const SONG_TABLE = 0x0827CD38;
const CHAOS_PTRS = [0x08522AD0, 0x08522BF0];
const ENEMY_EXCLUDED = new Set([3, 33, 40, 54, 60, 69, 81, 106, 107, 108, 109, 110, 111, 112]); // gt.yD (pretty 1302)

function itemLocationAddresses() {
  // Xm().pi[*].Fz (Pm().oi[*].yz in 20260531; the 118 addresses are the same in both builds), read once from the
  // bundle with the fuse-rom-writes.js core loader and cached here (pure addresses from the bundle, no ROM content).
  // Regenerate with --refresh-locations.
  const cache = path.join(__dirname, 'golden-synth-world.locations.json');
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8')).itemLocations.map((h) => parseInt(h, 16));
  const { loadCore } = require('./fuse-rom-writes.js');
  const { R } = loadCore();
  const out = [];
  for (let it = R('Xm().pi').o(); it.j();) { const kv = it.i(); const loc = kv.D ? kv.D() : kv.K(); out.push(loc.Fz); }
  out.sort((a, b) => a - b);
  fs.writeFileSync(cache, JSON.stringify({ source: 'Xm().pi[*].Fz of research/fuse/aosrando-opt-bundle.js (page version 20260913; accessor Xm(), pretty/fuse.js 19216), read at runtime', itemLocations: out.map((v) => '0x' + v.toString(16).toUpperCase()) }, null, 1));
  return out;
}

function makeRng(seed) {
  let x = (seed >>> 0) || 0x2545F491;
  const next = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; };
  return { next, int: (n) => next() % n, pick: (arr) => arr[next() % arr.length] };
}

function pointerSaneNoise() {
  // identical to fuse-rom-writes.js syntheticRom('P') (fill A + every addrlist-b location pointing in-ROM)
  return require('./fuse-rom-writes.js').syntheticRom('P');
}

function buildSyntheticWorld({ seed = 1, nChainA = 70, nChainB = 50 } = {}) {
  const rom = pointerSaneNoise();
  const rng = makeRng(seed * 2654435761);
  const owner = new Map(); // file offset -> structure name (collision check)
  const collisions = [];
  const claim = (addr, len, what) => {
    for (let i = 0; i < len; i++) {
      const o = addr - 0x08000000 + i;
      if (owner.has(o) && owner.get(o) !== what) { collisions.push(`${what} @0x${(addr + i).toString(16)} overlaps ${owner.get(o)}`); break; }
      owner.set(o, what);
    }
  };
  const off = (a) => a - 0x08000000;
  const w8 = (a, v) => { rom[off(a)] = v & 255; };
  const w16 = (a, v) => { w8(a, v); w8(a + 1, v >>> 8); };
  const w32 = (a, v) => { w16(a, v & 0xFFFF); w16(a + 2, v >>> 16); };
  const wbytes = (a, bytes) => { for (let i = 0; i < bytes.length; i++) w8(a + i, bytes[i]); };
  let hp = HEAP_START;
  const alloc = (n, what, align = 4) => { hp = (hp + align - 1) & ~(align - 1); const a = hp; hp += n; if (hp > HEAP_END) throw new Error('synthetic heap overflow'); claim(a, n, what); return a; };
  const asciiString = (s, room = 0) => { const b = [1, 0]; for (const ch of s) b.push(ch.charCodeAt(0) & 0x7F); b.push(6, 10, 0, 0); while (b.length < room) b.push(0); return b; };

  // ---------------------------------------------------------------- layers (3 x 12 B, +4 width px, +6 height px)
  const layerBlock = {};
  for (const ws of [1, 2, 3]) {
    const a = alloc(36, 'layers');
    for (let i = 0; i < 3; i++) { wbytes(a + 12 * i, new Array(12).fill(0)); w16(a + 12 * i + 4, 256 * ws); w16(a + 12 * i + 6, 176); }
    layerBlock[ws] = a;
  }

  // ---------------------------------------------------------------- rooms
  const rooms = []; // {addr, ws, doors: [], entities: addr, items: bool, mapPos}
  const newRoom = (fixedAddr, ws) => {
    const addr = fixedAddr || alloc(40, 'room');
    if (fixedAddr) claim(fixedAddr, 40, 'room(fixed root)');
    const r = { addr, ws, doors: [], idx: rooms.length };
    rooms.push(r); return r;
  };
  const chainA = []; const chainB = [];
  chainA.push(newRoom(ROOT_A, 1 + rng.int(2)));
  for (let i = 1; i < nChainA; i++) chainA.push(newRoom(0, 1 + rng.int(3)));
  chainB.push(newRoom(ROOT_B, 1 + rng.int(2)));
  for (let i = 1; i < nChainB; i++) chainB.push(newRoom(0, 1 + rng.int(3)));
  // horizontal links: right-edge door (screen x = width in screens, Dt -> 1) and the matching left-edge
  // door back (screen x = -1, Dt -> -1): these are the pairs DoorRandomizer$ shuffles.
  const linkH = (a, b) => { a.doors.push({ to: b, x: a.ws, y: rng.int(2) }); b.doors.push({ to: a, x: -1, y: rng.int(2) }); };
  // vertical links (screen x inside the room, Dt -> 0): visited by the BFS but never paired
  const linkV = (a, b) => { a.doors.push({ to: b, x: rng.int(a.ws), y: 1 }); b.doors.push({ to: a, x: rng.int(b.ws), y: -1 }); };
  for (const chain of [chainA, chainB]) {
    for (let i = 0; i + 1 < chain.length; i++) (i % 7 === 6 ? linkV : linkH)(chain[i], chain[i + 1]);
    for (let i = 0; i + 9 < chain.length; i += 9) linkV(chain[i], chain[i + 9]); // a few loops
  }

  // ---------------------------------------------------------------- the 118 item-location entities
  // Grouped into runs of consecutive 12-byte records; each run becomes the entity list of one room and
  // gets a 0x7FFF/0x7FFF terminator right after it. A few are made non-pickups (kind 2) so the
  // write-back's pickup-flag allocation (160..191) is exercised.
  const locs = itemLocationAddresses();
  const groups = [];
  for (const a of locs) { const g = groups[groups.length - 1]; if (g && a === g[g.length - 1] + 12) g.push(a); else groups.push([a]); }
  let nonPickup = 0;
  locs.forEach((a, k) => {
    claim(a, 12, 'item-location entity');
    w16(a, 16 + rng.int(400)); w16(a + 2, 16 + rng.int(300));
    const kind = k % 23 === 5 ? 2 : 4; if (kind !== 4) nonPickup++;
    w8(a + 4, k & 0x3F); w8(a + 5, kind); w8(a + 6, 1 + rng.int(4)); w8(a + 7, 0); w16(a + 8, 1 + rng.int(150)); w16(a + 10, rng.int(60));
  });
  for (const g of groups) { const t = g[g.length - 1] + 12; claim(t, 12, 'item-list terminator'); w16(t, 0x7FFF); w16(t + 2, 0x7FFF); for (let i = 4; i < 12; i++) w8(t + i, 0); }

  // ---------------------------------------------------------------- enemy entity lists
  const enemyIds = []; for (let id = 0; id < 106; id++) enemyIds.push(id);
  const writeEntityList = (ents) => {
    const a = alloc(12 * (ents.length + 1), 'entity list');
    ents.forEach((e, i) => { const p = a + 12 * i; w16(p, e.x); w16(p + 2, e.y); w8(p + 4, i); w8(p + 5, e.kind); w8(p + 6, e.sub); w8(p + 7, 0); w16(p + 8, e.p1 || 0); w16(p + 10, e.p2 || 0); });
    const t = a + 12 * ents.length; w16(t, 0x7FFF); w16(t + 2, 0x7FFF); for (let i = 4; i < 12; i++) w8(t + i, 0);
    return a;
  };
  let gi = 0; let nEnemyEntities = 0; let nPickupsHeap = 0;
  const allChainRooms = chainA.concat(chainB);
  allChainRooms.forEach((r, k) => {
    if (k % 2 === 1 && gi < groups.length) { r.entities = groups[gi++][0]; r.items = true; return; }
    const ents = [];
    const nIds = 1 + rng.int(3);
    for (let j = 0; j < nIds; j++) {
      // mostly randomizable ids; sometimes an excluded one (kD), sometimes a stackable (8, 65)
      const id = k % 11 === 3 && j === 0 ? 33 : (k % 13 === 4 && j === 0 ? 8 : (k % 17 === 6 && j === 0 ? 65 : rng.pick(enemyIds)));
      const copies = 1 + rng.int(3);
      for (let c = 0; c < copies; c++) { ents.push({ x: 32 + rng.int(200 * r.ws), y: 32 + rng.int(120), kind: 1, sub: id, p1: rng.int(3), p2: rng.int(2) }); nEnemyEntities++; }
    }
    if (k % 5 === 0) { ents.push({ x: 40, y: 40, kind: 4, sub: 1 + rng.int(4), p1: 1 + rng.int(100), p2: rng.int(50) }); nPickupsHeap++; }
    r.entities = writeEntityList(ents);
  });
  // any item groups left over go into extra rooms appended to chain B
  while (gi < groups.length) { const r = newRoom(0, 1); linkV(chainB[chainB.length - 1], r); chainB.push(r); r.entities = groups[gi++][0]; r.items = true; }

  // ---------------------------------------------------------------- palettes (gfx list +16)
  const palBlocks = [];
  for (let i = 0; i < 24; i++) {
    const n = 1 + rng.int(3);
    const a = alloc(4 + 32 * n, 'palette block');
    w16(a, 0); w16(a + 2, n);
    for (let c = 0; c < 16 * n; c++) w16(a + 4 + 2 * c, rng.int(0x8000));
    palBlocks.push(a);
  }

  // ---------------------------------------------------------------- write room headers + doors + gfx lists
  const mapCells = new Map();
  rooms.forEach((r, k) => {
    const doorsAddr = alloc(16 * Math.max(1, r.doors.length), 'door array');
    r.doors.forEach((d, i) => {
      const p = doorsAddr + 16 * i;
      w32(p, d.to.addr); w8(p + 4, d.x); w8(p + 5, d.y);
      for (let j = 6; j < 16; j += 2) w16(p + j, rng.int(0x200));
    });
    const gfx = alloc(8 * 3, 'gfx list');
    w32(gfx, palBlocks[k % palBlocks.length]); w32(gfx + 4, 0);
    w32(gfx + 8, k % 3 === 0 ? palBlocks[(k * 7 + 3) % palBlocks.length] : 0); w32(gfx + 12, 0);
    w32(gfx + 16, 0); w32(gfx + 20, 0);
    const x = k % 64; const y = Math.floor(k / 64);
    const area = k % 14; mapCells.set(x + 64 * y, (area << 6) | (k % 40));
    const h = r.addr;
    for (let i = 0; i < 40; i++) w8(h + i, 0);
    w32(h + 8, layerBlock[r.ws]); w32(h + 16, gfx); w32(h + 20, r.entities); w32(h + 24, doorsAddr); w16(h + 28, r.doors.length); w16(h + 34, x | (y << 7));
  });
  // map-square -> area table (only the cells used; u16 (area<<6)|sub at index x + 64*y)
  for (const [idx, v] of mapCells) { claim(AREA_TABLE + 2 * idx, 2, 'area table'); w16(AREA_TABLE + 2 * idx, v); }

  // ---------------------------------------------------------------- chaos rooms (DoubleChaos)
  CHAOS_PTRS.forEach((p, i) => {
    claim(p, 4, 'chaos list pointer');
    const ents = [{ x: 100, y: 80, kind: 1, sub: 112, p1: 0, p2: 0 }, { x: 60, y: 90, kind: 4, sub: 2, p1: 5, p2: 1 }, { x: 140 + i, y: 90, kind: 1, sub: 10 + i, p1: 0, p2: 0 }];
    w32(p, writeEntityList(ents));
  });

  // ---------------------------------------------------------------- enemy table: souls (+23 type-5, +24 index)
  // every Dracula-soul candidate (bullet 0x501..0x537, guardian 0x604..0x618, enchanted 0x703..0x723,
  // ne 1949-1954) is dropped by exactly one enemy, as the book-text stage (ga) requires.
  const souls = [];
  for (let i = 1; i <= 55; i++) souls.push([0, i]);
  for (let i = 4; i <= 24; i++) souls.push([1, i]);
  for (let i = 3; i <= 35; i++) souls.push([2, i]);
  for (let e = 0; e < N_ENEMIES; e++) {
    const a = ENEMY_TABLE + ENEMY_REC * e;
    claim(a, ENEMY_REC, 'enemy record');
    const s = souls[e] || [3, 1 + (e - souls.length)];
    w16(a + 8, 1 + rng.int(136)); w16(a + 10, 1 + rng.int(136)); // item drops (encoded 1-136)
    w16(a + 12, 20 + rng.int(1500)); // HP
    w8(a + 18, 1 + rng.int(16)); w8(a + 19, 5 + rng.int(80)); w8(a + 20, rng.int(40)); // soul rarity, ATK, DEF
    w8(a + 23, s[0]); w8(a + 24, s[1]);
    w16(a + 26, rng.int(0x200)); w16(a + 28, rng.int(0x200)); // weak / resist bits
  }

  // ---------------------------------------------------------------- string table entries
  const setString = (index, text, room) => { const p = STRING_TABLE + 4 * index; claim(p, 4, 'string pointer'); const b = asciiString(text, room); const a = alloc(b.length, 'string'); wbytes(a, b); w32(p, a); };
  for (let i = 0; i < N_WEAPONS; i++) setString(123 + i, `Wpn${i} text`, 0);
  for (let i = 0; i < 3; i++) setString(374 + i, `Book ${i + 1} text`, 96); // overwritten in place by Fuse
  for (let i = 0; i < N_ENEMIES; i++) setString(605 + i, `Foe${i}`, 0);

  // ---------------------------------------------------------------- icon sheets (gs: sheet + 4 + ((i%64)/8)*1024 + (i%8)*64)
  for (let s = 0; s < 4; s++) {
    const a = alloc(4 + 8 * 1024 + 64, 'icon sheet');
    for (let i = 0; i < 4 + 8 * 1024; i++) w8(a + i, rng.next() & 0xFF);
    claim(ICON_TABLE + 4 * s, 4, 'icon sheet pointer'); w32(ICON_TABLE + 4 * s, a);
  }

  // ---------------------------------------------------------------- weapons (59 x 28 B)
  for (let i = 0; i < N_WEAPONS; i++) {
    const a = WEAPON_TABLE + WEAPON_REC * i;
    claim(a, WEAPON_REC, 'weapon record');
    // icon id is read as a SIGNED byte (A$ accessor +2 via ps.Xf(), pretty 13462-13463) and fed to gs(): ids >= 128
    // would index the sheet table at (id-1)>>>6 = huge -> IndexOutOfBounds, so real ids must be 1..127
    w8(a + 2, 1 + rng.int(127)); w32(a + 4, 50 + rng.int(20000)); w8(a + 8, rng.int(7)); w8(a + 10, 3 + rng.int(60));
    w16(a + 16, (rng.int(0x100) << 1) & 0x1FE | (rng.int(4) === 0 ? 0x2000 : 0));
  }

  // ---------------------------------------------------------------- MP2K songs 0..35 (8 B per song, +0 header)
  // header: byte0 = track count, +4 voice group, +8+4i track pointers. Tracks use only ops of Fuse's own
  // MP2K op-definition table (gbautils.mp2k.MP2KOpDef$*: VOICE 0xBD, VOL 0xBE, PAN 0xBF, notes 0xD0-0xFF
  // with key/velocity params, waits 0x80-0xB0, FINE 0xB1).
  for (let s = 0; s <= 35; s++) {
    const nTracks = 1 + rng.int(3);
    const hdr = alloc(8 + 4 * nTracks, 'song header');
    w8(hdr, nTracks); w8(hdr + 1, 0); w8(hdr + 2, 0); w8(hdr + 3, 0); w32(hdr + 4, HEAP_START);
    for (let t = 0; t < nTracks; t++) {
      const b = [0xBD, rng.int(10), 0xBE, 90 + rng.int(30), 0xBF, 64];
      const n = 6 + rng.int(20);
      for (let k = 0; k < n; k++) { b.push(0xD0 + rng.int(48), 36 + rng.int(48), 60 + rng.int(60)); b.push(0x80 + 1 + rng.int(48)); }
      b.push(0xB1);
      const ta = alloc(b.length, 'mp2k track'); wbytes(ta, b); w32(hdr + 8 + 4 * t, ta);
    }
    claim(SONG_TABLE + 8 * s, 8, 'song table entry'); w32(SONG_TABLE + 8 * s, hdr); w32(SONG_TABLE + 8 * s + 4, 0);
  }

  const layout = {
    kind: 'DEBUG-SYNTH-WORLD (not a game ROM, not ground truth)', seed,
    rooms: rooms.length, chainA: chainA.length, chainB: chainB.length,
    doors: rooms.reduce((s, r) => s + r.doors.length, 0),
    horizontalPairs: rooms.reduce((s, r) => s + r.doors.filter((d) => d.x === -1).length, 0),
    itemLocations: locs.length, itemGroups: groups.length, itemNonPickups: nonPickup,
    enemyEntities: nEnemyEntities, heapPickups: nPickupsHeap,
    heapUsed: '0x' + HEAP_START.toString(16) + '-0x' + hp.toString(16), collisions,
  };
  return { rom, layout };
}

module.exports = { buildSyntheticWorld, itemLocationAddresses, HEAP_START, HEAP_END };

if (require.main === module) {
  const args = process.argv.slice(2);
  const out = args.find((a) => !a.startsWith('--'));
  const si = args.indexOf('--seed');
  if (args.includes('--refresh-locations')) { try { fs.unlinkSync(path.join(__dirname, 'golden-synth-world.locations.json')); } catch (e) { /* none */ } }
  const { rom, layout } = buildSyntheticWorld({ seed: si >= 0 ? Number(args[si + 1]) : 1 });
  console.log(JSON.stringify(layout, null, 1));
  if (out) { fs.writeFileSync(out, rom); console.error(`wrote ${out} (${rom.length} bytes, [DEBUG-SYNTH-WORLD])`); }
}
