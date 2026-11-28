#!/usr/bin/env node
// ds-alloc-check.mjs - checks the DiamondSoul allocation map of docs/DIAMONDSOUL-DESIGN.md section 5.
//
// It verifies, for every ROM range DiamondSoul may write (all mods on, debug build included):
//   1. no two DiamondSoul entries overlap (ROM and RAM);
//   2. no entry overlaps a byte that Fuse (docs/re/fuse-rom-usage.json: 34,027 ranges, 136 traced configurations)
//      or the CopperSoul QoL (docs/re/qol-writes.json: 30 variants incl. EVERYTHING) writes, except the
//      intentional overwrites listed with `owns` (DiamondSoul reads that value first and writes a derived one);
//   3. every BL hook reaches its trampoline (Thumb BL range +-4 MiB) and every trampoline is 4-byte aligned;
//   4. DiamondSoul ROM regions lie inside 0x087B0000-0x087CFFFF and RAM inside 0x0203F000-0x0203F7FF;
//   5. with --rom <clean ROM> (or $AOS_ROM / .dev-rom-path): the expected vanilla instruction or word at each
//      vanilla site (decoded with tools/re/thumb-disasm.js; nothing is copied), that the DiamondSoul block
//      is zero, and that layout.json's vanillaCrc32 of every trampoline slot matches the clean ROM;
//   6. the engine's allocation map (src/engines/diamond/layout.json, which the writer enforces) lies inside this map;
//   7. the vanilla saved RAM a module claims (layout.json savedRam, SAVED below: JB-X's kill bits) lies inside the
//      saved explored-map bits, outside the QoL Doppelganger's bytes, each byte once; with --rom every map cell those
//      bits stand for is empty (no room can mark it).
// Prints a report to stdout; exit code 1 on any failure. Writes nothing.
//
// Usage: node tools/re/diamond/ds-alloc-check.mjs [--rom <clean AoS USA ROM>] [--json]

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { decode } = require(path.join(ROOT, 'tools/re/thumb-disasm.js'));
const argv = process.argv.slice(2);
const ri = argv.indexOf('--rom');
let romPath = ri >= 0 ? argv[ri + 1] : process.env.AOS_ROM;
if (!romPath && fs.existsSync(path.join(ROOT, '.dev-rom-path'))) romPath = fs.readFileSync(path.join(ROOT, '.dev-rom-path'), 'utf8').trim();
const asJson = argv.includes('--json');

const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const P = (s) => parseInt(s, 16);

