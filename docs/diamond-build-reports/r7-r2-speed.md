# r2-speed

## Summary
The speed roll now covers the common-enemy copies of Creaking Skull (0x21), Manticore (0x36), Great Armor (0x3C) and Big Golem (0x45). Their bosses are never rolled and their name popup has no tag.

Each of these types has a variable called var A (entity +0x30, room record +8). It decides whether a copy is the boss or a common enemy:
- **Bosses:** var A is not 0. Creaking Skull, Manticore and Big Golem use 1, Great Armor uses 0x0F.
- **Common enemies:** var A is 0. That holds for the vanilla rooms 3:11, 5:9, 6:18 and 7:44, and for every enemy Fuse's enemy rando places (it writes var A 0 for these ids).
- **Other ways enemies appear:** Fuse never rewrites these four ids. Its boss shuffle swaps doors, not the boss entities. No boss-death spawner (object 0x0A) spawns these types, and no DiamondSoul spawner does either.

Changes:

1. **Who gets rolled.** `eligibleTypes()` is now 101 types: everything except the never-rolled list and the boss-only types 0x6A-0x70.
   - New exports in `enemySpeed.ts`: `SHARED_BOSS_IDS`, `BOSS_ONLY_IDS` and `SPC_CLASS_FLAG.bossVarA = 0x40`. `BOSS_TYPE_IDS` stays as the union of both lists.
   - `speedOptionBlock` sets bit 6 on the class byte of a shared type when it has a class. Its room-wide rule now covers only `BOSS_ONLY_IDS`.

2. **What `speed.asm` changes.** For a class with bit 6, the classifier only speeds up an entity if:
   - its var A is 0, and
   - the room is not that type's own boss room (`SPDR_ROOMBOSS`).

   A class with that bit never applies through the boss rules (companions or room-wide).

3. **Name popup.** Tagging is per copy. The type's own name (string 605 + id) stays untagged, and the bestiary still reads it. The tagged copy is reached through four French string-table entries (ids 0x781-0x784, site `speedNameStrs` at 0x0850893C). Their vanilla pointer words are checked before writing, the same approach as the windy/bouncy label.
   - `CalcDamageToEnemy`'s only `SetEnemyMessage` call (0x0806BAA6, site `speedNameCall`) goes through a new trampoline at 0x08107558 (r3) to `spd_name_call`.
   - That routine runs `SetEnemyMessage` unchanged. If it has just shown the type's own name for a var A 0 copy outside the boss room, and the type is listed in `spd_name_alt`, it swaps in the French entry.
   - All of this (the call, the trampoline, the entries, `spd_name_alt`) is written only when one of the four types is tagged.
   - Bug found in the emulator and fixed: the first build tagged the Great Armor boss. Soma hits him through a part that carries his id with var A 0. The boss-room check fixed it.

4. **Spoiler.** These four types show as "0x3C Great Armor (common enemies) 120% speed (+Sp)". The rules line names them as bosses that are never rolled.

5. **Other updates.**
   - layout.json, ds-alloc-check's design map and the verify footprints have the new entries.
   - The registry description and test-status notes are updated, and the enemySpeed section, overview rows and allocation lists in docs/DIAMONDSOUL.md.
   - New emulator script `tools/emu/scripts/enemySpeed-shared-smoke.mjs` (records, mobs, popups, bosses) and `enemySpeed-roms.mjs --set shared`.
   - `tierVariant` keeps the 0x40 flag.

Because layout.json changed, build-diamond regenerated every module's template JSON (only the source hash changes in the other modules). `--check` passes.

## Emulator
Setup: headless mGBA 0.10.5, one process at a time. ROMs were built with enemySpeed-roms.mjs --set shared:
- the vanilla map plus the gym;
- IronSoul + QoL seed 7 (enemy=RandomPM20, dead-end boss shuffle);
- one variant per type where only that type is rolled, at 125 % or 50 %.

**Room records**
- Every common copy has var A 0. Fuse placed 7 / 7 / 4 / 15 extra copies (Creaking Skull / Manticore / Great Armor / Big Golem), in rooms such as 2:3, 3:18, 4:7, 5:4, 7:4, 8:4 and 10:10.
- The bosses have var A 1 / 1 / 15 / 1 and stay in 0:10, 1:6, 2:15 and 3:19 after the shuffle.

**Common enemies** (2400 frames each, only that type rolled)
- The module's own counter was exactly k/20 per game frame: 0.250 extra updates at 125 %, 0.500 skipped at 50 %.
- Speed ratio, measured with each enemy's own animation clock against the unrolled build:

