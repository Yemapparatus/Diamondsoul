# DiamondSoul layer: design

**Status (2026-10-19).** Implemented: every item of the list and the boss gym are in `src/` and `src-asm/diamond`,
and each passed the headless emulator smoke tests, alone and all at once (docs/DIAMONDSOUL.md "Test status",
docs/EMULATOR-TESTS.md 9b). **Nobody had play-tested them then**; since 2026-10-24 every mod offered on the site is
human-tested (the site owner's word; docs/DIAMONDSOUL.md "Test status"). This
document is the design the implementation followed; section 11 lists where the implementation differs, and
docs/DIAMONDSOUL.md describes the behaviour as built. Every item is its own switch, and the DEBUG "boss gym" (section
4) makes each fight quick to reach and retry.

**Sources.** This document combines and arbitrates the research in `docs/re/diamond/`:

| Short name | File | Covers |
|---|---|---|
| KB | `aos-kb.md`, `rom-facts.json`, `aos-symbols.json` | game facts, labels |
| RM | `room-modifiers.md` | windy/bouncy (port of Xanthus's Reprise modifiers), boss detection and gating |
| CH | `chaos.md` | Chaos fight, Spiral DVD, desperation snake |
| BS | `bosses.md` | swarms, double bosses, hard-mode Death, Graham +Speed, second Julius |
| SW | `stats-and-weapons.md` | enemy speed rolls, Graham +Speed, weapon at every boss kill |
| TS / TC | `test-strategy.md` / `toolchain.md` | boss gym, test plan / armips and templates |
| FS / TH | `free-space.json` / `taken-hooks.json` | free ROM/RAM / every Fuse and QoL write site |
| JX | `jbx.md` | JB-X (2026-11-07): the room-load site, rooms and areas, the saved kill bits, the kill path, the event and palette gates, fusecv's patch (behaviour only) |

**Legend.** **VERIFIED** = checked against the user's clean ROM (CRC32 `35536183`) by disassembly, a byte scan or by
running assembled code in the interpreter. **INFERRED** = read from code or notes, not executed. Addresses are GBA bus
addresses. The ROM checks made for this document are in section 1. `tools/re/diamond/ds-alloc-check.mjs` checks the
allocation map of section 5.

---

## 0. Summary

| List item (user's words) | DiamondSoul switch | Approach | Vanilla bytes written | Feasibility | Effort* | In the draft preset |
|---|---|---|---|---|---|---|
| Spiral DVD Chaos | `chaos.dvd` (+ Fuse `chaos=Spiral`) | frame hook moves the phase-2 core and bounces it off a box, DVD-logo style (reading A, Q1) | none | straightforward | 1 d | on |
| Desperation Snake (2nd snake under 500HP) | `chaos.desperation` | frame hook calls the game's `BoneDragonCreate` once core HP < 500, after a resource pre-check | none (v2 only: 1 BL + trampoline) | straightforward | 1.5 d | on |
| Plus or Minus speed as an optional stat randomizer | `enemySpeed` | per-entity wrapper at the update call in `UpdateEntities`; a class per enemy type from the DS RNG; `+Sp`/`-Sp` name tags | `0x08000B96` BL, trampoline, EN name pointers | moderate | 3 d | off (opt-in roll) |
| Roguelike effects for bosses: Bouncy, windy | `roomEffects.<boss>` | port of Xanthus's windy/bouncy, gated to the fight | `0x080009A0` stub (core) | straightforward | 2 d | GA, BG, Balore = random |
| Add swarms to bosses (winged skeleton, ghost, medusas) | `swarms.<boss>` | swarm director spawns a vanilla spawner with `Load_Entity` and throttles it | none | moderate | 3 d | GA, BG, Legion |
| Great Armor (with random swarm and windy/bouncy) | `swarms.greatArmor` + `roomEffects.greatArmor` | configuration only | none | moderate | - | on |
| Big Golem (with random swarm and windy/bouncy) | `swarms.bigGolem` + `roomEffects.bigGolem` | configuration only | none | moderate | - | on |
| Double Headhunter? | `doubleHeadhunter` | second instance + "last one standing" gate on `Create_BossOrb` / `SpawnSoulForBoss` | 2 BL + 2 trampolines | hard | 4 d | off (experimental) |
| Hard mode death (extra mini scythes) | `deathSickles` | rewrite two immediates in Death's state 1 | `0x080BE92E`, `0x080BE93C` | straightforward | 0.5 d | Hard |
| Legion (with random swarm) | `swarms.legion` | configuration only | none | moderate | - | on |
| Double Balore (or windy/bouncy) | `roomEffects.balore` now; `doubleBalore` later | windy/bouncy now; a double is experimental | none / as Double Headhunter | windy/bouncy: straightforward; double: very hard | 4+ d (double) | windy/bouncy |
| Graham always +Speed? | `grahamSpeed` | data in the speed module (class + Graham entity rules) | speed module's site | moderate | 1 d (after speed) | off ("?") |
| Second Julius at 500HP? | `juliusTwin` | frame hook spawns a twin, on-damaged wrappers keep one defeat script | none | hard | 4 d | off ("?") |
| Different starting weapon at every boss kill | `weaponPerKill` | frame hook diffs BossFlags, waits for a safe frame, `EquipInitialItems` | none (option: QoL literal) | straightforward | 2 d | on |
| (testing) DEBUG boss gym | `test.*`, dev builds only | teleport + loadout + flags from the frame hook | none | moderate | 3 d | never |
| (framework) core, engine, UI, link, spoiler | always with any mod | section 2 | `0x08043104`, `0x080009A0` | moderate | 5 d | - |

\* Dev-days for implementation and automated tests, not counting human play-testing.

**Since 2026-10-22** (the user's to-do list; section 11 "Restructure of 2026-10-22"): items 4 and 5 are delivered by
four boss challenges (Creaking Skull, Manticore, Great Armor, Big Golem), the generic `roomEffects` / `swarms`
switches, the Legion challenge, the Balore challenge, `grahamSpeed` and the two Death phase 2 test builds are retired,
and the DiamondSoul ruleset has 15 mods with the Symphony of the Colors palette. The table above is the original plan.

---

## 1. Contradictions between the research docs, resolved

Each row was settled by reading the ROM (commands: `node tools/re/diamond/rom-query.mjs dis|fn|bl|ptr <addr>`).

| # | Topic | Claims | ROM evidence | Resolution |
|---|---|---|---|---|
| 1 | Does Chaos set the boss-fight bit `0x0200042C & 2`? | RM 3 and `proto/room_modifiers.asm`: no set site in Chaos code, so Chaos is gated without it. CH 9: it is set at `0x080A448C`. | `FUN_080A4408` (phase-2 core create): `ldr r0,=0x42C` (literal at `0x080A44F0`), then a **32-bit** OR of `2 \| 1 \| 0x200000 \| 0x800000` at `0x080A4482`-`0x080A44A0`. The same sequence is in phase 1 at `0x080A1F72`-`0x080A1F8C` (literal `0x080A1FE4`). VERIFIED | CH is right. RM's scan matched only byte-sized ORs, so its list of 15 set sites is incomplete. The shared boss context (2.4) gates Chaos like every other boss: fight bit plus BossFlags bit 7. The bit is cleared in the core's death state at `0x080A4BB0` (CH 1.3). |
| 2 | What is Graham's state 0xF0 (`FUN_080D2BDC`)? | RM risk 9 / BS open question 2 / SW B.6: it may be a mid-fight transformation, so effects could stop and the weapon could change mid-fight. | `GrahamUpdate 0x080D5DF4` handles states 1 (intro), 3 (`FUN_080D27C8`), 0xF0, and the empty stubs 2/0xD0. In state 3, substate 0 waits for core `+0x16` bit 2, then `FUN_080D31D0` creates the **fighting body** (update `0x080D32F9`, graphics `0x081FD2C0`; call at `0x080D2806`; also called from create at `0x080D2524` when `[0x0200008E] & 0x40`). Substate 1 waits until that body (same id 0x6F, slot in core `+0x12`) has `+0x3E` bit 1 set. Then it calls `EnemyCheckDrops` and sets state 0xF0 (`0x080D2818`-`0x080D2848`). The body's on-damaged callback is `0x080D5E45` (installed at `0x080D32D6`, literal `0x080D32F4`): `DamageEnemy`, and on a kill state 0xE0 plus `+0x3E \|= 2` (`0x080D5E48`-`0x080D5E64`). State 0xF0 later calls `TeleportPlayer(0x08522C54 = room 11:23)` at `0x080D3092`. VERIFIED | State 0xF0 is the **post-kill** sequence. BossFlags bit 0 (`0x080D2DF0`) and the fight-bit clear (`0x080D2D80`) both happen after the killing hit. Room effects and swarm gating therefore last the whole fight. The QoL gear reset (its `DamageEnemy` hook, id 0x6F) fires at the body's killing hit, before bit 0 is set, so the DS weapon grant always comes after it. "The core is the intro figure and the body is the only fighting form" is the gameplay reading, INFERRED; check it once in the emulator. **Speed:** the body's update is not the enemy table's, so SW's primary classifier misses it. SW's room-wide rule already catches it; add an explicit companion rule `0x080D32F9 -> 0x6F`. |
| 3 | Can a frame hook see forced input in `0x0200001B`? | SW B.3 and TS 1.2 test `0x0200001B & 0xFC`. RM 4.3: the level bits are never visible at hook time. | `Input` `0x080008D0`-`0x080008F4`: when `[0x0200001B] & 0xFC` is set, it keeps the forced keys and reduces the byte to `& 3`. Overrides are set by room entities (doors, events), which update after the HUD slot. VERIFIED | RM is right: at hook time the test is almost always 0. The core installs RM's `SetInputOverride` stamp stub for every frame-hook mod and offers "input forced this or last frame" (2.4). The weapon module and the gym use that instead. |
| 4 | Who owns `Create_BossOrb`? | BS 5.1: one gate shared by double bosses and the weapon mod. SW B.3: the weapon mod must not hook it (it runs before the QoL reset, and Julius and Graham never call it). | BossFlags set at `0x080D6F6A`-`0x080D6F78`, before the epilogue hooks `0x080D7078` (QoL) / `0x080D7080` (Fuse). VERIFIED (SW B.2) | The weapon module diffs BossFlags from the frame hook. The orb/soul gate exists only for double bosses. The two agree because the gate holds BossFlags back until the last instance dies. |
| 5 | Swarms: copy room lists or spawn in code? | KB 3: copy the list and re-point room `+0x14`. BS 2.2: `Load_Entity` on a record built in RAM. | Fuse Double Chaos owns the Chaos list pointers; `obfPickups` encodes pickups by record address; Manticore's room has a pickup (BS 2.1). VERIFIED | Code-driven (BS). It controls timing, the boss loads its assets first, and no room data moves. |
| 6 | How does the DVD core move? | KB: drive velocity `+0x48/+0x4C`. CH: write position `+0x40/+0x44`. | The core never integrates velocity; `+0x48/+0x50` hold the spike angle and angle step (CH 1.3) | CH. |
| 7 | Desperation snake "spawned" marker | KB: a flag in DS RAM. CH: count live heads attached to the core. | Heads die with the core (CH 1.5). VERIFIED | CH's stateless count: robust to retries, reloads and Double Chaos. |
| 8 | Speed mechanism | KB / Xanthus: extra update from the frame hook, and an update-pointer wrapper for slow. SW: a BL at `0x08000B96`. | `0x08000B96` is the only update call in `UpdateEntities`; r2/r3 are dead there (SW A.3). VERIFIED | SW: one site handles both directions, and the extra run comes after the normal one, so there are no spawner double-decrements. |
| 9 | Is there BL-reachable free space? | RM 5: none in the first 4 MiB. KB / FS: the end of the French string block. | `GetStringByIndex 0x08041434` uses the French section only when `[0x020004D0] == 2`. A scan for `base + 0x4D0` (`movs rX,#0x9A; lsls rX,#3`) finds 62 reads and **no store**. VERIFIED (that pattern); runtime value INFERRED | French tail `0x081075A0`-`0x081075BF` = four fixed 8-byte trampoline slots (5.2). First emulator session: watch `0x020004D0 != 2`. |
| 10 | DS RAM layout | BS 10: swarm/double/twin at `0x0203F200`-`0x0203F27F`. CH prototype: `0x0203F200`-`0x0203F23F`. | n/a | Unified map in 2.5; the prototype offsets of RM (+0x100), CH (+0x200), speed (+0x300) and weapon (+0x340) stay. |
| 11 | DEBUG hotkeys | TS: L+R+Down = gym. CH: L+R+Down teleport, L+R+Up core HP, L+R+Left/Right DVD speed, L+R+A/B toggles. SW: L+R+Right speed toggle, L+R+Up fake kill. BS: L+R+Up boss HP. `hello_hook`: L+R refill. | n/a | One debug chord and an RAM mailbox for the Lua script (4.2, 4.3). |
| 12 | Chaos entry points | KB 6.2: update `0x080A4340`, "Chaos2_Update `0x080A49E0`". CH: the phase-2 core's update is `0x080A6ED5`, and `0x080A49E0` is its death state. | Literal `0x080A44E0` = `0x080A6ED5`, stored at `0x080A4414`; dispatcher `0x080A6ED4` (state 3 = death). VERIFIED | CH. `0x080A4340` is the enemy-table (phase-1) update. |
| 13 | What Death's hard-mode spawn is | KB: INFERRED. BS 6: a homing sickle with 1 HP and 70 % of Death's ATK that needs one affine matrix. | BS 6 (`0x080BDAF0`). VERIFIED behaviour | BS. "Mini scythe" is the in-game name, INFERRED. |

---

## 2. Architecture of the DiamondSoul layer in our app

### 2.1 Position in the pipeline

```
fuse-then-qol:  clean ROM -> Fuse -> [palette merge] -> QoL -> DiamondSoul -> [marker re-stamp] -> output
qol-then-fuse:  clean ROM -> QoL -> Fuse -> [palette merge] -> DiamondSoul -> [marker re-stamp] -> output
```

* DiamondSoul always runs **last** and reads the final ROM. Fuse's rolls (enemy stats, weapon stats, starting weapon,
  boss shuffle), the QoL code pool and the palette colors are already in place. DS reads values from that ROM (names,
  weapon records, `0x08014576`) rather than assuming vanilla ones.
* It is refused together with relink objects (`CombinedPipelineError` code `DIAMOND_WITH_RELINK`). Relinking moves
  vanilla code and data, and DS writes fixed addresses. This is the same reason as the QoL (CH 4.1).
* With IPS patches, the pre-checks (2.3) verify every site DS writes. If a "Before" or "After" patch has changed one,
  generation fails with an error naming the site and the mod; DS never applies a mod partly. The same check catches
  Xanthus's XanHook patches, which also take `0x08043104` (RM 5).
* The palette mod (Symphony of the Colors by JonataGuitar, docs/PALETTES.md) is merged before DS. DS never writes color
  words, and its pre-checks would report any overlap.
* **Interface change** (`src/engines/types.ts`, then ARCHITECTURE.md):

```ts
export interface DiamondContext {
  seed: number;                 // Fuse seed (DS RNG input)
  fuse: FuseSettings;           // e.g. startweap tier, chaos, enemystat (for pools, notes, warnings)
  qol: QolSettings | null;      // weapon bans, gear reset (weapon module)
  order: PatchOrder;
  cleanRom?: Bytes;             // trampoline pre-check, "ATK below X % of vanilla" filter
  test?: boolean;               // DEBUG build (adds the gym; never set by a race link)
}
export interface DiamondResult {
  rom: Bytes;                   // patched copy; the input is never changed
  spoiler: string[];            // "DiamondSoul ..." lines (2.9)
  warnings: string[];
  writes: { start: number; endExclusive: number; owner: string }[];   // for tests and the spoiler summary
}
export interface DiamondLayer {
  apply(rom: Bytes, settings: DiamondSettings, ctx: DiamondContext): DiamondResult;
}
```

`apply` is synchronous, deterministic and environment-agnostic. It writes a few KB plus, optionally, the marker
re-stamp (one pass over 8 MiB, about 30 ms), so it can run on the main thread in a task of its own, like the palette
step.

### 2.2 Sources and templates (the browser never assembles)

```
src-asm/diamond/                     our assembly sources (armips v0.11.0, Thumb)
  inc/ds_vanilla.inc                 vanilla labels (moved from tools/re/diamond/asm/ds_vanilla.inc)
  inc/ds_core.inc                    RAM map (2.5), hook-table indices, veneer macros, `.expect` macro
  core/   dispatcher.asm bossctx.asm input_stamp.asm spawn.asm orb_gate.asm veneers.asm
  mods/   death.asm room_effects.asm chaos.asm swarm.asm speed.asm weapon.asm doubles.asm julius_twin.asm
  debug/  gym.asm hotkeys.asm mailbox.asm
  build.json                         source -> template id, fixed slot, .area limit
tools/build-diamond-templates.mjs    runs .tools/armips through the asm-build.mjs logic (3 bases, hole
                                     extraction, re-instantiation self-check); --check compares with the checked-in output
src/engines/diamond/templates.generated.json   our own templates (hex + holes + option-block symbol offsets)
vendor/diamond-xanthus/templates.json          room_effects only (Xanthus-derived, see section 6)
```

* Template format, from TC: per output `{ site: <fixed addr> | "DS+<off>", len, hex, holes[], expect? }`. The holes are
  `{u32(ds:<label>)}`, `{u32(dsram+<off>)}` and `{bl(<target>)}`. The engine fills them from the slot table (5.1) and
  the RAM map (2.5).
* Expected vanilla instructions at each site are written as mnemonics in the source (`.expect "movs r0,#0x7F"`). The
  build assembles them into the template's `expect` field. Nothing is copied from the ROM, which matches the
  project's no-ROM-bytes rule.
* `--check` needs armips. Without it, the check is skipped with a notice. `.tools/` is not part of the repository, so
  the generated JSON is the build input.
* Public builds: `@vendor/diamond-xanthus` resolves to a stub until the permission is recorded. Room effects are then
  greyed out with a notice, the same as the existing vendor gating (ARCHITECTURE "Distribution").

### 2.3 What `apply` does

1. **Normalize** the settings (clamp numbers, drop unknown bosses). Decide which modules are needed: the core is
   needed by any frame-hook or BL mod. Hard-mode Death alone needs no core.
2. **Pre-check** the input ROM. Any failure makes `apply` throw `DiamondError` with the site and mod:
   * every vanilla site holds its `expect` instruction or word (the set `ds-alloc-check.mjs` checks, 5.3);
   * the DS block `0x087B0000`-`0x087CFFFF` is zero;
   * the trampoline slots equal `ctx.cleanRom` when it is available;
   * `0x08043104 == 0x0804306D` (no third-party frame hook);
   * for the weapon "mirror", exactly one QoL gear-reset literal match (SW B.6).
3. **Roll** each enabled mod's patch-time choices from its own DS RNG stream (2.6). Collect the spoiler lines.
4. **Write**, in this order:
   * the core and the enabled mods into their fixed slots, with holes filled;
   * the option blocks;
   * the hook table (0 for disabled entries);
   * the vanilla sites, only for enabled mods;
   * the strings and pointers (speed tags).
5. **Header** at `0x087B0000`: signature `DSOUL`, layout version, enabled-mod bitfield, a settings hash (FNV-1a of
   what was applied: the applied mods' parameters and the module-wide parameters of the shared modules in use, not
   the parameters of mods that are off; docs/DIAMONDSOUL.md "Output"), test-build flag, and a pointer to the credit
   string (6).
6. **Marker re-stamp** (if `restampMarkers`, Q14): recompute Fuse's ChecksumDisplay pairs at `0x08701400` over the
   final ROM with Fuse's own algorithm (`docs/re/combo-order.md` row "ChecksumDisplay", re-implemented in
   `tools/re/combo-oracle.js`). The naming-screen markers then fingerprint the DS settings as well.
7. Return the ROM, spoiler lines, warnings and the list of written ranges.

### 2.4 Runtime core (ROM slot `0x087B0100`, RAM `0x0203F000`-`0x0203F0FF`)

* **Frame dispatcher.** `0x08043104`, the HP-display entity's update literal, points to `ds_dispatch|1` (Xanthus's
  method; VERIFIED as the only use of `0x0804306D`, RM 2.1).
  * It calls the vanilla `HPDisplayUpdate` (`0x0804306D`) first.
  * It then runs core housekeeping, then the 16-entry hook table in a fixed order: 0 debug (test builds), 1 room
    effects, 2 swarm director, 3 double-boss spawner, 4 Julius twin, 5 Chaos (DVD, desperation), 6 weapon per kill;
    7-15 are reserved.
  * It preserves r4-r7. It runs inside `UpdateEntities` at slot 0x16: after the player (slot 0) and before the room
    entities (0x1B+). It does not run while paused or frozen (`[0x0200A074] & 1`). It runs during room transitions
    (menu state 3) and in menu code, so every module requires game state 4 and menu state 1 (RM 3).
* **Housekeeping** (`ds_core_frame`):
  * If the RAM magic `DSOL` is missing (power-on), zero all 2 KiB and write it.
  * Bump an **epoch** byte when the frame counter `0x02000000` goes back (soft reset) or the call gap is 120 frames
    or more (pause, death, reload). Modules compare the epoch to drop stale state.
  * Set an in-game flag: GameState `0x02000010 == 4` and MenuState `0x02000064 == 1`.
* **Input-lock stamp.** An 8-byte stub at `SetInputOverride 0x080009A0` (`ldr r3,[pc,#0]; bx r3; .word
  ds_input_stamp|1`). The target stores FrameCounter in core RAM, replays the four replaced instructions (the
  PC-relative `ldr r0,[pc,#48]` becomes an absolute literal load) and continues at `0x080009A8`.
  * VERIFIED: no Fuse or QoL write site nearby (5.3), nothing branches into `0x080009A2`-`0x080009A7`, and the
    vanilla body runs correctly through the stub in `rm-sim` (RM 3, 7.4).
  * It is installed whenever any frame-hook mod is on (row 3 of section 1).
* **Boss context** (`ds_bossctx`, factored out of RM 4 so room effects, swarms and doubles share it). When
  `[0x020003DC]` (the room's entity list) changes, it scans the list for a boss id with var A != 0 and maps the id to
  its BossFlags bit through an 11-entry table. Per frame it computes:
  * `fight`: GlobalFlags & 2;
  * `defeated`: the BossFlags bit;
  * `event`: GlobalFlags & 0x201;
  * `forced`: the stamp is this frame or the last;
  * `alive`: HP `0x0201327A` > 0;
  * `julius`: `0x02013266`;
  * `eligible`: all gates open;
  * `armedFrames`: consecutive eligible frames, reset to 0 by any closed gate;
  * `currentBoss`: `[0x02013220]`, set by `FUN_08034498` at fight start (BS 2.1).

  VERIFIED: on the clean ROM and two Fuse+QoL outputs, the list scan finds exactly the 12 boss rooms and ignores the
  32 common-enemy copies that Fuse's enemy rando places (RM 4.2). With row 1 of section 1, Chaos no longer needs an
  exception.
* **Veneers.** DS code at `0x087Bxxxx` cannot reach vanilla code with a BL (+-4 MiB). It calls `ldr rX,=fn|1; bl
  ds_call_rX` (TC).
* **Spawn helper** `ds_spawn(rec)` (BS 2.2):
  * calls `Load_Entity 0x0800F1FD` through a veneer on a 12-byte record in DS RAM;
  * finds the new entity by uid (`+0x37`) and id (`+0x36`) in slots 0x1B..0x48;
  * returns 0 if it did not fit.

  Uids: 0x3F swarm spawner, 0x3E double copy, 0x3D Julius twin, 0x3C reserved. They must be < 64, and boss rooms use
  at most 15 (BS 2.1). Each spawned entity keeps its own record buffer for as long as it lives.
* **Orb/soul gate** (linked only when a double-boss mod is on): section 3.11.
* **Private PRNG** for "roll on each room entry" test options: a xorshift seeded from FrameCounter. It never touches
  the game's RNG state at `0x02000008`, so drops and AI rolls are unchanged.

### 2.5 RAM state block (EWRAM `0x0203F000`-`0x0203F7FF`)

| Range | Size | Owner | Notes |
|---|---|---|---|
| `0x0203F000`-`0x0203F03F` | 64 | core | magic `DSOL`, layout version, epoch, global kill switch (debug), last FrameCounter, last GameTime, last `SetInputOverride` frame, PRNG |
| `0x0203F040`-`0x0203F07F` | 64 | boss context | cached list, boss bit/id, gates, `armedFrames`, current boss pointer |
| `0x0203F080`-`0x0203F0FF` | 128 | debug | chord counters, gym target, mailbox at `+0x70` (4.3), status bytes per mod |
| `0x0203F100`-`0x0203F13F` | 64 | room effects | RM 6 layout (prototype offset kept) |
| `0x0203F140`-`0x0203F1FF` | 192 | reserve | e.g. low gravity (Q5 option) |
| `0x0203F200`-`0x0203F23F` | 64 | Chaos | CH 5.2 layout (prototype offset kept) |
| `0x0203F240`-`0x0203F25F` | 32 | swarm director | BS 3.2 |
| `0x0203F260`-`0x0203F27F` | 32 | double bosses | spawn state, copy entity, gate flags |
| `0x0203F280`-`0x0203F29F` | 32 | Julius twin | twin entity, real Julius pointer, state |
| `0x0203F2A0`-`0x0203F2CF` | 48 | spawn records | 4 x 12-byte `Load_Entity` records (uids 0x3C-0x3F) |
| `0x0203F2D0`-`0x0203F2DF` | 16 | Julius twin: page multiplexer | added 2026-10-20 (bosses.md 8 "Graphics"; julius_twin.asm JTD_*) |
| `0x0203F2F0`-`0x0203F2FF` | 16 | Headhunter: all forms at once | added 2026-11-07 (3.17): the fight's status, room snapshot, the two copies, counters for the emulator test |
| `0x0203F300`-`0x0203F33B` | 60 | enemy speed | SW A.5 (prototype offset kept); `+0x24` the warm-up's open-gate run (2026-10-21), `+0x28` the wrapper's register save area (2026-11-07, 3.8: the stack rule) |
| `0x0203F340`-`0x0203F367` | 40 | weapon per kill | SW B.3 (prototype offset kept); since 2026-10-24 also the state its two consumers share (3.5) |
| `0x0203F380`-`0x0203F3BF` | 64 | Double Balore (both at once) | added 2026-10-19 |
| `0x0203F3C0`-`0x0203F3DF` | 32 | Double Balore (both at once): OBJ line budget | added 2026-10-19 (double-balore.md 13) |
| `0x0203F400`-`0x0203F6D3` | 724 | desperation snake v2 | static heap block for Double Chaos (CH 4.4 option 2); only with v2 |
| `0x0203F6E0`-`0x0203F6FF` | 32 | Headhunter: all forms at once: the unit multiplexer | added 2026-11-07 (3.17, the graphics fix): the page each VRAM unit holds, her gfx record, counters; +7 a harness switch |
| `0x0203F740`-`0x0203F767` | 40 | weapon per kill: the armor consumer | added 2026-10-24 (armor per kill, 3.5): its fields at the weapon's offsets |
| `0x0203F770`-`0x0203F78F` | 32 | JB-X | added 2026-11-07 (3.16): live flag, Grand Cross snapshot, status and counters for the emulator test |
| `0x0203F7F0`-`0x0203F7FF` | 16 | canary | constant pattern for the RAM-watch test |

Rules:

* DS RAM is never saved. Anything that must survive a save or load is derived from saved data, for example the
  weapon module recomputes its kill count from BossFlags.
* **The one exception** (2026-11-07, JB-X, 3.16): its 344 kill bits live in vanilla RAM that the game saves itself,
  the explored-map "visited" bits of map cells no room covers (43 bytes: `0x020001F7` + 8 * row for rows 0-38, and
  `0x02000315`, `0x02000316`, `0x0200031D`, `0x0200031E`). The game saves, loads, copies and erases them with the
  file and clears them on a new game and New Game+ (`FUN_08013404`); only the map screen reads them, and only for
  cells with a room, so the map and its percentage do not change. The claim is recorded in `layout.json`
  (`savedRam.jbxKills`; the engine never writes RAM) and checked by `ds-alloc-check.mjs` (with the clean ROM: every
  claimed cell is empty). Evidence: JX 3.
* That the range is free at run time is INFERRED. Static evidence: no code literal points above `0x02037B78`
  (FS `codeLiteralScan`), and Reprise keeps its state at `0x0203E000` in practice. The first emulator session must
  watch the canary and the magic words (section 9).

### 2.6 Seeded RNG, independent of Fuse

* `dsRng(tag)` = mulberry32 seeded with FNV-1a-32 of the UTF-8 string `"DiamondSoul/<tag>/<Fuse seed>"`, and
  `nextInt(n) = floor(u32 * n / 2^32)` (SW A.7; reference code in `tools/re/diamond/proto/sw-roll.mjs`).
* Streams: `roomEffects`, `swarms`, `chaos`, `speed`, `weaponPerKill`, `doubles`, `julius`, one per mod. Turning one
  mod on or off never changes another mod's rolls.
* Fuse's `java.util.Random` stream is never touched, so the Fuse stage stays byte-identical to aosrando.surge.sh.
* Default policy: everything random is rolled **at patch time**. That makes it fixed per seed, the same for every
  runner, and printed in the spoiler (Q4).
  * The in-ROM private PRNG is used only by "re-roll on each attempt" test options.
  * Only the weapon module's `roll` test mode uses the game's `Rand` (SW B.4).

### 2.7 Settings shape

```ts
export type DsBoss = 'creakingSkull' | 'manticore' | 'greatArmor' | 'bigGolem' | 'headhunter' | 'julius'
  | 'death' | 'legion' | 'balore' | 'graham' | 'chaos';
export type DsRoomEffect = 'off' | 'windy' | 'bouncy' | 'random' | 'both';        // 'both' = test only
export type DsSwarmKind = 'ghost' | 'wingedSkeleton' | 'medusaBlue' | 'medusaYellow';
export type DsStatus = 'untested' | 'smoke' | 'beaten' | 'tuned';                // shown next to each switch

export interface DiamondSettings {
  enabled: boolean;                                     // master switch (link: ds=1)
  roomEffects: {
    bosses: Partial<Record<DsBoss, DsRoomEffect>>;
    rerollEachEntry: boolean;                           // test: 'random' resolved in ROM on every entry
    warmupFrames: number;                               // 90
    dust: boolean; holdJumpBounce: boolean; doubleJumpCancel: boolean;
  };
  swarms: {
    bosses: Partial<Record<DsBoss, { kinds: DsSwarmKind[]; maxAlive: 1 | 2 | 3 | 4; ghostDelay: number;
                                    reserve: number; clearOnDefeat: boolean }>>;
    rerollEachEntry: boolean; warmupFrames: number;     // 120
  };
  chaos: {
    dvd: null | { speed: number /* 1/65536 px per frame, default 0x8000 */; onlyDuringSpikes: boolean;
                  flash: boolean; mirrorDouble: boolean };
    desperation: null | { threshold: number /* 500 */; snakes: 2; cue: number /* sound id, 0 = none */;
                          doubleChaos: 'none' | 'staticBuffer' };
  };
  deathSickles: 'off' | 'hard' | 'harder' | 'hardest';  // masks 0x3F / 0x1F / 0x0F
  doubleHeadhunter: null | { copyHpPercent: number /* 70 */; appearBelowPercent: number | null };
  doubleBalore: null | { copyHpPercent: number };       // experimental, hidden until researched
  juliusTwin: null | { mode: 'twin' | 'refill'; threshold: number /* 500 */; twinHp: number /* 500 */ };
  enemySpeed: null | { profile: 'mild' | 'wild' | 'plus' | 'minus' | 'allplus' | 'allminus';
                       budget: number /* 12 */; tag: 'text' | 'glyph' | 'none'; extraExcludedIds: number[] };
  grahamSpeed: 0 | 25 | 50 | 75 | 100;                  // percent; 0 = off
  weaponPerKill: null | { mode: 'byKill' | 'byBoss' | 'roll'; schedule: 'starter' | 'escalate' | 'any';
                          excludeOp: boolean; atkFloorPercent: number; countJulius: boolean;
                          own: boolean; showName: boolean; sound: boolean; qolStartGearFollows: boolean };
                          // as implemented (registry): + countGraham (2026-10-21); excludeOp and atkFloorPercent
                          // retired then (OP weapons always left out; the pool keeps vanilla stats)
  restampMarkers: boolean;                              // Q14
  test?: DsTestBuild;                                   // dev builds only, section 4
}
```

* `defaultDiamondSettings()` turns everything off.
* Presets (`src/core/presets.ts`):
  * **"DiamondSoul draft (untested)"**: CopperSoul 2026 + QoL CopperSoul + the "In the draft preset" column of
    section 0, with Fuse `chaos=Spiral` (already in CopperSoul 2026);
  * **"DiamondSoul off"**;
  * test presets ("all windy", "all bouncy", "speed allplus", ...), shown only in dev builds.
* Combined presets that include DS compare the DS settings too. Today DS is excluded from preset matching
  (SHARE-LINKS "Presets and links").

### 2.8 Share-link keys

| Key | Value | Meaning |
|---|---|---|
| `ds` | `1` | master switch (unchanged; a `ds=1` link without `dso` keeps producing an unchanged ROM) |
| `dso` | QoL byte codec (`0` + base64url, or `1` + run-length; `encodeQolBytes`) of a versioned binary layout | all `DiamondSettings` except `test`. Byte 0 is the layout version; an unknown version warns and leaves DS off |
| `dsdbg` | same codec | the test-build block. Read only by dev builds; production parsing warns "test-build link: test options ignored" |

* None of these collides with Fuse's 42 keys (`seed v logic nodupes panther backdash area boss enemy enemystat
  enemypartial weaponstat itempool weight grahm kicker startshop shopprice shopSouls soulPrice startweap startarm
  startacc startyellow souldrop souldroprate itemdroprate levelexp telestart mapassist majctr chaos eyes bigtoss
  reqallsouls soulGuaren dropOnce hidePickups noww obfPickups palette music`), the QoL's 7 (`flags st ebans sbans m h
  ch`) or ours (`q mute order ds pal xp dv`).
* Add `dso` and `dsdbg` to `DS_QUERY_KEYS`. `tests/core.test.ts` checks for collisions.
* Bump `dv` to 2 when the first DS mod ships.

### 2.9 Spoiler lines

The header gets a DiamondSoul block after the QoL summary. Only enabled mods are listed. Patch-time rolls are spelled
out, so a race spoiler is complete:

```
DiamondSoul: applied (layout 1, settings hash 3F2A19C4)
  Chaos: Spiral DVD core (0.50 px/frame, whole fight); desperation snake below 500 HP (1 extra)
  Death: sickles every 64 frames (hard-mode rate)
  Room effects: Great Armor windy, Big Golem bouncy, Balore windy
  Swarms: Great Armor Medusa Heads (blue) x3, Big Golem Ghosts x3, Legion Winged Skeletons x2
  Weapons per boss kill (by kill, starter tier): 1 Gladius, 2 L Trident (water)+, 3 Estoc, ...
  Enemy speed (mild): 0x01 Zombie +50%, 0x0F Siren -25%, ...   Graham: +50%
  Not in effect: desperation snake with Double Chaos (no work-heap room)
```

The Credits section gets one line per credited source of an enabled mod (section 6). A test build adds a first line:
`TEST BUILD (DiamondSoul debug features) - not for races`.

### 2.10 UI section

A new card, **"DiamondSoul (experimental)"**, sits after the QoL card and before Palette / Order (`src/app/components/
DiamondCard.tsx`, `data-ds="<id>"` on every control for tests). Contents:

* Master switch and a preset select (Off / Draft / dev-only test presets).
* Groups, each row with a **status badge** (`DsStatus`; every mod starts "untested") and a help tip (our own wording,
  naming the credited source):
  * **Chaos**: Spiral DVD (speed, whole fight / spikes only), desperation snake (threshold, Double Chaos policy);
  * **Boss arenas**: an 11-row grid with a room-effect select per boss and a swarm select (kinds, count). Bosses
    whose palettes cannot fit a swarm (Headhunter, Death, Balore, Julius, Graham, Chaos; BS 2.4) have the swarm
    control disabled with the reason;
  * **Boss variants**: Death sickles, Double Headhunter, Second Julius, Graham +Speed, Double Balore (hidden until
    researched);
  * **Enemies**: speed profile, tag style;
  * **Gear**: weapon per kill and its sub-options.
* **Test build** sub-card (dev builds only): gym on/off, loadout tier per stage, auto-teleport target, god mode. It
  shows a red banner. The file name gets `-DSTEST`.
* The order card's compatibility list includes the DS rules of 2.11.
* File name: `aosrand_<seed>[_(csqol)]_(ds).gba` when any DS mod is on (`expectedOutputName` too).

### 2.11 Compatibility warnings (`analyzeCompatibility`)

| Condition | Severity | Text (gist) |
|---|---|---|
| any DS mod + relink objects | error (`DIAMOND_WITH_RELINK`) | DS writes fixed addresses; relinking moves code |
| an IPS patch writes a DS site (pre-check) | error | names the site and the mod |
| fusecv's JB-X IPS (its SHA-256, or a file that writes both of its ranges) + `jbx` (`diamond-jbx-ips`, added 2026-11-07) | error | both change the end of the room loader (`0x0800F71C`), so generation would stop; fixes: remove the IPS, or turn JB-X off |
| fusecv's JB-X IPS without `jbx` (`diamond-jbx-ips-info`; also with DiamondSoul off) | note | DiamondSoul has its own JB-X (with the QoL gear reset on: every kill of the IPS's Julius resets the gear); fix: remove the IPS and turn JB-X on (DiamondSoul off with other mods saved: JB-X alone, or a second fix with the saved mods too) |
| fusecv's JB-X IPS without `jbx` + `juliusTwin` (`diamond-jbx-ips-twin`) | warning | the IPS's Julius keeps the vanilla on-damaged callback, so Second Julius takes him over and holds him at 1 HP (seen on the ruleset build); fixes: DiamondSoul's JB-X instead, or Second Julius off |
| `chaos.dvd` + Fuse `chaos=Double` | warning | two moving emitters (fusecv: Double + Spiral is undodgeable, community D13) |
| `chaos.dvd` + `chaos=Vanilla` | note | the core moves, but the attack is the 12-spike one ("Spiral DVD" expects `chaos=Spiral`) |
| `chaos.desperation` + `chaos=Double` | note | no extra snake with v1 (no work-heap room, CH 4.4) |
| swarms + Fuse `enemy != Vanilla` | note | Fuse's pickup reserve shares room slots; the swarm may stay smaller |
| boss challenges + `boss=Dead-endShuffle` | note | a modded boss can be the first one reached at level 1-2 |
| `weaponPerKill.qolStartGearFollows` without QoL gear reset | warning (option ignored) | the option needs the QoL gear reset |
| `weaponPerKill` without QoL gear reset | note | each kill still swaps the weapon |
| `enemySpeed` + Xanthus hyper-mode IPS | error (pre-check) | both double-update enemies |
| `roomEffects` + Fuse `palette`/`music`/`telestart` | none | (different sites, RM 8.1) |
| test build | warning | "not for races"; the link carries `dsdbg` |

---

## 3. Per-mod design

(As planned; section 11 says what changed. Retired as switches on 2026-10-22: 3.2 Windy / bouncy arenas and 3.6 Boss
swarms (their modules stay, written for the four boss challenges of 3.7), the Legion challenge of 3.7, 3.9 Graham
always faster, the Balore arena of 3.12, and the two Death phase 2 test builds of 3.1.)

Common to every boss mod:

* **Reaching the boss**: the gym (section 4).
* **Pass criteria** (TS 1.4):
  * at least 1 win in 5 attempts with the stage's reference loadout;
  * no damage pattern that is unavoidable and over max HP;
  * no softlock (the boss spawns, the orb and soul appear, the doors open);
  * no crash or lasting slowdown;
  * resource maxima below the limits (room slots < 46, particles < 135, affine matrices < 32, room palettes <= 4).
* **Baselines**: Fuse CopperSoul2026 + QoL CopperSoul in both orders. Chaos mods also run with `chaos=Double`,
  `eyes=RespawnClassic` and `enemystat=Random`. Swarm and double-boss mods also run with `enemy=RandomNoLimit`.
* **Boss shuffle**: test every dead-end boss (Great Armor, Big Golem, Headhunter, Death, Legion, Balore) with the
  early loadout as well as its own stage's.

### 3.1 Hard-mode Death (extra mini scythes) - `deathSickles`

| | |
|---|---|
| Interpretation | Death's first form spawns its homing sickles at the hard-mode rate or faster, without global hard mode. Global hard mode would also change player damage, drops and pickups (KB 9). |
| Approach | Rewrite the period masks in `FUN_080BE608` (Death state 1): `movs r0,#0x7F` at `0x080BE92E` (normal) and `movs r0,#0x3F` at `0x080BE93C` (hard). Hard = 0x3F, Harder = 0x1F, Hardest = 0x0F. The hard-mode immediate becomes min(option, 0x3F), so a hard-mode file never gets easier. VERIFIED sites (BS 6; `ds-alloc-check.mjs`). |
| RAM / ROM | none / none (2 x 1 changed byte). No core needed. |
| Interactions | Fuse `enemystat` raises Death's ATK, and the sickle does 70 % of it. Boss shuffle can make Death an early boss. No QoL site. Room effects combine (wind pushes into sickles). No swarm: Death holds all 4 room palettes. |
| Risks | At 0x1F/0x0F, affine-matrix exhaustion is graceful (the sickle deletes itself, `0x080BDB5A`) and lag is possible. |
| Feasibility / effort | straightforward / 0.5 d. A test-ROM builder exists (`proto/boss_death_sickles_testrom.asm`, 1-byte diff VERIFIED). |
| Human test | Gym to Death with the mid loadout. Count sickles per 10 s in form 1 (expected about 9 at Hard and 19 at Harder). Watch affine and room slots in `ds-vram-watch.lua`. 5 attempts per level. The default becomes the hardest level with at least 1 win in 5 (Q11). |

### 3.2 Roguelike room effects: windy / bouncy - `roomEffects`

| | |
|---|---|
| Interpretation | Reprise's windy and bouncy room modifiers, active only during selected boss fights. Each boss has a mode: off / windy / bouncy / random (one of the two) / both (test only). |
| Approach | RM prototype (`proto/room_modifiers.asm`, about 1.2 KB), moved onto the core: boss identity, gates and warm-up come from `ds_bossctx` (2.4) instead of its own copy. Windy and bouncy keep Xanthus's constants with the fixes of RM 2.5 (null-checked dust particle, no helper entity, `asr`, own RAM, gating). Option block: mode byte per BossFlags bit, warm-up 90, timings (RM 7.2). Random is resolved at patch time unless `rerollEachEntry`. |
| Hook / RAM / ROM | frame hook entry 1; `0x080009A0` stamp (core); RAM `0x0203F100` (64 B); slot `0x087B1000`. |
| Interactions | Fuse boss shuffle, area rando, enemy rando (common copies with var A 0 are ignored), Double Chaos and enemystat: no effect on detection. VERIFIED on 3 ROMs (RM 4.2). Chaos uses the same gate (section 1 row 1); default off. QoL gear reset, all bosses, softcore: none (a softcore reload is a long gap, so state resets). Swarms combine. Medusa petrification ends a bounce. |
| Risks | Wind or bounces during a boss intro: the stamp and the warm-up guard against this (Balore arms the fight at room load). The effect runs during the death animation until BossFlags is set (harmless). Graham: covered for the whole fight (section 1 row 2). Player-flag meanings are Xanthus's labels (rush soul, ceiling). |
| Feasibility / effort | straightforward / 2 d (factor the boss context out, reuse `rm-sim.mjs` as a unit suite). |
| Credits | Xanthus (section 6). The template lives in `vendor/diamond-xanthus/`. |
| Human test | RM 10. Per boss and mode: nothing in the antechamber, door walk-in or intro; the effect starts about 1.5 s after control returns. Dust shows the wind; cycle 5 s left, 2 s calm, 5 s right, 2 s calm. Holding jump keeps bounces at jump height. Pause / map / level-up freeze the effect. The effect stops at the kill. A reload leaves nothing stale. RAM watch `0x0203F100` (`RMOD` magic). |

### 3.3 Desperation snake (2nd bone snake under 500 HP) - `chaos.desperation`

| | |
|---|---|
| Interpretation | fusecv's idea (Discord L7221; endorsed by Jupiter, community D1): when the Chaos core drops below 500 HP, a second bone snake spawns. The core always has 3000 HP (hard-coded at `0x080A4476`; VERIFIED), so 500 is 1/6. |
| Approach | CH 4.2. For each core in state 1 with 0 < HP < 500, the frame hook counts live heads (`+0 == 0x080A5A7D`, `+0x10 == core`, state != 10). Below 2 heads it pre-checks the resources (1 particle slot, 8 room slots, a free work-heap block of at least 182 words, 2 affine matrices). Then it calls `BoneDragonCreate(core, dx, dy)` `0x080A57BD` through a veneer. The new snake reuses the core's graphics and palettes and dies with the core (CH 1.5). No vanilla code changes, so there is no relink and no QoL conflict. |
| Hook / RAM / ROM | entry 5 (shared with DVD); RAM `0x0203F200`; slot `0x087B2000` (CH: 872 B for both Chaos mods). |
| Interactions | `chaos=Vanilla/Spiral`: works. `chaos=Double`: the work heap has 127 free words, below the 182 needed, so v1 does nothing (VERIFIED arithmetic, CH 4.4). v2 (Q3) adds a BL at `0x080A57F4` to the trampoline at `0x081075B0` and a 724-byte static block at `0x0203F400`. `eyes=*`: more time under 500 HP while respawned eyes keep DEF up. `enemystat`: cannot move the threshold (core HP is fixed). QoL: not involved (the core does not use `DamageEnemy`). |
| Risks | The new snake's first phase may be unreadable: test it, and add a sound cue if needed (fusecv later made a "snake radar", L7243). The heap or matrix budget may differ in game when player souls use the heap (CH 1.6): the pre-check makes that "no spawn" instead of a crash. |
| Feasibility / effort | straightforward / 1.5 d (+1 d for v2). |
| Human test | CH 7.3. Gym to Chaos phase 2. Mailbox `bossHp 550`. Check with `ds-chaos-monitor.lua` that the head count goes 1 -> 2 exactly once, the segments follow, it dies with the core and the ending plays. Expected heap 319 -> 138 words. 5 attempts with the late loadout, alone and with Spiral. |

### 3.4 Spiral DVD Chaos - `chaos.dvd` (+ Fuse `chaos=Spiral`)

| | |
|---|---|
| Interpretation | No source uses "DVD" (CH 3.1). Leading reading **A**: during the fight the core drifts diagonally and bounces off a box like the DVD-logo screensaver, while it fires Fuse's Spiral attack. The spiral's centre then moves, which defeats the known strategy of circling a static core. Alternatives: B bouncing spikes, C bouncing orbs, D "Double" + Spiral (Q1). |
| Approach | CH 3.3. In room `0x08522BDC` (11:22), for each core (update `0x080A6ED5`, id 0x70) in state 1, add a per-core (vx, vy) to screen position `+0x40/+0x44`. Clamp to the box x 48..192, y 40..120 (inside the 4 eyes) and reflect on a bounce, with an optional white flash (`+0x2D = 8`). Default 0.5 px/frame per axis. The core has no on-hurt-player callback (`+0x7C = 0`), so touching it does no damage (field VERIFIED; effect INFERRED). DS never writes the Fuse-owned spiral constants (`0x080A45A4/B4/460C/4662`, TH). |
| Hook / RAM / ROM | entry 5; RAM `0x0203F200` (2 per-core entries); slot `0x087B2000`. |
| Interactions | `chaos=Spiral`: intended. `chaos=Double`: both cores move together; `mirrorDouble` (test only) splits them, which fusecv predicts is unfair (warning 2.11). `eyes`: independent. Enemy speed: Chaos is never rolled. |
| Risks | Camera scroll in 11:22 (256 x 256 room) and bounds need calibration. The real sprite size compared with the 16 x 16 hurtbox (`0x080A4458`). |
| Feasibility / effort | straightforward / 1 d (prototype `ch_dvd`). B: medium (BL at `0x080A5222`, spike frame recompute). C: medium (replace the homing block `0x080A53C4`-`0x080A5462`). D: trivial (write the 4 constants only under `chaos=Double`, which Fuse leaves alone then). |
| Human test | Gym to 11:22. The core moves only in state 1 and stays inside the box. Mailbox `dvdSpeed` steps 0.5 / 0.75 / 1.0 px/frame. 5 attempts each with the late loadout, then together with the desperation snake. |

### 3.5 Different starting weapon at every boss kill - `weaponPerKill`

| | |
|---|---|
| Interpretation | With the QoL "reset gear on boss kill", every kill gives Soma a **different** weapon instead of the ROM starting weapon. Armor and accessory still reset. Without the QoL reset, each kill still swaps the weapon (SW B.1). |
| Approach | SW B.3, with the fix of section 1 row 3. The frame-hook entry diffs `BossFlags & mask` (`0x9C77`, or `0x9C73` without Julius) against the kills it has handled. It resyncs on the epoch, the magic, FrameCounter or GameTime going back, or GameTime jumping (load). It grants at the first safe frame: in game, not Julius mode, no weapon entity (`0x0201311C == 0`), input not forced (core stamp), HP > 0. The grant is `EquipInitialItems(2, id)` (`0x0804B26C`), plus options: ownership := max(1, count), `DisplayPickup(123+id)`, a sound. The weapon is `killTable[k]`, where k = other counted bosses already down, from the `weaponPerKill` stream. **Mirror** (`qolStartGearFollows`): re-point the QoL routine's single literal `0x08014576` (found by pattern, SW B.6) to a RAM copy, so later QoL resets return to the current DS weapon. |
| Hook / RAM / ROM | entry 6; RAM `0x0203F340`; slot `0x087B5000` (680 B). Mirror: 4 bytes in the QoL code pool (`0x08113F14` in CopperSoul builds). |
| Interactions | QoL gear reset: the grant always lands after it (the flag is set in the kill frame, the diff runs the next frame). Graham: the QoL reset fires at the body's killing hit, and BossFlags bit 0 follows in the post-kill sequence (section 1 row 2), so the grant comes after the warp. QoL weapon bans and the seed's starter are excluded from the pool. QoL softcore: a reload resyncs and the re-kill gives the same weapon. Fuse `weaponstat`: the pool reads the final weapon records, and an ATK filter can drop duds (seed 777 drew "Onikiri--", ATK 1). Double bosses / Julius twin: the flag is set once, so the grant happens once. Gym: bumps the epoch after editing BossFlags. |
| Risks | Pickup text over the soul-name message (cosmetic; `showName` can be turned off). A missed load detection grants the same deterministic weapon (mostly harmless). |
| Revised 2026-10-21 (user's play-test of 2026-10-20) | (1) The kill index is max(other counted bosses down that are not waiting for a grant, `WR_NEXTK`), where `WR_NEXTK` = the index after the last grant since the last resync (a resync sets it to the counted bosses down). Root cause of "the same Onikiri for the first 4 bosses": the user played a -DSTEST build and reached each boss with the gym's "go", which sets BossFlags to the target's stage mask (early 0), so every early boss was kill 1. A normal game is unchanged. Pending kills survive an adopted flag edit. (2) Graham counts by a switch of his own (`countGraham`, on), like Julius. (3) The OP list is always left out (`excludeOp` retired). (4) Every weapon of the pool and the ROM's starter keeps its vanilla attack, element / heavy bits, name and icon although Fuse's `weaponstat` ran: after Fuse, those fields are restored from the clean ROM (owned ranges `weaponTable`, `weaponNames`, `weaponIcons`); the attack floor is moot (`atkFloorPercent` retired). Weapon icon ids count from 1 (tile = id - 1), as Fuse's `Fs` computes them. |
| Revised 2026-10-24 (the site owner's request) | (1) The default order is **by boss** (`byBoss`, route-dependent; by kill number before): a link carries every parameter of a mod that is on, so an older link keeps its explicit `byKill` (dv 8). (2) **Armor per kill** (`armorPerKill`, link code 27, group gear, right after the weapon in the registry; its own switch): option B of the armor study, a second consumer inside this module rather than a module of its own, so the kill detection, resync, adopt and kill-number logic are shared and there is one owner of the QoL literal. The module has two option blocks of the same layout, `wk_opts` (weapon) and `ak_opts` (armor, `0x087B5060`), and two RAM blocks (`0x0203F340`: the weapon's fields and the shared state; `0x0203F740`: the armor's fields at the same offsets). A consumer whose block is all zero (its mod off) has no mask and grants nothing, so with the armor off the weapon runs exactly as before (its regression smokes pass unchanged). The hook diffs BossFlags against the union of both masks (the "more than one new bit" rule on the union); each consumer's pending kills are the new bits in its own mask; a resync sets each kill number to its own counted bosses down; each fakeKill grants both. On a safe frame the weapon grants first, then the armor (`EquipInitialItems(0, id)`, owned counts `0x020132EF` + id); the per-consumer constants (item count, slot, record size, table, owned base, starter immediate, byte of the copy) come from a two-entry kind table chosen by the option block's address. The game keeps one HUD message (`DisplayPickupText` redraws the box at once and sets its timer `0x02000422` to 240), so the armor's name waits while the weapon's is pending and for 120 frames after the last name shown (`WR_POPGAP` `0x0203F365`), each with its own pickup sound. The mirror fills +0 (weapon) and +8 (armor) of the copy, each from its consumer when that is on with its mirror, else the ROM's starter; the literal's owner is the weapon mod when it is applied with its mirror on, else the armor mod (tested for every switch combination). The armor's pool: Fuse's `startarm` tier (Vanilla or unknown: Low; Top: High), minus the ROM's starter (`0x0801457E`, checked to be `movs r1,#imm`), the QoL armor bans and the five Top armors always; escalate = 1-3 Low, 4-6 Mid, 7+ High (by kill number the kill, by boss the boss's place among the counted bosses of a vanilla game); any = every body armor but Top. Its streams are `armorPerKill/kills` and `armorPerKill/bosses`, so the weapon tables never change when it is on. Body armor only (no accessory: the copy's +0x10 stays the ROM's). Slot 1556 B (with the review fixes below). |
| Revised 2026-10-24 (review of the armor change, the same day) | (1) **Mirror after a load, by boss and roll:** a resync set every consumer's last grant to none, so until its next grant its byte of the copy was the ROM's starter. The QoL reset runs at Julius's and Graham's killing hit (`DamageEnemy` `0x0806E256`) before their defeat scripts set the bit, so with that boss not counted it handed out the starter and nothing followed (counted: a short stretch on the starter until the grant). Now `wk_resync_last` keeps, for the armor consumer only, the armor Soma wears (`EquippedArmor`, from a u32 `WK_KIND_EQUIP` added to the kind table beside `EquippedWeapon`) as its last grant when it is its armor for a counted boss already down (roll: a pool member). By kill number nothing changes (its copy is the kill table's entry). The weapon is kept as it was play-tested (its human-tested status covers the unchanged behaviour; the weapon-only regression runs are frame-identical): a compatibility note (`diamond-weapon-reload`) covers it for by boss with Julius or Graham not counted and the mirror on, and extending the fix to the weapon (dropping the consumer check) is the site owner's decision. (2) **Pickup sounds:** the armor's sound without its name now waits in `WR_POPUP` like a name (a sound-only entry; `wk_announce` plays only the sound when `WOF_TEXT` is clear), and every pickup sound the module plays starts the gap (`WR_POPGAP`) like a name, so two pickup sounds never play in one frame (the weapon's sound without its name still plays at its grant). (3) Accepted and documented: the roll test mode draws at the kill from the core's one PRNG, the weapon first, so there the armor on changes the weapon's rolls; two armor grants within the gap (only the gym's `fakeKill`, or kills waiting together) show only the newer armor's name (a newer grant replaces a waiting popup, as for the weapon). (4) By boss the escalating tiers follow the boss's place in a vanilla game, and the armor's spoiler says so. Slot 1556 B. |
| Revised 2026-10-24 (the site owner's decision after that review) | The mirror fix (1) of the review is extended to the weapon: `wk_resync_last` runs for both consumers (the check of the option block's address at its top is gone), so a resync by boss keeps the weapon Soma holds (`EquippedWeapon` `0x02013268`, the weapon's `WK_KIND_EQUIP`; slot 2 of `EquipInitialItems` stores at player stats + 0xC) as its last grant when it is `WO_BOSS[bit]` for a counted boss already down (roll: a pool member), exactly as for the armor; by kill number nothing changes. The QoL reset after a load then returns that weapon, also at an uncounted Julius or Graham, and the compatibility note `diamond-weapon-reload` is removed. The weapon keeps its human-tested status on the site owner's word (the play-test was before this change; `test-status.json` notes it). Slot 1544 B. |
| Revised 2026-10-21 (round-2 review) | (1) The kill number is `WR_NEXTK` alone (a resync: the counted bosses down; a grant: its own + 1); the table entry is the kill number mod 12, and the engine fills all 12 entries. The max with the counted bosses down skipped entries after a gym "go" to a later stage, made the QoL reset hand out a weapon never received, and ran past the 10 filled entries (no weapon at Graham and Big Golem). A normal game is unchanged (both numbers agree there). The mirror is entry (`WR_NEXTK` + pending kills - 1) mod 12, an empty entry falls back to the last grant. (2) `DisplayPickup` drops messages while `GlobalFlags & 0x3000200` (a boss's death fade): the name and the sound wait in `WR_POPUP` for the first frame it is clear (at most 600 frames); the weapon itself does not wait. Slot 952 B. |
| Feasibility / effort | straightforward / 2 d (prototype passes 55 interpreter checks). |
| Human test | SW C.4 T-B1..T-B7. New game on a seed: kill Creaking Skull; after the orb and any swing, the weapon is kill 1's and its name pops up. Save after a kill and reload: no extra grant. With softcore, die and re-kill: same weapon. Attack through the kill: the swap waits for the swing to end. Graham: the weapon is the previous kill's until the warp (with mirror). Record wins and losses per boss with the sequence the seed gave. |

### 3.6 Swarms (generic) - `swarms`

| | |
|---|---|
| Interpretation | While a boss is alive, a vanilla spawner streams Ghosts, Winged Skeletons, Medusa Heads (blue or yellow) or (since 2026-11-06) Zombies with a capped number alive. The swarm stops, and is cleared by default, when the boss dies. |
| Approach | BS 3.2 "swarm director", on the shared boss context. Once `armedFrames >= warm-up` (120): pre-check that a room palette is free or the kind's (pointer, sub) is resident (`0x020003E0`/`0x020003F0`), and that enough room slots are free. Then `ds_spawn` a spawner record (uid 0x3F, var A = max alive, var B = mode: Ghost delay, Winged 1, Medusa 2/3) at the camera centre. Each frame, throttle by writing the spawner's `+0x30` (the vanilla spawners compare `+0x18 < +0x30`: Ghost `0x08089C42`, Winged `0x08074A1C`, Medusa `0x080937FA`, VERIFIED). On defeat: `+0x30 = 0`, then delete the children (parent link Ghost `+0x14`, Winged `+0x18`, Medusa `+0x1C`) and the spawner. The kind is rolled per seed from the allowed set. |
| Hook / RAM / ROM | entry 2; RAM `0x0203F240` + a record at `0x0203F2A0`; slot `0x087B3000` (about 350 B + 64 B options). |
| Allowed bosses | By free room palettes (BS 2.4, VERIFIED statically): Great Armor 3 free, Big Golem 2, Legion 2, Creaking Skull 1-2, Manticore (would block one post-fight enemy type). **Not**: Headhunter, Death, Balore (0 free), Julius and Graham (mid-fight graphics loads), Chaos. |
| Interactions | Boss shuffle: the swarm follows the boss. Fuse `enemy`: Fuse's pickup reserve inside `Load_Entity` also applies to our call (the swarm may not spawn: status byte). `enemystat`: swarm enemies use the rolled stats. Palette shuffle recolours them. QoL softcore: the room change resets the director. Room effects combine. Enemy speed: a `+Sp` Ghost type makes a faster swarm. |
| Risks | The spawner may be despawned off-camera: the director notices the changed update pointer and re-spawns at most twice per visit (INFERRED behaviour, emulator check). Big Golem's part loader does not check its graphics result (`0x080A8482`), so the swarm must never load before the boss; the warm-up guarantees this. Slot pressure with Legion. |
| Feasibility / effort | moderate / 3 d. |
| Human test | BS 4 plan. Gym, then with `ds-vram-watch.lua` check before the fight the free palettes (expected GA 3, BG 2, Legion 2). Then check: no swarm before the fight arms; children never exceed max alive; free room slots >= reserve; the swarm clears at the kill; orb, soul and doors work; the next room is normal. |

### 3.7 Great Armor, Big Golem (random swarm + windy/bouncy) and Legion (random swarm)

These are configurations of 3.2 and 3.6. No extra code.

| Boss (flag bit, room) | Draft configuration | Notes (BS 4) |
|---|---|---|
| Great Armor (15, 2:15 `0x085134AC`) | swarm kinds = all 4, max alive 3; room effect = random (windy or bouncy, per seed) | create `0x0808A43C` is shared with Final Guard / Shadow Knight, so no code is patched; it arms the fight at create only when var A != 0 (`0x0808A898`) |
| Big Golem (12, 3:19 `0x08514B48`) | swarm kinds = all 4, max alive 3; room effect = random | 2 palettes; loads at room entry (byte 7 = 1); large hitbox and laser, so test bouncy against it carefully |
| Legion (5, 7:37 `0x0851BFD4`) | swarm kinds = all 4, max alive 2, reserve 14 | many entities; long intro with 9 forced-input calls (the stamp and warm-up gate it) |

Human test, per boss:

1. swarm only;
2. swarm + windy;
3. swarm + bouncy;
4. a repeat with `enemy=RandomNoLimit` and with `enemystat=Random`.

Use the early loadout too (boss shuffle).

### 3.8 Plus or minus enemy speed (optional stat roll) - `enemySpeed`

**Update 2026-10-20 (the user's play test):** regular enemies only (bosses never rolled; the `includeBosses` switch is retired), faster = 115 / 120 / 125 % and slower = 75 .. 50 % speed in 5 % steps, so the classes are now k of **20** frames (the module keeps a 20-frame phase); the tag is always "+Sp" / "-Sp" (one tier; too wide: the comma, then letters of the name go; the arrow-glyph fallback is retired). Kaizo Graham's final form uses the same module at +25 % behind a final-form gate (3.9). The table below is the original design (k of 8). docs/DIAMONDSOUL.md section 3 has the current state.

**Update after the third play test (the user's requests):** Creaking Skull, Manticore, Great Armor and Big Golem, which are regular enemies and bosses at once, are rolled once per type: first only their common enemies (with a per-copy name call so the boss kept an untagged name), then, at the user's request, their common enemies and their boss together, with the same tag in the type's one name (the name call is retired). Their boss changes only through the boss gate (fight bit, no event / intro freeze / forced input) after 3 open frames in a row (the door's walk-in starts one frame after its intro freeze), never at HP 0; their parts follow the boss entity and need no class (docs/re/diamond/bosses.md 4.1). Every other boss is still never rolled.

**Update 2026-10-22 (the fourth play-test round's to-do list: "+speed 25 % to 50 % faster"):** faster = 125 / 130 / 135 / 140 / 145 / 150 % (k = 5..10 of 20 frames), slower unchanged (75 .. 50 %); the `allplus` test profile at 150 %. The tiers changed in place (no parameter or choice value added; link version `dv=6`): a type's stream draws the share first and the tier second, so the same seed and profile roll the same types faster / slower as before, with the same slower tiers. No module change (`speed.asm` caps plus at k = 20 and holds all 21 phase masks). Lag: the budget caps the count of extra updates per frame, not their cost; the measured slowdown of crowded rooms comes from the per-entity wrapper at any tier (research of 2026-10-22: a room of three Great Armors ran 68.1 % of its frames without the module, 51.3 % with every class 0, 50.6 % / 50.2 % with the armors at 125 / 150 %).

**Update 2026-11-07 (the stack rule; a reboot seen live on the site owner's stream):** every entity update is entered
exactly as UpdateEntities' own `bl CallFuncInR1` enters it: sp = UpdateEntities' sp, r0 = the entity, r1 = its update.
Until then the wrapper's full path (the frame's first room entity, classed types, rooms with a rule for untyped entities)
pushed r4-r7 and lr and then lr again before the update, 24 bytes deeper than its fast path (2026-10-22) or vanilla; the
fast path made the depth depend on the path, so an entity could be entered at two depths. Vanilla enemies that keep the
address of a stack-local animation record in `+0x68` and read it in later frames (17 call sites: Peeping Eye, Catoblepas,
Gorgon, Mimic, Stolas, Headhunter and her forms) then read the wrong stack slot: Peeping Eye read its own saved return
address and the game rebooted. The full path now saves UpdateEntities' r4-r7 and lr in the module's RAM (`SPDR_SAVE`,
`+0x28`, the block grew to 0x3C bytes) and calls every update (the normal one, the extra one, the plain call) from its
top level, sp untouched; its helpers push and pop only between updates. Nothing can re-enter the wrapper while the save
area is live: it is reached only from UpdateEntities' BL at `0x08000B96`, and UpdateEntities only from the main loop and
the debug menu (its callers' backward call graph in the clean ROM; no entity update, IRQ handler, DiamondSoul or Kaizo
Graham code reaches it; the DiamondSoul frame hooks run in the HUD entity's update, slots 0x16-0x19, which the wrapper
passes through before it touches the save area). The speeds are unchanged (the same extra and skipped updates, budget,
gates); link version `dv=10`. Checks: `tests/diamond-enemySpeed.test.ts` (the wrapper on a Thumb model over every path;
the call graph with AOS_ROM; `enemySpeed-smoke.mjs depth` in the emulator), docs/EMULATOR-TESTS.md 9g.

| | |
|---|---|
| Interpretation | An extra per-enemy-**type** roll next to Fuse's `enemystat`: faster or slower, shown in the name popup like Fuse's `+Hp,-At` (community D9; SW A.1). The alternative reading, Soma's own walk speed (`0x0801BA98`, `0x0801B0E6`), is Q9. |
| Approach | SW A.5: `0x08000B96` `bl CallFuncInR1` becomes `bl 0x081075B8` (trampoline -> `spd_entity_call`). A class byte per id gives plus (one extra update on k of 8 frames) or minus (skip on k of 8). The extra run comes after the normal one and only if the entity is still alive and the same object. The classifier needs `update == enemy table update` and HP > 0, plus companion, room-wide and exclusion rules for boss parts. There is a per-frame budget of 12 extra updates. Profiles mild / wild / plus / minus / allplus / allminus. Bosses, boss-capable ids, Quetzalcoatl, Man-Eater, Needles, Minotaur and Succubus are never rolled (SW A.6). Name tag: `,+Sp` after a Fuse-built name or ` +Sp` after a vanilla one, as a new EN string pointed to from `0x08506B38 + (605+id)*4`. Glyph fallback: font codes 147-148. |
| Hook / RAM / ROM | `0x08000B96` (4 B) + trampoline `0x081075B8`; RAM `0x0203F300` (0x3C bytes since 2026-11-07); slot `0x087B4000` (944 B in this design; 1684 B with the option block since 2026-11-07); strings in `0x087B9000+`. |
| Interactions | Fuse `enemystat`: independent roll, with the tag appended to Fuse's string. DS reads the current pointer, so this works in both orders; it is an intentional overwrite of a Fuse-owned pointer (5.3). Fuse `enemy`: per type, so placement does not matter. Fuse's logic edges that assume vanilla enemies (`f:en_v`) may get harder. QoL: none (the bestiary shows the tags). Swarm enemies inherit their type's class. Not compatible with Xanthus hyper-mode IPS (pre-check). |
| Risks | Lag (budget, exclusions), a name too long for the popup (24-26 characters; glyph fallback or no tag), AIs that break when doubled (watch list SW A.6), woodose's softlock warning (minus is capped at -50 %, never frozen). |
| Feasibility / effort | moderate / 3 d (prototype passes 55 checks). |
| Human test | SW C.4 T-A1..T-A8. 15-min smoke with allplus and allminus (lag <= 2 frames per 120). No double damage from one swing. Spawner counts never exceed vanilla. Chronomage time stop still freezes. Name popups fit. Then a mild and a wild seed to the second boss at Lv 1-3. |

### 3.9 Graham always +Speed - `grahamSpeed`

| | |
|---|---|
| Interpretation | Graham always fights at a fixed + tier (default +50 %, like Xanthus's hyper 150), whether or not the enemy speed roll is on. It is a standalone switch that links the speed module. |
| Approach | Data in the speed module (SW A.9) with the correction of section 1 row 2: `class[0x6F] = tier`; companions: the **body** `0x080D32F9 -> 0x6F` (new), hands `0x080D374D -> 0x6F`; room-wide rule for `0x0851FD70`; fireballs `0x080D5455` excluded (they get a velocity scale instead, as Xanthus did for lag); owner gate: no speed while the core is in states 1 / 0xE0 / 0xF0. Do not gate on the fight bit or BossFlags. |
| Hook / RAM / ROM | speed module only (+ about 30 B of option data). |
| Interactions | Fuse `grahm` soul check (`0x080D4CEA`) is idempotent, so doubling is harmless. The QoL gear reset still fires once, at the body's killing hit. Room effects combine. |
| Risks | Fireball lag; whether i-frames really prevent double hits per frame (SW T-A2). |
| Feasibility / effort | moderate / 1 d after 3.8. |
| Human test | Gym to Graham with the late loadout. Intro dialogue at normal speed; body, hands and fireball pattern faster; post-kill sequence at normal speed; no lag spikes. The warp to the Chaotic Realm still works with `grahm=BookSouls` and QoL all-bosses. 5 attempts. |

### 3.10 Second Julius at 500 HP - `juliusTwin`

| | |
|---|---|
| Interpretation | When Julius drops to 500 HP or less, a second Julius appears, and the fight ends when both are beaten. Alternative: a one-time HP refill at 500 HP, with no twin (`mode: 'refill'`, Q8). |
| Approach | BS 8. The frame hook finds Julius (id 0x6E, update `0x080CFED1`). When 0 < HP <= threshold and he is not in a scripted state (1, 8, 9, 11, 12, 13, 0xF0), it `ds_spawn`s a twin: var A 0 (straight into the fight, no intro: VERIFIED `0x080CFB1C`-`0x080CFBEA`), uid 0x3D, on the opposite side from the player, HP = twin HP. It then installs DS on-damaged wrappers in `+0x80` of both. The twin takes damage with its HP temporarily at 0x7FFF, so `DamageEnemy` never runs the kill branch, and is deleted with a burst at 0. The real Julius is held at 1 HP while the twin lives; after that it is untouched vanilla. So the QoL gear-reset hook (id 0x6E) and the scripted defeat run once. |
| Hook / RAM / ROM | entry 4; RAM `0x0203F280` + record `0x0203F2A0+` + the page multiplexer `0x0203F2D0` (2026-10-20); slot `0x087B7000` (1796 B since 2026-10-22). No vanilla code edit (callbacks are entity fields: on-damaged +0x80, draw +0x04; the twin's Grand Cross bit +0x14). |
| Interactions | Fuse `enemystat` scales Julius's HP (x0.5-2.0), but the threshold stays absolute (Q8). Julius never calls `Create_BossOrb`. Room effects combine. Weapon module: one grant (BossFlags `|= 4` once). |
| Risks | Julius's long scripts; the twin's interaction with the room's Julius-fight objects O2F/O30/O31; two Grand Crosses at once (gone since 2026-10-22, see below); story flags for reaching him in the gym (TS 1.3). |
| Grand Cross (2026-10-22) | The user's playtest: the twin spawns below Julius's Grand Cross line, so it cast Grand Cross on its second frame while the real Julius attacked normally. The cast is a one-shot per entity (BS 8 "Grand Cross"): decide state 2 casts when HP < `floor(table HP / 3)` and `+0x14` bit 3 is clear, then sets state 8 and the bit (`0x080D00AE`-`0x080D0144`). Built in (the user's decision, no switch, no new parameter): the spawn sets the twin's bit 3 before its first update, so it never casts and fights as a phase-2 Julius (state 6, no state-11 stagger), as it did after its cast before; and the frame hook does not place the twin while the real Julius is in state 8 or his cast is still due (bit 3 clear, HP below the option block's `JTO_GCLINE` = `floor(his HP in the final ROM / 3)`, written by the engine; 0 = unknown). Held at 1 HP, he casts at his next decision and the twin comes after the cross (about 583 frames). The real Julius keeps his one vanilla cast; no second cross graphics load (4 VRAM units). A threshold at or above the line lets the twin come first; he then casts while it stands (vanilla). `JTO_UNSAFE` keeps state 8 (unreachable for the twin). Research: BS 8 "Grand Cross" (the 2026-10-22 research's option A plus the spawn guard). Emulator re-run pending. |
| Graphics (2026-10-20) | Julius's body graphics are paged (BS 8 "Graphics": four 4 KiB pages, one shared 2-unit VRAM slot), so the twin drew from the real Julius's page (and back) whenever their frames needed different pages: the user's "serious graphical issues". No 2 VRAM units are spare in his room (Grand Cross 8-11, souls 13/12), so the module multiplexes the slot through the entities' draw callbacks (+0x04): one page per frame, queued after the updates' pages; different pages take turns frame by frame (30 Hz flicker, no scrambled tiles). Drawing only; emulator: 0 garbled frames (was 42-61 %), identical gameplay (tools/emu/scripts/juliusTwin-gfx.mjs). The twin defaults to a fixed 500 HP again (the user's decision of 2026-10-20; the share of Julius's HP is the `twinShare` mode). |
| Feasibility / effort | hard / 4 d. |
| Human test | BS 8 test plan. Mailbox `bossHp 550`. The twin appears once, mirrored, with no intro. Kill the twin: no gear reset, no EXP, the music continues, the fight bit stays on. The real Julius stays at 1 HP while the twin lives. Then the vanilla defeat: BossFlags bit 2 set, doors open. Also in reverse order. 5 attempts with the late loadout. |

### 3.11 Double Headhunter - `doubleHeadhunter`

| | |
|---|---|
| Interpretation | Two Headhunters fight at once. The fight counts as won, with one orb and one soul, only when both are dead. |
| Approach | BS 5.1/5.2. On the first eligible frame, `ds_spawn` a second Headhunter (id 0x6A, var A 1, uid 0x3E, x 208 = mirror of 304, y 192), then set its HP to the copy's percentage (default 70 %; 100 % since the user's decision of 2026-10-19). Graphics and all 4 palettes are the same pointer/sub pairs, so they are shared. **Gate:** `bl 0x081075A0` replaces `mov r7,r10; mov r6,r9` at `0x080D6EFA` (`Create_BossOrb`), and `bl 0x081075A8` replaces `sub sp,#4; movs r7,r3` at `0x080D730A` (`SpawnSoulForBoss`). Both are VERIFIED free and in reach (5.3). If double mode is active for this boss bit and another instance with HP > 0 exists, the gate returns to the caller (`pop {r4-r7}; pop {r1}; movs r0,#0; bx r1`). Otherwise it replays the two instructions and continues. That keeps the fight bit armed, BossFlags clear, the doors shut, and the QoL gear reset and Fuse BossLevels (both in the epilogue) for the last kill. |
| Hook / RAM / ROM | entry 3; 2 vanilla BLs + 2 trampolines; RAM `0x0203F260`; slot `0x087B6000` (about 250 B). |
| Interactions | Boss shuffle: the copy follows the boss. Fuse `enemy`: the reserve may refuse the copy (status byte). `levelexp=BossLevels*`: once. QoL softcore: the copy re-spawns each visit. Weapon module: one grant. |
| Risks | Unknown two-instance behaviour: the 3 create-time helpers are duplicated; her death clears IWRAM `0x03002CB0` bit 0x400 (BG2?) at the first death; music restarts; particle and affine pressure. That the dying instance keeps HP <= 0 until it calls `Create_BossOrb` is INFERRED. |
| Feasibility / effort | hard / 4 d; experimental. |
| Human test | BS 5.2 plan. Watch particles (< 135) and affine matrices (< 32). Kill one: no orb, no soul, doors shut, music on, background intact. Kill the second: exactly one orb and one soul, doors open, BossFlags bit 4. Repeat with softcore death and reload. |

### 3.12 Double Balore, or windy/bouncy - `roomEffects.balore` now, `doubleBalore` experimental

| | |
|---|---|
| Interpretation | The user allows windy/bouncy instead of a double. |
| Now | `roomEffects.balore = random` (3.2). Balore arms the fight at room load (`0x080B5C64`, VERIFIED), so the stamp stub must stay on: `BaloreCutscene 0x080B6880` forces input. |
| Double (later) | Same gate as 3.11. The copy is spawned with var A 0 after the cutscene has created the real body (`GetRoomEntitySlot(0x080B5DC1)` at `0x080B6A40`). Very hard: a screen-sized 3-part body anchored on the room centre, horizontal flip unknown, heavy affine use (BS 5.3). |
| Effort | windy/bouncy: part of 3.2. Double: 4+ d of research before an estimate is possible. |
| As built (2026-10-19) | The spike (docs/re/diamond/double-balore.md) showed two at once crash the game (the copy's first hand: `LoadPalette` -1 unchecked) or need five workarounds and fill every room slot in phase 2. Built first: **Double Balore (second round)**, `doubleBalore`, its own experimental switch: when the first Balore has faded out (death substate 5), the palette rows a fresh Balore asks for are reset, his hidden hands retired and a var A 0 Balore (uid 0x3C) spawned on his spot with a share of his HP (50 %; 100 % by default since the user's decision of 2026-10-19); the first is deleted on entering substate 6, before his reward calls, so only the second rewards. Frame hook 9, slot `0x087B6800`, RAM `0x0203F270`; no vanilla site, no gate. Combinable with the windy / bouncy challenge. Emulator smoke-tested (double-balore.md 10). |
| As built (both at once) | Later the same day, as its own experimental switch next to the second round (never on together): **Double Balore (both at once)**, `doubleBaloreTogether` (registry `design: '3.12'`). A var A 0 copy (uid 0x3C) the frame after the first body appears, both entering together, mirrored placement, hand anchors tied to each body; palette guards at Balore's five `LoadPalette` calls and four fades (shared entries per role, never -1; a fade of one never fades the other; a dying one moves to a free hand entry, never the attack entry); the first one to die deleted at his reward substate (one orb, one soul). Phase 2 of both at the game's own rate (the user's request of 2026-10-19; double-balore.md 12): each Balore on his own beam schedule, hidden fists retired, his four phase-2 room spawns take particle slots when the room runs short (0 failed spawns), the purely visual embers thinned while both are up, the beam hum kept for the last beam; the OBJ line budget (double-balore.md 13): the game loop's `Sprite_Update` call fits the shadow OAM to the per-scanline sprite budget while both are up (sprites wholly off the view disabled, generic particles and then flares left out of a frame where a scanline is still over, floor flames reversed on odd frames when they overflow by themselves). The copy at 100 % HP by default; the turn-taking throttle stays as a test-only parameter (off by default). Frame hook 10, slot `0x087BD000` (0x1800), RAM `0x0203F380` and `0x0203F3C0`, seventeen vanilla BLs to six trampolines (5.2, 5.3). Emulator smoke-tested (double-balore.md 11-13), not human-tested. |
| Human test | 3.2 per mode (intro, cutscene, then 1.5 s grace). |

---

### 3.13 Legion: tough corpses, early lasers - `legionCorpses`

| | |
|---|---|
| Interpretation | The user's Legion idea of 2026-10-21: instead of a swarm or an arena effect, change the corpses Legion's shell drops and bring all three laser arms out at the first shell break. After the cap measurements (bosses.md 4.2) the user chose: cap unchanged (four), corpse HP 500, early lasers. |
| Approach | Three vanilla sites, templates with EXPECT, no code. Corpse HP: the create function's `movs r0,#200; strh` (site `0x0809F3BE`, 16 bytes: the attack-byte copy packed into three instructions to make room for `movs r0,#hi; lsls #8; adds r0,#lo`). Early lasers: the gates of arms 2 and 3 in Legion's main update (`cmp r0,#15; bne` at `0x0809CE0C` / `0x0809CEC0`) become `cmp r0,#0; beq` like arm 1. |
| Hook / RAM / ROM | none / none / none (three sites, 24 bytes). |
| Interactions | Fuse and the QoL never write the sites (fuse-rom-usage.json, qol-writes.json; checked on CopperSoul2026 and the DiamondSoul base). Fuse's enemy stats change Legion's HP, not the corpses' (their HP is the immediate). Combinable with the Legion challenge (swarm, arena effect), but that adds room entities and lag. |
| Risks | Lag: three arms (18 segments) plus three shell pieces plus four corpses, measured at 6 % lag frames on the DiamondSoul ruleset; the game's final phase (three arms, no shell, no corpses) has none. Corpses at 500 HP stay at the cap for longer. |
| Feasibility / effort | easy / done 2026-10-21; experimental. |
| Human test | DIAMONDSOUL.md "Legion: tough corpses, early lasers". |

### 3.14 Curse damage - `curseDamage`

| | |
|---|---|
| Interpretation | The site owner's request of 2026-10-25: a setting for how much damage Curse attacks (Siren, Muramasa) do, "currently 25 %": only Soma's attacks, 1 % to 50 % in steps of 1 %, set or rolled per seed; the DiamondSoul preset keeps the game's value. The 25 % is a share of the Curse-weak enemy's current HP added to the hit (stats-and-weapons.md E). |
| Approach | One vanilla site (`0x0806B93A`, the bonus in `CalcDamageToEnemy`): a BL to a trampoline (`0x08107550`, the text of French string 0x783; scratch r0) and a 36-byte routine that returns HP * percent / 100 with the BIOS divide; the percentage in a 4-byte option block. At 25 % nothing is written. |
| Hook / RAM / ROM | none / none / slot `0x087BC400` (0x100, inside the reserve; 36 bytes used), one site (8 bytes), one trampoline (8 bytes). |
| Interactions | Fuse and the QoL never write the site or the trampoline (ds-alloc-check). Fuse's weapon and enemy stat options decide which attacks have the Curse element and which enemies are weak to it; the mod only changes the share. Independent of every other mod. |
| Risks | 50 % makes Curse weapons very strong against Curse-weak enemies (two hits take three quarters of the HP); that is the setting's purpose. The divide runs once per Curse hit on a Curse-weak enemy. |
| Feasibility / effort | easy / done 2026-10-25. |
| Human test | DIAMONDSOUL.md "Curse damage". |

### 3.15 Curse of Scimitar - `scimitarCurse`

| | |
|---|---|
| Interpretation | The site owner's request of 2026-10-28: "any time the player is holding Scimitar they are permanently cursed (same curse given by ectoplasm) until they replace the Scimitar". Holding = equipped. The curse is the game's curse status (stats-and-weapons.md F). |
| Approach | Frame hook 11 only: the equipped weapon read every frame; the game's own curse steps (DamagePlayer's) when held and not cursed; top-ups of 512 frames below 64 (a multiple of 4: the MP drain runs on frames with timer & 3 = 0); timer 1 when it goes, so the game's countdown ends it. |
| Hook / RAM / ROM | hook 11 / `0x0203F2E0` (0x10) / slot `0x087BC500` (0x100, inside the reserve; 204 bytes used). No vanilla site. |
| Interactions | Every way the Scimitar is equipped counts (equip menu, Fuse's starting weapon, the QoL gear reset, a weapon per kill). An enemy's curse taken while holding it ends with it. Julius's game is skipped. Independent of every other mod. |
| Risks | An Uncurse Potion is spent for one frame of relief (the rule's intent). The curse's sound plays again after each such cure. |
| Feasibility / effort | easy / done 2026-10-28. |
| Human test | DIAMONDSOUL.md "Curse of Scimitar". |

### 3.16 JB-X - `jbx`

| | |
|---|---|
| Interpretation | The site owner's request of 2026-11-07: fusecv's JB-X patch for Fuse (`aos_jb-x.ips`, "Julius Belmont - X", after Metroid Fusion's SA-X: Julius hunts the player) as a DiamondSoul mod of our own. The owner's decisions: one mod, our own code, credit to fusecv for the idea and the original patch, nothing of the patch shipped; the patch's spawn (a spawner on every room load, Soma's spot noted 30 of its updates later, Julius there 120 updates after that, no intro); a parameter `mode` (frozen order): `everyRoom` (the default: every room but the boss and warp rooms; cutscene, save and transition rooms stay), `roomPerArea` (one room per area, rolled per seed), `oneArea` (one area, rolled per seed: he cannot leave it); the rolled modes pick from the rooms that are no boss, cutscene, warp or transition room (save rooms stay in); 13 areas, the 12 sectors and the Underground Cemetery, the Chaotic Realm included; a kill ends him with the common enemy death effect and keeps him out of that room (of that area in the one-area mode) for the rest of the seed, across a save and a load, cleared on a new game; no QoL gear reset. |
| Approach | An 8-byte stub at the end of `LoadRoomEntities` (`0x0800F71C`, after the room's entities are created; no trampoline) into `jbx_load`: the room's index in the game's room list (one array of 343 pointers; the position of `0x02000088` in it), its allowed bit (a patch-time bitmap per mode) and its saved kill bit, then a spawner in a room slot (0x1B-0x48, deleted on every room change). The spawner counts its own updates, only while no event runs (`GlobalFlags & 0x201`); at 150 it becomes Julius (`JuliusBelmontCreate`, var A 0) once a room palette slot holds his palette or is free. The create's fight bit, current boss and `0x0200A074` bit 1 are restored at once, also after a failed create; his on-damaged callback becomes ours (`DamageEnemy`'s steps without its HP <= 0 end; his vanilla hurt reaction for a hit he survives). A lethal hit holds him at 1 HP, marks the kill, sets his bestiary bit and removes him at a safe state with the common enemy death effect; GlobalFlags 0x1000 (Grand Cross) is cleared after him when he set it. Patch time (`mods/jbx.ts`): the room list and the room tags from the final ROM, the rolls (`jbx/room/<area>` for each of the 13 areas and `jbx/area`, both always drawn), the option block, the stub, the spoiler; a ROM whose Julius, his on-damaged code or his palette literal is not the game's is refused (`MOD_PRECHECK`). Research: JX. |
| Hook / RAM / ROM | no frame hook (hook index 12 is its bit of the core's hook-off mask, as enemySpeed's 7; the core's global kill switch also stops it) / `0x0203F770` (0x20) / slot `0x087BC600` (0x800, inside the reserve; 1588 bytes used, 0xB0 of them the option block `jbx_opts` and 32 his name string), one site (8 bytes) and with his own stats three more (two 8-byte stubs, one string pointer), no trampoline; plus 43 bytes of saved vanilla RAM claimed (2.5, `savedRam.jbxKills`). |
| Interactions | fusecv's IPS writes the same site: refused (`SITE_CHANGED`) and named on the page (`diamond-jbx-ips`, 2.11). Second Julius takes over only a Julius with the vanilla on-damaged callback, so never ours, and the real Julius's room 5:6 is a boss room. The QoL gear reset (inside `DamageEnemy`) never runs for him; the weapon and armor per kill key on BossFlags, which his kill never sets; the boss challenges' gates read the fight bit, which is restored. Fuse: its always-on bounded ground snap bounds his create's grounding; the enemy randomizer never places 0x6E, and its pickup reserve takes room slots first (a full room has no spawner); rolled enemy stats give him a roll of his own (below); the Cemetery list is a constant, so door and area randomization keep the areas. The gym's B holds new spawners, and its target rooms (in front of the boss doors) get him in the every-room mode. Julius mode is not left out (as with fusecv's patch). |
| His own stats (2026-11-10) | The owner's request: the reveal of Julius's rolled stats belongs to his fight in the Floating Garden, and a JB-X Julius read from the same enemy record 0x6E showed them rooms earlier. Of the two offered ways (a roll of his own, or the game's stats) the first was taken; the game's stats are one line away (`JBX_BASE_STATS` as the record instead of the roll). Only when the run's Fuse settings roll the enemy stats (`enemystat` Random / RandomElementOnly); otherwise nothing is written and the ROM is the one before. Patch time: `jbxStatsRoll` (Fuse's boss rules re-implemented on the game's Julius: HP 6000, attack 95, defence 80, resist 0x0FE0; stream `jbx/stats`, nothing of Fuse's stream, so independent of the Garden's roll and not forced to differ from it), a private 0x24-byte enemy record at `jbx_opts + 0x8C` with flag `JBF_OWNSTATS`, his name string ("JB-X" and Fuse's kind of tags, at most 32 bytes) behind string 0x68F's pointer, a second spoiler line. Run time: his create copies the record's HP, attack (`+0x1C`) and defence (`+0x3D`) to the entity; `jbx_calc_hook` (site `0x0806B7F4`, `CalcDamageToEnemy`'s record lookup) gives his record for weaknesses and resistances and shows his name popup once; `jbx_gc_hook` (site `0x080D00B4`) gives it for the Grand Cross line (HP / 3). Both key on his on-damaged callback, so the Garden's Julius and Second Julius's twin keep the table. A JB-X kill then leaves Julius's bestiary bit alone (the Enemy Data page reads record 0x6E; confirmed by the owner on 2026-11-10): a deliberate change from "his bestiary bit is set" above, which still holds without own stats. No parameter, no link change, no data version change. |
| Risks | He appears on Soma's spot of 30 updates after entering, so a Soma who did not move takes his contact damage at once; at level 1 one hit took 149 HP in a probe (the mode's purpose; experimental). A room whose four palettes are in use has no Julius (the first visit of the opening room 0:0, some rooms with four enemy palettes). Between the lethal hit and the removal (at most the rest of a Grand Cross) he still acts. On a ROM without Fuse (test builds only) the create's unbounded grounding could hang above a bottomless column (as with fusecv's patch). The kill bits live in the save file, so a file played on another JB-X ROM keeps its kills. Julius mode and Boss Rush are untested. |
| Feasibility / effort | medium / done 2026-11-07, his own stats 2026-11-10 (unit tests; emulator smoke-tested, EMULATOR-TESTS.md 9e); experimental. |
| Human test | DIAMONDSOUL.md "JB-X". |

### 3.17 Headhunter: all forms at once - `headhunterForms`

| | |
|---|---|
| Interpretation | The site owner's request of 2026-11-07: one Headhunter in each of her three forms (the lady, the flying hag, the lizard; entity +0x18 = 1, 2, 3) fights at the same time, each with a single bar, no change into the next form; one orb, one soul and the usual rewards once all are dead. The owner's answers: its own switch (not a mode of Double Headhunter), each form's HP a share of her HP (10-100 %, default 100), the forms spread out and all there right after her intro, EXP only from the last death (as in the normal fight). Double Headhunter is off while it is on (registry `excludedBy`). |
| Approach | BS 5.4. No frame hook. (1) A BL at her intro's end (`0x08081FD8`, her AI's substate 0 when the intro reports done: `movs r0,#1; strb r0,[r7,#0x18]`): the original replays the two instructions and, in the same frame, `ds_spawn`s two copies (uid 0x3D at the first spot of 368, 208, 144, 272 that is 64 px from Soma, uid 0x3E at the next; var A 1, y 192), each with intro step 4, her share of the HP (the original cut to it too) and the change into her form started as her damage handler `FUN_08083AC4` starts it: form 1 left = state 0, substate 6, animation 0x19, `SpriteAnimate`, the head particle `FUN_08084760(ent, +-0xE0000, 0xFFD70000, 0)`, sound 0x1C5; form 2 left = form byte 2, substate 20, sound 0x1D3; both + 20 attack while `[0x020004CC] & 3` (the handler's own bonus). (2) A BL in the damage handler where it reads her form at HP <= 0 (`0x08083AE2`): while this fight has a copy, every Headhunter gets the death path: form 3 returned (EnemyCheckDrops = her EXP) when no other Headhunter has HP > 0, else a jump to `0x08083BA6`, the same path right after EnemyCheckDrops. (3) Double Headhunter's gate sites (`Create_BossOrb` `0x080D6EFA`, `SpawnSoulForBoss` `0x080D730A`, trampolines `0x081075A0` / `0x081075A8`) with this module's own copy of the gate (hold her bit 4 while another Headhunter is up or dying before her reward point; a held death puts the shelf of heads and her event bit back). Seen in the emulator first (bosses.md 5.4): a form-1 Headhunter put straight into her death state dies like the last form; a copy put into substate 20 changes from the lady into the lizard. (4) The site owner's play-test of 2026-11-07 ("only the phase 1 version actually has any movement or behavior, the other two are frozen, and phase 2 has messed up graphics"): her create also builds three head helpers (update `0x08083FD1`, +0x14 her, +0x20 type 0-2); the helper of form t+1 waits until her form is t+1, runs once, bumps her substate at its end and deletes itself. A copy started past a form kept that form's helper, which fired at the wrong time (the hag left her wait in substate 9 early and her own helper then pushed her into the empty substate 13: frozen). Right after each copy's create the helpers of the forms it skips are deleted (`DeleteEntity`, as a helper deletes itself). (5) Graphics (the owner chose flicker over fewer forms): her graphics `0x08118F00` are paged, one VRAM slot of two sub-slots, sub-slot 1 swapping pages 1-3, and the hag (page 1) and the lizard (page 2) both need it. A page is 4 units of 2 KiB (VRAM mode 1, 2D tiles: unit u = the page's rows 32u..32u+31; a frame part's rows are its bytes +5 / +7). Every sprite drawn from her slot draws through `hhf_draw` (entity +0x04; the scan of a frame wraps new ones); once a frame it decides the page each unit holds at the next VBlank and queues the units that change (the game's VBlank copy list, `FUN_080016D0`, 4 copies a unit as `FUN_0803A8C8`): new sprites' units first, then the units the wrapped sprites drew from in the frame before; two pages that want one unit take turns (`flicker`: every frame, or every second frame); a sprite drawn from a unit that holds another page skips that frame. A BL at `FUN_0803EEFC`'s whole-page load (`0x0803EFE2`, `bl 0x0803AA20`) holds the game's own loads of her slot back while the multiplexer runs, and her record's page byte for sub-slot 1 stays 0xFF meanwhile, so the game loads the whole page again once it stops. A first version swapped whole pages (8 KiB a turn): about 100 more lag frames in 1200 than the garbled fight; per unit it is 2 KiB a unit that changes. |
| Hook / RAM / ROM | no frame hook, no hook bit / `0x0203F2F0` (0x10: status, room snapshot, the copies, counters for the emulator test) and `0x0203F6E0` (0x20: the unit multiplexer; +7 a harness switch) / slot `0x087BF000` (0x1000 since the graphics fix; 2096 bytes used, 0x18 of them the option block `hhf_opts`), three sites with trampolines `0x08107538` / `0x08107540` / `0x08107530` (scratch r3) and the two gate sites with their trampolines (shared with Double Headhunter: never both in one build). Spawn records of uids 0x3D (Second Julius's, Julius's room only) and 0x3E (Double Headhunter's). |
| Why not Double Headhunter's module | Its slot, frame hook and gate would have served (and saved the module's own gate code), but any change of its bytes changes the ROM of every link with Double Headhunter on, which needs a `dv` bump (docs/SHARE-LINKS.md) and a warning on every older link with DiamondSoul options; a module of its own keeps Double Headhunter byte-identical and needs no bump. |
| Interactions | Boss shuffle / door randomizer: she is always in 4:11; Fuse's stat randomizer: the share of the HP in this ROM (1113 and 399 seen). `levelexp=BossLevels*`, the QoL gear reset and the weapon / armor per kill: once, at the last death (Create_BossOrb's epilogue and BossFlags wait). Julius mode: no copies, her vanilla forms. The DiamondSoul ruleset turns Double Headhunter on: with this switched on too, Double Headhunter is off. |
| Risks | Both copies are made in one game frame (6 to 8 frames: one hitch at the start). The first two deaths flicker the shelf of heads before it is put back (as Double Headhunter). A refused copy is not retried (with 46 room slots, at most 18 were in use). Three Headhunters' projectiles: at most 77 of 135 particle slots and 12 of 32 affine matrices were seen. Slowdown: the unit copies cost time; in the emulator (Soma idle, 1200 frames) the fight lags in 105 frames with turns every frame and 62 with turns every second frame (23 with the multiplexer off, garbled), on two DiamondSoul ruleset builds 85 / 73 (67 off) and 144 / 91 (51 off). The flicker itself: the hag and the lizard are each shown about every second frame (or in pairs of frames) wherever their units overlap, which is most of the time. Beatability unknown (experimental). |
| Feasibility / effort | medium / done 2026-11-07, fixed the same day after the owner's play-test (frozen copies, garbled graphics; unit tests; emulator smoke-tested and graphics-checked, EMULATOR-TESTS.md 9f); experimental. |
| Human test | DIAMONDSOUL.md "Headhunter: all forms at once". |

## 4. DEBUG boss test start ("boss gym") and automated testing

### 4.1 Test builds

* Only dev builds show the Test build sub-card (`import.meta.env.DEV`, like `?devrom`).
* A test build:
  * sets the header flag;
  * links `debug/*.asm` into slot `0x087B8000` and hook entry 0;
  * names the file `..._(ds)-DSTEST.gba`;
  * puts a banner line in the spoiler;
  * writes `dsdbg` into the link.
* A production build ignores `dsdbg` with a warning. Test builds are never valid race ROMs.

### 4.2 In-ROM controls (one chord, no conflicts)

Hold **L+R for 30 frames** to arm the chord (sound cue). While L+R stay held:

| Key | Action | When |
|---|---|---|
| Left / Right | previous / next gym target. The target's name pops up (`DisplayPickup`, enemy name string 605+id) | any time in game |
| Down | **go**: apply the loadout and boss flags of the target's stage, bump the epoch, teleport in front of the target's door | not during a fight (`fight` bit), not while input is forced |
| Up | set the current boss's HP (`[0x02013220]` `+0x34`) to the target's test value (Chaos core 550, Julius threshold + 50, Death form 1 end, ...) | only during a fight |
| A | refill HP/MP | any time |
| B | global DiamondSoul kill switch (all DS effects off/on, for side-by-side comparison; sound tells the state) | any time |

* Select and Start are never used. Fuse `telestart` uses L+Select, the QoL Doppelganger uses Select, and Start
  pauses (the hook does not run while paused).
* Holding L+R also triggers whatever those buttons do in game (backdash, guardian). That is accepted in test builds.
* The per-mod prototype hotkeys (chaos, speed, weapon) become mailbox commands.

### 4.3 Mailbox for the mGBA Lua scripts

RAM `0x0203F0F0`: u8 command, u8 arg0, u16 arg1, u32 arg2. The core executes it on the next in-game frame and clears
it. `tools/re/diamond/emu/ds-boss-test.lua` gets console helpers:

* `ds.gym('death', 'mid')`
* `ds.hp(550)`
* `ds.toggle('dvd')`
* `ds.dvdSpeed(0xC000)`
* `ds.fakeKill()` (weapon module: next kill without touching BossFlags)
* `ds.god(true)`

The commands write the mailbox only; the scripts otherwise stay read-only.

### 4.4 Targets (computed by the engine from the final ROM)

* Per boss, the engine finds every door record whose destination is the boss room. Its source room is an
  antechamber. The player stands about 40 px from that room's boss door (special object 2 with var B = the boss bit),
  on the room side (TS 1.2 step 3).
* This must be computed after Fuse, because boss shuffle, area rando and door rando rewrite door records (KB 6.1).
* Julius: inside his room 5:6. Chaos: directly into 11:20 or 11:22. The core spawns without a flag check (CH 1.1,
  VERIFIED), using the same `TeleportPlayer` call as the vanilla hand-over.
* The teleport itself follows Fuse's telestart recipe: room pointer to `0x020003F8`, `x | y<<16` to `0x020003FC`, 0 to
  `0x02000400`, then 8 to `0x02000064` (KB 5, VERIFIED).
* The x/y offset is calibrated once per boss in an emulator (open item, section 9).

### 4.5 Loadouts

Tiers early / mid / late / weak (TS 1.4), editable in the Test build sub-card and written to the debug option block:

* weapon, armor and accessory: owned count, then `EquipInitialItems`;
* red, blue and yellow souls;
* ability-soul bits;
* level: XP, then `Player_Level_Up 0x08033CAC` until it returns 0, so Fuse's `levelexp` curve applies;
* BossFlags: earlier-stage bosses set, the target's bit cleared;
* a HP/MP refill.

Graham with QoL all-bosses needs every pre-Graham bit (0x9C72) set. After a gym jump the epoch bump resynchronizes
the weapon module (its BossFlags diff) and the per-visit spawn states.

### 4.6 Logging and status

* `ds-boss-test.lua` logs one CSV line per attempt: boss, result, seconds, hits, damage, lowest HP, boss HP left.
* `ds-vram-watch.lua`, `ds-chaos-monitor.lua` and `ds-sw-monitor.lua` report resources.
* The user pastes results into `docs/re/diamond/tests/<mod>.csv`.
* The status badge in `src/engines/diamond/status.ts` moves from untested to smoke, beaten and tuned.

### 4.7 Automated testing that is realistic

| Tier | What | Needs |
|---|---|---|
| A (now) | `tools/build-diamond-templates.mjs --check` (template self-check); the Thumb interpreter suites `rm-sim.mjs` and `sw-sim.mjs`, plus new `core-sim`, `ch-sim` and `bs-sim` on the assembled bytes; `ds-alloc-check.mjs`; vitest on real pipeline outputs (`AOS_ROM`): DS master on with every mod off gives **byte-identical** output; each mod alone writes only its allocated ranges (diff against 5.1-5.3); all mods on: no overlap, deterministic; both orders; palette on; share-link round trip; pre-check refusals (XanHook-style IPS, relink) | nothing new |
| B (built: docs/EMULATOR-TESTS.md) | headless libmgba harness from official mGBA source, built with the installed CMake/MSVC (TS 3). Boot each test ROM, jump to every gym target with god mode, scripted and seeded-random inputs. Fail on PC outside ROM/IWRAM, a stalled frame counter, slot high-water marks over the limits, DS canary or magic damage, or `0x020004D0 == 2`. Writes a JSON report over the matrix mods x bosses x baselines | user approval to download the mGBA source (a few MB) and about 0.5 GB of build output |
| C | human beatability (TS 1.4) | the user and testers |

Tier B proves "boots, runs, no crash, softlock or exhaustion, the boss can be killed by a bot". It turns the INFERRED
RAM and language-word facts into VERIFIED ones. Only tier C proves human beatability.

---

## 5. Free-space and hook allocation map (all mods on, test build included)

Checked by `node tools/re/diamond/ds-alloc-check.mjs [--rom <clean ROM>]` (2026-10-18: **OK, no conflicts**):

* every range below against all 34,027 Fuse write ranges (136 traced configurations, `docs/re/fuse-rom-usage.json`);
* against all 30 QoL variants including EVERYTHING (`docs/re/qol-writes.json`);
* BL reach;
* trampoline alignment;
* the expected vanilla instruction at every site;
* a zero DS block.

### 5.1 DiamondSoul ROM block `0x087B0000`-`0x087CFFFF` (128 KiB, VERIFIED zero; FS)

Every slot is fixed, so addresses do not depend on which mods are on. Prototype sizes are in brackets.

| Slot | Size | Content |
|---|---|---|
| `0x087B0000` | 0x100 | header: `DSOUL`, layout version, enabled-mod bitfield, settings hash, test flag, credit-string pointer |
| `0x087B0100` | 0xF00 | core: dispatcher, hook table (16 words), housekeeping, boss context, stamp target, veneers, `ds_spawn`, orb/soul gate |
| `0x087B1000` | 0x1000 | room effects [0x48C] + option block (Xanthus-derived) |
| `0x087B2000` | 0x1000 | Chaos: DVD + desperation [872 B] |
| `0x087B3000` | 0x1000 | swarm director [~350 B + 64 B] |
| `0x087B4000` | 0x1000 | enemy speed / Graham [944 B] |
| `0x087B5000` | 0x1000 | weapon per kill, and since 2026-10-24 its second consumer, armor per kill (`ak_opts` at `0x087B5060`) [1544 B since 2026-10-24 (1556 B before the weapon's after-load fix); 952 B since 2026-10-21; 680 B at first] |
| `0x087B6000` | 0x1000 | double bosses [~250 B] |
| `0x087B7000` | 0x1000 | Julius twin [~350 B] |
| `0x087B8000` | 0x1000 | DEBUG gym, chord, mailbox [~1.5 KB est.; CH debug 460 B] (test builds only) |
| `0x087B9000` | 0x3000 | strings: speed-tagged enemy names (<= 113 x 32 B) from `0x087B9100`; `0x087B9000`-`0x087B90FF` unused (the first, 256-byte credit slot, which was too small: review finding DS-BYTES-1) |
| `0x087BC000` | 0x400 | in-ROM credit text (header pointer; licence-relevant credits first; refused, never cut, when too long) |
| `0x087BC400` | 0x100 | Curse damage [36 B] (added 2026-10-25, 3.14) |
| `0x087BC500` | 0x100 | Curse of Scimitar [204 B] (added 2026-10-28, 3.15) |
| `0x087BC600` | 0x800 | JB-X: code, option block `jbx_opts` and his name string [1588 B] (added 2026-11-07, 3.16; 0x400 was too small; 0x600 until his own stats of 2026-11-10) |
| `0x087BCE00` | 0x200 | reserve |
| `0x087BD000` | 0x1800 | Double Balore (both at once) [4864 B] (added 2026-10-19, not part of the original design; docs/re/diamond/double-balore.md 11-13; 0x1000 until the OBJ line budget, taken from the reserve after it) |
| `0x087BE800` | 0x800 | reserve |
| `0x087BF000` | 0x1000 | Headhunter: all forms at once: code and option block `hhf_opts` [2096 B] (added 2026-11-07, 3.17; 0x600 until the graphics fix of the same day) |
| `0x087BF600` | 0x8A00 | reserve (Death phase 2 at `0x087C6000` since 2026-10-20) |
| `0x087C8000` | 0x4000 | Kaizo Graham: fusecv's relink objects linked at fixed addresses by the relink adapter, with its veneers and thunks (0x440 B for the 0930 file; added 2026-10-19, not part of the original design) |
| `0x087CC000` | 0x3000 | reserve |
| `0x087CF000` | 0x200 | the arena effects' "Windy" / "Bouncy" text label [228 B: code + three strings] (our module `roomEffectsLabel`, frame hook 14, RAM `0x0203F7E0`; written with the room-effect module while its `label` setting is on; added 2026-10-20, not part of the original design) |
| `0x087CF200` | 0xE00 | reserve |

Not used: `0x08652000`-`0x086FEFFF` (overflow inside Fuse's Double Chaos slot), `0x087D0000+` (Xanthus XanHooks and
Reprise conventions, so people who stack his patches do not collide).

### 5.2 BL trampolines (end of the French string block `0x08107560`-`0x081075BF`; 8 B `ldr rX,[pc,#0]; bx rX; .word target|1`, or the 16-byte r12 form)

| Slot | Called from | Distance | Scratch register | Mod |
|---|---|---|---|---|
| `0x081075A0` | `0x080D6EFA` (`Create_BossOrb`) | 0x306A2 | r4 (saved by the push) | double bosses |
| `0x081075A8` | `0x080D730A` (`SpawnSoulForBoss`) | 0x3029A | r4 (saved by the push) | double bosses |
| `0x081075B0` | `0x080A57F4` (`BoneDragonCreate` heap call) | 0x61DB8 | r3 | desperation snake v2 |
| `0x081075B8` | `0x08000B96` (`UpdateEntities`) | 0x106A1E | r2 (dead, SW A.3) | enemy speed / Graham |
| `0x08107580` | Balore's five `LoadPalette` calls `0x080B4600`, `0x080B4D22`, `0x080B511A`, `0x080B524C`, `0x080B5482` | 0x520FA-0x52F7C | r3 (dead at every `LoadPalette` call) | Double Balore (both at once) (added 2026-10-19) |
| `0x08107588` (16 B: `push {r0}; ldr r0,[pc,#8]; mov r12,r0; pop {r0}; bx r12; .word`) | Balore's four fades `0x080B4764`, `0x080B4EC8`, `0x080B575A`, `0x080B5BB0` (`FUN_0803C7B4` takes r0-r3) | 0x519D4-0x52E20 | r12 | Double Balore (both at once) (added 2026-10-19) |
| `0x08107598` | Balore's four phase-2 `GetRoomEntitySlot` calls `0x080B587C`, `0x080B589E`, `0x080B58FE`, `0x080B552C` | 0x51C96-0x52068 | r3 (dead at all four: the result goes to r2, r3 is written before it is read) | Double Balore (both at once): particle-slot fallback (added 2026-10-19, double-balore.md 12) |
| `0x08107568` (16 B, the r12 form) | the floor flame's two `Particle_Create` calls `0x080B5344`, `0x080B53A6` (r0-r3 are its arguments); since 2026-10-20 also the fist slam's dust call `0x080B49BC` (`FUN_08045DC8`, r0-r3 its arguments) and a fist's wind-up choice `0x080B47DA` (`FUN_08000AB0`, no argument: the copy's own stream; `dbt_ember` tells it apart by the return address `0x080B49C1`) | 0x521BE-0x52220 (0x52BA8 for the dust call) | r12 | Double Balore (stacked): ember thinning (added 2026-10-19); no slam dust for the copy's hands in lockstep (added 2026-10-20, double-balore.md 15) |
| `0x08107578` | the eye beam's hum stop `0x080B55EA` (`bl 0x08013E18`, r0 = 0x66) | 0x51F8A | r3 (dead: popped over right after) | Double Balore (both at once): the hum stays on for another beam (added 2026-10-19) |
| `0x08107560` | the game loop's `bl Sprite_Update` `0x08000250` (`FUN_080001F4`; `Sprite_Update` `0x0803DF70` takes nothing) | 0x10730C | r3 (dead: r0 is loaded right after the call, r3 written before it is read) | Double Balore (both at once): the OBJ line budget (added 2026-10-19, double-balore.md 13) |

| `0x08107538` | `0x08081FD8` (Headhunter's AI, her intro's end) | 0x8555C | r3 (dead: written again by the code after the site) | Headhunter: all forms at once (added 2026-11-07, 3.17) |
| `0x08107540` | `0x08083AE2` (Headhunter's damage handler at HP <= 0) | 0x83A5A | r3 (dead: the handler's arguments are used up) | Headhunter: all forms at once (added 2026-11-07, 3.17) |
| `0x08107530` | `0x0803EFE2` (`FUN_0803EEFC`'s whole-page load, `bl 0x0803AA20`) | 0xC854A | r3 (the constant 1 there, `FUN_0803AA20`'s fourth argument: `hhf_queue` sets it again) | Headhunter: all forms at once: the game's page loads of her slot held back while the unit multiplexer runs (added 2026-11-07, 3.17) |

Headhunter: all forms at once also uses the two double-boss slots `0x081075A0` / `0x081075A8` with its own targets
(never in the same build as Double Headhunter). JB-X (3.16, 2026-11-07) needs none: its site `0x0800F71C` holds a whole `ldr r0,[pc,#0]; bx r0; .word target|1` stub
(the literal lands 4-aligned at `0x0800F720`), like the core's stamp stub and Kaizo Graham's redirect stubs; so do the
two sites of his own stats, `0x0806B7F4` (scratch r0) and `0x080D00B4` (scratch r3; `ldr r3,[pc,#0]; bx r3`).

### 5.3 Vanilla bytes DiamondSoul writes

| Range | Expected vanilla (checked) | Written by | When |
|---|---|---|---|
| `0x08043104`-`07` | word `0x0804306D` | core | any frame-hook mod |
| `0x080009A0`-`A7` | `push {r4,r5,lr}; movs r4,r0; movs r5,r1; ldr r0,[pc,#48]` | core (stamp stub) | any frame-hook mod |
| `0x080BE92E`-`2F` | `movs r0,#127` | Death | `deathSickles != off` |
| `0x080BE93C`-`3D` | `movs r0,#63` | Death | `deathSickles` stronger than hard |
| `0x0809F3BE`-`CD` | `movs r0,r5; adds r0,#60; ldrb r1,[r0]; movs r0,r4; adds r0,#60; strb r1,[r0]; movs r0,#200; strh r0,[r4,#52]` | Legion corpses: the attack copy packed, HP `(hi << 8) + lo` | `legionCorpses` with a corpse HP other than 200 (added 2026-10-21) |
| `0x0809CE0C`-`0F`, `0x0809CEC0`-`C3` | `cmp r0,#15; bne 0x0809CEAE` / `bne 0x0809CF62` | Legion corpses: `cmp r0,#0; beq` (laser arms 2 and 3 at the first break) | `legionCorpses.earlyLasers` (added 2026-10-21) |
| `0x08000B96`-`99` | `bl 0x080DA7A4` | speed | `enemySpeed` or `grahamSpeed` |
| `0x0800F71C`-`23` | `ldr r0,[pc,#0x28]; ldr r2,[r0]; adds r0,r2,#0; adds r0,#0x8E` (the end of `LoadRoomEntities`) | JB-X: an 8-byte stub into `jbx_load`, which replays the four instructions (fusecv's JB-X IPS writes the same 8 bytes) | `jbx` (added 2026-11-07) |
| `0x0806B7F4`-`FB` | `adds r0,#0x36; ldrb r0,[r0]; lsls r1,r0,#3; adds r1,r1,r0` (`CalcDamageToEnemy`: the index of the enemy's record) | JB-X: an 8-byte stub into `jbx_calc_hook`, which leaves the index of his own record for a JB-X Julius (and shows his name popup once), the enemy's own for every other | `jbx` with his own stats (Fuse `enemystat` Random / RandomElementOnly; added 2026-11-10) |
| `0x080D00B4`-`BB` | `movs r0,r5; adds r0,#0x36; ldrb r1,[r0]; lsls r0,r1,#3` (Julius's update: the record of his Grand Cross line) | JB-X: an 8-byte stub into `jbx_gc_hook`, the same rule | same |
| `0x08508574`-`77` | word `0x081056A0` (string 0x68F, the French name of enemy 0x6E; never read by the USA build) | JB-X: the pointer of his own name string (after `jbx_opts`) | same |
| `0x080D6EFA`-`FD` | `mov r7,r10; mov r6,r9` | double bosses | `doubleHeadhunter` / `doubleBalore`; `headhunterForms` (its own gate; never with `doubleHeadhunter`) |
| `0x080D730A`-`0D` | `sub sp,#4; movs r7,r3` | double bosses | same |
| `0x08081FD8`-`DB` | `movs r0,#1; strb r0,[r7,#0x18]` (Headhunter's AI, her intro's end: form 1) | Headhunter: all forms at once: BL to `0x08107538` (the copies) | `headhunterForms` (added 2026-11-07) |
| `0x08083AE2`-`E5` | `movs r0,#0x18; ldrsb r0,[r4,r0]` (Headhunter's damage handler at HP <= 0: her form) | Headhunter: all forms at once: BL to `0x08107540` (one bar each) | `headhunterForms` (added 2026-11-07) |
| `0x0803EFE2`-`E5` | `bl 0x0803AA20` (`FUN_0803EEFC`: a sprite's new frame needs another page than sub-slot 1 holds) | Headhunter: all forms at once: BL to `0x08107530` (held back for her slot while the unit multiplexer runs) | `headhunterForms` (added 2026-11-07, the graphics fix) |
| `0x08107530`-`47` | French text (compared with the clean ROM) | its three trampolines | `headhunterForms` |
| `0x080A57F4`-`F7` | `bl 0x0806C2CC` | desperation v2 | `desperation.doubleChaos = staticBuffer` |
| `0x081075A0`-`BF` | French text (compared with the clean ROM) | trampolines | per row of 5.2 |
| `0x080B4600`, `0x080B4D22`, `0x080B511A`, `0x080B524C`, `0x080B5482` (4 B each) | `bl 0x08068264` (`LoadPalette`) | Double Balore (both at once): BL to `0x08107580` | `doubleBaloreTogether` |
| `0x080B4764`, `0x080B4EC8`, `0x080B575A`, `0x080B5BB0` (4 B each) | `bl 0x0803C7B4` | Double Balore (both at once): BL to `0x08107588` | `doubleBaloreTogether` |
| `0x080B587C`, `0x080B589E`, `0x080B58FE`, `0x080B552C` (4 B each) | `bl 0x0806DFF8` (`GetRoomEntitySlot`) | Double Balore (both at once): BL to `0x08107598` | `doubleBaloreTogether` (added 2026-10-19) |
| `0x080B5344`, `0x080B53A6` (4 B each) | `bl 0x08045CEC` (`Particle_Create`) | Double Balore (both at once): BL to `0x08107568` | `doubleBaloreTogether` (added 2026-10-19) |
| `0x080B49BC` (4 B) | `bl 0x08045DC8` (a fist slam's dust particle, `FUN_080B4850` substate 3) | Double Balore (stacked): BL to `0x08107568` | `doubleBaloreTogether` (added 2026-10-20: the lockstep) |
| `0x080B47DA` (4 B) | `bl 0x08000AB0` (the game's RNG step: a fist's wind-up choice, `FUN_080B4780`) | Double Balore (stacked): BL to `0x08107568` (the copy's hands draw from their own stream) | `doubleBaloreTogether` (added 2026-10-20: own fist seeds) |
| `0x080B55EA` (4 B) | `bl 0x08013E18` | Double Balore (both at once): BL to `0x08107578` | `doubleBaloreTogether` (added 2026-10-19) |
| `0x08000250` (4 B) | `bl 0x0803DF70` (`Sprite_Update`, the game loop) | Double Balore (both at once): BL to `0x08107560` (the OBJ line budget) | `doubleBaloreTogether` (added 2026-10-19; the QoL's Dawn of Sorrow doppelganger option writes `0x08000256`-`59`, the next instructions: no overlap, ds-alloc-check) |
| `0x08107560`-`9F` | French text (compared with the clean ROM) | the six trampolines above | `doubleBaloreTogether` |
| `0x08509CF4`-`D07`, `0x080E308D`-`91` | blank glyphs 147-148 | speed tag glyph fallback | `enemySpeed.tag = glyph` |
| `0x080D42A8`, `0x080D4860`, `0x080D50E0`, `0x080D52A8`, `0x080D5454` (8 B each) | Graham's function prologues (`src-asm/diamond/kaizoGraham`) | Kaizo Graham: `ldr r3,[pc,#0]; bx r3; .word target` redirect stubs | `kaizoGraham` (added 2026-10-19) |
| `0x0850894C`-`57` (string-table entries 0x785-0x787) | words `0x08107578`, `0x0810758C`, `0x081075A4` (the last three French strings; `GetStringByIndex` uses the French section only for language word 2, never set by the USA build) | the arena effects' text label: pointers to its "Windy", "Bouncy", "Windy and bouncy" strings, shown with `DisplayPickup(0x785..0x787)` | an arena effect with `roomEffects.label` on (added 2026-10-20) |

Intentional overwrites of bytes another stage owns (DS reads the old value first):

| Range | Owner | Why |
|---|---|---|
| `0x085074AC`-`0x0850766F` (EN string pointers 605..717) | Fuse `enemystat` (or vanilla) | speed tags: point to a copy of the current name with the tag appended |
| `0x08701400`-`0x0870142F` | Fuse ChecksumDisplay | marker re-stamp (Q14) |
| the QoL gear-reset literal (pattern; `0x08113F14` in CopperSoul builds) | QoL | weapon and armor "mirror" (one owner since 2026-10-24: the weapon mod when it is on with its mirror, else the armor mod) |
| `0x08505D3C`-`0x085063AF` (59 weapon records; only +0x0A and +0x10 mask 0x21FE written) | Fuse `weaponstat` (and `shopprice` at +4, never written) | weapon per kill (2026-10-21): the pool weapons and the starter get the clean ROM's attack and element / heavy bits back |
| `0x08506D24`-`0x08506E0F` (EN string pointers 123..181) | Fuse `weaponstat` (re-points them to its names at `0x0870E000`) | weapon per kill: the pool weapons' names back to the vanilla strings (Fuse's rebuilt strings stay, unused) |
| `0x081C7E08`-`0x081C9C87` (weapon icon tiles, sheet 1 of `0x084F1060`) | Fuse `weaponstat` (recolours in place) | weapon per kill: the pool weapons' icon halves back to the clean ROM's (a shared icon only when every weapon showing it is restored) |

Hooks deliberately **not** used: the game loop `0x0800021C`-`0x08000227` (QoL save-heal, Fuse telestart), the Chaos
entity-list pointers `0x08522AD0` / `0x08522BF0` (Fuse Double Chaos), the Fuse spiral constants, the enemy-table
create/update pointers, and any room entity list.

### 5.4 RAM

See 2.5. `ds-alloc-check.mjs` checks bounds and overlaps, and since 2026-11-07 the one saved claim, JB-X's kill bits
(`savedRam.jbxKills`: inside the saved explored-map bits, visited bits only, outside the QoL Doppelganger's bytes; with
`--rom` every map cell they stand for is empty). That the range is free at run time is INFERRED until the tier B
harness or a manual RAM watch confirms it.

### 5.5 Bookkeeping for the owners of shared files (not edited here)

* `taken-hooks.json` should gain these candidates: `0x080009A0` (stamp stub), `0x08000B96` (speed), `0x080D730A`
  (`SpawnSoulForBoss` gate), `0x080A57F4` (snake v2), and the four trampoline slots.
* `aos-kb.md` open question 4 is answered by CH 1.
* `fuse-logic.md` section 17 ("movement constants") is corrected by CH 2.

---

## 6. Licensing and credits

| Who | What | Where it is credited | Licence status |
|---|---|---|---|
| **Xanthus** (Aria of Sorrow Reprise; `aos_patches`) | Windy and bouncy logic and constants (our port: section 3.2); the per-frame hook technique; ideas reused without his code: hyper-mode double update (speed, Graham), knowledge of misbehaving entities, the attack-shuffle safe moment (weapon); Ghidra labels used during development | UI help on room effects and speed; spoiler Credits when room effects or speed are on; README; in-ROM credit string in the DS header; asm source headers | Repository has **no licence**. The room-effects template is third-party-derived: list it in `vendor/PERMISSIONS.json` as a component that needs Xanthus's permission before a public build, and gate it through `@vendor/diamond-xanthus`. Add `docs/re/diamond/aos-symbols.json` (his names and comments) to `privatePaths`. This document does not edit that file. |
| **JonataGuitar** | "Symphony of the Colors" v1.0 palette mod | already handled by the palette engine (docs/PALETTES.md): Palette card credit line, Footer, spoiler Credits, `pal=soc` | as recorded for `vendor/palettes/` |
| **fusecv** | Desperation snake idea (L7221; our code is independent); Spiral Chaos (Fuse `chaos=Spiral`, which "Spiral DVD" builds on); the name-tag style; weapon tiers; the Fuse randomizer itself | UI help on the Chaos mods; spoiler Credits (fusecv is already listed) | ideas only; no fusecv code in DS |
| **fusecv** (JB-X) | the JB-X idea and the original JB-X patch for Fuse (`aos_jb-x.ips`), which the `jbx` module follows (3.16) | the mod's registry credit (card, spoiler Credits, in-ROM credit text when it is on), README, `public/CREDITS.txt` and the footer (`SITE_MORE_CREDITS`) | idea only: our own code; the IPS is not shipped and none of its bytes is in the project (compat.ts keeps its size, SHA-256 and footprint to recognise it) |
| **dacoyaqi** | CopperSoul QoL gear reset that the weapon mod builds on | existing credits | - |
| **Jupiter (jupiterclimb1)** | the DiamondSoul list and name | README / UI card intro | - |
| **LagoLunatic** (DSVEdit, MIT) | formats, RAM map, enemy var A/B meanings | README (research credits) | MIT; nothing shipped |
| Community (yemapparatus, monsnoon, woodose, texaninja) | speed-roll proposal and ranges, softlock warning | speed help text | ideas |

The in-ROM credit string (header pointer) names only the sources of the mods that are on, the licence-relevant
one (code derived from Xanthus's work) first, in the same "who: what" words as the spoiler. Example: "DiamondSoul.
Xanthus: windy and bouncy room modifiers from Aria of Sorrow Reprise (our port). fusecv: the desperation-snake idea
(our own code)." It lives in its own 1 KiB slot (`0x087BC000`); with every mod on it takes about 720 bytes.

---

## 7. Questions for the user (before implementation)

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | What does "Spiral DVD Chaos" mean? | A: the core drifts and bounces off the screen like the DVD logo while it fires the Spiral (whole fight, or only during spike attacks) / B: spikes bounce off the screen edges / C: the 4 big orbs bounce instead of homing / D: "DVD" = Double: Spiral + Double Chaos stacked | A, whole fight, 0.5 px/frame to start (the speed is adjustable in the test build). B and C can be added later as extra switches. D is what fusecv called undodgeable. |
| Q2 | Desperation snake: telegraph and numbers? | fusecv's numbers (below 500 HP, one extra snake), no cue / same with a sound cue / other threshold | fusecv's numbers with a sound cue (fusecv later felt a "snake radar" was needed). |
| Q3 | Desperation snake with Double Chaos? | v1: no effect (shown as a note) / v2: one extra snake through a static memory block (1 BL + trampoline) / speed up the two existing snakes instead | v1 now; v2 only if you play Double Chaos with DiamondSoul. |
| Q4 | Random parts (windy vs bouncy, swarm kind): when are they rolled? | per seed (same for every runner, in the spoiler) / re-rolled on every room entry (per attempt) | Per seed; per-entry stays a test option. |
| Q5 | Which bosses get windy/bouncy by default? | only those on your list (Great Armor, Big Golem, Balore; random windy or bouncy) / every boss random / your own grid. Also: offer "both at once", and add Xanthus's low gravity as a third effect? | Only the listed three, others off until tested; "both" test-only; low gravity later. |
| Q6 | Double Headhunter: keep it, and how? | drop it / both appear at once, copy at 70 % HP, fight ends when both die / copy appears when the first drops below 50 % / both at full HP | Keep as an experimental switch: both at once, copy at 70 %, one orb and one soul when both are dead. Revised 2026-10-19 (user): every copy at 100 % HP by default (the share stays adjustable). |
| Q7 | Balore | windy/bouncy only (already designed) / also research a Double Balore later / drop Double Balore | Windy/bouncy now; a Double Balore only after Headhunter's double works in testing. 2026-10-19: researched (double-balore.md) and built as a second round (3.12 "As built"). |
| Q8 | Second Julius at 500 HP | twin with 500 HP, both must die (real Julius held at 1 HP while the twin lives) / twin with full HP / simple refill at 500 HP with no twin. Threshold: absolute 500 or a percentage (Fuse can scale Julius's HP x0.5-2.0) | Twin with 500 HP, absolute 500 threshold; refill as the fallback if the twin misbehaves. Revised 2026-10-19 (user): the twin at 100 % of Julius's HP in the ROM by default (mode `twinShare`); the fixed HP (`twin`) and the refill stay modes; the absolute 500 HP threshold is unchanged. Revised 2026-10-20 (user): the twin has a fixed 500 HP when he spawns again (mode `twin` the default; `twinShare` stays a mode, and links keep the mode they carry). |
| Q9 | "Plus or Minus speed" | enemy types (an extra roll next to Fuse's `enemystat`) / Soma's own walk speed / both. For enemies: mild (15 % +25/+50 %, 15 % -25 %) or wild (+50..+100 %, -25/-50 %); minus rolls at all? | Enemy types, mild, with minus rolls (it is a "+/-" stat roll); bosses never rolled. |
| Q10 | Graham +Speed tier | +25 / +50 / +75 / +100 %; standalone or only with the speed roll | +50 % (Xanthus's hyper 150), standalone switch. |
| Q11 | Hard-mode Death default | Hard (vanilla hard-mode rate, one sickle per 64 frames) / Harder (32) / Hardest (16) | Hard as the default; Harder as the first test level. |
| Q12 | Weapon at every boss kill: sequence | fixed per seed by kill number (same for every runner, same after a reload) / fixed per boss (route-dependent) / random at the moment of the kill (re-rolls on reload) | Fixed per seed by kill number. |
| Q13 | Weapon pool and QoL interaction | pool: Fuse's starting-weapon tier / escalating tiers / any weapon; skip duds below X % of vanilla ATK; does the new weapon become the QoL reset's "starting weapon" (mirror)?; does Julius count as a kill? | Starting-weapon tier, skip weapons below 50 % of vanilla ATK, mirror on, Julius counts. Revised 2026-10-20 (play-test): Graham counts too, the OP weapons are always left out, and every weapon of the pool keeps its vanilla stats (no attack floor needed). |
| Q14 | Should DiamondSoul change the naming-screen markers? | yes: recompute Fuse's 12 markers over the final ROM, so the DS settings show up there / no: keep Fuse's markers | Yes: two runners with different DS settings must see different markers. |
| Q15 | May the agents set up automated smoke tests? | yes: download the official mGBA source (a few MB) and build a headless test harness with the installed CMake/Visual Studio (about 0.5 GB of build output) / no: human tests only | Yes. It is the only crash/softlock test that opens no window, and it confirms the RAM and language-word assumptions. |

---

## 8. Implementation order (easiest and highest value first)

1. **Framework**:
   * `DiamondSettings` and the `DiamondLayer` interface change;
   * `src-asm/diamond` with the core (dispatcher, stamp stub, boss context, veneers);
   * the template build;
   * the engine skeleton with pre-checks and the allocation map;
   * `ds`/`dso` link keys, spoiler block, DiamondSoul card with status badges, compatibility rules;
   * the tier A tests (master on with all mods off gives byte-identical output).
2. **DEBUG boss gym** (targets from the final ROM, loadout tiers, chord, mailbox, Lua helpers). Everything after this
   is tested with it.
3. **Hard-mode Death**: two immediates; the first end-to-end mod.
4. **Windy/bouncy** for all bosses (prototype exists): the centrepiece of the list. Includes Balore's fallback.
5. **Desperation snake** (prototype exists; endorsed by Jupiter).
6. **Spiral DVD Chaos**, reading A, after Q1 (prototype exists).
7. **Weapon at every boss kill** (prototype exists).
8. **Swarm director**, then the Great Armor, Big Golem and Legion configurations.
9. **Enemy +/- speed**, then **Graham +Speed** (prototype exists; the most play-testing).
10. **Second Julius** (twin, with the refill fallback).
11. **Double Headhunter** (orb/soul gate) - experimental.
12. **Double Balore** - research only, after 11 works. (2026-10-19: researched, then built as a second round: 3.12 "As built".)

---

## 9. Open items that need an emulator (first session checklist)

All nine were answered in the headless emulator (2026-10-18/19; docs/EMULATOR-TESTS.md, the mods' smoke scripts):
1 verified (counter +120 in 120 frames, frozen while paused, L+R refill); 2 the DS RAM block is zeroed at boot and the
game never touched it (canary intact through the opening and through 84 all-mods boss fights), the language word stayed
1; 3 Graham fights in two forms (first form `0x080D42A9`, then `0x080D32F9`), state 0xF0 is the post-kill sequence; 4
calibrated: every gym target computed from the final ROM, Graham, Julius (from inside his room) and both Chaos phases
reachable without event flags; 5 the camera in 11:22 is fixed at scroll (0,48), the core is a 26-px disc, heap 319 words
before the snake spawn (127 with Double Chaos), 21 free matrices; 6 intro timings and death animations per boss
(docs/re/diamond/aos-kb.md "Verified in the emulator"); 7 palettes and VRAM checked per swarm fight; 8 `0x03002CB0 &
0x400` is BG2, the shelf of heads behind Headhunter; 9 no spawner was despawned off-camera in 60 fights.

1. **Hello-world hook**: in `scratchpad/ds-hello/hello-hook-test.gba` the u32 at `0x0203F000` counts while playing,
   and L+R refills HP (TC).
2. **RAM and language**: the DS canary at `0x0203F7F0` and the module magics stay intact through a long session;
   `0x020004D0` is never 2.
3. **Graham**: confirm that only one fighting form follows the dialogue, and that the body is update `0x080D32F9`
   (section 1 row 2).
4. **Gym calibration**: per boss, the x/y in front of the boss door; whether a teleport past the story works for
   Graham and Julius (event flags `0x02000340`), and for Chaos phase 1 and phase 2.
5. **Chaos**: camera scroll in 11:22, DVD bounds, and the heap and matrix numbers at the desperation spawn (expected
   319 -> 138 words).
6. **Per-boss timing**: when the fight bit rises against the intro, and how long the death animation runs before
   BossFlags is set.
7. **Palettes and VRAM at room entry**: the swarm verdicts of BS 2.4, checked with `ds-vram-watch.lua`.
8. **Headhunter**: what `0x03002CB0 & 0x400` controls; whether her three create-time helpers are scenery or attackers.
9. **Swarm spawners**: whether a spawner placed by code is despawned off-camera.

---

## 10. Reproduce

```
export PATH="$PWD/.tools/node:$PATH"
node tools/re/diamond/ds-alloc-check.mjs                     # section 5 (uses .dev-rom-path or --rom)
node tools/re/diamond/rom-query.mjs dis 0x080A4408 0xA0      # row 1: Chaos phase-2 create, fight bit (literal 0x080A44F0 = 0x42C)
node tools/re/diamond/rom-query.mjs dis 0x080A1F60 0x30      # row 1: phase 1
node tools/re/diamond/rom-query.mjs dis 0x080D5DF4 0x78      # row 2: GrahamUpdate states, on-damaged 0x080D5E44
node tools/re/diamond/rom-query.mjs dis 0x080D27C8 0x88      # row 2: state 3 substates -> FUN_080D31D0, -> 0xF0
node tools/re/diamond/rom-query.mjs bl  0x080D31D0           # row 2: callers 0x080D2524, 0x080D2806
node tools/re/diamond/rom-query.mjs ptr 0x080D5E44           # row 2: body's on-damaged literal at 0x080D32F4
node tools/re/diamond/rom-query.mjs fn  0x080D2BDC           # row 2: teleport to 0x08522C54 at 0x080D3092
node tools/re/diamond/rom-query.mjs dis 0x080008B0 0x50      # row 3: Input clears the override level bits
node tools/re/diamond/rom-query.mjs fn  0x08041434           # row 9: language word base+0x4D0
```

## 11. As implemented: differences from this design

* **Hooks**: a frame hook gets r0 = the boss context and r1 = the core state and runs only in game (GameState 4,
  MenuState 1). Indices: 0 gym, 1 room effects, 2 swarms, 3 Double Headhunter, 4 Julius twin, 5 Spiral DVD, 6 weapon (and armor, 2026-10-24),
  8 desperation snake (its own hook), 7 = the speed wrapper's bit in the debug hook-off mask, 9 Double Balore (second round).
  The gym's B uses the core's hook-off mask (`0x0203F024`), not the global kill switch.
* **Epoch**: also bumped by the pause menu, soul-get boxes and long intro freezes (call gaps). Modules keep state that is
  still valid; the weapon module adopts flag edits through the epoch instead of the gym clearing its magic (3.5).
* **Allocation**: the Chaos slot is split (DVD `0x087B2000`, desperation `0x087B2800`), so is the doubles slot
  (Headhunter `0x087B6000`, Balore `0x087B6800`); the credit text is at `0x087BC000` (1 KiB; first at `0x087B9000`,
  256 bytes, too small) and the speed strings at `0x087B9100`. `src/engines/diamond/layout.json` is authoritative; `ds-alloc-check.mjs` checks it against section 5.
* **Templates**: one file per module, `src/engines/diamond/templates/<module>.json`; the Xanthus-derived one is
  `vendor/diamond/roomEffects.json` behind `@vendor/diamond` (component `diamond-xanthus-room-effects`).
* **Settings and status**: a generic per-mod record (`DiamondSettings.mods`), one registry entry per mod; the status
  badge is untested / emulator-smoke / human-tested (`src/core/diamond/test-status.json`). The DiamondSoul presets live
  in the DiamondSoul card, not among the combined presets.
* **Decisions that replaced recommendations**: bosses are included in the speed roll (switch to leave them out);
  Spiral DVD Chaos bounces off the screen edges (box x 16-224, y 16-128 for the core centre) with a start direction
  rolled per seed; the Double Headhunter copy comes after her intro and gets her share in every form; weapon roll mode
  uses the core's PRNG, not the game's `Rand`.
* **Room effects**: besides the gates, a boss check (a live entity of the room's boss, not in a listed intro: Balore's
  cutscene) starts the effect after the boss wakes and stops it at the killing blow.
* **Swarms**: palette and VRAM checks of our own (the kind's graphics at the top of OBJ VRAM), and a spawner found
  after a pause is adopted rather than replaced.
* **Gym**: a camera-aware teleport (Fuse's telestart recipe is unreliable in some rooms), mailbox commands 1-9.
* **Naming-screen markers**: recomputed only when DiamondSoul wrote bytes (so DiamondSoul off stays byte-identical);
  palette colors are hashed with their pre-merge values.
* **Restructure of 2026-10-22** (the user's to-do list after the fourth play-test round): seven switches retired
  (registry `retired`: never on, no card row, no preset; codes kept, old links decode with a warning): `roomEffects`
  (4), `swarms` (5), `legion` (10), `balore` (11), `grahamSpeed` (12, its Kaizo Graham exclusion dropped),
  `deathPhase2Double` (21), `deathPhase2Speed` (22). `roomEffects` and `swarms` stay in the registry and the engine as
  the owners of the shared modules: their `applyModule` still runs whenever a challenge uses the module, with their
  parameters at the defaults (normalization), so the "Shared" settings are fixed (warm-up 90 / 120, dust, hold-jump,
  double-jump cancel, the label on, clear at the kill). New: `creakingSkull` (code 25) and `manticore` (26), copies of
  the Great Armor challenge (3.7); their rolls use the module streams `swarms/boss/<boss>` / `roomEffects/boss/<boss>`
  as before, so the same choices write the same option bytes (pinned by goldens captured before the change,
  `tests/diamond-swarms.test.ts`). `arenaView` owns each boss by its challenge only (no per-boss grid any more).
  Codec: a retired shared-module owner that is off but carries a changed module-wide parameter also warns (it used to
  change the ROM). No `dv` bump for the restructure itself. The ruleset (`src/core/diamond/presets.ts`): Spiral DVD
  Chaos, the desperation snake, the speed roll (wild), the four challenges (random swarm and arena), Double Headhunter,
  Hard-mode Death, Death phase 2: sickles (64), Legion: tough corpses, early lasers (500 HP), Double Balore (stacked),
  Kaizo Graham (final, +25 %), the second Julius (500 HP), a new weapon at every boss kill; the combined preset
  "DiamondSoul" also sets the palette `symphony` (`CombinedPreset.palette`; preset matching still ignores the palette).
