// Double Balore (stacked) - registry id doubleBaloreTogether, the simultaneous variant of the "double" half of
// DiamondSoul list item 11, "Double Balore (or windy/bouncy)". EXPERIMENTAL, a test build for now (the user's play-test
// 2026-10-20: the mirrored "both at once" was not beatable in phase 1, so the copy now lies exactly on top of the
// first; later that day: "different attack seeds so the fists don't always perfectly overlap", so the two pairs of fists
// now punch on their own timing). Research: docs/re/diamond/double-balore.md (the spike, sections 3-5; this module,
// sections 11-16) and
// docs/re/diamond/double-balore-phase2.md (the phase-2 spike). Module doubleBaloreTogether
// (src-asm/diamond/doubleBaloreTogether/double_balore_together.asm; slot 0x087BD000 (0x1800), RAM 0x0203F380 and
// 0x0203F3C0 and 0x0203F3E0, frame hook 10, spawn record uid 0x3C at 0x0203F2A0 - the retired second-round mod's, which
// is never written; eighteen BLs in Balore's code and one in the game loop to six trampolines 0x08107560-0x0810759F).
// Our own code.
// Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
// What the ROM code does (asm header for the details):
//   * the frame after the first Balore's body appears (his cutscene's last step creates it), a second Balore (var A
//     0, uid 0x3C) is spawned with a share of his HP; both run their entry together. Stacked placement (the only one
//     the UI offers since 2026-10-20) puts the copy on the original's spot, not mirrored: two faces as one, two pairs
//     of fists from the game's own two anchors. The bodies are kept in step (caught up at the spawn, the same bob: one
//     face, the one hurtbox both share); each pair of fists runs its own timing: the copy's hands make their one random
//     choice (strike at once or after a second wind-up) from his own stream, seeded per seed (dbtFistSeed), so the two
//     pairs punch apart and meet only by chance; his slams make no dust; both turn to phase 2 together, each only once
//     both pairs are home. The retired placements stay in the code for links made before and
//     for scratch comparisons: mirrored (the original to one side, the copy h-flipped on the other) and offset (the
//     copy beside the original). Each hand's room anchor follows its own body;
//   * guard A (Balore's five LoadPalette calls): a second body / hand takes the entry of the one already there (the
//     four room palettes cannot hold two sets), and LoadPalette's -1 never reaches his code (the naive copy's crash);
//   * guard B (his four palette fades): an entry another Balore shows steadily keeps its colours, so one fading (entry,
//     phase-2 retract, death) does not fade the other; a dying one moves to a hand entry nobody draws any more before
//     his own fade when one is free, else he is hidden after it;
//   * the first one to reach his reward substate while the other is still there is deleted before his orb and soul;
//     only the last death gives the orb, the soul, BossFlags bit 6, the doors;
//   * phase 2 of both at the game's own rate (docs/re/diamond/double-balore-phase2.md, double-balore.md 12): each fires
//     his eye beams on his own vanilla schedule; the hidden (inert) fists of a body in phase 2 are retired; his four
//     phase-2 room spawns (flares, eye beam, floor flames) take a particle slot once the room is down to what one
//     Balore leaves free, so no beam or flame ever fails to spawn; the purely visual embers of the floor flames are
//     thinned while both are up (CPU); the eye beam's hum stays on while another beam sweeps;
//   * the OBJ line budget (double-balore.md 13): while both are up, the frame's shadow OAM is fitted to the GBA's
//     per-scanline sprite budget after the game built it (the game loop's Sprite_Update call), in both phases: exact
//     duplicates of his face sprites (the stacked copy's face drawn on the same pixels with the same frame: same
//     attributes 0-2, not affine) drawn once, a fist or arm only while it is pixel-identical AND that side's two fists
//     and arms are the same entities field for field, hitboxes included (two different threats are always both drawn),
//     sprites wholly outside the view disabled, and in phase 2 purely visual ones (generic particles, his flares) left
//     out of a frame where a scanline band is still over, floor flames that overflow by themselves (speed roll +75 /
//     +100 %) in reversed order on odd frames. Eye beams and floor flames are never merged;
//   * a test-only throttle (off by default) can still make the two take turns with their eye beams.
// Patch time (here): checks Balore's enemy entry and the code literals and sites the module relies on, reads his HP
// (Fuse's stat randomizer applies) and his room record, rolls the seed of the copy's fist stream from this mod's
// DiamondSoul stream "doubleBaloreTogether/fists" (per seed, independent of Fuse and every other mod), writes the option
// block, the nineteen BLs, the six trampolines and the spoiler line.

import type { Bytes } from '../../types';
import type { DsModImpl } from '../api';
import { DiamondError } from '../errors';
import { dsRng } from '../rng';
import { BALORE, ENEMY_RECORD, ENEMY_TABLE, findBaloreSpot } from './doubleBalore';

const GBA = 0x08000000;
const MOD = 'doubleBaloreTogether';

