// Short help for each Fuse option, written for this project (not copied from Fuse's "Option Info",
// FAQ or changelog). Facts come from docs/re/fuse-settings.md §4.2; "[I]" items there are inferred,
// so the wording below stays cautious where the behaviour is not documented. consumstat (new in 20260913,
// no Option Info section) follows docs/re/fuse-settings.json, read from the code rather than tested in game.

export const FUSE_HELP: Readonly<Record<string, string>> = {
  logic:
    'Item placement algorithm. AreaTechTiers2 is the usual choice; "Hard"/"Expert" variants may expect advanced movement tricks, ' +
    'VeryRandom variants place freely and retry until the seed is beatable, ForwardFeed aims for a chain of progression items. ' +
    'Variants without the "2" use the older logic map.',
  nodupes: 'Prevents duplicate copies of some progression items. Only the VeryRandom logics honour it.',
  panther:
    'How the Black Panther soul is handled: present most of the time with a likely duplicate (Rand70Dup), always the first progression item, ' +
    'a weighted mix, left where the game normally has it, always present, or never placed.',
  backdash: 'Start the game already able to backdash. Logic does not count on it.',
  area:
    'Map randomization: shuffle whole areas (AreaRandom), shuffle areas while keeping the difficulty curve smoother (AreaRandomLite), ' +
    'or shuffle individual doors (DoorRandom, effectively no logic). Avoid area shuffles with the Hard logics.',
  boss: 'Dead-endShuffle swaps the bosses that sit in dead ends. The story bosses keep their places.',
  enemy:
    'Replaces enemies with others. The PxMy variants limit how much harder (P) or easier (M) a replacement may be by enemy index; ' +
    'NoLimit allows anything. Rooms are not checked for fairness.',
  enemystat: 'Randomizes enemy stats, or only their elemental weaknesses and resistances.',
  enemypartial: 'Restricts enemy randomization to about half of the areas or half of the rooms. Only matters when Enemy is not Vanilla.',
  weaponstat: 'Randomizes weapon stats (attack, element, weight class). RandomExcludeStarter leaves the starting weapon untouched.',
  consumstat:
    'Random reworks potions and food: the HP amount of an item can be doubled or quadrupled (name marked "+" or "++"), halved or ' +
    'quartered ("-" or "--"), or left as it is, and each HP or MP item has a 1 in 4 chance to also give Poison, Curse or Stone ' +
    'when used. Changed items get a marked name and icon.',
  itempool: 'Which kind of pickups lie around the castle: the normal mix, souls only, or no souls.',
  weight:
    'How strongly stronger equipment is pushed towards later or harder-to-reach spots. 2.5 is standard, lower values let good gear ' +
    'show up earlier, 0 turns weighting off.',
  grahm: 'What Graham requires before the true-ending fight: the book souls, every boss, a soul/boss objective mix, or nothing.',
  kicker: 'Lets the Kicker ability be used without owning the Malphas soul (the unmodified game blocks it). Logic ignores the extra mobility.',
  startshop: "Skips the intro and opens Hammer's shop from the start, optionally with starting gold (30k or 3k).",
  shopprice: 'Randomizes shop prices within the chosen range, or makes everything free.',
  shopSouls: "Adds souls to Hammer's stock: a couple per shop upgrade, half of the stock, or souls only.",
  soulPrice: 'Price of each soul sold in the shop (only relevant when Shop Souls is not Vanilla).',
  startweap: 'Start with a random weapon from the chosen tier range instead of the normal starting weapon.',
  startarm: 'Start with random armor from the chosen tier range.',
  startacc: 'Start with the chosen accessory equipped.',
  startyellow: 'Start with the chosen yellow soul.',
  souldrop: 'Random gives each enemy a randomized soul; Vanilla keeps the souls enemies normally drop.',
  souldroprate: 'Always makes every enemy drop its soul on defeat.',
  itemdroprate: 'Boosted raises the chance that enemies drop items.',
  levelexp:
    'EXP curve: harder or easier levelling, no levelling at all (Lvl1), or levels gained only from boss kills (BossLevels4 / BossLevels6).',
  telestart: 'Holding L and pressing Select warps you back to the starting room.',
  mapassist: 'Reveals the whole map and marks breakable walls.',
  majctr: 'Shows a counter next to the HP bar with the soul canisters and books still left in the current area.',
  chaos: 'Final boss variant: Double stacks two Chaos fights on top of each other, Spiral uses a spiral attack variant.',
  eyes: 'Lets destroyed Chaos eyes come back, either the classic way or faster but weaker.',
  bigtoss: 'Every hit knocks Soma back as hard as Balore\'s punch, or with a strength that depends on MP.',
  reqallsouls: 'The door to Chaos stays shut until the Chaos Ring spot is collected, which appears only once every soul is owned.',
  soulGuaren: 'For each enemy type one specific enemy is chosen that always drops its soul (spawners excluded).',
  dropOnce: 'Each enemy drop slot can pay out only once per game.',
  hidePickups: 'Makes equipment pickups invisible; books stay visible.',
  noww: 'Resets the game instead of letting a wrong warp put you into an unconnected room.',
  obfPickups: 'Scrambles item data in the ROM so locations are harder to read out of the file. No visible in-game change.',
  palette: 'Shifts area colour palettes: a fixed hue per area, a varying hue curve, added saturation changes, or a harsh mode.',
  music: 'Randomizes music pitch within increasingly wide ranges.',
};
