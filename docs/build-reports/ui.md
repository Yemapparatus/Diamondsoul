# ui

## Summary
I built the web UI (work package D) as a single-page React 18 app with plain CSS, on top of src/core. It has a dark gothic theme with high contrast and system fonts only, so the page makes no external requests. It is keyboard accessible and every control is labelled. Below 980 px it has one column, above that two with a sticky side column, and it works at 360 px without horizontal scrolling.

**State.** One reducer in src/app/state.ts holds the seed and options, the QoL switch and settings, the patch order, the DiamondSoul placeholder, the patch files, the lock and the link notices. The QoL settings are kept while the switch is off. toCombined() turns the state into CombinedSettings, and the share link, analyzeCompatibility, matchCombinedPreset and generateCombined all read from it.

**The page, top to bottom:**
1. ROM loader: drop zone or file picker. It shows CRC32, Fuse checksum, size and a clean/unknown badge. An unknown ROM needs a "Use this ROM anyway" tick before Generate is enabled. "Remember" (opt-in) keeps one copy in IndexedDB, with a forget button. In dev mode only, ?devrom fetches /__dev/rom.
2. Preset and seed: the COMBINED_PRESETS select with descriptions plus a "Compare all presets" list. Applying a preset keeps the seed and Mute BGM. The seed field takes what Fuse's parseInt takes; invalid text goes back to the last valid seed on blur or Enter. Roll uses crypto.getRandomValues.
3. Fuse options: ARIA tabs Overview / Basic / Advanced / Obscure / Patches, rendered from FUSE_OPTIONS. Each option has a "?" help that shows on hover or focus and pins open on click. The Patches tab has the IPS/Relink radio (locked while files are listed), IPS Before/After lists, relink objects listed in Fuse's name order, remove buttons and the risk warning in our own words.
4. QoL panel, rendered from QOL_SECTIONS / QOL_OPTIONS: the "Apply" switch, a QoL preset select and reset, and the sections Config, Pre-game, General, Save modifiers and Extra. Pre-game has Play as (Shanoa sets SHANOA_STATS, Soma restores SOMA_STATS) and a stats editor with an Edit lock, clamping on blur through clampQolStat and a live hint. General has five searchable ID/Name/Ban tables with Flying Armor, Giant Bat, Undine and Skula tagged "progress", plus a note that equipment bans need Auto-equip.
5. Side column: patch order with an explanation, the compatibility checks with one-click fixes (an error disables Generate), Generate with stage progress and elapsed time, and the result with file name, output CRC32, ROM and spoiler downloads, warnings and a note when settings changed since generation. Errors from Fuse, the pipeline or a missing QoL engine are shown in plain words, with Fuse's console lines in a collapsed block. Last comes Share: copy link and Import link.

**Engines.** createFuseWorkerEngine and createQolEngine load on first Generate, under the exact names and paths the brief gives. The QoL engine and its 570 kB of templates load only when the QoL patch is on.

**Links.** A page-load link with seed= locks the settings (our choice, following Fuse); "Unlock to edit" removes the lock and clears the address-bar query. Imported links never lock:
- our own link replaces everything;
- a plain Fuse link replaces the seed and options and switches QoL off;
- a plain QoL link replaces only the QoL settings.

**Footer.** Credits to fusecv, dacoyaqi and abyssonym, links to both original sites, and the private-build notice.

**Wording.** A few awkward Fuse control labels get tidier display names; option values stay as Fuse spells them. docs/UI.md has the component map, the state model, these decisions, how to run dev with ?devrom, and the bundle sizes.

