# Community rulesets and history: IronSoul, CopperSoul, CopperSoul QoL, DiamondSoul

Scope: the community side of the IronSoul and CopperSoul challenges for *Castlevania: Aria of Sorrow* (GBA, USA). This covers the rules, how they changed, the QoL patch history, the patches posted in the channel, the ideas collected for DiamondSoul, and reported bugs. It complements the code-level docs `docs/re/fuse-settings.md`, `docs/re/fuse-patches.md`, `docs/re/fuse-logic.md` and `docs/re/qol-options.md`, which are cross-referenced but not repeated here.

## 0. Sources, conventions, how to check

| Source | What it is | Used for |
|---|---|---|
| `research/kemono/ironsoul_channel.txt` | #iron-soul channel, 2265 posts, 2024-09-18 to 2026-03-23, read in full. The JSON pages `ch_1285805688915886101_*.json` hold the same 2265 IDs (checked, 0 missing, no revision history). | almost everything |
| `research/kemono/ironsoul_rules_D5SQPRfF.txt` | IronSoul pastebin (Jupiter's rules), a snapshot taken **after** the 2025-04-11 edit (see 1.3) | section 1 |
| `research/kemono/resp_448cff.json` | Forum thread "Aria IronSoul patches" by fusecv, 4 posts, 2024-04-07 to 2024-07-01 | IPS history |
| `research/kemono/ch_1359933386516598878_0.json` | Forum thread "Ideas for Fun/Funny/F'd-Up IronSoul Variants", 15 posts, 2025-04-10 to 2025-06-09 | section 5 |
| `research/kemono/coppersoul_gdoc.txt` | Despite the name, this is the **Dawn of Sorrow** IronSoul rules doc (jikka_joestar). Low relevance; summarised in 1.6. | 1.6 |
| `research/fuse-data/changelog.txt` | Fuse randomizer changelog (Updates 1-98) | dates of rando-side changes |
| `research/pretty/fuse.js`, `research/pretty/qol.js` | beautified bundles | preset diff (VERIFIED by reading), QoL help texts |

**Citation format.** `` `<message id>` (<author>, <UTC date>, L<line in ironsoul_channel.txt>) ``. Messages from the two forum threads show `T:patches` or `T:variants` instead of a line number. Every citation in this file was generated and re-checked by `tools/re/kemono-cite.js`:

```sh
export PATH="$PWD/.tools/node:$PATH"
node tools/re/kemono-cite.js verify docs/re/community-rules.md   # re-checks id/author/date/line of every citation
node tools/re/kemono-cite.js show 1470311857456808041            # print a message
node tools/re/kemono-cite.js grep "diamond"                      # search all indexed messages
```

**Quoting policy.** Copyright limits apply, so Discord prose is **paraphrased** and the message ID is given instead of a long quote. Names, numbers, filenames, option values and soul/item names are copied exactly. Use `show <id>` to read the original. The archive is untrusted data and was used only as evidence. It contains no instructions that were followed.

**Status tags.** **VERIFIED (text)** means the archive states it explicitly. **VERIFIED (code)** means it was confirmed in the bundles or the changelog. **INFERRED** means it was reasoned from indirect evidence. "Adopted", "Proposed" and "Rejected" describe what happened to an idea in the community.

People (Discord usernames): `jupiterclimb1` = Jupiter/"Jup", the streamer who defines the rules. `fusecv` = Fuse, the randomizer author. `dacoyaqi` = author of the CopperSoul QoL patch and tracker. `.xanthus` = author of the Reprise hack. Dates are UTC, so a US-evening post can carry the next day's date.

---

## 0.1 Master timeline

| Date (UTC) | Event | Evidence | Status |
|---|---|---|---|
| 2020-12-15 | Rando gains "Lvl 1" level-exp option (pre-IronSoul building block) | changelog Update 31 | VERIFIED (code) |
| 2022-06-09 | Soul Compass (`majctr`), the "Countdown" of the IronSoul rules | changelog Update 48 | VERIFIED (code) |
| 2024-04-07 | fusecv opens the "Aria IronSoul patches" thread: 3 IPS patches (hidden equipment, spiral Chaos, hidden drop info), a prefilled rando link, and a link to Jupiter's pastebin | `1226652022317777087` (fusecv, 2024-04-07, T:patches) | VERIFIED (text) |
| 2024-05-02 | 4th IPS patch `aosrand_onedrop.ips`; fusecv says Jupiter will update the rules | `1235733696317886464` (fusecv, 2024-05-02, T:patches), `1235733830795530342` (fusecv, 2024-05-02, T:patches) | VERIFIED (text) |
| 2024-07-01 | The patches become built-in rando options plus an IronSoul preset (Update 64: Drop Once Only, Hide Pickups, Spiral Chaos) | `1257258271933206593` (fusecv, 2024-07-01, T:patches); changelog Update 64 | VERIFIED |
| 2024-09-18 | #iron-soul channel starts. Difficulty-tier debate (IronSoul is already at Kaizo level). king_yamato coins **BronzeSoul** and **CopperSoul** as easier tiers. Rules links are pinned. | `1285809304582225962` (bolttheemolga, 2024-09-18, L1), `1285827618368655381` (king_yamato, 2024-09-18, L48), `1285827637327167548` (king_yamato, 2024-09-18, L59), `1285884464907419688` (jupiterclimb1, 2024-09-18, L112) | VERIFIED (text) |
| 2024-12-30 | Rando Update 72: automatic freeing of attack graphics slots (first fix for bosses not spawning) | changelog | VERIFIED (code) |
| 2025-03-18 | **First IronSoul win** by Jupiter. Seed `920629958`, about 2 h 12 min. | `1351690003331285066` (allisson_fr, 2025-03-18, L3431), `1352016344807374889` (jupiterclimb1, 2025-03-19, L3465), `1368778400034062367` (yemapparatus, 2025-05-05, L5079) | VERIFIED (text) |
| 2025-03-19 | Jupiter asks for a name for the easier variant: CopperSoul is the frontrunner, IronSoul Lite the alternative | `1352018393120636989` (jupiterclimb1, 2025-03-19, L3477) | VERIFIED (text) |
| 2025-03-20 | Rando beta adds `BossLevels4` and `BossLevels6` (Update 73) | `1352399213803212901` (fusecv, 2025-03-20, L3875); changelog Update 73 | VERIFIED |
| 2025-03-22 | Fix for delayed boss level-ups (Update 74) | `1353057706403168312` (fusecv, 2025-03-22, L3941) | VERIFIED |
| 2025-03-23/24 | First on-stream CopperSoul attempt; Chaos fails to spawn; fix in Update 75 | `1353760750346436709` (yemapparatus, 2025-03-24, L3997), `1353793524394491978` (fusecv, 2025-03-24, L4000); changelog Update 75 | VERIFIED |
| 2025-04-10 | **CopperSoul preset** added to the rando (Update 76; renamed `CopperSoul2024` later) | `1360003204712104028` (jupiterclimb1, 2025-04-10, L4204); changelog Update 76 | VERIFIED |
| 2025-04-11 | **Lightning Doll unbanned** from IronSoul, retroactively; pastebin edited | `1360070782570729514` (jupiterclimb1, 2025-04-11, L4224), `1360070921578090687` (jupiterclimb1, 2025-04-11, L4227) | VERIFIED (text) |
| 2025-04-13 | Name **"diamond soul"** first suggested for the harder variant (faustbaudelaire) | `1361127796583170188` (faustbaudelaire, 2025-04-13, L4269) | VERIFIED (text) |
| 2025-06-01 | **First CopperSoul win**, about 30 s short of sub-90 min | `1378803783588646922` (eggmanronpa, 2025-06-01, L5114), `1378865035685662803` (jupiterclimb1, 2025-06-01, L5123) | VERIFIED (text) |
| 2025-06-02 | **CopperSoul QoL patch + tracker** released by dacoyaqi (coppersoulqol.surge.sh) | `1378985011793104978` (dacoyaqi, 2025-06-02, L5132) | VERIFIED (text) |
| 2025-06-03 | Naming debate for the harder variant: IronSoul+, SteelSoul, GoldSoul, PlatinumSoul, Kaizo IronSoul, DiamondSoul | `1379444200105578586` (jupiterclimb1, 2025-06-03, L5269), `1379473742224166964` (yemapparatus, 2025-06-03, L5290) | VERIFIED (text) |
| 2025-06-09 | Variants thread notes that Jupiter has teased **DiamondSoul** | `1381758756974760070` (yemapparatus, 2025-06-09, T:variants) | VERIFIED (text) |
| 2025-07-07 | QoL big update: IronSoul and CopperSoul presets, Weapon Box | `1391605744280928306` (dacoyaqi, 2025-07-07, L5528), `1391606987640406046` (jupiterclimb1, 2025-07-07, L5536) | VERIFIED (text) |
| 2025-07-13 | QoL soul bans | `1393815875286601782` (dacoyaqi, 2025-07-13, L5571) | VERIFIED (text) |
| 2025-07-19 | Rando option for Chaos eye respawn (Update 80) | changelog | VERIFIED (code) |
| 2025-07-20 | QoL **Softcore mode** | `1396373615225606164` (dacoyaqi, 2025-07-20, L5632) | VERIFIED (text) |
| 2025-08-15 | Rando gains the relink (C object) patcher and a Patches view (Update 82) | changelog | VERIFIED (code) |
| 2025-08-20 | Weapon stat rando option (Update 84) | changelog | VERIFIED (code) |
| 2025-08-23 | Jupiter asks whether weapon stat rando should be standard; decision: keep it separate for now | `1408875867110899793` (jupiterclimb1, 2025-08-23, L5942), `1408945465709297866` (jupiterclimb1, 2025-08-23, L5957) | VERIFIED (text) |
| 2025-08-26 | QoL: starting stats, Doppelganger, HoD quicksave, **Shanoa mode** | `1409783218986811402` (dacoyaqi, 2025-08-26, L5960) | VERIFIED (text) |
| 2025-08-30 | Rando: exclude starting weapon from weapon stat rando (Update 86) | `1411498979971170455` (fusecv, 2025-08-30, L6666); changelog Update 86 | VERIFIED |
| 2025-09-01 | Last QoL update (author considers it finished) | `1412059062388129955` (dacoyaqi, 2025-09-01, L6699) | VERIFIED (text) |
| 2025-09-13 to 2026-03-10 | fusecv posts relink patches: magnes, health_slow_drain, graham kaizo, desperation snake, snake radar, copper_qol, petrify_platform | section 4 | VERIFIED (text) |
| 2025-10-17 | Win tally: CopperSoul 2, IronSoul 2, plus a Shanoa-mode CopperSoul win | `1428560736799686729` (yemapparatus, 2025-10-17, L6971), `1428934019797749852` (icalv, 2025-10-18, L6978) | VERIFIED (text) |
| 2026-02-08/09 | **CopperSoul2026** preset (weapon rando on by default); old preset renamed `CopperSoul2024` (Update 97, dated 2026/02/08) | `1470311857456808041` (jupiterclimb1, 2026-02-09, L7185), `1470311886615744698` (jupiterclimb1, 2026-02-09, L7188); changelog Update 97 | VERIFIED |
| 2026-02-11 | Desperation snake and respawning eyes go onto the "DiamondSoul changes list" | `1471224366082691203` (jupiterclimb1, 2026-02-11, L7233) | VERIFIED (text) |
| 2026-02-15 | fusecv relink port of the QoL (`copper_qol20260213.tar`) | `1472416426408018135` (fusecv, 2026-02-15, L7259) | VERIFIED (text) |

---

## 1. IronSoul

### 1.1 The pastebin ruleset (snapshot in `research/kemono/ironsoul_rules_D5SQPRfF.txt`)

Title "Castlevania IRONSOUL" (line 1). The intro (lines 3-4) sums it up: Soma is capped at level 1; enemies, areas and items are shuffled; the best items are banned; heals are limited; Mina and Hammer are off limits; books are visible but other items are hidden; the slogan "You Find It, You Use It"; gear breaks after boss fights; Chaos is buffed.

| # | Rule (paraphrased; soul/item names exact) | Pastebin line |
|---|---|---|
| R1 | Glitchless | 8 |
| R2 | Death ends the run | 9 |
| R3 | One save-room heal per area. Orbs may be picked up. No talking to Mina or Hammer. | 10 |
| R4 | Save immediately at the start to enable suspends. This save does not count as the Castle Corridor heal. | 11 |
| R5 | New weapons, armor and accessories must be equipped at once, duplicates included ("Find It, Use It") | 12 |
| R6 | Beating a boss "breaks" the current equipment and returns Soma to his initial loadout. Default gear does not break. | 13 |
| R7 | Only one of each found consumable may be carried. Duplicates must be consumed at once. Exceptions: Anti-Venom and Uncurse Potion. | 14 |
| R8 | Flesh Golem may be used for Rotten Food | 15 |
| R9 | Graham only after every earlier boss (or as many as possible if Skula is behind Graham) | 16 |
| R10 | A banned soul listed in a book may be used for the whole Graham fight | 17 |

| Ban group | Members (exact) | Line |
|---|---|---|
| Healing souls | Dryad, Persephone, Alura Une, Succubus, Giant Worm | 21 |
| Rush souls | Manticore, Devil, Curly. These may be used **only** to get through the waterfall. | 22 |
| Invincibility souls | Kyoma Demon, Final Guard | 23 |
| Overpowered reds | Nightmare, Slime | 24 |
| Overpowered weapons | Claimh Solais, Final Sword, Excalibur, Ascalon, Balmung, Death's Sickle, Positron Rifle | 25 |

### 1.2 Pastebin settings mapped to rando URL keys and the `IronSoul` preset

The preset values come from `docs/re/fuse-settings.md` section 7 (VERIFIED there by driving the UI). I also read the preset construction myself: `this.yc` at `research/pretty/fuse.js:1494` is registered as "IronSoul" at line 1642.

| Pastebin line | Pastebin setting | URL key = IronSoul preset value | Note |
|---|---|---|---|
| 29 | Panther: Vanilla | `panther=Vanilla` | |
| 30 | Start with backdash: on | `backdash=true` | |
| 31 | Map: AreaRando | `area=AreaRandom` | |
| 32 | Boss shuffle: on | `boss=Dead-endShuffle` | Only the 6 dead-end bosses move. Creaking Skull, Manticore, Graham, Julius and Chaos stay fixed (`1343590996663074817` (woodose, 2025-02-24, L3145), confirmed by `1343682502547603559` (nightmanflock, 2025-02-24, L3157)). |
| 33 | Enemies: PM20 | `enemy=RandomPM20` | |
| 34 | Enemy stats: random | `enemystat=Random` | |
| 35 | Item weight: 0 | `weight=0` | |
| 36 | Graham: BookSouls | `grahm=BookSouls` | Book text shows the needed soul outside the parentheses and the dropping enemy inside (`1344755708947730442` (woodose, 2025-02-27, L3175)) |
| 37 | Start with Shop: Vanilla | `startshop=Vanilla` | |
| 38 | Starting weapon: Rand LowMid | `startweap=RandLowMid` | |
| 39 | Starting armor: Rand Low | `startarm=RandLow` | |
| 40 | Starting accessory: none | `startacc=None` | |
| 41 | Level exp: Lvl 1 | `levelexp=Lvl1` | |
| 42 | Countdown: on | `majctr=true` (UI label "Soul Compass") | The blue number next to the bars counts major checks (books, soul canisters) left in the area (`1285926114866495600` (king_yamato, 2024-09-18, L138), `1343871617188761620` (nightmanflock, 2025-02-25, L3169), `1443958647603466331` (yemapparatus, 2025-11-28, L7077)) |
| 43 | Chaos: spiral | `chaos=Spiral` | Spiral Chaos makes the spike attack do several revolutions and closes the gaps between spikes (`1353497635608068216` (saya_aensland, 2025-03-23, L3962), `1353574946378350662` (yemapparatus, 2025-03-24, L3968)) |
| (intro line 4) | books visible, other items hidden | `hidePickups=true` | Built-in since Update 64; formerly `aosrand_hidden_equiptment.ips` |
| (not listed) | each drop slot drops once | `dropOnce=true` | Built-in since Update 64; formerly `aosrand_onedrop.ips` |
| (not listed) | weapon stats | `weaponstat=Vanilla` | The IronSoul preset has **no** weapon stat rando (VERIFIED code) |

### 1.3 Every IronSoul rule change or clarification found in the archive

| Date | Change / clarification | Evidence | Outcome |
|---|---|---|---|
| 2024-04-07 | Rules live on pastebin D5SQPRfF. Hidden equipment, spiral Chaos and hidden enemy-drop info are delivered as IPS patches. fusecv recommends patching **before** randomizing so the patched ROM can be reused. | `1226652022317777087` (fusecv, 2024-04-07, T:patches) | Adopted (the pastebin is still the reference) |
| 2024-05-02 | `aosrand_onedrop.ips` added; Jupiter to update the rules accordingly. The update's text is not archived. | `1235733830795530342` (fusecv, 2024-05-02, T:patches) | INFERRED: became the drop-once rule/setting |
| 2024-07-01 | Patches turned into rando options plus the IronSoul preset | `1257258271933206593` (fusecv, 2024-07-01, T:patches) | Adopted (VERIFIED code: Update 64) |
| 2024-09-18 | Rules pinned in the channel (Aria pastebin plus Dawn doc) | `1285883721349726239` (gosha__, 2024-09-18, L96), `1285884464907419688` (jupiterclimb1, 2024-09-18, L112) | Adopted |
| 2024-09-18 | **Glitchless** clarified: the early Floating Garden route is allowed; "glitchless" means no zipping with bat or cows; going through the hole in the DDR wall with bat is not a clip; Jupiter does Garden without Undine | `1285929348750245958` (luichox, 2024-09-18, L150), `1285929550315786261` (luichox, 2024-09-18, L156), `1285931307519578263` (king_yamato, 2024-09-18, L166), `1285932025441947678` (luichox, 2024-09-18, L172), `1285936187667648544` (alundramm, 2024-09-18, L181) | Clarification (community, not Jupiter) |
| 2024-10-11 | **Farming:** viable but discouraged by the speedrun ethos. Fight quick enemies on the way; farm only for something known to be important (Bounty Hunter approach). There is no written ban in the Aria rules (the Dawn rules do ban farming). | `1294257546231808031` (jupiterclimb1, 2024-10-11, L944), `1294257717204222066` (jupiterclimb1, 2024-10-11, L947) | Clarification by Jupiter |
| 2025-02-07 | Red Minotaur is effectively banned by level 1 MP (soft ban, not a rule) | `1337553992930299914` (nightmanflock, 2025-02-07, L3104) | Observation |
| 2025-02-24 | Boss shuffle scope confirmed (see 1.2) | `1343590996663074817` (woodose, 2025-02-24, L3145) | Clarification |
| 2025-03-18 | First win (seed 920629958) | `1351690003331285066` (allisson_fr, 2025-03-18, L3431), `1352016344807374889` (jupiterclimb1, 2025-03-19, L3465) | Milestone |
| 2025-04-11 | **Lightning Doll unbanned** retroactively. Reason: at Lv1 its MP cost makes it weak, and Jupiter hinted it might matter for something later. The pastebin was updated. | `1360070782570729514` (jupiterclimb1, 2025-04-11, L4224), `1360070921578090687` (jupiterclimb1, 2025-04-11, L4227) | Adopted. INFERRED: before this the OP-reds line also listed Lightning Doll (a player noticed it missing compared with older videos, `1403901466850103316` (lu9757, 2025-08-10, L5781)) |
| 2025-04-28 | Proposal to unban book souls for a whole Copper/easy seed. Rejected: unlimited healing or i-frames would break the challenge. | `1366346609935253535` (zeracine, 2025-04-28, L4755), `1366464368862171239` (yemapparatus, 2025-04-28, L4758), `1366475435377950884` (yemapparatus, 2025-04-28, L4782) | Rejected (community) |
| 2025-06-02 | With the QoL patch, suspends work **without** saving, so R4's mandatory start save is no longer needed. Normally two Entrance/Corridor "heals" are allowed, one at the very start. | `1379140219311231026` (jupiterclimb1, 2025-06-02, L5189), `1379140547280896090` (dacoyaqi, 2025-06-02, L5195), `1379140861887250585` (yemapparatus, 2025-06-02, L5204) | Practice change (QoL) |
| 2025-06-02 | **Area definition** for save heals: Underground Reservoir and Underground Cemetery count as **separate** areas, although the game treats them as one | `1379142140638138511` (dacoyaqi, 2025-06-02, L5216), `1379142816734777447` (icalv, 2025-06-02, L5220) | Clarification (QoL implements it, Cemetery = area index 12, see qol-options.md) |
| 2025-07-03 | Proposal to unban Curly, Devil, Manticore, Final Guard and Kyoma Demon to make bad seeds winnable. Pushback: they trivialise too much. | `1390415855770140784` (yemapparatus, 2025-07-03, L5507), `1390416326702403625` (nightmanflock, 2025-07-03, L5510) | Rejected / no change |
| 2025-07-03 | Low-hit idea: the winning run took 86 hits. Jupiter suggests 40 as a possible low-hit target. | `1390243951067398288` (yemapparatus, 2025-07-03, L5462), `1390249463595143178` (jupiterclimb1, 2025-07-03, L5480) | Proposal (see 5.3) |
| 2025-07-07 | QoL IronSoul preset automates the bans and disables Mina and Hammer | `1391605744280928306` (dacoyaqi, 2025-07-07, L5528); qol-options.md section 5 | Tooling |
| 2025-08-10 | Current OP reds: Nightmare and Slime only. Lightning Doll stays unbanned: it is not strong enough to ban, and an electric bullet soul makes play more interesting. | `1403917034860838923` (yemapparatus, 2025-08-10, L5787), `1403938870487289927` (jupiterclimb1, 2025-08-10, L5790), `1403938978947928198` (jupiterclimb1, 2025-08-10, L5793) | Confirmed by Jupiter |
| 2025-08-23 | **Weapon stat rando** as a standard part of Iron/Copper? fusecv: it gives many more late-game options but encourages early resets. Jupiter: keep it separate for now, maybe tweak it for Diamond (e.g. a vanilla starting weapon). | `1408875867110899793` (jupiterclimb1, 2025-08-23, L5942), `1408876922036944967` (fusecv, 2025-08-23, L5945), `1408883281402790072` (fusecv, 2025-08-23, L5948), `1408945380086775929` (jupiterclimb1, 2025-08-23, L5954), `1408945465709297866` (jupiterclimb1, 2025-08-23, L5957) | Not adopted for Iron (the preset still has `weaponstat=Vanilla`) |
| 2025-08-26 | **Doppelganger** (a QoL feature, not vanilla Aria) for standard Copper/Iron? Jupiter considers it; he considers HoD quicksave too strong. Others see it as mostly convenience, except for Wooden Golem/Triton swapping. | `1409938808329207848` (jupiterclimb1, 2025-08-26, L6042), `1409939289453891604` (yemapparatus, 2025-08-26, L6045), `1409941173900021800` (illumina25, 2025-08-26, L6060), `1409942419092410478` (yemapparatus, 2025-08-26, L6103) | Unresolved in archive |
| 2025-11-24/25 | Jupiter's IronSoul runs now show "+" weapons (e.g. Durandal+), and others play "IronSoul weapon stat rando". INFERRED: optional weapon stat rando is common practice, but it is not in the official preset or pastebin. | `1442379319975350283` (yemapparatus, 2025-11-24, L6987), `1443745736494944357` (giratina776, 2025-11-27, L7054) | Practice, unofficial |

### 1.4 Consolidated "current IronSoul" rules (as of the end of the archive, 2026-03-23)

Randomizer: preset **`IronSoul`** = `logic=AreaTechTiers2` (default), `panther=Vanilla`, `backdash=true`, `area=AreaRandom`, `boss=Dead-endShuffle`, `enemy=RandomPM20`, `enemystat=Random`, `weaponstat=Vanilla`, `weight=0`, `grahm=BookSouls`, `startshop=Vanilla`, `startweap=RandLowMid`, `startarm=RandLow`, `startacc=None`, `levelexp=Lvl1`, `majctr=true`, `chaos=Spiral`, `eyes=Vanilla`, `dropOnce=true`, `hidePickups=true`, everything else default. VERIFIED (code), share link in fuse-settings.md 7.4.

Rules:

1. Glitchless. No bat or cow zips. Sequence breaks reachable with normal movement (early Garden without Undine, the bat through the DDR wall hole) are fine. Community clarification, see 1.3.
2. Death ends the run.
3. Heals: one save-room heal per area. Reservoir and Cemetery count as separate areas. Boss orbs may be picked up (people save an easy boss such as Manticore as a "free" full heal, `1294375600789786757` (chirei, 2024-10-11, L1779)). No Mina, no Hammer (no shop at all).
4. Suspends: either save once at the start (not counted as the Corridor heal), or use the QoL "Enable suspends" feature, which needs no save.
5. Find It, Use It: every new weapon, armor or accessory is equipped at once, duplicates included. Banned weapons cannot be used. The QoL "soft ban" keeps them in the inventory, unequipped, with an "[X]" prefix (qol-options.md).
6. Gear breaking: each boss kill returns Soma to the starting loadout (the randomized starting weapon and armor). Default gear does not break.
7. Consumables: carry at most one of each found kind; duplicates are consumed at once, except Anti-Venom and Uncurse Potion. Flesh Golem may be used for Rotten Food.
8. Graham: only after every earlier boss (or as many as possible if Skula is behind Graham). A banned soul named in a book may be used for the whole Graham fight.
9. Waterfall exception: the rush souls Manticore, Devil and Curly may be used only to cross the waterfall.
10. Bans: healing souls Dryad, Persephone, Alura Une, Succubus, Giant Worm; rush souls Manticore, Devil, Curly (waterfall only); invincibility souls Kyoma Demon, Final Guard; OP reds Nightmare, Slime (Lightning Doll is **allowed** since 2025-04-11); OP weapons Claimh Solais, Final Sword, Excalibur, Ascalon, Balmung, Death's Sickle, Positron Rifle.
11. Not settled or optional: weapon stat rando (unofficial, see 1.3), Doppelganger (unresolved), HoD quicksave ("too strong" for standard), low-hit targets (proposal).

What the QoL `IronSoul` preset automates (VERIFIED in qol-options.md section 5): suspends without saving, auto-equip, gear reset on boss kill, save heal once per area, auto-consume duplicates, disable manual equipping, all-bosses Graham gate, in-game tracker, the 7-weapon equipment ban list, soul bans (red Dryad, Kyoma Demon, Nightmare, Slime; blue Persephone, Alura Une, Devil, Manticore, Curly, Final Guard; yellow Succubus, Giant Worm), Mina **Disabled**, Hammer **Disabled**. The rush-soul waterfall exception and the book-soul Graham exception are handled by the QoL's ban rules (RULES panel, `research/pretty/qol.js` about 12280-12377; details in qol-options.md).

### 1.5 Difficulty-tier proposals made under the IronSoul name (2024-09-18 onward)

| Proposal | Author / message | Content (paraphrased) | Fate |
|---|---|---|---|
| Standard / Ultimate / Kaizo, like IronMon | `1285809304582225962` (bolttheemolga, 2024-09-18, L1), `1285814659508604961` (bolttheemolga, 2024-09-18, L23) | Current IronSoul is "Kaizo". Standard: banned weapons usable from Graham on. Ultimate: from Chaos only. No banned reds for either. Spiral Chaos only in Kaizo. | Led to the CopperSoul idea |
| eggmanronpa's weaker set | `1285812875981619241` (eggmanronpa, 2024-09-18, L13) | Saves allowed (once per unique save room); one equipment change on meeting a boss; banned weapons from Julius on; slow EXP instead of Lv1; optionally two shop/Mina visits, one post-Graham | Not adopted as such |
| **BronzeSoul** | `1285827618368655381` (king_yamato, 2024-09-18, L48) | Weapon swap allowed if a boss resists the current weapon (lower ATK only); a banned weapon pickup acts as a wildcard; after Graham, unwanted pickups may be skipped; one Mina talk after Graham; no Spiral Chaos; ideas for castle-map hint text and 1 s invulnerability on screen entry | Not adopted |
| **CopperSoul (original 2024 idea)** | `1285827637327167548` (king_yamato, 2024-09-18, L59), `1285829058390917151` (king_yamato, 2024-09-18, L74) | All BronzeSoul changes, plus: item icons distinguish equipment from items; suspend out of a boss room; banned weapons after Graham; no forced consumption; Mina heal when no area heals remain; starting-pool weapons usable any time; keep gear after a boss if you skip healing; start with Soul Eater Ring; guaranteed +STR yellow (Triton); level ups per boss orb | Only the **name** and the boss-level idea survived (see 2.1) |
| Shop under IronSoul | `1285839725256507402` (king_yamato, 2024-09-18, L77) | No enemy money, no selling, money only from bags, randomized and repriced shop | Not adopted |
| Level ups only from boss orbs | `1285954301071593482` (alundramm, 2024-09-18, L229) (alundramm; earlier post linked) and woodose ("ironsoul lite", `1294348510199545909` (woodose, 2024-10-11, L1448)) | Like Julius mode growth | **Adopted** in CopperSoul as `BossLevels6` |
| STR/INT-only growth | `1285949083537641482` (monsnoon, 2024-09-18, L195), `1285952321179615343` (monsnoon, 2024-09-18, L216) | Glass-cannon level-up IPS patch (section 4) | Patch only |

### 1.6 Dawn of Sorrow IronSoul (`coppersoul_gdoc.txt`, low relevance)

The file is the Dawn IronSoul doc by jikka_joestar (updated `1285990678492479508` (jikka_joestar, 2024-09-18, L342)). It bans some souls (red Malacoda, Yorick, Succubus; blue Devil, Persephone, Final Guard, Iron Golem; yellow Ouija Table, The Creature) and some weapons (Valmanway, Final Sword, Claimh Solais, Gungner, Death Scythe, Golden Axe, Mjolnir, Muramasa, RPG). It also has a Level 1 IPS to apply after randomizing, a no-AFB-skips rule, no OOB, no healing consumables, a Magical Ticket ban, a farming ban, a Hammer shop ban, a Doppelganger set-B restriction, and Yoko fusion allowed. Lines 1-63. The Dawn rando work (woodose's IronDawn list `1295103637475037215` (woodose, 2024-10-13, L2597)) was paused on 2025-01-27 (`1333560531839090840` (woodose, 2025-01-27, L3079)). Ideas from it that also apply to Aria are carried into section 5.

---

## 2. CopperSoul

### 2.1 Origin and naming

| Date | Event | Evidence |
|---|---|---|
| 2024-09-18 | king_yamato first uses the name "CopperSoul" for a tier meant to be much more completable (also for races) | `1285827637327167548` (king_yamato, 2024-09-18, L59) |
| 2024-10-11 | woodose refers to the level-per-boss idea as "ironsoul lite" | `1294348510199545909` (woodose, 2024-10-11, L1448) |
| 2025-03-19 | Right after the first Iron win, Jupiter plans a naming poll: CopperSoul is the frontrunner, IronSoul Lite the alternative | `1352018393120636989` (jupiterclimb1, 2025-03-19, L3477) |
| 2025-03-19/20 | Other suggestions: rename the new mode "IronSoul" and the old one "Kaizo IronSoul" (`1352018852082356420` (olfaithfulrage, 2025-03-19, L3489), `1352097827999842304` (faustbaudelaire, 2025-03-20, L3516)); "Soul" (`1352019516976140400` (d34dlyk1ss, 2025-03-19, L3498)); RustedSoul (`1352020111573123092` (nightmanflock, 2025-03-19, L3504)); MetalSoul (`1352047938523889745` (beed28, 2025-03-19, L3513)); primeval soul; a copper plate exists in Aria but no bronze one (`1352027938953887785` (championbeef, 2025-03-19, L3510)); support for CopperSoul (`1352026906400264214` (yemapparatus, 2025-03-19, L3507)) | as cited |
| 2025-04-10 | "CopperSoul" preset added to the rando (thanks to fusecv) | `1360003204712104028` (jupiterclimb1, 2025-04-10, L4204) |
| 2025-06-02 | "[metal] soul rules" and "oresoul" used as umbrella terms | `1379142816734777447` (icalv, 2025-06-02, L5220), `1379084609257603124` (faustbaudelaire, 2025-06-02, L5153) |

### 2.2 Randomizer settings: CopperSoul2024 and CopperSoul2026 (VERIFIED code)

Read in `research/pretty/fuse.js` 1494-1499. `this.qc` (registered as `"CopperSoul2024"` at line 1642) is a field-by-field copy of `this.yc` (IronSoul) with two fields replaced: `vz()` = class `gz`, whose name string is `"StartArmorMid"` (line 29246), and `cV()` = class `CV`, whose name string is `"LevelExpBossLevels6"` (line 27865). `this.cF` (`"CopperSoul2026"`) is a copy of `this.qc` with one field replaced: `eO()` = class `tO`, `"WeaponStatRandomExcludeStarter"` (line 29586). This matches fuse-settings.md 7.2.

| Key | IronSoul | CopperSoul2024 | CopperSoul2026 |
|---|---|---|---|
| `startarm` | RandLow | **RandMid** | RandMid |
| `levelexp` | Lvl1 | **BossLevels6** | BossLevels6 |
| `weaponstat` | Vanilla | Vanilla | **RandomExcludeStarter** |
| all other 37 keys | identical | identical | identical |

`BossLevels6`: one level per dead-end boss killed (6 bosses), so the cap is level 7. fusecv's announcement names the bosses as "final guard/big golem/headhunter/death/legion/balore" (`1352399213803212901` (fusecv, 2025-03-20, L3875)); lordyharim lists Great Armor instead of Final Guard (`1353387898849726597` (lordyharim, 2025-03-23, L3953)). The code settles it: the boss-flag mask `0x9072` covers the six shuffled dead-end rooms and excludes Creaking Skull (0x800) and Manticore (0x400) (fuse-logic.md line 818, fuse-patches.md line 142). So "final guard" was a slip for **Great Armor**. VERIFIED (code, sibling docs). `BossLevels4` gives one level per two of the 8 pre-Graham bosses (cap level 5).

Why these numbers (fusecv, `1352586930465931295` (fusecv, 2025-03-21, L3928), `1352588148621971548` (fusecv, 2025-03-21, L3931)): 4 or 6 levels give a small boost without making low-to-mid weapons endgame-viable. They also hit MP thresholds: +4 levels allows Chronomage, +6 Mandragora, +8 Balore. fusecv found it only a little easier in 3 seeds (`1352582039802613841` (fusecv, 2025-03-21, L3907)) and noted that boss levels help the late game more than the start (`1352582290617929749` (fusecv, 2025-03-21, L3910)). lordyharim felt Chronomage access made a big difference and would have liked about level 9 (`1353368843203903560` (lordyharim, 2025-03-23, L3944)).

### 2.3 CopperSoul (2024) rules

Primary written source: the QoL patcher's **RULES** panel ("Copper Soul"), `research/pretty/qol.js` about lines 12280-12377 (VERIFIED code; exact strings can be printed with `node tools/re/qol-harness.js dump`). Discord confirms the individual points: Mina once (`1353387898849726597` (lordyharim, 2025-03-23, L3953)), bans lifted (`1352521257656123402` (lordyharim, 2025-03-21, L3895), `1353387898849726597` (lordyharim, 2025-03-23, L3953)), and a Hammer purchase for healing (`1412267060817297571` (yemapparatus, 2025-09-02, L6727); QoL shop code `1379184991816388799` (dacoyaqi, 2025-06-02, L5251)).

Differences from IronSoul:

| Topic | IronSoul | CopperSoul 2024 | Evidence |
|---|---|---|---|
| Level | Lv1 | BossLevels6 (cap 7) | 2.2 |
| Starting armor | RandLow | RandMid | 2.2 |
| Mina | forbidden | **one heal** | QoL RULES; `1353387898849726597` (lordyharim, 2025-03-23, L3953) |
| Hammer | forbidden | **one purchase** (QoL: quantity locked to 1, one-purchase flag) | QoL RULES; `1379184991816388799` (dacoyaqi, 2025-06-02, L5251); `1412267060817297571` (yemapparatus, 2025-09-02, L6727) |
| OP weapons | 7 banned | **none banned** | QoL CopperSoul preset has an empty equipment ban list (qol-options.md section 5); `1352521257656123402` (lordyharim, 2025-03-21, L3895) |
| OP reds | Nightmare, Slime | **not banned** | QoL preset reds = Dryad, Kyoma Demon only |
| Healing / rush / invincibility souls | banned | **still banned** (same lists, waterfall exception) | QoL RULES "Soul bans"; `1366346609935253535` (zeracine, 2025-04-28, L4755) shows healing souls were still banned |
| Everything else (glitchless, death ends run, one save heal per area, suspends, Find It Use It, gear breaking, consumable rule, Flesh Golem, Graham rule, book-soul exception) | same | same | QoL RULES |

Ambiguity: lordyharim's early test (`1352521257656123402` (lordyharim, 2025-03-21, L3895)) got Persephone, and his daily practice (`1353387898849726597` (lordyharim, 2025-03-23, L3953)) lifted all weapon and soul bans. INFERRED: the pre-preset test settings had no soul bans. The official ruleset, as automated by the QoL and implied by `1366346609935253535` (zeracine, 2025-04-28, L4755), keeps the healing, rush and invincibility bans.

### 2.4 Changes leading to CopperSoul2026

| Date | Step | Evidence |
|---|---|---|
| 2025-08-20/21 | Weapon stat rando option added and tweaked (Updates 84-85) | changelog |
| 2025-08-23 | Debate: weapon stat rando widens late-game options (fusecv) but pushes players to reset for a good starter weapon (fusecv, Jupiter). Kept separate for the time being. | `1408876922036944967` (fusecv, 2025-08-23, L5945), `1408883281402790072` (fusecv, 2025-08-23, L5948), `1408945380086775929` (jupiterclimb1, 2025-08-23, L5954), `1408945465709297866` (jupiterclimb1, 2025-08-23, L5957) |
| 2025-08-26/27 | Copper players combine the standard CopperSoul settings with weapon stat rando. A bad roll example: Hrunting- with 20 ATK. | `1409953014885646476` (yemapparatus, 2025-08-26, L6139), `1410134376720892015` (yemapparatus, 2025-08-27, L6299) |
| 2025-08-30 | fusecv adds the **exclude starting weapon** choice (`RandomExcludeStarter`) and raises the heavy/light flip chance to 15% (Update 86). vennobennu: no stat rando on the starter makes resetting less tempting. A Holy Lance+ starter (+60 ATK) shows the problem it fixes. | `1411498979971170455` (fusecv, 2025-08-30, L6666), `1411689612602245161` (vennobennu, 2025-08-31, L6676), `1412065029360058411` (vennobennu, 2025-09-01, L6703) |
| 2025-11-28 | Valmanway blacklisted from becoming heavy (a crash with weapon stat rando, Update 96) | changelog |
| 2025-11-24/25 | Consensus that weapon rando makes the formula work. Without it only Ronginus (112 ATK) clears Jupiter's 80+ ATK Chaos threshold, Laevatain (75) is fringe, and +DEF Chaos is a near-certain loss. Plus rolls give more viable Chaos weapons; minus rolls and bad elements balance that out. | `1442632200121221190` (yemapparatus, 2025-11-24, L6996), `1442673490498162869` (jupiterclimb1, 2025-11-25, L7014), `1442735071046930533` (yemapparatus, 2025-11-25, L7020), `1442802768849928193` (nightmanflock, 2025-11-25, L7029), `1442933377136328784` (icalv, 2025-11-25, L7032), `1442987494240161962` (illumina25, 2025-11-25, L7035), `1442997590009581860` (yemapparatus, 2025-11-25, L7040) |
| 2026-02-09 | A Jupiter CopperSoul run had what a viewer called a stat rando debacle (no details in the archive). The same day Jupiter announces fusecv's new **CopperSoul 2026** preset with weapon rando on by default. | `1470308037171351713` (yemapparatus, 2026-02-09, L7182), `1470311857456808041` (jupiterclimb1, 2026-02-09, L7185), `1470311886615744698` (jupiterclimb1, 2026-02-09, L7188) |

**What changed and why.** The only change is `weaponstat=RandomExcludeStarter` (VERIFIED code). Why (INFERRED from the steps above): weapon rando had become the de-facto Copper standard. It makes more Chaos weapons viable. Excluding the starter removes the reset incentive fusecv and Jupiter had worried about. The 2026 preset makes this the default so it no longer has to be toggled by hand, which may be what went wrong in that run (unverified). The QoL patcher has **no** 2026 preset; its last update (2025-09-01) predates it. INFERRED: the QoL `CopperSoul` preset is used for both rando presets.

### 2.5 Softcore mode (QoL, 2025-07-20)

Announcement: `1396373615225606164` (dacoyaqi, 2025-07-20, L5632). The author's goal was to make CopperSoul more manageable by dropping the deathless rule while keeping the CopperSoul experience. Mechanics are paraphrased from the in-app help (`research/pretty/qol.js` 12713 onward; VERIFIED code):

* Problems it targets once deaths are allowed: scouting a boss and reloading to avoid wasting a weapon; knowing which pickups are bad after a reload; knowing an enemy's drop after dying (the rando's drop-once mode makes drops one-shot).
* Fixes:
  * Auto-save on entering a live pre-Graham boss fight, which locks you into that fight.
  * The suspend slot is deleted when a main save is loaded.
  * Picking up a non-major item auto-saves that item's discovery flag (not the inventory), so it is gone after a reload. Monster drops work the same way.
  * Consumed items: the lower of the current and saved quantity is written to the save (Rotten Meat and Spoiled Milk excepted).
  * Auto-equipped "bad" equipment is written to the save. Bad means:
    * weapons without poison whose ATK is < 25 (fast, < 10 frames per hit) or < 34 (slow);
    * armor with DEF < 20;
    * any accessory except Rune Ring and Chaos Ring.
* Community take: good for beginners. It solves the item-spoiling problem of "Lite" play with saves (`1396472619670310953` (yemapparatus, 2025-07-20, L5643), `1481212681418444881` (yemapparatus, 2026-03-11, L7330)).

### 2.6 Shanoa mode (QoL "Play as Shanoa", 2025-08-26)

| Date | Event | Evidence |
|---|---|---|
| 2025-08-26 | Released with starting stats, Doppelganger and HoD quicksave. The sprite work took about 2 weeks. The author is unsure whether it is too easy. | `1409783218986811402` (dacoyaqi, 2025-08-26, L5960), `1409938104349102232` (dacoyaqi, 2025-08-26, L6023), `1409938373862228141` (dacoyaqi, 2025-08-26, L6032) |
| 2025-08-26 | Jupiter wants a Shanoa challenge and a name. Suggestions: cobaltsoul (`1409922410114715798` (ceadeus.6986, 2025-08-26, L6001)), Ironglyph (`1409922549974040578` (olfaithfulrage, 2025-08-26, L6005)), ShanoaSoul (`1409942098832134357` (championbeef, 2025-08-26, L6090)) | `1409938211941253230` (jupiterclimb1, 2025-08-26, L6026) |
| 2025-08-27 | Bat looks too strong. The author suggests Copper Shanoa might stay at level 1, i.e. the QoL CopperSoul preset combined with the rando IronSoul preset. | `1410074437771857952` (illumina25, 2025-08-27, L6225), `1410074885161750649` (dacoyaqi, 2025-08-27, L6233) |
| 2025-08-27 | Jupiter: the official Shanoa ruleset may be easier than Copper and should use weapon stat rando, Harmony suspend and Doppelganger. With HoD quicksave also enable "press down to save". | `1410130780654407720` (jupiterclimb1, 2025-08-27, L6245), `1410130856474841199` (jupiterclimb1, 2025-08-27, L6248), `1410131109357813811` (dacoyaqi, 2025-08-27, L6254) |
| 2025-08-28 | Cooldowns: minimum red cooldown 50f, the 400f cooldowns cut to 350f, Man-Eater 80f to 150f | `1410713524241694772` (dacoyaqi, 2025-08-28, L6428) |
| 2025-08-29 | Bat: MP capped at **27** in bat form (enough for a double-jump-reachable test item), cost unchanged. Familiars (Alastor, Big Golem, Cagnazzo, Creaking Skull, Imp, Shadow Knight) recover MP = damage/32. Buer and Death are not treated as familiars because their attacks come out instantly. | `1411033347668574340` (dacoyaqi, 2025-08-29, L6553), `1411033432179347528` (dacoyaqi, 2025-08-29, L6559), `1410799699887259689` (dacoyaqi, 2025-08-29, L6492) |
| 2025-08-29 | Softlock check: high checks need `high_flight`, which is satisfied by Giant Bat (only when not Lv1-locked) or by Hippogryph. So in Iron the logic never expects bat-only height, but in Copper (levels) it can. The double-jump plus bat route below Graham was shown to work. | `1411115769902792855` (fusecv, 2025-08-29, L6619), `1411117713841066174` (fusecv, 2025-08-29, L6622), `1411136168753369148` (dacoyaqi, 2025-08-29, L6641) |
| 2025-08-28 | One character only: the author made Shanoa for a faster, red-soul-centric CopperSoul variant and does not plan more characters | `1410514505988837428` (dacoyaqi, 2025-08-28, L6363) |
| 2025-10-18 | Jupiter has won a Shanoa-mode CopperSoul | `1428934019797749852` (icalv, 2025-10-18, L6978) |

Mechanics summary (QoL help, `research/pretty/qol.js` 12050 onward; VERIFIED code): lower HP, MP and CON; MP is a stamina bar that auto-recovers 1 MP/frame (2 with Rune Ring), paused after MP use; attacks cost MP, and most weapons can pay MP to cancel an attack; attacks can always be backdash-cancelled and backdashes crouch-cancelled; red souls have a shared cooldown (halved by Rune Ring, removed by Chaos Ring, reset when hit with Arc Demon; hearts reduce it); the MP bar colour shows the cooldown state; Wooden Golem recovery is separate and runs at a multiple of the rate. Jupiter: about triple, `1412827973161320448` (jupiterclimb1, 2025-09-03, L6770).

### 2.7 "CopperSoul lite" and other easier practices

| Practice | Who | Evidence |
|---|---|---|
| "Coppersoul lite": save at every save heal, reload a save after dying and treat it as practice, use save states on hard rooms; play this way until reaching Chaos, then go deathless | yemapparatus | `1403762342403248281` (yemapparatus, 2025-08-09, L5682); earlier "Lite" with saves and retries `1396472619670310953` (yemapparatus, 2025-07-20, L5643); learning method `1481199827479167137` (yemapparatus, 2026-03-11, L7317) |
| CopperSoul with saves, for practice | yemapparatus, nightmanflock | `1363232406747873310` (yemapparatus, 2025-04-19, L4306), `1405102301873569822` (nightmanflock, 2025-08-13, L5884) |
| "Baby coppersoul": uncapped EXP (all other rules kept), tightened as skill grows | nightmanflock | `1478858002625724703` (nightmanflock, 2026-03-04, L7269), `1481248993542541383` (nightmanflock, 2026-03-11, L7333) |
| "Leathersoul" ideas: unrestricted levelling; one heal per save **room**; no gear breaking; or gear still breaks but Find It, Use It is replaced by a pickup limit between bosses | monsnoon, vennobennu, illumina25, woodose | `1360452755407503394` (yemapparatus, 2025-04-12, L4241), `1360488405749989527` (monsnoon, 2025-04-12, L4244), `1360620910674968839` (vennobennu, 2025-04-12, L4247), `1360664797460430879` (illumina25, 2025-04-12, L4250), `1360666502541475950` (woodose, 2025-04-12, L4254), `1360704815650574582` (woodose, 2025-04-12, L4260) |
| Total heal budget instead of per area (e.g. 9 heals plus a 10th after Skull Key) | jd_513 | `1353620643643658303` (jd_513, 2025-03-24, L3978) (no follow-up; not adopted) |
| Modified CopperSoul through QoL options: higher starting stats, Hammer's shop allowed, and so on | illumina25 | `1444457226399121449` (illumina25, 2025-11-29, L7117) |
| Softcore mode | dacoyaqi | 2.5 |
| Recommended for newcomers: Copper with the QoL patch and tracker, not Iron | jupiterclimb1, yemapparatus | `1403755058574921798` (jupiterclimb1, 2025-08-09, L5679), `1403762342403248281` (yemapparatus, 2025-08-09, L5682), `1444442238871666908` (yemapparatus, 2025-11-29, L7111) |

### 2.8 Consolidated "CopperSoul 2024" rules

* Rando preset `CopperSoul2024`: the IronSoul preset with `startarm=RandMid` and `levelexp=BossLevels6`.
* QoL preset `CopperSoul`: suspends without saving, auto-equip, gear reset, save heal once per area, auto-consume duplicates, disable equipping, all bosses, in-game tracker, no equipment bans, soul bans (red Dryad, Kyoma Demon; blue Persephone, Alura Une, Devil, Manticore, Curly, Final Guard; yellow Succubus, Giant Worm), Mina one-time heal, Hammer one-time purchase. VERIFIED in qol-options.md section 5.
* Rules:
  1. Glitchless.
  2. Death ends the run (unless playing Softcore).
  3. One save-room heal per area (Reservoir and Cemetery separate). Orbs are allowed.
  4. Mina heals once.
  5. One item may be bought from Hammer.
  6. Suspends as in IronSoul.
  7. Find It, Use It, duplicates included. **No weapon bans.**
  8. A boss kill breaks gear back to the starting loadout.
  9. One consumable of each kind; duplicates are consumed (Anti-Venom and Uncurse Potion excepted). Flesh Golem may be used for Rotten Food.
  10. Graham after all earlier bosses; book-listed banned souls are usable against Graham.
  11. Soul bans: healing (Dryad, Persephone, Alura Une, Succubus, Giant Worm), rush (Manticore, Devil, Curly; waterfall only), invincibility (Kyoma Demon, Final Guard). Nightmare, Slime and Lightning Doll are allowed.
  12. Optional or unsettled: Doppelganger and HoD quicksave (QoL extras, not in the presets), Weapon Box (in neither QoL preset, `1391605744280928306` (dacoyaqi, 2025-07-07, L5528)).

### 2.9 Consolidated "CopperSoul 2026" rules

Identical to CopperSoul 2024, except the rando preset is `CopperSoul2026`, which adds `weaponstat=RandomExcludeStarter`. Every weapon except the starting one gets randomized stats, elements and affixes (e.g. "Durandal+", "Water Death Sickle+", "Cursed Silver Gun"). The QoL side is unchanged (CopperSoul preset). VERIFIED (code) for the rando side; INFERRED for the QoL pairing.

**Gap G2 resolution (patch order, docs/re/combo-order.md):** the archive never states in which order Copper/Iron runners apply the two patches. The closest evidence: the QoL author offering to try "reapplying patch to the same seed you sent" (`1409954296308699199` (dacoyaqi, 2025-08-26, L6166)), i.e. QoL on top of a randomized ROM. Also an ambiguous "base file" remark (`1410131165284798485` (jupiterclimb1, 2025-08-27, L6257)). For this pairing (Fuse `CopperSoul2026` + QoL `CopperSoul`) the two orders differ only in Fuse's naming-screen marker table at `0x08701400`. VERIFIED on synthetic ROMs with `tools/re/combo-oracle.js`. Players must use the same order for their markers to match.

### 2.10 CopperSoul milestones

| Date | Milestone | Evidence |
|---|---|---|
| 2025-03-23 | First on-stream Copper attempt. Chaos does not spawn (bug). Jupiter used the Dance Hall heal twice (rule slip). | `1353748415489773680` (pawtacle, 2025-03-24, L3983), `1353760750346436709` (yemapparatus, 2025-03-24, L3997) |
| 2025-04-08 | lordyharim reaches Spiral Chaos in Copper for the first time | `1359091279295676567` (lordyharim, 2025-04-08, L4178) |
| 2025-06-01 | First Jupiter Copper win, about 1:30:30 | `1378865035685662803` (jupiterclimb1, 2025-06-01, L5123) |
| 2025-08-15 | CopperSoul All Souls VOD | `1405783611130646539` (yemapparatus, 2025-08-15, L5898) |
| 2025-10-17 | Copper wins: 2 (plus a Shanoa Copper win) | `1428560736799686729` (yemapparatus, 2025-10-17, L6971), `1428934019797749852` (icalv, 2025-10-18, L6978) |

---

## 3. CopperSoul QoL patch

### 3.1 Author and identity

* Author: **dacoyaqi**. Site https://coppersoulqol.surge.sh/ (`1378985011793104978` (dacoyaqi, 2025-06-02, L5132)). They had first played Aria about two months earlier (`1379163867984171081` (dacoyaqi, 2025-06-02, L5234)). The project is closed source; someone asked whether it was open source and got no answer in the archive (`1410818728047804457` (chau2428, 2025-08-29, L6504)).
* The app is titled "Copper Soul Challenge" Quality of Life Patch. It is meant for the rando's CopperSoul preset, in either patch order (qol-options.md sections 2 and 12).

### 3.2 Every announced update

| Date | Features (Discord announcement + in-app changelog) | Evidence |
|---|---|---|
| 2025-06-02 | **Release**: QoL patch + tracker (demo videos). Confirmed features in this build: suspends without saving; save-heal, Mina and Hammer state tracking; shop changes (quantity cursor disabled, max possession 1, one-purchase check and flag); external tracker (mGBA Lua + exe) | `1378985011793104978` (dacoyaqi, 2025-06-02, L5132), `1379140547280896090` (dacoyaqi, 2025-06-02, L5195), `1379184991816388799` (dacoyaqi, 2025-06-02, L5251) |
| 2025-06-02 | Lua script bug fix pushed | `1379218329109135410` (dacoyaqi, 2025-06-02, L5260) |
| 2025-06-09 | Preview: bosses-killed display in game; working on recolouring save points on the in-game map. INFERRED: became the "In-game tracker" feature. | `1381459793004335114` (dacoyaqi, 2025-06-09, L5422) |
| 2025-07-07 | Big update: **presets** (IronSoul preset needs community verification); **Weapon Box** (a weapon gamba item that replaces the Skull Key, in neither preset, respects the weapon ban list). Jupiter pings everyone. | `1391605744280928306` (dacoyaqi, 2025-07-07, L5528), `1391606987640406046` (jupiterclimb1, 2025-07-07, L5536) |
| 2025-07-11/13 | **Soul bans**; disable manual equipping; banned equipment renamed with an "[X]" prefix (in-app 2025/07/11). Jupiter verifies the ban lists. | `1393815875286601782` (dacoyaqi, 2025-07-13, L5571), `1393816042878271572` (dacoyaqi, 2025-07-13, L5575), `1393869275185287302` (jupiterclimb1, 2025-07-13, L5584); qol-options.md 11.1 |
| 2025-07-20 | **Softcore mode**; Press down to save | `1396373615225606164` (dacoyaqi, 2025-07-20, L5632); in-app changelog |
| 2025-08-25/26 | Adjustable starting stats; DoS-style **Doppelganger** for souls; HoD-style **quicksave**; **Shanoa mode**; "Select Data" marker; BGM mute; soul ban list adjusted for Doppelganger | `1409783218986811402` (dacoyaqi, 2025-08-26, L5960); in-app changelog 2025/08/25 |
| 2025-08-27 | Doppelganger input changed from Attack+Ability to **Select**; map on strict **Up+Select**. Reason: accidental swaps, since Jupiter's optimal backdash rolls through Down. Crouch+L (Reprise's input) was rejected for the same reason. | `1409941523818086430` (jupiterclimb1, 2025-08-26, L6068), `1409978828318703739` (jupiterclimb1, 2025-08-26, L6192), `1410380784937865289` (dacoyaqi, 2025-08-27, L6308), `1410397027250208880` (dacoyaqi, 2025-08-27, L6328) |
| 2025-08-28 | Shanoa cooldowns | `1410713524241694772` (dacoyaqi, 2025-08-28, L6428) |
| 2025-08-29 | Shanoa bat MP cap of 27; familiar damage restores MP (dated 2025/08/28 in the app) | `1411033347668574340` (dacoyaqi, 2025-08-29, L6553) |
| 2025-09-01 | Shanoa pause-menu portrait; final update (author considers it finished) | `1412059062388129955` (dacoyaqi, 2025-09-01, L6699) |
| 2025-09-01 | Data layout disclosed for Reprise compatibility: code in the German bestiary flavour text from `0x08113DF0`, data structures (cooldowns, weapon MP costs, ban lists) at `0x087AC000` (mnemonic "taco"). The pause-sprite byte range was adjusted. | `1412195940806295624` (dacoyaqi, 2025-09-01, L6719) |

