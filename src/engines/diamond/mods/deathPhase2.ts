// Death's second form: the parts shared by the three test-build mods deathPhase2Double ("Death phase 2: double"),
// deathPhase2Speed ("Death phase 2: +25% speed") and deathPhase2Sickles ("Death phase 2: sickles"). All are
// EXPERIMENTAL switches with their own dev test presets.
// Research: docs/re/diamond/bosses.md 6.1. Module deathPhase2 (src-asm/diamond/deathPhase2/death_phase2.asm; slot
// 0x087C6000, RAM 0x0203F700, frame hook 13, spawn record uid 0x3E at 0x0203F2B8, no vanilla site). Our own code.
// Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
// The mods share one option block (dp_opts) and write disjoint bytes of it: the double writes byte 0 and bytes
// 2..0x0B, the speed byte 1 and bytes 0x0C..0x0D, the sickles byte 0x0E (and the sickle tiles at the slot's +0x1000),
// so they combine in any order (all on = two Deaths, both faster, each with his sickles).

import type { Bytes } from '../../types';
import { DiamondError } from '../errors';

const GBA = 0x08000000;

/** Byte offsets of dp_opts (keep equal to DPO_* of death_phase2.asm). */
export const DP_OPT = {
  double: 0x00,
  pattern: 0x01,
  pct: 0x02,
  margin: 0x03,
  copyHp: 0x04,
  dx: 0x06,
  tries: 0x08,
  retry: 0x09,
  hp: 0x0a,
  percent: 0x0c,
  spread: 0x0d,
  skMask: 0x0e,
  size: 0x10,
} as const;
/** The module's RAM block (DPR_* of death_phase2.asm), for the emulator scripts and tests. */
export const DP_RAM = {
  base: 0x0203f700,
  state: 0x00,
  status: 0x01,
  tries: 0x02,
  delay: 0x03,
  copy: 0x04,
  orig: 0x08,
  held: 0x0c,
  passed: 0x0d,
  fights: 0x0e,
  robes: 0x0f,
  lastPass: 0x10,
  curFix: 0x14,
  side: 0x15,
  xBody: 0x16,
  xPart: 0x18,
  xTotal: 0x1c,
  xFrames: 0x20,
  spawnFrame: 0x24,
  size: 0x40,
} as const;
/** The sickles' RAM (DPR_SK + DPK_* of death_phase2.asm, header "SICKLES"). */
export const DP_SK_RAM = { base: 0x0203f73c, count: 0x00, slot: 0x01, status: 0x02, made: 0x03 } as const;
/** DPSK_* (DP_SK_RAM.status). */
export const DP_SK_STATUS = ['none', 'tiles loaded, sickles coming', 'no free OBJ slot for the tiles', 'a sickle was refused'] as const;
/**
 * The page multiplexer's RAM (DPR_MUX + DPM_* of death_phase2.asm, header "GRAPHICS"; 2026-10-20, review finding
 * DP2-DOUBLE-PAGED-GFX): while the double runs, both Death bodies and their dash afterimages draw through dp_draw,
 * which picks once per frame the page the swap sub-slot of his paged graphics holds and skips a sprite whose frame
 * needs another page (the two take turns in those frames). `off` is the emulator scripts' A/B switch.
 */
export const DP_MUX = {
  base: 0x0203f728,
  frame: 0x00,
  page: 0x04,
  vslot: 0x05,
  turn: 0x06,
  off: 0x07,
  conflicts: 0x08,
  hidden: 0x0a,
  loads: 0x0c,
  wraps: 0x0e,
  both: 0x10,
  dash: 0x12,
} as const;
/** Death's paged graphics (gfx entry: type 2, 4 pages of 8 KiB, 2 resident; sub-slot 1 swaps pages 1-3). */
export const DEATH_GFX = { entry: 0x08119498, swapSub: 1, drawSprite: 0x0803b9d1, afterimage: 0x08045749 } as const;
/** DPS_* (DP_RAM.state). */
export const DP_STATES = ['idle', 'wait', 'out', 'done', 'failed'] as const;
/** DPST_* (DP_RAM.status). */
export const DP_STATUS = ['none', 'fight started', 'second Death spawned', 'spawn refused, retrying', 'gave up', 'second Death gone'] as const;
export const DP_SPAWN_UID = 0x3e;
export const DP_SPAWN_RECORD = 0x0203f2b8;

