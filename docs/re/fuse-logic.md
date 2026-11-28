# Fuse "Aria of Sorrow Randomizer 2": logic system and randomization algorithms

Target: `research/fuse/aosrando-opt-bundle.js` (the beta build, page version `20260913`), Scala.js core = webpack module 3 (`research/fuse-modules/m03.js`).
Written for page version `20260531`; on 2026-10-24 the minified names, line numbers and module numbers were mapped to `20260913` by aligning the two pretty files (docs/FUSE-ENGINE.md section 5.2, step 5). The logic itself did not change: `fuse-logic-dump.js all` gives value-identical sections for both versions and placement and spoiler are identical for the same query and seed; 20260913 adds the `consumstat` stage (Section 18) and the always-on Disc Armor fix (no RNG). The harness outputs quoted below (counts, statistics, logs) were recorded with `20260531`.
Companion documents written by sibling agents: `docs/re/fuse-pipeline.md` (load/checksum/share link/stage list), `docs/re/fuse-settings.md` (option keys, presets), `docs/re/fuse-patches.md` (byte-level ROM modifications, free space, linkers). This file covers what happens *inside* `Randomizer.randomize` for the logic and randomization features.

Harnesses written for this topic (both load the unmodified bundle through `tools/re/fuse-rom-writes.js` `loadCore()`, which injects only `window.__fuseRE = s => eval(s)` at the top of module 3):

| Tool | What it does |
|---|---|
| `node tools/re/fuse-logic-dump.js <section>` | Dumps the built-in logic data straight from the Scala singletons: `enums` (areas, flags, skills, progression), `locations` (118 item locations), `items` (Items$ enum), `itemsets`, `reqs` (parsed DSL maps), `graph` (295 nodes / 499 paths of the merged graphml map), `conns` (vanilla inter-area door pairs, triggers), `doors` (area-rando door table, door-rando constants), `misc` (class names, enemy-rando constants), `options` (logic flag sets, weight exponents). No ROM needed. |
| `node tools/re/fuse-logic-run.js run "<query>" --seed N` | **DEBUG/analysis only.** Runs the original `Randomizer.randomize` on a synthetic 8 MiB xorshift ROM (item-location entity type bytes forced to 4, the same `[DEBUG-SYNTH]` trick as `fuse-headless.js`), captures the generation console, and reads the item placement back from the working ROM copy (captured by wrapping `Array[Byte].clone`). Stops at the first stage that needs real ROM data (with `enemy=Vanilla`: the Grahm book-text stage, pretty 4952). |
| `node tools/re/fuse-logic-run.js stats "<query>" --seeds 1..200` | Aggregates progression counts, Panther outcome, first placement, etc. over many seeds (used for the empirical tables in Section 5.8). |
| `node tools/re/fuse-logic-run.js depth "weight=2.5"` | Evaluates the original location-depth function `Mt` and prints `100*(depth+1)^w` for all 118 locations (Section 6.4). |

## Conventions

* Line numbers = `research/pretty/fuse.js`. Symbols (`ne`, `Re`, `Nm()`) = minified identifiers in m03; their Scala class names were resolved at runtime from `$classData.name` (`fuse-logic-dump.js misc`).
* **VERIFIED** = observed by running the original code (harness output) or unambiguous code reading. **INFERRED** = reasoned from names, strings, changelog or community text. Every game-semantic interpretation of a ROM address (e.g. "this is the enemy HP field") is INFERRED unless the code itself names it; field *offsets and sizes* are VERIFIED from the accessor code.
* "Item code" = the 16-bit value `(type << 8) | index` used everywhere in the randomizer (`rZ`, pretty 38947): type 1 money, 2 consumable, 3 weapon, 4 armor/accessory, 5 red (bullet) soul, 6 blue (guardian) soul, 7 yellow (enchanted) soul, 8 grey (ability) soul (VERIFIED from the `Items$` enum, `fuse-logic-dump.js items`).
* `rng` = the single seeded `scala.util.Random` (`java.util.Random(seed)`), see fuse-pipeline.md section 6. `nextInt(n)` = `Ly(rng.N, n)`, `next(b)` = `Wy(rng.N, b)`.
* ROM addresses are GBA bus addresses (0x08xxxxxx); the code converts them with `rebase.w(addr)` (identity unless a relink patch is loaded) and `qs(Vs(), addr, rebase) = rebase(addr) & 0x07FFFFFF` (file offset).

---

## 1. Summary

| Topic | Finding | Status |
|---|---|---|
| Two logic engines | (a) **Requirement-map logic** from the `.def`/`item_` DSL (m30, m31) used by `AreaTechTiers`, `AreaTechTiersHard`, `VeryRandom*`, `ForwardFeed*`, the unexposed `HybridProgression`, and by the **location-depth weighting** of every logic. (b) **Graph logic** from the 13 graphml maps (m04-m16) with skill/flag/trigger edge labels, used only by the four `AreaTechTiers2*` values. | VERIFIED (dispatch pretty 4765-4827) |
| Which DSL file | m31 = `logic-defs-b.txt` = `Qn().pD` = `Randomizer.CQ` ("normal" logic, also carries area-rando door/`ar_item_` data). m30 = `logic-defs-a.txt` = `Qn().nD` = `Randomizer.BQ` ("hard" logic, no area-rando data). Normal logics use b; the `...Hard` variants of AreaTechTiers/ForwardFeed use a; VeryRandom uses both (b for normal, a for hard). | VERIFIED (pretty 496-497, 4768-4824) |
| DSL directives | Only `.def NAME EXPR`, `item_XX EXPR`, `ar_item_XX EXPR` are parsed. **`.prefer` lines and `enemy_6b` lines are silently ignored** by the current parser. `EXPR` = `\|`-separated alternatives of `&`-separated terms; a term is a previously defined name, `*` (no requirement) or a hex item code. | VERIFIED (regexes pretty 5380, runtime parser test) |
| Graph semantics | Node = (area, `mainText`). Edge `upText` = `&`-joined sections `s:` (skills), `t:` (triggers), `f:` (flags), each a `,`-joined AND-list; parallel edges are OR. `isDirect="true"` = one-way. Progression items are converted to 25 abstract skills by a rule table that depends on the logic flags (`Skills$.go`, pretty 8198-8380). | VERIFIED |
| Logic values | 11 exposed values map to 4 routers (`AreaTechTiers2Router`, `AreaTechTiersRouter`, `VeryRandomRouter`, `ForwardFeedRouter`); flag sets: Easy = {}, normal = {l_norm}, Hard = {l_norm,l_hard}, Expert = {l_norm,l_hard,l_exp}. `HybridProgression` exists in code but is not selectable. | VERIFIED (runtime `yj()`) |
| Placement | Progression by the router; then (unless `itempool=NoSouls`) 12 random souls at uniformly random free locations; then the remaining 118-N locations get a tiered treasure pool (best item first), each item placed at a free location with weight `trunc(100*(depth+1)^w)`, `w` = Item Weight (0 = uniform). | VERIFIED (pretty 4834-4932) |
| Area rando | 34 door definitions in 14 area keys. Spanning-tree growth from `inner_corridor`, then remaining doors paired randomly; Lite restricts pairs by a difficulty tier (0-4). Door records are rewritten (5 fields, 16-byte record) and the logic maps get per-area requirements. | VERIFIED (pretty 660-731, 1996-2078; harness logs) |
| Door rando | All horizontal (x=-1 / x=room-width) door transitions found by BFS from room `0x0850EF9C` are paired (left with matching right door) and the pairs' records are swapped by a shuffled index list. No logic support (vanilla graph is used). | VERIFIED by code reading (pretty 1705-1766); not executable on synthetic data |
| Boss shuffle | 6 dead-end boss rooms (Study, DanceHall, InnerQuarters, ClockTower, Cemetary, Arena) are Fisher-Yates shuffled by swapping outer/inner door records and an entity parameter; InnerCorridor and Chapel bosses stay. | VERIFIED (pretty 2079-2159, 8525-8535) |
| Enemy rando | BFS over all rooms; each distinct enemy id in a room is mapped to a random id in `[id-minus, id+plus] ∩ [0,106)` with blacklists; ranges per option (PM10 10/10, PM20 20/20, P20M5 +20/-5, P30M10 +30/-10, NoLimit 150/150, PMaxM5 +150/-5). | VERIFIED (runtime `Yq()`, pretty 1209-1284) |
| Stat rando | Enemy: up to 3 rolls (75% each) from HP±/ATK±/DEF±/weak/resist; bosses forced to get a "harder" mod; Chaos defence re-patched. Weapon: ATK ± (60% roll), element (40%), heavy/light flip (15%). | VERIFIED |
| RNG | One stream; order of consumption is listed in Section 18. Several draws happen even when their result is unused (e.g. a Rush-soul draw at pretty 2207 for every logic). | VERIFIED (code) |

---

## 2. Logic-related Scala objects (VERIFIED at runtime)

| Symbol | Scala object | Role | Defined (pretty) |
|---|---|---|---|
| `Nm()` | `logic.Area$` | 14 areas: 0 InnerCorridor, 1 Chapel, 2 Study, 3 DanceHall, 4 InnerQuarters, 5 FloatingGardens, 6 ClockTower, 7 Reservoir, 8 Arena, 9 TopFloor, 10 Forbidden, 11 Chaotic, 12 Cemetary, 13 EasternReservoir | 19196-19202 |
| `Um()` | `logic.Flag$` | 17 flags (`f:` codes), Section 4.5 | 19204-19209 |
| `n$()` | `logic.Skill$` | 25 skills (`s:` codes), Section 4.4 | 19257-19263 |
| `Qm()` | `logic.Progression$` | 18 progression tokens: Backdash, Slide, DoubleJump, Kicker, HighJump, TimeStop, Float, GiantBat, Panther, Undine, Skula, Rush, Book1-3, DracSoul1-3; `Km()` maps them to item codes | 19219-19249 |
| `Xm()` | `logic.ItemLocation$` | 118 locations `aZ(entityAddr, area, graphNodeName, label)`; `Xm().jG` = item_66 (vanilla Panther) | 19211-19217 |
| `Po()` | `logic.XmlMap$` | vanilla door pairs `OG`, always pair `KG`, trigger nodes `NG`, boss triggers `LG`, node→locations `MG`, `Iz="grahm_precond"` | 8454-8495 |
| `Qn().fD` | `logic.XmlMap` | merged graph (nodes `Cn`, paths `Jq`, name index `Mo`, id index `Iq`) | 549-615 |
| `Qn().pD` / `Qn().nD` | Scala `Map[String, Array[Array[Requirement]]]` | parsed m31 / m30 | 496-497 |
| `ie()` / `re()` / `te()` | `Requirements$` | DSL parser | 5311-5410 |
| `bo()` | `logic.LogicUtils$` | `po` evaluate requirement, `Bo` area of a requirement, `wo` weighted pick, `Fo` inverse-weighted pick, `ah(n)` = `"item_%02x"` | 8085-8192 |
| `go` | `logic.Skills$` | progression set → skill set | 8198-8380 |
| `xo()` / `$o()` | `logic.SoulUtil$` | weighted Rush-soul pick | 8376-8384 |
| `Pe()` / `Re` | `logic.AreaTechTiers2Router$` | v2 router (`ZF=true` → logs) | 7062-7453 |
| `qe()` / `Ie.ku` | `logic.AreaTechTiersRouter$` | classic router (`Bz=true`) | 7459, 7566-7828 |
| `Oe()` / `ze.ku` | `logic.ForwardFeedRouter$` | (`yn` debug flag) | 7477, 7833-7929 |
| `jo()` / `To`, `ko`, `So` | `logic.VeryRandomRouter$` | (`HS=true` → logs) | 8386-8452 |
| `Eo()` + inline | `logic.HybridProgressionRouter$` | unexposed (`Fq=true`) | 2212-4763, 7975-8081 |
| `ut()` / `st` | `ClassifyTreasurePool$` | tiered treasure pool | 732-1143 |
| inline | `AllSoulsTreasurePool$` (`Kn`) | AllSouls pool | 4865-4878 |
| `et()` | `AreaRandomizer$` | door table `qD`, `rD=true` (logs pairs) | 660-731 |
| `wt()` | `DoorRandomizer$` | `uD`, `vD`, `sD`, `tD=true` | 1193-1199, 1705-1766 |
| `vt()` | `EnemyRandomizer$` | | 1302-1311, 1778-1790 |
| `No()` | `tweaks.BossShuffle$` | boss room configs | 8525-8539 |
| `xa()` | `tweaks.GrahmCheck$` | `Rz` = string table, `Qz=374` | 8784-8794 |

---

## 3. The logic definition DSL (m30 / m31)

### 3.1 Files and consumers

| Module | Decoded file | Loaded as | Passed to `Randomizer` as | Used by | Status |
|---|---|---|---|---|---|
| m31 | `research/fuse-data/logic-defs-b.txt` (256 lines) | `Qn().oD` (lines) → `Qn().pD` (map, 239 keys incl. 3 dracula defaults) | `CQ` → local `c` in `ne` | AreaTechTiers, ForwardFeed, VeryRandom (normal check), Hybrid (normal), **location depth weights for all logics**, area-rando requirement merge | VERIFIED (pretty 496, 1952-1953, 2073-2077, 4768, 4820, 4835-4843) |
| m30 | `research/fuse-data/logic-defs-a.txt` (158 lines) | `Qn().mD` → `Qn().nD` (152 keys) | `BQ` → local `l` | AreaTechTiersHard, ForwardFeedHard, VeryRandomHard/HardOnly (hard check), Hybrid (hard) | VERIFIED (pretty 497, 1954-1955, 4772, 4824) |
| m30/m31 | — | — | — | **Not used** by `AreaTechTiers2*` placement (graph logic) — only by their location weights (via `c`) | VERIFIED (pretty 4777-4797 pass the graph `r`, not `c`/`l`) |

