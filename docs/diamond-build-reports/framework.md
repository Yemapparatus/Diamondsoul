# framework

## Summary
Work package F is done: the DiamondSoul framework is in place with all 15 mod slots (the 14 list items plus the DEBUG boss gym). Every mod is still a stub that writes nothing.

What was built:
- **Settings** (src/core/diamond): one table, MOD_REGISTRY, holds each mod's id, link code, list item, title, description, credit, parameters, defaults, code modules, `optionalModules`, gym targets and testOnly/experimental/vendor flags. All defaults follow your decisions: 
  - DVD core moves for the whole fight at 0.5 px/frame and bounces off the screen edges.
  - Desperation snake: 500 HP, one extra snake, sound cue, Double Chaos = note only.
  - Speed roll: mild/wild profiles, bosses included, with a switch to leave them out.
  - Graham +50%.
  - Great Armor, Big Golem and Balore: windy-or-bouncy per seed. Every other boss is selectable; `both` is test-only.
  - Double Headhunter: experimental, both at once, copy at 70%, one orb and one soul.
  - Double Balore: locked, research only.
  - Julius: twin at 500 HP with a 500 HP threshold, refill as the fallback mode.
  - Death: Hard by default, Harder and Hardest selectable.
  - Weapon per kill: by kill number, Fuse's starting-weapon tier, skips weapons under 50% ATK, mirrors into the QoL reset, Julius counts.
- **Presets**: "DiamondSoul (test)" turns on every item except Double Headhunter. There are also dev-only test presets. Every normal preset keeps DiamondSoul off.
- **Test status** lives in src/core/diamond/test-status.json (implemented + untested / emulator-smoke / human-tested). A test checks it against the engine.
- **Link keys**: `ds`, `dso`, `dsdbg` with a versioned binary codec. A plain `ds=1` behaves exactly as before. A production parse ignores `dsdbg` and resets test variants, with a warning.
- **Runtime core** (src-asm/diamond/core/core.asm), assembled with armips:
  - per-frame dispatcher on 0x08043104 (vanilla HPDisplayUpdate first, then a 16-entry hook table, only in game, with a debug kill switch);
  - power-on RAM clear, canary and epoch;
  - the SetInputOverride stamp stub, plus an assembled expect for both vanilla sites;
  - a shared boss context (room scan, gates, armed frames, current boss);
  - call veneers, a private PRNG and `ds_spawn`.
- **Template build** (tools/build-diamond.mjs):
  - assembles each module four times (ROM base, RAM base and own slot moved) and turns the differences into holes;
  - self-checks every template against armips's own bytes and refuses outputs outside the module's slot or sites;
  - copies sources to a short temp dir because of the long-path limit, and cleans up after itself;
  - `--check` passes; without armips it falls back to comparing source hashes.
- **Engine** (src/engines/diamond):
  - pre-checks: DS block empty, frame hook free, expect bytes at each vanilla site when it is written, trampolines equal the clean ROM;
  - fixed allocation map in layout.json, enforced by a writer that refuses anything outside the mod's ranges (mods cannot write the core);
  - one RNG stream per mod (FNV-1a + mulberry32), independent of Fuse;
  - an owner pass (`applyModule`) so Great Armor, Big Golem, Legion and Balore need no code of their own;
  - header, credits, spoiler lines and the written-range list. With nothing to apply it returns the input unchanged.
- **Pipeline**: DiamondSoul runs last and is loaded lazily, so engines.ts needs no change.
  - Errors: `DIAMOND_WITH_RELINK`, `DIAMOND_PRECHECK`.
  - Output name gets `_(ds)` / `-DSTEST`. The spoiler gets a DiamondSoul block and credits.
- **Naming-screen markers**: the verified ChecksumDisplay hash and java.util.Random were ported. They are recomputed over the final ROM only when DiamondSoul actually wrote bytes, so output with DiamondSoul off stays byte-identical. Palette colors are put back to their pre-merge values before hashing, so the palette never changes the markers. Verified on the real ROM:
  - the port reproduces Fuse's own table;
  - palette on and off give the same markers;
  - a different gameplay setting gives different markers.
- **UI**: a new DiamondSoul card with the master switch, preset picker, and per mod its switch, parameters, status badges, credit and boss-gym route. Public builds grey out the Xanthus part.
- **Docs**: docs/DIAMONDSOUL.md covers every mod and parameter (a test keeps it in sync), the gym workflow, links, markers, the allocation map and the mod-author contract.

## Emulator
Nothing was run in an emulator. The headless mGBA harness belongs to work package H, and GUI programs were not allowed. The core assembly (dispatcher, housekeeping, boss context, input stamp, ds_spawn) has only been assembled, checked against its templates and statically verified: the vanilla expect bytes match the clean ROM and the allocation map is clear. No ROM with DiamondSoul code has been booted yet.

