# mod-speed

## Summary
Plus or minus speed (`enemySpeed`) and Graham always faster (`grahamSpeed`) are implemented, have unit tests on the real ROM, and passed the headless emulator smoke tests. Both test-status rows are now set to `emulator-smoke`.

**How the speed change works** (src-asm/diamond/enemySpeed/speed.asm, 1280 B in slot 0x087B4000, no frame hook):
- UpdateEntities' only update call (`bl` at 0x08000B96) now jumps through the trampoline at 0x081075B8 to a wrapper.
- For room entities that have a class, the wrapper runs the update twice (plus) or skips it (minus) on k of every 8 frames. Plus tiers are +12.5 to +100 %; minus is capped at -50 %, so nothing is ever frozen.
- Guards:
  - only in game;
  - an extra update only for an entity that is alive, still in the same update function, while the player is alive, and within the per-frame budget;
  - a dying entity is never skipped.
- The core's hook-off mask (gym B / mailbox toggle, bit 7) switches the module off at run time.

**Which entities get a class:**
- **Enemy types:** an entity counts as an enemy type only when its update pointer equals the enemy table's update for its id; it then gets only its own class.
- **Boss parts:** a companion list (Graham's second form 0x080D32F9, Graham's hands, Balore's hands) and an exclusion list (Graham's fireballs, Man-Eater's tentacles).
- **Room-wide rule:** in a boss's room, every other entity with HP > 0 follows the boss. The room boss is found with the core's `ds_scan_room`, so the rule follows Fuse's boss shuffle.
- **State gates:**
  - Graham: states 1 / 0xE0 / 0xF0 are blocked.
  - Julius: his scripted states are blocked.
  - The owner's record is refreshed right after its own update, so no part runs a frame ahead into a blocked state.
- **Boss gate:** a boss and its parts change only while its fight runs freely. That means the fight bit is set, there is no event or intro freeze (GlobalFlags & 0x281) and no forced input in this frame or the last; this is re-checked live before each extra update.

**Engine side** (src/engines/diamond/mods/enemySpeed.ts, grahamSpeed.ts):
- `applyModule` writes the BL, the trampoline and the option block (classes, budget, boss rules). It runs whenever either mod is on.
- **Rolls:** one stream per enemy type (`DiamondSoul/enemySpeed/type/<id>/<seed>`), so turning the boss switch off changes no other type's roll.
  - Profiles: mild (15 % at +25/+50 %, 15 % at -25 %) and wild (25 % at +50/+75/+100 %, 25 % at -25/-50 %), plus the test-only plus, minus, allplus and allminus.
  - Bosses (0x21 0x36 0x3C 0x45 0x6A-0x70) are rolled by default; the `includeBosses` switch leaves them out.
  - Never rolled: Minotaur, Quetzalcoatl, Needles, Man-Eater, Succubus.
- Graham always faster forces class[0x6F] to percent/12.5 (default +50 %). If the roll gave Graham something else, a spoiler note says it was replaced.
- **Name tags:** a copy of the current name (Fuse's rebuilt one or vanilla) is written to 0x087B9100+ and its EN pointer is re-pointed.
  - The tag follows Fuse's style: `,+Sp` after a Fuse name, ` +Sp` after a vanilla one (`++Sp`, `-Sp`, `--Sp` likewise).
  - In the emulator the popup broke for names wider than 112 px (113 px glitched, 114 px no box) and showed a stray column at 105-109 px, so names are kept at 104 px or less.
  - If the text tag would be too wide, the module uses new arrow glyphs (codes 147 and 148), then the glyph without the separator, then shortens the first word.
  - The glyph sites are written only when a name uses them.
- **Spoiler:** every roll, the rules, and which names got glyphs or were shortened.

**Emulator scripts:** tools/emu/scripts/enemySpeed-roms.mjs builds the test ROMs through the real TypeScript code; enemySpeed-smoke.mjs runs the parts tiers, bosses, graham and names; enemySpeed-lib.mjs holds the helpers.

## Emulator
Every run used mGBA 0.10.5 in the headless aos-runner (HLE BIOS, no window). ROMs were built from the clean ROM with tools/emu/scripts/enemySpeed-roms.mjs into scratchpad/ds-shots/enemySpeed/roms. Every check of the final runs below passed.

**1. Movement per frame vs vanilla, per tier** (part `tiers`, 1800 frames, god mode, Soma idle)
- The tier ROMs are copies of the allplus ROM with every class byte rewritten.
- A Skeleton's main entity is a controller that never moves; its visible body is two part entities, so the measurement uses the parts' path.
- **Skeletons, room 0:6** (4 Skeletons, about 12,500 entity-frames per run):

| Tier | Vanilla | +25 % | +50 % | +75 % | +100 % | -25 % | -50 % |
|---|---|---|---|---|---|---|---|
| px/frame | 0.0834 | 0.1029 | 0.1222 | 0.1424 | 0.1624 | 0.0599 | 0.0423 |
| Ratio to vanilla | 1 | 1.234 | 1.465 | 1.707 | 1.947 | 0.718 | 0.507 |
| Expected | 1 | 1.25 | 1.5 | 1.75 | 2.0 | 0.75 | 0.5 |

- The module counters match k/8 exactly (1800, 3600, 5400 and 7200 extra updates; 1800 and 3600 skips).
- **Mermen, room 0:5:** 0.634 px/frame vanilla; ratios 1.38 / 1.89 / 2.12 / 2.23 / 0.85 / 0.55. They are noisier because their jumps are random.
- Skeleton bones (not enemy types) keep their flight speed (2.84 px/frame); more of them are thrown.

**2. Every boss** (part `bosses`)
- 12 gym targets × 4 ROMs (unmodified gym build, allplus +50 %, allminus -50 %, and every type including bosses at +100 %): 48/48 pass.
- Each run: gym teleport at the stage tier, walk in, then frames until the boss gate had been open for 600 frames.
- Per frame it checks that no boss update was doubled or skipped while the fight bit was off, an event or intro freeze ran, or input was forced. The count was 0 everywhere.
- **Boss extra updates in 600 open frames:**

| ROM | Values |
|---|---|
| +50 % | about 300 per boss entity (e.g. Creaking Skull 299, Manticore 598 for 2 entities, Death 776, Legion 1495, Julius 257 because of his state gate, Graham 600) |
| -50 % | the same numbers as skips |
| +100 % | Death 1928, Legion 2990 |

- Intro lengths seen: Legion's runs about 1030 frames after the fight bit; Headhunter's and Death's about 440 and 350.
- **Kill:** the bossHp 1 bot set the BossFlags bit for every boss it also kills on the unmodified ROM. Graham and Chaos phase 1 are not killed by this bot on any ROM; Graham's kill is tested separately below.
- No crash or hang. The only lag frames: 3 in the Headhunter run, the same on the unmodified ROM.

**3. Graham** (part `graham`, gym late tier, god mode, idle with an attack every second)
- **+50 %:** 3600 fight frames with no crash, hang or lag frame; 600 extra updates in every 600-frame window (core + first form 0x080D42A9 at 4 of 8 frames); none during the 1000-frame intro dialogue.
- Then a bot targeting his forms killed both (first form 1500 HP, second form 0x080D32F9 2000 HP). The core went to 0xF0; the fight bit was off at kill-phase frame 4602 and BossFlags bit 0 was set at 4604; 0 speed changes in the defeat states or after the fight bit went off.
- **+100 %:** the same, with 1200 extra updates per 600 frames; BossFlags bit 0 at 2237.
- First run of this test failed (2 frames of extra updates for parts at the start of the defeat sequence). Fixed by refreshing the owner's state record right after its own update and re-checking the boss gate before each extra update; rerun clean.

**4. Name popups** (part `names`, shown through the game's message slot 0x02000420/23)
- With test strings the popup box is clean up to 104 px; 105-109 px draw a stray column; 113 px glitches and 114 px shows no box. The first build had tags up to 125 px that broke the popup; the mod now fits every tag to 104 px or less.
- **mild + Fuse names:** 26 tagged; 22 with text tags, 1 with an arrow glyph, 3 shortened.
- **wild with the glyph style:** 58 tagged, 7 shortened.
- **allplus on vanilla names:** 108 tagged.
- Every shown popup is complete, and the arrows render as ↑ and ↓.
- Popups `Death +Sp`, `Legion +Sp` and `Chaos +Sp` also appeared during the boss runs when Soma hit them.
- **Bestiary** (QoL Reveal bestiary on): the entry page shows the full tagged name. The two-column list cuts long names, as it already does for Fuse's own tags.

## Tests
- npx tsc -p tsconfig.json --noEmit: passes
- AOS_ROM=... npx vitest run tests/diamond-enemySpeed.test.ts tests/diamond-grahamSpeed.test.ts: 36/36 pass in about 55 s. Coverage: template, EXPECT and BL decode; roll shares and tiers over 500 seeds; per-type stream independence; option-block layout; tag fitting to the popup width; synthetic-ROM engine runs; real ROM on clean, CopperSoul2026+QoL in both orders, Fuse AreaExpert and Fuse Normal: only allowed ranges change, and DiamondSoul writes only bytes Fuse/QoL did not change, except the name pointers it re-points on purpose; DiamondSoul with these mods off is byte-identical; generateCombined gives _(ds), the spoiler lines and recomputed markers; plus a 38 s emulator block (Graham +50 % for 600 frames, then his defeat; Creaking Skull at -50 %)
- node tools/build-diamond.mjs --check: enemySpeed.json matches a fresh build. The overall check currently fails only on files of other work packages (vendor/diamond/availability.json differs; src/engines/diamond/templates/juliusTwin.json missing or different)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean>: OK, no conflicts (speed call site EXPECT verified)
- npx vite build and PUBLIC_BUILD=1 npx vite build: both build. npm run build:public still refuses (vendor permissions)
- tests/diamond-framework.test.ts / diamond-pipeline.test.ts: the failures and the heap OOM are not caused by this package; see contractChanges for the cause and the fix

## Contract changes
- src/core/diamond/test-status.json: I changed only the enemySpeed and grahamSpeed rows (implemented true, status 'emulator-smoke', notes with date and results); integration please confirm. Several other mods (chaosDvd, chaosDesperation, roomEffects, deathSickles, weaponPerKill, ...) are implemented in code while their rows still say implemented:false. That breaks tests/diamond-framework.test.ts ('test-status.json agrees with the engine') and tests/diamond-pipeline.test.ts ('every unimplemented mod = golden ROM': allUnimplemented() reads test-status.json and so switches on mods that write bytes).
- tests/diamond-framework.test.ts 'with every mod off, or only unimplemented mods ...' (around line 489): with chaosDvd now implemented, `expect(r.rom).toBe(rom)` fails, and vitest's diff of two 8 MiB arrays runs the worker out of heap (FATAL ... JavaScript heap out of memory, 'Worker exited unexpectedly'). Fix: pick an unimplemented mod dynamically, and compare with `expect(r.rom === rom).toBe(true)` or a sha1, never toBe/toEqual on whole ROMs. Line 499 also needs the change the gym package proposed. Separately, 'needs a module only while its parameter is on' now throws from the real swarms impl (stand-in templates), and 'names the file _(ds)' assumes unimplemented mods. Neither is caused by this package.
- src/core/diamond/registry.ts (append or text only):
(a) enemySpeed.description, append: 'Never rolled: Minotaur, Quetzalcoatl, Needles, Man-Eater and Succubus (they misbehave when updated twice or skipped). A boss and its parts change only while its fight runs freely: intros, dialogue, events and the defeat sequence stay at normal speed. A name too wide for the popup gets a short arrow (up faster, down slower) instead of +Sp.'
(b) enemySpeed.credits, add { who: 'fusecv', what: 'the +Hp/-At name-tag style the speed tag follows' }.
(c) Label of tag choice 'text': '+Sp / -Sp after the name (arrows where the popup is too narrow)'.
(d) Optional help on budget: 'Caps the extra enemy updates per frame so crowded rooms cannot lag.'
- docs/DIAMONDSOUL.md section 3 (enemySpeed). Add: classes per type at k/8 frames (plus up to +100 %, minus capped at -50 %); measured movement ratios (1.23/1.47/1.71/1.95 at +25/+50/+75/+100 %, 0.72/0.51 at -25/-50 %); the never-rolled list; how bosses are handled (boss gate, room-wide rule, companions, Graham/Julius state gates); tags fitted to 104 px with arrow glyphs 147/148; the speed RAM at 0x0203F300 (counters extra +0x14, skip +0x18, boss extra +0x1C, boss skip +0x1E, room boss +0x06, frame flags +0x07); the gym's B / mailbox toggle switches it off via core RAM +0x24 bit 7.
Section 12 (grahamSpeed): his core, first form (room-wide) and second form + hands (companions) are sped; fireballs are not; intro/0xE0/0xF0 are blocked; 3600-frame emulator runs at +50/+100 % with his defeat completing.
Verification table: add tests/diamond-enemySpeed.test.ts, tests/diamond-grahamSpeed.test.ts and `node tools/emu/scripts/enemySpeed-smoke.mjs tiers|bosses|graham|names|all --roms <dir>` (ROMs from enemySpeed-roms.mjs).
Intro: enemySpeed and grahamSpeed are no longer stubs.
- Core: speed.asm reads the core's proposed hook-off mask at core RAM +0x24 (its own constant SPD_CORE_HOOKOFF equ 0x24, bit = DS_HOOK_ENEMYSPEED = 7) so the gym's B toggles speed too. If the core names or moves that field differently (gym contract change: CORE_HOOKOFF equ 0x24), keep 0x24 or update speed.asm. speed.asm also uses the core's ds_scan_room export (cross-module BL) and CORE_LASTOVR (input stamp).
- src/engines/diamond/layout.json: enemySpeed keeps 'hook': 7 although the module has no frame hook (module.json declares none); the index stays reserved and is the hook-off bit the module reads. The core is still written with the module (its template BLs ds:core.ds_scan_room and needs the input stamp).
- docs/re/diamond/taken-hooks.json (bookkeeping) should add these DiamondSoul (enemySpeed) sites:
- 0x08000B96 speed call (BL)
- trampoline 0x081075B8-0x081075BF
- glyph rows 0x08509CF4-0x08509CFB and 0x08509CFE-0x08509D05
- glyph widths 0x080E308D and 0x080E3091
- intentional overwrites of EN enemy-name pointers 0x085074AC-0x0850766F
tools/re/diamond/ds-alloc-check.mjs's MAP lacks the glyph sites.
- docs/EMULATOR-TESTS.md: add the enemySpeed scripts (enemySpeed-roms.mjs, enemySpeed-smoke.mjs, enemySpeed-lib.mjs, including its no-dependency PNG montage helpers) and their results. Also note that the game's frame counter shows no lag frames in any speed run, and that the camera-aware TeleportPlayer recipe (camera + screen position, then MenuState 8) reliably enters 0:6 and 0:5 where Fuse's telestart recipe put Soma in 0:12.
- package.json (optional): "emu:speed": "node tools/emu/scripts/enemySpeed-smoke.mjs all --roms <dir>" and "emu:speed-roms": "node tools/emu/scripts/enemySpeed-roms.mjs --out <dir>".
- Dependency note: tools/emu/scripts/enemySpeed-smoke.mjs imports gymTo/enterFight/killBoss/ENEMY_IDS/FLAG_BITS from roomEffects-lib.mjs (another package) and GYM/mailbox from gym-matrix.mjs; keep those exports stable.

## Known gaps
- Speed was measured on two enemy types only (Skeletons, Mermen). The design's watch-list enemies (spawners like Zombie/Ghost/Medusa Head, Bone Pillar/Fish Head stacks, Killer Fish, Giant/Poison Worm segments, Chronomage time stop) were not individually checked in the emulator; that is the human test T-A3/T-A4.
- Multi-part common enemies: parts that are separate entities without their own enemy type (e.g. Skeleton body parts, update 0x080C4149/0x080C43C5, id 0) are not sped themselves. In the Skeleton their motion follows the sped controller (measured), but other multi-part enemies may show parts animating at normal speed. Only boss rooms have the room-wide rule.
- Julius's state gate (states 1, 8, 9, 11, 12, 13, 0xF0) comes from the research doc, not from emulator tracing. The run shows about 257 of 300 possible extra updates; the Julius twin mod was not combined with speed.
- Not tested together with other DiamondSoul mods (roomEffects, swarms, chaosDvd/desperation, deathSickles, juliusTwin, doubleHeadhunter) or with Fuse Double Chaos / eyes options. Chaos phase 1 and Graham were not killed by the generic bot on any ROM; Graham's kill is covered by its own bot.
- Boss fights were run with god mode and a simple bot. Human beatability (fairness at +100 %, e.g. Death 1928 extra updates in 600 frames, which includes his homing sickles via the room-wide rule) is untested; both mods stay unconfirmed until the user plays them.
- The bestiary list column cuts long names (Fuse's own tags too). Only the entry page was checked with a tagged name. The 104 px popup limit was measured with test strings and real names; rendering at other popup positions was not checked.
- Glyph appearance (up/down arrows, width 6) was checked on screen. Bit 0 of the glyph rows copies the vanilla '+'/'A' convention; its meaning is unknown.
- Lag: the game's frame counter never stalled in the speed runs, but a long session in crowded rooms (budget 12) was not played, and real hardware timing was not measured.
- The repo-wide `node tools/build-diamond.mjs --check` currently fails because of other packages' in-progress files (juliusTwin templates, vendor/diamond/availability.json); enemySpeed's template is current.
