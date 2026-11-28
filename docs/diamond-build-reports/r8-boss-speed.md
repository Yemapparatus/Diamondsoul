# boss speed impl

Creaking Skull (0x21), Manticore (0x36), Great Armor (0x3C) and Big Golem (0x45) now get one speed roll per type. The roll applies to their common enemies and to their boss in its fight, and both show the same +Sp/-Sp tag. Every other boss is still never rolled; the tests check this (BOSS_ONLY_IDS never get a class or a room-wide change).

**Design: per-copy tagging retired.** With one roll per type, the per-copy name tagging isn't needed, so I went back to type-level tagging: the type's own name (string 605 + id) is re-pointed to the tagged copy. The game shows that name for the common enemies, for the boss (including Great Armor hit through his body pieces) and in the bestiary.
- Removed: spd_name_call, spd_name_alt, the templates for 0x0806BAA6 and trampoline 0x08107558, and the French entries 0x781-0x784. They are also gone from layout.json, ds-alloc-check's map and the tools/verify footprints, so those bytes are free again.
- Old links decode to the same settings (no parameter changed). The retired includeBosses warning now reads 'the "bosses are rolled too" switch is retired (...)'.

**speed.asm**
- The var A / SPDR_ROOMBOSS exclusion is gone. Class bit 6 is renamed SPD_CLS_SHAREDBOSS / SPC_CLASS_FLAG.sharedBoss.
- The boss changes only through the existing boss gate: the room's boss comes from the core's room-list scan, so it follows the boss's record wherever Fuse's boss shuffle puts it. The gate needs the fight bit, no GlobalFlags 0x281, and no forced input this frame or the last.
- For these four the gate must also have been open for 3 frames in a row. This uses a new option byte SPC.warmup (offset 0x07, default 3) and a new RAM counter SPDR_OPENRUN (u32 at +0x24; the speed RAM grows from 0x24 to 0x28 bytes in layout.json).
  - Reason: in the emulator, all four door sequences have exactly one open frame between the door's intro freeze (GlobalFlags 0x80) and the walk-in's forced input.
- A skipped update of the room's boss now re-checks the gate live, the same way the extra update already did. This only matters for minus classes on bosses, which only these four can have.
- Nothing changes at HP 0. The death state and the Create_BossOrb call (flag, orb, QoL gear reset) therefore always run at normal speed.
- I recorded every entity in each of the four fights and read the part code in the ROM (docs/re/diamond/bosses.md 4.1). Every part copies its position and animation from the boss entity each frame, so only the typed boss entity gets the class. No room-wide bit or companion entry is used for these four. Their projectiles keep their own speed, as for common enemies.
- Graham, Kaizo Graham and other mods behave the same (their classes never carry bit 6, and none has a minus class).
- Only enemySpeed.json changed among the templates; every other module's template differs only in its source hash.
- The speed module's code is now 1536 B (was 1640 B).

**Spoiler**
- Each of the four is listed as "0x3C Great Armor (mobs and boss) 125% speed (+Sp)".
- Main line: "regular enemy types, Creaking Skull, Manticore, Great Armor and Big Golem with their boss; other bosses never rolled".
- Rules line: "0x21 0x36 0x3C 0x45: one roll for the common enemies and the boss, the boss only in its fight (...after 3 such frames in a row; never while it dies); never rolled: the other bosses (0x6A..0x70) and 0x15 0x1A 0x3F 0x40 0x5F".
- The production ruleset seed 31337 already rolls "0x21 Creaking Skull (mobs and boss) 125% speed (+Sp)".

**Docs and registry updated:** registry description and retired message, DIAMONDSOUL.md (status row, ruleset table, defaults, section 3, scripts list, RAM table, allocation list), the dated note in DIAMONDSOUL-DESIGN 3.8, EMULATOR-TESTS row, README row, test-status note, and the new bosses.md 4.1.

**Interactions checked**
- The gym's B switches the boss off with the rest of the module (240 frames, 0 changes).
- The gym's Up still sets the test HP of 50.
- The QoL gear reset ran exactly once per kill.
- Fuse boss shuffle (IronSoul seed 7): the gym fights found the bosses on that map.
- Swarm plus windy/bouncy in the ruleset: see (c) below.

