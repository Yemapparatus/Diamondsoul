# r2-weapon

## Summary
ROOT CAUSE of "the same Onikiri for the first 4 bosses" (found with evidence, fixed). The user played a -DSTEST build. I decoded aosrand_-1900016446_(csqol)_(ds)-DSTEST.gba from their Downloads folder, read-only. Its kill table: kill 1 "H Onikiri" (ATK 25), kill 5 "Combat Knife (dark)++" (ATK 59, which is ATT 72 with Soma's base 13). They reached the bosses with the gym's L+R chord. The gym's "go" sets BossFlags to the target's stage mask (early 0, mid 0x9C00, late 0x9C72) and bumps the epoch. The module took the kill number only from BossFlags (other counted bosses down), so every early boss was kill 1 and Headhunter was kill 5. The kill table itself never repeats (17 LowMid weapons for 10 kills). Reproduced in the emulator with the gym's own command on the ruleset ROM: RAM lastIndex was 0 at all four early bosses, then 4 at Headhunter, and the grant popups read Claymore x4 then Estoc (before-gymseq.json, out-before/grants-montage.png).

FIX (weapon_kill.asm): a new RAM byte WR_NEXTK (0x0203F35D) holds the kill number after the last grant since the last resync. A resync (load, soft reset, power-on) sets it to the number of counted bosses down. Kill index = max(counted bosses down that are not waiting for a grant, WR_NEXTK). The mirror uses E = max(popcount(f), WR_NEXTK + pending kills). Adopted flag edits keep pending kills. A normal game is unchanged: the two values agree, and reload or re-kill still gives the same weapon. Fake kills use the same rule.

GRAHAM: he was already in the mask. He now has his own switch, countGraham (default on), next to countJulius. The spoiler says "Julius and Graham count". Verified on the good path on the ruleset ROM (Kaizo Graham), both orders: the grant came 1887 frames after his flag, in the throne room, with no credits. On the bad ending the game goes to the credits first, so no weapon can come there (documented).

OP WEAPONS: always left out. The registry param excludeOp is retired (it keeps its slot for the link codec, and a non-default value in an old link warns).

VANILLA POOL: when Fuse weaponstat is Random or RandomExcludeStarter and the clean ROM is available, the engine restores every pool weapon (the schedule's tiers minus exclusions, plus anything the table drew) and the ROM starter from the clean ROM. Fields restored:
- attack (record +0x0A)
- element and heavy bits (+0x10, mask 0x21FE)
- name pointer (#123+i back to the vanilla string; Fuse's 0x0870E000 block is left in place, unused)
- both icon halves

Weapon icon ids count from 1: tile = id - 1, which is how Fuse's Fs works. I verified this: Fuse's marks for Milican's Sword (icon 0x49) and Great Sword (0x55) sit on tiles 0x48 and 0x54. A shared icon (Handgun / Silver Gun) is only restored when both weapons are in the pool. Nothing else is written: not the price at +4 (shopprice), not other weapons, not the name block.

New layout.json owned ranges: weaponTable 0x08505D3C+1652, weaponNames 0x08506D24+236, weaponIcons 0x081C7E08+7808. These are mirrored in ds-alloc-check and in the diamond-templates allowed owners. atkFloorPercent is retired as moot. poolFilter keeps it only as a pure helper for tests and verify tools. The spoiler lists the pool with vanilla ATK and every weapon restored, e.g. "Onikiri (was Onikiri (thunder)+, ATK 42 -> 25, icon)". No clean ROM gives a warning and the stats stay shuffled.

Docs updated (my sections only): DIAMONDSOUL.md (status row 14, ruleset row, defaults paragraph, section 14 rewritten with a "Play-test fixes" part), DIAMONDSOUL-DESIGN.md (2.7 note, 3.5 revision row, 5.3 overwrite rows, Q13), EMULATOR-TESTS.md row, fuse-logic.md §9/§19 icon note, README row, test-status.json note (status stays emulator-smoke, not human-tested). Changing layout.json changes every template's source hash, so I rebuilt all templates. `--check` reports up to date.

## Emulator
Headless mGBA 0.10.5, one emulator at a time.

Before the fix, ruleset gym ROM, seed 31337, QoL first: gym go to Creaking Skull, Manticore, Great Armor, Big Golem, Headhunter gave Claymore, Claymore, Claymore, Claymore, Estoc (flame)+. Every early boss started at BossFlags 0x0000 with RAM lastIndex 0, then Headhunter lastIndex 4. This is the same pattern as the user's report.

After the fix, ruleset seed 31337, both Fuse first and QoL first, plan ruleset (7 kills through the gym in a row, Graham on the good path):
- weapons: Onikiri, Claymore, Kaiser Knuckle, Baselard, Spear, Scimitar (Julius, k=8), Lance (Graham, k=9)
- seq checks distinct / increasing / fromTable all pass
- every kill: exactly one grant after the flag, the QoL reset first returned the previous grant, weapon owned
- Graham: grant 1887 frames after bit 0, in the throne room, no credits or sector-11 warp
- ram part (load resets WR_NEXTK, adopt, two-bit, gym edit) and fake part pass

Seed 2026, QoL first: 5 gym kills gave Broadsword, Lance, Combat Knife, Baselard, Estoc. This first failed once because the bot could not kill Double Headhunter with a weak marker weapon; gym sequences now use the strong-sword marker.

Equip-menu screenshots, both orders: 8 grants in a row after gym-style flag resets. Each shows a vanilla name and description, owned 1, and ATT = 13 + vanilla ATK (Onikiri 38, Claymore 45, Kaiser Knuckle 23, Baselard 32, Spear 30, Combat Knife 37, Cutall 33, Hammer 47).

Montages and JSON are kept in scratchpad/r2-weapon. All ROMs and savestates are deleted.

## Tests
- npx tsc -p tsconfig.json --noEmit: clean
- node tools/build-diamond.mjs --check: up to date (all templates rebuilt because layout.json changed)
- node tools/re/diamond/ds-alloc-check.mjs --rom <clean>: OK, no conflicts (weapon.records / weapon.namePtrs / weapon.icons are intentional overwrites)
- vitest (AOS_ROM, runner present, maxWorkers 1) tests/diamond-weaponPerKill.test.ts: 33/33. New tests:
-   - synthetic restore: pool and starter fields equal the clean ROM; shopprice price, non-pool weapons and Fuse's name block untouched; shared-icon rule; nameKept guard
-   - registry: countGraham added, atkFloorPercent and excludeOp retired
-   - killMask(true,false)=0x9c76
-   - OP never in the table, even with excludeOp 'off'
-   - real-ROM variants: CS2026 Fuse-first / QoL-first / no QoL, IronSoul any, CS2024 no Julius, CS2026 no Graham, DoorAllBosses. Only the allocation, markers, QoL literal and restored pool fields change; every table weapon equals vanilla
-   - DiamondSoul ruleset in both orders: pool and starter vanilla, every other weapon and 0x0870E000 block as Fuse left them
-   - emulator: vanilla + cs2026 smoke incl. Graham good path
-   - emulator regression, ruleset seed 2026 (QoL first, gym): five bosses via the gym's go in a row. Indices [0,1,2,3,4], 5 distinct vanilla-stat weapons, QoL reset gives the previous one each time
- vitest tests/diamond-all.test.ts 15/15, tests/diamond-gym.test.ts 12/12 (maxWorkers 1)
- vitest 2 workers: diamond-framework, diamond-review, diamond-ruleset, diamond-pipeline (golden, both orders), diamond-share, core-presets, diamond-ui, diamond-card-dom, diamond-card-public, diamond-enemySpeed, diamond-roomEffects all pass; diamond-templates 9/9 after adding the three allowed owners
- npx vite build OK; PUBLIC_BUILD=1 npx vite build OK; npm run build:public refuses (exit 1)

## Known gaps
- Not human-tested. Real SRAM save/load and soft resets in a real playthrough without the gym were not run. The load path is covered only by the RAM scenario (GameTime back -> resync, WR_NEXTK reset).
- Graham's bad ending goes to the credits before any safe frame, so no weapon comes there. The gym's late loadout does not satisfy Fuse's BookSouls check, so a gym Graham kill ends this way unless the right souls are equipped. Only the good path was verified.
- With pool 'escalate' or 'any', the vanilla restore covers many more weapons ('any' undoes Fuse's weapon stat shuffle for every weapon except the starter's exclusion rule, bans and OP). Pool weapons found in the castle as pickups now also have vanilla stats. Both are documented consequences of 'exempt the entire starting pool'.
- Without the clean ROM (an input that is not the clean USA ROM), the restore cannot run: the stats stay shuffled and a warning is shown.
- Retiring excludeOp/atkFloorPercent: old links that set non-default values open with a 'made before a DiamondSoul change' warning. tools/verify/diamond/build-roms.mjs still sets them, which is harmless because normalization resets them.
- Observation for the Double Headhunter owner: in the ruleset Headhunter fight, the equipped weapon changed to the mirror weapon mid-fight (fight bit on, before BossFlags bit 4). It looks like a QoL gear reset at the first Headhunter's death. In normal play the mirror equals the current DS weapon, so nothing visible changes. It only showed because the harness puts a marker weapon in Soma's hands. Not investigated.
- The QoL-first default is another package's change. My tests pin the patch order explicitly where it matters (the CS2026 Fuse-first variant now has order 'fuse-then-qol').
