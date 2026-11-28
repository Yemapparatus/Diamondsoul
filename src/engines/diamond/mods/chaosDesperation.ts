// Desperation snake (DiamondSoul list item 2): once the Chaos core falls below the threshold (default 500 of its
// fixed 3000 HP) another bone snake joins the fight. fusecv's idea; our own code, which only calls the game's own
// BoneDragonCreate. Design: docs/DIAMONDSOUL-DESIGN.md 3.3, docs/re/diamond/chaos.md 4. Module chaosDesperation
// (src-asm/diamond/chaosDesperation/desperation.asm; slot 0x087B2800, RAM 0x0203F220, frame hook 8; v2 only: the heap
// call 0x080A57F4 and the trampoline 0x081075B0, RAM block 0x0203F400). Contract: docs/DIAMONDSOUL.md.
//
// Patch time (here): the option block desp_opts (heads wanted, threshold, cue sound, spawn gap), the v2 site and
// trampoline when doubleChaos = staticBuffer, and the spoiler line. Run time (desperation.asm): the stateless head
// count + all-or-nothing resource check + BoneDragonCreate. Nothing is rolled: the mod has no random part.
//
// Double Chaos (Fuse chaos=Double): two cores and two snakes leave 127 free words in the game's 512-word work heap,
// and a snake needs 182, so v1 ('none', the default) never spawns there; the spoiler says so ("Not in effect"). The
// test option staticBuffer (v2) lends the snake a reserved 720-byte RAM block when the heap is full: one extra snake
// for both cores together (or a second extra snake in a single-core fight).

import type { DsModImpl } from '../api';
import { CHAOS_CORE_ROOM, chaosFightInfo } from './chaosDvd';

// ------------------------------------------------------------------------------------------------ layout (desperation.asm)
/** Byte offsets of desp_opts (keep equal to DP_* of desperation.asm). */
export const DESP_OPT = { flags: 0x00, heads: 0x01, threshold: 0x02, sound: 0x04, gap: 0x06, dx: 0x08, dy: 0x0a, room: 0x0c, size: 0x10 } as const;
export const DESP_FLAG = { on: 0x01, staticBuffer: 0x02 } as const;
/** RAM (DS_RAM_CHAOSDESPERATION = 0x0203F220, v2 block 0x0203F400) as the emulator harness reads it (DR_* of desperation.asm). */
export const DESP_RAM = {
  base: 0x0203f220,
  epoch: 0x0203f220,
  last: 0x0203f221,
  spawns: 0x0203f222,
  armed: 0x0203f223,
  lastFrame: 0x0203f224,
  heapMax: 0x0203f228,
  freeMatrices: 0x0203f22a,
  freeParticles: 0x0203f22b,
  freeRoomSlots: 0x0203f22c,
  heads: 0x0203f22d,
  staticUses: 0x0203f22e,
  core: 0x0203f230,
  hp: 0x0203f234,
  staticBlock: 0x0203f400,
} as const;
/** DR_LAST values. */
export const DESP_RESULT = ['nothing to do', 'spawned', 'no particle slot', 'no room slots', 'no heap block', 'no affine matrices', 'waiting for the gap'] as const;

/** The cue: the bone snake's own cry (BoneDragonUpdate plays 0x77 when a snake starts its attack, 0x080A614A). */
export const DESP_CUE_SOUND = 0x77;
/** Frames between two extra snakes of one fight (they would otherwise start on top of each other). */
export const DESP_SPAWN_GAP = 120;
/** Heap words: the game's work heap holds 511 free words; the core takes 11 and each snake 181 (a new one needs 182 free). */
export const DESP_HEAP = { total: 511, core: 11, snake: 181, need: 182 } as const;

export interface DespOptions {
  threshold: number;
  extraSnakes: number;
  sound: number;
  staticBuffer: boolean;
}

export function despOptionBlock(o: DespOptions): Uint8Array {
  const b = new Uint8Array(DESP_OPT.size);
  const dv = new DataView(b.buffer);
  b[DESP_OPT.flags] = DESP_FLAG.on | (o.staticBuffer ? DESP_FLAG.staticBuffer : 0);
  b[DESP_OPT.heads] = 1 + Math.max(1, Math.min(2, o.extraSnakes));
  dv.setUint16(DESP_OPT.threshold, Math.max(1, Math.min(3000, o.threshold)), true);
  dv.setUint16(DESP_OPT.sound, o.sound & 0xffff, true);
  dv.setUint16(DESP_OPT.gap, DESP_SPAWN_GAP, true);
  dv.setInt16(DESP_OPT.dx, 0, true);
  dv.setInt16(DESP_OPT.dy, 0, true);
  dv.setUint32(DESP_OPT.room, CHAOS_CORE_ROOM, true);
  return b;
}

/** Free heap words before a desperation snake, for a fight with `cores` cores (each with its vanilla snake). */
export const despHeapFree = (cores: number, extraSnakesAlready = 0): number =>
  DESP_HEAP.total - cores * (DESP_HEAP.core + DESP_HEAP.snake) - extraSnakesAlready * DESP_HEAP.snake;

// ------------------------------------------------------------------------------------------------ the mod
export const chaosDesperation: DsModImpl = {
  id: 'chaosDesperation',
  implemented: true,
  apply(api) {
    const p = api.params;
    const o: DespOptions = {
      threshold: Number(p.threshold),
      extraSnakes: Number(p.extraSnakes),
      sound: p.cue === false ? 0 : DESP_CUE_SOUND,
      staticBuffer: p.doubleChaos === 'staticBuffer',
    };
    api.writeAt('chaosDesperation', 'desp_opts', 0, despOptionBlock(o));
    if (o.staticBuffer) {
      // v2: BoneDragonCreate's heap call -> trampoline -> desp_heap_alloc (EXPECT checked by the engine)
      api.writeTemplate('chaosDesperation', 'desp_heapcall');
      api.writeTemplate('chaosDesperation', 'desp_tramp');
    }

    const info = chaosFightInfo(api.input);
    const extra = Math.max(1, Math.min(2, o.extraSnakes));
    api.spoiler(
      `Chaos: desperation snake: below ${o.threshold} core HP (of 3000) ${extra === 1 ? '1 extra bone snake joins' : `2 extra bone snakes join, ${DESP_SPAWN_GAP} frames apart`}` +
        `${o.sound ? ' with a sound cue' : ', no sound cue'}; it dies with the core` +
        (o.staticBuffer ? '; reserved memory block for a snake the game has no room for (test)' : ''),
    );
    if (info.cores === 0) api.warn('Desperation snake: no Chaos core was found in room 11:22 of this ROM; the mod has nothing to do.');
    if (!o.staticBuffer) {
      if (info.cores >= 2) {
        api.note(
          `desperation snake with Double Chaos (two cores and their snakes leave ${despHeapFree(2)} words of the game's work memory, a snake needs ${DESP_HEAP.need}; ` +
            'the test option "reserved memory block" would lend it one)',
        );
      } else if (extra === 2) {
        api.note(
          `the second extra desperation snake (after the first, ${despHeapFree(1, 1)} words of the game's work memory are left, a snake needs ${DESP_HEAP.need}; ` +
            'only one extra snake appears)',
        );
      }
    } else if (info.cores >= 2 && extra === 2) {
      api.note('a second extra desperation snake with Double Chaos (the reserved block holds one snake)');
    }
  },
};
