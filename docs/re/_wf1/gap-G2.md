# gap-G2 (confidence high)
FILES: ['tools/re/combo-oracle.js', 'docs/re/combo-order.md', 'tools/re/fuse-headless.js', 'docs/re/fuse-pipeline.md', 'docs/re/qol-options.md', 'docs/re/qol-engine.md', 'docs/re/fuse-logic.md', 'docs/re/community-rules.md']

Gap G2 is closed on synthetic data. I built an oracle that runs both orders from the two original bundles and diffs them: A = Fuse then QoL, B = QoL then Fuse. It is tools/re/combo-oracle.js, documented in docs/re/combo-order.md.

The order always changes the output. Fuse's ChecksumDisplay table at 0x08701400 (48 bytes; 23-30 of them differed) changed in all 20 runs (10 configurations x 2 fills). In order A the table is byte-identical to Fuse alone, so it says nothing about QoL settings. In order B it hashes the QoL bytes too. A re-implementation of the hash, java.util.Random and the coordinate ranges reproduced Fuse's table in every run.

For the standard pairings, nothing else differs:
- Fuse CopperSoul2024/2026 + QoL CopperSoul, and Fuse IronSoul + QoL IronSoul: only the marker table differs.
- The Fuse generation logs are identical in both orders.
- The QoL never read a byte Fuse wrote.
- Neither tool overwrites a byte the other wrote.

Three other order effects were found:
- Weapon stat rando + QoL auto-equip with weapon bans (gap item c). In order B, Fuse copies the shortened "[X]" names into its rebuilt strings. In order A, the "[X]" lands on strings nothing points to, so 6 banned weapons showed without the mark. 386-552 bytes differ.
- QoL Mute BGM + Fuse music rando (gap item d). In order B, Fuse dereferences all 32 repointed song entries. The resulting byte change on a real ROM is inferred.
- New: Fuse obfPickups + QoL "All bosses". In order B, Fuse XOR-encodes the QoL's Skula pickup entity; in order A it stays raw. This affects the SGLive2022-2025 presets with either QoL preset.

The gap's claim that Shanoa repoints songs Fuse's music rando parses is wrong. Shanoa writes sound entries 221/222 and 400-430; Fuse parses songs 1-28, 31-33 and 35.

For gap item b, fuse-headless.js gained checksumPolicy 'warn' (also --checksum-policy warn / FUSE_CHECKSUM_POLICY). It behaves like the site and stays separate from the DEBUG skip. Tested on both engines: the default still exits 3; warn records the page warning and proceeds.

The Discord archive never states which order players use. One message from the QoL author (re-applying the patch "to the same seed you sent") points to order A; one remark about a "base file" is ambiguous.

My recommendation is order A as the default, with a toggle for order B. The order should be part of the share link, because the markers differ by order. The UI should warn in the weapon-ban and obfPickups cases.

I added "Gap G2 resolution" notes to fuse-pipeline.md (section 6, 11.1-11.3, risks table), qol-options.md (section 2 row, section 7), qol-engine.md (sections 11, 14), fuse-logic.md (sections 9, 16) and community-rules.md (2.9, 3.4 table, section 7 item 11).

