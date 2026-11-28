# verifier qol

I could not refute the claim. The CopperSoul QoL re-implementation (src/engines/qol, vendor/qol, tools/extract-qol-vendor.mjs) produced byte-identical ROMs to the original bundle (tools/re/qol-headless.js) in every one of about 3,950 fresh differential comparisons, with 0 mismatches. They cover all the axes the task listed:
- 2,200 random full settings using a different PRNG family (sfc32) and different seeds from the repo tests, with raw u16 stats up to 65535;
- 608 targeted extremes;
- 540 runs on 15 Fuse outputs (5 presets x 3 seeds, none of them presets the tests use);
- 56 composition comparisons in both orders through generateCombined vs combo-oracle A/B, with Fuse engines 'direct' and 'ui';
- 400 runs on mutated name tables for the ban renamer;
- 57 runs on real relinked Fuse outputs;
- 12 runs of the original page driven through its real UI with our core's share query;
- 78 typed stat strings.

Other checks:
- Negative controls show the harness does detect real differences.
- Ours and the original also agree on which inputs throw: in the 12 targeted cases where a cut name table makes the renamer throw, both sides throw.
- The repo's own QoL suites pass (22/22).
- `node tools/extract-qol-vendor.mjs --check` passes, and the manifest sha256 values match the files.
- enums.ts matches the live bundle enums (order, ids, counts), and every single-id ban bitfield matches the original AA/x1 classes.
- src/engines/qol holds no third-party byte runs, only hook sites, call targets and RAM literals, as documented. dist-public contains no QoL template content.

Branch walk of the original $M and yh: every branch reachable from the click handler is exercised. playAsShanoa(true), test() and Ah() are dead code, and the startingStatsAddr!==null branch cannot be reached. The data-dependent paths the repo tests never compared against the original are now verified identical by me (finding 2).

Not counted as a defect: generateCombined refuses QoL together with relink objects (QOL_WITH_RELINK), although the original tools can be chained that way. This is documented, and the reason given holds up: per docs/re/fuse-patches.md section 6.5, relinking with code-inserting objects shifts vanilla code and data, so the QoL's fixed addresses would hit the wrong bytes. On the 8 MiB relinked outputs I generated, the QoL engine itself still matches the original.

The two findings are housekeeping, not output defects: third-party QoL bytes stored outside vendor/, and a regression-test gap for share-link stats outside the UI's clamp range.

The verifier scripts are in tools/verify/qol-verifier/ (common, fuzz, targeted, names, fuseouts, compose, relinked, uicheck, typed, control, enums-check, perf, relink-block). No ROM or output bytes were written to the project.

## Findings
### QOL-V1 [low/confirmed] (docs-build) Third-party QoL bytes stored outside vendor/ (docs/re/qol-blobs, qol-writes.json, qol-code-listing.txt), not covered by PERMISSIONS.json or .gitignore
`ls docs/re/qol-blobs` shows 14 raw .bin dumps: shanoa-palette-0x082097D8.bin, shanoa-weapon-mp-table.bin, shanoa-redsoul-cooldown-table.bin, doppelganger-gfx-0..5-*.bin, weaponbox-gfx-0x081C6A44/0x081C6C44.bin, ingame-tracker-data-0..2.bin. Its s2/ folder holds 87 Shanoa sprite blobs, 528 KB, the same content as vendor/qol/shanoa-s2.json.
docs/re/qol-writes.json (267 KB) holds the full hex of every QoL write, including the Thumb code templates and the banner text.
docs/re/qol-code-listing.txt (292 KB) is a byte-level disassembly of all of it.
README.md 'Private build' says the authors' 'material lives only in `vendor/`'. vendor/PERMISSIONS.json (components qol-templates and qol-shanoa-assets) lists only vendor/qol/*. .gitignore does not exclude these docs files.
Nothing needs the raw bytes. The only consumer is the optional cross-check in tools/extract-qol-vendor.mjs:472-480, which reads docs/re/qol-blobs/manifest.json (sha1 values only, used 'when present').
The permission gate covers builds only (dist-public is clean, verified with grep). Publishing or sharing the repository would leak dacoyaqi's material past that gate.

