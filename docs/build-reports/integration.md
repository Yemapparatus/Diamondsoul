# integration

## Summary
The app works end to end and the full suite is green with the real ROM: 13 files, 480 tests, 0 failures.

Most of the wiring was already in place: the UI's Generate already called the real Fuse worker and QoL engine through generateCombined, and createFuseEngine already had a relink option.

Changes I made:
- **Relinker in the worker:** fuse.worker.ts now loads it with a plain lazy import instead of the placeholder import.meta.glob. It is still a separate 492 kB chunk.
- **Public build:** it failed because vendor-stub/fuse/relink-data/relink-data.json was missing. I added the stub (empty site lists), and PUBLIC_BUILD=1 now compiles. A scan of dist-public found no relink site lists, QoL template bytes, Shanoa blobs or Fuse bundle text.
- **Shared contract:** FUSE_CHECKSUM_WARNING_PREFIX moved into src/engines/types.ts. The Fuse adapter re-exports it, and the pipeline filters on it instead of its own regex.
- **New warning (bytes unchanged):** the adapter now warns when relink objects and chaos=Double overlap, using an optional imageEnd field on the relink result. On the e2e case it reports exactly the addresses in docs/RELINK.md (0x086512F0 vs 0x086512DC).
- **Spoiler header:** relink objects are now listed in Fuse's link order (sorted by file name), as the UI agent suggested.
- **vite.config.ts:** chunkSizeWarningLimit is now 1024, so the warning about the two lazy data-heavy chunks is gone.
- **Docs:** PERMISSIONS.json gets a fuse-relink-data component and a corrected qol-shanoa-assets description. vendor/README.md, vendor-stub/README.md, ARCHITECTURE.md (layout, interface table, pipeline, verification), FUSE-ENGINE.md, PUBLIC-RELEASE.md and UI.md are updated. The new root README.md covers what the project is, credits, the private-build notice, quick start, tests, layout, docs index and public-release notes.

**tests/e2e.test.ts** runs our full stack (generateCombined, our Fuse adapter with XmlLiteParser, our relinker, our QoL, the DiamondSoul placeholder) against the originals composed by hand: fuse-headless engine 'ui' (the unmodified bundle driving the real page in jsdom) plus qol-headless. It covers:
- the 3 combined presets x 5 seeds x both orders;
- 10 Fuse-only presets x 2 seeds;
- 30 seeded random Fuse option and QoL setting combinations, in a random order;
- 2 relink cases with the SDK tars (one with chaos=Double);
- IPS before and after patches with QoL, both orders.

Each run must match on ROM bytes, file name and Fuse console lines. The share link the original page shows must equal our encodeFuseQuery and our spoiler's "Fuse share link" line. Where golden SHA-1s exist, they are checked too. If Fuse itself fails, ours must fail the same way.

Dev server: AOS_ROM=... npx vite --port 5173 starts; / returns 200 with the app HTML and /__dev/rom returns 200 with 8,388,608 bytes. I stopped the server afterwards.

