# CopperSoul QoL patcher: patch engine, data and reference oracle

Subject: the "Copper Soul Challenge" Quality of Life patcher for Castlevania: Aria of Sorrow (GBA, USA), https://coppersoulqol.surge.sh/ (closed source; author dacoyaqi on the Castlevania Discord).
Analysed file: `research/qol/assets/index-BvE3OyEr.js` (Vite + React 19.1.0, esbuild-minified, sha256 `2a3abb45f40d19b9e6ac966c06abd15a9e4840df5ab8d5fe6b425dd9241d3b7d`). Line numbers `L1234` refer to the beautified copy `research/pretty/qol.js`; identifiers are the minified names, which are the same in both files.

See also: `docs/re/qol-options.md` / `qol-options.json` (sibling topic: UI controls, help texts, share URLs, tracker; written independently with its own harness `tools/re/qol-harness.js` - its findings on validation, presets, the codec and the `0x080D7078` hook agree with this document). Fuse side: `docs/re/fuse-patches.md`, `docs/re/fuse-rom-usage.json`.

Status tags: **VERIFIED** = observed by running the original bundle (tools in this document) or unambiguous code reading; **INFERRED** = interpretation (game semantics, purpose of a hook, data formats not exercised).

Deliverables of this topic:

| file | what |
|---|---|
| `tools/re/qol-headless.js` | reference oracle: runs the ORIGINAL bundle in jsdom. `patch(rom, options) -> Uint8Array` (sync), `patchViaUI()` (drives the real React UI), `patchTraced()` (write trace), `--selftest`. CLI `node tools/re/qol-headless.js <in.gba> <options.json> <out.gba> [--ui] [--debug-synth-names]` |
| `tools/re/qol-diffmap.js` | per-option diff map / write tracer / Fuse-overlap check; also emits the listing and write table below |
| `tools/re/qol-blobs.js` | extracts all embedded data: the raw dumps into the git-ignored `tools/re/out-qol-blobs/`, `enums.json` and `manifest.json` into `docs/re/qol-blobs/` |
| `tools/re/out-qol-blobs/` (git-ignored, never published, regenerated on demand) | 87 decoded `s2` blobs (`s2/0xADDRESS.bin`), 14 other tables/graphics |
| `docs/re/qol-blobs/` | `enums.json`, `manifest.json` (address, length, sha1, encoding of each dump; no bytes) |
| `docs/re/qol-writes.json` | machine-readable write table: every `write()` call (coalesced) and every direct store, per option, on the synthetic ROM (addresses and lengths; the bytes only with `--bytes`) |
| `docs/re/qol-code-listing.txt` | Thumb disassembly of every byte block the patcher writes, per option (instruction text without the byte column; data blocks as lengths; with `--bytes` the bytes too) |

Reproduce everything (no ROM needed; ~40 s total):

```
export PATH="$PWD/.tools/node:$PATH"
node tools/re/qol-headless.js --selftest                         # direct vs UI-driven equality, size tests
node tools/re/qol-blobs.js                                       # tools/re/out-qol-blobs/ + docs/re/qol-blobs/
node tools/re/qol-diffmap.js --md diffmap.md --features-md features.md \
     --writes docs/re/qol-writes.json --listing docs/re/qol-code-listing.txt
# with the written bytes (third-party code/data), only into a git-ignored tools/re/out-*/ directory:
node tools/re/qol-diffmap.js --bytes --writes tools/re/out-qol-diffmap/qol-writes.json \n     --listing tools/re/out-qol-diffmap/qol-code-listing.txt
```

## 0. Key facts

1. **No validation at all** (VERIFIED). The ROM is read with `FileReader`, its CRC32 is only *displayed*. No size, header, game-code, CRC or randomizer check exists; any byte array is patched. The help text names CRC32 `35536183` as the supported vanilla ROM (L12383-12385), but no code compares it.
2. **No ROM expansion, no header/checksum fix** (VERIFIED). Output length = input length (`rom.slice()`); writes past the end are silently dropped by the typed array. The lowest offset ever written is `0x21C`, so the cartridge header (0x00-0xBF, complement byte 0xBD) is never touched.
3. **No assembler** (VERIFIED). All custom code is pre-assembled ARMv4T Thumb machine code embedded in the JS as Latin-1 string literals (`this.write("µ")` = byte 0xB5 = `push {r0,r2,r4,r5,r7}` etc.). At patch time the engine only computes relocations: Thumb `BL` offsets (`bl()`), absolute 32-bit pointers to allocated blocks (`#u1`), and a few immediates built from constants (`[len, 0x21]` = `movs r1,#len`).
4. **Two free-space regions with bump allocators** (VERIFIED): code goes to `0x08113DF0` ("germanBestiaryFlavorText": German bestiary flavour text, unused by the USA game, per the author on Discord), data to `0x087AC000` ("dacoEndROM"). That data region starts exactly where Fuse's `RomAllocator(0x0870F000, 0x9D000)` region ends (`0x087ABFFF`, docs/re/fuse-rom-usage.json). Allocation is sequential, so **addresses of every allocated block depend on which features are enabled**.
5. **Only two content-dependent reads** of the input ROM (VERIFIED): (a) the ban-rename routine `#ti` scans the item/soul name tables for `01 00` string markers and rewrites the names it finds (throws `TypeError: o[U] is not iterable` on a ROM without such markers, e.g. a random fill); (b) the Weapon Box code generator compares `rom[weaponBansAddr & ~0x08000000]` with the number of weapons (59) - with no weapon bans `weaponBansAddr` is `null`, so it reads **`rom[0]`** (a header byte; INFERRED 0x2E on the real ROM, i.e. < 59). Every other byte the patcher writes is a function of the options only.
6. Default options still change the ROM: a banner string `\x01\x00https://coppersoulqol.surge.sh/            patch applied.\x06\x0a` at `0x087AC000` and its pointer at `0x08507888` (string-table entry 852 if the table root is `0x08506B38`, INFERRED from the Fuse docs).
7. **The 0x080D7080 conflict** (Section 13): the QoL "Reset gear on boss kill" hook sits at **`0x080D7078`** (`BL` into allocated code), 8 bytes below Fuse's `levelexp=BossLevels4/6` stub at `0x080D7080..87` (used by Fuse presets CopperSoul2024/2026). VERIFIED: the two write sets do not overlap; no QoL write overlaps any Fuse write recorded in docs/re/fuse-rom-usage.json (Section 14).
8. The oracle reproduces the site byte-exactly: for defaults, both presets and 11 other configurations the direct mode output equals the output of the real React UI driven in jsdom (Section 16).

## 1. Code path: "Download patched ROM" -> output bytes

| step | code | what happens |
|---|---|---|
| 1 | `th()` L10884-10946 | ROM box: drag-drop or file input. `FileReader.readAsArrayBuffer` -> `new Uint8Array` -> dispatch `{setting:"loadROM", value:{filename, filesize, data, checksum: Jn(data).toString(16)}}` |
| 2 | `Lh` "loadROM" L13238-13241 | state `rom = data`, `outFile = filename.replace(/(?=\.[^.]+$)/, "_(csqol)")` (e.g. `aos.gba` -> `aos_(csqol).gba`; initial value `aos_csqol.gba` L13472), `checksum` |
| 3 | button L11857-11862 | `<button className="save-patch-button" disabled={rom.length === 0} onClick={yh(settings)}>Download patched ROM` |
| 4 | `yh(D)` L10983-11063 | `const r = new $M(D.rom)`; feature calls in the fixed order of Section 5; `new Blob([r.bytes])` -> `URL.createObjectURL` -> temporary `<a download=outFile>` click; button re-enabled after 1 s |
| 5 | `$M` constructor L9789-9792 | `bytes = rom.slice()` (copy), `cursor = 0`, `freeBytes = new JM` (allocator), ban/doppelganger fields `null/false`, then `#x2` (L10725-10731): allocates the banner in the data region and writes its pointer to `0x08507888` |

The patcher class `$M` (L9788-10724, private helpers L10725-10785) has 22 public feature methods (`setStartingStat, muteBGM, noSaveRequirementSuspend, completeBestiary, disableEquipping, soulBans, equipItemsOnPickup, resetEquipmentOnBossKill, requireKillingAllPreGrahamBosses, oneMinaHeal, hammerShopMax1Item, disableMinaHeal, disableHammerShop, saveHealOncePerArea, ingameTracker, autoConsumeDuplicatePickups, skullKeyToRandomWeapon, pressDownToSave, softcoreMode, harmonyOfDissonanceQuicksave, dawnOfSorrowDoppelganger, playAsShanoa`), the primitives `seek, write, getCurrentPosition, bl` and an unused debug method `test()` (L10719-10723, would write a hook at `0x08000256`; never called). Private (WeakSet) helpers: `#x2` banner, `#Ql` shared NOP, `#j` allocator, `#w2` string->bytes, `#ti` ban renamer, `#u1` u32 LE, `#we` u16 LE, `#Ah` debug log (unused), `#r2` RGB->BGR555.

## 2. Input reading and validation

| check | present? | evidence |
|---|---|---|
| file size | no | `th()` stores `filesize` but nothing reads it; selftest: 4 MiB and 16 MiB inputs patch fine, output keeps the input size (VERIFIED) |
| GBA header / game code / title | no | no reads of offsets 0xA0-0xBF anywhere (VERIFIED: the only `this.bytes[...]` reads are L10016 and L10742) |
| CRC32 / hash | displayed only | `Jn` (L10869-10882) = standard reflected CRC-32 (poly 0xEDB88320, init and final xor 0xFFFFFFFF), shown via `toString(16)` (no zero padding) under "CRC32:" (L10933-10938). Expected value only in help text: `35536183` (L12383-12385) |
| randomizer detection | no | none; the help says the patch is designed to be compatible with Fuse's "CopperSoul" preset and may be applied before or after it (L11111, L12387) |
| ROM-content reads | 2 | Section 11 |
| output size | = input | `bytes = rom.slice()`, `write()` assigns `bytes[cursor] = x` without bounds check, so out-of-range stores are dropped (VERIFIED with a 4 MiB input: banner at 0x7AC000 vanishes, no error) |

## 3. Settings model

### 3.1 Default settings `aa()` (L13199-13226) and reducer `Lh` (L13228-13397)

| key | default | UI control | reducer action |
|---|---|---|---|
| `preset` | 0 | "Preset" select: 0 `-----`, 1 `CopperSoul`, 2 `IronSoul` (L11129-11156) | `setPreset` (the effect in `Gh` then dispatches `set`, L13480-13533) |
| `muteBGM` | `JSON.parse(localStorage.muteBGM)` (null) | Config: "Mute BGM" checkbox | `toggleMuteBGM` (also writes localStorage, L13193-13195) |
| `character` | 0 (`dt.SOMA`) | Pre-game: "Play as": "Soma Cruz (default)" / "Shanoa" | `setCharacter` (Shanoa => stats 280/50/10/0/11/9, L13246-13252) |
| `startingStats` | `new wA` = Soma 320/80/10/12/11/9 | Pre-game: "Starting stats" (HP, MP, STR, CON, INT, LUK inputs, "Reset stats") | `updateStat` (clamps: hp, mp >= 1; all >= 0; str/int <= 9999, others <= 30000, L13254-13278), `resetStats` |
| `showStartingStats` | false | toggle | `toggleShowStartingStats` (UI only) |
| `enableSuspendsWithoutSaving` | false | General: " Enable suspends" | `toggleEnableSuspend` |
| `enableSaveHealOncePerArea` | false | General: "Save heal only once per area" | `toggleSaveHealOncePerArea` |
| `enableBossKillGearReset` | false | General: " Reset gear on boss kill" | `toggleGearReset` |
| `enableAutoConsumeDuplicates` | false | General: "Auto-consume duplicates" | `toggleAutoConsumeDuplicates` |
| `enableDisableEquipping` | false | General: "Disable equipping" | `toggleDisableEquipping` |
| `enableAllBosses` | false | General: "All bosses" | `toggleAllBosses` |
| `enableAutoEquipItems` | false | General: "Auto-equip items" | `toggleAutoEquipItems` |
| `equipmentBans` | `new AA` (13 zero bytes) | "Equipment ban list" (weapons, armor/accessories; ID / Name / Ban columns) | `setEquipmentBan {type, id, on}` |
| `soulBans` | `new x1` (15 zero bytes) | "Soul ban list" (red, blue, yellow) | `setSoulBan {type, id, on}` |
| `minaHeal` | 0 | "Mina heal": 0 Default, 1 One time heal, 2 Disabled | `setMinaHeal` |
| `hammerShop` | 0 | "Hammer's shop": 0 Default, 1 One time purchase, 2 Disabled | `setHammerShop` |
| `enableIngameTracker` | false | General: "In-game tracker" | `toggleIngameTracker` |
| `enableWeaponBox` | false | Extra: "Skull Key to Weapon Box" | `toggleWeaponBox` |
| `enableRevealBestiary` | false | Extra: "Reveal bestiary" | `toggleRevealBestiary` |
| `enableDownToSave` | false | Save modifiers: "Press down to save" | `toggleDownToSave` |
| `enableSoftcore` | false | Save modifiers: "Softcore mode" | `toggleSoftcore` |
| `enableHODQuicksave` | false | Save modifiers: "HoD quicksave" | `toggleHODQuicksave` |
| `enableDoppelganger` | false | Extra: "Doppelganger" | `toggleDoppelganger` |
| (state only) `rom`, `outFile`, `checksum` | empty, `aos_csqol.gba`, "" | ROM box | `loadROM` |
| - | - | "Reset settings" | `reset` (= `aa()`, keeps rom) |

`set` merges an object but always keeps the current `muteBGM` (L13234-13237).

### 3.2 Share URL (query string) - parser L13401-13456, encoder L13457-13468 (VERIFIED round-trip in the selftest: the app's own URL equals the oracle's `encodeQuery`)

| param | content | encoding |
|---|---|---|
| `flags` | 14 booleans as a 32-bit LE bitfield, bit i = `u2[i]` (L13398): 0 SuspendsWithoutSaving, 1 AutoEquipItems, 2 BossKillGearReset, 3 SaveHealOncePerArea, 4 AutoConsumeDuplicates, 5 IngameTracker, 6 WeaponBox, 7 RevealBestiary, 8 AllBosses, 9 DisableEquipping, 10 DownToSave, 11 Softcore, 12 Doppelganger, 13 HODQuicksave | `Cl(4 bytes)`; omitted when 0 |
| `st` | starting stats, 12 bytes = 6 x u16 LE (hp, mp, str, con, int, luck) | `Cl`; omitted when equal to Soma defaults (`isVanilla`) |
| `ebans` | equipment ban bitfield, 13 bytes | `Cl`; omitted when all zero |
| `sbans` | soul ban bitfield, 15 bytes | `Cl`; omitted when all zero |
| `m`, `h` | minaHeal, hammerShop (0..2) | decimal; omitted when 0 |
| `ch` | character (1 = Shanoa) | decimal; omitted when 0 |

