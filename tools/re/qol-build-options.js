#!/usr/bin/env node
/*
 * qol-build-options.js -- builds docs/re/qol-options.json for the CopperSoul QoL patcher.
 *
 *   node tools/re/qol-build-options.js            # writes docs/re/qol-options.json
 *   node tools/re/qol-build-options.js --tables   # also prints markdown tables used in docs/re/qol-options.md
 *
 * Everything marked "runtime" is taken from tools/re/qol-harness.js (the original bundle running
 * in jsdom); the static ANNOT table below adds sections, dependencies, notes and evidence.
 * Help-text "description" fields are faithful PARAPHRASES (all facts and numbers kept); the
 * verbatim strings can be regenerated locally with `node tools/re/qol-harness.js dump`
 * (field extraInfo[].lines), which reads them from research/qol/assets/index-BvE3OyEr.js.
 */
'use strict';
const path = require('path');
const fs = require('fs');
const H = require('./qol-harness.js');
const ROOT = path.resolve(__dirname, '..', '..');
const PRETTY = 'research/pretty/qol.js';

// --------------------------------------------------------------------------- static annotations
const ANNOT = {
  rom: {
    section: 'ROM', type: 'other', uiControl: 'drop zone div.rom-reader (click opens hidden <input type=file>; drag&drop accepted)',
    values: ['any file (read as ArrayBuffer)'], default: null,
    description: 'Drop zone text switches from the "load" prompt to "ROM LOADED" and the CRC32 of the loaded file is shown under it.',
    dependsOn: null,
    notes: 'No validation of size, header or checksum: CRC32 (IEEE 802.3 polynomial, function Jn) is only DISPLAYED, as lowercase hex without zero padding. "Reset settings" keeps the loaded ROM. The download button is disabled while no ROM is loaded.',
    evidence: `${PRETTY}:10869-10882 (Jn CRC32), 10884-10946 (th drop zone), 13238-13241 (loadROM reducer), 11857-11861 (download button disabled when rom.length===0)`,
    status: 'VERIFIED (runtime e2e: drop event -> "ROM LOADED", "CRC32:4e855709" for the synthetic buffer)',
    features: ['(constructor)'],
  },
  preset: {
    section: 'Preset', type: 'enum', uiControl: 'select.preset-dropdown',
    description: null,
    dependsOn: null,
    notes: 'Changing the select dispatches setPreset; a useEffect keyed on preset then dispatches {setting:"set", value:{...aa(), <preset fields>}} which REPLACES every option (character -> Soma, stats -> Soma vanilla, all flags/bans not in the preset -> default) but keeps muteBGM, rom, outFile, checksum. Selecting "-----" (0) changes nothing else. Re-selecting the preset that is already shown does nothing (effect only fires on change) - choose "-----" first to re-apply. Manual edits after choosing a preset do not reset the dropdown. preset is NOT encoded in the share URL; loading any URL starts with preset 0.',
    evidence: `${PRETTY}:9309-9312 (ei enum), 11126-11146 (select), 13242-13245 (setPreset), 13480-13534 (preset effect)`,
    status: 'VERIFIED (runtime probes presetThenToggle / reselectSamePresetReapplies=false / selectDashesKeepsSettings)',
    features: [],
  },
  'action:reset': {
    section: 'Preset', type: 'other', uiControl: 'button.reset-settings-button "Reset settings"', values: ['click'], default: null,
    description: null, dependsOn: null,
    notes: 'Dispatches {setting:"reset"} -> state = {...state, ...aa()}: every option back to default including preset=0, character=Soma, stats; muteBGM is re-read from localStorage (so it survives); the loaded ROM is kept.',
    evidence: `${PRETTY}:11147-11155, 13230-13233, 13199-13226`,
    status: 'VERIFIED (runtime probe afterReset: query "", preset 0; muteBGM.survivesReset=true)', features: [],
  },
  muteBGM: {
    section: 'Config', type: 'bool', uiControl: 'input[type=checkbox]',
    description: null, dependsOn: null,
    notes: 'Persisted in localStorage key "muteBGM" (string "true"/"false"), NOT in the share URL. Initial value is JSON.parse(localStorage.getItem("muteBGM")), i.e. null when never set (treated as false). Survives Reset settings and presets. Patch: overwrites the 36 BGM entries (indices BGM_START_INDEX..BGM_END_INDEX) of the sound table at 0x0827CD38 + 8*i with a pointer to a null sound (xA.NULL = 0x0827DCB0); BGM_START_INDEX = BGM_CLOCK_TOWER = 1, BGM_END_INDEX = 36.',
    evidence: `${PRETTY}:11158-11171, 13193-13198, 13299-13305, 9805-9810, 9535 ($1 sound-table constants), 9538 (xA)`,
    status: 'VERIFIED (runtime probe muteBGM; write log: 36 x 4-byte writes 0x0827CD40..0x0827CE5B)',
    features: ['muteBGM'],
  },
  character: {
    section: 'Pre-game', type: 'enum', uiControl: 'select (no class)',
    dependsOn: null,
    notes: 'setCharacter also REPLACES startingStats: Soma -> 320/80/10/12/11/9, Shanoa -> HP 280, MP 50, STR 10, CON 0, INT 11, LUK 9 (manual stat edits are lost). Share URL param ch=1 for Shanoa (ch omitted for Soma); a URL with ch=1 but no st keeps Soma stats (the UI never produces that). Patch playAsShanoa(): 87 graphics blobs (s2, 387,776 bytes in 8 KiB/2 KiB/other chunks at 0x081604A8..0x0865006B; Soma sprite/portrait data replaced), a 16-colour pause-portrait palette at 0x082097D8, Soma voice entries muted/replaced in the sound table, weapon/red-soul/accessory description texts rewritten with costs, MP/cooldown engine hooks (code in the 0x08113DF0 pool, tables in the 0x087AC000 pool: weapon cost pairs, red-soul cooldown u16 table, familiar-soul flags). Hidden sub-option: playAsShanoa(n) has a boolean parameter that, when true, stops after the graphics/palette writes (cosmetic-only Shanoa); the UI always calls it with no argument (false), so it is unreachable from the site.',
    evidence: `${PRETTY}:11174-11194 (select), 9772-9775 (dt enum), 13246-13253 (setCharacter), 13176-13191 ($n Shanoa defaults), 10167-10700 (playAsShanoa), 9433-9521 (s2 blobs), 9522-9533 (h constants/tables)`,
    status: 'VERIFIED (runtime: selectShanoa probe -> st=0GAEyAAoAAAALAAkA&ch=1; write log 393,623 changed bytes)',
    features: ['playAsShanoa'],
  },
  showStartingStats: {
    section: 'Pre-game', type: 'bool', uiControl: 'button.edit-stats-button "Edit"/"Lock"', values: [false, true], default: false,
    description: null, dependsOn: null,
    notes: 'UI-only lock. While false the stat inputs are wrapped in .disabled (CSS: opacity .4/.1, pointer-events:none). Not persisted, not in the URL, has no patch effect.',
    evidence: `${PRETTY}:11205-11213, 13295-13298; css .patcher-form .disabled{pointer-events:none}`,
    status: 'VERIFIED (runtime: editButtonText "Lock" after click)', features: [],
  },
  'action:resetStats': {
    section: 'Pre-game', type: 'other', uiControl: 'button.reset-stats-button "Reset stats"', values: ['click'], default: null,
    description: null, dependsOn: 'character',
    notes: 'Restores the CHARACTER-SPECIFIC defaults (Soma 320/80/10/12/11/9, Shanoa 280/50/10/0/11/9).',
    evidence: `${PRETTY}:11323-11333, 13280-13294`, status: 'VERIFIED (runtime probe resetStatsWhileShanoa)', features: [],
  },
  enableSuspendsWithoutSaving: {
    section: 'General', type: 'bool',
    description: 'Vanilla only allows SLEEP (suspend) in the pause menu after the game has been saved once; this lets SLEEP be used from the very start of a new game.',
    dependsOn: null,
    notes: 'Patch: 2-byte branch at 0x0804BD90 (b 0x0804BDA8) skipping the "has saved" check. Automates the CopperSoul/IronSoul rule "save at the first save point to enable suspends".',
    status: 'VERIFIED', features: ['noSaveRequirementSuspend'],
  },
  enableSaveHealOncePerArea: {
    section: 'General', type: 'bool',
    description: 'A save statue only heals once per AREA: using any save point in an area consumes that area\'s heal for all of its save points (e.g. the 3 in Castle Corridor). Areas with save points: Castle Corridor, Chapel, Study, Dance Hall, Inner Quarters, Floating Garden, Clock Tower, Underground Reservoir, Arena, Top Floor, Chaotic Realm, Underground Cemetery.',
    dependsOn: null,
    notes: 'State lives in the repurposed boss-rush-timer word at EWRAM 0x020000B0: bit N of the low halfword = heal used in area N, where N = area byte 0x0200009E, except that room coords Y 0x10-0x11 / X&0x7F 0x11-0x21 inside area 7 count as area 12 (Underground Cemetery). Hook 0x0805498C (save heal) calls the vanilla heal 0x080213BC only if the bit is clear, then sets it. Hook 0x0800021C runs every frame and writes 0x40 (transition room, value 0x0815D5FC in 0x0200A0CC) / 0x30 (heal used) / 0x38 (heal available) to 0x02001096 (INFERRED: a save-room visual indicator). 0x08051286 := 0x0000 (shared with Mina/Hammer; INFERRED to stop the game touching the boss-rush timer).',
    status: 'VERIFIED (disassembly of emitted code: tools/re/qol-harness.js disasm \'{"enableSaveHealOncePerArea":true}\'; author confirms boss-rush-timer reuse, research/kemono/ironsoul_channel.txt:5241)',
    features: ['saveHealOncePerArea'],
  },
  enableBossKillGearReset: {
    section: 'General', type: 'bool',
    description: 'When a boss dies, equipment goes back to the starting gear. The reset happens when the Magic Crystal (heal orb) appears, which can take a few seconds; for Graham and Julius, who drop no orb, it happens on the killing hit.',
    dependsOn: null,
    notes: 'Hooks at 0x0806E256 (10 bytes) and 0x080D7078 (4 bytes). 0x080D7078 sits 8 bytes below Fuse\'s levelexp=BossLevels hook at 0x080D7080 - the author moved it there after an initial conflict (Discord ironsoul_channel.txt:5241). The shared routine (code pool) calls vanilla 0x0804B26C three times (once per equipment slot, INFERRED) and is entered from both hooks.',
    status: 'VERIFIED (write log + disassembly of call targets); routine meaning INFERRED', features: ['resetEquipmentOnBossKill'],
  },
  enableAutoConsumeDuplicates: {
    section: 'General', type: 'bool',
    description: 'Picking up a consumable you already hold uses it immediately, exactly as if used from the inventory (a duplicate rotten/spoiled item heals or hurts depending on Flesh Golem), even when it would have no effect (potion at full HP, uncurse potion while not cursed, ...).',
    dependsOn: null,
    notes: 'Hook 0x0804432A; references inventory RAM 0x0201325C and 0x02000E2C. The CopperSoul rule exempts Anti-Venom and Uncurse Potion, but the help text says those are consumed too (rule exceptions are NOT automated). Does not affect the Weapon Box item.',
    status: 'VERIFIED (write log; help text)', features: ['autoConsumeDuplicatePickups'],
  },
  enableDisableEquipping: {
    section: 'General', type: 'bool',
    description: 'In the equip menu, pressing A on an item acts like B (cancel), so nothing can be equipped manually.',
    dependsOn: null,
    notes: '8 in-place bytes at 0x0804B020 (movs r0,#2; mov r8,r0; ...; b 0x0804B07C). Meant to be combined with Auto-equip items.',
    status: 'VERIFIED', features: ['disableEquipping'],
  },
  enableAllBosses: {
    section: 'General', type: 'bool',
    description: 'Graham\'s door only opens once every pre-Graham boss is dead; until then it behaves like Julius\'s black door and pushes you back. The second candle in the room right of the pink sword statue is replaced by a Skula pickup that only spawns when the item behind Graham is also Skula; collecting either marks both as found.',
    dependsOn: null,
    notes: 'Door entity 0x08520C0C gets type 6 unless (u16 @0x0200037E & 0x9C72) == 0x9C72 (8 boss bits, see in-game tracker). Skula candle: 7-byte entity rewrite at 0x085211E1, compared byte-wise with entity 0x08520BB1 (Graham item) by hook 0x0800F3B2; door hook 0x0800F30E.',
    status: 'VERIFIED (disassembly)', features: ['requireKillingAllPreGrahamBosses'],
  },
  enableAutoEquipItems: {
    section: 'General', type: 'bool',
    description: 'Weapons, armor and accessories are equipped automatically when picked up, unless they are on the Equipment ban list.',
    dependsOn: null,
    notes: 'Hooks 0x080443B8 and 0x0804446C. When at least one item is banned, ban tables [count, ids...] for weapons and armor/accessories are written to the 0x087AC000 pool and banned item names get the "[X]" prefix (in-place text rewrite in the item-name tables scanned from 0x080F2D20 (weapons) / 0x080F30E4 (armor+accessories)). Equipment bans have NO effect unless this is on (the patcher only reads equipmentBans inside this branch).',
    status: 'VERIFIED (runtime: "equipmentBans WITHOUT autoEquip" run changes only the 65 signature bytes)', features: ['equipItemsOnPickup'],
  },
  equipmentBans: {
    section: 'General', type: 'list', uiControl: '2 tables (weapons, armor+accessories): ID (hex) | Name | Ban checkbox; rows sorted by name',
    description: 'Requires Auto-equip items. Banned equipment is not auto-equipped on pickup but stays in the inventory (a "soft ban"), and is renamed with an "[X]" prefix (e.g. "Positron Rifle" -> "[X]PositrnRfle").',
    dependsOn: 'enableAutoEquipItems',
    notes: 'Stored as a 13-byte bitfield (class AA): weapon id w -> bit w; armor/accessory id a -> bit 59+a (bit k = byte k>>3, mask 1<<(k&7)). URL param ebans. The table container gets class "disabled" (pointer-events:none, opacity .1) while Auto-equip is off, but checked bans are kept in state/URL. Renaming algorithm (#ti): "[X]" + name, drop the first space if too long, then delete vowels from the end until it fits the original slot (max 14 chars + newline for items). Also used by Weapon Box to exclude weapons.',
    evidence: `${PRETTY}:11459-11545, 10787-10823 (AA), 9854-9873, 10738-10772 (#ti renamer)`,
    status: 'VERIFIED', features: ['equipItemsOnPickup'],
  },
  soulBans: {
    section: 'General', type: 'list', uiControl: '3 tables (red/blue/yellow): ID (hex) | Name | Ban checkbox; rows sorted by name; Flying Armor, Giant Bat, Undine, Skula rows have class "warn" (red text)',
    description: 'Banned souls cannot be equipped; any banned soul still equipped is removed on entering a new room. Do not ban the souls shown in red. Exceptions: while Graham is alive and you are in his room, banned souls named in the three Ancient Books may be equipped; in the Underground Reservoir waterfall room, banned Manticore/Devil/Curly may be equipped. Banned souls get an "[X]" name prefix.',
    dependsOn: null,
    notes: 'Stored as a 15-byte bitfield (class x1): red id r -> bit r, blue id b -> bit 56+b, yellow id y -> bit 81+y (ids are 1-based; bit 0, 56, 81 unused). URL param sbans. Patch only runs when at least one soul is banned: list header + [count, ids...] x3 in the 0x087AC000 pool, checks hooked at 0x080104E0 and 0x08049004 (roles INFERRED: room entry / soul-equip menu), name rewrite (max 17 chars) in soul-name tables scanned from 0x080F3434 (red) / 0x080F37C8 (blue) / 0x080F3954 (yellow). Adapts its code when Doppelganger is on (doppelgangerIsOn, checks the second soul set at 0x0200032E). Red-flagged rows: Flying Armor/Giant Bat (blue) and Undine/Skula (yellow) - movement abilities needed for progression (INFERRED reason).',
    evidence: `${PRETTY}:11546-11675, 10825-10867 (x1), 9832-9853`,
    status: 'VERIFIED', features: ['soulBans'],
  },
  minaHeal: {
    section: 'General', type: 'enum',
    description: 'Talking to Mina fully restores HP/MP. Default = vanilla; One time heal = Mina heals only once; Disabled = talking to Mina never heals.',
    dependsOn: null,
    notes: 'One time: hook 0x0806615C -> code tests bit0 of byte 0x020000B3; if clear it calls the vanilla heal 0x080213BC and sets the bit. Disabled = disableMinaHeal() (hook 0x0800852E in new-game init ORs bit0 into that byte, i.e. pre-marks the heal as used) FOLLOWED BY the one-time patch (switch fall-through). URL param m (1|2; omitted for 0).',
    evidence: `${PRETTY}:11676-11701, 11041-11047 (fall-through), 9891-9896, 9904-9908`,
    status: 'VERIFIED (disassembly)', features: ['oneMinaHeal', 'disableMinaHeal'],
  },
  hammerShop: {
    section: 'General', type: 'enum',
    description: 'Default = vanilla; One time purchase = after buying one item from Hammer nothing else can be bought; Disabled = nothing can be bought from Hammer.',
    dependsOn: null,
    notes: 'One time: NOPs at 0x080668F4/0x0806690A (left/right no longer change quantity), quantity limits 9->1 (0x0806715C movs r0,#1; byte 0x08067218 := 0x01), hook 0x08067506 (can-buy check: refuses if bit1 of 0x020000B3 set) and hook 0x08067586 (on purchase: sets that bit). Disabled = disableHammerShop() (hook 0x08008532 ORs bit1 at new game) followed by the one-time patch. URL param h. Author description of the same hooks: ironsoul_channel.txt:5251-5256.',
    evidence: `${PRETTY}:11702-11727, 11048-11054, 9897-9903, 9909-9913`,
    status: 'VERIFIED (disassembly + author description)', features: ['hammerShopMax1Item', 'disableHammerShop'],
  },
  enableIngameTracker: {
    section: 'General', type: 'bool',
    description: 'In-game tracking: (1) pause menu "ENEMY" shows the bosses still alive as letters S M A G H D L B (creaking Skull, Manticore, great Armor, big Golem, Headhunter, Death, Legion, Balore); (2) map save points of an area turn gray once its save heal is used; (3) CASTLE MAP 1/2/3 regions are darkened for contrast; (4) Mina heal / Hammer purchase are tracked too; (5) at a new game every save point is revealed on the map - hold Select while confirming the name to skip the reveal.',
    dependsOn: 'enableSaveHealOncePerArea / minaHeal / hammerShop (for the gray-out indicators to mean anything)',
    notes: 'String "Boss~SMAGHDLB" written at 0x080F8EFE; hook 0x08041348 replaces letters whose boss bit is set in u16 0x0200037E with "_" (0x5F) using the mask table at the start of its 0x087AC000 block: S=0x0800 M=0x0400 A=0x8000 G=0x1000 H=0x0010 D=0x0002 L=0x0020 B=0x0040 (OR = 0x9C72). Hook 0x08010C96: for each set bit of 0x020000B0 (31..0) a per-bit table (32 offsets; bits 0-9, 12 = areas, 24 = Mina, 25 = Hammer) lists map-icon addresses (u16 + 0x08110000) that are drawn grayed. Hook 0x08008540 (new game): unless KEYINPUT (0x04000130) shows Select held, writes 17 (offset,value) pairs into 0x020000B4+offset (map-explored bits of the 17 save rooms). In-place edits at 0x081183D8/0x081183EE (INFERRED: castle-map palette darkening).',
    status: 'VERIFIED (disassembly of emitted code)', features: ['ingameTracker'],
  },
  enableDownToSave: {
    section: 'Save modifiers', type: 'bool',
    description: 'Vanilla opens the save prompt with Up at a save statue (which also heals); this adds Down as an alternative that opens the save prompt WITHOUT using the heal.',
    dependsOn: null,
    notes: 'Edits at 0x0805490E, 0x0805491A, 0x08054928, 0x08054932, 0x08054988 plus 42 bytes of code. Pairs naturally with Save heal only once per area.',
    status: 'VERIFIED (write log)', features: ['pressDownToSave'],
  },
  enableSoftcore: {
    section: 'Save modifiers', type: 'bool',
    description: 'Makes "CopperSoul with deaths allowed" workable by auto-writing parts of the save file so that dying/reloading cannot be abused: (1) the game is saved on entering a pre-Graham boss fight while the boss is alive (locks you into the fight); (2) the suspend slot is deleted when a main save is loaded; (3) picking up a non-major room item (not a soul/book) saves that item\'s discovery flag (not the inventory); (4) a monster drop saves its drop discovery flag (relevant with the randomizer\'s "Drop Each Drop Slot Once Only Mode"); (5) using a consumable writes min(current, saved) quantity to the save (not for Rotten Meat / Spoiled Milk); (6) "bad" equipment equipped by Auto-equip items is written to the save. Bad = weapons without poison that are fast (<10 frames/hit) with ATK<25 or slow (>=10) with ATK<34; armor with DEF<20; every accessory except Rune Ring and Chaos Ring.',
    dependsOn: 'enableAutoEquipItems (rule 6 only matters with it)',
    notes: 'Largest code feature (686 bytes in the 0x08113DF0 pool, 7 hooks: 0x08007642, 0x0800EC34 (14 B), 0x080108BE, 0x08044532, 0x0804B29E, 0x0804B842, 0x080685D0). 0x080685D0 is 4 bytes from Fuse dropOnce writes at 0x080685C4-0x080685D5 (adjacent, not overlapping). RAM refs 0x02000338, 0x02000360 (pickup flags), 0x0200037E (boss flags), 0x02000428, 0x0201325C/0x02013294/0x020133B0 (inventory/save buffer).',
    status: 'VERIFIED (write log); semantics from help text', features: ['softcoreMode'],
  },
  enableHODQuicksave: {
    section: 'Save modifiers', type: 'bool',
    description: 'SLEEP in the pause menu also acts as a quicksave (Harmony of Dissonance style): it writes both the main save slot and the suspend slot, the main slot keeping its save-room location. Before the first real save only the suspend slot is written.',
    dependsOn: 'enableSuspendsWithoutSaving (useful together; not required by code)',
    notes: 'Hook 0x0804BE6C; RAM ref 0x02000038.', status: 'VERIFIED (write log)', features: ['harmonyOfDissonanceQuicksave'],
  },
  enableWeaponBox: {
    section: 'Extra', type: 'bool',
    description: 'Gives the otherwise useless Skull Key a purpose: it becomes "Weapon Box", a consumable that replaces the current weapon with a random weapon that is not on the equipment ban list (a portable random weapon drop usable any time). Not affected by Auto-consume duplicates.',
    dependsOn: 'equipmentBans are honoured only when enableAutoEquipItems is on and something is banned (weaponBansAddr is set by the auto-equip patch, which runs first)',
    notes: 'Renames item text at 0x080F2C9A ("Weapon Box") and description at 0x080F3F02, rewrites two 64-byte icon/graphics rows at 0x081C6A44/0x081C6C44, hook 0x0804B48C. If the weapon ban list holds >= 59 entries the box does nothing. Quirk: when weaponBansAddr is null the code reads ROM byte 0 (bytes[null & ...]) for the count check - harmless on a real ROM (0x2E < 59). Not part of either preset on purpose (Discord ironsoul_channel.txt:5533).',
    evidence: `${PRETTY}:11804-11821, 10010-10027`,
    status: 'VERIFIED', features: ['skullKeyToRandomWeapon'],
  },
  enableRevealBestiary: {
    section: 'Extra', type: 'bool',
    description: 'Reveals every enemy-data entry in the pause menu (spoils resistances/weaknesses/HP); meant to make the challenge easier.',
    dependsOn: null, notes: 'Two 2-byte edits at 0x0804D41C and 0x0804D754 (orrs instead of the vanilla test).', status: 'VERIFIED', features: ['completeBestiary'],
  },
  enableDoppelganger: {
    section: 'Extra', type: 'bool',
    description: 'Two soul sets (A/B) that can be swapped on the fly like Dawn of Sorrow\'s Doppelganger: Select swaps sets; Up+Select opens the map (Up must be exact - Up-Left/Up-Right + Select swaps). In the soul menu Left/Right switches between set A and B.',
    dependsOn: null,
    notes: 'Changed 2025/08/27 from Attack+Ability to Select. Second soul-set struct at EWRAM 0x0200032D; soul-menu help text pointer 0x085078C0 -> new text in the 0x087AC000 pool; 9 hooks (0x08000256, 0x080008E0, 0x0804773E, 0x08048F6E, 0x08048F86, 0x080494EC, 0x08049A88, 0x0805D01C, 0x085078C0) + two DIRECT byte writes (0x1F,0x00 at 0x080E5D6C and 0x08266798, done via bytes[] not write()). Soul bans adapt to it.',
    status: 'VERIFIED (write log incl. direct writes)', features: ['dawnOfSorrowDoppelganger'],
  },
  'action:download': {
    section: 'Extra', type: 'other', uiControl: 'button.save-patch-button "Download patched ROM"', values: ['click'], default: null,
    description: null, dependsOn: 'rom',
    notes: 'Runs yh(state): builds a fresh patcher over a copy of the ROM, applies the features in a FIXED order, then downloads a Blob (application/octet-stream) named state.outFile. The button gets class "disabled" for 1 s.',
    evidence: `${PRETTY}:10983-11063, 11857-11861`,
    status: 'VERIFIED (runtime e2e identicalToDirectRun=true)', features: [],
  },
};
// per-stat entries
const STAT = [
  ['hp', 'HP', 1, 30000, 320, 280],
  ['mp', 'MP', 1, 30000, 80, 50],
  ['strength', 'STR', 0, 9999, 10, 10],
  ['constitution', 'CON', 0, 30000, 12, 0],
  ['intelligence', 'INT', 0, 9999, 11, 11],
  ['luck', 'LUK', 0, 30000, 9, 9],
];

