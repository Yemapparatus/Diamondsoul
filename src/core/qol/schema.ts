// Every control of the CopperSoul QoL patcher page (docs/re/qol-options.md §3, 32 controls), in its order.
// Labels and help are our own wording; ids follow docs/re/qol-options.json (`originalKey`).

import type { QolSettings } from '../../engines/types';
import { QOL_ENUMS } from '../../engines/qol/enums';
import { QOL_FLAG_ORDER, QOL_STAT_LIMITS, SOMA_STATS, type QolFlagKey, type QolStatKey } from './settings';

export type QolSectionId = 'rom' | 'preset' | 'config' | 'pregame' | 'general' | 'saveModifiers' | 'extra';
export type QolControlKind = 'file' | 'select' | 'action' | 'toggle' | 'number' | 'banlist';
export type QolUrlParam = 'flags' | 'st' | 'ebans' | 'sbans' | 'm' | 'h' | 'ch';

export interface QolSection {
  readonly id: QolSectionId;
  readonly label: string;
  /** The original page shows a heading for this group. */
  readonly heading: boolean;
}

export interface QolOptionDef {
  readonly id: string;
  /** Key of the control in docs/re/qol-options.json. */
  readonly originalKey: string;
  readonly section: QolSectionId;
  readonly label: string;
  readonly kind: QolControlKind;
  /** The QolSettings field it edits ("startingStats.hp" for stat inputs); null for page-only controls. */
  readonly setting: keyof QolSettings | `startingStats.${QolStatKey}` | null;
  readonly values?: readonly { readonly value: number | string; readonly label: string }[];
  readonly default?: boolean | number | string;
  readonly min?: number;
  readonly max?: number;
  /** Where the original share link stores it. */
  readonly urlParam: QolUrlParam | null;
  readonly flagBit?: number;
  /** Id of a control that must be on for this one to have any effect. */
  readonly requires?: string;
  readonly help: string;
}

export const QOL_SECTIONS: readonly QolSection[] = [
  { id: 'rom', label: 'ROM', heading: false },
  { id: 'preset', label: 'Preset', heading: false },
  { id: 'config', label: 'Config', heading: true },
  { id: 'pregame', label: 'Pre-game', heading: true },
  { id: 'general', label: 'General', heading: true },
  { id: 'saveModifiers', label: 'Save modifiers', heading: true },
  { id: 'extra', label: 'Extra', heading: true },
];

const flag = (key: QolFlagKey, section: QolSectionId, label: string, help: string, requires?: string): QolOptionDef => ({
  id: key,
  originalKey: key,
  section,
  label,
  kind: 'toggle',
  setting: key,
  default: false,
  urlParam: 'flags',
  flagBit: QOL_FLAG_ORDER.indexOf(key),
  ...(requires ? { requires } : {}),
  help,
});

const STAT_LABELS: Record<QolStatKey, [string, string]> = {
  hp: ['HP', 'hp'],
  mp: ['MP', 'mp'],
  str: ['STR', 'strength'],
  con: ['CON', 'constitution'],
  int: ['INT', 'intelligence'],
  lck: ['LCK', 'luck'],
};

const stat = (k: QolStatKey): QolOptionDef => ({
  id: `startingStats.${k}`,
  originalKey: `startingStats.${STAT_LABELS[k][1]}`,
  section: 'pregame',
  label: STAT_LABELS[k][0],
  kind: 'number',
  setting: `startingStats.${k}`,
  default: SOMA_STATS[k],
  min: QOL_STAT_LIMITS[k].min,
  max: QOL_STAT_LIMITS[k].max,
  urlParam: 'st',
  requires: 'showStartingStats',
  help: `Starting ${STAT_LABELS[k][0]} for a new game (${QOL_STAT_LIMITS[k].min}-${QOL_STAT_LIMITS[k].max}).`,
});