Scratch ROMs and savestates are deleted; JSON results and montages are kept.

## Emulator
All runs used headless mGBA 0.10.5, one emulator process at a time. Builds:
- `enemySpeed-roms.mjs --set shared`: the vanilla map, and IronSoul + QoL Fuse seed 7 (enemy=RandomPM20, dead-end boss shuffle).
- Test classes per type, with only that type rolled: -p5 (125 %) is copied from the allplus build, -m10 (50 %) from the allminus build, so the names carry -Sp. The Fuse -m10 copies and es-fuse-allminus are new.
- `--set ruleset`: the DiamondSoul ruleset with the gym, seeds 31337 and 26 (picked so each boss is once windy and once bouncy), each with the speed roll off, allplus (125 %) and allminus (50 %).

**(a) Common copies** (part mobs, 2400 frames, Fuse placements and vanilla rooms; all pass)
- The module's own rate was exactly 0.25 extra / 0.50 skipped updates per enemy-frame.
- Animation clock against the unrolled run:

| Enemy | Vanilla room | 125 % | 50 % | Fuse room | 125 % | 50 % |
|---|---|---|---|---|---|---|
| Creaking Skull | 3:11 | 1.239 | 0.492 | 3:18 | 1.245 | 0.493 |
| Manticore | 5:9 | 1.327 | 0.514 | 4:7 | 1.227 | 0.506 |
| Great Armor | 6:18 | 1.245 | 0.492 | 5:4 | 1.206 | 0.495 |
| Big Golem | 7:44 | 1.242 | 0.496 | 7:4 | 1.245 | 0.495 |

- Popups after real hits (part popups, 8/8): the type's own string with the tag, e.g. 'Creaking Skull +Sp', 'GrtAr -At,+Df,W-[Stone]+Sp', 'BgGlm -Hp,+Df,R-[Poison]+Sp'.
- Records part passes: every common copy has var A 0; the bosses have var A 1/1/15/1 and stay in their vanilla rooms.

**(b) Boss fights through the gym** (part bosses: 24 fights = 4 types × (unrolled, p5, m10) × vanilla and Fuse maps; all pass)
- Each fight: every frame from the door, the popup, 900 open fight frames, B for 240 frames off then 300 on, Up, the kill, 400 frames after.
- Rate of the boss's own entity: exactly 0.250 extra (p5) and 0.500 skipped (m10) updates per frame the module could act; 0.2475-0.2517 and 0.4983-0.5017 after B was switched back on. No other entity changed.
- Animation clock against the unrolled fight, weighted by AI state:

| Boss | Vanilla 125 % | Vanilla 50 % | Fuse 125 % | Fuse 50 % |
|---|---|---|---|---|
| Creaking Skull | 1.245 | 0.490 | 1.234 | 0.491 |
| Manticore | 1.224 | 0.536 | 1.195 | 0.467 |
| Great Armor | 1.247 | 0.492 | 1.246 | 0.492 |
| Big Golem | 1.250 | 0.492 | 1.245 | 0.498 |

- Intro and death at normal speed:
  - 705-714 frames per fight had the gate closed (door freeze, walk-in, after the kill). None of them had a change, none of the 3-frame warm-up frames did, none of the 240 frames with B off did, and none at HP 0.
  - Death sequence length matched the unrolled build on every fight: 100 / 99 / 313 / 118 game frames on the vanilla map, 100 / 40 / 254 / 59 on the Fuse map.
  - In 3 of the 50 % fights the boss's update was skipped in the frame of the killing hit, before the hit landed (the hit is processed after the entity updates; the fight was still running at that point).
- Popups: tagged on rolled builds ('Creaking Skull -Sp', 'Manticore +Sp', 'GrtAr -At,+Df,W-[Stone]+Sp', 'BgGlm -Hp,+Df,R-[Poison]-Sp'); untagged on unrolled builds.
- Up set the boss to the test HP of 50.
- Kill: BossFlags bit set, fight bit off, exactly one heal orb (particle update 0x080D6B0D), doors open (states 21/22).
- QoL gear reset: a marker weapon was written before the kill and again after each change. It changed exactly once on every Fuse (IronSoul + QoL) fight and never on the vanilla map, which has no QoL.

