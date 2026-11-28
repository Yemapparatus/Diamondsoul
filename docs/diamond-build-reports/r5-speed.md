# speed

## Summary
WORK PACKAGE SPEED is done. All three parts work in the emulator; nobody has play-tested them yet.

(1) Enemy speed rolls (enemySpeed). Only regular enemies are rolled now; bosses never are.
- New tiers: faster runs at 115/120/125 % speed, slower at 75/70/65/60/55/50 %.
- I changed speed.asm from an 8-frame cycle to a 20-frame cycle. The module keeps its own frame counter (0..19) in RAM 0x0203F307 bits 3-7. Each class is "k of 20 frames", using a table of 21 evenly spread masks that the asm and speedPatterns() share. Faster is capped at k=20, slower at k=10 (never frozen).
- Gates can now be a whitelist of (state, sub-state) pairs, with a part guard. New per-owner bit SPC.fixed: the owner itself keeps its speed and only its parts change.
- An HP companion whose HP is gone is still checked (so the guard sees it). After its own update, a part re-reads its owner's gate. The owner id is carried in r6 bits 16-23.
- The arrow-glyph templates are removed.
- Profiles mild (15/15 %) and wild (25/25 %) stay; they now only set how many types are rolled. Test profiles: plus, minus, allplus (125 %), allminus (50 %).
- includeBosses is a retired parameter: default false, an old link warns.
- I added a choice-level `retired` flag. It is a small generic change: DsChoice in registry.ts, normalizeParam in settings.ts, a warning in codec.ts, a filter in DiamondCard.tsx. Old 'glyph' links decode to text with a warning.
- The Creaking Skull, Manticore, Great Armor and Big Golem ids are never rolled, not even their common-enemy copies, because the boss uses the same name popup.

(2) Name tag. Always "+Sp" or "-Sp", one tier. If the name is too wide (Fuse names only), the comma before the tag goes first, then letters of the first word (never fewer than 2; the shortest seen on real seeds kept 4). No arrows anywhere. The spoiler lists each rolled type as "0x01 Zombie 120% speed (+Sp)". Graham's forced speed is never tagged.

(3) Kaizo Graham. New parameter finalSpeed: '25' (default) or 'off' (test-only comparison). kaizoGraham's modules are now ['kaizoGraham','enemySpeed'], with enemySpeed optional (off when finalSpeed is 'off'). Xanthus is credited for the speed idea.
- Graham's class becomes 5 of 20 (+25 %) with a final-form gate. The emulator trace shows his core stays in state 3: sub-state 0 is the first form, its fireball phase and the transformation; sub-state 1 starts when FUN_080D31D0 creates the final form; 0xF0 is the defeat.
- The gate allows only core (3,1). The core keeps its own speed; in sub-state 1 it only watches the body's dead flag.
- The parts that speed up are the body 32F9, the hands 374D, the head 34FD and the attack director 3B8D. None of them changes while appearing (state 0) or once beaten (0xE0 and up). A beaten part closes the gate for the rest of the frame.
- The Graham +Speed switch stays separate and is still never combined with Kaizo Graham.
- Docs: I added the traced phase table to bosses.md as section 7.1.

Docs and status: I updated DIAMONDSOUL.md (status rows, section 3, section 12, the Kaizo section, the Graham test presets, the script list, the verification table, and an explanation of arrows vs -Sp), plus EMULATOR-TESTS.md rows, a dated note in DIAMONDSOUL-DESIGN.md 3.8, and the README rows. In test-status.json, all three rows stay emulator-smoke with new dated notes (all emulator checks passed). Presets: I reworded the speed-allplus, speed-allminus and test-kaizo-graham descriptions.

Answer to the user's question: the down arrow and "-Sp" meant the same thing (slower). The arrow was only used when the name plus "-Sp" didn't fit the popup. Arrows are retired; every tag is now +Sp or -Sp.

## Emulator
Headless mGBA 0.10.5, no window. ROMs went to my scratch subfolder and were deleted afterwards; the JSON reports and PNG montages are kept.

