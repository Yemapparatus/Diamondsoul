// Versions written into share links and spoiler logs.

/** Working name of the combined tool. */
export const APP_NAME = 'DiamondSoul';

/**
 * Our share-link version (`dv=`). Bump it whenever any layer we own changes its output for the same
 * settings, so old links can be flagged like Fuse flags a different `v=`.
 *
 * 2: the DiamondSoul mods write their effects (dv=1 had the DiamondSoul framework only: a dso= link changed nothing).
 * 3 (2026-10-20, after the first play-test): the same dso= gives a different ROM for mods in the ruleset (the speed
 *   roll's 20-frame module and its 115-125 % / 50-75 % tiers, regular enemies only; Kaizo Graham's final-form +25 %,
 *   an appended parameter that an older link takes at its default; the second Julius's graphics-page multiplexer).
 * 4 (2026-10-20, after the second play-test): the same dso= gives a different ROM whenever an arena effect is on (the
 *   "Windy" / "Bouncy" text label, Windy / bouncy arenas' appended shared parameter `label`, on by default, so an older
 *   link takes it on). The default patch order became QoL first, but every link carries its `order`, so no link
 *   changes because of that.
 * 5 (2026-10-21, after the third play-test): the same dso= gives a different ROM whenever the enemy speed roll is on
 *   (Creaking Skull, Manticore, Great Armor and Big Golem take their type's roll in their boss fight too, with type-level
 *   name tags; the speed module's code changed). No parameter changed, so a dv=4 link decodes to the same settings and
 *   only gets the "different version" warning.
 * 6 (2026-10-22, after the fourth play-test round's to-do list): the same dso= gives a different ROM whenever the enemy
 *   speed roll is on (faster types at 125-150 % instead of 115-125 %; the allplus test profile at 150 %) or the second
 *   Julius is on (he never casts Grand Cross and does not join while Julius's own Grand Cross runs or is due). No
 *   parameter changed, so a dv=5 link decodes to the same settings and only gets the "different version" warning.
 * 7 (2026-10-23, the first public release): the same dso= gives a different ROM whenever the enemy speed roll is on
 *   (the speed module's fast path: the same speeds, different code bytes), or the speed roll, Spiral DVD Chaos or
 *   Kaizo Graham is on (their credit lines in the ROM's DiamondSoul credit text). No parameter changed, so a dv=6 link decodes to the same settings and only
 *   gets the "different version" warning. From this release on, a change to an experimental mod's output bumps dv too.
 * 8 (2026-10-24, the armor per kill): the same dso= gives a different ROM whenever the weapon per kill is on (its module
 *   got a second consumer, the new "New armor at every boss kill": other code bytes, the same weapons), and the
 *   weapon's `order` defaults to byBoss. A link carries every parameter of a mod that is on, so a dv=7 link with the
 *   weapon on keeps its explicit byKill and only gets the "different version" warning; the DiamondSoul preset (the
 *   ruleset) now turns the armor on too, so a dv=7 ruleset link decodes to its own settings, without the armor.
 * 9 (2026-11-06, Zombie swarms): the same dso= gives a different ROM whenever a boss has a swarm (the swarm module's
 *   option block got a fifth kind record, and "Random kind" rolls one of five kinds instead of four). The new kind is
 *   appended to the choice list, so a dv=8 link decodes to the same settings and only gets the "different version"
 *   warning. The two curse switches (link codes 28 and 29) and the ruleset's Death phase 2 rate (128; a link carries
 *   every parameter of a mod that is on) needed no bump.
 * 10 (2026-11-07, the speed wrapper's stack rule; a reboot seen live on the site owner's stream): the same dso= gives a
 *   different ROM whenever the enemy speed roll or Kaizo Graham is on (their UpdateEntities wrapper keeps its saved
 *   registers in its RAM block instead of on the stack, so every entity update is entered at the game's own stack depth:
 *   other code bytes, the same speeds). No parameter changed, so a dv=9 link decodes to the same settings and only gets
 *   the "different version" warning.
 */
export const DS_LINK_VERSION = '10';

/**
 * Older link versions whose output is unchanged for links without the given keys: a dv=1 to dv=9 link without any
 * DiamondSoul mod setting (dso= / dsdbg=) gives the same ROM as today, so it gets no version warning.
 */
export const DS_LINK_COMPATIBLE: Readonly<Record<string, readonly string[]>> = {
  '1': ['dso', 'dsdbg'],
  '2': ['dso', 'dsdbg'],
  '3': ['dso', 'dsdbg'],
  '4': ['dso', 'dsdbg'],
  '5': ['dso', 'dsdbg'],
  '6': ['dso', 'dsdbg'],
  '7': ['dso', 'dsdbg'],
  '8': ['dso', 'dsdbg'],
  '9': ['dso', 'dsdbg'],
};

/** The QoL patcher build our engine reproduces (docs/re/qol-engine.md; last update 2025/09/01). */
export const QOL_ORIGINAL = Object.freeze({
  name: 'CopperSoul QoL patcher',
  lastUpdate: '2025/09/01',
  bundleSha256: '2a3abb45f40d19b9e6ac966c06abd15a9e4840df5ab8d5fe6b425dd9241d3b7d',
});
