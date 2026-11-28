# fuse

## Summary
I built a Fuse adapter that runs the original, unmodified bundle with no jsdom. It works in Node and in a module Web Worker. Its output is byte-identical to the golden data for all 918 golden runs.

How it works:
- **Bundle check (bundle.ts):** `createFuseEngine` first looks for the stub marker. Then it checks the sha256 (WebCrypto, else node:crypto, else a plain-JS SHA-256), with the hasher injectable.
- **Accessor line:** it inserts the same one-line accessor at the same anchor as fuse-headless engine `direct`.
- **Isolated global:** the bundle is compiled with `new Function` and gets its own global object. Every non-built-in global the bundle uses is passed in explicitly (I found them with an acorn scope analysis): `window` is the sandbox, `console` is captured in the oracle's format, there is no `document`, and `DOMParser` is our XmlLiteParser.
- **Minified names (scope.ts):** every minified name the adapter needs is in this one file. Each is checked at runtime against its Scala class (read from prototypes, so no singleton is created early) and against the shape of its lazy accessor. A Fuse update therefore fails loudly: sha256 pin, then the version check (`Jn().Ev`), then the class checks.
- **generate():** mirrors the click handler:
  - options via `Ic`/`$b`, then `opt.Gc` folded onto `new IS(seed, defaults)`;
  - checksum via `se(ue(), rom)`, which only adds a warning;
  - IPS before/after with Fuse's own `vt`/`mt` (files it rejects are skipped with a warning);
  - then `Zt(new Qt(...))`, filename `aosrand_<seed>.gba`, and the spoiler is the console lines printed during `Zt`.
- **Fresh instance per run:** every generation runs on a bundle instance that has never generated before. Each instance compiles its own wrapper. When one compiled wrapper was shared, V8 shared the speed caches between instances and the music randomizer slowed from 1.4 s to 4.5 s over six runs; with one wrapper per instance it stays flat. `Error.stackTraceLimit` is also capped at 10 during the randomizer call, because that path throws many internal exceptions.
- **Relink hook:** the injected `relink()` result is wrapped in a real `RelinkRebaseConfig` (`vd`). Its converter is built from the original `ReplaceLink$$anon$1` (`sb`) prototype, with `Xc`/`MA` calling our `convert()`. An unmapped address gives `None`, or the same RuntimeException that `LC` builds. `relinked: false` falls back to the default rebase.
- **Browser:** `worker-client.ts` starts one module worker per request, copies and transfers the buffers, and rethrows errors as `FuseEngineError` with the Fuse class, message and partial spoiler. It also has `probe()`. `checksum()` is a synchronous TypeScript copy, tested equal to Fuse's `se()`.
- **Worker:** it fetches the `?url` asset and loads the relinker lazily via `import.meta.glob`.
- **Public build:** the vendor-stub file makes the engine fail with code `NOT_INCLUDED` and the documented message.

Performance per instance: about 0.25-0.33 s to evaluate the bundle; default generation about 0.35-0.5 s; music configs about 1.2-1.5 s. With no forced garbage collection, the heap levels off at about 200 MB over 60 runs.

## Tests
- `npx tsc -p tsconfig.json --noEmit` => exit 0, zero errors (whole project)
- `AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run tests/fuse.test.ts tests/fuse-relink-rebase.test.ts tests/fuse-engine.test.ts tests/fuse-xml-lite.test.ts` => 4 files, 174 passed, 0 failed (170 s). The default sample covers 30 presets x 2 seeds and 106 option configs x 1 seed.
- `FUSE_FULL=1 AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run tests/fuse.test.ts` => 142 passed, 0 failed (885 s): all 600 preset runs + 318 option runs + checksum/seed/warning/IPS tests
- `npx vitest run tests/fuse-engine.test.ts tests/fuse-xml-lite.test.ts (no ROM)` => 19 passed, 0 failed
- `vite build with a scratch config whose entry is worker-client.ts (normal and PUBLIC_BUILD=1), output to the scratchpad` => Normal build: worker chunk 18 kB; the Fuse bundle is emitted as an unchanged asset (same sha256 5f0ece88...); the relink chunk is lazy. Public build: the stub is inlined as a data: URL.
- `Real browser (desktop app Chromium, `vite` dev server with AOS_ROM): open /src/engines/fuse/dev/worker-check.html` => Worker SHA-1s match golden for defaults seed 0 (cc916599...), CopperSoul2026 seed 4242 (e06f4925...) and music=RandomHV seed 12345 (334009c4...). The main thread with the browser's native DOMParser gives the same bytes and spoiler. For relink game_uptime.o + sound_hook_t1.tar, the worker, main thread and Node all give 4c6c749a...

## Byte-exact evidence
Everything checked matches; there are no differences.