const HELP_PARAPHRASE = {
  RULES: 'Copper Soul = an AoS challenge built on specific randomizer settings plus extra rules. Highlighted (= automated by this patch) rules: books may name a banned soul which is then allowed for the whole Graham fight; Graham only after all earlier bosses (or as many as possible if Skula is behind Graham); one save-room heal per area (orbs allowed); Mina heals once; one Hammer purchase; save at the first save point to enable suspends; new weapons/armor/accessories (duplicates too) must be equipped at once; killing a boss "breaks" current equipment back to the initial loadout (default gear does not break); carry one of each found consumable, duplicates consumed at once (Anti-Venom and Uncurse Potion excepted); soul bans - healing (Dryad, Persephone, Alura Une, Succubus, Giant Worm), rush (Manticore, Devil, Curly; only for the waterfall), invincibility (Kyoma Demon, Final Guard). Not automated: glitchless; death ends the run; Flesh Golem may be used for Rotten Food.',
  PATCH_ORDER: 'Works whenever the unpatched AoS ROM has CRC32 35536183. It can be applied before or after the randomizer; the order only changes how the graphics in the top corners of the naming screen are arranged (screenshot name_screen-8_gznpfN.png).',
  PATCHER_STARTING_STATS: 'Sets the stats a new game starts with (click Edit to change). Values are capped to avoid overflow. If the stats stay vanilla the starting-stat code is not touched.',
  PATCHER_PLAY_AS: 'Shanoa mode, an Aria of Sorrow / Order of Ecclesia hybrid. Summary: MP works as stamina; attacks cost MP; most weapons can spend MP to cancel the attack animation by pressing attack again; red souls share a cooldown; attacks can always be backdash-cancelled; backdashes can be crouch-cancelled. Details: lower HP/MP/CON at start; passive MP regen 1 MP/frame (2 with Rune Ring); Wooden Golem keeps its own regen, at 3x the vanilla rate, independent of the passive regen; every MP-consuming action halts passive regen for 48 frames (reset, not stacked; a continuous drain such as bat form keeps it pinned at 48) while Wooden Golem still regenerates; weapon attack/cancel MP costs per table, shown in weapon descriptions; red-soul cooldown per table, shown in soul descriptions; MP bar green = red souls ready, orange/yellow = cooling down, white = fewer than 15 frames left; Rune Ring halves cooldowns, Chaos Ring removes them, Arc Demon resets the cooldown to 0 when you are hit; hearts restore MP and shorten the cooldown; Giant Bat nerf - MP is clamped to 27 while in bat form (cost unchanged; also re-clamped after leaving the pause menu); with a familiar soul active (Alastor, Big Golem, Cagnazzo, Creaking Skull, Imp, Shadow Knight) damage dealt restores damage/32 MP.',
};

