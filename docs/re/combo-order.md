# Fuse randomizer + CopperSoul QoL: composition order (Gap G2)

Subject: what changes in the output when the two closed-source tools are chained in either order, and which order a combined UI should use.

* Fuse's "Aria of Sorrow Randomizer 2" (`research/fuse/aosrando-opt-bundle.js`, the beta build, page version `20260913`). Line numbers `pretty NNNN` refer to `research/pretty/fuse.js`. The analysis below was run with page version `20260531` (2026-10-17). On 2026-10-24 its minified names, line numbers and `Zt#` statement labels were mapped to 20260913 by aligning the two pretty files; the 20260913 changes (the always-on Disc Armor fix at `0x080B20B0`, the longer `engine_pickup_reserve` object and its moved allocator neighbours, and the `consumstat` writes, docs/re/fuse-patches.md section 11) write no byte the QoL patch writes (the 2026-10-24 impact analysis; with `consumstat=Random` the nearest QoL writes, the Softcore hook `0x0804B842` and the Weapon Box icons from `0x081C6A44`, are 1-14 bytes away and in neither QoL preset). The order results were not re-run with 20260913.
* CopperSoul QoL patcher (`research/qol/assets/index-BvE3OyEr.js`). Line numbers `qol NNNN` refer to `research/pretty/qol.js`.
* Harness: [`tools/re/combo-oracle.js`](../../tools/re/combo-oracle.js) (new). It also uses `tools/re/qol-headless.js`, `tools/re/fuse-rom-writes.js` and `tools/re/fuse-headless.js` (which got a new `checksumPolicy: 'warn'` mode, see Section 4).
* Status tags: **VERIFIED** means observed by running the original bundles (synthetic data, Section 12) or an unambiguous reading of the code. **INFERRED** means reasoned, not observed. No game ROM is available. Every byte result below comes from synthetic 8 MiB ROMs. Section 13 gives the procedure for repeating it on the real ROM.

Names used throughout:

| Name | Pipeline | Notes |
|---|---|---|
| **order A**, "Fuse first", "QoL as an After stage" | clean ROM → Fuse → `F` → QoL → **`A`** | Fuse gets a clean ROM, so there is no checksum warning |
| **order B**, "QoL first" | clean ROM → QoL → `Q` → Fuse → **`B`** | Fuse gets a modified ROM. The site shows "CHECKSUM MISMATCH" and still randomizes |

Reproduce (about 15 minutes for the full matrix on this machine, no ROM needed):

```
export PATH="$PWD/.tools/node:$PATH"
node tools/re/combo-oracle.js selftest
node tools/re/combo-oracle.js matrix --fills P,Q --json matrix.json --md matrix.md
node tools/re/combo-oracle.js run --fuse-preset CopperSoul2026 --seed 12345 --qol-preset IronSoul --out-dir out/
```

---

## 0. Results

