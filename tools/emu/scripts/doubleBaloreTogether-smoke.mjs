#!/usr/bin/env node
// tools/emu/scripts/doubleBaloreTogether-smoke.mjs - emulator smoke test of "Double Balore (stacked)" (DiamondSoul mod
// doubleBaloreTogether, experimental) in the window-free emulator (tools/emu). For a test-build ROM made by
// doubleBaloreTogether-roms.mjs (gym + the mod, optionally the Balore challenge windy / bouncy; the scratch configs
// mirrored / offset write the retired placements, e.g. the side-by-side build the user play-tested, for comparisons):
//   setup      new game, god mode (gym mailbox), gym route to Balore, through his door, walk in until his cutscene
//              takes over; then frame by frame: the copy (uid 0x3C, var A 0) must appear right after the first body,
//              both run their entry together, the copy's body and hands take the first one's palette entries (no new
//              entry, VRAM slots unchanged), the hands' anchors follow their bodies (stacked: the game's own 64 / 448
//              for both pairs; retired placements: four distinct anchors), the copy is mirrored as the option block
//              says (stacked: never), stacked: both on the spot; wait until both idle in state 2 (savestate
//              <rom>-s0.state);
//   p1         both fight --long frames (default 3600) in phase 1 (HP kept above 2000): every drawn steady body / hand
//              keeps its entry at its steady row with the ROM's colours (OBJ palette buffer = palette data), every
//              body and hand has a valid entry, resources sampled; no crash, reset or hang; the OAM every 4 frames
//              against the per-scanline sprite budget (scanlines lost per kind, lag) and the exact-duplicate rule of
//              the OBJ pass (stacked: the copy's face merged in nearly every frame, no pixel-identical pair of his
//              sprites left in OAM); stacked: both bodies at the same room y in every sample (the bob sync);
//              stacked, the fists (fistTracker): per side how often the two fists lie exactly on top of each other,
//              every slam per hand, the copy's strikes at once against fistChoices of his seed (own seeds), every fist
//              or arm sprite the pass drew once checked for a pixel-identical twin and the same entities and hitboxes
//              on its side; a montage of fists landing apart (<rom>-fists-apart-montage.png);
//   hits       (stacked, from s0) both at 3900 HP, the bot fights --long / 2 frames without HP held: every hit on the
//              one face reaches both (the same HP in every sample, both lose HP);
//   p2         both set to 1900 HP (phase 2) and fight --long frames (HP kept >= 300): the same palette checks, peaks of
//              room slots (below 46), affine matrices, OAM; every flare / eye beam / floor flame (room or particle slot)
//              draws with the attack entry at row 16; eye beams and floor flames counted PER BODY by the module's
//              spawn counters (DBTR_SPAWN*): both fire about equally often, 17 flames per beam, and (capacity rules on,
//              the default) not one of his phase-2 spawns failed (DBTR_NOSLOT), the hidden fists are retired, lag
//              frames (game frame counter vs emulated frames) reported; with a test throttle (t-light/normal/strict):
//              one eye beam at a time and each body's longest wait (DBTR_MAXWAIT*) at most DBTO_MAXHOLD + one sweep;
//              with an impossible reserve (ROM config r40) the cap must fire (savestate <rom>-s2.state);
//   rate       (from s0; the acceptance measurement) both pinned to one HP band - hi: 1200-1999 HP, a beam every 128
//              frames; lo: 300-999, every 80 - their beam timers set in step or half a cycle apart, then --long frames
//              with the bot fighting: per body eye beams and floor flames (module counters) per 3600 game frames, failed
//              spawns, particle-slot placements, embers left out, hums kept, two beams at once (census of room and
//              particle slots), floor flames in particle slots with their hitbox armed, lag frames, resource peaks,
//              palettes; with --baseline <report of the same base's "lone" ROM> each body must be within +-15 % of the
//              lone Balore (beams and flames). A "lone" ROM (config lone: the copy is never spawned) runs this plan
//              alone (hi, lo) and is the baseline. The OBJ line budget (double-balore.md 13): OAM every 4 frames against
//              the GBA's 1210 sprite cycles per scanline (mGBA's model and a conservative one), scanlines lost per kind
//              (floor flames, eye-beam segments, flares, faces, fists, Soma, particles) and the module's counters: at the
//              game's speed no floor flame loses a scanline, eye-beam segments in at most 1 % and faces in at most 3 % of
//              the samples (20 % with the offset placement: both faces always on the same lines; stacked: the bound in
//              STACKED_BOUNDS, measured 2026-10-20); with the speed roll making Balore faster the floor flames alone
//              can overflow: at most 2 % of the flame sprites cut and 1 % cut whole (the ROM config obj0 is the control
//              without the pass);
//   origFirst  (from s2) the original is killed: the copy keeps his colours through the whole death (row and
//              colours checked every other frame), the dying one fades on a hand entry of his own (both in phase 2:
//              their hands hidden) or is hidden after his fade, his hidden hands and arms are retired, he is deleted
//              at his reward substate: no orb, no soul, BossFlags bit 6 clear, fight bit on; the copy fights 600
//              frames, is killed: exactly one orb and one soul, BossFlags bit 6, fight bit off, module done, Soma in
//              control;
//   copyFirst  (from s2) the same with the copy killed first;
//   mixed      (from s0) one in phase 2 (the original, or the copy when his share starts him there) while the other
//              stays in phase 1 for 600 frames (the first one's hands retract and hide while the other's punch: the
//              shared hand entries keep their colours), then the one in phase 2 is killed with the other's hands
//              drawn (no free entry: his fade is held, he is hidden after it), the other fights on, goes to phase 2,
//              is killed: one orb, one soul;
//   pause      (from s2) the pause menu is opened for 120 frames and closed (the game reloads the four room palettes
//              from their row bytes): colours checked after, both fight 300 more frames;
//   attackEntry (from s0; verifier F2) one in phase 2 (his flares load the attack entry, row 16), the other punching;
//              the first is killed between two eye beams and his phase-2 attacks are removed at once (DeleteEntity in
//              the game, through the spike's call stub), so nothing names the attack entry while he could still be
//              moved before his fade (what the speed roll's double updates do by themselves); he must never be moved
//              to it (its row stays 16, no -1 fallback); the survivor's phase 2 (900 frames): every attack draws with
//              the attack entry at row 16; one orb, one soul;
//   p1         also (retired placements only): the fists of the two never punch on top of each other (stacked samples,
//              verifier F3; the stacked placement puts each side's two fists on one anchor on purpose: reported);
//   windy / bouncy ROMs (the Balore challenge on): the arena effect runs while both fight, still runs after the first
//              killing blow (the survivor is up; at most a warm-up's gap), stops after the second.
//
//   node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --rom <dbt-*.gba> [--out <dir>] [--json <file>]
//        [--plans p1,hits,p2,origFirst,copyFirst,mixed,pause,attackEntry,rate] [--long 3600] [--keep-states]
//        [--baseline <smoke json of the lone ROM>] [--rate-runs hi-step,hi-half,lo-step,lo-half]
//   node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --dir <dir of dbt-*.gba> [--out <dir>] ...
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { inControl, newGameToControl } from './aos-flow.mjs';
import { ENTITY, GAME, REPO, ROOM_SLOT0, ROOM_SLOTS, chaseAndHit, enterBossRoom, gymTo, hex, montage, must, parseArgs, readMeta, readOptions, safeOutDir, toughen } from './juliusTwin-lib.mjs';
import { baloreCensus, callGame, installStub, resources } from './doubleBalore-spike-lib.mjs';

export const DBT = Object.freeze({
  ram: 0x0203f380,
  uid: 0x3c,
  id: 0x6d,
  update: 0x080b5dc1,
  hand: 0x080b4c7d,
  arm: 0x080b4a29,
  palette: 0x0820b92c,
  sweep: 0x080b53f9, // phase-2 eye beam (drops the floor flames)
  flame: 0x080b5225, // phase-2 floor flame
  flare: 0x080b5095, // phase-2 flare (two per phase-2 entry)
  particle: 0x08045c9d, // Particle_Create's generic particle (his embers)
  frameCounter: 0x02000000, // game frames (a lag frame does not count)
  flagBit: 6,
  dying: 4,
  phase2: 3, // his phase 2 (eye beams, flares, floor flames)
  attackRow: 16, // the row his phase-2 attacks ask LoadPalette for (their entry keeps it)
  hideSub: 5,
  rewardSub: 6,
  bodySteady: 0,
  handSteady: 8,
  rewards: { orb: 0x080d6b0d, soul: 0x080446d5 },
  record: 0x0203f2a0,
  objPalBuffer: 0x02011ddc, // OBJ palette buffer (FUN_0803C7B4's destination: + entry * 32)
  states: ['idle', 'fight', 'one left', 'done', 'failed'],
  status: ['none', 'new visit', 'copy spawned', 'spawn refused, retrying', 'gave up (one Balore)', 'copy adopted', 'first one removed before his rewards', 'both gone'],
  events: { spawned: 0x1, moved: 0x2, failed: 0x4, hidden: 0x8, deleted: 0x10, repointed: 0x20, done: 0x40, retired: 0x80, held: 0x100, anchored: 0x200, adopted: 0x400, capped: 0x800, pslot: 0x1000, noslot: 0x2000, thinned: 0x4000, humkept: 0x8000, synced: 0x10000, caughtUp: 0x20000, mirrored: 0x40000, turnHeld: 0x80000, ownSeed: 0x100000, readyHeld: 0x200000, fistMerged: 0x400000, fistKept: 0x800000, turnUndone: 0x1000000 },
  bands: { hi: { pin: [1200, 1999], cycle: 128 }, lo: { pin: [300, 999], cycle: 80 } }, // phase-2 beam cycle by HP (0x080B592C)
});
const RM_ACTIVE = 0x0203f102; // roomEffects RAM: 1 = the effect ran this frame

export function readDbtOptions(romFile) {
  const { bytes: b } = readOptions(romFile, 'doubleBaloreTogether', 'dbt_opts', 0x34);
  return {
    flags: b[0], pct: b[1], copyX: b.readInt16LE(2), copyY: b.readInt16LE(4), origX: b.readInt16LE(6), copyHp: b.readUInt16LE(8), maxHp: b.readUInt16LE(10),
    anchors: { origL: b.readInt16LE(12), origR: b.readInt16LE(14), copyL: b.readInt16LE(16), copyR: b.readInt16LE(18) },
    reserve: b[0x14], tries: b[0x15], minFree: b[0x16], hideSub: b[0x17], rewardSub: b[0x18], bodyRow: b[0x19], handRow: b[0x1a], bodySteady: b[0x1b], handSteady: b[0x1c], hold: b[0x1d], maxHold: b[0x1e],
    update: b.readUInt32LE(0x20), palette: b.readUInt32LE(0x24),
    roomKeep: b[0x28], partReserve: b[0x29], emberCap: b[0x2a], emberCull: b[0x2b], emberBudget: b[0x2c],
    // the OBJ line budget (DBTOR_* rules, 0 = off: the scratch control "obj0"; cycles per scanline)
    objRules: b[0x2d], objBudget: b.readUInt16LE(0x2e),
    // DBTF_CAPACITY (phase 2 at the game's rate); tries 0 = the "lone" scratch ROM: the copy is never spawned
    capacity: (b[0] & 0x80) !== 0, lone: b[0x15] === 0,
    // DBTO_SYNC (stacked: the copy's bob kept in step); the placement the block describes (stacked: the copy on the
    // original's x, not mirrored; mirrored: DBTF_MOVEORIG; else offset)
    sync: b[0x1f], lockstep: (b[0x1f] & 2) !== 0, turnLock: (b[0x1f] & 4) !== 0, placement: b.readInt16LE(2) === b.readInt16LE(6) && !(b[0] & 0x02) ? 'stacked' : b[0] & 0x04 ? 'mirrored' : 'offset',
    // DBTO_SYNC bit 3: the copy's fists draw from their own stream (seeded with DBTO_FISTSEED at his spawn)
    ownSeed: (b[0x1f] & 8) !== 0, fistSeed: b.readUInt32LE(0x30),
  };
}

/** The fists' RAM block (FISTR_* of the asm, DBT_FIST_RAM of the engine). */
export const DBT_FIST = Object.freeze({ ram: 0x0203f3e0 });
export async function dbtFistRam(emu) {
  const b = await emu.readBytes(DBT_FIST.ram, 0x20);
  return {
    prng: b.readUInt32LE(0), draws: { orig: b.readUInt16LE(4), copy: b.readUInt16LE(6) }, atOnce: { orig: b.readUInt16LE(8), copy: b.readUInt16LE(10) },
    ready: b[12], merged: b[13], kept: b[14], gate: b[15], mergeFrames: b.readUInt16LE(16), mergeSprites: b.readUInt16LE(18), keptSprites: b.readUInt16LE(20),
    held: b.readUInt16LE(22), heldMax: b.readUInt16LE(24), heldNow: b.readUInt16LE(26), undone: b[28],
  };
}

/**
 * The copy's fist stream as the ROM draws it (dbt_rand; dbtFistChoices of the engine): xorshift32 13/17/5 from the
 * seed, the upper half of each state; true = a strike at once (value & 63 <= 31). -> the first n choices.
 */
export function fistChoices(seed, n) {
  let x = seed >>> 0 || 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    out.push(((x >>> 16) & 63) <= 31);
  }
  return out;
}

