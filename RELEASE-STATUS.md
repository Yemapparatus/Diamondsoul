# Public release: status (2026-10-25)

The site is built in `dist-public/` (`npm run build:public`): a static folder for any web server. Hosting notes:
`docs/PUBLIC-RELEASE.md` "Hosting".

## Next update (2026-11-10, built and checked; not deployed yet)

* **Changed: JB-X's "How it works" text explains his own stats** (2026-11-10, after the site owner asked whether the
  page says that JB-X's roll and the Garden fight's roll are separate; it did not, only the spoiler, the docs and these
  notes did). The mod's description in `src/core/diamond/registry.ts` has three more sentences: with Fuse's enemy stats
  randomized this Julius gets a roll of his own per seed (HP, attack, defence, weaknesses and resistances; only the
  last two when Fuse rolls the elements alone) and shows as JB-X with his own tags; the roll of the fight in the
  Floating Garden is a different one and stays unseen until that fight; beating JB-X leaves Julius's Enemy Data entry
  empty; the spoiler has a line with his roll; with the game's own enemy stats both are the vanilla Julius. The mod's
  note in `src/core/diamond/test-status.json` now records the own stats too (status unchanged: emulator-smoke, not
  human-tested). Text only: no ROM output changes, `dv` stays 10.
  Checks: typecheck clean; `tests/diamond-jbx.test.ts` pins the three sentences; `npm run check:mod jbx` 147 / 147;
  `npm run check:full -- --workers 2` 1343 / 1343 in 68 files (the first run stopped on a vitest worker timeout in
  `tests/fuse.test.ts` under machine load, 1200 passed and 0 failed; the rerun passed); `npm run build:public` and
  `node tools/release/scan-dist.mjs .` clean, 19 files, five of them differ from the live build (`index.html`, three
  `assets/index-*.js`, `assets/browser-*.js`). Not checked: the page in a browser.

## Update of 2026-11-10 (live since 2026-11-10: the changes of 2026-10-25 / 28 and 2026-11-06, JB-X and Headhunter: all forms at once of 2026-11-07, the speed wrapper's reboot fix of 2026-11-07, the palette credit, the soul presets' palette and the random opening seed of 2026-11-08, JB-X Julius's own stats of 2026-11-10)

**Live: https://diamondsoul.pages.dev/** runs this update since 2026-11-10 (Cloudflare Pages, Direct Upload, uploaded
by the site owner). Checked on the live site the same day: all 19 files byte-identical to the build of 2026-11-10
11:13 local time (sha256; `/` serves the same `index.html`, `/index.html` redirects to `/`). Share links carry
`dv=10`. Not checked: the page in a browser, a Generate with a real ROM on the live site. JB-X and the other new mods
are live from here on: a later change of their ROM output needs a `dv` bump.

The site owner asked on 2026-11-06 to deploy the two curse switches below together with the ruleset's Death change.

