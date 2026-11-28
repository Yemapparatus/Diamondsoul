#!/usr/bin/env node
// tools/emu/scripts/weaponPerKill-smoke.mjs - DiamondSoul "New weapon at every boss kill" and "New armor at every boss
// kill" (the weapon module's second consumer since 2026-10-24) in the window-free emulator.
//
// For each ROM (weaponPerKill-roms.mjs builds them and their .json sidecars), from one new-game savestate:
//   kills  per scenario: mailbox gym (or warp, keeping the boss flags) to a boss, god mode, an unmistakable "marker"
//          weapon (and, with the armor on, a marker armor) is put on Soma (RAM), walk in, wait for the fight, gym
//          bossHp 1 (every entity of the boss to 1 HP through the gym's RAM command) and a simple bot hits it until
//          BossFlags has the boss's bit. Every frame the equipped weapon (0x02013268) and armor (0x0201326C),
//          BossFlags, the module RAM (0x0203F340 weapon + shared state, 0x0203F740 armor) and the HUD message box are
//          sampled. Checks per consumer that is on and counts this boss: the grant comes after the flag, exactly once,
//          with the item the option block gives for this kill (by kill number: kill table [WR_NEXTK mod 12], the kill
//          number since the last resync; by boss: boss table [bit]; roll: a pool member); with the QoL gear reset the
//          item first goes to what the reset gives (mirror on: the previous kill's item or the ROM starter; mirror off
//          or the consumer off: the ROM starter), without it it does not change before the grant; ownership; the item
//          is kept afterwards; its name reaches the item-name box. A consumer that is on but does not count the boss
//          grants nothing; one that is off grants nothing. Both on: the weapon's grant comes first (or in the same
//          frame), its name first, the armor's at least WK_POPUP_GAP (120) frames later; the starting-gear copy the QoL
//          reset reads (+0 weapon, +8 armor) follows both. Screenshots: arrival, fight, the name popup after the
//          grant, later. Ways to the boss: 'gym' (reload the new-game state, then the gym's "go": stage flags and
//          loadout), 'gymseq' (the gym's "go" from the current state, as a tester does with the L+R chord: the gym
//          resets BossFlags to the stage mask, the module keeps counting; the user's play-test of 2026-10-20),
//          'warp' (teleport only, flags kept), 'warp-load' (a save loaded first: GameTime back, so the module resyncs;
//          each consumer's last grant by boss / roll must survive it as the item Soma has on, and the kill's QoL reset
//          hands it out, not the starting item: the review of 2026-10-24 for the armor, the site owner's decision of
//          the same day for the weapon), 'warp-clear', 'gym-good' and 'gymseq-good' (below).
//          Without its name but with its sound the armor's pickup sound waits in its popup slot for the weapon's gap
//          (checks armorSoundQueued / armorSoundAfterGap: never two pickup sounds in one frame).
//   seq    with gymseq kills in the plan and the weapon by kill number: the weapons of the sequence are distinct and
//          follow the kill table.
//   ram    on the state after the first kill: a simulated load (GameTime back) resyncs without a grant (every consumer's
//          kill number back to its counted bosses down; its last grant none by kill number, by boss / roll the item
//          Soma has on when it is the consumer's item for a counted boss down / a pool member, and the copy follows);
//          two new flag bits at once are adopted without a grant; ONE new
//          flag bit written to BossFlags (a kill through RAM) grants each consumer's next item; a gym bossFlags edit
//          (core epoch bump) is adopted without a grant; (round-2 review R2V-POPUP-DROPPED; by kill number) a kill
//          through RAM while GlobalFlags has 0x1000000 (as at the end of Death's and Headhunter's death fade, when the
//          game's DisplayPickup drops messages): the item comes at once, its name waits and is shown on the first frame
//          the flag is gone (the armor's name after the weapon's gap); (R2V-GYM-INDEX-OVERFLOW) kill numbers 11, 12 and
//          13 (WR_NEXTK set through RAM, as many gym kills give) grant table [11], [0], [1] (never "keep"), and the
//          mirror the QoL reset reads follows them.
//   fake   (test builds) from the new-game state: mailbox fakeKill twice grants every consumer's table [0] then [1]
//          (by boss: the next counted bosses not down; roll: pool members).
//   graham:gym-good  (review finding DS-EMU-5; --plan graham:gym-good) Graham on the GOOD path: before the fight the
//          three souls his check compares (the cmp immediates at 0x080D4CF0 / 0x080D4CF6 / 0x080D4CFC, which Fuse's
//          grahm=BookSouls rewrites) are put in Soma's equipped-soul bytes (0x02013269-0x0201326B), so his defeat leads
//          to the good path (Arikado in the throne room, the Chaotic Realm door opens later) instead of the bad ending
//          (a warp to 11:23, then the credits, game state 6). Checks: no credits and no warp into sector 11 for 600
//          frames after the grant, which comes once the fight is over, in the throne room.
//
//   node tools/emu/scripts/weaponPerKill-smoke.mjs --rom <wk-*.gba> [--rom ...] [--out <dir>] [--json <file>]
//        [--plan <a,b>] (targets of the kill scenarios; default per variant, see PLANS)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { inControl, newGameToControl, roomPointer, waitForControl } from './aos-flow.mjs';
import { GYM_TARGETS, mailbox } from './gym-matrix.mjs';
import { ENEMY_IDS, FLAG_BITS, enterFight, entitiesOf, gymTo, must, step } from './roomEffects-lib.mjs';

export const EQUIPPED = 0x02013268;
export const OWNED_WEAPONS = 0x020132b4;
export const EQUIPPED_ARMOR = 0x0201326c;
export const OWNED_ARMOR = 0x020132ef;
const HUD_MSG = 0x02000420;
/** Core dispatcher calls (DS_RAM_CORE + 0x20): they stop while entities are frozen (soul-get screen, pause). */
const CORE_CALLS = 0x0203f020;
/** Module RAM (src/engines/diamond/mods/weaponPerKill.ts WK_RAM: the weapon's fields and the shared state). */
export const WK = { base: 0x0203f340, size: 0x28 };
/** The armor consumer's block (armorPerKill.ts AK_RAM: its fields at the weapon's offsets). */
export const AK = { base: 0x0203f740, size: 0x28 };
const MB = { gym: 1, bossHp: 2, fakeKill: 5, god: 6, bossFlags: 8, warp: 9 };
const WEAPON_COUNT = 59;
const ARMOR_COUNT = 25;
/** Frames the armor's name waits after the last name shown (weapon_kill.asm WK_POPUP_GAP). */
export const POPUP_GAP = 120;
/** Soma's equipped bullet / guardian / enchanted soul (Graham's check reads player stats 0x0201325C + 0x0D..0x0F). */
const EQUIPPED_SOULS = 0x02013269;
/** Graham's soul check: `cmp r0, #<soul>` at these addresses (Fuse grahm=BookSouls writes the immediates). */
const GRAHAM_SOUL_CMPS = [0x080d4cf0, 0x080d4cf6, 0x080d4cfc];
/** The souls Graham's check wants in this ROM, read from the file (null when the check was replaced: AllBosses, NoCheck, objectives). */
export function grahamSouls(romFile) {
  const b = fs.readFileSync(romFile);
  const out = [];
  for (const a of GRAHAM_SOUL_CMPS) {
    const o = a - 0x08000000;
    if (b[o + 1] !== 0x28) return null; // not "cmp r0, #imm8" any more
    out.push(b[o]);
  }
  return out;
}

/** The entity the bot attacks when a boss id has several (Graham: the fighting body, not the intro figure; design 1 row 2). */
const FIGHTING_UPDATE = { graham: 0x080d32f9 };
/** Before that body appears the bot goes for the boss's first form (Graham: 0x080D42A9, which must be beaten first). */
const FIRST_FORM_UPDATE = { graham: 0x080d42a9 };
const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');
const popcount = (v) => {
  let n = 0;
  for (let x = v >>> 0; x; x &= x - 1) n++;
  return n;
};

/**
 * Kill scenarios per variant: [target, how] (how: 'gym' = gym go with the stage loadout, 'warp' = keep the flags,
 * 'warp-clear' = clear the target's own BossFlags bit through RAM first, then warp, 'gym-good' = gym, and Graham's soul
 * check satisfied so his defeat takes the good path). Graham: his first form heals when it enters state 0xE0, so
 * killAndWatch re-sends the gym's test HP and uses the bot of probe-testhp.mjs; a plain 'gym' Graham kill leads to
 * the bad ending (the credits), where no grant can come.
 */
