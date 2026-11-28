# relink

Recorded against Fuse page version 20260531. In the 20260913 beta the site uses since 2026-10-24, the two site lists are webpack modules 24/25 (byte-identical to modules 23/24 of 20260531), the built-in objects m18/m20/m21 named below are m19/m21/m22, and the oracle wraps `ne` (Randomizer.randomize; `Zt` is now the Randomizer class) and reads `wB` where this report says `iB`. docs/RELINK.md has the current names.

## Summary
Built a byte-exact TypeScript port of Fuse's relinker (Patches view, 'Relink Obj/Tar', armthumb.elf32.ReplaceLink + ReplaceLink$$anon$1). Entry point: src/engines/fuse/relink/index.ts `relink(rom, files): Promise<RelinkResult>`. Its result has the required { rom, convert, log }, plus convertStrict (throws "Converter cannot find address %X"), relinked, symbols, mappings, newDataEnd, imageEnd, warnings and entries. It fits the adapter's FuseRelinkFn (checked by a test). The port mirrors the original step by step:
- File loading: ELF, else tar keeping *.o members. Rejected files are logged and skipped. A non-format crash drops the whole upload batch. The list is stably sorted by name (Java compareTo).
- Share de-dup with the original's log line.
- Commands: delete, code/data replace (both remove the range from both chunk lists; placement uses the END address, as in the original), insert, hook chains, retarget (duplicates logged), list create/add.
- Placement and layout: only .text goes to code, other PROGBITS go to data. Alignment honours only 2 and 4. Vanilla chunks keep their address mod 4.
- Symbols: weak/global/list collisions; resolution by name in the order hook chain, globals, same-object locals, vanilla names through the converter.
- Converter: entries in a TreeMap (later entry wins, floor lookup). newDataEnd is taken from the highest key. Addresses >= 0x086511E8 map to newDataEnd + (addr - 0x086511E8).
- Fix-ups chunk by chunk on one image: the 36,384 pointer sites, the 22,896 BL sites, the ARM branch at 0x080E0330, and R_ARM_ABS32/THM_CALL relocations. Symbol lists are filled, the image is 8/16/32 MiB, and the header entry branch is re-pointed.
Exact error messages are reproduced, and errors carry the log printed before them. The symbol log order depends on the Scala.js collection iteration order (mutable HashMap with put0 growth, sizeHint per ++ part, Map1-4 vs CHAMP); scala-order.ts models it and it was verified against the bundle's own classes. The latent DoubleChaos collision is reproduced and documented: on the real ROM with the 4 SDK tars, newDataEnd = 0x086512C4, rebased 0x08651200 = 0x086512DC, imageEnd = 0x086512F0, so callers can detect it through imageEnd. tools/extract-fuse-relink-data.mjs extracts webpack modules 23/24 (24/25 in 20260913) verbatim (sha256-asserted bundle, verifies the GameConfig constants, has a --check mode) into vendor/fuse/relink-data/. tools/re/relink-oracle.js runs the ORIGINAL relinker through the real UI in jsdom. Its only change is the fuse-headless scope accessor, used to wrap Zt to capture the image and RelinkRebaseConfig. It returns the image, converter samples (iB), the full mapping TreeMap, newDataEnd, the logs and errors. It also exposes internals() for the original Elf32/TarArchive parsers and the Scala collections. src/engines/fuse/relink/elf-builder.ts writes ARM ELF32 REL objects and ustar archives for the tests, since there is no ARM compiler here. docs/RELINK.md documents the API, pipeline, 16 reproduced quirks, error messages, Scala orders, vendor data and verification.

## Tests
- `npx tsc -p tsconfig.json --noEmit` => 0 errors (whole project)
- `AOS_ROM="C:/Users/Admin/Desktop/GameROMs/Castlevania - Aria of Sorrow (USA).gba" npx vitest run tests/relink.test.ts tests/relink-units.test.ts` => 109 passed, 0 failed (2 files). 64 oracle cases: 42 relinked byte-identically, 20 identical errors, 2 identical not-relinked; 30 random sets: 26 relinked, 4 identical errors; 12 no-ROM unit tests
- `RELINK_FUZZ=200 AOS_ROM=... npx vitest run tests/relink.test.ts -t random` => 201 passed: 200/200 random relink sets identical (185 relinked, 15 identical errors)
- `node tools/extract-fuse-relink-data.mjs --check` => vendor/fuse/relink-data is up to date (blSites 22896, pointerSites 36384; equal to research/fuse-data/addrlist-a/b.txt)