Codec (L9378-9432): `WM` = base64url without padding; `XM` = run-length coding of that string as `<count><char>` pairs, count drawn from the 64-symbol alphabet `0-9a-zA-Z_-` (index = run length, 1..63); `Cl(b) = WM(b).length < XM(WM(b)).length ? "0"+WM(b) : "1"+XM(WM(b))`; `H(s)` inverts it (`"1"` = un-RLE then base64url, `"0"` = base64url). The same `H` decodes the embedded blobs (Section 10). Preset and Mute BGM are not part of the URL.

Quirk (VERIFIED, selftest): the URL parser sets `character` directly, without the `setCharacter` stat change. `?ch=1` therefore patches Shanoa with *Soma* stats (no `setStartingStat`), while choosing Shanoa in the UI also writes the 280/50/... stat hook (`0x08033DB8+18, 0x08033DD0+4` and a 12-byte data block). The app's own share URL for a UI-chosen Shanoa contains `st=...&ch=1`, so it round-trips.

### 3.3 Presets (L13480-13533, VERIFIED from the running preset code)

A preset replaces the whole settings object by `{...aa(), preset, overrides}` (everything not listed returns to its default, including starting stats and character); `muteBGM` is kept.

| setting | CopperSoul (1) | IronSoul (2) |
|---|---|---|
| enableSuspendsWithoutSaving, AutoEquipItems, BossKillGearReset, SaveHealOncePerArea, AutoConsumeDuplicates, IngameTracker, AllBosses, DisableEquipping | true | true |
| WeaponBox, RevealBestiary, DownToSave, Softcore, HODQuicksave, Doppelganger | false | false |
| minaHeal / hammerShop | 1 / 1 | 2 / 2 |
| red soul bans | Dryad(33), Kyoma Demon(54) | Dryad(33), Kyoma Demon(54), Nightmare(31), Slime(32) |
| blue soul bans | Alura Une(17), Curly(20), Devil(18), Final Guard(7), Manticore(19), Persephone(16) | same |
| yellow soul bans | Giant Worm(10), Succubus(7) | same |
| weapon bans | none | Ascalon(24), Balmung(17), Claimh Solais(25), Death's Sickle(39), Excalibur(36), Final Sword(26), Positron Rifle(57) |
| armor bans | none | none |
| share URL produced by the app | `?flags=0PwMAAA&sbans=0AAAAAAIAQIAAHwAJAAAA&m=1&h=1` | `?flags=0PwMAAA&ebans=13A1C1B154A1I7A&sbans=0AAAAgAMAQIAAHwAJAAAA&m=2&h=2` |

### 3.4 Ban bitfields and enums (`AA` L10787-10823, `x1` L10825-10867, enums L9539-9775)