function trackerHelpParaphrase() {
  return {
    KEEP_TRACK_OF_ITEMS_PICKED_UP: { title: 'Item marker', text: 'An orange/yellow marker is placed on the map when you enter a room with items; it turns gray once ALL items in that room are picked up. (item_pickup-CDaK7_Ec.gif)' },
    KEEP_TRACK_OF_CONNECTING_EXITS: { title: 'Connecting exits', text: 'The first time you leave an area, colored points are drawn on the map showing where the two exits connect; an alternative view is under View > Connecting exits. (connecting_exits-CABGsr7T.gif, window_view_connecting_exits-CCBY9bHN.png)' },
    KEEP_TRACK_OF_BOSSES: { title: 'Bosses', text: 'Boss icons light up right after the boss door opens following the kill; only the required pre-Graham bosses are shown. (boss_icons-CSPiYHx9.png)' },
    KEEP_TRACK_OF_BOOKS: { title: 'Ancient books', text: 'The 3 Ancient Books name the souls that must be equipped for the final blow on Graham\'s 2nd phase; the tracker shows which books are in your inventory. (inline PNG)' },
    KEEP_TRACK_OF_SAVE_HEAL: { title: 'Save heals', text: 'Save points are marked with a red "+"; using a save grays out every save point of that area. (saves-DkFJ65oy.gif)' },
    KEEP_TRACK_OF_MINA_HEAL: { title: 'Mina heal', text: 'The Mina icon grays out once Mina has healed you.' },
    KEEP_TRACK_OF_HAMMER: { title: 'Hammer shop', text: 'The Hammer icon grays out once one purchase has been made and the shop screen is closed.' },
    SETUP_EXTRACT_ZIP: { title: 'Extract the zip', text: '(screenshot only: extract-fuXpnXmI.png)' },
    SETUP_SCRIPT: { title: 'Run Lua script', text: 'In mGBA: Tools > Scripting, then in the Scripting window File > Load script... and pick coppersoul_tracker.lua from the tracker zip. (tracker_setup_script-DLf-FB4Q.png)' },
  };
}

