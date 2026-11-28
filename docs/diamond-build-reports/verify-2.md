# verifier 2

Window-free emulator tests (mGBA 0.10.5 runner) of the integrated DiamondSoul layer turned up no crash, hang, softlock, effect outside a boss fight or garbled graphics in anything DiamondSoul does. That covers about 1,000 boss fights on 31 test ROMs:
- each mod alone and every mod at once;
- vanilla, CopperSoul2026 + QoL + softcore, Fuse Area boss shuffle with 3 seeds, AreaExpert / Double Chaos, and variants with every non-default switch;
- paths: random and idle soaks (3600 frames, plus 30000-frame runs), pause and menus, death -> game over -> continue / new game, softcore reload, soft reset, kill -> leave -> come back, kill chains through 9 bosses in one session, the Chaos phase change, a production build without the gym, and room tours over 160-180 rooms with speed rolls set to all-plus and all-minus.

Every anomaly that first looked like a failure was either a harness limit (a weak bot, a soul-get box freezing entities, god mode not surviving one hit above max HP) or vanilla / Fuse behaviour reproduced on a gym-only ROM.

Real findings:
1. **Weapon per kill:** the engine reads weapon ATK as a u16. Burtgang shows as ATK 306 instead of 50, and the under-50%-ATK filter is wrong for it. Fix: rd8.
2. **Gym B toggle:** turning hooks off during the Julius twin phase lets Julius's defeat play while the twin keeps fighting (test builds only).
3. **Speed spoiler:** says '1 faster, 97 slower of 97 types' when bosses are left out and Graham is forced faster.
4. **Graham's gym Up:** his first form gets HP back at its 0xE0 phase, so Up has to be pressed again per form. This is game behaviour; it needs a doc note.
5. **Coverage gap:** the weapon grant after Graham on the good-ending path is still unverified. With the gym loadout his kill always leads to the bad ending, where the grant correctly waits.

Scripts are in tools/verify/diamond/: build-roms.mjs, emu-lib.mjs, emu-skeptic.mjs (scenarios soak-random, soak-idle, kill, pause, death, softreset, transit, roam, chain, rekill, realkill), run-matrix.mjs, emu-tour.mjs, print-weapons.mjs and the probe-*.mjs files (probe-toggle, probe-testhp, probe-graham-weapon, probe-prod, probe-chaos1, probe-death, probe-dh-death).

Results (jsonl and montages) are in scratchpad/vds/{p1,p2,p3,long,tour*,prod}. Kept ROMs: v-all, v-gym, cs-soft-all, v-variants1/2 and cs-variants1, with a .json sidecar for every build. Scratch use was trimmed to about 120 MB, and no runner process is left running.

## DS-EMU-1 [low] (weaponPerKill engine (src/engines/diamond/mods/weaponPerKill.ts:124, readWeapons)) The engine reads weapon ATK as a u16, so Burtgang's ATK comes out as 306 instead of 50, and the 'skip weapons below X% of their normal ATK' filter is wrong for it
readWeapons does `atk: rd16(rom, rec + 0x0a)`. In DSVEdit's WEAPON_FORMAT (research/DSVEdit-master/constants/aos_constants.rb:288), ATK is 1 byte at +0x0A and DEF is 1 byte at +0x0B. Burtgang (id 14, record bytes 32 01 = ATK 50, DEF +1) is the only weapon with a non-zero DEF byte, on the clean ROM and on the cs-soft-all, area-all-4242 and expert-all outputs. Reproduce with `node tools/verify/diamond/print-weapons.mjs <clean ROM> 14`, which prints 306. Spoiler of v-variants2 (pool escalate, byBoss) shows: 'Headhunter Burtgang (ATK 306)'. Burtgang (0x0E) is in Fuse's RandMid tier, the escalate kills 5-7 and RandAny, so the atkFloorPercent check computes (256 + finalAtk) / 306. If Fuse's weapon-stat rando cuts Burtgang to ATK 1, it is still kept (257/306 = 84%), which breaks the user's rule to skip weapons under 50% of their vanilla ATK. CopperSoul2026 (RandLowMid) does not contain Burtgang, so the default preset is not affected.

