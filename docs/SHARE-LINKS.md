# Share links (`src/core/share.ts`)

A permalink of the combined tool is three query strings joined with `&`:

```
?<Fuse's share-link query>&<the QoL patcher's share query>&<our parameters>
```

1. **Fuse part**: byte-identical to the "Share Link" Fuse's page shows for the same seed and options.
2. **QoL part**: byte-identical to the query the QoL page writes into its address bar for the same settings.
   It is left out when the QoL patch is off; it is empty when the QoL patch is on with default settings.
3. **Our part**: `q`, `mute`, `order`, `ds`, `dso`, `dsdbg`, `pal`, `xp`, `dv` (below).

Each original reads its own part of our link unchanged and ignores everything else. You can paste a
combined link into Fuse's beta page (aosrando.surge.sh/beta/, the Fuse version this site runs) or
coppersoulqol.surge.sh and get the same settings there. No key appears in more than one part;
`tests/core.test.ts` checks this.

Example (CopperSoul 2026, seed 123456):

```
?seed=123456&v=20260913&logic=AreaTechTiers2&panther=Vanilla&backdash=true&area=AreaRandom&boss=Dead-endShuffle
&enemy=RandomPM20&enemystat=Random&enemypartial=Normal&weaponstat=RandomExcludeStarter&consumstat=Vanilla&weight=0
&grahm=BookSouls&startshop=Vanilla&shopprice=Vanilla&shopSouls=Vanilla&soulPrice=15k&startweap=RandLowMid
&startarm=RandMid&startacc=None&levelexp=BossLevels6&telestart=false&mapassist=false&majctr=true&chaos=Spiral
&eyes=Vanilla&dropOnce=true&hidePickups=true&palette=Vanilla&music=Vanilla
&flags=0PwMAAA&sbans=0AAAAAAIAQIAAHwAJAAAA&m=1&h=1
&q=1&order=qf&dv=10
```

(The line breaks are added here for readability. The real link is one line.)

## 1. Fuse part

The source is docs/re/fuse-settings.md §5.

* Format: `seed=<int32>&v=20260913&` (`v` = `FUSE_VERSION`), then `key=value` for every option in Fuse's option
  order (41 options). Basic and Advanced options are always written. Obscure options are written only when
  they differ from their default. Values are written raw, with no percent-encoding.
* Links of another Fuse version: the site runs one Fuse bundle (the 20260913 beta since 2026-10-24). A link
  whose `v` differs, for example every `v=20260531` link made before that day, still loads; on a locked link
  (`seed=` present) `parseShareUrl` adds the notice "The link was made with Fuse version 20260531; this tool runs
  Fuse 20260913, so the ROM may differ", which the lock banner shows too. Its missing `consumstat` key takes
  Fuse's default (`Vanilla`), as on Fuse's page, so it gives the same settings plus `consumstat=Vanilla`; the
  ROM still differs from the 20260531 one (docs/re/fuse-patches.md). This needed no `dv` bump: `v` already
  says which Fuse made the link.
* Before writing, values are normalised the way Fuse would read them. An unknown dropdown value becomes
  the default. A checkbox becomes `true` only for "true" in any letter case.
* The seed must be a signed 32-bit integer, otherwise `encodeFuseQuery` throws.
* Vectors: all 30 presets match docs/re/fuse-settings.md §7.4. Fuse's real UI, driven through
  `tools/re/fuse-ui-harness.js` in `tests/core-originals.test.ts`, shows the same link for every preset
  at seeds 0 and -12345.

Fuse's parser is ported quirk for quirk (`parseFuseQuery`):

| Input | Result |
|---|---|
| no percent-decoding | `seed=%2B5` gives seed 0; `palette=Mode1%2E5` gives the default |
| duplicate keys | the last one wins |
| piece without `=` (`&music&`) | ignored |
| unknown dropdown value (`panther=vanilla`, `weight=2.50`, `area=Random`, `bigtoss=true`) | the option's default |
| checkbox | `true` only for "true" in any case (`TRUE` works); anything else (`1`) gives false |
| `seed` | Scala `toIntOption`: optional sign, digits, int32 range; anything else gives 0 (`+7` gives 7, `99999999999` gives 0) |
| `seed` present | Fuse locks its page (`locked`), even for `seed=` or `seed=abc` |
| `v` missing or different on a locked page | Fuse shows its version warning (`versionMismatch`) |
| legacy `doublechaos=` | ignored |