// --------------------------------------------------------------------------- tracker model (from research/qol/tracker/coppersoul_tracker.lua; static reading, file is 9607 bytes / 318 lines)
const LUA = 'research/qol/tracker/coppersoul_tracker.lua';
const TRACKER = {
  files: { lua: LUA, readme: 'research/qol/tracker/README.txt', exe: 'CopperSoulTracker.exe (NOT available / not extracted)' },
  setup: 'mGBA: load the patched ROM, Tools > Scripting > File > Load script... coppersoul_tracker.lua (once per emulator start), then run CopperSoulTracker.exe.',
  luaWrites: 'none - the script only reads emulator memory (emu:read8/16/32) and never writes RAM/ROM.',
  ramReads: [
    { addr: '0x02000000', size: 'u32', use: 'global frame timer (only in a commented-out throttle in frameCallback)', status: 'VERIFIED (code, inactive)' },
    { addr: '0x02000064', size: 'u8', use: '== 1 while in game and not in menu/map/screen transition (author comment); broadcast gate', status: 'VERIFIED (code); meaning from author comment' },
    { addr: '0x02000088', size: 'u32', use: 'ROM pointer to the current room struct; 0 when not in game (title screen etc.). Sent as "room pointer". Also compared with 0x0851AE84 (Underground Cemetery entrance room).', status: 'VERIFIED (code)' },
    { addr: '0x0200008C', size: 'u8', use: 'room map X; bit 7 set = room sits on the lower half row (y = 2*Y+1, x = X-0x80)', status: 'VERIFIED (code; same byte read by the QoL save-heal helper)' },
    { addr: '0x0200008D', size: 'u8', use: 'room map Y (doubled by convertRoomCoords)', status: 'VERIFIED' },
    { addr: '0x0200009E', size: 'u8', use: 'area index; overridden to 0x0C (Underground Cemetery) when Y in 0x10..0x11 and (X & ~0x80) in 0x11..0x21 (same rule as the QoL patch, which additionally requires area 7)', status: 'VERIFIED' },
    { addr: '0x020000B0', size: 'u32', use: 'QoL flags (repurposed boss-rush timer): low 16 bits = save heals used (bit = area index), byte 3 bit0 = Mina heal used, bit1 = Hammer purchase. Written ONLY by the QoL patch features saveHealOncePerArea / minaHeal / hammerShop; without them the value is whatever the vanilla game keeps there.', status: 'VERIFIED (Lua comment + disassembly of QoL code + author Discord msg ironsoul_channel.txt:5241)' },
    { addr: '0x02000360 + (bitflag >> 3)', size: 'u32 read, bit test', use: 'item pickup-flag bitfield; bit (bitflag % 8) of the byte for the entity\'s flag index (entity +8). POTENTIAL BUG (INFERRED): the script computes bitflag/8 with Lua float division and reads 32 bits at an unaligned address; mGBA bus reads align to 4, so for flag bytes not at a multiple of 4 the tested bit comes from the wrong byte. A re-implementation should use read8(0x02000360 + (flag >> 3)) & (1 << (flag & 7)).', status: 'VERIFIED (code); bug INFERRED (not run)' },
    { addr: '0x0200037E', size: 'u16', use: 'boss-defeated flags, sent unchanged (masks S 0x0800, M 0x0400, A 0x8000, G 0x1000, H 0x0010, D 0x0002, L 0x0020, B 0x0040 - from the QoL in-game tracker table)', status: 'VERIFIED' },
    { addr: '0x020003DC', size: 'u32', use: 'pointer to the current room\'s entity list (12-byte records: +0 u16 x (0x7FFF terminates), +2 u16 y, +5 u8 type (1 monster, 2 door, 3 candle?, 4 item), +6 u8 subtype (items: 1 money, 2 consumable, 3 weapon, 4 armor/accessory, 5 red, 6 blue, 7 yellow, 8 ability soul), +8 u16 pickup-flag index, +10 u16 id); at most 129 records scanned', status: 'VERIFIED (code); field layout agrees with Fuse item-location entities in docs/re/fuse-rom-usage.json' },
    { addr: '0x0200A09A', size: 'u16', use: 'Soma/camera X (room-relative screen coordinate) -> map units: (v >> 8) + ((v & 0xFF) // 0x88), added to room map X', status: 'VERIFIED (code); "camera(?)" per author comment' },
    { addr: '0x0200A09E', size: 'u16', use: 'Soma/camera Y, same conversion, added to room map Y', status: 'VERIFIED' },
    { addr: '0x0200A0CC', size: 'u32', use: '== 0x0815D5FC while in an area-transition room (inTransitionalRoom)', status: 'VERIFIED' },
    { addr: '0x020132AE', size: 'u8', use: 'Ancient Book 1 count (>0 -> books bit0 "red")', status: 'VERIFIED (code); item identity INFERRED from bit naming' },
    { addr: '0x020132AF', size: 'u8', use: 'Ancient Book 2 (bit1 "blue")', status: 'VERIFIED' },
    { addr: '0x020132B0', size: 'u8', use: 'Ancient Book 3 (bit2 "yellow")', status: 'VERIFIED' },
  ],
  romReads: [
    { addr: '0x0815D5FC', use: 'constant compared with 0x0200A0CC (transition room marker value; not dereferenced)' },
    { addr: '0x0851AE84', use: 'constant: room struct of the Underground Cemetery entrance (compared with 0x02000088)' },
    { addr: '<room ptr> + 0x22 / + 0x23', use: 'u8 map X / map Y of a room struct (left/right neighbour rooms)' },
    { addr: '<room ptr> - 0x20', use: 'exit record (16 bytes): +0 u32 destination room ptr ("left"), +0xA u16 x, +0xC u16 y (converted to map units)' },
    { addr: '<room ptr> - 0x10', use: 'second exit record ("right"), same layout; only in transition rooms (cemetery entrance uses the room itself as the right side)' },
  ],
  protocol: {
    transport: 'TCP; the Lua script is the SERVER (mGBA socket API: socket.bind(nil, port), listen, accept on the server "received" event). Port 8888; on ADDRESS_IN_USE it tries 8889, 8890, ... and logs "Socket server listening on port N".',
    direction: 'one-way, emulator -> clients. Client sockets only get an "error" handler (closes them); nothing is ever read from clients; no handshake, no request/response.',
    cadence: 'frameCallback on every emulated frame (~59.73 Hz); a record is broadcast to every connected client when room pointer != 0 AND u8 0x02000064 == 1 (so nothing is sent on the title screen, in menus, on the map screen or during transitions).',
    framing: 'none - fixed 21-byte records back-to-back on the stream (client must re-chunk); little-endian; string.pack("<I4I1I1I1I2I1I2I1I1I1I1I1I1I1I2")',
    record: [
      { off: '0x00', size: 4, field: 'room pointer (u32, ROM address of current room struct)' },
      { off: '0x04', size: 1, field: 'area index (0x0C for Underground Cemetery override)' },
      { off: '0x05', size: 1, field: 'room X in map units (after convertRoomCoords)' },
      { off: '0x06', size: 1, field: 'room Y in map units (doubled + half-row bit)' },
      { off: '0x07', size: 2, field: 'number of not-yet-picked-up item entities in the room (items + soul canisters + money)' },
      { off: '0x09', size: 1, field: 'books bitfield: bit0 book1 (red), bit1 book2 (blue), bit2 book3 (yellow)' },
      { off: '0x0A', size: 2, field: 'save heals used (u32 0x020000B0 & 0xFFFF)' },
      { off: '0x0C', size: 1, field: 'Mina/Hammer flags (0x020000B0 >> 24): bit0 Mina heal used, bit1 Hammer purchase made' },
      { off: '0x0D', size: 1, field: 'connecting exit 1 X (map units; 0 when not in a transition room)' },
      { off: '0x0E', size: 1, field: 'connecting exit 1 Y' },
      { off: '0x0F', size: 1, field: 'connecting exit 2 X' },
      { off: '0x10', size: 1, field: 'connecting exit 2 Y' },
      { off: '0x11', size: 1, field: 'Soma X in map units (room X + screen offset)' },
      { off: '0x12', size: 1, field: 'Soma Y in map units' },
      { off: '0x13', size: 2, field: 'boss-defeated flags (u16 0x0200037E)' },
    ],
    status: 'VERIFIED (static reading of the Lua: getState, serializeState, frameCallback, broadcast, ST_accept and the bind loop)',
  },
  exeRequirements: [
    'Connect as a TCP client to 127.0.0.1:8888 (and probably try 8889+ if the Lua had to move; how the real exe chooses the port is UNKNOWN).',
    'Read the stream continuously and split it into 21-byte records (no length prefix); tolerate partial reads; never send anything.',
    'Keep its own persistent state - the Lua sends only the CURRENT room: remembered item markers per room (orange when entered with count > 0, gray at 0), connecting-exit pairs recorded the first time each transition room is seen, boss icons from the 8 masks, book icons, save-point "+" icons grayed per area bit, Mina/Hammer icons, Soma position marker.',
    'Needs its own castle-map geometry and the list/positions of save points per area (not sent by the Lua).',
    'Offer File > Reset (clear remembered state) and View > Connecting exits (alternate view) as described on the site; whether state is saved to disk between sessions is UNKNOWN (exe not examined).',
    'Must assume the QoL patch is applied for save/Mina/Hammer indicators; items, exits, books, bosses come from vanilla RAM and work on any ROM.',
  ],
  knownIssues: [
    'Unaligned/float item-flag read (see ramReads 0x02000360) - INFERRED.',
    'fusecv (ironsoul_channel.txt:5231) notes the socket approach is mGBA-specific; BizHawk would need a socket DLL.',
  ],
  evidence: `${LUA}: constants L1-18, Entity() L20-40, getCurrentRoomItems() L42-91, inTransitionalRoom/inUndergroundCemeteryEntrance L93-99, convertRoomCoords L101-114, screen_coord_to_map L116-124, getState() L126-215, serializeState() L217-254, frameCallback() L256-271, broadcast/ST_* L273-315, callbacks L317, bind loop L320-340`,
};