/** Byte offsets of dbt_opts (keep equal to DBTO_* of double_balore_together.asm). */
export const DBT_OPT = {
  flags: 0x00,
  pct: 0x01,
  copyX: 0x02,
  copyY: 0x04,
  origX: 0x06,
  copyHp: 0x08,
  maxHp: 0x0a,
  anchorOL: 0x0c,
  anchorOR: 0x0e,
  anchorCL: 0x10,
  anchorCR: 0x12,
  reserve: 0x14,
  tries: 0x15,
  minFree: 0x16,
  hideSub: 0x17,
  rewardSub: 0x18,
  bodyRow: 0x19,
  handRow: 0x1a,
  bodySteady: 0x1b,
  handSteady: 0x1c,
  hold: 0x1d,
  maxHold: 0x1e,
  /**
   * u8 DBT_SYNC bits (stacked only; 0 for the retired placements): the copy's bob kept in step (dbt_sync), the bodies in
   * step (dbt_catch_up at the spawn; no slam dust of the copy's), both turn together (dbt_turn), the copy's fists from
   * their own stream (dbt_rand; without it the copy's hands take the original's random choice: the lockstep control).
   */
  sync: 0x1f,
  update: 0x20,
  palette: 0x24,
  roomKeep: 0x28,
  partReserve: 0x29,
  emberCap: 0x2a,
  emberCull: 0x2b,
  emberBudget: 0x2c,
  /** u8 DBT_OBJ_RULE bits: the OBJ line budget while both are up (0 = off). */
  objRules: 0x2d,
  /** u16 OBJ cycles per scanline (GBATEK: 1210). */
  objBudget: 0x2e,
  /** u32 the seed of the copy's fist stream (xorshift32; never 0), restarted at each spawn. */
  fistSeed: 0x30,
  size: 0x34,
} as const;
/**
 * DBTOR_* (DBT_OPT.objRules): what the OBJ line budget (the game loop's Sprite_Update call) may do while both are up.
 * dedupe (both phases): a sprite of his that is pixel for pixel an earlier one is drawn once (the later one disabled: the
 * picture is the same) - faces (not affine, OBJ palette 4 or one of his room entries but the attack entry: attributes
 * 0-2 equal) and fists, arms, flares (affine 64 x 64 on his entries: attributes equal but the matrix index, the same four
 * matrix parameters). Floor flames and eye-beam segments are not compared.
 */
export const DBT_OBJ_RULE = { cull: 0x01, particles: 0x02, flares: 0x04, flameOrder: 0x08, dedupe: 0x10 } as const;
/** DBTF_*. */
export const DBT_FLAG = { on: 0x01, mirror: 0x02, moveOrig: 0x04, curBoss: 0x08, repoint: 0x10, alternate: 0x20, altFlames: 0x40, capacity: 0x80 } as const;
/** The module's RAM block (DBTR_* of the asm), for the emulator scripts and tests. */
export const DBT_RAM = {
  base: 0x0203f380,
  state: 0x00,
  status: 0x01,
  tries: 0x02,
  fights: 0x03,
  orig: 0x04,
  copy: 0x08,
  events: 0x0c,
  suppressed: 0x10,
  holds: 0x12,
  sharedBody: 0x14,
  sharedHand: 0x15,
  fallbacks: 0x16,
  retired: 0x17,
  deleted: 0x18,
  peak: 0x19,
  repEntry: 0x1a,
  anchors: 0x1b,
  free: 0x1c,
  /** u8: the lockstep control (DBT_SYNC without ownSeed): hand choices of the copy set to the original's (saturates). */
  mirrors: 0x1f,
  /** u8: 1 the original / 2 the copy: his eye beam was let go by the throttle and has not come yet (0 none). */
  grant: 0x1d,
  /** u8: 1 / 2 whose eye beam came last (the throttle's tie-break: the other goes first). */
  last: 0x1e,
  repBody: 0x20,
  /** u16 each: frames the original's / the copy's due eye beam has waited so far (0 = not due). */
  waitOrig: 0x24,
  waitCopy: 0x26,
  /** u16 each: eye beams of the original / the copy that came while both were up (throttle on). */
  beamsOrig: 0x28,
  beamsCopy: 0x2a,
  /** u16 each: the longest wait (frames) of an eye beam of the original / the copy before it was let go. */
  maxWaitOrig: 0x2c,
  maxWaitCopy: 0x2e,
  /** u16 each: eye beams spawned by the original (or a Balore alone) / the copy this visit (every spawn, any state). */
  spawnBeamsOrig: 0x30,
  spawnBeamsCopy: 0x32,
  /** u16 each: floor flames spawned for the original's / the copy's eye beams this visit. */
  spawnFlamesOrig: 0x34,
  spawnFlamesCopy: 0x36,
  /** u16: his phase-2 spawns placed in a particle slot (capacity). */
  particleSlots: 0x38,
  /** u16: embers left out (capacity; purely visual). */
  thinned: 0x3a,
  /** u8: his phase-2 spawns (flares, eye beams, floor flames) that got no slot at all (saturates). */
  noSlot: 0x3c,
  /** u8: eye beams that ended while another one swept: the hum was left on (saturates). */
  humKept: 0x3d,
  /**
   * u8 each: generic particles (his embers) at the start of this frame plus those made since / his floor flames at the
   * start of this frame (counted by the frame hook for the ember rules).
   */
  embers: 0x3e,
  flames: 0x3f,
  size: 0x40,
} as const;
/**
 * The OBJ line budget's RAM block (OBJR_* of the asm; the module's second RAM range in layout.json): armed by the frame
 * hook while both are up; counters of the pass that fits the shadow OAM to the per-scanline sprite budget.
 */