/**
 * The bytes of an entity that are its identity (dbt_cmpmask of the asm, which never compares them): list links
 * (0x08-0x09), an arm's own slot number (0x10; a hand's 0x10 is 0 there), an arm's hand / a hand's word (0x14-0x17), the owner body (0x18-0x1B), a hand's keyframe block
 * (0x28-0x2B), the sprite record (0x64-0x67), the hitbox index (0x73); of 0x58 only bits 5-7 count (bits 0-4 are the
 * affine matrix index). -> offsets of the bytes in which two 0x84-byte entities differ otherwise.
 */
const ENTITY_IDENTITY = new Set([0x08, 0x09, 0x10, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x28, 0x29, 0x2a, 0x2b, 0x64, 0x65, 0x66, 0x67, 0x73]);
export function entityDiff(a, b) {
  const out = [];
  for (let i = 0; i < 0x84; i++) {
    if (ENTITY_IDENTITY.has(i)) continue;
    const m = i === 0x58 ? 0xe0 : 0xff;
    if ((a[i] & m) !== (b[i] & m)) out.push(i);
  }
  return out;
}

/** Bounds of the phase-1 OBJ checks with the copy's fists on their own stream (measured 2026-10-20, double-balore.md 16). */
export const OWNSEED_BOUNDS = { p1Face: 0.4, p1Fist: 0.15, overlapMax: 0.9 };

/**
 * Phase 1 with the two pairs of fists on their own timing (DBTO_SYNC ownSeed): a tracker fight() calls every step.
 *   sample(n): one read of the room slots; per side (h-flip = left) the original's and the copy's hand and arm: both
 *     drawn, exactly on top of each other (hands and arms at the same x / y, 16.16), the same entities (entityDiff of
 *     hands and arms empty); slams (hand state 6) per hand counted with their start frames; a screenshot when one
 *     fist lands (state 6 substate 3) while the other side's same-side fist is elsewhere (montage "fists apart");
 *   mergeCheck(): every 4 frames, the shadow OAM the pass just fitted (0x03000C58, the entries the game wrote this
 *     frame) and the hitbox table: every fist / arm sprite the pass disabled (mode 2 on a hand's OBJ palette, 64 x 64)
 *     must have an enabled pixel-identical twin (attributes 0-2 but the matrix index, the same four matrix parameters)
 *     and its side's two hands and two arms must be the same entities (entityDiff) with the same hitbox and hurtbox:
 *     else a violation (a fist dropped that was a threat of its own).
 */
function fistTracker(emu, ctx) {
  const t = {
    steps: 0, bothDrawn: { L: 0, R: 0 }, overlap: { L: 0, R: 0 }, sameEntities: { L: 0, R: 0 }, bothSidesOverlap: 0, bothSidesDrawn: 0,
    slams: { orig: { L: 0, R: 0 }, copy: { L: 0, R: 0 } }, slamAt: { orig: { L: [], R: [] }, copy: { L: [], R: [] } },
    diffWhileOverlap: {}, merge: { samples: 0, fistSpritesMerged: 0, samplesWithMerge: 0, violations: [] }, shots: [], lastShot: -1000,
  };
  const prev = new Map();
  const census = async () => {
    const buf = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
    const ram = await emu.readBytes(DBT.ram + 4, 8);
    const orig = ram.readUInt32LE(0);
    const copy = ram.readUInt32LE(4);
    const hands = {};
    const byHand = new Map();
    for (let i = 0; i < ROOM_SLOTS; i++) {
      const o = i * ENTITY;
      const u = buf.readUInt32LE(o);
      if (u !== DBT.hand) continue;
      const owner = buf.readUInt32LE(o + 0x18);
      const role = owner === orig ? 'orig' : owner === copy ? 'copy' : null;
      if (!role) continue;
      const side = buf[o + 0x58] & 0x40 ? 'L' : 'R';
      const h = { addr: ROOM_SLOT0 + o, role, side, raw: buf.subarray(o, o + ENTITY), state: buf[o + 0x0a], sub: buf[o + 0x0b], x: buf.readInt32LE(o + 0x40), y: buf.readInt32LE(o + 0x44), drawn: !(buf[o + 0x58] & 0x20) && buf[o + 0x0a] >= 2 && buf[o + 0x0a] <= 8, pal: (buf[o + 0x5a] >> 3) & 15 };
      hands[`${role}${side}`] = h;
      byHand.set(h.addr, h);
    }
    const arms = {};
    for (let i = 0; i < ROOM_SLOTS; i++) {
      const o = i * ENTITY;
      if (buf.readUInt32LE(o) !== DBT.arm) continue;
      const h = byHand.get(buf.readUInt32LE(o + 0x14));
      if (h) arms[`${h.role}${h.side}`] = { addr: ROOM_SLOT0 + o, raw: buf.subarray(o, o + ENTITY), x: buf.readInt32LE(o + 0x40), y: buf.readInt32LE(o + 0x44), hit: buf[o + 0x72], hitIdx: buf[o + 0x73] };
    }
    return { hands, arms };
  };
  const inView = (h) => h.drawn && (h.x >> 16) >= -8 && (h.x >> 16) <= 248 && (h.y >> 16) >= -16 && (h.y >> 16) <= 176; // (its centre; 64 x 64)
  t.sample = async (n) => {
    t.steps++;
    const { hands, arms } = await census();
    let both = 0;
    let over = 0;
    for (const s of ['L', 'R']) {
      const ho = hands[`orig${s}`];
      const hc = hands[`copy${s}`];
      for (const h of [ho, hc]) {
        if (!h) continue;
        const k = `${h.role}${s}`;
        const p = prev.get(k);
        if (h.state === 6 && p?.state !== 6) {
          t.slams[h.role][s]++;
          t.slamAt[h.role][s].push(n);
        }
        // a fist lands while the other Balore's fist of that side is elsewhere: the montage (both on the screen)
        const other = h === ho ? hc : ho;
        if (h.state === 6 && h.sub === 3 && !(p?.state === 6 && p?.sub === 3) && other && !(other.state === 6 && other.sub === 3) && Math.abs((other.x >> 16) - (h.x >> 16)) + Math.abs((other.y >> 16) - (h.y >> 16)) > 24 && inView(h) && inView(other) && t.shots.length < 8 && n - t.lastShot >= 150) {
          t.lastShot = n;
          t.shots.push(await ctx.shot(`fists-apart-${h.role}-${s}-${n}`));
        }
        prev.set(k, { state: h.state, sub: h.sub });
      }
      if (!ho?.drawn || !hc?.drawn) continue;
      both++;
      t.bothDrawn[s]++;
      const ao = arms[`orig${s}`];
      const ac = arms[`copy${s}`];
      const exact = ho.x === hc.x && ho.y === hc.y && !!ao && !!ac && ao.x === ac.x && ao.y === ac.y;
      if (exact) {
        over++;
        t.overlap[s]++;
        const d = [...entityDiff(ho.raw, hc.raw).map((i) => `h${hex(i, 2)}`), ...(ao && ac ? entityDiff(ao.raw, ac.raw).map((i) => `a${hex(i, 2)}`) : [])];
        if (!d.length) t.sameEntities[s]++;
        for (const k of d) t.diffWhileOverlap[k] = (t.diffWhileOverlap[k] ?? 0) + 1;
      }
    }
    if (both === 2) {
      t.bothSidesDrawn++;
      if (over === 2) t.bothSidesOverlap++;
    }
  };
  t.mergeCheck = async () => {
    const { hands, arms } = await census();
    const cnt = await emu.readBytes(0x030019d8, 4);
    const n = Math.min(128, Math.max(cnt.readUInt16LE(0), cnt.readUInt16LE(2)));
    const oam = await emu.readBytes(0x03000c58, 1024);
    const hb = await emu.readBytes(0x03001a58, 256 * 8);
    t.merge.samples++;
    const sideOk = {};
    const pals = {};
    for (const s of ['L', 'R']) {
      const ho = hands[`orig${s}`];
      const hc = hands[`copy${s}`];
      const ao = arms[`orig${s}`];
      const ac = arms[`copy${s}`];
      for (const h of [ho, hc]) if (h) (pals[h.pal] ??= new Set()).add(s);
      const hbEq = (a, b) => !(a.hit & 1) || hb.subarray(a.hitIdx * 8, a.hitIdx * 8 + 8).equals(hb.subarray(b.hitIdx * 8, b.hitIdx * 8 + 8));
      sideOk[s] = !!(ho && hc && ao && ac) && !entityDiff(ho.raw, hc.raw).length && !entityDiff(ao.raw, ac.raw).length && hbEq(ao, ac) && ((ho.raw[0x72] & 1) === 0 || hb.subarray(ho.raw[0x73] * 8, ho.raw[0x73] * 8 + 8).equals(hb.subarray(hc.raw[0x73] * 8, hc.raw[0x73] * 8 + 8)));
    }
    const mat = (i) => {
      const m = (oam.readUInt16LE(i * 8 + 2) >> 9) & 31;
      return [0, 1, 2, 3].map((k) => oam.readUInt16LE((m * 4 + k) * 8 + 6)).join(',');
    };
    const key = (i) => `${oam.readUInt16LE(i * 8) & ~0x300 & 0xffff},${oam.readUInt16LE(i * 8 + 2) & ~0x3e00 & 0xffff},${oam.readUInt16LE(i * 8 + 4)},${mat(i)}`;
    let merged = 0;
    for (let i = 0; i < n; i++) {
      const a0 = oam.readUInt16LE(i * 8);
      const a1 = oam.readUInt16LE(i * 8 + 2);
      const pal = oam.readUInt16LE(i * 8 + 4) >> 12;
      if (((a0 >> 8) & 3) !== 2 || a0 >> 14 !== 0 || a1 >> 14 !== 3 || !pals[pal]) continue;
      // a disabled 64 x 64 sprite on a hand's palette: the pass merged a fist or an arm (the game never disables one)
      merged++;
      let twin = false;
      for (let j = 0; j < n && !twin; j++) {
        if (j === i || ((oam.readUInt16LE(j * 8) >> 8) & 3) !== 1) continue;
        if (key(j) === key(i)) twin = true;
      }
      const ok = [...pals[pal]].every((s) => sideOk[s]);
      if (!twin || !ok) t.merge.violations.push({ i, pal, twin, sides: [...pals[pal]], sideOk: { ...sideOk } });
    }
    t.merge.fistSpritesMerged += merged;
    if (merged) t.merge.samplesWithMerge++;
  };
  t.report = () => {
    const { shots, lastShot, sample, mergeCheck, report, ...r } = t;
    const share = (a, b) => (b ? +(a / b).toFixed(4) : null);
    // how far apart in time the two pairs' slams of one side are: for each copy slam, the nearest original slam
    const gaps = { L: [], R: [] };
    for (const s of ['L', 'R']) for (const c of t.slamAt.copy[s]) if (t.slamAt.orig[s].length) gaps[s].push(Math.min(...t.slamAt.orig[s].map((o) => Math.abs(o - c))));
    const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null);
    return {
      ...r, slamAt: undefined, montageShots: shots.length,
      overlapShare: { L: share(t.overlap.L, t.bothDrawn.L), R: share(t.overlap.R, t.bothDrawn.R), bothSides: share(t.bothSidesOverlap, t.bothSidesDrawn) },
      sameEntitiesShare: { L: share(t.sameEntities.L, t.bothDrawn.L), R: share(t.sameEntities.R, t.bothDrawn.R) },
      slamGap: { L: { n: gaps.L.length, sameFrame: gaps.L.filter((g) => g === 0).length, median: med(gaps.L) }, R: { n: gaps.R.length, sameFrame: gaps.R.filter((g) => g === 0).length, median: med(gaps.R) } },
    };
  };
  t.shotFiles = () => t.shots;
  return t;
}

/**
 * The OBJ pass's exact-duplicate rule (DBTOR_DEDUPE, double_balore_together.asm dbt_obj_pass step 0) on 1 KiB of OAM:
 * an entry that is pixel for pixel an earlier kept one - not affine, OBJ palette 4 or 10-13 but the attack entry
 * (`atk`), attributes 0-2 equal; or affine 64 x 64 single size on 10-13, attributes 0-2 equal but the matrix index and
 * the same four matrix parameters. -> the indices of the duplicates (the later ones) and, per index, the one it repeats.
 */
export function oamDuplicates(oam, atk) {
  const kept = [];
  const dups = [];
  const word = (i) => oam.readUInt32LE(i * 8);
  const mat = (i) => {
    const m = (oam.readUInt16LE(i * 8 + 2) >> 9) & 31;
    return [0, 1, 2, 3].map((k) => oam.readUInt16LE((m * 4 + k) * 8 + 6)).join(',');
  };
  for (let i = 0; i < 128; i++) {
    const a0 = oam.readUInt16LE(i * 8);
    const a1 = oam.readUInt16LE(i * 8 + 2);
    const pal = oam.readUInt16LE(i * 8 + 4) >> 12;
    const mode = (a0 >> 8) & 3;
    const his = pal >= 10 && pal <= 13;
    let mask = 0;
    if (mode === 0) {
      if (pal === atk || !(his || pal === 4)) continue;
    } else if (mode === 1) {
      if (a0 >> 14 !== 0 || a1 >> 14 !== 3 || !his) continue;
      mask = 0x3e000000;
    } else continue;
    const w = (word(i) & ~mask) >>> 0;
    const a2 = oam.readUInt16LE(i * 8 + 4);
    const twin = kept.find((j) => ((word(j) & ~mask) >>> 0) === w && oam.readUInt16LE(j * 8 + 4) === a2 && (!mask || mat(j) === mat(i)));
    if (twin !== undefined) dups.push({ i, of: twin });
    else if (kept.length < 32) kept.push(i);
  }
  return dups;
}

