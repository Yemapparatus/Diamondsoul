// Feature order and conditions of the original "Download patched ROM" handler (docs/re/qol-engine.md §5).
// Allocation addresses follow this order, so it must not change.

import type { QolSettings } from '../types';
import { QolPatcher } from './patcher';
import { banLists, isVanillaStats, statWords } from './settings';
import type { QolVendor } from './vendor';
import { equipItemsOnPickup, soulBans } from './features/bans';
import { requireKillingAllPreGrahamBosses, resetEquipmentOnBossKill } from './features/bosses';
import { dawnOfSorrowDoppelganger } from './features/doppelganger';
import { autoConsumeDuplicatePickups, skullKeyToRandomWeapon } from './features/items';
import { disableHammerShop, disableMinaHeal, hammerShopMax1Item, oneMinaHeal } from './features/npcs';
import { harmonyOfDissonanceQuicksave, pressDownToSave, saveHealOncePerArea, softcoreMode } from './features/saves';
import { playAsShanoa } from './features/shanoa';
import { completeBestiary, disableEquipping, muteBGM, noSaveRequirementSuspend, setStartingStat } from './features/simple';
import { ingameTracker } from './features/tracker';

/** `source`: the clean ROM the Shanoa graphics are rebuilt from when QoL is not the first patch (default: `rom`). */
export function applyQol(rom: Uint8Array, s: QolSettings, vendor: QolVendor, onTemplate?: (key: string) => void, source?: Uint8Array): Uint8Array {
  const p = new QolPatcher(rom, vendor, onTemplate, source); // copies the ROM, writes the banner
  const bans = banLists(s);

  if (s.muteBGM) muteBGM(p);
  if (s.character === 'shanoa') playAsShanoa(p);
  if (!isVanillaStats(s.startingStats)) setStartingStat(p, statWords(s.startingStats));
  if (s.enableSuspendsWithoutSaving) noSaveRequirementSuspend(p);
  if (s.enableDoppelganger) dawnOfSorrowDoppelganger(p);
  // Equipment bans only matter with auto-equip (§5 "ban-related no-ops").
  if (s.enableAutoEquipItems) equipItemsOnPickup(p, bans.weapons, bans.armor);
  if (bans.red.length + bans.blue.length + bans.yellow.length > 0) soulBans(p, bans.red, bans.blue, bans.yellow);
  if (s.enableDisableEquipping) disableEquipping(p);
  if (s.enableBossKillGearReset) resetEquipmentOnBossKill(p);
  if (s.enableSaveHealOncePerArea) saveHealOncePerArea(p);
  if (s.enableAutoConsumeDuplicates) autoConsumeDuplicatePickups(p);
  if (s.enableIngameTracker) ingameTracker(p);
  if (s.enableWeaponBox) skullKeyToRandomWeapon(p);
  if (s.enableRevealBestiary) completeBestiary(p);
  if (s.enableAllBosses) requireKillingAllPreGrahamBosses(p);
  // 'Disabled' (2) falls through to the one-time variant, like the original switch.
  if (s.minaHeal === 2) disableMinaHeal(p);
  if (s.minaHeal === 2 || s.minaHeal === 1) oneMinaHeal(p);
  if (s.hammerShop === 2) disableHammerShop(p);
  if (s.hammerShop === 2 || s.hammerShop === 1) hammerShopMax1Item(p);
  if (s.enableDownToSave) pressDownToSave(p);
  if (s.enableSoftcore) softcoreMode(p);
  if (s.enableHODQuicksave) harmonyOfDissonanceQuicksave(p);
  return p.bytes;
}