- **Golden data (real ROM, our adapter in Node with xml-lite and no jsdom):** all 918 runs give the golden output SHA-1, size and filename. 600 runs are presets (30 presets x 20 seeds, from docs/re/golden/fuse-presets.json) and 318 are option configs (106 x 3 seeds, from fuse-options.json). The spoiler matches too: its SHA-1 matches for every run, and the full line arrays are equal wherever golden stores them (all preset runs, and the first seed of each option config).
- **Seeds:** the seed edge cases 0, -1, -2147483648 and 2147483647 match golden.
- **IPS vs the `direct` oracle:** byte-identical ROM and identical generation console for three cases: plain + RLE before / EOF-grow after; grow before / truncating EOF + record past the end after; and malformed patches (bad header, truncated record) that both sides skip.
- **Synthetic ROM vs the `direct` oracle:** the failure is the same exception class (`java.util.NoSuchElementException`) with identical console lines.
- **Checksum:** `se(ue(), rom)` = our TypeScript copy = the oracle's `fuseChecksum` (clean ROM gives -1899898863).
- **XML:** XmlLiteParser equals jsdom's DOMParser on every element and attribute of the 13 graphml documents captured from the bundle.
- **Presets and options:** the 30 presets and 40 options read from the bundle equal docs/re/fuse-settings.json.
- **Relink wrapper:**
  - With an identity converter, `RelinkRebaseConfig` answers `w`, `iB`, `hp().Xc` and `hp().MA` exactly like `ShiftRebaseConfig`.
  - On the real ROM, an identity relink gives the same bytes as no relink, with the spoiler prefixed by the relink log, for 4 configs.
  - Fuse never checks the rebase class, so the two code paths do not differ.
  - Dropping 0x08099024 removes only MimicLagFix's branch and the ChecksumDisplay table.
- **Adapter + the other agent's relinker port vs the original UI relink path (fuse-headless engine `ui`):** byte-identical ROMs and identical console logs for 3 SDK sets, including chaos=Double.

## Contract changes
- docs/ARCHITECTURE.md interface table, src/engines/fuse/index.ts row: `createFuseEngine(opts: { bundleText: string; domParser?: DOMParserLike; relink?: FuseRelinkFn; sha256?: Sha256Fn; allowUnknownBundle?: boolean }): Promise<FuseCoreEngine>`. `FuseCoreEngine` = FuseEngine + `describe()` (options and presets read from the bundle) + `lastTimings`. `DOMParserLike` is a constructor type (`new () => { parseFromString(text, mimeType) }`) exported from src/engines/fuse/index.ts, not from types.ts. Also exported: FUSE_BUNDLE_SHA256, FUSE_VERSION, FUSE_CHECKSUM_WARNING_PREFIX, FuseEngineError (codes NOT_INCLUDED, BUNDLE_MISMATCH, BUNDLE_INIT, BAD_REQUEST, RELINK_UNAVAILABLE, RELINK_FAILED, GENERATION_FAILED, WORKER_FAILED), fuseChecksumOf, normalizeFuseRom.
- docs/ARCHITECTURE.md, src/engines/fuse/relink/index.ts row: the signature is `relink(rom, objects): Promise<{ rom; convert(addr): number | undefined; log: string[]; relinked?: boolean; warnings?: string[] }>` (FuseRelinkFn), not `{ rom, rebase }`. The relink agent already implemented it this way and the adapter builds the Scala rebase itself.
- docs/ARCHITECTURE.md, worker-client row: `createFuseWorkerEngine(options?: { createWorker?: () => Worker }): FuseWorkerEngine`, i.e. FuseEngine + `probe(): Promise<{ version, bundleSha256 }>`. probe rejects with code NOT_INCLUDED in a public build, so the UI can show this early.
- src/core pipeline (generateCombined): for order 'qol-then-fuse', drop Fuse warnings that start with FUSE_CHECKSUM_WARNING_PREFIX (the expected checksum mismatch). Prefer FuseEngineError.code / .fuseClass / .spoiler for UI error messages.
- No changes needed to src/engines/types.ts, package.json, tsconfig.json or vite.config.ts.

## Known gaps
- When relinking, the spoiler starts with the relinker's whole log. On the original page, lines printed while files are uploaded (load errors) do not belong to the click's console output. For valid objects there are none, and the relink composition tests equal the UI oracle.
- XmlLiteParser throws on malformed XML instead of returning a <parsererror> document. This cannot happen with the sha256-pinned bundle.
- The adapter needs `new Function`, so a production Content-Security-Policy must allow 'unsafe-eval' for the worker.
- bundle.ts contains the 50-character anchor fragment of the minified bundle. It is needed as the search pattern for the injection; the bundle itself stays in vendor/.
- The Vite dev server logs a harmless 'Failed to load source map' warning for the vendored bundle (the original .map file is not vendored). The served bytes are unchanged (sha256 verified).
- Timings were measured on a shared, loaded 4-CPU machine, so they are noisy. The browser music config took 5.6 s in the worker while the full test run was going in parallel.
- src/engines/fuse/dev/worker-check.{html,ts} is a dev-only manual check page. It fetches /__dev/rom and research/sdk samples through the dev server and is not a build input.

## Files
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/index.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/bundle.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/scope.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/xml-lite.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/checksum.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/sha256.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/errors.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/protocol.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/fuse.worker.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/worker-client.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/dev/worker-check.html
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/dev/worker-check.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/vendor-stub/fuse/aosrando-opt-bundle.js
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tests/fuse.test.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tests/fuse-relink-rebase.test.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tests/fuse-engine.test.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tests/fuse-xml-lite.test.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/docs/FUSE-ENGINE.md
