# integration

## Summary
All 14 DiamondSoul mods and the boss gym now work together. Every mod passed the emulator smoke tests, alone and all switched on at once. Nobody has play-tested them yet.

**Fixes made during integration**
- **Hook-off mask:** the core now reads the gym's mask at 0x0203F024 (CORE_HOOKOFF), so the gym's B button and the mailbox `toggle` really switch the other hooks off. The speed wrapper honours it too.
- **Spiral DVD Chaos after a pause:** the pause menu (like soul-get boxes and long intros) starts a new core epoch. The DVD module used to drop its entries on every new epoch, so after a pause the core turned back to its start direction. It now keeps its direction. Its entries already check themselves: a new fight passes the intro state, and an entry is freed when its slot no longer holds the core.
- **Templates:** all rebuilt with armips; `--check` is clean.
- **Balore:** marked implemented.
- **Status file:** every row in test-status.json now agrees with the engine (all implemented, status emulator-smoke). The chaosDvd and gym notes record the integration fixes.
- **Registry additions** (all appended, so old links still read):
  - parameters: chaosDvd `start` (test), roomEffects `stopAtKill` (test), weaponPerKill `own` and `excludeOp`;
  - a Chaos core choice for the gym's auto-teleport;
  - wording updates for several mods;
  - new credits: fusecv for the speed tag style, Xanthus for the weapon-swap moment.
- **Credits:** a credit tied to a code module is named only when that module is actually written. So Xanthus is no longer credited for a challenge whose arena effect is off, or in a public build.
- **Template build:** a fixture build with only `--out-dir` no longer overwrites `vendor/diamond/availability.json`. The templates test also passes its own vendor folders.
- **Vendor permissions:** added Xanthus's component `diamond-xanthus-room-effects` (alias `@vendor/diamond`) to vendor/PERMISSIONS.json. Its private paths: vendor/diamond, the room-effects assembly, aos-symbols.json and the room_modifiers prototypes. It is also added to `dist/**`.
- **App:** the Generate card drops the old "not included yet" notice, shows a DiamondSoul summary row and passes `diamondTest`; the Share card reads links with `allowDiamondTest`. The footer now credits Jupiter and Xanthus.
- **Link version:** raised to dv=2. An old dv=1 link without DiamondSoul settings still gives the same ROM and gets no warning.
- **Allocation check:** ds-alloc-check.mjs now also checks that layout.json stays inside the design map. taken-hooks.json gained a "diamondSoul" section generated from layout.json (new tools/re/diamond/ds-taken.mjs, also called by hook-registry.mjs).
- **Emulator helpers:** the mailbox numbers are final (1-9) and `chaosCore` and the `stage` loadout tier were added. gym-matrix.mjs gained a `--fight-chunk` option and a sample callback.
- **Shared tests updated:**
  - stand-in mods for the "not implemented" checks;
  - no whole-ROM `toEqual`, which used to run vitest out of memory;
  - the golden test now uses "every mod off, every parameter changed";
  - the new registry parameters and credits.

