# Double Balore: feasibility spike (work package B1)

List item: "Double Balore (or windy/bouncy)". The user asked why it was not built. This document answers with
evidence from the ROM and from headless-emulator experiments, and recommends one variant with an implementation
plan. **The spike itself was research only (nothing in `src/` changed); the recommended variant was then built: section 10.
The simultaneous variant (a) was built later as a separate experimental switch, with the workarounds moved into the ROM code
and tied to the game's state: section 11. Its second phase was then made a true double at the game's own rate (each
Balore on his own beam schedule, every eye beam and floor flame spawned, no turn-taking; the copy at 100 % HP): section
12. Its sprites were then fitted to the GBA's per-scanline sprite budget (two second phases are more than one screen line
can draw): section 13. After the user's play-test (2026-10-20: the side-by-side first phase was not beatable) the copy lies
exactly on top of the first, the faces in step, each pixel-identical sprite drawn once, and the second round is retired:
section 14. The review then had both run in lockstep (section 15); the user then asked for "different attack seeds so
the fists don't always perfectly overlap" - only the eye hitbox: the bodies stay in step, each pair of fists punches
on its own random stream: section 16.**

**Legend.** **VERIFIED** means checked against the user's clean ROM (CRC32 `35536183`) by disassembly
(`tools/re/diamond/rom-query.mjs`) or observed in the window-free emulator (mGBA 0.10.5, `tools/emu`). **INFERRED**
means read from code but not run. Addresses are GBA bus addresses.

## 1. Short answer

**Why it was not built.** The design (bosses.md 5.3, DIAMONDSOUL-DESIGN.md 3.12, decision Q7) deferred it as "very
hard / risky" until Double Headhunter was proven, and the Balore challenge shipped with its fallback (windy/bouncy).
That call was made without emulator evidence. The spike now supplies it, and shows that the caution was justified:

* **A plain second Balore crashes the game.** This is the copy that Double Headhunter's technique would spawn
  (`Load_Entity`, var A 0). About 8 frames after the spawn, the copy's first hand appears and the game resets
  (VERIFIED, section 4.2):
  1. Balore's code never checks `LoadPalette`'s -1.
  2. The four room OBJ palettes are already full.
  3. The hand's fade-in therefore writes its palette row to `0x020003F0 + (0xFF - 10)` = `0x020004E5`, which is a
     byte of the player entity's update pointer.
* **Two Balores at once can be made to run** (VERIFIED, 4.3-4.6), but only with five workarounds:
  1. Frame-exact palette sharing.
  2. A palette restore after the first death. Without it, the survivor turns black.
  3. Retiring the hands that a body dying in phase 2 leaves behind.
  4. Moving the copy's hands, which otherwise stack on the original's.
  5. The reward gate.

  In phase 2 two bodies also fill **all 46 room entity slots**.
* **A sequential "second round" is clean** (VERIFIED, 4.7). A fresh Balore appears on the same spot while the
  first one is dying, after his fades and before his reward step.
  * Every palette, graphics and VRAM resource of the first is reused, and resource use stays at vanilla levels.
  * The first Balore's orb and soul are suppressed simply by deleting his body when it enters its reward substate.
    No vanilla code needs patching, and Double Headhunter's gate is not needed.
  * Checked on the vanilla map and on CopperSoul2026 + QoL (seed 424242).

**Recommendation: variant (c), a second Balore after the first dies (default 50 % HP), as the `double` switch of
the Balore challenge.** Section 6 has the plan (about 1-1.5 days). Variant (b), two at once with the copy offset,
could become a later test-only option (section 5).

## 2. Method

| Piece | What |
|---|---|
| `tools/emu/scripts/doubleBalore-spike-roms.mjs` | builds `dbs-nogate` (clean ROM + DiamondSoul TEST BUILD, gym only) and `dbs-gate` (the same + doubleHeadhunter with its orb/soul gate retargeted to Balore in the scratch ROM: boss bit 4 -> 6, id 0x6A -> 0x6D, dying state 2 -> 4, reward substate 4 -> 6, update word -> `0x080B5DC1`); a CopperSoul2026 + QoL seed 424242 gym ROM was built with the same `buildRoms` |
| `tools/emu/scripts/doubleBalore-spike-lib.mjs` | **call stub**: a 56-byte Thumb routine assembled with the project's armips into EWRAM `0x0203C000` (no literal or ROM word points into `0x02030000`-`0x0203FFFF`, free-space.json), run once as the update of a free particle slot, so the harness can call any vanilla function between frames exactly as a DiamondSoul frame hook would (runner `config allow-ewram-exec 1`); readers for the four pools, OAM and Balore's entity graph; the gate retarget |
| `tools/emu/scripts/doubleBalore-spike.mjs` | the experiments (`--exp baseline,naive,same,offset,hands,phase2,hflip,killCopy,killOrig,nogate,sequel`); each starts from a savestate taken when the real body idles after his cutscene |
| Evidence | JSON reports and montages in the scratchpad `ds-shots/doubleBalore-spike/` (montage names below). `doubleBalore-spike-summary.png` (4 x 3): baseline; naive copy just before the crash; shared-palette copy on his spot; copy at x 160; two bodies in phase 2; survivor faded by the copy's death; survivor restored; no gate: soul box after the first kill; mirrored face; second round entered; second round in phase 2; the single soul |

The spawn path is the one a mod would use: a 12-byte record (x 256, y 128 room px, uid 0x3E, type 1, id 0x6D, var A
0) passed to `Load_Entity` `0x0800F1FD`, like the core's `ds_spawn`.

## 3. How Balore is built (VERIFIED)

### 3.1 Entities

| Entity (update) | Created by | Role |
|---|---|---|
| cutscene `0x080B6881` | `BaloreCreate` var A != 0 (`BaloreInitRelated` `0x080B67A8`) | sets the fight bit at room load, intro graphics `0x0811940C` + palette (`0x0820B92C`, row 0x11), 32 little bats `0x080B5F1D` (particle slots), giant bat `0x080B60ED`, intro hand pair (`FUN_080B4FB0` kind 1); state 11 frees the intro graphics (`0x080B6A3A`) and creates the body (`0x080B6A40`) then calls `BaloreCreate` on it with var A 0 |
| **body** `0x080B5DC1` | `BaloreCreate` var A 0 | fight graphics `0x081193FC` (8 slots, `FUN_080B45C0`), palette (`0x0820B92C`, row 7), 3 parts, current boss, fight bit; on-damaged `0x080B6AE9` |
| pupil `0x080B41E1` | body create | offset from the body towards Soma, scaled by the body's `+0x20` |
| right half `0x080B4371` | body create | **sets its own h-flip**: the face is the body sprite (left half) plus this h-flipped right half |
| part 3 `0x080B44C5` | body create | shown while the body's `+0x1E` bit 0 is set (hit flash) |
| hand `0x080B4C7D` + arm `0x080B4A29` | body state 1 (`FUN_080B4FB0(body, roomX, roomY, hflip, 0)`) at timer 56 (room 64,128, flipped) and 24 (448,128) | each hand allocates an affine matrix and its own palette (`0x0820B92C`, row 15, fading in to 8); every hand script is a keyframe table offset from `+0x24/+0x26` (room anchor), mirrored by the hand's h-flip (`FUN_080B4640`); the arm (`+0x14` = hand) has the contact hitbox |
| phase-2 attacks `0x080B5095` (x2 per cycle), `0x080B53F9`, `0x080B5225` | body state 3 | eye beam, flare, floor flames; room slots; palette (`0x0820B92C`, row 0x10) |

### 3.2 Body states (`BaloreUpdate` table `0x080B5DE8`)

| State | What |
|---|---|
| 0 | `PlaySong2(0x11)` |
| 1 | entry: hands at timer 56 / 24, then a 64-frame descent while its palette row fades 7 -> 0 |
| 2 | idle bob; `+0x12` faces Soma; command byte `+0x18` = 5 drives the hands; at HP <= 1999 the command becomes 7 and the body goes to state 3 |
| 3 | **phase 2**: hands retract and **hide in state 9** (they wait for command 1); DEF 10; beams and flames every 80-128 frames |
| **4** | **death** (`FUN_080B594C`, substates 0-6). Set by the on-damaged callback on the killing blow (`+0x1E` bit 1, current boss 0, EXP via `EnemyCheckDrops`). Substate 0: white screen flash. Substates 2-4: particles, shrink, body palette row 0 -> 7. Substate 5: wait 32 frames. Substate 6: wait 32 frames, then `SpawnSoulForBoss(.., 6)` `0x080B5C10` and `Create_BossOrb(.., 6, ..)` `0x080B5C22`. Return 1 means the body is deleted |
| 5 | idle of the `[0x0200008E] & 0x40` mode only |

Observed timing from the killing blow: 4/1 at frame 0, 4/3 at 63, 4/4 at 96, 4/5 at 225, 4/6 at 255, body gone at
288.

### 3.3 Pools at fight start (vanilla, `baseline`)

| Pool | Phase 1 | Phase 2 |
|---|---|---|
| OBJ VRAM slots | 14 of 16 (0-11, 14, 15) | 14 |
| Room OBJ palettes | body (`0x0820B92C`, row 0), left hand (row 8), right hand (row 8), **1 free** | the free one taken by row 0x10; hands at row 14 |
| Affine matrices | 4 (2 hands + 2 arms) | 7 |
| Room / particle slots | <= 10 / 16 | <= 29 / 28 |
| OAM on screen | <= 36 | <= 39 |

`LoadPalette` `0x08068264` matches the pointer **and** the row byte (`0x020003F0 + entry`). Balore's fades rewrite that
row byte. So a second request for a row that has since faded never matches. Two hands need two entries: the first
has faded from row 15 by the time the second asks for row 15.

### 3.4 The room

* 8:1 is 512 px wide and one screen tall. The camera y is fixed at 48 and the camera x follows Soma (0..272).
* The face is about 110-130 px wide, centred on room x 256 (screenshots), so the 240-px view shows one face and part
  of the room.
* The hands' anchors are fixed room x 64 and 448 (vanilla immediates at `0x080B56D0` / `0x080B56E0`).
* Nothing in the fight scrolls the room. There is no "wall" attack: the stone wall at the left edge is scenery. The
  bats belong to the intro cutscene only.

## 4. Experiments and results (VERIFIED in the emulator)

### 4.1 Baseline (`dbs-nogate-baseline-montage.png`)

One Balore: punches in phase 1, eye beams and floor flames in phase 2 (HP set to 1900). Resource numbers are in 3.3.
Lag: 0-1 frames in 1500.

### 4.2 Naive copy: crash (`dbs-nogate-naive-montage.png`)

The var A 0 copy loads (`Load_Entity` returns 1):

* its three parts are created;
* graphics are shared (same slot `+0x17` = 4), so no VRAM is used and no graphics are corrupted;
* but its body takes the last free palette (`0x0820B92C`, row 7). It is drawn black over the original while
  descending.

The body and its parts alone are harmless. The crash comes from the hands.

Frame 7, the copy's first hand: `LoadPalette` returns -1, so the hand's palette is 255. Its fade-in writes row 15 to
`0x020004E5`:

* the player update pointer goes from `0x0801B0D9` to `0x08010FD9`;
* on the next frame the frame counter is 0 (reset), then the runner reports a crash (jump to an unmapped address).

### 4.3 Copy with palette sharing (`same`, `offset`, `hands`)

The workaround (spike harness) sets row bytes so that every palette request of the copy matches an existing entry:

1. Just before the spawn, the original's body entry is set to row 7.
2. On the frame the copy's body creates a hand (its state 1 timer reads 56, then 24), the original's same-side hand
   entry is set to row 15.

The copy's own fade-ins then run on the shared entries. While it enters, the original dims and recovers once, which is
cosmetic.

