# fix

## Summary
I reproduced and fixed all 21 findings. With DiamondSoul off the output is still byte-identical to the originals: the off-identity verifier passes 480/480 golden SHA-1 checks and the complete suite passes (888/888).

DS-BYTES-1 (credit text cut off): the in-ROM credit text now has its own 1 KiB slot at 0x087BC000. Before, it was cut at 255 characters. The old 256-byte slot at 0x087B9000 is no longer used. The Xanthus room-effects credit comes first, and the text is never cut: if it does not fit, the engine stops with an error (CREDITS_TOO_LONG). With every mod on, the full text is 716 bytes and every credit is in the ROM. layout.json, ds-alloc-check, the design map and both verifier region maps are updated.

DS-BYTES-2 (header hash): the header hash now covers only what was applied. That is every parameter of an applied mod, plus the module-wide parameters of a shared module's owner when the owner is off (new registry flag `moduleWide`: the "Shared" settings of room effects and swarms, and `enemySpeed.budget`). A test on the real ROM shows the other parameters of an owner that is off change no byte. Parameters of mods that are off, and the gym record in a production run, no longer change the ROM or the naming-screen markers.

DS-BYTES-3 (false warning): DiamondSoul on with no mod switched on is skipped quietly. The spoiler says "on, nothing written (no mod is switched on)". The gym alone in a production run only gives the test-build warning.

DS-BYTES-4 (test values in production): a production run (`ctx.test === false`) now reads the settings like the production link parser. Test-only values go back to normal with a warning, and the output is no longer marked or named as a test build.

DS-BYTES-5 (trampoline check): when the input is not the clean ROM, each trampoline slot is checked against a CRC32 stored in layout.json (`vanillaCrc32`, a checksum, not ROM bytes). ds-alloc-check confirms the CRCs on the clean ROM. The IPS compatibility warning now also covers trampolines.

DS-EMU-1 (weapon attack): weapon ATK is read as one byte, so Burtgang is 50, not 306.

DS-EMU-2 (Second Julius with hooks off): fixed in julius_twin.asm. Julius stays held at 1 HP while the twin stands or is still falling, even with the gym's hooks off. With the hooks off, the twin is removed through its own update (new `jt_twin_pending`). When its death effect ends it is marked gone (`JTR_DYING` = 3), and only then is Julius released. Before the twin comes, B still releases Julius as before.

DS-EMU-3 (speed spoiler counts): the faster/slower counts come from the roll itself, so Graham's forced tier is never counted. With bosses left out the line no longer says "98 of 97".

DS-EMU-4 (Graham and Up): the docs and the gym description now say Up must be pressed again after each form change.

DS-EMU-5 (Graham good path): now verified in the emulator. The test satisfies Graham's soul check (the compare values the ROM holds, which Fuse BookSouls changes). The QoL reset happens at the killing hit, the weapon grant comes once after his throne-room event, and there are no credits. This passes on vanilla and on CopperSoul 2026 and is now in the default weapon smoke plans.

UI fixes:
- UI-1: number fields keep what you type and apply it on blur or Enter (750 stays 750).
- UI-2: the gym route for both Chaos mods says "Chaos core" (new `gymTargetLabels` and `dsGymRoute`).
- UI-3: no fieldset in the card is disabled any more, so every help button works on a locked page.
- UI-4: the text no longer says "below"; it names the "Boss challenges" group instead.
- UI-5: the warning uses the QoL card's label for the gear reset, read from the QoL schema.
- UI-6: Reset keeps the mod on.
- UI-7: with the gym on, the preset select shows "+ DEBUG gym" and offers "Turn the gym off".
- UI-8: in a public build, mods made only of the stubbed room-effect code (Windy/bouncy arenas, Balore challenge) cannot be switched on, and the engine does not apply them. Other challenges show the arena effect as "Off (not included in this build)".
- UI-9: the disclosure is now "How it works and where to test it" and also shows the test procedure pointer and the status note.

SPOIL-1: the spoiler shows ↑/↓ and Fuse element names such as `[Thunder]`. Raw codes appear only in test builds.

DOC-1: the Lua logger is marked untested, and docs/re/diamond/tests/ now exists with a README and a CSV template.

I moved the credit slot without bumping layoutVersion, since the slot holds no code and the header points to it.