| # | Question | Answer | Status |
|---|---|---|---|
| 1 | Does the order change the output bytes? | **Yes, always.** Even with QoL defaults (banner only), the 48-byte ChecksumDisplay table at `0x08701400` differs: 23-30 of the 48 bytes differed in all 20 synthetic runs. The ChecksumDisplay code `0x08701430-0x08701483` and the hook `0x080064E8` are order-independent. | VERIFIED |
| 2 | (a) Naming-screen markers | Order A: the table equals Fuse alone for the same seed and settings, byte for byte (20/20 runs), so QoL options are **not** covered. Order B: the hash includes every QoL byte, so the markers change with any QoL option or QoL version. The harness re-implementation of the hash and RNG reproduces the table that Fuse wrote in every run. | VERIFIED |
| 3 | (b) Fuse input checksum in order B | Never `0x8EC1D811`. Any QoL output changes the weighted sum: synthetic deltas were `0xC1EC99AC` for defaults, `0x39624AF9` for the CopperSoul preset and `0xF8C6F238` for IronSoul. The site only warns. `fuse-headless.js` now has `checksumPolicy: 'warn'`, which reproduces exactly that and is kept separate from the DEBUG skip. | VERIFIED |
| 3a | Standard pairings: Fuse `CopperSoul2024`/`CopperSoul2026` + QoL `CopperSoul`, and Fuse `IronSoul` + QoL `IronSoul` | **Only the ChecksumDisplay table differs.** No other byte differs, the generation logs are identical, and neither tool overwrites a byte the other wrote. | VERIFIED (synthetic, both fills; caveats in 12.3) |
| 4 | (c) Weapon stat rando + QoL weapon bans (auto-equip on) | **Order-dependent text.** In order B, Fuse copies the QoL's `[X]` names (already shortened by the QoL) into its rebuilt strings, for example `[X]ClaimhSolas-`. In order A, the QoL renames the old strings, which nothing points to any more, so the game shows `Claimh Solais-` with no ban mark. The `0x0870E000` string block and the string-table pointers after the first affected weapon also differ (386-552 bytes). Bans themselves are enforced by id, so gameplay is the same either way. | VERIFIED (bytes); INFERRED (id-based enforcement, from qol-engine.md section 5 #6) |
| 5 | (d) QoL Mute BGM vs Fuse `music≠Vanilla` | In order B, MusicPitchRando dereferences all 32 song-table entries that Mute BGM repointed to the null song `0x0827DCB0` (VERIFIED: 128 table bytes plus the header byte read). So on a real ROM, order A transposes the real songs, which then go unused, and order B transposes only what the null song contains. Both are silent in game. | VERIFIED (reads); INFERRED (real-ROM bytes) |
| 5a | (d) "Shanoa repoints entries that the music rando parses" | **Refuted for the song table.** Shanoa writes sound entries 221, 222 and 400-430 (qol 9535, 10194-10199). The music rando parses songs 1-28, 31-33 and 35 (pretty 8848-8853). The sets are disjoint. No order-dependent byte was found for Shanoa + Doppelganger + `palette=Mode1.5` + `music=RandomSafe`. | VERIFIED (code + run); real-ROM palette walk not covered |
| 6 | New: `obfPickups=true` + QoL "All bosses" (both QoL presets) | **Order-dependent entity bytes.** Fuse's PickupsEncode XOR-encodes every type-4 entity it reaches (pretty 12820). In order B it encodes the QoL's Skula pickup at `0x085211DC` (kind `07`→`e9`/`da`, id `0002`→`004e`/`0089` in the runs). In order A the QoL writes it raw after encoding has finished. Affects the SGLive2022-2025 presets combined with either QoL preset. | VERIFIED (bytes); INFERRED (in-game effect, Section 7) |
| 7 | Does the QoL ever read bytes Fuse wrote (order A)? | **No.** Its only content reads (ban renamer: 780 B and 1,164 B scanned; Weapon Box `rom[0]`) touched 0 Fuse-written bytes in every run. | VERIFIED (synthetic) |
| 8 | Same byte written by both tools? | Never in order A. In order B only the PickupsEncode case (#6). | VERIFIED (synthetic) |
| 9 | Which order do players use? | No direct statement in the archive. One message (moderate evidence) points to order A: the QoL author offered to re-apply the patch "to the same seed you sent" (Section 10). One ambiguous remark points to a QoL-patched "base file". | INFERRED |
| 10 | Recommendation | Default **order A** (QoL as an After stage), with a toggle for order B. The order is part of the share link. Warn about, or force order B for, cases #4 and #6 (Section 11). **Superseded 2026-10-20: the user chose order B (QoL first) as the default** (Section 11, note). | Recommendation |

---

## 1. What each tool sees in each order (code evidence)

| Fact | Evidence | Status |
|---|---|---|
| Fuse runs `ne` on a clone `t` of its input and returns `t`. IPS "Before" patches are applied before it and IPS "After" patches after it. **ChecksumDisplay is the last statement of `ne`** (`Ko().cc(t, n.zb)`), so it hashes Fuse's working ROM *before* IPS "After" patches | pretty 1932, 5308, 6425, 6964 | VERIFIED |
| ChecksumDisplay: `cs = 0x12345678; cs += int8(t[i])*(i+1)` over the whole working ROM. `rng = Ov(cs)` (java.util.Random). 12 pairs `x = nextInt(1+max-min)+min`, then `y`, written as s16 at `0x08701400+4k`. x ranges `YG = [[(6,40),(198,232)],[(-2,40),(192,232)]]`, y ranges `ZG = [(7,33),(-8,24)]` (fields of `Ko()`), group 0 for k<4 and 1 otherwise. Code goes to `0x08701430` and the hook to `0x080064E8` | pretty 11509-11546, 8550 | VERIFIED (re-implemented in `combo-oracle.js`; matches Fuse's output in 20/20 runs plus the selftest) |
| Fuse's input check (SimpleChecksum) is over the 8 MiB input, expected `0x8EC1D811`. On mismatch the page renders "CHECKSUM MISMATCH" / "Loaded rom may be corrupt, please load a clean rom" and Randomize stays enabled | pretty 5421-5436, 6028-6037; fuse-pipeline.md section 4 | VERIFIED |
| The QoL copies its input (`this.bytes = n.slice()`) and writes fixed sites plus two bump-allocated regions. Its only content-dependent reads are the ban renamer `#ti` (scans for `01 00` markers from `0xF2D20`/`0xF30E4`/`0xF3434`/`0xF37C8`/`0xF3954`) and the Weapon Box byte read | qol 9791, 10738-10773, 10016; qol-engine.md section 11 | VERIFIED |
| The QoL performs no validation of any kind. It patches Fuse output as readily as a clean ROM | qol-engine.md section 2 | VERIFIED |
| The QoL's own help says either order works and that the order only changes the naming-screen corners: "only affects the arrangement of graphics in the top-corners of the naming screen" | qol 12378-12392 (image `name_screen-8_gznpfN.png`, not downloaded) | VERIFIED (text) |

The help text and Fuse's ChecksumDisplay describe the same thing. The x ranges 6-40 / 198-232 (or -2-40 / 192-232) of a 240-pixel-wide screen and the y ranges -8-33 of 160 are exactly its top-left and top-right corners. So the visual meaning that fuse-pipeline.md section 6 left as INFERRED is now corroborated by the QoL author. It is still not observed in an emulator.

---

## 2. Every order-dependent range

"Fixed" means the range was at the same address under both synthetic fills (P and Q, which have different pointer layouts). The `0x0870E000` block offsets depend on which weapons get affixes (RNG and ROM content). The addresses here come from the runs, and only the mechanism carries over to a real ROM.

| Range (GBA) | Size | When it differs | What A contains / what B contains | Writer | Mechanism | Status |
|---|---|---|---|---|---|---|
| `0x08701400`-`0x0870142F` | 48 (23-30 bytes actually differ) | **always** | A: Fuse-alone marker table. B: table hashed over QoL+Fuse | ChecksumDisplay (Zt#89.1, pretty 5308) | (a) | VERIFIED, fixed |
| `0x0870E000`+ (observed `0x0870E0CA`-`0x0870E370`) | 345-499 | `weaponstat≠Vanilla` ∧ QoL auto-equip ∧ a banned weapon that Fuse rebuilds | A: `Name+affixes`. B: `[X]Shortened+affixes`, so every later string shifts | WeaponStatRando (Zt#81, pretty 5194-5201, 5216-5217) | (c) | VERIFIED |
| string table `0x08506B38+4*(123+k)` (observed `0x08506D8C`-`0x08506E0D`) | 17-27 | same as above | pointers of later rebuilt weapon names (+3/+4 shift) | WeaponStatRando | (c) | VERIFIED, fixed |
| `0x085211E2` (+6 kind) and `0x085211E6` (+10 id, low byte; Fuse clears the high byte `0x085211E7`, which is already 0) | 2 | `obfPickups=true` ∧ QoL All bosses | A: raw kind `07`, id `02 00`. B: XOR-encoded (`e9`/`4e 00` and `da`/`89 00` in the runs) | PickupsEncode (Zt#69.1, pretty 12820) over the QoL entity write (qol-engine.md line 251) | Section 7 | VERIFIED, fixed |
| MP2K song data of songs 1-28, 31-33, 35 and the null song `0x0827DCB0` | data-dependent | `music≠Vanilla` ∧ QoL Mute BGM | A: transposed real songs, unreferenced. B: real songs untouched, null song transposed if it has notes | MusicPitchRando (pretty 12569-12640) | (d) | INFERRED (synthetic songs have 0 tracks, so 0 bytes differed; the dereference is VERIFIED) |

Nothing else differed in any of the 20 runs (Appendix A). Ranges that the synthetic data cannot exercise are listed in 12.3.

---

## 3. (a) The naming-screen checksum

* **Order A:** the QoL never writes `0x08701400`-`0x08701483` or `0x080064E8`-`0x080064EF`, and its allocators start at `0x08113DF0` and `0x087AC000`. So `A[0x08701400..2F] == F[...]` (VERIFIED, 20/20). The markers prove "same Fuse seed + settings + version on a clean ROM" and nothing about the QoL settings. Two players with the same seed but different QoL options see the **same** markers.
* **Order B:** `cs` covers every QoL byte. Each pair moves within its range, and the 12 pairs differed from Fuse alone in 20/20 runs. The markers then fingerprint seed + Fuse settings + QoL settings + QoL version. The banner text and allocator layout already change the hash.
* **Mixed orders across players:** with identical settings, a player using order A and a player using order B see **different** markers. The order is therefore part of the "settings" racers must agree on.
* Fuse's IPS "After" slot behaves like order A, and its IPS "Before" slot behaves like order B (pretty 6425, 6964). A QoL-derived IPS loaded into Fuse's Patches view therefore reproduces one of the two orders.

Verification method: `checksumDisplayReport()` restores the ChecksumDisplay ranges from Fuse's input, hashes, runs `JRandom`, and compares with the table. `selftest` step [1] checks `JRandom.nextInt` against the bundle's own `Ly(Ov(seed).N, bound)` for 5 seeds × 7 bounds. Step [3] checks the table on a Fuse output. Both are VERIFIED.

---

## 4. (b) Fuse's input checksum in order B, and the harness policy

* Delta = Σ (int8(q_i) − int8(b_i))·(i+1) mod 2³². It is non-zero for any QoL output unless there is a 2⁻³² coincidence. The QoL always writes at least the 61-byte banner at `0x087AC000` and its pointer at `0x08507888`. On synthetic data the deltas were `0xC1EC99AC`, `0x39624AF9` and `0xF8C6F238` (Section 0). The real deltas depend on the vanilla bytes. VERIFIED (mechanism), INFERRED (real values).
* **Site behaviour:** a warning, then generation as usual (pretty 6037). VERIFIED.
* **`fuse-headless.js` change (this gap):** a new option `checksumPolicy: 'refuse' | 'warn'`. It is also available as `--checksum-policy warn`, `--checksum-warn` and env `FUSE_CHECKSUM_POLICY=warn`. The default is still `'refuse'`.
  * `'warn'` records the page's own verdict (`log.checksum.pageWarning`). It sets `log.checksum.mismatchAccepted = true` and adds a `SITE-POLICY:` line to `log.warnings`, then proceeds. The output is a valid reference, namely what the site produces for this input.
  * The DEBUG switch (`FUSE_DEBUG_SKIP_CHECKSUM` / `--debug-skip-checksum`) is unchanged and independent. It still marks the output as not a valid reference.
  * VERIFIED on the synthetic ROM, engine `direct` and engine `ui`: the default gives exit 3 (`CHECKSUM_MISMATCH`). With `--checksum-policy warn`, generation starts and the page warning is recorded (`pageWarning: true`, `policy: "warn"`). It then fails later for the known synthetic-data reason (`GENERATION_FAILED: … empty.head`, fuse-pipeline.md 11.4).
* **Combined-UI rule:** validate the **clean** ROM once, before either tool runs. That means Fuse `0x8EC1D811` and, optionally, the QoL's displayed CRC32 `35536183`. In order B, the Fuse stage must then accept the mismatch. `combo-oracle.js --engine real` does exactly this: it refuses a non-clean base unless `--debug-skip-checksum` is given, runs leg A with `'refuse'` and leg B with `'warn'`.

---

## 5. (c) Weapon stat rando vs QoL equipment-ban renames

Mechanism (VERIFIED by code):

1. The QoL (`equipItemsOnPickup`, only with auto-equip on and at least one banned item) renames entries **in place**. It scans for `01 00` markers from `0xF2D20` (weapons) and `0xF30E4` (armor), writes `"[X]" + name + "\x06\n"` truncated to the slot (spaces removed first, then vowels), and zero-fills the rest (qol 9872, 10738-10773).
2. Fuse's weaponstat rebuilds the string of every weapon that received a prefix, element or attack change. It reads the old text **from the working ROM** through string-table entry `#123+idx` (pretty 5194: `h = (0x7FFFFFF & e.w(Ba().Oz)) + ((As().QH + u) << 2)`, then the copy loop up to `06 0A`, at most 30 bytes). It writes `[1,0] + prefix + text + glyph + suffix + [6,10,0,0]` at the cursor starting at `0x0870E000` and repoints the entry (pretty 5216-5217).

Result (VERIFIED, `CopperSoul2026 + qol:IronSoul` and `weaponstat=Random + qol:IronSoul`, fills P and Q, string-table pointers made to point at the synthetic names by `[DEBUG-SYNTH] strptr`):

| QoL-banned weapon (QoL IronSoul preset) | shown in order A (Fuse→QoL) | shown in order B (QoL→Fuse) | unreferenced string in A |
|---|---|---|---|
| Claimh Solais (string #148) | `Claimh Solais-` | `[X]ClaimhSolas-` | `[X]ClaimhSolas` |
| Final Sword (#149) | `Final Sword<glyph>-` | `[X]FinalSwrd<glyph>-` | `[X]FinalSwrd` |
| Balmung (#140) | `Balmung<glyph>` | `[X]Blmng<glyph>` | `[X]Blmng` |
| Ascalon (#147) | `Ascalon<glyph>+` | `[X]Ascln<glyph>+` | `[X]Ascln` |
| Death's Sickle (#162) | `Death's Sickle<glyph>` | `[X]Deth'sSckle<glyph>` | `[X]Deth'sSckle` |
| Positron Rifle (#180) | `L Positron Rifle<glyph>-` | `L [X]PositrnRfle<glyph>-` | `[X]PositrnRfle` |
| Excalibur (#159), when not rebuilt (fill P, CopperSoul2026) | `[X]Excalbr` | `[X]Excalbr` | - |

(Which weapons get affixes depends on the seed and on earlier RNG use. The rows combine the runs in Appendix A.)

Consequences:

* Order A **loses the visible ban mark** on every banned weapon that Fuse rebuilt. Unchanged weapons keep `[X]`. INFERRED from the QoL design: ban enforcement uses the id tables written by `equipItemsOnPickup`, so blocking is unaffected and the effect is cosmetic but misleading.
* Order B keeps the mark but inherits the QoL's slot-length shortening. The prefix comes **before** `[X]` (`L [X]…`).
* Not relevant to the current standard pairings: the QoL `CopperSoul` preset has no equipment bans, and Fuse `IronSoul` has no weaponstat. It is relevant to custom combinations and to a DiamondSoul that combines weapon stat rando with IronSoul weapon bans (community-rules.md 5.2).
* Soul-ban renames (`0xF3434`/`0xF37C8`/`0xF3954`) are read by no Fuse stage. The oracle watched every renamed byte in order B and recorded no Fuse read. VERIFIED (synthetic). The stages that aborted on synthetic data are listed in 12.3.

---

## 6. (d) Song table: QoL Mute BGM / Shanoa vs Fuse's music rando

| Writer | Entries of the 8-byte table at `0x0827CD38` | Evidence |
|---|---|---|
| QoL Mute BGM | 1..36 → null song `0x0827DCB0` (`BGM_START_INDEX = 1`, `BGM_END_INDEX = 36`) | qol 9535, 9805-9809 |
| QoL Shanoa | 400..430 except 426 → `0x0827DCB0`, then 407/408/412/414/422/427 remapped, plus 221/222 | qol 9535, 10194-10199 |
| Fuse MusicPitchRando (reads) | songs 1-28, 31-33, 35: header = u32 at `0x0827CD38 + 8n`, byte 0 = track count, track pointers at +8 | pretty 8848-8853, 12569 |

* **Mute BGM ∩ music rando = all 32 parsed songs.** In order B the oracle saw MusicPitchRando read the 32 QoL-written pointers and the null-song header byte (129 watched bytes, both fills). VERIFIED.
* Byte effect on a real ROM (INFERRED; synthetic headers were given 0 tracks by `[DEBUG-SYNTH] songs`, so no MP2K data was rewritten in either order):
  * In order A, the real songs are transposed in place and then unreferenced by the QoL.
  * In order B, the real songs are untouched, and the null song is processed 32 times if it has any note events. A real MP2K null song usually has 0 tracks; that is INFERRED.
  * Audible result: silence either way.
  * RNG: the music rando draws `nextInt(12)` per song plus one draw per note. Only ChecksumDisplay comes after it, and it uses its own RNG, so no other stage is perturbed. VERIFIED (code order, pretty 5306-5308).
* **Shanoa ∩ music rando = ∅** (VERIFIED by constants). The claim in the gap is wrong for the song table. In the Shanoa run, fill Q showed MusicPitchRando reading 8 single bytes inside Shanoa graphics blobs. These are synthetic artifacts: random song-header pointers that happened to land in blob destinations. They were absent under fill P and caused no output difference.
* No preset uses `music≠Vanilla` (fuse-pipeline.md 5.4), so this matters only for custom settings.

---

## 7. New: `obfPickups` vs the QoL "All bosses" Skula entity

* The QoL `requireKillingAllPreGrahamBosses` (both QoL presets) writes `04 07 00 37 00 02 00` to entity `0x085211DC` +5..+11: type 4 (pickup), kind 7, flag 0x37, id 2. Its spawn hook (`0x0800F3B2` → code `0x08113E20`) compares those 7 **ROM bytes** with the 7 bytes at `0x08520BB1` (entity `0x08520BAC`, the item behind Graham) and skips the original call `0x08044980` when they are equal. Evidence: qol-engine.md line 251; qol-code-listing.txt 1466-1489. VERIFIED (code).
* Fuse `PickupsEncode` (`obfPickups=true`, Zt#69.1) walks every room from the roots `0x0850EF9C`/`0x0852320C`. For each type-4 entity it does `id(+10) := low8(id ^ T[k])` and `kind(+6) ^= T[(k>>8) + flag]`, where the key `k` is derived from `entityAddr ^ rng32` (pretty 12820). The runtime decoder at `0x08702100`, reached through the hook `0x0800F346`, XORs the RAM copy back on spawn (fuse-patches.md Appendix A, Zt#69.1).
* VERIFIED (synthetic, with `[DEBUG-SYNTH] rooms` putting `0x085211DC` in a room's entity list): order B encodes the QoL entity (`0x085211E2`, `0x085211E6-E7` differ). Order A leaves it raw. Configurations `obfPickups=true + qol:CopperSoul` and `SGLive2025_StatSpiral + qol:CopperSoul`, both fills.
* In-game effect (INFERRED; needs a ROM and an emulator):
  * Order A: the raw entity would be "decoded" into a different kind/id when it spawns.
  * Either order: the QoL's raw-ROM-byte comparison with the Graham item stops matching, because Fuse encodes the Graham item with its own address key. So the copy's behaviour changes in both orders, differently.
* Affected configurations: QoL `CopperSoul` or `IronSoul` preset (All bosses on) together with any Fuse preset with `obfPickups=true` (SGLive2022, SGLive2023_*, SGLive2024_*, SGLive2025_*). Not affected: IronSoul/CopperSoul2024/CopperSoul2026, which have no obfPickups.

---

## 8. Interactions checked and found order-independent (VERIFIED on synthetic data)

| Check | Result |
|---|---|
| Fuse generation log (placement, door pairs, "Seed:", item placements) | identical in both orders, 20/20 runs. Placement does not read ROM content (fuse-pipeline.md 11.4) |
| Fuse writes outside the ranges of Section 2 | identical, so no RNG stream was perturbed by QoL bytes in any run |
| Fuse reads of QoL-written bytes, other than ChecksumDisplay (which reads all 8,388,608 bytes) | EnemyRandomizer reads the Skula entity's type byte `0x085211E1` (1 byte; no output change). WeaponStatRando reads the renamed weapon names (case c). PickupsEncode reads the entity (Section 7). MusicPitchRando reads song entries (case d). There were synthetic-pointer artifacts in the book-text stage and in MusicPitchRando (fill-dependent, no output change). Nothing else |
| QoL reads of Fuse-written bytes (order A) | 0 bytes in every run (renamer: 780 B and 1,164 B scanned) |
| Same byte written by both tools | order A: none. Order B: only Section 7 |
| QoL near-misses from qol-engine.md section 14 (`0x080D7078` vs `0x080D7080`, `0x0800021C` vs `0x08000220`, `0x080685D0` vs `0x080685C4/D4`, `0x0805D01C` vs `0x0805D014`) | no byte overlap, so independent of order. They are runtime interactions, not order interactions |
| Fuse relink (`.o/.tar`) patches | not tested. The QoL has fixed addresses and breaks on relinked ROMs whatever the order (qol-options.md section 7) |

---

## 9. Equivalent ways to get each order with the original tools

| Order | With the two sites | Inside Fuse's Patches view |
|---|---|---|
| A | randomize the clean ROM on aosrando.surge.sh, then load `aosrand_<seed>.gba` into coppersoulqol.surge.sh | IPS made from (QoL output − clean ROM), loaded as **After** (ChecksumDisplay has already run, pretty 6964) |
| B | patch the clean ROM with the QoL, then load `aos_(csqol).gba` into the randomizer (the "CHECKSUM MISMATCH" warning appears; the site's localStorage cache can keep it for many seeds) | the same IPS loaded as **Before** (pretty 6425) |

Caveat for the IPS route (INFERRED): an IPS made against a clean ROM fixes the QoL's content-dependent bytes (renamed names, Weapon Box variant) to their clean-ROM values. That equals the QoL's own output in both orders, because the QoL never reads Fuse-written bytes (Section 8).

---

## 10. Evidence of which order players use (Discord archive)

| Message | What it says (paraphrased) | Reading |
|---|---|---|
| `1409954296308699199` (dacoyaqi, 2025-08-26, L6166) | While debugging a crash in a "Copper + weapon stat rando + palette + QoL Copper + Doppelganger" run, the QoL author says he will try "reapplying patch to the same seed you sent" | The QoL patch is applied to a randomized seed, which is **order A**. Moderate evidence for the author's own workflow |
| `1409966214104481812` (dacoyaqi, 2025-08-26, L6186) | The file contains bytes the QoL would only write with Weapon Box; he suspects the user did not start from the base ROM | No order information (the cause was a SotN recolor patch) |
| `1410131165284798485` (jupiterclimb1, 2025-08-27, L6257) | "lemme update my base file to include that" (adding Press down to save) | Could mean a QoL-patched base ROM that is then randomized (**order B**) or a saved settings file. Ambiguous |
| QoL help, "Patch order" (qol 12378-12392) | Either order works; only the naming-screen corners change | The author knows both orders are in use |
| Earlier, unrelated threads (L462-480, L630-639, 2024-09) | Generic advice for Dawn/Aria patches is "apply the IPS after randomizing", because the Aria rando complains about modified ROMs | Community habit leans to order A for third-party patches |

No archived message states the order used for races or for Jupiter's runs. `grep -i 'checksum\|name screen\|naming screen\|name entry'` over `ironsoul_channel.txt` finds nothing about the markers (VERIFIED). community-rules.md 2.9 still only infers the QoL pairing for CopperSoul 2026.

---

## 11. Recommendation for the combined UI

> **Decision of 2026-10-20 (the user, after the second play-test): the default is order B, QoL first**
> (`DEFAULT_PATCH_ORDER` in `src/core/presets.ts`, every combined preset and the page's default; order A stays the
> other choice). What that changes, from the sections above: Fuse's input checksum warning is expected and hidden
> (Section 4); the naming-screen markers also cover the QoL settings and version (Section 3); weapon stat
> randomization copies the QoL's `[X]` ban marks into the names it rebuilds (Section 5, wanted for the DiamondSoul
> ruleset's IronSoul weapon bans); with `obfPickups` Fuse also encodes the QoL Skula pickup (Section 7; its comparison
> with the Graham item still breaks). The `order` key is always written, so no older link changes meaning. The
> recommendation below is the one this research made before that decision.

1. **Implement both orders byte-exactly.** The default is **order A: Fuse, then QoL as an After stage**:
   * The clean-ROM check happens once, with no warning (Section 4).
   * The Fuse stage is bit-identical to the Fuse site for the same seed and settings, including the naming-screen markers (Section 3). Users can compare markers with anyone running Fuse alone, or Fuse followed by any QoL settings.
   * The QoL stage is identical to the QoL site applied to the Fuse output, because the QoL reads no Fuse bytes (Section 8).
   * It matches the QoL author's own debugging workflow and Fuse's "After" slot (Sections 9, 10).
2. **Toggle "QoL before randomizer"** (order B). It reproduces players who patch the QoL first, with the site's checksum warning and markers that also fingerprint the QoL settings.
3. **Put the order in the share link and the settings summary.** Identical settings produce different markers in the two orders.
4. **Warn the user, and suggest order B, when either of these holds:**
   * `weaponstat≠Vanilla` ∧ QoL auto-equip ∧ any equipment ban (Section 5: ban marks lost in order A);
   * `obfPickups=true` ∧ QoL All bosses (Section 7: the Skula copy is left unencoded in order A and its byte comparison breaks in both orders).
   Do not switch the order silently: byte-exactness with the originals depends on the order the user chose.
5. **For DiamondSoul** (not byte-compatible with either original by definition), use the order-A pipeline and fix both quirks in our own code. For example, apply the `[X]` mark to Fuse's rebuilt names, and encode QoL-added pickups with Fuse's key, or exclude them from encoding. This is a design suggestion, INFERRED.
6. **Gate for claiming byte-exactness:** run `combo-oracle.js --engine real` on the clean ROM for at least the configurations of Appendix A, in both orders, against the two original sites (Section 13).

---

## 12. The harness `tools/re/combo-oracle.js`

### 12.1 How it works

* **QoL:** `qol-headless.js` `patchTraced()` gives every `write()` range and per-feature diff, i.e. the write set by feature. `patch()` then runs again with a **read observer**: while a feature method runs, `this.bytes` is a Proxy over the same array that logs index reads and `subarray/slice` ranges. Values are unchanged; the selftest checks that the output is identical.
* **Fuse (engine `synth`):** the `fuse-rom-writes.js` working copy (`makeSession()`). This is the original bundle plus the accessor hook. Every tweak method is wrapped for attribution, and `ne` is recompiled with per-statement try/catch (`[DEBUG-CONTINUE]`) so that ChecksumDisplay and the other late stages run although some stages throw on synthetic data.
  * The oracle supplies its own **ROM pair**: `n.LF` (the input, read-tracked) and `t = n.LF.V()` (the working copy, read- and write-tracked). This keeps the site's distinction between "original ROM" reads and working-copy reads. `fuse-rom-writes.js` itself aliases the two.
  * Reads are attributed per Zt statement and per tweak method, but only for "watched" bytes. In order B these are every byte the QoL wrote or changed, plus 16 bytes at every new song- or string-table pointer target.
  * ChecksumDisplay reads are counted separately.
* **Fuse (engine `real`):** `fuse-headless.js` `generate()` (`direct` by default, `--fuse-engine ui` possible), with the checksum rules of Section 4.
* **Analysis:**
  * byte diff `A` vs `B` (merge gap 3), with writer attribution per order;
  * decode and re-implementation of the ChecksumDisplay table for `F`, `A` and `B`;
  * cross reads in both directions;
  * same-byte overlaps;
  * **pointer shadowing**: string-table entries repointed by one tool whose old target the other tool edits;
  * song-table repoints;
  * across fills, the ranges present (overlapping) under every fill.
* Determinism (selftest [2]): two fresh Fuse sessions and a reused session give identical output for `CopperSoul2026`, seed 12345, fill P. Each Fuse leg uses a fresh session by default; `--reuse-session` is faster.

### 12.2 `[DEBUG-SYNTH]` synthetic base (engine `synth` only; each part can be disabled with `--no-synth-<name>`)

| Part | What | Why |
|---|---|---|
| fill `P` / `Q` | xorshift32 fill. Every vanilla pointer location of addrlist-b points into the ROM. `P` is byte-identical to `fuse-rom-writes.js` fill P; `Q` has another seed and another pointer salt | pointer-sane data; two layouts separate fixed addresses from pointer-derived ones |
| `items` | +5 type := 4 for the 118 item-location entities | item write-back completes (as fuse-headless `--debug-synth-item-entities`) |
| `names` | `qol-headless.js debugSynthNameTables()` | the QoL renamer needs `01 00` name tables |
| `strptr` | string-table entries #123..#181 → the k-th synthetic weapon name | lets weaponstat copy the names that the QoL renames. INFERRED to mirror the real ROM: both tools index the same 59-weapon list (`Ou().lV = 59`, QoL `numWeapons`) |
| `icons` | weapon record byte +2 forced into 1..127 | `gs()` reads it as a **signed** byte. 0 or ≥0x80 indexes far outside the icon table (`IndexOutOfBoundsException` before the fix) |
| `songs` | track count 0 at the headers of songs 1..36 and at `0x0827DCB0` | MusicPitchRando visits every song instead of aborting on random MP2K data |
| `rooms` | the roots `0x0850EF9C`/`0x0852320C` become minimal rooms (empty graphics list, no doors). Root 1's entity list is `0x085211DC`, `0x085211E8`, terminator at `0x085211F4`; the base candle type is 2 | lets PickupsEncode, PaletteRando and EnemyRandomizer run and reach the QoL entity |

### 12.3 Coverage limits on synthetic data

* Fuse statement `Zt#38.1` (book texts, pretty 4952) aborts in every run because no synthetic enemy drops the chosen Dracula soul. It is the same in both orders. Its own writes (book texts) and reads (enemy names; QoL does not edit enemy names) are not observed.
* PaletteRando, EnemyRandomizer, DoorRandomizer and DoubleChaos only see the two minimal rooms. Real room palettes, enemy lists and door lists are not exercised. In particular, whether PaletteRando's room walk reaches palettes the QoL edits is untested: Shanoa's pause-portrait palette `0x082097D8` is INFERRED not to be a room palette.
* MP2K songs are empty, so the byte effect of case (d) is INFERRED.
* The real string-table layout for weapons (#123+k ↔ k-th entry at `0x080F2D20`) is assumed by `strptr`.

---

## 13. Real-ROM procedure (to close the remaining INFERRED items)

```
node tools/re/fuse-headless.js --checksum aos.gba                      # must print OK (0x8EC1D811)
node tools/re/combo-oracle.js run --engine real --rom aos.gba \
     --fuse-preset CopperSoul2026 --seed 12345 --qol-preset CopperSoul --json r.json --out-dir out/
#   repeat for every configuration of Appendix A (fuse --fuse-query "k=v&..." / --qol-json '{...}')
#   cross-check one run of each order by hand on the two original sites (aosrand_<seed>.gba / aos_(csqol).gba)
```

Expected on the real ROM, given Sections 2-7:

* `0x08701400`-`0x0870142F` always differs.
* The weaponstat block and pointers differ only with bans + weaponstat.
* With `obfPickups` + All bosses, the 3 entity bytes differ.
* With Mute BGM + music, MP2K song data differs.

Anything else that differs is a new finding. In the `real` engine the oracle reports the diff without write attribution. Add `--trace` support or run the `synth` engine for attribution.

---

## 14. Open items

1. Run the real-ROM matrix (Section 13), and observe the naming screen in an emulator for both orders.
2. In-game behaviour of the Skula copy under `obfPickups` in both orders (Section 7). This needs a ROM and an emulator.
3. Whether PaletteRando's room walk touches any QoL-edited palette or graphics (Shanoa, Doppelganger). Not exercisable synthetically.
4. Which order the community actually uses for races (Section 10). Ask in the Discord, or compare the markers on a published race seed with both orders.

---

## Appendix A. Matrix results (synthetic, seed 12345, fills P and Q)

Generated by `node tools/re/combo-oracle.js matrix --fills P,Q --md …` (the detailed per-range tables are shown for fill P; fill Q gave the same categories, and the last list shows which ranges occur under both fills). This appendix is the verbatim output of the 2026-10-17 run with page version 20260531: its `Zt#` statement labels, `@L` line numbers and method names are those of 20260531 (in 20260913, `Zt#81.0` is `Zt#81`, `Zt#81.k` is `Zt#83.k` and `Zt#82`-`Zt#85` are `Zt#86`-`Zt#89`).

<!-- combo-oracle:begin -->
| configuration | fill | differing bytes / ranges | by category | ChecksumDisplay: A table == F / B pairs == F | Fuse generation log identical in both orders |
|---|---|---|---|---|---|
| defaults | P | 26 / 1 | checksum-display 26 | true / false | true |
| CopperSoul2026+qol:CopperSoul | P | 26 / 1 | checksum-display 26 | true / false | true |
| CopperSoul2024+qol:CopperSoul | P | 27 / 1 | checksum-display 27 | true / false | true |
| IronSoul+qol:IronSoul | P | 26 / 1 | checksum-display 26 | true / false | true |
| CopperSoul2026+qol:IronSoul (weaponstat + weapon bans) | P | 552 / 11 | string-pointer 27, checksum-display 26, fuse-output-depends-on-qol-bytes 499 | true / false | true |
| weaponstat=Random+qol:IronSoul | P | 392 / 8 | string-pointer 17, checksum-display 30, fuse-output-depends-on-qol-bytes 345 | true / false | true |
| music=RandomSafe+qol:muteBGM | P | 25 / 1 | checksum-display 25 | true / false | true |
| obfPickups+qol:CopperSoul (All bosses) | P | 30 / 2 | overlap (last writer wins) 2, checksum-display 28 | true / false | true |
| palette=Mode1.5+qol:Shanoa+Doppelganger | P | 27 / 1 | checksum-display 27 | true / false | true |
| SGLive2025_StatSpiral+qol:CopperSoul | P | 25 / 2 | overlap (last writer wins) 2, checksum-display 23 | true / false | true |
| defaults | Q | 25 / 1 | checksum-display 25 | true / false | true |
| CopperSoul2026+qol:CopperSoul | Q | 26 / 1 | checksum-display 26 | true / false | true |
| CopperSoul2024+qol:CopperSoul | Q | 27 / 1 | checksum-display 27 | true / false | true |
| IronSoul+qol:IronSoul | Q | 25 / 1 | checksum-display 25 | true / false | true |
| CopperSoul2026+qol:IronSoul (weaponstat + weapon bans) | Q | 545 / 11 | string-pointer 26, checksum-display 28, fuse-output-depends-on-qol-bytes 491 | true / false | true |
| weaponstat=Random+qol:IronSoul | Q | 386 / 8 | string-pointer 17, checksum-display 24, fuse-output-depends-on-qol-bytes 345 | true / false | true |
| music=RandomSafe+qol:muteBGM | Q | 26 / 1 | checksum-display 26 | true / false | true |
| obfPickups+qol:CopperSoul (All bosses) | Q | 25 / 2 | overlap (last writer wins) 2, checksum-display 23 | true / false | true |
| palette=Mode1.5+qol:Shanoa+Doppelganger | Q | 26 / 1 | checksum-display 26 | true / false | true |
| SGLive2025_StatSpiral+qol:CopperSoul | Q | 30 / 2 | overlap (last writer wins) 2, checksum-display 28 | true / false | true |

### A.1 Per-configuration detail (fill P)

#### defaults (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **26 differing bytes in 1 ranges**; by category: checksum-display 26.
ChecksumDisplay: F hash 0x52C9272C (re-impl matches); A table bytes == F: true; B hash 0x315099F9 (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[32,8],[199,31],[20,31],[228,30],[-2,14],[210,18],[4,8],[196,-6],[28,19],[211,17],[37,22],[194,8]]`; B: `[[6,28],[223,23],[9,30],[226,15],[35,21],[227,15],[12,6],[198,3],[11,5],[212,9],[27,21],[222,16]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x08701400..0x0870142F | 47 | 26 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `20000800c7001f0014001f00e4001e00feff0e00d2001200..` | `06001c00df00170009001e00e2000f0023001500e3000f00..` |

Same byte written by both tools: order A 0 ranges; order B 0 ranges.

#### CopperSoul2026+qol:CopperSoul (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **26 differing bytes in 1 ranges**; by category: checksum-display 26.
ChecksumDisplay: F hash 0x28E17BDA (re-impl matches); A table bytes == F: true; B hash 0x7EDE9FF4 (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[6,11],[208,16],[10,27],[205,29],[18,21],[215,-1],[35,3],[195,18],[24,9],[217,-4],[7,-1],[231,-1]]`; B: `[[37,11],[219,32],[9,21],[216,15],[14,6],[226,-4],[40,13],[219,0],[6,10],[208,0],[24,13],[215,7]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x08701400..0x08701430 | 48 | 26 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `06000b00d00010000a001b00cd001d0012001500d700ffff..` | `25000b00db00200009001500d8000f000e000600e200fcff..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#16.0@L2199 > EnemyRandomizer$.Ek | 1 | 0x085211E1+1 | requireKillingAllPreGrahamBosses |

QoL reads in order A: soulBans: read 1164 B (0x080F3434+736, 0x080F37C8+286, 0x080F3954+142), of which Fuse-written 0

Same byte written by both tools: order A 0 ranges; order B 0 ranges.

#### CopperSoul2024+qol:CopperSoul (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **27 differing bytes in 1 ranges**; by category: checksum-display 27.
ChecksumDisplay: F hash 0x06419447 (re-impl matches); A table bytes == F: true; B hash 0x5C3EB861 (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[37,21],[205,24],[26,16],[216,28],[11,24],[209,-4],[21,22],[201,-5],[21,19],[207,21],[13,17],[213,-7]]`; B: `[[13,27],[198,30],[11,30],[205,7],[33,5],[202,0],[29,12],[219,1],[13,2],[208,14],[36,12],[212,6]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x08701400..0x08701430 | 48 | 27 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `25001500cd0018001a001000d8001c000b001800d100fcff..` | `0d001b00c6001e000b001e00cd00070021000500ca000000..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#16.0@L2199 > EnemyRandomizer$.Ek | 1 | 0x085211E1+1 | requireKillingAllPreGrahamBosses |

QoL reads in order A: soulBans: read 1164 B (0x080F3434+736, 0x080F37C8+286, 0x080F3954+142), of which Fuse-written 0

Same byte written by both tools: order A 0 ranges; order B 0 ranges.

#### IronSoul+qol:IronSoul (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **26 differing bytes in 1 ranges**; by category: checksum-display 26.
ChecksumDisplay: F hash 0xF6F20767 (re-impl matches); A table bytes == F: true; B hash 0x0C53D2C0 (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[10,24],[207,21],[7,13],[199,16],[1,3],[219,15],[18,18],[216,23],[2,11],[198,23],[-2,-3],[203,17]]`; B: `[[20,19],[213,19],[11,14],[217,26],[6,3],[192,19],[38,-2],[210,15],[27,15],[202,18],[6,4],[198,10]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x08701400..0x0870142F | 47 | 26 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `0a001800cf00150007000d00c700100001000300db000f00..` | `14001300d50013000b000e00d9001a0006000300c0001300..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#16.0@L2199 > EnemyRandomizer$.Ek | 1 | 0x085211E1+1 | requireKillingAllPreGrahamBosses |

QoL reads in order A: equipItemsOnPickup: read 780 B (0x080F2D20+778, 0x080F30E4+2), of which Fuse-written 0; soulBans: read 1164 B (0x080F3434+736, 0x080F37C8+286, 0x080F3954+142), of which Fuse-written 0

Same byte written by both tools: order A 0 ranges; order B 0 ranges.

#### CopperSoul2026+qol:IronSoul (weaponstat + weapon bans) (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **552 differing bytes in 11 ranges**; by category: string-pointer 27, checksum-display 26, fuse-output-depends-on-qol-bytes 499.
ChecksumDisplay: F hash 0x28E17BDA (re-impl matches); A table bytes == F: true; B hash 0xCCAA3D8A (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[6,11],[208,16],[10,27],[205,29],[18,21],[215,-1],[35,3],[195,18],[24,9],[217,-4],[7,-1],[231,-1]]`; B: `[[18,22],[214,7],[39,12],[218,16],[23,-2],[208,-2],[0,6],[199,24],[4,20],[228,-4],[35,9],[192,3]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x08506D8C..0x08506D9D | 17 | 5 | string-pointer | Zt#81.0@L5159 | - | `48e170085ce1700870e1700880e1700890` | `4ce1700860e1700874e1700884e1700894` |
| 0x08506DA4..0x08506DB1 | 13 | 4 | string-pointer | Zt#81.0@L5159 | - | `a0e17008b0e17008c0e17008d0` | `a4e17008b4e17008c4e17008d4` |
| 0x08506DB8..0x08506DCD | 21 | 6 | string-pointer | Zt#81.0@L5159 | - | `e0e17008f4e1700808e2700820e2700830e270083c` | `e4e17008f8e170080ce2700824e2700834e2700840` |
| 0x08506DD4..0x08506DD9 | 5 | 2 | string-pointer | Zt#81.0@L5159 | - | `4ce270085c` | `50e2700860` |
| 0x08506DE0..0x08506DE1 | 1 | 1 | string-pointer | Zt#81.0@L5159 | - | `68` | `6c` |
| 0x08506DE8..0x08506DF1 | 9 | 3 | string-pointer | Zt#81.0@L5159 | - | `78e2700890e27008a0` | `7ce2700894e27008a4` |
| 0x08506DF8..0x08506E0D | 21 | 6 | string-pointer | Zt#81.0@L5159 | - | `b8e27008cce27008e0e27008f0e2700804e370081c` | `bce27008d0e27008e4e27008f4e2700808e3700820` |
| 0x08701400..0x08701430 | 48 | 26 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `06000b00d00010000a001b00cd001d0012001500d700ffff..` | `12001600d600070027000c00da0010001700feffd000feff..` |
| 0x0870E0CA..0x0870E0D5 | 11 | 11 | fuse-output-depends-on-qol-bytes | Zt#81.0@L5159 | - | `42616c6d756e678b060a00` | `5b585d426c6d6e678b060a` |
| 0x0870E126..0x0870E132 | 12 | 12 | fuse-output-depends-on-qol-bytes | Zt#81.0@L5159 | - | `417363616c6f6e8c2b060a00` | `5b585d4173636c6e8c2b060a` |
| 0x0870E136..0x0870E334 | 510 | 476 | fuse-output-depends-on-qol-bytes | Zt#81.0@L5159 | - | `436c61696d6820536f6c6169732d060a0000010046696e61..` | `5b585d436c61696d68536f6c61732d060a00000000000100..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#81.0@L5159 | 71 | 0x080F2E0A+10, 0x080F2E64+10, 0x080F2E70+16, 0x080F2E82+14, 0x080F2F2E+10, 0x080F3018+11 | equipItemsOnPickup |
| Zt#16.0@L2199 > EnemyRandomizer$.Ek | 1 | 0x085211E1+1 | requireKillingAllPreGrahamBosses |

QoL reads in order A: equipItemsOnPickup: read 780 B (0x080F2D20+778, 0x080F30E4+2), of which Fuse-written 0; soulBans: read 1164 B (0x080F3434+736, 0x080F37C8+286, 0x080F3954+142), of which Fuse-written 0

Same byte written by both tools: order A 0 ranges; order B 0 ranges.

Pointer shadowing (one tool edits a string that the other tool un-referenced):

| order | string # | old -> new pointer | edited by | unreferenced text after edit | text shown in A | text shown in B |
|---|---|---|---|---|---|---|
| A (Fuse->QoL) | 140 | 0x080F2E08 -> 0x0870E0C8 | equipItemsOnPickup | `[X]Blmng` | `Balmung\x8b` | `[X]Blmng\x8b` |
| A (Fuse->QoL) | 147 | 0x080F2E62 -> 0x0870E124 | equipItemsOnPickup | `[X]Ascln` | `Ascalon\x8c+` | `[X]Ascln\x8c+` |
| A (Fuse->QoL) | 148 | 0x080F2E6E -> 0x0870E134 | equipItemsOnPickup | `[X]ClaimhSolas` | `Claimh Solais-` | `[X]ClaimhSolas-` |
| A (Fuse->QoL) | 149 | 0x080F2E80 -> 0x0870E148 | equipItemsOnPickup | `[X]FinalSwrd` | `Final Sword\x8e-` | `[X]FinalSwrd\x8e-` |
| A (Fuse->QoL) | 162 | 0x080F2F2C -> 0x0870E208 | equipItemsOnPickup | `[X]Deth'sSckle` | `Death's Sickle\x8b` | `[X]Deth'sSckle\x8b` |
| A (Fuse->QoL) | 180 | 0x080F3016 -> 0x0870E304 | equipItemsOnPickup | `[X]PositrnRfle` | `Positron Rifle-` | `[X]PositrnRfle-` |

#### weaponstat=Random+qol:IronSoul (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **392 differing bytes in 8 ranges**; by category: string-pointer 17, checksum-display 30, fuse-output-depends-on-qol-bytes 345.
ChecksumDisplay: F hash 0x0CDA614E (re-impl matches); A table bytes == F: true; B hash 0x99EE16DB (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[35,30],[210,31],[36,32],[224,26],[9,7],[204,17],[31,19],[230,21],[34,-1],[231,-5],[17,-6],[197,-2]]`; B: `[[11,33],[224,10],[23,17],[227,18],[32,-8],[224,-4],[0,17],[222,1],[38,9],[208,19],[31,11],[202,17]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x08506DC0..0x08506DCD | 13 | 4 | string-pointer | Zt#81.0@L5159 | - | `30e2700848e2700858e2700868` | `34e270084ce270085ce270086c` |
| 0x08506DD4..0x08506DE5 | 17 | 5 | string-pointer | Zt#81.0@L5159 | - | `78e2700888e2700898e27008a8e27008b8` | `7ce270088ce270089ce27008ace27008bc` |
| 0x08506DF0..0x08506E0D | 29 | 8 | string-pointer | Zt#81.0@L5159 | - | `c8e27008e0e27008f4e2700808e370081ce370082ce37008..` | `cce27008e4e27008f8e270080ce3700820e3700830e37008..` |
| 0x08701400..0x08701430 | 48 | 30 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `23001e00d2001f0024002000e0001a0009000700cc001100..` | `0b002100e0000a0017001100e30012002000f8ffe000fcff..` |
| 0x0870E112..0x0870E11E | 12 | 11 | fuse-output-depends-on-qol-bytes | Zt#81.0@L5159 | - | `42616c6d756e672b2b060a00` | `5b585d426c6d6e672b2b060a` |
| 0x0870E18E..0x0870E199 | 11 | 11 | fuse-output-depends-on-qol-bytes | Zt#81.0@L5159 | - | `417363616c6f6e89060a00` | `5b585d4173636c6e89060a` |
| 0x0870E19E..0x0870E1AD | 15 | 15 | fuse-output-depends-on-qol-bytes | Zt#81.0@L5159 | - | `46696e616c2053776f72648b060a00` | `5b585d46696e616c537772648b060a` |
| 0x0870E222..0x0870E370 | 334 | 308 | fuse-output-depends-on-qol-bytes | Zt#81.0@L5159 | - | `457863616c696275722b060a000001004465617468277320..` | `5b585d457863616c62722b060a000000000001005b585d44..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#81.0@L5159 | 67 | 0x080F2E0A+10, 0x080F2E64+10, 0x080F2E82+14, 0x080F2F04+12, 0x080F2F2E+10, 0x080F3018+11 | equipItemsOnPickup |

QoL reads in order A: equipItemsOnPickup: read 780 B (0x080F2D20+778, 0x080F30E4+2), of which Fuse-written 0; soulBans: read 1164 B (0x080F3434+736, 0x080F37C8+286, 0x080F3954+142), of which Fuse-written 0

Same byte written by both tools: order A 0 ranges; order B 0 ranges.

Pointer shadowing (one tool edits a string that the other tool un-referenced):

| order | string # | old -> new pointer | edited by | unreferenced text after edit | text shown in A | text shown in B |
|---|---|---|---|---|---|---|
| A (Fuse->QoL) | 140 | 0x080F2E08 -> 0x0870E110 | equipItemsOnPickup | `[X]Blmng` | `Balmung++` | `[X]Blmng++` |
| A (Fuse->QoL) | 147 | 0x080F2E62 -> 0x0870E18C | equipItemsOnPickup | `[X]Ascln` | `Ascalon\x89` | `[X]Ascln\x89` |
| A (Fuse->QoL) | 149 | 0x080F2E80 -> 0x0870E19C | equipItemsOnPickup | `[X]FinalSwrd` | `Final Sword\x8b` | `[X]FinalSwrd\x8b` |
| A (Fuse->QoL) | 159 | 0x080F2F02 -> 0x0870E220 | equipItemsOnPickup | `[X]Excalbr` | `Excalibur+` | `[X]Excalbr+` |
| A (Fuse->QoL) | 162 | 0x080F2F2C -> 0x0870E230 | equipItemsOnPickup | `[X]Deth'sSckle` | `Death's Sickle\x8b+` | `[X]Deth'sSckle\x8b+` |
| A (Fuse->QoL) | 180 | 0x080F3016 -> 0x0870E340 | equipItemsOnPickup | `[X]PositrnRfle` | `L Positron Rifle\x89-` | `L [X]PositrnRfle\x89-` |

#### music=RandomSafe+qol:muteBGM (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **25 differing bytes in 1 ranges**; by category: checksum-display 25.
ChecksumDisplay: F hash 0x52C9272C (re-impl matches); A table bytes == F: true; B hash 0x18A9DAF3 (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[32,8],[199,31],[20,31],[228,30],[-2,14],[210,18],[4,8],[196,-6],[28,19],[211,17],[37,22],[194,8]]`; B: `[[21,15],[199,16],[37,25],[207,9],[20,6],[203,1],[17,0],[218,4],[33,6],[200,8],[35,19],[232,15]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x08701400..0x0870142F | 47 | 25 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `20000800c7001f0014001f00e4001e00feff0e00d2001200..` | `15000f00c700100025001900cf00090014000600cb000100..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#85.0.1@L5269 > tweaks.MusicPitchRando$.Ek | 129 | 0x0827CD40+4, 0x0827CD48+4, 0x0827CD50+4, 0x0827CD58+4, 0x0827CD60+4, 0x0827CD68+4, 0x0827CD70+4, 0x0827CD78+4, 0x0827CD80+4, 0x0827CD88+4, 0x0827CD90+4, 0x0827CD98+4, ... (21 more) | muteBGM |

Same byte written by both tools: order A 0 ranges; order B 0 ranges.

Song table: 32 of the 32 songs Fuse's MusicPitchRando parses are repointed by the QoL (e.g. #1 0x084BFB4C -> 0x0827DCB0, #2 0x084C07E4 -> 0x0827DCB0, #3 0x084BE21C -> 0x0827DCB0); MusicPitchRando writes: A 0, B 0.

#### obfPickups+qol:CopperSoul (All bosses) (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **30 differing bytes in 2 ranges**; by category: overlap (last writer wins) 2, checksum-display 28.
ChecksumDisplay: F hash 0x33FA8F67 (re-impl matches); A table bytes == F: true; B hash 0x98B6EB7B (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[9,18],[224,9],[26,21],[212,17],[25,9],[224,-1],[16,6],[207,4],[-1,16],[202,12],[28,20],[204,9]]`; B: `[[22,23],[221,27],[20,27],[226,7],[15,21],[223,0],[21,-4],[224,11],[3,-8],[225,4],[18,10],[227,13]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x085211E2..0x085211E7 | 5 | 2 | overlap (last writer wins) | A: - / B: Zt#69.1@L5137 > tweaks.PickupsEncode$.ep | requireKillingAllPreGrahamBosses | `0700370002` | `e90037004e` |
| 0x08701400..0x0870142F | 47 | 28 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `09001200e00009001a001500d400110019000900e000ffff..` | `16001700dd001b0014001b00e20007000f001500df000000..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#69.1@L5137 > tweaks.PickupsEncode$.ep | 6 | 0x085211E1+2, 0x085211E4+4 | requireKillingAllPreGrahamBosses |

QoL reads in order A: soulBans: read 1164 B (0x080F3434+736, 0x080F37C8+286, 0x080F3954+142), of which Fuse-written 0

Same byte written by both tools: order A 0 ranges; order B 2 ranges.

#### palette=Mode1.5+qol:Shanoa+Doppelganger (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **27 differing bytes in 1 ranges**; by category: checksum-display 27.
ChecksumDisplay: F hash 0x52C9272C (re-impl matches); A table bytes == F: true; B hash 0x9E6DAF14 (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[32,8],[199,31],[20,31],[228,30],[-2,14],[210,18],[4,8],[196,-6],[28,19],[211,17],[37,22],[194,8]]`; B: `[[10,23],[208,18],[30,25],[211,20],[36,-5],[214,6],[28,10],[207,12],[38,2],[201,16],[20,0],[213,18]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x08701400..0x0870142F | 47 | 27 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `20000800c7001f0014001f00e4001e00feff0e00d2001200..` | `0a001700d00012001e001900d30014002400fbffd6000600..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#38.1@L4951 | 135124 | 0x08189590+3944, 0x0818E76C+7576, 0x08190508+6292, 0x08192018+1264, 0x0819250C+2440, 0x081932FC+4624, 0x08194510+8192, 0x08196514+2468, 0x081971F4+4896, 0x08198518+8192, 0x0819A51C+8192, 0x0819C520+8192, ... (22 more) | playAsShanoa |

Same byte written by both tools: order A 0 ranges; order B 0 ranges.

#### SGLive2025_StatSpiral+qol:CopperSoul (fill P)

A (Fuse->QoL) vs B (QoL->Fuse): **25 differing bytes in 2 ranges**; by category: overlap (last writer wins) 2, checksum-display 23.
ChecksumDisplay: F hash 0xF07004ED (re-impl matches); A table bytes == F: true; B hash 0x11358DF1 (re-impl matches), B pairs == F pairs: false, B code+hook == F: true. Pairs F/A: `[[17,9],[224,27],[29,29],[210,15],[8,7],[199,-4],[29,6],[218,12],[30,13],[192,13],[25,7],[216,21]]`; B: `[[9,13],[224,18],[32,10],[202,16],[34,13],[228,-4],[27,-4],[223,6],[32,23],[213,20],[22,1],[195,2]]`.
Fuse statement errors (synthetic data) A: L4951; B: L4951; same generation log: true.

| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |
|---|---|---|---|---|---|---|---|
| 0x085211E2..0x085211E7 | 5 | 2 | overlap (last writer wins) | A: - / B: Zt#69.1@L5137 > tweaks.PickupsEncode$.ep | requireKillingAllPreGrahamBosses | `0700370002` | `da00370089` |
| 0x08701400..0x0870142F | 47 | 23 | checksum-display | Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc | - | `11000900e0001b001d001d00d2000f0008000700c700fcff..` | `09000d00e000120020000a00ca00100022000d00e400fcff..` |

Fuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all 8388608 bytes):

| Fuse stage | bytes | ranges | QoL feature(s) |
|---|---|---|---|
| Zt#69.1@L5137 > tweaks.PickupsEncode$.ep | 6 | 0x085211E1+2, 0x085211E4+4 | requireKillingAllPreGrahamBosses |

QoL reads in order A: soulBans: read 1164 B (0x080F3434+736, 0x080F37C8+286, 0x080F3954+142), of which Fuse-written 0

Same byte written by both tools: order A 0 ranges; order B 2 ranges.

### A.2 Differing ranges present (overlapping) under both fills

* defaults: 1 of 1/1 ranges (P,Q): 0x08701400..0x0870142F
* CopperSoul2026+qol:CopperSoul: 1 of 1/1 ranges (P,Q): 0x08701400..0x08701430
* CopperSoul2024+qol:CopperSoul: 1 of 1/1 ranges (P,Q): 0x08701400..0x08701430
* IronSoul+qol:IronSoul: 1 of 1/1 ranges (P,Q): 0x08701400..0x0870142F
* CopperSoul2026+qol:IronSoul (weaponstat + weapon bans): 9 of 11/11 ranges (P,Q): 0x08506D8C..0x08506D9D, 0x08506DA4..0x08506DB1, 0x08506DB8..0x08506DCD, 0x08506DD4..0x08506DD9, 0x08506DE0..0x08506DE1, 0x08506DE8..0x08506DF1, 0x08506DF8..0x08506E0D, 0x08701400..0x08701430, 0x0870E136..0x0870E334
* weaponstat=Random+qol:IronSoul: 8 of 8/8 ranges (P,Q): 0x08506DC0..0x08506DCD, 0x08506DD4..0x08506DE5, 0x08506DF0..0x08506E0D, 0x08701400..0x08701430, 0x0870E112..0x0870E11E, 0x0870E18E..0x0870E199, 0x0870E19E..0x0870E1AD, 0x0870E222..0x0870E370
* music=RandomSafe+qol:muteBGM: 1 of 1/1 ranges (P,Q): 0x08701400..0x0870142F
* obfPickups+qol:CopperSoul (All bosses): 2 of 2/2 ranges (P,Q): 0x085211E2..0x085211E7, 0x08701400..0x0870142F
* palette=Mode1.5+qol:Shanoa+Doppelganger: 1 of 1/1 ranges (P,Q): 0x08701400..0x0870142F
* SGLive2025_StatSpiral+qol:CopperSoul: 2 of 2/2 ranges (P,Q): 0x085211E2..0x085211E7, 0x08701400..0x0870142F
<!-- combo-oracle:end -->