const CHANGELOG_PARAPHRASE = {
  '2025/09/01': ['Shanoa: pause-menu portrait added.'],
  '2025/08/28': ['Shanoa: minimum red-soul cooldown raised to 50f.', 'Shanoa: 400f red-soul cooldowns lowered to 350f.', 'Shanoa: Man-Eater cooldown 80f -> 150f.', 'Shanoa: Giant Bat nerf - MP capped at 27 while in bat form, cost unchanged.', 'Shanoa: damage dealt while a familiar is active restores MP.'],
  '2025/08/27': ['Doppelganger swap input changed from Attack+Ability to Select; map is now Up+Select.'],
  '2025/08/25': ['Doppelganger feature added.', 'Soul ban list adjusted for Doppelganger.', 'Harmony of Dissonance quicksave added.', 'Play as Shanoa added.', 'Adjustable starting stats added.', 'The "Select Data" description in the main menu is changed by the patch so a patched ROM is recognisable.', 'BGM mute added.'],
  '2025/07/20': ['Press down to save added.', 'Softcore mode added.'],
  '2025/07/11': ['Manual equipping can be disabled.', 'Soul ban list added.', 'Banned equipment is renamed to show it is banned (example given: "Positron Rifle" -> "[X]PositrnRfle"; this example is a bare text node inside the <ul>, not an <li>).', 'Ban list tables sorted alphabetically by name.'],
};

const EXTERNAL_TIMELINE = [
  { date: '2025-06-02', source: 'research/kemono/ironsoul_channel.txt:5133-5136 (dacoyaqi)', text: 'First public release of the QoL patch + tracker at https://coppersoulqol.surge.sh/ (demo.mp4, tracker_example.mp4 attachments not downloadable).' },
  { date: '2025-06-02', source: 'ironsoul_channel.txt:5223-5258', text: 'Author: custom code lives in the German bestiary flavor text; conflict at 0x080D7080 with the randomizer moved; boss-rush timer repurposed for save-heal/Mina/Hammer state; description of the Hammer shop hooks. fusecv notes a Thumb "cmp r0,r1" with two low registers in hi-register form (0x4508) at 0x08113EEC in that build.' },
  { date: '2025-06-02', source: 'ironsoul_channel.txt:5261', text: 'Small Lua tracker script fix pushed.' },
  { date: '2025-07-07', source: 'ironsoul_channel.txt:5529-5537', text: '"BIG update": presets (CopperSoul, IronSoul) and Weapon Box (deliberately in neither preset; honours the weapon ban list).' },
  { date: '2025-07-13', source: 'ironsoul_channel.txt:5572-5576', text: 'Soul bans added (in-app changelog dates this 2025/07/11).' },
  { date: '2025-07-20', source: 'ironsoul_channel.txt:5633-5637', text: 'Softcore mode added.' },
  { date: '2025-08-26', source: 'ironsoul_channel.txt:5961-5968', text: 'Starting stats, Doppelganger, HoD quicksave, Shanoa mode added.' },
  { date: '2025-08-27', source: 'ironsoul_channel.txt:6309-6314', text: 'Doppelganger input changed to Select / Up+Select map.' },
  { date: '2025-08-28', source: 'ironsoul_channel.txt:6429-6434', text: 'Shanoa cooldown adjustments.' },
  { date: '2025-08-29', source: 'ironsoul_channel.txt:6554-6560', text: 'Shanoa bat/familiar changes (27 MP chosen = MP needed to reach a specific item with double jump).' },
  { date: '2025-09-01', source: 'ironsoul_channel.txt:6700, 6722', text: 'Final update ("good enough"); author states code pool starts 0x08113DF0 (German bestiary text) and data pool 0x087AC000 ("7ac0 -> taco -> daco").' },
  { date: '2026-02-15', source: 'ironsoul_channel.txt:7260-7261', text: 'fusecv publishes copper_qol20260213.tar, a RELINK-patch re-implementation of a subset of the QoL features for Fuse\'s relink patcher (ejectable parts, includes an IronSoul weapon-ban part). Attachment not downloadable.' },
];

function evidenceForControl(key) {
  const m = {
    enableSuspendsWithoutSaving: '11339-11355', enableSaveHealOncePerArea: '11356-11372', enableBossKillGearReset: '11373-11389', enableAutoConsumeDuplicates: '11390-11406',
    enableDisableEquipping: '11407-11423', enableAllBosses: '11424-11440', enableAutoEquipItems: '11441-11457', enableIngameTracker: '11728-11744', enableDownToSave: '11749-11765',
    enableSoftcore: '11766-11782', enableHODQuicksave: '11783-11799', enableWeaponBox: '11804-11821', enableRevealBestiary: '11822-11838', enableDoppelganger: '11839-11855',
    minaHeal: '11676-11701', hammerShop: '11702-11727',
  };
  const help = {
    enableSuspendsWithoutSaving: '12393-12401', enableSaveHealOncePerArea: '12489-12525', enableBossKillGearReset: '12467-12475', enableAutoConsumeDuplicates: '12476-12488', enableDisableEquipping: '12413-12423',
    enableAllBosses: '12687-12703', enableAutoEquipItems: '12402-12412', enableIngameTracker: '12562-12658', enableDownToSave: '12704-12712', enableSoftcore: '12713-12853', enableHODQuicksave: '12854-12868',
    enableWeaponBox: '12659-12675', enableRevealBestiary: '12676-12686', enableDoppelganger: '12869-12889', minaHeal: '12526-12544', hammerShop: '12545-12561', equipmentBans: '12424-12440', soulBans: '12441-12466', character: '12050-12266',
  };
  const parts = [];
  if (m[key]) parts.push(`${PRETTY}:${m[key]} (control)`);
  if (help[key]) parts.push(`${PRETTY}:${help[key]} (help text)`);
  return parts.join(', ');
}