## Emulator
All runs used the headless mGBA 0.10.5 runner with no window. Test ROMs went to the scratchpad and were deleted afterwards.
(1) juliusTwin-smoke.mjs with the new "toggle" scenario (DS-EMU-2) on 4 ROMs: vanilla twin, CopperSoul2026+QoL 424242, CopperSoul2026 QoL-first 777, vanilla refill. All pass. In the toggle run the hooks are switched off with mailbox toggle 0 (hookOff 0xFFFE, hookMask 0x0001). Julius is held at 1 HP for 1200 frames with no defeat and BossFlags clear. The twin's HP then runs out and it is removed through its pending update while the hooks are still off (one case waited 84 frames for a safe state). Julius then gets his vanilla defeat (BossFlags bit 2) with no twin left. With the hooks back on: phase done, status removed, no new twin. No exp, gear or music change from the twin. The reviewer's own probe-toggle.mjs on the all-mods vanilla ROM now shows the same: the fight ends only after the twin is gone. An earlier version released Julius as soon as the twin's removal started. A stray hit then killed him during the twin's death flicker on the CopperSoul ROM, so the hold now lasts until the death effect ends.
(2) weaponPerKill-smoke.mjs default plans (now Creaking Skull, Manticore and Graham on the good path) on vanilla and CopperSoul2026+QoL 777: all kills, RAM and fake-kill checks pass. Graham, vanilla: killed at frame 7431, flag at 7631, Estoc granted at 9525 in the throne room (Arikado event), no credits, no warp into sector 11. Graham, CopperSoul: the QoL reset gives the mirror weapon at the killing hit, then Spear is granted after the event. The bot needed three changes for Graham: the gym test HP re-sent every 300 frames, the probe-testhp bot pattern, and the strongest sword of the ROM as marker weapon.
(3) Every mod at once: diamond-all-roms.mjs plus diamond-all-smoke.mjs on 7 ROMs (vanilla, cs2026, cs2026-qf, ironsoul, area, expert, cs2026-pal). All pass: emulator result ok, hooks 0x017F, at most 27/46 room slots and 77/135 particles, about 29,500 frames per ROM, 7 minutes in total.

## Tests
- npx tsc -p tsconfig.json --noEmit: OK (no errors)
- AOS_ROM=<clean ROM> npx vitest run (complete suite, final run after every change): 42 files, 888/888 passed in 14m02s
- npx vitest run tests/diamond-review.test.ts tests/diamond-card-dom.test.ts tests/diamond-card-public.test.ts tests/diamond-framework.test.ts: new regression tests pass (DS-BYTES-1..5, DS-EMU-1, DS-EMU-3, SPOIL-1, UI-1..9)
- npx vite build: OK; PUBLIC_BUILD=1 npx vite build: OK
- npm run build:public: refuses (exit 1, lists the components without a recorded permission)
- node tools/build-diamond.mjs --check: DiamondSoul templates are up to date
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK: no conflicts, and all 4 trampoline CRC32s match layout.json
- node tools/verify/diamond/run.mjs credit-text.ts: every credit is in the ROM text in all four cases (all mods: 716 of 716 characters)
- node tools/verify/diamond/run.mjs rolls.ts: OK; Spiral DVD Chaos OFF with speed 50 vs 100 gives the same ROM and the same markers
- node tools/verify/diamond/run.mjs prod-test-values.ts: the production run equals the stripped settings
- node tools/verify/diamond/run.mjs off-identity.ts 1: 60 golden configs x 8 off-equivalents = 480 ROMs, all equal the golden SHA-1, no 'not available' warning
- node tools/verify/diamond/run.mjs ips-precheck.ts / names.ts / alloc-matrix.ts / ui-text-checks.ts: OK; static-footprint.mjs: OK after its region map was updated
- node tools/verify/diamond/print-weapons.mjs <clean ROM> 14: Burtgang ATK 50