* Bit `i` lives in `bytes[i >> 3]`, mask `1 << (i & 7)`.
* `AA` (equipment, 13 bytes): weapon id `w` -> bit `w` (ids 0..58, 59 weapons); armor/accessory id `a` -> bit `a + 59` (ids 0..44).
* `x1` (souls, 15 bytes): red id `r` (1..55) -> bit `r`; blue id `b` (1..24) -> bit `b + 56`; yellow id `y` (1..35) -> bit `y + 81` (offsets are `keys(RED).length + 1` and `+ keys(BLUE).length + 1`).
* Full name->id maps: `docs/re/qol-blobs/enums.json`. **The maps are built with `la()` = keys sorted alphabetically**, and the patcher iterates them with `for...in`, so the ban lists written into the ROM are in **alphabetical name order, not id order** (VERIFIED: IronSoul weapon table `07 18 11 19 27 24 1A 39` = Ascalon, Balmung, Claimh Solais, Death's Sickle, Excalibur, Final Sword, Positron Rifle).

## 4. Engine primitives

| primitive | definition (VERIFIED) |
|---|---|
| `seek(n)` L9810 | `cursor = n & 0xF7FFFFFF` (clears the 0x08000000 bit): accepts GBA addresses or file offsets (also numeric strings, used for the `s2` keys) |
| `getCurrentPosition()` | `cursor \| 0x08000000` |
| `write(x)` L9816 | strings: one byte per UTF-16 unit (`charCodeAt`, `#w2` L10736, i.e. Latin-1); arrays / typed arrays: as is. Stores sequentially from `cursor`, advances it, no bounds check |
| `#u1(n)` / `#we(n)` | 4-byte / 2-byte little endian |
| `bl(target)` L10701-10718 | Thumb BL pair from the current cursor: `m = (target - (pc + 4)) >> 1`; `hw1 = 0xF000 \| S<<10 \| (m>>11 & 0x3FF)`, `hw2 = 0xC000 \| J1<<13 \| 0x1000 \| J2<<11 \| (m & 0x7FF)` with `S = m>>22&1`, `J1 = ~(bit21 ^ S)&1`, `J2 = ~(bit20 ^ S)&1` - the Thumb-2 encoding, identical to the ARMv4T `F000/F800` pair for offsets within +-4 MiB (all QoL uses: every hook decodes to the expected target with the ARMv4T decoder, VERIFIED) |
| `#r2(r,g,b)` L10779-10785 | `(b*31/255 & 31) << 10 \| (g*31/255 & 31) << 5 \| (r*31/255 & 31)` (truncating) |
| `#j(region, cb)` L10733-10735 | `cb(freeBytes[region])`, then `freeBytes[region] = ceil(getCurrentPosition() / 4) * 4`. The *last cursor position* after the callback defines the next free address. Regions (`JM`, L9776-9786): `germanBestiaryFlavorText = 0x08113DF0`, `dacoEndROM = 0x087AC000` |
| `#Ql()` L10731-10732 | `00 00` at `0x08051286`; shared by save-heal, Mina and Hammer features (INFERRED: neutralises the boss-rush timer so `0x020000B0` can hold QoL state, matching the author's Discord remark and the tracker Lua comment "first 2 bytes = save heals; 4th byte = mina heal / hammer shop" at RAM `0x020000B0`) |

Allocator high-water marks observed (all options at once): code `0x08113DF0..0x08114B1E` (3 374 B), data `0x087AC000..0x087AD9EB` (6 635 B) (VERIFIED, diff map).

### 4.1 The ban renamer `#ti(base, flags, maxLen = 14)` (L10738-10773)

1. Scan from file offset `base` while `m <= 61440` and fewer than `flags.length + 1` markers were found: every position with `rom[p] == 0x01 && rom[p+1] == 0x00` is a string start. Consecutive markers delimit entries (`o[k] = rom[T[k] .. T[k+1])`).
2. For each `flags[k]` that is true: `$ = o[k].subarray(2)` (text after the marker, up to the next marker, including terminator/padding). `K = text` with all `\x00 \x06 \x0a` removed. `limit = min(maxLen + 2, $.length)`. `M = "[X]" + K + "\x06\n"`.
3. If too long: remove the first space of `K`. If still too long: collect vowel indices (`/[aeiou]/g`) of the *original* `K`, a vowel at the last position is put at the front of the list; pop indices from the end and delete `K[idx]` until it fits. **Quirk:** indices are not adjusted after a deletion, so later deletions may remove the wrong character or nothing (e.g. synthetic "Knife" (8-byte slot) -> `[X]Knfe\x06` - the `\n` terminator is cut off because the result still did not fit).
4. Write `M` over `$` (truncated to `$.length`) and zero-fill the rest of the slot.

Call sites: `ti(0xF2D20, weaponFlags)` and `ti(0xF30E4, armorFlags)` (equipment names, maxLen 14, flags indexed by **id**) from `equipItemsOnPickup`, only when auto-equip is on and at least one item is banned; `ti(0xF3434, red, 17)`, `ti(0xF37C8, blue, 17)`, `ti(0xF3954, yellow, 17)` (soul names, flags indexed by **id - 1**) from `soulBans`.

**Gap G1 resolution (status: OPEN until a real ROM is supplied).** `#ti` has still run only on planted `[DEBUG-SYNTH]` name tables. `node tools/re/golden-run.js --rom <dump>` closes this without storing any text:

* `docs/re/golden/rom-facts.json` → `qolNameTables`. It repeats step 1 of the scan above on the real ROM (markers `01 00` from each base, `m <= 61440`, up to `entries + 1` markers) and records, per table, the markers found and every **slot length**. Those lengths fix the real truncation behaviour of step 3.
* `docs/re/golden/qol.json`. The QoL presets (both include soul bans; IronSoul also has equipment bans with auto-equip) and all 31 option variants run traced, so the renamer's direct stores show up as per-feature ranges `[gbaStart, len, sha1-12]`.

The pipeline was smoke-tested on the synthetic world (fuse-pipeline.md 11.6): 31/31 variants, UI = direct for both presets, and QoL CopperSoul/IronSoul applied to Fuse CopperSoul2024/2026/IronSoul outputs.

## 5. Feature order and summary

`yh` calls the features in this fixed order (L10987-11055); the allocation order (hence every allocated address) follows it:

| # | condition | method(s) | fixed sites | allocations when alone (code / data) | RAM / vanilla ROM referenced by the new code | purpose (paraphrased from the in-page help; INFERRED where the help is silent) |
|---|---|---|---|---|---|---|
| 1 | `muteBGM` | `muteBGM` | 36 x 4 B: song table `0x0827CD38` entries 1..36 -> `0x0827DCB0` | - | - | silence all background music (entries point to a silent song header) |
| 2 | `character == SHANOA` | `playAsShanoa` | 87 s2 blobs; 32 song-table entries (Soma voice ids 400-430 except 426 -> silent `0x0827DCB0`, then 407/408/412 -> girl voice clips, 414/422 -> `0x0839936C`, 427 -> `0x08399318`, 221/222 -> `0x083999BC`); 12 standalone BL hooks + a 26-byte code patch at `0x08021BE2` (2 more BLs); 2-byte patches `0x0801BEB8`, `0x08032304`; palette `0x082097D8`; 2 string-pointer tables + 3 string pointers; text `0x080F502A` | 24 / 664 B code, 6 / 5 955 B data | `0x02013268 0x02000580 0x02000582 0x02013144 0x02013398 0x0200001E` | play as Shanoa: graphics/palette, voice clips, MP-based weapons and red-soul cooldowns, regenerated weapon and red-soul descriptions |
| 3 | `!startingStats.isVanilla()` | `setStartingStat` | `0x08033DB8` 18 B code + `0x08033DD0` pointer | data 12 B (6 x u16) | - | starting HP/MP/STR/CON/INT/LCK |
| 4 | `enableSuspendsWithoutSaving` | `noSaveRequirementSuspend` | `0x0804BD90` `0A E0` (`b`) | - | - | allow "SLEEP" before the first save |
| 5 | `enableDoppelganger` | `dawnOfSorrowDoppelganger` | 11 (7 BL hooks, `0x08048F6E`, `0x080E5D6C`, `0x08266798`, string pointer `0x085078C0`) | 15 / 614 B, 2 / 440 B | `0x02000064 0x0200032D 0x02013269 0x02000088 0x02000014` | DoS-style soul set A/B quick swap on SELECT (map on UP+SELECT), map markers for rooms with items |
| 6 | `enableAutoEquipItems` | `equipItemsOnPickup(weaponBans, armorBans)` | `0x080443B8`, `0x0804446C` BL; + renamed names if bans | 1 / 36 B (no bans); 2 / 86 B + data `[n, ids..][m, ids..]` (with bans) | - | equip items on pickup unless banned; banned names get `[X]` |
| 7 | any soul ban | `soulBans(red, blue, yellow)` | `0x080104E0`, `0x08049004` BL; renamed names | 3 / 222 B, data 7+ B | `0x02013269 0x02000E3F 0x02000088 0x0200037E`; ROM `0x0851BD0C 0x0851FD70 0x080D4CF0` | banned souls cannot be equipped and are unequipped on room entry (exceptions: Graham's room with the book souls, the reservoir waterfall for Manticore/Devil/Curly - those three ids are compiled into the code) |
| 8 | `enableDisableEquipping` | `disableEquipping` | `0x0804B020` 8 B | - | - | "A" on an equipment slot behaves like "B" |
| 9 | `enableBossKillGearReset` | `resetEquipmentOnBossKill` | `0x0806E256` 10 B (BL + 3 NOP), **`0x080D7078` BL** | 3 / 84 B | ROM `0x08014576` (starting gear table) | re-equip starting gear when the boss heal orb spawns (Graham/Julius: on the killing hit) |
| 10 | `enableSaveHealOncePerArea` | `saveHealOncePerArea` (+`#Ql`) | `0x0800021C` BL, `0x08051286` `00 00`, `0x0805498C` BL | 4 / 158 B | `0x0200008C 0x02001096 0x0200A0CC`; ROM `0x0815D5FC` | save points heal once per area |
| 11 | `enableAutoConsumeDuplicates` | `autoConsumeDuplicatePickups` | `0x0804432A` BL | 1 / 68 B | `0x02000E2C 0x0201325C`; ROM `0x08505B3C` | duplicates are used immediately |
| 12 | `enableIngameTracker` | `ingameTracker` | `0x08008540`, `0x08010C96`, `0x08041348` BL; text `0x080F8EFE` "Boss~SMAGHDLB"; `0x081183D8` = `63 0C 29 25`, `0x081183EE` = `AD 35` (INFERRED: BGR555 greys 0x0C63/0x2529/0x35AD, the darkened CASTLE MAP colours mentioned in the help) | 4 / 246 B, 3 / 150 B | `0x0200037E 0x020000B0 0x020000B4`, IO `0x04000130` (KEYINPUT); ROM `0x080F8EFE 0x08110000` | bosses alive in the ENEMY menu, used save heals grey out on the map, Mina/Hammer tracked, save points revealed on a new game (hold SELECT to skip) |
| 13 | `enableWeaponBox` | `skullKeyToRandomWeapon` | `0x0804B48C` BL; names `0x080F2C9A`, `0x080F3F02`; icon gfx `0x081C6A44`, `0x081C6C44` | 2 / 58 B (variant depends on bans and rom[0]) | `0x02000E43` | Skull Key becomes "Weapon Box": random weapon (not from the weapon ban list) |
| 14 | `enableRevealBestiary` | `completeBestiary` | `0x0804D41C` `11 43`, `0x0804D754` `01 43` | - | - | reveal all enemy data |
| 15 | `enableAllBosses` | `requireKillingAllPreGrahamBosses` | `0x0800F30E`, `0x0800F3B2` BL; entity bytes `0x085211E1+7` | 2 / 108 B | `0x0200037E`; ROM `0x08520C0C 0x085211DC 0x08520BB1 0x085211E1` | Graham's door pushes back until all bosses are dead; a candle becomes a Skula pickup linked to the item behind Graham (entity at `0x085211DC`: type 4, subtype 7, flag 0x37, id 2 - field layout as in the tracker Lua; INFERRED) |
| 16 | `minaHeal == 2` | `disableMinaHeal` then `oneMinaHeal` | `0x0800852E` BL (+ #17's) | +1 / 20 B | `0x020000B0` | Mina never heals |
| 17 | `minaHeal >= 1` | `oneMinaHeal` (+`#Ql`) | `0x08051286` `00 00`, `0x0806615C` BL | 1 / 36 B | `0x020000B0` | Mina heals once |
| 18 | `hammerShop == 2` | `disableHammerShop` then `hammerShopMax1Item` | `0x08008532` BL (+ #19's) | +1 / 20 B | `0x020000B0` | Hammer sells nothing |
| 19 | `hammerShop >= 1` | `hammerShopMax1Item` (+`#Ql`) | `0x08051286`, `0x080668F4`, `0x0806690A` (NOPs), `0x0806715C` `01 20`, `0x08067218` `01`, `0x08067506`, `0x08067586` BL | 2 / 52 B | `0x020000B0` | one purchase only (quantity fixed at 1, max possession 1, purchase flag) |
| 20 | `enableDownToSave` | `pressDownToSave` | `0x0805490E` `C0 20`, `0x0805491A`, `0x08054928`, `0x08054988` BL, `0x08054932` `18 00` | 3 / 42 B | - | DOWN on a save statue opens the save prompt without healing |
| 21 | `enableSoftcore` | `softcoreMode` | 7 BL hooks incl. `0x0800EC34` (BL + 5 NOP), **`0x080685D0`** | 14 / 686 B | `0x02000428 0x0200037E 0x02000338 0x020133B0 0x02013294 0x02000360 0x0201325C`; ROM `0x0851E528 0x08518838 0x080685D5 0x085063B0 0x08505D3C` | deaths allowed: item-discovery flags, drops, consumption and boss entry are auto-written to the save |
| 22 | `enableHODQuicksave` | `harmonyOfDissonanceQuicksave` | `0x0804BE6C` BL | 1 / 106 B | `0x02000038` | suspend also writes the main save slot (HoD style) |

Ban-related no-ops (VERIFIED): equipment bans without auto-equip change nothing; `soulBans` is called only when at least one soul is banned.

## 6. Complete table of fixed-site writes (every option alone)

Generated by `qol-diffmap.js --features-md` from the write trace of each option enabled alone on the synthetic ROM (ranges merged across gaps <= 3 bytes; `bl` targets and pointers are those of the single-option run - with other options enabled the targets move, the *sites* do not). Allocated blocks are listed in Section 7, full bytes in `docs/re/qol-writes.json`, disassembly in `docs/re/qol-code-listing.txt`. Every row is VERIFIED (observed writes); the decoded meaning is a mechanical disassembly / classification.

| option | GBA address | file offset | len | bytes | meaning (decoded) |
|---|---|---|---|---|---|
| muteBGM | 0x0827CD38 + 8*i | 0x27CD38 + 8*i | 36 x 4 | | song/SFX header pointer table (0x0827CD38, 8-byte entries): #1=0x827DCB0 #2=0x827DCB0 #3=0x827DCB0 #4=0x827DCB0 #5=0x827DCB0 #6=0x827DCB0 #7=0x827DCB0 #8=0x827DCB0 #9=0x827DCB0 #10=0x827DCB0 #11=0x827DCB0 #12=0x827DCB0 #13=0x827DCB0 #14=0x827DCB0 #15=0x827DCB0 #16=0x827DCB0 #17=0x827DCB0 #18=0x827DCB0 #19=0x827DCB0 #20=0x827DCB0 #21=0x827DCB0 #22=0x827DCB0 #23=0x827DCB0 #24=0x827DCB0 #25=0x827DCB0 #26=0x827DCB0 #27=0x827DCB0 #28=0x827DCB0 #29=0x827DCB0 #30=0x827DCB0 #31=0x827DCB0 #32=0x827DCB0 #33=0x827DCB0 #34=0x827DCB0 #35=0x827DCB0 #36=0x827DCB0 |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0801955A | 0x1955A | 4 | faf065fd | bl 0x8114028 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08019580 | 0x19580 | 4 | faf008fd | bl 0x8113F94 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x080197F0 | 0x197F0 | 4 | faf02efc | bl 0x8114050 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0801997C | 0x1997C | 4 | faf05efa | bl 0x8113E3C (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0801BEB8 | 0x1BEB8 | 2 | 00e0 | b 0x801BEBC |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0801BEE2 | 0x1BEE2 | 4 | f7f0b1ff | bl 0x8113E48 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0801C57C | 0x1C57C | 4 | f7f030fd | bl 0x8113FE0 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08021834 | 0x21834 | 4 | f2f072fb | bl 0x8113F1C (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08021BE2 | 0x21BE2 | 26 | 0122292801d1013203e02c2801d1f2f074f9101cf2f081f908e0 | movs r2, #1; cmp r0, #41  @ 0x29; bne 0x8021BEC; adds r2, #1; b 0x8021BF4; cmp r0, #44  @ 0x2C; bne 0x8021BF4; bl 0x8113EDC; movs r0, r2  @ adds #0; bl 0x8113EFC; b 0x8021C0E |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08021C0E | 0x21C0E | 4 | f2f043f9 | bl 0x8113E98 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0802DE82 | 0x2DE82 | 4 | e6f08ff8 | bl 0x8113FA4 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0802DF4C | 0x2DF4C | 4 | e6f034f8 | bl 0x8113FB8 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08032304 | 0x32304 | 2 | 0320 | movs r0, #3 |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08033DB8 | 0x33DB8 | 18 | 0548223100220c2a1ada835a8b520232f9e7 | ldr r0, [pc, #20]  @ =?; adds r1, #34  @ 0x22; movs r2, #0; cmp r2, #12  @ 0xC; bge 0x8033DF8; ldrh r3, [r0, r2]; strh r3, [r1, r2]; adds r2, #2; b 0x8033DBE |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08033DD0 | 0x33DD0 | 4 | 7cd77a08 | .word 0x87AD77C (pointer to allocated data block) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08043BEC | 0x43BEC | 4 | d0f04afa | bl 0x8114084 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0806BABA | 0x6BABA | 4 | a8f04bfa | bl 0x8113F54 (hook into allocated code) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x080F502A | 0xF502A | 34 | (the text at right) | text "0MP costs + no red soul cooldown\x06\x0a" |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x082097D8 | 0x2097D8 | 32 | 28196420350146083f008774ef758d7eca181f7cde124f259d10ba2ab008ff7f | 16 x BGR555 palette (Shanoa colours, from 16 RGB triples via #r2) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08507128 | 0x507128 | 236 | aaca7a08d9ca7a080bcb7a0842cb7a086bcb7a0893cb7a08c1cb7a08f2cb7a082ccc7a0863cc7a08... | 59 x .word: weapon description string pointers (string-table entries 380..438) -> generated texts in data region |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x085072B8 | 0x5072B8 | 4 | 04d77a08 | .word 0x87AD704 (pointer to allocated data block) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x085072C8 | 0x5072C8 | 220 | 44c17a0866c17a0899c17a08bac17a08e3c17a080ec27a0839c27a0868c27a0890c27a08b9c27a08... | 55 x .word: red soul description string pointers (entries 484..538) -> generated texts in data region |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x08507430 | 0x507430 | 4 | c4d67a08 | .word 0x87AD6C4 (pointer to allocated data block) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0850744C | 0x50744C | 4 | 42d77a08 | .word 0x87AD742 (pointer to allocated data block) |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | 0x0827CD38 + 8*i | 0x27CD38 + 8*i | 32 x 4 | | song/SFX header pointer table (0x0827CD38, 8-byte entries): #221=0x83999BC #222=0x83999BC #400=0x827DCB0 #401=0x827DCB0 #402=0x827DCB0 #403=0x827DCB0 #404=0x827DCB0 #405=0x827DCB0 #406=0x827DCB0 #407=0x827E3A8 #408=0x848F5BC #409=0x827DCB0 #410=0x827DCB0 #411=0x827DCB0 #412=0x827E514 #413=0x827DCB0 #414=0x839936C #415=0x827DCB0 #416=0x827DCB0 #417=0x827DCB0 #418=0x827DCB0 #419=0x827DCB0 #420=0x827DCB0 #421=0x827DCB0 #422=0x839936C #423=0x827DCB0 #424=0x827DCB0 #425=0x827DCB0 #427=0x8399318 #428=0x827DCB0 #429=0x827DCB0 #430=0x827DCB0 |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | (87 ranges) | | 387776 | | the 87 s2 Shanoa blobs, verbatim (dumped to tools/re/out-qol-blobs/s2/) |
| startingStats.hp=999 | 0x08033DB8 | 0x33DB8 | 18 | 0548223100220c2a1ada835a8b520232f9e7 | ldr r0, [pc, #20]  @ =?; adds r1, #34  @ 0x22; movs r2, #0; cmp r2, #12  @ 0xC; bge 0x8033DF8; ldrh r3, [r0, r2]; strh r3, [r1, r2]; adds r2, #2; b 0x8033DBE |
| startingStats.hp=999 | 0x08033DD0 | 0x33DD0 | 4 | 40c07a08 | .word 0x87AC040 (pointer to allocated data block) |
| enableSuspendsWithoutSaving | 0x0804BD90 | 0x4BD90 | 2 | 0ae0 | b 0x804BDA8 |
| enableAutoEquipItems | 0x080443B8 | 0x443B8 | 4 | cff01afd | bl 0x8113DF0 (hook into allocated code) |
| enableAutoEquipItems | 0x0804446C | 0x4446C | 4 | cff0cbfc | bl 0x8113E06 (hook into allocated code) |
| enableBossKillGearReset | 0x0806E256 | 0x6E256 | 10 | a5f0e5fd000000000000 | bl 0x8113E24; movs r0, r0; movs r0, r0; movs r0, r0 |
| enableBossKillGearReset | 0x080D7078 | 0xD7078 | 4 | 3cf0ccfe | bl 0x8113E14 (hook into allocated code) |
| enableSaveHealOncePerArea | 0x0800021C | 0x21C | 4 | 13f11afe | bl 0x8113E54 (hook into allocated code) |
| enableSaveHealOncePerArea | 0x08051286 | 0x51286 | 2 | 0000 | movs r0, r0 |
| enableSaveHealOncePerArea | 0x0805498C | 0x5498C | 4 | bff048fa | bl 0x8113E20 (hook into allocated code) |
| enableAutoConsumeDuplicates | 0x0804432A | 0x4432A | 4 | cff061fd | bl 0x8113DF0 (hook into allocated code) |
| enableIngameTracker | 0x08008540 | 0x8540 | 4 | 0bf1aefc | bl 0x8113EA0 (hook into allocated code) |
| enableIngameTracker | 0x08010C96 | 0x10C96 | 4 | 03f1c9f8 | bl 0x8113E2C (hook into allocated code) |
| enableIngameTracker | 0x08041348 | 0x41348 | 4 | d2f052fd | bl 0x8113DF0 (hook into allocated code) |
| enableIngameTracker | 0x080F8EFE | 0xF8EFE | 13 | 426f73737e534d414748444c42 | text "Boss~SMAGHDLB" |
| enableIngameTracker | 0x081183D8 | 0x1183D8 | 4 | 630c2925 | lsrs r3, r4, #17; movs r5, #41  @ 0x29 |
| enableIngameTracker | 0x081183EE | 0x1183EE | 2 | ad35 | adds r5, #173  @ 0xAD |
| enableWeaponBox | 0x0804B48C | 0x4B48C | 4 | c8f0bafc | bl 0x8113E04 (hook into allocated code) |
| enableWeaponBox | 0x080F2C9A | 0xF2C9A | 12 | 576561706f6e20426f78060a | text "Weapon Box\x06\x0a" |
| enableWeaponBox | 0x080F3F02 | 0xF3F02 | 45 | 5265706c616365732063757272656e7420776561706f6e20067769746820612072616e646f6d206f... | text "Replaces current weapon \x06with a random one.\x06\x0a" |
| enableWeaponBox | 0x081C6A44 | 0x1C6A44 | 64 | 11111111717777777177773371773773717733777177777771777777717777771111111177777717... | 64 B 4bpp graphics (INFERRED: Weapon Box icon tiles) |
| enableWeaponBox | 0x081C6C44 | 0x1C6C44 | 64 | 71777737717777377177773771777777717777377177773771777777111111117377771773777717... | 64 B 4bpp graphics (INFERRED: Weapon Box icon tiles) |
| enableRevealBestiary | 0x0804D41C | 0x4D41C | 2 | 1143 | orrs r1, r2 |
| enableRevealBestiary | 0x0804D754 | 0x4D754 | 2 | 0143 | orrs r1, r0 |
| enableAllBosses | 0x0800F30E | 0xF30E | 4 | 04f16ffd | bl 0x8113DF0 (hook into allocated code) |
| enableAllBosses | 0x0800F3B2 | 0xF3B2 | 4 | 04f135fd | bl 0x8113E20 (hook into allocated code) |
| enableAllBosses | 0x085211E1 | 0x5211E1 | 7 | 04070037000200 | entity-record bytes 04 07 00 37 00 02 00 (INFERRED: the help text's "second candle is replaced by Skula") |
| enableDisableEquipping | 0x0804B020 | 0x4B020 | 8 | 02208046071c29e0 | movs r0, #2; mov r8, r0; movs r7, r0  @ adds #0; b 0x804B07C |
| enableDownToSave | 0x0805490E | 0x5490E | 2 | c020 | movs r0, #192  @ 0xC0 |
| enableDownToSave | 0x0805491A | 0x5491A | 4 | bff069fa | bl 0x8113DF0 (hook into allocated code) |
| enableDownToSave | 0x08054928 | 0x54928 | 4 | bff066fa | bl 0x8113DF8 (hook into allocated code) |
| enableDownToSave | 0x08054932 | 0x54932 | 2 | 1800 | movs r0, r3 |
| enableDownToSave | 0x08054988 | 0x54988 | 4 | bff03efa | bl 0x8113E08 (hook into allocated code) |
| enableSoftcore | 0x08007642 | 0x7642 | 4 | 0cf179fc | bl 0x8113F38 (hook into allocated code) |
| enableSoftcore | 0x0800EC34 | 0xEC34 | 14 | 05f144f900000000000000000000 | bl 0x8113EC0; movs r0, r0; movs r0, r0; movs r0, r0; movs r0, r0; movs r0, r0 |
| enableSoftcore | 0x080108BE | 0x108BE | 4 | 03f1c9fa | bl 0x8113E54 (hook into allocated code) |
| enableSoftcore | 0x08044532 | 0x44532 | 4 | cff031fd | bl 0x8113F98 (hook into allocated code) |
| enableSoftcore | 0x0804B29E | 0x4B29E | 4 | c8f0e7fe | bl 0x8114070 (hook into allocated code) |
| enableSoftcore | 0x0804B842 | 0x4B842 | 4 | c8f08ffb | bl 0x8113F64 (hook into allocated code) |
| enableSoftcore | 0x080685D0 | 0x685D0 | 4 | abf088fc | bl 0x8113EE4 (hook into allocated code) |
| enableHODQuicksave | 0x0804BE6C | 0x4BE6C | 4 | c7f0c0ff | bl 0x8113DF0 (hook into allocated code) |
| enableDoppelganger | 0x08000256 | 0x256 | 4 | 13f151fe | bl 0x8113EFC (hook into allocated code) |
| enableDoppelganger | 0x080008E0 | 0x8E0 | 4 | 13f1a8fb | bl 0x8114034 (hook into allocated code) |
| enableDoppelganger | 0x0804773E | 0x4773E | 4 | ccf035fc | bl 0x8113FAC (hook into allocated code) |
| enableDoppelganger | 0x08048F6E | 0x48F6E | 2 | f020 | movs r0, #240  @ 0xF0 |
| enableDoppelganger | 0x08048F86 | 0x48F86 | 4 | cbf029f8 | bl 0x8113FDC (hook into allocated code) |
| enableDoppelganger | 0x080494EC | 0x494EC | 4 | caf0b4fc | bl 0x8113E58 (hook into allocated code) |
| enableDoppelganger | 0x08049A88 | 0x49A88 | 4 | caf070fa | bl 0x8113F6C (hook into allocated code) |
| enableDoppelganger | 0x0805D01C | 0x5D01C | 4 | b6f09eff | bl 0x8113F5C (hook into allocated code) |
| enableDoppelganger | 0x080E5D6C | 0xE5D6C | 2 | 1f00 | movs r7, r3 |
| enableDoppelganger | 0x08266798 | 0x266798 | 2 | 1f00 | movs r7, r3 |
| enableDoppelganger | 0x085078C0 | 0x5078C0 | 4 | c0c17a08 | .word 0x87AC1C0 (pointer to allocated data block) |
| minaHeal=1 (one time heal) | 0x08051286 | 0x51286 | 2 | 0000 | movs r0, r0 |
| minaHeal=1 (one time heal) | 0x0806615C | 0x6615C | 4 | adf048fe | bl 0x8113DF0 (hook into allocated code) |
| minaHeal=2 (disabled) | 0x0800852E | 0x852E | 4 | 0bf15ffc | bl 0x8113DF0 (hook into allocated code) |
| minaHeal=2 (disabled) | 0x08051286 | 0x51286 | 2 | 0000 | movs r0, r0 |
| minaHeal=2 (disabled) | 0x0806615C | 0x6615C | 4 | adf052fe | bl 0x8113E04 (hook into allocated code) |
| hammerShop=1 (max 1 item) | 0x08051286 | 0x51286 | 2 | 0000 | movs r0, r0 |
| hammerShop=1 (max 1 item) | 0x080668F4 | 0x668F4 | 2 | 0000 | movs r0, r0 |
| hammerShop=1 (max 1 item) | 0x0806690A | 0x6690A | 2 | 0000 | movs r0, r0 |
| hammerShop=1 (max 1 item) | 0x0806715C | 0x6715C | 2 | 0120 | movs r0, #1 |
| hammerShop=1 (max 1 item) | 0x08067218 | 0x67218 | 1 | 01 |  |
| hammerShop=1 (max 1 item) | 0x08067506 | 0x67506 | 4 | acf073fc | bl 0x8113DF0 (hook into allocated code) |
| hammerShop=1 (max 1 item) | 0x08067586 | 0x67586 | 4 | acf041fc | bl 0x8113E0C (hook into allocated code) |
| hammerShop=2 (disabled) | 0x08008532 | 0x8532 | 4 | 0bf15dfc | bl 0x8113DF0 (hook into allocated code) |
| hammerShop=2 (disabled) | 0x08051286 | 0x51286 | 2 | 0000 | movs r0, r0 |
| hammerShop=2 (disabled) | 0x080668F4 | 0x668F4 | 2 | 0000 | movs r0, r0 |
| hammerShop=2 (disabled) | 0x0806690A | 0x6690A | 2 | 0000 | movs r0, r0 |
| hammerShop=2 (disabled) | 0x0806715C | 0x6715C | 2 | 0120 | movs r0, #1 |
| hammerShop=2 (disabled) | 0x08067218 | 0x67218 | 1 | 01 |  |
| hammerShop=2 (disabled) | 0x08067506 | 0x67506 | 4 | acf07dfc | bl 0x8113E04 (hook into allocated code) |
| hammerShop=2 (disabled) | 0x08067586 | 0x67586 | 4 | acf04bfc | bl 0x8113E20 (hook into allocated code) |
| enableAutoEquipItems + weapon ban Knife | 0x080443B8 | 0x443B8 | 4 | cff01afd | bl 0x8113DF0 (hook into allocated code) |
| enableAutoEquipItems + weapon ban Knife | 0x0804446C | 0x4446C | 4 | cff0cbfc | bl 0x8113E06 (hook into allocated code) |
| enableAutoEquipItems + weapon ban Knife | 0x080F2D22 | 0xF2D22 | 8 | 5b585d4b6e666506 | text "[X]Knfe\x06" |
| enableAutoEquipItems + armor ban Casual Clothes | 0x080443B8 | 0x443B8 | 4 | cff01afd | bl 0x8113DF0 (hook into allocated code) |
| enableAutoEquipItems + armor ban Casual Clothes | 0x0804446C | 0x4446C | 4 | cff0cbfc | bl 0x8113E06 (hook into allocated code) |
| enableAutoEquipItems + armor ban Casual Clothes | 0x080F30E6 | 0xF30E6 | 13 | 5b585d43617375616c436c7468 | text "[X]CasualClth" |
| soulBans red Bat | 0x080104E0 | 0x104E0 | 4 | 03f1a0fc | bl 0x8113E24 (hook into allocated code) |
| soulBans red Bat | 0x08049004 | 0x49004 | 4 | caf01eff | bl 0x8113E44 (hook into allocated code) |
| soulBans red Bat | 0x080F344A | 0xF344A | 6 | 5b585d427406 | text "[X]Bt\x06" |
| soulBans blue Flying Armor | 0x080104E0 | 0x104E0 | 4 | 03f1a0fc | bl 0x8113E24 (hook into allocated code) |
| soulBans blue Flying Armor | 0x08049004 | 0x49004 | 4 | caf01eff | bl 0x8113E44 (hook into allocated code) |
| soulBans blue Flying Armor | 0x080F37CA | 0xF37CA | 11 | 5b585d466c796e6741726d | text "[X]FlyngArm" |
| soulBans yellow Undine | 0x080104E0 | 0x104E0 | 4 | 03f1a0fc | bl 0x8113E24 (hook into allocated code) |
| soulBans yellow Undine | 0x08049004 | 0x49004 | 4 | caf01eff | bl 0x8113E44 (hook into allocated code) |
| soulBans yellow Undine | 0x080F3956 | 0xF3956 | 8 | 5b585d556e646e65 | text "[X]Undne" |

## 7. Allocated blocks

Every feature allocates one or more blocks with `#j` in call order (Section 5). Contents are templates whose only variable parts are `BL` offsets and 32-bit pointers to other allocated blocks / tables, plus three data-driven generators:

| generator | output |
|---|---|
| soul ban table (`soulBans`, data region) | `[offRed, offBlue, offYellow]` (offsets from the table start; written as `FF FF FF` first) followed by `[count, ids...]` for red, blue, yellow, ids in alphabetical name order. CopperSoul: `03 06 0D | 02 21 36 | 06 11 14 12 07 13 10 | 02 0A 07` |
| equipment ban table (`equipItemsOnPickup`, data region, only with bans) | `[nWeapons, weaponIds...]` immediately followed by `[nArmor, armorIds...]` (alphabetical order). IronSoul: `07 18 11 19 27 24 1A 39 | 00` |
| starting stats (`setStartingStat`) | 12 bytes, 6 x u16 LE: hp, mp, str, con, int, luck (u16 truncation of the UI values) |
| in-game tracker (3 data blocks) | `tools/re/out-qol-blobs/ingame-tracker-data-*.bin`: 8 boss masks; save-room table (32-byte per-area offset header + `[count, lo16(room address)...]`); 17 x `[u16, u8 mask]` |
| Shanoa (6 data blocks) | weapon MP table (59 x [attack MP, cancel MP; 255 = none]), red-soul cooldown table (56 x u16 frames), 25-byte blue-soul flag array (Alastor, Big Golem, Cagnazzo, Creaking Skull, Imp, Shadow Knight), 5 472 B of generated description strings (55 red-soul + 59 weapon texts with the MP/cooldown numbers filled in), 32-byte offset list, 184 B of 3 description strings |
| Doppelganger (2 data blocks) | 6 x 64 B tile strings (`tools/re/out-qol-blobs/doppelganger-gfx-*.bin`) + the help string `\x01\x00Change spirit's equipment.\x06\x12 /\x11  to switch soul set.\x06\x0a` (pointer stored at `0x085078C0`) |
| code-variant switches | `soulBans` emits different code if Doppelganger is on (`soulSetStructAddr = 0x0200032D`); `skullKeyToRandomWeapon` has 3 variants (no bans / bans / "all weapons banned or rom[0] >= 59"); `equipItemsOnPickup` writes `bl 0x0804B26C` or a placeholder later replaced by a BL to the ban check |

Allocation sizes per option (alone): see the "allocations" column of the diff map (Section 15); totals for the presets: CopperSoul 21 code blocks / 1 010 B + 4 data blocks / 166 B, IronSoul 24 / 1 100 B + 5 / 177 B, everything on 83 / 3 310 B + 13 / 6 563 B (VERIFIED).

## 8. Text encoding (AoS text format as written by the patcher)

There is no text encoder: strings are JS string literals written with `charCodeAt` (Latin-1). The control bytes are raw characters inside those literals (invisible in the beautified file; VERIFIED by printing the literals with escapes):

| byte(s) | use in the patcher | meaning (INFERRED from usage) |
|---|---|---|
| `01 00` | prefix of every string the patcher creates in free space; `#ti` uses it as the string-start marker of the name tables | string header |
| `06` | inside descriptions between lines; before the final `0A` | line break |
| `0A` | last byte of every string | end of string |
| `11`, `12` | `"\x12 /\x11  to switch soul set"` | button glyphs (INFERRED: L/R or SELECT icons) |
| `/` after a line break | `"Throws spears.\x06/ 50f cooldown"` | literal character |

In-place string edits (no `01 00` prefix, they overwrite text after an existing marker): `0x080F2C9A` `Weapon Box\x06\x0a` (Skull Key name), `0x080F3F02` `Replaces current weapon \x06with a random one.\x06\x0a` (its description), `0x080F502A` `0MP costs + no red soul cooldown\x06\x0a` (Shanoa), `0x080F8EFE` `Boss~SMAGHDLB` (tracker; one letter per tracked boss). New strings are referenced by overwriting string-pointer-table entries: `0x08507888` (banner), `0x085078C0` (Doppelganger help), `0x08507128..0x08507213` (59 weapon descriptions), `0x085072C8..0x085073A3` (55 red-soul descriptions), `0x085072B8`, `0x08507430`, `0x0850744C` (Shanoa texts). If the pointer table root is `0x08506B38` (Fuse docs) these are entries 852, 866, 380-438, 484-538, 480, 574, 581 (INFERRED).

Name tables used by the renamer (file offsets): weapons `0xF2D20`, armor/accessories `0xF30E4`, red souls `0xF3434`, blue `0xF37C8`, yellow `0xF3954` (constants in `soulBans`/`equipItemsOnPickup`, VERIFIED; their content is game data, not available here).

## 9. Soul / equipment ban encoding end to end

1. UI checkbox -> bit in `AA` / `x1` (Section 3.4) -> URL `ebans` / `sbans` via `Cl`.
2. `yh` (L11011-11040) walks the enum objects (alphabetical) and collects ids whose bit is set.
3. Equipment (only if `enableAutoEquipItems`): data table `[n, w...][m, a...]`, hook code compares the picked-up id with the list; names renamed with `#ti` (id-indexed).
4. Souls: data table with 3-byte offset header (Section 7); hooks at `0x080104E0` (INFERRED: room-entry unequip) and `0x08049004` (INFERRED: equip-menu filter); names renamed with `#ti` (id-1 indexed, max 17).
5. Weapon Box: if weapon bans exist the random-weapon routine rerolls ids found in the weapon ban table; if the ban count byte is >= 59 it compiles the "no reroll possible" variant.

## 10. Embedded data blobs

| data | where in the bundle | decoded file(s) |
|---|---|---|
| 87 Shanoa blobs `s2 = {gbaAddress: H("...")}` (387 776 bytes total; 34 x 8 192 B at `0x081604A8..` step 0x2004, 46 x 2 048 B at `0x081AA53C..` step 0x804, plus `0x081D00E4`, `0x081DB13C` (2 048 B), `0x08264E80` (2 428 B), `0x085C1858` (4 376 B), `0x085C3530` (976 B), `0x085C41E4` (988 B), `0x0864F7EC` (2 176 B)) | L9433-9521, written verbatim by `playAsShanoa` (`for (w in s2) seek(w), write(s2[w])`) | `docs/re/qol-blobs/s2/0xADDRESS.bin` + manifest (sha1, encoding `0`/`1`) |
| Shanoa palette | 16 RGB triples in `playAsShanoa` -> `#r2` -> `0x082097D8` | `shanoa-palette-0x082097D8.bin` |
| Shanoa weapon MP / red-soul cooldown tables | `h.weaponData`, `h.redSoulData` (L9522-9533) | `shanoa-weapon-mp-table.bin`, `shanoa-redsoul-cooldown-table.bin` |
| Doppelganger tiles | 6 string literals `K g1 M1 A1 z1 j1` (L10103-10108) | `doppelganger-gfx-*.bin` |
| Weapon Box icon | 2 x 64-byte string literals (L10013) | `weaponbox-gfx-0x081C6A44.bin`, `weaponbox-gfx-0x081C6C44.bin` |
| tracker tables | inline in `ingameTracker` (L9935-10000) | `ingame-tracker-data-0..2.bin` |
| enums, presets, flag order | L9309-9775, L13398, L13480-13533 | `enums.json` |

The s2 blobs start with `00 04 10 10` (8 KiB ones) / `00 04 10 04` (2 KiB ones) and are ~90 % zero bytes (INFERRED: headed raw 4bpp sprite-graphics chunks, the 4 bytes between two chunks are not written); the five irregular blobs were tested as GBA BIOS LZ77 streams at offsets 0, 1 and 4 and do not decode (VERIFIED negative) - their format is not identified; the oracle writes them verbatim, so this does not block byte-exact work.

## 11. Content-dependent vs constant writes

| feature | reads the input ROM? | what is read | effect | evidence |
|---|---|---|---|---|
| soul bans (`soulBans`) | **yes** | name tables `0xF3434`/`0xF37C8`/`0xF3954` (scan <= 61 440 B for `01 00`) | rewritten names depend on the original text and slot sizes; throws on ROMs without markers | L10742; diff map: upper-casing the synthetic names changes `0x080F344E+2` |
| auto-equip with equipment bans | **yes** | `0xF2D20` / `0xF30E4` | same | L10742 |
| Weapon Box | **yes** (1 byte) | `rom[weaponBansAddr & ~0x08000000]`: the patcher's own ban-count byte, or `rom[0]` when there are no weapon bans | `rom[0] >= 59` selects the short "no reroll" code variant (33 bytes differ at `code@0x08113E09`) | L10016; diff map rom[0] 58 vs 59 |
| everything else (all other features, presets without the two cases above) | no | - | identical output on two different random fills (VERIFIED: "content-dependent bytes: none" for every other row of the diff map) | diff map |

Implication for a reimplementation: the Weapon Box and the renamer must be emulated with the same quirks (stale vowel indices, slot-length truncation, `rom[0]` fallback).

**Gap G2 resolution (patch order, docs/re/combo-order.md):** with the patcher run on a Fuse output (order Fuse -> QoL), its two content reads touched **0** bytes written by Fuse in all 20 synthetic combination runs. The read observer of `tools/re/combo-oracle.js` wraps every feature method: the renamer scanned 780 B (weapons/armor) and 1,164 B (souls), and the Weapon Box read `rom[0]` or its own ban-count byte. So the QoL output bytes are identical in both orders, and only Fuse's output depends on the order. VERIFIED (synthetic; Fuse's in-place book-text rewrite, location unknown on the real ROM, was not exercised).

## 12. ROM expansion, header and checksum

None (VERIFIED). No resize (selftest), no write below `0x21C` in any configuration (diff map, all variants incl. "everything"), so the header checksum byte at `0xBD` is untouched and stays valid (header bytes are not modified).

## 13. The 0x080D7080 conflict with Fuse's CopperSoul preset

* Statement: Discord #iron-soul, dacoyaqi, 2025-06-02 (msg 1379163867984171081, `research/kemono/ironsoul_channel.txt` L5241): the original build had "a conflict at 080D7080 that i ended up just moving a few bytes up" (reply to fusecv, who had reviewed the QoL IPS for conflicts).
* Located (VERIFIED): `resetEquipmentOnBossKill` (L9874-9883) writes `this.seek(880760)` = **`0x080D7078`** a 4-byte `BL` (single-option run: `3C F0 CC FE` = `bl 0x08113E14`) into a 14-byte trampoline that calls the gear-reset routine (`bl` to the block reading the starting-gear table at `0x08014576` and calling `0x0804B26C` three times) and then performs `pop {r3,r4,r5}; mov r8,r3; bx r0` (it replaces a function epilogue, INFERRED). No other QoL write lies within 16 bytes of `0x080D7080`.
* Fuse side (docs/re/fuse-patches.md): `0x080D7080..0x080D7087` = `00 48 00 47 05 D0 70 08` (`ldr r0,[pc]; bx r0; .word 0x0870D005`), written only for `levelexp=BossLevels4/6`, i.e. presets CopperSoul2024 and CopperSoul2026.
* Result: QoL `0x080D7078..7B` and Fuse `0x080D7080..87` are 4 bytes apart; the QoL is active in both QoL presets (BossKillGearReset = true). Both patches hook the same boss-defeat code path, so a reimplementation that combines them must keep both hooks and their order of execution (INFERRED).

## 14. Interaction with Fuse ROM writes

Union of every QoL write (all variants of Section 15) intersected with the 970 Fuse `patchedRanges` and 26 `freeSpaceRegions` of `docs/re/fuse-rom-usage.json` (VERIFIED by `qol-diffmap.js`; Fuse data is itself synthetic-ROM-based, see its caveats): **no byte overlaps, no Fuse free region used**. Near misses (<= 16 bytes):

- QoL 0x0800021C+4 (enableSaveHealOncePerArea; preset CopperSoul; preset IronSoul; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 0 B from Fuse 0x08000220-0x08000227 "Teleport to start (L+Select)" [presets: AreaExtraFast, AreaSpicy, DoorAllBossesEasy, ExtraFastNormal, SpicyNormal]
- QoL 0x0805D01C+4 (enableDoppelganger; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 7 B from Fuse 0x0805D014-0x0805D014 "Starting soul randomize (2 bytes)" [presets: Area, AreaAllBosses, AreaBeginner, AreaExpert, AreaExtraFast, AreaRequireAllSouls, AreaSpicy, Beginner, CopperSoul2024, CopperSoul2026, DoorAllBosses, DoorAllBossesEasy, ExtraFastNormal, IronSoul, Normal, SGLive2020, SGLive2021, SGLive2022, SGLive2023_Backdash, SGLive2023_Element, SGLive2023_Magician, SGLive2024_Dracula, SGLive2024_StatsEnemies, SGLive2024_Thief, SGLive2025_PartialEnemy, SGLive2025_StatSpiral, SpicyNormal, Tournament2021, Tournament2022, Tournament2023]
- QoL 0x080685D0+4 (enableSoftcore; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 4 B from Fuse 0x080685C4-0x080685CB "Drop each drop slot once only" [presets: CopperSoul2024, CopperSoul2026, IronSoul]
- QoL 0x080685D0+4 (enableSoftcore; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 0 B from Fuse 0x080685D4-0x080685D5 "Drop each drop slot once only" [presets: CopperSoul2024, CopperSoul2026, IronSoul]
- QoL 0x080D7078+4 (enableBossKillGearReset; preset CopperSoul; preset IronSoul; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 4 B from Fuse 0x080D7080-0x080D7087 "Level exp curve / Lvl1 / BossLevels hooks (BossLevels hook at 0x080D7080 = the QoL conflict)" [presets: CopperSoul2024, CopperSoul2026]
- QoL 0x0827CD40+4 (muteBGM; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 8 B from Fuse 0x0827CD38-0x0827CD38 "MusicPitchRando: song table root 0x0827CD38; transposes MP2K song data in place (data-dependent)" [presets: -]
- QoL 0x0827CD48+4 (muteBGM; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 16 B from Fuse 0x0827CD38-0x0827CD38 "MusicPitchRando: song table root 0x0827CD38; transposes MP2K song data in place (data-dependent)" [presets: -]
- QoL 0x08507128+236 (character=SHANOA (UI select: also sets stats 280/50/10/0/11/9); EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 12 B from Fuse 0x08507110-0x0850711B "Dracula-soul book texts: string pointer table entries 374..376 of 0x08506B38; texts overwritten in place (data-dependent)" [presets: -]
- QoL 0x085211E1+7 (enableAllBosses; preset CopperSoul; preset IronSoul; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 6 B from Fuse 0x085211EE-0x085211EE "Item placement write-back: item-location entities (type +5 := 4, +6 item kind, +8 pickup flag 160..191, +10 item id)" [presets: Area, AreaAllBosses, AreaBeginner, AreaExpert, AreaExtraFast, AreaRequireAllSouls, AreaSpicy, Beginner, CopperSoul2024, CopperSoul2026, DoorAllBosses, DoorAllBossesEasy, ExtraFastNormal, IronSoul, Normal, SGLive2020, SGLive2021, SGLive2022, SGLive2023_Backdash, SGLive2023_Element, SGLive2023_Magician, SGLive2024_Dracula, SGLive2024_StatsEnemies, SGLive2024_Thief, SGLive2025_PartialEnemy, SGLive2025_StatSpiral, SpicyNormal, Tournament2021, Tournament2022, Tournament2023]
- QoL 0x085211E1+7 (enableAllBosses; preset CopperSoul; preset IronSoul; EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)) is 10 B from Fuse 0x085211F2-0x085211F3 "Item placement write-back: item-location entities (type +5 := 4, +6 item kind, +8 pickup flag 160..191, +10 item id)" [presets: Area, AreaAllBosses, AreaBeginner, AreaExpert, AreaExtraFast, AreaRequireAllSouls, AreaSpicy, Beginner, CopperSoul2024, CopperSoul2026, DoorAllBosses, DoorAllBossesEasy, ExtraFastNormal, IronSoul, Normal, SGLive2020, SGLive2021, SGLive2022, SGLive2023_Backdash, SGLive2023_Element, SGLive2023_Magician, SGLive2024_Dracula, SGLive2024_StatsEnemies, SGLive2024_Thief, SGLive2025_PartialEnemy, SGLive2025_StatSpiral, SpicyNormal, Tournament2021, Tournament2022, Tournament2023]

Notes: `0x080685D0` (QoL softcore) sits between the two Fuse "drop each slot once" writes (`0x080685C4..CB`, `0x080685D4..D5`) and the softcore code contains the literal `0x080685D5` (INFERRED: its Thumb return address) - the same function is patched by both (Fuse dropOnce is in CopperSoul2024/2026/IronSoul; the QoL help for softcore explicitly mentions that mode). `0x085211E1` (QoL entity edit) is the entity record immediately before the item location that Fuse randomizes at `0x085211E8`. If Fuse is used with a relink (`.o`/`.tar`) patch, vanilla data shifts (fuse-patches.md section 6.5) and every QoL fixed address would be wrong (INFERRED; the QoL has no relocation awareness).

**Gap G2 resolution: "no byte overlaps" is not "order-independent".** `tools/re/combo-oracle.js` runs both orders and diffs them (docs/re/combo-order.md). In order A (Fuse -> QoL) no byte is written by both tools. In order B (QoL -> Fuse) Fuse reads and changes QoL bytes in these cases:

* ChecksumDisplay hashes the whole ROM, so the `0x08701400` table always differs;
* weaponstat copies the `[X]` weapon names into `0x0870E000`+ (with auto-equip bans);
* MusicPitchRando follows the Mute BGM song pointers;
* PickupsEncode (`obfPickups`) XOR-encodes the All-bosses Skula entity `0x085211DC` (+6 kind, +10 id). The QoL spawn hook at `0x08113E20` compares that entity's raw ROM bytes with the Graham item `0x08520BAC`, which Fuse also encodes.

The standard pairings (Fuse CopperSoul2024/2026 + QoL CopperSoul, Fuse IronSoul + QoL IronSoul) differ only in the ChecksumDisplay table. VERIFIED (synthetic).

## 15. Per-option diff map

Generated by `node tools/re/qol-diffmap.js --md ...` on the synthetic ROM (8 MiB xorshift32 fill seed 1 + `[DEBUG-SYNTH]` name tables; fill B = seed 2 for the content-dependence column). "changed vs defaults" is the byte diff against the default-options output (merged across gaps <= 3); "fixed sites written" is exact (from the write trace, includes bytes rewritten with an equal value); `code@`/`data@` = inside an allocated block (addresses valid for that single-option run only).

<!-- generated by: node tools/re/qol-diffmap.js (merge gap 3) -->
Default-options output vs input: 0x08507888+4, data@0x087AC000+61 (banner string + its pointer; always written).

| option (alone) | methods called | changed vs defaults (merged gap 3) | changed bytes | fixed sites written (exact) | allocations (region, start, len) | content-dependent bytes (fill A vs B) |
|---|---|---|---|---|---|---|
| muteBGM | muteBGM | 0x0827CD40+4 x36 (step 0x8) | 143 | 0x0827CD40+4 x36 (step 0x8) | - | none |
| character=SHANOA (UI select: also sets stats 280/50/10/0/11/9) | playAsShanoa, setStartingStat | 0x0801955A+4 0x08019580+4 0x080197F0+4 0x0801997C+4 0x0801BEB8+2 0x0801BEE2+4 0x0801C57C+4 0x08021834+4 0x08021BE2+26 0x08021C0E+4 0x0802DE82+4 0x0802DF4C+4 0x08032304+2 0x08033DB8+18 0x08033DD0+4 0x08043BEC+4 0x0806BABA+4 0x080F502A+34 code@0x08113DF0+688 0x081604A8+8192 x21 (step 0x2004) 0x0818E504+8192 x13 (step 0x2004) 0x081AA53C+2048 x46 (step 0x804) 0x081D00E5+2047 0x081DB13C+2048 0x082097D8+32 0x08264E80+2428 0x0827D420+4 0x0827D428+4 0x0827D9B8+4 x26 (step 0x8) 0x0827DA90+4 x4 (step 0x8) 0x08507128+236 0x085072B8+4 0x085072C8+220 0x08507430+4 0x0850744C+4 0x085C1858+4376 0x085C3530+976 0x085C41E4+988 0x0864F7EC+2176 data@0x087AC040+5960 | 393545 | 0x0801955A+4 0x08019580+4 0x080197F0+4 0x0801997C+4 0x0801BEB8+2 0x0801BEE2+4 0x0801C57C+4 0x08021834+4 0x08021BE2+26 0x08021C0E+4 0x0802DE82+4 0x0802DF4C+4 0x08032304+2 0x08033DB8+18 0x08033DD0+4 0x08043BEC+4 0x0806BABA+4 0x080F502A+34 0x081604A8+8192 x21 (step 0x2004) 0x0818E504+8192 x13 (step 0x2004) 0x081AA53C+2048 x46 (step 0x804) 0x081D00E4+2048 0x081DB13C+2048 0x082097D8+32 0x08264E80+2428 0x0827D420+4 0x0827D428+4 0x0827D9B8+4 x26 (step 0x8) 0x0827DA90+4 x4 (step 0x8) 0x08507128+236 0x085072B8+4 0x085072C8+220 0x08507430+4 0x0850744C+4 0x085C1858+4376 0x085C3530+976 0x085C41E4+988 0x0864F7EC+2176 | data@0x87AC040+230 data@0x87AC128+25 data@0x87AC144+5472 code@0x8113DF0+36 code@0x8113E14+38 code@0x8113E3C+10 code@0x8113E48+28 code@0x8113E64+16 code@0x8113E74+36 data@0x87AD6A4+32 code@0x8113E98+68 code@0x8113EDC+16 code@0x8113EEC+14 code@0x8113EFC+32 code@0x8113F1C+14 code@0x8113F2C+8 code@0x8113F34+16 code@0x8113F44+16 code@0x8113F54+32 code@0x8113F74+30 code@0x8113F94+14 code@0x8113FA4+18 code@0x8113FB8+14 code@0x8113FC8+22 code@0x8113FE0+70 code@0x8114028+38 code@0x8114050+50 code@0x8114084+28 data@0x87AD6C4+184 data@0x87AD77C+12 | none |
| startingStats.hp=999 | setStartingStat | 0x08033DB8+18 0x08033DD0+4 data@0x087AC040+12 | 34 | 0x08033DB8+18 0x08033DD0+4 | data@0x87AC040+12 | none |
| enableSuspendsWithoutSaving | noSaveRequirementSuspend | 0x0804BD90+1 | 1 | 0x0804BD90+2 | - | none |
| enableAutoEquipItems | equipItemsOnPickup | 0x080443B8+4 0x0804446C+4 code@0x08113DF0+36 | 44 | 0x080443B8+4 0x0804446C+4 | code@0x8113DF0+36 | none |
| enableBossKillGearReset | resetEquipmentOnBossKill | 0x0806E256+10 0x080D7078+4 code@0x08113DF0+86 | 98 | 0x0806E256+10 0x080D7078+4 | code@0x8113DF0+36 code@0x8113E14+14 code@0x8113E24+34 | none |
| enableSaveHealOncePerArea | saveHealOncePerArea | 0x0800021C+4 0x08051286+2 0x0805498C+4 code@0x08113DF0+160 | 168 | 0x0800021C+4 0x08051286+2 0x0805498C+4 | code@0x8113DF0+48 code@0x8113E20+38 code@0x8113E48+12 code@0x8113E54+60 | none |
| enableAutoConsumeDuplicates | autoConsumeDuplicatePickups | 0x0804432A+4 code@0x08113DF0+68 | 72 | 0x0804432A+4 | code@0x8113DF0+68 | none |
| enableIngameTracker | ingameTracker | 0x08008540+4 0x08010C96+4 0x08041348+4 0x080F8EFE+13 code@0x08113DF0+246 0x081183D8+4 0x081183EE+2 data@0x087AC040+151 | 425 | 0x08008540+4 0x08010C96+4 0x08041348+4 0x080F8EFE+13 0x081183D8+4 0x081183EE+2 | data@0x87AC040+16 code@0x8113DF0+60 data@0x87AC050+83 code@0x8113E2C+64 code@0x8113E6C+52 data@0x87AC0A4+51 code@0x8113EA0+70 | none |
| enableWeaponBox | skullKeyToRandomWeapon | 0x0804B48C+4 0x080F2C9A+12 0x080F3F02+45 code@0x08113DF0+58 0x081C6A44+64 0x081C6C44+64 | 246 | 0x0804B48C+4 0x080F2C9A+12 0x080F3F02+45 0x081C6A44+64 0x081C6C44+64 | code@0x8113DF0+20 code@0x8113E04+38 | code@0x08113E09+33 |
| enableRevealBestiary | completeBestiary | 0x0804D41C+2 0x0804D754+2 | 4 | 0x0804D41C+2 0x0804D754+2 | - | none |
| enableAllBosses | requireKillingAllPreGrahamBosses | 0x0800F30E+4 0x0800F3B2+4 code@0x08113DF0+110 0x085211E1+7 | 123 | 0x0800F30E+4 0x0800F3B2+4 0x085211E1+7 | code@0x8113DF0+46 code@0x8113E20+62 | none |
| enableDisableEquipping | disableEquipping | 0x0804B020+8 | 8 | 0x0804B020+8 | - | none |
| enableDownToSave | pressDownToSave | 0x0805490E+2 0x0805491A+4 0x08054928+4 0x08054932+2 0x08054988+4 code@0x08113DF0+42 | 58 | 0x0805490E+2 0x0805491A+4 0x08054928+4 0x08054932+2 0x08054988+4 | code@0x8113DF0+8 code@0x8113DF8+16 code@0x8113E08+18 | none |
| enableSoftcore | softcoreMode | 0x08007642+4 0x0800EC34+14 0x080108BE+4 0x08044532+4 0x0804B29E+4 0x0804B842+4 0x080685D0+4 code@0x08113DF0+694 | 723 | 0x08007642+4 0x0800EC34+14 0x080108BE+4 0x08044532+4 0x0804B29E+4 0x0804B842+4 0x080685D0+4 | code@0x8113DF0+24 code@0x8113E08+20 code@0x8113E1C+26 code@0x8113E38+26 code@0x8113E54+108 code@0x8113EC0+34 code@0x8113EE4+84 code@0x8113F38+44 code@0x8113F64+52 code@0x8113F98+76 code@0x8113FE4+42 code@0x8114010+32 code@0x8114030+64 code@0x8114070+54 | none |
| enableHODQuicksave | harmonyOfDissonanceQuicksave | 0x0804BE6C+4 code@0x08113DF0+106 | 110 | 0x0804BE6C+4 | code@0x8113DF0+106 | none |
| enableDoppelganger | dawnOfSorrowDoppelganger | 0x08000256+4 0x080008E0+4 0x0804773E+4 0x08048F6E+2 0x08048F86+4 0x080494EC+4 0x08049A88+4 0x0805D01C+4 0x080E5D6C+2 code@0x08113DF0+624 0x08266798+2 0x085078C0+4 data@0x087AC040+440 | 1083 | 0x08000256+4 0x080008E0+4 0x0804773E+4 0x08048F6E+2 0x08048F86+4 0x080494EC+4 0x08049A88+4 0x0805D01C+4 0x080E5D6C+2 0x08266798+2 0x085078C0+4 | data@0x87AC040+384 data@0x87AC1C0+56 code@0x8113DF0+20 code@0x8113E04+82 code@0x8113E58+80 code@0x8113EA8+84 code@0x8113EFC+28 code@0x8113F18+20 code@0x8113F2C+48 code@0x8113F5C+14 code@0x8113F6C+14 code@0x8113F7C+48 code@0x8113FAC+24 code@0x8113FC4+22 code@0x8113FDC+52 code@0x8114010+34 code@0x8114034+44 | none |
| minaHeal=1 (one time heal) | oneMinaHeal | 0x08051286+2 0x0806615D+3 code@0x08113DF0+36 | 41 | 0x08051286+2 0x0806615C+4 | code@0x8113DF0+36 | none |
| minaHeal=2 (disabled) | disableMinaHeal, oneMinaHeal | 0x0800852E+4 0x08051286+2 0x0806615D+3 code@0x08113DF0+56 | 65 | 0x0800852E+4 0x08051286+2 0x0806615C+4 | code@0x8113DF0+20 code@0x8113E04+36 | none |
| hammerShop=1 (max 1 item) | hammerShopMax1Item | 0x08051286+2 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 code@0x08113DF0+52 | 68 | 0x08051286+2 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 | code@0x8113DF0+28 code@0x8113E0C+24 | none |
| hammerShop=2 (disabled) | disableHammerShop, hammerShopMax1Item | 0x08008532+4 0x08051286+2 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 code@0x08113DF0+72 | 93 | 0x08008532+4 0x08051286+2 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 | code@0x8113DF0+20 code@0x8113E04+28 code@0x8113E20+24 | none |
| equipmentBans weapon Knife, auto-equip OFF | - | (none) | 0 | - | - | none |
| enableAutoEquipItems + weapon ban Knife | equipItemsOnPickup | 0x080443B8+4 0x0804446C+4 0x080F2D22+8 code@0x08113DF0+86 data@0x087AC040+3 | 105 | 0x080443B8+4 0x0804446C+4 0x080F2D22+8 | code@0x8113DF0+36 data@0x87AC040+3 code@0x8113E14+50 | none |
| enableAutoEquipItems + armor ban Casual Clothes | equipItemsOnPickup | 0x080443B8+4 0x0804446C+4 0x080F30E6+13 code@0x08113DF0+86 data@0x087AC040+3 | 108 | 0x080443B8+4 0x0804446C+4 0x080F30E6+4 0x080F30EB+3 0x080F30EF+4 | code@0x8113DF0+36 data@0x87AC040+3 code@0x8113E14+50 | none |
| soulBans red Bat | soulBans | 0x080104E0+4 0x08049004+4 0x080F344A+6 code@0x08113DF0+224 data@0x087AC040+7 | 243 | 0x080104E0+4 0x08049004+4 0x080F344A+6 | data@0x87AC040+7 code@0x8113DF0+52 code@0x8113E24+30 code@0x8113E44+140 | none |
| soulBans blue Flying Armor | soulBans | 0x080104E0+4 0x08049004+4 0x080F37CA+11 code@0x08113DF0+224 data@0x087AC040+7 | 248 | 0x080104E0+4 0x08049004+4 0x080F37CA+11 | data@0x87AC040+7 code@0x8113DF0+52 code@0x8113E24+30 code@0x8113E44+140 | none |
| soulBans yellow Undine | soulBans | 0x080104E0+4 0x08049004+4 0x080F3956+8 code@0x08113DF0+224 data@0x087AC040+7 | 244 | 0x080104E0+4 0x08049004+4 0x080F3956+4 0x080F395B+3 | data@0x87AC040+7 code@0x8113DF0+52 code@0x8113E24+30 code@0x8113E44+140 | none |
| preset CopperSoul | noSaveRequirementSuspend, equipItemsOnPickup, soulBans, disableEquipping, resetEquipmentOnBossKill, saveHealOncePerArea, autoConsumeDuplicatePickups, ingameTracker, requireKillingAllPreGrahamBosses, oneMinaHeal, hammerShopMax1Item | 0x0800021C+4 0x08008540+4 0x0800F30E+4 0x0800F3B2+4 0x080104E0+4 0x08010C96+4 0x08041348+4 0x0804432A+4 0x080443B8+4 0x0804446C+4 0x08049004+4 0x0804B020+8 0x0804BD90+1 0x08051286+2 0x0805498C+4 0x0806615C+4 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 0x0806E256+10 0x080D7078+4 0x080F35D8+8 0x080F3704+14 0x080F381C+14 0x080F38A8+8 0x080F38B6+46 0x080F39AA+7 0x080F39D4+8 0x080F8EFE+13 code@0x08113DF0+1024 0x081183D8+4 0x081183EE+2 0x085211E1+7 data@0x087AC040+167 | 1387 | 0x0800021C+4 0x08008540+4 0x0800F30E+4 0x0800F3B2+4 0x080104E0+4 0x08010C96+4 0x08041348+4 0x0804432A+4 0x080443B8+4 0x0804446C+4 0x08049004+4 0x0804B020+8 0x0804BD90+2 0x08051286+2 0x0805498C+4 0x0806615C+4 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 0x0806E256+10 0x080D7078+4 0x080F35D8+8 0x080F3704+14 0x080F381C+14 0x080F38A8+8 0x080F38B6+12 0x080F38C4+8 0x080F38CE+12 0x080F38DC+8 0x080F39AA+7 0x080F39D4+8 0x080F8EFE+13 0x081183D8+4 0x081183EE+2 0x085211E1+7 | code@0x8113DF0+36 data@0x87AC040+16 code@0x8113E14+52 code@0x8113E48+30 code@0x8113E68+140 code@0x8113EF4+36 code@0x8113F18+14 code@0x8113F28+34 code@0x8113F4C+48 code@0x8113F7C+38 code@0x8113FA4+12 code@0x8113FB0+60 code@0x8113FEC+68 data@0x87AC050+16 code@0x8114030+60 data@0x87AC060+83 code@0x811406C+64 code@0x81140AC+52 data@0x87AC0B4+51 code@0x81140E0+70 code@0x8114128+46 code@0x8114158+62 code@0x8114198+36 code@0x81141BC+28 code@0x81141D8+24 | none |
| preset IronSoul | noSaveRequirementSuspend, equipItemsOnPickup, soulBans, disableEquipping, resetEquipmentOnBossKill, saveHealOncePerArea, autoConsumeDuplicatePickups, ingameTracker, requireKillingAllPreGrahamBosses, disableMinaHeal, oneMinaHeal, disableHammerShop, hammerShopMax1Item | 0x0800021C+4 0x0800852E+8 0x08008540+4 0x0800F30E+4 0x0800F3B2+4 0x080104E0+4 0x08010C96+4 0x08041348+4 0x0804432A+4 0x080443B8+4 0x0804446C+4 0x08049004+4 0x0804B020+8 0x0804BD90+1 0x08051286+2 0x0805498C+4 0x0806615C+4 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 0x0806E256+10 0x080D7078+4 0x080F2E0A+10 0x080F2E64+44 0x080F2F04+12 0x080F2F2E+10 0x080F3018+11 0x080F35C0+32 0x080F3704+14 0x080F381C+14 0x080F38A8+8 0x080F38B6+46 0x080F39AA+7 0x080F39D4+8 0x080F8EFE+13 code@0x08113DF0+1116 0x081183D8+4 0x081183EE+2 0x085211E1+7 data@0x087AC040+183 | 1604 | 0x0800021C+4 0x0800852E+8 0x08008540+4 0x0800F30E+4 0x0800F3B2+4 0x080104E0+4 0x08010C96+4 0x08041348+4 0x0804432A+4 0x080443B8+4 0x0804446C+4 0x08049004+4 0x0804B020+8 0x0804BD90+2 0x08051286+2 0x0805498C+4 0x0806615C+4 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 0x0806E256+10 0x080D7078+4 0x080F2E0A+10 0x080F2E64+10 0x080F2E70+16 0x080F2E82+14 0x080F2F04+12 0x080F2F2E+10 0x080F3018+11 0x080F35C0+12 0x080F35CE+8 0x080F35D8+8 0x080F3704+14 0x080F381C+14 0x080F38A8+8 0x080F38B6+12 0x080F38C4+8 0x080F38CE+12 0x080F38DC+8 0x080F39AA+7 0x080F39D4+8 0x080F8EFE+13 0x081183D8+4 0x081183EE+2 0x085211E1+7 | code@0x8113DF0+36 data@0x87AC040+9 code@0x8113E14+50 data@0x87AC04C+18 code@0x8113E48+52 code@0x8113E7C+30 code@0x8113E9C+140 code@0x8113F28+36 code@0x8113F4C+14 code@0x8113F5C+34 code@0x8113F80+48 code@0x8113FB0+38 code@0x8113FD8+12 code@0x8113FE4+60 code@0x8114020+68 data@0x87AC060+16 code@0x8114064+60 data@0x87AC070+83 code@0x81140A0+64 code@0x81140E0+52 data@0x87AC0C4+51 code@0x8114114+70 code@0x811415C+46 code@0x811418C+62 code@0x81141CC+20 code@0x81141E0+36 code@0x8114204+20 code@0x8114218+28 code@0x8114234+24 | none |
| EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans) | muteBGM, playAsShanoa, setStartingStat, noSaveRequirementSuspend, dawnOfSorrowDoppelganger, equipItemsOnPickup, soulBans, disableEquipping, resetEquipmentOnBossKill, saveHealOncePerArea, autoConsumeDuplicatePickups, ingameTracker, skullKeyToRandomWeapon, completeBestiary, requireKillingAllPreGrahamBosses, disableMinaHeal, oneMinaHeal, disableHammerShop, hammerShopMax1Item, pressDownToSave, softcoreMode, harmonyOfDissonanceQuicksave | 0x0800021C+4 0x08000256+4 0x080008E0+4 0x08007642+4 0x0800852E+8 0x08008540+4 0x0800EC34+14 0x0800F30E+4 0x0800F3B2+4 0x080104E0+4 0x080108BE+4 0x08010C96+4 0x0801955A+4 0x08019580+4 0x080197F0+4 0x0801997C+4 0x0801BEB8+2 0x0801BEE2+4 0x0801C57C+4 0x08021834+4 0x08021BE2+26 0x08021C0E+4 0x0802DE82+4 0x0802DF4C+4 0x08032304+2 0x08033DB8+18 0x08033DD0+4 0x08041348+4 0x08043BEC+4 0x0804432A+4 0x080443B8+4 0x0804446C+4 0x08044532+4 0x0804773E+4 0x08048F6E+2 0x08048F86+4 0x08049004+4 0x080494EC+4 0x08049A88+4 0x0804B020+8 0x0804B29E+4 0x0804B48C+4 0x0804B842+4 0x0804BD90+1 0x0804BE6C+4 0x0804D41C+2 0x0804D754+2 0x08051286+2 0x0805490E+2 0x0805491A+4 0x08054928+4 0x08054932+2 0x08054988+8 0x0805D01C+4 0x0806615C+4 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 0x080685D0+4 0x0806BABA+4 0x0806E256+10 0x080D7078+4 0x080E5D6C+2 0x080F2C9A+12 0x080F2E70+32 0x080F302A+12 0x080F33A2+8 0x080F35D8+8 0x080F3704+14 0x080F38A8+8 0x080F38B6+12 0x080F39AA+7 0x080F39D4+8 0x080F3F02+45 0x080F502A+34 0x080F8EFE+13 code@0x08113DF0+3374 0x081183D8+4 0x081183EE+2 0x081604A8+8192 x21 (step 0x2004) 0x0818E504+8192 x13 (step 0x2004) 0x081AA53C+2048 x46 (step 0x804) 0x081C6A44+64 0x081C6C44+64 0x081D00E5+2047 0x081DB13C+2048 0x082097D8+32 0x08264E80+2428 0x08266798+2 0x0827CD40+4 x36 (step 0x8) 0x0827D420+4 0x0827D428+4 0x0827D9B8+4 x26 (step 0x8) 0x0827DA90+4 x4 (step 0x8) 0 ... (truncated at 1400 of 1576 chars; complete lists via --json, all bytes in docs/re/qol-writes.json) | 397453 | 0x0800021C+4 0x08000256+4 0x080008E0+4 0x08007642+4 0x0800852E+8 0x08008540+4 0x0800EC34+14 0x0800F30E+4 0x0800F3B2+4 0x080104E0+4 0x080108BE+4 0x08010C96+4 0x0801955A+4 0x08019580+4 0x080197F0+4 0x0801997C+4 0x0801BEB8+2 0x0801BEE2+4 0x0801C57C+4 0x08021834+4 0x08021BE2+26 0x08021C0E+4 0x0802DE82+4 0x0802DF4C+4 0x08032304+2 0x08033DB8+18 0x08033DD0+4 0x08041348+4 0x08043BEC+4 0x0804432A+4 0x080443B8+4 0x0804446C+4 0x08044532+4 0x0804773E+4 0x08048F6E+2 0x08048F86+4 0x08049004+4 0x080494EC+4 0x08049A88+4 0x0804B020+8 0x0804B29E+4 0x0804B48C+4 0x0804B842+4 0x0804BD90+2 0x0804BE6C+4 0x0804D41C+2 0x0804D754+2 0x08051286+2 0x0805490E+2 0x0805491A+4 0x08054928+4 0x08054932+2 0x08054988+8 0x0805D01C+4 0x0806615C+4 0x080668F4+2 0x0806690A+2 0x0806715C+2 0x08067218+1 0x08067506+4 0x08067586+4 0x080685D0+4 0x0806BABA+4 0x0806E256+10 0x080D7078+4 0x080E5D6C+2 0x080F2C9A+12 0x080F2E70+16 0x080F2E82+14 0x080F302A+4 0x080F302F+7 0x080F33A2+8 0x080F35D8+8 0x080F3704+14 0x080F38A8+8 0x080F38B6+12 0x080F39AA+7 0x080F39D4+8 0x080F3F02+45 0x080F502A+34 0x080F8EFE+13 0x081183D8+4 0x081183EE+2 0x081604A8+8192 x21 (step 0x2004) 0x0818E504+8192 x13 (step 0x2004) 0x081AA53C+2048 x46 (step 0x804) 0x081C6A44+64 0x081C6C44+64 0x081D00E4+2048 0x081DB13C+2048 0x082097D8+32 0x08264E80+2428 0x08266798+2 0x0827CD40+4 x36 (step 0x8) 0x0827D420+4 0x0827D428+4 0x0827D9B8+4 x26 (step 0x8) 0x0827DA90+4 x4 (step 0 ... (truncated at 1400 of 1560 chars; complete lists via --json, all bytes in docs/re/qol-writes.json) | data@0x87AC040+230 data@0x87AC128+25 data@0x87AC144+5472 code@0x8113DF0+36 code@0x8113E14+38 code@0x8113E3C+10 code@0x8113E48+28 code@0x8113E64+16 code@0x8113E74+36 data@0x87AD6A4+32 code@0x8113E98+68 code@0x8113EDC+16 code@0x8113EEC+14 code@0x8113EFC+32 code@0x8113F1C+14 code@0x8113F2C+8 code@0x8113F34+16 code@0x8113F44+16 code@0x8113F54+32 code@0x8113F74+30 code@0x8113F94+14 code@0x8113FA4+18 code@0x8113FB8+14 code@0x8113FC8+22 code@0x8113FE0+70 code@0x8114028+38 code@0x8114050+50 code@0x8114084+28 data@0x87AD6C4+184 data@0x87AD77C+12 data@0x87AD788+384 data@0x87AD908+56 code@0x81140A0+20 code@0x81140B4+82 code@0x8114108+80 code@0x8114158+84 code@0x81141AC+28 code@0x81141C8+20 code@0x81141DC+48 code@0x811420C+14 code@0x811421C+14 code@0x811422C+48 code@0x811425C+24 code@0x8114274+22 code@0x811428C+52 code@0x81142C0+34 code@0x81142E4+44 code@0x8114310+36 data@0x87AD940+6 code@0x8114334+50 data@0x87AD948+12 code@0x8114368+52 code@0x811439C+42 code@0x81143C8+140 code@0x8114454+36 code@0x8114478+14 code@0x8114488+34 code@0x81144AC+48 code@0x81144DC+38 code@0x8114504+12 code@0x8114510+60 code@0x811454C+68 data@0x87AD954+16 code@0x8114590+60 data@0x87AD964+83 code@0x81145CC+64 code@0x811460C+52 data@0x87AD9B8+51 code@0x8114640+70 code@0x8114688+48 code@0x81146B8+38 code@0x81146E0+46 code@0x8114710+62 code@0x8114750+20 code@0x8114764+36 code@0x8114788+20 code@0x811479C+28 code@0x811 ... (truncated at 1400 of 1732 chars; complete lists via --json, all bytes in docs/re/qol-writes.json) | none |

BL hooks into allocated code (fixed site -> target), per option:

- character=SHANOA (UI select: also sets stats 280/50/10/0/11/9): 0x0801955A -> 0x8114028, 0x08019580 -> 0x8113F94, 0x080197F0 -> 0x8114050, 0x0801997C -> 0x8113E3C, 0x0801BEE2 -> 0x8113E48, 0x0801C57C -> 0x8113FE0, 0x08021834 -> 0x8113F1C, 0x08021BF0 -> 0x8113EDC, 0x08021BF6 -> 0x8113EFC, 0x08021C0E -> 0x8113E98, 0x0802DE82 -> 0x8113FA4, 0x0802DF4C -> 0x8113FB8, 0x08043BEC -> 0x8114084, 0x0806BABA -> 0x8113F54
- enableAutoEquipItems: 0x080443B8 -> 0x8113DF0, 0x0804446C -> 0x8113E06
- enableBossKillGearReset: 0x0806E256 -> 0x8113E24, 0x080D7078 -> 0x8113E14
- enableSaveHealOncePerArea: 0x0800021C -> 0x8113E54, 0x0805498C -> 0x8113E20
- enableAutoConsumeDuplicates: 0x0804432A -> 0x8113DF0
- enableIngameTracker: 0x08008540 -> 0x8113EA0, 0x08010C96 -> 0x8113E2C, 0x08041348 -> 0x8113DF0
- enableWeaponBox: 0x0804B48C -> 0x8113E04
- enableAllBosses: 0x0800F30E -> 0x8113DF0, 0x0800F3B2 -> 0x8113E20
- enableDownToSave: 0x0805491A -> 0x8113DF0, 0x08054928 -> 0x8113DF8, 0x08054988 -> 0x8113E08
- enableSoftcore: 0x08007642 -> 0x8113F38, 0x0800EC34 -> 0x8113EC0, 0x080108BE -> 0x8113E54, 0x08044532 -> 0x8113F98, 0x0804B29E -> 0x8114070, 0x0804B842 -> 0x8113F64, 0x080685D0 -> 0x8113EE4
- enableHODQuicksave: 0x0804BE6C -> 0x8113DF0
- enableDoppelganger: 0x08000256 -> 0x8113EFC, 0x080008E0 -> 0x8114034, 0x0804773E -> 0x8113FAC, 0x08048F86 -> 0x8113FDC, 0x080494EC -> 0x8113E58, 0x08049A88 -> 0x8113F6C, 0x0805D01C -> 0x8113F5C
- minaHeal=1 (one time heal): 0x0806615C -> 0x8113DF0
- minaHeal=2 (disabled): 0x0800852E -> 0x8113DF0, 0x0806615C -> 0x8113E04
- hammerShop=1 (max 1 item): 0x08067506 -> 0x8113DF0, 0x08067586 -> 0x8113E0C
- hammerShop=2 (disabled): 0x08008532 -> 0x8113DF0, 0x08067506 -> 0x8113E04, 0x08067586 -> 0x8113E20
- enableAutoEquipItems + weapon ban Knife: 0x080443B8 -> 0x8113DF0, 0x0804446C -> 0x8113E06
- enableAutoEquipItems + armor ban Casual Clothes: 0x080443B8 -> 0x8113DF0, 0x0804446C -> 0x8113E06
- soulBans red Bat: 0x080104E0 -> 0x8113E24, 0x08049004 -> 0x8113E44
- soulBans blue Flying Armor: 0x080104E0 -> 0x8113E24, 0x08049004 -> 0x8113E44
- soulBans yellow Undine: 0x080104E0 -> 0x8113E24, 0x08049004 -> 0x8113E44
- preset CopperSoul: 0x0800021C -> 0x8113FB0, 0x08008540 -> 0x81140E0, 0x0800F30E -> 0x8114128, 0x0800F3B2 -> 0x8114158, 0x080104E0 -> 0x8113E48, 0x08010C96 -> 0x811406C, 0x08041348 -> 0x8114030, 0x0804432A -> 0x8113FEC, 0x080443B8 -> 0x8113DF0, 0x0804446C -> 0x8113E06, 0x08049004 -> 0x8113E68, 0x0805498C -> 0x8113F7C, 0x0806615C -> 0x8114198, 0x08067506 -> 0x81141BC, 0x08067586 -> 0x81141D8, 0x0806E256 -> 0x8113F28, 0x080D7078 -> 0x8113F18
- preset IronSoul: 0x0800021C -> 0x8113FE4, 0x0800852E -> 0x81141CC, 0x08008532 -> 0x8114204, 0x08008540 -> 0x8114114, 0x0800F30E -> 0x811415C, 0x0800F3B2 -> 0x811418C, 0x080104E0 -> 0x8113E7C, 0x08010C96 -> 0x81140A0, 0x08041348 -> 0x8114064, 0x0804432A -> 0x8114020, 0x080443B8 -> 0x8113DF0, 0x0804446C -> 0x8113E06, 0x08049004 -> 0x8113E9C, 0x0805498C -> 0x8113FB0, 0x0806615C -> 0x81141E0, 0x08067506 -> 0x8114218, 0x08067586 -> 0x8114234, 0x0806E256 -> 0x8113F5C, 0x080D7078 -> 0x8113F4C
- EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans): 0x0800021C -> 0x8114510, 0x08000256 -> 0x81141AC, 0x080008E0 -> 0x81142E4, 0x08007642 -> 0x8114944, 0x0800852E -> 0x8114750, 0x08008532 -> 0x8114788, 0x08008540 -> 0x8114640, 0x0800EC34 -> 0x81148CC, 0x0800F30E -> 0x81146E0, 0x0800F3B2 -> 0x8114710, 0x080104E0 -> 0x811439C, 0x080108BE -> 0x8114860, 0x08010C96 -> 0x81145CC, 0x0801955A -> 0x8114028, 0x08019580 -> 0x8113F94, 0x080197F0 -> 0x8114050, 0x0801997C -> 0x8113E3C, 0x0801BEE2 -> 0x8113E48, 0x0801C57C -> 0x8113FE0, 0x08021834 -> 0x8113F1C, 0x08021BF0 -> 0x8113EDC, 0x08021BF6 -> 0x8113EFC, 0x08021C0E -> 0x8113E98, 0x0802DE82 -> 0x8113FA4, 0x0802DF4C -> 0x8113FB8, 0x08041348 -> 0x8114590, 0x08043BEC -> 0x8114084, 0x0804432A -> 0x811454C, 0x080443B8 -> 0x8114310, 0x0804446C -> 0x8114326, 0x08044532 -> 0x81149A4, 0x0804773E -> 0x811425C, 0x08048F86 -> 0x811428C, 0x08049004 -> 0x81143C8, 0x080494EC -> 0x8114108, 0x08049A88 -> 0x811421C, 0x0804B29E -> 0x8114A7C, 0x0804B48C -> 0x81146B8, 0x0804B842 -> 0x8114970, 0x0804BE6C -> 0x8114AB4, 0x0805491A -> 0x81147D0, 0x08054928 -> 0x81147D8, 0x08054988 -> 0x81147E8, 0x0805498C -> 0x81144DC, 0x0805D01C -> 0x811420C, 0x0806615C -> 0x8114764, 0x08067506 -> 0x811479C, 0x08067586 -> 0x81147B8, 0x080685D0 -> 0x81148F0, 0x0806BABA -> 0x8113F54, 0x0806E256 -> 0x8114488, 0x080D7078 -> 0x8114478

Free-region high-water marks (end of last allocation, exclusive):

- muteBGM: code 0x08113DF0, data 0x087AC03D
- character=SHANOA (UI select: also sets stats 280/50/10/0/11/9): code 0x081140A0, data 0x087AD788
- startingStats.hp=999: code 0x08113DF0, data 0x087AC04C
- enableSuspendsWithoutSaving: code 0x08113DF0, data 0x087AC03D
- enableAutoEquipItems: code 0x08113E14, data 0x087AC03D
- enableBossKillGearReset: code 0x08113E46, data 0x087AC03D
- enableSaveHealOncePerArea: code 0x08113E90, data 0x087AC03D
- enableAutoConsumeDuplicates: code 0x08113E34, data 0x087AC03D
- enableIngameTracker: code 0x08113EE6, data 0x087AC0D7
- enableWeaponBox: code 0x08113E2A, data 0x087AC03D
- enableRevealBestiary: code 0x08113DF0, data 0x087AC03D
- enableAllBosses: code 0x08113E5E, data 0x087AC03D
- enableDisableEquipping: code 0x08113DF0, data 0x087AC03D
- enableDownToSave: code 0x08113E1A, data 0x087AC03D
- enableSoftcore: code 0x081140A6, data 0x087AC03D
- enableHODQuicksave: code 0x08113E5A, data 0x087AC03D
- enableDoppelganger: code 0x08114060, data 0x087AC1F8
- minaHeal=1 (one time heal): code 0x08113E14, data 0x087AC03D
- minaHeal=2 (disabled): code 0x08113E28, data 0x087AC03D
- hammerShop=1 (max 1 item): code 0x08113E24, data 0x087AC03D
- hammerShop=2 (disabled): code 0x08113E38, data 0x087AC03D
- equipmentBans weapon Knife, auto-equip OFF: code 0x08113DF0, data 0x087AC03D
- enableAutoEquipItems + weapon ban Knife: code 0x08113E46, data 0x087AC043
- enableAutoEquipItems + armor ban Casual Clothes: code 0x08113E46, data 0x087AC043
- soulBans red Bat: code 0x08113ED0, data 0x087AC047
- soulBans blue Flying Armor: code 0x08113ED0, data 0x087AC047
- soulBans yellow Undine: code 0x08113ED0, data 0x087AC047
- preset CopperSoul: code 0x081141F0, data 0x087AC0E7
- preset IronSoul: code 0x0811424C, data 0x087AC0F7
- EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans): code 0x08114B1E, data 0x087AD9EB

Weapon Box dependence on input byte 0 (no weapon bans => rom[0] is compared with 59 weapons):
- rom[0] 0x2E vs 58: identical
- rom[0] 58 vs 59: code@0x08113E09+33
- rom[0] 59 vs 0xFF: identical

Ban-rename dependence on ROM name text (same options, name tables upper-cased): 0x080F344E+2

## 16. The oracle `tools/re/qol-headless.js`

### 16.1 How it runs the original code

* Loads `research/qol/assets/index-BvE3OyEr.js` (checks the sha256), wraps it as `(function(){"use strict"; <bundle> ; <epilogue>})()` and evaluates it in a jsdom window (`url = https://coppersoulqol.surge.sh/`, `runScripts: "outside-only"`). The bundle text is not modified. The epilogue copies module-scope bindings to `window.__QOL__` (`$M, JM, yh, Lh, aa, AA, x1, b, R, dt, ei, H, Cl, Jn, s2, h, $1, xA, u2, Gh, ...`) and defines `presetAction(p)` whose body is the bundle's own `switch(o.preset){...}` block, cut out of the bundle text at runtime.
* Shims: `window.Blob` is replaced by a capturing Blob (the download bytes are read from its parts), `URL.createObjectURL/revokeObjectURL` are stubbed, `HTMLAnchorElement.prototype.click` records the download name. React still renders the real app into `#root` (needed by UI mode, harmless otherwise).
* **Direct mode** `patch(rom, options)` (synchronous): clears localStorage (Mute BGM is persisted there by the app and would otherwise leak between runs), builds the state exactly like `Gh` (`{rom:[], outFile, checksum, ...aa(), ...aa()}`), dispatches `loadROM`, the preset action (if any), then `toggleMuteBGM`, `setCharacter`, `updateStat`..., the 14 toggles, `setMinaHeal`, `setHammerShop`, ban lists (replacing the preset's), all through the app's reducer `Lh`, and finally calls the app's click handler `yh(state)(fakeEvent)`.
* **Harness speed-ups** (they change nothing the original code computes): `loadROM`'s `checksum` is the page's own CRC32 of the whole input (`Jn`, ~110 ms for 8 MiB, a pure function of the bytes), memoized by length + sha1 of the bytes (16 entries; never keyed by object identity, callers mutate copies); and direct mode drops each captured download after copying its bytes out, so the environment no longer keeps every output ROM (+8 MiB per call before). `createObjectURL` numbers its URLs with its own counter. Measured 2026-10-20 (55 calls on the real and a synthetic ROM): 120 → 24 ms per call, retained array buffers +448 MiB → +16 MiB, every output and checksum identical. `AOS_QOL_CRC_MEMO=off` (or `AOS_CACHE=off`, `AOS_REFERENCE=1`) computes the CRC32 live every time, `=verify` computes it live too and throws on a mismatch; `crcMemoStats()` counts hits. `tests/qol.test.ts` ("QoL oracle harness") compares memo on with memo off.
* **The click's re-enable timer** (also nothing the original computes): `yh`'s last statement, after the download is captured, is `setTimeout(() => n.target.classList.remove("disabled"), 1e3)`. Its closure holds the state and so the input ROM, and a synchronous caller never lets it fire, so every distinct input stayed alive (+8 MiB each): the exhaustive tier's `qol.test.ts` worker ran out of memory on 2026-10-23 (about 700 mutated inputs, about 6 GB). Direct mode (`runClickHandler`, exported; the tests and the verifier use it for their raw-stats runs) sets `window.setTimeout` to a no-op for the synchronous `yh` call and restores it in `finally`. The patcher (`$M`, `JM`) uses no timer, and React's scheduler took its own reference when the bundle loaded. Measured 2026-10-23 on 40 distinct synthetic inputs: +312 MiB of retained array buffers before, +0 after; the bytes equal the page's own click (6 of 6, Shanoa included). UI mode keeps the page's timer, and `close()` clears it.
* **UI mode** `await patchViaUI(rom, options)`: creates a fresh window whose URL carries the share query (built with the bundle's `Cl`/`u2`, or given verbatim as `options.query`), sets localStorage `muteBGM`, selects the preset in the real `<select>`, feeds the ROM to the real file `<input>` (jsdom `File` + `change` event -> the app's `FileReader` path), waits for React, clicks "Download patched ROM" and captures the Blob. The App state is read from the React fiber tree for verification only.
* `patchTraced(rom, options)` returns `{bytes, trace}`: every `write()` (start, end, bytes, calling feature), every allocation (`JM.set`), per-feature byte diffs (catches direct array stores of `#ti` and the Doppelganger palette indices). The wrappers call the original methods unchanged.

### 16.2 Options (direct mode)

`preset` (0/1/2 or "CopperSoul"/"IronSoul"; applied first and resets all other settings like the UI), `muteBGM`, `character` (0/1/"SOMA"/"SHANOA"; UI semantics), `startingStats` `{hp, mp, strength, constitution, intelligence, luck}`, the 14 `enable*` keys of Section 3.1, `minaHeal`, `hammerShop`, `equipmentBans` `{weapons:[id|name], armor:[...]}` or `{bytes}` or `{ebans: "<url value>"}`, `soulBans` `{red, blue, yellow}` or `{bytes}` or `{sbans}`, `filename`, and `debugSynthNameTables` (see below). Example `options.json`: `{"preset":"IronSoul","enableWeaponBox":true}`.

### 16.3 `[DEBUG-SYNTH]` bypass for synthetic ROMs

The patcher has no checksum to bypass, but the renamer needs real name tables: on a random fill any soul ban (both presets) or any equipment ban with auto-equip throws `o[U] is not iterable` (VERIFIED). `debugSynthNameTables` / `--debug-synth-names` overwrites, in a **copy** of the input, the five tables (Section 8) with synthetic entries `01 00 <enum name> 06 0A` (zero-padded to even length) plus a closing `01 00`. This is only an approximation of the real layout (real slot sizes unknown, so real renamed strings will differ); it exists to exercise the code paths. With a real vanilla ROM do not use it.

### 16.4 Self test (`node tools/re/qol-headless.js --selftest`, synthetic seed-1 ROM with `[DEBUG-SYNTH]` tables)

| case | sha1 direct (16) | sha1 UI-driven (16) | identical | changed bytes vs input | app URL after the run (app's own share-URL encoder) |
|---|---|---|---|---|---|
| defaults | 87dcd876ba4edb43 | 87dcd876ba4edb43 | yes | 65 | `/` |
| preset CopperSoul | cc619b11f5497814 | cc619b11f5497814 | yes | 1452 | `/?flags=0PwMAAA&sbans=0AAAAAAIAQIAAHwAJAAAA&m=1&h=1` |
| preset IronSoul | d65c0befe1d062c9 | d65c0befe1d062c9 | yes | 1669 | `/?flags=0PwMAAA&ebans=13A1C1B154A1I7A&sbans=0AAAAgAMAQIAAHwAJAAAA&m=2&h=2` |
| muteBGM | 82800dfed2e366ad | 82800dfed2e366ad | yes | 208 | `/` |
| enableSuspendsWithoutSaving | a616c14a47312e04 | a616c14a47312e04 | yes | 66 | `/?flags=11A1Q4A` |
| enableIngameTracker | 14f929a53cd21532 | 14f929a53cd21532 | yes | 490 | `/?flags=11I5A` |
| enableSoftcore | 80b4e968481e956f | 80b4e968481e956f | yes | 788 | `/?flags=12A1g3A` |
| enableDoppelganger | fbd7728ee427a544 | fbd7728ee427a544 | yes | 1148 | `/?flags=11A1B4A` |
| enableWeaponBox | 4ebdbd388c6c63a0 | 4ebdbd388c6c63a0 | yes | 311 | `/?flags=11Q5A` |
| minaHeal=2, hammerShop=1 | 31e9d03050b8c59e | 31e9d03050b8c59e | yes | 197 | `/?m=2&h=1` |
| startingStats | 31a2717a69aca9ca | 31a2717a69aca9ca | yes | 99 | `/?st=05wMBADIAAAAPJzB1` |
| character SHANOA | fc3416eb5fcf9f19 | fc3416eb5fcf9f19 | yes | 393610 | `/?st=0GAEyAAoAAAALAAkA&ch=1` |
| all 14 flags | 251ea83071f1f4b2 | 251ea83071f1f4b2 | yes | 3219 | `/?flags=0_z8AAA` |
| auto-equip + bans | 9a4bc8b0869f969d | 9a4bc8b0869f969d | yes | 479 | `/?flags=11A1g4A&ebans=15A1g4A1Q5A1g1A&sbans=11B7A1g5A1U4A1Q` |

URL ?ch=1 (UI mode) vs select Shanoa (direct): differing ranges: 0x8033DB8+18 0x8033DD0+4 0x87AD77C+12
4 MiB input -> output 4194304 bytes (no resize); 16 MiB input -> output 16777216 bytes, changed: 0x507888+4 0x7ac000+61
pure random 8 MiB + preset CopperSoul (no [DEBUG-SYNTH] name tables): o[U] is not iterable (cannot read property undefined)
RESULT: PASS

Additional CLI check (VERIFIED): `--ui` and direct mode give identical files for `{"preset":2}` on a seed-7 ROM; the CLI prints input/output CRC32 and warns when the input CRC32 is not `35536183`.

## 17. Open questions / not done

1. **No real ROM**: hook semantics in Section 5 are taken from the in-page help and from the code literals, not from vanilla disassembly; the purpose of individual hooks (e.g. `0x080104E0` vs `0x08049004` for soul bans, the two `0x081183D8/0x081183EE` tracker edits (palette guess), `0x08266798`/`0x080E5D6C` Doppelganger edits) is INFERRED. Real slot sizes of the five name tables (and hence the exact renamed strings) are unknown; verify with a vanilla ROM (CRC32 35536183). *Gap G1:* automated by `golden-run.js --rom` (`rom-facts.json` `qolNameTables`, `qol.json`; see the note under 4.1). Still open until the user runs it.
2. `rom[0]` on the real ROM is assumed to be `0x2E` (ARM branch to `0x080000C0`); if a randomizer rewrites the entry branch so that byte 0 >= 59, the Weapon Box compiles its "no reroll" variant. Check on a Fuse-patched ROM. *Gap G1:* Fuse without relink objects never writes below `0x08000100`. This was VERIFIED on the synthetic world: no write in any of the 136 traced configurations. So `rom[0]` after Fuse equals the input's `rom[0]`. Only Fuse's relinker re-points the entry branch (fuse-pipeline.md 8). The real value is recorded as `rom-facts.json` `entryByte0Below59`.
3. The format of the 5 irregular s2 blobs (`0x08264E80`, `0x085C1858`, `0x085C3530`, `0x085C41E4`, `0x0864F7EC`) and the exact meaning of the `00 04 10 10` / `00 04 10 04` chunk headers are not identified.
4. The German-bestiary code region's real size is unknown; the "everything" configuration uses `0x08113DF0..0x08114B1E` - whether that stays inside unused text must be checked on a real ROM.
5. String-table indices (Section 8) assume the root `0x08506B38` from the Fuse documentation.
6. Combined QoL + Fuse behaviour (Section 14 near misses, especially softcore vs dropOnce at `0x080685D0..D5`) is not tested at runtime. *Gap G1 (synthetic world, VERIFIED by execution, not ground truth):* QoL was applied to the complete Fuse outputs of IronSoul, CopperSoul2024 and CopperSoul2026, seed 0, with three option sets: the QoL presets, IronSoul + softcore, and the "EVERYTHING" variant. In every case QoL changed **none** of the bytes Fuse had changed. Softcore writes `0x080685D0+4` between Fuse's dropOnce writes `0x080685C4..CB` and `0x080685D4..D5` without touching them. Reversing the order (Fuse on the QoL-patched input, checksum override) changed only the `ChecksumDisplay` table `0x08701400-0x0870142F`, and the Fuse spoiler stayed identical. The real-ROM version of these checks (`overlapWithFuseChanges`, `reverseOrder`) is part of `golden-run.js` → `docs/re/golden/qol.json`. On a real ROM, QoL's edit of the entity record at `0x085211E1` could change Fuse's enemy-rando draws if that record is an enemy in a BFS room. Only the real run can show this.