What the first emulator session should watch:
- the canary at 0x0203F7F0 and the magic `DSOL` at 0x0203F000 stay intact;
- the tick counter at 0x0203F01C rises only in game;
- the boss-context gates at 0x0203F046 and armed frames at 0x0203F048 change in a boss room;
- the epoch at 0x0203F005 bumps on reload.

No test ROMs or screenshots were written to the scratchpad.

## Tests
- npx tsc -p tsconfig.json --noEmit -> clean
- AOS_ROM=<clean ROM> npx vitest run (full suite) -> 26 files, 664 tests passed, 750 s. This run started before the last engine/codec/card refactors, so the 13 affected files were re-run afterwards: diamond-framework, diamond-templates, diamond-pipeline, diamond-ui, diamond-share, core, pipeline, ui, ui-fixes, ui-dom, palette-share, palette-ui, core-presets -> 165 passed
- tests/diamond-pipeline.test.ts (AOS_ROM): DS off, DS on with no mod, and every unimplemented mod switched on all equal the golden SHA-1, in both orders and with the palette. Stand-in mods change only allocated bytes. Markers equal Fuse's algorithm over the final ROM, are identical with and without the palette, and differ for a different setting. The port reproduces Fuse's table -> pass
- tests/diamond-templates.test.ts: --check up to date; engine instantiation equals the build tool's; a fixture module exercises every hole kind and cross-module BL holes; build-time refusals work; the allocation map collides with none of the 34k Fuse write ranges or 30 QoL variants; ds-alloc-check.mjs --rom OK; core expect bytes equal the clean ROM -> pass
- tests/diamond-framework.test.ts: registry maps all 14 items with the decision defaults; status file agrees with the engine; 500 random link round trips; codec edge cases; RNG equals the sw-roll reference; markers equal combo-oracle; compatibility rules; engine allocation enforcement, pre-checks, header and hook table; owner pass; optional/vendor modules; test builds; pipeline file names and spoiler -> pass
- tests/diamond-share.test.ts: Fuse's real page and the QoL app read a link carrying ds/dso/dsdbg exactly as without them -> pass
- node tools/build-diamond.mjs --check -> 'DiamondSoul templates are up to date.'; --check-hashes -> OK
- npx vite build -> OK. The Xanthus vendor file is only in the lazy engine chunk; the page chunk carries only availability.json
- PUBLIC_BUILD=1 npx vite build -> OK, uses vendor-stub/diamond
- npm run build:public -> refuses (exit 1)

