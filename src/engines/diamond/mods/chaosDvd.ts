// Spiral DVD Chaos (DiamondSoul list item 1): during the whole Chaos fight the core drifts diagonally and bounces off
// the screen edges like the DVD-player logo, while it fires its attacks (with Fuse's chaos=Spiral: the spiral).
// Design: docs/DIAMONDSOUL-DESIGN.md 3.4 (reading A, the user's decision), docs/re/diamond/chaos.md 3. Module chaosDvd
// (src-asm/diamond/chaosDvd/dvd.asm; slot 0x087B2000, RAM 0x0203F200, frame hook 5). Contract: docs/DIAMONDSOUL.md.
//
// Patch time (here): the option block dvd_opts (speed, start direction rolled per seed from this mod's stream, the
// bounce box, flags) and the spoiler line. Run time (dvd.asm): every phase-2 core in its fight state moves by the
// speed on both axes and reverses an axis at the box edge. Nothing outside the DiamondSoul block is written (the
// frame-hook literal belongs to the core); Fuse's Spiral constants are never touched.
//
// Double Chaos (Fuse chaos=Double, two stacked cores): both cores start in the same frame from the same spot with the
// same direction, so they move together as one double emitter (the order card warns: fusecv expected Double + Spiral
// to be undodgeable). The test switch mirrorDouble gives the second core the mirrored X direction instead.

import type { Bytes } from '../../types';
import type { DsModImpl } from '../api';

const GBA = 0x08000000;

// ------------------------------------------------------------------------------------------------ the Chaos fight
/** Room 11:22 (the core's room); its entity-list pointer is at +0x14 (Fuse's Double Chaos re-points it). */
export const CHAOS_CORE_ROOM = 0x08522bdc;
export const CHAOS_ID = 0x70;
/** `cmp r0,#count-1` of the spike attack (Fuse Spiral: 176) and the u32 angle step literal (Spiral: 0xAAB). */
const SPIKE_COUNT_SITE = 0x080a4662;
const SPIKE_STEP_LITERAL = 0x080a45a4;
/** Fuse's eye-respawn patch sites (eye update); compared with the clean ROM when it is known. */
const EYE_SITES = [0x080a4f2e, 0x080a4f82] as const;

export interface ChaosFightInfo {
  /** Phase-2 cores in the core room's entity list (2 = Fuse Double Chaos). */
  cores: number;
  /** Spikes per spike attack (vanilla 12, Fuse Spiral 177). */
  spikes: number;
  /** Angle step of the spike attack (vanilla 0x1556 = 30 degrees, Spiral 0xAAB = 15 degrees). */
  spikeStep: number;
  /** Fuse's eye respawn is in this ROM (null: unknown, no clean ROM and no Fuse settings). */
  eyesRespawn: boolean | null;
}

function rd16(rom: Bytes, a: number): number {
  const o = a - GBA;
  return rom[o]! | (rom[o + 1]! << 8);
}
function rd32(rom: Bytes, a: number): number {
  const o = a - GBA;
  return (rom[o]! | (rom[o + 1]! << 8) | (rom[o + 2]! << 16) | (rom[o + 3]! << 24)) >>> 0;
}

/** Reads the Chaos fight variant from a ROM (after Fuse): core count, spike pattern, eye respawn. */
export function chaosFightInfo(rom: Bytes, opts: { cleanRom?: Bytes; eyes?: string } = {}): ChaosFightInfo {
  let cores = 0;
  const list = rd32(rom, CHAOS_CORE_ROOM + 0x14);
  if (list >= GBA && list - GBA + 12 <= rom.length) {
    for (let a = list, n = 0; n < 64 && a - GBA + 12 <= rom.length; a += 12, n++) {
      if (rd16(rom, a) === 0x7fff) break;
      const o = a - GBA;
      if (rom[o + 5] === 1 && rom[o + 6] === CHAOS_ID && rd16(rom, a + 8) !== 0 && rd16(rom, a + 10) !== 0) cores++;
    }
  }
  let eyesRespawn: boolean | null = null;
  if (opts.cleanRom) eyesRespawn = EYE_SITES.some((s) => rd32(rom, s) !== rd32(opts.cleanRom!, s));
  else if (opts.eyes !== undefined) eyesRespawn = opts.eyes !== 'Vanilla';
  return { cores, spikes: rom[SPIKE_COUNT_SITE - GBA]! + 1, spikeStep: rd32(rom, SPIKE_STEP_LITERAL), eyesRespawn };
}

/** "Spiral" / "Vanilla" / "custom" spike attack, for spoiler lines. */
export function spikeKind(info: ChaosFightInfo): string {
  if (info.spikes === 177 && info.spikeStep === 0xaab) return "Fuse's Spiral (177 spikes per attack)";
  if (info.spikes === 12 && info.spikeStep === 0x1556) return 'the vanilla 12-spike attack';
  return `a ${info.spikes}-spike attack`;
}

// ------------------------------------------------------------------------------------------------ layout (dvd.asm)
/** Byte offsets of dvd_opts (keep equal to DO_* of dvd.asm). */
export const DVD_OPT = { flags: 0x00, dir: 0x01, speed: 0x04, left: 0x08, top: 0x0a, right: 0x0c, bottom: 0x0e, room: 0x10, size: 0x14 } as const;
export const DVD_FLAG = { on: 0x01, spikesOnly: 0x02, flash: 0x04, mirror: 0x08, test: 0x10 } as const;
/** RAM (DS_RAM_CHAOSDVD = 0x0203F200) as the emulator harness reads it (keep equal to DR_* of dvd.asm). */
export const DVD_RAM = {
  base: 0x0203f200,
  epoch: 0x0203f200,
  flags: 0x0203f201,
  bounces: 0x0203f202,
  entry0: 0x0203f204,
  entry1: 0x0203f20c,
  speed: 0x0203f214,
  moved: 0x0203f218,
  cores: 0x0203f21c,
} as const;