Features present in the final build without a dated announcement: Reveal bestiary, All bosses (Graham gate), Auto-equip, Reset gear on boss kill, Auto-consume duplicates (on 2025-07-01 javipopotter refers to suspend-without-saving and auto-equip as the new features, `1389536904898285568` (javipopotter, 2025-07-01, L5447)). See qol-options.md section 3 for the full list of 32 controls.

### 3.3 Design rationale stated by the author or reviewers

| Decision | Rationale | Evidence |
|---|---|---|
| Custom code in the **German bestiary flavour text** | Nobody reads it, so even German players are unaffected | `1379163867984171081` (dacoyaqi, 2025-06-02, L5234) |
| Hooks as `BL` into old alternate-language strings | fusecv's reading: only 4 bytes at each hook, and the strings are within relative-branch range | `1379147118442446960` (fusecv, 2025-06-02, L5226) |
| **Boss-rush timer RAM repurposed** for save-heal, Mina and Hammer state | Free RAM; fusecv confirms the rando does not use it (rando state is kept stateless or in the owning entity) | `1379163867984171081` (dacoyaqi, 2025-06-02, L5234), `1379177800577187871` (fusecv, 2025-06-02, L5244). Bit layout of `0x020000B0` in qol-options.md 1.7. |
| Shop: no quantity change, max 1 owned, purchase-allowed check plus purchased flag | Implements the one-purchase rule with few hooks | `1379184991816388799` (dacoyaqi, 2025-06-02, L5251) |
| Separate Reservoir and Cemetery save-heal areas | Community consensus, although the game treats them as one area | `1379142140638138511` (dacoyaqi, 2025-06-02, L5216), `1379142816734777447` (icalv, 2025-06-02, L5220) |
| Tracker readable at small size (stream overlay) | | `1379141569663336639` (dacoyaqi, 2025-06-02, L5213) |
| Less menuing is better for viewers (Doppelganger) | | `1409939306805723156` (dacoyaqi, 2025-08-26, L6048) |
| Softcore auto-save scheme | Keeps the item, drop and boss-scouting knowledge from being exploited after deaths | 2.5 |
| Shanoa | A faster, red-soul-centric Copper variant | `1410514505988837428` (dacoyaqi, 2025-08-28, L6363) |
| Bat cap at 27 MP | Enough for a double-jump-reachable item without allowing long flights | `1411033432179347528` (dacoyaqi, 2025-08-29, L6559) |
| Not editing level geometry for Shanoa | It should feel like the same castle | `1411125094893486083` (dacoyaqi, 2025-08-29, L6635) |