/** OAM with the given entries disabled (mode 2, as dbt_oam_hide does). */
export function oamWithout(oam, idx) {
  const o = Buffer.from(oam);
  for (const i of idx) o.writeUInt16LE((o.readUInt16LE(i * 8) & ~0x300) | 0x200, i * 8);
  return o;
}

/**
 * Stacked bounds of the OBJ checks (measured 2026-10-20, docs/re/diamond/double-balore.md 14; samples of OAM every 4
 * frames, mGBA's sprite model): phase 1 puts each side's four fists and arms (affine 64 x 64, 138 cycles each) on the
 * same lines, so the faces (last in OAM) lose lines often there whatever the pass does.
 */
export const STACKED_BOUNDS = { p1Face: 0.4, p1Fist: 0.15, p2Face: 0.2, p1MergedFrames: 0.9 };
/**
 * With the lockstep (DBTO_SYNC bit 1, 2026-10-20; double-balore.md 15): each side's two fists and arms move as one and
 * the pass draws them once, so phase 1 costs the line budget what one Balore does (measured: no face or fist line lost
 * in mGBA's model in 900 samples on the vanilla map); the bounds leave room for Soma's sprites and the hit sparks.
 */
export const LOCKSTEP_BOUNDS = { p1Face: 0.03, p1Fist: 0.02, handsApart: 0.02 };

/**
 * Balore's class in the speed roll of this ROM (the enemySpeed module's option block, 0 when the module is absent or
 * off): 1..20 = faster (an extra update on k of 20 frames: 10 = +50 %, 20 = +100 %), 0x81.. = slower (the 20-frame
 * module since 2026-10-20; the roll itself never changes a boss: only the scratch config x2 sets his class).
 */
export function baloreSpeedClass(romFile) {
  const tpl = JSON.parse(fs.readFileSync(path.join(REPO, 'src/engines/diamond/templates/enemySpeed.json'), 'utf8'));
  const at = parseInt(tpl.symbols.spd_config, 16);
  const fd = fs.openSync(romFile, 'r');
  const b = Buffer.alloc(0x18 + DBT.id + 1);
  fs.readSync(fd, b, 0, b.length, 0x007b0000 + at);
  fs.closeSync(fd);
  return b[0] ? b[0x18 + DBT.id] : 0;
}

export async function dbtRam(emu) {
  const b = await emu.readBytes(DBT.ram, 0x40);
  return {
    state: b[0], stateText: DBT.states[b[0]] ?? String(b[0]), status: b[1], statusText: DBT.status[b[1]] ?? String(b[1]), tries: b[2], fights: b[3],
    orig: b.readUInt32LE(4), copy: b.readUInt32LE(8), events: b.readUInt32LE(12), suppressed: b.readUInt16LE(16), holds: b.readUInt16LE(18),
    sharedBody: b[20], sharedHand: b[21], fallbacks: b[22], retired: b[23], deleted: b[24], peak: b[25], repEntry: b[26], anchors: b[27], free: b[28], mirrors: b[31], repBody: b.readUInt32LE(32),
    // the throttle (DBTR_GRANT .. DBTR_MAXWAITC): latch, tie-break, current waits, beams per body, longest waits
    grant: b[0x1d], last: b[0x1e], wait: { orig: b.readUInt16LE(0x24), copy: b.readUInt16LE(0x26) }, beams: { orig: b.readUInt16LE(0x28), copy: b.readUInt16LE(0x2a) },
    maxWait: { orig: b.readUInt16LE(0x2c), copy: b.readUInt16LE(0x2e) },
    // every spawn of his (DBTR_SPAWN*: eye beams and floor flames per body; a Balore alone counts as the original), the
    // capacity rules' counters: particle placements, embers left out, spawns that got nothing, hums kept
    spawn: { beams: { orig: b.readUInt16LE(0x30), copy: b.readUInt16LE(0x32) }, flames: { orig: b.readUInt16LE(0x34), copy: b.readUInt16LE(0x36) } },
    particleSlots: b.readUInt16LE(0x38), thinned: b.readUInt16LE(0x3a), noSlot: b[0x3c], humKept: b[0x3d], embers: b[0x3e], flames: b[0x3f],
  };
}

/** Counter deltas between two dbtRam reads (u16 / u8 counters; they never wrap in one run). */
export function ramDelta(a, z) {
  return {
    beams: { orig: z.spawn.beams.orig - a.spawn.beams.orig, copy: z.spawn.beams.copy - a.spawn.beams.copy },
    flames: { orig: z.spawn.flames.orig - a.spawn.flames.orig, copy: z.spawn.flames.copy - a.spawn.flames.copy },
    particleSlots: z.particleSlots - a.particleSlots, thinned: z.thinned - a.thinned, noSlot: z.noSlot - a.noSlot, humKept: z.humKept - a.humKept,
  };
}

async function globals(emu) {
  return {
    bossFlags: await emu.read(0x0200037e, 16), globalFlags: await emu.read(0x0200042c, 32), song: await emu.read(GAME.song, 16),
    equip: [...(await emu.readBytes(GAME.equip, 6))], xp: await emu.read(GAME.xp, 32), currentBoss: await emu.read(GAME.currentBoss, 32),
  };
}
const fightOn = (g) => (g.globalFlags & 2) !== 0;
const flagSet = (g) => ((g.bossFlags >> DBT.flagBit) & 1) === 1;

/** The two bodies by role (the original: not ours; the copy: uid 0x3C) and their hands / arms / face parts. */
async function bodies(emu) {
  const c = await baloreCensus(emu);
  const orig = c.bodies.find((b) => b.uid !== DBT.uid) ?? null;
  const copy = c.bodies.find((b) => b.uid === DBT.uid) ?? null;
  const of = (b, role) => (b ? c.entities.filter((e) => e.role === role && e.w18 === b.addr) : []);
  return { c, orig, copy, origHands: of(orig, 'handCtl'), copyHands: of(copy, 'handCtl'), origArms: of(orig, 'handArm'), copyArms: of(copy, 'handArm') };
}

/**
 * Every drawn Balore body in state 2/3 and hand in states 2-7 (the steady ones) must draw with a valid entry that
 * holds his palette at the steady row (0 / 8) with the ROM's colours in the OBJ palette buffer. -> list of problems.
 */
async function paletteCheck(emu, romBuf, pal) {
  const rows = await emu.readBytes(0x020003f0, 4);
  const ptrs = await emu.readBytes(0x020003e0, 16);
  const buf = await emu.readBytes(DBT.objPalBuffer + 0x0a * 32, 4 * 32);
  const c = await baloreCensus(emu);
  const bad = [];
  for (const e of c.entities) {
    let steady = null;
    if (e.role === 'body' && (e.state === 2 || e.state === 3) && !(e.f58 & 0x20)) steady = DBT.bodySteady;
    if (e.role === 'handCtl' && e.state >= 2 && e.state <= 7 && !(e.f58 & 0x20)) steady = DBT.handSteady;
    if (steady === null) continue;
    const i = e.pal2c - 0x0a;
    const who = `${e.role}@${hex(e.addr)}${e.uid === DBT.uid ? '(copy)' : ''} s${e.state}`;
    if (i < 0 || i > 3) {
      bad.push(`${who}: entry ${hex(e.pal2c, 2)}`);
      continue;
    }
    if (ptrs.readUInt32LE(i * 4) !== pal) bad.push(`${who}: entry ${hex(e.pal2c, 2)} holds ${hex(ptrs.readUInt32LE(i * 4))}`);
    else if (rows[i] !== steady) bad.push(`${who}: entry ${hex(e.pal2c, 2)} row ${rows[i]} (want ${steady})`);
    else {
      const o = pal - 0x08000000 + 4 + steady * 32;
      if (!buf.subarray(i * 32, i * 32 + 32).equals(romBuf.subarray(o, o + 32))) bad.push(`${who}: entry ${hex(e.pal2c, 2)} colours differ from row ${steady}`);
    }
  }
  return bad;
}

/** Counts distinct reward entities (orb, soul) in the particle slots into `seen`. */
async function scanRewards(emu, seen) {
  const buf = await emu.readBytes(0x02002a88, 135 * 0x84);
  for (let i = 0; i < 135; i++) {
    const u = buf.readUInt32LE(i * 0x84);
    if (u === DBT.rewards.orb) seen.orb.add(i);
    if (u === DBT.rewards.soul) seen.soul.add(i);
  }
}

/** Walks in until the boss context says input is forced (his cutscene takes over), then lets go. */
async function approach(emu, dir, maxFrames = 900) {
  const forced = async () => ((await emu.read(0x0203f046, 8)) & 0x08) !== 0;
  let spent = 0;
  while (spent < maxFrames && (await forced())) {
    must(await emu.run(10), 'door walk-in');
    spent += 10;
  }
  while (spent < maxFrames) {
    await emu.keys(dir);
    must(await emu.run(10), 'approach');
    spent += 10;
    if (await forced()) break;
  }
  await emu.keys('none');
  return spent;
}

/** Keeps a body's HP at >= floor (and, with `max`, below it: a phase pinned). */
async function holdHp(emu, b, floor, max = null) {
  if (!b || b.state === DBT.dying) return;
  if (b.hp > 0 && b.hp < floor) await emu.write(b.addr + 0x34, 16, floor + 200);
  else if (max !== null && b.hp > max) await emu.write(b.addr + 0x34, 16, max);
}

/**
 * The phase-2 attacks of every Balore (flares, eye beams, floor flames; state != 0) must draw with an entry that holds
 * his palette at the attack row 16 (LoadPalette's match; another row there sends his next attack loads to the -1
 * fallback, which draws them in the body's or a fist's colours). -> list of problems.
 */
async function attackPaletteCheck(emu, pal, c = null) {
  c ??= await baloreCensus(emu);
  const rows = await emu.readBytes(0x020003f0, 4);
  const ptrs = await emu.readBytes(0x020003e0, 16);
  const bad = [];
  for (const e of c.entities) {
    if (!['p2Beam', 'p2Orb', 'p2Child'].includes(e.role) || e.state === 0) continue;
    const spr = (e.f5a >> 3) & 15;
    if (spr === 4) continue; // the hit flash palette
    const i = spr - 0x0a;
    if (i < 0 || i > 3 || ptrs.readUInt32LE(i * 4) !== pal || rows[i] !== DBT.attackRow) bad.push(`${e.role}@${hex(e.addr)} s${e.state}: OBJ palette ${spr} (${i >= 0 && i <= 3 ? `row ${rows[i]}` : 'not a room entry'})`);
  }
  return bad;
}

/** The OBJ line budget's RAM block (OBJR_* of the asm, DBT_OBJ_RAM of the engine). */
export const DBT_OBJ = Object.freeze({ ram: 0x0203f3c0, budget: 1210 });
export async function dbtObjRam(emu) {
  const b = await emu.readBytes(DBT_OBJ.ram, 0x20);
  return {
    armed: b[0], attackEntry: b[1], culled: b[2], dups: b[3], stamp: b.readUInt32LE(4), passes: b.readUInt16LE(8), shedParticles: b.readUInt16LE(10), shedFlares: b.readUInt16LE(12),
    shedFrames: b.readUInt16LE(14), over: b.readUInt16LE(16), flameOver: b.readUInt16LE(18), reversed: b.readUInt16LE(20), maxBand: b.readUInt16LE(22),
    lastPeak: b.readUInt16LE(24), peak: b.readUInt16LE(26), linesNow: b.readUInt16LE(28), linesMax: b.readUInt16LE(30),
  };
}
const objDelta = (a, z) => Object.fromEntries(['passes', 'shedParticles', 'shedFlares', 'shedFrames', 'over', 'flameOver', 'reversed'].map((k) => [k, z[k] - a[k]]));

const OBJ_SIZE = [
  [[8, 8], [16, 16], [32, 32], [64, 64]],
  [[16, 8], [32, 8], [32, 16], [64, 32]],
  [[8, 16], [8, 32], [16, 32], [32, 64]],
];
/**
 * The GBA draws at most 1210 sprite cycles per scanline (GBATEK: a sprite costs its width, an affine one 10 + 2 x its
 * width, double size counted double; 954 with DISPCNT bit 5) and drops every sprite after that in OAM order. `oam` = the
 * 1 KiB on screen this frame. -> per model the scanlines each kind of sprite loses (only where it is in view):
 *   mgba: mGBA 0.10.5 (a sprite wholly left / right of the view costs nothing, one partly in view its whole width; a
 *         sprite is drawn while the cycles before it are below the budget);
 *   cons: conservative (every sprite with a scanline in view costs its whole width wherever its x, and is drawn only
 *         when it fits whole).
 * Kinds by OBJ palette: `atk` (his attack entry: flame = not affine, beam = affine 32 x 32 eye-beam segment, flare =
 * affine 64 x 64), `body` (faces), 11 / 12 fist (his hands and arms), 0 soma, 6 / 7 particle, else other.
 */
