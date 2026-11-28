# Fuse randomizer: every ROM patch, the two C linkers (relink), and IPS

Subject: Fuse's "Aria of Sorrow Randomizer 2" (https://aosrando.surge.sh/, page version `20260531` = changelog Update 99), Castlevania: Aria of Sorrow (GBA, USA).
**Page version `20260913`** (the beta this site runs since 2026-10-24, changelog Update 102). Which version each section describes:
* **`20260531` record: sections 0-4, 8 and 10 and Appendix A.** The runtime write trace and everything taken from it (`Zt#` labels, method and function names, allocator addresses, counts such as the 136 traced configurations) and their line numbers, which refer to the pretty copy of the `20260531` bundle (`research/fuse-20260531/aosrando-opt-bundle.js` through js-beautify `{indent_size: 2}`; that copy is not kept in the project). Notes inside them that name `20260913` are current.
* **`20260913`: sections 5, 6 (6.1-6.7), 7 and 11.** Minified names, module numbers and line numbers of the current `research/pretty/fuse.js`; section 11 lists everything `20260913` changes in the ROM.
* Section 9 gives the commands of the current tools.

Machine-readable twin: `docs/re/fuse-rom-usage.json` (free-space regions and every patched range, with option attribution; it holds the `20260531` trace until the golden run regenerates it with `golden-run.js --update-rom-usage`).
Sibling documents: `docs/re/fuse-settings.md` (option keys, presets), `docs/re/fuse-pipeline.md` (click handler, stage order, IPS semantics tests). This document does not repeat those; it adds what each stage writes into the ROM and how the linkers work.

## 0. TL;DR