1. Tiers (enemySpeed-smoke.mjs tiers). Room 0:6 Skeletons, 1800 frames per tier, compared with the gym-only build. Passed, and the results come out in tier order.

| Tier | Movement ratio | Module counter per Skeleton-frame |
|---|---|---|
| 115 % | 1.132 | 0.15 |
| 120 % | 1.179 | 0.20 |
| 125 % | 1.215 | 0.25 |
| 75 % | 0.727 | 0.25 skipped |
| 70 % | 0.689 | 0.30 skipped |
| 65 % | 0.638 | 0.35 skipped |
| 60 % | 0.597 | 0.40 skipped |
| 55 % | 0.549 | 0.45 skipped |
| 50 % | 0.507 | 0.50 skipped |

The counters are exactly k/20. All 20 phases were seen. Mermen in 0:5 are noisy and reported only: their counter rates are doubled because other classified entities share the room.

2. Bosses (enemySpeed-smoke.mjs bosses). 12 gym targets × es-base, es-allplus (125 %) and es-allminus (50 %): 36/36 passed. No boss was ever sped up or slowed. The same 10 bosses were killed as on the base build (the bot never kills Graham or Chaos phase 1). No crash; at most 3 lag frames, and only in the Headhunter runs.

3. Graham +Speed (enemySpeed-smoke.mjs graham).
- +50 %: 600 extra updates in every 600 fight frames; +100 %: 1200.
- 0 in the intro, 0 while the fight bit was off, 0 in his killing-hit or defeat states. BossFlags bit 0 was set in both runs.
- At +50 % the transformation was forced: the bot missed him in his fireball phase, so the script set it the way his damage callback does.

4. Name popups (enemySpeed-smoke.mjs names). Builds: CopperSoul2026+QoL 424242 mild (24 tagged), IronSoul+QoL seed 2 wild (48 tagged, 7 without the comma or shortened, e.g. "KllrF -Hp,W-[Dark],R-[Poison]-Sp"), a settings object asking for the retired glyph style (56 tagged, all text), and vanilla allplus (97 tagged). No tag is wider than 104 px, every one ends in +Sp or -Sp, and there are 0 arrow glyphs. Screenshots are in es-*-names-montage.png.

5. Kaizo Graham final form (kaizoGraham-smoke.mjs final; kg-final against kg-nospeed with the same inputs): every check passed.
- No extra update in the intro, phase 1 (900 frames), the way into the fireball phase, the fireball phase (600 frames) or the transformation (339 frames).
- In phases 1 and 2, the first form's and core's state changes fall on the same frames as in kg-nospeed. Phase-1 timers are identical (149/17/51).
- Final form, 1800 frames: 2239 extra updates for 8957 part-frames = 0.250, i.e. exactly 5/20. Only the body, head, hands and attack director; never the core; no skips.
- The attack director's timed states last 56.82 and 103.2 frames instead of 71 and 129, a ratio of exactly 1.25 every cycle.
- Kill: 0 changes from the killing blow on, and BossFlags bit 0 was set.
- A first run found 1 extra hand update in the blow frame. I fixed it with the beaten-part refresh after a part's own update and re-ran.
- Montages: kaizo-final-montage.png and kaizo-nospeed-montage.png.

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- AOS_ROM=... npx vitest run tests/diamond-enemySpeed.test.ts tests/diamond-review.test.ts tests/diamond-deathPhase2.test.ts tests/diamond-share.test.ts tests/diamond-ui.test.ts (no emulator blocks): 59 passed, 5 skipped
- AOS_ROM=... AOS_EMU_OUT=<scratch> npx vitest run tests/diamond-kaizoGraham.test.ts tests/diamond-grahamSpeed.test.ts tests/diamond-kaizoGraham-ui.test.ts incl. emulator blocks: 31/31 passed. This includes the new Kaizo final-form run against kg-nospeed, and the Graham +50 % run plus Skeletons skipping exactly 10 of 20 frames
- tests/diamond-enemySpeed.test.ts covers: asm mask table equals the engine table; no glyph templates; tiers 3/4/5 and 0x85..0x8A; shares over 500 seeds; bosses and never-rolled types always 0; gate bytes (blocked list, Kaizo whitelist 0x61 3 1); fixed bits; tag fitting text/tight/shortened; the retired glyph and includeBosses links warn and normalize; synthetic ROM; real ROM on 4 Fuse/QoL bases (only allowed ranges change, no glyph writes, DS-off byte-identical, generateCombined spoiler)
- node tools/build-diamond.mjs --module enemySpeed / --module kaizoGraham: self-check OK; --check-hashes: enemySpeed, kaizoGraham and core are current. The 11 stale templates belong to other packages: another agent changed layout.json at 03:28
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean>: only FAIL is juliusTwin's RAM 0x0203F2D0 (another package); nothing from enemySpeed or kaizoGraham
- npx vite build: OK; PUBLIC_BUILD=1 npx vite build: OK; npm run build:public: refuses (exit 1, vendor permissions)
- Shared suites run after my edits. Their remaining failures come from other packages: diamond-all (deathPhase2 frame hook/RAM, new mods missing from allModsSettings, juliusTwin RAM), diamond-card-dom UI-6 and the diamond-framework defaults (juliusTwin mode 'twin'), diamond-templates (stale hashes, juliusTwin alloc). In diamond-framework, the enemySpeed line of the defaults test now passes