export const DBT_OBJ_RAM = {
  base: 0x0203f3c0,
  /** u8: 1 = the frame hook saw both Balores up. */
  armed: 0x00,
  /** u8: his attack entry (0x0A..0x0D, 0 = none) at the arming. */
  attackEntry: 0x01,
  /** u8: entries disabled as wholly outside the view in the last pass. */
  culled: 0x02,
  /** u8: exact duplicates of a face sprite left out in the last pass (DBT_OBJ_RULE.dedupe). */
  dups: 0x03,
  /** u32: frame counter at the arming. */
  stamp: 0x04,
  /** u16 each (saturating): passes, generic particles left out, flares left out, frames with a flare left out. */
  passes: 0x08,
  shedParticles: 0x0a,
  shedFlares: 0x0c,
  shedFrames: 0x0e,
  /** u16: frames with a 2-scanline band still over the budget after the pass (sprites late in OAM lose scanlines there). */
  over: 0x10,
  /** u16: frames where the floor flames and everything before them in OAM exceed the budget by themselves. */
  flameOver: 0x12,
  /** u16: frames the floor flames' OAM order was reversed. */
  reversed: 0x14,
  /** u16: the costliest 2-scanline band left after a pass (cycles, highest so far). */
  maxBand: 0x16,
  /** u16 each: the costliest band before anything was left out, in the last pass / the highest so far. */
  lastPeak: 0x18,
  peak: 0x1a,
  /** u16 each: scanlines (1232 cycles each) the last pass took / the most so far (REG_VCOUNT before and after). */
  linesNow: 0x1c,
  linesMax: 0x1e,
  size: 0x20,
} as const;
/**
 * The fists' RAM block (FISTR_* of the asm; the module's third RAM range in layout.json): the copy's fist stream, the
 * wind-up choices per body, the joint turn's latch and waits, and step 0's fist merges (for the emulator tests).
 */
export const DBT_FIST_RAM = {
  base: 0x0203f3e0,
  /** u32: the copy's fist stream (xorshift32 13/17/5; DBT_OPT.fistSeed at his spawn). */
  prng: 0x00,
  /** u16 each (saturating): wind-up choices of the original's hands (the game's RNG) / of the copy's (his own stream). */
  drawsOrig: 0x04,
  drawsCopy: 0x06,
  /** u16 each: of them, strikes at once (value & 63 <= 31; the others wind up a second time first). */
  atOnceOrig: 0x08,
  atOnceCopy: 0x0a,
  /** u8: the joint turn: bit 0 the original / bit 1 the copy has his fists home and waits for the other's. */
  ready: 0x0c,
  /** u8 each: fist / arm sprites drawn once (pixel-identical and the same entities) / pixel-identical but kept, in the last pass. */
  merged: 0x0d,
  kept: 0x0e,
  /** u8: the last pass's fist gate (bits 2-5: OBJ palettes 10-13 allowed; bit 7: asked). */
  gate: 0x0f,
  /** u16 each (saturating): frames with a fist / arm sprite drawn once; such sprites; pixel-identical ones kept. */
  mergeFrames: 0x10,
  mergeSprites: 0x12,
  keptSprites: 0x14,
  /** u16 each: frames a body with his fists home waited for the other's; the longest such wait; the current one. */
  held: 0x16,
  heldMax: 0x18,
  heldNow: 0x1a,
  /** u8: turns taken back (a body turned in the frame his fists came home while the other's were out). */
  undone: 0x1c,
  size: 0x20,
} as const;
/** DBTS_* (DBT_RAM.state). */
export const DBT_STATES = ['idle', 'fight', 'one left', 'done', 'failed'] as const;
/** DBTST_* (DBT_RAM.status). */
export const DBT_STATUS = ['none', 'new visit', 'copy spawned', 'spawn refused, retrying', 'gave up (one Balore)', 'copy adopted', 'first one removed before his rewards', 'both gone'] as const;
/** DBTE_* (DBT_RAM.events, sticky per visit). */
export const DBT_EVENTS = {
  spawned: 0x0001,
  moved: 0x0002,
  failed: 0x0004,
  hidden: 0x0008,
  deleted: 0x0010,
  repointed: 0x0020,
  done: 0x0040,
  retired: 0x0080,
  held: 0x0100,
  anchored: 0x0200,
  adopted: 0x0400,
  capped: 0x0800,
  pslot: 0x1000,
  noslot: 0x2000,
  thinned: 0x4000,
  humkept: 0x8000,
  /** stacked: the copy's bob was brought in step with the original's (dbt_sync). */
  synced: 0x10000,
  /** stacked lockstep: the copy's update ran again at the spawn (dbt_catch_up). */
  caughtUp: 0x20000,
  /** stacked lockstep: a hand of the copy took the original's random choice (dbt_hand_pair). */
  mirrored: 0x40000,
  /** stacked lockstep: a body's turn to phase 2 waited for the other's (dbt_lockstep). */
  turnHeld: 0x80000,
  /** stacked: a hand of the copy drew its strike from his own stream (dbt_rand). */
  ownSeed: 0x100000,
  /** stacked: a body with his fists home waited for the other's before his turn (dbt_ready). */
  readyHeld: 0x200000,
  /** stacked: a fist / arm sprite was drawn once (pixel-identical, the same entities; dbt_fist_gate). */
  fistMerged: 0x400000,
  /** stacked: a pixel-identical fist / arm sprite was kept (the two entities differ). */
  fistKept: 0x800000,
  /** stacked: a turn was taken back (the other's fists were still out; dbt_turn). */
  turnUndone: 0x1000000,
} as const;
/**
 * DBTO_SYNC bits (2026-10-20; docs/re/diamond/double-balore.md 15, 16): bob = the copy's bob kept in step; lockstep =
 * the copy caught up at the spawn and his fist slams make no dust while both are in phase 1 (and, without ownSeed, each
 * hand of the copy takes the original's random choice: each side's two fists move as one - the lockstep of that morning,
 * now the scratch control "lockfists"); turnLock = a Balore turns to phase 2 only together with the other, each only
 * once both pairs of fists are home; ownSeed = the copy's hands draw their strikes from his own stream (the user's
 * "different attack seeds": the two pairs punch on their own timing). The stacked placement writes all four.
 */