### 3.4 Interactions and conflicts with the randomizer and other patches

| Issue | Detail | Evidence | Status |
|---|---|---|---|
| `0x080D7080` overlap | The first QoL build collided with rando code at `0x080D7080`; the author moved a few bytes. That address is Fuse's BossLevels hook, which only Copper presets use. | `1379163867984171081` (dacoyaqi, 2025-06-02, L5234); fuse-patches.md line 15 | Fixed (QoL now writes `0x080D7078..7B`, qol-options.md 1.6) |
| Shop Souls option | fusecv worries about conflicts because their shop-souls patch has about 15 hooks in the shop code; the author's list suggests no conflict | `1379147118442446960` (fusecv, 2025-06-02, L5226), `1379177800577187871` (fusecv, 2025-06-02, L5244), `1379184991816388799` (dacoyaqi, 2025-06-02, L5251) | Untested in archive |
| Odd Thumb encoding | fusecv: at `0x08113EEC` the QoL code has `0x4508` (`cmp r0,r1` in the high-register form with two low registers, documented as not allowed). no$gba flags it; Ghidra disassembles it. It works in practice for the room check. | `1379147118442446960` (fusecv, 2025-06-02, L5226), `1379177800577187871` (fusecv, 2025-06-02, L5244) | Open (may be fixed in later builds; see qol-code-listing.txt) |
| Patch order / base ROM | A crash on any item use ("unidentified BIOS call" in mGBA, then resets) came from patching a non-base ROM (SotN recolor applied; the bytes looked like "Skull Key to Weapon Box") | `1409951774026104914` (yemapparatus, 2025-08-26, L6121), `1409966214104481812` (dacoyaqi, 2025-08-26, L6186), `1409968129253314660` (yemapparatus, 2025-08-26, L6189) | User error. Only patch a clean base or rando output. |
| Reprise + Shanoa | Patching Reprise then Shanoa breaks graphics; the reverse order gives a blank screen. Overlap with Reprise room data around `0x08651170`-`0x086556B0` and with Reprise code in the German text area. `ShanoaRepriseFix-ApplyAfterShanoa.ips` fixes it. | `1412145324994334831` (beed28, 2025-09-01, L6706), `1412145979528056932` (beed28, 2025-09-01, L6710), `1412169849655791647` (.xanthus, 2025-09-01, L6713), `1412195940806295624` (dacoyaqi, 2025-09-01, L6719), `1412260054630928506` (.xanthus, 2025-09-02, L6724) | Fixed |
| Relink patches + QoL | fusecv: their relink patches will most likely crash with the QoL patch; keep relink patches away from non-trivial classic patches. Hence the relink port in 3.6. | `1471226552346742966` (fusecv, 2026-02-11, L7239) | By design |
| QoL with Fuse's IronSoul preset | Weapon Box with the QoL IronSoul preset never rolls a banned weapon | `1391605744280928306` (dacoyaqi, 2025-07-07, L5528) | Feature |
| Patch order (Gap G2) | The QoL help says either order works. In practice, order changes Fuse's naming-screen markers always, and in custom combinations also weapon names (weapon stat rando + QoL equipment bans), the Skula entity encoding (obfPickups + All bosses) and which song data the music rando edits (Mute BGM) | docs/re/combo-order.md; evidence of practice: `1409954296308699199` (dacoyaqi, 2025-08-26, L6166) | VERIFIED (synthetic bytes); order used by players not attested |
| Palette | A SotN recolour looked different with Shanoa or Doppelganger, since both edit palettes. Probably the rando's built-in recolour was applied. | `1410131360672382976` (dacoyaqi, 2025-08-27, L6266), `1410134033018650694` (jupiterclimb1, 2025-08-27, L6290), `1411050208615202877` (jupiterclimb1, 2025-08-29, L6604) | Cosmetic |

