// Save-related features: save heal once per area, press down to save, softcore mode, HoD quicksave
// (rows 10, 20, 21, 22 of docs/re/qol-engine.md §5).

import type { QolPatcher } from '../patcher';
import { blTo } from '../writer';

export function saveHealOncePerArea(p: QolPatcher): void {
  p.sharedNop();
  let areaBit = 0;
  p.alloc('code', (a) => {
    areaBit = a;
    p.seek(a);
    p.emit('saveHealOncePerArea/0');
  });
  p.alloc('code', (a) => {
    p.hook(0x0805498c, a);
    p.seek(a);
    p.emit('saveHealOncePerArea/1', blTo(areaBit), blTo(0x080213bc));
  });
  let clear = 0;
  p.alloc('code', (a) => {
    clear = a;
    p.seek(a);
    p.emit('saveHealOncePerArea/2');
  });
  p.alloc('code', (a) => {
    p.hook(0x0800021c, a);
    p.seek(a);
    p.emit('saveHealOncePerArea/3', blTo(0x080008b0), blTo(areaBit), blTo(clear));
  });
}

export function pressDownToSave(p: QolPatcher): void {
  p.emitAt(0x0805490e, 'pressDownToSave/0');
  p.alloc('code', (a) => {
    p.hook(0x0805491a, a);
    p.seek(a);
    p.emit('pressDownToSave/1');
  });
  p.alloc('code', (a) => {
    p.emitAt(0x08054932, 'pressDownToSave/2');
    p.hook(0x08054928, a);
    p.seek(a);
    p.emit('pressDownToSave/3', blTo(0x08068ad4));
  });
  p.alloc('code', (a) => {
    p.hook(0x08054988, a);
    p.seek(a);
    p.emit('pressDownToSave/4', blTo(0x08054280));
  });
}

export function softcoreMode(p: QolPatcher): void {
  let n = 0, r = 0, x = 0, o = 0; // helper routines, named as in the original
  p.alloc('code', (a) => {
    n = a;
    p.seek(a);
    p.emit('softcoreMode/0');
  });
  p.alloc('code', (a) => {
    r = a;
    p.seek(a);
    p.emit('softcoreMode/1', blTo(n));
  });
  p.alloc('code', (a) => {
    x = a;
    p.seek(a);
    p.emit('softcoreMode/2');
  });
  p.alloc('code', (a) => {
    o = a;
    p.seek(a);
    p.emit('softcoreMode/3');
  });
  p.alloc('code', (a) => {
    p.hook(0x080108be, a);
    p.seek(a);
    p.emit('softcoreMode/4', blTo(0x08013620));
  });
  p.alloc('code', (a) => {
    p.hook(0x0800ec34, a);
    // zero-fill up to 0x0800EC42 (five NOPs after the BL)
    p.write(new Uint8Array(0x0800ec42 - p.pos()));
    p.seek(a);
    p.emit('softcoreMode/5');
  });
  p.alloc('code', (a) => {
    p.hook(0x080685d0, a); // between Fuse's two "drop each slot once" writes (§14)
    p.seek(a);
    p.emit('softcoreMode/6', blTo(r), blTo(0x08044054));
  });
  p.alloc('code', (a) => {
    p.hook(0x08007642, a);
    p.seek(a);
    p.emit('softcoreMode/7', blTo(n), blTo(x));
  });
  p.alloc('code', (a) => {
    p.hook(0x0804b842, a);
    p.seek(a);
    p.emit('softcoreMode/8', blTo(r));
  });
  p.alloc('code', (a) => {
    p.hook(0x08044532, a);
    p.seek(a);
    p.emit('softcoreMode/9', blTo(r), blTo(o), blTo(x));
  });
  let t0 = 0, t1 = 0, t2 = 0;
  p.alloc('code', (a) => {
    t0 = a;
    p.seek(a);
    p.emit('softcoreMode/10', blTo(r));
  });
  p.alloc('code', (a) => {
    t1 = a;
    p.seek(a);
    p.emit('softcoreMode/11', blTo(r));
  });
  p.alloc('code', (a) => {
    t2 = a;
    p.seek(a);
    p.emit('softcoreMode/12', blTo(r));
  });
  p.alloc('code', (a) => {
    p.hook(0x0804b29e, a);
    p.seek(a);
    p.emit('softcoreMode/13', blTo(0x0804ad9c), blTo(t0), blTo(t1), blTo(t2));
  });
}

export function harmonyOfDissonanceQuicksave(p: QolPatcher): void {
  p.alloc('code', (a) => {
    p.hook(0x0804be6c, a);
    p.seek(a);
    p.emit('harmonyOfDissonanceQuicksave/0', blTo(0x08013620), blTo(0x08013620));
  });
}
