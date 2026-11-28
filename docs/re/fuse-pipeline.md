# Fuse "Aria of Sorrow Randomizer 2": generation pipeline and headless API

Target: `research/fuse/aosrando-opt-bundle.js` (the beta build of https://aosrando.surge.sh/beta/, page version string **`20260913`**).
Written for page version `20260531`; on 2026-10-24 the minified names, line numbers, module numbers and the option table were updated to `20260913` (names and line numbers mapped by aligning the two pretty files, docs/FUSE-ENGINE.md section 5.2, step 5) and its two new stages added (Section 7.2: 43a, 44a). Harness results quoted below (counts, logs, timings) were recorded with `20260531` unless stated.
Harness: [`tools/re/fuse-headless.js`](../../tools/re/fuse-headless.js).

## Conventions

* **Line numbers** refer to `research/pretty/fuse.js` (the js-beautified bundle). Webpack module 3 (Scala.js core + UI) spans roughly lines 92 to 50122.
* **Symbols** such as `ne`, `Zt` and `Qn()` are the minified identifiers in module 3 (`research/fuse-modules/m03.js`). The Scala class names were resolved at runtime by reading `X.prototype.$classData.name` through an accessor hook (see the symbol map in Section 2).
* **VERIFIED** means observed by running the original bundle in Node/jsdom, or an unambiguous reading of the code. **INFERRED** means reasoned from code, names or the changelog, but not executed to completion. No real ROM is available, so nothing past the first ROM-content-dependent stage could be run.
* "pretty" without a file name means `research/pretty/fuse.js`.

---

## 1. Summary

| Topic | Finding | Status |
|---|---|---|
| Stack | Webpack 4 + React 16.7 + Scala.js 1.5.1 fullOpt (`linkerVersion:"1.5.1"`, m03 header). Entry: module 2 → module 3. The tail of module 3 (pretty 50466-50479) calls `Qn()`, creates `div#randomizer`, reads `location.search`, and renders `aosrando.gui.RandoInterfaceTop.Comp` with ReactDOM. | VERIFIED |
| ROM input | One file is accepted, via a file `<input>` (not `multiple`) or by dropping it on the container. It is read with `FileReader.readAsArrayBuffer` and copied into a **fixed 8,388,608-byte buffer**: larger inputs are truncated and smaller ones are zero-padded (`$e`, pretty 5997-6019). The "Load From Local Storage" button reads a cached copy. | VERIFIED |
| Validation | One custom weighted checksum over the 8 MiB buffer: `h=0x12345678; h += (int8(b[i])+1)*(i+1)` (int32). The expected value is **`-1899898863` = `0x8EC1D811`**. A mismatch **only shows a warning** ("CHECKSUM MISMATCH" / "Loaded rom may be corrupt, please load a clean rom"). "Randomize" still works. There is no header, game-code, region or size check. | VERIFIED |
| Seed | Signed int32. Sources: the URL `seed=` param (Scala `toIntOption`, so an invalid value becomes 0), the seed text box (`Integer.parseInt`; invalid input keeps the old value), and "Roll New" (`new java.util.Random(Date.now()).next(32)`). | VERIFIED |
| RNG | `scala.util.Random(new java.util.Random(seed.toLong))`, built once at the start of `Randomizer.randomize` (`Ov(n.va.Ga)`, pretty 1933). Every stage draws from it in sequence. Output matches `java.util.Random` exactly. | VERIFIED |
| Anti-manip | A random u32 from the seed RNG is written to ROM `0x080041A4` (pretty 5093-5094). | VERIFIED (write); INFERRED that the address is the game's initial RNG seed |
| Name-entry checksum | `tweaks.ChecksumDisplay$` runs last. It takes a weighted sum of the **output** ROM, seeds a second `java.util.Random` with it, writes 12 (x,y) s16 pairs to `0x08701400`, and assembles a hook at `0x080064E8` (pretty 11509-11545). | VERIFIED (code); INFERRED visual meaning |
| Pipeline | Click "Randomize" (pretty 6414-6977). Steps: revoke the old blob, apply IPS "Before" patches **or** relink `.o/.tar` objects, fold the options into `RandoOptions`, run `ne(new Zt(...))` = `Randomizer.randomize` (49 ordered stages, Section 7; 47 in 20260531), apply IPS "After" patches, then `new Blob([Int8Array])` and `URL.createObjectURL`, then a "Download" anchor. | VERIFIED |
| Output | `<a href=blob:… download="aosrand_<seed>.gba">Download</a>` (pretty 6985-6994). The seed is the signed int, so a negative seed gives `aosrand_-77.gba`. There is **no spoiler file and no IPS/BPS output**: m03 has exactly one `createObjectURL`/`new Blob`/`"download"`. The only placement record is the dev-console log. | VERIFIED |
| Size | 8 MiB in. The randomizer itself works in place on a clone (free space it uses is all below `0x08800000`). The relinker can grow the image to 16 or 32 MiB, and IPS patches can resize it. | VERIFIED (code); INFERRED for "randomizer never grows" |
| Version | `Qn().Hv = "20260913"` (pretty 614; `Jn().Ev = "20260531"` in the old build). It is emitted as `v=` in share links. A seeded link whose `v` is missing or different shows "Warning: Share Link Version Mismatch" and nothing else happens. | VERIFIED |
| Harness | `generate({rom, query, seed?, preset?, userPatches?})` drives the real UI in jsdom, or optionally calls the internal entry points directly. On a synthetic ROM it reaches the page's checksum rejection (default policy). With `FUSE_DEBUG_SKIP_CHECKSUM=1` it runs into `Randomizer.randomize` and gets through seeding, area/boss/door rando, logic and placement (118 locations). It fails at the first stage that dereferences real ROM structures. Both engines produce byte-identical logs and the same error. | VERIFIED |

---

## 2. Architecture and symbol map (VERIFIED at runtime)

| Symbol | Scala class / role | Defined (pretty) |
|---|---|---|
| `Qn()` → `Jn` | `aosrando.AoSRandoInterface$`. Data init: `Hv` (version), `oD/pD` (m31 → requirement map), `mD/nD` (m30 → requirement map), `kD/lD` (m25 hex list), `iD/jD` (m24 hex list), `gD` = `ReplaceLink$GameConfig(ul=0x080000C0, Wo=0x080E0334, um=0x086511E8, tt=m25 list, st=m24 list, rt=[0x080E0330])` (`new Ik(...)`), `fD` = merged `logic.XmlMap` from the graphml modules m04-m16 | 494-618 |
| `Ee()` → `Ae` | `aosrando.gui.InterfaceOptions$`. `Do` = the 41 option definitions, in share-link order | 5499-5585 |
| `jt()` → `Tt` | `aosrando.OptionPresets$`. `yc` = default `RandoOptions`; `sz` = Seq of 30 (name, RandoOptions) pairs | 1395-1649 |
| `YS` | `aosrando.RandoOptions` (settings, 42 fields: `Ga`=seed plus 41 options; `consumstat` is `Ea`, right after `weaponstat` `Ja`) | 22893 |
| `Zt` / `ne` | `aosrando.Randomizer` constructor `(rom, CQ=pD, BQ=nD, DQ=fD, Ao=builtin objs, va=settings, zb=rebase)` / `randomize()` | 1927 / 1931-5309 |
| `Rt` → `Pt.CF` | `aosrando.PatchLoadJS$`. Built-in relink objects m17-m23 (`engine_platform_register`, `entity_snap_ground`, `name_popup_reset`, `engine_pickup_reserve`, `enemy_mintaur_fake_out`, `enemy_nemesis_fix`, and since 20260913 `consumable_status`, m17) parsed as `armthumb.elf32.Elf32` | 1651-1669 |
| `Ps().Wz` | `util.RebaseConfig$` default = `util.ShiftRebaseConfig` (identity address map). After a relink, `Pd` = `util.RelinkRebaseConfig` | 9287, 17037 |
| `oe`/`ae()` | `aosrando.RomLocalStorage$` keys `IQ="aosrom"`, `PF="aosrom2"` | 5413-5419 |
| `se`/`Ce()`, `ue` | `aosrando.SimpleChecksum$` (`OQ=-1899898863`) and checksum function | 5421-5440 |
| `mt` / `$t` / `xt` | `aosrando.IPSFile` parse / apply / constants (`"PATCH"`, EOF=`0x454F46`) | 1313-1371 |
| `Ov`, `Oy`, `Wy`, `Ly` | `new scala.util.Random(int)`, `java.util.Random(long)`, `next(bits)`, `nextInt(bound)` | 18812, 18246-18268 |
| `_E(TE(),s)`, `my(_,s,10)` | `StringOps.toIntOption`, `Integer.parseInt` | 15098, 17552 |
| `lc` | `gbautils.RomAllocator` (free-space allocator) | n/a |
| `ZC()` → `XC` | `armthumb.elf32.ReplaceLink$` (relinker; keywords `code data delete replace insert append list create add hook retarget`) | n/a |
| `nk` | `gui.RandoScreen2$State(Bg=rom, kg=storageState, Wg=checksum, Bf=seed, af=optionIdx, Cf=view, $e=seedEditable, Rf=linkVersion, Af=patchState, lg=downloadUrl)` | 23157 |
| `WW` / `HW` / `JS` / `NW` / `LW` | `PatchViewComponent$IPSState(mm=before, lm=after)` / `RelinkState(jj)` / `IPSEntry` / `RelinkObject` / `RelinkArchive` | 29923-29939 |

Screens: `ScreenBase` (load ROM), `ScreenRand` (`RandoScreen2`), `ScreenInfo`, `ScreenFAQ`, `ScreenOptionInfo`, `ScreenChangelog` (pretty 5851-5994).

---

## 3. ROM loading

### 3.1 File input and drag/drop (VERIFIED)

* The UI shows "Drag rom here" / "Or select from file browser" with `<input type=file>` (`multiple=false`). The container div has `onDragOver` (calls `preventDefault`) and `onDrop`. Both paths call `$e(state, files)` (pretty 5974).
* `$e` (pretty 5997-6019) does nothing unless `files.length == 1`. VERIFIED: dropping two files leaves the page on the load screen.
* Read with `FileReader.readAsArrayBuffer`. In `onload` it does `t = new byte[8388608]` and copies `min(len, 8 MiB)` bytes through an `Int8Array` iterator. **Truncation or zero-padding is silent.** VERIFIED: 4 MiB and 9 MiB inputs were both accepted, and both got the mismatch warning.
* State becomes `RandoScreen2` with `Bg=Some(rom)`, `kg=RomStorageReadFile`, and `Wg = ue(Ce(), rom)` (the checksum).

### 3.2 localStorage cache (VERIFIED by round trip)

| Item | Behaviour | Evidence |
|---|---|---|
| Button "Load From Local Storage" | Shown when `localStorage.length > 0` (any key at all) at page start (`kg = RomStorageFound`). | pretty 5909-5911, 5962 |
| Load order | Tries key `"aosrom"` (legacy) first, then `"aosrom2"`. | 5933-5959 |
| `"aosrom"` format | Each UTF-16 char holds 2 bytes (`hi = c>>8`, `lo = c&255`). Length = 2 × chars. | 5934-5947 |
| `"aosrom2"` format | `char0 = (len >> 15) & 0x7FFF`, `char1 = len & 0x7FFF`, then a bit stream of big-endian 16-bit words packed **15 bits per char** (all chars ≤ `0x7FFF`, so no surrogates). An 8 MiB ROM becomes **4,473,927 chars**. | 5949-5959, 6047-6061; harness test decoded and re-encoded byte-identically |
| Button "Save To LocalStorage" | Shown only when `kg = RomStorageReadFile` (ROM came from a file). On click it runs **`localStorage.clear()`** (all keys) and then `setItem("aosrom2", …)`. A storage exception is swallowed. State becomes `RomStorageSaved` and the button hides. | 6040-6067 |
| After load from storage | The checksum is recomputed on the decoded bytes, with the same warning logic. | 5961 |

---

## 4. ROM validation

```text
SimpleChecksum (pretty 5425-5436, aosrando.SimpleChecksum$):
  h = 305419896                      // 0x12345678
  for i in 0 .. 8388607:  h = (h + imul(int8(rom[i]) + 1, i + 1)) | 0
  expected: Ce().OQ = -1899898863    // 0x8EC1D811  (pretty 5422)
```

* Only use of the expected value: `l = t.Db.Wg !== Ce().OQ ? <warning div> : <nothing>` (pretty 6037). The warning text is `"CHECKSUM MISMATCH"` + `"Loaded rom may be corrupt, please load a clean rom"` (6028, 6031). **The Randomize button is always rendered.** VERIFIED: synthetic ROMs generate up to a data-dependent crash.
* The checksum is computed over the **normalised 8 MiB buffer**, so a ROM with appended bytes beyond 8 MiB would still pass.
* No header, title, game code, CRC32 or size check exists (VERIFIED: grep for `A2CE|A2CP|A2CJ|CASTLEVANIA|KONAMI|crc` in m03 gives 0 hits).
* Region: only the USA (8 MiB) "Castlevania: Aria of Sorrow" is expected. This is INFERRED from the project brief and from hardcoded USA-style addresses such as `0x080E0334`. It cannot be confirmed without a dump. Use `node tools/re/fuse-headless.js --checksum rom.gba` to check a candidate.
* Changelog: "Update 23 (2020/10/17): Added checksumming of input rom"; "Update 53 (2022/10/02): … Improved load checksum."
* VERIFIED: the harness reimplementation `fuseChecksum()` equals the page's `ue()` on a synthetic ROM (`-1328049823`).

---

## 5. Share link and query handling

### 5.1 Parser (pretty 5854-5901, inside `RandoInterfaceTop`)

| Rule | Behaviour | Status |
|---|---|---|
| Source | `location.search` minus the leading `?` (pretty 50471). **No percent-decoding anywhere**: m03 contains no `decodeURI*`, `URLSearchParams` or `unescape`. | VERIFIED |
| Split | Java `String.split("&")` (trailing empties dropped). Each part is split at the **first** `=`. Parts with no `=` are ignored. | VERIFIED (code) |
| Duplicates | Last occurrence wins (`?seed=1&seed=2` gives seed 2). | VERIFIED |
| Options | For each of the 41 options, if the key is present use `opt.Fc(value)`, else `opt.$b()` (the default). Unknown values silently fall back to the **default** (`logic=Bogus` → `AreaTechTiers2`). Values are case-sensitive for choices. Booleans are `"true"` (case-insensitive) → 1, and anything else → 0. | VERIFIED |
| `seed` | `toIntOption`: optional sign, decimal, must fit int32. Otherwise **0** (`abc`, `2147483648`, `0x10`, `" 1"` and `""` all give 0). | VERIFIED |
| `v` | Kept as `Rf` (link version) for the warning. | VERIFIED |
| Seed present | `$e=false`: the seed box, all option controls and the preset dropdown are disabled or hidden, and "Roll New" is hidden (race mode). | VERIFIED (6/6 selects disabled) |
| Seed absent | `$e=true`: seed 0, editable. The preset dropdown and "Roll New" are shown. `v` is ignored. | VERIFIED |
| Version warning | Shown iff `$e=false` **and** (`v` missing **or** `v != "20260913"`). It displays "Share link version: X" / "This page version: 20260913". Advisory only. | VERIFIED |

### 5.2 Share link generation (pretty 6369-6400, VERIFIED)

`location.href` up to `?` + `?seed=<Bf>&v=20260913&` + `key=valueName` joined by `&`. All options are included **except Obscure-view options whose value equals the default** (`Rc() !== InterfaceViewObscure || value != default`). The rendered link always has the 27 Basic/Advanced keys (9 Basic + 18 Advanced; 26 in 20260531). Obscure keys appear only when non-default (for example IronSoul adds `dropOnce=true&hidePickups=true`).

### 5.3 Option → `RandoOptions` field map (VERIFIED by calling `opt.Dc(defaults, i)` for every value)

| # | key | field | view | default | values |
|---|---|---|---|---|---|
| 0 | logic | na | Advanced | AreaTechTiers2 | AreaTechTiers, AreaTechTiersHard, AreaTechTiers2, AreaTechTiers2Hard, AreaTechTiers2Expert, AreaTechTiers2Easy, VeryRandom, VeryRandomHard, VeryRandomHardOnly, ForwardFeed, ForwardFeedHard |
| 1 | nodupes | xa | Obscure | false | false, true |
| 2 | panther | ha | Basic | Rand70Dup | Rand70Dup, FirstAlways, ExtraFairRand, Vanilla, AlwaysRand, NeverExists |
| 3 | backdash | wa | Advanced | false | false, true |
| 4 | area | Va | Basic | Vanilla | Vanilla, AreaRandom, AreaRandomLite, DoorRandom |
| 5 | boss | nb | Basic | Vanilla | Vanilla, Dead-endShuffle |
| 6 | enemy | Wa | Advanced | Vanilla | Vanilla, RandomPM10, RandomPM20, RandomP20M5, RandomP30M10, RandomNoLimit, RandomPMaxM5 |
| 7 | enemystat | mb | Advanced | Vanilla | Vanilla, Random, RandomElementOnly |
| 8 | enemypartial | Fa | Advanced | Normal | Normal, HalfAreas, HalfRooms |
| 9 | weaponstat | Ja | Advanced | Vanilla | Vanilla, Random, RandomExcludeStarter |
| 10 | consumstat | Ea | Advanced | Vanilla | Vanilla, Random |
| 11 | itempool | Pa | Obscure | Standard | Standard, AllSouls, NoSouls |
| 12 | weight | jb | Advanced | 2.5 | 3.5, 3.0, 2.5, 2.0, 1.5, 1.0, 0 |
| 13 | grahm | Sa | Advanced | BookSouls | BookSouls, AllBosses, SoulBossObjectives, NoCheck |
| 14 | kicker | Xa | Obscure | false | false, true |
| 15 | startshop | lb | Advanced | Vanilla | Vanilla, Unlocked, Unlocked30k, Unlocked3k |
| 16 | shopprice | ob | Advanced | Vanilla | Vanilla, RandHV100k, RandHV10k, RandHV2h2k, AllZero |
| 17 | shopSouls | Za | Advanced | Vanilla | Vanilla, 2PerGroup, Half, OnlySouls |
| 18 | soulPrice | cb | Advanced | 15k | 15k, 5k, 1.5k, 500 |
| 19 | startweap | ib | Advanced | Vanilla | Vanilla, RandLowMid, RandMid, RandHighTop, RandTop, RandAny |
| 20 | startarm | kb | Advanced | Vanilla | Vanilla, RandLow, RandMid, RandHigh, RandTop, RandAny |
| 21 | startacc | eb | Advanced | None | None, SoulEater, ChaosRing, RuneRing, RareRing, GoldRing |
| 22 | startyellow | Ia | Obscure | None | None, Headhunter |
| 23 | souldrop | Ma | Obscure | Random | Random, Vanilla |
| 24 | souldroprate | Na | Obscure | Vanilla | Vanilla, Always |
| 25 | itemdroprate | La | Obscure | Vanilla | Vanilla, Boosted |
| 26 | levelexp | Ba | Basic | Vanilla | Vanilla, Hard, Casual, Lvl1, BossLevels4, BossLevels6 |
| 27 | telestart | Ta | Basic | false | false, true |
| 28 | mapassist | Ra | Basic | false | false, true |
| 29 | majctr | hb | Basic | false | false, true |
| 30 | chaos | bb | Advanced | Vanilla | Vanilla, Double, Spiral |
| 31 | eyes | ua | Advanced | Vanilla | Vanilla, RespawnClassic, RespawnFastWeak |
| 32 | bigtoss | Aa | Obscure | Disabled | Disabled, Enabled, RandomMpBased |
| 33 | reqallsouls | Qa | Obscure | false | false, true |
| 34 | soulGuaren | Ha | Obscure | false | false, true |
| 35 | dropOnce | Ka | Obscure | false | false, true |
| 36 | hidePickups | Oa | Obscure | false | false, true |
| 37 | noww | gb | Obscure | false | false, true |
| 38 | obfPickups | db | Obscure | false | false, true |
| 39 | palette | Ya | Basic | Vanilla | Vanilla, Mode1, Mode1.5, Mode2, Harsh |
| 40 | music | Ca | Basic | Vanilla | Vanilla, RandomSafe, RandomMedium, RandomExpanded, RandomHV |

`RandoOptions` also has a value `RandoOptions$LogicHybridProgression$` (symbol `nM`, used at pretty 2212) that **no option exposes**. It is a legacy router reachable only through code. VERIFIED: it is not among the `logic` values.

### 5.4 Presets (30; VERIFIED through the real dropdown, then reading back the share link)

`node tools/re/fuse-headless.js --presets` prints each preset's full query. Below are only the keys that differ from the defaults. The fixed part is `v=20260913`; no preset sets `consumstat` (every preset has its default `Vanilla`, which is always written since it is an Advanced option).

| Preset | non-default options |
|---|---|
| Normal | (none) |
| Beginner | `panther=FirstAlways&weight=0&startshop=Unlocked30k&shopSouls=2PerGroup&levelexp=Casual&mapassist=true` |
| SpicyNormal | `logic=VeryRandom&nodupes=true&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&weight=1.5&kicker=true&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=Half&levelexp=Hard&telestart=true&palette=Mode2` |
| ExtraFastNormal | `panther=FirstAlways&weight=1.0&grahm=NoCheck&kicker=true&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=Half&telestart=true` |
| Area | `area=AreaRandom&boss=Dead-endShuffle` |
| AreaBeginner | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&weight=0&startshop=Unlocked30k&shopSouls=2PerGroup&levelexp=Casual&mapassist=true` |
| AreaSpicy | `logic=VeryRandom&nodupes=true&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&weight=1.5&kicker=true&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=Half&levelexp=Hard&telestart=true&palette=Mode2` |
| AreaAllBosses | `area=AreaRandom&boss=Dead-endShuffle&grahm=AllBosses&startshop=Unlocked&shopSouls=2PerGroup` |
| AreaExtraFast | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&weight=1.0&grahm=NoCheck&kicker=true&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=Half&telestart=true` |
| AreaExpert | `nodupes=true&panther=NeverExists&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomNoLimit&enemystat=Random&shopSouls=Half&levelexp=Lvl1&chaos=Double` |
| AreaRequireAllSouls | `panther=AlwaysRand&area=AreaRandom&boss=Dead-endShuffle&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=OnlySouls&startacc=SoulEater&chaos=Double&reqallsouls=true` |
| DoorAllBossesEasy | `area=DoorRandom&weight=0&grahm=AllBosses&kicker=true&startshop=Unlocked&shopSouls=2PerGroup&telestart=true&mapassist=true` |
| DoorAllBosses | `area=DoorRandom&enemy=RandomPM20&weight=0&grahm=AllBosses&kicker=true&shopSouls=2PerGroup` |
| **IronSoul** | `panther=Vanilla&backdash=true&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&weight=0&startweap=RandLowMid&startarm=RandLow&levelexp=Lvl1&majctr=true&chaos=Spiral&dropOnce=true&hidePickups=true` |
| **CopperSoul2024** | `panther=Vanilla&backdash=true&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&weight=0&startweap=RandLowMid&startarm=RandMid&levelexp=BossLevels6&majctr=true&chaos=Spiral&dropOnce=true&hidePickups=true` |
| **CopperSoul2026** | `panther=Vanilla&backdash=true&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&weaponstat=RandomExcludeStarter&weight=0&startweap=RandLowMid&startarm=RandMid&levelexp=BossLevels6&majctr=true&chaos=Spiral&dropOnce=true&hidePickups=true` |
| SGLive2020 | `logic=AreaTechTiers` |
| Tournament2021 | `logic=AreaTechTiers&area=AreaRandom&boss=Dead-endShuffle&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=Half` |
| SGLive2021 | `logic=AreaTechTiers&panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=Half` |
| Tournament2022 | same as SGLive2021 |
| SGLive2022 | `logic=AreaTechTiers&panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=Half&startweap=RandLowMid&startarm=RandLow&majctr=true&noww=true&obfPickups=true&palette=Mode1.5` |
| Tournament2023 | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&enemystat=Random&grahm=SoulBossObjectives&startshop=Unlocked30k&shopprice=RandHV100k&shopSouls=Half&startweap=RandLowMid&startarm=RandLow&majctr=true&palette=Mode1.5` |
| SGLive2023_Element | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&enemystat=Random&grahm=SoulBossObjectives&startshop=Unlocked3k&shopprice=RandHV10k&shopSouls=Half&soulPrice=1.5k&startweap=RandLowMid&startarm=RandLow&levelexp=Casual&majctr=true&noww=true&obfPickups=true&palette=Mode1.5` |
| SGLive2023_Backdash | `panther=Vanilla&backdash=true&area=AreaRandom&boss=Dead-endShuffle&startshop=Unlocked3k&shopprice=RandHV10k&shopSouls=Half&soulPrice=1.5k&startweap=RandLowMid&startarm=RandLow&majctr=true&noww=true&obfPickups=true&palette=Mode1.5` |
| SGLive2023_Magician | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&enemystat=RandomElementOnly&itempool=AllSouls&grahm=AllBosses&startshop=Unlocked3k&shopprice=RandHV10k&shopSouls=Half&startweap=RandMid&startarm=RandMid&startacc=ChaosRing&noww=true&obfPickups=true&palette=Mode1.5` |
| SGLive2024_Dracula | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&enemystat=RandomElementOnly&grahm=AllBosses&startshop=Unlocked3k&shopprice=RandHV10k&startweap=RandMid&startarm=RandMid&startacc=RuneRing&startyellow=Headhunter&souldroprate=Always&majctr=true&chaos=Spiral&noww=true&obfPickups=true&palette=Mode1.5` |
| SGLive2024_Thief | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&enemystat=RandomElementOnly&itempool=AllSouls&grahm=SoulBossObjectives&shopprice=RandHV10k&shopSouls=OnlySouls&startweap=RandLowMid&startarm=RandLow&startacc=RareRing&itemdroprate=Boosted&majctr=true&noww=true&obfPickups=true&palette=Mode1.5` |
| SGLive2024_StatsEnemies | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&grahm=SoulBossObjectives&startshop=Unlocked3k&shopprice=RandHV10k&shopSouls=Half&soulPrice=1.5k&startweap=RandLowMid&startarm=RandLow&startacc=SoulEater&souldrop=Vanilla&levelexp=Casual&majctr=true&noww=true&obfPickups=true&palette=Mode1.5` |
| SGLive2025_PartialEnemy | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=RandomElementOnly&enemypartial=HalfAreas&grahm=SoulBossObjectives&startshop=Unlocked3k&shopprice=RandHV10k&shopSouls=Half&soulPrice=5k&startweap=RandLowMid&startarm=RandLow&startacc=GoldRing&levelexp=Casual&majctr=true&noww=true&obfPickups=true&palette=Mode1.5` |
| SGLive2025_StatSpiral | `panther=FirstAlways&area=AreaRandom&boss=Dead-endShuffle&enemystat=Random&grahm=SoulBossObjectives&startshop=Unlocked3k&shopprice=RandHV10k&shopSouls=Half&soulPrice=5k&startweap=RandLowMid&startarm=RandLow&startacc=GoldRing&levelexp=Casual&majctr=true&chaos=Spiral&noww=true&obfPickups=true&palette=Mode1.5` |

Selecting a preset maps each option through `opt.Gc(presetSettings)` (pretty 6149-6161), the same index space the share link uses. VERIFIED equivalence: for IronSoul, CopperSoul2024, CopperSoul2026 and Normal with seed 4242, all four paths produced identical generation logs on synthetic data. The paths were (a) UI dropdown plus seed typed, (b) direct preset, (c) UI share link, (d) direct share link.

---

## 6. Seed and RNG

| Item | Detail | Evidence | Status |
|---|---|---|---|
| Type | Signed int32 `RandoScreen2$State.Bf` → `RandoOptions.Ga`. | 6969-6970 | VERIFIED |
| URL | `seed=` → `toIntOption`, else 0. | 5901 | VERIFIED |
| Text box | `onChange`: `Integer.parseInt(value, 10)`. On failure the previous seed is kept. Enabled only if the URL had no seed. | 6107-6126 | VERIFIED (code) |
| Roll New | `new java.util.Random(Date.now()).next(32)`. This is the **only** `new Date` in m03. | 6128-6136 | VERIFIED |
| Main RNG | `e = Ov(seed)` = `scala.util.Random(new java.util.Random(seed.toLong))` (sign-extended). Scramble `seed ^ 0x5DEECE66D`, LCG `×0x5DEECE66D + 0xB mod 2^48`. `Wy(N,bits)` = `next(bits)`, `Ly(N,n)` = `nextInt(n)`. | 1933, 18246-18268, 18812 | VERIFIED: for seeds 0, 12345, -1 and 2147483647, `next(32)` and `nextInt(55,21,33,2,10,256,117)` equal a BigInt `java.util.Random` reimplementation |
| Single stream | One RNG object (`e`) is passed to every stage in order. Any stage that draws a different number of values shifts every later stage. So **all option-gated stages must run in the exact order shown in Section 7** for byte-identical reproduction. | 1931-5309 | VERIFIED (code) |
| `obfPickups` | When enabled, one extra `next(32)` is drawn **immediately after seeding**. Every stage then differs from the same seed without obfuscation. | 1945-1947 | VERIFIED |
| Other RNGs | `ChecksumDisplay` seeds its own `java.util.Random` from a checksum of the output ROM (11513). No other `Ov`/`new Oy` exists (3 constructions total: 1933, 6134, 11513). | grep | VERIFIED |
| No ambient randomness | m03 has 0 `Math.random`, 0 `setTimeout`/`setInterval`/`Worker`/`Promise`. React (m33/m35) uses timers and `Math.random` only internally. | grep | VERIFIED |

**Anti-manip** (changelog Update 1: "Anti-manip implemented"; credits: "The starting rng seed is randomized, so standard manips will not work"): pretty 5093-5094 runs `ie = Wy(e.N, 32); write32(rebase(0x080041A4), ie)`. The write is VERIFIED. That `0x080041A4` holds the game's boot RNG seed literal is INFERRED.

**Name-entry checksum** (changelog Update 47: "Added name entry checksum"): `tweaks.ChecksumDisplay$.cc` (pretty 11509-11545) runs as the last randomizer stage.

* `cs = 0x12345678; cs += imul(int8(out[i]), i+1)` over the whole output ROM (no `+1` on the byte, unlike the input checksum).
* `rng = new java.util.Random(cs)`.
* For `k` in 0..11, group `g = k<4 ? 0 : 1`: `x = YG[g][k&1]` range, `y = ZG[g]` range, with `YG = [[(6,40),(198,232)],[(-2,40),(192,232)]]` and `ZG = [(7,33),(-8,24)]` (pretty 8548-8550).
* It writes s16 x, s16 y at `0x08701400 + 4k`, ARM-Thumb code at `0x08701430`, and a hook at `0x080064E8`. Code and constants are VERIFIED. That this draws 12 position-varied markers on the name-entry screen so racers can compare ROMs visually is INFERRED.
* **Gap G2 resolution (composition with the CopperSoul QoL, docs/re/combo-order.md):**
  * The hash covers Fuse's *working* ROM, i.e. the input including IPS "Before" patches, plus everything Fuse wrote, but **not** IPS "After" patches (`Ko().cc(t, n.zb)` is the last statement of `ne`, pretty 5308; "After" IPS are applied at 6964).
  * When the QoL is applied after Fuse (order A), the 48-byte table equals Fuse alone. When it is applied before Fuse (order B), the table depends on every QoL byte. VERIFIED: 20/20 synthetic runs, and a re-implementation of hash + `java.util.Random` + ranges (`tools/re/combo-oracle.js`) reproduces Fuse's table every time.
  * The visual meaning is now corroborated by the QoL patcher's help text, which says the patch order only changes "graphics in the top-corners of the naming screen" (pretty/qol.js 12387). The x ranges 6-40 / 198-232 and y ranges -8-33 are the top corners of the 240×160 screen. Still not observed in an emulator.

---

## 7. Generation pipeline (ordered)

### 7.1 "Randomize" click handler (pretty 6414-6977), VERIFIED order

| Step | What | Evidence |
|---|---|---|
| 0 | `ke(state)`: `URL.revokeObjectURL(previous download url)` | 6419, 7001-7004 |
| 1 | If no ROM is loaded, nothing happens. | 6420-6421 |
| 2a | **IPS mode** (`Af: IPSState`) with non-empty `mm` ("Before"): `rom = foldLeft(mm)($t(patch, rom))`, rebase = `Ps().Wz` (identity). | 6425 |
| 2b | **Relink mode** (`Af: RelinkState`) with non-empty `jj`: dedupe "share" objects (`"Dropping duplicate share %s version %s"`, keep the highest version), then run the `ReplaceLink` relinker over the vanilla code `[0x080000C0,0x080E0334)` and data `[0x080E0334,0x086511E8)` chunks, the replacement chunks and the symbol lists. Logs `"Mapping %08X to %08X size %X (end %08X)"` and `"%s - %08X"`. Result: new ROM image + `RelinkRebaseConfig`. | 6426-6957 |
| 2c | Otherwise rebase = `Ps().Wz`. | 6958 |
| 3 | `settings = foldLeft(zip(Ee().Do, af))(new RandoOptions(seed, defaults…))((s,(opt,i)) => opt.Dc(s,i))` | 6959-6961 |
| 4 | `out = ne(new Zt(rom, Qn().pD, Qn().nD, Qn().fD, PatchLoadJS.CF, settings, rebase))` | 6964 |
| 5 | IPS mode with non-empty `lm` ("After"): `out = foldLeft(lm)($t(patch, out))` | 6964 |
| 6 | `new Int8Array(out) → new Blob([...]) → URL.createObjectURL` → state `lg` | 6965-6974 |
| 7 | Render `<a href=url download="aosrand_"+seed+".gba">Download</a>` | 6985-6994 |
| err | Any exception in 2-6 propagates uncaught (React rethrows it). There is no UI message and no Download link. | VERIFIED (jsdom `error` event) |

### 7.2 `Randomizer.randomize` = `ne` (pretty 1931-5309), stage order

The gate column uses option keys from Section 5.3. "always" means unconditional. Classes were VERIFIED at runtime. Stage boundaries were VERIFIED by code reading. Behavioural descriptions beyond the code are INFERRED from class names and strings.

| # | Stage (class) | Gate | Pretty lines | Notes / log strings |
|---|---|---|---|---|
| 1 | Clone ROM `t = LF.clone()`. Copy the logic graph. `rng = Ov(seed)`. Log `"Seed: N"` | always | 1932-1944 | Reads come from `t` or from the original `LF`. Writes go to `t` |
| 2 | Extra `next(32)` | obfPickups | 1945-1947 | anti-comparison |
| 3 | `RomAllocator(rebase(0x0870F000), 0x9D000)` for built-in object linking | always | 1948 | |
| 4 | Pick the 3 Dracula souls: bullet `0x501+nextInt(55)`, guardian `0x604+nextInt(21)`, enchanted `0x703+nextInt(33)`. Inject them into the requirement maps (`dracula_bullet/guardian/enchanted`) | always | 1949-1954 | |
| 5 | Add a `malphas` requirement to `item_23` (and `item_51` with area rando) | boss=Dead-endShuffle | 1956-1995 | |
| 6 | `AreaRandomizer$`: pair area doors and patch door data. Logs `"a <=> b"` | area=AreaRandom/AreaRandomLite | 1996-2079 | Lite = distance-limited pairing (INFERRED from the `Sj` distance filter at 2021-2041) |
| 7 | `tweaks.BossShuffle$`. Log `"Shuffling bosses"` | boss=Dead-endShuffle | 2080-2159 | |
| 8 | `tweaks.GrahmCheck$`: `1 + nextInt(2)` (1 or 2) objectives (pretty 2163). Log `"Added trigger: t:…"` | grahm=SoulBossObjectives | 2160-2197 | |
| 9 | `EnemyRandomizer$.Fk`, then `PickupReserveSlots$.hp` (built-in `engine_pickup_reserve`), then `MinotaurFakeOut$.hp` (`enemy_mintaur_fake_out`) | enemy≠Vanilla | 2198-2200 | enemypartial is consumed inside |
| 10 | `EnemyGuarenteeSoul$.jp` | soulGuaren | 2201-2203 | |
| 11 | `DoorRandomizer$.jp`. Log `"Number of door pairs: "` (debug flag) | area=DoorRandom | 2204-2206 | |
| 12 | **Progression / logic placement.** Routers: `HybridProgressionRouter$` (unexposed), `AreaTechTiersRouter$.ku` (AreaTechTiers[Hard]), `AreaTechTiers2Router$` + `Progression$` (AreaTechTiers2*), `VeryRandomRouter$` (VeryRandom*), `ForwardFeedRouter$.ku` (ForwardFeed*). Logs `"With rush: N"`, `"Without rush: N"`, `"Placed <Skill> at <Area - Location>"`, `"Grahm souls placed"`, `"Filters removed all, so re-adding"`, `"Moved to normal logic: "`, `"Shouldn't end up here"` | logic, panther, nodupes | 2207-4841 | |
| 13 | Location weights `100*(w+1)^weight`. Item pool via `ClassifyTreasurePool$` (`st`) or `AllSoulsTreasurePool$`. Logs `"placed item: <hex> at item_<nn>"` | weight, itempool | 4842-4925 | 118 item locations |
| 14 | **Write placements to the ROM:** for each location entity (`ItemLocation.Fz`, rebased), set byte+6 = item type and u16 +10 = item id. If the entity type (+5) ≠ 4 (pickup), set it to 4 and allocate a pickup flag from **160..191** | always | 4926-4932 | first ROM-dependent stage |
| 15 | Enemy soul-drop shuffle (`tweaks.EnemyDrops$`) | souldrop=Random | 4933-4948 | |
| 16 | `EnemySoulDropAlways$` | souldroprate=Always | 4949-4951 | |
| 17 | Grahm check patch (BookSouls / AllBosses / NoCheck / SoulBossObjectives) and the Dracula-soul **book texts**, which look up which enemy drops each soul in the **original** ROM. Log `"Boss flag mask: 0x%04X"` | always (mode by grahm) | 4952-5001 | code at `0x08708000` |
| 18 | `StartingSoulRandomize$.jp` | always | 5002 | |
| 19 | `CharInitHook$.gp` (start shop / start accessory / backdash / starting yellow soul) | startshop≠Vanilla ∨ startacc≠None ∨ backdash ∨ startyellow set | 5003-5016 | |
| 20 | Blocking-mail price = 57300. Log `"Unable to find blocking mail ??"` | always | 5017-5019 | |
| 21 | `ShopPriceRando$.Fk` | shopprice≠Vanilla | 5020-5022 | |
| 22 | `ShopRando$.Fk` (Hammer shop, shopSouls, soulPrice) | always | 5022 | |
| 23 | Enemy item-drop randomization (`EnemyDrops$`) | always | 5023-5086 | |
| 24 | `EnemyItemDropRate$` | itemdroprate=Boosted | 5087-5092 | |
| 25 | **Anti-manip** u32 → `0x080041A4` | always | 5093-5094 | |
| 26 | `StartingEquiptment$` (weapon id byte `0x08014576` + u32 `0x08014610`; armor `0x0801457E` + `0x08014614`) | startweap / startarm ≠ Vanilla | 5095-5106 | the start weapon feeds stage 43 |
| 27 | `RoomPatches$.cc`, `CutsceneSkip$.cc` | always | 5107 | |
| 28 | `KickerPatch$` | kicker | 5108-5110 | |
| 29 | `LevelExperiance$.gp` | levelexp≠Vanilla | 5111-5113 | |
| 30 | `MapAssist$` | mapassist | 5114-5116 | |
| 31 | `StartTeleport$` | telestart | 5117-5119 | |
| 32 | `DoubleChaos$` / `SpiralChaos$` | chaos | 5120-5125 | |
| 33 | `ChaosRingSpawnFix$` | always | 5126 | |
| 34 | `RequireAllSouls$` | reqallsouls | 5127-5129 | |
| 35 | `WrongWarpReset$` | noww | 5130-5132 | |
| 36 | `MajorCounter$.fu` (soul compass) | majctr | 5133-5135 | |
| 37 | `PickupsEncode$.jp` (XOR key `next(32)` + 256-byte random table at `0x08702000`) | obfPickups | 5136-5138, 12790 | |
| 38 | `BaloreKnockback$.gp` | bigtoss≠Disabled | 5139-5141 | |
| 39 | `FontCustom$.cc`, `EnemyStatRando$.Fk`, `EnemyNamePopup$.hp` (`name_popup_reset`) | enemystat≠Vanilla | 5142-5144 | |
| 40 | `DropOnceOnly$` | dropOnce | 5145-5147 | |
| 41 | `HidePickups$.cc` + `BeastiaryScreen$` | hidePickups | 5148-5154 | |
| 42 | `ChaosEyeRespawn$.gp` | eyes≠Vanilla | 5155-5157 | |
| 43 | Weapon-stat randomization (`WeaponStatRando$`, tables at `0x0870E000`) | weaponstat≠Vanilla | 5158-5219 | |
| 43a | Consumable stat randomization (`ConsumableStatRando$`, `Qo()`, an inline function; new in 20260913): per consumable of type 0/1/3 the amount (×2/×4 "+"/"++", ÷2/÷4 "-"/"--") and a 1-in-4 on-use status (Poison, Curse or Stone), a rebuilt name and icon, then the built-in `consumable_status` is linked and hooked at `0x0804B82C` | consumstat≠Vanilla | 5221-5300 | Logs only `"Warning: Cannot load object: …"` when the object is missing |
| 44 | Always-on fixes in order: `WoodenDoorFailsafe$`, `BuerBaelFix$`, `SkeletonFix$`, `BonePillarFix$`, `MinotaurFix$`, `GraphicsAllocFixes$`, `FlameSpawnFix$` (`entity_snap_ground`), `TempHitboxFix$` (`engine_platform_register`), `MovingPlatformFix$`, `MimicLagFix$`, `NemesisFix$` (`enemy_nemesis_fix`) | always | 5300 | |
| 44a | `DiscArmorFreezeFix$` (`ta(or, t, a, n.zb)`, function at 8572; new in 20260913, changelog Update 102): hook at `0x080B20B0` after Disc Armor's `bl 0x0806DFF8` (GetRoomEntitySlot); when no room-entity slot is free it continues at `0x080B20F8`. Its 28-byte helper goes into Fuse's allocator after NemesisFix | always | 5301-5302 | no log |
| 45 | `PaletteRando$.Fk` | palette≠Vanilla | 5303-5305 | |
| 46 | `MusicPitchRando$.Fk` | music≠Vanilla | 5306-5308 | |
| 47 | `ChecksumDisplay$.cc` (name-entry checksum, Section 6) | always, last | 5308 | |

Built-in objects (m17-m23) are linked by the tweaks that receive `n.Ao` (stages 9, 39, 43a and 44). The m18-m23 to tweak mapping was VERIFIED from the constructor strings at pretty 8649, 8679, 8836, 8855, 8868 and 9133.

---

## 8. ROM size through the pipeline

| Point | Size | Evidence | Status |
|---|---|---|---|
| File load | Exactly 8 MiB (truncate/pad) | 5999-6008 | VERIFIED |
| localStorage load | The stored length (8 MiB when saved by this page) | 5934-5959 | VERIFIED |
| IPS "Before" | `$t`: size = EOF-trailer size if present, else `max(len, highest record end)` | 1344-1358 | VERIFIED (Section 10) |
| Relink | New zero-filled image: copy `[0, 0x080000C0)`, then the chunks. Size = **8 MiB if end < 8 MiB, else 16 MiB if < 16 MiB, else 32 MiB**. The ARM entry branch at offset 0 is re-pointed if it targeted `0x080000C0` | 6867-6874, 6953 | VERIFIED (code) |
| Randomizer | `t = clone(input)`, same size. All fixed free-space writes (`0x08700000`-`0x087AC000`) lie inside 8 MiB | 1932, constants | INFERRED (never ran to completion) |
| IPS "After" | As for "Before" | 6964 | VERIFIED (code) |
| Download | `Int8Array(out)` as is | 6965-6974 | VERIFIED |

Scala.js fullOpt uses **unchecked array semantics**: out-of-range typed-array writes are silently dropped and reads return `undefined`. This is why synthetic data produces `TypeError: … undefined` instead of `ArrayIndexOutOfBoundsException`.

---

## 9. Output

* **ROM:** a Blob made from the Int8Array. The URL comes from `URL.createObjectURL`. The anchor text is `Download` and its filename is **`"aosrand_" + seed + ".gba"`** (pretty 6991). The download happens only when the user clicks the anchor. The page never triggers it.
* **Spoiler:** none. m03 contains exactly one `createObjectURL`, one `new Blob`, one `"download"` and one `.gba"` (VERIFIED by grep). The changelog's 2020 "I left spoiler log on this time" refers to an old build.
* **De facto spoiler (dev console):** `System.out` → `console.log` per line (pretty 38999-39009). The format is plain text lines:
  * `Seed: <n>`
  * area door pairs `x_door_n <=> y_door_m`
  * `With rush: 118` / `Without rush: 115`
  * `Placed <Skill> at <Area> - <Location name>`
  * `Grahm souls placed`
  * `placed item: <hex item id> at item_<hex loc>`
  * plus stage-specific lines (Section 7.2)

  The harness returns these as `log.generationConsole`.
* **No IPS/BPS output** of the randomized result exists.
* **Error output:** exceptions surface only on the console. The UI shows nothing.

---

## 10. User patches (Patches view)

The UI shows "Warning: Adding external patches may cause problems. Use at your own risk." A Format radio (`name=patchtype`) offers `value="IPS"` → `IPSState(mm=[], lm=[])` (the default) or `value="GRA"` → `RelinkState(jj=[])` ("Relink Obj/Tar"). The radios are disabled while the current list is non-empty, so the two kinds are **mutually exclusive** (pretty 5785-5822).

| Aspect | IPS | Relink |
|---|---|---|
| Upload | Two boxes, "Before:" (`mm`) and "After:" (`lm`), each `multiple`, by drop or file input | One box, `multiple` |
| Reading | Sequential `FileReader` chain (`De`, 5587-5606). Each file is parsed `new IPSFile(bytes)`. On `IPSFile` exceptions (null message) it logs `null` and skips the file | `pe` (5608-5646): first tries `Elf32(name, bytes)`. On `"Invalid Magic In Object: …"` it tries `TarArchive` and keeps the `*.o` members. Errors are logged and the file skipped |
| Order | Upload order is kept (append) | **Sorted by file name** (`HT(…, m_(a.Nb(), b.Nb()) < 0)`, 5643) |
| UI list | `<div style="white-space: pre;"> • name <a>X</a></div>` | Same; archives get a `+`/`-` expander |
| Applied | Before: ahead of randomization, rebase = identity. After: once randomization is done | Before randomization, through the relinker. The randomizer then uses `RelinkRebaseConfig` for every hardcoded address |

IPS semantics, VERIFIED by running the page's own `mt`/`$t` on an 8-byte buffer:

| Patch | Result |
|---|---|
| Header must be `PATCH` | Otherwise `IPSFile$InvalidHeaderException` (file skipped) |
| Record past the end (`@10 len 2` on 8 bytes) | Output grows to 12 |
| RLE record (size 0, then u16 count, u8 value) | Supported |
| `EOF` + 3-byte size | Output is resized to exactly that size, whether that truncates (4) or grows (12) |
| Missing `EOF` | Accepted. Records are applied until fewer than 3 bytes remain |
| Truncated record | `IPSFile$UnexpectedEndException` (skipped) |
| A record at offset `0x454F46` ("EOF") not at the end and not followed by exactly 3 bytes | Treated as a **record** (the output grew to 4,542,279) |

The relink keywords are `code`, `data`, `delete`, `replace`, `insert`, `append`, `list`, `create`, `add`, `hook` and `retarget` (`ReplaceLink$` fields, VERIFIED). The error strings are `"Symbol collision: "`, `"Cannot find chunk for symbol: "`, `"Missing symbol: "`, `"Unimplemented relocation type: "`, `"Cannot resolve symbol %s to add to symbol list %s"` and `"Duplicate retarget: …"` (6633-6947). The SDK format itself belongs to the relink/SDK topic and is not covered here.

---

## 11. Headless harness `tools/re/fuse-headless.js`

### 11.1 API

```js
const fh = require('./tools/re/fuse-headless.js');
const { rom, filename, spoiler, log } = await fh.generate({
  rom,                       // Uint8Array, any size (normalised to 8 MiB exactly like the page)
  query: 'seed=1&area=AreaRandom' | '?…' | 'https://aosrando.surge.sh/?…' | { area: 'AreaRandom', majctr: true },
  seed: 1234,                // optional: replaces seed= (or is typed into the seed box with `preset`)
  preset: 'IronSoul',        // optional: chosen in the real <select>; cannot be combined with option keys
  userPatches: [{ name: 'a.ips', data, when: 'before' }, { name: 'b.ips', data, when: 'after' }]
             // or [{ name: 'x.o', data }, { name: 'y.tar', data }]   (relink; engine 'ui' only)
  engine: 'ui',              // default; or 'direct'
  trace: false,              // stage entry/exit timeline (injects the accessor hook)
  rollNew: false,            // click "Roll New" (Date.now-seeded: NOT deterministic)
  debugSkipChecksum: undefined, // DEBUG; default comes from env FUSE_DEBUG_SKIP_CHECKSUM
  checksumPolicy: 'refuse',  // or 'warn' = site behaviour (Gap G2); default from env FUSE_CHECKSUM_POLICY
  timeoutMs: 120000, onConsole: (line) => {},
});
// filename === 'aosrand_<seed>.gba'; spoiler === undefined (Fuse produces none)
// log: { engine, pageVersion, bundleModified, input, checksum{computed,expected,ok,pageWarning,debugSkip},
//        query, effectiveQuery, shareLink, effectiveSeed, optionIndices (direct), preset, warnings[],
//        patches{kind, listed[], consoleDuringLoad[]}, timings{romLoadMs, randomizeMs}, trace[], traceProblems[],
//        console[], generationConsole[], lastStage, output{size, filename}, error? }
```

Other exports: `crosscheck(opts)` (runs both engines and compares the generation log and the ROM bytes), `presetQuery(name)`, `listPresets()`, `selftest()`, `fuseChecksum()`, `normalizeRom()`, `buildQuery()`, `parseQueryLikePage()`, `pageVersion()`, `syntheticRom()`, `debugSynthItemEntities()`, `FuseHeadlessError` (`code` is one of `CHECKSUM_MISMATCH`, `GENERATION_FAILED`, `TIMEOUT`, `ARGS`, `UI`, `PATCH_MIX`, `UNSUPPORTED`, `BUNDLE`, `NO_BLOB`, `HARNESS`; `.report` holds the log).

### 11.2 CLI

```text
node tools/re/fuse-headless.js <rom> "<query>" <out.gba> [--seed N] [--preset NAME]
     [--patch file.ips[:before|:after]]... [--patch obj.o|archive.tar]... [--engine ui|direct]
     [--trace] [--report report.json] [--crosscheck] [--roll-new] [--checksum-policy refuse|warn]
     [--debug-skip-checksum]
node tools/re/fuse-headless.js --selftest [--debug-skip-checksum] [--debug-synth-item-entities] [query]
node tools/re/fuse-headless.js --presets
node tools/re/fuse-headless.js --checksum <rom>
```

Exit codes: 0 = ok, 3 = checksum mismatch refused (never with `--checksum-policy warn`), 1 = generation or other failure, 2 = usage. `<out.gba>` set to `-` writes the site filename into the current directory.

### 11.3 How engine `ui` drives the original (VERIFIED)

1. `new JSDOM(<html>, {url: 'https://aosrando.surge.sh/?<query>', runScripts:'outside-only'})`, then `window.eval(bundle)`. The bundle text is **unmodified** unless `trace` is set.
2. Shims and observers only:
   * `URL.createObjectURL` / `revokeObjectURL` (jsdom lacks them) keep a url → Blob map.
   * `FileReader.prototype.readAsArrayBuffer` is wrapped to count pending reads.
   * A `VirtualConsole` captures console lines and jsdom errors.
   * A `window` `error` listener captures the original exception object.
3. Set `input.files` on the ROM `<input>` and dispatch `change`. Wait for the `Randomize` button and for 0 pending reads. Read the page's own verdict from the "CHECKSUM MISMATCH" text, then apply the harness gate.
4. Optional steps:
   * Preset: set the `<select>` value through the native setter and dispatch `change`. Type the seed into the `<input>` through the native setter and dispatch `input`.
   * "Roll New": click it.
   * Patches: click "Patches", click the `GRA` radio for relink, set `files` on the right `<input>`, and wait for the FileReaders.
5. Read the rendered share link, which gives the effective query and seed. Dispatch `click` on `Randomize`. Generation is synchronous. Any uncaught exception becomes `GENERATION_FAILED`.
6. Take the anchor with a `download` attribute. Look up its `href` in the Blob map and read the Blob with jsdom's `FileReader`. Return the `download` attribute as the filename.

Each call uses a fresh JSDOM and a fresh bundle evaluation, so no state is shared between runs. Cost on this machine: about 0.4 s to evaluate, 0.25 s to load the ROM, and 0.25 s of generation before the synthetic crash.

**Checksum policy.** The site only warns. The harness **refuses** with `CHECKSUM_MISMATCH` (exit 3) after the page has flagged the ROM, because an oracle run on a bad dump is meaningless. With `FUSE_DEBUG_SKIP_CHECKSUM=1` (or `--debug-skip-checksum` / `debugSkipChecksum:true`) it proceeds exactly like a user who ignores the warning, and adds a `DEBUG:` warning to `log.warnings`.

**Gap G2 resolution: site-equivalent policy `'warn'`.** Some inputs are *expected* to fail the check. The main case is a clean ROM that was first patched by the CopperSoul QoL (order QoL → Fuse); its checksum is never `0x8EC1D811` (docs/re/combo-order.md section 4). For those, `checksumPolicy: 'warn'` (also `--checksum-policy warn`, `--checksum-warn` or env `FUSE_CHECKSUM_POLICY=warn`) reproduces the site:

* the page's own verdict is still recorded (`log.checksum.pageWarning`);
* `log.checksum.policy = 'warn'` and `log.checksum.mismatchAccepted = true`;
* a `SITE-POLICY:` line is added to `log.warnings`;
* generation proceeds and the exit code is 0.

Unlike the DEBUG switch, the output counts as a valid reference, because it is what the site produces for that input. The two switches are independent, and `'refuse'` stays the default. VERIFIED on the synthetic ROM with both engines:

* without the policy: exit 3;
* with `warn`: `pageWarning: true, policy: "warn", mismatchAccepted: true`, then the known synthetic failure at stage 14 (`GENERATION_FAILED … empty.head`).

`tools/re/combo-oracle.js --engine real` uses `'refuse'` on the clean base (order Fuse → QoL) and `'warn'` on the QoL output (order QoL → Fuse).

### 11.4 Results on synthetic data (no ROM available)

Synthetic ROM: 8 MiB xorshift32 fill (seed `0x12345678`), checksum `-1328049823` (`0xB0D79161`).

| Run | Result | Status |
|---|---|---|
| Default policy, `seed=12345` | Page renders "CHECKSUM MISMATCH" → `CHECKSUM_MISMATCH: input checksum 0xB0D79161 != expected 0x8EC1D811 …` (exit 3) | VERIFIED |
| DEBUG skip, defaults, `seed=12345` (`ui` and `direct`) | Stages 1-13 run (logic and placement complete: 107 console lines, last `placed item: 100 at item_05`; trace `Randomizer.randomize > AreaTechTiers2Router.route > ClassifyTreasurePool.choose`). Fails at **stage 14** (item write-back) with `java.util.NoSuchElementException: empty.head`: random bytes make more than 32 location entities "non-pickup", which exhausts the free-flag pool 160..191 | VERIFIED |
| Same with an all-zero or all-`0xFF` ROM | Identical logs, identical failure. Placement does not depend on ROM content (vanilla map) | VERIFIED |
| DEBUG skip + `--debug-synth-item-entities` (forces the type byte of the 118 location entities to 4) | Passes stages 14-15, and also 16 (`EnemySoulDropAlways$.cc`) when `souldroprate=Always`. Fails at **stage 17** (Grahm book text: no enemy in the random ROM drops the chosen Dracula soul → `TypeError: Cannot read properties of undefined (reading 'b')` in `ga`) | VERIFIED |
| `area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM10&…` | Area rando runs (23 lines of door pairs). Fails in **stage 9** `EnemyRandomizer$.Fk` (`IndexOutOfBoundsException`, room pointers are random) | VERIFIED |
| `area=DoorRandom` (with synth entities) | Passes `DoorRandomizer$.jp` and placement, then fails at stage 17 (same `ga` TypeError) | VERIFIED |
| Presets IronSoul/CopperSoul2024/2026, seed 31337 | Area rando, then fails in `EnemyRandomizer$.Fk` | VERIFIED |
| IPS before/after (good + malformed) | Page lists `before:good.ips`, `after:post.ips`. The malformed one logs `null` and is skipped. `IPSFile.applyTo` runs before `Randomizer.randomize` | VERIFIED |
| Relink (`research/sdk/obj/game_uptime.o` + `sound_hook_t1.tar`) | Listed. The relinker runs (`Mapping 080000C0 to 080000C0 size D7850 …`, five mapping lines), then throws `RuntimeException: Converter cannot find address C688E6E1`: vanilla pointer tables in the random ROM are garbage. `ne` is never reached | VERIFIED |
| `crosscheck` (ui vs direct) on the cases above | Same generation log, same error in every case | VERIFIED |

So the harness provably drives the real code path through ROM load, checksum, the share-link parser, preset selection, the patch uploaders, the relinker entry, settings folding and the first 13-16 randomizer stages. **Generation could not complete on synthetic data.** This is expected: the remaining stages dereference real ROM tables. **Nothing was written to an output ROM in any synthetic run.**

> **Gap G1 update (2026-10-17):** this is still true for the random fills above. On the new *structure-sane* synthetic buffer of `tools/re/golden-synth-world.js`, Fuse now writes complete 8 MiB outputs for every preset and every single option value (Section 11.6). Real-ROM golden runs remain pending, because no ROM is available.

### 11.5 Using it as an oracle once a real ROM exists

1. `node tools/re/fuse-headless.js --checksum aos.gba` should print `OK`.
2. `node tools/re/fuse-headless.js aos.gba "seed=123&…" out.gba --report r.json --trace` produces the reference output plus a stage timeline, with `logIndex` linking stages to console lines.
3. `node tools/re/fuse-headless.js aos.gba "seed=123&…" x --crosscheck` should report `sameRom: true` before the faster `direct` engine is trusted.

Steps 1-3, and everything else Gap G1 asks for, are automated by `tools/re/golden-run.js` (Section 11.6).

### 11.6 Gap G1 resolution: golden runs on the user's ROM, plus a synthetic-world smoke test

**The gap.** No real ROM exists in this project, so Fuse has never produced a ground-truth output. This blocks byte-exact tests of every preset. The three Soul presets are hit hardest: `enemy=RandomPM20` draws from the single RNG stream before the logic router, so even their item placement and spoiler depend on real room data.

**What could be closed without a ROM, and what could not:**

| Item | Status | Evidence |
|---|---|---|
| A real ROM in the project | **Not available.** It must not be downloaded. The relayed user message ("Sorry, forgot to send that link") contained no link. A ROM download link could not be used in any case. | — |
| Harness that produces the hash-only golden oracle from the user's own dump | **DONE**: `tools/re/golden-run.js` (all steps, guards and verify mode below) | smoke-tested end to end, see below |
| Dump with CRC32 `35536183` ⇔ Fuse checksum `0x8EC1D811` | **OPEN (needs the ROM).** `golden-run.js` computes both and asserts both. If either check fails it runs nothing and exits 3. If exactly one passes, it prints that this contradicts the assumed equivalence. The result goes to `golden/rom-identity.json`. | code; exit-3 path VERIFIED with a synthetic file |
| Fuse writes a **complete** output ROM | **VERIFIED, but on synthetic data only.** On the structure-sane buffer, all 3 Soul presets × 3 seeds and all 106 single-option configurations (default + 105 values, seed 0) give 8,388,608-byte outputs. The `fuse-rom-writes.js` trace of all 136 configurations has **0** caught statement errors and no fatal error. | `tools/re/out-golden-debug/manifest.json` ("presets: done (9/9 ok)", "options: done (106/106 ok)"); sweep log |
| `ui` engine (unmodified bundle) equals `direct` on complete outputs | **VERIFIED (synthetic):** 106/106 option configs and 3/3 cross-checked preset runs, with the same output SHA-1 and the same console log | `crosscheck.sameRom/sameLog` in `out-golden-debug/fuse-options.json` / `fuse-presets.json` |
| Soul-preset placement depends on room data (fuse-logic.md 18, row 6) | **VERIFIED (synthetic):** see the RNG accounting table below. Only the real ROM can give the real placement. | `probe` run, Section 11.6.3 |
| Real data-dependent write ranges, `fuse-rom-usage.json` regeneration | **Pipeline DONE; real data OPEN.** `golden-run.js --update-rom-usage` regenerates it. `fuse-rom-usage-build.js` now recognises the six newly observed stage labels, and with a real sweep it drops their code-reading (`STATIC`) entries. | builder run on the synthetic sweep: no unmatched labels |
| QoL `#ti` renamer on real name tables | **OPEN (needs the ROM).** `golden-run.js` records the real slot lengths (`rom-facts.json` `qolNameTables`) and the traced renamer stores (`qol.json`) | qol-engine.md 4.1 |

#### 11.6.1 `tools/re/golden-run.js` (real-ROM mode)

```text
node tools/re/golden-run.js --rom <YOUR dump.gba>     # or AOS_ROM=<path>; full run: about 30-45 min here (estimated from the synthetic-world timings; --quick took 341 s)
     [--quick] [--seeds N | --seed-list a,b] [--option-seeds N] [--presets A,B | --all-presets] [--crosscheck all|first|none]
     [--trace-seeds N] [--qol-fuse-seeds N] [--steps identity,facts,presets,options,romwrites,qol] [--update-rom-usage] [--work DIR]
node tools/re/golden-run.js --verify --rom <dump>     # re-runs the stored configurations, compares output SHA-1 + spoiler SHA-1, exit 1 on any difference
node tools/re/golden-run.js --debug-synthetic-world [--quick]   # [DEBUG] smoke test, writes tools/re/out-golden-debug/ (refuses docs/re/golden)
```

| Step | What it runs (original code through the existing harnesses) | Output in `docs/re/golden/` |
|---|---|---|
| identity | Size, CRC-32, SHA-1, MD5, and Fuse `SimpleChecksum` of the 8 MiB-normalised input. Requires CRC32 = `35536183` and Fuse = `0x8EC1D811` | `rom-identity.json` |
| facts | Counts derived with the fuse-logic.md 19 layouts (harness code): kinds of the 118 item-location entities (flag pool 160..191 headroom), BFS room graph from `0x0850EF9C`/`0x0852320C` (rooms, enemy entities, distinct randomizable ids per room, doors), weapon icon ids ≥ 128 (see 11.6.4), QoL name-table slot lengths, `rom[0] < 59` (QoL Weapon Box variant) | `rom-facts.json` |
| presets | `fuse-headless.js` `generate`: IronSoul, CopperSoul2024, CopperSoul2026 (or `--presets`/`--all-presets`) × 20 seeds (`0..9, 42, 1234, 4242, 12345, 31337, 20260531, 2147483647, -1, -77, -2147483648`). Engine `direct` for every seed, engine `ui` (unmodified bundle) cross-check for every seed, stage trace for the first seed | `fuse-presets.json` |
| options | Default + every non-default value of every option (`fuse-settings.json`, 106 values in 20260913, 105 in 20260531) × 3 seeds (`0, 12345, -1`). `ui` cross-check on the first seed | `fuse-options.json` |
| romwrites | `fuse-rom-writes.js run --rom` for the presets, `sweep --rom --no-bytes` (137 configs; 136 for 20260531), `fuse-rom-usage-build.js` on that sweep | `fuse-rom-writes.json`, `fuse-rom-usage.real.json` (`--update-rom-usage` also replaces `docs/re/fuse-rom-usage.json`) |
| qol | `qol-headless.js` `patchTraced` on the vanilla ROM: 3 presets + every variant of `qol-writes.json` (31 in all), with UI cross-check for the presets. Then on Fuse outputs: QoL IronSoul on Fuse IronSoul, QoL CopperSoul on Fuse CopperSoul2024/2026 (first 5 seeds). For each it records the overlap with Fuse's changed bytes and the reverse patch order (Fuse on the QoL-patched ROM with the checksum override, which is what a user ignoring the site's warning gets) | `qol.json` |
| — | Run status, bundle SHA-256s, seeds, durations | `manifest.json` (now a `pending-user-rom` placeholder) |