/**
 * Bounce boxes for the core's centre, in screen pixels (= arena pixels: the camera does not scroll in 11:22). The
 * core is a 26-pixel disc. 'screen': the disc touches the left, top and right screen edges; the bottom edge is the
 * floor line Soma stands on (screen y 143), so the core never sinks into it. 'eyes': inside the four eyes
 * (24|216, 40|120), the design's first box.
 */
export const DVD_BOUNDS = {
  screen: { left: 16, top: 16, right: 224, bottom: 128 },
  eyes: { left: 48, top: 40, right: 192, bottom: 120 },
} as const;
export type DvdBounds = keyof typeof DVD_BOUNDS;

/** Start directions, rolled per seed: bit 0 = left, bit 1 = up. */
export const DVD_DIRECTIONS = ['down-right', 'down-left', 'up-right', 'up-left'] as const;

export interface DvdOptions {
  /** 16.16 px per frame on each axis. */
  speed: number;
  /** Index into DVD_DIRECTIONS. */
  dir: number;
  bounds: DvdBounds;
  spikesOnly: boolean;
  flash: boolean;
  mirror: boolean;
  /** Test build: the gym mailbox dvdSpeed overrides the speed. */
  test: boolean;
}

/** 0.01 px/frame (the registry's unit) -> 16.16. */
export const dvdSpeed1616 = (hundredths: number): number => Math.round((Math.max(0, hundredths) * 65536) / 100);

export function dvdOptionBlock(o: DvdOptions): Uint8Array {
  const b = new Uint8Array(DVD_OPT.size);
  const dv = new DataView(b.buffer);
  b[DVD_OPT.flags] =
    DVD_FLAG.on | (o.spikesOnly ? DVD_FLAG.spikesOnly : 0) | (o.flash ? DVD_FLAG.flash : 0) | (o.mirror ? DVD_FLAG.mirror : 0) | (o.test ? DVD_FLAG.test : 0);
  b[DVD_OPT.dir] = o.dir & 3;
  dv.setUint32(DVD_OPT.speed, o.speed >>> 0, true);
  const box = DVD_BOUNDS[o.bounds];
  dv.setUint16(DVD_OPT.left, box.left, true);
  dv.setUint16(DVD_OPT.top, box.top, true);
  dv.setUint16(DVD_OPT.right, box.right, true);
  dv.setUint16(DVD_OPT.bottom, box.bottom, true);
  dv.setUint32(DVD_OPT.room, CHAOS_CORE_ROOM, true);
  return b;
}

const px = (v1616: number) => (v1616 / 65536).toFixed(2);

// ------------------------------------------------------------------------------------------------ the mod
export const chaosDvd: DsModImpl = {
  id: 'chaosDvd',
  implemented: true,
  apply(api) {
    const p = api.params;
    const bounds: DvdBounds = p.bounds === 'eyes' ? 'eyes' : 'screen';
    // the start direction is rolled per seed (always drawn, so a fixed choice never shifts the stream); the 'start'
    // parameter (test option) naming one of DVD_DIRECTIONS fixes it instead
    const rolled = api.rng('direction').int(DVD_DIRECTIONS.length);
    const fixed = DVD_DIRECTIONS.indexOf(String(p.start ?? 'seed') as (typeof DVD_DIRECTIONS)[number]);
    const o: DvdOptions = {
      speed: dvdSpeed1616(Number(p.speed)),
      dir: fixed >= 0 ? fixed : rolled,
      bounds,
      spikesOnly: p.when === 'spikesOnly',
      flash: p.flash === true,
      mirror: p.mirrorDouble === true,
      test: api.testBuild,
    };
    api.writeAt('chaosDvd', 'dvd_opts', 0, dvdOptionBlock(o));

    const info = chaosFightInfo(api.input, { cleanRom: api.ctx.cleanRom, eyes: api.ctx.fuse?.options?.eyes });
    const box = DVD_BOUNDS[bounds];
    const parts = [
      `Chaos: Spiral DVD core: drifts ${px(o.speed)} px/frame on each axis, starting ${DVD_DIRECTIONS[o.dir]} (${fixed >= 0 ? 'fixed' : 'rolled per seed'}), ` +
        `bouncing off ${bounds === 'screen' ? 'the screen edges' : 'a box inside the four eyes'} (core centre x ${box.left}-${box.right}, y ${box.top}-${box.bottom}), ` +
        `${o.spikesOnly ? 'only while it fires spikes' : 'the whole fight'}${o.flash ? ', white flash on each bounce' : ''}; ` +
        `spikes: ${spikeKind(info)}`,
    ];
    if (info.cores >= 2) {
      parts.push(o.mirror ? 'Double Chaos: the second core moves in mirror image (test)' : 'Double Chaos: both cores move together, stacked');
    }
    if (info.eyesRespawn) parts.push('eyes respawn (Fuse)');
    if (o.test) parts.push('test build: the gym mailbox dvdSpeed overrides the speed');
    api.spoiler(parts.join('; '));
    if (info.cores === 0) api.warn('Spiral DVD Chaos: no Chaos core was found in room 11:22 of this ROM; the mod has nothing to move.');
    else if (info.cores < 2 && o.mirror) api.note('Spiral DVD Chaos "mirror image" needs Double Chaos (this ROM has one core).');
  },
};