**(c) DiamondSoul ruleset with swarm + windy/bouncy** (part ruleset: 24 fights; all pass)
- Rolled effects: seed 31337 gave windy/windy/windy/bouncy and seed 26 bouncy/bouncy/bouncy/windy (Creaking Skull, Manticore, Great Armor, Big Golem). Swarm kinds: blue and yellow Medusa Heads, Winged Skeletons, Ghosts.
- Each fight: 1800 frames of the bot fighting with the swarm (3 at once) and the arena effect running (1442-1800 effect frames), then the kill.
- No crash, hang or watchdog event.
- Boss rate 0.2498-0.2505 at 125 % and 0.4997-0.5000 at 50 %; 0 boss changes with the roll off.
- 0 changes in the 425-454 closed frames per fight.
- Kill: one heal orb, swarm cleared 60 frames later.
- Lag (game frames lost of the 1800):

| Speed | Lag range | Worst case |
|---|---|---|
| Roll off | 0.1-1.8 % | Creaking Skull with Medusa Heads and wind, 1.78 % |
| 125 % | 0.4-4.0 % | Great Armor with Winged Skeletons and wind, 4.0 % against 1.56 % off; Creaking Skull 2.89 % / 2.45 % against 1.78 % / 0.83 % |
| 50 % | 0.1-0.7 % | — |

- At most 26 of 46 room slots and 66 of 135 particles were in use.

**Kept in C:\Users\Admin\AppData\Local\Temp\claude\C--Users-Admin-AppData-Roaming-Claude-scratch-workspaces-7604a02f-d0ef-4d52-9a4f-b9f03f33a252-729c1ff6-7f1a-4b16-aab9-7d83dcc18051-scratch-2026-10-17-370241\1f619fe8-015e-4b51-b7f3-aed5848db49f\scratchpad\bs-impl\out**
- JSON: bosses.json, ruleset.json, mobs.json, popups.json, records.json, and explore\ (the entity graphs).
- Montages: shared-popups-montage.png (8 common copies, 16 rolled bosses, 8 unrolled bosses), shared-boss-fights-montage.png, ruleset-allplus-mid-montage.png.

## Gaps
- Not human-tested.
- The emulator runs keep the boss alive during the measured fight frames by writing its HP back when it drops below half. This is harness-only and has no effect on speed. Kills use the gym's bossHp 1 plus a simple bot.
- Lag at 125 % for every type in the ruleset (swarm enemies included) reached up to 4.0 % of frames (Great Armor with Winged Skeletons and wind, against 1.6 % with the roll off). The mild production roll rarely hits a boss and its swarm kind at the same time. The 12-update budget limits how many extra updates run, not their CPU cost, and Fuse's room 5:4 (three Great Armors) still runs at 50 % of frames at 125 %.
- Policy question, not done: DS_LINK_VERSION is still dv=4. The same dso= link with enemySpeed on now gives a different ROM (the four bosses take their type's roll). The third-play-test change before this one did not bump it either. src/core/version.ts says to bump on output changes; integration should decide on dv=5, which would touch the share tests and SHARE-LINKS.md.
- Waiting states count as fight. Great Armor stands in state 0:20 until Soma comes near, and Big Golem and Manticore wait in 0:0. In those states the fight bit is set and nothing is forced, so the roll applies there. Only the door freeze and the walk-in (plus 3 warm-up frames) are excluded. Room effects and swarms treat these states the same way.
- The four bosses' projectiles (breath, bones) keep their own speed, as for every rolled common enemy. The bosses attack more or less often; the projectiles do not fly faster or slower.
- Julius mode was not tested. The gate does not look at Julius mode, so these bosses would also be rolled there.
- The round-2 verifier scripts in tools/verify/r2 (r2-static.mjs, r2-emu-mobs.mjs, r2-emu-weapons.mjs) still expect the retired French entries 0x781-0x784 and an untagged boss. They are historical and were not updated. tools/verify/pt1 and tools/verify/diamond were updated.
- Big Golem's death state varied with where he died: 118 game frames in the comparison runs, over 400 in one exploration run. Base and rolled builds always matched each other.