export const PLANS = {
  vanilla: [['creakingSkull', 'gym'], ['manticore', 'warp'], ['graham', 'gym-good']],
  cs2026: [['creakingSkull', 'gym'], ['manticore', 'warp'], ['graham', 'gym-good']],
  'cs2026-qf': [['julius', 'gym'], ['death', 'warp-clear']],
  // the combined preset "DiamondSoul" with the gym: the four early bosses and Headhunter through the gym in a row
  // (each "go" resets BossFlags to the stage mask; before the 2026-10-21 fix kills 1-4 all gave table [0]), then
  // Julius, then Graham on the good path
  ruleset: [['creakingSkull', 'gymseq'], ['manticore', 'gymseq'], ['greatArmor', 'gymseq'], ['bigGolem', 'gymseq'], ['headhunter', 'gymseq'], ['julius', 'gymseq'], ['graham', 'gymseq-good']],
  'ruleset-qf': [['creakingSkull', 'gymseq'], ['manticore', 'gymseq'], ['greatArmor', 'gymseq'], ['bigGolem', 'gymseq'], ['headhunter', 'gymseq'], ['julius', 'gymseq'], ['graham', 'gymseq-good']],
  byboss: [['headhunter', 'gym'], ['death', 'warp']],
  roll: [['creakingSkull', 'gym']],
  // since 2026-10-24: the weapon at its new default (by boss), the armor alone, both (by boss), both by kill number
  // with Julius counting for the weapon only; after the review of the same day the by-boss runs load a save before
  // the second kill (warp-load: the reset gives the previous kill's armor and, since the site owner's decision of the
  // same day, the previous kill's weapon too), and both without their names (the armor's sound after the gap)
  'cs2026-bb': [['creakingSkull', 'gym'], ['manticore', 'warp-load'], ['graham', 'gym-good']],
  armor: [['creakingSkull', 'gym'], ['manticore', 'warp'], ['graham', 'gym-good']],
  both: [['creakingSkull', 'gym'], ['manticore', 'warp-load'], ['graham', 'gym-good']],
  'both-bk': [['julius', 'gym'], ['death', 'warp-clear']],
  'both-quiet': [['creakingSkull', 'gym'], ['manticore', 'warp-load']],
};

/** One block of the module RAM (the shared fields are meaningful in the weapon's block only). */
export function decodeWk(b) {
  return {
    magic: b.readUInt32LE(0x00),
    done: b.readUInt16LE(0x04),
    pending: b.readUInt16LE(0x06),
    lastId: b[0x10],
    grants: b[0x11],
    epoch: b[0x12],
    fakeSeen: b[0x13],
    mirror: [b[0x14], b[0x1c], b[0x24]],
    fakePending: b[0x15],
    fakes: b[0x16],
    lastIndex: b[0x17],
    resyncs: b[0x18],
    adopts: b[0x19],
    wait: b.readUInt16LE(0x1a),
    nextK: b[0x1d],
    popup: b[0x1e],
    popDefer: b[0x1f],
    popWait: b.readUInt16LE(0x20),
    popShown: b.readUInt16LE(0x22),
    popGap: b[0x25],
  };
}

/** The string id of weapon w's name (ItemStringTable[WeaponTable[w].itemId]) in this ROM file (null: no file). */
const romCache = new Map();
const romBytes = (romFile) => {
  if (!romCache.has(romFile)) romCache.set(romFile, fs.readFileSync(romFile));
  return romCache.get(romFile);
};
export function weaponSid(romFile, w) {
  if (!romFile) return null;
  const b = romBytes(romFile);
  const item = b.readUInt16LE(0x505d3c + w * 28);
  return b.readUInt16LE(0x506734 + item * 2);
}
/** The string id of body armor a's name (ItemStringTable[ArmorTable[a].itemId], 182 + a in vanilla). */
export function armorSid(romFile, a) {
  if (!romFile) return null;
  const b = romBytes(romFile);
  const item = b.readUInt16LE(0x5063b0 + a * 20);
  return b.readUInt16LE(0x506734 + item * 2);
}
const wkRam = async (emu) => decodeWk(await emu.readBytes(WK.base, WK.size));
const akRam = async (emu) => decodeWk(await emu.readBytes(AK.base, AK.size));

/**
 * The two consumers of a ROM: what the smoke test needs of each (its expectations, RAM block, equipment and ownership
 * addresses, item count, name lookup). `on`: its option block has WOF_ON (its mod is on).
 */
export function consumers(meta) {
  const exp = meta.expect;
  const w = { kind: 'weapon', exp, on: (exp.flags & 1) === 1, ram: WK, ramOf: wkRam, equipped: EQUIPPED, owned: OWNED_WEAPONS, count: WEAPON_COUNT, sid: (x) => weaponSid(meta.romFile, x), names: exp.names };
  const ea = exp.armor ?? { flags: 0, mode: 0, mask: 0, kill: [], boss: [], pool: [], starter: 0, names: [] };
  const a = { kind: 'armor', exp: ea, on: (ea.flags & 1) === 1, ram: AK, ramOf: akRam, equipped: EQUIPPED_ARMOR, owned: OWNED_ARMOR, count: ARMOR_COUNT, sid: (x) => armorSid(meta.romFile, x), names: ea.names };
  return { w, a };
}
const counts = (c, bit) => c.on && ((c.exp.mask >> bit) & 1) === 1;

/**
 * By kill number: the kill number of a kill = the consumer's WR_NEXTK (a resync sets it to the counted bosses down, a
 * grant to its own + 1; BossFlags edits without a reload, such as the gym's "go", never move it). Its table entry is
 * the kill number mod 12 (the engine fills all 12 entries). Before the round-2 review it was max(other counted bosses
 * down, WR_NEXTK), which skipped entries after a gym "go" to a later stage and ran past the table.
 */
export const killIndex = (exp, flagsBefore, bit, nextK = 0) => nextK;
export const killSlot = (k) => k % 12;

/** The item this kill should give a consumer (its expectations e): by kill number, by boss, or (roll) null = any pool member. */
export function expectedGrant(e, flagsBefore, bit, nextK = 0) {
  if (e.mode === 1) return e.boss[bit];
  if (e.mode === 2) return null;
  return e.kill[killSlot(killIndex(e, flagsBefore, bit, nextK))];
}

/**
 * What the QoL gear reset equips in a consumer's slot at the kill (null: no QoL reset in this ROM). `count` = the
 * consumer's item count. A consumer that is off or has its mirror off: the ROM starter.
 */
export function expectedReset(e, meta, flagsBefore, lastId, nextK = 0, count = WEAPON_COUNT) {
  if (!meta.fuse?.gearReset) return null;
  if ((e.flags & 0x11) !== 0x11) return e.starter; // mirror off (or the consumer off): the ROM starter
  if (e.mode === 0) {
    // the mirror: table [(WR_NEXTK - 1) mod 12] (no kill pending before the fight); an empty entry: the last grant
    const x = nextK > 0 ? e.kill[killSlot(nextK - 1)] : 0xff;
    return x < count ? x : nextK > 0 && lastId < count ? lastId : e.starter;
  }
  return lastId < count ? lastId : e.starter;
}

/**
 * A consumer's last grant (WR_LASTID) right after a resync (weapon_kill.asm wk_resync_last: the armor since the review
 * of 2026-10-24, the weapon too since the site owner's decision of the same day): by boss the item Soma has on when it
 * is its item for a counted boss down, by roll a pool member; else (always by kill number) none. The same rule for
 * both kinds (before the site owner's decision the weapon's was always none).
 */
export function resyncLastId(e, flags, equipped, count) {
  if (equipped >= count) return 0xff;
  if (e.mode === 1) {
    for (let b = 0; b < 16; b++) if (((flags & e.mask) >> b) & 1 && e.boss[b] === equipped) return equipped;
    return 0xff;
  }
  if (e.mode === 2) return e.pool.includes(equipped) ? equipped : 0xff;
  return 0xff;
}

/** A weapon different from every one this scenario may show, put in Soma's hands so each change is visible. */
function markerWeapon(avoid, romFile = null) {
  // a boss the bot must really beat (Graham; the gym sequences with every ruleset mod on): the hardest-hitting sword of
  // this ROM (Fuse may shuffle weapon attack;
  // ATK = u8 at weapon record +0x0A), never a spear, fist or gun (short reach or no swing)
  if (romFile) {
    const b = fs.readFileSync(romFile);
    const atk = (w) => b[0x505d3c + w * 28 + 0x0a];
    const swords = [...Array(34).keys()].filter((w) => !avoid.includes(w)).sort((x, y) => atk(y) - atk(x));
    if (swords.length) return swords[0];
  }
  for (const w of [0x03, 0x04, 0x15, 0x28, 0x3a, 0x00]) if (!avoid.includes(w)) return w;
  return 0x1b;
}

