// The DiamondSoul mod registry: one data-driven entry per item of the DiamondSoul list (plus the DEBUG boss gym).
// The UI card, the link codec, settings normalization, presets, the spoiler and the engine all read this table, so
// a parameter is declared once, here. Wording is our own (docs/DIAMONDSOUL.md repeats it for the user).
//
// Rules for changing it (the link codec depends on them): a mod's `code` and the ORDER of its params never change;
// new params are appended; choice values are appended, never renamed. Breaking changes bump DSO_VERSION
// (src/core/diamond/codec.ts).

import type { DsBoss, DsModId, DsParamValue } from '../../engines/types';
import { DS_BOSS_IDS, DS_SWARM_KINDS, dsBoss, type DsStage } from './bosses';
import testStatus from './test-status.json';

export type DsGroup = 'chaos' | 'bosses' | 'arenas' | 'enemies' | 'gear' | 'test' | 'practice';

/** untested / emulator-smoke-tested / human-tested (the last one is set only by the user). */
export type DsTestStatus = 'untested' | 'emulator-smoke' | 'human-tested';

export interface DsChoice {
  readonly value: string;
  readonly label: string;
  /** Only offered in dev builds (a test variant). */
  readonly testOnly?: boolean;
  /**
   * Retired (the reason): never offered, dev builds included; normalization replaces it with the parameter's default.
   * Kept because the link codec stores choices by index; a link that sets it decodes with a warning.
   */
  readonly retired?: string;
}

interface ParamBase {
  readonly id: string;
  readonly label: string;
  readonly help?: string;
  /** Only shown in dev builds; normalization resets it to the default elsewhere. */
  readonly testOnly?: boolean;
  /** The control is shown disabled with this reason; the value always stays the default. */
  readonly locked?: string;
  /**
   * Retired (the reason): never shown, dev builds included; the value always stays the default. Kept in the registry
   * because the link codec reads parameters by position; a link that sets another value decodes with a warning.
   */
  readonly retired?: string;
  /**
   * Read by the mod's shared code module even while the mod itself is off, whenever another applied mod uses that
   * module (the "Shared:" settings of the arena effects and swarms, the speed module's lag guard). Such a parameter
   * then also counts for the header's settings hash; every other parameter of a mod that is off never does. A retired
   * owner's (Windy / bouncy arenas, Boss swarms: retired 2026-10-22) stay at their defaults.
   */
  readonly moduleWide?: true;
}
export interface DsBoolParam extends ParamBase {
  readonly kind: 'bool';
  readonly default: boolean;
}
export interface DsIntParam extends ParamBase {
  readonly kind: 'int';
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  /** Display: value / scale with `decimals` decimals, followed by `unit`. */
  readonly unit?: string;
  readonly scale?: number;
  readonly decimals?: number;
}
export interface DsChoiceParam extends ParamBase {
  readonly kind: 'choice';
  readonly default: string;
  readonly choices: readonly DsChoice[];
}
export interface DsMultiParam extends ParamBase {
  readonly kind: 'multi';
  readonly default: readonly string[];
  readonly choices: readonly DsChoice[];
  readonly minCount?: number;
}
export interface DsBossMapParam extends ParamBase {
  readonly kind: 'bossMap';
  readonly bosses: readonly DsBoss[];
  readonly choices: readonly DsChoice[];
  readonly default: Readonly<Partial<Record<DsBoss, string>>>;
}
export type DsParamDef = DsBoolParam | DsIntParam | DsChoiceParam | DsMultiParam | DsBossMapParam;

export interface DsCredit {
  readonly who: string;
  readonly what: string;
  /** The credit belongs to this code module: the spoiler and the in-ROM credit text name it only when the module is written. */
  readonly module?: string;
  /**
   * The credited author's own code ships in the ROM as is (fusecv's Kaizo Graham objects): licence-relevant like a
   * third-party-derived module (layout.json "vendor"), so the in-ROM credit text names it first.
   */
  readonly thirdParty?: true;
}

/** A mod that switches another off while it is on (normalization, the card, the engine all follow it). */
export interface DsExclusion {
  /** The mod that, when on, turns this one off. */
  readonly by: DsModId;
  /** Shown next to the disabled switch and in the spoiler. */
  readonly note: string;
}

export interface DsModDef {
  readonly id: DsModId;
  /** Stable 1-byte id in the link codec. Never reuse or change. */
  readonly code: number;
  /** 1-based number of the item on the DiamondSoul list (docs/DIAMONDSOUL-DESIGN.md section 0); null for the gym. */
  readonly listItem: number | null;
  /** The item as the list words it. */
  readonly listText: string | null;
  readonly title: string;
  readonly group: DsGroup;
  /** One line under the title. */
  readonly summary: string;
  /** The full description (our wording). */
  readonly description: string;
  readonly credits: readonly DsCredit[];
  readonly params: readonly DsParamDef[];
  /** Code modules (src/engines/diamond/layout.json) the mod writes; the engine adds the core when one needs it. */
  readonly modules: readonly string[];
  /**
   * Modules needed only while a parameter is not 'off' (module -> parameter id), e.g. the Great Armor challenge needs
   * the room-effect module only with an arena effect. Modules not listed here are always needed.
   */
  readonly optionalModules?: Readonly<Record<string, string>>;
  /**
   * For the mod that owns a shared code module (its id = the module id): modules written together with that module
   * whenever it is written for any applied mod, while a bool parameter of this mod is on (module -> parameter id).
   * The arena effects' "Windy" / "Bouncy" label (roomEffectsLabel, parameter `label`): our own code beside the
   * vendor-gated room-effect module, so it follows that module out of a build that does not include it.
   */
  readonly companionModules?: Readonly<Record<string, string>>;
  /** Where the boss gym can take the tester to try this mod. */
  readonly gymTargets: readonly DsBoss[];
  /**
   * The in-game gym's name of a target when the mod acts in another room of that boss than the gym's boss entry
   * (the Chaos mods act in the core room 11:22 = gym target "Chaos core", not Chaos phase 1 in 11:20).
   */
  readonly gymTargetLabels?: Readonly<Partial<Record<DsBoss, string>>>;
  /** Built only in dev builds and never into a race link (dsdbg). */
  readonly testOnly?: boolean;
  /**
   * A test-only mod that production builds offer too, for practice (the boss gym, since 2026-10-23): it still makes a
   * test build (-DSTEST, never for races) and is still stored in dsdbg, but production pages show it, read it from
   * links and apply it. Its own testOnly parameters stay dev-only.
   */
  readonly practice?: boolean;
  /** Works in principle but changes how the game runs in ways nobody has tried: shown with a warning. */
  readonly experimental?: boolean;
  /** Its third-party-derived template is gated like vendor material (vendor/diamond, PERMISSIONS.json). */
  readonly vendor?: 'xanthus';
  /** Mods that switch this one off while they are on (Graham always faster is never combined with Kaizo Graham). */
  readonly excludedBy?: readonly DsExclusion[];
  /**
   * Retired (the reason, shown in the link decoder's warning): never shown on the card, in no preset, never on (the
   * settings normalization keeps it off with its default parameters, so the engine never applies it). Its code
   * (registry entry, code, module) may stay; its link code is never reused.
   */
  readonly retired?: string;
  /**
   * The mod links a third-party relink patch file that the build may not include (vendor/diamond/kaizoGraham): the
   * card shows where the file comes from and a picker to load it. Parameter id of the patch choice -> file id per
   * choice value (src/engines/diamond/relinkAdapter/patches.ts).
   */
  readonly relinkPatch?: { readonly param: string; readonly files: Readonly<Record<string, string>> };
  /** Section of docs/DIAMONDSOUL-DESIGN.md. */
  readonly design: string;
}

// ------------------------------------------------------------------------------------------------ shared choices
const ROOM_EFFECT_CHOICES: readonly DsChoice[] = [
  { value: 'off', label: 'Off' },
  { value: 'windy', label: 'Windy' },
  { value: 'bouncy', label: 'Bouncy' },
  { value: 'random', label: 'Windy or bouncy (rolled per seed)' },
  { value: 'both', label: 'Windy and bouncy at once (test)', testOnly: true },
];
const SWARM_CHOICES: readonly DsChoice[] = [
  { value: 'off', label: 'No swarm' },
  { value: 'random', label: 'Random kind (rolled per seed)' },
  ...DS_SWARM_KINDS.map((k) => ({ value: k.value, label: k.label })),
];

const roomEffectParam = (dflt: string, help?: string): DsChoiceParam => ({
  kind: 'choice',
  id: 'roomEffect',
  label: 'Arena effect',
  default: dflt,
  choices: ROOM_EFFECT_CHOICES,
  help: help ?? 'Windy pushes Soma left and right in a 14-second cycle; bouncy makes every landing bounce. "Rolled per seed" picks one of the two from the seed, the same for every player.',
});
const swarmParams = (dfltKind: string, dfltMax: number, dfltReserve: number): DsParamDef[] => [
  {
    kind: 'choice',
    id: 'swarm',
    label: 'Swarm',
    default: dfltKind,
    choices: SWARM_CHOICES,
    help: 'Which enemies stream in once the fight has started. "Random kind" picks one of the five from the seed.',
  },
  { kind: 'int', id: 'swarmMax', label: 'Swarm enemies alive at once', default: dfltMax, min: 1, max: 4 },
  {
    kind: 'int',
    id: 'swarmReserve',
    label: 'Room slots kept free',
    default: dfltReserve,
    min: 4,
    max: 30,
    help: 'The swarm stops spawning while fewer room-entity slots than this are free, so the boss and its attacks always fit.',
  },
];