**Conflicts checked** (static part of the new test file):
- one frame-hook index per module, which is also the call order: 0 gym, 1 room effects, 2 swarms, 3 Double Headhunter, 4 Julius, 5 DVD, 6 weapon, 8 snake (7 is the speed wrapper's mask bit);
- one owner per vanilla site and per trampoline;
- every RAM address in every template lies in its own block, the core blocks, its own spawn record (uids 0x3D, 0x3E, 0x3F) or a documented gym field.

**New tools and tests**
- tests/diamond-all.test.ts: every mod on (and a test build adding the gym, the Double Chaos snake block and wild speed rolls with arrow glyphs) on six baselines:
  - CopperSoul 2026 + QoL CopperSoul, both orders;
  - IronSoul;
  - Fuse Area (boss shuffle and area rando);
  - Fuse AreaExpert (Double Chaos);
  - CopperSoul 2026 with the palette mod.

  It checks that every mod is applied (header bits) and every hook is installed. Only DiamondSoul ranges change, and no byte Fuse, the QoL or the palette wrote, apart from the declared overwrites. Writes of different owners never overlap, output is deterministic, and the markers are recomputed. With DiamondSoul off, on with no mod, or on with every mod off, the ROM stays byte-identical.
- Emulator scripts in tools/emu/scripts: diamond-all-lib, diamond-all-roms and diamond-all-smoke.
- package.json: `ds:*` and `emu:*` scripts.

**Docs**
- **README:** a DiamondSoul section; credits for Jupiter, Xanthus, fusecv, dacoyaqi, LagoLunatic and the community.
- **docs/DIAMONDSOUL.md:** a test-status table; per mod its status, how it works and a numbered "Test it yourself" procedure (generated from the registry, so the parameter-sync test holds); a new "All mods at once" section; gym, links and verification updated.
- **ARCHITECTURE, SHARE-LINKS, UI, PALETTES, PUBLIC-RELEASE, vendor and vendor-stub READMEs:** updated.
- **EMULATOR-TESTS:** the gym section and a results section 9b.
- **DIAMONDSOUL-DESIGN:** a status line, the section 9 items answered, and a new section 11 with the differences from the design.
- **aos-kb.md and test-strategy.md:** facts verified in the emulator, and a note that the harness exists.

## Emulator
Everything ran in the headless runner `.tools/mgba/0.10.5/bin/aos-runner.exe` (mGBA 0.10.5, HLE BIOS, windowsHide). No window opened. All ROMs, screenshots and reports are in `scratchpad/integ/`.

**1. Every mod at once: 84 of 84 fights passed, 42 of 42 probes passed, no watchdog event.**
- **ROMs** (`diamond-all-roms.mjs`): seven test builds, each with every list item, Double Headhunter, an arena effect for every boss, swarms for Creaking Skull and Manticore, the gym with god mode, the Double Chaos snake block and wild speed rolls with arrow glyphs. Baselines:
  - the clean ROM;
  - CopperSoul2026 + QoL, seed 424242;
  - the same with QoL first, seed 777;
  - IronSoul + QoL, seed 31337;
  - Fuse Area, seed 4242;
  - Fuse AreaExpert, seed 4242 (Double Chaos);
  - CopperSoul2026 + QoL with the palette mod.
- **Each fight** (`diamond-all-smoke.mjs`): all 12 gym targets per ROM. Teleport with the stage loadout, walk through the boss door (for Balore, walk on until his cutscene starts), then 1800 fight frames with Soma's HP held at 9999.
- **Every 150 frames:** the DiamondSoul magic and canary were intact, the core was running, and all installed hooks (mask 0x017F) were called in the same frame.
- **Probes after the fights:**
  - a weapon grant via mailbox fakeKill;
  - the hook-off toggle: hook mask 0x0001 while off, the speed counters frozen, 0x017F again after;
  - the Headhunter copy alive (for example 1113 + 779 HP);
  - at 480 HP the Julius twin appeared;
  - the DVD core kept its direction through a 200-frame pause while the epoch was bumped;
  - at 450 core HP the desperation snake spawned, on Double Chaos too, through the test build's reserved block.
- **Peaks:** at most 27 of 46 room slots and 77 of 135 particles (AreaExpert).
- **Room effects ran in every fight:** 682-1807 frames of wind or bounce out of 1800. Swarms reached their cap (3, Legion 2). Speed classes were applied.
- **Screenshots:** arrival, fight, mid-fight and after the probes. Montages: `scratchpad/integ/smoke/all-<rom>-montage.png`; the AreaExpert one shows two Headhunters and the moving Chaos core.

**2. gym-chord.mjs on the all-mods vanilla ROM:** every check passed. B now really switches the hooks (mask 0xFFFE, then 0).

**3. chaosDvd-smoke.mjs and chaosDesperation-smoke.mjs**, rebuilt from chaosDvd-roms.mjs on the integrated templates: 6/6 and 6/6 ROMs passed.

**4. The vitest emulator blocks of every per-mod suite** passed inside the full suite, on the rebuilt templates.

## Tests
- npx tsc -p tsconfig.json --noEmit -> exit 0 (also after the last edits)
- Complete suite, AOS_ROM set (npx vitest run, 1010 s): 37 of 39 files and 861 of 864 tests passed. The 3 failures came from changes made while that run was going:
- 2 in tests/diamond-weaponPerKill.test.ts: its expected parameter list and credits needed the new registry parameters and the Xanthus credit;
- 1 in the emulator block of tests/diamond-all.test.ts: the weapon-grant probe waited only 150 frames, but the grant correctly waits through Legion's forced-input intro, about 450 frames; the probe now waits up to 2400.

Re-run after the fixes: diamond-weaponPerKill, diamond-all, diamond-ui, ui, palette-ui and diamond-framework -> 6 files, 101 of 101 tests passed. The full suite was not run end to end again.
- Highlights of the full run:
- e2e.test.ts 70/70, including the new Xanthus component and the @vendor/diamond alias checks;
- diamond-pipeline 5/5: DiamondSoul off, on with no mod, and on with every mod off but every parameter changed all give the golden ROM, in both orders and with the palette;
- diamond-templates 9/9, with no change to the repository's vendor files;
- diamond-framework 21/21, including the docs/DIAMONDSOUL.md parameter-sync test;
- every per-mod suite passed, emulator blocks included;
- fuse 142, qol 27, relink 100 and all UI suites passed.
- AOS_ROM=... npx vitest run tests/diamond-all.test.ts -> 13/13 (static checks, the 6 real-pipeline baselines, ds-alloc-check, the emulator block)
- node tools/build-diamond.mjs --check -> 'DiamondSoul templates are up to date.' (every module self-check OK; core is 964 B, chaosDvd 532 B)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM> -> 'OK: no conflicts'; the new check reports 'layout.json: 46 ranges checked against this map'
- npx vite build -> ok. PUBLIC_BUILD=1 npx vite build -> ok. `rm_frame` (Xanthus-derived code) appears in dist/ and not in dist-public/, which carries the roomEffects stub.
- npm run build:public -> refuses with exit 1 and lists the 6 components without recorded permission, diamond-xanthus-room-effects included
- Short share-link test: dv=2 is current; a dv=1 link without dso gives no warning; a dv=1 link with dso warns.

## Contract changes
- Core: new CORE_HOOKOFF = 0x24 (u16 at 0x0203F024). In ds_dispatch, hook i is skipped when bit i is set, and a skipped hook stays out of CORE_HOOKMASK. gym.asm and speed.asm now refer to CORE_HOOKOFF. The CORE_EPOCH comment documents that pause and freeze gaps also bump the epoch.
- chaosDvd (dvd.asm): a new core epoch no longer drops the per-core entries. The direction now survives a pause. DR_EPOCH is only recorded.
- src/core/version.ts: DS_LINK_VERSION is now '2'. New export DS_LINK_COMPATIBLE = { '1': ['dso','dsdbg'] }: share.ts gives no version warning to a dv=1 link without those keys. Both are exported from src/core.
- Registry (append-only, so the codec stays compatible):
- new params chaosDvd.start (choices seed, down-right, down-left, up-right, up-left; the fixed directions are test-only), roomEffects.stopAtKill (test-only bool), weaponPerKill.own (bool) and weaponPerKill.excludeOp (auto/on/off);
- the choice chaosCore for gym.autoTarget;
- new credits: fusecv on enemySpeed, Xanthus (weapon-swap idea) on weaponPerKill;
- DsCredit has an optional `module` field (XANTHUS_EFFECTS has module 'roomEffects'); the engine credits it only when that module is written for the mod.
- src/core/diamond/test-status.json: every mod and the gym are implemented with status emulator-smoke. Balore is now implemented: true, configuration only.
- vendor/PERMISSIONS.json: new component diamond-xanthus-room-effects (buildAlias @vendor/diamond). Its private paths: vendor/diamond/**, src-asm/diamond/roomEffects/**, docs/re/diamond/aos-symbols.json and tools/re/diamond/proto/room_modifiers*.asm. It is also added to the dist/** entry.
- Emulator tools:
- tools/emu/run.mjs: DS_MAILBOX_COMMANDS final (1-9, adds refill, bossFlags, warp); DS_BOSSES gains chaosCore (index 11);
- aos-flow.mjs: LOADOUT_TIERS gains 'stage' (4);
- gym-matrix.mjs runGymMatrix: new option 'fight-chunk' and a programmatic opts.sample(emu, rec, ctx) callback; ctx has id, index, enemyId, dir, done and shot().
- tools/build-diamond.mjs: with --out-dir and no --vendor-dir / --stub-dir, the vendor outputs go to <out-dir>/vendor-diamond and <out-dir>/vendor-stub-diamond, never into the repository.
- docs/re/diamond/taken-hooks.json gains a 'diamondSoul' section, generated from layout.json by tools/re/diamond/ds-taken.mjs; hook-registry.mjs writes it too. ds-alloc-check.mjs now also checks layout.json against its design map.
- UI and engines:
- GenerateCard passes diamondTest: DIAMOND_TEST_UI to runGeneration and to expectedOutputName;
- runGeneration's extra type now includes diamondTest;
- ShareCard parses links with allowDiamondTest: DIAMOND_TEST_UI;
- GenerateCard no longer destructures its `dispatch` prop; the prop is kept for App.

## Known gaps
- Nothing is human-tested. All badges say emulator-smoke; only the user sets human-tested. Bots used god mode, held HP and RAM-forced HP, so beatability is unknown.
- After the last fixes only the 6 affected test files were re-run, not the full suite (the full run had passed everything else).
- The other per-mod emulator matrices were not re-run in full on the rebuilt templates: roomEffects-matrix, swarms-smoke, enemySpeed-smoke, weaponPerKill-smoke, juliusTwin-smoke and doubleHeadhunter-smoke. Their vitest emulator blocks passed, and the all-mods smoke covers every mod together. Only the chaos smokes and gym-chord were fully re-run.
- No real boss kills in the all-mods run (the weapon grant came from fakeKill, and bossHp only sets test HP). Graham's real-kill weapon grant is still unverified. Saves, reloads, QoL softcore deaths and soft resets were not exercised.
- No 'CopperSoul 2026 + DiamondSoul (test)' entry was added to COMBINED_PRESETS. The 'DiamondSoul (test)' preset lives in the DiamondSoul card and works on top of any combined preset; combined presets keep the DiamondSoul settings.
- Kept as fixed constants, not exposed as parameters: the swarm director's SW_TUNING and the gym loadout tables.
- Room effects wait their 90-frame warm-up again after any pause of 2 s or more (the boss context rescans on a new epoch). This is documented and harmless.
- Double Balore stays research only (locked parameter). Low gravity was not built.
- Because of the dv=2 bump, a dv=1 link that carries dso= now warns that the ROM may differ. Links without DiamondSoul settings are not flagged.
- Disk C: has about 2.9 GB free. scratchpad/integ uses 175 MB: 7 all-mods test ROMs, 6 chaos ROMs, screenshots and logs. Delete it when it is no longer needed.
