# community-rules (confidence high)
FILES: ['docs/re/community-rules.md', 'tools/re/kemono-cite.js']

I read all of research/kemono/ironsoul_channel.txt (7431 lines, 2265 posts, 2024-09-18 to 2026-03-23) in chunks, plus the IronSoul pastebin, the two forum threads, the Dawn rules doc (misnamed coppersoul_gdoc.txt) and the Fuse changelog. The result is docs/re/community-rules.md, with 466 message citations. Each citation gives message id, author, UTC date and line number. The new tool tools/re/kemono-cite.js generated them and re-checks them (`verify`: 0 mismatches). It can also `show` and `grep` messages.

The doc has a master timeline and covers all six requested topics:
- IronSoul: the pastebin rules, the full rule-change history, and a consolidated current ruleset.
- CopperSoul: origin and naming, the 2024 rules, what changed for 2026, Softcore, Shanoa mode and the "lite" practices, with consolidated 2024 and 2026 rule sections.
- QoL patch: author, a dated update table, design rationale, conflicts, the tracker, and fusecv's relink port.
- A table of every IPS and relink patch posted.
- DiamondSoul: naming history, what Jupiter has committed to, and a 27-item candidate feature list with proposers.
- A table of 23 reported bugs and issues.

I checked the preset differences in research/pretty/fuse.js myself. CopperSoul2024 is IronSoul plus StartArmorMid and LevelExpBossLevels6; CopperSoul2026 adds WeaponStatRandomExcludeStarter (lines 1494-1499, 27865, 29246, 29586). Where useful, the doc cross-references the sibling docs fuse-settings, fuse-patches, fuse-logic and qol-options instead of repeating them.

**Deviation from the brief:** the brief asked for quotes of up to 25 words, but copyright limits apply to this content. So Discord prose is paraphrased with message IDs, and only names, numbers, filenames, option values and UI labels are copied exactly. `kemono-cite.js show <id>` prints any original message.

Attachments (.ips/.tar) were not downloadable, so patch behaviour comes from the posts only. The relayed user message mentions a link, but no link was included, so nothing was fetched.