const XANTHUS_EFFECTS: DsCredit = { who: 'Xanthus', what: 'windy and bouncy room modifiers from Aria of Sorrow Reprise (our port)', module: 'roomEffects' };
const XANTHUS_SPEED: DsCredit = { who: 'Xanthus', what: 'the idea of running an enemy update twice (Reprise hyper mode); our own code' };
const FUSECV_SPIRAL: DsCredit = { who: 'fusecv', what: 'Spiral Chaos (Fuse chaos=Spiral), which this builds on' };

const OTHER_ARENA_BOSSES: readonly DsBoss[] = ['creakingSkull', 'manticore', 'headhunter', 'death', 'julius', 'graham', 'chaos'];
const OTHER_SWARM_BOSSES: readonly DsBoss[] = ['creakingSkull', 'manticore'];
const allOff = (bosses: readonly DsBoss[]): Partial<Record<DsBoss, string>> => Object.fromEntries(bosses.map((b) => [b, 'off']));
/** Why Double Balore's placement and mirror switch are retired (one link warning for both). */
const DBT_STACKED_ONLY =
  'Double Balore now always puts the second Balore exactly on top of the first, not mirrored (the side-by-side placements and the mirror were retired on 2026-10-20: their first phase was not beatable).';

// ------------------------------------------------------------------------------------------------ the registry
export const DS_MODS: readonly DsModDef[] = [
  {
    id: 'chaosDvd',
    code: 1,
    listItem: 1,
    listText: 'Spiral DVD Chaos',
    title: 'Spiral DVD Chaos',
    group: 'chaos',
    summary: "Chaos's core drifts diagonally and bounces off the screen edges, like the DVD logo, while it fires the Spiral.",
    description:
      'During the whole Chaos fight the core moves in a straight diagonal line and bounces off the edges of the screen, the way the old DVD-player logo did. ' +
      "With Fuse's Spiral Chaos (chaos=Spiral) the spiral of spikes now comes from a moving centre, so circling a still core no longer works. " +
      'It starts in a diagonal direction rolled from the seed (shown in the spoiler) and keeps its direction through a pause. ' +
      'With Double Chaos both cores move together, stacked. Speed and bounds are adjustable for testing.',
    credits: [FUSECV_SPIRAL],
    params: [
      { kind: 'int', id: 'speed', label: 'Speed', default: 50, min: 5, max: 400, step: 5, unit: 'px/frame', scale: 100, decimals: 2, help: 'Pixels per frame on each axis. 0.50 is the starting point; try 0.75 and 1.00 too.' },
      {
        kind: 'choice',
        id: 'when',
        label: 'When it moves',
        default: 'wholeFight',
        choices: [
          { value: 'wholeFight', label: 'The whole fight' },
          { value: 'spikesOnly', label: 'Only while it fires spikes (test)', testOnly: true },
        ],
      },
      {
        kind: 'choice',
        id: 'bounds',
        label: 'Bounce off',
        default: 'screen',
        choices: [
          { value: 'screen', label: 'The screen edges' },
          { value: 'eyes', label: 'A box inside the four eyes (test)', testOnly: true },
        ],
      },
      { kind: 'bool', id: 'flash', label: 'Flash white on each bounce', default: false },
      { kind: 'bool', id: 'mirrorDouble', label: 'Double Chaos: the two cores move in mirror image', default: false, testOnly: true },
      {
        kind: 'choice',
        id: 'start',
        label: 'Start direction',
        default: 'seed',
        choices: [
          { value: 'seed', label: 'Rolled per seed' },
          { value: 'down-right', label: 'Down-right (test)', testOnly: true },
          { value: 'down-left', label: 'Down-left (test)', testOnly: true },
          { value: 'up-right', label: 'Up-right (test)', testOnly: true },
          { value: 'up-left', label: 'Up-left (test)', testOnly: true },
        ],
        help: 'The roll is drawn either way, so fixing the direction for a test changes nothing else.',
      },
    ],
    modules: ['chaosDvd'],
    gymTargets: ['chaos'],
    gymTargetLabels: { chaos: 'Chaos core' },
    design: '3.4',
  },
  {
    id: 'chaosDesperation',
    code: 2,
    listItem: 2,
    listText: 'Desperation Snake (2nd snake under 500HP)',
    title: 'Desperation snake',
    group: 'chaos',
    summary: "A second bone snake joins once Chaos's core drops below 500 HP.",
    description:
      "When the Chaos core falls below the threshold (it always has 3000 HP, so 500 is the last sixth) a second bone snake spawns, once. " +
      'It dies with the core. With Double Chaos the game has no memory left for another snake, so nothing happens there (a note says so in the spoiler).',
    credits: [{ who: 'fusecv', what: 'the desperation-snake idea (our own code)' }],
    params: [
      { kind: 'int', id: 'threshold', label: 'Core HP threshold', default: 500, min: 50, max: 2950, step: 50, unit: 'HP' },
      {
        kind: 'int',
        id: 'extraSnakes',
        label: 'Extra snakes',
        default: 1,
        min: 1,
        max: 2,
        help: "The game's memory holds only one extra snake (after it 138 of the 182 words a snake needs are left); the second needs the reserved memory block (test option below) and comes 120 frames after the first.",
      },
      { kind: 'bool', id: 'cue', label: 'Sound cue when it spawns', default: true, help: "The snake's own cry." },
      {
        kind: 'choice',
        id: 'doubleChaos',
        label: 'With Double Chaos',
        default: 'none',
        choices: [
          { value: 'none', label: 'No extra snake (no memory for it)' },
          { value: 'staticBuffer', label: 'Use a reserved memory block (experimental, test)', testOnly: true },
        ],
      },
    ],
    modules: ['chaosDesperation'],
    gymTargets: ['chaos'],
    gymTargetLabels: { chaos: 'Chaos core' },
    design: '3.3',
  },
  {
    id: 'enemySpeed',
    code: 3,
    listItem: 3,
    listText: 'Plus or Minus speed as an optional stat randomizer',
    title: 'Plus or minus speed',
    group: 'enemies',
    summary: 'Each regular enemy type may be rolled faster (125-150% speed) or slower (50-75%); the name popup shows +Sp or -Sp.',
    description:
      "An extra roll on top of Fuse's enemy stat randomizer: per regular enemy type, a share of types run faster (an extra update on some frames: 125, 130, 135, 140, 145 or 150% speed) or slower (some updates skipped: 75, 70, 65, 60, 55 or 50% speed). " +
      'The result is fixed per seed and shown in the enemy name popup as +Sp (faster) or -Sp (slower), like the +Hp/-At tags; the spoiler lists every rolled type with its speed. ' +
      'Creaking Skull, Manticore, Great Armor and Big Golem are regular enemies and bosses at once: one roll per type covers both, so their common enemies and their boss run at the same speed and show the same tag (the boss only in its fight: never in its intro, the door walk-in, an event or its defeat). ' +
      "Every other boss is never rolled (Graham's final form runs at +25% speed only through Kaizo Graham's own setting). " +
      'Never rolled either: Minotaur, Quetzalcoatl, Needles, Man-Eater and Succubus (they misbehave when updated twice or skipped). ' +
      'A name too wide for the popup with its tag is shortened (the enemy name first, Fuse\'s stat tags stay).',
    credits: [
      XANTHUS_SPEED,
      { who: 'fusecv', what: 'the +Hp/-At name-tag style the speed tag follows' },
    ],
    params: [
      {
        kind: 'choice',
        id: 'profile',
        label: 'Profile',
        default: 'mild',
        choices: [
          { value: 'mild', label: 'Mild: about 15% of the types faster, 15% slower' },
          { value: 'wild', label: 'Wild: about 25% of the types faster, 25% slower' },
          { value: 'plus', label: 'Only faster rolls (test)', testOnly: true },
          { value: 'minus', label: 'Only slower rolls (test)', testOnly: true },
          { value: 'allplus', label: 'Every type at 150% speed (test)', testOnly: true },
          { value: 'allminus', label: 'Every type at 50% speed (test)', testOnly: true },
        ],
        help: 'How many types are rolled. Either way a faster type runs at 125 to 150% speed and a slower one at 75 to 50% (5% steps).',
      },
      {
        kind: 'bool',
        id: 'includeBosses',
        label: 'Bosses are rolled too',
        default: false,
        retired: 'the "bosses are rolled too" switch is retired (since 2026-10-20 the roll covers the regular enemy types only; Creaking Skull, Manticore, Great Armor and Big Golem, which are regular enemies too, take their type\'s roll in their boss fight as well); the link\'s setting is ignored.',
      },
      {
        kind: 'int',
        id: 'budget',
        label: 'Extra updates per frame (lag guard)',
        default: 12,
        min: 1,
        max: 46,
        moduleWide: true,
        help: "Caps how many extra enemy updates run per frame; a room that already slows down can still slow down. It also applies to Kaizo Graham's final form (switch this mod on to change it).",
      },
      {
        kind: 'choice',
        id: 'tag',
        label: 'Name tag',
        default: 'text',
        choices: [
          { value: 'text', label: '+Sp / -Sp after the name (the name is shortened where the popup is too narrow)' },
          {
            value: 'glyph',
            label: 'Arrow glyphs (retired)',
            retired: 'the speed tag is always +Sp / -Sp now (the arrow glyphs are retired since 2026-10-20); the link\'s arrow-glyph tag is shown as +Sp / -Sp.',
          },
          { value: 'none', label: 'No tag' },
        ],
      },
    ],
    modules: ['enemySpeed'],
    gymTargets: DS_BOSS_IDS,
    design: '3.8',
  },
  {
    id: 'roomEffects',
    code: 4,
    listItem: 4,
    listText: 'Roguelike effects for bosses: Bouncy, windy',
    title: 'Windy / bouncy arenas',
    group: 'arenas',
    summary: 'Roguelike arena effects for the bosses that have no challenge of their own under "Boss challenges".',
    description:
      'Gives each selected boss fight one of two room modifiers: windy (a wind pushes Soma left, calms, pushes right, calms, in a 14-second cycle, shown by dust) ' +
      'or bouncy (every landing bounces). The effect waits until the boss is awake and its intro is over (Great Armor wakes when you come close; Balore after his cutscene), ' +
      'starts about 1.5 s later and stops at the killing blow. After a long pause it waits the 1.5 s again. ' +
      'When it starts, "Windy" or "Bouncy" pops up in the game\'s item-name box, once per entry into the boss room (a shared setting turns this off). ' +
      'Great Armor, Big Golem, Legion and Balore have their own challenges under "Boss challenges"; their arena effect is set there. The settings under "Shared" apply to every arena effect, theirs too (switch this mod on to change them; with every boss in this list off it adds nothing else).',
    credits: [XANTHUS_EFFECTS],
    params: [
      {
        kind: 'bossMap',
        id: 'bosses',
        label: 'Effect per boss',
        bosses: OTHER_ARENA_BOSSES,
        choices: ROOM_EFFECT_CHOICES,
        default: allOff(OTHER_ARENA_BOSSES),
      },
      { kind: 'int', id: 'warmupFrames', label: 'Shared: grace period after the fight starts', default: 90, min: 0, max: 600, step: 10, unit: 'frames', moduleWide: true },
      { kind: 'bool', id: 'dust', label: 'Shared: dust shows the wind', default: true, moduleWide: true },
      { kind: 'bool', id: 'holdJumpBounce', label: 'Shared: holding jump keeps bounces at jump height', default: true, moduleWide: true },
      { kind: 'bool', id: 'doubleJumpCancel', label: 'Shared: a double jump ends a bounce', default: true, moduleWide: true },
      { kind: 'bool', id: 'rollPerEntry', label: 'Shared: roll windy-or-bouncy again on every entry', default: false, testOnly: true, moduleWide: true },
      {
        kind: 'bool',
        id: 'stopAtKill',
        moduleWide: true,
        label: 'Shared: only while the boss is up (not before it wakes or during its intro; stops at the killing blow)',
        default: true,
        testOnly: true,
        help: 'Test: off runs the effect from the fight bit until the boss counts as defeated (through the death animation).',
      },
      {
        kind: 'bool',
        id: 'label',
        moduleWide: true,
        label: 'Shared: show "Windy" / "Bouncy" when the effect starts',
        default: true,
        help: "The effect's name pops up in the game's item-name box when it starts in a fight (never during a cutscene or the door walk-in), once per entry into the boss room. Off: no text.",
      },
    ],
    modules: ['roomEffects'],
    companionModules: { roomEffectsLabel: 'label' },
    gymTargets: OTHER_ARENA_BOSSES,
    vendor: 'xanthus',
    // Retired as a switch on 2026-10-22; stays in the registry (and its engine module in DS_MOD_IMPLS) because it owns
    // the shared room-effect module: its "Shared:" parameters (now always their defaults) configure the module for the
    // four boss challenges.
    retired:
      "Windy / bouncy arenas was retired on 2026-10-22: Creaking Skull and Manticore have their own challenges now (each with a swarm and an arena effect), and Headhunter, Death, Julius, Graham and Chaos no longer get an arena effect; the link's arena settings are ignored (the defaults apply).",
    design: '3.2',
  },
  {
    id: 'swarms',
    code: 5,
    listItem: 5,
    listText: 'Add swarms to bosses (winged skeleton, ghost, medusas)',
    title: 'Boss swarms',
    group: 'arenas',
    summary: 'Ghosts, Winged Skeletons or Medusa Heads stream in during the fight (Creaking Skull, Manticore).',
    description:
      'Once the fight has started and the boss is up (an asleep Great Armor or a long intro waits), a vanilla spawner keeps a few Ghosts, Winged Skeletons or Medusa Heads coming, never more than the set number at once, ' +
      'and stops (clearing them) at the killing blow. It spawns only when the kind\'s colours fit the room and enough room slots stay free, so the boss always has room for its attacks. ' +
      'Only bosses with a free room palette can have one; Great Armor, Big Golem and Legion have their own challenges under "Boss challenges". The settings under "Shared" apply to every swarm, theirs too (switch this mod on to change them; with both bosses in this list off it adds nothing else).',
    credits: [],
    params: [
      { kind: 'bossMap', id: 'bosses', label: 'Swarm per boss', bosses: OTHER_SWARM_BOSSES, choices: SWARM_CHOICES, default: allOff(OTHER_SWARM_BOSSES) },
      { kind: 'int', id: 'swarmMax', label: 'Enemies alive at once', default: 3, min: 1, max: 4 },
      { kind: 'int', id: 'swarmReserve', label: 'Room slots kept free', default: 8, min: 4, max: 30 },
      { kind: 'int', id: 'warmupFrames', label: 'Shared: delay after the fight starts', default: 120, min: 0, max: 600, step: 10, unit: 'frames', moduleWide: true },
      { kind: 'int', id: 'ghostDelay', label: 'Shared: frames between Ghost spawns', default: 90, min: 20, max: 600, step: 10, unit: 'frames', moduleWide: true },
      { kind: 'bool', id: 'clearOnDefeat', label: 'Shared: clear the swarm when the boss dies', default: true, moduleWide: true },
      { kind: 'bool', id: 'rollPerEntry', label: 'Shared: roll the kind again on every entry', default: false, testOnly: true, moduleWide: true },
    ],
    modules: ['swarms'],
    gymTargets: OTHER_SWARM_BOSSES,
    // Retired as a switch on 2026-10-22; stays as the owner of the shared swarm module (as Windy / bouncy arenas does).
    retired:
      "Boss swarms was retired on 2026-10-22: Creaking Skull and Manticore have their own challenges now (each with a swarm and an arena effect); the link's swarm settings are ignored (the defaults apply).",
    design: '3.6',
  },
  {
    id: 'creakingSkull',
    code: 25,
    listItem: null,
    listText: null,
    title: 'Creaking Skull challenge',
    group: 'bosses',
    summary: 'Creaking Skull with a random swarm and a windy-or-bouncy arena.',
    description:
      'Creaking Skull fights with a swarm (kind rolled per seed) and a windy or bouncy arena (rolled per seed). Each part can be set or turned off on its own. ' +
      'He is often the first boss of a seed, met with little gear, and his slow bone swings leave Soma few safe places: wind and Winged Skeletons together are the hardest mix.',
    credits: [XANTHUS_EFFECTS],
    params: [...swarmParams('random', 3, 8), roomEffectParam('random')],
    modules: ['swarms', 'roomEffects'],
    optionalModules: { swarms: 'swarm', roomEffects: 'roomEffect' },
    gymTargets: ['creakingSkull'],
    vendor: 'xanthus',
    design: '3.7',
  },
  {
    id: 'manticore',
    code: 26,
    listItem: null,
    listText: null,
    title: 'Manticore challenge',
    group: 'bosses',
    summary: 'Manticore with a random swarm and a windy-or-bouncy arena.',
    description:
      'Manticore fights with a swarm (kind rolled per seed) and a windy or bouncy arena (rolled per seed). Each part can be set or turned off on its own. ' +
      'His room has no colour palette to spare once its own enemies are loaded, so the swarm gives its palette back at the killing blow: the enemies that come after the fight still load.',
    credits: [XANTHUS_EFFECTS],
    params: [...swarmParams('random', 3, 8), roomEffectParam('random')],
    modules: ['swarms', 'roomEffects'],
    optionalModules: { swarms: 'swarm', roomEffects: 'roomEffect' },
    gymTargets: ['manticore'],
    vendor: 'xanthus',
    design: '3.7',
  },
  {
    id: 'greatArmor',
    code: 6,
    listItem: 6,
    listText: 'Great Armor (with random swarm and windy/bouncy)',
    title: 'Great Armor challenge',
    group: 'bosses',
    summary: 'Great Armor with a random swarm and a windy-or-bouncy arena.',
    description: 'Great Armor fights with a swarm (kind rolled per seed) and a windy or bouncy arena (rolled per seed). Each part can be set or turned off on its own.',
    credits: [XANTHUS_EFFECTS],
    params: [...swarmParams('random', 3, 8), roomEffectParam('random')],
    modules: ['swarms', 'roomEffects'],
    optionalModules: { swarms: 'swarm', roomEffects: 'roomEffect' },
    gymTargets: ['greatArmor'],
    vendor: 'xanthus',
    design: '3.7',
  },
  {
    id: 'bigGolem',
    code: 7,
    listItem: 7,
    listText: 'Big Golem (with random swarm and windy/bouncy)',
    title: 'Big Golem challenge',
    group: 'bosses',
    summary: 'Big Golem with a random swarm and a windy-or-bouncy arena.',
    description: 'Big Golem fights with a swarm (kind rolled per seed) and a windy or bouncy arena (rolled per seed). Test bouncy against his laser carefully.',
    credits: [XANTHUS_EFFECTS],
    params: [...swarmParams('random', 3, 8), roomEffectParam('random')],
    modules: ['swarms', 'roomEffects'],
    optionalModules: { swarms: 'swarm', roomEffects: 'roomEffect' },
    gymTargets: ['bigGolem'],
    vendor: 'xanthus',
    design: '3.7',
  },
  {
    id: 'doubleHeadhunter',
    code: 8,
    listItem: 8,
    listText: 'Double Headhunter?',
    title: 'Double Headhunter',
    group: 'bosses',
    summary: 'Two Headhunters at once; one orb and one soul when both are dead.',
    description:
      'A second Headhunter joins right after her intro (or, optionally, once the first drops below half her HP) with her full HP by default (100% of her HP in this ROM, in each of her forms: she refills her HP between forms; a smaller share can be set). ' +
      'The fight counts as won only when both are dead: then exactly one orb and one soul appear and the doors open. Each Headhunter still gives her EXP. ' +
      'Experimental: watch for graphics glitches and slowdown.',
    credits: [],
    params: [
      {
        kind: 'int',
        id: 'copyHpPercent',
        label: 'Second Headhunter HP',
        default: 100,
        min: 10,
        max: 100,
        step: 5,
        unit: '%',
        help: "Share of her HP in this ROM (Fuse's stat randomizer may change it), in each of her forms. 100% = the same HP as the first.",
      },
      {
        kind: 'choice',
        id: 'appear',
        label: 'The second one appears',
        default: 'start',
        choices: [
          { value: 'start', label: 'Right after her intro' },
          { value: 'below50', label: 'When the first drops below half her HP (in her current form)' },
        ],
      },
      { kind: 'bool', id: 'singleReward', label: 'One orb and one soul, after both are dead', default: true, testOnly: true, help: 'Test: off gives the vanilla rewards for each kill (not a race setting).' },
    ],
    modules: ['doubleHeadhunter'],
    gymTargets: ['headhunter'],
    experimental: true,
    excludedBy: [{ by: 'headhunterForms', note: 'Off while Headhunter: all forms at once is on (it brings its own Headhunters).' }],
    design: '3.11',
  },
  {
    id: 'headhunterForms',
    code: 31,
    listItem: null,
    listText: null,
    title: 'Headhunter: all forms at once',
    group: 'bosses',
    summary: 'Headhunter fights in all three of her forms at once, each with a single bar; one orb and one soul when all three are dead.',
    description:
      'Headhunter normally fights in three forms one after another (the lady, the flying hag, the lizard): when a form runs out of HP she gets her HP back and changes into the next one. ' +
      'With this switch two more Headhunters appear right after her intro, spread out in the room away from Soma, and change into her second and third form at once, so all three forms fight together. ' +
      'Each one has a single bar of HP (her full HP in this ROM by default; a smaller share can be set) and dies at its end instead of changing form. ' +
      'The fight counts as won only when all three are dead: then exactly one orb and one soul appear and the doors open; only the last one gives EXP, as in the normal fight. ' +
      'Her graphics come in pages and the game keeps only one of the hag\'s and the lizard\'s pages in video memory at a time, so where both need the same part of it they and their attacks are drawn in turns (a flicker) instead of with the wrong tiles. ' +
      'Double Headhunter is off while this is on. Experimental: watch for slowdown (the busy three-way fight runs a little slower, more so with turns every frame) and graphics glitches.',
    credits: [],
    // the parameter order is fixed once published (the link codec stores it)
    params: [
      {
        kind: 'int',
        id: 'hpPercent',
        label: 'HP of each form',
        default: 100,
        min: 10,
        max: 100,
        step: 5,
        unit: '%',
        help: "Share of her HP in this ROM (Fuse's stat randomizer may change it) that each of the three gets as her one bar. 100% = each form has the HP it has in the normal fight.",
      },
      {
        kind: 'choice',
        id: 'flicker',
        label: 'Turns',
        default: 'everyFrame',
        choices: [
          { value: 'everyFrame', label: 'Every frame (the fastest flicker, more slowdown)' },
          { value: 'everyOtherFrame', label: 'Every second frame (a slower blink, less slowdown)' },
        ],
        help:
          'How often the hag and the lizard (and their attacks) take turns where their graphics cannot be shown together. Each turn copies part of her graphics into video memory, which costs time: every second frame copies half as much (in the emulator about half the extra slowdown) but each one blinks more slowly.',
      },
    ],
    modules: ['headhunterForms'],
    gymTargets: ['headhunter'],
    experimental: true,
    design: '3.17',
  },
  {
    id: 'deathSickles',
    code: 9,
    listItem: 9,
    listText: 'Hard mode death (extra mini scythes)',
    title: 'Hard-mode Death',
    group: 'bosses',
    summary: "Death's first form throws its small homing sickles at the hard-mode rate or faster.",
    description:
      "In his first form Death throws small homing sickles; on normal difficulty one every 128 frames, in hard mode one every 64. This uses the hard-mode rate (or faster) without turning on the game's hard mode, so damage, drops and everything else stay normal.",
    credits: [],
    params: [
      {
        kind: 'choice',
        id: 'level',
        label: 'Sickle rate',
        default: 'hard',
        choices: [
          { value: 'hard', label: 'Hard: one per 64 frames (the hard-mode rate)' },
          { value: 'harder', label: 'Harder: one per 32 frames' },
          { value: 'hardest', label: 'Hardest: one per 16 frames' },
        ],
      },
    ],
    modules: ['deathSickles'],
    gymTargets: ['death'],
    design: '3.1',
  },
  {
    id: 'deathPhase2Double',
    code: 21,
    listItem: null,
    listText: null,
    title: 'Death phase 2: double',
    group: 'bosses',
    summary: 'When Death turns into his second form, a second Death transforms beside him; one orb and one soul when both are dead.',
    description:
      'Death fights in two forms: first the pale ghost (its own 2000 HP), then, after his transformation, the robed Death with the double scythe (2444 HP). ' +
      'With this switch a second Death appears beside the first (96 pixels away, on the side away from Soma, at his height) the moment he transforms, transforms with him and then fights his second form at the same time, with his own scythe; by default with the full second-form HP (100% of the HP in this ROM; a smaller share can be set). ' +
      "The fight counts as won only when both are dead, in either order: then exactly one orb and one soul appear and the doors open; each Death still gives his EXP. Hard-mode Death (his first form) works as before. " +
      'Both share his graphics, of which the game keeps only part in video memory at a time: when the two show frames from different parts, they are drawn in turns, frame by frame (a short flicker, in a few percent of the frames) instead of one of them with the wrong tiles. ' +
      'Experimental test build: watch for flicker, slowdown and the scythe sound (one Death ending his spinning-scythe hum can cut the other\'s short).',
    credits: [],
    params: [
      {
        kind: 'int',
        id: 'copyHpPercent',
        label: 'Second Death HP',
        default: 100,
        min: 10,
        max: 100,
        step: 5,
        unit: '%',
        help: "Share of his second-form HP in this ROM (2444 in the game; Fuse's stat randomizer does not change it, his own code sets it). 100% = the same HP as the first.",
      },
    ],
    modules: ['deathPhase2'],
    gymTargets: ['death'],
    experimental: true,
    retired:
      "Death phase 2: double was retired on 2026-10-22: Death's second-form challenge is Death phase 2: sickles now; the link's second Death is off.",
    design: '3.1',
  },
  {
    id: 'deathPhase2Speed',
    code: 22,
    listItem: null,
    listText: null,
    title: 'Death phase 2: +25% speed',
    group: 'bosses',
    summary: "Death's second form (the robed Death with the double scythe) runs 25% faster; his first form stays as it is.",
    description:
      'From the end of his transformation until his killing blow, Death, his double scythe and its sprite overlay run 25% faster: an extra update on 2 of every 8 frames, so exactly 10 game updates every 8 frames (moves, dashes, scythe throws and pauses all take a fifth less time). ' +
      'His intro, his first form (with or without Hard-mode Death), the transformation and his death run at normal speed. Works together with Death phase 2: double (both Deaths faster). ' +
      'Its own switch, apart from the speed roll (which leaves Death out; a build whose roll still includes him gets a warning, since the class rolled for Death would add to this). Experimental test build.',
    credits: [XANTHUS_SPEED],
    params: [
      {
        kind: 'choice',
        id: 'percent',
        label: 'Speed in his second form',
        default: '25',
        choices: [
          { value: '25', label: '+25% (10 updates per 8 frames)' },
          { value: '50', label: '+50% (test)', testOnly: true },
          { value: '75', label: '+75% (test)', testOnly: true },
          { value: '100', label: '+100% (test)', testOnly: true },
        ],
      },
    ],
    modules: ['deathPhase2'],
    gymTargets: ['death'],
    experimental: true,
    retired:
      "Death phase 2: +25% speed was retired on 2026-10-22: Death's second-form challenge is Death phase 2: sickles now; the link's speed-up is off.",
    design: '3.1',
  },
  {
    id: 'deathPhase2Sickles',
    code: 24,
    listItem: null,
    listText: null,
    title: 'Death phase 2: sickles',
    group: 'bosses',
    summary: "Death's small homing sickles keep coming in his second form (the robed Death with the double scythe).",
    description:
      'In his first form Death throws small homing sickles; in his second form he normally stops. With this switch they keep coming in the second form at the chosen rate, and they break when he dies. ' +
      'Two fixes make that work: the game breaks every sickle once his first form is gone, so that is undone while he fights in his second form, and the sickles get their own copy of their graphics (otherwise they are drawn with pieces of his robe). His first form and its sickles are unchanged. ' +
      'Experimental: measured without lag up to one sickle every 32 frames.',
    credits: [],
    params: [
      {
        kind: 'choice',
        id: 'rate',
        label: 'One sickle every',
        default: '64',
        choices: [
          { value: '128', label: '128 frames (his first form on normal)' },
          { value: '64', label: '64 frames (the hard-mode rate)' },
          { value: '32', label: '32 frames' },
        ],
      },
    ],
    modules: ['deathPhase2'],
    gymTargets: ['death'],
    experimental: true,
    design: '3.1',
  },
  {
    id: 'legion',
    code: 10,
    listItem: 10,
    listText: 'Legion (with random swarm)',
    title: 'Legion challenge',
    group: 'bosses',
    summary: 'Legion with a random swarm (an arena effect can be added).',
    description: 'Legion fights with a swarm (kind rolled per seed), at most two at once and with extra room slots kept free because Legion itself is made of many parts.',
    credits: [XANTHUS_EFFECTS],
    params: [...swarmParams('random', 2, 14), roomEffectParam('off')],
    modules: ['swarms', 'roomEffects'],
    optionalModules: { swarms: 'swarm', roomEffects: 'roomEffect' },
    gymTargets: ['legion'],
    vendor: 'xanthus',
    retired:
      "the Legion challenge (swarm and arena effect) was retired on 2026-10-22: Legion's challenge is Legion: tough corpses, early lasers now; the link's Legion swarm and arena effect are off.",
    design: '3.7',
  },
  {
    id: 'legionCorpses',
    code: 23,
    listItem: null,
    listText: null,
    title: 'Legion: tough corpses, early lasers',
    group: 'bosses',
    summary: "Legion's corpses are tougher, and all three of its laser arms come out when the first shell piece breaks.",
    description:
      "Hitting Legion's shell drops corpses (at most four at a time, the game's own limit, which stays); they get more HP (200 in the game). " +
      'Normally one laser arm comes out of the core when the first shell piece breaks and the other two only when the whole shell is gone; with early lasers all three come out at the first break. ' +
      'Experimental: with all three arms out while corpses are alive the game slows down in places (measured on the DiamondSoul ruleset: about 7 % of the frames while four corpses are out).',
    credits: [],
    params: [
      { kind: 'int', id: 'corpseHp', label: 'Corpse HP', default: 500, min: 50, max: 2000, step: 50, unit: ' HP', help: 'HP of each corpse that drops off the shell (the game: 200).' },
      { kind: 'bool', id: 'earlyLasers', label: 'All three lasers at the first break', default: true, help: 'Off: the game\'s order (one arm at the first break, the other two when the shell is gone).' },
    ],
    modules: ['legionCorpses'],
    gymTargets: ['legion'],
    experimental: true,
    design: '3.13',
  },
  {
    id: 'balore',
    code: 11,
    listItem: 11,
    listText: 'Double Balore (or windy/bouncy)',
    title: 'Balore challenge',
    group: 'bosses',
    summary: 'Balore in a windy-or-bouncy arena after his intro (a second Balore is its own switch: Double Balore (stacked)).',
    description:
      'Balore fights in a windy or bouncy arena (rolled per seed). The "double" half of this list item is its own experimental switch below, Double Balore (stacked): a second Balore lies exactly on top of the first from the start (a plain second Balore crashes the game; that switch has fixes in his code). Both can be on together. (The earlier second-round and side-by-side variants are retired.)',
    credits: [XANTHUS_EFFECTS],
    params: [
      roomEffectParam('random'),
      { kind: 'bool', id: 'double', label: 'Second Balore', default: false, locked: 'Its own switch now: Double Balore (stacked), experimental, under Boss challenges.' },
    ],
    modules: ['roomEffects'],
    optionalModules: { roomEffects: 'roomEffect' },
    gymTargets: ['balore'],
    vendor: 'xanthus',
    retired:
      "the Balore challenge (windy / bouncy arena) was retired on 2026-10-22: Balore's challenge is Double Balore (stacked) now; the link's Balore arena effect is off.",
    design: '3.12',
  },
  {
    id: 'doubleBalore',
    code: 17,
    listItem: null,
    listText: null,
    title: 'Double Balore (second round)',
    group: 'bosses',
    summary: 'When Balore falls, a second Balore takes his place; one orb and one soul after the second.',
    description:
      'Two Balores, one after the other. They cannot fight at the same time (in the emulator a second Balore crashed the game as soon as his hands appeared, and two of them fill every room slot), so when the first has faded out, a second one flies in on the same spot, by default with his full HP (a smaller share can be set), and fights the whole pattern again (no cutscene: his hands fly in and he descends). ' +
      'His second phase (eye beams, flares, floor flames) starts at 1999 HP or less in each round, so at the default 100% the second round is a full rematch, both phases; with a share at or below 1999 HP (45% or less of the 4000 in the game) the second Balore starts in his second phase. ' +
      'Only the second death gives the orb and the soul and opens the doors; each Balore gives his EXP. ' +
      "Works with the Balore challenge's windy or bouncy arena: it stops at the first Balore's killing blow and runs again as soon as the second appears (during his entry, about 2 s before he attacks). " +
      'Experimental: watch for graphics glitches. (The "double" half of DiamondSoul list item 11, "Double Balore (or windy/bouncy)".)',
    credits: [],
    params: [
      {
        kind: 'int',
        id: 'hpPercent',
        label: 'Second Balore HP',
        default: 100,
        min: 10,
        max: 100,
        step: 5,
        unit: '%',
        help: "Share of Balore's HP in this ROM (4000 in the game; Fuse's stat randomizer may change it). 100% = the same HP as the first. His second phase starts at 1999 HP or less in every round.",
      },
    ],
    modules: ['doubleBalore'],
    gymTargets: ['balore'],
    experimental: true,
    retired:
      'Double Balore (second round) was retired on 2026-10-20 after the play-test (its test build is replaced by Double Balore (stacked)); it is off, and the rest of the link applies.',
    design: '3.12',
  },
  {
    id: 'doubleBaloreTogether',
    code: 18,
    listItem: null,
    listText: null,
    title: 'Double Balore (stacked)',
    group: 'bosses',
    summary: 'A second Balore lies exactly on top of the first from the start; one orb and one soul when both are dead.',
    description:
      'Two Balores at once, one on top of the other. When the first Balore appears, a second one comes with him (no cutscene), by default with his full HP (a smaller share can be set), on the same spot and not mirrored: the two faces move as one and are drawn as one, and the hits that reach that face (the eye) reach both. Each has his own pair of fists from the same two places, and each pair punches on its own timing: the second one\'s fists choose their strikes from their own random stream (fixed per seed; the first one\'s use the game\'s, as always), so the two pairs come down at different moments and in different places and only now and then meet exactly. Both turn to the second phase together, when both are at 1999 HP or less (one there first keeps fighting in the first phase, fists and all, until the other gets there, and the one whose fists are home first waits for the other\'s); then each has his own flares, eye beams and floor flames at the game\'s own rate, both at the same time. ' +
      'The fight counts as won only when both are dead: then exactly one orb and one soul appear and the doors open; each Balore gives his EXP. ' +
      "This needs changes to how Balore uses the room's colour palettes (two Balores share one set of colours, and one fading no longer fades the other) and room for two second phases: a Balore's fists, hidden for good once he turns, are cleared away, and when the room's entity slots run short his eye beams and floor flames take free particle slots, so every one of them appears (none is silently skipped, which would make the fight easier). " +
      "The Game Boy Advance can draw only so many sprites on one line of the screen: while both are up, a face sprite of the second that would be drawn exactly over the same sprite of the first (same place, same picture) is drawn once (a fist or arm only while the two of that side are the same in every respect, their hitboxes included: then they are one threat), sprites wholly off the screen are dropped, and in the second phase, on a screen line that is still too full, the purely visual ones (smoke puffs, sparks, then the flare at a Balore's eye) are left out of that frame; floor flames, eye beams, fists and the face itself never are. " +
      "The dust of the second one's fist slams is left out (the first one's is shown as in the game). " +
      "Known cosmetic limits: with four fists swinging on their own, the face loses a few screen lines (mostly at its lower edge) in about a fifth of the first-phase frames, and a fist or arm in about 1-3 % (measured; the GBA cannot draw eight big rotating sprites and the face on one line, and no fist is ever left out to make room); in the second phase the face loses lines now and then while both eye beams sweep (in about 4 % of the frames above 999 HP, 9 % at 999 HP or less); with both in the second phase the smoke puffs of the floor flames are thinned, and the flare at a Balore's eye blinks for a few frames now and then; a Balore killed while the other one's fists are out cannot fade out (all four colour palettes of the room are in use), so he stays lit through his explosion and vanishes at its end. " +
      "The game slows down in the second phase while both eye beams sweep: about 4 % of the frames above 999 HP and about 18 % at 999 HP or less (measured with the bot hitting; the first phase about 1-2 %); with the speed roll making Balore faster the floor flames alone fill the screen lines at 999 HP or less and it slows down further. " +
      'Experimental: watch for wrong colours, missing parts, flicker and slowdown. It replaces the side-by-side placement (its first phase was not beatable) and Double Balore (second round). (The "double" half of DiamondSoul list item 11, "Double Balore (or windy/bouncy)".)',
    credits: [],
    params: [
      {
        kind: 'int',
        id: 'copyHpPercent',
        label: 'Second Balore HP',
        default: 100,
        min: 10,
        max: 100,
        step: 5,
        unit: '%',
        help: "Share of Balore's HP in this ROM (4000 in the game; Fuse's stat randomizer may change it). 100% = the same HP as the first. Both turn to their second phase together, once both are at 1999 HP or less: with a smaller share the second one gets there first and waits in the first phase (every hit still reaches both, so at 45% or less of 4000 he falls in the first phase).",
      },
      {
        kind: 'choice',
        id: 'placement',
        label: 'Where they stand',
        default: 'stacked',
        choices: [
          { value: 'mirrored', label: 'Side by side: the first moves left, the second stands right (retired)' },
          { value: 'offset', label: 'The first on his spot, the second beside him (retired)' },
          { value: 'stacked', label: 'Stacked: the second exactly on top of the first' },
        ],
        retired: DBT_STACKED_ONLY,
      },
      {
        kind: 'bool',
        id: 'mirror',
        label: 'Mirror the second Balore (open eye on the other side)',
        default: false,
        retired: DBT_STACKED_ONLY,
      },
      {
        kind: 'choice',
        id: 'throttle',
        label: 'Second phase: eye-beam throttle',
        default: 'off',
        testOnly: true,
        choices: [
          { value: 'normal', label: 'Normal: they take turns (one eye beam at a time) and a beam waits for 18 free room slots (about half the game\'s rate)' },
          { value: 'light', label: 'Light: they take turns (one eye beam at a time), no slots kept free' },
          { value: 'strict', label: "Strict: as normal, and a beam also waits until the other's floor flames are gone (fewest beams)" },
          { value: 'off', label: "Off: each fires at his own rate, as in the game (the default)" },
        ],
        help: "A test comparison. Off (the default): each Balore fires his eye beams at the game's own rate (one every 128 frames, every 80 at 999 HP or less), at the same time as the other, and every beam and floor flame appears. The other levels make the two take turns (never two eye beams at once; when both are due, the one that has waited longer goes first), which lowers each one's rate below the game's (measured per Balore in a minute: normal 14, light 23, strict 11; one Balore alone 27, or 43 at 999 HP or less). A due beam waits at most 4 seconds for room slots (strict: and flames), plus about 1 second for the other's sweep.",
      },
    ],
    modules: ['doubleBaloreTogether'],
    gymTargets: ['balore'],
    experimental: true,
    // (no exclusion any more: Double Balore (second round), which shares the spawn record, is retired and never on)
    design: '3.12',
  },
  {
    id: 'grahamSpeed',
    code: 12,
    listItem: 12,
    listText: 'Graham always +Speed?',
    title: 'Graham always faster',
    group: 'bosses',
    summary: 'Graham always fights at a fixed + speed tier, with or without the speed roll.',
    description:
      'Graham (his fighting body, hands and attack patterns, both forms) runs faster for the whole fight. The intro dialogue and the post-kill sequence stay at normal speed. ' +
      'Not combined with Kaizo Graham, which has its own final-form speed-up.',
    credits: [XANTHUS_SPEED],
    params: [
      {
        kind: 'choice',
        id: 'percent',
        label: 'Speed',
        default: '50',
        choices: [
          { value: '25', label: '+25%' },
          { value: '50', label: '+50%' },
          { value: '75', label: '+75%' },
          { value: '100', label: '+100% (double speed)' },
        ],
      },
    ],
    modules: ['enemySpeed'],
    gymTargets: ['graham'],
    // (no exclusion any more: retired, never on; Kaizo Graham's final form has its own speed-up)
    retired:
      "Graham always faster was retired on 2026-10-22: Graham's challenge is Kaizo Graham (his final form at +25% speed) now; the link's Graham speed-up is off.",
    design: '3.9',
  },
  {
    id: 'kaizoGraham',
    code: 16,
    listItem: null,
    listText: null,
    title: 'Kaizo Graham (fusecv)',
    group: 'bosses',
    summary: "fusecv's Kaizo Graham: new spinning-fireball patterns once Graham's first form is beaten, quicker attacks before that, and his final form at +25% speed.",
    description:
      "Links fusecv's Kaizo Graham patch (the published relink objects, unchanged) into the ROM. Phase 2 (the spinning fireballs he throws once his first form is beaten): each volley is a spread of 3 to 6 fireballs with varied spin and speed, and 40 frames later a faster spread of 3 or 4 crosses it; the wind-up sometimes sounds different. " +
      'Phase 1 (the final version only): a much shorter pause after a shot before he teleports, slightly shorter ones elsewhere, and his fireballs start fast and curve up or down. ' +
      'Phase 3 (his final form, after the transformation): +25% speed (an extra update on 5 of every 20 frames for its body, head, hands and attacks); phases 1 and 2, the transformation and his defeat run at normal speed. ' +
      'The speed roll never changes Graham. ' +
      "It needs fusecv's patch file: this site includes the final version's file; for the earlier 0927 version, load your copy in this card.",
    credits: [{ who: 'fusecv', what: 'the Kaizo Graham patch and fights (the published relink objects, linked unchanged)', module: 'kaizoGraham', thirdParty: true }, XANTHUS_SPEED],
    params: [
      {
        kind: 'choice',
        id: 'variant',
        label: 'Patch version',
        default: 'final',
        choices: [
          { value: 'final', label: "graham_kaizo20250930.tar: both phases (fusecv's final version)" },
          { value: 'phase2', label: 'graham2_kaizo20250927.tar: phase 2 only (needs that file)' },
          { value: 'finalPhase2', label: 'Phase 2 only, from the 0930 file (test)', testOnly: true },
        ],
        help: "The 0930 file is fusecv's final patch (the phase 2 patterns plus phase 1 tweaks). The 0927 file is the earlier phase-2-only version; it is used only when you have it.",
      },
      {
        kind: 'choice',
        id: 'finalSpeed',
        label: 'Final form speed',
        default: '25',
        choices: [
          { value: '25', label: '+25% (125% speed, his final form only)' },
          { value: 'off', label: 'Normal speed (test comparison)', testOnly: true },
        ],
        help: "Graham's final form (phase 3) runs at 125% speed; his first form, its fireball phase, the transformation and his defeat keep the normal speed.",
      },
    ],
    modules: ['kaizoGraham', 'enemySpeed'],
    optionalModules: { enemySpeed: 'finalSpeed' },
    gymTargets: ['graham'],
    relinkPatch: { param: 'variant', files: { final: 'graham_kaizo20250930', phase2: 'graham2_kaizo20250927', finalPhase2: 'graham_kaizo20250930' } },
    design: '3.9',
  },
  {
    id: 'juliusTwin',
    code: 13,
    listItem: 13,
    listText: 'Second Julius at 500HP?',
    title: 'Second Julius',
    group: 'bosses',
    summary: 'At 500 HP a second Julius with 500 HP joins (it never casts Grand Cross); the fight ends when both are beaten.',
    description:
      "When Julius drops to the threshold, a second Julius appears on the other side of the room (no intro) with its own HP: by default 500 HP; a share of Julius's HP in this ROM (100%: a full copy) can be set instead. The real Julius holds at 1 HP while the twin lives, so the defeat scene plays once, after both. " +
      "The second Julius never casts Grand Cross; it fights like Julius after his Grand Cross from the start. Julius keeps his own single Grand Cross (below a third of his HP): while it runs or is still due, the second Julius waits and joins when it is over. " +
      'The fallback mode refills Julius once at the threshold instead, with no twin. ' +
      'The second Julius falls with a short flicker, gives no EXP or items and does not trigger the QoL gear reset. ' +
      'Both Juliuses share one graphics slot in the game; when their frames need different graphics pages they are drawn in turns, frame by frame (a light flicker) instead of with scrambled tiles.',
    credits: [],
    params: [
      {
        kind: 'choice',
        id: 'mode',
        label: 'Mode',
        default: 'twin',
        // 'twin' = the fixed-HP twin, the default again since 2026-10-20 (the user's decision: 500 HP when he spawns);
        // 'twinShare' was the default of 2026-10-19. Links carry the mode explicitly, so old links keep theirs. New
        // values are appended.
        choices: [
          { value: 'twin', label: 'A second Julius joins, with the fixed HP below' },
          { value: 'refill', label: 'Julius refills his HP once (fallback)' },
          { value: 'twinShare', label: "A second Julius joins, with a share of Julius's HP (100%: a full copy)" },
        ],
        help: "The fixed HP (default 500) is an absolute number, the same on every seed. The share follows Julius's HP in this ROM (6000 in the game; Fuse's stat randomizer may change it).",
      },
      {
        kind: 'int',
        id: 'threshold',
        label: 'Threshold',
        default: 500,
        min: 100,
        max: 3000,
        step: 50,
        unit: 'HP',
        help: "Absolute HP, also when Fuse scales Julius's HP. Julius casts his own Grand Cross once, below a third of his HP (2000 in the game): with a threshold below that he casts it first and the second Julius joins when it is over. With a threshold at or above that line the second Julius joins first, and Julius casts his Grand Cross later while it stands.",
      },
      {
        kind: 'int',
        id: 'twinHp',
        label: 'Fixed HP of the second Julius (or the refill amount)',
        default: 500,
        min: 100,
        max: 3000,
        step: 50,
        unit: 'HP',
        help: 'Used by the mode "with the fixed HP below" and by the refill mode (added to his HP once).',
      },
      {
        kind: 'int',
        id: 'twinHpPercent',
        label: 'Second Julius HP (share)',
        default: 100,
        min: 10,
        max: 100,
        step: 5,
        unit: '%',
        help: "Share of Julius's HP in this ROM, used by the share mode. 100% = the same HP as Julius.",
      },
    ],
    modules: ['juliusTwin'],
    gymTargets: ['julius'],
    design: '3.10',
  },
  {
    id: 'weaponPerKill',
    code: 14,
    listItem: 14,
    listText: 'Different starting weapon at every boss kill',
    title: 'New weapon at every boss kill',
    group: 'gear',
    summary: 'Each boss kill gives Soma a different weapon, fixed per seed by boss.',
    description:
      "After each boss kill (Julius and Graham included) Soma gets the weapon the seed rolled for that boss, so the order depends on your route and a reload or a re-kill gives the same weapon (the option \"by kill number\" gives the next weapon of one list instead: kill 1, kill 2, ...). " +
      "The pool is Fuse's starting-weapon tier without the OP weapons; every weapon of it keeps its vanilla attack, name and icon even when Fuse's weapon stat shuffle is on. " +
      "With the QoL gear reset the new weapon also becomes the weapon the reset returns to.",
    credits: [
      { who: 'dacoyaqi', what: 'the CopperSoul QoL gear reset this builds on' },
      { who: 'Xanthus', what: 'the safe moment to swap a weapon (no swing in progress), from the attack shuffle of Aria of Sorrow Reprise (idea only; our own code)' },
    ],
    params: [
      {
        kind: 'choice',
        id: 'order',
        label: 'Which weapon when',
        // 'byBoss' since 2026-10-24 (the site owner's decision; 'byKill' before). A link carries every parameter of a mod
        // that is on, so an older link keeps its explicit 'byKill'.
        default: 'byBoss',
        choices: [
          { value: 'byKill', label: 'Fixed per seed by kill number' },
          { value: 'byBoss', label: 'Fixed per seed by boss (route-dependent)' },
          { value: 'roll', label: 'Random at the moment of the kill (test)', testOnly: true },
        ],
      },
      {
        kind: 'choice',
        id: 'pool',
        label: 'Weapon pool',
        default: 'starter',
        choices: [
          { value: 'starter', label: "Fuse's starting-weapon tier" },
          { value: 'escalate', label: 'Better tiers for later kills' },
          { value: 'any', label: 'Any weapon' },
        ],
      },
      {
        kind: 'int',
        id: 'atkFloorPercent',
        label: 'Skip weapons below this share of their normal attack',
        default: 50,
        min: 0,
        max: 100,
        step: 5,
        unit: '%',
        retired:
          "the weapons handed out at boss kills keep their vanilla stats now (since 2026-10-20), so none can come with a cut attack; the link's attack floor is ignored.",
      },
      { kind: 'bool', id: 'mirror', label: 'The QoL gear reset returns to the newest weapon', default: true },
      { kind: 'bool', id: 'countJulius', label: 'Julius counts as a kill', default: true },
      { kind: 'bool', id: 'showName', label: 'Show the weapon name', default: true },
      { kind: 'bool', id: 'sound', label: 'Play a sound', default: true },
      { kind: 'bool', id: 'own', label: 'Add the weapon to the inventory (like the starting weapon)', default: true },
      {
        kind: 'choice',
        id: 'excludeOp',
        label: 'Leave out the OP weapons (IronSoul list)',
        default: 'auto',
        choices: [
          { value: 'auto', label: 'Only with better tiers for later kills' },
          { value: 'on', label: 'Always' },
          { value: 'off', label: 'Never' },
        ],
        retired: "the OP weapons (IronSoul list) are never handed out at a boss kill now (since 2026-10-20); the link's choice is ignored.",
      },
      { kind: 'bool', id: 'countGraham', label: 'Graham counts as a kill', default: true },
    ],
    modules: ['weaponPerKill'],
    gymTargets: ['creakingSkull', 'julius', 'graham'],
    design: '3.5',
  },
  {
    // added 2026-10-24 (the site owner's request): the weapon module's second consumer (its own option block and RAM
    // block, the kill detection shared); its own switch, so the weapon, the armor, both or neither can be on
    id: 'armorPerKill',
    code: 27,
    listItem: null,
    listText: null,
    title: 'New armor at every boss kill',
    group: 'gear',
    summary: 'Each boss kill gives Soma a different body armor, fixed per seed by boss.',
    description:
      "After each boss kill (Julius and Graham included) Soma puts on the body armor the seed rolled for that boss, so the order depends on your route and a reload or a re-kill gives the same armor (the option \"by kill number\" gives the next armor of one list instead). " +
      "The pool is Fuse's starting-armor tier, without your starting armor and the five Top armors (Dracula's Tunic, Eversing, Death's Robe, Demon's Mail, Blocking Mail); accessories never change. " +
      "With the weapon switch on too, its name pops up first and the armor's a moment later. With the QoL gear reset the new armor also becomes the armor the reset returns to.",
    credits: [
      { who: 'dacoyaqi', what: 'the CopperSoul QoL gear reset this builds on' },
      { who: 'Xanthus', what: 'the safe moment to swap a weapon (no swing in progress), from the attack shuffle of Aria of Sorrow Reprise (idea only; our own code)' },
    ],
    // the parameter order is fixed once published (the link codec reads them by position)
    params: [
      {
        kind: 'choice',
        id: 'order',
        label: 'Which armor when',
        default: 'byBoss',
        choices: [
          { value: 'byKill', label: 'Fixed per seed by kill number' },
          { value: 'byBoss', label: 'Fixed per seed by boss (route-dependent)' },
          { value: 'roll', label: 'Random at the moment of the kill (test)', testOnly: true },
        ],
      },
      {
        kind: 'choice',
        id: 'pool',
        label: 'Armor pool',
        default: 'starter',
        choices: [
          { value: 'starter', label: "Fuse's starting-armor tier" },
          { value: 'escalate', label: 'Better tiers for later kills (never Top)' },
          { value: 'any', label: 'Any body armor but the Top tier' },
        ],
      },
      { kind: 'bool', id: 'mirror', label: 'The QoL gear reset returns to the newest armor', default: true },
      { kind: 'bool', id: 'countJulius', label: 'Julius counts as a kill', default: true },
      { kind: 'bool', id: 'countGraham', label: 'Graham counts as a kill', default: true },
      { kind: 'bool', id: 'showName', label: 'Show the armor name', default: true },
      { kind: 'bool', id: 'sound', label: 'Play a sound', default: true },
      { kind: 'bool', id: 'own', label: 'Add the armor to the inventory (like the starting armor)', default: true },
    ],
    modules: ['weaponPerKill'],
    gymTargets: ['creakingSkull', 'julius', 'graham'],
    design: '3.5',
  },
  {
    // added 2026-10-25 (the site owner's request): the share of a Curse-weak enemy's current HP that one of Soma's
    // Curse hits adds, set or rolled per seed (1-50 %); off and vanilla in every preset
    id: 'curseDamage',
    code: 28,
    listItem: null,
    listText: null,
    title: 'Curse damage',
    group: 'gear',
    summary: "How much of a Curse-weak enemy's HP Soma's Curse attacks take (the game: 25 %), set or rolled per seed.",
    description:
      "In the game, when one of Soma's Curse attacks (Muramasa, the Siren soul, or a weapon Fuse gave the Curse element) hits an enemy that is weak to Curse, " +
      "the hit takes an extra quarter of the enemy's current HP. This sets that share from 1 % to 50 % of the current HP, or rolls it per seed (shown in the spoiler). " +
      "It changes only Soma's hits on Curse-weak enemies (Manticore among the bosses; Fuse's enemy stat option can make others weak to Curse); damage to Soma is unchanged. " +
      "At 25 % the ROM keeps the game's code.",
    credits: [],
    // the parameter order is fixed once published (the link codec reads them by position)
    params: [
      {
        kind: 'choice',
        id: 'mode',
        label: 'Share of the HP',
        default: 'fixed',
        choices: [
          { value: 'fixed', label: 'The percentage below' },
          { value: 'seed', label: 'Rolled per seed (1-50 %)' },
        ],
        help: 'The roll is drawn either way; when it is used, the percentage below is ignored.',
      },
      { kind: 'int', id: 'percent', label: 'Curse damage', default: 25, min: 1, max: 50, step: 1, unit: '%', help: "Percent of the Curse-weak enemy's current HP each Curse hit adds. 25 % is the game's." },
    ],
    modules: ['curseDamage'],
    gymTargets: ['manticore'],
    design: '3.14',
  },
  {
    // added 2026-10-28 (the site owner's request): the game's curse for as long as Soma holds the Scimitar; off in every
    // preset
    id: 'scimitarCurse',
    code: 29,
    listItem: null,
    listText: null,
    title: 'Curse of Scimitar',
    group: 'gear',
    summary: 'While Soma holds the Scimitar he is cursed (as by an Ectoplasm), and the curse lasts until he replaces it.',
    description:
      "As soon as Soma has the Scimitar equipped he is cursed with the game's own curse, the one an Ectoplasm's touch gives: its sound and effect, and while it lasts his MP drains and does not regenerate. " +
      "It does not run out while he holds the Scimitar, and an Uncurse Potion only lifts it for a moment. Replacing the Scimitar (any other weapon) ends it at once. " +
      "It does not matter how the Scimitar came: the equip menu, a Scimitar as Fuse's starting weapon, the QoL gear reset or a weapon per kill.",
    credits: [],
    params: [],
    modules: ['scimitarCurse'],
    gymTargets: ['creakingSkull'],
    design: '3.15',
  },
  {
    // added 2026-11-07 (the site owner's request): fusecv's JB-X idea (Julius Belmont - X, after Metroid Fusion's SA-X)
    // as our own module; off in every preset
    id: 'jbx',
    code: 30,
    listItem: null,
    listText: null,
    title: 'JB-X',
    group: 'enemies',
    summary: 'Julius hunts Soma: a few seconds after Soma enters a room, Julius turns up on the spot where Soma stood.',
    description:
      "Based on fusecv's JB-X patch for Fuse (Julius Belmont - X, named after the SA-X of Metroid Fusion), rebuilt here with our own code. " +
      'Half a second after Soma comes into a room the game notes where he stands; two seconds later Julius appears on that spot, straight into his fight with no intro, and stays until Soma leaves the room or beats him. ' +
      'Every room (the default) leaves out the boss rooms and the warp rooms. One room per area picks one room in each of the 13 areas per seed; one area picks a single area per seed, and Julius appears in its rooms only. The two rolled modes skip boss, cutscene, warp and transition rooms, and the spoiler names what was rolled. ' +
      "What this version changes from the patch: no Julius in boss or warp rooms; beating him counts for the rest of the seed (he never comes back to that room, or to that area in the one-area mode), and the save keeps it; he burns away like a common enemy, with no defeat scene, no music change, no EXP or items and no QoL gear reset; " +
      'he no longer leaves the boss-fight flag on after he appears, and he waits until a cutscene is over and his colours have a free palette slot. ' +
      "His stats are separate from the boss fight's: when the Fuse settings randomize the enemy stats, this Julius gets a roll of his own per seed (HP, attack, defence, weaknesses and resistances; only the last two when Fuse rolls the elements alone), and his name shows as JB-X with his own tags. " +
      "The roll of Julius Belmont's boss fight in the Floating Garden is a different one and stays unseen until that fight; beating JB-X then leaves Julius's Enemy Data entry empty, and only the Garden fight fills it. The spoiler has a line with JB-X's roll. " +
      "With the game's own enemy stats both are the vanilla Julius. " +
      'Leave the JB-X IPS out when this is on.',
    credits: [{ who: 'fusecv', what: 'the JB-X idea and the original JB-X patch (aos_jb-x.ips) this follows (our own code)' }],
    experimental: true,
    // the parameter order and the order of its choices are fixed once published (the link codec stores the index)
    params: [
      {
        kind: 'choice',
        id: 'mode',
        label: 'Where Julius appears',
        default: 'everyRoom',
        choices: [
          { value: 'everyRoom', label: 'Every room' },
          { value: 'roomPerArea', label: 'One room per area' },
          { value: 'oneArea', label: 'One area' },
        ],
        help: 'Every room leaves out boss and warp rooms. One room per area and one area are rolled per seed (shown in the spoiler) from the rooms that are no boss, cutscene, warp or transition room; the Underground Cemetery counts as its own area.',
      },
    ],
    modules: ['jbx'],
    gymTargets: ['creakingSkull'],
    design: '3.16',
  },
  {
    id: 'gym',
    code: 15,
    listItem: null,
    listText: null,
    title: 'Boss gym',
    group: 'practice',
    summary: 'Practice the boss fights: hold L+R, pick a boss with Left/Right, press Down to stand at its door with a stage loadout. The ROM is named -DSTEST and must never be used for races.',
    description:
      'Adds the in-ROM test controls: hold L+R for half a second, then Left/Right picks a boss (its name pops up), Down teleports in front of its door with the loadout of its stage, Up sets the boss to its test HP during a fight (press it again after the boss changes form: the first form of Graham heals itself when it starts its fireball phase), A refills HP/MP and B switches the other DiamondSoul effects off and on for a side-by-side comparison ' +
      "(every frame hook and the speed change; Hard-mode Death's sickle rate is a fixed ROM change and stays). " +
      'A ROM with the gym is a practice build: it is named -DSTEST and must never be used for races.',
    credits: [],
    params: [
      {
        kind: 'choice',
        id: 'autoTarget',
        label: 'Teleport on a new game to',
        default: 'none',
        choices: [
          { value: 'none', label: 'Nowhere (use the controls)' },
          ...DS_BOSS_IDS.map((b) => ({ value: b, label: dsBoss(b)!.name })),
          { value: 'chaosCore', label: 'Chaos core (phase 2)' },
        ],
      },
      {
        kind: 'choice',
        id: 'loadout',
        label: 'Loadout',
        default: 'stage',
        choices: [
          { value: 'stage', label: "The target's stage (early / mid / late)" },
          { value: 'early', label: 'Early' },
          { value: 'mid', label: 'Mid' },
          { value: 'late', label: 'Late' },
          { value: 'weak', label: 'Weak (starting knife, level 1)' },
        ],
      },
      { kind: 'bool', id: 'god', label: 'God mode', default: false },
      { kind: 'bool', id: 'mailbox', label: 'Mailbox for the emulator scripts', default: true, testOnly: true },
    ],
    modules: ['gym'],
    gymTargets: DS_BOSS_IDS,
    testOnly: true,
    practice: true,
    design: '4',
  },
];