/** Fixed tuning of the double (not registry parameters): distance from the first, screen margin, retries. */
export const DP_TUNING = { dx: 96, margin: 24, tries: 3, retryFrames: 20 } as const;

/**
 * Death in the vanilla ROM (docs/re/diamond/bosses.md 6.1, checked against the clean ROM and in the emulator): his
 * body entity runs the whole fight (state 1 first form, 2 the transformation, 3..6 the second form, 7 his death);
 * his create makes the overlay and the first-form body, the transformation the two scythe ends, his death the
 * reward sphere that calls SpawnSoulForBoss / Create_BossOrb. `literals`: where his code holds each update pointer.
 */
export const DEATH = {
  id: 0x6b,
  flagBit: 1,
  create: 0x080bf2e9,
  update: 0x080bf5fd,
  robe: 0x080bd359,
  scythe: 0x080bc82d,
  overlay: 0x080bc299,
  sphere: 0x080bdfc5,
  sickle: 0x080bdaf1,
  /** The literal his create stores as his HP (the second form's: 2444 in the game). */
  hpLiteral: 0x080bf49c,
  /** The HP his first-form body sets for itself (`movs r0,#250; lsls r0,#3` = 2000 at 0x080BD3F6; not read). */
  firstFormHp: 2000,
  literals: { robe: 0x080bf4a0, overlay: 0x080bf3b0, scythe: 0x080beacc, sphere: 0x080bf29c },
  states: { intro: 0, first: 1, transform: 2, fightFirst: 3, fightLast: 6, dying: 7 },
} as const;
export const ENEMY_TABLE = 0x080e9644;
export const ENEMY_RECORD = 0x24;
/** Update pointers of the orb and the soul (particle slots), for the emulator scripts. */
export const REWARD_UPDATES = { orb: 0x080d6b0d, soul: 0x080446d5 } as const;

/** k-of-8 frame masks (bit p = frame phase p gets an extra update), spread evenly; [k] for k = 0..8 (as the speed module). */
export const DP_PATTERNS = [0x00, 0x01, 0x11, 0x25, 0x55, 0x5b, 0x77, 0x7f, 0xff] as const;
export const DP_SPEED_PERCENTS = ['25', '50', '75', '100'] as const;
/**
 * The second Death's frame phase offset for a mask: half the spacing of its active frames, so the two Deaths' extra
 * updates fall on different frames (+25 %: the first on phases 0 / 4, the second on 2 / 6); measured in the emulator
 * on the same phases, two Deaths at +25 % lagged in 11 % of the frames.
 */
export function dpSpread(pattern: number): number {
  let k = 0;
  for (let x = pattern & 0xff; x; x &= x - 1) k++;
  return k > 0 && k <= 4 ? Math.max(1, Math.round(4 / k)) : 1;
}

/** The frame mask for a speed-up in percent (+25 % = 2 of 8 frames = 10 updates per 8 frames). */
export function dpPattern(percent: number): number {
  const k = Math.max(1, Math.min(8, Math.round((percent * 8) / 100)));
  return DP_PATTERNS[k]!;
}

const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
const rd32 = (rom: Bytes, a: number) => (rd16(rom, a) | (rd16(rom, a + 2) << 16)) >>> 0;

/**
 * Death in a ROM: refuses a ROM where his code no longer is the one this module was made for (another tool or an
 * IPS patch changed his enemy entry or one of the update pointers his code uses), and reads the second form's HP from
 * his create (Fuse's stat randomizer changes only the enemy table's HP, which his create overwrites; neither Fuse nor
 * the QoL writes his code).
 */
export function readDeath(rom: Bytes, mod: string, title: string): { secondFormHp: number; tableHp: number } {
  const e = ENEMY_TABLE + DEATH.id * ENEMY_RECORD;
  const fail = (what: string, at: number): never => {
    throw new DiamondError('MOD_PRECHECK', `${title}: Death (enemy 0x6B) is not the one this mod was made for (${what}); an IPS patch or another tool changed him.`, mod, at);
  };
  if (e + ENEMY_RECORD - GBA > rom.length || DEATH.hpLiteral + 4 - GBA > rom.length) fail('the ROM is too small', e);
  if (rd32(rom, e) !== DEATH.create || rd32(rom, e + 4) !== DEATH.update) fail('his create / update functions', e);
  for (const [k, at] of Object.entries(DEATH.literals) as [keyof typeof DEATH.literals, number][]) {
    if (rd32(rom, at) !== DEATH[k]) fail(`the ${k} pointer of his code`, at);
  }
  const hp = rd32(rom, DEATH.hpLiteral);
  if (hp < 1 || hp > 0x7fff) fail('his second-form HP', DEATH.hpLiteral);
  return { secondFormHp: hp, tableHp: rd16(rom, e + 0x0c) };
}