### 3.5 The tracker

* Delivery: an mGBA Lua script plus `CopperSoulTracker.exe` (README: load the patched ROM, load `coppersoul_tracker.lua`, run the exe). `research/qol/tracker/README.txt`. The exe was intentionally not extracted.
* fusecv: the script parses the room entity list to derive flags instead of using hard-coded flag lists; it uses mGBA's socket library; a BizHawk port would need a socket DLL (`1379147118442446960` (fusecv, 2025-06-02, L5226), `1379177800577187871` (fusecv, 2025-06-02, L5244)). The Lua code (`research/qol/tracker/coppersoul_tracker.lua`, 340 lines) listens on port 8888 and reads entity records and the pickup bitfield at `0x02000360` (VERIFIED by reading the file; protocol details and a probable read bug are in qol-options.md 1.8).
* User features: items left behind, map/area connections, saves, bosses and books; it replaces hand-written routing notes (`1379109564976205945` (yemapparatus, 2025-06-02, L5168), `1379141266733797426` (yemapparatus, 2025-06-02, L5210), `1403762342403248281` (yemapparatus, 2025-08-09, L5682)). Area rando players find it better than the in-game map (`1409997319797084242` (ceadeus.6986, 2025-08-26, L6219)).
* Jupiter asked whether the author would make one for IronSoul or IronSoul+ (`1379099268467396699` (jupiterclimb1, 2025-06-02, L5165)). The QoL itself later got an IronSoul preset; there was no separate tracker variant.