Fix: Use `rd8(rom, rec + 0x0a)` for ATK. Add a unit test that the clean ROM gives Burtgang ATK 50 and that a Fuse output with Burtgang's ATK byte lowered is filtered.

## DS-EMU-2 [low] (Boss gym hook-off toggle + Second Julius (test builds)) Turning the hooks off with the gym's B (or mailbox toggle 0) while the twin is alive lets Julius's defeat play out, and the twin keeps fighting after the fight has ended
ROM v-all.gba (every mod + gym). Run `node tools/verify/diamond/probe-toggle.mjs --rom <v-all.gba> --out <dir> --target julius`. Gym to Julius, set his HP to 480; the twin spawns (uid 0x3D, 500 HP). Toggle hooks off (hookOff 0xFFFE, hookMask 0x0001), then hit Julius: BossFlags becomes 0x9C76 at frame 1504 and Julius enters 0xF0 (his defeat state) while the twin is still alive (s9, 188 HP). 600 frames later the fight bit is off (doors open) and the twin is still alive (s2, 188 HP). After toggling the hooks back on, the twin stays (jt phase 2/2) and attacks until the player kills it (jt then 3/7). DIAMONDSOUL.md says only that B 'releases him'. It does not say that the twin outlives the fight, which can confuse a human tester doing the B side-by-side comparison.

Fix: While a twin exists, keep the 1-HP hold in the entity's on-damaged wrapper (it does not depend on the frame hook), or have the toggle remove the twin (death flicker) when it switches hook 4 off. At minimum, document the behaviour in the gym section.

## DS-EMU-3 [low] (enemySpeed spoiler (src/engines/diamond/mods/enemySpeed.ts:469)) With bosses excluded and 'Graham always faster' on, the spoiler counts more changed types than eligible types
v-variants2.json spoiler (profile allminus, includeBosses off, grahamSpeed 25) reads: 'Enemy speed (allminus (test): every type -50 %; bosses left out): 1 faster, 97 slower of 97 types'. 'plus' counts Graham's forced class, but 'eligible' = eligibleTypes(false) leaves out the bosses, so the line says 98 of 97.

Fix: Leave the forced Graham class out of the plus/minus counts (it already has its own Graham line), or add it to the denominator when it is forced.

## DS-EMU-4 [low] (Boss gym 'Up' (test HP) in Graham's fight, docs for human testers) One press of Up does not shorten Graham's fight: his first form gets HP back when it enters its 0xE0 fireball phase
ROM v-gym.gba (gym only). Run `node tools/verify/diamond/probe-testhp.mjs --rom <v-gym.gba> --targets graham --chord`. L+R and Up set the core and the first form (0x080D42A9) to 50 HP. After the bot's hit the first form goes to state 0xE0 (FUN_080D4860: spinning fireballs every 160 frames) with HP back at about 1100-1500, and the fight goes on for 20000 frames. With Up sent again every 300 frames while HP > 50 (--resend 50), the second form appears and is beaten (BossFlags bit 0 at frame 9144). This is how the game works, not a DiamondSoul bug, but the gym docs say Up sets the boss to its test HP.

Fix: In docs/DIAMONDSOUL.md 'Loadouts, boss flags and test HP' / Graham, say that Up has to be pressed again after each form change. Alternatively, have the gym re-apply the test HP when a new 0x6F form appears.

## DS-EMU-5 [low] (weaponPerKill + Graham (coverage gap)) The weapon grant after Graham on the good-ending path is still unverified; on the gym loadout his kill goes to the bad ending, where the grant waits forever
ROM v-all.gba and cs-soft-all.gba (CopperSoul2026, grahm=BookSouls) with the gym's late loadout: probe-graham-weapon.mjs and the kill scenario. BossFlags bit 0 gets set, then the warp to 11:23 happens. wk.pending stays 1 and wait counts up to more than 3300 frames, because the boss-context gates stay at 0x1C (the event bit is on, GlobalFlags 0x02012221). The game then goes to game state 6 (credits / bad ending). This matches the design (no grant during events), but the good path (warp to the Chaotic Realm with the required souls) was never reached by any bot.

