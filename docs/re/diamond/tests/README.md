# Human play-test results (DiamondSoul)

One CSV file per mod, named after its id: `chaosDvd.csv`, `juliusTwin.csv`, ... (ids in `docs/DIAMONDSOUL.md`,
"The mods"). Start a file from `_template.csv` and add one line per attempt. Pass criteria: `docs/DIAMONDSOUL.md`,
"Recording results".

| Column | What to write |
|---|---|
| `date` | the day of the attempt, `YYYY-MM-DD` |
| `mod` | the mod id (`chaosDvd`, ...) |
| `boss` | the boss as the gym names it (`Chaos core`, `Julius Belmont`, ...) |
| `settings` | the share link of the ROM (or the preset and seed); the spoiler's first lines name the build |
| `loadout` | the gym loadout (`early`, `mid`, `late`, `weak`) or "own" for a normal playthrough |
| `attempt` | 1, 2, 3, ... per boss |
| `result` | `win`, `loss`, `softlock`, `crash` or `slowdown` |
| `seconds` | length of the attempt |
| `hits_taken`, `damage_taken`, `min_hp`, `max_hp` | from the HUD or the logger |
| `boss_hp_left` | 0 for a win |
| `notes` | anything unfair or odd (unavoidable hit, graphics glitch, wrong music, ...) |

`tools/re/diamond/emu/ds-boss-test.lua` (mGBA GUI scripting) is meant to write the columns from `attempt` to
`boss_hp_left` (plus the room) into `ds-boss-tests.csv` next to mGBA. It is **untested**: it has never been run in
mGBA (the headless test runner has no scripting), so check its first lines against the HUD, or fill the columns by
hand. When the results meet the pass criteria, set the mod to `"human-tested"` in
`src/core/diamond/test-status.json` with a dated note; only you set that status.