* Fuse patches the ROM in four ways (all VERIFIED at runtime unless stated):
  1. **Assembled Thumb patches.** An in-bundle Thumb assembler (`armthumb.ArmContext`, functions `Wu`/`Nu`/`Yu`/`rC`/`hC`/... at pretty/fuse.js 9499-9680) emits hook stubs at vanilla addresses (`ldr rX,=target ; bx rX ; .word`, 8 or 10 bytes; some use `mov pc,rX`) and code blocks in free space. 202 distinct assembled blocks (193 origins, 55 of them hook sites at vanilla addresses) were captured across the 136 traced configurations.
  2. **Direct byte/half/word writes** (`hs.Zc/Qe/Eb`, pretty 13321-13342): single-op patches (NOP, `b`, constant changes), pointers, and data-table rewrites (enemy table `0x080E9644`, item entities, door records, shop list, font).
  3. **AppendLink of built-in ELF objects** m17-m22 (Fuse's own C fixes; m17-m23 in 20260913, section 5) into free space, with `append redirect` long jumps at vanilla addresses.
  4. **User patches**: IPS (before or after randomization) or, exclusively, a relink set of `.o`/`.tar` objects processed by the **ReplaceLink** relinker, which re-lays the whole vanilla ROM.
* All of Fuse's free space is at fixed addresses `0x08651200`-`0x087ABFFF` (26 regions, section 3). The last region, `0x0870F000`-`0x087ABFFF`, is a `gbautils.RomAllocator` whose contents move depending on which features run.
* **QoL conflict at `0x080D7080`**: that is Fuse's `LevelExperiance$` hook for `levelexp=BossLevels4/BossLevels6`, an 8-byte stub `00 48 00 47 05 D0 70 08` (`ldr r0,[pc,#0]; bx r0; .word 0x0870D005`) jumping to the boss-level code at `0x0870D004` (VERIFIED runtime). CopperSoul2024 and CopperSoul2026 both use `levelexp=BossLevels6` (fuse-settings.json), which is why the CopperSoul QoL author hit it (Discord #iron-soul, dacoyaqi 2025-06-02: "initially there was a conflict at 080D7080 that i ended up just moving a few bytes up").
* The relinker re-lays code `[0x080000C0,0x080E0334)` and data `[0x080E0334,0x086511E8)`; all vanilla data and Fuse's whole free-space area shift by the code growth; Fuse follows via `RelinkRebaseConfig`. addrlist-a (m23; m24 in 20260913) = 22 896 BL sites, addrlist-b (m24; m25 in 20260913) = 36 384 ROM-pointer locations (section 6.7).
* Latent Fuse bug (addresses VERIFIED with the relink probe): ReplaceLink appends symbol lists and object data at the new end of vanilla data, which is exactly where the rebase maps `0x086511E8`; DoubleChaos's free-space base `0x08651200` is only 0x18 bytes later, so a relink set appending more than 24 bytes collides with `chaos=Double` (section 6.6).
* IPS only (no BPS/UPS). "Before" patches are applied to the input ROM before randomization (Fuse overwrites what it patches and reads vanilla tables from the patched ROM); "After" patches are applied last and can clobber Fuse. IPS and relink are mutually exclusive in the UI.

## 1. Method, tools, confidence legend

* **No game ROM exists in this project and none was downloaded.** All runtime results come from synthetic 8 MiB buffers.
* `tools/re/fuse-rom-writes.js` (new) runs the original bundle in a `node:vm` context with the same one-line accessor hook as `tools/re/fuse-headless.js`, wraps the ROM's backing `Int8Array` in a Proxy (logs every element write and every `set()` bulk copy), wraps all methods of `aosrando.tweaks.*`, `armthumb.elf32.*`, `gbautils.RomAllocator` and the randomizer/router classes (attribution labels), wraps `Wu` (assembler output: origin + length), `ic`/`rc` (allocator), and re-compiles `Randomizer.randomize` (`Zt`, pretty 1929-5270) from its own source with every statement / sequence element / `cond || (a,b,c)` element wrapped in try/catch and labelled `Zt#<path>@L<pretty line>` (`[DEBUG-CONTINUE]`; needed because stages that follow vanilla pointers crash on random data). Every caught exception is reported.
* `sweep` ran the default settings, **every non-default value of every option** and **all 30 presets** (136 configurations), each on two different synthetic fills (A, B). An address written under both fills is "fixed"; one written only under one fill is data-dependent. `[DEBUG-SYNTH]` the item-location entity type bytes are pre-set to the pickup type (same trick as `fuse-headless.js --debug-synth-item-entities`) so the item write-back stage completes; a third fill `P` (every addrlist-b pointer location made to point inside the ROM) was used for `hidePickups`.
* `tools/re/fuse-patch-catalog.js` turns a sweep into a per-label catalogue and Thumb listings; `tools/re/fuse-rom-usage-build.js` builds `docs/re/fuse-rom-usage.json`; `tools/re/thumb-disasm.js` (new ARMv4T Thumb disassembler), `tools/re/elf-dump.js` (ELF/tar dumper with disassembly), `tools/re/fuse-relink-probe.js` (runs Fuse's real relinker through the real UI on a relink-consistent synthetic ROM), `tools/re/fuse-static-addrs.js` (static list of every ROM-address constant per tweak class).
* Labels: **VERIFIED** = observed by running the original code (runtime trace, listing, probe) or unambiguous code reading (marked "code"); **INFERRED** = interpretation (purpose of a hook, meaning of a field) or code reading of a stage that could not run on synthetic data.
* Line numbers refer to `research/pretty/fuse.js` (in the `20260531` sections, to the pretty copy of that bundle; see the version note at the top). Addresses are GBA bus addresses; file offset = address - 0x08000000.

Stages that **could not complete** on synthetic data, so their writes are documented from code (section 4.4): EnemyRandomizer (`enemy`), EnemyGuarenteeSoul (`soulGuaren`), DoorRandomizer (`area=DoorRandom`), WeaponStatRando (`weaponstat`), PaletteRando (`palette`), MusicPitchRando (`music`), DoubleChaos list copy (`chaos=Double`, partial), PickupsEncode entity encoding (`obfPickups`, partial), the Dracula-soul book texts (always, partial), HidePickups icon tiles (pointer-dependent). Everything else ran to completion. *(Gap G1: all of these now complete on the structure-sane synthetic world of `tools/re/golden-synth-world.js`. See the resolution note under 4.4.)*

## 2. How Fuse writes the ROM (primitives)

| Primitive | What it does | Evidence |
|---|---|---|
| `t.w(addr)` / `$s(xs(), addr, t) = 0x7FFFFFF & t.w(addr)` | Rebase an address. Normal runs use `ShiftRebaseConfig(0x080000C0, 0x086511E8, 0x080000C0)` = identity (`vs().Kz`, pretty 9164-9166, 16914, 17574). After a relink it is `RelinkRebaseConfig(converter)` (17568). Every hard-coded address in the tweaks goes through this | VERIFIED |
| `new hs(rom, off).Zc(b)/.Qe(h)/.Eb(w)` | write u8 / u16 LE / u32 LE (`ByteArrayUtils$ByteArraySelection`, 13321-13342); `.Hb()/.ee()/.pg()` read | VERIFIED |
| `new Ou(prog)` + `Wu(prog, rom, base)` | Thumb assembler (`armthumb.ArmContext`, 9499-9530). `Nu(n, org)` sets origin, `Yu` emits a halfword (`Yu(n,18112)` = `0x46C0` NOP), `Ku` = `movs`, `rC` = `ldr Rd,=label` with literal pool, `hC` = `bx`, `AC` = `bl`, `lC` = `b` to absolute, `Hu` = align+pool, `Uu` = label, `Xu` = `.word`, `Lu` = size. `Wu` copies the assembled bytes to `org & 0x1FFFFFF` with `System.arraycopy` (9531-9545). Error strings: "Patch must have a valid virtual target address", "Label X not found for reloc", "Cannot use BL without a start offset set" | VERIFIED |
| Hook stub shape | `Nu(n, t.w(site)); rC(n, rX, label); hC(n, rX); Hu(n); Uu(n,label); Xu(n, 1 OR t.w(code))` = `ldr rX,[pc,#0]; bx rX; .word code+1` (8 bytes when the site is 4-aligned, `ldr rX,[pc,#4]; bx rX; 0000; .word` = 10 bytes otherwise). Some stubs use `mov pc, rX` (`0x4687/0x468F/0x46A7`) instead of `bx` | VERIFIED (listing) |
| `bC(yC(), rom, objs, start, rebase.hp(), extraSyms)` | AppendLink (section 6) | VERIFIED |
| `new ec(t.w(0x0870F000), 0x9D000)` | `gbautils.RomAllocator`: `rc(a)` = current end rounded up to 4, `ic(a, start, len, name)` reserves (pretty 10296-10320). Created once per randomization (`Zt`, 1947) | VERIFIED |

## 3. Free space owned by Fuse

Vanilla data ends at `0x086511E8` (`ReplaceLink$GameConfig.tm`, pretty 547; same constant in `ShiftRebaseConfig`, 9165). Everything Fuse appends lives above that, at **fixed base addresses hard-coded per tweak** (one `t.w(base)` per class, extracted by `tools/re/fuse-static-addrs.js`) plus one allocator. "Observed end" is the highest byte written in any of the 136 traced configurations (VERIFIED); a region's slot ends where the next base starts (layout INFERRED from the constants: Fuse never checks these bounds).

| Region | Size | Used by | Gate (option) | Observed end of use | Evidence (pretty line of the base constant) |
|---|---|---|---|---|---|
| `0x08651200`-`0x086FEFFF` | 0xADE00 | DoubleChaos relocated chaos-room entity lists (`Yo.BS`) | chaos=Double | not observable (stage needs real room data) | L8519 |
| `0x086FF000`-`0x086FFFFF` | 0x1000 | StartTeleport code (92 B) | telestart | `0x086FF05C` | L13199 |
| `0x08700000`-`0x08700BFF` | 0xC00 | ShopSouls tables + code (`Ja`, `Qa`) | shopSouls≠Vanilla | `0x08700398` | L8934 |
| `0x08700C00`-`0x08700FFF` | 0x400 | CharInitHook code (28-92 B depending on options) | startshop / startacc / backdash / startyellow | `0x08700C5C` | L11361 |
| `0x08701000`-`0x087013FF` | 0x400 | RequireAllSouls code (60 B) | reqallsouls | `0x0870103C` | L12704 |
| `0x08701400`-`0x087017FF` | 0x400 | ChecksumDisplay: 12 x (u16,u16) table (48 B) + code (84 B) | always | `0x08701484` | L11395 |
| `0x08701800`-`0x08701FFF` | 0x800 | WrongWarpReset code (80 B) | noww | `0x08701850` | L13284 |
| `0x08702000`-`0x087023FF` | 0x400 | PickupsEncode: 256-byte random key table + code (348 B) | obfPickups | `0x0870215C` | L12666 |
| `0x08702400`-`0x087027FF` | 0x400 | MajorCounter (soul compass) tables + code (~435 B, size depends on area data) | majctr | `0x087025B0` | L12235 |
| `0x08702800`-`0x08702BFF` | 0x400 | BaloreKnockback (big toss) code (136-188 B) | bigtoss | `0x087028BC` | L11147 (`e.w(141568e3)`) |
| `0x08702C00`-`0x08703FFF` | 0x1400 | EnemyGuarenteeSoul tables + code | soulGuaren | not observable | L11500 |
| `0x08704000`-`0x08707FFF` | 0x4000 | EnemyStatRando: new enemy name / description strings | enemystat | `0x08704778` | L11597 |
| `0x08708000`-`0x0870A3FF` | 0x2400 | Grahm "SoulBossObjectives" check code (48 B) | grahm=SoulBossObjectives | `0x08708038` | L4952 |
| `0x0870A400`-`0x0870A7FF` | 0x400 | ChaosEyeRespawn code (132 B) | eyes | `0x0870A484` | L11309 |
| `0x0870A800`-`0x0870ABFF` | 0x400 | HidePickups code (28 B) | hidePickups | `0x0870A81C` (fill P) | L12106 |
| `0x0870AC00`-`0x0870ADFF` | 0x200 | WoodenDoorFailsafe code (88 B) | always | `0x0870AC58` | L13246 |
| `0x0870AE00`-`0x0870AFFF` | 0x200 | BuerBaelFix code (196 B) | always | `0x0870AEC4` | L11243 |
| `0x0870B000`-`0x0870B1FF` | 0x200 | DropOnceOnly code (64 B) | dropOnce | `0x0870B040` | L11469 |
| `0x0870B200`-`0x0870B3FF` | 0x200 | BonePillarFix code (24 B) | always | `0x0870B218` | L11219 |
| `0x0870B400`-`0x0870B5FF` | 0x200 | MinotaurFix code (44 B) | always | `0x0870B42C` | L12400 |
| `0x0870B600`-`0x0870B7FF` | 0x200 | FlameSpawnFix = AppendLink of m21 `entity_snap_ground` (220 B) | always | `0x0870B6DC` | L11904 |
| `0x0870B800`-`0x0870CFFF` | 0x1800 | GraphicsAllocFixes wrappers (71 wrappers) | always | `0x0870CBBC` | L11937 |
| `0x0870D000`-`0x0870DBFF` | 0xC00 | LevelExperiance (BossLevels) code | levelexp=BossLevels4/6 | `0x0870D094` | L12142 |
| `0x0870DC00`-`0x0870DFFF` | 0x400 | TempHitboxFix = AppendLink of m20 `engine_platform_register` (104 B) | always | `0x0870DC68` | L13230 |
| `0x0870E000`-`0x0870EFFF` | 0x1000 | WeaponStatRando new icon graphics / palettes | weaponstat | not observable | L5160 |
| `0x0870F000`-`0x087ABFFF` | 0x9D000 | `gbautils.RomAllocator(0x0870F000, 0x9D000)`: AppendLink of m19, m17, m22, m18 and their assembled helpers, packed in call order | enemy / enemystat / always | `0x0870F314` | L1947 |

**Allocator layout depends on the options** (VERIFIED by the sweep): default settings put NemesisFix (m18, 100 B code + stubs, 184 B written) at `0x0870F000`; with `enemy≠Vanilla` PickupReserveSlots (m19 + 5 helper blocks, 552 B) takes `0x0870F000`, MinotaurFakeOut (m17) follows at `0x0870F228`, and NemesisFix moves to `0x0870F25C`; with `enemystat≠Vanilla` EnemyNamePopup (m22 + helper, 84 B) is placed before NemesisFix. Allocation order = call order in `Zt` (2199 before 5143 before 5263).

Facts that matter for coexistence:

* Fuse never reads back free space, never checks that it is empty, and writes the same addresses on every run (except the allocator). Any other patch using `0x08651200`-`0x087ABFFF` collides with Fuse. The Shanoa/QoL author's data block at `0x087AC000` ("7ac0 -> taco", Discord #iron-soul line 6722) starts exactly at the end of Fuse's allocator.
* `0x086511E8`-`0x086511FF` (24 bytes) is unused by Fuse but is where ReplaceLink puts symbol lists (section 6.6). The Reprise hack reportedly uses `0x08651170`-`0x086556B0` (Discord line 6716), which overlaps both the end of vanilla data and DoubleChaos's base (INFERRED from the Discord statement; not verified).
* Above `0x087AC000` Fuse writes nothing. Nothing is written beyond 8 MiB unless a relink patch grows the image.

## 4. Catalogue of ROM modifications

Format of the tables: **Site** = vanilla address(es) changed (file offset = address - 0x08000000); **Bytes** = bytes written (from the runtime trace, fill A, seed 0; `..` = see listing); **Code** = free-space block. Every row is VERIFIED by runtime trace unless marked otherwise; "purpose" text is INFERRED from class names, the changelog (research/fuse-data/changelog.txt) and the disassembly.

### 4.1 Always applied (no option)

| # | Feature (class) | Zt stage | Site(s) and bytes | Code / data | Purpose and notes | Evidence |
|---|---|---|---|---|---|---|
| A1 | Item placement write-back | `Zt#34` L4927 | 118 item-location entities in room entity data `0x085109DE`-`0x08523DC4`: entity +6 (u8 item kind) and +10 (u16 item id); if the entity type (+5) is not 4 (pickup) Fuse also sets +5 := 4 and +8 := a new pickup flag from 160..191 | - | Places the randomized items. Locations come from `Pm().oi[*].yz` (logic data), not from ROM pointers, so addresses are fixed; with real data more fields (+5, +8) may be written than in the synthetic trace | 4927-4931 |
| A2 | Enemy item drops (`EnemyDrops`) | `Zt#44.2` L5022 | enemy table `0x080E9644` + 0x24*i, field +8..+0xB (two u16 item ids) for 113 enemies: `0x080E964C`..`0x080EA610` | - | Randomized enemy item drops ("Enemy index: N set to item %03x") | 5022-5085 |
| A3 | Dracula souls + Grahm check | `Zt#38.1` L4951 | soul ids at `0x080D4CF0`, `0x080D4CF6`, `0x080D4CFC` (u8 each); Grahm variant code at `0x080D4CEA`-`0x080D4D06` and word `0x080D4D1C` (see 4.2 `grahm`) | `0x08708000` (SoulBossObjectives only) | The 3 souls (bullet `0x501+rand(55)`, guardian `0x604+rand(21)`, enchanted `0x703+rand(33)`) Dracula requires. The book texts that name them are rewritten in place through string table `0x08506B38` entries 374-376 (not observable, 4.4) | 1947-1954, 4951-5001 |
| A4 | StartingSoulRandomize | `Zt#38.3` L5001 | `0x0805D006` (u8 = soul id-1), `0x0805D014` (u8 = soul id) | - | Random starting soul ("Set starting soul: ") | 13221-13225 |
| A5 | Blocking-mail price | `Zt#42.1` L5016 | `0x08506580` u32 := 57300 (`D4 DF 00 00`) | - | Entity 0x417 record (table `0x085063B0`, 20-byte records) +4; "Unable to find blocking mail ??" if absent | 5016-5018, 9431-9436 |
| A6 | ShopRando (Hammer shop) | `Zt#44.1` L5021 | `0x080673D6` (26 B code: `02 23 0B 40 04 21 C8 40 18 43 10 70` + 7 NOPs), `0x08067480` and `0x080674EC` (u32 pointers := `0x08526C68`), new shop list at `0x08526C04` (116 B) | - | Hammer's shop contents/upgrades randomized (Update 1). With shopSouls see 4.2 | 12748-13171 |
| A7 | Anti-manip | `Zt#48.0` L5093 | `0x080041A4` u32 := `rng.next(32)` | - | "Anti-manip implemented" (Update 1). Different per seed | 5092-5093 |
| A8 | RoomPatches | `Zt#50.1` L5106 | `0x081386B8`=00, `0x081386D8`=D5, `0x081386F8`=D7, `0x08138718`=E7, `0x0815088E`-`0x08150890`=85 00 86 | - | Anti-softlock map edits (Update 8, Headhunter and Balore rooms) | 12729-12733, 8810-8908 |
| A9 | CutsceneSkip | `Zt#50.3` L5106 | `0x0805B56C` = `03 20` (`movs r0,#3`) | - | INFERRED: forces a cutscene state | 11439-11447 |
| A10 | ChaosRingSpawnFix | `Zt#61.1` L5125 | `0x0800F48C` = `C0 46` (NOP) | - | INFERRED: lets the Chaos Ring pickup spawn | 11347-11354 |
| A11 | WoodenDoorFailsafe | `Zt#81.2` L5263 | `0x0804DC24` 8 B stub -> `0x0870AC01`; `0x0804DC74` 8 B stub -> `0x0870AC19` | `0x0870AC00`-`0x0870AC57` | Door failsafe (Update 64): on door trigger store 240 (frames) at door entity +0xB; each frame decrement; at 0 clear `0x0200042C` bits 0x101 and set `0x0200A074` bit 1 (unlocks movement) | 13245-13280, listing |
| A12 | BuerBaelFix | `Zt#81.4` L5263 | 4 stubs: `0x080CC316` (10 B), `0x080CD2A0` (8 B), `0x080CB9C4` (8 B), `0x080CC696` (10 B) | `0x0870AE00`-`0x0870AEC3` (4 blocks) | Vanilla crash fixes in the Buer/Bael enemy code (Update 64 "Fixed 5 vanilla crashes"): checks entity state (+0xA == 3) and a negative pointer field (+0x18 < 0) before continuing; calls `0x08000E14` (free entity, INFERRED) | 11242-11305 |
| A13 | SkeletonFix | `Zt#81.6` L5263 | `0x080C39B0` = `0A E0` (`b 0x080C39C8`) | - | Skips a crashing path (Update 64, INFERRED) | 13179-13187 |
| A14 | BonePillarFix | `Zt#81.8` L5263 | `0x080B3D3C` stub -> `0x0870B201` | `0x0870B200`-`0x0870B217` | Bone Pillar lock-up fix (Update 65/66): counter at entity +0x30 decremented, sets a flag on stack when it reaches 0 | 11218-11234 |
| A15 | MinotaurFix | `Zt#81.10` L5263 | `0x080B0248` stub -> `0x0870B401`; `0x080B0716` = `07 E0` (`b 0x080B0728`) | `0x0870B400`-`0x0870B42B` | Minotaur phantom axe hitbox / memory corruption fix (Update 71/94): checks owner state (+0xA == 6) before touching the axe | 12399-12420 |
| A16 | GraphicsAllocFixes | `Zt#81.12` L5263 | 71 function pointers replaced: 55 entries of the table at `0x080E15A8` + 0x10*k (`0x080E15A8`..`0x080E190B`), 6 consecutive pointers `0x084F124C`-`0x084F1263`, and 10 literal-pool words `0x080270C0`, `0x08028974`, `0x08028E58`, `0x08029518`, `0x0802986C`, `0x0802A09C`, `0x0802A9A0`, `0x0802B2BC`, `0x0802C0B4`, `0x0802CD24`; plus `0x08039424` u32 := `0x0000FFF2` | `0x0870B800`-`0x0870CBBB`: `bx r1` helper + 71 wrappers (6 x 60 B for the `0x084F124C` pointers, 64 x 72 B, 1 x 80 B) | Graphics-slot fixes (Update 72/75; fusecv's explanation, Discord line 4210-4222): each wrapper calls the original red-soul attack destructor (pointer read from the vanilla table, so wrapper content depends on the ROM) and then frees the graphics slot (`0x0803B980`) if it is one of the valuable slots < 12 and unused | 11935-12102 |
| A17 | FlameSpawnFix (m21) | `Zt#81.14` L5263 | `0x0806AF98` = `00 49 08 47 01 B6 70 08` (redirect R1 -> `0x0870B601`) | m21 `.text` at `0x0870B600` (220 B) | Flame pathing / snap-to-ground replacement of `0x0806AF98`-`0x0806B04A` (Update 72/82/83) | 11903-11913 |
| A18 | TempHitboxFix (m20) | `Zt#81.16` L5263 | `0x08021278` = `00 4A 10 47 01 DC 70 08` (redirect R2 -> `0x0870DC01`) | m20 `.text` at `0x0870DC00` (104 B) | Temporary platform register filter (Update 82): only registers platforms within +-0x800000 (subpixel) of the player and < 8 entries | 13228-13237 |
| A19 | MovingPlatformFix | `Zt#81.18` L5263 | `0x080573CA` = `C0 46`, `0x0805778E` = `C0 46` | - | Platform off-by-one / spawn with glitched graphics (Update 72, INFERRED) | 12423-12432 |
| A20 | MimicLagFix | `Zt#81.20` L5263 | `0x08099024` = `0E E0` (`b 0x08099044`) | - | Mimic lag fix (Update 86). Skipped if the address range was deleted by a relink (`iB` returns None) | 12368-12378 |
| A21 | NemesisFix (m18) | `Zt#81.22` L5263 | `0x080C7B54` = `00 49 08 47 29 F0 70 08` (redirect R1 -> `0x0870F029` in default runs) | m18 `.text` (100 B) in the allocator | Nemesis particle fix (Update 98): replacement of `0x080C7B54`-`0x080C7B9B` that only stores particle slots when spawning succeeded | 12518-12533 |
| A22 | ChecksumDisplay | `Zt#85.1` L5269 (last) | `0x080064E8` stub -> `0x08701431` | `0x08701400` 12 pairs of s16 (from `kv(checksum(romOut))`), code `0x08701430`-`0x08701483` | Name-entry checksum (Update 47): draws 12 icons at positions from the table. Computed from the ROM *before* IPS "After" patches (INFERRED from order) | 11394-11436 |
| A23 | Enemy soul shuffle | `Zt#36` L4934 | enemy table +0x17..+0x18 (soul id, rarity) of 110 entries, `0x080E965B`..`0x080EA5B2` | - | Default `souldrop=Random`; absent with `souldrop=Vanilla` (so it is option-dependent, listed here because it is on by default) | 4934-4947 |

### 4.2 Option-triggered

Option keys and values as in `docs/re/fuse-settings.md`. "Presets" = presets whose sweep run produced the same writes.

| Option = value | Feature (class) | Zt stage | Site(s) and bytes | Code / data | Notes | Evidence |
|---|---|---|---|---|---|---|
| area = AreaRandom / AreaRandomLite | AreaRandomizer | `Zt#12` L2003 | 68 door-record ranges in `0x0850F1C4`..`0x0852187E` (per door: 4 bytes at +0 and 8 bytes at +6; field meaning INFERRED: destination pointer and coordinates) | - | Area door pairing. Door records are reached through logic-graph data, addresses fixed; values from the ROM | 2003-2077 |
| area = DoorRandom | DoorRandomizer | `Zt#20` L2205 | not observable (no writes on synthetic data) | - | 4.4 | 2203-2205 |
| boss = Dead-endShuffle | BossShuffle | `Zt#13` L2078 | 55 ranges in `0x08512ECC`..`0x0851F3D0` (door records + 2-byte fields) | - | Also adds a "malphas" requirement to `item_23`/`item_51` in the logic (1955-1994) | 2078-2158 |
| enemy ≠ Vanilla | EnemyRandomizer | `Zt#16.0` | not observable (4.4) | - | room enemy entities | 2199 |
| enemy ≠ Vanilla | PickupReserveSlots (m19) | `Zt#16.1` | `0x0800F238` (`22 49 08 47` = `ldr r1,[pc,#136]; bx r1`) + its literal `0x0800F2C4` (u32 -> code); stubs `0x0800F36C` (8 B), `0x0800F6E0` (8 B), `0x080448DA` (10 B) | allocator: m19 `.text` (416 B) + 4 helper blocks (`0x0870F1A0`-`0x0870F227`) | Item-location anti-despawn (Update 90-93). m19 functions `reserve_pickup_slots`, `reserve_open_up_lower_slot`, `reserv_open_up_slots`, `reserve_cannister_break` | 12595-12662 |
| enemy ≠ Vanilla | MinotaurFakeOut (m17) | `Zt#16.2` | enemy #21 (Minotaur) init pointer `0x080E9938` := m17 `minotaur_fake_out_init` | allocator: m17 `.text` (52 B) at `0x0870F228` (with enemy rando) | Update 95: re-introduces the rare Minotaur freeze-up on purpose; extra symbol `old_minotaur_init_func` = original pointer read from `0x080E9938` | 12381-12396 |
| soulGuaren = true | EnemyGuarenteeSoul | `Zt#18` L2202 | not observable; code reading: stub at `0x080684EC` (8 B, `ldr r2`) returning to `0x080684F4`/`0x0806852C` | `0x08702C00`: 110-entry enemy table + code | 4.4 | 11499-11544 |
| souldrop = Vanilla | (removes A23) | - | - | - | - | 4932-4934 |
| souldroprate = Always | EnemySoulDropAlways | `Zt#38.0.1` L4950 | `0x080684F0` = `C0 46` (NOP) | - | Soul drop check removed | 11585-11592 |
| grahm = BookSouls (default) | Grahm check | `Zt#38.1` | (only the soul ids of A3) | - | vanilla book-soul check kept | 4951-4970 |
| grahm = NoCheck | Grahm check | `Zt#38.1` | `0x080D4CEC` = `0B E0` (`b 0x080D4D06`, skips the check) | - | check skipped | 4963 |
| grahm = AllBosses | Grahm check | `Zt#38.1` | `0x080D4CEC`-`0x080D4D05`: `movs r1,#0x9C; movs r0,#0x72; lsls r1,#8; orrs r1,r0; ldr r0,[r3]; ands r0,r1; cmp r0,r1; bne 0x080D4D0E; nop x5`; `0x080D4D1C` u32 := 894 | - | all-bosses mask 0x9C72 | 4955-4962 |
| grahm = SoulBossObjectives | Grahm check | `Zt#38.1` | `0x080D4CEA` = `08 47` (`bx r1`); `0x080D4D1C` u32 := `0x08708001` | `0x08708000`-`0x08708037` (checks 1-2 chosen boss flags, mask logged "Boss flag mask: 0x%04X") | Also adds logic triggers "Added trigger: t:..." | 2159-2196, 4963-4985 |
| startshop / startacc / backdash / startyellow (any non-default) | CharInitHook | `Zt#42.0.1` L5015 | `0x080145E4` = `00 48 87 46 00 0C 70 08` (`ldr r0,=0x08700C00; mov pc,r0`) | `0x08700C00` (28-92 B) | New-game init: cutscene flags `0x02000340`, bullet soul inventory `0x0201331C`/selection `0x02013269`, gold `0x02013290` (Unlocked30k/3k), accessory `0x020132EF+id`, backdash ability `0x02013392`, yellow soul `0x0201336E+`; returns to `0x080145EC` | 11357-11391 |
| shopprice ≠ Vanilla | ShopPriceRando | `Zt#44.0.1` | prices in item tables (observed `0x08506130`, `0x08506ECC`; data-dependent count) | - | 4.4 | 12736-12745 |
| shopSouls ≠ Vanilla (+ soulPrice) | ShopRando / ShopSouls | `Zt#44.1` | 9 stubs (`ldr rX,=code; mov pc,rX`, 8 B each): `0x08048888`, `0x08066BB0`, `0x08066C84`, `0x08066D60`, `0x08066D88`, `0x08066DE8`, `0x08066E00`, `0x08067120`, `0x080671A8` | `0x08700000`-`0x08700397`: soul shop entries (8 B each: u16 id, 0x17, type, u32 price = soulPrice) + 3 inventory pointers + 9 code blocks | fusecv: "when the shopping for souls patch is on I have like 15 hooks in that shopping code" (Discord line 5249) | 8933-9040, 12748-13171 |
| itemdroprate = Boosted | EnemyItemDropRate | `Zt#46T.1.1` L5090 | `0x0806859C` = `21 09` (`lsrs r1,r4,#4`) | - | Drop chance computation changed (Update 67) | 8565-8576 |
| startweap / startarm ≠ Vanilla | StartingEquiptment | `Zt#49` L5094 | weapon id `0x08014576` (u8), armor id `0x0801457E` (u8), `0x08014610` u32 := `0x000132B4`+weapon id, `0x08014614` u32 := `0x000132EF`+armor id | - | INFERRED: the u32s are inventory offsets (RAM `0x020132B4`/`0x020132EF` + id, same base as CharInitHook's accessory slot) | 5094-5105 |
| kicker = true | KickerPatch | `Zt#52.1` L5109 | `0x08017DB9` := `E0` (high byte of the halfword at `0x08017DB8`; INFERRED: conditional branch -> unconditional `b`) | - | Kicker without Malphas (Update 19) | 12128-12132 |
| levelexp = Lvl1 | LevelExperiance | `Zt#54.1` | `0x08033CDF` := `E0` (INFERRED: branch made unconditional) | - | levelling disabled | 12135-12160 |
| levelexp = Hard / Casual | LevelExperiance | `Zt#54.1` | `0x08033CD0`, `0x08033D82`, `0x08033E22` (u8) and `0x08033CD4`, `0x08033D86`, `0x08033E24` (u8): Hard = `80`/`18`, Casual = `00`/`01` (VERIFIED trace) | - | EXP curve constants (Update 25/31) | 12135-12140 |
| levelexp = BossLevels4 / BossLevels6 | LevelExperiance | `Zt#54.1` | `0x08033CC6` 10 B stub -> `0x0870D065`; `0x08033D78` = `A5 E7` (`b 0x08033CC6`); **`0x080D7080` = `00 48 00 47 05 D0 70 08`** (stub -> `0x0870D005`); `0x08044550` = `00 48 00 47 2D D0 70 08` (stub -> `0x0870D02D`) | `0x0870D000`-`0x0870D093`: `bx r1` helper, level-up check after soul pickup (`0x0870D004`), boss-defeat flag + level check (`0x0870D02C`), levels from bosses: BossLevels4 = popcount(bossflags `0x0200037E` & `0x9C72`)/2, BossLevels6 = popcount(flags & `0x9072`) (`0x0870D064`, VERIFIED listing) | Update 73/74. Presets: CopperSoul2024, CopperSoul2026 | 12146-12231 |
| mapassist = true | MapAssist | `Zt#56.1` L5115 | `0x080500A0` = `01 20 C0 46` (`movs r0,#1; nop`), `0x08010E3F` := `D0` | - | Devanj's "noob" patch: whole map + peeping eye always on (Update 32) | 12360-12365 |
| telestart = true | StartTeleport | `Zt#58.1` L5118 | `0x08000220` = `00 48 87 46 00 F0 6F 08` (`ldr r0,=0x086FF000; mov pc,r0`) | `0x086FF000`-`0x086FF05B` | L+Select teleports to the start room (Update 37). Uses labels "ReplacedAddress", "SleepLockAddress", "StartRoomAddress", "DestRoomAddress", "StartRoomCoords" | 13198-13213 |
| chaos = Double | DoubleChaos | `Zt#60` L5120 | pointers `0x08522AD0` and `0x08522BF0` (u32) := new entity lists | lists copied to `0x08651200`+ with duplicated chaos entities (12-byte entities) | partial on synthetic data (4.4) | 11450-11465 |
| chaos = Spiral | SpiralChaos | `Zt#60` | `0x080A45A4` u32 := 2731 (`AB 0A 00 00`), `0x080A45B4` u32 := -2730 (`56 F5 FF FF`), `0x080A460C` := `08`, `0x080A4662` := `B0` | - | Spiral chaos (originally fusecv's `aos_chaos2sp.ips`, Update 64). Presets IronSoul, CopperSoul2024/2026, SGLive2025_StatSpiral, ... | 13190-13195 |
| reqallsouls = true | RequireAllSouls | `Zt#63.1` L5128 | `0x0804E200` = `00 4B 18 47 01 10 70 08` | `0x08701000`-`0x0870103B`: INFERRED reading: when the current room (`[0x02000088]`) is `0x0852269C` and the player is inside a 80-px window, require flag `0x02000369` bit 0x10, else take the blocking path (`0x0804E285`) | Update 47 | 12703-12726 |
| noww = true | WrongWarpReset | `Zt#65.1` L5131 | `0x08010438` = `00 4A 10 47 01 18 70 08`, `0x0801044C` = `00 48 00 47 25 18 70 08` | `0x08701800`-`0x0870184F` | Block wrong warp (Update 47) | 13283-13318 |
| majctr = true | MajorCounter | `Zt#67` L5134 | `0x08042F2C` = `00 48 00 47 4D 25 70 08` (stub; target shifts with table size) | `0x08702400`: per-area major-check tables (82 B + 13 B list `0D 10 16 22 23 24 29 33 34 35 36 37 FF` + 332 B) and code | Soul compass / "countdown" next to the HP bar (Discord line 139) | 12234-12357 |
| obfPickups = true | PickupsEncode | `Zt#69.1` L5137 | `0x0800F346` = `00 47` (`bx r0`), `0x0800F394` u32 := `0x08702101` | `0x08702000`: 256 random bytes + decoder (92 B); every pickup entity of every room XOR-encoded (4.4) | Also an extra `next(32)` at Zt 1944-1946 | 12665-12700 |
| bigtoss = Enabled / RandomMpBased | BaloreKnockback | `Zt#71.1` L5140 | `0x08021248` = `30 B5 03 1C 00 48 00 47 55 28 70 08` (12 B), `0x08021266` = `30 BC`, `0x08021800` = `00 48 00 47 01 28 70 08` | `0x08702800`-`0x087028BB` | Big toss (Update 54/78) | 11146-11210 |
| enemystat ≠ Vanilla | FontCustom | `Zt#73.0` L5143 | glyph widths `0x080E3061`..`0x080E3089` (9 x u8), 8-byte glyph rows `0x08509C86`..`0x08509CF2` | - | Custom weakness/resistance characters (Update 59) | 11916-11927 |
| enemystat ≠ Vanilla | EnemyStatRando | `Zt#73.1` | `0x080A4C18` = `19 20 48 43 C0 46` (chaos defence: `movs r0,#25; muls r0,r1; nop`), enemy table stats (165 fixed ranges in `0x080E9644`..`0x080EA6D0`), string pointers | `0x08704000`+ new enemy name strings (to `0x08704778` observed) | Update 58/60 | 11595-11900 |
| enemystat ≠ Vanilla | EnemyNamePopup (m22) | `Zt#73.2` | `0x080474D8` = `00 48 00 47 39 F0 70 08` (stub, target in allocator) | allocator: m22 `.text` (56 B) + helper (28 B) | Reset "enemy name shown" flags when pausing (Update 89) | 11552-11582 |
| dropOnce = true | DropOnceOnly | `Zt#75.1` L5146 | `0x080685C4` = `00 48 00 47 01 B0 70 08`, `0x080685D4` = `50 E0` (`b 0x08068678`) | `0x0870B000`-`0x0870B03F`: per-enemy drop-slot bit set in save RAM (`r9+0x154+...`); if already set skip the drop | Originally `aosrand_onedrop.ips` (2024-05-02), option in Update 64 | 11468-11491 |
| hidePickups = true | HidePickups | `Zt#77T.0` L5150 | `0x08044174` = `00 48 00 47 01 A8 70 08` (fill P) + two 64-byte 4bpp tiles for icon 181 written through the icon pointer table `0x084F1060` (location data-dependent) | `0x0870A800`-`0x0870A81B`: force icon index 19/181 for equipment pickups (ids 27..29 excepted, i.e. books) | Originally `aosrand_hidden_equiptment.ips` | 12105-12125 |
| hidePickups = true | BeastiaryScreen (`Io`) | `Zt#77T.2.1` L5152 | `0x0804D040` = `0A E0` (`b 0x0804D058`), `0x0804D0A6` = `09 E0` (`b 0x0804D0BC`) | - | Hides drops on the enemy data screen (originally `aosrand_hide_dropinfo.ips`) | 8463-8473 |
| eyes = RespawnClassic / RespawnFastWeak | ChaosEyeRespawn | `Zt#79.1` L5156 | `0x080A4F2E` = `01 49 08 47 00 00 01 A4 70 08`, `0x080A4F82` = `01 48 00 47 00 00 59 A4 70 08` | `0x0870A400`-`0x0870A483`; constants Classic 1000/2047/1200, FastWeak 100/511/600 | Update 80 | 11308-11344 |
| weaponstat ≠ Vanilla | WeaponStatRando | `Zt#81.0` L5159 | not observable (4.4) | `0x0870E000`+ | - | 5159-5262 |
| palette ≠ Vanilla | PaletteRando | `Zt#83.1` L5266 | not observable (4.4) | - | - | 12536-12592 |
| music ≠ Vanilla | MusicPitchRando | `Zt#85.0.1` L5269 | not observable (4.4) | - | - | 12435-12515 |

Options that do **not** write anything themselves (they only change logic/placement, i.e. which values A1/A2/A6 write): `logic`, `nodupes`, `panther`, `itempool`, `weight`, `enemypartial` (consumed by EnemyRandomizer), `soulPrice` (only through shopSouls). VERIFIED: their sweep runs produced the same label set as the default.

### 4.3 Hook sites at vanilla addresses (complete list from the runtime trace)

Every vanilla address Fuse overwrites with code (not data). `R` = register used; size includes the literal.

| Site | Size | Stub | Target | Feature / option |
|---|---|---|---|---|
| `0x08000220` | 8 | `ldr r0; mov pc,r0` | `0x086FF000` | StartTeleport / telestart |
| `0x080064E8` | 8 | `ldr r0; bx r0` | `0x08701431` | ChecksumDisplay / always |
| `0x0800F238` | 4 (+literal `0x0800F2C4`) | `ldr r1,[pc,#136]; bx r1` | allocator | PickupReserveSlots / enemy |
| `0x0800F346` | 2 | `bx r0` | (r0 = `0x08702101` via literal `0x0800F394`) | PickupsEncode / obfPickups |
| `0x0800F36C` | 8 | `ldr r0; bx r0` | allocator | PickupReserveSlots / enemy |
| `0x0800F48C` | 2 | `nop` | - | ChaosRingSpawnFix / always |
| `0x0800F6E0` | 8 | `ldr r1; bx r1` | allocator | PickupReserveSlots / enemy |
| `0x08010438` | 8 | `ldr r2; bx r2` | `0x08701801` | WrongWarpReset / noww |
| `0x0801044C` | 8 | `ldr r0; bx r0` | `0x08701825` | WrongWarpReset / noww |
| `0x08010E3F` | 1 | byte `D0` | - | MapAssist / mapassist |
| `0x080145E4` | 8 | `ldr r0; mov pc,r0` | `0x08700C00` | CharInitHook / start* |
| `0x08014576`, `0x0801457E`, `0x08014610`-`0x08014617` | 1, 1, 8 | data | - | StartingEquiptment / startweap, startarm |
| `0x08017DB9` | 1 | byte `E0` | - | KickerPatch / kicker |
| `0x08021248` | 12 | `push {r4,r5,lr}; movs r3,r0; ldr r0; bx r0` | `0x08702855` (`0x0870288D` RandomMpBased) | BaloreKnockback / bigtoss |
| `0x08021266` | 2 | `pop {r4,r5}` | - | BaloreKnockback / bigtoss |
| `0x08021278` | 8 | redirect R2 | m20 at `0x0870DC01` | TempHitboxFix / always |
| `0x08021800` | 8 | `ldr r0; bx r0` | `0x08702801` (`0x08702805`) | BaloreKnockback / bigtoss |
| `0x08033CC6` | 10 | `ldr r0; bx r0` | `0x0870D065` | LevelExperiance / levelexp |
| `0x08033CD0`-`0x08033E24` | 1-byte constants | data | - | LevelExperiance / levelexp |
| `0x08033D78` | 2 | `b 0x08033CC6` | - | LevelExperiance / BossLevels |
| `0x08042F2C` | 8 | `ldr r0; bx r0` | `0x0870254D` (varies) | MajorCounter / majctr |
| `0x08044174` | 8 | `ldr r0; bx r0` | `0x0870A801` | HidePickups / hidePickups |
| `0x080448DA` | 10 | `ldr r0; bx r0` | allocator | PickupReserveSlots / enemy |
| `0x08044550` | 8 | `ldr r0; bx r0` | `0x0870D02D` | LevelExperiance / BossLevels |
| `0x080474D8` | 8 | `ldr r0; bx r0` | allocator | EnemyNamePopup / enemystat |
| `0x08048888` | 8 | `ldr r0; mov pc,r0` | `0x087001E0` | ShopSouls / shopSouls |
| `0x0804D040`, `0x0804D0A6` | 2 each | `b` | - | BeastiaryScreen / hidePickups |
| `0x0804DC24`, `0x0804DC74` | 8 each | `ldr; bx` | `0x0870AC01`, `0x0870AC19` | WoodenDoorFailsafe / always |
| `0x0804E200` | 8 | `ldr r3; bx r3` | `0x08701001` | RequireAllSouls / reqallsouls |
| `0x080500A0` | 4 | `movs r0,#1; nop` | - | MapAssist / mapassist |
| `0x080573CA`, `0x0805778E` | 2 each | `nop` | - | MovingPlatformFix / always |
| `0x0805B56C` | 2 | `movs r0,#3` | - | CutsceneSkip / always |
| `0x0805D006`, `0x0805D014` | 1 each | data | - | StartingSoulRandomize / always |
| `0x08066BB0`, `0x08066C84`, `0x08066D60`, `0x08066D88`, `0x08066DE8`, `0x08066E00`, `0x08067120`, `0x080671A8` | 8 each | `ldr; mov pc` | `0x087000E8`..`0x08700298` | ShopSouls / shopSouls |
| `0x080673D6` | 26 | code + NOPs | - | ShopRando / always |
| `0x08067480`, `0x080674EC` | 4 each | pointer `0x08526C68` | - | ShopRando / always |
| `0x0806859C` | 2 | `lsrs r1,r4,#4` | - | EnemyItemDropRate / itemdroprate |
| `0x080684EC` | 8 | `ldr r2; bx r2` (code reading) | `0x08702C00`+ | EnemyGuarenteeSoul / soulGuaren |
| `0x080684F0` | 2 | `nop` | - | EnemySoulDropAlways / souldroprate |
| `0x080685C4` | 8 | `ldr r0; bx r0` | `0x0870B001` | DropOnceOnly / dropOnce |
| `0x080685D4` | 2 | `b 0x08068678` | - | DropOnceOnly / dropOnce |
| `0x0806AF98` | 8 | redirect R1 | m21 at `0x0870B601` | FlameSpawnFix / always |
| `0x08099024` | 2 | `b 0x08099044` | - | MimicLagFix / always |
| `0x080A45A4`, `0x080A45B4`, `0x080A460C`, `0x080A4662` | 4, 4, 1, 1 | constants | - | SpiralChaos / chaos=Spiral |
| `0x080A4C18` | 6 | `movs r0,#25; muls r0,r1; nop` | - | EnemyStatRando / enemystat |
| `0x080A4F2E`, `0x080A4F82` | 10 each | `ldr; bx` | `0x0870A401`, `0x0870A459` | ChaosEyeRespawn / eyes |
| `0x080B0248` | 8 | `ldr r1; bx r1` | `0x0870B401` | MinotaurFix / always |
| `0x080B0716` | 2 | `b 0x080B0728` | - | MinotaurFix / always |
| `0x080B3D3C` | 8 | `ldr r0; bx r0` | `0x0870B201` | BonePillarFix / always |
| `0x080C39B0` | 2 | `b 0x080C39C8` | - | SkeletonFix / always |
| `0x080C7B54` | 8 | redirect R1 | m18 in allocator | NemesisFix / always |
| `0x080CB9C4`, `0x080CC316`, `0x080CC696`, `0x080CD2A0` | 8, 10, 10, 8 | `ldr; bx` | `0x0870AE59`, `0x0870AE01`, `0x0870AE91`, `0x0870AE2D` | BuerBaelFix / always |
| `0x080D4CEA`-`0x080D4D06`, `0x080D4D1C` | up to 28 + 4 | grahm variant | `0x08708001` | Grahm / grahm |
| **`0x080D7080`** | **8** | `ldr r0,[pc,#0]; bx r0; .word 0x0870D005` | `0x0870D005` | **LevelExperiance / levelexp=BossLevels4/6** |
| `0x080E15A8`+0x10k (55), `0x084F124C`-`0x084F1263` (6), 10 literal words in `0x080270C0`-`0x0802CD24`, `0x08039424` | 4 each | function pointers / constant | `0x0870B805`..`0x0870CB75` | GraphicsAllocFixes / always |
| `0x080E9938` | 4 | function pointer | m17 | MinotaurFakeOut / enemy |

### 4.4 Stages not observable on synthetic data (code reading)

These stages read vanilla structures through ROM pointers; on random data they throw before writing (exceptions listed by the sweep). What they write, from code:

| Option | Stage | What is written | Locations | Status | Evidence |
|---|---|---|---|---|---|
| enemy ≠ Vanilla | `EnemyRandomizer$.Ek` (`gt`) | enemy entities (id/params) inside room entity lists; respects `enemypartial`, blacklists `[33,40,54,60,69,106..112,3,81]` and stackable restrictions | rooms reached from the two area roots `0x0850EF9C` and `0x0852320C` (`yt.mD/jD`, pretty 1301); data-dependent | INFERRED | 1300-1306, 1798, Zt 2199 |
| area = DoorRandom | `DoorRandomizer$.ep` | door records (destination pointers) | door lists of every room; data-dependent | INFERRED | 1769, Zt 2205 |
| soulGuaren = true | `EnemyGuarenteeSoul$.ep` | 110-entry enemy-location table + code at `0x08702C00`; stub `ldr r2,=code; bx r2; .word` at `0x080684EC` (8 B), code returns to `0x080684F4` / `0x0806852C` | fixed (sizes unknown) | VERIFIED-code | 11499-11544 |
| weaponstat ≠ Vanilla | `Zt` L5159-5262 (`WeaponStatRando$`) | weapon records (59 x 28 B at `0x08505D3C`, `Tu().KH/JH/MU`), recoloured icon tiles (in place, via icon table `0x084F1060`), new description strings appended from `0x0870E000` with their string-table pointers (`0x08506B38` + 4*(zH+index)) updated | table fixed; icons/strings data-dependent | INFERRED | 5159-5262, 9384-9387 |
| palette ≠ Vanilla | `PaletteRando$.Ek` | every room palette (16 colours each) HSL-rotated in place; rooms found by BFS from `0x0850EF9C` / `0x0852320C` through room graphics lists (+16) and door lists | data-dependent | VERIFIED-code | 12536-12592, 8792-8794 |
| music ≠ Vanilla | `MusicPitchRando$.Ek` | MP2K track bytecode (pitch / key-shift) of songs 1-28, 31-33, 35; song headers via the song table `0x0827CD38` (8 B per song) | data-dependent | VERIFIED-code (error on synthetic data: "Cannot find def for op: CA at ...") | 12435-12515, 8776-8782 |
| chaos = Double | `DoubleChaos$.bc` | the two chaos-room entity lists (pointers at `0x08522AD0`, `0x08522BF0`) are copied to `0x08651200`+ (12-byte entities, terminator `0x7FFF 0x7FFF`), duplicated entries added, and both pointers redirected | `0x08651200`+, length data-dependent; pointers VERIFIED | VERIFIED-code | 11450-11465 |
| obfPickups = true | `PickupsEncode$.ep` (second half) | for every pickup entity (type 4) of every room reached from the two roots: item id (+10) and kind (+6) XORed with key bytes derived from the entity address and the 256-byte table | data-dependent | VERIFIED-code | 12690-12698 |
| always | Dracula-soul book texts (`Zt` L4997-5000) | texts of string-table entries 374-376 (`wa.Gz = 0x08506B38`, `Fz = 374`) rebuilt ("Beat X boss" for objectives) and copied over the old texts **in place** (same pointer) | pointer entries `0x08507110`-`0x0850711B` read; texts data-dependent | VERIFIED-code | 4997-5000, 8640-8714 |
| hidePickups = true | `HidePickups$.bc` (graphics part) | two 64-byte 4bpp tiles (`dT`/`eT` strings, pretty 8741) for icon 181 at `Fs(181)` and `Fs(181)+512` (icon table `0x084F1060`) | data-dependent (fill P wrote `0x0813A248`, `0x0813A448`) | VERIFIED (fill P) | 9150, 12105-12125 |

**Gap G1 resolution (2026-10-17).** All ten stages above now **execute to completion** on the `[DEBUG-SYNTH-WORLD]` buffer of `tools/re/golden-synth-world.js` (fuse-pipeline.md 11.6.2). That buffer is a synthetic world built only from the accessor layouts in fuse-logic.md 19. It is not ground truth. `node tools/re/fuse-rom-writes.js sweep --rom <world.bin> --fills A` traced all 136 configurations with **0** caught statement errors. The write *shapes* are VERIFIED by execution. The concrete addresses and sizes below are synthetic. Real ones come from `node tools/re/golden-run.js --rom <dump> --steps romwrites`.

| Stage | Runtime label (now in `fuse-rom-usage-build.js` FEATURES) | Observed write shape on the synthetic world |
|---|---|---|
| EnemyRandomizer | `Zt#16.0@L2199 > EnemyRandomizer$.Ek` | entity `+6` (id) and `+8`/`+10` (params) of the enemy entities in BFS rooms. 1215 B in 486 ranges for 269 enemy entities (243 `changed` lines) |
| EnemyGuarenteeSoul | `Zt#18@L2202 > tweaks.EnemyGuarenteeSoul$.ep` | 8-byte hook at `0x080684EC` plus 948 B from `0x08702C00` (110 × 8-byte (room, instance) table, then code) |
| DoorRandomizer | `Zt#20@L2205 > DoorRandomizer$.ep` | for each shuffled pair, door-record u32 `+0` (destination) and u16 `+6..+13` are swapped; `+4/+5` untouched. 1440 B in 240 ranges for 60 pairs (`Number of door pairs: 60`) |
| WeaponStatRando | `Zt#81.0@L5159` (inline in `Zt`) | weapon table 108 B, string-table pointers #123+i 200 B, icon tiles recoloured **in place** 5248 B, new strings from `0x0870E000` 1000 B (`weaponstat=Random`) |
| PaletteRando | `Zt#83.1@L5266 > tweaks.PaletteRando$.Ek` | every palette block reachable through room `+16`: 1344 B (24 blocks) |
| MusicPitchRando | `Zt#85.0.1@L5269 > tweaks.MusicPitchRando$.Ek` | single note-key bytes inside MP2K tracks: 997 one-byte writes |
| DoubleChaos | `Zt#60@L5120 > tweaks.DoubleChaos$.bc` | 120 B at `0x08651200` (two 3-entity lists, each copied with its duplicated chaos entity and a terminator) + the two pointers |
| PickupsEncode | `Zt#69.1@L5137 > tweaks.PickupsEncode$.ep` | `+6`/`+10` of every pickup entity in the BFS rooms (the 113 pickup item locations, after the write-back, plus heap pickups) |
| Dracula book texts | `Zt#38.1@L4951` | the 3 texts rewritten in place as `<original dropper> (<new dropper>)` or `Beat <Area> boss`, plus at most one soul-rarity byte (`+18`) per Dracula soul (fuse-pipeline.md 11.6.4) |
| HidePickups tiles | `Zt#77T.0@L5150 > tweaks.HidePickups$.bc` | two 64-byte tiles at `Fs(181)` and `Fs(181)+512`, 28 B code `0x0870A800`, 8 B hook `0x08044174` |

Two more observations from the same runs. **Item write-back (`Zt#34`) on a non-pickup location** writes `+5 := 4` and `+8 :=` the next free flag from 160 (5 synthetic non-pickups got 160-164, in placement order rather than address order); pickups get only `+6`/`+10`. **WeaponStatRando requires weapon icon ids 1..127**, because the id is read as a signed byte (fuse-pipeline.md 11.6.4).

## 5. Built-in ELF objects m17-m23 (AppendLink)

`aosrando.PatchLoadJS$` (class `Rt`, pretty 1651-1671; `jt` at 1648-1666 in 20260531) turns the seven string modules (six in 20260531) into a map name -> `Elf32` (`Pt.CF`, passed to `ne` as `n.Ao`; `Rt.oF` / `Zt` / `n.Aq` in 20260531). Each is a GCC 14.2.1 (`-mthumb -O1`) relocatable object; dumps with full disassembly: `node tools/re/elf-dump.js research/fuse-data/mNN.o` (VERIFIED). Module numbers below are those of 20260913; in 20260531 `consumable_status` did not exist and every other object was one lower (m17-m22). Method names are those of 20260913 (`.cp` / `.cu` in 20260531 are `.hp` / `.fu`).

| Module | Name in PatchLoadJS | `.text` size | Symbols (defined / undefined) | `.comment` commands | Linked by | Placement | Purpose (from disassembly) |
|---|---|---|---|---|---|---|---|
| m17 | `consumable_status` (new in 20260913) | 0x9C | `consumable_use_with_status` / `_thumb_0804B36C`, `consumable_status_list`, `_thumb_080220F8`, `_rom_080E1338`, `_thumb_080D7910` | none | `ConsumableStatRando$` (consumstat≠Vanilla) | allocator, plus the status byte table and two assembled blocks; hook at `0x0804B82C` (returns to `0x0804B834`) | [I] wraps the use-item routine `0x0804B36C`: after a successful use of an item with id ≤ 24 whose `consumable_status_list` entry is set, applies that status (Poison, Curse or Stone) to the player through `0x080220F8` / `0x080D7910` and the timer table `0x080E1338` |
| m18 | `enemy_mintaur_fake_out` | 0x34 | `minotaur_fake_out_init` / `old_minotaur_init_func`, `_thumb_08000A90` | none | `MinotaurFakeOut$.hp` (enemy≠Vanilla) | allocator | Wrapper for the Minotaur's init function: calls the original init (`old_minotaur_init_func`, supplied by Fuse = the vanilla pointer read from enemy #21's record at `0x080E9938`), then, if the entity is still active (word +0 non-zero), calls `0x08000A90` and when the low 7 bits of its result are 0 (`lsls r0,#25; bne`; 1 in 128 if `0x08000A90` is the RNG, INFERRED) clears bit 1 of entity byte +0x18. Fuse writes the address of `minotaur_fake_out_init` into `0x080E9938`. Update 95 ("brought back the minotaur freeze-up as an intentional rare random occurrence") |
| m19 | `enemy_nemesis_fix` | 0x64 | local `spawn_nemesis_particle`, global `_thumb_080C7B54` / `_thumb_080458E4`, `_thumb_08000F3C` | `code replace 080C7B54 080C7B9C`, `data append`, `append redirect 080C7B54 R1` | `NemesisFix$.hp` (always) | allocator | New `0x080C7B54`: spawns 3 particles through `0x080458E4` (args r1=0, r2 = 9 / 12 / 6, r3 = 2) and stores in entity bytes +0x21/+0x22/+0x23 the slot index returned by `0x08000F3C(particle)` **only if** the spawn returned non-NULL, else 0. Fixes "can despawn whatever is in entity slot 0x1D" (Update 98) |
| m20 | `engine_pickup_reserve` | 0x1F4 + `.rodata.reservable_special_objects` 0xA (20260913; 0x1A0 before) | `reserve_pickup_slots`, `reserve_open_up_lower_slot`, `reserv_open_up_slots`, `reserve_cannister_break`, local `reserved_update` / `_thumb_08000DA0`, `_thumb_08000E14` | none | `PickupReserveSlots$.hp` (enemy≠Vanilla) | allocator, plus 4 assembled helper blocks and 5 hook sites (4.3) | Item-location anti-despawn: counts uncollected pickups in the room entity list (type 4, flag not yet set in bitfield `0x02000360`) and reserves entity slots by spawning placeholder entities (`0x08000DA0`, update fn = `reserved_update` = `bx lr`); frees placeholders (`0x08000E14`) when a real pickup/cannister needs the slot. Update 90-93 | In 20260913 (Update 100) the object also reserves a room-entity slot for type-2 special objects whose subtype is in the 10-byte table `reservable_special_objects` = `09 0D 13 1B 22 29 2A 32 34 36`; `reserve_pickup_slots` grew from 198 to 234 bytes and `reserve_open_up_lower_slot` from 84 to 132, and the hook stub no longer pre-filters on type 4 (the C code filters). The hook sites are unchanged.
| m21 | `engine_platform_register` | 0x68 | `_thumb_08021278` | `code replace 08021278 080212C8`, `data append`, `append redirect 08021278 R2` | `TempHitboxFix$.fu` (always) | fixed `0x0870DC00` | New `0x08021278`: registers a temporary platform/hitbox (list `0x02013170`, flags `0x020131AC`, count `0x020131B4` max 8) only if fewer than 8 are registered and the entity position (+0x40, +0x44) lies within +-0x800000 of the position stored at `[0x020004E4]+0x40/+0x44` (the player, INFERRED) (Update 82 "filter for registering temporary platforms") |
| m22 | `entity_snap_ground` | 0xDC | `_thumb_0806AF98` / `_thumb_08001D94` | `code replace 0806AF98 0806B04B`, `data append`, `append redirect 0806AF98 R1` | `FlameSpawnFix$.fu` (always) | fixed `0x0870B600` | New `0x0806AF98` (INFERRED reading): snap an entity to the ground using the collision query `0x08001D94`, scanning in 8-pixel steps, using the room scroll/size words `0x0200A094`/`0x0200A098`/`0x0200A09C`; writes +0x46 (y) and adjusts +0x44 (Update 72/82/83 flame pathing, 'snapping to ground') |
| m23 | `name_popup_reset` | 0x38 | `name_popup_reset` | none | `EnemyNamePopup$.hp` (enemystat≠Vanilla) | allocator, plus helper block + stub at `0x080474D8` | Walks entity slots `0x020012D0`..`0x02007024` (stride 0x84) and clears bit 0 of byte +0x3E for every active entity whose +0x80 field is non-zero ("reset enemy name shown flag when pausing", Update 89) |

How AppendLink places them (VERIFIED by the 20260531 trace + code `_C`, 9840-9993): `.text` sections first, then other PROGBITS sections, each aligned to `sh_addralign` with zero padding, starting at the address given by the caller (fixed `t.w(0x0870B600)` / `0x0870DC00`, or `rc(allocator)`). Relocations R_ARM_ABS32 / R_ARM_THM_CALL are applied; vanilla names resolve through the identity rebase. Then `append redirect` writes the long jump (section 6.4) and the caller reserves the used range in the allocator (`ic`). The m17 GCC `__call_via_r3` trampolines (`bx r3` at the end of `.text`) are part of `.text`.

None of the built-in objects has `#ident shared/hook/list` commands; m17/m18/m20/m23 (20260913 numbers) carry no commands at all (the tweak code installs their hooks with the assembler).

## 6. The two C linkers (`armthumb.elf32.*`)

Fuse contains two different linkers for ARM ELF relocatable objects. Both are in module 3 (`armthumb.elf32.*`, class table at pretty/fuse.js 13567-13602, 17895-17923, 24001-24294, 30863-31295).

| | **AppendLink** (`armthumb.elf32.AppendLink$`, function `_C`, pretty 9840-9993) | **ReplaceLink** (`armthumb.elf32.ReplaceLink$`, inline closure of the Randomize click handler, pretty 6426-6957) |
|---|---|---|
| Used for | Built-in objects m17-m23 (Fuse's own C fixes), always inside `ne` | User patches loaded in the Patches view with Format = "Relink Obj/Tar" |
| Vanilla ROM layout | Unchanged. New code/data are appended into free space at a given address | Vanilla code/data are cut into chunks and re-laid; everything after an insertion point moves |
| Placement | Caller passes a start address (fixed address or `RomAllocator` cursor) | Determined by `code/data append/insert/replace` commands |
| Vanilla references | Not relocated (nothing moves) | All pointers in addrlist-b, all BLs in addrlist-a and one ARM branch are rewritten |
| Commands understood | `list create`, `list add`, `append redirect` | `code/data append`, `code/data insert`, `code/data replace`, `delete`, `hook`, `retarget`, `list create`, `list add`, `shared`, `removable` |
| Relocation types | `R_ARM_ABS32` (2), `R_ARM_THM_CALL` (10) | same two |
| Evidence | VERIFIED by tracing the m18/m20/m21 links at runtime (20260531 numbering; m19/m21/m22 in 20260913; section 5) | VERIFIED by running it on a synthetic relink-consistent ROM (`tools/re/fuse-relink-probe.js`, section 6.6) |

The SDK readme (research/sdk/readme.txt) states the same split: "the randomizer does not do any re-linking for built-in rando features ... For rando features, I use an alternate C linker allowing new code to be appended while not re-arranging anything".

### 6.1 Object loading: ELF checks (`armthumb.elf32.Elf32`, constructor `jC`, pretty 9999-10085)

Every object, built-in or user-supplied, goes through the same parser. Checks happen in this order (VERIFIED, code reading). The exception messages are quoted exactly.

| # | Check | Failure (class / message) |
|---|---|---|
| 1 | length >= 4 and bytes 0..3 = `7F 45 4C 46` | `Elf32$InvalidMagicException` "Invalid Magic In Object: <name>". In the Patches view this exception triggers the **tar fallback** (section 6.2) |
| 2 | length >= 52 | `InvalidObjectSizeException` "Invalid Object Size: <name>" |
| 3 | `e_ident[EI_CLASS]` (byte 4) == 1 (ELFCLASS32) | "Not 32 bit In Object: " |
| 4 | `e_ident[EI_DATA]` (byte 5) == 1 (little endian) | "Not Little Endian In Object: " |
| 5 | `e_type` (u16 @16) == 1 (ET_REL) | "Not Relocatable Object: " |
| 6 | `e_machine` (u16 @18) == 40 (EM_ARM) | "Wrong Architecture: " |
| 7 | `e_version` (u16 @20) == 1 | "Wrong Elf Version: " |
| 8 | Section headers read from `e_shoff` (@32), `e_shentsize` (@46), `e_shnum` (@48), names from `e_shstrndx` (@50). Field offsets used: name 0, type 4, offset 16, size 20, link 24, info 28, addralign 32, entsize 36 (`lb` constants, pretty 17132) | - |
| 9 | A section named exactly `.data` with non-zero size | `ContainsDataSectionException` "Contains data section of mutable initialized data: " |
| 10 | A `.symtab` section must exist (symbols: name 0, value 4, size 8, info 12, other 13, shndx 14) | `SymTabNotFoundException` "SymTab Not Found: " |
| 11 | At least one `STT_FILE` symbol (its name is used in later error messages) | `FileSectionNotFoundException` "File Section Not Found: " |
| 12 | Relocations: every `SHT_REL` (type 9) section; `r_offset`, `r_info` (sym = info>>8, type = info&0xFF); target section = `sh_info`. `SHT_RELA` is **not** read | - |
| 13 | `.comment` section split at NUL bytes; each non-empty string split at spaces into a command word list (pretty 10070-10084). Strings that match no command (for example the `GCC: (Arm GNU Toolchain ...)` line) are ignored | - |
| 14 | `shared <id> <version>` → `fA = Some((id, version))` (`Elf32$$anonfun$1`, pretty 30841-30855). `removable` → `qI = true` (`Elf32$$anonfun$2`, 30866-30879) | - |

Sections that are linked: a section is "code" if its name is exactly `.text`; it is "data" if its type is `SHT_PROGBITS` (1), its name is not `.comment` and not `.text` (`Rk`, pretty 24060). Empty sections are skipped. Alignment comes from `sh_addralign` (`Tk`, 24052). `.bss` (NOBITS) is never placed, so any symbol in `.bss` cannot be resolved (INFERRED: it would end in "Cannot find chunk for symbol"). Consequence: objects compiled with `-ffunction-sections` put functions in `.text.<name>`, which is then placed in the **data** group (INFERRED from `Rk`; legal for Thumb code but BL range may be exceeded).

### 6.2 `.tar` archives (`armthumb.elf32.TarArchive`, constructor `nc`, pretty 10280-10311)

* Total size must be a multiple of 512, else "Invalid size" (`TarArchive$InvalidSizeException`).
* 512-byte header blocks. Name = bytes 0..99 up to NUL, prefixed by the ustar prefix (bytes 345..499) plus `/` when present. Only the **basename** after the last `/` is kept (the SDK tars store `obj/sound_hook_t1.o`, Fuse sees `sound_hook_t1.o`).
* Size = octal ASCII in bytes 124..135 (digits `0`-`7` up to the first other byte), else "Invalid entry size".
* Type flag (byte 156) must be NUL or `'0'` (regular file), size > 0 and name non-empty, else the entry is skipped.
* Two consecutive all-zero blocks end the archive; running out of data first gives "Unexpected end".
* The Patches view keeps only members whose name ends in `.o` (and is longer than 2 chars) and that parse as ELF; members that fail ELF parsing are dropped silently (pretty 5624-5632). `.c`/`.h` sources inside the SDK tars are ignored.
* VERIFIED: all five SDK tars parse with `tools/re/elf-dump.js` (same rules), and the probe in 6.6 loaded them through the real UI (`"+ sound_filter_hit.tar X"` etc.).

### 6.3 Commands (`#ident` strings)

Grammar is "word list equals" pattern matching on the space-split comment string. Addresses are hex without `0x` (parsed with radix 16). Keywords are the fields of `ReplaceLink$` (`XC`, pretty 10230) and `AppendLink$` (`kC`, 9837).

| Command | AppendLink | ReplaceLink | Meaning (ReplaceLink unless noted) | Evidence |
|---|---|---|---|---|
| `code append` / `data append` | ignored (default behaviour) | default when no placement command is present | code: appended after the last vanilla code chunk (before vanilla data); data: appended after the vanilla data | probe 6.6: appended code at `0x080E0394` after the vanilla code; `sound_play_rotate`'s `.rodata.music_ids` (32 B) at `0x086512D0`, after the vanilla data and after the symbol list created earlier |
| `code insert ADDR` / `data insert ADDR` | - | yes | split the chunk list at ADDR and place the object's code/data **before** what was at ADDR; everything after shifts | probe: `code insert 080D0000` → `Mapping 080D0000 to 080D00D4`; `data insert 08300000` → `Mapping 08300000 to 083000EC` |
| `code replace A B` / `data replace A B` | `code replace` is only documentation for AppendLink (not parsed) | yes | delete vanilla `[A,B)` (from both code and data lists) and insert the object's code/data at A | probe: `code replace 080D7910 080D7984` → replacement at `0x080D7910` |
| `delete A B` | - | yes | delete vanilla `[A,B)`; references into it throw "Converter cannot find address %X" | probe: `delete 080D1000 080D1010` → next chunk starts at `080D1010` |
| `hook SYM A [B]` | - | yes | split at A (and B). References to vanilla A from outside the hook objects resolve to the **first** hook; a call to `_thumb_A` from inside hook k resolves to hook k+1; the last hook resolves to the replacement (if any) or the vanilla function. Changelog Update 88: "Removed required last parameter for creating hooks" | probe: t1 BL → t2 (`0x080E03EC`), t2 BL → replacement `0x080D7930` |
| `retarget SYM ADDR` | - | yes | the pointer word at vanilla location ADDR (an addrlist-b entry) or the BL at ADDR (an addrlist-a entry) is redirected to SYM. A second retarget of the same ADDR logs "Duplicate retarget: %s to %s (original: %s)" and is ignored. Update 97: "should now fully support retarget commands" | probe: `retarget sym 080001EC` → word `0x080E0335`; `retarget sym 080001FE` → BL target `0x080E0334` |
| `list create NAME` | yes | yes | allocate a NULL-terminated array of function pointers named NAME (4-byte aligned, (n+1)*4 bytes). ReplaceLink puts it at the end of the data list | probe: `sound_hook_list - 086512C4` = `[0x080E0395, 0x080E03A9, 0]` |
| `list add NAME SYM` | yes | yes | add SYM to list NAME (created on demand). Unresolvable SYM: "Cannot resolve symbol %s to add to symbol list %s" | probe |
| `append redirect ADDR Rn` | yes | - (ignored) | after linking, overwrite vanilla ADDR with a long jump to symbol `_thumb_ADDR` using register Rn (section 6.4) | runtime trace of m18/m20/m21 (20260531 numbering; m19/m21/m22 in 20260913) |
| `shared ID VERSION` | - | yes | de-duplicate: for equal ID only the object with the highest VERSION is linked; ties keep the first (objects are sorted by file name). Log "Dropping duplicate share %s version %s" | probe log |
| `removable` | - | UI only | inside an expanded archive the member gets its own "X" button, so the user can drop it (pretty 5715) | code |

### 6.4 Symbol naming and resolution

* Vanilla symbols are recognised by full-match regexes in `LinkUtil$` (`MC`, pretty 10134-10138): `_rom_([0-9A-Fa-f]+)` (address as is), `_thumb_([0-9A-Fa-f]+)` (address `| 1`), `_arm_([0-9A-Fa-f]+)` (address as is). VERIFIED.
* An object that **defines** `_thumb_XXXXXXXX` provides the code for vanilla address XXXXXXXX (its mapping entry makes the converter send references to that address to the new function). Doing that without invalidating the vanilla code (`code replace`/`delete`) breaks the converter: probe 6.6 with a `code insert` object defining `_thumb_080D7910` failed with "Converter cannot find address 80D9445" because the 2-byte mapping created for 080D7910 shadows the surrounding vanilla chunk in the floor lookup (`JC`, pretty 10248). This matches the readme warning "make sure you invalidate the vanilla function/data".
* ReplaceLink resolution order (`UC`, pretty 10188-10223): hook chain (when the name is `_thumb_A` and A is hooked) → global symbols of all objects (two `STB_GLOBAL` definitions → "Symbol collision: X"; a `STB_WEAK` one yields; a global that collides with a symbol-list name → "Symbol collision with symbol list: ") → local symbols of the same object ("Cannot find chunk for local symbol: ") → vanilla names through the converter → otherwise "Missing symbol: X".
* AppendLink resolution (`SC`, 9804-9834): symbols of the linked objects (+ symbol lists) → caller-supplied extra symbols (MinotaurFakeOut passes `old_minotaur_init_func`) → vanilla names through the identity rebase. Same "Symbol collision" rule.
* Relocations (`cb` constants, 17123): `R_ARM_ABS32` adds S to the existing word (REL addend); `R_ARM_THM_CALL` decodes the existing BL offset as addend and re-encodes (`(S - P) + addend`). Anything else throws "Unimplemented relocation type: <n> in <file>". `R_ARM_THM_JUMP11/JUMP8` never occur in GCC output because GCC resolves intra-section branches itself.

`append redirect ADDR Rn` (AppendLink only, pretty 9967-9981), with T = address of `_thumb_ADDR` (Thumb bit set):

| Rn | Bytes written at ADDR | Size |
|---|---|---|
| r0-r7 | `ldr Rn,[pc,#0]` ; `bx Rn` ; `.word T` when ADDR % 4 == 0, else `ldr Rn,[pc,#4]` ; `bx Rn` ; 2 pad bytes ; `.word T` | 8 or 10 |
| r8-r15 | `push {r0}` ; `ldr r0,[pc,#8 or #4]` ; `mov Rn,r0` ; `pop {r0}` ; `bx Rn` ; (pad) ; `.word T` | 16 when ADDR % 4 == 0, else 14 |

If `_thumb_ADDR` resolves back to ADDR itself, nothing is written; if it cannot be resolved: "Cannot find symbol to redirect %08X to". VERIFIED for r1/r2 at runtime: NemesisFix writes `0x080C7B54: 00 49 08 47 29 F0 70 08` (default settings), TempHitboxFix `0x08021278: 00 4A 10 47 01 DC 70 08`, FlameSpawnFix `0x0806AF98: 00 49 08 47 01 B6 70 08`.

### 6.5 ReplaceLink layout algorithm (pretty 6457-6957)

`Qn().gD = ReplaceLink$GameConfig(0x080000C0, 0x080E0334, 0x086511E8, addrlist-b, addrlist-a, [0x080E0330])` (`new Ik(...)`, pretty 548). Fields (`Ik`, 24068-24070): `ul` code start, `Wo` code end / data start, `um` data end, `tt` pointer locations, `st` BL locations, `rt` ARM-branch locations.

1. Chunk lists start as code `[0x080000C0,0x080E0334)` and data `[0x080E0334,0x086511E8)` (`LC`, 10160).
2. Commands are applied object by object (objects sorted by file name, shared duplicates dropped): delete/replace remove ranges, insert/hook split chunks, retargets and hooks are recorded, symbol lists are appended to the **data** list.
3. Each object's `.text` goes to the code list and other PROGBITS sections to the data list, at the insert/replace address if one was given, else at the end of the respective list.
4. The concatenation code-list + data-list is laid out from `0x080000C0`. Vanilla chunks keep their address modulo 4 (`KC`), object sections use their `sh_addralign` (`YC`), symbol lists are 4-aligned. Each vanilla chunk mapping is logged "Mapping %08X to %08X size %X (end %08X)" (pretty 6866), each resolved global symbol "%s - %08X" (6956).
5. Output image size: 8 MiB if the end is below 8 MiB, else 16 MiB if below 16 MiB, else 32 MiB (pretty 6870). The first 0xC0 bytes (header) are copied, the rest is zero-filled before chunks are copied.
6. Fix-ups inside vanilla chunks: every 32-bit pointer in addrlist-b, every BL pair in addrlist-a, and the ARM branch at `0x080E0330` are re-targeted through the converter (or to a `retarget` symbol). The header branch at offset 0 is re-pointed when it targeted `0x080000C0`.
7. Fix-ups inside object chunks: their ELF relocations; symbol lists are filled.
8. The randomizer then runs with `RelinkRebaseConfig(converter)`. The converter (`ReplaceLink$$anon$1`, `Bb`, pretty 17917) maps an address `< 0x086511E8` through the chunk mappings (deleted → "Converter cannot find address %X"; `wB` returns None, which `MimicLagFix` uses to skip itself) and an address `>= 0x086511E8` to `newDataEnd + (addr - 0x086511E8)`, where newDataEnd = end of the last vanilla mapping rounded up to 4.

### 6.6 Runtime verification on a synthetic relink-consistent ROM

`node tools/re/fuse-relink-probe.js research/sdk/sound_filter_hit.tar research/sdk/sound_grunt_heal.tar research/sdk/sound_hook_t1.tar research/sdk/sound_hook_t2.tar --peek 80E03E0,80E0400,86512C4,86512C8,86512CC` (VERIFIED output, abbreviated; recorded with 20260531 and re-run with 20260913 on 2026-10-24 with the same log, symbols, rebase values, ROM size and peeks, `--peek 80D792C,86512D0` included):

```
Dropping duplicate share sound_play_rotate version 20250815
Dropping duplicate share game_uptime version 20250815
Mapping 080000C0 to 080000C0 size D7850 (end 080D7910)
Mapping 080D7910 to 080E03D0 size 2 (end 080E03D2)        <- hooked entry -> first hook
Mapping 080D7984 to 080D79E4 size 89B0 (end 080E0394)     <- code after the replaced function moves +0x60
Mapping 080E0334 to 080E0410 size 570EB4 (end 086512C4)   <- all vanilla data moves +0xDC
sound_filter_hit - 080E0395      sound_grunt_heal - 080E03A9     get_game_uptime - 080E03A1
sound_hook_filter_hp - 080E03D1  sound_hook_nuke_mp - 080E03ED   sound_hook_list - 086512C4
_thumb_080D7910 - 080D7931       is_music_id - 080D7911
rebase: 0x0827CD38 -> 0x0827CE14, 0x086511E8 -> 0x086512C4, 0x08651200 -> 0x086512DC, 0x08700000 -> 0x087000DC, 0x0870F000 -> 0x0870F0DC
relinked ROM size 8388608, rebase class aosrando.util.RelinkRebaseConfig
peek 0x080E03E0 bl -> 0x080E03EC (hook t1 calls hook t2); 0x080E0400 bl -> 0x080D7930 (t2 calls replacement)
peek 0x086512C4.. = 080E0395, 080E03A9, 00000000 (symbol list, NULL terminated)
peek 0x080D792C (is_music_id literal) = 0x086512D0; 0x086512D0 = 01 02 03 04 ... (music_ids, appended data)
```

Consequences that matter for a re-implementation:

* With any relink patch that adds code, **all vanilla data and Fuse's whole free-space area shift** by the code growth. Fuse's own fixed addresses (section 3) are translated by the rebase, so Fuse is consistent with itself, but an IPS patch cannot be combined (the UI forbids mixing), and any external tool that assumes fixed `0x0870xxxx` addresses is wrong after relinking.
* Symbol lists and appended object data are placed from newDataEnd on, which is exactly where the rebase puts vanilla `0x086511E8`. Fuse's `DoubleChaos$` writes its relocated entity lists from rebased `0x08651200`, i.e. 0x18 bytes after that point. In the probe above, rebase(`0x08651200`) = `0x086512DC` lies **inside** the appended `music_ids` array (`0x086512D0`-`0x086512EF`): **any relink set appending more than 24 bytes of symbol lists + data collides with `chaos=Double`** (addresses VERIFIED; the DoubleChaos write itself cannot run on synthetic data). This is a latent Fuse bug a re-implementation should avoid (e.g. reserve the appended size before rebasing free space).
* Relinked ROMs can exceed 8 MiB; the randomizer copies them as is.

### 6.7 The address lists m24/m25 (`research/fuse-data/addrlist-a.txt`, `addrlist-b.txt`; m23/m24 in 20260531)

| List | Module | Bound to | Entries | Range | Alignment | Meaning |
|---|---|---|---|---|---|---|
| addrlist-a | m24 (`v`) | `Qn().jD` → `GameConfig.st` (`Jn().WC` → `pt` in 20260531) | 22 896 | `0x080001FE`-`0x080E030C` (all inside vanilla code) | 2-byte aligned (11 259 ≡0 mod 4, 11 637 ≡2) | locations of Thumb `BL` instruction pairs whose target is in another chunk ("cross-function relative jumps"). The relinker decodes the BL, translates the target and re-encodes it (pretty 6898-6916) |
| addrlist-b | m25 (`m`) | `Qn().lD` → `GameConfig.tt` (`Jn().YC` → `qt` in 20260531) | 36 384 | `0x080001EC`-`0x08651154` (10 231 in code literal pools, 26 153 in data) | mixed (34 837 aligned, 1 547 unaligned) | locations of 32-bit ROM pointers. Each word is read, translated and written back (pretty 6883-6897) |
| rt | literal in pretty 548 (`ot` at 547 in 20260531) | `GameConfig.rt` | 1 | `0x080E0330` | 4 | an ARM-mode branch (24-bit offset re-encoded, pretty 6917-6922) |

Both lists are sorted, unique, newline-separated uppercase hex without prefix (VERIFIED with a Node script). They are byte-identical in 20260531 and 20260913 (sha256 `3b83aae8…` and `434a2572…`, `vendor/fuse/relink-data/manifest.json`). They are only used by ReplaceLink. With no relink patch they are parsed at start-up but unused.

## 7. IPS patches

Parser `aosrando.IPSFile` (`mt`, pretty 1313-1342), applier `$t` (1344-1358), record classes `IPSFile$StandardEntry` (`kI.XK`, 26888-26893) and `IPSFile$RLEEntry` (`SI.XK`, 26841-26852). The behaviour table (header, RLE, EOF + truncation, missing EOF, record at offset "EOF") was VERIFIED by running the page's own IPS reader and applier (`vt`/`mt` in 20260531) in `docs/re/fuse-pipeline.md` section 10; additions from this review:

| Aspect | Behaviour | Evidence |
|---|---|---|
| Formats | **IPS only.** No BPS, UPS, xdelta, or other parser class exists in the bundle (the complete Scala class list has only `aosrando.IPSFile`, `IPSFile$RLEEntry`, `IPSFile$StandardEntry`, `IPSFile$InvalidHeaderException`, `IPSFile$UnexpectedEndException`) | VERIFIED (complete `$classData` class list of module 3, enumerated with `discoverClasses()` in `tools/re/fuse-rom-writes.js`) |
| Header | `PATCH` (5 bytes) else `InvalidHeaderException` (message null; the page logs `null` and skips the file) | 1315-1317 |
| Records | 24-bit BE offset, 16-bit BE size; size 0 = RLE (16-bit count + value byte). `EOF` (0x454F46) ends the patch only when it is the last 3 bytes or is followed by exactly 3 bytes (truncation size) | 1319-1335 |
| Output size | truncation size if given, else `max(romLength, highest record end)`; the original ROM is copied first, then records are applied **in file order**; bytes beyond the output are dropped | 1344-1358, 26841-26893 |
| Order in the pipeline | Before-list folded over the loaded ROM in upload order → `ne` (randomizer, rebase = identity) → After-list folded over the result in upload order. Relink and IPS are mutually exclusive (radio disabled while a list is non-empty) | 6425, 6964; pretty 5785-5822 |
| Interaction with Fuse | A "Before" patch is visible to every Fuse stage that **reads** vanilla data (room entities, enemy table, door records, song table, text, the `old_minotaur_init_func` pointer, GraphicsAllocFixes' original destructor pointers ...), and is **overwritten** wherever Fuse writes (sections 3-4). An "After" patch overwrites Fuse's hooks/free space if it touches them, and is not included in the name-entry checksum (ChecksumDisplay runs inside `ne`) | code order (INFERRED consequences) |
| UI hooks | Patches view: warning "Warning: Adding external patches may cause problems. Use at your own risk."; Format radio `name=patchtype` values `IPS` / `GRA` ("Relink Obj/Tar"); IPS view has "Before:" and "After:" drop boxes (`multiple`), each entry listed as " • name X" with an X to remove it; relink view has one box, archive entries expandable with +/- and members removable only if `removable` | 5649-5854 |
| History | IronSoul's original features were distributed as IPS files to apply "either before or after randomizing, however before is recommended" (fusecv, resp_448cff.json 2024-04-07: `aosrand_hidden_equiptment.ips`, `aosrand_hide_dropinfo.ips`, `aos_chaos2sp.ips`; 2024-05-02 `aosrand_onedrop.ips`). They became `hidePickups` (two parts), `chaos=Spiral` and `dropOnce` in Update 64 | resp_448cff.json, changelog |

## 8. Conflict analysis

### 8.1 The CopperSoul QoL conflict at `0x080D7080`

* What Fuse writes there (VERIFIED, runtime trace + listing): `0x080D7080`-`0x080D7087` = `00 48 00 47 05 D0 70 08` = `ldr r0,[pc,#0] ; bx r0 ; .word 0x0870D005`, written by `tweaks.LevelExperiance$.bp` (pretty 12146-12231, origin `t.w(135098496)` at 12187) **only for `levelexp=BossLevels4` or `levelexp=BossLevels6`**. Target code `0x0870D004`-`0x0870D02B` calls the level-up check `0x08033CAC` for the player structure `0x0201325C` and, if a level was gained, `0x080455BC` (INFERRED: level-up effect). This is the "delayed level up from bosses that drop souls" fix of Update 74, together with hooks `0x08044550` and `0x08033CC6`/`0x08033D78`.
* Presets with BossLevels: CopperSoul2024, CopperSoul2026 (both `BossLevels6`). IronSoul uses `Lvl1` (writes only `0x08033CDF`).
* The QoL author reported (Discord #iron-soul msg 1379163867984171081, 2025-06-02) that the original QoL build conflicted at `080D7080` and that the bytes were moved; the QoL bundle (`research/qol/assets/index-BvE3OyEr.js`) contains no ROM-address constant between `0x080D6000` and `0x080D9000` (VERIFIED by scanning all 187 `0x08xxxxxx` constants), consistent with that. The exact QoL write ranges belong to the QoL document; use `docs/re/fuse-rom-usage.json` to intersect.
* Proximity hints (INFERRED; QoL constants are not necessarily write sites): QoL constants within 0x40 bytes of Fuse writes:

| QoL constant | Nearest Fuse write | Distance | Fuse feature / when |
|---|---|---|---|
| `0x080685D0` | `0x080685C4`-`0x080685CB` stub and `0x080685D4` branch | 5 / 4 bytes | DropOnceOnly (`dropOnce=true`: IronSoul, CopperSoul2024/2026) — **highest risk**: Fuse's code returns to `0x080685CC` and branches from `0x080685D4` |
| `0x0806711C`, `0x080671A4` | `0x08067120`, `0x080671A8` stubs | 4 bytes | ShopSouls (`shopSouls≠Vanilla`; not in the CopperSoul presets) |
| `0x08044532` | `0x08044550` stub | 0x1E | LevelExperiance BossLevels (CopperSoul presets) |
| `0x08033DB8` | `0x08033D78`, `0x08033D82`, `0x08033D86` | 0x32-0x3F | LevelExperiance |
| `0x0805D01C` | `0x0805D014` | 8 | StartingSoulRandomize (always) |
| `0x0800F30E`, `0x0800F3B2` | `0x0800F346`, `0x0800F394`, `0x0800F36C` | 0x1B-0x3F | PickupsEncode (obfPickups), PickupReserveSlots (enemy≠Vanilla: all Soul presets) |
| `0x08021834` | `0x08021800` stub | 0x2D | BaloreKnockback (bigtoss) |
| `0x08000256` | `0x08000220` stub | 0x2F | StartTeleport (telestart) |
| `0x08507128` | `0x08507110`-`0x0850711B` (string pointers 374-376) | 0xD | Dracula book texts (always; texts rewritten in place, pointers unchanged) |
| `0x087AC000` | end of Fuse allocator `0x087ABFFF` | adjacent | QoL/Shanoa data block starts right after Fuse's space |

### 8.2 Rules for a DiamondSoul patch layered on Fuse

1. Do not touch `0x08651200`-`0x087ABFFF` (Fuse free space, section 3) unless the feature is known to be off; prefer `0x087AC000`+ only after checking what the QoL patch uses there, or the 24-byte gap `0x086511E8`-`0x086511FF` for tiny data.
2. Do not hook any address in section 4.3 for the options you combine with, and stay clear of the *return points* of Fuse stubs (stub address + stub length) and of the vanilla range a Fuse redirect replaces (`0x080C7B54`-`0x080C7B9B`, `0x08021278`-`0x080212C7`, `0x0806AF98`-`0x0806B04A`, all always on).
3. Tables Fuse rewrites always: enemy table `0x080E9644` (113 x 0x24 bytes: drops always, souls by default, stats with enemystat), item-location entities, Hammer shop list `0x08526C04`, text entries 374-376. Patch them before randomizing only if the randomizer is meant to see the change; otherwise re-apply after.
4. A relink-based DiamondSoul would move everything (section 6.5) and cannot be combined with IPS patches in Fuse's UI; Fuse's own fixed-address writes still land correctly because they are rebased, but QoL (an IPS) would not.

## 9. Reproduction

```
export PATH="$PWD/.tools/node:$PATH"
# 1) trace one configuration (default, or a share-link query / preset)
node tools/re/fuse-rom-writes.js run --query "levelexp=BossLevels6&dropOnce=true" --verbose --json /tmp/run.json
node tools/re/fuse-rom-writes.js run --preset CopperSoul2026 --verbose
# 2) full sweep (137 configs with 20260913, 136 with 20260531; x fills A,B; ~50 min single process, use --filter to split)
node tools/re/fuse-rom-writes.js sweep --out <dir> [--filter '^preset:']
# 3) catalogue + listings, and the JSON
node tools/re/fuse-patch-catalog.js <dir> --report --json cat.json --listing listing.txt
node tools/re/fuse-rom-usage-build.js <dir> docs/re/fuse-rom-usage.json
# 4) disassembly of every patch for chosen configs (fill P = pointer-sane synthetic ROM)
node tools/re/fuse-rom-writes.js listing --configs ";;preset:IronSoul;;levelexp=BossLevels4" --out listing.txt
node tools/re/fuse-rom-writes.js listing --fill P --configs "hidePickups=true"
# 5) statement table of the instrumented randomize function (ne; labels keep the Zt# prefix), static address constants
node tools/re/fuse-rom-writes.js zt-statements
node tools/re/fuse-static-addrs.js --class 'LevelExperiance|DropOnce'
# 6) ELF / tar inspection and the relink probe
node tools/re/elf-dump.js research/fuse-data/m18.o
node tools/re/elf-dump.js research/sdk/sound_play_rotate.tar
node tools/re/fuse-relink-probe.js research/sdk/sound_filter_hit.tar research/sdk/sound_hook_t1.tar --peek 80E03E0
```

All scripts are deterministic for a given seed (default 0) and fill.

Gap G1 additions. `run`, `listing` and `sweep` accept `--rom <file>` (a user-supplied dump, or the synthetic world). With `--rom` the item-entity forcing is off. `sweep --rom` traces each config once and writes the summary under each `--fills` label (default A,B), so the builder lists every observed address. `--no-bytes` keeps byte values off disk. The whole real-ROM pipeline is `node tools/re/golden-run.js --rom <dump> [--update-rom-usage]` (fuse-pipeline.md 11.6). Smoke test without a ROM: `node tools/re/golden-synth-world.js world.bin && node tools/re/fuse-rom-writes.js sweep --rom world.bin --fills A --out <dir>`.

Caveat VERIFIED in G1: the tracer suppresses `Zt`'s ROM clone (`rom.U = () => rom`). Stages that read the **original** ROM, which so far means only the Dracula book texts (`pa`), therefore see already-modified data. Write *addresses* are faithful, and the console log is identical to the untracked engine. Byte values for such stages must come from `fuse-headless.js`.

## 10. Open questions / not verified

1. **Real-ROM values.** Every byte that depends on vanilla data (wrapper contents of GraphicsAllocFixes, original Minotaur init pointer, randomized table values) is synthetic. With a clean ROM, run `fuse-rom-writes.js run --rom <dump>` (the `--rom` flag was added for Gap G1), or the whole `golden-run.js`, to get real bytes. The input checksum `0x8EC1D811` is never checked by this tracer. `golden-run.js` checks it first.
2. **Stages in 4.4** (EnemyRandomizer, DoorRandomizer, EnemyGuarenteeSoul, WeaponStatRando, PaletteRando, MusicPitchRando, DoubleChaos list contents, PickupsEncode entity encoding, Dracula texts, HidePickups tile location) were documented from code only. *Gap G1:* all ten now run to completion on the synthetic world, and their write shapes are VERIFIED (table under 4.4). Their **real** write sets still need the user's ROM.
3. **Item-location entities**: with real data Fuse may also write entity +5 (type := 4) and +8 (pickup flag 160..191). The synthetic run pre-set +5, so those bytes were not observed. *Gap G1:* now observed on the synthetic world: non-pickups get `+5 := 4` and `+8 :=` flags 160, 161, … in placement order. How many real locations are non-pickups is recorded by `golden-run.js` (`rom-facts.json` `itemLocations.nonPickup`; it must be ≤ 32).
4. **Purpose of single-op fixes** (CutsceneSkip, ChaosRingSpawnFix, SkeletonFix, MovingPlatformFix, MimicLagFix, the BuerBael hooks) is inferred from names/changelog; mapping "fish head" (Update 65) to a specific tweak was not possible (candidates: SkeletonFix or one of the BuerBaelFix hooks).
5. **Relink-append overlap with DoubleChaos** (section 6.6): both addresses are VERIFIED, but the overwrite itself was not executed (DoubleChaos fails on synthetic data). *Gap G1:* DoubleChaos now runs on the synthetic world (120 B at `0x08651200`). Executing the overlap still needs a relink-consistent world, i.e. `fuse-relink-probe.js` combined with `golden-synth-world.js`. Not done.
6. **ShopPriceRando** wrote only two words on synthetic data; the real set of price fields is data-dependent and was not enumerated.
7. Exact QoL write ranges are out of scope here (QoL document); section 8.1 lists only constant-proximity hints.

## 11. Page version 20260913: what changes in the ROM

Compared with 20260531 for the same query and seed (generated with both bundles on the clean ROM through `tools/re/fuse-headless.js` engine `ui`, 2026-10-24; outputs kept in memory). Item placement and the spoiler log are identical; `consumstat` is off unless stated.

| Change | Where | When | Status |
|---|---|---|---|
| **Disc Armor fix** (`DiscArmorFreezeFix$`, Update 102; statement `Zt#85.1` in the 20260913 trace numbering) | 8-byte hook at `0x080B20B0`-`0x080B20B7` in Disc Armor's code, right after its `bl 0x0806DFF8` (GetRoomEntitySlot); when no room-entity slot is free it continues at `0x080B20F8` instead of locking up, otherwise at `0x080B20B8`. A 28-byte helper goes into the allocator after NemesisFix (`0x0870F064`-`0x0870F07F` on Normal; `0x0870F370`-`0x0870F38B` on IronSoul) | always | VERIFIED (code: function `ta`, pretty 8572; ROM diff; `tests/fuse-relink-rebase.test.ts` sees `0x0870F000-0x0870F07F` for Normal) |
| **Longer `engine_pickup_reserve`** (Update 100, section 5) | the object grows from 0x1A0 to 0x1F4 bytes plus its 10-byte table, so Fuse's allocator (`0x0870F000`) is 0x78 bytes longer and every later object moves by +0x5C (Minotaur object `0x0870F228` → `0x0870F284`, enemy-name object `0x0870F25C` → `0x0870F2B8`, Nemesis object `0x0870F2B0` → `0x0870F30C`); only the pointers into it change (`0x0800F2C4`, `0x0800F370`, `0x0800F6E4`, `0x080448E0`, `0x080474DC`, `0x080C7B58`, `0x080E9938`). The allocator ends at `0x0870F38C` instead of `0x0870F314` with CopperSoul2026 | enemy≠Vanilla | VERIFIED (ROM diff) |
| `ChecksumDisplay` table `0x08701400`-`0x0870142F` | follows the changed output | always | VERIFIED |
| **`consumstat=Random`** (`ConsumableStatRando$`, Update 101; statement `Zt#83.0`) | the consumable records (25 × 16 bytes from `0x08505B3C`; amount at `+0x0A`), string pointers of entries 91-115 at `0x08506CA4`-`0x08506D06` (table `0x08506B38`), recoloured consumable icon tiles (about `0x081C5E00`-`0x081C6C41`, run-dependent), about 0x1A8-0x1C8 bytes of names, status table and code in the allocator, the `consumable_status` object (m17) and the hook at `0x0804B82C`-`0x0804B833` (replaces the use-item call `bl 0x0804B36C`) | consumstat=Random | VERIFIED (ROM diff, code); semantics of the status routines INFERRED |

Nothing else changes: the entity allocator routines (`0x08000DA0`, `0x0806DFF8`), the Nemesis and Minotaur objects (identical bytes, moved), and the Headhunter / Balore edits are the same; the only new ROM addresses in the code are `0x0804B82C` / `0x0804B834` (consumstat) and `0x080B20B0` / `0x080B20B8` / `0x080B20F8` (Disc Armor); no fixed free-space region was added, and the allocator is still `0x9D000` bytes from `0x0870F000`. The 2026-10-24 impact analysis found no byte that both the beta and the CopperSoul QoL patch or the DiamondSoul layer write (with `consumstat=Random` the nearest QoL writes, the Softcore hook `0x0804B842` and the Weapon Box icons from `0x081C6A44`, are 1-14 bytes away and in neither QoL preset; DiamondSoul's weapon names at `0x08506D24` are 29 bytes after the last consumstat pointer).

In relink mode the new writes cover one BL site (`0x0804B82E`) and 25 pointer sites (entries 91-115), with `consumstat=Random` only.

Still to redo for 20260913 (needs the ROM, about 40 min in the golden run): the full write trace of sections 3-4 (`fuse-rom-writes.js sweep`, 137 configurations now) and `docs/re/fuse-rom-usage.json`.

## Appendix A. Disassembly of selected patches (runtime capture, fill A seed 0; HidePickups from fill P)

Produced by `node tools/re/fuse-rom-writes.js listing --configs "..."` (section 9) with `tools/re/thumb-disasm.js`. Addresses are GBA addresses; literal-pool words are shown as `.word`. Values that come from the ROM (for example the original destructor pointer in each GraphicsAllocFixes wrapper, here `0x16614FC2`) are synthetic. Allocator addresses (`0x0870F0xx`) correspond to the configuration in which the block was first captured (enemy rando on).

```

#### Zt#81.2@L5263 > tweaks.WoodenDoorFailsafe$.bc
-- Wu patch @ 0x0870AC00 len 24 (file 0x70AC00)
  0x870AC00   f021      movs r1, #240  @ 0xF0
  0x870AC02   c172      strb r1, [r0, #11 @0xB]
  0x870AC04   4230      adds r0, #66  @ 0x42
  0x870AC06   0024      movs r4, #0
  0x870AC08   055f      ldrsh r5, [r0, r4]
  0x870AC0A   0148      ldr r0, [pc, #4]  @ =0x84F0B14
  0x870AC0C   014a      ldr r2, [pc, #4]  @ =0x804DC2D
  0x870AC0E   1047      bx r2
  0x870AC10   140b4f08  .word 0x84F0B14
  0x870AC14   2ddc0408  .word 0x804DC2D
-- Wu patch @ 0x0804DC24 len 8 (file 0x4DC24)
  0x804DC24   0049      ldr r1, [pc, #0]  @ =0x870AC01
  0x804DC26   0847      bx r1
  0x804DC28   01ac7008  .word 0x870AC01
-- Wu patch @ 0x0870AC18 len 64 (file 0x70AC18)
  0x870AC18   f87a      ldrb r0, [r7, #11 @0xB]
  0x870AC1A   0138      subs r0, #1
  0x870AC1C   f872      strb r0, [r7, #11 @0xB]
  0x870AC1E   0028      cmp r0, #0
  0x870AC20   0bd1      bne 0x870AC3A
  0x870AC22   0320      movs r0, #3
  0x870AC24   b872      strb r0, [r7, #10 @0xA]
  0x870AC26   084a      ldr r2, [pc, #32]  @ =0x200042C
  0x870AC28   0848      ldr r0, [pc, #32]  @ =0xFFFFFEFE
  0x870AC2A   1168      ldr r1, [r2, #0]
  0x870AC2C   0840      ands r0, r1
  0x870AC2E   1060      str r0, [r2, #0]
  0x870AC30   074a      ldr r2, [pc, #28]  @ =0x200A074
  0x870AC32   1178      ldrb r1, [r2, #0]
  0x870AC34   0220      movs r0, #2
  0x870AC36   0843      orrs r0, r1
  0x870AC38   1070      strb r0, [r2, #0]
  0x870AC3A   2978      ldrb r1, [r5, #0]
  0x870AC3C   4020      movs r0, #64  @ 0x40
  0x870AC3E   0840      ands r0, r1
  0x870AC40   2021      movs r1, #32  @ 0x20
  0x870AC42   044a      ldr r2, [pc, #16]  @ =0x804DC7D
  0x870AC44   1047      bx r2
  0x870AC46   0000      movs r0, r0
  0x870AC48   2c040002  .word 0x200042C
  0x870AC4C   fefeffff  .word 0xFFFFFEFE
  0x870AC50   74a00002  .word 0x200A074
  0x870AC54   7ddc0408  .word 0x804DC7D
-- Wu patch @ 0x0804DC74 len 8 (file 0x4DC74)
  0x804DC74   0048      ldr r0, [pc, #0]  @ =0x870AC19
  0x804DC76   0047      bx r0
  0x804DC78   19ac7008  .word 0x870AC19


#### Zt#81.8@L5263 > tweaks.BonePillarFix$.bc
-- Wu patch @ 0x0870B200 len 24 (file 0x70B200)
  0x870B200   4a46      mov r2, r9
  0x870B202   013a      subs r2, #1
  0x870B204   3a86      strh r2, [r7, #48 @0x30]
  0x870B206   002a      cmp r2, #0
  0x870B208   01d1      bne 0x870B20E
  0x870B20A   0120      movs r0, #1
  0x870B20C   0190      str r0, [sp, #4]
  0x870B20E   0149      ldr r1, [pc, #4]  @ =0x80B3D45
  0x870B210   0847      bx r1
  0x870B212   0000      movs r0, r0
  0x870B214   453d0b08  .word 0x80B3D45
-- Wu patch @ 0x080B3D3C len 8 (file 0xB3D3C)
  0x80B3D3C   0048      ldr r0, [pc, #0]  @ =0x870B201
  0x80B3D3E   0047      bx r0
  0x80B3D40   01b27008  .word 0x870B201


#### Zt#81.10@L5263 > tweaks.MinotaurFix$.bc
-- Wu patch @ 0x0870B400 len 44 (file 0x70B400)
  0x870B400   061c      movs r6, r0  @ adds #0
  0x870B402   7769      ldr r7, [r6, #20 @0x14]
  0x870B404   b87a      ldrb r0, [r7, #10 @0xA]
  0x870B406   0628      cmp r0, #6
  0x870B408   04d1      bne 0x870B414
  0x870B40A   0148      ldr r0, [pc, #4]  @ =0x80B025B
  0x870B40C   0047      bx r0
  0x870B40E   0000      movs r0, r0
  0x870B410   5b020b08  .word 0x80B025B
  0x870B414   b07a      ldrb r0, [r6, #10 @0xA]
  0x870B416   0028      cmp r0, #0
  0x870B418   01d0      beq 0x870B41E
  0x870B41A   0249      ldr r1, [pc, #8]  @ =0x80B0253
  0x870B41C   0847      bx r1
  0x870B41E   0249      ldr r1, [pc, #8]  @ =0x80B0263
  0x870B420   0847      bx r1
  0x870B422   0000      movs r0, r0
  0x870B424   53020b08  .word 0x80B0253
  0x870B428   63020b08  .word 0x80B0263
-- Wu patch @ 0x080B0248 len 8 (file 0xB0248)
  0x80B0248   0049      ldr r1, [pc, #0]  @ =0x870B401
  0x80B024A   0847      bx r1
  0x80B024C   01b47008  .word 0x870B401
-- Wu patch @ 0x080B0716 len 2 (file 0xB0716)
  0x80B0716   07e0      b 0x80B0728


#### Zt#81.12@L5263 > tweaks.GraphicsAllocFixes$.bc
-- Wu patch @ 0x0870B800 len 2 (file 0x70B800)
  0x870B800   0847      bx r1
-- Wu patch @ 0x0870B804 len 60 (file 0x70B804)
  0x870B804   10b5      push {r4, lr}
  0x870B806   041c      movs r4, r0  @ adds #0
  0x870B808   0c49      ldr r1, [pc, #48]  @ =0x16614FC2
  0x870B80A   fff7f9ff  bl 0x870B800
  0x870B80E   2068      ldr r0, [r4, #0]
  0x870B810   0028      cmp r0, #0
  0x870B812   0bd1      bne 0x870B82C
  0x870B814   074a      ldr r2, [pc, #28]  @ =0x20131C8
  0x870B816   1068      ldr r0, [r2, #0]
  0x870B818   0121      movs r1, #1
  0x870B81A   4942      negs r1, r1
  0x870B81C   8842      cmp r0, r1
  0x870B81E   05d0      beq 0x870B82C
  0x870B820   0c28      cmp r0, #12  @ 0xC
  0x870B822   03da      bge 0x870B82C
  0x870B824   1160      str r1, [r2, #0]
  0x870B826   0449      ldr r1, [pc, #16]  @ =0x803B981
  0x870B828   fff7eaff  bl 0x870B800
  0x870B82C   10bc      pop {r4}
  0x870B82E   01bc      pop {r0}
  0x870B830   0047      bx r0
  0x870B832   0000      movs r0, r0
  0x870B834   c8310102  .word 0x20131C8
  0x870B838   81b90308  .word 0x803B981
  0x870B83C   c24f6116  .word 0x16614FC2
-- Wu patch @ 0x0870B840 len 60 (file 0x70B840)
  0x870B840   10b5      push {r4, lr}
  0x870B842   041c      movs r4, r0  @ adds #0
  0x870B844   0c49      ldr r1, [pc, #48]  @ =0x8109DBD3
  0x870B846   fff7dbff  bl 0x870B800
  0x870B84A   2068      ldr r0, [r4, #0]
  0x870B84C   0028      cmp r0, #0
  0x870B84E   0bd1      bne 0x870B868
  0x870B850   074a      ldr r2, [pc, #28]  @ =0x20131C8
  0x870B852   1068      ldr r0, [r2, #0]
  0x870B854   0121      movs r1, #1
  0x870B856   4942      negs r1, r1
  0x870B858   8842      cmp r0, r1
  0x870B85A   05d0      beq 0x870B868
  0x870B85C   0c28      cmp r0, #12  @ 0xC
  0x870B85E   03da      bge 0x870B868
  0x870B860   1160      str r1, [r2, #0]
  0x870B862   0449      ldr r1, [pc, #16]  @ =0x803B981
  0x870B864   fff7ccff  bl 0x870B800
  0x870B868   10bc      pop {r4}
  0x870B86A   01bc      pop {r0}
  0x870B86C   0047      bx r0
  0x870B86E   0000      movs r0, r0
  0x870B870   c8310102  .word 0x20131C8
  0x870B874   81b90308  .word 0x803B981
  0x870B878   d3db0981  .word 0x8109DBD3
-- ... 58 more wrappers of the same shape (0x0870B8B8..0x0870CBBB) omitted

#### Zt#85.1@L5269 > tweaks.ChecksumDisplay$.bc
-- Wu patch @ 0x08701430 len 84 (file 0x701430)
  0x8701430   0024      movs r4, #0
  0x8701432   4a46      mov r2, r9
  0x8701434   2321      movs r1, #35  @ 0x23
  0x8701436   3620      movs r0, #54  @ 0x36
  0x8701438   5054      strb r0, [r2, r1]
  0x870143A   0f49      ldr r1, [pc, #60]  @ =0x8701400
  0x870143C   a000      lsls r0, r4, #2
  0x870143E   0918      adds r1, r1, r0
  0x8701440   4a46      mov r2, r9
  0x8701442   0888      ldrh r0, [r1, #0]
  0x8701444   1080      strh r0, [r2, #0]
  0x8701446   4888      ldrh r0, [r1, #2]
  0x8701448   9080      strh r0, [r2, #4]
  0x870144A   042c      cmp r4, #4
  0x870144C   02d1      bne 0x8701454
  0x870144E   2321      movs r1, #35  @ 0x23
  0x8701450   1d20      movs r0, #29  @ 0x1D
  0x8701452   5054      strb r0, [r2, r1]
  0x8701454   03a1      add r1, pc, #12  @ =0x8701464
  0x8701456   0122      movs r2, #1
  0x8701458   0a43      orrs r2, r1
  0x870145A   9646      mov lr, r2
  0x870145C   0749      ldr r1, [pc, #28]  @ =0x803AC41
  0x870145E   5046      mov r0, r10
  0x8701460   0847      bx r1
  0x8701462   0000      movs r0, r0
  0x8701464   0134      adds r4, #1
  0x8701466   0c2c      cmp r4, #12  @ 0xC
  0x8701468   e7db      blt 0x870143A
  0x870146A   4820      movs r0, #72  @ 0x48
  0x870146C   1021      movs r1, #16  @ 0x10
  0x870146E   369c      ldr r4, [sp, #216]
  0x8701470   4a46      mov r2, r9
  0x8701472   034d      ldr r5, [pc, #12]  @ =0x80064F1
  0x8701474   2847      bx r5
  0x8701476   0000      movs r0, r0
  0x8701478   00147008  .word 0x8701400
  0x870147C   41ac0308  .word 0x803AC41
  0x8701480   f1640008  .word 0x80064F1
-- Wu patch @ 0x080064E8 len 8 (file 0x64E8)
  0x80064E8   0048      ldr r0, [pc, #0]  @ =0x8701431
  0x80064EA   0047      bx r0
  0x80064EC   31147008  .word 0x8701431


#### Zt#16.1@L2199 > tweaks.PickupReserveSlots$.cp
-- Wu patch @ 0x0870F1A0 len 24 (file 0x70F1A0)
  0x870F1A0   6060      str r0, [r4, #4]
  0x870F1A2   5046      mov r0, r10
  0x870F1A4   a060      str r0, [r4, #8]
  0x870F1A6   a068      ldr r0, [r4, #8]
  0x870F1A8   301c      movs r0, r6  @ adds #0
  0x870F1AA   fff72aff  bl 0x870F002
  0x870F1AE   0148      ldr r0, [pc, #4]  @ =0x800F6E9
  0x870F1B0   0047      bx r0
  0x870F1B2   0000      movs r0, r0
  0x870F1B4   e9f60008  .word 0x800F6E9
-- Wu patch @ 0x0800F6E0 len 8 (file 0xF6E0)
  0x800F6E0   0049      ldr r1, [pc, #0]  @ =0x870F1A1
  0x800F6E2   0847      bx r1
  0x800F6E4   a1f17008  .word 0x870F1A1
-- Wu patch @ 0x0870F1B8 len 40 (file 0x70F1B8)
  0x870F1B8   0428      cmp r0, #4
  0x870F1BA   04d1      bne 0x870F1C6
  0x870F1BC   281c      movs r0, r5  @ adds #0
  0x870F1BE   fff783ff  bl 0x870F0C8
  0x870F1C2   0028      cmp r0, #0
  0x870F1C4   03d1      bne 0x870F1CE
  0x870F1C6   034a      ldr r2, [pc, #12]  @ =0x8000F39
  0x870F1C8   1b20      movs r0, #27  @ 0x1B
  0x870F1CA   0349      ldr r1, [pc, #12]  @ =0x800F23D
  0x870F1CC   0847      bx r1
  0x870F1CE   0348      ldr r0, [pc, #12]  @ =0x800F4C5
  0x870F1D0   0047      bx r0
  0x870F1D2   0000      movs r0, r0
  0x870F1D4   390f0008  .word 0x8000F39
  0x870F1D8   3df20008  .word 0x800F23D
  0x870F1DC   c5f40008  .word 0x800F4C5
-- Wu patch @ 0x0800F238 len 4 (file 0xF238)
  0x800F238   2249      ldr r1, [pc, #136]  @ =?
  0x800F23A   0847      bx r1
-- Wu patch @ 0x0870F1E0 len 48 (file 0x70F1E0)
  0x870F1E0   1068      ldr r0, [r2, #0]
  0x870F1E2   0840      ands r0, r1
  0x870F1E4   0028      cmp r0, #0
  0x870F1E6   03d0      beq 0x870F1F0
  0x870F1E8   0048      ldr r0, [pc, #0]  @ =0x800F447
  0x870F1EA   0047      bx r0
  0x870F1EC   47f40008  .word 0x800F447
  0x870F1F0   1978      ldrb r1, [r3, #0]
  0x870F1F2   0120      movs r0, #1
  0x870F1F4   0429      cmp r1, #4
  0x870F1F6   02dd      ble 0x870F1FE
  0x870F1F8   0929      cmp r1, #9
  0x870F1FA   00dc      bgt 0x870F1FE
  0x870F1FC   0130      adds r0, #1
  0x870F1FE   fff78dff  bl 0x870F11C
  0x870F202   231c      movs r3, r4  @ adds #0
  0x870F204   3633      adds r3, #54  @ 0x36
  0x870F206   0148      ldr r0, [pc, #4]  @ =0x800F375
  0x870F208   0047      bx r0
  0x870F20A   0000      movs r0, r0
  0x870F20C   75f30008  .word 0x800F375
-- Wu patch @ 0x0800F36C len 8 (file 0xF36C)
  0x800F36C   0048      ldr r0, [pc, #0]  @ =0x870F1E1
  0x800F36E   0047      bx r0
  0x800F370   e1f17008  .word 0x870F1E1
-- Wu patch @ 0x0870F210 len 24 (file 0x70F210)
  0x870F210   301c      movs r0, r6  @ adds #0
  0x870F212   fff7b1ff  bl 0x870F178
  0x870F216   301c      movs r0, r6  @ adds #0
  0x870F218   4230      adds r0, #66  @ 0x42
  0x870F21A   0088      ldrh r0, [r0, #0]
  0x870F21C   311c      movs r1, r6  @ adds #0
  0x870F21E   4631      adds r1, #70  @ 0x46
  0x870F220   004a      ldr r2, [pc, #0]  @ =0x80448E5
  0x870F222   1047      bx r2
  0x870F224   e5480408  .word 0x80448E5
-- Wu patch @ 0x080448DA len 10 (file 0x448DA)
  0x80448DA   0148      ldr r0, [pc, #4]  @ =0x870F211
  0x80448DC   0047      bx r0
  0x80448DE   0000      movs r0, r0
  0x80448E0   11f27008  .word 0x870F211


#### Zt#38.1@L4951
-- Wu patch @ 0x08708000 len 48 (file 0x708000)
  0x8708000   074b      ldr r3, [pc, #28]  @ =0x2013269
  0x8708002   0021      movs r1, #0
  0x8708004   5878      ldrb r0, [r3, #1]
  0x8708006   0828      cmp r0, #8
  0x8708008   00d0      beq 0x870800C
  0x870800A   0131      adds r1, #1
  0x870800C   054b      ldr r3, [pc, #20]  @ =0x200037E
  0x870800E   1888      ldrh r0, [r3, #0]
  0x8708010   054b      ldr r3, [pc, #20]  @ =0x420
  0x8708012   1840      ands r0, r3
  0x8708014   9842      cmp r0, r3
  0x8708016   00d0      beq 0x870801A
  0x8708018   0131      adds r1, #1
  0x870801A   0448      ldr r0, [pc, #16]  @ =0x80D4D03
  0x870801C   0047      bx r0
  0x870801E   0000      movs r0, r0
  0x8708020   69320102  .word 0x2013269
  0x8708024   7e030002  .word 0x200037E
  0x8708028   20040000  .word 0x420
  0x870802C   034d0d08  .word 0x80D4D03
-- Wu patch @ 0x080D4CEA len 2 (file 0xD4CEA)
  0x80D4CEA   0847      bx r1


#### Zt#42.0.1@L5015 > tweaks.CharInitHook$.bp
-- Wu patch @ 0x08700C00 len 92 (file 0x700C00)
  0x8700C00   0120      movs r0, #1
  0x8700C02   4022      movs r2, #64  @ 0x40
  0x8700C04   1202      lsls r2, r2, #8
  0x8700C06   1043      orrs r0, r2
  0x8700C08   0d4a      ldr r2, [pc, #52]  @ =0x2000340
  0x8700C0A   1060      str r0, [r2, #0]
  0x8700C0C   0d4a      ldr r2, [pc, #52]  @ =0x201331C
  0x8700C0E   0120      movs r0, #1
  0x8700C10   0732      adds r2, #7
  0x8700C12   0001      lsls r0, r0, #4
  0x8700C14   1070      strb r0, [r2, #0]
  0x8700C16   0c4a      ldr r2, [pc, #48]  @ =0x2013269
  0x8700C18   1020      movs r0, #16  @ 0x10
  0x8700C1A   1070      strb r0, [r2, #0]
  0x8700C1C   0b4a      ldr r2, [pc, #44]  @ =0x2013317
  0x8700C1E   0120      movs r0, #1
  0x8700C20   1070      strb r0, [r2, #0]
  0x8700C22   0b4a      ldr r2, [pc, #44]  @ =0x2013392
  0x8700C24   0120      movs r0, #1
  0x8700C26   1070      strb r0, [r2, #0]
  0x8700C28   1071      strb r0, [r2, #4]
  0x8700C2A   0a4a      ldr r2, [pc, #40]  @ =0x2013374
  0x8700C2C   0120      movs r0, #1
  0x8700C2E   0001      lsls r0, r0, #4
  0x8700C30   1070      strb r0, [r2, #0]
  0x8700C32   ce24      movs r4, #206  @ 0xCE
  0x8700C34   a400      lsls r4, r4, #2
  0x8700C36   0a19      adds r2, r1, r4
  0x8700C38   d020      movs r0, #208  @ 0xD0
  0x8700C3A   074d      ldr r5, [pc, #28]  @ =0x80145EC
  0x8700C3C   af46      mov pc, r5
  0x8700C3E   0000      movs r0, r0
  0x8700C40   40030002  .word 0x2000340
  0x8700C44   1c330102  .word 0x201331C
  0x8700C48   69320102  .word 0x2013269
  0x8700C4C   17330102  .word 0x2013317
  0x8700C50   92330102  .word 0x2013392
  0x8700C54   74330102  .word 0x2013374
  0x8700C58   ec450108  .word 0x80145EC
-- Wu patch @ 0x080145E4 len 8 (file 0x145E4)
  0x80145E4   0048      ldr r0, [pc, #0]  @ =0x8700C00
  0x80145E6   8746      mov pc, r0
  0x80145E8   000c7008  .word 0x8700C00


#### Zt#54.1@L5112 > tweaks.LevelExperiance$.bp
-- Wu patch @ 0x0870D000 len 2 (file 0x70D000)
  0x870D000   0847      bx r1
-- Wu patch @ 0x0870D004 len 40 (file 0x70D004)
  0x870D004   0649      ldr r1, [pc, #24]  @ =0x8033CAD
  0x870D006   0748      ldr r0, [pc, #28]  @ =0x201325C
  0x870D008   fff7faff  bl 0x870D000
  0x870D00C   0028      cmp r0, #0
  0x870D00E   03d0      beq 0x870D018
  0x870D010   0549      ldr r1, [pc, #20]  @ =0x80455BD
  0x870D012   0020      movs r0, #0
  0x870D014   fff7f4ff  bl 0x870D000
  0x870D018   f0bc      pop {r4, r5, r6, r7}
  0x870D01A   01bc      pop {r0}
  0x870D01C   0047      bx r0
  0x870D01E   0000      movs r0, r0
  0x870D020   ad3c0308  .word 0x8033CAD
  0x870D024   5c320102  .word 0x201325C
  0x870D028   bd550408  .word 0x80455BD
-- Wu patch @ 0x080D7080 len 8 (file 0xD7080)
  0x80D7080   0048      ldr r0, [pc, #0]  @ =0x870D005
  0x80D7082   0047      bx r0
  0x80D7084   05d07008  .word 0x870D005
-- Wu patch @ 0x0870D02C len 56 (file 0x70D02C)
  0x870D02C   0120      movs r0, #1
  0x870D02E   8840      lsls r0, r1
  0x870D030   1988      ldrh r1, [r3, #0]
  0x870D032   0843      orrs r0, r1
  0x870D034   1880      strh r0, [r3, #0]
  0x870D036   151c      movs r5, r2  @ adds #0
  0x870D038   0649      ldr r1, [pc, #24]  @ =0x8033CAD
  0x870D03A   0748      ldr r0, [pc, #28]  @ =0x201325C
  0x870D03C   fff7e0ff  bl 0x870D000
  0x870D040   0028      cmp r0, #0
  0x870D042   03d0      beq 0x870D04C
  0x870D044   0549      ldr r1, [pc, #20]  @ =0x80455BD
  0x870D046   0020      movs r0, #0
  0x870D048   fff7daff  bl 0x870D000
  0x870D04C   2a1c      movs r2, r5  @ adds #0
  0x870D04E   0448      ldr r0, [pc, #16]  @ =0x804455B
  0x870D050   0047      bx r0
  0x870D052   0000      movs r0, r0
  0x870D054   ad3c0308  .word 0x8033CAD
  0x870D058   5c320102  .word 0x201325C
  0x870D05C   bd550408  .word 0x80455BD
  0x870D060   5b450408  .word 0x804455B
-- Wu patch @ 0x08044550 len 8 (file 0x44550)
  0x8044550   0048      ldr r0, [pc, #0]  @ =0x870D02D
  0x8044552   0047      bx r0
  0x8044554   2dd07008  .word 0x870D02D
-- Wu patch @ 0x0870D064 len 48 (file 0x70D064)
  0x870D064   084a      ldr r2, [pc, #32]  @ =0x200037E
  0x870D066   0949      ldr r1, [pc, #36]  @ =0x9C72
  0x870D068   1088      ldrh r0, [r2, #0]
  0x870D06A   0840      ands r0, r1
  0x870D06C   0122      movs r2, #1
  0x870D06E   0021      movs r1, #0
  0x870D070   1042      tst r0, r2
  0x870D072   00d0      beq 0x870D076
  0x870D074   0131      adds r1, #1
  0x870D076   4008      lsrs r0, r0, #1
  0x870D078   0028      cmp r0, #0
  0x870D07A   f9d1      bne 0x870D070
  0x870D07C   4f08      lsrs r7, r1, #1
  0x870D07E   0449      ldr r1, [pc, #16]  @ =0x8033CDD
  0x870D080   6a7f      ldrb r2, [r5, #29 @0x1D]
  0x870D082   101c      movs r0, r2  @ adds #0
  0x870D084   0847      bx r1
  0x870D086   0000      movs r0, r0
  0x870D088   7e030002  .word 0x200037E
  0x870D08C   729c0000  .word 0x9C72
  0x870D090   dd3c0308  .word 0x8033CDD
-- Wu patch @ 0x08033CC6 len 10 (file 0x33CC6)
  0x8033CC6   0148      ldr r0, [pc, #4]  @ =0x870D065
  0x8033CC8   0047      bx r0
  0x8033CCA   0000      movs r0, r0
  0x8033CCC   65d07008  .word 0x870D065
-- Wu patch @ 0x08033D78 len 2 (file 0x33D78)
  0x8033D78   a5e7      b 0x8033CC6


#### Zt#58.1@L5118 > tweaks.StartTeleport$.bc
-- Wu patch @ 0x086FF000 len 92 (file 0x6FF000)
  0x86FF000   0f4a      ldr r2, [pc, #60]  @ =0x2000000
  0x86FF002   d18a      ldrh r1, [r2, #22 @0x16]
  0x86FF004   0420      movs r0, #4
  0x86FF006   0840      ands r0, r1
  0x86FF008   0028      cmp r0, #0
  0x86FF00A   15d0      beq 0x86FF038
  0x86FF00C   0220      movs r0, #2
  0x86FF00E   938a      ldrh r3, [r2, #20 @0x14]
  0x86FF010   0002      lsls r0, r0, #8
  0x86FF012   1840      ands r0, r3
  0x86FF014   0028      cmp r0, #0
  0x86FF016   0fd0      beq 0x86FF038
  0x86FF018   0220      movs r0, #2
  0x86FF01A   0a4b      ldr r3, [pc, #40]  @ =0x200042C
  0x86FF01C   1b68      ldr r3, [r3, #0]
  0x86FF01E   1840      ands r0, r3
  0x86FF020   0028      cmp r0, #0
  0x86FF022   09d1      bne 0x86FF038
  0x86FF024   0848      ldr r0, [pc, #32]  @ =0x850EF9C
  0x86FF026   0a4b      ldr r3, [pc, #40]  @ =0x20003F8
  0x86FF028   1860      str r0, [r3, #0]
  0x86FF02A   0848      ldr r0, [pc, #32]  @ =0x28000B0
  0x86FF02C   5860      str r0, [r3, #4]
  0x86FF02E   0020      movs r0, #0
  0x86FF030   9860      str r0, [r3, #8]
  0x86FF032   0820      movs r0, #8
  0x86FF034   074b      ldr r3, [pc, #28]  @ =0x2000064
  0x86FF036   1860      str r0, [r3, #0]
  0x86FF038   0820      movs r0, #8
  0x86FF03A   074a      ldr r2, [pc, #28]  @ =0x8000228
  0x86FF03C   9746      mov pc, r2
  0x86FF03E   0000      movs r0, r0
  0x86FF040   00000002  .word 0x2000000
  0x86FF044   2c040002  .word 0x200042C
  0x86FF048   9cef5008  .word 0x850EF9C
  0x86FF04C   b0008002  .word 0x28000B0
  0x86FF050   f8030002  .word 0x20003F8
  0x86FF054   64000002  .word 0x2000064
  0x86FF058   28020008  .word 0x8000228
-- Wu patch @ 0x08000220 len 8 (file 0x220)
  0x8000220   0048      ldr r0, [pc, #0]  @ =0x86FF000
  0x8000222   8746      mov pc, r0
  0x8000224   00f06f08  .word 0x86FF000


#### Zt#63.1@L5128 > tweaks.RequireAllSouls$.bc
-- Wu patch @ 0x08701000 len 60 (file 0x701000)
  0x8701000   101a      subs r0, r2, r0
  0x8701002   2830      adds r0, #40  @ 0x28
  0x8701004   4f28      cmp r0, #79  @ 0x4F
  0x8701006   0cd8      bhi 0x8701022
  0x8701008   074b      ldr r3, [pc, #28]  @ =0x2000088
  0x870100A   1868      ldr r0, [r3, #0]
  0x870100C   074b      ldr r3, [pc, #28]  @ =0x852269C
  0x870100E   9842      cmp r0, r3
  0x8701010   05d1      bne 0x870101E
  0x8701012   074b      ldr r3, [pc, #28]  @ =0x2000369
  0x8701014   1878      ldrb r0, [r3, #0]
  0x8701016   1023      movs r3, #16  @ 0x10
  0x8701018   1840      ands r0, r3
  0x870101A   0028      cmp r0, #0
  0x870101C   01d0      beq 0x8701022
  0x870101E   054b      ldr r3, [pc, #20]  @ =0x804E209
  0x8701020   1847      bx r3
  0x8701022   0548      ldr r0, [pc, #20]  @ =0x804E285
  0x8701024   0047      bx r0
  0x8701026   0000      movs r0, r0
  0x8701028   88000002  .word 0x2000088
  0x870102C   9c265208  .word 0x852269C
  0x8701030   69030002  .word 0x2000369
  0x8701034   09e20408  .word 0x804E209
  0x8701038   85e20408  .word 0x804E285
-- Wu patch @ 0x0804E200 len 8 (file 0x4E200)
  0x804E200   004b      ldr r3, [pc, #0]  @ =0x8701001
  0x804E202   1847      bx r3
  0x804E204   01107008  .word 0x8701001


#### Zt#65.1@L5131 > tweaks.WrongWarpReset$.bc
-- Wu patch @ 0x08701800 len 36 (file 0x701800)
  0x8701800   2056      ldrsb r0, [r4, r0]
  0x8701802   0906      lsls r1, r1, #24
  0x8701804   4a46      mov r2, r9
  0x8701806   4235      adds r5, #66  @ 0x42
  0x8701808   a946      mov r9, r5
  0x870180A   1b06      lsls r3, r3, #24
  0x870180C   0d1c      movs r5, r1  @ adds #0
  0x870180E   0916      asrs r1, r1, #24
  0x8701810   8842      cmp r0, r1
  0x8701812   01d0      beq 0x8701818
  0x8701814   0149      ldr r1, [pc, #4]  @ =0x801044B
  0x8701816   0847      bx r1
  0x8701818   0148      ldr r0, [pc, #4]  @ =0x8010457
  0x870181A   0047      bx r0
  0x870181C   4b040108  .word 0x801044B
  0x8701820   57040108  .word 0x8010457
-- Wu patch @ 0x08010438 len 8 (file 0x10438)
  0x8010438   004a      ldr r2, [pc, #0]  @ =0x8701801
  0x801043A   1047      bx r2
  0x801043C   01187008  .word 0x8701801
-- Wu patch @ 0x08701824 len 44 (file 0x701824)
  0x8701824   908b      ldrh r0, [r2, #28 @0x1C]
  0x8701826   0001      lsls r0, r0, #4
  0x8701828   9169      ldr r1, [r2, #24 @0x18]
  0x870182A   4018      adds r0, r0, r1
  0x870182C   8442      cmp r4, r0
  0x870182E   01db      blt 0x8701834
  0x8701830   0549      ldr r1, [pc, #20]  @ =0x80D8141
  0x8701832   0847      bx r1
  0x8701834   0421      movs r1, #4
  0x8701836   6156      ldrsb r1, [r4, r1]
  0x8701838   2816      asrs r0, r5, #24
  0x870183A   8142      cmp r1, r0
  0x870183C   01d0      beq 0x8701842
  0x870183E   1034      adds r4, #16  @ 0x10
  0x8701840   f0e7      b 0x8701824
  0x8701842   0248      ldr r0, [pc, #8]  @ =0x8010457
  0x8701844   0047      bx r0
  0x8701846   0000      movs r0, r0
  0x8701848   41810d08  .word 0x80D8141
  0x870184C   57040108  .word 0x8010457
-- Wu patch @ 0x0801044C len 8 (file 0x1044C)
  0x801044C   0048      ldr r0, [pc, #0]  @ =0x8701825
  0x801044E   0047      bx r0
  0x8010450   25187008  .word 0x8701825


#### Zt#69.1@L5137 > tweaks.PickupsEncode$.ep
-- Wu patch @ 0x08702100 len 92 (file 0x702100)
  0x8702100   1248      ldr r0, [pc, #72]  @ =0x75F2E2CB
  0x8702102   ff21      movs r1, #255  @ 0xFF
  0x8702104   6840      eors r0, r5
  0x8702106   0140      ands r1, r0
  0x8702108   000a      lsrs r0, r0, #8
  0x870210A   ff22      movs r2, #255  @ 0xFF
  0x870210C   0240      ands r2, r0
  0x870210E   000a      lsrs r0, r0, #8
  0x8702110   8918      adds r1, r1, r2
  0x8702112   ff22      movs r2, #255  @ 0xFF
  0x8702114   0240      ands r2, r0
  0x8702116   000a      lsrs r0, r0, #8
  0x8702118   8918      adds r1, r1, r2
  0x870211A   4018      adds r0, r0, r1
  0x870211C   0c4a      ldr r2, [pc, #48]  @ =0x8702000
  0x870211E   ff21      movs r1, #255  @ 0xFF
  0x8702120   0140      ands r1, r0
  0x8702122   8918      adds r1, r1, r2
  0x8702124   0e78      ldrb r6, [r1, #0]
  0x8702126   3221      movs r1, #50  @ 0x32
  0x8702128   625c      ldrb r2, [r4, r1]
  0x870212A   7240      eors r2, r6
  0x870212C   6254      strb r2, [r4, r1]
  0x870212E   084a      ldr r2, [pc, #32]  @ =0x8702000
  0x8702130   000a      lsrs r0, r0, #8
  0x8702132   3021      movs r1, #48  @ 0x30
  0x8702134   615c      ldrb r1, [r4, r1]
  0x8702136   4018      adds r0, r0, r1
  0x8702138   ff21      movs r1, #255  @ 0xFF
  0x870213A   0140      ands r1, r0
  0x870213C   505c      ldrb r0, [r2, r1]
  0x870213E   1a78      ldrb r2, [r3, #0]
  0x8702140   4240      eors r2, r0
  0x8702142   1a70      strb r2, [r3, #0]
  0x8702144   0348      ldr r0, [pc, #12]  @ =0x84F0B14
  0x8702146   0268      ldr r2, [r0, #0]
  0x8702148   0349      ldr r1, [pc, #12]  @ =0x800F349
  0x870214A   0847      bx r1
  0x870214C   cbe2f275  .word 0x75F2E2CB
  0x8702150   00207008  .word 0x8702000
  0x8702154   140b4f08  .word 0x84F0B14
  0x8702158   49f30008  .word 0x800F349
-- Wu patch @ 0x0800F346 len 2 (file 0xF346)
  0x800F346   0047      bx r0


#### Zt#71.1@L5140 > tweaks.BaloreKnockback$.bp
-- Wu patch @ 0x08702800 len 84 (file 0x702800)
  0x8702800   0e4a      ldr r2, [pc, #56]  @ =0x2000088
  0x8702802   0f4b      ldr r3, [pc, #60]  @ =0x851BD0C
  0x8702804   1068      ldr r0, [r2, #0]
  0x8702806   fa88      ldrh r2, [r7, #6]
  0x8702808   9842      cmp r0, r3
  0x870280A   11d0      beq 0x8702830
  0x870280C   0d4a      ldr r2, [pc, #52]  @ =0x201320C
  0x870280E   bb68      ldr r3, [r7, #8]
  0x8702810   1268      ldr r2, [r2, #0]
  0x8702812   0620      movs r0, #6
  0x8702814   0004      lsls r0, r0, #16
  0x8702816   9a42      cmp r2, r3
  0x8702818   02dc      bgt 0x8702820
  0x870281A   0022      movs r2, #0
  0x870281C   121a      subs r2, r2, r0
  0x870281E   101c      movs r0, r2  @ adds #0
  0x8702820   094a      ldr r2, [pc, #36]  @ =0x20131E0
  0x8702822   1060      str r0, [r2, #0]
  0x8702824   0420      movs r0, #4
  0x8702826   0004      lsls r0, r0, #16
  0x8702828   0023      movs r3, #0
  0x870282A   1b1a      subs r3, r3, r0
  0x870282C   5360      str r3, [r2, #4]
  0x870282E   0322      movs r2, #3
  0x8702830   0648      ldr r0, [pc, #24]  @ =0x131D4
  0x8702832   8046      mov r8, r0
  0x8702834   4018      adds r0, r0, r1
  0x8702836   064b      ldr r3, [pc, #24]  @ =0x8021809
  0x8702838   1847      bx r3
  0x870283A   0000      movs r0, r0
  0x870283C   88000002  .word 0x2000088
  0x8702840   0cbd5108  .word 0x851BD0C
  0x8702844   0c320102  .word 0x201320C
  0x8702848   e0310102  .word 0x20131E0
  0x870284C   d4310100  .word 0x131D4
  0x8702850   09180208  .word 0x8021809
-- Wu patch @ 0x08021800 len 8 (file 0x21800)
  0x8021800   0048      ldr r0, [pc, #0]  @ =0x8702801
  0x8021802   0047      bx r0
  0x8021804   01287008  .word 0x8702801
-- Wu patch @ 0x08702854 len 48 (file 0x702854)
  0x8702854   064c      ldr r4, [pc, #24]  @ =0x2000088
  0x8702856   074a      ldr r2, [pc, #28]  @ =0x851BD0C
  0x8702858   2068      ldr r0, [r4, #0]
  0x870285A   9042      cmp r0, r2
  0x870285C   01d0      beq 0x8702862
  0x870285E   0020      movs r0, #0
  0x8702860   04e0      b 0x870286C
  0x8702862   0548      ldr r0, [pc, #20]  @ =0x84F0B14
  0x8702864   0268      ldr r2, [r0, #0]
  0x8702866   054c      ldr r4, [pc, #20]  @ =0x131D4
  0x8702868   1019      adds r0, r2, r4
  0x870286A   0088      ldrh r0, [r0, #0]
  0x870286C   044d      ldr r5, [pc, #16]  @ =0x8021257
  0x870286E   2847      bx r5
  0x8702870   88000002  .word 0x2000088
  0x8702874   0cbd5108  .word 0x851BD0C
  0x8702878   140b4f08  .word 0x84F0B14
  0x870287C   d4310100  .word 0x131D4
  0x8702880   57120208  .word 0x8021257
-- Wu patch @ 0x08021248 len 12 (file 0x21248)
  0x8021248   30b5      push {r4, r5, lr}
  0x802124A   031c      movs r3, r0  @ adds #0
  0x802124C   0048      ldr r0, [pc, #0]  @ =0x8702855
  0x802124E   0047      bx r0
  0x8021250   55287008  .word 0x8702855
-- Wu patch @ 0x08021266 len 2 (file 0x21266)
  0x8021266   30bc      pop {r4, r5}


#### Zt#73.2@L5143 > tweaks.EnemyNamePopup$.cp
-- Wu patch @ 0x0870F294 len 28 (file 0x70F294)
  0x870F294   3868      ldr r0, [r7, #0]
  0x870F296   044a      ldr r2, [pc, #16]  @ =0x25553
  0x870F298   8018      adds r0, r0, r2
  0x870F29A   4146      mov r1, r8
  0x870F29C   0170      strb r1, [r0, #0]
  0x870F29E   fff7ddff  bl 0x870F25C
  0x870F2A2   0248      ldr r0, [pc, #8]  @ =0x80474E3
  0x870F2A4   0047      bx r0
  0x870F2A6   0000      movs r0, r0
  0x870F2A8   53550200  .word 0x25553
  0x870F2AC   e3740408  .word 0x80474E3
-- Wu patch @ 0x080474D8 len 8 (file 0x474D8)
  0x80474D8   0048      ldr r0, [pc, #0]  @ =0x870F295
  0x80474DA   0047      bx r0
  0x80474DC   95f27008  .word 0x870F295


#### Zt#75.1@L5146 > tweaks.DropOnceOnly$.bc
-- Wu patch @ 0x0870B000 len 64 (file 0x70B000)
  0x870B000   0899      ldr r1, [sp, #32]
  0x870B002   8800      lsls r0, r1, #2
  0x870B004   079a      ldr r2, [sp, #28]
  0x870B006   1101      lsls r1, r2, #4
  0x870B008   4018      adds r0, r0, r1
  0x870B00A   aa22      movs r2, #170  @ 0xAA
  0x870B00C   5200      lsls r2, r2, #1
  0x870B00E   4a44      add r2, r9
  0x870B010   1218      adds r2, r2, r0
  0x870B012   1f20      movs r0, #31  @ 0x1F
  0x870B014   4146      mov r1, r8
  0x870B016   0140      ands r1, r0
  0x870B018   0120      movs r0, #1
  0x870B01A   8840      lsls r0, r1
  0x870B01C   1168      ldr r1, [r2, #0]
  0x870B01E   0843      orrs r0, r1
  0x870B020   8842      cmp r0, r1
  0x870B022   06d0      beq 0x870B032
  0x870B024   1060      str r0, [r2, #0]
  0x870B026   044b      ldr r3, [pc, #16]  @ =0x80685CD
  0x870B028   0020      movs r0, #0
  0x870B02A   0090      str r0, [sp, #0]
  0x870B02C   5046      mov r0, r10
  0x870B02E   0699      ldr r1, [sp, #24]
  0x870B030   1847      bx r3
  0x870B032   0248      ldr r0, [pc, #8]  @ =0x8068679
  0x870B034   0047      bx r0
  0x870B036   0000      movs r0, r0
  0x870B038   cd850608  .word 0x80685CD
  0x870B03C   79860608  .word 0x8068679
-- Wu patch @ 0x080685C4 len 8 (file 0x685C4)
  0x80685C4   0048      ldr r0, [pc, #0]  @ =0x870B001
  0x80685C6   0047      bx r0
  0x80685C8   01b07008  .word 0x870B001
-- Wu patch @ 0x080685D4 len 2 (file 0x685D4)
  0x80685D4   50e0      b 0x8068678


#### Zt#79.1@L5156 > tweaks.ChaosEyeRespawn$.bp
-- Wu patch @ 0x0870A400 len 88 (file 0x70A400)
  0x870A400   0a28      cmp r0, #10  @ 0xA
  0x870A402   07d1      bne 0x870A414
  0x870A404   697b      ldrb r1, [r5, #13 @0xD]
  0x870A406   0320      movs r0, #3
  0x870A408   0840      ands r0, r1
  0x870A40A   0149      ldr r1, [pc, #4]  @ =0x80A4F39
  0x870A40C   0847      bx r1
  0x870A40E   0000      movs r0, r0
  0x870A410   394f0a08  .word 0x80A4F39
  0x870A414   0b28      cmp r0, #11  @ 0xB
  0x870A416   03d0      beq 0x870A420
  0x870A418   0049      ldr r1, [pc, #0]  @ =0x80A4F91
  0x870A41A   0847      bx r1
  0x870A41C   914f0a08  .word 0x80A4F91
  0x870A420   e868      ldr r0, [r5, #12 @0xC]
  0x870A422   0138      subs r0, #1
  0x870A424   e860      str r0, [r5, #12 @0xC]
  0x870A426   0028      cmp r0, #0
  0x870A428   0fd1      bne 0x870A44A
  0x870A42A   0020      movs r0, #0
  0x870A42C   a872      strb r0, [r5, #10 @0xA]
  0x870A42E   2969      ldr r1, [r5, #16 @0x10]
  0x870A430   0029      cmp r1, #0
  0x870A432   02d0      beq 0x870A43A
  0x870A434   087f      ldrb r0, [r1, #28 @0x1C]
  0x870A436   0130      adds r0, #1
  0x870A438   0877      strb r0, [r1, #28 @0x1C]
  0x870A43A   0548      ldr r0, [pc, #20]  @ =0x3E8
  0x870A43C   a886      strh r0, [r5, #52 @0x34]
  0x870A43E   5822      movs r2, #88  @ 0x58
  0x870A440   5219      adds r2, r2, r5
  0x870A442   1178      ldrb r1, [r2, #0]
  0x870A444   df20      movs r0, #223  @ 0xDF
  0x870A446   0840      ands r0, r1
  0x870A448   1070      strb r0, [r2, #0]
  0x870A44A   0249      ldr r1, [pc, #8]  @ =0x80A4F91
  0x870A44C   0847      bx r1
  0x870A44E   0000      movs r0, r0
  0x870A450   e8030000  .word 0x3E8
  0x870A454   914f0a08  .word 0x80A4F91
-- Wu patch @ 0x080A4F2E len 10 (file 0xA4F2E)
  0x80A4F2E   0149      ldr r1, [pc, #4]  @ =0x870A401
  0x80A4F30   0847      bx r1
  0x80A4F32   0000      movs r0, r0
  0x80A4F34   01a47008  .word 0x870A401
-- Wu patch @ 0x0870A458 len 44 (file 0x70A458)
  0x870A458   0b20      movs r0, #11  @ 0xB
  0x870A45A   a872      strb r0, [r5, #10 @0xA]
  0x870A45C   0220      movs r0, #2
  0x870A45E   0206      lsls r2, r0, #24
  0x870A460   1078      ldrb r0, [r2, #0]
  0x870A462   5178      ldrb r1, [r2, #1]
  0x870A464   0002      lsls r0, r0, #8
  0x870A466   0843      orrs r0, r1
  0x870A468   0349      ldr r1, [pc, #12]  @ =0x7FF
  0x870A46A   0840      ands r0, r1
  0x870A46C   0349      ldr r1, [pc, #12]  @ =0x4B0
  0x870A46E   4018      adds r0, r0, r1
  0x870A470   e860      str r0, [r5, #12 @0xC]
  0x870A472   0348      ldr r0, [pc, #12]  @ =0x80A4F97
  0x870A474   0047      bx r0
  0x870A476   0000      movs r0, r0
  0x870A478   ff070000  .word 0x7FF
  0x870A47C   b0040000  .word 0x4B0
  0x870A480   974f0a08  .word 0x80A4F97
-- Wu patch @ 0x080A4F82 len 10 (file 0xA4F82)
  0x80A4F82   0148      ldr r0, [pc, #4]  @ =0x870A459
  0x80A4F84   0047      bx r0
  0x80A4F86   0000      movs r0, r0
  0x80A4F88   59a47008  .word 0x870A459


#### Zt#77T.0@L5150 > tweaks.HidePickups$.bc
-- Wu patch @ 0x0870A800 len 28 (file 0x70A800)
  0x870A800   5c31      adds r1, #92  @ 0x5C
  0x870A802   1320      movs r0, #19  @ 0x13
  0x870A804   0870      strb r0, [r1, #0]
  0x870A806   b878      ldrb r0, [r7, #2]
  0x870A808   1b28      cmp r0, #27  @ 0x1B
  0x870A80A   02db      blt 0x870A812
  0x870A80C   1d28      cmp r0, #29  @ 0x1D
  0x870A80E   00dc      bgt 0x870A812
  0x870A810   00e0      b 0x870A814
  0x870A812   b520      movs r0, #181  @ 0xB5
  0x870A814   0049      ldr r1, [pc, #0]  @ =0x804417D
  0x870A816   0847      bx r1
  0x870A818   7d410408  .word 0x804417D
-- Wu patch @ 0x08044174 len 8 (file 0x44174)
  0x8044174   0048      ldr r0, [pc, #0]  @ =0x870A801
  0x8044176   0047      bx r0
  0x8044178   01a87008  .word 0x870A801

```
