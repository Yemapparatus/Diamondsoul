# Palette mods (`src/engines/palette`)

The **Palette** option recolors the finished ROM with one of two palette mods: **"Symphony of the Colors" v1.0** by
**JonataGuitar** (below) or **Symphony of the Colors (Masked Dedede’s version)**, a newer version of it by **Masked
Dedede** (next section, the DiamondSoul preset's palette since 2026-11-06). It is cosmetic: it changes palette data only, never a byte that Fuse, an IPS patch or the QoL patch
wrote, and never Fuse's naming-screen markers. Vanilla (no mod) is the default; every existing setting, link and
output is unchanged while it is off.

## Symphony of the Colors (Masked Dedede’s version) (`symphonyAlt`, `pal=soa`)

The recolor JupiterClimb plays with, from a ROM the site owner had with it applied (`aria recolor.gba`, CRC32
`4b533d43`); no patch file of it was published. It is a newer version of Symphony of the Colors v1.0 made by **Masked
Dedede** (the site owner was told so on 2026-11-08): v1.0 with 2,617 more colors changed (among them a black-and-red
Shadow Knight and a gold Final Guard, close to the original game's) and one more sprite sheet edited. What it changes, 139,567 bytes against the clean ROM:

* 17,430 bytes of colors in palette lists, plus 16 bytes elsewhere (two 12-byte records swapped at `0x085236C8`;
  Symphony v1.0 has the same swap);
* 50 LZ77-compressed sprite sheets (122,121 bytes of their streams): pixels re-indexed in 10 of them, only the first
  header byte in the other 40. Symphony v1.0 edits 49 of the same sheets the same way, so its BPS also carries
  re-compressed sheets: the "palette data only" said below for it is not exact.

A re-compressed sheet is Konami's whole sheet in another encoding, so the site does not ship the streams:
`tools/extract-palette-ips.mjs` writes `vendor/palettes/symphony-of-the-colors-alt.ips` (the colors and the swap, one
record per run of changed bytes) and `symphony-of-the-colors-alt.sheets.json` (per sheet: address, room, sizes,
CRC32s and only the decompressed bytes the mod changes). `src/engines/palette/sheets.ts` decompresses each sheet from
the player's ROM, applies the edit and writes it back: in place when the changed bytes are literals of the stream
(40 sheets), else compressed again by `lz77.ts` (10 sheets; optimal parse, no displacement 1, every one fits its room
with 44 bytes or more to spare). The result is the owner's ROM byte for byte outside the 50 rooms, and each sheet
decompresses to exactly the owner's; the clean ROM in gives CRC32 `5962ae94` out. Neither file holds a byte the clean
ROM has at the same place (`tests/palette-alt.test.ts`; `scan-dist.mjs` also checks the build for windows of the
sheets). The page offers no file picker for it (there is no published file); a build without it says so.

The merge takes a sheet whole or not at all: a sheet with a byte another stage changed, the QoL patch wrote first or
an IPS patch writes stays as those stages left it (`blockedWholeRanges`, `PaletteProvider.wholeRanges`). Spoiler:
`Palette: Symphony of the Colors (Masked Dedede’s version) by Masked Dedede, based on v1.0 by JonataGuitar (IPS and sprite
sheet edits for the clean USA ROM, CRC32 35536183 -> 5962ae94); 64,205 of the 64,205 bytes it changes applied, ...` (64,205: the bytes our patched clean
ROM changes, fewer than the owner's ROM because 40 sheets keep their streams).

## Credit

The colors of Symphony of the Colors v1.0 are entirely **JonataGuitar**'s work: the readme that comes with the patch
credits JonataGuitar as the artist who overhauled all of the game's palettes. The same readme also thanks LagoLunatic
(DSVEdit), sorrow (help with animations DSVEdit could not show) and Pehtronos (a fix to some soul values).

**Symphony of the Colors (Masked Dedede’s version)** is **Masked Dedede**'s newer version of it (the site owner,
2026-11-08): the colors and the sprite sheet it changes beyond v1.0 are Masked Dedede's work, the v1.0 colors it
starts from are JonataGuitar's. So every place that names it credits both, "by Masked Dedede, based on v1.0 by
JonataGuitar": the registry entry's `basedOn: 'symphony'` gives `paletteByline`, `paletteCredit` and
`paletteCreditLines` (`src/engines/palette/registry.ts`). Masked Dedede's permission for the public site is not
confirmed yet: by the site owner's decision of 2026-11-08 their version stays in the public build, as the default
palette, under JonataGuitar's permission for v1.0 meanwhile (`vendor/PERMISSIONS.json`, component
`palette-symphony-of-the-colors-alt`). The page names Masked Dedede among the people whose work makes the site
possible, never as having given permission.

The credit appears next to the control (option labels "Symphony of the Colors v1.0 — palette mod by JonataGuitar" and
"Symphony of the Colors (Masked Dedede’s version) — palette mod by Masked Dedede, based on v1.0 by JonataGuitar", and
a credit line under them naming both), in the credits strip under the header and in the page footer, in the Generate
summary, in the spoiler's `Palette:` line and `Credits:` section (one line for each artist), in `public/CREDITS.txt`,
in `README.md` and in `vendor/PERMISSIONS.json`. The descriptions on the page are our own wording.

## The file

| | |
|---|---|
| Vendored as | `vendor/palettes/symphony-of-the-colors-v1.0.bps` (byte-identical copy of the user's file) |
| Published as | `Castlevania - AoS (USA) - Symphony of the Colors by Jonata Guitar v1.0.bps` |
| Size, SHA-256 | 141,702 bytes, `03de3b167f9b79a6688d6e5aca1f8562080e191a6a35bab24108c1238df59a2c` |
| Format | BPS1, no metadata, 8 MiB to 8 MiB |
| Source | the clean USA ROM, CRC32 `35536183` |
| Target | CRC32 `00d0fddf` |
| Changes | 134,688 bytes (69,801 16-bit colors) in 181 ranges between `0x080E5382` and `0x0860AD6A`, palette data only |

`vendor/PERMISSIONS.json` lists it as component `palette-symphony-of-the-colors` (author JonataGuitar, build alias
`@vendor/palettes`, permission recorded 2026-10-23, so the public site bundles the patch), Masked Dedede's version as
`palette-symphony-of-the-colors-alt` (author Masked Dedede, based on v1.0 by JonataGuitar; `permissionGranted` by the
site owner's decision of 2026-11-08, Masked Dedede's own permission not confirmed yet), and `privatePaths` covers
`vendor/palettes/**`, `dist/**` and `dist-public/**`.
The same folder of the user's holds a different mod, "Recolor" v1.02, which also changes soul values; it is not
part of this option.

## Modules

| File | What it does |
|---|---|
| `registry.ts` | `PALETTES` (id `symphony`: name, version, author, our description, share code `soc`, vendor path, the published file name, the BPS source/target sizes and CRC32s, the file's SHA-256), `paletteMod(id)`, `paletteCredit(mod)`. Pure data; core and the UI import it. |
| `bps.ts` | Our strict BPS1 applier: `applyBps(source, patch, { sourceCrc32? })` returns `{ target, header, written }`; `readBpsHeader(patch)`; `BpsError` with codes `NOT_BPS`, `PATCH_CRC`, `MALFORMED`, `SOURCE_SIZE`, `SOURCE_CRC`, `TARGET_CRC`. It checks the magic, the patch's own CRC32, the source size and CRC32, every command against both buffers (SourceRead, TargetRead, SourceCopy and TargetCopy with signed relative offsets; TargetCopy byte by byte, so overlapping runs work), the final size and the target CRC32. It never returns a partly patched file. |
| `merge.ts` | `changedColorWords(clean, patched)`, `mergeColorWords(out, base, source, words, skip?)`, `paletteMergeStats(final, clean, patched, words, skip?)` (below). |
| `ips.ts` | `readIpsWrites(file)` (the ranges an IPS file's records write and its EOF resize, or null when Fuse's reader rejects the file), `ipsFootprint(files)` (sorted, joined ranges of all accepted files; a resize covers everything from its size on), `rangesOverlap`, `normalizeRanges`. Read exactly like Fuse's `aosrando.IPSFile` (`mt`/`$t`, research/pretty/fuse.js 1313-1358). |
| `index.ts` | `createPaletteProvider({ loadBundled?, userPatches? })` = the `PaletteProvider` the pipeline uses (`patchedClean(id, cleanRom, { sourceCrc32? })`), `checkPalettePatch` / `validatePalettePatch` (for a file the user picks), `isPaletteStub`, `PaletteError` with codes `UNKNOWN_PALETTE`, `NOT_INCLUDED`, `LOAD_FAILED`, `BAD_PATCH`, `WRONG_PATCH` (a valid BPS for something else, e.g. Recolor v1.02), `WRONG_ROM`. The provider keeps its last result, so generating again from the same ROM does not apply the patch again. |
| `browser.ts` | The browser's loader: imports `@vendor/palettes/symphony-of-the-colors-v1.0.bps?url`, fetches it once (a failed fetch is retried), and `bundledPaletteStatus(mod)` tells the page whether the build ships the file: `bundled`, `missing` (the stub) or `failed` (with the reason). |

`PaletteId = 'vanilla' | 'symphony'` and `PaletteProvider` are in `src/engines/types.ts`; `CombinedSettings.palette`
is optional (`undefined` = vanilla), so every existing caller compiles unchanged.

## Merge rule

A BPS patch describes the clean ROM, so it cannot be applied to a randomized ROM directly (its source check fails,
and its SourceRead commands would copy clean bytes over Fuse's). Instead `generateCombined` applies it to the clean
ROM (`patchedClean`), finds the colors it changes (`changedColorWords`: the aligned 16-bit words where the patched
clean ROM differs from the clean ROM) and copies each such color into the output where the stages before the merge
left it alone and no IPS patch writes it:

| Order | Pipeline |
|---|---|
| Fuse alone | `out = Fuse(clean)`; merge with base = clean, source = patched clean; DiamondSoul |
| Fuse, then QoL | `out = Fuse(clean)`; merge with base = clean, source = patched clean; then `QoL(out)`; DiamondSoul |
| QoL, then Fuse | `out = Fuse(QoL(clean))`; merge with base = `QoL(clean)`, source = `QoL(patched clean)`; DiamondSoul |

`mergeColorWords` takes a color from the source only when **both** of its bytes in `out` still equal the base and
neither lies in the IPS footprint. So a byte Fuse, an IPS patch or the QoL patch wrote is never changed, nothing
outside the mod's colors is touched, and Fuse's naming-screen markers (`0x08701400`-`0x0870142F`) stay as they are. The ROM's CRC32 does change, so players
comparing CRC32s must use the same palette choice; the file name does not change.

Three details differ from a plain byte-by-byte "copy where the byte is still clean" rule, all measured on the real ROM:

* **Whole colors, not bytes.** Fuse's "Palette Random" shuffle often changes only one byte of a color. A byte-wise merge
  would then pair Fuse's low byte with the mod's high byte, a color neither of them chose: 1,207 such colors with
  `fuse:SGLive2022` (Mode1.5) at seed 0, 1,104 at seed 3. With whole colors each color is either the shuffle's or the
  mod's.
* **QoL first: the QoL patch's own footprint.** "Play as: Shanoa" writes Shanoa's palette over the colors the mod gives
  Soma; one of them (`0x082097F6`) it writes with exactly Soma's clean value, which looks like "untouched" after Fuse.
  Comparing with `QoL(clean)` and copying from `QoL(patched clean)` keeps every color the QoL patch writes, whatever
  value it writes. (With Fuse first the merge comes before the QoL patch, which then writes over it as on any ROM.)
  This costs one more QoL run, only in this order and only with the palette on.
* **IPS patches: what the files say, not what changed.** Fuse applies the before/after IPS files inside its own stage,
  and IPS tools often write a run of unchanged bytes inside one record (nearby changes merged). Such a record leaves
  colors at their clean value, which looks untouched after Fuse; comparing bytes alone gave them the mod's color
  (16 colors for one 32-byte record at `0x085485A8`; 33 colors with JonataGuitar's own "Recolor" v1.02 IPS as a before
  or after patch). The pipeline therefore reads the files (`ipsFootprint`: exactly the files Fuse accepts, read the
  way Fuse reads them) and leaves every color with a byte in a record to the patch, in every order. A resize trailer
  covers everything from its size on. Those bytes count as kept in the spoiler, even where a patch happens to write
  the mod's own value (with the mod's IPS release as an after patch: 0 applied, all 134,688 left to the patch).

What the merge leaves to the other layers (spoiler `Palette:` line):

| Settings | Mod bytes applied |
|---|---|
| CopperSoul 2026, IronSoul (seeds 0, 2, 4, both orders) | all 134,688 |
| Fuse "Palette Random" on (`fuse:SGLive2022`, Mode1.5, seeds 0 / 3) | 125,532 / 125,819; Fuse's shuffle keeps its ~4,600 colors, the mod fills in the rest |
| QoL "Play as: Shanoa" | 10 colors of Soma's palette (`0x082097D8` region) stay the QoL patch's |
| QoL "Doppelganger soul sets" | 1 color (`0x08266798`) stays the QoL patch's |
| IPS before/after patches | every color with a byte in a record stays the patch's (Recolor v1.02 as an IPS patch with `fuse:Normal`: 28,482 applied, 106,206 left to the patch) |

Refused (`CombinedPipelineError`), before any work:

* `PALETTE_WITH_RELINK`: relink objects move data the mod recolors at fixed addresses (like `QOL_WITH_RELINK`).
* `PALETTE_NEEDS_CLEAN_ROM`: the input is not the clean USA ROM the BPS is made for (CRC32 or size). The Generate card
  says so before the click as well.
* `PALETTE_UNAVAILABLE`: an unknown palette id, or no `engines.palette` provider.

The compatibility checks (`analyzeCompatibility`) add `palette-relink` (error, with fixes), `palette-fuse-shuffle`
(note, fix: Palette Random to Vanilla), `palette-qol-graphics` (note: Shanoa / Doppelganger colors take precedence)
and `palette-ips` (note: IPS patches take precedence, in either order and with or without QoL). The presets with the
palette have no notes.

## Spoiler

```
Palette: Symphony of the Colors v1.0 by JonataGuitar (BPS for the clean USA ROM, CRC32 35536183 -> 00d0fddf); 134,688 of the 134,688 bytes it changes applied, none left to the randomizer or the QoL patch
...
Credits:
  - fusecv: the randomizer (Aria of Sorrow Randomizer 2 beta, https://aosrando.surge.sh/beta/)
  - dacoyaqi: the CopperSoul QoL patch (https://coppersoulqol.surge.sh/)
  - JonataGuitar: the palette mod Symphony of the Colors v1.0
  - abyssonym: the original Aria of Sorrow randomizer that Fuse's builds on
```

With Masked Dedede's version (`pal=soa`, the DiamondSoul preset; seed 39799291, DiamondSoul):

```
Palette: Symphony of the Colors (Masked Dedede’s version) by Masked Dedede, based on v1.0 by JonataGuitar (IPS and sprite sheet edits for the clean USA ROM, CRC32 35536183 -> 5962ae94); 64,205 of the 64,205 bytes it changes applied, none left to the randomizer, the QoL patch or the DiamondSoul layer
...
Credits:
  - fusecv: the randomizer (Aria of Sorrow Randomizer 2 beta, https://aosrando.surge.sh/beta/)
  - dacoyaqi: the CopperSoul QoL patch (https://coppersoulqol.surge.sh/)
  - Masked Dedede: the palette mod Symphony of the Colors (Masked Dedede’s version), based on v1.0 by JonataGuitar
  - JonataGuitar: the palette mod Symphony of the Colors v1.0, which Masked Dedede’s version is based on
  - abyssonym: the original Aria of Sorrow randomizer that Fuse's builds on
  ...
```

The bytes "left to" are named after the stages that actually ran: always `the randomizer` (with `(Palette Random
<mode>)` when Fuse's shuffle is on), then `the IPS patches` when IPS files are listed, `the QoL patch` when it is
applied and `the DiamondSoul layer` when that ran. Fuse alone with Palette Random Mode1.5, for example:
`125,532 of the 134,688 bytes it changes applied, 9,156 left to the randomizer (Palette Random Mode1.5)`.

Without the mod the line reads `Palette: no palette mod`, or, when Fuse's shuffle is on,
`Palette: no palette mod (the randomizer's Palette Random, Mode1.5, recolors room palettes)` (not "vanilla": the
colors are not the game's then), and the Credits section has no palette line (neither JonataGuitar nor Masked Dedede). The Generate summary says the same
("no palette mod", "no palette mod (Fuse Palette Random: Mode1.5)").

## Settings, links, presets

* Share link: our own key `pal=soc` (docs/SHARE-LINKS.md). Fuse's `palette` key is its room shuffle, a different thing;
  both originals read a link with `pal=soc` exactly as without it (`tests/palette-share.test.ts` drives Fuse's real page
  and the QoL app). An unknown value warns and gives vanilla. `dv` stays 1: no existing link changes its output.
* Preset matching ignores the palette, so "CopperSoul 2026" with Vanilla is still "CopperSoul 2026". The DiamondSoul
  ruleset sets it since 2026-10-22 (the combined preset "DiamondSoul" picks Symphony of the Colors,
  `CombinedPreset.palette`; Masked Dedede's version since 2026-11-06), and since 2026-11-08 every IronSoul, CopperSoul
  and DiamondSoul preset does (CopperSoul 2026, CopperSoul 2024, IronSoul, DiamondSoul, DVD Coppersoul: Masked
  Dedede's version, the site owner's request). Switching back to Vanilla afterwards is still that preset. The
  Fuse-only presets keep the palette choice, like Mute BGM, except that one picked while the palette is still the one
  the replaced preset set drops it back to Vanilla. DiamondSoul is the page's default since 2026-10-23, so the page
  starts with the palette. Links keep their own `pal=` (absent = Vanilla), so a link made before 2026-11-08 still
  opens without it. In a partial build without the bundled `.bps` the user loads their copy or picks Vanilla before
  Generate.
* UI state: `AppState.palette` (locked with the other settings on a page opened from a link with a seed) and
  `AppState.paletteFile` (the user's own `.bps`, allowed on a locked page, not in the link). A plain Fuse link sets the
  palette to vanilla (its ROM must match Fuse alone), and when the mod was on its notice says so and how to choose it
  again; a plain QoL link keeps it.

## Public builds and the user's own file

A public build without a recorded permission for both palette components (`@vendor/palettes` needs both; both are
`permissionGranted` now) resolves `@vendor/palettes` to `vendor-stub/palettes/symphony-of-the-colors-v1.0.bps`, a short text file that is deliberately not a BPS patch.
The Palette section then explains that the file is not included and offers a picker for the user's copy, which must
pass `checkPalettePatch` (a sound BPS file whose source and target CRC32s are this mod's; an IPS file is named as such,
with a pointer to the .bps release); the target CRC32 is checked again when it is applied, so any accepted file gives
the same ROM as the bundled one. Until a file is chosen, Generate is disabled with a reason saying so, and a locked
page's banner adds that the file can still be chosen. A build that ships the file but cannot load it (network, HTTP
error) says that instead, with the reason, a Try again button and the same picker; Generate stays enabled there, since
generating loads the file again. `PUBLIC_BUILD=1 npx vite build`
was checked: `dist-public/` contains no copy of the patch (searched by SHA-256 and by content), only the stub as a
data URL; `dist/` has it as an asset (`assets/symphony-of-the-colors-v1.0-*.bps`). `npm run build:public` still refuses.

## Performance (browser)

Measured in Chrome (dev server, CopperSoul 2026, seed 0): applying the patch to the 8 MiB ROM takes about 32 ms
(once per loaded ROM; the provider keeps the result), finding the changed colors about 10 ms, the merge about 2 ms and
the spoiler counts about 4 ms. These run on the main thread, each in its own task (`src/app/engines.ts` yields around
the palette step; the Generate card computes the output CRC32 in a task of its own), and a PerformanceObserver saw
no long task (> 50 ms) in either order. A worker was not needed.

Browser results equal the Node pipeline: CopperSoul 2026 seed 0 with the palette, CRC32 `2ec2c8f1` (Fuse first) and
`f7209304` (QoL first); without it the golden `ab4355aa…fe206` / `160c9ff4…16fb6` as before.

## Verification

* `tests/palette.test.ts`: the BPS applier on synthetic patches (every command, overlapping TargetCopy, every error
  code); the vendored file's SHA-256 and header, the stub; validation of user files; the provider's bundled / stub /
  user / failing-loader paths; the merge rule on synthetic data and through `generateCombined` and the page's
  `runGeneration` (stand-in workers) with stand-in engines, IPS records that write clean values in all three orders,
  and the IPS footprint reader against Fuse's own `mt`/`$t` (hand-made corner cases and 400 random and damaged files;
  same files rejected, same bytes written, same output size). With `AOS_ROM`: the patched clean ROM has CRC32
  `00d0fddf`; CopperSoul 2026 and IronSoul x seeds 0, 2, 4 x both orders, `fuse:SGLive2022` (Mode1.5) x seeds 0, 3 and
  Shanoa + Doppelganger in both orders, an IPS after record of 32 clean bytes at `0x085485A8` plus one of Soma's
  colors (with a before record, CopperSoul 2026 in both orders; alone, `fuse:Normal`), each against the same settings
  without the palette: (a) every differing byte is one the mod changes, (b) it holds the mod's value as a whole color,
  (c) no byte Fuse, an IPS record or the QoL patch wrote changed (including QoL and IPS writes of clean values), (d) the markers are identical, (e) the outputs without the palette
  equal the golden SHA-1s of the original tools; plus `runGeneration` with the QoL worker gives the same bytes.
  Replacing the color rule by a byte rule, the QoL-first source by the patched clean ROM, or dropping the IPS
  footprint, fails these tests.
* `tests/palette-share.test.ts`: `pal=soc` round trips, collisions, unknown values, both originals ignore the key,
  presets, reducer (including the plain-Fuse-link notice) and compatibility checks (including `palette-ips`).
* `tests/palette-ui.test.ts`: server render (the control, the credit next to it, the footer, the summary, a locked
  link, the Generate reasons) and, in jsdom, the public-build path: the missing-file notice, Generate disabled until a
  file is chosen, a refused IPS file with its reason, the accepted file, Remove, and the share link; a failed load
  with Try again (no empty file area once the bundled file loads); a locked page without the file.
* `tests/e2e.test.ts`: the public build resolves `@vendor/palettes` per its own permission.

## DiamondSoul and the markers

When the DiamondSoul layer wrote anything, the pipeline recomputes Fuse's naming-screen markers over the final ROM
(docs/DIAMONDSOUL.md "Naming-screen markers"), so the markers show the DiamondSoul settings. The palette mod still never
changes them: every color the merge took from the palette mod (and that no later stage overwrote) is hashed with the
value it had before the merge. The same DiamondSoul settings with and without the palette give the same markers;
`tests/diamond-pipeline.test.ts` and `tests/diamond-all.test.ts` check this on the real ROM, and that DiamondSoul
writes no byte the palette mod changed. With DiamondSoul off, or on with nothing written, nothing is recomputed and
everything above holds unchanged.