## Contract changes
- vendor/PERMISSIONS.json: add component {"id":"diamond-xanthus-room-effects","description":"DiamondSoul windy/bouncy boss-arena templates (vendor/diamond/roomEffects.json, assembled by tools/build-diamond.mjs from src-asm/diamond/roomEffects/), a port of the room modifiers in Xanthus's 'Castlevania: Aria of Sorrow Reprise' (aos_patches, no licence); until that source exists the file is a code-free placeholder","author":"Xanthus","source":"aos_patches (research/aos_patches-main)","buildAlias":"@vendor/diamond","permissionGranted":false,"permissionRecord":null}. Also add a privatePaths entry {"paths":["vendor/diamond/**","src-asm/diamond/roomEffects/**"],"components":["diamond-xanthus-room-effects"]}, add this component to the dist/** entry, and (design section 6) add docs/re/diamond/aos-symbols.json to privatePaths. Until then a public build already falls back to vendor-stub/diamond, because unclaimed @vendor paths resolve to the stub.
- tests/e2e.test.ts: the 'PERMISSIONS.json names a build alias for every component' assertion lists exactly five component ids; add 'diamond-xanthus-room-effects' once the component is added. Optionally add IMPORTS.diamond = '@vendor/diamond/availability.json' to the per-component alias test.
- src/app/components/GenerateCard.tsx lines 139-146: remove the obsolete notice 'The link asks for the DiamondSoul layer, which this build does not include yet; it will be skipped.' with its 'Turn it off' button. It now appears whenever DiamondSoul is switched on. Optionally add a summary row <dt>DiamondSoul</dt><dd>{diamondSummary(settings.diamond)}</dd> (exported from src/core), and pass diamondTest: import.meta.env.DEV into runGeneration's extras.
- src/app/engines.ts (optional): widen runGeneration's extra type to Pick<GenerateCombinedOptions, 'presetId' | 'identity' | 'diamondTest'>. No engine injection is needed: generateCombined loads src/engines/diamond lazily when a mod is on.
- src/app/components/ShareCard.tsx: call parseShareUrl(text, { allowDiamondTest: DIAMOND_TEST_UI }) (DIAMOND_TEST_UI is exported from src/app/state.ts), so links imported in dev builds keep dsdbg and the test variants.
- src/engines/types.ts interface change (done here; document in docs/ARCHITECTURE.md): DiamondSettings = { enabled; restampMarkers?; mods?: Partial<Record<DsModId, DsModSettings>> }. New types DsModId, DsBoss, DsParamValue, DsModSettings, DiamondContext, DiamondWrite, DiamondResult. DiamondLayer.apply(rom, settings, ctx: DiamondContext) now returns DiamondResult | Bytes; plain Bytes is still accepted so the stand-in layer in tests/pipeline.test.ts compiles unchanged.
- src/core/pipeline.ts (done; document in ARCHITECTURE.md 'Pipeline'): new CombinedErrorCode values DIAMOND_WITH_RELINK and DIAMOND_PRECHECK; GenerateCombinedOptions.diamondTest?; expectedOutputName(s, { diamondTest? }) adds _(ds) / -DSTEST when an implemented mod is on; marker recompute after DiamondSoul; new spoiler lines 'DiamondSoul settings:', the DiamondSoul block, the marker line and DiamondSoul credits.
- Docs owned by others: ARCHITECTURE.md (engine-strategy row, layout tree, Interfaces table for src/engines/diamond/index.ts and src/core/diamond), SHARE-LINKS.md (ds/dso/dsdbg and their binary layout, see docs/DIAMONDSOUL.md 'Links'), UI.md (DiamondCard plus actions setDiamondEnabled, applyDiamondPreset, setDiamondMod, setDiamondParam, setDiamondBossParam, resetDiamondMod, setDiamondRestamp), README.md (short DiamondSoul section; credits Jupiter and Xanthus), PALETTES.md (markers are recomputed when DiamondSoul writes, with palette colors excluded), vendor/README.md and vendor-stub/README.md (diamond/ rows and the @vendor/diamond prefix).
- src/core/presets.ts (optional): a combined preset such as 'CopperSoul 2026 + DiamondSoul (test)' would need applyCombinedPreset to set diamond and presetMatches to compare it; both currently ignore DiamondSoul. The DiamondSoul presets live in src/core/diamond/presets.ts and are applied from the DiamondSoul card.
- src/core/version.ts: bump DS_LINK_VERSION to '2' when the first mod ships (implemented: true).
- tools/re/diamond/ds-alloc-check.mjs: its MAP predates layout.json. layout.json is now authoritative, splits the chaos slot (chaosDvd 0x087B2000/0x800, chaosDesperation 0x087B2800/0x800) and the doubles slot (0x087B6000 / 0x087B6800), and puts the credit text at 0x087B9000/0x100 and the speed strings at 0x087B9100/0x2F00. The script could read src/engines/diamond/layout.json instead; tests/diamond-templates.test.ts already checks layout.json against Fuse and QoL.
- docs/re/diamond/taken-hooks.json: bookkeeping per design 5.5 (0x080009A0 stamp stub, 0x08000B96, 0x080D730A, 0x080A57F4, the four trampoline slots).
- Mod agents: implement src/engines/diamond/mods/<id>.ts plus src-asm/diamond/<module>/ (module.json, OUT_EXPECT_* outputs for every vanilla site written). The shared-module owners (roomEffects, swarms, enemySpeed) implement applyModule. Set implemented:true in the impl and in src/core/diamond/test-status.json together (a test checks they match). Work package H sets status 'emulator-smoke' in test-status.json.

## Known gaps
- All 14 mods and the gym are stubs that write nothing, by design of this work package. The engine only warns 'not implemented yet', and the card shows a 'not implemented yet' badge.
- The core assembly has not run in an emulator: dispatcher, epoch logic, boss-context gates, input stamp and ds_spawn are unexecuted. The design's INFERRED facts (DS RAM 0x0203F000-0x0203F7FF is free, 0x020004D0 != 2) are still unverified. The power-on clear zeroes all 2 KiB of DS RAM whenever the magic is missing.
- The hook convention differs slightly from the design text: hooks get r0 = boss context and r1 = core state, and run only in game (GameState 4, MenuState 1). A module that wants to act during room transitions cannot use the frame hook for it.
- Until GenerateCard is changed (see contract changes), its obsolete 'DiamondSoul not included' notice appears as soon as DiamondSoul is switched on.
- The DiamondSoul card was not checked in a real browser (no GUI allowed). It is covered by server-render and reducer tests only, with no click-through test.
- Marker recompute edge case: a later stage that writes exactly the palette mod's color value over a merged color would be counted as cosmetic. The QoL patch has no such write.
- Markers are recomputed only when DiamondSoul wrote bytes, not for 'anything after Fuse'. Doing it whenever QoL runs after Fuse would break byte-identity with DiamondSoul off. Once DiamondSoul writes, the markers do cover the QoL patch with Fuse first, and IPS 'After' patches.
- Boss-gym door targets, loadouts, the L+R chord and the mailbox belong to the gym mod. Only the registry entry, the gym routes per mod, the RAM slot and hook index 0 exist.
- Without armips, --check verifies only source hashes, not a full rebuild.
- Header flag bit 1 means the marker recompute was requested in the settings, not that it actually happened.
- No combined 'DiamondSoul (test)' preset in COMBINED_PRESETS (presets.ts is not mine); the DiamondSoul presets are in the card's own preset list.
