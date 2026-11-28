// Mina's heal and Hammer's shop limits (rows 16-19 of docs/re/qol-engine.md §5). State lives in RAM 0x020000B0.

import type { QolPatcher } from '../patcher';
import { blTo } from '../writer';

export function oneMinaHeal(p: QolPatcher): void {
  p.sharedNop();
  p.alloc('code', (a) => {
    p.hook(0x0806615c, a);
    p.seek(a);
    p.emit('oneMinaHeal/0', blTo(0x080213bc));
  });
}

export function disableMinaHeal(p: QolPatcher): void {
  p.alloc('code', (a) => {
    p.hook(0x0800852e, a);
    p.seek(a);
    p.emit('disableMinaHeal/0');
  });
}

export function hammerShopMax1Item(p: QolPatcher): void {
  p.sharedNop();
  p.emitAt(0x080668f4, 'hammerShopMax1Item/0');
  p.emitAt(0x0806690a, 'hammerShopMax1Item/1');
  p.emitAt(0x0806715c, 'hammerShopMax1Item/2');
  p.emitAt(0x08067218, 'hammerShopMax1Item/3');
  p.alloc('code', (a) => {
    p.hook(0x08067506, a);
    p.seek(a);
    p.emit('hammerShopMax1Item/4', blTo(0x080671a4));
  });
  p.alloc('code', (a) => {
    p.hook(0x08067586, a);
    p.seek(a);
    p.emit('hammerShopMax1Item/5', blTo(0x0806711c));
  });
}

export function disableHammerShop(p: QolPatcher): void {
  p.alloc('code', (a) => {
    p.hook(0x08008532, a);
    p.seek(a);
    p.emit('disableHammerShop/0');
  });
}
