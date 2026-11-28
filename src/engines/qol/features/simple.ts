// Small features: starting stats, Mute BGM, suspend without saving, reveal bestiary, disable equipping.
// Rows 1, 3, 4, 8, 14 of docs/re/qol-engine.md §5.

import type { QolPatcher } from '../patcher';
import { u16, u32 } from '../writer';

/** setStartingStat: 18-byte copy loop at 0x08033DB8 reading 6 x u16 from a data block. */
export function setStartingStat(p: QolPatcher, words: readonly number[]): void {
  if (p.startingStatsAddr === null) {
    p.alloc('data', (a) => {
      p.startingStatsAddr = a;
      p.seek(a);
      p.emit('setStartingStat/0');
    });
    p.emitAt(0x08033db8, 'setStartingStat/1');
    p.seek(0x08033dd0);
    p.write(u32(p.startingStatsAddr!));
  }
  p.seek(p.startingStatsAddr!);
  for (const w of words) p.write(u16(w));
}

/** muteBGM: every BGM entry of the song table points to the silent song header. */
export function muteBGM(p: QolPatcher): void {
  const base = p.sound('BASE_ADDRESS');
  const size = p.sound('ENTRY_SIZE');
  for (let i = p.sound('BGM_START_INDEX'); i <= p.sound('BGM_END_INDEX'); i++) {
    p.seek(base + size * i);
    p.write(u32(p.soundPointer('NULL')));
  }
}

export function noSaveRequirementSuspend(p: QolPatcher): void {
  p.emitAt(0x0804bd90, 'noSaveRequirementSuspend/0');
}

export function completeBestiary(p: QolPatcher): void {
  p.emitAt(0x0804d41c, 'completeBestiary/0');
  p.emitAt(0x0804d754, 'completeBestiary/1');
}

export function disableEquipping(p: QolPatcher): void {
  p.emitAt(0x0804b020, 'disableEquipping/0');
}
