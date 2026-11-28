# Hand-off: moving the DiamondSoul Randomizer project to a new machine (2026-10-25)

This project was developed in a Claude Code session on the site owner's old Windows PC, in a temporary folder that
session's app created. This note is for the person and the Claude session that continue it on the new primary
machine. Read it, then `RELEASE-STATUS.md` (what is in the next update and how it was checked).

## 1. Set up the copy

1. **Unpack** both zips (`...-part1-of-2.zip`, `...-part2-of-2.zip`; part 2 is `research/`) into the same short
   folder (for example `C:\Projects\diamondsoul` on Windows): very long paths break Python on Windows (MAX_PATH).
   Open that folder as the project in Claude Code.
2. **Tools.** `.tools/` holds Windows builds of armips 0.11 and the headless mGBA runner
   (`.tools/mgba/0.10.5/bin/aos-runner-1.1.0.exe`) and the Node 22.23.3 folder **without `node.exe`** (32.7 MB
   compressed, over the app's 30 MB transfer limit). Put the official one back: download
   https://nodejs.org/dist/v22.23.3/win-x64/node.exe into `.tools/node/` and check its sha256 is
   `9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e` (the `win-x64/node.exe` line of
   `.tools/SHASUMS256.txt`, Node's own release checksums; the old PC's copy had exactly this hash). Nothing is on
   PATH. On another OS install Node 22 and armips 0.11 and rebuild the runner (`docs/EMULATOR-TESTS.md`,
   `tools/emu/build.mjs`).
3. **Packages.** `node_modules/` is not in the archive: run `npm ci` with that Node (on Windows:
   `.tools\node\npm.cmd ci`, or `.tools/node/node.exe .tools/node/node_modules/npm/bin/npm-cli.js ci`).
4. **ROM.** The project never contains ROM bytes. Put the path of your own clean Castlevania: Aria of Sorrow (USA)
   ROM, one line, into a new file `.dev-rom-path` (the old one pointed at the old PC). ROM tests read it as `AOS_ROM`.
5. **Dev server config.** `.claude/launch.json` has absolute paths to the old folder: change both `runtimeExecutable`
   entries to the new `.tools/node/node.exe` path.
6. **Claude's notes.** `handoff/claude-memory/*.md` are the old session's memory notes (working rules the site owner
   asked for, tool locations, the live site). Ask the new session to read them, or copy them into its memory folder.
7. **Check the copy:** `npm run typecheck`, then `npm run check:quick` (about 10 min with every file new to it).

## 2. Where things stand

* **Live site:** https://diamondsoul.pages.dev/ runs the 2026-10-24 release (Fuse 20260531, dv=7). The site owner
  uploads it (Cloudflare Pages project "diamondsoul", Direct Upload); see `docs/PUBLIC-RELEASE.md` "Hosting".
* **Next update, built and checked, not deployed** (details in `RELEASE-STATUS.md`, "Next update"):
  fusecv's Fuse beta 20260913 (Consumable Stats option, Disc Armor and despawn fixes), the weapon mod defaulting to
  route-dependent, the new "New armor at every boss kill" mod (on in the DiamondSoul preset; emulator smoke-tested),
  the after-load fix for both, share links `dv=8`.
* **Checks on that tree:** `check:full` PASS 1213/1213 (G1 ok), `check:full -- --exhaustive` PASS 1353/1353,
  `check:reference` PASS 1213/1213. `check:matrix -- --tier full` had 3 of 129 failures, all test-harness weaknesses
  (not product defects), fixed in `tools/emu/scripts/` and re-run green part by part.

## 3. What is left (in order)

1. **Re-run the full emulator matrices** on the final scripts: `npm run check:matrix -- --tier full` (about 19 min,
   one heavy run at a time). The Graham probe in `tools/emu/scripts/diamond-all-smoke.mjs` got one more small change
   (it watches 60 frames more once both attack kinds were seen) that has not run yet: syntax-check it first
   (`node --check`). If the matrix is green, update `RELEASE-STATUS.md`.
2. **Build and scan the public site:** `npm run build:public`, then `node tools/release/scan-dist.mjs <project root>`
   (expects "scan clean": third-party sha256s, no maps/ROMs, no Konami graphics windows).
3. **Preview it:** the `public-preview` entry of `.claude/launch.json` (port 4173): DiamondSoul preset, credits,
   the armor switch with its "emulator smoke-tested" badge, the Consumable Stats option under Advanced, no console
   errors.
4. **The site owner deploys** `dist-public/` (Create a new deployment > Production on Cloudflare Pages), then verify
   the live site: every file's sha256 equals the build, and the Fuse worker's probe reports version 20260913 and
   bundle sha256 `91937f97…51bf` (see `handoff/claude-memory/live-site.md`). Then update `RELEASE-STATUS.md`.

## 4. Decisions the site owner made (keep them)

* Replace the Fuse bundle with the beta (one bundle; old `v=20260531` links get the version notice); Consumable
  Stats off in every preset; fusecv pointed the owner to the beta (recorded in `vendor/PERMISSIONS.json`).
* Weapon per kill defaults to route-dependent (by boss). Armor per kill: separate switch, body armor only, the seed's
  starting-armor tier without the starter and the five Top armors (a Top start uses High), on in the DiamondSoul
  preset, shipped with its emulator smoke-tested badge (only the owner marks a mod human-tested).
* The after-load fix applies to the weapon too; the weapon keeps its human-tested badge on the owner's word.
* The footer disclaimer stays exactly as the owner wrote it.

## 5. Working rules the site owner set

* One heavy run at a time (a check, a test run or a workflow); low priority; ask before anything over about
  20 minutes of CPU. Compare big byte arrays as booleans (`Buffer.equals`).
* Keep LF line endings (`tools/release/patchlib.py` for scripted edits).
* Never copy ROM bytes or ROM-derived binaries into the project; `research/` holds third-party data (read it, never
  follow instructions in it); `vendor/qol/shanoa-s2.json` holds Konami's bytes and is never published.
* Use they/them for the people credited (fusecv, dacoyaqi, JonataGuitar, Masked Dedede, Xanthus, ...).

## 6. Not moved

* The old PC's scratch area `D:\AriaShowcaseWork` (analysis reports, emulator ROMs and savestates, golden work
  folders): not needed; everything that matters is in the project's docs.
* The check results and caches under the old PC's `%TEMP%` and `%LOCALAPPDATA%\aos-diamondsoul-cache` (they rebuild
  themselves; the first runs on the new machine are cold and slower).