export const DBT_SYNC = { bob: 0x01, lockstep: 0x02, turnLock: 0x04, ownSeed: 0x08 } as const;
/** The copy's spawn record (core RAM, uid 0x3C: the second-round mod's record; the two are never on together). */
export const DBT_SPAWN_RECORD = 0x0203f2a0;
export const DBT_SPAWN_UID = 0x3c;

/** Balore's code the module relies on (clean USA ROM; every literal is checked before writing). */
export const BALORE_PARTS = {
  pupil: 0x080b41e1,
  half: 0x080b4371,
  part3: 0x080b44c5,
  /** His phase-2 eye beam (FUN_080B53F8; +0x18 = his body). */
  sweep: 0x080b53f9,
  /** Its floor flames (FUN_080B5224; +0x18 = his body). */
  flame: 0x080b5225,
  /** His two phase-2 flares (FUN_080B5094). */
  flare: 0x080b5095,
  /** Particle_Create's generic particle (his floor flames' embers; the ember cap counts these). */
  particle: 0x08045c9d,
  /**
   * BaloreCreate's literals of his three parts; FUN_080B5860's of the eye beam and of the flares; FUN_080B53F8's of
   * the flames; Particle_Create's of the generic particle.
   */
  partLiterals: { pupil: 0x080b5d68, half: 0x080b5d6c, part3: 0x080b5d70, sweep: 0x080b5924, flame: 0x080b55c4, flare: 0x080b58f0, particle: 0x08045d50 },
  /** His palette, as his five LoadPalette calls load it (literals of the body, hand, flare, floor flame, eye beam). */
  palette: 0x0820b92c,
  paletteLiterals: [0x080b45f8, 0x080b4d64, 0x080b516c, 0x080b52f8, 0x080b54f4],
} as const;
/** The nineteen BL sites (module layout) and the six trampolines. */
export const DBT_SITES = {
  palBody: 0x080b4600,
  palHand: 0x080b4d22,
  palBeam: 0x080b511a,
  palFlame: 0x080b524c,
  palSweep: 0x080b5482,
  fadeHandIn: 0x080b4764,
  fadeHandOut: 0x080b4ec8,
  fadeEntry: 0x080b575a,
  fadeDeath: 0x080b5bb0,
  /** bl GetRoomEntitySlot (0x0806DFF8): his two flares, his eye beam (FUN_080B5860), a floor flame (FUN_080B53F8). */
  slotFlareA: 0x080b587c,
  slotFlareB: 0x080b589e,
  slotBeam: 0x080b58fe,
  slotFlame: 0x080b552c,
  /** bl Particle_Create (0x08045CEC): a floor flame's ember when its burn ends / while it dies (FUN_080B5224). */
  emberBurn: 0x080b5344,
  emberDie: 0x080b53a6,
  /** bl FUN_08013E18 (stop a looping sound): the eye beam's hum 0x66 at its end. */
  humStop: 0x080b55ea,
  /** bl Sprite_Update (0x0803DF70) in the game loop (FUN_080001F4): the frame's sprite list to the shadow OAM. */
  objCall: 0x08000250,
  /** bl FUN_08045DC8: one of the 16 dust particles of a fist's slam (FUN_080B4850 substate 3; the stacked lockstep). */
  dust: 0x080b49bc,
  /** bl FUN_08000AB0 (the game's RNG step): a fist's wind-up choice (FUN_080B4780, hand state 5): the copy's own stream. */
  handRand: 0x080b47da,
  palTramp: 0x08107580,
  fadeTramp: 0x08107588,
  slotTramp: 0x08107598,
  emberTramp: 0x08107568,
  humTramp: 0x08107578,
  objTramp: 0x08107560,
} as const;
/** The game's sprite pipeline the OBJ line budget relies on: Sprite_Update writes the shadow OAM (its literal). */
export const DBT_OAM = { spriteUpdate: 0x0803df70, shadowLiteral: 0x0803dfd8, shadow: 0x03000c58 } as const;
/** Template keys written by apply (BLs, then the trampolines). */
export const DBT_TEMPLATES = [
  'dbt_palbody', 'dbt_palhand', 'dbt_palbeam', 'dbt_palflame', 'dbt_palsweep', 'dbt_fadehandin', 'dbt_fadehandout', 'dbt_fadeentry', 'dbt_fadedeath',
  'dbt_slotflarea', 'dbt_slotflareb', 'dbt_slotbeam', 'dbt_slotflame', 'dbt_emberburn', 'dbt_emberdie', 'dbt_humstop', 'dbt_obj', 'dbt_dust', 'dbt_handrand',
  'dbt_paltramp', 'dbt_fadetramp', 'dbt_slottramp', 'dbt_embertramp', 'dbt_humtramp', 'dbt_objtramp',
] as const;

