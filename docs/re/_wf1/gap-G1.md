# gap-G1 (confidence medium)
FILES: ['tools/re/golden-run.js', 'tools/re/golden-synth-world.js', 'tools/re/golden-synth-world.locations.json', 'tools/re/out-golden-debug/manifest.json', 'tools/re/out-golden-debug/rom-identity.json', 'tools/re/out-golden-debug/rom-facts.json', 'tools/re/out-golden-debug/fuse-presets.json', 'tools/re/out-golden-debug/fuse-options.json', 'tools/re/out-golden-debug/fuse-rom-writes.json', 'tools/re/out-golden-debug/fuse-rom-usage.real.json', 'tools/re/out-golden-debug/qol.json', 'tools/re/fuse-rom-writes.js', 'tools/re/fuse-rom-usage-build.js', 'tools/re/fuse-logic-run.js', 'docs/re/golden/manifest.json', 'docs/re/fuse-pipeline.md', 'docs/re/fuse-patches.md', 'docs/re/fuse-logic.md', 'docs/re/qol-engine.md', 'docs/re/fuse-rom-usage.json']

I could not close Gap G1 with real data. There is no ROM in the project, I must not download one, and the relayed user message ("Sorry, forgot to send that link") had no link in it. So no real Fuse output exists yet, the CRC32 35536183 ⇔ Fuse checksum 0x8EC1D811 equivalence is unconfirmed, and the real Soul-preset placements and spoilers are still unknown.

What I built instead is the full pipeline that produces the hash-only oracle once the user runs it on their own dump: `node tools/re/golden-run.js --rom <dump>` (or set AOS_ROM). It:
- asserts both identity values, and exits 3 without running anything if either fails;
- derives counts-only facts from the ROM;
- runs IronSoul, CopperSoul2024 and CopperSoul2026 for 20 seeds each, plus every one of the 106 single-option configs for 3 seeds, all with fuse-headless, cross-checking the `ui` engine (unmodified bundle) against `direct`;
- re-runs the `fuse-rom-writes.js` run and sweep with `--rom` and regenerates the rom-usage JSON;
- runs qol-headless on the vanilla ROM and on the Fuse outputs, including overlap and patch-order checks.

It writes only hashes, changed-range lists, counts and Fuse's console log to `docs/re/golden/*.json`. `--verify` replays a stored oracle, and `compareWithGolden()` is exported for the combined UI's tests.

To test all of this without a ROM, I wrote `tools/re/golden-synth-world.js`. It builds a synthetic 8 MiB buffer containing a fake but well-formed game world (rooms, doors, entity lists, enemy table, string table, icon sheets, weapon table, MP2K songs, chaos lists), laid out only from the documented accessor layouts. On this buffer, Fuse writes complete 8 MiB outputs for every preset and every option value, which never happened before. The tracer sweep of all 136 configs had 0 statement errors. `ui` matched `direct` for 106/106 option configs and 3/3 preset runs. `--verify` reproduced 40/40 runs in a fresh process and caught 9/9 differences on a different world.

Counting RNG steps across three synthetic worlds confirmed the concern behind the gap. With `enemy=Vanilla`, placement is identical across worlds. With enemy rando, the number of steps depends on room content, and every later stage shifts, including placement. Only the real ROM can give the Soul presets' placements.

Other facts first seen on the synthetic world:
- WeaponStatRando reads the weapon icon id as a signed byte, so real icon ids must be 1..127 or it crashes.
- The Dracula book-text format and its soul-rarity adjustment log lines.
- DoorRandomizer's exact field swap; door rando shifts later draws when there are door pairs.
- How the item write-back assigns pickup flags to non-pickup locations.
- Fuse never writes below 0x08000100 (no relink).
- QoL and Fuse touched no common bytes, and swapping their order changed only the ChecksumDisplay table.
- The write tracer's clone suppression makes book-text byte values unreliable in tracer runs; write addresses are still correct.

I added 'Gap G1 resolution' notes in place to fuse-pipeline.md (new §11.6 plus notes in §11.4 and §14), fuse-patches.md (§1, §4.4, §9, §10), fuse-logic.md (§5.8, §7.2, §18, §21), qol-engine.md (§4.1, §17), and the fuse-rom-usage.json meta. Three existing harnesses gained small, backward-compatible changes: `--rom` in fuse-rom-writes.js and fuse-logic-run.js, and six new stage labels in fuse-rom-usage-build.js. I checked that the default fuse-rom-writes.js output is byte-identical to before.

