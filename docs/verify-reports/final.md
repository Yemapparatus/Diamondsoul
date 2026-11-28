# final check

## Summary
I applied all the sound cross-area items, except UI-NAME-1 (a user decision) and the optional spoiler-header member listing. The main changes:

- Vite is now 5.4.21 and vitest 2.1.9; the vite.config.ts guard is kept.
- The QoL byte dumps are out of docs/re: raw .bin files now go to the git-ignored tools/re/out-qol-blobs, and the write table and listing no longer carry bytes. A --bytes run proves the tool still reproduces the old files. The two privatePaths entries are dropped, and tests now enforce zero template or blob fingerprints in those docs.
- The UI refuses a relink upload that Fuse's page would drop, and shows a notice saying so.
- The picked preset is kept in state: of two identical presets the picked one is selected and named in the summary and spoiler, and a preset run in the other order is labelled "Custom settings (... with the QoL patch first)".
- generateCombined accepts the precomputed ROM identity, so the input is no longer hashed again on the main thread. The output name now comes from core's expectedOutputName.
- Wording fixes: the ROM warning, the Backdash preset description and the order copy. The docs are updated for all of the above.

The Vite upgrade broke one e2e test, because Vite now requires an HMR WebSocket token; I fixed the test. Final results:

- tsc is clean.
- The complete suite with the ROM passes: 563/563 tests in 19 files.
- vite build and PUBLIC_BUILD=1 vite build both succeed, and npm run build:public refuses as it should.
- Browser smoke on my own Vite 5.4.21 dev server: CopperSoul 2026, seed 424242, Fuse then QoL gave CRC32 59aff324 and SHA-1 379cc1d9..., identical to the oracle's A.gba. No long tasks were recorded during generation (pane hidden, so timings are indicative). The page is 360 px wide at 360 px with no horizontal scroll, and the viewport was reset to desktop.

One action is needed: the parent's 5173 dev server must be restarted. It still runs Vite 5.4.10 in memory, serves the new client files and renders a blank page ('__WS_TOKEN__ is not defined').

Key files changed: package.json, package-lock.json, vite.config.ts, README.md, tests/e2e.test.ts, tests/ui-fixes.test.ts, tests/pipeline.test.ts, src/app/state.ts, src/app/App.tsx, src/app/engines.ts, and src/app/components/{PatchesPanel,GenerateCard,SetupCard,OrderCard}.tsx. Also src/core/{pipeline,rom,presets}.ts, src/core/qol/settings.ts, src/engines/qol/{vendor,settings}.ts, tools/re/qol-blobs.js, tools/re/qol-diffmap.js, vendor/PERMISSIONS.json, .gitignore, and docs/{ARCHITECTURE,UI,RELINK,QOL-ENGINE,PUBLIC-RELEASE}.md. In docs/re: qol-engine.md, combo-order.md, qol-writes.json, qol-code-listing.txt, and qol-blobs/manifest.json.

## Suite
Complete suite with AOS_ROM, final run (vitest 2.1.9): 19/19 files and 563/563 tests pass in 704 s, exit 0. Per file:
- core-originals 42/42
- core-presets 10/10
- core 29/29
- e2e 70/70
- fuse-engine 14/14
- fuse-relink-rebase 19/19
- fuse-xml-lite 5/5
- fuse 142/142
- pipeline 19/19 (includes the new opts.identity test)
- qol-fuse 3/3
- qol 27/27
- relink-units 13/13
- relink-uploads 8/8
- relink 100/100
- ui-dom 3/3
- ui-engines 12/12
- ui-fixes 14/14 (includes the new CV-1 and preset tests)
- ui-relink-members 5/5
- ui 28/28

The first full run had 562 passed and 1 failed. The failure was in e2e: 'accepts the HMR WebSocket only from its own origin' expected 101 and got 400. Vite 5.4.21 requires its WebSocket token (`?token=`), which Vite 5.4.10 did not. I fixed the test: it now sends `server.config.webSocketToken`, and it also asserts 400 without a token or with a wrong one. The targeted rerun passed, and so did the complete rerun above.

Also: `npx tsc -p tsconfig.json --noEmit` exits 0. `node tools/extract-qol-vendor.mjs --check` is OK (87 s2 SHA-1s cross-checked with the regenerated docs/re/qol-blobs/manifest.json). `node tools/re/golden-run.js --verify --steps qol` compared 31 runs with 0 differences.

