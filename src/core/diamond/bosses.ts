// The eleven bosses DiamondSoul mods can target (docs/DIAMONDSOUL-DESIGN.md 2.7, docs/re/diamond/bosses.md 2.1).
// Enemy ids per DSVEdit; BossFlags bits checked against each boss room's inside door (room-modifiers.md 4.1).

import type { DsBoss } from '../../engines/types';

export type DsStage = 'early' | 'mid' | 'late';

export interface DsBossDef {
  readonly id: DsBoss;
  readonly name: string;
  /** Enemy id (enemy table index). */
  readonly enemyId: number;
  /** Bit index in BossFlags 0x0200037E. */
  readonly flagBit: number;
  /** Vanilla room "area:room" (boss shuffle and area rando move the doors, not the room). */
  readonly room: string;
  /** Reference loadout stage for the boss gym (docs/re/diamond/test-strategy.md 1.4). */
  readonly stage: DsStage;
  /** Why a swarm cannot be added here (no free room palette / mid-fight graphics loads), or null when it can. */
  readonly noSwarm: string | null;
}

export const DS_BOSSES: readonly DsBossDef[] = [
  { id: 'creakingSkull', name: 'Creaking Skull', enemyId: 0x21, flagBit: 11, room: '0:10', stage: 'early', noSwarm: null },
  { id: 'manticore', name: 'Manticore', enemyId: 0x36, flagBit: 10, room: '1:6', stage: 'early', noSwarm: null },
  { id: 'greatArmor', name: 'Great Armor', enemyId: 0x3c, flagBit: 15, room: '2:15', stage: 'early', noSwarm: null },
  { id: 'bigGolem', name: 'Big Golem', enemyId: 0x45, flagBit: 12, room: '3:19', stage: 'early', noSwarm: null },
  { id: 'headhunter', name: 'Headhunter', enemyId: 0x6a, flagBit: 4, room: '4:11', stage: 'mid', noSwarm: 'Headhunter uses all four room palettes, so a swarm enemy could not load its colors.' },
  { id: 'death', name: 'Death', enemyId: 0x6b, flagBit: 1, room: '6:7', stage: 'mid', noSwarm: 'Death uses all four room palettes, so a swarm enemy could not load its colors.' },
  { id: 'legion', name: 'Legion', enemyId: 0x6c, flagBit: 5, room: '7:37', stage: 'mid', noSwarm: null },
  { id: 'balore', name: 'Balore', enemyId: 0x6d, flagBit: 6, room: '8:1', stage: 'mid', noSwarm: 'Balore uses all four room palettes, so a swarm enemy could not load its colors.' },
  { id: 'julius', name: 'Julius Belmont', enemyId: 0x6e, flagBit: 2, room: '5:6', stage: 'late', noSwarm: 'Julius loads graphics during the fight; a swarm could take the space he needs.' },
  { id: 'graham', name: 'Graham', enemyId: 0x6f, flagBit: 0, room: '9:4', stage: 'late', noSwarm: 'Graham loads graphics during the fight; a swarm could take the space he needs.' },
  { id: 'chaos', name: 'Chaos', enemyId: 0x70, flagBit: 7, room: '11:20 / 11:22', stage: 'late', noSwarm: 'The Chaos fight has no room for extra enemy graphics.' },
];

export const DS_BOSS_IDS: readonly DsBoss[] = DS_BOSSES.map((b) => b.id);

export function dsBoss(id: string): DsBossDef | undefined {
  return DS_BOSSES.find((b) => b.id === id);
}

/** Swarm kinds (vanilla spawners the swarm director can place). */
export const DS_SWARM_KINDS = [
  { value: 'ghost', label: 'Ghosts' },
  { value: 'wingedSkeleton', label: 'Winged Skeletons' },
  { value: 'medusaBlue', label: 'Medusa Heads (blue)' },
  { value: 'medusaYellow', label: 'Medusa Heads (yellow)' },
  { value: 'zombie', label: 'Zombies' }, // since 2026-11-06 (last: a link stores the choice index)
] as const;
export type DsSwarmKind = (typeof DS_SWARM_KINDS)[number]['value'];
