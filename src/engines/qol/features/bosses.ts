// Gear reset on boss kill and "All bosses" (rows 9 and 15 of docs/re/qol-engine.md §5).

import type { QolPatcher } from '../patcher';
import { blTo } from '../writer';

const EQUIP_ITEM = 0x0804b26c; // vanilla routine (INFERRED: equips one item); also called by auto-equip and Weapon Box

/** resetEquipmentOnBossKill. The 0x080D7078 hook sits 8 bytes below Fuse's BossLevels stub (§13). */
export function resetEquipmentOnBossKill(p: QolPatcher): void {
  let reset = 0;
  p.alloc('code', (a) => {
    reset = a;
    p.seek(a);
    p.emit('resetEquipmentOnBossKill/0', blTo(EQUIP_ITEM), blTo(EQUIP_ITEM), blTo(EQUIP_ITEM));
  });
  p.alloc('code', (a) => {
    p.hook(0x080d7078, a);
    p.seek(a);
    p.emit('resetEquipmentOnBossKill/1', blTo(reset));
  });
  p.alloc('code', (a) => {
    p.emitAt(0x0806e256, 'resetEquipmentOnBossKill/2', blTo(a)); // BL + three NOPs
    p.seek(a);
    p.emit('resetEquipmentOnBossKill/3', blTo(reset));
  });
}

/** requireKillingAllPreGrahamBosses: Graham's door check plus the Skula entity edit at 0x085211E1. */
export function requireKillingAllPreGrahamBosses(p: QolPatcher): void {
  p.alloc('code', (a) => {
    p.hook(0x0800f30e, a);
    p.seek(a);
    p.emit('requireKillingAllPreGrahamBosses/0');
  });
  p.alloc('code', (a) => {
    // Four overlapping 2-byte stores (the later ones overwrite the zero high bytes of the earlier ones).
    p.emitAt(0x085211e1, 'requireKillingAllPreGrahamBosses/1');
    p.emitAt(0x085211e2, 'requireKillingAllPreGrahamBosses/2');
    p.emitAt(0x085211e4, 'requireKillingAllPreGrahamBosses/3');
    p.emitAt(0x085211e6, 'requireKillingAllPreGrahamBosses/4');
    p.hook(0x0800f3b2, a);
    p.seek(a);
    p.emit('requireKillingAllPreGrahamBosses/5', blTo(0x08044980));
  });
}