// --------------------------------------------------------------------------- build
async function build() {
  const dump = await H.dump();
  const pl = await H.patchLog();
  const ov = await H.overlap();
  const runByLabel = Object.fromEntries(pl.runs.map(r => [r.label, r]));
  const featureFootprint = {};
  for (const r of pl.runs) for (const [f, v] of Object.entries(r.features)) if (!featureFootprint[f]) featureFootprint[f] = { ...v, measuredInRun: r.label };
  const helpByEnum = Object.fromEntries(dump.extraInfo.map(e => [e.tab + ':' + e.enumName, e]));
  const ctrlByKey = {};
  for (const c of dump.controls) {
    const k = c.kind === 'banTable' ? (c.stateKey || [])[0] : (c.statField ? 'startingStats.' + c.statField : (c.stateKey || [])[0]);
    if (!k) continue;
    (ctrlByKey[k] = ctrlByKey[k] || []).push(c);
  }
  const flagBit = Object.fromEntries(dump.constants.flagOrder.map((k, i) => [k, i]));
  const defaults = dump.defaultState;
  const helpEnumForKey = {
    enableSuspendsWithoutSaving: 'PATCHER_SUSPENDS', enableSaveHealOncePerArea: 'PATCHER_ONE_SAVE_PER_AREA', enableBossKillGearReset: 'PATCHER_GEAR_RESET', enableAutoConsumeDuplicates: 'PATCHER_AUTO_CONSUME_DUPLICATES',
    enableDisableEquipping: 'PATCHER_DISABLE_EQUIPPING', enableAllBosses: 'PATCHER_ALL_BOSSES', enableAutoEquipItems: 'PATCHER_AUTOEQUIP_ITEMS', equipmentBans: 'PATCHER_EQUIPMENT_BANS', soulBans: 'PATCHER_SOUL_BANS',
    minaHeal: 'PATCHER_MINA_HEAL', hammerShop: 'PATCHER_HAMMER_SHOP', enableIngameTracker: 'PATCHER_INGAME_TRACKER', enableDownToSave: 'PATCHER_DOWN_TO_SAVE', enableSoftcore: 'PATCHER_SOFTCORE',
    enableHODQuicksave: 'PATCHER_HOD_QUICKSAVE', enableWeaponBox: 'PATCHER_WEAPON_BOX', enableRevealBestiary: 'PATCHER_REVEAL_BESTIARY', enableDoppelganger: 'PATCHER_DOPPELGANGER', character: 'PATCHER_PLAY_AS',
  };
  const urlParam = k => {
    if (k in flagBit) return `flags (bit ${flagBit[k]})`;
    return { startingStats: 'st', equipmentBans: 'ebans', soulBans: 'sbans', minaHeal: 'm', hammerShop: 'h', character: 'ch' }[k] || (k.startsWith('startingStats.') ? 'st' : null);
  };
  const footprintFromRun = (label, f) => { const r = runByLabel[label]; const v = r && r.features[f]; return v ? { patcherMethod: f, measuredInRun: label, inPlace: v.inPlace.map(x => `${x.addr}+${x.len}`), freeSpace: v.freeSpace, ramLiterals: v.ramLiterals } : { patcherMethod: f, note: 'not exercised' }; };
  const RUN_OVERRIDE = {
    equipmentBans: [['autoEquip + equipmentBans (Positron Rifle)', 'equipItemsOnPickup']],
    enableWeaponBox: [['enableWeaponBox', 'skullKeyToRandomWeapon'], ['weaponBox + autoEquip + ban (box honours ban list)', 'skullKeyToRandomWeapon']],
    soulBans: [['soulBans (Dryad only)', 'soulBans'], ['soulBans (Dryad) + Doppelganger', 'soulBans']],
    minaHeal: [['minaHeal=1 (One time heal)', 'oneMinaHeal'], ['minaHeal=2 (Disabled)', 'disableMinaHeal']],
    hammerShop: [['hammerShop=1 (One time purchase)', 'hammerShopMax1Item'], ['hammerShop=2 (Disabled)', 'disableHammerShop']],
  };
  const footprintFor = feats => feats.map(f => featureFootprint[f] ? {
    patcherMethod: f, measuredInRun: featureFootprint[f].measuredInRun,
    inPlace: featureFootprint[f].inPlace.map(x => `${x.addr}+${x.len}`),
    freeSpace: featureFootprint[f].freeSpace, ramLiterals: featureFootprint[f].ramLiterals,
  } : { patcherMethod: f, note: 'not exercised' });

  const order = ['rom', 'preset', 'action:reset', 'muteBGM', 'character', 'showStartingStats', ...STAT.map(s => 'startingStats.' + s[0]), 'action:resetStats',
    'enableSuspendsWithoutSaving', 'enableSaveHealOncePerArea', 'enableBossKillGearReset', 'enableAutoConsumeDuplicates', 'enableDisableEquipping', 'enableAllBosses', 'enableAutoEquipItems',
    'equipmentBans', 'soulBans', 'minaHeal', 'hammerShop', 'enableIngameTracker', 'enableDownToSave', 'enableSoftcore', 'enableHODQuicksave', 'enableWeaponBox', 'enableRevealBestiary', 'enableDoppelganger', 'action:download'];

  const options = [];
  for (const key of order) {
    let o;
    if (key.startsWith('startingStats.')) {
      const st = STAT.find(s => 'startingStats.' + s[0] === key);
      const c = (ctrlByKey[key] || [])[0];
      o = {
        key, label: c ? c.label : st[1], section: 'Pre-game', type: 'number',
        values: { min: st[2], max: st[3], step: 'integer (stored as u16; fractional input truncated by &0xFFFF)', htmlMinMax: 'none (clamped in reducer)' },
        default: st[4], defaultShanoa: st[5],
        description: HELP_PARAPHRASE.PATCHER_STARTING_STATS,
        dependsOn: 'showStartingStats (UI lock); character (defaults)',
        notes: `Reducer updateStat: Number(value); ${st[2] === 1 ? 'min 1' : 'min 0'}; max ${st[3]}. Whole stats block is URL param st (12 bytes = 6 x u16 LE in order hp, mp, str, con, int, luk) and is only emitted/patched when it differs from Soma vanilla (320/80/10/12/11/9) - so Shanoa defaults always patch. Patch setStartingStat: 12-byte table in the 0x087AC000 pool, code edit 0x08033DB8 (18 B) + pointer at 0x08033DD0.`,
        evidence: `${PRETTY}:11214-11322 (inputs), 13254-13279 (updateStat clamps), 13102-13175 (E1 stats class), 9793-9804 (setStartingStat)`,
        status: 'VERIFIED (runtime probes hpClampHigh=30000, hpClampLow=1, strClampHigh=9999, conClampHigh=30000, conClampLow=0)',
        uiControl: 'input[type=number]', reducerAction: 'updateStat', urlParam: 'st',
        romFootprint: footprintFor(['setStartingStat']),
      };
      options.push(o); continue;
    }
    const a = ANNOT[key];
    const cs = ctrlByKey[key] || [];
    const c = cs[0];
    let label = c ? c.label : null;
    if (key === 'action:reset') label = 'Reset settings';
    if (key === 'action:resetStats') label = 'Reset stats';
    if (key === 'action:download') label = 'Download patched ROM';
    if (key === 'showStartingStats') label = 'Starting stats (Edit/Lock button)';
    if (key === 'rom') label = 'DRAG ROM FILE OR CLICK HERE TO LOAD FROM FILE';
    let type = a.type, values = a.values, def = a.default;
    if (c && c.kind === 'select') { values = c.options.map(x => ({ value: +x.value, label: x.text })); def = +c.value; }
    if (c && c.kind === 'input:checkbox') { values = [false, true]; def = c.checked; }
    if (key === 'muteBGM') def = false;
    if (key === 'equipmentBans') {
      values = { weapons: cs[0].rows.map(r => ({ id: r.id, idHex: r.idHex, name: r.name })), armorAccessories: cs[1].rows.map(r => ({ id: r.id, idHex: r.idHex, name: r.name })) };
      def = [];
    }
    if (key === 'soulBans') {
      values = { red: cs[0].rows.map(r => ({ id: r.id, idHex: r.idHex, name: r.name })), blue: cs[1].rows.map(r => ({ id: r.id, idHex: r.idHex, name: r.name, warn: r.warn || undefined })), yellow: cs[2].rows.map(r => ({ id: r.id, idHex: r.idHex, name: r.name, warn: r.warn || undefined })) };
      def = { red: [], blue: [], yellow: [] };
    }
    const helpEnum = helpEnumForKey[key];
    const helpRec = helpEnum ? helpByEnum['Patcher:' + helpEnum] : null;
    o = {
      key, label: label && label.trim(), labelRaw: c && c.label !== undefined ? undefined : undefined,
      section: a.section, type, values, default: def,
      description: key === 'character' ? HELP_PARAPHRASE.PATCHER_PLAY_AS : a.description,
      descriptionSource: helpRec ? `paraphrase of extra-info "${helpRec.title}" (enum l1.${helpEnum} = ${helpRec.index}); verbatim: node tools/re/qol-harness.js dump -> extraInfo` : null,
      dependsOn: a.dependsOn, notes: a.notes,
      uiControl: a.uiControl || (c ? (c.kind === 'input:checkbox' ? 'input[type=checkbox]' : c.kind) : null),
      reducerAction: c ? c.setting : ({ 'action:reset': 'reset', 'action:resetStats': 'resetStats', 'action:download': null, rom: 'loadROM', showStartingStats: 'toggleShowStartingStats' }[key] ?? null),
      urlParam: urlParam(key), helpEnum: helpEnum || null,
      evidence: a.evidence || evidenceForControl(key),
      status: a.status,
      romFootprint: RUN_OVERRIDE[key] ? RUN_OVERRIDE[key].map(([l, f]) => footprintFromRun(l, f)) : footprintFor(a.features),
    };
    if (key === 'enableSuspendsWithoutSaving' || key === 'enableBossKillGearReset') o.labelExactWithWhitespace = ' ' + o.label;
    delete o.labelRaw;
    options.push(o);
  }

  const sections = [];
  for (const o of options) { let s = sections.find(x => x.name === o.section); if (!s) sections.push(s = { name: o.section, uiHeading: { ROM: null, Preset: null, Config: 'Config', 'Pre-game': 'Pre-game', General: 'General', 'Save modifiers': 'Save modifiers', Extra: 'Extra' }[o.section], optionKeys: [] }); s.optionKeys.push(o.key); }

  // presets
  const presetOut = {};
  for (const [name, p] of Object.entries(dump.presets)) {
    const s = p.state;
    const v = {};
    for (const o of options) {
      if (o.key.startsWith('action:') || o.key === 'rom') continue;
      if (o.key.startsWith('startingStats.')) { v[o.key] = s.startingStats[o.key.split('.')[1]]; continue; }
      if (o.key === 'equipmentBans') { v.equipmentBans = [...s.equipmentBans.weapons.map(x => x.name), ...s.equipmentBans.armorAccessories.map(x => x.name)]; continue; }
      if (o.key === 'soulBans') { v.soulBans = { red: s.soulBans.red.map(x => x.name), blue: s.soulBans.blue.map(x => x.name), yellow: s.soulBans.yellow.map(x => x.name) }; continue; }
      if (o.key === 'muteBGM') { v.muteBGM = '(unchanged - kept from current state/localStorage)'; continue; }
      v[o.key] = s[o.key];
    }
    v.shareQuery = p.queryString;
    presetOut[name === '-----' ? '----- (value 0: no-op)' : name] = name === '-----' ? { note: 'Selecting "-----" only sets preset=0; all other settings stay as they are. Values below are the app defaults (initial state / Reset settings).', ...v } : v;
  }

  const changelog = dump.changelog.map(e => ({ 'version/date': e.date, text: (CHANGELOG_PARAPHRASE[e.date] || []).join(' '), items: CHANGELOG_PARAPHRASE[e.date] || [], itemCountInApp: e.items.length }));

  const out = {
    qolVersion: '2025/09/01 (latest in-app changelog entry; no version string in the app). Bundle assets/index-BvE3OyEr.js (Vite + React 19.1.0), page title "CopperSoul QoL Patch"; tracker download link ./tracker/1.1/coppersoul_tracker_1.1.zip (tracker 1.1).',
    generatedBy: 'node tools/re/qol-build-options.js (runtime data from tools/re/qol-harness.js; annotations in the builder)',
    input: {
      expects: 'either',
      validation: 'none - the app computes CRC32 (IEEE) of whatever file is loaded and only displays it (lowercase hex, no zero padding); no size/header/checksum check, no rejection.',
      expectedCrc32: '35536183 (Castlevania - Aria of Sorrow (USA), unpatched; stated in the "Patch order" help, research/pretty/qol.js:12383-12385)',
      notes: 'Designed for a vanilla USA ROM OR one already patched by Fuse\'s randomizer with the CopperSoul preset (order does not matter; only the naming-screen corner graphics differ). Other randomizer settings / ROM hacks: explicitly "no guarantee". The patcher writes into a copy of the loaded bytes at fixed GBA addresses plus two bump-allocated free-space pools (code at 0x08113DF0 = former German bestiary flavor text; data at 0x087AC000, right after Fuse\'s RomAllocator end 0x087ABFFF); the output is the same size as the input (no expansion; writes past the end of a short file are silently dropped by the Uint8Array). Intersection with docs/re/fuse-rom-usage.json found 0 overlapping ranges (synthetic traces on both sides; see romOverlapWithFuse).',
    },
    output: {
      filename: '<loaded file name with "_(csqol)" inserted before the last extension>, e.g. "aos.gba" -> "aos_(csqol).gba"; a name without extension is kept unchanged ("noext" -> "noext"); initial placeholder "aos_csqol.gba" (unused because Download is disabled until a ROM is loaded).',
      notes: 'Full patched ROM (not an IPS/BPS), Blob type application/octet-stream, downloaded via a temporary <a download>. Every output also carries the patch signature: text "https://coppersoulqol.surge.sh/            patch applied." in the 0x087AC000 pool and the "Select Data" description pointer at 0x08507888 redirected to it (constructor #x2, research/pretty/qol.js:10725-10731).',
    },
    sections,
    options,
    presets: presetOut,
    changelog,
    changelogNotes: 'Items are paraphrased from the "Change log" tab (research/pretty/qol.js:11960-12046); verbatim via `node tools/re/qol-harness.js dump` -> changelog. The tab also has an empty "Tracker" changelog box.',
    externalTimeline: EXTERNAL_TIMELINE,
    persistence: {
      localStorage: [{ key: 'muteBGM', value: 'JSON boolean string ("true"/"false")', writtenBy: 'toggleMuteBGM', readAt: 'initial state, Reset settings', evidence: `${PRETTY}:13193-13198` }],
      sessionStorage: [], cookies: [],
      urlQuery: 'All other option state is mirrored into the page URL (history.replaceState on every change) - see shareUrl. preset, showStartingStats, muteBGM, rom are not in the URL.',
    },
    shareUrl: {
      evidence: `${PRETTY}:9378-9432 (codec), 13398 (flag order), 13400-13468 (decode/encode), 13477-13480 (replaceState)`,
      status: 'VERIFIED (codec cross-checked on 500 random inputs; preset round-trips equal)',
      params: [
        { name: 'flags', when: 'any of the 14 boolean flags is on', content: 'u32 LE bitfield (4 bytes) packed with the byte codec', bitOrder: dump.constants.flagOrder.map((k, i) => ({ bit: i, key: k, singleFlagValue: dump.probes.flagBits[i].packed })), decodeRule: 'if present, EVERY flag is set from its bit (absent bits -> false); invalid -> console.error("Invalid flags query string") and defaults kept' },
        { name: 'st', when: 'startingStats differ from Soma vanilla', content: '12 bytes: u16 LE hp, mp, strength, constitution, intelligence, luck; packed with the byte codec; decoded with wA.fromBytes (no clamping on load)' },
        { name: 'ebans', when: 'any equipment ban bit set', content: '13-byte bitfield (weapon id -> bit id, armor/accessory id -> bit 59+id), byte codec' },
        { name: 'sbans', when: 'any soul ban bit set', content: '15-byte bitfield (red id -> bit id, blue -> 56+id, yellow -> 81+id), byte codec' },
        { name: 'm', when: 'minaHeal != 0', content: 'decimal 1|2; values outside 0..2 ignored' },
        { name: 'h', when: 'hammerShop != 0', content: 'decimal 1|2; values outside 0..2 ignored' },
        { name: 'ch', when: 'character != Soma', content: 'decimal 1 (Shanoa); other values ignored' },
      ],
      byteCodec: 'Cl(bytes): b = base64url(bytes) without "=" padding; rle = for each run of identical chars (max 63) emit ALPHABET[runLength] + char, ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-"; result = (b.length < rle.length) ? "0"+b : "1"+rle. Decoder H(s): "1" -> run-length expand then base64url-decode; "0" -> base64url-decode; any other first char returns the remaining STRING (bug: callers then treat it as bytes).',
      examples: { CopperSoul: dump.presets.CopperSoul.queryString, IronSoul: dump.presets.IronSoul.queryString, ShanoaDefaultsOnly: dump.probes.selectShanoa.query },
    },
    patchApplicationOrder: ['(constructor) signature text + Select Data pointer', 'muteBGM', 'playAsShanoa (character=Shanoa)', 'setStartingStat (stats != Soma vanilla)', 'noSaveRequirementSuspend', 'dawnOfSorrowDoppelganger', 'equipItemsOnPickup (auto-equip; ban tables only if any ban)', 'soulBans (only if any soul banned)', 'disableEquipping', 'resetEquipmentOnBossKill', 'saveHealOncePerArea', 'autoConsumeDuplicatePickups', 'ingameTracker', 'skullKeyToRandomWeapon', 'completeBestiary', 'requireKillingAllPreGrahamBosses', 'minaHeal: 2 -> disableMinaHeal then oneMinaHeal; 1 -> oneMinaHeal', 'hammerShop: 2 -> disableHammerShop then hammerShopMax1Item; 1 -> hammerShopMax1Item', 'pressDownToSave', 'softcoreMode', 'harmonyOfDissonanceQuicksave'],
    patchApplicationOrderNotes: 'research/pretty/qol.js:10983-11061. Free space is handed out by a bump allocator (class JM: pools germanBestiaryFlavorText=0x08113DF0 and dacoEndROM=0x087AC000, each allocation rounded up to 4) in this order, so the address of every piece of injected code/data depends on which earlier features are enabled. A byte-identical re-implementation must keep this order.',
    freeSpaceUse: Object.fromEntries(['baseline (no options): constructor only', 'PRESET CopperSoul', 'PRESET IronSoul', 'EVERYTHING on (IronSoul bans, Shanoa, all flags, mina/hammer disabled, muteBGM)'].map(l => [l, runByLabel[l].freeBytesEnd])),
    ramMap: {
      '0x020000B0': 'u32 repurposed boss-rush timer: bits 0..15 = save heal used in area N (bit N; 12 = Underground Cemetery); bit 24 (byte 0x020000B3 bit0) = Mina heal used; bit 25 (0x020000B3 bit1) = Hammer item bought. VERIFIED (disassembly + Lua comment + author).',
      '0x020000B4+': 'map explored bitfield (in-game tracker writes 17 save-room entries at new game). INFERRED.',
      '0x0200037E': 'u16 boss-defeated flags; masks S 0x0800, M 0x0400, A 0x8000, G 0x1000, H 0x0010, D 0x0002, L 0x0020, B 0x0040; all 8 = 0x9C72. VERIFIED (emitted table + All bosses check).',
      '0x0200008C/8D/9E': 'room map X (bit7 = lower half row), room map Y, area index. VERIFIED (save-heal helper + Lua).',
      '0x0200A0CC': 'equals 0x0815D5FC while in an area-transition room. VERIFIED (save-heal hook + Lua).',
      '0x0200032D..': 'Doppelganger second soul-set struct (soulSetStructAddr = 33555245). VERIFIED (constant).',
      '0x02001096': 'byte written each frame by the save-heal feature (0x40/0x30/0x38). Meaning INFERRED (visual).',
    },
    romOverlapWithFuse: {
      method: 'node tools/re/qol-harness.js overlap (QoL write log of every single-feature run vs docs/re/fuse-rom-usage.json patchedRanges + freeSpaceRegions)',
      overlappingRanges: Object.values(ov.byFeature).reduce((n, v) => n + v.overlaps.length, 0),
      within8Bytes: Object.fromEntries(Object.entries(ov.byFeature).filter(([, v]) => v.within8Bytes.length).map(([f, v]) => [f, v.within8Bytes])),
      caveat: 'Both sides traced on synthetic ROMs; Fuse data-dependent writes (item placement tables etc.) are only as complete as fuse-rom-usage.json.',
    },
    helpTexts: {
      note: 'Non-option help panels (paraphrased). Option help is in options[].description.',
      patcher: { RULES: HELP_PARAPHRASE.RULES, PATCH_ORDER: HELP_PARAPHRASE.PATCH_ORDER },
      tracker: trackerHelpParaphrase(),
      extraPanelPlaceholder: 'Placeholder in the right panel: explains that fuller explanations appear there after clicking a "?" box in the middle panel.',
      helpIndexEnums: dump.constants.enums.PATCHER_HELP, trackerHelpIndexEnums: dump.constants.enums.TRACKER_HELP,
    },
    trackerPage: {
      title: 'CopperSoul Tracker', requires: 'mGBA (link https://mgba.io/downloads.html)', download: './tracker/1.1/coppersoul_tracker_1.1.zip',
      zipContents: 'coppersoul_tracker.lua + CopperSoulTracker.exe (+ README.txt in our copy)', listedFeatures: ['Items picked up', 'Connecting exits', 'Required bosses', 'Books in possession', 'Save heal availability', 'Mina heal availability', "Hammer's shop availability"],
      menus: ['File > Reset (reset tracker)', 'View > Connecting exits (alternate view)'],
      evidence: `${PRETTY}:11867-11959`,
    },
    tracker: TRACKER,
    shanoaData: {
      constants: { MP_AUTO_RECOVERY_COOLDOWN: 48, DEFAULT_WEAPON_MP_COST: 5, DEFAULT_WEAPON_CANCEL_MP_COST: 5, RED_SOUL_COOL_DOWN_ALMOST_EXPIRED: 15, WOODEN_GOLEM_RECOVERY: 3, GIANT_BAT_MP_CONSTANT: 27, startingStats: dump.constants.startingStats.shanoa },
      familiarSouls: ['Alastor', 'Big Golem', 'Cagnazzo', 'Creaking Skull', 'Imp', 'Shadow Knight'],
      weaponMp: dump.constants.shanoa.weaponData,
      redSoulCooldownFrames: dump.constants.shanoa.redSoulCooldown,
      romTextFormats: { weapon: '"<short description>/ <A>mp attack; <C>mp cancel" (or "--" when the weapon cannot cancel)', redSoul: '"<short description>/ <N>f cooldown"', woodenGolem: 'MP recovery rate is increased.<3>x vanilla Wooden Golem rate.', runeRing: 'Doubles the rate MP is restored.Halves red soul cooldown.', arcDemon: 'Take damage to restore MP andreset red soul cooldown.', chaosRingTextAt0x080F502A: '0MP costs + no red soul cooldown' },
      graphicsBlobs: dump.constants.shanoa.s2BlobAddresses,
      pausePortraitPalette: { addr: '0x082097D8', colors: 16, encoding: 'BGR555 from 8-bit RGB via (c*31/255)&31' },
      evidence: `${PRETTY}:9522-9533, 10167-10700, 9433-9521`,
    },
    enums: dump.constants.enums,
    bitfields: { equipmentBans: dump.constants.equipmentBanBitfield, soulBans: dump.constants.soulBanBitfield },
  };
  return { out, dump, pl, ov };
}