| Run | Result |
|---|---|
| copy on his spot (`dbs-nogate-same-montage.png`) | no new palette entry (copy body 10, hands 11/12 = the original's), VRAM unchanged (14), affine 8, room 18, OAM <= 42, 900 frames without a watchdog event; looks like one Balore with **four fists stacked in pairs** (same anchors, same keyframe tables) |
| copy at x 160 / 352 (`dbs-nogate-offset-montage.png`) | the body keeps any x (state 2 never moves x); the two faces overlap at 96 px apart; OAM <= 47 |
| copy at 352 with its left hand re-anchored to 256 (`dbs-nogate-hands-montage.png`) | writing the hand's `+0x24` moves its whole motion envelope (its x then ranged 213-339) |

### 4.4 Mirror (`dbs-nogate-hflip-montage.png`)

Swapping the h-flip bit (`+0x58` bit 6) of the body and of its right-half part mirrors the face cleanly: the open eye
changes sides. The flips persisted for 240 frames without rewriting. Hands take a flip argument already. Vertical
offsets are pointless: the room is one screen tall and the face fills its upper half.

### 4.5 Attacks with two

| Attack | Result |
|---|---|
| Punches | each body commands only its own pair (its `+0x18`; the pair synchronises through that body's `+0x1E` bits 3/4), so two bodies give two independent pairs of fists; without re-anchoring they punch the same spots |
| Phase 2 (`dbs-nogate-phase2-montage.png`) | two flares, two sweeping eye beams, twice the floor flames; affine 14 (enemy range is matrices 8..31); particles <= 52; OAM <= 53; no lag; **room slots 46 of 46**: further beams and flames silently fail (Balore checks `GetRoomEntitySlot`'s 0), and so would any other room spawn |

### 4.6 Deaths with two (`dbs-gate-killCopy-montage.png`, `dbs-gate-killOrig-montage.png`, `dbs-nogate-nogate-montage.png`)

With the retargeted gate the first death holds its orb and soul (gate counters: 2 held). BossFlags bit 6 stays
clear, the fight bit stays on and the song stays 0x11. The second death gives exactly one orb and one soul, sets
BossFlags bit 6, clears the fight bit, and the gate passes 2. Both kill orders behave the same.

Side effects of the first death, each fixed by the harness:

* **The survivor turns black.** The dying body's fade drives the shared body entry to row 7 (black). The hand
  entries were already at row 14: when the dying Balore entered phase 2, his hands' retract fade (rows 8 -> 14/15)
  ran on the shared entries, so the other Balore's still-punching fists went dark too. Fixed by setting the rows back
  and reloading the 16 colours with `FUN_0803C7B4(pal, row, 1, objPal)` (the call Balore's own fades use). Compare
  montage frames "survivor-faded" and "survivor-restored". A mod would also have to undo every phase-2 retract fade
  while the other Balore is still in phase 1.
* **Orphaned hands.** A body that dies in phase 2 leaves its hidden hands (state 9) and arms behind. They wait for a
  command from a freed slot and hold 4 affine matrices. Fixed by setting hand state 10 and arm state 3 (their own
  exits): affine use dropped from 8 to 4. Setting only the hand state misses arms that update after their hand is
  deleted.
* **Without the gate** (`nogate`): the first kill drops the soul (its message box freezes the fight), the orb, sets
  BossFlags and clears the fight bit, so the doors open while the other Balore keeps fighting. The second kill drops
  another orb.

### 4.7 Second round (`dbs-gate-sequel-montage.png`, `dbs-nogate-sequel-end-montage.png`, `dbs-cs2026-sequel-end-montage.png`)

Round 1 is killed, in phase 1 or (`--p2first`) in phase 2. When his body reaches death substate 5, after his fades,
the harness does three things:

1. sets the body entry's row to 7 and both hand entries' rows to 15 (nobody displays them any more, so nothing
   flickers);
2. retires round 1's orphaned hands and arms;
3. spawns a var A 0 Balore on his spot and sets its HP (2000 or 3000).

| Check | Result |
|---|---|
| resources | the fresh Balore reuses palette entries 10/11/12 and graphics slot 4; VRAM 14; affine 4; room <= 10; lag <= 2 frames |
| entry | it runs its full entry (hands fly in, the body descends and fades in, song unchanged) and fights normally, including phase 2 |
| round 1's rewards, gate ROM | the gate holds them (2 held, BossFlags clear, fight bit on) |
| round 1's rewards, `--end` (no gate, any ROM) | the harness deletes round 1's body when it enters substate 6 (timer 32), which is exactly what `BaloreUpdate` does right after the two reward calls. No orb, no soul, BossFlags clear, fight bit on |
| round 2's death | one orb, one soul, BossFlags bit 6 set, fight bit off |
| coverage | vanilla map (gate and `--end`), and CopperSoul2026 + QoL seed 424242 (Balore behind 7:36, `--end`, spawn at death frame 166); no watchdog event in any run |

## 5. Variants

| Variant | Verdict | Why |
|---|---|---|
| (a) two at mirrored positions | technically possible, **not recommended** (built later as the test switch Double Balore (both at once), section 11, with palette guards in his code instead of frame-exact pre-sets) | every 4.3-4.6 workaround is required (frame-exact palette pre-sets at the copy's hand creation, restore after each phase-2 retract and after the first death, orphan retirement, the shared reward gate); the original must be moved too (its anchors are vanilla immediates); faces of about 120 px in a 240-px view; shared fades flicker at the entry and blacken the other Balore for about 2 s per death; phase 2 saturates the room slots |
| (b) copy offset (or shrunk) | possible, **later as a test-only option at most** | same as (a) minus moving the original. Shrinking: the body's `+0x20` only scales the pupil's offset (the death code lowers it). The face halves are plain sprites with no affine matrix, so a smaller copy would need new drawing code (INFERRED) |
| **(c) sequential second round** | **recommended** | no palette, VRAM, affine or slot pressure beyond vanilla; one Balore on screen at a time, so the vanilla balance per round holds; one frame-hook module, no vanilla code patched, no reward gate; works on a Fuse + QoL seed |
| (d) not feasible | no | (c) works, and (a)/(b) run with the workarounds |

## 6. Plan for variant (c): "Double Balore: second round"

**Module** `doubleBalore`: own code, no third-party material. It uses the reservations already in `layout.json`:

* ROM slot `0x087B6800` (0x800);
* RAM `0x0203F270` (0x10);
* frame hook 9.

It writes no vanilla site.

**Option block (engine):**

| Field | Default / range |
|---|---|
| flags | on |
| round-2 HP | 50 % of the final ROM's Balore HP (Fuse `enemystat` applies); 10-100 % |
| spawn point | room 256,128 |
| trigger substate | 5 |
| retries | 30 frames |

**Frame hook (Balore's room: boss context id 0x6D, `[0x0200008E] & 0x40` clear):**

```
IDLE    a body (update 0x080B5DC1) appears that is not round 2 -> ROUND1 (remember it)
        (the cutscene entity 0x080B6881 present = a new visit: state IDLE, RAM cleared)
ROUND1  body alive: remember its palette entry (+0x2C) and its hands' entries (hands 0x080B4C7D with +0x18 = body)
        body state 4 and substate >= 5 (fades done, reward not yet called):
          rows: body entry = 7, each hand entry = 15            ; what a fresh BaloreCreate / hand asks for
          retire: hands of that body -> +0x0A = 10, arms 0x080B4A29 (+0x18 = body) -> +0x0A = 3
          ds_spawn {256,128, uid 0x3D, type 1, id 0x6D, var A 0}; ok -> HP = option, ROUND2
          refused -> retry next frame (nothing else spawns here: <= 30 of 46 room slots in vanilla)
ROUND2  round-1 body in state 4 substate 6 -> DeleteEntity(round-1 body) (veneer)   ; its orb/soul are never called
        round 1 reached its reward point without a round 2 (spawn kept failing) -> nothing: vanilla rewards (fallback)
        round-2 body gone -> DONE (its death was vanilla: one orb, one soul, BossFlags bit 6, fight bit off)
```

Identify the entries from round 1's own fields, not from a pointer constant, so a recoloured palette still works.
The delete must happen while the substate-6 timer is above 0; the hook runs before room entities in the same frame.

**Engine and UI:**

* The Balore challenge's locked `double` parameter becomes "Second round" with the HP percentage.
* Spoiler line: "Balore: second round at N HP".
* `test-status.json`: untested, then emulator-smoke.
* Off writes nothing, so golden outputs are unchanged.

**Interactions to verify:**

| Interaction | What to check |
|---|---|
| roomEffects (Balore's windy/bouncy) | stops at round 1's killing blow; check whether it resumes for round 2 after its warm-up (it should: round 2's body is a live boss entity) |
| enemySpeed | the round-2 entities are the same types |
| weaponPerKill / QoL gear reset / Fuse BossLevels | run once, at round 2 (round 1 never calls `Create_BossOrb`) |
| QoL softcore | a death in round 2 reloads the room: round 1 again |
| doubleHeadhunter's gate | untouched; Balore's bit passes through |

**Tests:**

* unit: asm constants = TS, `build-diamond --check`, option block, spoiler, nothing written when off,
  `ds-alloc-check`;
* `tools/emu/scripts/doubleBalore-smoke.mjs`, grown from this spike: round 1 killed in phase 1 and in phase 2;
  round 2 within the substate-5/6 window; no new palette entry, VRAM unchanged, affine back to 4; no orb, soul or
  BossFlags at round 1; one orb and one soul at round 2;
* the refusal fallback (room slots filled): vanilla rewards at round 1;
* bases: CS2026 + QoL, Fuse Area / AreaExpert, the palette mod, the all-mods ROM;
* human test: beat both rounds with the mid loadout.

**Effort:** about 1-1.5 days. If (b) is ever wanted, it needs all of 4.3-4.6 plus the reward gate shared with Double
Headhunter (move `dh_block` into a row-driven gate: Headhunter 0x6A/4/state 2/sub 4, Balore 0x6D/6/state 4/sub 6) and
a phase-2 throttle for the room slots: about 3-4 days, with cosmetic flicker that cannot be fully removed.

## 7. Open points and limits

* Emulator runs prove "no crash, no exhaustion, rewards once". The difficulty of two rounds (default 50 %) is a
  human-test result.
* The spike's palette-row and orphan fixes were done by the harness between frames. In the mod the same writes
  happen in the frame hook. A hit-stop or menu freeze stops both the hook and the body, so the order is the same:
  INFERRED from the dispatcher's documented behaviour (EMULATOR-TESTS 7).
* A soft reset during round 2, and real save/load cycles, were not run.

## 8. Corrections to bosses.md

* 2.4 and 2.5, the Balore row: `0x0820BBB0`/0, `0x081EC1EC` and the `0x02012FE4` writes in `FUN_080B6DEC` belong to
  the Chronomage. Code from `0x080B6B80` on is called from `Chronomage_Update` `0x080B71F8`; `boss-scan.mjs`'s
  region for Balore runs into it.
* Balore's real palette use is in 3.3 above.
* Balore's death is **state 4** (substates 0-6, rewards at the end of 6). State 5 is an idle of the
  `0x0200008E & 0x40` mode.
* Open question 4 is answered: the face is two sprites, the left half and the h-flipped right half. Swapping their
  flips mirrors it. Hands take a flip argument.

## 9. Reproduce

```
export PATH="$PWD/.tools/node:$PATH"; export AOS_ROM=<clean ROM>; S=<scratchpad>
node tools/emu/scripts/doubleBalore-spike-roms.mjs --out $S/dbs-work
node tools/emu/scripts/doubleBalore-spike.mjs --rom $S/dbs-work/dbs-nogate.gba --out $S/dbs-work --shots $S/ds-shots/doubleBalore-spike \
     --exp baseline,naive,same,offset,hflip,nogate
node tools/emu/scripts/doubleBalore-spike.mjs --rom $S/dbs-work/dbs-nogate.gba ... --exp hands,phase2 --x 352 --dx 96
node tools/emu/scripts/doubleBalore-spike.mjs --rom $S/dbs-work/dbs-gate.gba ... --exp killCopy,killOrig,sequel --x 352
node tools/emu/scripts/doubleBalore-spike.mjs --rom $S/dbs-work/dbs-nogate.gba ... --exp sequel --end --p2first --hp 3000 --tag end
node tools/re/diamond/rom-query.mjs fn 0x080B5C38      # BaloreCreate; 0x080B5DC0 update, 0x080B594C death, 0x080B4FB0 hands
```

## 10. Implementation (work package B2, 2026-10-19)

Variant (c) is built as its own experimental switch, **Double Balore (second round)** (`doubleBalore`, registry code
17; user guide docs/DIAMONDSOUL.md "Double Balore (second round)"). The Balore challenge's locked `double` parameter
stays off and points to it; both can be on together.

| Piece | What |
|---|---|
| `src-asm/diamond/doubleBalore/double_balore.asm` | frame hook 9, slot `0x087B6800` (924 B), RAM `0x0203F270` (0x10), spawn record uid 0x3C at `0x0203F2A0` (the reserved record; `layout.json` `spawnUids`); no vanilla site, no gate |
| `src/engines/diamond/mods/doubleBalore.ts` | checks his enemy entry (create / update) and four code literals (cutscene `0x080B67C4`, hand `0x080B4FD0`, arm `0x080B5054`, body `0x080B6A8C`), reads his HP (Fuse's stat randomizer applies) and his room record (256,128 in 8:1), writes the option block and the spoiler line |
| registry / presets | `hpPercent` 10-100 % (default 50); in "DiamondSoul (test, with experimental)" and in the dev preset "Test: Double Balore" (gym to Balore, mid loadout); not in "DiamondSoul (test)" |
| tests | `tests/diamond-doubleBalore.test.ts` (asm = TS, template, registry, option block, spoiler, refusals, real-ROM baselines, one emulator run); `tools/emu/scripts/doubleBalore-roms.mjs` / `doubleBalore-smoke.mjs` (plans p1, p2, fallback, single) |

The state machine is section 6's, with three differences found while building it:

* **The hands always hide before the kill.** Every real kill passes his phase-2 threshold (1999 HP) first, so his hands
  retract (state 7, 8) and wait in state 9 when he dies; the spike's "phase-1" kills set HP 1, which took that path
  too. Retiring them (hand state 10, arm state 3) is therefore part of every fight, not only of a phase-2 kill.
* **A free-room-slot check.** The spawn waits for at least 8 free room slots (body, three parts, two hands, two arms),
  so a nearly full room cannot give a body without its parts; it counts as a refused try.
* **A re-arm.** While round 2 runs his entry, a noted hand entry not yet taken by one of his hands is put back at row
  15 just before each hand asks for it (timer 56 / 24). Nothing changed those rows in any run (event bit `DBE_REARMED`
  never set); it only guards against a later change.

Results (VERIFIED, mGBA 0.10.5; numbers from the vanilla map unless noted):

| Check | Result |
|---|---|
| timeline after the killing blow | death substate 3 at frame 63, 4 at 96, 5 at 225 (CopperSoul2026 + QoL: 5 at 167-169); round 2 spawned in the next frame; round 1 deleted one frame after entering substate 6 (frame 258); round 2's hands at +9 / +41 frames; round 2 in state 2 after 130 frames |
| palettes | round 1's death particles load the fourth entry (`0x0820B92C`, row 0x10) before round 2 comes (vanilla); round 2 takes no new entry: body 0x0A, hands 0x0B / 0x0C, as round 1 |
| resources | VRAM slots 14 throughout; affine 4 after round 2's entry; round 2 in phase 2 for 3600 frames: at most 30 of 46 room slots, 39 particles, 8 affine, 57 OAM entries on screen on every base but the speed-rolled one (below); every body and hand with a valid palette entry; the player's update pointer intact |
| rewards | round 1: no orb, no soul, BossFlags bit 6 clear, fight bit on, equipment unchanged (no QoL gear reset); round 2: one orb, one soul, BossFlags `0x9C40`, fight bit off, QoL gear reset once, Soma in control |
| EXP | each Balore gives his 16000 EXP (`EnemyCheckDrops` at the killing blow): 1092 -> 17092 -> 33092 in the gym |
| fallback | every free room slot filled before the trigger: 30 refused tries, state failed, round 1's vanilla orb, soul and flag |
| Balore challenge (windy) | runs in round 1, stops at his killing blow, runs again within 10 frames of round 2 appearing (no new warm-up: nothing interrupts the boss context's armed frames), stops at round 2's killing blow |
| bases | vanilla map; CopperSoul2026 + QoL 424242 and 777 (QoL first; his HP 2840 / 3160, so round 2 at 50 % starts in phase 2); all-mods test ROMs of the vanilla map, Fuse Area (boss shuffle: Balore behind 2:16) and CopperSoul2026 with the palette mod |
| speed roll | on the all-mods Fuse Area ROM Balore rolled +100 %: round 2's 3600 frames of phase 2 reached 46 of 46 room slots; the control (plan `single`: one Balore alone in phase 2 for 3600 frames, same ROM) reached 45, so this is the speed roll's, not the second round's; further beams and flames then fail silently, no crash |

Verifier re-run (2026-10-19, same scripts): the Balore challenge bouncy on the vanilla map; CopperSoul2026 + QoL 424242
bouncy with `hpPercent` 100; Fuse AreaExpert 4242 windy (his HP 7560, round 2 3780); the all-mods ROMs of AreaExpert and
IronSoul: all checks pass. `doubleBalore-smoke.mjs` now sets a round 2 still above 1999 HP to 1900 a third of the way
into his 3600 frames (`forcedPhase2At`), because the bot alone never brought a high-HP round 2 into his second phase.
With the speed roll's +100 % (all-mods AreaExpert, as on Fuse Area) round 2 in phase 2 reached 46 of 46 room slots; one
Balore alone there reached 45.

Still open: no human play-test (fairness of 50 %, which with Fuse's stat randomizer is often all phase 2); QoL
softcore death, soft reset and save/load during round 2 were not run; Fuse AreaExpert was not run with this mod.

## 11. Implementation of the simultaneous variant (2026-10-19)

Variant (a) of section 5, two Balores at once at mirrored positions, is built as a second experimental switch, **Double
Balore (both at once)** (`doubleBaloreTogether`, registry code 18; user guide docs/DIAMONDSOUL.md "Double Balore (both
at once)"), next to the second round (section 10), which stays as it was. The two are never on together: the new
switch has `excludedBy: doubleBalore` (settings normalization, the engine, link decoding with a warning, the card's
greyed switch with its note; presets set one or the other). They share the spawn record of uid 0x3C.

The five workarounds of 4.3-4.6 are built into the ROM code, each tied to the game's own state, not to frame counts:

| Spike workaround (harness, frame-exact) | Built (where it runs, what it keys on) |
|---|---|
| 1. palette rows pre-set on the frame the copy's body / hands ask | **Guard A**: BLs at Balore's five `LoadPalette` calls (body `0x080B4600`, hand `0x080B4D22`, flare `0x080B511A`, floor flame `0x080B524C`, eye beam `0x080B5482`) to `dbt_loadpal` through the 8-byte trampoline `0x08107580` (r3: dead at every `LoadPalette` call). Row 7 (a body, r4 at that call): the entry of any other Balore body holding his palette; row 15 (a hand, r6): the entry of another hand with the same h-flip (side); anything else, or nothing to share: `LoadPalette`. A -1 is replaced by an entry holding his palette (else 0x0A), so his fades can never write through entry 0xFF. It runs inside his own create / first update: no timing. |
| 2. colour restore after the first death and after each phase-2 retract | **Guard B**: BLs at his four fades (hand fade-in `0x080B4764`, hand retract `0x080B4EC8`, body entry `0x080B575A`, body death `0x080B5BB0`) to `dbt_fade` through the 16-byte trampoline `0x08107588` (`push {r0}; ldr r0,[pc,#8]; mov r12,r0; pop {r0}; bx r12`: `FUN_0803C7B4` takes r0-r3). If a body in state 2 / 3 or a drawn hand in states 2-7 uses the entry (they never fade), the step belongs to another Balore: the row byte his code just wrote is set back to the steady row (0 body, 8 hand) and the steady colours are loaded. Nothing ever darkens, so there is nothing to restore; the game's unpause reload (`FUN_080682F4`, from the row bytes) stays right. Before a dying body's own fade (death substates 0-3) the frame hook moves him and his pupil to a hand entry nobody draws (`+0x2C` and the sprite palette bits `+0x5A`), so he fades there as in the game; with no such entry he stays lit and is hidden (`+0x58` bit 5) from death substate 5. Only a hand entry qualifies (`dbt_entry_free`): his palette at a hand row (8-15), named by at least one hand of this fight, no drawn hand on it, and no drawn sprite of the room or particle slots showing that OBJ palette (an arm draws with its hand's; it hides with it). **Never the attack entry** (fixed after the verification, finding F2): the first version took any entry with his palette and no `+0x2C` user, so when the dying one's flares had ended before his fade (the speed roll's double updates end them in death substate 3) and the survivor's fists were out, he moved to the attack entry and faded its row 16 to 7. `LoadPalette` never frees an entry during a room, so the survivor's next flares, eye beams and floor flames got -1 and guard A's fallback gave them entry 0x0A at row 0: his whole second phase in the body's colours (reproduced: verifier plan `p1then2` seed 72 on Fuse Area 4242 with every mod, 201 fallbacks, the attacks drawn with 0x0A at row 0; deterministically: smoke plan `attackEntry`, which removes the dying one's attacks in the game at his kill, 82 fallbacks with the first version, 0 now). |
| 3. retire the dead body's orphaned hands / arms | every frame while a body is dying: his hands in state 9 -> 10, his running arms (states 1-2) whose hand is hidden, retiring, gone or someone else's -> 3; whatever is left when he is deleted goes too |
| 4. re-anchor the copy's hands (`+0x24`) | every frame: each hand's anchor = the option block's for its body and side (h-flip = left), body x -/+ 192 kept inside 64..448: mirrored 64 / 352 (original), 160 / 448 (copy). Two fists of one side never share an anchor (engine, `dbtLayout`): where the clamp makes them equal, the fist of the body farther from that wall comes in by 96 px. Offset placement: 64 / 352 (original), 160 / 448 (copy); the first version gave both right fists 448 and they punched exactly on top of each other (verifier finding F3). |
| 5. reward gate (Double Headhunter's, retargeted) | not a gate: the frame hook deletes the first body to enter his reward substate 6 while the other Balore is still there, exactly as section 10's round 1 (his `SpawnSoulForBoss` / `Create_BossOrb` come at the end of substate 6). Double Headhunter's gate sites stay his alone, so both doubles combine. Both at substate 6 in one frame: the original is deleted. |

Further pieces:

* **Spawn in step.** The cutscene's last state creates the fighting body (`0x080B6A40`) and deletes itself. In the next
  frame the hook spawns the copy (var A 0, uid 0x3C, HP share), sets his h-flip (mirror), moves the original's
  `+0x40` to his room x (mirrored placement) and keeps the copy's face parts mirrored (pupil and hit-flash part flipped,
  right half unflipped; every frame, as the right half sets its own flip at its first update). Both then run their
  entry with a lag of one frame: their body descents and hand fade-ins write the same rows to shared entries. 60
  refused tries (fewer than 8 free room slots, or `Load_Entity` refused) leave a single vanilla Balore.
* **Current boss** (`0x02013220`): the copy's create made himself current boss; the hook puts the original back, then
  the survivor after the first killing blow (which set 0). Only 0 or one of the two is ever replaced.
* **Room slots: the throttle** (`dbt_throttle` / `dbt_sched` / `dbt_decide`; since section 12 a test-only option, off by
  default: every level lowers the beam rate below the game's). While both are up, a body whose next eye
  beam is due (phase 2 substate 1, beam timer 2 or less) is held (timer kept at 2) or let go, once per frame by the
  frame hook (it does not run while the entities are frozen, so hit-stop and menus count nothing):
  * turns: never while the other's eye beam (`0x080B53F9`, `+0x18` = his body) is there (a sweep lasts about 66
    frames) or was let go and has not come yet; when both are due, the one that has waited longer (`DBTR_WAITO` /
    `DBTR_WAITC`, frames since his beam came due) is asked first and the other waits for him; equal waits: the one whose
    beam did not come last (`DBTR_LAST`) goes first;
  * room: while fewer than the level's room slots are free, and (strict) while the other's floor flames (`0x080B5225`)
    burn, at most 240 frames counted from the frame his beam came due; a turn does not restart the count, and the cap
    still never starts a beam during the other's sweep (an earlier cap that cut the turn-taking let two beams overlap:
    46 of 46). So a due beam waits at most 240 frames plus the rest of one sweep;
  * a let-go beam is latched (`DBTR_GRANT`) until it has come (his substate leaves 1): the decision cannot flip while
    his timer runs out, also when the speed roll updates him twice in one frame. When it has come, `DBTR_LAST` and
    the per-body beam count (`DBTR_BEAMSO` / `DBTR_BEAMSC`) are set and the wait that preceded it is kept as the longest
    (`DBTR_MAXWAITO` / `DBTR_MAXWAITC`), for the emulator tests;
  * while no beam is due and none is let go (most frames), the throttle only clears the waits: no room scan.

  **Fixed after the verification (2026-10-19, finding F1 / DBT-THROTTLE-STARVE).** The first version evaluated the
  original first with "the other may start" = 0, so he won every tie, and a turn wait reset the waiting body's
  consecutive-hold counter, so its 240-frame cap could never be reached while the other's beam cycle (80 frames at 999
  HP or less, 40-64 at +100 % speed) was shorter than one sweep plus the flames' lifetime. Measured with that version
  (`tools/verify/doubleBaloreTogether/emu-single.mjs --plans fairness`, eye beams original / copy in 3600 frames):
  `normal` at 999 HP or less 27 / 1, `strict` 0 / 24 at 1200 HP or more and 0 / 28 at 999 or less; at +100 % speed
  `normal` 14 / 1 in 1800 frames (smoke `p2` on a `x2` ROM); the cap event never fired. The smoke test counted only the
  total. Now (same harness, same inputs):

  | `throttle` | Eye beams, first / second (HP 1200+; HP 999 or less) | Peak room slots (of 46) | Two beams at once | Longest wait of a due beam |
  |---|---|---|---|---|
  | `off` | 24 / 24 (HP 1200+); 32 / 24 (HP 300-1900, smoke `p2`) | 46 (full: further beams and flames fail) | yes (1192 frames) | - |
  | `light` (turns) | 23 / 24; 23 / 24 | 42 | no | 53 frames |
  | `normal` (default: turns, 18 free) | 14 / 14; 14 / 14 | 39 | no | 143 frames |
  | `strict` (turns, flames gone, 18 free) | 11 / 11; 11 / 11 | 39 | no | 213 frames |

  With Balore at +100 % (his speed class forced in a scratch ROM; smoke `p2`, HP 300-1900): `normal` 15 / 16 (peak
  39, longest wait 182 frames), `light` 14 / 12 (42, 92), `strict` 12 / 12 (38, 240: the cap fired); with every mod at
  once (Balore at +100 %) `normal` 15 / 16. A scratch ROM with an impossible reserve (40 free slots, `r40`): 9 / 8,
  the cap fired, longest wait 307 frames (240 plus the rest of a sweep).

  The smoke's `p2` plan now counts the beams per body (their `+0x18`) and checks that both fire about equally often,
  that only one sweeps at a time and that each body's longest wait stays within the cap plus one sweep; a scratch ROM
  with an impossible reserve (`r40`) checks that the cap fires. A first try with only a slot reserve (no turns) did not
  help: both beams start in the same frame, before any flame exists (46 of 46 at reserve 10 and 18).
* **Module**: `src-asm/diamond/doubleBaloreTogether/double_balore_together.asm` (2468 B in the slot `0x087BD000`,
  0x1000 from the reserve; RAM `0x0203F380`, 0x40; frame hook 10); `src/engines/diamond/mods/doubleBaloreTogether.ts`
  (checks his enemy entry and 15 code literals - cutscene, hand, arm, body, pupil, right half, hit-flash part, eye beam,
  floor flame, his palette at all five loads -; the engine checks the EXPECT bytes of the nine sites and the trampoline
  slots against the clean ROM or their CRC; reads his HP and room record; writes the option block, the nine BLs, the
  two trampolines and the spoiler line). `ds-alloc-check` maps the sites, the trampolines (French string tail, free
  under every Fuse / QoL option, BL distances 0x519D4-0x52F7C) and the slot.

Results (VERIFIED, mGBA 0.10.5, `tools/emu/scripts/doubleBaloreTogether-smoke.mjs` on ROMs from
`doubleBaloreTogether-roms.mjs`; gym mid loadout, god mode, the bot fighting, HP held in RAM; every plan on every ROM;
re-run 2026-10-19 after the verification fixes on 19 ROMs, 1098 checks, all passed):

| Check | Result |
|---|---|
| entry | the copy 1 frame after the first body; body on the first one's entry (0x0A), hands on the same-side entries (0x0B left, 0x0C right): 3 of 4 entries in use, no -1 fallback, VRAM slots 14 as with one; anchors 64 / 352 / 160 / 448; mirror flips as set; current boss = the original |
| phase 1, 3600 frames | both in state 2 (the copy in state 3 where his share starts him in phase 2); every steady body / drawn fist on its entry at its steady row with the palette data's colours (OBJ palette buffer compared every 30 frames); at most 18 room slots (38 when the copy starts in phase 2), 9 affine matrices (12), 64 particles, 90 OAM entries on screen (offset placement: both faces in view), the player entity untouched |
| phase 2, 3600 frames | both in state 3; colours as above, and every flare, eye beam and floor flame on an entry holding his palette at row 16; with the default throttle at most 40 of 46 room slots (39 offset, 39 at +100 %), 13-16 eye beams per body and never two at once, the longest wait of a due beam 105-182 frames, 15 affine (enemy range 24), 29-60 particles, 47-87 OAM entries on screen |
| first death, either order (both in phase 2) | the dying one moved to entry 0x0B and faded there; the survivor's colours checked every other frame through the whole death; his hidden fists and arms retired (4); deleted on entering substate 6: no orb, no soul, BossFlags bit 6 clear, fight bit on; current boss = the survivor |
| first death with the survivor in phase 1 (`mixed`) | guard B held 24 fade steps (the retracting fists on entries the other's punching fists share); no free entry, so the dying one stayed lit and was hidden at substate 5; the survivor's fists kept their colours; his later phase-2 attacks on the attack entry at row 16 |
| attack entry (`attackEntry`, F2) | the one in phase 2 killed between two eye beams while the other punches, his flares (and beam and flames, if out) removed in the game at once: nothing names the attack entry during his death substates 0-3, yet he is never moved to it (its row stays 16; first version: moved, 82-108 fallbacks); hidden at substate 5, deleted before his rewards; the survivor's phase 2 for 900 frames: every attack at row 16, no fallback |
| last death | exactly one orb and one soul in total, the soul message, BossFlags bit 6, fight bit off, module state done, Soma in control |
| pause menu | 120 frames in the menu: the colours right after the unpause reload, both fight on |
| arena effect (windy, bouncy, both) | runs while both fight, keeps running through the first death, stops after the second killing blow |
| bases | the vanilla map (defaults; offset without mirror; windy; bouncy; both), CopperSoul2026 + QoL 424242 in both orders (his HP 2840: the copy has 1988 and starts in phase 2) and 777 QoL first (3160 / 2212), Fuse AreaExpert 4242 (7560 / 5292), the speed roll's every-type-faster profile (+50 % for every Balore entity: double updates), Balore at +100 % (`x2`), every DiamondSoul mod at once with this switch instead of the second round (vanilla map with Balore at +100 %; Fuse Area 4242, where the wild roll gives Balore +100 %); `p2` alone with `t-light`, `t-strict`, `t-off` (also `x2` with light / strict) and the impossible reserve `r40` (the cap fired; longest wait 307 frames) |
| fists | anchors of one side never equal (offset placement: 64 / 352 / 160 / 448); stacked drawn fists in at most 2 of 120 samples (a crossing in passing) |
| watchdog | no crash, reset or hang in any run (about 20000-23700 frames per full ROM) |

Not run: a QoL softcore death, soft reset or save/load during the fight; a human play-test. The gym's B (hooks off)
through the first death was run by the verifier (`tools/verify/doubleBaloreTogether/stress.mjs`, plan `hooksKill`):
with the frame hook off, the first death is vanilla (his own orb and soul, BossFlags bit 6, the doors open; two orbs
and two souls in all), his hidden fists and arms stay, the room can fill to 46 slots; no crash. Documented as a
test-build limit (docs/DIAMONDSOUL.md). The gym's Up lowers both Balores (every room entity with the boss's id).

Open design questions for the play-test (as built in this section; section 12 answered the first two): the copy's share
(70 %, often already phase 2 with Fuse's stat randomizer; now 100 %), the default throttle (`normal` = 14 + 14 eye beams
in 3600 frames, about one Balore's beam rate from two places; `light` 23 + 24, the harder choice; `strict` 11 + 11; now
off: each at the game's rate), and whether the mirrored face (its look towards Soma mirrored too) reads well.

Reproduce:

```
export PATH="$PWD/.tools/node:$PATH"; export AOS_ROM=<clean ROM>; S=<scratchpad>
node tools/emu/scripts/doubleBaloreTogether-roms.mjs --out $S/dbt --build vanilla --build vanilla:windy --build vanilla:bouncy \
     --build vanilla:both --build vanilla:offset+nomirror --build vanilla:fast --build CopperSoul2026:std:424242 \
     --build CopperSoul2026:qolfirst:424242 --build CopperSoul2026:qolfirst:777 --build fuse:AreaExpert:std:4242 \
     --build vanilla:x2 --build vanilla:all+x2 --build fuse:Area:all:4242
node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --dir $S/dbt --out $S/dbt-shots --long 3600
node tools/emu/scripts/doubleBaloreTogether-roms.mjs --out $S/dbt-t --build vanilla:t-off --build vanilla:t-light --build vanilla:t-strict \
     --build vanilla:r40 --build vanilla:x2+t-light --build vanilla:x2+t-strict
node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --dir $S/dbt-t --out $S/dbt-t-shots --plans p2 --long 3600
node tools/verify/doubleBaloreTogether/emu-single.mjs --out $S/fair --plans single,fairness   # per body, both HP bands
```

## 12. Both second phases at the game's rate (2026-10-19)

The user's request after section 11: every copy at 100 % HP; the eye-beam rate unchanged, i.e. each Balore at his own
vanilla rate (the default throttle `normal` gave each about half of it: 14-16 eye beams per 3600 frames against 27 for
one Balore above 999 HP and 43 at 999 or less: the rate plan's baseline below; the earlier fixed-HP fairness method of
section 11 counted 28); a true double in phase 2 (both full patterns at once, beams may
overlap, one mirrored), accepting palette artifacts that never touch hitboxes, damage, timing or the visibility of a
threat. The spike for it (work package S, docs/re/diamond/double-balore-phase2.md) found palettes no obstacle and named
the blockers: room slots, then CPU. This section is its implementation in `doubleBaloreTogether` (VERIFIED in the
emulator unless marked).

### 12.1 What changed

| Piece | Before (section 11) | Now |
|---|---|---|
| copy HP (`copyHpPercent`) | 70 % | **100 %** (adjustable 10-100 %) |
| eye beams in phase 2 | the throttle `normal` made them take turns and wait for 18 free room slots | **each on his own vanilla schedule**, at the same time as the other; the throttle is a test-only parameter (`testOnly`, dev builds), default `off`; a production build reads an old link's level as off with the "test variants" warning; its choice order is unchanged (link codec) |
| hidden fists of a body in phase 2 | stayed until his death | **retired** (hand state 10, arm state 3; `dbt_part` / `dbt_retiring`: body state 3 with `DBTF_CAPACITY`, or 4) |
| his four phase-2 room spawns | `GetRoomEntitySlot` (46 slots, a null means no beam / flare / flame) | **`dbt_slot`**: room slot while more than `DBTO_ROOMKEEP` (16) are free, else a particle slot while more than `DBTO_PRESERVE` (24) particle slots are free, else the kept room slots; counts per body |
| the floor flame's embers (`Particle_Create`, visual) | all | **`dbt_ember`**: while both are up, left out when born more than `DBTO_EMBERCULL` (64) px outside the view, while `DBTO_EMBERCAP` (24) generic particles exist, or while those plus his floor flames reach `DBTO_EMBERBUDGET` (40) |
| the eye beam's hum stop | always | **`dbt_hum`**: left out while another eye beam sweeps (states 1-2) |
| `dbt_entry_free` (where a dying one fades) | needed a hand of this fight naming the entry | a hand row (8-15) of his palette with no drawn user; nobody needs to name it (the fists are retired) |
| sites / trampolines | 9 / 2 | **16 / 5**: `bl 0x0806DFF8` at `0x080B587C`, `0x080B589E`, `0x080B58FE`, `0x080B552C` (r3 trampoline `0x08107598`; r1-r3 dead at all four: the result goes to r2 and r3 is written before it is read), `bl 0x08045CEC` at `0x080B5344`, `0x080B53A6` (r12 trampoline `0x08107568`: r0-r3 are its arguments), `bl 0x08013E18` at `0x080B55EA` (r3 trampoline `0x08107578`: r3 is popped over right after) |
| module | 2468 B, option block 0x28 B, RAM 0x30 B | 3156 B of the 0x1000 slot, option block 0x30 B, RAM 0x40 B (the whole block) |

Everything new acts only while the copy's fight runs (`dbt_cap_on`: `DBTF_ON` and `DBTF_CAPACITY`, state FIGHT or ONE,
not the `0x0200008E & 0x40` mode); a single Balore after a refused spawn, and every other moment, runs the game's code
(the "lone" baseline below is exactly that case and fires like the gym-only ROM of the spike: 27 / 459 and 43 / 730).
The ember rules act only while both are up (FIGHT). The frame hook counts the generic particles and his floor flames
once a frame (`dbt_count_p2`), so an ember decision costs a few RAM reads. The engine checks two more literals (his
flare `0x080B58F0` and the generic particle `0x08045D50`), the EXPECT bytes of the seven new sites, and the three new
trampoline slots against the clean ROM or their CRC (`layout.json`: `0x705C4E3E`, `0xAE8110B4`, `0x2BF0605F`).
`ds-alloc-check`: the new sites and slots are written by no Fuse or QoL option; BL distances 0x51C96-0x52220.

Why particle slots are safe for mechanical entities (spike 3.5, VERIFIED): `UpdateEntities` updates and draws slots
0x00-0xCF; the hitbox index is the slot index (table `0x03001A58 + index * 8`); every entity checks its own collisions;
59 of the game's own hitbox entities, the boss orb and the soul are allocated there. In every run below every floor
flame sampled in a particle slot while burning had its hitbox armed (`+0x72` bit 0), e.g. 9636 of 9636 samples.

### 12.2 Tuning (VERIFIED, vanilla map, the bot fighting, 3600 frames, both pinned at 300-999 HP with their beam timers in step: the worst case)

| Rule | Lag frames (of 3600) | Embers left out |
|---|---|---|
| none (`cap0+cull0+budget0`) | 1126 (half a cycle apart 1160) | 0 |
| cap 24 alone (`budget0`) | 203 (188) | 49 % |
| cap 16 alone (an intermediate build) | 70-82 | 64 % |
| **cap 24 + cull 64 + budget 40 (default)** | **32 (31)** | 77 % |
| one Balore alone | 0 | - |

The budget exists for the speed roll: with Balore at +100 % (both above 999 HP) a cap alone left 1590-1661 lag frames,
the budget 440-456, and no embers at all 423-457 (the flames themselves: mechanical, kept). `keep` 0 (particle slots
only when the room is full, the spike's design 1) gave the same lag as 16 and filled the room to 46; 16 keeps every
other room spawn the 16 slots one Balore leaves free.

### 12.3 Acceptance (VERIFIED)

`doubleBaloreTogether-smoke.mjs`, every plan (`setup`, `p1`, `p2`, `origFirst`, `copyFirst`, `mixed`, `pause`,
`attackEntry`, and the new `rate`), on 16 ROMs with two Balores (11 configurations and 5 controls) from
`doubleBaloreTogether-roms.mjs`, plus 8 one-Balore baselines, each two-Balore ROM against its own "lone" ROM
(spawn tries 0: the copy never comes, one Balore with the same module counters). `rate`: both pinned to one HP band (hi
1200-1999: a beam every 128 frames; lo 300-999: every 80), their beam timers set in step or half a cycle apart once, then
3600 frames with the bot fighting; eye beams and floor flames counted by the module per body and normalised to 3600 game
frames.

| ROM | Eye beams per 3600 game frames, first / second (alone) | Floor flames (alone) | Failed spawns | Lag frames, hi; lo (alone) |
|---|---|---|---|---|
| vanilla (defaults) | hi 27 / 27 (27); lo 43.4 / 42.4-43.4 (43) | 458-459 (459); 720-729 (730) | 0 | 0-3; 31-32 (0; 0) |
| vanilla, windy | 27.1-28 (27); 42.8-43.9 (43) | 460-462; 724-732 | 0 | 3-8; 71-87 |
| vanilla, offset without mirror | 27-27.1; 42.7-43.7 | 457-460; 720-730 | 0 | 5-8; 58-83 |
| CopperSoul2026 + QoL 424242 | 27 / 27 (27); 42.3-43.5 (43) | 457-459; 719-728 (459; 730) | 0 | 2-3; 25-41 (0; 0) |
| CopperSoul2026 + QoL 777, QoL first | 27 / 27; 42.4-43.4 | 458-459; 721-729 (459; 729) | 0 | 0-1; 34-37 (0; 1) |
| Fuse AreaExpert 4242 (7560 HP each) | 27 / 27; 42.3-43.4 | 457-459; 720-729 | 0 | 1-2; 28-30 (0; 0) |
| speed roll every type +50 % | 41 / 41 (41); 64.6-64.7 (65.5) | 688-699 (697); 1083-1093 (1097) | 0 | 355-358; 1093-1096 (1; 303) |
| Balore +100 % | 54.7-55.8 (54.7); 85.3-87.2 (87.1) | 920-931 (929); 1436-1457 (1446) | 0 | 440-456; 1697-1742 (47; 1658) |
| every mod at once, Balore +100 % | 54.3-55.8 (55.5); 85.9-87.9 (86.1) | 915-928 (929); 1439-1451 (1444) | 0 | 1082-1094; 1756-1758 (163; 1718) |
| Fuse Area 4242, every mod at once (wild roll: Balore +100 %) | 53.7-55.3 (55.3); 85.6-85.8 (87.5) | 911-923 (929); 1431-1445 (1446) | 0 | 1186-1193; 1749-1754 (151; 1708) |

Every body is within 4 % of one Balore alone, beams and flames (the check is +-15 %). Both eye beams swept at once in
437-445 of the 900 samples (in step, above 999 HP; 693-890 at 999 or less or with the speed roll). Peaks: room 30-31 of
46 (one alone 29-30; at +100 % one alone fills all 46 and loses a flame now and then, as in the game), particles 32-64
of 135, affine 6-12 of 24 (one alone 8: his hidden fists), OAM on screen 46-83. 27-95 eye beams per run ended while the
other's still swept: the hum was left on. `p2` (from 1900 HP, the bot lowering them freely): failed spawns 0, 8 fists
and arms retired, 17 floor flames per beam on every ROM. Deaths: both orders on every ROM (the dying one moved to
entry 0x0B and faded there; the survivor's colours checked every other frame; deleted on entering substate 6; one orb
and one soul after the second death, BossFlags bit 6, the fight bit off, Soma in control), the mixed death (hidden, not
repointed) and `attackEntry` (the attack entry never taken). The pause menu, windy. 1402 of 1414 checks passed: every
non-control ROM passed every check; the 12 others are the control `nocap` (the capacity rules cleared in a scratch ROM), which must fail and shows what the rules
prevent: the room full (46), 255+ failed spawns per run, floor flames 297-324 per 3600 frames above 999 HP (459) and
474-516 at 999 or less (730), up to 5 eye beams per Balore lost (37.7 instead of 43), affine 15. The test throttle
`normal` still works (`p2`: 24 / 23 eye beams, fair, never two at once).

Screenshots (scratchpad `dbt3/m/shots/<rom>/<rom>-montage.png`) show both faces, both beams, the floor flames and
their smoke in their colours, no black or garbled sprite; the dimmed frames are the game's death flash. (They do not show the
per-scanline sprite budget, which two second phases exceed: section 13.)

Not run: a QoL softcore death, soft reset or save/load during the fight; the gym's B through the first death with
these rules (section 11's verifier run predates them); sound (headless: the hum fix is inferred from the code and
counted in RAM). Lag is the emulator's frame-exact count, not a hardware measurement. Both bodies were pinned to the
same HP band; a real fight drifts between in step and half a cycle apart, both measured. No human play-test.

Reproduce:

```
export PATH="$PWD/.tools/node:$PATH"; export AOS_ROM=<clean ROM>; S=<scratchpad>
node tools/emu/scripts/doubleBaloreTogether-roms.mjs --out $S/m --build vanilla --build vanilla:lone --build vanilla:x2 --build vanilla:x2+lone \
     --build CopperSoul2026:std:424242 --build CopperSoul2026:lone:424242 --build fuse:AreaExpert:std:4242 --build fuse:AreaExpert:lone:4242 \
     --build fuse:Area:all:4242 --build fuse:Area:all+lone:4242 --build vanilla:nocap
node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --rom $S/m/dbt-vanilla-lone.gba --json $S/m/lone.json          # the baseline (rate)
node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --rom $S/m/dbt-vanilla-std.gba --baseline $S/m/lone.json --json $S/m/std.json
node tools/emu/scripts/doubleBaloreTogether-smoke.mjs --rom $S/m/dbt-vanilla-nocap.gba --plans rate --baseline $S/m/lone.json --json $S/m/nocap.json
```

## 13. The OBJ line budget (2026-10-19, verifier finding DBT2-OBJ-LINE-DROPOUT)

The verification of section 12 found that two second phases ask more of the GBA's sprite hardware than one screen line
can draw: parts of the faces and of the eye beams went missing, and with the speed roll's +100 % some floor flames lost
scanlines too. This section is the fix in `doubleBaloreTogether` (VERIFIED in the emulator unless marked).

### 13.1 The limit and the game's sprite pipeline (VERIFIED)

* GBATEK: at most 1210 OBJ cycles per scanline (954 with DISPCNT bit 5, "H-blank interval free"; this room runs with
  DISPCNT `0x1F00`, so 1210); a normal sprite costs its width, an affine one 10 + 2 x its width (double size counted
  double). The hardware evaluates OAM in order and draws nothing more on a line once the budget is spent.
* mGBA 0.10.5 emulates it (`src/gba/renderers/common.c` `GBAVideoRendererCleanOAM`: per-sprite cycles as above, and a
  sprite with x >= 240 and x + width < 512, wholly left or right of the view, is dropped before the count;
  `video-software.c`: a sprite is charged after it is drawn, and the line stops when the cycles left reach 0). GBATEK
  charges a sprite whose scanlines are in view whatever its x; which of the two the hardware does is not settled here,
  so every number below is given under both: **mGBA** (the emulator's model) and **conservative** (every sprite with a
  scanline in view charged its whole width, and drawn only when it fits whole: the verifier's model).
* The game builds its sprites each frame into a sprite list (`0x03000058`, 256 x 12 bytes, chained per z value through
  `0x03001958`; the count at `0x030019D8`), and `Sprite_Update` (`0x0803DF70`) turns it into the shadow OAM `0x03000C58`
  (an ARM routine in IWRAM at `0x03004F70`, then the affine parameters) in z order: Soma's hit numbers and sparks,
  the generic particles (embers, z 13), Soma, the floor flames and flares (z 19), the eye-beam segments (z 20), the door
  (z 22), the faces (z 28-31). The game loop (`FUN_080001F4`) calls `Sprite_Update` at `0x08000250` right after
  `UpdateGameState` and copies the shadow to OAM later in the same loop, after the VBlank wait (`FUN_0803E594`, DMA
  from `0x03000C58` to `0x07000000`): OAM of frame k+1 = the shadow at the end of frame k, 1024 of 1024 bytes in the
  emulator. The faces come last, so they lose scanlines first, then the eye-beam segments.
* Purely visual sprites in this fight: the generic particles (`Particle_Create`, OBJ palette 6 / 7, 8 x 8 or 16 x 16;
  no hitbox), his flares (64 x 64 affine on the attack entry; no hitbox, spike 3.1). The eye beam has no hitbox
  either, but it shows where the flames come: kept. The floor flames, faces, fists and arms have hitboxes: kept.
* Reordering the OAM (purely visual sprites last) is not an option: between sprites the hardware shows the one first
  in OAM, so a flare moved behind a face would vanish behind it.

### 13.2 The pass (`dbt_obj`, `dbt_obj_pass`)

`0x08000250` `bl Sprite_Update` becomes a BL to the 8-byte r3 trampoline `0x08107560` (French text; r0-r3 are dead
after the call, r4 / r5 are callee-saved) -> `dbt_obj`, which calls `Sprite_Update` and then, while the frame hook armed
it (both Balores up and one of them in his second phase: the attack entry is loaded; the stamp at most 60 frames old,
so hit-stop freezes, which skip the hook, still get the pass), in game outside menus, fits the shadow OAM:

1. every entry the game wrote this frame (`[0x030019D8]`): one wholly outside the 240 x 160 view (x >= 240 and
   x + width <= 512, or below line 160 without wrapping into it) is disabled (mode 2: it showed nothing; under the
   conservative model it cost cycles); the others' cycles go into a difference array of 2-scanline bands (on the game
   loop's own stack, 340 bytes; the game's deeper calls use more every frame);
2. only when a band is over the budget (2-3 % of the frames at the game's speed): the purely visual sprites are
   noted - generic particles (OBJ palette 6 / 7, not affine, at most 16 x 16, below the HUD's rows, before his first
   attack sprite: never the door or anything behind his attacks) and his flares (his attack entry, 64 x 64 affine,
   single size) - and each one whose bands are over somewhere is left out of this frame, particles first, then flares,
   the bands updated after each;
3. when a band is still over and the floor flames with everything before them already exceed the budget (only with
   the speed roll's +50 / +100 %), the flames' OAM order is reversed on odd frames: the flames at the end of the
   order, which lose scanlines, are among the first on the next frame.

Never left out: a floor flame, an eye-beam segment, a face, a fist, an arm, Soma's sprite. Option block byte `0x2D`
(rules: cull 1, particles 2, flares 4, flame order 8; `0x0F`) and `0x2E` (cycles per scanline, 1210; 256 fewer when
DISPCNT bit 5 is set); RAM `0x0203F3C0` (32 bytes: arming, the attack entry, and counters for the tests: passes,
particles and flares left out, frames still over, frames the flames overflowed and were reversed, the costliest band
before and after the pass, the scanlines a pass took). The module grew to 4864 bytes, so its slot is 0x1800 bytes now
(from the reserve after it). `ds-alloc-check`: `0x08000250`-`53` and `0x08107560`-`67` are written by no Fuse or QoL
option (the QoL's Dawn of Sorrow doppelganger option writes `0x08000256`-`59`, the next instructions).

Cost: about 7-8 of the frame's 228 scanlines per frame while it runs (REG_VCOUNT before and after, mean 7.8 over 1150
passes; the frames that leave sprites out take more). The game is close to its limit in this fight, so that shows as
lag (below). Phase 1 gets no pass (nothing purely visual to leave out there), so no cost.

### 13.3 Acceptance (VERIFIED)

`doubleBaloreTogether-smoke.mjs`, the plans of 12.3 (all of them on the vanilla map defaults, windy, every mod at once
with Balore +100 %, Balore +100 %, CopperSoul2026 + QoL 424242 and Fuse AreaExpert 4242; `p2`, `rate` and one death
order on offset without mirror, the speed roll +50 % and CopperSoul2026 + QoL 777 QoL first, also the pause menu there),
on 11 two-Balore ROMs (9 configurations and the controls `obj0`, the pass off, at the game's speed and at Balore
+100 %: `rate` only) and 6 one-Balore baselines, all built from the final code; the `rate` plan now also reads OAM every 4 frames (900 samples per run) and checks
it: at the game's speed no floor-flame scanline lost, eye-beam segments in at most 1 % and faces in at most 3 % of the
samples (20 % with `offset`); with the speed roll at most 2 % of the flame sprites cut, 1 % whole. **1129 of 1129
checks passed** (`offset` with its own bound; the 3 % bound failed there 3 times: the numbers below). Eye beams and floor flames
per Balore still within 4 % of one Balore alone everywhere, 0 failed spawns.

Samples (of 900 per run) in which a kind of sprite lost scanlines, mGBA model (conservative in brackets); runs with
both pinned above 999 HP (hi) or at 999 or less (lo), ranges over beam timers in step and half a cycle apart:

| ROM | Faces hi | Faces lo | Eye-beam segments lo | Floor flames | Frames with a flare left out (hi; lo) | Lag frames of 3600, hi; lo |
|---|---|---|---|---|---|---|
| vanilla, the pass off (`obj0`) | 2 (15-42) | 8-10 (115-165) | 0 (5-11) | 0 | - | 0-3; 33-42 |
| vanilla (defaults) | 0 (0-3) | 1-4 (2-6) | 0 (0) | 0 | 7-48; 68-76 of about 3500 | 10-12; 100-124 |
| CopperSoul2026 + QoL 424242 / 777 QoL first / Fuse AreaExpert 4242 | 0-1 (0-4) | 0-8 (0-14) | 0 (0) | 0 | 3-35; 54-116 | 4-16; 93-146 |
| vanilla, windy | 1 (1) | 2-9 (3-17) | 0-1 (0-1) | 0 | 57-59; 147-403 | 36-37; 328-386 |
| vanilla, `offset` (faces overlap, both always in view) | 4-43 (4-45) | 36-142 (54-172) | 0-3 (0-13) | 0 | 279-539; 1414-1423 | 42-74; 464-602 |
| ... the pass off (`offset` + `obj0`, a separate run, in step) | 110 (278) | 350 (680) | 53 (174) | 0 | - | 5; 81 |
| speed roll +50 % | 1 (1-4) | 55-124 (87-139) | 31-68 (72-108) | 0-6 of 15973-16649 flame sprites cut (0-2 whole) | 99-124; 483-577 | 691-710; 1421-1522 (one alone 1; 311) |
| Balore +100 % | 2-17 (2-21) | 155-182 (191-227) | 119-146 (216-217) | 1-48 of 19388-20371 (0-23 whole) | 103-134; 662-776 | 950-964; 1747-1749 (alone 42; 1658) |
| ... the pass off (`x2` + `obj0`) | 24-56 (333-339) | 238-331 (677-715) | 124-207 (677-700) | 1-6 (222-226 samples) | - | 521-575; 1696-1742 |
| every mod at once, Balore +100 % | 22-35 (39-41) | 270-355 (329-397) | 237-283 (327-370) | 125-246 of 21540-21958 (0-64 whole) | 350-369; 1056-1195 | 1563-1573; 1759-1760 (alone 161; 1718) |

* At the game's speed (the default placement) no floor flame or eye-beam segment loses a scanline in the mGBA model
  (one windy sample excepted), and the faces lose some in at most 1 % of the samples (conservative model: 18 % -> 0.7 %
  at 999 HP or less). The flare at an eye is left out of a frame in 0.2-1.6 % of the frames above 999 HP and 2-3 % at
  999 or less (windy: up to 12 %).
* `offset` (not the default) shows both faces on the same lines at all times: even with every flare out, the faces
  lose scanlines in 5-16 % of the samples (39 % without the pass) and the flares are left out in about half the frames.
* With the speed roll the floor flames alone fill the floor's lines at 999 HP or less. Frame by frame (vanilla map,
  Balore +100 %, 999 HP or less, in step, 1800 frames, every frame): with the pass a flame sprite lost scanlines in 40
  frames, never more than 2 frames in a row, 26 times a small one whole; without it in 72 frames, up to 22 frames in a
  row (one flame partly hidden for a third of a second), never whole. Faces and eye beams still lose lines often
  there.
* **Lag.** The pass costs CPU in the frames that are already the heaviest: lag frames per 3600 at 999 HP or less went
  from 33-42 to 100-146 at the game's speed (default placement; above 999 HP from 0-3 to 4-16), windy 328-386 (71-87
  before the pass, section 12.3), `offset` 464-602 (81), +50 % 691-710 above 999 HP and 1421-1522 at 999 or less (355-358 and 1093-1096
  before), +100 % above 999 HP 950-964 (521-575 without the pass; at 999 or less 1747-1749 against 1696-1742: the game is
  lag-bound there either way). Lag slows the whole game evenly; it changes no timing between the two Balores.
* Phase 1 (both punching, the pass not running; vanilla map, 3600 frames, OAM every 4): the eight fist and arm sprites
  (64 x 64 affine, 138 cycles each) fill a line when they are at one height: the faces lost scanlines in 80 of 900
  samples (mGBA; 170 conservative), a fist or arm in 7 (13). Nothing purely visual to leave out there.
* Montages: scratchpad `fx/m/o/<rom>/<rom>-montage.png` (every plan) and `fx/shot/both/dbt-vanilla-std-phase2-both-firing-montage.png`
  (both Balores in phase 2, both flares, two eye beams sweeping at the same moment, the faces whole; the OAM check of
  each frame: no scanline lost under either model).

Not run: the hardware (the off-view question of 13.1 included); human play-test (the flare blinking, the slowdown).

Reproduce: as 12.3, plus the controls `--build vanilla:obj0 --build vanilla:x2+obj0` (`--plans rate`).

## 14. Stacked (2026-10-20, after the user's play-test)

The user's play-test: the first phase of section 11's simultaneous variant (side by side, mirrored) is not beatable;
the user asked for one test build with the two Balores **overlaid directly on top of each other**, and retired the
second round (section 10) and both earlier test builds. Built in `doubleBaloreTogether` (title "Double Balore (stacked)";
VERIFIED in the emulator unless marked):

| Piece | Before (sections 11-13) | Now |
|---|---|---|
| placement | `mirrored` (default: the first at x 160, the copy h-flipped at 352) or `offset` | **stacked**: the copy on the first one's spot (x 256 in 8:1), not mirrored, nobody moved; `placement` / `mirror` retired (registry `retired`: never shown, always `stacked` / off; an old link decodes to stacked with one warning; the choice values stay for the codec) |
| fist anchors | four distinct (64 / 352 / 160 / 448) | the game's own for both pairs (64 / 448): each side's two fists from one place, each pair with its own timing (they often punch a frame apart: the copy came a frame later) |
| bob | the copy's own | **in step** (`dbt_sync`, option byte `0x1F` bit 0, event `0x10000`): while both idle in phase 1 (state 2, substate 1) the hook copies the first one's bob timer `+0x0D` and y `+0x44` to the copy before the entities update. FUN_080B577C (state 2) does `y -= sin(timer << 8) / 8; timer++` and nothing else with them, so the faces stay at one y (every sample of every run); a frame behind, they sat a pixel apart now and then |
| OBJ pass | phase 2 only: off-view cull, particles / flares left out on full bands, flame order | **step 0, both phases: exact duplicates drawn once** (rule bit `0x10`, default rules `0x1F`; `OBJR_DUPS` = how many in the last pass); phase 1 runs step 0 only |
| second round (`doubleBalore`) | its own switch, excluded this one | **retired** (`DsModDef.retired`): never on (normalization), no card row, no preset, never written; its code, template and link code 17 stay; an old link decodes with a warning |
| presets | "Test: Double Balore", "Test: Double Balore (both at once)" | **"Test: Double Balore (stacked)"** (`test-double-balore-stacked`: this mod and the gym to Balore, mid loadout) |

**Step 0 (exact duplicates).** Every entry the game wrote this frame is checked: not affine, OBJ palette 4 (hit flash)
or 10-13 but the attack entry -> attributes 0-2 must equal those of an earlier kept entry; affine mode 1, square
64 x 64, OBJ palette 10-13 (fists, arms, flares) -> attributes 0-2 equal but the matrix index (attribute 1 bits 9-13),
and the two matrices' four parameters equal (or the same matrix). Such an entry is disabled (mode 2, as the cull does):
it covers exactly the same pixels with the same tiles, palette and priority under the earlier one, which the hardware
shows first, so the picture cannot change; the line gets its cycles back. Floor flames (the attack entry, not affine)
and eye-beam segments (affine 32 x 32) are not compared (dozens per frame, rarely the same). Search: the kept entries
(at most 32) are compared first at the "hint" (the kept entry after the last match: the copy's sprites of one z value
repeat the original's in the same order right after them, VERIFIED in OAM dumps, e.g. 12, 13 | 14, 15 / 16-18 | 19-21 /
22, 23 | 24, 25), then the last 8 kept ones, newest first; a duplicate farther back would only be drawn twice. Cost
(REG_VCOUNT before / after): about 5 of 228 lines a frame in phase 1 (25-35 entries); about 9 for the whole pass in
phase 2. A first version ran the whole pass in phase 1 too (cull and band costing, about 4 more lines) and, with
particle shedding there, up to 75 lines in single frames: lag doubled (90 against 42 of 900 frames); phase 1 now runs
step 0 alone (47 of 900 against 42 with the pass off, scripted input).

**A/B check of step 0** (`tools/emu/scripts/doubleBaloreTogether-dedupe.mjs`): scratch ROMs `objr17` (cull + step 0)
and `objr1` (cull) of the vanilla map from one savestate, the same scripted input every frame (walk under the face and
back, attack every 14 frames, jump), B re-loading A's state every 240 frames (only a lag frame in one of them splits the
two). In every frame the two games were in step, OAM(A) was byte for byte OAM(B) with exactly the entries the JS model of
the rule finds disabled, and wherever B's lines fit the budget the two screens were pixel for pixel equal:

| Run (3600 frames) | Frames in step = compared | OAM(A) = model(OAM(B)) | Screens compared / identical | Duplicates merged (face sprites / fists) | B over budget |
|---|---|---|---|---|---|
| phase 1 | 3581 | 3581 | 102 / 102 | 24820 / 334 | 454 frames |
| phase 2, 1200-1999 HP | 3571 | 3571 | 95 / 95 | 20879 / 0 | 703 |
| phase 2, 300-999 HP | 3445 | 3445 | 79 / 79 | 16893 / 0 | 978 |

(No flare was merged in these runs: the two eyes' flares never matched in matrix and frame.)

**Acceptance** (`doubleBaloreTogether-smoke.mjs`, every plan incl. the new `hits`, `--long 3600`, gym mid loadout, god
mode, the bot fighting) on four stacked ROMs - vanilla map, CopperSoul2026 + QoL 424242 (Balore 2840 HP), IronSoul + QoL
31337 (6040), every mod at once on the vanilla map (Balore challenge `both`, the speed roll's wild profile) - each with its
one-Balore baseline: every check passed (132-137 per ROM). The `attackEntry` plan first failed its set-up on all four: a
Balore below 1999 HP turns only when his fists have come home, and the stacked pairs kept punching longer than the plan's
420 frames; the plan now waits up to 1500 more frames for his phase 2 and its attack entry (60 were enough), and then
passed on all four. Setup: the copy one frame after the first body, both at x 256 and the same y, anchors 64 / 448 for
both pairs, no mirror, 3 of 4 palette entries, no fallback. `hits`: from 3900 HP, 1800 frames of the bot: both lost the
same HP in all 60 samples (vanilla 3900 -> 3747, CopperSoul 3660, IronSoul 3835, all mods 3577). Phase 2 / rate: per body
within 4 % of the lone Balore (vanilla 27 / 27 and 43 / 43 eye beams, 455-466 and 707-725 floor flames per 3600 game
frames against 27 / 459 and 43 / 730), both beams at once in 451-767 of 900 samples in step, 0 failed spawns, the room at
most 30-31 of 46; both kill orders, `mixed`, `attackEntry`: one orb, one soul, BossFlags bit 6, Soma in control; pause;
no watchdog event.

Lines lost (samples of 900, OAM every 4 frames; mGBA's model, conservative in brackets) and lag (frames of 3600), with
the comparison ROMs (`old`: the build the user play-tested, section 13's code; `mirrored`: that placement with this
code, a scratch option patch; `objr15`: stacked without step 0):

| ROM | p1 faces | p1 fists / arms | p1 lag | rate faces hi-step / hi-half / lo-step / lo-half | rate lag |
|---|---|---|---|---|---|
| old (mirrored, play-tested) | 4.2 % (14.8 %) | 0 % (0.3 %) | 11 | 0 / 0 / 0.4 / 0.1 % | 12 / 10 / 124 / 100 |
| mirrored, this code | 4.2 % (13.1 %) | 0.1 % (0.7 %) | 18 | 0 / 0 / 0.4 / 0.3 % | 14 / 23 / 220 / 188 |
| stacked, vanilla | 25.3 % (34.3 %) | 8.4 % (19.7 %) | 307 | 3.0 / 0 / 8.8 / 0 % | 137 / 107 / 754 / 617 |
| stacked without step 0 (`objr15`) | 52.6 % (70.6 %) | 6.8 % (16.4 %) | 195 | 6.3 / 0.9 / 20.8 / 5.0 % | 144 / 91 / 771 / 717 |
| stacked, CopperSoul2026 + QoL 424242 | 23.6 % (30.3 %) | 5.6 % (17.3 %) | 250 | 2.7 / 0 / 8.0 / 0 % | 161 / 107 / 803 / 622 |
| stacked, IronSoul + QoL 31337 | 14.7 % (21.3 %) | 1.7 % (7.7 %) | 126 | 3.0 / 0 / 9.1 / 0 % | 156 / 91 / 745 / 695 |
| stacked, every mod at once | 33.0 % (42.9 %) | 5.9 % (19.9 %) | 506 | 2.7 / 0.1 / 5.8 / 0 % | 576 / 1005 / 1518 / 1511 |

No floor-flame line was lost anywhere; eye-beam segments in at most 1 % of the samples. Step 0 merged the copy's face
in every phase-1 and phase-2 sample (7.2-7.6 sprites a frame in phase 1, 6 in phase 2) and no pixel-identical pair was
left in any sample. Findings:

* Stacking puts all of both Balores' sprites on the same lines. Step 0 takes the second face off them (faces 52.6 % ->
  25.3 % in phase 1; 20.8 % -> 8.8 % in the worst phase-2 run). What is left in phase 1 is one side's four fists and four
  arms: affine 64 x 64, 138 cycles each, 1104 of 1210 cycles when they are at one height (VERIFIED: worst lines of
  1376-1648 cycles = 8 x 138 + face pieces + Soma); they move a frame apart, so they are rarely pixel-identical (18 % of
  the frames had one exact pair in a scripted run; merging those took face losses from 561 to 469 of 1800 frames). The
  faces come last in OAM and lose lines there; a fist or arm loses a few lines when Soma's sprites share the line.
  Nothing purely visual is left to drop in phase 1 (a trial build dropped the hit sparks there too: within noise, at the
  cost of lag). Not merged on purpose: fists, arms and flares that differ by a pixel, a frame or an angle.
* The extra lag is the stacking, not the pass (stacked with and without step 0 lag the same within noise): every hit on
  the one face hits two Balores (INFERRED: two sets of hit effects; phase 1 with Soma idle: 9 lag frames of 1800, attacking every
  14 frames: 50; the same with the pass off: 6 / 47), and in phase 2 both eye beams sweep the same floor. With scripted
  input instead of the bot's constant hits, phase 2 lagged 12-33 of 1800 frames stacked against 8-24 side by side. The
  code itself (step 0 run in phase 2 on the mirrored placement, where it merges nothing) costs about 100 lag frames of
  3600 at 999 HP or less (220 against 124).

Not run: the hardware; a human play-test (whether stacked is beatable and fair is the user's call); QoL softcore death,
soft reset or save/load during the fight.

Reproduce: docs/DIAMONDSOUL.md, section "Double Balore (stacked)", "From the command line".

## 15. Lockstep (2026-10-20, review findings DBT-P1-FACE-DROPOUT and DBT-MIXED-PHASE-PAGED-GFX)

The review measured section 14's stacked build: the face lost screen lines in 22-44 % of the phase-1 samples (in large
bands), the game lagged 9 % of the phase-1 frames while hit, and a Balore in phase 1 next to one in phase 2 drew his fists
from the attack page. Built in `doubleBaloreTogether` (option byte `0x1F` = `DBT_SYNC`: bit 0 bob sync, bit 1 lockstep,
bit 2 joint turn; the engine writes 7 for the stacked placement, 0 for the retired ones). VERIFIED in the emulator unless
marked.

| Piece | Finding | Now |
|---|---|---|
| why the fists differed | the copy ran exactly one frame behind (right hand and arm: `copy(t) = orig(t-1)` in every frame but the identity bytes); the left pair also made other choices | **catch-up** (`dbt_catch_up`): at the spawn the copy's update runs again (at most twice) until his state, substate and timer equal the original's (the original had already run one update: VERIFIED by the catch-up event in every run; INFERRED why: the body takes a slot after the cutscene's, so it runs in its creation frame). After it the two bodies and the right hands are identical in every frame (`+0x08/09`, `+0x18`, `+0x28`, `+0x58`, `+0x64`, `+0x73` excepted: links, owner, heap block, matrix bits, sprite record, hitbox) |
| the one random choice of phase 1 | `FUN_080B4780` (hand state 5, a wind-up keyframe ending) draws `FUN_08000AB0() & 63`: `<= 31` strikes at once (substate 3, timer 47), else after a second wind-up (substate 2). The copy's hand (a lower slot) draws first, so the two hands of a side choose differently half of the time; nothing else differs after the choice (`+0x30`, `+0x39` bit 0 and the sound are the same either way) | **hand mirror** (`dbt_hand_pair`, in `dbt_lockstep` every frame both are in state 2): a copy's hand in state 5 whose substate (2 / 3) differs from the same-side hand of the original takes the original's substate and timer before it runs again (`DBTR_MIRRORS`, event `0x40000`). The other random calls of phase 1 (`0x080B49AC`, `0x080B49C6`) only set the dust particles' look |
| the slowdown in lockstep | the two fists of a side slam in the same frame: 2 x 16 dust particles at once on one spot (`FUN_080B4850` substate 3 calls `FUN_08045DC8` 16 times); from one savestate with Soma idle: 132 lag frames of 3600 with the dust, 0 with no dust at all (scratch patch of the call), 22 for the build before (`nolock`) | **no copy dust** (`dbt_dust`; BL at `0x080B49BC` through the ember trampoline `0x08107568`, which `dbt_ember` tells apart by its return address `0x080B49C1`): while both are in phase 1 in lockstep a hand of the copy gets no particle (his code checks for null and skips its speed); the original's 16 per slam are drawn as in the game. Lag 10 (idle) / 11 (scripted walking and attacking) of 3600 against 22 / 48 for `nolock` |
| mixed phases | Balore's fight graphics `0x081193FC` (`02 03 04 02`): 3 pages, 2 resident; phase 1 uses pages 0 and 1 (fists and arms on page 1), the phase-2 attacks page 2 in the same half: a Balore in phase 1 next to one in phase 2 drew his fists with page-2 tiles (verifier: 78 % of the frames when pinned there) | **joint turn** (`dbt_lockstep`): state 2 substate 1 (`FUN_080B577C`) writes the command 5 and then moves to substate 2 when HP <= 1999 (`0x7CF`); while both are in state 2, a body in substate 2 whose partner is still in substate 1 is put back to substate 1 before the entities run (event `0x80000`): his substate-2 code (command 7, fists home) never runs until the partner turns too; then both run it in the same frame |

**Acceptance** (`doubleBaloreTogether-smoke.mjs`, vanilla map, every default plan, `--long 3600`, against the `lone`
baseline: 118 / 118 checks): phase 1 with the bot fighting 3600 frames, 0 of 900 OAM samples with a face or fist line
lost (mGBA's model; conservative model 0 too), lag 18 of 3600 (section 14: 25.3 % / 8.4 %, lag 307); each side's two
hands at the same x, y and state in 1800 of 1800 samples, 7 choices mirrored; `turnLock`: the original at 1900 HP held
in state 2 in 20 of 20 samples for 600 frames while the copy was above 1999 HP, then both in state 3 in the same frame
(0 mixed frames); phase 2 per Balore 27 / 27 and 42.7 / 42.7 eye beams per 3600 game frames (one alone: 27 / 43), 0
failed spawns; faces lose lines in 4.0 / 0 / 8.6 / 0.1 % of the rate runs' samples, lag 137 / 92 / 649 / 455 (phase 2 is
the game's double schedule, unchanged); both kill orders, pause: one orb, one soul. The mixed-phase plans (`mixed`,
`attackEntry`) on the scratch control `noturnlock` (bits 0-1): 35 / 35. The pixel-identical step of the OBJ pass now
merges the copy's fists and arms too (9537 merged sprites in 900 samples: about 10.6 a frame, the face's 7.2-7.6 plus
the fists and arms on screen).

Not run: the hardware; a human play-test. INFERRED: the left pair's earlier divergence came from that random choice and
from the copy's frame of delay together (not traced further: with the catch-up and the mirror both are gone).

Reproduce: `doubleBaloreTogether-roms.mjs --build vanilla --build vanilla:lone --build vanilla:nolock --build vanilla:noturnlock`,
then the smoke as in docs/DIAMONDSOUL.md, section "Double Balore (stacked)".

## 16. Own fist seeds (2026-10-20, the user's request)

The user, after section 15: "I want the phase 1 doubled balore to have different attack seeds so the fists don't always
perfectly overlap. I only want the eye hitbox to overlap." Built in `doubleBaloreTogether` (VERIFIED in the emulator
unless marked).

### 16.1 What decides a fist (VERIFIED by disassembly)

* The body sends the command 5 every frame of his idle (state 2 substate 1, `FUN_080B577C`). Each hand runs its own
  cycle from it (hand update `0x080B4C7C`, table `0x080B4CB4`): state 2 takes the command -> state 5 (`FUN_080B4780`:
  a wind-up keyframe, then the one random choice) -> state 3/4 (keyframe script `0x08528764`, home) -> state 6
  (`FUN_080B4850`, the slam: its substate 0 aims the keyframe at Soma's x of that frame, `(Soma x - hand x)`, mirrored
  by the hand's flip, clamped to 0..96, minus 32; substate 3 lands, 16 dust particles) -> state 3/4 -> state 2. The two
  hands of a body are synchronised only in the retract (state 7: body `+0x1E` bits 3/4).
* The choice: `bl 0x08000AB0` at `0x080B47DA` (the game's RNG step: state `0x02000008`, LCG `0x3243F6AD` /
  `0x1B0CB175`; r4 = the hand), then `r0 & 63 <= 31`: strike at once (substate 3, timer 47), else a second wind-up
  (substate 2). The slam's dust draws from the same state (`Rand` `0x08000A90` at `0x080B49AC` / `0x080B49C6`,
  `FUN_0802D5EC`): its look only.
* So which fist, when and where all follow from that one choice per wind-up: a hand that winds up twice comes down
  later and aims at Soma where he is then.

### 16.2 The change

| Piece | Before (section 15) | Now |
|---|---|---|
| the copy's choice | his hand drew from the game's RNG, then took the original's choice (`dbt_hand_pair`) | **his own stream**: BL at `0x080B47DA` (new site `dbtHandRand`, EXPECT `bl 0x08000AB0`) through the ember trampoline `0x08107568` (`dbt_ember` tells it apart by the return address `0x080B47DF`, as it does the dust call) -> `dbt_rand`: a hand of the copy (owner = `DBTR_COPY`, fight running, `DBTO_SYNC` bit 3) gets the upper half of a xorshift32 (13/17/5) in RAM `0x0203F3E0`, seeded at his spawn (and on an adoption) with the option word `+0x30`; every other hand calls `FUN_08000AB0` as in the game. Counted per body (draws, strikes at once) |
| the seed | - | the engine rolls it per seed: the first u32 of the DiamondSoul stream "doubleBaloreTogether/fists" (`dbtFistSeed`, never 0; FNV-1a + mulberry32, independent of Fuse and every other mod); the spoiler prints it; two seeds give ROMs that differ only in that word (and the header's settings hash) |
| hand mirror | every frame in phase 1 | only without bit 3 (scratch control `lockfists`, `DBTO_SYNC` 7) |
| bodies | caught up at the spawn, bob in step, face merged | unchanged (the eye is the one hurtbox they share) |
| copy's slam dust | off in phase 1 | unchanged |
| joint turn | the substate hold | plus **fists home** (`dbt_ready`): in the turn (both in state 2 substate 2) a body turns in the frame his hands' retract sets his `+0x1E` bit 5; the body whose bit is set first has it taken back and latched (RAM `+0x0C`) until the other's is set, then both get it back in the same frame. Where a body's hands update before him, he turns in the frame they set it: the next frame's hook takes that turn back (state 3 substate 0 -> state 2 substate 2; his phase-2 code, which spawns his flares, has not run yet; `FISTR_UNDONE`) while the other is still in phase 1. A latch whose pair is no longer both turning is given back (`dbt_ready_release`) |
| OBJ pass step 0 | a fist or arm merged when pixel-identical | **only when pixel-identical AND its side's two hands and two arms are the same entities**: `dbt_fist_gate` (asked once a pass, only when a pixel-identical sprite on one of his entries but the attack entry shows up) finds the four hands (side = h-flip) and their arms (`+0x14`), and compares each pair field for field (`dbt_same`, mask `dbt_cmpmask`: every byte but `+0x08/09` links, the low byte of `+0x10` (an arm's own slot number), `+0x14-0x1B` an arm's hand / the owner, `+0x28-0x2B` a hand's keyframe block, `+0x58` bits 0-4 the matrix number, `+0x64-0x67` the sprite record, `+0x73` the hitbox number) and, when they have a hitbox (`+0x72` bit 0), the hitbox and hurtbox in `0x03001A58 + index * 8`. The OBJ palettes of a side that differs (its hands' and arms') are not merged; every other palette is (faces, the hit flash, his flares even before the arming names his attack entry) |
| module | 5688 B, slot 0x1800, two RAM blocks, 18 sites | 6808 B, slot **0x2000** (from the reserve after it), RAM block 3 at `0x0203F3E0` (0x20: the stream, draws per body, the turn latch and waits, step 0's fist merges and refusals), 19 sites |

The arm's `+0x10` was found with the harness (16.3): in the lockstep control, with each side's two fists exactly on top
of each other in every sample, the two arms differed only there (0x25 / 0x27, 0x29 / 0x2B: their slot numbers), the
hands only in their identity bytes. A first version compared it and never merged a fist (the face lost lines in 24 % of
the samples even in lockstep).

### 16.3 Acceptance (`doubleBaloreTogether-smoke.mjs`, every default plan, `--long 3600`, gym mid loadout, god mode, the bot fighting)

ROMs: the vanilla map, CopperSoul2026 + QoL 424242 (Balore 2840 HP) and the DiamondSoul ruleset 424242 (the combined
preset "DiamondSoul": Fuse IronSoul + weaponstat, QoL IronSoul, every ruleset mod, Kaizo Graham included, plus the gym
and this switch; roms config `ruleset:std:424242`), each against its one-Balore baseline (`lone`); the lockstep control
`vanilla:lockfists`; four more fist seeds on the vanilla map (`vanilla:seed<N>`, plan `p1`). All three: **122 of 122
checks**; the baselines 14 of 14; no watchdog event. The `p1` plan now reads the room every 2 frames (fists) and the
shadow OAM every 4 (merges): new checks `p1.copyFistsOwnStream` (the copy's strikes at once = `fistChoices` of the
seed over his draws), `p1.originalFistsGameRng`, `p1.bothPairsPunch`, `p1.fistsNotLocked` (each side's exact overlap
at most 90 %), `p1.fistMergesSafe` (every fist / arm sprite disabled by the pass has an enabled pixel-identical twin and
its side's hands and arms are the same entities with the same hitboxes).

Phase 1, 3600 frames (fist seed `0xC50F6DB8` = the stream of seed 424242 on all three; "exact" = both hands drawn and
the two hands and the two arms of a side at the same x / y, 16.16; samples every 2 frames):

| ROM | Exact overlap, left / right / both sides at once | Slams per hand | A side's two slams in the same frame (of 9); median gap (frames) | The copy's choices (draws; at once = model) | Fist sprites drawn once (samples) / violations | Faces lose lines, mGBA (cons.) | Fist / arm loses lines | Lag |
|---|---|---|---|---|---|---|---|---|
| vanilla | 24.4 / 2.2 / 2.2 % | 9 each | 2 / 0; 26 / 18 | 18; 9 = 9 | 391 (217 of 900) / 0 | 18.0 % (24.1 %) | 0.6 % (7.9 %) | 34 |
| CopperSoul2026 + QoL 424242 | 2.2 / 12.8 / 2.2 % | 9 each | 0 / 1; 20 / 28 | 18; 9 = 9 | 243 / 0 | 23.0 % (32.2 %) | 2.9 % (10.8 %) | 37 |
| DiamondSoul ruleset 424242 | 2.2 / 13.6 / 2.2 % | 9 each | 0 / 1; 54 / 34 | 18; 9 = 9 | 246 / 0 | 15.8 % (24.3 %) | 0.6 % (6.3 %) | 76 |
| vanilla, 4 other seeds | 2.2-36.0 / 2.2 / 2.2 % | 9 each | 1-5 / 0-3; 0-18 / 2-36 | = model in all | 55-596 / 0 | 14.8-20.9 % (20.3-27.9 %) | 1.6-1.8 % (7.7-11.0 %) | 31-49 |
| lockstep control (`lockfists`) | 100 / 100 / 100 % | 9 each | 9 / 9; 0 / 0 | (mirrored) | 3004 (894) / 0 | 0 % (0 %) | 0 % (0 %) | 77 |

* The 2.2 % "both sides at once" (20 of 900 samples) is the first 80 frames after the savestate: both pairs come in step
  out of the entry (the catch-up) and stay so until a hand's first choice. After that a side's two fists only meet
  again when their choices have added up to the same number of second wind-ups, a random walk; each hand chooses about
  every 400 frames (9 slams in 3600), so a pair that met early can stay together for a while (vanilla left: 24 %; one
  seed 36 %) - by chance, as asked.
* Every hit still reaches both (`hits`: the same HP in 60 of 60 samples, 3900 -> 3798 / 3750 / 3770); the faces at one
  y in every sample; the copy's face merged in 900 of 900 samples.
* The lines lost come back with the fists apart: a side's fist and arm and the other side's (eight rotating 64-px
  sprites, 1104 of 1210 cycles) at one height leave the face (last in OAM) short. Nothing purely visual is drawn there
  to leave out, and a fist is never left out unless it is the same threat. The conservative model also charges fists
  wholly off the screen (the pass's off-view cull runs in phase 2 only, to save CPU); in mGBA's model they cost nothing.
* Lag: 34-76 of 3600 (vanilla 31-49 over five seeds); the lockstep control on this code 77, the lockstep build of the
  morning 18 (section 15): the fist gate costs CPU in every frame with a pixel-identical pair (every frame in the
  control, about a quarter of them on vanilla). INFERRED from the two controls, not profiled.

The turn (`turnLock`: the original at 1900 HP for 600 frames while the copy stays above 1999, then both at 1900): held
in phase 1 in every sample; both entered phase 2 in the same frame on all three ROMs (191 / 191, 191 / 191, 218 / 218),
0 frames with one in each phase; the pair home first waited 18 frames for the other (`FISTR_HELDMAX`); no turn had to be
taken back (`FISTR_UNDONE` 0 on these ROMs).

Phase 2 (unchanged; `p2` and the four `rate` runs against the lone baseline, eye beams / floor flames per 3600 game
frames): vanilla 27.9 / 27.9, 27.8 / 26.8, 43.1 / 43.1, 43.0 / 43.0 beams (one alone 27 / 43), flames 455-462 /
715-727 (459 / 730); CopperSoul 26.6-27.7 / 42.1-43.7 beams, flames 453-463 / 716-725; ruleset 27.2-27.5 / 42.0-43.6,
flames 448-465 / 706-718; 0 failed spawns, room at most 30 of 46; faces lose lines 3.0 / 0 / 8.9 / 0 % (vanilla). Lag
vanilla 120 / 101 / 674 / 504 (section 15: 137 / 92 / 649 / 455), CopperSoul 126 / 85 / 715 / 523, ruleset 462 / 692 /
1404 / 1371 (its lone baseline 0-1; INFERRED: the ruleset's other per-frame mods cost more with two second phases'
entities). Both kill orders on all three: the first death no orb, no soul; the last one orb, one soul, BossFlags
`0x9C40` (bit 6), the fight bit off, Soma in control; the pause menu. Screenshots: no black or garbled sprite (the
dimmed frames are the death flash).

Montage: scratchpad `rt-balore/acc/fists-apart-all-montage.png` (12 frames from the three ROMs: a fist landing while
the other Balore's fist of that side is elsewhere on the screen), and `<rom>-fists-apart-montage.png` per ROM.

vitest `tests/diamond-doubleBaloreTogether.test.ts` (one worker, AOS_ROM, the emulator): 19 of 19, its emulator case
with the new checks.

Not run: the hardware (which line model it follows); a human play-test (whether four independent fists are fair is the
user's call); QoL softcore death, soft reset or save/load during the fight; the frame-locked A/B of the merge
(`doubleBaloreTogether-dedupe.mjs`: its JS model merges every pixel-identical fist, so it only holds for the lockstep
control now); the speed roll's double updates (scratch `x2`) with own seeds: a body updated twice in the frame his
fists come home runs his phase-2 entry before the hook can take the turn back (INFERRED; the roll never changes a boss,
only the scratch config does).

Reproduce: `doubleBaloreTogether-roms.mjs --build vanilla --build vanilla:lone --build vanilla:lockfists
--build CopperSoul2026:std:424242 --build CopperSoul2026:lone:424242 --build ruleset:std:424242 --build ruleset:lone:424242
--build vanilla:seed12345`, then the smoke as in docs/DIAMONDSOUL.md, section "Double Balore (stacked)".