So "defs-b" is the normal-difficulty map that also knows area rando, and "defs-a" is the older/harder map (more permissive definitions: e.g. `reservoir skula` vs b's `reservoir swim`; `inner_corridor float|malphas|backdash`). The help text's warning that "/Hard choices should not be used in area rando, as the transition logic is not mapped" is literally true: area-rando door requirements are merged only into `c` (pretty 2073-2077), never into `l`.

### 3.2 Grammar and parser rules (VERIFIED by code reading and by feeding test strings to the original `re()`)

```text
file      := line*                      (split on "\n" after removing "\r")
line      := def | item | aritem | <anything else: ignored>
def       := ws* ".def" ws+ NAME ws+ EXPR ws*        regex \s*\.def\s+(\S+)\s+(\S+)\s*   (whole line)
item      := ws* "item_" XX ws+ EXPR ws*             regex \s*item_(..)\s+(\S+)\s*       -> key "item_XX"
aritem    := ws* "ar_item_" XX ws+ EXPR ws*          regex \s*ar_item_(..)\s+(\S+)\s*    -> key "ar_item_XX"
EXPR      := ALT ("|" ALT)*             split on '|' (char 124)
ALT       := TERM ("&" TERM)*           split on '&' (char 38)
TERM      := NAME   (a key already present in the map) -> RequirementNamed(name)   [aosrando.RequirementNamed, gO]
           | "*"                                        -> dropped (no requirement)
           | HEX                                        -> RequirementNumbered(parseInt(HEX,16)) [aosrando.RequirementNumbered, SW]
```

| Rule | Behaviour | Evidence |
|---|---|---|
| Directive set | Only the three regexes above are tried (`ie().NF/OF/MF`, pretty 5380). | VERIFIED |
| `.prefer A B,C` | **Ignored** (no regex matches it; the string "prefer" does not occur in m03 at all). The four `.prefer` lines in defs-a and the one in defs-b are dead data, presumably left over from an older router. | VERIFIED (grep + parser test) |
| `enemy_6b ...` | **Ignored** (not `item_`/`ar_item_`). | VERIFIED (key absent from both maps) |
| `XX` | exactly two characters (`item_1` and `item_123` are ignored). Keys are used verbatim, so lower-case hex is required to match `bo().ah(n)="item_%02x"`. | VERIFIED |
| Case | `.DEF`, `ITEM_00` are ignored. | VERIFIED |
| Extra tokens | `.def d a b` (three tokens) is ignored. | VERIFIED |
| Name resolution | A term is a name only if that key was **already defined above** (`t.f.ba(n)`, pretty 5315). Otherwise it is parsed as hex: an undefined non-hex name throws `java.lang.NumberFormatException` at page start (the whole UI would fail); an undefined hex-looking name (`beef`) silently becomes item code 0xBEEF. | VERIFIED (test) |
| Redefinition | Later `.def` replaces the entry; earlier references stay by-name, so they evaluate to the latest definition. | VERIFIED (test) |
| Empty alternative | `601\|\|602` or `&601` throws `NumberFormatException` (empty string parsed as hex). | VERIFIED (test) |
| `*` | Removed from the conjunction; an all-`*` alternative is an empty conjunction = always true. | VERIFIED |
| Pre-seeded keys | `dracula_bullet`, `dracula_guardian`, `dracula_enchanted` start as `[[ ]]` (always true) before the file is read (pretty 5390-5393); `ne` overwrites them per seed (Section 3.5). | VERIFIED |

Evaluation (`bo().po(name, owned, map)`, pretty 8085-8149; VERIFIED by calling it: `reservoir` with {702} → false, with {702, 803} → true): true iff some alternative has all terms true; `RequirementNamed` recurses into `map(name)`, `RequirementNumbered(code)` is true iff `code` is in the owned item-code collection. There is no cycle protection (recursion through a cyclic definition would overflow the stack); the shipped files are acyclic. `item_XX` keys of locations whose requirement is unsatisfiable simply never become reachable.

### 3.3 Numbered requirement codes used by the DSL

| Hex | Item | Progression token | Hex | Item | Progression token |
|---|---|---|---|---|---|
| 601 | Flying Armor (blue) | Float | 801 | Gravekeeper (grey) | Backdash |
| 602 | Giant Bat (blue) | GiantBat | 802 | Skeleton Blaze (grey) | Slide |
| 603 | Black Panther (blue) | Panther | 803 | Malphas (grey) | DoubleJump |
| 701 | Undine (yellow) | Undine | 804 | Kicker Skeleton (grey) | Kicker |
| 702 | Skula (yellow) | Skula | 805 | Hippogryph (grey) | HighJump |
| 612/613/614 | Devil / Manticore / Curly (blue) | Rush (one of them) | 806 | Galamoth (grey) | TimeStop |
| 21a/21b/21c | Ancient Book 1/2/3 | Book1-3 | (seed) | 3 Dracula souls | DracSoul1-3 |

(`Constants$Souls$`, `Constants$Items$`, `Progression.Km`, pretty 1155-1167, 19227-19249; VERIFIED.)

### 3.4 Named definitions: defs-b (normal) vs defs-a (hard)

| Name | defs-b (m31) | defs-a (m30) |
|---|---|---|
| bat / hippogryph / malphas / slide / backdash / panther / float / undine / skula / rush / kicker / long_jump | identical: `602`, `805\|bat`, `803\|hippogryph`, `802\|bat`, `801`, `603`, `601\|panther\|hippogryph`, `701`, `702`, `612\|613\|614`, `803&804\|hippogryph`, `malphas&float\|hippogryph` | same |
| swim | `skula&803\|skula&805` | (not defined) |
| reservoir | `swim` | `skula` |
| eastern_reservoir | `swim&float` | `skula&panther\|skula&kicker\|skula&long_jump` |
| cemetary | `reservoir` | `reservoir&malphas` |
| inner_corridor | `float\|malphas` | `float\|malphas\|backdash` |
| dance_hall | `long_jump` | `long_jump\|kicker\|malphas&backdash` |
| inner_quarters | `dance_hall&slide\|inner_corridor&long_jump` | + `\|inner_corridor&kicker` |
| floating_garden | `undine&malphas\|hippogryph` | `malphas` |
| clock_tower | `inner_corridor&hippogryph&swim\|floating_garden\|top_floor` | `...&skula\|...&kicker\|floating_garden\|top_floor` |
| balore | (not defined) | `arena&malphas\|arena&panther` |
| dracula | `top_floor&hippogryph&dracula_bullet&dracula_guardian&dracula_enchanted&21a&21b&21c` | `hippogryph&dracula_*&21a&21b&21c` |
| julius | `floating_garden&dracula` | (not defined) |
| chaos | `julius&swim` | `dracula&skula` |
| chapel, study, forbidden, timestop, top_floor, arena, overhead, underfoot | same in both | same |
| `ar_eastern_reservoir` | `reservoir&swim&malphas&float` (defined but never referenced; after the `ar_` strip it would replace `eastern_reservoir` in area rando) | — |
| `<area>_door_<n>_in` / `_out` (68 names) | per-door traversal requirements for area rando (Section 7.1) | — |
| `ar_item_XX` (27 entries) | location requirements that replace `item_XX` in area rando | — |

### 3.5 Run-time modifications of the requirement maps (`ne`, VERIFIED)

| When | Change | Evidence |
|---|---|---|
| always | `dracula_bullet := [[0x501+nextInt(55)]]`, `dracula_guardian := [[0x604+nextInt(21)]]`, `dracula_enchanted := [[0x703+nextInt(33)]]` in **both** maps. The guardian range excludes 601-603, the enchanted range excludes 701-702. | 1949-1955 |
| `boss=Dead-endShuffle` | append `malphas` to the (single) alternative of `item_23` (Study boss location) in both maps; additionally to `item_51` (Cemetary boss location) when `area` is AreaRandom/AreaRandomLite. Note: the code takes `IA(KA(), A)` = the **last** alternative only and replaces the whole entry by `[[last ++ malphas]]`, so multi-alternative entries would lose alternatives (both shipped entries are single-alternative: `study`, `cemetary`). | 1956-1995 |
| `area=AreaRandom`/`AreaRandomLite` | `c := c ++ {k.drop(3) -> v for k starting with "ar_"} ++ areaReqs` where `areaReqs` maps each area key (`chapel`, `reservoir`, ...) to door-path alternatives built by the area randomizer (Section 7.1). Only `c` (defs-b). | 2073-2077 |
| `grahm=SoulBossObjectives` | adds a graph edge (not a DSL entry): TopFloor node 19 → 26 with `t:<boss triggers>` (Section 13). | 2173-2177 |

### 3.6 Derived helpers built on the DSL

* **Area of a location** (`bo().Bo`, pretty 8151-8179, classic router only): flatten all terms of all alternatives, scan from the **last** term backwards, return the first `RequirementNamed` that is one of `inner_corridor chapel study dance_hall inner_quarters timestop floating_garden clock_tower reservoir eastern_reservoir cemetary forbidden arena top_floor dracula julius chaos` (`balore` → `arena`); if none, `"entrance"`. VERIFIED.
* **Location depth** (`Mt`, pretty 1828-1925), used for item weighting: `depth(key) = min over alternatives of Σ cost(term)`, where `cost(name) = depth(name) + bonus(name)` with bonus `timestop/forbidden/clock_tower +1, cemetary +3, arena +4, top_floor +5`, and `cost(code)`: 601/803/603/804 → 1; 802/701 → 1.5; 702/612/613/614 → 2; 806 → 2.5; 805 → 3; 602 → 3.5; 21a-21c → 2; anything else (e.g. the seed's Dracula souls) → 1. An empty alternative list → 0; a key missing from the map throws `NoSuchElementException` (Map.apply; VERIFIED by calling `Mt` with an unknown key). Then location bonus: `item_30`, `item_43`, `item_5e` +3; `item_51`, `item_5c`, `item_5d` +2. Arithmetic in float32. VERIFIED (and executed: `fuse-logic-run.js depth`, Section 6.4).

---

## 4. The graph maps (graphml modules m04-m16)

### 4.1 Inventory (VERIFIED: module→area from `XmlLoadJS$` pretty 5442-5446 and the module import list at the top of m03; original file names from `XmlMap$` pretty 8456)

| Module | Area (`Nm()`) | Original file name | Nodes | Paths after loading (directed) | Door nodes | Locations on this graph | Special nodes |
|---|---|---|---|---|---|---|---|
| m04 | Arena | arena.graphml | 19 | 27 | 1 | 8 | — |
| m05 | Cemetary | cemetary.graphml | 9 | 8 | 1 | 4 | — |
| m06 | Chaotic | chaotic.graphml | 15 | 15 (+1 cross-area) | 1 | 3 | `End` |
| m07 | Chapel | chapel.graphml | 21 | 34 | 2 | 12 | — |
| m08 | ClockTower | clocktower.graphml | 21 | 34 | 3 | 5 | — |
| m09 | DanceHall | dancehall.graphml | 29 | 41 | 2 | 9 | — |
| m10 | InnerCorridor | entrance.graphml | 37 | 81 | 8 | 20 | `Start` |
| m11 | Forbidden | forbidden.graphml | 7 | 9 | 2 | 2 | — |
| m12 | FloatingGardens | gardens.graphml | 23 | 39 (+1 cross-area) | 3 | 6 | — |
| m13 | InnerQuarters | quarters.graphml | 18 | 34 | 3 | 8 | — |
| m14 | Reservoir (+EasternReservoir locations) | reservoir.graphml | 50 | 94 | 5 | 21 | `WC` |
| m15 | Study | study.graphml | 19 | 28 | 2 | 11 | — |
| m16 | TopFloor | topfloor.graphml | 27 | 55 | 3 | 9 | — |
| total | | | 295 | 499 | 36 | 118 | |

(Counts from `fuse-logic-dump.js graph` after `Qn()` built the map, which includes the always-added Chaotic Door_1 ↔ FloatingGardens Door_3 pair. The graphml `positionX/Y`, `size`, `weight`, `useWeight`, `model_*` attributes are editor data and are never read.)

### 4.2 Loading rules (pretty 549-615, 19265-19335, 19464-19532; VERIFIED)

* Each `<node>`: `id` (integer, required; a node without one logs `"Warning: node with no id found in <area>"`), `mainText` = node name; a node without `mainText` gets `_autogen_<n>`. Node key = `(area, mainText)`; numeric names are just labels (they match `ItemLocation.iG`, e.g. InnerCorridor "2").
* Each `<edge>`: `source`, `target` (ids), `isDirect` (case-insensitive `"true"` → one-way source→target; anything else or missing → both directions, the reverse path gets the same label), `upText` = requirement label (missing → `""`). `text` is ignored.
* Label grammar: trim, split on `&`; each non-empty section must be `s:<a,b,...>`, `t:<a,b,...>` or `f:<a,b,...>`; a duplicate section throws `"Duplicate skill/trigger/flag section from: <area> - <node>"`, anything else throws `"Invalid requirements section: ..."`. Stored as `XmlPath(target, skills[], triggers[], flags[])`. `&amp;` in the XML is the escaped `&`.
* Traversal test (`e$`, pretty 19336-19458): **all** listed skills ∈ current skill set **and all** triggers ∈ obtained triggers **and all** flags ∈ active flag set. Several parallel edges between the same nodes = OR. An empty label = free.
* `a$(map, pairs)` adds an unconditional two-way path `Door_i ↔ Door_j` for each `((areaA,i),(areaB,j))`. At load time `Po().KG` = Chaotic 1 ↔ FloatingGardens 3 is added; at generation either the vanilla pairs `Po().OG` or the area-rando pairs are added to a per-seed copy (pretty 1935-1943, 2078).

### 4.3 Reachability (`s$`, pretty 19534-19563; VERIFIED)

Breadth-first search from `(InnerCorridor, "Start")` with a given skill set and flag set. Visiting a node adds its locations (`Po().MG`) and its trigger (`Po().NG`). Paths whose skills/flags pass but whose triggers are missing are parked; each time new triggers are collected, parked paths are re-tested. Returns `(reachable locations, triggers)`.

### 4.4 Skills derived from progression (`Skills$.go`, pretty 8198-8380; VERIFIED)

`P` = set of placed progression tokens; `bd` = Backdash ∈ P **or** option `backdash=true`; `N`/`H`/`X`/`S` = flags `l_norm`/`l_hard`/`l_exp`/`seq_br` present.

| Skill code | Label | Granted when |
|---|---|---|
| fl_s | Short Float | Float ∨ DoubleJump ∨ Panther ∨ HighJump ∨ GiantBat ∨ (bd ∧ H) |
| fl | Normal Float | Float ∨ DoubleJump ∨ Panther ∨ HighJump ∨ GiantBat |
| dj | Double Jump | DoubleJump ∨ HighJump ∨ GiantBat |
| bump | Slight Bump | DoubleJump ∨ HighJump ∨ GiantBat ∨ (Panther ∧ H) |
| fl_ml | Medium-Long Float | (DoubleJump ∧ (Float ∨ Panther ∨ (bd ∧ H))) ∨ HighJump ∨ GiantBat |
| fl_l | Long Float | (DoubleJump ∧ (Float ∨ Panther)) ∨ HighJump ∨ GiantBat |
| p_clmb | Panther Climb | (Panther ∧ N) ∨ HighJump ∨ GiantBat |
| kick | Kick Climb | (DoubleJump ∧ Kicker ∧ H) ∨ HighJump ∨ GiantBat |
| bckdsh | Backdash | bd ∧ N |
| bd_door | Backdash Door | bd ∨ H |
| wtr_low | Water Jump Low | (DoubleJump ∧ H) ∨ (DoubleJump ∧ Undine) ∨ HighJump ∨ GiantBat |
| wtr_high | Water Jump High | (DoubleJump ∧ Kicker ∧ H) ∨ (DoubleJump ∧ Panther ∧ X) ∨ (DoubleJump ∧ Undine) ∨ HighJump ∨ GiantBat |
| wtr_rush | Waterfall Rush | Rush ∧ Undine |
| swim | Swim | Skula ∧ (DoubleJump ∨ (HighJump ∧ N) ∨ H) |
| fly | Flight | HighJump ∨ GiantBat |
| fly_high | High Flight | HighJump ∨ (GiantBat ∧ levelexp ≠ Lvl1) |
| slide | Slide | Slide ∨ (GiantBat ∧ N) |
| bat | Bat Gap | GiantBat |
| time | Time Stop | TimeStop |
| br_fl, br_ceil | Break Floor / Ceiling | N ∧ (Panther ∨ DoubleJump ∨ HighJump ∨ GiantBat) |
| b_info | Book Info | Book1 ∧ Book2 ∧ Book3 ∧ (¬S ∨ (GiantBat ∧ Skula)) |
| grahm_sreq | Grahm Soul Requirements | grahm ∈ {BookSouls, SoulBossObjectives} ∧ Books1-3 ∧ DracSoul1-3 ∧ (¬S ∨ (GiantBat ∧ Skula)) |
| boss | Beat Boss | DoubleJump ∨ HighJump ∨ GiantBat |
| init | Init | P non-empty (at least one progression item placed) |

Observations: `AreaTechTiers2Easy` has no `l_norm`, so `p_clmb` needs HighJump/GiantBat, `slide` needs the Slide soul, `bckdsh` is never granted, breakable walls are never "known" (`br_allow` is not set either). The `init` skill gates InnerCorridor `9↔Door_1` and `34↔Door_8` unless the `map_v`/`l_exp` alternatives apply, which forces the first progression item into the starting region on area rando.

### 4.5 Flag set per settings (`Re`'s local function, pretty 7071-7097; logic sets via `yj()` at runtime; VERIFIED)

| Flag | Label | Set when |
|---|---|---|
| map_v / map_a | Vanilla Map / Area Rando | `map_a` iff area ∈ {AreaRandom, AreaRandomLite}; otherwise `map_v` (**DoorRandom counts as vanilla map**) |
| l_norm, l_hard, l_exp | logic level | Easy {}, AreaTechTiers2 {l_norm}, 2Hard {l_norm,l_hard}, 2Expert {l_norm,l_hard,l_exp} (also defined for the other routers, used only by `go`) |
| g_bs, g_no_bs, g_ab, g_no_ab, g_someb | Grahm mode | BookSouls → {g_bs, g_no_ab}; AllBosses → {g_no_bs, g_ab}; SoulBossObjectives → {g_bs, g_someb}; NoCheck → {g_no_bs, g_no_ab} |
| en_v / en_r | enemy rando | en_v iff enemy=Vanilla |
| br_allow | Allow Breakable | iff l_norm |
| seq_br | Allow Easy Seq Break | iff l_exp |
| loc_clc | Allow Classic Additions | always |
| loc_hard | Allow Hard Mode Locations | **never** (edges `ClockTower 7→8 s:bat&f:loc_hard`, `Study 13→14 f:loc_hard`, `TopFloor 19→25 s:bat&f:loc_hard` are dead) |
| null | Null Flag | never |

### 4.6 Triggers and special nodes (`Po()`, pretty 8454-8495; VERIFIED)

| Node | Trigger | Used by edge(s) |
|---|---|---|
| InnerCorridor 11, Chapel 13, Study 18, DanceHall 28, InnerQuarters 12, ClockTower 5, Cemetary 5, Arena 19 | boss_ent, boss_chpl, boss_stdy, boss_dh, boss_qrtrs, boss_clock, boss_cem, boss_arena | TopFloor `19→26 t:<all 8>&f:g_ab` (AllBosses) and the SoulBossObjectives edge |
| Forbidden 3 | forb_button | Forbidden `Door_1↔3 t:forb_button` |
| TopFloor 17 | top_wreck | TopFloor `17↔Door_3 t:top_wreck` |
| TopFloor 27 | grahm_precond (`Po().Iz`) | v2 router places the 3 Dracula souls when first reached |
| TopFloor 24 | grahm_beat | FloatingGardens `15↔Door_3 t:grahm_beat` (the way to Chaotic Realm) |

Graham gate chain in topfloor.graphml: `19→26` needs `f:g_no_ab` or (`t:<8 bosses>&f:g_ab`); `26→27` needs `f:g_no_bs` or (`s:b_info&f:g_bs`); `27→24` needs `f:g_no_bs` or (`s:grahm_sreq&f:g_bs`). With SoulBossObjectives neither `g_no_ab` nor `g_ab` is set, so only the added objective edge opens 19→26. `Start` (InnerCorridor) is the BFS root; `End` (Chaotic) and `WC` (Reservoir) are ordinary nodes (meaning of `WC` not documented; INFERRED "wrong-warp/waterfall climb" type helper node).

Vanilla inter-area door pairs `Po().OG` (17): Reservoir1–InnerCorridor1, DanceHall1–IC2, IC3–Reservoir2, IC4–FloatingGardens1, IC5–InnerQuarters2, TopFloor2–IC6, IC7–ClockTower3, IC8–Chapel1, DanceHall2–InnerQuarters1, InnerQuarters3–TopFloor1, TopFloor3–ClockTower1, ClockTower2–FloatingGardens2, Chapel2–Study1, Forbidden1–Study2, Reservoir3–Forbidden2, Reservoir4–Cemetary1, Arena1–Reservoir5. Plus `KG`: Chaotic1–FloatingGardens3.

### 4.7 The 118 item locations

`addr` = the room entity (12-byte record, Section 19) whose item is replaced. "graph node" = node of `Po().MG` (EasternReservoir locations live on the Reservoir graph). Requirement columns are the parsed DSL entries (`*` = none).

| key | ROM entity | area | graph node | vanilla name (Fuse label) | defs-b (normal) | ar_ override (defs-b) | defs-a (hard) |
|---|---|---|---|---|---|---|---|
| item_00 | `0x085109D8` | InnerCorridor | InnerCorridor:2 | Above Start Lucky Charm | `malphas` |  | `malphas` |
| item_01 | `0x08510AEC` | InnerCorridor | InnerCorridor:5 | Above Warp Vajaya | `hippogryph` |  | `hippogryph` |
| item_02 | `0x08510AF8` | InnerCorridor | InnerCorridor:7 | Above Warp Cestus | `malphas` |  | `malphas` |
| item_03 | `0x08510BF4` | InnerCorridor | InnerCorridor:9 | Short Sword | `*` |  | `*` |
| item_04 | `0x08510C0C` | InnerCorridor | InnerCorridor:9 | Cape | `*` |  | `*` |
| item_05 | `0x08510C18` | InnerCorridor | InnerCorridor:9 | Gravekeeper | `*` |  | `*` |
| item_06 | `0x08510DD4` | InnerCorridor | InnerCorridor:13 | Lance | `dance_hall&malphas` | `long_jump` | `dance_hall&malphas` |
| item_07 | `0x08510ED0` | InnerCorridor | InnerCorridor:16 | Hidden Mind Up | `*` |  | `*` |
| item_08 | `0x08510F60` | InnerCorridor | InnerCorridor:21 | Float Gap Potion | `inner_corridor` |  | `inner_corridor` |
| item_09 | `0x08510FA8` | InnerCorridor | InnerCorridor:27 | Float Gap Potion 2 | `inner_corridor` |  | `inner_corridor` |
| item_0a | `0x08511038` | InnerCorridor | InnerCorridor:28 | Leather Plate | `inner_corridor` |  | `inner_corridor` |
| item_0b | `0x08511140` | InnerCorridor | InnerCorridor:17 | Flying Armor | `*` |  | `*` |
| item_0c | `0x085114C4` | InnerCorridor | InnerCorridor:35 | Bat Lock Yasutsuna | `inner_corridor&bat` |  | `inner_corridor&bat` |
| item_0d | `0x08511560` | InnerCorridor | InnerCorridor:15 | Map 1 | `*` |  | `*` |
| item_0e | `0x08511614` | InnerCorridor | InnerCorridor:24 | Armor of Fire | `inner_corridor&hippogryph` |  | `inner_corridor&hippogryph` |
| item_0f | `0x08511638` | InnerCorridor | InnerCorridor:30 | Float Gap Upper Potion | `inner_corridor` |  | `inner_corridor` |
| item_10 | `0x08511710` | InnerCorridor | InnerCorridor:26 | Cow Room Copper Plate | `inner_corridor&panther \| inner_corridor&malphas` |  | `inner_corridor&float \| inner_corridor&malphas` |
| item_11 | `0x08511734` | InnerCorridor | InnerCorridor:23 | Scarf | `inner_corridor` |  | `inner_corridor` |
| item_12 | `0x08511764` | InnerCorridor | InnerCorridor:36 | Far Right Money | `inner_corridor` |  | `inner_corridor` |
| item_13 | `0x08511878` | InnerCorridor | InnerCorridor:36 | Far Right Potion | `inner_corridor` |  | `inner_corridor` |
| item_14 | `0x08512508` | Chapel | Chapel:19 | Below Teleport Anti-Venom | `chapel&malphas` |  | `chapel&malphas \| chapel&float` |
| item_15 | `0x085125C8` | Chapel | Chapel:9 | Top High Mind Up | `chapel&malphas` |  | `chapel&malphas` |
| item_16 | `0x085125D4` | Chapel | Chapel:4 | Top Money | `chapel` |  | `chapel` |
| item_17 | `0x08512604` | Chapel | Chapel:10 | Top Bamboo Sword | `chapel` |  | `chapel` |
| item_18 | `0x08512610` | Chapel | Chapel:9 | Top High Potion | `chapel&long_jump` |  | `chapel&malphas` |
| item_19 | `0x08512664` | Chapel | Chapel:7 | Top Mind Up | `chapel` |  | `chapel` |
| item_1a | `0x08512718` | Chapel | Chapel:21 | Lower Money | `chapel&long_jump` |  | `chapel&malphas` |
| item_1b | `0x0851279C` | Chapel | Chapel:16 | Manticore Top Tallhammer | `chapel&hippogryph` |  | `chapel&hippogryph \| chapel&panther&malphas` |
| item_1c | `0x085128EC` | Chapel | Chapel:11 | Far Right Rapier | `chapel` |  | `chapel` |
| item_1d | `0x08512934` | Chapel | Chapel:15 | Breakable Ceiling Money | `chapel&overhead` |  | `chapel` |
| item_1e | `0x085129C4` | Chapel | Chapel:5 | Far Right Money | `chapel` |  | `chapel` |
| item_1f | `0x08512A00` | Chapel | Chapel:14 | Below Breakable Silk Robe | `chapel` |  | `chapel` |
| item_20 | `0x08513870` | Study | Study:13 | Breakable Wall Melon | `study` |  | `study` |
| item_21 | `0x085138F4` | Study | Study:12 | Bottom Left Money | `study` |  | `study` |
| item_22 | `0x0851390C` | Study | Study:7 | Top Left Uncurse | `study` |  | `study` |
| item_23 | `0x08513AEC` | Study | Study:18 | Malphas | `study` |  | `study` |
| item_24 | `0x08513BDC` | Study | Study:5 | Top Right Hammer | `study&malphas` |  | `study&malphas \| study&panther` |
| item_25 | `0x08513BF4` | Study | Study:9 | Upper Box Heart Pendant | `study&malphas` |  | `study&malphas` |
| item_26 | `0x08513C54` | Study | Study:11 | Lower Box Broadsword | `study&malphas` |  | `study&malphas` |
| item_27 | `0x08513C6C` | Study | Study:17 | Backdash Whip Sword | `study&backdash` |  | `study` |
| item_28 | `0x08513D08` | Study | Study:19 | Slide Lock Book | `study&slide \| forbidden` | `study&slide` | `study&slide \| forbidden` |
| item_29 | `0x08513DF8` | Study | Study:16 | Bottom Right Money | `study` |  | `study` |
| item_2a | `0x08513EB8` | Study | Study:6 | Top Right Bastard Sword | `study` |  | `study` |
| item_2b | `0x08515158` | DanceHall | DanceHall:8 | Breakable Wall Samurai Armor | `dance_hall&malphas` |  | `dance_hall` |
| item_2c | `0x085151A0` | DanceHall | DanceHall:13 | Top Left Money | `dance_hall&malphas` |  | `dance_hall&malphas` |
| item_2d | `0x085152A8` | DanceHall | DanceHall:17 | Upper Slide Cutall | `dance_hall&slide` |  | `dance_hall&slide` |
| item_2e | `0x085153EC` | DanceHall | DanceHall:14 | Top Mana Prism | `dance_hall&malphas` |  | `dance_hall&malphas` |
| item_2f | `0x085154A0` | DanceHall | DanceHall:21 | Lower Slide High Potion | `dance_hall&malphas&slide` |  | `dance_hall&malphas&slide` |
| item_30 | `0x08515548` | DanceHall | DanceHall:28 | Bottom Skeleton Blaze | `dance_hall&malphas` |  | `dance_hall&malphas` |
| item_31 | `0x085155CC` | DanceHall | DanceHall:12 | Top Right Money | `dance_hall&malphas` |  | `dance_hall&malphas` |
| item_32 | `0x0851577C` | DanceHall | DanceHall:29 | Breakable Ceiling Sherman Ring | `inner_quarters&hippogryph` | `dance_hall&slide&hippogryph` | `inner_quarters&kicker` |
| item_33 | `0x08516824` | InnerQuarters | InnerQuarters:11 | Timestop Dainslef | `timestop&malphas` |  | `timestop&malphas` |
| item_34 | `0x08516830` | InnerQuarters | InnerQuarters:11 | Timestop Book | `timestop&malphas` |  | `timestop&malphas` |
| item_35 | `0x08516968` | InnerQuarters | InnerQuarters:5 | Left Ceiling High Mind Up | `inner_quarters&malphas` |  | `inner_quarters&malphas \| inner_quarters&panther` |
| item_36 | `0x08516AB8` | InnerQuarters | InnerQuarters:9 | Breakable Floor High Potion | `inner_quarters&underfoot&malphas` |  | `inner_quarters&underfoot&malphas` |
| item_37 | `0x08516C98` | InnerQuarters | InnerQuarters:7 | Breakable Wall Ninja Suit | `inner_quarters&underfoot&malphas` |  | `inner_quarters&underfoot&malphas` |
| item_38 | `0x08516D04` | InnerQuarters | InnerQuarters:13 | Tower Left Hrunting | `inner_quarters&malphas` |  | `inner_quarters&malphas` |
| item_39 | `0x08516D10` | InnerQuarters | InnerQuarters:13 | Tower Right Undine | `inner_quarters&malphas` |  | `inner_quarters&malphas` |
| item_3a | `0x08517148` | InnerQuarters | InnerQuarters:18 | Right Mind Up | `inner_quarters&malphas` |  | `inner_quarters&malphas` |
| item_3b | `0x08517D8C` | FloatingGardens | FloatingGardens:3 | Center Map | `floating_garden&malphas` |  | `floating_garden&malphas` |
| item_3c | `0x08517E28` | FloatingGardens | FloatingGardens:19 | Dead Warrior Left Money | `floating_garden&malphas` |  | `floating_garden&malphas` |
| item_3d | `0x08517F18` | FloatingGardens | FloatingGardens:20 | Dead Warrior Right Money | `floating_garden&malphas` |  | `floating_garden&malphas` |
| item_3e | `0x08518170` | FloatingGardens | FloatingGardens:10 | Top Money 1 | `floating_garden&malphas \| floating_garden&panther` |  | `floating_garden&malphas \| floating_garden&panther` |
| item_3f | `0x08518230` | FloatingGardens | FloatingGardens:12 | Top Money 2 | `floating_garden&malphas \| floating_garden&panther` |  | `floating_garden&malphas \| floating_garden&panther` |
| item_40 | `0x085182FC` | FloatingGardens | FloatingGardens:7 | Top Money 3 | `floating_garden&malphas \| floating_garden&panther` |  | `floating_garden&malphas \| floating_garden&panther` |
| item_41 | `0x085199CC` | ClockTower | ClockTower:21 | Bottom Spikes Pitch Black Suit | `clock_tower&swim&slide&malphas` |  | `clock_tower&skula&malphas` |
| item_42 | `0x08519CA8` | ClockTower | ClockTower:20 | Pendellum Burtgang | `clock_tower&swim&malphas` |  | `clock_tower&skula` |
| item_43 | `0x08519F78` | ClockTower | ClockTower:5 | Boss Skula | `clock_tower&malphas` |  | `clock_tower&malphas` |
| item_44 | `0x0851A0F8` | ClockTower | ClockTower:12 | Upper Money | `clock_tower&malphas` |  | `clock_tower&malphas` |
| item_45 | `0x0851A3C8` | ClockTower | ClockTower:10 | Breakable Wall Mystletain | `clock_tower` |  | `clock_tower` |
| item_46 | `0x0851CBF0` | Reservoir | Reservoir:6 | Top Left Pendant | `*` | `reservoir&swim&malphas` | `*` |
| item_47 | `0x0851CD34` | Reservoir | Reservoir:7 | Top Left Tasty Meat | `*` | `reservoir&swim&malphas` | `*` |
| item_48 | `0x0851CD58` | Reservoir | Reservoir:9 | Merman Room Elfin Robe | `undine&malphas \| hippogryph` | `reservoir&swim&undine&malphas \| reservoir&swim&hippogryph` | `undine&malphas \| hippogryph \| kicker` |
| item_49 | `0x0851CE00` | Reservoir | Reservoir:10 | Top Left Maneater Rahabs Sword | `reservoir&swim` | `reservoir&swim&malphas` | `reservoir&skula` |
| item_4a | `0x0851D010` | Reservoir | Reservoir:46 | Bottom Left High Mind Up | `reservoir&swim` |  | `reservoir&skula` |
| item_4b | `0x0851D04C` | Reservoir | Reservoir:48 | Buttom Breakable Wall Pudding | `cemetary` | `reservoir&malphas` | `cemetary` |
| item_4c | `0x0851D1E4` | Reservoir | Reservoir:36 | Slide Mana Prism | `reservoir&slide` |  | `reservoir&slide` |
| item_4d | `0x0851D328` | Reservoir | Reservoir:12 | Upper Super Potion | `reservoir` | `reservoir&swim&malphas` | `reservoir` |
| item_4e | `0x0851D400` | Reservoir | Reservoir:42 | Flesh Golem Super Potion | `reservoir&hippogryph` |  | `reservoir&hippogryph` |
| item_4f | `0x0851D568` | EasternReservoir | Reservoir:18 | Eastern Boat Milicans Sword | `eastern_reservoir&long_jump` |  | `eastern_reservoir&malphas` |
| item_50 | `0x0851D7FC` | Reservoir | Reservoir:43 | Bottom Right Maneater Armor Of Water | `reservoir` |  | `reservoir` |
| item_51 | `0x0851D820` | Cemetary | Cemetary:9 | Galamoth | `cemetary` |  | `cemetary` |
| item_52 | `0x0851D8E0` | Reservoir | Reservoir:41 | Waterfall Ronginus Spear | `reservoir&hippogryph` |  | `reservoir&hippogryph` |
| item_53 | `0x0851D97C` | EasternReservoir | Reservoir:22 | Eastern Boat Money | `eastern_reservoir` |  | `eastern_reservoir&malphas \| eastern_reservoir&panther` |
| item_54 | `0x0851D994` | Reservoir | Reservoir:23 | Waterfall Handgun | `reservoir&hippogryph` |  | `reservoir&hippogryph` |
| item_55 | `0x0851DA78` | EasternReservoir | Reservoir:33 | Top Right Book | `eastern_reservoir&long_jump \| eastern_reservoir&undine&malphas` |  | `eastern_reservoir&kicker \| eastern_reservoir&long_jump \| eastern_reservoir&undine&malphas` |
| item_56 | `0x0851DACC` | EasternReservoir | Reservoir:27 | Far Right Money | `eastern_reservoir&malphas` |  | `eastern_reservoir&malphas` |
| item_57 | `0x0851DC28` | EasternReservoir | Reservoir:31 | Top Right Rune Ring | `eastern_reservoir&malphas` |  | `eastern_reservoir&malphas` |
| item_58 | `0x0851DC70` | EasternReservoir | Reservoir:30 | Right Breakable Osafune | `eastern_reservoir&malphas` |  | `eastern_reservoir&malphas` |
| item_59 | `0x0851DCE8` | EasternReservoir | Reservoir:29 | Eastern Bottom Super Potion | `eastern_reservoir&malphas&swim` |  | `eastern_reservoir&malphas&skula` |
| item_5a | `0x0851DD24` | Reservoir | Reservoir:49 | Waterfall Eversing | `forbidden` | `reservoir&undine&rush&malphas` | `forbidden` |
| item_5b | `0x0851DD78` | Cemetary | Cemetary:4 | Left Money | `cemetary&malphas` |  | `cemetary` |
| item_5c | `0x0851E258` | Cemetary | Cemetary:7 | Right High Potion | `cemetary&malphas` |  | `cemetary` |
| item_5d | `0x0851E324` | Cemetary | Cemetary:8 | Right Gold Ring | `cemetary&malphas` |  | `cemetary` |
| item_5e | `0x0851F1CC` | Arena | Arena:19 | Boss Giant Bat | `arena` |  | `balore` |
| item_5f | `0x0851F280` | Arena | Arena:8 | Red Minotaur Laevatain | `arena` |  | `arena` |
| item_60 | `0x0851F5F8` | Arena | Arena:10 | Hot Tub Black Cloak | `arena&hippogryph` |  | `arena&kicker \| arena&malphas&panther` |
| item_61 | `0x0851F8B0` | Arena | Arena:14 | Lubicant Olroxs Suit | `arena` |  | `balore` |
| item_62 | `0x0851F8E0` | Arena | Arena:16 | Medusa Room Balmung | `arena&slide` |  | `balore&slide` |
| item_63 | `0x0851F904` | Arena | Arena:18 | DDR Rare Ring | `arena` |  | `balore` |
| item_64 | `0x0851F940` | Arena | Arena:6 | Top High Potion | `arena` |  | `arena` |
| item_65 | `0x08520BAC` | TopFloor | TopFloor:24 | Boss Draculas Tunic | `dracula` |  | `dracula` |
| item_66 | `0x08520BB8` | TopFloor | TopFloor:24 | Boss Black Panther | `dracula` |  | `dracula` |
| item_67 | `0x08520BD0` | TopFloor | TopFloor:23 | Below Boss Mana Prism | `top_floor` | `top_floor&hippogryph` | `top_floor` |
| item_68 | `0x08520C30` | TopFloor | TopFloor:18 | Breakable Ceiling Gungner | `top_floor` | `top_floor&hippogryph` | `top_floor` |
| item_69 | `0x08520D68` | TopFloor | TopFloor:22 | Breakable Wall Hippogryph | `top_floor` | `top_floor&hippogryph` | `top_floor` |
| item_6a | `0x08520E04` | TopFloor | TopFloor:9 | Final Guard Satans Ring | `top_floor` | `top_floor&hippogryph` | `top_floor` |
| item_6b | `0x085211E8` | TopFloor | TopFloor:19 | Top Right Mana Prism | `top_floor` | `top_floor&hippogryph` | `top_floor` |
| item_6c | `0x0852135C` | TopFloor | TopFloor:5 | Bottom Right Super Potion | `top_floor` | `top_floor&hippogryph` | `top_floor` |
| item_6d | `0x08521380` | TopFloor | TopFloor:23 | Upper Left Kaladbolg | `top_floor` | `top_floor&hippogryph` | `top_floor` |
| item_6e | `0x08521C58` | Forbidden | Forbidden:6 | Breakable Wall Claimh | `forbidden&swim` |  | `forbidden&skula` |
| item_6f | `0x08521D00` | Forbidden | Forbidden:7 | Joyeuse | `forbidden&swim&malphas` |  | `forbidden&skula` |
| item_70 | `0x08523CBC` | Chaotic | Chaotic:10 | Super Potion | `chaos` |  | `chaos` |
| item_71 | `0x08523D94` | Chaotic | Chaotic:12 | High Mind Up | `chaos` |  | `chaos` |
| item_72 | `0x08523DB8` | Chaotic | Chaotic:3 | Mana Prism | `julius` |  | `dracula` |
| item_73 | `0x08515A04` | DanceHall | DanceHall:24 | Lower Candle | `dance_hall&malphas` |  | `dance_hall&malphas` |
| item_74 | `0x0851D928` | EasternReservoir | Reservoir:25 | Arc Demon Candle | `eastern_reservoir&long_jump` |  | `eastern_reservoir&malphas` |
| item_75 | `0x0851F49C` | Arena | Arena:11 | Top Candle | `arena&hippogryph` |  | `arena&kicker \| arena&malphas&panther` |

All 118 rows: VERIFIED (`fuse-logic-dump.js locations` + `reqs`). The labels are Fuse's own location names (they mostly name the vanilla item).

---

## 5. The `logic` option: routers and their algorithms

### 5.1 Dispatch (pretty 4765-4827; flag sets VERIFIED at runtime via `yj()`)

| `logic=` | Scala value | Router call | Requirement source | Logic flags (`yj()`) |
|---|---|---|---|---|
| AreaTechTiers | `LogicAreaTechTiers$` | `qe().ku(rng, dracSouls, c, opts)` | defs-b (+area-rando merge) | l_norm |
| AreaTechTiersHard | `LogicAreaTechTiersHard$` | `qe().ku(rng, dracSouls, l, opts)` | defs-a | l_norm, l_hard |
| AreaTechTiers2 (default) | `LogicAreaTechTiers2$` | `Re(Pe(), rng, graphCopy, opts)`, then mapped to item codes with `Km` | graph | l_norm |
| AreaTechTiers2Hard | `LogicAreaTechTiers2Hard$` | same | graph | l_norm, l_hard |
| AreaTechTiers2Expert | `LogicAreaTechTiers2Expert$` | same | graph | l_norm, l_hard, l_exp |
| AreaTechTiers2Easy | `LogicAreaTechTiers2Easy$` | same | graph | (none) |
| VeryRandom | `LogicVeryRandom$` | `To(jo(), rng, dracSouls, c, l, opts)` | completable under defs-b | l_norm |
| VeryRandomHard | `LogicVeryRandomHard$` | same | completable under defs-a | l_norm, l_hard |
| VeryRandomHardOnly | `LogicVeryRandomHardOnly$` | same | completable under defs-a **and not** under defs-b | l_norm, l_hard |
| ForwardFeed | `LogicForwardFeed$` | `Oe().ku(rng, dracSouls, c, opts)` | defs-b | l_norm |
| ForwardFeedHard | `LogicForwardFeedHard$` | `Oe().ku(rng, dracSouls, l, opts)` | defs-a | l_norm, l_hard |
| (not exposed) | `LogicHybridProgression$` (`nM`) | inline `Eo()` function (pretty 2212-4763) | both | l_norm |
| anything else | — | logs `"Shouldn't end up here"`, then VeryRandom | — | — |

The flag sets only matter for the graph router (through `go` and edge `f:` labels); for the DSL routers the normal/hard difference is solely which map is passed. Router outputs are `(locationIndex 0..117, itemCode)` pairs (v2 returns `Map[ItemLocation, Progression]`, converted at pretty 4777-4797).

Inputs common to all routers (VERIFIED, pretty 1949-1951, 2207-2210):
* `dracSouls = [0x501+nextInt(55), 0x604+nextInt(21), 0x703+nextInt(33)]` (drawn right after seeding).
* Rush soul = `SoulUtil.$o(rng)` (pretty 8376-8381): weighted pick Curly 0x614 (3), Devil 0x612 (2), Manticore 0x613 (1), i.e. one `nextInt(6)` per call (changelog Update 50: "Biased progression rush souls towards being curly more often, and manticore less often"). `ne` calls it once at pretty 2207 to build an array `cn` that only the Hybrid router uses, so **every** logic consumes one otherwise unused `nextInt(6)` there; each router then draws its own Rush.

Progression weights (used to choose "which item next"):

| Item | Weight (v2 and classic) | Item | Weight |
|---|---|---|---|
| Giant Bat 602 | 7 | Undine 701 | 20 |
| Hippogryph 805 | 7 | Skula 702 | 20 |
| Malphas 803 | 65 | Rush (612-614) | 15 |
| Skeleton Blaze 802 | 30 | Kicker 804 | 20 |
| Gravekeeper 801 | 25 | Galamoth 806 | 6 |
| Panther 603 | 10 | Book 1/2/3 | 8 each |
| Flying Armor 601 | 75 | | |

(v2: `Re` pretty 7067; classic: `Ie.ku` pretty 7568. The Hybrid `cn` table at pretty 2207 uses GiantBat 10 / Hippogryph 10. VERIFIED.)

Weighted helpers (pretty 8181-8190, VERIFIED): `wo(weights)` = one `nextInt(Σw)` and the index of the first prefix sum exceeding it. `Fo(weights)` = inverse weighting: with `m = max(w)` each weight becomes `m / w` (integer division), then as `wo`. Tier weights grow ×4 per discovery wave, so `Fo` strongly prefers the **earliest-opened** area candidates that still have free locations.

### 5.2 AreaTechTiers2* (`Re`, pretty 7066-7453). VERIFIED by code reading; behaviour confirmed by harness logs and statistics

State: `a` = weighted progression list (table above, as Progression tokens); `X` = placements (location → token); `Y` = locations already known reachable; `K` = queue of area candidates `AreaTierCandidate(area, tierWeight, locations)`; `J` = used candidates that still have free locations; `Q` = tier weight (starts at 1, ×4 after each discovery wave); `O` = forced next placement.

1. Flags per Section 4.5.
2. **Rush test**: reachable-location count with all progression vs. all-but-Rush (logged `"With rush: N"`, `"Without rush: N"`). If equal, Rush is removed from `a` (and is then not placed at all). Vanilla map: always 118 vs 115, so Rush is kept.
3. `backdash=true` → remove Backdash.
4. Panther: removed from `a` if panther ∈ {NeverExists, ExtraFairRand, FirstAlways, Vanilla} or (Rand70Dup **and** `nextInt(10) < 3`). The `nextInt(10)` is drawn only for Rand70Dup.
5. Flag `g_no_bs` (grahm AllBosses/NoCheck) → remove Book1-3 (books are then not placed at all).
6. `O := (Panther, any location)` if panther = FirstAlways, or ExtraFairRand and `nextInt(10) < 7`.
7. Initial candidates: locations reachable with no progression, grouped by area, weight `Q=1`; then `Q := 4`.
8. Loop while (`a` non-empty or `O` set) and `K` non-empty:
   1. Item: `O`'s item if set; else if nothing is placed yet, `wo` over `a ∩ {DoubleJump, Panther, Float}` (∪ {Backdash, Skula} when `l_hard`); else `wo` over all of `a`.
   2. Location: `O`'s location if given; else an area candidate by `Fo` over tier weights, then `nextInt(size)` inside it. The candidate leaves `K` (it moves to `J` if it still has locations), so each newly opened area normally receives one item per wave.
   3. Log `"Placed <Token> at <Area> - <Label>"`; remove the item from `a`.
   4. **Duplicate** (only when `O` was empty): none if `nodupes=true` or this was the first placement; else Panther→Panther, Skula→Skula, Backdash→Backdash, HighJump→GiantBat (unless GiantBat already placed), GiantBat→HighJump (unless placed), Book n→same book if `nextInt(2)==1`. The copy goes to a `Fo`-chosen candidate of a **different area**, random location; the duplicated token is removed from `a`.
   5. If the Dracula souls are not placed yet and the trigger `grahm_precond` (TopFloor 27) is now reachable: place DracSoul1-3 one by one at `nextInt` over reachable-but-unfilled locations (sorted), remove those locations from all candidates, log `"Grahm souls placed"`; then `O := (Panther, item_66)` if (ExtraFairRand and Panther not placed and `nextInt(3) < 2`) or panther = Vanilla.
   6. New reachable locations (with all placed tokens) become new candidates with weight `Q`; `Q <<= 2`. If `a` is non-empty and `K` is empty: log `"Out of available areas, re-using one"` and move a `Fo`(weight × remaining) pick from `J` back to `K`.
9. The result is converted to item codes via `Km` (each Rush token draws its soul with `$o(rng)` at this point; DracSoul n → `dracSouls[n]`).

Consequences: every item in `a` is placed exactly once unless candidates run out; duplicates are the only way to get two copies; TimeStop is usually placed last (weight 6); the Dracula souls are placed exactly when Graham's antechamber becomes reachable (changelog Update 13: "Drac souls separated from normal progression logic").

### 5.3 AreaTechTiers / AreaTechTiersHard (classic, `Ie.ku`, pretty 7566-7828). VERIFIED

Same tiered scheme on the DSL instead of the graph:
* Candidates = newly reachable `item_XX` (DSL `po` with the item codes placed so far, plus the Dracula souls once the checkpoint is reached), grouped by the `Bo` area name, weight `b` (1, ×4 per wave).
* First item: Panther if FirstAlways, or ExtraFairRand and `nextInt(10)<7`; else `wo` over `a ∩ {Malphas, Panther, Flying Armor}`. Later items: `wo` over `a`.
* Duplicates: Panther (not on the first placement), Skula, Gravekeeper, Hippogryph→GiantBat / GiantBat→Hippogryph (if not placed), Book→same if `nextInt(2)==1`; logged `"Ex placed %x at %02x"`. **No `nodupes` support** (the option is not read).
* "Drac checkpoint" = all 3 books and (GiantBat or Hippogryph) placed: remember the set of locations reachable at that moment (log `"Drac checkpoint"`); then Panther → location 102 (`item_66`) if ExtraFairRand ∧ not placed ∧ `nextInt(3)<2`, or panther = Vanilla. **Quirk (VERIFIED, seeds 25 and 26 with `logic=AreaTechTiers&panther=Vanilla`)**: the location is not reserved, so a later progression placement can overwrite it (`"Ex placed 801 at 66"`, `"Placed 806 at 66"`), which removes Panther from the seed (10 of 200 seeds).
* After the loop: the 3 Dracula souls go to random free locations of the checkpoint set (`"Drac soul %x at %02x"`); items still unplaced → `"Failed to place all items"`. If the checkpoint was never reached, `v.A()` throws (no recovery).

### 5.4 VeryRandom / VeryRandomHard / VeryRandomHardOnly (`To`, pretty 8406-8450). VERIFIED

1. Item list: GiantBat, Hippogryph, Malphas, Skeleton Blaze, Gravekeeper ×2, Panther ×2, Flying Armor, Undine, Skula ×2, Rush (`$o`), Kicker, Galamoth, Book1-3; then each book is appended once more if `nextInt(2)==1` (three draws); then the 3 Dracula souls.
2. `nodupes=true` → distinct by item code (sorted by code).
3. All Panther entries removed if NeverExists, Rand70Dup ∧ `nextInt(10)<3`, ExtraFairRand, FirstAlways or Vanilla.
4. Fixed placements: FirstAlways, or ExtraFairRand ∧ `nextInt(10)<7` → Panther at one of locations [3,4,5,7,11,13] (`nextInt(6)`: item_03/04/05/07/0b/0d, all requirement `*`); otherwise ExtraFairRand ∧ `nextInt(3)<2`, or Vanilla → Panther at 102.
5. Repeat: start from the fixed placements and put every list item at `nextInt` over the remaining free locations (sorted), until `ko` accepts; log `"Shuffled N time/s"` and (debug flag on) `"Placed %x at %02x"` sorted by item.
6. Acceptance `ko` (pretty 8396): `So(map)` = fixpoint of "collect the items at reachable locations"; success iff `item_71` (Chaotic "High Mind Up", requirement `chaos`) becomes reachable. VeryRandom: `So(defs-b)`; VeryRandomHard: `So(defs-a)`; VeryRandomHardOnly: `So(defs-a) && !So(defs-b)`.

### 5.5 ForwardFeed / ForwardFeedHard (`ze.ku`, pretty 7833-7929). VERIFIED

1. List: GiantBat, Malphas, Skeleton Blaze, Gravekeeper, Panther, Flying Armor, Undine, Skula, Rush (`$o`), Kicker, Galamoth; + Hippogryph if `nodupes=true` (otherwise Hippogryph enters only as GiantBat's duplicate, or is appended when GiantBat was placed without one). Books and Dracula souls are handled separately.
2. Panther removed for NeverExists, Rand70Dup ∧ `nextInt(10)<3`, ExtraFairRand. **FirstAlways, Vanilla and AlwaysRand are not special-cased** (Panther stays a normal list item), and **ExtraFairRand removes Panther completely** (VERIFIED in code; statistics: `panther=Vanilla` gives a random placement in 200/200 seeds).
3. Loop: newly reachable locations form a new tier; `E` = newest non-empty tier. For every list item, count how many unreached locations it would open; items opening >1 get weight `|unreached| − opened` (items that open *fewer* locations are preferred); `wo` pick; location = random in `E`; log `"Placed %s at %02x"`. With `nodupes=false`, GiantBat (duplicate = Hippogryph), Gravekeeper and Skula get a second copy in `E` if `|E| > 3` (`"Ex placed"`). If no item opens >1 location: place Undine (if still listed) in a random tier with >1 locations (`"Fallback placed Undine"`), otherwise stop.
4. Books: each at a random location of all tiers except the first; with `nodupes=false`, `nextInt(2)==0` adds a copy in the same tier.
5. Dracula souls: random locations from all tiers (`"Drac %x at %02x"`).
6. Leftover list items: random location in tiers opened after the item first became useful (`"Leftover placed"`); Gravekeeper/Panther get a same-tier copy (`"Ex leftover placed"`).

### 5.6 HybridProgression (inline, pretty 2212-4763; not selectable). INFERRED summary

The inline function interleaves a normal-logic pass (`"[N] placed %x at %02x"`, defs-b) and a hard-logic pass (`"[H] placed ..."`, defs-a) with helper rejection rules (`fo`, pretty 8011-8023: a candidate is rejected when `nextInt(100) >= 45` if the last item opened only 2 locations, `>= 22` if only 1, otherwise `>= 90`; logs `"2 spots"`, `"1 spot"`, `"rejected"`), random truncation (`lo`), fall-backs (`"Filters removed all, so re-adding"`, `"[H] Skula placement panic!"`, `"Insuffient hard locations: normal(n) hard(m)"`, `"Moved to normal logic: "`) and Dracula placement (`"[D] placed"`). It matches changelog Updates 3, 13, 16 and 18. Not exercised, because no share link can select it.

### 5.7 Panther and No-Dupes support matrix (VERIFIED by code; percentages in Section 5.8)

| `panther=` | AreaTechTiers2* | AreaTechTiers(Hard) | VeryRandom* | ForwardFeed* |
|---|---|---|---|---|
| Rand70Dup | 30% absent; else weighted item + Panther duplicate | same | 30% absent; else 2 copies | 30% absent; else 1 copy (2 when it ends up as a leftover, "Ex leftover placed") |
| FirstAlways | forced first item, no duplicate | forced first item, no duplicate | fixed at one of item_03/04/05/07/0b/0d | **ordinary item** (as Rand70Dup without the 30% removal) |
| ExtraFairRand | 70% first; else when Graham's room opens 2/3 at item_66, 1/3 absent | 70% first; else at checkpoint 2/3 item_66 (overwritable), 1/3 absent | 70% early fixed; else 2/3 item_66, 1/3 absent | **never placed** |
| Vanilla | item_66, placed when Graham's room opens | item_66 at checkpoint (overwritable, 5% lost) | fixed at item_66 | **ordinary item** (as Rand70Dup without the 30% removal) |
| AlwaysRand | weighted item + duplicate | same | 2 copies | ordinary item |
| NeverExists | absent | absent | absent | absent |
| `nodupes=true` | honoured (no duplicates) | **ignored** | honoured (distinct items, 1 Panther) | honoured, except the leftover Gravekeeper/Panther copies (Section 5.8); Hippogryph joins the list |

The logic-help text ("No Dupes: Currently only supported in the VeryRandom logic modes") is outdated: AreaTechTiers2* and ForwardFeed* read the option too.

### 5.8 Empirical check: 200 seeds per configuration (VERIFIED by running the original code)

Method: `node tools/re/fuse-logic-run.js stats "<query>" --seeds 1..200` (synthetic ROM, `[DEBUG-SYNTH]`; all other options default, so `enemy=Vanilla`). Counts are read back from the placed item codes at the 118 location entities, so they include duplicates; Rush is omitted because decoy souls can also be 0x612-0x614. Seeds are consecutive integers (java.util.Random's first outputs for adjacent seeds are correlated, so small deviations from nominal percentages are expected). "Panther copies" = number of locations holding 0x603.

| Query | Panther copies 0/1/2 | Panther outcome | Skula copies 1/2 | Backdash copies 0/1/2 | Book1 copies 0/1/2 | Progression locations per seed (min/mean/max) | Other |
|---|---|---|---|---|---|---|---|
| logic=AreaTechTiers | 59/14/127 | absent 59 | 16/184 | 0/13/187 | 0/102/98 | 16/19.0/22 | first item always at one of item_03/04/05/07/0b/0d/46/47 (~25 each) |
| logic=AreaTechTiersHard | 59/11/130 | absent 59 | 21/179 | 0/5/195 | 0/107/93 | 15/19.1/22 | |
| logic=AreaTechTiers2 | 59/15/126 | absent 59 | 10/190 | 0/9/191 | 0/103/97 | 16/19.1/22 | first item in InnerCorridor 102, Reservoir 98 (item_46/47 reachable via `Door_1 f:map_v`) |
| logic=AreaTechTiers2Hard | 59/11/130 | absent 59 | 33/167 | 0/36/164 | 0/112/88 | 16/18.9/22 | |
| logic=AreaTechTiers2Expert | 59/9/132 | absent 59 | 45/155 | 0/38/162 | 0/112/88 | 14/18.8/22 | |
| logic=AreaTechTiers2Easy | 59/15/126 | absent 59 | 11/189 | 0/10/190 | 0/104/96 | 16/19.1/23 | |
| logic=VeryRandom | 60/0/140 | absent 60 | 0/200 | 0/0/200 | 0/104/96 | 16/19.3/22 | reshuffles min 1 / mean 5.95 / max 36 |
| logic=VeryRandomHard | 60/0/140 | absent 60 | 0/200 | 0/0/200 | 0/104/96 | 16/19.3/22 | reshuffles 1 / 4.22 / 23 |
| logic=VeryRandomHardOnly | 60/0/140 | absent 60 | 0/200 | 0/0/200 | 0/104/96 | 16/19.3/23 | reshuffles 1 / 12.54 / 62 |
| logic=ForwardFeed | 59/53/88 | absent 59 | 114/86 | 0/2/198 | 0/98/102 | 15/18.5/22 | |
| logic=ForwardFeedHard | 59/76/65 | absent 59 | 67/133 | 0/1/199 | 0/101/99 | 15/18.6/22 | |
| logic=AreaTechTiers2&panther=FirstAlways | 0/200/0 | first 200 | 11/189 | 0/11/189 | 0/101/99 | 15/18.8/21 | |
| logic=AreaTechTiers2&panther=ExtraFairRand | 26/174/0 | first 139, item_66 35, absent 26 | 8/192 | 0/13/187 | 0/96/104 | 16/18.7/21 | nominal 140/40/20 |
| logic=AreaTechTiers2&panther=Vanilla | 0/200/0 | item_66 200 | 11/189 | 0/7/193 | 0/87/113 | 16/19.0/21 | |
| logic=AreaTechTiers2&panther=AlwaysRand | 0/15/185 | random | 12/188 | 0/11/189 | 0/106/94 | 16/19.6/22 | |
| logic=AreaTechTiers2&panther=NeverExists | 200/0/0 | absent 200 | 8/192 | 0/7/193 | 0/87/113 | 15/18.0/20 | |
| logic=AreaTechTiers&panther=ExtraFairRand | 10/190/0 | first 142, item_66 48, absent 10 | 23/177 | 0/12/188 | 0/98/102 | 16/18.8/22 | |
| logic=AreaTechTiers&panther=Vanilla | 10/190/0 | item_66 190, absent 10 | 11/189 | 0/5/195 | 0/108/92 | 17/18.8/22 | the 10 losses are the overwrite quirk (Section 5.3) |
| logic=VeryRandom&panther=ExtraFairRand | 14/186/0 | early 143, item_66 43, absent 14 | 0/200 | 0/0/200 | 0/104/96 | 16/18.8/21 | reshuffles mean 4.08 |
| logic=ForwardFeed&panther=Vanilla | 0/81/119 | random 200 | 106/94 | 0/1/199 | 0/104/96 | 16/18.9/23 | Vanilla not special-cased |
| logic=AreaTechTiers2&nodupes=true | 59/141/0 | absent 59 | 200/0 | 0/200/0 | 0/200/0 | 14/15.2/17 | no duplicates at all |
| logic=VeryRandom&nodupes=true | 60/140/0 | absent 60 | 200/0 | 0/200/0 | 0/200/0 | 14/15.1/17 | reshuffles mean 9.07 |
| logic=ForwardFeed&nodupes=true | 59/48/93 | absent 59 | 200/0 | 0/2/198 | 0/200/0 | 15/16.6/19 | **leftover Gravekeeper/Panther copies ignore nodupes** ("Ex leftover placed", pretty 7917-7927) |
| logic=AreaTechTiers&nodupes=true | identical to logic=AreaTechTiers | | | | | | option ignored |
| logic=AreaTechTiers2&area=AreaRandom | 55/18/127 | absent 55 | 41/159 | 0/22/178 | 0/99/101 | 15/18.2/22 | first item always InnerCorridor (`s:init` gate) |
| logic=AreaTechTiers2&area=AreaRandomLite | 59/23/118 | absent 59 | 31/169 | 0/20/180 | 0/101/99 | 14/18.3/22 | |
| logic=AreaTechTiers&area=AreaRandom | 56/22/122 | absent 56 | 51/149 | 0/32/168 | 0/107/93 | 15/18.8/23 | first item at item_03/04/05/07/0b/0d only (46/47 need `ar_item_46/47`) |
| logic=AreaTechTiers2&grahm=AllBosses | 59/12/129 | absent 59 | 0/200 | 0/4/196 | 200/0/0 | 12/14.8/17 | books not placed |
| logic=AreaTechTiers2&grahm=NoCheck | 59/12/129 | absent 59 | 0/200 | 0/4/196 | 200/0/0 | 12/14.8/17 | books not placed |
| logic=AreaTechTiers2&grahm=SoulBossObjectives | 61/13/126 | absent 61 | 10/190 | 0/3/197 | 0/103/97 | 16/19.2/23 | |
| logic=AreaTechTiers2&backdash=true | 59/13/128 | absent 59 | 5/195 | 200/0/0 | 0/96/104 | 14/17.3/21 | Gravekeeper not placed |
| logic=AreaTechTiers2&itempool=AllSouls / NoSouls | same progression as default | | | | | | the pool stage runs after the router |
| logic=AreaTechTiers2&area=DoorRandom | same as default | | | | | | **inconclusive**: on the synthetic ROM the door BFS logs `"Number of door pairs: 0"`, so door rando consumes no RNG; on a real ROM it would shift every later draw |

`errorsBeforePlacement` was 0 and `"Failed to place all items"` never appeared in any of the 6,800 runs.

**Gap G1 resolution (2026-10-17).** These statistics remain valid only for `enemy=Vanilla` and for options that consume no ROM-dependent draws before the router. On the structure-sane synthetic world (`tools/re/golden-synth-world.js`, fuse-pipeline.md 11.6), with seed 0 (VERIFIED by execution):

* **Door rando** is no longer inconclusive. With 60 door pairs, `area=DoorRandom` changes the placement (placed-item hash `542d682677c5` vs default `fc0c80cce875`). A non-empty pair list therefore shifts every later draw.
* **Enemy rando** draws depend on room content. On three worlds with 269/258/240 enemy entities, `enemy=RandomPM20` used 126/116/113 EnemyRandomizer RNG steps and IronSoul used 124/130/118. Each world gave a different placement, while the default placement was identical on all three.

So the Soul presets (IronSoul, CopperSoul2024, CopperSoul2026, all `enemy=RandomPM20`) can have no seed→placement statistics without the real ROM. `node tools/re/golden-run.js --rom <dump>` stores their real placements (20 seeds each) in `docs/re/golden/fuse-presets.json`, and `node tools/re/fuse-logic-run.js stats "<preset query>" --seeds 1..200 --rom <dump>` (the `--rom` flag was added for G1 and was smoke-tested with the IronSoul query on the synthetic world, 10/10 seeds placed) gives the real Soul-preset statistics.


---

## 6. Item pool and placement (pretty 4834-4932)

Order inside `ne` (VERIFIED): router result → location weights → 12 decoy souls (unless NoSouls) → treasure pool → weighted placement → write-back.

### 6.1 Decoy souls (`itempool` ≠ NoSouls; pretty 4845-4861)

* Candidate lists (sorted in `Items$` order): red = all 55 type-5 souls minus the Dracula bullet soul; blue = type-6 souls minus the Dracula guardian soul and minus 601-603; yellow = type-7 souls minus the Dracula enchanted soul and minus 701-702 (`eZ`, pretty 38943).
* 4 rounds: red `nextInt(|red|)`; blue `wo` with weight 1 for Rush souls 612-614 and 2 otherwise (changelog Update 50); yellow `nextInt(|yellow|)`; each pick is removed from its list. → 12 distinct souls.
* The 12 souls, sorted by `Items$` order, are each placed at `nextInt` over the free locations (ascending location index). **Not depth-weighted.** VERIFIED.
* `itempool=NoSouls` (`ItemPoolNoSouls$`, gate `uV()`, pretty 4845): this whole step is skipped (changelog Update 99). `AllSouls` does not skip it.

### 6.2 Standard pool: `ClassifyTreasurePool.st(rng, count, withMoney=true)` (pretty 787-1139). VERIFIED

Helpers: `rt(a)` = Fisher-Yates copy (`for i in 0..n-2: j = i + nextInt(n-i); swap`), `it(a)` = first half (`n/2`), `ot(a, p)` = keep each element with `nextInt(100) < p`.

The list is concatenated **from low tier to high tier**:

| Step | Contents (item code: name) | Selection |
|---|---|---|
| 1 | money 100-106 (Money 1 … Money 2000) | all 7 (only when `withMoney`; true for the location pool, false for enemy drops) |
| 2 | 203 Meat Strip, 200 Potion, 216 Persimmon, 20f Milk, 215 Grapes, 20e Cream Puff, 211 Tea, 205 Mind Up ×2, 208 Anti Venom, 209 Uncurse Potion, 217 Rotten Meat, 218 Spoiled Milk | `rt` of all 13 |
| 3 | accessories 41c Pendant, 426 Lucky Charm, 427 Rare Ring, 419 Cape, 41d Heart Pendant, 42b Gold Ring, 41e Scarf, 423 Flame Necklace, 41a Crimson Cloak, 41f Red Scarf, 422 Skull Necklace, 41b Black Cloak + weapons 300 Knife, 301 Baselard, 332 Cestus, 302 Combat Knife, 32a Cutall, 303 Short Sword, 304 Bastard Sword, 306 Gladius, 328 Rapier, 305 Whip Sword, 32b Spear, 31b Bamboo Sword, 312 Broadsword, 313 Scimitar | `rt(it(rt(acc)) ++ it(rt(weap)))` = 6 + 7 |
| 4 | 400 Casual Clothes, 401 Cloth Tunic, 411 Silk Robe, 409 Leather Plate, 402 Gym Clothes, 403 War Fatigues | `rt`, all 6 |
| 5 | 31c Katana, 334 Mach Punch | `rt`, both |
| 6 | 201 High Potion, 20d Cream Soda, 210 Coffee, 212 Pudding, 204 Tasty Meat, 213 Strawberry, 206 High Mind Up ×2 | `rt`, all 8 |
| 7 | 32c Trident, 329 Estoc, 32d Lance, 314 Claymore, 322 Hammer, 315 Great Sword, 323 Warhammer, 326 Battle Axe, 31e Onikiri, 333 Kaiser Knuckle | `it(rt)` = 5 |
| 8 | 20a Potato Pancake, 20c Ramen, 214 Melon, 20b Beef Curry, 202 Super Potion, 207 Mana Prism | `rt`, all 6 |
| 9 | 32e Partizan, 32f Gabolg, 309 Hrunting, 308 Milican's Sword, 30a Mystletain, 307 Gram, 337 Handgun, 42a Sherman Ring | first 5 of `rt` |
| 10 | 40a Copper Plate, 410 Samurai Armor, 404 Ninja Suit, 418 Army Jacket, 405 Soldier Uniform, 40b Iron Plate, 412 Elfin Robe | first 5 of `rt` |
| 11 | 420 Ancient Belt, 421 Black Belt | `rt`, both |
| 12 | 310 Vjaya, 330 Gungner, 31f Kunitsuna, 31d Osafune | `it(rt)` = 2 |
| 13 | 40c Steel Plate, 406 Pitch Black Suit, 416 Armor of Water, 415 Armor of Fire, 40d Silver Plate, 407 Olrox's Suit, 40e Gold Plate | `it(rt)` = 3 |
| 14 | 424 Satan's Ring, 425 Tear of Blood, 429 Rune Ring | `rt`, all 3 |
| 15 | 335 Whip Knuckle, 30e Burtgang, 30b Rahab's Sword, 30c Durandal, 30d Laevatain, 30f Kaladbolg, 336 Poison Fist, 320 Yasutsuna | `it(rt)` = 4 |
| 16 | 408 Dracula's Tunic, 413 Death's Robe, 40f Eversing, 414 Demon's Mail | `ot(…, 20)` each 20% |
| 17 | 316 Joyeuse, 325 Tallhammer, 317 Dainslef, 318 Ascalon, 311 Balmung, 331 Ronginus Spear | each 21% |
| 18 | 321 Muramasa, 339 Positron Rifle, 31a Final Sword, 324 Excalibur, 327 Death's Sickle, 319 Claimh Solais, 338 Silver Gun, 33a Valmanway | each 10% |
| 19 | 417 Blocking Mail; 428 Soul Eater Ring; 42c Chaos Ring | 10%; 10%; 5% |
| 20 | 219 Skull Key, 21d Castle Map 1, 21e Castle Map 2, 21f Castle Map 3 | each inserted at a random index `nextInt(len)` |

Then: while longer than `count`, delete a random element (`nextInt(len)`); **reverse** (best tier first); while shorter than `count`, duplicate a random element other than the first (`idx = 1 + nextInt(len-1)`, insert the copy at `idx`). Result length = `count` = 118 − (router placements + decoys).

### 6.3 AllSouls pool (`itempool=AllSouls`, `AllSoulsTreasurePool$`, pretty 4865-4878). VERIFIED

Candidates: red 0x501-0x537 ∪ blue 0x604-0x618 ∪ yellow 0x703-0x723, minus Rush souls 0x612-0x614, minus the three Dracula souls; padded with 0x106 (Money 2000) up to `count`; Fisher-Yates shuffled (`nextInt(n-i)+i`); first `count` taken. (Order is random, so the depth weighting has no quality effect.)

### 6.4 Location weights and weighted placement (pretty 4835-4843, 4880-4921). VERIFIED

* `weight(loc) = trunc(100 * (Mt(item_XX, c) + 1) ^ w)` with `w` = Item Weight exponent (`ItemWeight0..35.op()` = 0, 1, 1.5, 2, 2.5, 3, 3.5; runtime). `c` = defs-b **including** the seed's Dracula souls and the area-rando merge (changelog Update 53: "Fixed adapting location weights in area rando").
* For each pool item in order (best first): free locations (ascending) with their weights; `r = nextInt(Σ weights)`; first location whose running sum exceeds `r`; log `"placed item: %03x at item_XX"`. With `w=0` all weights are 100 (uniform).
* Because best items are placed first and deeper locations have larger weights, quality is biased towards logically late locations (logic-help text "Item Weight").

Location weights at the default `weight=2.5` (first column = `Mt` depth), produced by the original `Mt` (`fuse-logic-run.js depth`; vanilla map; the dracula-soul terms count 0 here because the pre-seeded `dracula_*` entries are empty; in a real seed the three Dracula-soul terms cost 1 each, so item_65/66/70/71/72 are 3 deeper):

| Depth | Weight | Locations |
|---|---|---|
| 0 | 100 | item_03, 04, 05, 07, 0b, 0d, 46, 47 |
| 1 | 565 | item_00, 02, 08, 09, 0a, 0f, 11, 12, 13, 16, 17, 19, 1c, 1e, 1f, 20, 21, 22, 23, 29, 2a |
| 2 | 1558 | item_10, 14, 15, 1d, 24, 25, 26, 27 |
| 2.5 | 2291 | item_28, 48 |
| 3 | 3200 | item_01, 06, 18, 1a, 2b, 2c, 2e, 31, 4d, 50, 73 |
| 3.5 | 4295 | item_2d, 3b-40, 45 |
| 4 / 4.5 | 5590 / 7094 | item_0e, 1b, 35, 38, 39, 3a, 53 / item_0c, 2f, 44, 4c |
| 5 | 8818 | item_36, 37, 56, 57, 58 |
| 6 | 12964 | item_30, 32, 49, 4a, 4b, 4e, 4f, 52, 54, 55, 74 |
| 7 / 7.5 | 18101 / 21064 | item_5b, 5f, 61, 63, 64 / item_33, 34, 42, 43 |
| 8 / 8.5 | 24300 / 27816 | item_51, 59 / item_5a, 62 |
| 9 | 31622 | item_41, 5c, 5d, 67-6d |
| 10 | 40131 | item_5e, 60, 75 |
| 11.5 / 12.5 | 55242 / 66962 | item_6e / item_6f |
| 18 | 157356 | item_65, 66 |
| 20.5 / 23.5 | 214336 / 297108 | item_72 / item_70, 71 |

### 6.5 Writing the placement (pretty 4923-4932). VERIFIED code, INFERRED field names

For every `(loc, code)`: entity record at `rebase(ItemLocation.Fz)`: byte `+6` := `code >> 8` (item type), u16 `+10` := `code & 0xFF` (item index). If entity byte `+5` (entity kind) ≠ 4 (`Vu().aI`, pickup), it is set to 4 and u16 `+8` (pickup flag) := next value from the pool **160..191** (head of a list; more than 32 conversions throw `empty.head`, which is what happens on random synthetic data, see fuse-pipeline.md 11.4).

---

## 7. Map randomizers

### 7.1 Area rando: `area=AreaRandom` / `AreaRandomLite` (`AreaRandomizer$`, pretty 660-731 and inline 2004-2078). VERIFIED (code + harness logs)

Door table `et().qD` (34 `DoorDef(area, key, side, door, doorRec, partnerRec, tier, kind)`). `side` 0/1 = the two directions that may be paired (a pair always joins side 0 with side 1); `doorRec` = this door's 16-byte door record; `partnerRec` = the vanilla record on the other side; `tier` = Lite difficulty 0-4; `kind` 1 = may not be used as an area's entry door in the tree phase (`to`).

| Door key | Area | Side | Door record | Vanilla partner record | Tier | Kind |
|---|---|---|---|---|---|---|
| inner_corridor_door_1 | InnerCorridor | 0 | 0x0850F1C4 | 0x0851A564 | 0 | 0 |
| inner_corridor_door_2 | InnerCorridor | 0 | 0x0850F394 | 0x08514850 | 1 | 0 |
| inner_corridor_door_6 | InnerCorridor | 0 | 0x085100FC | 0x08520150 | 3 | 0 |
| inner_quarters_door_1 | InnerQuarters | 0 | 0x08514D50 | 0x085147C0 | 1 | 0 |
| inner_quarters_door_2 | InnerQuarters | 0 | 0x085103A4 | 0x0851031C | 1 | 0 |
| top_floor_door_1 | TopFloor | 0 | 0x08516448 | 0x085166E0 | 4 | 0 |
| clock_tower_door_1 | ClockTower | 0 | 0x08520AE8 | 0x08520730 | 2 | 0 |
| clock_tower_door_3 | ClockTower | 0 | 0x08510184 | 0x0850FD3C | 3 | 0 |
| chapel_door_1 | Chapel | 0 | 0x08510284 | 0x0850FF74 | 0 | 0 |
| study_door_1 | Study | 0 | 0x08512264 | 0x0851191C | 0 | 0 |
| study_door_2 | Study | 0 | 0x0851333C | 0x085214F0 | 1 | 0 |
| forbidden_door_2 | Forbidden | 0 | 0x08521870 | 0x0851B80C | 4 | 0 |
| reservoir_door_2 | Reservoir | 0 | 0x08510074 | 0x0850F934 | 3 | 0 |
| reservoir_door_5 | Reservoir | 0 | 0x0851C03C | 0x0851F0A0 | 3 | 0 |
| cemetary_door_1 | Cemetary | 0 | 0x0851AE64 | 0x0851AC04 | 3 | 0 |
| floating_garden_door_1 | FloatingGardens | 0 | 0x0850FFEC | 0x0850FAE4 | 1 | 0 |
| floating_garden_door_2 | FloatingGardens | 0 | 0x08519880 | 0x08518AB8 | 1 | 0 |
| inner_corridor_door_3 | InnerCorridor | 1 | 0x0850F934 | 0x08510074 | 2 | 0 |
| inner_corridor_door_4 | InnerCorridor | 1 | 0x0850FAE4 | 0x0850FFEC | 1 | 0 |
| inner_corridor_door_5 | InnerCorridor | 1 | 0x0851031C | 0x085103A4 | 1 | 0 |
| inner_corridor_door_7 | InnerCorridor | 1 | 0x0850FD3C | 0x08510184 | 3 | 0 |
| inner_corridor_door_8 | InnerCorridor | 1 | 0x0850FF74 | 0x08510284 | 0 | 0 |
| dance_hall_door_1 | DanceHall | 1 | 0x08514850 | 0x0850F394 | 1 | 0 |
| dance_hall_door_2 | DanceHall | 1 | 0x085147C0 | 0x08514D50 | 1 | 0 |
| inner_quarters_door_3 | InnerQuarters | 1 | 0x085166E0 | 0x08516448 | 1 | 0 |
| top_floor_door_2 | TopFloor | 1 | 0x08520150 | 0x085100FC | 4 | 0 |
| top_floor_door_3 | TopFloor | 1 | 0x08520730 | 0x08520AE8 | 4 | 1 |
| clock_tower_door_2 | ClockTower | 1 | 0x08518AB8 | 0x08519880 | 2 | 0 |
| chapel_door_2 | Chapel | 1 | 0x0851191C | 0x08512264 | 0 | 0 |
| forbidden_door_1 | Forbidden | 1 | 0x085214F0 | 0x0851333C | 4 | 1 |
| reservoir_door_1 | Reservoir | 1 | 0x0851A564 | 0x0850F1C4 | 3 | 0 |
| reservoir_door_3 | Reservoir | 1 | 0x0851B80C | 0x08521870 | 4 | 0 |
| reservoir_door_4 | Reservoir | 1 | 0x0851AC04 | 0x0851AE64 | 3 | 0 |
| arena_door_1 | Arena | 1 | 0x0851F0A0 | 0x0851C03C | 4 | 0 |

(The Chaotic Realm door and the FloatingGardens→Chaotic door are not in the table, so the final area is never moved.)

Algorithm (all picks are `nextInt(size)` on Scala List order = table order filtered):
1. **Tree phase.** `open` = doors of `inner_corridor`; `rest` = all other doors; `depth(inner_corridor)=0`. While `rest` is non-empty: pick `c` from `rest` with kind ≠ 1; candidates = `open` doors with side ≠ `c.side`; AreaRandom: pick one; **Lite**: smallest `f ≥ 1` such that some candidate has `|tier − c.tier| ≤ f`, pick among those. Record the pair, set `areaReq[c.area] := [[ l.area, l_out, c_in, c_out, l_in ]]` (named requirements; `X_in`/`X_out` = `<key>_in/_out` from defs-b), `depth[c.area] = depth[l.area]+1`, remove `l` from `open`, move the other doors of `c.area` from `rest` to `open`.
2. **Loop phase.** While `open` is non-empty: AreaRandom: pick `c` at random; **Lite**: `c` = minimum tier. Candidates = remaining `open` doors of the other side; AreaRandom: random; Lite: grow `h` from 1 until `Zn` holds (the candidates with `tier − c.tier ≤ h` are all of them or more than one), pick among those. If the two areas have different depths and the deeper door's kind ≠ 1, the deeper area gets an additional alternative `[shallowArea, shallow_out, deep_in, deep_out, shallow_in]`. Same-door-area pairs are allowed (harness seed 7 Lite: `reservoir_door_2 <=> reservoir_door_1`).
3. Pairs between different areas at equal depth: each side (kind ≠ 1) gets, for every existing alternative of the other area, that alternative ++ `[other_out, this_in, this_out, other_in]` (`nt`, pretty 626-658).
4. **ROM write** for every pair (x, y) (log `"x <=> y"`): `DoorInfo(y)` = fields of y's *partner* record; x's record gets u32 `+0`, u16 `+6`, `+8`, `+10`, `+12` from it, and vice versa (`Ms` setters `Os/Hs/Gs/Ys/Js`, pretty 9309-9351). Bytes `+4/+5` (the door's own screen position) are kept.
5. **Logic integration**: `c := c ++ ar_* overrides ++ areaReq` (Section 3.5) and the graph copy gets `Door_i ↔ Door_j` paths for the pairs instead of the vanilla `OG` list (the graph doors are numbered like the DSL keys).
6. Flag `map_a` is set for v2 logic, which enables the area-rando-only edges in the graphml (`f:map_v` edges are disabled).

Harness evidence (seed 7, `area=AreaRandomLite`): 17 pair lines starting `inner_corridor_door_3 <=> clock_tower_door_3`, then `With rush: 118 / Without rush: 72` (so Rush stays in the pool).

### 7.2 Door rando: `area=DoorRandom` (`DoorRandomizer$.jp`, pretty 1705-1766). VERIFIED code; not testable on synthetic data (0 pairs found)

Constants: start room `uD` = 0x0850EF9C; `vD` = {0x0850EF9C, 0x0850F15C, 0x0850F0B4, 0x0850F294, 0x08510504}; `sD` = {0x0851FD70, 0x0851FB98, 0x085209B8, 0x08517790}.
1. BFS over rooms from `uD` following door destinations (u32 `+0` of each door record); doors whose destination room is in `sD` are ignored (and those rooms are not entered).
2. Each room's doors are classified by `pt` (pretty 1175-1191): door byte `+4` (screen x) = −1 → left edge (−1); = room width in screens (max over the room's 3 layers, `Gu` rounding at 224 px) → right edge (+1); otherwise 0 (vertical doors, **never randomized**). Lists sorted by byte `+5` (screen y).
3. For every room (ascending address) and each of its left doors: find the matching right door in the destination room (the k-th right door there that leads back to this room) → a transition pair (left record, right record).
4. Pairs whose both destination rooms are in `vD` are dropped. Log `"Number of door pairs: N"`.
5. Shuffle indices 0..N-1 (Fisher-Yates); for `a` in 0..N-1 swap the record contents (`Dt`: all 5 fields) of pair `a` with pair `idx[a]`: left↔left and right↔right. Every transition stays two-way consistent, but rooms are reconnected arbitrarily ("asymmetric", no logic).
6. Logic: the vanilla graph and the vanilla `c` are used; `map_v` stays set (door rando is "no logic", logic-help text).

*Gap G1:* now exercised on the synthetic world (102 synthetic left/right edge pairs reachable from `uD`). Fuse logged `Number of door pairs: 60` and swapped exactly door-record bytes `+0..+3` and `+6..+13`: the 5 `Dt` fields, with screen x/y `+4/+5` untouched. The steps above are thus VERIFIED by execution; the real pair count needs the ROM.

### 7.3 Boss shuffle: `boss=Dead-endShuffle` (`BossShuffle$`, pretty 8525-8539 + inline 2079-2159). VERIFIED code, INFERRED room semantics

7 `BossRoomConfig(zw, xw, yw, Ts, Rs, Us, Ws, Ss?, Vs?, Qs)` (addresses):

| Config | Area (from address range and the flag list) | Outer door records `Ts`, `Ws` | Inner door records `Rs`, `Us` | Entity refs `Ss`, `Vs` (+10 param) | Entity `Qs` (param source) | Shuffled |
|---|---|---|---|---|---|---|
| RG | InnerCorridor | 0x0850F4E4, 0x0851044C | 0x0850F56C, 0x0850F57C | 0x08510E40, 0x0851156C | 0x08510E7C | no |
| UG | Study | 0x08512ECC, 0x08513544 | 0x0851348C, 0x0851349C | –, 0x08513DE0 | 0x08513D8C | yes |
| TG | DanceHall | 0x085145E0, 0x085148D8 | 0x08514B28, 0x08514B38 | –, 0x0851574C | 0x08515818 | yes |
| VG | InnerQuarters | 0x08515EE0, 0x085163B0 | 0x085161E0, 0x085161F0 | 0x08516B0C, 0x08516F20 | 0x08516DAC | yes |
| SG | ClockTower | 0x08518E28, 0x08518F48 | 0x08518818, 0x08518828 | –, 0x08519FFC | 0x08519B88 | yes |
| WG | Cemetary | 0x0851BF0C, 0x0851C92C | 0x0851BFB4, 0x0851BFC4 | 0x0851DE5C, – | 0x0851DE80 | yes |
| QG | Arena | 0x0851E480, 0x0851E7D8 | 0x0851E508, 0x0851E518 | –, 0x0851F3C4 | 0x0851F1F0 | yes |

(The first three fields `zw/xw/yw` = e.g. RG 0x0850F58C, 0x0850F4F4, 0x0851048C are not used by the shuffle.)

Algorithm: Fisher-Yates over the 6 shuffled configs (`u = s + nextInt(6-s)` for s = 0..4, 5 draws); for each swap (logged `"s u"` after `"Shuffling bosses"`): swap the outer door records `Ts`/`Ws` of positions s and u, swap the inner door records of the rooms currently referenced, write the swapped `Qs` entity `+10` value into the `Ss`/`Vs` entities' `+10`, and swap the boss-flag assignment. The boss-flag table afterwards (`N`) maps area → flag: InnerCorridor 0x800, Chapel 0x400 (fixed) and Study 0x8000, DanceHall 0x1000, InnerQuarters 0x10, ClockTower 0x2, Cemetary 0x20, Arena 0x40 permuted together with the rooms; it feeds the Grahm AllBosses/SoulBossObjectives patches and BossLevels. Logic side effect: `malphas` added to `item_23` (and `item_51` with area rando), Section 3.5.

---

## 8. Enemies

### 8.1 Enemy rando: `enemy=` (`EnemyRandomizer$.Fk` pretty 1778-1790, per-room `bt` pretty 1209-1284, area filter `yt` pretty 1285-1300). VERIFIED (ranges at runtime)

| `enemy=` | minus | plus |
|---|---|---|
| Vanilla | — (stage skipped; `Yq()` throws "Vanilla enemys is not rando") | — |
| RandomPM10 | 10 | 10 |
| RandomPM20 | 20 | 20 |
| RandomP20M5 | 5 | 20 |
| RandomP30M10 | 10 | 30 |
| RandomNoLimit | 150 | 150 |
| RandomPMaxM5 | 5 | 150 |

1. Rooms are visited breadth-first from rooms 0x0850EF9C and 0x0852320C (room door lists, Section 19).
2. `enemypartial`: HalfAreas → first draw `next(1)` for each of the 14 areas in enum order; an area is randomized iff its bit is 1. A room's area is looked up from its map position (room u16 `+34`: x = low 7 bits, y = bits 7-13) in the u16 table at **0x08116650** (`(area<<6)|sub`, index `x + y*64`); Reservoir cells with sub ∈ {13,16,22,34,35,36,41,51,52,53,54,55} count as Cemetary. HalfRooms → one `next(1)` per visited room with an entity list. Normal → all rooms.
3. Per room: collect enemy entities (entity kind byte `+5` = 1) whose id (byte `+6`) is not in **yD = {3, 33, 40, 54, 60, 69, 81, 106-112}**.
4. For each distinct id `n` (ascending): if `n ∈ {1,14,20,44,57}` candidates = {14, 20, 57, n}; else ids in `[n−minus, n+plus] ∩ [0,106)` minus {1,14,20,44,57}, minus 40, minus 11 (unless n=11), minus {8, 65} if the room has more than 2 distinct enemy ids or more than 2 copies of `n` (changelog Update 41 "restrictions for stackables"). One `nextInt(|candidates|)` per distinct id (the candidate list may contain `n` itself).
5. Rewrite every collected entity (`"changed <old> to <new>"`), byte `+6` := new id, and the parameters u16 `+8`/`+10`: 1 → 2/1; 11 → `nextInt(2)`/0; 14 → 3/60; 20 → 2/1; 26 → 0/0; 44 → 0/2; 57 → 3/`2+nextInt(2)`; 61 → 5/1; 68 → 1/`nextInt(2)`; 96 → 1/one shared `nextInt(3)` per room; 97 → 88/88; others 0/0; then for new id ∈ {8, 65}: `+8` := `1+nextInt(5)`.
6. Followed by the built-in relink objects `engine_pickup_reserve` (`PickupReserveSlots$`) and `enemy_mintaur_fake_out` (`MinotaurFakeOut$`).

The `en_r` flag (Section 4.5) is the only logic interaction (v2 edges marked `f:en_v` assume vanilla enemies).

### 8.2 Enemy stat rando: `enemystat=Random` / `RandomElementOnly` (`EnemyStatRando$.Fk`, pretty 11720-12023). VERIFIED

Enemy record = 36 bytes at **0x080E9644 + id*36**, 113 enemies (Section 19). For each id 0..112:
1. Mods `D` (weighted): HpPlus 8, HpMinus 8, AtkPlus 4, AtkMinus 4, DefPlus 4 and DefMinus 4 (only if defence byte `+20` ≠ 0), and for each element Slash/Flame/Water/Thunder/Dark/Holy/Poison/Curse/Stone (masks 0x1..0x100): Weak(e) weight 1 if not already weak, Resist(e) weight 1 if not already resistant. `RandomElementOnly` keeps only the Weak/Resist entries.
2. Three rounds: if `D` non-empty and `nextInt(4) < 3` (75%), or forced: weighted pick (`wo`), remove the conflicting mods (Hp+/−, Atk+/−, Def+/− pairs; Weak(e)/Resist(e) of the same element), update bitmasks. Forced = round 3, no "harder" mod (HpPlus, AtkPlus, DefPlus, Resist) chosen yet, and id ∈ **EH = {33, 54, 60, 69, 106-112}** (INFERRED: bosses) → pick only among harder mods.
3. Apply: HP u16 `+12` × (140..200)% cap 9999 / × (50..80)% min 1; ATK byte `+19` × (140..200)% cap 255 / (50..80)% min 1; DEF byte `+20` × (140..200)% cap 255 / (50..80)% min 0 (each factor = `140+nextInt(61)` or `50+nextInt(31)`); weakness u16 `+26` and resistance u16 `+28` = original bits outside 0x1FF ∪ new bits.
4. Name text: string pointer `0x08506B38 + (605+id)*4`; new string = `[1,0]` + the original name reduced to `A`-`Z` plus the characters accepted by `wy` (INFERRED `Character.isLowerCase`) that are not `aeiou` (pretty 14779), i.e. spaces, punctuation and lower-case vowels are dropped + `" "` + `+Hp/-Hp,+At/-At,+Df/-Df`, `W-<glyphs>`, `R-<glyphs>` (custom font glyphs 0-8, `FontCustom$`) + `[6,10,0,0]`, written at the allocator starting **0x08704000**, pointer replaced. (`FontCustom$.cc` and `EnemyNamePopup$` run in the same stage.)
5. **Chaos (id 112)**: `def := min(255, def+80)`, `L = def/10`, stored defence `def − 4L`, and a Thumb patch at **0x080A4C18** (`mov r0,#L; mul r0,r1; nop`) — INFERRED: defence = base + L × eyes alive (changelog Update 60: "decreases proportional ... capped the amount of defense boost").

### 8.3 Soul drops

| Option | Code | Algorithm | Status |
|---|---|---|---|
| `souldrop=Random` (default) | inline pretty 4935-4948, constants `EnemyDrops$` 8596-8601 | For `a` in 0..108: `b = a + nextInt(110−a)`; while `a ∈ {81, 101}` and the soul at `b` is (0, 0x35) or (0, 0x37) (Killer Mantle, Chronomage) re-draw; swap soul bytes `+23` (soul type − 5) and `+24` (soul index) of enemies `a` and `b`. Enemies 110-112 keep their souls. | VERIFIED |
| `souldrop=Vanilla` | — | skipped | VERIFIED |
| always (Dracula souls) | `oa` pretty 8603-8619 | For each Dracula soul, the enemy that drops it (randomized ROM): rarity byte `+18` = g; `r = (32+8g)/7`, `n = (145899 − 2r² + 1209r)/10000`, `e = (7n − 32)/8`; if `0 < e < g` set `+18 = e` (`"Monster soul rarity: g -> e 1/r -> 1/n"`), changelog Update 11. | VERIFIED code |
| `souldroprate=Always` | `EnemySoulDropAlways$` pretty 11710 | Thumb `nop` (0x46C0) at **0x080684F0** (INFERRED: removes the drop-chance branch). | VERIFIED write |
| `soulGuaren=true` | `EnemyGuarenteeSoul$.jp` pretty 11624-11674 | BFS rooms; record (room, entity byte `+4`) for every enemy entity with id < 110 that is not a spawner (`sa`: not id 6 or 39 with `+8` ≠ 0). For each id 0..109 not in {1,3,8,14,20,44,57,65} with candidates: sort, `nextInt` → table at **0x08702C00** + id*8 (u32 room, u32 instance); then patch code after the table, hooked at **0x080684EC**. | VERIFIED code; INFERRED runtime semantics |

### 8.4 Item drops

| Option | Code | Algorithm | Status |
|---|---|---|---|
| always | inline pretty 5023-5086 | Slots = every enemy with drop u16 `+8` ≠ 0 (weight `id+1`) and `+10` ≠ 0 (weight `2(id+1)`). Pool = `ClassifyTreasurePool.at(rng, #slots, withMoney=false)` (best first). Each item takes a slot by weighted `nextInt` (later enemies get better items), slot removed; encoded drop = `idx+1` (+32 for weapons, +91 for armor), i.e. consumables 1-32, weapons 33-91, armor 92-136. Log `"Enemy index: N set to item %03x"`. | VERIFIED |
| `itemdroprate=Boosted` | `la` pretty 8639-8647 | One Thumb instruction `lsr r1, r4, #4` at **0x0806859C** (INFERRED: larger drop chance; changelog 65/67). | VERIFIED write |
| `dropOnce=true` | `DropOnceOnly$` pretty 11593-11622 | Code at **0x0870B000**, hooks at 0x080685C4 / 0x080685D4 (returns to 0x080685CC / 0x08068678). INFERRED: per-slot "already dropped" bits. | VERIFIED writes |
| always | pretty 5017-5019 | Blocking Mail (0x417) price := 57300 (armor record `+4`) or log `"Unable to find blocking mail ??"`. | VERIFIED |

---

## 9. Weapon stat rando: `weaponstat=Random` / `RandomExcludeStarter` (inline pretty 5158-5219, constants `WeaponStatRando$` pretty 9143-9149, `IconUtil$` 9182-9276, with the helpers 20260913 split out of the stage code). VERIFIED (objects resolved at runtime)

Weapon record = 28 bytes at **0x08505D3C + idx*28**, idx 0..58 (`Ou().lV = 59`). For every idx except the starting weapon when `RandomExcludeStarter` (`fs`, pretty 9137: compares with the weapon chosen by Starting Weapon, default Knife 0x300), in ascending order:

| Roll | Draws | Effect |
|---|---|---|
| Attack | `nextInt(100)` always | r < 24 → AtkPlus: ATK byte `+10` := min(255, atk + 15 + `nextInt(11)`); 24-29 → AtkPlusPlus: + 25 + `nextInt(11)`; 30-53 → AtkMinus: max(1, atk − 15 − `nextInt(11)`); 54-59 → AtkMinusMinus: − 25 − `nextInt(11)`; ≥ 60 → none. Text suffix `+`, `++`, `-`, `--`. |
| Element | `nextInt(100)` always (non-short-circuit `&`), then `nextInt(Σw)` if taken | If `r < 40` and some element is not already set: weighted pick Flame/Water/Thunder/Dark/Holy (3 each), Poison/Curse/Stone (1 each); attribute u16 `+16` := (`+16` & ~0x1FE) \| mask (masks 0x2..0x100). The icon is recoloured with the element's colour index (Flame 13, Water 9, Thunder 7, Dark 1, Holy 15, Poison 2, Curse 12, Stone 4) except for weapon 56, and the element glyph is appended to the text. |
| Heavy/light | `nextInt(100)` only if weapon byte `+8` ≠ 5 | If `r < 15`: if `+16 & 0x2000` = 0 → HeavyWeapon (set 0x2000, text prefix `H `, icon marks), else LightWeapon (clear 0x2000, prefix `L `). The only exclusion in code is byte `+8` = 5; changelog Update 96 ("Blacklisted valmenway from being changed to a heavy weapon") is therefore INFERRED to be implemented by Valmanway (0x33A) having `+8` = 5. Changelog 86: chance raised to 15%. |
| Guns | — | idx 55 (Handgun) stores its three results, idx 56 (Silver Gun) reuses them (no draws for 56). |

If anything changed: the 16×16 icon (4bpp, two 64-byte halves at `iconAddr` and `iconAddr+512`; `iconAddr` from the pointer table **0x084F1060** indexed by icon byte `+2`, 64 icons per sheet; the icon byte counts from 1: `gs` uses tile number byte − 1, VERIFIED 2026-10-21 (seed 31337: Fuse's marks for Milican's Sword, icon 0x49, and Great Sword, 0x55, sit on tiles 0x48 / 0x54; DiamondSoul's weapon-per-kill restore uses the same rule)) is decoded, edited and re-encoded; the name/description string (pointer table 0x08506B38, string index 123+idx, INFERRED: the weapon name) is rebuilt as `[1,0]` + prefix + original text (up to the `06 0A` terminator, max 30 bytes) + element glyph + attack suffix + `[6,10,0,0]`, written at a cursor starting at **0x0870E000**, and the pointer replaced (pretty 5217). The icon itself is written back **in place** at its original two addresses (pretty 5216); note that fuse-patches.md section 3 describes the 0x0870E000 slot as "new icon graphics / palettes", which this code reading does not support.


**Gap G2 resolution (QoL composition, docs/re/combo-order.md section 5):** the old name is copied from the **working ROM** (pretty 5194-5201). So if the CopperSoul QoL ran first with auto-equip and equipment bans, its in-place `[X]` renames (already shortened to the slot size) end up in the rebuilt strings, e.g. `[X]ClaimhSolas-`, and every later string in the `0x0870E000` block and its string-table pointer shifts. If the QoL runs after Fuse, it renames the old strings, which are no longer referenced, and the rebuilt names show no `[X]`. The RNG draws happen before the copy, so the rolls are identical in both orders. VERIFIED (`tools/re/combo-oracle.js`, synthetic ROMs with the weapon-name pointers set by `[DEBUG-SYNTH] strptr`).
---

## 10. Shops

All shop code runs on the shop item table **0x085269FC** (130 entries × 4 bytes; the item code is read as a **big-endian** u16 at the start of each entry, `Bs` pretty 9162) and on item records whose u32 `+4` is the price (`rb.Dr`/`ab`, pretty 17114, 17879).

| Option | Code | Algorithm | Status |
|---|---|---|---|
| `startshop=Unlocked/Unlocked30k/Unlocked3k` | `CharInitHook$.gp` pretty 11472-11506 | Hook at 0x080145E4 → code at 0x08700C00 run at new-game init: stores 0x4001 to the flag word at RAM 0x02000340 (INFERRED: intro-cutscene-seen / Hammer available), grants the starting bullet soul bit at 0x0201331C and selects it at 0x02013269 (needed because the intro is skipped), and for 30k/3k writes the gold amount (`xQ()` = 30000; 3000 INFERRED for Unlocked3k) to 0x02013290. Returns to 0x080145EC. The same hook also applies startacc/backdash/startyellow (Section 11). | VERIFIED code; RAM meanings INFERRED |
| `shopprice=RandHV100k / RandHV10k / RandHV2h2k / AllZero` | `ShopPriceRando$.Fk` pretty 12861-12870 | For entry 0..129: if the item is a consumable/weapon/armor, price := `min + nextInt(max−min+1)`; (min,max) = (0,100000), (0,10000), (200,2000), (0,0) (runtime `qu()`/`fS()`; note min is 0, not 1 as the help text says; AllZero still draws `nextInt(1)`). Runs after the Blocking Mail price fix. | VERIFIED |
| always | `ShopRando$.Fk` pretty 12873-13298 | (1) Re-structures Hammer's shop: 26 bytes written at 0x080673D6, pointers at 0x08067480 and 0x080674EC := 0x08526C68, and that table := [0x08526C04, 0x08526C10, 0x08526C29, 0x08526C42] (4 stock lists). (2) Candidate items = the 130 entries minus weapons with price 0. (3) Stock: loop A n=1..10 → lists 1-4; loop B n=1..13 → lists 2 and 4; loop C n=1..13 → lists 3 and 4. Each slot takes a random remaining shop item (`nextInt`) unless it is a soul slot (below), then a random remaining soul id. (4) Each list is sorted by value and written as `count, ids..., 0` (`ns`). So list 1 = 10 items (starting stock), lists 2 and 3 = start + one 13-item upgrade each, list 4 = all 36 (INFERRED: the two upgrades are independent unlocks; changelog Update 1 "upgrades separated"). | VERIFIED |
| `shopSouls=` | `ShopSouls$`/`is` pretty 8995-9109 | Soul slots: Vanilla none; 2PerGroup = slots 1-2 of each loop (6 souls); Half = slots 1-5 of A and 1-6 of B and C (17 used, 22 generated); OnlySouls = every slot (36). Soul ids are 160+k. `is(count)`: draw `count` souls without replacement from 0x501-0x537 ∪ 0x604-0x618 ∪ 0x703-0x723 (the ranges skip 601-603 and 701-702; Rush souls and the seed's Dracula souls can appear), sort, and write at **0x08700000**: per soul 8 bytes `u16 base[type]+idx−1` (base = 136/192/216/251 for red/blue/yellow/grey; INFERRED text/icon id), `u8 23`, `u8 [10,11,12,9][type]`, `u32 price`; then `count` u16 `(type−5)<<8 \| (idx−1)`; then pointers to the red/blue/yellow soul inventories (RAM 0x0201331C, 0x02013354, 0x0201336E); then nine Thumb hooks in the shop/menu code (at 0x08066BB0, 0x08066C84, 0x08066D60, 0x08066D88, 0x08066DE8, 0x08048888, 0x08066E00, 0x080671A8, 0x08067120) that treat ids ≥ 160 as souls (assembler labels "SoulBuy", "SoulTable", "SoulIndex", "SoulInventory", "LostAddr"). | VERIFIED code; INFERRED field meanings |
| `soulPrice=15k/5k/1.5k/500` | `ShopSoulPrice*.Dr()` | 15000 / 5000 / 1500 / 500 (runtime), used as the u32 price above. | VERIFIED |

---

## 11. Starting equipment and start-state options

| Option | Code | Algorithm | Status |
|---|---|---|---|
| `startweap=` | inline pretty 5095-5106, tiers `StartingEquiptment$` pretty 9120-9128 | Pick `nextInt(\|tier\|)` from the tier list; write the weapon index byte at **0x08014576** and u32 `0x132B4 + idx` at **0x08014610** (INFERRED: the low half of the RAM inventory address 0x020132B4+idx). Default (Vanilla) = Knife 0x300 (returned for the ExcludeStarter test). | VERIFIED |
| `startarm=` | same | Same with byte at **0x0801457E** and u32 `0x132EF + idx` at **0x08014614** (RAM armor inventory 0x020132EF+idx, INFERRED; the same base is used by CharInitHook for accessories). | VERIFIED |
| tiers (List order = draw order) | runtime dump | RandLowMid: 301 Baselard, 302 Combat Knife, 305 Whip Sword, 306 Gladius, 309 Hrunting, 312 Broadsword, 313 Scimitar, 314 Claymore, 31e Onikiri, 322 Hammer, 329 Estoc, 32a Cutall, 32b Spear, 32c Trident, 32d Lance, 332 Cestus, 333 Kaiser Knuckle. RandMid: 307 Gram, 308 Milican's Sword, 30a Mystletain, 30e Burtgang, 316 Joyeuse, 31d Osafune, 31f Kunitsuna, 323 Warhammer, 326 Battle Axe, 32e Partizan, 32f Gabolg, 335 Whip Knuckle, 338 Silver Gun. RandHighTop: 30b Rahab's Sword, 30c Durandal, 30d Laevatain, 30f Kaladbolg, 310 Vjaya, 311 Balmung, 316 Joyeuse, 317 Dainslef, 318 Ascalon, 319 Claimh Solais, 31a Final Sword, 320 Yasutsuna, 321 Muramasa, 324 Excalibur, 325 Tallhammer, 327 Death's Sickle, 330 Gungner, 331 Ronginus Spear, 335 Whip Knuckle, 336 Poison Fist, 339 Positron Rifle. RandTop: 30d Laevatain, 30f Kaladbolg, 311 Balmung, 318 Ascalon, 319 Claimh Solais, 31a Final Sword, 321 Muramasa, 324 Excalibur, 327 Death's Sickle, 331 Ronginus Spear, 339 Positron Rifle. RandAny: all 59 weapons. Armor RandLow: 401 Cloth Tunic, 402 Gym Clothes, 403 War Fatigues, 409 Leather Plate, 40a Copper Plate, 411 Silk Robe. RandMid: 404 Ninja Suit, 405 Soldier Uniform, 40b Iron Plate, 40c Steel Plate, 410 Samurai Armor, 418 Army Jacket. RandHigh: 407 Olrox's Suit, 40d Silver Plate, 40e Gold Plate, 412 Elfin Robe, 415 Armor of Fire, 416 Armor of Water. RandTop: 408 Dracula's Tunic, 40f Eversing, 413 Death's Robe, 414 Demon's Mail, 417 Blocking Mail. RandAny: armor 0x400-0x418. | VERIFIED |
| `startacc=` | `CharInitHook$` | SoulEater 0x428, ChaosRing 0x42C, RuneRing 0x429, RareRing 0x427, GoldRing 0x42B: byte 1 at RAM 0x020132EF + index. No RNG. | VERIFIED code |
| `startyellow=Headhunter` | `CharInitHook$` | Headhunter (0x70E): yellow-soul inventory nibble at RAM 0x0201336E + (idx−1)/2. | VERIFIED code |
| `backdash=true` | `CharInitHook$` + logic | Bytes 1 at RAM 0x02013392 and 0x02013396 (INFERRED: Gravekeeper owned/equipped); the logic removes Backdash from the pool (v2) and treats `bckdsh`/`bd_door` as available. | VERIFIED code |
| always: starting soul | `StartingSoulRandomize$.jp` pretty 9129-9131, 13346-13348 | `nextInt(25)` over the red souls [1 Winged Skeleton, 2 Bat, 4 Merman, 5 Axe Armor, 6 Skull Archer, 8 Blue Crow, 9 Zombie Soldier, 10 Ghost, 11 Siren, 12 Tiny Devil, 15 Student Witch, 16 Arachne, 17 Fleaman, 18 Evil Butcher, 19 Waiter Skeleton, 20 Altair, 21 Mudman, 23 Werewolf, 24 Harpy, 25 Une, 26 Needles, 27 Man-Eater, 28 Ukoback, 29 Fish Head, 51 Killer Doll]; byte idx−1 at **0x0805D006**, byte idx at **0x0805D014**; log `"Set starting soul: <name>"`. | VERIFIED |

---

## 12. Level experience: `levelexp=` (`LevelExperiance$.gp`, pretty 12260-12357). VERIFIED writes, INFERRED semantics

| Value | Patch |
|---|---|
| Vanilla | stage skipped |
| Hard | bytes 0x80, 0x18 at 0x08033CD0/0x08033CD4, 0x08033D82/0x08033D86, 0x08033E22/0x08033E24 (INFERRED: immediates of the three EXP-curve instructions) |
| Casual | same six bytes := 0x00, 0x01 |
| Lvl1 | byte 0xE0 at 0x08033CDF (INFERRED: turns the level-up branch into an unconditional skip) |
| BossLevels4 / BossLevels6 | OR of the boss flags (BossLevels6: Study 0x8000, DanceHall 0x1000, InnerQuarters 0x10, ClockTower 0x2, Cemetary 0x20, Arena 0x40 (`Lo()`); BossLevels4: additionally InnerCorridor 0x800 and Chapel 0x400 (`No().PG`)); code at **0x0870D000**, hooks at 0x080D7080, 0x08044550, 0x08033CC6, 0x08033D78; the level is computed from the popcount of `bossFlags(RAM 0x0200037E) & mask` — BossLevels4 uses `lsr #1` (one level per two bosses), BossLevels6 one per boss. Matches fusecv's description (fuse-settings.md: BossLevels4 cap level 5, BossLevels6 cap level 7). |

---

## 13. Grahm (Graham) check: `grahm=` (`GrahmCheck$`, objectives pretty 2160-2197, patch pretty 4952-5002). VERIFIED code

Always: the three Dracula soul indices are written as bytes at **0x080D4CF0** (bullet), **0x080D4CF6** (guardian), **0x080D4CFC** (enchanted) (INFERRED: immediates in Graham's soul check).

| Value | Generation-time effect |
|---|---|
| BookSouls | only the bytes above |
| AllBosses | Thumb routine assembled at 0x080D4CEC that builds the mask 0x9C72 (`156<<8 \| 114`; = the OR of all 8 boss flags of Section 7.3) and tests it against the boss-flag halfword (branch target 0x080D4D0E); the literal at 0x080D4D1C := 894 = 0x37E (INFERRED: low half of RAM 0x0200037E); logic flags `g_no_bs`+`g_ab` (books removed from the v2 pool, 8 boss triggers required) |
| NoCheck | bytes 0x0B, 0xE0 at 0x080D4CEC (Thumb `b` over the check); flags `g_no_bs`+`g_no_ab` |
| SoulBossObjectives | `count = 1 + nextInt(2)` boss objectives; each = `nextInt` over [Chapel, Study, DanceHall, InnerQuarters, ClockTower, Cemetary, Arena] minus already chosen (`$a`, pretty 8788); objectives are spread over the three soul slots by `nextInt` over the free slots. The logic graph gets an edge TopFloor `19→26 t:<boss triggers>` (log `"Added trigger: t:boss_..."`). The patch at **0x08708000** checks the remaining soul slots (`ya`) and a boss-flag mask built from the boss-shuffle table (log `"Boss flag mask: 0x%04X"`; `"Warming: boss flag lookup failed"` on a miss), hooked at 0x080D4CEA, pointer `0x08708001` at 0x080D4D1C. |

Book texts (all modes): string pointers at `0x08506B38 + (374+k)*4`, k = 0..2. Text = `[1,0]` + `"Beat <Area> boss"` for an objective slot, otherwise `<name of the enemy that drops the soul in the ORIGINAL ROM> (<name of the enemy that drops ot in the randomized ROM>)` with enemy names from string #605+id + `[6,10,0,0]`; copied **in place** over the existing string (no length check). Then the soul-rarity adjustment of Section 8.3. (Fails on synthetic data: no enemy drops the chosen soul, `TypeError ... 'b'`.)

---

## 14. Require All Souls: `reqallsouls=true` (`RequireAllSouls$.cc`, pretty 12828-12847). VERIFIED writes, INFERRED semantics

Code at **0x08701000**, hook at 0x0804E200 (returns to 0x0804E208 / 0x0804E284); the routine references ROM 0x0852269C and RAM 0x02000369 / 0x02000088. Behaviour per help text and changelog 47/61: the Chaos door stays locked until the Chaos Ring location is collected, and that location only appears once every soul is owned. No RNG, no logic change (the logic does not model "all souls"); since Update 61 the Soul Eater Ring is no longer given automatically (use `startacc=SoulEater`, as preset AreaRequireAllSouls does).

---

## 15. Palette rando: `palette=` (`PaletteRando$.Fk`, pretty 12661-12717, curve `Ha` pretty 8859-8862). VERIFIED

1. BFS over rooms from 0x0850EF9C / 0x0852320C; each room's u32 `+16` points to a list of 8-byte entries ending with a zero u32; every non-zero first word is a palette-block pointer, collected in a Scala `Set` (iteration order = Scala hash order of the pointer values).
2. Per palette block `p` (u16 `+2` = number of 16-colour palettes, colours at `p+4+32e`): 7 draws in this order: `t = nextInt(360)/60` (hue shift, in hue sextants), `r = nextInt(360)/60`, `s = nextInt(257)/64 − 2`, `u = 2*nextInt(2) − 1`, `c = nextInt(256)/255`, `l = nextInt(129)/256 + 0.75`, `f = nextInt(256)/256`. All 7 are drawn in every mode.
3. Per colour (BGR555 → HSL): hue `h += t` (mod 6). Mode1: nothing else. Mode1.5/Mode2/Harsh: hue additionally bent by the curve `Ha(x) = 0.5(2x−1)^3 + (s·x)^2·u + (−s²u)·x + 0.5` evaluated at `h/6` and `(h+r)/6`. Saturation: Mode2: `(sat − c)·l + c`; Harsh: same plus `f` with wrap-around (`while ≥1: −1`); Mode1/Mode1.5 keep the original saturation. Clamp, convert back, write u16.

Mode semantics match the logic-help text (Mode 1 fixed shift; 1.5 curve; 2 also saturation; Harsh imitates the old Mode 2). Runs after enemy stats (changelog Update 70).

---

## 16. Music pitch rando: `music=` (`MusicPitchRando$.Fk`, pretty 12560-12640; `gbautils.mp2k.*`). VERIFIED structure

| Value | Range (semitones) | Clamp to the track's note range (widened by 6 each side when it spans less than an octave) | Scale option |
|---|---|---|---|
| RandomSafe | ±9 | yes | NormalScaleOption |
| RandomMedium | ±9 | yes | ExpandedScaleOption |
| RandomExpanded | ±12 | yes | FullSetScaleOption |
| RandomHV | ±18 | no | RandoBuiltFullScaleOption |

Songs 1-28, 31-33, 35 (`La`, pretty 8848-8853). Song header pointer = u32 at `0x0827CD38 + song*8`; byte 0 = track count; track pointers follow at `+8+4i`. Each track is parsed with the MP2K reader (gives up after 4096 bytes, `"Stopping section %08X due to limit hit"`); a random scale is chosen (`nextInt(12)` root, scale table per option), and every NoteOn / auto-note event gets a random pitch from the allowed scale notes within the range (`nextInt` per note); NoteOff events reuse the mapping of the matching note. Exact scale tables were not documented here (in `gbautils.mp2k.ScaleLogic$`).


**Gap G2 resolution (QoL composition, docs/re/combo-order.md section 6):** the song-table entries are read from the working ROM. The CopperSoul QoL "Mute BGM" repoints entries 1..36 to the null song `0x0827DCB0`, which covers all 32 songs parsed here. VERIFIED: with the QoL applied first, MusicPitchRando reads the 32 QoL-written pointers and the null-song header. The QoL "Play as Shanoa" entries (221, 222, 400-430) are outside this list. VERIFIED by constants.
---

## 17. Big toss, Chaos variants, Chaos eyes, Kicker (patch-only options)

| Option | Code | Writes | Status |
|---|---|---|---|
| `bigtoss=Enabled` / `RandomMpBased` | `BaloreKnockback$.gp` pretty 11261-11327 | Code from **0x08702800** (RandomMpBased first emits a small helper), hooks at 0x08021800, 0x08021248, 0x08021266 (returns 0x08021808, 0x08021256); the common routine references RAM 0x02000088, 0x0201320C, 0x020131E0 and ROM 0x0851BD0C; RandomMpBased additionally loads RAM 0x0201327C and calls the Thumb routines 0x080DA988 and 0x08000A90 (INFERRED: scales the knockback by current/maximum MP). No RNG at generation time. | VERIFIED writes |
| `chaos=Double` | `DoubleChaos$.cc` pretty 11575-11591 | For the two Chaos-room entity-list pointers at 0x08522AD0 and 0x08522BF0: copy the list to **0x08651200**+, set byte `+7`=1 on the Chaos entity (enemy 112) and append a second copy of it with byte `+4` = last instance + 1, then a terminator; re-point. | VERIFIED |
| `chaos=Spiral` | `SpiralChaos$.cc` pretty 13315-13318 | u32 0x00000AAB at 0x080A45A4, u32 0xFFFFF556 at 0x080A45B4, byte 0xB0 at 0x080A4662, byte 0x08 at 0x080A460C (INFERRED: Chaos movement constants; formerly `aos_chaos2sp.ips`). | VERIFIED writes |
| `eyes=RespawnClassic` / `RespawnFastWeak` | `ChaosEyeRespawn$.gp` pretty 11423-11455 | Parameters (Classic / Fast): 1000/100, 2047/511, 1200/600 (INFERRED: timers and HP); code at **0x0870A400**, hooks at 0x080A4F2E and 0x080A4F82. | VERIFIED writes |
| always | `ChaosRingSpawnFix$` | Thumb nop at 0x0800F48C | VERIFIED write |
| `kicker=true` | `KickerPatch$.cc` pretty 12253 | byte 0xE0 at 0x08017DB9 (INFERRED: branch made unconditional, so Kicker works without Malphas); logic ignores it. | VERIFIED write |

---

## 18. RNG consumption order (VERIFIED by code reading of `ne`, pretty 1931-5309)

One `java.util.Random` stream; a re-implementation must reproduce this order exactly (and draw nothing for disabled options, as Fuse does) to be seed-compatible. Conditional items are skipped entirely when their option is off.

| # | Stage | Draws |
|---|---|---|
| 1 | `obfPickups=true` | `next(32)` (pretty 1947) |
| 2 | Dracula souls | `nextInt(55)`, `nextInt(21)`, `nextInt(33)` |
| 3 | `area=AreaRandom/Lite` | tree phase: per area `nextInt(\|entry doors\|)`, `nextInt(\|open doors\|)`; loop phase: `nextInt` for the first door (AreaRandom only) and for its partner |
| 4 | `boss=Dead-endShuffle` | 5 × `nextInt(6−s)` |
| 5 | `grahm=SoulBossObjectives` | `nextInt(2)`; per objective `nextInt(\|areas left\|)`; then per objective `nextInt(\|free slots\|)` |
| 6 | `enemy≠Vanilla` | HalfAreas: 14 × `next(1)`; then per BFS room (with entities): HalfRooms `next(1)`; per distinct enemy id `nextInt`; per entity the parameter draws of Section 8.1 |
| 7 | `soulGuaren=true` | one `nextInt` per enemy id 0..109 that has candidates and is not excluded |
| 8 | `area=DoorRandom` | N × `nextInt(N−r)` (Fisher-Yates over the N pairs, last draw `nextInt(1)`) |
| 9 | always | `$o()` = `nextInt(6)` for the unused `cn` table (pretty 2207) |
| 10 | router | Section 5 (each router draws its own Rush with `nextInt(6)`; v2 draws it when converting the result) |
| 11 | `itempool≠NoSouls` | 4 × (`nextInt(\|red\|)`, `nextInt(Σw blue)`, `nextInt(\|yellow\|)`), then 12 × `nextInt(\|free\|)` |
| 12 | treasure pool | ClassifyTreasurePool (shuffles, 20%/21%/10%/5% rolls, 4 insertions, removals, duplications) or AllSouls (`n−1` shuffle draws) |
| 13 | weighted placement | one `nextInt(Σweights)` per pool item |
| 14 | `souldrop=Random` | 109 × `nextInt(110−a)` (+ re-draws for enemies 81/101) |
| 15 | always | starting soul `nextInt(25)` |
| 16 | `shopprice≠Vanilla` | one `nextInt(range+1)` per priced shop entry (up to 130) |
| 17 | always (shop) | `shopSouls≠Vanilla`: `count` × `nextInt` (soul table); then 36 × `nextInt` (stock) |
| 18 | always (enemy item drops) | ClassifyTreasurePool(#slots, no money) + one weighted `nextInt` per slot |
| 19 | always | anti-manip `next(32)` |
| 20 | `startweap≠Vanilla`, then `startarm≠Vanilla` | one `nextInt` each |
| 21 | `obfPickups=true` | `PickupsEncode$`: `next(32)` + random table (see fuse-pipeline.md) |
| 22 | `enemystat≠Vanilla` | per enemy 0..112: up to 3 × (`nextInt(4)`, `nextInt(Σw)`), then one factor draw per applied HP/ATK/DEF mod |
| 23 | `weaponstat≠Vanilla` | per weapon (except the excluded starter and Silver Gun): `nextInt(100)` (attack roll), `nextInt(100)` (element roll), `[nextInt(Σw)]` (element), `[nextInt(100)]` (heavy/light, only if byte `+8` ≠ 5), `[nextInt(11)]` (attack amount, drawn last while applying) |
| 23a | `consumstat≠Vanilla` (new in 20260913; stage `Zt#83.0`, pretty 5221-5300) | per consumable whose type byte `+8` is 0, 1 or 3: `nextInt(100)` (amount roll, discarded for type 1), `nextInt(4)` (status chance), and when that is 0 `nextInt(3)` (Poison/Curse/Stone). It runs before palette and music, so with `consumstat=Random` their results move for the same seed |
| 24 | `palette≠Vanilla` | 7 draws per palette block (Scala Set order) |
| 25 | `music≠Vanilla` | per song/track: scale root `nextInt(12)` + one `nextInt` per note |
| — | name-entry checksum | separate `java.util.Random` seeded from the output (fuse-pipeline.md 6) |

*Gap G1 (VERIFIED by execution on the synthetic world, seed 0).* RNG steps were counted per stage by wrapping `Wy` (one LCG step each; `Ly` calls `Wy`). The table order holds. Preset IronSoul, world 1: Dracula souls 3, area rando 34, boss shuffle 5, EnemyRandomizer 124 (= 118 distinct-id picks + 6 parameter draws), `$o()` 1, router 46, decoy souls 24 (12 + 12), item pool 133, weighted placement 88, soul shuffle 109, starting soul 1, ShopRando 36 (stock), enemy item drops 496, anti-manip 1, start equipment 2, EnemyStatRando 773. ChecksumDisplay adds 24 steps on its own generator. Totals were 981 for defaults and 1900 for IronSoul. The fixed-size rows (4, 9, 11 decoys, 14, 15, 17 stock, 19, 20) match their formulas exactly. Of the rows before the router, 6 (enemy rando), 7 (soulGuaren, candidates come from room lists) and 8 (door rando, pair count) depend on ROM content. The Soul presets use row 6, so their placement needs the real ROM (Section 5.8 note, fuse-pipeline.md 11.6.3).

---

## 19. Game data tables located (GBA addresses; layouts VERIFIED from accessor offsets; names of fields INFERRED unless stated)

| Table | Address | Record | Fields used by Fuse | Evidence |
|---|---|---|---|---|
| Item location entities | 118 addresses, Section 4.7 | 12-byte room entity | see "Room entity" | `Xm()` |
| Room entity (object) list | pointer at room `+20`; 12-byte records, terminator x = y = 0x7FFF | 12 | `+0` s16 x, `+2` s16 y, `+4` u8 (instance/ordinal), `+5` u8 kind (1 = enemy, 4 = pickup), `+6` u8 subtype (enemy id / item type), `+7` u8, `+8` u16 param 1 (pickup: flag id; enemy: variant), `+10` u16 param 2 (pickup: item index) | `wu` accessors pretty 9468-9545; `qu.$z = 12`, `aI = 4` |
| Room header | e.g. start rooms 0x0850EF9C, 0x0852320C | ≥ 36 | `+8` u32 → 3 layer descriptors (12 B; `+4` u16 width px, `+6` u16 height px); `+16` u32 → 8-byte list (first word = palette/graphics block pointer, 0-terminated); `+20` u32 → entity list; `+24` u32 → door array; `+28` u16 door count; `+34` u16 map position (x = bits 0-6, y = bits 7-13) | `Lu` pretty 9576-9602, `pt` 1175-1191, `yt` 1285-1300, palette 12661-12675 |
| Door record | room `+24` array, 16 bytes each (also the 34 area-rando records) | 16 | `+0` u32 destination room, `+4` s8 screen x (−1 = left edge), `+5` s8 screen y, `+6` u16, `+8` u16, `+10` u16, `+12` u16 (INFERRED: destination position/camera data) | `Ms` pretty 9301-9351 |
| Map square → area | 0x08116650 | u16 per cell, index `x + 64*y` | `(area<<6) \| subArea` | `yt` pretty 1292 |
| Enemy data | 0x080E9644 | 36 bytes × 113 | `+8` u16 drop 1, `+10` u16 drop 2 (encoded item: 1-32 consumable, 33-91 weapon, 92-136 armor), `+12` u16 HP, `+18` u8 soul rarity, `+19` u8 attack, `+20` u8 defence, `+23` u8 soul type−5, `+24` u8 soul index, `+26` u16 weakness bits, `+28` u16 resistance bits (bit 0 Slash, 1 Flame, 2 Water, 3 Thunder, 4 Dark, 5 Holy, 6 Poison, 7 Curse, 8 Stone, 10 Time Stop, 11 Killer Mantle) | `Qs`/`pu` pretty 9353-9462; element masks at runtime |
| Consumable data | 0x08505B3C | 16 bytes × 32 | `+4` u32 price | `zu`/`Mu` pretty 9550-9566 |
| Weapon data | 0x08505D3C | 28 bytes × 59 | `+2` u8 icon id, `+4` u32 price, `+8` u8 class (5 = excluded from heavy/light flip), `+10` u8 attack, `+16` u16 attribute bits (element mask 0x1FE, 0x2000 heavy) | same + `t$/r$` |
| Armor/accessory data | 0x085063B0 | 20 bytes × 45 | `+4` u32 price | same |
| Item icon sheets | pointer table 0x084F1060 | u32 per 64 icons | icon address = `sheet + 4 + ((i%64)/8)*1024 + (i%8)*64` with i = icon byte − 1 (section 9), 16×16 4bpp in two 64-byte halves 512 bytes apart | `gs` pretty 9186 |
| String pointer table | 0x08506B38 | u32 pointers; strings start `[1,0]`, end `[6,10]` | #123+i weapon text (INFERRED name), #374-376 Grahm book texts, #605+i enemy names | `GrahmCheck$`, `EnemyStatRando$.yT`, `WeaponStatRando$.QH` |
| Shop item table | 0x085269FC | 4 bytes × 130 | big-endian u16 item code | `Bs` pretty 9162 |
| Shop stock lists | 0x08526C04 / 0x08526C10 / 0x08526C29 / 0x08526C42, pointer table 0x08526C68 | `count, ids…, 0` | ids 0-129 = shop table index, 160+ = soul table index | `ns` pretty 8983 |
| Song table (MP2K) | 0x0827CD38 | 8 bytes per song | `+0` u32 song header (byte 0 track count, track pointers at `+8+4i`) | `La` pretty 12567 |
| Starting equipment code | 0x08014576 / 0x08014610 (weapon), 0x0801457E / 0x08014614 (armor) | byte / u32 | index immediate / inventory address literal | pretty 5095-5106 |
| Starting soul code | 0x0805D006 (idx−1), 0x0805D014 (idx) | byte | | pretty 13347 |
| Graham soul check | 0x080D4CEA-0x080D4D1C | code | soul immediates at 0x080D4CF0/F6/FC | pretty 4952-5001 |
| Anti-manip seed | 0x080041A4 | u32 | | fuse-pipeline.md |
| Chaos-room entity list pointers | 0x08522AD0, 0x08522BF0 | u32 | | `DoubleChaos$` |
| Boss room records | Section 7.3 | | | `BossShuffle$` |
| Souls | — | — | **No separate soul data table is read or written by Fuse.** Which enemy drops which soul is enemy record `+23/+24`, drop chance `+18`; soul names/ids used by the UI and logs come from the bundle's own `Items$` enum (types 5-8); the purchasable-soul table at 0x08700000 is generated by Fuse (Section 10). | INFERRED (no soul-table address appears in the stages covered here) |
| Item names | — | — | Item names in logs come from `Items$` (bundle). The game's own item-name strings were not located (only weapon strings #123+i are touched). | — |

RAM addresses referenced by generated code (INFERRED meanings from usage): 0x02000340 cutscene/event flags; 0x0200037E boss-defeated flags (masks of Section 7.3); 0x02013269 selected bullet soul; 0x02013290 gold; 0x020132B4+i weapon inventory; 0x020132EF+i armor/accessory inventory; 0x0201331C red soul bits (4 bits per soul); 0x02013354 blue soul bits; 0x0201336E yellow soul bits; 0x02013392 ability souls; 0x0201327C (MP, Big Toss); 0x02000369, 0x02000088 (Require All Souls / Big Toss).

Fixed free-space slots used by Fuse's tweaks (VERIFIED constants; owner = class whose method uses it): 0x086FF000 StartTeleport, 0x08700000 ShopSouls table + hooks, 0x08700C00 CharInitHook, 0x08701000 RequireAllSouls, 0x08701400 ChecksumDisplay, 0x08701800 WrongWarpReset, 0x08702000 PickupsEncode, 0x08702400 MajorCounter, 0x08702800 BaloreKnockback, 0x08702C00 EnemyGuarenteeSoul, 0x08704000 EnemyStatRando strings, 0x08708000 GrahmCheck, 0x0870A400 ChaosEyeRespawn, 0x0870A800 HidePickups, 0x0870AC00 WoodenDoorFailsafe, 0x0870AE00 BuerBaelFix, 0x0870B000 DropOnceOnly, 0x0870B200 BonePillarFix, 0x0870B400 MinotaurFix, 0x0870B600 FlameSpawnFix, 0x0870B800 GraphicsAllocFixes, 0x0870D000 LevelExperiance, 0x0870DC00 TempHitboxFix (link base), 0x0870E000 WeaponStatRando strings, 0x0870F000-0x087AC000 `RomAllocator` for the built-in relink objects, 0x08651200 DoubleChaos entity lists.

---

## 20. Extension points for new options (for the combined UI / DiamondSoul)

How Fuse itself adds an option (pattern to copy or to hook into):

1. **Settings plumbing**: a value object per choice (`RandoOptions$X$`), a field in the 42-field `RandoOptions` case class (`YS`; 41 in 20260531), an `InterfaceOptions` entry (`Ee().Do`, share-link key, view, default) and optional preset values (`OptionPresets$`). Unknown share-link values fall back to the default, so a new key is backward compatible (fuse-pipeline.md 5.1). Fuse does not always append: 20260913 inserted `consumstat` right after `weaponstat`, so every later `RandoOptions` field and share-link position moved. In our implementation the option order always comes from Fuse (`docs/re/fuse-settings.json` → `src/core/fuse/schema.generated.ts`); never reorder by hand.
2. **Seed compatibility**: every stage draws from one stream (Section 18). A new option must (a) draw nothing when disabled and (b) run **after** all existing RNG users it does not intend to change. Safest insertion points: after `music` (end of the stream, before the checksum display) for pure ROM patches; or a separate `java.util.Random` derived from the seed (as `ChecksumDisplay` does) so existing outputs stay byte-identical.
3. **Logic hooks** (placement):
   * new progression item: add a Progression token, a `Km` mapping, a weight in the router lists, skill rules in `Skills$.go`, and either new graphml edge labels (`s:`/`f:`/`t:`) or DSL `.def`s;
   * new difficulty knobs: add a `Flag` (`f:` code) and set it in the flag-set function (pretty 7071-7097) — edges already accept arbitrary flag codes (e.g. the unused `loc_hard`);
   * new locations: an `ItemLocation(entityAddr, area, graphNode, label)`, a graph node in the area's graphml (or a DSL `item_XX` entry), a `Mt` depth (automatic from the DSL), and room for the pickup-flag pool 160..191 if the entity is converted;
   * new requirement for an existing location (like boss shuffle's `malphas`): edit `c`/`l` before the router (pretty 1956-1995) or add a graph edge (`o$`, as SoulBossObjectives does).
4. **Item pool / placement**: replace or post-process `ClassifyTreasurePool` (tier list in Section 6.2), the decoy-soul step, or the location weights (`Mt` cost table, Section 3.6). The pool is consumed best-first, so a "harder" mode can e.g. drop the top tiers or invert the weight exponent.
5. **Enemy stats**: `EnemyStatRando$` works on the 36-byte enemy record (Section 19); new mods = new entries in the weighted list with multipliers and a `Tm()` "harder" flag; boss forcing uses XH = {33, 54, 60, 69, 106-112}. HP cap 9999, ATK/DEF cap 255. Name text space comes from the 0x08704000 allocator. Global difficulty scaling (DiamondSoul) can be applied as a post-pass on the same fields after stage 22 (but before `ChecksumDisplay`).
6. **ROM patches**: Fuse writes code with its Thumb assembler (`Ju(new Ku(builder), rom, org)`; `Qu(builder)` = size) at fixed free-space slots (list above), or links ELF objects through `armthumb.elf32` (built-ins m17-m23 via `RomAllocator(0x0870F000, 0x9D000)`; m17-m22 in 20260531; user `.o/.tar` through the relink UI). For new code prefer relinkable objects (see the SDK topic) or a slot outside every address listed in Section 19; vanilla data ends at 0x086511E8 (relink `GameConfig`, fuse-pipeline.md section 2); Fuse uses 0x08651200+ (Double Chaos) and 0x086FF000-0x087AC000, so the rest of 0x08651200-0x086FEFFF (after the few hundred bytes of Double Chaos lists) and 0x087AC000-0x087FFFFF are not written by Fuse (INFERRED; see fuse-patches.md section 3 for the complete free-space map — it notes that the CopperSoul QoL data block starts at 0x087AC000, so a DiamondSoul layer must coordinate with that patcher too).
7. **Data-driven edits** that need no code: door records (Section 7), entity lists (Double Chaos pattern: copy the list to free space and re-point the room `+20`), enemy records, item records (prices, attack, attributes), shop stock lists, string table entries (write a new string in free space and re-point; never overwrite in place beyond the original length — GrahmCheck's in-place copy is a known hazard).

---

## 21. Open questions / not verified

1. No real ROM: everything after the item write-back could not be executed end-to-end; byte-level effects of stages 15-47 are known from code only. Entity/door/enemy **field meanings** are INFERRED from usage; offsets and sizes are VERIFIED. *Gap G1:* all 47 stages now run end to end on the structure-sane synthetic world (fuse-pipeline.md 11.6). Real byte-level effects await `golden-run.js --rom`.
2. Door rando could not be exercised (synthetic room graph yields 0 pairs); its pairing (`pt` edge detection, `vD` exclusion) is from code reading only. *Gap G1:* exercised on the synthetic world: 60 pairs, `Dt` field swap observed (Section 7.2 note).
3. The boss-room config fields `zw/xw/yw` are not used by the shuffle; their meaning and the game identity of each boss (which boss sits in which area) were not determined.
4. The game meaning of the patched instructions (Level Exp bytes, Kicker byte, Spiral Chaos constants, Big Toss and Chaos-eye routines, Require All Souls routine) needs a disassembly of a real ROM; only addresses and written values are documented here.
5. `ShopRando` writes 26 constant bytes at 0x080673D6 whose instruction meaning was not decoded; the exact upgrade triggers for stock lists 2/3 are INFERRED.
6. MP2K scale tables (`gbautils.mp2k.ScaleLogic$`) were not dumped.
7. The HybridProgression router was summarised from its log strings only.
8. The 200-seed statistics use consecutive seeds on a synthetic ROM with `enemy=Vanilla`; options that change rooms before placement (enemy rando) were not sampled because they crash earlier on synthetic data. *Gap G1:* enemy rando now runs on the synthetic world, and placement was shown to depend on room data (Section 5.8 note). Meaningful statistics therefore require the real ROM. Run `golden-run.js --rom` (20 seeds per Soul preset), then `fuse-logic-run.js stats "<query>" --rom <dump>`.