A pasted URL is first normalised the way a browser fills `location.search` (`shareSearchOf`, WHATWG URL
parsing). For example, a space in `seed=1 2` becomes `%20`, so Fuse sees `1%202` and uses seed 0.
`tests/core-originals.test.ts` opens 11 crafted, legacy and combined links in Fuse's real page (one of them a
current-version link with `consumstat`). For each one it compares the lock state, the version warning and the link
the page shows after parsing.

## 2. QoL part

The sources are docs/re/qol-options.md §6 and docs/re/qol-engine.md §3.2.

* Parameters, in the order the original writes them, each only when it differs from the default:

  | Parameter | Content |
  |---|---|
  | `flags` | 14 booleans as a u32 LE bitfield (bit order `QOL_FLAG_ORDER`) |
  | `st` | 12 bytes: u16 LE hp, mp, str, con, int, lck; written when the stats differ from Soma's |
  | `ebans` | 13-byte equipment bitfield |
  | `sbans` | 15-byte soul bitfield |
  | `m`, `h` | `1` or `2` |
  | `ch` | `1` = Shanoa |

* Byte codec (`encodeQolBytes` / `decodeQolBytes`, a port of the original `Cl` / `H`): `"0" +` base64url
  when that is strictly shorter, else `"1" +` a run-length form. The run-length form writes
  `<count char><char>` pairs over the alphabet `0-9a-zA-Z_-`, with runs capped at 63. This equals the
  original `Cl` on 500 random inputs. It also equals the original `H` on 2,000 malformed strings,
  including where `H` throws.
* Mute BGM is not in the original link: the QoL page keeps it in localStorage. Our link carries it as
  `mute=1`.

The QoL parser is also ported quirk for quirk (`parseQolQuery`). It reads `URLSearchParams`, so values
are percent-decoded, `+` becomes a space, and the first duplicate wins. Empty values are ignored.

| Input | Result |
|---|---|
| `ch=1` without `st` | Shanoa with **Soma's** stats (choosing Shanoa in the UI also lowers the stats) |
| `st` shorter than 12 bytes | only the leading bytes replace Soma's stats; there is no clamping on load (stats of 0 are possible) |
| codec prefix other than `0`/`1` | the raw characters come back: `st`/`flags` read digit characters as byte values (`flags=x1` turns on bit 0); `ebans`/`sbans` count as invalid |
| invalid value (`flags=garbage`, more than 4 flag bytes, bad base64) | that field keeps its default; the original's console error is returned in `errors` |
| `m`/`h`/`ch` | JavaScript `parseInt`: `2x` gives 2, `0x1` gives 1; values out of range are ignored |
| ban bitfield shorter or longer than 13/15 bytes | truncated or zero-filled; bits that belong to no item are ignored, as the patcher ignores them |

`tests/core-originals.test.ts` loads 27 queries into the original QoL app (in jsdom). For each one it
compares the parsed state, the console errors and the URL the app writes back.

One deliberate difference: the app writes a short ban bitfield back at its short length (`ebans=0AQ`),
while we always write the full 13 or 15 bytes. The ROM is the same either way.

## 3. Our parameters