/** A body armor different from every one this scenario may show (the strongest Top armor first: the bot keeps its HP). */
function markerArmor(avoid) {
  for (const a of [0x14, 0x0f, 0x13, 0x06, 0x00, 0x09]) if (!avoid.includes(a)) return a;
  return 0x17;
}

/**
 * The gym's own "go" (mailbox gym, the target's stage) from the CURRENT state, as a tester does with the L+R chord:
 * the gym sets BossFlags to the stage's mask (early 0, mid 0x9C00, late 0x9C72, without the target's bit), applies
 * the stage loadout and bumps the core epoch, then teleports. Nothing is reloaded, so the weapon module keeps its
 * state from the kills before (the user's play-test of 2026-10-20 ran exactly this sequence).
 */
export async function gymHere(emu, target, meta) {
  if ((await mailbox(emu, MB.god, { arg0: 1 })).result !== 0) throw new Error('god mode refused');
  const index = GYM_TARGETS.indexOf(target);
  const mb = await mailbox(emu, MB.gym, { arg0: index, arg1: 4 });
  if (!mb.consumed || mb.result !== 0) throw new Error(`gym ${target}: ${mb.consumed ? mb.resultText : 'mailbox not consumed'}`);
  const t = meta.targets[index];
  const [sector, room] = t.room.split(':').map(Number);
  const want = await roomPointer(emu, sector, room);
  must(await emu.until(AOS.room, 32, '==', want, 600), 'gym: room change');
  const ctl = await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  const [bs, br] = t.bossRoom.split(':').map(Number);
  return { target: t, arrived: ctl.status.aos, antechamber: want, bossRoom: await roomPointer(emu, bs, br) };
}

export async function warpTo(emu, target, meta) {
  const index = GYM_TARGETS.indexOf(target);
  const mb = await mailbox(emu, MB.warp, { arg0: index });
  if (!mb.consumed || mb.result !== 0) throw new Error(`warp ${target}: ${mb.consumed ? mb.resultText : 'mailbox not consumed'}`);
  const t = meta.targets[index];
  const [sector, room] = t.room.split(':').map(Number);
  const want = await roomPointer(emu, sector, room);
  must(await emu.until(AOS.room, 32, '==', want, 600), 'warp: room change');
  const ctl = await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  const [bs, br] = t.bossRoom.split(':').map(Number);
  return { target: t, arrived: ctl.status.aos, antechamber: want, bossRoom: await roomPointer(emu, bs, br) };
}

/**
 * Brings the boss to 1 HP (gym bossHp) and hits it with a simple bot until BossFlags has its bit, then watches until
 * the awaited grants (and the armor's name popup, which comes after the weapon's gap) and `after` frames more. Returns
 * the timelines of weapon and armor changes and the frames of kill / flag / grants / popups.
 * Graham: his first form heals itself when it enters its fireball phase (state 0xE0) and must be beaten before his
 * second form appears, so the gym's test HP (bossHp 0 = 50) is sent again every 300 frames while any part has more,
 * and the bot goes for a form that is not in 0xE0 (docs/DIAMONDSOUL.md "Loadouts, boss flags and test HP").
 * `wait` = { weapon, armor, armorText, armorSound }: which events end the watch (none: `after` frames after the flag;
 * armorSound: the armor's popup slot served, the sound-only entry of an armor without its name).
 */
async function killAndWatch(emu, target, { maxFrames = 7000, after = 150, shotPrefix, shots, rooms = null, romFile = null, wait = { weapon: true, armor: false, armorText: false, armorSound: false } }) {
  const enemyId = ENEMY_IDS[target];
  const bit = FLAG_BITS[target];
  const graham = target === 'graham';
  const hpArg = graham ? 0 : 1;
  const hpLimit = graham ? 50 : 1;
  const hp = await mailbox(emu, MB.bossHp, { arg1: hpArg });
  const wk0 = await wkRam(emu);
  const ak0 = await akRam(emu);
  let prevW = await emu.read(EQUIPPED, 8);
  let prevA = await emu.read(EQUIPPED_ARMOR, 8);
  const ev = { bossHp: hp.resultText, startWeapon: prevW, startArmor: prevA, timeline: [], armorTimeline: [], killFrame: null, flagFrame: null, grantFrame: null, armorGrantFrame: null, popupFrame: null, armorPopupFrame: null, armorServedFrame: null, waited: null, framesRun: 0, akStart: ak0 };
  let bx = null;
  let lastHp = 0;
  let n = 0;
  let shotGrant = false;
  let calls = await emu.read(CORE_CALLS, 32);
  let frozen = 0;
  ev.frozenFrames = 0;
  let doneFrame = null;
  for (; n < maxFrames; n++) {
    const st = emu.lastStatus.aos;
    let keys = 'none';
    if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else if (frozen >= 10) keys = n % 12 < 2 ? 'A' : 'none'; // a soul-get screen: entities frozen, A closes it
    else if (ev.flagFrame === null && graham) {
      // the bot of tools/verify/diamond/probe-testhp.mjs, which beats Graham with the test HP re-sent (jumps more
      // often: his first form floats at head height)
      const px = st.player.x;
      const k = [];
      if (bx != null && (Math.abs(bx - px) > 24 || n % 32 < 4)) k.push(bx < px ? 'LEFT' : 'RIGHT');
      if (n % 12 < 4) k.push('B');
      if (n % 40 >= 20 && n % 40 < 32) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    } else if (ev.flagFrame === null) {
      const px = st.player.x;
      const dir = bx == null ? null : bx < px ? 'LEFT' : 'RIGHT';
      const far = bx != null && Math.abs(bx - px) > 36;
      const k = [];
      if (dir && (far || n % 30 < 4)) k.push(dir);
      if (n % 14 < 3) k.push('B');
      if (n % 96 >= 64 && n % 96 < 76) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    }
    const s = await step(emu, keys, { slots: true });
    const w = await emu.read(EQUIPPED, 8);
    const ar = await emu.read(EQUIPPED_ARMOR, 8);
    const wk = await wkRam(emu);
    const ak = await akRam(emu);
    const c = await emu.read(CORE_CALLS, 32);
    frozen = c === calls && s.menu === 1 ? frozen + 1 : 0;
    if (frozen) ev.frozenFrames++;
    calls = c;
    if (ev.grantFrame === null) ev.waited = Math.max(ev.waited ?? 0, wk.wait);
    if (w !== prevW) {
      ev.timeline.push({ n, from: prevW, to: w, flags: hex(s.bossFlags, 4), grants: wk.grants, fight: s.fight, menu: s.menu });
      prevW = w;
    }
    if (ar !== prevA) {
      ev.armorTimeline.push({ n, from: prevA, to: ar, flags: hex(s.bossFlags, 4), grants: ak.grants, fight: s.fight, menu: s.menu });
      prevA = ar;
    }
    const live = entitiesOf(s.slots, enemyId).filter((e) => e.hp > 0);
    if (ev.killFrame === null && n - lastHp >= 300 && live.some((e) => e.hp > hpLimit) && inControl(emu.lastStatus.aos)) {
      await mailbox(emu, MB.bossHp, { arg1: hpArg });
      lastHp = n;
    }
    const fighter = FIGHTING_UPDATE[target] ? live.filter((e) => e.update === FIGHTING_UPDATE[target]) : live;
    if (fighter.length) bx = fighter[0].x;
    else if (live.length && !FIGHTING_UPDATE[target]) bx = live[0].x;
    else if (FIRST_FORM_UPDATE[target] && !ev.sawFighter) {
      const px = emu.lastStatus.aos.player.x;
      const first = live.filter((e) => e.update === FIRST_FORM_UPDATE[target] && e.state < 0xe0);
      const near = (first.length ? first : live).sort((a, b) => Math.abs(a.x - px) - Math.abs(b.x - px));
      if (near.length) bx = near[0].x;
    }
    if (ev.killFrame === null && fighter.length === 0 && n > 0 && (!FIGHTING_UPDATE[target] || ev.sawFighter)) ev.killFrame = n;
    if (fighter.length) ev.sawFighter = true;
    if (ev.flagFrame === null && (s.bossFlags >> bit) & 1) ev.flagFrame = n;
    if (rooms) {
      const gs = await emu.read(AOS.gameState, 8);
      if (gs === 6) ev.creditsFrame ??= n;
      const room = await emu.read(AOS.room, 32);
      if (ev.flagFrame !== null && rooms.has(room)) ev.realmFrame ??= n;
    }
    if (ev.grantFrame === null && wk.grants !== wk0.grants) {
      ev.grantFrame = n;
      ev.grantRam = wk;
      ev.grantMenu = s.menu;
      if (rooms) {
        ev.grantRoom = hex(await emu.read(AOS.room, 32));
        ev.grantInRealm = rooms.has(await emu.read(AOS.room, 32));
        ev.grantFight = s.fight;
      }
    }
    if (ev.armorGrantFrame === null && ak.grants !== ak0.grants) {
      ev.armorGrantFrame = n;
      ev.armorGrantRam = ak;
      if (rooms) {
        ev.armorGrantInRealm = rooms.has(await emu.read(AOS.room, 32));
        ev.armorGrantFight = s.fight;
      }
    }
    // the armor's popup slot (its name, or its sound alone) served: the first frame from its grant on with no entry
    if (ev.armorGrantFrame !== null && ev.armorServedFrame === null && ak.popup === 0xff) ev.armorServedFrame = n;
    if (romFile && ((ev.grantFrame !== null && ev.popupFrame === null && ev.grantRam.lastId < WEAPON_COUNT) || (ev.armorGrantFrame !== null && ev.armorPopupFrame === null && ev.armorGrantRam.lastId < ARMOR_COUNT))) {
      // the item's name in the item-name box (u16 string id, u8 timer, u8 kind) with a running timer
      const box = await emu.readBytes(HUD_MSG, 4);
      const id = box[0] | (box[1] << 8);
      const running = box[2] > 0 || box[3] === 1;
      if (ev.grantFrame !== null && ev.popupFrame === null && ev.grantRam.lastId < WEAPON_COUNT) {
        ev.popupSid ??= weaponSid(romFile, ev.grantRam.lastId);
        if (id === ev.popupSid && running) {
          ev.popupFrame = n;
          ev.popupGf = hex(await emu.read(AOS.globalFlags, 32));
        }
      }
      if (ev.armorGrantFrame !== null && ev.armorPopupFrame === null && ev.armorGrantRam.lastId < ARMOR_COUNT) {
        ev.armorPopupSid ??= armorSid(romFile, ev.armorGrantRam.lastId);
        if (id === ev.armorPopupSid && running) ev.armorPopupFrame = n;
      }
    }
    if (ev.grantFrame !== null && !shotGrant && n - ev.grantFrame >= 20) {
      shotGrant = true;
      ev.hud = [...(await emu.readBytes(HUD_MSG, 8))].map((x) => x.toString(16).padStart(2, '0')).join(' ');
      await emu.screenshot(`${shotPrefix}-3-grant.png`);
      shots.push(emu.out(`${shotPrefix}-3-grant.png`));
    }
    if (doneFrame === null) {
      const got =
        (!wait.weapon || ev.grantFrame !== null) && (!wait.armor || ev.armorGrantFrame !== null) && (!wait.armorText || ev.armorPopupFrame !== null) && (!wait.armorSound || ev.armorServedFrame !== null);
      const nothing = !wait.weapon && !wait.armor;
      if (nothing ? ev.flagFrame !== null : got) doneFrame = n;
      // the armor's name or sound: at most the module's wait (600) after its grant, then give up on it
      else if (got === false && (wait.armorText || wait.armorSound) && ev.armorGrantFrame !== null && (!wait.weapon || ev.grantFrame !== null) && n - ev.armorGrantFrame > 700) doneFrame = n;
    }
    if (doneFrame !== null && n - doneFrame >= after) break;
  }
  await emu.keys('none');
  ev.framesRun = n;
  ev.endWeapon = await emu.read(EQUIPPED, 8);
  ev.endArmor = await emu.read(EQUIPPED_ARMOR, 8);
  ev.wkEnd = await wkRam(emu);
  ev.akEnd = await akRam(emu);
  ev.grants = ev.wkEnd.grants - wk0.grants;
  ev.armorGrants = ev.akEnd.grants - ak0.grants;
  ev.flagsEnd = await emu.read(AOS.bossFlags, 16);
  if (!shotGrant && ev.armorGrantFrame !== null) {
    await emu.screenshot(`${shotPrefix}-3-grant.png`);
    shots.push(emu.out(`${shotPrefix}-3-grant.png`));
  }
  await emu.screenshot(`${shotPrefix}-4-after.png`);
  shots.push(emu.out(`${shotPrefix}-4-after.png`));
  return ev;
}