## Tests
- `npx tsc -p tsconfig.json --noEmit` => exit 0, zero errors in the whole project (rerun after the last source edit)
- `npx vite build` => succeeded with no chunk-size warning. Page index 253.75 kB (79.13 kB gzip), CSS 18.66 kB (4.91 kB gzip), worker-client 2.81 kB, fuse.worker 18.71 kB, Fuse bundle asset 1,934.27 kB (sha256 5f0ece88..., unchanged), relink chunk 492.45 kB (lazy, worker), QoL engine chunk 570.07 kB (76.55 kB gzip, lazy). dist contains no '__dev/rom' or 'devrom' string.
- `PUBLIC_BUILD=1 npx vite build` => compiles after adding vendor-stub/fuse/relink-data/relink-data.json (it failed with ENOENT before). Output dist-public: page 253.68 kB, worker 19.20 kB, stub chunks of 17.7 kB and 19.1 kB. A scan found no vendor material in dist-public.
- `npm run build:public` => refuses as required: exit 1, 'Public build blocked. Permission not recorded for: fuse-engine, fuse-relink-data, qol-templates, qol-shanoa-assets'
- `AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run tests/e2e.test.ts` => 59 passed, 0 failed. Log: 'e2e: 84 runs byte-identical, 0 runs failed identically inside Fuse'. About 7 min inside the full run (3.5 min alone with the first 57 tests).
- `AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run   (complete suite, final run)` => 13 files passed, 480 tests passed, 0 failed, 9m08s. Per file: core 29/29, ui 28/28, relink-units 12/12, relink 97/97, pipeline 17/17, fuse-engine 14/14, qol 19/19, core-originals 42/42, fuse-relink-rebase 13/13, e2e 59/59, fuse-xml-lite 5/5, qol-fuse 3/3, fuse 142/142. An earlier full run before the two extra e2e cases: 478/478.
- `npx vitest run   (no AOS_ROM)` => 9 files passed, 4 skipped (relink, e2e, fuse, qol-fuse are ROM-only); 149 passed, 331 skipped, 0 failed, 40 s
- `fault injection: one byte of our QoL output flipped, then vitest run tests/e2e.test.ts -t 'IronSoul, seed 3'` => failed as expected: 'ROM differs (ours 006e244b..., original d59fc129...)'. File restored afterwards.
- `node tools/extract-fuse-relink-data.mjs --check ; node tools/gen-schemas.mjs --check` => both report up to date
- `AOS_ROM=... npx vite --port 5173 --strictPort, then curl / and /__dev/rom` => / -> HTTP 200 text/html with title 'Aria of Sorrow Randomizer' and /src/main.tsx; /?devrom -> 200; /__dev/rom -> 200, 8388608 bytes, application/octet-stream. Server stopped afterwards (port 5173 free).

## Byte-exact evidence
Everything matches; nothing differs.