Fix: Add one emulator run with the required Graham souls equipped (or Fuse grahm satisfied through RAM) and check that the grant arrives after the warp. Until then, keep Graham marked unverified in test-status.json.

## Passed
- Built 31 test ROMs through the project's own pipeline (tools/verify/diamond/build-roms.mjs; output only in scratchpad/vds): each of the 14 mods alone (+ gym, god off at boot), every mod at once on vanilla, CopperSoul2026+QoL+softcore, Fuse Area seeds 4242/9001/31337 (boss shuffle), Fuse AreaExpert (Double Chaos), two all-non-default-switch variant ROMs (vanilla) and one more on CS2026+QoL-first, speed allplus/allminus (vanilla and CS), and a production-like 'DiamondSoul (test)' ROM without the gym
- Phase 1 (every mod on, 5 ROMs x 12 boss targets): random-input soaks (3600 frames), idle soaks, pause/menu (pause menu, equip, bestiary, SELECT map), death -> game over -> continue / new game, soft reset -> continue, kill -> idle -> walk out -> idle in the next room -> walk back, door in/out. No crash, hang or reset; DS magic and canary intact; no DS-spawned entity and no active room effect outside a boss fight
- Phase 2 (each mod alone + gym-only baseline): soak / kill / death / pause on the relevant bosses. No watchdog event, no leak
- Phase 3 (variant and Double Chaos ROMs): DVD 4 px/frame spikes-only, eye box, flash; 2 extra snakes at 2950 HP (spawned 2, ending reached); allplus budget 46; windy+bouncy together, warm-up 0, per-entry rolls; swarm max 4 / reserve 4 / no clear; Double Headhunter 100% below-50 single-reward off; Death hardest; Graham +100%; Julius twin 3000/3000; weapon roll/any; and variants2 (refill mode, allminus, warm-up 600, stopAtKill off). No crash or hang
- Long soaks, 30000 frames: Great Armor (a real-damage kill by the random bot, Lance granted, then wandering through neighbouring rooms with no leak), Legion, Chaos core with DVD, Julius, Headhunter; idle on Creaking Skull (117 swarm spawns, never above the cap of 3), Manticore, Big Golem, Death, Balore
- QoL softcore: dying in each of the 9 auto-saved boss fights reloads into the boss room and every module re-arms (swarm wait -> active, Double Headhunter copy back at 779 HP, room effect after the warm-up); a re-kill after soft reset + continue gives the same weapon with exactly one grant (6 bosses)
- Kill chain in one session with flags kept (9 bosses on cs-soft-all; 7 on area-4242 and expert): every kill grants exactly the kill-table weapon for kill k, including the QoL gear reset + mirror; no stale module state from the previous fight
- Room tours (160-180 rooms each, 400 frames of random input) on v-gym, v/cs speed allplus and allminus, v-all, cs-soft-all, area-all-4242 and expert-all: no watchdog event and no DS effect or spawn outside boss fights. Slot and particle peaks (7:19 46 slots, 9:1 about 107 particles) are the same on gym-only ROMs
- Production-like ROM (no gym), reached through RAM warps: all 12 fights ran 2400 frames with hook mask 0x0176, the mailbox untouched, and effects active exactly as configured
- Chaos phase 1 -> phase 2 transition with every mod on: DVD movement and the room effect resume, no crash
- Gym toggle during a swarm fight: after the kill with hooks off, the swarm and room effect are stopped and cleared as soon as hooks come back
- Montage review: swarm sprites and colours, Double Headhunter copy, moving Chaos core, endings, menus. No garbled graphics seen
- Checked and found NOT to be DiamondSoul problems (each reproduced on a gym-only ROM): Fuse boss-shuffle door ping-pong out of 3:19 (area seed 31337), the Chaos ending filling 46/46 room slots, dying to Chaos -> special sequence -> game state 6, Graham's bad ending without the required souls, 1-2 px door push-out drift; plus the known god-mode-vs-one-hit-over-max-HP death on AreaExpert