/** The checks of one consumer after a kill it counts (weapon names keep their old keys; the armor's are prefixed). */
async function consumerChecks(emu, c, ev, want, reset, rec, k) {
  const W = c.kind === 'weapon';
  const grantFrame = W ? ev.grantFrame : ev.armorGrantFrame;
  const timeline = W ? ev.timeline : ev.armorTimeline;
  const granted = W ? ev.endWeapon : ev.endArmor;
  const ram = W ? ev.wkEnd : ev.akEnd;
  const grants = W ? ev.grants : ev.armorGrants;
  const owned = await emu.read(c.owned + (granted < c.count ? granted : 0), 8);
  const beforeGrant = timeline.filter((t) => grantFrame === null || t.n < grantFrame);
  const atGrant = timeline.find((t) => t.n === grantFrame);
  const key = (name) => (W ? name : `armor${name[0].toUpperCase()}${name.slice(1)}`);
  const ch = {
    [key('granted')]: grantFrame !== null,
    [key('grantAfterFlag')]: grantFrame !== null && ev.flagFrame !== null && grantFrame > ev.flagFrame,
    [key('exactlyOneGrant')]: grants === 1,
    [W ? 'expectedWeapon' : 'expectedArmor']: want === null ? c.exp.pool.includes(granted) : granted === want,
    [W ? 'weaponChangedAtGrant' : 'armorChangedAtGrant']: !!atGrant && atGrant.to === granted,
    [key('keptAfterwards')]: granted === (atGrant?.to ?? -1) && timeline.filter((t) => t.n > grantFrame).length === 0,
    [key('owned')]: !(c.exp.flags & 0x02) || owned >= 1,
    [W ? 'ramLastId' : 'akLastId']: ram.lastId === granted,
    [key('nothingPending')]: ram.pending === 0,
  };
  if (reset === null) ch[key('noChangeBeforeGrant')] = beforeGrant.length === 0;
  else ch[key('qolResetFirst')] = beforeGrant.length >= 1 && beforeGrant[0].to === reset && beforeGrant.every((t) => t.to === reset);
  if (c.exp.mode === 0) {
    ch[W ? 'ramKillIndex' : 'akKillIndex'] = ram.lastIndex === killSlot(k);
    ch[W ? 'ramNextK' : 'akNextK'] = ram.nextK === (k + 1 > 255 ? k + 1 - 240 : k + 1);
  }
  // the name popup: the item's string id reaches the item-name box with a running timer after the grant (the game's
  // DisplayPickup drops messages while GlobalFlags & 0x3000200; round-2 review R2V-POPUP-DROPPED)
  if (c.exp.flags & 0x04 && grantFrame !== null && granted < c.count) {
    rec[W ? 'nameSid' : 'armorNameSid'] = c.sid(granted);
    ch[W ? 'namePopupShown' : 'armorNamePopupShown'] = (W ? ev.popupFrame : ev.armorPopupFrame) != null;
  }
  rec[W ? 'grantedName' : 'grantedArmorName'] = c.names[granted] ?? String(granted);
  rec[W ? 'ownedCount' : 'armorOwnedCount'] = owned;
  return ch;
}