## Known gaps
- Not human-tested: all three rows are emulator-smoke only.
- layout.json still declares the speedGlyphs and speedGlyphWidths sites, and ds-alloc-check's MAP still lists the glyph site. Nothing writes them any more. I left them alone because editing layout.json changes every template's source hash.
- Another agent's scripts (doubleBaloreTogether-roms.mjs 'x2', doubleBaloreTogether-smoke.mjs baloreSpeedClass, tools/verify/doubleBaloreTogether/roms.mjs) write Balore's raw class byte 8 to mean +100 %. With the 20-frame encoding, 8 now means +40 % (+100 % is 20). Their 'fast' config (allplus) no longer speeds Balore at all, because bosses are never rolled. The owner needs to update these.
- diamond-all-lib.mjs allModsSettings and tools/verify/diamond/* still set tag 'glyph' and includeBosses. Both are normalized now (to text and to off); the 'All mods at once' text in docs/DIAMONDSOUL.md still mentions arrow glyphs (integration's section).
- TEST_DEFAULTS of the 'DiamondSoul (test)' preset still has grahamSpeed and no Kaizo Graham; the ruleset package owns that. tests/diamond-kaizoGraham.test.ts still asserts that the test preset excludes Kaizo Graham, so that line must change when the ruleset adds it.
- The four boss ids that also exist as common enemies (Creaking Skull, Manticore, Great Armor, Big Golem) are never rolled, even as common-enemy copies, because the boss shares their name popup.
- Kaizo final form: only room-slot entities are sped; particle-slot effects and the HP-0 helper 0x080D5E95 run at normal speed. Graham's core keeps its speed on purpose. The gym's B now switches off the final-form speed, but not the relinked code.
- Emulator bots: Kaizo phase 2 and the Graham +50 % transformation were sometimes started by the script, the way the game's own code does it (reported as forced in the JSON). The Merman counter rates include other classified entities in room 0:5.
- Graham's final-form defeat: the killing hit lands inside the body's own update. Parts updated before the body in that frame could still have had their extra update; parts after it are blocked.
- With Kaizo's default final-form speed, the engine writes the speed module and core before Kaizo's missing-file check. Generation still stops with the same message, but a test on a zero ROM now needs the vanilla site bytes.
- Two one-line edits in other packages' tests: diamond-deathPhase2.test.ts (hasParam ignores the retired includeBosses) and diamond-framework.test.ts (enemySpeed default now includeBosses false, tag text). The remaining shared-suite failures (diamond-all, card-dom UI-6, the framework juliusTwin defaults, templates and alloc-check) come from the juliusTwin, deathPhase2 and layout changes.
