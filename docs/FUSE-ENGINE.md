# Fuse engine adapter (`src/engines/fuse`)

The adapter runs the **original, unmodified** Fuse randomizer bundle (`vendor/fuse/aosrando-opt-bundle.js`: the
beta build served at aosrando.surge.sh/beta/, page version `20260913`) without a DOM: in Node for the tests and in a
module Web Worker in the browser. Only one line is injected (a scope accessor); every randomizer decision is
Fuse's own code. The relinker (`src/engines/fuse/relink/`) is a separate work package and is plugged in
through a hook (section 7).

The site keeps exactly one Fuse bundle. It replaced the page version `20260531` bundle on 2026-10-24 (the site
owner's decision, after fusecv pointed them to the beta); a link made with another version still loads, and when it
is a locked link (one with `seed=`) it gets the notice "The link was made with Fuse version X; this tool runs Fuse
20260913, so the ROM may differ" (docs/SHARE-LINKS.md). Section 5 is the procedure for the next update.

| File | Role |
|---|---|
| `index.ts` | `createFuseEngine({ bundleText, domParser?, relink?, sha256?, allowUnknownBundle? })`, `FUSE_BUNDLE_SHA256`, `FUSE_VERSION`, re-exports |
| `bundle.ts` | identity check (sha256, stub marker), accessor injection, evaluation in an isolated global |
| `scope.ts` | every minified identifier the adapter uses, with runtime class and function checks; the RelinkRebaseConfig wrapper |
| `xml-lite.ts` | our minimal XML parser exposing the slice of `DOMParser` that Fuse's graphml loader uses |
| `checksum.ts` | 8 MiB normalisation and SimpleChecksum in TypeScript (for the worker client's synchronous `checksum()`) |
| `sha256.ts` | plain SHA-256, the last fallback when neither WebCrypto nor node:crypto exists (plain-http LAN pages) |
| `errors.ts` | `FuseEngineError` (`code`, `fuseClass`, `spoiler`) and its worker serialisation |
| `fuse.worker.ts`, `worker-client.ts`, `protocol.ts` | browser engine: one short-lived module worker per request |
| `dev/worker-check.html` | DEV ONLY page that runs the worker path in a real browser (section 10) |

## 1. Generation, step by step

`createFuseEngine` verifies the bundle, prepares the hooked text and evaluates one instance (the "base"
instance: version, `checksum()`, `describe()`, and the first generation). Every `generate()` then mirrors the
"Randomize" click handler (pretty/fuse.js 6414-6994) and the `direct` oracle (`tools/re/fuse-headless.js`):

1. Normalise the input to the fixed 8 MiB buffer (truncate or zero-pad, like the page's file loader).
2. Relink mode with at least one object: call the injected relinker (before randomization, as on the page).
   With an empty object list the page keeps the default rebase, so the relinker is not called.
3. Take a bundle instance that has **never run a generation** (base instance first, then a fresh one per call).
4. Settings: for each of the 41 options in `Ee().Do` order, `opt.Fc(value)` when the key is present, else
   `opt.$b()`; then `new YS(seed, defaults…)` and `opt.Dc` folded over the options (pretty 6959-6961).
   Unknown keys and unknown values produce warnings (Fuse itself silently uses the default).
5. Checksum `ue(Ce(), rom)`; a mismatch adds a warning starting with `FUSE_CHECKSUM_WARNING_PREFIX`
   (the page only warns as well).
6. IPS mode: every file is parsed with Fuse's own `new mt(bytes)`; a file it rejects is skipped with a
   warning (the page logs `null` and drops it). "Before" patches are applied in order with Fuse's `$t`.
7. Rebase: `Ps().Wz` (identity ShiftRebaseConfig) or, after a relink, the RelinkRebaseConfig wrapper.
8. `ne(new Zt(rom, Qn().pD, Qn().nD, Qn().fD, Pt.CF, settings, rebase))` = `Randomizer.randomize` (pretty 6964).
9. "After" IPS patches with `$t`; the output keeps whatever size the patches give it.
10. Result: bytes, filename `"aosrand_" + seed + ".gba"` (pretty 6991), spoiler = relinker log lines followed by
    the console lines Fuse printed during step 8 (same format as the oracle: `log` lines bare, other levels
    prefixed `ERROR: ` etc.), warnings.

A Fuse exception becomes `FuseEngineError` code `GENERATION_FAILED` with the Scala class (`fuseClass`), the
message (`"Fuse randomizer failed: java.util.NoSuchElementException: empty.head"`; Scala.js keeps it in the
Throwable field `wu`, `errors.ts`) and the console lines printed so far (`spoiler`).

## 2. The accessor line

Module 3 of the webpack bundle (Scala.js core + UI) keeps everything in its closure. The adapter inserts one
statement right after its `"use strict"` prologue, exactly like the oracle (docs/re/fuse-pipeline.md §12):

```
anchor:      function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)
replacement: function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)
```

The anchor must occur exactly once (it does in 20260913, as it did in 20260531). `__fuseRE(expr)` evaluates `expr`
inside module 3, which is how `scope.ts` reaches `ne`, `Zt`, `Qn()` and the rest. Nothing else in the bundle text
changes.

## 3. Isolated global

The hooked text is compiled with `new Function(<shadowed names>, text)` and called with a fresh sandbox
object. A static scope analysis of the bundle (acorn, all scopes) lists these free identifiers that are not
ECMAScript built-ins; each is a wrapper parameter, so the bundle never touches the real global for them (the
20260913 bundle has exactly the same free identifiers as 20260531, checked 2026-10-24):

| Name | Value |
|---|---|
| `window`, `self`, `globalThis` | the sandbox object (`window.__fuseRE` lands there) |
| `console` | capture object (`log`, `info`, `warn`, `error`, `debug`, `trace`) |
| `DOMParser` | `XmlLiteParser` (or the injected `domParser`) |
| `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval` | the host's, bound (the oracle's vm context has Node's too) |
| `document`, `requestAnimationFrame`, `cancelAnimationFrame`, `MessageChannel`, `performance`, `Blob`, `FileReader`, `URL`, `MSApp`, `__REACT_DEVTOOLS_GLOBAL_HOOK__` | `undefined` (as in the oracle's bare `node:vm` context) |

Without `document`, React sees a non-DOM environment and module 3's entry tail throws
`Cannot read properties of undefined (reading 'getElementById')` **after** every class, singleton and `Qn()`
exist; the adapter catches that (it is expected). The wrapper is sloppy-mode on purpose (webpack's module 37, the
global helper, uses sloppy `this`; module 36 in 20260531); module 3 itself is strict.

**XML.** `Qn()` parses 13 graphml map graphs with `new DOMParser().parseFromString(x, "text/xml")`, then only
`getElementsByTagName("node"|"edge")`, `.length`, `[i]` and `getAttribute(name)` (null when absent). Workers have
no `DOMParser`, so `XmlLiteParser` implements that slice (XML 1.0 subset: declaration, PIs, comments, CDATA,
DOCTYPE without internal subset, both quote styles, predefined entities, character references, attribute-value
whitespace and line-end normalisation). `tests/fuse-xml-lite.test.ts` captures the 13 documents from the
bundle and proves every element and attribute equals jsdom's DOMParser. Difference: malformed XML throws
`XmlLiteError` instead of producing a `<parsererror>` document (the inputs are fixed by the sha256 pin).

## 4. Minified names the adapter depends on

All in `scope.ts` (plus the anchor in `bundle.ts`), valid for the pinned 20260913 bundle. The build renamed nearly
every short name of 20260531 and reuses some old names for other things (`se`, the old checksum function, is now the
`SimpleChecksum$` class; an option's `Gc` used to apply a value and now reads one back), so a name from an older
note must never be reused without checking it. Symbol map: docs/re/fuse-pipeline.md §2/§12, docs/re/fuse-patches.md.

| Identifier (20260913) | 20260531 | Scala class / meaning | Used for |
|---|---|---|---|
| `Qn()` → `Jn` | `Jn()` → `Kn` | `aosrando.AoSRandoInterface$` | `Hv` (version), `pD`, `nD`, `fD` (logic data) |
| `Ee()` → `Ae` | `Ae()` → `he` | `aosrando.gui.InterfaceOptions$` | `Do`: the 41 options (`Nb` key, `Fc` value→index, `$b` default, `Ec` index→value, `Dc` apply, `Gc` index read from a `RandoOptions`, e.g. a preset) |
| `jt()` → `Tt` | `Tt()` → `_t` | `aosrando.OptionPresets$` | `yc` default `RandoOptions`, `sz` presets (`y()` name, `D()` settings) |
| `YS` | `IS` | `aosrando.RandoOptions` | constructor, 42 fields (`Ga` = seed + 41 options, order in `RANDO_OPTIONS_FIELDS`; `consumstat` is `Ea`, right after `weaponstat` `Ja`) |
| `Zt`, `ne` | `Qt`, `Zt` | `aosrando.Randomizer`, `Randomizer.randomize` | generation |
| `Pt`/`Rt` | `Rt`/`jt` | `aosrando.PatchLoadJS$` | `CF`: built-in relink objects (created lazily at the call, as in the click handler) |
| `Ps()` → `Rs`, `Id` | `vs()` → `gs`, `md` | `aosrando.util.RebaseConfig$`, `ShiftRebaseConfig` | `Wz`: default identity rebase |
| `Pd`, `Bb` | `vd`, `sb` | `aosrando.util.RelinkRebaseConfig`, `armthumb.elf32.ReplaceLink$$anon$1` | relink rebase wrapper |
| `Ce()` → `se`, `ue` | `ue()` → `ae`, `se` | `aosrando.SimpleChecksum$`, checksum function | input checksum |
| `mt`, `$t` | `vt`, `mt` | `aosrando.IPSFile` parse, `IPSFile.applyTo` | IPS before/after |
| `En` | `An` | Scala `Array[Byte]` (`.b` = Int8Array) | byte arrays in and out |
| `HK`, `NK()` → `LK` | `AK`, `hK()` → `fK` | `scala.Some`, `scala.None$` | converter `$A` results |
| `QF`, `ZF()`, `b_`, `$E`, `xE()`, `E2`, `D2`, `y_` | `WF`, `LF()`, `u_`, `BE`, `wE()`, `V1`, `M1`, `C_` | Scala.js exception plumbing, `String.format`, `java.lang.RuntimeException` | the converter's "Converter cannot find address %X" RuntimeException, built exactly like `QC` |

## 5. Fuse updates

### 5.1 How an update is detected

1. **sha256 pin.** `createFuseEngine` refuses any text whose sha256 is not `FUSE_BUNDLE_SHA256`
   (`BUNDLE_MISMATCH`). A stub is recognised first (`NOT_INCLUDED`).
2. **Version.** `Qn().Hv` must be `FUSE_VERSION` (`20260913`).
3. **Class and function checks.** `bindFuseScope` reads `$classData.name` from the prototype behind every class in
   section 4 (prototypes, so no lazy singleton is created early), checks that each lazy accessor (`Qn`, `Ee`, `jt`,
   `Ce`, `Ps`, `NK`) constructs the expected class, and checks the module-scope functions it calls (`ne`, `$t`,
   `ue`, `b_`) by arity and a fragment of their body (class checks cannot catch a function name that now means
   something else). A renamed identifier fails with `BUNDLE_INIT` listing every mismatch.

### 5.2 Update procedure

This is the procedure the 20260531 → 20260913 update (2026-10-24) actually needed, in order. Line numbers
("pretty NNNN") always refer to `research/pretty/fuse.js` of the bundle being described, so they change with every
update. Heavy steps (marked with a time) take a machine slot (`tools/lib/slots.mjs`), and anything over about 20
minutes is asked for first (docs/TESTING.md).

1. **Decide and record.** The site owner decides whether the new build replaces the old one (this time: replace,
   one bundle only; old links get the version notice) and records the author's permission or notice for the new
   build in `vendor/PERMISSIONS.json` (fuse-engine: `description` with the new sha256, `source`, `evidence`).
   `tools/release/scan-dist.mjs` reads the expected sha256 from that description, so the
   description must name exactly one 64-hex value.
2. **Download and identify.** Save the page's `aosrando-opt-bundle.js` and `index.html` unmodified into an empty
   scratch folder. Check: the sha256; the page version (the only `this.XX="NNNNNNNN"` assignment, `this.Hv` in
   20260913); that the anchor of section 2 occurs exactly once; that the file is UTF-8 with LF line ends.
3. **Impact analysis, read-only.** Before any remap, drive the new page's real UI in jsdom, which needs no minified
   names (`tools/re/fuse-headless.js` engine `ui` with `bundlePath`, and the UI harness's control reads): dump every
   option, value, default, view and preset and diff them with the old dump; generate the same requests with both
   bundles and diff ROM and spoiler (ROMs in memory only, compared with `Buffer.equals`); split both bundles into
   modules (`tools/split-webpack.js`) and diff them by content; diff module 3 with short identifiers normalised away
   (see step 5) to find the real code changes. This time: one new option (`consumstat`), every preset gains its
   default, the same placement and spoiler, the ROM differs by the always-on Disc Armor fix and by the longer
   `engine_pickup_reserve` object (Fuse's allocator at `0x0870F000` grows, later objects move), and the new
   built-in object `consumable_status` is webpack module 17, so every module from 17 on is one higher.
4. **research/.** Move the old copies to `research/fuse-<old version>/` and put the new bundle and page into
   `research/fuse/`. The old files can be hard links shared with check snapshots: remove the old names first, then
   write new files, so the snapshots keep the old bytes. Regenerate the derived copies:
   * `node tools/split-webpack.js research/fuse/aosrando-opt-bundle.js research/fuse-modules` (38 modules m00-m37);
   * `node tools/extract-data-modules.js research/fuse-modules research/fuse-data` after updating its module map and
     loop bound when modules moved (now m24-m31: address lists, changelog, FAQ, credits, Option Info, logic
     definitions; the `.o` objects are m17-m23);
   * `research/pretty/fuse.js` with js-beautify (`tools/node_modules`, `{ indent_size: 2 }`, read and written as
     UTF-8); the same call rebuilds the old pretty copy byte for byte from the old bundle, which proves the method.
5. **Name map.** Normalise both pretty files (every identifier of at most 3 characters replaced by one placeholder)
   and diff them line by line: about 99.5 % of the lines align. On aligned lines of module 3, a module-scope
   definition (`function X(` / `var X` at the top level) maps to the name defined on its aligned line, and a
   property name (`.Ev`) maps to the property at the same token position; the same alignment maps every old line
   number to its new one. Check each mapped name at runtime before using it (its `$classData.name`, an accessor's
   class, a function's arity and body). Traps seen this time: reused names with a new meaning (`se`, `Gc`, `K(S)`
   in the harness's text modules), React modules re-minified with different local names, and a `RandoOptions`
   field inserted in the middle (every later field name moved). No project tool does this yet: the 2026-10-24
   alignment was a short scratch script (normalise, `diff`, pair tokens).
6. **Relink data.** `tools/extract-fuse-relink-data.mjs`: the pinned sha256, the two list modules (24/25 now,
   23/24 before), the binding regex (`v=e(24),m=e(25)`) and the GameConfig check (`Qn().lD` / `Qn().jD`, the 4th
   and 5th arguments of `new Ik(...)`). Run it, then `--check`. This time both lists and the GameConfig constants
   were unchanged; only the sha256 and the module numbers in `vendor/fuse/relink-data/*` changed.
7. **Oracles (`tools/re/`).** Remap every minified name with the map of step 5:
   * `fuse-headless.js`: the version regex, `IS_FIELDS` (seed + one field per option, in constructor order), every
     `TRACE_TABLE` row (confirmed by its class and method name), `FUNC_TRACE` (new top-level stages, e.g. the Disc
     Armor fix `ta`), the direct engine, the Throwable message field (its direct engine refuses a bundle whose
     names differ with `BUNDLE`; engine `ui` runs any bundle);
   * `fuse-ui-harness.js`: the bindings, the option-count check, a per-option entry for each new option (changelog
     update, Option Info section or none, our own summary marked as inferred), the edge-case URLs (one with the new
     `v`), the docs-model texts (module numbers, built-in objects, field count);
   * `relink-oracle.js`, `fuse-relink-probe.js`, `combo-oracle.js`, `fuse-rom-writes.js` (its label prefix stays
     `Zt#` so label consumers keep one format), `fuse-logic-dump.js`, `fuse-logic-run.js`, `golden-run.js`
     (comments; keep the seed 20260531 in `DEFAULT_SEEDS`: it is a seed, not the version, and the golden test
     names carry it), `golden-synth-world.js`;
   * the other tools that read names or old values: `tools/re/fuse-rom-usage-build.js` (method names in its label
     regexes, statement numbers after an inserted stage), `tools/re/fuse-static-addrs.js`,
     `tools/speedup/suite-bench-fuse-eval.cjs`, `tools/verify/code-verifier/*` (throwaway checks).
   Verify: engine `direct` == engine `ui` byte for byte on a set of requests (defaults, the new option's values,
   presets with enemy rando, an old-version link, IPS before/after); `node tools/re/fuse-ui-harness.js verify`
   (81 checks now); trace mode with 0 problems; the oracle cache serves the new bundle (its key hashes the bundle);
   a short `golden-run.js` smoke run into a scratch `--out`/`--work`, then `--verify` on it.
8. **Settings model.** `node tools/re/fuse-ui-harness.js docs-json` → `docs/re/fuse-settings.json`, then `verify`.
   Update the option count in `tools/gen-schemas.mjs`, regenerate `src/core/fuse/schema.generated.ts` (`--check`
   must say up to date), write `src/core/fuse/help.ts` texts for new options in our own words (the 7-word copy check
   in `tests/core-originals.test.ts` and `tests/ui.test.ts` compares with `research/fuse-data`), and review
   `src/core/compat.ts` and the combined presets (`src/core/presets.ts`; they inherit Fuse's preset values, so a new
   option at its default needs no entry). `src/core/fuse/share.ts` takes the key order and the `v` check from the
   schema. The schema's `FUSE_VERSION` (`src/core`, from `fuse-settings.json`) and the engine's (`bundle.ts`, step 9)
   must be equal; `tests/core.test.ts` and `tests/fuse-engine.test.ts` pin it.
9. **Adapter.** Replace `vendor/fuse/aosrando-opt-bundle.js` with the new file (byte-identical, `cmp`), set
   `FUSE_BUNDLE_SHA256` and `FUSE_VERSION` in `bundle.ts`, remap `scope.ts` (classes, accessors, fields, function
   checks, `RANDO_OPTIONS_FIELDS`), `index.ts` (option-method names, counts, line references), `errors.ts` (the
   Throwable message field) and the comments that cite names (`checksum.ts`, `worker-client.ts`, `xml-lite.ts`,
   `relink/*.ts`). `node-code-cache.ts` needs no change (it caches only the text whose sha256 is the pin).
   `allowUnknownBundle: true` helps while remapping (each result then carries a development warning), but it is no
   way to run the suite: that warning breaks every `warnings: []` expectation. Verify: the adapter against
   `fuse-headless.js` engine `ui` byte for byte (presets picked in the page's dropdown, custom options, the new
   option's values, IPS before/after and a malformed file, relink with a `.tar`), then `tests/fuse-engine.test.ts`
   and `tests/fuse-v8-cache.test.ts`.
10. **vendor/ notes.** `vendor/README.md` (the Fuse rows) and the relink-data component's description in
    `vendor/PERMISSIONS.json` (module numbers).
11. **Tests.** Replace version literals that mean "the Fuse this site runs" with `FUSE_VERSION` (core or engine);
    keep the test links that carry an old `v` on purpose (they test the version notice); update option counts, the
    minified names in tests that drive the bundle directly (`tests/fuse-relink-rebase.test.ts`,
    `tests/relink-uploads.test.ts`), the built-in object file names when modules moved (`tests/relink.test.ts`,
    `tests/relink-units.test.ts`) and Fuse-dependent pins that do not come from the goldens (the always-written
    ranges in `tests/fuse-relink-rebase.test.ts`: regenerate them by running the test, never by guessing). Give a new
    option a crafted link in the `EDGE_URLS` of `tests/core-originals.test.ts` (as in the harness). Run each changed
    file alone. Tests that read `docs/re/golden/*` or `docs/re/fuse-rom-usage.json` fail until step 14.
12. **UI text and credits.** The Fuse link and version wording in `src/app/credits.ts`, `FuseCard.tsx`,
    `ShareCard.tsx`, the spoiler's credits (`src/core/pipeline.ts`), `public/CREDITS.txt` and the README credits
    (this time: the site uses the beta, so they link `https://aosrando.surge.sh/beta/`).
13. **Docs.** This file (sections 1-5, 7, 9-12), docs/ARCHITECTURE.md, docs/SHARE-LINKS.md, docs/UI.md,
    docs/RELINK.md and docs/re/* (version, counts, module numbers, minified names, line numbers via the map of
    step 5; `docs/re/fuse-settings.md` §7.4 holds the preset link vectors `tests/core.test.ts` compares with).
14. **Goldens.** Fix `tools/re/fuse-rom-usage-build.js` first, then (about 40 min, ask first):
    `node tools/lib/slots.mjs --pool cpu --weight 1 --label golden-run -- node tools/re/golden-run.js --rom <ROM>
    --out docs/re/golden --all-presets --seeds 20 --option-seeds 3 --work <scratch folder outside the project>
    --update-rom-usage`, then `golden-run.js --verify`. That rewrites `docs/re/golden/*` and
    `docs/re/fuse-rom-usage.json`; afterwards regenerate `docs/re/diamond/taken-hooks.json` from that file with
    `node tools/re/diamond/hook-registry.mjs` (until then it lacks the sites the new bundle writes, this time the
    Disc Armor hook `0x080B20B0`-`0x080B20B7` and consumstat's `0x0804B82C`-`0x0804B833`), then run
    `npm run ds:alloc` and review the DiamondSoul layout against the new Fuse writes
    (`tests/diamond-templates.test.ts`, the conflict check in `taken-hooks.json`).
15. **Inventory and checks.** Test names that carry a version, a count, a minified name or a module file name
    change, and a new option value shifts the per-configuration names of `tests/fuse.test.ts` (they come from the
    golden option list): `npm run check:full`, then `node tools/check/inventory.mjs write --report <its vitest JSON>` and review
    the diff, then `check:full` again until its G1 line says ok; the emulator matrices (`check:matrix -- --tier
    full`, every DiamondSoul ROM is a cache miss after an update); before a release `check:reference`, `npm run
    build:public` and `scan-dist.mjs`.
16. **Link version (`dv`).** A Fuse-only update needs no `dv` bump (src/core/version.ts: `dv` covers the layers
    we own); the `v` notice covers old links. Bump it only when our own output for the same settings changes too.

## 6. Fresh instance per generation

Scala.js singletons, the global identity-hash counter `Z` (`Q` in 20260531) and the `Qn()` data are per bundle
instance (docs/re/fuse-pipeline.md §13). Every generation therefore runs on an instance that has never generated
before. Before its generation an instance only ever runs steps the original page also runs before a click
(version read, `ue(Ce(), rom)`, option/preset reads). The worker client goes further: one worker per request.

## 7. Relink hook

```ts
relink?: (rom: Uint8Array, objects: NamedFile[]) => Promise<{
  rom: Uint8Array;                            // relinked image (8, 16 or 32 MiB)
  convert(addr: number): number | undefined;  // ReplaceLink$anon$1.$A semantics
  log: string[];                              // relinker console lines of the Randomize click, they precede Fuse's own
  relinked?: boolean;                         // false: nothing survived loading -> default rebase, input ROM
  warnings?: string[];                        // copied into the result's warnings
  imageEnd?: number | null;                   // end of the placed data (only for the free-space overlap warning)
}>
```

`src/engines/fuse/relink/index.ts` (`relink`) implements exactly this; a `RelinkError` it throws becomes
`RELINK_FAILED` with the click's lines printed before the failure as `spoiler`.

The relinker receives the 8 MiB-normalised ROM and `patches.objects` exactly as given (sorting by file name,
tar expansion and share de-duplication are the relinker's job, as in the original upload handler). `objects` is
treated as ONE upload of the Patches view (docs/RELINK.md section 1, "Uploads"). Its `log` lines precede Fuse's
own in the spoiler (on the page they are printed inside the same click). Lines the page prints when the files are
*added* (a rejected file: "Invalid Object Size: x.o", "Invalid entry size", ...) are not part of that click's
console, so the relinker keeps them out of `log` and reports each one in `warnings`, with the file name.

**Overlap warning.** The relinker appends its symbol lists and data right before Fuse's rebased free space
(`convert(0x08651200)`, docs/RELINK.md "Latent bug"). After randomizing, the adapter compares the output with the
relinked image over `[convert(0x08651200), imageEnd)` and, if Fuse changed anything there, adds one warning that
names the overwritten ranges (runs separated by at most 16 equal bytes are merged) and their size. With
`chaos=Double` the warning is given as soon as `imageEnd > convert(0x08651200)`. The bytes are unchanged: the
overlap is reproduced, as the original produces it.

The original passes `new RelinkRebaseConfig(converter)` (`Pd`, pretty 6957) to the randomizer, where `converter`
is `ReplaceLink$$anon$1` (`Bb`, 17917). `RelinkRebaseConfig` forwards `w(addr)` → `converter.Yc(addr)`,
`wB(addr)` → `converter.$A(addr)` (an `Option`) and `Xn()` → the converter itself, which the built-in object
linker (`_C`) calls `Yc` on. The adapter builds a real `Pd` around an object created from `Bb.prototype` whose
`Yc`/`$A` call our `convert()`:

* `convert` returns a number: `Yc` returns it, `$A` returns `Some(n)`.
* `convert` returns `undefined`: `Yc` throws the same `java.lang.RuntimeException("Converter cannot find
  address %X")` that `QC` builds (verified against `QC` itself), `$A` returns `None`. `MimicLagFix` uses that
  `None` to skip itself (pretty 12494).

**Identity check.** `ShiftRebaseConfig` (the default, `Id`) answers `w(n) = n + 0`, `wB(n) = Some(w(n))`,
`Xn()` = an anon converter with `Yc(n) = n + 0`, `$A = Some`. With `convert = a => a` the wrapper gives the
same answers for every method, and no Fuse code inspects the rebase class (`instanceof Pd|Id|Bb` occurs nowhere;
the randomizer only calls `w`, `wB`, `Xn`). `tests/fuse-relink-rebase.test.ts` proves it: the two rebases answer
identically on sample addresses, and on the real ROM an identity relink produces byte-identical output and the
same spoiler for four configurations (defaults, CopperSoul2026-like, DoubleChaos + DoorRandom +
SoulBossObjectives, obfPickups + soulGuaren + palette + music). It also checks that a converter that drops
`0x08099024` removes exactly MimicLagFix's branch (and changes nothing else but the `ChecksumDisplay` table).

**With the real relinker.** The same test file composes the adapter with the relinker port and compares against
the ORIGINAL UI path (`fuse-headless` engine `ui`: unmodified bundle, real Patches view, real ReplaceLink) on
the user's ROM with the SDK samples `game_uptime.o + sound_hook_t1.tar` (defaults), three sound tars with area +
boss + enemy rando, and `sound_play_rotate.tar + sound_hook_t1.tar` with `chaos=Double` (the DoubleChaos /
appended-data overlap of docs/re/fuse-patches.md §6.6): byte-identical ROMs and identical console logs. With
presets picked in the page's dropdown it also covers a tar whose member size overflows int32 (rejected with
"Invalid entry size"), a rejected object next to a tar (its load line is a warning, not a spoiler line), and
1.68 MiB of appended data that Fuse's own slots overwrite (Normal: exactly the 9 always-written ranges, the last one
`0x0870F000-0x0870F07F` in 20260913 because the Disc Armor fix's helper follows NemesisFix in the allocator; the
warning lists them).

## 8. Warnings and spoiler

Warnings (strings): unknown option keys, unknown option values (with the value Fuse uses instead), rejected IPS
files, the checksum mismatch (prefix `FUSE_CHECKSUM_WARNING_PREFIX`, so the pipeline can drop it for
`qol-then-fuse`), the relinker's notes (rejected relink files, dropped uploads), the relink / free-space overlap
(section 7), and the development warning of `allowUnknownBundle`.

## 9. Performance (this machine: 4 logical CPUs shared with other jobs; Node 22)

Measured with the 20260531 bundle; not measured again with 20260913 (its generation runs the same stages plus the
Disc Armor fix and, with `consumstat=Random`, the consumable rando).

| Step | Time |
|---|---|
| sha256 of the 1.9 MB text (WebCrypto) | ~10 ms |
| Compile + evaluate one bundle instance (webpack, Scala.js init, `Qn()` with XmlLiteParser) | 250-330 ms (first one ~400 ms); 2026-10-20 under load: ~400 ms, ~260 ms with the Node code cache (below) |
| Randomize, default options | 0.35-0.5 s |
| Randomize with `music` ≠ Vanilla (MusicPitchRando throws and catches many exceptions) | 1.2-1.5 s |
| Golden sample in vitest (60 preset runs + 107 option runs + extras; 106 option runs with 20260531) | ~2.5 min |

Two engine details exist only for speed and do not change outputs (the golden tests prove the bytes):

* **Per-instance compilation.** Each instance compiles its own wrapper (`new Function` on the text plus a
  unique trailing comment). Reusing one compiled wrapper shares the inner functions' inline-cache feedback
  between instances; since each instance defines its own Scala.js classes, the caches turned megamorphic and the
  music randomizer slowed from 1.4 s to 4.5 s over six runs. With per-instance compilation it stays flat. V8's
  eval cache keeps recent wrappers for a while; in a 60-run Node loop the heap plateaued at ~200 MB.
* **V8 code cache in Node (tests and ROM-build scripts only).** The compiler is pluggable
  (`setFuseCompiler` in `bundle.ts`; the app never calls it, so the browser and its worker always use
  `new Function`). `src/engines/fuse/node-code-cache.ts`, installed for every vitest file by
  `tests/setup/fuse-v8-cache.ts`, still compiles each instance on its own (a new `vm.Script` per instance, unique
  fixed-width trailing comment, so no compiled function or feedback is shared), but hands V8 a code cache of the
  pinned bundle made after the first instance's evaluation. Measured 2026-10-20 (Node 22.23, machine shared, 12 runs
  per mode): one instance 390-490 ms → 225-335 ms (median ~400 → ~260 ms); the six-run music check stayed flat
  in both modes (`music=RandomHV` randomize 2.05-2.72 s with `new Function`, 2.19-2.80 s with the cache, no creep
  over 15 runs; this machine is slower today than when the 1.2-1.5 s above was taken); every output byte and
  spoiler line identical (96 comparisons). The cache lives outside the project in
  `%LOCALAPPDATA%\aos-diamondsoul-cache\fuse-v8\` (Linux: `~/.cache/aos-diamondsoul-cache/fuse-v8/`; or `$AOS_CACHE_DIR/fuse-v8`), ~2 MiB per Node version, at most 4
  files; each file carries the sha256 of its payload and a file that fails it is deleted and ignored, never given
  to V8; V8 itself rejects a cache from another version or flag set, and the code then compiles normally. Delete
  the folder to clear it. `AOS_FUSE_V8_CACHE=off` (or `AOS_CACHE=off`, `AOS_REFERENCE=1`) restores the
  `new Function` path; `=refresh` rebuilds the file. `tests/fuse-v8-cache.test.ts` checks that the cache is
  accepted after the first instance, that a corrupt file is never used and that a cached instance answers like a
  `new Function` one. A Fuse update needs no cache change: only the text whose sha256 is the pin is cached.
* **`Error.stackTraceLimit`.** If the host raised it above 10, it is set to 10 for the synchronous randomizer call
  and restored afterwards (browsers and the oracle's vm realm use 10; at 100 the music randomizer took 5.2 s
  instead of 1.9 s). Fuse never reads stack traces: none of the 918 golden logs of 20260531 contains one.

The browser worker adds worker start-up and the bundle fetch (HTTP-cached after the first run) to one instance
evaluation per generation. Measured in the desktop app's Chromium with 20260531 (dev server, machine under load from
a parallel test run): defaults 2.0 s, CopperSoul2026 1.4 s, `music=RandomHV` 5.6 s per worker generation.

## 10. Browser engine and worker protocol

`createFuseWorkerEngine()` returns a `FuseEngine` plus `probe()`:

* `version` / `bundleSha256`: the pinned constants (the worker refuses any other bundle), updated from the worker's
  reply after each call.
* `checksum(rom)`: synchronous TypeScript SimpleChecksum (`checksum.ts`), proven equal to Fuse's `ue()` in
  `tests/fuse-engine.test.ts` and `tests/fuse.test.ts`.
* `generate(req)`: copies all byte arrays (the caller's buffers are never detached), starts
  `new Worker(new URL('./fuse.worker.ts', import.meta.url), { type: 'module' })`, posts the request with the
  copies' ArrayBuffers in the transfer list, and terminates the worker after the reply.
* `probe()`: a worker that only loads and verifies the bundle (`NOT_INCLUDED` in a public build).

Messages (`protocol.ts`): `{type:'probe'|'generate', id, request?}` → `{type:'probe', id, version, bundleSha256}`,
`{type:'result', id, result, version, bundleSha256}` (the output ROM buffer is transferred) or
`{type:'error', id, error: {code, message, fuseClass?, spoiler?, stack?}}`, rethrown on the main thread as
`FuseEngineError` with the same code and Fuse message.

The worker gets the bundle with `fetch()` of `import bundleUrl from '@vendor/fuse/aosrando-opt-bundle.js?url'`.
`vite build` emits the bundle as an unchanged asset (same sha256) next to the worker chunk; `vite` dev serves
it unchanged as well (it logs a harmless "Failed to load source map" warning because the original `.map` file is
not vendored). The relinker is a separate lazy chunk (`import('./relink/index')`, with Fuse's site lists from
`vendor/fuse/relink-data`) loaded only for relink requests; its `relink` has the signature of section 7. In a public
build without the fuse-relink-data permission the site lists are a stub and relinking fails with "Relink data
(vendor/fuse/relink-data) is not included in this build"; without the fuse-engine permission the bundle stub fails
first with `NOT_INCLUDED`.

When the relinker's data (`imageEnd`, optional field of the relink result) reaches into Fuse's rebased free space
and Fuse overwrites part of it (or `chaos=Double` is on), the adapter adds a warning about the original's overlap
(section 7, docs/RELINK.md "Latent bug"). The bytes are unchanged: the overlap is reproduced, as the original
produces it.

The adapter needs `new Function`; a Content-Security-Policy for the site must allow `'unsafe-eval'` for the worker.

**Manual browser check:** `AOS_ROM=<dump> npx vite`, open `/src/engines/fuse/dev/worker-check.html`
(`?seed=N&opts={"area":"AreaRandom"}`). It prints the worker result's SHA-1 and the main-thread result with the
browser's native `DOMParser`; compare with `docs/re/golden` (defaults, seed 0, in `fuse-options.json`).
`&relink=game_uptime.o,sound_hook_t1.tar` adds SDK relink objects (fetched from `research/sdk` by the dev server).

Verified this way on 2026-10-18 with the 20260531 bundle: defaults seed 0, CopperSoul2026 seed 4242 and
`music=RandomHV` seed 12345 reproduced the golden SHA-1s in the worker, the main-thread run with the browser's
native `DOMParser` gave the same bytes and spoiler, the caller's ROM buffer stayed intact, and the relink sample
above gave the same bytes in the worker, on the main thread and in Node. Not yet repeated with 20260913 (its outputs
differ from the 20260531 SHA-1s, docs/re/fuse-patches.md section 11).

## 11. Public build

`PUBLIC_BUILD=1` maps `@vendor/fuse` to `vendor-stub/fuse` unless the fuse-engine component has a recorded permission in
`vendor/PERMISSIONS.json` (and `@vendor/fuse/relink-data` likewise for fuse-relink-data; docs/PUBLIC-RELEASE.md).
`vendor-stub/fuse/aosrando-opt-bundle.js` contains only the
marker `aos-vendor-stub:fuse` and a `throw`; Vite inlines it as a data URL, the worker fetches it, and
`createFuseEngine` fails with code `NOT_INCLUDED` and the message
"Fuse engine not included in this build (see docs/PUBLIC-RELEASE.md)".

## 12. Tests

| File | ROM | What |
|---|---|---|
| `tests/fuse.test.ts` | yes | golden SHA-1 + spoiler for every preset × 2 seeds and every option config × 1 seed (`FUSE_FULL=1`: all 600 + 321 once the goldens are regenerated for 20260913); checksum; seed edge cases; warnings; IPS before/after (plain, RLE, EOF resize up/down, record past the end, malformed files) equal to the `direct` oracle |
| `tests/fuse-relink-rebase.test.ts` | partly | wrapper vs ShiftRebaseConfig and `QC`; identity relink = plain output; MimicLagFix `None` path; `relinked: false`; adapter + relinker port = original UI relink path (3 SDK sets, plus overflowing tar size fields, a rejected object, and 1.68 MiB of appended data with Normal and CopperSoul2026: ROM, spoiler, load lines as warnings, overlap warning) |
| `tests/fuse-engine.test.ts` | no | sha256 pin, stub, mismatch, injected hasher, plain SHA-256 fallback, checksum = `ue()` = oracle, options/presets = `docs/re/fuse-settings.json`, a changed function body rejected with `BUNDLE_INIT`, synthetic-ROM failure identical to the oracle, request validation, worker client with a fake Worker |
| `tests/fuse-xml-lite.test.ts` | no | parser rules vs jsdom, the 13 bundle graphml documents vs jsdom |

```
AOS_ROM="<your dump>" npx vitest run tests/fuse.test.ts tests/fuse-relink-rebase.test.ts tests/fuse-engine.test.ts tests/fuse-xml-lite.test.ts
FUSE_FULL=1 AOS_ROM="<your dump>" npx vitest run tests/fuse.test.ts
```

## 13. Known deviations and notes

* `XmlLiteParser` throws on malformed XML where a browser returns a `<parsererror>` document. Irrelevant for the
  pinned bundle (its 13 documents are proven identical to jsdom's result) and documented in `xml-lite.ts`.
* Relink load errors (a rejected `.o` or `.tar`) are printed by the original page when the file is added, not in
  the click's console. The spoiler leaves them out like the page; they are reported as warnings with the file
  name. Files added in several uploads: see docs/RELINK.md section 1 ("Uploads") for what a caller must do.
* Rejected IPS files are reported as warnings (the page only logs `null` to the console when the file is added).
* `bundle.ts` contains the 50-character accessor anchor, a fragment of the minified bundle; it is a search pattern
  needed for the injection, the bundle itself stays in `vendor/`.
* The adapter evaluates code with `new Function`; a site CSP must allow `'unsafe-eval'` (section 10).