**e2e (our full stack vs the originals composed by hand).** The reference is fuse-headless engine 'ui' (unmodified Fuse bundle; preset picked in the real dropdown and seed typed in, or settings loaded from a share-link URL; relink and IPS files uploaded through the real Patches view) plus qol-headless direct mode (the original app's own reducer, preset block and click handler). All 84 runs are byte-identical, with identical file names and identical Fuse console lines:
- CopperSoul2026, CopperSoul2024 and IronSoul x seeds 0, 3, 4, -98765, 2147483647 x both orders (30 runs). Seeds 0/3/4 also equal the golden docs/re/golden/qol.json onFuse output.sha1 and reverseOrder.sha1. The two orders always differ.
- 10 Fuse-only presets x seeds 11 and -31337 (20 runs).
- 30 random Fuse option and QoL setting combinations in a random order (30 runs). None failed inside Fuse.
- Relink AreaSpicy seed 99 with 2 SDK tars, uploaded in reverse name order (1 run).
- Relink AreaExpert (chaos=Double) seed 1234 with 4 SDK tars (1 run). The original's overlap is reproduced byte for byte and reported in a warning.
- IPS before (plain + RLE records) and after with CopperSoul 2026 seed 5, both orders (2 runs).

**Share links.** In every run, the share link the original page displays equals our encodeFuseQuery and the "Fuse share link" line in our spoiler.

**Fault check.** Flipping one byte of our QoL output makes the test fail, so the comparison is live.

**Other modules.** The full suite passes on the real ROM: QoL vs the original and golden hashes, Fuse vs the golden data (sample run), the relinker vs the original UI relinker, core vs the originals.

**Builds.** The normal build emits the Fuse bundle unchanged (sha256 5f0ece88...). No ROM bytes or outputs were written into the project.

## Contract changes
- Applied: src/engines/types.ts now exports FUSE_CHECKSUM_WARNING_PREFIX = 'Fuse checksum mismatch' (documented on FuseGenerateResult.warnings). src/engines/fuse/index.ts re-exports it, and src/core/pipeline.ts filters with startsWith(FUSE_CHECKSUM_WARNING_PREFIX) in both orders.
- Applied: FuseRelinkResult (src/engines/fuse/index.ts) has a new optional field imageEnd?: number | null. RelinkResult already provides it, so relink still satisfies FuseRelinkFn. The adapter adds a user warning for relink + chaos=Double when imageEnd > convert(0x08651200); the bytes are unchanged.
- Applied: fuse.worker.ts loads the relinker with `await import('./relink/index')` instead of import.meta.glob.
- Applied: added vendor-stub/fuse/relink-data/relink-data.json (stub, empty blSites/pointerSites). PUBLIC_BUILD=1 now compiles.
- Applied: vendor/PERMISSIONS.json has a new component 'fuse-relink-data' (fusecv), and the qol-templates / qol-shanoa-assets descriptions now name the real files (templates.json, data.json, shanoa-s2.json; Doppelganger tiles and Weapon Box icon inside templates.json). vendor/README.md lists fuse/relink-data/* and qol/{templates,data,shanoa-s2,manifest}.json with their extractors.
- Applied: docs/ARCHITECTURE.md has the interface table rewritten with the agents' real signatures (createFuseEngine options and FuseCoreEngine, createFuseWorkerEngine/probe, relink -> RelinkResult, createQolEngine(opts) plus helpers, core extras including the generateCombined opts and encodeShareUrl baseUrl), a module-docs index, pipeline notes and a new Verification section (e2e, core-originals, ui, generators).
- Applied: src/core/pipeline.ts patchSummary lists relink objects in Fuse's link order (sorted by file name, Java compareTo semantics, stable), labelled 'relink objects (in link order)'.
- Applied: vite.config.ts build.chunkSizeWarningLimit = 1024 (the two large chunks are lazy data).
- Not applied (deliberate): tests/pipeline.test.ts keeps its stand-in oracle engines, so core is still checked independently of our engines; tests/e2e.test.ts covers our engines.
- No package.json, package-lock.json or tsconfig.json changes and no new dependencies.

## Known gaps
- The browser smoke check is left to the parent as instructed: I only confirmed that the dev server starts and that / and /__dev/rom respond. preview_start needs a .claude/launch.json entry (e.g. name 'dev', runtimeExecutable 'npm', runtimeArgs ['run','dev'], port 5173, with AOS_ROM set in the environment). I did not create it.
- The complete suite takes about 9 minutes with the ROM (qol.test 5 min, e2e 7 min and relink 3 min, running in parallel on 4 CPUs). e2e alone is about 3.5 to 4 minutes. E2E_RANDOM=<n> scales the random part.
- In e2e no random combination failed inside Fuse, so the 'fails the same way' branch is only exercised by fuse-engine.test.ts (synthetic ROM vs the 'direct' oracle), not by e2e.
- The QoL side of e2e uses qol-headless direct mode (the original app's reducer, preset block and click handler), not its patchViaUI path. Stats are only drawn within the original UI limits, because the oracle clamps them.
- Still open for whoever handles licensing (raised by the core and UI agents): Fuse option labels and value names are copied as functional identifiers. README.md notes it.
- Production CSP must allow 'unsafe-eval' for the Fuse worker (new Function). The QoL patch still runs synchronously on the main thread (a UI gap the UI agent reported).
- The DiamondSoul layer is still a placeholder. The UI does not pass diamondLayer, so ds=1 only produces the 'not available' warning; that avoids claiming it was applied.

## Files
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tests/e2e.test.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/README.md
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/types.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/index.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/fuse.worker.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/core/pipeline.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/vite.config.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/vendor-stub/fuse/relink-data/relink-data.json
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/vendor-stub/README.md
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/vendor/PERMISSIONS.json
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/vendor/README.md
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/docs/ARCHITECTURE.md
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/docs/FUSE-ENGINE.md
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/docs/PUBLIC-RELEASE.md
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/docs/UI.md