export async function killScenario(emu, meta, stateFile, plan, i, shotBase) {
  const [target, how] = plan;
  const exp = meta.expect;
  const { w: cw, a: ca } = consumers(meta);
  const shots = [];
  const shotPrefix = `${shotBase}-${i + 1}-${target}`;
  const rec = { target, how, screenshots: shots };
  let g;
  if (how === 'gym' || how === 'gym-good') g = await gymTo(emu, stateFile, target, meta);
  else if (how === 'gymseq' || how === 'gymseq-good') g = await gymHere(emu, target, meta);
  else {
    if ((await mailbox(emu, MB.god, { arg0: 1 })).result !== 0) throw new Error('god mode refused');
    if (how === 'warp-clear') {
      // the boss is already down in these flags: clear its bit (a bit that disappears is adopted without a grant)
      const fl = await emu.read(AOS.bossFlags, 16);
      await emu.write(AOS.bossFlags, 16, fl & ~(1 << FLAG_BITS[target]));
      for (let j = 0; j < 4; j++) must(await emu.run(1), 'clear bit');
      rec.clearedBit = FLAG_BITS[target];
    }
    if (how === 'warp-load') {
      // a save loaded since the last kill (GameTime back: the module resyncs without a grant). What each consumer must
      // keep as its last grant: by boss the item Soma has on (the previous kill's; review of 2026-10-24 for the armor,
      // the site owner's decision of the same day for the weapon: it was none, so the next QoL reset handed out the
      // starting item); by kill number none
      const fl = await emu.read(AOS.bossFlags, 16);
      const resyncs = (await wkRam(emu)).resyncs;
      const on = [cw, ca].filter((c) => c.on);
      const items = await Promise.all(on.map((c) => emu.read(c.equipped, 8)));
      const t = await emu.read(AOS.gameTime, 32);
      await emu.write(AOS.gameTime, 32, Math.max(0, t - 3600));
      for (let j = 0; j < 4; j++) must(await emu.run(1), 'load');
      const after = await Promise.all(on.map((c) => c.ramOf(emu)));
      rec.load = on.map((c, q) => ({ kind: c.kind, equipped: items[q], lastId: after[q].lastId, expected: resyncLastId(c.exp, fl, items[q], c.count) }));
      rec.loadChecks = {
        loadResynced: (await wkRam(emu)).resyncs === ((resyncs + 1) & 255),
        loadKeptLastGrant: rec.load.every((x, q) => x.lastId === x.expected && (on[q].exp.mode !== 0 ? x.lastId === x.equipped : x.lastId === 0xff)),
      };
    }
    g = await warpTo(emu, target, meta);
  }
  rec.arrived = g.target.room;
  const flagsBefore = await emu.read(AOS.bossFlags, 16);
  const wkBefore = await wkRam(emu);
  const akBefore = await akRam(emu);
  const bit = FLAG_BITS[target];
  const waitW = counts(cw, bit);
  const waitA = counts(ca, bit);
  const want = waitW ? expectedGrant(exp, flagsBefore, bit, wkBefore.nextK) : undefined;
  const reset = expectedReset(exp, meta, flagsBefore, wkBefore.lastId, wkBefore.nextK);
  const wantA = waitA ? expectedGrant(ca.exp, flagsBefore, bit, akBefore.nextK) : undefined;
  const resetA = expectedReset(ca.exp, meta, flagsBefore, akBefore.lastId, akBefore.nextK, ARMOR_COUNT);
  const marker = markerWeapon([want, reset, exp.starter, ...exp.pool].filter((x) => x != null), how.endsWith('-good') || how === 'gymseq' ? meta.romFile : null);
  const markerA = markerArmor([wantA, resetA, ca.exp.starter, ...ca.exp.pool].filter((x) => x != null));
  await emu.write(EQUIPPED, 8, marker);
  await emu.write(EQUIPPED_ARMOR, 8, markerA);
  Object.assign(rec, { flagsBefore: hex(flagsBefore, 4), nextKBefore: wkBefore.nextK, k: killIndex(exp, flagsBefore, bit, wkBefore.nextK), expectedWeapon: want ?? null, expectedName: want === undefined ? 'none' : want != null ? exp.names[want] ?? 'keep' : 'pool', expectedReset: reset, marker, mirrorRam: wkBefore.mirror });
  if (ca.on || waitA) Object.assign(rec, { armorNextKBefore: akBefore.nextK, armorK: akBefore.nextK, expectedArmor: wantA ?? null, expectedArmorName: wantA === undefined ? 'none' : wantA != null ? ca.names[wantA] ?? 'keep' : 'pool', expectedArmorReset: resetA, markerArmor: markerA });
  await emu.screenshot(`${shotPrefix}-1-arrival.png`);
  shots.push(emu.out(`${shotPrefix}-1-arrival.png`));
  const f = await enterFight(emu, g, target, { maxFrames: 6000 });
  if (!f.fight) {
    rec.error = 'the fight did not start';
    await emu.screenshot(`${shotPrefix}-x-nofight.png`);
    shots.push(emu.out(`${shotPrefix}-x-nofight.png`));
    rec.pass = false;
    return rec;
  }
  // the gym loadout or the walk-in may have changed nothing, but make sure the markers are what Soma has on
  await emu.write(EQUIPPED, 8, marker);
  await emu.write(EQUIPPED_ARMOR, 8, markerA);
  let rooms = null;
  if (how.endsWith('-good')) {
    // Graham's good path: equip the three souls his check compares (read from this ROM)
    const souls = meta.romFile ? grahamSouls(meta.romFile) : null;
    if (!souls) throw new Error('gym-good: this ROM has no BookSouls-style Graham check to satisfy');
    for (let k = 0; k < 3; k++) await emu.write(EQUIPPED_SOULS + k, 8, souls[k]);
    rec.grahamSouls = souls.map((x) => hex(x, 2));
    rooms = new Set();
    for (let r = 0; r < 41; r++) rooms.add(await roomPointer(emu, 11, r)); // sector 11: the bad ending warps to 11:23
  }
  await emu.screenshot(`${shotPrefix}-2-fight.png`);
  shots.push(emu.out(`${shotPrefix}-2-fight.png`));
  // the armor without its name but with its sound: a sound-only entry in its popup slot (since the review of 2026-10-24)
  const armorSoundOnly = waitA && (ca.exp.flags & 0x0c) === 0x08 && ca.exp.sound !== 0;
  const wait = { weapon: waitW, armor: waitA, armorText: waitA && (ca.exp.flags & 0x04) !== 0, armorSound: armorSoundOnly };
  const ev = await killAndWatch(emu, target, { shotPrefix, shots, rooms, maxFrames: rooms ? 16000 : 7000, after: rooms ? 600 : 150, romFile: meta.romFile, wait });
  rec.kill = ev;
  const checks = { flagSet: ev.flagFrame !== null, ...(rec.loadChecks ?? {}) };
  if (waitW) Object.assign(checks, await consumerChecks(emu, cw, ev, want, reset, rec, rec.k));
  else {
    // the weapon consumer is off, or does not count this boss: no weapon grant; with the QoL reset the weapon goes to
    // the ROM starter (the copy's +0, or the ROM's own immediate)
    checks.noWeaponGrant = ev.grants === 0;
    if (reset !== null) checks.qolResetWeaponToStarter = ev.timeline.length >= 1 && ev.timeline.every((t) => t.to === reset);
    else checks.weaponUnchanged = ev.timeline.length === 0;
  }
  if (waitA) Object.assign(checks, await consumerChecks(emu, ca, ev, wantA, resetA, rec, akBefore.nextK));
  else {
    checks.noArmorGrant = ev.armorGrants === 0;
    if (resetA !== null) checks.qolResetArmorToStarter = ev.armorTimeline.length >= 1 && ev.armorTimeline.every((t) => t.to === resetA);
    else checks.armorUnchanged = ev.armorTimeline.length === 0;
  }
  if (waitW && waitA) {
    // one safe frame: the weapon first, then the armor; the weapon's name first, the armor's after the module's gap
    checks.weaponGrantFirst = ev.grantFrame !== null && ev.armorGrantFrame !== null && ev.grantFrame <= ev.armorGrantFrame;
    if (exp.flags & 0x04 && ca.exp.flags & 0x04) {
      checks.popupOrder = ev.popupFrame != null && ev.armorPopupFrame != null && ev.popupFrame < ev.armorPopupFrame;
      checks.popupGap = ev.popupFrame != null && ev.armorPopupFrame != null && ev.armorPopupFrame - ev.popupFrame >= POPUP_GAP;
      rec.popupGapFrames = ev.popupFrame != null && ev.armorPopupFrame != null ? ev.armorPopupFrame - ev.popupFrame : null;
    }
    if (armorSoundOnly && exp.flags & 0x0c) {
      // the armor's sound alone waits in its popup slot (WR_POPUP) for the gap after the weapon's name or sound (the
      // weapon's sound alone plays at its grant and starts the gap): never two pickup sounds in one frame (review of
      // 2026-10-24: it played at once); no name is shown and none is counted
      checks.armorSoundQueued = ev.armorGrantRam?.popup === ev.endArmor;
      checks.armorSoundAfterGap = ev.armorServedFrame !== null && ev.grantFrame !== null && ev.armorServedFrame - ev.grantFrame >= POPUP_GAP;
      checks.armorNoName = ev.armorPopupFrame == null && ev.akEnd.popShown === ev.akStart.popShown && ev.akEnd.popup === 0xff;
      rec.armorSoundGapFrames = ev.armorServedFrame !== null && ev.grantFrame !== null ? ev.armorServedFrame - ev.grantFrame : null;
    }
  }
  // the starting-gear copy the QoL reset reads: +0 the weapon, +8 the armor of this kill (a consumer with its mirror on)
  if (meta.fuse?.gearReset) {
    if (waitW && (exp.flags & 0x11) === 0x11) checks.mirrorWeapon = ev.wkEnd.mirror[0] === ev.endWeapon;
    if (waitA && (ca.exp.flags & 0x11) === 0x11) checks.mirrorArmor = ev.wkEnd.mirror[1] === ev.endArmor;
    if (!ca.on) checks.mirrorArmorStarter = ev.wkEnd.mirror[1] === ca.exp.starter || !(exp.flags & 0x10);
    if (!cw.on) checks.mirrorWeaponStarter = ev.wkEnd.mirror[0] === exp.starter || !(ca.exp.flags & 0x10);
  }
  if (rooms) {
    checks.goodPathNoCredits = ev.creditsFrame === undefined;
    checks.goodPathNoBadEndingWarp = ev.realmFrame === undefined;
    if (waitW) checks.grantInThroneRoom = ev.grantInRealm === false && ev.grantFight === false;
    if (waitA) checks.armorGrantInThroneRoom = ev.armorGrantInRealm === false && ev.armorGrantFight === false;
    rec.goodPath = { creditsFrame: ev.creditsFrame ?? null, sector11Frame: ev.realmFrame ?? null, grantFrame: ev.grantFrame, armorGrantFrame: ev.armorGrantFrame, roomAtGrant: ev.grantRoom };
  }
  rec.checks = checks;
  if (!waitW) rec.grantedName = exp.names[ev.endWeapon] ?? String(ev.endWeapon);
  rec.pass = Object.values(checks).every(Boolean);
  return rec;
}