### 3.6 fusecv's relink port `copper_qol20260213.tar` (posted 2026-02-15)

`1472416426408018135` (fusecv, 2026-02-15, L7259), paraphrased:

* It is a relink-patch version of **some** of the QoL. It does not have everything and is less customizable, but it covers the bulk of the core functionality.
* Purpose: use the QoL functions together with other relink patches without the compatibility problems of the original patch (compare `1471226552346742966` (fusecv, 2026-02-11, L7239)).
* In the rando's Patches view, the "+" next to the archive expands it into parts, and individual features can be ejected. This matches the UI code: relink archive entries can be expanded with +/- and members removed when `removable` (fuse-patches.md line 408; changelog Update 88 "removability").
* It includes an **IronSoul weapon ban list part**, which you would probably remove for Copper. INFERRED: so it ships IronSoul-style weapon bans on by default.
* Not documented in the archive: which features are excluded. The .tar could not be downloaded. INFERRED from fusecv saying it lacks some features and is less customizable: QoL-only extras like Shanoa mode, Softcore, Doppelganger, HoD quicksave, starting-stats editing and the external tracker protocol are the most likely exclusions. This is an open question.

---

## 4. Patches posted in the channel and threads

None of the attachments could be downloaded (file server unreachable), so all descriptions come from the posts. `research/kemono/files/wanted.txt` lists the attachment hashes.

