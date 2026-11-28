// In-game tracker (row 12 of docs/re/qol-engine.md §5): boss letters, greyed-out used save rooms, Mina/Hammer state.

import type { QolPatcher } from '../patcher';
import { blTo, u32 } from '../writer';

export function ingameTracker(p: QolPatcher): void {
  const { flagChecks, saveRoomLists } = p.v.tracker;
  p.emitAt(0x080f8efe, 'ingameTracker/0'); // one letter per tracked boss

  let bossMasks = 0;
  p.alloc('data', (a) => {
    bossMasks = a;
    p.seek(a);
    p.emit('ingameTracker/1');
  });
  p.alloc('code', (a) => {
    p.hook(0x08041348, a);
    p.seek(a);
    p.emit('ingameTracker/2', blTo(0x08040c60), u32(bossMasks));
  });

  let rooms = 0;
  p.alloc('data', (a) => {
    rooms = a;
    p.emitAt(0x081183ee, 'ingameTracker/3'); // map colours (INFERRED)
    p.emitAt(0x081183d8, 'ingameTracker/4');
    p.seek(rooms);
    p.emit('ingameTracker/5'); // 32-byte per-area header, 0xFF = no list
    // Each list: [count, low halfword of each room address...]; its offset goes into header[slot].
    for (const { slot, rooms: list } of saveRoomLists) {
      const entry = new Uint8Array(1 + list.length * 2);
      entry[0] = list.length;
      list.forEach((addr, i) => entry.set(u32(parseInt(addr, 16)).subarray(0, 2), 1 + 2 * i));
      const offset = p.pos() - rooms;
      p.write(entry);
      const after = p.pos();
      p.seek(rooms + slot);
      p.write(new Uint8Array([offset & 255]));
      p.seek(after);
    }
  });

  let slot = 0;
  p.alloc('code', (a) => {
    p.hook(0x08010c96, a);
    p.seek(a);
    p.emit('ingameTracker/6', u32(rooms));
    slot = p.pos();
    p.emit('ingameTracker/7'); // starts with a placeholder word, replaced by a BL below
  });
  p.alloc('code', (a) => {
    p.hook(slot, a);
    p.seek(a);
    p.emit('ingameTracker/8');
  });

  let flags = 0;
  p.alloc('data', (a) => {
    flags = a;
    p.seek(a);
    for (const [index, mask] of flagChecks) {
      p.write(u32(index).subarray(0, 2));
      p.write(new Uint8Array([mask]));
    }
  });
  p.alloc('code', (a) => {
    p.hook(0x08008540, a);
    p.seek(a);
    p.emit('ingameTracker/9', u32(flags));
  });
}
