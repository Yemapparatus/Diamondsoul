# Web UI (`src/app`)

A single-page React app (React 18, plain CSS) on top of `src/core`. All work happens in the browser. The ROM
is read locally and is never uploaded. Fuse and the QoL patch each run in a module Web Worker, so the page stays
responsive while it generates.

## Running it

```sh
export PATH="$PWD/.tools/node:$PATH"
npm run dev                                   # http://localhost:5173/
AOS_ROM="C:/path/to/Castlevania - Aria of Sorrow (USA).gba" npm run dev
#   then open http://localhost:5173/?devrom   (loads that ROM automatically)
npx vite build                                # dist/
npx vitest run tests/ui.test.ts
```

`?devrom` only works in development. `vite.config.ts` serves the file named by `AOS_ROM` at `/__dev/rom`
(serve mode only), and `useRom.ts` fetches it only when `import.meta.env.DEV` is true. Production builds
drop that branch. `?devrom` can be combined with a share link (`/?devrom&seed=…`).

The dev server listens on `localhost` only and sends no CORS headers. A guard in `vite.config.ts` runs before Vite's
middlewares and refuses foreign `Host` headers, cross-site requests other than page navigations, cross-origin HMR
WebSockets, and file requests outside the project or in dotted paths (`.dev-rom-path` among them). `/__dev/rom`
answers only same-origin requests. To open the dev server from another device, start it with `--host` and use the
machine's IP address (IP literals pass the `Host` check). See README "Dev server safety".

## Component map

```
main.tsx                         createRoot + StrictMode
app/App.tsx                      state (useReducer), derived settings, layout, lock banner, link notices
├─ components/RomCard.tsx        step 1: drop zone + file picker, CRC32 / Fuse checksum / size, clean badge,
│                                "use this ROM anyway" confirmation, remember (IndexedDB) / forget / unload
├─ components/SetupCard.tsx      step 2: combined preset select (+ "Compare all presets" list), seed + Roll
├─ components/FuseCard.tsx       step 3: tabs Overview / Basic / Advanced / Obscure / Patches (ARIA tabs,
│  │                             arrow keys, Home/End; one row that scrolls sideways on phones); option rows
│  │                             rendered from FUSE_OPTIONS
│  └─ components/PatchesPanel.tsx  IPS (before / after lists) or relink (.o / .tar, listed in Fuse's order;
│                                archives expand to their members, removable members can be taken out)
├─ components/QolCard.tsx        step 4: "Apply CopperSoul QoL patch" switch, QoL preset + reset, sections
│  │                             Config / Pre-game / General / Save modifiers / Extra from QOL_OPTIONS
│  ├─ components/StatsEditor.tsx   Edit lock, six clamped stat inputs, Reset stats
│  └─ components/BanTable.tsx      searchable ID / Name / Ban table per category (5 tables)
├─ components/DiamondCard.tsx    DiamondSoul (optional, no step number): master switch, preset, one row per mod
│                                with its test-status badge, parameters, gym route and credit (section "DiamondSoul card")
├─ components/PaletteCard.tsx    Palette (optional, no step number): Vanilla / "Symphony of the Colors v1.0 — palette mod
│                                by JonataGuitar" / "Symphony of the Colors (Masked Dedede’s version) — palette mod by
│                                Masked Dedede, based on v1.0 by JonataGuitar" radios, a credit line under them naming
│                                both artists, and (when the build has no patch file, or loading it failed: then with
│                                Try again) a picker for the user's own .bps, checked with validatePalettePatch
├─ usePaletteBundle.ts           whether the build ships the patch file (bundled / missing / failed), kept by App for the
│                                Palette card, the Generate card and the lock banner
├─ components/OrderCard.tsx      patch order radios + analyzeCompatibility list with one-click fixes
├─ components/GenerateCard.tsx   step 5: summary, Generate, progress, result (downloads, CRC32, warnings), errors
├─ components/ShareCard.tsx      share link + Copy, "Import a link"
├─ components/CreditsStrip.tsx   "Made possible by" under the header: each creator and their work, a link to the full credits
├─ components/Footer.tsx         the full credits (fusecv, dacoyaqi, JonataGuitar, Masked Dedede, Xanthus, abyssonym,
│                                LagoLunatic), links to both originals, the public "About this site" notice and the
│                                disclaimer with the contact (private builds: the private-build notice); both from
│                                src/app/credits.ts (SITE_NAME, SITE_CREDITS, SITE_DISCLAIMER)
└─ components/Help.tsx           HelpTip ("?" tooltip on hover/focus, pinned open on click) and Notice
app/state.ts                     AppState, actions, reducer, toCombined(), link handling (pure; unit-tested)
app/helpers.ts                   seed / stat input rules, ban search, Fuse's relink file order, names, error text
app/engines.ts                   lazy engine loading (Fuse worker, QoL worker, palette provider) + progress phases; calls generateCombined
app/relinkMembers.ts             relink archives: what Fuse lists per file, member removal (archive handed to the engine)
app/useRom.ts                    ROM state hook (file, IndexedDB copy, ?devrom)
app/romStore.ts                  IndexedDB wrapper (fails soft)
app/browser.ts                   download, clipboard, remembered Mute BGM, address-bar helpers
app/labels.ts                    display labels (a few tidier Fuse labels, ban category names)
app/app.css                      the whole theme (tokens on :root, dark only)
```

