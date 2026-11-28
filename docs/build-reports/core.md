# core

## Summary
I built work package C: src/core, the schema generator, three test files and docs/SHARE-LINKS.md. All 88 tests pass with the real ROM, and tsc reports zero errors for the whole project.

**What src/core/index.ts exports** (everything ARCHITECTURE.md lists, plus helpers):
- **Fuse schema.** `node tools/gen-schemas.mjs` generates src/core/fuse/schema.generated.ts from docs/re/fuse-settings.json (`--check` detects a stale file). It holds the 40 options in Fuse order and the 30 presets as complete 40-key maps. src/core/fuse/schema.ts adds the types, `FUSE_OPTIONS` with our own help text (help.ts), `FUSE_VIEWS` (Overview = Basic options plus any non-default option) and `FUSE_PRESETS`.
- **QoL schema.** src/core/qol has all 32 page controls (`QOL_OPTIONS`, `QOL_SECTIONS`), `defaultQolSettings`, the stat limits, a stat clamp that copies the original's quirks (including NaN stored as 0), `SOMA_STATS`/`SHANOA_STATS`, and both QoL presets as full settings. `QOL_ENUMS` is re-exported from src/engines/qol/enums.ts.
- **Combined presets.** CopperSoul 2026 (the default), CopperSoul 2024, IronSoul, then all 30 Fuse presets labelled "Fuse: <name>" with QoL off. Applying a preset keeps the seed and Mute BGM, as both originals do. `matchCombinedPreset` finds the preset again from settings.
- **Share links** (src/core/share.ts). Our link is Fuse's exact query, then the QoL page's exact parameters, then our own keys: `q` (QoL on/off), `mute`, `order=fq|qf`, `ds` (DiamondSoul layer on), `xp` (made with external patch files) and `dv` (our link version). Each original parser is ported with its quirks. `parseShareUrl` accepts our links, plain Fuse links and plain QoL links, and reads pasted URLs the way a browser does.
- **ROM identity** (src/core/rom.ts): `crc32`, `fuseChecksum` (8 MiB, truncate or zero-pad) and `identifyRom`.
- **Pipeline** (src/core/pipeline.ts). `generateCombined` runs both orders and refuses QoL together with relink objects, or an invalid seed. It drops Fuse's expected checksum warning, runs the DiamondSoul layer last, names the file `aosrand_<seed>.gba` or `aosrand_<seed>_(csqol).gba`, and writes a spoiler header before Fuse's log lines.
- **Compatibility** (src/core/compat.ts). `analyzeCompatibility` returns warnings with id, severity, message, suggestion and ready-made fixes. It covers:
  - QoL plus relink objects (an error);
  - Weapon Stats with equipment bans while Fuse runs first (ban marks are lost);
  - Obfuscate Pickups with QoL "All bosses";
  - Mute BGM with Music Pitch;
  - info notes on QoL-first order, bans without auto-equip, and IPS patches with QoL.

**Tests:**
- tests/core.test.ts checks the schemas against both JSON files, the 30 preset link vectors, round trips (all presets and 300 random settings), parser quirks, key collisions, compatibility warnings and the real-ROM identity.
- tests/core-originals.test.ts runs the original bundles in jsdom: Fuse's real UI for all presets and 10 edge-case links, and the QoL app's codec, CRC32, presets, URL parser and URL encoder. It also checks that no 7-word run of our help text appears in either site's text.
- tests/pipeline.test.ts uses fake engines for the plumbing, and on the real ROM uses stand-in engines that wrap the original tools.

## Tests
- `npx tsc -p tsconfig.json --noEmit` => 0 errors (whole project)
- `AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run tests/core.test.ts tests/core-originals.test.ts tests/pipeline.test.ts` => 3 files, 88 passed, 0 failed (about 51 s)
- `npx vitest run tests/core.test.ts tests/pipeline.test.ts   (without AOS_ROM)` => 35 passed, 11 skipped (the ROM-only tests), 0 failed
- `node tools/gen-schemas.mjs --check` => gen-schemas: up to date (also run inside tests/core.test.ts)

## Byte-exact evidence
Everything compared matches; nothing differs except one deliberate share-link difference, listed last.

**Pipeline output on the real ROM.** generateCombined was run with stand-in engines wrapping fuse-headless (engine 'direct') and qol-headless. Cases: CopperSoul2026, CopperSoul2024 and IronSoul, seeds 0, 3 and -77, both orders (18 ROMs).
- Every ROM equals the two original tools composed by hand, each through its own preset code. Order A is Fuse with its own preset, then QoL with its own preset; order B is QoL first, then Fuse with checksumPolicy 'warn'.
- For seeds 0 and 3, every ROM also matches the real-ROM SHA-1s in docs/re/golden/qol.json (`output.sha1` for Fuse first, `reverseOrder.sha1` for QoL first).
- CopperSoul2026 seed 0 equals `tools/re/combo-oracle.js runCombo({engine:'real'})` bytes A and B.
- The spoiler's Fuse lines equal the oracle's generation log, and the warnings list is empty in both orders.
- The two orders always differ from each other, as docs/re/combo-order.md §3 documents.