/** Presses A until the core dispatcher runs again (a soul-get screen freezes the entities). */
async function unfreeze(emu, maxTries = 30) {
  for (let i = 0; i < maxTries; i++) {
    const c = await emu.read(CORE_CALLS, 32);
    must(await emu.run(2), 'unfreeze');
    if ((await emu.read(CORE_CALLS, 32)) !== c) return true;
    must(await emu.press('A', 2, 10), 'unfreeze: A');
  }
  return false;
}

/**
 * RAM-level checks on the current state (after a kill): load resync, multi-bit adopt, a kill through RAM, gym edit.
 * The primary consumer is the weapon when it is on, else the armor; a second consumer that is on is checked beside it.
 */
export async function ramScenario(emu, meta, shotBase) {
  const { w: cw, a: ca } = consumers(meta);
  const on = [cw, ca].filter((c) => c.on);
  const P = on[0];
  const S = on[1] ?? null;
  const union = on.reduce((m, c) => m | c.exp.mask, 0);
  const inter = on.reduce((m, c) => m & c.exp.mask, 0xffff);
  const rec = { primary: P.kind, checks: {}, steps: [] };
  const settle = async (frames = 4) => {
    for (let i = 0; i < frames; i++) must(await emu.run(1), 'ram scenario');
  };
  await emu.keys('none');
  await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  await unfreeze(emu);
  // 1. a save loaded (GameTime back): resync, no grant
  let a = await wkRam(emu);
  let aP = await P.ramOf(emu);
  let aS = S ? await S.ramOf(emu) : null;
  const t = await emu.read(AOS.gameTime, 32);
  await emu.write(AOS.gameTime, 32, Math.max(0, t - 3600));
  await settle();
  let b = await wkRam(emu);
  let bP = await P.ramOf(emu);
  let bS = S ? await S.ramOf(emu) : null;
  rec.steps.push({ step: 'gameTime back', before: a, after: b });
  rec.checks.loadResyncs = b.resyncs === ((a.resyncs + 1) & 255) && bP.grants === aP.grants && (!S || bS.grants === aS.grants);
  // a resync puts every consumer's kill index back to its counted bosses down (a reload gives the same items again)
  const fl = await emu.read(AOS.bossFlags, 16);
  rec.checks.loadResetsNextK = bP.nextK === popcount(fl & P.exp.mask);
  if (S) rec.checks.loadResetsArmorNextK = bS.nextK === popcount(fl & S.exp.mask);
  // (review of 2026-10-24: the armor; the site owner's decision of the same day: the weapon too) its last grant: by
  // boss / roll the item Soma has on when it is its item for a counted boss down / a pool member; by kill number
  // none; the copy the QoL reset reads follows (modes 1 and 2: the last grant, else the ROM starter)
  for (const [c, r] of [[P, bP], ...(S ? [[S, bS]] : [])]) {
    const eq = await emu.read(c.equipped, 8);
    const want = resyncLastId(c.exp, fl, eq, c.count);
    const k = c === P ? 'load' : 'loadSecond';
    rec.steps.push({ step: `${k}: last grant after the resync`, kind: c.kind, equipped: eq, lastId: r.lastId, expected: want });
    rec.checks[`${k}LastGrant`] = r.lastId === want;
    if (meta.fuse?.gearReset && (c.exp.flags & 0x11) === 0x11 && c.exp.mode !== 0) rec.checks[`${k}MirrorKept`] = b.mirror[c.kind === 'weapon' ? 0 : 1] === (want < c.count ? want : c.exp.starter);
  }
  // 2. two new counted bits at once: adopted, no grant. Needs three bosses counted by both consumers not down: when
  //    fewer are left, some set bits are cleared first (a bit that disappears is adopted silently: no grant, nothing
  //    pending)
  let f0 = await emu.read(AOS.bossFlags, 16);
  const freeBits = (v) => [...Array(16).keys()].filter((x) => (inter >> x) & 1 && !((v >> x) & 1));
  for (let x = 15; x >= 0 && freeBits(f0).length < 3; x--) if ((union >> x) & 1 && (f0 >> x) & 1) f0 &= ~(1 << x);
  if (f0 !== (await emu.read(AOS.bossFlags, 16))) {
    const c = await wkRam(emu);
    const cP = await P.ramOf(emu);
    await emu.write(AOS.bossFlags, 16, f0);
    await settle();
    const d = await wkRam(emu);
    const dP = await P.ramOf(emu);
    rec.steps.push({ step: 'bits cleared', flags: hex(f0, 4), before: c, after: d });
    rec.checks.clearedSilently = dP.grants === cP.grants && dP.pending === 0 && d.done === (f0 & union);
  }
  const free = freeBits(f0);
  a = await wkRam(emu);
  aP = await P.ramOf(emu);
  aS = S ? await S.ramOf(emu) : null;
  await emu.write(AOS.bossFlags, 16, f0 | (1 << free[0]) | (1 << free[1]));
  await settle();
  b = await wkRam(emu);
  bP = await P.ramOf(emu);
  bS = S ? await S.ramOf(emu) : null;
  rec.steps.push({ step: 'two bits', bits: [free[0], free[1]], before: a, after: b });
  rec.checks.twoBitsAdopted = b.adopts === ((a.adopts + 1) & 255) && bP.grants === aP.grants && bP.pending === 0 && (!S || (bS.grants === aS.grants && bS.pending === 0));
  await emu.write(AOS.bossFlags, 16, f0);
  await settle();
  // 3. one new bit through RAM (a kill without a fight): every consumer's next item
  aP = await P.ramOf(emu);
  aS = S ? await S.ramOf(emu) : null;
  const bit = free[0];
  const want = expectedGrant(P.exp, f0, bit, aP.nextK);
  const wantS = S ? expectedGrant(S.exp, f0, bit, aS.nextK) : null;
  const w0 = await emu.read(P.equipped, 8);
  await emu.write(AOS.bossFlags, 16, f0 | (1 << bit));
  let granted = null;
  let grantedS = null;
  for (let i = 0; i < 120 && (granted === null || (S && grantedS === null)); i++) {
    must(await emu.run(1), 'ram kill');
    if (granted === null && (await P.ramOf(emu)).grants !== aP.grants) granted = await emu.read(P.equipped, 8);
    if (S && grantedS === null && (await S.ramOf(emu)).grants !== aS.grants) grantedS = await emu.read(S.equipped, 8);
  }
  bP = await P.ramOf(emu);
  rec.steps.push({ step: 'one bit (kill through RAM)', bit, weaponBefore: w0, expected: want, granted, expectedSecond: wantS, grantedSecond: grantedS, after: bP });
  rec.checks.ramKillGrants = granted !== null && (want === null ? P.exp.pool.includes(granted) : granted === want) && bP.grants === ((aP.grants + 1) & 255);
  if (S) rec.checks.ramKillGrantsArmor = grantedS !== null && (wantS === null ? S.exp.pool.includes(grantedS) : grantedS === wantS);
  await settle(20);
  await emu.screenshot(`${shotBase}-ram-kill.png`);
  rec.screenshot = emu.out(`${shotBase}-ram-kill.png`);
  // 4. the gym edits BossFlags (mailbox bossFlags: new core epoch in the same frame): adopted, no grant
  a = await wkRam(emu);
  aP = await P.ramOf(emu);
  aS = S ? await S.ramOf(emu) : null;
  const f1 = await emu.read(AOS.bossFlags, 16);
  const more = free.find((x) => x !== bit && !((f1 >> x) & 1));
  const mb = await mailbox(emu, MB.bossFlags, { arg1: f1 | (1 << more) });
  await settle();
  b = await wkRam(emu);
  bP = await P.ramOf(emu);
  bS = S ? await S.ramOf(emu) : null;
  rec.steps.push({ step: 'gym bossFlags', bit: more, mailbox: mb.resultText, before: a, after: b });
  rec.checks.gymEditAdopted = mb.consumed && bP.grants === aP.grants && b.adopts === ((a.adopts + 1) & 255) && b.done === ((f1 | (1 << more)) & union) && (!S || bS.grants === aS.grants);
  await settle(20);
  // 5. (R2V-POPUP-DROPPED) a kill while the game drops item-name messages (GlobalFlags 0x1000000, as at the end of a
  //    boss's death fade: set for `hold` frames, then cleared, as the game does when the fade ends; the game does not
  //    clear it by itself in a normal room): the item comes at once; its name waits and is shown on the first frame
  //    the flag is gone (before the fix the popup was lost); with the armor on too, its name after the weapon's gap
  if (P.exp.mode === 0 && P.exp.flags & 0x04) {
    const freeBit = async () => {
      let f = await emu.read(AOS.bossFlags, 16);
      let x = [...Array(16).keys()].find((y) => (inter >> y) & 1 && !((f >> y) & 1));
      if (x === undefined) {
        // every counted boss down: clear one (a bit that disappears is adopted silently)
        x = [...Array(16).keys()].find((y) => (inter >> y) & 1);
        f &= ~(1 << x);
        await emu.write(AOS.bossFlags, 16, f);
        await settle();
      }
      return { f, x };
    };
    const hold = 30;
    const second = S && S.exp.mode === 0 && S.exp.flags & 0x04 ? S : null;
    let { f, x } = await freeBit();
    aP = await P.ramOf(emu);
    aS = second ? await second.ramOf(emu) : null;
    const want5 = P.exp.kill[killSlot(aP.nextK)];
    const sid = P.sid(want5);
    const want5S = second ? second.exp.kill[killSlot(aS.nextK)] : null;
    const sidS = second ? second.sid(want5S) : null;
    const gf0 = await emu.read(AOS.globalFlags, 32);
    const trace = [];
    let grantAt = null;
    let shownAt = null;
    let shownAtS = null;
    // the core's dispatcher calls per frame: a frame where the game froze its entities (Soma hit by an enemy, a
    // soul-get box) has none, and the popup rightly waits through it (2026-10-22: in the ruleset's wild speed roll a
    // faster flying enemy of this room reached Soma during the window); "on the first frame" counts running frames
    const calls = [];
    for (let i = 0; i < hold + (second ? 320 : 120); i++) {
      if (i < hold) await emu.write(AOS.globalFlags, 32, ((await emu.read(AOS.globalFlags, 32)) | 0x1000000) >>> 0);
      if (i === hold) await emu.write(AOS.globalFlags, 32, ((await emu.read(AOS.globalFlags, 32)) & ~0x1000000) >>> 0);
      if (i === 0) await emu.write(AOS.bossFlags, 16, f | (1 << x));
      must(await emu.run(1), 'popup kill');
      const now = await P.ramOf(emu);
      const box = await emu.readBytes(HUD_MSG, 4);
      const boxId = box[0] | (box[1] << 8);
      if (grantAt === null && now.grants !== aP.grants) grantAt = i;
      calls[i] = await emu.read(CORE_CALLS, 32);
      if (shownAt === null && boxId === sid && (box[2] > 0 || box[3] === 1)) shownAt = i;
      if (second && shownAtS === null && boxId === sidS && (box[2] > 0 || box[3] === 1)) shownAtS = i;
      if (i < 4 || (i >= hold - 2 && i <= hold + 4)) trace.push({ i, gf: hex(await emu.read(AOS.globalFlags, 32)), grants: now.grants, popup: now.popup, popWait: now.popWait, box: hex(boxId, 3), timer: box[2], kind: box[3] });
    }
    bP = await P.ramOf(emu);
    bS = second ? await second.ramOf(emu) : null;
    // running frames (frames with a dispatcher call) from the end of the hold to the popup
    const runningAfterHold = shownAt === null || shownAt < hold ? null : (calls[shownAt] - calls[hold - 1]) >>> 0;
    const frozenFrames = calls.filter((c, i) => i > 0 && c === calls[i - 1]).length;
    rec.steps.push({ step: 'kill while the game drops messages', bit: x, expected: want5, sid, hold, grantAt, shownAt, runningAfterHold, frozenFrames, gfBefore: hex(gf0), trace, after: bP, second: second && { expected: want5S, sid: sidS, shownAt: shownAtS, after: bS } });
    rec.checks.popupGrantNotDelayed = grantAt !== null && grantAt < hold && (await emu.read(P.equipped, 8)) === want5;
    rec.checks.popupWaitsForTheGame = shownAt !== null && shownAt >= hold && runningAfterHold !== null && runningAfterHold <= 3;
    rec.checks.popupNotDuringHold = trace.filter((t) => t.i < hold).every((t) => parseInt(t.box, 16) !== sid || t.timer === 0);
    rec.checks.popupCounted = bP.popup === 0xff && bP.popDefer === ((aP.popDefer + 1) & 255) && bP.popShown === ((aP.popShown + 1) & 0xffff);
    if (second) {
      rec.checks.armorPopupAfterGap = shownAtS !== null && shownAt !== null && shownAtS - shownAt >= POPUP_GAP && (await emu.read(second.equipped, 8)) === want5S;
      rec.checks.armorPopupCounted = bS.popup === 0xff && bS.popShown === ((aS.popShown + 1) & 0xffff);
    }
    await settle(20);
    await emu.screenshot(`${shotBase}-ram-popup.png`);
    rec.popupScreenshot = emu.out(`${shotBase}-ram-popup.png`);
    // 6. (R2V-GYM-INDEX-OVERFLOW) kill numbers past the table (gym testers get there): 11 -> table [11], 12 -> [0],
    //    13 -> [1]; never "keep"; the mirror (the item the QoL reset hands out) is the last of them
    const both = [P, ...(S && S.exp.mode === 0 ? [S] : [])];
    const wrap = [];
    for (const k of [11, 12, 13]) {
      ({ f, x } = await freeBit());
      for (const c of both) await emu.write(c.ram.base + 0x1d, 8, k);
      await settle(2);
      const before = await Promise.all(both.map((c) => c.ramOf(emu)));
      await emu.write(AOS.bossFlags, 16, f | (1 << x));
      const got = both.map(() => null);
      for (let i = 0; i < 120 && got.some((g) => g === null); i++) {
        must(await emu.run(1), 'wrap kill');
        for (let j = 0; j < both.length; j++) if (got[j] === null && (await both[j].ramOf(emu)).grants !== before[j].grants) got[j] = await emu.read(both[j].equipped, 8);
      }
      await settle(4);
      const shared = await wkRam(emu);
      for (let j = 0; j < both.length; j++) {
        const r = await both[j].ramOf(emu);
        wrap.push({ kind: both[j].kind, k, slot: r.lastIndex, nextK: r.nextK, expected: both[j].exp.kill[killSlot(k)], got: got[j], mirror: shared.mirror[both[j].kind === 'weapon' ? 0 : 1], mirrorOn: (both[j].exp.flags & 0x10) !== 0 });
      }
    }
    rec.steps.push({ step: 'kill numbers past the table', wrap });
    rec.checks.wrapPastTable = wrap.every((w) => w.got !== null && w.got < (w.kind === 'weapon' ? WEAPON_COUNT : ARMOR_COUNT) && w.got === w.expected && w.slot === killSlot(w.k) && w.nextK === w.k + 1);
    rec.checks.wrapMirrorFollows = wrap.every((w) => !w.mirrorOn || w.mirror === w.got);
  }
  rec.pass = Object.values(rec.checks).every(Boolean);
  return rec;
}