/**
 * The sickles of his second form (deathPhase2Sickles; docs/re/diamond/bosses.md 6.2): his first form's sickle (update
 * 0x080BDAF1, made at 0x080BE944; its create loads his graphics 0x08119498 and his sprite 0x08249C48) runs animation 16,
 * frames 89..94, whose parts all lie on swap page 1 in its first 4 tile rows. The module gives them a 1-slot type-0
 * graphics entry of their own at the module slot's +0x1000: these bytes.
 */
export const DP_SICKLE = {
  update: 0x080bdaf1,
  /** where his first form's code holds the sickle's update pointer, and the sickle's create its graphics / sprite */
  literals: { spawn: 0x080be980, gfx: 0x080bdc80, sprite: 0x080bdc88 },
  gfx: 0x08119498,
  sprite: 0x08249c48,
  frames: [89, 94] as const,
  /** offset of the graphics entry in the module slot (DP_SK_GFX of death_phase2.asm) */
  entryOffset: 0x1000,
  /** one OBJ slot: 4 tile rows of 16 tiles (512 bytes per row) */
  dataBytes: 0x800,
} as const;

/**
 * The sickle tiles' graphics entry for a ROM: header 00 04 10 04 (type 0 raw, one OBJ slot) + the first 0x800 bytes of
 * the data of page 1 of his graphics. Refuses a ROM where his graphics, the sickle's code or its frames are not the ones
 * this mod was made for (the parts must lie on page 1 inside its first 4 tile rows and 16 tile columns).
 */
export function dpSickleGfx(rom: Bytes, mod: string, title: string): Uint8Array {
  const fail = (what: string, at: number): never => {
    throw new DiamondError('MOD_PRECHECK', `${title}: Death's sickle is not the one this mod was made for (${what}); an IPS patch or another tool changed it.`, mod, at);
  };
  const L = DP_SICKLE.literals;
  if (rd32(rom, L.spawn) !== DP_SICKLE.update) fail('the update pointer his first form spawns', L.spawn);
  if (rd32(rom, L.gfx) !== DP_SICKLE.gfx) fail('the graphics its create loads', L.gfx);
  if (rd32(rom, L.sprite) !== DP_SICKLE.sprite) fail('the sprite its create loads', L.sprite);
  const g = DP_SICKLE.gfx - GBA;
  if (rom[g] !== 2 || rom[g + 2] !== 4) fail('his graphics are no longer paged by 4 OBJ slots', DP_SICKLE.gfx);
  const page1 = rd32(rom, DP_SICKLE.gfx + 8);
  if (page1 < GBA || page1 + 4 + DP_SICKLE.dataBytes - GBA > rom.length) fail('the page 1 pointer', DP_SICKLE.gfx + 8);
  const p = page1 - GBA;
  if (rom[p] !== 0 || rom[p + 3] !== 0x10) fail('page 1 is not a raw 4-slot block', page1);
  const frames = rd16(rom, DP_SICKLE.sprite);
  const table = rd32(rom, DP_SICKLE.sprite + 4);
  if (frames <= DP_SICKLE.frames[1]) fail('the sprite has too few frames', DP_SICKLE.sprite);
  for (let f = DP_SICKLE.frames[0]; f <= DP_SICKLE.frames[1]; f++) {
    const fr = table + f * 16;
    const parts = rom[fr + 5 - GBA]!;
    const pp = rd32(rom, fr + 12);
    for (let k = 0; k < parts; k++) {
      const a = pp + k * 12 - GBA;
      const gx = rom[a + 4]!, gy = rom[a + 5]!, w = rom[a + 6]!, h = rom[a + 7]!, page = rom[a + 9]!;
      if (page !== 1 || gx + w > 128 || gy + h > 32) fail(`frame ${f} part ${k} is not in page 1's first 4 tile rows`, pp + k * 12);
    }
  }
  const out = new Uint8Array(4 + DP_SICKLE.dataBytes);
  out.set([0x00, rom[p + 1]!, rom[p + 2]!, 0x04]);
  out.set(rom.subarray(p + 4, p + 4 + DP_SICKLE.dataBytes), 4);
  return out;
}