**Share links.**
- All 30 Fuse preset links (seed 0) are byte-identical to docs/re/fuse-settings.md §7.4, and the defaults link to fuse-settings.json.
- Fuse's real React UI (fuse-ui-harness) shows exactly our link for all 30 presets at seeds 0 and -12345.
- For 10 crafted, legacy and combined links, the page's re-emitted link, lock state, version warning and location.search all equal our parser's.
- QoL preset queries equal the documented share queries and the original bundle's `encodeQuery`, and our preset settings equal the bundle's own preset block.
- Our QoL codec equals the original `Cl` on 500 random byte arrays and the original `H` on 2,000 malformed strings, including when it throws. crc32 equals the page's `Jn`.
- 27 queries were loaded into the original QoL app. The parsed state and console errors match for all of them, and the URL it writes back matches for 25.
- Deliberate difference: for the 2 queries with a short ban bitfield (e.g. `ebans=0AQ`), the app writes the short bitfield back, while we write the full 13 or 15 bytes. The parsed settings, and therefore the ROM, are identical.

**ROM identity.** On the real ROM, CRC32 35536183, Fuse checksum -1899898863 (0x8EC1D811) and size 8388608 equal docs/re/golden/rom-identity.json. fuseChecksum equals fuse-headless's on random buffers of 6 sizes (0 to 8 MiB + 17).

No ROM bytes or output ROMs were written into the project; outputs were compared in memory or by SHA-1.

## Contract changes
- docs/ARCHITECTURE.md interface table, src/core row: generateCombined takes an optional 4th argument opts: { baseUrl?: string } (page URL used for the share link in the spoiler), and encodeShareUrl(settings, baseUrl = '') returns baseUrl up to its first '?' plus '?' plus the query. Additional exports worth listing: encodeShareQuery, parseFuseQuery/encodeFuseQuery/encodeFuseShareUrl, encodeQolQuery/parseQolQuery, applyCombinedPreset, defaultCombinedSettings, matchCombinedPreset, applyQolPreset, clampQolStat, setQolCharacter, CombinedPipelineError (codes QOL_WITH_RELINK, BAD_SEED), and the types CompatWarning and ParsedShareLink.
- src/engines/types.ts (doc comment or constant): state in the FuseEngine / FuseGenerateResult.warnings contract that the input-checksum warning starts with 'Fuse checksum mismatch'. Optionally move FUSE_CHECKSUM_WARNING_PREFIX = 'Fuse checksum mismatch' from src/engines/fuse/index.ts into types.ts. src/core/pipeline.ts filters by that prefix with a regex so it never imports the engine.
- docs/ARCHITECTURE.md Verification section: add tests/core-originals.test.ts (share links, codecs and presets checked against the original Fuse UI and QoL app in jsdom; no ROM needed). Note that tests/pipeline.test.ts currently uses stand-in engines wrapping tools/re/fuse-headless.js and tools/re/qol-headless.js. At integration they can be swapped for createFuseEngine({ bundleText }) and createQolEngine() behind the same FuseEngine/QolEngine objects.
- No package.json, tsconfig or vite config changes are needed.

## Known gaps
- Fuse's own control labels and value names (for example 'Teleport to Start(Left Trigger+Select)') are copied into src/core/fuse/schema.generated.ts as functional identifiers; share links need the value names. Help texts, QoL labels and preset descriptions are our own wording, and a test checks that no 7-word run appears in Fuse's help/FAQ/changelog or the QoL bundle. Whoever owns licensing should confirm that copying the labels is acceptable.
- External patch files (IPS or relink) cannot be carried in a link, as on Fuse's site. Our link only flags them with xp=ips|relink, and parsing warns.
- A plain QoL link gets Fuse defaults with seed 0, and a plain Fuse link turns QoL off. ParsedShareLink.kind ('fuse' / 'qol') lets the UI merge with the current settings instead.
- The real-ROM pipeline tests use stand-in oracle engines, as instructed, not the src/engines implementations. The QoL stand-in passes stats through the original's clamping reducer, so stats outside the UI limits (for example HP 0, which only a share link can produce) are covered by the parser tests but not by a real-ROM pipeline run.
- DiamondSoul exists only as a placeholder: the ds=1 link key, and a pipeline step that runs engines.diamond or warns when it is missing.
- The spoiler names the QoL version from a constant (QOL_ORIGINAL: 2025/09/01, bundle sha256) because the QolEngine interface has no version field.

## Files
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tools\gen-schemas.mjs
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\index.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\version.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\fuse\schema.generated.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\fuse\schema.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\fuse\help.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\fuse\share.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\qol\codec.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\qol\settings.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\qol\schema.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\qol\presets.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\qol\share.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\presets.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\share.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\rom.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\compat.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\core\pipeline.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tests\core.test.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tests\core-originals.test.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tests\pipeline.test.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\docs\SHARE-LINKS.md
