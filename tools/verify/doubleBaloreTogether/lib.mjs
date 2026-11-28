// tools/verify/doubleBaloreTogether/lib.mjs - VERIFIER helpers for the emulator stress runs of "Double Balore (both at
// once)" (stress.mjs). Window-free emulator (tools/emu). Reads only; the scenarios write RAM (HP, keys) themselves.
//
// inspect(): one full look at the fight -> a sample with resource numbers and a list of problems:
//   * every drawn steady body (state 2/3) and drawn hand (states 2-7) draws with an entry 0x0A..0x0D that holds his
//     palette at the steady row, and the OBJ palette buffer (and, separately, palette RAM) holds that row's colours;
//   * the sprite palette bits (+0x5A bits 3-6) of bodies, hands and face parts agree with their entry (+0x2C) /
//     their body's entry;
//   * no two drawn hands stacked on the same spot; no hand / arm / face part of a body that is gone (orphans), after a
//     grace period;
//   * a body that is not drawn (bit 5 of +0x58) while it is not dying (an invisible but hittable Balore);
//   * the player entity's update pointer, DS magic and canary;
//   * peaks: room / particle slots, affine matrices, OAM, VRAM slots, palette entries; frames at 46/46.
import { baloreCensus, resources, BALORE_ROLES } from '../../emu/scripts/doubleBalore-spike-lib.mjs';
import { hex } from '../../emu/scripts/juliusTwin-lib.mjs';

export const PAL = 0x0820b92c;
export const OBJ_BUF = 0x02011ddc;
export const PRAM_OBJ = 0x05000200;
export const DBT_RAM = 0x0203f380;
export const BODY = 0x080b5dc1;
export const SWEEP = 0x080b53f9; // eye beam (+0x18 = his body)
export const FLAME = 0x080b5225; // floor flame
export const FLARE = 0x080b5095;
export const HAND = 0x080b4c7d;
export const ARM = 0x080b4a29;
export const ORB = 0x080d6b0d;
export const SOUL = 0x080446d5;
export const CANARY = [0x554f5344, 0x41432d4c, 0x5952414e, 0x214b4f2d];

export async function dbtRam(emu) {
  const b = await emu.readBytes(DBT_RAM, 0x30);
  return {
    state: b[0], status: b[1], tries: b[2], fights: b[3], orig: b.readUInt32LE(4), copy: b.readUInt32LE(8), events: b.readUInt32LE(12), suppressed: b.readUInt16LE(16), holds: b.readUInt16LE(18),
    sharedBody: b[20], sharedHand: b[21], fallbacks: b[22], retired: b[23], deleted: b[24], peak: b[25], repEntry: b[26], anchors: b[27], free: b[28], grant: b[29], last: b[30], repBody: b.readUInt32LE(32),
    waitO: b.readUInt16LE(0x24), waitC: b.readUInt16LE(0x26), beamsO: b.readUInt16LE(0x28), beamsC: b.readUInt16LE(0x2a), maxWaitO: b.readUInt16LE(0x2c), maxWaitC: b.readUInt16LE(0x2e),
  };
}

export async function dsCore(emu) {
  const b = await emu.readBytes(0x0203f000, 0x60);
  const c = await emu.readBytes(0x0203f7f0, 16);
  return { magic: b.toString('latin1', 0, 4), canaryOk: [0, 4, 8, 12].every((o, i) => c.readUInt32LE(o) === CANARY[i]), epoch: b[5], ticks: b.readUInt32LE(0x1c), hookOff: b.readUInt16LE(0x24), bcId: b[0x45], curBoss: b.readUInt32LE(0x4c) };
}

export function newPeaks() {
  return { room: 0, particles: 0, affine: 0, oamOn: 0, oamLast: 0, vram: 0, palEntries: 0, roomFullFrames: 0, samples: 0, maxHands: 0, maxBodies: 0 };
}

/**
 * One look. `ctx` keeps peaks, problem counts and orphan timers; `opts.romBuf` (for the colours), `opts.skipColours`
 * (screen flash / menus), `label`. Returns { problems: [...], sample }.
 */
