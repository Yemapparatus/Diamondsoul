# qol

## Summary
I built package A, our own version of the CopperSoul QoL patcher. All 22 tests pass and every comparison against the original is byte-identical, so nothing failed.

Extractor: tools/extract-qol-vendor.mjs reads the original bundle and checks its sha256. It also runs the bundle once through tools/re/qol-headless.js to get enum and table values computed by the original code. It then walks every method of the patcher class with acorn, plus the banner and shared-NOP helpers. Each straight-line run of write() calls becomes a template. A run ends at every seek, allocation callback, branch, assignment, declaration or call. Arguments that reduce to constants (literals, enum lookups, local constant strings, constant arrays, template literals) become hex bytes. Everything else becomes a labelled hole, e.g. {bl(o)} or {u32(soulBansAddr)}. Templates are keyed "<method>/<n>" in source order.

Vendor output (vendor/qol):
- templates.json: 138 templates, 3909 literal bytes, 122 holes. Doppelganger tiles, the Weapon Box icon and the in-place texts are inside it.
- data.json: Shanoa palette, MP and cooldown tables, blue-soul flag ids, description texts, tracker tables, sound-table constants.
- shanoa-s2.json: the 87 Shanoa graphics blobs as base64, each cross-checked against the SHA-1 in docs/re/qol-blobs.
- manifest.json: sha256 of each file.

vendor-stub/qol has same-shaped files with stub:true. The extractor is deterministic, and `--check` exits non-zero if the files on disk are out of date.

Engine (src/engines/qol):
- writer.ts: seek with `& 0xF7FFFFFF`, writes with no bounds check (stores past the end are dropped), the exact Thumb BL encoding, u32/u16 little-endian, BGR555 conversion, and the two allocators (code at 0x08113DF0, data at 0x087AC000). After each allocation the region continues at ceil(cursor/4)*4.
- emit(key, ...fills) writes a template. A BL hole is computed at its own position, which is where the original computes it.
- patcher.ts holds the state the original keeps on its patcher object, the banner (always written) and the shared NOP at 0x08051286.
- renamer.ts reproduces the "[X]" ban renamer with its quirks: the scan is bounded by the flag array's length, only the first space is removed, a stale vowel index can delete nothing, and the name is truncated to its slot.
- apply.ts runs the 22 features in the fixed order with the exact conditions:
  - Mina/Hammer 'Disabled' runs disable then one-time (fall-through).
  - Equipment bans only apply with auto-equip, and names are renamed only if something is banned.
  - Soul bans only run if any soul is banned.
  - Ban tables are written in the enums.ts alphabetical order.
  - The Weapon Box variant depends on the ban count byte, or on rom[0] when there is no weapon-ban table.
  - The stat hook is skipped when all six stats (as u16) equal 320/80/10/12/11/9.
  - 'shanoa' only adds the Shanoa patch; the engine never changes stats.
