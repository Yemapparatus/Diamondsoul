// Dawn of Sorrow style Doppelganger: two soul sets swapped with SELECT (row 5 of docs/re/qol-engine.md §5).
// Local names (h1, a1, S1, ...) follow the original's allocation variables so the two can be compared side by side.

import type { QolPatcher } from '../patcher';
import { blTo, u32 } from '../writer';

const SOUL_SET_STRUCT = 0x0200032d; // RAM

export function dawnOfSorrowDoppelganger(p: QolPatcher): void {
  p.doppelgangerIsOn = true;
  p.soulSetStructAddr = SOUL_SET_STRUCT;
  const n = u32(SOUL_SET_STRUCT);
  // Two halfword stores 8 bytes into these records (docs/re/qol-engine.md §6: 0x080E5D6C, 0x08266798 = 1F 00).
  for (const rec of [0xe5d64, 0x266790]) {
    p.bytes[rec + 8] = 31;
    p.bytes[rec + 9] = 0;
  }

  // Six 64-byte tiles: soul-set indicator graphics.
  let m = 0, F = 0, U = 0, Q = 0, S = 0, $ = 0;
  p.alloc('data', (a) => {
    m = a;
    p.seek(m);
    p.emit('dawnOfSorrowDoppelganger/0');
    F = p.pos();
    p.emit('dawnOfSorrowDoppelganger/1');
    U = p.pos();
    p.emit('dawnOfSorrowDoppelganger/2');
    Q = p.pos();
    p.emit('dawnOfSorrowDoppelganger/3');
    S = p.pos();
    p.emit('dawnOfSorrowDoppelganger/4');
    $ = p.pos();
    p.emit('dawnOfSorrowDoppelganger/5');
  });
  let help = 0;
  p.alloc('data', (a) => {
    help = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/6');
  });
  p.seek(0x085078c0);
  p.write(u32(help));

  let B1 = 0;
  p.alloc('code', (a) => {
    B1 = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/7');
  });
  let h1 = 0;
  p.alloc('code', (a) => {
    h1 = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/8', n, u32(m), u32(F), blTo(B1));
  });
  p.alloc('code', (a) => {
    p.hook(0x080494ec, a);
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/9', n, blTo(B1), blTo(B1), u32(U), u32(S), u32(Q), u32($));
  });
  let a1 = 0;
  p.alloc('code', (a) => {
    a1 = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/10', n, blTo(0x080321c4), blTo(0x08031fc4), blTo(h1));
  });
  p.alloc('code', (a) => {
    p.hook(0x08000256, a);
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/11', blTo(a1));
  });
  let S1 = 0;
  p.alloc('code', (a) => {
    S1 = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/12', n);
  });
  let V1 = 0;
  p.alloc('code', (a) => {
    V1 = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/13', n);
  });
  p.alloc('code', (a) => {
    p.hook(0x0805d01c, a);
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/14', blTo(V1));
  });
  p.alloc('code', (a) => {
    p.hook(0x08049a88, a);
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/15', blTo(V1));
  });
  let y1 = 0;
  p.alloc('code', (a) => {
    y1 = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/16');
  });
  p.alloc('code', (a) => {
    p.hook(0x0804773e, a);
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/17', blTo(y1), blTo(y1));
  });
  let v1 = 0;
  p.alloc('code', (a) => {
    v1 = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/18', blTo(0x0804679c), blTo(0x080466c8));
  });
  p.alloc('code', (a) => {
    p.emitAt(0x08048f6e, 'dawnOfSorrowDoppelganger/19');
    p.hook(0x08048f86, a);
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/20', blTo(0x08021fa4), blTo(0x08021c44), blTo(S1), blTo(a1), blTo(0x080493e8), blTo(v1));
  });
  let tA = 0;
  p.alloc('code', (a) => {
    tA = a;
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/21');
  });
  p.alloc('code', (a) => {
    p.hook(0x080008e0, a);
    p.seek(a);
    p.emit('dawnOfSorrowDoppelganger/22', blTo(tA), blTo(S1));
  });
}
