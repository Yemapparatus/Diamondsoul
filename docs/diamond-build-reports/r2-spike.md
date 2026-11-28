# spike

## Summary
Work package B1 (the Double Balore spike) is done. It was research and emulator experiments only; nothing in src/ changed. The answer and the plan are in docs/re/diamond/double-balore.md.

**Why it was not built.** The design (bosses.md 5.3, DIAMONDSOUL-DESIGN 3.12 / Q7) put it off as "very hard / risky" until Double Headhunter was proven, and shipped the windy/bouncy fallback instead. That was a guess without emulator evidence. The spike shows the caution was right:

**1. The Double Headhunter approach crashes the game with Balore.**
- A plain second Balore (var A 0, spawned with Load_Entity the way ds_spawn does) loads fine. Its graphics are shared and its three face parts are created.
- About 8 frames later its first hand appears and the game resets. The four room OBJ palettes are already full, so LoadPalette returns -1, and Balore's code never checks for that.
- The hand's fade-in then writes the palette row to 0x020003F0 + 0xF5 = 0x020004E5, which is a byte of the player's update pointer. It went from 0x0801B0D9 to 0x08010FD9; the next frame the game resets, then crashes.
- Root cause: LoadPalette only reuses an entry when both the pointer and the row byte match, and Balore's fades keep rewriting the row.