export function oamLoss(oam, dispcnt, { atk, body }) {
  const budget = dispcnt & 0x20 ? 954 : 1210;
  const ents = [];
  for (let i = 0; i < 128; i++) {
    const a0 = oam.readUInt16LE(i * 8);
    const a1 = oam.readUInt16LE(i * 8 + 2);
    const a2 = oam.readUInt16LE(i * 8 + 4);
    const mode = (a0 >> 8) & 3;
    const shape = a0 >> 14;
    if (mode === 2 || shape === 3) continue;
    let [w, h] = OBJ_SIZE[shape][a1 >> 14];
    if (mode === 3) {
      w *= 2;
      h *= 2;
    }
    const x = a1 & 0x1ff;
    const y = a0 & 0xff;
    const pal = a2 >> 12;
    const aff = mode & 1;
    const kind = pal === atk ? (aff ? (w >= 64 ? 'flare' : 'beam') : 'flame') : pal === body ? 'face' : pal === 11 || pal === 12 ? 'fist' : pal === 0 ? 'soma' : pal === 6 || pal === 7 ? 'particle' : 'other';
    const lines = [];
    for (let k = 0; k < h; k++) {
      const ly = (y + k) & 0xff;
      if (ly < 160) lines.push(ly);
    }
    const inView = !(x >= 240 && x + w <= 512);
    ents.push({ x, w, cost: aff ? 10 + 2 * w : w, kind, lines, inView, mgbaSkip: x >= 240 && x + w < 512 });
  }
  const out = {};
  for (const model of ['mgba', 'cons']) {
    const lc = new Array(160).fill(0);
    const lost = {};
    const flames = [];
    for (const e of ents) {
      if (model === 'mgba' && e.mgbaSkip) continue;
      let l = 0;
      for (const ly of e.lines) {
        const before = lc[ly];
        lc[ly] += e.cost;
        if (model === 'mgba' ? before >= budget : lc[ly] > budget) l++;
      }
      if (!e.inView || !e.lines.length) continue;
      if (l) lost[e.kind] = (lost[e.kind] ?? 0) + l;
      if (e.kind === 'flame') flames.push({ lines: e.lines.length, lost: l });
    }
    out[model] = { lost, flames, over: lc.some((c) => c > budget) };
  }
  return out;
}

/** Drawn fists (hand states 2-7) of the two Balores standing on the same spot (within 3 px). -> number of pairs. */
function stackedFists(c) {
  const drawn = c.entities.filter((e) => e.role === 'handCtl' && e.state >= 2 && e.state <= 7 && !(e.f58 & 0x20));
  let n = 0;
  for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) if (Math.abs(drawn[i].x - drawn[j].x) <= 3 && Math.abs(drawn[i].y - drawn[j].y) <= 3) n++;
  return n;
}

/**
 * Both (or the one left) fight `frames` frames with the bot (it chases the nearer body), HPs held by `hp(role)` ->
 * [floor, max]; samples resources, palettes (bodies, fists, phase-2 attacks), stacked fists and the module's RAM every
 * 30 frames; screenshots every 600. Eye beams are counted per body (their +0x18), with each body's longest gap between
 * two beam starts while both are in phase 2 and the longest sweep (frames an eye beam entity lives).
 */
async function fight(emu, ctx, frames, label, { hp, onSample = null, fullCensus = false, fists = false }) {
  const max = { room: 0, particles: 0, affine: 0, oamOn: 0, vram: 0 };
  const ram0 = await dbtRam(emu);
  // phase 1 with the fists on their own timing: overlap, slams and every merged fist checked (fistTracker)
  const ft = fists ? fistTracker(emu, ctx) : null;
  const fist0 = await dbtFistRam(emu);
  const gf0 = await emu.read(DBT.frameCounter, 32);
  // both slot ranges (fullCensus): eye beams at once wherever they are, floor flames in particle slots and their hitboxes
  const wide = { beamsAtOnce: 0, beamsBothAtOnceSamples: 0, flamesAtOnce: 0, particleFlameSamples: 0, particleFlamesArmed: 0, maxParticleFlames: 0 };
  // OAM against the per-scanline sprite budget (fullCensus): scanlines lost per kind, floor-flame sprites cut
  const objModel = () => ({ overSamples: 0, lostLines: {}, samplesLost: {}, flameSprites: 0, flameAny: 0, flameHalf: 0, flameAll: 0 });
  const obj = { samples: 0, mgba: objModel(), cons: objModel(), mergedSamples: 0, merged: 0, dupLeftSamples: 0, bothIdleSamples: 0, yApartSamples: 0, handPairs: 0, handsApart: 0 };
  const objRam0 = await dbtObjRam(emu);
  const badPal = [];
  const badEntry = [];
  const badAttack = [];
  let stacked = 0;
  let samples = 0;
  let k = 0;
  let lastSample = -1000;
  // phase-2 attacks: eye beams (FUN_080B53F8) and floor flames (FUN_080B5224), counted as they appear
  const atk = { beams: 0, flames: 0, beamsAtOnce: 0, flamesAtOnce: 0, prevBeams: new Set(), prevFlames: new Set(), per: { orig: 0, copy: 0, other: 0 }, born: new Map(), maxSweep: 0, last: { orig: null, copy: null }, gap: { orig: 0, copy: 0 }, bothP2Since: null };
  const r = await chaseAndHit(emu, {
    pick: (es) => {
      const bs = es.filter((e) => e.update === DBT.update && e.state !== DBT.dying);
      const px = emu.lastStatus?.aos?.player?.x ?? 120;
      return bs.sort((a, b) => Math.abs(a.x - px) - Math.abs(b.x - px))[0] ?? null;
    },
    maxFrames: frames,
    done: async (es, st, n) => {
      if (ft) await ft.sample(n);
      const bs = es.filter((e) => e.update === DBT.update);
      const bothP2 = bs.length === 2 && bs.every((b) => b.state === DBT.phase2);
      if (bothP2 && atk.bothP2Since === null) atk.bothP2Since = n;
      if (!bothP2) atk.bothP2Since = null;
      const beams = new Set(es.filter((e) => e.update === DBT.sweep).map((e) => e.addr));
      const flames = new Set(es.filter((e) => e.update === DBT.flame).map((e) => e.addr));
      for (const a of beams) {
        if (atk.prevBeams.has(a)) continue;
        atk.beams++;
        atk.born.set(a, n);
        const owner = await emu.read(a + 0x18, 32);
        const b = bs.find((x) => x.addr === owner);
        const who = !b ? 'other' : b.uid === DBT.uid ? 'copy' : 'orig';
        atk.per[who]++;
        if (who !== 'other') {
          const since = atk.last[who] ?? atk.bothP2Since;
          if (bothP2 && since !== null && atk.bothP2Since !== null) atk.gap[who] = Math.max(atk.gap[who], n - Math.max(since, atk.bothP2Since));
          atk.last[who] = n;
        }
      }
      for (const a of atk.prevBeams) if (!beams.has(a) && atk.born.has(a)) {
        atk.maxSweep = Math.max(atk.maxSweep, n - atk.born.get(a));
        atk.born.delete(a);
      }
      for (const a of flames) if (!atk.prevFlames.has(a)) atk.flames++;
      atk.beamsAtOnce = Math.max(atk.beamsAtOnce, beams.size);
      atk.flamesAtOnce = Math.max(atk.flamesAtOnce, flames.size);
      if (fullCensus && n % 4 === 0) {
        const c = await baloreCensus(emu);
        const eb = c.entities.filter((e) => e.role === 'p2Orb');
        wide.beamsAtOnce = Math.max(wide.beamsAtOnce, eb.length);
        if (new Set(eb.map((e) => e.w18)).size >= 2) wide.beamsBothAtOnceSamples++;
        const fl = c.entities.filter((e) => e.role === 'p2Child');
        wide.flamesAtOnce = Math.max(wide.flamesAtOnce, fl.length);
        const pf = fl.filter((e) => e.slot > 0x48 && e.state === 2);
        wide.maxParticleFlames = Math.max(wide.maxParticleFlames, fl.filter((e) => e.slot > 0x48).length);
        for (const e of pf) {
          wide.particleFlameSamples++;
          if ((await emu.read(e.addr + 0x72, 8)) & 1) wide.particleFlamesArmed++;
        }
        // the sprites on screen against the GBA's per-scanline budget (double-balore.md 13)
        const ptrs = await emu.readBytes(0x020003e0, 16);
        const rows = await emu.readBytes(0x020003f0, 4);
        const ai = [0, 1, 2, 3].find((i) => ptrs.readUInt32LE(i * 4) === ctx.opts.palette && rows[i] === DBT.attackRow);
        const body = c.bodies.find((b) => b.state === DBT.phase2 || b.state === 2)?.pal2c ?? 0x0a;
        const oamNow = await emu.readBytes(0x07000000, 1024);
        const L = oamLoss(oamNow, await emu.read(0x04000000, 16), { atk: ai === undefined ? -1 : 0x0a + ai, body });
        obj.samples++;
        // the exact-duplicate rule: what the pass merged in its last run, and no pixel-identical pair of his left
        const merged = (await emu.readBytes(DBT_OBJ.ram + 3, 1))[0];
        if (merged) {
          obj.mergedSamples++;
          obj.merged += merged;
        }
        // (own seeds: a fist / arm pair that is pixel-identical but not the same entities is kept on purpose: the
        // fist tracker checks those; here faces, the hit flash and flares)
        const atkPal = ai === undefined ? 0 : 0x0a + ai;
        const left = oamDuplicates(oamNow, atkPal).filter((d) => !ctx.opts.ownSeed || ((oamNow.readUInt16LE(d.i * 8) >> 8) & 3) !== 1 || oamNow.readUInt16LE(d.i * 8 + 4) >> 12 === atkPal);
        if (left.length) {
          obj.dupLeftSamples++;
          if ((obj.dupLeftExamples ??= []).length < 4) obj.dupLeftExamples.push({ n, states: c.bodies.map((b) => `${b.uid === DBT.uid ? 'copy' : 'orig'} ${b.state}/${b.sub}`), dups: left.slice(0, 4).map((d) => ({ i: d.i, of: d.of, attrs: [0, 2, 4].map((k) => hex(oamNow.readUInt16LE(d.i * 8 + k), 4)) })) });
        }
        if (ft) await ft.mergeCheck();
        // stacked: the two faces at the same room y (the bob sync; both idle in phase 1)
        const bs = c.bodies.filter((b) => b.state === 2 && b.sub === 1);
        if (bs.length === 2) {
          obj.bothIdleSamples++;
          if (bs[0].y !== bs[1].y) obj.yApartSamples++;
        }
        // the lockstep: the two hands of each side at the same place in the same state (both in phase 1)
        const ob = c.bodies.find((b) => b.uid !== DBT.uid && b.state === 2);
        const cb = c.bodies.find((b) => b.uid === DBT.uid && b.state === 2);
        if (ob && cb) {
          for (const left of [true, false]) {
            const side = (b) => c.entities.find((e) => e.role === 'handCtl' && e.w18 === b.addr && e.roomX24 < 256 === left);
            const ho = side(ob);
            const hc = side(cb);
            if (!ho || !hc) continue;
            obj.handPairs++;
            if (ho.x !== hc.x || ho.y !== hc.y || ho.state !== hc.state) obj.handsApart++;
          }
        }
        for (const m of ['mgba', 'cons']) {
          const o = obj[m];
          if (L[m].over) o.overSamples++;
          for (const [k, v] of Object.entries(L[m].lost)) {
            o.lostLines[k] = (o.lostLines[k] ?? 0) + v;
            o.samplesLost[k] = (o.samplesLost[k] ?? 0) + 1;
          }
          for (const f of L[m].flames) {
            o.flameSprites++;
            if (f.lost) o.flameAny++;
            if (f.lost * 2 >= f.lines) o.flameHalf++;
            if (f.lost >= f.lines) o.flameAll++;
          }
        }
      }
      atk.prevBeams = beams;
      atk.prevFlames = flames;
      for (const e of bs) {
        const [floor, mx] = hp(e.uid === DBT.uid ? 'copy' : 'orig');
        await holdHp(emu, e, floor, mx);
      }
      const s = emu.lastStatus.aos.slots;
      max.room = Math.max(max.room, s.room);
      max.particles = Math.max(max.particles, s.particles);
      if (n - lastSample >= 30) {
        lastSample = n;
        samples++;
        const res = await resources(emu);
        max.affine = Math.max(max.affine, res.affineUsed);
        max.oamOn = Math.max(max.oamOn, res.oamOn);
        max.vram = Math.max(max.vram, res.vramSlotsUsed);
        const c = await baloreCensus(emu);
        for (const e of c.entities) if ((e.role === 'body' || e.role === 'handCtl') && (e.pal2c < 0x0a || e.pal2c > 0x0d)) badEntry.push({ n, role: e.role, pal: e.pal2c });
        const bad = await paletteCheck(emu, ctx.romBuf, ctx.opts.palette);
        if (bad.length) badPal.push({ n, bad });
        const ba = await attackPaletteCheck(emu, ctx.opts.palette, c);
        if (ba.length) badAttack.push({ n, bad: ba.slice(0, 3) });
        if (stackedFists(c)) stacked++;
        if (onSample) await onSample(n, res);
      }
      if (Math.floor(n / 600) > k) {
        k = Math.floor(n / 600);
        await ctx.shot(`${label}-${String(k).padStart(2, '0')}`);
      }
      return false;
    },
  });
  // the time since each body's last eye beam (or since both turned to phase 2) up to the end counts as a gap too
  if (atk.bothP2Since !== null) for (const who of ['orig', 'copy']) atk.gap[who] = Math.max(atk.gap[who], r.frames - Math.max(atk.last[who] ?? atk.bothP2Since, atk.bothP2Since));
  const s = await bodies(emu);
  const ram1 = await dbtRam(emu);
  const gameFrames = ((await emu.read(DBT.frameCounter, 32)) - gf0) >>> 0;
  const objRam1 = await dbtObjRam(emu);
  const fist1 = await dbtFistRam(emu);
  const fd = (k) => ({ orig: fist1[k].orig - fist0[k].orig, copy: fist1[k].copy - fist0[k].copy });
  return {
    fists: ft ? { ...ft.report(), shotFiles: ft.shotFiles(), ram: fist1, draws: fd("draws"), atOnce: fd("atOnce"), mergeFrames: fist1.mergeFrames - fist0.mergeFrames, mergeSprites: fist1.mergeSprites - fist0.mergeSprites, keptSprites: fist1.keptSprites - fist0.keptSprites } : null,
    frames: r.frames, gameFrames, lag: r.frames - gameFrames, swings: r.swings, max, delta: ramDelta(ram0, ram1), wide: fullCensus ? wide : null,
    obj: fullCensus ? { ...obj, pass: objDelta(objRam0, objRam1), peak: objRam1.peak, maxBand: objRam1.maxBand, linesMax: objRam1.linesMax } : null,
    attacks: { beams: atk.beams, flames: atk.flames, beamsAtOnce: atk.beamsAtOnce, flamesAtOnce: atk.flamesAtOnce, perBody: atk.per, longestGap: atk.gap, longestSweep: atk.maxSweep },
    badPalettes: badPal.slice(0, 6), badPaletteSamples: badPal.length, badEntries: badEntry.slice(0, 6), badAttacks: badAttack.slice(0, 4), badAttackSamples: badAttack.length, samples, stackedSamples: stacked,
    orig: s.orig && { state: s.orig.state, sub: s.orig.sub, hp: s.orig.hp }, copy: s.copy && { state: s.copy.state, sub: s.copy.sub, hp: s.copy.hp },
    ram: ram1, playerUpdate: hex(await emu.read(0x020004e4, 32)),
  };
}