## Byte-exact evidence
Oracle = the original relinker in the unmodified bundle, driven through the real UI in jsdom on the user's ROM (CRC32 35536183, normalised to 8 MiB like the page). The only change is the fuse-headless scope accessor, used to wrap Zt for capture. Compared per case:
- the full image (length and every byte; sha1 cross-check)
- the console log (load errors, share drops, duplicate retargets, every "Mapping ..." line, every "%s - %08X" line in order)
- the files listed in the UI
- the complete converter TreeMap and newDataEnd
- converter answers (RelinkRebaseConfig.iB) on about 3,000 addresses per case
- for failing cases, the error message and the pre-error log
All identical in all 64 hand-written cases (42 relinked, 20 errors, 2 not relinked) and in 200/200 random multi-object sets (185 relinked, 15 errors). These include the SDK tars/objs alone and combined, Fuse's built-in m18/m20/m21, every command, relocation and error path, and 16/32 MiB images. The ELF and tar loaders matched the original Elf32 and TarArchive on all SDK and built-in objects, 960 bounded corruptions, header variants, generated objects and 17 tar edge cases. Scala order models matched the original collections on random key sets. Nothing found that does NOT match. Caveat: an exception that crashes the original's file reader is swallowed by jsdom; it is compared only by its effect (empty list, not relinked), which matches. There are no relink-specific hashes in docs/re/golden, so the comparison is against the original code only.

## Contract changes
- vendor-stub/fuse/relink-data/relink-data.json (public-build stub, not my path): {"note": "public-build stub, no third-party data", "blSites": "", "pointerSites": ""}. src/engines/fuse/relink/game-config.ts statically imports '@vendor/fuse/relink-data/relink-data.json', and with empty strings relink throws RelinkError('Relink data (vendor/fuse/relink-data) is not included in this build'). Without the stub, PUBLIC_BUILD=1 fails to resolve the import.
- vendor/README.md: add a row `fuse/relink-data/*` = Fuse's BL-site and pointer-site lists (webpack modules 23/24; 24/25 in 20260913) extracted by tools/extract-fuse-relink-data.mjs, author fusecv. vendor/PERMISSIONS.json: extend the fuse-engine component description (or add a component 'fuse-relink-data') to cover vendor/fuse/relink-data.
- docs/ARCHITECTURE.md Interfaces table: replace `relink(rom, objects) -> { rom, rebase }` with `relink(rom: Uint8Array, objects: NamedFile[]): Promise<RelinkResult>` = { rom, convert(addr): number|undefined, convertStrict(addr): number, log: string[], relinked: boolean, symbols, mappings, newDataEnd, imageEnd, warnings, entries }, satisfying FuseRelinkFn; reference docs/RELINK.md.
- Optional, Fuse adapter (src/engines/fuse/index.ts, other agent): (a) when relinked === false (no file survived loading, or the upload batch was lost), use the default rebase and the unchanged ROM, like the page; convert is the identity in that case, so wrapping it is also equivalent. (b) On RelinkError, the original's pre-error console lines are in error.log; include them in the spoiler or error. (c) When chaos=Double is selected and result.imageEnd > result.convert(0x08651200), warn about the original's latent overlap of appended relink data with DoubleChaos.

## Known gaps
- The UI-only per-member removal of `removable` archive members (and expand/collapse) is not modelled in relink(); loadRelinkFiles returns the entries and Elf32.removable, and relinkObjects(rom, objects) links any subset. (Later: the UI reproduces both, src/app/relinkMembers.ts and PatchesPanel, verified byte for byte against Fuse's page by tests/ui-relink-members.test.ts; the relinker port is unchanged.)
- Images beyond 32 MiB: the original throws an array-copy exception; the port throws a RelinkError of class IndexOutOfBoundsException with a different message.
- Inputs on which the original spins for minutes (string offsets near -2^31 make its NUL scan run from -2^31 up to 0) give the same result in the port without the delay; the unit tests avoid feeding such inputs to the original.
- jsdom swallows exceptions thrown inside FileReader callbacks, so the oracle observes a crashing upload only through its effect (nothing listed, nothing relinked). The port reproduces that effect and adds a non-log warning.
- The Scala collection-order models are verified for the tested ranges (up to 60 mutable-map keys with repeated puts, 40 globals x 6 lists, hash collisions, 40 Int keys) and in all oracle relinks, not exhaustively.
- No relink-specific golden hashes exist in docs/re/golden; verification is against the original code oracle on the user's ROM.

## Files
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/index.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/replace-link.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/elf32.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/tar.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/load.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/game-config.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/scala-order.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/bytes.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/errors.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/src/engines/fuse/relink/elf-builder.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/vendor/fuse/relink-data/relink-data.json
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/vendor/fuse/relink-data/manifest.json
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tools/extract-fuse-relink-data.mjs
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tools/re/relink-oracle.js
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tests/relink.test.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/tests/relink-units.test.ts
- C:/Users/Admin/AppData/Roaming/Claude/scratch-workspaces/7604a02f-d0ef-4d52-9a4f-b9f03f33a252/729c1ff6-7f1a-4b16-aab9-7d83dcc18051/scratch-2026-10-17-370241/docs/RELINK.md
