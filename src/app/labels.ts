// Display labels chosen for this UI. Fuse option values stay Fuse's own names (they are the share-link values);
// a few long or misspelled control labels get a tidier display name. The share-link key is shown in each help.

import type { FuseOptionDef, QolEnumKind } from '../core';

const FUSE_LABELS: Readonly<Record<string, string>> = {
  nodupes: 'No duplicate progression items',
  grahm: 'Graham requirement',
  enemypartial: 'Partial enemy randomization',
  telestart: 'Teleport to start (L + Select)',
  bigtoss: 'Big toss',
  reqallsouls: 'Require all souls',
  soulGuaren: 'Guaranteed soul from one enemy of each type',
  dropOnce: 'Each drop slot drops only once',
};

export function fuseLabel(def: FuseOptionDef): string {
  return FUSE_LABELS[def.key] ?? def.label;
}

export const BAN_KIND_LABELS: Readonly<Record<QolEnumKind, string>> = {
  weapons: 'Weapons',
  armor: 'Armor and accessories',
  red: 'Red souls (bullet)',
  blue: 'Blue souls (guardian)',
  yellow: 'Yellow souls (enchant)',
};