export async function inspect(emu, ctx, { romBuf, label = '', skipColours = false, frame = 0 }) {
  const problems = [];
  const st = emu.lastStatus?.aos ?? (await emu.status()).aos;
  const c = await baloreCensus(emu);
  const res = await resources(emu);
  const rows = await emu.readBytes(0x020003f0, 4);
  const ptrs = await emu.readBytes(0x020003e0, 16);
  const buf = await emu.readBytes(OBJ_BUF + 0x0a * 32, 4 * 32);
  const pram = await emu.readBytes(PRAM_OBJ + 0x0a * 32, 4 * 32);
  // a death's white screen flash (substates 0-2) rewrites palette RAM: no colour check then
  if (c.bodies.some((b) => b.state === 4 && b.sub <= 2)) skipColours = true;
  // control: OBJ palettes 0-9 (Soma, HUD, ...) in palette RAM vs the buffer: a whole-screen effect when they differ
  const ctlBuf = await emu.readBytes(OBJ_BUF, 10 * 32);
  const ctlRam = await emu.readBytes(PRAM_OBJ, 10 * 32);
  const globalPramDiff = !ctlBuf.equals(ctlRam);
  if (globalPramDiff) ctx.counts.globalPramDiff = (ctx.counts.globalPramDiff ?? 0) + 1;
  const P = ctx.peaks;
  P.samples++;
  P.room = Math.max(P.room, st.slots.room);
  P.particles = Math.max(P.particles, st.slots.particles);
  P.affine = Math.max(P.affine, res.affineUsed);
  P.oamOn = Math.max(P.oamOn, res.oamOn);
  P.oamLast = Math.max(P.oamLast, res.oamLast);
  P.vram = Math.max(P.vram, res.vramSlotsUsed);
  P.palEntries = Math.max(P.palEntries, 4 - res.freePalettes);
  if (st.slots.room >= 46) P.roomFullFrames++;
  const bodies = c.bodies;
  P.maxBodies = Math.max(P.maxBodies, bodies.length);
  const live = new Map(bodies.map((b) => [b.addr, b]));
  const hands = c.entities.filter((e) => e.role === 'handCtl');
  P.maxHands = Math.max(P.maxHands, hands.length);
  // player entity, DS core
  const pu = await emu.read(0x020004e4, 32);
  if (ctx.playerUpdate == null) ctx.playerUpdate = pu;
  if (pu !== ctx.playerUpdate && st.gameState === 4 && st.menuState === 1) problems.push(`player update ${hex(pu)} (was ${hex(ctx.playerUpdate)})`);
  const ds = await dsCore(emu);
  if (st.gameState === 4 && (ds.magic !== 'DSOL' || !ds.canaryOk)) problems.push(`DS magic ${JSON.stringify(ds.magic)} canary ${ds.canaryOk}`);
  // entries of every Balore entity that draws with one
  for (const e of c.entities) {
    if (['p2Beam', 'p2Orb', 'p2Child'].includes(e.role)) {
      // phase-2 attacks: the sprite's palette (+0x5A bits 3-6) must be a room entry holding his palette at row 16
      const spr = (e.f5a >> 3) & 15;
      if (e.state === 0) continue;
      if (spr < 0x0a || spr > 0x0d) {
        ctx.counts[`atkpal-${spr}`] = (ctx.counts[`atkpal-${spr}`] ?? 0) + 1;
        if (spr !== 4 && ctx.counts[`atkpal-${spr}`] <= 3) problems.push(`${e.role}@${hex(e.addr)} s${e.state} sprite palette ${spr}`);
      } else if (ptrs.readUInt32LE((spr - 0x0a) * 4) !== PAL) problems.push(`${e.role}@${hex(e.addr)} sprite palette ${spr} holds ${hex(ptrs.readUInt32LE((spr - 0x0a) * 4))}`);
      else if (rows[spr - 0x0a] !== 16) {
        ctx.counts.atkRow = (ctx.counts.atkRow ?? 0) + 1;
        ctx.atkRowSeen ??= {};
        ctx.atkRowSeen[`${e.role}:${spr}:${rows[spr - 0x0a]}`] = (ctx.atkRowSeen[`${e.role}:${spr}:${rows[spr - 0x0a]}`] ?? 0) + 1;
        if (ctx.counts.atkRow <= 3) problems.push(`${e.role}@${hex(e.addr)} s${e.state} draws with entry ${hex(spr, 2)} at row ${rows[spr - 0x0a]} (attacks use row 16)`);
      }
      continue;
    }
    if (!['body', 'handCtl'].includes(e.role)) continue;
    if (e.role === 'handCtl' && e.state === 0) continue;
    if (e.pal2c < 0x0a || e.pal2c > 0x0d) problems.push(`${e.role}@${hex(e.addr)} s${e.state} entry ${hex(e.pal2c, 2)}`);
    else if (ptrs.readUInt32LE((e.pal2c - 0x0a) * 4) !== PAL) problems.push(`${e.role}@${hex(e.addr)} entry ${hex(e.pal2c, 2)} holds ${hex(ptrs.readUInt32LE((e.pal2c - 0x0a) * 4))}`);
    // sprite palette bits agree with +0x2C (the entry low nibble)
    const spr = (e.f5a >> 3) & 15;
    if (spr === 4) ctx.counts.flash = (ctx.counts.flash ?? 0) + 1;
    else if (e.state !== 0 && spr !== (e.pal2c & 15)) {
      const k = `sprpal-${e.role}`;
      ctx.counts[k] = (ctx.counts[k] ?? 0) + 1;
      if ((ctx.counts[k] ?? 0) <= 3) problems.push(`${e.role}@${hex(e.addr)} s${e.state}/${e.sub} sprite palette ${spr} != entry ${hex(e.pal2c, 2)}`);
    }
  }
  // face parts: sprite palette = their body's entry
  for (const e of c.entities) {
    if (!['pupil', 'mirrorHalf', 'part3'].includes(e.role)) continue;
    const b = live.get(e.w18);
    if (!b) continue;
    const spr = (e.f5a >> 3) & 15;
    if (spr !== 4 && !(e.f58 & 0x20) && spr !== (b.pal2c & 15) && !(b.state === 4)) {
      const k = `partpal-${e.role}`;
      ctx.counts[k] = (ctx.counts[k] ?? 0) + 1;
      if (ctx.counts[k] <= 3) problems.push(`${e.role} of ${hex(b.addr)} sprite palette ${spr} != body entry ${hex(b.pal2c, 2)} (body s${b.state}/${b.sub})`);
    }
  }
  // steady colours
  if (!skipColours) {
    for (const e of c.entities) {
      let steady = null;
      if (e.role === 'body' && (e.state === 2 || e.state === 3) && !(e.f58 & 0x20)) steady = 0;
      if (e.role === 'handCtl' && e.state >= 2 && e.state <= 7 && !(e.f58 & 0x20)) steady = 8;
      if (steady === null) continue;
      const i = e.pal2c - 0x0a;
      if (i < 0 || i > 3) continue;
      const who = `${e.role}@${hex(e.addr)}${e.uid === 0x3c ? '(copy)' : ''} s${e.state}`;
      const o = PAL - 0x08000000 + 4 + steady * 32;
      const want = romBuf.subarray(o, o + 32);
      if (rows[i] !== steady) problems.push(`${who}: entry ${hex(e.pal2c, 2)} row ${rows[i]} (want ${steady})`);
      else if (!buf.subarray(i * 32, i * 32 + 32).equals(want)) problems.push(`${who}: entry ${hex(e.pal2c, 2)} buffer colours differ from row ${steady}`);
      else if (!globalPramDiff && !pram.subarray(i * 32, i * 32 + 32).equals(want)) {
        ctx.counts.pramLag = (ctx.counts.pramLag ?? 0) + 1;
        // palette RAM is copied from the buffer at VBlank: one frame of lag is normal; two samples in a row are not
        if (ctx.lastPramBad === frame - 1 || ctx.lastPramBadKey === `${who}`) problems.push(`${who}: entry ${hex(e.pal2c, 2)} palette RAM differs from row ${steady} (twice)`);
        ctx.lastPramBad = frame;
        ctx.lastPramBadKey = who;
      }
    }
  }
  // stacked drawn hands
  const drawn = hands.filter((h) => h.state >= 2 && h.state <= 7 && !(h.f58 & 0x20));
  for (let i = 0; i < drawn.length; i++)
    for (let j = i + 1; j < drawn.length; j++) {
      const a = drawn[i];
      const b = drawn[j];
      if (Math.abs(a.x - b.x) <= 3 && Math.abs(a.y - b.y) <= 3) {
        ctx.counts.stacked = (ctx.counts.stacked ?? 0) + 1;
        if (ctx.counts.stacked <= 3) problems.push(`hands stacked: ${hex(a.addr)} (${a.x},${a.y}) and ${hex(b.addr)} (${b.x},${b.y}), anchors ${a.roomX24}/${b.roomX24}`);
      }
    }
  // orphans: hands / arms / face parts whose body is gone (after 60 frames)
  const orph = c.entities.filter((e) => ['handCtl', 'handArm', 'pupil', 'mirrorHalf', 'part3'].includes(e.role) && !live.has(e.w18));
  for (const e of orph) {
    const k = `${e.addr}:${e.update}:${e.w18}`;
    ctx.orphanSince[k] ??= frame;
    if (frame - ctx.orphanSince[k] > 60) {
      ctx.counts.orphan = (ctx.counts.orphan ?? 0) + 1;
      if (ctx.counts.orphan <= 3) problems.push(`orphan ${e.role}@${hex(e.addr)} s${e.state} of gone body ${hex(e.w18)} for ${frame - ctx.orphanSince[k]} frames`);
    }
  }
  for (const k of Object.keys(ctx.orphanSince)) if (!orph.some((e) => `${e.addr}:${e.update}:${e.w18}` === k)) delete ctx.orphanSince[k];
  // hidden but not dying body
  for (const b of bodies) {
    if ((b.f58 & 0x20) && b.state !== 4 && b.state !== 0 && b.state !== 1) problems.push(`body ${hex(b.addr)} s${b.state} hidden while not dying (hp ${b.hp})`);
  }
  // per-body hands: at most 2 each
  for (const b of bodies) {
    const n = hands.filter((h) => h.w18 === b.addr).length;
    if (n > 2) problems.push(`body ${hex(b.addr)} has ${n} hands`);
  }
  if (bodies.length > 2) problems.push(`${bodies.length} Balore bodies`);
  const sample = {
    f: frame, label, room: st.slots.room, part: st.slots.particles, affine: res.affineUsed, oam: res.oamOn, vram: res.vramSlotsUsed,
    pals: res.palettes.map((p) => `${p.pal === hex(PAL) ? 'B' : p.pal === '0x00000000' ? '-' : '?'}${p.row}`).join(' '),
    bodies: bodies.map((b) => `${b.uid === 0x3c ? 'C' : 'O'}${b.state}/${b.sub} hp${b.hp} e${hex(b.pal2c, 2)}${b.f58 & 0x20 ? 'h' : ''}`).join(' '),
  };
  return { problems, sample, census: c, res, status: st };
}

