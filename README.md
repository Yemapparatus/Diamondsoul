# DiamondSoul Randomizer

A single web page that randomizes *Castlevania: Aria of Sorrow* (GBA, USA) with **Fuse's randomizer** and applies
the **CopperSoul QoL patch** in one step. Every option and preset of both tools is available, and without the
DiamondSoul layer and the palette the output is **byte-identical** to running the two original tools one after the
other with the same settings. The default preset is **DiamondSoul** (since the public release of 2026-10-23): Fuse's
IronSoul settings with weapon stat randomization, the QoL IronSoul preset, the Symphony of the Colors palette and the
DiamondSoul ruleset. **CopperSoul 2026** (Fuse's `CopperSoul2026` settings followed by the QoL `CopperSoul` preset)
and every other preset of both tools are one click away; picking one switches the untouched DiamondSoul layer off.
Every IronSoul, CopperSoul and DiamondSoul preset sets the same palette (since 2026-11-08); Fuse's own presets switch
it off unless you chose it yourself.

An optional **Palette** setting recolors the result with **Symphony of the Colors**, a palette mod: v1.0 by
**JonataGuitar**, or the default, **Symphony of the Colors (Masked Dedede’s version)** by **Masked Dedede**, based on
v1.0 by JonataGuitar (colors only; see [docs/PALETTES.md](docs/PALETTES.md)).

The **DiamondSoul** layer adds the harder boss fights and other twists of the DiamondSoul list (see "DiamondSoul"
below). It is on in the default **DiamondSoul** preset and off in every other preset; with it off the output stays
byte-identical to the originals.

Everything runs in the browser: the ROM never leaves your device.

## DiamondSoul

DiamondSoul is the layer of extra challenges from the **DiamondSoul list**. It runs last,
on the finished ROM, and every item is its own switch with its own parameters, in the **DiamondSoul** card:

| List item | Switch |
|---|---|
| Spiral DVD Chaos | the Chaos core drifts and bounces off the screen edges (0.5 px/frame) while it fires Fuse's Spiral |
| Desperation snake | a second bone snake once the Chaos core drops below 500 HP |
| Plus or minus speed | per regular enemy type faster (125-150 % speed) or slower (50-75 %), shown as +Sp / -Sp; Creaking Skull, Manticore, Great Armor and Big Golem with one roll for their common enemies and their boss fight, every other boss never; mild and wild profiles |
| Windy / bouncy arenas, Boss swarms | Xanthus's room modifiers and swarms of Ghosts, Winged Skeletons, Medusa Heads or (since 2026-11-06) Zombies, as four boss challenges since 2026-10-22: Creaking Skull, Manticore, Great Armor and Big Golem, each with a random swarm and a windy-or-bouncy arena (the generic per-boss switches, and the Legion and Balore challenges, are retired) |
| Double Balore (second round) | retired on 2026-10-20 after the play-test (never on any more; replaced by Double Balore (stacked)) |
| Double Balore (stacked) | a second Balore (100 % HP) exactly on top of the first from the start, not mirrored: one face, every hit reaches both; the bodies stay in step (one face: the eye is the one shared target) while each pair of fists punches on its own timing (the second one's fists draw their strikes from their own per-seed random stream, so the two fists of a side meet only by chance; both turn to the second phase together); palette guards in his code; in the second phase both fire their eye beams at once, each at the game's own rate, and every beam and floor flame appears (particle slots take the overflow, the purely visual smoke is thinned, each pixel-identical sprite is drawn once, and where a screen line still holds more sprites than the GBA can draw the purely visual ones are left out of that frame); one orb and one soul after both (experimental test build; replaces the side-by-side version, whose first phase was not beatable) |
| Double Headhunter | two at once, the copy with 100 % HP, one orb and one soul when both are dead (experimental) |
| Hard-mode Death | his sickles at the hard-mode rate (Harder and Hardest selectable) |
| Death phase 2: sickles | not a list item (the user's idea): his homing sickles keep coming in his second form (every 64 frames), drawn from their own copy of their tiles; they break when he dies (experimental). Replaces Death phase 2: double and +25 % speed (retired on 2026-10-22) |
| Legion: tough corpses, early lasers | the Legion item since 2026-10-22: the corpses off his shell with 500 HP (at most four, as in the game), all three laser arms at the first shell break (experimental) |
| Graham always faster | retired on 2026-10-22: Graham's speed-up is Kaizo Graham's final form |
| Second Julius | a twin with 500 HP joins at 500 HP (or a share of Julius's HP, or a one-time refill); both drawn from the right graphics (they take turns when their frames need different graphics pages) |
| New weapon at every boss kill | fixed per seed by boss (route-dependent, since 2026-10-24; by kill number as an option), Julius and Graham count, never an OP weapon, every weapon of the pool with its vanilla stats, mirrored into the QoL gear reset |

Not on the list, its own switch beside the weapon: **New armor at every boss kill** (2026-10-24): a body armor per boss
kill, fixed per seed by boss, from Fuse's starting-armor tier without the starting armor and the five Top armors
(accessories never change); its name pops up after the weapon's, and the QoL gear reset returns to it. The weapon, the
armor, both or neither can be on.

Also its own switch, off in every preset (the ruleset keeps the game's value): **Curse damage** (2026-10-25): one of
Soma's Curse hits (Muramasa, the Siren soul, a weapon Fuse gave the Curse element) on a Curse-weak enemy adds 1-50 % of
the enemy's current HP instead of the game's 25 %, set or rolled per seed. And **Curse of Scimitar** (2026-10-28): while
Soma holds the Scimitar he is cursed (the curse an Ectoplasm gives: his MP drains), until he replaces it.

Also its own switch, off in every preset: **JB-X** (2026-11-07, experimental), after fusecv's JB-X patch for Fuse
("Julius Belmont - X", after the SA-X of Metroid Fusion): Julius hunts Soma. About two and a half seconds after Soma
enters a room, Julius appears on the spot where Soma stood and fights at once: in every room but the boss and warp
rooms, in one room per area (13 areas, the Underground Cemetery among them) or in the rooms of one area, rolled per
seed and named in the spoiler. Beaten, he burns away like a common enemy (no QoL gear reset) and stays away from that
room (or area) for the rest of the seed, also after a save and a reload. Our own code; fusecv's IPS is not needed
(the page flags it when it is loaded too).

And **Headhunter: all forms at once** (2026-11-07, experimental, its own switch, off in every preset): right after her
intro two more Headhunters appear and change into her second and third form, so the lady, the flying hag and the lizard
fight together. Each has a single bar (her full HP by default, a share can be set) and dies at its end instead of
changing form; one orb, one soul and the EXP come with the last death. Her graphics leave room for only one of the hag's
and the lizard's pages, so where both need the same part of it they flicker (every frame by default, or every second
frame for less slowdown). Double Headhunter is off while it is on.

Not on the list, its own switch: **Kaizo Graham (fusecv)**, fusecv's Kaizo Graham patch (new fireball patterns, quicker
phase 1), the published relink objects linked unchanged at fixed addresses (no relayout, so it works after Fuse and
the QoL patch), plus Graham's final form at +25 % speed. It needs fusecv's `graham_kaizo20250930.tar`, which the site
includes (`vendor/diamond/kaizoGraham/`; the earlier 0927 version is loaded in the card); the dev-only test preset
"Test: Kaizo Graham" starts a test build at Graham.

* **The DiamondSoul ruleset**: the preset **DiamondSoul** in the preset list is Fuse's IronSoul settings plus weapon
  stat randomization (starting weapon spared), the IronSoul QoL patch, the Symphony of the Colors palette, then the
  DiamondSoul ruleset (15 mods since 2026-10-22, 16 since 2026-10-24): Spiral DVD Chaos, the desperation snake, the +Sp / -Sp speed rolls
  (wild), a random swarm and a windy-or-bouncy arena for Creaking Skull, Manticore, Great Armor and Big Golem, Double
  Headhunter, Hard-mode Death with sickles in his second form too (at the normal-mode rate), Legion with tough corpses and early lasers, Double
  Balore (stacked), Kaizo Graham (final form +25 %), the second Julius with 500 HP and a new weapon and a new body
  armor at every boss kill. The card preset "DiamondSoul ruleset" is the same DiamondSoul part alone. Rules, settings and status: [docs/DIAMONDSOUL.md](docs/DIAMONDSOUL.md), "DiamondSoul
  rules".
* **Opt-in and testable**: all mods are off in the other presets; every mod that is not retired is in the ruleset
  (except Curse damage, which the ruleset keeps at the game's value, Curse of Scimitar, JB-X and Headhunter: all forms
  at once) and has its own switch (the experimental boss mods also a dev test preset). Every mod shows a test-status badge (*untested*, *emulator smoke-tested*,
  *human-tested*: only the user sets the last one) and a route in the **boss gym** (hold L+R, pick a boss, Down) to
  reach its fight in seconds. The gym is a switch on the public site too (bottom of the DiamondSoul card, "Practice"),
  for practising the boss challenges; a ROM with it is named `-DSTEST` and is never for races.
* **DVD Coppersoul**: a combined preset that is CopperSoul 2026 plus Spiral DVD Chaos and nothing else (no desperation
  snake; the DiamondSoul card's "Spiral DVD Chaos only", markers recomputed). Of the presets that match a
  setting, one with its own DiamondSoul layer is named first, so it shows as "DVD Coppersoul", not "CopperSoul 2026".
* **Status**: every mod is implemented, passed the headless emulator smoke tests (alone and all together) and is
  human-tested (2026-10-24), except New armor at every boss kill (added 2026-10-24), Curse damage (added 2026-10-25) and
  Curse of Scimitar (added 2026-10-28): emulator smoke-tested, not human-tested yet; JB-X (added 2026-11-07):
  emulator smoke-tested, alone and in the full all-mods emulator run (2026-11-07), not human-tested yet; and Headhunter:
  all forms at once (added 2026-11-07, fixed the same day after the site owner's first play-test: frozen copies,
  garbled graphics): emulator smoke-tested on twelve test builds and graphics-checked on six, not human-tested yet (it is not
  in the all-mods run: it switches Double Headhunter off).
* Random parts are rolled per seed (the same for every player) and spelled out in the spoiler; with DiamondSoul the
  naming-screen markers are recomputed over the final ROM, so they show the DiamondSoul settings (never the palette).
* Full guide, per-mod test procedures and status: [docs/DIAMONDSOUL.md](docs/DIAMONDSOUL.md); design and evidence:
  [docs/DIAMONDSOUL-DESIGN.md](docs/DIAMONDSOUL-DESIGN.md); the headless emulator: [docs/EMULATOR-TESTS.md](docs/EMULATOR-TESTS.md).

## Credits

The page credits everyone below in a strip right under its header and in full in its footer (`src/app/credits.ts`),
and the site ships `CREDITS.txt`. The permission of fusecv, dacoyaqi, JonataGuitar and Xanthus to publish their work
on the site is recorded in `vendor/PERMISSIONS.json` (2026-10-23). Masked Dedede's permission for their version of the
palette is not confirmed yet; by the site owner's decision of 2026-11-08 it stays in the build, as the default palette,
under JonataGuitar's permission for v1.0 meanwhile.

* **fusecv** made the randomizer, [Aria of Sorrow Randomizer 2](https://aosrando.surge.sh/). The site uses its
  [beta](https://aosrando.surge.sh/beta/) (20260913): the beta's original, unmodified code does the randomizing here
  (run through a thin adapter); the relinker for `.o`/`.tar` patches is our own port of it.
* **dacoyaqi** made the [CopperSoul QoL patcher](https://coppersoulqol.surge.sh/). This project re-implements it;
  the pre-assembled code templates, tables and graphics are extracted from the original.
* **JonataGuitar** made the palette mod **Symphony of the Colors** v1.0 that the Palette option applies. Every color
  v1.0 changes is their work; the patch file is their unmodified BPS patch.
* **Masked Dedede** made **Symphony of the Colors (Masked Dedede’s version)**, based on v1.0 by JonataGuitar: the
  default palette. The 2,617 colors it changes beyond v1.0 and the extra sprite sheet it edits are their work; the
  rest is JonataGuitar's v1.0.
* **abyssonym** wrote the original Aria of Sorrow randomizer that Fuse's builds on.
* **Xanthus** made *Aria of Sorrow Reprise* (`aos_patches`): DiamondSoul's windy and bouncy arenas are our port of
  its room modifiers, and the per-frame hook, the double enemy update behind the speed mods and the safe moment for a
  weapon swap are ideas from it (our own code). The repository has no licence; the room-effect code is published
  with Xanthus's recorded permission (`vendor/diamond/`).
* **fusecv** also made the Kaizo Graham patch and fights (fusecv's code, linked unchanged, published with fusecv's
  recorded permission: `vendor/diamond/kaizoGraham/`), had the desperation-snake idea and made Spiral Chaos, which
  Spiral DVD Chaos builds on; the +Sp / -Sp tags follow fusecv's +Hp / -At style; and fusecv had the JB-X idea and
  made the original JB-X patch for Fuse (`aos_jb-x.ips`), which DiamondSoul's JB-X follows with our own code (the patch
  is not shipped). **dacoyaqi**'s QoL gear reset is what the weapon-per-kill mod mirrors.
* **LagoLunatic**'s DSVEdit (MIT) documented data formats and labels used during the DiamondSoul research (nothing of it
  ships).

*Castlevania: Aria of Sorrow* belongs to Konami. Use your own legally dumped ROM.

## Private files

The site is not made or endorsed by the original authors. Please report problems to this project, not to them.

The web builds take the authors' material only from `vendor/` (see `vendor/README.md`). The project folder holds
more of it, for development only: the downloaded originals in `research/`, the QoL patcher's Shanoa graphics as
extracted (`vendor/qol/shanoa-s2.json`: about 90 % of their bytes are the game ROM's own, so builds load
`vendor/qol/shanoa-s2-diff.json`, only the changed bytes, and take the rest from the player's ROM), and raw dumps of
the QoL patcher's data and writes in the git-ignored `tools/re/out-*/` folders (`tools/re/qol-blobs.js`,
`tools/re/qol-diffmap.js --bytes`). The RE notes in `docs/re/` keep only addresses, lengths,
SHA-1s and disassembly text. `vendor/PERMISSIONS.json` lists every private path under `privatePaths`. Leave
them out of any public repository or upload; `node tools/check-public-release.mjs --repo <copy>` checks a prepared
copy (exit 1 lists what must go).

## Quick start

The project ships a portable Node 22 in `.tools/node`; dependencies are already installed in `node_modules/`.

```bash
# Git Bash
export PATH="$PWD/.tools/node:$PATH"
# PowerShell:  $env:Path = "$PWD\.tools\node;$env:Path"

npm run dev                      # http://localhost:5173/  then load your ROM with the file picker
```

To skip the file picker during development, point `AOS_ROM` at your own ROM and open `/?devrom`:

```bash
AOS_ROM="C:/path/to/Castlevania - Aria of Sorrow (USA).gba" npm run dev
# open http://localhost:5173/?devrom   (also works with a share link: /?devrom&seed=...)
```

`/__dev/rom` (which serves that file) exists only in the dev server, never in a build. The expected ROM is the clean
USA dump: CRC32 `35536183`, Fuse checksum `0x8EC1D811`. Other files only produce a warning, as in the originals.

**Dev server safety.** Vite is pinned to 5.4.21, the newest 5.4.x release, which contains the fixes for the
known dev-server advisories of the 5.4 line (CVE-2025-24010 permissive CORS; CVE-2025-30208, -31125, -31486,
-32395, -46565 and the later Windows backslash variants: `server.fs` bypasses such as `/@fs/<any file>?import&raw??`).
Vite 5.4.10, used before, had all of them: unguarded, any website you visit while `npm run dev` runs could read
files from your disk, the ROM included. The guard below stays as a second layer.
`vite.config.ts` therefore listens on `localhost` only, sends no CORS headers (`server.cors: false`), and runs a
guard before Vite's own middlewares: it refuses foreign `Host` headers (DNS rebinding), cross-site requests other
than page navigations, cross-origin WebSocket connections, the double-`?`, `#` and backslash request forms, and
files outside the project, in dotted paths (`.dev-rom-path`, `.env`, `.tools`) or with ROM/save/key extensions.
`tests/e2e.test.ts` checks this against a live server. Keep the guard after future Vite upgrades, and stop the
dev server when you do not need it. Restart a running dev server after Vite is upgraded: an old server process
serves the new client files, and the page stays blank (`__WS_TOKEN__ is not defined` in the console).

Other commands:

| Command | What it does |
|---|---|
| `npm run typecheck` | `tsc --noEmit` over `src/` and `tests/` |
| `npm run build` | typecheck, then `vite build` into `dist/` (open it from any static web server) |
| `npm run preview` | serve `dist/` locally |
| `npm run build:public` | the public site, into `dist-public/` (no source maps); **refuses** unless every component in `vendor/PERMISSIONS.json` has a recorded permission (all have since 2026-10-23). Run `npm run typecheck` first: it does not typecheck |
| `PUBLIC_BUILD=1 npx vite build` | the public build without the guard: each component comes from `vendor/` if it has a recorded permission, otherwise from `vendor-stub/` (a deliberate partial build) |
| `node tools/extract-qol-shanoa-diff.mjs [--check]` | rewrite (or check) `vendor/qol/shanoa-s2-diff.json`, the Shanoa graphics without the game's own bytes, from `shanoa-s2.json` and your clean ROM |
| `node tools/check-public-release.mjs --repo <dir>` | lists files in a copy of the repository that must not be published (`privatePaths`); exit 1 if any |
| `npm run ds:build` / `npm run ds:check` | assemble the DiamondSoul sources (`src-asm/diamond`, armips in `.tools/`) into the checked-in templates / prove they are up to date |
| `npm run ds:alloc` | the DiamondSoul allocation check against every Fuse and QoL write (`tools/re/diamond/ds-alloc-check.mjs`) |
| `npm run emu:build` / `npm run emu:check` | build the window-free mGBA test runner from the pinned official source / check it ([docs/EMULATOR-TESTS.md](docs/EMULATOR-TESTS.md)) |
| `npm run emu:all-roms -- --out <dir>` then `npm run emu:all -- --dir <dir>` | every DiamondSoul mod at once: test ROMs, then every boss-gym fight for 1800 frames in the headless emulator (screenshots, JSON report) |
| `node tools/emu/scripts/ruleset-roms.mjs --out <dir>` then `node tools/emu/scripts/ruleset-smoke.mjs all --dir <dir>` | the DiamondSoul ruleset on three seeds: the production ROM boots, every boss-gym fight for 1800 frames, both swarm and arena effect at once for the five bosses, the twin, weapon grants, the Chaos mods and Kaizo Graham's final form ([docs/EMULATOR-TESTS.md](docs/EMULATOR-TESTS.md) 9c) |

## Tests

Agents and workflows run tests only through the check commands, which share the machine through a slot lock, run in a
snapshot of the tree and print one result line: `npm run check:quick` after a change, `npm run check:mod -- <mod>`
before a hand-off, `npm run check:full` at the end of a round, `npm run check:reference` (every cache off) before a
hand-off to the user. [docs/TESTING.md](docs/TESTING.md) explains them, who runs which, and how to clear the caches.
Plain vitest still works for a person at the keyboard:

```bash
AOS_ROM="C:/path/to/Castlevania - Aria of Sorrow (USA).gba" npx vitest run     # everything (about 15 minutes)
npx vitest run                                                                  # without a ROM: ROM suites are skipped
npx vitest run tests/e2e.test.ts                                                # one file
```

The tests compare our code with the **original tools**, which run unmodified under `tools/re/` (Fuse's bundle in
jsdom or `node:vm`, the QoL bundle in jsdom), and with the real-ROM golden hashes in `docs/re/golden/`.
`tests/e2e.test.ts` is the end-to-end proof: our whole stack against the two originals composed by hand, for the
combined presets in both orders, Fuse-only presets, random settings, relink cases, IPS patches and output file
names. Without a ROM it still checks the public build's per-component vendor resolution, that no undeclared file
carries QoL templates or graphics, and the dev-server guard. The DiamondSoul suites (`tests/diamond-*.test.ts`)
check every mod on the real ROM, all mods at once (`tests/diamond-all.test.ts`), the templates, links and UI; when
the headless emulator runner is built (`.tools/mgba`), they also boot test ROMs in it (no window opens).

| Variable | Effect |
|---|---|
| `AOS_ROM=<path>` | enables every test that needs the ROM (read at run time; nothing derived from it is written into the project) |
| `AOS_TEST_TIER=quick\|full\|exhaustive` | the test tier (default full: exactly the suite; `quick` samples seeds and cases for the inner loop; `exhaustive` runs more): every sample size is set in `tests/tier.ts`, and `tests/tier-inventory.test.ts` fails if the full tier shrinks against `tests/inventory/full-tier.json` ([docs/TESTING.md](docs/TESTING.md) 3) |
| `AOS_EMU_TIER=quick\|full` | the emulator tier (default full); `quick`: all-mods fights of at most 600 frames with an early stop, one ruleset seed, gym fight starts loaded from earlier walk-ins (`AOS_EMU_FIGHT_STATES=use\|off\|refresh\|verify`; stored in `%LOCALAPPDATA%\aos-diamondsoul-cache\emu-fight\`) ([docs/EMULATOR-TESTS.md](docs/EMULATOR-TESTS.md) 14) |
| `FUSE_FULL=1` | `tests/fuse.test.ts` runs all 600 golden preset runs and 318 option runs instead of a sample (about 15 minutes) |
| `QOL_FUZZ=<n>` | QoL random combinations: n on the real ROM, n/5 on a synthetic ROM, n/10 per Fuse output (default 500) |
| `RELINK_FUZZ=<n>` | random relink object sets compared with the original relinker (default 30) |
| `E2E_RANDOM=<n>` | random settings combinations in `tests/e2e.test.ts` (default 30). These four override the tier's size in any tier; `check:full` removes them |
| `AOS_EMU_OUT=<dir>` | where the emulator tests put their temporary ROMs and screenshots (outside the project; default: the system temp folder) |
| `AOS_TEST_WORKERS=<n>` | test files run at once (default 2, sized for 4 threads / 8 GB; `--maxWorkers` on the command line wins). All files run in one pass; the emulator files run one at a time beside the others (`tests/setup/emu-lane.ts`: each holds the machine-wide `emu-file` slot of `tools/lib/slots.mjs`, `AOS_EMU_SLOTS` of them, default 1, lock files in `%TEMP%\aos-slots`, `node tools/lib/slots.mjs --status` shows them; `AOS_EMU_LANE=off` turns the lane off), and every runner also takes the machine-wide emulator slot of `tools/emu/emu-slot.mjs`. The file order interleaves the emulator files with the others (`tests/setup/lane-sequencer.ts`), planned with each file's last own time, kept in `%LOCALAPPDATA%\aos-diamondsoul-cache\vitest-file-times\` |
| `AOS_REFERENCE=1` | the reference run: turns off every speed-up below (as does `AOS_CACHE=off`); tests then do exactly the unmemoized work |
| `AOS_FUSE_V8_CACHE=use\|refresh\|off` | V8 code cache for our Fuse engine's bundle instances (docs/FUSE-ENGINE.md §9); stored outside the project in `%LOCALAPPDATA%\aos-diamondsoul-cache\fuse-v8\` (Linux: `~/.cache/aos-diamondsoul-cache/fuse-v8/`; or `$AOS_CACHE_DIR/fuse-v8`); delete that folder to clear it |
| `AOS_FUSE_MEMO=use\|verify\|off` | the DiamondSoul and palette files reuse Fuse's result for a repeated request inside one file (`tests/helpers/memo-fuse.ts`; in memory only); `verify` also runs every reuse live and fails on any difference |
| `AOS_IDENTITY_MEMO=use\|verify\|off`, `AOS_QOL_CRC_MEMO=use\|verify\|off` | the same for `identifyRom()` in `e2e`/`pipeline` (`tests/helpers/rom-identity.ts`) and for the QoL oracle's CRC32 of its input (`tools/re/qol-headless.js`; in memory only) |
| `AOS_ORACLE_CACHE=use\|off\|refresh\|verify` | the original tools' outputs (Fuse `generate`, the relinker, the combo oracle, the QoL page) are reused for unchanged inputs: every input of a call is in its key (the oracles' code, bundles, packages, environment and the request), our code always runs live, about 5 % of hits are re-run live each run (`AOS_ORACLE_CACHE_RATE`), `verify` re-runs every hit; stored outside the project in `%LOCALAPPDATA%\aos-diamondsoul-cache\oracle\` ([docs/re/oracle-cache.md](docs/re/oracle-cache.md)) |
| `AOS_EMU_CACHE=use\|off\|refresh\|verify\|gate` | the emulator caches (`tools/emu/cache`; per cache `AOS_EMU_VERDICT_CACHE`, `AOS_EMU_STATE_CACHE`): a scenario's passing verdict is reused when the ROM bytes, the harness code (its whole import closure), the runner, the settings, the arguments and every file the run read are unchanged - only after two live runs gave the same report (the determinism gate), never for a failure, and inside a test only once that test passed; boots of a ROM are kept as savestates across runs. About 5 % of hits are re-run live each run (`AOS_EMU_CACHE_VERIFY_RATE`), `verify` re-runs every hit; a failed run leaves a repro bundle. Stored outside the project in `%LOCALAPPDATA%\aos-diamondsoul-cache\emu-*\` ([docs/EMULATOR-TESTS.md](docs/EMULATOR-TESTS.md) 13) |

The test helpers above write only outside the project, under `%LOCALAPPDATA%\aos-diamondsoul-cache\` (Linux:
`~/.cache/aos-diamondsoul-cache/`, or `$XDG_CACHE_HOME/aos-diamondsoul-cache/`; or
`AOS_CACHE_DIR`): `fuse-v8\` (compiled code of the vendored Fuse bundle, at most 4 files of ~2 MiB) and
`vitest-file-times\` (one tiny JSON per test file). Neither holds anything derived from the ROM; delete either
folder to clear it. The in-file memos (`AOS_FUSE_MEMO`, `AOS_IDENTITY_MEMO`, `AOS_QOL_CRC_MEMO`) live in memory only.
The oracle cache's `oracle\` folder does hold ROM-derived data (the originals' outputs, as diffs against the input):
it never leaves that folder; `npm run check:cache -- --clear oracle` or `node tools/re/cache/oracle-cache.cjs --clear`
clears it ([docs/re/oracle-cache.md](docs/re/oracle-cache.md)).
The emulator caches hold ROM-derived data too (reports and savestates of test ROMs, and the ROMs of failed runs in
repro bundles; quick-tier fight starts), only in `emu-verdicts\`, `emu-state\`, `emu-repro\`, `emu-repro-run\`,
`emu-index\` and `emu-fight\` there;
`npm run check:cache -- --clear emu-verdicts` (or `emu-state`, ...) clears one folder, `npm run check:cache -- --clear`
everything ([docs/EMULATOR-TESTS.md](docs/EMULATOR-TESTS.md) 13).

The vendor extractors and the schema generator can verify their output: `node tools/extract-qol-vendor.mjs --check`,
`node tools/extract-fuse-relink-data.mjs --check`, `node tools/gen-schemas.mjs --check`.

## Project layout

```
index.html, src/main.tsx        app entry
src/app/                        React UI (our own design and wording)
src/core/                       settings schemas, presets, share links, ROM identity, pipeline, compatibility checks
src/engines/types.ts            shared contracts between UI, core and engines
src/engines/fuse/               Fuse adapter (runs the original bundle; Node + Web Worker) and XML parser for its data
src/engines/fuse/relink/        our port of Fuse's relinker (.o / .tar patches)
src/engines/qol/                our CopperSoul QoL re-implementation
src/engines/palette/            palette mods: our BPS / IPS appliers and sheet edits, the merge into the randomized ROM, the patch loader
src/engines/diamond/            DiamondSoul engine: allocation map, writer, pre-checks, one file per mod (mods/), templates
src/core/diamond/               DiamondSoul settings: mod registry, link codec, presets, marker recompute, test status
src-asm/diamond/                DiamondSoul assembly sources (armips; the runtime core and each mod's code)
vendor/                         third-party material (Fuse bundle, relink site lists, QoL templates and graphics, palette patch,
                                Xanthus-derived DiamondSoul room-effect templates)
vendor-stub/                    public-build stand-ins without third-party material
tools/                          vendor extractors, schema generator, public-release and repository guards, DiamondSoul
                                template build (build-diamond.mjs)
tools/emu/                      window-free mGBA test runner (built from the official source) and the emulator scenarios
tools/re/                       reverse-engineering harnesses and oracles that run the ORIGINAL bundles
tests/                          vitest suites (differential tests against the oracles and golden data)
docs/                           architecture and module documentation; docs/re = reverse-engineering notes
research/                       downloaded originals (read-only input for the extractors and oracles; never published)
```

## Documentation

| Document | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | decisions, layout, module interfaces, pipeline, verification |
| [docs/FUSE-ENGINE.md](docs/FUSE-ENGINE.md) | how the original Fuse bundle runs without a DOM, worker protocol, performance |
| [docs/RELINK.md](docs/RELINK.md) | the relinker port, reproduced quirks and error messages |
| [docs/QOL-ENGINE.md](docs/QOL-ENGINE.md) | the QoL re-implementation and its vendor templates |
| [docs/SHARE-LINKS.md](docs/SHARE-LINKS.md) | share-link format (Fuse query + QoL query + our keys) |
| [docs/PALETTES.md](docs/PALETTES.md) | the Palette option: JonataGuitar's Symphony of the Colors v1.0 and Masked Dedede's version of it, the BPS applier, the merge rule, credit |
| [docs/UI.md](docs/UI.md) | component map, state model, UI decisions, dev workflow |
| [docs/DIAMONDSOUL.md](docs/DIAMONDSOUL.md) | the DiamondSoul layer: every mod, its parameters, how to test it, its status; the boss gym; links; markers; the mod-author contract |
| [docs/DIAMONDSOUL-DESIGN.md](docs/DIAMONDSOUL-DESIGN.md) | the DiamondSoul design and the ROM evidence behind it |
| [docs/EMULATOR-TESTS.md](docs/EMULATOR-TESTS.md) | the headless mGBA harness: build and provenance, protocol, watchdog, scenarios, results |
| [docs/TESTING.md](docs/TESTING.md) | the check commands (quick, mod, full, reference, matrix), who runs which and when, tiers, slots, snapshots, caches |
| [docs/PUBLIC-RELEASE.md](docs/PUBLIC-RELEASE.md) | the public site: permissions, what the build contains and leaves out, the release checks, hosting |
| [vendor/README.md](vendor/README.md) | what the third-party files are and where they come from |
| `docs/re/` | reverse-engineering notes for both originals (settings, pipeline, patches, logic, combination order) |

## Public release

The permissions of fusecv, dacoyaqi, JonataGuitar and Xanthus are recorded in `vendor/PERMISSIONS.json`
(2026-10-23, confirmed by the site owner; a link or quote can be added to each record). Masked Dedede's permission for
their version of the palette is not confirmed yet (it ships meanwhile: the site owner's decision of 2026-11-08). `npm run build:public` builds
the site, **DiamondSoul Randomizer**, into `dist-public/`: a static folder that runs from any web server or sub-path.
What it contains, the checks behind a release and the hosting notes: `docs/PUBLIC-RELEASE.md`.

A public build resolves each component on its own (`vendorAliases` in `vite.config.ts`, keyed by the components'
`buildAlias`): `@vendor/fuse`, `@vendor/fuse/relink-data`, `@vendor/qol`, `@vendor/palettes`, `@vendor/diamond` and
`@vendor/diamond/kaizoGraham` point into `vendor/` when every component behind them has a recorded permission,
otherwise into `vendor-stub/`, and the page then explains that the part is not included. The QoL files mix both QoL
components, so the QoL patch needs both permissions. A repository published alongside must leave out every
`privatePaths` entry of `vendor/PERMISSIONS.json` that is marked never-publish or lacks a permission (see "Private
files" above; `node tools/check-public-release.mjs --repo <copy>` lists them). Help texts on the page are our own wording. Fuse's option labels and value
names appear as functional identifiers (share links need the exact value names); whoever handles the release
should confirm that with fusecv. The Fuse adapter compiles the bundle with `new Function`, so a site
Content-Security-Policy must allow `'unsafe-eval'` for the worker.