**2. Two Balores at once can run, but only with five workarounds:**
- **Palettes:** pre-set the shared rows on exact frames (body row 7 before the spawn; hand rows 15 when the copy's entry timer reads 56 and 24).
- **Colour restore:** after the first death, and after any phase-2 hand retract, set the rows back and reload them with FUN_0803C7B4. Otherwise the survivor turns black.
- **Orphaned hands:** retire the hidden hands and arms of a body that dies in phase 2 (hand state 10 plus arm state 3; affine use goes from 8 back to 4).
- **Hand positions:** the copy's hands use the same fixed room anchors (x 64 / 448), so they stack on the original's unless their +0x24 is moved.
- **Reward gate:** Double Headhunter's gate, retargeted to bit 6 / id 0x6D / dying state 4 / reward substate 6, gave exactly one orb and one soul in both kill orders. Without it the first kill drops the soul, sets BossFlags and opens the doors mid-fight, and the second kill drops a second orb.

Resource use with two:

| Phase | Affine matrices | Room slots | OAM on screen | VRAM |
|---|---|---|---|---|
| Phase 1 | 8 | 18 | 47 or fewer | unchanged |
| Phase 2 | 14 | **46 of 46 (full)** | 53 or fewer | unchanged |

When the room slots are full, further beams and flames silently fail.

**3. Offset and mirror.**
- The body keeps any x position. The face is about 120 px wide in a 240-px view, so two faces overlap unless they are at least about 120 px apart.
- A vertical offset is pointless: the room is one screen tall.
- Mirroring works cleanly: swap the h-flip bit of the body (the left half) and of its h-flipped right-half part. The swap persists.

**4. Attacks with two.**
- Each body commands only its own pair of fists.
- Phase 2 doubles the flares, eye beams and floor flames.
- The bats appear only in the intro cutscene, and nothing scrolls the room (no wall attack).

**5. Sequential "second round" is clean.**
- When round 1 reaches death substate 5 (after his fades, before his rewards), the harness forces the rows back to body 7 / hands 15, retires orphaned hands, and spawns a fresh var A 0 Balore on his spot.
- The new Balore reuses every palette entry and graphics slot, plays its full entrance (hands fly in, body descends and fades in) and fights normally. Resource use stays at vanilla levels.
- Round 1's orb and soul are suppressed either by the gate or, with no gate and no vanilla patch, by deleting his body when it enters reward substate 6. That is exactly what BaloreUpdate does right after the reward calls.
- Round 2's death gives one orb, one soul, BossFlags bit 6 and the fight bit off. This was checked on the vanilla map and on CopperSoul2026 + QoL seed 424242.

**Recommendation: variant (c), a second round at 50% HP by default, as the Balore challenge's `double` switch.**
- One frame-hook module (layout already reserves slot 0x087B6800, RAM 0x0203F270, hook 9). It patches no vanilla code and needs no gate.
- Plan: section 6 of the doc (state machine, option block, interactions, tests). Estimate about 1 to 1.5 days.
- Variant (b) (copy offset) is possible later as a test-only option, at about 3 to 4 days plus a refactor of the shared gate, and some flicker cannot be removed.

## Feasibility
The variants differ sharply:

- **Naive simultaneous double:** not feasible. It reliably crashes the game when the copy's first hand appears (palette pool exhausted, unchecked -1, out-of-bounds write into the player entity).
- **(a) mirrored / (b) offset simultaneous double:** partially feasible.
  - It runs without crashing only with frame-exact palette-row pre-sets, palette restores after each phase-2 retract and death, retiring orphaned hands and arms, re-anchoring the hands, and a reward gate.
  - Phase 2 with two bodies saturates all 46 room slots.
  - The shared palette fades flicker or blacken the other Balore.
  - Mirroring is cheap (swap two h-flip bits); shrinking needs new drawing code; vertical offset is pointless.
- **(c) sequential second round:** feasible and verified. Resource use stays at vanilla levels, there is no palette pressure, it needs only a frame hook and no vanilla patch or gate, it gives exactly one orb and one soul, and it works on vanilla and on CopperSoul2026 + QoL.

Recommended: (c).

## Emulator
Headless mGBA 0.10.5 runner (tools/emu, no window). A 56-byte Thumb call stub, assembled with the project's armips in a short temp directory, runs from EWRAM 0x0203C000 as a one-shot particle-slot update (runner `allow-ewram-exec 1`). It lets the harness call vanilla functions (Load_Entity, DeleteEntity, FUN_0803C7B4) between frames, the way a frame hook would.

ROMs:
- clean USA ROM + DiamondSoul test build (gym only);
- the same + doubleHeadhunter, with its gate retargeted to Balore by a byte patch in the scratch ROM (dh_block cmp immediates and the DHO_UPDATE word);
- CopperSoul2026 + QoL, seed 424242, gym only.

Every experiment starts from a savestate taken when the real body idles after the cutscene.

Cleanup: ROMs, states and individual screenshots are deleted. Kept in scratchpad/ds-shots/doubleBalore-spike: 13 montages, doubleBalore-spike-summary.png and 9 JSON reports (2.4 MB in total). The only watchdog failure was the intended `naive` crash.

## Tests
- node --check on the three doubleBalore-spike-*.mjs scripts: OK
- node tools/build-diamond.mjs --check: 'DiamondSoul templates are up to date' (src/ untouched)
- npx tsc -p tsconfig.json --noEmit: exit 0
- Emulator `baseline` (dbs-nogate): one Balore, 600 + 900 frames. Phase 1: 4 affine, 10 room slots, 14 VRAM slots, 3 of 4 palettes. Phase 2: 7 affine, 29 room slots, 4 of 4 palettes. 0-1 lag frames
- Emulator `naive`: crash reproduced. Copy hand palette 255; player update pointer 0x0801B0D9 -> 0x08010FD9; frame counter 0 the next frame; then 'jump to an unmapped address'
- Emulator `same` / `offset` x160,352 / `hands` (dx 96) with palette sharing: 900/600 frames, no watchdog event. No new palette entry, VRAM unchanged, 8 affine, 18 room slots, OAM 47 or fewer; moving the hands via +0x24 works
- Emulator `phase2` (two bodies): 1500 frames. 46 of 46 room slots, 14 affine, 52 particles or fewer, OAM 53 or fewer, 0 lag
- Emulator `hflip`: swapping the body / right-half h-flip mirrors the face; it persists 240 frames
- Emulator `killCopy` / `killOrig` (dbs-gate, retargeted gate): first death holds 2 rewards (no orb or soul, BossFlags clear, fight bit on); second death gives 1 orb + 1 soul, BossFlags bit 6 set, fight bit off; song stays 0x11. Survivor's faded palette restored. Orphan hands and arms retired (affine 8 -> 4)
- Emulator `nogate`: the first kill drops orb + soul and sets BossFlags (fight bit off) while the other Balore still fights; the second kill drops another orb
- Emulator `sequel` (gate ROM; round 1 killed in phase 1, then in phase 2): round 2 reuses palette entries 10/11/12 and graphics slot 4; gate holds 2 and passes 2; one orb + one soul
- Emulator `sequel --end --p2first` (no-gate ROM, HP 3000, and CopperSoul2026 + QoL seed 424242, HP 2000): round 1 deleted on entering substate 6. No rewards at round 1; one orb + one soul at round 2; no watchdog event

## Known gaps
- No human play-test: whether two rounds (default 50% HP for round 2) are fair is untested
- bosses.md was not edited; its corrections are only listed in double-balore.md section 8 (Chronomage resources were attributed to Balore; Balore's death is state 4, not 5; the mirror question is answered)
- docs/EMULATOR-TESTS.md's script table does not list the doubleBalore-spike scripts
- Not run: windy/bouncy arena effect resuming for round 2 (expected after warm-up), soft reset or save/load during round 2, QoL softcore death in round 2, the palette-mod base, Fuse Area/AreaExpert, the all-mods ROM
- The palette and orphan fixes were applied by the harness between frames. That a mod doing the same in its frame hook keeps the same ordering under hit-stop and menu freezes is inferred, not run
- The gate retarget patches only the scratch ROM; making the gate row-driven is needed only for variant (b) and is not designed beyond a sketch
- The user's other request in this message (a Fuse Kaizo Graham option plus a separate test option without +Speed) belongs to another work package and was not addressed here