## Contract changes
- layout.json: the credits module moved to 0x087BC000, 0x400 bytes (it was 0x087B9000, 0x100). 0x087B9000-0x087B90FF is now unused, and the reserve starts at 0x087BC400. layoutVersion stays 1: no code address changed, and the header's credit pointer gives the new location.
- layout.json trampolines gain `vanillaCrc32` (CRC32 of the 8 clean bytes). DsLayout.trampolines[id].vanillaCrc32 is a number or null. The engine checks it whenever ctx.cleanRom is missing, so tests that use synthetic ROMs must pass `cleanRom` (four test files updated).
- Header settings hash (+0x0C): the new `diamondAppliedHash(n, mods)` / `appliedDiamondBytes` in src/core/diamond/codec.ts, exported from core together with the `DsHashedMod` type. It covers the applied mods and the module-wide parameters of shared-module owners that are off. `diamondSettingsHash` (hash of the whole link) is kept but no longer written to the ROM.
- Registry: `DsParamDef.moduleWide?: true` (set on the Shared params of roomEffects and swarms, and on enemySpeed.budget). `DsModDef.gymTargetLabels?` (chaosDvd and chaosDesperation: chaos -> 'Chaos core'). New exports `dsGymRoute(def)` and type `DsGymStop`. Wording of the roomEffects and swarms texts changed, and the gym description now mentions pressing Up again after a form change.
- DiamondErrorCode adds 'CREDITS_TOO_LONG'. engine.ts exports `creditLine`, `creditIsLicenceRelevant` and `diamondCreditText`. Credits that belong to a vendor module come first in both DiamondResult.credits and the in-ROM text.
- applyDiamondWith: when ctx.test === false, settings are normalized with allowTest:false and a warning names each mod that had test variants. A mod whose every needed module is a stubbed optional vendor module (e.g. Balore in a public build) is not applied and gets a warning.
- settings.resetDiamondMod keeps the mod's `enabled` flag and resets only its parameters.
- pipeline.ts: with the master switch on, no active mod and no injected layer, the layer is skipped quietly (diamondSkipped = 'noMods'; spoiler 'on, nothing written (no mod is switched on)'). In that case a production run warns about a gym that was switched on but ignored. The 'not available' warning is kept only for a layer import that yields nothing.
- enemySpeed.ts: new exports `FUSE_ELEMENT_GLYPHS` (136-143 and 146 mapped to Slash/Flame/Water/Thunder/Dark/Holy/Poison/Curse/Stone, taken from Fuse's FontCustom and WeakResist classes) and `readableText(t, rawCodes)`. The spoiler's faster/slower counts come from the roll. weaponPerKill.ts: new `WEAPON_ATK_OFFSET`; ATK is read as a u8.
- julius_twin.asm: JTR_DYING value 3 = the twin is gone. New `jt_twin_pending` and `jt_hook_ran`. The real Julius is held while phase TWIN and DYING != 3, whether the hooks run or not. jt_twin_gone treats DYING >= 2 as removed. The template was rebuilt (1048 B).
- DiamondCard.tsx: exports `gymRoute`. New data attributes: data-ds-pending, data-ds-howto, data-ds-status-note, data-ds-not-included, data-ds='<mod>.reset', 'preset-gym-note', 'gym-off'. The Reset label is now 'Reset <title> to its defaults'. No fieldset in the card is disabled.
- weaponPerKill-smoke.mjs: new plan kind 'gym-good'; PLANS.vanilla and PLANS.cs2026 now include ['graham','gym-good']; `grahamSouls(romFile)` is exported. The ram scenario may report the extra check `clearedSilently`. juliusTwin-smoke.mjs adds the 'toggle' scenario, and readJtOptions returns `pending`.

## Known gaps
- DS-BYTES-1: the ROM uses the same full 'who: what' credit lines as the spoiler rather than separate short forms. With every mod on the text is 716 of 1024 bytes, and a test checks that every credit the registry can name fits at once.
- layoutVersion was not bumped for the credit-slot move (no code moved). Anything that hard-codes 0x087B9000 for the credits has to follow the header pointer at 0x087B0010.
- DS-BYTES-5 uses a CRC32 per 8-byte trampoline slot. That catches accidental changes but is not cryptographic. Inputs that are not the clean ROM can still fail the separate attack-floor check, which needs the clean ROM (warned as before).
- DS-EMU-2: with the hooks off and a twin standing, the fight can only end once the twin is beaten. That is intended (never a twin left in an open room) and is documented in the gym section. B before the twin appears still releases Julius as before.
- DS-EMU-4: fixed in the docs and the gym description only. The gym does not re-apply the test HP automatically when Graham changes form.
- DS-EMU-5: the good path was verified with the soul check satisfied through RAM writes to the equipped-soul bytes, not with the souls actually obtained in play. Fuse grahm=AllBosses, NoCheck and SoulBossObjectives were not run.
- DOC-1: the Lua logger is still not run (the headless runner has no scripting); it is marked untested in the docs and in the script header.
- UI-8: checked by server-rendering with a mocked vendor availability and by the engine with the stub templates. The public build page itself was not opened in a browser.
- Not human-tested: every behavioural mod is still only emulator smoke-tested. test-status.json notes for juliusTwin and weaponPerKill were extended; no status became human-tested.
