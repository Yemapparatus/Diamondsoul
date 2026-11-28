# DiamondSoul test strategy: "is it beatable by a human?"

Most DiamondSoul boss challenges are untested. Every mod therefore goes through three gates:

1. **Builds and applies.** Template self-check (`asm-build.mjs`), no overlap with Fuse/QoL sites (`taken-hooks.json`),
   code and data inside the DiamondSoul block (`free-space.json`).
2. **Smoke test.** The ROM boots and reaches the modded boss. The mod's code runs without a crash, freeze, softlock or
   entity-slot exhaustion. This can be automated (section 3), but nothing for it is installed yet.
3. **Human test.** A person beats the boss with a realistic loadout. Only a human can decide this, so the tooling
   makes retries fast (section 1) and records each attempt (section 2).

A mod moves from *untested* to *smoke-tested* to *human-beaten (reference loadout)* to *tuned*. The UI should show
this status next to each DiamondSoul switch, so the user can tell finished mods from experiments.

## 1. DEBUG "boss gym" (boss test start)

This is a DEBUG-only DiamondSoul option. It is hidden outside dev builds, never part of a race share link, and adds
"-DSTEST" to the ROM name. It puts the tester in front of a chosen boss with a chosen loadout, and lets them retry
in seconds.

### 1.1 How the game starts and moves the player (VERIFIED, aos-kb.md 5 and 8)

* New game: `Init_Player` `0x08014548` (new-game path when level `0x02013279 == 0`) equips the starting gear and sets
  the load position. Save sector/room `0x0200009E/9F` := 0 at `0x080145C2`-`0x080145CB`, camera
  `0x02000334/6` := (0x110,0x230), player `0x02000338/A` := (0xD0,0x6F). Fuse's CharInitHook takes over
  `0x080145E4`-`0x080145EB` (returns to `0x080145EC`), and its starting-weapon option writes the immediates at
  `0x08014576/7E`.