- features/*.ts mirror the original methods one to one.
- settings.ts maps QolSettings to the original fields and exports helpers: clampQolStat (the original UI's clamping), toOriginalQolState, and the original's 13- and 15-byte ban bitfields.

Proof: tests/qol.test.ts and tests/qol-fuse.test.ts compare whole ROMs against the original. I also corrupted one template byte on purpose: the tests caught it (first difference at 0x08113E65), and re-running the extractor restored the file.

## Tests
- `npx tsc -p tsconfig.json --noEmit` => 0 errors (whole project, including my files)
- `AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run tests/qol.test.ts tests/qol-fuse.test.ts` => 2 files passed, 22 tests passed, 0 failed (214 s wall with both files in parallel; alone: qol.test.ts ~160 s, qol-fuse.test.ts ~61 s)
- `npx vitest run tests/qol.test.ts tests/qol-fuse.test.ts   (no AOS_ROM)` => 10 passed, 12 skipped (ROM suites skipped via describe.skipIf); the no-ROM suites include the synthetic-ROM comparison against the original
- `node tools/extract-qol-vendor.mjs --check` => CHECK OK: vendor/qol and vendor-stub/qol are up to date (deterministic; 87 s2 blobs SHA-1-checked against docs/re/qol-blobs)
- `fault injection: one byte of template soulBans/5 changed, then vitest -t "presets equal"` => both preset tests failed as expected (first difference at 0x8113E65+1); running the extractor restored the file and --check passed

## Byte-exact evidence
Everything matched. Every comparison is the whole ROM, byte for byte, against the original code (tools/re/qol-headless.js running the unmodified bundle) or against real-ROM golden hashes. Nothing differs.

1. Golden hashes: all 31 whole-output SHA-1s in docs/re/golden/qol.json `vanilla` match. That covers defaults, both presets, every option alone, the single-ban variants and the "everything" variant.
2. Presets on the vanilla ROM: our CopperSoul and IronSoul output equals the oracle run with its own preset block, and equals the golden SHA-1s (a15263fe... and e885df5c...).
3. Every option alone on the real ROM, all identical to the oracle:
   - each of the 14 flags, Mute BGM, Mina 1/2, Hammer 1/2;
   - Shanoa with Soma stats and with Shanoa stats;
   - each stat at its minimum, maximum and default+1;
   - the UI clamp extremes (-5, 0, 65535, 99999, 12.7 for every stat): the oracle got the raw typed value, we got clampQolStat(value).
4. Each single ban, all identical: 59 weapons and 45 armor, each with and without auto-equip, 55 red, 24 blue, 35 yellow (322 runs).
5. Weapon Box variants, all identical:
   - no bans; bans without auto-equip; weapon bans; armor ban only; all weapons banned; everything banned plus Doppelganger;
   - rom[0] set to 58, 59 and 255.
6. Input size: a 4 MiB truncated input and a 16 MiB padded input match the oracle, and the output length equals the input length.
7. Random combinations: 500 seeded combinations on the real ROM, covering random ban subsets of every size including whole tables, random stats and all flags. All identical.
8. Synthetic ROM (no game data, synthetic name tables): presets, all single options and 100 random combinations, all identical.
9. Fuse outputs: IronSoul, CopperSoul2024 and CopperSoul2026, seeds 0-2, generated in memory with fuse-headless direct. Their SHA-1s equal the golden fuseSha1 values. On each one:
   - both QoL presets equal the oracle;
   - the paired preset (IronSoul→IronSoul, CS2024/CS2026→CopperSoul) equals the golden onFuse output SHA-1;
   - 50 random combinations per output (450 runs) are all identical.

## Contract changes
- vendor/PERMISSIONS.json, component 'qol-shanoa-assets': the description names vendor/qol/blobs/*, which does not exist. It should say: Shanoa sprite blobs in vendor/qol/shanoa-s2.json, Shanoa palette, MP/cooldown tables and descriptions in vendor/qol/data.json, Doppelganger tiles and Weapon Box icon inside vendor/qol/templates.json.
- vendor/README.md, qol row (optional): list the files, i.e. vendor/qol/{templates.json, data.json, shanoa-s2.json, manifest.json}, generated by tools/extract-qol-vendor.mjs (`--check` verifies them).
- docs/ARCHITECTURE.md interface table, src/engines/qol/index.ts row: change it to `createQolEngine(opts?: { onTemplate?: (key: string) => void }): QolEngine`. The option is backward compatible. Add the helper exports: defaultQolEngineSettings, SOMA_STATS, SHANOA_STATS, clampQolStat (the original UI's stat clamping; the engine itself does not clamp, so the core/UI should call it on typed values), isVanillaStats, banLists, toOriginalQolState, equipmentBanBits / soulBanBits (the original's ebans/sbans bitfields), QOL_STUB_MESSAGE, QOL_BUNDLE_SHA256 and the enums. Also link docs/QOL-ENGINE.md.
- No change to src/engines/types.ts is needed. QolSettings maps one to one onto the original fields, as documented in docs/QOL-ENGINE.md.

## Known gaps
- Running both test files takes about 3.5 minutes wall time (about 2.7 minutes alone and 1 minute alone, run in parallel). Almost all of it is the original oracle at about 100 ms per run, so it is under the ~5-minute target but not by much. QOL_FUZZ=<n> enlarges the fuzz: n runs on the real ROM, n/5 on the synthetic ROM, n/10 per Fuse output.
- The order qol-then-fuse is not covered by these tests. QoL output does not depend on the order (docs/re/qol-engine.md §11 G2); the combined pipeline belongs to the core/pipeline tests.
- Inputs the original UI cannot produce are passed through rather than interpreted. Ban ids outside the enums are ignored, as in the original, which only iterates enum entries. Stats are written as the given value & 0xFFFF with no clamping, because the original's share links can carry any u16; the UI should clamp with clampQolStat.
- The extractor needs jsdom and acorn from tools/node_modules, because it evaluates the original bundle once via tools/re/qol-headless.js. The tests also load the oracles from tools/re through createRequire.
- Some local variable names in features/shanoa.ts and features/doppelganger.ts copy the original's minified names (q, L1, EA, h1, ...), because the meaning of those blocks is not known. A few small constants also stay in src: hook sites, RAM literal-pool words such as 0x02013268, and the `cmp` immediate 45. They are code relocations and ROM addresses, not tables.

## Files
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tools\extract-qol-vendor.mjs
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\vendor\qol\templates.json
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\vendor\qol\data.json
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\vendor\qol\shanoa-s2.json
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\vendor\qol\manifest.json
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\vendor-stub\qol\templates.json
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\vendor-stub\qol\data.json
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\vendor-stub\qol\shanoa-s2.json
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\vendor-stub\qol\manifest.json
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\index.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\apply.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\patcher.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\writer.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\renamer.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\settings.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\vendor.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\simple.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\bans.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\bosses.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\npcs.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\saves.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\items.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\tracker.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\doppelganger.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\src\engines\qol\features\shanoa.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tests\qol.test.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\tests\qol-fuse.test.ts
- C:\Users\Admin\AppData\Roaming\Claude\scratch-workspaces\7604a02f-d0ef-4d52-9a4f-b9f03f33a252\729c1ff6-7f1a-4b16-aab9-7d83dcc18051\scratch-2026-10-17-370241\docs\QOL-ENGINE.md