Every Fuse option row has `data-fuse="<key>"`. Every QoL control has `data-qol="<QOL_OPTIONS id>"`, including
the page-level ones: `rom` is the ROM picker and `action:download` is the Generate button.
`tests/ui.test.ts` uses these attributes.

## State model

One reducer (`state.ts`) holds everything that affects the output:

| Field | Meaning |
|---|---|
| `fuse` | `{ seed, options }`. All 41 options are always present and normalised with Fuse's parsing rules. |
| `qolEnabled`, `qol` | The QoL switch and the QoL settings. While the switch is off the settings are kept, so switching it back on restores them. |
| `order`, `diamond` | Patch order and the DiamondSoul settings (`DiamondSettings`: master switch, per-mod switch and parameters, marker choice), edited in the DiamondSoul card. |
| `palette`, `paletteFile` | The palette mod (`vanilla` / `symphony`; in the link as `pal=soc`, locked with the other settings) and the user's own validated `.bps` copy (not in the link, allowed on a locked page, used instead of the bundled file). `toCombined` leaves `palette` out for vanilla. |
| `patchFormat`, `ipsBefore`, `ipsAfter`, `relinkObjects` | The Patches view. Only one format can hold files, and the format radios are locked while files are listed, as on Fuse's page. Relink objects are stored in upload order, each with the archive members the user removed (`removedMembers`). The engine sorts them like Fuse; the UI shows them in that sorted order. |
| `lock` | Set when the page was opened with a link that has `seed=`. |
| `linkNotices` | Messages about the link the page was opened with. |
| `presetId` | The preset last picked from the list. `matchCombinedPreset` prefers it while the settings still match it, so of two identical presets (SGLive2021 and Tournament2022, labelled "(same as …)") the picked one is selected, marked Current and named in the summary and the spoiler (`generateCombined` `opts.presetId`). Edits keep it (it simply stops matching); loading settings or a link clears it. |
| `patchNotice` | Why the last relink upload was not added (see "Relink archives"); cleared by the next patch change or by dismissing it. |

`toCombined(state)` gives the core's `CombinedSettings`. Everything downstream is derived from it with `useMemo`:
the share link, `analyzeCompatibility`, `matchCombinedPreset(settings, presetId)` (the preset select shows "Custom
settings" when no preset matches; the summary and the field note use `describeCombinedPreset`, so a preset with
the other patch order reads "Custom settings (IronSoul with Fuse first)") and the generation input. The
Generate card's output name is core's `expectedOutputName`. For a relink archive with removed members, `patchesOf` hands the
engine the archive without them (see "Relink archives" below). The ROM (`useRom`) and the generation status
(`GenerateCard`) are local component state.

## Behaviour and decisions

* **Presets** (`applyCombinedPreset`) replace every Fuse option, the QoL settings and the patch order. They
  keep the seed and Mute BGM, like both originals. A preset without QoL also resets the hidden QoL choices to
  defaults. The QoL panel has its own preset select ("-----" does nothing, as in the original) and a reset.
* **Seed**: the text field accepts what Fuse's `Integer.parseInt` accepts (optional sign, digits, int32).
  Valid text is applied as you type. Invalid text shows a note and goes back to the last valid seed when the
  field loses focus or Enter is pressed. That is Fuse's "reverts" rule, but it allows in-between states such
  as an empty field or a lone "-". Leading and trailing spaces are tolerated. Roll uses
  `crypto.getRandomValues` (any int32, negative included). The page opens at a seed rolled the same way
  (`initialState(search, mute, startSeed)`, `App`'s `seed` prop; since 2026-11-08, so a page nobody rolls is not
  seed 0 for everyone), unless its link has `seed=`. Fuse's page opens at seed 0. Generate never changes the seed.