export const DS_MOD_IDS: readonly DsModId[] = DS_MODS.map((m) => m.id);

export function dsMod(id: string): DsModDef | undefined {
  return DS_MODS.find((m) => m.id === id);
}

export function dsModByCode(code: number): DsModDef | undefined {
  return DS_MODS.find((m) => m.code === code);
}

export const DS_GROUPS: readonly { id: DsGroup; title: string }[] = [
  { id: 'chaos', title: 'Chaos' },
  { id: 'bosses', title: 'Boss challenges' },
  { id: 'arenas', title: 'Arena effects for the other bosses' },
  { id: 'enemies', title: 'Enemies' },
  { id: 'gear', title: 'Gear' },
  { id: 'test', title: 'Test build (dev only)' },
  { id: 'practice', title: 'Practice' },
];

/**
 * Mods that deliver a list item besides (or instead of) the item's own mod. Items 4 and 5 (arena effects, swarms) are
 * the four boss challenges with a swarm and an arena effect since their own switches were retired (2026-10-22); item
 * 10's challenge is Legion: tough corpses, early lasers; item 11's "double" half is Double Balore (stacked) (the
 * second-round switch doubleBalore is retired since 2026-10-20); item 12's Graham speed-up is Kaizo Graham's final form.
 */
const LIST_ITEM_EXTRA: Readonly<Record<number, readonly DsModId[]>> = {
  4: ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'],
  5: ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'],
  10: ['legionCorpses'],
  11: ['doubleBaloreTogether'],
  12: ['kaizoGraham'],
};

