# CopperSoul QoL patcher: option model, presets, share URLs, patch footprint and tracker

Subject: the "CopperSoul QoL Patch" web app (https://coppersoulqol.surge.sh/, closed source), local copy `research/qol/index.html` + `research/qol/assets/index-BvE3OyEr.js` (Vite + React 19.1.0, esbuild-minified; beautified copy `research/pretty/qol.js`, app code from line ~9300). Author: Discord user **dacoyaqi**. Companion data file: `docs/re/qol-options.json` (machine-readable; generated). See also (parallel QoL-internals work, not produced by this document's tools): `docs/re/qol-writes.json`, `docs/re/qol-code-listing.txt`, `docs/re/qol-blobs/` and `tools/re/qol-headless.js`. Fuse side: `docs/re/fuse-rom-usage.json`, `docs/re/fuse-patches.md` section 8.1.

Status tags: **VERIFIED** = observed by running the original bundle (jsdom harness) or unambiguous code reading/disassembly; **INFERRED** = reasoning without direct observation. Line numbers refer to `research/pretty/qol.js` unless another file is named.

Reproduce everything (Git Bash, project root):

```sh
export PATH="$PWD/.tools/node:$PATH"
node tools/re/qol-harness.js dump          # controls, help texts (verbatim), changelog, presets, URL probes
node tools/re/qol-harness.js patch-log     # per-feature ROM write log on a synthetic 8 MiB buffer
node tools/re/qol-harness.js overlap       # QoL writes vs docs/re/fuse-rom-usage.json
node tools/re/qol-harness.js disasm '{"minaHeal":1}'   # Thumb disassembly of what one configuration writes
node tools/re/qol-harness.js decode 'flags=0PwMAAA&m=1' # share query -> settings
node tools/re/qol-harness.js encode '{"enableWeaponBox":true,"soulBans":{"red":["Dryad"]}}'
node tools/re/qol-harness.js e2e           # DOM flow: drop ROM, choose preset, click Download
node tools/re/qol-build-options.js         # regenerates docs/re/qol-options.json
```

The harness loads the **unmodified** bundle into jsdom, appending only `;window.__q={...}` so it can reach module-scope bindings (patcher class `$M`, reducer `Lh`, codec `Cl`/`H`, etc.). It reads React state from the fiber tree and maps every control to its reducer action by parsing the control's own `onChange` source. No ROM is used. The synthetic buffer gets two debug-only plants: fake name tables for the "[X]" renamer, and header byte 0 = 0x2E. Both are excluded from all reported writes. The app has no checksum gate, so nothing had to be bypassed.

**About help texts.** The long in-app explanations are paraphrased here and in the JSON. Every fact and number is kept, but the author's prose is not copied. Exact UI labels, option texts, data tables and short functional strings *are* reproduced exactly. The verbatim help/changelog strings come out locally with `node tools/re/qol-harness.js dump` (fields `extraInfo[].lines` and `changelog`).

---

## 1. Key findings (summary)

1. **32 controls in total** (VERIFIED, enumerated at runtime; each ban-list widget counted once): ROM drop zone, Preset select, Reset settings, Mute BGM, Play as, Starting stats (Edit/Lock, 6 number inputs, Reset stats), 14 boolean feature checkboxes, 2 three-way selects (Mina heal, Hammer's shop), 2 ban-list widgets (equipment: 59 weapons + 45 armor/accessories; souls: 55 red + 24 blue + 35 yellow), and the Download button. There are no sliders. Shanoa mode has **no UI sub-options** in this build. Its "bat/familiar changes" etc. are fixed behaviour, and a cosmetic-only code path (`playAsShanoa(true)`) exists but cannot be reached from the UI.
2. **Presets:** exactly two, `CopperSoul` (value 1) and `IronSoul` (value 2), plus `-----` (0, no-op). A preset replaces *all* settings (`{...defaults, ...preset}`) except Mute BGM and the loaded ROM. IronSoul matches the IronSoul rules pastebin ban lists exactly.
3. **No input validation.** CRC32 is computed and shown (lowercase hex, unpadded) but never compared. The expected vanilla CRC32 `35536183` appears only in help text. The output is a full ROM named `<name>_(csqol).<ext>`.
4. **Persistence:** only `localStorage["muteBGM"]`. Everything else (except preset, Edit/Lock and the ROM) is mirrored live into the page URL (`flags`, `st`, `ebans`, `sbans`, `m`, `h`, `ch`) via `history.replaceState`. The URL uses a base64url + run-length "byte codec". My independent re-implementation matched the app on 500/500 random inputs.
5. **Patch mechanics:** fixed-address hooks plus two bump-allocated pools. Code goes at `0x08113DF0` (unused German bestiary flavour text, the author's choice). Data goes at `0x087AC000`, which is exactly where Fuse's `RomAllocator` region ends. Features are applied in a fixed order, so injected addresses shift with the selection.
6. **Fuse compatibility:** across all features there are **0 overlapping ranges** with `docs/re/fuse-rom-usage.json`. Five near-misses sit within 8 bytes, including the historical `0x080D7080` conflict: QoL now writes `0x080D7078..7B`.
7. **RAM state (VERIFIED by disassembly, the Lua script, and the author's Discord message):** the boss-rush-timer word `0x020000B0` is repurposed. Bits 0-15 = save heal used per area (bit = area index, Underground Cemetery = 12). Bit 24 = Mina heal used. Bit 25 = Hammer purchase made. Boss-defeated masks in `u16 0x0200037E`: S 0x0800, M 0x0400, A 0x8000, G 0x1000, H 0x0010, D 0x0002, L 0x0020, B 0x0040 (all = `0x9C72`).
8. **External tracker:** the mGBA Lua script is read-only. It is a TCP **server** on port 8888 (8889, 8890, ... if busy) and broadcasts one fixed **21-byte little-endian record per frame** while in game. The exe is a client that only listens. There is a likely item-flag read bug: float division plus an unaligned `read32`.

---

## 2. Input and output

| Aspect | Behaviour | Evidence | Status |
|---|---|---|---|
| Accepted input | Any file via click (hidden `<input type=file>`) or drag and drop on `div.rom-reader`; read with `FileReader.readAsArrayBuffer` | 10884-10946 | VERIFIED (e2e) |
| Expected input | Vanilla *Castlevania: Aria of Sorrow (USA)*, CRC32 `35536183`, **or** a ROM already randomized by Fuse's randomizer with the CopperSoul preset (guaranteed). Patch order is irrelevant except for the naming-screen corner graphics. Other randomizer settings or hacks: "no guarantee". Gap G2: the claim is accurate for the standard pairings but not in general (weapon stat rando + equipment bans, Mute BGM + music rando, All bosses + obfPickups); see section 7 and docs/re/combo-order.md | help "Patch order" 12378-12392; intro 11091-11111 | VERIFIED (text); order effects VERIFIED by tools/re/combo-oracle.js |
| Validation | **None.** `Jn()` = standard CRC32 (poly 0xEDB88320), displayed as `CRC32:` + `crc.toString(16)` (no zero padding). Never compared. No size check. | 10869-10882, 10933-10938 | VERIFIED |
| Download availability | Button `Download patched ROM` is `disabled` while `rom.length === 0` | 11857-11861 | VERIFIED |
| Output content | Whole patched ROM (not IPS/BPS), same length as input, `Blob` type `application/octet-stream`, via temporary `<a download>`. Button gets class `disabled` for 1 s. | 11056-11061 | VERIFIED (e2e: identical to direct patcher run) |
| Output filename | `filename.replace(/(?=\.[^.]+$)/, "_(csqol)")`: `aos.gba` -> `aos_(csqol).gba`, `a.b.gba` -> `a.b_(csqol).gba`, `noext` -> `noext` (unchanged). Initial placeholder `aos_csqol.gba` is never used because Download needs a ROM. | 13238-13241, 13472 | VERIFIED |
| Signature | Every output: text `"https://coppersoulqol.surge.sh/            patch applied."` in the data pool (61 bytes at `0x087AC000`). The main-menu "Select Data" description pointer at `0x08507888` is redirected to it. | 10725-10731 | VERIFIED (write log) |
| Short inputs | Writes beyond the end of the input `Uint8Array` are silently dropped | `write()` 9816-9821 | INFERRED (JS semantics) |

---

## 3. UI layout and complete control table

The page has three tabs in a left nav (`Patcher`, `Tracker`, `Change log`; 9354-9376). The Patcher tab has an intro, the patcher form, and a right-hand "extra info" panel that shows the help article for a clicked `?` anchor (13036-13066).

Section headings (`<h6>`) in order: *(none: ROM + Preset row)*, **Config**, **Pre-game**, **General**, **Save modifiers**, **Extra**.

| # | Section | Exact label | Control | State key | Type | Values (exact option texts) | Default | URL | Help `?` (enum) |
|---|---|---|---|---|---|---|---|---|---|
| 1 | (top) | `DRAG ROM FILE OR CLICK HERE TO LOAD FROM FILE` -> `ROM LOADED`, `CRC32:` | drop zone | `rom`, `outFile`, `checksum` | file | any | empty | - | - |
| 2 | (top) | `Preset` | `select.preset-dropdown` | `preset` | enum | 0 `-----`, 1 `CopperSoul`, 2 `IronSoul` | 0 | - | - |
| 3 | (top) | `Reset settings` | button | (all) | action | - | - | - | - |
| 4 | Config | `Mute BGM` | checkbox | `muteBGM` | bool | | false (null until stored) | - (localStorage) | - |
| 5 | Pre-game | `Play as` | select | `character` | enum | 0 `Soma Cruz (default)`, 1 `Shanoa` | 0 | `ch` | PATCHER_PLAY_AS (21) |
| 6 | Pre-game | `Starting stats` + button `Edit`/`Lock` | button | `showStartingStats` | bool (UI lock) | | false | - | PATCHER_STARTING_STATS (20) |
| 7-12 | Pre-game | `HP` `STR` `CON` / `MP` `INT` `LUK` (two rows of three) | `input[type=number]` | `startingStats.{hp,strength,constitution,mp,intelligence,luck}` | number | see section 4.2 | 320 / 10 / 12 / 80 / 11 / 9 | `st` | (same) |
| 13 | Pre-game | `Reset stats` | button | `startingStats` | action | - | - | - | - |
| 14 | General | ` Enable suspends` (leading space in source) | checkbox | `enableSuspendsWithoutSaving` | bool | | false | flags bit 0 | PATCHER_SUSPENDS (2) |
| 15 | General | `Save heal only once per area` | checkbox | `enableSaveHealOncePerArea` | bool | | false | flags bit 3 | PATCHER_ONE_SAVE_PER_AREA (6) |
| 16 | General | ` Reset gear on boss kill` (leading space) | checkbox | `enableBossKillGearReset` | bool | | false | flags bit 2 | PATCHER_GEAR_RESET (5) |
| 17 | General | `Auto-consume duplicates` | checkbox | `enableAutoConsumeDuplicates` | bool | | false | flags bit 4 | PATCHER_AUTO_CONSUME_DUPLICATES (7) |
| 18 | General | `Disable equipping` | checkbox | `enableDisableEquipping` | bool | | false | flags bit 9 | PATCHER_DISABLE_EQUIPPING (14) |
| 19 | General | `All bosses` | checkbox | `enableAllBosses` | bool | | false | flags bit 8 | PATCHER_ALL_BOSSES (13) |
| 20 | General | `Auto-equip items` | checkbox | `enableAutoEquipItems` | bool | | false | flags bit 1 | PATCHER_AUTOEQUIP_ITEMS (3) |
| 21 | General | `Equipment ban list` (tables with headers `ID` `Name` `Ban`) | 2 tables of checkboxes | `equipmentBans` | list | 59 weapons, 45 armor/accessories | none | `ebans` | PATCHER_EQUIPMENT_BANS (4) |
| 22 | General | `Soul ban list` (3 tables, header classes `red-soul`/`blue-soul`/`yellow-soul`) | 3 tables of checkboxes | `soulBans` | list | 55 red, 24 blue, 35 yellow | none | `sbans` | PATCHER_SOUL_BANS (15) |
| 23 | General | `Mina heal` | select | `minaHeal` | enum | 0 `Default`, 1 `One time heal`, 2 `Disabled` | 0 | `m` | PATCHER_MINA_HEAL (8) |
| 24 | General | `Hammer's shop` | select | `hammerShop` | enum | 0 `Default`, 1 `One time purchase`, 2 `Disabled` | 0 | `h` | PATCHER_HAMMER_SHOP (9) |
| 25 | General | `In-game tracker` | checkbox | `enableIngameTracker` | bool | | false | flags bit 5 | PATCHER_INGAME_TRACKER (10) |
| 26 | Save modifiers | `Press down to save` | checkbox | `enableDownToSave` | bool | | false | flags bit 10 | PATCHER_DOWN_TO_SAVE (16) |
| 27 | Save modifiers | `Softcore mode` | checkbox | `enableSoftcore` | bool | | false | flags bit 11 | PATCHER_SOFTCORE (17) |
| 28 | Save modifiers | `HoD quicksave` | checkbox | `enableHODQuicksave` | bool | | false | flags bit 13 | PATCHER_HOD_QUICKSAVE (19) |
| 29 | Extra | `Skull Key to Weapon Box` | checkbox | `enableWeaponBox` | bool | | false | flags bit 6 | PATCHER_WEAPON_BOX (11) |
| 30 | Extra | `Reveal bestiary` | checkbox | `enableRevealBestiary` | bool | | false | flags bit 7 | PATCHER_REVEAL_BESTIARY (12) |
| 31 | Extra | `Doppelganger` | checkbox | `enableDoppelganger` | bool | | false | flags bit 12 | PATCHER_DOPPELGANGER (18) |
| 32 | Extra | `Download patched ROM` | button | - | action | - | - | - | - |

The intro paragraph has two more help anchors: RULES (0) beside the first sentence and PATCH_ORDER (1) beside the second. Evidence: controls 11080-11866; enum `l1` 9318-9341; reducer 13228-13397. All VERIFIED: the harness `dump` enumerates exactly these controls and reads each element's `__reactProps$*.onChange` source to get the reducer action.

Reducer actions (VERIFIED, parsed from `Lh`): `reset`, `set`, `loadROM`, `setPreset`, `setCharacter`, `updateStat`, `resetStats`, `toggleShowStartingStats`, `toggleMuteBGM`, `toggleEnableSuspend`, `toggleAutoEquipItems`, `toggleGearReset`, `toggleSaveHealOncePerArea`, `toggleAutoConsumeDuplicates`, `toggleIngameTracker`, `toggleWeaponBox`, `toggleRevealBestiary`, `toggleAllBosses`, `toggleDisableEquipping`, `toggleDownToSave`, `toggleSoftcore`, `toggleHODQuicksave`, `setMinaHeal`, `setHammerShop`, `toggleDoppelganger`, `setEquipmentBan`, `setSoulBan`.

---

## 4. Option details

Each entry gives a paraphrased help text, then dependencies and caveats, then the patch mechanics and ROM footprint. The footprint comes from the runtime write log (`patch-log`). GBA addresses: `0x08000000` = file offset 0. "Code pool" = `0x08113DF0+`; "data pool" = `0x087AC000+`. The full per-option footprint is in `qol-options.json -> options[].romFootprint`.

### 4.1 ROM / Preset / Reset / Mute BGM

* **ROM:** see section 2. `Reset settings` keeps the loaded ROM.
* **Preset:** selecting 1 or 2 dispatches `setPreset`. A `useEffect([preset])` then dispatches `set` with `{...aa(), <preset fields>}`. That replaces every option (character back to Soma, Soma vanilla stats, all non-preset flags/bans cleared) and keeps `muteBGM`, `rom`, `outFile`, `checksum`. All of the following are VERIFIED by runtime probes:
  * Choosing `-----` only sets `preset=0`; all other settings stay as they are.
  * Re-choosing the preset that is already shown does nothing. The effect fires only on change, so pick `-----` first to re-apply.
  * Editing an option after choosing a preset leaves the dropdown on the preset name.
  * `preset` is never written to the URL, and a URL load always starts at preset 0.

  Evidence: 11126-11146, 13242-13245, 13480-13534.
* **Reset settings:** `state = {...state, ...aa()}`. All defaults, preset 0; `muteBGM` is re-read from localStorage, so it survives; the ROM stays. (13230-13233; VERIFIED)
* **Mute BGM:** no help anchor. Persisted as `localStorage.muteBGM` = `"true"`/`"false"`. The initial value is `JSON.parse(localStorage.getItem("muteBGM"))`, which is `null` until first toggled (treated as false; React shows an uncontrolled checkbox). It survives Reset and presets. Patch `muteBGM()`: the sound table at `0x0827CD38` has 8-byte entries. Entries 1..36 (`BGM_START_INDEX`=1 .. `BGM_END_INDEX`=36; the music entries) get their pointer replaced by the null sound `0x0827DCB0`, giving 36 x 4-byte writes at `0x0827CD40..0x0827CE5B`. (9805-9810, 9535, 9538, 13193-13198; VERIFIED)

### 4.2 Play as / Starting stats

* **Play as (`character`):** 0 = Soma, 1 = Shanoa. `setCharacter` also **replaces the starting stats** with that character's defaults (Shanoa: HP 280, MP 50, STR 10, CON 0, INT 11, LUK 9), so manual stat edits are lost (13246-13253; VERIFIED). See section 9 for Shanoa mode.
* **Starting stats:** the `Edit`/`Lock` button toggles `showStartingStats`. While locked, the inputs sit in `.disabled`, which has CSS `pointer-events:none` and reduced opacity. This is a UI lock only and is not persisted.
  * Help (paraphrase): change the stats a new game starts with. Click Edit. Values are capped to avoid overflow. Unchanged (vanilla) stats leave the starting-stat code untouched.
  * Clamping happens in reducer `updateStat` (13254-13279). VERIFIED by probes: HP 999999 -> 30000, HP -5 -> 1, STR 123456 -> 9999, CON 123456 -> 30000, CON -3 -> 0.

| Field | Label | Min | Max | Soma default | Shanoa default |
|---|---|---|---|---|---|
| `hp` | HP | 1 | 30000 | 320 | 280 |
| `mp` | MP | 1 | 30000 | 80 | 50 |
| `strength` | STR | 0 | 9999 | 10 | 10 |
| `constitution` | CON | 0 | 30000 | 12 | 0 |
| `intelligence` | INT | 0 | 9999 | 11 | 11 |
| `luck` | LUK | 0 | 30000 | 9 | 9 |

  * Values are stored as u16 (`& 0xFFFF`); fractional input is truncated. The HTML inputs have no `min`/`max`.
  * `Reset stats` restores the **current character's** defaults (VERIFIED).
  * The patch `setStartingStat()` runs only when the stats differ from **Soma** vanilla (`isVanilla()` 13130-13132), so Shanoa's defaults always patch. It writes 12 bytes (6 x u16) into the data pool, rewrites code at `0x08033DB8` (18 bytes), and stores a pointer at `0x08033DD0` (9793-9804; VERIFIED write log).

### 4.3 General

| Key | Paraphrased help | Depends on / caveats | Patch & footprint (VERIFIED write log; semantics as tagged) |
|---|---|---|---|
| `enableSuspendsWithoutSaving` | Vanilla lets you SLEEP (suspend) only after saving once. This allows it from the start of a new game. | - | 2-byte branch `0x0804BD90` (`b 0x0804BDA8`) skips the check (VERIFIED disasm). |
| `enableSaveHealOncePerArea` | A save statue heals once per *area*. Using any save in an area uses up that area's heal for all its saves (e.g. the 3 in Castle Corridor). Areas: Castle Corridor, Chapel, Study, Dance Hall, Inner Quarters, Floating Garden, Clock Tower, Underground Reservoir, Arena, Top Floor, Chaotic Realm, Underground Cemetery. | Shares `0x020000B0` with Mina/Hammer. | Helper (code pool) returns `r0=0x020000B0`, `r1=area`. Area = u8 `0x0200009E`, except **area 7 with room Y 0x10-0x11 and (X&0x7F) 0x11-0x21 counts as area 12** (Underground Cemetery). Hook `0x0805498C` (save heal) calls vanilla heal `0x080213BC` only if bit `area` is clear, then sets it. Hook `0x0800021C` (per frame) writes 0x40 (transition room) / 0x30 (heal used) / 0x38 (available) to `0x02001096`; the purpose is INFERRED as a visual indicator. `0x08051286 := 0x0000` (shared with Mina/Hammer; INFERRED: stops the game's own boss-rush-timer write). Code 158 bytes. VERIFIED disasm. |
| `enableBossKillGearReset` | On a boss kill, equipment resets to the starting gear when the Magic Crystal (heal orb) appears, which can take a few seconds. Graham and Julius drop no orb, so it happens on the killing hit. | - | Hooks `0x0806E256` (10 bytes) and `0x080D7078` (4 bytes) enter a shared routine (84 bytes code) that calls vanilla `0x0804B26C` three times (per slot, INFERRED). `0x080D7078` is 8 bytes below Fuse's `levelexp=BossLevels4/6` hook at `0x080D7080`. The author moved it there after a conflict (ironsoul_channel.txt:5241; VERIFIED). |
| `enableAutoConsumeDuplicates` | A duplicate consumable is used on pickup exactly as from the inventory (rotten/spoiled effect depends on Flesh Golem), even when it has no effect (potion at full HP, uncurse while not cursed). | The rules exempt Anti-Venom and Uncurse Potion; **the patch does not** (help says they are consumed). Does not touch Weapon Box. | Hook `0x0804432A`; 68 bytes code; RAM refs `0x02000E2C`, `0x0201325C`. |
| `enableDisableEquipping` | A on an item in the equip menu behaves like B (cancel), so nothing can be equipped manually. | Pair with Auto-equip. | 8 bytes at `0x0804B020` (`movs r0,#2; mov r8,r0; movs r7,r0; b 0x0804B07C`). |
| `enableAllBosses` | Graham's door opens only after all pre-Graham bosses are dead; otherwise it acts like Julius's black door and pushes you back. In the room right of the pink sword statue, the 2nd candle becomes Skula, which spawns only if the item behind Graham is also Skula; taking either marks both found. | - | Hook `0x0800F30E`: door entity `0x08520C0C` gets type 6 unless `(u16[0x0200037E] & 0x9C72) == 0x9C72`. Hook `0x0800F3B2` + 7-byte entity rewrite at `0x085211E1`: Skula candle compared byte-wise with entity `0x08520BB1`. 108 bytes code. VERIFIED disasm. |
| `enableAutoEquipItems` | Picked-up weapons/armor/accessories are equipped immediately unless on the Equipment ban list. | **Equipment bans are ignored unless this is on.** The patcher reads `equipmentBans` only in this branch (VERIFIED: a run with bans but no auto-equip changes only the 65 signature bytes). | Hooks `0x080443B8`, `0x0804446C`; 36 bytes code (86 with bans, plus `[count, ids...]` tables in the data pool). |
| `equipmentBans` | Requires Auto-equip. Banned items are not auto-equipped but stay in the inventory ("soft ban") and get an "[X]" prefix. | UI table gets class `disabled` while Auto-equip is off. Checked bans stay in state and URL. | Bitfield class `AA`, 13 bytes: weapon id w -> bit w; armor/accessory id a -> bit 59+a (bit k = byte k>>3, mask 1<<(k&7)). Renamer `#ti` (10738-10772): `"[X]"+name`; if too long, drop the first space; then delete vowels starting from the end until it fits (max 14 chars + newline). Writes go **directly into the name tables** scanned from `0x080F2D20` (weapons) / `0x080F30E4` (armor), through a subarray, so they bypass `write()`. Example (changelog): "Positron Rifle" -> "[X]PositrnRfle". |
| `soulBans` | Banned souls cannot be equipped, and equipped banned souls are removed on entering a new room. Do not ban souls shown in red. Exceptions: in Graham's room while he lives, banned souls named by the 3 Ancient Books; in the Underground Reservoir waterfall room, banned Manticore/Devil/Curly. Banned souls get "[X]". | Rows with class `warn` (red): Flying Armor, Giant Bat (blue), Undine, Skula (yellow). Adapts when Doppelganger is on (second soul set `0x0200032E`). | Bitfield class `x1`, 15 bytes: red id r -> bit r; blue id b -> bit 56+b; yellow id y -> bit 81+y (ids 1-based). Only patched if at least one soul is banned. Data pool: 3-byte header + 3 x `[count, ids...]`. Hooks `0x080104E0` and `0x08049004` (roles INFERRED: room entry / soul-equip menu); 222 bytes code (234 with Doppelganger). Renames (max 17 chars) in tables from `0x080F3434` / `0x080F37C8` / `0x080F3954`. RAM refs `0x02000088`, `0x0200037E`, `0x02000E3F`, `0x02013269`. |
| `minaHeal` | Mina fully restores HP/MP. `Default` = vanilla, `One time heal` = only once, `Disabled` = never. | Value 2 = **disable-hook + one-time patch** (switch fall-through, 11041-11047). | One time: hook `0x0806615C` -> if bit0 of byte `0x020000B3` is clear, call heal `0x080213BC` and set the bit; plus `0x08051286 := 0`. Disabled adds hook `0x0800852E` (new-game init), which ORs bit0 into `[r5+0x93]` (= `0x020000B3`, INFERRED from the base), so the heal starts "used". VERIFIED disasm. |
| `hammerShop` | `Default`, `One time purchase` (nothing more after one buy), `Disabled` (nothing can be bought). | Value 2 = disable-hook + one-time patch. | One time: NOPs `0x080668F4`, `0x0806690A` (left/right no longer change quantity); quantity 9 -> 1 (`0x0806715C` = `movs r0,#1`, byte `0x08067218 := 0x01`); hook `0x08067506` (can-buy check refuses if bit1 of `0x020000B3` is set); hook `0x08067586` (purchase sets bit1). Disabled adds hook `0x08008532`, which ORs bit1 at new game. Matches the author's own description (ironsoul_channel.txt:5251-5256). VERIFIED disasm. |
| `enableIngameTracker` | (1) Pause menu `ENEMY` shows the bosses still alive as letters S M A G H D L B (creaking Skull, Manticore, great Armor, big Golem, Headhunter, Death, Legion, Balore). (2) An area's map save points turn gray once its save heal is used. (3) CASTLE MAP 1/2/3 regions are darkened for contrast. (4) Mina/Hammer use is tracked. (5) A new game reveals all save points; hold Select while confirming the name to skip. | Indicators only mean something with Save heal / Mina / Hammer options. | String `Boss~SMAGHDLB` at `0x080F8EFE`. Hook `0x08041348`: characters 6..13 become `_` (0x5F) when the boss's mask bit is set in `u16 0x0200037E`. Mask table = first 16 data-pool bytes of the feature: `0800 0400 8000 1000 0010 0002 0020 0040`. Hook `0x08010C96`: for each set bit 31..0 of `0x020000B0`, a 32-entry offset table (bits 0-9 and 12 = areas, 24 = Mina, 25 = Hammer) lists map-icon addresses (u16 + `0x08110000`) that are drawn gray. Hook `0x08008540` (new game): unless KEYINPUT `0x04000130` shows Select held, writes 17 `(offset,value)` pairs to `0x020000B4+offset` (map-explored bytes of the 17 save rooms; INFERRED meaning). In-place edits `0x081183D8` (4 bytes) / `0x081183EE` (2 bytes) (INFERRED: map palette darkening). Code 246 + data 150 bytes. VERIFIED disasm. |

Per-area save-point counts encoded in the in-game tracker table (VERIFIED from the `h1(...)` calls at 9968): area 0: 3, area 1: 1, 2: 1, 3: 2, 4: 1, 5: 2, 6: 2, 7: 2, 8: 1, 9: 1, 12 (Underground Cemetery): 1 (17 icons in total). Areas 10/11 have no castle-map icon, which matches Chaotic Realm living off the main map. The area-index-to-name mapping 0 = Castle Corridor ... 9 = Top Floor follows the help list order. INFERRED; it is consistent with Castle Corridor having 3 saves.

### 4.4 Save modifiers

| Key | Paraphrased help | Depends on | Patch & footprint |
|---|---|---|---|
| `enableDownToSave` | Up at a save statue saves *and* heals (vanilla). Down opens the save prompt **without** using the heal. | Natural partner of Save heal once per area. | Edits `0x0805490E` (2 bytes), `0x0805491A` (4), `0x08054928` (4), `0x08054932` (2), `0x08054988` (4); 42 bytes code. |
| `enableSoftcore` | Makes "CopperSoul, deaths allowed" workable by auto-writing parts of the save: (1) save on entering a pre-Graham boss fight while the boss lives; (2) the suspend slot is deleted when a main save is loaded; (3) picking up a non-major room item (not a soul/book) saves its discovery flag (not the inventory); (4) a monster drop saves its drop flag (relevant with the randomizer's "Drop Each Drop Slot Once Only Mode"); (5) using a consumable writes min(current, saved) to the save (not for Rotten Meat / Spoiled Milk); (6) "bad" equipment auto-equipped is written to the save. **Bad** = weapon without poison and fast (<10 frames/hit) with ATK<25, or slow (>=10) with ATK<34; armor with DEF<20; every accessory except Rune Ring and Chaos Ring. | Rule 6 needs Auto-equip. | Largest code feature: 686 bytes; hooks `0x08007642`, `0x0800EC34` (14 bytes), `0x080108BE`, `0x08044532`, `0x0804B29E`, `0x0804B842`, `0x080685D0` (4 bytes from Fuse `dropOnce` writes at `0x080685C4-0x080685D5`; adjacent, no overlap). RAM refs `0x02000338`, `0x02000360` (pickup flags), `0x0200037E`, `0x02000428`, `0x0201325C`, `0x02013294`, `0x020133B0`. |
| `enableHODQuicksave` | SLEEP doubles as a quicksave (Harmony of Dissonance style): it writes the main slot *and* the suspend slot, and the main slot keeps its save-room location. Before the first save, only the suspend slot is written. | Useful with Enable suspends (not required by code). | Hook `0x0804BE6C`; 106 bytes code; RAM ref `0x02000038`. |

Help also lists the resulting "bad" set (VERIFIED text, 12772-12848). Weapons: Knife, Baselard, Combat Knife, Short Sword, Bastard Sword, Whip Sword, Gladius, Broadsword, Scimitar, Claymore, Bamboo Sword, Katana, Rapier, Estoc, Cutall, Spear, Trident, Lance, Cestus, Kaiser Knuckle, Mach Punch, Handgun, Valmanway. Armor: Casual Clothes, Cloth Tunic, Gym Clothes, War Fatigues, Leather Plate, Copper Plate, Silk Robe. Accessories: all except Rune Ring and Chaos Ring.

### 4.5 Extra

| Key | Paraphrased help | Depends on | Patch & footprint |
|---|---|---|---|
| `enableWeaponBox` | The useless Skull Key becomes "Weapon Box", a consumable that replaces the current weapon with a random weapon **not** on the equipment ban list. Not affected by Auto-consume duplicates. | Bans are honoured only when Auto-equip is on and something is banned. `weaponBansAddr` is set by the auto-equip patch, which runs first. With >= 59 banned weapons the box does nothing. Deliberately in neither preset (ironsoul_channel.txt:5533). | Item name `0x080F2C9A` ("Weapon Box", 12 bytes), description `0x080F3F02` (45 bytes: "Replaces current weapon with a random one."), two 64-byte graphics rows at `0x081C6A44`/`0x081C6C44`, hook `0x0804B48C`, 58 bytes code (86 bytes with the ban check). Quirk: with no ban table the code still reads ROM byte 0 for the count check (harmless: 0x2E < 59). VERIFIED code 10010-10027. |
| `enableRevealBestiary` | Every enemy-data entry is revealed (spoils HP/resistances); intended to make the challenge easier. | - | `0x0804D41C` and `0x0804D754`, 2 bytes each (`orrs` replaces the "seen" test). |
| `enableDoppelganger` | Two soul sets A/B swapped like Dawn of Sorrow's Doppelganger: **Select** swaps; **Up+Select** opens the map (Up must be exact; Up-Left/Up-Right + Select swaps). In the soul menu, Left/Right switches A/B. | Soul bans adapt. Input changed 2025/08/27 from Attack+Ability. Author suggests remapping Select (ironsoul_channel.txt:6314). | 9 hooks/pointers: `0x08000256`, `0x080008E0`, `0x0804773E`, `0x08048F6E`, `0x08048F86`, `0x080494EC`, `0x08049A88`, `0x0805D01C`, and `0x085078C0` (soul-menu help text pointer to new text in the data pool). Plus **two direct byte writes** `1F 00` at `0x080E5D6C` and `0x08266798` that bypass `write()`. Second soul set at `0x0200032D`. 614 bytes code + 440 bytes data (4 bitmap/graphics strings). VERIFIED. |
| Download | - | needs ROM | see section 2 |

---

## 5. Presets (complete values)

Applied state = defaults + the fields below (13480-13534). Mute BGM is kept from the current state. VERIFIED by selecting each preset in the running app and reading the React state and the URL.

| Option | `-----` (0) / defaults | `CopperSoul` (1) | `IronSoul` (2) |
|---|---|---|---|
| character | Soma | Soma | Soma |
| startingStats | 320/80/10/12/11/9 | vanilla | vanilla |
| Enable suspends | off | **on** | **on** |
| Save heal only once per area | off | **on** | **on** |
| Reset gear on boss kill | off | **on** | **on** |
| Auto-consume duplicates | off | **on** | **on** |
| Disable equipping | off | **on** | **on** |
| All bosses | off | **on** | **on** |
| Auto-equip items | off | **on** | **on** |
| Equipment ban list | none | none | **Claimh Solais, Final Sword, Excalibur, Ascalon, Balmung, Death's Sickle, Positron Rifle** |
| Soul ban list: red | none | Dryad, Kyoma Demon | Dryad, Kyoma Demon, **Nightmare, Slime** |
| Soul ban list: blue | none | Persephone, Alura Une, Devil, Manticore, Curly, Final Guard | same as CopperSoul |
| Soul ban list: yellow | none | Succubus, Giant Worm | same |
| Mina heal | Default (0) | One time heal (1) | **Disabled (2)** |
| Hammer's shop | Default (0) | One time purchase (1) | **Disabled (2)** |
| In-game tracker | off | **on** | **on** |
| Press down to save / Softcore / HoD quicksave | off | off | off |
| Weapon Box / Reveal bestiary / Doppelganger | off | off | off |
| Share query | (empty) | `?flags=0PwMAAA&sbans=0AAAAAAIAQIAAHwAJAAAA&m=1&h=1` | `?flags=0PwMAAA&ebans=13A1C1B154A1I7A&sbans=0AAAAgAMAQIAAHwAJAAAA&m=2&h=2` |

Cross-checks:
* IronSoul equals the bans in `research/kemono/ironsoul_rules_D5SQPRfF.txt` (healing, rush, invincibility souls, "Overpowered Reds: Nightmare, Slime", the 7 weapons; "Cannot talk to Mina or Hammer" -> both Disabled). VERIFIED.
* CopperSoul equals the rule list in the RULES help (12280-12377). VERIFIED.
* There is **no** Softcore, Shanoa or CopperSoul2026 preset. The QoL's last update (2025/09/01) predates Fuse's `CopperSoul2026` (2026/02/08, which only added weapon rando on the randomizer side).
* The author asked the community to verify the presets (ironsoul_channel.txt:5531, 5576); no correction followed in the archive.

---

## 6. Persistence and share URL

* **localStorage:** only `muteBGM` (13193-13198). No sessionStorage, cookies or IndexedDB. VERIFIED (code search + runtime).
* **URL:** after every state change, `history.replaceState(null, "", pathname + "?" + query)` (13477-13480). On load, the query is decoded into the initial state (13400-13456). Parameters appear only when they differ from the default:

| Param | Present when | Payload |
|---|---|---|
| `flags` | any flag on | u32 LE bitfield packed with the byte codec. Bit order = array `u2` (13398), listed below. If present, **every** flag is taken from it; absent bits mean false. |
| `st` | stats != Soma vanilla | 12 bytes = u16 LE `hp, mp, strength, constitution, intelligence, luck`; loaded with `wA.fromBytes` (no clamping on load) |
| `ebans` | any equipment ban | 13-byte `AA` bitfield |
| `sbans` | any soul ban | 15-byte `x1` bitfield |
| `m` | minaHeal != 0 | `1`/`2` (outside 0..2 ignored) |
| `h` | hammerShop != 0 | `1`/`2` (outside 0..2 ignored) |
| `ch` | character != Soma | `1` (other values ignored) |

Flag bits: 0 `enableSuspendsWithoutSaving`, 1 `enableAutoEquipItems`, 2 `enableBossKillGearReset`, 3 `enableSaveHealOncePerArea`, 4 `enableAutoConsumeDuplicates`, 5 `enableIngameTracker`, 6 `enableWeaponBox`, 7 `enableRevealBestiary`, 8 `enableAllBosses`, 9 `enableDisableEquipping`, 10 `enableDownToSave`, 11 `enableSoftcore`, 12 `enableDoppelganger`, 13 `enableHODQuicksave`. The UI shows Doppelganger last, but its bit (12) comes before HoD (13).

**Byte codec** (9378-9432; VERIFIED on 500/500 random inputs):
* Encoder `Cl(bytes)`: `b = base64url(bytes)` with `=` stripped. `rle` = for each run of an identical character (max 63), emit `ALPHABET[run] + char`, where `ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-"`. Result = `"0"+b` if `b` is strictly shorter, else `"1"+rle`.
* Decoder `H`: `"1"` -> RLE-expand, then base64url-decode; `"0"` -> base64url-decode. Any other prefix returns the raw remaining string, a latent bug that callers then treat as bytes.
* Examples: single flags `11A1Q4A` (bit 0) ... `11A1C4A` (bit 13); Shanoa defaults `?st=0GAEyAAoAAAALAAkA&ch=1`.

Edge cases (VERIFIED by probes):
* A URL with `ch=1` but no `st` loads Shanoa with Soma stats. The UI never produces this, but such a URL patches Shanoa *without* the lowered stats.
* `m=3&h=-1&ch=7` are ignored.
* `flags=garbage` logs `Invalid flags query string` and keeps the defaults.
* `preset` is not encoded, so a shared preset URL loads with the dropdown at `-----` but identical settings.

---

## 7. Patch order, free space, and coexistence with Fuse's randomizer

The handler `yh(state)` (10983-11063) applies features in this **fixed order**. Free space comes from a bump allocator (`JM`: `germanBestiaryFlavorText = 0x08113DF0`, `dacoEndROM = 0x087AC000`; each allocation rounded up to 4; private `#j`, 10733-10735), so every injected address depends on the earlier enabled features:

1. constructor `#x2`: signature text + Select-Data pointer (always)
2. `muteBGM`
3. `playAsShanoa` (character = Shanoa)
4. `setStartingStat` (stats != Soma vanilla)
5. `noSaveRequirementSuspend`
6. `dawnOfSorrowDoppelganger`
7. `equipItemsOnPickup` (ban tables only if anything is banned)
8. `soulBans` (only if any soul is banned)
9. `disableEquipping`
10. `resetEquipmentOnBossKill`
11. `saveHealOncePerArea`
12. `autoConsumeDuplicatePickups`
13. `ingameTracker`
14. `skullKeyToRandomWeapon`
15. `completeBestiary`
16. `requireKillingAllPreGrahamBosses`
17. Mina: value 2 -> `disableMinaHeal` then `oneMinaHeal`; value 1 -> `oneMinaHeal`
18. Hammer: value 2 -> `disableHammerShop` then `hammerShopMax1Item`; value 1 -> `hammerShopMax1Item`
19. `pressDownToSave`
20. `softcoreMode`
21. `harmonyOfDissonanceQuicksave`

Pool end pointers measured at runtime:

| Configuration | Code pool end | Data pool end |
|---|---|---|
| nothing selected | `0x08113DF0` | `0x087AC040` |
| CopperSoul | `0x081141F0` (1,024 bytes) | `0x087AC0E8` |
| IronSoul | `0x0811424C` | `0x087AC0F8` |
| everything incl. Shanoa | `0x08114B20` (3,376 bytes) | `0x087AD9F8` (6,648 bytes) |

The code pool must end before the in-place edits at `0x081183D8`, which leaves at most 0x45E8 bytes (INFERRED bound).

**Fuse coexistence** (`node tools/re/qol-harness.js overlap` against the sibling `docs/re/fuse-rom-usage.json`): **0 overlapping byte ranges** for all 23 traced write sources (22 patcher methods plus the constructor signature) (including Shanoa's 87 graphics blobs at `0x081604A8..0x0865006B`, which end below Fuse's free space at `0x08651200`). Near-misses within 8 bytes, which matter for Thumb hook placement:

| QoL write | Fuse write | Fuse feature / when |
|---|---|---|
| `0x080D7078..7B` (gear reset) | `0x080D7080..87` | levelexp BossLevels4/6 hook (used by CopperSoul2024/2026). This is the resolved historical conflict. |
| `0x0800021C..1F` (save heal per-frame hook) | `0x08000220..27` | Teleport to start (`telestart`) |
| `0x085211E1..E7` (Skula candle entity) | `0x085211EE` | item placement write-back (always) |
| `0x080685D0..D3` (softcore) | `0x080685C4..CB`, `0x080685D4..D5` | Drop each drop slot once only (`dropOnce`) |
| `0x0805D01C..1F` (doppelganger) | `0x0805D014` | starting soul randomize (always) |

Caveats: both sides were traced on synthetic ROMs, and Fuse's data-dependent writes are only as complete as its map. Fuse's relink patches move everything (fuse-patches.md section 6.5), so this IPS-style QoL output is not compatible with relinked ROMs; Fuse himself warned about this (ironsoul_channel.txt:7240). Fuse later published a relink re-implementation of part of the QoL, `copper_qol20260213.tar` (ironsoul_channel.txt:7260), which could not be downloaded.

**Gap G2 resolution: patch order (full analysis in docs/re/combo-order.md; harness `tools/re/combo-oracle.js`).** "No overlapping byte ranges" does not make the two orders equivalent. The help text (12378-12392) says either order works and that only the naming-screen corners change. That is accurate for the standard pairings and incomplete in general. VERIFIED on synthetic ROMs, both orders, 10 configurations × 2 fills:

* **Always:** Fuse's ChecksumDisplay table `0x08701400`-`0x0870142F` (the naming-screen corner markers) differs. With the QoL applied after Fuse, it equals Fuse alone. With the QoL applied first, it hashes the QoL bytes too.
* **Standard pairings** (Fuse CopperSoul2024/2026 + QoL CopperSoul, Fuse IronSoul + QoL IronSoul): nothing else differs.
* **Weapon stat rando + auto-equip with equipment bans:** in order QoL → Fuse, Fuse copies the `[X]` names into its rebuilt weapon strings. In order Fuse → QoL, the QoL renames strings that Fuse no longer points to, so `[X]` disappears from rebuilt weapons.
* **Mute BGM + Fuse music rando:** Fuse dereferences the 32 song-table entries that Mute BGM repoints.
* **"All bosses" + Fuse `obfPickups`:** Fuse XOR-encodes the QoL's Skula entity only when the QoL ran first.
* **Shanoa:** its sound-table entries (221, 222, 400-430) are not among the songs Fuse's music rando parses (1-28, 31-33, 35).
* **QoL reads:** the QoL never reads a byte Fuse wrote, so the QoL's own writes are identical in both orders.

### 7.1 Footprint table (all in-place writes per option)

Pool bytes are for the single-option run; RAM refs are aligned 32-bit literals found in the emitted code. The literal scan is heuristic (INFERRED for the data blobs; Shanoa's list contains blob false positives).

| Option | Patcher method | In-place writes (GBA addr+len) | Pool bytes | RAM refs in emitted code |
|---|---|---|---|---|
| (always) | constructor `#x2` | 0x08507888+4 | data 61 | - |
| muteBGM | muteBGM | 36 x 4 bytes at 0x0827CD40 + 8*i (i = 0..35) | - | - |
| character=Shanoa | playAsShanoa | 54 non-graphics ranges (below) + 87 graphics blobs | code 664 / data 5,943 | (heuristic) 0x02013268 0x02013144 0x02013398 ... |
| startingStats | setStartingStat | 0x08033DB8+18, 0x08033DD0+4 | data 12 | - |
| enableSuspendsWithoutSaving | noSaveRequirementSuspend | 0x0804BD90+2 | - | - |
| enableSaveHealOncePerArea | saveHealOncePerArea | 0x0800021C+4, 0x08051286+2, 0x0805498C+4 | code 158 | 0x0200008C 0x02001096 0x0200A0CC (+0x020000B0 via base+0x24) |
| enableBossKillGearReset | resetEquipmentOnBossKill | 0x0806E256+10, 0x080D7078+4 | code 84 | - |
| enableAutoConsumeDuplicates | autoConsumeDuplicatePickups | 0x0804432A+4 | code 68 | 0x02000E2C 0x0201325C |
| enableDisableEquipping | disableEquipping | 0x0804B020+8 | - | - |
| enableAllBosses | requireKillingAllPreGrahamBosses | 0x0800F30E+4, 0x0800F3B2+4, 0x085211E1+7 | code 108 | 0x0200037E |
| enableAutoEquipItems | equipItemsOnPickup | 0x080443B8+4, 0x0804446C+4 | code 36 | - |
| equipmentBans (+auto-equip) | equipItemsOnPickup | same + name-table renames from 0x080F2D20/0x080F30E4 | code 86 / data 3+n | - |
| soulBans | soulBans | 0x080104E0+4, 0x08049004+4 + renames from 0x080F3434/0x080F37C8/0x080F3954 | code 222 (234 w/ doppel) / data 7+n | 0x02000088 0x0200037E 0x02000E3F 0x02013269 (+0x0200032E w/ doppel) |
| minaHeal=1 | oneMinaHeal | 0x08051286+2, 0x0806615C+4 | code 36 | 0x020000B0 |
| minaHeal=2 | + disableMinaHeal | + 0x0800852E+4 | + code 20 | - |
| hammerShop=1 | hammerShopMax1Item | 0x08051286+2, 0x080668F4+2, 0x0806690A+2, 0x0806715C+2, 0x08067218+1, 0x08067506+4, 0x08067586+4 | code 52 | 0x020000B0 |
| hammerShop=2 | + disableHammerShop | + 0x08008532+4 | + code 20 | - |
| enableIngameTracker | ingameTracker | 0x08008540+4, 0x08010C96+4, 0x08041348+4, 0x080F8EFE+13, 0x081183D8+4, 0x081183EE+2 | code 246 / data 150 | 0x020000B0 0x020000B4 0x0200037E 0x04000130 |
| enableDownToSave | pressDownToSave | 0x0805490E+2, 0x0805491A+4, 0x08054928+4, 0x08054932+2, 0x08054988+4 | code 42 | - |
| enableSoftcore | softcoreMode | 0x08007642+4, 0x0800EC34+14, 0x080108BE+4, 0x08044532+4, 0x0804B29E+4, 0x0804B842+4, 0x080685D0+4 | code 686 | 0x02000338 0x02000360 0x0200037E 0x02000428 0x0201325C 0x02013294 0x020133B0 |
| enableHODQuicksave | harmonyOfDissonanceQuicksave | 0x0804BE6C+4 | code 106 | 0x02000038 |
| enableWeaponBox | skullKeyToRandomWeapon | 0x0804B48C+4, 0x080F2C9A+12, 0x080F3F02+45, 0x081C6A44+64, 0x081C6C44+64 | code 58 (86 w/ bans) | 0x02000E43 |
| enableRevealBestiary | completeBestiary | 0x0804D41C+2, 0x0804D754+2 | - | - |
| enableDoppelganger | dawnOfSorrowDoppelganger | 0x08000256+4, 0x080008E0+4, 0x0804773E+4, 0x08048F6E+2, 0x08048F86+4, 0x080494EC+4, 0x08049A88+4, 0x0805D01C+4, 0x085078C0+4, **direct** 0x080E5D6C+2, 0x08266798+2 | code 614 / data 440 | 0x02000014 0x02000064 0x02000088 0x0200032D 0x02013269 |

Shanoa non-graphics writes (54 ranges, VERIFIED write log):

| Group | Writes |
|---|---|
| Code hooks/edits | 0x0801955A+4, 0x08019580+4, 0x080197F0+4, 0x0801997C+4, 0x0801BEB8+2, 0x0801BEE2+4, 0x0801C57C+4, 0x08021834+4, 0x08021BE2+26, 0x08021C0E+4, 0x0802DE82+4, 0x0802DF4C+4, 0x08032304+2, 0x08043BEC+4, 0x0806BABA+4 (15 ranges) |
| Text | Chaos Ring text 0x080F502A+34 ("0MP costs + no red soul cooldown") |
| Pause portrait palette | 0x082097D8+32 (16 BGR555 colours) |
| Sound table (8-byte entries at 0x0827CD38 + 8*index) | 32 pointer writes: indices 400-430 (`SOMA_IDK1..SOMA_IDK2`) except 426 (`SOMA_CAGNAZZO`) are set to the null sound `0x0827DCB0` = 0x0827D9B8..0x0827DAAB (30 entries). Then remapped: 408 MAJI -> GIRL_HIT `0x0848F5BC`, 407 DIE -> GIRL_DIE `0x0827E3A8`, 412 SUMMON -> GIRL_HAA `0x0827E514`, 427 RUSH_SOUL_STARTUP -> GREAT_ARMOR_BLUE_SOUL `0x08399318`, 422 BIG_GOLEM and 414 IMP -> KYOUMA `0x0839936C`. Siren voices 221/222 (0x0827D420, 0x0827D428) -> STUDENT_WITCH_CAT `0x083999BC`. (10194-10199, constants 9535/9538) |
| Description pointer tables | weapons 0x08507128+236 (59 x 4), Rune Ring 0x085072B8+4, red souls 0x085072C8+220 (55 x 4), Wooden Golem 0x08507430+4, Arc Demon 0x0850744C+4 |

---

## 8. RAM map used by the patch and the tracker

| Address | Size | Meaning | Who | Status |
|---|---|---|---|---|
| `0x020000B0` | u32 | Repurposed **boss-rush timer**. Bits 0-15: save heal used in area N (bit N; 12 = Underground Cemetery). Bit 24 (= byte `0x020000B3` bit0): Mina heal used. Bit 25 (bit1): Hammer purchase made. | patch: save heal, Mina, Hammer, in-game tracker; Lua | VERIFIED (disasm; Lua comment; author, ironsoul_channel.txt:5241) |
| `0x020000B4+n` | bytes | map-explored bitfield; the in-game tracker reveals the 17 save rooms at new game | patch | INFERRED |
| `0x0200037E` | u16 | boss-defeated flags. Masks: Creaking Skull 0x0800, Manticore 0x0400, Great Armor 0x8000, Big Golem 0x1000, Headhunter 0x0010, Death 0x0002, Legion 0x0020, Balore 0x0040; all 8 = 0x9C72 | patch (All bosses, in-game tracker, soul bans, softcore); Lua | VERIFIED |
| `0x02000088` | u32 | ROM pointer to the current room struct (0 outside the game) | Lua; patch soul bans/doppelganger | VERIFIED |
| `0x0200008C` / `0x0200008D` | u8 | room map X (bit7 = lower half row) / room map Y | Lua; patch save-heal helper | VERIFIED |
| `0x0200009E` | u8 | area index (= `0x0200008C+0x12`) | Lua; patch | VERIFIED |
| `0x020003DC` | u32 | pointer to the current room entity list | Lua | VERIFIED |
| `0x02000360` | bitfield | item pickup flags (entity +8 index) | Lua; softcore | VERIFIED |
| `0x0200A09A` / `0x0200A09E` | u16 | Soma/camera X / Y (screen coordinates) | Lua | VERIFIED (code); meaning per author comment |
| `0x0200A0CC` | u32 | `== 0x0815D5FC` in an area-transition room | Lua; save-heal hook | VERIFIED |
| `0x02000064` | u8 | 1 = in game and not in menu/map/transition | Lua; doppelganger | VERIFIED (code); meaning per comment |
| `0x020132AE..B0` | u8 x3 | Ancient Book 1/2/3 possession counts | Lua | VERIFIED (code); identity INFERRED |
| `0x0200032D` | struct | Doppelganger soul set B | patch | VERIFIED (constant 33555245) |
| `0x02001096` | u8 | written each frame by save-heal-once (0x40/0x30/0x38) | patch | VERIFIED write; meaning INFERRED |

---

## 9. Shanoa mode (`character = 1`)

Paraphrased help (12050-12266, VERIFIED text): Shanoa mode is an Aria of Sorrow / Order of Ecclesia hybrid. MP works as stamina. Attacks cost MP, and most weapons can pay MP to cancel the attack animation by pressing attack again. Red souls share one cooldown. Attacks can always be backdash-cancelled, and backdashes can be crouch-cancelled.

Rules, with constants from class `h` (9522-9533):
* Lower start stats (280/50/10/0/11/9).
* Passive MP regen of 1 MP/frame, 2 with Rune Ring.
* Wooden Golem keeps its own regen at **3x** the vanilla rate (`WOODEN_GOLEM_RECOVERY = 3`). It is independent of the passive regen and continues while that is halted.
* Any MP-consuming action halts passive regen for **48** frames (`MP_AUTO_RECOVERY_COOLDOWN`). The timer is reset, not stacked; continuous drains such as bat form keep it pinned at 48.
* Fallback costs: `DEFAULT_WEAPON_MP_COST = 5`, `DEFAULT_WEAPON_CANCEL_MP_COST = 5`.
* MP bar colour: green = red souls ready; orange/yellow = cooling down; white = fewer than **15** frames left (`RED_SOUL_COOL_DOWN_ALMOST_EXPIRED`).
* Rune Ring halves cooldowns; Chaos Ring removes them; Arc Demon resets the cooldown to 0 when you are hit.
* Hearts restore MP and shorten the cooldown.
* **Giant Bat nerf:** MP is clamped to **27** in bat form (`GIANT_BAT_MP_CONSTANT`; it is also re-clamped after the pause menu). The cost is unchanged. 27 = the MP needed to reach one particular item with double jump (ironsoul_channel.txt:6560).
* **Familiars** (Alastor, Big Golem, Cagnazzo, Creaking Skull, Imp, Shadow Knight): while one is active, damage dealt restores damage/32 MP.
* The pause-menu portrait was added 2025/09/01.

Text written into the ROM (formats; the original short descriptions are game text and are not reproduced here):
* weapon: `"<description>/ <A>mp attack; <C>mp cancel"`, with `--` when the weapon cannot cancel
* red soul: `"<description>/ <N>f cooldown"`
* Wooden Golem: `MP recovery rate is increased.3x vanilla Wooden Golem rate.`
* Rune Ring: `Doubles the rate MP is restored.Halves red soul cooldown.`
* Arc Demon: `Take damage to restore MP andreset red soul cooldown.`
* Chaos Ring: `0MP costs + no red soul cooldown`

Hidden: `playAsShanoa(n)` with `n = true` returns right after the graphics and palette, giving a cosmetic-only Shanoa. The UI always passes nothing (false). VERIFIED (10167-10192, 10988-10990).

**Weapon MP costs** (`h.weaponData`, VERIFIED; 255 = cannot cancel):

| ID | Weapon | Attack | Cancel | | ID | Weapon | Attack | Cancel |
|---|---|---|---|---|---|---|---|---|
| 00 | Knife | 1 | 4 | | 1E | Onikiri | 7 | - |
| 01 | Baselard | 3 | 2 | | 1F | Kunitsuna | 8 | - |
| 02 | Combat Knife | 4 | 4 | | 20 | Yasutsuna | 8 | - |
| 03 | Short Sword | 1 | 5 | | 21 | Muramasa | 8 | - |
| 04 | Bastard Sword | 4 | 2 | | 22 | Hammer | 4 | 6 |
| 05 | Whip Sword | 4 | 2 | | 23 | Warhammer | 7 | 12 |
| 06 | Gladius | 5 | 6 | | 24 | Excalibur | 12 | 20 |
| 07 | Gram | 5 | 6 | | 25 | Tallhammer | 8 | 10 |
| 08 | Milican's Sword | 5 | 6 | | 26 | Battle Axe | 7 | 12 |
| 09 | Hrunting | 5 | 6 | | 27 | Death's Sickle | 11 | 12 |
| 0A | Mystletain | 7 | 9 | | 28 | Rapier | 4 | 2 |
| 0B | Rahab's Sword | 8 | - | | 29 | Estoc | 4 | 4 |
| 0C | Durandal | 8 | - | | 2A | Cutall | 4 | 4 |
| 0D | Laevatain | 10 | - | | 2B | Spear | 3 | 2 |
| 0E | Burtgang | 8 | - | | 2C | Trident | 4 | 4 |
| 0F | Kaladbolg | 10 | - | | 2D | Lance | 4 | 4 |
| 10 | Vjaya | 10 | - | | 2E | Partizan | 5 | 6 |
| 11 | Balmung | 11 | 20 | | 2F | Gabolg | 7 | 10 |
| 12 | Broadsword | 3 | 2 | | 30 | Gungner | 9 | 10 |
| 13 | Scimitar | 4 | 2 | | 31 | Ronginus' Spear | 9 | 18 |
| 14 | Claymore | 5 | 5 | | 32 | Cestus | 4 | 2 |
| 15 | Great Sword | 6 | 9 | | 33 | Kaiser Knuckle | 1 | - |
| 16 | Joyeuse | 8 | 8 | | 34 | Mach Punch | 4 | - |
| 17 | Dainslef | 9 | 10 | | 35 | Whip Knuckle | 6 | - |
| 18 | Ascalon | 11 | 12 | | 36 | Poison Fist | 10 | - |
| 19 | Claimh Solais | 16 | - | | 37 | Handgun | 1 | 0 |
| 1A | Final Sword | 12 | 20 | | 38 | Silver Gun | 4 | - |
| 1B | Bamboo Sword | 1 | 0 | | 39 | Positron Rifle | 14 | - |
| 1C | Katana | 4 | 4 | | 3A | Valmanway | 0 | - |
| 1D | Osafune | 7 | 7 | | | | | |

**Red soul cooldowns, frames** (`h.redSoulData`, VERIFIED):

| Frames | Red souls (id) |
|---|---|
| 50 | Winged Skeleton 01, Bat 02, Merman 04, Skull Archer 06, Blue Crow 08, Arachne 10, Fleaman 11, Evil Butcher 12, Waiter Skeleton 13, Harpy 18, Ukoback 1C, Fish Head 1D, Killer Doll 33 |
| 60 | Skeleton 03, Axe Armor 05, Killer Fish 07, Zombie Soldier 09, Durga 0D, Mudman 15 |
| 70 | Tiny Devil 0C |
| 90 | Altair 14, Une 19, Needles 1A |
| 100 | Siren 0B |
| 120 | Ghost 0A, Rock Armor 0E, Student Witch 0F, Cockatrice 16, Skull Millione 28 |
| 150 | Man-Eater 1B |
| 180 | Ripper 22 |
| 240 | Slime 20, Beam Skeleton 27, Giant Skeleton 29, Gladiator 2A, Flame Demon 2C, Lightning Doll 2D, Killer Mantle 35 |
| 300 | Werewolf 17, Disc Armor 1E, Dryad 21, Werejaguar 23, Weretiger 24, Demon Lord 2B, Balore 32 |
| 350 | Nightmare 1F, Biphron 25, Mandragora 26, Valkyrie 2E, Bomber Armor 2F, Red Minotaur 30, Legion 31 |
| 600 | Nemesis 34, Kyoma Demon 36, Chronomage 37 |

Patch footprint: code 664 bytes, data 5,943 bytes (weapon cost pairs, red-soul u16 cooldowns, familiar flags, 55 + 59 description strings, accessory texts). Also the 54 in-place ranges in section 7.1 and **87 graphics blobs, 387,776 bytes, `0x081604A8..0x0865006B`** (decoded from the bundle's `s2` table, 9433-9521). Another hack, Reprise, reported overlap with Shanoa data near `0x08651170`; the author then shrank that range (ironsoul_channel.txt:6716-6722).

---

## 10. External tracker (mGBA Lua + CopperSoulTracker.exe)

The site's Tracker tab (11867-11959):
* Requires **mGBA**; the zip link is `./tracker/1.1/coppersoul_tracker_1.1.zip`.
* Features: Items picked up, Connecting exits, Required bosses, Books in possession, Save heal availability, Mina heal availability, Hammer's shop availability.
* Setup: load `coppersoul_tracker.lua` via Tools > Scripting > File > Load script... (once per emulator start), then run `CopperSoulTracker.exe`.
* Menus: File > Reset, View > Connecting exits.

Tracker help (paraphrased):
* Item marker: orange/yellow on entering a room with items, gray once all are taken.
* Connecting exits: colored points drawn the first time an area is left.
* Bosses: icons light after the post-kill door opens; only the required pre-Graham bosses are shown.
* Ancient books: shows which of the 3 books are held.
* Save heals: red "+" per save point; the whole area grays on use.
* Mina / Hammer: icon grays after the heal / after one purchase once the shop closes.

### 10.1 Lua script: every memory access

File `research/qol/tracker/coppersoul_tracker.lua` (340 lines). **Writes: none** (only `emu:read8/16/32`). VERIFIED by static reading.

| Address | Read as | Purpose | Lua lines |
|---|---|---|---|
| `0x02000000` | u32 | global timer, used only in a commented-out throttle | 258 |
| `0x02000064` | u8 | broadcast only when `== 1` | 267-268 |
| `0x02000088` | u32 | current room pointer; `== 0` means not in game (empty item lists, no broadcast); `== 0x0851AE84` means Underground Cemetery entrance | 43, 98, 130 |
| `0x0200008C`, `0x0200008D` | u8 | room X, Y -> `convertRoomCoords` (X bit7 -> `y = 2Y+1`, `x = X-0x80`; else `y = 2Y`) | 132-133, 101-114 |
| `0x0200009E` | u8 | area index (forced to `0x0C` if Y in 0x10..0x11 and (X & ~0x80) in 0x11..0x21) | 131, 162-168 |
| `0x020000B0` | u32 | QoL flags (low 16 bits -> record 0x0A, `>> 24` -> record 0x0C) | 149 |
| `0x02000360 + bitflag/8` | u32 & bit | item picked-up test (see the bug note below) | 33-36 |
| `0x0200037E` | u16 | boss flags -> record 0x13 | 160 |
| `0x020003DC` | u32 | entity list start; 12-byte records `+0 x u16` (0x7FFF = end), `+2 y`, `+5 type`, `+6 subtype`, `+8 flag u16`, `+10 id`; up to 129 records | 51-88, 20-40 |
| `0x0200A09A`, `0x0200A09E` | u16 | Soma (camera) X/Y -> `(v>>8) + ((v&0xFF)//0x88)` map units, added to the room position | 140-141, 116-124, 174-175 |
| `0x0200A0CC` | u32 | `== 0x0815D5FC` means a transition room | 94 |
| `0x020132AE`, `0x020132AF`, `0x020132B0` | u8 | books bit0/bit1/bit2 when `> 0` | 143-145 |
| ROM `room-0x20` | u32 / u16@+0xA / u16@+0xC | left exit record: destination room pointer, x, y | 185-188 |
| ROM `room-0x10` | same | right exit record (transition rooms only) | 190-193 |
| ROM `<room>+0x22/+0x23` | u8 | map X/Y of the neighbour rooms | 197-200 |

Item counting: entities with type 4 that are not yet picked up are counted. Subtypes 2/3/4 = items, 5/6/7/8 = soul canisters, 1 = money. Record field 0x07 is the sum of all three.

**Likely bug (INFERRED, not run):** `flagOffset = entity.bitflag/8` is Lua 5.4 *float* division, and `emu:read32(0x2000360+flagOffset)` reads a word at a non-word-aligned address. mGBA's bus reads align to 4, so when the flag byte is not word-aligned the bit test uses the wrong byte. A re-implementation should use `read8(0x02000360 + (flag >> 3)) & (1 << (flag & 7))`.

### 10.2 Wire protocol (Lua -> exe)

* **Transport:** TCP. The Lua is the **server**: `socket.bind(nil, 8888)`. On `ADDRESS_IN_USE` it retries 8889, 8890, ... and logs `Socket server listening on port N`. `server:listen()`; `ST_accept` runs on the server's `received` event (320-340, 300-315).
* **Direction:** one-way. Client sockets get only an `error` handler, which closes them. Nothing is read from clients; there is no handshake or command.
* **Cadence:** `callbacks:add('frame', frameCallback)`, i.e. every frame (~59.73 Hz). One record is sent to every client when the room pointer is non-zero and `u8[0x02000064] == 1`.
* **Framing:** none. Records are 21 bytes, packed back to back, little-endian: `string.pack('<I4I1I1I1I2I1I2I1I1I1I1I1I1I1I2', ...)` (217-254).

| Offset | Size | Field |
|---|---|---|
| 0x00 | 4 | room pointer |
| 0x04 | 1 | area index (0x0C = Underground Cemetery override) |
| 0x05 | 1 | room X (map units) |
| 0x06 | 1 | room Y (map units, doubled + half-row bit) |
| 0x07 | 2 | not-yet-collected item entities in the room (items + soul canisters + money) |
| 0x09 | 1 | books: bit0 book 1 (red), bit1 book 2 (blue), bit2 book 3 (yellow) |
| 0x0A | 2 | save heals used bitmask (`0x020000B0 & 0xFFFF`) |
| 0x0C | 1 | `0x020000B0 >> 24`: bit0 Mina heal used, bit1 Hammer purchase made |
| 0x0D-0x10 | 4 x 1 | connecting exit 1 X, Y; exit 2 X, Y (0 when not in a transition room) |
| 0x11 | 1 | Soma X (map units) |
| 0x12 | 1 | Soma Y (map units) |
| 0x13 | 2 | boss flags (`u16 0x0200037E`) |

### 10.3 What the .exe must do (not run, not extracted)

1. Connect as a TCP client to `127.0.0.1:8888`. How it handles the 8889+ fallback is **unknown**.
2. Re-chunk the stream into 21-byte records, tolerate partial reads, and never write to the socket.
3. Keep all history itself, because the Lua sends only the current room:
   * per-room item markers (orange while the count is > 0, gray at 0)
   * exit pairs recorded the first time each transition room is seen
   * boss icons from the 8 masks, 3 book icons
   * save "+" icons grayed per area bit, Mina/Hammer icons
   * the Soma marker
4. Ship its own castle-map geometry and the save-point positions per area (the Lua sends no map data).
5. Provide File > Reset and View > Connecting exits. Whether state is persisted to disk is **unknown**.
6. Save/Mina/Hammer indicators need the QoL patch (`0x020000B0` semantics). Items, exits, books, bosses and position come from vanilla RAM and should work on any AoS ROM.

---

## 11. Change log

### 11.1 In-app "Change log" tab (paraphrased; 11960-12046)

The tab has a "Patcher" box with dated entries and an empty "Tracker" box. The app has no version numbers.

| Date | Changes |
|---|---|
| 2025/09/01 | Shanoa: pause-menu portrait. |
| 2025/08/28 | Shanoa: minimum red-soul cooldown 50f; 400f cooldowns -> 350f; Man-Eater 80f -> 150f; Giant Bat MP capped at 27 in bat form (cost unchanged); damage dealt with an active familiar restores MP. |
| 2025/08/27 | Doppelganger swap input Attack+Ability -> Select; map on Up+Select. |
| 2025/08/25 | Added Doppelganger; soul ban list adjusted for it; added Harmony of Dissonance quicksave; added Play as Shanoa; added adjustable starting stats; the main-menu "Select Data" description now marks a patched ROM; added BGM mute. |
| 2025/07/20 | Added Press down to save and Softcore mode. |
| 2025/07/11 | Added disable manual equipping; added soul ban list; banned equipment is renamed (example "Positron Rifle" -> "[X]PositrnRfle", a stray text node inside the list); ban tables sorted by name. |

### 11.2 Earlier history (Discord #iron-soul, `research/kemono/ironsoul_channel.txt`)

| Date | Event | Line |
|---|---|---|
| 2025-06-02 | First release of the QoL patch + tracker | 5133 |
| 2025-06-02 | fusecv review (odd `cmp` encoding at 0x08113EEC in that build, socket approach) and the author's answer: hooks in the German bestiary text, the moved 0x080D7080 conflict, boss-rush timer reuse, Hammer shop hook list | 5223-5258 |
| 2025-06-02 | Lua script fix pushed | 5261 |
| 2025-07-07 | "BIG update": presets + Weapon Box (in neither preset) | 5529-5537 |
| 2025-07-13 | Soul bans (app says 2025/07/11) | 5572 |
| 2025-07-20 | Softcore mode | 5633 |
| 2025-08-26 | Starting stats, Doppelganger, HoD quicksave, Shanoa | 5961 |
| 2025-08-27/28/29 | Doppelganger input; Shanoa cooldowns; bat/familiar changes | 6309, 6430, 6554-6560 |
| 2025-09-01 | Final update; pools 0x08113DF0 / 0x087AC000 ("7ac0 -> taco -> daco") | 6700, 6722 |
| 2026-02-15 | Fuse's relink re-implementation `copper_qol20260213.tar` (not downloadable) | 7260 |

---

## 12. Other help panels (paraphrased)

* **RULES ("Copper Soul"):**
  * Copper Soul = an AoS challenge on specific randomizer settings plus extra rules.
  * Automated rules (highlighted in the app): banned book souls are allowed for the whole Graham fight; Graham only after all earlier bosses (or as many as possible if Skula is behind Graham); one save-room heal per area (orbs allowed); Mina heals once; one Hammer purchase; save at the first save point to enable suspends; immediate equipping of new gear including duplicates; a boss kill breaks equipment back to the initial loadout (default gear does not break); one of each found consumable, duplicates consumed at once (Anti-Venom/Uncurse Potion excepted).
  * Soul bans: healing (Dryad, Persephone, Alura Une, Succubus, Giant Worm), rush (Manticore, Devil, Curly; waterfall only), invincibility (Kyoma Demon, Final Guard).
  * Not automated: glitchless; death ends the run; Flesh Golem allowed for Rotten Food.
* **Patch order:** see section 2.
* **Right-panel placeholder:** explains that fuller explanations appear there after clicking a `?` box.
* **Intro (Patcher tab):** title "Castlevania: Aria of Sorrow", subtitle `"Copper Soul Challenge" Quality of Life Patch`.
  * The patch makes the Copper Soul rules easier to follow. It is meant to be used with the Aria of Sorrow Randomizer (link https://aosrando.surge.sh/) on the "CopperSoul" preset, in either order.
  * Every feature is a standalone add-on that also works on an unpatched ROM; other settings or hacks carry no guarantee.

---

## 13. Ban-list universes (IDs as shown in the UI, hex)

* **Weapons (59):** 00 Knife ... 3A Valmanway (full list in the weapon table, section 9).
* **Armor/accessories (45):** 00 Casual Clothes, 01 Cloth Tunic, 02 Gym Clothes, 03 War Fatigues, 04 Ninja Suit, 05 Soldier Uniform, 06 Pitch Black Suit, 07 Olrox's Suit, 08 Dracula's Tunic, 09 Leather Plate, 0A Copper Plate, 0B Iron Plate, 0C Steel Plate, 0D Silver Plate, 0E Gold Plate, 0F Eversing, 10 Samurai Armor, 11 Silk Robe, 12 Elfin Robe, 13 Death's Robe, 14 Demon's Mail, 15 Armor of Fire, 16 Armor of Water, 17 Blocking Mail, 18 Army Jacket, 19 Cape, 1A Crimson Cloak, 1B Black Cloak, 1C Pendant, 1D Heart Pendant, 1E Scarf, 1F Red Scarf, 20 Ancient Belt, 21 Black Belt, 22 Skull Necklace, 23 Flame Necklace, 24 Satan's Ring, 25 Tear Of Blood, 26 Lucky Charm, 27 Rare Ring, 28 Soul Eater Ring, 29 Rune Ring, 2A Sherman Ring, 2B Gold Ring, 2C Chaos Ring.
* **Red souls (55):** ids 01-37 as in the cooldown table.
* **Blue souls (24):** 01 Flying Armor (warn), 02 Giant Bat (warn), 03 Black Panther, 04 Buer, 05 Witch, 06 Giant Ghost, 07 Final Guard, 08 Great Armor, 09 Catoblepas, 0A Bone Pillar, 0B Cagnazzo, 0C Big Golem, 0D Shadow Knight, 0E Creaking Skull, 0F Medusa Head, 10 Persephone, 11 Alura Une, 12 Devil, 13 Manticore, 14 Curly, 15 Sky Fish, 16 Imp, 17 Alastor, 18 Death.
* **Yellow souls (35):** 01 Undine (warn), 02 Skula (warn), 03 Zombie Officer, 04 Iron Golem, 05 Dead Warrior, 06 Peeping Eye, 07 Succubus, 08 Flesh Golem, 09 Tsuchinoko, 0A Giant Worm, 0B Wooden Golem, 0C Zombie, 0D Lubicant, 0E Headhunter, 0F Basilisk, 10 Erinys, 11 Mimic, 12 Arc Demon, 13 Poison Worm, 14 Ectoplasm, 15 Gargoyle, 16 Skeleton Knight, 17 Minotaur, 18 Golem, 19 Triton, 1A White Dragon, 1B Quezlcoatl, 1C Gorgon, 1D Dead Crusader, 1E Red Crow, 1F Lilith, 20 Bael, 21 Stolas, 22 Ghost Dancer, 23 Gremlin.

The tables are rendered sorted by name. The enums come from the bundle (`b`, `R`, 9539-9771) and use the bundle's spellings, e.g. `Quezlcoatl`, `Tear Of Blood`, `Gungner`.

---

## 14. Gaps and caveats

* **No ROM:** every footprint comes from a synthetic buffer. Content that the patcher copies or derives from the ROM is not representative: the "[X]" renames, which scan for `01 00`-delimited strings, and the Weapon Box count byte. Addresses and sizes of writes are exact. The renamer writes bypass the logger by design and are listed from code reading only.
* **Semantics of individual hooks** (what each patched vanilla instruction did) need the real ROM. With a ROM, `node tools/re/qol-harness.js disasm '<json>' --rom <file>` disassembles the emitted code in context. Without one, only the QoL-emitted code was disassembled (Mina, Hammer, save heal, All bosses, in-game tracker, small features). Softcore, HoD, Doppelganger and Shanoa code was **not** traced instruction by instruction.
* **CopperSoulTracker.exe** was not examined (by instruction). Its port fallback, persistence, map assets and rendering are unknown.
* Lua item-flag bug and area-index naming (0..9 = help-list order, 10/11 unnamed) are INFERRED.
* Help and changelog texts are paraphrased. Verbatim text: `node tools/re/qol-harness.js dump`.