## Tests
- `npx tsc -p tsconfig.json --noEmit` => 0 errors (whole project)
- `AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run tests/ui.test.ts` => 28 passed, 0 failed. Covers: SSR render with every FUSE_OPTIONS key, every QOL_OPTIONS id and label, every preset id/label/description, every ban entry; every control labelled; link renders; reducer; helpers; 7-word wording check against Fuse's help/FAQ/changelog/credits and the QoL bundle
- `npx vite build` => built in ~3 s. Page JS 253.7 kB (79.1 kB gzip); CSS 18.7 kB (4.9 kB gzip); worker-client 2.8 kB; fuse.worker 18.4 kB; Fuse bundle asset 1,934 kB (fetched by the worker); relink chunk 492 kB (worker, relink only); lazy QoL engine chunk 570 kB (76.6 kB gzip; Vite's >500 kB warning is for this chunk). The dist JS and HTML contain no '__dev/rom' or 'devrom' string.
- `Browser check: AOS_ROM=... npx vite --port 5391 (dev server), built-in browser at /?devrom, real ROM` => Clean ROM identified (35536183 / 0x8EC1D811). 4 outputs byte-identical (see byteExactEvidence). Also checked by hand: seed revert, Shanoa stats and link, HP 99999 clamped to 30000, lock/unlock, QoL-link import, relink sorting/radio lock/QoL+relink block/xp=relink, IndexedDB remember, reload and forget (store left empty), arrow-key tabs, help tooltip on focus, 360 px with every tab and ban table open: scrollWidth 360. No console errors.

## Byte-exact evidence
All four runs went through the real UI in the built-in browser with the user's ROM. I took each output blob before any download happened and hashed it with SHA-1:
1. CopperSoul 2026, seed 0, default order: SHA-1 ab4355aa7ec4642f22df0cb9e8f97a57c24fe206 (CRC32 1b4154ad). This equals docs/re/golden/qol.json "QoL CopperSoul on Fuse CopperSoul2026 seed 0".
2. IronSoul picked in the preset select, seed 3 typed into the field: d59fc129cb40e9075ab2d92fcc8a1a3274273d9d (CRC32 69cb2ae6). This equals the golden "QoL IronSoul on Fuse IronSoul seed 3".
3. The same with the "QoL, then Fuse" radio: 2741816ee58ca893c7ab8d2e4220180f0bfbf151. This equals that golden entry's reverseOrder SHA-1.
4. QoL off (via the compatibility fix), seed -77, area=AreaRandom, three invalid relink files: 8364fe9b7ddd1fdccad324b84c30884a60b3b5cc. The original Fuse UI (tools/re/fuse-headless.js, engine 'ui', same three files) gives the same SHA-1. The spoiler shows Fuse's "Invalid size" lines for the rejected files.

The share link for Shanoa with default stats ends in the documented QoL query st=0GAEyAAoAAAALAAkA&ch=1. The spoiler header and share link come from core. Nothing differs.

## Contract changes
- No contract changes are needed: I made no changes to src/engines/types.ts, package.json, tsconfig.json or vite.config.ts.
- docs/ARCHITECTURE.md, Verification section: add tests/ui.test.ts (server render of the app with every Fuse option, QoL control and preset; reducer, link and helper tests; check that no 7-word run of page text appears in either original). The browser bullet can record the results: four UI-driven outputs equal the golden SHA-1s and the Fuse UI oracle (listed in docs/UI.md).
- docs/ARCHITECTURE.md, Layout section: list docs/UI.md as the UI documentation (component map, state model, how to run dev with ?devrom).
- Optional, for the core owner: src/core/pipeline.ts patchSummary() lists relink objects in upload order in the spoiler header. Fuse applies them sorted by file name (String.compareTo, stable). The UI shows them sorted with sortFilesByName in src/app/helpers.ts; the spoiler could match.

## Known gaps
- The UI tests are a server render plus reducer and helper tests; there is no jsdom click test. I checked the interactive behaviour by hand in the built-in browser.
- I started the dev server for the browser check from Bash, because preview_start needs .claude/launch.json and that file is outside my assigned paths. I stopped the server afterwards.
- Adding patch files was tested with a synthetic drop event, because the OS file dialog cannot be driven. IPS before/after was never run end to end through the UI with a real .ips; the relink path was run with invalid objects only.
- The QoL patch runs synchronously on the main thread, which briefly freezes the page. In QoL-then-Fuse order the 'Applying the CopperSoul QoL patch' text cannot show before the work starts. Moving QoL into a worker would fix this.
- The seed field accepts ASCII digits only (toIntOption). Fuse's Integer.parseInt may also accept other Unicode digits; for ASCII input the seed values are the same.
- Locking applies only to links the page is opened with; imported links never lock. Unlock also clears the address-bar query, so reloading afterwards starts from defaults. Both are our choices and are documented in docs/UI.md.
- Vite warns about the 570 kB QoL engine chunk (over 500 kB). It loads only when the QoL patch is on. Silencing the warning would need a chunkSizeWarningLimit change in vite.config.ts, which I did not make.
- On phone widths the five Fuse view tabs wrap onto several rows instead of scrolling.
- The Fuse labels 'No Dupes', 'Teleport to Start', 'Grahm', 'Enemy Rando Partial', 'Big Toss Mode', 'Require All Souls Mode', 'One of Each Enemy Guarentees Soul Drop' and 'Drop Each Drop Slot Once Only Mode' get our own display names (src/app/labels.ts). Every other label and all option values show Fuse's own strings. Whoever owns licensing should confirm that copying those labels is acceptable (the core agent raised the same question).

## Files
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\App.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\state.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\helpers.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\engines.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\browser.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\romStore.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\useRom.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\labels.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\app.css
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\Help.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\RomCard.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\SetupCard.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\FuseCard.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\PatchesPanel.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\QolCard.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\BanTable.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\StatsEditor.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\OrderCard.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\GenerateCard.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\ShareCard.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\app\components\Footer.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\main.tsx
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\index.html
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\public\favicon.svg
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tests\ui.test.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\docs\UI.md