## Key findings
- Current IronSoul rules (VERIFIED: pastebin snapshot plus channel):
- One save-room heal per area; Reservoir and Cemetery count as separate areas (2025-06-02).
- No Mina, no Hammer.
- Find It, Use It, duplicates included; gear breaks back to the starting loadout after each boss.
- One of each consumable (Anti-Venom and Uncurse Potion excepted); Flesh Golem allowed for Rotten Food.
- Graham only after all earlier bosses; a banned soul listed in a book may be used against Graham; rush souls only for the waterfall.
- Bans: healing souls Dryad/Persephone/Alura Une/Succubus/Giant Worm; rush Manticore/Devil/Curly; invincibility Kyoma Demon/Final Guard; OP reds Nightmare/Slime; 7 OP weapons.
- Lightning Doll was unbanned on 2025-04-11 and the pastebin was edited.
- Glitchless means no bat or cow zips; the early Garden route and the bat through the DDR wall hole are allowed (2024-09-18). Farming is allowed but discouraged by the speedrun ethos. With the QoL patch the mandatory start save for suspends is no longer needed.
- CopperSoul history: king_yamato coined the name for an easier tier on 2024-09-18. Jupiter picked it after the first IronSoul win (2025-03-19 poll). The rando preset was added 2025-04-10 (Update 76). The first CopperSoul win was 2025-06-01, about 1:30:30.
- CopperSoul 2024 vs IronSoul:
- Randomizer side (VERIFIED in code): starting armor RandMid instead of RandLow; BossLevels6 instead of Lv1, giving one level per dead-end boss (Great Armor, Big Golem, Headhunter, Death, Legion, Balore), cap level 7. fusecv's 'final guard' was a slip; boss mask 0x9072.
- Rules side: Mina heals once, one Hammer purchase, no weapon bans, no OP-red bans. Healing, rush and invincibility soul bans stay.
- Source: the QoL RULES panel (pretty/qol.js about 12280-12377) and the QoL CopperSoul preset.
- CopperSoul2026 (Update 97, 2026-02-08; Discord 2026-02-09) changes only weaponstat=RandomExcludeStarter. Why:
- 2025-08-23: Jupiter and fusecv debated weapon stat rando as a standard; it adds late-game options but encourages resets.
- 2025-08-30: the exclude-starter option arrived (Update 86) to remove the reset incentive.
- 2025-11-24/25: consensus that without weapon rando only Ronginus clears Jupiter's 80+ ATK Chaos threshold.
- The QoL patcher has no 2026 preset.
- QoL patch by dacoyaqi, updates:
- 2025-06-02: release plus tracker (mGBA Lua socket server and exe).
- 2025-07-07: presets and Weapon Box. 2025-07-11/13: soul bans, disable equipping, [X] renaming.
- 2025-07-20: Softcore mode and press-down-to-save.
- 2025-08-25/26: starting stats, Doppelganger, HoD quicksave, Shanoa mode, select-data marker, BGM mute.
- 2025-08-27: Doppelganger input moved to Select. 2025-08-28/29: Shanoa cooldowns, bat MP cap 27, familiar MP leech.
- 2025-09-01: final update.
Design: code in the German bestiary flavour text (0x08113DF0), data at 0x087AC000, the boss-rush timer RAM reused for save-heal/Mina/Hammer state. Its first build collided with Fuse's BossLevels hook at 0x080D7080 and was moved.
- fusecv's copper_qol20260213.tar (2026-02-15) is a relink re-implementation of the core QoL features. It is not complete and less customizable; parts can be ejected via '+' in the rando Patches view. It includes an IronSoul weapon ban list part that Copper players should remove. Its purpose is compatibility with other relink patches, because relink patches crash alongside the original QoL patch.
- Patches posted:
- fusecv's 4 IronSoul IPS patches (hidden equipment, hidden drop info, spiral Chaos, one drop) became rando options in Update 64 (2024-07-01); hide_dropinfo has no matching option.
- monsnoon's glass-cannon level-up IPS; .xanthus's ShanoaRepriseFix IPS.
- fusecv relink patches: magnes (OoE Magnes on candles, replaces Flying Armor, vanilla ROM only), health_slow_drain (test), graham2_kaizo / graham_kaizo (harder Graham fireball patterns), desparation_snake (second bone snake under 500 Chaos core HP), snake_radar (unclear), petrify_platform (petrified enemies become platforms).
- DiamondSoul: 'diamond soul' was first suggested 2025-04-13 (faustbaudelaire). By 2025-06-09 Jupiter had teased it. On 2026-02-11 Jupiter put the desperation snake and respawning Chaos eyes (rando option eyes=RespawnClassic/RespawnFastWeak) on a 'DiamondSoul changes list'. He leans towards including weapon stat rando and floated a vanilla starting weapon. Other candidates with proposers: minus-only weapon rolls, enemy speed rolls, buff-only enemy stats, harder Graham, Julius chasing, low-hit targets, soul stat rando, ObsidianSoul, 1 HP.
- Bugs:
- Chaos failed to spawn in the first Copper attempt (Cockatrice sub-entity held a VRAM slot); fixed in Update 75.
- BossLevels level-up was delayed to the next enemy; fixed in Update 74.
- Hammer with no healing stock is working as designed (no guarantee; 4 shop states).
- QoL crash on eating items came from patching a non-base ROM.
- Reprise + Shanoa overlap, fixed by an IPS.
- Relink patches crash together with the QoL patch.
- Chaos weak-to-poison helps only the first hit (core DEF recalculated every hit).
- Golem double hits and the Basilisk menu bug are vanilla behaviour.

## Open questions
- The pre-2025-04-11 pastebin text is not archived, so the claim that Lightning Doll was on the OP-reds line is INFERRED. Any other old-version differences are unknown.
- The text of Jupiter's rules update after aosrand_onedrop.ips (2024-05-02) is not archived.
- The full 'DiamondSoul changes list' Jupiter refers to (msg 1471224366082691203) is not in the archive. Only desperation snake, respawning eyes and (leaning) weapon stat rando are attested.
- Which QoL features copper_qol20260213.tar includes or excludes, and the exact content of its IronSoul weapon ban list part. The attachment was not downloadable.
- What went wrong with stat rando in the 2026-02-09 Jupiter run (msg 1470308037171351713), and whether it directly caused the CopperSoul2026 preset.
- Whether Jupiter allows Doppelganger (QoL) in standard Copper/Iron runs. Discussed 2025-08-26 with no ruling.
- What snake_radar20260211.tar and health_slow_drain20250921.tar actually do; each has a one-line description and the videos are unavailable.
- Whether aosrand_hide_dropinfo.ips was folded into hidePickups/dropOnce or dropped (also open in fuse-settings.md 5.5).
- The date of Jupiter's second IronSoul win (between 2025-04-07 and 2025-10-17).
- Whether an official Shanoa-mode ruleset was published; only proposals exist (easier than Copper, weapon stat rando + HoD suspend + Doppelganger, possibly the rando IronSoul preset with the QoL CopperSoul preset).
- Whether giratina776's looping-Corridor layout (msg 1443755783052329031) is an area-rando logic bug or just a legal but odd layout.