Entry schema (`fuse-*.json`): `{id, kind, seed, engine, wk, query, effectiveSeed, filename, output{size, crc32, sha1}, changed{changedBytes, nRanges, listSha1, ranges?: [[gbaStart, len, sha1-12 of the new bytes]…]}, spoiler{lines, sha1, log?, placedItems, placementSha1, doorPairs?, enemyChanges}, trace?, crosscheck?{uiSha1, sameRom, sameLog}, error?}`. Full range lists are stored for the first seed of each preset. Option entries keep a digest unless `--option-ranges` is given. **No ROM bytes are stored.** Fuse outputs stay in memory, and `--work` (default `%TEMP%/aos-golden-work`, refused inside `docs/re`) holds only trace summaries without byte values. For the combined UI, `compareWithGolden(entry, ourOutput, ourSpoilerLines)` (exported) is the regression check.

#### 11.6.2 `[DEBUG-SYNTH-WORLD]`: `tools/re/golden-synth-world.js`

The buffer starts as the pointer-sane fill `P` of `fuse-rom-writes.js`. A synthetic world built only from the documented accessor layouts is laid over it. It contains no game bytes and is **not ground truth**. The world has 171 rooms in two door-linked chains from the fixed roots, with 362 door records (102 left/right edge pairs). There are 269 enemy entities, and the 118 item-location entities sit inside room lists (5 of them non-pickups). The world also covers: the map-square → area table, the enemy table (every Dracula-soul candidate dropped by exactly one enemy), string-table entries #123+i, #374-376 and #605+i, 4 icon sheets, the weapon table, 36 MP2K songs (only ops from Fuse's own `MP2KOpDef` table), and both chaos-room lists. Every non-fixed structure lives in `0x08600000-0x0863FFFF`, a window that neither Fuse (`fuse-rom-usage.json`) nor QoL (`qol-writes.json`) writes. The collision check reports 0 overlaps.

