// tools/verify/diamond/emu-lib.mjs - VERIFIER helpers for the DiamondSoul emulator skeptic runs (emu-skeptic.mjs).
// Reads DS RAM, room entities, detects leaks / stuck states. Window-free (tools/emu runner).
import { AOS } from '../../emu/run.mjs';
import { inControl } from '../../emu/scripts/aos-flow.mjs';

export const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');
export const ROOM_SLOT0 = 0x020012d0;
export const ROOM_SLOTS = 0x2e;
export const ENTITY = 0x84;
export const DS = 0x0203f000;
export const CANARY = [0x554f5344, 0x41432d4c, 0x5952414e, 0x214b4f2d];
export const ENEMY_IDS = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45, headhunter: 0x6a, julius: 0x6e, death: 0x6b, legion: 0x6c, balore: 0x6d, graham: 0x6f, chaos: 0x70, chaosCore: 0x70 };
export const FLAG_BITS = { creakingSkull: 11, manticore: 10, greatArmor: 15, bigGolem: 12, headhunter: 4, julius: 2, death: 1, legion: 5, balore: 6, graham: 0, chaos: 7, chaosCore: 7 };
export const DS_UIDS = { 0x3c: 'doubleBalore / doubleBaloreTogether', 0x3d: 'juliusTwin', 0x3e: 'doubleCopy', 0x3f: 'swarmSpawner' };

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Full DS RAM snapshot (0x0203F000..0x0203F380 + canary). */
export async function dsSnap(emu) {
  const b = await emu.readBytes(DS, 0x380);
  const c = await emu.readBytes(0x0203f7f0, 16);
  const u16 = (o) => b.readUInt16LE(o);
  const u32 = (o) => b.readUInt32LE(o);
  const s32 = (o) => b.readInt32LE(o);
  return {
    magic: b.toString('latin1', 0, 4),
    canaryOk: [0, 4, 8, 12].every((o, i) => c.readUInt32LE(o) === CANARY[i]),
    epoch: b[0x05],
    kill: b[0x06],
    ingame: b[0x07],
    hookMask: u16(0x0a),
    ticks: u32(0x1c),
    calls: u32(0x20),
    hookOff: u16(0x24),
    bc: { list: u32(0x40), bit: b[0x44], id: b[0x45], gates: b[0x46], epoch: b[0x47], armed: u16(0x48), roomFrames: u16(0x4a), curBoss: u32(0x4c) },
    rm: { boss: b[0x100], mode: b[0x101], active: b[0x102], phase: b[0x103], delta: s32(0x118), magic: u32(0x120), frames: u32(0x124), bounces: u16(0x128), visits: u16(0x12c) },
    dvd: { epoch: b[0x200], flags: b[0x201], bounces: u16(0x202), e0: [...b.subarray(0x204, 0x20c)], e1: [...b.subarray(0x20c, 0x214)], speed: u32(0x214), moved: u32(0x218), cores: b[0x21c] },
    snake: { epoch: b[0x220], last: b[0x221], spawns: b[0x222], armed: b[0x223], heads: b[0x22d], staticUses: b[0x22e], core: u32(0x230), hp: u16(0x234) },
    swarm: { state: b[0x240], status: b[0x241], epoch: b[0x242], kind: b[0x243], list: u32(0x244), spawner: u32(0x248), update: u32(0x24c), alive: b[0x250], peak: b[0x251], spawns: b[0x252], free: b[0x253], ready: u16(0x254), active: u16(0x256), pal: b[0x258], gfx: b[0x259], cleared: b[0x25a], down: b[0x25b], retry: b[0x25c], born: u16(0x25e) },
    dh: { state: b[0x260], status: b[0x261], tries: b[0x262], delay: b[0x263], copy: u32(0x264), lastHp: u16(0x268), held: b[0x26c], passed: b[0x26d], fights: b[0x26e] },
    jt: { phase: b[0x280], status: b[0x281], tries: b[0x282], real: u32(0x284), twin: u32(0x288), twinHits: u16(0x28c), holds: u16(0x28e), realHp: u16(0x294), twinHp: u16(0x296), dying: b[0x298], fights: b[0x299] },
    speed: { extra: u32(0x314), skip: u32(0x318), bossExtra: u16(0x31c), bossSkip: u16(0x31e) },
    wk: { magic: u32(0x340), done: u16(0x344), pending: u16(0x346), lastId: b[0x350], grants: b[0x351], epoch: b[0x352], resyncs: b[0x358], adopts: b[0x359], wait: u16(0x35a) },
    gym: { init: b[0x80], lastResult: b[0x86], go: b[0x8c] },
  };
}

/** All live room entities (slot 0x1B..0x48): update, id, uid, state, hp, screen x/y. */
export async function roomEntities(emu) {
  const buf = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
  const out = [];
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    const update = buf.readUInt32LE(o);
    if (!update) continue;
    out.push({ slot: 0x1b + i, addr: ROOM_SLOT0 + o, update, id: buf[o + 0x36], uid: buf[o + 0x37], state: buf[o + 0x0a], hp: buf.readInt16LE(o + 0x34), x: buf.readInt32LE(o + 0x40) >> 16, y: buf.readInt32LE(o + 0x44) >> 16 });
  }
  return out;
}

/** Entities DiamondSoul spawned (by uid 0x3C-0x3F) */
export function dsSpawned(ents) {
  return ents.filter((e) => DS_UIDS[e.uid] !== undefined && e.uid >= 0x3c);
}

export const status = async (emu) => (await emu.status()).aos;

/** Key chunk for a random-input session (never L+R together; never SELECT+START together). */
export function randomKeys(rnd, { allowStart = true, allowSelect = false } = {}) {
  const r = rnd();
  const k = [];
  const d = rnd();
  if (d < 0.3) k.push('LEFT');
  else if (d < 0.6) k.push('RIGHT');
  else if (d < 0.68) k.push('UP');
  else if (d < 0.76) k.push('DOWN');
  if (rnd() < 0.35) k.push('A');
  if (rnd() < 0.45) k.push('B');
  const s = rnd();
  if (s < 0.05) k.push('R');
  else if (s < 0.09) k.push('L');
  if (allowStart && r < 0.012) return { keys: 'START', pause: true };
  if (allowSelect && r > 0.995) return { keys: 'SELECT', select: true };
  return { keys: k.length ? k.join('+') : 'none' };
}

export { AOS, inControl };