* **Changed: the page opens at a random seed** (2026-11-08, the site owner's request, after community reports that
  seeds look alike). Until now it opened at seed 0, like Fuse's page, and Generate never rolls, so everyone who never
  pressed Roll got the same seed 0 ROM. Now the page opens at a seed rolled like Roll (`crypto.getRandomValues`;
  `initialState(search, mute, startSeed)`, `App`'s `seed` prop), unless its link has `seed=`: such a link keeps its
  seed and locks the page as before (an empty `seed=` still means 0, as in Fuse). A link without `seed=` (every
  plain QoL link, a hand-made Fuse link) keeps the rolled seed; for a Fuse or combined one the notice now says the
  page rolled a new one (Fuse's page would use 0). Import link of such a link still sets 0 with the old notice. No
  link or ROM changes, so `dv` stays 10. Checks (Linux, 2026-11-08): `typecheck`; `check:full` PASS 1332/1332 (4.2
  min; one new test, inventory rewritten; a first run alongside the site build lost a worker to a vitest RPC
  timeout in `fuse.test.ts` and passed when rerun alone); `build:public` (19 files) and `scan-dist.mjs` clean; in the
  preview, two plain openings gave two different seeds, a link with `seed=77` opened at 77 and locked, a plain QoL
  link opened unlocked at a rolled seed, no console errors.

* **Changed: every IronSoul, CopperSoul and DiamondSoul preset sets the default palette** (2026-11-08, the site
  owner's request). CopperSoul 2026, CopperSoul 2024, IronSoul and DVD Coppersoul now pick Symphony of the Colors
  (Masked Dedede’s version) like DiamondSoul (`CombinedPreset.palette`; their links carry `pal=soa`). The Fuse-only
  presets keep the palette the user chose, but drop one that is still the replaced preset's back to Vanilla (the
  reducer's `applyPreset`, generalized from the DiamondSoul layer). Preset matching still ignores the palette. Links
  keep their own `pal=` (absent = Vanilla), so older links still open without the palette; a plain CopperSoul QoL
  link still starts at CopperSoul 2026 without it, as before. No ROM byte changes for given settings, so `dv` stays
  10. Tests that generate without a palette provider or compare with outputs recorded without it use the new
  `tests/helpers/plain-preset.ts`; the emulator ROM scripts set Vanilla, as they already did for DiamondSoul. Checks (Linux,
  2026-11-08): `typecheck`; `check:full` PASS 1331/1331 with the ROM and the emulator (5.3 min; the frozen inventory
  rewritten for 3 renamed tests and one test named after a CopperSoul link, which now ends in `pal=soa`);
  `build:public` (19 files) and `scan-dist.mjs` clean; in the preview, picking CopperSoul 2026, CopperSoul 2024,
  IronSoul, DVD Coppersoul or DiamondSoul checks Masked Dedede's version, "Fuse: Normal" afterwards Vanilla, and the
  share link carries `pal=soa`.

* **Changed: the default palette's name and credit** (2026-11-08, the site owner's request: they were told the
  recolor is a newer version made by Masked Dedede). It is now "Symphony of the Colors (Masked Dedede’s version)",
  credited "by Masked Dedede, based on v1.0 by JonataGuitar" wherever it is named: the Palette card (option title,
  credit, the line naming both artists), the Generate summary, the credits strip and the footer (Masked Dedede has
  an entry of their own; "About this site" now reads "the work of fusecv, dacoyaqi, JonataGuitar, Masked Dedede and
  Xanthus"), the spoiler's `Palette:` line and `Credits:` section (a line for each artist), `public/CREDITS.txt` (a
  section of its own), README and docs. The old label is gone. Permission: Masked Dedede's is **not confirmed yet**;
  by the site owner's decision the palette stays in the public build and stays the default meanwhile, under
  JonataGuitar's permission for v1.0 (`vendor/PERMISSIONS.json`: `permissionGranted` still true, a
  `permissionRecord` that says so, `notConfirmed`); the page names Masked Dedede among the people whose work makes
  the site possible, never as having given permission (`SiteCredit.permission` is now `shipped`;
  `check-public-release.mjs` adds a note under its "All vendor components have recorded permission."). The shipped
  `symphony-of-the-colors-alt.sheets.json` names both in its `note` too: new SHA-256 `5b56a7a1...91fb` (registry,
  `PERMISSIONS.json`, `vendor/README.md`); its data is unchanged, and `extract-palette-ips.mjs --check` with the
  owner's ROM reproduces all four palette files. No ROM byte changed, so `dv` stays 10. Checks (Linux, 2026-11-08):
  `typecheck`; the palette, UI, share, ruleset, core, presets, pipeline, e2e and inventory vitest files with
  `AOS_ROM` (13 files, 277 tests, all passed); the frozen test inventory rewritten for the 7 renamed tests only
  (1331 tests in 68 files); ROM identity: DiamondSoul seed 39799291 and CopperSoul 2026 seed 39799291 with `pal=soc`
  and with `pal=soa`, each built from the tree before and after the change, byte-identical, the spoilers different
  only in the palette credit lines. Built together with the soul presets' palette change above.

* **Fixed: a reboot with the enemy speed roll or Kaizo Graham** (2026-11-07; seen live on the site owner's stream,
  seed 39799291 with the DiamondSoul preset, shortly after a Peeping Eye died; the site owner approved the fix). The
  speed module's wrapper around the game's entity updates, which both switches install (the DiamondSoul preset has
  both), ran some updates 24 bytes deeper on the stack than others since its fast path of 2026-10-22 (live since the
  first public release, 2026-10-23). A Peeping Eye keeps the address of a small animation record on its own stack and
  reads it again in later frames; when it was run at the other depth it read the wrong data and the game jumped to
  address 0, which restarts it. Catoblepas, Gorgon, Mimic, Stolas and Headhunter keep the same kind of record. Now every
  update is entered at the game's own depth (the wrapper keeps its saved registers in its RAM block, which grew from
  0x28 to 0x3C bytes); the speeds are unchanged. Share links: `dv` 9 -> 10 (a `dv=9` link with the speed roll or
  Kaizo Graham gives the same settings and the version notice; a link without DiamondSoul mods none; the other entries
  of this update needed no bump, so their "`dv` stays 9" means "no bump of their own"). Badges unchanged
  (human-tested; the fix is noted in `test-status.json` as emulator-checked, not human-tested). Checks (Linux,
  2026-11-07): `build-diamond --module enemySpeed` (self-check OK), `ds:check`, `ds:alloc --rom` (no conflicts; the RAM
  map's speed block `0x0203F300`-`0x0203F33B`), `typecheck`, the targeted vitest files with `AOS_ROM` and the emulator (enemySpeed 43 / 43,
  kaizoGraham 16 / 16 with its two emulator fights, grahamSpeed, framework, templates, share, ruleset, core,
  palette-share, the card and UI files, all-mods 15 / 15 with its five emulator fights, gym, pipeline, check-tools: 227
  tests, all passed), the frozen test inventory rewritten (1331 tests: the 7 new ones, and the two whose titles carry
  the link version), then written once more (1331 tests in 68 files; the only change: the Headhunter: all forms at
  once session's rename of its test to "the emulator scripts read the same RAM, ids, reward entities and graphics";
  that session renamed two more of its tests afterwards, "four BLs" to "five BLs", which its own last inventory write
  covers); a new Thumb-model test of every path of the wrapper (it fails on the old wrapper:
  every full path update entered at `0x03007E94` instead of `0x03007EAC`) and a new emulator check
  (`enemySpeed-smoke.mjs depth`, in `tests/diamond-enemySpeed.test.ts`: passes on the fixed builds, fails on the old
  ones); the static checks also scan the wrapper's helpers (none calls an update) and compare the BL callers of every
  function that reaches `UpdateEntities` on the built ROMs. Emulator, room 0:42 of the stream's seed rebuilt: 0 reboots
  in 60 sessions (7 of 60 with the old wrapper), 0 of 60 with the speed roll as the only mod (9 of 60 before); the
  stream's last frames replayed and the frame before the reboot run on without one; Headhunter: all forms at once with
  the speed roll 96 / 96 again, but on a working copy of that module from before its multiplexer. The emulator
  verification of the final code (2026-11-07, docs/EMULATOR-TESTS.md 9g): the stream's seed rebuilt again 0 / 60 in
  room 0:42 (the stream's ROM 7 / 60 again), 0 / 60 with the speed roll alone and with the speed roll and Kaizo Graham
  alone; a PC trace enters every update at the game's depth in 12 rooms with the record-keeping enemies and in Kaizo
  Graham's final form, Double Headhunter and Headhunter: all forms at once; the old and the fixed speed code
  frame-identical in lockstep at 150 % and 50 % (28,800 frames), the tier speeds exactly as recorded;
  `enemySpeed-smoke.mjs` (all but its stale `graham` part: the retired Graham always faster leaves nothing to measure),
  `kaizoGraham-smoke.mjs all`, `doubleHeadhunter-smoke.mjs` 6 / 6, `ruleset-smoke.mjs all` on three seeds, the
  all-mods matrix 96 / 96 and `headhunterForms-smoke.mjs` with the speed roll on the final module 254 / 254 pass;
  `enemySpeed-shared-smoke.mjs` fails a few checks with reports byte-identical to the old speed code's (harness: a
  Zombie swarm not counted, a lagging Fuse room at 150 %). The frozen inventory is in step after that session's last
  write (`inventory.mjs check`: 1331 frozen, 0 missing, 0 new). Then the full checks (2026-11-07, after that
  session's last edit): `check:full` 1331 / 1331 plus G1 (1331 frozen, 0 missing, 0 new; `--workers 2`);
  `build:public` and `scan-dist.mjs` clean (19 files); preview: share links carry `dv=10`, and a `dv=9` link opens
  with the same settings and "The link was made by a different version of this tool (dv=9, this is dv=10); the ROM
  may differ." Not done yet: a human play test.

* **New: JB-X** (`jbx`, 2026-11-07, the site owner's request; its own switch, off in every preset, experimental): the
  idea of fusecv's JB-X patch for Fuse ("Julius Belmont - X", after the SA-X of Metroid Fusion) as our own module.
  About two and a half seconds after Soma enters a room, Julius appears where Soma stood half a second after entering,
  straight into his fight. Parameter "Where Julius appears": every room (the default; boss and warp rooms left out),
  one room per area (13 areas, the Underground Cemetery among them; rolled per seed) or one area (rolled per seed); the
  spoiler names the rolls. Beaten, he burns away like a common enemy and stays out of that room (that area in the
  one-area mode) for the rest of the seed, kept in the save file in spare explored-map bits (the one exception to
  "DiamondSoul RAM is never saved"; the map and its percentage do not change). Over fusecv's patch: no defeat scene,
  song 0x25 or kneeling corpse, no QoL gear reset, Second Julius never takes him over, the boss-fight flag no longer
  left on, and he waits until a cutscene is over and a room palette is free (the patch hangs a new game on a ROM
  without Fuse and makes the opening's soldiers invisible on Fuse ROMs). An 8-byte stub at the end of the room loader
  (`0x0800F71C`), no frame hook (hook bit 12). With fusecv's IPS loaded the order card shows an error while JB-X is on
  and a note while it is off (a warning with Second Julius on, which would take the IPS's Julius over). Badge: emulator
  smoke-tested (not human-tested). Share links: a pure addition (link code 30), no `dv` bump (`dv` stays 9). Credit:
  fusecv, for the idea and the original patch (card, spoiler, in-ROM credit text, footer, CREDITS.txt, README); nothing
  of the patch ships.
* Checks for it so far (Linux, 2026-11-07): `build-diamond --module jbx` (self-check OK), `ds:check`, `ds:alloc --rom`
  (no conflicts; the claimed map cells empty), `typecheck`, the targeted vitest files (`diamond-jbx` 34 / 34 with
  `AOS_ROM` and the emulator, the framework, templates, all-mods with its five emulator fights, e2e and others) and the
  doc tests. Emulator: `jbx-smoke.mjs` 113 / 113 checks on six test ROMs (every room, one room per area and one area on
  the vanilla map; every room on CopperSoul2026+QoL 424242 and that ROM without JB-X; every room on the ruleset's base
  and mods without Kaizo Graham), no watchdog event (docs/EMULATOR-TESTS.md 9e).
  Then the full checks: `check:full` 1306 / 1306 plus G1 (inventory rewritten: 1306 tests in 67 files, the 34 JB-X
  tests added, none removed; `--workers 2`, since 4 and 3 workers hit the known vitest RPC timeout in fuse.test.ts
  while the machine was busy); the all-mods emulator matrix with JB-X in every room (8 ROMs, 96 / 96 fights, no
  watchdog event, at most 28 / 46 room slots and 77 / 135 particles; docs/EMULATOR-TESTS.md 9b); `build:public` and
  `scan-dist.mjs` clean (19 files, none of the IPS); preview: JB-X off by default, badges "emulator smoke-tested"
  and "experimental", the fusecv credit, "Where Julius appears" with its three choices, link code 30 round-trips
  (every room and one area), `dv=9`, Fuse 20260913, no console error.
* **Changed: JB-X Julius has his own stats when Fuse rolls the enemy stats** (2026-11-10, the site owner's request:
  the reveal of Julius's rolled stats in his fight in the Floating Garden is a key moment of a run, and JB-X Julius,
  read from the same enemy record, showed that roll rooms earlier). With Fuse's enemy stats on Random or
  RandomElementOnly (CopperSoul2026, DiamondSoul) he now gets a roll of his own (stream `jbx/stats`; Fuse's rules for a
  boss on the game's Julius: HP 6000, attack 95, defence 80), independent of the Garden's: his HP, attack, defence,
  weaknesses, resistances and Grand Cross line come from a record of his own, his name popup reads "JB-X" with his own
  tags, and a kill of him no longer fills Julius's Enemy Data entry (that page shows the Garden's roll; the owner
  confirmed this on 2026-11-10). The enemy
  table's Julius, so the Garden fight and Second Julius's twin, stay as Fuse rolled them. The spoiler has a second
  JB-X line with his stats. Example, CopperSoul2026 424242: the Garden's Julius HP 9999, attack 53, defence 43; JB-X
  Julius HP 6000, attack 145, defence 55, "JB-X +At,-Df". With vanilla enemy stats nothing changes (byte for byte the
  ROM before). Three more sites, written only then: `0x0806B7F4`, `0x080D00B4` (8-byte stubs) and the pointer of the
  unused string 0x68F (`0x08508574`); the slot grew to 0x800 bytes. No parameter, no link change; a JB-X ROM of a
  seed with rolled enemy stats differs from the one of 2026-11-07, which was never deployed, so `dv` stays 10.
  Checks (Linux, 2026-11-10): `typecheck`; `ds-alloc-check --rom` (the three new sites free under every Fuse / QoL
  option, their vanilla bytes as expected); `diamond-jbx` 45 / 45 with the ROM and the emulator (11 new tests: the
  roll's rules on 3000 seeds, the engine with and without rolled stats, the Thumb model of the create, the record
  hook, the name popup and the Grand Cross line, the real pipeline with the table's Julius untouched); `jbx-smoke.mjs`
  130 / 130 on the six test ROMs (docs/EMULATOR-TESTS.md 9e: his own HP / attack / defence on the entity, string
  0x68F and never the table's name, no Enemy Data bit, Grand Cross from a third of his own HP, his attacks at his own
  attack value; the vanilla-map builds and a Julius with the game's callback as before); `check:mod jbx` 147 / 147;
  `check:full` PASS 1343 / 1343 (4.6 min, `--workers 2`; the frozen inventory rewritten: 1343 tests in 68 files, 11
  JB-X tests added, three titles changed, none removed); `build:public` and `scan-dist.mjs` clean. Not done: a human
  play test (JB-X stays "emulator smoke-tested", experimental).

* **New: Headhunter: all forms at once** (`headhunterForms`, 2026-11-07, the site owner's request and design answers;
  its own switch, off in every preset, experimental): right after Headhunter's intro two more Headhunters appear,
  spread out away from Soma, and change into her second and third form, so the lady, the flying hag and the lizard fight
  together. Each has one bar ("HP of each form", 10-100 % of her HP in this ROM, default 100 %) and dies at its end
  instead of changing form; one orb, one soul and her EXP come with the last death (the first two give none), and so do
  the doors, BossFlags, the QoL gear reset, Fuse's BossLevels and the weapon / armor per kill. Double Headhunter is off
  while it is on (the card says so; a link with both gets only this one). Its own module (slot `0x087BF000`, RAM
  `0x0203F2F0`), no frame hook: BLs at her intro's end (`0x08081FD8`) and in her damage handler (`0x08083AE2`) through
  two new trampolines (`0x08107538`, `0x08107540`), and Double Headhunter's orb / soul gate sites with its own gate.
  Double Headhunter's module is unchanged, so its links give the same ROM. Badge: emulator smoke-tested (not
  human-tested). Share links: a pure addition (link code 31), no `dv` bump of its own.
* **Fixed after the site owner's first play-test of it** (2026-11-07: "only the phase 1 version actually has any
  movement or behavior, the other two are frozen, and phase 2 has messed up graphics"): (1) the copies kept the head
  helpers of the forms they skip, and a skipped form's helper moved the hag on at the wrong time into an empty step of
  her AI (frozen); those helpers are now deleted right after each copy's create. (2) Her graphics are paged and video
  memory holds one swap page, which the hag (page 1) and the lizard (page 2) both need; the owner chose flicker over
  fewer forms. A unit multiplexer gives each 2 KiB unit of the swap page the page its sprites need and lets two pages
  that want one unit take turns (new parameter "Turns" `flicker`: every frame, the default, or every second frame);
  a sprite whose unit holds another page skips that frame, never drawn from wrong tiles; the game's own whole-page loads
  of her slot wait while it runs (a new site `0x0803EFE2` with trampoline `0x08107530`; RAM `0x0203F6E0`, 0x20 bytes; the slot grew to 0x1000). A whole-page version came first and cost about 100 lag
  frames in 1200; per unit it is 106 (every frame) or 62 (every second frame) against 23 garbled, on the vanilla map
  with Soma idle (ruleset 424242: 85 against 67). Emulator after the fixes: `headhunterForms-smoke.mjs` 606 / 606 checks
  on twelve builds (vanilla at 100 % and 50 %, every second frame, with the weapon and armor per kill, with the speed
  roll; CopperSoul2026+QoL 424242, 777 qolfirst, 424242 with the speed roll (the two speed-roll runs owed above, 50 / 50
  each), 424242 with the speed roll and every second frame; DoorAllBosses 9999; the DiamondSoul ruleset 424242 and
  31337), no watchdog event; the keep-acting check now counts AI state triples and
  movement (the lady does all her walking and throwing in one substate, as in Double Headhunter); the new
  `headhunterForms-gfx.mjs` on six of them: 0 garbled frames with the multiplexer on, the same gameplay with it on and
  off (docs/EMULATOR-TESTS.md 9f). Checks after the fix (Linux, 2026-11-07): `build-diamond`, `ds:check`,
  `ds:alloc --rom` (no conflicts; the new site and trampoline free under every Fuse / QoL option), `typecheck`,
  `check:full -- --workers 2` 1331 / 1331 plus G1 ok 1331 / 1331 (inventory rewritten: 1331 tests in 68 files),
  `build:public` and `scan-dist.mjs` clean; preview: the switch off by default, "Turns" at every frame, no console error.
* Checks for it (Linux, 2026-11-07): `build-diamond` (self-check OK; only the new template written), `ds:check`,
  `ds:alloc --rom` (no conflicts; the new sites free under every Fuse / QoL option, the trampolines' checksums the clean
  ROM's), `typecheck`, `tests/diamond-headhunterForms.test.ts` 18 / 18 with `AOS_ROM` and the emulator. Emulator:
  `headhunterForms-smoke.mjs` 290 / 290 checks on six test ROMs (vanilla at 100 % and 50 %, vanilla with the weapon and
  armor per kill, CopperSoul2026+QoL 424242 and 777 (QoL first), Fuse DoorAllBosses 9999), no watchdog event
  (docs/EMULATOR-TESTS.md 9f), and 96 / 96 on two more with the enemy speed roll on (vanilla, CopperSoul2026 424242).
  Then the full checks: `check:full` 1324 / 1324 plus G1 ok 1306 / 1306 (`--workers 2`; inventory rewritten: 1324 tests
  in 68 files, the 18 new tests added, none removed); `build:public` and `scan-dist.mjs` clean; preview: the switch off
  by default, badges "emulator smoke-tested" and "experimental", "HP of each form" at 100 %, Double Headhunter shown
  off with its note while it is on, no console error. Not part of the all-mods emulator run (it switches Double
  Headhunter off).

* **New: the palette "Symphony of the Colors (Masked Dedede’s version)" by Masked Dedede, based on v1.0 by
  JonataGuitar, the DiamondSoul default** (2026-11-06, the site owner's request; its name and credit as of 2026-11-08,
  entry above): the recolor JupiterClimb plays with (black-and-red Shadow Knight, gold Final Guard), extracted from
  the owner's ROM (`tools/extract-palette-ips.mjs`): an IPS of its colors plus the changed pixels of 50 compressed
  sprite sheets, rebuilt from the player's ROM (docs/PALETTES.md). Share key `pal=soa`; `pal=soc` links keep Symphony
  of the Colors v1.0, so `dv` stays 9. Permission: recorded under the owner's request (vendor/PERMISSIONS.json;
  JonataGuitar's for v1.0, Masked Dedede's not confirmed yet, entry above). Checks: `check:full` 1271/1271 plus G1
  (inventory rewritten, 1272 tests; `--workers 3`, a 4-worker run hit the known vitest RPC timeout in fuse.test.ts),
  `build:public` and `scan-dist.mjs` clean (19 files; it notes that the unmodified Symphony v1.0 .bps holds
  re-compressed sprite sheets), preview: the alternate is checked by default, `pal=soa`, both files load. Not checked
  in the emulator.

* **Changed: the DiamondSoul ruleset's Death phase 2** (2026-11-06, the site owner's request): his second form throws
  a sickle every 128 frames (the normal-mode rate) instead of 64; his first form stays at the hard-mode rate (Hard-mode
  Death). The mod's own default stays 64. A `dv=8` ruleset link keeps its explicit 64 (a link carries every parameter
  of a mod that is on) and opens as custom settings with the version notice. Emulator: `deathPhase2Sickles-smoke.mjs
  ruleset-s128` passed (27 sickles of 28 expected in 3600 frames, own tiles, broken at the kill, no lag).
* **New: Zombies in the boss swarms** (2026-11-06, the site owner's request): the fifth swarm kind for Creaking Skull,
  Manticore, Great Armor and Big Golem (the game's own Zombie spawner); "Random kind" picks one of five, each equally
  likely, so the ruleset rolls them too. With it a fix the emulator made necessary: a Zombie placed inside an arena's
  wall made the game's grounding loop forever (Big Golem); Zombie_Create's two grounding calls now go through a bounded
  version (written only into ROMs where a boss can get Zombies). Share links: `dv` 8 -> 9 (the same link gives another
  ROM whenever a boss has a swarm); older links decode to the same settings with the version notice. Badges: the four
  challenges keep "human-tested" for the four earlier kinds; their notes say the Zombie kind is emulator smoke-tested
  only. Emulator: `swarms-smoke.mjs` 20 / 20 fights (four bosses x vanilla, windy, bouncy, CopperSoul2026+QoL 424242,
  IronSoul 31337), `ruleset-smoke.mjs boot,combo` seeds 2026, 99 and 31337 (12 / 12; Zombies at Manticore, Great Armor
  and Big Golem). docs/EMULATOR-TESTS.md 9d.
* Checks on the final tree (Linux, 2026-11-06): `check:full` PASS 1252/1252, 0 skipped, G1 ok (state
  `94b508442f849434`, `--workers 4`; the renamed `dv` tests and the 12 new ones recorded); `check:matrix -- --tier full`
  PASS 129/129 (9.2 min, `--jobs 6`); `build:public` and `scan-dist.mjs` clean (17 files); preview: the DiamondSoul
  preset shows Death phase 2 at 128 frames, Zombies in the four swarm choices (default "Random kind"), both curse
  switches off with their badges, no console messages. An independent review (18 agents, every finding re-checked)
  confirmed 7 minor doc / test defects, all fixed before these runs; nothing in the ROM code.
* Not changed: the Palette option still uses Symphony of the Colors v1.0 (the user's archive "Jonata Recolor and
  Symphony Update" holds the same file byte for byte and Recolor v1.02; in both, Shadow Knight is blue and violet with
  gold and Final Guard red; the vanilla colors are black-and-red and gold).

* **New: Curse of Scimitar** (`scimitarCurse`, 2026-10-28, its own switch, off in every preset, no parameters): while
  Soma has the Scimitar equipped he is cursed with the game's own curse (as an Ectoplasm's touch gives it: its sound
  and effect; MP drains and does not regenerate), the curse never runs out (an Uncurse Potion lifts it for one frame),
  and replacing the Scimitar ends it at once. Frame hook 11, no vanilla site. Badge: emulator smoke-tested (not
  human-tested). Share links: a pure addition (link code 29), no `dv` bump of its own (this update's `dv` is 9 for the Zombie swarms).
* Checks for it (Linux): `scimitarCurse-smoke.mjs` (cursed on the first frame with 600 frames; the MP drain on every
  fourth frame through a top-up; 1500 frames without a break; an Uncurse undone on the next frame; replaced: the curse
  ends 2 frames later and MP regenerates; without the mod never cursed); `check:full` PASS 1242/1242, 0 skipped, G1 ok
  (state `5402d7091c6a2878`, `--workers 6`; the 12 new tests recorded); `check:matrix -- --tier full` PASS 129/129
  with it on hook 11 in the all-mods ROMs (2.9 min);
  `build:public` and scan clean; preview: the switch off by default with its badge, the card's intro "16 human-tested
  and 3 emulator smoke-tested", no console messages.

* **New: Curse damage** (`curseDamage`, its own switch, off in every preset; the DiamondSoul preset keeps the game's
  25 %, the site owner's decision): one of Soma's Curse hits (Muramasa, the Siren soul, a weapon Fuse gave the Curse
  element) on a Curse-weak enemy adds 1-50 % of the enemy's current HP (steps of 1), set or rolled per seed, instead
  of the game's quarter. At 25 % the ROM keeps the game's code. Badge: emulator smoke-tested (not human-tested).
  Share links: a pure addition (link code 28); links without it are unchanged, so no `dv` bump of its own (this update's `dv` is 9 for the Zombie swarms).
* Checks on the final tree (Linux): `check:full` PASS 1230/1230, 0 skipped, G1 ok (state `3dfaf4c2a6a484fc`; the 17
  new tests recorded in `tests/inventory/full-tier.json`); `check:matrix -- --tier full` PASS 129/129 with the mod at
  40 % in the all-mods ROMs (3.2 min, `--jobs 6`); `curseDamage-smoke.mjs` (Manticore's first hit at the game's 25 %
  and at 1 / 10 / 40 / 50 %: drops 128 / 32 / 68 / 188 / 228, all from one raw hit through the game's defence step);
  `build:public` and `scan-dist.mjs` clean; preview: the switch off by default with its badge, the two parameters
  (1-50 %, step 1), the card's intro "16 human-tested and 2 emulator smoke-tested", no console messages.
* Developer side only (no change to the site): the speed-up cache root outside Windows is `$XDG_CACHE_HOME` or
  `~/.cache/aos-diamondsoul-cache` (kept across reboots); the emulator lane recognises the emulator test files again
  (they name `DEFAULT_RUNNER` since the runner path became per platform).

## Update of 2026-10-25 (live since 2026-10-25)

* **Fuse randomizer: fusecv's beta 20260913** (https://aosrando.surge.sh/beta/; fusecv pointed the site owner to it
  on 2026-10-24) replaces 20260531. Same item placement and spoiler for the same link; the ROM adds fusecv's fixes
  (Disc Armor lock-up, always; despawn-safe slot reservation for special objects, with enemy rando) and the new
  **Consumable Stats** option (Advanced, off in every preset). Old `v=20260531` links show the version notice.
  The adapter's output is byte-identical to fusecv's beta page (16/16 compared runs); goldens regenerated (42 min).
* **New weapon at every boss kill** now defaults to **route-dependent** (by boss); links that set it keep it.
* **New armor at every boss kill** (`armorPerKill`, its own switch beside the weapon): body armor from the seed's
  Fuse starting-armor tier (a Top-tier start uses High), never the starter or the top five; route-dependent by
  default; its name shows 120 frames after the weapon's; the QoL gear reset returns to the newest armor. **On in
  the DiamondSoul preset.** Badge: emulator smoke-tested (the site owner shipped it untested by a human, by choice).
* Both items keep their last grant through a save load or reset (the QoL reset no longer falls back to the starting
  weapon/armor then); the weapon keeps its human-tested badge on the site owner's word.
* The card's intro sentence now follows the badges ("N human-tested and 1 emulator smoke-tested").
* Share-link version `dv=8` (a dv=7 link without DiamondSoul settings is unchanged; one with `dso=` gets the notice).
* Checks on the updated tree (state `6c5c3ad461baa43d`): `check:full` PASS 1213/1213, G1 ok (12.9 min);
  `check:full -- --exhaustive` PASS 1353/1353 (42.1 min); `check:reference` PASS 1213/1213, G1 ok (33.6 min);
  `check:matrix -- --tier full`: 3 of 129 failed, all three test-harness weaknesses (a Graham probe that relied on a
  random attack choice, a snake-death check stricter than the game, a kill bot whose jumps landed mid-swing), fixed in
  `tools/emu/scripts/` and re-run green; no product change. The full matrix re-run on the final scripts: see below.
* **Moved to the site owner's Linux machine (2026-10-25)** (HANDOFF.md; the native tools are now built per platform,
  `tools/tool-paths.mjs`, docs/EMULATOR-TESTS.md 1 and docs/re/diamond/toolchain.md). On the final tree, with the Linux
  builds of armips v0.11.0 and runner 1.1.0 (same pinned sources):
  * `npm run ds:check`: templates up to date (the Linux armips assembles every DiamondSoul source to the same bytes).
  * `check:quick` (every file, no green stamp on the new machine yet): PASS, 63/63 files, 1041 passed, tsc /
    templates / alloc ok, 1.5 min with `--workers 8` (state `3819d7c7ea225077`).
  * `check:full` with the ROM and the Linux runner (the vitest emulator tests included): **PASS, 1213/1213**, 0
    skipped, G1 ok, 2.0 min with `--workers 8` (state `d14adb980ca1e0d5`). Its first run caught a slip of the port
    (two helper modules re-exported `ARMIPS` without a local binding; the Double Balore (stacked) emulator test failed
    with "ARMIPS is not defined"), fixed before this run.
  * `dist-public/` rebuilt on that tree: byte-identical to the scanned build (17 files), scan clean.
  * `check:matrix -- --tier full` (the final scripts, Graham probe included): **PASS, 129/129** (all 96/96, ruleset
    21/21, chaos 12/12), 4.1 min with `--jobs 6`, runner sha256 `01405252…a010`. The expectations were recorded with
    the Windows runner, so this is also the cross-platform check.
  * `npm run build:public` and `scan-dist.mjs`: scan clean (17 files, the three third-party files byte-exact, no Konami
    graphics windows, no maps or ROMs).
  * Preview of `dist-public/`: DiamondSoul default, credits strip and footer (beta 20260913), the armor switch with its
    emulator smoke-tested badge, Consumable Stats under Advanced (off in the preset), no console messages; the Fuse
    worker's probe: version 20260913, bundle sha256 `91937f97…51bf`.
  * Linux-only test fixes (no product change): the dev / preview server guard now refuses drive-letter paths outside
    Windows too (`vite.config.ts`), and two tests that expected Windows paths (`tests/emu-cache.test.ts`,
    `tests/fuse-v8-cache.test.ts`) take the platform's form.
* **Known issue on the live site (found 2026-11-07, fixed in the next update):** a ROM with the enemy speed roll or
  Kaizo Graham (the DiamondSoul preset has both) can restart by itself shortly after a Peeping Eye dies (in principle
  also around Catoblepas, Gorgon, Mimic, Stolas or Headhunter), in every ROM made since 2026-10-22/23 (the first
  public release). Workaround until the update is live: turn both the enemy speed roll ("Plus or minus speed") and
  Kaizo Graham off. Details: "Next update" above.
* Known behaviour (unchanged, noted for players): after Chaos's core dies, a snake head that is mid-attack finishes
  that attack (up to about 2 s) before dying. With Consumable Stats on and the CopperSoul QoL auto-consume, items
  consumed automatically skip the status roll (they still get the changed amount).

**Live: https://diamondsoul.pages.dev/** runs this update since 2026-10-25 (Cloudflare Pages, Direct Upload, uploaded
by the site owner from the Linux machine). Checked on the live site the same day: all 17 files byte-identical to the
build (sha256, fetched with `cache: 'no-store'`; `/` serves the same `index.html`), JavaScript served as
`text/javascript; charset=utf-8`, no Content-Security-Policy and no injected scripts (the page loads only its own entry
script), the page renders (DiamondSoul default, Fuse 20260913, "16 human-tested and 1 emulator smoke-tested", the armor
switch's emulator smoke-tested badge, the boss gym, footer credits naming the beta) with no console messages, the Fuse
worker's probe reports version 20260913 and bundle sha256 `91937f97…51bf`, and a `v=20260531` link shows the version
notice. Not checked there: a full Generate with a real ROM (the owner's ROM never leaves their machine).

Previous release (uploaded by the site owner on 2026-10-24), checked then: all 16 files byte-identical to the build (sha256), JavaScript served as `text/javascript`, no
Content-Security-Policy and no injected scripts (brotli is transport only), the page renders (DiamondSoul default,
credits strip, footer, 16 human-tested badges, the gym switch, DVD Coppersoul) with no console messages, the Fuse
worker's probe loads and verifies the randomizer bundle (sha256 `5f0ece88…`, version 20260531) and the QoL worker
loads and answers. Not checked there: a full Generate with a real ROM (the owner's ROM never leaves their machine).

## In this release

* Permissions recorded for fusecv, dacoyaqi, JonataGuitar and Xanthus (`vendor/PERMISSIONS.json`).
* Site renamed **DiamondSoul Randomizer**; the **DiamondSoul** preset is the default (old links unchanged).
* Credits: strip under the header (no Jupiter, no speed-roll proposers, no permission sentence, "Full credits" link);
  footer "About this site" and disclaimer in the site owner's words; `CREDITS.txt` to match. Jupiter and the
  speed-roll proposers are also gone from the mod credit lines, the spoiler and the ROM's credit text.
* QoL Shanoa graphics ship without Konami's bytes (rebuilt from the player's ROM; byte-exact).
* No source maps, no private badge, dev text hidden; share-link version `dv=7`.
* **Boss gym**: a small "Practice" switch at the bottom of the DiamondSoul card. Its ROMs are `-DSTEST` practice
  builds (never for races), without the emulator mailbox; it stays on whichever preset is picked.
* **DVD Coppersoul**: CopperSoul 2026 + Spiral DVD Chaos only.

## Checks

* Whole no-ROM suite on the final code: 619 passed (one dev-server timeout that passed on its own re-run).
* ROM tests of the changed areas (ruleset, Spiral DVD Chaos, Kaizo Graham, enemy speed, boss gym with the emulator,
  every mod at once, review fixes, DVD Coppersoul, QoL with the original patcher, pipeline / palette / e2e): pass.
* Frozen test inventory: 1188 tests, matches.
* `dist-public/`: the three third-party files byte-exact, no Konami graphics bytes, no source maps, no dev paths, no
  Jupiter or speed-roll credits; checked in the browser (default preset, credits, footer text, DVD Coppersoul, the gym
  switch and its warnings, no console errors).
* The heavy release checks, run one at a time on the final tree (state `572b67dd427a3d44`), 2026-10-23/24:
  * `check:full`: PASS, 1188/1188, frozen inventory (G1) ok, 9.9 min.
  * `check:full -- --exhaustive`: PASS, 1328/1328, 25.0 min (busiest worker 558 MB).
  * `check:reference` (every cache and speed-up off): PASS, 1188/1188, G1 ok, 20.5 min.
  * `check:matrix -- --matrices ruleset --tier quick` (emulator): PASS, 7/7, 2.5 min.
* The first exhaustive run crashed (test-side only; the site was not affected): `tests/qol.test.ts`'s worker ran out of
  memory. The original QoL page, run in the test harness, ends its download click with a 1 s timer whose closure holds
  the input ROM, and a synchronous test loop never lets it fire, so every mutated input stayed in memory (about 6 GB).
  Fixed in `tools/re/qol-headless.js` (`runClickHandler` does not schedule that timer; same bytes as the page's own
  click), and the QoL test makes its Shanoa source copy only for Shanoa settings. The worker now peaks at 236 MB
  instead of 6 GB. Details: `docs/re/qol-engine.md` 16.1.
* C: has only about 3.6 GB free, so Windows cannot grow the page file; free some space before the next heavy run.

## Decisions

* The footer disclaimer stays exactly as the site owner wrote it ("All randomizer logic and gameplay is human-made and
  human-tested"); the site owner confirmed it is accurate (2026-10-24).
* On the site owner's word (2026-10-24), every DiamondSoul mod the site offers is human-tested: the 15 mods and the
  boss gym have the "human-tested" badge (`src/core/diamond/test-status.json`, a dated note each), and the card's
  intro says "Every mod is new and human-tested". The 8 retired mods (no switch, no badge) keep their old status.
  Docs updated (`docs/DIAMONDSOUL.md` status table and sections, README, design doc); the frozen test inventory
  follows the renamed Kaizo Graham test (1188). No output changes (the status is display-only), so links stay `dv=7`.
  Checked: tsc, the 6 status/card test files (88 tests), both cards in the browser (dev and the built site), the
  rebuilt `dist-public/` scan (clean), and `check:full` on the final tree (state `31970a2ce8d322fa`): PASS, 1188/1188,
  G1 ok, 10.0 min.