| Key | Values | Meaning |
|---|---|---|
| `q` | `1` / `0` | QoL patch on or off. When it is missing, the QoL patch is on if any QoL parameter or `mute` is present |
| `mute` | `1` | QoL Mute BGM |
| `order` | `qf` / `fq` | QoL then Fuse (the default since 2026-10-20, `DEFAULT_PATCH_ORDER`) / Fuse then QoL. Always written, so a link keeps its order when the default changes: every older link has `order=fq` or `order=qf` and still decodes to it. A link without the key (only a hand-made one) or with an unknown value (with a warning) gets the default, QoL first, like a plain Fuse link that gets the QoL patch on the page (read as Fuse first until the round-2 review of 2026-10-20) |
| `ds` | `1` | DiamondSoul layer on (the master switch; `ds=1` alone, without `dso`, changes nothing in the ROM) |
| `dso` | QoL byte codec (`0` + base64url or `1` + run-length) | every DiamondSoul mod that is on or has a changed parameter, and the marker choice (layout below) |
| `dsdbg` | same format | DiamondSoul's test-only mods (the DEBUG boss gym). Only dev builds read it; a production build ignores it with a warning ("test-build link") and also resets test-only variants of normal mods to their normal values |
| `pal` | `soc`, `soa` | palette mod: `soc` = "Symphony of the Colors" v1.0 by JonataGuitar, `soa` = Symphony of the Colors (Masked Dedede’s version), by Masked Dedede, based on v1.0 by JonataGuitar (since 2026-11-06; docs/PALETTES.md; its name and credit are page and spoiler text only, so the credit of 2026-11-08 needed no `dv` bump). Left out for the vanilla palette. Not Fuse's `palette` key, which is its room-palette shuffle; both originals ignore `pal` (`tests/palette-share.test.ts` checks their real pages). An unknown value warns and gives vanilla |
| `xp` | `ips` / `relink` | the link was made with external patch files, which a link cannot carry; parsing warns |
| `dv` | `10` | our link version (`DS_LINK_VERSION`); bump it when any layer we own changes its output. 2 since the DiamondSoul mods write their effects; 3 since 2026-10-20, when the same `dso` started to give a different ROM for mods of the DiamondSoul ruleset (the speed roll's new tiers and 20-frame module, Kaizo Graham's final-form +25 % (an appended parameter an older link takes at its default), the second Julius's graphics fix); 4 since the second play-test of 2026-10-20, when the same `dso` gives a different ROM whenever an arena effect is on (the "Windy" / "Bouncy" text label, an appended parameter an older link takes at its default, on); 5 since 2026-10-21, when the same `dso` gives a different ROM whenever the enemy speed roll is on (Creaking Skull, Manticore, Great Armor and Big Golem take their type's roll in their boss fight too; no parameter changed, so a `dv=4` link decodes to the same settings); 6 since 2026-10-22 (the fourth play-test round's to-do list), when the same `dso` gives a different ROM whenever the enemy speed roll is on (faster types at 125-150 % instead of 115-125 %; the `allplus` test profile at 150 %) or the second Julius is on (he never casts Grand Cross and does not join while Julius's own Grand Cross runs or is due); no parameter changed, so a `dv=5` link decodes to the same settings; 7 since 2026-10-23 (the first public release), when the same `dso` gives a different ROM whenever the enemy speed roll is on (the speed module's fast path: the same speeds, different code bytes), or the speed roll, Spiral DVD Chaos or Kaizo Graham is on (their credit lines in the ROM's DiamondSoul credit text); no parameter changed, so a `dv=6` link decodes to the same settings; 8 since 2026-10-24, when the same `dso` gives a different ROM whenever the weapon per kill is on (its module got a second consumer, the new armor per kill, link code 27: other code bytes, the same weapons) and the weapon's `order` defaults to by boss (a link carries every parameter of a mod that is on, so a `dv=7` link with the weapon on keeps its explicit by kill number and only gets the warning; the DiamondSoul ruleset now turns the armor on, so a `dv=7` ruleset link decodes to its own settings, without the armor). 9 since 2026-11-06, when the same `dso` gives a different ROM whenever a boss has a swarm (the swarm module's option block got a fifth kind record, and "Random kind" rolls one of five kinds, Zombies added, instead of four); the kind is appended to the choice list, so a `dv=8` link decodes to the same settings and only gets the warning. The curse switches (codes 28 and 29, off unless a link turns them on) and the ruleset's Death phase 2 rate (128 since the same day; a link carries every parameter of a mod that is on, so an older ruleset link keeps its 64) needed no bump. JB-X (link code 30, 2026-11-07: a new module of its own, off unless a link turns it on; no other mod's bytes changed) needed no bump either. Neither did Headhunter: all forms at once (link code 31, 2026-11-07: a new module of its own, off unless a link turns it on; it shares Double Headhunter's orb / soul gate sites but not its module, so a link with Double Headhunter gives the same ROM as before; Double Headhunter's new `excludedBy` matters only for a link with both on, which no older link has; its graphics fix of the same day, before any release had it, changed its own bytes and appended the parameter `flicker`, which no published link carries). 10 since 2026-11-07 (a fix for a reboot seen live on the site owner's stream), when the same `dso` gives a different ROM whenever the enemy speed roll or Kaizo Graham is on: the speed module's `UpdateEntities` wrapper, which both install, keeps its saved registers in its RAM block instead of on the stack, so every entity update is entered at the game's own stack depth (other code bytes of the wrapper, the same speeds; docs/DIAMONDSOUL.md, section 3); no parameter changed, so a `dv=9` link decodes to the same settings and only gets the warning. The new default patch order and the new default preset (DiamondSoul, 2026-10-23) did not need a bump: every link carries `order`, and no key is left out because it equals a preset. A `dv=1` to `dv=9` link without `dso` / `dsdbg` gives the same ROM and is not flagged (`DS_LINK_COMPATIBLE`); one with `dso` / `dsdbg` warns that the ROM may differ. Before the first public release a change to an *experimental* mod alone (for example Double Balore, changed several times on 2026-10-19 and 10-20) did not bump `dv`; since that release every change of a layer we own that gives a different ROM for the same link bumps it, experimental mods included |

`encodeShareQuery` always writes `q`, `order` and `dv`, so a parsed link encodes back to the same string. Adding `pal`
did not change `dv`: no link made before it gives a different ROM now (without `pal` the palette is vanilla).

**DiamondSoul keys** (`src/core/diamond/codec.ts`, docs/DIAMONDSOUL.md "Links"). `dso` and `dsdbg` carry the same
binary layout: byte 0 = layout version (`DSO_VERSION` = 1), byte 1 = flags (bit 0: naming-screen markers not
recomputed), then one record per mod: mod code (1 byte, stable per mod), payload length (varint), payload = flags
(bit 0: on) and every parameter in registry order (bool 1 byte, int zigzag varint, choice 1 byte index, multi varint
bitmask, per-boss map 1 byte per boss). Only mods that are on or differ from their defaults are written, so
`ds=1` alone round-trips as before. Unknown mod records are skipped and missing trailing parameters take their
defaults (parameters are only ever appended), so old and new links stay readable; an unknown layout version or an
unreadable value warns and leaves the DiamondSoul mods off. Both originals ignore the three keys
(`tests/diamond-share.test.ts` loads such a link into Fuse's real page and the QoL app). `ds` without `dso` or
`dso` without `ds=1` keep DiamondSoul off.

## 4. Parsing (`parseShareUrl`)

`parseShareUrl` accepts full URLs, `?query` strings and bare queries. It returns:

* `kind`:
  * `combined`: our link, or one that carries both tools' keys;
  * `fuse`: a plain Fuse link;
  * `qol`: a plain QoL link;
  * `empty`: no known key.
* `settings`: ready-to-use `CombinedSettings`. Any part the link does not describe is set to the original
  tool's defaults:
  * a plain Fuse link turns the QoL patch off;
  * a plain QoL link gets Fuse's default options with seed 0;
  * `patches` is always `none`;
  * `palette` is set only by our `pal` key (absent = vanilla, the property is left out).
* `fuse` and `qol`: each original parser's own reading. This includes `locked`, `version`,
  `versionMismatch` and the QoL `errors`.
* `warnings`, for example:
  * a different Fuse `v` (on a locked link);
  * a different `dv`;
  * unknown `q`, `order` or `pal` values;
  * QoL errors;
  * an `xp` hint.

## 5. The `src/core` module in brief

| File | Contents |
|---|---|
| `fuse/schema.generated.ts` | generated by `node tools/gen-schemas.mjs` from docs/re/fuse-settings.json (`--check` verifies it is up to date) |
| `fuse/schema.ts`, `fuse/help.ts` | `FUSE_OPTIONS` (with our own help text), `FUSE_VIEWS`, `FUSE_PRESETS` |
| `fuse/share.ts` | Fuse query builder and parser |
| `qol/schema.ts` | `QOL_OPTIONS` (all 32 controls of the QoL page), `QOL_SECTIONS` |
| `qol/settings.ts` | `defaultQolSettings`, stat limits and clamping, bitfields |
| `qol/presets.ts` | `QOL_PRESETS` |
| `qol/codec.ts`, `qol/share.ts` | QoL codec, query builder and parser |
| `presets.ts` | `COMBINED_PRESETS`, `DEFAULT_PRESET_ID`, `applyCombinedPreset`, `matchCombinedPreset`, `matchingCombinedPresets`, `describeCombinedPreset` (see "Presets and links" below) |
| `share.ts` | combined links (this document) |
| `rom.ts` | `crc32`, `fuseChecksum`, `identifyRom` |
| `pipeline.ts` | `generateCombined` |
| `compat.ts` | `analyzeCompatibility` |

`generateCombined(rom, settings, { fuse, qol, diamond?, palette? }, { baseUrl?, presetId?, identity?, diamondTest? })` runs these steps:

1. It refuses the QoL patch together with relink objects (`CombinedPipelineError` `QOL_WITH_RELINK`), seeds outside
   int32 (`BAD_SEED`), and the palette mod together with relink objects (`PALETTE_WITH_RELINK`), on a ROM that is not
   the clean USA ROM (`PALETTE_NEEDS_CLEAN_ROM`) or without a palette provider (`PALETTE_UNAVAILABLE`), and DiamondSoul mods
   together with relink objects (`DIAMOND_WITH_RELINK`).
2. It runs Fuse and the QoL patch in the chosen order, merges in the palette mod (after Fuse; before the QoL patch
   when Fuse goes first; never over a byte an IPS patch writes; docs/PALETTES.md), then the DiamondSoul layer (loaded
   lazily when a DiamondSoul mod is on; its pre-check failures become `DIAMOND_PRECHECK`; `diamondTest` false = test-only
   mods ignored). When DiamondSoul wrote anything, Fuse's naming-screen markers are recomputed over the final ROM (the
   palette mod's colors excluded, docs/DIAMONDSOUL.md "Naming-screen markers").
3. It drops Fuse's input-checksum warning. With Fuse first, `identifyRom` already reports a non-clean
   input. With QoL first, the warning is expected.
4. It adds compatibility warnings of severity `warning`.
5. It names the file `aosrand_<seed>.gba`, or `aosrand_<seed>_(csqol).gba` when the QoL patch is applied. In the
   Fuse-first order that is also the originals' name (the QoL page appends `_(csqol)` to Fuse's file name). In the
   QoL-first order the originals end with Fuse, which names the file `aosrand_<seed>.gba`; we keep `_(csqol)` there on
   purpose, and the spoiler's "Output file" line also gives the originals' name. Only the suggested name differs,
   never the bytes. With DiamondSoul `_(ds)` follows (`_(ds)-DSTEST` for a test build). `expectedOutputName(settings,
   { diamondTest? })` returns the same name before generating.
6. It builds the spoiler from:
   * a header: versions, order, the palette mod (`Palette:` line), the preset (`describeCombinedPreset(settings, presetId)`),
     seed, non-default Fuse options, QoL summary, external patches, both share links, input ROM identity, output name,
     warnings and a Credits section (fusecv, dacoyaqi, the palette mod's artists when it is applied, abyssonym; with
     DiamondSoul also the credited source of each mod applied), and with DiamondSoul the `DiamondSoul settings:`
     line, the DiamondSoul block (every patch-time roll) and the marker line;
   * then Fuse's console lines.

`tests/pipeline.test.ts` runs this pipeline with stand-in engines that wrap the original tools. It covers
CopperSoul 2026, CopperSoul 2024 and IronSoul at 3 seeds in both orders. Every output equals the two
original tools composed by hand and `tools/re/combo-oracle.js`. Where docs/re/golden/qol.json has an
entry, the output also matches its real-ROM SHA-1s. An IronSoul case checks the preset label and the file name in both
orders against the original pages; `tests/core-presets.test.ts` covers preset naming and the order advice.

### Presets and links

A link carries settings, never a preset name. The preset shown for a set of settings is found again by comparison:

* `matchingCombinedPresets(settings)` lists every preset with the same Fuse options and QoL settings and, while the
  QoL patch is applied, the same patch order. The two orders give different ROMs for the same seed, so a ruleset
  run with Fuse first (every preset applies the QoL patch first since 2026-10-20) is "Custom settings (IronSoul with
  Fuse first)", not "IronSoul". Mute BGM,
  the seed, patch files, the DiamondSoul layer and the palette mod are not compared (presets also keep the
  DiamondSoul settings, like Mute BGM; every IronSoul, CopperSoul and DiamondSoul preset sets the palette, `pal=soa`,
  since 2026-11-08, and the Fuse-only presets keep it), except the DiamondSoul ruleset: the combined preset
  "DiamondSoul" sets the DiamondSoul settings too and matches only with exactly its ruleset (`isDiamondRuleset`;
  docs/DIAMONDSOUL.md "DiamondSoul rules"). DiamondSoul has presets of its own in its card (`DIAMOND_PRESETS`,
  `matchDiamondPreset`: Off, DiamondSoul ruleset, and dev-only test presets).
* Two Fuse presets are identical: Tournament2022 has the same 41 values as SGLive2021. Their labels name each other
  ("Fuse: Tournament2022 (same as SGLive2021)") and `sameAs` lists the twin. `matchCombinedPreset(settings, presetId)`
  and `generateCombined(..., { presetId })` keep the preset the user picked while the settings still match it; after
  an edit or a link load the first match in list order is used.