| File | Date / author | Type | What it does (per discussion) | Notes / compatibility | Evidence |
|---|---|---|---|---|---|
| `aosrand_hidden_equiptment.ips` | 2024-04-07 fusecv | IPS | Hides equipment pickups except books | Became `hidePickups` (Update 64) | `1226652022317777087` (fusecv, 2024-04-07, T:patches) |
| `aosrand_hide_dropinfo.ips` | 2024-04-07 fusecv | IPS | Hides enemy drops on the enemy data screen | No matching rando option was found (fuse-settings.md 5.5, open question); might be folded into `hidePickups`/`dropOnce` | `1226652022317777087` (fusecv, 2024-04-07, T:patches) |
| `aos_chaos2sp.ips` | 2024-04-07 fusecv | IPS | Spiral Chaos | Became `chaos=Spiral` (Update 64) | `1226652022317777087` (fusecv, 2024-04-07, T:patches) |
| `aosrand_onedrop.ips` | 2024-05-02 fusecv | IPS | Each enemy drop slot drops only once (the anti-farming item limiter chirei mentions, `1294148562841763892` (chirei, 2024-10-11, L932)) | Became `dropOnce` (Update 64) | `1235733696317886464` (fusecv, 2024-05-02, T:patches) |
| (all four, original guidance) | 2024-04-07 | | Can be applied before or after randomizing; before is recommended | The rando's checksum check only **warns** on a modified ROM (fuse-pipeline.md line 21). monsnoon got that warning with his STR/INT patch and so applies patches after randomizing (`1286717406730911766` (monsnoon, 2024-09-20, L470), `1286717441128398942` (monsnoon, 2024-09-20, L473)). | |
| `no_hp_mp_con_luk_lvls_credit_to_xanthus_stronger_level_ups_armips.ips` | 2024-09-18 monsnoon | IPS (armips) | "Glass cannon": level-ups give no HP/MP/CON/LCK but stronger gains in the remaining stats (per the filename; elsewhere described as a patch where only STR and INT grow); credited to Xanthus; use with levelling enabled, not Lv1 | Apply after randomizing | `1285952321179615343` (monsnoon, 2024-09-18, L216), `1285952386174554238` (monsnoon, 2024-09-18, L220), `1285952849217454151` (monsnoon, 2024-09-18, L223), `1286717406730911766` (monsnoon, 2024-09-20, L470) |
| `ShanoaRepriseFix-ApplyAfterShanoa.ips` | 2025-09-01 .xanthus | IPS | Lets QoL Shanoa run on Reprise v1.0: apply Shanoa to Reprise, then this fix | Possible remaining overlap with cooldown data, which the QoL author then adjusted | `1412169849655791647` (.xanthus, 2025-09-01, L6713), `1412195940806295624` (dacoyaqi, 2025-09-01, L6719) |
| `magnes20250915.tar` | 2025-09-16 fusecv | relink | Recreates OoE's **Magnes** glyph: hold to hook onto magnet points (candles here) and fling off. Replaces Flying Armor, which you start with. Demo `aos_magnes_t2.mp4` 2025-09-13. | Load via rando `/beta`, then Patches, then "relink obj/tar". **Vanilla ROM only**: relink patches break if pointers have changed. | `1416385012584153160` (fusecv, 2025-09-13, L6868), `1416418904124817498` (monsnoon, 2025-09-13, L6881), `1417382119818399784` (fusecv, 2025-09-16, L6893) |
| `magnes20250923.tar` | 2025-09-23 fusecv | relink | Magnes tweaks: no more getting stuck on candles | | `1420045593455235143` (fusecv, 2025-09-23, L6903) |
| `health_slow_drain20250921.tar` | 2025-09-21 fusecv | relink | Described only as a test of slow health drain. INFERRED: damage is drained over time instead of all at once; the exact behaviour is not described. fusecv would make a non-relink version for QoL compatibility if people liked it. | No feedback in archive | `1419284902368514180` (fusecv, 2025-09-21, L6899) |
| `graham2_kaizo20250927.tar` | 2025-09-27 fusecv | relink | Harder **Graham phase 2** fireball patterns. Videos: `graham_2_3-6`, `graham_2_sp` (spiral), `graham_2_v3` (spread with speed variation), `graham_2_v4`. Idea: bursts of two, slow then fast, crossing. Nicknamed "Spiral Graham" / "Double Graham". | | `1421107112578121839` (fusecv, 2025-09-26, L6907), `1421119739895484538` (fusecv, 2025-09-26, L6911), `1421145998519963649` (fusecv, 2025-09-26, L6921), `1421146366507356211` (fusecv, 2025-09-26, L6928), `1421351862778597417` (fusecv, 2025-09-27, L6934), `1421356105493385327` (vincemouse, 2025-09-27, L6938), `1421465794180546630` (fusecv, 2025-09-27, L6944) |
| `graham_kaizo20250930.tar` | 2025-10-01 fusecv | relink | The Graham patch with phase 1 tweaks added (video `graham_1_test.mp4`) | INFERRED: supersedes graham2_kaizo | `1422786039692656701` (fusecv, 2025-10-01, L6966) |
| `desparation_snake20260211.tar` | 2026-02-11 fusecv | relink | When the Chaos core drops below **500 HP**, a **second bone snake** spawns. Also works as an HP gauge. | Put on the DiamondSoul changes list. Will most likely crash with the QoL patch. Whether it works with all Chaos variants was asked and not answered. | `1471077797719052434` (fusecv, 2026-02-11, L7220), `1471140124464123997` (yemapparatus, 2026-02-11, L7227), `1471165258944086139` (vennobennu, 2026-02-11, L7230), `1471224366082691203` (jupiterclimb1, 2026-02-11, L7233), `1471226552346742966` (fusecv, 2026-02-11, L7239) |
| `snake_radar20260211.tar` | 2026-02-11 fusecv | relink | A "snake radar"; fusecv themself calls it possibly too subtle (video `snake_radar.mp4`). INFERRED: some on-screen cue for the bone snake. The function is not described. | | `1471239173045223656` (fusecv, 2026-02-11, L7242), `1471239495629148170` (fusecv, 2026-02-11, L7246) |
| `copper_qol20260213.tar` | 2026-02-15 fusecv | relink | QoL core as relink parts, each ejectable, including an IronSoul weapon ban list part | See 3.6 | `1472416426408018135` (fusecv, 2026-02-15, L7259) |
| `petrify_platform20260307.tar` | 2026-03-10 fusecv | relink | Petrified enemies become standable platforms. Replies compare it with Circle of the Moon's petrify and to ice-missile physics. A follow-up video shows standing on Julius (his AI does not handle it; crouch-and-swing cheese). | INFERRED from replies; no text description by fusecv | `1480809259385229383` (fusecv, 2026-03-10, L7284), `1480813562367836160` (glawi, 2026-03-10, L7292), `1480825655066099793` (hedgechild, 2026-03-10, L7296), `1480888703260950588` (fusecv, 2026-03-10, L7304), `1480889596400111627` (fusecv, 2026-03-10, L7308) |
| (Dawn) LevelOne.ips, 0-EXP IPS, AR codes | 2024-09 | IPS/AR | Dawn level-1 workarounds: an all-enemies-0-EXP IPS applied after randomizing, and DoS AR codes | Dawn only | `1286718540443029526` (monsnoon, 2024-09-20, L512), `1286731607751000251` (jikka_joestar, 2024-09-20, L593), `1286788287306141766` (exorionhagen, 2024-09-20, L602) |

How fusecv says to load relink patches: rando `/beta` page, load ROM, Patches, "relink obj/tar", add the .tar (`1417382119818399784` (fusecv, 2025-09-16, L6893)). Built into the main rando since Update 82 (2025-08-15). Patch compatibility rule: relink patches need a vanilla-pointer ROM and should not be mixed with non-trivial classic IPS patches (`1417382119818399784` (fusecv, 2025-09-16, L6893), `1471226552346742966` (fusecv, 2026-02-11, L7239)).

