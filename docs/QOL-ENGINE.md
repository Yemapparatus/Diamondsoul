# QoL engine (`src/engines/qol`)

Our re-implementation of the CopperSoul QoL patcher (coppersoulqol.surge.sh, bundle
`research/qol/assets/index-BvE3OyEr.js`, sha256 `2a3abb45...3b7d`). Its output is byte-identical to the original
for every setting (proof: [Tests](#how-the-tests-prove-equality)). The reverse-engineering reference is
`docs/re/qol-engine.md`; section numbers (§) below point there.

```ts
import { createQolEngine } from './src/engines/qol';
const qol = createQolEngine();             // throws in public builds without vendor/qol
const out = qol.patch(rom, settings);      // QolSettings from src/engines/types.ts; returns a patched copy
```

`createQolEngine(opts?)` accepts an optional `{ onTemplate(key) }` callback (used by the tests to prove that
every template is reachable). Everything else the module exports is helpers for the core/UI:
`defaultQolEngineSettings()`, `SOMA_STATS`, `SHANOA_STATS`, `clampQolStat()` (the value the original stores for a
typed stat: its reducer clamp, then its stats setter, so always an integer 0..30000; NaN becomes 0, fractions are
truncated; the same function as `clampQolStat` in `src/core/qol/settings.ts`, and the tests check both against the
original),
`isVanillaStats()`, `banLists()` (bans in write order), `toOriginalQolState()` (the original's state shape),
`equipmentBanBits()` / `soulBanBits()` (the original's 13/15-byte ban bitfields, as in its `ebans`/`sbans` links),
and the enums.

## Division of labour

| Where | What |
|---|---|
| `vendor/qol/` (third party, generated) | every pre-assembled byte run the original writes (Thumb code, literal pools, in-place texts, graphics), its data tables and texts, the Shanoa graphics blobs. Builds load the blobs from `shanoa-s2-diff.json`: only the bytes the patcher changes, plus each blob's CRC32; `QolVendor.shanoaBlobs(source)` takes the rest from the clean ROM (`source`: the pipeline's input ROM, also when QoL runs after Fuse or on the palette-patched ROM) and refuses when a CRC32 does not match, so no build carries the game's own graphics bytes (docs/PUBLIC-RELEASE.md "Konami's bytes") |
| `src/engines/qol/` (ours) | write primitives, BL encoding, the two allocators, feature order and conditions, every relocation (BL offsets, pointers), the ban tables, the ban renamer, the generated tables (stats, tracker lists, Shanoa descriptions, palette conversion) |

### Modules

| File | Role |
|---|---|
| `index.ts` | `createQolEngine()` and exports |
| `apply.ts` | the original click handler: banner, then the 22 features in the fixed order of §5 with their exact conditions |
| `patcher.ts` | `QolPatcher`: writer plus the cross-feature state of the original object (ban table addresses, Doppelganger flag, stats block); banner (`#x2`) and shared NOP (`#Ql`) |
| `writer.ts` | primitives: `seek`, `pos`, `write`, `bl`, `hook`, `alloc`, `emit` (template with holes), `u32`, `u16`, `bgr555` |
| `renamer.ts` | the "[X]" ban renamer `#ti` (§4.1) |
| `settings.ts` | `QolSettings` -> the values the original derives (ban lists in enum order, stats as u16, vanilla check) |
| `vendor.ts` | loads and validates `vendor/qol/*.json`, parses templates, decodes base64; stub detection |
| `features/*.ts` | one function per original feature method, grouped: `simple`, `bans`, `bosses`, `npcs`, `saves`, `items`, `tracker`, `doppelganger`, `shanoa` |
| `enums.ts` | generated item/soul tables in the bundle's alphabetical order |

## Feature table

Order = call order = allocation order. Every allocated address depends on the features before it, so this order is
part of the output format.

| # | Condition (from `QolSettings`) | Our function | File |
|---|---|---|---|
| - | always | banner + string pointer at `0x08507888` | `patcher.ts` |
| 1 | `muteBGM` | `muteBGM` | `features/simple.ts` |
| 2 | `character === 'shanoa'` | `playAsShanoa` (stats untouched) | `features/shanoa.ts` |
| 3 | stats (as u16) differ from 320/80/10/12/11/9 | `setStartingStat` | `features/simple.ts` |
| 4 | `enableSuspendsWithoutSaving` | `noSaveRequirementSuspend` | `features/simple.ts` |
| 5 | `enableDoppelganger` | `dawnOfSorrowDoppelganger` | `features/doppelganger.ts` |
| 6 | `enableAutoEquipItems` | `equipItemsOnPickup(weapons, armor)`; ban tables and renames only if any equipment ban | `features/bans.ts` |
| 7 | any soul ban | `soulBans(red, blue, yellow)` | `features/bans.ts` |
| 8 | `enableDisableEquipping` | `disableEquipping` | `features/simple.ts` |
| 9 | `enableBossKillGearReset` | `resetEquipmentOnBossKill` | `features/bosses.ts` |
| 10 | `enableSaveHealOncePerArea` | `saveHealOncePerArea` | `features/saves.ts` |
| 11 | `enableAutoConsumeDuplicates` | `autoConsumeDuplicatePickups` | `features/items.ts` |
| 12 | `enableIngameTracker` | `ingameTracker` | `features/tracker.ts` |
| 13 | `enableWeaponBox` | `skullKeyToRandomWeapon` | `features/items.ts` |
| 14 | `enableRevealBestiary` | `completeBestiary` | `features/simple.ts` |
| 15 | `enableAllBosses` | `requireKillingAllPreGrahamBosses` | `features/bosses.ts` |
| 16/17 | `minaHeal` 2 / 1 | 2: `disableMinaHeal` then `oneMinaHeal` (fall-through); 1: `oneMinaHeal` | `features/npcs.ts` |
| 18/19 | `hammerShop` 2 / 1 | 2: `disableHammerShop` then `hammerShopMax1Item`; 1: `hammerShopMax1Item` | `features/npcs.ts` |
| 20 | `enableDownToSave` | `pressDownToSave` | `features/saves.ts` |
| 21 | `enableSoftcore` | `softcoreMode` | `features/saves.ts` |
| 22 | `enableHODQuicksave` | `harmonyOfDissonanceQuicksave` | `features/saves.ts` |

### `QolSettings` -> original state

| `QolSettings` | original field | note |
|---|---|---|
| `character: 'soma' \| 'shanoa'` | `character` 0 / 1 | choosing Shanoa in the original UI also sets stats to 280/50/10/0/11/9; that is the UI's job (`SHANOA_STATS`), the engine only adds the Shanoa patch |
| `startingStats.{hp,mp,str,con,int,lck}` | `startingStats.{hp,mp,strength,constitution,intelligence,luck}` | stored as `value & 0xFFFF`; the engine does not clamp (the original's share links carry any u16 unclamped: `st=` goes through `wA.fromBytes`). UI input should go through `clampQolStat` |
| `equipmentBans.weapons / armor` | bitfield `AA` (weapon id, armor id + 59) | ids 0..58 / 0..44 |
| `soulBans.red / blue / yellow` | bitfield `x1` (red id, blue id + 56, yellow id + 81) | ids 1..55 / 1..24 / 1..35 |
| `minaHeal`, `hammerShop` | same, 0..2 | |
| every `enable*`, `muteBGM` | same name | |

Ban lists are written in the bundle's alphabetical name order (`enums.ts`), not id order (§3.4); ids not in the
enums are ignored, duplicates collapse.

## Primitives and allocator semantics

* **Copy and size.** `patch` works on `rom.slice()`; the output has the input's length. Writes use typed-array
  semantics: stores past the end are silently dropped (a 4 MiB input loses the banner, as in the original).
* **Addresses.** `seek(n)` keeps `n & 0xF7FFFFFF`, so GBA addresses and file offsets are interchangeable;
  `pos()` returns `cursor | 0x08000000`.
* **BL.** `bl(target)` encodes the Thumb-2 BL form from the *current* cursor (§4). A template hole that holds a BL
  is filled with `blTo(target)`, which is evaluated when the writer reaches the hole, exactly where the original
  called `bl()` (the offset depends on that position).
* **Allocators.** Code region from `0x08113DF0`, data region from `0x087AC000`. `alloc(region, cb)` hands the
  region's next free address to `cb`; afterwards the region continues at `ceil(cursor / 4) * 4`, using the cursor
  wherever the callback left it. Usually that is the end of the block, but several callbacks finish elsewhere (for
  example after writing a hook), and one Shanoa block starts at the cursor instead of at its allocated address;
  both quirks are reproduced (see the comments in `features/shanoa.ts`).
* **Shared NOP.** Save heal, Mina and Hammer each write the same `00 00` at `0x08051286`.

## Templates (`vendor/qol`)

`tools/extract-qol-vendor.mjs` walks every method of the original patcher class (plus the banner and NOP helpers)
with acorn, in evaluation order, and cuts **templates**: a template is a straight-line run of `write()` calls. A run
ends at each `seek()`, allocation callback, branch (`?:`, `&&`, `if`, loops, `switch`), assignment, declaration or
other call. Arguments that fold to constants (string literals, enum lookups such as `R.BLUE.Devil`, local constant
strings, constant arrays, template literals of constants) become literal bytes; everything else becomes a hole
`{label}`, where the label is the normalized original argument (`bl(o)`, `u32(soulBansAddr)`, ...). Runs without any
literal byte are not emitted (our code writes those values directly).

Keys are `<method>/<n>`, `n` counting the method's templates in source order. Our feature functions consume them in
the same order, so the TypeScript reads like the original structure: hook, seek, template, holes. The JSON entry
also records the seek target (`site`, a GBA address when constant) and the allocation region it was written in.

| File | Contents |
|---|---|
| `templates.json` | 138 templates, 3 909 literal bytes, 122 holes |
| `data.json` | Shanoa palette (16 RGB triples, converted to BGR555 at patch time), weapon MP table, red-soul cooldown table, blue-soul flag ids, red-soul / weapon description texts (pieces around the numbers), tracker flag checks and save-room lists, sound-table constants |
| `shanoa-s2.json` | the 87 Shanoa graphics blobs (base64) in the original write order |
| `manifest.json` | sha256 and size of each file |

The Doppelganger tiles, the Weapon Box icon, item/description texts written in place and the banner are literal
writes, so they are inside `templates.json`.

### Regenerating

```
export PATH="$PWD/.tools/node:$PATH"
node tools/extract-qol-vendor.mjs           # writes vendor/qol/* and vendor-stub/qol/*
node tools/extract-qol-vendor.mjs --check   # exit 1 if the files on disk differ (no writes)
```

The extractor asserts the bundle's sha256, evaluates the bundle once in jsdom through
`tools/re/qol-headless.js` (for enum, table and constant values computed by the original code), and cross-checks
every Shanoa blob against `docs/re/qol-blobs/manifest.json` (an independent extraction with the bundle's own
decoder). Output is deterministic (stable key order, no timestamps).

### Public builds

`vendor-stub/qol/` holds files with the same names and top-level keys plus `"stub": true` and no third-party
content. With `PUBLIC_BUILD=1` the `@vendor/qol` alias points there unless both QoL components (qol-templates and
qol-shanoa-assets) have a recorded permission in `vendor/PERMISSIONS.json`; with the stubs `createQolEngine()` throws
`QoL templates not included in this build (see docs/PUBLIC-RELEASE.md)`.

The raw dumps of the bundle's data (`tools/re/qol-blobs.js`) and the write table / listing with bytes
(`tools/re/qol-diffmap.js --bytes`) are third-party material too. They go only into the git-ignored
`tools/re/out-qol-blobs/` and `tools/re/out-<name>/` folders, a "never publish" path in `vendor/PERMISSIONS.json`
`privatePaths`. What stays in `docs/re/` has no bytes: `qol-blobs/manifest.json` (the SHA-1s the extractor
checks) and `enums.json`, and `qol-writes.json` / `qol-code-listing.txt` with addresses, lengths and disassembly
text only (`tests/e2e.test.ts` fails on a single fingerprint of the templates or blobs in them).

## Quirks reproduced

* Equipment bans do nothing without auto-equip; the renamer only runs when at least one item is banned; soul bans
  run only if at least one soul is banned (§5).
* 'Disabled' Mina/Hammer runs the disable routine and then the one-time routine (switch fall-through).
* Ban renamer (§4.1): the marker scan is bounded by the flag array's length (highest banned index + 1) and by 61 440
  bytes; only the first space is removed; vowel indices are collected once, a trailing vowel is removed last by its
  stale index (so it may delete nothing), and the result is cut to the slot, which can drop the terminator
  (`[X]Knfe` + 0x06). A missing entry throws a `TypeError`, where the original throws `o[U] is not iterable`.
* Weapon Box (§11): without a weapon-ban table the original reads `rom[null & ~0x08000000]` = `rom[0]`; a value
  >= 59 there (or a ban count >= 59, i.e. all weapons banned) selects the short "no reroll" variant. A read past
  the end of the ROM counts as "not >= 59". Only armor bans still create the (empty) weapon table and the reroll
  variant.
* The renamer and the Weapon Box read the *working copy*, so earlier QoL writes (and Fuse's, in fuse-then-qol) are
  seen exactly as in the original.
* `All bosses` writes four overlapping 2-byte values to the entity at `0x085211E1`.
* Soul-ban code changes when Doppelganger is on; Doppelganger writes two halfwords by direct store.
* Sparse literal `[27, , 34]` in the Shanoa code writes two bytes (the extractor folds arrays with `forEach`
  semantics, like `write()`).
* Shanoa descriptions are rebuilt from the tables with the original's number formatting (`String(n)`, `--` for
  "cannot cancel").

## How the tests prove equality

All comparisons are whole-ROM, byte for byte, against the original code run by `tools/re/qol-headless.js` (the QoL
bundle in jsdom, direct mode through the app's own reducer and click handler). Settings go to the oracle through
`toOriginalQolState()`. The reducer clamps typed stats, so the cases with stats a share link can carry but the UI
cannot (hp/mp 0, str/int above 9999, anything above 30000) go through a second oracle path, `oracleRawStats` in the
test: the same reducer for everything else, then the stats injected with the original's `wA.fromBytes`, exactly as
its share-link parser does. That helper also accepts "both sides throw" when both throw the renamer's TypeError.

`tests/qol.test.ts`

* without a ROM: BL encoding against addresses documented in §6, LE/BGR555 helpers, dropped out-of-range stores,
  allocator alignment, the renamer quirk, ban bitfields against the original share links, the public-build stub, and
  a differential run on a synthetic ROM with `[DEBUG-SYNTH]` name tables (presets, all single options, 100 random
  combinations, every raw u16 stat edge plus 30 random combinations with raw stats, and mutated name tables);
  `clampQolStat` (engine and core) against the value the original stores for 47 typed inputs per stat (`""`, `"abc"`,
  `"12abc"`, fractions, exponents, infinities, values past the limits);
* with `AOS_ROM`: all 31 whole-output SHA-1s of `docs/re/golden/qol.json` (recorded from the original on the real
  ROM: defaults, both presets, every option alone, single bans, "everything"); both presets against the oracle's own
  preset block; every option alone (each flag, Mina/Hammer 1 and 2, Shanoa with Soma and with Shanoa stats, stat
  edges, and the UI clamp extremes, where the oracle receives the raw typed value); each single ban in every
  category (weapons and armor with and without auto-equip); Weapon Box variants including `rom[0]` = 58 / 59 / 255
  and all weapons banned; 4 MiB and 16 MiB inputs; 500 seeded random full combinations (random ban subsets of every
  size, random stats, all flags); raw share-link stats (every u16 edge per stat, 60 random combinations with raw
  stats, and two share links run through the rendered original page from the query its own encoder builds); the
  renamer on non-vanilla name tables (a "translation" with accented vowels, multi-space names, names without
  terminators, soul tables without markers, 40 random mutations: renames, stray bytes, merged and split entries);
  inputs cut inside the name tables or the data region (14 sizes from 0 to 0x7AC04B, 8 setting variants each; where
  a ban has no name entry both sides must throw); Weapon Box without a weapon-ban table (auto-equip without bans,
  armor-only bans, bans without auto-equip) for `rom[0]` = 0, 1, 58, 59, 60, 0x80, 0xFE, 0xFF; and a coverage check
  that every template in `vendor/qol` is used.

`tests/qol-fuse.test.ts` (with `AOS_ROM`): generates Fuse IronSoul / CopperSoul2024 / CopperSoul2026 outputs for
seeds 0-2 in memory with the original Fuse bundle (`tools/re/fuse-headless.js`, engine `direct`), checks them
against the golden Fuse SHA-1s, then compares both QoL presets (and the golden SHA-1 of the paired preset) and 50
random combinations per output.

```
AOS_ROM="<path to the clean USA ROM>" npx vitest run tests/qol.test.ts tests/qol-fuse.test.ts
QOL_FUZZ=5000 AOS_ROM=... npx vitest run tests/qol.test.ts tests/qol-fuse.test.ts   # bigger fuzz
```

Default run: about 3.5 minutes for `qol.test.ts` and 1.5 minutes for `qol-fuse.test.ts`; vitest runs the two files
in parallel, about 4.3 minutes wall time together (without `AOS_ROM`: under a minute). `QOL_FUZZ=n` sets the random
combinations on the real ROM to `n`, on the synthetic ROM to `n / 5` and per Fuse output to `n / 10`, the raw-stat
and name-table mutation cases to `n / 10` (real ROM) and `n / 20` / `n / 25` (synthetic) (never below the defaults).

## Known limits

* Inputs the original UI cannot produce are mapped faithfully but not interpreted: e.g. ban ids outside the enums
  are ignored (the original only iterates enum entries), stats are written as given (u16; tested against the
  original's share-link path).
* The order qol-then-fuse is not exercised here (Fuse's side of that combination is covered by the pipeline tests);
  the QoL output itself does not depend on the order (docs/re/qol-engine.md §11, G2).