/**
 * Fixed tuning (not registry parameters): spread = how far each body stands from his room spot (the retired
 * placements: mirrored both, offset the copy only; stacked: none), the hand anchors' distance from their body (the
 * game's 192: 256 -/+ 192 = 64 / 448), spawn
 * tries (one per frame) and free room slots it needs, his death substates (hidden from 5, deleted on entering 6),
 * the rows his loads ask for and the steady rows, the eye-beam hold value and the most frames a beam is held in a row
 * (throttle), and the capacity rules of phase 2 (docs/re/diamond/double-balore.md 12): with roomKeep free room slots or
 * fewer (one Balore alone peaks at 30 of 46, leaving 16) his phase-2 spawns take a particle slot first, partReserve
 * particle slots always stay free, and while both are up his embers are left out when born more than emberCull pixels
 * outside the view, while emberCap generic particles exist, or while those and his floor flames together reach
 * emberBudget. Measured (docs/re/diamond/double-balore.md 12.2: vanilla map, both at 999 HP or less with their beams in
 * step, the bot fighting, lag frames of 3600): no thinning 1126; cap 24 alone 203; cap 24 + cull 64 + budget 40 (these
 * defaults) 32; one Balore alone 0. With the speed roll at +100 % for Balore and both above 999 HP: 1590-1661 with a
 * cap alone, 440-456 with the budget (423-457 without any ember: the flames themselves; one Balore alone at +100 % lags
 * 47 above 999 HP and 1658 at 999 or less).
 * The OBJ line budget (double-balore.md 13, 14): while both are up, the game loop's Sprite_Update call fits the shadow
 * OAM to objBudget sprite cycles per scanline (GBATEK 1210) with the objRules: exact duplicates of his face sprites drawn
 * once (both phases), entries wholly outside the view disabled, and in phase 2 generic particles and then his flares
 * left out of a frame on 2-line bands still over, floor flames that overflow by themselves reversed on odd frames.
 */
export const DBT_TUNING = {
  spread: 96, handReach: 192, tries: 60, minFree: 8, hideSub: 5, rewardSub: 6, bodyRow: 7, handRow: 15, bodySteady: 0, handSteady: 8, hold: 2, maxHold: 240,
  roomKeep: 16, partReserve: 24, emberCap: 24, emberCull: 64, emberBudget: 40,
  objRules: DBT_OBJ_RULE.cull | DBT_OBJ_RULE.particles | DBT_OBJ_RULE.flares | DBT_OBJ_RULE.flameOrder | DBT_OBJ_RULE.dedupe, objBudget: 1210,
} as const;
/**
 * Registry parameter `throttle` (test-only since 2026-10-19; default off = each Balore at the game's rate), while both
 * are up: the room slots a body needs free before his next eye beam, whether the two take turns (never two eye beams at
 * once; when both are due, the one that has waited longer goes first, equal: the one whose beam did not come last), and
 * whether a beam also waits for the other's floor flames. The slot / flame wait lasts at most DBT_TUNING.maxHold frames
 * from the frame the beam came due (a turn does not restart it); the wait for the other's sweep comes on top. Every
 * level lowers the beam rate below the game's (measured per body, vanilla map, 3600 frames, double-balore.md 11: normal
 * 14 / 14, light 23 / 24, strict 11 / 11; one Balore alone, the rate plan's baseline of double-balore.md 12.3: 27 per
 * 3600 game frames above 999 HP and 43 at 999 or less), so it stays only as a test comparison: the capacity rules
 * (DBT_TUNING) make room for both at full rate.
 */