/** The DiamondSoul list, item by item, and the mods that implement each item (a retired item mod is left out). */
export const DS_LIST_ITEMS: readonly { item: number; text: string; mods: readonly DsModId[] }[] = DS_MODS.filter((m) => m.listItem !== null)
  .map((m) => ({ item: m.listItem!, text: m.listText!, mods: [...(m.retired ? [] : [m.id]), ...(LIST_ITEM_EXTRA[m.listItem!] ?? [])] as DsModId[] }))
  .sort((a, b) => a.item - b.item);

// ------------------------------------------------------------------------------------------------ test status
export interface DsModStatus {
  /** The engine writes this mod's effect (false: switching it on changes nothing yet). */
  readonly implemented: boolean;
  readonly status: DsTestStatus;
  readonly note: string;
}

const STATUS = testStatus as unknown as { mods: Record<string, { implemented: boolean; status: DsTestStatus; note?: string }> };

/** Implementation and test status of a mod (src/core/diamond/test-status.json; "human-tested" is set only by the user). */
export function dsModStatus(id: DsModId): DsModStatus {
  const s = STATUS.mods[id];
  return { implemented: s?.implemented === true, status: s?.status ?? 'untested', note: s?.note ?? '' };
}

export const DS_TEST_STATUS_LABEL: Readonly<Record<DsTestStatus, string>> = {
  untested: 'untested',
  'emulator-smoke': 'emulator smoke-tested',
  'human-tested': 'human-tested',
};

