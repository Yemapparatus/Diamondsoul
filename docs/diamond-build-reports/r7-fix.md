# fix

## Summary
I reproduced and fixed all three verifier findings. The complete suite passes: 52 files, 1076 tests, 0 failed, 0 skipped.

**R2V-POPUP-DROPPED (medium), fixed.**
- Cause: the game's DisplayPickup (0x0800EF98) ignores the message while GlobalFlags & 0x3000200 is set. wk_grant called it without checking.
- Fix in weapon_kill.asm: the weapon is still equipped at the first safe frame. The name popup and the pickup sound wait in the new RAM byte WR_POPUP (0x0203F35E). The new routine wk_announce shows them on the first frame the flag bits are clear, or drops them after 600 frames. A load or a newer grant replaces a waiting popup.
- New harness counters in the RAM gaps the QoL reset never reads: WR_POPDEFER 0x1F, WR_POPWAIT 0x20, WR_POPSHOWN 0x22.
- Reproduced with a new smoke RAM step: GlobalFlags |= 0x1000000 for 30 frames while a kill is written to RAM.
  - Pre-fix ROM: grant at frame 0 of the hold, the name never shown.
  - Fixed ROM: grant at frame 0, name (sid 174) shown on frame 30, the first frame after the flag clears.
- The natural case also happened in the 13-kill run. At Death's first kill the hook still saw GF 0x1000000 at the grant (frame 4118). The name "Kaiser Knuckle" appeared at frame 4119.

