// Auto-consume duplicates and the Skull Key -> Weapon Box swap (rows 11 and 13 of docs/re/qol-engine.md §5).

import type { QolPatcher } from '../patcher';
import { QOL_WEAPONS } from '../enums';
import { blTo, u32 } from '../writer';

export function autoConsumeDuplicatePickups(p: QolPatcher): void {
  p.alloc('code', (a) => {
    p.hook(0x0804432a, a);
    p.seek(a);
    p.emit('autoConsumeDuplicatePickups/0', blTo(0x0804b36c));
  });
}

/**
 * skullKeyToRandomWeapon. Three code variants (docs/re/qol-engine.md §11): no weapon-ban table; reroll banned ids
 * from the table; or "no reroll possible" when the byte at the table address is >= the weapon count. Without a
 * table the original reads `null & ~0x08000000` = rom[0] (a header byte), and that byte decides.
 */
export function skullKeyToRandomWeapon(p: QolPatcher): void {
  p.emitAt(0x080f2c9a, 'skullKeyToRandomWeapon/0'); // item name
  p.emitAt(0x080f3f02, 'skullKeyToRandomWeapon/1'); // description
  p.emitAt(0x081c6a44, 'skullKeyToRandomWeapon/2'); // icon tiles
  p.emitAt(0x081c6c44, 'skullKeyToRandomWeapon/3');

  let reroll = p.weaponBansAddr !== null;
  let noRerollPossible = false;
  // A read past the end of the ROM yields undefined in the original, which is never >= 59.
  const countByte: number | undefined = p.bytes[(p.weaponBansAddr ?? 0) & -134217729];
  if (countByte !== undefined && countByte >= QOL_WEAPONS.length) {
    reroll = false;
    noRerollPossible = true;
  }

  let pick = 0;
  p.alloc('code', (a) => {
    pick = a;
    p.seek(a);
    p.emit('skullKeyToRandomWeapon/4', blTo(0x08000a90));
    if (reroll) p.emit('skullKeyToRandomWeapon/5', u32(p.weaponBansAddr!));
    p.emit('skullKeyToRandomWeapon/6');
  });
  p.alloc('code', (a) => {
    p.hook(0x0804b48c, a);
    p.seek(a);
    p.emit('skullKeyToRandomWeapon/7');
    if (noRerollPossible) {
      p.emit('skullKeyToRandomWeapon/8');
      return;
    }
    p.emit('skullKeyToRandomWeapon/9', blTo(pick), blTo(0x0804b26c));
  });
}