| Run on the synthetic world | Result | Status |
|---|---|---|
| `fuse-rom-writes.js sweep --rom world.bin --fills A` (136 configs) | 136/136 with `fatal=null` and **0** caught statement errors. On fill A/P, the Soul presets had 3 each (`Zt#16.0` EnemyRandomizer, `Zt#38.1` book texts, `Zt#77T.0` HidePickups or `Zt#81` WeaponStatRando) | VERIFIED |
| `golden-run.js --debug-synthetic-world --quick` (all steps) | identity mismatch reported and not enforced. Presets 9/9 ok, options 106/106 ok, all outputs 8 MiB. Every `ui` cross-check has the same SHA-1 and the same log. Sweep of 13 key configs: 0 errors. QoL 31/31 vanilla variants (UI = direct for both presets), 3/3 on Fuse outputs | VERIFIED (`tools/re/out-golden-debug/`) |
| `golden-run.js --debug-synthetic-world --verify --golden tools/re/out-golden-debug --steps presets,qol` (fresh process) | `verify: 40 runs compared, 0 difference(s)`, so the stored oracle is reproducible. Negative control: the same verify with `--world-seed 2` reports `9 runs compared, 9 difference(s)` (output SHA-1 and spoiler) and exits 1 | VERIFIED |
| Patch order QoL∘Fuse vs Fuse∘QoL (one seed per Soul preset) | Bytes differ **only** inside `0x08701400-0x0870142F` (the `ChecksumDisplay` 12-pair table: 17/22/20 ranges, 26-29 bytes). Spoiler identical. QoL changed none of the bytes Fuse changed. This matches the QoL help statement that patch order matters only for the naming-screen corner graphics. That statement also supports the INFERRED meaning of `ChecksumDisplay` (Section 6) | VERIFIED (synthetic) |
| `fuse-rom-writes.js` tracer vs untracked `direct` engine (same world, same seed) | Same console log. Outputs differ only in the three book texts and the `ChecksumDisplay` table, and are identical with `souldrop=Vanilla`. Cause: the tracer's `rom.V = () => rom` suppresses `ne`'s clone (`LF.V()`, 1932), so stages that read the **original** ROM (`ga`, 8712-8748) see already-shuffled souls. **Tracer write addresses are faithful. Byte values of original-ROM-dependent stages must come from `fuse-headless.js`**, which `golden-run.js` uses for every stored output hash | VERIFIED |

