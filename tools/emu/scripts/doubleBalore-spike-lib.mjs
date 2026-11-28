// tools/emu/scripts/doubleBalore-spike-lib.mjs - helpers of the Double Balore feasibility spike (research only;
// docs/re/diamond/double-balore.md). Window-free emulator (tools/emu), RAM reads/writes only:
//   * a "call the game" stub: a few Thumb instructions assembled with the project's armips into EWRAM 0x0203C000
//     (no literal or aligned ROM word points into 0x02030000-0x0203FFFF, free-space.json "ewram"), run once as the
//     update of a free particle slot, so the harness can call any vanilla function (Load_Entity, DeleteEntity,
//     Balore's hand spawner ...) between two frames, exactly as a DiamondSoul frame hook would; needs the runner's
//     `config allow-ewram-exec 1`;
//   * readers of the four shared pools (OBJ graphics slots, room OBJ palettes, affine matrices, entity slots) and of
//     OAM (hardware limit 128 entries);
//   * a census of Balore's entities (body, its three parts, hands, phase-2 attacks) grouped by the body they belong to;
//   * a patch of a doubleHeadhunter test ROM whose "last one standing" orb/soul gate is retargeted to Balore (id 0x6D,
//     BossFlags bit 6, his update, dying state 5 / reward substate 6): the gate a Double Balore mod would use, tried
//     on a scratch ROM without changing src/.
// Nothing here writes into the project: ROMs, states and screenshots go to the caller's output directory.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PART_SLOT0, ROOM_SLOT0, ENTITY, ROOM_SLOTS, PART_SLOTS, hex, must, popcount } from './juliusTwin-lib.mjs';
import { ARMIPS } from '../../tool-paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
export { ARMIPS };

// ------------------------------------------------------------------------------------------------ Balore (VERIFIED, clean USA ROM)
export const BALORE = Object.freeze({
  id: 0x6d,
  flagBit: 6,
  create: 0x080b5c39, // BaloreCreate (var A 0: fight graphics, 3 parts, current boss, fight bit)
  update: 0x080b5dc1, // BaloreUpdate (states 0 song, 1 entry + hands, 2 idle, 3 phase 2 (HP <= 1999), 4 death (substates 0-6, rewards at the end of 6), 5 idle of the 0x0200008E&0x40 mode)
  dying: 4,
  rewardSub: 6,
  cutscene: 0x080b6881,
  handSpawner: 0x080b4fb1, // FUN_080B4FB0(body, roomX, roomY, hflip, kind) kind 0 = fight hand pair
  roomX: 256,
  roomY: 128,
});
// update pointer -> role (for the census)
export const BALORE_ROLES = Object.freeze({
  0x080b5dc1: 'body',
  0x080b41e1: 'pupil', // part 1: offset towards Soma, scaled by the body's +0x20
  0x080b4371: 'mirrorHalf', // part 2: h-flipped (the right half of the symmetric face)
  0x080b44c5: 'part3', // part 3: shown while the body's +0x1E bit 0 is set (hit flash)
  0x080b4c7d: 'handCtl', // hand (affine matrix, palette 0x0820B92C/0x0F), punches on the body's +0x18 command
  0x080b4a29: 'handArm', // its partner (+0x14 = the hand)
  0x080b5095: 'p2Beam', // phase 2 (state 3), two per cycle
  0x080b53f9: 'p2Orb', // phase 2, one per cycle
  0x080b5225: 'p2Child', // spawned by p2Beam
  0x080b6881: 'cutscene',
  0x080b6525: 'introHand',
  0x080b6299: 'introArm',
  0x080b5f1d: 'introBat',
  0x080b60ed: 'introGiantBat',
});

// ------------------------------------------------------------------------------------------------ game RAM (aos-kb.md, bosses.md 2.3)
export const RAM = Object.freeze({
  gfxSlots: 0x02012ff0, // 16 x 8 bytes: byte 0 bit 0 used, byte 1 run length
  gfxSlotCount: 0x02013070,
  palPtr: 0x020003e0, // 4 x u32 room OBJ palettes (OBJ palettes 0xA..0xD)
  palRow: 0x020003f0, // 4 x u8 palette row ("sub"); Balore's fades rewrite it (LoadPalette matches pointer AND row)
  affine: 0x03001a0c,
  camX: 0x0200a09a,
  camY: 0x0200a09e,
  bossFlags: 0x0200037e,
  globalFlags: 0x0200042c,
  currentBoss: 0x02013220,
  dhRam: 0x0203f260, // doubleHeadhunter RAM: +0x0C held, +0x0D passed (gate counters)
});

// ------------------------------------------------------------------------------------------------ call stub
export const STUB = 0x0203c000;
export const PARAM = 0x0203c100; // u32 fn|1, r0, r1, r2, r3, ret, done counter, [sp] arg
export const SCRATCH = 0x0203c200; // record buffers for Load_Entity etc.

