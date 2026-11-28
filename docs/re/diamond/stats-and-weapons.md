# DiamondSoul: enemy speed rolls, "Graham always +Speed", and a new weapon at every boss kill

Topic items from the DiamondSoul list:

* "Plus or Minus speed as an optional stat randomizer" (part A);
* "Graham always +Speed?" (the fixed case of part A; Graham-specific gating is shared with `bosses.md` section 7);
* "Different starting weapon at every boss kill" (part B).

**Status.** Design plus two working prototypes, assembled with armips v0.11.0 (`.tools/armips/v0.11.0`). Both run
in a Thumb interpreter on the assembled bytes, and every check passes (55 checks on two Fuse+QoL baselines, 54 on
the clean ROM). The engine template build (`asm-build.mjs`) passes its self-check. Test ROMs for human play exist in
the scratchpad (section C.3). **Nothing has been played in an emulator or on hardware, and nothing is wired into
`src/engines/diamond`.** Every speed roll and every weapon sequence still needs a human test.

**Legend.** **VERIFIED** means checked against the user's clean ROM (CRC32 `35536183`) by disassembly
(`tools/re/diamond/rom-query.mjs`, `tools/re/thumb-disasm.js`), by a byte scan, or by running the assembled code in
the interpreter. **INFERRED** means an interpretation (names, purposes, game feel) or something not executed.
Addresses are GBA bus addresses. Function names come from Xanthus's Ghidra export (`aos-symbols.json`) unless marked
"(ours)".

**Credits.**

* **Xanthus** (Aria of Sorrow Reprise; `research/aos_patches-main`, no licence). The speed mechanism (run an
  entity's update twice on a fraction of frames) is his "hyper mode" idea. So is the knowledge of which entities
  misbehave under it: Quetzalcoatl, Man-Eater tentacles, Needles, Graham's fireballs and hands, and the spawner
  counters. His "attack shuffle" showed the safe moment to swap a weapon. **No Xanthus code is copied**: the hook
  site, the per-type classes, the minus direction, the guards and the weapon module are ours. Credit him in the UI
  and README, and note him as an idea/knowledge source in `vendor/PERMISSIONS.json` terms. This doc does not edit
  that file.
* **fusecv** (Fuse randomizer): the enemy-name suffix style `+Hp,-At,W-…` that the speed tag follows, and the
  weapon tiers.
* **dacoyaqi**: the QoL gear reset that part B builds on.
* **LagoLunatic**: DSVEdit (MIT), for enemy ids and var A/B meanings.
* **Community**: yemapparatus proposed speed as a stat roll (±50-100 %); monsnoon suggested ±20 %; woodose warned
  about softlocks (section A.1).

Files (all new, this topic):

| File | What |
|---|---|
| `tools/re/diamond/proto/speed_mod.asm` | speed module: `spd_entity_call` (per-entity update wrapper), classifier, owner gate, option block `spd_config` |
| `tools/re/diamond/proto/speed_mod_testrom.asm` | test-ROM build: BL hook in `UpdateEntities`, trampoline, module at `DS_ROM_BASE+0x4000`. Does **not** touch `0x08043104`, so it stacks on any other DS test ROM |
| `tools/re/diamond/proto/weapon_kill.asm` | weapon module: `wk_frame` (frame hook), picker, grant, mirror, option block `wk_config` |
| `tools/re/diamond/proto/weapon_kill_testrom.asm` | test-ROM build: frame dispatcher that chains to whatever `0x08043104` held before, module at `DS_ROM_BASE+0x5000` |
| `tools/re/diamond/proto/sw_template.asm` | engine-side template build of both modules for `asm-build.mjs` |
| `tools/re/diamond/proto/sw-roll.mjs` | **reference seed logic** (what the engine will do): DS generator, speed rolls and name tags, weapon sequence; fills a test ROM's option blocks |
| `tools/re/diamond/proto/sw-scan.mjs` | the static scans cited in A.3/B.2 (global-time reads, special objects with HP, name-id table, free font codes, QoL literal, name lengths); addresses and counts only |
| `tools/re/diamond/proto/sw-sim.mjs` | 55 unit checks on the assembled test ROM (Thumb interpreter core copied from `rm-sim.mjs`) |
| `tools/re/diamond/emu/ds-sw-monitor.lua` | read-only mGBA monitor: lag, extra/skipped updates, classified enemies, weapon grants |

---

## Summary

| Mod | Recommended implementation | Vanilla sites written | ROM / RAM | Feasibility |
|---|---|---|---|---|
| Enemy speed (+/−) roll | Per-entity wrapper at the single update call site of `UpdateEntities` (`0x08000B96`). A class per enemy id: an extra update on k/8 frames (plus) or a skipped update on k/8 frames (minus). Seeded by our own generator. A `+Sp`/`-Sp` tag appended to the enemy's name string | `0x08000B96` (4 B BL), trampoline 8 B in the French string block, EN name pointers `0x08506B38+(605+id)*4` of the rolled ids | 944 B (676 code + 268 option block) + name strings (about 20-30 B each); 0x24 B RAM | **moderate** |
| Graham always +Speed | Same module: class for id `0x6F` plus Graham's hands, every HP>0 entity in his room, fireballs excluded, and a gate on the core's state (`bosses.md` 7) | none beyond the speed module | about 30 B of option data | **moderate** (second form untraced) |
| Weapon at every boss kill | Frame hook that diffs BossFlags against the kills already handled, waits for a safe moment, then `EquipInitialItems(2, weapon)`. The weapon comes from a **seed-determined table indexed by kill count** | none (shared frame dispatcher `0x08043104`); optional: re-point the QoL gear reset's literal to a RAM "starting gear" mirror | 680 B (584 code + 96 option block); 0x28 B RAM | **straightforward** (core), **moderate** (mirror refinement) |

---

# Part A: "Plus or Minus speed as an optional stat randomizer"

## A.1 Interpretation and sources

**Reading used here:** Fuse's `enemystat` gives each enemy *type* up to three modifiers (`+Hp/-Hp`, `+At/-At`,
`+Df/-Df`, weaknesses `W-`, resistances `R-`). This mod adds an **optional extra roll, a speed modifier per enemy
type**, shown in the same enemy-name popup.

The community evidence points this way. Entry D9 in `community-rules.md` 5.3 lists the thread posts:

* yemapparatus, `1381758756974760070` (variants thread, 2025-06-09): "-Speed between -50% and -100%", "+Speed
  between +50% and +100%".
* woodose, Dawn of Sorrow rando discussion, 2024-10-11: speed "would be disabled… too much unpredictability", and
  "for some room/enemy arrangements it would straight up be a softlock" (`research/kemono/ironsoul_channel.txt`
  L1852, L1855).
* king_yamato (L1858): Dawn's enemy speed cranked to max was "not nearly as fast as I'd hoped".
* monsnoon (L1861): "-20%/+20%".
* woodose's IronDawn list (L2597): "Enable animation speed as a possible stat increase or decrease".
* texaninja (L4263/L4266): "SpeedSoul", because enemy speed is a possible stat roll.

**Alternative reading (not designed further):** randomize **Soma's own** walk speed per seed. Xanthus's
`aos_r_soma_speed.asm` patches the two constants `movs rX,#0xC0; lsls rX,#9` (= 0x18000) at `0x0801BA98`
(SomaState0) and `0x0801B0E6` (SomaUpdate). VERIFIED in the clean ROM. No Fuse or QoL option writes either site
(checked against `fuse-rom-usage.json` and `qol-writes.json`). That would be a 4-byte patch, straightforward, but it
is a different feature. Ask the user (open question 1).

## A.2 How Xanthus's hyper mode works (`aos_r_hyper_mode_137/150/175/200.asm`, read as text)

