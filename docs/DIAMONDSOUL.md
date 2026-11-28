# DiamondSoul

DiamondSoul is the optional layer of harder boss fights and other twists from the DiamondSoul list. It runs **after**
the randomizer, the QoL patch and the palette mod, on the finished ROM.

* **The default.** The combined preset **DiamondSoul** turns it on with the DiamondSoul ruleset (section "DiamondSoul
  rules"), and since the public release of 2026-10-23 that preset is the page's default. Every other preset leaves it
  off: picking one switches the untouched ruleset (and its palette) off. With DiamondSoul off, or on with every mod off, the ROM is
  byte-identical to the one without DiamondSoul (`tests/diamond-pipeline.test.ts` checks this against the golden
  SHA-1s of the original tools, in both patch orders and with the palette mod; `tests/diamond-all.test.ts` on five
  more baselines).
* **One switch per mod.** Each item of the list is its own switch with its own parameters, so every variant can be
  tested on its own.
* **Test status on every switch.** A badge says how far each mod has been tested: *untested*, *emulator
  smoke-tested* (the automated headless emulator run passed) or *human-tested* (set only by the user, after
  play-testing).
* **A boss gym to reach each fight fast** (test builds only, section "Testing with the boss gym").

The design and the evidence behind every mod are in `docs/DIAMONDSOUL-DESIGN.md`; this document is the user's and
the mod author's reference. **Status (2026-10-20): all 14 list items and the boss gym are implemented and pass the
headless emulator smoke tests, alone and all at once; the user's first play-test (2026-10-20) shaped the DiamondSoul
ruleset ("DiamondSoul rules") and the new test builds. Since 2026-10-24 every mod offered on the site (and the boss
gym) is marked human-tested, on the site owner's word, except New armor at every boss kill, added the same day (its
row below).** Each mod below has a
"Test it yourself" procedure for that. fusecv's **Kaizo Graham** (not a list item; section "Kaizo Graham (fusecv)") is
implemented too and passed its emulator smoke test; it has its own test preset ("Testing Graham: the test preset").
The "double" half of list item 11 is its own experimental switch,
**Double Balore (stacked)** (section "Double Balore (stacked)"): a second Balore lies exactly on top of the first from
the start (a plain second Balore crashes the game; the switch has palette guards in his code and room for both second
phases at the game's own rate); it has its own test preset ("Test: Double Balore (stacked)"). It replaces, after the
user's play-test of 2026-10-20, the side-by-side placement of the same switch (its first phase was not beatable) and
the retired **Double Balore (second round)** (section "Double Balore (second round) - retired").

**Restructure (2026-10-22, the user's to-do list after the fourth play-test round).** Seven switches are retired: kept
in the code and the link codec (an old link that sets one decodes with a warning), but never on, on no card row and in
no preset: **Windy / bouncy arenas** and **Boss swarms** (Creaking Skull and Manticore have challenges of their own
now, like Great Armor and Big Golem: each a random swarm and a windy-or-bouncy arena; Headhunter, Death, Julius, Graham
and Chaos no longer get an arena effect, and the shared arena and swarm settings, the "Windy" / "Bouncy" label
included, stay at their defaults), the **Legion challenge** (Legion's is Legion: tough corpses, early lasers), the
**Balore challenge** (Balore's is Double Balore (stacked)), **Graham always faster** (Graham's speed-up is Kaizo
Graham's final form) and **Death phase 2: double** and **+25% speed** (Death's second form gets Death phase 2:
sickles). The DiamondSoul ruleset has 15 mods now (16 since the armor per kill joined on 2026-10-24), and the combined preset "DiamondSoul" also sets the Symphony of the
Colors palette (section "DiamondSoul rules").

## Test status

| # | Mod | Status | What the emulator showed (details in the mod's section) |
|---|---|---|---|
| 1 | Spiral DVD Chaos | human-tested (2026-10-24); emulator smoke-tested | 0.5 px/frame per axis, stays in the screen box, bounces on both axes, keeps its direction through a pause, can be hit; Double Chaos stacked / mirrored |
| 2 | Desperation snake | human-tested (2026-10-24); emulator smoke-tested | exactly one extra snake below 500 HP; none with Double Chaos (v1); the reserved block (test) and two extra snakes work; snakes die with the core, the ending starts |
| 3 | Plus or minus speed | human-tested (2026-10-24); emulator smoke-tested (2026-10-20 ranges; the faster range of 2026-10-22, 125-150 %, not re-run yet); the stack fix of 2026-11-07 checked on a Thumb model and in the emulator, not human-tested | 2026-11-07: every entity update entered at the game's own stack depth again (the fix for a reboot after a Peeping Eye died, seen on the site owner's stream; the same speeds): room 0:42 of the stream's seed 0 reboots in 120 emulator sessions (7 and 9 of 60 before), the stream's replay and the frame before the reboot run on, a Peeping Eye made the frame's first room entity keeps its record (`enemySpeed-smoke.mjs depth`, also with Kaizo Graham alone). 2026-10-22: faster rolls at 125-150 % (allplus 150 %), the same types rolled as before; emulator re-run pending. Before (2026-10-20 ranges): regular enemies only: Skeleton movement x1.13 / 1.18 / 1.22 at 115 / 120 / 125 % and x0.73 .. 0.51 at 75 .. 50 %, the module exactly k of 20 frames; no other boss ever changed by the roll (12 targets, every type faster / slower; Headhunter, Death, Legion, Balore, Julius, Graham and Chaos frame-identical to the roll off with every regular type at 125 %, 2 seeds); tags always +Sp / -Sp, shortened names fit the popup; Creaking Skull, Manticore, Great Armor and Big Golem: one roll per type for their common enemies (animation x1.21-1.33 at 125 %, x0.49-0.51 at 50 %, vanilla rooms and Fuse placements) and their boss in its fight (exactly 5 / 10 of 20 open frames, animation x1.20-1.25 / x0.47-0.54; never in the door freeze, the walk-in or the death; the same tagged popup; the kill, one heal orb and one QoL gear reset), with swarm + windy / bouncy too |
| 4 | Windy / bouncy arenas (retired 2026-10-22: the module stays, written for the four boss challenges) | emulator smoke-tested | nothing before the fight or in intros; wind cycle and pushes; bounces incl. hold-jump; stops at the killing blow; the "Windy" / "Bouncy" label (2026-10-20): once, when the effect starts, never in a cutscene, not again after a pause, none when off |
| 5 | Boss swarms (retired 2026-10-22: the module stays, written for the four boss challenges) | emulator smoke-tested | spawn after the warm-up, never over the cap, slots kept free, correct palettes, one spawner through a pause, cleared at the kill |
| (4, 5) | Creaking Skull challenge (2026-10-22) | human-tested (2026-10-24); emulator smoke-tested (2026-10-22, on the ruleset ROMs) | rolled swarm and arena effect on two seeds, cap and reserve kept, stopped at the kill, lag 2 / 34 of 2400 ("The restructured ruleset"); configuration only: the same option bytes the retired Boss swarms + Windy / bouncy arenas wrote for the same choices (pinned on three seeds, `tests/diamond-swarms.test.ts`; the whole DiamondSoul block the same on the real ROM but the header's mod bits and settings hash); the swarm and the arena effect themselves are those smoke-tested modules |
| (4, 5) | Manticore challenge (2026-10-22) | human-tested (2026-10-24); emulator smoke-tested (2026-10-22, on the ruleset ROMs) | as the Creaking Skull challenge; lag 0 / 1 of 2400 |
| 6 | Great Armor challenge | human-tested (2026-10-24); emulator smoke-tested | swarm + windy / bouncy; starts after he wakes |
| 7 | Big Golem challenge | human-tested (2026-10-24); emulator smoke-tested | swarm + windy / bouncy; the golem loads first |
| 8 | Double Headhunter (experimental) | human-tested (2026-10-24); emulator smoke-tested | copy with 100 % in each form (the default since 2026-10-19; 70 % before); first death: no orb, no soul, shelf kept; last death: one orb, one soul |
| (8) | Headhunter: all forms at once (experimental; 2026-11-07) | emulator smoke-tested (2026-11-07, again after the fixes of the owner's first play-test); not human-tested | at her intro's end two copies in the same frame, each with her share; they turn into the hag and the lizard, all three forms up at once and all three acting; nobody changes form; each dies after one bar; the first two deaths: no orb, no soul, no EXP, shelf of heads kept; the last: one orb, one soul, her EXP; the weapon / armor per kill only after the last; the hag and the lizard flicker where their graphics overlap, never wrong tiles |
| 9 | Hard-mode Death | human-tested (2026-10-24); emulator smoke-tested | one sickle per 64 / 32 / 16 frames as set; at most 15 alive |
| (9) | Death phase 2: double (retired 2026-10-22) | emulator smoke-tested | the second Death 1 frame after the first's transformation animation, 96 px beside him, 2444 HP, transforms with him, own scythe, no new palette entry; 3600 frames both fighting, no OBJ line lost, lag 4-12 of 3600; pause; any kill order (also both in one frame): one orb, one soul at the last death; refused spawn: vanilla rewards; both drawn from the right graphics page (page multiplexer, 2026-10-20: 0 garbled frames, was 4 % of the frames; the two take turns in those frames) |
| (9) | Death phase 2: +25% speed (retired 2026-10-22) | emulator smoke-tested | second form 1.24-1.25 updates per game frame (body and scythe), exactly 2 of 8 frames; first form, transformation (398 frames) and death at normal speed; no lag; one orb, one soul |
| (9) | Death phase 2: sickles (experimental; in the ruleset since 2026-10-22) | human-tested (2026-10-24); emulator smoke-tested (2026-10-22) | his first form's homing sickles keep coming in his second form at 128 / 64 / 32 frames (28 / 55 / 107 of 28 / 56 / 112 expected in 3600 frames, two Deaths 104 of 112): drawn from their own OBJ slot (every flying sickle's tile inside it, 0 of 4357 outside), animation mode 0, 50-70 % fly before the bot's swings break them (median life 94-134 frames); his own swap page kept; no lag alone (0 of 3600 at every rate, also on the DiamondSoul ruleset), 108 of 3600 with Death phase 2: double; no free OBJ slot: no sickle, no crash; his first form unchanged; the kill completes and his sickles break with him |
| 10 | Legion challenge (retired 2026-10-22) | emulator smoke-tested | swarm of at most 2 after the long intro; stops when the core dies |
| (10) | Legion: tough corpses, early lasers (experimental; in the ruleset since 2026-10-22) | human-tested (2026-10-24); emulator smoke-tested (2026-10-21) | every corpse at 500 HP (200 with the game's value), never more than four alive, the corpse counter in step; the first shell break brings out all three laser arms (18 segments; 6 with early lasers off); the kill completes (BossFlags bit 5, the orb, the next weapon); lag 16 of 1800 frames on the plain gym build and 113 of 1800 (6 %) on the DiamondSoul ruleset with four corpses alive (0 without early lasers) |
| 11 | Balore challenge (retired 2026-10-22) | emulator smoke-tested | no effect during his cutscene wait or intro; then windy / bouncy |
| (11) | Double Balore (second round) (experimental) | retired 2026-10-20 (was emulator smoke-tested) | never on any more, no row, no preset; the code stays; see its section |
| (11) | Double Balore (stacked) (experimental; in the ruleset since 2026-10-22) | human-tested (2026-10-24); emulator smoke-tested (2026-10-20) | the copy (100 % HP) exactly on top of the first from the start, not mirrored, both pairs of fists on the game's anchors, the faces at one y (bob sync); every hit reaches both; 3600 frames in phase 1 and in phase 2 with correct colours; per Balore eye beams and floor flames within 4 % of one alone, 0 failed spawns; both kill orders, a kill while the other punches: one orb, one soul, BossFlags bit 6; the OBJ pass draws each pixel-identical sprite once (the second face in every phase-1 frame; frame-locked A/B: the same screen); own fist seeds (2026-10-20 evening, the user's request): the bodies stay in step (one face, the shared eye), each pair of fists punches on its own timing (the copy's choices from his own per-seed stream, matching the model in every run; a side's two fists exactly together in 2-24 % of the phase-1 samples, the lockstep control 100 %); every fist sprite drawn once was pixel- and entity-identical (hitboxes included); both turn to phase 2 in the same frame; phase 1 face loses lines in 16-23 % of the frames (lockstep: 0), lag 34-76 of 3600; vanilla, CopperSoul2026 + QoL 424242, the DiamondSoul ruleset 424242 with this switch (122 of 122 checks each). Earlier runs: IronSoul + QoL 31337, every mod at once. Replaces the side-by-side placement (not beatable in phase 1) |
| 12 | Graham always faster (retired 2026-10-22) | emulator smoke-tested | +50 % / +100 % (10 / 20 of 20 frames) all fight long, normal intro and defeat; his defeat completes (2026-10-20 re-run on the 20-frame module) |
| 13 | Second Julius | human-tested (2026-10-24); emulator smoke-tested | one twin at the threshold, by default with a fixed 500 HP (again since 2026-10-20; Julius's full HP, the default of 2026-10-19, is the `twinShare` mode); Julius held at 1 HP; twin falls without rewards; vanilla defeat; refill mode; with the gym's B (hooks off) the fight still ends only after both; both Juliuses drawn from the right tiles (page multiplexer, 2026-10-20: 0 garbled frames, was 42-61 % of the frames); 2026-10-22: the twin never casts Grand Cross and joins only after Julius's own cast (smoke 73 / 73 on two ROMs) |
| 14 | New weapon at every boss kill | human-tested (2026-10-24); emulator smoke-tested (2026-10-21 fix; re-run 2026-10-24 after the refactor) | one grant per kill at a safe frame, QoL reset mirrored, resync on load; Graham on the good path: the grant comes after his event (vanilla, CopperSoul 2026, the DiamondSoul ruleset with Kaizo Graham); since 2026-10-21 seven bosses through the gym in a row give seven different weapons (was: the first weapon at every early boss), all with vanilla names and attack, in both patch orders; 2026-10-24: the default order is by boss, and the module (now shared with the armor) was refactored and re-smoke-tested (by boss or roll, a load now keeps the weapon Soma holds as the last one given, so the QoL reset right after a load returns it instead of the starting weapon; the badge is kept on the site owner's word) |
| - | New armor at every boss kill (2026-10-24) | emulator smoke-tested (2026-10-24, re-run after the review fixes); not human-tested | one armor per kill at a safe frame, right after the weapon (the same frame); each boss its seed's armor; its name 120 frames after the weapon's (without names: its pickup sound 120 frames after the weapon's); the QoL reset returns the previous armor (+8 of the copy), also after a load; a boss it does not count gives no armor; resync, adopt, fakeKill; the weapon's tables and option bytes unchanged with it on; the DiamondSoul ruleset in both patch orders |
| - | Curse damage (2026-10-25) | emulator smoke-tested (2026-10-25); not human-tested | the same Curse hit on Manticore at the game's 25 % and at 1 / 10 / 40 / 50 %: exactly HP * percent / 100 more before the game's defence step |
| - | Curse of Scimitar (2026-10-28) | emulator smoke-tested (2026-10-28); not human-tested | cursed on the first frame with the Scimitar, for good (top-ups, the MP drain every fourth frame), an Uncurse undone; replaced: the curse ends 2 frames later |
| - | JB-X (experimental; 2026-11-07) | emulator smoke-tested (2026-11-07; alone and in the all-mods run `npm run emu:all`, 96 / 96 fights); not human-tested | Julius about 149 frames after a room load on Soma's spot of the spawner's 30th update (a normal, a save and a transition room, after a door); none in the boss rooms 0:10 and 6:7 or the warp room 0:1; the kill: the death effect and only the room's kill bit; the killed room stays empty through a door, a teleport, and a save, reset and load; a new game clears the bits; one room per area (the Castle Corridor only 0:8) and one area (the Clock Tower: a kill frees all 30 rooms); no QoL gear reset on a kill; Second Julius leaves him alone; the CopperSoul 2026 opening as without it; his own stats on the two Fuse builds (2026-11-10: HP, attack and defence on the entity, his own name popup, his Grand Cross line, no Enemy Data bit; the enemy table's Julius as Fuse rolled him); six test ROMs, 130 / 130 checks |
| - | Boss gym | human-tested (2026-10-24); emulator smoke-tested | every target on 4 + 7 ROMs; chord, B toggle, auto teleport |
| - | Kaizo Graham (fusecv) | human-tested (2026-10-24); emulator smoke-tested; the speed wrapper's stack fix of 2026-11-07 not human-tested | 2026-11-07: its final-form speed brings the speed module's wrapper into every Kaizo Graham ROM, so the reboot fixed in section 3 could happen with Kaizo Graham alone; fixed with it (`enemySpeed-smoke.mjs depth` on a Kaizo-Graham-only build: 3 / 3 rooms; the emulator runs of `tests/diamond-kaizoGraham.test.ts`, his fight and the final form at +25 % through his defeat, pass on the fixed wrapper). Phase 1: 8-frame delay after a shot (vanilla 64), curving fireballs; phase 2: spreads of 3-6 every ~161 frames, a faster 3-4 about 40 frames later, varied speeds; Fuse + QoL; final form (2026-10-20) at +25 %: its attack timers 56.8 / 103.2 frames instead of 71 / 129 (x1.25), 5 of 20 extra updates per part, phases 1 and 2, the transformation and the defeat at normal speed (phases 1 and 2: the same state changes on the same frames as the build without it), defeat completes |

**Human-tested** is set only by you: after play-testing a mod (pass criteria under "Recording results"), change its row
in `src/core/diamond/test-status.json` to `"status": "human-tested"` with a dated note (loadout, attempts, wins). The
card's badge follows; `tests/diamond-framework.test.ts` checks only that the file and the engine agree on
`implemented`.

## Using it

1. In the **DiamondSoul** card (after the QoL card) switch on "Use DiamondSoul".
2. Pick a preset or switch mods on one by one:
   * **Off**: nothing changes.
   * **DiamondSoul ruleset** (since 2026-10-20, restructured on 2026-10-22): the DiamondSoul rules' 16 mods (15 until the armor per kill joined on 2026-10-24) with
     their settings (section "DiamondSoul rules"). The combined preset "DiamondSoul" in the preset list sets the same
     and the randomizer, QoL and palette settings that go with it.
   * dev builds only: **DiamondSoul (test)**, the earlier play-test set of 2026-10-19 without the switches retired
     since (every list item with its defaults except Double Headhunter and Double Balore; the ruleset replaces it),
     **DiamondSoul (test, with experimental)** (adds Double Headhunter), **every boss windy** and **every boss bouncy**
     (the arena effect alone for the four bosses that can have one: Creaking Skull, Manticore, Great Armor, Big Golem),
     **every enemy type faster**, **every enemy type slower**, and the boss test builds, each with the DEBUG boss gym
     set to its boss: **Test: Kaizo Graham** (section "Testing Graham: the test preset"), **Test: Double Balore
     (stacked)** (Balore's door, mid loadout: section "Double Balore (stacked)"), **Test: Death phase 2 sickles**
     (with Hard-mode Death, Death's door, mid loadout: section "Death phase 2: sickles") and **Test: Legion corpses +
     early lasers** (Legion's door, mid loadout: section "Legion: tough corpses, early lasers"). The test presets of
     the retired switches (Graham +Speed, Death phase 2 double and +25% speed) were removed on 2026-10-22; the two
     earlier Balore test builds on 2026-10-20.
   * Kaizo Graham (fusecv) is in the DiamondSoul ruleset (not in DiamondSoul (test)).
3. Each mod row shows a one-line summary, its badges and its credit; "How it works and where to test it" opens the
   full description, the boss-gym route, a pointer to the mod's "Test it yourself" steps in this document and the test
   status note (dates and ROMs of the emulator runs; also readable on a phone). Parameters appear when the mod is on;
   "Reset <mod> to its defaults" puts its parameters back and leaves the mod on. A number field takes what you type
   and applies it (rounded, kept in range, put on the step) when you leave the field or press Enter; while you type,
   a "→ value" hint shows what it will become.
   On a page opened from a share link every control is locked, but every "?" help still opens.
   In a public build without Xanthus's recorded permission the four boss challenges keep their swarm and show their
   arena effect as "Off (not included in this build)". Such a part is never applied, so the ROM and the markers equal
   those without it. (Windy / bouncy arenas and the Balore challenge, which were only his room-effect code, are
   retired.)
   In a dev build with the DEBUG boss gym on, the preset select says "+ DEBUG gym": presets (and the combined presets)
   never change the gym, so the output stays a -DSTEST test build; "Turn the gym off" is next to it. (The boss test
   presets are the exception: the Kaizo Graham one sets the gym to Graham, the Double Balore (stacked) one to Balore,
   the Death phase 2 sickles one to Death, the Legion one to Legion.)
   **Kaizo Graham** shows where its patch file comes from ("included in this build" or "your file ..."); without it,
   "Needs fusecv's graham_kaizo20250930.tar: place it in vendor/diamond/kaizoGraham/ or load it here" and a picker
   (it also works on a page locked by a share link: loading the file changes no setting).
4. "Naming-screen markers show the DiamondSoul settings" (on by default): see "Naming-screen markers".

The combined presets keep the DiamondSoul settings when one is picked (like the palette mod), and DiamondSoul is not
part of their preset matching. The one exception is the combined preset **DiamondSoul**: picking it sets the
DiamondSoul ruleset, and only settings with exactly that ruleset match it (section "DiamondSoul rules").

**Random parts are rolled per seed.** Windy-or-bouncy, the swarm kind, the speed classes and the weapon and armor lists are
decided when the ROM is made, from the seed, the same for every player, and printed in the spoiler. (The "roll again
on every entry" test switches belonged to the retired Windy / bouncy arenas and Boss swarms: always off now.)

**Compatibility notes** appear in the order card like the other checks: DiamondSoul with relink objects is refused;
an IPS patch that writes a DiamondSoul site is named (generation stops if it changed those bytes); Spiral DVD Chaos
with Double Chaos (two moving emitters) or without Spiral Chaos; the desperation snake with Double Chaos (no extra
snake); swarms with Fuse's enemy randomizer (smaller swarms possible); boss challenges with the boss shuffle; the
weapon or the armor mod without the QoL gear reset; a test build; fusecv's JB-X IPS loaded with DiamondSoul's JB-X on
(an error: both change the room loader; remove one) or off (a note that DiamondSoul has its own version). Kaizo Graham's only speed change is its final form at +25 % (its
own setting; Graham always faster, which it once switched off, is retired). The speed roll never changes a boss but
the four that are regular enemies too (since 2026-10-20).

## DiamondSoul rules

**DiamondSoul** is also a ruleset: the combined preset "DiamondSoul" in the page's preset list, next to CopperSoul
2026, CopperSoul 2024 and IronSoul (`src/core/presets.ts`; its DiamondSoul part is the card preset "DiamondSoul
ruleset" in `src/core/diamond/presets.ts`). It is the IronSoul challenge with weapon stat randomization, plus the
DiamondSoul mods the user chose (after the play-test of 2026-10-20; restructured on 2026-10-22). One pick sets every
randomizer option, the QoL patch, the patch order (the QoL patch first, the default of every preset since 2026-10-20),
the palette mod (**Symphony of the Colors**, since 2026-10-22) and the DiamondSoul mods; the seed and Mute BGM stay as
they are (in a dev build the DEBUG boss gym stays too, which makes the output a -DSTEST test build). The palette is
cosmetic and never compared: switching it back to Vanilla keeps the preset "DiamondSoul", and picking another preset
afterwards keeps the palette. A public build without the bundled palette file blocks Generate until you load your
copy of the palette patch in the palette card or pick Vanilla (docs/PALETTES.md).

### The base: IronSoul, plus weapon stats

In our own words, IronSoul is a no-levelling run through a shuffled castle:

| Part | What it does |
|---|---|
| Randomizer: Fuse's `IronSoul` settings | the castle's areas are shuffled (item logic AreaTechTiers2); the bosses in dead ends swap places; enemies are replaced by others within a limited range and get random stats; Soma never levels up (Lvl1); he starts with a random low-to-mid weapon, random low armor and the backdash; the Panther soul stays where the game has it; good equipment is not held back for later; the Soul Compass counter; Spiral Chaos; every enemy drop slot pays out only once; equipment pickups are invisible (books stay visible) |
| Added for DiamondSoul | weapon stat randomization that leaves the starting weapon alone (`weaponstat=RandomExcludeStarter`, the CopperSoul 2026 setting) |
| Palette mod | Symphony of the Colors (Masked Dedede’s version), by Masked Dedede, based on v1.0 by JonataGuitar (cosmetic: room and enemy colours; `pal=soa` in the link; `pal=soc`, JonataGuitar's v1.0, before 2026-11-06) |
| QoL patch: the `IronSoul` preset, applied before the randomizer (QoL first: weapon stat randomization then keeps the "[X]" ban mark in the names it rebuilds) | the CopperSoul conveniences (suspend without saving, a save-point heal once per area, the gear reset after every boss kill, duplicate consumables used up automatically, pickups equipped automatically with manual equipping off, every boss before Graham, the in-game tracker) and the IronSoul bans: no Mina heal, Hammer's shop closed, seven top weapons banned (Claimh Solais, Final Sword, Excalibur, Ascalon, Balmung, Death's Sickle, Positron Rifle), and the souls Dryad, Kyoma Demon, Nightmare, Slime, Persephone, Alura Une, Devil, Manticore, Curly, Final Guard, Succubus and Giant Worm banned |

### What DiamondSoul adds

Every mod at its production settings (no gym, no test-only value); the sections under "The mods" describe each one.

| Mod | Setting in the ruleset |
|---|---|
| Spiral DVD Chaos | the core drifts 0.50 px/frame on each axis for the whole fight and bounces off the screen edges while it fires Fuse's Spiral; start direction rolled per seed; no flash |
| Desperation snake | below 500 core HP one extra bone snake joins, with its cry |
| Plus or minus speed | regular enemy types only (Creaking Skull, Manticore, Great Armor and Big Golem with one roll for their common enemies and their boss; every other boss never), profile wild (about 25 % of the types faster, 25 % slower): faster at 125 to 150 % speed, slower at 75 down to 50 %, in 5 % steps, per seed; the tag +Sp / -Sp after the name (a name too wide for the popup is shortened); at most 12 extra updates per frame |
| Creaking Skull, Manticore, Great Armor and Big Golem challenges | always a swarm (Ghosts, Winged Skeletons, blue or yellow Medusa Heads, or Zombies since 2026-11-06; the kind rolled per seed, each of the five equally likely; at most 3 at once, 8 room slots kept free) and always a windy or bouncy arena (rolled per seed) |
| Double Headhunter (experimental) | the second Headhunter right after her intro, with 100 % of her HP in each form; one orb and one soul after both |
| Hard-mode Death | in his first form a homing sickle every 64 frames (the hard-mode rate) |
| Death phase 2: sickles (experimental) | in his second form too a homing sickle every 128 frames (the normal-mode rate; 64, the hard-mode rate, until 2026-11-06); they break when he dies |
| Legion: tough corpses, early lasers (experimental) | the corpses that drop off his shell have 500 HP (at most four at a time, as in the game); all three laser arms come out at the first shell break |
| Double Balore (stacked) (experimental) | a second Balore with 100 % of his HP exactly on top of the first from the start; both second phases at the game's rate; one orb and one soul after both |
| Kaizo Graham (fusecv) | fusecv's final version (`graham_kaizo20250930.tar`): new fireball patterns, a quicker phase 1; his final form at +25 % speed |
| Second Julius | at 500 HP (absolute) a second Julius with 500 HP joins (never while Julius's own Grand Cross runs or is due); he never casts Grand Cross; Julius holds at 1 HP until both are beaten |
| New weapon at every boss kill | by boss (since 2026-10-24; by kill number before), from Fuse's starting-weapon tier, without the starting weapon, the QoL-banned weapons and the OP weapons; every weapon of that pool (and the starting weapon) keeps its vanilla attack, name and icon although the weapon stat shuffle is on; mirrored into the QoL gear reset; Julius and Graham count |
| New armor at every boss kill (since 2026-10-24) | by boss, body armor from Fuse's starting-armor tier (IronSoul: Low), without the starting armor, the QoL-banned armor and the five Top armors; its name after the weapon's; mirrored into the QoL gear reset (+8 of the weapon's copy); Julius and Graham count. Fuse's Consumable Stats (`consumstat`, new in the 20260913 beta) stays off |

The shared settings of the arena effects and swarms (warm-up 90 / 120 frames, dust, hold-jump bounces, a double jump
ends a bounce, the "Windy" / "Bouncy" label, the swarm cleared at the kill) are fixed at these defaults since their
switches were retired. The rolls (which arena effect and which swarm each of the four bosses gets, the Chaos start
direction, the speed classes, the weapon and armor lists) are decided from the seed, the same for every player, and printed in
the spoiler (over 400 seeds each challenge boss was bouncy in 47-50 % of them, measured on the 2026-10-20 ruleset;
with five swarm kinds since 2026-11-06 each boss got each kind in 16.8-22.3 % of 400 seeds, measured on that day's
ruleset).

Every other mod is **retired** (never on; section of each): Windy / bouncy arenas, Boss swarms, the Legion challenge,
the Balore challenge, Graham always faster, Death phase 2: double and +25 % speed (all 2026-10-22), Double Balore
(second round) (2026-10-20). Only the DEBUG boss gym is outside the ruleset as a test option.

### Picking it, links, spoiler

* **Matching.** The preset list, the Generate card and the spoiler say "DiamondSoul" only while everything matches:
  the IronSoul randomizer options with `weaponstat=RandomExcludeStarter`, the IronSoul QoL settings, the QoL patch
  first, and exactly the ruleset's DiamondSoul settings with the naming-screen markers recomputed (the DEBUG gym of a
  dev build is not compared). Another DiamondSoul setting or the marker recompute off gives "Custom settings"; Fuse
  first gives "Custom settings (DiamondSoul with Fuse first)". The card preset "DiamondSoul ruleset" alone sets only
  the DiamondSoul part (with your marker choice), so on top of IronSoul with weapon stats it is the same ruleset.
  Picking another combined preset afterwards switches the DiamondSoul layer off, and the palette back to Vanilla,
  while they are still exactly the ruleset's (since 2026-10-23, when DiamondSoul became the default); DiamondSoul
  settings you changed are kept, as every preset keeps them.
* **Share link.** Fuse's query (with `weaponstat=RandomExcludeStarter`), the QoL query (IronSoul), then
  `q=1&order=qf&ds=1&dso=...&pal=soc&dv=10`; no `dsdbg`. Opened on the page, it gives exactly these settings without a warning,
  locks the page and shows the preset as "DiamondSoul" (`tests/diamond-ruleset.test.ts`). A `dv=5` ruleset link (before
  2026-10-22) decodes to its own settings with the "different version" warning; its speed roll then builds the new
  faster range (125-150 %). A `dv=7` ruleset link (before 2026-10-24) decodes to its own settings with that warning
  too: the weapon by kill number (the link says so) and no armor, so it shows as custom settings, not "DiamondSoul". A `dv=9` ruleset link (before 2026-11-07) decodes to exactly its settings with that warning, and its ROM now has the speed wrapper that keeps the stack rule (section 3). A ruleset link made before the restructure (2026-10-22) sets switches that are retired
  now: it decodes to its settings without them (one warning per retired switch, for example that Creaking Skull and
  Manticore have their own challenges now; their swarm and arena effect are not carried over), so it no longer
  matches "DiamondSoul".
* **Spoiler.** `Preset: DiamondSoul`, `DiamondSoul layer: applied`, the `DiamondSoul settings:` line with the mods,
  then the DiamondSoul block with every roll of the seed, and `Naming-screen markers: recomputed over the final ROM`.
  The file is `aosrand_<seed>_(csqol)_(ds).gba`.
* **Compatibility notes** shown for it (expected): two notes: swarms may stay smaller with Fuse's enemy randomizer, and
  a boss with a DiamondSoul challenge can be the first one you reach because of the boss shuffle. (With Fuse first
  instead, a warning says that banned weapons the weapon stat shuffle renamed show no QoL "[X]" mark, and a note that
  the naming-screen markers then match only Fuse-first players; both offer "Apply QoL first".)
* **Builds.** Kaizo Graham needs fusecv's file: every build has it (`vendor/diamond/kaizoGraham/`; the permission
  is recorded); the earlier 0927 version is loaded in the DiamondSoul card, or generation stops with a message saying
  so. In a deliberate partial build without Xanthus's recorded permission the arena effects are not included (the
  swarms are): that ROM differs for the same link, and its spoiler says which parts changed nothing.

### Status of the ruleset

**The restructured ruleset (2026-10-22) is human-tested (2026-10-24, the site owner's word), as it was before the armor
per kill joined; its emulator runs are below ("The restructured ruleset"). The ruleset of 2026-10-24 (the same plus New
armor at every boss kill, and the weapon by boss) is emulator smoke-tested (2026-10-24), not human-tested yet.**
The runs of the 2026-10-20 ruleset (Creaking Skull and Manticore through the generic switches, the Legion challenge,
none of the three newer test builds), **emulator smoke-tested (2026-10-20), not play-tested.** Each mod keeps its own
status row above; the ruleset as a whole ran in the headless emulator (`tools/emu/scripts/ruleset-roms.mjs` and `ruleset-smoke.mjs`, docs/EMULATOR-TESTS.md
9c) on seeds 31337, 424242 and 2026:

* **Production ROMs** (`rs-<seed>.gba`, exactly as the page makes them): `Preset: DiamondSoul`, not a test build
  (header flags 0x02: markers recomputed), new game and Soma controllable, no watchdog event.
* **Every gym target** (12 per seed, test build with the gym): 1800 frames of fight each with the DiamondSoul RAM
  intact and all eight frame hooks called in one frame; probes: a weapon grant, the hook toggle, the second
  Headhunter, the Julius twin, the DVD direction through a pause, the desperation snake. 36 / 36 fights passed.
* **Swarm and arena effect at once** (Creaking Skull, Manticore, Great Armor, Big Golem, Legion; 15 fights, every
  frame sampled for 2400 frames, then the kill): the rolled effect and kind every time; the effect never before the
  fight, never with a closed gate or forced input, first frame after the 90-frame warm-up; both at once in 1237-2281
  frames per fight; never more swarm enemies than the cap (3, Legion 2), no spawn at the reserve (at least 19 room
  slots stayed free); at the kill the swarm stopped and cleared within 2 frames (Legion 9) and the effect stopped;
  each kill gave the weapon its kill number calls for. 15 / 15 passed.
* **Second Julius:** the twin with 500 HP (Julius's HP 6000 or Fuse's 9999), Julius held at 1 HP, both kill orders,
  the hook toggle and the graphics multiplexer: 46 / 46 checks on each seed. **Weapons:** real kills of Creaking Skull
  and Manticore gave the exact weapon after the QoL gear reset. **Chaos** (Fuse's Spiral): the DVD core moves, stays
  in its box and bounces on every seed; the desperation snake appears once below 500 HP and the ending starts.
* **Kaizo Graham's final form** against the same ROM with the final-form speed off: exactly 5 of 20 extra updates per
  final-form part (2239 in 8957 part-frames), its attack timers 56.8 / 103.2 frames instead of 71 / 129 (x1.25), no
  extra update before the final form or after the killing blow, phase 1 timers unchanged, Graham defeated, on every
  seed.

Known from these runs: on seed 2026 the extra desperation snake went into its dying state 20 to 45 frames after the
core died (the game's own snake at once); it was gone before the ending started. (2026-10-24: that head was in its
attack when the core died; a head checks its core only between attacks, the game's own as well, so it finishes the
attack first, at most about 107 frames. The smoke check now allows 120 game frames and passes on 2026.) With IronSoul's level-1 Soma one
hit of Graham's final form can exceed his max HP, which gets past the gym's god mode (a game over in the first run),
so the Kaizo run holds his HP at 9999, as the other emulator scripts do (harness only). The review (2026-10-20,
1800 frames of the bot per boss, stage loadout) measured the most slowdown at Creaking Skull with a swarm and wind:
7.8 % of the frames with Winged Skeletons (seed 8675309), 3.1 % with yellow Medusa Heads (seed 271828), against 0-12
frames of 1800 at the other bosses; with yellow Medusa Heads the wind can push a petrified Soma around (the bot could
not kill Creaking Skull in 6000 frames there; a player mashes out of stone). Worth watching in the play-test: it is the
first boss, at IronSoul's level 1.

#### The restructured ruleset (2026-10-22)

Headless mGBA 0.10.5, the ROMs of `tools/emu/scripts/ruleset-roms.mjs` (seeds 424242 and 31337, the gym added, the
palette left Vanilla in the test builds: it is cosmetic). Lag = emulated frames in which the game's frame counter
`0x02000000` did not advance (the game loop overran).

| Fight | Run | Result | Lag |
|---|---|---|---|
| Creaking Skull, Manticore, Great Armor, Big Golem | `ruleset-smoke.mjs combo`, 2400 frames each with Soma walking and jumping, then the kill; 8 fights (both seeds) | 8 / 8 passed: the rolled effect and swarm kind, never over the cap, the reserve kept, both at once in 1949-2281 frames, the swarm stopped and cleared and the effect stopped at the kill, the weapon of kill 1 | 0-6 frames of 2400; Creaking Skull rolled +45 % (seed 31337, windy, blue Medusa Heads) 34 (1.4 %) |
| every gym target (12) | `ruleset-smoke.mjs gym` (diamond-all-smoke.mjs), 1800 frames each, the probes | 12 / 12 passed; the new Death phase 2 sickles probe: the tiles loaded, 7 of 7 sickles in 480 frames of his second form; the Julius twin probe (since 2026-10-22 it waits up to 30 s, past Julius's own Grand Cross): the twin joined after 780 frames | 0-6 frames of 1800 everywhere (first forms, Soma idle) |
| Death, his second form | `deathPhase2Sickles-smoke.mjs` `ruleset-s64`, 3600 frames with the bot | passed: 53 sickles (56 expected), every one on its own tiles | 0 |
| Legion, one shell piece broken | `legionCorpses-smoke.mjs` `ruleset-lc`, 1800 frames with the bot | passed: 500 HP corpses, at most four, three laser arms | 122 of 1800 (6.8 %), 119 of them while four corpses were out (as before the restructure: 113) |
| Double Balore (stacked) | `doubleBaloreTogether-smoke.mjs` on `ruleset:std:424242`, plans `p1`, `p2` (3600 frames each, the bot fighting) and `rate` (both beam timers in step, the worst case) | passed | phase 1: 76 of 3600 (2.1 %); phase 2: 675 of 3600 (19 %); `rate`: 458 above 999 HP (13 %), 1406 at 999 HP or less (39 %) |

**Where Double Balore's lag comes from.** One Balore alone on the same ROM (`lone`): 0-1 lag frames in the `rate`
runs. Two of them without the speed module in the ROM (`no-enemySpeed+no-kaizoGraham`): phase 2 440 of 3600 (12 %),
`rate` 184 / 821 (5 % / 23 %), about what Double Balore (stacked) alone measured on 2026-10-20 (137-161 / 649-803). The
speed module, which the ruleset installs for the speed roll and for Kaizo Graham's final form, wraps every room
entity's update and classifies each one every frame, also in Balore's room where nothing is sped up: that overhead
adds 235 lag frames to the natural phase 2 and about 600 to the worst case. Switching off the other mods changes little
(the four challenges: 427 / 1404; Death phase 2 sickles, Legion corpses, the second Julius and the weapon mod together:
367 / 1291). The eye-beam throttle (test options `light`, `normal`) does not help: 671 of 3600 in phase 2 either way
(the beams take turns, the floor flames stay).

**Tuned: the speed module's fast path (2026-10-22, no gameplay change).** The wrapper now calls a room entity at once,
before saving any register, when it cannot be changed this frame: it is not a typed enemy whose type has a class, and
the room has no rule for boss parts (the room's boss has no class its parts can use). Most entities of a busy fight are
such objects, projectiles and parts. The speed itself is unchanged: the speed-tier runs (`enemySpeed-smoke.mjs tiers`,
125-150 % and the base) are frame-identical to the runs before the change, and the boss runs, a shared boss type at
+50 % and Kaizo Graham's final form all pass. The same ROM configurations and seeds again, rebuilt with the fast path:

| Fight | Before | With the fast path | No speed module at all |
|---|---|---|---|
| Legion, four corpses out, three laser arms | 122 of 1800 (6.8 %) | 35 (1.9 %) | |
| Double Balore (stacked), phase 1 | 76 of 3600 | 63 | 49 |
| Double Balore (stacked), phase 2 (`p2`, the bot fighting) | 675 of 3600 (19 %) | 630 (17.5 %) | 440 (12 %) |
| Double Balore (stacked), worst case (`rate`, beams in step): above 999 HP / 999 HP or less | 458 / 1406 | 275 / 1138 | 184 / 821 |
| Creaking Skull +45 %, windy, blue Medusa Heads (seed 31337) | 34 of 2400 | 20 | |
| every other fight above | 0-6 | 0-5 | |

What is left of the speed module's cost in Double Balore's room is the call itself: every entity of the room
(particles included: about 80 at a time in his second phase, up to 30 room entities and 40-50 particles) goes through
the trampoline and the wrapper's range test. The rest
is the two second phases at the game's own rate. Legion's lag was mostly the wrapper (his corpses, arms and lasers are
untyped objects).

The fast path had a side effect found on 2026-11-07: it entered an update at the game's own stack depth while the full
path entered it 24 bytes deeper, and an enemy that keeps a stack-local animation record could then read the wrong
stack slot and reboot the game (section 3, "Fixed on 2026-11-07"). Since then both paths enter every update at the
same depth (the full path keeps its registers in RAM); the fast path itself is unchanged.

## The mods

The parameters, defaults and choices below are the registry `DS_MODS` (`src/core/diamond/registry.ts`), which the
card, the link codec, the settings normalization, the presets and the engine all read. Choices marked *(test)* and
parameters marked *(test)* exist only in dev builds. Every mod starts *untested*; its section says how far it got.

Defaults follow the user's decisions: Spiral DVD Chaos = the core drifts and bounces off the screen edges for the
whole fight at 0.5 px/frame; desperation snake below 500 HP, one extra snake, with a sound cue (no effect with Double
Chaos, shown as a note); per-regular-enemy-type speed rolls (faster 125-150 % since 2026-10-22, slower 50-75 %, 5 % steps; the four bosses that are also
regular enemies with their type, every other boss never; the tag always +Sp / -Sp), profiles mild and wild; a swarm and windy/bouncy (rolled per seed) for Creaking Skull, Manticore, Great Armor and Big Golem (their challenges; since 2026-10-22 no other boss has either);
Double Headhunter experimental (both at once, the copy at 100 % HP, one orb and one soul after both); Double Balore
experimental and stacked (since 2026-10-20: a second Balore at 100 % HP exactly on top of the first, not mirrored, both
second phases at the game's rate; the second-round switch is retired); Second Julius = a twin with 500 HP (a fixed HP, the user's decision of 2026-10-20; a share of Julius's HP stays a mode) at an absolute 500 HP threshold, with the refill as a fallback mode;
Hard-mode Death at the vanilla hard-mode rate, Harder and Hardest selectable; a weapon per boss kill fixed per seed by
boss (since 2026-10-24, the site owner's decision; by kill number before) from Fuse's starting-weapon tier without the
OP weapons, every one of them with its vanilla stats (since 2026-10-21; before, weapons under 50 % of their vanilla
attack were skipped), mirrored into the QoL reset, Julius and Graham counting; a body armor per boss kill (since
2026-10-24) the same way from Fuse's starting-armor tier without the Top armors. Every copy a mod adds defaults to 100 % of the original's HP in
the ROM, as Fuse's stat randomizer left it (the user's decision of 2026-10-19; it was 70 % for Headhunter and the
simultaneous Balore, 50 % for the second-round Balore and a fixed 500 HP for the second Julius); the share stays
adjustable. The one exception since 2026-10-20: the second Julius has a fixed 500 HP when he spawns again (the user's
decision; his share of Julius's HP is the `twinShare` mode).

### 1. Spiral DVD Chaos (`chaosDvd`)

List item: "Spiral DVD Chaos".

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-18 headless mGBA 0.10.5, gym -> Chaos core, late loadout, 6 ROMs (clean chaos=Vanilla; CopperSoul2026+QoL Spiral both orders, eyes RespawnFastWeak; Double Chaos + eyes RespawnClassic stacked and mirrored; 1.00 px/frame spikes-only eye box flash): 0.5 px/frame per axis, stays in the box, bounces on both axes, mailbox dvdSpeed, the moving core can be hit; no watchdog event (tools/emu/scripts/chaosDvd-smoke.mjs). 2026-10-19 integration: the direction is kept through the pause menu (it was reset by the core epoch); all 6 ROMs re-run on the integrated templates, plus every mod at once (diamond-all-smoke.mjs, 7 ROMs).

During the whole Chaos fight the core moves in a straight diagonal line and bounces off the edges of the screen, the way the old DVD-player logo did. With Fuse's Spiral Chaos (chaos=Spiral) the spiral of spikes now comes from a moving centre, so circling a still core no longer works. It starts in a diagonal direction rolled from the seed (shown in the spoiler) and keeps its direction through a pause. With Double Chaos both cores move together, stacked. Speed and bounds are adjustable for testing.

| Parameter | Default | Values |
|---|---|---|
| Speed `speed` | 0.50 px/frame (0.05 px/frame to 4.00 px/frame) | number |
| When it moves `when` | The whole fight | `wholeFight`, `spikesOnly` (test) |
| Bounce off `bounds` | The screen edges | `screen`, `eyes` (test) |
| Flash white on each bounce `flash` | off | on / off |
| Double Chaos: the two cores move in mirror image (test) `mirrorDouble` | off | on / off |
| Start direction `start` | Rolled per seed | `seed`, `down-right` (test), `down-left` (test), `up-right` (test), `up-left` (test) |

How it works:

* Frame hook 5 (slot `0x087B2000`, 532 B; RAM `0x0203F200`). In the Chaos core room (11:22) every phase-2 core in its fight state (state 1) moves by the speed on both axes; when its centre leaves the box on one axis it is put back on the edge and that axis reverses. Only the core's screen position (`+0x40`/`+0x44`) is written, never Fuse's Spiral constants, so every spike and orb is fired from wherever the core is at that moment.
* Boxes (core centre, screen pixels; the camera in 11:22 never scrolls): `screen` x 16-224, y 16-128 (the bottom keeps the core above the floor line at y 143); `eyes` (test) x 48-192, y 40-120.
* The start direction (one of the four diagonals) is rolled per seed (stream `chaosDvd/direction`) and printed in the spoiler; the test parameter `start` fixes it (the roll is drawn either way).
* It moves only in the fight state: not in the intro, not while the core dies; it pauses whenever the game freezes entities (hit-stop) and keeps its direction through the pause menu.
* Double Chaos: both cores start in the same frame, at the same spot, in the same direction, so they move stacked as one double emitter (the compatibility warning stays); `mirrorDouble` (test) mirrors the second one's X direction.
* The black disc that stays in the middle of the room is part of the background, not a second core. The core has no touch damage (its on-hurt-player callback is empty).
* Test builds: the gym mailbox `dvdSpeed` overrides the speed while the fight runs.

**Test it yourself:**

1. Dev build: switch on Spiral DVD Chaos (with Fuse `chaos=Spiral`, as in CopperSoul 2026) and the DEBUG boss gym. New game, hold L+R, Right until "Chaos core", Down (or set "Teleport on a new game to" = Chaos core).
2. Watch: the core leaves the centre in the start direction the spoiler names, bounces off all four screen edges and never leaves the screen; spikes come from where it is.
3. Pause for 3 s and unpause: the core keeps its direction.
4. Try the speed at 0.50, 0.75 and 1.00 px/frame (and the eye box, test); with Double Chaos note whether the stacked cores are fair.
5. Pass: at least one win in five attempts with the late loadout, no unavoidable hit, no lasting slowdown. Then together with the desperation snake.

Code modules: `chaosDvd`. Design: section 3.4. Boss gym: Chaos core (late loadout). Credit: fusecv (Spiral Chaos (Fuse chaos=Spiral), which this builds on).

### 2. Desperation snake (`chaosDesperation`)

List item: "Desperation Snake (2nd snake under 500HP)".

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-18 headless mGBA 0.10.5, same 6 ROMs: nothing above the threshold, exactly one extra snake below it (heap 319 -> spawn), none with Double Chaos v1, one from the reserved block with staticBuffer, two extras 120 frames apart with staticBuffer; the snakes die with the core and the ending starts (tools/emu/scripts/chaosDesperation-smoke.mjs). The sound cue cannot be heard headless.

When the Chaos core falls below the threshold (it always has 3000 HP, so 500 is the last sixth) a second bone snake spawns, once. It dies with the core. With Double Chaos the game has no memory left for another snake, so nothing happens there (a note says so in the spoiler).

| Parameter | Default | Values |
|---|---|---|
| Core HP threshold `threshold` | 500 HP (50 HP to 2950 HP) | number |
| Extra snakes `extraSnakes` | 1 (1 to 2) | number |
| Sound cue when it spawns `cue` | on | on / off |
| With Double Chaos `doubleChaos` | No extra snake (no memory for it) | `none`, `staticBuffer` (test) |

How it works:

* Frame hook 8 (slot `0x087B2800`, 736 B; RAM `0x0203F220`). For each core in its fight state with 0 < HP < threshold it counts the live snake heads attached to that core (a stateless "already spawned" marker: it survives reloads and retries); below 1 + extra snakes it spawns one more with the game's own `BoneDragonCreate`, after an all-or-nothing check that the snake fits (1 particle slot, 8 room slots, a work-heap block of at least 182 words, 2 affine matrices). Otherwise nothing happens (no half-built snake).
* Cue: the snake's own cry (sound `0x77`). A second extra snake comes 120 frames after the first.
* Double Chaos leaves 127 free heap words (a snake needs 182): no extra snake, and the spoiler says "Not in effect". The test option `staticBuffer` adds a BL at `0x080A57F4` to the trampoline `0x081075B0`: the game's allocator runs first, and only when it fails during our spawn a reserved 720-byte block at `0x0203F400` is used (one snake at a time; handed back when that snake dies).
* The new snake dies with the core, and the ending starts as usual (checked in the emulator).

**Test it yourself:**

1. Gym to "Chaos core" (late loadout). Up sets the core to the test HP (threshold + 50 = 550).
2. Hit it below 500: a second snake appears once (with its cry); its segments follow; no third one (with one extra snake).
3. Kill the core: both snakes die, the ending plays.
4. Pass: one win in five attempts, alone and together with Spiral DVD Chaos. With Double Chaos: nothing extra happens (expected).

Code modules: `chaosDesperation`. Design: section 3.3. Boss gym: Chaos core (late loadout). Credit: fusecv (the desperation-snake idea (our own code)).

### 3. Plus or minus speed (`enemySpeed`)

List item: "Plus or Minus speed as an optional stat randomizer".

**Status:** implemented; emulator smoke-tested (the 2026-10-20 ranges); human-tested (2026-10-24). The stack fix of
2026-11-07 (below) is checked on a Thumb model and in the emulator, not human-tested.

**Fixed on 2026-11-07: a reboot after a Peeping Eye died** (seen live on the site owner's stream; on every ROM with the
speed roll or Kaizo Graham since the wrapper's fast path of 2026-10-22, link versions `dv=7` to `dv=9`). The wrapper
called most room entities through its fast path at the game's own stack depth, but the frame's first room entity and
every classed enemy through its full path, 24 bytes deeper (it had pushed UpdateEntities' registers and then its own
return address). Several vanilla enemies keep the *address* of an animation record that lives on their own stack frame
(entity `+0x68`, set by `0x0803F0E4`) and read it again in later frames, which only works when the update is always
entered at the same depth: Peeping Eye (0x06), Catoblepas (0x1C), Gorgon (0x33), Mimic (0x60), Stolas (0x61), Headhunter
(0x6A) and her forms (17 call sites in the game). A Peeping Eye that was not classed ran on the fast path while other room
entities came before it in the slot order; once they were gone (on the stream: a dying Peeping Eye, while the room
entities in front of it disappeared), it was the frame's first room entity, took the full path, read its own saved return address (`0x087B4305`) as its record, looked up entry 0x87B of its animation table,
found 0 there and jumped to address 0: the game restarted. **The stack rule** (`speed.asm`): every entity update, on
every path, is entered exactly as the game's own call enters it (sp = UpdateEntities' sp, r0 = the entity, r1 = its
update); the full path keeps UpdateEntities' r4-r7 and its return address in the module's RAM (`+0x28`, 20 bytes; the
block grew from 0x28 to 0x3C bytes) instead of on the stack, and calls each update from its top level. Nothing can
enter the wrapper while that save area is in use: its only caller is UpdateEntities, which no entity update, IRQ
handler, DiamondSoul or Kaizo Graham code can reach (checked on the clean ROM's call graph and the built ROMs, see
`tests/diamond-enemySpeed.test.ts`). The speeds are unchanged: the same extra and skipped updates per frame, the same
budget, the same boss and Kaizo Graham rules (the Thumb model gives the same update counts and counters as the code
before the fix, only the depth differs). Link version `dv=10` (a `dv=9` link decodes to the same settings). Checked:
seed 39799291 with the DiamondSoul ruleset (the stream's ROM), room 0:42, 60 emulator sessions of hopping, fighting and
sweeping through it: 7 reboots with the old wrapper, 0 with the fixed one (the same seed with the speed roll as the only
mod: 9 before, 0 after); the reboot replays of the stream (a state 404 frames before it, and the frame
before it with LEFT+A) run on without one; every update of the room's entities is entered at `0x03007EAC`
(EMULATOR-TESTS.md 9g); `enemySpeed-smoke.mjs depth` passes on the fixed builds and fails on the old ones.

**Changed on 2026-10-22** (the fourth play-test round's to-do list, the user's "+speed 25 % to 50 % faster"): faster =
125 / 130 / 135 / 140 / 145 / 150 % (k = 5..10 of 20 frames) instead of 115 / 120 / 125 %; slower stays 75 .. 50 %;
the `allplus` test profile runs every type at 150 % (the top of the range, the lag stress test). Only the tiers
changed, in place: the profiles' shares, the choice values and the speed module are the same (it already took k up to
20), so for the same seed and profile the same types are rolled faster or slower as before, with the same slower tiers
(pinned in `tests/diamond-enemySpeed.test.ts`; e.g. seed 31337 mild: Creaking Skull 145 % instead of 125 %). Link
version `dv=6`: an older link decodes to the same settings with the version warning. Measured before the change
(research, headless mGBA, Fuse room 5:4 with three Great Armors, the worst room found): a Great Armor at 150 % ran
exactly 0.50 extra updates per frame and its animation x1.47 of the unrolled run; the extra updates cost almost nothing
more than at 125 % (50.6 % -> 50.2 % of the frames run); the room's slowdown comes from the speed module's per-entity
wrapper, there at any tier (68.1 % of the frames without the module, 51.3 % with it and every class 0). The budget
(12) caps how many extra updates run per frame, not their cost; at 150 % it binds only with more than about 24 fast
typed enemies in one room. Emulator re-run of the tiers and the four shared bosses at 150 %: pending.

The rest of this status is the state of 2026-10-20 / 10-21 (faster then 115-125 %). Changed on 2026-10-20 after the
play test (regular enemies only; slower = 50-75 % of normal speed, faster = 115-125 %, in 5 % steps; the tag is always
+Sp / -Sp). Emulator:
2026-10-20 headless mGBA 0.10.5 (tools/emu/scripts/enemySpeed-smoke.mjs, ROMs from enemySpeed-roms.mjs): every tier
measured in room 0:6 (Skeletons, 1800 frames each) against the unmodified gym build: 115 / 120 / 125 % gave a movement
ratio of 1.13 / 1.18 / 1.22 and 75 / 70 / 65 / 60 / 55 / 50 % gave 0.73 / 0.69 / 0.64 / 0.60 / 0.55 / 0.51, in the
order of the tiers, and the module's own counters were exactly k/20 (0.15 .. 0.25 extra updates, 0.25 .. 0.50 skipped
updates per Skeleton-frame); with every regular type at 125 % and at 50 % every gym target (12) fought 600 frames with
no boss update changed (36 of 36 runs incl. the unmodified build, before the four bosses below joined their type's roll; the bot killed the same 10 bosses as there; it never
kills Graham or Chaos phase 1); name popups on screen: every tag
"+Sp" or "-Sp" at the end, the widest names 104 px, Fuse names shortened to fit (IronSoul + QoL seed 2: 7 of 48 tagged
names without the comma or shortened, e.g. "KllrF -Hp,W-[Dark],R-[Poison]-Sp"), no arrow glyph anywhere, also from
a settings object that still asks for the retired arrow glyphs.

Changed after the third play test, in two steps. First the common enemies of Creaking Skull, Manticore, Great Armor and
Big Golem were rolled like every regular type while their bosses were not (their popup kept an untagged name through
a per-copy name call). Then, at the user's request, **one roll per type covers both**: the common enemies and the boss
of those four run at the same rolled speed and show the same tag; every other boss is still never rolled. Emulator
(headless mGBA 0.10.5, tools/emu/scripts/enemySpeed-shared-smoke.mjs, ROMs from enemySpeed-roms.mjs --set shared: the
vanilla map, and IronSoul + QoL seed 7 with enemy=RandomPM20 and the dead-end boss shuffle; --set ruleset for the
DiamondSoul ruleset):

* Room records: every common instance has var A 0. The vanilla rooms are 3:11, 5:9, 6:18 and 7:44, and Fuse placed 7,
  7, 4 and 15 more. The bosses have var A 1 / 1 / 15 / 1 and stay in their vanilla rooms after the shuffle too.
* Common enemies, 2400 frames each, with only that type rolled: the module ran exactly k/20 extra updates (0.25 at
  125 %) or skipped updates (0.50 at 50 %). Each enemy's own animation clock against the unrolled run:

  | Enemy | Vanilla room | 125 % | 50 % | Fuse placement | 125 % | 50 % |
  |---|---|---|---|---|---|---|
  | Creaking Skull | 3:11 | 1.239 | 0.492 | 3:18 | 1.245 | 0.493 |
  | Manticore (its clock is noisier) | 5:9 | 1.327 | 0.514 | 4:7 | 1.227 | 0.506 |
  | Great Armor | 6:18 | 1.245 | 0.492 | 5:4 | 1.206 | 0.495 |
  | Big Golem | 7:44 | 1.242 | 0.496 | 7:4 | 1.245 | 0.495 |

  Fuse's room 5:4 holds three Great Armors. It already lags without DiamondSoul (68 % of the frames run); at 125 %
  only 50 % run (in real time the armors there were slower than unrolled, x0.915), at 50 % 64 %.

* Bosses, with only that type rolled (the same builds), through the gym, on both maps (24 fights, the unrolled builds
  included): the walk-in sampled every frame, 900 frames of fight, the gym's B for 240 frames and on again for 300,
  the gym's Up, the kill, 400 frames after.
  * The rate: exactly 5 of 20 extra updates (125 %: 0.250 of the frames the module could act, 0.248-0.252 after B) and
    10 of 20 skipped updates (50 %: 0.500, 0.498-0.502) of the boss's own entity; no other entity changed.
  * The boss's animation clock against the unrolled fight (weighted by AI state): x1.245 / 0.490 (Creaking Skull),
    x1.224 / 0.536 (Manticore), x1.247 / 0.492 (Great Armor), x1.250 / 0.492 (Big Golem) on the vanilla map and x1.234 /
    0.491, x1.195 / 0.467, x1.246 / 0.492, x1.245 / 0.498 on the Fuse map.
  * Never in a closed frame: 705-714 frames per fight with the gate closed (the door's intro freeze, the walk-in, after
    the kill), none with a change, none in the 3-frame warm-up, none while B had the module off (240 frames), none once
    the boss's HP was 0. The death sequence lasted as long as unrolled (100 / 99 / 313 / 118 game frames on the vanilla
    map, 100 / 40 / 254 / 59 on the Fuse map). In three fights at 50 % the boss's update was skipped in the frame of
    the killing hit, before the hit (the fight still ran at that point of the frame).
  * The popup: the type's own name with the tag ("Creaking Skull +Sp", "Manticore -Sp", "GrtAr -At,+Df,W-[Stone]+Sp",
    "BgGlm -Hp,+Df,R-[Poison]-Sp"); untagged on the unrolled builds.
  * The kill: BossFlags bit, fight bit off, exactly one heal orb, the doors open (states 21 / 22); the QoL gear reset
    exactly once on the Fuse map (IronSoul + QoL), never on the vanilla map (no QoL); Up set the boss to the test HP 50.
* The DiamondSoul ruleset (IronSoul + QoL, Kaizo Graham) with the gym, seeds 31337 and 26 (each boss once windy and
  once bouncy; swarms of blue and yellow Medusa Heads, Winged Skeletons and Ghosts), with the speed roll off, every
  type at 125 % and at 50 % (the swarm enemies too): 1800 frames of the bot fighting each of the four bosses (24
  fights; the harness kept the boss alive for them), its swarm (3 at once) and arena effect running, then the kill. No
  emulator failure; the boss at exactly 0.250 / 0.500 (0.2498-0.2505 / 0.4997-0.5000) of the frames it could change,
  never in the 425-454 closed frames of a fight; the kill gave one heal orb and the swarm was gone 60 frames later.
  Lag (game frames lost of the 1800): 0.1-1.8 % with the roll off, 0.4-4.0 % at 125 % (the most: Great Armor with
  Winged Skeletons and wind, 4.0 % against 1.6 %; Creaking Skull 2.9 / 2.5 % against 1.8 / 0.8 %), 0.1-0.7 % at 50 %;
  at most 26 of 46 room slots and 66 of 135 particles.

An extra roll on top of Fuse's enemy stat randomizer: per regular enemy type, a share of types run faster (an extra
update on some frames: 125, 130, 135, 140, 145 or 150 % speed) or slower (some updates skipped: 75, 70, 65, 60, 55 or
50 % speed). The result is fixed per seed and shown in the enemy name popup as **+Sp** (faster) or **-Sp** (slower),
like Fuse's +Hp/-At tags; the spoiler lists every rolled type with its speed ("0x01 Zombie 140% speed (+Sp)"). Creaking
Skull, Manticore, Great Armor and Big Golem are bosses and common enemies at once: one roll per type covers both, so
their common enemies and their boss run at the same speed and show the same tag ("0x3C Great Armor (mobs and boss) 135%
speed (+Sp)" in the spoiler). The boss changes only in its fight: never in its intro, the door walk-in, an event,
dialogue or its death. Every other boss is never rolled (Graham's final form runs at +25 % only through Kaizo Graham's
own setting). Never rolled either: Minotaur, Quetzalcoatl, Needles, Man-Eater and Succubus (they misbehave when updated
twice or skipped).

| Parameter | Default | Values |
|---|---|---|
| Profile `profile` | Mild: about 15% of the types faster, 15% slower | `mild`, `wild` (25 % / 25 %), `plus` (test: 30 % faster only), `minus` (test: 30 % slower only), `allplus` (test: every type at 150 %; 125 % until 2026-10-22), `allminus` (test: every type at 50 %) |
| Extra updates per frame (lag guard) `budget` | 12 (1 to 46) | number; caps how many extra updates run per frame (a room that already slows down can still slow down); also caps Kaizo Graham's final form |
| Name tag `tag` | +Sp / -Sp after the name (the name is shortened where the popup is too narrow) | `text`, `none`; `glyph` is retired |
| ~~Bosses are rolled too~~ `includeBosses` | retired (always off) | a link that sets it decodes with a warning |

**What the arrows were.** Before 2026-10-20 a tag could also be an arrow (up = faster, down = slower) when the name
plus "+Sp" was too wide for the popup, and "++Sp" / "--Sp" marked the stronger tiers. An arrow and "-Sp" meant the same
(slower). Now there is one tier and one tag: always "+Sp" or "-Sp"; a name that is too wide loses the comma before the
tag, then letters of the enemy's name (Fuse's stat tags after it stay). An old link that asked for the arrow-glyph tag
decodes to the text tag with the warning "This link was made before a DiamondSoul change: the speed tag is always +Sp /
-Sp now ...", one that rolled bosses with "... the "bosses are rolled too" switch is retired ...".

How it works:

* UpdateEntities' only update call (`0x08000B96`) goes through the trampoline `0x081075B8` to a wrapper (slot
  `0x087B4000`, 1684 B with its option block; RAM `0x0203F300`, 0x3C bytes since 2026-11-07, 0x28 before; no frame hook). Per enemy type a class: faster = one extra update on k of
  every 20 frames (k = 5 .. 10 for 125 .. 150 % since 2026-10-22; k = 3 / 4 / 5 for 115 / 120 / 125 % before), slower =
  the update skipped on k of 20 frames (k = 5 .. 10 for 75 .. 50 %). At k = 10 the active phases are every other frame,
  and with the slot spread the fast enemies of a room take turns by slot parity. The module keeps its own frame phase (0..19, RAM `+0x07` bits 3-7); an entity's phase is that plus its
  slot index, so the entities of one type spread their extra work; the active phases of each k are evenly spread (a
  table of 21 masks in the option block, the same in `speed.asm` and `speedPatterns()`). Plus is capped at k = 20
  (+100 %), minus at k = 10 (-50 %): nothing is ever frozen.
* The stack rule (2026-11-07): every update, the normal one, the extra one and the plain call alike, is entered at
  UpdateEntities' own stack depth with r0 = the entity and r1 = its update, as the game's `bl CallFuncInR1` enters it;
  the wrapper's saved registers stay in its RAM block (`+0x28`: r4-r7 and the return into UpdateEntities). The fast
  path (2026-10-22) calls an entity that cannot change at once (`bx r1`); the full path classifies it and calls the
  update from the wrapper's top level, never from a helper, so both paths enter it at the same depth.
  Kaizo Graham's final-form speed (section 12) uses this module too, so a Kaizo Graham ROM carries the wrapper (with
  Graham's class only) even with the roll off; the rule and its checks cover both (`enemySpeed-smoke.mjs depth` runs a
  speed-roll build and a Kaizo-Graham-only build).
* An extra update runs only for an entity that is alive, still in the same update function, while Soma is alive and
  within the per-frame budget; a dying entity is never skipped. The budget caps the number of extra updates per frame
  (the rest of that frame's are dropped, highest room slots first), not their cost: at 150 % it binds only with more
  than about 24 fast typed enemies in one room, and a room that already runs late can still slow down.
* Which entities: an enemy type when its update is the enemy table's update for its id. The boss rules (companions,
  room-wide rule, state gates, boss gate) stay in the module for the bosses' own switches (section 12, Kaizo Graham);
  with the roll alone no boss-only type and no boss part ever has a class.
* The four shared types (Creaking Skull 0x21, Manticore 0x36, Great Armor 0x3C, Big Golem 0x45). Their create
  functions choose boss or common enemy from var A, the room record's `+8` (entity `+0x30`): var A != 0 (Great Armor
  0x0F, the others 1) is the boss, var A 0 a common enemy. Their class (one roll per type) applies to every typed
  entity of the type: the common enemies everywhere, the boss in its room through the **boss gate** (the room's boss is
  the core's scan of the room's entity list, so it follows the boss's record wherever Fuse's boss shuffle puts it):
  the fight bit set, no event or intro freeze (GlobalFlags `0x281`), no forced input in this frame or the last, and
  for these four also the gate open for 3 frames in a row (`SPC.warmup`, RAM `+0x24`: after the door's intro freeze
  one frame runs open before the walk-in forces input). The gate is checked again right before each extra and each
  skipped update of the boss (a door or the boss itself may start the walk-in, a cutscene or the defeat in the middle
  of a frame), and nothing at HP 0 ever changes, so the intro, the door walk-in, events and the death and reward
  sequence (state 2, `Create_BossOrb`: flag, orb, the QoL gear reset) always run at normal speed.
* Their bosses' parts (bone segments, body pieces, Manticore's tail and head part: docs/re/diamond/bosses.md 4.1) copy
  the boss entity's position and animation every frame, so they need no class; the class flag (bit 6,
  `SPC_CLASS_FLAG.sharedBoss`) keeps these classes out of the companion and room-wide rules, and their room-wide bits
  are off. Their projectiles keep their own speed, as for every rolled enemy.
* Their name popup: the game shows one name per type (`SetEnemyMessage` `0x0800EA98` puts up string
  `0x080EA628[id]` = 605 + id, also when Soma hits Great Armor through a body piece), so the tagged name shows on the
  common enemies and the boss alike, and in the bestiary. The per-copy name call of the first step (`0x0806BAA6`,
  trampoline `0x08107558`, French string-table entries 0x781-0x784) is retired: no build writes it and the layout
  no longer reserves it. A link made before the change still decodes to the same settings (no parameter changed);
  the ROM for it now speeds the four bosses with their type.
* Rolls: one stream per enemy type (`enemySpeed/type/<id>`), so no other mod and no other type changes a type's roll.
* Name tags: a copy of the current name (Fuse's or vanilla) with `,+Sp` after a Fuse tag list or ` +Sp` after a plain
  name, kept within the 104 px the popup can show; too wide (Fuse names only): without the comma ("...W-[Dark]+Sp"),
  then the first word shortened (never below 2 letters; the shortest seen on real seeds kept 4). The arrow glyph sites
  (font codes 147 / 148) are no longer written. Graham's forced speed (section 12, Kaizo Graham) is never tagged.
* The gym's B (hook-off bit 7) switches the module off for a side-by-side comparison (the boss too); the gym's Up
  still sets the boss's test HP.
* Arena effects and swarms (the DiamondSoul ruleset gives the four bosses both): they run from the core's frame hooks
  and are not entities of the boss; the swarm's enemies take their own type's roll (Ghost, Winged Skeleton, Medusa
  Head), as everywhere.

**Test it yourself:**

1. Play a mild seed normally to the second boss at level 1-3: name popups show +Sp / -Sp and fit the box; faster types
   feel noticeably faster (125-150 %), slower ones clearly slower (50-75 %), nothing freezes; note any room that slows
   down (crowded rooms with heavy enemies such as several Great Armors were already the slowest).
2. Spawners (Zombies, Ghosts, Medusa Heads) never put out more enemies than usual; Bone Pillar / Fish Head stacks,
   Killer Fish and the worm segments behave; Chronomage's time stop still freezes everything.
3. Dev presets "every enemy type faster / slower" (150 % / 50 %): 15 minutes each, watching for lag.
4. Bosses other than the four below: none is faster or slower with this mod alone (their own switches do that).
5. Creaking Skull, Manticore, Great Armor, Big Golem (the dev preset "every enemy type faster" rolls all four): the
   common ones (Dance Hall 3:11, Floating Garden 5:9, Clock Tower 6:18, Reservoir 7:44, and wherever the randomizer
   puts them) are faster and their popup says "+Sp"; their bosses (gym) fight faster too, with "+Sp" in the popup,
   but walk in, wait for the doors and die at normal speed; the orb, the soul, the QoL gear reset and the doors work.
   With "every enemy type slower" the same at 50 %. Try them with their swarm and windy / bouncy arena (the ruleset).
   Rooms with several Great Armors may slow down (they are heavy for the GBA even without the roll).

Code modules: `enemySpeed`. Design: section 3.8. Boss gym: any boss. Credit: Xanthus (the idea of running an enemy update twice (Reprise hyper mode); our own code); fusecv (the +Hp/-At name-tag style the speed tag follows).

### 4. Windy / bouncy arenas - retired (`roomEffects`)

List item: "Roguelike effects for bosses: Bouncy, windy".

**Retired on 2026-10-22** (the user's to-do list): the switch is no longer on the card, in no preset, and never on;
the item is delivered by the four boss challenges (Creaking Skull, Manticore, Great Armor, Big Golem), each with its
own arena effect; Headhunter, Death, Julius, Graham and Chaos no longer get one. Its module stays: it is written
whenever a challenge has an arena effect, with the "Shared" settings below fixed at their defaults (the label on). A
link that switched it on, or kept it off but changed a shared setting, decodes with a warning and the defaults. What
follows is the switch as it was.

**Status:** implemented; emulator smoke-tested, not human-tested yet. Emulator: 2026-10-18 headless mGBA 0.10.5 (tools/emu/scripts/roomEffects-matrix.mjs): Great Armor, Big Golem, Balore x windy/bouncy on vanilla, CS2026+QoL 424242 and 777: no effect before the fight, during door walk-in, intro or forced input; warm-up 90; wind cycle 120 calm/300 left/120/300 right; jumps drift -11..-66 / +20..+74 px; bounces incl. hold-jump; stops at the killing blow. Other bosses: cycle and gating checked; kill not automated for Graham and Chaos phase 1. Text label: 2026-10-20 headless mGBA 0.10.5 (tools/emu/scripts/roomEffectsLabel-smoke.mjs; ROMs: the vanilla map with every boss windy, every boss bouncy, windy with the label off, no effect; the DiamondSoul ruleset, QoL first, seed 424242 with the gym): "Windy" on Great Armor and "Bouncy" on Big Golem (both also on the ruleset ROM, where they were rolled so, with their swarms) in the item-name box, exactly once, on the first frame the effect ran (about 1.5-1.8 s into the fight), with the core's gate open, input not forced or locked and no message suppression; the box holds the label's id for 238-240 frames (about 4 s), then goes; after a 2.5 s pause the effect ran again (309 of 400 frames) and no second label came; label off or no effect: the label RAM untouched, hook 14 never called, the box never showed the label; no watchdog event. Screenshots: the label sits in the game's item-name box at the bottom left (where the game shows item names), not in the centre.

Gives each selected boss fight one of two room modifiers: windy (a wind pushes Soma left, calms, pushes right, calms, in a 14-second cycle, shown by dust) or bouncy (every landing bounces). The effect waits until the boss is awake and its intro is over (Great Armor wakes when you come close; Balore after his cutscene), starts about 1.5 s later and stops at the killing blow. After a long pause it waits the 1.5 s again. When it starts, "Windy" or "Bouncy" pops up in the game's item-name box, once per entry into the boss room (a shared setting turns this off). Great Armor, Big Golem, Legion and Balore have their own challenges under "Boss challenges"; their arena effect is set there. The settings under "Shared" apply to every arena effect, theirs too (switch this mod on to change them; with every boss in this list off it adds nothing else).

| Parameter | Default | Values |
|---|---|---|
| Effect per boss `bosses` | off for every boss | per boss (Creaking Skull, Manticore, Headhunter, Death, Julius Belmont, Graham, Chaos): `off`, `windy`, `bouncy`, `random`, `both` (test) |
| Shared: grace period after the fight starts `warmupFrames` | 90 frames (0 frames to 600 frames) | number |
| Shared: dust shows the wind `dust` | on | on / off |
| Shared: holding jump keeps bounces at jump height `holdJumpBounce` | on | on / off |
| Shared: a double jump ends a bounce `doubleJumpCancel` | on | on / off |
| Shared: roll windy-or-bouncy again on every entry (test) `rollPerEntry` | off | on / off |
| Shared: only while the boss is up (not before it wakes or during its intro; stops at the killing blow) (test) `stopAtKill` | on | on / off |
| Shared: show "Windy" / "Bouncy" when the effect starts `label` | on | on / off (added 2026-10-20, the user's request after the second play-test; an older link takes it on) |

How it works:

* Frame hook 1 (slot `0x087B1000`, 1040 B, Xanthus-derived and vendor-gated; RAM `0x0203F100`). Our port of the windy and bouncy room modifiers of Xanthus's Aria of Sorrow Reprise (his constants; our gating, RAM and fixes).
* Gate: the core's boss context (fight bit, boss not defeated, no event, no forced input, Soma alive, not Julius mode), then `warmupFrames` frames in a row, then (shared `stopAtKill`, default on) a live entity of the room's boss that is not in a listed intro (Balore's cutscene `0x080B6881`, checked in the final ROM). So: nothing in the antechamber, during the door walk-in, intros or dialogue; it stops at the killing blow.
* Windy: 120 frames calm, 300 left, 120 calm, 300 right, repeated; it changes Soma's X speed every frame (ground, air, hit-stun and crouch strengths differ); dust shows the wind. Bouncy: every landing bounces (rising at 4 px/frame); holding jump keeps bounces at jump height; a double jump ends a bounce.
* "Windy or bouncy" is rolled per seed and boss (stream `roomEffects/boss/<boss>`); `rollPerEntry` (test) picks in the ROM on every entry; `both` (test) runs both. After a long pause (2 s or more) or a soul-get box the grace period runs again.
* It also writes the arena effect of the Great Armor, Big Golem, Legion and Balore challenges (one "Room effects:" spoiler line for every boss).
* **Text label** (`label`, on by default; our own module `roomEffectsLabel`, not part of the Xanthus-derived code: frame hook 14, slot `0x087CF000`, RAM `0x0203F7E0`). On the first frame the effect runs after Soma entered the boss room, the effect's name, "Windy" or "Bouncy" ("Windy and bouncy" for the test setting `both`), appears in the game's own item-name box (the routine item pickups, the gym's name popup and the weapon grant use: the game's font and box, at the bottom left where the game puts that box, for about 4 s). Never during a cutscene, the door walk-in, an intro or dialogue (the effect itself never runs then; the label also checks the core's gate and waits while the game suppresses pickup messages). Once per entry: a pause or a soul-get box (after which the effect's warm-up runs again) does not show it again; leaving the room or a reload does. A boss whose effect is off never shows it. The texts are game strings in the label's slot, reached through the string-table entries of three French strings the USA build never shows (ids 0x785-0x787, `0x0850894C`; their vanilla pointers are checked before they are written). The engine writes the label together with the room-effect module whenever any mod uses that module (this one or a challenge) and `label` is on, and never in a build without the room-effect module (registry `companionModules`). The spoiler's "Room effects:" line ends with `text "Windy" / "Bouncy" when the effect starts (once per entry)` or `no text label`.

**Test it yourself:**

1. Gym to each boss you set (stage loadout).
2. Check: nothing in the antechamber, the door walk-in or the intro; the effect starts about 1.5 s into the real fight; windy: the dust shows the direction and the push follows the cycle, jumps drift; bouncy: landings bounce, holding jump keeps the height; it stops at the kill and the orb, soul and doors work.
   Label: "Windy" or "Bouncy" appears in the item-name box (bottom left) at the moment the effect starts, matches what the room does, goes after about 4 s, and does not come back after a pause; with the shared label setting off it never appears.
3. Pass: one win in five attempts per boss and mode with the stage loadout (also the early loadout for bosses the boss shuffle can make early).

Code modules: `roomEffects`. Design: section 3.2. Boss gym: any boss. Credit: Xanthus (windy and bouncy room modifiers from Aria of Sorrow Reprise (our port)).

### 5. Boss swarms - retired (`swarms`)

List item: "Add swarms to bosses (winged skeleton, ghost, medusas)".

**Retired on 2026-10-22**: Creaking Skull and Manticore have challenges of their own (section "The Creaking Skull and
Manticore challenges"), with their own swarm caps; the switch is never on and its "Shared" settings stay at their
defaults (Ghost delay 90 frames, warm-up 120, the swarm cleared at the kill). Its module stays, written for the four
challenges. What follows is the switch as it was.

**Status:** implemented; emulator smoke-tested, not human-tested yet. Emulator: 2026-10-19 headless mGBA 0.10.5 (tools/emu/scripts/swarms-smoke.mjs): Creaking Skull and Manticore with each of the four kinds and random, on the vanilla map, CopperSoul2026+QoL 424242/777, Fuse DoorAllBosses 9999 and AreaExpert 4242: spawn after the warm-up, never over the cap, reserve kept, room palette and VRAM checked, one spawner through a 200-frame pause, stop and clear at the kill, palette freed, orb/flag; per-entry test roll checked against the PRNG model.

Once the fight has started and the boss is up (an asleep Great Armor or a long intro waits), a vanilla spawner keeps a few Ghosts, Winged Skeletons or Medusa Heads coming, never more than the set number at once, and stops (clearing them) at the killing blow. It spawns only when the kind's colours fit the room and enough room slots stay free, so the boss always has room for its attacks. Only bosses with a free room palette can have one; Great Armor, Big Golem and Legion have their own challenges under "Boss challenges". The settings under "Shared" apply to every swarm, theirs too (switch this mod on to change them; with both bosses in this list off it adds nothing else).

| Parameter | Default | Values |
|---|---|---|
| Swarm per boss `bosses` | off for every boss | per boss (Creaking Skull, Manticore): `off`, `random`, `ghost`, `wingedSkeleton`, `medusaBlue`, `medusaYellow`, `zombie` |
| Enemies alive at once `swarmMax` | 3 (1 to 4) | number |
| Room slots kept free `swarmReserve` | 8 (4 to 30) | number |
| Shared: delay after the fight starts `warmupFrames` | 120 frames (0 frames to 600 frames) | number |
| Shared: frames between Ghost spawns `ghostDelay` | 90 frames (20 frames to 600 frames) | number |
| Shared: clear the swarm when the boss dies `clearOnDefeat` | on | on / off |
| Shared: roll the kind again on every entry (test) `rollPerEntry` | off | on / off |

How it works:

* Frame hook 2 (slot `0x087B3000`, 1824 B with the Zombie grounding; RAM `0x0203F240` and the spawn record of uid 0x3F). `warmupFrames` frames after the fight runs and the boss is up, it places one vanilla spawner (Ghosts, Winged Skeletons, blue or yellow Medusa Heads, or Zombies since 2026-11-06).
* Limits: never more than the set number alive; no spawn while free room slots are at or below the reserve; the kind's colours must already be in the room or a room palette must be free; its graphics go to the top of the sprite memory without splitting the blocks large graphics need.
* It stops 8 frames after the boss's last live entity is gone (or when the boss counts as defeated), deletes the swarm and the spawner (`clearOnDefeat`) and frees the palette it took. After a pause it keeps its spawner.
* **Zombies** (a fifth kind since 2026-11-06, the site owner's request: "add Zombies to the swarm pool for early bosses";
  `zombie`, appended to the choices, so older links decode unchanged): the game's own Zombie spawner (enemy 0x01, var B
  1). It grounds itself on the floor below the screen's centre, and its Zombies rise at a random screen x at least
  32 px from Soma on that floor line; the game drops one whose floor is 8 px or more higher. "Random kind" picks one of
  the five, each equally likely.
* **The Zombie grounding fix** (written only when a boss can get Zombies): the game's `GroundEntity` (`0x0806AF98`)
  steps an entity up out of solid ground or down to the floor and never returns in a column that is solid or air all
  the way. A Zombie child placed inside a boss arena's full-height wall hung the game in the emulator (Big Golem's
  right wall, once the camera reached it). Zombie_Create's two calls (`0x0807AC20` the spawner, `0x0807ACB2` each
  Zombie) go through a trampoline (`0x08107548`, the tail of a French string the USA game never shows) to `sw_ground`,
  which takes the same steps first without moving the Zombie, at most 32 (256 px): when the game's loop would end it
  calls `GroundEntity` (the same result); otherwise it leaves the Zombie 8 px up, which Zombie_Create's own check turns
  into a dropped Zombie (its spawner's count goes down). The spawner's call has no such check: a spawner that cannot
  be grounded stays 8 px up, and its Zombies start from there, each grounded (and dropped) the same way. A Zombie that far from an on-screen start is off screen anyway,
  and its first update deletes it (`EntityCheckOffScreen`, 48 px margins), so nothing the player could see changes.
  Every Zombie of the ROM, the ordinary ones too, goes through it once the fix is written.
* The kind is rolled per seed and boss (stream `swarms/boss/<boss>`); `rollPerEntry` (test) picks on every entry. The engine refuses a ROM where another patch changed those enemies' graphics or palettes. The spawners use the game's own random numbers for their timing, so drops and AI rolls in a swarm fight differ from a plain fight.

**Test it yourself:**

1. Gym to Creaking Skull or Manticore with a swarm set.
2. Check: the swarm starts about 2 s into the fight, never more than the cap at once, correct sprites and colours; kill the boss: the swarm vanishes, orb, soul and doors work, the next room is normal.
3. Pass: one win in five attempts with the early loadout, no slowdown.

Code modules: `swarms`. Design: section 3.6. Boss gym: Creaking Skull, Manticore.

### The Creaking Skull and Manticore challenges (2026-10-22)

List items 4 and 5 for these two bosses, as their own switches since the generic Windy / bouncy arenas and Boss
swarms were retired (the user's to-do list of 2026-10-22). Each works like the Great Armor challenge below: a swarm
(kind rolled per seed) and a windy or bouncy arena (rolled per seed), each part set or turned off on its own. Both are
in the DiamondSoul ruleset.

**Status:** implemented; emulator smoke-tested on the restructured ruleset's ROMs (2026-10-22, section "The
restructured ruleset": both seeds, the rolled swarm and arena effect, the kill); human-tested (2026-10-24). Configuration only:
before the change the option blocks the
engine writes were captured for the same choices made through the two retired switches (rolled and fixed swarms and
effects, each boss alone and with the others, seeds 1, 31337 and 424242): the new switches write the same bytes
(`tests/diamond-swarms.test.ts`, "goldens"; on the real ROM, outside the project, the whole DiamondSoul block was the
same but for the header's mod bits and settings hash). Only the spoiler's "Swarms:" and "Room effects:" lines changed
their order. The swarm and the arena effect themselves are the smoke-tested modules (sections 4 and 5).

#### Creaking Skull challenge (`creakingSkull`)

Creaking Skull fights with a swarm (kind rolled per seed) and a windy or bouncy arena (rolled per seed). He is often
the first boss of a seed, met with little gear: wind and Winged Skeletons together are the hardest mix (the review of
2026-10-20 measured the most slowdown of any boss there: 7.8 % of the frames with Winged Skeletons and wind, with the
mild speed roll).

| Parameter | Default | Values |
|---|---|---|
| Swarm `swarm` | Random kind (rolled per seed) | `off`, `random`, `ghost`, `wingedSkeleton`, `medusaBlue`, `medusaYellow`, `zombie` |
| Swarm enemies alive at once `swarmMax` | 3 (1 to 4) | number |
| Room slots kept free `swarmReserve` | 8 (4 to 30) | number |
| Arena effect `roomEffect` | Windy or bouncy (rolled per seed) | `off`, `windy`, `bouncy`, `random`, `both` (test) |

Code modules: `swarms`, `roomEffects`. Design: section 3.7. Boss gym: Creaking Skull. Credit: Xanthus (windy and bouncy room modifiers from Aria of Sorrow Reprise (our port)).

#### Manticore challenge (`manticore`)

Manticore fights with a swarm (kind rolled per seed) and a windy or bouncy arena (rolled per seed). His room's enemies
need every free colour palette after the fight, so the swarm gives its palette back at the killing blow (the swarm
module's "clear at the kill", always on now).

| Parameter | Default | Values |
|---|---|---|
| Swarm `swarm` | Random kind (rolled per seed) | `off`, `random`, `ghost`, `wingedSkeleton`, `medusaBlue`, `medusaYellow`, `zombie` |
| Swarm enemies alive at once `swarmMax` | 3 (1 to 4) | number |
| Room slots kept free `swarmReserve` | 8 (4 to 30) | number |
| Arena effect `roomEffect` | Windy or bouncy (rolled per seed) | `off`, `windy`, `bouncy`, `random`, `both` (test) |

Code modules: `swarms`, `roomEffects`. Design: section 3.7. Boss gym: Manticore. Credit: Xanthus (windy and bouncy room modifiers from Aria of Sorrow Reprise (our port)).

How they work (both):

* Configuration only (`src/engines/diamond/mods/creakingSkull.ts`, `manticore.ts`): `api.arena()` lists the boss with
  his challenge as the owner of his swarm and arena effect, and the swarm and room-effect modules write his rows
  (BossFlags bit 11 for Creaking Skull, 10 for Manticore). The rolls use the module streams `swarms/boss/<boss>` and
  `roomEffects/boss/<boss>`, the same as before, so a seed gives the same swarm kind and arena effect as with the
  retired switches.
* Each challenge has its own swarm caps (`swarmMax`, `swarmReserve`); before, the two bosses shared Boss swarms'.

**Test it yourself:**

1. Dev build, switch on the DEBUG boss gym, gym to Creaking Skull (early loadout): swarm only (arena effect off),
   then swarm + windy, then swarm + bouncy. Then the same at Manticore.
2. Check: the swarm starts about 2 s into the fight, never more than three at once, correct sprites and colours; the
   arena effect starts about 1.5 s in with its "Windy" / "Bouncy" label; kill the boss: the swarm vanishes, the
   effect stops, orb, soul and doors work. After Manticore, the room's own enemies (Gargoyles, Ghost Dancers) still
   load with their colours.
3. Watch the slowdown at Creaking Skull with Winged Skeletons and wind. Pass: one win in five attempts with the early
   loadout.

### 6. Great Armor challenge (`greatArmor`)

List item: "Great Armor (with random swarm and windy/bouncy)".

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-19 headless mGBA 0.10.5: swarm part as for Boss swarms (all four kinds, defaults rolled per seed, with windy and with bouncy, 6 ROMs incl. boss shuffle / door rando); the arena effect itself is the roomEffects module's (its own smoke test).

Great Armor fights with a swarm (kind rolled per seed) and a windy or bouncy arena (rolled per seed). Each part can be set or turned off on its own.

| Parameter | Default | Values |
|---|---|---|
| Swarm `swarm` | Random kind (rolled per seed) | `off`, `random`, `ghost`, `wingedSkeleton`, `medusaBlue`, `medusaYellow`, `zombie` |
| Swarm enemies alive at once `swarmMax` | 3 (1 to 4) | number |
| Room slots kept free `swarmReserve` | 8 (4 to 30) | number |
| Arena effect `roomEffect` | Windy or bouncy (rolled per seed) | `off`, `windy`, `bouncy`, `random`, `both` (test) |

How it works:

* Configuration only: the swarm module and the room-effect module write Great Armor's rows (kind and effect rolled per seed). Great Armor sleeps until Soma comes close; swarm and effect start only after he wakes (he becomes a live entity then).

**Test it yourself:**

1. Gym to Great Armor: swarm only (arena effect off), then swarm + windy, then swarm + bouncy.
2. Repeat with the early loadout (the boss shuffle can make him an early boss) and with Fuse `enemy=RandomNoLimit` / `enemystat=Random`.

Code modules: `swarms`, `roomEffects`. Design: section 3.7. Boss gym: Great Armor. Credit: Xanthus (windy and bouncy room modifiers from Aria of Sorrow Reprise (our port)).

### 7. Big Golem challenge (`bigGolem`)

List item: "Big Golem (with random swarm and windy/bouncy)".

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-19 headless mGBA 0.10.5: swarm part as for Boss swarms (all four kinds, defaults rolled per seed, with windy and with bouncy, 6 ROMs incl. boss shuffle / door rando); the golem loads first (spawn only once the fight runs and he is up); the arena effect itself is the roomEffects module's.

Big Golem fights with a swarm (kind rolled per seed) and a windy or bouncy arena (rolled per seed). Test bouncy against his laser carefully.

| Parameter | Default | Values |
|---|---|---|
| Swarm `swarm` | Random kind (rolled per seed) | `off`, `random`, `ghost`, `wingedSkeleton`, `medusaBlue`, `medusaYellow`, `zombie` |
| Swarm enemies alive at once `swarmMax` | 3 (1 to 4) | number |
| Room slots kept free `swarmReserve` | 8 (4 to 30) | number |
| Arena effect `roomEffect` | Windy or bouncy (rolled per seed) | `off`, `windy`, `bouncy`, `random`, `both` (test) |

How it works:

* Configuration only (swarm and room-effect modules). The golem loads his parts first: the swarm never loads anything before the fight runs and he is up. His intro freezes the room; DiamondSoul pauses with it.

**Test it yourself:**

1. Gym to Big Golem: swarm only, swarm + windy, swarm + bouncy (watch bouncy against his laser).
2. Repeat with the early loadout and with Fuse enemy / stat randomizers.

Code modules: `swarms`, `roomEffects`. Design: section 3.7. Boss gym: Big Golem. Credit: Xanthus (windy and bouncy room modifiers from Aria of Sorrow Reprise (our port)).

### 8. Double Headhunter (`doubleHeadhunter`)

List item: "Double Headhunter?". **Experimental.**

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-19 headless mGBA 0.10.5 (tools/emu/scripts/doubleHeadhunter-smoke.mjs, gym mid loadout, god mode, RAM-forced HP): on the vanilla map (start, below50, nogate test option), CopperSoul2026+QoL 424242 (Headhunter behind 2:16) and 777 (QoL first), Fuse DoorAllBosses 9999: the copy materialises once after her intro with 70 % (in every form), no second input lock; 3600 frames with both fighting, no crash, at most 18/46 room slots, 76/135 particles, 5/32 affine; first death in either order: no orb, no soul, no gear reset, fight bit on, shelf of heads and event bit kept; last death: exactly one orb and one soul, BossFlags bit 4, fight over. 2026-10-19 re-run with the copy at 100 % (the new default, the user's decision; doubleHeadhunter-smoke.mjs on the vanilla map start and below50, and CopperSoul2026+QoL 424242): the copy came once with her full HP (700 of 700; 1113 of 1113 on CopperSoul2026 424242), no second intro; 3600 frames with both fighting: her form change refilled her to exactly her HP (never above it, nothing to cut), at most 18/46 room slots, 75/135 particles, 5/32 affine; either kill order: the first death gave no orb and no soul and kept the shelf of heads, the last exactly one orb and one soul, BossFlags bit 4, fight over; no watchdog event. The share path re-checked at 70 % (vanilla: 490 HP, her refill cut back once).

A second Headhunter joins right after her intro (or, optionally, once the first drops below half her HP) with her full HP by default (100% of her HP in this ROM, in each of her forms: she refills her HP between forms; a smaller share can be set). The fight counts as won only when both are dead: then exactly one orb and one soul appear and the doors open. Each Headhunter still gives her EXP. Experimental: watch for graphics glitches and slowdown.

| Parameter | Default | Values |
|---|---|---|
| Second Headhunter HP `copyHpPercent` | 100% (10% to 100%) | number |
| The second one appears `appear` | Right after her intro | `start`, `below50` |
| One orb and one soul, after both are dead (test) `singleReward` | on | on / off |

How it works:

* Frame hook 3 (slot `0x087B6000`, 788 B; RAM `0x0203F260`; uid 0x3E). The copy appears 30 frames after her intro (or, with `below50`, once the first is below half her HP in her current form) at x 208, or 144 / 368 when Soma stands near there, with no second walk-in. Her damage handler refills HP at each form change; the module cuts every refill of the copy back to her share (at 100 %, the default, the refill already is her share and nothing is cut).
* Gate (with `singleReward`): BLs at `Create_BossOrb` `0x080D6EFA` and `SpawnSoulForBoss` `0x080D730A` to the trampolines `0x081075A0` / `0x081075A8` hold the orb and the soul back while another Headhunter is alive or still dying. The first death also keeps the shelf of heads behind her and her event bit (restored), so the fight goes on; the last death gives exactly one orb and one soul, BossFlags bit 4, the doors, the QoL gear reset and Fuse's BossLevels once.
* Each Headhunter still gives her EXP. `singleReward` off (test): the vanilla rewards for each kill.

**Test it yourself:**

1. Gym to Headhunter (mid loadout): the copy joins right after the intro with her full HP (100 %, the default).
2. Kill one: no orb, no soul, doors shut, music on, the shelf of heads stays. Kill the other: exactly one orb and one soul, doors open. Then the other order, and the `below50` variant.
3. Watch for graphics glitches and slowdown (experimental). Pass: one win in five attempts.

Code modules: `doubleHeadhunter`. Design: section 3.11. Boss gym: Headhunter.

### Headhunter: all forms at once (`headhunterForms`)

Not a list item: the site owner's request of 2026-11-07 (and their answers to its design questions: its own switch,
each form's HP as a share, the forms spread out right after her intro, EXP once). Its own switch, off in every preset.
**Experimental.** Our own code. Research: docs/re/diamond/bosses.md 5.4.

**Status:** implemented; emulator smoke-tested (2026-11-07); not human-tested yet. The site owner's first play-test
(2026-11-07: "only the phase 1 version actually has any movement or behavior, the other two are frozen, and phase 2 has
messed up graphics") found two bugs, both fixed the same day: the copies' head helpers (below) and her paged graphics
(the owner chose flicker over fewer forms). Emulator: headless mGBA 0.10.5 (`tools/emu/scripts/headhunterForms-smoke.mjs`
and `headhunterForms-gfx.mjs`, ROMs from `headhunterForms-roms.mjs`; `npm run emu:headhunter-forms`) on twelve test
builds after the fixes (the vanilla map at 100 % and at 50 %, with turns every second frame, with the weapon and the
armor per kill, with the enemy speed roll; CopperSoul 2026 + QoL 424242 (her HP 1113, Soma in from the right), 777 (QoL
first, her HP 399), 424242 with the speed roll and 424242 with the speed roll and turns every second frame; Fuse
DoorAllBosses 9999; the DiamondSoul ruleset 424242 and 31337): 606 / 606 smoke checks, no watchdog event; the graphics check on six of them: no sprite drawn
from the wrong tiles with the module on (up to 1033 of 1154 frames with its multiplexer switched off); details in
docs/EMULATOR-TESTS.md section 9f. Unit tests: `tests/diamond-headhunterForms.test.ts` (18 / 18 with `AOS_ROM` and the
emulator).

Headhunter normally fights in three forms one after another: the lady, the flying hag and the lizard. When a form's HP
runs out she gets her HP back and changes into the next form; only the lizard dies. With this switch two more
Headhunters appear right after her intro, spread out away from Soma, and change into her second and third form at once
(the way she changes in the normal fight), so all three forms fight together. Each has a single bar of HP (her full HP
in this ROM by default; a smaller share can be set) and dies at its end instead of changing form. The fight counts as
won only when all three are dead: then exactly one orb and one soul appear and the doors open. Only the last one gives
EXP, as in the normal fight (where only the last form gives it). Double Headhunter is off while this is on.

Her graphics come in pages, and video memory holds only one of the pages the hag and the lizard draw from: where both
need the same part of it, they (and what they throw) are drawn in turns, so they flicker. The lady is always drawn.

| Parameter | Default | Values |
|---|---|---|
| HP of each form `hpPercent` | 100% (10% to 100%) | number |
| Turns `flicker` | every frame | `everyFrame` (the fastest flicker, more slowdown), `everyOtherFrame` (a slower blink, less slowdown) |

How it works:

* No frame hook and no hook bit (the gym's B does not switch it off). Slot `0x087BF000` (0x1000 bytes, 2096 used), RAM
  `0x0203F2F0` (0x10 bytes: the fight's status, the copies, the room snapshot, counters for the emulator scripts) and
  `0x0203F6E0` (0x20 bytes: the unit multiplexer).
* Her intro's end: a BL at `0x08081FD8` (her AI, where it sets form 1 once the intro reports done) through the
  trampoline `0x08107538`. The original starts the fight as usual, and in the same game frame two copies are made with
  `ds_spawn` (var A 1 like the room's record): uid 0x3D, which turns into the lizard, at the first of the spots x 368,
  208, 144, 272 that is at least 64 px from Soma, and uid 0x3E, which turns into the hag, at the next such spot (with
  Soma in from the left 368 and 144, from the right 368 and 208; she stands at 304). Each copy starts with intro step 4
  (no second walk-in or input lock), her share of the HP (the original is cut to it too) and the change into her form as
  her damage handler starts it: the same state and substate, the head that flies off and the animation for the hag,
  the change sounds and the hard-mode attack bonus. That game frame takes 6 to 8 frames (one short hitch at the start).
  Not in Julius mode (her vanilla forms there), and a refused copy is not tried again (no run used more than 18 of the
  46 room slots, 77 of the 135 particle slots or 16 of the 32 affine matrices).
* The head helpers (the first play-test's frozen copies): her create builds three helpers, one per form; the one of a
  form waits until her form is that one, runs once, moves her AI on at its end and deletes itself. A copy started past
  a form kept that form's helper, which moved her on at the wrong time (the hag ended up in an empty step of her AI and
  stood still for good). Right after each copy's create the helpers of the forms it skips are deleted, so only her own
  form's helper runs, when it runs in the normal fight.
* Graphics (the first play-test's garbled hag): her graphics `0x08118F00` are paged: one VRAM slot of two halves, the
  first always holding page 0 (the lady, the head helpers), the second swapping pages 1 to 3 (the hag and what she
  throws: page 1; the lizard and her fire: page 2; some of the lady's attacks: page 3). A page is four units of 2 KiB
  (rows of 32 pixels), and most frames draw from one or two of them. Every sprite drawn from her slot draws through the
  module (its draw callback; new ones are taken over from their second frame on). Once a frame the module decides which
  page each unit holds at the next VBlank and copies the units that change (2 KiB each, through the game's VBlank copy
  list): the units of sprites made this frame first, then the units the other sprites drew from in the frame before;
  where two pages want one unit, the pages take turns, every frame or every second frame (`flicker`); a sprite whose
  frame needs a unit that holds another page is not drawn that frame. A BL at `0x0803EFE2` (the game's own whole-page
  load of a sprite's new frame, trampoline `0x08107530`) holds the game's loads of her slot back while the module does
  this, and lets them through again once it stops. Hitboxes, damage and timing are untouched.
* One bar each: a BL at `0x08083AE2` (her damage handler, HP <= 0, where it reads her form) through `0x08107540`.
  While the fight has a copy, every Headhunter takes the death path there: the last one up the vanilla form-3 path with
  EnemyCheckDrops (her EXP), one that dies while another is still up the same path right after it (no EXP).
* The gate: Double Headhunter's sites `0x080D6EFA` and `0x080D730A` and trampolines `0x081075A0` / `0x081075A8`, with
  this module's own copy of the gate (the two mods are never on together, so the sites never get two owners in one
  build): the orb and the soul wait for the last death, and with them BossFlags bit 4, the doors, the QoL gear reset,
  Fuse's BossLevels and the weapon / armor per kill. A held-back death puts back the shelf of heads and her event bit.
* Double Headhunter's own module and bytes are unchanged (its links give the same ROM as before).

Slowdown: the unit copies cost time. In the emulator with Soma standing still (about 1200 frames, lag frames with the
multiplexer off, i.e. garbled, and on): vanilla map 23 / 106, with turns every second frame 62; CopperSoul 2026 424242
51 / 72; DoorAllBosses 11 / 29; the DiamondSoul ruleset 424242 67 / 85 and 31337 51 / 91 (every second frame; 144 with
turns every frame). With the bot fighting: vanilla 102 (52 every second frame), ruleset 424242 228 of about 1000
frames.

**Test it yourself:**

1. Gym to Headhunter (mid loadout). After her intro two more ladies appear left and right: one's head flies off and
   she rises as the flying hag, the other flashes white and turns into the lizard; the original stays the lady.
2. All three move and attack. Where the hag and the lizard are both on the screen they flicker (with `flicker` every
   second frame: a slower blink), but no sprite shows wrong tiles. The lady never flickers.
3. Kill them in any order: each dies at the end of her first bar (no form change, no HP refill). The first two give no
   orb, no soul and no EXP; the doors stay shut, the music and the shelf of heads stay. The last gives exactly one orb,
   one soul and her EXP, and the doors open. With the weapon or armor per kill on: the new item only after the last.
4. Watch for slowdown (experimental). Pass: one win in five attempts.

Known gaps: the first two deaths still flicker the shelf of heads during their death animation before the module puts
it back (as in Double Headhunter); the emulator runs use god mode and RAM-forced HP (no full-HP fight was played); QoL
softcore death and a reload in her room were not exercised; on Fuse DoorAllBosses 9999 the bot could not reach the
lizard in the first runs, so the harness put her beside Soma once in each kill order; the lizard is drawn in only about
a third of the frames while the hag is near her (the pages take turns three ways when the lady draws from page 3 too).

Code modules: `headhunterForms`. Design: section 3.17. Boss gym: Headhunter.

### 9. Hard-mode Death (`deathSickles`)

List item: "Hard mode death (extra mini scythes)".

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-18 headless mGBA 0.10.5 (tools/emu/scripts/roomEffects-matrix.mjs): gym Death, sickles counted per frame: vanilla 1/128 frames, Hard 1/64, Harder 1/32, Hardest 1/16; in a hard-mode game 64/64/32/16; CS2026+QoL 424242 Harder 1/32; up to 15 alive, 27/46 room slots, no watchdog event.

In his first form Death throws small homing sickles; on normal difficulty one every 128 frames, in hard mode one every 64. This uses the hard-mode rate (or faster) without turning on the game's hard mode, so damage, drops and everything else stay normal.

| Parameter | Default | Values |
|---|---|---|
| Sickle rate `level` | Hard: one per 64 frames (the hard-mode rate) | `hard`, `harder`, `hardest` |

How it works:

* No code: Death's first form spawns a homing sickle whenever its frame counter & mask is 0; the mod rewrites the two mask immediates (`movs r0,#0x7F` at `0x080BE92E`, `movs r0,#0x3F` at `0x080BE93C`, both checked first). Hard: normal 0x3F (one per 64 frames), hard-mode file unchanged; Harder: 0x1F (32) both; Hardest: 0x0F (16) both. A hard-mode file never gets easier.
* Measured in the emulator: 1/64, 1/32, 1/16 frames as set; at Hardest up to 15 sickles alive, 27 of 46 room slots, no slot or affine exhaustion.

**Test it yourself:**

1. Gym to Death (mid loadout). Count the small sickles in his first form: about 9 per 10 s at Hard, 19 at Harder, 38 at Hardest.
2. Five attempts per level; the default should be the hardest level with at least one win in five.

Code modules: `deathSickles`. Design: section 3.1. Boss gym: Death.

### Death's second form: the two test builds (retired) and the sickles

**Death phase 2: double and +25% speed were retired on 2026-10-22** (the user's to-do list): Death's second-form
challenge is Death phase 2: sickles (below, in the DiamondSoul ruleset). The two switches are never on and their test
presets are gone; their code stays in the shared module `deathPhase2` (their option bytes stay 0). What follows up to
"Death phase 2: sickles" describes them as they were.

The 2026-10-20 play-test feedback kept Hard-mode Death (his first form) and asked for two test builds of his
**second form** (after his transformation: the robed Death with the double scythe): two of them at once, and one 25 %
faster. Each is its own **experimental** switch with its own dev test preset; neither is in the DiamondSoul ruleset
until you have tested it. The two switches can be on together (two Deaths, both faster) but no preset does that.
How Death's fight works (one body entity for both forms, his HP, the scythe, the reward sphere): research
`docs/re/diamond/bosses.md` 6.1.

| Preset (dev builds) | What it sets |
|---|---|
| **Test: Death phase 2 double** | Death phase 2: double (second Death at 100 %), Hard-mode Death (Hard), the boss gym: a new game goes straight to Death's door with the mid loadout |
| **Test: Death phase 2 +25% speed** | Death phase 2: +25% speed, Hard-mode Death (Hard), the same gym route |

Both presets set the gym (like the Graham and Balore test presets), so the output is a -DSTEST test build.

#### Death phase 2: double - retired (`deathPhase2Double`)

Not a list item (play-test feedback 2026-10-20: "double Death on his second phase").

**Status:** implemented; experimental; emulator smoke-tested, not human-tested yet (see the test-status note).

When Death transforms (his first form's 2000 HP are gone), a second Death appears beside him the moment his
transformation's animation starts, 96 pixels away at his height, on the side away from Soma that stays on the screen,
and transforms with him; from then on both fight the second form at the same time, each with his own double scythe. The
second Death has, by default, the full second-form HP: 2444, 100 % of the HP his code sets (a smaller share can be set).
The fight counts as won only when both are dead, in either order: then exactly one orb and one soul appear,
BossFlags bit 1 is set and the doors open; each Death gives his EXP (4444 each on the vanilla table).

| Parameter | Default | Values |
|---|---|---|
| Second Death HP `copyHpPercent` | 100 % | 10-100 % in steps of 5 (of his second-form HP in this ROM, 2444) |

How it works (module `deathPhase2`, frame hook 13, our own code, no vanilla byte changed):

* The frame hook (Death's room only) sees his body enter the transformation's animation (state 2, substate 2) and
  spawns a second body through `Load_Entity` (uid 0x3E, var A 0: no intro). Before any of its entities runs, the
  first-form body its create made is deleted, its HP is set and it is put into the same point of the transformation;
  it makes its own two scythe ends at the animation's frame 48. Graphics and the room palette entries are the first
  Death's (the room has no free palette): nothing new is loaded. The first Death stays the "current boss".
* One orb and one soul: Death's rewards come from a "reward sphere" his death makes (it appears 64 frames after the
  killing hit, grows, waits 96 frames, then calls `SpawnSoulForBoss` and `Create_BossOrb`). A sphere that reaches that wait while
  the other Death still fights, is still dying before his sphere, or has his own sphere on its way, shrinks away at
  once without calling them. No vanilla site (the orb / soul gate sites belong to Double Headhunter).
* Fuse's stat randomizer does not change Death's HP: his code stores 2444 (second form) and 2000 (first form) itself;
  the enemy table's HP, which Fuse rolls and the `+Hp` / `-Hp` name tag reports, is never used for him (ATK and DEF are).
* Spawn refused (no room slot): tried three times 20 frames apart, then the first Death fights alone with his vanilla
  rewards.
* Graphics (added 2026-10-20 after the review: one Death was sometimes drawn with the other's tiles). Death's graphics
  are paged: four 8 KiB pages, of which VRAM holds two (one always page 0; the other swaps between pages 1-3, whichever
  his current frame needs). The second Death shares that slot (8 KiB more VRAM is not free), so when the two show
  frames from different pages one of them was drawn from the other's page (4 % of the second-form frames). A **page
  multiplexer** fixes it without more VRAM, as for the second Julius: while the double runs, both Deaths and their dash
  afterimages draw through the module's draw routine, which picks once per frame the page the swap half holds (after
  every update of the frame) and skips a sprite whose frame needs another page. One Death needing a page, or both the
  same: both drawn as in the game; different pages: they take turns frame by frame (a short flicker, in a few percent of
  the frames) instead of a garbled body. Drawing only: hitboxes, damage and timing are untouched. When the second Death
  is gone, the first gets the game's draw routine back.

Measured in the emulator (2026-10-20, `tools/emu/scripts/deathPhase2-smoke.mjs`, vanilla map and CopperSoul2026 + QoL
424242): the second Death 1 frame after the first's transformation animation, 96 px beside him, 2444 HP, in the same
transformation, its first-form body deleted before it ran; both in the second form within 1 frame of each other (398
frames after the transformation starts, as one Death alone), each with his two scythe ends; the room's palette entries
unchanged (rows 0, 2, 1 of one palette); 3600 frames with both fighting: at most 12 of 46 room slots, 86 of 135
particles, 5 affine matrices, no sprite line lost on the per-scanline OBJ budget (mGBA's model, 900 OAM samples), lag 4
(vanilla) / 12 (CopperSoul) of 3600 frames; the pause menu kept both, their colours and scythes; kill orders first /
second / both in the same frame / one after the other: no orb, no soul, no BossFlags bit and the fight on after the
first death, then exactly one orb and one soul, BossFlags bit 1, the fight over; with every room slot full the second
Death is refused three times and the first gives the vanilla orb and soul. Graphics
(`tools/emu/scripts/deathPhase2-gfx.mjs`, the multiplexer off and on from the same savestate, the same gameplay): a
Death body drawn from the wrong page in 88 of 2399 frames (vanilla) and 11 of 2399 (CopperSoul) with it off, 0 with it
on; stale dash afterimages 50 / 30 -> 0; the transformation 0; lag about the same (10 / 11 and 13 / 12 of 2400 frames;
in a frame where the two need different pages the multiplexer queues one more 8 KiB page load, which can tip a frame
that is already at the CPU limit: with both test switches on together, no preset, 196 against 168 of 2400 frames).

Known limits: when the two Deaths' frames need different graphics pages they are shown in turns, every other frame (a
30 Hz flicker of both, in a few percent of the frames: 22-177 of 2400 in the runs above). Two Deaths share the looping
sound of the thrown scythe (one stopping it can cut the other's short);
the first death's white flash covers both; each Death gives EXP and his drop roll. The gym's B (hooks off) switches the
spawn and the one-orb rule off (with both already up, each death then gives its own orb and soul).

**Test it yourself:**

1. Dev build, preset **Test: Death phase 2 double**, generate, new game: you stand at Death's door with the mid loadout.
2. Beat his first form (Hard-mode sickles) and watch the transformation: a second Death must appear beside him at once,
   transform with him and fight with his own scythe; no wrong colours and no scrambled body (a short flicker of both
   now and then is the graphics fix at work).
3. Fight both. Kill one: no orb, no soul, the doors stay shut, the other fights on (the music continues). Kill the
   other: one orb and one soul, the doors open. Try the other kill order once.
4. Five attempts. Pass: one win in five (DIAMONDSOUL-DESIGN.md 4.6). Note any slowdown or missing sprite.

Code modules: `deathPhase2` (shared with Death phase 2: +25% speed). Design: section 3.1. Boss gym: Death.

#### Death phase 2: +25% speed - retired (`deathPhase2Speed`)

Not a list item (play-test feedback 2026-10-20: "increase his speed by 25% on the second phase").

**Status:** implemented; experimental; emulator smoke-tested, not human-tested yet (see the test-status note).

From the end of his transformation until his killing blow, Death, his double scythe and its sprite overlay run 25 %
faster: one extra game update on 2 of every 8 frames, so exactly 10 updates every 8 frames (his moves, dashes, scythe
throws and pauses all take 20 % less time). His intro, his first form (with Hard-mode Death or without), the
transformation and his death sequence run at normal speed, and so does everything while the game is paused or an event
runs. It is its own mechanism, apart from the speed roll (which leaves bosses out since 2026-10-20; if a build's roll
still includes them, a warning says that Death's rolled class adds to the +25 %).

| Parameter | Default | Values |
|---|---|---|
| Speed in his second form `percent` | +25 % | `25` (10 updates per 8 frames); test builds also `50`, `75`, `100` |

How it works (module `deathPhase2`, frame hook 13, our own code; the idea of running an update twice is Xanthus's
Reprise hyper mode): on the frames whose phase (frame counter & 7) is 0 or 4, the frame hook runs the update function
of every Death body in a second-form fight state (3-6) with HP left, of his two scythe ends (their states 1-8) and of
his overlay once more, before the game's own update. With Death phase 2: double on as well, the second Death takes his
extra updates on phases 2 and 6, between the first's.

Measured in the emulator (2026-10-20, vanilla map and CopperSoul2026 + QoL first, seed 777): first form 240 updates in 240
frames; transformation 398 frames as without the mod, no extra update in it; second form 1.248 / 1.242 updates per game
frame (the body's own counter) and 1.249 / 1.247 for the scythe, the module's extra updates on exactly 450 of 1800
frames, no lag (0 of 3600 frames); no extra update from his killing hit on; one orb, one soul, BossFlags bit 1.
Together with Death phase 2: double (both on, not a preset): both Deaths at 1.24-1.25, but the game lags in about
7-8 % of the frames (294 of 3600, 116 of 1800; 11 % before the second Death's phase offset was added).

**Test it yourself:**

1. Dev build, preset **Test: Death phase 2 +25% speed**, generate, new game: Death's door, mid loadout.
2. His first form and the transformation must look exactly as without the mod; from the second form on he moves,
   dashes and throws the scythe visibly faster; the scythe spins faster with him.
3. Five attempts. Pass: one win in five. Note any slowdown.

Code modules: `deathPhase2` (shared with Death phase 2: double). Design: section 3.1. Boss gym: Death.

#### Death phase 2: sickles (`deathPhase2Sickles`)

Not a list item (the user's idea of 2026-10-22: "keeping the mini scythe spawns active during phase 2", instead of the
double or the speed-up). Research: `docs/re/diamond/bosses.md` 6.2.

**Status:** implemented; experimental; emulator smoke-tested; human-tested (2026-10-24) (see the test-status note).

In his first form Death throws small homing sickles; in his second form he normally stops. With this switch they keep
coming in the second form at the chosen rate, and they break when he dies. In the DiamondSoul ruleset since 2026-10-22
(every 128 frames, the normal-mode rate, since 2026-11-06 at the site owner's request; every 64 frames before). His
first form and its sickles are unchanged.

| Parameter | Default | Values |
|---|---|---|
| One sickle every `rate` | 64 frames | `128` (his first form on normal), `64` (the hard-mode rate), `32` |

How it works (module `deathPhase2`, frame hook 13, our own code):

* The spawn is the game's own: `GetRoomEntitySlot(0x080BDAF1)`, the child's `+0x14` = his slot, `+0x59 |= 2`, as at
  `0x080BE944`; the module runs the new sickle's create at once from the hook.
* The game breaks every sickle while bit 0 of his `+0x14` is set, and that bit is set when his first form dies. Only his
  first-form state and the sickle read it, so the hook clears it in his second form (states 3-6) and sets it again in
  his death (state 7): his sickles break with him.
* His graphics are paged (one OBJ slot holds his always-there page, another swaps pages 1-3 as he animates). The
  sickle's frames (89-94) are on page 1, which his second form never holds, so they would be drawn with pieces of his
  robe, and the sickle would ask for page 1 for him whenever its frame changed. The sickles get one OBJ slot of their
  own: the first 2 KiB of page 1 (a raw graphics entry at `0x087C7000`, written at generate time from your ROM), loaded
  once per fight with the game's own loader (`LoadOBJTilesGfx`, freed at the next room change). Each sickle is switched
  after its create to plain animation and that slot; his own page is queued again behind anything its create asked for.
  When no OBJ slot is free (slots 12 and 13 are free in his fight in every run), no sickle comes in the second form.

Measured in the emulator (2026-10-22, `tools/emu/scripts/deathPhase2Sickles-smoke.mjs`, gym mid loadout, Hard-mode Death,
a bot fighting, 3600 frames of the second form): 28 / 55 / 107 sickles at 128 / 64 / 32 frames (28 / 56 / 112
expected), 53 on the DiamondSoul ruleset at 64, 104 with two Deaths at 64; every flying sickle drawn from the tile slot
(4357 of 4357 OAM samples); his swap page the one his frame needs (62-86 of 63-86 samples; the baseline 98 of 98);
lag 0 of 3600 at every rate alone and on the ruleset, 108 of 3600 (3 %) with Death phase 2: double; no free OBJ slot:
status "no free OBJ slot", no sickle, no crash; the kill: BossFlags bit 1, no sickle flying 90 frames into his death.

**Test it yourself:**

1. Dev build, preset **Test: Death phase 2 sickles**, generate, new game: Death's door, mid loadout.
2. His first form as with Hard-mode Death; after his transformation small homing sickles keep appearing (a sparkle,
   then a spinning scythe that flies at Soma), about one per second at 64 frames.
3. They must look like the first form's (orange handle, white blade), never like pieces of his robe; he must never
   flash with wrong tiles when one appears.
4. Kill him: the sickles in the air break, one orb and one soul come. Five attempts. Pass: one win in five.

Code modules: `deathPhase2` (shared with Death phase 2: double and +25% speed). Design: section 3.1. Boss gym: Death.

### 10. Legion challenge - retired (`legion`)

List item: "Legion (with random swarm)".

**Retired on 2026-10-22**: Legion's challenge is Legion: tough corpses, early lasers (next section, in the DiamondSoul
ruleset). The switch is never on; a link that sets it decodes with a warning. What follows is the switch as it was.

**Status:** implemented; emulator smoke-tested, not human-tested yet. Emulator: 2026-10-19 headless mGBA 0.10.5: swarm (max 2, 14 slots kept free) with all four kinds and the seed rolls on 12 ROMs incl. boss shuffle / door rando / AreaExpert; a 6000-frame real-damage fight kept the swarm at <= 2 and stopped it 8 frames after the core died.

Legion fights with a swarm (kind rolled per seed), at most two at once and with extra room slots kept free because Legion itself is made of many parts.

| Parameter | Default | Values |
|---|---|---|
| Swarm `swarm` | Random kind (rolled per seed) | `off`, `random`, `ghost`, `wingedSkeleton`, `medusaBlue`, `medusaYellow`, `zombie` |
| Swarm enemies alive at once `swarmMax` | 2 (1 to 4) | number |
| Room slots kept free `swarmReserve` | 14 (4 to 30) | number |
| Arena effect `roomEffect` | Off | `off`, `windy`, `bouncy`, `random`, `both` (test) |

How it works:

* Configuration only (swarm module; the room-effect module when an arena effect is set). At most two swarm enemies, 14 room slots kept free: Legion is made of many entities. Its long intro (about 1000 frames) runs before the swarm starts.

**Test it yourself:**

1. Gym to Legion (mid loadout): swarm only, then with an arena effect. Long fight: watch for slowdown and that the swarm stops when the core dies.

Code modules: `swarms`, `roomEffects`. Design: section 3.7. Boss gym: Legion. Credit: Xanthus (windy and bouncy room modifiers from Aria of Sorrow Reprise (our port)).

### Legion: tough corpses, early lasers (`legionCorpses`)

Not a list item: a Legion mod of 2026-10-21, instead of the swarm and arena effect of the Legion challenge (retired on
2026-10-22: this is Legion's challenge now, in the DiamondSoul ruleset). The user's design after the corpse
measurements: the corpse cap stays at the game's four, the corpses get 500 HP, all three laser arms come out at the
first shell break.

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24); experimental. Emulator: 2026-10-21 headless mGBA
0.10.5 (`tools/emu/scripts/legionCorpses-smoke.mjs`; vanilla + gym as the baseline, the mod at its defaults, with
early lasers off, with the game's HP, and on the DiamondSoul ruleset's base, seed 424242, the Legion challenge and
Kaizo Graham off): every corpse read on the frame it appeared had the set HP (500; 200 on the baseline and with
200), never more than four alive, Legion's corpse counter equal to the corpses alive; after exactly one shell piece
broke, 18 laser-arm segments (three arms) with early lasers and 6 (one arm, the game's order) without; the kill
completed on every ROM (BossFlags bit 5, the orb, the next weapon of New weapon at every boss kill). Lag frames in
1800 frames of fighting with one piece broken and four corpses alive: baseline 0, early lasers off 0, the defaults
16, the defaults on the DiamondSoul ruleset 113 (6 %).

Hitting Legion's shell drops corpses (at most four at a time, the game's own limit, which stays); they get more HP
(200 in the game). Normally one laser arm comes out of the core when the first shell piece breaks and the other two
only when the whole shell is gone; with early lasers all three come out at the first break. Experimental:
with all three arms out while corpses are alive the game slows down in places (measured on the DiamondSoul ruleset:
about 7 % of the frames while four corpses are out).

| Parameter | Default | Values |
|---|---|---|
| Corpse HP `corpseHp` | 500 HP (50 to 2000, step 50) | number |
| All three lasers at the first break `earlyLasers` | on | on / off |

How it works:

* Three vanilla sites, no code, no RAM, no hook (module `legionCorpses`; the engine checks each against the EXPECT
  bytes before writing). Corpse HP: the corpse's create function (`0x0809F304`) has `movs r0,#200; strh
  r0,[r4,#0x34]`; the six instructions before it (the parent's attack byte copied to the corpse) are packed into three
  and the HP is built as `(hi << 8) + lo` (site `0x0809F3BE`, 16 bytes). Early lasers: Legion's main update creates
  each arm once; arms 2 and 3 wait for `cmp r0,#15` (all four shell pieces broken, the low nibble of Legion's `+0x1A`);
  the mod makes them `cmp r0,#0; beq` like arm 1 (sites `0x0809CE0C`, `0x0809CEC0`). Each part is written only when
  it changes something (HP 200 leaves the HP site vanilla; early lasers off leaves the two gates).
* The corpse cap (`cmp r0,#3` at `0x0809EFD2`) and the 16 / 64 drop chance per hit are left alone. Measured before
  this design (2026-10-21, `docs/re/diamond/bosses.md` 4.2): a cap of 5 or 6 still ran without lag in the game's
  order, but with all three arms out every extra corpse adds lag, so the cap stays at four.
* Corpses are particle-slot entities (`0x49`-`0xCF`), so they never compete with the room slots. Sprites stay far
  below the 128 OAM entries (about 30 to 60 in use).

**Test it yourself:**

1. Dev build, preset **Test: Legion corpses + early lasers** (or switch on this mod and the DEBUG boss gym, target
   Legion). New game, walk through the door, wait for his intro.
2. Hit the shell: corpses drop off it (at most four); each should take two and a half times as many hits as before.
3. Break one shell piece: three laser arms should come out of the hole at once. Watch for slowdown while they sweep
   and corpses are alive (expected in places, mostly on the DiamondSoul ruleset).
4. Kill him: the orb and the soul come, the doors open.

Code module: `legionCorpses`. Design: section 3.13. Boss gym: Legion. Our own work (no third-party code).

### 11. Balore challenge - retired (`balore`)

List item: "Double Balore (or windy/bouncy)".

**Retired on 2026-10-22**: Balore's challenge is the item's "double" half, Double Balore (stacked) (in the DiamondSoul
ruleset); Balore gets no arena effect any more. The switch is never on; a link that sets it decodes with a warning.
What follows is the switch as it was.

**Status:** implemented; emulator smoke-tested, not human-tested yet. Emulator: 2026-10-18 headless mGBA 0.10.5: arena effect via the roomEffects module; windy/bouncy on vanilla, CS2026+QoL 424242/777; no wind during his cutscene wait or intro; stops at the killing blow (tools/emu/scripts/roomEffects-matrix.mjs).

Balore fights in a windy or bouncy arena (rolled per seed). The "double" half of this list item is its own experimental switch below, Double Balore (stacked): a second Balore lies exactly on top of the first from the start (a plain second Balore crashes the game; that switch has fixes in his code). Both can be on together. (The earlier second-round and side-by-side variants are retired.)

| Parameter | Default | Values |
|---|---|---|
| Arena effect `roomEffect` | Windy or bouncy (rolled per seed) | `off`, `windy`, `bouncy`, `random`, `both` (test) |
| Second Balore (locked: its own switch now, Double Balore (stacked)) `double` | off | on / off |

How it works:

* Configuration only (room-effect module). Balore sets the fight bit when his room loads and waits in a cutscene until Soma comes close; that cutscene is on the room-effect module's intro list, so no wind blows and nothing bounces before his real fight.
* The locked `double` switch stays off (links keep it); a second Balore is the switch Double Balore (stacked), section below.

**Test it yourself:**

1. Gym to Balore, walk in: nothing during the wait and the cutscene; the effect starts about 1.5 s after the fight begins; stops at the kill.

Code modules: `roomEffects`. Design: section 3.12. Boss gym: Balore. Credit: Xanthus (windy and bouncy room modifiers from Aria of Sorrow Reprise (our port)).

### Double Balore (second round) - retired (`doubleBalore`)

**Retired on 2026-10-20** after the user's play-test (its test build "Test: Double Balore" is replaced by "Test: Double
Balore (stacked)"). The switch is no longer on the card, in no preset, and it is never on: the settings normalization
keeps it off with its default parameter, so the engine never writes it. Its registry entry (link code 17, the
`hpPercent` parameter), its code module `doubleBalore` (`src-asm/diamond/doubleBalore/`, layout slot `0x087B6800`,
hook 9) and its emulator scripts stay in the repository. A link made before that switches it on still decodes: the
switch is off, the rest of the link applies, and the page says "This link was made before a DiamondSoul change: Double
Balore (second round) was retired on 2026-10-20 ...". (Its scripts `doubleBalore-roms.mjs` / `doubleBalore-smoke.mjs`
build through the settings, so they now build ROMs without it.) The rest of this section is the record of what it was
and how it was tested.

The "double" half of list item 11, "Double Balore (or windy/bouncy)", as its own switch. **Experimental.**

**Status (before the retirement):** implemented; emulator smoke-tested, never human-tested. Emulator: 2026-10-19 headless mGBA 0.10.5 (tools/emu/scripts/doubleBalore-smoke.mjs plans p1, p2, fallback; ROMs from doubleBalore-roms.mjs), gym mid loadout, god mode, the bot fighting, RAM-forced HP: the vanilla map, CopperSoul2026+QoL 424242 and 777 (QoL first; Balore behind 7:36 with 2840 / 3160 HP), the vanilla map with the Balore challenge windy, and the all-mods test ROMs of the vanilla map, Fuse Area (boss shuffle: Balore behind 2:16) and CopperSoul2026 with the palette mod. Round 1 fought 3600 frames (p2: 400 frames in his second phase) and was killed: the second Balore came once, one frame after the first reached death substate 5 (3-4 s after the killing blow), with 50 % of his HP, on his spot; the first one's hidden hands and arms were retired; the first was deleted on entering substate 6: no orb, no soul, BossFlags bit 6 clear, fight bit on, no QoL gear reset; the second took no new palette entry (his body and hands on the first one's entries), VRAM slots unchanged (14), affine back to 4 after his entry; he fought 3600 frames into his second phase (at most 30 of 46 room slots, 8 affine matrices, every body and hand with a valid palette entry) and his death gave exactly one orb and one soul, BossFlags bit 6, fight bit off, the QoL gear reset once, Soma in control. Fallback (every free room slot filled before the trigger): 30 refused tries, then the first one's vanilla rewards. Windy: stops at the first killing blow, runs again within 10 frames of the second appearing, stops at the second killing blow. All-mods Fuse Area (the speed roll gives Balore +100 %): 46 of 46 room slots in round 2's second phase; the control run, one Balore alone in his second phase for 3600 frames on that ROM, reached 45 (the speed roll's doing, no failure). No watchdog event; screenshots inspected. Not run: QoL softcore death in round 2, soft reset or save/load during round 2. 2026-10-19 verifier re-run: the vanilla map with the Balore challenge bouncy, CopperSoul2026+QoL 424242 bouncy with `hpPercent` 100 (round 2 with 2840 HP), Fuse AreaExpert 4242 windy (Balore 7560 HP) and the all-mods ROMs of AreaExpert and IronSoul all pass; the smoke now sets a round 2 still above 1999 HP to 1900 a third of the way into his fight (the bot alone never gets a high-HP round 2 into his second phase), so phase 2 is sampled on every ROM. On all-mods AreaExpert (Balore +100 % from the speed roll) round 2 in phase 2 reached 46 of 46 room slots; one Balore alone there reached 45 (the speed roll, as on Fuse Area). Not human-tested. 2026-10-19 re-run with the second Balore at 100 % (the new default, the user's decision; doubleBalore-smoke.mjs plans p1, p2, fallback on the vanilla map and CopperSoul2026+QoL 424242): the second Balore came once with his full HP (4000 of 4000; 2840 of 2840 on CopperSoul2026 424242), fought 3600 frames (set to 1900 HP at frame 1200 so his second phase was sampled; at most 30 of 46 room slots, 8 affine), round 1 gave nothing, round 2 exactly one orb and one soul (p1 and p2); fallback: the first one's vanilla rewards; all 39 checks on both ROMs, no watchdog event.

When Balore falls, a second Balore takes his place: when the first has faded out, the second flies in on the same spot with a share of his HP (100 % by default: a full rematch) and fights the whole pattern again; only the second death gives the orb and the soul and opens the doors. Experimental: watch for graphics glitches.

| Parameter | Default | Values |
|---|---|---|
| Second Balore HP `hpPercent` | 100% (10% to 100%) | number |

Why a second round and not two at once (docs/re/diamond/double-balore.md, all seen in the emulator): a second Balore spawned like the Double Headhunter copy crashes the game about 8 frames later, when his first hand appears (the four room palettes are full, Balore never checks `LoadPalette`'s -1, and the hand's fade writes a row byte into the player entity). Two at once run only with five workarounds (frame-exact palette sharing, a palette restore after every phase-2 retract and death, orphaned hands, moved hands, the reward gate), fill all 46 room slots in phase 2 and blacken each other through their shared palette fades. One after the other needs none of that.

How it works:

* Frame hook 9 (slot `0x087B6800`, 924 B; RAM `0x0203F270`; spawn record uid 0x3C at `0x0203F2A0`). No vanilla byte changes and no orb/soul gate. In Balore's room (the boss context's enemy id 0x6D; not in the `[0x0200008E] & 0x40` mode): his cutscene entity marks a new visit; the fighting body is round 1, and the palette entries of his body and hands are noted every frame.
* When round 1 reaches death substate 5 (his fades done, his rewards not yet called; 3 to 4 s after the killing blow), in that frame:
  1. the body entry's row is set to 7 and the hand entries' rows to 15: the rows a fresh Balore and his hands ask `LoadPalette` for (it reuses an entry only when pointer and row match);
  2. his hands and arms leave through their own exits (hand state 10, arm state 3). Every real kill leaves them hidden: his HP passes 1999 first, so they retract to state 9 and wait for a command from his slot;
  3. with at least 8 free room slots, a Balore with var A 0 is spawned (`ds_spawn`, uid 0x3C) on the room's Balore record (256,128 in 8:1, read from the ROM) with the round-2 HP.

  He plays his own entry (no cutscene: hands fly in at timer 56 / 24, the body descends and fades in, about 2 s), reuses every palette entry and graphics slot of the first, and fights normally.
* Round 1 is deleted when he enters substate 6, as `BaloreUpdate` does right after his `SpawnSoulForBoss` / `Create_BossOrb` calls 32 frames later, so he never calls them: no orb, no soul, no BossFlags bit, the fight bit stays on, the doors stay shut, no QoL gear reset, no Fuse BossLevels. Round 2's death is untouched vanilla: one orb, one soul, BossFlags bit 6, the doors, the gear reset and BossLevels once.
* Fallback: if the second Balore cannot be placed while the first is at substate 5 (30 tries, one per frame), nothing more happens and the first keeps his vanilla rewards (the fight ends as in the game).
* His second phase (eye beams, flares, floor flames) starts at 1999 HP or less in every round (`FUN_080B577C`). At the default 100 % the second round is a full rematch, both phases: 4000 HP in the game, 2840 and 3160 on CopperSoul2026 seeds 424242 / 777 (Fuse's stat randomizer). At 50 % of the vanilla 4000 HP (2000) the second Balore would turn to it at the first hit, and with Fuse's lower HP a 50 % second round starts straight in his second phase. The spoiler says which.
* Each Balore gives his EXP at his killing blow (16000 in the game), so the second round doubles it (as each Headhunter of Double Headhunter gives hers).
* With the Balore challenge (windy / bouncy) on, both work together: the arena effect stops at the first Balore's killing blow and runs again as soon as the second appears (during his entry, about 2 s before he attacks; the core's warm-up does not restart, as nothing interrupts the fight), and stops at the second's killing blow.
* QoL softcore: a death in round 2 reloads the room and his cutscene, so round 1 comes again (not run in the emulator). The gym's B (hooks off) during round 1's death gives the first his vanilla rewards.
* Spoiler: "Double Balore (second round, experimental): ... with N% of his HP (H of T); ...; one orb and one soul, after the second; nothing is rolled".

**Test it yourself** (until the retirement; the preset and the switch are gone now):

1. Dev preset **Test: Double Balore** (or switch on Double Balore and the DEBUG boss gym): a new game goes straight to Balore's door with the mid loadout (level 6, Osafune, Iron Plate). Walk in; his cutscene and fight as usual.
2. Beat him (hold L+R and press Up for 50 HP if you like): no orb, no soul; 3 to 4 s after the killing blow a second Balore flies in on the same spot (his hands first, then his face); the doors stay shut, the music goes on.
3. Beat the second one: one orb and one soul, the soul message, the doors open. Watch for wrong colours (a black face or black fists), stacked or missing hands, and slowdown.
4. Repeat with the Balore challenge on (windy / bouncy), and try `hpPercent` 50 (a short second round, at or near his second phase) besides the default 100.
5. Pass: at least one win in five attempts with the mid loadout, no unavoidable hit, no softlock. Write each attempt into `docs/re/diamond/tests/doubleBalore.csv` (see "Recording results").

From the command line (window-free emulator, ROMs to the scratchpad): `node tools/emu/scripts/doubleBalore-roms.mjs --out <dir> --build vanilla --build vanilla:windy --build CopperSoul2026:std:424242 --build CopperSoul2026:qolfirst:777`, then `node tools/emu/scripts/doubleBalore-smoke.mjs --dir <dir> --out <shots>` (plans p1, p2, fallback; an all-mods ROM of `diamond-all-roms.mjs` works with `--rom`).

Code modules: `doubleBalore`. Design: section 3.12, research docs/re/diamond/double-balore.md. Boss gym: Balore.

### Double Balore (stacked) (`doubleBaloreTogether`)

The "double" half of list item 11, "Double Balore (or windy/bouncy)", as its own switch. **Experimental; at first a
test build** (its own test preset, in no normal preset); in the DiamondSoul ruleset since 2026-10-22, human-tested
(2026-10-24). Registry id `doubleBaloreTogether` (link code 18), as before.

**2026-10-20, after the user's play-test:** the first phase of the side-by-side version ("Double Balore (both at once)":
the first Balore moved left, a mirrored second one on the right, each with his own fists from four places) was not
beatable. The second Balore now lies **exactly on top of the first**: same spot, not mirrored, and both pairs of fists
come from the game's own two anchors. The side-by-side and offset placements and the mirror switch are retired (hidden,
always stacked: see "Old links"), and so is the separate Double Balore (second round).

**Status:** implemented; emulator smoke-tested (2026-10-20); human-tested (2026-10-24). Headless mGBA 0.10.5
(`tools/emu/scripts/doubleBaloreTogether-smoke.mjs`, every plan below, gym mid loadout, god mode, the bot fighting,
RAM-forced HP; `--long 3600`) on four stacked ROMs - the vanilla map, CopperSoul2026 + QoL 424242 (Balore 2840 HP),
IronSoul + QoL 31337 (6040 HP) and every DiamondSoul mod at once on the vanilla map (Balore challenge windy-and-bouncy,
the speed roll's wild profile) - each against its own one-Balore baseline ROM, plus three comparison ROMs: the build the
user play-tested (side by side, mirrored, the code before this change), the same placement with the new code (scratch
ROM `mirrored`) and the stacked placement with the duplicate rule off (scratch `objr15`). Every check on the four stacked
ROMs passed (132-137 checks each; the attack-entry plan needed a longer wait for the stacked fists to come home, now in
the plan). Both bodies on the spot (x 256 in 8:1, the same y), every fist on the game's anchors 64 / 448, not mirrored;
every hit on the one face reached both (the same HP in all 60 samples of 1800 frames on every ROM); phase 1 and phase 2
for 3600 frames each with correct colours; per Balore, eye beams and floor flames per 3600 game frames within 4 % of one
Balore alone at every HP band (e.g. vanilla 27 / 27 and 43 / 43 against 27 and 43; floor flames 455-466 and 707-725
against 459 and 730), both beams at once, 0 failed spawns, 30 of 46 room slots at most; both kill orders, a kill while
the other punches and a kill with the attack entry unnamed: one orb, one soul, BossFlags bit 6, the doors, Soma in
control; the pause menu. The OBJ pass merged the copy's face in every phase-1 sample (7.2-7.6 sprites a frame) and left
no pixel-identical pair of his sprites in any sample; a frame-locked A/B run (`doubleBaloreTogether-dedupe.mjs`, below)
showed the merge changes nothing on screen. No crash, reset or hang.

**2026-10-20, after the review (lockstep):** the review measured the face losing screen lines in a third of the
phase-1 frames (in large bands), the game slowing by about 9 % there, and, when the two Balores were in different
phases, the phase-1 fists drawn from the phase-2 attacks' graphics. The two Balores now run in **lockstep**: the copy is
caught up at his spawn, his hands take the original's random choice of punch, and both turn to the second phase
together. Each side's two fists therefore move as one and are drawn once, and the dust of the copy's fist slams (32
particles more per double slam, the cause of the remaining slowdown) is left out. Measured (vanilla map, every smoke
plan, 118 checks passed): phase 1 with the bot fighting, 0 of 900 samples with a face or fist line lost (was 25 % /
8 %), lag 18 of 3600 frames (was 307); the two hands of each side at the same place in the same state in 1800 of 1800
samples; one Balore held in phase 1 at 1999 HP or less while the other was above, then both turned in the same frame;
phase 2 unchanged (per Balore 27 / 27 and 43 / 43 eye beams per 3600 frames, like one Balore alone). Same scripted
input from one savestate: lag 10 (Soma idle) / 11 (walking and attacking) of 3600 frames, against 22 / 48 for the
build before (scratch `nolock`).

**2026-10-20, own fist seeds (the user's request: "different attack seeds so the fists don't always perfectly overlap;
I only want the eye hitbox to overlap"):** the two bodies stay exactly as in the lockstep (same spot, same bob, one
merged face: the eye is the one hurtbox they share), but each pair of fists now punches on its own timing. A fist's one
random choice (strike at once, or wind up a second time first) is drawn, for the second Balore's hands, from his own
random stream, seeded per seed from the DiamondSoul stream "doubleBaloreTogether/fists" (the spoiler prints the seed);
the first one's hands draw from the game's RNG as always. So the two fists of a side swing at different moments and land
where Soma was at their own moment, and only lie exactly on top of each other by chance. The second one's slams still
make no dust, both still turn to the second phase together (the one whose fists are home first waits for the other's),
and phase 2 is unchanged. Measured (vanilla map, CopperSoul2026 + QoL 424242 and the DiamondSoul ruleset ROM of seed
424242 with this switch added; every smoke plan, 122 of 122 checks each, against each base's one-Balore baseline):
in 3600 phase-1 frames each hand slams 9 times on every ROM, and the two fists of a side lie exactly on top of each
other in 2-24 % of the samples per side (lockstep control: 100 %); their slams are a median 12-54 frames apart (0-5 of
9 in the same frame; control: 9 of 9). The face loses screen lines in 16-23 % of the phase-1 samples (mGBA's model;
lockstep: 0 %), a fist or arm in 0.6-2.9 %; the game lags 34-76 frames of 3600 there. Details: "Measured" below and
docs/re/diamond/double-balore.md section 16.

A second Balore lies exactly on top of the first from the start (he comes with him, no cutscene), by default with his
full HP (a smaller share can be set), not mirrored: the two faces move as one and are drawn as one, and every hit that
reaches that face (the eye) reaches both. Each has his own pair of fists from the same two places, and each pair punches
on its own timing: the second one's fists choose their strikes from their own random stream (fixed per seed), so the two
pairs come down at different moments and in different places and only now and then meet exactly. Both turn to the
second phase together, once both are at 1999 HP or less (one there first keeps fighting in the first phase until the
other gets there, and the one whose fists are home first waits for the other's); then each has his own flares, eye
beams and floor flames at the game's own rate, both at the same time. The fight counts as won only when both
are dead: then exactly one orb and one soul appear and the doors open; each Balore gives his EXP. In the DiamondSoul
ruleset since 2026-10-22.

| Parameter | Default | Values |
|---|---|---|
| Second Balore HP `copyHpPercent` | 100% (10% to 100%) | number |
| Where they stand `placement` *(retired: never shown, always stacked)* | Stacked: the second exactly on top of the first | `stacked` (`mirrored`, `offset`: retired) |
| Mirror the second Balore (open eye on the other side) `mirror` *(retired: never shown, always off)* | off | on / off |
| Second phase: eye-beam throttle `throttle` *(test)* | Off: each fires at his own rate, as in the game | `normal`, `light`, `strict`, `off` |

* `copyHpPercent`: his share of Balore's HP in this ROM (4000 in the game; Fuse's stat randomizer changes it: 2840 on
  CopperSoul2026 424242, 6040 on IronSoul 31337, 7560 on AreaExpert 4242). 100 % (the default) gives him exactly the
  first one's HP. Both turn to their second phase together, once both are at 1999 HP or less. As every hit reaches
  both, two Balores of equal HP turn in the same frame and fall at about the same time; with a smaller share the second
  one reaches 1999 HP first and waits in his first phase, still punching, until the first gets there (at 45 % or less
  of 4000 HP he falls in the first phase).
* `placement`, `mirror`: retired on 2026-10-20 (see "Old links"). They stay in the registry only because the link codec
  reads parameters by position; the card never shows them and the settings always keep `stacked` / off.
* `throttle` *(test; dev builds only)*: off by default (each Balore at the game's rate); the old turn-taking levels stay
  as a comparison ("The test throttle" below). A production build reads an old link's level as off.

**Old links.** A link made before 2026-10-20 that switches this mod on with the side-by-side or offset placement or the
mirror decodes to the stacked build with one warning: "This link was made before a DiamondSoul change: Double Balore now
always puts the second Balore exactly on top of the first, not mirrored (...)"; its HP share is kept. (The retired
placements stay in the ROM code and the engine for scratch comparisons only: `doubleBaloreTogether-roms.mjs` config
`mirrored` / `offset` writes them into a scratch ROM's option block.)

**How it works** (research and evidence: docs/re/diamond/double-balore.md, sections 4 and 11-16, and
docs/re/diamond/double-balore-phase2.md):

* Frame hook 10 (slot `0x087BD000`, 6808 of its 8192 bytes; RAM `0x0203F380`, `0x0203F3C0` and `0x0203F3E0`; spawn record uid 0x3C at
  `0x0203F2A0`, the retired second-round switch's). In Balore's room (boss context enemy id 0x6D; not the
  `[0x0200008E] & 0x40` mode). His cutscene's last step creates his fighting body; in the next frame the hook spawns
  the second Balore (`ds_spawn`, var A 0, uid 0x3C) with his HP share on the same room spot (his room record's, x 256 /
  y 128 in 8:1). Both then run their entry together: their palette fades run in step on shared entries. With fewer than
  8 free room slots the spawn is tried again each frame (60 tries); after that the fight is a single vanilla Balore.
* **One face (the bob sync).** Spawned a frame later, the second Balore would bob (his idle state moves his y by a sine
  of his own timer) a frame behind the first, so the two faces would sit a pixel apart now and then. While both idle in
  their first phase (state 2, substate 1) the hook sets the second one's bob timer (`+0x0D`) and y (`+0x44`) to the
  first one's before the entities update; that state does nothing else with them, so the two faces move as one
  (measured: the same y in every sample). With the catch-up below they are in step from the spawn anyway.
* **Bodies in step, fists on their own** (option byte `0x1F` = `DBT_SYNC` 0x0F: bit 0 bob, bit 1 catch-up and no copy
  dust, bit 2 joint turn, bit 3 own fist seeds; double-balore.md 15, 16). Balore's first phase is deterministic but for
  one choice: a hand whose wind-up ends draws a random number and strikes at once or after a second wind-up
  (`FUN_080B4780`); each hand then runs its own cycle (wind-up, home, a slam at Soma's x of that moment, home, the next
  command). (1) At the spawn the copy's update runs once more (at most twice) until his state, substate and timer equal
  the first one's, so from then on both bodies are updated in the same frames from the same state; (2) **own seeds**:
  that one choice of a hand of the copy (BL at the call `0x080B47DA` of the game's RNG step `FUN_08000AB0`, through the
  ember trampoline `0x08107568`, which tells it apart by its return address) comes from his own stream (xorshift32, the
  upper half; seeded at his spawn with the option word `+0x30`, which the engine rolls from the DiamondSoul stream
  "doubleBaloreTogether/fists" of the seed, never 0) and never touches the game's RNG; the first one's hands draw from
  the game's RNG as in the game; both are counted per body in RAM `0x0203F3E0` (draws, strikes at once); (3) the dust of
  a fist slam (`FUN_080B4850`, 16 particles per slam; BL at `0x080B49BC` through the same trampoline) is left out for the
  copy's hands while both are in phase 1 (two Balores' dust costs more CPU than the frame has); (4) a Balore whose own
  update starts his turn to phase 2 (his HP at 1999 or less) is put back into his idle substate while the other one is
  still above 1999 HP (his command byte stays the punching one); once both turn, each waits for his fists to come home
  (his `+0x1E` bit 5): the one home first has the bit taken back (latched) until the other's is set too, and where his
  hands update before him and he turned in the same frame, the hook takes the turn back in the next frame, before his
  phase-2 code ever ran. So both enter phase 2 in the same frame: the phase-1 fists (page 1 of his paged graphics) and
  the phase-2 attacks (page 2, which takes the same half of his VRAM slot) are never on the screen together. Without
  bit 3 the copy's hands take the first one's choice instead (the lockstep of that morning; scratch control
  `lockfists`).
* **Palettes, guard A** (BLs at Balore's five `LoadPalette` calls - body `0x080B4600`, hand `0x080B4D22`, flare
  `0x080B511A`, floor flame `0x080B524C`, eye beam `0x080B5482` - through the trampoline `0x08107580`). The room has four
  OBJ palette entries and one Balore uses all four (body, left hand, right hand, attacks); `LoadPalette` reuses an entry
  only when pointer and row byte match, and Balore never checks its -1 (the naive copy's crash: his hand's fade then
  writes a row byte into the player entity). The guard gives a second body the entry of the body already there and a
  second hand the entry of the hand on its side, so two Balores use the same three entries plus the attack entry; a -1
  is never handed to his code. Both Balores' flares, eye beams and floor flames share the attack entry (row 16).
* **Palettes, guard B** (BLs at his four fades - hand fade-in `0x080B4764`, hand retract `0x080B4EC8`, body entry
  `0x080B575A`, body death `0x080B5BB0` - through the trampoline `0x08107588`). While a body in state 2 / 3 or a drawn
  hand in states 2-7 uses an entry, a fade step of another user keeps that steady row: one Balore entering his second
  phase no longer darkens the other one's fists, and a dying one no longer blackens the survivor.
* **The first death.** Before his own fade, a dying Balore moves (with his pupil) to a hand entry that nobody draws
  any more (both in phase 2: their fists are gone), so he fades out as in the game; never to the attack entry. If the
  survivor's fists are still out, there is no free entry: he stays lit through his explosion and is hidden after it. He
  is deleted on entering his reward substate (6), before `SpawnSoulForBoss` / `Create_BossOrb`: no orb, no soul, no
  BossFlags bit, the doors stay shut. The last death is the game's: one orb, one soul, BossFlags bit 6, the doors, the
  QoL gear reset and Fuse's BossLevels once. Both at their reward substate in the same frame: the original is deleted.
* **Fists.** Each hand's room anchor (`+0x24`) follows its own body; stacked, both pairs are on the game's own anchors
  (x 64 and 448 in 8:1), so each side's two fists come from one place, each on its own timing. Their hitboxes (on the
  arms) are never touched: four fists, four threats.
* **"Current boss"** (`[0x02013220]`, read by soul code) stays on a Balore that is up: the first, then the survivor.
* **Both second phases at the game's rate** (unchanged; double-balore.md 12): each Balore keeps his own eye-beam
  schedule (every 128 frames above 999 HP, every 80 at 999 or less; 17 floor flames per beam). While the copy's fight
  runs: the hidden fists of a Balore in phase 2 leave through their own exits; his four phase-2 room spawns take a free
  particle slot when the room is down to 16 free slots (BLs at `0x080B587C`, `0x080B589E`, `0x080B58FE`, `0x080B552C`,
  trampoline `0x08107598`), so none fails; the purely visual embers of the floor flames are thinned while both are up
  (BLs at `0x080B5344` / `0x080B53A6`, trampoline `0x08107568`); the eye beam's hum is kept while another beam sweeps
  (`0x080B55EA`, trampoline `0x08107578`).
* **The OBJ line budget** (BL at the game loop's `Sprite_Update` call `0x08000250`, trampoline `0x08107560`; RAM
  `0x0203F3C0`). The GBA draws at most 1210 sprite cycles on one screen line (a sprite costs its width, a rotated one
  10 + twice its width) and skips every sprite after that in OAM order; the game orders its sprites by depth, so the
  faces come last. While both are up, right after the game has built the frame's sprite table:
  1. *(both phases)* **one copy of each pixel-identical sprite.** A sprite of his that is pixel for pixel an earlier one
     - the same place, the same picture: his face sprites (body, pupil, right half, hit flash) with all attributes
     equal, and his rotating 64 x 64 sprites (fists, arms, flares) with all attributes equal but the matrix number and
     the same four matrix values - is disabled. It would cover the same pixels with the same colours under the earlier
     one (the hardware shows the first in OAM), so the screen is the same, and the line keeps its cycles. Stacked, the
     second face is such a copy in every frame both show the same picture (with the bob sync: whenever neither is hit
     alone or blinks his eye for a beam). A fist or arm (a sprite on a hand's palette) is drawn once only while it is
     pixel-identical AND the two fists and the two arms of its side are the same entities field for field - every byte
     but their identity (list links, owner, an arm's slot number and hand, a hand's keyframe block, affine matrix number,
     sprite record, hitbox number) and the same hitbox and hurtbox (`dbt_fist_gate`, asked once a frame, only when such
     a pair shows up): then the two are one threat. Two fists that differ in a pixel, a frame, an angle or anything of
     their hitbox are both drawn (the emulator counts both: RAM `0x0203F3E0`). Floor flames and eye-beam segments are
     not compared (many, rarely the same).
  2. *(phase 2 only, as before)* sprites wholly off the screen are disabled; on a 2-line band still over the budget the
     purely visual sprites covering it are left out of that frame, smoke and sparks first, then the flare at an eye;
     when the floor flames alone overflow (only with the speed roll), their order is reversed every other frame.

  Step 1 costs about 5 of the frame's 228 lines of CPU, steps 2 about 4 more in phase 2 (`OBJR_LINESNOW`); phase 1 runs
  step 1 only (the rest would only cost CPU there). Floor flames, eye beams, fists and the face itself are never left
  out.
* **The test throttle** (`throttle`, dev builds only; off by default): the earlier turn-taking answer to the room slots,
  kept as a comparison (it lowers each Balore's eye-beam rate below the game's: `normal` 14, `light` 23-24, `strict`
  11 per 3600 frames, against 27 / 43 for one Balore alone).
* Each Balore gives his EXP at his killing blow: the fight gives twice Balore's EXP.
* With the Balore challenge (windy / bouncy; retired on 2026-10-22) on, both worked together: the arena effect started
  after both had appeared, kept running through the first death and stopped at the second killing blow.
* Spoiler: "Double Balore (stacked, experimental): a second Balore with N% of his HP (H of T) fights from the start
  exactly on top of the first, on his spot (room x X), not mirrored: one face drawn over the other (the eye is the one
  target both share), two pairs of fists from the same two anchors, each pair on its own timing (the second one's fists
  choose their strikes from their own random stream, seed 0x........; the two pairs meet only by chance); ...; in the
  second phase each fires his eye beams at his own rate, as in the game, and every eye beam and floor flame spawns (...);
  one orb and one soul, after both". The fist seed is the one roll (two seeds give ROMs that differ only in that word).
* Off: nothing is written (the nineteen BLs and the six trampolines included).

**Measured against the build the user play-tested** (vanilla map, the bot fighting; OAM read every 4 frames = 900
samples per 3600 frames; screen lines lost in mGBA's model, the conservative model in brackets; lag = frames of 3600
the game did not finish):

| Build | Phase 1: faces lose lines | Phase 1: a fist or arm loses lines | Phase 1 lag | Phase 2 (rate runs hi-step / hi-half / lo-step / lo-half): faces lose lines | Phase 2 lag |
|---|---|---|---|---|---|
| **stacked, own fist seeds (this build, 2026-10-20 evening), vanilla** | **18.0 % (24.1 %)** | **0.6 % (7.9 %)** | **34** | **3.0 / 0 / 8.9 / 0 %** | **120 / 101 / 674 / 504** |
| ... the same, four other fist seeds (scratch `seed<N>`, phase 1 only) | 14.8-20.9 % (20.3-27.9 %) | 1.6-1.8 % (7.7-11.0 %) | 31-49 | - | - |
| ... CopperSoul2026 + QoL 424242 | 23.0 % (32.2 %) | 2.9 % (10.8 %) | 37 | 2.9 / 0.1 / 8.4 / 0.1 % | 126 / 85 / 715 / 523 |
| ... the DiamondSoul ruleset 424242 with this switch | 15.8 % (24.3 %) | 0.6 % (6.3 %) | 76 | 3.3 / 0.1 / 8.0 / 0 % | 462 / 692 / 1404 / 1371 |
| ... the lockstep control (scratch `lockfists`: the copy's hands take the first one's choices) | 0 % (0 %) | 0 % (0 %) | 77 | - | - |
| side by side, mirrored (the play-tested build) | 4.2 % (14.8 %) | 0 % (0.3 %) | 11 | 0 / 0 / 0.4 / 0.1 % | 12 / 10 / 124 / 100 |
| side by side, mirrored, new code (scratch) | 4.2 % (13.1 %) | 0.1 % (0.7 %) | 18 | 0 / 0 / 0.4 / 0.3 % | 14 / 23 / 220 / 188 |
| stacked, lockstep (2026-10-20 morning) | 0 % (0 %) | 0 % (0 %) | 18 | 4.0 / 0 / 8.6 / 0.1 % | 137 / 92 / 649 / 455 |
| stacked before the lockstep | 25.3 % (34.3 %) | 8.4 % (19.7 %) | 307 | 3.0 / 0 / 8.8 / 0 % | 137 / 107 / 754 / 617 |
| stacked without the merge (scratch `objr15`) | 52.6 % (70.6 %) | 6.8 % (16.4 %) | 195 | 6.3 / 0.9 / 20.8 / 5.0 % | 144 / 91 / 771 / 717 |
| stacked, CopperSoul2026 + QoL 424242 | 23.6 % (30.3 %) | 5.6 % (17.3 %) | 250 | 2.7 / 0 / 8.0 / 0 % | 161 / 107 / 803 / 622 |
| stacked, IronSoul + QoL 31337 | 14.7 % (21.3 %) | 1.7 % (7.7 %) | 126 | 3.0 / 0 / 9.1 / 0 % | 156 / 91 / 745 / 695 |
| stacked, every mod at once | 33.0 % (42.9 %) | 5.9 % (19.9 %) | 506 | 2.7 / 0.1 / 5.8 / 0 % | 576 / 1005 / 1518 / 1511 |

No floor flame lost a line in any run; eye-beam segments in at most 1 % of the samples. One Balore alone: no line lost,
lag 0-5. Own fist seeds: with the fists apart again, a side's four fists and arms (rotating 64-px sprites, 138 cycles
each) are often at one height with the other side's or with the face, which comes last in OAM: the face loses lines
there (the lower edge of the face for a few lines, mostly); the two fists of a side are drawn once only while they are
exactly the same (2-24 % of the samples per side), so the lockstep's 0 % is gone. The lockstep control lags more than
the lockstep build of that morning (77 against 18) because the fist gate runs in every frame there (a pixel-identical
pair in every frame); with the fists apart it runs only in the frames with such a pair. The ruleset's higher phase-2
lag is not this change (phase 2 is unchanged; one Balore alone on that ROM: 0-1): INFERRED, the ruleset's other
per-frame mods (the speed roll's update wrapper among them) costing more with two second phases' entities.
(The rows below the first five are the earlier builds and their comparisons.) What the numbers said
before the lockstep: stacking puts both Balores' sprites on the same lines all the time. The merge halves
the face losses (52.6 % -> 25.3 % in phase 1, 20.8 % -> 8.8 % in the worst phase-2 run); what is left in phase 1 is
the four fists and four arms of one side on the same lines (8 rotating 64-px sprites = 1104 of the 1210 cycles), which
nothing can merge while they move a frame apart. The extra lag is mostly the stacking itself, not the pass (with and
without the merge about the same): every hit on the one face hits two Balores (INFERRED: two sets of hit effects), and in phase 2
both eye beams sweep the same floor. With lighter scripted input (walking and an attack every 14 frames, no constant
hits) phase 2 lags 12-33 frames per 1800 stacked against 8-24 side by side, phase 1 50 per 1800 (6 with Soma idle).

**Known limits** (cosmetic unless said otherwise):

* **Lines missing in the face** (the table above). Phase 1, with the two pairs of fists apart (own seeds): the face
  loses some screen lines in about 16-23 % of the frames (mGBA's model; 20-32 % in the conservative one), mostly a few
  lines of its lower part while several fists and arms are at that height, and a fist or arm in 0.6-2.9 % (6-11 %) -
  the GBA cannot draw eight rotating 64-px sprites and the face on one line, and none of them is purely visual (the
  lockstep drew each side's two fists once and lost none). Phase 2: about 4 % of the frames above 999 HP and up to 9 %
  at 999 HP or less while both eye beams sweep together.
* **Slowdown** (the table above): phase 1 about 1-2 % of the frames (34-76 of 3600); phase 2 with both eye beams
  sweeping about 3-4 % above 999 HP and up to 19 % at 999 HP or less (bot measurements, both beams in step - after the
  joint turn they start in step; lag slows the whole game evenly, Soma too), more with the DiamondSoul ruleset's other
  mods (up to 39 % at 999 HP or less on its ROM), with every mod at once and with the speed roll making Balore faster.
* The two fists of a side meet exactly by chance (2-24 % of the phase-1 frames per side in the runs above, depending on
  the seed): early in the fight more often (both start in step and each hand chooses only about every 400 frames), then
  less. Then they are drawn once (they are one threat then).
* The copy's fist slams make no dust (the first one's is drawn as in the game).
* With both in the second phase the floor flames leave fewer smoke puffs and sparks (thinned), and the flare at an eye
  blinks for a frame now and then.
* A Balore that dies while the other still has his fists out cannot fade: he stays lit through his explosion and
  disappears at its end.
* The gym's Up (test builds) sets every Balore to the test HP at once; the gym's B (hooks off) during the fight stops
  the frame hook (a first death then gives its own orb and soul; a Balore waiting with his fists home for the other's
  keeps waiting until the hook runs again; compare with B only before the fight).
* Not run in the emulator: a QoL softcore death, soft reset or save/load during the fight; real hardware (which of the
  two line models it follows is not settled).

**Test it yourself:**

1. Dev preset **Test: Double Balore (stacked)** (or switch on Double Balore (stacked) and the DEBUG boss gym): a new
   game goes straight to Balore's door with the mid loadout. Walk in; his cutscene as usual, then the fists fly in and
   one face descends: two Balores, one on top of the other.
2. Phase 1: one face, four fists: the two of each side swing and land at different moments (now and then together, by
   chance). Hit the face: every hit reaches both Balores (the emulator saw them lose the same HP). Watch for wrong
   colours, a doubled or jittering face, a fist that blinks or vanishes, missing lines and slowdown, and say whether
   four independent fists are fair.
3. Fight them down to 1999 HP or less: both turn to their second phase in the same moment (with a share below 100 %
   the second waits in his first phase until the first gets there). Each fires his eye beams as often as one Balore does, usually both together from the
   one eye, each with its whole row of floor flames. Kill one (they fall close together; the gym's Up lowers both):
   no orb, no soul, the doors stay shut; kill the other: one orb, one soul, the soul message, the doors open.
4. Repeat with `copyHpPercent` 50.
5. Pass: at least one win in five attempts with the mid loadout, no unavoidable hit, no softlock. Write each attempt
   into `docs/re/diamond/tests/doubleBaloreTogether.csv` (see "Recording results"), and say whether the stacked fight
   is the right difficulty.

From the command line (window-free emulator, ROMs to the scratchpad):
`node tools/emu/scripts/doubleBaloreTogether-roms.mjs --out <dir> --build vanilla --build vanilla:lone --build CopperSoul2026:std:424242 --build CopperSoul2026:lone:424242 --build IronSoul:std:31337 --build IronSoul:lone:31337 --build vanilla:all --build vanilla:all+lone --build vanilla:mirrored --build vanilla:objr15`,
then for each pair first the baseline `node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --rom <dir>/dbt-vanilla-lone.gba --json <lone.json>`
(one Balore alone: plan `rate` only) and then `node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --rom <dir>/dbt-vanilla-std.gba --baseline <lone.json> --json <out.json>`
(plans `setup`, `p1`, `hits`, `p2`, `origFirst`, `copyFirst`, `turnLock`, `pause`, `rate`; `--long 3600` frames per
phase; the mixed-phase plans `mixed` and `attackEntry` run on the scratch control `vanilla:noturnlock`, where each
turns on his own; `vanilla:nolock` is the build before the lockstep, `vanilla:lockfists` the lockstep (the copy's hands
take the first one's choices), `vanilla:seed<N>` a fist seed of your choice). The `p1` plan reads the room every 2
frames for the fists: per side how often the two lie exactly on top of each other, every slam per hand and how far
apart a side's two slams are, the copy's choices against the model of his seed (`fistChoices`), and every 4 frames each
fist or arm sprite the pass drew once (it must have a pixel-identical twin and its side's fists and arms must be the
same entities with the same hitboxes); it saves `<rom>-fists-apart-montage.png` (a fist landing while the other's of
that side is elsewhere). The DiamondSoul ruleset with this switch: `--build ruleset:std:424242` (and
`ruleset:lone:424242`; the combined preset "DiamondSoul" with the gym and this switch added, fusecv's Kaizo Graham
file loaded). The merge, frame-locked: `node tools/emu/scripts/doubleBaloreTogether-roms.mjs --out <dir> --build vanilla:objr17 --build vanilla:objr1`,
a savestate from `doubleBaloreTogether-smoke.mjs --rom <dir>/dbt-vanilla-objr17.gba --plans p1 --long 60 --keep-states`, then
`node tools/emu/scripts/doubleBaloreTogether-dedupe.mjs --rom <dir>/dbt-vanilla-objr17.gba --control <dir>/dbt-vanilla-objr1.gba --state <s0> --out <dir> [--phase 2 [--hp lo]]`
(2026-10-20: phase 1, phase 2 above 999 HP and at 999 or less, 3600 frames each: OAM with the merge = OAM without it
minus exactly the pixel-identical sprites in all 3445-3581 frames in step, and the screens pixel for pixel identical in
all 79-102 compared frames; measured with the lockstep - with the fists apart its JS model would also merge fists the
gate keeps, so the A/B now only holds for the lockstep control). Build modifiers: `p<N>`, `mirrored` / `offset` / `nomirror` (the retired placements, scratch
option patches), `t-off|light|normal|strict`, `windy|bouncy|both`, `fast`, `x2` (Balore +100 % in the scratch ROM),
`all` (every mod at once), and scratch option patches: `lone` (the copy never spawned: the baseline), `nocap`,
`keep<N>` / `cap<N>` / `cull<N>` / `budget<N>`, `obj0` (the OBJ pass off) / `objr<N>` (its rules: 1 cull, 2 particles,
4 flares, 8 flame order, 16 the merge), `r<N>`, `qolfirst`, `noqol`.

### 12. Graham always faster - retired (`grahamSpeed`)

List item: "Graham always +Speed?".

**Retired on 2026-10-22**: Graham's speed-up is Kaizo Graham's final form at +25 % (the item is delivered by Kaizo
Graham, in the DiamondSoul ruleset). The switch is never on and its test preset is gone; its data stays in the speed
module. A link that sets it decodes with a warning. What follows is the switch as it was.

**Status:** implemented; emulator smoke-tested, not human-tested yet. Emulator: 2026-10-19 headless mGBA 0.10.5 (tools/emu/scripts/enemySpeed-smoke.mjs graham): Graham's fight for 3600 frames at +50 % and at +100 % (gym, late loadout, god mode): extra updates of his core and fighting form all through, none in the intro dialogue or the defeat sequence, no crash/hang, no lag frame; then killed (both forms) and his defeat completed (BossFlags bit 0). Re-run 2026-10-20 on the 20-frame speed module: the same at +50 % (600 extra updates in every 600 frames) and +100 % (1200), no frozen frame, 0 changes in the intro, while the fight bit is off or in his killing-hit / defeat states, BossFlags bit 0 set (+50 %: the bot missed his first form in its fireball phase, so the script started the transformation there, as his damage callback does; the final form was beaten by the bot).

Graham (his fighting body, hands and attack patterns, both forms) runs faster for the whole fight. The intro dialogue and the post-kill sequence stay at normal speed. Not combined with Kaizo Graham (which has its own final-form speed-up).

| Parameter | Default | Values |
|---|---|---|
| Speed `percent` | +50% | `25`, `50`, `75`, `100` |

How it works:

* Data in the speed module (it needs no speed roll, which never changes bosses): Graham's class is the chosen tier (percent / 5 of every 20 frames: +25 / +50 / +75 / +100 % = 5 / 10 / 15 / 20). His core, his first form (room-wide rule), his final form's body and hands (companions) and its head and attack director (room-wide) get it; his spinning fireballs do not. His intro (state 1), the killing hit (0xE0) and the defeat sequence (0xF0) stay at normal speed, as do dialogue and events. His name gets no speed tag (tags are for the rolled regular enemies).
* Measured: at +50 % an extra update on 10 of 20 frames for his core and form all through 3600 fight frames, none in the intro or after the kill; his defeat and the warp complete; same at +100 %.
* **Not combined with Kaizo Graham**: while Kaizo Graham is on this mod is switched off (the card greys it out with that note; a link with both gives Kaizo Graham alone and says so).

**Test it yourself:**

1. Gym to Graham (late loadout): the dialogue at normal speed, his body, hands and attack patterns faster, the post-kill sequence normal, the warp to the Chaotic Realm works. Five attempts; try +25 % and +75 % too. The dev preset **Test: Graham +Speed** sets this up (section "Testing Graham: the two test presets").

Code modules: `enemySpeed`. Design: section 3.9. Boss gym: Graham. Credit: Xanthus (the idea of running an enemy update twice (Reprise hyper mode); our own code).

### Kaizo Graham (fusecv) (`kaizoGraham`)

Not an item of the DiamondSoul list: fusecv's Kaizo Graham patch, posted on the community Discord for Fuse's beta page
("Relink Obj/Tar", vanilla ROM only) as `graham2_kaizo20250927.tar` (phase 2 only) and `graham_kaizo20250930.tar`
("graham patch with some grahm 1 tweaks included as well").

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). The speed wrapper's stack fix of 2026-11-07 (section 3; the final-form speed brings that wrapper into every Kaizo Graham ROM) is checked on a Thumb model and in the emulator (`enemySpeed-smoke.mjs depth` on a Kaizo-Graham-only build, `tests/diamond-kaizoGraham.test.ts`), not human-tested. Emulator: 2026-10-19 headless mGBA 0.10.5 (tools/emu/scripts/kaizoGraham-smoke.mjs graham; ROMs from kaizoGraham-roms.mjs), gym -> Graham, late loadout, god mode: the final version on the vanilla map, on CopperSoul2026 + QoL seed 424242, the test version without the phase-1 objects, and a build with register-preserving 12-byte stubs: phase 1 delay after a shot 8 frames (vanilla 64) and curving fireballs (vertical speed and acceleration; vanilla none); phase 2: 22-23 volleys in 1800 frames, a spread of 3-6 every ~161 frames and a faster one of 3-4 about 40 frames later, spread speeds 0x68xx-0xFFxx (vanilla: 3 every 161 frames, one speed); no emulator failure; his second form follows the fireball phase when the bot hits him there (one of two runs). Not automated then: his defeat. **Final form +25 % (2026-10-20, the play test: "phase 1 and 2 are great, add 25% +speed for phase 3"):** headless mGBA 0.10.5 (tools/emu/scripts/kaizoGraham-smoke.mjs final; kaizoGraham-roms.mjs --set final: kg-final with the speed, kg-nospeed without it, the same inputs): phase 1 (900 frames), the way into the fireball phase, the fireball phase (600 frames), the transformation (339 frames) and the intro: 0 extra updates, and in phases 1 and 2 every state change of his first form and core on the same frame as in kg-nospeed ( his phase-1 timers 149 / 17 / 51 frames in both); the final form, 1800 frames: 2239 extra updates for 8957 part-frames of its body, head, hands and attack director = exactly 5 of 20 (0.250), only those parts, its core never; the attack director's timed states last 56.8 and 103.2 frames instead of 71 and 129 (x1.25 exactly, every cycle); then the bot beat the final form: no extra update from the frame of the killing blow on (a beaten part closes the gate for the parts after it in the same frame), the defeat sequence and BossFlags bit 0 as in kg-nospeed. The bot could not hit him in phase 2 in time in kg-nospeed, so the script started the fireball phase and the transformation the way his own code does there (reported as forced); in kg-final a bot hit started it.

Links fusecv's Kaizo Graham patch (the published relink objects, unchanged) into the ROM. Phase 2 (the spinning fireballs he throws once his first form is beaten): each volley is a spread of 3 to 6 fireballs with varied spin and speed, and 40 frames later a faster spread of 3 or 4 crosses it; the wind-up sometimes sounds different. Phase 1 (the final version only): a much shorter pause after a shot before he teleports, slightly shorter ones elsewhere, and his fireballs start fast and curve up or down. Phase 3 (his final form, after the transformation): +25 % speed (an extra update on 5 of every 20 frames for its body, head, hands and attack director); phases 1 and 2, the transformation and his defeat run at normal speed. The speed roll never changes Graham. It needs fusecv's patch file: a private build includes it (vendor/diamond/kaizoGraham); otherwise load your copy in this card.

| Parameter | Default | Values |
|---|---|---|
| Patch version `variant` | graham_kaizo20250930.tar: both phases (fusecv's final version) | `final`, `phase2` (needs `graham2_kaizo20250927.tar`), `finalPhase2` (test: the 0930 file without its two phase-1 objects) |
| Final form speed `finalSpeed` | +25% (125% speed, his final form only) | `25`, `off` (test: normal speed, the comparison build) |

**The patch file.** Every `*.tar` in `vendor/diamond/kaizoGraham/` is bundled into every build (fusecv's permission is recorded) and used when its
SHA-256 is a published file's (`graham_kaizo20250930.tar` `f60723321a3673becd621dfa6abe5d5ffd2d06cae5cf81d555d2948f7dbb6a6e`,
`graham2_kaizo20250927.tar` `7add06f4b8bcf85f913fe04311847eb803e88c089cd883fa5bfdd67af78398bb`: the Discord attachments'
content hashes, so a match is the published file). The 0930 file is there (`research/kemono/files/` held a copy with that
hash); for the 0927 version drop that file into the same folder (a dev server picks it up on reload, a build on the
next build). A partial build without fusecv's permission (component `diamond-fusecv-kaizo-graham`, alias
`@vendor/diamond/kaizoGraham`) bundles none. In any build the card takes the player's own copy, checked the same way (a
tar of ELF objects, a published SHA-256, the version asked for); it is kept for the page session only. Without the
file the mod refuses: "Kaizo Graham needs fusecv's graham_kaizo20250930.tar, which this build does not include: load
your copy in the DiamondSoul card." (the generation stops there, nothing is written).

How it works:

* No relink: the relink adapter (section "Relink adapter") links their five objects, unchanged, at fixed addresses in the module's slot `0x087C8000` (0x4000 bytes; the 0930 objects take 0x440 with their veneers and thunks), and writes an 8-byte stub (`ldr r3,[pc,#0]; bx r3; .word target`) at each of the five Graham entries the patch hooks or replaces. The engine first checks their vanilla instructions (layout.json sites, `src-asm/diamond/kaizoGraham`):

  | Entry | Vanilla | Their object | Command |
  |---|---|---|---|
  | `0x080D42A8` | the first form's update (the gym's `0x080D42A9`) | `enemy_graham1_rl.o` (`graham_1_fsm_hook`) | `hook`: after a shot the delay before he teleports is 8 frames (vanilla 0x40), the other delays run one frame faster |
  | `0x080D50E0` | the first form's fireballs and gateways | `enemy_graham1_orb_hook_rl.o` (`graham1_orb_speedup`) | `hook`: a fireball starts with extra speed and a random vertical speed and acceleration (it curves up or down) |
  | `0x080D4860` | the first form's fireball phase (state 0xE0, his "phase 2") | `enemy_graham2_rl.o` (`_thumb_080D4860`) | `code replace 080D4860 080D48EC`: a volley every 161 frames, a fast one 40 frames later; the wind-up sound 0x10C, sometimes 0x1D9 |
  | `0x080D52A8` | the spread spawner | `enemy_graham2_kaizo_spawn_rl.o` (`_thumb_080D52A8`) | `code replace 080D52A8 080D5454`: 3-6 fireballs (fast volley 3-4), random spin and spread speed |
  | `0x080D5454` | a spinning fireball's update (`0x080D5455`) | `enemy_graham2_orb_hook_rl.o` (`graham2_orb_speedup`) | `hook`: its own spread speed, fewer particles |

* r3 is free at these entries (fusecv's prototypes: the entity in r0; the spawner's two more arguments in r1/r2). A hooked function keeps running after their hook: the hook calls a thunk with the 8 displaced vanilla bytes (all position-independent there) that jumps back to entry + 8. Every vanilla pointer keeps its value, so an entity's update pointer is still `0x080D42A9` / `0x080D5455` (the speed module's Graham rules and the gym's test HP still recognise them); calls arrive at the stub.
* Their code calls 11 vanilla functions; each call goes through a long-call veneer (all registers kept). Their code uses only entity fields: no RAM of its own, no frame hook, so the gym's B does not switch it off (like Hard-mode Death).
* Checked: the adapted objects mean exactly what Fuse's own relinker makes of them (`tests/diamond-relinkAdapter-sdk.test.ts`, against our port and against the original page); only the slot, the five stubs and the header change (also through the real pipeline, both orders); Fuse and the QoL patch write none of these bytes (`ds-alloc-check.mjs`; Fuse's Graham soul check at `0x080D4CEA` is outside them); with every other mod at once nothing conflicts.
* Spoiler: the file (bundled or loaded, SHA-256), the version, where the code went and what each entry does; in the Credits section and first in the in-ROM credit text (their code ships as is): "fusecv: the Kaizo Graham patch and fights (the published relink objects, linked unchanged)".
* **Final form +25 %** (module `enemySpeed`, written by its owner's applyModule; section 3): Graham's class 5 of 20 with a final-form gate instead of Graham +Speed's: his core `0x080D5DF5` stays in its fight state 3 for the whole fight, sub-state 0 for the first form, its fireball phase and the transformation, sub-state 1 from the moment `FUN_080D31D0` creates the final form (traced in the emulator 2026-10-20). The gate is a whitelist of (state 3, sub-state 1); his core itself keeps its speed (it only watches the body's dead flag there); the parts (body `0x080D32F9`, hands `0x080D374D`, head `0x080D34FD`, attack director `0x080D3B8D`) change only while that holds, never while one appears (its state 0) or is beaten (0xE0 and above: a beaten part closes the gate for the rest of the frame), and like every boss only while the fight runs freely (fight bit, no event, no forced input); the spinning fireballs never. With `finalSpeed` `off` (test) no speed module is written at all. The gym's B (hook-off bit 7) switches the speed part off (the relinked code stays).
* The speed roll never changes Graham (Graham always faster, section 12, which was never combined with it, is retired).
* Because of the final-form speed every Kaizo Graham ROM (with `finalSpeed` 25, the default) carries the speed module's
  `UpdateEntities` wrapper, even with the speed roll off: the reboot fixed on 2026-11-07 (section 3, "Fixed on
  2026-11-07") could happen in any room of such a ROM where a Peeping Eye (or another enemy with a stack-local
  animation record) changed places with the room entity before it. The fix is in the shared module; Kaizo Graham's own
  code never calls `UpdateEntities` or the wrapper (`tests/diamond-enemySpeed.test.ts` scans its linked code).

**Test it yourself:** see "Testing Graham: the test preset" (dev preset **Test: Kaizo Graham**). Pass: at least one win in five attempts with the late loadout, no unavoidable hit, no lasting slowdown; phases 1 and 2 as before, the final form clearly quicker (its hand swipes and attacks about a quarter faster) but readable; the transformation and his defeat (dialogue, warp) at their normal pace.

Known limits: only the final form's room entities are sped (its parts in the particle slots, if any, are not); the bot cannot always hit him in phase 2, so the emulator run may start the transformation itself (reported); the core keeps its speed on purpose.

Code modules: `kaizoGraham`, `enemySpeed` (the final-form speed). Boss gym: Graham. Credit: fusecv (the Kaizo Graham patch and fights (the published relink objects, linked unchanged)); Xanthus (the idea of running an enemy update twice (Reprise hyper mode); our own code).

### Testing Graham: the test preset

The user asked for Kaizo Graham tested on its own. A dev-only preset (DiamondSoul card, dev build: `npm run dev`, open
the page with `?devrom`) makes a test build that starts at Graham; unlike the normal presets it sets the DEBUG boss
gym itself. (Its companion "Test: Graham +Speed" went with Graham always faster on 2026-10-22.)

| Preset | DiamondSoul mods | Gym |
|---|---|---|
| **Test: Kaizo Graham** | Kaizo Graham (final version; final form +25 %); no speed roll | on: new game -> Graham's door (`autoTarget` graham), late loadout, god mode off |

Procedure:

1. Pick the preset (the Kaizo row must say "included in this build" or "your file ..."), generate, open the
   `-DSTEST` ROM in mGBA (or your emulator), start a new game: after the opening Soma is teleported to Graham's door
   with the late loadout (level 7, Balmung, Silver Plate, Valkyrie, Black Panther).
2. Walk in; the dialogue plays at normal speed.
3. Kaizo Graham: phase 1, he teleports much sooner after each shot and his fireballs curve up or down; hold L+R and
   press Up to set him to 50 HP, beat him: the fireball phase starts (he heals, as in the game); spreads of 3 to 6
   spinning fireballs, then 40 frames later a faster spread of 3 or 4 crossing it. Press Up again there, and once more
   when his second form appears; his final form now moves about a quarter faster than before (hold L+R and press B to
   compare: the speed part goes off, the Kaizo patterns stay); finish him: the defeat dialogue and the warp work.
4. Pass: at least one win in five attempts, no unavoidable hit, no lasting slowdown, no softlock. Write each attempt
   into `docs/re/diamond/tests/kaizoGraham.csv` (see "Recording results"); when you are happy, set
   the mod's row in `src/core/diamond/test-status.json` to `human-tested`.

From the command line (window-free emulator, ROMs to the scratchpad): `node tools/emu/scripts/kaizoGraham-roms.mjs
--out <dir>` then `node tools/emu/scripts/kaizoGraham-smoke.mjs all --roms <dir>` (section "Relink adapter" for the
SDK part); the final-form speed alone: `kaizoGraham-roms.mjs --out <dir> --set final` then `kaizoGraham-smoke.mjs
final --roms <dir>`.

### 13. Second Julius (`juliusTwin`)

List item: "Second Julius at 500HP?".

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-19 headless mGBA 0.10.5 (tools/emu/scripts/juliusTwin-smoke.mjs, gym late loadout, god mode, RAM-forced HP): on the vanilla map (twin and refill), CopperSoul2026+QoL 424242 and 777 (QoL first), Fuse DoorAllBosses 9999: nothing above the threshold; at the threshold exactly one twin (500 HP, no intro) on the far side; 3600 frames with both fighting and the bot hitting Julius: held at 1 HP, no crash; the twin falls (death effect, removed only outside Grand Cross and scripted states) with no EXP, gear reset, music change or BossFlags; then his vanilla defeat (BossFlags bit 2, QoL gear reset once). Both kill orders. Refill: +500 once. 2026-10-19 review fix (DS-EMU-2): with the gym's hooks switched off (B / mailbox toggle 0) while the twin stands, Julius stays held at 1 HP until the twin is gone, the twin can still be beaten (removed through its own update without the frame hook) and only then Julius falls; no twin is left after the fight; hooks back on: phase done, no new twin (juliusTwin-smoke.mjs scenario "toggle", vanilla map, CopperSoul2026+QoL 424242 and 777 with QoL first; all scenarios of the 4 ROMs re-run). 2026-10-19 re-run with the twin at 100 % of Julius's HP (the new default, mode twinShare, the user's decision; juliusTwin-smoke.mjs on the vanilla map and CopperSoul2026+QoL 424242, plus the vanilla map with the fixed 500 HP mode and the refill): the twin came once at the threshold with Julius's full HP (6000; 9999 on CopperSoul2026 424242, as Fuse left it; the option block as built), Julius held at 1 HP for 3600 frames, the twin fell without EXP, gear reset, music change or BossFlags in both kill orders and with the hook-off toggle, then the vanilla defeat; fixed 500 HP and refill unchanged; no watchdog event. On CopperSoul2026 424242 the twin's HP ran out at the start of a Grand Cross and its removal waited for the cross to end (580 frames in state 8), longer than the harness's old 300-frame window: the window is now 900 frames and the report traces the twin's states while it waits.

2026-10-20 (the user's playtest: "serious graphical issues once both Juliuses are on screen"; the twin back to 500 HP): the twin's default is a fixed 500 HP again, and both Juliuses are now drawn from the right tiles. Emulator, tools/emu/scripts/juliusTwin-gfx.mjs (tile-exact: every OAM part of both Juliuses and their afterimages against the ROM page its frame needs; every scenario run twice from the same savestate, the multiplexer off (the game's own behaviour) and on) on the vanilla map (twin 500 HP and twinShare), IronSoul+QoL 424242 and CopperSoul2026+QoL 424242: both fighting for 2400 frames with the bot on Julius (whips, sub-weapons, Grand Crosses, jumps, dashes, hurt animations): garbled frames 1010-1474 off, 0 on; the bot on the twin for 1200 frames: 244-793 off, 0 on; the twin's death effect and Julius alone afterwards: 37-70 off, 0 on; the gameplay traces (positions, states, HP of both Juliuses and Soma) are identical off and on, and the lag frames are equal (0 in the fights, 2-5 during the death effect either way); Julius alone without a twin: none of his own parts garbled (the game itself draws his dash afterimages from the wrong page now and then: 2 frames in 1200). juliusTwin-smoke.mjs on the same 4 ROMs: 46/46 checks each (new: the draw callbacks while the twin stands and after).

2026-10-22 (the user's playtest: the second Julius spawned below Julius's Grand Cross line and cast Grand Cross while the real Julius attacked normally; the fix is built in, no switch): the second Julius never casts Grand Cross, and it does not join while Julius's own Grand Cross runs or is still due. Emulator re-run pending (juliusTwin-smoke.mjs has the new checks).

When Julius drops to the threshold, a second Julius appears on the other side of the room (no intro) with its own HP: by default 500 HP; a share of Julius's HP in this ROM (100%: a full copy, as Fuse's stat randomizer left it) can be set instead. The real Julius holds at 1 HP while the twin lives, so the defeat scene plays once, after both. The second Julius never casts Grand Cross: from its first frame it fights like Julius after his Grand Cross (his extra triple-throw attack, no stagger when hit). Julius keeps his own single Grand Cross, cast once below a third of his HP (2000 in the game): while it runs or is still due, the second Julius waits and joins when the cross is over (about 10 s; Julius is held at 1 HP meanwhile). The fallback mode refills Julius once at the threshold instead, with no twin. The second Julius falls with a short flicker, gives no EXP or items and does not trigger the QoL gear reset. Both Juliuses share one graphics slot in the game; when their animation frames need different graphics pages they are drawn in turns, frame by frame (a light 30 Hz flicker) instead of with scrambled tiles.

| Parameter | Default | Values |
|---|---|---|
| Mode `mode` | A second Julius joins, with the fixed HP below | `twin` (with the fixed HP below; the default since 2026-10-20), `twinShare` (with a share of Julius's HP; the default of 2026-10-19), `refill` (fallback) |
| Threshold `threshold` | 500 HP (100 HP to 3000 HP) | number |
| Fixed HP of the second Julius (or the refill amount) `twinHp` | 500 HP (100 HP to 3000 HP) | number |
| Second Julius HP (share) `twinHpPercent` | 100% (10% to 100%), used by `twinShare` | number |

How it works:

* Frame hook 4 (slot `0x087B7000`, 1796 B; RAM `0x0203F280` and `0x0203F2D0` (the page multiplexer); uid 0x3D). No vanilla byte changes: it works through the entity's on-damaged callback and the twin's Grand Cross bit. A new fight is detected by Julius's vanilla callback (also after a reload or soft reset).
* Twin: at HP <= threshold (absolute) a second Julius appears with no intro on the far side of the screen with the twin HP. The engine works it out when the ROM is made: mode `twin` (the default since 2026-10-20) = the fixed `twinHp` (500), mode `twinShare` = `twinHpPercent` of Julius's HP in the final ROM's enemy table (100 % = his HP after Fuse: 6000 in the game, 9999 on CopperSoul2026 424242; capped at `0x6FFF`, below the module's hit shield `0x7000`, far above any HP Fuse gives him). Every link carries the mode, so a link from before the share has `twin` (500 HP) and a link of 2026-10-19 with the mod on has `twinShare` (the full copy): each makes the same ROM as before. The spoiler names the share and the HP. A wrapper lets it take damage without ever running the kill path (no defeat script, BossFlags, music change, EXP, drops or QoL gear reset); at 0 HP it is removed with the common death flicker, never during its intro or another scripted state. The real Julius is held at 1 HP while the twin lives (only while this hook runs: the gym's B releases him). Refused spawns are retried 3 times, then Julius is released.
* Grand Cross (2026-10-22). Julius casts it once per entity: in his decide state, HP below `floor(table HP / 3)` and bit 3 of his byte +0x14 clear, then state 8 and +0x14 bit 3 set (that bit also adds his triple throw, state 6, and ends his hit stagger, state 11). The twin is a fresh entity below that line, so before this fix it cast on its second frame while the real Julius attacked normally. Now the module sets the twin's bit 3 at its spawn, before its first update: the twin never casts and fights as a phase-2 Julius from the start (no second 4-unit cross graphics load either). And the twin is not placed while the real Julius is in state 8 or his cast is still due (his bit 3 clear and his HP below the line; the engine writes the line, a third of his HP in the final ROM, into the option block): held at 1 HP, he casts at his next decision and the twin comes when the cross ends (about 583 frames). With a threshold at or above the line (possible up to 3000 HP, or when Fuse lowers his HP) the twin comes before his cast is due, and he casts it while the twin stands, as in the game.
* Refill: his HP + the amount, once.
* Graphics (option flag `JTF_MUX`, always on). Julius's body graphics (`0x08119520`) are paged: four 4 KiB pages in the ROM, one VRAM slot of 2 units (4 KiB) holds one page, each frame of his sprite needs one page (byte +9 of its first part), and his animation (`FUN_0803EE24`) queues his page into the slot for the VBlank when his own frame changes. The twin's create finds the graphics loaded and shares the slot, so whenever the two show frames of different pages one of them was drawn from the other's tiles: scrambled body parts in about half of the frames with both on screen. A second slot for the twin is not free: in the Julius room units 0-7, 14 and 15 are taken, the Grand Cross loads 4 aligned units (8-11) and every red soul or summoning guardian loads into unit 13 (12 for a second one), measured for all 55 red and 24 blue souls. So the module multiplexes the one slot: while the twin stands, both Juliuses and their afterimages draw through the module's draw callback (entity +0x04, `jt_draw`; set back to `GenericSpriteDraw` when the twin is gone). It runs in the game's draw pass, after every update of the frame: the first call of a frame decides the page the slot holds at the next VBlank and queues it after any page the updates queued (`FUN_0803AA20`); an entity whose frame needs another page is not drawn in that frame. One on screen, or both on the same page: both drawn as in the game. Different pages: they take turns frame by frame. An afterimage made in this frame (drawn before the decision: new sprites head the draw list) decides the page. Drawing only: hitboxes, damage, AI and timing are untouched (identical gameplay with and without it in the emulator). Cost: one pass over the 135 particle slots and a 4 KiB page queued per frame while their pages differ; no extra lag frame was measured.

**Test it yourself:**

1. Gym to Julius (late loadout; Up sets him to 550). Get him below 500: a second Julius appears on the far side, no intro, with 500 HP (the `twinShare` mode gives him Julius's full HP instead: 6000 in the game, a long second fight).
2. Watch both while they attack, jump, dash (afterimages) and get hit: neither may show scrambled body parts. When their animations need different graphics pages they flicker (each drawn every other frame); that is expected. The second Julius never casts Grand Cross. Julius's own Grand Cross (550 is below his line: he casts it at his next move) comes before the second Julius: hitting him below 500 during his cross makes the second Julius appear only when the cross is over.
3. The real one stays at 1 HP while the twin lives; kill the twin (flicker, no EXP, the music goes on), then the real one: his normal defeat (dialogue, doors). Then the reverse order, then refill mode.
4. Pass: one win in five attempts; no Grand Cross from the second Julius and none from Julius while the second one stands; no scrambled Julius.

From the command line (window-free emulator, ROMs to the scratchpad): `node tools/emu/scripts/juliusTwin-roms.mjs --out <dir> --build vanilla --build vanilla:share --build vanilla:refill --build IronSoul:twin:424242 --build CopperSoul2026:twin:424242` (config `twin`, the default, is the fixed HP, `hp<N>` sets it; `share` is the twin with a share of Julius's HP, `s<N>` sets the share), then `node tools/emu/scripts/juliusTwin-smoke.mjs --dir <dir> --out <shots>` (its check `twinHpAsBuilt` compares the option block with the build's parameters and Julius's HP in that ROM) and `node tools/emu/scripts/juliusTwin-gfx.mjs --dir <dir> --out <shots>` (the graphics check above, about 2.5 minutes per ROM; off | on screenshot pairs of the same frames and montages).

Known limits: while the two Juliuses' frames need different pages (about 40-45 % of the frames with both on screen) each is drawn every other frame, a 30 Hz flicker (on a GBA screen it looks see-through; the review measured each Julius hidden in about 21 % of the frames he is on screen); the scrambled tiles the play-test showed are gone (0 garbled frames, against 35-50 % on the play-tested ROMs); an afterimage made in the same frame by both Juliuses on different pages can show one scrambled frame (not seen in the emulator); the game itself draws Julius's dash afterimages from the wrong page now and then, with or without a twin. Not human-tested.

Code modules: `juliusTwin`. Design: section 3.10. Boss gym: Julius Belmont.

### 14. New weapon at every boss kill (`weaponPerKill`)

List item: "Different starting weapon at every boss kill".

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-18 headless mGBA 0.10.5: gym kills (Creaking Skull, Manticore, Julius, Headhunter, Death) on vanilla, CopperSoul2026+QoL in both orders, byBoss/escalate and roll test builds; weapon, QoL reset to the mirror, resync/adopt and fakeKill checked (tools/emu/scripts/weaponPerKill-smoke.mjs). 2026-10-19 review fix (DS-EMU-5): Graham on the good path (his soul check satisfied through RAM: vanilla souls, and CopperSoul2026's Fuse BookSouls souls) killed by the bot with the gym test HP re-sent: the QoL reset at the killing hit gives the mirrored weapon, the grant comes once after his event in the throne room (about 1900 frames after BossFlags bit 0), no credits, no warp into sector 11 (weaponPerKill-smoke.mjs plan graham:gym-good, now in the default plans of vanilla and cs2026). Weapon ATK is now read as the byte at +0x0A (Burtgang 50, not 306; DS-EMU-1). **2026-10-21 (the user's play-test of 2026-10-20):** see "Play-test fixes (2026-10-21)" below; the DiamondSoul ruleset (Kaizo Graham, both patch orders, seed 31337) with the gym: Creaking Skull, Manticore, Great Armor, Big Golem, Headhunter, Julius and Graham (good path) killed one after the other through the gym's own "go" gave seven different weapons (Onikiri, Claymore, Kaiser Knuckle, Baselard, Spear, Scimitar, Lance: kill table entries 1-5, 9 and 10), every one with its vanilla name and attack, the QoL reset at each kill giving back the weapon of the kill before; before the fix the same run gave the first entry at all four early bosses. **2026-10-21, round-2 review:** the ruleset gym build of seed 1357924680 (QoL first), 13 real kills through the gym in the verifier's mixed order (Headhunter first, then early bosses, warps, Death twice, Julius, Graham on the good path, Big Golem, Great Armor, Headhunter again): entries 1-12, then entry 1 again, each with its vanilla name in the popup and on the EQUIP page, the QoL reset always returning the last weapon given (on the pre-fix build the verifier's 8-kill run gave no weapon at Graham and Big Golem, kill numbers 10 and 11 after the gym's skips, and the reset fell back to the ROM starter); at Death's first kill the weapon came on the frame his fade flag was still set and its name one frame later (it used to be lost).

**2026-10-24:** the default order is by boss (the site owner's decision; a link with the mod on carries its order, so an older link keeps by kill number), and the module got a second consumer, "New armor at every boss kill" (next section): the kill detection, resync and adopt logic are shared, the weapon keeps its option block, RAM fields and streams. Re-smoke-tested on 2026-10-24 after the refactor: the regression builds (the weapon alone, built as they were smoke-tested before: `vanilla`, `cs2026`, `cs2026-qf` by kill number, `byboss` by boss with escalating tiers, `roll` the test roll) passed every check of their unchanged plans (the kills, the RAM steps with the popup and kill numbers 11-13, fakeKill), and so did the new default (`cs2026-bb`, by boss), the weapon with the armor (`both`, `both-bk`) and the DiamondSoul ruleset's gym sequence in both patch orders; `tests/diamond-weaponPerKill.test.ts` passed 34 / 34 with AOS_ROM and the emulator. **Review of the same day (2026-10-24):** by boss (and in the roll test mode) a load, soft reset or power-on forgot the last weapon given, so from a load until the next weapon the QoL reset's copy was the ROM's starting weapon (by kill number the copy is the kill table's entry and never depends on it). With the default switches that only showed between the reset and the new weapon; with Julius or Graham not counted, a reset at that boss's kill right after a load gave the starting weapon and no weapon followed. The weapon was first kept as it was play-tested (the armor got the fix, next section), with a compatibility note for by boss with Julius or Graham not counted and the mirror on (`diamond-weapon-reload`); after the armor fixes the five regression builds ran frame for frame as before (the same weapons on the same frames, the same RAM steps and fake kills). **The site owner's decision (2026-10-24, the same day):** the weapon got the armor's fix too, and the compatibility note is gone. After a load, a soft reset or power-on, by boss the weapon Soma holds stays the last weapon given when it is the seed's weapon for a counted boss already down (roll: a weapon of the pool), so the QoL reset returns it, also at an uncounted Julius or Graham; by kill number nothing changed. The human-tested status is kept on the site owner's word (the play-test was before this change). Re-run the same day on the final module (1544 B), headless mGBA 0.10.5, one run after another: `vanilla`, `cs2026`, `cs2026-qf`, `byboss` and `roll` frame for frame as before (the same weapons on the same frames, the same RAM steps and fake kills, the same frame totals; by boss and roll the only change is the weapon's last grant after the RAM part's simulated load, now kept); `cs2026-bb`, `both` and `both-quiet` with a save loaded before the second kill: the weapon's last grant survived the load and the QoL reset at Manticore gave the previous kill's weapon, not the starting weapon; `armor`, `both-bk`, `ruleset` and `ruleset-qf` passed with their kills as before; `ruleset-smoke.mjs` boot, gym, combo, julius, weapon, chaos and kaizo passed on seed 31337; `tests/diamond-weaponPerKill.test.ts` 34 / 34 and `tests/diamond-armorPerKill.test.ts` 21 / 21 with AOS_ROM and the emulator.

After each boss kill (Julius and Graham included) Soma gets the weapon the seed rolled for that boss, so the order depends on your route and a reload or a re-kill gives the same weapon (the option "by kill number" gives the next weapon of one list instead: kill 1, kill 2, ...). The pool is Fuse's starting-weapon tier without the OP weapons; every weapon of it keeps its vanilla attack, name and icon even when Fuse's weapon stat shuffle is on. With the QoL gear reset the new weapon also becomes the weapon the reset returns to.

| Parameter | Default | Values |
|---|---|---|
| Which weapon when `order` | Fixed per seed by boss (route-dependent) (since 2026-10-24; by kill number before) | `byKill`, `byBoss`, `roll` (test) |
| Weapon pool `pool` | Fuse's starting-weapon tier | `starter`, `escalate`, `any` |
| Skip weapons below this share of their normal attack `atkFloorPercent` | retired 2026-10-21 (was 50%) | ignored: the pool keeps vanilla stats |
| The QoL gear reset returns to the newest weapon `mirror` | on | on / off |
| Julius counts as a kill `countJulius` | on | on / off |
| Show the weapon name `showName` | on | on / off |
| Play a sound `sound` | on | on / off |
| Add the weapon to the inventory (like the starting weapon) `own` | on | on / off |
| Leave out the OP weapons (IronSoul list) `excludeOp` | retired 2026-10-21 (was "only with better tiers for later kills") | ignored: always left out |
| Graham counts as a kill `countGraham` | on | on / off (added 2026-10-21; a link from before reads on) |

A retired parameter keeps its slot in the link (the codec reads parameters by position); a link that sets it to
another value than its old default opens with a warning that says it is ignored.

How it works:

* Frame hook 6 (slot `0x087B5000`, 1544 B since 2026-10-24, 952 B before; RAM `0x0203F340`, and `0x0203F740` for the armor consumer). Every in-game frame it compares BossFlags (the counted bosses: `0x9C77`; without Julius `0x9C73`, without Graham `0x9C76`) with the kills it handled, and grants at the first safe frame (Soma alive, no forced input this frame or the last, no event, not Julius mode, no weapon swing): `EquipInitialItems`, then (options) owned count at least 1, the name popup and the pickup sound.
* The name popup uses the game's `DisplayPickup`, which drops the message while `GlobalFlags & 0x3000200` (set during a boss's death fade, for example Death's white fade and Headhunter's). The weapon does not wait for it; the name (and the pickup sound with it) waits in `WR_POPUP` (`0x0203F35E`) and shows on the first frame the game takes messages again (at most 600 frames; a newer weapon or a load replaces it).
* Which weapon: by boss (the default since 2026-10-24; the same after a reload or re-kill of that boss), by kill number (the default before; the same after a reload or re-kill), or rolled at the kill (test; the core's own PRNG, never the game's). Tables come from the streams `weaponPerKill/kills` / `weaponPerKill/bosses`; no repeat while the tier has unused weapons, never the same twice in a row.
* Kill number = the module's own counter `WR_NEXTK` (`0x0203F35D`): a load, soft reset or power-on sets it to the counted bosses down, every weapon given to its kill number + 1. In a normal game that is the counted bosses down that are not waiting for their weapon, so the weapon depends only on how many bosses are down. BossFlags edits without a load never move it: the DEBUG gym's "go" sets them to the target's stage mask, and the n-th kill since the last load is still the n-th entry. The engine fills all 12 entries (a game counts 8 to 10 kills; the gym can kill bosses again); past the 12th the list starts again. The QoL reset's copy (the mirror) is entry kill number - 1, so it is always the last weapon given (by kill number; by boss it is the last weapon given, and after a load, a soft reset or power-on the weapon Soma holds when it is the seed's weapon for a counted boss already down, else the ROM's starting weapon until the next weapon: since the site owner's decision of 2026-10-24, like the armor; before, it was the starting weapon from every load until the next weapon, so with Julius or Graham not counted a QoL reset at that boss's kill right after a load gave the starting weapon).
* Pool: Fuse's starting-weapon tier (vanilla or unknown: LowMid), or better tiers for later kills, or any weapon; without the ROM's starter, the QoL weapon bans and the OP list (Claimh Solais, Final Sword, Excalibur, Ascalon, Balmung, Death's Sickle, Positron Rifle; always).
* Vanilla stats for the pool: when Fuse's weapon stat shuffle ran (`weaponstat` Random or RandomExcludeStarter) and the clean ROM is at hand, every weapon of the pool (the schedule's tiers minus the exclusions, plus anything the table drew) and the ROM's starting weapon get the clean ROM's attack (record +0x0A), element and heavy bits (record +0x10, mask 0x21FE), name (its string pointer back to the vanilla text; Fuse's rebuilt string at `0x0870E000`+ stays, unused) and icon (both 64-byte halves; icon ids count from 1). Nothing else is written: not the price at +4 (Fuse's shop prices), not the other weapons, not Fuse's name block. A shared icon (Handgun / Silver Gun) is restored only when both are in the pool. The spoiler lists the pool with its vanilla attack and every weapon the restore changed back. Without the clean ROM (an input that is not the clean USA ROM) the stats stay as shuffled (a warning).
* A loaded save, a reset or GameTime jumping resyncs without a grant; gym flag edits and several new kills at once are adopted without a grant (a kill still waiting for its weapon keeps it, also when the edit cleared its bit).
* Mirror: the QoL gear reset's starting-weapon literal (found by pattern, exactly once: `0x08113F14` in CopperSoul builds, `0x08113F48` in IronSoul builds, in both patch orders) points to a RAM copy, so a later reset returns to the newest weapon. Without the QoL reset nothing is written there (a note).

**Play-test fixes (2026-10-21).** The user's notes of 2026-10-20 and what changed:

* "I got the same Onikiri for the first 4 bosses": root cause found. The user played a -DSTEST build (`aosrand_-1900016446_(csqol)_(ds)-DSTEST`, decoded from its option block: kill 1 "H Onikiri", kill 5 "Combat Knife (dark)++" with ATK 59, ATT 72 with Soma's base 13) and reached the bosses with the gym's L+R chord. The gym's "go" sets BossFlags to the target's stage mask (early bosses: 0; mid: the four early bosses; late: everything before Julius and Graham) and the kill number came from BossFlags alone, so each early boss was kill 1 and Headhunter kill 5. Reproduced in the emulator with the gym's own command on the ruleset ROM (both orders): kill index 0 at all four early bosses (RAM `0x0203F357`), then 4 at Headhunter. The kill table itself never repeated (17 LowMid weapons for 10 kills; no draw with replacement needed). Fixed with `WR_NEXTK` (above). In a normal game the kill numbers are the same as before.
* "Count Graham as a boss kill, same as Julius": Graham always counted (bit 0 is in the mask); he now has his own switch next to Julius's and the spoiler says "Julius and Graham count". His weapon comes after his post-fight event on the good path (checked on the ruleset ROM with Kaizo Graham, both orders: about 1900 frames after his flag, in the throne room); on the bad ending the game goes to the credits first, so no weapon can come there.
* "Always leave out OP weapons": always now (`excludeOp` retired).
* Round-2 review (2026-10-21): (1) the name popup was lost when the weapon came on the first frames after a death fade (Death 2 of 2, Double Headhunter 1 of 3 in the verifier's runs): it now waits for the game (above). (2) Through the gym the kill number was the larger of the kills so far and the stage's bosses down, so a "go" to a later stage skipped entries, the QoL reset briefly handed out a weapon never received, and after 10 entries kills gave nothing (no weapon at Graham and Big Golem, the reset falling back to the ROM starter): now the kill number counts only real kills and the list has 12 entries, then starts again. (3) A hand-made link without `order=` now gets the default order, QoL first (`docs/SHARE-LINKS.md`). Reproduced first on the pre-fix ruleset gym ROM, then checked on the fixed one (`weaponPerKill-smoke.mjs` RAM steps: a kill while `GlobalFlags` has `0x1000000`, and kill numbers 11, 12, 13; `tools/verify/r2/r2-emu-weapons.mjs`: 13 real kills through the gym).
* "Exempt the entire starting pool from weapon stat rando" (a "Combat Knife++ with 72 attack" was handed out): the pool keeps vanilla stats (above); the attack floor is moot (`atkFloorPercent` retired). Emulator: eight weapons given one after the other on the ruleset ROM, the equip page showing each with its vanilla name, description and attack (Soma's ATT = 13 + the vanilla attack: Onikiri 38, Claymore 45, Kaiser Knuckle 23, Baselard 32, Spear 30, Combat Knife 37, Cutall 33, Hammer 47).

**Test it yourself:**

1. Play a seed (no gym): kill Creaking Skull; after the orb (and after any swing) Soma holds the weapon the spoiler lists for Creaking Skull (by kill number: kill 1's) and its name pops up. Pause, EQUIP: the name has no `+`/`-`, no element glyph and no `H`/`L`, and ATT is your base attack plus the weapon's vanilla attack.
2. In a test build, go to the four early bosses one after the other with the L+R chord and kill each: four different weapons, each boss's own from the spoiler (by kill number: in the order of the spoiler's list). By kill number, jumping to a later stage does not skip any: the n-th boss you kill gives the n-th weapon, and after the 10th the spoiler's "(test build)" line lists entries 11 and 12. Kill Death: the new weapon's name pops up once his white fade is over (it used to get lost).
3. Save after a kill and reload: no extra weapon. With the QoL gear reset, kill the next boss after the reload: the reset first gives back the weapon you hold (the last boss's), not the starting weapon, then the new one comes. With QoL softcore, die and kill again: the same weapon. Attack through the killing blow: the swap waits for the swing to end.
4. Graham (with the mirror): the QoL reset at his kill gives the previous weapon, the new one comes after his post-fight event (on the good path: Arikado in the throne room; on the bad ending the game goes to the credits and no weapon comes). The emulator checks this with his soul check satisfied (`weaponPerKill-smoke.mjs`, plans `graham:gym-good` and, after other gym kills, `graham:gymseq-good`). In a test build the mailbox `fakeKill` grants the next weapon at the next safe frame (after an intro that forces input, for example).

Code modules: `weaponPerKill`. Design: section 3.5. Boss gym: Creaking Skull, Julius Belmont, Graham. Credit: dacoyaqi (the CopperSoul QoL gear reset this builds on); Xanthus (the safe moment to swap a weapon (no swing in progress), from the attack shuffle of Aria of Sorrow Reprise (idea only; our own code)).

### New armor at every boss kill (`armorPerKill`)

Not a list item: the site owner's request of 2026-10-24, beside item 14's weapon. It is its own switch, so the weapon,
the armor, both or neither can be on; the DiamondSoul ruleset turns both on.

**Status:** implemented; emulator smoke-tested (2026-10-24); not human-tested yet. Emulator: 2026-10-24 headless mGBA 0.10.5 (`tools/emu/scripts/weaponPerKill-roms.mjs` variants `armor`, `both`, `both-bk`, `ruleset`, `ruleset-qf`, then `weaponPerKill-smoke.mjs`). The armor alone (CopperSoul 2026 + QoL, seed 777): Creaking Skull, Manticore and Graham (good path) gave the seed's armor for each boss (Iron Plate, Samurai Armor, Ninja Suit), owned, its name in the item-name box, the QoL reset at each kill putting the previous kill's armor on first (the starting armor at the first kill); the RAM steps (load resync, two bits adopted, a kill through RAM, a gym edit) and two `fakeKill`s passed. Both on (the same seed): each kill gave the weapon and the armor on the same frame, the weapon's name first and the armor's 120 frames later (both seen in the box), the QoL reset returning both previous items, the copy (+0, +8) following both. Both by kill number with Julius counted for the weapon only (QoL first, seed 424242): Julius gave a weapon and no armor, Death weapon 2 and armor 1; a kill while the game drops messages (the weapon's name on the first frame after, the armor's 120 frames later) and kill numbers 11-13 for both passed. The DiamondSoul ruleset with the gym in both patch orders: seven bosses through the gym's "go" (Kaizo Graham on the good path) gave each boss its weapon and armor; `ruleset-smoke.mjs` boot, gym, combo, weapon, julius, chaos and kaizo passed on seed 31337 (each of the four challenge fights with its boss's armor). Unit tests: `tests/diamond-armorPerKill.test.ts` (21 / 21 with AOS_ROM and the emulator). **Review fixes (2026-10-24, the same day), re-run:** after a load the armor Soma wears stays the last one given when it is the seed's armor for a counted boss already down, so the QoL reset still returns it (it used to fall back to the starting armor until the next armor); without its name the armor's pickup sound waits until 120 frames after the weapon's (it used to play on the weapon's frame). `weaponPerKill-smoke.mjs` passed again for `armor`, `both`, `both-bk`, `cs2026-bb`, `ruleset`, `ruleset-qf` and the new `both-quiet` (both without their names): with a save loaded before the second kill (`both`, `both-quiet`) its QoL reset put the previous kill's armor on, and in `both-quiet` the armor's sound came exactly 120 frames after the weapon's grant with no name shown; `ruleset-smoke.mjs` all seven parts passed again on seed 31337.

After each boss kill (Julius and Graham included) Soma puts on the body armor the seed rolled for that boss, so the order depends on your route and a reload or a re-kill gives the same armor (the option "by kill number" gives the next armor of one list instead). The pool is Fuse's starting-armor tier, without your starting armor and the five Top armors (Dracula's Tunic, Eversing, Death's Robe, Demon's Mail, Blocking Mail); accessories never change. With the weapon switch on too, its name pops up first and the armor's a moment later. With the QoL gear reset the new armor also becomes the armor the reset returns to.

| Parameter | Default | Values |
|---|---|---|
| Which armor when `order` | Fixed per seed by boss (route-dependent) | `byKill`, `byBoss`, `roll` (test) |
| Armor pool `pool` | Fuse's starting-armor tier | `starter`, `escalate` (better tiers for later kills, never Top: by kill number kills 1-3 Low, 4-6 Mid, 7+ High; by boss the same by the boss's place in a vanilla game: Creaking Skull to Great Armor Low, Big Golem to Death Mid, Legion to Graham High, as the spoiler says), `any` (any body armor but the Top tier) |
| The QoL gear reset returns to the newest armor `mirror` | on | on / off |
| Julius counts as a kill `countJulius` | on | on / off |
| Graham counts as a kill `countGraham` | on | on / off |
| Show the armor name `showName` | on | on / off |
| Play a sound `sound` | on | on / off |
| Add the armor to the inventory (like the starting armor) `own` | on | on / off |

The parameter order is fixed (the link codec reads parameters by position; link code 27).

How it works:

* Body armor only: the records 0x00-0x18 of the armor table `0x085063B0` (20 bytes each: +0 the item id, whose name is string 182 + id; +0x0B DEF). The accessories (0x19-0x2C) are never touched, and the QoL gear reset's accessory stays the ROM's (none).
* It is the second consumer of the weapon module (no hook, slot or code of its own): the option block `ak_opts` (the same layout as `wk_opts`, right after it at `0x087B5060`) and the RAM block `0x0203F740` (0x28 bytes: its pending kills, kill number, last grant, popup and counters at the weapon's offsets). The kill detection is shared: the hook compares BossFlags with the bosses either consumer counts, and each consumer takes the kills of its own counted bosses (Julius can count for one and not for the other). A load, a soft reset or power-on resyncs both (each kill number back to its own counted bosses down); gym flag edits and several new bits at once are adopted for both. On a safe frame the weapon comes first, then the armor (one each).
* Which armor: by boss (the default; the boss table from the stream `armorPerKill/bosses`), by kill number (`armorPerKill/kills`, all 12 entries, past the 12th the list starts again) or rolled at the kill (test). They are its own streams, so switching the armor on never changes a weapon (`tests/diamond-armorPerKill.test.ts`: the weapon tables and every byte of `wk_opts` are the same with the armor on and off). Only the roll test mode draws at the kill, from the core's one PRNG that both consumers share (the weapon first), so there the armor on changes the weapon's rolls.
* Pool: Fuse's `startarm` tier (Vanilla or unknown: Low; Top: High, because Top is never given), or better tiers for later kills (kills 1-3 Low, 4-6 Mid, 7+ High; by boss the boss's place among the counted bosses of a vanilla game instead of the kill number), or any body armor but Top; always without the ROM's starting armor (the Init_Player immediate `0x0801457E`; generation stops if `0x0801457F` no longer holds the game's `movs r1,#imm`), the QoL armor bans and the Top armors. Fuse's tiers (resolved again from the 20260913 beta bundle on 2026-10-24, the same as the release): Low Cloth Tunic, Gym Clothes, War Fatigues, Leather Plate, Copper Plate, Silk Robe; Mid Ninja Suit, Soldier Uniform, Iron Plate, Steel Plate, Samurai Armor, Army Jacket; High Olrox's Suit, Silver Plate, Gold Plate, Elfin Robe, Armor of Fire, Armor of Water; Top Dracula's Tunic, Eversing, Death's Robe, Demon's Mail, Blocking Mail (Casual Clothes and Pitch Black Suit are in Fuse's "Any" only). Fuse never changes armor stats or names (it writes the prices only), so no vanilla restore is needed.
* Grant: `EquipInitialItems(0, armor)` (DEF and the other stats are recomputed at once), the owned count at least 1 (`0x020132EF` + id), then the name popup and the pickup sound.
* Names: the game keeps one HUD message, and a new one replaces the box at once (it shows for 240 frames). So the armor's name waits while the weapon's is still to come and until 120 frames after the last name the module showed, then replaces it; each name brings its own pickup sound. With the weapon off it shows at once. It waits for `GlobalFlags & 0x3000200` like the weapon's (at most 600 frames). Without its name but with its sound, the armor's pickup sound waits the same way, and every pickup sound starts the 120 frames like a name (since the review of 2026-10-24), so two pickup sounds never play in one frame. A newer armor replaces a name that still waits (only the gym's `fakeKill`, or two kills within about two seconds).
* Mirror: the QoL gear reset's single starting-gear literal has one owner, the weapon mod when it is on with its mirror, else this one (`tests/diamond-armorPerKill.test.ts` checks every switch combination). The module's RAM copy (`0x0203F354`) holds the weapon at +0 and the armor at +8 (`0x0203F35C`): each the latest kill's item while its mod is on with its mirror, else the ROM's starter. After a load (a resync) by boss: the item Soma has on when it is the seed's item for a counted boss already down, else the ROM's starter (the armor since the review of 2026-10-24, the weapon since the site owner's decision of the same day; before, the starter until the next grant, so the QoL reset at Julius's or Graham's kill handed out the starting armor or weapon when that boss was not counted). The accessory (+0x10) is always the ROM's.
* QoL softcore: a reload resyncs, and the re-kill gives the same armor; the softcore rule about saving "bad" gear applies to pickups only.

**Test it yourself:**

1. Play a seed (no gym) with both switches on and kill Creaking Skull. After the orb, Soma holds the weapon and wears the armor the spoiler lists for Creaking Skull. The weapon's name pops up first, the armor's about two seconds later. Pause, EQUIP: the armor is the spoiler's, with the game's DEF.
2. Reload a save from before the kill and kill again: the same armor. Kill another boss: its own armor (the order follows your route).
3. With the QoL gear reset: at the next kill, the reset first puts the previous kill's armor back on (not the starting armor), then the new one comes; also after reloading a save, as long as Soma still wears that armor.
4. In a test build the mailbox `fakeKill` gives the next weapon and the next armor.

Code modules: `weaponPerKill` (its second consumer). Design: section 3.5. Boss gym: Creaking Skull, Julius Belmont, Graham. Credit: dacoyaqi (the CopperSoul QoL gear reset this builds on); Xanthus (the safe moment to swap a weapon (no swing in progress), from the attack shuffle of Aria of Sorrow Reprise (idea only; our own code)).

### Curse damage (`curseDamage`)

Not a list item: the site owner's request of 2026-10-25. Its own switch, off in every preset; the DiamondSoul ruleset
keeps the game's 25 % (the site owner's decision).

**Status:** implemented; emulator smoke-tested (2026-10-25); not human-tested yet. Emulator: headless mGBA 0.10.5
(`tools/emu/scripts/curseDamage-smoke.mjs`; `npm run emu:curse`): vanilla + gym without the mod and with it at 1, 10,
40 and 50 %, every weapon given the Curse element alone in the test ROMs (harness only), Manticore (weak to Curse,
defence 24) through the gym, a bot's first hit. On every ROM that hit comes on the same frame with his 440 HP; it took
128 HP with the game's code and 32 / 68 / 188 / 228 at 1 / 10 / 40 / 50 %, all explained by one raw hit (44) plus
HP * percent / 100 (110 / 4 / 44 / 176 / 220) through the game's defence step `max(1, ((256 - def) * (raw - def / 2)) >> 8)`.
The game recorded each as a Curse-weakness hit. Unit tests: `tests/diamond-curseDamage.test.ts` (17 / 17 with AOS_ROM
and the emulator; the written code also runs on a small Thumb model for many HP values and percentages).

In the game, when one of Soma's Curse attacks hits an enemy that is weak to Curse, the hit takes an extra quarter of
the enemy's current HP. This mod sets that share from 1 % to 50 % of the current HP, or rolls it per seed.

| Parameter | Default | Values |
|---|---|---|
| Share of the HP `mode` | The percentage below | `fixed`, `seed` (rolled per seed, 1-50 %, from the stream `curseDamage/percent`; shown in the spoiler) |
| Curse damage `percent` | 25 % | 1-50 %, steps of 1 (ignored when rolled) |

The parameter order is fixed (the link codec reads parameters by position; link code 28).

How it works:

* Where the game does it: `CalcDamageToEnemy` (`0x0806B7D8`) takes the attack's element bits from the weapon (record
  +0x10), the red soul (+0x0C) or the guardian soul, and ANDs them with the enemy's weaknesses (enemy table +0x1A).
  When the result has the Curse bit (0x80), it adds the enemy's current HP (entity +0x34) divided by 4 to the hit
  (`0x0806B93A`, 8 bytes). Research: docs/re/diamond/stats-and-weapons.md "E. Curse damage".
* Which attacks: every one of Soma's hits on an enemy that has the Curse element, in the game Muramasa (Slash + Curse)
  and the Siren soul, plus any weapon Fuse's weapon stat option gives the Curse element. Which enemies: those weak to
  Curse, in the game 22 regular enemies and Manticore among the bosses, plus any enemy Fuse's enemy stat option makes
  weak to Curse. Damage to Soma goes through other code and is unchanged.
* The patch: a BL at `0x0806B93A` to the trampoline `0x08107550` (the text of French string 0x783, unused in the USA
  build; the bytes the retired speed-name trampoline freed at `0x08107558` stay free) and on to `cd_bonus` in the slot `0x087BC400`, which returns HP * percent / 100 (the BIOS divide,
  exact, rounded toward 0; HP below 0 keeps the game's HP >> 2). The percentage is the first byte of the option block
  `cd_opts`. At 25 % the engine writes neither the BL, the trampoline nor the option block: the game's code stays.
* The roll is drawn from the mod's own stream whether it is used or not, so choosing a fixed percentage changes nothing
  else.

**Test it yourself:**

1. Turn the mod on at 50 %, equip Muramasa (or use the Siren soul) and hit a Curse-weak enemy, for example Manticore
   in the gym: each hit takes about half of the HP it has left (the game: a quarter), so the first hits take big
   chunks and later ones small ones.
2. At 1 %, the same hits do little more than Muramasa's normal damage.
3. Rolled per seed: the spoiler names the percentage; two seeds usually differ.

Code modules: `curseDamage`. Design: section 3.14. Boss gym: Manticore.

### Curse of Scimitar (`scimitarCurse`)

Not a list item: the site owner's request of 2026-10-28. Its own switch, off in every preset, with no parameters.

**Status:** implemented; emulator smoke-tested (2026-10-28); not human-tested yet. Emulator: headless mGBA 0.10.5
(`tools/emu/scripts/scimitarCurse-smoke.mjs`; `npm run emu:scimitar`), a new game with the Scimitar equipped through
RAM: cursed on the first frame with the status table's 600 frames; with MP set high and the timer put at 70, the MP
drain came on every fourth frame (30 drops, every gap 4) also through a top-up (the timer from 63 to 575); 1500 frames
cursed without a break (3 top-ups, the timer never 0); the curse bit and timer cleared as an Uncurse Potion does:
cursed again on the next frame; the starting weapon equipped again: the curse ended 2 frames later through the game's
own countdown, stayed gone for 300 frames and MP regenerated (+5). Without the mod the Scimitar never cursed. Unit
tests: `tests/diamond-scimitarCurse.test.ts` (12 / 12 with AOS_ROM and the emulator; the written hook also runs on a
small Thumb model for every branch).

While Soma has the Scimitar equipped he is cursed, with the game's own curse: the one an Ectoplasm's touch gives, with
its sound and effect. While it lasts his MP does not regenerate and he loses max(1, MaxMP / 128) MP every fourth
frame. It does not run out while he holds the Scimitar, and an Uncurse Potion lifts it only for a frame. Replacing
the Scimitar (any other weapon) ends it at once.

How it works:

* Frame hook 11, every in-game frame of Soma's game (not Julius's), reads the equipped weapon (`0x02013268`); the
  Scimitar is weapon `0x13`. So it does not matter how the Scimitar came: the equip menu, Fuse's starting weapon,
  the QoL gear reset or a weapon per kill. In the pause menu nothing happens; a change made there counts when play
  resumes.
* Not cursed yet (the curse bit of `0x02013270` clear, or its timer `0x02013274` at 0): the steps of an Ectoplasm hit
  (`DamagePlayer`): the bit, the status-hit sound 0x198, `DisplayPlayerStatus(1)` (the curse's effect), the timer
  from the status table (`0x080E133C`: 600 frames), the curse's sound (173).
* Cursed: when the timer falls below 64 it gets 512 more frames. 512 is a multiple of 4, so the MP drain (on frames
  with timer & 3 = 0) keeps the game's rhythm; a fixed timer would stop it or run it every frame.
* The Scimitar replaced, after the module held the curse: a curse still running gets timer 1, and the game's own
  countdown ends it (the bit and the effect) on the next frame. If an enemy cursed Soma while he held the Scimitar,
  that curse ends with it too. After a load or soft reset (a new core epoch) the module forgets that it held a curse.
* RAM `0x0203F2E0` (0x10 bytes: epoch, held, and counters for the emulator test); slot `0x087BC500` (204 bytes); no
  vanilla site and no trampoline.

**Test it yourself:**

1. Equip the Scimitar (or roll a seed that starts with it): Soma turns cursed at once, with the curse's sound, and
   his MP drains.
2. Keep it for more than 10 seconds (the game's curse lasts 600 frames): it does not wear off. Drink an Uncurse
   Potion: cursed again at once.
3. Equip any other weapon: the curse is gone (MP starts to regenerate again).

Code modules: `scimitarCurse`. Design: section 3.15. Boss gym: Creaking Skull.

### JB-X (`jbx`)

Not a list item: the site owner's request of 2026-11-07, after fusecv's JB-X patch for Fuse (`aos_jb-x.ips`, "Julius
Belmont - X", named after the SA-X of Metroid Fusion): Julius hunts Soma from room to room. Its own switch, off in
every preset, experimental. Our own code: nothing of fusecv's patch is in the project or in the ROM; the credit names
fusecv for the idea and the original patch. Research: docs/re/diamond/jbx.md.

**Status:** implemented; emulator smoke-tested (2026-11-07; his own stats 2026-11-10); not human-tested yet. Emulator: headless mGBA 0.10.5
(`tools/emu/scripts/jbx-smoke.mjs`; `npm run emu:jbx`) on six test builds (every room, one room per area and one area
on the vanilla map; every room on CopperSoul 2026 + QoL 424242 and that ROM without JB-X; every room on the DiamondSoul
ruleset's base and mods without Kaizo Graham): 130 / 130 checks, no watchdog event; details in docs/EMULATOR-TESTS.md
section 9e. Unit tests: `tests/diamond-jbx.test.ts` (with AOS_ROM; the written code also runs on a small Thumb model:
room load, spawner, create, hits, kill, removal; the room tags and counts below are pinned against the real ROM;
45 / 45 with AOS_ROM and the emulator). The full all-mods emulator run (section "All mods at once") passed with it
on (every room): 96 / 96 fights.

Half a second after Soma comes into a room the game notes where he stands; two seconds later Julius appears on that
spot, straight into his fight (no intro), and stays until Soma leaves the room or beats him. Beaten, he burns away like
a common enemy and never comes back to that room (in the one-area mode: to that area) for the rest of the seed, also
after a save and a reload.

| Parameter | Default | Values |
|---|---|---|
| Where Julius appears `mode` | Every room | `everyRoom` (every room but the boss and warp rooms; nothing is rolled), `roomPerArea` (one room per area, rolled per seed from the streams `jbx/room/<area>`), `oneArea` (one area, rolled per seed from the stream `jbx/area`: Julius appears in its rooms only, so he cannot leave it) |

The parameter order and the order of the choices are fixed (the link codec reads parameters by position and stores a
choice as its index; link code 30).

How it works:

* Rooms (patch time, from the final ROM): the 12 sector room lists, one array of 343 room pointers (`[[0x08001990]]`;
  the run-time room index is the position of the room pointer `0x02000088` in it), each room's entity list and the
  game's transition-room list (`[0x080017DC]`). 13 areas, the ones the game's area-name banner names: the sectors 0-11
  (Castle Corridor, Chapel, Study, Dance Hall, Inner Quarters, Floating Garden, Clock Tower, Underground Reservoir, The
  Arena, Top Floor, Forbidden Area, Chaotic Realm) and the Underground Cemetery (sector 7's rooms 13, 16, 22, 34-37, 41
  and 51-55; a fixed list of ours, since Fuse's door randomizer may rewire its one door, 7:10 - 7:13). Boss rooms (the
  core's rule: an enemy of its boss table with var A != 0): 0:10, 1:6, 2:15, 3:19, 4:11, 5:6, 6:7, 7:37, 8:1, 9:4,
  11:20, 11:22. Warp rooms (object 0x1F): 0:1, 1:12, 3:17, 4:21, 6:16, 7:40, 8:22, 9:25. Cutscene rooms (event object
  0x20): 0:0, 0:26, 2:4, 2:5, 3:14, 5:6, 6:11, 6:30, 7:7, 8:1, 11:11, 11:23, 11:40. Transition rooms: 0:4, 0:7,
  0:27-0:30, 0:32, 0:34, 1:13, 2:13, 3:23, 4:15, 6:34, 7:38, 9:24, 10:7. The engine refuses a ROM whose room lists are
  not that one array, or in which Julius's fight room cannot be found (`MOD_PRECHECK`).
* Every room: 323 rooms (cutscene, save and transition rooms included). The rolled modes pick from the rooms that are
  no boss, cutscene, warp or transition room (296; save, elevator and moon-portal rooms stay in): Castle Corridor 33,
  Chapel 14, Study 18, Dance Hall 25, Inner Quarters 19, Floating Garden 14, Clock Tower 30, Underground Reservoir 40,
  The Arena 21, Top Floor 23, Forbidden Area 11, Chaotic Realm 36, Underground Cemetery 12. The Chaotic Realm is in both
  rolled modes: it is reached only through the moon portal in 5:14 at the end of the game, so a seed whose one area is
  the Chaotic Realm has Julius only there. Both rolls are drawn in every mode, so the mode changes no other roll; the
  spoiler names the rooms (sector:room) or the area and its rooms.
* The site: an 8-byte stub at `0x0800F71C`, the end of `LoadRoomEntities` (after the room's entities are created),
  into the module: once per room load (door, teleport, warp, game entry, a loaded save) it places a spawner (room slots
  0x1B-0x48, deleted on every room change) when the room is allowed and Julius was not beaten there. A full room (Fuse's
  enemy randomizer reserves slots for its pickups first) gets no spawner that visit. fusecv's patch writes the same 8
  bytes, so the engine refuses a ROM with it (`SITE_CHANGED`), and the page shows an error (`diamond-jbx-ips`) when the
  JB-X IPS is loaded while this mod is on, and an info that points here when it is off (`diamond-jbx-ips-info`; with
  DiamondSoul off and other mods saved, its fix turns DiamondSoul on with JB-X alone, a second fix with the saved mods
  too). With Second Julius on it is a warning instead (`diamond-jbx-ips-twin`): the IPS's Julius keeps the game's
  on-damaged callback, so Second Julius takes him over and holds him at 1 HP; the fixes use this mod instead or turn
  Second Julius off.
* The spawner counts its own updates (so freezes, the pause menu and the area-name banner make him later), and only
  while no event runs (GlobalFlags & 0x201): at its 30th update it notes Soma's position, at its 150th it becomes
  Julius there (`JuliusBelmontCreate`, var A 0), once one of the room's four palette slots holds his palette or is
  free; otherwise it checks again every frame. So he comes about 150 frames after a cutscene ends, and not at all while
  the room's palettes are taken (on the first visit of the opening room 0:0 the opening's actors fill them). The
  create's side effects are undone at once, also when it fails: the fight bit, the current boss and bit 1 of
  `0x0200A074` (so Sleep / suspend, Fuse's start teleport, the gym and the boss mods' gates are not left as if a boss
  fight ran).
* Hits: his own on-damaged callback does `DamageEnemy`'s steps (the damage formula, `CalcDamageToEnemy` with the Curse
  bonus and everything else in it, the white flash, the damage number) and the game's own stagger and hurt voice. A
  lethal hit holds him at 1 HP and, once his state allows it (never during Grand Cross, his intro or a scripted move;
  until then he still acts and hits do nothing), removes him with the common enemy death effect (a flicker and small
  flames, 0x40 frames) and his death cry: no defeat scene, no music change, no EXP or items, no QoL gear reset; his
  bestiary entry is set, as a vanilla kill does (not with his own stats, below). If he cast Grand Cross, its flag (GlobalFlags 0x1000, read only by
  objects in Julius's own room 5:6) is cleared again, unless it was set before he came.
* A kill counts for the rest of the seed: one bit per room (in the one-area mode the bits of the whole area) in spare
  explored-map bits that the game saves with the file (layout.json `savedRam.jbxKills`, 43 bytes at `0x020001F7` +
  8 * row and `0x02000315`, `0x02000316`, `0x0200031D`, `0x0200031E`: map cells no room covers, so the map and its
  percentage do not change). The bit is set at the lethal hit. A new game (and New Game+) clears them; a kill that was
  not saved is forgotten on a death or reload, like a boss flag.
* His own stats (2026-11-10, the site owner's request: Julius's rolled stats are first seen in his fight in the
  Floating Garden, one of the moments of a run, and a JB-X Julius read from the same enemy record showed them rooms
  earlier): only when Fuse rolled the enemy stats (`enemystat` Random or RandomElementOnly in the run's Fuse settings;
  CopperSoul2026 and DiamondSoul have Random). He then gets a roll of his own from the stream `jbx/stats`, by Fuse's
  rules for a boss: three rounds, each takes a change in 3 of 4 cases, the last one a harder change if none came yet;
  HP, attack or defence up to 140-200 % or down to 50-80 % (HP at most 9999, attack and defence at most 255), or a
  weakness or a resistance to one of the nine elements; with RandomElementOnly only the elements. It starts from the
  game's own Julius (HP 6000, attack 95, defence 80, no weakness), not from Fuse's result, and reads nothing of Fuse's
  stream: the two rolls are independent, so they can differ in everything or agree in a part by chance.
  * The roll is a private enemy record in the option block (flag `JBF_OWNSTATS`); enemy record 0x6E stays as Fuse
    left it. His create copies its HP to the entity, its attack to `+0x1C` (his attacks copy that to their damage
    field `+0x3C`; two of his moves deal a fixed 80 and 75 in the game) and its defence to `+0x3D`.
  * `0x0806B7F4`, `CalcDamageToEnemy`'s enemy-record lookup (8-byte stub): his own record for him, so his weaknesses
    and resistances are his own. The same hook shows his own name popup once: string 0x68F (the French name of
    enemy 0x6E, which the USA build never reads; its pointer `0x08508574` goes to our text), "JB-X" and Fuse's kind
    of tags (`+Hp`, `-At`, `W-` and `R-` with the element glyphs), under the game's rules for a popup (none over a
    running message).
  * `0x080D00B4`, his update's Grand Cross line (8-byte stub): a third of his own record's HP.
  * Both hooks know him by his on-damaged callback, so the Garden's Julius and Second Julius's twin keep the enemy
    table. A kill of him does not set Julius's bestiary bit then: the Enemy Data page shows record 0x6E, the Garden's
    roll. The fight in the Garden sets it as ever. The owner confirmed this on 2026-11-10.
  * The spoiler gets a second line ("JB-X Julius has his own stats ...": HP, attack, defence, weaknesses,
    resistances, his name). On CopperSoul2026 424242 the Garden's Julius has HP 9999, attack 53, defence 43, and JB-X
    Julius HP 6000, attack 145, defence 55, "JB-X +At,-Df".
  * With `enemystat` Vanilla or without Fuse nothing of this is written: record 0x6E is the game's own there, the
    three sites keep the game's bytes, a kill sets the bestiary bit, and the ROM is byte for byte the one before this
    change. No parameter, no new link code, no data version change.
* Off switches: the core's kill switch and the hook-off bit 12 (the gym's B) stop new spawners and hold a waiting one;
  a Julius already standing stays and can still be beaten.
* RAM `0x0203F770` (0x20 bytes: live flag, Grand Cross snapshot, status and counters for the emulator test); slot
  `0x087BC600` (0x800 bytes, 1588 used: code, the option block `jbx_opts` with the room list, the allowed rooms'
  bitmap, the kill bits' offsets and his private enemy record, and the 32 bytes of his name string); no frame hook
  (hook index 12 is its bit of the hook-off mask), no trampoline; one site, four with his own stats.

What it changes from fusecv's patch (its behaviour, docs/re/diamond/jbx.md 6): no Julius in boss rooms (where he
took the boss's palettes and VRAM, and in 5:6 stood beside the real Julius) or warp rooms; the two rolled modes; the
event gate (with the patch a new game on a ROM without Fuse hangs in the opening, and on a Fuse ROM the opening's
soldiers are invisible) and the palette check; the fight bit, current boss and `0x0200A074` no longer left set after
he appears (or fails to); his own on-damaged callback (with the patch a kill leaves him kneeling in his defeat state
with song 0x25 until the room changes, the CopperSoul QoL resets the player's gear on every kill, and Second Julius
takes him over and holds him at 1 HP); the common enemy death effect; a kill that lasts; the Grand Cross flag cleared.
Kept: the spawn, its timing and the spot, the no-intro fight, save and transition rooms (every room).

With other mods and options:

* **Second Julius**: it takes over only a Julius with the game's own on-damaged callback, so never this one; in
  Julius's own room (a boss room, left out) nothing changes.
* **CopperSoul QoL gear reset**: never fires for him (it sits in `DamageEnemy`'s kill branch, which his callback does
  not run). **New weapon / armor at every boss kill**: no grant (they count BossFlags, which his kill never sets).
* **Boss challenges, Double Headhunter, the speed roll**: their boss gates read the fight bit, which stays as it was;
  the speed roll never rolls Julius (0x6E). **Curse damage** applies to him like any enemy (vanilla Julius is not weak
  to Curse; his own roll can make him so).
* **Fuse**: the enemy randomizer never places Julius, and its pickup reserve takes room slots before the spawner; enemy
  stats, when rolled, give him a roll of his own instead of the Garden Julius's (above); the door and area randomizers
  move rooms, not areas (the Cemetery list is fixed); the always-on bounded ground snap keeps his landing finite.
* **Boss gym**: its B holds new spawners; its target rooms (in front of the boss doors) are not boss rooms, so in the
  every-room mode he comes there too.
* **Julius mode** is not left out, as with fusecv's patch; it and Boss Rush are untested.

**Test it yourself:**

1. Turn it on (every room) and start a new game. In the opening room he should not come (the opening's actors fill the
   room's four palette slots). Walk into the next room: about two and a half seconds after you come in (longer while
   the area name shows), Julius appears where you stood half a second after entering, already fighting. A cutscene
   room: he comes only after the cutscene, about two and a half seconds after it ends.
2. Beat him: he flickers, burns away like a common enemy and the music goes on (no defeat scene, no EXP or items). Leave
   the room and come back: no Julius there. Save, die or reset, and load: still none in that room. Beat one, die
   without saving and load: he is back in that room. A new game: he is back everywhere.
3. Boss rooms and warp rooms never have him; save and transition rooms do. He leaves no boss-fight flag behind: after
   meeting him, Fuse's start teleport (if the seed has it) and the gym still work.
4. With the CopperSoul QoL's "Reset gear after boss kills" on: beating him keeps your gear. With Second Julius on: he
   dies like any JB-X Julius, and the real Julius in his own room still gets his twin.
5. One room per area: the spoiler line "JB-X (one room per area, rolled per seed): ..." names one room per area
   (sector:room); he comes only into those rooms, and each kill holds for its room. One area: the spoiler names the
   area and its rooms; he comes only there, and one kill clears the whole area.
6. In a test build, hold L+R and press B (the gym's hooks off): he no longer comes into the rooms you enter; press it
   again and he comes back.
7. On a seed with Fuse's enemy stats rolled (CopperSoul2026, DiamondSoul): hit him. The name popup reads "JB-X" with
   his own tags, the ones of the spoiler line "JB-X Julius has his own stats ...", not those of the Julius in the
   Floating Garden; his HP, his damage and his weaknesses follow that line. Beat him and open the Enemy Data: no
   Julius entry yet. The Julius in the Garden shows Fuse's roll in his popup, and beating him fills the entry.

Code modules: `jbx`. Design: section 3.16. Boss gym: Creaking Skull.

### Boss gym (`gym`)

**A practice build, in every build since 2026-10-23.** The public site offers it as a small "Boss gym" switch at the
bottom of the DiamondSoul card (group "Practice") so players can practise the boss challenges. It stays a test-only
mod in every other respect (registry `testOnly` with `practice: true`): a ROM with it is named `-DSTEST`, its header
carries the test flag, the spoiler says "TEST BUILD - not for races", and its link record stays in `dsdbg`, which
production pages now read for the gym alone. Its emulator mailbox switch stays dev-only. Until 2026-10-22 it was in
dev builds only, as "DEBUG boss gym".

**Status:** implemented; emulator smoke-tested; human-tested (2026-10-24). Emulator: 2026-10-18 headless mGBA 0.10.5: every target (12) teleported and its fight started on the vanilla map, CopperSoul2026+QoL seeds 424242 and 777, Fuse DoorAllBosses 9999; L+R chord and auto teleport checked (tools/emu/scripts/gym-matrix.mjs, gym-chord.mjs). 2026-10-19 integration: B / mailbox toggle now switch every other hook off through the core hook-off mask (hook mask 0x0001 while off, every installed hook again after; the speed wrapper stops too); gym-chord passes on the all-mods ROM; every target of 7 all-mods ROMs fought 1800 frames (diamond-all-smoke.mjs).

Adds the in-ROM test controls: hold L+R for half a second, then Left/Right picks a boss (its name pops up), Down teleports in front of its door with the loadout of its stage, Up sets the boss to its test HP during a fight (press it again after the boss changes form: the first form of Graham heals itself when it starts its fireball phase), A refills HP/MP and B switches the other DiamondSoul effects off and on for a side-by-side comparison (every frame hook and the speed change; Hard-mode Death's sickle rate is a fixed ROM change and stays). A test build is named -DSTEST and must never be used for races.

| Parameter | Default | Values |
|---|---|---|
| Teleport on a new game to `autoTarget` | Nowhere (use the controls) | `none`, `creakingSkull`, `manticore`, `greatArmor`, `bigGolem`, `headhunter`, `death`, `legion`, `balore`, `julius`, `graham`, `chaos`, `chaosCore` |
| Loadout `loadout` | The target's stage (early / mid / late) | `stage`, `early`, `mid`, `late`, `weak` |
| God mode `god` | off | on / off |
| Mailbox for the emulator scripts `mailbox` | on | on / off |

How it works:

* See "Testing with the boss gym" below. B and the mailbox `toggle` now switch the other hooks off through the core's hook-off mask (`0x0203F024`); the enemy-speed wrapper honours it too.
* B in the Second Julius fight: before the twin has come, Julius is released (vanilla hits, no twin will come while the hooks are off). Once the twin stands, Julius stays held at 1 HP until the twin falls (it can still be beaten with the hooks off: its removal then runs from its own update), so the fight never ends with the twin left standing in an open room. With the hooks back on, the module notes the removal and no new twin comes.

Code modules: `gym`. Design: section 4. Boss gym: any boss.

## All mods at once

Every mod that is not retired can be on together. Since 2026-10-22 the all-mods combination
(`tools/emu/scripts/diamond-all-lib.mjs`) is every mod but the retired ones and Kaizo Graham: the four boss challenges,
Double Headhunter, Hard-mode Death and Death phase 2: sickles, Legion: tough corpses, early lasers, Double Balore
(stacked), the armor per kill (since 2026-10-24), Curse damage (at 40 %), Curse of Scimitar, JB-X (since 2026-11-07,
every room: so Julius also comes into the gym's target rooms in front of the boss doors) and the rest (before: every
list item with both Death phase 2 test switches and Graham always faster); Headhunter: all forms at once is left out
(it switches Double Headhunter off; `tests/diamond-headhunterForms.test.ts` checks it on the same baselines); Kaizo
Graham with every other mod is checked on its own (`tests/diamond-kaizoGraham.test.ts`: no conflict, the other mods
write the same bytes) and on the `ruleset` baseline of the all-mods run (every mod with Kaizo Graham, on the combined
preset "DiamondSoul"'s randomizer, QoL and palette settings). The integration step resolved what the mods share and
checked the combination (the runs below are those of 2026-10-19 / 2026-10-20, before the restructure):

* **Frame hooks** run in one fixed order each in-game frame (the hook-table index, `layout.json`): 0 gym, 1 room
  effects, 2 swarms, 3 Double Headhunter, 4 Second Julius, 5 Spiral DVD Chaos, 6 weapon per kill, 8 desperation snake,
  9 Double Balore (second round, retired: never written), 10 Double Balore (stacked), 11 Curse of Scimitar, 13 Death
  phase 2 (the sickles; the retired double / +25 % speed), 14 the arena effects' text label (15 is free) (7 is the speed
  wrapper's hook-off bit, 12 JB-X's: it has no frame hook either, its room-load stub honours the bit). The speed
  wrapper is not a frame hook: it wraps the game's own entity update call, so the dispatcher (an entity itself) is
  never doubled.
* **Nothing shared by accident** (`tests/diamond-all.test.ts`, static part): one owner per vanilla site and per
  trampoline (two only where the mods are never on together: Double Headhunter and Headhunter: all forms at once share
  the orb / soul gate); every RAM address a template uses is its module's own block, the core's state and boss context, its own
  spawn record (uids 0x3C second Balore, 0x3D Julius twin, 0x3E Headhunter copy or second Death - different rooms,
  never both at once -, 0x3F swarm) or a documented gym field (the DVD speed
  override, the fake-kill counter); `tools/re/diamond/ds-alloc-check.mjs` also checks that `layout.json` stays inside
  the checked design map.
* **Fixed in the integration**: the core now reads the gym's hook-off mask (B / mailbox `toggle` work); Spiral DVD
  Chaos keeps the core's direction through the pause menu (the core epoch also bumps after a pause, so it no longer
  drops its entries on an epoch); Xanthus is credited only when his room-effect code is written; the template build
  no longer rewrites the repository's vendor files from a fixture build.
* **Real pipeline** (`tests/diamond-all.test.ts`, `AOS_ROM`): every mod on (and a test build adding the gym, the
  Double Chaos snake block, the wild speed profile) on CopperSoul 2026 + QoL CopperSoul in both
  orders, IronSoul, Fuse Area (boss shuffle + area randomizer), Fuse AreaExpert (Double Chaos, enemy and stat
  randomizers), CopperSoul 2026 with the palette mod and (2026-10-20) the combined preset "DiamondSoul" with Kaizo
  Graham: every mod applied (header bits), every frame hook installed,
  only DiamondSoul ranges changed and no byte Fuse, the QoL or the palette mod wrote (except the declared overwrites:
  enemy-name pointers, the marker table, the one QoL mirror word), writes of different owners never overlap,
  deterministic, recomputed markers; DiamondSoul off, on with no mod and on with every mod off but every parameter
  changed all give the plain ROM.
* **Emulator** (`npm run emu:all-roms -- --out <dir>`, then `npm run emu:all -- --dir <dir>`;
  `tools/emu/scripts/diamond-all-smoke.mjs`): an all-mods test ROM per baseline (the clean ROM plus the six above),
  every gym target (12), its fight run for **1800 frames** with Soma's HP held: **84 of 84 fights passed** (2026-10-19,
  mGBA 0.10.5, no window). Every 150 frames: DiamondSoul RAM magic and canary intact, the core running, and all
  installed hooks called in the same frame. After each fight, probes: a weapon grant (mailbox `fakeKill`), the hook-off
  toggle (only the gym's hook runs, the speed counters stop, then everything again), the Headhunter copy present, the
  Julius twin at 480 HP, the desperation snake at 450 core HP and the DVD core's direction through a 200-frame pause.
  No watchdog event; at most 27 of 46 room slots and 77 of 135 particles. Screenshots: arrival, fight, mid-fight
  (montage per ROM), after the probes. `tests/diamond-all.test.ts` repeats five fights (600 frames: Legion, Chaos
  core, Death, Graham; Balore 1800, his hands' first choices come late; with their probes) whenever the runner and `AOS_ROM` exist.
  **Re-run 2026-10-20** with the newer switches (8 ROMs: the seven above plus the `ruleset` baseline with Kaizo
  Graham; hook mask `0x257F`): **96 of 96 fights passed**, no watchdog event, at most 27 of 46 room slots and 78 of
  135 particles. New probes, all passed on every ROM: Double Balore (stacked) both bodies up, the copy's fists on
  their own stream with exactly the seed's strikes at once, the original's on the game's RNG (6 / 6 choices each);
  Death phase 2: no extra update in the first form, both Deaths reach the second form with their own scythes and
  each gets its extra updates on 2 of 8 eligible frames; Graham: Kaizo Graham's phase 1 (delays of 8, curving
  fireballs, no final-form update yet) on the ruleset ROM, straight fireballs elsewhere. Death phase 2 double and
  +25 % together (no preset has both) lag in 19-29 % of the frames while both Deaths fight with every other mod on
  (docs/EMULATOR-TESTS.md 9b). **Re-run 2026-11-07** with every mod of that day, JB-X (every room) among them (the
  same 8 ROMs, hook mask `0x6D7F`, `--jobs 4`): **96 of 96 fights passed**, every probe passed, no watchdog event, at
  most 28 of 46 room slots and 77 of 135 particles; the five fights of `tests/diamond-all.test.ts` passed with it too.

## Testing with the boss gym

Every mod row names its **boss-gym route**. The gym puts Soma in front of a boss with a loadout of that boss's stage,
from a new game or any save, in a second, so a fight can be retried as often as needed.

### Making a test build

* **In the app** (dev build only: `npm run dev`, open the page with `?devrom` to load your ROM without the picker):
  switch on the mods to test and the **Boss gym** (group "Practice", at the bottom of the card). The output is named
  `aosrand_<seed>[_(csqol)]_(ds)-DSTEST.gba`; its spoiler starts the DiamondSoul block with `TEST BUILD (DiamondSoul
  debug features) - not for races`, then the gym's lines: the controls, every target with its room and position, the
  loadouts and the test HP. Since 2026-10-23 a production build offers the gym too (practice): the same test build
  without the emulator mailbox, and production links read the gym's record of `dsdbg` (only that).
* **From the command line** (the same TypeScript code through Vite's loader; ROMs go to the directory you name, keep
  it outside the project):

```
export PATH="$PWD/.tools/node:$PATH"
AOS_ROM=<clean ROM> node tools/emu/scripts/gym-roms.mjs --out <dir> [--build vanilla] [--build cs2026] [--build <preset id>]
     [--seed N] [--auto <target>] [--loadout stage|early|mid|late|weak] [--god] [--mods chaosDvd,deathSickles,...]
```

  `vanilla` = the clean ROM with DiamondSoul only (the vanilla map); `cs2026` = Fuse CopperSoul2026 + QoL CopperSoul
  through `generateCombined`; any combined preset id works (for example `fuse:DoorAllBosses`). Each ROM gets a `.json`
  next to it with the targets, the spoiler lines and the written ranges.

### In the game: the L+R chord

Hold **L+R** for 30 frames: a menu sound plays and the selected target's name pops up (the enemy name, as Fuse may
have renamed it). While L+R stay held:

| Key | Action | Refused (error sound) when |
|---|---|---|
| Right / Left | next / previous target, its name pops up. Order: Creaking Skull, Manticore, Great Armor, Big Golem, Headhunter, Julius, Death, Legion, Balore, Graham, Chaos (phase 1), Chaos core (phase 2); targets missing from this ROM are skipped | - |
| Down | **go**: boss flags of the target's stage, the loadout, HP/MP refill, a new core epoch (modules drop stale state; the weapon module resyncs), then the game's own teleport | a boss fight runs (`GlobalFlags & 2`), input is forced or an event runs, a door transition or a weapon swing is under way, Soma is dead, Julius mode |
| Up | every entity of the room's boss (same enemy id) with more HP drops to the target's **test HP** | no fight, or no boss entity in the room |
| A | refill HP and MP | - |
| B | every other DiamondSoul hook off (the core's hook-off mask; the speed wrapper stops too), again: on (side-by-side comparison); two different sounds. Hard-mode Death's rate is a fixed ROM change and stays | - |

Start and Select are never used (Start pauses, the QoL and Fuse use Select). Holding L+R also makes Soma backdash and
use his guardian soul; that is accepted in a test build. During a boss intro that freezes the room (for example Big
Golem's), the DiamondSoul hooks do not run, so the chord waits until the intro is over.

**God mode** (parameter, or mailbox): HP and MP are refilled every frame while Soma lives (one hit above max HP still
kills). **Teleport on a new game** (parameter `autoTarget`): a new game (game time below one minute) teleports to the
target once Soma has been controllable for 30 frames after the opening; loading a save never does.

### Targets: found in the final ROM

The engine computes every target from the ROM it patches (after Fuse, the QoL and the palette), because Fuse's boss
shuffle, area randomizer and door randomizer rewrite door records (`findGymTargets` in `mods/gym.ts`):

1. **Boss room**: the room whose entity list holds the boss with var A != 0 (the core's rule; Fuse's common-enemy
   copies have var A 0). Chaos: var B 0 = phase 1 (11:20), var B 1 = the core (11:22).
2. **Antechamber**: a room with a door record into the boss room and a **boss door** (special object 2, var A 0) that
   guards that record (same cell row; at the record's edge, or inside the record's cell for a door in the middle of a
   room such as the throne-room door in 9:1). A door whose var B is the boss's flag bit (`door`) beats one of another
   boss (`door-any`). Fuse's boss shuffle rewrites the door's var B with the records (checked on CopperSoul2026 outputs).
3. Soma stands **40 px from that door, on the side away from the record's cell**, at the door's y. Closer than 28 px,
   the door takes him for someone who came in through it and stays locked (`BossDoorCreate` `0x0804E03C`).
4. Without such an antechamber (Julius; most bosses under Fuse's door randomizer): **inside** the boss room, 40 px from
   its own boss door (var A 1) on the boss's floor (`inside`); then a plain door record (`record`).
5. **Chaos** has no doors: the game's own warp positions (11:20 at (120,111), the hand-over to 11:22 at (80,160)).
6. **Camera**: the teleport (`TeleportPlayer`'s fields at `0x020003F8`, then the call the game's warps make,
   `0x08011AD0`) takes the room, a **camera** position and Soma's **screen** position. The gym uses a camera the game
   itself uses for that room (the destination camera of a door record into it that shows the spot), otherwise the
   cell grid, and places Soma 48 px above the door's y so he lands on the floor. Seen in the emulator: Fuse's
   telestart recipe (camera = Soma's position, screen 0) works in some rooms but leaves the boss door off its collision
   in others (Soma cannot pass it), puts Soma inside a wall, or starts a room transition that never ends.

Targets on the vanilla map (the spoiler prints them for every ROM):

| Target | Boss room | Soma in | Position | Rule |
|---|---|---|---|---|
| Creaking Skull | 0:10 | 0:9 | (464,1440) | door |
| Manticore | 1:6 | 1:2 | (720,160) | door |
| Great Armor | 2:15 | 2:16 | (48,416) | door |
| Big Golem | 3:19 | 3:15 | (48,416) | door |
| Headhunter | 4:11 | 4:6 | (192,160) | door (one step up: jump) |
| Julius | 5:6 | 5:6 | (48,160) | inside |
| Death | 6:7 | 6:19 | (48,160) | door |
| Legion | 7:37 | 7:36 | (192,160) | door |
| Balore | 8:1 | 8:5 | (48,672) | door |
| Graham | 9:4 | 9:1 | (544,160) | door (right of the throne-room door) |
| Chaos | 11:20 | 11:20 | (120,111) | warp position |
| Chaos core | 11:22 | 11:22 | (80,160) | hand-over position |

With CopperSoul2026 seed 424242, for example, Great Armor is behind 6:19, Big Golem behind 8:5, Headhunter behind 2:16,
Death behind 3:15, Legion behind 4:6 and Balore behind 7:36.

### Loadouts, boss flags and test HP

The tier is the target's stage (parameter `loadout` = `stage`) or a fixed tier; the mailbox can ask for any.

| Tier | Level | Weapon | Armor | Accessory | Red / blue / yellow soul | Ability souls |
|---|---|---|---|---|---|---|
| early | 3 | Claymore | Leather Plate | none | kept / none / kept | kept |
| mid | 6 | Osafune | Iron Plate | none | Axe Armor / Black Panther / kept | Skeleton Blaze, Malphas |
| late | 7 | Balmung | Silver Plate | none | Valkyrie / Black Panther / kept | Grave Keeper, Skeleton Blaze, Malphas, Kicker Skeleton, Hippogryph |
| weak | 1 | Knife | Casual Clothes | none | none / none / none | none |

* Level: `Init_Player_Stats`, the experience of the level (vanilla curve: 204 for Lv 3, 1092 for Lv 6, 1624 for Lv 7),
  then the game's `Player_Level_Up` until it gains nothing, so Fuse's `levelexp` applies: with `BossLevels6`
  (CopperSoul) the level follows the boss flags set before (early 1, mid 3, late 7).
* Gear: owned count at least 1, then `EquipInitialItems`. Souls: owned count at least 1 and equipped (soul id = index
  in the soul tables; checked in the pause menu: Valkyrie, Black Panther). Ability souls: owned, and exactly the
  listed ones active. "kept" leaves what Soma has (a new game: the opening's soul, Fuse's starting soul and backdash).
* Boss flags: the gym's bosses are set for every earlier stage and cleared otherwise (early none, mid `0x9C00`, late
  `0x9C72` = every pre-Graham boss, so the QoL "all bosses" door to Graham opens); the Chaos targets also have Graham
  and Julius beaten; the target's own flag is always cleared. Other bits (Minotaur ...) are kept.
* Test HP (Up / mailbox `bossHp 0`): 50, Julius = the Second Julius threshold + 50 and the Chaos core = the desperation
  threshold + 50 when those mods are on in the same build.
* **Graham: press Up again after each form change.** Up sets his core and his first form (`0x080D42A9`) to the test
  HP, but when the first form is beaten it starts its fireball phase (state `0xE0`) with about 1100-1500 HP again;
  press Up once more there, and once more when his second form appears. The emulator scripts re-send it every 300
  frames while any part has more than the test HP (`weaponPerKill-smoke.mjs`, `probe-testhp.mjs --resend 50`).

The loadout table lives in `mods/gym.ts` (`GYM_LOADOUTS`); changing a piece of gear there needs no assembly.

### Mailbox and RAM (for the emulator scripts)

RAM `0x0203F0F0`: u8 command, u8 arg0, u16 arg1, u32 arg2. Write the arguments first and the command byte last; the
gym runs it on the next in-game frame, writes the result block and **clears the command byte** (the harness reports
`consumed`). Every command is consumed; a refusal is a result code, not a pending command.

| Cmd | Name | Arguments | Effect |
|---|---|---|---|
| 1 | `gym` | arg0 target (order above, 0-11), arg1 tier (0 early, 1 mid, 2 late, 3 weak, 4 the target's stage, 0xFF the build's setting) | go, like Down |
| 2 | `bossHp` | arg1 HP (0 = the test HP) | like Up |
| 3 | `toggle` | arg0 0 = every other hook, 1-15 = that hook | the core's hook-off mask `0x0203F024` (bit i = hook i skipped; bit 0, the gym, never) |
| 4 | `dvdSpeed` | arg2 16.16 px/frame | stored at `0x0203F0A0` for the Spiral DVD module (0 = its own setting) |
| 5 | `fakeKill` | - | counter at `0x0203F0A4` for the weapon-per-kill module |
| 6 | `god` | arg0 0/1 | god mode |
| 7 | `refill` | - | HP/MP |
| 8 | `bossFlags` | arg1 BossFlags | written as is, then a new epoch |
| 9 | `warp` | arg0 target | teleport only (no flags, no loadout) |

Result block `0x0203F0F8`: u8 command, u8 result, u16 count of commands consumed, u32 frame. Results: 0 ok, 1 boss
fight running, 2 busy (input forced, event, door, weapon swing; try again), 3 Soma dead, 4 Julius mode, 5 no such
target, 6 no fight, 7 no boss entity, 8 bad argument, 9 unknown command.

Gym RAM (`0x0203F080`): `+0x03` selected target, `+0x04` god mode, `+0x05` auto teleport pending, `+0x06` last
result, `+0x07` last action (1 chord go, 2 auto go, 3 mailbox go, 4 boss HP, 5 refill, 6 toggle), `+0x0C` u16
teleports, `+0x0E` last target, `+0x0F` last tier, `+0x14` level-up calls that gained, `+0x15` entities changed by the
last boss-HP action, `+0x16` hooks-off flag, `+0x20` dvdSpeed, `+0x24` fakeKill, `+0x60`-`+0x6F` **one status byte per
hook index**, which any module may write for the harness (index 0 = the gym's last mailbox result), `+0x70` mailbox.
`tools/emu/run.mjs` (`DS_MAILBOX_COMMANDS`) and `tests/diamond-gym.test.ts` keep the numbers in step.

### Emulator scripts (window-free, `tools/emu`)

```
node tools/emu/scripts/gym-matrix.mjs --rom <dir>/gym-cs2026-424242.gba [--targets a,b] [--tier stage] [--json r.json]
node tools/emu/scripts/gym-chord.mjs  --rom <dir>/gym-vanilla.gba [--steps 3]
node tools/emu/scripts/gym-chord.mjs  --rom <dir>/<built with --auto death>.gba --auto death
node tools/emu/scripts/diamond-all-roms.mjs  --out <dir>            # every mod at once (test builds), 8 baselines
node tools/emu/scripts/diamond-all-smoke.mjs --dir <dir> [--fight-frames 1800] [--targets a,b]
```

Per-mod emulator scripts (each builds its ROMs through the project's code first; see docs/EMULATOR-TESTS.md):
`roomEffects-roms.mjs` / `roomEffects-matrix.mjs` (windy, bouncy, Hard-mode Death), `chaosDvd-roms.mjs` /
`chaosDvd-smoke.mjs` / `chaosDesperation-smoke.mjs`, `swarms-roms.mjs` / `swarms-smoke.mjs`, `enemySpeed-roms.mjs` /
`enemySpeed-smoke.mjs tiers|bosses|graham|names|depth|all`, `enemySpeed-shared-smoke.mjs records|mobs|popups|bosses|ruleset|all` (ROMs: `enemySpeed-roms.mjs --set shared` / `--set ruleset`; the four boss types that are also common enemies: their common enemies, their boss fights through the gym, and with swarm + windy / bouncy in the DiamondSoul ruleset), `kaizoGraham-roms.mjs` / `kaizoGraham-smoke.mjs graham|final|sdk|all` (Kaizo Graham; `final` = its final-form speed), `weaponPerKill-roms.mjs` / `weaponPerKill-smoke.mjs`,
`juliusTwin-roms.mjs` / `juliusTwin-smoke.mjs` / `juliusTwin-gfx.mjs`, `doubleHeadhunter-roms.mjs` / `doubleHeadhunter-smoke.mjs`, `headhunterForms-roms.mjs` / `headhunterForms-smoke.mjs`,
`doubleBalore-roms.mjs` / `doubleBalore-smoke.mjs`, `doubleBaloreTogether-roms.mjs` / `doubleBaloreTogether-smoke.mjs`,
`deathPhase2-roms.mjs` / `deathPhase2-smoke.mjs` / `deathPhase2-gfx.mjs` (Death phase 2: double / +25% speed; the
graphics check of the double: page multiplexer off / on) (all in
`tools/emu/scripts/`; `npm run emu:*` names them).

* `gym-matrix.mjs`: one new game, saved; then per target: load, god mode, mailbox `gym`, wait for the room and for
  control, record room / position / level / gear / boss flags, walk through the boss door (jumping where the door
  stands one step up), wait for the fight bit **and** a live boss entity (advancing dialogue, nudging Soma in), run 300
  frames (`--fight-frames`; `--fight-chunk` with a sample callback for scripts such as diamond-all-smoke), mailbox
  `bossHp 0`, screenshot arrival and fight. Any watchdog failure (crash, hang, reset) fails the target.
* `gym-chord.mjs`: the pad controls (arm, step, refill, B twice, Up refused outside a fight, Down, walk in, Up in the
  fight sets the test HP, Down refused in a fight), or with `--auto` the auto teleport.

**Results (2026-10-18, mGBA 0.10.5, no window):** `gym-matrix` passed **every target of four ROMs (48 of 48)**: the
vanilla map, CopperSoul2026 + QoL seeds 424242 and 777 (area randomizer + dead-end boss shuffle), and Fuse
`DoorAllBosses` seed 9999 (door randomizer: seven bosses `inside`, Headhunter and Legion by door record, Graham's door). Teleport,
loadout, boss flags, the boss door, the fight start (Graham after his dialogue, 924 frames), the boss entity and the
test HP all checked; no watchdog event; at most 21 of 46 room slots and 76 of 135 particles. `gym-chord` passed every
check, and the auto teleport (Death, CopperSoul2026 seed 777) too. `tests/diamond-gym.test.ts` repeats three targets
and the chord whenever the runner and `AOS_ROM` exist. **2026-10-19**: `gym-chord` passes on the all-mods ROM (B now
switches the hooks: mask `0xFFFE`, then 0), and every target of the seven all-mods ROMs reached its fight (see "All mods
at once").

### Known gaps

* B (and mailbox `toggle`) switch the frame hooks and the speed wrapper; Hard-mode Death's sickle rate and the
  Double Headhunter / desperation-snake / Double Balore (stacked) call sites are fixed ROM changes (the Balore
  palette guards act only with two Balores in the room; his phase-2 capacity rules only while the copy's fight runs) (the gate and the heap call do nothing without
  their hooks' state, so a toggled-off build plays like vanilla there). The core's global kill switch is not used for
  B: it stops the gym's own hook too, so nothing could switch it back on.
* Graham's kill needs the test HP re-sent after his first form heals (see "Loadouts, boss flags and test HP");
  `weaponPerKill-smoke.mjs` (plan `graham:gym-good`) and `enemySpeed-smoke.mjs graham` do that.
* Story events were not traced: Graham's throne room and Julius's room start their dialogue as in the game; Julius is
  reached from inside his room (no outside boss door in the data). Chaos phase 1 starts on arrival.
* The loadout tiers are fixed in `mods/gym.ts`; the card offers the tier, not each piece of gear.
* Not tested: a soft reset during a gym jump, a gym jump from a save made in Julius mode (refused), hard mode.

### Recording results

1. Pass criteria per mod and boss (design section 3, "Common to every boss mod"): at least one win in five attempts
   with the reference loadout; no unavoidable damage over max HP; no softlock (boss spawns, orb and soul appear, doors
   open); no crash or lasting slowdown.
2. Write one line per attempt into `docs/re/diamond/tests/<mod>.csv` (columns and an example in
   `docs/re/diamond/tests/README.md`). `tools/re/diamond/emu/ds-boss-test.lua` (mGBA GUI scripting) is meant to log
   those lines for you, but it is **untested**: it has never been run in mGBA (its addresses match `tools/emu/run.mjs`,
   nothing more is checked). Until it has been, fill the CSV by hand.
3. **Status**: `src/core/diamond/test-status.json` holds, per mod, `implemented`, `status` (`untested` ->
   `emulator-smoke` when the headless emulator smoke test passes -> `human-tested`, set only by the user) and a free
   `note`. The badge in the card reads it.

A test build is never valid for a race: the link carries the gym in its own key `dsdbg`, the ROM's name ends in
`-DSTEST`, its header has the test flag and its spoiler says "TEST BUILD - not for races". Production pages offer the
gym for practice (since 2026-10-23) and read only the gym's record of `dsdbg`; the other test options stay dev-only.

## Links

| Key | Value | Meaning |
|---|---|---|
| `ds` | `1` | master switch (as before: a `ds=1` link without `dso` gives the unchanged ROM) |
| `dso` | QoL byte codec (`0` + base64url or `1` + run-length) of the binary settings below | every non-test mod that is on or has a changed parameter, and the marker choice |
| `dsdbg` | same format | the test-only mods (the gym); dev builds read all of it, production builds the gym alone (practice, since 2026-10-23) |

Binary layout: byte 0 = layout version (`DSO_VERSION` = 1), byte 1 = flags (bit 0: markers not recomputed), then one
record per mod: mod code (1 byte, stable per mod), payload length (varint), payload = flags (bit 0: on) and every
parameter in registry order (bool 1 byte, int zigzag varint, choice 1 byte index, multi varint bitmask, per-boss map
1 byte per boss). Unknown mods are skipped and missing trailing parameters take their defaults, so parameters can be
appended without breaking old links; an unknown layout version or an unreadable value warns and leaves the mods
off. A changed default does not change an old link either (a record carries every parameter); when the second Julius
got its share, the share became an appended `mode` value (`twinShare`), so an older link's `twin` keeps its fixed HP, and when the default went back to `twin` (2026-10-20) a 2026-10-19 link with the mod on keeps its `twinShare`. None of these keys collides with Fuse's 42 keys or the QoL's 7 (`tests/diamond-framework.test.ts`). The link
version is `dv=10` (`DS_LINK_VERSION`): 2 since the mods write their effects, 3 since 2026-10-20, when the same
`dso` started to give a different ROM for ruleset mods (the speed roll's new tiers, Kaizo Graham's final-form speed,
the second Julius's graphics fix), 4 since the second play-test of 2026-10-20 (the arena effects' "Windy" / "Bouncy"
text label, an appended parameter an older link takes on), 5 since 2026-10-21 (the enemy speed roll also applies to four bosses in their fight; no parameter changed), 6 since 2026-10-22 (the speed roll's faster types at 125-150 % instead of 115-125 %, the `allplus` test profile at 150 %; the second Julius never casts Grand Cross and does not join while Julius's own Grand Cross runs or is due; no parameter changed), 7 since 2026-10-23, the first public release (the speed module's fast path: the same speeds, different code bytes; the credit lines of the speed roll, Spiral DVD Chaos and Kaizo Graham in the ROM; no parameter changed), 8 since 2026-10-24 (the weapon module's second consumer, the armor per kill: other code bytes whenever the weapon is on; the weapon's `order` by boss by default, while a `dv=7` link with the weapon on keeps its explicit by kill number; the DiamondSoul ruleset with the armor), 9 since 2026-11-06 (Zombie swarms: the swarm module's fifth kind record, and "Random kind" rolls one of five; the kind is appended, so a `dv=8` link decodes to the same settings), 10 since 2026-11-07 (the speed wrapper's stack rule, the fix for a reboot seen live on the site owner's stream: other code bytes whenever the enemy speed roll or Kaizo Graham is on, the same speeds; no parameter changed, so a `dv=9` link decodes to the same settings). The new switches Curse damage, Curse of Scimitar and JB-X (link codes 28, 29 and 30; modules of their own, off unless a link turns them on) needed no bump. A `dv=1` to `dv=9` link without `dso` / `dsdbg` still gives the same ROM and
gets no version warning (`DS_LINK_COMPATIBLE`); one with DiamondSoul settings warns that the ROM may differ. Before
the layer's first public release (2026-10-23) `dv` was not bumped when only an experimental mod's ROM code
changed (since then it is): a `dso` link made with an earlier development build of, for example, Double
Balore (stacked) gives today's version of that mod without a warning (docs/SHARE-LINKS.md, `dv`). A retired mod or
parameter in a link (Double Balore (second round); Double Balore's placement and mirror, 2026-10-20; the seven
switches retired on 2026-10-22) is read as off / its default, with a warning that the link was made before that change
(registry `retired`). The restructure of 2026-10-22 needed no `dv` bump for that: the record of a retired switch is
still read (and dropped), and a retired owner of a shared module (Windy / bouncy arenas, Boss swarms) also warns when
the link kept it off but changed one of its shared settings, which used to change the ROM. Old Creaking Skull and
Manticore settings are not carried over into their new challenges (the warning says so).

## Output

* **File name**: `_(ds)` before the extension when DiamondSoul wrote anything, and `-DSTEST` after it for a test build:
  `aosrand_<seed>_(csqol)_(ds).gba`.
* **Spoiler**: `DiamondSoul layer: applied` (or `on, nothing written (no mod is switched on)` / `on, nothing written (no
  implemented mod is switched on)` / `off`; master switch on with no mod is the normal state right after switching
  it on, so it gives no warning), a `DiamondSoul settings:` line
  with the mods that are on and their changed parameters, then the DiamondSoul block written by the engine
  (`DiamondSoul: applied (layout 1, settings hash XXXXXXXX)`, one or more lines per mod with every patch-time roll,
  `Not in effect: ...` notes), the marker line, and in the Credits section the credit of every mod applied (since
  2026-10-23 without a line for the DiamondSoul list, at the site owner's request). Enemy names in the speed lines are readable: Fuse's element glyphs by name (`R-[Thunder]`); a test
  build adds each glyph's code. (Before 2026-10-20 the speed tag could be an arrow glyph, shown there as ↑ / ↓; no build
  writes one any more.)
* **Production runs** (`diamondTest: false`, every production page) read the settings like the production link
  parser: test-only choices and parameters go back to their normal values (with a warning), so a stale or hand-made
  test value never reaches a race ROM; the output is a test build only with the boss gym on (practice: `-DSTEST`,
  without the emulator mailbox).
* **In the ROM**: a header at `0x087B0000` (`DSOUL`, layout version, flags: bit 0 test build, bit 1 marker recompute
  requested; the applied mods as a bitfield of their codes; the settings hash; a pointer to the credit text at
  `0x087BC000`; the hook-table address; the RAM base).
* **Settings hash** (header `+0x0C`, spoiler): FNV-1a over what the engine applied (`appliedDiamondBytes` in
  `src/core/diamond/codec.ts`): the link format version (`DSO_VERSION`), the marker flag, and per mod in registry order its code, whether
  it was applied and its parameters: every parameter of an applied mod; of the owner of a shared module that is in
  use but itself off, only its module-wide parameters (`moduleWide` in the registry: the "Shared:" settings of the
  arena effects and swarms, the speed module's lag guard), because only those reach the ROM. Parameters of a mod that
  is off, and test records a production run ignores, never count: two runs with the same effect get the same header
  and the same naming-screen markers. (The share link still carries them; `diamondSettingsHash` hashes the whole link.)
* **Credit text** (`0x087BC000`, 1 KiB, NUL-terminated): `DiamondSoul. <who>: <what>. ...`, every credit of the
  applied mods, those for code derived from third-party work without a licence (Xanthus's room effects) first. It is
  never cut: a text that does not fit is refused (`CREDITS_TOO_LONG`), and a test checks that every credit the
  registry can name fits at once (about 720 of 1024 bytes).

## Naming-screen markers

Fuse draws twelve marker icons on the name-entry screen at positions computed from a checksum of its output
(ChecksumDisplay). When DiamondSoul changed the ROM, the pipeline **recomputes them over the final ROM**
(`src/core/diamond/markers.ts`, a port of the verified re-implementation in `tools/re/combo-oracle.js`): two players
with different DiamondSoul settings then see different markers, and the markers also cover everything else that ran
after Fuse (the QoL patch with Fuse first). With DiamondSoul off, or on with nothing written, the markers stay exactly
Fuse's (byte-identical output).

**The palette mod never changes the markers.** The palette merge already leaves Fuse's markers alone (it runs after
Fuse computed them), so the recompute keeps it that way: every color the merge took from the palette mod, and that no
later stage overwrote, is hashed with the value it had before the merge. The same DiamondSoul settings with and
without the palette therefore give the same markers (checked on the real ROM in both orders); a different gameplay
setting gives different markers. The recompute hashes the ChecksumDisplay table, code and hook ranges with the input
ROM's bytes, as Fuse does: on Fuse's own output it reproduces Fuse's table exactly. The theoretical exception, a later
stage writing exactly the mod's color value over a merged color, would count as cosmetic; no such write exists in the
QoL patch.

The switch "Naming-screen markers show the DiamondSoul settings" turns the recompute off (the markers then stay as the
randomizer and, with QoL first, the QoL patch left them).

## How it works

### Pipeline

```
qol-then-fuse:  clean ROM -> QoL -> Fuse -> [palette merge] -> DiamondSoul -> [marker recompute] -> output   (default)
fuse-then-qol:  clean ROM -> Fuse -> [palette merge] -> QoL -> DiamondSoul -> [marker recompute] -> output
```

The DiamondSoul layer is the same in both orders (it runs last on the finished ROM); `tests/diamond-pipeline.test.ts`
checks both orders against the originals' golden SHA-1s with DiamondSoul off, and the mods' own tests run on outputs of
both orders.

`generateCombined` (`src/core/pipeline.ts`) refuses DiamondSoul mods together with relink objects
(`DIAMOND_WITH_RELINK`), turns a pre-check failure into `DIAMOND_PRECHECK`, loads `src/engines/diamond` lazily when a
mod is on and no layer was injected, records the palette merge for the marker recompute, and runs the recompute when
the layer wrote anything. `GenerateCombinedOptions.diamondTest` = false makes it ignore test-only mods.

### Engine (`src/engines/diamond`)

`apply(rom, settings, ctx)` (synchronous, deterministic, environment-agnostic):

1. normalizes the settings and picks the mods to apply: on, implemented, and test-only ones only when `ctx.test` is
   not false. Mods that are on but not implemented give a warning and write nothing;
2. checks the input: the DiamondSoul block `0x087B0000`-`0x087CFFFF` is empty, the frame-hook literal is still the
   vanilla one, and, at the moment a mod writes a vanilla site, the site holds its EXPECT bytes (assembled from
   mnemonics; an IPS patch or another tool that changed it stops generation with the site and the mod named);
   trampolines must equal the clean ROM when it is known, and otherwise (an input that is not the clean USA ROM)
   match the CRC32 of the clean bytes recorded in layout.json (`vanillaCrc32`, a checksum, not ROM bytes);
3. writes the core and every needed module's slot templates (holes filled), the hook-table entries and the core
   options;
4. runs each mod's `apply` (registry order) with its own seeded RNG stream;
5. writes the header and the credit text.

Every write goes through a writer that refuses anything outside the layout ranges of the writing mod's modules
(`WRITE_OUTSIDE_ALLOCATION`), a vanilla site without EXPECT (`NO_EXPECT`), and two mods writing different bytes to one
site (`WRITE_CONFLICT`). The result lists every written range with its owner.

**RNG.** `dsRng(tag, seed)`: FNV-1a 32 of `"DiamondSoul/<tag>/<seed>"`, then mulberry32; `int(n) = floor(u32 * n /
2^32)`. A mod's stream is `<mod id>` or `<mod id>/<sub>`, so switching one mod never changes another mod's rolls, and
Fuse's `java.util.Random` is never touched.

### Runtime core (`src-asm/diamond/core/core.asm`)

Written whenever an applied mod has a frame hook or calls into the core.

* **Frame dispatcher**: the HP-display entity's update literal `0x08043104` points to `ds_dispatch` (the per-frame
  hook technique of Xanthus's XanHooks; the code is ours). It calls the vanilla `HPDisplayUpdate` first, then the
  housekeeping, then the 16-entry hook table in index order, only in game (GameState 4, MenuState 1) and while the
  debug kill switch is off; a hook whose bit is set in the debug **hook-off mask** (u16 at `0x0203F024`, written by
  the gym's B / mailbox `toggle`) is skipped and stays out of the hook mask `0x0203F00A` (the hooks called in the last
  dispatch). It does not run while the game is paused or freezes entities (hit-stop, soul-get box, boss-intro freeze).
* **Housekeeping**: at power-on (magic `DSOL` missing) the 2 KiB DiamondSoul RAM is cleared, the canary written and
  the private PRNG seeded; the **epoch** byte is bumped on a soft reset, a call gap of 120 frames or more, or GameTime
  going back (a save loaded); counters for the RAM watch. A call gap also follows the pause menu (2 s or more), a
  soul-get or level-up box and a long intro freeze, so a new epoch is not always a reload: modules keep state that is
  still valid (the swarm keeps its spawner, the DVD core its direction, the weapon module waits; the boss context
  rescans, so warm-ups run again).
* **Input-lock stamp**: an 8-byte stub at `SetInputOverride` `0x080009A0` records the frame of every forced-input
  call (cutscenes, door walk-ins) and continues the vanilla routine.
* **Boss context** at `0x0203F040`: the room's boss (scanned when the room entity list or the epoch changes) and per
  frame the gates `fight`, `defeated`, `event`, `forced`, `alive`, `julius`, `bossRoom`, `eligible`, plus
  `armedFrames` (consecutive eligible frames), frames in the room and the game's current-boss pointer.
* **Exports** for modules: `ds_call_r0`..`ds_call_r3` (veneers: vanilla code is out of BL range), `ds_spawn` (a
  `Load_Entity` record in DiamondSoul RAM; returns the entity or 0), `ds_prng`, `ds_scan_room`, `ds_hook_table`,
  `ds_core_opts`, `ds_boss_table`, `ds_dispatch`, `ds_input_stamp`.

### Allocation map (`src/engines/diamond/layout.json`)

Fixed slots, so no address depends on which mods are on. Checked against every Fuse write range (136 traced
configurations) and every QoL write (30 variants) by `tests/diamond-templates.test.ts`.

| ROM | Size | Module |
|---|---|---|
| `0x087B0000` | 0x100 | header (engine) |
| `0x087B0100` | 0xF00 | core |
| `0x087B1000` | 0x1000 | roomEffects (Xanthus-derived; vendor-gated) |
| `0x087B2000` | 0x800 | chaosDvd |
| `0x087B2800` | 0x800 | chaosDesperation |
| `0x087B3000` | 0x1000 | swarms |
| `0x087B4000` | 0x1000 | enemySpeed (also Kaizo Graham's final form; the retired Graham +Speed) |
| `0x087B5000` | 0x1000 | weaponPerKill (and its second consumer, armorPerKill: `ak_opts` at `0x087B5060`) |
| `0x087B6000` | 0x800 | doubleHeadhunter |
| `0x087B6800` | 0x800 | doubleBalore (second round; retired, never written) |
| `0x087B7000` | 0x1000 | juliusTwin |
| `0x087B8000` | 0x1000 | gym (test builds) |
| `0x087B9000` | 0x100 | unused (the first credit slot; too small, moved to `0x087BC000`) |
| `0x087B9100` | 0x2F00 | enemySpeed strings (tagged enemy names) |
| `0x087BC000` | 0x400 | credit text (engine; header pointer) |
| `0x087BC400` | 0x100 | curseDamage |
| `0x087BC500` | 0x100 | scimitarCurse |
| `0x087BC600` | 0x800 | jbx (JB-X: code, `jbx_opts` and his name string) |
| `0x087BCE00` | 0x200 | reserve |
| `0x087BD000` | 0x2000 | doubleBaloreTogether (Double Balore (stacked); 0x1800 until the own fist seeds of 2026-10-20) |
| `0x087BF000` | 0x1000 | headhunterForms (Headhunter: all forms at once; 0x600 until its graphics fix of 2026-11-07) |
| `0x087C0000` | 0x6000 | reserve |
| `0x087C6000` | 0x2000 | deathPhase2 (Death phase 2: sickles; the retired double / +25% speed; the sickle tiles at `0x087C7000`) |
| `0x087C7000` | 0x1000 | reserve |
| `0x087C8000` | 0x4000 | kaizoGraham (fusecv's objects, linked by the relink adapter; veneers, thunks) |
| `0x087CC000` | 0x3000 | reserve |
| `0x087CF000` | 0x200 | roomEffectsLabel (the arena effects' "Windy" / "Bouncy" label; ours, written with roomEffects) |
| `0x087CF200` | 0xE00 | reserve |

| RAM | Size | Owner |
|---|---|---|
| `0x0203F000` | 0x40 | core state (magic, epoch, kill switch, stamps, PRNG, counters) |
| `0x0203F040` | 0x40 | boss context |
| `0x0203F080` | 0x80 | gym (mailbox at `0x0203F0F0`) |
| `0x0203F100` | 0x40 (+0xC0 reserve) | roomEffects |
| `0x0203F200` / `0x0203F220` | 0x20 / 0x20 | chaosDvd / chaosDesperation |
| `0x0203F240` | 0x20 | swarms |
| `0x0203F260` / `0x0203F270` | 0x10 / 0x10 | doubleHeadhunter / doubleBalore |
| `0x0203F280` | 0x20 | juliusTwin |
| `0x0203F2D0` | 0x10 | juliusTwin (page multiplexer; byte +7 is a harness switch for the emulator's before/after runs) |
| `0x0203F2E0` | 0x10 | scimitarCurse |
| `0x0203F2F0` | 0x10 | headhunterForms |
| `0x0203F6E0` | 0x20 | headhunterForms (the unit multiplexer; byte +7 is a harness switch for the emulator's before/after runs) |
| `0x0203F2A0` | 0x30 | spawn records, uids 0x3C (second Balore of Double Balore (stacked); the retired second round used it too), 0x3D (Julius twin; the lizard of headhunterForms), 0x3E (double copy; the hag of headhunterForms), 0x3F (swarm) |
| `0x0203F300` | 0x3C | enemySpeed |
| `0x0203F340` | 0x28 | weaponPerKill (the weapon consumer and the state both consumers share) |
| `0x0203F380` | 0x40 | doubleBaloreTogether |
| `0x0203F3C0` | 0x20 | doubleBaloreTogether (the OBJ line budget) |
| `0x0203F3E0` | 0x20 | doubleBaloreTogether (the copy's fist stream, the joint turn, fist merges) |
| `0x0203F400` | 0x2D4 | chaosDesperation v2 block (Double Chaos only) |
| `0x0203F700` | 0x40 | deathPhase2 |
| `0x0203F740` | 0x28 | weaponPerKill: the armor consumer (armorPerKill, since 2026-10-24) |
| `0x0203F770` | 0x20 | jbx |
| `0x0203F7E0` | 0x10 | roomEffectsLabel |
| `0x0203F7F0` | 0x10 | canary |

Hook table indices: 0 gym, 1 roomEffects, 2 swarms, 3 doubleHeadhunter, 4 juliusTwin, 5 chaosDvd, 6 weaponPerKill,
7 enemySpeed, 8 chaosDesperation, 9 doubleBalore, 10 doubleBaloreTogether, 11 scimitarCurse, 12 jbx (its hook-off bit
only: no frame hook), 13 deathPhase2, 14 roomEffectsLabel (after roomEffects, whose RAM it reads in the same frame);
15 free.

Saved vanilla RAM (layout.json `savedRam`, the one exception to "DiamondSoul RAM is never saved"; checked by
`tools/re/diamond/ds-alloc-check.mjs`): JB-X's 344 kill bits in 43 explored-map "visited" bytes of map cells no room
covers (`0x020001F7` + 8 * row for rows 0-38, `0x02000315`, `0x02000316`, `0x0200031D`, `0x0200031E`), outside the
QoL Doppelganger's `0x0200032D`-`0x02000333`.

Vanilla sites (with their owner): `0x08043104` frame hook and `0x080009A0` stamp stub (core); `0x0800F71C`, the
8-byte room-load stub at the end of `LoadRoomEntities`, and only with his own stats the 8-byte stubs `0x0806B7F4`
(`CalcDamageToEnemy`'s enemy record) and `0x080D00B4` (Julius's Grand Cross line) and the string pointer `0x08508574`
(string 0x68F) (jbx, no trampoline); `0x080BE92E`,
`0x080BE93C` (deathSickles); `0x0809F3BE`, `0x0809CE0C`, `0x0809CEC0` (legionCorpses); `0x0806B93A`, trampoline
`0x08107550` (curseDamage); the Zombies' two `GroundEntity` calls `0x0807AC20`, `0x0807ACB2`, trampoline `0x08107548`
(swarms, only with a Zombie swarm); `0x08000B96`, glyphs `0x08509CF4`, widths `0x080E308D`, trampoline `0x081075B8`
(enemySpeed; the per-copy name call `0x0806BAA6`, trampoline `0x08107558` and string-table entries 0x781-0x784 of the
third play test are retired and free again); `0x080D6EFA`, `0x080D730A`, trampolines `0x081075A0`, `0x081075A8` (doubleHeadhunter, and headhunterForms: never both);
`0x08081FD8`, `0x08083AE2`, `0x0803EFE2` (FUN_0803EEFC's whole-page load), trampolines `0x08107530`, `0x08107538`, `0x08107540` (headhunterForms); `0x080A57F4`,
trampoline `0x081075B0` (chaosDesperation v2); 8-byte redirect stubs at `0x080D42A8`, `0x080D4860`, `0x080D50E0`,
`0x080D52A8`, `0x080D5454` (kaizoGraham); BLs at Balore's five `LoadPalette` calls `0x080B4600`, `0x080B4D22`,
`0x080B511A`, `0x080B524C`, `0x080B5482` (trampoline `0x08107580`) and his four palette fades `0x080B4764`,
`0x080B4EC8`, `0x080B575A`, `0x080B5BB0` (16-byte trampoline `0x08107588`, through r12), his four phase-2
`GetRoomEntitySlot` calls `0x080B587C`, `0x080B589E`, `0x080B58FE`, `0x080B552C` (trampoline `0x08107598`), the floor
flame's two `Particle_Create` calls `0x080B5344`, `0x080B53A6`, a fist slam's dust call `0x080B49BC` and a fist's
wind-up roll `0x080B47DA` (16-byte trampoline `0x08107568`, through r12) and the eye
beam's hum stop `0x080B55EA` (trampoline `0x08107578`) and the game loop's `Sprite_Update` call `0x08000250` (trampoline `0x08107560`: the OBJ line budget) (doubleBaloreTogether); the string-table entries `0x0850894C`-`0x08508957` (ids 0x785-0x787, the last three French strings, which the USA build never selects; their vanilla words are checked before they are written) (roomEffectsLabel). Intentional overwrites: the EN enemy-name pointers
`0x085074AC`-`0x0850766F` (enemySpeed), the marker table `0x08701400`-`0x0870142F` (marker recompute), one aligned word
in the QoL code pool `0x08113DF0`+ (the weapon and armor mirror: one owner, the weapon mod when it is on with its mirror).

### Relink adapter (`src/engines/diamond/relinkAdapter`)

Links relink objects (the `.o` / `.tar` patches of Fuse's "Relink Obj/Tar" view, docs/RELINK.md, docs/re/fuse-patches.md
section 6) at **fixed addresses**, the way Fuse's own AppendLink links its built-in objects, so nothing moves: DiamondSoul
runs on a finished ROM that Fuse, the QoL patch and the palette mod already wrote at fixed addresses (a real relink
would move all of it and only works on a vanilla ROM). Kaizo Graham uses it; any mod can.

`linkFixed(objects, { region, rom, sites?, defaultStub?, references?, scanWindow? })` (`link.ts`), objects loaded like
Fuse's Patches view (`relinkPatchObjects` in `patches.ts`: tar or ELF, members in the original order):

| Relink feature | Here |
|---|---|
| sections | `.text` (exact name) first, then every other non-empty PROGBITS but `.comment`, then symbol lists, thunks and veneers, in `region` (real alignments); `REGION_FULL` when they do not fit |
| `R_ARM_ABS32`, `R_ARM_THM_CALL` | as the original (REL addends); a BL out of range (any vanilla function from DiamondSoul space) goes through a long-call veneer (`push {r0,r1}; ldr r0,=target; str r0,[sp,#4]; pop {r0,pc}`: every register, the flags and lr kept); other types: the original's "Unimplemented relocation type" |
| names | the original's resolution order and errors (globals and weak, symbol lists, the object's locals, vanilla names; "Symbol collision", "Missing symbol", ...); a vanilla name `_thumb_X` / `_rom_X` / `_arm_X` is the vanilla address X, since nothing moved; a BL to `_arm_X` is refused (no BLX on the GBA) |
| `code append` / `data append`, `code insert A` / `data insert A` | placed in the region (an insert only chose a position; a log line says so) |
| `code replace A B` (or `delete A B`) with `_thumb_X` defined for X in [A, B) | a redirect stub at X to the object's function. Assumption: vanilla code enters [A, B) only at such entries. With Fuse's BL/pointer site lists (`references`) a BL or pointer into the range elsewhere is refused (`MID_FUNCTION`); local branches from the code around it (`scanWindow`, 0x800) are always scanned. A reference from an object into the range that nothing provides is the original's "Converter cannot find address" |
| `hook SYM A [B]` | a stub at A to the first hook; hook k calls hook k+1; the last calls the replacement, or a **thunk** that runs the vanilla instructions the stub displaced and jumps back to A + stub size (pc-relative loads and `adr` read a copy of their value, a conditional branch becomes the inverted branch over a long jump, a BL goes through a veneer; an instruction that uses pc, or a BL cut by the stub, is refused: `DISPLACED`; code branching into the displaced bytes: `MID_FUNCTION`) |
| references to a hooked or replaced A | a BL from an object outside the chain goes straight to the first hook (or the replacement); a pointer (`R_ARM_ABS32`, a list entry, a retarget) keeps the vanilla value A, and the stub enters the chain: vanilla code that compares such a pointer (an entity's update function) still recognises it |
| `append redirect ADDR Rn` (AppendLink's) | a stub with register Rn to `_thumb_ADDR` (nothing when that is ADDR itself) |
| `retarget SYM ADDR` | a pointer word: written; a BL site: refused (`UNSUPPORTED`: a BL from vanilla code cannot reach DiamondSoul space) |
| `list create` / `list add` | NULL-terminated lists in the region (the original's order and de-duplication) |
| `shared ID VERSION` | the original's de-duplication and log line; `removable` is a UI flag (ignored) |
| a definition of `_rom_X` / `_arm_X` (vanilla data or ARM code supplied, e.g. `data replace` meant to move every pointer to it) | refused (`UNSUPPORTED`): that needs a relayout |

Stubs (`thumb.ts`): `r0`-`r7` = Fuse's `append redirect` form, 8 bytes (10 at an address = 2 mod 4), the register must be
dead at the entry; `r8`-`r12` Fuse's 16 / 14-byte form; `preserve` (default without `sites`) 12 / 14 bytes, keeps every
register. With `sites` (a mod's layout.json sites) only those addresses may be written, each with its stub form; any
other address is refused (`SITE`), so a different patch file needs a layout update (and its EXPECT instructions)
before it can be linked. Errors are `RelinkAdapterError` (`code`, the object, the command); a mod turns them into
`MOD_PRECHECK`.

Patch files (`patches.ts`): the published files a mod knows by SHA-256 (`KNOWN_RELINK_PATCHES`), the files bundled
from `@vendor/diamond/kaizoGraham/*.tar` (fetched once by the page before the engine runs; `src/app/engines.ts`), and
the player's own copy loaded in the card (checked: tar / ELF parse, a published SHA-256, the version asked for). The
engine reads them synchronously from that store.

**Verified** (`tests/diamond-relinkAdapter.test.ts`, `tests/diamond-relinkAdapter-sdk.test.ts`):

* synthetic objects run on a small Thumb interpreter: every stub form at both alignments (arguments and callee-saved
  registers intact), thunks with a pc-relative load, `adr`, a conditional branch and a BL, a two-hook chain ending in
  the vanilla body, a replacement called from vanilla code through its stub with a veneered call back, a hook on a
  replaced function, lists, retargets, shares, `append redirect`, every refusal;
* the SDK samples (5 tars, 5 single objects, combinations) and Kaizo Graham against the original relinker's output for
  the same objects, both through our byte-identical port (`relink`) and the original page itself
  (`tools/re/relink-oracle.js`): every section's bytes outside relocations equal, every relocation, list entry and
  redirected entry pointing at the same target modulo addresses (`equivalence.ts`), with `preserve` and `r3` stubs;
  the original's error where it fails (sound_play_rotate.o alone);
* in the headless emulator, on a ROM with the CopperSoul QoL patch (kaizoGraham-smoke.mjs `sdk`): a probe hook on the
  sound function `0x080D7910` (its thunk relocates a pc-relative load) counts the calls while the music ids stay
  exactly the QoL-only ROM's; sound_play_rotate.tar (replace + symbol list + shared game_uptime) replaces the title
  song by `music_ids[(uptime >> 12) % 32]` and leaves non-music sounds alone; all five SDK tars together (two hooks,
  the replacement, two list members) run the same.

### Templates (`tools/build-diamond.mjs`)

The browser never assembles. `node tools/build-diamond.mjs` assembles every module of `src-asm/diamond` with armips
v0.11.0 four times (DiamondSoul ROM base moved, RAM base moved, the module's own slot moved), turns every difference
into a relocation hole (`{u32(ds:<module>.<label>[+0xN][|1])}`, `{u32(dsram+0xN)}`, `{bl(<target>)}`) and aborts on
any unexplained one, re-instantiates every template for each build and compares it with armips's bytes, and writes
`src/engines/diamond/templates/<module>.json` (Xanthus-derived modules: `vendor/diamond/<module>.json` plus a stub in
`vendor-stub/diamond/`). `--check` rebuilds in memory and compares (without armips it checks each template's
`sourceSha256` against the sources and says so); `--check-hashes` only does the hash part; `--keep <dir>` writes
binaries, symbols and a disassembly listing for inspection; `--list` lists the modules. armips cannot handle the long
project path, so the build copies the sources into a short temporary directory and removes it afterwards.

## Mod-author contract

A mod is implemented in its own files, so mods can be built in parallel without touching shared files:

| File | What |
|---|---|
| `src/engines/diamond/mods/<modId>.ts` | the `DsModImpl` (one per mod; every mod is implemented) |
| `src-asm/diamond/<module>/module.json` + `*.asm` | the code, if the mod has any (module = its layout entry; several mods may share one) |
| `tests/diamond-<modId>.test.ts` | its tests |

Shared files a mod does **not** edit (ask the integration step): the registry (`src/core/diamond/registry.ts`: add
parameters by appending only), `layout.json` (slots, RAM, sites), `test-status.json` (set `implemented: true` together
with the impl), the core sources.

**Assembly** (`src-asm/diamond/<module>/`):

* `module.json`: `{ "module": "<layout id>", "main": "<file>.asm", "hook": "<frame hook label>" }`. A module with a
  `hook` gets hook-table entry `layout.modules[<id>].hook`, called once per in-game frame with r0 = boss context
  (`DS_RAM_BOSSCTX`, fields `BC_*`/`BCG_*` in `inc/ds_core.inc`) and r1 = core state; preserve r4-r11.
* The sources are fragments: the build already included `inc/ds_vanilla.inc` (vanilla labels), the generated
  `ds_layout.inc` (`DS_SLOT_<MODULE>`, `DS_SLOT_<MODULE>_SIZE`, `DS_RAM_<MODULE>[_<n>]`, `DS_HOOK_<MODULE>`,
  `DS_SITE_<NAME>`, `DS_TRAMP_<NAME>`, `DS_OWNED_<NAME>`, `DS_LAYOUT_VERSION`), `inc/ds_core.inc` and the core exports.
* One `.create OUT_<NAME>, <addr>` per output; `<addr>` is `DS_SLOT_<MODULE>[+n]` (code and option blocks, inside the
  module's slot only, with an `.area DS_SLOT_<MODULE>_SIZE` guard), `DS_SITE_<NAME>` / `DS_TRAMP_<NAME>` /
  `DS_OWNED_<NAME>` of the module, or a number inside them. The build refuses anything else.
* Every vanilla site the module writes needs an `OUT_EXPECT_<NAME>` output at the same address with the **vanilla**
  instructions written as mnemonics (for example `movs r0, 0x7F`). The engine compares them with the ROM before the
  first write to that site. Never copy bytes from the ROM into a source.
* Entering DiamondSoul code from vanilla code (out of BL range): a BL at the module's site to its trampoline,
  written as `.create OUT_<M>_TRAMP, DS_TRAMP_<NAME>` holding `ldr rX, [r15, 0]` / `bx rX` / `.word target | 1` with the
  trampoline's scratch register from `layout.json` (the engine compares the slot with the clean ROM, or with its
  `vanillaCrc32` when the input is not the clean ROM, before writing). A call whose arguments use all of r0-r3 (a BL
  that replaces a vanilla call) gets a 16-byte trampoline through r12 instead: `push {r0}` / `ldr r0, [r15, 8]` /
  `mov r12, r0` / `pop {r0}` / `bx r12` / `.halfword 0` / `.word target | 1` (Double Balore (stacked), scratch
  `r12`). One trampoline may serve several sites when the handler needs nothing site-specific.
* Call vanilla code through a register: `ldr r1, =Func` then `bl ds_call_r1`. Never use the game's RNG
  (`0x02000008`) for DiamondSoul decisions; patch-time rolls belong to the engine, run-time test rolls use `ds_prng`.
* Use only the module's RAM blocks; derive anything that must survive a save from saved data (DiamondSoul RAM is not
  saved); compare the core epoch to drop stale state.
* `src-asm/diamond/_example/` is a complete small module (option block, frame hook, own and core pointers, a
  cross-module BL, a vanilla call, a site with EXPECT); `tests/diamond-templates.test.ts` builds it.
* Then: `node tools/build-diamond.mjs` and commit the generated JSON.

**TypeScript** (`DsModImpl`, `src/engines/diamond/api.ts`): `{ id, implemented, apply(api), applyModule?(api) }`.

* `apply` runs for the mod when it is switched on (registry order).
* `applyModule` exists for the mod that **owns a shared module** (its id equals the module id: `roomEffects`,
  `swarms`, `enemySpeed`). The engine calls it once per run, before every `apply`, whenever any applied mod uses the
  module, even while the owner itself is off; its `api` is the owner's, so `api.params` are the module's shared
  settings and `api.arena()` lists every boss with an effect or swarm and the mod that owns it. Write the module-wide
  configuration there (one row per boss, per-boss rolls from `api.rng('boss/<boss>')`), so the configuration-only
  challenges (Creaking Skull, Manticore, Great Armor, Big Golem; before 2026-10-22 also Legion, Balore and Graham
  +Speed) need no code of their own: their `apply` adds spoiler lines at most. The owner may be retired (Windy /
  bouncy arenas and Boss swarms since 2026-10-22): its `applyModule` still runs, with its parameters at their
  defaults.
* Every parameter that `applyModule` reads while its owner is off must be marked `moduleWide: true` in the registry
  (today: the "Shared:" settings of `roomEffects` and `swarms`, and `enemySpeed.budget`). Only those count for the
  header's settings hash when the owner is off; `tests/diamond-review.test.ts` checks on the real ROM that the other
  parameters of an off owner change no byte.
* A module listed in a mod's `optionalModules` (registry) is needed only while that parameter is not `off` (the
  Great Armor challenge needs the room-effect module only with an arena effect). In a public build without the
  author's permission such an optional third-party module is left out with a warning; a mod whose every needed
  module is such an optional one (a challenge with its swarm off) is not applied at all (a warning, no byte written),
  and a mod that needs the module itself is refused (`NOT_INCLUDED`; since 2026-10-22 none is left: Windy / bouncy
  arenas and the Balore challenge are retired); the card shows such a mod disabled.
* A shared module's owner can name **companion modules** (registry `companionModules`: module -> one of its bool
  parameters): the engine writes such a module wherever the shared module is written (for any mod) while that
  parameter is on, after a public build has left out what it does not include, so a companion never appears without
  its module; the owner's `applyModule` gets it among its modules. The one case: the room-effect module's text label
  `roomEffectsLabel` (our code beside the Xanthus-derived module), switched by Windy / bouncy arenas' `label` (on:
  its owner is retired, so the label is always written with the module).

Both get a `DsModApi`:

| Member | Use |
|---|---|
| `params`, `settings`, `applied`, `ctx` (seed, Fuse and QoL settings, order, clean ROM), `input`, `rom`, `testBuild` | read the normalized parameters, the other mods' settings, the final ROM (Fuse's rolled names, weapon records ...) |
| `arena()` | per boss: the arena effect and swarm in force and which mod owns them (the room-effect and swarm modules use it for the Creaking Skull / Manticore / Great Armor / Big Golem challenges) |
| `rng(sub?)` | the mod's own stream |
| `symbol(module, label)`, `writeAt(module, label, offset, bytes)` | option blocks in the module's slot |
| `writeTemplate(module, key)` | a fixed-site template (for example a BL at a vanilla site); its EXPECT is checked |
| `write`, `writeU8/16/32`, `readU8/16/32` | bytes inside the mod's allocation only |
| `spoiler(line)`, `warn(msg)`, `note(msg)` | spoiler lines (spell out every patch-time roll), warnings, "Not in effect" notes |

The engine writes the module's slot templates, the hook-table entry, the core, the header and the credits itself.
A credit (`DsCredit`) tied to a third-party-derived module (`module` with a `vendor` in layout.json) is named first
in the in-ROM credit text.
Throw `DiamondError` (code `MOD_PRECHECK`) to refuse an input. Gym targets: the registry's `gymTargets`; the gym mod
computes the door positions from the final ROM.

**Linking a Fuse relink patch** (third-party `.o` / `.tar`, like Kaizo Graham): give the module a slot and declare
every vanilla entry the patch hooks or replaces as a site (layout.json) with its vanilla instructions as an EXPECT
output in `src-asm/diamond/<module>/`; add the published file (name, SHA-256) to `KNOWN_RELINK_PATCHES` and its vendor
folder to `vendor/PERMISSIONS.json`; in `apply`, call `linkFixed` with the slot as region and the sites (each with the
stub register that is dead there) and write its `writes` (`mods/kaizoGraham.ts`). Section "Relink adapter".

**Done means**: `implemented: true` in the impl and in `test-status.json`, the spoiler lists the rolls, a
`tests/diamond-<modId>.test.ts` checks the written bytes on the real ROM (with `AOS_ROM`) and that nothing outside
the module's ranges changed, `node tools/build-diamond.mjs --check` passes, and the status stays `untested` until the
emulator smoke test (then `emulator-smoke`) and the user (then `human-tested`). Such a file creates its Fuse engine
once as `memoFuse(await createFuseEngine(...))` (`tests/helpers/memo-fuse.ts`): a repeated Fuse request inside the
file then reuses Fuse's result (a deep copy; DiamondSoul and the QoL patch still run live every time), which saves
~1.5 s per repeated base ROM. A file whose subject is the Fuse stage itself must not use it. The mod's emulator smoke
script (`tools/emu/scripts/<mod>-smoke.mjs`) exports its run function through `cachedSmoke` (three lines,
docs/EMULATOR-TESTS.md 13.1); its report says `pass` and / or `checks`, and nothing in it but the timing keys depends on
time or randomness (the determinism gate checks this). A re-run on unchanged ROM bytes and harness code then reuses the
passing verdict; a new ROM, a changed script or library, or a failure always runs live. While iterating, `npm run
check:mod -- <modId>` runs the mod's files at the quick tier (sampled cases, all-mods fights of at most 600 frames,
gym fight starts loaded from earlier walk-ins; docs/TESTING.md 3); "done" is never decided there but by the round's
green `check:full` (the full tier: every case, every frame budget, every walk-in played). Sample sizes come from
`tests/tier.ts` only (a test file that reads `E2E_RANDOM` & co. itself fails `tests/tier-inventory.test.ts`), and a new
test joins the frozen full tier (`tests/inventory/full-tier.json`) with `node tools/check/inventory.mjs write` after
that green run.

## Credits and licensing

* **Xanthus** (Aria of Sorrow Reprise, `aos_patches`): the windy and bouncy room modifiers our room-effects module
  ports, and the per-frame hook technique, the hyper-mode double update (speed mods) and the safe moment to swap a
  weapon (weapon per kill) as ideas (our own code). The spoiler and the in-ROM credit text name Xanthus for the room
  effects only when their code is written. The repository has no licence: the room-effects templates live in
  `vendor/diamond/` behind the `@vendor/diamond` alias, published with Xanthus's permission (component
  `diamond-xanthus-room-effects` in `vendor/PERMISSIONS.json`, recorded 2026-10-23); a partial build without it gets
  `vendor-stub/diamond/` and greys the room-effect switches out.
* **fusecv**: Spiral Chaos, the desperation-snake idea, the name-tag style and the randomizer itself; and **Kaizo Graham**:
  the published relink objects ship unchanged in the ROM when that mod is on, so that credit is in the licence-relevant
  group of the in-ROM credit text. The files have no licence: `vendor/diamond/kaizoGraham/` behind the
  `@vendor/diamond/kaizoGraham` alias, component `diamond-fusecv-kaizo-graham`, published with fusecv's permission
  (recorded 2026-10-23); a partial build without it bundles no patch file (the player may load their own copy).
* **fusecv** also for **JB-X**: the idea and the original JB-X patch for Fuse (`aos_jb-x.ips`), which the jbx module
  follows with our own code; nothing of the patch ships (`src/core/diamond/compat.ts` keeps only its size, SHA-256 and
  footprint, to recognise it). The mod's credit is in the card, the spoiler's Credits and the in-ROM credit text when
  it is on, and in the footer, `public/CREDITS.txt` and the README.
* **dacoyaqi**: the CopperSoul QoL gear reset the weapon mod builds on.
* **JonataGuitar** and **Masked Dedede**: the palette mods (Symphony of the Colors v1.0, and Masked Dedede's version
  based on it, the preset's palette; unchanged by DiamondSoul; never in the markers or the in-ROM credit text).
* **LagoLunatic** (DSVEdit, MIT): data formats and labels used during research; nothing shipped.

## Verification

| Command | Checks |
|---|---|
| `npx vitest run tests/diamond-framework.test.ts` | registry (14 list items, defaults = decisions), test status vs engine, settings, 500 random link round trips, codec edge cases, RNG vs the reference, ChecksumDisplay port vs `tools/re/combo-oracle.js`, compatibility rules, engine with stand-in mods (allocation enforcement, pre-checks, header, hook table, RNG independence, module-tied credits, test builds), pipeline plumbing, this document lists every parameter |
| `npx vitest run tests/diamond-templates.test.ts` | templates up to date (`--check`), engine instantiation = build tool's, a fixture module with every relocation kind (in a temporary directory, vendor outputs included), the allocation map against all Fuse and QoL writes, `ds-alloc-check.mjs`, EXPECT bytes vs the clean ROM (with `AOS_ROM`) |
| `AOS_ROM=... npx vitest run tests/diamond-pipeline.test.ts` | DiamondSoul off / on with no mod / every mod off with changed parameters = golden ROM (both orders, palette); stand-in mods write only allocated bytes; markers follow DiamondSoul, never the palette; the port reproduces Fuse's table |
| `AOS_ROM=... npx vitest run tests/diamond-all.test.ts` | every mod at once (section "All mods at once"); with the emulator: two all-mods fights |
| `AOS_ROM=... npx vitest run tests/diamond-<mod>.test.ts` | one suite per mod: `chaosDvd`, `chaosDesperation`, `enemySpeed`, `grahamSpeed`, `roomEffects` (also Balore and the challenges' arena part), `swarms` (also Great Armor, Big Golem, Legion), `doubleHeadhunter`, `doubleBalore` (retired: its consistency, never written), `doubleBaloreTogether` (Double Balore (stacked); also the retirement, old links), `deathSickles`, `juliusTwin`, `weaponPerKill`, `armorPerKill` (2026-10-24: also stream independence from the weapon and the QoL literal's one owner in every switch combination), `gym`: asm constants = TS, templates and EXPECT, option blocks, spoiler, refusals, real-ROM baselines (only the mod's ranges change, nothing Fuse / QoL wrote), one headless-emulator run each when the runner exists |
| `AOS_ROM=... npx vitest run tests/diamond-jbx.test.ts` | JB-X (2026-11-07): the template and layout (the site's EXPECT, the stub, the slot, hook bit 12, RAM only in its own block), the saved-bits claim, asm constants = TS, the registry and a link round trip; the written code on a small Thumb model (room load, the off switches, power-on, the spawner's timing and gates, the palette hold, the side-effect restore also after a failed create, hits, the lethal hit and the kill bits in every mode, the removal, the safe states); the engine on a synthetic ROM (every mode, the streams `jbx/room/<area>` and `jbx/area`, determinism, `SITE_CHANGED`, the refusals); the compatibility rules; with `AOS_ROM` the room tags and counts, empty map cells for the kill bits, both patch orders and Fuse Area, only its ranges changed; his own stats (2026-11-10): the roll's rules, ranges and name on 3000 seeds, the option block, the flag, record, name string and three extra sites only after Fuse's Random / RandomElementOnly and byte for byte nothing without, his create, the record hook with the name popup, the Grand Cross line, no bestiary bit, the enemy table's Julius untouched on the real pipeline; with the emulator: the six JB-X test builds through `jbx-smoke.mjs` (130 checks, docs/EMULATOR-TESTS.md 9e) |
| `AOS_ROM=... npx vitest run tests/diamond-headhunterForms.test.ts` | Headhunter: all forms at once (2026-11-07): asm constants = TS = the emulator scripts; the templates (no frame hook, the slot, the five BLs to their trampolines, the EXPECTs, RAM only in its own two blocks and the two spawn records), the gate sites shared with Double Headhunter only because the two are never on together; the registry (link code 31, off in every preset, Double Headhunter off while it is on, a link round trip with both `flicker` values); the option block (the spots: two always clear of Soma; the turns) and the spoiler; the engine on a synthetic ROM (`SITE_CHANGED` at each site, `TRAMPOLINE_CHANGED`, `MOD_PRECHECK`, determinism); with `AOS_ROM` the EXPECTs and trampoline checksums, both patch orders, no QoL and Fuse DoorAllBosses: only its ranges changed; with the emulator one vanilla gym build through `headhunterForms-smoke.mjs` (a shorter fight) and `headhunterForms-gfx.mjs` (its start and Soma-idle runs) |
| `npx vitest run tests/diamond-relinkAdapter.test.ts` | the relink adapter on synthetic objects, run on a Thumb interpreter: stubs, thunks, veneers, hook chains, replacements, lists, retargets, shares, every refusal (no ROM) |
| `AOS_ROM=... npx vitest run tests/diamond-relinkAdapter-sdk.test.ts` | the SDK samples and Kaizo Graham = the original relinker modulo addresses (our port; the original page when `research/fuse` is there); the adapted SDK samples in the emulator on a QoL ROM |
| `AOS_ROM=... npx vitest run tests/diamond-relinkAdapter-bytes.test.ts` | the same equivalence checked without the link's own veneer / thunk / redirect lists: every BL and pointer of our output followed through the stub and veneer bytes, every thunk re-decoded against the vanilla instructions it displaced, and every vanilla BL site and pointer site of Fuse's lists compared with the original's relaid image (SDK tars, Kaizo Graham, both with SDK patches; stubs preserve, r3 and r12; our port and the original page) |
| `AOS_ROM=... npx vitest run tests/diamond-kaizoGraham.test.ts tests/diamond-kaizoGraham-ui.test.ts` | Kaizo Graham: registry, no +Speed with it (settings, links), its final-form speed (+25 %: Graham's class 5 of 20, the final-form gate, the core kept at its speed; a short emulator run against the build without it), the two Graham test presets, the patch file (bundled, public stub, a loaded copy checked), the refusal without it, DS-off identity, the real ROM (only its ranges; with every other mod; the real pipeline in both orders), one emulator fight; the card (file states, picker, notes) |
| `npx vitest run tests/diamond-ui.test.ts tests/diamond-share.test.ts` | the card (every row, badge, credit, gym route, labelled controls, own wording), reducer actions, links from the page, a locked page; the originals ignore the DiamondSoul keys; the link version |
| `node tools/build-diamond.mjs --check` | templates up to date |
| `node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>` | the allocation map against every Fuse and QoL write, BL reach, EXPECT instructions, an empty DiamondSoul block, `layout.json` inside the map |
| `npm run emu:all-roms -- --out <dir>`, `npm run emu:all -- --dir <dir>` | every mod at once in the headless emulator (84 fights) |
| `node tools/emu/scripts/kaizoGraham-roms.mjs --out <dir>`, `node tools/emu/scripts/kaizoGraham-smoke.mjs all --roms <dir>` | Kaizo Graham (6 ROMs incl. kg-nospeed) and the adapted SDK samples (4 ROMs) in the headless emulator; `final` (with `--set final`): the final-form speed against the build without it |
| `node tools/emu/scripts/doubleBalore-roms.mjs ...`, `doubleBalore-smoke.mjs` | Double Balore (second round): retired 2026-10-20; the scripts build through the settings, which keep it off, so they no longer give a second-round ROM |
| `node tools/emu/scripts/doubleBaloreTogether-roms.mjs --out <dir> --build ...`, `node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --dir <dir>` (or `--rom <rom> --baseline <the lone ROM's smoke JSON>`); `node tools/emu/scripts/doubleBaloreTogether-dedupe.mjs --rom <A> --control <B> --state <s0>` | Double Balore (stacked): setup (entry, shared entries, on the spot, the game's anchors, no mirror), p1 (3600 frames: colours, the merge, the bob sync, lines lost per kind, lag; the two pairs of fists: exact overlap per side, slams, the copy's choices against the model of his seed, every merged fist pixel- and entity-identical), hits (every hit reaches both), p2 (3600 frames, per-body spawn counts, no failed spawn), rate (both pinned to one HP band, per-body eye beams and floor flames against one Balore alone, lines lost, lag), origFirst / copyFirst / mixed / attackEntry (deaths in every order and phase), pause; windy / bouncy with the Balore challenge; the frame-locked A/B check of the merge (OAM and screens with and without it) |
| `AOS_ROM=... npx vitest run tests/diamond-deathPhase2.test.ts` | Death phase 2: double / +25% speed: asm constants = TS = the smoke script, the template (hook 13, no site), the option bytes of the two mods (disjoint, combinable), the k-of-8 masks and the second Death's phase offset, spoilers, registry entries and the two test presets, a changed Death refused, the real ROM (Death's code untouched by Fuse / QoL, second-form HP 2444, only the allocation changes, mods off = byte-identical, the pipeline in both orders), two short emulator runs |
| `node tools/emu/scripts/deathPhase2-roms.mjs --out <dir> --build vanilla:base --build vanilla:double --build vanilla:speed --build vanilla:both ...`, `node tools/emu/scripts/deathPhase2-smoke.mjs --dir <dir>` | Death phase 2: setup (first form, one update per frame), transform (the second Death once, beside him, in the same transformation; no new palette entry; no extra update), long (pause; 3600 frames: slots, particles, affine, OBJ line budget, palettes, current boss, lag), rate (updates per game frame of body and scythe, the module's counters), origFirst / copyFirst / quick / together (one orb and one soul at the last death), fallback (refused spawn: vanilla rewards), kill |
| `node tools/emu/scripts/deathPhase2-gfx.mjs --rom <dir>/dp-vanilla-double.gba --out <shots> --json <file>` | Death phase 2: double, graphics (2026-10-20): the page multiplexer off / on from one savestate (fight, copy), the transformation, the second Death falling (the first unwrapped): no Death body or dash afterimage drawn from the wrong page with it on, the same gameplay, lag frames; off / on screenshot pairs |