* **Starting stats**: values inside the limits apply while you type. Anything else is clamped when the field
  loses focus, using the original reducer's rules (`clampQolStat`): blank becomes 1 for HP/MP and 0 otherwise,
  fractions are truncated, and text that is not a number gives 0. A live hint (`→ 30000`) shows the result.
  Choosing Shanoa sets her stats and choosing Soma restores his (`setQolCharacter`). The "Edit starting stats"
  lock is a page-only control, as in the original.
* **Ban tables**: shown in the QoL tables' (alphabetical) order. IDs are two-digit uppercase hex, as on the QoL
  page ("1A White Dragon"; the decimal value is the cell's tooltip). Search matches part of a name or an exact ID
  in hex ("1a", "1A" or "0x1A"). Flying Armor, Giant Bat, Undine and Skula carry a "progress" tag. When
  auto-equip is off, the equipment bans show a note that they have no effect.
* **Overview** lists the Basic options plus every changed one (as on Fuse's page), so setting a non-Basic option
  back to its default would remove the row the user is on. The row that holds keyboard focus stays until focus
  leaves it, so arrow keys can run through the default to the other values.
* **Relink archives** (Fuse Update 88): each .tar entry shows "+ Archive: N members, K removable" and expands to
  its object members (the `*.o` entries that parse, in archive order: exactly what Fuse lists). A member whose
  object carries the `removable` command has an × that removes it, as Fuse's X does; "Put back" undoes it (our
  addition). Fuse drops a removed member's object from the list it links. Here the archive handed to the engine is
  the user's tar with that member's header turned into a non-file entry (type `5`, checksum updated), which the
  tar reader skips silently; every other member keeps its bytes, order and name, and the file keeps its name and
  size. `relinkMembers.ts` locates the headers by walking the archive like the reader and offers removal only when
  the walk reproduces the reader's member list exactly. Files Fuse would skip show its console line. An upload
  (one drop or file selection) with a file that makes the page's reader fail is not added at all, with a notice
  naming the file ("Upload not added: …"): Fuse's page drops exactly that upload, silently, and keeps earlier
  ones (`loadRelinkFiles(upload).lost`, docs/RELINK.md "Uploads"). The share card reminds the user that removed members, like the
  files, are not in the link.
* **Share link** = `encodeShareUrl(settings, origin + pathname)`. Opening a link with `seed=` **locks** the
  page, our choice following Fuse. The settings controls and Import are disabled. The ROM, patch files and
  Generate still work. Fuse's version-mismatch warning and the parser's other warnings appear as notices.
  **Unlock to edit** removes the lock and also clears the address bar query, so a reload does not lock again.
  A link without `seed=` (for example a plain QoL link) only fills in settings and keeps the seed the page opened
  at; for a Fuse or combined link a notice says so (Fuse's page would use seed 0).
* **Import a link** accepts our links, plain Fuse links and plain QoL links (`parseShareUrl`):
  * our link replaces everything;
  * a link without `seed=` sets the seed to 0, as Fuse's page does, and a notice says so (on page load it keeps
    the rolled seed instead, above);
  * a plain Fuse link replaces the seed and the Fuse options and switches QoL off, so the ROM matches Fuse
    alone (the QoL choices are kept for later);
  * a plain QoL link replaces only the QoL settings and keeps Mute BGM. On page load it starts from CopperSoul
    2026's randomizer settings without the DiamondSoul layer or a palette mod, as such links always did
    (`QOL_LINK_BASE_PRESET_ID`), not from the DiamondSoul default.
  Imported links never lock the page.
* **Palette** (docs/PALETTES.md): presets keep the choice (like Mute BGM); our links set it (absent = vanilla), a plain
  Fuse link sets vanilla and its notice says so when the mod was on, a plain QoL link keeps it. When the mod is chosen
  App asks the build whether it ships the patch file (`usePaletteBundle` -> `bundledPaletteStatus`: bundled, missing
  or failed). Missing (a public build without permission): the card explains that and offers a picker for the user's
  copy, which must pass `validatePalettePatch` (refused files show the reason; the mod's IPS release is named as such),
  Generate is disabled with "Choose the Symphony of the Colors .bps file in the Palette section…", and a locked page's
  banner says the file can still be chosen. Failed (network or HTTP error): the card says so with the reason, a Try
  again button and the picker; Generate stays enabled, since it loads the file again. With the file bundled the card
  shows no file area. The Generate summary names the mod and its author ("no palette mod", with Fuse's Palette Random
  mode when it is on, otherwise), and Generate is disabled with a reason when the loaded ROM is not the clean USA ROM
  the patch needs (on a locked page: "…or unlock the settings and set the palette to Vanilla"). Progress shows
  "Preparing the palette mod…" while the patch is applied.
* **Mute BGM** is remembered in `localStorage` whenever it changes after page load. The QoL page does the same.
  A value that a link brings in at page load is not stored.
* **ROM**: any file up to 64 MiB is read. The identity check shows CRC32, Fuse checksum and size, with a
  clean/unknown badge. For an unknown ROM the user must tick "Use this ROM anyway" before Generate is enabled.
  Fuse's page only warns and the QoL patcher does not check the ROM; the architecture asks for a confirmation. "Remember this ROM" is opt-in: it stores
  one copy in IndexedDB (`aos-combined-rando` / `rom`), which loads automatically next time. "Forget stored ROM"
  or unticking the box deletes it.
* **Generate** loads the engines on first use. The Fuse worker client is small; the 1.9 MB Fuse bundle is fetched
  inside the worker. The QoL engine and its templates (about 575 kB) live in the QoL worker
  (`src/engines/qol/qol.worker.ts`, started on first use and kept), which loads only when the QoL patch is on.
  `generateCombined` asks for the QoL patch synchronously, so `engines.ts` has the worker compute it just
  before the pipeline needs it (the input ROM for "QoL, then Fuse"; Fuse's output as soon as the Fuse worker
  returns it for "Fuse, then QoL") and hands the pipeline a QoL engine that returns exactly that result for
  exactly that input and settings (anything else is an error, never a different ROM). Progress is shown per stage
  (loading, Fuse, QoL, in the order they run) with elapsed time; each stage's text is committed before the stage
  starts. The result shows the file name, size and output CRC32 (handy for racers comparing ROMs), the two
  downloads and any pipeline warnings. If settings change afterwards, a note says the ROM is out of date; if a
  different ROM is loaded (by content: CRC32, Fuse checksum and size) or the ROM is unloaded, a second note says
  the result was made from another input. Errors are mapped to readable text (`describeError`), with Fuse's
  console lines in a collapsed block; when Fuse fails on a ROM that is not the clean USA dump, the text points at
  the ROM instead of the seed. Compatibility errors (QoL + relink objects) disable Generate and give the reason.
* **Text**: all help texts come from `src/core`. The UI's own wording is checked by `tests/ui.test.ts`: no
  7-word run of the rendered page appears in Fuse's help/FAQ/changelog/credits or in the QoL bundle. Fuse's
  option value names are shown unchanged (they are the share-link values). A few long or misspelled Fuse
  labels get tidier display names (`labels.ts`), and each help lists the option's link key and default.
* **Accessibility**: every control is labelled (the test checks this). Tabs follow the ARIA tabs pattern with
  arrow/Home/End keys; on narrow screens the tab strip scrolls sideways and the focused tab scrolls into view.
  Help buttons describe their control, show on hover and keyboard focus, and pin open on click (Esc closes). The
  "Compare all presets" buttons are named after their preset ("Apply IronSoul", "DiamondSoul (current
  preset)"). Status updates use `aria-live`. Focus outlines are always visible. There is a skip link
  to Generate. The layout has one column below 980 px and two above (with a sticky side column), and works at
  360 px with no horizontal scrolling.

## DiamondSoul card

`src/app/components/DiamondCard.tsx` (after the QoL card; docs/DIAMONDSOUL.md "Using it"):

* "Use DiamondSoul" (master switch), a preset select (`DIAMOND_PRESETS`: Off, DiamondSoul ruleset; dev builds also the
  earlier "DiamondSoul (test)" set and the test presets; the combined preset "DiamondSoul" in step 2 sets the ruleset
  too), and "Naming-screen markers show the DiamondSoul settings".
* One row per mod, grouped (Chaos, Boss challenges, Arena effects for the other bosses, Enemies, Gear; dev builds also
  Test build): switch, one-line summary, the test-status badge (*untested* / *emulator smoke-tested* / *human-tested*,
  from `src/core/diamond/test-status.json`), an *experimental* badge, the credit line (gold), a "How it works"
  disclosure (description and test status; dev builds, as "How it works and where to test it", also the boss-gym
  route from `dsGymRoute`, a pointer to the mod's "Test it yourself" steps in docs/DIAMONDSOUL.md and the full
  test-status note), and the parameters while the mod is on (with "Reset <mod> to its
  defaults", which keeps the mod on). Number fields keep the typed text as a draft and commit it (normalized) on blur
  or Enter. No fieldset of the card is disabled: on a locked page each control is disabled on its own and every "?"
  help still works. Test-only parameters and choices appear only in dev builds (`DIAMOND_TEST_UI` =
  `import.meta.env.DEV` in `src/app/state.ts`). A public build without Xanthus's permission shows a challenge's arena
  effect as "Off (not included in this build)" (the mods that were only his room-effect code, Windy / bouncy arenas
  and the Balore challenge, are retired since 2026-10-22: a retired mod has no row, and a group left empty, "Arena
  effects for the other bosses", has no heading). With the boss gym on, the preset select adds "+ boss gym" and offers to turn
  the gym off. The gym itself is a small row in its own group, "Practice", at the very bottom of the card (after the
  markers switch), in production builds too (registry `practice`), with the "Practice build ... -DSTEST" warning while on.
* The preset list's "Community rulesets" group also holds **DVD Coppersoul** (CopperSoul 2026 + Spiral DVD Chaos);
  the DiamondSoul card's preset select offers its layer as "Spiral DVD Chaos only".
* Every control carries `data-ds="<mod>[.<param>]"` for tests.
* Reducer actions: `setDiamondEnabled`, `applyDiamondPreset`, `setDiamondMod`, `setDiamondParam`, `setDiamondBossParam`,
  `resetDiamondMod`, `setDiamondRestamp` (and `setDiamond` for a whole settings object from a link).
* The Generate card lists a DiamondSoul summary row (`diamondSummary`) and the expected file name with `_(ds)` /
  `-DSTEST`; it passes `diamondTest: DIAMOND_TEST_UI` to `runGeneration`. The Share card reads pasted links with
  `allowDiamondTest: DIAMOND_TEST_UI` (a dev build keeps `dsdbg` and the test variants).
* `tests/diamond-ui.test.ts` renders the card on the server and drives the reducer; `tests/diamond-card-dom.test.ts`
  types into it key by key in jsdom (and checks the locked page's help buttons); `tests/diamond-card-public.test.ts`
  renders it as a public build without the room-effect code.

## Verification

* `tests/ui.test.ts` (28 tests, no ROM needed) covers:
  * a server render (`react-dom/server`) of the app, which must contain every `FUSE_OPTIONS` key, every
    `QOL_OPTIONS` id and label, every combined preset (id, label, description) and every ban-table entry;
  * renders with locked, plain-Fuse, plain-QoL and `?devrom` links;
  * the reducer: presets, lock, patch formats, compatibility fixes, link round trips and import merging;
  * the input helpers (ban search by name or hex id);
  * the 7-word wording check.
* `tests/ui-fixes.test.ts` (no ROM): unique names for the "Compare all presets" buttons, the picked preset of
  two identical ones (selected, Current, summary) and the "Custom settings (… with the QoL patch first)" label, hex
  ids in the ban tables, the ROM-card / Patches-note / link-notice / error wording, relink archive members
  (listing, removable flag, removal and put-back in the reducer, the archive the engine gets, locked page,
  compatibility fix), refused relink uploads, and the one-row tab strip.
* `tests/ui-dom.test.ts` (no ROM): the real `<App/>` in jsdom with stand-in workers: a result made from another
  ROM (or before an unload) is marked, loading the same ROM content again is not; the focused Overview row
  survives its value going back to the default; the QoL stage text is on screen while the QoL worker works.
* `tests/ui-engines.test.ts`: `runGeneration` with the QoL worker (the worker module's own handler behind a
  stand-in `Worker` with structured cloning and transfer): stage order for both patch orders, the QoL request
  leaves only after the progress text had a task to render, the caller's ROM is untouched, QoL off uses no
  worker, worker errors keep their message, a crashed worker is replaced. With `AOS_ROM`: CopperSoul 2026 seed 0,
  IronSoul seed 3 and CopperSoul 2024 seed 4, both orders, equal `docs/re/golden/qol.json` (written from the
  original Fuse page and the original QoL patcher).
* `tests/palette-ui.test.ts` (no ROM): the Palette card in a server render (the control with the credit next to it, the
  footer credit, the summary, a locked `pal=soc` link, the Generate reasons) and in jsdom the public-build path
  (missing-file notice, Generate disabled until a file is chosen, a refused IPS file with its reason, the accepted
  file, Remove, the share link), a failed load with Try again, and a locked page without the file. `tests/palette-share.test.ts`: reducer and
  links; `tests/palette.test.ts`: `runGeneration` with the palette (stand-in workers; with `AOS_ROM` the same bytes as
  the Node pipeline).
* `tests/ui-relink-members.test.ts` (`AOS_ROM`): an archive with removable and fixed members plus a loose
  object. The original, unmodified Fuse page in jsdom (upload, "+", member "X", Randomize) against the UI reducer
  and our pipeline: the same ROM bytes, file name and Fuse console lines for three removals and a control run.
* Browser check, headless Chrome (CDP, real ROM), output SHA-1s. **Recorded with Fuse 20260531:** "the golden
  values" are the `docs/re/golden` values of that version, and the relink and combination rows compare with the
  20260531 page. The goldens are regenerated for 20260913 (docs/FUSE-ENGINE.md §5.2, step 14), so these hashes are
  kept as the 20260531 record and are not expected from the current build; the browser check has not been repeated
  with 20260913.

  | Run | Result |
  |---|---|
  | dev server `/?devrom` and production build (`vite preview`): CopperSoul 2026, seed 0, both orders | `ab4355aa…fe206` / `160c9ff4…16fb6`, the golden values |
  | the same: IronSoul, seed 3, both orders | `d59fc129…73d9d` / `2741816e…0f151`, the golden values |
  | production build: CopperSoul 2024, seed 4 | `265bfa30…75a64`, the golden value |
  | relink, seed 7, `mods.tar` with `a_first.o` removed in the UI (the fixture of `tests/ui-relink-members.test.ts`) | `581cc9d5…e9e44`, equal to that test's result, which equals Fuse's page |
  | dev server `/?devrom` (built-in browser pane), CopperSoul 2026, seed 0, Palette: Symphony of the Colors | Fuse then QoL CRC32 `2ec2c8f1`, QoL then Fuse `f7209304`, both equal to the Node pipeline; no long task in either order (PerformanceObserver); the Palette card works at 375 px (page width 375) |
  | 360 px wide | the five tabs on one 45 px row, strip scrolls (523 px in 294 px), End scrolls Patches into view, page width 360 |
  | dev server on Vite 5.4.21 `/?devrom` (built-in browser pane): CopperSoul 2026, seed 424242, Fuse then QoL | CRC32 `59aff324`, SHA-1 `379cc1d9…66384`, equal to `A.gba` of `tools/re/combo-oracle.js run --engine real --fuse-engine ui` (unmodified Fuse page, then the original QoL patcher); no long task (PerformanceObserver, pane hidden) during the 2.7 s run; page width 360 at 360 px |

  Every run showed the stages in the order they ran, the QoL text included. The QoL patch no longer runs on the
  main thread, and `generateCombined` no longer hashes the input again: the page passes the identity it computed
  when the ROM was loaded (`opts.identity`; it was the last main-thread task above 50 ms, about 90 ms).
* Production build sizes (`npx vite build`, minified):

  | Chunk | Size |
  |---|---|
  | page (React + core + UI, incl. the relink list reader, the palette registry, merge and card) | 283 kB (89 kB gzip) |
  | CSS | 20.0 kB (5.2 kB gzip) |
  | worker clients (Fuse, QoL) | 2.8 kB, 1.4 kB |
  | palette engine (BPS applier, provider) + browser loader (lazy, palette only) | 6.0 kB + 0.7 kB |
  | palette patch asset (`symphony-of-the-colors-v1.0-*.bps`, fetched when the mod is used) | 141.7 kB |
  | Fuse worker | 20 kB |
  | Fuse bundle asset (fetched by the worker) | 1.93 MB |
  | relink chunk (Fuse worker, relink only) | 493 kB |
  | QoL worker (engine + templates, QoL only) | 576 kB |

  `vite.config.ts` sets `build.chunkSizeWarningLimit: 1024` because the large chunks are lazy and mostly data. In
  a public build the QoL worker is 25 kB and answers with the "QoL templates not included" error.