## Builds
- `npx vite build` (Vite 5.4.21): OK, exit 0. Page chunk 271.5 kB (85.3 kB gzip), QoL worker 576 kB, relink chunk 493 kB, Fuse bundle asset 1.93 MB.
- `PUBLIC_BUILD=1 npx vite build`: OK, exit 0, writes dist-public/. There is no Fuse bundle asset, and the QoL worker is 24.8 kB (stub).
- `npm run build:public`: refuses with exit 1: "Public build blocked. Permission not recorded for: fuse-engine, fuse-relink-data, qol-templates, qol-shanoa-assets".

## Browser
I used my own dev server on http://localhost:5174 (Vite 5.4.21, started with node node_modules/vite/bin/vite.js --port 5174 --strictPort, stopped afterwards). The parent's 5173 server could not be used (see remaining issues). Setup: built-in browser pane, page /?devrom with the clean ROM (CRC 35536183), preset CopperSoul 2026, seed 424242, default order Fuse then QoL. Output name: aosrand_424242_(csqol).gba.

Hashes: I hooked URL.createObjectURL and also made blob-download anchor clicks a no-op, so no file was saved. Then I hashed the Blob in the page.
- In-page CRC32 59aff324, SHA-1 379cc1d9802246c5cb488edaa09f006056f66384, 8388608 bytes.
- The result card also showed CRC32 59aff324.
- Oracle: `node tools/re/combo-oracle.js run --engine real --rom <ROM> --fuse-preset CopperSoul2026 --seed 424242 --qol-preset CopperSoul --fuse-engine ui` gave A.gba with CRC32 59aff324 and SHA-1 379cc1d9802246c5cb488edaa09f006056f66384. **Identical.** For reference: F.gba 2bdb7796 and B.gba 7613c889; base.gba is 35536183.

Responsiveness:
- Generation took 2.7 s. The stages appeared in order: loading, Fuse (worker), QoL (worker), done.
- A PerformanceObserver('longtask') recorded 0 long tasks.
- A 20 ms heartbeat ran 1286 times, with a largest gap of 55 ms.
- The UI now passes rom.identity to generateCombined, so the earlier ~90 ms identifyRom task is gone.
- Caveat: tabs_context reported the pane as hidden, so the page ran as a background page and the timings are indicative only.
- There were no console errors.

Other checks:
- **360x800 layout:** innerWidth, clientWidth, scrollWidth and body scrollWidth were all 360. No element sticks out. The tab strip is one 45 px row that scrolls (523 px of content in 294 px).
- **UI-PRESET-1 in the page:** picking fuse:Tournament2022 selects it, marks it Current in Compare all presets, and the Generate summary shows "Fuse: Tournament2022 (same as SGLive2021)".

resize_window was reset to preset desktop.