* **Frame hook.** It is XanHook 4, the HP-display update pointer `0x08043104` (`room-modifiers.md` 2.1).
* **Which frames.** Each in-game frame it checks `GameTime & 7` (`0x020000AC`). 137 % runs on phases 5-7, 150 % on
  4-7, 175 % on `& 3 != 3`, and 200 % on every frame. Reprise's room modifier uses phases 0-2, so the two never
  triple-update.
* **What it does.** It walks room slots `0x1B..0x48` and **calls the update function a second time** for:
  * every entity with HP `+0x34` > 0;
  * a whitelist of HP-less hazards: skull spike `0x08053D11`, Graham's hands `0x080D374D`, Balore's hands
    `0x080B4C7D` and giant bat `0x080B69B9`, and Chaos orbs `0x080A537D`.
* **Special cases.**
  * Quetzalcoatl is not double-updated. A wrapper scales its X/Y speed and gravity instead, because its segments
    desync.
  * Man-Eater tentacles (`0x080BA37D`), Needles (`0x080CB855`) and Graham's spinning fireballs (`0x080D5455`, "due
    to lag") are skipped.
* **Extra patches it needs:**
  * Chaos orbs are moved from particle slots into room slots: bytes `0x080A5284`/`0x080A5286`.
  * Particles are throttled for Graham (`0x080D5690`/`0x080D5698`), Death (`0x080BCDAC`) and Balore (`0x080B6842`,
    `0x080B5344`).
  * Three **spawner fixes**: Zombie `0x0807AAA6`, Merman `0x08070C4E`, Medusa Head `0x080937DE`. These replace the
    "counter != 0" test before a parent's spawn counter is decremented with `cmp r4,r5`. The trick relies on r4
    still holding UpdateEntities' entity pointer in the vanilla call and not in his extra call.
* **No minus direction exists** in his patches.

## A.3 Vanilla facts the design relies on