/** Test builds: mailbox fakeKill grants every consumer's next item without touching BossFlags. */
async function fakeScenario(emu, meta, stateFile, shotBase) {
  const { w: cw, a: ca } = consumers(meta);
  const on = [cw, ca].filter((c) => c.on);
  await emu.loadState(stateFile);
  await emu.clearFail();
  await waitForControl(emu, { maxFrames: 3000, stableFrames: 10 });
  const rec = { grants: [], checks: {} };
  const f = await emu.read(AOS.bossFlags, 16);
  const k0 = await Promise.all(on.map(async (c) => (await c.ramOf(emu)).nextK));
  for (let i = 0; i < 2; i++) {
    const a = await Promise.all(on.map((c) => c.ramOf(emu)));
    const mb = await mailbox(emu, MB.fakeKill);
    const granted = on.map(() => null);
    for (let j = 0; j < 120 && granted.some((g) => g === null); j++) {
      must(await emu.run(1), 'fake kill');
      for (let q = 0; q < on.length; q++) if (granted[q] === null && (await on[q].ramOf(emu)).grants !== a[q].grants) granted[q] = await emu.read(on[q].equipped, 8);
    }
    for (let q = 0; q < on.length; q++) {
      const c = on[q];
      const notDown = [...Array(16).keys()].filter((x) => (c.exp.mask >> x) & 1 && !((f >> x) & 1));
      const want = c.exp.mode === 0 ? c.exp.kill[killSlot(k0[q] + i)] : c.exp.mode === 1 ? c.exp.boss[notDown[i]] : null;
      rec.grants.push({ kind: c.kind, mailbox: mb.resultText, granted: granted[q], name: c.names[granted[q]], expected: want });
      rec.checks[`${c.kind === 'weapon' ? 'fake' : 'armorFake'}${i + 1}`] = mb.consumed && granted[q] !== null && (c.exp.mode === 2 ? c.exp.pool.includes(granted[q]) : granted[q] === want);
    }
    if (i === 0) {
      for (let j = 0; j < 20; j++) must(await emu.run(1), 'fake kill popup');
      await emu.screenshot(`${shotBase}-fake-1.png`);
      rec.screenshot = emu.out(`${shotBase}-fake-1.png`);
    }
  }
  rec.checks.flagsUntouched = (await emu.read(AOS.bossFlags, 16)) === f;
  rec.pass = Object.values(rec.checks).every(Boolean);
  return rec;
}