## Cross-area applied
- package.json / package-lock.json: vite 5.4.10 -> 5.4.21 (newest 5.4.x) and vitest 2.1.4 -> 2.1.9 (vite-node and @vitest/* 2.1.9), exact pins. The vite.config.ts guard is kept; its comment, README 'Dev server safety' and ARCHITECTURE now say 5.4.21. Also added a README note to restart a running dev server after a Vite upgrade.
- tests/e2e.test.ts (break caused by the upgrade): the HMR WebSocket test now sends Vite's webSocketToken, and it also asserts 400 without a token or with a wrong one.
- docs/re + tools/re: tools/re/qol-blobs.js writes the .bin dumps to the git-ignored tools/re/out-qol-blobs/ (binDir arg); docs/re/qol-blobs keeps only manifest.json (now without head16 bytes; adds binDir) and enums.json. I regenerated them, and the 101 dumps are byte-identical to the old ones. Then I removed docs/re/qol-blobs/*.bin and s2/.
- tools/re/qol-diffmap.js: --writes and --listing now leave out bytes by default. Gone are hex/directStores hex, the disasm byte column, data rows and the 'first 64'. A new --bytes flag keeps them, for tools/re/out-*/ only. Proof: a --bytes run reproduces the old files exactly, except the 87x2 s2 path lines. docs/re/qol-writes.json and qol-code-listing.txt were regenerated without bytes (golden-run reads only variant options).
- docs/re/combo-order.md listing citation 1477-1500 -> 1466-1489. docs/re/qol-engine.md deliverables/paths updated; the line-223 34-byte hex is replaced by '(the text at right)'.
- vendor/PERMISSIONS.json: dropped the privatePaths entries for docs/re/qol-blobs/**/*.bin and qol-writes.json/qol-code-listing.txt; the out-* note mentions the QoL dumps. .gitignore comment updated (stale docs .bin still ignored). tests/e2e.test.ts: the flagged-paths expectation now uses tools/re/out-qol-blobs/...; the four docs/re QoL files must be undeclared and fail on a single fingerprint. tools/verify/code-verifier/blob-*.mjs repointed. README, docs/QOL-ENGINE.md and docs/PUBLIC-RELEASE.md updated.
- src/engines/qol/vendor.ts header comment: per-component @vendor/qol aliasing (needs both QoL permissions).
- Optional dedup: src/core/qol/settings.ts now re-exports clampQolStat from src/engines/qol/settings.ts (one implementation; comments on both sides updated).
- CV-1 UI half: appReducer 'addPatchFiles' (slot relink) calls loadRelinkFiles(upload). If lost is non-empty, no file of that upload is added and AppState.patchNotice gets 'Upload not added: "<file>" makes the original page's reader fail (<javaClass>) ...' (with the file count for multi-file uploads). The notice is cleared by the next add/remove/format change or by the new 'dismissPatchNotice' action (allowed while locked). PatchesPanel shows it as a dismissible warning. New test in tests/ui-fixes.test.ts.
- src/core/rom.ts identifyRom wording: 'Fuse only warns; the QoL patcher does not check the ROM.' (header comment and ARCHITECTURE step 1 too).
- src/core/presets.ts SGLive2023_Backdash: 'Panther at its vanilla source' (checked: panther=Vanilla in schema.generated.ts).
- Core: GenerateCombinedOptions.identity?: RomIdentity, used when its size equals rom.length, else identifyRom(rom). runGeneration gets an optional 6th arg {presetId, identity}, and GenerateCard passes {presetId, identity: rom.identity}. Output bytes are unchanged (test in tests/pipeline.test.ts; browser hash equal to the oracle).
- UI-PRESET-1: AppState.presetId is set by applyPreset and cleared by loadSettings/applyLink. App uses matchCombinedPreset(combined, state.presetId) and passes presetId to SetupCard and GenerateCard, which hand it to generateCombined opts.presetId.
- UI-PRESET-2 / CV-7: GenerateCard summary uses describeCombinedPreset(settings, presetId).label, and the SetupCard field note uses it for the reordered case. The local expectedName() is replaced by core expectedOutputName. Tests added.
- OrderCard copy: 'The presets use this order.'
- docs: RELINK.md §8 and build-reports/relink.md now state member removal / +/- view are reproduced in the UI (src/app/relinkMembers.ts, PatchesPanel; tests/ui-relink-members.test.ts) and mention refused uploads.
- docs/ARCHITECTURE.md: relink row (relinkUploads, loadRelinkUploads, LoadResult rejected/lost/batchLost, loadLog vs click-only log, RelinkError.loadLog, overlap warning not limited to chaos=Double); QoL row (clampQolStat detail, worker vs direct); core row (sameAs, matchCombinedPreset(s, preferredId?), matchingCombinedPresets, describeCombinedPreset/PresetDescription, expectedOutputName, generateCombined opts.presetId/identity); pipeline steps 1 and 5; order-advice note; Verification adds ui-fixes, ui-dom, ui-engines, ui-relink-members and relink-uploads.
- docs/UI.md: state model rows presetId and patchNotice, '(same as …)' labels, describeCombinedPreset, refused relink uploads, identity note, new browser-check row (seed 424242 = oracle A.gba).

## Remaining issues
- Action needed: the parent's dev server on http://localhost:5173 is broken in the browser. Its process still runs Vite 5.4.10 in memory but now serves the upgraded 5.4.21 client from disk. /@vite/client throws 'ReferenceError: __WS_TOKEN__ is not defined' and the page renders blank (seen in the built-in browser; curl still gets 200s). Restart that server with the new Vite. I did not touch it because it is not my process.
- Open user decision UI-NAME-1, left unchanged: in QoL->Fuse order the output is named aosrand_<seed>_(csqol).gba, while the originals end with Fuse's aosrand_<seed>.gba. Switching needs src/core/pipeline.ts, src/app/components/GenerateCard.tsx (now expectedOutputName in core) and the e2e expectation.
- Not done (optional, core contract): the spoiler header's patchSummary still lists relink archives by file name only. Removed archive members do not show there, because CombinedSettings has no field for them.
- Vite 5.4.21 is the last 5.4.x release. Advisories published after it would need a move to a newer major. The vite.config.ts guard stays as the second layer.
- Caveats on the checks: the browser timings were measured with the Browser pane hidden (background page), so the long-task and heartbeat figures are indicative only. The relink UI's 'lost' file message (RelinkDetails) is now unreachable through uploads; I kept it as a fallback. docs/build-reports/qol.md and docs/re/_wf1/* still mention the old docs/re/qol-blobs dump location; these are historical notes and only the manifest is still read from there.