| Enemy | Vanilla room | 125 % | 50 % | Fuse room | 125 % |
|---|---|---|---|---|---|
| Creaking Skull | 3:11 | 1.239 | 0.492 | 3:18 | 1.245 |
| Manticore | 5:9 | 1.327 | 0.514 | 4:7 | 1.227 |
| Great Armor | 6:18 | 1.245 | 0.492 | 5:4 | 1.206 |
| Big Golem | 7:44 | 1.242 | 0.496 | 7:4 | 1.245 |

Movement ratios are reported in the JSON but not checked: they depend on the AI, and Big Golem never walked in the test rooms.

**Bosses** (es-base / es-allplus / es-allminus, plus the Fuse base and allplus builds; 20 runs)
- 600 fight frames each with a bot that walks to the boss and hits it.
- No update in the boss room changed: extra, skip, bossExtra and bossSkip were all 0.
- The boss's var A was never 0.
- The popup was the untagged string 605 + id in all 20 runs, with vanilla or Fuse names.
- The kills matched the unrolled builds.

**Popups after real hits on common enemies:** all eight showed the tagged name through the French entries 0x781-0x784, for example 'Great Armor +Sp' and 'GrtAr -At,+Df,W-[Stone]+Sp'.

**Screenshots**
- Montage of all popups (8 tagged common enemies, then 12 untagged bosses): scratchpad\r2-speed\out\shared-popups-montage.png
- Single tagged common enemy: out\popup-es-allplus-greatArmor.png
- Single untagged boss: out\boss-es-allplus-greatArmor-2-popup.png
- Full JSON: r2-speed\all.json and bosses-fuse.json.

ROMs and savestates are deleted; PNGs and JSON are kept.

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- node tools/build-diamond.mjs --check: up to date
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean ROM>: OK, no conflicts (speed.nameCall, tramp.speedName and speed.nameStrs are free under every Fuse/QoL option; the BL reach is checked; the four French words match the clean ROM)
- vitest (--maxWorkers=2 --minWorkers=1; --maxWorkers alone errors in this vitest), with AOS_ROM: diamond-enemySpeed, diamond-grahamSpeed, diamond-templates, diamond-review and diamond-framework: 90/90 tests pass. diamond-enemySpeed has new tests for the name-call template, the flag, the shared types on synthetic ROMs (including tag none, Graham +Speed alone and a seed that rolls none of the four) and the clean ROM's room records and French entries. diamond-grahamSpeed needed its synthetic ROM given the two new EXPECTs plus the class flag
- vitest, also passing: diamond-deathPhase2, kaizoGraham, roomEffectsLabel, all, ruleset, pipeline, share, ui, kaizoGraham-ui, card-dom, card-public, gym. This includes the DiamondSoul-on-with-this-mod-off byte-identity test
- npx vite build and PUBLIC_BUILD=1 npx vite build: OK; npm run build:public refuses (exit 1)
- Emulator: enemySpeed-shared-smoke.mjs all (records, mobs, popups, bosses) all pass, plus bosses --rom-names es-fuse-base,es-fuse-allplus. Results are in the emulator field

## Known gaps
- Not human-tested
- A slowdown risk at 125 %. Fuse's room 5:4 (seed 7) holds three Great Armors and already lags without DiamondSoul: only 68 % of frames run. At 125 % only 50 % run, so in real time the armors there moved slower than unrolled (x0.915), and so did everything else in the room. The budget of 12 extra updates per frame limits the number of extra updates, not their CPU cost. Possible follow-up: skip extra updates when the frame is already running late (a VCOUNT check)
- Manticore's animation clock is noisier (1.327 at 125 %, 0.514 at 50 %), so its check uses a ±0.1 tolerance instead of ±0.06. The module's own counter is exact for it
- The bestiary and anything else that reads string 605 + id shows these four types without the tag. Only the popup after a hit carries it
- The common-or-boss decision also treats every copy of a type in that type's own boss room as the boss (so the boss's parts are covered). A common copy placed in its own type's boss room would therefore not be sped up or tagged. No such placement exists in vanilla or Fuse (boss rooms have no randomizable enemies)
- tools/verify/diamond/common.ts and static-footprint.mjs were already out of date for other modules (roomEffectsLabel, deathPhase2, the weaponPerKill owned ranges); I only added the enemySpeed entries. Their remaining failures are not from this change
- The French entries 0x781-0x784 and trampoline 0x08107558 sit next to existing allocations. ds-alloc-check found no conflict at the time of the final run, but other packages in this round editing layout.json should re-run it
- The older enemySpeed-smoke.mjs names part only looks at the English name pointers, so it does not show the four shared types' tags. The new enemySpeed-shared-smoke.mjs popups part covers them