#### 11.6.3 RNG accounting: why the Soul presets need the real ROM

Draws were counted by wrapping `Wy` (`next(bits)`, pretty 18251), so each count is one LCG step. `Ly` (`nextInt`, 18257) calls `Wy` internally, and no rejection loop fired in these runs. Each step is attributed to the outermost traced class or `ne` statement. Seed 0 was used on three synthetic worlds that differ only in room content (VERIFIED):

| World (enemy entities) | Config | LCG steps (all) | EnemyRandomizer steps | `changed` lines | `placementSha1` (placed-item lines) |
|---|---|---|---|---|---|
| 1 (269) | default (`enemy=Vanilla`) | 981 | 0 | 0 | `fc0c80cce875` |
| 2 (258) | default | 981 | 0 | 0 | `fc0c80cce875` |
| 3 (240) | default | 981 | 0 | 0 | `fc0c80cce875` |
| 1 / 2 / 3 | `enemy=RandomPM20` | 1103 / 1095 / 1089 | 126 / 116 / 113 | 243 / 230 / 221 | `4e609036ce81` / `33cf77a8bf8d` / `3c4e991b8690` |
| 1 / 2 / 3 | preset IronSoul | 1900 / 1925 / 1882 | 124 / 130 / 118 | 243 / 230 / 221 | `bfa572fc98a1` / `b2355d16e3d0` / `11f5b907ca11` |

