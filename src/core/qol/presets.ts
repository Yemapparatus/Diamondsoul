// The QoL patcher's two presets as complete settings (docs/re/qol-engine.md §3.3, docs/re/qol-options.md §5).
// A preset replaces everything with defaults + its fields; only Mute BGM survives.

import type { QolSettings } from '../../engines/types';
import { QOL_ENUMS, type QolEnumKind } from '../../engines/qol/enums';
import { cloneQolSettings, defaultQolSettings } from './settings';

export type QolPresetId = 'CopperSoul' | 'IronSoul';

export interface QolPreset {
  readonly id: QolPresetId;
  /** Value of the original "Preset" select (1 = CopperSoul, 2 = IronSoul). */
  readonly value: 1 | 2;
  readonly label: string;
  readonly description: string;
  /** Complete settings (Mute BGM off; applyQolPreset keeps the current Mute BGM like the original). */
  readonly settings: QolSettings;
}

function ids(kind: QolEnumKind, names: readonly string[]): number[] {
  return names
    .map((n) => {
      const e = QOL_ENUMS[kind].find((x) => x.name === n);
      if (!e) throw new Error(`unknown ${kind} name ${n}`);
      return e.id;
    })
    .sort((a, b) => a - b);
}

const COMMON_FLAGS = {
  enableSuspendsWithoutSaving: true,
  enableSaveHealOncePerArea: true,
  enableBossKillGearReset: true,
  enableAutoConsumeDuplicates: true,
  enableDisableEquipping: true,
  enableAllBosses: true,
  enableAutoEquipItems: true,
  enableIngameTracker: true,
} as const;

const BLUE_BANS = ['Persephone', 'Alura Une', 'Devil', 'Manticore', 'Curly', 'Final Guard'];
const YELLOW_BANS = ['Succubus', 'Giant Worm'];

export const QOL_PRESETS: readonly QolPreset[] = [
  {
    id: 'CopperSoul',
    value: 1,
    label: 'CopperSoul',
    description: 'CopperSoul rules: auto-equip only, gear resets after bosses, one save heal per area, Mina and Hammer once each, healing, rush and invincibility souls banned.',
    settings: {
      ...defaultQolSettings(),
      ...COMMON_FLAGS,
      minaHeal: 1,
      hammerShop: 1,
      soulBans: { red: ids('red', ['Dryad', 'Kyoma Demon']), blue: ids('blue', BLUE_BANS), yellow: ids('yellow', YELLOW_BANS) },
    },
  },
  {
    id: 'IronSoul',
    value: 2,
    label: 'IronSoul',
    description: 'IronSoul rules: CopperSoul plus no Mina or Hammer at all, Nightmare and Slime banned, and seven top-tier weapons banned from auto-equip.',
    settings: {
      ...defaultQolSettings(),
      ...COMMON_FLAGS,
      minaHeal: 2,
      hammerShop: 2,
      equipmentBans: {
        weapons: ids('weapons', ['Claimh Solais', 'Final Sword', 'Excalibur', 'Ascalon', 'Balmung', "Death's Sickle", 'Positron Rifle']),
        armor: [],
      },
      soulBans: { red: ids('red', ['Dryad', 'Kyoma Demon', 'Nightmare', 'Slime']), blue: ids('blue', BLUE_BANS), yellow: ids('yellow', YELLOW_BANS) },
    },
  },
];

export function qolPreset(id: string): QolPreset | undefined {
  return QOL_PRESETS.find((p) => p.id === id);
}

/** What choosing the preset in the original does: defaults + preset fields, Mute BGM kept from `current`. */
export function applyQolPreset(id: QolPresetId, current?: QolSettings | null): QolSettings {
  const p = qolPreset(id);
  if (!p) throw new Error(`unknown QoL preset ${id}`);
  return { ...cloneQolSettings(p.settings), muteBGM: current ? !!current.muteBGM : false };
}