## Key findings
- Still OPEN, needs the user's own ROM: real Fuse outputs, the real Soul-preset placements and spoilers, the CRC32 35536183 ⇔ Fuse checksum 0x8EC1D811 equivalence, the real data-dependent write ranges, and QoL #ti on real name tables. The relayed user message mentions a link but contains none; a ROM link could not be used anyway.
- tools/re/golden-run.js --rom <dump> automates every requested step. It asserts both identity values (exit 3 and nothing run otherwise; it flags the case where only one passes). It stores only hashes, changed ranges [gbaStart, len, sha1-12], counts and Fuse console logs in docs/re/golden/*.json. --verify replays the oracle, and compareWithGolden() is exported for the combined UI's regression tests.
- VERIFIED (synthetic): on the structure-sane synthetic world (tools/re/golden-synth-world.js), Fuse wrote complete 8,388,608-byte outputs for the 3 Soul presets × 3 seeds and all 106 single-option configs. The fuse-rom-writes sweep of all 136 configs had 0 caught statement errors. ui (unmodified bundle) matched direct for 106/106 option configs and 3/3 preset runs (same SHA-1 and same log).
- VERIFIED (synthetic): placement is identical across 3 worlds with enemy=Vanilla (981 RNG steps, placement hash fc0c80cce875). With enemy=RandomPM20, EnemyRandomizer used 126/116/113 steps (IronSoul: 124/130/118) and placement changed on every world. On world 1, IronSoul's 124 steps = 118 distinct-id picks + 6 parameter draws, which matches fuse-logic.md §18 row 6. Soul-preset placement therefore requires the real ROM.
- VERIFIED (synthetic): the ten former code-only stages now run, and their runtime labels and write shapes are documented: EnemyRandomizer Zt#16.0, EnemyGuarenteeSoul Zt#18 (8 B hook at 0x080684EC + 948 B at 0x08702C00), DoorRandomizer Zt#20 (swaps u32 +0 and u16 +6..+13; 60 pairs), WeaponStatRando Zt#81.0, PaletteRando Zt#83.1, MusicPitchRando Zt#85.0.1, DoubleChaos Zt#60, PickupsEncode Zt#69.1, book texts Zt#38.1, HidePickups Zt#77T.0. fuse-rom-usage-build.js now recognises the six new labels and drops their STATIC entries when they are observed. The old synthetic fills produce no bytes under these labels, so the current fuse-rom-usage.json is unaffected.
- VERIFIED code fact: WeaponStatRando reads the weapon icon id as a signed byte (hs.pg, pretty 13337-13338) and passes it to Fs (9150). Ids ≥ 128 throw IndexOutOfBoundsException, so real icon ids must be 1..127.
- VERIFIED (synthetic): book texts #374-376 become '<original-ROM dropper name> (<output-ROM dropper name>)', or 'Beat <Area> boss' for SoulBossObjectives. Qo (8531-8547) may lower the dropper's soul rarity (+18) and logs 'Monster soul rarity: a -> b 1/x -> 1/y' or 'Monster soul rarity not adjusted. old: a new: b'.
- VERIFIED (synthetic): the item write-back turns non-pickup locations into pickups (+5 := 4) and assigns pickup flags 160, 161, … in placement order; pickups get only +6/+10. Fuse without relink never writes below 0x08000100 in any of the 136 configs, so rom[0] (which decides the QoL Weapon Box variant) is unchanged by Fuse.
- VERIFIED (synthetic): QoL on Fuse Soul-preset outputs (QoL presets, softcore, EVERYTHING) changed none of the bytes Fuse changed. Reversing the patch order changed only the ChecksumDisplay table 0x08701400-0x0870142F and left the spoiler identical, consistent with the QoL help text.
- VERIFIED harness caveat: fuse-rom-writes suppresses Zt's ROM clone, so stages that read the original ROM (book texts, pa) see modified data. Write addresses and console log stay faithful, but byte values must come from fuse-headless (which golden-run uses).

## Open questions
- The user must run `node tools/re/golden-run.js --rom <path to their own Castlevania: Aria of Sorrow (USA) dump>` (optionally with --update-rom-usage). Until then docs/re/golden/ holds only the pending-user-rom manifest placeholder, and no claim about reproducing the originals byte-exactly can be tested.
- The relayed user message says 'Sorry, forgot to send that link', but no link arrived. If the link points to a ROM it cannot be used; if it points to something else (a different aosrando build, a spoiler or IPS, a Discord attachment), the parent agent should ask the user to resend it.
- After the real run, check golden/rom-identity.json: does a CRC32 35536183 dump really give Fuse checksum 0x8EC1D811? If only one of the two matches, investigate (different dump or revision).
- After the real run, re-check golden/rom-facts.json: itemLocations.nonPickup must be ≤ 32 (pickup-flag pool 160..191); weaponIcons.iconIdAtLeast128 must be 0 (otherwise WeaponStatRando would crash on the real ROM too); qolNameTables gives the real #ti slot lengths, which should replace the synthetic assumptions in qol-engine.md 4.1.
- After the real run, check whether QoL's edit of the entity record at 0x085211E1 changes Fuse's enemy-rando draws when QoL is applied first (qol.json onFuse[].reverseOrder.sameSpoiler). On the synthetic world it did not, but there that record is not an enemy in a BFS room.
- Not done: running the relink-append vs DoubleChaos overlap (fuse-patches.md 6.6) needs a relink-consistent version of the synthetic world, i.e. fuse-relink-probe.js combined with golden-synth-world.js.
- Not done: Soul-preset seed→placement statistics (fuse-logic.md 5.8) on the real ROM. Run `node tools/re/fuse-logic-run.js stats "<preset query>" --seeds 1..200 --rom <dump>` once a ROM is available.