export const DBT_THROTTLE: Readonly<Record<string, { reserve: number; alternate: boolean; flames: boolean }>> = {
  off: { reserve: 0, alternate: false, flames: false },
  light: { reserve: 1, alternate: true, flames: false },
  normal: { reserve: 18, alternate: true, flames: false },
  strict: { reserve: 18, alternate: true, flames: true },
};

/**
 * stacked: the copy on the original's spot, neither moved nor mirrored (the default and the only one the UI offers);
 * mirrored / offset: retired 2026-10-20 (phase 1 not beatable), kept for the code paths and scratch comparisons.
 */
export type DbtPlacement = 'stacked' | 'mirrored' | 'offset';
export interface DoubleBaloreTogetherOptions {
  copyHpPercent: number;
  placement: DbtPlacement;
  mirror: boolean;
  throttle: string;
  maxHp: number;
  update: number;
  palette: number;
  spot: { x: number; y: number };
  /** The seed of the copy's fist stream (dbtFistSeed of the run's seed; never 0). */
  fistSeed: number;
}

/**
 * The seed of the copy's fist stream for a run's seed: the first u32 of this mod's DiamondSoul stream
 * "doubleBaloreTogether/fists" (FNV-1a of "DiamondSoul/doubleBaloreTogether/fists/<seed>", then mulberry32; independent
 * of Fuse and of every other mod), never 0 (xorshift32 would stay at 0).
 */
export const dbtFistSeed = (seed: number): number => dsRng(`${MOD}/fists`, seed).next() || 1;

/**
 * The copy's fist stream as the ROM draws it (dbt_rand): xorshift32 13/17/5 from the seed, each draw returning the
 * state's upper half; a hand strikes at once when the value & 63 <= 31, else it winds up a second time first.
 * -> the first n draws (true = a strike at once).
 */
export function dbtFistChoices(fistSeed: number, n: number): boolean[] {
  let x = fistSeed >>> 0 || 1;
  const out: boolean[] = [];
  for (let i = 0; i < n; i++) {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    out.push(((x >>> 16) & 63) <= 31);
  }
  return out;
}

const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
const rd32 = (rom: Bytes, a: number) => (rd16(rom, a) | (rd16(rom, a + 2) << 16)) >>> 0;
const hx = (a: number) => `0x${a.toString(16).toUpperCase().padStart(8, '0')}`;

/**
 * Balore's enemy entry and every code literal the module relies on (his cutscene, hand, arm, body, his three face
 * parts, his eye beam, floor flame and flares, the generic particle his embers are, his palette at all five loads);
 * anything changed means another patch rewrote him: refused.
 */
export function readBaloreTogether(rom: Bytes): { hp: number; update: number; palette: number } {
  const e = ENEMY_TABLE + BALORE.id * ENEMY_RECORD;
  if (e + ENEMY_RECORD - GBA > rom.length || rd32(rom, e) !== BALORE.create || rd32(rom, e + 4) !== BALORE.update) {
    throw new DiamondError('MOD_PRECHECK', 'Double Balore (stacked): Balore (enemy 0x6D) no longer has his original create / update functions in this ROM; an IPS patch or another tool changed him.', MOD, e);
  }
  const L = BALORE.literals;
  const P = BALORE_PARTS.partLiterals;
  const checks: [string, number, number][] = [
    ['cutscene', L.cutscene, BALORE.cutscene],
    ['hand', L.hand, BALORE.hand],
    ['arm', L.arm, BALORE.arm],
    ['body', L.body, BALORE.update],
    ['pupil', P.pupil, BALORE_PARTS.pupil],
    ['right-half', P.half, BALORE_PARTS.half],
    ['hit-flash', P.part3, BALORE_PARTS.part3],
    ['eye-beam', P.sweep, BALORE_PARTS.sweep],
    ['floor-flame', P.flame, BALORE_PARTS.flame],
    ['flare', P.flare, BALORE_PARTS.flare],
    ['generic-particle', P.particle, BALORE_PARTS.particle],
    ...BALORE_PARTS.paletteLiterals.map((a) => ['palette', a, BALORE_PARTS.palette] as [string, number, number]),
  ];
  for (const [what, at, want] of checks) {
    if (rd32(rom, at) !== want) {
      throw new DiamondError('MOD_PRECHECK', `Double Balore (stacked): the ${what} pointer of Balore's code (literal ${hx(at)}) is not the original one in this ROM; an IPS patch or another tool changed his code.`, MOD, at);
    }
  }
  // the OBJ line budget fits the shadow OAM that Sprite_Update writes (the game loop's call is an EXPECT site)
  if (rd32(rom, DBT_OAM.shadowLiteral) !== DBT_OAM.shadow) {
    throw new DiamondError('MOD_PRECHECK', `Double Balore (stacked): the game's shadow OAM pointer (literal ${hx(DBT_OAM.shadowLiteral)} in Sprite_Update) is not the original one in this ROM; an IPS patch or another tool changed the sprite code.`, MOD, DBT_OAM.shadowLiteral);
  }
  return { hp: rd16(rom, e + 0x0c), update: BALORE.update, palette: BALORE_PARTS.palette };
}