* Teleport at any time (Fuse's telestart does this, VERIFIED from its code): room pointer to `0x020003F8`,
  `x | y<<16` (room pixels) to `0x020003FC`, 0 to `0x02000400`, then 8 to `0x02000064`. Do not do this during a
  boss fight (`0x0200042C & 2`).

### 1.2 Recommended mechanism: teleport from the per-frame hook

This needs no change to `Init_Player`, so it cannot collide with Fuse's CharInitHook or StartingEquipment. It works
on a fresh game and on any save.

1. **Trigger.** Run in the DiamondSoul frame dispatcher (`0x08043104` hook, toolchain.md). Fire only when game state
   `0x02000010 == 4`, menu state `0x02000064 == 1`, input not locked (`0x0200001B == 0`) and no boss fight
   (`0x0200042C & 2 == 0`).
   * **Auto:** once on the first in-game frame of a new game. Mark it done in DiamondSoul RAM (signature + flag at
     `0x0203F000+`).
   * **Hotkey:** hold **L+R+Down for 60 frames**, then teleport and re-apply the loadout. While holding L+R+Down,
     tap Left/Right to step the target through the boss list (`PlaySound` `0x080D7910` as feedback). Do not use
     Select: Fuse's telestart fires on L-held + Select, and the QoL Doppelganger uses Select and Up+Select.
2. **Loadout**, applied before the teleport:
   * Gear: set owned counts (`0x020132B4+id`, `0x020132EF+id`), then `EquipInitialItems` `0x0804B26C` with r0 = 2
     weapon / 0 armor / 1 accessory and r1 = id. It recalculates stats itself.
   * Souls: set ownership nibbles `0x0201331C..` and equip red/blue/yellow `0x02013269..6B`. Set ability souls
     (`0x02013392..` nibbles, equipped bits `0x02013396`) so movement matches the planned route (double jump,
     slide, ...).
   * Level: write XP `0x0201328C`, then call `Player_Level_Up` `0x08033CAC` (r0 = `0x0201325C`) until it returns 0.
     Fuse patches this function for `levelexp`, so the active curve applies automatically. With `Lvl1` the level
     stays 1, which is intended. With `BossLevels4/6` the level comes from the boss flags set in the next step.
   * Boss flags `0x0200037E`: set the bosses "already beaten" in the chosen route and **clear the target's bit**, so
     the boss spawns again. Boss create functions read these flags (45 sites, aos-kb.md 6.1). For Graham with the
     QoL "All bosses" option, all pre-Graham bits (0x9C72) must be set or his door pushes back.
   * Refill HP/MP (`0x0201327A` := `0x0201327E`, `0x0201327C` := `0x02013280`).
3. **Destination.** Compute it in the browser from the **final ROM** (after Fuse and the QoL), because boss shuffle,
   area rando and door rando rewrite door records (aos-kb.md 6.1). For each target boss room, take every door record
   whose destination is that room. Its source room is an antechamber. Look up the boss-door entity (special object
   0x02 whose var B = the boss's flag bit) in that antechamber and place the player about 40 px from it on the room
   side, same y. Store `(room pointer, x, y)` per boss in the DiamondSoul parameter block. Vanilla starting points
   from the scan: Creaking Skull 0:9 door (504,1440), Manticore 1:5 (504,672), Great Armor 2:16 (8,416), Big Golem
   3:15 (8,416), Headhunter 4:6 (232,160), Death 6:19 (8,160), Legion 7:36 (232,160), Balore 8:5 (8,672), Graham 9:1
   (504,160). Julius's doors are inside his room 5:6, and Chaos (11:20/11:22) has no doors: teleport straight into
   the room. **The exact x/y must be calibrated once per boss in an emulator** (entity y is the door's reference
   point; INFERRED).
4. **Retry loop.** Die, load the save or start a new game, hold the hotkey, and you are back at the door with the
   same loadout. With QoL Softcore the boss-entry autosave keeps working, and the gym simply overrides the position
   again.

Alternative, not recommended: patch `Init_Player`'s new-game block (`0x080145C2`-`0x080145E3`, free; the QoL and
Fuse sites are adjacent, so keep 8 bytes of distance from `0x080145E4`) to load directly into the antechamber via
`0x0200009E/9F` and the four position words. It works only for new games, and it needs sector/room indexes and
camera positions that boss shuffle invalidates.

### 1.3 Story-state caveats (open, check in the emulator)

* Graham and Julius have story cutscenes and flags (`0x02000340` event flags; Fuse's CharInitHook writes `0x4001`
  there for its start options). Teleporting past the story may skip or break their pre-fight events. Check this first
  for these two bosses.
* Chaos is normally reached by a warp. A direct teleport into 11:20/11:22 has to be tested, together with Double
  Chaos (which re-points both rooms' entity lists).
* Julius mode (`0x02013266`) is out of scope: the gym assumes Soma.

### 1.4 Reference loadouts (human-beatable means "with these")

Use loadouts a real DiamondSoul run would have at that boss. Proposed default, for the user to adjust (CopperSoul 2026 baseline: `levelexp=BossLevels6`,
`startweap` tiers; fuse-logic.md 11-12):

| Stage | Bosses | Level | Weapon tier | Souls |
|---|---|---|---|---|
| early | Creaking Skull, Manticore, Great Armor, Big Golem | 1-3 | starting tier (RandLowMid, e.g. Claymore / Spear) | starting red soul, no guardian |
| mid | Headhunter, Death, Legion, Balore | 3-6 | RandMid (e.g. Osafune, Battle Axe) | 1 bullet + 1 guardian of mid value |
| late | Julius, Graham, Chaos | 7 | RandHighTop (e.g. Balmung, Muramasa) | full movement, typical Chaos souls |

Each mod and boss pair gets at least 5 attempts from an experienced player with the reference loadout, plus 3 with a
weak loadout (starting knife, level 1) to bound the difficulty. Pass criteria:

* at least 1 win in 5 attempts with the reference loadout;
* no damage pattern that is unavoidable *and* exceeds max HP over the fight (record a video or savestate when one is
  suspected);
* no softlock: the boss always spawns, the door re-opens, and the soul/orb appears;
* no crash, slowdown or flicker beyond vanilla levels (swarms and double bosses share 46 room slots, 135 particle
  slots and 4 room OBJ palettes; aos-kb.md 3).

Run every boss test on the baseline settings (Fuse `CopperSoul2026` plus QoL `CopperSoul`). Chaos mods additionally
run with `chaos=Double` and `chaos=Spiral` (separately, never both), `eyes=RespawnClassic` and `enemystat=Random`.
Swarm mods additionally run with `enemy≠Vanilla`: Fuse's pickup-reserve placeholders occupy room slots.

## 2. Recording attempts

`tools/re/diamond/emu/ds-boss-test.lua` is for mGBA 0.10+ (Tools > Scripting; the user's installed mGBA 0.10.2 has
it). It is read-only. It detects the boss fight (`0x0200042C & 2`), finds the boss entity in the room slots, and logs
one line per attempt to the console and to `ds-boss-tests.csv`: boss, win/death/left, seconds, hits taken, damage
taken, lowest HP, boss HP left. Paste the CSV into the mod's test record. *Not yet run*: confirm on the first test
that the win/death detection matches what happened on screen.

## 3. Automated smoke tests without a GUI: what is realistic

**Built (2026-10-18):** the headless harness of option B exists (`tools/emu`, mGBA 0.10.5 from the pinned official
source; docs/EMULATOR-TESTS.md). Every DiamondSoul mod has an emulator smoke script, and `tools/emu/scripts/
diamond-all-smoke.mjs` runs every boss-gym fight with all mods on (84 of 84 passed, 2026-10-19). The boss gym of
section 1 is implemented as designed with a camera-aware teleport (docs/DIAMONDSOUL.md "Testing with the boss gym").
The text below is the plan as written before.

**Constraint.** Nothing may open a window on the user's desktop.

| Option | Status on this machine | Verdict |
|---|---|---|
| mGBA Qt (`mGBA.exe` 0.10.2) and `mgba-sdl.exe` in `C:\Program Files\mGBA` | installed | GUI: excluded for automation. The Qt app's Lua scripting is good for the **human** tests (section 2). |
| BizHawk (`Desktop\Bizhawk`), no$gba debugger (zip in Downloads) | present | GUI: excluded |
| Official mGBA headless build | mGBA 0.10.5 Windows releases ship only the Qt/SDL frontends (GitHub API asset list) | not available as a binary |
| **libmgba built from official source + a ~200-line C harness** | needs the mGBA source (official GitHub, a few MB) and the installed CMake + Visual Studio. Configure with `-DBUILD_QT=OFF -DBUILD_SDL=OFF`. No window. | **Realistic.** Recommended once the user approves the source download (about 0.5 GB of disk for build output). |
| WASM mGBA in Node | official tree has no published Node package; third-party npm builds are not "official"; building needs emsdk (~1-2 GB, little free disk) | not realistic now |
| Pure-JS emulators (e.g. the archived gbajs) | accuracy unknown for AoS | not recommended |

Harness plan (`tools/re/diamond/emu/`, after approval):

1. `mCoreFind` / `loadROM` the patched ROM. Optionally load a savestate made once by hand at a boss door (mGBA
   savestates are portable between the GUI and libmgba).
2. Inputs come from a script: fixed sequences (walk through the door, jump and attack patterns) and seeded random
   mashing for N frames.
3. Every frame, check the following, and stop with a report on the first failure:
   * PC is in ROM or IWRAM and the BIOS has not halted;
   * the frame counter `0x02000000` advances;
   * game state `0x02000010` is 4 (5 means game over, which is a legitimate result, not a crash);
   * room-slot occupancy (non-zero `+0` in slots 0x1B..0x48) and particle-slot occupancy, with high-water marks;
   * boss HP (`+0x34` of the boss entity) and player HP;
   * the DiamondSoul RAM signature is intact.
4. **RAM validation for free-space.json.** Fill `0x0203F000`-`0x0203F7FF` with a pattern at boot, play scripted runs
   through many rooms and every boss gym target, and fail if any byte changes outside DiamondSoul's own writes. This
   turns the "INFERRED free" EWRAM range into VERIFIED. The same run checks that the language word `0x020004D0`
   stays 1, which `blTrampolines` relies on.
5. Output is a JSON report per mod/boss/settings combination, so a script can run the whole matrix (mods x bosses x
   baseline settings) unattended in minutes.

The harness proves "boots, runs, does not crash, softlock or exhaust slots, and the boss is damageable and
killable by a scripted bot with god-mode HP". It cannot prove human-beatability: that stays section 1.4.