export async function runWeaponSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runWeaponSmoke', args: opts }, () => runWeaponSmokeLive(opts));
}

async function runWeaponSmokeLive(opts) {
  const roms = [].concat(opts.rom);
  const report = { runs: [] };
  for (const romArg of roms) {
    const rom = path.resolve(romArg);
    const meta = { ...JSON.parse(fs.readFileSync(rom.replace(/\.gba$/i, '.json'), 'utf8')), romFile: rom };
    const name = path.basename(rom, '.gba');
    const outDir = path.resolve(opts.out || path.join(path.dirname(rom), '..', meta.variant));
    fs.mkdirSync(outDir, { recursive: true });
    const plan = opts.plan ? String(opts.plan).split(',').map((x) => x.split(':')) : PLANS[meta.variant] ?? [['creakingSkull', 'gym']];
    const ea = meta.expect.armor;
    const run = {
      rom: name,
      variant: meta.variant,
      crc32: meta.crc32,
      spoiler: meta.spoiler.filter((l) => /Weapons per boss kill|Armor per boss kill/.test(l)),
      expect: { mode: meta.expect.mode, flags: meta.expect.flags, mask: hex(meta.expect.mask, 4), kill: meta.expect.kill, starter: meta.expect.starter, qolLiteral: meta.expect.qolLiteral, ramMirrorPointers: meta.expect.ramMirrorPointers, armor: ea && { mode: ea.mode, flags: ea.flags, mask: hex(ea.mask, 4), kill: ea.kill, boss: ea.boss, starter: ea.starter } },
      kills: [],
    };
    report.runs.push(run);
    const emu = await AosEmu.start({ rom, outDir });
    try {
      await newGameToControl(emu, { reuse: true });
      const state = `${name}-control.state`;
      await emu.saveState(state);
      for (let i = 0; i < plan.length; i++) {
        const r = await killScenario(emu, meta, state, plan[i], i, name).catch((e) => ({ target: plan[i][0], error: e.stack || e.message, pass: false }));
        run.kills.push(r);
        if (r.error) break;
      }
      const seq = run.kills.filter((k) => k.how === 'gymseq' || k.how === 'gymseq-good');
      if (seq.length >= 2 && meta.expect.mode === 0 && meta.expect.flags & 1) {
        // gym "go" after "go" (the user's play-test): every kill the next weapon of the table, all different
        const got = seq.map((k) => k.kill?.endWeapon ?? null);
        run.seq = {
          targets: seq.map((k) => k.target),
          flagsBefore: seq.map((k) => k.flagsBefore),
          indices: seq.map((k) => k.kill?.wkEnd?.lastIndex ?? null),
          killNumbers: seq.map((k) => (k.kill?.wkEnd ? k.kill.wkEnd.nextK - 1 : null)),
          weapons: got,
          names: got.map((w) => meta.expect.names[w] ?? String(w)),
          checks: {
            // the first 12 kills are 12 different table entries (the engine draws them without repeats when the
            // pool allows), never two the same in a row after that
            distinct: new Set(got.slice(0, 12)).size === Math.min(got.length, 12) && got.every((w, i) => w !== null && w < WEAPON_COUNT && (i === 0 || w !== got[i - 1])),
            increasing: seq.every((k, i) => i === 0 || (k.kill?.wkEnd?.nextK ?? -1) === (seq[i - 1].kill?.wkEnd?.nextK ?? 99) + 1),
            fromTable: seq.every((k) => k.kill?.endWeapon === meta.expect.kill[k.kill?.wkEnd?.lastIndex] && k.kill?.wkEnd?.lastIndex === killSlot(k.kill.wkEnd.nextK - 1)),
          },
        };
        run.seq.pass = Object.values(run.seq.checks).every(Boolean);
      }
      if (run.kills.length && run.kills[0].pass) run.ram = await ramScenario(emu, meta, name).catch((e) => ({ error: e.stack || e.message, pass: false }));
      if ((meta.expect.flags | (ea?.flags ?? 0)) & 0x20) run.fake = await fakeScenario(emu, meta, state, name).catch((e) => ({ error: e.stack || e.message, pass: false }));
    } finally {
      const rep = await emu.close();
      run.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames, slots: rep.slots };
    }
    run.pass = run.kills.length === plan.length && run.kills.every((k) => k.pass) && (!run.ram || run.ram.pass) && (!run.fake || run.fake.pass) && (!run.seq || run.seq.pass) && !!run.ram && run.emulator?.result === 'ok';
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = { rom: [] };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) args[k] = true;
    else {
      if (k === 'rom') args.rom.push(v);
      else args[k] = v;
      i++;
    }
  }
  runWeaponSmoke(args).then(
    (r) => {
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      for (const x of r.runs) {
        console.log(JSON.stringify({ rom: x.rom, pass: x.pass, emulator: x.emulator?.result, fail: x.emulator?.fail ?? null }));
        for (const k of x.kills) {
          console.log('  kill', JSON.stringify({ target: k.target, pass: k.pass, expected: k.expectedName, granted: k.grantedName, k: k.k, ramK: k.kill?.wkEnd?.lastIndex, armorExpected: k.expectedArmorName, armorGranted: k.grantedArmorName, flagsBefore: k.flagsBefore, failed: k.checks && Object.entries(k.checks).filter(([, v]) => !v).map(([n]) => n), error: k.error, timeline: k.kill?.timeline, armorTimeline: k.kill?.armorTimeline, frames: k.kill && { kill: k.kill.killFrame, flag: k.kill.flagFrame, grant: k.kill.grantFrame, armorGrant: k.kill.armorGrantFrame, popup: k.kill.popupFrame, armorPopup: k.kill.armorPopupFrame, waited: k.kill.waited } }));
        }
        if (x.seq) console.log('  seq', JSON.stringify(x.seq));
        if (x.ram) console.log('  ram', JSON.stringify({ pass: x.ram.pass, primary: x.ram.primary, checks: x.ram.checks, error: x.ram.error }));
        if (x.fake) console.log('  fake', JSON.stringify({ pass: x.fake.pass, checks: x.fake.checks, grants: x.fake.grants, error: x.fake.error }));
      }
      console.log(JSON.stringify({ pass: r.pass }));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