/** The copy's HP: his share of Balore's HP in this ROM, at least 1. */
export const dbtCopyHp = (maxHp: number, pct: number): number => Math.max(1, Math.floor((maxHp * Math.max(1, Math.min(100, Math.round(pct)))) / 100));

/**
 * Where the two stand and where their hands are anchored (room pixels): each hand at its body x -/+ handReach, kept
 * inside the game's own anchors (spot x -/+ handReach). Stacked: both on the spot, every fist at the game's own anchor
 * (each side's two fists share it on purpose: two pairs with their own timing from the same two places). The retired
 * placements: two fists of one side never share an anchor (they would punch exactly on top of each other): when
 * clamping makes them equal (offset placement: both right fists at 448), the fist of the body farther from that wall
 * comes in by the spread (offset: the first one's right fist at 352).
 */
export function dbtLayout(o: Pick<DoubleBaloreTogetherOptions, 'placement' | 'spot'>, t: typeof DBT_TUNING = DBT_TUNING) {
  const { x, y } = o.spot;
  const stacked = o.placement !== 'mirrored' && o.placement !== 'offset';
  const origX = o.placement === 'mirrored' ? x - t.spread : x;
  const copyX = stacked ? x : x + t.spread;
  const lo = x - t.handReach;
  const hi = x + t.handReach;
  const clamp = (v: number) => Math.max(lo, Math.min(hi, v));
  const anchors = { origL: clamp(origX - t.handReach), origR: clamp(origX + t.handReach), copyL: clamp(copyX - t.handReach), copyR: clamp(copyX + t.handReach) };
  if (stacked) return { origX, copyX, y, anchors };
  if (anchors.origR === anchors.copyR) {
    if (origX <= copyX) anchors.origR = anchors.copyR - t.spread;
    else anchors.copyR = anchors.origR - t.spread;
  }
  if (anchors.origL === anchors.copyL) {
    if (origX >= copyX) anchors.origL = anchors.copyL + t.spread;
    else anchors.copyL = anchors.origL + t.spread;
  }
  return { origX, copyX, y, anchors };
}

/** The 0x34-byte option block dbt_opts. */
export function dbtOptionBlock(o: DoubleBaloreTogetherOptions, t: typeof DBT_TUNING = DBT_TUNING): Uint8Array {
  const b = new Uint8Array(DBT_OPT.size);
  const dv = new DataView(b.buffer);
  const l = dbtLayout(o, t);
  const th = DBT_THROTTLE[o.throttle] ?? DBT_THROTTLE.off!;
  // stacked: never mirrored (an h-flipped copy on the same spot would not lie on the first)
  const mirror = o.mirror && (o.placement === 'mirrored' || o.placement === 'offset');
  b[DBT_OPT.flags] =
    DBT_FLAG.on | (mirror ? DBT_FLAG.mirror : 0) | (o.placement === 'mirrored' ? DBT_FLAG.moveOrig : 0) | DBT_FLAG.curBoss | DBT_FLAG.repoint | (th.alternate ? DBT_FLAG.alternate : 0) | (th.flames ? DBT_FLAG.altFlames : 0) | DBT_FLAG.capacity;
  b[DBT_OPT.pct] = Math.max(1, Math.min(100, Math.round(o.copyHpPercent)));
  dv.setInt16(DBT_OPT.copyX, l.copyX, true);
  dv.setInt16(DBT_OPT.copyY, l.y, true);
  dv.setInt16(DBT_OPT.origX, l.origX, true);
  dv.setUint16(DBT_OPT.copyHp, Math.min(0x7fff, dbtCopyHp(o.maxHp, o.copyHpPercent)), true);
  dv.setUint16(DBT_OPT.maxHp, Math.min(0xffff, o.maxHp), true);
  dv.setInt16(DBT_OPT.anchorOL, l.anchors.origL, true);
  dv.setInt16(DBT_OPT.anchorOR, l.anchors.origR, true);
  dv.setInt16(DBT_OPT.anchorCL, l.anchors.copyL, true);
  dv.setInt16(DBT_OPT.anchorCR, l.anchors.copyR, true);
  b[DBT_OPT.reserve] = th.reserve;
  b[DBT_OPT.tries] = t.tries;
  b[DBT_OPT.minFree] = t.minFree;
  b[DBT_OPT.hideSub] = t.hideSub;
  b[DBT_OPT.rewardSub] = t.rewardSub;
  b[DBT_OPT.bodyRow] = t.bodyRow;
  b[DBT_OPT.handRow] = t.handRow;
  b[DBT_OPT.bodySteady] = t.bodySteady;
  b[DBT_OPT.handSteady] = t.handSteady;
  b[DBT_OPT.hold] = t.hold;
  b[DBT_OPT.maxHold] = t.maxHold;
  b[DBT_OPT.sync] = l.copyX === l.origX && !mirror ? DBT_SYNC.bob | DBT_SYNC.lockstep | DBT_SYNC.turnLock | DBT_SYNC.ownSeed : 0;
  dv.setUint32(DBT_OPT.update, o.update >>> 0, true);
  dv.setUint32(DBT_OPT.palette, o.palette >>> 0, true);
  b[DBT_OPT.roomKeep] = t.roomKeep;
  b[DBT_OPT.partReserve] = t.partReserve;
  b[DBT_OPT.emberCap] = t.emberCap;
  b[DBT_OPT.emberCull] = t.emberCull;
  b[DBT_OPT.emberBudget] = t.emberBudget;
  b[DBT_OPT.objRules] = t.objRules;
  dv.setUint16(DBT_OPT.objBudget, t.objBudget, true);
  dv.setUint32(DBT_OPT.fistSeed, o.fistSeed >>> 0 || 1, true);
  return b;
}