Fix: Delete docs/re/qol-blobs/*.bin and docs/re/qol-blobs/s2/; keep manifest.json, since its sha1 list is all the extractor cross-check needs. Strip the `hex` fields from docs/re/qol-writes.json and the byte columns from qol-code-listing.txt, or move both under research/ (already declared as downloaded originals). Otherwise, name these paths in vendor/PERMISSIONS.json and README so any public-repo step excludes them.

### QOL-V2 [low/confirmed] (qol-engine) Repo QoL tests never compare share-link (raw u16) stats or several data-dependent paths against the original (verified correct here, but unguarded)
In tests/qol.test.ts, compareAll passes stats to the oracle as options. qol-headless buildSettings then dispatches updateStat, and the original reducer clamps them (hp/mp >= 1, str/int <= 9999, others <= 30000).
Share links bypass that clamp. The original parses `st=` with wA.fromBytes, which does not clamp, and our core parseQolQuery keeps the values unclamped too. So stats like hp=0, mp=65535 or str=40000 reach the engine but were never compared against the original.
Control run (tools/verify/qol-verifier/control.ts), all through raw `st` injection:
- ours hp=0 vs oracle (raw) is identical;
- ours hp=0 vs oracle via the reducer path differs at 0x87AC040+1;
- str=65535 vs the reducer path differs at 0x87AC044+2.
The existing tests therefore could not catch a bug in this path.
Other paths the repo tests never compare against the original:
- the renamer on non-vanilla name tables (e.g. an IPS 'before' patch or a translation);
- inputs cut inside the data region (sizes 0x7AC000-0x7AC040) or inside the name tables, where both sides must throw;
- Weapon Box + auto-equip with no bans on rom[0] >= 59.
I ran all of these against the original with 0 mismatches. That covers 2,200 random cases, 665+642 of them with out-of-clamp raw stats, plus 400 name-table mutations, 114 size variants and 54 rom[0] variants.

Fix: Add a regression test that builds the oracle state with env.Q.wA.fromBytes (as tools/verify/qol-verifier/common.ts oraclePatch does) for out-of-clamp stats. Add a few mutated-name-table, cut-size (0xF3000, 0x7AC001) and rom[0]=59 + auto-equip-without-bans cases to tests/qol.test.ts.

## Checks passed
- Fresh random fuzz on the real ROM (CRC32 35536183), sfc32 PRNG, seeds 777001 and 31337002: 2 x 1100 = 2200 full random settings with per-case flag density 0.1-0.9, Shanoa 740x, Doppelganger 1129x, all 59 weapons banned with auto-equip 178x, raw u16 stats outside the UI clamp 1307x, duplicate ban ids. 0 mismatches (tools/verify/qol-verifier/fuzz.ts)
- Targeted extremes, 608 cases, 0 mismatches (targeted.ts): every ban in every list x auto-equip/Doppelganger/Weapon Box/Shanoa (16); all-but-one weapon bans, max/min ids; all 14 flags + Shanoa + muteBGM x all 9 Mina x Hammer combos x bans on/off (72); defaults; each stat at 0/1/255/256/9999/10000/30000/30001/32767/32768/65534/65535 plus all stats at 0/65535/32768/0x00FF/0xFF00 (raw st path); 9 Mina x Hammer combos x 20 single options (180); rom[0] in {0,1,46,58,59,60,128,254,255} x 6 Weapon Box variants (54); input sizes 0, 1, 0xF3000, 0xF3500, 1/2/4 MiB, 0x266798/9, 0x507888/A, 0x7AC000/1/3/40, 0x7FFFFE, 0x800001, 16 MiB, 32 MiB x 6 variants; 40 random cases each on 32 MiB and 4 MiB inputs. In 12 of these cases both sides threw the same renamer error ('o[U] is not iterable')
- QoL on Fuse outputs: SpicyNormal, AreaExpert, DoorAllBosses, SGLive2022, SGLive2024_Dracula x seeds 7, -424242, 2026, generated in memory with fuse-headless engine 'direct'. Each run covered both QoL presets, 'everything', defaults, 30 random settings and 2 Weapon Box variants: 540 comparisons, 0 mismatches (fuseouts.ts)
- Composition through src/core generateCombined (our Fuse adapter + our QoL) vs combo-oracle runCombo (original Fuse + original QoL), A = fuse-then-qol and B = qol-then-fuse. 6 Fuse presets (incl. CopperSoul2026) x seeds 7/-424242 x {everything, random}: 48 comparisons with Fuse engine 'direct' plus 8 with 'ui', all byte-identical, and 'ui' gave the same A/B hashes as 'direct' (compose.ts)
- Ban renamer stress: 400 copies of the real ROM with randomly mutated name tables (random rewrites, control/high bytes, merged and split 01 00 markers, all-vowel/no-vowel/space names) x random or full ban lists: 0 mismatches (names.ts)
- Real relinked Fuse outputs (SDK tars: filter_hit+hook_t2; play_rotate; 4 tars with AreaExpert): 57 QoL comparisons, 0 mismatches (relinked.ts)
- Original QoL page driven through its rendered React UI in jsdom (patchViaUI), loaded with our core encodeQolQuery link (raw stats incl. hp=0, mp=65535, str=40000, ch=1, every ban list): 12/12 identical to our engine (uicheck.ts)
- Typed stat strings through the original reducer vs core clampQolStat + our engine ('abc', '', '1e5', '-0', ' 42 ', '0x10', Infinity, -Infinity, '9999.9', '30000.5', '65536', '1e-7', '0b11') x 6 stats: 78/78 identical (typed.ts)
- Negative controls: muteBGM vs defaults, and raw vs reducer-clamped hp=0 and str=65535, are all reported as differences, so the harness detects real mismatches (control.ts)
- enums.ts vs the live bundle enums: weapons 59, armor 45, red 55, blue 24, yellow 35, same order and ids; every single-id equipment/soul ban bitfield equals the original AA/x1.flipBitOn output (enums-check.ts)
- node tools/extract-qol-vendor.mjs --check: CHECK OK (138 templates, 3909 literal bytes, 122 holes, 87 s2 blobs sha1-checked); vendor/qol/manifest.json sha256 values match the files
- src/engines/qol has no inline byte templates (only u32/u16/BL helpers, ban-table length bytes and hook/call/RAM addresses); dist-public contains none of the QoL template strings, unlike dist (private build)
- Existing suites: AOS_ROM=... npx vitest run tests/qol.test.ts tests/qol-fuse.test.ts gives 2 files, 22/22 passed (325 s)
- Pipeline refuses QoL + relink with CombinedPipelineError QOL_WITH_RELINK (relink-block.ts). This is a documented, justified design decision, not counted as a defect
- Engine performance: 35 ms per patch for 'everything' and 17 ms for defaults on an 8 MiB ROM (perf.ts)
