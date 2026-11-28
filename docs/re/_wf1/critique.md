# Critique

Project root: C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241. The paths in relatedFiles are relative to it.

The settings layer is complete and checked against running code for both tools. I re-ran `node tools/re/fuse-ui-harness.js verify` (80/80 pass) and `node tools/re/qol-headless.js --selftest` (pass: the direct and UI-driven outputs are byte-identical in 14 cases).
- Fuse: the 40 options are complete; all 30 presets have full 40-key values, including the three-field IronSoul / CopperSoul2024 / CopperSoul2026 difference, which I re-checked at pretty/fuse.js 1494-1499. The share-URL builder and parser, version lock, localStorage codec and checksum are reproduced exactly.
- QoL: the 32 controls, both presets, the URL codec, the fixed feature order and the bump allocators are complete.
- So a combined UI can expose every option and preset of both tools today.

The obstacle is reproducing the output bytes exactly:
1. **No real ROM** (G1). Fuse has never produced an output ROM. For the Soul presets even the item placement is unverified, because enemy=RandomPM20 draws from the RNG using real room data before the logic router runs.
2. **Patch order between QoL and Fuse** (G2). It is unspecified, no harness composes the two, and it changes the bytes: Fuse's name-entry checksum table at 0x08701400, the input-checksum warning, weapon-stat names versus QoL's in-place '[X]' renaming, and the song table.
3. **No byte-exact engine path chosen** (G3). The originals are byte-exact only when their closed-source code is run, which needs the authors' permission. A reimplementation is missing exact specs for MajorCounter, enemy-stat name text, weapon-stat icons and names, and collection iteration order (G4).
4. **Fuse's relinker** (G5) is an inline UI closure that cannot be called headlessly, and QoL cannot coexist with relinked ROMs.

Other things I checked in the sources:
- pretty/fuse.js 1929-1954: seeding, the obfPickups extra draw and the Dracula-soul draws.
- pretty/fuse.js 5140-5162 and 8460-8475: hidePickups also applies the bestiary-screen hide-drops patch, which settles the open aosrand_hide_dropinfo question.
- pretty/fuse.js 5240-5263: weapon strings are written at 0x0870E000 and the icons in place.
- pretty/fuse.js 12234-12300: MajorCounter builds its tables from constants plus the placement map; that algorithm is not documented.
- pretty/fuse.js 11780-11880 and 17353: enemy-stat name text, where uy is Character.isLowerCase.
- pretty/qol.js 9995-10030: Weapon Box text written in place.
- pretty/qol.js 12378-12392: the QoL patch-order help text.
- The Discord archive has no evidence of which order players use.

The relayed request 'Sorry, forgot to send that link' arrived without a URL, so no link was used. If it pointed to copper_qol20260213.tar, the tracker 1.1 zip, or a newer site build, it would close parts of G5 and G10.

## G1 (P1) Ground truth: no real ROM, so no Fuse output has ever been produced
Fuse has never written a complete output ROM in any run (fuse-pipeline.md 11.4: every synthetic run crashes, and 'Nothing was written to an output ROM'). Ten stages are documented from code only (fuse-patches.md 4.4): EnemyRandomizer, DoorRandomizer, EnemyGuarenteeSoul, WeaponStatRando, PaletteRando, MusicPitchRando, the DoubleChaos list copy, PickupsEncode entity encoding, the Dracula book texts and the HidePickups tiles. This hits the Soul presets hardest. IronSoul, CopperSoul2024 and CopperSoul2026 all use enemy=RandomPM20, and enemy rando draws from the single RNG stream before the logic router, with the number of draws depending on real room data (fuse-logic.md section 18, rows 6 and 10). So for these three presets even the item placement and spoiler are unverified. All preset runs crash in EnemyRandomizer$.Ek (fuse-pipeline.md 11.4), and the 6,800-seed placement statistics cover enemy=Vanilla only (fuse-logic.md 5.8). On the QoL side, the '[X]' ban renamer #ti has only run on planted fake name tables (qol-engine.md 4.1 and 17). Nobody has confirmed that a dump with CRC32 35536183 (QoL help, pretty/qol.js 12383) gives Fuse checksum 0x8EC1D811 (fuse-pipeline.md 14.3). Without this, 'reproduces the originals' bytes exactly' cannot be tested for any preset.

