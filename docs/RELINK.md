# Relinker port (Fuse "Relink Obj/Tar")

`src/engines/fuse/relink` is our TypeScript port of the relinker in Fuse's Patches view (format "Relink Obj/Tar",
Scala class `armthumb.elf32.ReplaceLink`). In the original it is an inline closure of the Randomize click handler
(`research/pretty/fuse.js` 6426-6957), so it cannot be called directly. The port produces the same image, the same
address converter and the same console lines as the original, byte for byte. That is checked against the original
running through its real UI on the user's ROM (section 7).

Background reading: `docs/re/fuse-patches.md` section 6 (ELF/tar rules, commands, layout, address lists).
This document covers what the port does, the quirks it reproduces on purpose, and how it is verified.

## 1. API

```ts
import { relink, relinkUploads, loadRelinkFiles } from './src/engines/fuse/relink';
const r = await relink(rom8MiB, files);       // files: NamedFile[] (.o and .tar, ONE upload)
const r2 = await relinkUploads(rom8MiB, [upload1, upload2]); // files added in several drops / selections
r.rom          // image handed to the randomizer: 8, 16 or 32 MiB (the input itself when nothing was relinked)
r.convert(a)   // ReplaceLink$$anon$1.MA = RelinkRebaseConfig.iB: new address, or undefined (deleted / unmapped)
r.convertStrict(a) // .Xc = RelinkRebaseConfig.w: throws "Converter cannot find address %X"
r.log          // console lines of the Randomize click (share de-dup, duplicate retargets, mappings, symbols)
r.loadLog      // console lines printed when the files were ADDED (one per rejected file), not by the click
r.warnings     // one note per rejected file (with its name) and per dropped upload; not console lines
r.relinked     // false when the page would not have relinked: then use Fuse's default rebase
r.symbols, r.mappings, r.newDataEnd, r.imageEnd, r.entries
loadRelinkFiles(upload) // what one upload adds to the list: { entries, log, rejected, lost } (no site lists needed)
```

`relink` matches `FuseRelinkFn` in `src/engines/fuse/index.ts` (the adapter needs `rom`, `convert` and `log`; the
other fields are extra). When the original throws, `relink` throws a `RelinkError` with the original message.
`error.log` holds the click's lines printed before the throw, `error.loadLog` the load-time lines. Lower-level
exports: `loadRelinkFiles` / `loadRelinkUploads` (what the Patches view lists), `relinkObjects` (link
already-parsed objects), `parseElf32`, `parseTar`, and the `GameConfig` constants. `load.ts` does not import the
site lists, so a UI can call `loadRelinkFiles` when files are added. `elf-builder.ts` writes ARM ELF32
relocatable objects and ustar archives. The tests use it, and patch-generating tools can use it too. The relinker
itself never imports it.

**Uploads.** Each drop or file selection on the page is its own FileReader chain that starts from an empty list
and is merged into the list (then sorted) only when its last file has been read (`pe`, 5608-5646). So the unit
that a crashing file drops (Q15) is the upload, not everything listed. `relink(rom, files)` treats `files` as one
upload. A caller that collects several uploads must either keep them apart (`relinkUploads`) or refuse an upload
when it is added if `loadRelinkFiles(upload).lost` is not empty and then pass the accepted files as one list: the
stable name sort makes both give the page's list (`sort(sort(A) ++ B) = sort(A ++ B)`), and the per-file loading
is independent. `tests/relink-uploads.test.ts` checks both against the page with several uploads.

| File | Port of |
|---|---|
| `bytes.ts` | `ByteArrayUtils$ByteArraySelection` (LE ByteBuffer: 16/32-bit access out of range throws, 8-bit reads are signed), `Integer.parseInt`, `toIntOption`, `%X`, `String.compareTo` |
| `elf32.ts` | `armthumb.elf32.Elf32` (`jC` 9999-10085, symbols `Db`, relocations) |
| `tar.ts` | `armthumb.elf32.TarArchive` (`nc` 10267-10385) |
| `load.ts` | the Patches view loader `pe` (5608-5646): ELF, else tar, log and skip failures, one chain per upload, stable sort by name |
| `game-config.ts` | `ReplaceLink$GameConfig` (547) + the vendor address lists |
| `replace-link.ts` | the relinker closure (6454-6953) and its converter `ReplaceLink$$anon$1` (`Bb`, 17917) |
| `scala-order.ts` | iteration orders of the Scala collections whose order is visible in the output |
| `index.ts` | share de-dup (6391-6413), the "%s - %08X" log (6914), public API |