/**
 * The acceptance run of the second phase: every Balore pinned to one HP band (hi: a beam every 128 frames, lo: every
 * 80), their beam timers in step or half a cycle apart, then `frames` frames with the bot fighting. Per body: eye beams
 * and floor flames per 3600 game frames (the module's spawn counters), plus everything fight() samples.
 */
async function rateRun(emu, ctx, band, frames, { stagger = 'step' } = {}) {
  const B = DBT.bands[band];
  const s0 = await bodies(emu);
  for (const b of [s0.orig, s0.copy]) if (b) await emu.write(b.addr + 0x34, 16, B.pin[1]);
  // a Balore whose HP just dropped keeps punching 3-6 s before he turns: wait until each one waits for his next beam
  let waited = 0;
  let aligned = null;
  for (; waited < 1800; waited += 2) {
    const s = await bodies(emu);
    const bs = [s.orig, s.copy].filter(Boolean);
    for (const b of bs) await holdHp(emu, b, B.pin[0], B.pin[1]);
    if (bs.length && bs.every((b) => b.state === DBT.phase2 && b.sub === 1 && b.timer > 4)) {
      if (s.orig && s.copy) {
        // in step: the copy's countdown = the original's; half: half a cycle later (the two extremes of a real fight)
        const want = Math.min(255, s.orig.timer + (stagger === 'half' ? B.cycle >> 1 : 0));
        await emu.write(s.copy.addr + 0x0d, 8, want);
        aligned = { orig: s.orig.timer, copy: want };
      }
      break;
    }
    must(await emu.run(2), 'rate: into phase 2');
  }
  const f = await fight(emu, ctx, frames, `rate-${band}-${stagger}`, { hp: () => B.pin, fullCensus: true });
  const per = (n) => (f.gameFrames ? Math.round((n * 36000) / f.gameFrames) / 10 : 0);
  return {
    band, stagger, waited, aligned, ...f,
    per3600: { beams: { orig: per(f.delta.beams.orig), copy: per(f.delta.beams.copy) }, flames: { orig: per(f.delta.flames.orig), copy: per(f.delta.flames.copy) } },
  };
}

/** Kills `addr` (HP 1 while the bot hits it; the other one kept up) and returns when he enters his death state. */
async function deal(emu, addr, maxFrames = 4000) {
  return chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === addr) ?? null,
    maxFrames,
    done: async (es) => {
      const b = es.find((x) => x.addr === addr);
      if (!b || b.update !== DBT.update) return true;
      if (b.state === DBT.dying) return true;
      if (b.hp > 1) await emu.write(addr + 0x34, 16, 1);
      for (const o of es.filter((x) => x.update === DBT.update && x.addr !== addr)) await holdHp(emu, o, 600);
      return false;
    },
  });
}

/** Presses A while a message box freezes the game (soul get, level up). */
async function dismissBoxes(emu, maxTries = 12) {
  let n = 0;
  for (let i = 0; i < maxTries; i++) {
    const t0 = await emu.read(0x0203f01c, 32); // core ticks: frozen while a box is open
    must(await emu.run(10), 'box?');
    if ((await emu.read(0x0203f01c, 32)) !== t0) break;
    must(await emu.press('A', 2, 20), 'box: A');
    n++;
  }
  return n;
}

/**
 * Kills `deadAddr` while `survivorAddr` stands and follows the death (every other frame) until the dead one is gone
 * and 30 more frames: his substates, the survivor's palette checks, his hands and arms, the rewards, the module's RAM.
 */
async function firstDeath(emu, ctx, deadAddr, survivorAddr, { windy = false } = {}) {
  const g0 = await globals(emu);
  const res0 = await resources(emu);
  const s0 = await bodies(emu);
  const deadIsCopy = s0.copy?.addr === deadAddr;
  const k = await deal(emu, deadAddr);
  await ctx.shot('first-hit');
  const seen = { orb: new Set(), soul: new Set() };
  const states = [];
  const badPal = [];
  const rm = [];
  let gone = null;
  let handsAt5 = null;
  let maxDeadHands = 0;
  let survivorSteady = 0;
  for (let f = 0; f < 900; f += 2) {
    const s = await bodies(emu);
    const dead = (deadIsCopy ? s.copy : s.orig)?.addr === deadAddr ? (deadIsCopy ? s.copy : s.orig) : null;
    const surv = [s.orig, s.copy].find((b) => b && b.addr === survivorAddr) ?? null;
    const st = dead ? `${dead.state}/${dead.sub}` : 'gone';
    if (states[states.length - 1]?.st !== st) states.push({ f, st, hidden: dead ? (dead.f58 & 0x20) !== 0 : null, pal: dead?.pal2c });
    const deadHands = deadIsCopy ? s.copyHands : s.origHands;
    maxDeadHands = Math.max(maxDeadHands, deadHands.length);
    if (dead && dead.sub >= DBT.hideSub && handsAt5 === null) handsAt5 = { hands: deadHands.map((h) => h.state), arms: (deadIsCopy ? s.copyArms : s.origArms).length };
    // the survivor's colours: checked whenever no screen flash runs (death substates 0-2 flash the whole palette)
    if (surv && (!dead || dead.sub >= 3)) {
      const bad = await paletteCheck(emu, ctx.romBuf, ctx.opts.palette);
      survivorSteady++;
      if (bad.length) badPal.push({ f, st, bad });
    }
    if (f % 4 === 0) await scanRewards(emu, seen);
    if (windy && f % 10 === 0) rm.push({ f, active: await emu.read(RM_ACTIVE, 8), st });
    if ([60, 120, 200, 260].includes(f)) await ctx.shot(`first-dying-${f}`);
    if (!dead && gone === null) gone = f;
    if (gone !== null && f >= gone + 30) break;
    must(await emu.run(2), 'first death');
  }
  const boxes = seen.soul.size ? await dismissBoxes(emu) : 0;
  await scanRewards(emu, seen);
  const s = await bodies(emu);
  const live = new Set(s.c.bodies.map((b) => b.addr));
  const stray = s.c.entities.filter((e) => e.role !== 'body' && e.role !== 'p2Child' && !live.has(e.w18)).map((e) => `${e.role}:${e.state}`);
  const res1 = await resources(emu);
  return {
    botFrames: k.frames, killed: k.done, deadIsCopy, states, gone, handsAt5, maxDeadHands, stray, survivorChecks: survivorSteady, badPalettes: badPal.slice(0, 6), badPaletteSamples: badPal.length,
    orbs: seen.orb.size, souls: seen.soul.size, boxes, rm,
    before: { globals: g0, affine: res0.affineUsed, vram: res0.vramSlots.join(',') },
    after: { globals: await globals(emu), ram: await dbtRam(emu), affine: res1.affineUsed, vram: res1.vramSlots.join(','), palettes: res1.palettes },
    survivor: (s.orig ?? s.copy) && { addr: hex((s.orig ?? s.copy).addr), state: (s.orig ?? s.copy).state, hp: (s.orig ?? s.copy).hp },
  };
}

/** Kills the last Balore and follows his vanilla death to the rewards; then waits for control (no softlock). */
async function lastDeath(emu, ctx, addr, { windy = false } = {}) {
  const k = await deal(emu, addr);
  await ctx.shot('last-hit');
  const seen = { orb: new Set(), soul: new Set() };
  let gone = null;
  const rm = [];
  for (let f = 0; f < 1200; f++) {
    must(await emu.run(1), 'last death');
    if (f % 2 === 0) await scanRewards(emu, seen);
    if (windy && f % 10 === 0) rm.push(await emu.read(RM_ACTIVE, 8));
    const b = (await baloreCensus(emu)).bodies.find((x) => x.addr === addr);
    if (!b && gone === null) gone = f;
    if (f === 150) await ctx.shot('last-dying');
    if (gone !== null && f >= gone + 60) break;
  }
  await scanRewards(emu, seen);
  await ctx.shot('rewards');
  const boxes = await dismissBoxes(emu);
  let g = await globals(emu);
  for (let i = 0; i < 60 && fightOn(g); i++) {
    must(await emu.run(10), 'fight bit off');
    g = await globals(emu);
  }
  let control = null;
  for (let f = 0; f < 900; f += 10) {
    const st = (await emu.status()).aos;
    if (inControl(st)) {
      control = f;
      break;
    }
    if (st.menuState === 1 && st.inputLock) await emu.press('A', 2, 8);
    else must(await emu.run(10), 'control');
  }
  await ctx.shot('after-fight');
  return { botFrames: k.frames, killed: k.done, goneAfter: gone, orbs: seen.orb.size, souls: seen.soul.size, boxes, globals: g, ram: await dbtRam(emu), controlAfter: control, rmAfterKill: rm };
}

/** New game -> gym -> Balore's room -> his entry, followed frame by frame -> both idle (savestate). */
async function setup(emu, rom, statePath, ctx) {
  const meta = readMeta(rom);
  await newGameToControl(emu, { reuse: true });
  const a = await gymTo(emu, { target: 'balore', tier: 'stage', meta });
  const dir = await enterBossRoom(emu, a.target);
  const walked = await approach(emu, dir);
  const vram0 = (await resources(emu)).vramSlots.join(',');
  let firstBody = null;
  let copyAt = null;
  const entry = [];
  const hands = new Map();
  let badEntry = 0;
  let maxPal = 0;
  for (let f = 0; f < 6000; f++) {
    const s = await bodies(emu);
    if (!firstBody && (s.orig || s.copy)) {
      firstBody = f;
      entry.push({ f, what: 'first body', orig: !!s.orig, copy: !!s.copy, ram: await dbtRam(emu) });
    }
    if (s.copy && copyAt === null) {
      copyAt = f;
      await ctx.shot('copy-spawned');
    }
    if (firstBody !== null) {
      for (const h of [...s.origHands, ...s.copyHands]) {
        const owner = s.copy && h.w18 === s.copy.addr ? 'copy' : 'orig';
        const left = (h.f58 & 0x40) !== 0;
        const key = `${owner}-${left ? 'L' : 'R'}`;
        if (!hands.has(key)) hands.set(key, { f, addr: hex(h.addr) });
        hands.get(key).pal = h.pal2c;
        hands.get(key).anchor = h.roomX24;
      }
      for (const e of s.c.entities) if ((e.role === 'body' || e.role === 'handCtl') && e.state >= 1 && (e.pal2c < 0x0a || e.pal2c > 0x0d)) badEntry++;
      maxPal = Math.max(maxPal, (await resources(emu)).palettes.filter((p) => p.pal !== '0x00000000').length);
      const rel = f - firstBody;
      if ([30, 90, 150].includes(rel)) await ctx.shot(`entry-${rel}`);
      if (s.orig && s.copy && s.orig.state === 2 && s.copy.state === 2 && rel > 30) break;
      if (ctx.opts.lone && s.orig && !s.copy && s.orig.state === 2 && rel > 30) break;
    }
    if (firstBody === null) {
      const st = emu.lastStatus?.aos;
      if (st && st.menuState === 6) await emu.press('B', 4, 20);
    }
    must(await emu.run(1), 'entry');
  }
  await toughen(emu);
  must(await emu.run(30), 'settle');
  await ctx.shot('both-idle');
  await emu.saveState(statePath);
  const s = await bodies(emu);
  const res = await resources(emu);
  return {
    arrived: a.target && { room: a.target.room, x: a.target.x, y: a.target.y }, walked, firstBody, copyAt, entry, badEntry, maxPalettesInUse: maxPal,
    hands: Object.fromEntries([...hands].map(([k, v]) => [k, v])), vramBefore: vram0, vram: res.vramSlots.join(','), palettes: res.palettes, affine: res.affineUsed,
    orig: s.orig && { addr: hex(s.orig.addr), uid: s.orig.uid, state: s.orig.state, hp: s.orig.hp, pal: s.orig.pal2c, roomX: s.orig.x + res.camX, y: s.orig.y, f58: s.orig.f58 },
    copy: s.copy && { addr: hex(s.copy.addr), state: s.copy.state, hp: s.copy.hp, varA: s.copy.varA, pal: s.copy.pal2c, roomX: s.copy.x + res.camX, y: s.copy.y, f58: s.copy.f58 },
    copyParts: s.copy ? s.c.byBody[hex(s.copy.addr)] : null, origParts: s.orig ? s.c.byBody[hex(s.orig.addr)] : null,
    copyFaceFlips: s.copy ? Object.fromEntries(s.c.entities.filter((e) => e.w18 === s.copy.addr && ['pupil', 'mirrorHalf', 'part3'].includes(e.role)).map((e) => [e.role, (e.f58 & 0x40) !== 0])) : null,
    ram: await dbtRam(emu), palCheck: await paletteCheck(emu, ctx.romBuf, ctx.opts.palette), currentBoss: hex(await emu.read(GAME.currentBoss, 32)), playerUpdate: hex(await emu.read(0x020004e4, 32)),
  };
}