const STUB_ASM = `; doubleBalore-spike call stub (assembled by doubleBalore-spike-lib.mjs, never shipped)
.gba
.thumb
.create OUT, 0x${STUB.toString(16)}
stub:
  push {r4, r5, lr}
  mov  r4, r0
  ldr  r5, =0x${PARAM.toString(16)}
  sub  sp, 8
  ldr  r0, [r5, 28]
  str  r0, [sp, 0]
  ldr  r0, [r5, 0]
  mov  r12, r0
  ldr  r0, [r5, 4]
  ldr  r1, [r5, 8]
  ldr  r2, [r5, 12]
  ldr  r3, [r5, 16]
  bl   @@call
  add  sp, 8
  str  r0, [r5, 20]
  ldr  r0, [r5, 24]
  add  r0, 1
  str  r0, [r5, 24]
  mov  r0, 0
  str  r0, [r4, 0]
  pop  {r4, r5}
  pop  {r0}
  bx   r0
@@call:
  bx   r12
.pool
.close
`;

/**
 * Assembles the stub with armips (once per output directory); returns its bytes. armips cannot open paths longer
 * than 260 characters, so it runs in a short directory under the OS temp dir, which is removed afterwards.
 */
export function buildStub(outDir) {
  const bin = path.join(outDir, 'dbs-stub.bin');
  if (!fs.existsSync(bin)) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dbs-'));
    try {
      fs.writeFileSync(path.join(tmp, 'stub.asm'), STUB_ASM);
      execFileSync(ARMIPS, ['stub.asm', '-strequ', 'OUT', 'stub.bin'], { cwd: tmp, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      fs.copyFileSync(path.join(tmp, 'stub.bin'), bin);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return fs.readFileSync(bin);
}

/** Writes the stub into EWRAM and allows EWRAM execution in the runner. */
export async function installStub(emu) {
  const bytes = buildStub(emu.outDir);
  await emu.writeBytes(STUB, bytes);
  const back = await emu.readBytes(STUB, bytes.length);
  if (!back.equals(bytes)) throw new Error('call stub: EWRAM write did not stick');
  await emu.config('allow-ewram-exec', 1);
  return bytes.length;
}

/**
 * Calls fn(r0..r3, [sp] = stackArg) inside the game: the stub runs as the update of the highest free particle slot on
 * the next in-game frame (entities frozen by hit-stop or a menu delay it). Returns { ret, frames }.
 */
export async function callGame(emu, fn, args = [], { stackArg = 0, maxFrames = 60 } = {}) {
  const done0 = await emu.read(PARAM + 24, 32);
  const p = Buffer.alloc(32);
  p.writeUInt32LE((fn | 1) >>> 0, 0);
  for (let i = 0; i < 4; i++) p.writeUInt32LE((args[i] ?? 0) >>> 0, 4 + 4 * i);
  p.writeUInt32LE(0xdeadbeef, 20);
  p.writeUInt32LE(done0, 24);
  p.writeUInt32LE(stackArg >>> 0, 28);
  await emu.writeBytes(PARAM, p);
  let slot = -1;
  for (let s = PART_SLOTS - 1; s >= 0; s--) {
    if ((await emu.read(PART_SLOT0 + s * ENTITY, 32)) === 0) {
      slot = s;
      break;
    }
  }
  if (slot < 0) throw new Error('callGame: no free particle slot');
  const a = PART_SLOT0 + slot * ENTITY;
  const e = Buffer.alloc(ENTITY);
  e[8] = 0xfe;
  e[9] = 0xfe;
  e[0x10] = 0x49 + slot;
  e[0x64] = 0xff;
  await emu.writeBytes(a + 4, e.subarray(4));
  await emu.write(a, 32, (STUB | 1) >>> 0);
  for (let f = 1; f <= maxFrames; f++) {
    must(await emu.run(1), 'callGame');
    if ((await emu.read(PARAM + 24, 32)) !== done0) return { ret: await emu.read(PARAM + 20, 32), frames: f, slot: 0x49 + slot };
  }
  await emu.write(a, 32, 0);
  throw new Error(`callGame ${hex(fn)}: not run within ${maxFrames} frames (entities frozen?)`);
}

export const GAME_FN = Object.freeze({
  loadEntity: 0x0800f1fd, // Load_Entity(record) -> 1 / 0
  deleteEntity: 0x08000e15,
  getRoomEntitySlot: 0x0806dff9,
  loadPalette: 0x08068265, // LoadPalette(pal, row) -> 0xA..0xD | -1
  paletteRow: 0x0803c7b5, // FUN_0803C7B4(pal, row, count): what Balore's fades call
});

/** Spawns a Balore with Load_Entity like ds_spawn would (12-byte record in EWRAM); returns the new body or null. */
export async function spawnBalore(emu, { x, y, uid = 0x3e, varA = 0 }) {
  const rec = Buffer.alloc(12);
  rec.writeInt16LE(x, 0);
  rec.writeInt16LE(y, 2);
  rec[4] = uid;
  rec[5] = 1;
  rec[6] = BALORE.id;
  rec[7] = 0;
  rec.writeUInt16LE(varA, 8);
  rec.writeUInt16LE(0, 10);
  await emu.writeBytes(SCRATCH, rec);
  const r = await callGame(emu, GAME_FN.loadEntity, [SCRATCH]);
  must(await emu.run(2), 'spawn settle');
  const bodies = (await baloreCensus(emu)).bodies;
  const body = bodies.find((b) => b.uid === uid) ?? null;
  return { loadEntity: r.ret, frames: r.frames, body };
}

// ------------------------------------------------------------------------------------------------ views
function ent(buf, o, addr, slot) {
  return {
    addr,
    slot,
    update: buf.readUInt32LE(o),
    state: buf[o + 0x0a],
    sub: buf[o + 0x0b],
    timer: buf[o + 0x0d],
    b12: buf.readInt8(o + 0x12),
    pal14: buf[o + 0x14],
    gfx17: buf.readInt8(o + 0x17),
    w18: buf.readUInt32LE(o + 0x18),
    cmd18: buf[o + 0x18],
    flags1e: buf.readUInt16LE(o + 0x1e),
    scale20: buf.readInt32LE(o + 0x20),
    roomX24: buf.readInt16LE(o + 0x24),
    roomY26: buf.readInt16LE(o + 0x26),
    pal2c: buf[o + 0x2c],
    varA: buf.readInt16LE(o + 0x30),
    hp: buf.readInt16LE(o + 0x34),
    id: buf[o + 0x36],
    uid: buf[o + 0x37],
    def: buf[o + 0x3d],
    x: buf.readInt16LE(o + 0x42),
    y: buf.readInt16LE(o + 0x46),
    f58: buf[o + 0x58],
    f59: buf[o + 0x59],
    f5a: buf[o + 0x5a],
    z: buf[o + 0x5c],
  };
}

/** Every Balore-related entity (room and particle slots), grouped by the body each belongs to. */
export async function baloreCensus(emu) {
  const room = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
  const part = await emu.readBytes(PART_SLOT0, PART_SLOTS * ENTITY);
  const all = [];
  for (let i = 0; i < ROOM_SLOTS; i++) if (room.readUInt32LE(i * ENTITY)) all.push(ent(room, i * ENTITY, ROOM_SLOT0 + i * ENTITY, 0x1b + i));
  for (let i = 0; i < PART_SLOTS; i++) if (part.readUInt32LE(i * ENTITY)) all.push(ent(part, i * ENTITY, PART_SLOT0 + i * ENTITY, 0x49 + i));
  const mine = all.filter((e) => BALORE_ROLES[e.update]);
  for (const e of mine) e.role = BALORE_ROLES[e.update];
  const bodies = mine.filter((e) => e.role === 'body');
  const byBody = {};
  for (const b of bodies) byBody[hex(b.addr)] = { pupil: 0, mirrorHalf: 0, part3: 0, handCtl: 0, handArm: 0, p2Beam: 0, p2Orb: 0, p2Child: 0 };
  let orphans = 0;
  for (const e of mine) {
    if (e.role === 'body' || e.role.startsWith('intro') || e.role === 'cutscene') continue;
    const k = hex(e.w18);
    if (byBody[k] && e.role in byBody[k]) byBody[k][e.role]++;
    else if (e.role === 'p2Child') {
      // a beam child's parent is the beam; count it under the beam's body when found
      const beam = mine.find((m) => m.addr === e.w18);
      if (beam && byBody[hex(beam.w18)]) byBody[hex(beam.w18)].p2Child++;
      else orphans++;
    } else orphans++;
  }
  return { bodies, byBody, entities: mine, orphans, roomUsed: all.filter((e) => e.slot <= 0x48).length, particlesUsed: all.filter((e) => e.slot > 0x48).length };
}

const OBJ_SIZE = [
  [[8, 8], [16, 16], [32, 32], [64, 64]], // square
  [[16, 8], [32, 8], [32, 16], [64, 32]], // wide
  [[8, 16], [8, 32], [16, 32], [32, 64]], // tall
];

/**
 * OAM (128 hardware entries): how many draw at least one pixel on the 240x160 screen, and the index of the last
 * entry that is not disabled (the game fills OAM from 0; unused entries are disabled).
 */
export function oamUse(oam) {
  let onScreen = 0;
  let last = -1;
  for (let i = 0; i < 128; i++) {
    const a0 = oam.readUInt16LE(i * 8);
    const a1 = oam.readUInt16LE(i * 8 + 2);
    const mode = (a0 >> 8) & 3;
    if (mode === 2) continue;
    last = i;
    const shape = (a0 >> 14) & 3;
    if (shape === 3) continue;
    let [w, h] = OBJ_SIZE[shape][(a1 >> 14) & 3];
    if (mode === 3) {
      w *= 2;
      h *= 2;
    }
    let y = a0 & 0xff;
    if (y + h > 256) y -= 256;
    let x = a1 & 0x1ff;
    if (x + w > 512) x -= 512;
    if (x < 240 && x + w > 0 && y < 160 && y + h > 0) onScreen++;
  }
  return { onScreen, last };
}

/** The four shared pools plus OAM. */
export async function resources(emu) {
  const gs = await emu.readBytes(RAM.gfxSlots, 16 * 8);
  const used = [];
  for (let s = 0; s < 16; s++) if (gs[s * 8] & 1) used.push(s);
  const ptr = await emu.readBytes(RAM.palPtr, 16);
  const row = await emu.readBytes(RAM.palRow, 4);
  const palettes = [0, 1, 2, 3].map((i) => ({ obj: 0xa + i, pal: hex(ptr.readUInt32LE(i * 4)), row: row[i] }));
  const { onScreen: oamOn, last: oamLast } = oamUse(await emu.readBytes(0x07000000, 1024));
  return {
    vramSlotsUsed: used.length,
    vramSlots: used,
    palettes,
    freePalettes: palettes.filter((p) => p.pal === '0x00000000').length,
    affineUsed: popcount(await emu.read(RAM.affine, 32)),
    affineEnemyRange: [await emu.read(0x03001a06, 8), await emu.read(0x03001a08, 8)], // kind 1: [first, first + count)
    oamOn,
    oamLast,
    camX: await emu.read(RAM.camX, 16),
    camY: await emu.read(RAM.camY, 16),
    bossFlags: await emu.read(RAM.bossFlags, 16),
    fightBit: ((await emu.read(RAM.globalFlags, 32)) & 2) !== 0,
  };
}

// ------------------------------------------------------------------------------------------------ the gate, retargeted to Balore
/**
 * Patches a doubleHeadhunter test ROM (gate on) so its Create_BossOrb / SpawnSoulForBoss gate holds Balore's rewards
 * while another Balore lives: dh_block's boss bit 4 -> 6, id 0x6A -> 0x6D, dying state 2 -> 4, reward substate 4 -> 6,
 * and the option block's update word -> BaloreUpdate. The copy spawner itself stays keyed on Headhunter (it never
 * runs in Balore's room); the spike spawns the copy through callGame. Returns the patched offsets.
 */
export function retargetGateToBalore(romFile) {
  const tpl = JSON.parse(fs.readFileSync(path.join(REPO, 'src/engines/diamond/templates/doubleHeadhunter.json'), 'utf8'));
  const off = (sym) => 0x7b0000 + parseInt(tpl.symbols[sym], 16);
  const rom = fs.readFileSync(romFile);
  const from = off('dh_block');
  const to = off('dh_end');
  // order matters: the reward substate (cmp r1, #4) is moved to 6 before the dying state (cmp r1, #2) becomes 4
  const swaps = [
    [0x2804, 0x2806, 'cmp r0, DH_BIT'],
    [0x296a, 0x296d, 'cmp r1, DH_ID'],
    [0x2904, 0x2906, 'cmp r1, DH_REWARDED'],
    [0x2902, 0x2904, 'cmp r1, DH_DYING'],
  ];
  const done = [];
  for (const [a, b, what] of swaps) {
    const hits = [];
    for (let o = from; o < to; o += 2) if (rom.readUInt16LE(o) === a) hits.push(o);
    if (hits.length !== 1) throw new Error(`gate patch: ${what} found ${hits.length}x in dh_block`);
    rom.writeUInt16LE(b, hits[0]);
    done.push({ what, at: hex(0x08000000 + hits[0]), from: hex(a, 4), to: hex(b, 4) });
  }
  const opts = off('dh_opts');
  if ((rom[opts] & 3) !== 3) throw new Error('gate patch: doubleHeadhunter gate not on in this ROM');
  rom.writeUInt32LE(BALORE.update, opts + 0x0c);
  done.push({ what: 'DHO_UPDATE', at: hex(0x08000000 + opts + 0x0c), to: hex(BALORE.update) });
  fs.writeFileSync(romFile, rom);
  return done;
}

export async function gateCounters(emu) {
  const b = await emu.readBytes(RAM.dhRam, 0x10);
  return { held: b[12], passed: b[13] };
}