/** Counts reward entities (orb, soul) in the particle slots by slot into `seen`. */
export async function scanRewards(emu, seen) {
  const buf = await emu.readBytes(0x02002a88, 135 * 0x84);
  for (let i = 0; i < 135; i++) {
    const u = buf.readUInt32LE(i * 0x84);
    if (u === ORB && !seen.orbNow.has(i)) {
      seen.orb++;
      seen.orbNow.add(i);
    } else if (u !== ORB) seen.orbNow.delete(i);
    if (u === SOUL && !seen.soulNow.has(i)) {
      seen.soul++;
      seen.soulNow.add(i);
    } else if (u !== SOUL) seen.soulNow.delete(i);
  }
}
export const newRewards = () => ({ orb: 0, soul: 0, orbNow: new Set(), soulNow: new Set() });

/** Attack tracker: eye beams per body, flames per beam window, flares. */
export function newAttacks() {
  return { beams: { O: 0, C: 0, '?': 0 }, flares: 0, flames: 0, prevBeams: new Map(), prevFlames: new Set(), prevFlares: new Set(), beamsAtOnce: 0, flamesPerBeam: [], open: new Map() };
}
export function trackAttacks(atk, census, origAddr, copyAddr) {
  const ents = census.entities;
  const beams = new Map(ents.filter((e) => e.update === SWEEP).map((e) => [e.addr, e.w18]));
  const flames = new Set(ents.filter((e) => e.update === FLAME).map((e) => e.addr));
  const flares = new Set(ents.filter((e) => e.update === FLARE).map((e) => e.addr));
  for (const [a, owner] of beams)
    if (!atk.prevBeams.has(a)) {
      const who = owner === origAddr ? 'O' : owner === copyAddr ? 'C' : '?';
      atk.beams[who]++;
      atk.open.set(a, { who, flames: 0 });
    }
  for (const [a, rec] of atk.open)
    if (!beams.has(a)) {
      atk.flamesPerBeam.push(`${rec.who}${rec.flames}`);
      atk.open.delete(a);
    }
  let newFlames = 0;
  for (const a of flames) if (!atk.prevFlames.has(a)) newFlames++;
  atk.flames += newFlames;
  // attribute new flames to the open beams (one beam at a time with a throttle)
  if (newFlames && atk.open.size) for (const rec of atk.open.values()) rec.flames += newFlames / atk.open.size;
  for (const a of flares) if (!atk.prevFlares.has(a)) atk.flares++;
  atk.beamsAtOnce = Math.max(atk.beamsAtOnce, beams.size);
  atk.prevBeams = beams;
  atk.prevFlames = flames;
  atk.prevFlares = flares;
}

export { BALORE_ROLES, hex };
