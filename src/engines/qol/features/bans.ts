// Auto-equip with equipment bans, and soul bans (rows 6 and 7 of docs/re/qol-engine.md §5, §9).

import type { QolPatcher } from '../patcher';
import {
  EQUIPMENT_NAME_MAX,
  NAME_TABLE_ARMOR,
  NAME_TABLE_BLUE,
  NAME_TABLE_RED,
  NAME_TABLE_WEAPONS,
  NAME_TABLE_YELLOW,
  SOUL_NAME_MAX,
  renameBanned,
} from '../renamer';
import { blTo, u32 } from '../writer';

const EQUIP_ITEM = 0x0804b26c; // vanilla routine (INFERRED: equips one item); also called by auto-equip and Weapon Box

/**
 * equipItemsOnPickup: equips picked-up gear unless its id is in the ban tables. Without bans the check slot is a
 * direct BL to the equip routine; with bans it later becomes a BL to the ban check. Banned names get "[X]".
 */
export function equipItemsOnPickup(p: QolPatcher, weapons: readonly number[], armor: readonly number[]): void {
  const noBans = weapons.length + armor.length === 0;
  let checkSlot = 0;
  p.alloc('code', (m) => {
    p.hook(0x080443b8, m);
    p.seek(m);
    p.emit('equipItemsOnPickup/0');
    checkSlot = p.pos();
    if (noBans) p.writeBl(EQUIP_ITEM);
    else p.emit('equipItemsOnPickup/1'); // placeholder, patched below
    p.emit('equipItemsOnPickup/2');
    const second = p.pos();
    p.hook(0x0804446c, second);
    p.seek(second);
    p.emit('equipItemsOnPickup/3');
  });
  if (noBans) return;

  p.alloc('data', (m) => {
    p.weaponBansAddr = m;
    p.seek(m);
    p.write(new Uint8Array([weapons.length, ...weapons]));
    p.armorBansAddr = p.pos();
    p.seek(p.armorBansAddr);
    p.write(new Uint8Array([armor.length, ...armor]));
  });
  p.alloc('code', (m) => {
    p.hook(checkSlot, m);
    p.seek(m);
    p.emit('equipItemsOnPickup/4', u32(p.weaponBansAddr!), u32(p.armorBansAddr!), blTo(EQUIP_ITEM));
  });

  // Renamer flags are indexed by id (sparse arrays, like the original).
  const wf: boolean[] = [];
  const af: boolean[] = [];
  for (const id of weapons) wf[id] = true;
  for (const id of armor) af[id] = true;
  renameBanned(p.bytes, NAME_TABLE_WEAPONS, wf, EQUIPMENT_NAME_MAX);
  renameBanned(p.bytes, NAME_TABLE_ARMOR, af, EQUIPMENT_NAME_MAX);
}

/**
 * soulBans: data table [offRed, offBlue, offYellow][n, ids...] x3, an equip-menu filter, a room-entry unequip and the
 * "[X]" renames. With Doppelganger on, the filter also checks the second soul set.
 */
export function soulBans(p: QolPatcher, red: readonly number[], blue: readonly number[], yellow: readonly number[]): void {
  p.alloc('data', (a) => {
    p.soulBansAddr = a;
    p.seek(a);
    p.emit('soulBans/0'); // FF FF FF, offsets filled in below
    [red, blue, yellow].forEach((list, i) => {
      const offset = p.pos() - p.soulBansAddr!;
      const here = p.pos();
      p.seek(p.soulBansAddr! + i);
      p.write([offset]);
      p.seek(here);
      p.write([list.length]);
      p.write(list);
    });
  });
  let isBanned = 0;
  p.alloc('code', (a) => {
    isBanned = a;
    p.seek(a);
    p.emit('soulBans/1', u32(p.soulBansAddr!));
  });
  p.alloc('code', (a) => {
    p.hook(0x080104e0, a);
    p.seek(a);
    p.emit('soulBans/2');
    if (p.doppelgangerIsOn) p.write(u32(p.soulSetStructAddr! + 1));
    else p.emit('soulBans/3');
    p.writeBl(isBanned);
    if (p.doppelgangerIsOn) p.emit('soulBans/4', blTo(isBanned), blTo(isBanned));
    p.emit('soulBans/5');
  });
  p.alloc('code', (a) => {
    p.hook(0x08049004, a);
    p.seek(a);
    p.emit('soulBans/6', u32(p.soulBansAddr!));
  });

  // Renamer flags are indexed by id - 1.
  const rf: boolean[] = [];
  const bf: boolean[] = [];
  const yf: boolean[] = [];
  for (const id of red) rf[id - 1] = true;
  for (const id of blue) bf[id - 1] = true;
  for (const id of yellow) yf[id - 1] = true;
  renameBanned(p.bytes, NAME_TABLE_RED, rf, SOUL_NAME_MAX);
  renameBanned(p.bytes, NAME_TABLE_BLUE, bf, SOUL_NAME_MAX);
  renameBanned(p.bytes, NAME_TABLE_YELLOW, yf, SOUL_NAME_MAX);
}