// ------------------------------------------------------------------------------------------------
// The allocation map (keep in sync with docs/DIAMONDSOUL-DESIGN.md section 5).
// kind: 'vanilla' = a vanilla site rewritten; 'ds' = DiamondSoul-owned ROM; 'tramp' = BL trampoline slot;
// 'owned' = bytes Fuse/QoL also write, overwritten on purpose (listed in `owns`).
// expect: what --rom checks at a vanilla site: {word} or {ins: [regex per instruction]}.
// ------------------------------------------------------------------------------------------------
const MAP = [
  // shared core
  { id: 'core.frameHook', kind: 'vanilla', start: 0x08043104, len: 4, mod: 'core (all frame-hook mods)', expect: { word: 0x0804306D } },
  { id: 'core.inputStampStub', kind: 'vanilla', start: 0x080009A0, len: 8, mod: 'core (room effects, swarms, weapon, gym)',
    expect: { ins: [/^push \{r4, r5, lr\}/, /^movs r4, r0/, /^movs r5, r1/, /^ldr r0, \[pc, #48\]/] } },
  // mod sites
  { id: 'death.maskNormal', kind: 'vanilla', start: 0x080BE92E, len: 2, mod: 'Hard-mode Death', expect: { ins: [/^movs r0, #127/] } },
  { id: 'death.maskHard', kind: 'vanilla', start: 0x080BE93C, len: 2, mod: 'Hard-mode Death', expect: { ins: [/^movs r0, #63/] } },
  // Legion: tough corpses, early lasers: the corpse's spawn HP (its create function, 0x0809F304) and the gates of
  // Legion's second and third laser arms (FUN_0809C994)
  { id: 'legion.corpseHp', kind: 'vanilla', start: 0x0809F3BE, len: 16, mod: 'Legion: tough corpses, early lasers (corpse HP)',
    expect: { ins: [/^movs r0, r5/, /^adds r0, #60/, /^ldrb r1, \[r0, #0\]/, /^movs r0, r4/, /^adds r0, #60/, /^strb r1, \[r0, #0\]/, /^movs r0, #200/, /^strh r0, \[r4, #52/] } },
  { id: 'legion.arm2Gate', kind: 'vanilla', start: 0x0809CE0C, len: 4, mod: 'Legion: tough corpses, early lasers (laser arm 2)', expect: { ins: [/^cmp r0, #15/, /^bne 0x809CEAE/] } },
  { id: 'legion.arm3Gate', kind: 'vanilla', start: 0x0809CEC0, len: 4, mod: 'Legion: tough corpses, early lasers (laser arm 3)', expect: { ins: [/^cmp r0, #15/, /^bne 0x809CF62/] } },
  { id: 'swarm.zombieGroundSpawner', kind: 'vanilla', start: 0x0807AC20, len: 4, mod: 'Zombie swarms (bounded grounding: the spawner)', bl: 'tramp.zombieGround', expect: { ins: [/^bl 0x806AF98/] } },
  { id: 'swarm.zombieGroundChild', kind: 'vanilla', start: 0x0807ACB2, len: 4, mod: 'Zombie swarms (bounded grounding: a Zombie)', bl: 'tramp.zombieGround', expect: { ins: [/^bl 0x806AF98/] } },
  { id: 'curse.bonus', kind: 'vanilla', start: 0x0806B93A, len: 8, mod: 'Curse damage (the Curse-weak bonus in CalcDamageToEnemy)', bl: 'tramp.curse',
    expect: { ins: [/^ldrh r0, \[r7, #52/, /^lsls r0, r0, #16/, /^asrs r0, r0, #18/, /^adds r4, r4, r0/] } },
  // JB-X: an 8-byte stub (ldr r0,[pc,#0]; bx r0; .word) at the end of LoadRoomEntities, after the room's entities
  { id: 'jbx.roomLoad', kind: 'vanilla', start: 0x0800F71C, len: 8, mod: 'JB-X (room load: the spawner)',
    expect: { ins: [/^ldr r0, \[pc, #40\]/, /^ldr r2, \[r0, #0\]/, /^movs r0, r2/, /^adds r0, #142/] } },
  // JB-X's own stats (written only when Fuse rolled the enemy stats): the enemy-record lookups of CalcDamageToEnemy
  // and of Julius's Grand Cross line (8-byte stubs), and the pointer of string 0x68F (the French name of enemy 0x6E,
  // never read by the USA build): his own name popup
  { id: 'jbx.calcRecord', kind: 'vanilla', start: 0x0806B7F4, len: 8, mod: 'JB-X (his own stats: the enemy record in CalcDamageToEnemy)',
    expect: { ins: [/^adds r0, #54/, /^ldrb r0, \[r0, #0\]/, /^lsls r1, r0, #3/, /^adds r1, r1, r0/] } },
  { id: 'jbx.grandCross', kind: 'vanilla', start: 0x080D00B4, len: 8, mod: 'JB-X (his own stats: the enemy record of Julius\'s Grand Cross line)',
    expect: { ins: [/^movs r0, r5/, /^adds r0, #54/, /^ldrb r1, \[r0, #0\]/, /^lsls r0, r1, #3/] } },
  { id: 'jbx.nameStr', kind: 'vanilla', start: 0x08508574, len: 4, mod: 'JB-X (his own stats: the pointer of string 0x68F, his name popup)', expect: { word: 0x081056A0 } },
  { id: 'speed.callSite', kind: 'vanilla', start: 0x08000B96, len: 4, mod: 'Enemy speed / Graham +Speed', bl: 'tramp.speed', expect: { ins: [/^bl 0x80DA7A4/] } },
  { id: 'gate.createBossOrb', kind: 'vanilla', start: 0x080D6EFA, len: 4, mod: 'Double bosses (orb gate)', bl: 'tramp.orb', expect: { ins: [/^mov r7, r10/, /^mov r6, r9/] } },
  { id: 'gate.spawnSoulForBoss', kind: 'vanilla', start: 0x080D730A, len: 4, mod: 'Double bosses (soul gate)', bl: 'tramp.soul', expect: { ins: [/^sub sp, #4/, /^movs r7, r3/] } },
  // Headhunter: all forms at once (headhunterForms; it shares the two gate sites above with Double Headhunter, the
  // two mods are never on together): the end of her intro in her AI and the form load in her damage handler
  { id: 'hhf.intro', kind: 'vanilla', start: 0x08081FD8, len: 4, mod: 'Headhunter: all forms at once (the copies at her intro\'s end)', bl: 'tramp.hhfIntro', expect: { ins: [/^movs r0, #1/, /^strb r0, \[r7, #24/] } },
  { id: 'hhf.bar', kind: 'vanilla', start: 0x08083AE2, len: 4, mod: 'Headhunter: all forms at once (one bar each)', bl: 'tramp.hhfBar', expect: { ins: [/^movs r0, #24/, /^ldrsb r0, \[r4, r0\]/] } },
  { id: 'hhf.page', kind: 'vanilla', start: 0x0803EFE2, len: 4, mod: 'Headhunter: all forms at once (the game\'s whole-page loads of her slot held back while the unit multiplexer runs)', bl: 'tramp.hhfPage', expect: { ins: [/^bl 0x803AA20/] } },
  { id: 'snake.heapCall', kind: 'vanilla', start: 0x080A57F4, len: 4, mod: 'Desperation snake v2 (Double Chaos only)', bl: 'tramp.snakeHeap', expect: { ins: [/^bl 0x806C2CC/] } },
  // Kaizo Graham: an 8-byte redirect stub (ldr r3,[pc,#0]; bx r3; .word) at each Graham function entry fusecv's patch
  // hooks or replaces (src/engines/diamond/relinkAdapter; the hooked ones keep their vanilla body behind a thunk)
  { id: 'kaizo.g1Fsm', kind: 'vanilla', start: 0x080D42A8, len: 8, mod: 'Kaizo Graham (hook: first form update)',
    expect: { ins: [/^push \{r4, r5, r6, r7, lr\}/, /^movs r4, r0/, /^ldrb r0, \[r4, #10/, /^cmp r0, #208/] } },
  { id: 'kaizo.g2Wave', kind: 'vanilla', start: 0x080D4860, len: 8, mod: 'Kaizo Graham (replace: phase-2 fireball state)',
    expect: { ins: [/^push \{r4, r5, lr\}/, /^movs r4, r0/, /^ldrb r5, \[r4, #11/, /^cmp r5, #0/] } },
  { id: 'kaizo.g1Orb', kind: 'vanilla', start: 0x080D50E0, len: 8, mod: 'Kaizo Graham (hook: first-form orb update)',
    expect: { ins: [/^push \{r4, r5, r6, r7, lr\}/, /^sub sp, #8/, /^movs r6, r0/, /^ldrb r0, \[r6, #20/] } },
  { id: 'kaizo.g2Spawn', kind: 'vanilla', start: 0x080D52A8, len: 8, mod: 'Kaizo Graham (replace: phase-2 spread spawner)',
    expect: { ins: [/^push \{r4, r5, r6, r7, lr\}/, /^mov r7, r10/, /^mov r6, r9/, /^mov r5, r8/] } },
  { id: 'kaizo.g2Orb', kind: 'vanilla', start: 0x080D5454, len: 8, mod: 'Kaizo Graham (hook: spinning fireball update)',
    expect: { ins: [/^push \{r4, r5, r6, r7, lr\}/, /^mov r7, r9/, /^mov r6, r8/, /^push \{r6, r7\}/] } },
  // Double Balore (both at once): BLs at Balore's five LoadPalette calls and four palette fades, to two trampolines
  ...[['dbt.palBody', 0x080B4600, 'tramp.balorePal', /^bl 0x8068264/], ['dbt.palHand', 0x080B4D22, 'tramp.balorePal', /^bl 0x8068264/],
    ['dbt.palBeam', 0x080B511A, 'tramp.balorePal', /^bl 0x8068264/], ['dbt.palFlame', 0x080B524C, 'tramp.balorePal', /^bl 0x8068264/],
    ['dbt.palSweep', 0x080B5482, 'tramp.balorePal', /^bl 0x8068264/], ['dbt.fadeHandIn', 0x080B4764, 'tramp.baloreFade', /^bl 0x803C7B4/],
    ['dbt.fadeHandOut', 0x080B4EC8, 'tramp.baloreFade', /^bl 0x803C7B4/], ['dbt.fadeEntry', 0x080B575A, 'tramp.baloreFade', /^bl 0x803C7B4/],
    ['dbt.fadeDeath', 0x080B5BB0, 'tramp.baloreFade', /^bl 0x803C7B4/]].map(([id, start, bl, re]) => ({ id, kind: 'vanilla', start, len: 4, mod: 'Double Balore (both at once) palette guards', bl, expect: { ins: [re] } })),
  // ... and its phase-2 capacity rules: his four GetRoomEntitySlot calls, the floor flame's two Particle_Create calls
  // (embers) and the eye beam's stop of its looping hum, to three more trampolines
  ...[['dbt.slotFlareA', 0x080B587C, 'tramp.baloreSlot', /^bl 0x806DFF8/], ['dbt.slotFlareB', 0x080B589E, 'tramp.baloreSlot', /^bl 0x806DFF8/],
    ['dbt.slotBeam', 0x080B58FE, 'tramp.baloreSlot', /^bl 0x806DFF8/], ['dbt.slotFlame', 0x080B552C, 'tramp.baloreSlot', /^bl 0x806DFF8/],
    ['dbt.emberBurn', 0x080B5344, 'tramp.baloreEmber', /^bl 0x8045CEC/], ['dbt.emberDie', 0x080B53A6, 'tramp.baloreEmber', /^bl 0x8045CEC/],
    ['dbt.humStop', 0x080B55EA, 'tramp.baloreHum', /^bl 0x8013E18/]].map(([id, start, bl, re]) => ({ id, kind: 'vanilla', start, len: 4, mod: 'Double Balore (both at once) phase-2 capacity', bl, expect: { ins: [re] } })),
  // ... and its OBJ line budget: the game loop's Sprite_Update call (the shadow OAM is fitted right after it is built)
  { id: 'dbt.obj', kind: 'vanilla', start: 0x08000250, len: 4, mod: 'Double Balore (both at once) OBJ line budget', bl: 'tramp.baloreObj', expect: { ins: [/^bl 0x803DF70/] } },
  { id: 'dbt.dust', kind: 'vanilla', start: 0x080B49BC, len: 4, mod: 'Double Balore (stacked): the copy\'s slam dust', bl: 'tramp.baloreEmber', expect: { ins: [/^bl 0x8045DC8/] } },
  { id: 'dbt.handRand', kind: 'vanilla', start: 0x080B47DA, len: 4, mod: 'Double Balore (stacked): the copy\'s fists draw from their own stream', bl: 'tramp.baloreEmber', expect: { ins: [/^bl 0x8000AB0/] } },
  // BL trampolines at the end of the French string block (text the USA build never selects; INFERRED)
  { id: 'tramp.baloreObj', kind: 'tramp', start: 0x08107560, len: 8, mod: 'Double Balore (both at once): OBJ line budget' },
  { id: 'tramp.baloreEmber', kind: 'tramp', start: 0x08107568, len: 16, mod: 'Double Balore (both at once): ember thinning (r12)' },
  { id: 'tramp.baloreHum', kind: 'tramp', start: 0x08107578, len: 8, mod: 'Double Balore (both at once): eye-beam hum kept' },
  { id: 'tramp.balorePal', kind: 'tramp', start: 0x08107580, len: 8, mod: 'Double Balore (both at once): LoadPalette guard' },
  { id: 'tramp.baloreFade', kind: 'tramp', start: 0x08107588, len: 16, mod: 'Double Balore (both at once): palette-fade guard (r12)' },
  { id: 'tramp.baloreSlot', kind: 'tramp', start: 0x08107598, len: 8, mod: 'Double Balore (both at once): particle-slot fallback' },
  { id: 'tramp.orb', kind: 'tramp', start: 0x081075A0, len: 8, mod: 'Double bosses (orb gate)' },
  { id: 'tramp.soul', kind: 'tramp', start: 0x081075A8, len: 8, mod: 'Double bosses (soul gate)' },
  { id: 'tramp.snakeHeap', kind: 'tramp', start: 0x081075B0, len: 8, mod: 'Desperation snake v2' },
  { id: 'tramp.speed', kind: 'tramp', start: 0x081075B8, len: 8, mod: 'Enemy speed / Graham +Speed' },
  { id: 'tramp.curse', kind: 'tramp', start: 0x08107550, len: 8, mod: 'Curse damage (the text of French string 0x783)' },
  { id: 'tramp.zombieGround', kind: 'tramp', start: 0x08107548, len: 8, mod: 'Zombie swarms (the tail of French string 0x782)' },
  { id: 'tramp.hhfBar', kind: 'tramp', start: 0x08107540, len: 8, mod: 'Headhunter: all forms at once, one bar each (French string 0x782)' },
  { id: 'tramp.hhfIntro', kind: 'tramp', start: 0x08107538, len: 8, mod: 'Headhunter: all forms at once, the copies (French string 0x782)' },
  { id: 'tramp.hhfPage', kind: 'tramp', start: 0x08107530, len: 8, mod: 'Headhunter: all forms at once, the page loads (the tail of French string 0x781, the head of 0x782)' },
  // DiamondSoul ROM block, fixed slots (section 5.1)
  { id: 'ds.header', kind: 'ds', start: 0x087B0000, len: 0x100, mod: 'header: signature, layout version, settings hash, credits' },
  { id: 'ds.core', kind: 'ds', start: 0x087B0100, len: 0x0F00, mod: 'core: dispatcher, hook table, boss context, veneers, stub target, spawn helper, gates' },
  { id: 'ds.roomEffects', kind: 'ds', start: 0x087B1000, len: 0x1000, mod: 'Windy / bouncy' },
  { id: 'ds.chaos', kind: 'ds', start: 0x087B2000, len: 0x1000, mod: 'Spiral DVD + desperation snake' },
  { id: 'ds.swarm', kind: 'ds', start: 0x087B3000, len: 0x1000, mod: 'Swarm director' },
  { id: 'ds.speed', kind: 'ds', start: 0x087B4000, len: 0x1000, mod: 'Enemy speed / Graham +Speed' },
  { id: 'ds.weapon', kind: 'ds', start: 0x087B5000, len: 0x1000, mod: 'Weapon at every boss kill' },
  { id: 'ds.doubles', kind: 'ds', start: 0x087B6000, len: 0x1000, mod: 'Double Headhunter / Balore' },
  { id: 'ds.julius', kind: 'ds', start: 0x087B7000, len: 0x1000, mod: 'Second Julius' },
  { id: 'ds.debug', kind: 'ds', start: 0x087B8000, len: 0x1000, mod: 'DEBUG: boss gym, hotkeys, mailbox (test builds only)' },
  { id: 'ds.strings', kind: 'ds', start: 0x087B9000, len: 0x3000, mod: 'strings: speed-tagged enemy names (0x087B9000-0x087B90FF unused: the old 256-byte credit slot)' },
  { id: 'ds.credits', kind: 'ds', start: 0x087BC000, len: 0x400, mod: 'in-ROM credit text (header pointer; licence-relevant credits first, never cut)' },
  { id: 'ds.reserve', kind: 'ds', start: 0x087BC400, len: 0xC00, mod: 'reserve (unused)' },
  { id: 'ds.doubleBaloreTogether', kind: 'ds', start: 0x087BD000, len: 0x2000, mod: 'Double Balore (stacked)' },
  { id: 'ds.reserve1', kind: 'ds', start: 0x087BF000, len: 0x9000, mod: 'reserve (unused)' },
  { id: 'ds.kaizoGraham', kind: 'ds', start: 0x087C8000, len: 0x4000, mod: 'Kaizo Graham: fusecv\'s relink objects linked at fixed addresses, veneers, thunks' },
  { id: 'ds.reserve2', kind: 'ds', start: 0x087CC000, len: 0x3000, mod: 'reserve (unused)' },
  { id: 'ds.roomEffectsLabel', kind: 'ds', start: 0x087CF000, len: 0x200, mod: 'Windy / bouncy text label (our companion of the room-effect module)' },
  { id: 'ds.reserve3', kind: 'ds', start: 0x087CF200, len: 0xE00, mod: 'reserve (unused)' },
  // the label's strings: three French string-table entries (ids 0x785-0x787; the USA build never selects French)
  { id: 'rmLabel.strPtrs', kind: 'vanilla', start: 0x08506B38 + 0x785 * 4, len: 12, mod: 'Windy / bouncy text label (string pointers)',
    expect: { words: [0x08107578, 0x0810758C, 0x081075A4] } },
  // intentional overwrites of bytes another stage owns
  { id: 'speed.namePtrs', kind: 'owned', start: 0x08506B38 + 605 * 4, len: 113 * 4, mod: 'Enemy speed name tags (EN string pointers 605..717)',
    owns: [/^fuse:Enemy stat rando/], note: 'reads the current pointer (vanilla or Fuse enemystat string) and points it at a copy with the tag appended' },
  { id: 'speed.glyphs', kind: 'vanilla', start: 0x08509876 + 10 * (147 - 32), len: 20, mod: 'Enemy speed glyph fallback (font codes 147-148)' },
  { id: 'speed.glyphWidths', kind: 'vanilla', start: 0x080E2EC1 + 4 * (147 - 32), len: 5, mod: 'Enemy speed glyph fallback (widths)' },
  { id: 'fuse.markers', kind: 'owned', start: 0x08701400, len: 48, mod: 'Naming-screen markers re-stamped after DiamondSoul (optional)',
    owns: [/^fuse:/], note: 'recomputes Fuse ChecksumDisplay pairs over the final ROM' },
  // weapon per kill: the weapons it hands out (and the ROM's starter) keep vanilla stats after Fuse's weapon stat
  // shuffle (2026-10-20); only the clean ROM's bytes of the fields weaponstat changes are written back
  { id: 'weapon.records', kind: 'owned', start: 0x08505D3C, len: 59 * 28, mod: 'Weapon per kill: vanilla ATK (+0x0A) and element / heavy bits (+0x10) of the pool weapons',
    owns: [/^fuse:WeaponStatRando/, /^fuse:Shop price rando/], note: 'writes only +0x0A and +0x10 (mask 0x21FE); the price at +4 (shopprice) is never written' },
  { id: 'weapon.namePtrs', kind: 'owned', start: 0x08506B38 + 123 * 4, len: 59 * 4, mod: 'Weapon per kill: pool weapon name pointers back to the vanilla strings (EN string pointers 123..181)',
    owns: [/^fuse:WeaponStatRando/], note: 'Fuse\'s rebuilt strings at 0x0870E000 stay in place, unused for those weapons' },
  { id: 'weapon.icons', kind: 'owned', start: 0x081C7E08, len: 0x1E80, mod: 'Weapon per kill: pool weapon icon tiles back to the clean ROM\'s (sheet 1 of 0x084F1060)',
    owns: [/^fuse:WeaponStatRando/], note: 'two 64-byte halves per icon, only when every weapon sharing the icon is restored' },
];
// The QoL gear-reset literal (weapon "mirror") lives at a QoL-allocated address (0x08113F14 in CopperSoul builds,
// 0x08113F48 in IronSoul builds); it is located by pattern at patch time and cannot be listed statically.

const RAM = [
  { id: 'core', start: 0x0203F000, len: 0x40 }, { id: 'bossctx', start: 0x0203F040, len: 0x40 },
  { id: 'debug', start: 0x0203F080, len: 0x80 }, { id: 'roomEffects', start: 0x0203F100, len: 0x40 },
  { id: 'reserve.lowGravity', start: 0x0203F140, len: 0xC0 }, { id: 'chaos', start: 0x0203F200, len: 0x40 },
  { id: 'swarm', start: 0x0203F240, len: 0x20 }, { id: 'doubles', start: 0x0203F260, len: 0x20 },
  { id: 'julius', start: 0x0203F280, len: 0x20 }, { id: 'spawnRecords', start: 0x0203F2A0, len: 0x30 },
  { id: 'julius.mux', start: 0x0203F2D0, len: 0x10 }, { id: 'scimitarCurse', start: 0x0203F2E0, len: 0x10 },
  { id: 'headhunterForms', start: 0x0203F2F0, len: 0x10 },
  { id: 'headhunterForms.mux', start: 0x0203F6E0, len: 0x20 },
  { id: 'speed', start: 0x0203F300, len: 0x3C }, { id: 'weapon', start: 0x0203F340, len: 0x28 },
  { id: 'doubleBaloreTogether', start: 0x0203F380, len: 0x40 },
  { id: 'doubleBaloreTogether.obj', start: 0x0203F3C0, len: 0x20 },
  { id: 'doubleBaloreTogether.fists', start: 0x0203F3E0, len: 0x20 },
  { id: 'snakeBuffer', start: 0x0203F400, len: 724 }, { id: 'deathPhase2', start: 0x0203F700, len: 0x40 },
  { id: 'weapon.armor', start: 0x0203F740, len: 0x28 }, // the weapon module's second consumer (armor per kill, 2026-10-24)
  { id: 'jbx', start: 0x0203F770, len: 0x20 },
  { id: 'roomEffectsLabel', start: 0x0203F7E0, len: 0x10 },
  { id: 'canary', start: 0x0203F7F0, len: 0x10 },
];

// Vanilla RAM a module keeps across saves (layout.json savedRam; the one exception to "DiamondSoul RAM is never saved"):
// JB-X's 344 kill bits in the explored-map "visited" (A) bits. The A-word of map row y, cells x 0..31, is at
// 0x020000B4 + 8y, of cells x 32..63 at 0x020001F4 + 8y (rows 0..39); byte b of a word = cells 8b..8b+7 of its half.
const SAVE_MAP = { start: 0x020000B4, end: 0x02000334 }; // the 80 A-words and 80 B-words (saved; cleared on a new game)
const QOL_DOPPELGANGER = { start: 0x0200032D, end: 0x02000334 };
const MAP_TILES = 0x08116650; // u16 per cell, 64 cells per row; 0xFFFF = no room
const SAVED = [
  { id: 'jbxKills', bytes: [...Array.from({ length: 39 }, (_, j) => 0x020001F7 + 8 * j), 0x02000315, 0x02000316, 0x0200031D, 0x0200031E], mod: 'JB-X kill bits' },
];
/** The 8 map cells (x, y) one A-bit byte stands for. */
function cellsOf(addr) {
  const lowHalf = addr < 0x020001F4;
  const o = addr - (lowHalf ? 0x020000B4 : 0x020001F4);
  const y = o >> 3;
  const b = o & 7; // 0..3: the A-word; 4..7 would be the B-word (never claimed)
  return { y, b, cells: Array.from({ length: 8 }, (_, i) => ({ x: (lowHalf ? 0 : 32) + 8 * b + i, y })) };
}

// ------------------------------------------------------------------------------------------------
const fails = [];
const report = { rom: [], ram: [], bl: [], romChecks: [] };
const rd = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const fuse = rd('docs/re/fuse-rom-usage.json');
const qol = rd('docs/re/qol-writes.json');
const ext = fuse.patchedRanges.map((r) => ({ s: P(r.start), e: P(r.endExclusive), who: `fuse:${r.feature} [${r.optionKey}]` }));
for (const w of qol.default || []) ext.push({ s: P(w.gba), e: P(w.gba) + w.len, who: `qol:${w.feature} [default]` });
for (const [name, v] of Object.entries(qol.variants)) {
  for (const w of v.writes || []) ext.push({ s: P(w.gba), e: P(w.gba) + w.len, who: `qol:${w.feature} [${name}]` });
  for (const w of v.directStores || []) ext.push({ s: P(w.gba), e: P(w.gba) + (w.len || 1), who: `qol-direct:${w.feature || ''} [${name}]` });
}

// 1 + 4: internal overlaps, block bounds
const sorted = [...MAP].sort((a, b) => a.start - b.start);
for (let i = 1; i < sorted.length; i++) {
  const a = sorted[i - 1], b = sorted[i];
  if (b.start < a.start + a.len) fails.push(`internal overlap: ${a.id} ${H(a.start)}+${a.len} and ${b.id} ${H(b.start)}`);
}
for (const m of MAP) if (m.kind === 'ds' && (m.start < 0x087B0000 || m.start + m.len > 0x087D0000)) fails.push(`${m.id} outside the DiamondSoul block`);
const rs = [...RAM].sort((a, b) => a.start - b.start);
for (let i = 0; i < rs.length; i++) {
  const r = rs[i];
  if (r.start < 0x0203F000 || r.start + r.len > 0x0203F800) fails.push(`RAM ${r.id} outside 0x0203F000-0x0203F7FF`);
  if (i && r.start < rs[i - 1].start + rs[i - 1].len) fails.push(`RAM overlap ${rs[i - 1].id} / ${r.id}`);
  report.ram.push(`${H(r.start)}-${H(r.start + r.len - 1)} ${r.id}`);
}

// 2: external overlaps
for (const m of MAP) {
  const s = m.start, e = m.start + m.len;
  const hits = new Map();
  for (const r of ext) if (r.s < e && s < r.e) hits.set(r.who, (hits.get(r.who) || 0) + 1);
  const bad = [...hits.keys()].filter((w) => !(m.owns || []).some((re) => re.test(w)));
  const ok = [...hits.keys()].filter((w) => (m.owns || []).some((re) => re.test(w)));
  if (bad.length) fails.push(`${m.id} ${H(s)}..${H(e - 1)} overlaps ${bad.slice(0, 4).join('; ')}`);
  report.rom.push(`${H(s)}..${H(e - 1)} ${m.kind.padEnd(7)} ${m.id.padEnd(22)} ${bad.length ? 'CONFLICT' : ok.length ? 'intentional overwrite of ' + ok.length + ' owner(s)' : 'free under every Fuse/QoL option'}`);
}

// 3: BL reach and trampoline alignment
for (const m of MAP.filter((x) => x.bl)) {
  const t = MAP.find((x) => x.id === m.bl);
  const d = t.start - (m.start + 4);
  const ok = d >= -0x400000 && d < 0x400000 && (t.start & 3) === 0;
  if (!ok) fails.push(`BL ${m.id} -> ${t.id} out of range or misaligned`);
  report.bl.push(`${H(m.start)} bl ${H(t.start)} (${m.id} -> ${t.id}): distance ${d < 0 ? '-' : ''}0x${Math.abs(d).toString(16).toUpperCase()} ${ok ? 'OK' : 'FAIL'}`);
}

// 6: the engine's allocation map (src/engines/diamond/layout.json, authoritative for the writer) stays inside this
// checked design map: every ROM slot, vanilla site, trampoline, owned range and RAM block of every module.
report.layout = [];
{
  const L = rd('src/engines/diamond/layout.json');
  const inMap = (s, e, kinds) => MAP.some((m) => kinds.includes(m.kind) && s >= m.start && e <= m.start + m.len);
  const inRam = (s, e) => RAM.some((r) => s >= r.start && e <= r.start + r.len);
  let n = 0;
  for (const [id, m] of Object.entries(L.modules)) {
    for (const [a, len] of m.rom ?? []) {
      n++;
      if (!inMap(P(a), P(a) + P(len), ['ds'])) fails.push(`layout.json ${id}: ROM ${a}+${len} is not inside the design map`);
    }
    for (const [a, len, what] of m.ram ?? []) {
      n++;
      if (!inRam(P(a), P(a) + P(len))) fails.push(`layout.json ${id}: RAM ${a}+${len} (${what}) is not inside the design RAM map`);
    }
  }
  for (const [id, s] of Object.entries(L.sites)) {
    n++;
    if (!inMap(P(s.start), P(s.start) + s.len, ['vanilla'])) fails.push(`layout.json site ${id} ${s.start}+${s.len} is not a vanilla site of the design map`);
  }
  for (const [id, t] of Object.entries(L.trampolines)) {
    n++;
    if (!inMap(P(t.start), P(t.start) + t.len, ['tramp'])) fails.push(`layout.json trampoline ${id} ${t.start} is not a trampoline slot of the design map`);
  }
  for (const [id, o] of Object.entries(L.owned)) {
    if (id === 'qolCodePool') continue; // located by pattern inside the QoL code pool (see above)
    n++;
    if (!inMap(P(o.start), P(o.start) + o.len, ['owned'])) fails.push(`layout.json owned ${id} ${o.start}+${o.len} is not an intentional overwrite of the design map`);
  }
  report.layout.push(`src/engines/diamond/layout.json: ${n} ranges checked against this map`);
}

// 7: saved vanilla RAM claims (structure; the map cells with --rom below)
report.saved = [];
{
  const L = rd('src/engines/diamond/layout.json');
  const P2 = (v) => (typeof v === 'number' ? v : P(v));
  for (const [id, c] of Object.entries(L.savedRam ?? {})) {
    if (id === 'note') continue;
    const mine = SAVED.find((x) => x.id === id);
    const fromLayout = [...Array.from({ length: c.count }, (_, j) => P2(c.base) + c.stride * j), ...(c.extra ?? []).map(P2)];
    if (!mine) { fails.push(`layout.json savedRam ${id} is not in this map`); continue; }
    if (fromLayout.join(',') !== mine.bytes.join(',')) fails.push(`layout.json savedRam ${id} differs from this map`);
  }
  for (const s of SAVED) {
    if (new Set(s.bytes).size !== s.bytes.length) fails.push(`saved ${s.id}: a byte is claimed twice`);
    for (const a of s.bytes) {
      if (a < SAVE_MAP.start || a >= SAVE_MAP.end) fails.push(`saved ${s.id}: ${H(a)} is outside the saved map bits`);
      if (a >= QOL_DOPPELGANGER.start && a < QOL_DOPPELGANGER.end) fails.push(`saved ${s.id}: ${H(a)} is the QoL Doppelganger's`);
      if (cellsOf(a).b > 3) fails.push(`saved ${s.id}: ${H(a)} is an explored (B) bit: it would count in the map percentage`);
      if (cellsOf(a).y > 39) fails.push(`saved ${s.id}: ${H(a)} is past the last map row`);
    }
    report.saved.push(`${s.id}: ${s.bytes.length} bytes (${s.mod})`);
  }
}

// 5: ROM checks
if (romPath && fs.existsSync(romPath)) {
  const rom = fs.readFileSync(romPath);
  const u16 = (a) => rom.readUInt16LE(a - 0x08000000), u32 = (a) => rom.readUInt32LE(a - 0x08000000);
  for (const m of MAP.filter((x) => x.expect)) {
    if (m.expect.word !== undefined) {
      const ok = u32(m.start) === m.expect.word;
      if (!ok) fails.push(`${m.id}: word at ${H(m.start)} is not ${H(m.expect.word)}`);
      report.romChecks.push(`${H(m.start)} ${m.id}: word ${ok ? '== ' + H(m.expect.word) : 'MISMATCH'}`);
      continue;
    }
    if (m.expect.words !== undefined) {
      const bad = m.expect.words.map((w, i) => [m.start + 4 * i, w]).filter(([a, w]) => u32(a) !== w);
      for (const [a, w] of bad) fails.push(`${m.id}: word at ${H(a)} is not ${H(w)}`);
      report.romChecks.push(`${H(m.start)} ${m.id}: ${m.expect.words.length} words ${bad.length ? 'MISMATCH' : '== ' + m.expect.words.map(H).join(', ')}`);
      continue;
    }
    let a = m.start; const got = [];
    for (const re of m.expect.ins) {
      const d = decode(u16(a), u16(a + 2), a);
      got.push(d.text.replace(/\s+@.*$/, ''));
      if (!re.test(d.text)) fails.push(`${m.id}: at ${H(a)} expected ${re} got "${d.text}"`);
      a += d.size;
    }
    report.romChecks.push(`${H(m.start)} ${m.id}: ${got.join('; ')}`);
  }
  const L = rd('src/engines/diamond/layout.json');
  for (const [id, t] of Object.entries(L.trampolines)) {
    const o = P(t.start) - 0x08000000;
    const got = zlib.crc32(rom.subarray(o, o + t.len)) >>> 0;
    const ok = t.vanillaCrc32 !== undefined && got === P(t.vanillaCrc32) >>> 0;
    if (!ok) fails.push(`trampoline ${id}: layout.json vanillaCrc32 ${t.vanillaCrc32 ?? '(missing)'} != CRC32 of the clean ROM bytes ${H(got)}`);
    report.romChecks.push(`${H(P(t.start))} trampoline ${id}: CRC32 ${ok ? '== layout.json vanillaCrc32' : 'MISMATCH'}`);
  }
  for (const sv of SAVED) {
    let used = 0;
    for (const a of sv.bytes) for (const c of cellsOf(a).cells) if (u16(MAP_TILES + 2 * (64 * c.y + c.x)) !== 0xFFFF) used++;
    if (used) fails.push(`saved ${sv.id}: ${used} of its map cells hold a room (the game would mark them visited)`);
    report.romChecks.push(`saved ${sv.id}: ${sv.bytes.length * 8} map cells ${used ? used + ' NOT EMPTY' : 'all empty'}`);
  }
  let nz = 0; for (let a = 0x087B0000; a < 0x087D0000; a += 4) if (u32(a)) nz++;
  if (nz) fails.push(`DiamondSoul block not zero (${nz} non-zero words)`);
  report.romChecks.push(`0x087B0000..0x087CFFFF: ${nz ? nz + ' non-zero words' : 'all zero'}`);
} else report.romChecks.push('(no ROM given: instruction checks skipped)');

if (asJson) console.log(JSON.stringify({ ok: !fails.length, fails, ...report }, null, 1));
else {
  console.log(`Fuse ranges: ${fuse.patchedRanges.length}, QoL variants: ${Object.keys(qol.variants).length}\n\nROM map:`);
  for (const l of report.rom) console.log('  ' + l);
  console.log('\nBL hooks:'); for (const l of report.bl) console.log('  ' + l);
  console.log('\nRAM map:'); for (const l of report.ram) console.log('  ' + l);
  console.log('\nlayout.json:'); for (const l of report.layout) console.log('  ' + l);
  console.log('\nSaved vanilla RAM:'); for (const l of report.saved) console.log('  ' + l);
  console.log('\nVanilla sites:'); for (const l of report.romChecks) console.log('  ' + l);
  console.log(fails.length ? `\nFAIL (${fails.length}):\n  ` + fails.join('\n  ') : '\nOK: no conflicts');
}
process.exit(fails.length ? 1 : 0);