---

## 5. DiamondSoul and harder variants

### 5.1 Naming history of the harder variant

| Date | Name(s) | Who | Evidence |
|---|---|---|---|
| 2024-09-18 | IronSoul is already "Kaizo"; tiers Standard/Ultimate/Kaizo | bolttheemolga, lanamuddy | `1285809304582225962` (bolttheemolga, 2024-09-18, L1), `1285949279474815066` (lanamuddy, 2024-09-18, L201) |
| 2025-04-13 | "SpeedSoul" for "ironsoul+" (playing on the speedrun focus and enemy speed rolls) | texaninja | `1361127218549489755` (texaninja, 2025-04-13, L4263), `1361127384790728845` (texaninja, 2025-04-13, L4266) |
| 2025-04-13 | **"diamond soul"** (first occurrence); SteelSoul dismissed because of Hollow Knight; GoldenSoul mentioned | faustbaudelaire, texaninja | `1361127796583170188` (faustbaudelaire, 2025-04-13, L4269), `1361129115608023101` (texaninja, 2025-04-14, L4275), `1361129256658145331` (texaninja, 2025-04-14, L4278) |
| 2025-06-02 | "kaizo ironsoul" | faustbaudelaire | `1379084609257603124` (faustbaudelaire, 2025-06-02, L5153) |
| 2025-06-03 | Jupiter leans to "IronSoul+", has heard PlatinumSoul and GoldSoul, considers "SteelSoul" (the most requested). Others: Kaizo IronSoul, DiamondSoul, GoldSoul, Uraniumsoul, Tungstensoul, Kaizosoul, Kara-Soul. | jupiterclimb1 and others | `1379444200105578586` (jupiterclimb1, 2025-06-03, L5269), `1379444381450375229` (jupiterclimb1, 2025-06-03, L5272), `1379466631490699304` (faustbaudelaire, 2025-06-03, L5287), `1379473742224166964` (yemapparatus, 2025-06-03, L5290), `1379474437719461918` (hedgechild, 2025-06-03, L5305), `1379484181398290602` (strongarmjelly, 2025-06-03, L5317), `1380391706964262983` (lavama, 2025-06-06, L5400) |
| 2025-06-09 | Notes that Jupiter has teased DiamondSoul for the future | yemapparatus | `1381758756974760070` (yemapparatus, 2025-06-09, T:variants) |
| 2025-08-23 onward | Jupiter uses "Diamond" / "DiamondSoul" himself | jupiterclimb1 | `1408945465709297866` (jupiterclimb1, 2025-08-23, L5957), `1442673490498162869` (jupiterclimb1, 2025-11-25, L7014), `1471224366082691203` (jupiterclimb1, 2026-02-11, L7233) |

INFERRED: the name settled on **DiamondSoul** between 2025-06-03 and 2025-06-09. There is no poll result in the archive.

### 5.2 What Jupiter has committed to or is leaning towards for DiamondSoul

| Item | Statement | Evidence |
|---|---|---|
| **Desperation snake** (second bone snake under 500 core HP) | Definitely add to the DiamondSoul changes list | `1471224366082691203` (jupiterclimb1, 2026-02-11, L7233) |
| **Respawning Chaos eyes** | Same message, which names respawning eyes alongside the snake. Rando option `eyes` = RespawnClassic / RespawnFastWeak (Update 80). | `1471224366082691203` (jupiterclimb1, 2026-02-11, L7233); changelog Update 80; fusecv suggested it `1355904227632877780` (fusecv, 2025-03-30, L4090) |
| **Weapon stat rando** | Leaning towards adding it to Diamond to balance the other difficulty increases | `1442673490498162869` (jupiterclimb1, 2025-11-25, L7014), `1442673598719590571` (jupiterclimb1, 2025-11-25, L7017) |
| **Vanilla starting weapon** (or another tweak to how weapon rando treats the start) | Mentioned as a way to tune weapon rando for Diamond | `1408945465709297866` (jupiterclimb1, 2025-08-23, L5957) |
| A "DiamondSoul changes list" exists | Jupiter refers to it. Its full content is **not** in the archive. | `1471224366082691203` (jupiterclimb1, 2026-02-11, L7233) |

### 5.3 Candidate DiamondSoul feature list (everything harder-variant related, with proposer)

Status key: **J** = Jupiter endorsed; **F** = fusecv prototyped or offered; **P** = proposal only; **R** = rejected or argued against. "Hook" says what exists in the rando today (option keys from fuse-settings.md 4.1).