/** The spoiler line (the one roll: the seed of the copy's fist stream). */
export function dbtSpoiler(o: Pick<DoubleBaloreTogetherOptions, 'copyHpPercent' | 'placement' | 'mirror' | 'throttle' | 'maxHp' | 'spot' | 'fistSeed'>): string {
  const hp = dbtCopyHp(o.maxHp, o.copyHpPercent);
  const l = dbtLayout(o);
  const where =
    o.placement === 'mirrored'
      ? `next to the first from the start, side by side (retired placement; the first at room x ${l.origX}, the second at ${l.copyX}${o.mirror ? ', mirrored' : ''})`
      : o.placement === 'offset'
        ? `next to the first from the start, the first on his spot (retired placement; x ${l.origX}), the second beside him (x ${l.copyX}${o.mirror ? ', mirrored' : ''})`
        : `from the start exactly on top of the first, on his spot (room x ${l.origX}), not mirrored: one face drawn over the other (the eye is the one target both share), two pairs of fists from the same two anchors, each pair on its own timing (the second one's fists choose their strikes from their own random stream, seed 0x${(o.fistSeed >>> 0).toString(16).toUpperCase().padStart(8, '0')}; the two pairs meet only by chance)`;
  const phase = hp <= BALORE.phase2Hp ? 'the second starts in his second phase (1999 HP or less)' : 'each turns to his second phase at 1999 HP or less';
  const th = DBT_THROTTLE[o.throttle] ?? DBT_THROTTLE.off!;
  const room = `${th.flames ? "until the other one's floor flames are gone and " : ''}while fewer than ${th.reserve} room slot${th.reserve === 1 ? ' is' : 's are'} free`;
  const throttle =
    th.reserve > 0
      ? `in the second phase they take turns with their eye beams (test throttle: never two at once; when both are due, the one that has waited longer goes first), and a due beam also waits ${room}, at most ${DBT_TUNING.maxHold} frames from when it is due`
      : "in the second phase each fires his eye beams at his own rate, as in the game, and every eye beam and floor flame spawns (when the room's entity slots run short they take free particle slots; the purely visual embers are thinned while both are up)";
  return (
    `Double Balore (stacked, experimental): a second Balore with ${Math.round(o.copyHpPercent)}% of his HP (${hp} of ${o.maxHp}) fights ${where}; ` +
    `${phase}; ${throttle}; one orb and one soul, after both`
  );
}

export const doubleBaloreTogether: DsModImpl = {
  id: 'doubleBaloreTogether',
  implemented: true,
  apply(api) {
    const p = api.params;
    const b = readBaloreTogether(api.rom);
    let spot = findBaloreSpot(api.rom);
    if (!spot) {
      spot = { ...BALORE.spot, room: '?' };
      api.note(`Double Balore (stacked): no room of this ROM holds Balore's fight record; the two would stand around (${spot.x},${spot.y}) of the room he is met in`);
    }
    const o: DoubleBaloreTogetherOptions = {
      copyHpPercent: Math.max(1, Math.min(100, Math.round(Number(p.copyHpPercent ?? 100)))),
      // the settings normalization maps the retired placements and the retired mirror switch to stacked / off; a
      // direct call (scratch comparison, tests) can still ask for them
      placement: p.placement === 'offset' || p.placement === 'mirrored' ? p.placement : 'stacked',
      mirror: p.mirror === true,
      throttle: typeof p.throttle === 'string' && p.throttle in DBT_THROTTLE ? p.throttle : 'off',
      maxHp: b.hp,
      update: b.update,
      palette: b.palette,
      spot: { x: spot.x, y: spot.y },
      fistSeed: api.rng('fists').next() || 1,
    };
    api.writeAt(MOD, 'dbt_opts', 0, dbtOptionBlock(o));
    // the nineteen BLs (EXPECT checked by the engine) and their six trampolines
    for (const key of DBT_TEMPLATES) api.writeTemplate(MOD, key);
    api.spoiler(dbtSpoiler(o));
  },
};