/**
 * The first one to die went from his hide substate (5) straight to gone through his reward substate (6) at most (the
 * hook deletes him on entering 6, before the reward calls at its end; sampled every other frame), and the module counts
 * exactly one deletion.
 */
const deletedAtRewardPoint = (k) => {
  const i = k.states.findIndex((x) => x.st === 'gone');
  const before = k.states.slice(0, i).map((x) => x.st);
  return i > 0 && before.includes(`${DBT.dying}/${DBT.hideSub}`) && [`${DBT.dying}/${DBT.hideSub}`, `${DBT.dying}/${DBT.rewardSub}`].includes(before[before.length - 1]) && (k.after.ram.events & DBT.events.deleted) !== 0 && k.after.ram.deleted === 1;
};

export async function runTogetherSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runTogetherSmoke', args: opts }, () => runTogetherSmokeLive(opts));
}

async function runTogetherSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-smoke`));
  const o = readDbtOptions(rom);
  const meta = readMeta(rom);
  const balore = meta?.diamond?.mods?.balore;
  const windy = !!meta?.mods?.balore || (!!balore?.enabled && balore.params?.roomEffect !== 'off');
  // a "lone" ROM (the copy is never spawned) is the baseline: the rate plan only
  // with the turn lock (stacked, DBTO_SYNC bit 2) one Balore can no longer be in phase 2 while the other is in phase 1:
  // "turnLock" checks that instead of "mixed" / "attackEntry" (which run on the scratch control ROM "noturnlock")
  const splitPlans = o.turnLock ? 'turnLock' : 'mixed';
  const plans = o.lone ? ['rate'] : String(opts.plans ?? `p1,${o.placement === 'stacked' ? 'hits,' : ''}p2,origFirst,copyFirst,${splitPlans},pause,${o.turnLock ? '' : 'attackEntry,'}rate`).split(',');
  const baseline = opts.baseline ? JSON.parse(fs.readFileSync(path.resolve(opts.baseline), 'utf8')) : null;
  const lone = Array.isArray(baseline) ? baseline.find((r) => r.rate?.runs) : baseline;
  const long = Number(opts.long ?? 3600);
  const checks = {};
  const rep = { rom, outDir, options: { ...o, update: hex(o.update), palette: hex(o.palette), flags: hex(o.flags, 2) }, windy, plans, checks, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  let plan = 'setup';
  const ctx = {
    romBuf: fs.readFileSync(rom),
    opts: o,
    shot: async (label) => {
      const f = path.join(outDir, `${name}-${plan}-${String(rep.screenshots.length).padStart(2, '0')}-${label}.png`);
      await emu.screenshot(f);
      rep.screenshots.push(f);
      return f;
    },
  };
  const s0Path = path.join(outDir, `${name}-s0.state`);
  const s2Path = path.join(outDir, `${name}-s2.state`);
  const mirror = (o.flags & 0x02) !== 0;
  const stacked = o.placement === 'stacked';
  rep.placement = o.placement;
  // his phase-2 threshold: a share at or below it starts the copy in phase 2, unless both turn together (the turn
  // lock, DBTO_SYNC bit 2: then the copy waits in phase 1 until the original turns)
  const copyP2 = o.copyHp <= 1999 && !o.turnLock;
  // the speed roll makes Balore faster (+50 / +100 %): twice the floor flames, more than the GBA's sprite budget holds
  const speedClass = baloreSpeedClass(rom);
  const faster = speedClass >= 1 && speedClass <= 20;
  rep.speedClass = speedClass;
  try {
    const su = (rep.setup = await setup(emu, rom, s0Path, ctx));
    const camAnchors = o.anchors;
    if (o.lone) {
      checks['setup.loneBalore'] = !!su.orig && !su.copy && su.ram.state === 4 && (su.ram.events & DBT.events.failed) !== 0;
    } else {
    checks['setup.copyRightAfterFirstBody'] = su.copyAt !== null && su.copyAt - su.firstBody <= 3 && su.ram.fights === 1 && su.ram.state === 1;
    checks['setup.copyFresh'] = !!su.copy && su.copy.varA === 0 && su.copy.hp > 0 && Math.abs(su.copy.roomX - o.copyX) <= 1;
    checks['setup.originalPlaced'] = !!su.orig && Math.abs(su.orig.roomX - o.origX) <= 1;
    checks['setup.copyHp'] = !!su.copy && su.copy.hp === o.copyHp;
    checks['setup.bothComplete'] = !!su.copyParts && !!su.origParts && ['pupil', 'mirrorHalf', 'part3'].every((r) => su.copyParts[r] === 1 && su.origParts[r] === 1) && su.copyParts.handCtl === 2 && su.copyParts.handArm === 2 && su.origParts.handCtl === 2 && su.origParts.handArm === 2;
    checks['setup.palettesShared'] = !!su.copy && su.copy.pal === su.orig.pal && su.hands['orig-L']?.pal === su.hands['copy-L']?.pal && su.hands['orig-R']?.pal === su.hands['copy-R']?.pal && su.hands['orig-L']?.pal !== su.hands['orig-R']?.pal && su.maxPalettesInUse <= 4 && su.badEntry === 0 && su.ram.fallbacks === 0;
    checks['setup.vramUnchanged'] = su.vram === su.vramBefore || su.vram.split(',').length <= 14;
    if (stacked) {
      // stacked: both pairs on the game's own anchors (the spot -/+ 192: 64 / 448 in the vanilla room), each side's two
      // fists on one anchor; both bodies on the spot, the same room y once both idle (the bob sync)
      checks['setup.anchorsGame'] = camAnchors.origL === camAnchors.copyL && camAnchors.origR === camAnchors.copyR && camAnchors.origR - camAnchors.origL === 384;
      checks['setup.stackedOnSpot'] = !!su.copy && !!su.orig && su.copy.roomX === su.orig.roomX && Math.abs(su.copy.roomX - o.copyX) <= 1 && su.copy.y === su.orig.y && (o.sync & 1) === 1;
    } else {
      // two fists of one side never share an anchor (offset placement: the first one's right fist comes in)
      checks['setup.anchorsDistinct'] = camAnchors.origL !== camAnchors.copyL && camAnchors.origR !== camAnchors.copyR;
    }
    checks['setup.anchorsFollowBodies'] = su.hands['orig-L']?.anchor === camAnchors.origL && su.hands['orig-R']?.anchor === camAnchors.origR && su.hands['copy-L']?.anchor === camAnchors.copyL && su.hands['copy-R']?.anchor === camAnchors.copyR;
    checks['setup.mirror'] = !!su.copy && ((su.copy.f58 & 0x40) !== 0) === mirror && (!mirror || (su.copyFaceFlips.pupil && !su.copyFaceFlips.mirrorHalf && su.copyFaceFlips.part3));
    if (stacked) checks['setup.notMirrored'] = !mirror && !!su.copyFaceFlips && !su.copyFaceFlips.pupil && !su.copyFaceFlips.part3 && (su.copy.f58 & 0x40) === 0;
    checks['setup.coloursRight'] = su.palCheck.length === 0;
    checks['setup.currentBossOriginal'] = su.currentBoss === su.orig?.addr;
    }

    for (plan of plans) {
      await emu.loadState(plan === 'origFirst' || plan === 'copyFirst' || plan === 'pause' ? s2Path : s0Path);
      await emu.clearFail();
      await toughen(emu);
      must(await emu.run(2), 'settle');
      const p = (rep[plan] = {});
      const s = await bodies(emu);
      if (plan === 'p1') {
        const rmDuring = [];
        // the copy starts in phase 2 when his share is 1999 HP or less (spoiler): then only the original's phase 1 is held
        p.copyStartsInPhase2 = copyP2;
        p.fight = await fight(emu, ctx, long, 'p1', { hp: (who) => (who === 'copy' && copyP2 ? [300, null] : [2100, null]), onSample: windy ? async () => rmDuring.push(await emu.read(RM_ACTIVE, 8)) : null, fullCensus: true, fists: stacked && !copyP2 });
        const f = p.fight;
        checks['p1.foughtLong'] = f.frames >= long && f.orig?.state === 2 && f.copy?.state === (copyP2 ? 3 : 2);
        checks['p1.coloursRight'] = f.badPaletteSamples === 0 && f.badEntries.length === 0 && f.playerUpdate === su.playerUpdate;
        checks['p1.resourcesUnderLimits'] = f.max.room < 46 && f.max.particles < 135 && f.max.affine <= 24 && f.max.oamOn < 128;
        if (!stacked) {
          // fists of the two may cross for a moment (mirrored: 352 / 160), never punch on top of each other
          checks['p1.fistsNotStacked'] = f.stackedSamples <= Math.max(2, Math.floor(f.samples / 20));
        } else if (!copyP2) {
          // the OBJ pass in phase 1 (double-balore.md 14): the copy's face merged (sync: in nearly every sample), no
          // pixel-identical pair of his sprites left in OAM, the faces at one room y; the scanlines lost (mGBA's model)
          // within the measured bounds (each side's four fists and arms on the same lines: the faces lose some often)
          const pct = (n) => (f.obj.samples ? n / f.obj.samples : 1);
          if (o.objRules & 0x10) {
            checks['p1.copyFaceMerged'] = pct(f.obj.mergedSamples) >= STACKED_BOUNDS.p1MergedFrames;
            checks['p1.noDuplicateLeft'] = f.obj.dupLeftSamples === 0;
          }
          // in step: the bob sync brought them there, or (lockstep) the copy's catch-up at the spawn did
          checks['p1.facesInStep'] = f.obj.bothIdleSamples > 0 && f.obj.yApartSamples === 0 && (f.ram.events & (DBT.events.synced | DBT.events.caughtUp)) !== 0;
          const B = o.ownSeed ? OWNSEED_BOUNDS : o.lockstep ? LOCKSTEP_BOUNDS : STACKED_BOUNDS;
          checks['p1.objLossBounded'] = pct(f.obj.mgba.samplesLost.face ?? 0) <= B.p1Face && pct(f.obj.mgba.samplesLost.fist ?? 0) <= B.p1Fist;
          // the two pairs of fists (double-balore.md 16): how often they lie exactly on top of each other, their slams
          p.fists = f.fists;
          if (o.ownSeed) {
            const F = f.fists;
            // the copy's hands draw from his own stream: every choice counted, and his strikes at once are exactly the
            // model's (fistChoices of the seed in the option block, from his spawn); the original's from the game's RNG
            const modelAtOnce = fistChoices(o.fistSeed, F.ram.draws.copy).filter(Boolean).length;
            p.fists.model = { seed: hex(o.fistSeed), draws: F.ram.draws.copy, atOnce: F.ram.atOnce.copy, modelAtOnce };
            checks['p1.copyFistsOwnStream'] = F.draws.copy >= 5 && (f.ram.events & DBT.events.ownSeed) !== 0 && F.ram.atOnce.copy === modelAtOnce;
            checks['p1.originalFistsGameRng'] = F.draws.orig >= 5;
            checks['p1.bothPairsPunch'] = ['orig', 'copy'].every((r) => F.slams[r].L >= 2 && F.slams[r].R >= 2);
            // independent: no side keeps its two fists on top of each other (the lockstep control: every sample)
            checks['p1.fistsNotLocked'] = F.overlapShare.L !== null && F.overlapShare.R !== null && F.overlapShare.L <= OWNSEED_BOUNDS.overlapMax && F.overlapShare.R <= OWNSEED_BOUNDS.overlapMax;
            // a fist or arm sprite is drawn once only while it is pixel-identical AND its side's fists and arms are the
            // same entities with the same hitboxes (never a threat dropped)
            checks['p1.fistMergesSafe'] = F.merge.samples > 100 && F.merge.violations.length === 0;
          }
          if (o.lockstep && !o.ownSeed) {
            // each side's two hands at one place in one state (a random choice of the copy's hand is set to the
            // original's the frame after: the module counts each)
            p.hands = { pairs: f.obj.handPairs, apart: f.obj.handsApart, mirrored: f.ram.mirrors, events: hex(f.ram.events) };
            checks['p1.handsInStep'] = f.obj.handPairs > 100 && f.obj.handsApart <= f.obj.handPairs * LOCKSTEP_BOUNDS.handsApart && (f.ram.events & DBT.events.caughtUp) !== 0;
          }
        }
        if (windy) checks['windy.runsWhileBothFight'] = rmDuring.filter((v) => v === 1).length > rmDuring.length / 2;
      } else if (plan === 'hits') {
        // stacked: one face, two Balores: every hit that reaches it reaches both (the bot hits freely from 3900 HP)
        for (const b of [s.orig, s.copy]) if (b) await emu.write(b.addr + 0x34, 16, 3900);
        const trace = [];
        const r = await chaseAndHit(emu, {
          pick: (es) => es.find((e) => e.update === DBT.update) ?? null,
          maxFrames: Math.max(600, long >> 1),
          done: async (es, st, n) => {
            if (n % 30 === 0) {
              const bs = await bodies(emu);
              if (bs.orig && bs.copy) trace.push([bs.orig.hp, bs.copy.hp]);
            }
            return false;
          },
        });
        p.hits = { frames: r.frames, swings: r.swings, samples: trace.length, first: trace[0], last: trace[trace.length - 1], apart: trace.filter(([a, b]) => a !== b).length };
        checks['hits.bothLoseHp'] = trace.length > 10 && p.hits.last[0] < 3900 && p.hits.last[1] < 3900;
        checks['hits.sameHp'] = p.hits.apart === 0;
      } else if (plan === 'p2') {
        for (const b of [s.orig, s.copy]) if (b) await emu.write(b.addr + 0x34, 16, 1900);
        p.fight = await fight(emu, ctx, long, 'p2', { hp: () => [300, null] });
        const f = p.fight;
        await emu.saveState(s2Path);
        checks['p2.foughtLong'] = f.frames >= long && f.orig?.state === 3 && f.copy?.state === 3;
        checks['p2.coloursRight'] = f.badPaletteSamples === 0 && f.badEntries.length === 0 && f.playerUpdate === su.playerUpdate;
        checks['p2.roomSlotsBelowLimit'] = !o.capacity && o.reserve === 0 ? true : f.max.room < 46;
        checks['p2.resourcesUnderLimits'] = f.max.particles < 135 && f.max.affine <= 24 && f.max.oamOn < 128;
        checks['p2.attackPalettesRight'] = f.badAttackSamples === 0 && f.ram.fallbacks === 0;
        // both fire about equally often (the module's spawn counters, room and particle slots alike; verifier F1), and
        // every eye beam drops its 17 floor flames (a beam in progress at either end of the window: +-2 beams)
        const pb = f.delta.beams;
        const fair = pb.orig >= 2 && pb.copy >= 2 && Math.abs(pb.orig - pb.copy) <= Math.max(2, Math.ceil((pb.orig + pb.copy) / 5));
        p.waitBound = o.maxHold + Math.max(f.attacks.longestSweep, 64) + 4;
        checks['p2.bothFireFairly'] = fair;
        checks['p2.flamesPerBeam'] = ['orig', 'copy'].every((w) => f.delta.flames[w] >= 17 * (pb[w] - 2) && f.delta.flames[w] <= 17 * (pb[w] + 1));
        if (o.capacity) {
          // not one beam, flare or floor flame of his failed to spawn; the hidden fists of both are gone
          checks['p2.noFailedSpawns'] = f.delta.noSlot === 0 && f.ram.noSlot === 0;
          checks['p2.hiddenFistsRetired'] = f.ram.retired >= 8 && (await bodies(emu)).c.entities.every((e) => !['handCtl', 'handArm'].includes(e.role));
        }
        if (o.reserve) {
          checks['p2.oneEyeBeamAtATime'] = f.attacks.beamsAtOnce <= 1;
          checks['p2.waitBounded'] = f.ram.maxWait.orig <= p.waitBound && f.ram.maxWait.copy <= p.waitBound && f.ram.maxWait.orig + f.ram.maxWait.copy > 0;
          // a reserve two Balores in phase 2 never leave free (scratch ROM "r40"): every beam waits for the cap and goes
          if (o.reserve >= 30) checks['p2.capReached'] = (f.ram.events & DBT.events.capped) !== 0 && Math.max(f.ram.maxWait.orig, f.ram.maxWait.copy) >= o.maxHold;
        }
      } else if (plan === 'rate') {
        // the acceptance measurement: each body against the lone Balore (same base, "lone" ROM), per HP band
        let runs = o.lone ? [['hi', 'step'], ['lo', 'step']] : [['hi', 'step'], ['hi', 'half'], ['lo', 'step'], ['lo', 'half']];
        // --rate-runs lo-step,hi-half: only those (tuning runs)
        if (opts['rate-runs']) runs = String(opts['rate-runs']).split(',').map((x) => x.split('-'));
        p.runs = [];
        for (const [band, stagger] of runs) {
          await emu.loadState(s0Path);
          await emu.clearFail();
          await toughen(emu);
          must(await emu.run(2), 'settle');
          const r = await rateRun(emu, ctx, band, long, { stagger });
          p.runs.push(r);
          const k = `rate.${band}-${stagger}`;
          const who = o.lone ? ['orig'] : ['orig', 'copy'];
          checks[`${k}.inPhase2`] = r.orig?.state === 3 && (o.lone || r.copy?.state === 3) && r.frames >= long;
          checks[`${k}.noFailedSpawns`] = o.lone || r.delta.noSlot === 0;
          checks[`${k}.flamesPerBeam`] = who.every((w) => r.delta.flames[w] >= 17 * (r.delta.beams[w] - 2) && r.delta.flames[w] <= 17 * (r.delta.beams[w] + 1));
          checks[`${k}.coloursRight`] = r.badPaletteSamples === 0 && r.badAttackSamples === 0 && r.ram.fallbacks === 0;
          // (one Balore alone at +100 % fills all 46 room slots by himself, as in the game: the baseline only reports it)
          checks[`${k}.resourcesUnderLimits`] = (o.lone || r.max.room < 46) && r.max.particles < 135 && r.max.affine <= 24 && r.max.oamOn < 128;
          if (!o.lone) {
            // a true double: both eye beams sweep at the same time (in step always; half a cycle apart at 999 HP or less)
            if (stagger === 'step') checks[`${k}.twoBeamsAtOnce`] = r.wide.beamsBothAtOnceSamples > 0;
            // floor flames placed in particle slots are live threats: their hitbox is armed while they burn
            if (r.wide.particleFlameSamples) checks[`${k}.particleFlamesArmed`] = r.wide.particleFlamesArmed === r.wide.particleFlameSamples;
          }
          const L = lone?.rate?.runs?.find((x) => x.band === band);
          if (L) {
            const near = (v, ref) => ref > 0 && Math.abs(v - ref) <= 0.15 * ref;
            r.vsLone = { beams: L.per3600.beams.orig, flames: L.per3600.flames.orig };
            checks[`${k}.withinLone15pct`] = who.every((w) => near(r.per3600.beams[w], L.per3600.beams.orig) && near(r.per3600.flames[w], L.per3600.flames.orig));
          }
          // the OBJ line budget (double-balore.md 13; OAM every 4 frames, mGBA's sprite model): with the pass on no floor
          // flame loses a scanline at the game's speed, eye-beam segments and faces almost never; with the speed roll
          // making Balore faster the flames alone can exceed the budget: no flame wholly cut, few partly
          if (!o.lone && o.objRules) {
            const m = r.obj.mgba;
            const pct = (n, of) => (of ? n / of : 0);
            checks[`${k}.objPassRan`] = r.obj.pass.passes > 0;
            // the exact-duplicate rule (double-balore.md 14): no pixel-identical pair of his sprites left in OAM
            if (o.objRules & 0x10) checks[`${k}.noDuplicateLeft`] = r.obj.dupLeftSamples === 0;
            if (!faster) {
              checks[`${k}.objFlamesWhole`] = !m.lostLines.flame && !r.obj.cons.lostLines.flame;
              checks[`${k}.objBeamsWhole`] = pct(m.samplesLost.beam ?? 0, r.obj.samples) <= 0.01;
              // the offset placement puts both faces on the same screen lines all the time (they overlap): more than the
              // budget holds even with every flare left out (measured: up to 16 % of the samples, 39 % without the pass);
              // stacked: the two faces merge when they show the same frame (STACKED_BOUNDS)
              checks[`${k}.objFacesKept`] = pct(m.samplesLost.face ?? 0, r.obj.samples) <= (stacked ? STACKED_BOUNDS.p2Face : o.placement === 'offset' ? 0.2 : 0.03);
            } else {
              // the floor flames alone overflow at 999 HP or less (their order alternates every other frame, so the
              // ones cut change: a short flicker); measured at +100 %: at most 0.6 % of the flame sprites cut, 0.3 % whole
              checks[`${k}.objFlamesMostlyKept`] = pct(m.flameAny, m.flameSprites) <= 0.02 && pct(m.flameAll, m.flameSprites) <= 0.01;
            }
          }
        }
      } else if (plan === 'origFirst' || plan === 'copyFirst') {
        const dead = plan === 'origFirst' ? s.orig : s.copy;
        const surv = plan === 'origFirst' ? s.copy : s.orig;
        const k = (p.first = await firstDeath(emu, ctx, dead.addr, surv.addr, { windy }));
        checks[`${plan}.survivorColoursRight`] = k.survivorChecks > 50 && k.badPaletteSamples === 0;
        checks[`${plan}.firstFadesOnOwnEntry`] = (k.after.ram.events & DBT.events.repointed) !== 0 && k.after.ram.repBody === dead.addr;
        checks[`${plan}.firstDeletedBeforeRewards`] = deletedAtRewardPoint(k);
        checks[`${plan}.noRewardsYet`] = k.orbs === 0 && k.souls === 0 && !flagSet(k.after.globals) && fightOn(k.after.globals);
        checks[`${plan}.orphansRetired`] = k.stray.length === 0 && (k.handsAt5 === null || k.handsAt5.hands.length === 0);
        checks[`${plan}.currentBossSurvivor`] = k.after.globals.currentBoss === surv.addr;
        if (windy) checks[`${plan}.windyKeepsRunning`] = k.rm.length > 10 && k.rm.slice(-5).every((x) => x.active === 1);
        p.survivorFight = await fight(emu, ctx, 600, `${plan}-survivor`, { hp: () => [300, null] });
        checks[`${plan}.survivorFights`] = p.survivorFight.frames >= 600 && p.survivorFight.badPaletteSamples === 0 && (p.survivorFight.orig ?? p.survivorFight.copy)?.state === 3;
        const e = (p.last = await lastDeath(emu, ctx, surv.addr, { windy }));
        checks[`${plan}.exactlyOneOrbAndSoul`] = k.orbs + e.orbs === 1 && k.souls + e.souls === 1;
        checks[`${plan}.fightEnds`] = flagSet(e.globals) && !fightOn(e.globals) && e.ram.state === 3 && (e.ram.events & DBT.events.done) !== 0;
        checks[`${plan}.noSoftlock`] = e.controlAfter !== null;
        if (windy) checks[`${plan}.windyStopsAtLastKill`] = e.rmAfterKill.slice(3).every((v) => v === 0);
      } else if (plan === 'turnLock') {
        // the turn lock: the original at 1900 HP (he wants to turn) while the copy stays above 1999 for 600 frames: he
        // keeps fighting in phase 1 (state 2) with his fists; then both at 1900: both turn to phase 2 in the same frame,
        // and phase 1 never meets phase 2 (one in state 3 while the other is in state 2) for more than that frame
        await emu.write(s.orig.addr + 0x34, 16, 1900);
        const split = { held: 0, samples: 0, origStates: new Set() };
        p.hold = await fight(emu, ctx, 600, 'turn-lock', {
          hp: (who) => (who === 'orig' ? [1200, 1999] : [2100, null]),
          onSample: async () => {
            const b = await bodies(emu);
            split.samples++;
            if (b.orig) split.origStates.add(b.orig.state);
            if (b.orig?.state === 2) split.held++;
          },
        });
        p.split = { ...split, origStates: [...split.origStates] };
        const ram1 = await dbtRam(emu);
        checks['turnLock.heldInPhase1'] = split.samples > 0 && split.held === split.samples && p.hold.orig?.state === 2 && p.hold.copy?.state === 2 && (ram1.events & DBT.events.turnHeld) !== 0;
        const sm = await bodies(emu);
        await emu.write(sm.copy.addr + 0x34, 16, 1900);
        await emu.write(sm.orig.addr + 0x34, 16, 1900);
        const turned = { orig: null, copy: null, mixedFrames: 0 };
        for (let n = 0; n < 2400 && (turned.orig === null || turned.copy === null); n += 1) {
          must(await emu.run(1), 'turn lock: the turn');
          const b = await bodies(emu);
          if (turned.orig === null && b.orig?.state === DBT.phase2) turned.orig = n;
          if (turned.copy === null && b.copy?.state === DBT.phase2) turned.copy = n;
          if (b.orig && b.copy && (b.orig.state === DBT.phase2) !== (b.copy.state === DBT.phase2)) turned.mixedFrames++;
          if (n % 30 === 0) {
            await holdHp(emu, b.orig, 300, 1999);
            await holdHp(emu, b.copy, 300, 1999);
          }
        }
        p.turned = turned;
        p.fistRam = await dbtFistRam(emu);
        await ctx.shot('both-turned');
        checks['turnLock.turnTogether'] = turned.orig !== null && turned.copy !== null && Math.abs(turned.orig - turned.copy) <= 1 && turned.mixedFrames <= 1;
        p.after = await fight(emu, ctx, 600, 'turn-lock-p2', { hp: () => [300, null] });
        checks['turnLock.phase2Fights'] = p.after.orig?.state === DBT.phase2 && p.after.copy?.state === DBT.phase2 && p.after.badPaletteSamples === 0 && p.after.badAttackSamples === 0;
      } else if (plan === 'mixed') {
        // one in phase 2 (the original; the copy when his share starts him there), the other held in phase 1
        const p2Role = copyP2 ? 'copy' : 'orig';
        p.inPhase2 = p2Role;
        if (!copyP2) await emu.write(s.orig.addr + 0x34, 16, 1900);
        p.split = await fight(emu, ctx, 600, 'mixed', { hp: (who) => (who === p2Role ? [300, null] : [2100, null]) });
        const sm = await bodies(emu);
        const [mx, my] = copyP2 ? [sm.copy, sm.orig] : [sm.orig, sm.copy];
        p.atKill = { orig: sm.orig?.state, copy: sm.copy?.state, origHands: sm.origHands.map((h) => `${h.state}${h.f58 & 0x20 ? 'h' : ''}`), copyHands: sm.copyHands.map((h) => `${h.state}${h.f58 & 0x20 ? 'h' : ''}`) };
        checks['mixed.split'] = mx?.state === 3 && my?.state === 2;
        // guard B held at least one fade step of the retracting hands on an entry the other's punching hands share
        checks['mixed.otherHandsKeepColours'] = p.split.badPaletteSamples === 0 && p.split.ram.suppressed > 0;
        const k = (p.first = await firstDeath(emu, ctx, mx.addr, my.addr, { windy }));
        checks['mixed.survivorColoursRight'] = k.survivorChecks > 50 && k.badPaletteSamples === 0;
        checks['mixed.firstHiddenNotRepointed'] = (k.after.ram.events & DBT.events.repointed) === 0 && (k.after.ram.events & DBT.events.hidden) !== 0;
        checks['mixed.firstDeletedBeforeRewards'] = deletedAtRewardPoint(k) && k.orbs === 0 && k.souls === 0 && !flagSet(k.after.globals) && fightOn(k.after.globals);
        checks['mixed.orphansRetired'] = k.stray.length === 0;
        const sv = await bodies(emu);
        const last = sv.orig ?? sv.copy;
        p.survivorP1 = await fight(emu, ctx, 300, 'mixed-survivor', { hp: () => [2100, null] });
        if (last) await emu.write(last.addr + 0x34, 16, 1900);
        p.survivorP2 = await fight(emu, ctx, 900, 'mixed-survivor-p2', { hp: () => [300, null] });
        checks['mixed.survivorFights'] = p.survivorP1.badPaletteSamples === 0 && p.survivorP2.badPaletteSamples === 0 && (p.survivorP2.orig ?? p.survivorP2.copy)?.state === 3;
        checks['mixed.survivorAttacksRight'] = p.survivorP2.badAttackSamples === 0 && p.survivorP2.ram.fallbacks === 0;
        const e = (p.last = await lastDeath(emu, ctx, last.addr, { windy }));
        checks['mixed.exactlyOneOrbAndSoul'] = k.orbs + e.orbs === 1 && k.souls + e.souls === 1 && flagSet(e.globals) && !fightOn(e.globals);
        checks['mixed.noSoftlock'] = e.controlAfter !== null;
      } else if (plan === 'pause') {
        must(await emu.run(30), 'pause: lead-in');
        must(await emu.press('START', 4, 60), 'pause: open');
        const open = (await emu.status()).aos.menuState;
        await ctx.shot('menu');
        must(await emu.run(120), 'pause: menu');
        let closeTries = 0;
        for (; closeTries < 10 && (await emu.status()).aos.menuState !== 1; closeTries++) must(await emu.press(closeTries % 2 ? 'B' : 'START', 4, 40), 'pause: close');
        p.menu = { openState: open, closeTries };
        const bad = await paletteCheck(emu, ctx.romBuf, o.palette);
        p.afterUnpause = bad;
        p.fight = await fight(emu, ctx, 300, 'after-pause', { hp: () => [300, null] });
        checks['pause.menuOpened'] = open !== 1 && (await emu.status()).aos.menuState === 1;
        checks['pause.coloursRightAfter'] = bad.length === 0 && p.fight.badPaletteSamples === 0 && p.fight.orig?.state === 3 && p.fight.copy?.state === 3;
      } else if (plan === 'attackEntry') {
        // the attack entry (row 16) is never given to a dying Balore: one in phase 2 (his flares load it), the other
        // punching in phase 1; the one in phase 2 is killed and his phase-2 attacks are removed at once (harness:
        // DeleteEntity in the game), so nothing names the attack entry while he could still be moved before his fade
        // (the speed roll's double updates end his flares that early by themselves); then the survivor's phase 2:
        // every flare, eye beam and floor flame must draw with the attack entry at row 16 (no -1 fallback)
        const p2Role = copyP2 ? 'copy' : 'orig';
        p.inPhase2 = p2Role;
        if (!copyP2) await emu.write(s.orig.addr + 0x34, 16, 1900);
        p.split = await fight(emu, ctx, 420, 'attack-entry', { hp: (who) => (who === p2Role ? [1200, 1999] : [2100, null]) });
        // a Balore below 1999 HP turns only when his fists have come home (3-6 s, longer while his punches repeat; the
        // stacked placement's four fists from two anchors take longer): wait for his phase 2 and its attack entry
        let sm = await bodies(emu);
        const p2Up = async (st) => {
          const b = copyP2 ? st.copy : st.orig;
          const rows = [...(await emu.readBytes(0x020003f0, 4))];
          const ptrs = await emu.readBytes(0x020003e0, 16);
          return b?.state === DBT.phase2 && [0, 1, 2, 3].some((i) => ptrs.readUInt32LE(i * 4) === o.palette && rows[i] === DBT.attackRow);
        };
        for (p.extraWait = 0; p.extraWait < 1500 && !(await p2Up(sm)); p.extraWait += 60) {
          await fight(emu, ctx, 60, 'attack-entry-wait', { hp: (who) => (who === p2Role ? [1200, 1999] : [2100, null]) });
          sm = await bodies(emu);
        }
        const [dying, surv] = copyP2 ? [sm.copy, sm.orig] : [sm.orig, sm.copy];
        const ptrs = await emu.readBytes(0x020003e0, 16);
        const rows0 = [...(await emu.readBytes(0x020003f0, 4))];
        const atkIdx = [0, 1, 2, 3].find((i) => ptrs.readUInt32LE(i * 4) === o.palette && rows0[i] === DBT.attackRow);
        p.attackEntry = atkIdx === undefined ? null : 0x0a + atkIdx;
        p.atKill = { rows: rows0, dying: dying && `${dying.state}/${dying.sub}`, survivorHands: (copyP2 ? sm.origHands : sm.copyHands).map((h) => `${h.state}${h.f58 & 0x20 ? 'h' : ''}`) };
        checks['attackEntry.setUp'] = !!dying && !!surv && dying.state === DBT.phase2 && surv.state === 2 && p.attackEntry !== null;
        // the kill between two of his eye beams (only his two flares out: few entities to remove)
        for (let f = 0; f < 400; f += 2) {
          const c = await baloreCensus(emu);
          if (!c.entities.some((e) => (e.role === 'p2Orb' || e.role === 'p2Child') && e.w18 === dying.addr)) break;
          must(await emu.run(2), 'attack entry: between beams');
        }
        await deal(emu, dying.addr);
        await installStub(emu);
        const doomed = (await baloreCensus(emu)).entities.filter((e) => ['p2Beam', 'p2Orb', 'p2Child'].includes(e.role) && e.w18 === dying.addr);
        p.removed = [];
        for (const e of doomed) {
          const r = await callGame(emu, 0x08000e14, [e.addr], { maxFrames: 120 });
          p.removed.push(`${e.role}:${r.frames}`);
        }
        const trace = [];
        let gone = null;
        let atkRowKept = true;
        let maxRep = 0;
        const seen = { orb: new Set(), soul: new Set() };
        for (let f = 0; f < 900; f += 2) {
          const c = await baloreCensus(emu);
          const d = c.bodies.find((b) => b.addr === dying.addr);
          const rows = [...(await emu.readBytes(0x020003f0, 4))];
          const ram = await dbtRam(emu);
          if (rows[p.attackEntry - 0x0a] !== DBT.attackRow) atkRowKept = false;
          maxRep = Math.max(maxRep, ram.repEntry);
          const key = `${d ? `${d.state}/${d.sub} e${hex(d.pal2c, 2)}${d.f58 & 0x20 ? 'h' : ''}` : 'gone'} rows ${rows.join(',')} rep ${ram.repEntry}`;
          if (trace[trace.length - 1]?.key !== key) trace.push({ f, key });
          if (f % 4 === 0) await scanRewards(emu, seen);
          if (!d && gone === null) gone = f;
          if (gone !== null && f >= gone + 30) break;
          must(await emu.run(2), 'attack entry: death');
        }
        p.death = { trace: trace.slice(0, 24), gone, ram: await dbtRam(emu) };
        checks['attackEntry.harnessRemovedHisAttacks'] = p.removed.length > 0;
        checks['attackEntry.neverTaken'] = gone !== null && atkRowKept && maxRep !== p.attackEntry && p.death.ram.fallbacks === 0;
        checks['attackEntry.firstDeletedBeforeRewards'] = seen.orb.size === 0 && seen.soul.size === 0 && (p.death.ram.events & DBT.events.deleted) !== 0;
        await emu.write(surv.addr + 0x34, 16, 1900);
        p.survivorP2 = await fight(emu, ctx, 900, 'attack-entry-survivor', { hp: () => [300, null] });
        checks['attackEntry.survivorAttacksRight'] = p.survivorP2.attacks.beams >= 2 && p.survivorP2.badAttackSamples === 0 && p.survivorP2.ram.fallbacks === 0 && p.survivorP2.badPaletteSamples === 0;
        const e = (p.last = await lastDeath(emu, ctx, surv.addr, { windy }));
        checks['attackEntry.exactlyOneOrbAndSoul'] = seen.orb.size + e.orbs === 1 && seen.soul.size + e.souls === 1 && flagSet(e.globals) && !fightOn(e.globals);
        checks['attackEntry.noSoftlock'] = e.controlAfter !== null;
      }
      const st = await emu.report();
      p.watchdog = st.fail ?? null;
      checks[`${plan}.noWatchdogEvent`] = !st.fail;
    }
    rep.montage = montage(path.join(outDir, `${name}-montage.png`), rep.screenshots.filter((f) => !/-p1-0[2-5]|-p2-0[2-5]|-rate-(hi|lo)-(step|half)-0[2-5]|fists-apart/.test(f)).slice(0, 32), 4);
    // phase 1: a fist of one Balore landing while the other's fist of that side is elsewhere (up to 8 moments)
    const apart = rep.p1?.fight?.fists?.shotFiles ?? [];
    if (apart.length) rep.fistsApartMontage = montage(path.join(outDir, `${name}-fists-apart-montage.png`), apart, 4);
  } catch (e) {
    rep.error = e.stack || e.message;
    try {
      await ctx.shot('error');
    } catch {
      /* runner gone */
    }
  } finally {
    rep.emulator = await emu.close();
    if (!opts['keep-states']) for (const f of fs.readdirSync(outDir)) if (/\.(state|raw)$/.test(f)) fs.rmSync(path.join(outDir, f), { force: true });
  }
  const sl = rep.emulator?.slots;
  checks.slotsUnderLimits = !!sl && sl.roomMax <= sl.roomLimit && sl.particlesMax < sl.particleLimit;
  checks.noWatchdogEvent = rep.emulator?.result === 'ok';
  rep.pass = !rep.error && Object.values(checks).every(Boolean);
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const roms = args.dir ? fs.readdirSync(args.dir).filter((f) => /^dbt-.*\.gba$/.test(f)).map((f) => path.join(args.dir, f)) : [args.rom];
  (async () => {
    const reports = [];
    for (const rom of roms) {
      const r = await runTogetherSmoke({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
      reports.push(r);
      console.log(JSON.stringify({ rom: path.basename(rom), pass: r.pass, checks: r.checks, error: r.error, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, frames: r.emulator.frames, slots: r.emulator.slots }, montage: r.montage }));
    }
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(reports, null, 1));
    process.exitCode = reports.every((r) => r.pass) ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