/** One stop of a mod's boss-gym route: the target's name as the in-game gym shows it, and its loadout stage. */
export interface DsGymStop {
  readonly name: string;
  readonly stage: DsStage;
}

/** Where the boss gym takes a tester for this mod (the card's and the docs' "Boss gym:" line). */
export function dsGymRoute(def: DsModDef): DsGymStop[] {
  return def.gymTargets.map((b) => ({ name: def.gymTargetLabels?.[b] ?? dsBoss(b)!.name, stage: dsBoss(b)!.stage }));
}

/** Default value of one parameter (a fresh copy for arrays and maps). */
export function paramDefault(p: DsParamDef): DsParamValue {
  if (p.kind === 'multi') return [...p.default];
  if (p.kind === 'bossMap') return { ...p.default };
  return p.default;
}

/** The modules a mod needs with these parameter values (optional modules dropped while their parameter is 'off'). */
export function modulesNeeded(def: DsModDef, params: Readonly<Record<string, DsParamValue>>): string[] {
  const opt = def.optionalModules ?? {};
  return def.modules.filter((m) => opt[m] === undefined || params[opt[m]!] !== 'off');
}

/**
 * `modules` plus the companion modules (DsModDef.companionModules) of the shared modules among them, as far as their
 * owner's parameters (`paramsOf(owner id)`) switch them on: e.g. the room-effect module brings the "Windy" / "Bouncy"
 * label while Windy / bouncy arenas' `label` is on, for whichever mod uses the room-effect module.
 */
export function withCompanionModules(modules: readonly string[], paramsOf: (id: DsModId) => Readonly<Record<string, DsParamValue>>): string[] {
  const out = [...modules];
  for (const m of modules) {
    const owner = DS_MODS.find((d) => d.id === m);
    if (!owner?.companionModules) continue;
    for (const [c, p] of Object.entries(owner.companionModules)) if (paramsOf(owner.id)[p] === true && !out.includes(c)) out.push(c);
  }
  return out;
}

/** Label of a choice value of a choice / multi / bossMap parameter. */
export function choiceLabel(p: DsParamDef, value: string): string {
  if (p.kind !== 'choice' && p.kind !== 'multi' && p.kind !== 'bossMap') return value;
  return p.choices.find((c) => c.value === value)?.label ?? value;
}

/** Display of an int parameter ("0.50 px/frame", "70 %", "500 HP"). */
export function formatIntParam(p: DsIntParam, v: number): string {
  const n = p.scale ? (v / p.scale).toFixed(p.decimals ?? 2) : String(v);
  return p.unit ? (p.unit === '%' ? `${n}%` : `${n} ${p.unit}`) : n;
}