With vanilla enemies, placement is independent of ROM content. With enemy rando, the number of draws follows the room data, and every later stage changes, including placement. On world 1, EnemyRandomizer's 124 steps are 118 per-distinct-id picks (Σ distinct randomizable ids per room = 15·1 + 23·2 + 19·3, from `rom-facts.json`) plus 6 parameter draws, which matches fuse-logic.md 18 row 6. Per-stage steps for IronSoul on world 1: EnemyStatRando 773, enemy item drops (`Zt#44.2`) 496, item pool (`Zt#29`) 133, EnemyRandomizer 124, soul shuffle (`Zt#36`) 109, weighted placement (`Zt#31`) 88, router (`Zt#25`) 46, ShopRando 36, area rando (`Zt#12`) 34, decoy souls (`Zt#27`) 24, boss shuffle 5, Dracula souls 3, start equipment 2, `$o()` 1, starting soul 1, anti-manip `next(32)` 1. ChecksumDisplay's 24 come from its own `java.util.Random` and are included in the totals. The fixed counts (boss 5, decoys 12 + 12, soul shuffle 109, shop stock 36, checksum 12 pairs) equal the fuse-logic.md 18 formulas. The 6,800-seed statistics of fuse-logic.md 5.8 therefore stay valid only for `enemy=Vanilla`. The real Soul-preset placements will exist only in `golden/fuse-presets.json`.