## Key findings
- Order always changes bytes 0x08701400-0x0870142F, the ChecksumDisplay table (23-30 of 48 bytes differed in 20/20 runs). In Fuse->QoL it equals Fuse alone, so QoL options are not covered. In QoL->Fuse it hashes the QoL bytes. The ChecksumDisplay code at 0x08701430-83 and the hook at 0x080064E8 do not depend on order. VERIFIED: the re-implementation of hash + java.util.Random + KG/LG ranges (pretty 11394-11431, 8509) matches Fuse every time.
- The QoL help says the order only changes the naming-screen corners (qol 12387). ChecksumDisplay's x ranges 6-40 / 198-232 and y ranges -8..33 are exactly the top corners of 240x160, which corroborates the marker meaning that fuse-pipeline.md had as INFERRED.
- For the standard pairings (Fuse CopperSoul2024/2026 + QoL CopperSoul, Fuse IronSoul + QoL IronSoul), only the ChecksumDisplay table differs. The Fuse generation logs are identical, no RNG perturbation was found, and no byte is written by both tools. VERIFIED on synthetic fills P and Q.
- (c) weaponstat copies the old weapon name from the working ROM (pretty 5207-5214) into the block at 0x0870E000. With QoL auto-equip bans applied first, names become e.g. '[X]ClaimhSolas-'. With QoL applied after, the QoL renames strings that are no longer referenced, so rebuilt banned weapons show no [X] (6 such weapons in the runs). 386-552 bytes differ, including the string-table pointers (#123+k) that follow.
- (d) QoL Mute BGM repoints song entries 1..36; Fuse parses songs 1-28, 31-33, 35 (pretty 8776-8781, 12444). In QoL->Fuse, MusicPitchRando reads all 32 QoL pointers (VERIFIED). The real-ROM byte effect is INFERRED. The claim that Shanoa conflicts with music rando is refuted: Shanoa's entries 221, 222 and 400-430 are disjoint from that list (qol 9535, 10194-10199).
- New: Fuse obfPickups (PickupsEncode, pretty 12695) XOR-encodes the QoL All-bosses Skula entity 0x085211DC (+6 kind, +10 id) only when the QoL runs first. The QoL spawn hook 0x08113E20 compares that entity's raw ROM bytes with the Graham item 0x08520BAC, so its behaviour is affected in both orders. The in-game effect is INFERRED. Affects SGLive2022-2025 + either QoL preset.
- (b) The QoL always moves Fuse's input checksum off 0x8EC1D811 (synthetic deltas 0xC1EC99AC, 0x39624AF9, 0xF8C6F238). fuse-headless.js now has checksumPolicy 'warn' (CLI --checksum-policy warn / --checksum-warn, env FUSE_CHECKSUM_POLICY), separate from FUSE_DEBUG_SKIP_CHECKSUM. VERIFIED on the ui and direct engines: default exit 3; warn records pageWarning, adds a SITE-POLICY warning and proceeds.
- The QoL read 0 Fuse-written bytes in every run (renamer scanned 780 B and 1,164 B; Weapon Box reads rom[0]). So the QoL's own output is identical in both orders; only Fuse's output depends on the order.
- Fuse's IPS 'After' slot is equivalent to Fuse->QoL (ChecksumDisplay runs inside Zt before the After patches, pretty 5269/6923), and the 'Before' slot to QoL->Fuse.
- Community evidence for the order is limited. The QoL author's message 1409954296308699199 (L6166, 're-applying the patch to the same seed') points to Fuse->QoL; Jupiter's 'base file' remark 1410131165284798485 (L6257) is ambiguous. No race order is stated.
- Recommendation: default Fuse->QoL ('QoL as After stage'), with a toggle for QoL->Fuse and the order recorded in the share link. Warn about, or suggest QoL->Fuse for, weaponstat+bans and obfPickups+All bosses. Validate the clean ROM once before either tool runs.

## Open questions
- The relayed user message ('Sorry, forgot to send that link') contained no link. Confirm whether a URL was meant to be part of this task.
- Real-ROM run still needed. Run `node tools/re/combo-oracle.js run --engine real --rom aos.gba ...` for every configuration in docs/re/combo-order.md Appendix A and cross-check one run per order on the two original sites. The engine 'real' path refuses a non-clean base and with --debug-skip-checksum reaches Fuse generation, which fails on synthetic data as expected.
- In-game behaviour of the QoL Skula copy (entity 0x085211DC) under Fuse obfPickups in both orders. Needs a ROM and an emulator: Fuse's decoder at 0x08702100 vs the QoL's raw-byte comparison with 0x08520BAC at code 0x08113E20.
- Whether Fuse PaletteRando's room walk (roots 0x0850EF9C/0x0852320C) touches any palette or graphics the QoL edits (Shanoa portrait palette 0x082097D8, Doppelganger). The synthetic minimal rooms cannot exercise this.
- Real-ROM bytes for Mute BGM + music rando: whether the null song 0x0827DCB0 has tracks (synthetic headers were forced to 0 tracks).
- The [DEBUG-SYNTH] strptr assumption that string #123+k points at the k-th entry of the 0x080F2D20 weapon-name table on the real ROM.
- Fuse statement Zt#38.1 (Dracula-soul book texts, pretty 4951) aborts on synthetic data in both orders, so its reads and writes were not observed.
- docs/re/fuse-patches.md row A22 still marks 'ChecksumDisplay computed before IPS After' as INFERRED. It is now VERIFIED by code (pretty 5269 vs 6923). I left it untouched because that file was outside this gap's related-files list.
- Which order the community uses for races; ask on the Discord or compare markers on a published race seed.