Approach: Ask the user to supply their own legally dumped ROM locally. Never download one, and never commit ROM bytes. Then write tools/re/golden-run.js to: (1) print the CRC32 and the Fuse checksum and assert both expected values; (2) run `fuse-headless.js --crosscheck --trace` for IronSoul, CopperSoul2024 and CopperSoul2026, every single option value and about 20 seeds each; (3) re-run `fuse-rom-writes.js run` and the sweep on the real ROM, and regenerate docs/re/fuse-rom-usage.json with real data-dependent ranges; (4) run qol-headless on vanilla and on the Fuse outputs. Store only hashes, changed-range lists and spoiler logs in docs/re/golden/*.json, to use as the regression oracle for the combined UI.
Files: ['tools/re/fuse-headless.js', 'tools/re/fuse-rom-writes.js', 'tools/re/fuse-logic-run.js', 'tools/re/qol-headless.js', 'docs/re/fuse-pipeline.md', 'docs/re/fuse-patches.md', 'docs/re/fuse-logic.md', 'docs/re/qol-engine.md']

## G2 (P1) QoL + Fuse composition order: undocumented, untested, and it changes the output bytes
No document or harness composes the two tools; fuse-headless and qol-headless are separate oracles. The QoL help says either order works and that order only changes the naming-screen corner graphics (pretty/qol.js 12378-12392). Code reading shows more than that:
(a) Fuse's ChecksumDisplay runs last inside Zt. It hashes Fuse's working ROM and writes 12 position pairs at 0x08701400 (fuse-pipeline.md section 6). With QoL applied first (QoL->Fuse), that table hashes the QoL bytes too; with Fuse->QoL it does not. These are the 'corner graphics' racers compare.
(b) With QoL->Fuse, Fuse's input checksum no longer equals 0x8EC1D811. The site only warns, but fuse-headless refuses by default (exit 3, fuse-pipeline.md 11.3), so the harness cannot even run that order.
(c) weaponstat (CopperSoul2026) rebuilds weapon name strings (string #123+idx) at 0x0870E000 and repoints them (pretty/fuse.js 5259-5260). QoL equipment bans rename in place, by scanning 0xF2D20/0xF30E4 for 01 00 markers (qol-engine.md 4.1). With Fuse->QoL, the '[X]' lands in strings nothing points to any more. With QoL->Fuse, Fuse copies '[X]...' into the new names (max 30 bytes).
(d) QoL muteBGM and Shanoa repoint song-table entries that Fuse's music rando parses (songs 1-28, 31-33, 35).
The Discord archive has no evidence of which order players use; a grep of ironsoul_channel.txt found none, and community-rules.md 2.9 only infers the QoL pairing for 2026. A combined UI cannot claim byte-exactness until it chooses an order and verifies it.

Approach: Write tools/re/combo-oracle.js that runs fuse-headless and qol-headless in both orders and diffs the outputs. Add a mode to fuse-headless that only warns on a checksum mismatch, like the site; keep it separate from the DEBUG skip. Document every range that differs by order in a new docs/re/combo-order.md, run on synthetic data now (use the fuse-rom-writes working copy) and on the real ROM later. Recommended default: Fuse first, then QoL, treating QoL as an 'After' stage, so the naming-screen icons match Fuse alone for the same seed. Offer the other order as a toggle so users can match people running the originals.
Files: ['tools/re/fuse-headless.js', 'tools/re/qol-headless.js', 'docs/re/qol-options.md', 'docs/re/qol-engine.md', 'docs/re/fuse-pipeline.md', 'docs/re/fuse-logic.md', 'docs/re/community-rules.md']

## G3 (P1) Architecture: wrap the original engines or reimplement them
No document decides how the combined UI will get byte-exact output. The only path that is byte-exact today is running the original closed-source code. fuse-headless's direct engine calls Zt through a one-line injected eval hook (fuse-pipeline.md section 12), and qol-headless calls the patcher class $M. A clean-room reimplementation is not yet possible from the docs (G4, G6), and none exists to compare against the original. Embedding the two bundles would redistribute closed-source code by fusecv and dacoyaqi. That needs their permission or a design that fetches the original bundles at runtime. This choice decides which of the other gaps actually block.

Approach: Decide explicitly and record it in docs/re. Option A: wrap. Load m03 with the hook, and call Zt, IPSFile and the ReplaceLink code once it is extracted (G5). Call QoL's $M through the exported module scope. Get written permission from both authors. Option B: reimplement. Treat the original engines as test oracles only, and build differential harnesses per stage. Stages 1-13 (logic and placement) already run on synthetic ROMs, so a JS reimplementation can be diffed against Zt over thousands of seeds today. In both cases, keep the original-engine path as the reference.
Files: ['docs/re/fuse-pipeline.md', 'tools/re/fuse-headless.js', 'tools/re/qol-headless.js', 'research/fuse-modules/m03.js']

## G4 (P1) Reimplementation specs missing for stages used by the IronSoul and CopperSoul presets
If we reimplement (G3 option B), the docs are not a byte-exact spec for four stages the Soul presets use:
(a) MajorCounter (majctr=true in all three Soul presets). Only bytes captured from synthetic runs exist (fuse-patches.md 3 and 4.2). The table generator at pretty/fuse.js 12234-12357 builds 12 per-area lists from the constants Sa().hH and gH and from the placement map t.Yn(), iterated in Scala Map order. Neither the algorithm nor that order is documented.
(b) EnemyStatRando name strings (enemystat=Random in all Soul presets). fuse-logic.md 8.2 lists the parts. It gives no byte-level grammar: the separator emitted by ua(), the glyph codes from TQ() after 'W-'/'R-', and the order of the mods (pretty 11780-11880) are missing. uy is only INFERRED there, though the code shows it is Character.isLowerCase (pretty 17353).
(c) WeaponStatRando (CopperSoul2026). The 4bpp icon de-interleave, the per-pixel edits done by Cs(t,x,y,c) and ss(cs(),p,0|8) for the element, heavy and attack marks (pretty about 5240-5258), and the byte values of the element glyph and the suffix are not specified. fuse-logic.md 9 says only 'decoded, edited and re-encoded'.
(d) Collection order wherever nextInt picks an index. The AreaTechTiers2 router's candidates 'grouped by area' (fuse-logic.md 5.2 steps 7-8) and the MajorCounter map are both affected, and an order mismatch silently changes every later draw.

Approach: Extend fuse-logic.md with exact pseudo-code for (a)-(c) and state the iteration order of every collection a nextInt picks from. Verify against the original with no ROM: (a) diff the MajorCounter bytes from fuse-rom-writes across 1000 seeds; (b) plant fake enemy names via the string-pointer table at 0x08506B38+605*4 ([DEBUG-SYNTH]) and diff the strings written at 0x08704000; (c) plant a pointer-sane icon table (fill P) and weapon names, then diff the icons and the strings written at 0x0870E000; (d) diff the router's 'Placed ...' logs over many seeds.
Files: ['docs/re/fuse-logic.md', 'docs/re/fuse-patches.md', 'tools/re/fuse-rom-writes.js', 'tools/re/fuse-logic-run.js', 'research/pretty/fuse.js']

## G5 (P1) Fuse Patches view: the relinker cannot be called without Fuse's React UI, and QoL is incompatible with relinked ROMs
ReplaceLink, the 'Relink Obj/Tar' mode of Fuse's Patches view, is an inline closure inside the Randomize click handler (pretty 6385-6916). fuse-pipeline.md section 12 lists it as 'Not callable without the UI', and the direct engine cannot apply relink patches. A combined UI that exposes all Fuse features therefore cannot run relink patches in the wrapped design, and has no verified reimplementation in the other. The algorithm is described in fuse-patches.md 6.5, and the probe 6.6 shows the real relinker's output on one synthetic ROM. A relink also shifts every vanilla data address and all of Fuse's free space, so QoL's fixed addresses (hooks plus pools at 0x08113DF0 and 0x087AC000) break on relinked ROMs (qol-options.md 7; fusecv at ironsoul_channel.txt L7239). fusecv's relink port copper_qol20260213.tar could not be downloaded (community-rules.md 3.6). This also matters for the later DiamondSoul work, since the desperation snake and Graham kaizo patches are relink-only.

Approach: Wrapped design: at runtime, cut the closure source (pretty 6385-6916) out of m03 and eval it in module scope through the existing hook, the way qol-engine extracts the preset switch. Reimplemented design: port fuse-patches.md 6.5 and check it byte for byte with tools/re/fuse-relink-probe.js, using all five SDK tars plus the delete/insert/retarget cases. For QoL with relink, either block the combination as the originals effectively do, or map every QoL fixed address through Fuse's RelinkRebaseConfig converter. Ask the user or fusecv for copper_qol20260213.tar.
Files: ['docs/re/fuse-patches.md', 'docs/re/fuse-pipeline.md', 'tools/re/fuse-relink-probe.js', 'docs/re/qol-options.md', 'docs/re/community-rules.md']

## G6 (P2) Reimplementation specs for stages outside the Soul presets (still needed for 'all options')
Several byte-exact details are missing or code-only for options used by other presets or exposed in the UI:
(a) palette (the SGLive presets use Mode1.5). The HSL to BGR555 conversion and rounding are not given, and palette blocks are visited in Scala immutable-Set hash order (fuse-logic.md 15, step 1), which is unspecified.
(b) music. The MP2K parser's op table and the gbautils.mp2k.ScaleLogic$ scale tables were not dumped (fuse-logic.md 16 and 21.6).
(c) obfPickups (SGLive2022 and later). The exact XOR-key derivation from the entity address and the 256-byte table is not given (fuse-patches.md 4.4).
(d) soulGuaren. The generated code and table at 0x08702C00 were never observed.
(e) DoorRandom. It found 0 pairs on synthetic data, so its pairing and RNG use are unverified (fuse-logic.md 7.2).
(f) Variable assembled blocks were captured only for single options and the 30 presets. CharInitHook depends on startshop x startacc x backdash x startyellow (96 combinations), and BaloreKnockback, ChaosEyeRespawn and the allocator order also vary. Arbitrary combinations are unverified.

Approach: For (a)-(d), extract the exact formulas and tables from pretty 12536-12592, 8787-8790, 12435-12515, 12665-12700 and 11499-11549, and dump the ScaleLogic tables at runtime with fuse-logic-dump. For (f), extend the fuse-rom-writes sweep with pairwise and about 500 random option combinations on fills A and B, and keep the fixed-address blocks as golden data. Recheck (e) and the data-dependent stages after G1.
Files: ['docs/re/fuse-logic.md', 'docs/re/fuse-patches.md', 'tools/re/fuse-rom-writes.js', 'tools/re/fuse-logic-dump.js']

## G7 (P2) Unknown overlap between Fuse's data-dependent writes and QoL writes
The '0 overlapping ranges' result (qol-options.md 7 and qol-engine.md 14) only intersects QoL with the fixed ranges in fuse-rom-usage.json. Fuse's data-dependent writes were never intersected. Unchecked pairs:
(1) Fuse rewrites the Dracula book texts (strings 374-376, pointers 0x08507110-0x0850711B) in place with no length check (fuse-logic.md 13). QoL writes in-place text at 0x080F2C9A ('Weapon Box', 11 bytes), 0x080F3F02 (the Skull Key description, 43-45 bytes, with no length check of its own), 0x080F502A (Chaos Ring text) and 0x080F8EFE (the tracker string). If the book or Skull Key descriptions are adjacent, an overflow makes the result depend on order.
(2) Fuse recolors weapon icons in place through the icon table 0x084F1060 and writes the HidePickups icon-181 tiles. QoL writes the Weapon Box icon rows at 0x081C6A44 and 0x081C6C44.
(3) Fuse's enemy rando and obfPickups XOR rewrite room entities, while QoL turns the entity at 0x085211DC into a Skula pickup and byte-compares it with 0x08520BB1.
(4) Fuse's palette rando rewrites room palettes, while QoL edits palettes at 0x082097D8, 0x081183D8 and 0x081183EE and writes 87 Shanoa blobs at 0x081604A8-0x0865006B.

Approach: After G1, run fuse-rom-writes on the real ROM for every option, append the observed data-dependent ranges to fuse-rom-usage.json, and re-run `qol-harness.js overlap` and `qol-diffmap.js` against them. Also print the real pointers and lengths of strings 373-379 and of the Skull Key name and description slots, to settle (1) directly.
Files: ['docs/re/fuse-rom-usage.json', 'docs/re/qol-writes.json', 'tools/re/qol-harness.js', 'tools/re/qol-diffmap.js', 'tools/re/fuse-rom-writes.js']

## G8 (P2) Trust in fuse-rom-usage.json values produced under [DEBUG-CONTINUE]
fuse-rom-writes.js recompiles Zt with every statement wrapped in try/catch (fuse-patches.md 1). Once one stage throws partway through, later RNG draws and allocator positions no longer match a real run. Examples: EnemyRandomizer throws in every enemy configuration, including all Soul presets. Values that then depend on RNG or on the allocator are not real values: the anti-manip word at 0x080041A4, the allocator layout from 0x0870F000, the MajorCounter tables, the ChecksumDisplay table and the shop lists. The JSON does not mark which byte values are safe to use as golden data and which only have correct addresses.

Approach: Add a per-range field to fuse-rom-usage.json, such as valueTrust = fixed-code / rng-after-exception / data-dependent, using the exception list the sweep already records. Use only 'fixed-code' bytes as golden data until the G1 real-ROM run replaces the rest.
Files: ['tools/re/fuse-rom-writes.js', 'tools/re/fuse-rom-usage-build.js', 'docs/re/fuse-rom-usage.json', 'docs/re/fuse-patches.md']

## G9 (P2) QoL reimplementation templates (only if QoL is not wrapped)
The QoL engine is fully characterised and its oracle is byte-exact (I re-ran `qol-headless --selftest`: PASS). For each feature, though, docs/re/qol-writes.json and qol-code-listing.txt only hold the resolved bytes of single-option runs plus a few combinations. A reimplementation needs each feature's code and data template with its relocation sites (BL offsets, #u1 pointers, immediates such as `movs r1,#len`), because pool addresses change with every set of enabled features (qol-engine.md 4 and 7). No machine-readable template set exists.

Approach: Either port $M feature by feature from pretty/qol.js 9788-10785 and diff it against qol-headless on random option combinations (about 1000 random settings, synthetic ROM with [DEBUG-SYNTH] name tables), or generate templates automatically. To generate them, run each feature twice with the JM allocator bases shifted and mark the bytes that differ as relocations.
Files: ['docs/re/qol-engine.md', 'docs/re/qol-writes.json', 'docs/re/qol-code-listing.txt', 'tools/re/qol-headless.js', 'tools/re/qol-diffmap.js']

## G10 (P2) Permission to reproduce closed-source text, graphics and images in the UI
An exact UI copy needs content we may not redistribute. On the Fuse side: the Option Info, FAQ, changelog and credits texts (modules 25-28). On the QoL side: the help panels and changelog, which the docs deliberately paraphrase (qol-options.md, community-rules.md); the Shanoa and Doppelganger sprite blobs (docs/re/qol-blobs, the author's own sprite work); and about 20 help images referenced at pretty/qol.js 10947-10980 (/assets/*.png and *.gif), which are not mirrored in research/qol/assets. The tracker download ./tracker/1.1/coppersoul_tracker_1.1.zip is also missing, and research/qol/tracker may be an older Lua version.

Approach: Ask fusecv and dacoyaqi for permission before reusing verbatim text and assets. Until then, ship paraphrased help with links to the original sites. Note that the QoL sprite blobs are needed byte for byte only if Shanoa or Doppelganger output must match, so permission is a prerequisite for exposing those two options exactly.
Files: ['docs/re/qol-options.md', 'docs/re/qol-blobs/manifest.json', 'research/fuse-data/logic-help.txt', 'research/fuse-data/faq.txt', 'research/fuse-data/changelog.txt']

## G11 (P3) Runtime compatibility of non-preset QoL x Fuse combinations
The authors only tested QoL against the Copper and Iron presets. Combinations a combined UI would expose are untested in an emulator, and some are likely broken:
- QoL 'All bosses' writes a plaintext Skula pickup entity. With Fuse obfPickups=true (the SGLive presets) and Fuse applied first, that entity sits in an XOR-encoded ROM, and the byte comparison with 0x08520BB1 uses different per-address keys.
- QoL muteBGM applied before Fuse's music rando makes Fuse parse the silent song header.
- QoL softcore's hook at 0x080685D0 returns into Fuse dropOnce's branch at 0x080685D4.
- QoL save-heal's hook at 0x0800021C sits next to Fuse's telestart stub at 0x08000220.
- Fuse's shopSouls has 9 shop hooks next to QoL's Hammer one-purchase hooks (fuse-patches.md 8.1, community-rules.md 3.4).

Approach: After G1, run emulator smoke tests (mGBA headless or scripted) of the combined outputs for each risky pair. The combined UI should warn about or block combinations known to be bad.
Files: ['docs/re/fuse-patches.md', 'docs/re/qol-options.md', 'docs/re/qol-engine.md', 'docs/re/community-rules.md']

## G12 (P3) Contradictions and stale open questions between the reports
(1) aosrand_hide_dropinfo.ips is listed as unresolved in fuse-settings.md 5.5 and 10.2 and in community-rules.md sections 4 and 7. It is resolved: hidePickups=true also runs BeastiaryScreen `Io` (pretty 5147-5153 and 8463-8473), which branches at 0x0804D040 and 0x0804D0A6 to hide drops on the enemy data screen (fuse-patches.md 4.2).
(2) fuse-patches.md section 3 calls 0x0870E000 'new icon graphics / palettes'. The code at pretty 5259-5260 writes the rebuilt weapon strings there and the icons in place, so fuse-logic.md 9 is correct.
(3) fuse-pipeline.md 5.2 says share links always carry '25 Basic/Advanced keys'. There are 26 (9 Basic + 17 Advanced), per fuse-settings.md 5.1 and every link in 7.4.
(4) fuse-settings.md 4.2 repeats fusecv's 'Final Guard' for BossLevels6. The code mask 0x9072 means Great Armor (community-rules.md 2.2).
(5) fuse-patches.md 4.4 calls ShopPriceRando's field count unknown, but fuse-logic.md 10 specifies it fully (130 shop entries).

Approach: Fix the five statements in the named docs. Regenerate fuse-settings.json if its notes carry the hide_dropinfo or BossLevels text.
Files: ['docs/re/fuse-settings.md', 'docs/re/fuse-settings.json', 'docs/re/community-rules.md', 'docs/re/fuse-patches.md', 'docs/re/fuse-pipeline.md', 'docs/re/fuse-logic.md']