#### 11.6.4 Code facts first observed on the synthetic world (VERIFIED by execution; values synthetic)

* **WeaponStatRando reads the weapon icon id as a signed byte** (`A$` accessor `+2` through `ps.Xf()`, pretty 13462-13463) and passes it to `gs` (9186). An id ≥ 128 indexes the sheet table at `(id-1)>>>6` and throws `IndexOutOfBoundsException` (first world build: CopperSoul2026 died in `gs`). Real weapon icon ids must therefore be 1..127. `rom-facts.json` `weaponIcons.iconIdAtLeast128` checks this.
* **Dracula book texts** (#374-376) become `<name of the enemy dropping the soul in the original ROM> (<name of the dropper in the output ROM>)`, framed `01 00 … 06 0A 00 00`. With `souldrop=Vanilla` the two names coincide. With `grahm=SoulBossObjectives` an objective's slot becomes `Beat <Area> boss` (observed: "Beat Cemetary boss", "Beat ClockTower boss"). For each of the three souls, `oa` (8603-8619) may also **lower the dropper's soul rarity** (enemy record `+18`). It logs `Monster soul rarity: <old> -> <new> 1/<a> -> 1/<b>` when it does, and `Monster soul rarity not adjusted. old: <old> new: <new>` when it does not. Observed on the synthetic world: "Monster soul rarity: 11 -> 10 1/17 -> 1/16". These lines are part of the spoiler log.
* **DoorRandomizer** logged `Number of door pairs: 60`. It swaps u32 `+0` and u16 `+6..+13` of paired door records and leaves `+4/+5` (screen position) alone. A non-zero pair count shifts placement (`placementSha1` `542d682677c5` vs default `fc0c80cce875`), so fuse-logic.md 5.8's "inconclusive" door-rando row is now settled.
* Write shapes per stage (labels as used by `fuse-rom-usage-build.js`): EnemyRandomizer `Zt#16.0` 1215 B/486 ranges; EnemyGuarenteeSoul `Zt#18` 8 B hook `0x080684EC` + 948 B at `0x08702C00` (110 × 8 B table + code); DoorRandomizer `Zt#20` 1440 B/240 ranges; WeaponStatRando `Zt#81` 6556 B (weapon table 108, string pointers 200, in-place icon tiles 5248, strings from `0x0870E000` 1000); PaletteRando `Zt#87.1` 1344 B (every reachable palette block); MusicPitchRando `Zt#89.0.1` 997 single-byte key writes; DoubleChaos `Zt#60` 120 B list copy at `0x08651200` + 2 pointers; PickupsEncode `Zt#69.1` XORs `+6`/`+10` of every pickup entity in the BFS rooms (item locations and heap pickups); HidePickups `Zt#77T.0` two 64-B tiles at `gs(181)` and `+512` + 28 B code + 8 B hook. These are the shapes on synthetic data. Real addresses and sizes come from the golden sweep.

---

## 12. Calling the core directly (avoiding jsdom)

There are **no exports**. Module 3 keeps everything in its closure, so any direct call needs one injected line at the start of module 3: `window.__fuseRE = s => eval(s)` (anchor `function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)`). The harness `direct` engine does exactly this inside a bare `node:qm` context.

Environment needed (VERIFIED):

* `window` = the global object, and `console`.
* **`DOMParser`** for XML. `Qn()` parses the graphml graphs with `parseFromString(x,"text/xml")`, `getElementsByTagName("node"/"edge")` and `getAttribute(...)` (pretty 564). The harness borrows jsdom's. Any XML DOMParser would do.
* No `document`. ReactDOM sees a non-DOM environment, and the entry tail then throws `Cannot read properties of undefined (reading 'getElementById')` **after** every class and `Qn()` are initialised. This error is harmless.

Minimal call set:

| Purpose | Call | Notes |
|---|---|---|
| Byte array | `new En(len)`; `.b` is the `Int8Array` | Scala `Array[Byte]` |
| Input checksum | `ue(Ce(), rom) === Ce().OQ` | |
| Seed from URL | `_E(TE(), s)` → Option (`.e()`, `.A()`) | toIntOption |
| Options | `Ee().Do` (iterate `.o()`, `.j()`, `.i()`). `opt.Nb()` key, `opt.Fc(str)` index, `opt.$b()` default, `opt.Ec(i)` name, `opt.Dc(settings,i)` apply, `opt.Gc(settings)` index of a preset | |
| Presets | `jt().sz` (Seq of `(name, RandoOptions)`: `.y()`, `.D()`), `jt().yc` defaults | |
| Settings | `new YS(seed, …41 defaults)` then fold `Dc` over the 41 options (field order in the harness, `IS_FIELDS`) | |
| Randomize | `ne(new Zt(rom, Qn().pD, Qn().nD, Qn().fD, (Pt\|\|(Pt=new Rt)).CF, settings, Ps().Wz))` → `En` | |
| IPS | `new mt(En)`, `$t(ips, En)` → new `En` | |
| Version | `Qn().Hv` | |

**Not callable without the UI** (inline closures that would have to be reimplemented):

* the query parser (5854-5901). The harness reimplements it in about 10 lines; it is trivial.
* the **relinker** (`ReplaceLink` apply, 6426-6957, inside the click handler).
* the localStorage codecs (5931-5966, 6041-6066).

For relink patches use engine `ui`. A JS reimplementation that avoids DOMParser is possible by pre-parsing the 13 graphml files, but it would no longer be "original code".

---

## 13. Risks and caveats

| Risk | Detail | Mitigation / status |
|---|---|---|
| Global state between runs | Scala.js singletons are lazily created module globals (`Sn \|\| (Sn = new gt)`). `Qn()` data is built once per page. A **global identity-hash counter** `Z` (pretty 251-273; `Q` in 20260531) assigns `hashCode` to objects lacking a custom one, in request order. Hash-set or hash-map iteration over such objects could therefore depend on earlier activity in the page | The harness uses a fresh JSDOM or vm per call. VERIFIED: the generation log was identical for a fresh page, a second click on the same page, a page after clicking all view tabs, and the `direct` engine (which never renders React, so its counter state differs). Later stages are unverified until a real ROM exists |
| Re-randomizing in one page | The randomizer clones the ROM (`LF.V()`, 1932). A second click gave an identical log | VERIFIED (log level) |
| Async | Only the `FileReader` loads (ROM, patches) and React state updates. Generation is synchronous inside the click handler. There are no workers or timers in m03 | The harness waits for pending `FileReader`s to reach 0 and for the DOM state |
| Timing | The Blob URL is revoked on the next Randomize (`ke`). The harness reads the Blob immediately | n/a |
| jsdom vs browser | Differences could appear in XML parsing (graphml, well-formed and attribute-only), `TextDecoder`-free UTF-8 script decoding (the bundle is read as UTF-8, matching `<meta charset=UTF-8>`), and V8 numeric semantics (identical, since both are V8) | Low |
| Unchecked arrays | Out-of-range writes are silently dropped. Corrupt or odd ROMs therefore do not always throw | n/a |
| Version drift | `TRACE_TABLE`/`FUNC_TRACE` and the hook anchor depend on this exact bundle (`Hv 20260913`). The trace verifies class names and reports mismatches in `log.traceProblems`. The `ui` engine without trace does not depend on minified names | n/a |
| Checksum gate is harness policy | The site allows generation with any ROM | Documented; DEBUG switch; site-equivalent `checksumPolicy: 'warn'` for expected mismatches such as QoL → Fuse (Gap G2, Section 11.3) |
| Non-determinism | Only "Roll New" (`Date.now`) | Pass explicit seeds |
| Long runs on degenerate data | An all-zero ROM with synth entities took about 150 s. The location of the time was not profiled; it is INFERRED to be the `EnemyDrops` reroll loop at 4944-4946, which retries while drops are equal | Use the xorshift fill |

---

## 14. Open items (not done)

1. **Completion of generation and the byte-level output** cannot be verified without a real ROM. Specifically unverified: the final output size (8 MiB expected), the effect of every stage after 17, and the visual meaning of `ChecksumDisplay`. Next step: run `--crosscheck` and `--trace` with a clean ROM (checksum `0x8EC1D811`).
   *Gap G1 resolution:* now automated by `node tools/re/golden-run.js --rom <dump>` (Section 11.6). On the synthetic world, every stage completes, outputs are 8 MiB, and `ui` = `direct`. Byte-level ground truth is still pending the user's ROM.
2. The game-semantic meaning of `0x080041A4` (anti-manip target) and `0x080064E8` (name-entry hook) is INFERRED. Confirm with a disassembly of a real ROM.
3. The region and dump identity behind `0x8EC1D811` is unconfirmed. No CRC32 or MD5 is stored in the page.
   *Gap G1 resolution:* `golden-run.js` asserts CRC32 `35536183` **and** Fuse `0x8EC1D811` on the same file. It writes the result, with SHA-1/MD5, to `docs/re/golden/rom-identity.json`, and if only one of the two passes it says so. **Still OPEN until the user runs it.**
4. Relink internals (chunk layout, command semantics, `share` versioning) are only summarised here. Covering them belongs to the relink/SDK topic.
5. The legacy `HybridProgressionRouter` (option `LogicHybridProgression`) cannot be reached from the UI or from share links. It was not exercised.