| Fact | Evidence | Status |
|---|---|---|
| `UpdateEntities` `0x08000B64` walks slots 0x00..0xCF (r5 = 207 down to 0). It skips all of them while `[0x0200A074] & 1`. Per live slot it does three things in order: `bl CallFuncInR1` at **`0x08000B96`** (r0 = entity, r1 = `[entity]`); `FUN_080426b0(entity)`; then, if `+0x59 & 8`, delete the entity (`0x08000BA0`-`0x08000BCA`). Slots 0xD0-0xDF are **not** updated by this loop | disassembly | VERIFIED |
| At `0x08000B96` r2 and r3 are dead: the loop body uses r0, r1 and r4-r8 only | disassembly `0x08000B8E`-`0x08000BD4` | VERIFIED |
| `FUN_080426b0` runs once per entity per frame, after its update. If `+0x72 & 1`, it decrements the three timers `+0x78/+0x79/+0x7A` and clears `+0x74/+0x75/+0x76` when they expire. So the damage i-frame bookkeeping ticks **once per frame**, however often the update runs | disassembly | VERIFIED code; "i-frames" INFERRED (DSVEdit: `+0x70` i-frames index) |
| Movement, animation and collision run **inside** an enemy's update: the `SpriteAnimate` wrapper `FUN_0806df20` (28 callers) and `Check_Collisions?` `0x0806E314` are called from the Bat update `0x080AD644`, and `SpriteAnimate` + `Check_Collisions?` from the Medusa Head update (`0x080938D6`, `0x080938DC`). `MoveByVelocity` `0x0806CAF8` has 64 BL callers in game code. A second update call therefore advances position, animation and AI timers a second time | disassembly, BL scan | VERIFIED for those calls; "every enemy moves inside its update" INFERRED (Xanthus's hyper mode depends on the same fact) |
| `Load_Entity` writes `+0x36` = the record subtype for **every** record type (`0x0800F2A4`-`0x0800F2A8`). Only the enemy path sets HP and the update from the DNA table (`0x0800F2F0`-`0x0800F302`: HP = DNA+0x0C, update = DNA+4) | disassembly | VERIFIED |
| Four special objects carry HP: their create functions write `+0x34` for subtypes 0x08 (`0x08050082`), 0x0A (`0x080504A0`), 0x0B (`0x080504F0`) and 0x25 (`0x08057B5A`). With `+0x36` = their subtype they would look like enemies 0x08 Bone Pillar, 0x0A Buer, 0x0B White Dragon and 0x25 Lilith to a classifier that uses id and HP only | `sw-scan.mjs` step 2: the create and update functions of all 56 special-object subtypes (tables `0x084F0DF8`/`0x084F0ED8`); 31 entries without a Ghidra function are swept to the next function start | VERIFIED |
| Candles, pickups and Graham's room objects do not write `+0x34` (`InitCandle` `0x08046080`, `CandleUpdate` `0x08045EE0`, `SpawnItem?` `0x08044054`, boss door object 2) | function scan | VERIFIED |
| Spawner children **copy the parent's update pointer and `+0x36`** (Medusa Head `0x080938B2`, `0x08093882`-`0x08093886`; parent kept in `+0x1C`). A child decrements the parent's live counter `+0x18` only in the path where its own `+0x59 & 8` (delete) bit is set: Medusa `0x080937B2`-`0x080937E4`, Zombie `0x0807AA7C`-`0x0807AAAC`, Merman `0x08070C28`-`0x08070C54` | disassembly | VERIFIED |
| No enemy or boss code (`0x0806B000`-`0x080D7400`) reads the global frame counter or the game time: no `[0x084F0B14]+0` or `+0xAC` load with register tracking, and no literal `0x02000000`/`0x020000AC`. The 29 reads that exist are in system/player code (18) and in objects/HUD/menus (11). Enemies time themselves with their own fields, so a fixed skip pattern cannot starve an AI that fires on global frame N | `sw-scan.mjs` step 1 | VERIFIED as far as these patterns go |
| Name popup: `SetEnemyMessage` `0x0800EA98`, called from `CalcDamageToEnemy` at `0x0806BAA6`. It shows a name once per entity (`+0x3E` bit 0, which Fuse's m22 clears on pause). It takes the string id from the u16 table `0x080EA628[+0x36]`, which equals **605 + id for all 113 ids**. It stores kind 2 at `0x02000423` and the id at `0x02000420`, unless `GlobalFlags & 0x3000200` | disassembly + table read | VERIFIED |
| EN string table `0x08506B38`. Strings start with `01 00` and end with `06 0A` (string 605 = Bat) | ROM read | VERIFIED |
| Font: 10-byte glyph records at `0x08509876 + 10*(c-32)` (8 row bytes + u16). Width byte at `0x080E2EC1 + 4*(c-32)`. Fuse `FontCustom` writes only codes **136-143 and 146** (`fuse-rom-usage.json`). Blank in the clean ROM (zero rows, width 4): 136-143, 146-166, 168, 172-185, 188-191, so **147-166, 168, 172-185 and 188-191 stay free** after Fuse | `sw-scan.mjs` steps 4-5 + Fuse trace | VERIFIED |
| Fuse `EnemyStatRando` name format: name reduced to capitals and lower-case consonants, then `" "`, then mods joined by `","` (`ua` in `research/pretty/fuse.js` 8587), then `06 0A`. Written from `0x08704000`. Only enemies that got a mod get a new string. Observed on two seeds: longest 22 characters (`LghtnngDll +Hp,+Df,R-` + glyph). Vanilla longest name: 15 characters | pretty/fuse.js 11760-11880; ROM read of Fuse outputs | VERIFIED |
| Nothing in Fuse (34,027 traced ranges) or the QoL (1,330 writes, all variants) writes `0x08000B64`-`0x08000C27`, `0x08107000`-`0x081075BF`, the enemy-name pointers, the font, or `SetEnemyMessage` | range intersection | VERIFIED |

## A.4 Hook choice

| Candidate | How + and − would work | Problems | Verdict |
|---|---|---|---|
| Frame hook `0x08043104` (Xanthus) | +: second update of chosen entities before the entity loop. −: swap `[e+0]` to a "skip" stub that restores the pointer when called | −: any earlier slot that reads a part's `+0` (parents checking children) sees the stub. Extra update runs *before* the entity's own update (hence his spawner patches). Needs the shared frame dispatcher | rejected for − |
| Wrap DNA update pointers (enemy table +4) | wrapper calls the real update 0/1/2 times | entities that switch their update function (Graham, Balore, spawners copying `[parent]`) escape. The wrapper needs per-entity state. Collides with other DS mods that wrap DNA pointers (`taken-hooks.json` `dna*` candidates) | rejected |
| **BL at `0x08000B96`** (UpdateEntities' only update call) | the wrapper decides per call: 0, 1 or 2 runs, the extra run right **after** the normal one | one 4-byte code edit. The trampoline needs a BL-reachable slot (`free-space.json` `blTrampolines`). Small per-entity overhead | **chosen** |

Why the call site is better:

1. **One site** handles both directions.
2. **No pointer games.** The update pointer is never altered.
3. **The extra run comes after the normal one, and only for a live entity.** That means `+0` unchanged, `+0x59 & 8`
   clear, HP > 0, and the player alive. A child that has just set its delete bit and decremented its spawner is never
   run again. This removes the double-decrement that Xanthus patches in three places (VERIFIED by reading those
   paths, A.3). Unit checks A11-A15.
4. **Every extra update is followed by the same single i-frame tick**, so a doubled `Check_Collisions` cannot
   register the same hit twice. INFERRED from the tick placement; this is test item T-A2.
5. **The wrapper is not on the frame-dispatcher path**, so it stacks with every other DS mod and with test ROMs
   that own `0x08043104`.

## A.5 The mechanism (`speed_mod.asm`)

**Call path.** `0x08000B96: bl tramp` → `tramp` (8 B, 4-aligned: `ldr r2,[pc]; bx r2; .word spd_entity_call|1`) →
`spd_entity_call(r0 = entity, r1 = update)`, with lr still pointing into UpdateEntities. (Since 2026-10-22 the
module's wrapper first takes a fast path: a room entity that cannot change this frame, because it is not a typed enemy
with a class and the room has no rule for boss parts, is called at once; src-asm/diamond/enemySpeed/speed.asm "FAST
PATH".) The prototype puts the
trampoline at `0x081075B8`-`0x081075BF`. That is the tail of the last French string (section 1, entry 963,
`0x081075A4`-`0x081075BB`, never shown by the USA build) plus padding. In the engine the trampoline allocator owns
this slot.

**Class byte per enemy id** (113 bytes in the option block):

* 0 = unchanged;
* `0x01..0x08` = **plus**: one extra update on k of every 8 frames (+12.5 % … +100 %);
* `0x81..0x84` = **minus**: the update is skipped on k of every 8 frames (−12.5 % … −50 %);
* bit 6 is added internally for HP-less companions.

Which frames: the frame phase is `(FrameCounter + slot index) & 7` (the slot term is option bit 0, default on, so
extra updates do not all land in the same frame). The k-of-8 masks spread evenly: `01 11 25 55 5B 77 7F FF`.

**Classifier.**

1. **Primary rule.** An entity is classified as enemy `id = +0x36` only if all of these hold:
   * `class[id] != 0`;
   * its update pointer **equals the enemy table's update for that id** (`0x080E9648 + id*0x24`);
   * HP > 0;
   * the owner gate is open (below).

   The pointer test rejects the special objects of A.3 whose subtype collides with an enemy id, and any part that
   carries a stale id. Spawner children pass, because they copy the parent's pointer. That is consistent: Ghost
   children of a "+Sp" Ghost spawner are fast too.
2. **Secondary rules**, for bosses with parts:
   * an **exclusion list** of update pointers;
   * **companions** {update pointer → owner id}: HP-less parts such as Graham's hands;
   * **room-wide** {room header → owner id}: every HP>0 room entity in that room.

   Each maps to the owner's class.
3. **Owner gate.** Per owner, a list of blocked states of the owner's own `+0x0A`. When the owner is classified it
   records "allowed" and the frame in RAM. Its parts follow that record while it is at most 2 frames old. If the
   owner is absent, a per-gate flag decides.

**Guards.**

* Only in game (`GameState 0x02000010 == 4`).
* Only room slots `0x020012D0`-`0x02002A87`. Player, souls, HUD and particles cost 4 instructions (check A23).
* An extra update requires the entity to be alive and still the same object (`[e] == fn`).
* A skip requires the entity to be alive (a dying entity is never skipped, checks A15/A15b).
* **Per-frame budget** of extra updates (default 12) caps lag in crowded rooms (A16).

**RAM** (`DS_RAM_BASE+0x300`, 0x24 B):

| Offset | Field |
|---|---|
| +0x00 | last frame |
| +0x04 | budget left |
| +0x05 | gate bits |
| +0x06 | DEBUG off switch |
| +0x08 | gate frames ×4 |
| +0x18 | extra-update count |
| +0x1C | skip count |
| +0x20 | magic `SPDS` (self-clearing; EWRAM is not known to be zero at boot) |

**Option block** (`spd_config`, 0x10C B, written by the engine):

| Offset | Field |
|---|---|
| +0 | enabled |
| +1 | flags |
| +2 | budget |
| +3..+6 | counts |
| +8 | patterns [16] |
| +0x18 | class [113] |
| +0x8C | companions 8 × 8 B |
| +0xCC | gates 4 × 8 B |
| +0xEC | room-wide 2 × 8 B |
| +0xFC | exclusions 4 × 4 B |

**Cost** (interpreter instruction counts, excluding the game's own update functions):

| Entity | Instructions per call |
|---|---|
| non-room slot | 4 |
| room entity without a class | about 73 |
| classified (both calls) | about 151 |

For 46 room slots the worst case is about 3,400 instructions per frame, roughly 3 % of a 280,896-cycle frame at 2-3
cycles per ROM Thumb instruction (INFERRED wait states). The extra updates cost what the enemies' own updates
cost; the budget bounds them.

## A.6 Which enemies roll (default policy, `sw-roll.mjs`)

**Never rolled** (ids):

| Ids | Why |
|---|---|
| 0x6A-0x70 (all bosses, Chaos) | Per-boss overrides only ("Graham always +Speed"); Chaos has its own mods (`chaos.md`) |
| 0x21, 0x36, 0x3C, 0x45 (Creaking Skull, Manticore, Great Armor, Big Golem) | The boss instance shares the id with the common enemy (var A only; `room-modifiers.md` 3.1). Also in Fuse's never-replaced set kD |
| 0x1A Quetzalcoatl | Xanthus: segments desync under double updates |
| 0x40 Man-Eater | Body/tentacle desync (tentacles are separate entities with `0x080BA37D`) |
| 0x3F Needles | Xanthus excludes it (reason not stated; INFERRED: stationary hazard, lag) |
| 0x15 Minotaur | Fuse m17 MinotaurFakeOut replaces its create pointer (`taken-hooks.json`); var A 1 is a quasi-boss |
| 0x5F Succubus | var A 0 is the scripted fake Mina (DSVEdit) |

**Rolled but on the watch list** (test first, T-A3):

* spawners: 0x01 Zombie, 0x03 Merman, 0x0E Ghost, 0x14 Winged Skeleton, 0x2C Altair, 0x39 Medusa Head, 0x61 Stolas;
* stacks: 0x08 Bone Pillar, 0x41 Fish Head (Fuse also treats them as "stackables");
* multi-part or segmented: 0x07 Killer Fish, 0x3E Giant Worm, 0x47 Poison Worm;
* 0x28 Chronomage (time stop).

**Profiles** (one draw per eligible id in id order, from the DS generator, A.7):

| Profile | P(+) | P(−) | plus tiers (k/8) | minus tiers | Purpose |
|---|---|---|---|---|---|
| `mild` (default) | 15 % | 15 % | +25 %, +50 % | −25 % | about 29 of 97 types changed; close to monsnoon's ±20 %, so attack patterns stay recognisable |
| `wild` | 25 % | 25 % | +50 %, +75 %, +100 % | −25 %, −50 % | yemapparatus's ±50-100 % (−100 % would freeze enemies, so capped at −50 %) |
| `plus` / `minus` | 30 % / 0 | 0 / 30 % | as `mild` | as `mild` | one-sided tests |
| `allplus` / `allminus` | all eligible +50 % / −50 % | | | | stress tests (Xanthus "150" for eligible types only) |
| `none` | | | | | only per-boss overrides (Graham) |

Measured over 40 seeds (`mild`): 13.7 plus and 15.9 minus types on average, against 14.6 expected each.

**Bosses:** no random roll. "Graham always +Speed" is a separate switch (A.9). Other bosses could get fixed classes
the same way, after a test.

## A.7 Seed, independence from Fuse, storage

* **Generator.** `dsRng(tag)`: the state is FNV-1a-32 of the UTF-8 string `"DiamondSoul/<tag>/<Fuse seed>"`, then
  mulberry32. `nextInt(n) = floor(u32 * n / 2^32)`.
  * There is one stream per mod (`speed`, `weaponPerKill`, …), so switching one DS mod never changes another's
    rolls.
  * Fuse's `java.util.Random` stream is never touched. Fuse's output (stage before DS) stays byte-identical, as
    fuse-logic.md 20 item 2 asks.
* **Reads the final ROM.** The rolls do not depend on ROM content. The **name tags** read the current name string
  #605+id: Fuse's rebuilt one (pointer in `0x08704000`-`0x08707FFF`) or the vanilla one.
* **Writes:**
  * the class table into `spd_config`;
  * a new string `01 00 <old text><sep><tag> 06 0A`, padded to 4 bytes, in DS free space;
  * the EN pointer `0x08506B38 + (605+id)*4`.

  Only the English section is written. Fuse also writes only English, and the USA build stays in English
  (INFERRED, `free-space.json`).
* **Fuse's name-entry checksum** (ChecksumDisplay, `0x08701400`) is computed by Fuse before DS runs. Two runners
  with the same Fuse seed but different DS settings would see **the same** checksum. The DS engine should fold a hash
  of its settings into that table (applies to every DS mod; open question 6).

## A.8 Name popup tag (consistent with Fuse)

* **Tags:** `+Sp` (≤ +50 %), `++Sp` (> +50 %), `-Sp` (−25 %), `--Sp` (≤ −37.5 %). They mirror Fuse's `+Hp/+At/+Df`,
  and its weapon `+`/`++`.
* **Separator:** `","` after a Fuse-built string, `" "` after a vanilla name.
* **Examples** from the CopperSoul2026 seed 777 baseline (`sw-roll.mjs speed … --seed 777`): `Zmb -Hp,-At,-Df,+Sp`,
  `Bphrn -Df,W-<glyph>,+Sp`, `Llth -Hp,-Df,R-<glyph>,-Sp`. A type without Fuse mods keeps its full name, e.g.
  `Killer Mantle +Sp`.
* **Width risk.** Fuse's longest observed name was 22 characters. With the tag, the longest is 24 in the `mild`
  build (`EvlBtchr -Hp,W-<g>,R-<g>,-Sp`) and 26 in the `allplus` build (`LghtnngDll +Hp,+Df,R-<g>,+Sp`), counting a
  glyph as one character. Whether the HUD box and the bestiary fit this is **unknown** (T-A6).
* **Fallback:** a single custom glyph instead of 3-4 characters: code 147 for fast and 148 for slow. These are blank
  in vanilla and unused by Fuse. They are written like Fuse's `FontCustom`: 8 row bytes at
  `0x08509876+10*(c-32)` and a width at `0x080E2EC1+4*(c-32)`. The pixel bit order (bits 1-7 left to right, bit 0
  set on drawn rows) is INFERRED from the vanilla glyphs of 'A', '+' and '-', so it needs an on-screen check.
* Graham's name is not tagged by default ("always").

## A.9 "Graham always +Speed" (fixed case)

Graham's encounter facts are in `bosses.md` section 7 (VERIFIED there):

* core: id 0x6F, update `0x080D5DF5`;
* hands `0x080D374D`;
* spinning fireballs `0x080D5455`;
* defeat sequence `FUN_080D2BDC` (state 0xF0);
* room 9:4 `0x0851FD70`, whose entity list holds only the two boss doors and Graham (VERIFIED).

The speed module covers him with data only:

| Entry | Value |
|---|---|
| class | `class[0x6F] = 4` (+50 %, default; tier configurable) |
| companion | `0x080D374D → 0x6F` (hands, no HP: like Xanthus's whitelist) |
| room-wide | `0x0851FD70 → 0x6F`: any HP>0 room entity there is sped. This covers the not-yet-traced second-form body (`bosses.md` open question 2) |
| exclusion | `0x080D5455` (fireballs: Xanthus excludes them for lag) |
| gate | core states 1, 0xE0, 0xF0 never sped (intro and defeat sequences: `bosses.md` 7). Parts are not sped while the core is absent. If the final form is fought after the core disappears, set the gate's "allowed while absent" flag (test T-A5) |

Unit checks A18-A21:

* fight state: core, hands and an extra HP>0 entity 12/8, fireballs 8/8;
* state 0xF0: nothing;
* core absent: parts not sped;
* outside his room: only the core.

## A.10 Interactions

| Setting | Interaction |
|---|---|
| Fuse `enemy=*` | per type, so it follows any placement. Fuse m19 pickup-reserve placeholders have their own update pointers and never match the primary rule |
| Fuse `enemystat` | independent roll; the tag is appended to Fuse's string. Boss "harder" forcing (EH) is unrelated: bosses are not rolled |
| Fuse `boss` / `area` / door rando | none (per type) |
| Fuse Chaos (Double/Spiral/eyes) | Chaos and its orbs (particle slots) untouched |
| Fuse `GraphicsAllocFixes` | no graphics allocated. Faster spawners and attack rates can raise slot and particle use; allocation failures are graceful in vanilla code (`aos-kb.md` 3) |
| Fuse logic edges `f:en_v` (fuse-logic.md 4.5/8.1: tricks that assume vanilla enemies) | speed changes timing, not placement. Such tricks may get harder (INFERRED; T-A8) |
| QoL (any option) | no shared site. The QoL bestiary reveal shows the tagged names |
| DS room modifiers / Chaos mods / hard-mode Death / Julius twin | independent (bosses are not rolled). Swarm enemies (Ghost 0x0E, Winged Skeleton 0x14, Medusa Head 0x39) inherit their type's class, so a "+Sp" Ghost swarm is faster; the swarm director's counts are unaffected |
| Xanthus XanHooks hyper mode stacked on top | both would act: up to 3 updates per frame. Unsupported |
| Chronomage time stop | INFERRED harmless: an enemy frozen by its own update logic stays frozen however often it runs (T-A4) |
| Game RNG | double updates consume more `Rand` calls. RNG manipulation changes; fairness does not |

## A.11 Risks

| Risk | Mitigation / status |
|---|---|
| Lag from double updates (Xanthus needed particle throttles) | per-frame budget, slot spread, boss exclusions, fireball exclusion. Monitor `ds-sw-monitor.lua` reports lag (emulator frames minus game frames) |
| An enemy whose AI breaks when run twice in one frame (e.g. two projectiles stacked) or skipped | no global-frame reads in enemy code (A.3). Watch list A.6; per-id exclusion is one byte |
| Spawner over-population | guard against the double decrement, VERIFIED in the interpreter (sim checks A11, A15). T-A3 checks max counts in game |
| Name too long for the popup or bestiary | glyph fallback, or "no tag" option |
| Special object misclassified | DNA-pointer rule (sim check A8). Room-wide rule only in configured boss rooms |
| Trampoline slot inside French text | text never displayed by the USA build (INFERRED, same caveat as all `blTrampolines`) |
| A third-party patch also edits `0x08000B96` | the engine verifies the vanilla BL (`d9 f0 05 fe`) before writing; the test build refuses (`.error`) |
| Softlock (woodose's warning) | AoS has no kill-to-open rooms outside boss rooms (INFERRED). Speed never changes HP, placement or drops. The minus direction is capped at −50 %, never "frozen". Still a human-test item (T-A8) |

---

# Part B: "Different starting weapon at every boss kill"

## B.1 Interpretation

The CopperSoul QoL's "Reset gear on boss kill" returns Soma to the **starting** gear after every boss (IronSoul rule
6, "gear breaking"; `community-rules.md` 1.4). DiamondSoul changes the weapon half of that. After each boss kill Soma
gets a **different** weapon (a new "starting weapon"), and the armor and accessory reset stays.

* With Find It, Use It (QoL auto-equip and disable-equipping), the weapon is kept until the next pickup or kill.
* Without the QoL gear reset the mod still works: each kill swaps the weapon.

## B.2 Vanilla and pipeline facts

| Fact | Evidence | Status |
|---|---|---|
| `Init_Player` new game equips via `movs r1,#imm` immediates: weapon at **`0x08014576`**, armor at `0x0801457E`, accessory (0xFF) at `0x08014586`. It then sets the owned counts weapon/armor to 1 through the literals `0x08014610`/`0x08014614`. Fuse `startweap`/`startarm` write the immediates and literals | disassembly | VERIFIED |
| `EquipInitialItems` `0x0804B26C(r0 slot, r1 id)`. Slot 2 sets `0x02013268`, then calls `Update_Player_Stats` `0x0804AD9C` and `UnequipSoul` `0x08031FC4(yellow, 1)` (the yellow-soul refresh). **It does not touch the inventory** | disassembly | VERIFIED |
| QoL gear reset (`resetEquipmentOnBossKill`). One routine reads `ldrb r1,[r4,#0]`, `[r4,#8]`, `[r4,#16]` with r4 = literal **`0x08014576`** (the Init_Player immediates). It is called from `Create_BossOrb`'s epilogue (`0x080D7078`) and from `DamageEnemy`'s HP<=0 branch (`0x0806E256`) when `+0x36` is 0x6E (Julius) or 0x6F (Graham). Exactly one such literal per QoL build: `0x08113F14` in CopperSoul, `0x08113F48` in IronSoul (pipeline outputs below) | `qol-code-listing.txt`; `sw-scan.mjs` step 5 on two QoL outputs | VERIFIED |
| BossFlags `0x0200037E` writes. `Create_BossOrb` `0x080D6F6A`-`0x080D6F78` (normal mode: 5th argument 0, not Julius mode), **before** its epilogue, i.e. before the QoL reset. Julius `0x080D19B0`-`0x080D19B6` (`|= 4`). Graham `0x080D2DEA`-`0x080D2DF0` (`|= 1`, inside `FUN_080D2BDC`) | disassembly | VERIFIED |
| `UseWeapon` refuses to start an attack while `[0x0201311C] != 0` (`0x080197FA`). Xanthus's attack shuffle waits for 0 before swapping | disassembly; `aos_r_attack_shuffle_mode.asm` | VERIFIED |
| Weapon record `0x08505D3C + w*28`: `+0` global item id `0x20+w`. Its name string is u16 `0x08506734[itemid]` = **123 + w** (checked w = 0, 1, 0x19, 0x37, 0x3A). `DisplayPickup` `0x0800EF98(string id)` shows it in the HUD message slot (kind 1), suppressed during events. Fuse `weaponstat` rewrites string 123+w with its `+`/`-`/element decorations | disassembly + table read | VERIFIED |
| Equipment pickup: count = min(count+1, 9) at `0x080443B0`-`0x080443BA`. The QoL auto-equip hook (`0x080443B8`) equips and then stores **1** | disassembly + QoL listing | VERIFIED |
| `GameTime` `0x020000AC` is a u32 incremented by `Increment_Gametime` `0x0800CADC` (cap `0x14996C3`, about 99:59:59), called from `UpdateTime_and_HUD` and 4 other sites. It is saved and restored with the game. `FrameCounter` `0x02000000` counts main-loop passes | disassembly | VERIFIED code; "saved with the game" INFERRED (the timer shown on the file screen) |
| QoL "Weapon Box" (Skull Key) rolls `Rand()>>16` mod 59 by repeated subtraction, rerolling banned ids. It equips with `EquipInitialItems` and no ownership | `qol-code-listing.txt` | VERIFIED |
| Weapon groups by `+8` (attack type): 0 = short swords 0x00-0x11; 1 = great swords, katanas, axes 0x12-0x27; 2 = spears 0x28-0x31 plus Positron Rifle 0x39; 3 = fists 0x32-0x36; 4 = guns 0x37-0x38; 5 = Valmanway 0x3A. All 59 are equippable by Soma | ROM read | VERIFIED |

## B.3 Hook choice

| Candidate | Problem | Verdict |
|---|---|---|
| `Create_BossOrb` entry (`taken-hooks.json` `createBossOrb`; `bosses.md` proposes a shared gate at `0x080D6EFA`) | runs **before** the QoL reset in the same call, so the QoL would overwrite our weapon with the ROM starter. Julius and Graham never call it. Needs a trampoline | rejected |
| Patch the QoL routine | its address depends on the QoL options (allocated block). QoL-only | rejected as the main path (used only for the B.6 refinement, by pattern) |
| **Frame hook: diff BossFlags** | one frame of latency. Needs load detection | **chosen** |

Why the frame hook works:

* It sees every boss whose defeat sets a flag, through whichever code path: 8 bosses via `Create_BossOrb`, Julius
  and Graham via their scripts.
* It always runs **after** the QoL reset (that happens synchronously inside the kill frame).
* It agrees with the double-boss gate and the Julius twin of `bosses.md`, because those set the flag only once, at
  the real defeat.

`wk_frame` (`weapon_kill.asm`), each in-game frame:

1. **Read the kills.** `f = BossFlags & mask`. The default mask `0x9C77` covers Graham, Death, Julius, Headhunter,
   Legion, Balore, Manticore, Creaking Skull, Big Golem and Great Armor. Chaos 0x80 and Minotaur 0x100 are not
   counted (checks B11/B12).
2. **Load / reset detection.** Resynchronise (adopt `f` as handled, drop pending kills, grant nothing) when any of
   these holds:
   * the module's RAM magic is missing (power-on);
   * `FrameCounter` went back (soft reset);
   * `GameTime` went back (a save was loaded);
   * `GameTime` advanced more than `2*frames + 60` since the last call (another save was loaded).

   Otherwise `pending |= f & ~done` and `done = f`. Bits that disappear are dropped (debug or gym edits). Checks B1,
   B8-B10b.
3. **Safe moment.** It waits while any of these holds: menu state is not 1, Julius mode `0x02013266`, a weapon
   entity exists (`0x0201311C`), forced input (`0x0200001B & 0xFC`), or player HP 0. Then it grants **one** pending
   kill per frame, the lowest bit first (B6, B7).
4. **Pick.** `k` = number of *other* counted bosses already down. The weapon is `killTable[k]`, whatever order the
   bosses were killed in. Two kills in one frame both get index 1 (B7; impossible in practice). Modes "by boss"
   (`bossTable[bit]`) and "roll" (game `Rand` + `UMod` over a pool) are switchable (B13, B14). The value 0xFF means
   "no change" (B15).
5. **Grant.**
   * optional: owned count := max(1, count), like `Init_Player` does for the starter (B3);
   * `EquipInitialItems(2, id)`;
   * optional: `DisplayPickup(name string)` (B4);
   * optional: a sound (B17).

RAM (`DS_RAM_BASE+0x340`, 0x28 B):

| Offset | Field |
|---|---|
| +0 | magic `KWDS` |
| +4 | handled |
| +6 | pending |
| +8 | last frame |
| +0xC | last game time |
| +0x10 | last weapon |
| +0x11 | grants |
| +0x14 | mirror [0x11] |

Option block `wk_config` (0x60 B):

| Offset | Field |
|---|---|
| +0 | enabled |
| +1 | mode |
| +2 | flags (own, text, sound, mirror) |
| +3 | pool size |
| +4 | mask |
| +6 | sound |
| +8 | kill table [12] |
| +0x14 | boss table [16] |
| +0x24 | pool [60] |

## B.4 RNG: seed sequence vs in-game roll

| | **Seed-determined table by kill count (default)** | by boss | roll at kill (game `Rand`, Xanthus/Weapon-Box style) |
|---|---|---|---|
| Race fairness | identical weapon sequence for every runner of the seed, whatever the route (boss shuffle changes the order) | route-dependent: choosing which boss to fight first chooses the weapon | different per runner and per attempt |
| Save-scumming / softcore deaths | reload and re-kill gives the **same** weapon | same | re-rolls on every reload (a QoL softcore death makes it a free reroll) |
| Robust after loading a save | yes (derived from BossFlags) | yes | n/a |
| Spoiler log | "kill 1: Gladius, kill 2: …" | per boss | pool only |
| Changes vanilla RNG sequence | no | no | yes (one `Rand` per kill) |

**Recommendation: by kill count.** It is fair for races (CopperSoul is a race format), immune to reload rerolls, and
listable in the spoiler. The other two stay as switches for testing.

## B.5 The weapon pool (reference: `sw-roll.mjs weapons`)

**Schedules:**

* **`starter` (default).** All 10 kills draw from the tier of Fuse's `startweap` (CopperSoul: `RandLowMid`, 17
  weapons; fuse-logic.md 11). This is the literal "different *starting* weapon".
* **`escalate`.** Kills 1-4 LowMid, 5-7 Mid, 8-10 HighTop.
* **`any`.** All 59 weapons.

**Exclusions:**

* the seed's starting weapon (`0x08014576` in the final ROM);
* QoL weapon bans (the engine reads them from the QoL settings; in IronSoul they are also soft-banned `[X]` items);
* optionally the IronSoul OP list (Claimh Solais, Final Sword, Excalibur, Ascalon, Balmung, Death's Sickle,
  Positron Rifle; on by default in `escalate`);
* no weapon twice. When a tier runs out, repeats are allowed but never twice in a row.

**Fuse `weaponstat`.** DS reads the **final** weapon records, so the pool sees Fuse's rolls. With `CopperSoul2026`
(`RandomExcludeStarter`) every DS weapon is stat-rolled. Seed 777 drew "Onikiri--" with ATK 1 as kill 3, a dud. Two
filters:

* the prototype has an absolute **ATK floor** (`--atk-floor`);
* the engine, which also has the clean ROM, should offer "skip weapons whose ATK fell below X % of vanilla" (open
  question 4).

Example: CopperSoul2026 seed 777, QoL CopperSoul, `starter` schedule: Gladius, L Trident (water)+, Onikiri--,
Broadsword-, H Hrunting, Hammer--, Estoc, Combat Knife+, Baselard, Cestus+.

## B.6 "Make it the new starting weapon": what that needs

Every QoL gear reset happens at a boss kill (the two hooks in B.2), and every counted kill also grants a DS weapon.
Most of the time the DS grant therefore *is* the new starting weapon: the QoL resets to the ROM starter in the kill
frame, and DS replaces it one frame later (or after the swing ends).

The exception is **Graham** (and Julius). The QoL resets at the killing hit (`DamageEnemy`, id 0x6F), but BossFlags
bit 0 is set later in `FUN_080D2BDC`. If the final form is fought in between (`bosses.md` open question 2), the
player fights it with the ROM starter.

**Refinement (option `mirror`, checks B19-B21):**

1. `wk_frame` keeps a RAM copy of the Init_Player layout:
   * +0: the weapon of the latest counted kill (`killTable[popcount(f)-1]`, or the ROM starter before any kill);
   * +8, +0x10: the ROM armor and accessory starters.
2. The engine re-points the QoL routine's single literal `0x08014576` to that RAM copy. It finds the literal by
   pattern: a word equal to `0x08014576` loaded by `ldr r4,[pc]`, preceded by `push {r2,lr}` and followed by
   `ldrb r1,[r4,#0]`; exactly one match is required.

From then on every QoL gear reset returns to the **current DiamondSoul weapon**. In the interpreter the real QoL
routine from the CopperSoul pipeline ROM, re-pointed this way, equipped (weapon, armor, accessory) = (mirror weapon,
ROM armor, ROM accessory) (B21). This is the only DS write into QoL-owned bytes. It is optional and needs a QoL with
gear reset.

## B.7 Interactions

| Setting | Interaction |
|---|---|
| QoL gear reset | ordering is safe (B.3). With `mirror`, resets follow the DS weapon (B.6) |
| QoL auto-equip / Find It, Use It | a later pickup replaces the DS weapon as usual. The DS weapon counts as "found and used" |
| QoL disable-equipping | unaffected (no menu involved). With ownership on, the weapon appears in the inventory but cannot be re-equipped from the menu anyway |
| QoL weapon bans | excluded from the pool at patch time (and from the roll pool) |
| QoL Weapon Box | independent |
| QoL softcore (auto-save on boss entry, deaths allowed) | a death reloads a save: the game time goes back, so the module resynchronises (B8). The re-kill grants the **same** weapon (by kill count) |
| QoL Shanoa | same weapon slot and stats code. Shanoa's per-weapon MP costs apply. INFERRED compatible; test once |
| Fuse `startweap` / `weaponstat` | read from the final ROM (starter excluded, stat rolls visible to the filter) |
| Fuse `levelexp=BossLevels4/6` (stub `0x080D7080` in the same epilogue) | independent; both happen in the kill frame and the next |
| Fuse boss shuffle / area rando | by kill count is route-independent |
| Julius mode | never grants (gate) |
| DS double bosses / Julius twin | the flag is set once (`bosses.md` 5.1/8), so the module grants once |
| DS boss gym (`test-strategy.md` 1) | after editing BossFlags the gym must clear the module's magic (`WK_RAM+0`), otherwise its flag edits count as kills |

## B.8 Risks

| Risk | Mitigation / status |
|---|---|
| Swap mid-attack corrupts the weapon entity | waits for `[0x0201311C] == 0` (as Xanthus) |
| Swap during an event or the soul-absorb sequence | waits for menu state 1 and no forced input |
| A load is not detected, so kills already in a save are granted again | resync on power-on, soft reset, game time back, or game time far ahead. A miss would equip the deterministic weapon of that kill, which is mostly harmless |
| A real kill is missed (resync window) | only if a kill flag appears in the same call as a resync condition. Long freezes (400 frames) are fine (B10) |
| Pickup text overwrites another HUD message (soul name) | cosmetic. The `text` flag can be turned off. A wait-until-free guard on `0x02000423` would need its "message done" semantics (INFERRED) |
| Dud weapons from Fuse stat rando | ATK floor / percentage filter (B.5) |
| Graham's timing (second form) | mirror refinement; test T-B4 |

---

# C. Switches, engine integration, testing

## C.1 Switches (all independent; each off by default)

| Switch | Values | Writes when on |
|---|---|---|
| `diamond.enemySpeed` | `off` / `mild` / `wild` / `plus` / `minus` / custom {pPlus, pMinus, tiers}, budget, tags `text`/`glyph`/`none`, extra excluded ids | hook BL + trampoline + module + class table + tagged names |
| `diamond.grahamSpeed` | `off` / tier (+25/+50/+75/+100 %) | the speed module (if not already present) + Graham entries |
| `diamond.weaponPerKill` | `off` / mode (`byKill`, `byBoss`, `roll`) + schedule (`starter`, `escalate`, `any`) + excludeOP + ATK filter + count Julius + flags (own, text, sound) + `qolStartGearFollows` | module (frame-dispatcher entry) + table; with `qolStartGearFollows`: the QoL literal |
| test builds only | DEBUG keys (L+R+Right toggles speed; L+R+Up fakes the next kill), `allplus`/`allminus` profiles | as above. Never in a race link ("-DSTEST" name suffix, `test-strategy.md` 1) |

**Spoiler log lines:**

* `DiamondSoul speed (mild): 0x01 Zombie +50%, 0x0F Siren -25%, …`;
* `DiamondSoul weapons (by kill, starter tier): 1 Gladius, 2 …`.

## C.2 Engine steps (`src/engines/diamond`, not done here)

1. Templates come from `sw_template.asm` via `asm-build.mjs` (self-check passed). Holes:

   | Template | Size | Holes |
   |---|---|---|
   | `spdhook` | 4 B | none (BL to the trampoline slot, fixed in the prototype) |
   | `spdtramp` | 8 B | `{u32(ds:spd_entity_call\|1)}` |
   | `spdcode` | 944 B | 1 × `ds:spd_config`, 4 × `dsram+0x300` |
   | `wkcode` | 680 B | 1 × `dsram+0x340`, 1 × `ds:wk_config` |

2. Pre-checks:
   * `0x08000B96` holds the vanilla `bl CallFuncInR1`;
   * the trampoline slot and the DS area are zero/unused;
   * `0x08043104` is owned by the DS dispatcher;
   * for `qolStartGearFollows`, exactly one QoL literal match.
3. Place the code in fixed mod order. Write option blocks from the DS generator. Register `wk_frame|1` in the shared
   frame-dispatcher table. Write name strings and pointers.
4. Add the speed BL site and the trampoline slot to `taken-hooks.json` candidates (new: `updateEntitiesCall
   0x08000B96`). This doc does not edit that file.

## C.3 Test ROMs built for this doc (scratchpad only, not in the repo)

Base: Fuse `CopperSoul2026` seed 777 (`fuse-headless.js --engine direct`) + QoL `CopperSoul`
(`qol-headless.js`), then `speed_mod_testrom.asm` and `weapon_kill_testrom.asm`, then `sw-roll.mjs --write`:

| ROM | Contents | SHA-256 (prefix) |
|---|---|---|
| `FQ777_test_mild.gba` | speed `mild` (32 types incl. Graham +50 %) + weapons by kill (`starter`) + mirror re-point | `42cf2764` |
| `FQ777_test_allplus.gba` | every eligible type +50 %, names tagged; weapons off | `95a8b63c` |
| `FQ777_test_allminus.gba` | every eligible type −50 % | `346a559b` |
| `FQ777_test_graham.gba` | only Graham +50 %; weapons `escalate`, no OP, mirror | `3ab24d12` |

The same builds on the clean ROM and on Fuse `IronSoul` 4242 + QoL `IronSoul` pass `sw-sim.mjs`.

## C.4 Human test plan

**Tools:**

* mGBA 0.10+ with `tools/re/diamond/emu/ds-sw-monitor.lua`: lag, extra/skip rates, the classified enemies on
  screen, weapon grants;
* `ds-boss-test.lua` for attempts;
* the boss gym of `test-strategy.md` 1 when it exists; until then, save states at boss doors.

**Speed (T-A):**

1. **T-A1 smoke** (`allplus`, then `allminus`). Play Castle Corridor → Chapel → Study → Dance Hall for 15 min:
   * no crash, freeze or graphical corruption;
   * monitor lag ≤ 2 frames per 120 in normal rooms;
   * L+R+Right toggles the effect visibly;
   * enemies move, animate and attack faster or slower but otherwise normally.
2. **T-A2 damage.** Hit a +50 % enemy many times with a slow weapon: never two damage numbers from one swing. Same
   for contact damage to Soma.
3. **T-A3 watch list.** In rooms with spawners (Ghost spawner 1:4, Winged Skeleton 1:15, Medusa Heads in the Clock
   Tower, Zombies, Mermen in the Reservoir) watch the count for 2 minutes: never more than vanilla's max (var A).
   Also check Bone Pillar and Fish Head stacks, Killer Fish, Giant and Poison Worm segments: parts stay attached.
4. **T-A4 Chronomage time stop** freezes sped-up enemies. Fleeing or off-screen enemies still despawn.
5. **T-A5 Graham +Speed** (`FQ777_test_graham.gba`, late save):
   * intro dialogue at normal speed;
   * first form faster, hands faster, fireballs normal;
   * transformation at normal speed;
   * final form faster: if not, the core vanishes and the gate's "absent" flag is needed;
   * no lag spikes;
   * the soul check and the Chaotic Realm warp still work with Fuse `grahm=BookSouls` and `AllBosses`;
   * 5 attempts with the late loadout (pass: 1 win in 5, `test-strategy.md` 1.4).
6. **T-A6 names.** Hit tagged enemies. The popup shows the full string, including the longest
   (`LghtnngDll …,+Sp`, 26 characters, in the `allplus` build). Pause and unpause (Fuse m22 re-shows names). Check
   the bestiary page.
7. **T-A7 beatability** (`mild`, then `wild`). Play a seed to the second boss at Lv 1-3. For each "+Sp" type met,
   note whether it is still fair without unavoidable hits. Pay particular attention to narrow corridors (Final Guard,
   Great Armor-sized enemies) and flying enemies.
8. **T-A8 logic tricks.** Fuse `f:en_v` edges (vanilla-enemy tricks) still work with `mild`.

**Weapons (T-B), `FQ777_test_mild.gba`, from a new game:**

1. **T-B1.** Kill Creaking Skull. After the orb appears and any swing ends:
   * Soma holds kill 1's weapon (Gladius);
   * its name pops up;
   * armor is reset to the starter by the QoL;
   * the equip menu lists the weapon;
   * the monitor logs "GRANT #1".
2. **T-B2.** Pick up a weapon (auto-equip), then kill a second boss: kill 2's weapon (L Trident+).
3. **T-B3.**
   * Save after a kill and reload: no extra grant.
   * With QoL softcore, die during a boss, reload and win: the same weapon as the first time.
   * Soft reset and continue: no grant.
4. **T-B4 Graham.** Which weapon Soma has in each form. With `mirror`, the QoL reset at the first form's death
   should give the weapon of the previous kill, not the ROM starter; the grant follows when bit 0 is set.
5. **T-B5.** Attack continuously while the boss dies: the swap happens only after the swing.
6. **T-B6 DEBUG.** L+R+Up fakes the next kill without touching BossFlags, for quick smoke tests.
7. **T-B7 beatability.** The DS weapon sequence makes some fights harder (a "--" weapon). Record wins and losses per
   boss with the sequence the seed gave. Decide the ATK filter default from this.

## C.5 Open questions

1. Is "Plus or Minus speed" meant for enemies (designed here) or for Soma's walk speed (A.1 alternative)?
2. Default profile (`mild` vs `wild`) and whether minus rolls are wanted at all (they make the game easier).
3. Should the speed tag show the magnitude (`+Sp`/`++Sp`), or use a glyph? Popup width (T-A6) decides.
4. Weapon pool default: `starter` tier (literal) or `escalate`? ATK filter: absolute floor or "% of vanilla"?
5. Graham's second form: which entity is the body, and does the core persist (`bosses.md` open question 2)?
   This affects the speed gate and weapon timing.
6. Race integrity: fold DS settings into Fuse's name-entry checksum table (`0x08701400`) for every DS mod.
7. Should Julius count as a kill (he is optional in a Soma run)? The mask `0x9C77` counts him; `0x9C73` does not.
8. The HUD message slot `0x02000420/23` "done" semantics, so a pickup text never overwrites the soul-name text.

---

# D. Reproduce the evidence

```
export AOS_ROM="<clean AoS USA ROM>"; export PATH="$PWD/.tools/node:$PATH"
node tools/re/diamond/rom-query.mjs fn  0x08000B64        # UpdateEntities: call site 0x08000B96, i-frame tick, delete
node tools/re/diamond/rom-query.mjs fn  0x080426B0        # per-frame i-frame timer tick
node tools/re/diamond/rom-query.mjs fn  0x0800F1FC        # Load_Entity: +0x36 for all types, HP/update for enemies
node tools/re/diamond/rom-query.mjs dis 0x08093714 0x1E0  # Medusa Head: child copies update/id, delete-path decrement
node tools/re/diamond/rom-query.mjs fn  0x0800EA98        # SetEnemyMessage (table 0x080EA628 = 605+id)
node tools/re/diamond/rom-query.mjs dis 0x08014548 0xD8   # Init_Player immediates 0x08014576/7E/86
node tools/re/diamond/rom-query.mjs fn  0x0804B26C        # EquipInitialItems
node tools/re/diamond/rom-query.mjs dis 0x080D6EF8 0x1A0  # Create_BossOrb: flag set before the QoL/Fuse epilogue hooks
node tools/re/diamond/rom-query.mjs dis 0x080D19A8 0x2C   # Julius BossFlags |= 4
node tools/re/diamond/rom-query.mjs dis 0x080D2DE0 0x18   # Graham BossFlags |= 1
node tools/re/diamond/rom-query.mjs dis 0x0801BA94 0x0C   # Soma walk speed constant (alternative reading)
node tools/re/fuse-headless.js "$AOS_ROM" "" F.gba --seed 777 --preset CopperSoul2026 --engine direct
node tools/re/qol-headless.js F.gba <{"preset":"CopperSoul"}> FQ.gba
node tools/re/diamond/proto/sw-scan.mjs --rom "$AOS_ROM" --out FQ.gba                 # A.3/B.2 scans
cd tools/re/diamond/proto      # keep SW_OUT short (armips cannot write paths near 260 characters)
armips speed_mod_testrom.asm  -strequ SW_IN FQ.gba   -strequ SW_OUT FQs.gba  -equ DS_ROM_BASE 0x087B0000 -equ DS_RAM_BASE 0x0203F000 -sym2 s.sym2
armips weapon_kill_testrom.asm -strequ SW_IN FQs.gba -strequ SW_OUT FQsw.gba -equ DS_ROM_BASE 0x087B0000 -equ DS_RAM_BASE 0x0203F000 -sym2 w.sym2
node sw-sim.mjs --rom FQsw.gba --spd-sym s.sym2 --wk-sym w.sym2                       # 55 passed
node sw-roll.mjs speed   --rom FQsw.gba --sym s.sym2 --seed 777 --profile mild --graham 4 --write --out T.gba
node sw-roll.mjs weapons --rom T.gba    --sym w.sym2 --seed 777 --flags own,text,mirror --write --qol-mirror
node ../asm-build.mjs sw_template.asm --out <scratch>/tpl                             # template + self-check
```

# E. Curse damage (2026-10-25)

Read from the clean USA ROM with `tools/re/diamond/rom-query.mjs fn 0x0806B7D8` (disassembly; Xanthus's Ghidra name
`CalcDamageToEnemy`). r7 = the enemy entity, its table entry `0x080E9644 + id * 36` (id at entity +0x36), r4 = the hit.

| Step | Address | What it does | Status |
|---|---|---|---|
| Attack elements | `0x0806B80E`-`0x0806B8A6` | r8 := the element bits of the attack: the weapon's (`GetCurrentWeaponPointer` +0x10) for a weapon hit (attack flag 2), the last red soul's (+0x0C) for a soul hit (flag 8), the guardian soul's (`0x020131C4`) for flag 0x10; bit 0x1000 halves the hit | read |
| Weaknesses | `0x0806B8AA` | r5 := enemy table +0x1A (weakness bits: 0 Slash, 1 Flame, 2 Water, 3 Thunder, 4 Dark, 5 Holy, 6 Poison, 7 Curse, 8 Stone) AND r8; 0 = no weakness hit | read |
| Curse bonus | `0x0806B932`-`0x0806B940` | when r5 has 0x80: `ldrh r0,[r7,#0x34]; lsls #16; asrs #18; adds r4,r4,r0`: a quarter of the enemy's current HP (s16, rounded down) added to the hit | read; the `curseDamage` site |
| Other weaknesses | `0x0806B942`-`0x0806B954` | r5 & 0x3F: exactly Slash (1) gives +25 % (`asrs #2; adds`), any other of Slash-Holy x2 (`lsls #1`) | read |

The table at `0x080E1320` named `DamageMultiplierByTypeTable` is per attack kind (jump kick x8, weapon x16, slide x15;
DSVEdit's AoS ROM Map), not per element. In the clean ROM only Muramasa (weapon 0x21, elements 0x81 = Slash + Curse)
has the Curse bit among the weapons; 22 regular enemies and one boss, Manticore (0x36, weaknesses 0x181), are weak to
Curse. Not checked in the emulator before the mod: the hit's own damage formula around the bonus (the mod's emulator
run compares the same hit at two percentages, so the formula cancels out).

# F. The curse status (2026-10-28)

Read from the clean USA ROM with `tools/re/diamond/rom-query.mjs` (disassembly; RAM names from DSVEdit's AoS RAM Map
and the AoS ROM and RAM Notes of aos_patches); checked in the emulator by `tools/emu/scripts/scimitarCurse-smoke.mjs`.

| Part | Address | What it does | Status |
|---|---|---|---|
| Status and timers | `0x02013270` u16; `0x02013272` / `0x02013274` / `0x02013276` s16 | PlayerStatus bits 1 poison, 2 curse, 4 stone; the poison and curse timers in frames, the stone count in inputs | read; emulator |
| Infliction | `DamagePlayer` `0x08021654`, `0x0802187C`-`0x080218D4` | the hit's status bits are attack bits `0x1C0` >> 6; resisted ones skipped; PlayerStatus \|= them; per status (stone, curse, poison): sound 0x198, `DisplayPlayerStatus(i)` (`0x080220F8`: spawns the status effect entity, update `0x08021CA9`, only while the timer is 0), timer := the table entry's time, the entry's sound | read |
| Status table | `0x080E1338`, 4 bytes per status | u16 time, u8 sound: poison 600 / 174, curse 600 / 173, stone 15 / 177 | read; emulator (600) |
| Countdown | `Player_Update_status` `0x08021994`, `0x08021B1C`-`0x08021B50` | every frame the curse and poison timers count down by 1; at 0 the status bit is cleared | read; emulator |
| The curse's effect | `0x08021B88`-`0x08021C0E` | while cursed: no MP regeneration (otherwise +1 MP every 64 frames, every 16 with accessory 0x29), and on frames with timer & 3 = 0 `Reduce_Player_MP(max(1, MaxMP >> 7))` | read; emulator (a drop every fourth frame) |

The Scimitar is weapon `0x13` (record `0x08505D3C + 0x13 * 28`; the QoL weapon table "13 Scimitar"); the equipped
weapon is the byte `0x02013268`.