| # | Feature | Proposed by | Evidence | Status | Hook / notes |
|---|---|---|---|---|---|
| D1 | Second bone snake when Chaos core < 500 HP | fusecv | `1471077797719052434` (fusecv, 2026-02-11, L7220) | J, F | relink .tar (not available); crashes with the QoL patch |
| D2 | Respawning Chaos eyes | fusecv; Jupiter | `1355904227632877780` (fusecv, 2025-03-30, L4090), `1471224366082691203` (jupiterclimb1, 2026-02-11, L7233) | J | `eyes=RespawnClassic` / `RespawnFastWeak`. fusecv: needs tweaks for Double Chaos (HP desync, only one core dying) |
| D3 | Weapon stat rando included | Jupiter, yemapparatus | `1442673490498162869` (jupiterclimb1, 2025-11-25, L7014), `1442632200121221190` (yemapparatus, 2025-11-24, L6996) | J (leaning) | `weaponstat=Random` / `RandomExcludeStarter` |
| D4 | Weapon stat rando with only element changes and minus attack, no plus rolls; exclude starter | yemapparatus | `1429542236387020962` (yemapparatus, 2025-10-19, L6981) | P | No such choice today. Needs a new option value. |
| D5 | Stronger minus rolls and weaker plus rolls | yemapparatus | `1442735071046930533` (yemapparatus, 2025-11-25, L7020) | P | Needs weapon-rando tuning |
| D6 | Vanilla starting weapon | Jupiter | `1408945465709297866` (jupiterclimb1, 2025-08-23, L5957) | J (idea) | `startweap=Vanilla` |
| D7 | Harder Graham (phase 2 spiral, double and variable-speed fireballs; phase 1 tweaks) | fusecv | `1421465794180546630` (fusecv, 2025-09-27, L6944), `1422786039692656701` (fusecv, 2025-10-01, L6966) | F | relink .tar; "kaizo" name. INFERRED Diamond candidate (Jupiter has not listed it) |
| D8 | Snake radar | fusecv | `1471239173045223656` (fusecv, 2026-02-11, L7242) | F | Unclear purpose |
| D9 | Enemy **speed** as a stat-rando modifier (+-50-100%) | yemapparatus (thread), texaninja | `1381758756974760070` (yemapparatus, 2025-06-09, T:variants), `1361127384790728845` (texaninja, 2025-04-13, L4266) | P | No speed stat in Aria's `enemystat` today. Dawn discussion: speed could softlock or add too much unpredictability (`1294382033820323840` (woodose, 2024-10-11, L1852), `1294382096508260383` (woodose, 2024-10-11, L1855)); +-20% suggested (`1294390206916591747` (monsnoon, 2024-10-11, L1861)). |
| D10 | Buff-only enemy stats, or every enemy guaranteed a buff plus some elemental weakness | exorionhagen; fusecv | `1355799545828868197` (exorionhagen, 2025-03-30, L4084), `1355904227632877780` (fusecv, 2025-03-30, L4090) | F (intent) | `enemystat` only has Vanilla/Random/RandomElementOnly, so this is not implemented |
| D11 | Max HP **or** DEF roll for random bosses | rainbopagn | `1368754598503776257` (rainbopagn, 2025-05-05, L4944) | P | Counterpoint: +DEF bosses decide a run before it starts (`1294349225454473348` (king_yamato, 2024-10-11, L1487)) |
| D12 | All enemies max +DEF | monsnoon (variants thread) | `1359935505524850729` (monsnoon, 2025-04-10, T:variants) | P | |
| D13 | Double + Spiral Chaos together | exorionhagen | `1355799545828868197` (exorionhagen, 2025-03-30, L4084) | R (fusecv) | Opposite-direction spirals cannot be dodged except with i-frame abuse (`1355904227632877780` (fusecv, 2025-03-30, L4090)) |
| D14 | Julius chasing the player through the map (an Ultra Instinct style feature) | faustbaudelaire; alundramm | `1360084145803628624` (faustbaudelaire, 2025-04-11, T:variants), `1306027158514176061` (alundramm, 2024-11-12, L3034) | P | INFERRED: the "JB-X rule" (`1364761498206994503` (max7572, 2025-04-24, T:variants)) refers to this or a similar variant; meaning not stated |
| D15 | Replace Creaking Skull with Giant Skeleton | texaninja | `1363641408422023321` (texaninja, 2025-04-20, L4321) | R (fusecv) | Only slows the start; Giant Skeleton is tankier, not harder (`1363700034092273734` (fusecv, 2025-04-21, L4324)) |
| D16 | Low-hit target (e.g. 40 hits; the winning Iron run took 86; 20 or less too luck-dependent) | Jupiter; yemapparatus | `1390249463595143178` (jupiterclimb1, 2025-07-03, L5480), `1390409492474368071` (yemapparatus, 2025-07-03, L5483), `1390410272086429757` (nightmanflock, 2025-07-03, L5492) | P | Needs a hit counter. The QoL in-game tracker could host it. |
| D17 | Soul stat rando (power, cost, element; a power-budget approach) | chat via yemapparatus; monsnoon | `1446773741957677228` (yemapparatus, 2025-12-06, L7123), `1446897149278163068` (yemapparatus, 2025-12-06, L7135), `1446919918355222830` (monsnoon, 2025-12-06, L7147) | P | New feature |
| D18 | Julius sub-weapons as souls/items | giratina776 | `1446876485741707354` (giratina776, 2025-12-06, L7132) | P | |
| D19 | ObsidianSoul: Find It, Use It for weapons and accessories only, armor locked; Julius breaks the Casual Clothes; OP reds and Curly allowed; vanilla starting armor | max7572 | `1359940413988798514` (max7572, 2025-04-10, T:variants) | P | `startarm=Vanilla`; a rules-only variant |
| D20 | Nothing banned but 1 HP (practically no-hit) | monsnoon | `1359941904837382366` (monsnoon, 2025-04-10, T:variants), `1359945308880109769` (monsnoon, 2025-04-10, T:variants) | P | Would need an HP patch (QoL starting stats can set HP) |
| D21 | 3 lives; each death turns a negative stat roll positive for a random set of enemies | woodose | `1359936335510503674` (woodose, 2025-04-10, T:variants) | P | |
| D22 | IronSoul All Souls | woodose | `1359933583132856461` (woodose, 2025-04-10, T:variants) | P | `reqallsouls` exists |
| D23 | Slow health drain | fusecv | `1419284902368514180` (fusecv, 2025-09-21, L6899) | F (test) | INFERRED candidate |
| D24 | Harmony-style flagged room configurations (e.g. post-Graham Skula) | fusecv | `1411119462522028153` (fusecv, 2025-08-29, L6625) | F (intent) | Engine feature, not difficulty per se |
| D25 | Chaos weak-to-poison with a lasting effect (today the core's DEF is recalculated every hit, so only the first hit benefits) | fusecv | `1364866482948804719` (fusecv, 2025-04-24, L4350) | F (intent) | Fairness fix |
| D26 | Co-op IronSoul (DeathLink, LoadoutLink, GearLink, BuffetLink) | max7572; fusecv (emu-coop script) | `1288279197638328371` (max7572, 2024-09-24, L753), `1289492676470902868` (fusecv, 2024-09-28, L846) | P | |
| D27 | Pick Copper or Iron on the title screen for the same seed | mr_kelly_r_flewin | `1354236596282589204` (mr_kelly_r_flewin, 2025-03-25, L4009) | R (fusecv: possible but pointless) | `1354415190489169930` (fusecv, 2025-03-26, L4023) |

### 5.4 Recurring requests (not DiamondSoul-specific)

| Request | Who | Evidence | State in current tools |
|---|---|---|---|
| More starting-weapon choices (a specific weapon such as Valmanway or Claimh) and more starting yellows (Triton, Wooden Golem) | beed28 | `1355905935708782813` (beed28, 2025-03-30, L4095) | `startweap` has tiers only; `startyellow` = None/Headhunter only (fuse-settings.md 4.1). fusecv: options were added on request (`1355904227632877780` (fusecv, 2025-03-30, L4090)) |
| Clearer Graham book text, e.g. "Req: Cagnazzo (Src: B. Golem)" | illumina25, beed28, monsnoon | `1344783398358487130` (illumina25, 2025-02-27, L3178), `1344785586916954173` (beed28, 2025-02-27, L3183), `1344956696757538827` (monsnoon, 2025-02-28, L3193) | Not implemented in the archive period |
| Remove fists or Cestus from the pool | rainbopagn | `1368756527116062832` (rainbopagn, 2025-05-05, L4980), `1368757110828961882` (rainbopagn, 2025-05-05, L4992) | Argued against as against the spirit (`1368757182522327121` (nightmanflock, 2025-05-05, L4998)) |
| Remove banned items from the pool; remove Hammer entirely (less honour-system tracking) | woodose (Dawn, also relevant to Aria) | `1286899525423726694` (woodose, 2024-09-21, L651), `1295109969942941756` (woodose, 2024-10-13, L2678) | QoL soft-bans instead |
| Level per boss | many (2024-09 onward) | 1.5 | `BossLevels4/6` |
| A tracker for IronSoul/IronSoul+ | Jupiter | `1379099268467396699` (jupiterclimb1, 2025-06-02, L5165) | QoL IronSoul preset plus its tracker |
| Enemy random stats without negative modifiers | exorionhagen | `1355799545828868197` (exorionhagen, 2025-03-30, L4084) | Not implemented (D10) |
| Hitbox viewer (Mandragora) | yemapparatus | `1394567212886397050` (yemapparatus, 2025-07-15, L5587) | dacoyaqi showed the scream hitbox only spawns while the skeleton hitbox is on screen (`1394848208013754439` (dacoyaqi, 2025-07-16, L5598)) |
| Races and tournaments (team format, spoiler races, "bosses defeated" benchmark) | mr_kelly_r_flewin, yemapparatus | `1329966906211565669` (mr_kelly_r_flewin, 2025-01-18, L3059), `1478864526005768263` (yemapparatus, 2026-03-04, L7275) | Social |
| IronSoul for Dawn, Portrait or SotN | cranjam and others | `1354983151730036797` (cranjam, 2025-03-28, L4030) | Dominus Collection compatibility blocks Jupiter's preferred version (`1354983740320780370` (yemapparatus, 2025-03-28, L4042), `1354984119007711322` (yemapparatus, 2025-03-28, L4051)) |

---

## 6. Known bugs and issues reported with the rando or QoL

| # | Date | Symptom | Cause / answer | Fix / status | Evidence |
|---|---|---|---|---|---|
| B1 | 2025-03-23 | **Chaos did not spawn** in the first Copper attempt | Graphics-slot allocation: Cockatrice's sub-entity (the shine in front of Soma) kept attack graphics in a high-value VRAM slot (slots 4-11), so Chaos could not load. The Update 72 auto-free ran only when the main entity died. The same mechanism can stop Graham's hands or Julius's Grand Cross. | Cleanup now also runs for red-soul sub-entities, and all red souls were checked (Update 75, 2025-03-24). Full write-up 2025-04-10. | `1353760750346436709` (yemapparatus, 2025-03-24, L3997), `1353793524394491978` (fusecv, 2025-03-24, L4000), `1360010371997630586` (fusecv, 2025-04-10, L4211), `1360010398107173016` (fusecv, 2025-04-10, L4215), `1360010426011746464` (fusecv, 2025-04-10, L4218), `1360010451907514480` (fusecv, 2025-04-10, L4221) |
| B2 | 2025-03-21 | BossLevels: the level-up came from the next regular enemy instead of Headhunter (also Legion) | EXP and the level check run before the boss flag is set. An extra check was added after the flag, but some bosses set it in special-case code. | Fixed for soul-dropping bosses (Update 74, 2025-03-22) | `1352520522587570218` (lordyharim, 2025-03-21, L3889), `1352581374766481478` (fusecv, 2025-03-21, L3903), `1353057706403168312` (fusecv, 2025-03-22, L3941) |
| B3 | 2025-09-02 | Hammer's shop had **no healing items**, even after all 8 bosses | Not a bug: there is no guarantee. Shop stock has 4 states (initial, +Headhunter, +Death, +both). | Working as designed | `1412267060817297571` (yemapparatus, 2025-09-02, L6727), `1412272314787041351` (fusecv, 2025-09-02, L6730), `1352342578963415071` (fusecv, 2025-03-20, L3866) |
| B4 | 2025-08-26 | QoL: **eating any item crashed or reset** (mGBA "unidentified BIOS call") | The patch was applied to a non-base ROM (SotN recolor; bytes overlapped the Weapon Box code) | User error | `1409951774026104914` (yemapparatus, 2025-08-26, L6121), `1409953561160450169` (yemapparatus, 2025-08-26, L6142), `1409966214104481812` (dacoyaqi, 2025-08-26, L6186) |
| B5 | 2025-09-01 | Reprise + Shanoa: broken graphics or blank screen | Data and code overlap | `ShanoaRepriseFix` IPS; QoL range adjusted | `1412145324994334831` (beed28, 2025-09-01, L6706), `1412169849655791647` (.xanthus, 2025-09-01, L6713), `1412195940806295624` (dacoyaqi, 2025-09-01, L6719) |
| B6 | 2026-02-11 | Relink patches + QoL crash | Incompatible patch styles | Use `copper_qol20260213.tar` | `1471226552346742966` (fusecv, 2026-02-11, L7239), `1472416426408018135` (fusecv, 2026-02-15, L7259) |
| B7 | 2025-06-02 | QoL tracker Lua mistake (globals) | Script bug | Fixed the same day | `1379218329109135410` (dacoyaqi, 2025-06-02, L5260) |
| B8 | 2025-08-26 | Accidental Doppelganger swaps | Attack+Ability input clashes with movement | Input changed to Select (2025-08-27) | `1409941523818086430` (jupiterclimb1, 2025-08-26, L6068), `1410380784937865289` (dacoyaqi, 2025-08-27, L6308) |
| B9 | 2025-04-24 | Spiral Chaos "weak to poison" helps only the first hit | The core's DEF is recalculated every hit. Of poison and petrify, one works and one does not (fusecv unsure which; monsnoon expects petrify to work). | Planned change; status unknown | `1364866482948804719` (fusecv, 2025-04-24, L4350), `1364896167833501777` (fusecv, 2025-04-24, L4356), `1364896477276672133` (monsnoon, 2025-04-24, L4359), `1365028305086189670` (yemapparatus, 2025-04-24, L4368) |
| B10 | 2025-03-30 | Double Chaos: HP desync, so only one core dies | Design issue | fusecv: needs tweaking | `1355904227632877780` (fusecv, 2025-03-30, L4090) |
| B11 | 2025-03-20 | Arena wrecking-ball challenge room is never in logic with enemy rando, so it never holds Slide | By design | n/a | `1352342775336665169` (fusecv, 2025-03-20, L3869) |
| B12 | 2025-03-20 | DSVEdit shows the shop lineup wrongly for rando seeds | Tool limitation | Check in game | `1352251940628729908` (fusecv, 2025-03-20, L3700) |
| B13 | 2024-10-07 / 2026-03-11 | Golems (Big Golem hand thrust, Golem arm swing) **double-hit** for double damage | Vanilla behaviour (fusecv) | n/a, a known hazard | `1292715022572589066` (jupiterclimb1, 2024-10-07, L880), `1481353538956300591` (yemapparatus, 2026-03-11, L7352), `1481371537255829646` (alundramm, 2026-03-11, L7358) |
| B14 | 2025-03-17 | Hovering Basilisk/Defender in the soul menu and cancelling still applies the attack penalty | Vanilla bug | n/a | `1351158994919755817` (monsnoon, 2025-03-17, L3276), `1351159090880970823` (monsnoon, 2025-03-17, L3285) |
| B15 | 2025-08-10 | Bael's lion head spawned without the body | Odd spawn failure (fusecv expected the reverse) | Unfixed in archive | `1404243456829689898` (fusecv, 2025-08-10, L5810) |
| B16 | 2024-09-20 | Rando warns after an IPS is applied before randomizing | Checksum mismatch, a warning only (fuse-pipeline.md) | Apply after randomizing, or ignore the warning | `1286717406730911766` (monsnoon, 2024-09-20, L470) |
| B17 | 2025-03-23 | Jupiter healed twice in Dance Hall (rule slip) | Manual tracking error | Motivated the QoL save-heal enforcement (INFERRED) | `1353748415489773680` (pawtacle, 2025-03-24, L3983) |
| B18 | 2025-08-30 | Mimic spawn lag | | Fixed (Update 86) | `1411498979971170455` (fusecv, 2025-08-30, L6666) |
| B19 | 2025-08-29 | Shanoa bat nerf could make high checks unreachable | Logic `high_flight`; the double-jump route works; estimated < 1/1000 risk | Accepted | `1411136696870895758` (dacoyaqi, 2025-08-29, L6648), `1411115769902792855` (fusecv, 2025-08-29, L6619) |
| B20 | 2025-11-28 | Corridor exits looped back into Corridor twice, so the player could not get out of Corridor | Area rando layout; no developer reply; the run continued (a later death to Manticore) | Unclear whether this is a bug | `1443755783052329031` (giratina776, 2025-11-28, L7058), `1444441680273997844` (giratina776, 2025-11-29, L7093) |
| B21 | 2025-04-07 / 2025-05-05 | Do Chaos stat rolls affect only the core? The eyes and orbs stayed at about 3000 HP; eyes have 0 DEF | Observation | n/a | `1358722658992394351` (alundramm, 2025-04-07, L4113), `1368778400034062367` (yemapparatus, 2025-05-05, L5079) |
| B22 | 2025-11-28 (changelog) | A heavy Valmanway with weapon stat rando can crash after a weapon swap mid-jump-slash | Vanilla timing plus heavy flag | Valmanway blacklisted from becoming heavy (Update 96) | changelog |
| B23 | 2025-06-02 | QoL `cmp` encoding at `0x08113EEC` | See 3.4 | Open | `1379147118442446960` (fusecv, 2025-06-02, L5226) |

Chaos and defense numbers that came up (useful for balancing; VERIFIED (text), not re-checked here):

* Chaos DEF is 120 with the eyes down, base 200; each eye kill is -10%; +DEF rolls are capped at 255 base DEF (`1358941547458199782` (illumina25, 2025-04-07, L4150), `1379839967907545170` (monsnoon, 2025-06-04, L5367), `1379850844358447144` (illumina25, 2025-06-04, L5379)).
* Enemy damage formula used by the community: (ATK - DEF/2) x (256 - DEF)/256 (`1358941547458199782` (illumina25, 2025-04-07, L4150)).
* At Lv1, Soma's CON is always 12; the strongest armor is Demon's Mail at +49 DEF (`1351511120451473541` (monsnoon, 2025-03-18, L3392)).
* 64 ATK is needed to deal 2 damage to neutral Chaos with all eyes down (`1363916829541793942` (illumina25, 2025-04-21, L4327)).

---

## 7. Gaps and open questions

1. The pre-2025-04-11 pastebin text is not archived. That Lightning Doll was on the OP-reds line is INFERRED.
2. The text of Jupiter's rules update after `aosrand_onedrop.ips` (2024-05) is not archived.
3. The "DiamondSoul changes list" Jupiter refers to (2026-02-11) is not in the archive. Only desperation snake, respawning eyes and (leaning) weapon stat rando are attested.
4. The content of `copper_qol20260213.tar`: which QoL features are included or excluded, and the exact IronSoul weapon ban list part. Attachment not downloadable.
5. What went wrong with stat rando in the 2026-02-09 run.
6. Whether Jupiter allows Doppelganger in standard Copper/Iron (discussion 2025-08-26, no ruling).
7. What `snake_radar` and `health_slow_drain` do exactly. Descriptions are one line each and the videos are unavailable.
8. Whether `aosrand_hide_dropinfo.ips` became part of any rando option (also open in fuse-settings.md 5.5).
9. The date of Jupiter's second IronSoul win (it falls between 2025-04-07 and 2025-10-17).
10. Whether an official Shanoa-mode ruleset was published (only proposals in the archive).
11. Which patch order (randomizer then QoL, or QoL then randomizer) the community uses for races and Jupiter's runs. It is not stated anywhere in the archive; see 2.9 and docs/re/combo-order.md section 10 (Gap G2).