**R2V-GYM-INDEX-OVERFLOW (medium), fixed.**
- Kill number rule: the kill number is now WR_NEXTK alone. A resync (load, soft reset, power-on) sets it to the counted bosses down; each grant sets it to its own kill number + 1. In a normal game this equals the old max() value. The gym's stage masks no longer move it, so a jump to a later stage neither skips entries nor makes the QoL reset briefly hand out a weapon never received.
- Table size: the table entry is the kill number mod 12, and the engine now rolls all 12 entries. The first 10 are byte-identical to before for every seed, since entries 11 and 12 are extra draws after them.
- Mirror: it is entry (WR_NEXTK + pending kills − 1) mod 12. An empty entry falls back to WR_LASTID (the last grant), never to the ROM starter.
- Spoiler: production lists the counted kills as before. Test builds get an extra line, e.g. "kills past the 10th through the gym continue with 11 Whip Sword (ATK 16), 12 Claymore (ATK 32), then from 1 again".
- Before the fix (verifier's plan, seed 1357924680): no grant at Graham (index 10) or Big Golem (index 11), and Big Golem's QoL reset fell back to Broadsword. The new smoke step that writes kill numbers 11, 12 and 13 to RAM gave no grant at all on the pre-fix ROM.
- After the fix: 13 real kills through the gym in the verifier's mixed order plus five more all pass. They gave entries 1–12, then Combat Knife (entry 1) again. Every kill had exactly one grant, the QoL reset returned the last grant first, the name popup showed, and the record, name and icon read from the ROM bus are vanilla. Graham's grant came on the good path in the throne room. The RAM step for kills 11, 12 and 13 gives table [11], [0], [1], and the mirror follows each one.

**R2V-LINK-NOKEY (low), changed.** A combined link without `order=` now reads as DEFAULT_PATCH_ORDER (QoL first), matching the user's "QoL first as default". This is safe because every link the tool ever wrote carries `order=`, so only hand-made links are affected. An unknown value also falls back to QoL first, with the warning "Unknown order=xy; using the QoL patch first." The tests check that, for every combined preset, a link without the key decodes the same as the full link.

**Tests and tools updated.**
- diamond-weaponPerKill.test.ts:
  - RAM and asm constants checked for the new fields, including WK_GF_NOMSG = 0x3000200.
  - New literal checks for GlobalFlags and the flag mask.
  - New test: all 12 entries are filled for 10, 9 and 8 counted bosses, production and test builds have the same table, the test-build spoiler line appears, and a fully banned pool gives twelve "keep" entries with one warning.
  - The variant and ruleset tests now cover the extra entries.
- weaponPerKill-smoke.mjs:
  - New kill-number rule and mod-12 entry.
  - Each kill checks namePopupShown and ramNextK.
  - New ram steps for the popup hold and for kill numbers 11, 12 and 13.
  - The seq check now uses consecutive kill numbers.
- core.test.ts: the link test now expects QoL first for a link without the key.
- Verifier tools aligned with the new rule: r2-emu-weapons.mjs, r2-static.mjs (90 of 90 checks pass on the fixed ROMs) and emu-skeptic.mjs (expectation only, not run).

**Docs.** I updated my sections in DIAMONDSOUL.md (status, how it works, a round-2 review bullet, test step 2), DIAMONDSOUL-DESIGN.md (new revision row; allocation map now 952 B), EMULATOR-TESTS.md, SHARE-LINKS.md (order row) and the test-status.json note. The status stays emulator-smoke.

**Checks.**
- tsc clean.
- build-diamond --check up to date; wk_code is 952 B; layout.json unchanged.
- ds-alloc-check: OK, no conflicts.
- With DiamondSoul off, the r2-roms identity check still matches the original tools composed QoL first.
- vite build and PUBLIC_BUILD=1 vite build both succeed.
- npm run build:public refuses with exit 1 (permissions not recorded).
- Per-file counts (passed/failed/skipped), pass 1 (2 workers, no emulator):
  - core-originals 42/0/0, core-presets 11/0/0, core 29/0/0
  - diamond-card-dom 5/0/0, diamond-card-public 3/0/0, diamond-deathSickles 14/0/0, diamond-doubleBalore 9/0/0, diamond-enemySpeed 34/0/0, diamond-framework 29/0/0, diamond-kaizoGraham-ui 5/0/0, diamond-pipeline 5/0/0, diamond-relinkAdapter-bytes 40/0/0, diamond-relinkAdapter 12/0/0, diamond-review 8/0/0, diamond-roomEffects 15/0/0, diamond-roomEffectsLabel 12/0/0, diamond-ruleset 11/0/0, diamond-share 2/0/0, diamond-templates 9/0/0 (re-run alone after the last template rebuild: pass), diamond-ui 6/0/0
  - e2e 70/0/0, fuse-engine 14/0/0, fuse-relink-rebase 19/0/0, fuse-xml-lite 5/0/0, fuse 142/0/0
  - palette-share 12/0/0, palette-ui 8/0/0, palette 42/0/0, pipeline 19/0/0, qol-fuse 3/0/0, qol 27/0/0
  - relink-units 13/0/0, relink-uploads 8/0/0, relink 100/0/0
  - ui-dom 3/0/0, ui-engines 12/0/0, ui-fixes 14/0/0, ui-relink-members 5/0/0, ui 28/0/0
  - Total: 845 passed.
- Pass 2 (emulator files, one at a time):
  - diamond-all 15/0/0, diamond-chaosDesperation 15/0/0, diamond-chaosDvd 15/0/0, diamond-deathPhase2 19/0/0, diamond-doubleBaloreTogether 19/0/0, diamond-doubleHeadhunter 15/0/0, diamond-grahamSpeed 10/0/0, diamond-gym 12/0/0, diamond-juliusTwin 20/0/0, diamond-kaizoGraham 16/0/0, diamond-relinkAdapter-sdk 20/0/0, diamond-swarms 21/0/0
  - diamond-weaponPerKill 34/0/0. Its two emulator tests ran (70 s and 35 s), including the new popup and wrap RAM steps.
  - Total: 231 passed.

**Montages** (paths are in files):
- after/emu/rs-1357924680-gym-equip-montage.png: EQUIP page after each of the 13 kills. ATT = 13 + vanilla ATK: Combat Knife 37, Gladius 35, Hammer 47, Kaiser Knuckle 23, Spear 30, Cutall 33, Lance 45, Hrunting 43, Trident 41, Onikiri 38, Whip Sword 29, Claymore 45, Combat Knife 37.
- after/emu/rs-1357924680-gym-grant-montage.png: the name popup after each grant.
- after/emu/rs-1357924680-gym-label-montage.png: the Windy and Bouncy labels in 7 arena fights.
- after/mobs/rs-1357924680-gym-speed-montage.png: a common Great Armor (room 5:3) shows "GrtArmr +Hp,-At,+Sp"; the boss shows "GrtArmr +Hp,-At". The r2-emu-mobs checks all pass (mob speed ratio 1.228 for a 1.25 roll; boss trace identical 600/600).

All ROMs and savestates in my scratch folder are deleted; the PNG and JSON files are kept.

## Emulator
Headless mGBA 0.10.5 (tools/emu aos-runner), one emulator process at a time; ROMs built into scratchpad/r2-fix. Runs: (1) the verifier's 8-kill plan with r2-emu-weapons.mjs on the pre-fix ruleset gym ROM (seed 1357924680): reproduced the overflow. (2) weaponPerKill-smoke.mjs with plan creakingSkull:gymseq, which includes the ram and fake parts, on the pre-fix ROM (reproduced the lost popup and the overflow) and on the fixed wk-ruleset-qf ROM (all pass). (3) A 13-kill gym plan with r2-emu-weapons.mjs on the fixed rs-1357924680-gym ROM: pass, emulator result ok, Death's natural fade case hit and handled. (4) r2-emu-mobs.mjs on the fixed gym ROM: pass. (5) The vitest emulator files, run sequentially in pass 2, all pass. All ROMs and savestates deleted afterwards; PNG montages and JSON kept.

## Tests
- Full suite with AOS_ROM: 52 files, 1076 passed, 0 failed, 0 skipped. Pass 1 (39 non-emulator files, maxWorkers=2): 845 passed. Pass 2 (13 emulator files, maxWorkers=1 so only one emulator ran at a time): 231 passed.
- tests/diamond-weaponPerKill.test.ts 34/0/0. New test 'the kill table has all 12 entries; a test build lists the gym-only ones (round-2 review R2V-GYM-INDEX-OVERFLOW)'. Constants test extended (WR_POPUP, WR_POPDEFER, WR_POPWAIT, WR_POPSHOWN, WK_GF_NOMSG=0x3000200). The emulator tests now include the RAM steps for the popup hold and for kill numbers 11, 12 and 13; both pass.
- tests/core.test.ts 29/0/0: a link without order= decodes to DEFAULT_PATCH_ORDER for every combined preset; an unknown value warns 'using the QoL patch first'.
- Emulator before/after (seed 1357924680, ruleset gym build, QoL first): the verifier's 8-kill plan on the pre-fix ROM reproduced no grant at Graham and Big Golem and the QoL reset falling back to the starter (before/emu-before.json). The fixed ROM passed a 13-kill plan: entries 1-12 then entry 1 again, all checks pass (after/emu-after.json).
- Smoke RAM steps (weaponPerKill-smoke.mjs). Pre-fix ROM: popup never shown under GlobalFlags 0x1000000, kill numbers 11, 12 and 13 gave no grant with the mirror at the starter. Fixed ROM: popup at the first clear frame (i=30), wraps to table [11], [0], [1] with the mirror following (before/smoke-ram-pre.json, after/smoke-ram.json).
- tools/verify/r2/r2-static.mjs on the fixed ROMs: 90/90 checks pass, including noKeyLinkDefault and tableFilled (12 entries).
- tools/verify/r2/r2-emu-mobs.mjs on the fixed gym ROM: pass (Great Armor common copy tagged +Sp at 1.228x speed; boss untagged, boss trace identical 600/600).
- npx tsc --noEmit clean; node tools/build-diamond.mjs --check up to date; ds-alloc-check OK, no conflicts; npx vite build and PUBLIC_BUILD=1 npx vite build succeed; npm run build:public refuses with exit 1.

## Known gaps
- Not human-tested; the weaponPerKill status stays emulator-smoke.
- Changed semantics: in a test build the n-th kill since the last load gives the n-th entry, whatever stage the gym jumped to. A gym 'go' to Headhunter as the first kill now gives entry 1, where the old rule gave entry 5 (the weapon a natural game gets there). A load still resyncs the kill number to the counted bosses down, so normal games are unchanged.
- Production ROMs now carry two extra table entries (11 and 12) that a normal game never reaches, so wk_opts bytes differ from earlier builds for the same seed and dso. No new DS_LINK_VERSION bump: dv=4 was already bumped this round and nothing has been released since.
- The popup waits at most 600 frames. If the game kept GlobalFlags & 0x3000200 set longer, the name and sound would still be dropped, as before. The forced-flag regression step clears 0x1000000 itself after 30 frames, because in an ordinary room the game does not clear it on its own.
- Late tweak: WR_NEXTK now wraps 256 -> 16 (same table entry) instead of sticking at 255. The scratch emulator ROMs used the earlier build; the vitest emulator tests ran with the final template. Kill numbers of 256 or more were never exercised (unrealistic).
- emu-skeptic.mjs only had its weapon expectation changed to read WR_NEXTK; it was not run. tools/verify/diamond/common.ts and static-footprint.mjs remain stale for other modules, as r2-speed reported.
- The r2-weapon observation (Double Headhunter: the equipped weapon changed to the mirror weapon mid-fight) was not investigated; in the 13-kill run both Headhunter kills passed every check.
- The DiamondSoul docs' wording for the Death popup ('pops up once his white fade is over') is based on the emulator traces, not on a human playthrough.