## 2. Pipeline

1. **Load** each file like the Patches view does, upload by upload. First try ELF. On "Invalid Magic In Object"
   try tar and keep the members named `*.o` (longer than 2 characters) that parse as ELF. Members that fail to
   parse are dropped without a message. Other ELF errors and all tar errors print their message (when the file is
   added, so `loadLog`, not `log`), and the file is skipped. The whole list is then sorted by file name:
   `String.compareTo`, stable, duplicate names keep upload order (across uploads too). Archive members keep their
   archive order.
2. **Flatten** to a list of objects. **Shared** objects: for each `shared ID VERSION`, only the highest version is
   kept, and on a tie the first one. Dropping a later object prints "Dropping duplicate share %s version %s". An
   earlier object replaced by a higher version is dropped without a message.
3. **Chunks**: vanilla code `[0x080000C0, 0x080E0334)` and data `[0x080E0334, 0x086511E8)`, one chunk each.
4. **Commands**, object by object and command by command. `delete A B`, `code replace A B` and `data replace A B`
   split both lists at A and B and remove the vanilla chunks inside `[A, B)`. `code insert A` and `data insert A`
   split one list. `hook SYM A [B]` splits the code list and appends `(object, SYM)` to the hook chain of A.
   `retarget SYM ADDR` records the first retarget of ADDR; later ones log "Duplicate retarget: ...".
   `list create` and `list add` append symbol-list chunks to the data list.
5. **Sections**. `.text` (exact name, non-empty) goes to the code list. Every other non-empty PROGBITS section,
   except `.comment`, goes to the data list. Each lands before the first vanilla chunk at or after the object's
   first `insert`/`replace` address, else at the end of its list.
6. **Layout** from 0x080000C0 over code ++ data. Vanilla chunks keep their address modulo 4. Object sections
   align to 4 or 2 only (section 3). Symbol lists align to 4.
7. **Symbols**. Global and weak definitions of all objects: a weak definition yields, two globals collide. Each
   symbol's address is `chunk address + st_value`. Symbol lists are added under their names.
8. **Converter entries**. Each vanilla chunk maps `[start, end)`, except a hooked chunk start, which maps from
   start + 2. Every winning definition named `_rom_X` / `_thumb_X` / `_arm_X` maps X (1 byte, or 2 for
   `_thumb_`). Every first-hook symbol maps its hooked address (2 bytes). These go into a TreeMap keyed by vanilla
   address, where a later entry replaces an earlier one with the same key. Each entry prints
   "Mapping %08X to %08X size %X (end %08X)". `newDataEnd` is the end of the entry with the highest key, rounded
   up to 4.
9. **Image**: zero-filled, 8 MiB if the last chunk ends below 8 MiB, else 16 MiB if below 16 MiB, else 32 MiB. The
   0xC0-byte header is copied. Then, chunk by chunk in layout order, the bytes are copied and fixed up:
   * vanilla chunks: the pointer sites (vendor list, 36,384) and BL sites (22,896) inside the chunk, plus the ARM
     branch at 0x080E0330. A retargeted site takes the retarget symbol. Otherwise a target inside the same chunk
     moves with the chunk (unless it is a hooked address), and any other target goes through the TreeMap.
   * object chunks: their `R_ARM_ABS32` (2) and `R_ARM_THM_CALL` (10) relocations, with REL addends.
   * symbol lists: zeros, then the resolved entries (NULL-terminated).
10. **Entry branch**: if the word at 0x08000000 is an ARM `b` to 0x080000C0, it is re-pointed to the converted
    address.
11. The symbol map prints "%s - %08X" per entry (in Scala map order, section 5).

**Name resolution** (`UC`) applies to relocations, retargets and list entries:
1. Only for relocations: if the name is `_thumb_A` and A is hooked, the hook chain decides. From inside hook k it
   resolves to hook k+1. From the last hook it resolves to the global `_thumb_A` (the replacement) or to the
   vanilla chunk at A. From any other object it resolves to the first hook.
2. Otherwise the global/weak definitions and symbol lists.
3. Only for relocations: the first symbol of the same object with that name and a section index.
4. Otherwise a vanilla name (`_rom_`/`_thumb_`/`_arm_`) through the converter, which throws if the address is
   unmapped.

## 3. Quirks reproduced on purpose