export const QOL_OPTIONS: readonly QolOptionDef[] = [
  { id: 'rom', originalKey: 'rom', section: 'rom', label: 'ROM file', kind: 'file', setting: null, urlParam: null, help: 'The ROM to patch. The QoL patcher itself accepts any file and never checks it.' },
  {
    id: 'preset', originalKey: 'preset', section: 'preset', label: 'QoL preset', kind: 'select', setting: null, urlParam: null, default: 0,
    values: [{ value: 0, label: '-----' }, { value: 1, label: 'CopperSoul' }, { value: 2, label: 'IronSoul' }],
    help: 'Replaces every QoL setting with the chosen ruleset (Mute BGM is kept). Choosing "-----" changes nothing.',
  },
  { id: 'action:reset', originalKey: 'action:reset', section: 'preset', label: 'Reset QoL settings', kind: 'action', setting: null, urlParam: null, help: 'Back to the defaults (Mute BGM is kept).' },
  {
    id: 'muteBGM', originalKey: 'muteBGM', section: 'config', label: 'Mute background music', kind: 'toggle', setting: 'muteBGM', default: false, urlParam: null,
    help: 'Silences all background music tracks. The original page remembers this in the browser instead of the share link.',
  },
  {
    id: 'character', originalKey: 'character', section: 'pregame', label: 'Play as', kind: 'select', setting: 'character', default: 'soma', urlParam: 'ch',
    values: [{ value: 'soma', label: 'Soma Cruz' }, { value: 'shanoa', label: 'Shanoa' }],
    help: 'Shanoa mode mixes in Order of Ecclesia rules: MP works as stamina for attacks, red souls share one cooldown, lower starting stats. Picking a character also resets the starting stats to that character\'s values.',
  },
  {
    id: 'showStartingStats', originalKey: 'showStartingStats', section: 'pregame', label: 'Edit starting stats', kind: 'toggle', setting: null, default: false, urlParam: null,
    help: 'Unlocks the stat boxes below (a page-only lock, not a setting).',
  },
  stat('hp'),
  stat('mp'),
  stat('str'),
  stat('con'),
  stat('int'),
  stat('lck'),
  { id: 'action:resetStats', originalKey: 'action:resetStats', section: 'pregame', label: 'Reset stats', kind: 'action', setting: null, urlParam: null, help: "Restores the current character's default stats." },
  flag('enableSuspendsWithoutSaving', 'general', 'Suspend without saving first', 'Allows the Sleep (suspend) option from the very start instead of only after the first save.'),
  flag('enableSaveHealOncePerArea', 'general', 'Save-point heal once per area', 'A save room heals only once per castle area; using any save room of an area uses up that area\'s heal.'),
  flag('enableBossKillGearReset', 'general', 'Reset gear after boss kills', 'After a boss dies, equipment returns to the starting gear (when the heal orb appears; on the killing hit for Graham and Julius).'),
  flag('enableAutoConsumeDuplicates', 'general', 'Auto-use duplicate consumables', 'Picking up a consumable you already hold uses it immediately, even when it has no effect.'),
  flag('enableDisableEquipping', 'general', 'Disable manual equipping', 'Equipment can no longer be changed in the menu. Meant to be combined with auto-equip.'),
  flag('enableAllBosses', 'general', 'All bosses before Graham', "Graham's door stays shut until every earlier boss is dead; also adds a linked Skula pickup near the sword statue."),
  flag('enableAutoEquipItems', 'general', 'Auto-equip pickups', 'Weapons, armor and accessories are equipped the moment they are picked up, unless banned.'),
  {
    id: 'equipmentBans', originalKey: 'equipmentBans', section: 'general', label: 'Equipment bans', kind: 'banlist', setting: 'equipmentBans', urlParam: 'ebans', requires: 'enableAutoEquipItems',
    help: 'Banned items are never auto-equipped and get an "[X]" name prefix; they still go to the inventory. Only active together with auto-equip.',
  },
  {
    id: 'soulBans', originalKey: 'soulBans', section: 'general', label: 'Soul bans', kind: 'banlist', setting: 'soulBans', urlParam: 'sbans',
    help: 'Banned souls cannot be equipped and are removed when entering a room; they get an "[X]" prefix. Do not ban the souls marked as needed for progress.',
  },
  {
    id: 'minaHeal', originalKey: 'minaHeal', section: 'general', label: 'Mina heal', kind: 'select', setting: 'minaHeal', default: 0, urlParam: 'm',
    values: [{ value: 0, label: 'Unlimited (game default)' }, { value: 1, label: 'Once per game' }, { value: 2, label: 'Never' }],
    help: 'How often talking to Mina restores HP and MP.',
  },
  {
    id: 'hammerShop', originalKey: 'hammerShop', section: 'general', label: "Hammer's shop", kind: 'select', setting: 'hammerShop', default: 0, urlParam: 'h',
    values: [{ value: 0, label: 'Unlimited (game default)' }, { value: 1, label: 'One purchase' }, { value: 2, label: 'Closed' }],
    help: "Limits Hammer's shop to a single purchase (of one item) or closes it.",
  },
  flag('enableIngameTracker', 'general', 'In-game tracker', 'Pause screen lists the bosses still alive; used save heals, Mina and Hammer are marked on the map, and save rooms start revealed (hold Select at name entry to skip that).'),
  flag('enableDownToSave', 'saveModifiers', 'Press Down to save without healing', 'At a save statue, Down saves without using the heal; Up still saves and heals.'),
  flag('enableSoftcore', 'saveModifiers', 'Softcore (auto-save progress)', 'Writes parts of the progress to the save automatically (boss entries, room items, drops, used consumables, weak auto-equipped gear) so deaths can be allowed.'),
  flag('enableHODQuicksave', 'saveModifiers', 'Quicksave on Sleep (HoD style)', 'Sleep writes both the main save and the suspend slot; the main save keeps its save-room location.'),
  flag('enableWeaponBox', 'extra', 'Skull Key becomes Weapon Box', 'The Skull Key turns into a consumable that swaps the current weapon for a random weapon that is not banned.'),
  flag('enableRevealBestiary', 'extra', 'Reveal bestiary', 'All enemy data entries start revealed (HP, weaknesses and drops are visible).'),
  flag('enableDoppelganger', 'extra', 'Doppelganger soul sets', 'Two soul sets you can swap with Select (Up+Select opens the map), as in Dawn of Sorrow.'),
  { id: 'action:download', originalKey: 'action:download', section: 'extra', label: 'Generate ROM', kind: 'action', setting: null, urlParam: null, help: 'Builds the patched ROM.' },
];

/** Souls the original marks in red: banning them can block progress (docs/re/qol-options.md §4.3). */
export const QOL_PROGRESSION_SOULS: Readonly<{ blue: readonly number[]; yellow: readonly number[] }> = Object.freeze({
  blue: QOL_ENUMS.blue.filter((e) => e.name === 'Flying Armor' || e.name === 'Giant Bat').map((e) => e.id),
  yellow: QOL_ENUMS.yellow.filter((e) => e.name === 'Undine' || e.name === 'Skula').map((e) => e.id),
});

export function qolOption(id: string): QolOptionDef | undefined {
  return QOL_OPTIONS.find((o) => o.id === id);
}