if (require.main === module) {
  build().then(({ out, dump }) => {
    const dest = path.join(ROOT, 'docs/re/qol-options.json');
    fs.writeFileSync(dest, JSON.stringify(out, null, 2) + '\n');
    console.error('wrote', path.relative(ROOT, dest), (fs.statSync(dest).size / 1024).toFixed(1) + ' KiB', 'options=' + out.options.length);
    if (process.argv.includes('--tables')) {
      const row = a => '| ' + a.join(' | ') + ' |';
      const lines = [];
      lines.push('### weaponMp'); lines.push(row(['ID', 'Weapon', 'Attack MP', 'Cancel MP'])); lines.push(row(['---', '---', '---', '---']));
      for (const [n, v] of Object.entries(out.shanoaData.weaponMp).sort((a, b) => a[1].id - b[1].id)) lines.push(row([v.id.toString(16).toUpperCase().padStart(2, '0'), n, v.attackCost, v.cancelCost]));
      lines.push('### redCd'); lines.push(row(['ID', 'Red soul', 'Cooldown (frames)'])); lines.push(row(['---', '---', '---']));
      for (const [n, v] of Object.entries(out.shanoaData.redSoulCooldownFrames).sort((a, b) => a[1].id - b[1].id)) lines.push(row([v.id.toString(16).toUpperCase().padStart(2, '0'), n, v.frames]));
      for (const t of ['weapons', 'armorAccessories']) { lines.push('### ' + t); lines.push((out.options.find(o => o.key === 'equipmentBans').values[t]).sort((a, b) => a.id - b.id).map(r => `${r.idHex} ${r.name}`).join(', ')); }
      for (const t of ['red', 'blue', 'yellow']) { lines.push('### ' + t); lines.push((out.options.find(o => o.key === 'soulBans').values[t]).sort((a, b) => a.id - b.id).map(r => `${r.idHex} ${r.name}${r.warn ? ' (warn)' : ''}`).join(', ')); }
      lines.push('### footprint'); lines.push(row(['Option', 'Patcher method(s)', 'In-place writes (GBA addr+len)', 'Pool bytes (code 0x0811.. / data 0x087A..)', 'RAM refs in emitted code']));
      lines.push(row(['---', '---', '---', '---', '---']));
      for (const o of out.options) for (const f of o.romFootprint || []) {
        if (!f.inPlace) continue;
        const ip = f.inPlace.length > 12 ? f.inPlace.slice(0, 10).join(', ') + `, ... (${f.inPlace.length} ranges)` : f.inPlace.join(', ');
        const fs2 = Object.entries(f.freeSpace).map(([k, v]) => `${k === 'dacoEndROM' ? 'data' : 'code'} ${v.bytes}`).join(' / ') || '-';
        lines.push(row([o.key, f.patcherMethod, ip || '-', fs2, (f.ramLiterals || []).join(' ') || '-']));
      }
      console.log(lines.join('\n'));
    }
    process.exit(0);
  }).catch(e => { console.error(e); process.exit(1); });
}
module.exports = { build };