Byte-identity is the requirement, so the port keeps every behaviour of the original, including these:

| # | Quirk | Where |
|---|---|---|
| Q1 | `code replace A B` / `data replace A B` place the object before the first vanilla chunk at or after **B**, not A. This is equivalent in practice, because nothing vanilla is left in `[A, B)` | `placementAddress` |
| Q2 | Both `code replace` and `data replace` delete the range from **both** lists | commands |
| Q3 | Only `sh_addralign` 4 and 2 are honoured. 8, 16, 1 and 0 all mean "no alignment" | `aligned` |
| Q4 | Relocations resolve by **name**. A static function or label resolves to another object's global of the same name first. Section symbols are named after their section | `resolve`, `elf32.ts` |
| Q5 | Only a section named exactly `.text` is code. `-ffunction-sections` output (`.text.foo`) goes to the data list | placement |
| Q6 | NOBITS sections are never placed. Globals or locals in `.bss`, ABS or COMMON fail with "Cannot find chunk for (local) symbol" | symbols, `resolve` |
| Q7 | A hooked address maps only through the **first hook's global** symbol. If that symbol is static, or if the same symbol is first hook of two addresses, references to the unmapped address fail with "Converter cannot find address". For duplicates, the Scala `Map[Int,_]` iteration order picks the winner | step 8 |
| Q8 | Converter lookups take the **floor** entry only. A `_thumb_X` defined without invalidating the vanilla code at X shadows the rest of that chunk (the probe's "Converter cannot find address 80D9445") | `RelinkConverter.lookup` |
| Q9 | `newDataEnd` comes from the entry with the highest vanilla address. A `_rom_` definition above 0x086511E8 moves it, and with it Fuse's whole rebased free space | step 8 |
| Q10 | Bytes after 0x086511E8 in the input are not copied: the relinked image is zero beyond the placed chunks | step 9 |
| Q11 | Fix-ups run chunk by chunk on the shared image. A pointer word or BL that straddles a split reads the next chunk's not-yet-copied bytes (zeros), and the next chunk's copy then overwrites part of the write | step 9 |
| Q12 | The ARM branch site cannot be retargeted. BL and pointer sites can, even to data or to a symbol in the wrong mode | step 9 |
| Q13 | ELF: `e_version` is compared as a 16-bit value. `.symtab` is found by name, and every REL section re-reads that first `.symtab` (its `sh_link` is ignored). Only the first `shared X Y` command counts, and a non-Int version means "not shared". Out-of-range 16/32-bit reads throw `IndexOutOfBoundsException`. Names map each byte b to the char `(int8)b & 0xFFFF` | `elf32.ts`, `bytes.ts` |
| Q14 | Tar: only the basename is kept, only type `NUL`/`'0'` with size > 0 is used, the size is the leading octal digits of bytes 124-135, and an archive must end in two zero blocks. Offsets are int32: with a size near 2^31 (`17777777777`, `17777777000`, ...) `t + size` wraps negative, passes the "Unexpected end" check, the member's slice is empty, and the next block is an empty slice. That is not a zero block (`Arrays.equals` with a 512-byte block), so its empty size field throws "Invalid entry size" and the archive is skipped | `tar.ts` |
| Q15 | A file whose parsing throws something other than an ELF/tar format error (for example, a section header table beyond the end of the file) kills the page's FileReader chain. That **upload** never reaches the list; files of earlier and later uploads stay listed. With one upload nothing is relinked: `relinked: false`. The port notes each dropped upload in `warnings` (not a console line) | `load.ts` |
| Q16 | A tar with no usable `.o` member is still a list entry, so the relinker runs with zero objects: identity layout, tail zeroed (Q10) | `index.ts` |

### Latent bug: appended data collides with Fuse's free space

Symbol lists and appended object data are placed right after the relocated vanilla data, starting at
`newDataEnd`. The converter maps vanilla 0x086511E8 to that same address and shifts everything above by the same
amount, so Fuse's whole free space (docs/re/fuse-patches.md section 3) starts at `r.convert(0x08651200)`, only 0x18
bytes later, and every Fuse slot keeps its distance from it. Relinked bytes in `[r.convert(0x08651200), r.imageEnd)`
therefore lie in Fuse's free space and are overwritten wherever the settings make Fuse write:

* `chaos=Double` writes its relocated chaos-room lists from rebased 0x08651200 itself, so more than 24 bytes of
  lists and data collide. With the four SDK tars on the real ROM, `newDataEnd = 0x086512C4`, rebased 0x08651200 =
  0x086512DC, and the appended `music_ids` array runs to 0x086512F0.
* Every seed writes ChecksumDisplay at rebased 0x08701400, the vanilla fixes at 0x0870AC00-0x0870DC67 and the
  allocator from 0x0870F000. Option-gated slots start lower (StartTeleport 0x086FF000, ShopSouls 0x08700000,
  CharInitHook 0x08700C00, RequireAllSouls 0x08701000, ...). So a set that appends more than 0xB0218 bytes
  (counted from `newDataEnd`) is corrupted with every preset, and more than 0xADE18 bytes with some options.
  1.68 MiB of `.rodata` loses 9 ranges (5,960 bytes) with Normal, 16 ranges (10,600 bytes) with CopperSoul2026.

The port reproduces this exactly, because that is what the original outputs. A fix would mean reserving the
appended size before rebasing Fuse's free space, which would no longer match the original. The Fuse adapter
reports it (docs/FUSE-ENGINE.md section 7): after randomizing it compares the output with `r.rom` over
`[r.convert(0x08651200), r.imageEnd)` and lists the overwritten ranges; with `chaos=Double` it warns as soon as
`r.imageEnd > r.convert(0x08651200)`.

## 4. Error messages (all `java.lang.RuntimeException` unless noted)

Linking: `Symbol collision: X`, `Symbol collision with symbol list: X`, `Cannot find chunk for symbol: X`,
`Cannot find chunk for local symbol: X`, `Missing symbol: X`, `Unimplemented relocation type: N in FILE`,
`Cannot resolve symbol S to add to symbol list L`, `Converter cannot find address %X`, and
`For input string: "S"` (`NumberFormatException`, bad hex in a command or an address above 0x7FFFFFFF).
Loading (printed, the file is skipped): `Invalid Object Size: `, `Not 32 bit In Object: `,
`Not Little Endian In Object: `, `Not Relocatable Object: `, `Wrong Architecture: `, `Wrong Elf Version: `,
`Contains data section of mutable initialized data: `, `SymTab Not Found: `, `File Section Not Found: `
(each followed by the file name), and for archives `Invalid size`, `Invalid entry size`, `Unexpected end`
(`TarError.javaClass` is the original's `armthumb.elf32.TarArchive$InvalidSizeException`,
`$InvalidEntrySizeException` or `$UnexpectedEndException`). These load lines are printed when the files are added,
so they are in `r.loadLog` and `r.warnings`, never in `r.log`.

## 5. Scala orders

Two outputs depend on the iteration order of Scala.js collections. The port models them in `scala-order.ts`.

* **Symbol log order**. The definitions live in a `mutable.HashMap` (`D`). The original logs
  `(D.map(f) ++ lists.map(g)).toMap`. `map` rebuilds D in a default-sized HashMap. `++` copies both parts into a
  fresh one, with a `sizeHint` per part (`HashMap$$anon$6` builder, `addAll`). `toMap` keeps that order up to 4
  keys (`Map1`..`Map4`), and beyond 4 it builds a CHAMP trie iterated pre-order by 5-bit hash fragments
  (`Hashing.improve`). The mutable map orders by `(hash ^ hash>>>16) & (len-1)`, then hash, then insertion.
  `len` follows `put0`'s grow-before-lookup rule, so even a weak-to-global replacement can grow the table.
* **Duplicate first hooks** (Q7): the hooks are an immutable `Map[Int, _]`, iterated the same way with Int hashes.
* The order of `D` itself decides which "Cannot find chunk for symbol" is reported first when several symbols fail.

`tests/relink-units.test.ts` checks the model against the bundle's own collection classes on random key sets
(0..60 keys with repeated puts, 0..40 globals x 0..6 lists, hash-colliding strings, 1..40 Int keys).

## 6. Vendor data

`node tools/extract-fuse-relink-data.mjs` reads `research/fuse/aosrando-opt-bundle.js` (sha256 asserted) and
writes `vendor/fuse/relink-data/relink-data.json`. It holds the BL-site list (webpack module 24, 22,896 entries,
`GameConfig.st`) and the pointer-site list (module 25, 36,384 entries, `GameConfig.tt`) verbatim, plus the
GameConfig constants found in module 3 for traceability. A `manifest.json` records the sha256 values. `--check`
verifies the files on disk without writing. The lists are Fuse's hand-curated data, so they stay under
`vendor/` and reach the code only through `@vendor/...`.

## 7. Verification

| Test | What | Result |
|---|---|---|
| `tests/relink.test.ts` (needs `AOS_ROM`) | 67 cases, each run through our port **and** the original relinker via the real UI (`tools/re/relink-oracle.js`): the 5 SDK tars and 6 SDK objects one by one and combined; Fuse's built-in m19/m21/m22 (enemy_nemesis_fix, engine_platform_register, entity_snap_ground) as relink inputs; generated objects for every command, both relocation types, unknown types, weak/local/global resolution, all link errors, alignments 1-16, `.text.*` code, 16 and 32 MiB images, and the loader paths (rejected files, empty archive, broken member, ustar prefix, lost batch, duplicate names, tar size fields that overflow int32). Per case: image (length + every byte), the click's console log and the load-time log separately, listed files, the converter's TreeMap, `newDataEnd`, and the converter on about 3,000 sample addresses (every mapping edge ±2, random addresses over code, data and free space, extremes) | 44 relinked byte-identically, 20 identical errors, 3 identical no-relink runs |
| same file, random block | Seeded random sets of 1-5 objects (sometimes packed in a tar) with BLs and pointers to vanilla functions, data and each other; code/data inserts at real function and data starts read from the ROM at run time; hook chains, lists, retargets, shares, misaligned sections. `RELINK_FUZZ=<n>` (default 30) | 30/30 identical by default (26 relinked, 4 identical errors); 200/200 identical with `RELINK_FUZZ=200` (185 relinked, 15 identical errors) |
| `tests/relink-uploads.test.ts` (needs `AOS_ROM`) | Files added in several uploads, through `relinkUploads` and through "refuse lost uploads, then `relink` the rest", against the page with one `change` event per upload: a crashing upload after/before good ones, load lines printed before a crash, duplicate names across uploads, every upload lost, a collision across uploads, a rejected archive in its own upload. Per case: list after each upload, load log, click log, image, converter table and samples | 7/7 identical |
| `tests/relink-units.test.ts` (no ROM) | ELF loader vs the original `Elf32` (all SDK and built-in objects, 21 header variants, 960 bounded field corruptions, generated objects); tar reader vs `TarArchive` (SDK tars, 17 edge cases, 36 int32-overflowing size fields, by message and exception class); Scala orders vs the original collections; vendor data vs manifest and constants; API shape | all identical |

Run: `AOS_ROM=<rom> npx vitest run tests/relink.test.ts tests/relink-uploads.test.ts tests/relink-units.test.ts`
(about 2 minutes).
`node tools/re/relink-oracle.js <rom> <files...>` prints the original's log, converter summary and output sha1
for any set of files.

How the oracle works: it uses the `fuse-headless.js` "ui" path. It loads the ROM, opens Patches, picks
"Relink Obj/Tar", uploads the files as one batch, and clicks Randomize. The scope-accessor line of
`fuse-headless.js` lets it wrap `Randomizer.randomize` (`ne`): the wrapper records the image and the
`RelinkRebaseConfig`, then stops. Everything up to that point is the unmodified original. One limitation: jsdom
swallows exceptions thrown inside FileReader callbacks, so a crashing upload (Q15) is observed through its
effect (nothing listed, nothing relinked), which is also what a browser user sees.

## 8. Known limits

* The page's per-member removal of `removable` archive members and its +/- member view are not part of this
  port; they are reproduced in the UI (`src/app/relinkMembers.ts`, `PatchesPanel`), which hands the relinker the
  archive with the removed members' tar headers marked as non-file entries. `tests/ui-relink-members.test.ts`
  checks that byte for byte against Fuse's own page (member X clicked) on the real ROM. The relinker port itself
  is unchanged; `loadRelinkFiles` still returns the entries with `Elf32.removable`.
* The UI also refuses a relink upload (one drop or file selection) that the page would drop silently
  (`loadRelinkFiles(upload).lost` not empty) and says so, then relinks the accepted files as one list (see
  "Uploads" above).
* Inputs on which the original runs for minutes (a string offset near -2^31 makes its NUL scan run from about
  -2^31 up to 0) give the same result in the port, without the wait.
* Images beyond 32 MiB make the original throw an array-copy exception. The port throws an
  `IndexOutOfBoundsException`-class `RelinkError`, so the message differs.
